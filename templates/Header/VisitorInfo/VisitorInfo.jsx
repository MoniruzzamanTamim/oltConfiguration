import React, { useCallback, useEffect, useRef, useState } from 'react';
import './VisitorInfo.css';

function detectBrowser() {
  const ua = navigator.userAgent || '';
  const brands = navigator.userAgentData?.brands || [];

  const edgeBrand = brands.find((b) => /edge/i.test(b.brand));
  if (edgeBrand) return `Microsoft Edge v${edgeBrand.version}`;
  if (/Edg\//i.test(ua)) {
    const m = ua.match(/Edg\/([\d.]+)/i);
    return `Microsoft Edge ${m ? `v${m[1]}` : ''}`.trim();
  }

  const chromeBrand = brands.find(
    (b) => /google chrome|chromium/i.test(b.brand) && !/edg/i.test(b.brand)
  );
  if (chromeBrand) return `Google Chrome v${chromeBrand.version}`;
  if (/Chrome\//i.test(ua) && !/Edg\//i.test(ua) && !/OPR\//i.test(ua)) {
    const m = ua.match(/Chrome\/([\d.]+)/i);
    return `Google Chrome ${m ? `v${m[1]}` : ''}`.trim();
  }

  if (/Firefox\//i.test(ua)) {
    const m = ua.match(/Firefox\/([\d.]+)/i);
    return `Mozilla Firefox ${m ? `v${m[1]}` : ''}`.trim();
  }

  if (/Safari\//i.test(ua) && !/Chrome\//i.test(ua)) {
    const m = ua.match(/Version\/([\d.]+)/i);
    return `Safari ${m ? `v${m[1]}` : ''}`.trim();
  }

  return 'Web Browser';
}

function detectOsAndArch() {
  const ua = navigator.userAgent || '';
  const platform = navigator.userAgentData?.platform || navigator.platform || '';
  const is64 =
    /x86_64|x64|win64|wow64|amd64|arm64|aarch64/i.test(ua) || /64/i.test(platform);
  const arch = is64 ? 'x86_64 (64-bit)' : '32-bit';

  if (/Windows NT 10\.0/i.test(ua)) return `Windows 10 / 11 · ${arch}`;
  if (/Windows/i.test(ua) || /Win/i.test(platform)) return `Windows · ${arch}`;
  if (/Mac OS X|Macintosh/i.test(ua)) return `macOS · ${arch}`;
  if (/Android/i.test(ua)) return 'Android';
  if (/iPhone|iPad|iPod/i.test(ua)) return 'iOS';
  if (/Linux/i.test(ua)) return `Linux · ${arch}`;
  return arch;
}

function detectDeviceType() {
  const ua = navigator.userAgent || '';
  if (navigator.userAgentData?.mobile) return 'Mobile';
  if (/iPad|Tablet/i.test(ua) || (/Android/i.test(ua) && !/Mobile/i.test(ua))) {
    return 'Tablet';
  }
  if (/Mobi|Android|iPhone/i.test(ua)) return 'Mobile';
  return 'Desktop';
}

function formatLocation(city, region, country) {
  const parts = [city, region, country].filter(Boolean);
  return parts.length ? parts.join(', ') : '—';
}

function formatAsnOrg(asnRaw, orgRaw, ispRaw) {
  const cleanAsn = asnRaw ? String(asnRaw).replace(/^AS/i, '') : '';
  const asn = cleanAsn ? `AS${cleanAsn}` : '';
  const org = orgRaw || ispRaw || '';
  if (asn && org) return `${asn} · ${org}`;
  return asn || org || '—';
}

function copyToClipboard(text) {
  if (navigator.clipboard && window.isSecureContext) {
    return navigator.clipboard
      .writeText(text)
      .then(() => true)
      .catch(() => fallbackCopy(text));
  }
  return Promise.resolve(fallbackCopy(text));
}

function fallbackCopy(text) {
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.style.position = 'fixed';
  textarea.style.left = '-9999px';
  document.body.appendChild(textarea);
  textarea.select();
  const ok = document.execCommand('copy');
  document.body.removeChild(textarea);
  return Boolean(ok);
}

async function fetchFromIpWhoIs() {
  const res = await fetch('https://ipwho.is/', { cache: 'no-store' });
  if (!res.ok) throw new Error(`ipwho.is HTTP ${res.status}`);
  const json = await res.json();
  if (json.success === false) {
    throw new Error(json.message || 'ipwho.is lookup failed');
  }
  return {
    publicIp: json.ip || 'Unavailable',
    isp: json.connection?.isp || json.connection?.org || '—',
    asnOrg: formatAsnOrg(json.connection?.asn, json.connection?.org, json.connection?.isp),
    location: formatLocation(json.city, json.region, json.country),
    timezone: json.timezone?.id || Intl.DateTimeFormat().resolvedOptions().timeZone || '—',
    source: 'ipwho.is',
  };
}

