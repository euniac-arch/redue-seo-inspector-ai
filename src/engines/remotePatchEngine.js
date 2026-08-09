/**
 * FTP/SFTP 원격 SEO 패치 엔진
 * 접속 → 파일 수집 → 로컬/원격 백업 → DOM 주입 → 업로드 → 실패 시 롤백
 */

const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');
const {
  withRemoteClient,
  normalizeRemotePath,
  joinRemote,
} = require('./remoteFtpClient');
const { injectSeoSchemaCode } = require('./domInjector');
const {
  createUnifiedDiffPatch,
  isLayoutTailFile,
  isHeadPrimaryFile,
  selectUniqueSchemaPatchTargets,
} = require('./patchGenerator');
const {
  matchesIgnoreList,
  passesPathFilter,
  pathDepth,
  MAX_LAYOUT_DEPTH,
  buildScanSummaryMessage,
  MAX_SMART_LAYOUT_TARGETS,
  hasLayoutMarkupSignal,
  readFirstBytes,
  sliceHeadRegion,
} = require('./smartLayoutDetector');
const { detectCmsFromTree, resolveCmsType, toCanonicalCmsType, selectMasterLayoutTargets } = require('./cmsAutoDetector');
const { processSourceEntry } = require('./localAutoInjectEngine');

const { getStorageDir, ensureDir } = require('../utils/paths');
const BACKUPS_DIR = path.join(getStorageDir(), 'backups');
const PATCHES_DIR = path.join(getStorageDir(), 'patches');

const STEPS = {
  CONNECT: 'connect',
  LIST: 'list',
  DOWNLOAD: 'download',
  LOCAL_BACKUP: 'local_backup',
  REMOTE_BACKUP: 'remote_backup',
  INJECT: 'inject',
  UPLOAD: 'upload',
  COMPLETE: 'complete',
  ROLLBACK: 'rollback',
  ERROR: 'error',
};

function ensureDirs() {
  for (const dir of [BACKUPS_DIR, PATCHES_DIR]) {
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  }
}

function sanitizeDomain(input) {
  try {
    const url = new URL(input.includes('://') ? input : `https://${input}`);
    return url.hostname.replace(/[^a-zA-Z0-9._-]/g, '_') || 'remote';
  } catch {
    return String(input || 'remote')
      .replace(/[^a-zA-Z0-9._-]/g, '_')
      .slice(0, 80) || 'remote';
  }
}

function formatTimestamp(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate()),
    '_',
    pad(date.getHours()),
    pad(date.getMinutes()),
    pad(date.getSeconds()),
  ].join('');
}

/** 백업/원격 상대 경로: 선행 슬래시 제거, POSIX 구분자 통일 */
function normalizeRelativePath(relPath) {
  return String(relPath || '')
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')
    .replace(/\/+/g, '/')
    .replace(/\/$/, '');
}

