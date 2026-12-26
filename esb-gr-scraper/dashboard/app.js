const el = (id) => document.getElementById(id);
let activeActionCount = 0;
let currentMode = 'po';
let currentProfile = localStorage.getItem('esbActiveProfile') === 'central' ? 'central' : 'outlet';
let knownSoBranchSignature = '';
let lastMenuPreviewSignature = '';
let lastUploadedMenuSummary = null;
let lastMenuItemStatuses = {};
let lastMenuStatusSignature = '';
let activeRunningMenuName = '';
let isMenuRunningNow = false;
const selectedMenuTemplatesSet = new Set();
const selectedMenuNamesSet = new Set();

// Mode 4: Purchase Payment state
let lastPpDataSignature = '';
let lastPpMatchedData = null;
let lastPpSupplierStatuses = {};
let lastPpStatusSignature = '';
let activeRunningPpSupplier = '';
let isPpRunningNow = false;
const selectedPpSupplierKeysSet = new Set();

const ESB_MENU_TEMPLATES = [
  { channel: 'DINE IN', name: 'DINE IN - CIAMSO BANDUNG' },
  { channel: 'DINE IN', name: 'DINE IN - CIAMSO BANYUWANGI' },
  { channel: 'DINE IN', name: 'DINE IN - CIAMSO JEMBER' },
  { channel: 'DINE IN', name: 'DINE IN - CIAMSO MALANG' },
  { channel: 'DINE IN', name: 'DINE IN - CIAMSO REST AREA' },
  { channel: 'DINE IN', name: 'DINE IN - CIAMSO YOGYAKARTA' },
  { channel: 'DINE IN', name: 'DINE IN - COFFEE & EATRY' },
  { channel: 'DINE IN', name: 'DINE IN - HALAMAN 78' },
  { channel: 'DINE IN', name: 'DINE IN - KAPULAGA HERITAGE' },
  { channel: 'DINE IN', name: 'DINE IN - KEDAI CIAMSO' },
  { channel: 'DINE IN', name: 'DINE IN - OTEWEKOPI' },
  { channel: 'DINE IN', name: 'DINE IN - PASAR TERANG BY KEDAI CIAMSO' },
  { channel: 'DINE IN', name: 'DINE IN CIAMSO JEMURSARI' },
  { channel: 'DINE IN', name: 'DINE IN CIAMSO TA' },
  { channel: 'DINE IN', name: 'DINE IN CIAMSO UNESA' },
  { channel: 'DINE IN', name: 'DINE IN PASURUAN' },
  { channel: 'ESB ORDER', name: 'ESB ORDER' },
  { channel: 'GOFOOD', name: 'GOFOOD - COFFEE & EATRY' },
  { channel: 'GOFOOD', name: 'GOFOOD - KEDAI CIAMSO' },
  { channel: 'GOFOOD', name: 'GOFOOD - OTEWEKOPI' },
  { channel: 'GRABFOOD', name: 'GRABFOOD - CIAMSO BANDUNG' },
  { channel: 'GRABFOOD', name: 'GRABFOOD - CIAMSO BANYUWANGI' },
  { channel: 'GRABFOOD', name: 'GRABFOOD - CIAMSO JEMBER' },
  { channel: 'GRABFOOD', name: 'GRABFOOD - CIAMSO JOGJA' },
  { channel: 'GRABFOOD', name: 'GRABFOOD - CIAMSO MALANG' },
  { channel: 'GRABFOOD', name: 'GRABFOOD - CIAMSO PASURUAN' },
  { channel: 'GRABFOOD', name: 'GRABFOOD - COFFEE & EATRY' },
  { channel: 'GRABFOOD', name: 'GRABFOOD - HALAMAN 78' },
  { channel: 'GRABFOOD', name: 'GRABFOOD - KEDAI CIAMSO' },
  { channel: 'GRABFOOD', name: 'GRABFOOD - OTEWEKOPI' },
  { channel: 'SHOPEEFOOD', name: 'SHOPEEFOOD - COFFEE & EATRY' },
  { channel: 'SHOPEEFOOD', name: 'SHOPEEFOOD - KEDAI CIAMSO' },
  { channel: 'SHOPEEFOOD', name: 'SHOPEEFOOD - OTEWEKOPI' },
  { channel: 'TAKEAWAY', name: 'TAKEAWAY - COFFEE & EATRY' },
  { channel: 'TAKEAWAY', name: 'TAKEAWAY - HALAMAN 78' },
  { channel: 'TAKEAWAY', name: 'TAKEAWAY - KAPULAGA HERITAGE' },
  { channel: 'TAKEAWAY', name: 'TAKEAWAY - OTEWEKOPI' },
  { channel: 'TAKEAWAY', name: 'TAKEAWAY - PASAR TERANG BY KEDAI CIAMSO' },
  { channel: 'TAKEAWAY', name: 'TAKEAWAY- KEDAI CIAMSO' }
];