async function fetchFromIpApiCo() {
  const res = await fetch('https://ipapi.co/json/', { cache: 'no-store' });
  if (!res.ok) throw new Error(`ipapi.co HTTP ${res.status}`);
  const json = await res.json();
  if (json.error) {
    throw new Error(json.reason || 'ipapi.co lookup failed');
  }
  return {
    publicIp: json.ip || 'Unavailable',
    isp: json.org || '—',
    asnOrg: formatAsnOrg(json.asn, json.org, json.org),
    location: formatLocation(json.city, json.region, json.country_name),
    timezone: json.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone || '—',
    source: 'ipapi.co',
  };
}

async function fetchFromFreeIpApi() {
  const res = await fetch('https://freeipapi.com/api/json', { cache: 'no-store' });
  if (!res.ok) throw new Error(`freeipapi.com HTTP ${res.status}`);
  const json = await res.json();
  if (!json.ipAddress) {
    throw new Error('freeipapi.com lookup failed');
  }
  return {
    publicIp: json.ipAddress || 'Unavailable',
    isp: json.asnOrganization || '—',
    asnOrg: formatAsnOrg(json.asn, json.asnOrganization, json.asnOrganization),
    location: formatLocation(json.cityName, json.regionName, json.countryName),
    timezone: json.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone || '—',
    source: 'freeipapi.com',
  };
}

