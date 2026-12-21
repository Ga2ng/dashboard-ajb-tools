const { chromium } = require('playwright-core');
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const dotenv = require('dotenv');
const settings = require('../../config/settings.json');

const ENV_PATH = path.resolve(__dirname, '../../.env');
const DEFAULT_REPORT_URL = 'https://erp.esb.co.id/report/report-po-payment';
const DEFAULT_SO_URL = 'https://erp.esb.co.id/stock-opname';
const DEFAULT_MENU_URL = 'https://erp.esb.co.id/menu';

const browserInstances = {
  outlet: null,
  central: null
};

function normalizeProfile(profile) {
  return String(profile || '').toLowerCase() === 'central' ? 'central' : 'outlet';
}

function reloadEnv() {
  dotenv.config({ path: ENV_PATH, override: true });
}

function getReportUrl(profile = 'outlet') {
  reloadEnv();
  const p = normalizeProfile(profile);
  if (p === 'central' && process.env.ESB_REPORT_URL_CENTRAL) {
    return process.env.ESB_REPORT_URL_CENTRAL.trim();
  }
  return (process.env.ESB_REPORT_URL || DEFAULT_REPORT_URL).trim();
}

function getStockOpnameUrl(profile = 'outlet') {
  reloadEnv();
  const p = normalizeProfile(profile);
  if (p === 'central' && process.env.ESB_SO_URL_CENTRAL) {
    return process.env.ESB_SO_URL_CENTRAL.trim();
  }
  return (process.env.ESB_SO_URL || DEFAULT_SO_URL).trim();
}

function getMenuUrl(profile = 'outlet') {
  reloadEnv();
  const p = normalizeProfile(profile);
  if (p === 'central' && process.env.ESB_MENU_URL_CENTRAL) {
    return process.env.ESB_MENU_URL_CENTRAL.trim();
  }
  return (process.env.ESB_MENU_URL || DEFAULT_MENU_URL).trim();
}

function getCdpUrl(profile = 'outlet') {
  reloadEnv();
  const p = normalizeProfile(profile);
  const raw =
    p === 'central'
      ? process.env.CDP_URL_CENTRAL || 'http://127.0.0.1:9223'
      : process.env.CDP_URL || 'http://127.0.0.1:9222';
  const url = raw.trim();
  const parsed = new URL(url);
  if (parsed.hostname !== '127.0.0.1' && parsed.hostname !== 'localhost') {
    throw new Error('Keamanan: CDP_URL hanya boleh mengarah ke localhost / 127.0.0.1');
  }
  return url;
}

function getChromeProfileDir(profile = 'outlet') {
  const p = normalizeProfile(profile);
  return path.resolve(
    __dirname,
    p === 'central' ? '../../data/chrome-profile-central' : '../../data/chrome-profile'
  );
}

function launchChrome(initialMode = 'po', profile = 'outlet') {
  reloadEnv();
  const p = normalizeProfile(profile);
  const chromePath =
    process.env.CHROME_EXECUTABLE_PATH ||
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

  if (!fs.existsSync(chromePath)) {
    throw new Error(`Chrome tidak ditemukan di: ${chromePath}. Periksa CHROME_EXECUTABLE_PATH di .env`);
  }

  const profileDir = getChromeProfileDir(p);
  fs.mkdirSync(profileDir, { recursive: true });

  const cdpUrl = new URL(getCdpUrl(p));
  const port = cdpUrl.port || (p === 'central' ? '9223' : '9222');
  const targetUrl =
    initialMode === 'so'
      ? getStockOpnameUrl(p)
      : initialMode === 'menu'
      ? getMenuUrl(p)
      : getReportUrl(p);

  const child = spawn(
    chromePath,
    [
      `--remote-debugging-port=${port}`,
      '--remote-debugging-address=127.0.0.1',
      `--user-data-dir=${profileDir}`,
      targetUrl
    ],
    {
      detached: true,
      stdio: 'ignore'
    }
  );
  child.unref();

  return {
    launched: true,
    profile: p,
    port,
    profileDir,
    targetUrl
  };
}

