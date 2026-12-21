const fs = require('fs');
const path = require('path');
const { evaluateSessionState, getMenuUrl } = require('../browser/connect');

const MENU_LOGS_DIR = path.resolve(__dirname, '../../data/menu-price-logs');

const KNOWN_CHANNELS = [
  'DINE IN',
  'TAKEAWAY',
  'GRABFOOD',
  'SHOPEEFOOD',
  'GOFOOD',
  'ESB ORDER'
];

const KNOWN_MENU_TEMPLATES = [
  'DINE IN - CIAMSO BANDUNG',
  'DINE IN - CIAMSO BANYUWANGI',
  'DINE IN - CIAMSO JEMBER',
  'DINE IN - CIAMSO MALANG',
  'DINE IN - CIAMSO REST AREA',
  'DINE IN - CIAMSO YOGYAKARTA',
  'DINE IN - COFFEE & EATRY',
  'DINE IN - HALAMAN 78',
  'DINE IN - KAPULAGA HERITAGE',
  'DINE IN - KEDAI CIAMSO',
  'DINE IN - OTEWEKOPI',
  'DINE IN - PASAR TERANG BY KEDAI CIAMSO',
  'DINE IN CIAMSO JEMURSARI',
  'DINE IN CIAMSO TA',
  'DINE IN CIAMSO UNESA',
  'DINE IN PASURUAN',
  'ESB ORDER',
  'GOFOOD - COFFEE & EATRY',
  'GOFOOD - KEDAI CIAMSO',
  'GOFOOD - OTEWEKOPI',
  'GRABFOOD - CIAMSO BANDUNG',
  'GRABFOOD - CIAMSO BANYUWANGI',
  'GRABFOOD - CIAMSO JEMBER',
  'GRABFOOD - CIAMSO JOGJA',
  'GRABFOOD - CIAMSO MALANG',
  'GRABFOOD - CIAMSO PASURUAN',
  'GRABFOOD - COFFEE & EATRY',
  'GRABFOOD - HALAMAN 78',
  'GRABFOOD - KEDAI CIAMSO',
  'GRABFOOD - OTEWEKOPI',
  'SHOPEEFOOD - COFFEE & EATRY',
  'SHOPEEFOOD - KEDAI CIAMSO',
  'SHOPEEFOOD - OTEWEKOPI',
  'TAKEAWAY - COFFEE & EATRY',
  'TAKEAWAY - HALAMAN 78',
  'TAKEAWAY - KAPULAGA HERITAGE',
  'TAKEAWAY - OTEWEKOPI',
  'TAKEAWAY - PASAR TERANG BY KEDAI CIAMSO',
  'TAKEAWAY- KEDAI CIAMSO'
];

function parseNumericPrice(val) {
  if (val === null || val === undefined || val === '') return null;
  if (typeof val === 'number') return Number.isFinite(val) ? Math.round(val) : null;
  let s = String(val)
    .replace(/Rp\.?/gi, '')
    .replace(/\s+/g, '')
    .trim();
  if (!s) return null;

  // Format campuran: 25,000.00 (US) vs 25.000,00 (ID)
  if (s.includes(',') && s.includes('.')) {
    if (s.lastIndexOf('.') > s.lastIndexOf(',')) {
      const n = Number(s.replace(/,/g, ''));
      return Number.isFinite(n) ? Math.round(n) : null;
    }
    const n = Number(s.replace(/\./g, '').replace(',', '.'));
    return Number.isFinite(n) ? Math.round(n) : null;
  }

  // Pemisah ribuan Indonesia (misal 25.000 atau 1.250.000) -> cek SEBELUM desimal!
  if (/^-?\d{1,3}(\.\d{3})+$/.test(s)) {
    const n = Number(s.replace(/\./g, ''));
    return Number.isFinite(n) ? Math.round(n) : null;
  }

  // Pemisah ribuan koma (misal 25,000 atau 1,250,000)
  if (/^-?\d{1,3}(,\d{3})+$/.test(s)) {
    const n = Number(s.replace(/,/g, ''));
    return Number.isFinite(n) ? Math.round(n) : null;
  }

  // Desimal koma (misal 25000,50)
  if (/^-?\d+,\d{1,4}$/.test(s)) {
    const n = Number(s.replace(',', '.'));
    return Number.isFinite(n) ? Math.round(n) : null;
  }

  // Desimal titik (misal 25000.00 atau 23400.5)
  if (/^-?\d+\.\d{1,4}$/.test(s)) {
    const n = Number(s);
    return Number.isFinite(n) ? Math.round(n) : null;
  }

  const n = Number(s.replace(/[^0-9.-]/g, ''));
  return Number.isFinite(n) ? Math.round(n) : null;
}

