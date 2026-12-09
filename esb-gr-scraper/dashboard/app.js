const el = (id) => document.getElementById(id);
let activeActionCount = 0;
let currentMode = 'po';
let currentProfile = localStorage.getItem('esbActiveProfile') === 'central' ? 'central' : 'outlet';
let knownSoBranchSignature = '';

function formatLocalYmd(dateObj) {
  const y = dateObj.getFullYear();
  const m = String(dateObj.getMonth() + 1).padStart(2, '0');
  const d = String(dateObj.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function toDmyPreview(ymd) {
  if (!ymd || !/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return '?';
  const [y, m, d] = ymd.split('-');
  return `${d}-${m}-${y}`;
}

function updateEsbPeriodPreview() {
  const s = el('periodStart').value;
  const e = el('periodEnd').value;
  el('esbPeriodPreview').textContent = `${toDmyPreview(s)} - ${toDmyPreview(e)}`;
}

function initDefaultManualDates() {
  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth(), 1);
  el('periodStart').value = formatLocalYmd(start);
  el('periodEnd').value = formatLocalYmd(now);
  updateEsbPeriodPreview();
}

// ==================== STOCK OPNAME MONTH-END (30 / 31) LOGIC ====================
function initSoMonthYearSelectors() {
  const months = [
    'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
    'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
  ];
  const now = new Date();
  // Default ke bulan lalu (karena SO umumnya ditarik untuk penutupan akhir bulan sebelumnya)
  const prevMonthDate = new Date(now.getFullYear(), now.getMonth() - 1, 1);

  const mSel = el('soMonth');
  months.forEach((name, idx) => {
    const opt = document.createElement('option');
    opt.value = String(idx + 1).padStart(2, '0');
    opt.textContent = name;
    if (idx === prevMonthDate.getMonth()) opt.selected = true;
    mSel.appendChild(opt);
  });

  const ySel = el('soYear');
  const curY = now.getFullYear();
  for (let y = curY - 2; y <= curY + 1; y++) {
    const opt = document.createElement('option');
    opt.value = String(y);
    opt.textContent = String(y);
    if (y === prevMonthDate.getFullYear()) opt.selected = true;
    ySel.appendChild(opt);
  }

  mSel.addEventListener('change', updateSoEndDatePreview);
  ySel.addEventListener('change', updateSoEndDatePreview);
  updateSoEndDatePreview();
}

function getResolvedSoEndDateYmd() {
  const year = Number(el('soYear').value);
  const month = Number(el('soMonth').value);
  // Hari terakhir di bulan tersebut (otomatis 30 / 31 / 28 / 29)
  const lastDay = new Date(year, month, 0).getDate();
  const mm = String(month).padStart(2, '0');
  const dd = String(lastDay).padStart(2, '0');
  return `${year}-${mm}-${dd}`;
}

function updateSoEndDatePreview() {
  const ymd = getResolvedSoEndDateYmd();
  const dmy = toDmyPreview(ymd);
  el('soResolvedDateLabel').textContent = `${dmy} (Tanggal ${ymd.slice(-2)})`;
  el('soEsbDatePreview').textContent = `${dmy} - ${dmy}`;
}

function syncSoBranchOptions(branches = []) {
  const sig = branches.join('|');
  if (!sig || sig === knownSoBranchSignature) return;
  knownSoBranchSignature = sig;

  const sel = el('soBranch');
  const currentVal = sel.value || 'ALL';
  sel.innerHTML = '<option value="ALL">Semua Branch (All)</option>';
  branches.forEach((b) => {
    const opt = document.createElement('option');
    opt.value = b;
    opt.textContent = b;
    sel.appendChild(opt);
  });
  if (Array.from(sel.options).some((o) => o.value === currentVal)) {
    sel.value = currentVal;
  }
}

function switchProfile(profile) {
  currentProfile = profile === 'central' ? 'central' : 'outlet';
  localStorage.setItem('esbActiveProfile', currentProfile);
  knownSoBranchSignature = '';

  const btnOut = el('btnProfileOutlet');
  const btnCen = el('btnProfileCentral');
  btnOut.classList.toggle('active-outlet', currentProfile === 'outlet');
  btnCen.classList.toggle('active-central', currentProfile === 'central');

  const tag = el('activeProfileTag');
  if (currentProfile === 'central') {
    tag.textContent = 'CENTRAL • :9223';
    tag.className = 'badge badge-profile-central';
  } else {
    tag.textContent = 'OUTLET • :9222';
    tag.className = 'badge badge-profile-outlet';
  }
}

function switchMode(mode) {
  currentMode = mode === 'so' ? 'so' : 'po';
  el('tabModePo').classList.toggle('active', currentMode === 'po');
  el('tabModeSo').classList.toggle('active', currentMode === 'so');
  el('panelModePo').classList.toggle('hidden', currentMode !== 'po');
  el('panelModeSo').classList.toggle('hidden', currentMode !== 'so');

  el('activeTargetUrl').textContent =
    currentMode === 'so'
      ? 'https://erp.esb.co.id/stock-opname'
      : 'https://erp.esb.co.id/report/report-po-payment';
}

function setTopLoading(active) {
  activeActionCount = Math.max(0, activeActionCount + (active ? 1 : -1));
  el('topLoadingBar').classList.toggle('hidden', activeActionCount === 0);
}

async function withButtonLoading(btn, loadingText, fn) {
  if (btn.disabled) return;
  const originalHtml = btn.innerHTML;
  btn.disabled = true;
  btn.innerHTML = `<span class="spinner"></span><span>${loadingText}</span>`;
  setTopLoading(true);
  try {
    await fn();
  } finally {
    btn.innerHTML = originalHtml;
    btn.disabled = false;
    setTopLoading(false);
  }
}

async function callApi(path, method = 'GET', body = null) {
  const opts = { method, headers: {} };
  let url = path;
  if (method === 'GET') {
    const sep = path.includes('?') ? '&' : '?';
    url = `${path}${sep}profile=${encodeURIComponent(currentProfile)}`;
  } else {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify({ ...(body || {}), profile: currentProfile });
  }
  const res = await fetch(url, opts);
  const data = await res.json();
  if (!res.ok || data.ok === false) {
    throw new Error(data.error || `Request gagal (${res.status})`);
  }
  return data;
}

function renderSavedSoRuns(runs = []) {
  const box = el('soRunsList');
  if (!runs || runs.length === 0) {
    box.innerHTML = '<div class="empty-runs">Belum ada riwayat export Stock Opname.</div>';
    return;
  }

  box.innerHTML = runs
    .map((r) => {
      const timeStr = new Date(r.createdAt).toLocaleString('id-ID');
      return `
        <div class="run-card">
          <div class="run-info">
            <span class="run-title">${r.filterBranch} &bull; Tanggal SO: ${r.filterDate}</span>
            <span class="run-meta">
              ${r.totalDocs} Dokumen SO &rarr; <strong>${r.totalItems} Baris Item</strong>
              ${r.failedDocs > 0 ? `(${r.failedDocs} gagal)` : ''} &bull; ${timeStr}
            </span>
          </div>
          <div class="run-actions">
            <a class="btn btn-primary btn-sm" href="/api/so/download/excel?runId=${encodeURIComponent(r.runId)}">
              &#8681; Download Excel (.xlsx)
            </a>
            <a class="btn btn-secondary btn-sm" href="/api/so/download/json?runId=${encodeURIComponent(r.runId)}">
              &#8681; Download JSON (.json)
            </a>
          </div>
        </div>
      `;
    })
    .join('');
}

function renderState(data) {
  const { browser, endpoint, latestLocalExcel, runtime, soRuntime, soSavedRuns } = data;

  // Shared Browser CDP Status (menyesuaikan mode aktif)
  const cdpBadge = el('cdpBadge');
  if (browser.connected) {
    const tab = browser.activeTab;
    const isModeReady = currentMode === 'so' ? tab?.soSessionReady : tab?.sessionReady;
    const modeReason = currentMode === 'so' ? tab?.soReason : tab?.reason;

    if (isModeReady) {
      cdpBadge.textContent = 'Ready (Login + Page OK)';
      cdpBadge.className = 'badge badge-ok';
    } else if (tab?.loggedIn) {
      cdpBadge.textContent = 'Logged In (Pindah Page)';
      cdpBadge.className = 'badge badge-warn';
    } else {
      cdpBadge.textContent = 'Connected (Perlu Login)';
      cdpBadge.className = 'badge badge-warn';
    }
    el('activeTabTitle').textContent = tab ? `${tab.title || '(Tab)'} — ${tab.url}` : '-';
    el('sessionStatus').textContent = modeReason || 'Tidak ada tab';
  } else {
    cdpBadge.textContent = 'Disconnected';
    cdpBadge.className = 'badge badge-neutral';
    el('activeTabTitle').textContent = '-';
    el('sessionStatus').textContent = 'Belum terhubung ke Chrome';
  }

  // ==================== RENDER MODE 1: PURCHASE FLOW ====================
  el('endpointPreview').textContent = endpoint.urlPreview;
  el('latestExcelName').textContent = latestLocalExcel
    ? latestLocalExcel.name
    : '(Belum ada file di Downloads)';

  const sync = runtime.lastSync || {};
  el('syncStatusText').textContent = sync.status || 'Belum diuji';
  el('syncErrorText').textContent = sync.error || '-';

  const sheetsBadge = el('sheetsBadge');
  if (sync.connected === true) {
    sheetsBadge.textContent = 'Connected';
    sheetsBadge.className = 'badge badge-ok';
  } else if (sync.connected === false) {
    sheetsBadge.textContent = 'Error';
    sheetsBadge.className = 'badge badge-err';
  } else {
    sheetsBadge.textContent = endpoint.configured ? 'Siap Diuji' : 'Perlu .env';
    sheetsBadge.className = endpoint.configured ? 'badge badge-warn' : 'badge badge-neutral';
  }

  const pct = Number(runtime.percent || 0);
  el('scrapeMessage').textContent = runtime.message || 'Siap dijalankan';
  el('scrapePercent').textContent = `${pct}%`;
  el('progressBarFill').style.width = `${pct}%`;
  el('progressBarFill').classList.toggle('running', Boolean(runtime.isRunning));

  const startBtn = el('btnStartScrape');
  if (runtime.isRunning) {
    startBtn.disabled = true;
    startBtn.innerHTML = `<span class="spinner"></span><span>Memproses (${runtime.stage})...</span>`;
  } else if (activeActionCount === 0) {
    startBtn.disabled = false;
    startBtn.textContent = 'Download Report, Queue & Sync Otomatis';
  }
  el('btnStopScrape').disabled = !runtime.isRunning;

  const stageBadge = el('scrapeStageBadge');
  stageBadge.textContent = runtime.isRunning
    ? runtime.stage
    : runtime.stage === 'error'
    ? 'Error'
    : 'Idle';
  stageBadge.className = runtime.isRunning
    ? 'badge badge-warn'
    : runtime.stage === 'error'
    ? 'badge badge-err'
    : 'badge badge-neutral';

  el('lastFileBadge').textContent = runtime.lastFile || 'Belum ada file';
  const r = runtime.lastResult || {};
  el('resTotal').textContent = r.total_found ?? 0;
  el('resSudahGr').textContent = r.sudah_gr_count ?? 0;
  el('resSudahPi').textContent = r.sudah_pi_count ?? 0;
  el('resSudahPp').textContent = r.sudah_pp_count ?? 0;
  el('resNew').textContent = r.new_records ?? 0;
  el('resUpdated').textContent = r.updated_records ?? 0;

  // ==================== RENDER MODE 2: STOCK OPNAME ====================
  if (soRuntime) {
    syncSoBranchOptions(soRuntime.branches || []);
    const soPct = Number(soRuntime.percent || 0);
    el('soMessage').textContent = soRuntime.message || 'Siap';
    el('soPercent').textContent = `${soPct}%`;
    el('soProgressBarFill').style.width = `${soPct}%`;
    el('soProgressBarFill').classList.toggle('running', Boolean(soRuntime.isRunning));

    el('soStatTotalFound').textContent = soRuntime.totalFound ?? 0;
    el('soStatProcessed').textContent = soRuntime.processedCount ?? 0;
    el('soStatCurrentId').textContent = soRuntime.currentOpnameId || '-';

    const soStartBtn = el('btnStartSo');
    if (soRuntime.isRunning) {
      soStartBtn.disabled = true;
      soStartBtn.innerHTML = `<span class="spinner"></span><span>Memproses SO (${soRuntime.processedCount}/${soRuntime.totalFound || '?'})...</span>`;
    } else if (activeActionCount === 0) {
      soStartBtn.disabled = false;
      soStartBtn.textContent = 'Mulai Scan, Export Semua Detail & Gabungkan';
    }
    el('btnStopSo').disabled = !soRuntime.isRunning;

    const soBadge = el('soStageBadge');
    soBadge.textContent = soRuntime.isRunning
      ? soRuntime.stage
      : soRuntime.stage === 'error'
      ? 'Error'
      : 'Idle';
    soBadge.className = soRuntime.isRunning
      ? 'badge badge-warn'
      : soRuntime.stage === 'error'
      ? 'badge badge-err'
      : 'badge badge-neutral';
  }

  renderSavedSoRuns(soSavedRuns || []);

  el('topLoadingBar').classList.toggle(
    'hidden',
    activeActionCount === 0 && !runtime.isRunning && !(soRuntime && soRuntime.isRunning)
  );

  // Logs
  const logList = el('logList');
  logList.innerHTML = '';
  for (const item of runtime.logs || []) {
    const li = document.createElement('li');
    li.className = `log-item ${item.level || 'info'}`;
    const timeStr = new Date(item.time).toLocaleTimeString('id-ID');
    li.textContent = `[${timeStr}] ${item.message}`;
    logList.appendChild(li);
  }
}

async function refreshState() {
  try {
    const data = await callApi('/api/state');
    renderState(data);
    el('serverBadge').textContent = 'Localhost Active';
    el('serverBadge').className = 'badge badge-ok';
  } catch (_) {
    el('serverBadge').textContent = 'Server Offline';
    el('serverBadge').className = 'badge badge-err';
  }
}

function bindActions() {
  // Profile Switcher (OUTLET vs CENTRAL)
  el('btnProfileOutlet').addEventListener('click', () => {
    switchProfile('outlet');
    refreshState();
  });
  el('btnProfileCentral').addEventListener('click', () => {
    switchProfile('central');
    refreshState();
  });

  // Mode Switcher
  el('tabModePo').addEventListener('click', () => {
    switchMode('po');
    refreshState();
  });
  el('tabModeSo').addEventListener('click', () => {
    switchMode('so');
    refreshState();
  });

  el('periodStart').addEventListener('change', updateEsbPeriodPreview);
  el('periodEnd').addEventListener('change', updateEsbPeriodPreview);

  // Shared CDP Buttons
  el('btnLaunchChrome').addEventListener('click', (e) =>
    withButtonLoading(e.currentTarget, 'Membuka Chrome...', async () => {
      try {
        await callApi('/api/browser/launch', 'POST', { mode: currentMode });
        await refreshState();
      } catch (err) {
        alert(err.message);
      }
    })
  );

  el('btnConnect').addEventListener('click', (e) =>
    withButtonLoading(e.currentTarget, 'Menghubungkan...', async () => {
      try {
        await callApi('/api/browser/connect', 'POST');
        await refreshState();
      } catch (err) {
        alert(`Gagal connect CDP: ${err.message}`);
        await refreshState();
      }
    })
  );

  el('btnGotoReport').addEventListener('click', (e) =>
    withButtonLoading(e.currentTarget, 'Membuka Page PO...', async () => {
      try {
        switchMode('po');
        await callApi('/api/browser/goto-report', 'POST');
        await refreshState();
      } catch (err) {
        alert(err.message);
      }
    })
  );

  el('btnGotoSo').addEventListener('click', (e) =>
    withButtonLoading(e.currentTarget, 'Membuka Page SO...', async () => {
      try {
        switchMode('so');
        await callApi('/api/so/goto-page', 'POST');
        await refreshState();
      } catch (err) {
        alert(err.message);
      }
    })
  );

  el('btnDisconnect').addEventListener('click', (e) =>
    withButtonLoading(e.currentTarget, 'Memutus...', async () => {
      await callApi('/api/browser/disconnect', 'POST').catch(() => {});
      el('inspectOutput').classList.add('hidden');
      await refreshState();
    })
  );

  // Mode 1: Purchase Flow Buttons
  el('btnInspect').addEventListener('click', (e) =>
    withButtonLoading(e.currentTarget, 'Menginspeksi...', async () => {
      try {
        const { inspection } = await callApi('/api/browser/inspect', 'POST');
        const box = el('inspectOutput');
        box.textContent = JSON.stringify(inspection, null, 2);
        box.classList.remove('hidden');
        await refreshState();
      } catch (err) {
        alert(err.message);
      }
    })
  );

  el('btnPingSheets').addEventListener('click', (e) =>
    withButtonLoading(e.currentTarget, 'Menguji Endpoint...', async () => {
      try {
        await callApi('/api/sheets/ping', 'POST');
        await refreshState();
      } catch (err) {
        await refreshState();
        alert(`Ping Apps Script gagal: ${err.message}`);
      }
    })
  );

  el('btnImportLatestExcel').addEventListener('click', (e) =>
    withButtonLoading(e.currentTarget, 'Konversi & Sync...', async () => {
      try {
        await callApi('/api/sheets/import-latest-excel', 'POST');
        await refreshState();
      } catch (err) {
        await refreshState();
        alert(`Import Excel gagal: ${err.message}`);
      }
    })
  );

  el('btnStartScrape').addEventListener('click', (e) =>
    withButtonLoading(e.currentTarget, 'Memulai...', async () => {
      try {
        await callApi('/api/scrape/start', 'POST', {
          periodStart: el('periodStart').value,
          periodEnd: el('periodEnd').value,
          syncToSheets: true
        });
        await refreshState();
      } catch (err) {
        alert(err.message);
        await refreshState();
      }
    })
  );

  el('btnStopScrape').addEventListener('click', (e) =>
    withButtonLoading(e.currentTarget, 'Menghentikan...', async () => {
      await callApi('/api/scrape/stop', 'POST').catch(() => {});
      await refreshState();
    })
  );

  // Mode 2: Stock Opname Buttons
  el('btnScanSoBranches').addEventListener('click', (e) =>
    withButtonLoading(e.currentTarget, 'Scanning...', async () => {
      try {
        await callApi('/api/so/scan-branches', 'POST');
        await refreshState();
      } catch (err) {
        alert(err.message);
      }
    })
  );

  el('btnStartSo').addEventListener('click', (e) =>
    withButtonLoading(e.currentTarget, 'Memulai SO...', async () => {
      try {
        await callApi('/api/so/start', 'POST', {
          opnameDate: getResolvedSoEndDateYmd(),
          branch: el('soBranch').value
        });
        await refreshState();
      } catch (err) {
        alert(err.message);
        await refreshState();
      }
    })
  );

  el('btnStopSo').addEventListener('click', (e) =>
    withButtonLoading(e.currentTarget, 'Menghentikan...', async () => {
      await callApi('/api/so/stop', 'POST').catch(() => {});
      await refreshState();
    })
  );

  // ==================== AUTH & TOKEN GENERATOR (GENERAL) ====================
  el('btnRefreshAuth').addEventListener('click', (e) =>
    withButtonLoading(e.currentTarget, 'Memuat...', async () => {
      await loadAuthStatus();
    })
  );

  el('btnSaveAuthConfig').addEventListener('click', (e) =>
    withButtonLoading(e.currentTarget, 'Menyimpan...', async () => {
      try {
        const res = await callApi('/api/auth/config', 'POST', {
          authEnabled: el('chkAuthEnabled').checked,
          ownerEmail: el('authOwnerEmail').value.trim(),
          username: el('authPermUser').value.trim(),
          password: el('authPermPass').value
        });
        el('authPermPass').value = '';
        renderAuthStatus(res);
        await refreshState();
        alert('Konfigurasi keamanan berhasil disimpan (Password di-hash SHA-256).');
      } catch (err) {
        alert(`Gagal menyimpan konfigurasi auth: ${err.message}`);
      }
    })
  );

  el('btnGenerateToken').addEventListener('click', (e) =>
    withButtonLoading(e.currentTarget, 'Generating...', async () => {
      try {
        const res = await callApi('/api/auth/generate-token', 'POST', {
          label: el('authTokenLabel').value.trim() || 'Sesi Tamu',
          ttlMinutes: Number(el('authTokenTtl').value || 15)
        });
        el('generatedTokenValue').textContent = res.generatedToken;
        el('generatedTokenMeta').textContent = `Label: ${res.label} • Berlaku ${res.ttlMinutes} menit (hingga ${new Date(res.expiresAt).toLocaleTimeString('id-ID')} WIB)`;
        el('generatedTokenBox').classList.remove('hidden');
        if (res.status) renderAuthStatus(res.status);
        await refreshState();
      } catch (err) {
        alert(`Gagal generate token: ${err.message}`);
      }
    })
  );

  el('btnCopyGeneratedToken').addEventListener('click', async () => {
    const val = el('generatedTokenValue').textContent.trim();
    if (!val || val === '-') return;
    try {
      await navigator.clipboard.writeText(val);
      const btn = el('btnCopyGeneratedToken');
      const prev = btn.textContent;
      btn.textContent = 'Tersalin!';
      setTimeout(() => (btn.textContent = prev), 1500);
    } catch (_) {
      prompt('Salin token ini:', val);
    }
  });

  el('btnRevokeAllTokens').addEventListener('click', (e) =>
    withButtonLoading(e.currentTarget, 'Mencabut...', async () => {
      try {
        const res = await callApi('/api/auth/revoke-token', 'POST', { tokenId: 'ALL' });
        el('generatedTokenBox').classList.add('hidden');
        renderAuthStatus(res);
        await refreshState();
      } catch (err) {
        alert(`Gagal mencabut token: ${err.message}`);
      }
    })
  );
}

function renderAuthStatus(st) {
  if (!st || !st.ok) return;
  const badge = el('authStatusBadge');
  badge.textContent = st.authEnabled ? 'Auth Aktif' : 'Auth Nonaktif';
  badge.className = st.authEnabled ? 'badge badge-ok' : 'badge badge-warn';

  el('chkAuthEnabled').checked = Boolean(st.authEnabled);
  if (st.ownerEmail && !el('authOwnerEmail').value) {
    el('authOwnerEmail').value = st.ownerEmail;
  }
  if (st.permanentUser && !el('authPermUser').value) {
    el('authPermUser').value = st.permanentUser;
  }

  const list = el('activeTokensList');
  const tokens = st.activeTokens || [];
  if (tokens.length === 0) {
    list.innerHTML = '<div class="empty-runs">Belum ada token sesi aktif.</div>';
    return;
  }

  list.innerHTML = tokens
    .map((t) => {
      const remMin = Math.ceil((t.remainingSec || 0) / 60);
      return `
        <div class="token-row">
          <div>
            <strong>${t.label}</strong> <code>(${t.id})</code>
            <div class="token-row-meta">Sisa ~${remMin} menit &bull; Durasi ${t.ttlMinutes}m &bull; Dibuat ${t.createdAt}</div>
          </div>
          <button type="button" class="btn btn-danger btn-sm btn-revoke-one" data-token-id="${t.id}">
            Cabut
          </button>
        </div>
      `;
    })
    .join('');

  list.querySelectorAll('.btn-revoke-one').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        const res = await callApi('/api/auth/revoke-token', 'POST', {
          tokenId: btn.getAttribute('data-token-id')
        });
        renderAuthStatus(res);
        await refreshState();
      } catch (err) {
        alert(err.message);
      }
    });
  });
}

async function loadAuthStatus() {
  try {
    const res = await callApi('/api/auth/status');
    renderAuthStatus(res);
  } catch (err) {
    el('authStatusBadge').textContent = 'Error Auth';
    el('authStatusBadge').className = 'badge badge-err';
  }
}

switchProfile(currentProfile);
initSoMonthYearSelectors();
initDefaultManualDates();
bindActions();
refreshState();
loadAuthStatus();
setInterval(refreshState, 2000);
