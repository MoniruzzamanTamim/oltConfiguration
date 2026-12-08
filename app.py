import csv
import io
import re
from collections import defaultdict
from flask import Flask, jsonify, render_template, request

app = Flask(__name__)

MAC_REGEX = re.compile(
    r"(?:[0-9a-fA-F]{4}[.-][0-9a-fA-F]{4}[.-][0-9a-fA-F]{4})"
    r"|(?:(?:[0-9a-fA-F]{1,2}[:-]){5}[0-9a-fA-F]{1,2})"
    r"|(?:[0-9a-fA-F]{12})"
)


def normalize_mac(raw: str):
    if not raw:
        return None
    s = raw.strip()
    if re.match(r"^(?:[0-9a-fA-F]{1,2}[:-]){5}[0-9a-fA-F]{1,2}$", s):
        parts = [p.zfill(2).lower() for p in re.split(r"[:-]", s)]
        joined = "".join(parts)
        return joined if len(joined) == 12 else None
    hex_only = re.sub(r"[^0-9a-fA-F]", "", s).lower()
    return hex_only if len(hex_only) == 12 else None


def is_ignored_mac(mac_hex: str) -> bool:
    if not mac_hex or len(mac_hex) != 12:
        return True
    if mac_hex in ("000000000000", "ffffffffffff"):
        return True
    return mac_hex.startswith("01005e") or mac_hex.startswith("3333")


def format_mac_colon(mac_hex: str) -> str:
    upper = mac_hex.upper()
    return ":".join(upper[i : i + 2] for i in range(0, 12, 2))


def parse_mikrotik_active(raw: str):
    by_mac = defaultdict(list)
    sessions = []
    if not raw.strip():
        return sessions, by_mac

    lines = [ln.rstrip() for ln in raw.replace("\r\n", "\n").splitlines() if ln.strip()]

    # Case 1: RouterOS /ppp active print detail (key=value)
    if re.search(r"\bname=", raw) and re.search(r"\bcaller-id=", raw):
        records = []
        current = ""
        for ln in lines:
            st = ln.strip()
            if st.startswith("Flags:") or st.startswith("#"):
                continue
            if re.match(r"^\d+\s+(?:[A-Z]\s+)?name=", st) or st.startswith("name="):
                if current:
                    records.append(current)
                current = st
            elif current:
                current += " " + st
        if current:
            records.append(current)

        for rec in records:
            nm = re.search(r'\bname=(?:"([^"]+)"|([^\s]+))', rec)
            cm = re.search(r'\bcaller-id=(?:"([^"]+)"|([^\s]+))', rec)
            am = re.search(r'\baddress=(?:"([^"]+)"|([^\s]+))', rec)
            if not nm or not cm:
                continue
            username = (nm.group(1) or nm.group(2) or "").strip()
            caller = (cm.group(1) or cm.group(2) or "").strip()
            mac_norm = normalize_mac(caller)
            if username and mac_norm and not is_ignored_mac(mac_norm):
                item = {
                    "username": username,
                    "mac": format_mac_colon(mac_norm),
                    "address": (am.group(1) or am.group(2)).strip() if am else "",
                }
                sessions.append(item)
                if username not in [u["username"] for u in by_mac[mac_norm]]:
                    by_mac[mac_norm].append(item)
        return sessions, by_mac

    # Case 2: CSV / TSV / Semicolon
    first = next((l for l in lines if not l.startswith("Flags:") and not l.startswith("#")), "")
    delim = "\t" if first.count("\t") >= 2 else ("," if first.count(",") >= 2 else (";" if first.count(";") >= 2 else None))
    if delim:
        reader = csv.reader(io.StringIO("\n".join(lines)), delimiter=delim)
        name_idx, caller_idx, addr_idx = -1, -1, -1
        for i, cols in enumerate(reader):
            cols = [c.strip().strip('"') for c in cols]
            if i <= 2 and any(re.match(r"^(name|user|username)$", c, re.I) for c in cols):
                for idx, col in enumerate(cols):
                    lc = col.lower()
                    if lc in ("name", "user", "username"):
                        name_idx = idx
                    elif lc in ("caller-id", "caller id", "caller_id", "mac", "mac-address"):
                        caller_idx = idx
                    elif lc in ("address", "ip", "remote-address"):
                        addr_idx = idx
                continue
            mac_norm = normalize_mac(cols[caller_idx]) if 0 <= caller_idx < len(cols) else None
            detected_idx = caller_idx
            if not mac_norm:
                for idx, col in enumerate(cols):
                    cand = normalize_mac(col)
                    if cand:
                        mac_norm = cand
                        detected_idx = idx
                        break
            if not mac_norm or is_ignored_mac(mac_norm):
                continue
            username = cols[name_idx] if 0 <= name_idx < len(cols) else ""
            if not username:
                for idx, val in enumerate(cols):
                    if idx == detected_idx or not val or val.isdigit():
                        continue
                    if re.match(r"^(pppoe|pptp|l2tp|[R*]+|\d+\.\d+\.\d+\.\d+)$", val, re.I):
                        continue
                    username = val
                    break
            addr = cols[addr_idx] if 0 <= addr_idx < len(cols) else ""
            if username:
                item = {"username": username, "mac": format_mac_colon(mac_norm), "address": addr}
                sessions.append(item)
                if username not in [u["username"] for u in by_mac[mac_norm]]:
                    by_mac[mac_norm].append(item)
        return sessions, by_mac

    # Case 3: RouterOS /ppp active print tabular or plain list
    for ln in lines:
        if ln.startswith("Flags:") or ln.startswith("Columns:") or re.match(r"^#?\s*NAME\s+", ln, re.I):
            continue
        macs = MAC_REGEX.findall(ln)
        if not macs:
            continue
        mac_norm = normalize_mac(macs[0])
        if not mac_norm or is_ignored_mac(mac_norm):
            continue
        username, addr = "", ""
        for tok in ln.split():
            if normalize_mac(tok) == mac_norm:
                continue
            if tok.isdigit() and not username:
                continue
            if re.match(r"^[R*D]+$", tok) and not username and len(tok) <= 2:
                continue
            if re.match(r"^\d{1,3}(?:\.\d{1,3}){3}$", tok):
                addr = tok
                continue
            if tok.lower() in ("pppoe", "pptp", "l2tp", "sstp"):
                continue
            if re.match(r"^(?:\d+[wdhms])+(?:\d{2}:\d{2}:\d{2})?$", tok) or re.match(r"^\d{1,2}:\d{2}:\d{2}$", tok):
                continue
            if not username:
                username = tok.strip('"')
        if username:
            item = {"username": username, "mac": format_mac_colon(mac_norm), "address": addr}
            sessions.append(item)
            if username not in [u["username"] for u in by_mac[mac_norm]]:
                by_mac[mac_norm].append(item)

    return sessions, by_mac


