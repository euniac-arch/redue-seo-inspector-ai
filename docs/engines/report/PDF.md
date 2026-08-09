---

### 📄 1. `docs/engines/report/PDF.md`

```markdown
# Puppeteer PDF Proposal & Audit Report Generator

---

## 1. Overview
진단된 종합 점수, 레이더 차트 이미지, AI 총평 및 항목별 작업 견적을 포함하는 깔끔한 A4 규격의 고객 납품용 PDF 보고서를 Puppeteer 인쇄 기능으로 생성한다.

## 2. PDF Rendering Controller (`src/engines/reportGenerator.js`)

```javascript
const puppeteer = require('puppeteer');
const fs = require('fs');
const path = require('path');

async function generatePdfReport(auditData, clientInfo) {
  const browser = await puppeteer.launch({ headless: true });
  const page = await browser.newPage();

  // 1. HTML 템플릿 로드 및 데이터 바인딩
  const templatePath = path.join(__dirname, '../templates/pdf_template.html');
  let html = fs.readFileSync(templatePath, 'utf8');
  
  html = html
    .replace('{{CLIENT_NAME}}', clientInfo.clientName)
    .replace('{{OVERALL_SCORE}}', auditData.overallScore)
    .replace('{{AI_SUMMARY}}', auditData.aiSummary);

  await page.setContent(html, { waitUntil: 'networkidle0' });

  // 2. A4 PDF 출력
  const pdfPath = path.join(__dirname, `../../storage/reports/Proposal_${auditData.id}.pdf`);
  await page.pdf({
    path: pdfPath,
    format: 'A4',
    printBackground: true,
    margin: { top: '20mm', bottom: '20mm', left: '15mm', right: '15mm' }
  });

  await browser.close();
  return `/reports/Proposal_${auditData.id}.pdf`;
}