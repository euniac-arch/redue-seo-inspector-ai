/**
 * /patch/result — standalone patch UI (no auditId required)
 */
(function initPatchResultPage() {
  if (document.body?.dataset?.page !== 'patch-result') return;

  const PENDING_KEY = 'redue_pending_patch';
  const IDB_NAME = 'redue-patch-pending';
  const IDB_STORE = 'jobs';

  function $(sel) {
    return document.querySelector(sel);
  }

  function showToast(msg) {
    if (typeof window.showToast === 'function') {
      window.showToast(msg);
      return;
    }
    const el = $('#toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => el.classList.add('hidden'), 3200);
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function getQuery(name) {
    return new URLSearchParams(window.location.search).get(name);
  }

  function openIdb() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) db.createObjectStore(IDB_STORE);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function loadPendingFiles() {
    try {
      const db = await openIdb();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(IDB_STORE, 'readonly');
        const req = tx.objectStore(IDB_STORE).get('current');
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => reject(req.error);
      });
    } catch {
      return null;
    }
  }

  async function clearPendingFiles() {
    try {
      const db = await openIdb();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).delete('current');
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch {
      /* ignore */
    }
  }

  function setStageBadge(step) {
    const map = {
      backup: 'backup',
      scan: 'scan',
      ai: 'inject',
      inject: 'inject',
      export: 'export',
      complete: 'export',
    };
    const active = map[step] || step;
    document.querySelectorAll('.patch-stage-badge').forEach((el) => {
      const stage = el.getAttribute('data-stage');
      el.classList.toggle('is-active', stage === active);
      el.classList.toggle('is-done', ['backup', 'scan', 'inject', 'export'].indexOf(stage) < ['backup', 'scan', 'inject', 'export'].indexOf(active));
    });
  }

  function syncSummaryChips() {
    const backup = $('#patch-backup-status');
    const scan = $('#patch-scan-summary');
    const backupVal = $('#patch-backup-status')?.textContent;
    const scanned = $('#patch-scanned-count')?.textContent || '—';
    const patched = $('#patch-patched-count')?.textContent || '—';
    const issues = $('#patch-issue-count')?.textContent || '—';
    if (backup && backupVal) {
      /* chip is also #patch-backup-status in stats — keep text */
    }
    if (scan) scan.textContent = `스캔 ${scanned} · 이슈 ${issues} · 주입 ${patched}`;
  }

  // Observe progress console for stage badges (local + remote)
  function observeConsole(sel) {
    const consoleEl = $(sel);
    if (!consoleEl) return;
    const mo = new MutationObserver(() => {
      const text = consoleEl.textContent || '';
      if (/\[1\/4\]|백업|Backing up|remote_backup|Backup/.test(text)) setStageBadge('backup');
      if (/\[2\/4\]|스캔|스마트|list|대상/.test(text)) setStageBadge('scan');
      if (/\[3\/4\]|주입|Haiku|스키마|Applying|inject/.test(text)) setStageBadge('inject');
      if (/\[4\/4\]|Diff|ZIP|완료|Verifying|Done/.test(text)) setStageBadge('export');
      syncSummaryChips();
    });
    mo.observe(consoleEl, { childList: true, subtree: true, characterData: true });
  }
  observeConsole('#local-patch-console');
  observeConsole('#remote-patch-console');

  // Theme toggle (sync all keys; skip if app.js already bound)
  const themeBtn = $('#theme-toggle');
  if (themeBtn && themeBtn.dataset.bound !== '1') {
    themeBtn.dataset.bound = '1';
    themeBtn.addEventListener('click', () => {
      const root = document.documentElement;
      const nextDark = !root.classList.contains('dark');
      root.classList.toggle('dark', nextDark);
      root.classList.toggle('dark-mode', nextDark);
      root.classList.toggle('light-mode', !nextDark);
      const next = nextDark ? 'dark' : 'light';
      localStorage.setItem('theme', next);
      localStorage.setItem('redue_theme', next);
      localStorage.setItem('rd-theme', next);
    });
  }

  async function restorePendingAndMaybeStart() {
    const mode = getQuery('mode') || 'local';
    const autostart = getQuery('autostart') === '1';
    const isRemote = mode === 'ftp' || mode === 'remote' || mode === 'sftp';

    if (window.ReduePatch?.setWorkMode) {
      window.ReduePatch.setWorkMode(isRemote ? 'remote' : 'local');
    }

    // FTP credentials from sessionStorage
    try {
      const raw = sessionStorage.getItem(PENDING_KEY);
      if (raw) {
        const pending = JSON.parse(raw);
        sessionStorage.removeItem(PENDING_KEY);
        if ((pending.mode === 'remote' || pending.mode === 'ftp') && pending.remote) {
          const r = pending.remote;
          if (r.protocol) {
            const radio = document.querySelector(`input[name="remote-protocol"][value="${r.protocol}"]`);
            if (radio) radio.checked = true;
            const port = $('#remote-port');
            if (port && !r.port) port.value = r.protocol === 'ftp' ? '21' : '22';
          }
          if (r.host) $('#remote-host').value = r.host;
          if (r.port) $('#remote-port').value = r.port;
          if (r.username) $('#remote-username').value = r.username;
          if (r.password) $('#remote-password').value = r.password;
          if (r.targetDirectory) $('#remote-target-dir').value = r.targetDirectory;
          if (r.cmsType) $('#remote-cms-type').value = r.cmsType;
          if (autostart) {
            setTimeout(() => $('#remote-patch-form')?.requestSubmit(), 400);
          }
        }
        if (pending.cmsType && $('#patch-cms-type')) {
          $('#patch-cms-type').value = pending.cmsType;
        }
      }
    } catch {
      /* ignore */
    }

    // Local files from IndexedDB
    if (!isRemote) {
      const job = await loadPendingFiles();
      if (job?.files?.length) {
        if (job.cmsType && $('#patch-cms-type')) $('#patch-cms-type').value = job.cmsType;
        const files = job.files.map(
          (f) => new File([f.buffer], f.name, { type: f.type || 'application/octet-stream' })
        );
        // Attach relative paths for folder mode
        files.forEach((file, i) => {
          try {
            Object.defineProperty(file, 'webkitRelativePath', {
              value: job.files[i].path || job.files[i].name,
            });
          } catch {
            /* ignore */
          }
        });

        if (job.fileMode === 'folder' || files.length > 1) {
          window.ReduePatch?.setPatchMode?.('folder');
          window.ReduePatch?.setFolderFiles?.(files);
        } else {
          window.ReduePatch?.setPatchMode?.('file');
          const input = $('#patch-file');
          if (input) {
            const dt = new DataTransfer();
            dt.items.add(files[0]);
            input.files = dt.files;
            input.dispatchEvent(new Event('change', { bubbles: true }));
          }
        }
        await clearPendingFiles();
        if (autostart) {
          setTimeout(() => $('#patch-form')?.requestSubmit(), 500);
        }
      }
    }
  }

  function boot() {
    if (!window.ReduePatch) {
      showToast('패치 모듈을 불러오지 못했습니다.');
      return;
    }

    window.ReduePatch.bindUI({
      showToast,
      escapeHtml,
      getCurrentAuditUrl: () => '',
      standalone: true,
    });
    window.ReduePatch.init(null, {
      showToast,
      escapeHtml,
      audit: null,
      standalone: true,
    });

    restorePendingAndMaybeStart();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