function normalizeTextKey(str) {
  return String(str || '')
    .toUpperCase()
    .replace(/&AMP;/g, '&')
    .replace(/[^A-Z0-9&]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function detectChannelFromTemplateName(templateName) {
  const up = normalizeTextKey(templateName);
  if (up.startsWith('GRABFOOD') || up.startsWith('GRAB FOOD')) return 'GRABFOOD';
  if (up.startsWith('SHOPEEFOOD') || up.startsWith('SHOPEE FOOD')) return 'SHOPEEFOOD';
  if (up.startsWith('GOFOOD') || up.startsWith('GO FOOD')) return 'GOFOOD';
  if (up.startsWith('TAKEAWAY') || up.startsWith('TAKE AWAY')) return 'TAKEAWAY';
  if (up.startsWith('DINE IN') || up.startsWith('DINEIN')) return 'DINE IN';
  if (up.startsWith('ESB ORDER')) return 'ESB ORDER';
  return 'OTHER';
}

function normalizeChannelName(ch) {
  const up = normalizeTextKey(ch);
  if (!up) return '';
  if (up.includes('GRAB')) return 'GRABFOOD';
  if (up.includes('SHOPEE')) return 'SHOPEEFOOD';
  if (up.includes('GOFOOD') || up.includes('GO FOOD')) return 'GOFOOD';
  if (up.includes('TAKE')) return 'TAKEAWAY';
  if (up.includes('DINE')) return 'DINE IN';
  if (up.includes('ESB')) return 'ESB ORDER';
  return up;
}

function stripChannelPrefix(templateName) {
  let s = normalizeTextKey(templateName);
  s = s.replace(/^(GRAB\s*FOOD|GRABFOOD|SHOPEE\s*FOOD|SHOPEEFOOD|GO\s*FOOD|GOFOOD|TAKE\s*AWAY|TAKEAWAY|DINE\s*IN|DINEIN|ESB\s*ORDER)\s*/, '');
  return s.trim();
}

function normalizeOutletAlias(str) {
  let s = stripChannelPrefix(str);
  s = s.replace(/\bYOGYAKARTA\b/g, 'JOGJA');
  s = s.replace(/\bOTEWE\s+KOPI\b/g, 'OTEWEKOPI');
  s = s.replace(/\bEATRY\b/g, 'EATERY');
  return s.replace(/\s+/g, ' ').trim();
}

function isOutletMatch(targetOutletStr, rowTemplateName) {
  const outUp = String(targetOutletStr || '').trim().toUpperCase();
  if (!outUp || outUp === 'ALL' || outUp === 'SEMUA') return true;

  const targetAlias = normalizeOutletAlias(outUp);
  const rowAlias = normalizeOutletAlias(rowTemplateName);
  if (!targetAlias || !rowAlias) return false;

  if (rowAlias === targetAlias) return true;
  // Khusus kasus "DINE IN PASURUAN" vs "GRABFOOD - CIAMSO PASURUAN"
  if (`CIAMSO ${rowAlias}` === targetAlias || rowAlias === `CIAMSO ${targetAlias}`) return true;
  return false;
}

/**
 * Ekstrak kolom harga per channel berdasarkan keyword di objek JSON.
 * Contoh: harga_grab -> GRABFOOD, harga_shopee -> SHOPEEFOOD, harga_offline -> DINE IN & TAKEAWAY.
 * Mengabaikan kolom non-harga jual seperti nett_diterima / hpp / modal / komisi.
 */
function extractChannelPriceColumns(item) {
  const results = [];
  const explicitChannels = new Set();
  let offlinePrice = null;

  for (const [rawKey, rawVal] of Object.entries(item)) {
    const k = String(rawKey || '').toLowerCase().trim();
    if (!k) continue;
    // Abaikan field nama/outlet/nett/hpp/modal
    if (
      k.includes('nama') ||
      k.includes('menu') ||
      k.includes('outlet') ||
      k.includes('branch') ||
      k.includes('nett') ||
      k.includes('net_') ||
      k.includes('diterima') ||
      k.includes('hpp') ||
      k.includes('modal') ||
      k.includes('komisi') ||
      k.includes('margin') ||
      k === 'active' ||
      k === 'channel' ||
      k === 'mode' ||
      k === 'prices'
    ) {
      continue;
    }

    const parsed = parseNumericPrice(rawVal);
    if (parsed === null || parsed < 0) continue;

    if (k.includes('grab')) {
      explicitChannels.add('GRABFOOD');
      results.push({ channel: 'GRABFOOD', price: parsed, sourceKey: rawKey });
    } else if (k.includes('shopee')) {
      explicitChannels.add('SHOPEEFOOD');
      results.push({ channel: 'SHOPEEFOOD', price: parsed, sourceKey: rawKey });
    } else if (k.includes('gofood') || k.includes('go_food') || k.includes('gojek')) {
      explicitChannels.add('GOFOOD');
      results.push({ channel: 'GOFOOD', price: parsed, sourceKey: rawKey });
    } else if (k.includes('takeaway') || k.includes('take_away')) {
      explicitChannels.add('TAKEAWAY');
      results.push({ channel: 'TAKEAWAY', price: parsed, sourceKey: rawKey });
    } else if (k.includes('dinein') || k.includes('dine_in')) {
      explicitChannels.add('DINE IN');
      results.push({ channel: 'DINE IN', price: parsed, sourceKey: rawKey });
    } else if (k.includes('esb_order') || k.includes('esborder')) {
      explicitChannels.add('ESB ORDER');
      results.push({ channel: 'ESB ORDER', price: parsed, sourceKey: rawKey });
    } else if (k.includes('offline') || k.includes('normal')) {
      offlinePrice = { price: parsed, sourceKey: rawKey };
    }
  }

  if (offlinePrice) {
    if (!explicitChannels.has('DINE IN')) {
      results.push({ channel: 'DINE IN', price: offlinePrice.price, sourceKey: offlinePrice.sourceKey });
    }
    if (!explicitChannels.has('TAKEAWAY')) {
      results.push({ channel: 'TAKEAWAY', price: offlinePrice.price, sourceKey: offlinePrice.sourceKey });
    }
  }

  return results;
}

function pickField(obj, candidates) {
  if (!obj || typeof obj !== 'object') return undefined;
  const keys = Object.keys(obj);
  for (const cand of candidates) {
    if (obj[cand] !== undefined && obj[cand] !== '') return obj[cand];
    const found = keys.find((k) => k.toLowerCase() === cand.toLowerCase());
    if (found && obj[found] !== undefined && obj[found] !== '') return obj[found];
  }
  return undefined;
}

/**
 * Normalisasi file JSON upload menjadi daftar terstruktur & dikelompokkan per menuName.
 * Mendukung:
 * 1) Array objek: [{ menuName, outlet / menuTemplateName, channel?, price, active? }]
 * 2) Grouped objek: [{ menuName, prices: { "DINE IN - CIAMSO BANDUNG": 25000 } }]
 * 3) Wrapper objek: { rows: [...] } / { items: [...] } / { data: [...] }
 */
function normalizeUploadedPriceJson(rawJson) {
  let list = [];
  if (Array.isArray(rawJson)) {
    list = rawJson;
  } else if (rawJson && typeof rawJson === 'object') {
    if (Array.isArray(rawJson.rows)) list = rawJson.rows;
    else if (Array.isArray(rawJson.items)) list = rawJson.items;
    else if (Array.isArray(rawJson.data)) list = rawJson.data;
    else if (Array.isArray(rawJson.menus)) list = rawJson.menus;
    else throw new Error('Format JSON harus berupa Array atau objek berisi field "rows" / "items" / "data".');
  } else {
    throw new Error('Isi file JSON tidak valid.');
  }

  const flatEntries = [];
  const errors = [];

  for (let i = 0; i < list.length; i++) {
    const item = list[i];
    if (!item || typeof item !== 'object') continue;

    const menuName = String(
      pickField(item, [
        'nama_menu_system',
        'namaMenuSystem',
        'menu_name_system',
        'menuNameSystem',
        'menuName',
        'menu_name',
        'namaMenu',
        'nama_menu',
        'menu',
        'Nama Menu',
        'Menu Name'
      ]) || ''
    ).trim();

    if (!menuName) {
      errors.push(`Baris #${i + 1}: field "nama_menu_system" / "menuName" kosong.`);
      continue;
    }

    // Format B: { menuName, prices: { "DINE IN - CIAMSO BANDUNG": 25000, ... } }
    if (item.prices && typeof item.prices === 'object' && !Array.isArray(item.prices)) {
      for (const [tplKey, pVal] of Object.entries(item.prices)) {
        const price = parseNumericPrice(pVal);
        if (price === null || price < 0) {
          errors.push(`Baris #${i + 1} (${menuName} -> ${tplKey}): harga tidak valid (${pVal}).`);
          continue;
        }
        flatEntries.push({
          menuName,
          menuTemplateName: String(tplKey).trim(),
          outlet: '',
          channel: detectChannelFromTemplateName(tplKey) !== 'OTHER' ? detectChannelFromTemplateName(tplKey) : '',
          price,
          active: item.active !== undefined ? Boolean(item.active) : true
        });
      }
      continue;
    }

    const menuTemplateName = String(
      pickField(item, ['menuTemplateName', 'menu_template_name', 'templateName', 'template', 'Menu Template Name']) || ''
    ).trim();
    const outlet = String(
      pickField(item, ['outlet', 'branch', 'branch_name', 'Outlet', 'Branch']) || ''
    ).trim();

    // Format C: Multi-channel price columns by keyword (misal: harga_grab, harga_shopee, harga_offline, harga_gofood)
    const channelCols = extractChannelPriceColumns(item);
    if (channelCols.length > 0) {
      for (const col of channelCols) {
        flatEntries.push({
          menuName,
          menuTemplateName,
          outlet: outlet || (!menuTemplateName ? 'ALL' : ''),
          channel: col.channel,
          price: col.price,
          sourceKey: col.sourceKey,
          active: item.active !== undefined ? Boolean(item.active) : true
        });
      }
      continue;
    }

    // Format A: Flat row standar dengan 1 field "price" / "harga"
    const channelRaw = String(
      pickField(item, ['channel', 'mode', 'Channel', 'Mode']) || ''
    ).trim();
    const priceRaw = pickField(item, ['price', 'newPrice', 'new_price', 'harga', 'hargaBaru', 'Harga', 'Price']);
    const price = parseNumericPrice(priceRaw);

    if (price === null || price < 0) {
      errors.push(`Baris #${i + 1} (${menuName}): tidak ditemukan kolom harga valid (price / harga_grab / harga_offline / dll).`);
      continue;
    }

    flatEntries.push({
      menuName,
      menuTemplateName,
      outlet: outlet || (!menuTemplateName ? 'ALL' : ''),
      channel: normalizeChannelName(channelRaw || (menuTemplateName ? detectChannelFromTemplateName(menuTemplateName) : '')),
      price,
      active: item.active !== undefined ? Boolean(item.active) : true
    });
  }

  if (flatEntries.length === 0) {
    throw new Error(
      errors.length > 0
        ? `Tidak ada baris valid di JSON. Contoh error: ${errors[0]}`
        : 'File JSON tidak memiliki data update harga yang valid.'
    );
  }

  // Kelompokkan per menuName agar tiap menu cukup dibuka & di-Save 1x
  const groupedMap = new Map();
  for (const e of flatEntries) {
    const key = e.menuName.toUpperCase();
    if (!groupedMap.has(key)) {
      groupedMap.set(key, { menuName: e.menuName, entries: [] });
    }
    groupedMap.get(key).entries.push(e);
  }

  return {
    totalEntries: flatEntries.length,
    totalMenus: groupedMap.size,
    groupedMenus: Array.from(groupedMap.values()),
    flatEntries,
    parseWarnings: errors.slice(0, 20)
  };
}

function doesEntryMatchTemplateRow(entry, row, selectedChannelsSet, selectedTemplatesNormSet) {
  const rowChannel = detectChannelFromTemplateName(row.menuTemplateName);
  const rowNorm = normalizeTextKey(row.menuTemplateName);

  // 1. Wajib lolos filter Channel yang dipilih user di dashboard sebelum inject
  if (selectedChannelsSet.size > 0 && !selectedChannelsSet.has(rowChannel)) {
    return false;
  }

  // 2. WAJIB cocok persis dengan daftar Branch / Menu Template yang dicentang user di dashboard!
  if (!selectedTemplatesNormSet || selectedTemplatesNormSet.size === 0) {
    return false;
  }
  if (!selectedTemplatesNormSet.has(rowNorm)) {
    return false;
  }

  // 3. Jika entry JSON sendiri menyebutkan channel spesifik, wajib cocok
  if (entry.channel && entry.channel !== 'OTHER' && entry.channel !== rowChannel) {
    return false;
  }

  // 4. Jika entry JSON menyebutkan menuTemplateName spesifik, wajib cocok
  if (entry.menuTemplateName) {
    const targetNorm = normalizeTextKey(entry.menuTemplateName);
    if (targetNorm === rowNorm) return true;
    return isOutletMatch(entry.menuTemplateName, row.menuTemplateName);
  }

  // 5. Jika entry JSON menyebutkan outlet spesifik, wajib cocok
  return isOutletMatch(entry.outlet, row.menuTemplateName);
}

function generateRunId() {
  const now = new Date();
  const ymd = now.toISOString().slice(0, 10).replace(/-/g, '');
  const hms = now.toTimeString().slice(0, 8).replace(/:/g, '');
  return `MP-${ymd}-${hms}`;
}

function toCsvCell(val) {
  const s = String(val === null || val === undefined ? '' : val);
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function saveMenuPriceRunArtifacts(runData) {
  const runDir = path.join(MENU_LOGS_DIR, runData.runId);
  fs.mkdirSync(runDir, { recursive: true });

  const jsonFileName = `Backup_MenuPrice_${runData.runId}.json`;
  const csvFileName = `Audit_MenuPrice_${runData.runId}.csv`;
  const jsonPath = path.join(runDir, jsonFileName);
  const csvPath = path.join(runDir, csvFileName);
  const manifestPath = path.join(runDir, 'manifest.json');

  fs.writeFileSync(jsonPath, JSON.stringify(runData, null, 2), 'utf8');

  const csvHeader = [
    'MenuName',
    'Status',
    'RowKey',
    'MenuTemplateID',
    'MenuTemplateName',
    'Channel',
    'OldActive',
    'NewActive',
    'OldPrice',
    'NewPrice',
    'DiffPrice',
    'Verified',
    'Message'
  ];
  const csvLines = [csvHeader.join(',')];

  for (const m of runData.menus || []) {
    if (!m.changes || m.changes.length === 0) {
      csvLines.push(
        [
          m.menuName,
          m.status,
          '',
          '',
          '',
          '',
          '',
          '',
          '',
          '',
          '',
          '',
          m.message || ''
        ]
          .map(toCsvCell)
          .join(',')
      );
      continue;
    }
    for (const ch of m.changes) {
      csvLines.push(
        [
          m.menuName,
          m.status,
          ch.rowKey,
          ch.menuTemplateID,
          ch.menuTemplateName,
          ch.channel,
          ch.oldActive ? 'YES' : 'NO',
          ch.newActive ? 'YES' : 'NO',
          ch.oldPrice,
          ch.newPrice,
          Number(ch.newPrice) - Number(ch.oldPrice),
          ch.verified ? 'OK' : 'FAIL',
          m.message || ''
        ]
          .map(toCsvCell)
          .join(',')
      );
    }
  }
  fs.writeFileSync(csvPath, '\uFEFF' + csvLines.join('\r\n'), 'utf8');

  const manifest = {
    runId: runData.runId,
    createdAt: runData.startedAt,
    finishedAt: runData.finishedAt,
    profile: runData.profile,
    dryRun: runData.dryRun,
    stoppedByUser: Boolean(runData.stoppedByUser),
    selectedChannels: runData.selectedChannels,
    selectedTemplates: runData.selectedTemplates || [],
    sourceFileName: runData.sourceFileName,
    totalMenus: runData.summary.totalMenus,
    savedMenus: runData.summary.savedMenus,
    totalTemplatesUpdated: runData.summary.totalTemplatesUpdated,
    failedMenus: runData.summary.failedMenus,
    notFoundMenus: runData.summary.notFoundMenus,
    jsonFileName,
    jsonPath,
    csvFileName,
    csvPath
  };
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf8');
  return manifest;
}

function listSavedMenuPriceRuns() {
  if (!fs.existsSync(MENU_LOGS_DIR)) return [];
  const dirs = fs
    .readdirSync(MENU_LOGS_DIR, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name);

  const runs = [];
  for (const d of dirs) {
    const mp = path.join(MENU_LOGS_DIR, d, 'manifest.json');
    if (!fs.existsSync(mp)) continue;
    try {
      runs.push(JSON.parse(fs.readFileSync(mp, 'utf8')));
    } catch (_) {}
  }
  runs.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  return runs.slice(0, 30);
}

/**
 * Menjalankan batch UPDATE MENU PRICE di https://erp.esb.co.id/menu via CDP.
 */
async function runMenuPriceUpdater(
  page,
  {
    groupedMenus,
    selectedChannels = [],
    selectedTemplates = [],
    setActiveOnUpdate = true,
    dryRun = false,
    sourceFileName = 'upload.json',
    profile = 'outlet',
    shouldStop,
    onProgress
  }
) {
  const menuUrl = getMenuUrl(profile);
  const selectedChannelsSet = new Set(
    (selectedChannels || []).map(normalizeChannelName).filter(Boolean)
  );
  if (selectedChannelsSet.size === 0) {
    throw new Error('Pilih minimal 1 mode channel (DINE IN / TAKEAWAY / GRABFOOD / SHOPEEFOOD / GOFOOD).');
  }

  const cleanSelectedTemplates = (selectedTemplates || [])
    .map((t) => String(t || '').trim())
    .filter(Boolean);
  if (cleanSelectedTemplates.length === 0) {
    throw new Error('Wajib centang minimal 1 Branch / Menu Template spesifik sebelum inject harga!');
  }
  const selectedTemplatesNormSet = new Set(cleanSelectedTemplates.map(normalizeTextKey));

  onProgress?.({
    stage: 'checking',
    percent: 4,
    message: 'Memeriksa sesi login & halaman ESB Menu (/menu)...'
  });

  let session = await evaluateSessionState(page);
  if (!session.isEsbDomain || !session.loggedIn) {
    throw new Error(session.reason || 'Wajib login ESB di Chrome CDP terlebih dahulu.');
  }

  if (!session.onMenuPage || !session.hasMenuSearchInput) {
    onProgress?.({
      stage: 'navigating',
      percent: 7,
      message: `Membuka halaman ESB Menu: ${menuUrl}...`
    });
    await page.goto(menuUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForSelector('#msmenu-menuname', { timeout: 15000 }).catch(() => {});
    session = await evaluateSessionState(page);
  }

  if (!session.menuSessionReady) {
    throw new Error(
      session.menuReason || 'Input pencarian #msmenu-menuname tidak ditemukan di halaman /menu.'
    );
  }

  const runId = generateRunId();
  const startedAt = new Date().toISOString();
  const runData = {
    runId,
    profile,
    startedAt,
    finishedAt: null,
    dryRun: Boolean(dryRun),
    stoppedByUser: false,
    setActiveOnUpdate: Boolean(setActiveOnUpdate),
    selectedChannels: Array.from(selectedChannelsSet),
    selectedTemplates: cleanSelectedTemplates,
    sourceFileName,
    summary: {
      totalMenus: groupedMenus.length,
      processedMenus: 0,
      savedMenus: 0,
      skippedMenus: 0,
      notFoundMenus: 0,
      failedMenus: 0,
      totalTemplatesUpdated: 0
    },
    menus: []
  };

  // Simpan manifest awal segera sebelum loop dimulai
  saveMenuPriceRunArtifacts(runData);

  const context = page.context();

  for (let idx = 0; idx < groupedMenus.length; idx++) {
    if (shouldStop?.()) {
      runData.stoppedByUser = true;
      break;
    }

    const group = groupedMenus[idx];
    const pct = Math.min(95, 10 + Math.round(((idx + 1) / groupedMenus.length) * 84));
    onProgress?.({
      stage: 'updating',
      percent: pct,
      totalMenus: groupedMenus.length,
      processedMenus: idx,
      currentMenuName: group.menuName,
      message: `[${idx + 1}/${groupedMenus.length}] Mencari menu "${group.menuName}"...`
    });

    const menuAudit = {
      menuName: group.menuName,
      status: 'PENDING',
      editUrl: '',
      backupBefore: [],
      changes: [],
      message: ''
    };
    runData.menus.push(menuAudit);

    let editPage = null;
    try {
      // 1. Search menu name pada #msmenu-menuname
      const searchInput = page.locator('#msmenu-menuname').first();
      await searchInput.waitFor({ state: 'visible', timeout: 10000 });
      await searchInput.click();
      await searchInput.fill('');
      await searchInput.fill(group.menuName);

      // Submit pencarian (Enter atau tombol search/submit)
      await Promise.all([
        page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {}),
        searchInput.press('Enter')
      ]);
      await page.waitForTimeout(900);

      // Derive brand/outlet hints dari branch yang dipilih di awal agar saat pencarian double memilih category/outlet yang sesuai
      const brandHints = (() => {
        const hints = [];
        const add = (h) => {
          const u = String(h || '').toUpperCase().trim();
          if (u && !hints.includes(u)) hints.push(u);
        };
        for (const tpl of cleanSelectedTemplates) {
          const up = String(tpl || '').toUpperCase();
          if (up.includes('PASAR TERANG')) {
            add('PASAR TERANG');
            add('KEDAI CIAMSO');
          } else if (up.includes('CIAMSO') || up.includes('PASURUAN')) {
            add('BEVERAGE - KEDAI CIAMSO');
            add('KEDAI CIAMSO');
            add('CIAMSO');
          } else if (up.includes('OTEWE')) {
            add('OTEWEKOPI');
            add('OTEWE KOPI');
          } else if (up.includes('COFFEE')) {
            add('COFFEE & EATRY');
            add('COFFEE & EATERY');
          } else if (up.includes('HALAMAN 78')) {
            add('HALAMAN 78');
          } else if (up.includes('KAPULAGA')) {
            add('KAPULAGA HERITAGE');
            add('KAPULAGA');
          }
        }
        return hints;
      })();

      // Jika form punya tombol search eksplisit dan tabel belum ter-filter, klik tombol submit form
      const matchedRowInfo = await page.evaluate(
        ({ targetMenu, hints }) => {
          const normTarget = String(targetMenu || '').trim().toUpperCase();
          const rows = Array.from(document.querySelectorAll('table tbody tr'));
          const candidates = [];

          for (const tr of rows) {
            const editIcon = tr.querySelector('i.glyphicon-pencil');
            if (!editIcon) continue;
            const editAnchor = editIcon.closest('a');
            const href = editAnchor ? editAnchor.getAttribute('href') : '';
            const cells = Array.from(tr.querySelectorAll('td')).map((td) =>
              String(td.textContent || '').trim()
            );
            const rowText = cells.join(' | ').toUpperCase();
            const exact = cells.some((c) => c.toUpperCase() === normTarget);
            const partial = cells.some((c) => c.toUpperCase().includes(normTarget));

            // Hitung skor kecocokan category / brand sesuai branch yang dipilih
            let brandScore = 0;
            for (let hi = 0; hi < hints.length; hi++) {
              if (rowText.includes(hints[hi])) {
                brandScore += (hints.length - hi) * 30;
              }
            }
            candidates.push({ href, cells, rowText, exact, partial, brandScore });
          }

          const exactMatches = candidates.filter((c) => c.exact);
          if (exactMatches.length === 1) {
            return { found: true, mode: 'exact', match: exactMatches[0], totalRows: candidates.length };
          }
          if (exactMatches.length > 1) {
            // Double row: pilih yang brandScore tertinggi (misal BEVERAGE - KEDAI CIAMSO / KEDAI CIAMSO sesuai branch)
            exactMatches.sort((a, b) => b.brandScore - a.brandScore);
            return {
              found: true,
              mode: 'exact_by_brand',
              match: exactMatches[0],
              totalRows: candidates.length
            };
          }

          const partialMatches = candidates.filter((c) => c.partial);
          if (partialMatches.length === 1) {
            return { found: true, mode: 'single_partial', match: partialMatches[0], totalRows: candidates.length };
          }
          if (partialMatches.length > 1) {
            const brandMatched = partialMatches.filter((c) => c.brandScore > 0);
            if (brandMatched.length >= 1) {
              brandMatched.sort((a, b) => b.brandScore - a.brandScore);
              return {
                found: true,
                mode: 'partial_by_brand',
                match: brandMatched[0],
                totalRows: candidates.length
              };
            }
          }
          return { found: false, totalRows: candidates.length };
        },
        { targetMenu: group.menuName, hints: brandHints }
      );

      if (!matchedRowInfo.found || !matchedRowInfo.match?.href) {
        menuAudit.status = 'NOT_FOUND';
        menuAudit.message = `Menu "${group.menuName}" tidak ditemukan secara tepat pada hasil pencarian (${matchedRowInfo.totalRows} baris tampil).`;
        runData.summary.notFoundMenus += 1;
        continue;
      }

      const fullEditUrl = new URL(matchedRowInfo.match.href, 'https://erp.esb.co.id').toString();
      menuAudit.editUrl = fullEditUrl;

      // 2. Buka halaman Edit di tab baru agar filter & state halaman /menu tetap aman
      editPage = await context.newPage();
      await editPage.goto(fullEditUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
      await editPage.waitForSelector('#menu-template-table tbody tr', { timeout: 20000 });
      await editPage.waitForTimeout(500);

      // 3. BACKUP SEBELUM UBAH: Baca seluruh baris #menu-template-table
      const tableRows = await editPage.evaluate(() => {
        const trs = Array.from(document.querySelectorAll('#menu-template-table tbody tr'));
        return trs.map((tr) => {
          const rowKey = tr.getAttribute('id') || '';
          const idInput = tr.querySelector('input.menuTemplateID');
          const nameInput = tr.querySelector('input.menuTemplateName');
          const activeChk = tr.querySelector('input.menuTemplateDetailFlagActive');
          const priceInput = tr.querySelector('input.price');
          const tdText = tr.querySelector('td')?.textContent || '';
          const tplName = String((nameInput && nameInput.value) || tdText || '').trim();
          return {
            rowKey,
            menuTemplateID: idInput ? String(idInput.value || '').trim() : '',
            menuTemplateName: tplName,
            oldActive: activeChk ? Boolean(activeChk.checked) : false,
            oldPriceRaw: priceInput ? String(priceInput.value || '') : '0'
          };
        });
      });

      menuAudit.backupBefore = tableRows.map((r) => ({
        rowKey: r.rowKey,
        menuTemplateID: r.menuTemplateID,
        menuTemplateName: r.menuTemplateName,
        channel: detectChannelFromTemplateName(r.menuTemplateName),
        oldActive: r.oldActive,
        oldPrice: parseNumericPrice(r.oldPriceRaw) || 0
      }));

      // WRITE-AHEAD BACKUP: Simpan snapshot harga SEBELUM update ke disk SEBELUM menyentuh input/Save!
      saveMenuPriceRunArtifacts(runData);

      // 4. Tentukan baris mana saja yang perlu diupdate berdasarkan JSON + Channel + Branch Terpilih
      const plannedUpdates = [];
      for (const row of menuAudit.backupBefore) {
        let matchedEntry = null;
        for (const entry of group.entries) {
          if (doesEntryMatchTemplateRow(entry, row, selectedChannelsSet, selectedTemplatesNormSet)) {
            matchedEntry = entry;
          }
        }
        if (matchedEntry) {
          plannedUpdates.push({
            row,
            newPrice: matchedEntry.price,
            newActive: setActiveOnUpdate ? true : matchedEntry.active
          });
        }
      }

      if (plannedUpdates.length === 0) {
        menuAudit.status = 'SKIPPED';
        menuAudit.message = `Tidak ada baris #menu-template-table yang cocok dengan Branch (${cleanSelectedTemplates.join(', ')}) di JSON.`;
        runData.summary.skippedMenus += 1;
        continue;
      }

      // 5. Inject nilai Active & Price + Verifikasi terbaca kembali (Synchronized Check)
      let allVerified = true;
      for (const upd of plannedUpdates) {
        const rk = upd.row.rowKey;
        const activeSel = `#menu-template-table tr[id="${rk}"] input.menuTemplateDetailFlagActive`;
        const priceSel = `#menu-template-table tr[id="${rk}"] input.price`;

        if (!dryRun) {
          // Set checkbox Active
          const chkLoc = editPage.locator(activeSel).first();
          if ((await chkLoc.count()) > 0) {
            const isChecked = await chkLoc.isChecked().catch(() => false);
            if (upd.newActive && !isChecked) {
              await chkLoc.check({ force: true }).catch(async () => {
                await editPage.evaluate((sel) => {
                  const el = document.querySelector(sel);
                  if (el) {
                    el.checked = true;
                    el.dispatchEvent(new Event('change', { bubbles: true }));
                    if (window.jQuery) window.jQuery(el).prop('checked', true).trigger('change');
                  }
                }, activeSel);
              });
            }
          }

          // Set input Price dengan mask input-decimal ESB
          const priceLoc = editPage.locator(priceSel).first();
          await priceLoc.scrollIntoViewIfNeeded().catch(() => {});
          await priceLoc.click({ clickCount: 3 }).catch(() => {});
          await priceLoc.fill(String(upd.newPrice));
          await editPage.evaluate(
            ({ sel, val }) => {
              const el = document.querySelector(sel);
              if (!el) return;
              el.value = String(val);
              el.dispatchEvent(new Event('input', { bubbles: true }));
              el.dispatchEvent(new Event('change', { bubbles: true }));
              el.dispatchEvent(new Event('blur', { bubbles: true }));
              if (window.jQuery) {
                try {
                  window.jQuery(el).val(String(val)).trigger('input').trigger('change').trigger('blur');
                } catch (_) {}
              }
            },
            { sel: priceSel, val: upd.newPrice }
          );
        }

        // Verifikasi nilai terbaca kembali dari DOM
        let verified = true;
        if (!dryRun) {
          const readBack = await editPage.evaluate(
            ({ pSel, aSel }) => {
              const pEl = document.querySelector(pSel);
              const aEl = document.querySelector(aSel);
              return {
                priceVal: pEl ? String(pEl.value || '') : '',
                activeVal: aEl ? Boolean(aEl.checked) : false
              };
            },
            { pSel: priceSel, aSel: activeSel }
          );
          const readNum = parseNumericPrice(readBack.priceVal);
          verified = readNum === upd.newPrice && (!upd.newActive || readBack.activeVal === true);
          if (!verified) allVerified = false;
        }

        menuAudit.changes.push({
          rowKey: rk,
          menuTemplateID: upd.row.menuTemplateID,
          menuTemplateName: upd.row.menuTemplateName,
          channel: upd.row.channel,
          oldActive: upd.row.oldActive,
          newActive: upd.newActive,
          oldPrice: upd.row.oldPrice,
          newPrice: upd.newPrice,
          verified
        });
      }

      if (!allVerified) {
        menuAudit.status = 'VERIFY_FAILED';
        menuAudit.message = 'Verifikasi input harga sebelum Save tidak cocok — Save dibatalkan demi keamanan.';
        runData.summary.failedMenus += 1;
      } else if (dryRun) {
        menuAudit.status = 'DRY_RUN_OK';
        menuAudit.message = `Simulasi OK: ${plannedUpdates.length} template siap diupdate (tidak di-Save).`;
        runData.summary.savedMenus += 1;
        runData.summary.totalTemplatesUpdated += plannedUpdates.length;
      } else {
        // 6. Klik tombol Save (#btnSave) dan tunggu konfirmasi selesai
        onProgress?.({
          stage: 'saving',
          percent: pct,
          totalMenus: groupedMenus.length,
          processedMenus: idx,
          currentMenuName: group.menuName,
          message: `[${idx + 1}/${groupedMenus.length}] Menyimpan ${plannedUpdates.length} harga untuk "${group.menuName}"...`
        });

        const saveBtn = editPage.locator('#btnSave').first();
        await saveBtn.waitFor({ state: 'visible', timeout: 10000 });
        const navPromise = editPage
          .waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 20000 })
          .then(() => 'navigated')
          .catch(() => 'timeout');

        await saveBtn.click();

        // Cek apakah muncul popup konfirmasi Bootbox:
        // "Menu name exists on your data. Are you sure to submit this data ?" -> klik Yes!
        const confirmBtn = editPage.locator('button[data-bb-handler="confirm"]').first();
        const confirmWait = confirmBtn
          .waitFor({ state: 'visible', timeout: 4500 })
          .then(() => 'confirm_modal')
          .catch(() => 'no_modal');

        const raceRes = await Promise.race([navPromise, confirmWait]);
        if (raceRes === 'confirm_modal') {
          await Promise.all([
            editPage.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 20000 }).catch(() => {}),
            confirmBtn.click()
          ]);
        } else if (raceRes !== 'navigated') {
          await navPromise;
        }
        await editPage.waitForTimeout(700);

        menuAudit.status = 'SAVED';
        menuAudit.message = `Berhasil disimpan (${plannedUpdates.length} template terupdate & terverifikasi${raceRes === 'confirm_modal' ? ', auto-Yes konfirmasi' : ''}).`;
        runData.summary.savedMenus += 1;
        runData.summary.totalTemplatesUpdated += plannedUpdates.length;
      }
    } catch (err) {
      menuAudit.status = 'ERROR';
      menuAudit.message = err.message || String(err);
      runData.summary.failedMenus += 1;
    } finally {
      if (editPage) {
        await editPage.close().catch(() => {});
      }
      runData.summary.processedMenus += 1;
      // Simpan ulang backup & audit log setelah setiap menu agar tidak pernah hilang meski di-Stop!
      saveMenuPriceRunArtifacts(runData);
      onProgress?.({
        processedMenus: runData.summary.processedMenus,
        lastItemResult: {
          menuName: group.menuName,
          status: menuAudit.status,
          message: menuAudit.message,
          updatedCount: menuAudit.changes ? menuAudit.changes.length : 0
        }
      });
    }

    // Jeda ringan anti rate-limit ESB (tidak lama: 1.2–1.8 dtk per item, 4 dtk tiap 10 item)
    if (idx < groupedMenus.length - 1 && !shouldStop?.()) {
      const processedSoFar = idx + 1;
      const isBatchCooldown = processedSoFar % 10 === 0;
      const delayMs = isBatchCooldown ? 4000 : 1200 + Math.floor(Math.random() * 600);
      if (isBatchCooldown) {
        onProgress?.({
          stage: 'cooldown',
          message: `[${processedSoFar}/${groupedMenus.length}] Jeda singkat 4 dtk anti rate-limit ESB...`
        });
      }
      await page.waitForTimeout(delayMs).catch(() => {});
    }
  }

  runData.finishedAt = new Date().toISOString();
  const manifest = saveMenuPriceRunArtifacts(runData);

  onProgress?.({
    stage: runData.stoppedByUser ? 'stopped' : 'done',
    percent: runData.stoppedByUser
      ? Math.round((runData.summary.processedMenus / Math.max(1, groupedMenus.length)) * 100)
      : 100,
    totalMenus: groupedMenus.length,
    processedMenus: runData.summary.processedMenus,
    currentMenuName: '',
    message: runData.stoppedByUser
      ? `Dihentikan oleh user (${runData.summary.processedMenus}/${groupedMenus.length} menu). Backup log tersimpan aman (${runId}).`
      : `Selesai! ${runData.summary.savedMenus}/${runData.summary.totalMenus} menu diproses (${runData.summary.totalTemplatesUpdated} template). Backup log tersimpan.`
  });

  return { runData, manifest };
}

module.exports = {
  MENU_LOGS_DIR,
  KNOWN_CHANNELS,
  KNOWN_MENU_TEMPLATES,
  normalizeUploadedPriceJson,
  runMenuPriceUpdater,
  listSavedMenuPriceRuns
};
