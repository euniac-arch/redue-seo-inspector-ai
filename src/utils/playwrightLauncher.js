/**
 * Playwright 브라우저 실행 — bundled Chromium → Chrome → Edge 순 폴백
 */

const { chromium } = require('playwright');

async function launchBrowser() {
  const attempts = [
    { label: 'playwright-chromium', options: { headless: true } },
    { label: 'system-chrome', options: { headless: true, channel: 'chrome' } },
    { label: 'system-edge', options: { headless: true, channel: 'msedge' } },
  ];

  let lastError;
  for (const { label, options } of attempts) {
    try {
      const browser = await chromium.launch(options);
      return { browser, source: label };
    } catch (err) {
      lastError = err;
    }
  }

  const err = new Error(
    '브라우저를 실행할 수 없습니다. 터미널에서 "npm run playwright:install"을 실행하거나 Chrome/Edge를 설치해주세요.'
  );
  err.code = 'PLAYWRIGHT_BROWSER_MISSING';
  err.cause = lastError;
  throw err;
}

module.exports = { launchBrowser };
