/**
 * PDF / Excel / ROI 제안서 보고서 생성 엔진
 * Playwright PDF + ExcelJS + pptxgenjs
 */

const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');
const ExcelJS = require('exceljs');
const { buildDetailedPdfHtml } = require('./pdfReportBuilder');
const { buildRoiPdfHtml } = require('./roiPdfBuilder');
const { generateRoiPptxFile } = require('./roiPptxBuilder');
const { generateClaudeProposalContent } = require('./claudeProposalGenerator');
const { getStorageDir, ensureDir } = require('../utils/paths');

const REPORTS_DIR = path.join(getStorageDir(), 'reports');

function ensureReportsDir() {
  ensureDir(REPORTS_DIR);
}

function launchBrowser(...args) {
  const { launchBrowser: launch } = require('../utils/playwrightLauncher');
  return launch(...args);
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function calculateEstimate(issues, hourlyRateKRW = 50000) {
  const actionable = issues.filter((i) => i.severity !== 'PASS');
  const totalMinutes = actionable.reduce((sum, i) => sum + (i.estMinutes || 15), 0);
  const estimatedHours = Math.round((totalMinutes / 60) * 10) / 10;
  const totalEstimateKRW = Math.round(estimatedHours * hourlyRateKRW);
  return { estimatedHours, totalEstimateKRW, totalMinutes, issueCount: actionable.length };
}

function buildPdfHtml(auditData, clientInfo, estimate) {
  return buildDetailedPdfHtml(auditData, clientInfo, estimate);
}

async function generatePdfReport(auditData, clientInfo = {}) {
  ensureReportsDir();

  const hourlyRateKRW = clientInfo.hourlyRateKRW || 50000;
  const estimate = calculateEstimate(auditData.issues || [], hourlyRateKRW);
  const html = buildPdfHtml(auditData, clientInfo, estimate);

  const safeClient = (clientInfo.clientName || 'Client').replace(/[^\w가-힣]/g, '_').slice(0, 30);
  const reportId = randomUUID().slice(0, 8);
  const filename = `Proposal_${safeClient}_${reportId}.pdf`;
  const pdfPath = path.join(REPORTS_DIR, filename);

  const { browser } = await launchBrowser();
  try {
    const page = await browser.newPage();
    await page.setContent(html, { waitUntil: 'networkidle' });
    await page.pdf({
      path: pdfPath,
      format: 'A4',
      printBackground: true,
      margin: { top: '12mm', bottom: '14mm', left: '12mm', right: '12mm' },
      displayHeaderFooter: true,
      headerTemplate: '<div></div>',
      footerTemplate:
        '<div style="width:100%;font-size:8px;text-align:center;color:#94a3b8;padding:0 15mm;"><span class="pageNumber"></span> / <span class="totalPages"></span></div>',
    });
  } finally {
    await browser.close();
  }

  return {
    reportId: randomUUID(),
    type: 'PROPOSAL_PDF',
    filename,
    filePath: pdfPath,
    fileUrl: `/storage/reports/${filename}`,
    ...estimate,
  };
}

async function generateExcelReport(auditData) {
  ensureReportsDir();

  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'REDUE SEO Inspector AI';
  workbook.created = new Date();

  const scores = auditData.scores || {};
  const issues = auditData.issues || [];
  const actionable = issues.filter((i) => i.severity !== 'PASS');

  const dashboard = workbook.addWorksheet('Dashboard');
  dashboard.columns = [
    { header: '항목', key: 'key', width: 25 },
    { header: '값', key: 'value', width: 40 },
  ];
  dashboard.addRows([
    { key: '대상 URL', value: auditData.targetUrl },
    { key: '종합 점수', value: auditData.overallScore },
    { key: 'Security', value: scores.security },
    { key: 'Meta/Technical', value: scores.meta },
    { key: 'Schema', value: scores.schema },
    { key: 'Performance', value: scores.performance },
    { key: 'AI Visibility', value: scores.aiVisibility },
    { key: 'AI 총평', value: auditData.aiSummary || '' },
    { key: '조치 필요 이슈', value: actionable.length },
  ]);
  dashboard.getRow(1).font = { bold: true };

  const issueSheet = workbook.addWorksheet('All Issues');
  issueSheet.columns = [
    { header: '카테고리', key: 'category', width: 14 },
    { header: '이슈 코드', key: 'code', width: 28 },
    { header: '심각도', key: 'severity', width: 10 },
    { header: '이슈 제목', key: 'title', width: 40 },
    { header: '설명', key: 'description', width: 50 },
    { header: '권장 조치', key: 'suggestedFix', width: 50 },
    { header: '예상(분)', key: 'estMinutes', width: 12 },
  ];
  issueSheet.getRow(1).font = { bold: true };

  for (const issue of issues) {
    if (issue.severity === 'PASS') continue;
    issueSheet.addRow({
      category: issue.category,
      code: issue.code,
      severity: issue.severity,
      title: issue.title,
      description: issue.description || '',
      suggestedFix: issue.suggestedFix || '',
      estMinutes: issue.estMinutes || 15,
    });
  }

  const cmsSheet = workbook.addWorksheet('CMS Snippets');
  cmsSheet.columns = [
    { header: '이슈 코드', key: 'code', width: 28 },
    { header: 'CMS', key: 'cms', width: 12 },
    { header: '코드 스니펫', key: 'snippet', width: 80 },
  ];
  cmsSheet.getRow(1).font = { bold: true };

  for (const issue of actionable) {
    if (!issue.cmsCode) continue;
    for (const [cms, snippet] of Object.entries(issue.cmsCode)) {
      cmsSheet.addRow({ code: issue.code, cms, snippet: String(snippet).slice(0, 32000) });
    }
  }

  const filename = `Audit_${auditData.auditId?.slice(0, 8) || randomUUID().slice(0, 8)}.xlsx`;
  const filePath = path.join(REPORTS_DIR, filename);
  await workbook.xlsx.writeFile(filePath);

  return {
    reportId: randomUUID(),
    type: 'EXCEL_CHECKLIST',
    filename,
    filePath,
    fileUrl: `/storage/reports/${filename}`,
  };
}

async function generateFullReport(auditData, clientInfo = {}) {
  const estimate = calculateEstimate(auditData.issues || [], clientInfo.hourlyRateKRW || 50000);
  const excel = await generateExcelReport(auditData);

  let pdf = null;
  let pdfError = null;
  try {
    pdf = await generatePdfReport(auditData, clientInfo);
  } catch (err) {
    pdfError = err;
    console.error('[Report] PDF generation failed:', err.message);
  }

  if (!pdf) {
    const err = pdfError || new Error('PDF 생성 실패');
    err.partialExcelUrl = excel.fileUrl;
    throw err;
  }

  return {
    proposalPdfUrl: pdf.fileUrl,
    excelUrl: excel.fileUrl,
    estimatedHours: estimate.estimatedHours,
    totalEstimateKRW: estimate.totalEstimateKRW,
    reports: [pdf, excel],
  };
}

async function buildClaudeProposalContext(auditData, clientInfo = {}) {
  const { estimate, proposal, providerMeta } = await generateClaudeProposalContent(auditData, clientInfo);
  return { estimate, proposal, providerMeta };
}

async function generateRoiPdfReport(auditData, clientInfo = {}) {
  ensureReportsDir();

  const { estimate, proposal, providerMeta } = await buildClaudeProposalContext(auditData, clientInfo);
  const html = buildRoiPdfHtml(proposal, clientInfo);

  const safeClient = (clientInfo.clientName || proposal.siteName || 'Client')
    .replace(/[^\w가-힣]/g, '_')
    .slice(0, 30);
  const reportId = randomUUID().slice(0, 8);
  const filename = `ROI_Proposal_${safeClient}_${reportId}.pdf`;
  const pdfPath = path.join(REPORTS_DIR, filename);

  const { browser } = await launchBrowser();
  try {
    const page = await browser.newPage();
    await page.setContent(html, { waitUntil: 'networkidle' });
    await page.pdf({
      path: pdfPath,
      format: 'A4',
      printBackground: true,
      margin: { top: '12mm', bottom: '14mm', left: '12mm', right: '12mm' },
      displayHeaderFooter: true,
      headerTemplate: '<div></div>',
      footerTemplate:
        '<div style="width:100%;font-size:8px;text-align:center;color:#94a3b8;padding:0 15mm;"><span class="pageNumber"></span> / <span class="totalPages"></span></div>',
    });
  } finally {
    await browser.close();
  }

  return {
    reportId: randomUUID(),
    type: 'ROI_PDF',
    filename,
    filePath: pdfPath,
    fileUrl: `/storage/reports/${filename}`,
    proposal,
    providerMeta,
    ...estimate,
  };
}

async function generateRoiPptxReport(auditData, clientInfo = {}) {
  ensureReportsDir();

  const { estimate, proposal, providerMeta } = await buildClaudeProposalContext(auditData, clientInfo);
  const safeClient = (clientInfo.clientName || proposal.siteName || 'Client')
    .replace(/[^\w가-힣]/g, '_')
    .slice(0, 30);
  const reportId = randomUUID().slice(0, 8);
  const filename = `Sales_ROI_${safeClient}_${reportId}.pptx`;
  const pptxPath = path.join(REPORTS_DIR, filename);

  await generateRoiPptxFile(proposal, clientInfo, pptxPath);

  return {
    reportId: randomUUID(),
    type: 'ROI_PPTX',
    filename,
    filePath: pptxPath,
    fileUrl: `/storage/reports/${filename}`,
    proposal,
    providerMeta,
    ...estimate,
  };
}

module.exports = {
  generatePdfReport,
  generateExcelReport,
  generateFullReport,
  generateRoiPdfReport,
  generateRoiPptxReport,
  calculateEstimate,
  buildPdfHtml,
};
