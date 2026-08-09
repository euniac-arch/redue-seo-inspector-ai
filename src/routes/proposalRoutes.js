/**
 * Claude AI 기반 ROI 비즈니스 제안서 API
 * POST /api/proposal/pdf
 * POST /api/proposal/pptx
 */

const path = require('path');
const fs = require('fs');
const express = require('express');
const { generateRoiPdfReport, generateRoiPptxReport } = require('../engines/reportGenerator');

const router = express.Router();

const MIME = {
  pdf: 'application/pdf',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};

function errorResponse(res, status, message, details) {
  return res.status(status).json({
    error: message,
    details: details || undefined,
    timestamp: new Date().toISOString(),
  });
}

function getDb(req) {
  return req.app.locals.db;
}

function loadAuditForReport(db, auditId) {
  const audit = db.prepare('SELECT * FROM audits WHERE id = ?').get(auditId);
  if (!audit) return null;

  const issues = db
    .prepare(
      `SELECT id, category, code, severity, title, description,
              impact_reason AS impactReason, suggested_fix AS suggestedFix,
              cms_code_json AS cmsCodeJson, est_minutes AS estMinutes
       FROM issues WHERE audit_id = ?`
    )
    .all(auditId);

  return {
    auditId: audit.id,
    targetUrl: audit.target_url,
    overallScore: audit.overall_score,
    aiSummary: audit.ai_summary,
    scores: {
      security: audit.security_score,
      meta: audit.meta_score,
      schema: audit.schema_score,
      performance: audit.perf_score,
      aiVisibility: audit.ai_vis_score,
    },
    parsed: (() => {
      if (!audit.raw_json) return null;
      try {
        const raw = JSON.parse(audit.raw_json);
        return raw.parsed || raw;
      } catch {
        return null;
      }
    })(),
    issues: issues.map((issue) => {
      let cmsMeta = {};
      if (issue.cmsCodeJson) {
        try {
          cmsMeta = JSON.parse(issue.cmsCodeJson);
        } catch {
          cmsMeta = {};
        }
      }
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
      };
    }),
  };
}

function saveReportRecord(db, auditId, report) {
  db.prepare(`INSERT INTO reports (id, audit_id, type, file_path) VALUES (?, ?, ?, ?)`).run(
    report.reportId,
    auditId,
    report.type,
    report.filePath
  );
}

function parseClientInfo(body = {}) {
  const hybridMode = Boolean(body.hybridMode || body.skipLlm || body.manualEdit);
  // 보수적 원화 기본값: 광고비 150만~200만, 환자 단가 5만 — M/억 단위 입력 방지용 클램프는 roiCalculator에서 수행
  return {
    clientName: body.clientName || '고객사',
    agencyName: body.agencyName || 'REDUE AI Studio',
    hourlyRateKRW: Number(body.hourlyRateKRW) || 50000,
    cmsType: body.cmsType || 'UNKNOWN',
    monthlyAdSpendKRW: body.monthlyAdSpendKRW != null ? Number(body.monthlyAdSpendKRW) : undefined,
    patientValueKRW: body.patientValueKRW != null ? Number(body.patientValueKRW) : undefined,
    // Hybrid customizer fields (manual edit → skip/minimize LLM)
    contactName: body.contactName ? String(body.contactName).trim() : '',
    discountRatePct:
      body.discountRatePct != null && body.discountRatePct !== ''
        ? Number(body.discountRatePct)
        : undefined,
    finalQuoteKRW:
      body.finalQuoteKRW != null && body.finalQuoteKRW !== ''
        ? Number(body.finalQuoteKRW)
        : undefined,
    focusKeywords: body.focusKeywords ? String(body.focusKeywords).trim() : '',
    customMessage: body.customMessage ? String(body.customMessage).trim() : '',
    hybridMode,
    skipLlm: hybridMode,
  };
}

function assertAuditReady(auditData, res) {
  if (!auditData) {
    errorResponse(res, 404, '진단 요청을 찾을 수 없습니다.', 'AUDIT_NOT_FOUND');
    return false;
  }
  if (auditData.overallScore === 0 && auditData.issues.length === 0) {
    errorResponse(res, 400, '완료된 진단 결과가 없습니다.', 'AUDIT_INCOMPLETE');
    return false;
  }
  return true;
}

/**
 * HTTP headers must be Latin-1 / ASCII-safe.
 * Korean site names in filenames or file URLs otherwise trigger ERR_INVALID_CHAR.
 */
