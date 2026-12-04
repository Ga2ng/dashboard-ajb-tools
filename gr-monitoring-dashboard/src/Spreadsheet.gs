function getOrCreateSheetWithExactHeaders(ss, sheetName, headers) {
  let sheet = ss.getSheetByName(sheetName);
  if (!sheet) {
    sheet = ss.insertSheet(sheetName);
  }
  if (headers && headers.length > 0) {
    const hasRows = sheet.getLastRow() >= 1;
    const currentCols = hasRows ? Math.max(sheet.getLastColumn(), headers.length) : headers.length;
    const firstRow = hasRows ? sheet.getRange(1, 1, 1, currentCols).getValues()[0] : [];

    let mismatch = false;
    for (let i = 0; i < headers.length; i++) {
      if (String(firstRow[i] || '') !== headers[i]) {
        mismatch = true;
        break;
      }
    }

    if (mismatch) {
      sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
      sheet.getRange(1, 1, 1, headers.length).setFontWeight('bold');
      sheet.setFrozenRows(1);
    }
  }
  return sheet;
}

function buildSummarySheetLayout(ss) {
  let summarySheet = ss.getSheetByName(APP_CONFIG.SHEETS.SUMMARY);
  if (!summarySheet) {
    summarySheet = ss.insertSheet(APP_CONFIG.SHEETS.SUMMARY);
  }
  summarySheet.clearContents();

  const topMetrics = [
    ['RINGKASAN PROGRES PO -> GR -> PI -> PP -> RELEASE PAYMENT', 'NILAI'],
    ['Total Dokumen PO Tersimpan', '=COUNTA(PO_FLOW_DATA!A2:A)'],
    ['PO Sudah GR (Goods Receipt)', '=COUNTIF(PO_FLOW_DATA!H2:H, "SUDAH")'],
    ['PO Sudah PI (Purchase Invoice)', '=COUNTIF(PO_FLOW_DATA!L2:L, "SUDAH")'],
    ['PO Sudah PP (Purchase Payment)', '=COUNTIF(PO_FLOW_DATA!P2:P, "SUDAH")'],
    ['PO Sudah Release Payment', '=COUNTIF(PO_FLOW_DATA!T2:T, "SUDAH")'],
    ['Total Nominal PO', '=SUM(PO_FLOW_DATA!F2:F)']
  ];
  summarySheet.getRange(1, 1, topMetrics.length, 2).setValues(topMetrics);
  summarySheet.getRange('A1:B1').setFontWeight('bold');

  const outletHeaderRow = 9;
  const outletHeaders = [
    'NO',
    'BRANCH_NAME (16 OUTLET)',
    'TOTAL_PO',
    'SUDAH_GR',
    '%_GR',
    'SUDAH_PI',
    '%_PI',
    'SUDAH_PP',
    '%_PP',
    'SUDAH_RELEASE',
    '%_RELEASE'
  ];
  summarySheet.getRange(outletHeaderRow, 1, 1, outletHeaders.length).setValues([outletHeaders]);
  summarySheet.getRange(outletHeaderRow, 1, 1, outletHeaders.length).setFontWeight('bold');

  const outletRows = APP_CONFIG.KNOWN_OUTLETS.map(function (branch, idx) {
    const r = outletHeaderRow + 1 + idx;
    return [
      idx + 1,
      branch,
      '=COUNTIF(PO_FLOW_DATA!$C$2:$C, B' + r + ')',
      '=COUNTIFS(PO_FLOW_DATA!$C$2:$C, B' + r + ', PO_FLOW_DATA!$H$2:$H, "SUDAH")',
      '=IF(C' + r + '=0, 0, ROUND(D' + r + '/C' + r + '*100, 1))',
      '=COUNTIFS(PO_FLOW_DATA!$C$2:$C, B' + r + ', PO_FLOW_DATA!$L$2:$L, "SUDAH")',
      '=IF(C' + r + '=0, 0, ROUND(F' + r + '/C' + r + '*100, 1))',
      '=COUNTIFS(PO_FLOW_DATA!$C$2:$C, B' + r + ', PO_FLOW_DATA!$P$2:$P, "SUDAH")',
      '=IF(C' + r + '=0, 0, ROUND(H' + r + '/C' + r + '*100, 1))',
      '=COUNTIFS(PO_FLOW_DATA!$C$2:$C, B' + r + ', PO_FLOW_DATA!$T$2:$T, "SUDAH")',
      '=IF(C' + r + '=0, 0, ROUND(J' + r + '/C' + r + '*100, 1))'
    ];
  });

  summarySheet
    .getRange(outletHeaderRow + 1, 1, outletRows.length, outletHeaders.length)
    .setValues(outletRows);

  return summarySheet;
}

