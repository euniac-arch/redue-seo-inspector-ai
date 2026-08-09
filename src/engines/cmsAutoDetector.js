/**
 * 멀티 CMS 플랫폼 자동 감지 엔진 (CMS Auto-Detector)
 * ---------------------------------------------------------------------------
 * 업로드 소스 / FTP 디렉터리 구조·파일명·상단 콘텐츠 시그널로
 * Gnuboard · WordPress · Cafe24 · Next.js · 일반 PHP/HTML 을 판별한다.
 *
 * LLM을 쓰지 않는 규칙 기반 감지(입력 토큰 0).
 */

const path = require('path');

const CMS_LABELS = {
  gnuboard: 'Gnuboard',
  wordpress: 'WordPress',
  cafe24: 'Cafe24',
  nextjs: 'Next.js',
  php: 'PHP',
  html: 'HTML',
  unknown: 'UNKNOWN',
};

/** CMS별 최상위 마스터 레이아웃 후보 (우선순위 높은 순) */
const MASTER_LAYOUT_PATTERNS = {
  gnuboard: [
    /(?:^|\/)head\.sub\.php$/i,
    /(?:^|\/)head\.php$/i,
    /(?:^|\/)theme\/[^/]+\/head\.sub\.php$/i,
    /(?:^|\/)theme\/[^/]+\/head\.php$/i,
  ],
  wordpress: [
    /(?:^|\/)functions\.php$/i,
    /(?:^|\/)header\.php$/i,
    /(?:^|\/)wp-content\/themes\/[^/]+\/functions\.php$/i,
    /(?:^|\/)wp-content\/themes\/[^/]+\/header\.php$/i,
  ],
  cafe24: [
    /(?:^|\/)layout\/basic\/header\.html$/i,
    /(?:^|\/)layout\/basic\/layout\.html$/i,
    /(?:^|\/)layout\/[^/]+\/header\.html$/i,
    /(?:^|\/)layout\/[^/]+\/layout\.html$/i,
  ],
  nextjs: [
    /(?:^|\/)app\/layout\.tsx$/i,
    /(?:^|\/)app\/layout\.jsx$/i,
    /(?:^|\/)src\/app\/layout\.tsx$/i,
    /(?:^|\/)pages\/_document\.tsx$/i,
    /(?:^|\/)pages\/_app\.tsx$/i,
    /(?:^|\/)src\/pages\/_document\.tsx$/i,
  ],
  php: [/(?:^|\/)header\.php$/i, /(?:^|\/)index\.php$/i, /(?:^|\/)includes?\/header\.php$/i],
  html: [/(?:^|\/)index\.html?$/i, /(?:^|\/)header\.html?$/i, /(?:^|\/)layout\.html?$/i],
};

function normalizeRel(p) {
  return String(p || '')
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
    .replace(/^\/+/, '');
}

function collectPaths(entries = []) {
  return (entries || [])
    .map((e) => normalizeRel(e.relativePath || e.name || e.filename || e.path || ''))
    .filter(Boolean);
}

function sampleText(entry, max = 2000) {
  try {
    if (!entry) return '';
    if (typeof entry === 'string') return entry.slice(0, max);
    if (Buffer.isBuffer(entry.buffer)) return entry.buffer.toString('utf8', 0, Math.min(entry.buffer.length, max));
    if (typeof entry.content === 'string') return entry.content.slice(0, max);
    if (Buffer.isBuffer(entry.content)) return entry.content.toString('utf8', 0, Math.min(entry.content.length, max));
    return '';
  } catch {
    return '';
  }
}

function pathExists(paths, re) {
  return paths.some((p) => re.test(p));
}

