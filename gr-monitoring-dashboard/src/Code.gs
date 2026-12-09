function doGet() {
  const template = createTemplateCompat('public/index', 'index');
  return template
    .evaluate()
    .setTitle('ESB Purchase Flow Monitoring — Outlet & Central')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

function doPost(e) {
  try {
    if (!e || !e.postData || !e.postData.contents) {
      return jsonResponse({ ok: false, error: 'Payload request kosong' });
    }

    const payload = JSON.parse(e.postData.contents);

    if (!isValidApiToken(payload.token)) {
      return jsonResponse({ ok: false, error: 'Token otentikasi tidak valid' });
    }

    const action = payload.action || 'sync';

    if (action === 'ping') {
      const scope = normalizeScope(payload.scope || payload.profile);
      const ss = getTargetSpreadsheet();
      ensureAllSheets(ss, scope);
      return jsonResponse({
        ok: true,
        scope: scope,
        message: 'Endpoint Apps Script aktif (' + scope.toUpperCase() + ') dan terhubung ke Spreadsheet',
        spreadsheet_name: ss.getName(),
        server_time: nowWibString()
      });
    }

    if (action === 'reset_database') {
      const scope = normalizeScope(payload.scope || payload.profile);
      return jsonResponse(resetAndInitCleanDatabase(scope));
    }

    if (action === 'dashboard_preview') {
      return jsonResponse({
        ok: true,
        data: getDashboardData(payload.filters || {}, null, true)
      });
    }

    if (action === 'auth_status') {
      return jsonResponse(authAdminGetStatus());
    }

    if (action === 'auth_save_config') {
      return jsonResponse(authAdminSaveConfig(payload.config || {}));
    }

    if (action === 'auth_generate_token') {
      return jsonResponse(authAdminGenerateTempToken(payload.options || {}));
    }

    if (action === 'auth_revoke_token') {
      return jsonResponse(authAdminRevokeToken(payload.token_id || ''));
    }

    if (action === 'addon_compare') {
      return jsonResponse(addonRunCentralComparison(payload.params || {}));
    }

    if (action === 'inspect_sheet') {
      const ss = getTargetSpreadsheet();
      const sheetNames = ss.getSheets().map(function (s) {
        return { name: s.getName(), rows: s.getLastRow(), cols: s.getLastColumn() };
      });
      const targetName = payload.sheet_name || '';
      let sample = [];
      if (targetName) {
        const sh = ss.getSheetByName(targetName);
        if (sh && sh.getLastRow() > 0 && sh.getLastColumn() > 0) {
          const maxR = Math.min(sh.getLastRow(), Number(payload.max_rows || 35));
          const maxC = Math.min(sh.getLastColumn(), Number(payload.max_cols || 30));
          sample = sh.getRange(1, 1, maxR, maxC).getDisplayValues();
        }
      }
      return jsonResponse({
        ok: true,
        spreadsheet_id: ss.getId(),
        spreadsheet_name: ss.getName(),
        sheets: sheetNames,
        sample: sample
      });
    }

    if (action === 'sync') {
      const result = processSyncBatch(payload);
      return jsonResponse(result);
    }

    return jsonResponse({ ok: false, error: 'Action tidak dikenali: ' + action });
  } catch (err) {
    return jsonResponse({
      ok: false,
      error: err && err.message ? err.message : String(err)
    });
  }
}

function jsonResponse(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(
    ContentService.MimeType.JSON
  );
}

function createTemplateCompat(claspPath, flatPath) {
  try {
    return HtmlService.createTemplateFromFile(claspPath);
  } catch (_) {
    return HtmlService.createTemplateFromFile(flatPath);
  }
}

function includeHtml(claspPath, flatPath) {
  try {
    return HtmlService.createHtmlOutputFromFile(claspPath).getContent();
  } catch (_) {
    return HtmlService.createHtmlOutputFromFile(flatPath).getContent();
  }
}
