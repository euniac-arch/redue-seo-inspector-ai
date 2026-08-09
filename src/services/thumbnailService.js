/**
 * thumbnailService.js
 *
 * 신규 프로젝트 등록 시 대상 사이트의 메인 화면을 Playwright로 캡쳐하여
 * public/img/portfolio-thumbs/{projectId}.png 로 저장하고,
 * DB(projects.thumbnail_url)에 해당 경로를 반영하는 백그라운드 전용 서비스.
 *
 * API 응답을 지연시키지 않도록 이 모듈의 진입점(captureProjectThumbnail)은
 * 호출부에서 await 없이(fire-and-forget) 실행되는 것을 전제로 한다.
 */

const fs = require('fs');
const path = require('path');
const { getPublicDir, ensureDir } = require('../utils/paths');

const THUMBS_DIR = path.join(getPublicDir(), 'img', 'portfolio-thumbs');
const VIEWPORT = { width: 1280, height: 800 };
const NAV_TIMEOUT_MS = 20000;

function ensureThumbsDir() {
  ensureDir(THUMBS_DIR);
}

function normalizeTargetUrl(url) {
  const trimmed = String(url || '').trim();
  if (!trimmed) return trimmed;
  if (!/^https?:\/\//i.test(trimmed)) {
    return `https://${trimmed}`;
  }
  return trimmed;
}

/**
 * 대상 URL의 메인 화면을 캡쳐하여 파일로 저장한다.
 * networkidle을 우선 시도하고, 타임아웃 시 domcontentloaded로 fallback 한다.
 */
async function captureScreenshot(targetUrl, outputPath) {
  let chromium;
  try {
    ({ chromium } = require('playwright'));
  } catch (err) {
    throw new Error(`Playwright unavailable: ${err.message}`);
  }

  const browser = await chromium.launch({ headless: true });

  try {
    const context = await browser.newContext({
      viewport: VIEWPORT,
      ignoreHTTPSErrors: true,
      userAgent: 'REDUE-SEO-Inspector-Thumbnail/1.0 (+https://redue.ai)',
    });

    const page = await context.newPage();

    try {
      await page.goto(targetUrl, {
        waitUntil: 'networkidle',
        timeout: NAV_TIMEOUT_MS,
      });
    } catch (_navErr) {
      await page.goto(targetUrl, {
        waitUntil: 'domcontentloaded',
        timeout: NAV_TIMEOUT_MS,
      });
      await page.waitForTimeout(1500);
    }

    await page.screenshot({ path: outputPath, type: 'png' });
  } finally {
    await browser.close();
  }
}

function updateThumbnailUrl(db, projectId, thumbnailUrl) {
  db.prepare('UPDATE projects SET thumbnail_url = ? WHERE id = ?').run(thumbnailUrl, projectId);
}

/**
 * 신규 프로젝트의 메인 화면을 캡쳐하고 DB를 갱신하는 백그라운드 작업 진입점.
 */
async function captureProjectThumbnail(db, projectId, targetUrl) {
  try {
    ensureThumbsDir();

    const normalizedUrl = normalizeTargetUrl(targetUrl);
    const fileName = `${projectId}.png`;
    const outputPath = path.join(THUMBS_DIR, fileName);
    const publicUrl = `/img/portfolio-thumbs/${fileName}`;

    await captureScreenshot(normalizedUrl, outputPath);

    updateThumbnailUrl(db, projectId, publicUrl);

    console.log(`[thumbnailService] 썸네일 캡쳐 완료: projectId=${projectId} -> ${publicUrl}`);
  } catch (err) {
    console.error(
      `[thumbnailService] 썸네일 캡쳐 실패: projectId=${projectId}, targetUrl=${targetUrl}`,
      err && err.message ? err.message : err
    );
  }
}

module.exports = {
  captureProjectThumbnail,
};