/** 백업 파일 복사 전 로컬 하위 폴더 자동 생성 (mkdir -p) */
function ensureLocalParentDir(filePath) {
  const dir = path.dirname(filePath);
  if (dir && dir !== '.' && !fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

/** 백업 파일 업로드 전 원격 하위 폴더 자동 생성 */
async function ensureRemoteParentDir(client, remoteFilePath) {
  const normalized = normalizeRemotePath(remoteFilePath);
  const idx = normalized.lastIndexOf('/');
  if (idx <= 0) return;
  const parent = normalized.slice(0, idx) || '/';
  await client.ensureDir(parent);
}

function writeLocalBackupFile(localBackupPath, content, encoding) {
  ensureLocalParentDir(localBackupPath);
  if (encoding != null) {
    fs.writeFileSync(localBackupPath, content, encoding);
  } else {
    fs.writeFileSync(localBackupPath, content);
  }
}

async function writeRemoteBackupFile(client, remoteBackupPath, buffer) {
  await ensureRemoteParentDir(client, remoteBackupPath);
  await client.uploadBuffer(buffer, remoteBackupPath);
}

const SKIP_REMOTE_DIR_NAMES = new Set([
  '.',
  '..',
  'node_modules',
  '.git',
  '.svn',
  'vendor',
  'lib',
  'assets',
  'cache',
  'tmp',
  'temp',
  'kcp',
  'inicis',
  'js',
  'css',
]);

function shouldSkipRemoteDir(name) {
  if (!name || SKIP_REMOTE_DIR_NAMES.has(name)) return true;
  if (/^backup_\d{8}_\d{6}$/i.test(name)) return true;
  if (matchesIgnoreList(name)) return true;
  return false;
}

/**
 * 원본 디렉터리 구조를 유지한 상대 경로로 원격 파일을 재귀 수집
 * 예: theme/example/work/sub201.php
 * onProgress: 스캔 중 프론트엔드로 중간 진행률을 흘려 5%에 갇히지 않게 함
 */
async function collectRemoteSourceFiles(
  client,
  targetDirectory,
  { maxDepth = MAX_LAYOUT_DEPTH - 1, onProgress } = {}
) {
  const files = [];
  let dirsVisited = 0;
  let lastEmitAt = 0;

  async function walk(dir, relBase, depth) {
    if (depth > maxDepth) return;
    let listing = [];
    try {
      listing = await client.list(dir);
    } catch {
      return;
    }

    dirsVisited += 1;
    const now = Date.now();
    if (typeof onProgress === 'function' && (dirsVisited === 1 || now - lastEmitAt >= 400)) {
      lastEmitAt = now;
      const scanPct = Math.min(18, 5 + Math.min(dirsVisited, 40));
      onProgress({
        dirsVisited,
        fileCount: files.length,
        currentDir: dir,
        progress: scanPct,
      });
    }

    for (const item of listing) {
      const name = item.name;
      if (!name || name === '.' || name === '..') continue;
      const relativePath = normalizeRelativePath(relBase ? `${relBase}/${name}` : name);

      if (item.type === 'd') {
        if (shouldSkipRemoteDir(name)) continue;
        if (matchesIgnoreList(relativePath)) continue;
        // 다음 레벨이 깊이 제한을 넘으면 하강 중단
        if (pathDepth(relativePath) >= MAX_LAYOUT_DEPTH) continue;
        await walk(joinRemote(dir, name), relativePath, depth + 1);
        continue;
      }

      if (item.type === 'f' && passesPathFilter(relativePath)) {
        files.push({
          name: relativePath,
          relativePath,
          type: 'f',
          size: item.size || 0,
          depth: pathDepth(relativePath),
        });
      }
    }
  }

  await walk(normalizeRemotePath(targetDirectory), '', 0);
  return files;
}

function buildRootSeoConfigFiles(auditContext = {}, issues = []) {
  const codes = new Set((issues || []).map((i) => i.code));
  const needRobots =
    codes.has('ROBOTS_SITEMAP_MISSING') ||
    codes.has('ROBOTS_NOT_FOUND') ||
    codes.has('SITEMAP_NOT_FOUND');
  const needSitemap = codes.has('SITEMAP_NOT_FOUND') || codes.has('ROBOTS_SITEMAP_MISSING');
  const needHsts = codes.has('HSTS_MISSING');

  let origin = 'https://example.com';
  try {
    const raw = auditContext?.targetUrl || auditContext?.parsed?.url || '';
    origin = new URL(raw.includes('://') ? raw : `https://${raw}`).origin;
  } catch {
    /* keep default */
  }

  const files = [];
  if (needRobots || needSitemap) {
    files.push({
      name: 'robots.txt',
      content: [
        'User-agent: *',
        'Allow: /',
        '',
        `Sitemap: ${origin}/sitemap.xml`,
        '',
      ].join('\n'),
    });
  }
  if (needSitemap) {
    const today = new Date().toISOString().slice(0, 10);
    files.push({
      name: 'sitemap.xml',
      content: `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url>
    <loc>${origin}/</loc>
    <lastmod>${today}</lastmod>
    <changefreq>daily</changefreq>
    <priority>1.0</priority>
  </url>
</urlset>
`,
    });
  }
  if (needHsts) {
    files.push({
      name: '.htaccess',
      content: `<IfModule mod_headers.c>
  Header always set Strict-Transport-Security "max-age=31536000; includeSubDomains; preload"
</IfModule>
`,
    });
  }
  return files;
}

function createEmitter(onEvent) {
  return (step, status, message, extra = {}) => {
    const event = {
      step,
      status, // pending | running | success | error | info
      message,
      timestamp: new Date().toISOString(),
      ...extra,
    };
    if (typeof onEvent === 'function') onEvent(event);
    return event;
  };
}

async function testRemoteConnection(config) {
  const targetDirectory = normalizeRemotePath(config.targetDirectory || '/');
  return withRemoteClient(config, async (client) => {
    const files = await collectRemoteSourceFiles(client, targetDirectory);
    // 원격 접속 테스트 시점에는 내용 미다운로드 → 경로/확장자 1차 선별 후 상한 적용
    const prioritized = prioritizePatchTargets(files).slice(0, MAX_SMART_LAYOUT_TARGETS * 3);
    const { targets: patchable, primaryHead } = selectUniqueSchemaPatchTargets(prioritized);
    const capped = patchable.slice(0, MAX_SMART_LAYOUT_TARGETS);
    const primaryLabel = primaryHead
      ? path.basename(primaryHead.relativePath || primaryHead.name)
      : null;
    const summaryMessage = buildScanSummaryMessage(files.length, capped.length, { remote: true });

    return {
      ok: true,
      protocol: client.protocol,
      targetDirectory,
      totalEntries: files.length,
      fileCount: files.length,
      seoFileCount: capped.length,
      patchableFileCount: capped.length,
      primaryHeadFile: primaryLabel,
      sampleFiles: capped.slice(0, 20).map((f) => f.name),
      scanSummaryMessage: summaryMessage,
      message: primaryLabel
        ? `접속 성공 · ${summaryMessage} · Primary=${primaryLabel}`
        : `접속 성공 · ${summaryMessage}`,
    };
  });
}

const PATCH_FILE_PRIORITY = [
  /^head\.sub\.php$/i,
  /^head\.php$/i,
  /^layout\.(html|php|tsx|jsx)$/i,
  /^header\.php$/i,
  /^index\.(html|php|htm)$/i,
  /^_document\.(tsx|jsx)$/i,
  /^_app\.(tsx|jsx)$/i,
  /^base\.html$/i,
  /^functions\.php$/i,
];

function prioritizePatchTargets(files = []) {
  return [...files].sort((a, b) => {
    const aBase = path.basename(a.name || a.relativePath || '');
    const bBase = path.basename(b.name || b.relativePath || '');
    const ai = PATCH_FILE_PRIORITY.findIndex((re) => re.test(aBase));
    const bi = PATCH_FILE_PRIORITY.findIndex((re) => re.test(bBase));
    const av = ai === -1 ? 99 : ai;
    const bv = bi === -1 ? 99 : bi;
    if (av !== bv) return av - bv;
    const ad = Number.isFinite(a.depth) ? a.depth : pathDepth(a.name || '');
    const bd = Number.isFinite(b.depth) ? b.depth : pathDepth(b.name || '');
    if (ad !== bd) return ad - bd;
    return String(a.name).localeCompare(String(b.name));
  });
}

async function listPatchTargets(client, targetDirectory, { onProgress, cmsType } = {}) {
  const files = await collectRemoteSourceFiles(client, targetDirectory, { onProgress });
  const cmsResolved = resolveCmsType(cmsType || 'UNKNOWN', files);
  const detection = cmsResolved.detection;
  const masterPick = selectMasterLayoutTargets(files, detection);

  let chosen =
    masterPick.masters.length > 0
      ? masterPick.masters
      : prioritizePatchTargets(files);

  const prioritized = prioritizePatchTargets(chosen);
  const selected = selectUniqueSchemaPatchTargets(prioritized);
  let targets = selected.targets;
  const masterCap =
    masterPick.masters.length > 0 && /gnuboard|wordpress|cafe24|nextjs/i.test(detection.cmsKey)
      ? Math.min(2, MAX_SMART_LAYOUT_TARGETS)
      : MAX_SMART_LAYOUT_TARGETS;

  if (targets.length > masterCap) {
    const extra = targets.slice(masterCap);
    targets = targets.slice(0, masterCap);
    selected.skipped = [
      ...(selected.skipped || []),
      ...extra.map((f) => ({
        file: f.relativePath || f.name,
        reason: 'master_layout_cap',
        message: `${detection.cmsType} 마스터 레이아웃 ${masterCap}개`,
      })),
    ];
  }
  return {
    ...selected,
    targets,
    scannedCount: files.length,
    cmsType: toCanonicalCmsType(cmsResolved.cmsType),
    cmsAutoDetected: cmsResolved.autoDetected,
    cmsDetection: detection,
    summaryMessage: `${detection.summaryMessage} · ${buildScanSummaryMessage(files.length, targets.length, { remote: true })}`,
  };
}

async function rollbackFile(client, remotePath, remoteBackupPath, emit, fileName) {
  emit(STEPS.ROLLBACK, 'running', `${fileName}: 백업으로 롤백 중...`, { file: fileName });
  try {
    const backupBuf = await client.downloadBuffer(remoteBackupPath);
    await client.uploadBuffer(backupBuf, remotePath);
    emit(STEPS.ROLLBACK, 'success', `${fileName}: 롤백 완료`, { file: fileName, remoteBackupPath });
    return true;
  } catch (err) {
    emit(STEPS.ROLLBACK, 'error', `${fileName}: 롤백 실패 — ${err.message}`, { file: fileName });
    return false;
  }
}

/**
 * 원격 서버 SEO 코드 자동 주입 파이프라인
 * audit 이슈가 없어도 다운로드한 소스를 processSourceEntry로 직접 스캔·주입한다.
 */
async function executeRemotePatch({
  connection,
  auditId,
  issues,
  auditContext,
  cmsType = 'UNKNOWN',
  domainHint,
  autoInject = true,
  onEvent,
}) {
  ensureDirs();
  const emit = createEmitter(onEvent);
  const logs = [];
  const track = (...args) => {
    logs.push(emit(...args));
  };

  const timestamp = formatTimestamp();
  const domain = sanitizeDomain(domainHint || connection.host || 'remote');
  const localBackupRoot = path.join(BACKUPS_DIR, `${domain}_${timestamp}`);
  fs.mkdirSync(localBackupRoot, { recursive: true });

  const jobId = randomUUID();
  const targetDirectory = normalizeRemotePath(connection.targetDirectory || '/');
  const remoteBackupDirName = `backup_${timestamp}`;
  const remoteBackupDir = joinRemote(targetDirectory, remoteBackupDirName);
  const uploaded = [];
  const skipped = [];
  const failed = [];
  const rootFilesUploaded = [];
  let client = null;

  const emitProgress = (current, total, message, extra = {}) => {
    const safeTotal = Math.max(total || 1, 1);
    // 백업 완료(50%) 이후 구간만 사용 — 앞단 스캔/백업 진행률을 덮어쓰지 않음
    const progress = Math.min(99, Math.round(50 + (current / safeTotal) * 49));
    track(STEPS.COMPLETE, 'running', message, {
      progress,
      current,
      total: safeTotal,
      ...extra,
    });
  };

  track(STEPS.CONNECT, 'running', `${String(connection.protocol || 'sftp').toUpperCase()} 서버 접속 중...`, {
    progress: 1,
    current: 0,
    total: 1,
  });

  try {
    const {
      createRemoteClient,
      isConnectionError,
      connectionFailedError,
    } = require('./remoteFtpClient');
    client = await createRemoteClient(connection.protocol);
    try {
      await client.connect(connection);
    } catch (connectErr) {
      const fail = isConnectionError(connectErr)
        ? connectionFailedError(connectErr)
        : connectErr;
      track(STEPS.CONNECT, 'error', fail.message || 'FTP 접속 실패: 호스트/포트 정보를 확인하세요', {
        progress: 0,
        code: fail.code || 'REMOTE_CONNECTION_FAILED',
      });
      throw fail;
    }
    track(STEPS.CONNECT, 'success', `서버 접속 성공 (${connection.host}:${connection.port || (connection.protocol === 'ftp' ? 21 : 22)})`, {
      progress: 5,
    });

    track(STEPS.LIST, 'running', `원격 경로 스캔: ${targetDirectory}`, { progress: 8 });
    const {
      targets,
      skipped: preSkipped = [],
      primaryHead,
      summaryMessage: scanSummaryMessage,
      scannedCount: remoteScannedCount,
      cmsType: detectedCmsType,
      cmsDetection,
      cmsAutoDetected,
    } = await listPatchTargets(client, targetDirectory, {
      cmsType,
      onProgress: ({ dirsVisited, fileCount, currentDir, progress }) => {
        track(STEPS.LIST, 'running', `원격 경로 스캔 중... (${dirsVisited}개 폴더 · 파일 ${fileCount}개) ${currentDir || ''}`, {
          progress: progress ?? Math.min(18, 8 + dirsVisited),
          dirsVisited,
          fileCount,
        });
      },
    });

    // CMS 자동 감지 결과 반영
    if (detectedCmsType) {
      cmsType = detectedCmsType;
    }

    if (targets.length === 0 && preSkipped.length === 0) {
      const err = new Error(
        '원격 경로에서 프론트 화면 출력용 핵심 레이아웃 파일을 자동 감지하지 못했습니다.'
      );
      err.code = 'NO_REMOTE_TARGETS';
      err.status = 400;
      throw err;
    }

    const primaryHeadName = primaryHead
      ? path.basename(primaryHead.relativePath || primaryHead.name)
      : null;

    const rootConfigs = buildRootSeoConfigFiles(auditContext, issues);
    const totalUnits = Math.max(targets.length + rootConfigs.length, 1);
    const layoutSummary =
      scanSummaryMessage ||
      buildScanSummaryMessage(remoteScannedCount || targets.length, targets.length, { remote: true });

    // 스캔 완료 → 20%
    track(STEPS.LIST, 'success', layoutSummary, {
      detail:
        (primaryHeadName
          ? `패치 대상 ${targets.length}개 · Primary Target=${primaryHeadName}`
          : `패치 대상 ${targets.length}개 파일 감지`)
        + (preSkipped.length ? ` · 레이아웃 중복 스킵 ${preSkipped.length}개` : '')
        + (rootConfigs.length ? ` · 루트 설정 ${rootConfigs.length}개` : ''),
      fileCount: targets.length,
      scannedCount: remoteScannedCount,
      scanSummaryMessage: layoutSummary,
      progress: 20,
      current: 0,
      total: totalUnits,
      primaryHeadFile: primaryHeadName,
      files: [
        ...targets.map((t) => ({
          name: t.name,
          path: joinRemote(targetDirectory, t.relativePath || t.name),
          status: 'pending',
        })),
        ...preSkipped.map((s) => ({
          name: s.file,
          path: joinRemote(targetDirectory, s.file),
          status: 'skipped',
        })),
      ],
    });

    // Log layout-level skips before download/inject (head primary → no tail/footer inject)
    for (const item of preSkipped) {
      track(STEPS.INJECT, 'info', item.message || `${item.file}: 중복 주입 건너뜀 (Skipped)`, {
        file: item.file,
        reason: item.reason || 'layout_dedupe_skip',
      });
      skipped.push({
        file: item.file,
        reason: item.reason || 'layout_dedupe_skip',
        message: item.message,
      });
    }

    track(STEPS.REMOTE_BACKUP, 'running', `원격 백업 폴더 생성: ${remoteBackupDirName}/`, {
      progress: 35,
      remoteBackupDir,
    });
    await client.ensureDir(remoteBackupDir);
    // 백업 폴더 생성 완료 → 50%
    track(STEPS.REMOTE_BACKUP, 'success', `원격 백업 폴더 준비 완료 → ${remoteBackupDir}`, {
      progress: 50,
      remoteBackupDir,
    });

    let processed = 0;
    let headSchemaInjected = false;

    for (const file of targets) {
      const fileName = normalizeRelativePath(file.relativePath || file.name);
      const remotePath = joinRemote(targetDirectory, fileName);
      const remoteBackupPath = joinRemote(remoteBackupDir, fileName);
      const localBackupPath = path.join(localBackupRoot, ...fileName.split('/'));
      let originalContent = '';
      let uploadedOk = false;

      // Defense-in-depth: never inject tails after head primary succeeded
      if (
        primaryHeadName &&
        isLayoutTailFile(fileName) &&
        (headSchemaInjected || primaryHeadName)
      ) {
        const msg = `${path.basename(fileName)}: ${primaryHeadName}에 이미 스키마 주입이 완료되어 중복 주입을 건너뜁니다 (Skipped)`;
        track(STEPS.INJECT, 'info', msg, {
          file: fileName,
          reason: 'head_primary_layout_skip',
        });
        skipped.push({ file: fileName, reason: 'head_primary_layout_skip', message: msg });
        processed += 1;
        emitProgress(processed, totalUnits, `${fileName}: 건너뜀 (${processed}/${totalUnits})`, {
          file: fileName,
        });
        continue;
      }

      try {
        track(STEPS.DOWNLOAD, 'running', `${fileName}: 다운로드 중...`, {
          file: fileName,
          progress: Math.round(50 + (processed / totalUnits) * 49),
          current: processed,
          total: totalUnits,
        });
        const buffer = await client.downloadBuffer(remotePath);
        originalContent = buffer.toString('utf8');

        // 2차: 상단 1KB 콘텐츠 검사 — 레이아웃 마크업 없으면 주입 스킵
        const sample = readFirstBytes(buffer, 1024);
        if (!hasLayoutMarkupSignal(sample, fileName)) {
          const msg = `${fileName}: 상단 코드에 <head>/DOCTYPE/<html> 시그널 없음 — 레이아웃 아님(자동 제외)`;
          track(STEPS.INJECT, 'info', msg, { file: fileName, reason: 'no_layout_markup' });
          skipped.push({ file: fileName, reason: 'no_layout_markup', message: msg });
          processed += 1;
          emitProgress(processed, totalUnits, `${fileName}: 레이아웃 아님 스킵 (${processed}/${totalUnits})`, {
            file: fileName,
          });
          continue;
        }

        track(STEPS.DOWNLOAD, 'success', `${fileName}: 다운로드 완료 (${buffer.length} bytes)`, { file: fileName });

        track(STEPS.LOCAL_BACKUP, 'running', `${fileName}: 로컬 백업 저장 중...`, { file: fileName });
        writeLocalBackupFile(localBackupPath, originalContent, 'utf8');
        track(STEPS.LOCAL_BACKUP, 'success', `${fileName}: 로컬 백업 → backups/${domain}_${timestamp}/${fileName}`, {
          file: fileName,
          localBackupPath,
        });

        track(STEPS.REMOTE_BACKUP, 'running', `${fileName}: 원격 백업 폴더로 복사 중...`, { file: fileName });
        await writeRemoteBackupFile(client, remoteBackupPath, Buffer.from(originalContent, 'utf8'));
        track(STEPS.REMOTE_BACKUP, 'success', `${fileName}: 원격 백업 → ${remoteBackupDirName}/${fileName}`, {
          file: fileName,
          remoteBackupPath,
        });

        track(STEPS.INJECT, 'running', `${fileName}: SEO/GEO/Schema 소스 스캔 및 주입 중...`, { file: fileName });

        let patched;
        if (autoInject) {
          // URL 진단 없이도 소스 <head> 직접 스캔 → 합성 이슈 → 주입 (로컬과 동일 파이프라인)
          const report = await processSourceEntry(
            {
              buffer,
              relativePath: fileName,
              originalname: path.basename(fileName),
              headSlice: sliceHeadRegion(originalContent),
            },
            {
              cmsType,
              baseUrl: auditContext?.targetUrl || domainHint || connection.host || '',
              auditIssues: Array.isArray(issues) && issues.length > 0 ? issues : null,
              auditContext,
            }
          );
          patched = {
            changed: report.changed,
            modifiedContent: report.modifiedContent,
            method: report.method,
            skipReason: report.skipReason,
            usedFallback: /fallback|force/i.test(String(report.method || '')),
            profile: { autoDetect: true, issueCount: report.issueCount },
            detectedIssues: report.issues || [],
          };
        } else {
          patched = injectSeoSchemaCode(
            originalContent,
            fileName,
            issues,
            auditContext,
            cmsType
          );
        }

        if (!patched.changed) {
          const reason = patched.skipReason || 'no_changes';
          const adaptedNote = patched.profile?.adapted
            ? ` · CMS 자동보정=${patched.profile.effectiveCmsType}`
            : '';
          track(
            STEPS.INJECT,
            'info',
            `${fileName}: 변경 사항 없음 — 건너뜀 (${reason}${adaptedNote})`,
            { file: fileName, reason, profile: patched.profile }
          );
          skipped.push({ file: fileName, reason, profile: patched.profile });
          // Head already optimized still counts as the schema owner for layout skips
          if (isHeadPrimaryFile(fileName)) headSchemaInjected = true;
          processed += 1;
          emitProgress(processed, totalUnits, `${fileName}: 건너뜀 (${processed}/${totalUnits})`, {
            file: fileName,
          });
          continue;
        }

        const successMsg =
          patched.method === 'php-echo-schema' || String(patched.method || '').includes('php-echo')
            ? `${fileName}: PHP 안전 감싸기 방식(echo)으로 Schema JSON-LD 자동 주입 완료`
            : patched.usedFallback
              ? `${fileName}: 폴백 Schema JSON-LD 자동 주입 완료 (method: ${patched.method})`
              : `${fileName}: 주입 완료 (method: ${patched.method})`;

        track(STEPS.INJECT, 'success', successMsg, {
          file: fileName,
          method: patched.method,
          usedFallback: !!patched.usedFallback,
          profile: patched.profile,
        });
        if (isHeadPrimaryFile(fileName)) headSchemaInjected = true;

        track(STEPS.UPLOAD, 'running', `${fileName}: 원격 업로드 중...`, { file: fileName });
        await client.uploadBuffer(Buffer.from(patched.modifiedContent, 'utf8'), remotePath);
        uploadedOk = true;
        track(STEPS.UPLOAD, 'success', `${fileName}: 업로드 완료`, { file: fileName, remotePath });

        const diff = createUnifiedDiffPatch(fileName, originalContent, patched.modifiedContent);
        uploaded.push({
          file: fileName,
          remotePath,
          remoteBackupPath,
          localBackupPath,
          method: patched.method,
          diff,
        });

        processed += 1;
        emitProgress(processed, totalUnits, `${fileName}: 처리 완료 (${processed}/${totalUnits})`, {
          file: fileName,
        });
      } catch (fileErr) {
        track(STEPS.ERROR, 'error', `${fileName}: ${fileErr.message}`, { file: fileName });

        if (uploadedOk && originalContent) {
          await rollbackFile(client, remotePath, remoteBackupPath, track, fileName);
        }

        failed.push({ file: fileName, error: fileErr.message, remoteBackupPath });
        processed += 1;
        emitProgress(processed, totalUnits, `${fileName}: 실패 (${processed}/${totalUnits})`, {
          file: fileName,
        });
      }
    }

    // Root SEO config files (robots.txt / sitemap.xml / .htaccess)
    for (const rootFile of rootConfigs) {
      const rootRel = normalizeRelativePath(rootFile.name);
      const remotePath = joinRemote(targetDirectory, rootRel);
      const remoteBackupPath = joinRemote(remoteBackupDir, rootRel);
      const localBackupPath = path.join(localBackupRoot, ...rootRel.split('/'));
      try {
        track(STEPS.INJECT, 'running', `${rootFile.name}: 루트 SEO 설정 업로드 중...`, {
          file: rootFile.name,
        });
        let existed = false;
        try {
          existed = await client.exists(remotePath);
        } catch {
          existed = false;
        }
        if (existed) {
          const prev = await client.downloadBuffer(remotePath);
          writeLocalBackupFile(localBackupPath, prev);
          await writeRemoteBackupFile(client, remoteBackupPath, prev);
        } else {
          writeLocalBackupFile(localBackupPath, rootFile.content, 'utf8');
        }
        await ensureRemoteParentDir(client, remotePath);
        await client.uploadBuffer(Buffer.from(rootFile.content, 'utf8'), remotePath);
        rootFilesUploaded.push({
          file: rootFile.name,
          remotePath,
          remoteBackupPath,
          localBackupPath,
          method: 'root-config',
        });
        uploaded.push({
          file: rootFile.name,
          remotePath,
          remoteBackupPath,
          localBackupPath,
          method: 'root-config',
          diff: createUnifiedDiffPatch(rootFile.name, '', rootFile.content),
        });
        processed += 1;
        emitProgress(processed, totalUnits, `${rootFile.name}: 업로드 완료 (${processed}/${totalUnits})`, {
          file: rootFile.name,
        });
      } catch (rootErr) {
        failed.push({ file: rootFile.name, error: rootErr.message, remoteBackupPath });
        processed += 1;
        track(STEPS.ERROR, 'error', `${rootFile.name}: ${rootErr.message}`, { file: rootFile.name });
      }
    }

    if (uploaded.length === 0 && failed.length > 0) {
      const err = new Error(`원격 패치 실패: ${failed.map((f) => f.file).join(', ')}`);
      err.code = 'REMOTE_PATCH_FAILED';
      err.status = 500;
      err.details = { failed, logs };
      throw err;
    }

    if (uploaded.length === 0) {
      // 스캔 결과 이미 최적화 — 실패가 아니라 안내 성공
      if (failed.length === 0) {
        track(STEPS.COMPLETE, 'success', '원격 소스 진단 완료 — 패치할 이슈 없음', {
          backupCount: skipped.length,
          patchedCount: 0,
          progress: 100,
          current: totalUnits,
          total: totalUnits,
          remoteBackupDir,
        });
        return {
          jobId,
          ok: true,
          status: 'COMPLETED_NO_ISSUES',
          code: 'COMPLETED_NO_ISSUES',
          message: '원격 소스 스캔 결과 패치할 SEO 이슈가 없습니다. (이미 최적화된 상태로 보입니다.)',
          protocol: client.protocol,
          host: connection.host,
          targetDirectory,
          domain,
          timestamp,
          localBackupDir: localBackupRoot,
          localBackupDirUrl: `/storage/backups/${domain}_${timestamp}`,
          remoteBackupDir,
          remoteBackupDirName,
          patchFileDownloadUrl: null,
          backupCount: skipped.length,
          patchedFileCount: 0,
          skippedFileCount: skipped.length,
          failedFileCount: 0,
          rootFilesUploaded: [],
          targetUrl: auditContext?.targetUrl || null,
          uploaded: [],
          skipped,
          failed: [],
          gitUnifiedDiff: '',
          logs,
          auditId: auditId || null,
          progress: 100,
        };
      }

      const detail = skipped.length
        ? skipped.map((s) => `${s.file}(${s.reason || 'skip'})`).join(', ')
        : '패치 대상 없음';
      const err = new Error(
        `주입할 SEO 스니펫이 없거나 파일 구조를 인식하지 못했습니다. ` +
          `폴백(Organization/WebSite JSON-LD) 시도 후에도 변경된 파일이 없습니다. ` +
          `시도: ${detail}. head.sub.php / index.php 존재 여부와 쓰기 권한을 확인하세요.`
      );
      err.code = 'PATCH_NO_CHANGES';
      err.status = 400;
      err.details = { skipped, failed, logs };
      throw err;
    }

    const gitUnifiedDiff = uploaded.map((u) => u.diff).join('\n');
    const patchFilename = `remote_${domain}_${timestamp}.patch`;
    const patchFilePath = path.join(PATCHES_DIR, patchFilename);
    fs.writeFileSync(patchFilePath, gitUnifiedDiff, 'utf8');

    track(STEPS.COMPLETE, 'success', `원격 SEO 주입 완료 · 성공 ${uploaded.length} · 스킵 ${skipped.length} · 실패 ${failed.length}`, {
      backupCount: uploaded.length + skipped.length,
      patchedCount: uploaded.length,
      progress: 100,
      current: totalUnits,
      total: totalUnits,
      remoteBackupDir,
    });

    return {
      jobId,
      protocol: client.protocol,
      host: connection.host,
      targetDirectory,
      domain,
      timestamp,
      localBackupDir: localBackupRoot,
      localBackupDirUrl: `/storage/backups/${domain}_${timestamp}`,
      remoteBackupDir,
      remoteBackupDirName,
      patchFileDownloadUrl: `/storage/patches/${patchFilename}`,
      backupCount: uploaded.length + skipped.length + failed.filter((f) => f.remoteBackupPath).length,
      patchedFileCount: uploaded.length,
      skippedFileCount: skipped.length,
      failedFileCount: failed.length,
      rootFilesUploaded,
      targetUrl: auditContext?.targetUrl || null,
      uploaded: uploaded.map(({ file, remotePath, remoteBackupPath, localBackupPath, method }) => ({
        file,
        remotePath,
        remoteBackupPath,
        localBackupPath,
        method,
      })),
      skipped,
      failed,
      gitUnifiedDiff,
      logs,
      auditId,
      progress: 100,
    };
  } catch (err) {
    const { isConnectionError } = require('./remoteFtpClient');
    const connectFail = isConnectionError(err);
    const message = connectFail
      ? 'FTP 접속 실패: 호스트/포트 정보를 확인하세요'
      : err.message || '원격 패치 중 오류가 발생했습니다.';
    track(STEPS.ERROR, 'error', message, {
      progress: connectFail ? 0 : 100,
      code: err.code || (connectFail ? 'REMOTE_CONNECTION_FAILED' : 'REMOTE_PATCH_FAILED'),
    });
    if (connectFail && err.code !== 'REMOTE_CONNECTION_FAILED') {
      const { connectionFailedError } = require('./remoteFtpClient');
      throw connectionFailedError(err);
    }
    throw err;
  } finally {
    if (client) {
      try {
        await client.end();
      } catch {
        /* ignore */
      }
    }
  }
}

/**
 * 특정 작업의 원격 백업으로 전체 롤백
 */
async function rollbackRemotePatch({ connection, uploadedFiles, onEvent }) {
  const emit = createEmitter(onEvent);
  const results = [];

  return withRemoteClient(connection, async (client) => {
    for (const item of uploadedFiles || []) {
      const ok = await rollbackFile(
        client,
        item.remotePath,
        item.remoteBackupPath,
        emit,
        item.file
      );
      results.push({ file: item.file, ok });
    }
    return { ok: results.every((r) => r.ok), results };
  });
}

module.exports = {
  testRemoteConnection,
  executeRemotePatch,
  rollbackRemotePatch,
  prioritizePatchTargets,
  listPatchTargets,
  STEPS,
  BACKUPS_DIR,
};
