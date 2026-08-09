---

### 📄 8. `docs/engines/seo/CoreWebVitals.md`

```markdown
# Core Web Vitals (CWV) & Performance Audit Engine

---

## 1. Overview
사용자 경험 및 구글 검색 순위에 직접 영향을 미치는 핵심 웹 성능 지표를 측정한다.

## 2. Target Metrics & Thresholds

| Metric | Good (PASS) | Needs Improvement (WARN) | Poor (FAIL) |
| :--- | :--- | :--- | :--- |
| **LCP** (Largest Contentful Paint) | $\le 2.5s$ | $2.5s \sim 4.0s$ | $> 4.0s$ |
| **CLS** (Cumulative Layout Shift) | $\le 0.1$ | $0.1 \sim 0.25$ | $> 0.25$ |
| **INP** (Interaction to Next Paint) | $\le 200ms$ | $200ms \sim 500ms$ | $> 500ms$ |

## 3. Playwright Runner Integration Logic

```javascript
const { chromium } = require('playwright');

async function measureCWV(targetUrl) {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();

  // PerformanceObserver 스크립트 주입
  await page.addInitScript(() => {
    window.cwvMetrics = {};
    new PerformanceObserver((entryList) => {
      for (const entry of entryList.getEntries()) {
        if (entry.name === 'LCP') window.cwvMetrics.lcp = entry.startTime;
      }
    }).observe({ type: 'largest-contentful-paint', buffered: true });
  });

  await page.goto(targetUrl, { waitUntil: 'networkidle' });
  const metrics = await page.evaluate(() => window.cwvMetrics);
  await browser.close();

  return metrics;
}