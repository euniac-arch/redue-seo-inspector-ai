/**
 * REDUE SEO Inspector AI — Patch & Git Diff Module
 * 단일 파일 / 프로젝트 폴더 선택 모드 지원
 */

(function initReduePatchModule(global) {
  const API_BASE = '/api/v1';

  const SEO_RELATED_PATTERNS = null; // deprecated — content-based auto-detect on server

  const ALLOWED_EXT = /\.(php|html|htm|tpl|tsx|jsx|js|ts|blade\.php|zip)$/i;
  const SKIP_DIR_RE =
    /(^|\/)(node_modules|vendor|bower_components|lib|assets|images|img|image|fonts|css|scss|sass|less|js|static|dist|build|coverage|\.next|out|cache|tmp|temp|__pycache__|\.git|backup|backups|kcp|inicis)(\/|$)/i;
  const SKIP_TOKEN_RE = /(^|[/\\._-])(bak|old|copy|backup)([/\\._-]|$)/i;
  const MAX_LAYOUT_DEPTH = 3;

  let currentAuditId = null;
  /** @type {object|null} 1단계 진단 리포트 (auditResult) */
  let currentAuditResult = null;
  let patchMode = 'file';
  let workMode = 'local';
  let uiBound = false;
  let helpers = {};
  /** @type {File[]} */
  let selectedFolderFiles = [];
  /** @type {File[]} */
  let patchTargetFolderFiles = [];
  /** File System Access API handles */
  let fsAccessSupported = false;
  /** @type {FileSystemFileHandle|null} */
  let fsFileHandle = null;
  /** @type {FileSystemDirectoryHandle|null} */
  let fsDirHandle = null;
  /** @type {Map<string, FileSystemFileHandle>} relativePath -> handle */
  let fsFileHandleMap = new Map();
  /** FS picker로 files 할당 직후 native change가 핸들을 지우지 않도록 보호 */
  let preserveFsHandlesOnChange = false;
  /** @type {{ applied: string[], backups: string[], mode: string }|null} */
  let lastLocalWriteSummary = null;
  let remoteConnected = false;
  let lastRemoteResult = null;
  let remoteBackupCount = 0;
  let remoteTargetCount = 0;
  let remoteProgressTotal = 0;
  let remoteProgressCurrent = 0;
  /** @type {{ name: string, path: string, status: string }[]} */
  let remoteTargetFiles = [];
  /** @type {string} */
  let localSourceContent = '';
  /** @type {string} */
  let localSourcePath = '';
  /** @type {string} */
  let localLiveDiffText = '';
  /** @type {string} */
  let remoteResultDiffText = '';
  /** @type {string[]} */
  let remoteConsoleLines = ['$ waiting for remote patch job...'];

  const LOCAL_STATUS_LABELS = {
    idle: '패치 대기',
    pending: '패치 대기',
    analyzing: 'AI 진단 중',
    verified: '구조 검증 완료',
    success: '패치 성공',
    error: '패치 실패',
  };

  const FILE_STATUS_LABELS = {
    pending: '대기중',
    running: '진행중',
    done: '패치완료',
    error: '실패',
    skipped: '건너뜀',
  };

  function $(selector) {
    return document.querySelector(selector);
  }

  function pathDepth(name) {
    const rel = String(name || '').replace(/\\/g, '/').replace(/^\/+/, '');
    if (!rel || !rel.includes('/')) return 0;
    return rel.split('/').length - 1;
  }

  function isSkippedPath(path) {
    const rel = String(path || '').replace(/\\/g, '/');
    return SKIP_DIR_RE.test(rel) || SKIP_TOKEN_RE.test(rel);
  }

  function isSeoRelatedFile(name) {
    const rel = String(name || '').replace(/\\/g, '/');
    const base = rel.split('/').pop() || '';
    if (!ALLOWED_EXT.test(base)) return false;
    if (isSkippedPath(rel)) return false;
    if (pathDepth(rel) >= MAX_LAYOUT_DEPTH) return false;
    // 클라이언트는 경로/확장자만 1차 선별 — 서버가 콘텐츠로 최종 자동 감지
    return /\.(php|html|htm|tpl|tsx|jsx)$/i.test(base) || /\.blade\.php$/i.test(base);
  }

  function filterSeoFiles(fileList) {
    return Array.from(fileList).filter((file) => {
      const path = file.webkitRelativePath || file.name;
      if (isSkippedPath(path)) return false;
      return isSeoRelatedFile(path);
    });
  }

  function formatFileSize(bytes) {
    if (bytes < 1024) return `${bytes} B`;
    return `${(bytes / 1024).toFixed(1)} KB`;
  }

  function escapeHtml(str) {
    if (helpers.escapeHtml) return helpers.escapeHtml(str);
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function showToast(message) {
    if (typeof helpers.showToast === 'function') {
      helpers.showToast(message);
    }
  }

  function formatDiffHtml(diff) {
    if (!diff) return '';
    return diff
      .split('\n')
      .map((line) => {
        let cls = 'diff-line';
        if (line.startsWith('+++') || line.startsWith('---')) cls += ' diff-file';
        else if (line.startsWith('@@')) cls += ' diff-hunk';
        else if (line.startsWith('+')) cls += ' diff-add';
        else if (line.startsWith('-')) cls += ' diff-del';
        return `<div class="${cls}">${escapeHtml(line || ' ')}</div>`;
      })
      .join('');
  }

  function setLocalPatchStatus(status) {
    const badge = $('#localPatchStatusBadge');
    if (!badge) return;
    const key = LOCAL_STATUS_LABELS[status] ? status : 'idle';
    badge.dataset.status = key;
    badge.textContent = LOCAL_STATUS_LABELS[key];
  }

  function setRemoteFtpStatus(status, label) {
    const badge = $('#remoteFtpStatusBadge');
    if (!badge) return;
    badge.dataset.status = status || 'idle';
    badge.textContent = label || status || '대기';
  }

  function setLocalTargetPath(path) {
    localSourcePath = path || '';
    const el = $('#localPatchTargetPath');
    if (el) el.textContent = localSourcePath || '파일이 선택되지 않았습니다';
  }

  function renderLocalDiffViewer(diffText, { emptyMessage, headerLabel } = {}) {
    const viewer = $('#localPatchDiffViewer');
    if (!viewer) return;
    localLiveDiffText = diffText || '';

    const headerSpan = document.querySelector(
      '#localPatchResultContainer .patch-diff-header > span'
    );
    if (headerSpan && headerLabel) {
      headerSpan.textContent = headerLabel;
    }

    if (!diffText) {
      viewer.innerHTML = `<div class="patch-result-empty">${escapeHtml(
        emptyMessage ||
          '파일을 선택한 뒤 Patch 생성을 누르면 AI가 SEO/GEO/Schema를 자동 진단·주입하고 Diff가 여기에 표시됩니다.'
      )}</div>`;
      return;
    }
    const preview = diffText.length > 8000 ? `${diffText.slice(0, 8000)}\n... (이하 생략)` : diffText;
    viewer.innerHTML = formatDiffHtml(preview);
  }

  function renderRemoteDiffViewer(diffText, { emptyMessage } = {}) {
    const viewer = $('#remoteFtpDiffViewer');
    if (!viewer) return;
    remoteResultDiffText = diffText || '';
    if (!diffText) {
      viewer.innerHTML = `<div class="patch-result-empty">${escapeHtml(
        emptyMessage || '원격 패치를 실행하면 수정 전/후 Unified Diff가 여기에 표시됩니다.'
      )}</div>`;
      return;
    }
    const preview = diffText.length > 8000 ? `${diffText.slice(0, 8000)}\n... (이하 생략)` : diffText;
    viewer.innerHTML = formatDiffHtml(preview);
  }

  function setRemoteFtpConnIndicator(status, text) {
    const el = $('#remoteFtpConnIndicator');
    const textEl = $('#remoteFtpConnText');
    if (el) el.dataset.status = status || 'idle';
    if (textEl) textEl.textContent = text || '● Disconnected';
  }

  function setRemoteFtpBackupWarning(text, state = 'idle') {
    const el = $('#remoteFtpBackupWarning');
    if (el) {
      el.dataset.state = state;
      el.textContent = text;
    }
    const chip = $('#remote-backup-status-chip');
    if (chip && text) {
      chip.textContent = text.replace(/^Backup:\s*/i, '백업: ').replace(/^Backup Created:\s*/i, '백업: ');
    }
  }

  function renderRemoteConsole() {
    const el = $('#remoteFtpConsole');
    if (!el) return;
    el.textContent = remoteConsoleLines.join('\n');
    el.scrollTop = el.scrollHeight;
  }

  function appendRemoteConsoleLine(line) {
    if (!line) return;
    if (remoteConsoleLines.length === 1 && remoteConsoleLines[0].includes('waiting for remote')) {
      remoteConsoleLines = [];
    }
    remoteConsoleLines.push(line);
    if (remoteConsoleLines.length > 200) {
      remoteConsoleLines = remoteConsoleLines.slice(-200);
    }
    renderRemoteConsole();

    // /patch/result 공통 콘솔 (로컬과 동일 스타일)
    const consoleEl = $('#remote-patch-console');
    if (consoleEl) {
      const row = document.createElement('div');
      row.className = 'local-patch-console-line';
      const status = /^\[ERR\]/.test(line) ? 'error' : /^\[OK\]/.test(line) ? 'ok' : 'info';
      row.dataset.status = status;
      const stamp = new Date().toLocaleTimeString('ko-KR', { hour12: false });
      row.textContent = `[${stamp}] ${line}`;
      consoleEl.appendChild(row);
      consoleEl.scrollTop = consoleEl.scrollHeight;
    }
  }

  function buildSearchReplaceUnifiedDiff(content, search, replace, filePath) {
    if (!content || !search) return '';
    if (!content.includes(search)) return '';

    const after = content.split(search).join(replace);
    if (after === content) return '';

    const beforeLines = content.split('\n');
    const afterLines = after.split('\n');
    const path = filePath || 'uploaded-file';
    const lines = [
      `--- a/${path}`,
      `+++ b/${path}`,
      `@@ search/replace preview @@`,
    ];

    const max = Math.max(beforeLines.length, afterLines.length);
    let shown = 0;
    for (let i = 0; i < max && shown < 120; i += 1) {
      const a = beforeLines[i];
      const b = afterLines[i];
      if (a === b) continue;
      if (typeof a === 'string') {
        lines.push(`-${a}`);
        shown += 1;
      }
      if (typeof b === 'string') {
        lines.push(`+${b}`);
        shown += 1;
      }
    }

    if (shown === 0) {
      // fallback: show first occurrence context as block replace
      const idx = content.indexOf(search);
      const start = content.lastIndexOf('\n', idx) + 1;
      const end = content.indexOf('\n', idx + search.length);
      const beforeSlice = content.slice(start, end === -1 ? content.length : end);
      const afterSlice = beforeSlice.split(search).join(replace);
      lines.push(`-${beforeSlice}`);
      lines.push(`+${afterSlice}`);
    }

    return lines.join('\n');
  }

  function updateLocalLivePreview() {
    const search = $('#local-patch-search')?.value || '';
    const replace = $('#local-patch-replace')?.value || '';
    const downloadBtn = $('#btnDownloadPatched');

    if (downloadBtn && !downloadBtn.dataset.locked) {
      downloadBtn.classList.add('hidden');
      downloadBtn.removeAttribute('href');
    }

    if (!localSourceContent) {
      renderLocalDiffViewer('', {
        emptyMessage:
          '파일을 선택한 뒤 Patch 생성을 누르면 AI가 SEO/GEO/Schema를 자동 진단·주입하고 Diff가 여기에 표시됩니다.',
        headerLabel: 'SEO Auto-Inject Diff',
      });
      setLocalPatchStatus('idle');
      return;
    }

    // Search & Replace는 선택적 미리보기 — 비어 있으면 AI 자동 주입 안내 유지
    if (!search.trim()) {
      renderLocalDiffViewer('', {
        emptyMessage:
          'Patch 생성을 누르면 업로드 파일을 AI가 자동 진단하고 SEO 스니펫을 주입합니다. (선택) 아래 검색/대체로 수동 Diff 미리보기도 가능합니다.',
        headerLabel: 'SEO Auto-Inject Diff',
      });
      setLocalPatchStatus('pending');
      return;
    }

    if (!localSourceContent.includes(search)) {
      renderLocalDiffViewer('', {
        emptyMessage: '선택한 파일에서 검색 키워드를 찾지 못했습니다. 문자열을 다시 확인해 주세요.',
        headerLabel: 'Search & Replace Diff',
      });
      setLocalPatchStatus('pending');
      return;
    }

    const diff = buildSearchReplaceUnifiedDiff(
      localSourceContent,
      search,
      replace,
      localSourcePath || 'uploaded-file'
    );
    renderLocalDiffViewer(diff, { headerLabel: 'Search & Replace Diff' });
    setLocalPatchStatus(diff ? 'verified' : 'pending');
  }

  function updateLocalIssueCounts(issueCount, failCount, extra = {}) {
    const countEl = $('#patch-issue-count');
    const failEl = $('#patch-fail-count');
    const scannedEl = $('#patch-scanned-count');
    const patchedEl = $('#patch-patched-count');
    const backupEl = $('#patch-backup-status');

    if (countEl) {
      countEl.textContent =
        issueCount == null || issueCount === ''
          ? '—'
          : `${issueCount}건`;
    }
    if (failEl && failCount != null) {
      failEl.textContent = `${failCount}건`;
    }
    if (scannedEl && extra.scannedFileCount != null) {
      scannedEl.textContent = `${extra.scannedFileCount}`;
    }
    if (patchedEl && extra.patchedFileCount != null) {
      patchedEl.textContent = `${extra.patchedFileCount}`;
    }
    if (backupEl && extra.backupStatus != null) {
      const ok = extra.backupStatus === 'ok' || extra.backupStatus === true;
      const label = ok ? 'OK' : String(extra.backupStatus || '—');
      backupEl.textContent = backupEl.classList.contains('patch-summary-chip')
        ? `백업: ${label}`
        : label;
      backupEl.dataset.state = ok ? 'ok' : 'warn';
    }

    const scanChip = $('#patch-scan-summary');
    if (scanChip) {
      if (extra.scanSummaryMessage) {
        scanChip.textContent = extra.scanSummaryMessage;
      } else {
        const scanned = extra.scannedFileCount != null ? extra.scannedFileCount : '—';
        const patched = extra.patchedFileCount != null ? extra.patchedFileCount : '—';
        const issues =
          issueCount == null || issueCount === '' ? '—' : `${issueCount}건`;
        const detected =
          extra.autoDetectedLayoutCount != null
            ? extra.autoDetectedLayoutCount
            : extra.targetFileCount != null
              ? extra.targetFileCount
              : patched;
        scanChip.textContent = `원격/로컬 서버 전체 파일 중 프론트 화면 출력용 핵심 레이아웃 파일 ${detected}개(자동 감지)를 선별했습니다. · 스캔 ${scanned} · 이슈 ${issues}`;
      }
    }

    const writeMsg = $('#patch-local-write-msg');
    if (writeMsg && extra.localWriteMessage) {
      writeMsg.textContent = extra.localWriteMessage;
    }
  }

  function hideLocalDownloadButtons() {
    ['#btnDownloadPatched', '#btnDownloadBackup', '#btnDownloadBundle', '#btnDownloadPatchFile'].forEach(
      (sel) => {
        const btn = $(sel);
        if (!btn) return;
        btn.classList.add('hidden');
        btn.removeAttribute('href');
        btn.href = '#';
        delete btn.dataset.locked;
      }
    );
  }

  function setDownloadButton(sel, url, downloadName, label) {
    const btn = $(sel);
    if (!btn || !url) return false;
    btn.href = url;
    if (downloadName) btn.setAttribute('download', downloadName);
    if (label) btn.textContent = label;
    btn.classList.remove('hidden');
    btn.dataset.locked = '1';
    return true;
  }

  /**
   * 패치 완료 후 헤더 다운로드 버튼 4종을 URL 존재 여부에 맞춰 항상 노출
   */
  function wireLocalDownloadButtons(data = {}) {
    const patchedUrl =
      data.patchedZipUrl || data.patchedFileDownloadUrl || data.patchedFileUrl || '';
    const backupUrl = data.backupZipUrl || '';
    const bundleUrl = data.bundleZipUrl || '';
    const patchUrl = data.patchFileDownloadUrl || data.patchFileUrl || '';
    const primaryBase =
      data.localWriteFiles?.[0]?.basename ||
      data.patchedFilenames?.[0] ||
      (data.originalFilename || '').split(/[/\\]/).pop() ||
      'file';
    const exportBase = String(primaryBase).replace(/\.[^.]+$/, '') || 'site';
    const bundleName = data.bundleFilename || `${exportBase}_bundle.zip`;

    let wired = 0;
    if (setDownloadButton('#btnDownloadPatched', patchedUrl, `${exportBase}_patched.zip`, '수정본 다운로드(.zip)')) {
      wired += 1;
    }
    if (setDownloadButton('#btnDownloadBackup', backupUrl, 'original_backup.zip', '원본 백업 다운로드(.zip)')) {
      wired += 1;
    }
    if (
      setDownloadButton('#btnDownloadBundle', bundleUrl, bundleName, '통합 번들 다운로드(.zip)')
    ) {
      wired += 1;
    }
    if (
      setDownloadButton('#btnDownloadPatchFile', patchUrl, `${exportBase}.patch`, 'Git Patch 다운로드(.patch)')
    ) {
      wired += 1;
    }
    return wired;
  }

  function revokeBackupBlobUrls(artifacts = []) {
    for (const item of artifacts) {
      if (item?.blobUrl) {
        try {
          URL.revokeObjectURL(item.blobUrl);
        } catch {
          /* ignore */
        }
      }
    }
  }

  function makeTextBlobUrl(text, mime = 'text/plain;charset=utf-8') {
    return URL.createObjectURL(new Blob([text], { type: mime }));
  }

  function findServerBackupUrl(backupName, backupFiles = []) {
    if (!backupName || !Array.isArray(backupFiles)) return '';
    const hit = backupFiles.find((b) => b.name === backupName || b.url?.endsWith(backupName));
    return hit?.url || '';
  }

  async function loadLocalSourceFile(file) {
    if (!file) {
      localSourceContent = '';
      setLocalTargetPath('');
      updateLocalLivePreview();
      return;
    }

    setLocalTargetPath(file.webkitRelativePath || file.name);
    hideLocalDownloadButtons();

    if (/\.zip$/i.test(file.name)) {
      localSourceContent = '';
      setLocalPatchStatus('pending');
      renderLocalDiffViewer('', {
        emptyMessage:
          'ZIP이 선택되었습니다. Patch 생성을 누르면 내부 SEO 연관 파일을 AI가 자동 진단·주입합니다.',
        headerLabel: 'SEO Auto-Inject Diff',
      });
      return;
    }

    try {
      localSourceContent = await file.text();
    } catch {
      localSourceContent = '';
      showToast('파일 내용을 읽을 수 없습니다.');
    }
    setLocalPatchStatus('pending');
    updateLocalLivePreview();
  }

  function initLocalPatchResultViewer() {
    if (!$('#localPatchResultContainer')) return;

    ['local-patch-search', 'local-patch-replace'].forEach((id) => {
      $(`#${id}`)?.addEventListener('input', () => updateLocalLivePreview());
    });

    $('#btn-local-diff-copy')?.addEventListener('click', () => {
      if (!localLiveDiffText) {
        showToast('복사할 Diff가 없습니다.');
        return;
      }
      navigator.clipboard.writeText(localLiveDiffText).then(() => {
        showToast('Diff가 복사되었습니다.');
      });
    });

    renderLocalDiffViewer('');
    setLocalPatchStatus('idle');
  }

  function initRemoteFtpResultViewer() {
    if (!$('#remoteFtpResultContainer')) return;

    $('#btn-remote-diff-copy')?.addEventListener('click', () => {
      if (!remoteResultDiffText) {
        showToast('복사할 Diff가 없습니다.');
        return;
      }
      navigator.clipboard.writeText(remoteResultDiffText).then(() => {
        showToast('Diff가 복사되었습니다.');
      });
    });

    $('#btnRemoteFtpRollback')?.addEventListener('click', () => {
      runRemoteRollback($('#btnRemoteFtpRollback'));
    });

    setRemoteFtpConnIndicator('idle', '● Disconnected');
    setRemoteFtpBackupWarning('Backup: 아직 생성되지 않았습니다', 'idle');
    setRemoteFtpStatus('idle', '대기');
    renderRemoteDiffViewer('');
    renderRemoteConsole();
  }

  function isAllowedSourceFile(name) {
    const base = (name || '').split(/[/\\]/).pop() || '';
    if (base.toLowerCase().endsWith('.blade.php')) return true;
    return ALLOWED_EXT.test(base);
  }

  function classifyFolderFiles(fileList) {
    const allFiles = Array.from(fileList || []);
    const withoutSkip = allFiles.filter((file) => !isSkippedPath(file.webkitRelativePath || file.name));
    const allowed = withoutSkip.filter((file) => isAllowedSourceFile(file.webkitRelativePath || file.name));
    const seo = filterSeoFiles(withoutSkip);
    const patchTargets = seo.length > 0 ? seo : allowed;
    const displayFiles = patchTargets.slice(0, 80);
    return {
      allFiles,
      allowed,
      seo,
      patchTargets,
      displayFiles,
      usingFallback: seo.length === 0 && allowed.length > 0,
      skippedCount: allFiles.length - withoutSkip.length,
    };
  }

  function buildDetectedListHtml(displayFiles, seoFiles, meta = {}) {
    const seoPaths = new Set(seoFiles.map((f) => f.webkitRelativePath || f.name));
    const note = meta.usingFallback
      ? '<p class="patch-detected-note">SEO 우선 파일명이 없어 패치 가능한 소스 파일(.php/.html/.tsx 등)을 표시합니다. 체크박스로 대상을 고르거나 전체 선택(스마트 자동)을 사용하세요.</p>'
      : '<p class="patch-detected-note">체크박스로 개별 선택(모드 A)하거나, 전체 선택 상태로 Patch를 실행하면 스마트 자동 분류(모드 B)가 적용됩니다.</p>';
    const emptyMsg = meta.totalAllowed === 0
      ? '<p class="patch-detected-empty">선택한 폴더에 패치 가능한 소스 파일(.php, .html, .tsx 등)이 없습니다.</p>'
      : '<p class="patch-detected-empty">프론트 레이아웃 파일이 자동 감지되지 않았습니다.</p>';

    if (!displayFiles.length) {
      return `${note}${emptyMsg}`;
    }

    return `
      ${note}
      <div class="patch-detected-header">
        <span>감지된 연관 파일 목록 (${displayFiles.length}${displayFiles.length >= 80 ? '+' : ''}개)</span>
      </div>
      <ul class="patch-detected-list">
        ${displayFiles
          .map((file) => {
            const path = file.webkitRelativePath || file.name;
            const isSeo = seoPaths.has(path);
            return `<li>
              <label class="patch-file-check-label">
                <input type="checkbox" class="patch-file-check" data-path="${escapeHtml(path)}" checked />
                <code>${escapeHtml(path)}</code>
              </label>
              ${isSeo ? '<span class="patch-detected-badge">SEO</span>' : ''}
              <span class="patch-file-size">${formatFileSize(file.size)}</span>
            </li>`;
          })
          .join('')}
      </ul>`;
  }

  function getCheckedFolderPaths() {
    return Array.from(document.querySelectorAll('.patch-file-check:checked'))
      .map((el) => el.dataset.path)
      .filter(Boolean);
  }

  function setAllFolderChecks(checked) {
    document.querySelectorAll('.patch-file-check').forEach((el) => {
      el.checked = Boolean(checked);
    });
    const master = $('#patch-select-all-toggle');
    if (master) master.checked = Boolean(checked);
  }

  function syncSelectAllToggleFromChecks() {
    const boxes = Array.from(document.querySelectorAll('.patch-file-check'));
    const master = $('#patch-select-all-toggle');
    if (!master || boxes.length === 0) return;
    const checked = boxes.filter((b) => b.checked).length;
    master.checked = checked === boxes.length;
    master.indeterminate = checked > 0 && checked < boxes.length;
  }

  function showLocalProgress() {
    $('#local-patch-progress')?.classList.remove('hidden');
  }

  function hideLocalProgress() {
    // keep visible after run so user can read console; only reset fill on new run
  }

  function resetLocalProgress() {
    showLocalProgress();
    setLocalProgress(0, '준비 중...', '[0/4] 작업 대기');
    const consoleEl = $('#local-patch-console');
    if (consoleEl) consoleEl.innerHTML = '';
  }

  function setLocalProgress(percent, stageLabel, detailText) {
    const pct = Math.max(0, Math.min(100, Number(percent) || 0));
    const fill = $('#local-patch-progress-fill');
    const percentEl = $('#local-patch-progress-percent');
    const stageEl = $('#local-patch-progress-stage');
    const textEl = $('#local-patch-progress-text');
    if (fill) fill.style.width = `${pct}%`;
    if (percentEl) percentEl.textContent = `${pct}%`;
    if (stageEl && stageLabel) stageEl.textContent = stageLabel;
    if (textEl && detailText) textEl.textContent = detailText;
  }

  function appendLocalConsole(message, status = 'info', time) {
    const consoleEl = $('#local-patch-console');
    if (!consoleEl || !message) return;
    const line = document.createElement('div');
    line.className = 'local-patch-console-line';
    line.dataset.status = status || 'info';
    const stamp = time || new Date().toLocaleTimeString('ko-KR', { hour12: false });
    line.textContent = `[${stamp}] ${message}`;
    consoleEl.appendChild(line);
    consoleEl.scrollTop = consoleEl.scrollHeight;
  }

  function stageLabelFromProgress(event = {}) {
    const stage = Number(event.stage) || 0;
    if (stage === 1) return '[1/4] 타임스탬프 백업';
    if (stage === 2) return '[2/4] 스마트 스캔';
    if (stage === 3) return '[3/4] AI 스니펫 주입';
    if (stage === 4) return '[4/4] Diff · ZIP';
    return '진행 중';
  }

  /** 스마트 모드 업로드: 레이아웃 후보만 (최대 8) — LLM은 백엔드에서 1~3개로 재제한 */
  function pickSmartUploadFiles(allTargets) {
    const ranked = [...(allTargets || [])].sort((a, b) => {
      const ap = isSeoRelatedFile(a.webkitRelativePath || a.name) ? 0 : 1;
      const bp = isSeoRelatedFile(b.webkitRelativePath || b.name) ? 0 : 1;
      if (ap !== bp) return ap - bp;
      return String(a.webkitRelativePath || a.name).localeCompare(String(b.webkitRelativePath || b.name));
    });
    const seo = ranked.filter((f) => isSeoRelatedFile(f.webkitRelativePath || f.name));
    const pool = seo.length > 0 ? seo : ranked;
    return pool.slice(0, 8);
  }

  async function parseSsePatchResponse(response, { onProgress } = {}) {
    const contentType = response.headers.get('content-type') || '';
    if (!contentType.includes('text/event-stream')) {
      const data = await response.json().catch(() => ({ message: '응답 파싱 실패' }));
      if (!response.ok || data.error) return { type: 'error', data };
      return { type: 'result', data };
    }

    const reader = response.body?.getReader();
    if (!reader) {
      const data = await response.json();
      return { type: response.ok ? 'result' : 'error', data };
    }

    const decoder = new TextDecoder();
    let buffer = '';
    let resultPayload = null;
    let errorPayload = null;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      let sep;
      while ((sep = buffer.indexOf('\n\n')) >= 0) {
        const chunk = buffer.slice(0, sep);
        buffer = buffer.slice(sep + 2);
        const lines = chunk.split('\n');
        let eventName = 'message';
        const dataLines = [];
        for (const line of lines) {
          if (line.startsWith('event:')) eventName = line.slice(6).trim();
          else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
        }
        if (!dataLines.length) continue;
        let payload;
        try {
          payload = JSON.parse(dataLines.join('\n'));
        } catch {
          continue;
        }

        if (eventName === 'progress') {
          onProgress?.(payload);
        } else if (eventName === 'result') {
          resultPayload = payload;
        } else if (eventName === 'error') {
          errorPayload = payload;
        }
      }
    }

    if (errorPayload) return { type: 'error', data: errorPayload };
    if (resultPayload) return { type: 'result', data: resultPayload };
    return { type: 'error', data: { message: 'SSE 응답이 비어 있습니다.' } };
  }

  function renderDetectedFilesList(classification) {
    const { displayFiles, seo, patchTargets, usingFallback, allowed } = classification;
    const countEl = $('#patch-detected-count');
    const actions = $('#patch-folder-select-actions');
    const html = buildDetectedListHtml(displayFiles, seo, {
      usingFallback,
      totalAllowed: allowed.length,
    });

    if (countEl) {
      countEl.textContent = patchTargets.length > 0 ? String(patchTargets.length) : '0';
    }

    patchTargetFolderFiles = patchTargets;

    for (const selector of ['#patch-detected-files', '#patch-detected-files-aside']) {
      const listEl = $(selector);
      if (!listEl) continue;
      listEl.innerHTML = html;
      listEl.classList.remove('hidden');
      listEl.querySelectorAll('.patch-file-check').forEach((el) => {
        el.addEventListener('change', () => syncSelectAllToggleFromChecks());
      });
    }

    if (actions) {
      actions.classList.toggle('hidden', patchTargets.length === 0);
    }
    const master = $('#patch-select-all-toggle');
    if (master) {
      master.checked = patchTargets.length > 0;
      master.indeterminate = false;
    }
  }

  function clearDetectedFilesList() {
    selectedFolderFiles = [];
    patchTargetFolderFiles = [];
    const countEl = $('#patch-detected-count');
    if (countEl) countEl.textContent = '—';
    $('#patch-folder-select-actions')?.classList.add('hidden');

    for (const selector of ['#patch-detected-files', '#patch-detected-files-aside']) {
      const listEl = $(selector);
      if (!listEl) continue;
      listEl.innerHTML = '';
      listEl.classList.add('hidden');
    }
  }

  function applyFolderModeUI() {
    patchMode = 'folder';

    document.querySelectorAll('[data-patch-mode]').forEach((el) => {
      el.classList.toggle('active', el.dataset.patchMode === 'folder');
    });

    $('#patch-mode-file')?.classList.add('patch-mode-panel--inactive');
    $('#patch-mode-file')?.setAttribute('aria-hidden', 'true');
    $('#patch-mode-folder')?.classList.remove('patch-mode-panel--inactive');
    $('#patch-mode-folder')?.setAttribute('aria-hidden', 'false');
    $('#patch-file-name')?.classList.add('hidden');
    $('#patch-drop-zone')?.classList.remove('has-file');
  }

  function setPatchMode(mode) {
    const prevMode = patchMode;
    patchMode = mode === 'folder' ? 'folder' : 'file';

    document.querySelectorAll('[data-patch-mode]').forEach((el) => {
      el.classList.toggle('active', el.dataset.patchMode === patchMode);
    });

    const filePanel = $('#patch-mode-file');
    const folderPanel = $('#patch-mode-folder');
    const fileNameEl = $('#patch-file-name');
    const fileZone = $('#patch-drop-zone');
    const folderZone = $('#patch-folder-zone');

    if (filePanel) {
      filePanel.classList.toggle('patch-mode-panel--inactive', patchMode !== 'file');
      filePanel.setAttribute('aria-hidden', patchMode !== 'file' ? 'true' : 'false');
    }

    if (folderPanel) {
      folderPanel.classList.toggle('patch-mode-panel--inactive', patchMode !== 'folder');
      folderPanel.setAttribute('aria-hidden', patchMode !== 'folder' ? 'true' : 'false');
    }

    if (patchMode !== 'file') {
      fileNameEl?.classList.add('hidden');
      fileZone?.classList.remove('has-file');
    }

    if (prevMode === 'folder' && patchMode !== 'folder') {
      clearDetectedFilesList();
      folderZone?.classList.remove('has-file');
    }
  }

  function handleFolderInputChange(fileList) {
    const allFiles = Array.from(fileList || []);
    if (allFiles.length === 0) return;

    selectedFolderFiles = allFiles;
    const classification = classifyFolderFiles(allFiles);
    const zone = $('#patch-folder-zone');

    applyFolderModeUI();
    renderDetectedFilesList(classification);
    zone?.classList.toggle('has-file', classification.patchTargets.length > 0);

    const previewFile = classification.patchTargets[0] || null;
    if (previewFile) {
      loadLocalSourceFile(previewFile);
      if (classification.patchTargets.length > 1) {
        setLocalTargetPath(
          `${previewFile.webkitRelativePath || previewFile.name} 외 ${classification.patchTargets.length - 1}개`
        );
      }
    } else {
      loadLocalSourceFile(null);
    }

    if (classification.patchTargets.length === 0) {
      showToast('선택한 폴더에서 패치 가능한 소스 파일을 찾지 못했습니다.');
    } else if (classification.usingFallback) {
      showToast(`패치 가능 파일 ${classification.patchTargets.length}개를 감지했습니다.`);
    } else {
      showToast(`프론트 레이아웃 후보 ${classification.seo.length}개를 1차 선별했습니다. (서버에서 콘텐츠 자동 감지)`);
    }
  }

  function renderPatchResult(data) {
    const diff = data.gitUnifiedDiff || '';
    const diffPreview = diff.length > 4000 ? `${diff.slice(0, 4000)}\n... (이하 생략)` : diff;
    const diffId = `patch-diff-${Date.now()}`;
    const patchedUrl =
      data.patchedZipUrl || data.patchedFileDownloadUrl || data.patchedFileUrl || '';
    const patchUrl = data.patchFileDownloadUrl || data.patchFileUrl || '';
    const backupUrl = data.backupZipUrl || '';
    const bundleUrl = data.bundleZipUrl || '';
    const backupFiles = data.backupFiles || [];
    const fileCount = data.patchedFileCount || 0;
    const issueCount = data.issueCount ?? (data.targetIssues || []).length;
    const scanned = data.scannedFileCount != null ? data.scannedFileCount : '—';
    const writeSummary = data.localWriteSummary || lastLocalWriteSummary;
    const fromWrite = (data.localWriteFiles || []).map((f) => f.basename).filter(Boolean);
    const patchedNames = fromWrite.length ? fromWrite : data.patchedFilenames || [];
    const primaryName = patchedNames[0] || data.originalFilename || '파일';
    const exportBase = String(primaryName).replace(/\.[^.]+$/, '') || 'site';
    const bundleName = data.bundleFilename || `${exportBase}_bundle.zip`;
    const noChanges = data.status === 'COMPLETED_NO_ISSUES' || fileCount === 0;
    const backupOk =
      data.backupStatus === 'ok' ||
      Boolean(backupUrl) ||
      (writeSummary?.backups || []).length > 0 ||
      backupFiles.length > 0;

    function backupDownloadAnchor(name, url) {
      if (!name) return '';
      const downloadName = String(name).split(/[/\\]/).pop() || name;
      if (!url) {
        return `<code>${escapeHtml(name)}</code>`;
      }
      return `<code>${escapeHtml(name)}</code> <a class="patch-backup-dl-link" href="${escapeHtml(
        url
      )}" download="${escapeHtml(downloadName)}">(다운로드)</a>`;
    }

    function renderBackupLines() {
      const fromWriteArtifacts = writeSummary?.backupArtifacts || [];
      if (fromWriteArtifacts.length) {
        return fromWriteArtifacts
          .map((b) => {
            const label = b.displayPath || (b.savedLocal ? `backup/${b.name}` : b.name);
            const url =
              b.url || b.blobUrl || findServerBackupUrl(b.name, backupFiles) || backupUrl;
            const prefix = b.savedLocal
              ? "로컬 'backup/' 폴더 생성 및 안전 백업 완료"
              : '안전 백업 파일 생성됨';
            return `<p class="patch-success-meta">${prefix}: ${backupDownloadAnchor(
              label,
              url
            )}</p>`;
          })
          .join('');
      }
      if (backupFiles.length) {
        return backupFiles
          .map(
            (b) =>
              `<p class="patch-success-meta">안전 백업 파일 생성됨: ${backupDownloadAnchor(
                b.name,
                b.url || backupUrl
              )}</p>`
          )
          .join('');
      }
      if (backupUrl) {
        return `<p class="patch-success-meta">원본 백업 ZIP 준비됨: <a class="patch-backup-dl-link" href="${escapeHtml(
          backupUrl
        )}" download="original_backup.zip">(다운로드)</a></p>`;
      }
      return '';
    }

    const downloadGrid = `
      <div class="report-download-grid">
        ${
          patchedUrl
            ? `<a class="report-dl-card patched" href="${escapeHtml(patchedUrl)}" download="${escapeHtml(
                exportBase
              )}_patched.zip">
          <span class="report-dl-type">ZIP</span>
          <span class="report-dl-desc">수정본 다운로드(.zip)</span>
          <span class="report-dl-action">다운로드 →</span>
        </a>`
            : ''
        }
        ${
          backupUrl
            ? `<a class="report-dl-card" href="${escapeHtml(backupUrl)}" download="original_backup.zip">
          <span class="report-dl-type">Backup</span>
          <span class="report-dl-desc">원본 백업 다운로드(.zip)</span>
          <span class="report-dl-action">다운로드 →</span>
        </a>`
            : ''
        }
        ${
          bundleUrl
            ? `<a class="report-dl-card bundle" href="${escapeHtml(bundleUrl)}" download="${escapeHtml(
                bundleName
              )}">
          <span class="report-dl-type">Bundle</span>
          <span class="report-dl-desc">통합 번들 다운로드(.zip)</span>
          <span class="report-dl-action">다운로드 →</span>
        </a>`
            : ''
        }
        ${
          patchUrl
            ? `<a class="report-dl-card git" href="${escapeHtml(patchUrl)}" download="${escapeHtml(
                primaryName
              )}.patch">
          <span class="report-dl-type">Git Patch</span>
          <span class="report-dl-desc">Git Patch 다운로드(.patch)</span>
          <span class="report-dl-action">다운로드 →</span>
        </a>`
            : ''
        }
      </div>`;

    if (noChanges) {
      return `
      <div class="patch-success">
        <div class="patch-success-icon">✓</div>
        <strong>자동 진단 완료</strong>
        <p class="patch-success-meta">${escapeHtml(data.message || '패치할 SEO 이슈가 없습니다.')}</p>
        <p class="patch-success-meta">스캔 ${scanned} · 이슈 ${issueCount}건 · 백업 ${
          backupOk ? 'OK' : escapeHtml(data.backupStatus || '—')
        }</p>
        ${renderBackupLines()}
        ${backupUrl || bundleUrl ? downloadGrid : ''}
      </div>`;
    }

    const directBlock =
      writeSummary?.ok && writeSummary.applied?.length
        ? `<div class="patch-direct-write-summary">
            ${writeSummary.applied
              .map(
                (name) =>
                  `<p class="patch-success-meta">로컬 원본 파일 direct 수정/덮어쓰기 완료: <code>${escapeHtml(
                    name
                  )}</code></p>`
              )
              .join('')}
            ${renderBackupLines()}
          </div>`
        : `<p class="patch-success-meta">${
            fileCount > 1
              ? `스캔 ${scanned} · ${fileCount}개 주입 · ${issueCount}건 감지`
              : `${escapeHtml(primaryName)} · ${issueCount}건 감지 및 주입 완료`
          }</p>
          ${renderBackupLines()}`;

    return `
      <div class="patch-success">
        <div class="patch-success-icon">✓</div>
        <strong>${writeSummary?.ok ? '로컬 파일 직접 주입 완료' : 'AI 자동 주입 Patch 완료'}</strong>
        ${directBlock}
        ${downloadGrid}
        <p class="patch-sr-hint">${
          writeSummary?.ok
            ? '로컬 폴더에 직접 반영되었습니다. 필요 시 위 버튼으로 수정본·백업·통합 번들·Git Patch를 다시 받을 수 있습니다.'
            : '브라우저가 로컬 직접 수정을 지원하지 않거나 권한이 없어 다운로드 Fallback을 제공합니다.'
        }</p>
        <div class="patch-commit-box">
          <span class="patch-commit-label">Commit message</span>
          <code class="patch-commit-msg" id="${diffId}-commit">${escapeHtml(data.commitMessage || '')}</code>
          <button type="button" class="btn-copy-sm" data-copy-target="${diffId}-commit">복사</button>
        </div>
        <div class="patch-diff-box">
          <div class="patch-diff-header">
            <span>Git Unified Diff — ${escapeHtml(primaryName)} (Before / After)</span>
            <button type="button" class="btn-copy-sm" data-copy-target="${diffId}">Diff 복사</button>
          </div>
          <div class="patch-diff-viewer" id="${diffId}">${formatDiffHtml(diffPreview)}</div>
        </div>
      </div>`;
  }

  function bindCopyButtons(container) {
    container.querySelectorAll('[data-copy-target]').forEach((copyBtn) => {
      copyBtn.addEventListener('click', () => {
        const el = document.getElementById(copyBtn.dataset.copyTarget);
        const text = el?.innerText || el?.textContent || '';
        navigator.clipboard.writeText(text).then(() => {
          const label = copyBtn.dataset.copyTarget?.includes('commit') ? 'Commit message' : 'Diff';
          showToast(`${label}가 복사되었습니다.`);
        });
      });
    });
  }

  function supportsFileSystemAccess() {
    return Boolean(
      global.showOpenFilePicker &&
        global.showDirectoryPicker &&
        typeof FileSystemFileHandle !== 'undefined'
    );
  }

  function formatBackupStamp(date = new Date()) {
    const pad = (n) => String(n).padStart(2, '0');
    return (
      `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}_` +
      `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
    );
  }

  function backupNameFor(basename, stamp = formatBackupStamp()) {
    return `${basename}.${stamp}.backup`;
  }

  function backupRelPathFor(basename, stamp = formatBackupStamp()) {
    return `backup/${backupNameFor(basename, stamp)}`;
  }

  function clearFsHandles() {
    fsFileHandle = null;
    fsDirHandle = null;
    fsFileHandleMap = new Map();
    if (lastLocalWriteSummary?.backupArtifacts) {
      revokeBackupBlobUrls(lastLocalWriteSummary.backupArtifacts);
    }
    lastLocalWriteSummary = null;
  }

  async function ensureReadWritePermission(handle) {
    if (!handle?.queryPermission) return true;
    const opts = { mode: 'readwrite' };
    if ((await handle.queryPermission(opts)) === 'granted') return true;
    if (handle.requestPermission) {
      return (await handle.requestPermission(opts)) === 'granted';
    }
    return false;
  }

  async function resolveFileHandleFromDir(dirHandle, relativePath) {
    const parts = String(relativePath || '')
      .replace(/\\/g, '/')
      .split('/')
      .filter(Boolean);
    if (!parts.length) return null;
    let current = dirHandle;
    for (let i = 0; i < parts.length - 1; i++) {
      current = await current.getDirectoryHandle(parts[i]);
    }
    return current.getFileHandle(parts[parts.length - 1]);
  }

  async function resolveParentDirHandle(dirHandle, relativePath) {
    const parts = String(relativePath || '')
      .replace(/\\/g, '/')
      .split('/')
      .filter(Boolean);
    if (!parts.length) return dirHandle;
    let current = dirHandle;
    for (let i = 0; i < parts.length - 1; i++) {
      current = await current.getDirectoryHandle(parts[i]);
    }
    return current;
  }

  async function writeTextToFileHandle(fileHandle, text) {
    const writable = await fileHandle.createWritable();
    try {
      await writable.write(typeof text === 'string' ? text : String(text ?? ''));
    } finally {
      await writable.close();
    }
  }

  /**
   * 프로젝트 루트(선택한 폴더)의 backup/ 에 타임스탬프 백업 저장
   * 경로: [선택한폴더]/backup/[원본파일명].[YYYYMMDD_HHMMSS].backup
   */
  async function ensureProjectBackupDir(dirHandle) {
    return dirHandle.getDirectoryHandle('backup', { create: true });
  }

  async function writeBackupToProjectFolder(backupDir, basename, originalText, stamp, usedNames) {
    let backupFileName = backupNameFor(basename, stamp);
    if (usedNames?.has(backupFileName)) {
      let i = 2;
      while (usedNames.has(backupNameFor(`${basename}__${i}`, stamp))) i += 1;
      backupFileName = backupNameFor(`${basename}__${i}`, stamp);
    }
    usedNames?.add(backupFileName);
    const backupHandle = await backupDir.getFileHandle(backupFileName, { create: true });
    await writeTextToFileHandle(backupHandle, originalText);
    return {
      path: `backup/${backupFileName}`,
      name: backupFileName,
      handle: backupHandle,
    };
  }

  /**
   * localWriteFiles 항목에 대응하는 로컬 File Handle / 부모 디렉터리 해석
   */
  async function resolveLocalWriteTarget(rel, basename) {
    // 1) 단일 파일 picker — 원본 핸들로 바로 덮어쓰기
    if (fsFileHandle && (patchMode === 'file' || (!fsDirHandle && fsFileHandleMap.size === 0))) {
      return { targetHandle: fsFileHandle, parentDir: null, resolvedRel: basename || rel };
    }

    // 2) 디렉터리 모드: 맵 / 경로 / basename 순으로 탐색
    if (fsDirHandle) {
      let resolvedRel = rel;
      let targetHandle = fsFileHandleMap.get(rel) || null;

      if (!targetHandle && basename) {
        if (fsFileHandleMap.has(basename)) {
          targetHandle = fsFileHandleMap.get(basename);
          resolvedRel = basename;
        } else {
          for (const [key, handle] of fsFileHandleMap.entries()) {
            if (key === basename || key.endsWith(`/${basename}`)) {
              targetHandle = handle;
              resolvedRel = key;
              break;
            }
          }
        }
      }

      if (!targetHandle) {
        try {
          targetHandle = await resolveFileHandleFromDir(fsDirHandle, rel);
          resolvedRel = rel;
        } catch {
          if (basename && basename !== rel) {
            try {
              targetHandle = await resolveFileHandleFromDir(fsDirHandle, basename);
              resolvedRel = basename;
            } catch {
              targetHandle = null;
            }
          }
        }
      }

      if (!targetHandle) {
        return { targetHandle: null, parentDir: null, resolvedRel: rel };
      }

      let parentDir = null;
      try {
        parentDir = await resolveParentDirHandle(fsDirHandle, resolvedRel);
      } catch (err) {
        console.warn('[FS Access] parent dir resolve failed', resolvedRel, err);
      }
      return { targetHandle, parentDir, resolvedRel };
    }

    // 3) 맵만 있는 경우
    if (fsFileHandleMap.has(rel)) {
      return { targetHandle: fsFileHandleMap.get(rel), parentDir: null, resolvedRel: rel };
    }
    if (basename) {
      for (const [key, handle] of fsFileHandleMap.entries()) {
        if (key === basename || key.endsWith(`/${basename}`)) {
          return { targetHandle: handle, parentDir: null, resolvedRel: key };
        }
      }
    }

    return { targetHandle: null, parentDir: null, resolvedRel: rel };
  }

  /**
   * AI 주입 결과를 로컬 원본 경로에 직접 반영.
   * 1) [선택한폴더]/backup/ 에 basename.TIMESTAMP.backup 저장
   * 2) 원본 basename 그대로 createWritable 덮어쓰기
   * 디렉터리 권한 없거나 실패 시 다운로드 Fallback 유지
   */
  async function applyLocalDirectOverwrite(localWriteFiles = [], serverBackupFiles = []) {
    const hasHandles = Boolean(fsFileHandle || fsDirHandle || fsFileHandleMap.size > 0);
    if (!fsAccessSupported || !localWriteFiles.length || !hasHandles) {
      return {
        ok: false,
        reason: 'unsupported_or_empty',
        applied: [],
        backups: [],
        backupArtifacts: [],
        errors: [],
      };
    }

    if (lastLocalWriteSummary?.backupArtifacts) {
      revokeBackupBlobUrls(lastLocalWriteSummary.backupArtifacts);
    }

    // 권한 재확인 (user activation 이후에도 유효한지)
    if (fsDirHandle) {
      const ok = await ensureReadWritePermission(fsDirHandle);
      if (!ok) {
        appendLocalConsole('폴더 쓰기 권한이 만료/거부되었습니다. 폴더를 다시 선택해 주세요.', 'error');
        return {
          ok: false,
          reason: 'permission_denied',
          applied: [],
          backups: [],
          backupArtifacts: [],
          errors: ['folder permission denied'],
        };
      }
    }
    if (fsFileHandle) {
      const ok = await ensureReadWritePermission(fsFileHandle);
      if (!ok) {
        appendLocalConsole('파일 쓰기 권한이 만료/거부되었습니다. 파일을 다시 선택해 주세요.', 'error');
        return {
          ok: false,
          reason: 'permission_denied',
          applied: [],
          backups: [],
          backupArtifacts: [],
          errors: ['file permission denied'],
        };
      }
    }

    const stamp = formatBackupStamp();
    const applied = [];
    const backups = [];
    const backupArtifacts = [];
    const errors = [];
    const usedBackupNames = new Set();

    // 프로젝트 루트에 backup/ 폴더 1회 생성 (showDirectoryPicker 승인 폴더 기준)
    let projectBackupDir = null;
    if (fsDirHandle) {
      try {
        projectBackupDir = await ensureProjectBackupDir(fsDirHandle);
        appendLocalConsole("로컬 'backup/' 폴더 준비 완료 (프로젝트 루트)", 'ok');
      } catch (err) {
        console.warn('[FS Access] backup dir create failed', err);
        appendLocalConsole(`backup/ 폴더 생성 실패: ${err.message || err}`, 'error');
        errors.push(`backup/: ${err.message || err}`);
      }
    }

    for (const item of localWriteFiles) {
      const basename = item.basename || String(item.relativePath || '').split(/[/\\]/).pop();
      const rel = (item.relativePath || basename || '').replace(/\\/g, '/');
      if (!basename || item.content == null) {
        errors.push(`${rel || basename || '?'}: 내용이 비어 있습니다`);
        continue;
      }

      try {
        const { targetHandle } = await resolveLocalWriteTarget(rel, basename);
        if (!targetHandle) {
          errors.push(`${rel}: 로컬 파일 핸들을 찾을 수 없습니다`);
          appendLocalConsole(`로컬 쓰기 실패 (${basename}): 핸들 없음 — 다운로드 Fallback 사용`, 'warn');
          continue;
        }

        const okFile = await ensureReadWritePermission(targetHandle);
        if (!okFile) throw new Error(`${basename}: 쓰기 권한 거부`);

        const originalText =
          item.originalContent != null
            ? String(item.originalContent)
            : await (await targetHandle.getFile()).text();
        const blobUrl = makeTextBlobUrl(originalText);
        const backupFileName = backupNameFor(basename, stamp);
        const serverUrl = findServerBackupUrl(backupFileName, serverBackupFiles);

        let savedLocal = false;
        let displayPath = backupRelPathFor(basename, stamp);

        // 1) 원본 덮어쓰기 직전 — 프로젝트 루트 backup/ 에 안전 저장
        if (projectBackupDir) {
          const saved = await writeBackupToProjectFolder(
            projectBackupDir,
            basename,
            originalText,
            stamp,
            usedBackupNames
          );
          savedLocal = true;
          displayPath = saved.path;
          appendLocalConsole(
            `로컬 'backup/' 폴더 생성 및 안전 백업 완료: ${saved.path}`,
            'ok'
          );
        } else {
          // 단일 파일 핸들: 프로젝트 backup/ 생성 불가 → 다운로드 Fallback 후 덮어쓰기 진행
          downloadTextFile(backupFileName, originalText);
          displayPath = backupFileName;
          appendLocalConsole(
            `안전 백업 파일 생성됨: ${backupFileName} (다운로드 Fallback — 폴더 선택 시 backup/ 자동 생성)`,
            'ok'
          );
        }

        backups.push(displayPath);
        backupArtifacts.push({
          name: backupFileName,
          displayPath,
          blobUrl,
          url: serverUrl || blobUrl,
          savedLocal,
          relativePath: rel,
        });

        // 2) 원본 파일명 그대로 덮어쓰기
        await writeTextToFileHandle(targetHandle, String(item.content));
        applied.push(basename);
        appendLocalConsole(`로컬 원본 파일 direct 수정/덮어쓰기 완료: ${basename}`, 'ok');
        appendLocalConsole(
          `로컬 backup/ 폴더 생성 완료 및 ${basename} 덮어쓰기 완료`,
          'ok'
        );
      } catch (err) {
        console.warn('[FS Access] write failed', rel, err);
        errors.push(`${rel}: ${err.message || err}`);
        appendLocalConsole(`로컬 쓰기 실패 (${basename}): ${err.message || err}`, 'error');
      }
    }

    lastLocalWriteSummary = {
      applied,
      backups,
      backupArtifacts,
      errors,
      mode: fsDirHandle ? 'directory' : 'file',
      ok: applied.length > 0,
    };

    if (errors.length && applied.length) {
      appendLocalConsole(
        `일부 파일 로컬 반영 실패 (${errors.length}) — 다운로드 버튼으로 보완 가능`,
        'warn'
      );
    } else if (!applied.length && errors.length) {
      appendLocalConsole('로컬 직접 저장 실패 — 다운로드 Fallback을 사용하세요.', 'warn');
    }

    return lastLocalWriteSummary;
  }

  function downloadTextFile(filename, text) {
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  async function collectFilesFromDirectoryHandle(dirHandle, basePath = '') {
    const files = [];
    fsFileHandleMap = new Map();

    async function walk(handle, prefix) {
      for await (const [name, entry] of handle.entries()) {
        const rel = prefix ? `${prefix}/${name}` : name;
        if (entry.kind === 'directory') {
          if (isSkippedPath(rel)) continue;
          await walk(entry, rel);
        } else if (entry.kind === 'file') {
          if (!isAllowedSourceFile(rel) || isSkippedPath(rel)) continue;
          const file = await entry.getFile();
          // webkitRelativePath 호환 필드 부여
          Object.defineProperty(file, 'webkitRelativePath', {
            value: rel,
            configurable: true,
          });
          files.push(file);
          fsFileHandleMap.set(rel.replace(/\\/g, '/'), entry);
        }
      }
    }

    await walk(dirHandle, basePath);
    return files;
  }

  async function pickLocalFileWithFsAccess() {
    const [handle] = await global.showOpenFilePicker({
      multiple: false,
      excludeAcceptAllOption: false,
      types: [
        {
          description: '소스 파일',
          accept: {
            'text/html': ['.html', '.htm'],
            'text/php': ['.php'],
            'text/javascript': ['.js', '.jsx', '.ts', '.tsx'],
            'application/zip': ['.zip'],
          },
        },
      ],
    });
    const ok = await ensureReadWritePermission(handle);
    if (!ok) {
      showToast('파일 수정 권한이 필요합니다. 다시 선택해 주세요.');
      return null;
    }
    clearFsHandles();
    fsFileHandle = handle;
    preserveFsHandlesOnChange = true;
    const file = await handle.getFile();
    return file;
  }

  async function pickLocalDirectoryWithFsAccess() {
    const dirHandle = await global.showDirectoryPicker({ mode: 'readwrite' });
    const ok = await ensureReadWritePermission(dirHandle);
    if (!ok) {
      showToast('폴더 수정 권한이 필요합니다. 다시 선택해 주세요.');
      return null;
    }
    clearFsHandles();
    fsDirHandle = dirHandle;
    preserveFsHandlesOnChange = true;
    const files = await collectFilesFromDirectoryHandle(dirHandle);
    return { dirHandle, files };
  }

  function updateFsAccessHint() {
    const hint = $('#patch-fs-access-hint');
    if (!hint) return;
    if (fsAccessSupported) {
      hint.textContent =
        "Chrome/Edge: 폴더 선택 시 프로젝트 루트에 backup/ 자동 생성 + 원본 파일명 그대로 덮어쓰기. 파일 선택 시에도 원본 직접 수정됩니다.";
      hint.classList.remove('hidden');
    } else {
      hint.textContent =
        '이 브라우저는 로컬 직접 수정을 지원하지 않습니다. 패치 후 ZIP/백업 다운로드를 사용하세요.';
      hint.classList.remove('hidden');
    }
  }

  function initPatchFileUpload() {
    const zone = $('#patch-drop-zone');
    const fileInput = $('#patch-file');
    const fileNameEl = $('#patch-file-name');
    if (!zone || !fileInput) return;

    const showFileName = (file) => {
      if (!file || !fileNameEl) return;
      const fsTag = fsFileHandle ? ' · 로컬 직접수정 권한 OK' : '';
      fileNameEl.textContent = `선택됨: ${file.name} (${formatFileSize(file.size)})${fsTag}`;
      fileNameEl.classList.remove('hidden');
      zone.classList.add('has-file');
      loadLocalSourceFile(file);
    };

    // FS Access: 존 클릭 시 showOpenFilePicker 우선
    zone.addEventListener('click', async (e) => {
      if (patchMode !== 'file') return;
      if (!fsAccessSupported) return; // 기본 input overlay 사용
      e.preventDefault();
      e.stopPropagation();
      try {
        const file = await pickLocalFileWithFsAccess();
        if (!file) return;
        preserveFsHandlesOnChange = true;
        const dt = new DataTransfer();
        dt.items.add(file);
        fileInput.files = dt.files;
        setPatchMode('file');
        showFileName(file);
        // change가 안 오는 브라우저에서도 플래그가 영구 잔류하지 않게 정리
        setTimeout(() => {
          preserveFsHandlesOnChange = false;
        }, 1000);
        showToast('파일 선택 및 쓰기 권한 확보 — 패치 시 원본이 직접 덮어씌워집니다.');
      } catch (err) {
        if (err?.name === 'AbortError') return;
        console.warn(err);
        showToast(err.message || '파일 선택에 실패했습니다.');
      }
    });

    fileInput.addEventListener('change', () => {
      setPatchMode('file');
      if (preserveFsHandlesOnChange) {
        preserveFsHandlesOnChange = false;
        const file = fileInput.files?.[0];
        if (file) showFileName(file);
        return;
      }
      clearFsHandles();
      const file = fileInput.files?.[0];
      if (file) showFileName(file);
      else loadLocalSourceFile(null);
    });

    zone.addEventListener('dragover', (e) => {
      if (patchMode !== 'file') return;
      e.preventDefault();
      zone.classList.add('drag-over');
    });

    zone.addEventListener('dragleave', () => {
      zone.classList.remove('drag-over');
    });

    zone.addEventListener('drop', (e) => {
      e.preventDefault();
      zone.classList.remove('drag-over');
      setPatchMode('file');
      clearFsHandles();
      const file = e.dataTransfer?.files?.[0];
      if (!file) return;
      const dt = new DataTransfer();
      dt.items.add(file);
      fileInput.files = dt.files;
      showFileName(file);
    });
  }

  function initPatchFolderUpload() {
    const form = $('#patch-form');
    if (!form) return;

    const openFsDirectory = async () => {
      try {
        const picked = await pickLocalDirectoryWithFsAccess();
        if (!picked) return;
        setPatchMode('folder');
        handleFolderInputChange(picked.files);
        setTimeout(() => {
          preserveFsHandlesOnChange = false;
        }, 1000);
        showToast(
          `폴더 권한 확보 · ${picked.files.length}개 소스 감지 — 패치 시 backup/ 생성 + 원본 덮어쓰기`
        );
      } catch (err) {
        if (err?.name === 'AbortError') return;
        console.warn(err);
        showToast(err.message || '폴더 선택에 실패했습니다.');
      }
    };

    // 폴더 모드 버튼 / 존 클릭 → FS API 우선
    $('#patch-mode-folder-btn')?.addEventListener('click', (e) => {
      if (!fsAccessSupported) return;
      e.preventDefault();
      e.stopPropagation();
      openFsDirectory();
    });

    $('#patch-folder-zone')?.addEventListener('click', (e) => {
      if (!fsAccessSupported) return;
      e.preventDefault();
      e.stopPropagation();
      openFsDirectory();
    });

    form.addEventListener(
      'change',
      (e) => {
        const target = e.target;
        if (!(target instanceof HTMLInputElement)) return;
        if (target.id !== 'folder-input' && target.id !== 'folder-input-zone') return;
        if (preserveFsHandlesOnChange) {
          preserveFsHandlesOnChange = false;
          handleFolderInputChange(target.files);
          return;
        }
        clearFsHandles();
        handleFolderInputChange(target.files);
      },
      true
    );
  }

  function initPatchModeToggle() {
    const form = $('#patch-form');
    if (!form) return;

    form.querySelectorAll('[data-patch-mode="file"]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        setPatchMode('file');
      });
    });

    setPatchMode('file');
  }

  function updatePatchPreview(audit) {
    if (!audit?.issues) return;
    const actionable = audit.issues.filter((i) => i.severity !== 'PASS');
    const failCount = actionable.filter((i) => i.severity === 'FAIL').length;

    const countEl = $('#patch-issue-count');
    const failEl = $('#patch-fail-count');
    if (countEl) countEl.textContent = `${actionable.length}건`;
    if (failEl) failEl.textContent = `${failCount}건`;
  }

  function initPatchForm() {
    $('#patch-select-all-toggle')?.addEventListener('change', (e) => {
      const checked = Boolean(e.target.checked);
      setAllFolderChecks(checked);
      showToast(
        checked
          ? '전체 선택됨 — Patch 시 스마트 자동 분류로 핵심 레이아웃만 주입합니다.'
          : '선택이 해제되었습니다. 주입할 파일을 체크하세요.'
      );
    });
    $('#btn-patch-select-all')?.addEventListener('click', () => {
      setAllFolderChecks(true);
      showToast('전체 선택됨 — Patch 시 스마트 자동 분류(모드 B)로 실행됩니다.');
    });
    $('#btn-patch-select-none')?.addEventListener('click', () => {
      setAllFolderChecks(false);
      showToast('선택이 해제되었습니다. 주입할 파일을 체크하세요.');
    });

    $('#patch-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      // 진단결과 탭 · /patch/result: 제자리 실행 (메인 홈은 home-local-patch-form 분리)

      const cmsType = $('#patch-cms-type')?.value || 'Gnuboard';
      const resultEl = $('#patch-result');
      const btn = $('#btn-patch');
      const btnLabel = btn?.querySelector('.btn-patch-label');
      const btnLoading = btn?.querySelector('.btn-patch-loading');

      const formData = new FormData();
      if (currentAuditId) formData.append('auditId', currentAuditId);
      if (currentAuditResult) {
        try {
          const compact = {
            targetUrl: currentAuditResult.targetUrl || currentAuditResult.url || '',
            parsed: currentAuditResult.parsed || null,
            issues: Array.isArray(currentAuditResult.issues)
              ? currentAuditResult.issues
                  .filter((i) => i && i.severity !== 'PASS')
                  .map((i) => ({
                    id: i.id,
                    code: i.code,
                    severity: i.severity,
                    title: i.title,
                    description: i.description || null,
                    suggestedFix: i.suggestedFix || null,
                  }))
              : [],
            scores: currentAuditResult.scores || null,
          };
          formData.append('auditResult', JSON.stringify(compact));
        } catch (err) {
          console.warn('[ReduePatch] auditResult serialize failed:', err);
        }
      }
      if (currentAuditResult?.targetUrl) {
        formData.append('baseUrl', currentAuditResult.targetUrl);
      }
      formData.append('cmsType', cmsType);
      formData.append('autoInject', 'true');
      formData.append('stream', 'true');
      let smartNote = '';

      if (patchMode === 'file') {
        const fileInput = $('#patch-file');
        const file = fileInput?.files?.[0];
        if (!file) {
          showToast('패치할 소스 파일 또는 .zip을 선택해주세요.');
          return;
        }
        formData.append('file', file);
        formData.append('filterSeoOnly', 'false');
        formData.append('selectionMode', 'smart');
      } else {
        const classification =
          patchTargetFolderFiles.length > 0
            ? { patchTargets: patchTargetFolderFiles }
            : classifyFolderFiles(selectedFolderFiles);
        const allTargets = classification.patchTargets || [];
        if (allTargets.length === 0) {
          showToast('HTML 마크업(<head>/<html>)이 있는 프론트 레이아웃 소스가 포함된 폴더를 선택해주세요.');
          return;
        }

        const checkedPaths = getCheckedFolderPaths();
        const boxes = document.querySelectorAll('.patch-file-check');
        const allChecked =
          boxes.length === 0 ||
          checkedPaths.length === 0 ||
          checkedPaths.length >= boxes.length;

        let filesToSend;
        if (allChecked) {
          // 모드 B: 전체 선택 → 레이아웃 후보만 업로드, 백엔드 스마트 분류(1~3)
          filesToSend = pickSmartUploadFiles(allTargets);
          formData.append('selectionMode', 'smart');
          smartNote = `스마트 모드: 목록 ${allTargets.length}개 중 업로드 후보 ${filesToSend.length}개 (LLM 대상 ≤3)`;
        } else {
          const want = new Set(checkedPaths);
          filesToSend = allTargets.filter((f) => want.has(f.webkitRelativePath || f.name));
          if (filesToSend.length === 0) {
            showToast('패치할 파일을 체크박스로 선택해주세요.');
            return;
          }
          formData.append('selectionMode', 'manual');
          formData.append(
            'selectedPaths',
            JSON.stringify(filesToSend.map((f) => f.webkitRelativePath || f.name))
          );
        }

        filesToSend.forEach((file) => {
          formData.append('files', file, file.webkitRelativePath || file.name);
        });
        formData.append(
          'filterSeoOnly',
          filesToSend.some((f) => isSeoRelatedFile(f.webkitRelativePath || f.name)) ? 'true' : 'false'
        );
      }

      btn.disabled = true;
      btnLabel?.classList.add('hidden');
      btnLoading?.classList.remove('hidden');
      if (btnLoading) btnLoading.textContent = '진행 중...';
      resultEl?.classList.add('hidden');
      hideLocalDownloadButtons();
      setLocalPatchStatus('analyzing');
      resetLocalProgress();
      appendLocalConsole('패치 작업 시작 — 백업 → 스마트 스캔 → AI 주입', 'info');
      if (smartNote) appendLocalConsole(smartNote, 'info');
      renderLocalDiffViewer('', {
        emptyMessage: '원본 백업 후 AI가 SEO/GEO/Schema를 자동 진단·주입하는 중입니다...',
        headerLabel: 'SEO Auto-Inject Diff',
      });

      try {
        const res = await fetch(`${API_BASE}/patch/generate`, {
          method: 'POST',
          body: formData,
          headers: { Accept: 'text/event-stream' },
        });

        const parsed = await parseSsePatchResponse(res, {
          onProgress: (event) => {
            const pct = event.progress != null ? event.progress : 0;
            setLocalProgress(pct, stageLabelFromProgress(event), event.message || '');
            appendLocalConsole(event.message || JSON.stringify(event), event.status || 'info', event.time);
          },
        });

        const data = parsed.data || {};
        if (parsed.type === 'error' || data.error) {
          const details = data.details || {};
          const issueCount = details.issueCount ?? data.issueCount ?? 0;
          const failCount =
            details.failCount ??
            (details.detectedIssues || []).filter((i) => i.severity === 'FAIL').length;
          updateLocalIssueCounts(issueCount, failCount, {
            scannedFileCount: details.scannedFileCount,
            patchedFileCount: details.patchedFileCount || 0,
            backupStatus: details.backupStatus || (details.backupZipUrl ? 'ok' : '—'),
          });
          if (details.backupZipUrl || details.bundleZipUrl || details.patchFileDownloadUrl || details.patchedFileDownloadUrl) {
            wireLocalDownloadButtons(details);
          }
          setLocalProgress(100, '오류', data.message || 'Patch 생성 실패');
          appendLocalConsole(data.message || 'Patch 생성 실패', 'error');
          const err = new Error(data.message || 'Patch 생성 실패');
          err.code = data.code;
          err.details = details;
          throw err;
        }

        const issueCount = data.issueCount ?? (data.targetIssues || []).length;
        const failCount =
          data.failCount ??
          (data.detectedIssues || []).filter((i) => i.severity === 'FAIL').length;

        setLocalProgress(100, '[4/4] 완료', data.message || '패치 작업이 완료되었습니다.');
        appendLocalConsole(
          `완료 — 이슈 ${issueCount}건 · 주입 ${data.patchedFileCount || 0}파일 · 대상 ${data.targetFileCount || 0}`,
          'ok'
        );

        // File System Access: backup/ 생성 후 원본 파일명으로 덮어쓰기
        let localWriteSummary = { ok: false, applied: [], backups: [], backupArtifacts: [] };
        if (
          data.status !== 'COMPLETED_NO_ISSUES' &&
          Array.isArray(data.localWriteFiles) &&
          data.localWriteFiles.length > 0 &&
          (fsFileHandle || fsDirHandle || fsFileHandleMap.size > 0)
        ) {
          setLocalProgress(98, '로컬 반영', 'backup/ 생성 및 원본 덮어쓰기 중...');
          appendLocalConsole(
            '로컬 File System Access — backup/ 저장 후 원본 파일명 그대로 덮어쓰기',
            'info'
          );
          try {
            localWriteSummary = await applyLocalDirectOverwrite(
              data.localWriteFiles,
              data.backupFiles || []
            );
          } catch (writeErr) {
            console.warn('[FS Access] applyLocalDirectOverwrite threw', writeErr);
            localWriteSummary = {
              ok: false,
              applied: [],
              backups: [],
              backupArtifacts: [],
              errors: [writeErr.message || String(writeErr)],
            };
            appendLocalConsole(
              `로컬 반영 중 예외: ${writeErr.message || writeErr}`,
              'error'
            );
          }
          data.localWriteSummary = localWriteSummary;
          if (localWriteSummary.ok) {
            const doneMsg =
              `로컬 반영 성공: ${localWriteSummary.applied.join(', ')}` +
              (localWriteSummary.backups?.length
                ? ` · 백업 ${localWriteSummary.backups.join(', ')}`
                : '');
            setLocalProgress(
              100,
              '로컬 반영 완료',
              `backup/ 생성 및 원본 덮어쓰기 완료 (${localWriteSummary.applied.join(', ')})`
            );
            appendLocalConsole(doneMsg, 'ok');
          } else if (localWriteSummary.errors?.length) {
            setLocalProgress(
              100,
              '로컬 반영',
              'Direct Write 미완료 — 다운로드 Fallback을 사용하세요.'
            );
            appendLocalConsole(
              `로컬 반영 실패 — 다운로드 버튼으로 수정본/백업을 받으세요. (${localWriteSummary.errors[0]})`,
              'warn'
            );
          } else {
            setLocalProgress(100, '[4/4] 완료', data.message || '패치 작업이 완료되었습니다.');
          }
        } else if (
          data.status !== 'COMPLETED_NO_ISSUES' &&
          Array.isArray(data.localWriteFiles) &&
          data.localWriteFiles.length > 0
        ) {
          setLocalProgress(100, '[4/4] 완료', data.message || '패치 작업이 완료되었습니다.');
          appendLocalConsole(
            '로컬 파일 핸들 없음 — 다운로드 Fallback(수정본/백업/번들/patch)을 사용하세요.',
            'info'
          );
        }

        const backupReady =
          data.backupStatus === 'ok' ||
          Boolean(data.backupZipUrl) ||
          (localWriteSummary.backups || []).length > 0 ||
          (data.backupFiles || []).length > 0;

        const primaryBase =
          data.localWriteFiles?.[0]?.basename ||
          data.patchedFilenames?.[0] ||
          (data.originalFilename || '').split(/[/\\]/).pop() ||
          'file';

        updateLocalIssueCounts(issueCount, failCount, {
          scannedFileCount: data.scannedFileCount,
          patchedFileCount: data.patchedFileCount || 0,
          backupStatus: backupReady ? 'ok' : data.backupStatus || '—',
          localWriteMessage: localWriteSummary.ok
            ? `로컬 backup/ 폴더 생성 완료 및 ${(localWriteSummary.applied || [primaryBase]).join(', ')} 덮어쓰기 완료`
            : localWriteSummary.errors?.length
              ? `Direct Write 미지원/실패 — 다운로드 Fallback을 사용하세요.`
              : '',
        });

        resultEl.innerHTML = renderPatchResult(data);
        resultEl.classList.remove('hidden');
        bindCopyButtons(resultEl);

        const targetName = primaryBase;
        setLocalTargetPath(
          localWriteSummary.ok
            ? `${targetName} (로컬 직접 수정됨)`
            : data.originalFilename || data.files?.[0]?.relativePath || localSourcePath || targetName
        );

        // 항상 다운로드 버튼 노출 (로컬 직접 저장 성공 시에도 Fallback 유지)
        const wiredCount = wireLocalDownloadButtons(data);
        if (wiredCount === 0 && data.status !== 'COMPLETED_NO_ISSUES') {
          appendLocalConsole('다운로드 URL이 비어 있습니다. 서버 응답을 확인하세요.', 'warn');
        }

        if (data.status === 'COMPLETED_NO_ISSUES') {
          renderLocalDiffViewer('', {
            emptyMessage: data.message || '패치할 SEO 이슈가 없습니다.',
            headerLabel: `SEO Auto-Inject Diff — ${targetName}`,
          });
          setLocalPatchStatus('success');
          showToast(data.message || '진단된 SEO 이슈가 없습니다.');
        } else {
          renderLocalDiffViewer(data.gitUnifiedDiff || '', {
            emptyMessage: '생성된 Diff가 없습니다.',
            headerLabel: `SEO Auto-Inject Diff — ${targetName} (Before / After)`,
          });
          setLocalPatchStatus('success');

          showToast(
            localWriteSummary.ok
              ? `로컬 직접 수정 완료: ${localWriteSummary.applied.join(', ')}`
              : issueCount > 0
                ? `${issueCount}건 감지 · ${data.patchedFileCount || 1}파일 주입 완료`
                : 'Patch 파일이 생성되었습니다.'
          );
        }
      } catch (err) {
        setLocalPatchStatus('error');
        showToast(err.message);
        appendLocalConsole(err.message || '패치 생성에 실패했습니다.', 'error');
        renderLocalDiffViewer('', {
          emptyMessage: err.message || '패치 생성에 실패했습니다.',
          headerLabel: 'SEO Auto-Inject Diff',
        });
      } finally {
        btn.disabled = false;
        btnLabel?.classList.remove('hidden');
        btnLoading?.classList.add('hidden');
        if (btnLoading) btnLoading.textContent = '생성 중...';
        hideLocalProgress();
      }
    });
  }

  /* ─── Remote FTP/SFTP Mode ─── */

  const STEP_LABELS = {
    connect: '접속',
    list: '스캔',
    download: '다운로드',
    local_backup: '로컬백업',
    remote_backup: '원격백업',
    inject: 'DOM주입',
    upload: '업로드',
    complete: '완료',
    notice: '안내',
    info: '안내',
    rollback: '롤백',
    error: '오류',
  };

  const NO_ISSUES_GUIDE_MSG =
    '[안내] 진단된 SEO 이슈가 없습니다. (모든 항목이 최적화 상태입니다.)';

  function isCompletedNoIssuesPayload(data) {
    if (!data || typeof data !== 'object') return false;
    return (
      data.status === 'COMPLETED_NO_ISSUES' ||
      data.status === 'SUCCESS_NO_ISSUES' ||
      data.code === 'COMPLETED_NO_ISSUES' ||
      data.code === 'NO_TARGET_ISSUES'
    );
  }

  function isNoIssuesError(errOrData) {
    if (!errOrData) return false;
    const code = errOrData.code || '';
    const msg = String(errOrData.message || errOrData || '');
    return (
      code === 'NO_TARGET_ISSUES' ||
      code === 'COMPLETED_NO_ISSUES' ||
      /패치할 이슈가 없습니다/.test(msg)
    );
  }

  function setRemoteProgress(progress, text, { current, total } = {}) {
    const wrap = $('#remote-progress');
    const fill = $('#remote-progress-fill');
    const percentEl = $('#remote-progress-percent');
    const textEl = $('#remote-progress-text');

    const pct = Math.max(0, Math.min(100, Number(progress) || 0));
    let label = text || '진행 중...';
    if (Number.isFinite(current) && Number.isFinite(total) && total > 0) {
      label = `${label} · ${current}/${total}`;
      remoteProgressCurrent = current;
      remoteProgressTotal = total;
    }

    if (wrap) {
      wrap.classList.remove('hidden');
      if (fill) fill.style.width = `${pct}%`;
      if (percentEl) percentEl.textContent = `${pct}%`;
      if (textEl) textEl.textContent = label;
    }

    // /patch/result 공통 진행 UI
    const fillMain = $('#remote-patch-progress-fill-main');
    const percentMain = $('#remote-patch-progress-percent-main');
    const stageMain = $('#remote-patch-progress-stage');
    const textMain = $('#remote-patch-progress-text-main');
    if (fillMain) fillMain.style.width = `${pct}%`;
    if (percentMain) percentMain.textContent = `${pct}%`;
    if (stageMain) stageMain.textContent = label;
    if (textMain) textMain.textContent = label;
  }

  function hideRemoteProgress() {
    const wrap = $('#remote-progress');
    if (wrap) wrap.classList.add('hidden');
  }

  function normalizeWorkMode(mode) {
    const m = String(mode || '').toLowerCase();
    if (m === 'ftp' || m === 'sftp' || m === 'remote') return 'remote';
    return 'local';
  }

  function setWorkMode(mode) {
    workMode = normalizeWorkMode(mode);

    document.querySelectorAll('[data-patch-workmode]').forEach((btn) => {
      const btnMode = normalizeWorkMode(btn.dataset.patchWorkmode);
      const active = btnMode === workMode;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    });

    const localPanel = $('#patch-workmode-local');
    const remotePanel = $('#patch-workmode-remote');

    if (localPanel) {
      localPanel.classList.toggle('patch-workmode-panel--inactive', workMode !== 'local');
      localPanel.setAttribute('aria-hidden', workMode !== 'local' ? 'true' : 'false');
    }
    if (remotePanel) {
      remotePanel.classList.toggle('patch-workmode-panel--inactive', workMode !== 'remote');
      remotePanel.setAttribute('aria-hidden', workMode !== 'remote' ? 'true' : 'false');
    }

    // 결과 페이지 URL 쿼리와 탭 동기화
    if (document.body?.dataset?.page === 'patch-result') {
      try {
        const url = new URL(window.location.href);
        url.searchParams.set('mode', workMode === 'remote' ? 'ftp' : 'local');
        window.history.replaceState({}, '', url);
      } catch {
        /* ignore */
      }
    }
  }

  function initWorkModeToggle() {
    document.querySelectorAll('[data-patch-workmode]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        setWorkMode(btn.dataset.patchWorkmode);
      });
    });
    if (document.body?.dataset?.page === 'patch-result') {
      try {
        const mode = new URLSearchParams(window.location.search).get('mode');
        if (mode) {
          setWorkMode(mode);
          return;
        }
      } catch {
        /* ignore */
      }
    }
    setWorkMode('local');
  }

  function getRemoteFormValues() {
    const protocol =
      document.querySelector('input[name="remote-protocol"]:checked')?.value || 'sftp';
    return {
      protocol,
      host: ($('#remote-host')?.value || '').trim(),
      port: Number($('#remote-port')?.value) || (protocol === 'ftp' ? 21 : 22),
      username: ($('#remote-username')?.value || '').trim(),
      password: $('#remote-password')?.value || '',
      targetDirectory: ($('#remote-target-dir')?.value || '/').trim() || '/',
      cmsType: $('#remote-cms-type')?.value || 'Gnuboard',
    };
  }

  function setRemoteConnStatus(status, text) {
    const el = $('#remote-conn-status');
    if (el) {
      el.dataset.status = status;
      const textEl = el.querySelector('.remote-conn-text');
      if (textEl) textEl.textContent = text;
    }

    const host = ($('#remote-host')?.value || '').trim() || 'remote-host';
    const protocol =
      document.querySelector('input[name="remote-protocol"]:checked')?.value || 'sftp';
    if (status === 'success') {
      setRemoteFtpConnIndicator('success', `● Connected to ${protocol}://${host}`);
      setRemoteFtpStatus('success', '접속됨');
    } else if (status === 'info' || status === 'notice') {
      setRemoteFtpConnIndicator('info', `● ${text || '패치할 이슈 없음'}`);
      setRemoteFtpStatus('info', text || '패치할 이슈 없음');
    } else if (status === 'testing') {
      setRemoteFtpConnIndicator('testing', `● Connecting to ${protocol}://${host}...`);
      setRemoteFtpStatus('verified', '접속 중');
    } else if (status === 'error') {
      setRemoteFtpConnIndicator('error', `● Connection failed (${host})`);
      setRemoteFtpStatus('error', '접속 실패');
    } else {
      setRemoteFtpConnIndicator('idle', '● Disconnected');
      setRemoteFtpStatus('idle', '대기');
    }
  }

  function updateRemoteCounters({ backupCount, targetCount } = {}) {
    if (typeof backupCount === 'number') {
      remoteBackupCount = backupCount;
      const el = $('#remote-backup-count');
      if (el) el.textContent = String(backupCount);
    }
    if (typeof targetCount === 'number') {
      remoteTargetCount = targetCount;
      const el = $('#remote-target-count');
      if (el) el.textContent = `${targetCount}개`;
    }
  }

  function syncRemoteSummaryStats({
    scanned,
    issues,
    patched,
    fail,
    backupLabel,
  } = {}) {
    const setText = (sel, val) => {
      const el = $(sel);
      if (el && val != null) el.textContent = String(val);
    };
    setText('#remote-scanned-count', scanned);
    setText('#remote-issue-count', issues);
    setText('#remote-patched-count', patched);
    setText('#remote-fail-count', fail);

    const chip = $('#remote-scan-summary-chip');
    if (chip) {
      chip.textContent = `스캔 ${scanned ?? '—'} · 이슈 ${issues ?? '—'} · 주입 ${patched ?? '—'}`;
    }
    if (backupLabel) {
      const backupChip = $('#remote-backup-status-chip');
      if (backupChip) backupChip.textContent = backupLabel;
    }
  }

  function hideRemoteDownloadButtons() {
    [
      '#btnRemoteDownloadPatched',
      '#btnRemoteDownloadBackup',
      '#btnRemoteDownloadBundle',
      '#btnRemoteDownloadPatchFile',
    ].forEach((sel) => {
      const btn = $(sel);
      if (!btn) return;
      btn.classList.add('hidden');
      btn.removeAttribute('href');
    });
  }

  function wireRemoteDownloadButtons(data = {}) {
    const setBtn = (sel, url, downloadName, label) => {
      const btn = $(sel);
      if (!btn || !url) return false;
      btn.href = url;
      if (downloadName) btn.setAttribute('download', downloadName);
      if (label) btn.textContent = label;
      btn.classList.remove('hidden');
      return true;
    };

    hideRemoteDownloadButtons();
    let wired = 0;
    if (setBtn('#btnRemoteDownloadPatchFile', data.patchFileDownloadUrl, undefined, 'Git Patch 다운로드(.patch)')) {
      wired += 1;
    }
    if (
      setBtn(
        '#btnRemoteDownloadBackup',
        data.localBackupDirUrl ? `${data.localBackupDirUrl}` : null,
        undefined,
        '원본 백업 열기'
      )
    ) {
      wired += 1;
    }
    // 원격은 수정본 zip/번들이 없을 수 있음 — 있으면 연결
    if (setBtn('#btnRemoteDownloadPatched', data.patchedZipUrl || data.patchedDownloadUrl, undefined, '수정본(.zip)')) {
      wired += 1;
    }
    if (setBtn('#btnRemoteDownloadBundle', data.bundleDownloadUrl, undefined, '통합번들')) {
      wired += 1;
    }
    return wired;
  }

  function setRemoteTargetPath(text) {
    const el = $('#remotePatchTargetPath');
    if (el) el.textContent = text || '대기 중';
  }

  function normalizeRemoteFileEntry(file, targetDirectory = '/') {
    if (typeof file === 'string') {
      const name = file.split('/').pop() || file;
      const path = file.startsWith('/')
        ? file
        : `${String(targetDirectory).replace(/\/$/, '')}/${file}`;
      return { name, path, status: 'pending' };
    }

    const name = file.name || file.filename || String(file.path || '').split('/').pop() || 'unknown';
    let path = file.path || file.remotePath || '';
    if (!path) {
      const base = String(targetDirectory || '/').replace(/\/$/, '') || '';
      path = `${base}/${name}`.replace(/\/+/g, '/');
    }
    return {
      name,
      path,
      status: file.status || 'pending',
    };
  }

  function renderRemoteFileList(files = remoteTargetFiles) {
    const listEl = $('#remote-file-list');
    const titleEl = $('#remote-file-list-title');
    if (!listEl) return;

    const count = files.length;
    if (titleEl) {
      titleEl.textContent = `📂 패치 대상 파일 목록 (${count}개)`;
    }

    if (!count) {
      listEl.innerHTML =
        '<div class="remote-file-empty">접속 테스트 후 스캔된 패치 대상 파일이 여기에 표시됩니다.</div>';
      return;
    }

    listEl.innerHTML = files
      .map((file, index) => {
        const status = file.status || 'pending';
        const label = FILE_STATUS_LABELS[status] || status;
        return `
          <div class="remote-file-item" data-file-index="${index}" data-file-name="${escapeHtml(file.name)}" data-status="${escapeHtml(status)}">
            <code class="remote-file-path" title="${escapeHtml(file.path)}">${escapeHtml(file.path)}</code>
            <span class="remote-file-status" data-status="${escapeHtml(status)}">[${escapeHtml(label)}]</span>
          </div>`;
      })
      .join('');
  }

  function setRemoteFileListFromScan(data, targetDirectory) {
    const dir = data.targetDirectory || targetDirectory || '/';
    let source = [];

    if (Array.isArray(data.files) && data.files.length) {
      source = data.files;
    } else if (Array.isArray(data.sampleFiles) && data.sampleFiles.length) {
      source = data.sampleFiles;
    } else if (Array.isArray(data.entries)) {
      source = data.entries.filter((e) => e.type === 'file');
    }

    // SEO/패치 가능 파일 우선, 없으면 전체 파일
    const patchable = source.filter((f) => {
      if (typeof f === 'string') return true;
      return f.isPatchable === true || f.isSeoRelated === true;
    });
    const chosen = patchable.length > 0 ? patchable : source;

    remoteTargetFiles = chosen.map((f) => normalizeRemoteFileEntry(f, dir));
    updateRemoteCounters({ targetCount: remoteTargetFiles.length });
    renderRemoteFileList(remoteTargetFiles);
  }

  function updateRemoteFileStatus(fileName, status) {
    if (!fileName) return;
    const base = String(fileName).split(/[/\\]/).pop();
    let changed = false;

    remoteTargetFiles = remoteTargetFiles.map((file) => {
      const match =
        file.name === fileName ||
        file.name === base ||
        file.path === fileName ||
        file.path.endsWith(`/${base}`);
      if (!match) return file;
      changed = true;
      return { ...file, status };
    });

    if (!changed) return;

    // DOM만 부분 갱신
    const listEl = $('#remote-file-list');
    if (!listEl) {
      renderRemoteFileList();
      return;
    }

    listEl.querySelectorAll('.remote-file-item').forEach((item) => {
      const name = item.dataset.fileName;
      const file = remoteTargetFiles.find((f) => f.name === name);
      if (!file) return;
      item.dataset.status = file.status;
      const badge = item.querySelector('.remote-file-status');
      if (badge) {
        badge.dataset.status = file.status;
        badge.textContent = `[${FILE_STATUS_LABELS[file.status] || file.status}]`;
      }
    });
  }

  function resetRemoteFileStatuses(status = 'pending') {
    remoteTargetFiles = remoteTargetFiles.map((f) => ({ ...f, status }));
    renderRemoteFileList();
  }

  function clearRemoteLogs() {
    const timeline = $('#remote-log-timeline');
    if (timeline) {
      timeline.innerHTML =
        '<div class="remote-log-empty">접속 테스트 또는 원격 주입을 실행하면 실시간 로그가 표시됩니다.</div>';
    }
    remoteConsoleLines = ['$ waiting for remote patch job...'];
    renderRemoteConsole();
    const consoleEl = $('#remote-patch-console');
    if (consoleEl) consoleEl.innerHTML = '';
  }

  function appendRemoteLog(event) {
    const timeline = $('#remote-log-timeline');
    const step = event.step || 'info';
    const status = event.status || 'info';
    const time = event.timestamp
      ? new Date(event.timestamp).toLocaleTimeString('ko-KR', { hour12: false })
      : '';

    const consolePrefix =
      status === 'error' ? '[ERR]' : status === 'success' ? '[OK]' : status === 'running' ? '[..]' : '[i]';
    appendRemoteConsoleLine(
      `${consolePrefix} ${time ? `${time} ` : ''}${STEP_LABELS[step] || step}: ${event.message || ''}${
        event.file ? ` (${event.file})` : ''
      }`
    );

    if (
      step === 'remote_backup' ||
      step === 'local_backup' ||
      /backup|백업/i.test(event.message || '')
    ) {
      const backupMsg = event.message || event.backupPath || event.path || '';
      if (backupMsg) {
        setRemoteFtpBackupWarning(`Backup Created: ${backupMsg}`, 'ready');
      }
    }

    if (!timeline) return;

    const empty = timeline.querySelector('.remote-log-empty');
    if (empty) empty.remove();

    const item = document.createElement('div');
    item.className = 'remote-log-item';
    item.dataset.status = status;
    item.dataset.step = step;

    item.innerHTML = `
      <span class="remote-log-step">${escapeHtml(STEP_LABELS[step] || step)}</span>
      <div class="remote-log-body">
        <div class="remote-log-msg">${escapeHtml(event.message || '')}</div>
        <span class="remote-log-meta">${escapeHtml(time)}${event.file ? ` · ${escapeHtml(event.file)}` : ''}</span>
      </div>`;

    timeline.appendChild(item);
    timeline.scrollTop = timeline.scrollHeight;

    // 파일 상태 태그 연동
    if (event.file) {
      if (status === 'running') updateRemoteFileStatus(event.file, 'running');
      else if (step === 'complete' && status === 'success') updateRemoteFileStatus(event.file, 'done');
      else if (step === 'upload' && status === 'success') updateRemoteFileStatus(event.file, 'done');
      else if (status === 'error' || step === 'error') updateRemoteFileStatus(event.file, 'error');
      else if (status === 'info' && /건너뜀|변경 사항 없음/.test(event.message || '')) {
        updateRemoteFileStatus(event.file, 'skipped');
      }
    }

    if (step === 'list' && Array.isArray(event.files) && event.files.length) {
      const dir = getRemoteFormValues().targetDirectory;
      remoteTargetFiles = event.files.map((f) =>
        normalizeRemoteFileEntry(typeof f === 'string' ? f : f, dir)
      );
      updateRemoteCounters({ targetCount: remoteTargetFiles.length });
      renderRemoteFileList();
    } else if (step === 'list' && typeof event.fileCount === 'number') {
      updateRemoteCounters({ targetCount: event.fileCount });
    }

    if (step === 'remote_backup' && status === 'success') {
      updateRemoteCounters({ backupCount: remoteBackupCount + 1 });
    }

    if (typeof event.progress === 'number') {
      setRemoteProgress(event.progress, event.message || STEP_LABELS[step] || '진행 중', {
        current: event.current,
        total: event.total,
      });
    } else if (status === 'running' && remoteProgressTotal > 0) {
      const pct = Math.min(
        99,
        Math.round((remoteProgressCurrent / remoteProgressTotal) * 100)
      );
      setRemoteProgress(pct, event.message || STEP_LABELS[step] || '진행 중', {
        current: remoteProgressCurrent,
        total: remoteProgressTotal,
      });
    }
    if (step === 'complete' && typeof event.backupCount === 'number') {
      updateRemoteCounters({
        backupCount: event.backupCount,
        targetCount: event.patchedCount ?? remoteTargetCount,
      });
    }
  }

  function initRemoteProtocolPortSync() {
    document.querySelectorAll('input[name="remote-protocol"]').forEach((radio) => {
      radio.addEventListener('change', () => {
        const portEl = $('#remote-port');
        if (!portEl) return;
        const proto = radio.value;
        const current = Number(portEl.value);
        if (proto === 'ftp' && (current === 22 || !current)) portEl.value = '21';
        if (proto === 'sftp' && (current === 21 || !current)) portEl.value = '22';
        remoteConnected = false;
        setRemoteConnStatus('idle', '미접속');
      });
    });

    ['remote-host', 'remote-port', 'remote-username', 'remote-password', 'remote-target-dir'].forEach((id) => {
      $(`#${id}`)?.addEventListener('input', () => {
        remoteConnected = false;
        setRemoteConnStatus('idle', '미접속');
      });
    });
  }

  async function testRemoteConnection() {
    const values = getRemoteFormValues();
    const btn = $('#btn-remote-test');
    const label = btn?.querySelector('.btn-remote-test-label');
    const loading = btn?.querySelector('.btn-remote-test-loading');

    if (!values.host || !values.username || !values.password) {
      showToast('호스트, Username, Password를 모두 입력해주세요.');
      return;
    }

    btn.disabled = true;
    label?.classList.add('hidden');
    loading?.classList.remove('hidden');
    setRemoteConnStatus('testing', '접속 테스트 중...');
    appendRemoteLog({
      step: 'connect',
      status: 'running',
      message: `${values.protocol.toUpperCase()}://${values.host}:${values.port} 접속 테스트...`,
      timestamp: new Date().toISOString(),
    });

    try {
      // 전용 FTP/SFTP 엔드포인트 (프로토콜별 alias 포함)
      const endpoint =
        values.protocol === 'ftp'
          ? `${API_BASE}/ftp/test`
          : `${API_BASE}/sftp/connect`;

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(values),
      });

      let data = {};
      try {
        data = await res.json();
      } catch {
        throw new Error(`서버 응답을 해석할 수 없습니다. (HTTP ${res.status})`);
      }

      if (!res.ok || data.error || data.ok === false) {
        throw new Error(data.message || `접속 실패 (HTTP ${res.status})`);
      }

      const success =
        res.status === 200 &&
        (data.status === 'success' || data.ok === true || data.connected === true);

      if (!success) {
        throw new Error(data.message || '접속 실패');
      }

      remoteConnected = true;
      setRemoteConnStatus('success', '접속 성공');
      updateRemoteCounters({ backupCount: 0 });
      setRemoteFileListFromScan(data, values.targetDirectory);

      appendRemoteLog({
        step: 'connect',
        status: 'success',
        message: data.message || '접속 성공',
        timestamp: new Date().toISOString(),
        fileCount: remoteTargetFiles.length,
      });

      const dirCount = data.directoryCount ?? (data.directories || []).length;
      const fileCount = data.fileCount ?? (data.files || []).length;
      appendRemoteLog({
        step: 'list',
        status: 'success',
        message: `경로 확인: ${data.targetDirectory || values.targetDirectory} · 전체 파일 ${fileCount}개 / 폴더 ${dirCount}개 · 패치 대상 ${remoteTargetFiles.length}개`,
        timestamp: new Date().toISOString(),
        fileCount: remoteTargetFiles.length,
      });

      showToast(`원격 접속 성공 · 패치 대상 ${remoteTargetFiles.length}개 파일`);
    } catch (err) {
      remoteConnected = false;
      const failMsg = /host|port|connect|timeout|접속|econn|enotfound|auth|login/i.test(
        String(err.message || '')
      )
        ? 'FTP 접속 실패: 호스트/포트 정보를 확인하세요'
        : err.message || '접속 실패';
      setRemoteConnStatus('error', '접속 실패');
      appendRemoteLog({
        step: 'error',
        status: 'error',
        message: failMsg,
        progress: 0,
        timestamp: new Date().toISOString(),
      });
      showToast(failMsg);
    } finally {
      btn.disabled = false;
      label?.classList.remove('hidden');
      loading?.classList.add('hidden');
    }
  }

  function renderRemoteNoIssuesResult(data = {}) {
    const msg =
      data.message ||
      '진단된 SEO 이슈가 없습니다. (모든 항목이 최적화 상태입니다.)';
    return `
      <div class="patch-success">
        <div class="patch-success-icon">✓</div>
        <strong>SEO 최적화 완료 상태</strong>
        <p class="patch-success-meta">${escapeHtml(msg)}</p>
        <p class="remote-rescan-note">
          패치할 WARN/FAIL 항목이 없어 원격 주입을 건너뛰었습니다. 필요 시 재검사로 최신 상태를 확인하세요.
        </p>
        <button type="button" class="btn-remote-rescan" id="btn-remote-rescan">
          🔄 SEO 재검사 실행
        </button>
      </div>`;
  }

  function renderRemotePatchResult(data) {
    if (isCompletedNoIssuesPayload(data)) {
      return renderRemoteNoIssuesResult(data);
    }

    const diff = data.gitUnifiedDiff || '';
    const diffPreview = diff.length > 4000 ? `${diff.slice(0, 4000)}\n... (이하 생략)` : diff;
    const diffId = `remote-diff-${Date.now()}`;
    const remoteBackupLabel = data.remoteBackupDirName
      ? `${data.remoteBackupDirName}/`
      : data.remoteBackupDir || 'backup_*/';
    const remoteBackupPath =
      data.remoteBackupDir ||
      (data.targetDirectory
        ? `${String(data.targetDirectory).replace(/\/$/, '')}/${remoteBackupLabel}`
        : remoteBackupLabel);
    const commitMessage =
      data.commitMessage ||
      `fix(seo): remote ${String(data.protocol || 'ftp').toUpperCase()} auto-inject (${data.patchedFileCount || 0} files)`;
    const primaryName =
      (data.uploaded && data.uploaded[0] && data.uploaded[0].file) || 'remote-files';

    const downloadGrid = `
      <div class="report-download-grid">
        ${
          data.patchFileDownloadUrl
            ? `<a class="report-dl-card git" href="${escapeHtml(data.patchFileDownloadUrl)}" download>
          <span class="report-dl-type">Git Patch</span>
          <span class="report-dl-desc">Git Patch 다운로드(.patch)</span>
          <span class="report-dl-action">다운로드 →</span>
        </a>`
            : ''
        }
        ${
          data.localBackupDirUrl
            ? `<a class="report-dl-card" href="${escapeHtml(data.localBackupDirUrl)}">
          <span class="report-dl-type">Backup</span>
          <span class="report-dl-desc">로컬 원본 백업</span>
          <span class="report-dl-action">열기 →</span>
        </a>`
            : `<div class="report-dl-card">
          <span class="report-dl-type">Backup</span>
          <span class="report-dl-desc">원격 ${escapeHtml(remoteBackupLabel)}</span>
          <span class="report-dl-action">자동 저장됨</span>
        </div>`
        }
        ${
          data.patchedZipUrl || data.patchedDownloadUrl
            ? `<a class="report-dl-card patched" href="${escapeHtml(
                data.patchedZipUrl || data.patchedDownloadUrl
              )}" download>
          <span class="report-dl-type">ZIP</span>
          <span class="report-dl-desc">수정본 다운로드(.zip)</span>
          <span class="report-dl-action">다운로드 →</span>
        </a>`
            : ''
        }
        ${
          data.bundleDownloadUrl
            ? `<a class="report-dl-card bundle" href="${escapeHtml(data.bundleDownloadUrl)}" download>
          <span class="report-dl-type">Bundle</span>
          <span class="report-dl-desc">통합 번들 다운로드(.zip)</span>
          <span class="report-dl-action">다운로드 →</span>
        </a>`
            : ''
        }
      </div>`;

    return `
      <div class="patch-success">
        <div class="patch-success-icon">✓</div>
        <strong>AI 자동 주입 Patch 완료 · 원격 파일 주입 성공</strong>
        <p class="patch-success-meta">
          서버 백업 완료 (원격 ${escapeHtml(remoteBackupPath)} 생성)
        </p>
        <p class="patch-success-meta">
          ${escapeHtml(String(data.protocol || '').toUpperCase())} ·
          패치 ${data.patchedFileCount || 0}개 ·
          백업 ${data.backupCount || 0}개 ·
          실패 ${data.failedFileCount || 0}개
        </p>
        ${downloadGrid}
        <div class="remote-result-actions">
          <button type="button" class="btn-copy-sm" id="btn-remote-rollback">백업으로 원격 롤백</button>
        </div>
        <button type="button" class="btn-remote-rescan" id="btn-remote-rescan">
          🔄 SEO 재검사 실행
        </button>
        <p class="remote-rescan-note">
          주입이 반영된 사이트를 다시 진단해 점수·WARN 해결 여부와 리포트를 즉시 갱신합니다.
        </p>
        <div class="patch-commit-box">
          <span class="patch-commit-label">Commit message</span>
          <code class="patch-commit-msg" id="${diffId}-commit">${escapeHtml(commitMessage)}</code>
          <button type="button" class="btn-copy-sm" data-copy-target="${diffId}-commit">복사</button>
        </div>
        <div class="patch-diff-box">
          <div class="patch-diff-header">
            <span>Git Unified Diff — ${escapeHtml(primaryName)} (Before / After)</span>
            <button type="button" class="btn-copy-sm" data-copy-target="${diffId}">Diff 복사</button>
          </div>
          <div class="patch-diff-viewer" id="${diffId}">${formatDiffHtml(diffPreview)}</div>
        </div>
      </div>`;
  }

  async function parseSseStream(response, { onLog, onResult, onError }) {
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      const chunks = buffer.split('\n\n');
      buffer = chunks.pop() || '';

      for (const chunk of chunks) {
        if (!chunk.trim()) continue;
        let eventName = 'message';
        const dataLines = [];
        for (const line of chunk.split('\n')) {
          if (line.startsWith('event:')) eventName = line.slice(6).trim();
          else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
        }
        if (!dataLines.length) continue;
        let payload;
        try {
          payload = JSON.parse(dataLines.join('\n'));
        } catch {
          continue;
        }
        if (eventName === 'log') onLog?.(payload);
        else if (eventName === 'result') onResult?.(payload);
        else if (eventName === 'error') onError?.(payload);
      }
    }
  }

  async function executeRemotePatch() {
    const values = getRemoteFormValues();
    const btn = $('#btn-remote-execute');
    const label = btn?.querySelector('.btn-remote-label');
    const loading = btn?.querySelector('.btn-remote-loading');
    const resultEl = $('#remote-patch-result');

    if (!values.host || !values.username || !values.password) {
      showToast('호스트, Username, Password를 모두 입력해주세요.');
      return;
    }

    btn.disabled = true;
    $('#btn-remote-test') && ($('#btn-remote-test').disabled = true);
    label?.classList.add('hidden');
    loading?.classList.remove('hidden');
    resultEl?.classList.add('hidden');
    lastRemoteResult = null;
    remoteProgressCurrent = 0;
    remoteProgressTotal = remoteTargetFiles.length || 0;
    updateRemoteCounters({ backupCount: 0 });
    syncRemoteSummaryStats({ scanned: '—', issues: '—', patched: '—', fail: '—', backupLabel: '백업: —' });
    hideRemoteDownloadButtons();
    setRemoteTargetPath(`${values.protocol}://${values.host}${values.targetDirectory || ''}`);
    const remoteConsole = $('#remote-patch-console');
    if (remoteConsole) remoteConsole.innerHTML = '';
    resetRemoteFileStatuses('pending');
    setRemoteFtpStatus('verified', '실행 중');
    setRemoteFtpBackupWarning('Backup: 생성 준비 중...', 'idle');
    renderRemoteDiffViewer('', {
      emptyMessage: '원격 패치 실행 중... Diff는 완료 후 표시됩니다.',
    });
    const rollbackBtn = $('#btnRemoteFtpRollback');
    if (rollbackBtn) rollbackBtn.disabled = true;
    appendRemoteConsoleLine('$ Connecting -> Backing up -> Applying JSON-LD Schema -> Verifying -> Done');
    setRemoteProgress(2, 'Step 1) FTP 접속 및 백업 준비...');
    appendRemoteLog({
      step: 'connect',
      status: 'running',
      message: 'Step 1~3) FTP 백업 → SEO 코드 자동 주입을 시작합니다...',
      timestamp: new Date().toISOString(),
    });

    try {
      const res = await fetch(`${API_BASE}/patch/remote/execute`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'text/event-stream',
        },
        body: JSON.stringify({
          ...values,
          ...(currentAuditId ? { auditId: currentAuditId } : {}),
          ...(currentAuditResult
            ? {
                auditResult: {
                  targetUrl: currentAuditResult.targetUrl || currentAuditResult.url || '',
                  parsed: currentAuditResult.parsed || null,
                  issues: Array.isArray(currentAuditResult.issues)
                    ? currentAuditResult.issues.filter((i) => i && i.severity !== 'PASS')
                    : [],
                },
              }
            : {}),
          autoInject: true,
          stream: true,
        }),
      });

      const contentType = res.headers.get('content-type') || '';

      const finishNoIssues = (resultData = {}, { alreadyLogged = false } = {}) => {
        lastRemoteResult = {
          status: 'COMPLETED_NO_ISSUES',
          ...resultData,
        };
        updateRemoteCounters({
          backupCount: 0,
          targetCount: remoteTargetFiles.length || 0,
        });
        setRemoteConnStatus('info', '패치할 이슈 없음');
        setRemoteProgress(100, 'SEO 최적화 완료 상태 — 패치 불필요');
        setRemoteFtpStatus('info', '패치할 이슈 없음');
        const hasServerLogs = Array.isArray(resultData.logs) && resultData.logs.length > 0;
        if (!alreadyLogged && !hasServerLogs) {
          appendRemoteLog({
            step: 'notice',
            status: 'info',
            message: resultData.message
              ? (String(resultData.message).startsWith('[안내]')
                  ? resultData.message
                  : `[안내] ${resultData.message}`)
              : NO_ISSUES_GUIDE_MSG,
            progress: 100,
            timestamp: new Date().toISOString(),
          });
        }
        appendRemoteConsoleLine('[OK] No actionable SEO issues — patch skipped');
        if (resultEl) {
          resultEl.innerHTML = renderRemoteNoIssuesResult(resultData);
          resultEl.classList.remove('hidden');
          bindRemoteRescan(resultEl, resultData);
        }
        syncRemoteSummaryStats({
          scanned: remoteTargetFiles.length || 0,
          issues: 0,
          patched: 0,
          fail: 0,
          backupLabel: '백업: 패치 대상 없음',
        });
        setRemoteFtpBackupWarning('Backup: 패치 대상 없음 (생성 생략)', 'idle');
        renderRemoteDiffViewer('', {
          emptyMessage: '패치할 이슈가 없어 Diff가 생성되지 않았습니다.',
        });
        const rollbackBtn = $('#btnRemoteFtpRollback');
        if (rollbackBtn) rollbackBtn.disabled = true;
        showToast('진단된 SEO 이슈가 없습니다. 패치가 필요하지 않습니다.');
      };

      if (!res.ok && !contentType.includes('text/event-stream')) {
        const data = await res.json();
        if (isNoIssuesError(data) || isCompletedNoIssuesPayload(data)) {
          finishNoIssues(data);
          return;
        }
        throw Object.assign(new Error(data.message || '원격 패치 실패'), {
          code: data.code,
        });
      }

      const finishSuccess = (resultData, opts = {}) => {
        if (isCompletedNoIssuesPayload(resultData)) {
          finishNoIssues(resultData, opts);
          return;
        }

        lastRemoteResult = resultData;
        updateRemoteCounters({
          backupCount: resultData.backupCount || 0,
          targetCount: remoteTargetFiles.length || resultData.patchedFileCount || 0,
        });
        (resultData.uploaded || []).forEach((u) => updateRemoteFileStatus(u.file, 'done'));
        (resultData.skipped || []).forEach((u) => updateRemoteFileStatus(u.file, 'skipped'));
        (resultData.failed || []).forEach((u) => updateRemoteFileStatus(u.file, 'error'));
        remoteConnected = true;
        setRemoteConnStatus('success', '주입 완료');
        setRemoteProgress(100, 'Step 3) 원격 SEO 코드 주입 완료');
        resultEl.innerHTML = renderRemotePatchResult(resultData);
        resultEl.classList.remove('hidden');
        bindCopyButtons(resultEl);
        bindRemoteRollback(resultEl);
        bindRemoteRescan(resultEl, resultData);

        const scannedCount =
          remoteTargetFiles.length ||
          (resultData.patchedFileCount || 0) +
            (resultData.skippedFileCount || 0) +
            (resultData.failedFileCount || 0);
        const scanned = scannedCount || '—';
        const patched = resultData.patchedFileCount || 0;
        const fail = resultData.failedFileCount || 0;
        const issues = patched + fail;
        const remoteBackupLabel = resultData.remoteBackupDirName
          ? `${resultData.remoteBackupDirName}/`
          : resultData.remoteBackupDir ||
            resultData.localBackupDirUrl ||
            `backups/${resultData.domain || 'remote'}_${resultData.timestamp || ''}`;
        syncRemoteSummaryStats({
          scanned,
          issues,
          patched,
          fail,
          backupLabel: `백업: 서버 백업 완료 (${remoteBackupLabel})`,
        });
        wireRemoteDownloadButtons(resultData);
        setRemoteTargetPath(
          resultData.uploaded?.length
            ? resultData.uploaded.map((u) => u.file).join(', ')
            : `${resultData.protocol || 'ftp'}://${resultData.host || ''}${resultData.targetDirectory || ''}`
        );
        setRemoteFtpBackupWarning(
          `서버 백업 완료 (원격 ${resultData.remoteBackupDir || remoteBackupLabel} 생성)`,
          'ready'
        );
        renderRemoteDiffViewer(resultData.gitUnifiedDiff || '', {
          emptyMessage: '원격 Diff가 비어 있습니다. 변경된 파일이 없을 수 있습니다.',
        });
        setRemoteFtpStatus('success', '패치 성공');
        appendRemoteConsoleLine('[OK] Verifying -> Done');
        const rollbackBtn = $('#btnRemoteFtpRollback');
        if (rollbackBtn) rollbackBtn.disabled = !(resultData.uploaded || []).length;

        showToast('원격 SEO 코드 주입이 완료되었습니다. 재검사를 실행할 수 있습니다.');
      };

      if (contentType.includes('text/event-stream')) {
        let streamError = null;
        let streamResult = null;

        await parseSseStream(res, {
          onLog: (event) => appendRemoteLog(event),
          onResult: (data) => {
            streamResult = data;
          },
          onError: (err) => {
            streamError = err;
          },
        });

        if (streamError) {
          if (isNoIssuesError(streamError)) {
            finishNoIssues(streamError);
            return;
          }
          throw Object.assign(new Error(streamError.message || '원격 패치 실패'), {
            code: streamError.code,
          });
        }
        if (!streamResult) throw new Error('원격 패치 결과를 받지 못했습니다.');
        finishSuccess(streamResult, { alreadyLogged: true });
      } else {
        const data = await res.json();
        for (const log of data.logs || []) appendRemoteLog(log);
        finishSuccess(data, { alreadyLogged: !!(data.logs && data.logs.length) });
      }
    } catch (err) {
      if (isNoIssuesError(err)) {
        // finishNoIssues is try-scoped; mirror guidance UI without treating as FAIL
        lastRemoteResult = { status: 'COMPLETED_NO_ISSUES', message: err.message };
        setRemoteConnStatus('info', '패치할 이슈 없음');
        setRemoteProgress(100, 'SEO 최적화 완료 상태 — 패치 불필요');
        setRemoteFtpStatus('info', '패치할 이슈 없음');
        appendRemoteLog({
          step: 'notice',
          status: 'info',
          message: NO_ISSUES_GUIDE_MSG,
          progress: 100,
          timestamp: new Date().toISOString(),
        });
        if (resultEl) {
          resultEl.innerHTML = renderRemoteNoIssuesResult({ message: err.message });
          resultEl.classList.remove('hidden');
          bindRemoteRescan(resultEl, lastRemoteResult);
        }
        renderRemoteDiffViewer('', {
          emptyMessage: '패치할 이슈가 없어 Diff가 생성되지 않았습니다.',
        });
        showToast('진단된 SEO 이슈가 없습니다. 패치가 필요하지 않습니다.');
        return;
      }

      const connectFail = isRemoteConnectFailure(err);
      const failMsg = connectFail ? CONNECT_FAIL_MSG : err.message || '원격 패치 실패';

      setRemoteConnStatus('error', connectFail ? '접속 실패' : '실행 실패');
      setRemoteFtpStatus('error', connectFail ? '접속 실패' : '패치 실패');
      appendRemoteLog({
        step: 'error',
        status: 'error',
        message: failMsg,
        progress: connectFail ? 0 : 100,
        timestamp: new Date().toISOString(),
      });

      if (connectFail) {
        resetRemoteProgressAfterError(failMsg);
        if (resultEl) {
          resultEl.innerHTML = renderRemoteConnectErrorBadge(failMsg);
          resultEl.classList.remove('hidden');
        }
        showToast(failMsg);
      } else {
        setRemoteProgress(100, failMsg);
        showToast(failMsg);
      }
    } finally {
      btn.disabled = false;
      const testBtn = $('#btn-remote-test');
      if (testBtn) testBtn.disabled = false;
      label?.classList.remove('hidden');
      loading?.classList.add('hidden');
    }
  }

  function resolveRescanTargetUrl(resultData) {
    if (resultData?.targetUrl) return resultData.targetUrl;
    if (helpers.getCurrentAuditUrl) {
      const fromHelper = helpers.getCurrentAuditUrl();
      if (fromHelper) return fromHelper;
    }
    const urlEl = document.getElementById('audit-target-url');
    const fromDom = urlEl?.textContent?.trim() || urlEl?.title?.trim();
    if (fromDom) return fromDom;
    return '';
  }

  function resetRemoteRescanButton(btn, { success = false } = {}) {
    if (!btn) return;
    btn.disabled = false;
    btn.textContent = success ? '✅ 완료됨 - 재검사' : '🔄 SEO 재검사 실행';
    btn.classList.toggle('is-complete', !!success);
  }

  function bindRemoteRescan(container, resultData) {
    const btn = container.querySelector('#btn-remote-rescan');
    if (!btn || btn.dataset.bound === '1') return;
    btn.dataset.bound = '1';

    btn.addEventListener('click', async () => {
      if (btn.disabled) return;

      const targetUrl = resolveRescanTargetUrl(resultData);
      const cmsType = $('#remote-cms-type')?.value || 'Cafe24';

      if (!targetUrl) {
        showToast('재검사할 대상 URL을 찾을 수 없습니다. 진단 결과를 먼저 불러와 주세요.');
        return;
      }

      let succeeded = false;
      btn.disabled = true;
      btn.textContent = '🔄 재검사 진행 중...';
      btn.classList.remove('is-complete');
      setRemoteProgress(5, 'SEO 재검사 요청 중...');
      appendRemoteLog({
        step: 'complete',
        status: 'running',
        message: `SEO 재검사 시작: ${targetUrl}`,
        timestamp: new Date().toISOString(),
      });
      appendRemoteConsoleLine(`[..] Rescan start: ${targetUrl}`);

      try {
        if (typeof helpers.runSeoRescan === 'function') {
          const audit = await helpers.runSeoRescan({
            url: targetUrl,
            cmsType,
            onProgress: (progress, step) => {
              setRemoteProgress(progress, step || '재검사 중...');
            },
          });

          setRemoteProgress(100, '재검사 완료 · 대시보드 갱신됨');
          setRemoteFtpStatus('success', '재검사 완료');
          appendRemoteLog({
            step: 'complete',
            status: 'success',
            message: `재검사 완료 · 종합 ${audit?.overallScore ?? '—'}점`,
            timestamp: new Date().toISOString(),
          });
          appendRemoteConsoleLine('[OK] Rescan complete · dashboard refreshed');
          succeeded = true;
          return;
        }

        // Fallback: call audit API directly then navigate
        const createRes = await fetch(`${API_BASE}/audits`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: targetUrl, cmsType }),
        });
        const created = await createRes.json();
        if (!createRes.ok) throw new Error(created.message || '재검사 요청 실패');

        await new Promise((resolve, reject) => {
          let settled = false;
          let idleTimer = null;
          const es = new EventSource(`${API_BASE}/audits/${created.auditId}/stream`);

          const cleanup = () => {
            if (idleTimer) window.clearTimeout(idleTimer);
            try {
              es.close();
            } catch {
              /* ignore */
            }
          };
          const finish = (fn, value) => {
            if (settled) return;
            settled = true;
            cleanup();
            fn(value);
          };
          const bumpIdle = () => {
            if (idleTimer) window.clearTimeout(idleTimer);
            idleTimer = window.setTimeout(() => {
              finish(
                reject,
                new Error('재검사 응답이 30초 이상 없습니다. 다시 시도해주세요.')
              );
            }, 30000);
          };

          bumpIdle();
          es.onmessage = (event) => {
            try {
              const data = JSON.parse(event.data);
              bumpIdle();
              setRemoteProgress(data.progress ?? 0, data.currentStep || '재검사 중...');
              if (data.status === 'COMPLETED') finish(resolve, data);
              else if (data.status === 'FAILED') {
                finish(reject, new Error(data.currentStep || '재검사 실패'));
              }
            } catch (err) {
              finish(reject, err);
            }
          };
          es.onerror = () => {
            finish(reject, new Error('재검사 SSE 연결이 끊어졌습니다.'));
          };
        });

        showToast('재검사 완료. 대시보드를 갱신합니다.');
        succeeded = true;
        window.location.href = `/dashboard.html?auditId=${encodeURIComponent(created.auditId)}&tab=tab-patch&workmode=remote`;
      } catch (err) {
        appendRemoteLog({
          step: 'error',
          status: 'error',
          message: err.message || '재검사 실패',
          timestamp: new Date().toISOString(),
        });
        appendRemoteConsoleLine(`[ERR] Rescan failed: ${err.message || 'unknown'}`);
        setRemoteProgress(100, err.message || '재검사 실패');
        setRemoteFtpStatus('error', '재검사 실패');
        showToast(err.message || '재검사 실패');
        succeeded = false;
      } finally {
        // Always release loading/scanning UI — even after successful in-place refresh.
        // Prefer live DOM node in case dashboard re-render replaced the button.
        const liveBtn = document.getElementById('btn-remote-rescan') || btn;
        resetRemoteRescanButton(liveBtn, { success: succeeded });
        window.setTimeout(() => {
          if (succeeded) hideRemoteProgress();
        }, 1600);
      }
    });
  }

  async function runRemoteRollback(triggerBtn) {
    if (!lastRemoteResult?.uploaded?.length) {
      showToast('롤백할 업로드 기록이 없습니다.');
      return;
    }
    if (!window.confirm('원격 서버 파일을 백업본으로 즉시 원복(Rollback)할까요?')) return;

    const values = getRemoteFormValues();
    const buttons = [triggerBtn, $('#btnRemoteFtpRollback'), $('#btn-remote-rollback')].filter(
      Boolean
    );
    buttons.forEach((b) => {
      b.disabled = true;
    });

    appendRemoteLog({
      step: 'rollback',
      status: 'running',
      message: '원격 롤백을 시작합니다...',
      timestamp: new Date().toISOString(),
    });
    setRemoteFtpStatus('verified', '롤백 중');

    try {
      const res = await fetch(`${API_BASE}/patch/remote/rollback`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...values,
          uploadedFiles: lastRemoteResult.uploaded,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || '롤백 실패');

      appendRemoteLog({
        step: 'rollback',
        status: data.ok ? 'success' : 'error',
        message: data.ok
          ? `롤백 완료 (${(data.results || []).length}개 파일)`
          : '일부 파일 롤백에 실패했습니다.',
        timestamp: new Date().toISOString(),
      });
      setRemoteFtpStatus(data.ok ? 'success' : 'error', data.ok ? '원복 완료' : '원복 부분 실패');
      showToast(data.ok ? '원격 롤백이 완료되었습니다.' : '일부 롤백에 실패했습니다.');
    } catch (err) {
      appendRemoteLog({
        step: 'rollback',
        status: 'error',
        message: err.message || '롤백 실패',
        timestamp: new Date().toISOString(),
      });
      setRemoteFtpStatus('error', '원복 실패');
      showToast(err.message || '롤백 실패');
    } finally {
      buttons.forEach((b) => {
        b.disabled = false;
      });
    }
  }

  function bindRemoteRollback(container) {
    const btn = container.querySelector('#btn-remote-rollback');
    if (!btn) return;
    btn.addEventListener('click', () => runRemoteRollback(btn));
  }

  function isRemoteConnectFailure(err) {
    if (!err) return false;
    const code = String(err.code || '').toUpperCase();
    const msg = String(err.message || '');
    return (
      code === 'REMOTE_CONNECTION_FAILED' ||
      code === 'TIMEOUT' ||
      code === 'ECONNREFUSED' ||
      code === 'ENOTFOUND' ||
      code === 'ETIMEDOUT' ||
      /접속 실패|호스트\/포트|connect|timeout|econnrefused|enotfound/i.test(msg)
    );
  }

  const CONNECT_FAIL_MSG = 'FTP 접속 실패: 호스트/포트 정보를 확인하세요';

  function renderRemoteConnectErrorBadge(message = CONNECT_FAIL_MSG) {
    return `
      <div class="patch-error-badge" role="alert">
        <strong>접속 실패</strong>
        <p>${escapeHtml(message)}</p>
      </div>`;
  }

  function resetRemoteProgressAfterError(message) {
    setRemoteProgress(0, message || CONNECT_FAIL_MSG);
    // 잠깐 메시지를 보여준 뒤 프로그레스 바 숨김(5%에 갇힌 UI 해제)
    setTimeout(() => {
      hideRemoteProgress();
      const fillMain = $('#remote-patch-progress-fill-main');
      const percentMain = $('#remote-patch-progress-percent-main');
      if (fillMain) fillMain.style.width = '0%';
      if (percentMain) percentMain.textContent = '0%';
    }, 80);
  }

  function initRemotePatchForm() {
    if (!$('#remote-patch-form')) return;

    initRemoteProtocolPortSync();

    $('#btn-remote-test')?.addEventListener('click', (e) => {
      e.preventDefault();
      testRemoteConnection();
    });

    $('#btn-remote-log-clear')?.addEventListener('click', (e) => {
      e.preventDefault();
      clearRemoteLogs();
    });

    $('#remote-patch-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const values = getRemoteFormValues();
      if (!values.host || !values.username || !values.password) {
        showToast('호스트, Username, Password를 모두 입력해주세요.');
        return;
      }
      // 진단결과(dashboard) · /patch/result: 제자리 실행
      // 메인 홈 카드는 #home-remote-patch-form + patch-home.js 가 /patch/result 전담
      executeRemotePatch();
    });
  }

  function bindUI(options = {}) {
    helpers = { ...helpers, ...options };
    if (uiBound) return;
    if (!$('#patch-form') && !$('#remote-patch-form')) return;

    uiBound = true;
    fsAccessSupported = supportsFileSystemAccess();
    updateFsAccessHint();
    if (fsAccessSupported) {
      document.body.classList.add('patch-fs-access');
      $('#patch-file')?.classList.add('patch-fs-bypass');
      $('#folder-input')?.classList.add('patch-fs-bypass');
      $('#folder-input-zone')?.classList.add('patch-fs-bypass');
    }
    initWorkModeToggle();
    initPatchModeToggle();
    initPatchFileUpload();
    initPatchFolderUpload();
    initPatchForm();
    initLocalPatchResultViewer();
    initRemotePatchForm();
    initRemoteFtpResultViewer();
  }

  // Allow late helper injection (runSeoRescan etc.) even after first bind.

  function setFolderFiles(files) {
    handleFolderInputChange(files || []);
  }

  function setAuditContext(auditId, audit) {
    currentAuditId = auditId;
    if (audit) {
      currentAuditResult = audit;
      updatePatchPreview(audit);
    }
  }

  function init(auditId, options = {}) {
    bindUI(options);
    setAuditContext(auditId, options.audit);
  }

  function autoBindOnReady() {
    if (document.body.dataset.page !== 'dashboard') return;
    bindUI({
      showToast: (...args) => global.showToast?.(...args),
      escapeHtml: (str) =>
        String(str)
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;')
          .replace(/"/g, '&quot;'),
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', autoBindOnReady);
  } else {
    autoBindOnReady();
  }

  global.ReduePatch = {
    bindUI,
    setAuditContext,
    init,
    updatePreview: updatePatchPreview,
    isSeoRelatedFile,
    filterSeoFiles,
    setPatchMode,
    setWorkMode,
    setFolderFiles,
  };
})(window);