def parse_olt_table(raw: str, platform: str, default_port: str = ""):
    entries = []
    seen = set()
    is_huawei = platform in ("huawei-ma5800-x7", "huawei-ma5803t")
    is_cdata_gpon = platform == "cdata-gpon"
    is_cdata_epon = platform == "cdata-epon"
    is_vsol = platform in ("vsol-epon", "vsol-gpon")
    is_zte = platform == "zte-olt"

    fb_2 = re.search(r"(\d+)\s*/\s*(\d+)", default_port)
    d_slot, d_port = (int(fb_2.group(1)), int(fb_2.group(2))) if fb_2 else ((0, 0) if is_cdata_epon else (0, 1))

    fb_3 = re.search(r"(\d+)\s*/\s*(\d+)\s*/\s*(\d+)", default_port)
    h_f, h_s, h_p = (int(fb_3.group(1)), int(fb_3.group(2)), int(fb_3.group(3))) if fb_3 else ((1, 1, 1) if is_zte else ((0, 0, 1) if is_cdata_gpon else (0, 1, 0)))

    for raw_ln in raw.splitlines():
        ln = raw_ln.strip()
        if not ln or re.match(r"^[-=+*]{3,}", ln):
            continue
        macs = MAC_REGEX.findall(ln)
        if not macs:
            continue
        mac_norm = normalize_mac(macs[0])
        if not mac_norm or is_ignored_mac(mac_norm):
            continue

        if is_zte:
            if re.search(r"\b(gei_|xgei_|smartgroup|eth|uplink)\b", ln, re.I) and not re.search(r"(?:gpon|epon)-onu_\d+/\d+/\d+:\d+", ln, re.I):
                continue
            zm = re.search(r"\b(gpon|epon)-onu_(\d+)\s*/\s*(\d+)\s*/\s*(\d+)\s*:\s*(\d+)\b", ln, re.I)
            if zm:
                btype = zm.group(1).lower()
                fr, sl, po, oid = int(zm.group(2)), int(zm.group(3)), int(zm.group(4)), int(zm.group(5))
            else:
                sm = re.search(r"\b(\d+)\s*/\s*(\d+)\s*/\s*(\d+)\s*:\s*(\d+)\b", ln)
                if not sm:
                    continue
                btype = "epon" if re.search(r"\bepon\b", ln, re.I) else "gpon"
                fr, sl, po, oid = int(sm.group(1)), int(sm.group(2)), int(sm.group(3)), int(sm.group(4))
            key = f"zte:{btype}:{fr}/{sl}/{po}:{oid}"
            if (key, mac_norm) in seen:
                continue
            seen.add((key, mac_norm))
            entries.append({
                "onu_key": key,
                "interface": f"{btype}-onu_{fr}/{sl}/{po}:{oid}",
                "board_type": btype,
                "frame": fr, "slot": sl, "port": po, "onu_id": oid,
                "mac": mac_norm, "mac_colon": format_mac_colon(mac_norm),
            })
        elif is_huawei or is_cdata_gpon:
            if re.search(r"\b(eth|xge|ge|lag|meth|trunk)\b", ln, re.I) and not re.search(r"\b(gpon|epon|ont|onu)\b", ln, re.I):
                continue
            btype = "gpon" if is_cdata_gpon else ("epon" if re.search(r"\bepon\b", ln, re.I) else "gpon")
            fsp_col = re.search(r"(\d+)\s*/\s*(\d+)\s*/\s*(\d+)\s*:\s*(\d+)", ln)
            fsp = re.search(r"(\d+)\s*/\s*(\d+)\s*/\s*(\d+)", ln)
            if fsp_col:
                fr, sl, po, ont_id = int(fsp_col.group(1)), int(fsp_col.group(2)), int(fsp_col.group(3)), int(fsp_col.group(4))
            elif fsp:
                fr, sl, po = int(fsp.group(1)), int(fsp.group(2)), int(fsp.group(3))
                after = ln[fsp.end() :].strip().split()
                ont_m = re.search(r"\b(?:ont|onu)\s+(\d+)\b", ln, re.I)
                if ont_m:
                    ont_id = int(ont_m.group(1))
                elif after and after[0].isdigit():
                    ont_id = int(after[0])
                else:
                    continue
            else:
                om = re.search(r"\b(?:ont|onu)\s*[:#]?\s*(\d+)\b", ln, re.I) or re.match(r"^(\d{1,3})\s+", ln)
                if not om:
                    continue
                fr, sl, po, ont_id = h_f, h_s, h_p, int(om.group(1))

            key = f"{btype}:{fr}/{sl}/{po}:{ont_id}"
            if (key, mac_norm) in seen:
                continue
            seen.add((key, mac_norm))
            entries.append({
                "onu_key": key,
                "interface": f"{fr}/{sl}/{po} ONT {ont_id}",
                "board_type": btype,
                "frame": fr, "slot": sl, "port": po, "onu_id": ont_id,
                "mac": mac_norm, "mac_colon": format_mac_colon(mac_norm),
            })
        else:
            if re.search(r"\b(gigaethernet|tgigaethernet|xgigaethernet|fastethernet|port-channel|cpu|ge\d*/\d+|xge\d*/\d+|lag|trunk)\b", ln, re.I):
                if not re.search(r"(?:epon|gpon|pon)\s*\d+\s*/\s*\d+\s*[:\s]\s*\d+", ln, re.I):
                    continue
            def_btype = "gpon" if platform in ("bdcom-gpon", "vsol-gpon") else "epon"
            pm = re.search(r"\b(epon|gpon|pon)\s*(\d+)\s*/\s*(\d+)\s*:\s*(\d+)\b", ln, re.I)
            sp = re.search(r"\b(?:epon|gpon|pon)?\s*(\d+)\s*/\s*(\d+)\s+(?:onu\s*[:#]?\s*)?(\d{1,3})\b", ln, re.I)
            if pm:
                tok = pm.group(1).lower()
                btype = def_btype if tok == "pon" else tok
                sl, po, oid = int(pm.group(2)), int(pm.group(3)), int(pm.group(4))
            elif sp:
                btype = def_btype
                sl, po, oid = int(sp.group(1)), int(sp.group(2)), int(sp.group(3))
            else:
                om = re.search(r"(?:^|\s):?(\d{1,3})(?:\s|$)", ln)
                if not om:
                    continue
                btype = def_btype
                sl, po, oid = d_slot, d_port, int(om.group(1))

            prefix = btype.upper() if (is_vsol or is_cdata_epon) else ("gpon" if btype == "gpon" else "ePON")
            key = f"{btype}:{sl}/{po}:{oid}"
            if (key, mac_norm) in seen:
                continue
            seen.add((key, mac_norm))
            entries.append({
                "onu_key": key,
                "interface": f"{prefix} {sl}/{po}:{oid}",
                "board_type": btype,
                "frame": 0, "slot": sl, "port": po, "onu_id": oid,
                "mac": mac_norm, "mac_colon": format_mac_colon(mac_norm),
            })

    entries.sort(key=lambda x: (x["frame"], x["slot"], x["port"], x["onu_id"]))
    return entries


