function doGet() {
  const template = createTemplateCompat('public/index', 'index');
  return template
    .evaluate()
    .setTitle('ESB Purchase Flow Monitoring — Manager Dashboard')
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
      const ss = getTargetSpreadsheet();
      ensureAllSheets(ss);
      return jsonResponse({
        ok: true,
        message: 'Endpoint Apps Script aktif dan terhubung ke Spreadsheet',
        spreadsheet_name: ss.getName(),
        server_time: nowWibString()
      });
    }

    if (action === 'reset_database') {
      return jsonResponse(resetAndInitCleanDatabase());
    }

    if (action === 'dashboard_preview') {
      return jsonResponse({
        ok: true,
        data: getDashboardData(payload.filters || {})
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