function escHtml(str) {
  return String(str === null || str === undefined ? '' : str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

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
  lastMenuPreviewSignature = '';
  lastPpDataSignature = '';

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
  currentMode = mode === 'so' ? 'so' : mode === 'menu' ? 'menu' : mode === 'pp' ? 'pp' : 'po';
  el('tabModePo').classList.toggle('active', currentMode === 'po');
  el('tabModeSo').classList.toggle('active', currentMode === 'so');
  el('tabModeMenu').classList.toggle('active', currentMode === 'menu');
  el('tabModePp').classList.toggle('active', currentMode === 'pp');
  el('panelModePo').classList.toggle('hidden', currentMode !== 'po');
  el('panelModeSo').classList.toggle('hidden', currentMode !== 'so');
  el('panelModeMenu').classList.toggle('hidden', currentMode !== 'menu');
  el('panelModePp').classList.toggle('hidden', currentMode !== 'pp');

  el('activeTargetUrl').textContent =
    currentMode === 'so'
      ? 'https://erp.esb.co.id/stock-opname'
      : currentMode === 'menu'
      ? 'https://erp.esb.co.id/menu'
      : currentMode === 'pp'
      ? 'https://erp.esb.co.id/purchase-payment'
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
    url = `${path}${sep}profile=${encodeURIComponent(currentProfile)}&mode=${encodeURIComponent(currentMode)}`;
  } else {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify({ ...(body || {}), profile: currentProfile, mode: (body && body.mode) || currentMode });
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

function getFailedMenuNames() {
  if (!lastUploadedMenuSummary) return [];
  return (lastUploadedMenuSummary.previewMenus || [])
    .filter((m) => {
      const meta = getMenuItemStatusMeta(m.menuName);
      return meta && (meta.group === 'fail' || meta.group === 'skip');
    })
    .map((m) => m.menuName);
}

function updateRetryFailedButton() {
  const btn = el('btnRetryFailedMenu');
  if (!btn) return;
  const failedList = getFailedMenuNames();
  btn.textContent = `Inject Ulang Gagal (${failedList.length})`;
  btn.disabled = isMenuRunningNow || failedList.length === 0;
}
function updateSelectedMenuItemBadge() {
  const badge = el('menuSelectedItemCount');
  if (!badge || !lastUploadedMenuSummary) return;
  const total = (lastUploadedMenuSummary.previewMenus || []).length;
  const count = selectedMenuNamesSet.size;
  badge.textContent = `${count}/${total} item dipilih`;
  badge.className = count > 0 ? 'badge badge-ok' : 'badge badge-warn';
}

function getMenuItemStatusMeta(menuName) {
  const key = String(menuName || '').trim().toUpperCase();
  if (isMenuRunningNow && activeRunningMenuName && activeRunningMenuName.toUpperCase() === key) {
    return {
      group: 'running',
      badgeClass: 'status-pill-warn',
      label: 'MEMPROSES...',
      msg: 'Sedang mencari & mengupdate di ESB...',
      msgClass: ''
    };
  }
  const st = lastMenuItemStatuses[key];
  if (!st) return null;
  if (st.status === 'SAVED') {
    return {
      group: 'ok',
      badgeClass: 'status-pill-ok',
      label: `BERHASIL (${st.updatedCount || 0})`,
      msg: st.message || 'Berhasil disimpan.',
      msgClass: 'is-ok'
    };
  }
  if (st.status === 'DRY_RUN_OK') {
    return {
      group: 'ok',
      badgeClass: 'status-pill-info',
      label: `SIMULASI OK (${st.updatedCount || 0})`,
      msg: st.message || 'Simulasi cocok.',
      msgClass: 'is-ok'
    };
  }
  if (st.status === 'NOT_FOUND') {
    return {
      group: 'fail',
      badgeClass: 'status-pill-err',
      label: 'TIDAK KETEMU',
      msg: st.message || 'Menu tidak ditemukan di ESB.',
      msgClass: 'is-err'
    };
  }
  if (st.status === 'VERIFY_FAILED') {
    return {
      group: 'fail',
      badgeClass: 'status-pill-err',
      label: 'VERIFIKASI GAGAL',
      msg: st.message || 'Verifikasi harga gagal.',
      msgClass: 'is-err'
    };
  }
  if (st.status === 'SKIPPED') {
    return {
      group: 'skip',
      badgeClass: 'status-pill-warn',
      label: 'DILEWATI',
      msg: st.message || 'Tidak ada template cocok.',
      msgClass: ''
    };
  }
  return {
    group: 'fail',
    badgeClass: 'status-pill-err',
    label: 'GAGAL',
    msg: st.message || 'Terjadi error.',
    msgClass: 'is-err'
  };
}

function renderMenuItemsListOnly() {
  const listEl = el('menuPreviewListEl');
  if (!listEl || !lastUploadedMenuSummary) return;
  const q = (el('menuItemSearch')?.value || '').trim().toUpperCase();
  const statusFilter = el('menuItemStatusFilter')?.value || 'ALL';

  const menus = (lastUploadedMenuSummary.previewMenus || []).filter((m) => {
    if (q && !String(m.menuName || '').toUpperCase().includes(q)) return false;
    if (statusFilter !== 'ALL') {
      const meta = getMenuItemStatusMeta(m.menuName);
      if (statusFilter === 'OK' && (!meta || meta.group !== 'ok')) return false;
      if (statusFilter === 'FAIL' && (!meta || (meta.group !== 'fail' && meta.group !== 'skip'))) return false;
      if (statusFilter === 'PENDING' && meta) return false;
    }
    return true;
  });

  if (menus.length === 0) {
    listEl.innerHTML = '<li style="justify-content:center;color:var(--muted);">Tidak ada menu yang cocok dengan filter.</li>';
    updateSelectedMenuItemBadge();
    return;
  }

  listEl.innerHTML = menus
    .map((m) => {
      const checked = selectedMenuNamesSet.has(m.menuName);
      const samples = (m.sampleTargets || [])
        .map((s) => `${escHtml(s.channel)}: Rp ${Number(s.price).toLocaleString('id-ID')}`)
        .join(' &bull; ');
      const meta = getMenuItemStatusMeta(m.menuName);
      const badgeHtml = meta
        ? `<span class="status-pill ${meta.badgeClass}">${escHtml(meta.label)}</span>`
        : '';
      const msgHtml = meta && meta.msg
        ? `<span class="menu-item-status-msg ${meta.msgClass}">${escHtml(meta.msg)}</span>`
        : '';
      const isFailedItem = meta && (meta.group === 'fail' || meta.group === 'skip');
      return `
        <li>
          <label class="menu-item-check">
            <input type="checkbox" class="chk-menu-item" value="${escHtml(m.menuName)}" ${checked ? 'checked' : ''} />
            <span class="menu-item-info">
              <span class="menu-item-title-row">
                <strong>${escHtml(m.menuName)}</strong>
                ${badgeHtml}
              </span>
              <span class="menu-item-prices">${samples}</span>
              ${msgHtml}
            </span>
          </label>
          <button type="button" class="btn ${isFailedItem ? 'btn-warn' : 'btn-secondary'} btn-inject-one" data-menu-name="${escHtml(m.menuName)}" ${isMenuRunningNow ? 'disabled' : ''}>
            ${isFailedItem ? 'Inject Ulang' : 'Inject 1 Item'}
          </button>
        </li>
      `;
    })
    .join('');

  listEl.querySelectorAll('.chk-menu-item').forEach((chk) => {
    chk.addEventListener('change', () => {
      if (chk.checked) selectedMenuNamesSet.add(chk.value);
      else selectedMenuNamesSet.delete(chk.value);
      updateSelectedMenuItemBadge();
    });
  });

  listEl.querySelectorAll('.btn-inject-one').forEach((btn) => {
    btn.addEventListener('click', () => {
      const menuName = btn.getAttribute('data-menu-name');
      if (menuName) triggerMenuPriceInjection([menuName], btn);
    });
  });

  updateSelectedMenuItemBadge();
  updateRetryFailedButton();
}

function renderMenuUploadPreview(summary) {
  const sig = summary ? `${summary.fileName}|${summary.uploadedAt}|${summary.totalEntries}` : 'EMPTY';
  if (sig === lastMenuPreviewSignature) return;
  lastMenuPreviewSignature = sig;
  lastUploadedMenuSummary = summary || null;
  selectedMenuNamesSet.clear();

  const box = el('menuPreviewBox');
  if (!summary) {
    box.innerHTML =
      '<div class="empty-runs">Belum ada file JSON diupload. Upload JSON untuk melihat daftar menu &amp; tombol Inject per item.</div>';
    return;
  }

  // Default: semua item dicentang untuk batch, user bisa uncheck / pilih sebagian / klik Inject 1 Item
  (summary.previewMenus || []).forEach((m) => selectedMenuNamesSet.add(m.menuName));

  const warnHtml =
    summary.parseWarnings && summary.parseWarnings.length > 0
      ? `<div class="menu-preview-warn">Peringatan parse (${summary.parseWarnings.length}): ${escHtml(summary.parseWarnings.slice(0, 3).join(' | '))}</div>`
      : '';

  box.innerHTML = `
    <div class="menu-preview-header">
      <span>File: ${escHtml(summary.fileName)}</span>
      <span id="menuSelectedItemCount" class="badge badge-ok">${summary.totalMenus}/${summary.totalMenus} item dipilih</span>
    </div>
    <div class="menu-preview-toolbar">
      <input type="text" id="menuItemSearch" placeholder="Cari item menu (misal: Markisa, Soda, CRJ)..." />
      <select id="menuItemStatusFilter" title="Filter status hasil inject">
        <option value="ALL">Semua Status</option>
        <option value="OK">Berhasil / Simulasi OK</option>
        <option value="FAIL">Gagal / Tidak Ketemu / Dilewati</option>
        <option value="PENDING">Belum Diproses</option>
      </select>
      <button type="button" id="btnSelectAllMenuItems" class="btn btn-outline btn-sm">Pilih Semua</button>
      <button type="button" id="btnClearMenuItems" class="btn btn-outline btn-sm">Reset</button>
    </div>
    <ul id="menuPreviewListEl" class="menu-preview-list"></ul>
    ${warnHtml}
  `;

  el('menuItemSearch').addEventListener('input', renderMenuItemsListOnly);
  el('menuItemStatusFilter').addEventListener('change', renderMenuItemsListOnly);
  el('btnSelectAllMenuItems').addEventListener('click', () => {
    const q = (el('menuItemSearch')?.value || '').trim().toUpperCase();
    (lastUploadedMenuSummary?.previewMenus || []).forEach((m) => {
      if (!q || String(m.menuName || '').toUpperCase().includes(q)) {
        selectedMenuNamesSet.add(m.menuName);
      }
    });
    renderMenuItemsListOnly();
  });
  el('btnClearMenuItems').addEventListener('click', () => {
    selectedMenuNamesSet.clear();
    renderMenuItemsListOnly();
  });

  renderMenuItemsListOnly();
}

async function triggerMenuPriceInjection(menuNamesArray, triggerBtn) {
  const selectedChannels = getSelectedMenuChannels();
  if (selectedChannels.length === 0) {
    alert('Pilih minimal 1 mode channel (GRABFOOD, SHOPEEFOOD, TAKEAWAY, DINE IN, dll).');
    return;
  }
  const selectedTemplates = getSelectedMenuTemplates();
  if (selectedTemplates.length === 0) {
    alert('WAJIB centang minimal 1 Branch / Menu Template spesifik di daftar branch sebelum inject!');
    return;
  }
  if (!menuNamesArray || menuNamesArray.length === 0) {
    alert('Pilih minimal 1 item menu pada daftar JSON di atas!');
    return;
  }

  const dryRun = el('chkMenuDryRun').checked;
  const setActiveOnUpdate = el('chkMenuSetActive').checked;

  if (!dryRun) {
    const itemLabel =
      menuNamesArray.length === 1
        ? `1 Item: ${menuNamesArray[0]}`
        : `${menuNamesArray.length} Item Menu terpilih`;
    const ok = confirm(
      `Jalankan UPDATE MENU PRICE ke ESB (${currentProfile.toUpperCase()})?\n\nTarget Menu: ${itemLabel}\nChannel: ${selectedChannels.join(', ')}\nBranch Terpilih (${selectedTemplates.length}):\n- ${selectedTemplates.join('\n- ')}\n\nBackup harga SEBELUM update otomatis ditulis ke disk sebelum setiap Save.`
    );
    if (!ok) return;
  }

  const runAction = async () => {
    try {
      await callApi('/api/menu-price/start', 'POST', {
        selectedChannels,
        selectedTemplates,
        selectedMenuNames: menuNamesArray,
        setActiveOnUpdate,
        dryRun
      });
      await refreshState();
    } catch (err) {
      alert(err.message);
      await refreshState();
    }
  };

  if (triggerBtn) {
    await withButtonLoading(triggerBtn, 'Memulai...', runAction);
  } else {
    await runAction();
  }
}

function renderSavedMenuRuns(runs = []) {
  const box = el('menuRunsList');
  if (!runs || runs.length === 0) {
    box.innerHTML = '<div class="empty-runs">Belum ada riwayat Update Menu Price.</div>';
    return;
  }

  box.innerHTML = runs
    .map((r) => {
      const timeStr = new Date(r.createdAt).toLocaleString('id-ID');
      const modeTag = r.dryRun
        ? '<span class="badge badge-warn">DRY RUN</span>'
        : r.stoppedByUser
        ? '<span class="badge badge-warn">STOPPED</span>'
        : '<span class="badge badge-ok">SAVED</span>';
      const channelsStr = (r.selectedChannels || []).join(', ') || '-';
      const tplList = r.selectedTemplates || [];
      const tplStr = tplList.length > 0 ? tplList.slice(0, 2).join(', ') + (tplList.length > 2 ? ` (+${tplList.length - 2})` : '') : '-';
      const failTotal = (r.failedMenus || 0) + (r.notFoundMenus || 0);
      return `
        <div class="run-card">
          <div class="run-info">
            <span class="run-title">
              ${modeTag} [${escHtml(String(r.profile || 'outlet').toUpperCase())}] ${escHtml(r.sourceFileName || r.runId)}
            </span>
            <span class="run-meta">
              Branch: <strong>${escHtml(tplStr)}</strong> (${escHtml(channelsStr)}) &bull;
              ${r.savedMenus || 0}/${r.totalMenus || 0} Menu (${r.totalTemplatesUpdated || 0} template)
              ${failTotal > 0 ? `&bull; <span class="text-danger">${failTotal} gagal/tidak ketemu</span>` : ''}
              &bull; ${timeStr}
            </span>
          </div>
          <div class="run-actions">
            <a class="btn btn-primary btn-sm" href="/api/menu-price/download/json?runId=${encodeURIComponent(r.runId)}">
              &#8681; Backup JSON
            </a>
            <a class="btn btn-secondary btn-sm" href="/api/menu-price/download/csv?runId=${encodeURIComponent(r.runId)}">
              &#8681; Audit CSV
            </a>
          </div>
        </div>
      `;
    })
    .join('');
}

function getSelectedMenuChannels() {
  return Array.from(document.querySelectorAll('.chk-menu-channel:checked')).map((c) => c.value);
}

function getVisibleMenuTemplates() {
  const activeChannels = new Set(getSelectedMenuChannels());
  const q = (el('menuBranchSearch')?.value || '').trim().toUpperCase();
  return ESB_MENU_TEMPLATES.filter((t) => {
    if (!activeChannels.has(t.channel)) return false;
    if (q && !t.name.toUpperCase().includes(q)) return false;
    return true;
  });
}

function updateSelectedBranchBadge() {
  const activeChannels = new Set(getSelectedMenuChannels());
  // Pastikan hanya menghitung template yg channel-nya masih aktif
  const validSelected = ESB_MENU_TEMPLATES.filter(
    (t) => activeChannels.has(t.channel) && selectedMenuTemplatesSet.has(t.name)
  );
  const badge = el('menuSelectedBranchCount');
  if (!badge) return;
  badge.textContent = `${validSelected.length} dipilih`;
  badge.className = validSelected.length > 0 ? 'badge badge-ok' : 'badge badge-warn';
}

function renderMenuTemplatePicker() {
  const container = el('menuTemplateList');
  if (!container) return;
  const visible = getVisibleMenuTemplates();

  if (visible.length === 0) {
    container.innerHTML =
      '<div class="empty-runs" style="grid-column:1/-1;">Pilih minimal 1 Channel di atas atau ubah kata kunci pencarian.</div>';
    updateSelectedBranchBadge();
    return;
  }

  container.innerHTML = visible
    .map((t) => {
      const checked = selectedMenuTemplatesSet.has(t.name);
      return `
        <label class="branch-item ${checked ? 'checked' : ''}">
          <input type="checkbox" class="chk-menu-template" value="${escHtml(t.name)}" ${checked ? 'checked' : ''} />
          <span>${escHtml(t.name)}</span>
        </label>
      `;
    })
    .join('');

  container.querySelectorAll('.chk-menu-template').forEach((chk) => {
    chk.addEventListener('change', () => {
      if (chk.checked) {
        selectedMenuTemplatesSet.add(chk.value);
      } else {
        selectedMenuTemplatesSet.delete(chk.value);
      }
      chk.closest('label.branch-item')?.classList.toggle('checked', chk.checked);
      updateSelectedBranchBadge();
    });
  });

  updateSelectedBranchBadge();
}

function getSelectedMenuTemplates() {
  const activeChannels = new Set(getSelectedMenuChannels());
  return ESB_MENU_TEMPLATES.filter(
    (t) => activeChannels.has(t.channel) && selectedMenuTemplatesSet.has(t.name)
  ).map((t) => t.name);
}

function downloadSampleMenuJson() {
  const sample = [
    {
      nama_menu: 'Markisa Ais',
      nama_menu_system: 'Markisa Ais',
      harga_offline: 19800,
      harga_grab: 34100,
      nett_diterima: 21142
    },
    {
      nama_menu: 'Es Soda Gembira',
      nama_menu_system: 'Soda Gembira',
      harga_offline: 19800,
      harga_grab: 34100,
      nett_diterima: 21142
    }
  ];
  const blob = new Blob([JSON.stringify(sample, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'contoh-update-menu-price.json';
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

// ==================== MODE 4: PURCHASE PAYMENT (PP) HELPERS ====================
const ID_MONTHS_SHORT_UI = [
  'JAN', 'FEB', 'MAR', 'APR', 'MEI', 'JUN',
  'JUL', 'AGU', 'SEP', 'OKT', 'NOV', 'DES'
];

function computePpBankRuleUi(taxType, entityCode) {
  if (taxType === 'NON_PPN') return '1 1 02 01 - BCACENTRAL';
  return entityCode === 'CIB' ? '1 1 02 04 - BCA CIB CENTRAL' : '1 1 02 02 - BCA AJB CENTRAL';
}

function buildPpAdditionalInfoUi(paymentDateYmd, taxType, entityCode, prepareBy) {
  let dateLabel = 'DD BULAN YYYY';
  if (paymentDateYmd && /^\d{4}-\d{2}-\d{2}$/.test(paymentDateYmd)) {
    const [y, m, d] = paymentDateYmd.split('-');
    const idx = Math.max(0, Math.min(11, Number(m) - 1));
    dateLabel = `${Number(d)} ${ID_MONTHS_SHORT_UI[idx]} ${y}`;
  }
  const taxLbl = taxType === 'PPN' ? 'PPN' : 'NON PPN';
  const entLbl = entityCode === 'CIB' ? 'CIB' : 'AJB';
  const prepLbl = String(prepareBy || 'PUTRI').trim().toUpperCase() || 'PUTRI';
  return `PR ${dateLabel} ( ${taxLbl} ${entLbl} ${prepLbl} )`;
}

function updatePpAutoRulesPreview(syncBank = true) {
  const payDate = el('ppPaymentDate')?.value || formatLocalYmd(new Date());
  const taxType = el('ppTaxType')?.value || 'NON_PPN';
  const entityCode = el('ppEntityCode')?.value || 'AJB';
  const prepareBy = el('ppPrepareBy')?.value || 'PUTRI';
  if (syncBank && el('ppBankAccount')) {
    el('ppBankAccount').value = computePpBankRuleUi(taxType, entityCode);
  }
  if (el('ppAdditionalInfo')) {
    el('ppAdditionalInfo').value = buildPpAdditionalInfoUi(payDate, taxType, entityCode, prepareBy);
  }
}

function initPpDefaults() {
  if (el('ppPaymentDate')) {
    el('ppPaymentDate').value = formatLocalYmd(new Date());
  }
  updatePpAutoRulesPreview(true);
}

function getPpSupplierStatusMeta(supplierKey) {
  const key = String(supplierKey || '').trim().toUpperCase();
  if (isPpRunningNow && activeRunningPpSupplier && activeRunningPpSupplier.toUpperCase() === key) {
    return {
      group: 'running',
      badgeClass: 'status-pill-warn',
      label: 'MEMPROSES...',
      msg: 'Sedang memproses di ESB Purchase Payment...',
      msgClass: ''
    };
  }
  const st = lastPpSupplierStatuses[key];
  if (!st) return null;
  if (st.status === 'SAVED') {
    return { group: 'ok', badgeClass: 'status-pill-ok', label: 'BERHASIL', msg: st.message, msgClass: 'is-ok' };
  }
  if (st.status === 'FILLED_REVIEW') {
    return { group: 'ok', badgeClass: 'status-pill-info', label: 'TERISI (REVIEW)', msg: st.message, msgClass: 'is-ok' };
  }
  if (st.status === 'DRY_RUN_OK') {
    return { group: 'ok', badgeClass: 'status-pill-info', label: 'SIMULASI OK', msg: st.message, msgClass: 'is-ok' };
  }
  if (st.status === 'SUBTOTAL_MISMATCH') {
    return { group: 'fail', badgeClass: 'status-pill-err', label: 'SUBTOTAL BEDA', msg: st.message, msgClass: 'is-err' };
  }
  if (st.status === 'SKIPPED') {
    return { group: 'skip', badgeClass: 'status-pill-warn', label: 'DILEWATI', msg: st.message, msgClass: '' };
  }
  return { group: 'fail', badgeClass: 'status-pill-err', label: 'GAGAL', msg: st.message, msgClass: 'is-err' };
}

function getFailedPpSupplierKeys() {
  if (!lastPpMatchedData || !lastPpMatchedData.supplierGroups) return [];
  return lastPpMatchedData.supplierGroups
    .filter((g) => {
      const meta = getPpSupplierStatusMeta(g.supplierKey);
      return meta && (meta.group === 'fail' || meta.group === 'skip');
    })
    .map((g) => g.supplierKey);
}

function updatePpRetryFailedButton() {
  const btn = el('btnRetryFailedPp');
  if (!btn) return;
  const failed = getFailedPpSupplierKeys();
  btn.textContent = `Inject Ulang Gagal (${failed.length})`;
  btn.disabled = isPpRunningNow || failed.length === 0;
}

function updatePpSelectedBadge() {
  const badge = el('ppSelectedSupCount');
  if (!badge || !lastPpMatchedData) return;
  const total = (lastPpMatchedData.supplierGroups || []).length;
  const count = selectedPpSupplierKeysSet.size;
  badge.textContent = `${count}/${total} supplier dipilih`;
  badge.className = count > 0 ? 'badge badge-ok' : 'badge badge-warn';
}

function renderPpSupplierListOnly() {
  const listEl = el('ppSupplierListEl');
  if (!listEl || !lastPpMatchedData) return;
  const q = (el('ppSupplierSearch')?.value || '').trim().toUpperCase();
  const filterMode = el('ppSupplierStatusFilter')?.value || 'ALL';

  const groups = (lastPpMatchedData.supplierGroups || []).filter((g) => {
    if (q && !g.supplierName.toUpperCase().includes(q) && !g.vendorNameJson.toUpperCase().includes(q)) {
      return false;
    }
    if (filterMode === 'READY' && g.readyPiNumbers.length === 0) return false;
    if (filterMode === 'MISMATCH' && g.subtotalMatch) return false;
    if (filterMode === 'NOT_READY' && g.noPiCount === 0 && g.notInDbCount === 0) return false;
    if (filterMode === 'OK' || filterMode === 'FAIL') {
      const meta = getPpSupplierStatusMeta(g.supplierKey);
      if (filterMode === 'OK' && (!meta || meta.group !== 'ok')) return false;
      if (filterMode === 'FAIL' && (!meta || (meta.group !== 'fail' && meta.group !== 'skip'))) return false;
    }
    return true;
  });

  if (groups.length === 0) {
    listEl.innerHTML = '<li style="justify-content:center;color:var(--muted);">Tidak ada supplier yang cocok dengan filter.</li>';
    updatePpSelectedBadge();
    return;
  }

  listEl.innerHTML = groups
    .map((g) => {
      const checked = selectedPpSupplierKeysSet.has(g.supplierKey);
      const meta = getPpSupplierStatusMeta(g.supplierKey);
      const isFailed = meta && (meta.group === 'fail' || meta.group === 'skip');
      const statusBadge = meta
        ? `<span class="status-pill ${meta.badgeClass}">${escHtml(meta.label)}</span>`
        : '';
      const subtotalBadge =
        g.readyCount === 0
          ? `<span class="status-pill status-pill-warn">BELUM ADA PI</span>`
          : g.subtotalMatch
          ? `<span class="status-pill status-pill-ok">SUBTOTAL COCOK</span>`
          : `<span class="status-pill status-pill-err">BEDA Rp ${Number(g.subtotalDiff).toLocaleString('id-ID')}</span>`;

      const piPreview =
        g.readyPiNumbers.length > 0
          ? g.readyPiNumbers.join(', ')
          : '(Belum ada nomor PI di DB)';

      const grMini = (g.items || [])
        .map((it) => {
          const stTag =
            it.matchStatus === 'READY_PI'
              ? `PI: ${it.piNumber}`
              : it.matchStatus === 'ALREADY_PP'
              ? `SUDAH PP (${it.ppNumber})`
              : it.matchStatus === 'NO_PI_YET'
              ? 'BELUM DI-PI'
              : 'GR TIDAK DI DB';
          return `<div>${escHtml(it.grNumber)} &rarr; <strong>${escHtml(stTag)}</strong> | Excel: Rp ${Number(it.excelAmount).toLocaleString('id-ID')} vs DB: Rp ${Number(it.dbPiTotal || it.dbGrTotal).toLocaleString('id-ID')}</div>`;
        })
        .join('');

      const msgHtml = meta && meta.msg
        ? `<span class="menu-item-status-msg ${meta.msgClass}">${escHtml(meta.msg)}</span>`
        : '';

      return `
        <li>
          <label class="menu-item-check">
            <input type="checkbox" class="chk-pp-sup" value="${escHtml(g.supplierKey)}" ${checked ? 'checked' : ''} />
            <span class="menu-item-info">
              <span class="menu-item-title-row">
                <strong>${escHtml(g.supplierName)}</strong>
                ${subtotalBadge}
                ${statusBadge}
              </span>
              <span class="menu-item-prices">
                GR Siap: <strong>${g.readyCount}/${g.totalGrCount}</strong> &bull;
                Excel: <strong>Rp ${Number(g.excelSubtotal).toLocaleString('id-ID')}</strong> vs
                DB PI: <strong>Rp ${Number(g.dbPiSubtotal).toLocaleString('id-ID')}</strong>
              </span>
              <span class="menu-item-prices">Ref PI: ${escHtml(piPreview)}</span>
              ${msgHtml}
              <details class="pp-sup-details">
                <summary>Lihat ${g.totalGrCount} detail GR</summary>
                <div class="pp-gr-mini-list">${grMini}</div>
              </details>
            </span>
          </label>
          <button type="button" class="btn ${isFailed ? 'btn-warn' : 'btn-secondary'} btn-inject-one btn-pp-one" data-sup-key="${escHtml(g.supplierKey)}" ${isPpRunningNow ? 'disabled' : ''}>
            ${isFailed ? 'Inject Ulang' : 'Inject 1 Supplier'}
          </button>
        </li>
      `;
    })
    .join('');

  listEl.querySelectorAll('.chk-pp-sup').forEach((chk) => {
    chk.addEventListener('change', () => {
      if (chk.checked) selectedPpSupplierKeysSet.add(chk.value);
      else selectedPpSupplierKeysSet.delete(chk.value);
      updatePpSelectedBadge();
    });
  });

  listEl.querySelectorAll('.btn-pp-one').forEach((btn) => {
    btn.addEventListener('click', () => {
      const k = btn.getAttribute('data-sup-key');
      if (k) triggerPpInjection([k], btn);
    });
  });

  updatePpSelectedBadge();
  updatePpRetryFailedButton();
}

function renderPpMatchedView(matched, fileName) {
  const sig = matched
    ? `${fileName}|${matched.stats?.totalRows}|${matched.stats?.totalSuppliers}|${matched.stats?.readyCount}`
    : 'EMPTY';
  if (sig === lastPpDataSignature) return;
  lastPpDataSignature = sig;
  lastPpMatchedData = matched || null;
  selectedPpSupplierKeysSet.clear();

  const box = el('ppSupplierBox');
  if (!box) return;
  if (!matched || !matched.supplierGroups || matched.supplierGroups.length === 0) {
    box.innerHTML =
      '<div class="empty-runs">Belum ada file diupload. Upload JSON/Excel untuk mencocokkan GR &rarr; PI dari DB_AJB_DASHBOARD dan mengelompokkan per Supplier.</div>';
    return;
  }

  // Default: centang semua supplier yang punya PI siap bayar
  matched.supplierGroups.forEach((g) => {
    if (g.readyPiNumbers.length > 0) selectedPpSupplierKeysSet.add(g.supplierKey);
  });

  box.innerHTML = `
    <div class="menu-preview-header">
      <span>File: ${escHtml(fileName || '-')} (${matched.stats.totalRows} GR)</span>
      <span id="ppSelectedSupCount" class="badge badge-ok">${selectedPpSupplierKeysSet.size}/${matched.stats.totalSuppliers} supplier dipilih</span>
    </div>
    <div class="menu-preview-toolbar">
      <input type="text" id="ppSupplierSearch" placeholder="Cari nama supplier..." />
      <select id="ppSupplierStatusFilter">
        <option value="ALL">Semua Supplier</option>
        <option value="READY">Siap PI</option>
        <option value="MISMATCH">Subtotal Beda</option>
        <option value="NOT_READY">Ada GR Belum PI / Not in DB</option>
        <option value="OK">Berhasil / Simulasi OK</option>
        <option value="FAIL">Gagal / Dilewati</option>
      </select>
      <button type="button" id="btnPpSelectAllSup" class="btn btn-outline btn-sm">Pilih Siap PI</button>
      <button type="button" id="btnPpClearSup" class="btn btn-outline btn-sm">Reset</button>
    </div>
    <ul id="ppSupplierListEl" class="menu-preview-list"></ul>
  `;

  el('ppSupplierSearch').addEventListener('input', renderPpSupplierListOnly);
  el('ppSupplierStatusFilter').addEventListener('change', renderPpSupplierListOnly);
  el('btnPpSelectAllSup').addEventListener('click', () => {
    (lastPpMatchedData?.supplierGroups || []).forEach((g) => {
      if (g.readyPiNumbers.length > 0) selectedPpSupplierKeysSet.add(g.supplierKey);
    });
    renderPpSupplierListOnly();
  });
  el('btnPpClearSup').addEventListener('click', () => {
    selectedPpSupplierKeysSet.clear();
    renderPpSupplierListOnly();
  });

  renderPpSupplierListOnly();
}

function renderSavedPpRuns(runs = []) {
  const box = el('ppRunsList');
  if (!box) return;
  if (!runs || runs.length === 0) {
    box.innerHTML = '<div class="empty-runs">Belum ada riwayat inject Purchase Payment.</div>';
    return;
  }

  box.innerHTML = runs
    .map((r) => {
      const timeStr = new Date(r.createdAt).toLocaleString('id-ID');
      const modeTag = r.dryRun
        ? '<span class="badge badge-warn">DRY RUN</span>'
        : r.stopBeforeSave
        ? '<span class="badge badge-neutral">REVIEW</span>'
        : r.stoppedByUser
        ? '<span class="badge badge-warn">STOPPED</span>'
        : '<span class="badge badge-ok">SAVED</span>';
      return `
        <div class="run-card">
          <div class="run-info">
            <span class="run-title">
              ${modeTag} [${escHtml(String(r.profile || 'central').toUpperCase())}] ${escHtml(r.sourceFileName || r.runId)}
            </span>
            <span class="run-meta">
              Tgl: <strong>${escHtml(r.paymentDateYmd || '-')}</strong> &bull;
              Bank: <strong>${escHtml(r.bankAccount || '-')}</strong> &bull;
              ${r.savedSuppliers || 0}/${r.totalSuppliers || 0} Supplier
              ${r.failedSuppliers > 0 ? `&bull; <span class="text-danger">${r.failedSuppliers} gagal</span>` : ''}
              &bull; ${timeStr}
            </span>
          </div>
          <div class="run-actions">
            <a class="btn btn-primary btn-sm" href="/api/pp/download/json?runId=${encodeURIComponent(r.runId)}">
              &#8681; Log JSON
            </a>
            <a class="btn btn-secondary btn-sm" href="/api/pp/download/csv?runId=${encodeURIComponent(r.runId)}">
              &#8681; Audit CSV
            </a>
          </div>
        </div>
      `;
    })
    .join('');
}

async function triggerPpInjection(supplierKeysArray, triggerBtn) {
  const paymentDateYmd = el('ppPaymentDate')?.value || '';
  if (!paymentDateYmd) {
    alert('Pilih Tanggal Payment terlebih dahulu!');
    return;
  }
  if (!supplierKeysArray || supplierKeysArray.length === 0) {
    alert('Pilih minimal 1 supplier pada daftar di atas!');
    return;
  }

  const dryRun = el('chkPpDryRun').checked;
  const stopBeforeSave = el('chkPpStopBeforeSave').checked;
  const abortOnSubtotalMismatch = el('chkPpAbortSubtotal').checked;
  const overrideTaxType = el('ppTaxType').value;
  const overrideEntityCode = el('ppEntityCode').value;
  const overridePrepareBy = el('ppPrepareBy').value.trim();
  const overrideBankAccount = el('ppBankAccount').value;
  const overrideAdditionalInfo = el('ppAdditionalInfo').value.trim();

  if (!dryRun) {
    const ok = confirm(
      `Jalankan INJECT PURCHASE PAYMENT ke ESB (${currentProfile.toUpperCase()})?\n\nJumlah Supplier: ${supplierKeysArray.length}\nTanggal Payment: ${paymentDateYmd}\nBank Account: ${overrideBankAccount}\nAdditional Info: ${overrideAdditionalInfo}\nMode: ${stopBeforeSave ? 'Isi Form & Berhenti Sebelum Save (Review Manual)' : 'Auto-Save ke ESB'}`
    );
    if (!ok) return;
  }

  const runAction = async () => {
    try {
      await callApi('/api/pp/start', 'POST', {
        selectedSupplierKeys: supplierKeysArray,
        paymentDateYmd,
        overrideTaxType,
        overrideEntityCode,
        overridePrepareBy,
        overrideBankAccount,
        overrideAdditionalInfo,
        dryRun,
        stopBeforeSave,
        abortOnSubtotalMismatch
      });
      await refreshState();
    } catch (err) {
      alert(err.message);
      await refreshState();
    }
  };

  if (triggerBtn) {
    await withButtonLoading(triggerBtn, 'Memulai...', runAction);
  } else {
    await runAction();
  }
}

function renderState(data) {
  const {
    browser,
    endpoint,
    latestLocalExcel,
    runtime,
    soRuntime,
    soSavedRuns,
    menuRuntime,
    menuSavedRuns,
    ppRuntime,
    ppSavedRuns
  } = data;

  // Shared Browser CDP Status (menyesuaikan mode aktif)
  const cdpBadge = el('cdpBadge');
  if (browser.connected) {
    const tab = browser.activeTab;
    const isModeReady =
      currentMode === 'so'
        ? tab?.soSessionReady
        : currentMode === 'menu'
        ? tab?.menuSessionReady
        : currentMode === 'pp'
        ? tab?.ppSessionReady
        : tab?.sessionReady;
    const modeReason =
      currentMode === 'so'
        ? tab?.soReason
        : currentMode === 'menu'
        ? tab?.menuReason
        : currentMode === 'pp'
        ? tab?.ppReason
        : tab?.reason;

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

  // ==================== RENDER MODE 3: UPDATE MENU PRICE ====================
  if (menuRuntime) {
    const runningChanged = isMenuRunningNow !== Boolean(menuRuntime.isRunning);
    isMenuRunningNow = Boolean(menuRuntime.isRunning);
    activeRunningMenuName = menuRuntime.currentMenuName || '';
    lastMenuItemStatuses = menuRuntime.itemStatuses || {};

    renderMenuUploadPreview(menuRuntime.uploadedSummary);

    const statusSig = `${isMenuRunningNow}|${activeRunningMenuName}|${JSON.stringify(lastMenuItemStatuses)}`;
    if (runningChanged || statusSig !== lastMenuStatusSignature) {
      lastMenuStatusSignature = statusSig;
      renderMenuItemsListOnly();
    }
    updateRetryFailedButton();

    const mPct = Number(menuRuntime.percent || 0);
    el('menuMessage').textContent = menuRuntime.message || 'Siap';
    el('menuPercent').textContent = `${mPct}%`;
    el('menuProgressBarFill').style.width = `${mPct}%`;
    el('menuProgressBarFill').classList.toggle('running', Boolean(menuRuntime.isRunning));

    el('menuStatTotal').textContent = menuRuntime.totalMenus ?? 0;
    el('menuStatProcessed').textContent = menuRuntime.processedMenus ?? 0;
    el('menuStatCurrent').textContent = menuRuntime.currentMenuName || '-';
    el('menuStatFailed').textContent = menuRuntime.failedCount ?? 0;

    const mStartBtn = el('btnStartMenuPrice');
    if (menuRuntime.isRunning) {
      mStartBtn.disabled = true;
      mStartBtn.innerHTML = `<span class="spinner"></span><span>Memproses (${menuRuntime.processedMenus}/${menuRuntime.totalMenus || '?'})...</span>`;
    } else if (activeActionCount === 0) {
      mStartBtn.disabled = false;
      mStartBtn.textContent = 'Mulai Update Menu Price';
    }
    el('btnStopMenuPrice').disabled = !menuRuntime.isRunning;

    const mBadge = el('menuStageBadge');
    mBadge.textContent = menuRuntime.isRunning
      ? menuRuntime.stage
      : menuRuntime.stage === 'error'
      ? 'Error'
      : 'Idle';
    mBadge.className = menuRuntime.isRunning
      ? 'badge badge-warn'
      : menuRuntime.stage === 'error'
      ? 'badge badge-err'
      : 'badge badge-neutral';
  }

  renderSavedMenuRuns(menuSavedRuns || []);

  // ==================== RENDER MODE 4: PURCHASE PAYMENT (PP) ====================
  if (ppRuntime) {
    const ppRunChanged = isPpRunningNow !== Boolean(ppRuntime.isRunning);
    isPpRunningNow = Boolean(ppRuntime.isRunning);
    activeRunningPpSupplier = ppRuntime.currentSupplierName || '';
    lastPpSupplierStatuses = ppRuntime.supplierStatuses || {};

    renderPpMatchedView(ppRuntime.matchedData, ppRuntime.sourceFileName);

    const ppStatSig = `${isPpRunningNow}|${activeRunningPpSupplier}|${JSON.stringify(lastPpSupplierStatuses)}`;
    if (ppRunChanged || ppStatSig !== lastPpStatusSignature) {
      lastPpStatusSignature = ppStatSig;
      renderPpSupplierListOnly();
    }
    updatePpRetryFailedButton();

    const pPct = Number(ppRuntime.percent || 0);
    el('ppMessage').textContent = ppRuntime.message || 'Siap';
    el('ppPercent').textContent = `${pPct}%`;
    el('ppProgressBarFill').style.width = `${pPct}%`;
    el('ppProgressBarFill').classList.toggle('running', Boolean(ppRuntime.isRunning));

    const st = (ppRuntime.matchedData && ppRuntime.matchedData.stats) || {};
    el('ppStatTotalSup').textContent = st.totalSuppliers ?? 0;
    el('ppStatReadyGr').textContent = st.readyCount ?? 0;
    el('ppStatNotReady').textContent = (st.noPiCount || 0) + (st.notInDbCount || 0);
    el('ppStatFailed').textContent = ppRuntime.failedCount ?? 0;

    const ppStartBtn = el('btnStartPp');
    if (ppRuntime.isRunning) {
      ppStartBtn.disabled = true;
      ppStartBtn.innerHTML = `<span class="spinner"></span><span>Memproses (${ppRuntime.processedSuppliers}/${ppRuntime.totalSuppliers || '?'})...</span>`;
    } else if (activeActionCount === 0) {
      ppStartBtn.disabled = false;
      ppStartBtn.textContent = 'Inject Semua Supplier Terpilih';
    }
    el('btnStopPp').disabled = !ppRuntime.isRunning;

    const ppBadge = el('ppStageBadge');
    ppBadge.textContent = ppRuntime.isRunning
      ? ppRuntime.stage
      : ppRuntime.stage === 'error'
      ? 'Error'
      : 'Idle';
    ppBadge.className = ppRuntime.isRunning
      ? 'badge badge-warn'
      : ppRuntime.stage === 'error'
      ? 'badge badge-err'
      : 'badge badge-neutral';
  }

  renderSavedPpRuns(ppSavedRuns || []);

  el('topLoadingBar').classList.toggle(
    'hidden',
    activeActionCount === 0 &&
      !runtime.isRunning &&
      !(soRuntime && soRuntime.isRunning) &&
      !(menuRuntime && menuRuntime.isRunning) &&
      !(ppRuntime && ppRuntime.isRunning)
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
  el('tabModeMenu').addEventListener('click', () => {
    switchMode('menu');
    refreshState();
  });
  el('tabModePp').addEventListener('click', () => {
    switchMode('pp');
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

  el('btnGotoMenu').addEventListener('click', (e) =>
    withButtonLoading(e.currentTarget, 'Membuka Page Menu...', async () => {
      try {
        switchMode('menu');
        await callApi('/api/menu-price/goto-page', 'POST');
        await refreshState();
      } catch (err) {
        alert(err.message);
      }
    })
  );

  el('btnGotoPp').addEventListener('click', (e) =>
    withButtonLoading(e.currentTarget, 'Membuka Page PP...', async () => {
      try {
        switchMode('pp');
        await callApi('/api/pp/goto-page', 'POST');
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

  // Mode 3: Update Menu Price Buttons
  el('btnDownloadSampleMenuJson').addEventListener('click', downloadSampleMenuJson);

  document.querySelectorAll('.chk-menu-channel').forEach((chk) => {
    chk.addEventListener('change', renderMenuTemplatePicker);
  });
  el('menuBranchSearch').addEventListener('input', renderMenuTemplatePicker);
  el('btnSelectAllVisibleBranches').addEventListener('click', () => {
    getVisibleMenuTemplates().forEach((t) => selectedMenuTemplatesSet.add(t.name));
    renderMenuTemplatePicker();
  });
  el('btnClearBranches').addEventListener('click', () => {
    selectedMenuTemplatesSet.clear();
    renderMenuTemplatePicker();
  });

  el('menuJsonFile').addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    setTopLoading(true);
    try {
      const text = await file.text();
      const res = await callApi('/api/menu-price/upload', 'POST', {
        fileName: file.name,
        jsonContent: text
      });
      lastMenuPreviewSignature = '';
      renderMenuUploadPreview(res.summary);
      await refreshState();
    } catch (err) {
      alert(`Gagal upload JSON: ${err.message}`);
      e.target.value = '';
    } finally {
      setTopLoading(false);
    }
  });

  el('btnStartMenuPrice').addEventListener('click', (e) => {
    const selectedItems = Array.from(selectedMenuNamesSet);
    triggerMenuPriceInjection(selectedItems, e.currentTarget);
  });

  el('btnRetryFailedMenu').addEventListener('click', (e) => {
    const failedItems = getFailedMenuNames();
    if (failedItems.length === 0) {
      alert('Tidak ada item gagal / tidak ketemu untuk di-inject ulang.');
      return;
    }
    triggerMenuPriceInjection(failedItems, e.currentTarget);
  });

  el('btnStopMenuPrice').addEventListener('click', (e) =>
    withButtonLoading(e.currentTarget, 'Menghentikan...', async () => {
      await callApi('/api/menu-price/stop', 'POST').catch(() => {});
      await refreshState();
    })
  );

  // Mode 4: Purchase Payment (PP) Buttons
  ['ppPaymentDate', 'ppTaxType', 'ppEntityCode', 'ppPrepareBy'].forEach((id) => {
    el(id).addEventListener('change', () => {
      updatePpAutoRulesPreview(true);
    });
  });
  el('ppPrepareBy').addEventListener('input', () => updatePpAutoRulesPreview(false));

  el('ppUploadFile').addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    setTopLoading(true);
    try {
      const isExcel = /\.xlsx?$/i.test(file.name);
      const payload = {
        fileName: file.name,
        paymentDateYmd: el('ppPaymentDate').value || formatLocalYmd(new Date())
      };
      if (isExcel) {
        const buf = await file.arrayBuffer();
        let bin = '';
        const bytes = new Uint8Array(buf);
        for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
        payload.excelBase64 = btoa(bin);
      } else {
        payload.jsonContent = await file.text();
      }

      const res = await callApi('/api/pp/upload-and-match', 'POST', payload);
      if (res.matched && res.matched.config) {
        const cfg = res.matched.config;
        el('ppTaxType').value = cfg.taxType || 'NON_PPN';
        el('ppEntityCode').value = cfg.entityCode || 'AJB';
        el('ppPrepareBy').value = cfg.prepareBy || 'PUTRI';
        el('ppBankAccount').value = cfg.bankAccount || 'BCA CENTRAL';
        el('ppAdditionalInfo').value = cfg.additionalInfo || '';
      }
      lastPpDataSignature = '';
      renderPpMatchedView(res.matched, file.name);
      await refreshState();
    } catch (err) {
      alert(`Gagal upload & analisa Purchase Payment: ${err.message}`);
      e.target.value = '';
    } finally {
      setTopLoading(false);
    }
  });

  el('btnStartPp').addEventListener('click', (e) => {
    const keys = Array.from(selectedPpSupplierKeysSet);
    triggerPpInjection(keys, e.currentTarget);
  });

  el('btnRetryFailedPp').addEventListener('click', (e) => {
    const failedKeys = getFailedPpSupplierKeys();
    if (failedKeys.length === 0) {
      alert('Tidak ada supplier gagal / beda subtotal untuk di-inject ulang.');
      return;
    }
    triggerPpInjection(failedKeys, e.currentTarget);
  });

  el('btnStopPp').addEventListener('click', (e) =>
    withButtonLoading(e.currentTarget, 'Menghentikan...', async () => {
      await callApi('/api/pp/stop', 'POST').catch(() => {});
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
initPpDefaults();
renderMenuTemplatePicker();
bindActions();
refreshState();
loadAuthStatus();
setInterval(refreshState, 2000);