def build_cli_script(rows, platform: str, include_header: bool, include_save: bool):
    active = [r for r in rows if r["description"]]
    if not active:
        return ""
    lines = []
    if platform in ("bdcom-epon", "bdcom-gpon"):
        if include_header:
            lines.extend(["enable", "config"])
        for r in active:
            prefix = "gpon" if platform == "bdcom-gpon" else "ePON"
            lines.append(f"interface {prefix} {r['slot']}/{r['port']}:{r['onu_id']}")
            lines.append(f"description {r['description']}")
            lines.append("exit")
        if include_header:
            lines.append("exit")
        if include_save:
            lines.append("write all")
        return "\n".join(lines)

    if platform in ("vsol-epon", "vsol-gpon"):
        if include_header:
            lines.extend(["enable", "configure terminal"])
        pon = "gpon" if platform == "vsol-gpon" else "epon"
        cur = ""
        for r in active:
            pkey = f"{r['slot']}/{r['port']}"
            if pkey != cur:
                if cur:
                    lines.append("exit")
                lines.append(f"interface {pon} {pkey}")
                cur = pkey
            lines.append(f'onu {r["onu_id"]} description {r["description"]}')
        if cur:
            lines.append("exit")
        if include_header:
            lines.append("exit")
        if include_save:
            lines.append("write")
        return "\n".join(lines)

    if platform == "cdata-epon":
        if include_header:
            lines.extend(["enable", "configure terminal"])
        cur = ""
        for r in active:
            pkey = f"{r['slot']}/{r['port']}"
            if pkey != cur:
                if cur:
                    lines.append("exit")
                lines.append(f"interface epon {pkey}")
                cur = pkey
            lines.append(f'onu {r["onu_id"]} info {r["description"]}')
        if cur:
            lines.append("exit")
        if include_header:
            lines.append("exit")
        if include_save:
            lines.append("write")
        return "\n".join(lines)

    if platform == "cdata-gpon":
        if include_header:
            lines.extend(["enable", "configure terminal"])
        cur = ""
        for r in active:
            bkey = f"{r['frame']}/{r['slot']}"
            if bkey != cur:
                if cur:
                    lines.append("exit")
                lines.append(f"interface gpon {bkey}")
                cur = bkey
            lines.append(f'ont description {r["port"]} {r["onu_id"]} {r["description"]}')
        if cur:
            lines.append("exit")
        if include_header:
            lines.append("exit")
        if include_save:
            lines.append("write")
        return "\n".join(lines)

    if platform == "zte-olt":
        if include_header:
            lines.append("configure terminal")
        for r in active:
            lines.append(f"interface {r['board_type']}-onu_{r['frame']}/{r['slot']}/{r['port']}:{r['onu_id']}")
            lines.append(f'description {r["description"]}')
            lines.append("exit")
        if include_header:
            lines.append("exit")
        if include_save:
            lines.append("write")
        return "\n".join(lines)

    # Huawei MA5800-X7 / MA5803T
    if include_header:
        lines.extend(["enable", "config"])
    cur_board = ""
    for r in active:
        bkey = f"{r['board_type']}:{r['frame']}/{r['slot']}"
        if bkey != cur_board:
            if cur_board:
                lines.append("quit")
            lines.append(f"interface {r['board_type']} {r['frame']}/{r['slot']}")
            cur_board = bkey
        lines.append(f'ont modify {r["port"]} {r["onu_id"]} desc {r["description"]}')
    if cur_board:
        lines.append("quit")
    if include_header:
        lines.append("quit")
    if include_save:
        lines.append("save")
    return "\n".join(lines)

