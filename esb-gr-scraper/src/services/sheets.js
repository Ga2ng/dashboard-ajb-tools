const path = require('path');
const dotenv = require('dotenv');

const ENV_PATH = path.resolve(__dirname, '../../.env');

function stripQuotes(val) {
  return String(val || '')
    .trim()
    .replace(/^['"]+|['"]+$/g, '')
    .trim();
}

function normalizeProfile(profile) {
  return String(profile || '').toLowerCase() === 'central' ? 'central' : 'outlet';
}

function getEndpointConfig(profile = 'outlet') {
  // 1 URL Web App & 1 DB Spreadsheet untuk Outlet & Central (dibedakan lewat parameter scope -> sheet terpisah)
  dotenv.config({ path: ENV_PATH, override: true });

  const p = normalizeProfile(profile);
  const url = stripQuotes(process.env.APPS_SCRIPT_URL);
  const token = stripQuotes(process.env.APPS_SCRIPT_TOKEN);
  return {
    profile: p,
    url,
    token,
    configured: Boolean(url && token && token !== 'CHANGE_ME_SECRET_TOKEN')
  };
}

async function postToAppsScript(payload, profile = 'outlet') {
  const p = normalizeProfile(profile);
  const { url, token } = getEndpointConfig(p);
  if (!url) {
    throw new Error('APPS_SCRIPT_URL belum diisi pada file .env');
  }
  if (!token) {
    throw new Error('APPS_SCRIPT_TOKEN belum diisi pada file .env');
  }

  const bodyStr = JSON.stringify({
    token,
    ...payload
  });

  // Jaringan tidak stabil / transient HTTP 5xx Apps Script: ulangi hingga 4x dengan timeout 60 detik
  let response;
  let lastErr;
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 60000);
      try {
        response = await fetch(url, {
          method: 'POST',
          redirect: 'follow',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json'
          },
          body: bodyStr,
          signal: controller.signal
        });
      } finally {
        clearTimeout(timer);
      }
      if (response.status >= 500 && attempt < 4) {
        lastErr = new Error(`Apps Script HTTP ${response.status}`);
        await new Promise((r) => setTimeout(r, attempt * 2500));
        continue;
      }
      break;
    } catch (err) {
      lastErr = err;
      await new Promise((r) => setTimeout(r, attempt * 2500));
    }
  }
  if (!response) {
    throw new Error(
      `Koneksi ke Apps Script terputus setelah 4x percobaan: ${lastErr?.cause?.code || lastErr?.message}`
    );
  }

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

async function pingEndpoint(profile = 'outlet') {
  const scope = normalizeProfile(profile);
  return postToAppsScript(
    {
      action: 'ping',
      scope,
      timestamp: new Date().toISOString()
    },
    scope
  );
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
  isFinalBatch,
  activeKeys,
  branchFilter,
  supplierFilter,
  trigger,
  profile = 'outlet'
}) {
  const scope = normalizeProfile(profile);
  return postToAppsScript(
    {
      action: 'sync',
      scope,
      sync_id: syncId,
      period_start: periodStart,
      period_end: periodEnd,
      source_file: sourceFile || '',
      stats: stats || null,
      raw_export: rawExport || null,
      batch_index: batchIndex,
      total_batches: totalBatches,
      is_final_batch: isFinalBatch,
      active_keys: activeKeys || null,
      branch_filter: branchFilter || '',
      supplier_filter: supplierFilter || '',
      started_at: startedAt,
      trigger: trigger || 'SCRIPT',
      records
    },
    scope
  );
}

async function authGetStatus() {
  return postToAppsScript({ action: 'auth_status' }, 'outlet');
}

async function authSaveConfig(config) {
  return postToAppsScript({ action: 'auth_save_config', config: config || {} }, 'outlet');
}

async function authGenerateToken(options) {
  return postToAppsScript({ action: 'auth_generate_token', options: options || {} }, 'outlet');
}

async function authRevokeToken(tokenId) {
  return postToAppsScript({ action: 'auth_revoke_token', token_id: tokenId || '' }, 'outlet');
}

async function fetchPoFlowRecordsFromDb(scope = 'central') {
  const s = normalizeProfile(scope);
  const res = await postToAppsScript(
    {
      action: 'dashboard_preview',
      filters: {
        scope: s,
        startDate: '2020-01-01',
        endDate: '2035-12-31',
        dateField: 'po',
        outlet: 'ALL',
        supplier: 'ALL',
        stage: 'ALL'
      }
    },
    s
  );
  return {
    scope: s,
    records: (res && res.data && Array.isArray(res.data.records) ? res.data.records : [])
  };
}

module.exports = {
  getEndpointConfig,
  pingEndpoint,
  sendBatch,
  authGetStatus,
  authSaveConfig,
  authGenerateToken,
  authRevokeToken,
  fetchPoFlowRecordsFromDb
};