function setProposalMetaHeaders(res, result, format) {
  const proposal = result.proposal || {};
  const fileUrl = result.fileUrl || '';
  const fileName = result.filename || path.basename(result.filePath || 'proposal.pdf');
  const safeUrl = encodeURIComponent(fileUrl);
  const safeFileName = encodeURIComponent(fileName || 'proposal.pdf');

  res.setHeader('X-Proposal-Format', format);
  res.setHeader('X-File-Url', safeUrl);
  res.setHeader('X-Estimated-Hours', String(result.estimatedHours ?? ''));
  res.setHeader('X-Total-Estimate-KRW', String(result.totalEstimateKRW ?? ''));
  res.setHeader('X-Projected-Score', String(proposal.projectedScore ?? ''));
  res.setHeader('X-Current-Score', String(proposal.currentScore ?? ''));
  res.setHeader('X-Roi-Multiple', String(proposal.roiMultiple ?? ''));
  res.setHeader('X-Ai-Generated', proposal.aiGenerated ? '1' : '0');
  res.setHeader(
    'X-Hybrid-Mode',
    proposal.hybridMode || result.providerMeta?.skipLlm ? '1' : '0'
  );
  if (result.providerMeta?.provider) {
    // Provider/model IDs are ASCII; encode defensively for safety
    res.setHeader('X-Provider', String(result.providerMeta.provider));
  }
  if (result.providerMeta?.claudeModel) {
    res.setHeader('X-Model', String(result.providerMeta.claudeModel));
  }
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="${safeFileName}"; filename*=UTF-8''${safeFileName}`
  );
}

function sendProposalFile(res, result, format) {
  const absolutePath = path.resolve(result.filePath);
  if (!fs.existsSync(absolutePath)) {
    return errorResponse(res, 500, '제안서 생성 중 오류 발생', '생성된 파일이 디스크에 없습니다.');
  }

  const mime = MIME[format];

  setProposalMetaHeaders(res, result, format);
  res.setHeader('Content-Type', mime);
  res.setHeader('Cache-Control', 'no-store');

  return res.sendFile(absolutePath, (err) => {
    if (err && !res.headersSent) {
      console.error('[Proposal] sendFile failed:', err);
      errorResponse(res, 500, '제안서 생성 중 오류 발생', err.message);
    }
  });
}

function handleProposalError(res, err, format) {
  console.error(`[Proposal] ${format.toUpperCase()} generation failed:`, err);
  const details =
    err.code === 'PLAYWRIGHT_BROWSER_MISSING'
      ? 'PDF 생성용 브라우저가 없습니다. 터미널에서 "npm run playwright:install" 실행 후 다시 시도해주세요.'
      : err.message || `${format.toUpperCase()} 생성에 실패했습니다.`;
  return errorResponse(res, 500, '제안서 생성 중 오류 발생', details);
}

async function handleProposalGenerate(req, res, format) {
  try {
    const db = getDb(req);
    const { auditId } = req.body || {};

    if (!auditId) {
      return errorResponse(res, 400, 'auditId 필드는 필수입니다.', 'MISSING_AUDIT_ID');
    }

    const auditData = loadAuditForReport(db, auditId);
    if (!assertAuditReady(auditData, res)) return;

    const clientInfo = parseClientInfo(req.body);
    const result =
      format === 'pdf'
        ? await generateRoiPdfReport(auditData, clientInfo)
        : await generateRoiPptxReport(auditData, clientInfo);

    saveReportRecord(db, auditId, result);
    return sendProposalFile(res, result, format);
  } catch (err) {
    return handleProposalError(res, err, format);
  }
}

router.post('/pdf', (req, res) => handleProposalGenerate(req, res, 'pdf'));
router.post('/pptx', (req, res) => handleProposalGenerate(req, res, 'pptx'));

/** Health/discovery helpers so misconfigured proxies still see a JSON handler */
router.get('/pdf', (_req, res) => {
  res.status(405).json({
    error: 'Method Not Allowed',
    details: 'Use POST /api/proposal/pdf with JSON body { auditId, ... }',
  });
});
router.get('/pptx', (_req, res) => {
  res.status(405).json({
    error: 'Method Not Allowed',
    details: 'Use POST /api/proposal/pptx with JSON body { auditId, ... }',
  });
});

module.exports = router;