async function evaluateSessionState(page) {
  try {
    const url = page.url();
    const title = await page.title().catch(() => '');

    if (!url || url === 'about:blank' || url.startsWith('chrome://')) {
      return {
        url,
        title,
        isEsbDomain: false,
        loggedIn: false,
        onReportPage: false,
        hasPeriodInput: false,
        sessionReady: false,
        onStockOpnamePage: false,
        hasSoDateInput: false,
        soSessionReady: false,
        reason: 'Tab masih kosong — silakan buka & login ke https://erp.esb.co.id',
        soReason: 'Tab masih kosong — silakan buka & login ke https://erp.esb.co.id/stock-opname'
      };
    }

    const lowerUrl = url.toLowerCase();
    const isEsbDomain = lowerUrl.includes('erp.esb.co.id') || lowerUrl.includes('esb.co.id');
    const onReportPage = lowerUrl.includes('/report/report-po-payment');
    const onStockOpnamePage =
      lowerUrl.includes('/stock-opname') && !lowerUrl.includes('/stock-opname/view');
    const onMenuPage =
      /\/menu(\/index|\?|$|#)/.test(lowerUrl) && !lowerUrl.includes('/menu/update');

    const loginSelectors = settings.selectors?.loginIndicators || ["input[type='password']"];
    let hasLoginForm = false;
    for (const sel of loginSelectors) {
      const count = await page.locator(sel).count().catch(() => 0);
      if (count > 0) {
        const visible = await page.locator(sel).first().isVisible().catch(() => false);
        if (visible) {
          hasLoginForm = true;
          break;
        }
      }
    }

    const isLoginUrl = /\/login|sign[\s-]?in/i.test(lowerUrl);
    const loggedIn = isEsbDomain && !hasLoginForm && !isLoginUrl;

    if (!isEsbDomain) {
      return {
        url,
        title,
        isEsbDomain: false,
        loggedIn: false,
        onReportPage: false,
        hasPeriodInput: false,
        sessionReady: false,
        onStockOpnamePage: false,
        hasSoDateInput: false,
        soSessionReady: false,
        reason: 'Tab aktif bukan erp.esb.co.id — silakan buka & login ESB terlebih dahulu',
        soReason: 'Tab aktif bukan erp.esb.co.id — silakan buka & login ESB terlebih dahulu'
      };
    }

    if (!loggedIn) {
      return {
        url,
        title,
        isEsbDomain: true,
        loggedIn: false,
        onReportPage: false,
        hasPeriodInput: false,
        sessionReady: false,
        onStockOpnamePage: false,
        hasSoDateInput: false,
        soSessionReady: false,
        reason: 'Belum login ESB — silakan login manual di Chrome terlebih dahulu',
        soReason: 'Belum login ESB — silakan login manual di Chrome terlebih dahulu'
      };
    }

    const periodSel = settings.selectors?.periodInput || '#popaymentreport-reportdate';
    const hasPeriodInput =
      onReportPage && (await page.locator(periodSel).count().catch(() => 0)) > 0;

    const hasSoDateInput =
      onStockOpnamePage &&
      (await page.locator('#trstockopnameheadform-stockopnamedate').count().catch(() => 0)) > 0;

    const hasMenuSearchInput =
      onMenuPage &&
      (await page.locator('#msmenu-menuname').count().catch(() => 0)) > 0;

    const poReason = !onReportPage
      ? 'Sudah login ESB, namun belum di halaman /report/report-po-payment. Klik "Ke Page Purchase Flow".'
      : hasPeriodInput
      ? 'Siap! Sudah login & berada di halaman Report PO Payment'
      : 'Berada di /report/report-po-payment tetapi input periode belum terlihat';

    const soReason = !onStockOpnamePage
      ? 'Sudah login ESB, namun belum di halaman /stock-opname. Klik "Ke Page Stock Opname".'
      : hasSoDateInput
      ? 'Siap! Sudah login & berada di halaman Stock Opname'
      : 'Berada di /stock-opname tetapi filter tanggal #trstockopnameheadform-stockopnamedate belum terlihat';

    const menuReason = !onMenuPage
      ? 'Sudah login ESB, namun belum di halaman /menu. Klik "Ke Page ESB Menu".'
      : hasMenuSearchInput
      ? 'Siap! Sudah login & berada di halaman ESB Menu (/menu)'
      : 'Berada di /menu tetapi input pencarian #msmenu-menuname belum terlihat';

    return {
      url,
      title,
      isEsbDomain: true,
      loggedIn: true,
      onReportPage,
      hasPeriodInput,
      sessionReady: onReportPage && hasPeriodInput,
      onStockOpnamePage,
      hasSoDateInput,
      soSessionReady: onStockOpnamePage && hasSoDateInput,
      onMenuPage,
      hasMenuSearchInput,
      menuSessionReady: onMenuPage && hasMenuSearchInput,
      reason: poReason,
      soReason,
      menuReason
    };
  } catch (err) {
    return {
      url: '',
      title: '',
      isEsbDomain: false,
      loggedIn: false,
      onReportPage: false,
      hasPeriodInput: false,
      sessionReady: false,
      onStockOpnamePage: false,
      hasSoDateInput: false,
      soSessionReady: false,
      reason: `Gagal memeriksa halaman: ${err.message}`,
      soReason: `Gagal memeriksa halaman: ${err.message}`
    };
  }
}

function pickBestPage(contexts, preferMode = null) {
  const allPages = [];
  for (const ctx of contexts) {
    for (const p of ctx.pages()) {
      allPages.push(p);
    }
  }
  if (allPages.length === 0) return { allPages, selected: null };

  if (preferMode === 'menu') {
    const menuPage = allPages.find((p) => {
      const u = p.url().toLowerCase();
      return /\/menu(\/index|\?|$|#)/.test(u);
    });
    if (menuPage) return { allPages, selected: menuPage };
  }

  if (preferMode === 'so') {
    const soPage = allPages.find((p) => {
      const u = p.url().toLowerCase();
      return u.includes('/stock-opname') && !u.includes('/stock-opname/view');
    });
    if (soPage) return { allPages, selected: soPage };
  }

  if (preferMode === 'po') {
    const poPage = allPages.find((p) =>
      p.url().toLowerCase().includes('/report/report-po-payment')
    );
    if (poPage) return { allPages, selected: poPage };
  }

  const exactTarget = allPages.find((p) => {
    const u = p.url().toLowerCase();
    return (
      u.includes('/report/report-po-payment') ||
      (u.includes('/stock-opname') && !u.includes('/stock-opname/view'))
    );
  });
  if (exactTarget) return { allPages, selected: exactTarget };

  const esbPage = allPages.find((p) => p.url().toLowerCase().includes('erp.esb.co.id'));
  if (esbPage) return { allPages, selected: esbPage };

  const nonBlank = allPages.find(
    (p) => p.url() && p.url() !== 'about:blank' && !p.url().startsWith('chrome://')
  );
  return { allPages, selected: nonBlank || allPages[0] };
}

async function connectBrowser(profile = 'outlet') {
  const p = normalizeProfile(profile);
  const cdpUrl = getCdpUrl(p);

  if (browserInstances[p] && browserInstances[p].isConnected()) {
    return getBrowserStatus(p);
  }

  const instance = await chromium.connectOverCDP(cdpUrl, { timeout: 8000 });
  instance.on('disconnected', () => {
    browserInstances[p] = null;
  });
  browserInstances[p] = instance;

  return getBrowserStatus(p);
}

async function navigateToReportPage(profile = 'outlet') {
  const p = normalizeProfile(profile);
  const page = getActivePage('po', p);
  const targetUrl = getReportUrl(p);
  await page.goto(targetUrl, {
    waitUntil: 'domcontentloaded',
    timeout: settings.pageTimeoutMs || 45000
  });
  await page.bringToFront().catch(() => {});
  return evaluateSessionState(page);
}

async function navigateToStockOpnamePage(profile = 'outlet') {
  const p = normalizeProfile(profile);
  const page = getActivePage('so', p);
  const targetUrl = getStockOpnameUrl(p);
  await page.goto(targetUrl, {
    waitUntil: 'domcontentloaded',
    timeout: settings.pageTimeoutMs || 45000
  });
  await page.bringToFront().catch(() => {});
  return evaluateSessionState(page);
}

async function navigateToMenuPage(profile = 'outlet') {
  const p = normalizeProfile(profile);
  const page = getActivePage('menu', p);
  const targetUrl = getMenuUrl(p);
  await page.goto(targetUrl, {
    waitUntil: 'domcontentloaded',
    timeout: settings.pageTimeoutMs || 45000
  });
  await page.bringToFront().catch(() => {});
  return evaluateSessionState(page);
}

async function disconnectBrowser(profile = 'outlet') {
  const p = normalizeProfile(profile);
  if (browserInstances[p]) {
    try {
      await browserInstances[p].close();
    } catch (_) {}
    browserInstances[p] = null;
  }
  return { connected: false, profile: p };
}

async function getBrowserStatus(profile = 'outlet') {
  const p = normalizeProfile(profile);
  const cdpUrl = getCdpUrl(p);
  const instance = browserInstances[p];
  if (!instance || !instance.isConnected()) {
    browserInstances[p] = null;
    return {
      profile: p,
      connected: false,
      cdpUrl,
      reportUrl: getReportUrl(p),
      stockOpnameUrl: getStockOpnameUrl(p),
      tabCount: 0,
      activeTab: null
    };
  }

  const contexts = instance.contexts();
  const { allPages, selected } = pickBestPage(contexts);
  const activeTab = selected ? await evaluateSessionState(selected) : null;

  return {
    profile: p,
    connected: true,
    cdpUrl,
    reportUrl: getReportUrl(p),
    stockOpnameUrl: getStockOpnameUrl(p),
    tabCount: allPages.length,
    activeTab
  };
}

function getActivePage(preferMode = null, profile = 'outlet') {
  const p = normalizeProfile(profile);
  const instance = browserInstances[p];
  if (!instance || !instance.isConnected()) {
    throw new Error(
      `Browser ${p.toUpperCase()} belum terhubung (${getCdpUrl(p)}). Klik tombol Connect CDP terlebih dahulu.`
    );
  }
  const { selected } = pickBestPage(instance.contexts(), preferMode);
  if (!selected) {
    throw new Error(`Tidak ada tab yang terbuka di Chrome ${p.toUpperCase()}.`);
  }
  return selected;
}

module.exports = {
  normalizeProfile,
  connectBrowser,
  disconnectBrowser,
  getBrowserStatus,
  getActivePage,
  launchChrome,
  navigateToReportPage,
  navigateToStockOpnamePage,
  navigateToMenuPage,
  evaluateSessionState,
  getReportUrl,
  getStockOpnameUrl,
  getMenuUrl,
  getCdpUrl
};