export default function VisitorInfo() {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [copiedIp, setCopiedIp] = useState(false);
  const [copiedAll, setCopiedAll] = useState(false);
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [viewportSize, setViewportSize] = useState({
    w: typeof window !== 'undefined' ? window.innerWidth : 0,
    h: typeof window !== 'undefined' ? window.innerHeight : 0,
  });

  const [ipData, setIpData] = useState({
    publicIp: '—',
    isp: '—',
    asnOrg: '—',
    location: '—',
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || '—',
    source: 'ipwho.is',
  });

  const wrapperRef = useRef(null);

  const fetchIpInfo = useCallback(async () => {
    setLoading(true);
    setErrorMsg('');

    const providers = [fetchFromIpWhoIs, fetchFromIpApiCo, fetchFromFreeIpApi];
    let lastError = null;

    for (const provider of providers) {
      try {
        const result = await provider();
        setIpData(result);
        setErrorMsg('');
        setLoading(false);
        return;
      } catch (err) {
        lastError = err;
      }
    }

    setIpData((prev) => ({
      ...prev,
      publicIp: 'Unavailable',
      isp: '—',
      asnOrg: '—',
      location: '—',
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || prev.timezone,
    }));
    setErrorMsg(
      `Could not load visitor IP info: ${lastError?.message || 'All IP providers rate-limited'}.`
    );
    setLoading(false);
  }, []);

  useEffect(() => {
    if (open && (ipData.publicIp === '—' || ipData.publicIp === 'Unavailable')) {
      fetchIpInfo();
    }
  }, [open, ipData.publicIp, fetchIpInfo]);

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    const onResize = () =>
      setViewportSize({ w: window.innerWidth, h: window.innerHeight });

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('resize', onResize);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const onClickOutside = (e) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onClickOutside);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onClickOutside);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const browserText = detectBrowser();
  const languageText = navigator.language || 'en-US';
  const networkText = isOnline ? 'Online' : 'Offline';
  const deviceTypeText = detectDeviceType();
  const osArchText = detectOsAndArch();
  const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
  const screenText =
    typeof window !== 'undefined' && window.screen
      ? `${window.screen.width} × ${window.screen.height} @ ${dpr}x`
      : '—';
  const viewportText = `${viewportSize.w} × ${viewportSize.h}`;
  const cores = navigator.hardwareConcurrency ? `${navigator.hardwareConcurrency} cores` : '—';
  const ram = navigator.deviceMemory ? `${navigator.deviceMemory} GB` : '—';
  const cpuRamText =
    navigator.hardwareConcurrency && navigator.deviceMemory
      ? `${cores} · ${ram}`
      : navigator.hardwareConcurrency
      ? cores
      : '—';

  const handleCopyIp = () => {
    if (!ipData.publicIp || ipData.publicIp === '—' || ipData.publicIp === 'Unavailable') {
      return;
    }
    copyToClipboard(ipData.publicIp).then((ok) => {
      if (!ok) return;
      setCopiedIp(true);
      setTimeout(() => setCopiedIp(false), 1400);
    });
  };

  const handleCopyAll = () => {
    const summary = [
      'Visitor Network & Client Info',
      `Public IP: ${ipData.publicIp}`,
      `ISP: ${ipData.isp}`,
      `ASN / Org: ${ipData.asnOrg}`,
      `Location: ${ipData.location}`,
      `Timezone: ${ipData.timezone}`,
      `Browser: ${browserText}`,
      `Language: ${languageText}`,
      `Network: ${networkText}`,
      `Device Type: ${deviceTypeText}`,
      `OS / Arch: ${osArchText}`,
      `Screen: ${screenText}`,
      `Viewport: ${viewportText}`,
      `CPU / RAM: ${cpuRamText}`,
    ].join('\n');

    copyToClipboard(summary).then((ok) => {
      if (!ok) return;
      setCopiedAll(true);
      setTimeout(() => setCopiedAll(false), 1500);
    });
  };

  return (
    <div className="visitor-info-wrapper" ref={wrapperRef}>
      <button
        type="button"
        className={`visitor-globe-btn ${open ? 'active' : ''}`}
        aria-label="Visitor Network & Client Info"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
      >
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.9"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <circle cx="12" cy="12" r="10" />
          <path d="M2 12h20" />
          <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" />
        </svg>
      </button>

      {open && (
        <div
          className="visitor-popover"
          role="dialog"
          aria-label="Visitor Network & Client Info"
        >
          <div className="visitor-popover-head">
            <div>
              <h3 className="visitor-popover-title">Visitor Network & Client Info</h3>
              <p className="visitor-popover-sub">
                Live IP, ISP, browser, and device session details
              </p>
            </div>
            <div className="visitor-head-actions">
              <button
                type="button"
                className={`visitor-icon-btn ${loading ? 'spinning' : ''}`}
                title="Refresh"
                aria-label="Refresh network info"
                onClick={fetchIpInfo}
              >
                <svg
                  width="15"
                  height="15"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M21 12a9 9 0 1 1-2.64-6.36" />
                  <polyline points="21 3 21 9 15 9" />
                </svg>
              </button>
              <button
                type="button"
                className="visitor-icon-btn"
                title="Close"
                aria-label="Close visitor info"
                onClick={() => setOpen(false)}
              >
                <svg
                  width="15"
                  height="15"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <line x1="18" y1="6" x2="6" y2="18" />
                  <line x1="6" y1="6" x2="18" y2="18" />
                </svg>
              </button>
            </div>
          </div>

          <div className="visitor-popover-body">
            {errorMsg && (
              <p
                style={{
                  margin: '0 0 10px',
                  fontSize: '12px',
                  color: '#dc2626',
                  lineHeight: 1.4,
                }}
              >
                {errorMsg}
              </p>
            )}

            <div className="visitor-section">
              <div className="visitor-section-top">
                <span className="visitor-section-label">IP & ISP Details</span>
                <button
                  type="button"
                  className="visitor-copy-link"
                  onClick={handleCopyIp}
                >
                  <svg
                    width="13"
                    height="13"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                    <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                  </svg>
                  <span>{copiedIp ? 'Copied' : 'Copy IP'}</span>
                </button>
              </div>
              <div className="visitor-row">
                <span className="visitor-row-key">Public IP</span>
                <span className="visitor-row-val mono-strong">
                  {loading && ipData.publicIp === '—' ? 'Loading...' : ipData.publicIp}
                </span>
              </div>
              <div className="visitor-row">
                <span className="visitor-row-key">ISP</span>
                <span className="visitor-row-val">{ipData.isp}</span>
              </div>
              <div className="visitor-row">
                <span className="visitor-row-key">ASN / Org</span>
                <span className="visitor-row-val">{ipData.asnOrg}</span>
              </div>
              <div className="visitor-row">
                <span className="visitor-row-key">Location</span>
                <span className="visitor-row-val">{ipData.location}</span>
              </div>
              <div className="visitor-row">
                <span className="visitor-row-key">Timezone</span>
                <span className="visitor-row-val">{ipData.timezone}</span>
              </div>
            </div>

            <div className="visitor-section">
              <div className="visitor-section-label">Browser Info</div>
              <div className="visitor-row">
                <span className="visitor-row-key">Browser</span>
                <span className="visitor-row-val">{browserText}</span>
              </div>
              <div className="visitor-row">
                <span className="visitor-row-key">Language</span>
                <span className="visitor-row-val">{languageText}</span>
              </div>
              <div className="visitor-row">
                <span className="visitor-row-key">Network</span>
                <span className="visitor-row-val">{networkText}</span>
              </div>
            </div>

            <div className="visitor-section">
              <div className="visitor-section-label">Device Info</div>
              <div className="visitor-row">
                <span className="visitor-row-key">Device Type</span>
                <span className="visitor-row-val">{deviceTypeText}</span>
              </div>
              <div className="visitor-row">
                <span className="visitor-row-key">OS / Arch</span>
                <span className="visitor-row-val">{osArchText}</span>
              </div>
              <div className="visitor-row">
                <span className="visitor-row-key">Screen</span>
                <span className="visitor-row-val">{screenText}</span>
              </div>
              <div className="visitor-row">
                <span className="visitor-row-key">Viewport</span>
                <span className="visitor-row-val">{viewportText}</span>
              </div>
              <div className="visitor-row">
                <span className="visitor-row-key">CPU / RAM</span>
                <span className="visitor-row-val">{cpuRamText}</span>
              </div>
            </div>
          </div>

          <div className="visitor-popover-foot">
            <span className="visitor-source-note">
              IP lookup via {ipData.source} (only when opened)
            </span>
            <button
              type="button"
              className="visitor-copy-all-btn"
              onClick={handleCopyAll}
            >
              <svg
                width="13"
                height="13"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
              </svg>
              <span>{copiedAll ? 'Copied All!' : 'Copy All'}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}