function ensureAllSheets(ss) {
  const poSheet = getOrCreateSheetWithExactHeaders(
    ss,
    APP_CONFIG.SHEETS.PO_FLOW_DATA,
    APP_CONFIG.PO_FLOW_HEADERS
  );

  let summarySheet = ss.getSheetByName(APP_CONFIG.SHEETS.SUMMARY);
  if (!summarySheet || summarySheet.getLastRow() < 10) {
    summarySheet = buildSummarySheetLayout(ss);
  }

  const logSheet = getOrCreateSheetWithExactHeaders(
    ss,
    APP_CONFIG.SHEETS.SYNC_LOG,
    APP_CONFIG.SYNC_HEADERS
  );

  const rawSheet = getOrCreateSheetWithExactHeaders(
    ss,
    APP_CONFIG.SHEETS.RAW_LAST_EXPORT,
    []
  );

  return { poSheet, summarySheet, logSheet, rawSheet };
}

function resetAndInitCleanDatabase() {
  const lock = LockService.getScriptLock();
  lock.waitLock(28000);
  try {
    const ss = getTargetSpreadsheet();
    ss.setSpreadsheetTimeZone('Asia/Jakarta');

    const { poSheet, logSheet, rawSheet } = ensureAllSheets(ss);

    poSheet.clearContents();
    poSheet
      .getRange(1, 1, 1, APP_CONFIG.PO_FLOW_HEADERS.length)
      .setValues([APP_CONFIG.PO_FLOW_HEADERS])
      .setFontWeight('bold');
    poSheet.setFrozenRows(1);

    logSheet.clearContents();
    logSheet
      .getRange(1, 1, 1, APP_CONFIG.SYNC_HEADERS.length)
      .setValues([APP_CONFIG.SYNC_HEADERS])
      .setFontWeight('bold');
    logSheet.setFrozenRows(1);

    rawSheet.clearContents();
    buildSummarySheetLayout(ss);

    const legacyNames = ['GR_DATA', 'PO_GR_DATA', 'Sheet1'];
    for (let i = 0; i < legacyNames.length; i++) {
      const old = ss.getSheetByName(legacyNames[i]);
      if (old && ss.getSheets().length > 1) {
        ss.deleteSheet(old);
      }
    }

    ss.setActiveSheet(ss.getSheetByName(APP_CONFIG.SHEETS.SUMMARY));
    ss.moveActiveSheet(1);
    ss.setActiveSheet(poSheet);
    ss.moveActiveSheet(2);

    return {
      ok: true,
      spreadsheet_name: ss.getName(),
      sheets: ss.getSheets().map(function (s) {
        return s.getName();
      })
    };
  } finally {
    lock.releaseLock();
  }
}

function buildPoUniqueKey(branchName, poNumber) {
  return (
    String(branchName || '').trim().toUpperCase() +
    '||' +
    String(poNumber || '').trim().toUpperCase()
  );
}

function formatDateYmd(val) {
  if (val === null || val === undefined || val === '') return '';
  if (val instanceof Date) {
    return Utilities.formatDate(val, 'Asia/Jakarta', 'yyyy-MM-dd');
  }
  const s = String(val).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const m = s.match(/^(\d{2})[-/](\d{2})[-/](\d{4})/);
  if (m) return m[3] + '-' + m[2] + '-' + m[1];
  return s.slice(0, 10);
}

