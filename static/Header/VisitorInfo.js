(() => {
  const wrapper = document.querySelector('.visitor-info-wrapper');
  if (!wrapper || wrapper.dataset.initialized) return;
  wrapper.dataset.initialized = 'true';

  const toggle = wrapper.querySelector('[data-visitor-toggle]');
  const popover = wrapper.querySelector('[data-visitor-popover]');
  const refreshButton = wrapper.querySelector('[data-visitor-refresh]');
  const closeButton = wrapper.querySelector('[data-visitor-close]');
  const errorMessage = wrapper.querySelector('[data-visitor-error]');
  const infoElements = wrapper.querySelectorAll('[data-info]');
  const ipValue = wrapper.querySelector('[data-info="publicIp"]');
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || '—';
  let timezoneText = timezone;
  let hasLoadedIpInfo = false;
  let loading = false;

  function setInfo(key, value) {
    const element = wrapper.querySelector(`[data-info="${key}"]`);
    if (element) element.textContent = value || '—';
  }

  function detectBrowser() {
    const ua = navigator.userAgent || '';
    const brands = navigator.userAgentData && navigator.userAgentData.brands
      ? navigator.userAgentData.brands
      : [];
    const edge = brands.find((brand) => /edge/i.test(brand.brand));
    if (edge) return `Microsoft Edge v${edge.version}`;
    const chrome = brands.find((brand) => /google chrome|chromium/i.test(brand.brand) && !/edg/i.test(brand.brand));
    if (chrome) return `Google Chrome v${chrome.version}`;

    const matches = [
      [/Edg\/([\d.]+)/i, 'Microsoft Edge'],
      [/Firefox\/([\d.]+)/i, 'Mozilla Firefox'],
      [/Chrome\/([\d.]+)/i, 'Google Chrome'],
      [/Version\/([\d.]+).*Safari/i, 'Safari']
    ];
    for (const [pattern, name] of matches) {
      const match = ua.match(pattern);
      if (match) return `${name} v${match[1]}`;
    }
    return 'Web Browser';
  }

  function detectOsAndArch() {
    const ua = navigator.userAgent || '';
    const platform = (navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || '';
    const arch = /x86_64|x64|win64|wow64|amd64|arm64|aarch64/i.test(ua) || /64/i.test(platform)
      ? 'x86_64 (64-bit)'
      : '32-bit';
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
    if (navigator.userAgentData && navigator.userAgentData.mobile) return 'Mobile';
    if (/iPad|Tablet/i.test(ua) || (/Android/i.test(ua) && !/Mobile/i.test(ua))) return 'Tablet';
    if (/Mobi|Android|iPhone/i.test(ua)) return 'Mobile';
    return 'Desktop';
  }

  function updateClientInfo() {
    const dpr = window.devicePixelRatio || 1;
    const screenText = window.screen
      ? `${window.screen.width} × ${window.screen.height} @ ${dpr}x`
      : '—';
    const cores = navigator.hardwareConcurrency ? `${navigator.hardwareConcurrency} cores` : '';
    const memory = navigator.deviceMemory ? `${navigator.deviceMemory} GB` : '';

    setInfo('timezone', timezoneText);
    setInfo('browser', detectBrowser());
    setInfo('language', navigator.language || 'en-US');
    setInfo('network', navigator.onLine ? 'Online' : 'Offline');
    setInfo('deviceType', detectDeviceType());
    setInfo('osArch', detectOsAndArch());
    setInfo('screen', screenText);
    setInfo('viewport', `${window.innerWidth} × ${window.innerHeight}`);
    setInfo('cpuRam', [cores, memory].filter(Boolean).join(' · ') || '—');
  }

  async function loadIpInfo() {
    if (loading) return;
    loading = true;
    refreshButton.disabled = true;
    refreshButton.classList.add('spinning');
    errorMessage.hidden = true;
    ipValue.textContent = 'Loading...';

    try {
      const response = await fetch('https://ipwho.is/', { cache: 'no-store' });
      if (!response.ok) throw new Error(`IP lookup failed (HTTP ${response.status}).`);
      const data = await response.json();
      if (!data || data.success === false) {
        throw new Error(data && data.message ? data.message : 'IP lookup was unsuccessful.');
      }

      const location = [data.city, data.region, data.country].filter(Boolean).join(', ');
      const asn = data.connection && data.connection.asn ? `AS${data.connection.asn}` : '';
      const org = data.connection && (data.connection.org || data.connection.isp)
        ? data.connection.org || data.connection.isp
        : '';
      setInfo('publicIp', data.ip || '—');
      setInfo('isp', data.connection && (data.connection.isp || data.connection.org) || '—');
      setInfo('asnOrg', [asn, org].filter(Boolean).join(' · ') || '—');
      setInfo('location', location || '—');
      timezoneText = data.timezone && data.timezone.id || timezone;
      setInfo('timezone', timezoneText);
      hasLoadedIpInfo = true;
    } catch (error) {
      ipValue.textContent = 'Unavailable';
      errorMessage.textContent = `Could not load visitor IP info: ${error.message}`;
      errorMessage.hidden = false;
    } finally {
      loading = false;
      refreshButton.disabled = false;
      refreshButton.classList.remove('spinning');
      updateClientInfo();
    }
  }

  async function copyText(text) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        return true;
      }
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.style.position = 'fixed';
      textarea.style.left = '-9999px';
      document.body.appendChild(textarea);
      textarea.select();
      const copied = document.execCommand('copy');
      textarea.remove();
      return copied;
    } catch {
      return false;
    }
  }

  toggle.addEventListener('click', () => {
    const opening = popover.hidden;
    popover.hidden = !opening;
    toggle.classList.toggle('active', opening);
    toggle.setAttribute('aria-expanded', String(opening));
    if (opening) {
      updateClientInfo();
      if (!hasLoadedIpInfo) loadIpInfo();
    }
  });

  refreshButton.addEventListener('click', loadIpInfo);
  closeButton.addEventListener('click', () => toggle.click());
  wrapper.querySelector('[data-visitor-copy-ip]').addEventListener('click', async (event) => {
    const button = event.currentTarget;
    if (!ipValue.textContent || ipValue.textContent === '—' || ipValue.textContent === 'Loading...' || ipValue.textContent === 'Unavailable') {
      return;
    }
    const copied = await copyText(ipValue.textContent);
    button.textContent = copied ? 'Copied' : 'Copy failed';
    window.setTimeout(() => { button.textContent = 'Copy IP'; }, 1400);
  });

  wrapper.querySelector('[data-visitor-copy-all]').addEventListener('click', async (event) => {
    const button = event.currentTarget;
    const summary = ['Visitor Network & Client Info'];
    infoElements.forEach((element) => {
      const key = element.closest('.visitor-row').querySelector('.visitor-row-key').textContent;
      summary.push(`${key}: ${element.textContent}`);
    });
    const copied = await copyText(summary.join('\n'));
    button.textContent = copied ? 'Copied All!' : 'Copy failed';
    window.setTimeout(() => { button.textContent = 'Copy All'; }, 1500);
  });

  document.addEventListener('pointerdown', (event) => {
    if (!popover.hidden && !wrapper.contains(event.target)) {
      popover.hidden = true;
      toggle.classList.remove('active');
      toggle.setAttribute('aria-expanded', 'false');
    }
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !popover.hidden) {
      popover.hidden = true;
      toggle.classList.remove('active');
      toggle.setAttribute('aria-expanded', 'false');
      toggle.focus();
    }
  });

  window.addEventListener('online', updateClientInfo);
  window.addEventListener('offline', updateClientInfo);
  window.addEventListener('resize', updateClientInfo);
  updateClientInfo();
})();
