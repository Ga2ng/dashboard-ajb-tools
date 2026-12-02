const path = require('path');
const dotenv = require('dotenv');

const ENV_PATH = path.resolve(__dirname, '../../.env');

function stripQuotes(val) {
  return String(val || '')
    .trim()
    .replace(/^['"]+|['"]+$/g, '')
    .trim();
}

function getEndpointConfig() {
  // Reload .env secara dinamis agar perubahan APPS_SCRIPT_URL langsung terbaca tanpa harus restart server
  dotenv.config({ path: ENV_PATH, override: true });

  const url = stripQuotes(process.env.APPS_SCRIPT_URL);
  const token = stripQuotes(process.env.APPS_SCRIPT_TOKEN);
  return {
    url,
    token,
    configured: Boolean(url && token && token !== 'CHANGE_ME_SECRET_TOKEN')
  };
}

async function postToAppsScript(payload) {
  const { url, token } = getEndpointConfig();
  if (!url) {
    throw new Error('APPS_SCRIPT_URL belum diisi pada file .env');
  }
  if (!token) {
    throw new Error('APPS_SCRIPT_TOKEN belum diisi pada file .env');
  }

  const response = await fetch(url, {
    method: 'POST',
    redirect: 'follow',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json'
    },
    body: JSON.stringify({
      token,
      ...payload
    })
  });

  const rawText = await response.text();
  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch (_) {
    throw new Error(
      `Respons Apps Script bukan JSON valid (HTTP ${response.status}). Pastikan Web App sudah di-deploy dengan akses yang benar. Cuplikan: ${rawText.slice(0, 180)}`
    );
  }

  if (!response.ok || parsed.ok === false) {
    throw new Error(parsed.error || `Apps Script mengembalikan HTTP ${response.status}`);
  }

  return parsed;
}

async function pingEndpoint() {
  return postToAppsScript({
    action: 'ping',
    timestamp: new Date().toISOString()
  });
}

async function sendBatch({
  syncId,
  periodStart,
  periodEnd,
  sourceFile,
  stats,
  rawExport,
  records,
  batchIndex,
  totalBatches,
  startedAt,
  isFinalBatch
}) {
  return postToAppsScript({
    action: 'sync',
    sync_id: syncId,
    period_start: periodStart,
    period_end: periodEnd,
    source_file: sourceFile || '',
    stats: stats || null,
    raw_export: rawExport || null,
    batch_index: batchIndex,
    total_batches: totalBatches,
    is_final_batch: isFinalBatch,
    started_at: startedAt,
    records
  });
}

module.exports = {
  getEndpointConfig,
  pingEndpoint,
  sendBatch
};

