const APP_CONFIG = {
  SHEETS: {
    PO_FLOW_DATA: 'PO_FLOW_DATA',
    SUMMARY: 'SUMMARY',
    SYNC_LOG: 'SYNC_LOG',
    RAW_LAST_EXPORT: 'RAW_LAST_EXPORT'
  },
  CENTRAL_SHEETS: {
    PO_FLOW_DATA: 'CENTRAL_PO_FLOW_DATA',
    SUMMARY: 'CENTRAL_SUMMARY',
    SYNC_LOG: 'CENTRAL_SYNC_LOG',
    RAW_LAST_EXPORT: 'CENTRAL_RAW_LAST_EXPORT'
  },
  KNOWN_OUTLETS: [
    'CIAMSO REST AREA',
    'HALAMAN 78',
    'KEDAI CIAMSO BANDUNG',
    'KEDAI CIAMSO BANYUWANGI',
    'KEDAI CIAMSO DHARMAHUSADA',
    'KEDAI CIAMSO JEMBER',
    'KEDAI CIAMSO JEMURSARI',
    'KEDAI CIAMSO JOGJA',
    'KEDAI CIAMSO MALANG',
    'KEDAI CIAMSO PASURUAN',
    'KEDAI CIAMSO TA',
    'KEDAI CIAMSO UNESA',
    'Kapulaga Heritage',
    'ONETWOTHREE COFFEE',
    'OTEWE KOPI',
    'PASAR TERANG by Kedai Ciamso'
  ],
  // Daftar 20 supplier kategori PETTYCASH (di luar Online Shop Shopee)
  PETTYCASH_SUPPLIERS: [
    'YAKULT',
    'UD BINTANG JAYA MAKMUR',
    'SAHABAT PANGAN',
    'SAMARA',
    'FOODY SHOP',
    'RUME PASTRY',
    'SEMBILAN SEMBILAN',
    'SURABAYA ES',
    'MV BAKED HOUSE',
    'PT SURABAYA ES SEJAHTERA',
    'SUPERMARKET',
    'J&P',
    'UD BINTANG MAKMUR JAYA',
    'AMANAH SUPLIER JOGJA',
    'EFRAN BERKAT ADITAMA',
    'JAYA RAYA PLASTIK',
    'GIGIH SUPPLIES',
    'CV AGUNG PUTRA PRATAMA',
    'SEJATI - SUPLER AIR MINERAL',
    'SEJATI - SUPPLIER AIR MINERAL',
    'PT TIRTA UTAMA ABADI'
  ],
  PO_FLOW_HEADERS: [
    'PO_NUMBER',       // 0  (A)
    'PO_DATE',         // 1  (B)
    'BRANCH_NAME',     // 2  (C)
    'SUPPLIER_NAME',   // 3  (D)
    'PR_NUMBER',       // 4  (E)
    'PO_TOTAL',        // 5  (F)
    'FLOW_STAGE',      // 6  (G) PO | GR | PI | PP | RP
    'IS_GR',           // 7  (H) SUDAH | BELUM
    'GR_NUMBER',       // 8  (I)
    'GR_DATE',         // 9  (J)
    'GR_TOTAL',        // 10 (K)
    'IS_PI',           // 11 (L) SUDAH | BELUM
    'PI_NUMBER',       // 12 (M)
    'PI_DATE',         // 13 (N)
    'PI_TOTAL',        // 14 (O)
    'IS_PP',           // 15 (P) SUDAH | BELUM
    'PP_NUMBER',       // 16 (Q)
    'PP_DATE',         // 17 (R)
    'PP_TOTAL',        // 18 (S)
    'IS_RP',           // 19 (T) SUDAH | BELUM (Release Payment)
    'RP_NUMBER',       // 20 (U)
    'RP_DATE',         // 21 (V) Release Payment Date
    'RP_TOTAL',        // 22 (W)
    'RETURN_NUMBER',   // 23 (X)
    'RETURN_TOTAL',    // 24 (Y)
    'SOURCE_FILE',     // 25 (Z)
    'UPDATED_AT',      // 26 (AA)
    'REPORT_AT',       // 27 (AB) Waktu laporan ESB dibuat
    'ITEMS_JSON'       // 28 (AC) Rincian item produk per PO (JSON ringkas)
  ],
  SYNC_HEADERS: [
    'SYNC_ID',
    'STARTED_AT',
    'FINISHED_AT',
    'PERIOD_START',
    'PERIOD_END',
    'SOURCE_FILE',
    'TOTAL_PO',
    'SUDAH_GR',
    'SUDAH_PI',
    'SUDAH_PP',
    'SUDAH_RP',
    'NEW_RECORDS',
    'UPDATED_RECORDS',
    'UNCHANGED_RECORDS',
    'STATUS',
    'ERROR_MESSAGE',
    'TRIGGER'          // DASHBOARD = tombol di localhost:3000, SCRIPT = proses lain
  ]
};

function normalizeScope(scope) {
  return String(scope || '').trim().toLowerCase() === 'central' ? 'central' : 'outlet';
}

function getScopeConfig(scope) {
  const s = normalizeScope(scope);
  return {
    scope: s,
    sheets: s === 'central' ? APP_CONFIG.CENTRAL_SHEETS : APP_CONFIG.SHEETS,
    knownBranches: s === 'central' ? [] : APP_CONFIG.KNOWN_OUTLETS
  };
}

function getTargetSpreadsheet() {
  const props = PropertiesService.getScriptProperties();
  const spreadsheetId = props.getProperty('SPREADSHEET_ID');
  if (spreadsheetId) {
    return SpreadsheetApp.openById(spreadsheetId);
  }
  const active = SpreadsheetApp.getActiveSpreadsheet();
  if (!active) {
    throw new Error(
      'Spreadsheet tidak ditemukan. Jalankan pada Bound Script di Google Sheets atau isi SPREADSHEET_ID di Script Properties.'
    );
  }
  return active;
}

function isValidApiToken(incomingToken) {
  const expected = PropertiesService.getScriptProperties().getProperty('API_TOKEN');
  if (!expected) {
    throw new Error(
      'API_TOKEN belum diatur di Script Properties Apps Script. Jalankan fungsi setupProject() di editor Apps Script.'
    );
  }
  return Boolean(incomingToken && incomingToken === expected);
}

function setupProject() {
  const ss = getTargetSpreadsheet();
  ss.setSpreadsheetTimeZone('Asia/Jakarta');
  ensureAllSheets(ss, 'outlet');
  ensureAllSheets(ss, 'central');

  const props = PropertiesService.getScriptProperties();
  let token = props.getProperty('API_TOKEN');
  if (!token) {
    token = 'ESB_SYNC_DEV_TOKEN_2026';
    props.setProperty('API_TOKEN', token);
  }

  Logger.log('Setup Outlet & Central berhasil untuk Spreadsheet: ' + ss.getName());
}
