---

# 📄 `REPORT_ENGINE.md`

```markdown
# Report Engine Specification (`engines/report/`)
# REDUE SEO Inspector AI - Automated PDF / Excel / PPT Generator

---

## 1. Overview
Report Engine은 진단 데이터, 차트, AI 제안서 텍스트, 견적 금액을 조합하여 **웹 에이전시 영업용 고품질 PDF 보고서 및 Excel 이슈 목록**을 자동 렌더링한다.

---

## 2. Report Output Formats & Libraries

1. **PDF (Proposal & Client Audit Report)**
   * **Library**: Puppeteer (HTML/Tailwind Template -> PDF High Quality Print)
   * **Layout Theme**: Agency Dark Accent Mode / Executive White Mode
   * **Content Layout**:
     * Cover Page (Client Name, REDUE Partner Logo, Date)
     * Executive Summary & SEO Overall Score Gauge
     * Critical Issue Top 10 & Impact Analysis
     * Competitor SEO Comparison Chart
     * AI Proposed Solution & Project Estimate/ROI
2. **Excel (Worksheet Checklist)**
   * **Library**: ExcelJS
   * **Sheets**: `[Dashboard]`, `[All Issues]`, `[CMS Implementation Snippets]`
3. **PPT (Executive Presentation - Phase 2)**
   * **Library**: PptxGenJS

---

## 3. PDF Layout Structure Standard

┌────────────────────────────────────────────────────────┐
│ [REDUE LOGO]                        CLIENT: 신일푸드     │
│────────────────────────────────────────────────────────│
│              SEO & AI VISIBILITY REPORT                │
│                                                        │
│  Overall Score: 88/100                                 │
│  - Security: 100    - Meta: 90    - Schema: 60         │
│  - Performance: 85  - AI Visibility: 72                │
│                                                        │
│  [ Category Score Radar Chart Image ]                   │
│                                                        │
│  Top Issues & Solutions:                               │
│  1. Product Schema Missing (Severity: CRITICAL)        │
│     -> Proposed Work Time: 2 Hours                     │
│                                                        │
│  Total Estimated Work: 6.5 Hours                       │
│  Total Project Cost: ₩325,000                          │
└────────────────────────────────────────────────────────┘