@app.route("/")
@app.route("/home")
def home():
    return render_template("Home/Home.html")



@app.route("/olt-setup")
def olt_setup_page():
    return render_template("OltSetup/OltSetup.html")

@app.route("/cli-reference")
def cli_reference_page():
    return render_template("CliReference/CliReference.html")


@app.route("/about")
def about_page():
    return render_template("About/About.html")

@app.route("/workspace")
def workspace_page():
    return render_template("Workspace/Workspace.html")

@app.route("/api/analyze", methods=["POST"])
def analyze():
    mikrotik_text = request.form.get("mikrotik_text", "")
    if "mikrotik_file" in request.files and request.files["mikrotik_file"].filename:
        mikrotik_text = request.files["mikrotik_file"].read().decode("utf-8", errors="ignore")

    olt_text = request.form.get("olt_text", "")
    if "olt_file" in request.files and request.files["olt_file"].filename:
        olt_text = request.files["olt_file"].read().decode("utf-8", errors="ignore")

    platform = request.form.get("platform", "bdcom-epon")
    default_port = request.form.get("default_port", "")
    include_header = request.form.get("include_header", "true") == "true"
    include_save = request.form.get("include_save", "false") == "true"

    sessions, by_mac = parse_mikrotik_active(mikrotik_text)
    olt_entries = parse_olt_table(olt_text, platform, default_port)

    grouped = defaultdict(list)
    for e in olt_entries:
        grouped[e["onu_key"]].append(e)

    rows = []
    mac_occurrences = defaultdict(list)
    for key, items in grouped.items():
        first = items[0]
        pon_port_key = f"{first['board_type']}:{first['frame']}/{first['slot']}/{first['port']}"
        users = []
        macs = []
        raw_macs = []
        for it in items:
            macs.append(it["mac_colon"])
            raw_macs.append(it["mac"])
            mac_occurrences[it["mac"]].append((key, pon_port_key, first["interface"]))
            for s in by_mac.get(it["mac"], []):
                if s["username"] not in users:
                    users.append(s["username"])
        desc = "_".join(users).replace(" ", "_") if users else ""
        rows.append({
            "onu_key": key,
            "pon_port_key": pon_port_key,
            "interface": first["interface"],
            "board_type": first["board_type"],
            "frame": first["frame"],
            "slot": first["slot"],
            "port": first["port"],
            "onu_id": first["onu_id"],
            "macs": macs,
            "raw_macs": raw_macs,
            "users": users,
            "description": desc,
            "status": "multi-user" if len(users) > 1 else ("matched" if users else "unmatched"),
            "zero_pppoe": len(users) == 0,
            "same_pon_loop": False,
            "duplicate_mac": False,
            "loop_peers": [],
        })

    for r in rows:
        same_peers = []
        other_peers = []
        for m in r["raw_macs"]:
            for okey, pkey, iface in mac_occurrences[m]:
                if okey == r["onu_key"]:
                    continue
                if pkey == r["pon_port_key"]:
                    same_peers.append(iface)
                else:
                    other_peers.append(iface)
        if same_peers:
            r["same_pon_loop"] = True
        if same_peers or other_peers:
            r["duplicate_mac"] = True
            r["loop_peers"] = list(dict.fromkeys(same_peers + other_peers))
        r.pop("raw_macs", None)
        r.pop("pon_port_key", None)

    rows.sort(key=lambda x: (x["frame"], x["slot"], x["port"], x["onu_id"]))
    script = build_cli_script(rows, platform, include_header, include_save)

    return jsonify({
        "mikrotik_count": len(sessions),
        "onu_count": len(rows),
        "matched_count": sum(1 for r in rows if r["users"]),
        "zero_pppoe_count": sum(1 for r in rows if r["zero_pppoe"]),
        "loop_count": sum(1 for r in rows if r["duplicate_mac"]),
        "rows": rows,
        "script": script,
    })


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=5000, debug=True)
