const APP_CONFIG = {
  SHEETS: {
    PO_GR_DATA: 'PO_GR_DATA',
    RAW_LAST_EXPORT: 'RAW_LAST_EXPORT',
    SYNC_LOG: 'SYNC_LOG',
    SUMMARY: 'SUMMARY'
  },
  PO_GR_HEADERS: [
    'PO_NUMBER',
    'DOC_TYPE',
    'PO_DATE',
    'BRANCH_NAME',
    'SUPPLIER_NAME',
    'PR_NUMBER',
    'PR_DATE',
    'PO_TOTAL',
    'GR_STATUS',
    'GR_NUMBER',
    'GR_DATE',
    'GR_TOTAL',
    'SELISIH_PO_GR',
    'INVOICE_NUMBER',
    'INVOICE_TOTAL',
    'PAYMENT_NUMBER',
    'PAYMENT_TOTAL',
    'RETURN_NUMBER',
    'RETURN_TOTAL',
    'SOURCE_FILE',
    'FIRST_SEEN_AT',
    'LAST_SYNCED_AT'
  ],
  SYNC_HEADERS: [
    'SYNC_ID',
    'STARTED_AT',
    'FINISHED_AT',
    'PERIOD_START',
    'PERIOD_END',
    'SOURCE_FILE',
    'TOTAL_PO',
    'BELUM_GR',
    'SUDAH_GR',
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

/**
 * Jalankan fungsi ini dari editor Apps Script untuk menginisialisasi seluruh sheet
 * (PO_GR_DATA, RAW_LAST_EXPORT, SYNC_LOG, SUMMARY) dan memastikan API_TOKEN siap.
 */
function setupProject() {
  const ss = getTargetSpreadsheet();
  ensureAllSheets(ss);

  const props = PropertiesService.getScriptProperties();
  let token = props.getProperty('API_TOKEN');
  if (!token) {
    token = 'ESB_SYNC_DEV_TOKEN_2026';
    props.setProperty('API_TOKEN', token);
  }

  Logger.log('Setup database berhasil pada Spreadsheet: ' + ss.getName());
  Logger.log('Sheet siap: PO_GR_DATA, RAW_LAST_EXPORT, SYNC_LOG, SUMMARY');
  Logger.log('API_TOKEN siap digunakan.');
}
