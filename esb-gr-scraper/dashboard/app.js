const el = (id) => document.getElementById(id);
let activeActionCount = 0;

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

function applyPeriodShortcut(mode) {
  const now = new Date();
  let start = new Date(now);
  let end = new Date(now);

  if (mode === 'today') {
    // start & end = hari ini
  } else if (mode === '2days') {
    start.setDate(now.getDate() - 1);
  } else if (mode === '3days') {
    start.setDate(now.getDate() - 2);
  } else if (mode === '7days') {
    start.setDate(now.getDate() - 6);
  } else if (mode === 'mtd') {
    start = new Date(now.getFullYear(), now.getMonth(), 1);
  } else if (mode === 'lastmonth') {
    start = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    end = new Date(now.getFullYear(), now.getMonth(), 0);
  }

  el('periodStart').value = formatLocalYmd(start);
  el('periodEnd').value = formatLocalYmd(end);
  updateEsbPeriodPreview();
}

function setTopLoading(active) {
  activeActionCount = Math.max(0, activeActionCount + (active ? 1 : -1));
  el('topLoadingBar').classList.toggle('hidden', activeActionCount === 0);
}

/**
 * Pembungkus setiap klik tombol agar menampilkan animasi spinner loading,
 * mencegah double-click, dan menyalakan indikator loading bar di atas layar.
 */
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
  if (body) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  const res = await fetch(path, opts);
  const data = await res.json();
  if (!res.ok || data.ok === false) {
    throw new Error(data.error || `Request gagal (${res.status})`);
  }
  return data;
}

function renderState(data) {
  const { browser, endpoint, latestLocalExcel, runtime } = data;

  // 1. Browser & Halaman Wajib
  const cdpBadge = el('cdpBadge');
  if (browser.connected) {
    const tab = browser.activeTab;
    if (tab && tab.sessionReady) {
      cdpBadge.textContent = 'Ready (Login + Page OK)';
      cdpBadge.className = 'badge badge-ok';
    } else if (tab && tab.loggedIn) {
      cdpBadge.textContent = 'Logged In (Pindah Page)';
      cdpBadge.className = 'badge badge-warn';
    } else {
      cdpBadge.textContent = 'Connected (Perlu Login)';
      cdpBadge.className = 'badge badge-warn';
    }
    el('activeTabTitle').textContent = tab ? `${tab.title || '(Tab)'} — ${tab.url}` : '-';
    el('sessionStatus').textContent = tab ? tab.reason : 'Tidak ada tab';
  } else {
    cdpBadge.textContent = 'Disconnected';
    cdpBadge.className = 'badge badge-neutral';
    el('activeTabTitle').textContent = '-';
    el('sessionStatus').textContent = 'Belum terhubung ke Chrome';
  }

  // 2. Endpoint & File Excel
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

  // 3. Automation Progress Bar & Tombol
  const pct = Number(runtime.percent || 0);
  el('scrapeMessage').textContent = runtime.message || 'Siap dijalankan';
  el('scrapePercent').textContent = `${pct}%`;

  const fill = el('progressBarFill');
  fill.style.width = `${pct}%`;
  fill.classList.toggle('running', Boolean(runtime.isRunning));
  el('topLoadingBar').classList.toggle('hidden', activeActionCount === 0 && !runtime.isRunning);

  const startBtn = el('btnStartScrape');
  if (runtime.isRunning) {
    startBtn.disabled = true;
    startBtn.innerHTML = `<span class="spinner"></span><span>Memproses (${runtime.stage})...</span>`;
  } else if (activeActionCount === 0) {
    startBtn.disabled = false;
    startBtn.textContent = 'Show Report, Download Queue & Sync';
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

  // 4. Hasil Konversi & Sync
  el('lastFileBadge').textContent = runtime.lastFile || 'Belum ada file';
  const r = runtime.lastResult || {};
  el('resTotal').textContent = r.total_found ?? 0;
  el('resBelumGr').textContent = r.belum_gr_count ?? 0;
  el('resSudahGr').textContent = r.sudah_gr_count ?? 0;
  el('resNew').textContent = r.new_records ?? 0;
  el('resUpdated').textContent = r.updated_records ?? 0;
  el('resUnchanged').textContent = r.unchanged_records ?? 0;

  // 5. Log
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
  // Shortcut tanggal
  document.querySelectorAll('.chip[data-shortcut]').forEach((chip) => {
    chip.addEventListener('click', () => {
      document.querySelectorAll('.chip[data-shortcut]').forEach((c) => c.classList.remove('active'));
      chip.classList.add('active');
      applyPeriodShortcut(chip.dataset.shortcut);
    });
  });

  el('periodStart').addEventListener('change', updateEsbPeriodPreview);
  el('periodEnd').addEventListener('change', updateEsbPeriodPreview);

  el('btnLaunchChrome').addEventListener('click', (e) =>
    withButtonLoading(e.currentTarget, 'Membuka Chrome...', async () => {
      try {
        await callApi('/api/browser/launch', 'POST');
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
    withButtonLoading(e.currentTarget, 'Membuka Halaman...', async () => {
      try {
        await callApi('/api/browser/goto-report', 'POST');
        await refreshState();
      } catch (err) {
        alert(err.message);
      }
    })
  );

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

  el('btnDisconnect').addEventListener('click', (e) =>
    withButtonLoading(e.currentTarget, 'Memutus...', async () => {
      await callApi('/api/browser/disconnect', 'POST').catch(() => {});
      el('inspectOutput').classList.add('hidden');
      await refreshState();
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
    withButtonLoading(e.currentTarget, 'Konversi & Sync Excel...', async () => {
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
}

applyPeriodShortcut('mtd');
bindActions();
refreshState();
setInterval(refreshState, 2000);
