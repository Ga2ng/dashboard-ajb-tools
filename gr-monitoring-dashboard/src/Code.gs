/**
 * Endpoint GET — Menyajikan Dashboard Monitoring Online (Read-Only untuk Manager).
 */
function doGet() {
  const template = createTemplateCompat('public/index', 'index');
  return template
    .evaluate()
    .setTitle('ESB GR Monitoring Dashboard')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

/**
 * Endpoint POST — Menerima ping dan batch sinkronisasi GR dari aplikasi lokal esb-gr-scraper.
 */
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
        server_time: new Date().toISOString()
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

/**
 * Helper kompatibel Clasp (`public/style`) maupun copy-paste manual (`style`).
 */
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

