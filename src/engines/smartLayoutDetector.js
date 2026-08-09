/**
 * 스마트 프론트 레이아웃 자동 감지 (Smart File Filtering)
 * ---------------------------------------------------------------------------
 * 특정 파일명(head.php 등) 하드코딩에 의존하지 않고,
 * 경로/확장자/무시 패턴 + 실제 HTML 마크업 시그널로 공통 레이아웃만 선별한다.
 *
 * 1차: Path & Extension Filter
 * 2차: First 1KB Content Inspection (<head>, <!DOCTYPE>, <html>, index+include)
 */

const path = require('path');

/** 루트 기준 디렉터리 깊이 — depth >= 이 값이면 공통 레이아웃이 아닌 것으로 스킵 */
const MAX_LAYOUT_DEPTH = 3;

/** HTML 마크업을 생성할 수 있는 확장자 */
const MARKUP_EXTENSIONS = new Set([
  '.html',
  '.htm',
  '.php',
  '.tpl',
  '.tsx',
  '.jsx',
  '.blade.php',
]);

/**
 * 경로·파일명에 포함되면 무조건 제외
 * (bak/old/copy, lib/vendor/node_modules/assets, 결제모듈, js|/css| 등)
 */
const IGNORE_PATH_RE =
  /(^|\/)(node_modules|vendor|bower_components|lib|assets|images?|img|fonts|static|dist|build|coverage|\.next|out|cache|tmp|temp|__pycache__|\.git|\.svn|\.hg|backup|backups|kcp|inicis)(\/|$)/i;

const IGNORE_TOKEN_RE = /(^|[/\\._-])(bak|old|copy|backup)([/\\._-]|$)/i;

const IGNORE_ASSET_DIR_RE = /(^|\/)(js|css|scss|sass|less)(\/|$)/i;

/** 스마트 모드 LLM 주입 대상 상한 (핵심 레이아웃 1~5개) */
const MAX_SMART_LAYOUT_TARGETS = 5;

/** Content inspection: 파일 상단 1KB */
const CONTENT_SAMPLE_BYTES = 1024;

/** LLM Head Slicing: <head> 및 상단 레이아웃 최대 길이 */
const HEAD_SLICE_MAX_CHARS = 1500;

function normalizeRelPath(relativePath) {
  return String(relativePath || '')
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
    .replace(/^\/+/, '');
}

/**
 * depth: 상대 경로의 디렉터리 깊이
 * `head.php` → 0, `theme/basic/head.php` → 2, `a/b/c/d/file.php` → 4
 */
function pathDepth(relativePath) {
  const rel = normalizeRelPath(relativePath);
  if (!rel || !rel.includes('/')) return 0;
  return rel.split('/').length - 1;
}

function fileExtension(relativePath) {
  const base = path.basename(normalizeRelPath(relativePath)).toLowerCase();
  if (base.endsWith('.blade.php')) return '.blade.php';
  const ext = path.extname(base).toLowerCase();
  return ext;
}

function isMarkupExtension(relativePath) {
  return MARKUP_EXTENSIONS.has(fileExtension(relativePath));
}

function matchesIgnoreList(relativePath) {
  const rel = normalizeRelPath(relativePath);
  if (!rel) return true;
  if (IGNORE_PATH_RE.test(rel)) return true;
  if (IGNORE_TOKEN_RE.test(rel)) return true;
  if (IGNORE_ASSET_DIR_RE.test(rel)) return true;
  return false;
}

/**
 * 1차 경로/확장자 필터 — 스캔 후보만 통과
 */
function passesPathFilter(relativePath) {
  const rel = normalizeRelPath(relativePath);
  if (!rel) return false;
  if (pathDepth(rel) >= MAX_LAYOUT_DEPTH) return false;
  if (!isMarkupExtension(rel)) return false;
  if (matchesIgnoreList(rel)) return false;
  return true;
}

function readFirstBytes(source, maxBytes = CONTENT_SAMPLE_BYTES) {
  if (source == null) return '';
  try {
    if (Buffer.isBuffer(source)) {
      return source.toString('utf8', 0, Math.min(source.length, maxBytes));
    }
    const str = String(source);
    // 대략 1KB — UTF-8 다중바이트는 약간 넘을 수 있으나 감지용으로 충분
    return str.slice(0, maxBytes);
  } catch {
    return '';
  }
}