function nowWibString() {
  return Utilities.formatDate(new Date(), 'Asia/Jakarta', 'yyyy-MM-dd HH:mm:ss');
}

function writeRawExportSnapshot(rawSheet, rawExport) {
  if (!rawExport || !Array.isArray(rawExport.headers) || rawExport.headers.length === 0) {
    return;
  }
  rawSheet.clearContents();

  const colCount = rawExport.headers.length;
  const meta = rawExport.metadata || {};
  const metaRows = [
    ['Purchase Flow Report (Last Raw Import)', meta.sourceFileName || ''],
    ['Generated At (ESB)', meta.generatedAt || ''],
    ['Period (ESB)', meta.periodText || ''],
    ['Updated At (WIB)', nowWibString()]
  ].map(function (r) {
    const padded = r.slice();
    while (padded.length < colCount) padded.push('');
    return padded;
  });

  const allOut = metaRows.concat([rawExport.headers], rawExport.rows || []);
  rawSheet.getRange(1, 1, allOut.length, colCount).setValues(allOut);
  rawSheet.getRange(5, 1, 1, colCount).setFontWeight('bold');
  rawSheet.setFrozenRows(5);
}

function ensureTextFormatOnPoColumns(poSheet, startRow, rowCount) {
  if (rowCount <= 0) return;
  const textColIndices = [1, 2, 5, 9, 10, 13, 14, 17, 18, 21, 22, 24, 27];
  for (let i = 0; i < textColIndices.length; i++) {
    poSheet.getRange(startRow, textColIndices[i], rowCount, 1).setNumberFormat('@');
  }
}