function scoreGnuboard(paths, samples) {
  let score = 0;
  const hits = [];
  if (pathExists(paths, /(?:^|\/)data\/dbconfig\.php$/i)) {
    score += 40;
    hits.push('data/dbconfig.php');
  }
  if (pathExists(paths, /(?:^|\/)head\.sub\.php$/i)) {
    score += 40;
    hits.push('head.sub.php');
  }
  if (pathExists(paths, /(?:^|\/)head\.php$/i)) {
    score += 30;
    hits.push('head.php');
  }
  if (pathExists(paths, /(?:^|\/)common\.php$/i) || pathExists(paths, /(?:^|\/)_common\.php$/i)) {
    score += 15;
    hits.push('common.php');
  }
  if (pathExists(paths, /(?:^|\/)bbs\//i) || pathExists(paths, /(?:^|\/)shop\//i)) {
    score += 10;
    hits.push('bbs|shop');
  }
  for (const s of samples) {
    if (/_GNUBOARD_|g5_url|G5_PATH|G5_THEME|define\s*\(\s*['"]G5_/i.test(s)) {
      score += 45;
      hits.push('G5/_GNUBOARD_ content');
      break;
    }
  }
  return { score, hits };
}

function scoreWordPress(paths, samples) {
  let score = 0;
  const hits = [];
  if (pathExists(paths, /(?:^|\/)wp-config\.php$/i)) {
    score += 45;
    hits.push('wp-config.php');
  }
  if (pathExists(paths, /(?:^|\/)wp-content\//i)) {
    score += 35;
    hits.push('wp-content/');
  }
  if (pathExists(paths, /(?:^|\/)wp-includes\//i)) {
    score += 25;
    hits.push('wp-includes/');
  }
  if (pathExists(paths, /(?:^|\/)functions\.php$/i)) {
    score += 15;
    hits.push('functions.php');
  }
  for (const s of samples) {
    if (/wp_head\s*\(|add_action\s*\(\s*['"]wp_head|ABSPATH|WPINC/i.test(s)) {
      score += 40;
      hits.push('wp_head/ABSPATH');
      break;
    }
  }
  return { score, hits };
}

function scoreCafe24(paths, samples) {
  let score = 0;
  const hits = [];
  if (pathExists(paths, /(?:^|\/)layout\/basic\//i)) {
    score += 40;
    hits.push('layout/basic/');
  }
  if (pathExists(paths, /(?:^|\/)layout\/basic\/layout\.html$/i)) {
    score += 25;
    hits.push('layout/basic/layout.html');
  }
  if (pathExists(paths, /(?:^|\/)layout\/basic\/header\.html$/i)) {
    score += 20;
    hits.push('layout/basic/header.html');
  }
  if (pathExists(paths, /i18n|\/lang\//i)) {
    score += 10;
    hits.push('i18n');
  }
  for (const s of samples) {
    if (/module\s*=\s*["']layout_|\$Shop\.|\{if\s+\$Shop/i.test(s)) {
      score += 45;
      hits.push('module=layout_ / $Shop');
      break;
    }
  }
  return { score, hits };
}

function scoreNextJs(paths, samples) {
  let score = 0;
  const hits = [];
  if (pathExists(paths, /(?:^|\/)app\/layout\.tsx$/i) || pathExists(paths, /(?:^|\/)src\/app\/layout\.tsx$/i)) {
    score += 40;
    hits.push('app/layout.tsx');
  }
  if (pathExists(paths, /(?:^|\/)pages\/_app\.tsx$/i) || pathExists(paths, /(?:^|\/)pages\/_document\.tsx$/i)) {
    score += 35;
    hits.push('pages/_app|_document');
  }
  if (pathExists(paths, /(?:^|\/)next\.config\.(js|mjs|ts)$/i)) {
    score += 30;
    hits.push('next.config');
  }
  // package.json next dependency — path alone or content
  const pkgEntry = samples.find((s) => /"next"\s*:/.test(s) && /"dependencies"|"devDependencies"/i.test(s));
  if (pkgEntry || pathExists(paths, /(?:^|\/)package\.json$/i)) {
    if (pkgEntry) {
      score += 40;
      hits.push('package.json next');
    } else {
      score += 5;
    }
  }
  for (const s of samples) {
    if (/from\s+['"]next\/|export\s+const\s+metadata\b|Metadata\s+from\s+['"]next/i.test(s)) {
      score += 25;
      hits.push('next import/metadata');
      break;
    }
  }
  return { score, hits };
}

function scoreGenericPhpHtml(paths) {
  const hits = [];
  let score = 0;
  if (pathExists(paths, /(?:^|\/)header\.php$/i)) {
    score += 20;
    hits.push('header.php');
  }
  if (pathExists(paths, /(?:^|\/)index\.php$/i)) {
    score += 15;
    hits.push('index.php');
  }
  if (pathExists(paths, /(?:^|\/)index\.html?$/i)) {
    score += 12;
    hits.push('index.html');
  }
  return { score, hits };
}

/**
 * @param {Array<{relativePath?:string,name?:string,buffer?:Buffer,content?:string}>|string[]} entriesOrPaths
 * @param {{ samples?: string[] }} [options]
 * @returns {{ cmsKey: string, cmsType: string, confidence: number, scores: object, signals: string[], masterPatterns: RegExp[] }}
 */
function detectCmsFromTree(entriesOrPaths = [], options = {}) {
  const isStringList = Array.isArray(entriesOrPaths) && typeof entriesOrPaths[0] === 'string';
  const entries = isStringList ? entriesOrPaths.map((p) => ({ relativePath: p })) : entriesOrPaths || [];
  const paths = collectPaths(entries);

  const samples = [...(options.samples || [])];
  for (const e of entries) {
    const rel = normalizeRel(e.relativePath || e.name || '');
    const base = path.basename(rel).toLowerCase();
    // 핵심 시그널 파일만 샘플링 (토큰/IO 절감)
    if (
      /^(head\.sub\.php|head\.php|wp-config\.php|functions\.php|layout\.html|header\.html|package\.json|_app\.tsx|_document\.tsx|layout\.tsx|common\.php)$/i.test(
        base
      ) ||
      /dbconfig\.php$/i.test(base)
    ) {
      const t = sampleText(e, 2500);
      if (t) samples.push(t);
    }
  }

  const scores = {
    gnuboard: scoreGnuboard(paths, samples),
    wordpress: scoreWordPress(paths, samples),
    cafe24: scoreCafe24(paths, samples),
    nextjs: scoreNextJs(paths, samples),
    php: scoreGenericPhpHtml(paths),
  };

  const ranked = Object.entries(scores)
    .map(([key, v]) => ({ key, score: v.score, hits: v.hits }))
    .sort((a, b) => b.score - a.score);

  const top = ranked[0];
  const second = ranked[1];
  let cmsKey = 'unknown';
  let confidence = 0;

  if (top && top.score >= 25) {
    // 일반 php 점수는 전용 CMS보다 낮을 때만 채택
    if (top.key === 'php' && second && second.score >= 25) {
      cmsKey = second.key;
      confidence = Math.min(0.99, second.score / 100);
    } else if (top.key === 'php') {
      cmsKey = pathExists(paths, /\.html?$/i) && !pathExists(paths, /\.php$/i) ? 'html' : 'php';
      confidence = Math.min(0.85, top.score / 80);
    } else {
      cmsKey = top.key;
      confidence = Math.min(0.99, top.score / 100);
    }
  } else if (pathExists(paths, /\.php$/i)) {
    cmsKey = 'php';
    confidence = 0.4;
  } else if (pathExists(paths, /\.html?$/i)) {
    cmsKey = 'html';
    confidence = 0.4;
  }

  const cmsType = CMS_LABELS[cmsKey] || 'UNKNOWN';
  const signals = (scores[cmsKey]?.hits || top?.hits || []).slice(0, 8);

  return {
    cmsKey,
    cmsType,
    confidence,
    scores: Object.fromEntries(Object.entries(scores).map(([k, v]) => [k, v.score])),
    signals,
    masterPatterns: MASTER_LAYOUT_PATTERNS[cmsKey] || MASTER_LAYOUT_PATTERNS.php,
    summaryMessage: `CMS 자동 감지: ${cmsType} (신뢰도 ${Math.round(confidence * 100)}%)`,
  };
}

/**
 * CMS별 마스터 레이아웃 파일만 핀포인트 선별
 * @returns {{ masters: object[], secondary: object[], cmsDetection: object }}
 */
function selectMasterLayoutTargets(entries = [], cmsDetection = null) {
  const detection = cmsDetection || detectCmsFromTree(entries);
  const patterns = detection.masterPatterns || MASTER_LAYOUT_PATTERNS.php;
  const list = (entries || []).map((e) => ({
    ...e,
    relativePath: normalizeRel(e.relativePath || e.name || e.filename || ''),
  }));

  const masters = [];
  const secondary = [];

  for (const entry of list) {
    const rel = entry.relativePath;
    const isMaster = patterns.some((re) => re.test(rel));
    if (isMaster) masters.push(entry);
    else secondary.push(entry);
  }

  // 마스터 우선순위 정렬 (패턴 배열 순서)
  masters.sort((a, b) => {
    const ai = patterns.findIndex((re) => re.test(a.relativePath));
    const bi = patterns.findIndex((re) => re.test(b.relativePath));
    return (ai < 0 ? 99 : ai) - (bi < 0 ? 99 : bi);
  });

  return {
    masters,
    secondary,
    cmsDetection: detection,
    primaryMaster: masters[0] || null,
  };
}

/**
 * UI/요청 cmsType이 UNKNOWN이면 자동 감지 결과로 치환
 */
function resolveCmsType(requestedCmsType, entries = []) {
  const raw = String(requestedCmsType || 'UNKNOWN').trim();
  const isUnknown = !raw || /^unknown$/i.test(raw) || raw === '자동 감지';
  const detection = detectCmsFromTree(entries);

  if (!isUnknown) {
    return {
      cmsType: raw,
      cmsKey: String(raw).toLowerCase().replace(/\s+/g, ''),
      autoDetected: false,
      detection,
    };
  }

  return {
    cmsType: detection.cmsType,
    cmsKey: detection.cmsKey,
    autoDetected: true,
    detection,
  };
}

function toCanonicalCmsType(cmsKeyOrType) {
  const key = String(cmsKeyOrType || '')
    .toLowerCase()
    .replace(/\s+/g, '');
  if (key.includes('gnuboard') || key === 'youngcart' || key === 'g5') return 'Gnuboard';
  if (key.includes('wordpress') || key === 'wp') return 'WordPress';
  if (key.includes('cafe24')) return 'Cafe24';
  if (key.includes('next')) return 'Next.js';
  if (key === 'php' || key === 'html') return CMS_LABELS[key] || 'UNKNOWN';
  if (CMS_LABELS[key]) return CMS_LABELS[key];
  return cmsKeyOrType || 'UNKNOWN';
}

module.exports = {
  CMS_LABELS,
  MASTER_LAYOUT_PATTERNS,
  detectCmsFromTree,
  selectMasterLayoutTargets,
  resolveCmsType,
  toCanonicalCmsType,
  collectPaths,
  sampleText,
};
