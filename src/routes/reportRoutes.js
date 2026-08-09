const express = require('express');
const {
  generateFullReport,
  generatePdfReport,
  generateExcelReport,
  generateRoiPdfReport,
  generateRoiPptxReport,
} = require('../engines/reportGenerator');

const router = express.Router();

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
    crawlMethod: (() => {
      if (!audit.raw_json) return null;
      try {
        return JSON.parse(audit.raw_json).crawlMethod;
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
  db.prepare(
    `INSERT INTO reports (id, audit_id, type, file_path) VALUES (?, ?, ?, ?)`
  ).run(report.reportId, auditId, report.type, report.filePath);
}

router.post('/proposal', async (req, res) => {
  const db = getDb(req);
  const {
    auditId,
    clientName = '고객사',
    agencyName = 'REDUE AI Studio',
    hourlyRateKRW = 50000,
    cmsType = 'UNKNOWN',
  } = req.body || {};

  if (!auditId) {
    return errorResponse(res, 400, 'MISSING_AUDIT_ID', 'auditId 필드는 필수입니다.');
  }

  const auditData = loadAuditForReport(db, auditId);
  if (!auditData) {
    return errorResponse(res, 404, 'AUDIT_NOT_FOUND', '진단 요청을 찾을 수 없습니다.');
  }

  if (auditData.overallScore === 0 && auditData.issues.length === 0) {
    return errorResponse(res, 400, 'AUDIT_INCOMPLETE', '완료된 진단 결과가 없습니다.');
  }

  try {
    const result = await generateFullReport(auditData, {
      clientName,
      agencyName,
      hourlyRateKRW: Number(hourlyRateKRW) || 50000,
      cmsType,
    });

    for (const report of result.reports) {
      saveReportRecord(db, auditId, report);
    }

    db.prepare(`UPDATE audits SET estimated_cost_krw = ? WHERE id = ?`).run(
      result.totalEstimateKRW,
      auditId
    );

    return res.json({
      proposalPdfUrl: result.proposalPdfUrl,
      excelUrl: result.excelUrl,
      estimatedHours: result.estimatedHours,
      totalEstimateKRW: result.totalEstimateKRW,
    });
  } catch (err) {
    console.error('[Report] Proposal generation failed:', err);
    const message =
      err.code === 'PLAYWRIGHT_BROWSER_MISSING'
        ? 'PDF 생성용 브라우저가 없습니다. 터미널에서 "npm run playwright:install" 실행 후 다시 시도해주세요. (Chrome/Edge 설치 시 자동 사용 가능)'
        : err.message || '보고서 생성에 실패했습니다.';
    return errorResponse(res, 500, err.code || 'REPORT_GENERATION_FAILED', message);
  }
});

router.post('/excel', async (req, res) => {
  const db = getDb(req);
  const { auditId } = req.body || {};

  if (!auditId) {
    return errorResponse(res, 400, 'MISSING_AUDIT_ID', 'auditId 필드는 필수입니다.');
  }

  const auditData = loadAuditForReport(db, auditId);
  if (!auditData) {
    return errorResponse(res, 404, 'AUDIT_NOT_FOUND', '진단 요청을 찾을 수 없습니다.');
  }

  try {
    const excel = await generateExcelReport(auditData);
    saveReportRecord(db, auditId, excel);

    return res.json({
      excelUrl: excel.fileUrl,
      filename: excel.filename,
    });
  } catch (err) {
    console.error('[Report] Excel generation failed:', err);
    return errorResponse(res, 500, 'EXCEL_GENERATION_FAILED', err.message || 'Excel 생성에 실패했습니다.');
  }
});

router.post('/pdf', async (req, res) => {
  const db = getDb(req);
  const { auditId, clientName = '고객사', agencyName = 'REDUE AI Studio', hourlyRateKRW = 50000 } =
    req.body || {};

  if (!auditId) {
    return errorResponse(res, 400, 'MISSING_AUDIT_ID', 'auditId 필드는 필수입니다.');
  }

  const auditData = loadAuditForReport(db, auditId);
  if (!auditData) {
    return errorResponse(res, 404, 'AUDIT_NOT_FOUND', '진단 요청을 찾을 수 없습니다.');
  }

  try {
    const pdf = await generatePdfReport(auditData, {
      clientName,
      agencyName,
      hourlyRateKRW: Number(hourlyRateKRW) || 50000,
    });
    saveReportRecord(db, auditId, pdf);

    return res.json({
      proposalPdfUrl: pdf.fileUrl,
      estimatedHours: pdf.estimatedHours,
      totalEstimateKRW: pdf.totalEstimateKRW,
    });
  } catch (err) {
    console.error('[Report] PDF generation failed:', err);
    return errorResponse(res, 500, 'PDF_GENERATION_FAILED', err.message || 'PDF 생성에 실패했습니다.');
  }
});

function parseRoiClientInfo(body = {}) {
  return {
    clientName: body.clientName || '고객사',
    agencyName: body.agencyName || 'REDUE AI Studio',
    hourlyRateKRW: Number(body.hourlyRateKRW) || 50000,
    cmsType: body.cmsType || 'UNKNOWN',
    monthlyAdSpendKRW: body.monthlyAdSpendKRW != null ? Number(body.monthlyAdSpendKRW) : undefined,
    patientValueKRW: body.patientValueKRW != null ? Number(body.patientValueKRW) : undefined,
  };
}

function assertAuditReady(auditData, res) {
  if (!auditData) {
    errorResponse(res, 404, 'AUDIT_NOT_FOUND', '진단 요청을 찾을 수 없습니다.');
    return false;
  }
  if (auditData.overallScore === 0 && auditData.issues.length === 0) {
    errorResponse(res, 400, 'AUDIT_INCOMPLETE', '완료된 진단 결과가 없습니다.');
    return false;
  }
  return true;
}

router.post('/roi-pdf', async (req, res) => {
  const db = getDb(req);
  const { auditId } = req.body || {};

  if (!auditId) {
    return errorResponse(res, 400, 'MISSING_AUDIT_ID', 'auditId 필드는 필수입니다.');
  }

  const auditData = loadAuditForReport(db, auditId);
  if (!assertAuditReady(auditData, res)) return;

  try {
    const result = await generateRoiPdfReport(auditData, parseRoiClientInfo(req.body));
    saveReportRecord(db, auditId, result);

    return res.json({
      roiPdfUrl: result.fileUrl,
      estimatedHours: result.estimatedHours,
      totalEstimateKRW: result.totalEstimateKRW,
      projectedScore: result.proposal?.projectedScore ?? result.roi?.projectedScore,
      roiMultiple: result.proposal?.roiMultiple ?? result.roi?.roiMultiple,
      aiGenerated: Boolean(result.proposal?.aiGenerated),
      provider: result.providerMeta?.provider || null,
      model: result.providerMeta?.claudeModel || null,
    });
  } catch (err) {
    console.error('[Report] ROI PDF generation failed:', err);
    const message =
      err.code === 'PLAYWRIGHT_BROWSER_MISSING'
        ? 'PDF 생성용 브라우저가 없습니다. 터미널에서 "npm run playwright:install" 실행 후 다시 시도해주세요.'
        : err.message || 'ROI PDF 생성에 실패했습니다.';
    return errorResponse(res, 500, err.code || 'ROI_PDF_GENERATION_FAILED', message);
  }
});

router.post('/roi-pptx', async (req, res) => {
  const db = getDb(req);
  const { auditId } = req.body || {};

  if (!auditId) {
    return errorResponse(res, 400, 'MISSING_AUDIT_ID', 'auditId 필드는 필수입니다.');
  }

  const auditData = loadAuditForReport(db, auditId);
  if (!assertAuditReady(auditData, res)) return;

  try {
    const result = await generateRoiPptxReport(auditData, parseRoiClientInfo(req.body));
    saveReportRecord(db, auditId, result);

    return res.json({
      roiPptxUrl: result.fileUrl,
      estimatedHours: result.estimatedHours,
      totalEstimateKRW: result.totalEstimateKRW,
      projectedScore: result.proposal?.projectedScore ?? result.roi?.projectedScore,
      roiMultiple: result.proposal?.roiMultiple ?? result.roi?.roiMultiple,
      aiGenerated: Boolean(result.proposal?.aiGenerated),
      provider: result.providerMeta?.provider || null,
      model: result.providerMeta?.claudeModel || null,
    });
  } catch (err) {
    console.error('[Report] ROI PPTX generation failed:', err);
    return errorResponse(res, 500, 'ROI_PPTX_GENERATION_FAILED', err.message || 'ROI PPTX 생성에 실패했습니다.');
  }
});

module.exports = router;
