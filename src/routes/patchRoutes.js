const express = require('express');
const multer = require('multer');
const { generatePatch, generateMultiPatch, isSeoRelatedFile } = require('../engines/patchGenerator');
const { processLocalAutoInject } = require('../engines/localAutoInjectEngine');
const {
  executeRemotePatch,
  rollbackRemotePatch,
} = require('../engines/remotePatchEngine');
const { connectAndScan } = require('./ftpRoutes');

const router = express.Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 50 * 1024 * 1024, files: 100 },
  fileFilter: (_req, file, cb) => {
    const allowed = /\.(php|html|htm|tsx|jsx|js|ts|blade\.php|zip)$/i;
    if (allowed.test(file.originalname)) {
      cb(null, true);
    } else {
      cb(new Error('지원하지 않는 파일 형식입니다. (php, html, tsx, jsx, zip 등)'));
    }
  },
});

const uploadMiddleware = upload.fields([
  { name: 'file', maxCount: 1 },
  { name: 'files', maxCount: 100 },
]);

function errorResponse(res, status, code, message, details = null) {
  const body = {
    error: true,
    code,
    message,
    timestamp: new Date().toISOString(),
  };
  if (details) body.details = details;
  return res.status(status).json(body);
}

function getDb(req) {
  return req.app.locals.db;
}

function parseTargetIssues(raw) {
  if (!raw) return null;
  if (Array.isArray(raw)) return raw;
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return raw.split(',').map((s) => s.trim()).filter(Boolean);
  }
}

function loadAuditIssues(db, auditId, targetIssueIds = null) {
  const audit = db.prepare('SELECT * FROM audits WHERE id = ?').get(auditId);
  if (!audit) return null;

  let issues = db
    .prepare(
      `SELECT id, category, code, severity, title, description,
              impact_reason AS impactReason, suggested_fix AS suggestedFix,
              cms_code_json AS cmsCodeJson, est_minutes AS estMinutes
       FROM issues WHERE audit_id = ?`
    )
    .all(auditId);

  issues = issues.map((issue) => {
    let cmsMeta = {};
    if (issue.cmsCodeJson) {
      try {
        cmsMeta = JSON.parse(issue.cmsCodeJson);
      } catch {
        cmsMeta = {};
      }
    }
    return {
      ...issue,
      cmsCode: cmsMeta.cmsCode || null,
      cmsCodePrimary: cmsMeta.cmsCodePrimary || null,
    };
  });

  if (targetIssueIds && targetIssueIds.length > 0) {
    issues = issues.filter((i) => targetIssueIds.includes(i.id));
  } else {
    issues = issues.filter((i) => i.severity !== 'PASS');
  }

  let parsed = {};
  if (audit.raw_json) {
    try {
      parsed = JSON.parse(audit.raw_json);
    } catch {
      parsed = {};
    }
  }

  return { audit, issues, parsed };
}

