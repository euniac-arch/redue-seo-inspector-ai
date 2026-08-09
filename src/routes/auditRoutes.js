const express = require('express');
const { randomUUID } = require('crypto');
const { runSeoAudit, isValidUrl, normalizeUrl } = require('../engines/seoEvaluator');
const { enrichAuditResults } = require('../engines/aiGenerator');
const { getIssueSolutionGuide } = require('../engines/issueSolutionGuide');

const router = express.Router();

const auditJobs = new Map();

function errorResponse(res, status, code, message) {
  return res.status(status).json({
    error: true,
    code,
    message,
    timestamp: new Date().toISOString(),
  });
}

function getDb(req) {
  return req.app.locals.db;
}

/**
 * raw_json.raw.cwvMetrics에서 LCP/CLS를 추출해 API 응답용으로 정규화한다.
 * LCP는 ms → 초 단위 표시 문자열(예: "0.58s"), CLS는 소수 3자리 문자열.
 */
function extractCwvFromParsed(parsed) {
  const metrics = parsed?.raw?.cwvMetrics || parsed?.cwvMetrics || {};
  let lcpMs = metrics.lcp;
  let clsVal = metrics.cls;

  if (typeof lcpMs === 'string' && lcpMs.trim() !== '' && lcpMs !== '—') {
    const n = Number.parseFloat(lcpMs);
    if (Number.isFinite(n)) {
      // "0.58s" 형태면 초 → ms, "576ms"/숫자면 ms로 간주
      lcpMs = /s$/i.test(String(lcpMs).trim()) && !/ms$/i.test(String(lcpMs).trim())
        ? n * 1000
        : n;
    } else {
      lcpMs = null;
    }
  }

  if (typeof clsVal === 'string' && clsVal.trim() !== '' && clsVal !== '—') {
    const n = Number.parseFloat(clsVal);
    clsVal = Number.isFinite(n) ? n : null;
  }

  const lcpNum = Number.isFinite(Number(lcpMs)) ? Number(lcpMs) : null;
  const clsNum = Number.isFinite(Number(clsVal)) ? Number(clsVal) : null;

  return {
    cwvMetrics: {
      lcp: lcpNum,
      cls: clsNum,
    },
    lcp: lcpNum == null ? null : `${(lcpNum / 1000).toFixed(2)}s`,
    cls: clsNum == null ? null : clsNum.toFixed(3),
  };
}

function createProgressTracker(auditId) {
  const job = {
    auditId,
    progress: 0,
    currentStep: '대기 중...',
    status: 'PROCESSING',
    subscribers: new Set(),
  };
  auditJobs.set(auditId, job);
  return job;
}

function broadcastProgress(auditId, progress, currentStep, status = 'PROCESSING') {
  const job = auditJobs.get(auditId);
  if (!job) return;

  job.progress = progress;
  job.currentStep = currentStep;
  job.status = status;

  const payload = `data: ${JSON.stringify({ progress, currentStep, status })}\n\n`;
  for (const res of job.subscribers) {
    res.write(payload);
  }

  if (status === 'COMPLETED' || status === 'FAILED') {
    for (const res of job.subscribers) {
      res.end();
    }
    job.subscribers.clear();
  }
}

