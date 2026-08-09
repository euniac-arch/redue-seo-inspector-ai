---

### 📄 3. `docs/engines/report/PPT.md`

```markdown
# PptxGenJS Executive Presentation Generator (v2 Feature)

---

## 1. Overview
임원진 보고 및 에이전시 비딩용 슬라이드 덱(.pptx)을 PptxGenJS 라이브러리로 자동 구성한다.

## 2. Slide Structure & Generator

```javascript
const pptxgen = require('pptxgenjs');

async function generatePptReport(auditData) {
  const pptx = new pptxgen();
  pptx.layout = 'LAYOUT_16x9';

  // Slide 1: 표지
  const slide1 = pptx.addSlide();
  slide1.addText('REDUE SEO Inspector AI 진단 보고서', { x: 1, y: 2, fontSize: 32, bold: true, color: '2563EB' });
  slide1.addText(`Target URL: ${auditData.targetUrl}`, { x: 1, y: 3.5, fontSize: 18, color: '64748B' });

  // Slide 2: 종합 점수 요약
  const slide2 = pptx.addSlide();
  slide2.addText('SEO & AI Visibility 종합 평가', { x: 0.8, y: 0.8, fontSize: 24, bold: true });
  slide2.addText(`종합 점수: ${auditData.overallScore} / 100점`, { x: 0.8, y: 2.0, fontSize: 36, color: '7C3AED' });

  const fileName = `Executive_Summary_${auditData.id}.pptx`;
  await pptx.writeFile({ fileName: `./storage/reports/${fileName}` });
  
  return `/reports/${fileName}`;
}