function parseJsonBodyField(raw) {
  if (!raw) return null;
  if (typeof raw === 'object') return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

/**
 * 클라이언트 auditResult(또는 DB raw_json)에서 패처용 auditContext를 만든다.
 */
function buildAuditContextFromSources({ loaded, baseUrl = '', clientAuditResult = null } = {}) {
  const fromDb = loaded
    ? {
        targetUrl: loaded.audit?.target_url || baseUrl || '',
        parsed: loaded.parsed?.parsed || loaded.parsed || {},
        issues: loaded.issues || [],
      }
    : null;

  const fromClient = clientAuditResult
    ? {
        targetUrl:
          clientAuditResult.targetUrl ||
          clientAuditResult.target_url ||
          clientAuditResult.url ||
          clientAuditResult.parsed?.url ||
          baseUrl ||
          '',
        parsed: clientAuditResult.parsed || clientAuditResult.auditResult?.parsed || clientAuditResult,
        issues: clientAuditResult.issues || clientAuditResult.auditResult?.issues || [],
      }
    : null;

  if (!fromDb && !fromClient) {
    return baseUrl ? { targetUrl: baseUrl, parsed: {}, issues: [] } : null;
  }

  const targetUrl = fromDb?.targetUrl || fromClient?.targetUrl || baseUrl || '';
  const parsed = {
    ...(fromClient?.parsed || {}),
    ...(fromDb?.parsed || {}),
  };
  // DB 이슈 우선, 없으면 클라이언트 이슈
  const issues = (fromDb?.issues && fromDb.issues.length > 0 ? fromDb.issues : null) || fromClient?.issues || [];

  return { targetUrl, parsed, issues };
}

function collectUploadedFiles(req) {
  const single = req.files?.file?.[0];
  const multi = req.files?.files || [];

  if (single) {
    return [{
      buffer: single.buffer,
      originalname: single.originalname,
      relativePath: single.originalname,
    }];
  }

  return multi.map((f) => ({
    buffer: f.buffer,
    originalname: f.originalname,
    relativePath: f.originalname,
  }));
}

function normalizeFileEntries(rawFiles, filterSeo = false) {
  let entries = rawFiles.map((f) => ({
    filename: f.originalname,
    relativePath: (f.relativePath || f.originalname).replace(/\\/g, '/'),
    content: f.buffer.toString('utf8'),
  }));

  if (filterSeo) {
    entries = entries.filter((f) => isSeoRelatedFile(f.relativePath));
  }

  return entries;
}

/**
 * 로컬 파일/폴더/.zip → SEO/GEO/Schema 자동 진단 + 스니펫 주입 + Diff
 * auditId가 있으면 URL 진단 이슈와 병합하고, 없어도 업로드 파일 자체에서 자동 진단한다.
 */
router.post('/generate', (req, res, next) => {
  uploadMiddleware(req, res, (err) => {
    if (err) {
      return errorResponse(
        res,
        err.code === 'LIMIT_FILE_SIZE' ? 413 : 400,
        err.code || 'UPLOAD_ERROR',
        err.message || '파일 업로드에 실패했습니다.'
      );
    }
    next();
  });
}, async (req, res) => {
  const db = getDb(req);
  const rawFiles = collectUploadedFiles(req);

  if (rawFiles.length === 0) {
    return errorResponse(res, 400, 'MISSING_FILE', 'file 또는 files[] 필드(업로드 파일)는 필수입니다.');
  }

  const {
    auditId,
    cmsType = 'UNKNOWN',
    filterSeoOnly = 'true',
    baseUrl = '',
    autoInject = 'true',
    selectionMode = 'smart',
  } = req.body || {};
  const targetIssueIds = parseTargetIssues(req.body?.targetIssues);
  const selectedPaths = parseTargetIssues(req.body?.selectedPaths);
  const clientAuditResult =
    parseJsonBodyField(req.body?.auditResult) ||
    parseJsonBodyField(req.body?.auditContext) ||
    null;
  const shouldFilterSeo = filterSeoOnly !== 'false' && rawFiles.length > 1;
  const useAutoInject = autoInject !== 'false';
  const resolvedSelectionMode =
    selectionMode === 'manual' || (selectedPaths && selectedPaths.length > 0 && req.body?.selectionMode === 'manual')
      ? 'manual'
      : 'smart';

  let loaded = null;
  if (auditId) {
    loaded = loadAuditIssues(db, auditId, targetIssueIds);
    if (!loaded) {
      return errorResponse(res, 404, 'AUDIT_NOT_FOUND', '진단 요청을 찾을 수 없습니다.');
    }
  }

  // 기본: 업로드 파일 자동 진단 + 주입 (audit 이슈 있으면 병합)
  if (useAutoInject) {
    const wantsStream =
      String(req.headers.accept || '').includes('text/event-stream') ||
      req.body?.stream === true ||
      req.body?.stream === 'true';

    const combined = buildAuditContextFromSources({
      loaded,
      baseUrl,
      clientAuditResult,
    });
    const auditContext = combined
      ? { targetUrl: combined.targetUrl, parsed: combined.parsed }
      : null;
    const mergedAuditIssues =
      (loaded?.issues && loaded.issues.length > 0 ? loaded.issues : null) ||
      (combined?.issues && combined.issues.length > 0 ? combined.issues : null) ||
      null;

    const runInject = async (onProgress) =>
      processLocalAutoInject({
        files: rawFiles.map((f) => ({
          buffer: f.buffer,
          originalname: f.originalname,
          relativePath: f.relativePath || f.originalname,
        })),
        cmsType,
        baseUrl: baseUrl || combined?.targetUrl || loaded?.audit?.target_url || '',
        auditIssues: mergedAuditIssues,
        auditContext,
        originalFilename:
          rawFiles.length === 1 ? rawFiles[0].originalname : 'project_folder.zip',
        selectionMode: resolvedSelectionMode,
        selectedPaths,
        onProgress,
      });

    if (wantsStream) {
      beginSse(res);
      try {
        const result = await runInject((event) => writeSse(res, 'progress', event));

        if (auditId && result.status !== 'COMPLETED_NO_ISSUES') {
          try {
            db.prepare(
              `INSERT INTO patches (id, audit_id, original_filename, patched_file_path, patch_file_path, git_diff_text, commit_message)
               VALUES (?, ?, ?, ?, ?, ?, ?)`
            ).run(
              result.patchId || result.jobId,
              auditId,
              result.originalFilename,
              result.patchedFilePath || '',
              result.patchFilePath || '',
              result.gitUnifiedDiff || '',
              result.commitMessage || ''
            );
          } catch (dbErr) {
            console.warn('[patch/generate] patches insert skipped:', dbErr.message);
          }
        }

        writeSse(res, 'result', {
          ...result,
          patchId: result.patchId || result.jobId,
          autoDiagnosed: true,
          status: result.status || 'SUCCESS',
        });
        return res.end();
      } catch (err) {
        writeSse(res, 'error', {
          error: true,
          code: err.code || 'PATCH_GENERATION_FAILED',
          message: err.message || '패치 생성에 실패했습니다.',
          details: err.details || null,
        });
        return res.end();
      }
    }

    try {
      const result = await runInject(null);

      if (result.status === 'COMPLETED_NO_ISSUES') {
        return res.status(200).json({
          ...result,
          message: result.message,
          patchedFileCount: 0,
          issueCount: 0,
          failCount: 0,
          targetIssues: [],
          scannedFileCount: result.scannedFileCount || rawFiles.length,
          backupStatus: result.backupStatus || 'ok',
        });
      }

      if (auditId) {
        try {
          db.prepare(
            `INSERT INTO patches (id, audit_id, original_filename, patched_file_path, patch_file_path, git_diff_text, commit_message)
             VALUES (?, ?, ?, ?, ?, ?, ?)`
          ).run(
            result.patchId || result.jobId,
            auditId,
            result.originalFilename,
            result.patchedFilePath || '',
            result.patchFilePath || '',
            result.gitUnifiedDiff || '',
            result.commitMessage || ''
          );
        } catch (dbErr) {
          console.warn('[patch/generate] patches insert skipped:', dbErr.message);
        }
      }

      return res.json({
        patchId: result.patchId || result.jobId,
        patchedFileDownloadUrl: result.patchedFileDownloadUrl,
        patchedZipUrl: result.patchedZipUrl || result.patchedFileDownloadUrl,
        patchedSingleFileUrl: result.patchedSingleFileUrl || null,
        patchFileDownloadUrl: result.patchFileDownloadUrl,
        patchedFileUrl: result.patchedFileUrl,
        patchFileUrl: result.patchFileUrl,
        backupZipUrl: result.backupZipUrl,
        backupFiles: result.backupFiles || [],
        bundleZipUrl: result.bundleZipUrl || null,
        bundleFilename: result.bundleFilename || null,
        backupStatus: result.backupStatus || 'ok',
        backupDir: result.backupDir,
        gitUnifiedDiff: result.gitUnifiedDiff,
        commitMessage: result.commitMessage,
        originalFilename: result.originalFilename,
        patchedFilenames: result.patchedFilenames || [result.originalFilename],
        patchedFileCount: result.patchedFileCount || 1,
        scannedFileCount: result.scannedFileCount || rawFiles.length,
        targetFileCount: result.targetFileCount || result.patchedFileCount || 1,
        mode: result.mode || (rawFiles.length > 1 ? 'multi' : 'single'),
        selectionMode: result.selectionMode || resolvedSelectionMode,
        targetIssues: result.targetIssues || [],
        issueCount: result.issueCount || 0,
        failCount: result.failCount || 0,
        detectedIssues: result.detectedIssues || [],
        files: result.files || [],
        skipped: result.skipped || [],
        localWriteFiles: result.localWriteFiles || [],
        naming: result.naming || null,
        autoDiagnosed: true,
        status: result.status || 'SUCCESS',
      });
    } catch (err) {
      return errorResponse(
        res,
        err.status || 500,
        err.code || 'PATCH_GENERATION_FAILED',
        err.message || '패치 생성에 실패했습니다.',
        err.details || null
      );
    }
  }

  // autoInject=false 인 레거시 경로: 기존 audit 이슈 기반 generatePatch
  if (!auditId || !loaded) {
    return errorResponse(
      res,
      400,
      'MISSING_AUDIT_ID',
      'auditId가 없거나 자동 주입이 비활성화된 경우 URL 진단이 필요합니다.'
    );
  }

  if (loaded.issues.length === 0) {
    return errorResponse(res, 400, 'NO_TARGET_ISSUES', '패치할 이슈가 없습니다.');
  }

  const fileEntries = normalizeFileEntries(rawFiles, shouldFilterSeo);

  if (fileEntries.length === 0) {
    return errorResponse(
      res,
      400,
      'NO_SEO_FILES',
      '프론트 화면 출력용 핵심 레이아웃 파일(<head>/<html> 마크업)을 자동 감지하지 못했습니다.'
    );
  }

  try {
    const combined = buildAuditContextFromSources({
      loaded,
      baseUrl,
      clientAuditResult,
    });
    const auditContext = {
      targetUrl: combined?.targetUrl || loaded.audit.target_url,
      parsed: combined?.parsed || loaded.parsed?.parsed || loaded.parsed,
    };

    const result = fileEntries.length === 1 && rawFiles.length === 1
      ? generatePatch({
          originalContent: fileEntries[0].content,
          filename: fileEntries[0].relativePath,
          issues: loaded.issues,
          auditContext,
          cmsType,
        })
      : generateMultiPatch({
          files: fileEntries,
          issues: loaded.issues,
          auditContext,
          cmsType,
        });

    db.prepare(
      `INSERT INTO patches (id, audit_id, original_filename, patched_file_path, patch_file_path, git_diff_text, commit_message)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(
      result.patchId,
      auditId,
      result.originalFilename,
      result.patchedFilePath,
      result.patchFilePath,
      result.gitUnifiedDiff,
      result.commitMessage
    );

    return res.json({
      patchId: result.patchId,
      patchedFileDownloadUrl: result.patchedFileDownloadUrl,
      patchFileDownloadUrl: result.patchFileDownloadUrl,
      patchedFileUrl: result.patchedFileUrl,
      patchFileUrl: result.patchFileUrl,
      gitUnifiedDiff: result.gitUnifiedDiff,
      commitMessage: result.commitMessage,
      originalFilename: result.originalFilename,
      patchedFilenames: result.patchedFilenames || [result.originalFilename],
      patchedFileCount: result.patchedFileCount || 1,
      mode: result.mode || (fileEntries.length > 1 ? 'multi' : 'single'),
      targetIssues: loaded.issues.map((i) => i.id),
      issueCount: loaded.issues.length,
      failCount: loaded.issues.filter((i) => i.severity === 'FAIL').length,
      autoDiagnosed: false,
    });
  } catch (err) {
    return errorResponse(
      res,
      err.status || 500,
      err.code || 'PATCH_GENERATION_FAILED',
      err.message || '패치 생성에 실패했습니다.'
    );
  }
});

function parseRemoteConnection(body = {}) {
  const protocol = String(body.protocol || 'sftp').toLowerCase() === 'ftp' ? 'ftp' : 'sftp';
  const host = String(body.host || '').trim();
  const username = String(body.username || '').trim();
  const password = body.password != null ? String(body.password) : '';
  const targetDirectory = String(body.targetDirectory || body.targetPath || '/').trim() || '/';
  let port = Number(body.port);

  if (!Number.isFinite(port) || port <= 0) {
    port = protocol === 'ftp' ? 21 : 22;
  }

  return { protocol, host, port, username, password, targetDirectory };
}

function validateRemoteConnection(conn) {
  if (!conn.host) return '호스트(Host)는 필수입니다.';
  if (!conn.username) return 'Username은 필수입니다.';
  if (!conn.password) return 'Password는 필수입니다.';
  return null;
}

function writeSse(res, event, data) {
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  // 프록시/압축 버퍼에 진행률 이벤트가 갇히지 않도록 즉시 flush
  if (typeof res.flush === 'function') {
    try {
      res.flush();
    } catch {
      /* ignore */
    }
  }
}

function beginSse(res) {
  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  if (typeof res.flushHeaders === 'function') res.flushHeaders();
}

/** 패치 대상 WARN/FAIL 이슈 0건 — 시스템 오류가 아닌 최적화 완료 안내 */
function buildCompletedNoIssuesResult(loaded, connection) {
  const message =
    '진단된 SEO 이슈가 없습니다. (모든 항목이 최적화 상태입니다.)';
  return {
    status: 'COMPLETED_NO_ISSUES',
    ok: true,
    code: 'COMPLETED_NO_ISSUES',
    message,
    jobId: null,
    protocol: connection.protocol || 'sftp',
    host: connection.host || '',
    targetUrl: loaded?.audit?.target_url || '',
    patchedFileCount: 0,
    backupCount: 0,
    failedFileCount: 0,
    uploaded: [],
    skipped: [],
    failed: [],
    gitUnifiedDiff: '',
    logs: [
      {
        step: 'complete',
        status: 'info',
        message: `[안내] ${message}`,
        progress: 100,
        timestamp: new Date().toISOString(),
      },
    ],
  };
}

function respondCompletedNoIssues(res, wantsStream, result) {
  if (wantsStream) {
    beginSse(res);
    for (const log of result.logs || []) {
      writeSse(res, 'log', log);
    }
    writeSse(res, 'result', result);
    return res.end();
  }
  return res.status(200).json(result);
}

/** FTP/SFTP 접속 테스트 (+ Target Directory 스캔) */
router.post('/remote/test', async (req, res) => {
  const connection = parseRemoteConnection(req.body);
  const validationError = validateRemoteConnection(connection);
  if (validationError) {
    return errorResponse(res, 400, 'INVALID_CONNECTION', validationError);
  }

  try {
    const result = await connectAndScan(connection);
    return res.status(200).json(result);
  } catch (err) {
    return errorResponse(
      res,
      err.status || 400,
      err.code || 'REMOTE_CONNECTION_FAILED',
      err.message || '원격 서버 접속에 실패했습니다.'
    );
  }
});

/** 원격 작업 경로 스캔 (alias) */
router.post('/remote/scan', async (req, res) => {
  const connection = parseRemoteConnection(req.body);
  const validationError = validateRemoteConnection(connection);
  if (validationError) {
    return errorResponse(res, 400, 'INVALID_CONNECTION', validationError);
  }

  try {
    const result = await connectAndScan(connection);
    return res.status(200).json(result);
  } catch (err) {
    return errorResponse(
      res,
      err.status || 400,
      err.code || 'REMOTE_SCAN_FAILED',
      err.message || '원격 경로 스캔에 실패했습니다.'
    );
  }
});

/**
 * 백업 후 원격 SEO 코드 자동 주입 (SSE 스트림)
 * Content-Type: text/event-stream
 * events: log | result | error
 *
 * auditId는 선택 — 없으면 원격 소스를 직접 스캔해 합성 이슈로 주입(autoInject).
 */
router.post('/remote/execute', async (req, res) => {
  const db = getDb(req);
  const connection = parseRemoteConnection(req.body);
  const validationError = validateRemoteConnection(connection);
  if (validationError) {
    return errorResponse(res, 400, 'INVALID_CONNECTION', validationError);
  }

  const { auditId, cmsType = 'UNKNOWN' } = req.body || {};
  const targetIssueIds = parseTargetIssues(req.body?.targetIssues);
  const autoInject = req.body?.autoInject !== 'false' && req.body?.autoInject !== false;
  const clientAuditResult =
    parseJsonBodyField(req.body?.auditResult) ||
    parseJsonBodyField(req.body?.auditContext) ||
    null;

  let loaded = null;
  if (auditId) {
    loaded = loadAuditIssues(db, auditId, targetIssueIds);
    if (!loaded) {
      return errorResponse(res, 404, 'AUDIT_NOT_FOUND', '진단 요청을 찾을 수 없습니다.');
    }
  }

  const wantsStream = String(req.headers.accept || '').includes('text/event-stream')
    || req.body?.stream === true
    || req.body?.stream === 'true';

  // 레거시: autoInject=false 이고 진단 이슈 0건이면 안내 종료
  // autoInject=true(기본)면 이슈 0건이어도 원격 소스 스캔으로 재진단
  if (loaded && loaded.issues.length === 0 && !autoInject) {
    return respondCompletedNoIssues(
      res,
      wantsStream,
      buildCompletedNoIssuesResult(loaded, connection)
    );
  }

  if (!loaded && !autoInject) {
    return errorResponse(
      res,
      400,
      'MISSING_AUDIT_ID',
      'auditId가 없거나 자동 주입이 비활성화된 경우 URL 진단이 필요합니다.'
    );
  }

  if (wantsStream) {
    beginSse(res);
  }

  try {
    const combined = buildAuditContextFromSources({
      loaded,
      baseUrl: '',
      clientAuditResult,
    });
    const auditContext = combined
      ? {
          targetUrl:
            combined.targetUrl ||
            (connection.host
              ? `https://${String(connection.host).replace(/^https?:\/\//i, '')}`
              : ''),
          parsed: combined.parsed,
        }
      : {
          targetUrl: connection.host
            ? `https://${String(connection.host).replace(/^https?:\/\//i, '')}`
            : '',
          parsed: null,
        };

    const result = await executeRemotePatch({
      connection,
      auditId: auditId || null,
      issues: (loaded?.issues && loaded.issues.length > 0 ? loaded.issues : null) || combined?.issues || [],
      auditContext,
      cmsType,
      domainHint: combined?.targetUrl || loaded?.audit?.target_url || connection.host,
      autoInject,
      onEvent: wantsStream
        ? (event) => writeSse(res, 'log', event)
        : undefined,
    });
    result.status = result.status || 'SUCCESS';
    result.ok = true;

    if (auditId && result.status !== 'COMPLETED_NO_ISSUES') {
      db.prepare(
        `INSERT INTO patches (id, audit_id, original_filename, patched_file_path, patch_file_path, git_diff_text, commit_message)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run(
        result.jobId,
        auditId,
        result.uploaded.map((u) => u.file).join(', '),
        result.localBackupDir,
        pathBasenameSafe(result.patchFileDownloadUrl),
        result.gitUnifiedDiff,
        `fix(seo): remote ${result.protocol.toUpperCase()} auto-inject (${result.patchedFileCount} files)`
      );
    }

    if (wantsStream) {
      writeSse(res, 'result', result);
      return res.end();
    }

    return res.json(result);
  } catch (err) {
    if (wantsStream) {
      writeSse(res, 'error', {
        error: true,
        code: err.code || 'REMOTE_PATCH_FAILED',
        message: err.message || '원격 패치에 실패했습니다.',
        details: err.details || null,
      });
      return res.end();
    }

    return errorResponse(
      res,
      err.status || 500,
      err.code || 'REMOTE_PATCH_FAILED',
      err.message || '원격 패치에 실패했습니다.'
    );
  }
});

/** 원격 백업 기반 롤백 */
router.post('/remote/rollback', async (req, res) => {
  const connection = parseRemoteConnection(req.body);
  const validationError = validateRemoteConnection(connection);
  if (validationError) {
    return errorResponse(res, 400, 'INVALID_CONNECTION', validationError);
  }

  const uploadedFiles = Array.isArray(req.body?.uploadedFiles) ? req.body.uploadedFiles : [];
  if (uploadedFiles.length === 0) {
    return errorResponse(res, 400, 'MISSING_FILES', '롤백할 uploadedFiles 목록이 필요합니다.');
  }

  try {
    const result = await rollbackRemotePatch({ connection, uploadedFiles });
    return res.json(result);
  } catch (err) {
    return errorResponse(
      res,
      500,
      'REMOTE_ROLLBACK_FAILED',
      err.message || '원격 롤백에 실패했습니다.'
    );
  }
});

function pathBasenameSafe(urlOrPath) {
  if (!urlOrPath) return '';
  const parts = String(urlOrPath).replace(/\\/g, '/').split('/');
  return parts[parts.length - 1] || urlOrPath;
}

module.exports = router;