function saveAuditResult(db, auditId, result) {
  const rawJson = JSON.stringify({
    parsed: result.parsed,
    raw: result.raw,
    crawlMethod: result.crawlMethod,
    httpStatus: result.httpStatus,
    aiProvider: result.aiProvider,
    geoGrade: result.geoGrade,
    cmsType: result.cmsType || null,
    modelRouting: result.modelRouting || null,
    precisionAnalysis: result.precisionAnalysis || null,
  });

  db.prepare(
    `UPDATE audits SET
      target_url = ?,
      status = 'COMPLETED',
      overall_score = ?,
      security_score = ?,
      meta_score = ?,
      schema_score = ?,
      perf_score = ?,
      ai_vis_score = ?,
      raw_json = ?,
      ai_summary = ?
    WHERE id = ?`
  ).run(
    result.targetUrl,
    result.scores.overall,
    result.scores.security,
    result.scores.meta,
    result.scores.schema,
    result.scores.performance,
    result.scores.aiVisibility,
    rawJson,
    result.aiSummary || null,
    auditId
  );

  const insertIssue = db.prepare(
    `INSERT INTO issues (
      id, audit_id, category, code, severity, title, description,
      impact_reason, suggested_fix, cms_code_json, est_minutes
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );

  const insertMany = db.transaction((issues) => {
    for (const issue of issues) {
      const cmsPayload = issue.cmsCode
        ? JSON.stringify({
            cmsCode: issue.cmsCode,
            cmsCodePrimary: issue.cmsCodePrimary,
            aiExplanation: issue.aiExplanation,
            aiSource: issue.aiSource,
            solutionGuide: issue.solutionGuide || null,
          })
        : issue.solutionGuide
          ? JSON.stringify({ solutionGuide: issue.solutionGuide })
          : null;

      insertIssue.run(
        issue.id,
        auditId,
        issue.category,
        issue.code,
        issue.severity,
        issue.title,
        issue.description,
        issue.impactReason || null,
        issue.suggestedFix || null,
        cmsPayload,
        15
      );
    }
  });

  insertMany(result.issues);
}

async function executeAudit(db, auditId, url, cmsType, { rediagnose = false } = {}) {
  createProgressTracker(auditId);

  try {
    const result = await runSeoAudit(url, (progress, step) => {
      broadcastProgress(auditId, progress, step);
    });

    const enriched = await enrichAuditResults(result, {
      cmsType,
      rediagnose,
      onProgress: (progress, step) => broadcastProgress(auditId, progress, step),
    });

    const finalResult = {
      ...result,
      cmsType,
      issues: enriched.issues,
      scores: enriched.scores,
      aiSummary: enriched.aiSummary,
      aiProvider: enriched.aiProvider,
      geoGrade: enriched.geoGrade,
      modelRouting: enriched.modelRouting || null,
      precisionAnalysis: enriched.precisionAnalysis || null,
    };

    saveAuditResult(db, auditId, finalResult);
    broadcastProgress(auditId, 100, '진단 완료!', 'COMPLETED');
  } catch (err) {
    db.prepare(`UPDATE audits SET status = 'FAILED', raw_json = ? WHERE id = ?`).run(
      JSON.stringify({ error: err.message, code: err.code }),
      auditId
    );
    broadcastProgress(auditId, 100, err.message || '진단 실패', 'FAILED');
  }
}

function findOrCreateProjectForUrl(db, targetUrl, cmsType = 'UNKNOWN', category) {
  const {
    DEFAULT_PROJECT_CATEGORY,
    normalizeProjectCategory,
  } = require('../constants/projectCategories');

  const existing = db
    .prepare('SELECT id FROM projects WHERE target_url = ? ORDER BY created_at DESC LIMIT 1')
    .get(targetUrl);
  if (existing?.id) return existing.id;

  const projectId = randomUUID();
  let name = targetUrl;
  try {
    name = new URL(targetUrl).hostname.replace(/^www\./i, '') || targetUrl;
  } catch {
    name = targetUrl;
  }

  const normalizedCategory = normalizeProjectCategory(category || DEFAULT_PROJECT_CATEGORY);

  db.prepare(
    `INSERT INTO projects (id, name, target_url, cms_type, category) VALUES (?, ?, ?, ?, ?)`
  ).run(projectId, name, targetUrl, cmsType || 'UNKNOWN', normalizedCategory);

  return projectId;
}

router.post('/', (req, res) => {
  const db = getDb(req);
  const { url, cmsType = 'UNKNOWN', projectId = null, rediagnose = false, rescan = false } = req.body || {};
  const isRediagnose = Boolean(rediagnose || rescan);

  if (!url || typeof url !== 'string') {
    return errorResponse(res, 400, 'MISSING_URL', 'url 필드는 필수입니다.');
  }

  const normalized = normalizeUrl(url);
  if (!isValidUrl(normalized)) {
    return errorResponse(res, 400, 'INVALID_URL_FORMAT', '유효한 HTTP/HTTPS URL 형식이 아닙니다.');
  }

  const auditId = randomUUID();
  let linkedProjectId = projectId || null;

  if (linkedProjectId) {
    const exists = db.prepare('SELECT id FROM projects WHERE id = ?').get(linkedProjectId);
    if (!exists) linkedProjectId = null;
  }
  if (!linkedProjectId) {
    linkedProjectId = findOrCreateProjectForUrl(db, normalized, cmsType);
  }

  db.prepare(
    `INSERT INTO audits (id, project_id, target_url, status) VALUES (?, ?, ?, 'PROCESSING')`
  ).run(auditId, linkedProjectId, normalized);

  executeAudit(db, auditId, normalized, cmsType, { rediagnose: isRediagnose }).catch((err) => {
    console.error(`[Audit ${auditId}] Unhandled error:`, err);
  });

  return res.status(202).json({
    auditId,
    projectId: linkedProjectId,
    status: 'PROCESSING',
    rediagnose: isRediagnose,
    sseStreamUrl: `/api/v1/audits/${auditId}/stream`,
  });
});

/**
 * 진단 이력 일괄/전체 삭제
 * body: { ids?: string[], all?: boolean }
 */
router.post('/bulk-delete', (req, res) => {
  const db = getDb(req);
  const { ids, all } = req.body || {};

  try {
    if (all === true) {
      const info = db.prepare('DELETE FROM audits').run();
      return res.json({ ok: true, deleted: info.changes, all: true });
    }

    const list = Array.isArray(ids)
      ? [...new Set(ids.map((id) => String(id || '').trim()).filter(Boolean))]
      : [];
    if (list.length === 0) {
      return errorResponse(res, 400, 'MISSING_IDS', '삭제할 진단 이력 ID가 필요합니다.');
    }

    const del = db.prepare('DELETE FROM audits WHERE id = ?');
    const deleted = db.transaction((rows) => {
      let n = 0;
      for (const id of rows) n += del.run(id).changes;
      return n;
    })(list);

    return res.json({ ok: true, deleted, ids: list, all: false });
  } catch (err) {
    return errorResponse(res, 500, 'AUDIT_DELETE_FAILED', err.message || '진단 이력 삭제에 실패했습니다.');
  }
});

router.get('/:auditId/stream', (req, res) => {
  const { auditId } = req.params;
  const db = getDb(req);

  const audit = db.prepare('SELECT id, status FROM audits WHERE id = ?').get(auditId);
  if (!audit) {
    return errorResponse(res, 404, 'AUDIT_NOT_FOUND', '진단 요청을 찾을 수 없습니다.');
  }

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  let job = auditJobs.get(auditId);

  if (!job) {
    if (audit.status === 'COMPLETED') {
      res.write(`data: ${JSON.stringify({ progress: 100, currentStep: '진단 완료!', status: 'COMPLETED' })}\n\n`);
      return res.end();
    }
    if (audit.status === 'FAILED') {
      res.write(`data: ${JSON.stringify({ progress: 100, currentStep: '진단 실패', status: 'FAILED' })}\n\n`);
      return res.end();
    }
    job = createProgressTracker(auditId);
  }

  job.subscribers.add(res);

  res.write(
    `data: ${JSON.stringify({
      progress: job.progress,
      currentStep: job.currentStep,
      status: job.status,
    })}\n\n`
  );

  req.on('close', () => {
    job.subscribers.delete(res);
  });
});

router.get('/:auditId', (req, res) => {
  const db = getDb(req);
  const { auditId } = req.params;

  const audit = db.prepare('SELECT * FROM audits WHERE id = ?').get(auditId);
  if (!audit) {
    return errorResponse(res, 404, 'AUDIT_NOT_FOUND', '진단 요청을 찾을 수 없습니다.');
  }

  const issues = db
    .prepare(
      `SELECT id, category, code, severity, title, description,
              impact_reason AS impactReason, suggested_fix AS suggestedFix,
              cms_code_json AS cmsCodeJson, est_minutes AS estMinutes
       FROM issues WHERE audit_id = ? ORDER BY
         CASE severity WHEN 'FAIL' THEN 0 WHEN 'WARNING' THEN 1 ELSE 2 END,
         category`
    )
    .all(auditId);

  let parsed = null;
  if (audit.raw_json) {
    try {
      parsed = JSON.parse(audit.raw_json);
    } catch {
      parsed = null;
    }
  }

  const cmsTypeFromRaw = parsed?.cmsType || 'UNKNOWN';
  const cwv = extractCwvFromParsed(parsed);

  return res.json({
    auditId: audit.id,
    projectId: audit.project_id,
    targetUrl: audit.target_url,
    status: audit.status,
    overallScore: audit.overall_score,
    scores: {
      security: audit.security_score,
      meta: audit.meta_score,
      schema: audit.schema_score,
      performance: audit.perf_score,
      aiVisibility: audit.ai_vis_score,
    },
    aiSummary: audit.ai_summary,
    aiProvider: parsed?.aiProvider || null,
    geoGrade: parsed?.geoGrade || null,
    cmsType: parsed?.cmsType || null,
    modelRouting: parsed?.modelRouting || null,
    precisionAnalysis: parsed?.precisionAnalysis || null,
    /** Core Web Vitals — 프론트 점수표 LCP/CLS 바인딩용 */
    cwvMetrics: cwv.cwvMetrics,
    lcp: cwv.lcp,
    cls: cwv.cls,
    estimatedCostKrw: audit.estimated_cost_krw,
    createdAt: audit.created_at,
    issues: issues.map((issue) => {
      let cmsMeta = {};
      if (issue.cmsCodeJson) {
        try {
          cmsMeta = JSON.parse(issue.cmsCodeJson);
        } catch {
          cmsMeta = {};
        }
      }
      const solutionGuide =
        cmsMeta.solutionGuide ||
        getIssueSolutionGuide(issue.code, cmsTypeFromRaw, {
          ...issue,
          cmsCode: cmsMeta.cmsCode,
        });

      return {
        id: issue.id,
        category: issue.category,
        code: issue.code,
        severity: issue.severity,
        title: issue.title,
        description: issue.description,
        impactReason: issue.impactReason,
        suggestedFix: issue.suggestedFix,
        estMinutes: issue.estMinutes,
        cmsCode: cmsMeta.cmsCode || null,
        cmsCodePrimary: cmsMeta.cmsCodePrimary || null,
        aiExplanation: cmsMeta.aiExplanation || null,
        solutionGuide,
      };
    }),
    parsed,
  });
});

module.exports = router;