function processSyncBatch(payload) {
  const lock = LockService.getScriptLock();
  lock.waitLock(28000);

  const nowStr = nowWibString();
  const syncId = String(payload.sync_id || 'SYNC-' + Date.now());
  const periodStart = formatDateYmd(payload.period_start || '');
  const periodEnd = formatDateYmd(payload.period_end || '');
  const sourceFile = String(payload.source_file || '');
  const startedAt = String(payload.started_at || nowStr);
  const stats = payload.stats || {};
  const records = Array.isArray(payload.records) ? payload.records : [];

  try {
    const ss = getTargetSpreadsheet();
    const { poSheet, logSheet, rawSheet } = ensureAllSheets(ss);

    if (payload.raw_export) {
      writeRawExportSnapshot(rawSheet, payload.raw_export);
    }

    const numCols = APP_CONFIG.PO_FLOW_HEADERS.length; // 27 kolom
    const lastRow = poSheet.getLastRow();
    const existingRows =
      lastRow >= 2 ? poSheet.getRange(2, 1, lastRow - 1, numCols).getValues() : [];

    const keyToIndex = {};
    for (let i = 0; i < existingRows.length; i++) {
      const r = existingRows[i];
      r[1] = formatDateYmd(r[1]);
      r[9] = formatDateYmd(r[9]);
      r[13] = formatDateYmd(r[13]);
      r[17] = formatDateYmd(r[17]);
      r[21] = formatDateYmd(r[21]);
      r[26] = String(r[26] || '');
      const key = buildPoUniqueKey(r[2], r[0]);
      keyToIndex[key] = i;
    }

    const rowsToAppend = [];
    let hasInPlaceUpdates = false;
    let newCount = 0;
    let updatedCount = 0;
    let unchangedCount = 0;
    let failedCount = 0;

    for (let i = 0; i < records.length; i++) {
      const rec = records[i] || {};
      const poNumber = String(rec.po_number || '').trim();
      if (!poNumber) {
        failedCount++;
        continue;
      }

      const poDate = formatDateYmd(rec.po_date);
      const branchName = String(rec.branch_name || '-').trim();
      const supplierName = String(rec.supplier_name || '-').trim();
      const prNumber = String(rec.pr_number || '').trim();
      const poTotal = Number(rec.po_total || 0);

      const grNumber = String(rec.gr_number || '').trim();
      const grDate = formatDateYmd(rec.gr_date);
      const grTotal = Number(rec.gr_total || 0);
      const hasGr = Boolean(grNumber) || String(rec.is_gr || '') === 'SUDAH';
      const isGr = hasGr ? 'SUDAH' : 'BELUM';

      const piNumber = String(rec.pi_number || '').trim();
      const piDate = formatDateYmd(rec.pi_date);
      const piTotal = Number(rec.pi_total || 0);
      const hasPi = Boolean(piNumber) || String(rec.is_pi || '') === 'SUDAH';
      const isPi = hasPi ? 'SUDAH' : 'BELUM';

      const ppNumber = String(rec.pp_number || '').trim();
      const ppDate = formatDateYmd(rec.pp_date);
      const ppTotal = Number(rec.pp_total || 0);
      const hasPp = Boolean(ppNumber) || String(rec.is_pp || '') === 'SUDAH';
      const isPp = hasPp ? 'SUDAH' : 'BELUM';

      const rpNumber = String(rec.rp_number || '').trim();
      const rpDate = formatDateYmd(rec.rp_date);
      const rpTotal = Number(rec.rp_total || 0);
      const hasRp =
        Boolean(rpNumber) || Boolean(rpDate) || String(rec.is_rp || '') === 'SUDAH';
      const isRp = hasRp ? 'SUDAH' : 'BELUM';

      let flowStage = 'PO';
      if (hasRp) flowStage = 'RP';
      else if (hasPp) flowStage = 'PP';
      else if (hasPi) flowStage = 'PI';
      else if (hasGr) flowStage = 'GR';

      const retNumber = String(rec.return_number || '').trim();
      const retTotal = Number(rec.return_total || 0);
      const recSourceFile = String(rec.source_file || sourceFile);

      const rowArr = [
        poNumber,
        poDate,
        branchName,
        supplierName,
        prNumber,
        poTotal,
        flowStage,
        isGr,
        grNumber,
        grDate,
        grTotal,
        isPi,
        piNumber,
        piDate,
        piTotal,
        isPp,
        ppNumber,
        ppDate,
        ppTotal,
        isRp,
        rpNumber,
        rpDate,
        rpTotal,
        retNumber,
        retTotal,
        recSourceFile,
        nowStr
      ];

      const key = buildPoUniqueKey(branchName, poNumber);
      const existIdx = keyToIndex[key];

      if (existIdx === undefined) {
        rowsToAppend.push(rowArr);
        keyToIndex[key] = -1;
        newCount++;
      } else if (existIdx >= 0) {
        const cur = existingRows[existIdx];
        const changed =
          String(cur[6] || '') !== flowStage ||
          String(cur[7] || '') !== isGr ||
          String(cur[8] || '') !== grNumber ||
          String(cur[11] || '') !== isPi ||
          String(cur[12] || '') !== piNumber ||
          String(cur[15] || '') !== isPp ||
          String(cur[16] || '') !== ppNumber ||
          String(cur[19] || '') !== isRp ||
          String(cur[20] || '') !== rpNumber ||
          String(cur[21] || '') !== rpDate ||
          Number(cur[5] || 0) !== poTotal ||
          Number(cur[10] || 0) !== grTotal ||
          Number(cur[14] || 0) !== piTotal ||
          Number(cur[18] || 0) !== ppTotal ||
          Number(cur[22] || 0) !== rpTotal;

        if (changed) {
          existingRows[existIdx] = rowArr;
          hasInPlaceUpdates = true;
          updatedCount++;
        } else {
          unchangedCount++;
        }
      } else {
        unchangedCount++;
      }
    }

    if (hasInPlaceUpdates && existingRows.length > 0) {
      ensureTextFormatOnPoColumns(poSheet, 2, existingRows.length);
      poSheet.getRange(2, 1, existingRows.length, numCols).setValues(existingRows);
    }

    if (rowsToAppend.length > 0) {
      const appendStartRow = poSheet.getLastRow() + 1;
      ensureTextFormatOnPoColumns(poSheet, appendStartRow, rowsToAppend.length);
      poSheet.getRange(appendStartRow, 1, rowsToAppend.length, numCols).setValues(rowsToAppend);
    }

    upsertSyncLog(logSheet, {
      syncId: syncId,
      startedAt: startedAt,
      finishedAt: nowStr,
      periodStart: periodStart,
      periodEnd: periodEnd,
      sourceFile: sourceFile,
      batchFound: records.length,
      sudahGr: Number(stats.sudahGrCount || 0),
      sudahPi: Number(stats.sudahPiCount || 0),
      sudahPp: Number(stats.sudahPpCount || 0),
      sudahRp: Number(stats.sudahRpCount || 0),
      newRecords: newCount,
      updatedRecords: updatedCount,
      unchangedRecords: unchangedCount,
      status: failedCount > 0 ? 'Partial' : 'Success',
      errorMessage: ''
    });

    return {
      ok: true,
      sync_id: syncId,
      new_records: newCount,
      updated_records: updatedCount,
      unchanged_records: unchangedCount,
      failed_records: failedCount
    };
  } catch (err) {
    try {
      const ss = getTargetSpreadsheet();
      const { logSheet } = ensureAllSheets(ss);
      upsertSyncLog(logSheet, {
        syncId: syncId,
        startedAt: startedAt,
        finishedAt: nowStr,
        periodStart: periodStart,
        periodEnd: periodEnd,
        sourceFile: sourceFile,
        batchFound: records.length,
        sudahGr: 0,
        sudahPi: 0,
        sudahPp: 0,
        sudahRp: 0,
        newRecords: 0,
        updatedRecords: 0,
        unchangedRecords: 0,
        status: 'Failed',
        errorMessage: err.message
      });
    } catch (_) {}
    throw err;
  } finally {
    lock.releaseLock();
  }
}

