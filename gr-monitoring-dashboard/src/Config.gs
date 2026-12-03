const APP_CONFIG = {
  SHEETS: {
    PO_FLOW_DATA: 'PO_FLOW_DATA',
    SUMMARY: 'SUMMARY',
    SYNC_LOG: 'SYNC_LOG',
    RAW_LAST_EXPORT: 'RAW_LAST_EXPORT'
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
  PO_FLOW_HEADERS: [
    'PO_NUMBER',
    'PO_DATE',
    'BRANCH_NAME',
    'SUPPLIER_NAME',
    'PR_NUMBER',
    'PO_TOTAL',
    'FLOW_STAGE',
    'IS_GR',
    'GR_NUMBER',
    'GR_DATE',
    'GR_TOTAL',
    'IS_PI',
    'PI_NUMBER',
    'PI_DATE',
    'PI_TOTAL',
    'IS_PP',
    'PP_NUMBER',
    'PP_DATE',
    'PP_TOTAL',
    'RETURN_NUMBER',
    'RETURN_TOTAL',
    'SOURCE_FILE',
    'UPDATED_AT'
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
    'NEW_RECORDS',
    'UPDATED_RECORDS',
    'UNCHANGED_RECORDS',
    'STATUS',
    'ERROR_MESSAGE'
  ]
};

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
  ensureAllSheets(ss);

  const props = PropertiesService.getScriptProperties();
  let token = props.getProperty('API_TOKEN');
  if (!token) {
    token = 'ESB_SYNC_DEV_TOKEN_2026';
    props.setProperty('API_TOKEN', token);
  }

  Logger.log('Setup berhasil untuk Spreadsheet: ' + ss.getName());
}