/**
 * 2차 콘텐츠 검사 — 프론트 레이아웃/헤드 마크업 시그널
 */
function hasLayoutMarkupSignal(sample, relativePath = '') {
  const text = String(sample || '');
  if (!text) return false;

  if (/<\s*head[\s>]/i.test(text)) return true;
  if (/<\s*!DOCTYPE\s+html/i.test(text)) return true;
  if (/<\s*html[\s>]/i.test(text)) return true;

  // React/Next 메타데이터·문서 셸
  if (/export\s+const\s+metadata\b/i.test(text)) return true;
  if (/<(?:Html|Head)\b/i.test(text)) return true;

  // WP / 그누보드 헤드 훅
  if (/wp_head\s*\(/i.test(text)) return true;
  if (/add_action\s*\(\s*['"]wp_head['"]/i.test(text)) return true;

  // 최상위 index 계열 + 공통 스니펫 include
  const base = path.basename(normalizeRelPath(relativePath)).toLowerCase();
  const isIndexFamily = /^index\./i.test(base) || /^_?app\./i.test(base) || /^_document\./i.test(base);
  if (isIndexFamily) {
    if (
      /<\s*meta[\s>]/i.test(text) ||
      /\b(include|require|include_once|require_once)\b/i.test(text) ||
      /\bimport\s+.*\b(Head|Metadata|layout)\b/i.test(text) ||
      /\{%\s*include\b/i.test(text) ||
      /\{\{\s*>\s*/i.test(text)
    ) {
      return true;
    }
  }

  return false;
}

/**
 * LLM 입력용 Head Slicing — <head>…</head> 또는 상단 레이아웃만 최대 HEAD_SLICE_MAX_CHARS
 */
function sliceHeadRegion(source, maxChars = HEAD_SLICE_MAX_CHARS) {
  const text = Buffer.isBuffer(source) ? source.toString('utf8') : String(source || '');
  if (!text) return '';

  const headMatch = text.match(/<\s*head\b[^>]*>[\s\S]*?<\s*\/\s*head\s*>/i);
  if (headMatch) {
    const sliced = headMatch[0];
    return sliced.length > maxChars ? `${sliced.slice(0, maxChars)}\n... (head truncated)` : sliced;
  }

  // DOCTYPE~</head> 없으면 상단 레이아웃(메타/html 시작부)만
  const doctypeIdx = text.search(/<\s*!DOCTYPE\s+html/i);
  const htmlIdx = text.search(/<\s*html[\s>]/i);
  const start = doctypeIdx >= 0 ? doctypeIdx : htmlIdx >= 0 ? htmlIdx : 0;
  const region = text.slice(start, start + maxChars);
  return region.length >= maxChars ? `${region}\n... (layout truncated)` : region;
}

function layoutSignalScore(sample, relativePath) {
  const text = String(sample || '');
  const base = path.basename(normalizeRelPath(relativePath)).toLowerCase();
  let score = 0;
  if (/<\s*head[\s>]/i.test(text)) score += 100;
  if (/<\s*!DOCTYPE\s+html/i.test(text)) score += 40;
  if (/<\s*html[\s>]/i.test(text)) score += 30;
  if (/export\s+const\s+metadata\b/i.test(text)) score += 80;
  if (/<(?:Html|Head)\b/i.test(text)) score += 70;
  if (/wp_head\s*\(/i.test(text)) score += 60;
  if (/head\.sub\.php$/i.test(base)) score += 50;
  else if (/^head\.php$/i.test(base)) score += 45;
  else if (/^layout\./i.test(base)) score += 35;
  else if (/^header\.php$/i.test(base)) score += 30;
  else if (/^index\./i.test(base)) score += 15;
  // 얕은 경로 가산
  score += Math.max(0, 10 - pathDepth(relativePath) * 3);
  return score;
}

/**
 * 엔트리 배열에서 스마트 레이아웃 타깃 선별
 * @param {Array<{ relativePath?: string, name?: string, buffer?: Buffer, content?: string|Buffer }>} entries
 * @param {{ maxTargets?: number, readContent?: (entry) => string }} [options]
 */
function detectSmartLayoutTargets(entries = [], options = {}) {
  const maxTargets = options.maxTargets || MAX_SMART_LAYOUT_TARGETS;
  const list = Array.isArray(entries) ? entries : [];
  const scannedCount = list.length;
  const skipped = [];
  const candidates = [];

  for (const entry of list) {
    const relativePath = normalizeRelPath(entry.relativePath || entry.name || entry.filename || '');
    const enriched = { ...entry, relativePath };

    if (pathDepth(relativePath) >= MAX_LAYOUT_DEPTH) {
      skipped.push({ file: relativePath, reason: 'depth_limit', message: `경로 깊이 ≥${MAX_LAYOUT_DEPTH} — 공통 레이아웃 아님` });
      continue;
    }
    if (!isMarkupExtension(relativePath)) {
      skipped.push({ file: relativePath, reason: 'ext_filter', message: '마크업 생성 확장자 아님' });
      continue;
    }
    if (matchesIgnoreList(relativePath)) {
      skipped.push({ file: relativePath, reason: 'ignore_list', message: '자동 제외 패턴(bak/vendor/assets/js|css 등)' });
      continue;
    }

    let sample = '';
    if (typeof options.readContent === 'function') {
      sample = options.readContent(enriched) || '';
    } else {
      sample = readFirstBytes(entry.buffer || entry.content || entry.text || '', CONTENT_SAMPLE_BYTES);
    }

    if (!hasLayoutMarkupSignal(sample, relativePath)) {
      skipped.push({
        file: relativePath,
        reason: 'no_layout_markup',
        message: '상단 1KB에 <head>/DOCTYPE/<html> 등 레이아웃 시그널 없음',
      });
      continue;
    }

    candidates.push({
      ...enriched,
      _layoutScore: layoutSignalScore(sample, relativePath),
      _headSlice: sliceHeadRegion(entry.buffer || entry.content || sample, HEAD_SLICE_MAX_CHARS),
    });
  }

  candidates.sort((a, b) => {
    if (b._layoutScore !== a._layoutScore) return b._layoutScore - a._layoutScore;
    const d = pathDepth(a.relativePath) - pathDepth(b.relativePath);
    if (d !== 0) return d;
    return a.relativePath.localeCompare(b.relativePath);
  });

  let targets = candidates;
  if (targets.length > maxTargets) {
    const capped = targets.slice(maxTargets);
    targets = targets.slice(0, maxTargets);
    for (const e of capped) {
      skipped.push({
        file: e.relativePath,
        reason: 'smart_cap',
        message: `스마트 분류 상한 ${maxTargets}개 — 핵심 레이아웃만 주입`,
      });
    }
  }

  // 내부 스코어 필드 제거
  targets = targets.map(({ _layoutScore, _headSlice, ...rest }) => ({
    ...rest,
    headSlice: _headSlice,
    layoutScore: _layoutScore,
  }));

  return {
    targets,
    skipped,
    scannedCount,
    detectedCount: targets.length,
    mode: 'smart-auto-detect',
    summaryMessage: buildScanSummaryMessage(scannedCount, targets.length, { remote: options.remote }),
  };
}

function buildScanSummaryMessage(scannedCount, detectedCount, { remote = false } = {}) {
  const scope = remote ? '원격' : '원격/로컬';
  return `${scope} 서버 전체 파일 중 프론트 화면 출력용 핵심 레이아웃 파일 ${detectedCount}개(자동 감지)를 선별했습니다.`;
}

module.exports = {
  MAX_LAYOUT_DEPTH,
  MAX_SMART_LAYOUT_TARGETS,
  CONTENT_SAMPLE_BYTES,
  HEAD_SLICE_MAX_CHARS,
  MARKUP_EXTENSIONS,
  normalizeRelPath,
  pathDepth,
  isMarkupExtension,
  matchesIgnoreList,
  passesPathFilter,
  readFirstBytes,
  hasLayoutMarkupSignal,
  sliceHeadRegion,
  layoutSignalScore,
  detectSmartLayoutTargets,
  buildScanSummaryMessage,
};