function upsertSyncLog(logSheet, entry) {
  const numCols = APP_CONFIG.SYNC_HEADERS.length; // 16 kolom
  const lastRow = logSheet.getLastRow();
  if (lastRow >= 2) {
    const ids = logSheet.getRange(2, 1, lastRow - 1, 1).getValues();
    for (let i = 0; i < ids.length; i++) {
      if (String(ids[i][0]) === entry.syncId) {
        const rowNum = i + 2;
        const cur = logSheet.getRange(rowNum, 1, 1, numCols).getValues()[0];
        logSheet.getRange(rowNum, 1, 1, numCols).setNumberFormat('@');
        logSheet.getRange(rowNum, 1, 1, numCols).setValues([
          [
            entry.syncId,
            String(cur[1] || entry.startedAt),
            entry.finishedAt,
            entry.periodStart || formatDateYmd(cur[3]),
            entry.periodEnd || formatDateYmd(cur[4]),
            entry.sourceFile || String(cur[5] || ''),
            Number(cur[6] || 0) + entry.batchFound,
            entry.sudahGr || Number(cur[7] || 0),
            entry.sudahPi || Number(cur[8] || 0),
            entry.sudahPp || Number(cur[9] || 0),
            entry.sudahRp || Number(cur[10] || 0),
            Number(cur[11] || 0) + entry.newRecords,
            Number(cur[12] || 0) + entry.updatedRecords,
            Number(cur[13] || 0) + entry.unchangedRecords,
            entry.status,
            entry.errorMessage || String(cur[15] || '')
          ]
        ]);
        return;
      }
    }
  }

  const nextRow = lastRow + 1;
  logSheet.getRange(nextRow, 1, 1, numCols).setNumberFormat('@');
  logSheet.getRange(nextRow, 1, 1, numCols).setValues([
    [
      entry.syncId,
      entry.startedAt,
      entry.finishedAt,
      entry.periodStart,
      entry.periodEnd,
      entry.sourceFile,
      entry.batchFound,
      entry.sudahGr,
      entry.sudahPi,
      entry.sudahPp,
      entry.sudahRp,
      entry.newRecords,
      entry.updatedRecords,
      entry.unchangedRecords,
      entry.status,
      entry.errorMessage
    ]
  ]);
}
