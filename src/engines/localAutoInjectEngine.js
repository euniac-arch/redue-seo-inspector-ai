/**
 * 로컬 파일/폴더/.zip 업로드 → 자동 SEO/GEO/Schema 진단 + 스니펫 주입 + Diff/백업 오케스트레이터
 *
 * FTP/SFTP 원격 패치와 동일한 목표:
 *  1) codeRecoveryEngine으로 깨진 마크업 복원
 *  2) analyzePage + seoAutoGenerator(gpt-4o-mini → Claude Sonnet)로 이슈/스니펫 생성
 *  3) injectSeoSchemaCode / applySuggestions로 CMS별 주입
 *  4) 타임스탬프 백업 + patched ZIP + .patch + Unified Diff 반환
 *
 * auditId 이슈가 있으면 병합하고, 없어도 업로드 파일 자체에서 진단한다.
 */

const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');
const AdmZip = require('adm-zip');

const { decodeHtmlBuffer, encodeHtmlText } = require('./encodingUtils');
const { analyzePage, applySuggestions, adequate, TITLE_MIN_LEN, DESC_MIN_LEN } = require('./autoInjectHead');
const { generateSeoTags, buildFallbackSuggestions } = require('./seoAutoGenerator');
const { recoverBrokenHtml } = require('./codeRecoveryEngine');
const { injectSeoSchemaCode } = require('./domInjector');
const {
  createUnifiedDiffPatch,
  isAllowedSourceFile,
  selectUniqueSchemaPatchTargets,
  injectSeoToTsxFile,
  assertSourcePreserved,
  sanitizePossiblyContaminatedSource,
} = require('./patchGenerator');
const {
  detectSmartLayoutTargets,
  matchesIgnoreList,
  passesPathFilter,
  hasLayoutMarkupSignal,
  readFirstBytes,
  sliceHeadRegion,
  MAX_SMART_LAYOUT_TARGETS,
  buildScanSummaryMessage,
} = require('./smartLayoutDetector');
const {
  detectCmsFromTree,
  resolveCmsType,
  selectMasterLayoutTargets,
  toCanonicalCmsType,
} = require('./cmsAutoDetector');
const { attachCmsCodesToIssues } = require('./cmsCodeGenerator');
const { isZip, formatTimestamp, sanitizeBaseName, BACKUPS_DIR, EXPORTS_DIR } = require('./zipInjectEngine');

const STORAGE_DIR = path.join(__dirname, '../../storage');
const UPLOADS_DIR = path.join(STORAGE_DIR, 'uploads');
const PATCHES_DIR = path.join(STORAGE_DIR, 'patches');

/** 스마트 모드에서 LLM 주입 대상 상한 (공통 레이아웃 1~5개) */
const MAX_SMART_TARGETS = MAX_SMART_LAYOUT_TARGETS;
/** 파일당 복원→AI→주입 전체 제한 (초과 시 FILE_TIMEOUT으로 Diff/주입 스킵) */
const FILE_PROCESS_TIMEOUT_MS = 40000;
/** AI 태그 생성 단독 제한 — 파일 타임아웃(40초) 안에서 1·2차 LLM 호출이 끝나도록 여유 확보 */
const AI_GENERATE_TIMEOUT_MS = 35000;
const INJECT_CONCURRENCY = 2;

for (const dir of [UPLOADS_DIR, PATCHES_DIR, BACKUPS_DIR, EXPORTS_DIR]) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

function nowLogTime() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function emitProgress(onProgress, payload) {
  if (typeof onProgress !== 'function') return;
  try {
    onProgress({
      timestamp: new Date().toISOString(),
      time: nowLogTime(),
      ...payload,
    });
  } catch (err) {
    console.warn('[LocalAutoInject] onProgress error:', err.message);
  }
}

function withTimeout(promise, ms, label) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      const sec = ms / 1000;
      const err = new Error(`${label} — ${sec}초 타임아웃 (제한 ${sec}초 초과)`);
      err.code = 'FILE_TIMEOUT';
      err.timeoutMs = ms;
      reject(err);
    }, ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

async function mapPool(items, concurrency, mapper) {
  const results = new Array(items.length);
  let nextIndex = 0;

  async function worker() {
    while (nextIndex < items.length) {
      const idx = nextIndex++;
      results[idx] = await mapper(items[idx], idx);
    }
  }

  const n = Math.max(1, Math.min(concurrency, items.length || 1));
  await Promise.all(Array.from({ length: n }, () => worker()));
  return results;
}

function looksLikeMarkup(text) {
  return hasLayoutMarkupSignal(text);
}

function isSkippedPath(relativePath) {
  const rel = String(relativePath || '').replace(/\\/g, '/');
  return matchesIgnoreList(rel);
}

function isPlainScriptBundle(relativePath) {
  const base = path.basename(String(relativePath || '')).toLowerCase();
  if (!/\.(js|ts|mjs|cjs)$/i.test(base)) return false;
  return true;
}

function readSampleText(entry, maxBytes = 1024) {
  return readFirstBytes(entry?.buffer || entry?.content || '', maxBytes);
}

/**
 * @param {Array} entries
 * @param {{ mode?: 'manual'|'smart', selectedPaths?: string[] }} options
 *   - manual: 체크박스로 고른 경로만 (그래도 비소스/번들은 제외, 상한 적용 가능)
 *   - smart: 마크업 시그널 기반 공통 레이아웃 자동 감지 (최대 MAX_SMART_TARGETS)
 */
function preferSeoTargets(entries, { mode = 'smart', selectedPaths = null } = {}) {
  const withPaths = entries.map((e) => ({
    ...e,
    relativePath: (e.relativePath || e.filename || e.originalname || 'file').replace(/\\/g, '/'),
  }));

  if (mode === 'manual' && Array.isArray(selectedPaths) && selectedPaths.length > 0) {
    const want = new Set(selectedPaths.map((p) => String(p).replace(/\\/g, '/')));
    const noiseSkipped = withPaths
      .filter((e) => matchesIgnoreList(e.relativePath) || isPlainScriptBundle(e.relativePath))
      .map((e) => ({
        file: e.relativePath,
        reason: matchesIgnoreList(e.relativePath) ? 'ignore_list' : 'skipped_script_bundle',
        message: '무시 패턴/스크립트 번들 자동 스킵',
      }));

    let targets = withPaths.filter(
      (e) =>
        want.has(e.relativePath) &&
        isAllowedSourceFile(e.relativePath) &&
        !matchesIgnoreList(e.relativePath) &&
        !isPlainScriptBundle(e.relativePath)
    );

    // 수동 선택도 콘텐츠 시그널 있는 파일 우선
    targets = [...targets].sort((a, b) => {
      const aOk = hasLayoutMarkupSignal(readSampleText(a), a.relativePath) ? 0 : 1;
      const bOk = hasLayoutMarkupSignal(readSampleText(b), b.relativePath) ? 0 : 1;
      if (aOk !== bOk) return aOk - bOk;
      return a.relativePath.localeCompare(b.relativePath);
    });

    if (targets.length > MAX_SMART_TARGETS) {
      targets = targets.slice(0, MAX_SMART_TARGETS);
    }

    return {
      targets,
      skipped: [
        ...noiseSkipped,
        ...withPaths
          .filter((e) => !want.has(e.relativePath) || !targets.some((t) => t.relativePath === e.relativePath))
          .filter((e) => !noiseSkipped.some((s) => s.file === e.relativePath))
          .map((e) => ({
            file: e.relativePath,
            reason: want.has(e.relativePath) ? 'capped_manual' : 'manual_unselected',
            message: want.has(e.relativePath)
              ? `스마트 상한(${MAX_SMART_TARGETS})으로 제외`
              : '수동 선택에서 제외됨',
          })),
      ],
      primaryHead: null,
      mode: 'manual',
      scannedCount: withPaths.length,
      summaryMessage: buildScanSummaryMessage(withPaths.length, targets.length),
    };
  }

  // 스마트 자동 감지: CMS 판별 → 마스터 레이아웃 핀포인트 → 콘텐츠 시그널
  const cmsDetection = detectCmsFromTree(withPaths);
  const masterPick = selectMasterLayoutTargets(withPaths, cmsDetection);

  let pool = masterPick.masters.length > 0 ? masterPick.masters : [];

  // 마스터가 없으면 콘텐츠 기반 스마트 감지
  if (pool.length === 0) {
    const detected = detectSmartLayoutTargets(withPaths, {
      maxTargets: MAX_SMART_TARGETS,
      readContent: (e) => readSampleText(e, 1024),
    });
    pool = detected.targets;
    // merge skipped
  }

  // 마스터 + 콘텐츠 시그널 보강 (마스터만으로 부족한 경우)
  if (pool.length === 0) {
    const detected = detectSmartLayoutTargets(withPaths, {
      maxTargets: MAX_SMART_TARGETS,
      readContent: (e) => readSampleText(e, 1024),
    });
    pool = detected.targets;
  } else {
    // 마스터가 있어도 콘텐츠 시그널 없는 순수 백엔드 제외
    pool = pool.filter(
      (e) =>
        hasLayoutMarkupSignal(readSampleText(e, 1024), e.relativePath) ||
        /functions\.php$/i.test(e.relativePath) ||
        /layout\.tsx$/i.test(e.relativePath)
    );
    if (pool.length === 0) {
      const detected = detectSmartLayoutTargets(withPaths, {
        maxTargets: MAX_SMART_TARGETS,
        readContent: (e) => readSampleText(e, 1024),
      });
      pool = detected.targets;
    }
  }

  const detectedMeta = detectSmartLayoutTargets(pool.length ? pool : withPaths, {
    maxTargets: MAX_SMART_TARGETS,
    readContent: (e) => readSampleText(e, 1024),
  });

  // 마스터 우선 정렬 유지
  let ranked = pool.length ? pool : detectedMeta.targets;
  if (masterPick.masters.length) {
    const masterSet = new Set(masterPick.masters.map((m) => m.relativePath));
    ranked = [...ranked].sort((a, b) => {
      const am = masterSet.has(a.relativePath) ? 0 : 1;
      const bm = masterSet.has(b.relativePath) ? 0 : 1;
      if (am !== bm) return am - bm;
      return a.relativePath.localeCompare(b.relativePath);
    });
  }

  const selected = selectUniqueSchemaPatchTargets(
    ranked.map((e) => ({ relativePath: e.relativePath, name: e.relativePath }))
  );

  let targets = ranked.filter((e) =>
    selected.targets.some((t) => (t.relativePath || t.name) === e.relativePath)
  );

  // CMS 마스터가 있으면 1개(또는 소수)만 — 전 서브페이지/게시판 일괄 커버
  const masterCap =
    masterPick.masters.length > 0 && /gnuboard|wordpress|cafe24|nextjs/i.test(cmsDetection.cmsKey)
      ? Math.min(2, MAX_SMART_TARGETS)
      : MAX_SMART_TARGETS;

  if (targets.length > masterCap) {
    const capped = targets.slice(masterCap);
    targets = targets.slice(0, masterCap);
    selected.skipped = [
      ...(selected.skipped || []),
      ...capped.map((e) => ({
        file: e.relativePath,
        reason: 'master_layout_cap',
        message: `${cmsDetection.cmsType} 마스터 레이아웃 ${masterCap}개만 주입 — 서브페이지/게시판 일괄 커버`,
      })),
    ];
  }

  targets = targets.map((e) => ({
    ...e,
    headSlice: e.headSlice || sliceHeadRegion(e.buffer || e.content || readSampleText(e, 4096)),
  }));

  return {
    targets,
    skipped: [...(detectedMeta.skipped || []), ...(selected.skipped || [])],
    primaryHead: selected.primaryHead || masterPick.primaryMaster,
    mode: 'smart',
    scannedCount: withPaths.length,
    detectedCount: targets.length,
    cmsDetection,
    summaryMessage: `${cmsDetection.summaryMessage} · ${buildScanSummaryMessage(withPaths.length, targets.length)}`,
  };
}

/**
 * 파일 분석 결과 + AI 제안을 기존 이슈 코드 체계(TITLE_MISSING 등)로 변환한다.
 * cmsCodeGenerator / injectSeoSchemaCode가 그대로 소비할 수 있는 형태.
 */
function buildSyntheticIssuesFromAnalysis(analysis, suggestions = {}) {
  const issues = [];
  const meta = suggestions.meta || {};
  const push = (code, severity, title, description, suggestedFix) => {
    issues.push({
      id: `local-${code.toLowerCase()}`,
      category: code.startsWith('SCHEMA') ? 'Schema' : code.startsWith('OG') || code.startsWith('TWITTER') ? 'Social' : 'On-Page',
      code,
      severity,
      title,
      description,
      impactReason: '업로드된 소스에서 자동 진단됨',
      suggestedFix,
      cmsCode: null,
      cmsCodePrimary: null,
    });
  };

  if (!adequate(analysis.title, TITLE_MIN_LEN)) {
    push(
      'TITLE_MISSING',
      'FAIL',
      'Title 태그 누락/미흡',
      '페이지 title이 없거나 너무 짧습니다. (PHP/템플릿 동적 표현식만 있는 경우 포함)',
      meta.title || '의미 있는 title을 추가하세요.'
    );
  } else if (analysis.title.length < 30 || analysis.title.length > 60) {
    push(
      'TITLE_LENGTH_SUBOPTIMAL',
      'WARN',
      'Title 길이 비최적',
      `현재 title 길이(${analysis.title.length}자)가 권장 범위(30~60자)를 벗어납니다.`,
      meta.title || analysis.title
    );
  }

  if (!adequate(analysis.description, DESC_MIN_LEN)) {
    push(
      'META_DESC_MISSING',
      'FAIL',
      'Meta Description 누락/미흡',
      'meta description이 없거나 너무 짧습니다.',
      meta.description || '80~160자 설명을 추가하세요.'
    );
  } else if (analysis.description.length < 80 || analysis.description.length > 160) {
    push(
      'META_DESC_LENGTH_SUBOPTIMAL',
      'WARN',
      'Meta Description 길이 비최적',
      `현재 description 길이(${analysis.description.length}자)가 권장 범위(80~160자)를 벗어납니다.`,
      meta.description || analysis.description
    );
  }

  if (!analysis.canonical) {
    push(
      'CANONICAL_MISSING',
      'FAIL',
      'Canonical URL 누락',
      'rel=canonical 링크가 없습니다.',
      '절대 URL canonical을 추가하세요.'
    );
  }

  const ogOk =
    adequate(analysis.openGraph?.title, TITLE_MIN_LEN) &&
    adequate(analysis.openGraph?.description, DESC_MIN_LEN);
  if (!ogOk) {
    push(
      'OG_INCOMPLETE',
      'WARN',
      'Open Graph 태그 불완전',
      'og:title / og:description 등이 부족합니다.',
      meta.ogTitle || meta.title || 'Open Graph 메타를 보완하세요.'
    );
  }

  if (!adequate(analysis.twitter?.title, TITLE_MIN_LEN) && !analysis.twitter?.card) {
    push(
      'TWITTER_CARD_MISSING',
      'WARN',
      'Twitter Card 누락',
      'twitter:card / twitter:title 메타가 없습니다.',
      meta.twitterTitle || meta.title || 'Twitter Card 메타를 추가하세요.'
    );
  }

  const schemaTypes = analysis.existingSchemaTypes || [];
  const hasIdentity = schemaTypes.some((t) => /^(WebSite|Organization)$/i.test(t));
  if (!hasIdentity || schemaTypes.length === 0) {
    push(
      'SCHEMA_MISSING',
      'FAIL',
      'Schema.org JSON-LD 누락',
      'WebSite/Organization 등 기본 JSON-LD 스키마가 없습니다.',
      '통합 @graph JSON-LD를 주입하세요.'
    );
  }

  // GEO: 생성형 AI 인용·지역·저자 신호
  const hasFaqSchema = schemaTypes.some((t) => /FAQPage/i.test(t));
  const hasGeoMeta = Boolean(analysis.geoRegion || analysis.geoPlacename);
  const hasAuthor = Boolean(analysis.author);
  if (!hasFaqSchema && !hasGeoMeta && !hasAuthor && !analysis.hasFaqPattern) {
    push(
      'GEO_SIGNALS_MISSING',
      'WARN',
      'GEO(생성형 AI) 신호 미비',
      'author / geo 메타 / FAQPage 등 Generative Engine Optimization 신호가 부족합니다.',
      'Organization·FAQPage JSON-LD 및 author 메타를 보강하세요.'
    );
  }

  if ((analysis.h1Count || 0) === 0 && analysis.hasHead) {
    push('H1_MISSING', 'WARN', 'H1 누락', '본문에 H1이 없습니다.', '페이지당 H1 1개를 권장합니다.');
  }

  // AI가 스키마를 제안했는데 기존에 없으면 SCHEMA 이슈 보장
  if ((suggestions.schemas || []).length > 0 && !issues.some((i) => i.code === 'SCHEMA_MISSING')) {
    push(
      'SCHEMA_MISSING',
      'WARN',
      'Schema.org 보완 필요',
      'AI가 추가/병합할 Schema.org 항목을 제안했습니다.',
      '제안된 JSON-LD를 head에 upsert하세요.'
    );
  }

  // AI 메타 제안이 있는데 이슈가 비면 주입 대상으로 승격 (0건 오탐 방지)
  const metaKeys = ['title', 'description', 'ogTitle', 'ogDescription', 'twitterTitle', 'twitterDescription'];
  const hasMetaSuggestion = metaKeys.some((k) => Boolean(meta[k]));
  if (issues.length === 0 && hasMetaSuggestion) {
    push(
      'META_ENHANCE',
      'WARN',
      '메타 태그 보완 권장',
      '소스 스캔 결과 AI가 보완할 메타 태그 제안을 생성했습니다.',
      meta.description || meta.title || '메타 태그를 보완하세요.'
    );
  }

  // 레이아웃/헤드 파일이면 최소 1건 이상 보장 (사전 URL 진단 없이도 주입 파이프라인 진입)
  if (issues.length === 0 && analysis.hasHead) {
    if (!hasIdentity) {
      push(
        'SCHEMA_MISSING',
        'FAIL',
        'Schema.org JSON-LD 누락',
        '공통 레이아웃 파일에 기본 Schema.org가 없습니다.',
        '통합 @graph JSON-LD를 주입하세요.'
      );
    } else if ((suggestions.schemas || []).length > 0) {
      push(
        'SCHEMA_ENHANCE',
        'WARN',
        'Schema.org 병합 보완',
        '기존 스키마는 있으나 AI 제안으로 필드/타입을 병합 보완합니다.',
        '제안된 JSON-LD를 기존 @graph에 병합하세요.'
      );
    } else if (!ogOk || !hasGeoMeta) {
      push(
        'GEO_SIGNALS_MISSING',
        'WARN',
        'GEO/소셜 신호 보완',
        '공통 레이아웃의 Open Graph 또는 GEO 신호가 부족합니다.',
        'og/geo 메타 및 Organization JSON-LD를 보강하세요.'
      );
    }
  }

  return issues;
}

function buildAuditContextFromAnalysis(analysis, suggestions, baseUrl = '') {
  const meta = suggestions.meta || {};
  const title = adequate(analysis.title, TITLE_MIN_LEN) ? analysis.title : meta.title || analysis.title || '';
  const description = adequate(analysis.description, DESC_MIN_LEN)
    ? analysis.description
    : meta.description || analysis.description || '';

  let targetUrl = baseUrl || analysis.canonical || analysis.openGraph?.url || '';
  if (targetUrl && !/^https?:\/\//i.test(targetUrl)) {
    targetUrl = `https://${targetUrl}`;
  }

  return {
    targetUrl,
    parsed: {
      url: targetUrl,
      title,
      description,
      openGraph: {
        title: meta.ogTitle || analysis.openGraph?.title || title,
        description: meta.ogDescription || analysis.openGraph?.description || description,
        image: analysis.openGraph?.image || '',
        siteName: title,
        url: analysis.openGraph?.url || targetUrl,
      },
      twitter: {
        card: analysis.twitter?.card || 'summary_large_image',
        title: meta.twitterTitle || analysis.twitter?.title || title,
        description: meta.twitterDescription || analysis.twitter?.description || description,
      },
      schemas: suggestions.schemas || analysis.existingSchemas || [],
    },
  };
}

function mergeIssues(auditIssues = [], syntheticIssues = []) {
  const map = new Map();
  for (const issue of [...(auditIssues || []), ...(syntheticIssues || [])]) {
    if (!issue || issue.severity === 'PASS') continue;
    const key = issue.code || issue.id;
    if (!key) continue;
    if (!map.has(key)) map.set(key, issue);
  }
  return Array.from(map.values());
}

function expandZipToEntries(buffer, originalFilename) {
  let sourceZip;
  try {
    sourceZip = new AdmZip(buffer);
  } catch {
    const err = new Error('zip 파일을 열 수 없습니다. 손상되었거나 지원하지 않는 형식입니다.');
    err.code = 'INVALID_ZIP';
    err.status = 400;
    throw err;
  }

  const entries = [];
  for (const entry of sourceZip.getEntries()) {
    if (entry.isDirectory) continue;
    const relPath = entry.entryName.replace(/\\/g, '/');
    entries.push({
      buffer: entry.getData(),
      originalname: path.basename(relPath),
      relativePath: relPath,
      fromZip: true,
      zipName: originalFilename,
    });
  }
  return entries;
}

/**
 * 단일 소스 파일: 복원 → 진단 → AI 생성 → 주입
 */
async function processSourceEntry(entry, { cmsType, baseUrl, auditIssues, auditContext: externalAuditContext, onProgress }) {
  const relativePath = (entry.relativePath || entry.originalname || 'file').replace(/\\/g, '/');
  const { text: decodedRaw, charset } = decodeHtmlBuffer(entry.buffer);
  // AI 복원기 설명문/마크다운 펜스 오염 제거 → 실제 RootLayout 소스만 사용
  const decodedText = sanitizePossiblyContaminatedSource(decodedRaw);
  const isTsxLayout =
    /\.(tsx|jsx)$/i.test(relativePath) ||
    /(?:^|\/)layout\.(tsx|jsx)$/i.test(relativePath) ||
    /_document\.tsx$|_app\.tsx$/i.test(relativePath);

  // 파이프라인 최상단: 깨진 마크업/인코딩 복원
  // TSX/JSX/TS/JS는 HTML 복원 LLM에 넣지 않음 (컴포넌트/Import 파괴·"복원 불필요" 스킵 방지)
  const skipHtmlRecovery = /\.(tsx|jsx|ts|js|mjs|cjs)$/i.test(relativePath) || isTsxLayout;
  const recovery = skipHtmlRecovery
    ? { html: decodedText, recovered: false, provider: null, reasons: [], error: null }
    : await recoverBrokenHtml(decodedText, { filename: relativePath });
  const recoveredText = sanitizePossiblyContaminatedSource(recovery.html);

  const analysis = analyzePage(recoveredText, relativePath);
  // LLM에는 전체 소스가 아니라 <head>/상단 레이아웃 슬라이스만 전달 (토큰 80%+ 절감)
  analysis.headSlice = entry.headSlice || sliceHeadRegion(recoveredText);
  // 소스에 JSON-LD / 완전 메타가 없으면 주입 대상으로 명시
  analysis.needsSchemaInject = !/id=["']redue-schema-jsonld["']/.test(recoveredText);
  analysis.needsMetaInject =
    !/openGraph\s*:/.test(recoveredText) ||
    !/twitter\s*:/.test(recoveredText) ||
    !/alternates\s*:|canonical\s*:|rel=["']canonical["']/.test(recoveredText);

  let suggestions = null;
  let aiError = null;
  try {
    emitProgress(onProgress, {
      step: 'ai',
      status: 'running',
      message: `${path.basename(relativePath)} — SEO/GEO 스키마·메타 주입값 생성 중 (복원 스킵 금지)...`,
      file: relativePath,
    });
    suggestions = await withTimeout(
      // 1단계 auditResult + 이슈를 프롬프트에 필수 전달, 2차 주입 패스 강제
      generateSeoTags(analysis, {
        forceInjectPass: true,
        auditResult: externalAuditContext
          ? {
              targetUrl: externalAuditContext.targetUrl || baseUrl,
              parsed: externalAuditContext.parsed || {},
              issues: auditIssues || [],
            }
          : {
              targetUrl: baseUrl || '',
              parsed: {},
              issues: auditIssues || [],
            },
        auditContext: externalAuditContext,
        auditIssues: auditIssues || [],
        injectMaxTokens: 2000,
      }),
      AI_GENERATE_TIMEOUT_MS,
      `AI 주입값 생성(${path.basename(relativePath)})`
    );
  } catch (err) {
    aiError = err.message;
    console.warn(`[LocalAutoInject] AI 생성 실패/타임아웃 (${relativePath}, 제한 ${AI_GENERATE_TIMEOUT_MS / 1000}초):`, err.message);
    emitProgress(onProgress, {
      step: 'ai',
      status: 'warn',
      message: `${path.basename(relativePath)} — AI 타임아웃/실패(${AI_GENERATE_TIMEOUT_MS / 1000}초 제한), 규칙 폴백으로 강제 주입`,
      file: relativePath,
    });
  }
  if (!suggestions) {
    suggestions = buildFallbackSuggestions(analysis, baseUrl || externalAuditContext?.targetUrl || '');
  }

  const syntheticIssues = buildSyntheticIssuesFromAnalysis(analysis, suggestions);
  let issues = mergeIssues(auditIssues, syntheticIssues);

  const localAuditContext = buildAuditContextFromAnalysis(analysis, suggestions, baseUrl);
  const auditContext = {
    targetUrl: externalAuditContext?.targetUrl || localAuditContext.targetUrl,
    parsed: {
      ...(localAuditContext.parsed || {}),
      ...(externalAuditContext?.parsed || {}),
      title: externalAuditContext?.parsed?.title || localAuditContext.parsed.title,
      description: externalAuditContext?.parsed?.description || localAuditContext.parsed.description,
      keywords:
        externalAuditContext?.parsed?.keywords ||
        externalAuditContext?.parsed?.metaKeywords ||
        localAuditContext.parsed?.keywords ||
        null,
      openGraph: {
        ...(localAuditContext.parsed?.openGraph || {}),
        ...(externalAuditContext?.parsed?.openGraph || {}),
      },
      twitter: {
        ...(localAuditContext.parsed?.twitter || {}),
        ...(externalAuditContext?.parsed?.twitter || {}),
      },
      missingSchemas:
        externalAuditContext?.parsed?.missingSchemas ||
        externalAuditContext?.parsed?.recommendedSchemas ||
        null,
      schemas:
        externalAuditContext?.parsed?.schemas ||
        localAuditContext.parsed?.schemas ||
        suggestions.schemas ||
        [],
    },
  };

  issues = attachCmsCodesToIssues(issues, auditContext, cmsType);

  const hasPhp = /<\?(?:php|=)/i.test(recoveredText);
  const hasAuditFailures = (auditIssues || []).some((i) => i && i.severity !== 'PASS');

  // layout.tsx 등 TSX는 HTML cheerio upsert 금지 (문법을 깨뜨림)
  // PHP 태그가 없고 <head>/마크업이 있으면 확장자와 무관하게 HTML upsert 우선
  const canHtmlUpsert =
    !isTsxLayout &&
    !hasPhp &&
    analysis.hasHead &&
    looksLikeMarkup(recoveredText) &&
    !analysis.hasMetadataExport;

  let modifiedContent = recoveredText;
  let changed = false;
  let method = 'none';
  let appliedChanges = [];
  let skipReason;

  if (canHtmlUpsert) {
    const result = applySuggestions(recoveredText, analysis, suggestions, {
      baseUrl: auditContext.targetUrl || baseUrl,
      filename: relativePath,
    });
    modifiedContent = result.content;
    changed = result.changed;
    appliedChanges = result.appliedChanges || [];
    method = 'html-upsert';
  }

  // TSX/layout: HTML upsert 금지. 문법 정상 여부와 무관하게 스키마/메타 강제 주입
  // ("복원 불필요/원본 유지" 스킵 경로 제거)
  const shouldTryDomInject =
    isTsxLayout ||
    analysis.needsSchemaInject ||
    analysis.needsMetaInject ||
    (!changed &&
      (hasAuditFailures ||
        issues.length > 0 ||
        (suggestions.schemas || []).length > 0 ||
        Boolean(suggestions.meta && Object.values(suggestions.meta).some(Boolean))));

  if (shouldTryDomInject) {
    // 이슈 0건이어도 layout/누락 스키마면 SCHEMA 이슈로 주입 경로 진입
    if (issues.length === 0) {
      issues = mergeIssues(issues, buildSyntheticIssuesFromAnalysis(analysis, suggestions));
      if (
        issues.length === 0 &&
        (analysis.hasHead || isTsxLayout || hasAuditFailures || analysis.needsSchemaInject || analysis.needsMetaInject)
      ) {
        issues = [
          {
            id: 'local-schema_missing',
            category: 'Schema',
            code: 'SCHEMA_MISSING',
            severity: 'FAIL',
            title: 'Schema.org JSON-LD 누락',
            description: '문법 정상과 무관 — redue-schema-jsonld / SEO 메타 강제 주입 대상',
            impactReason: hasAuditFailures
              ? '1단계 auditResult 진단 결과를 소스에 반영'
              : '업로드 소스에 JSON-LD/완전 메타 누락',
            suggestedFix: '통합 @graph JSON-LD와 Canonical/OG/Twitter를 주입하세요.',
            cmsCode: null,
            cmsCodePrimary: null,
          },
        ];
        issues = attachCmsCodesToIssues(issues, auditContext, isTsxLayout ? 'Next.js' : cmsType);
      }
    }

    // TSX는 injectSeoToTsxFile 직접 호출이 1순위 (스니펫 스킵 우회)
    if (isTsxLayout) {
      const forced = injectSeoToTsxFile(recoveredText, '', auditContext);
      if (forced && forced !== recoveredText) {
        modifiedContent = forced;
        changed = true;
        method = 'tsx-force-inject';
        appliedChanges = ['SCHEMA_MISSING', 'OG_INCOMPLETE', 'CANONICAL_MISSING'];
        skipReason = undefined;
      } else {
        skipReason = 'TSX_INJECT_NO_CHANGE';
      }
    } else {
      const injectCms = cmsType;
      const injected = injectSeoSchemaCode(
        recoveredText,
        relativePath,
        issues,
        auditContext,
        injectCms
      );
      if (injected.changed) {
        modifiedContent = injected.modifiedContent;
        changed = true;
        method = injected.method || 'dom-inject';
        appliedChanges = issues.map((i) => i.code);
        skipReason = undefined;
      } else {
        skipReason = injected.skipReason || 'NO_CHANGE';

        if (analysis.hasHead && /<\/head>/i.test(recoveredText)) {
          const htmlFallback = applySuggestions(recoveredText, analysis, suggestions, {
            baseUrl: auditContext.targetUrl || baseUrl,
            filename: relativePath.replace(/\.php$/i, '.html'),
          });
          if (htmlFallback.changed) {
            modifiedContent = htmlFallback.content;
            changed = true;
            method = 'html-upsert-fallback';
            appliedChanges = htmlFallback.appliedChanges || [];
            skipReason = undefined;
          } else {
            const forceBlock = buildForceHeadInjectBlock(auditContext, suggestions);
            if (forceBlock) {
              modifiedContent = recoveredText.replace(/<\/head>/i, `${forceBlock}\n</head>`);
              changed = modifiedContent !== recoveredText;
              method = changed ? 'force-head-append' : method;
              appliedChanges = changed ? ['SCHEMA_MISSING', 'OG_INCOMPLETE'] : [];
              skipReason = changed ? undefined : skipReason;
            }
          }
        }
      }
    }
  }

  // 더 이상 "NO_ISSUES"로 원본 반환하지 않음 — 위 강제 주입이 실패한 경우만 skipReason 유지
  if (!changed && !skipReason) {
    skipReason = hasAuditFailures || isTsxLayout ? 'FORCE_INJECT_FAILED' : 'NO_CHANGE';
  }

  // 코드 파괴 방지: 주 컴포넌트/Import/UI 상실 시 무조건 원본 유지
  if (changed && modifiedContent !== recoveredText) {
    const preserved = assertSourcePreserved(recoveredText, modifiedContent, relativePath);
    if (!preserved.ok) {
      console.warn(
        `[LocalAutoInject] 원본 보존 실패 → 롤백 (${relativePath}): ${preserved.reasons.join(', ')}`
      );
      emitProgress(onProgress, {
        step: 'inject',
        status: 'warn',
        message: `${path.basename(relativePath)} — 원본 컴포넌트/UI 손실 감지, 패치 롤백(원본 유지): ${preserved.reasons.join(', ')}`,
        file: relativePath,
      });
      modifiedContent = recoveredText;
      changed = false;
      method = 'preservation-rollback';
      appliedChanges = [];
      skipReason = `PRESERVATION_FAILED:${preserved.reasons.join('|')}`;
    }
  }

  return {
    relativePath,
    originalContent: decodedText,
    recoveredContent: recoveredText,
    modifiedContent,
    changed,
    method,
    skipReason,
    appliedChanges,
    issues,
    issueCount: issues.length,
    charset,
    modelUsage: suggestions.modelUsage || null,
    codeRecovery:
      recovery.reasons?.length > 0
        ? { recovered: recovery.recovered, provider: recovery.provider, reasons: recovery.reasons, error: recovery.error }
        : null,
    aiError,
    outputBuffer: encodeHtmlText(modifiedContent, charset),
    originalBuffer: entry.buffer,
  };
}

/** Cheerio/플랫폼 가드 실패 시 </head> 직전 최소 주입 블록 */
function buildForceHeadInjectBlock(auditContext = {}, suggestions = {}) {
  const parsed = auditContext.parsed || {};
  const meta = suggestions.meta || {};
  const title = meta.title || parsed.title || 'REDUE SEO Site';
  const description =
    meta.description ||
    parsed.description ||
    `${title} — 검색 및 AI 인용에 최적화된 공식 웹사이트입니다. 핵심 정보와 서비스를 확인하세요.`;
  const origin = auditContext.targetUrl || parsed.url || '';
  let safeOrigin = '';
  try {
    if (origin) safeOrigin = new URL(origin.includes('://') ? origin : `https://${origin}`).origin;
  } catch {
    safeOrigin = '';
  }

  const graph = [
    {
      '@type': 'WebSite',
      name: title,
      description,
      ...(safeOrigin ? { url: safeOrigin, '@id': `${safeOrigin}/#website` } : {}),
      inLanguage: 'ko-KR',
    },
    {
      '@type': 'Organization',
      name: title,
      ...(safeOrigin ? { url: safeOrigin, '@id': `${safeOrigin}/#organization` } : {}),
    },
  ];

  const json = JSON.stringify(
    { '@context': 'https://schema.org', '@graph': graph },
    null,
    0
  );

  return `
<!-- REDUE SEO Inspector AI Auto-Fix Start -->
<meta name="description" content="${String(description).replace(/"/g, '&quot;')}">
<meta property="og:title" content="${String(title).replace(/"/g, '&quot;')}">
<meta property="og:description" content="${String(description).replace(/"/g, '&quot;')}">
<meta name="twitter:card" content="summary_large_image">
<script type="application/ld+json" id="redue-schema-jsonld">${json}</script>
<!-- REDUE SEO Inspector AI Auto-Fix End -->
`;
}

function namedBackupFileName(basename, timestamp) {
  return `${basename}.${timestamp}.backup`;
}

function createMultiFileBackup(fileEntries, timestamp) {
  const backupDirName = `${timestamp}_original`;
  const backupDir = path.join(BACKUPS_DIR, backupDirName);
  const namedDir = path.join(backupDir, '_timestamped');
  fs.mkdirSync(namedDir, { recursive: true });

  const backupZip = new AdmZip();
  const backupFiles = [];
  const usedNames = new Set();

  for (const entry of fileEntries) {
    const rel = (entry.relativePath || entry.originalname || 'file').replace(/\\/g, '/');
    const dest = path.join(backupDir, rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, entry.buffer);
    backupZip.addFile(`original/${rel}`, entry.buffer);

    const basename = path.basename(rel);
    let stampName = namedBackupFileName(basename, timestamp);
    if (usedNames.has(stampName)) {
      const safeRel = rel.replace(/[\\/]/g, '__');
      stampName = namedBackupFileName(safeRel, timestamp);
    }
    usedNames.add(stampName);

    const namedDest = path.join(namedDir, stampName);
    fs.writeFileSync(namedDest, entry.buffer);
    backupZip.addFile(`backups/${stampName}`, entry.buffer);
    backupFiles.push({
      name: stampName,
      relativePath: rel,
      basename,
      url: `/storage/backups/${backupDirName}/_timestamped/${encodeURIComponent(stampName)}`,
    });
  }

  const backupZipPath = path.join(BACKUPS_DIR, `${backupDirName}.zip`);
  backupZip.writeZip(backupZipPath);

  if (!fs.existsSync(backupZipPath) || !fs.existsSync(backupDir)) {
    const err = new Error('원본 백업 생성에 실패했습니다. 안전을 위해 작업을 중단합니다.');
    err.code = 'BACKUP_FAILED';
    err.status = 500;
    throw err;
  }

  return {
    timestamp,
    backupDirName,
    backupDir,
    backupZipPath,
    zipUrl: `/storage/backups/${path.basename(backupZipPath)}`,
    backupFiles,
    verified: true,
  };
}

/**
 * 수정본 + 원본 백업(.backup) + Git .patch 통합 번들 ZIP
 */
function createUnifiedBundleZip({
  patchResults,
  timestamp,
  exportBase,
  jobId,
  patchFilePath,
  patchFilename,
}) {
  const bundleZip = new AdmZip();
  const usedBackupNames = new Set();

  for (const r of patchResults) {
    const rel = String(r.relativePath || r.basename || 'file').replace(/\\/g, '/');
    const basename = path.basename(rel);
    bundleZip.addFile(`patched/${rel}`, Buffer.from(String(r.modifiedContent ?? ''), 'utf8'));
    bundleZip.addFile(`original/${rel}`, Buffer.from(String(r.originalContent ?? ''), 'utf8'));

    let stampName = namedBackupFileName(basename, timestamp);
    if (usedBackupNames.has(stampName)) {
      stampName = namedBackupFileName(rel.replace(/[\\/]/g, '__'), timestamp);
    }
    usedBackupNames.add(stampName);
    bundleZip.addFile(
      `backups/${stampName}`,
      Buffer.from(String(r.originalContent ?? ''), 'utf8')
    );
  }

  if (patchFilePath && fs.existsSync(patchFilePath)) {
    bundleZip.addLocalFile(patchFilePath, '', patchFilename || path.basename(patchFilePath));
  }

  const bundleName = `${exportBase}_${jobId.slice(0, 8)}_bundle.zip`;
  const bundlePath = path.join(EXPORTS_DIR, bundleName);
  bundleZip.writeZip(bundlePath);
  const uploadBundlePath = path.join(UPLOADS_DIR, bundleName);
  fs.copyFileSync(bundlePath, uploadBundlePath);

  return {
    bundlePath: uploadBundlePath,
    bundleZipUrl: `/storage/uploads/${bundleName}`,
    bundleFilename: bundleName,
  };
}

/**
 * 로컬 업로드 자동 진단/주입 메인 엔트리
 * @param {object} options
 * @param {function} [options.onProgress] SSE/UI 진행률 콜백
 */
async function processLocalAutoInject({
  files = [],
    cmsType = 'UNKNOWN',
    baseUrl = '',
    auditIssues = null,
    auditContext = null,
    originalFilename = '',
    selectionMode = 'smart',
    selectedPaths = null,
    onProgress = null,
  } = {}) {
  if (!files.length) {
    const err = new Error('업로드된 파일이 없습니다.');
    err.code = 'MISSING_FILE';
    err.status = 400;
    throw err;
  }

  let workingFiles = [...files];
  if (
    workingFiles.length === 1 &&
    isZip(workingFiles[0].buffer, workingFiles[0].originalname || workingFiles[0].relativePath)
  ) {
    workingFiles = expandZipToEntries(
      workingFiles[0].buffer,
      workingFiles[0].originalname || originalFilename || 'upload.zip'
    );
  }

  workingFiles = workingFiles.map((f) => ({
    ...f,
    relativePath: (f.relativePath || f.originalname || 'file').replace(/\\/g, '/'),
  }));

  // CMS 자동 감지 (UNKNOWN / 미지정 시) — LLM 없이 경로·시그널만 사용
  const cmsResolved = resolveCmsType(cmsType, workingFiles);
  const effectiveCmsType = toCanonicalCmsType(cmsResolved.cmsType);
  cmsType = effectiveCmsType;

  const scannedFileCount = workingFiles.length;

  // ── Phase 1: Backup First ──
  emitProgress(onProgress, {
    step: 'backup',
    stage: 1,
    stagesTotal: 4,
    progress: 10,
    status: 'running',
    message: `[1/4] 타임스탬프 백업 파일 생성 중... (${scannedFileCount}개)`,
  });

  const timestamp = formatTimestamp();
  const backup = createMultiFileBackup(workingFiles, timestamp);
  const jobId = randomUUID();

  emitProgress(onProgress, {
    step: 'backup',
    stage: 1,
    stagesTotal: 4,
    progress: 20,
    status: 'ok',
    message: `[1/4] 백업 완료 → ${backup.backupDirName}.zip`,
    backupZipUrl: backup.zipUrl,
  });

  // ── Phase 2: Smart scan / classify ──
  emitProgress(onProgress, {
    step: 'scan',
    stage: 2,
    stagesTotal: 4,
    progress: 30,
    status: 'running',
    message: cmsResolved.autoDetected
      ? `[2/4] CMS 자동 감지: ${effectiveCmsType} · 마스터 레이아웃 선별 중...`
      : `[2/4] CMS=${effectiveCmsType} · 마스터 레이아웃 선별 중...`,
    cmsType: effectiveCmsType,
    cmsDetection: cmsResolved.detection,
  });

  const {
    targets,
    skipped: dedupeSkipped,
    mode: resolvedMode,
    summaryMessage: scanSummaryMessage,
    scannedCount: smartScannedCount,
    cmsDetection,
  } = preferSeoTargets(workingFiles, {
    mode: selectionMode === 'manual' ? 'manual' : 'smart',
    selectedPaths,
  });

  for (const t of targets) {
    emitProgress(onProgress, {
      step: 'scan',
      stage: 2,
      stagesTotal: 4,
      progress: 40,
      status: 'ok',
      message: `${path.basename(t.relativePath)} 스캔 완료 - 공통 레이아웃 감지됨`,
      file: t.relativePath,
    });
  }

  const layoutSummary =
    scanSummaryMessage ||
    buildScanSummaryMessage(smartScannedCount || scannedFileCount, targets.length);

  emitProgress(onProgress, {
    step: 'scan',
    stage: 2,
    stagesTotal: 4,
    progress: 45,
    status: 'ok',
    message: layoutSummary,
    detail: `[2/4] ${effectiveCmsType} 마스터 ${targets.length}개 선정 (스캔 ${scannedFileCount} · 스킵 ${dedupeSkipped.length})`,
    targetFileCount: targets.length,
    scanSummaryMessage: layoutSummary,
    cmsType: effectiveCmsType,
    cmsDetection: cmsDetection || cmsResolved.detection,
  });

  if (targets.length === 0) {
    const err = new Error(
      '프론트 화면 출력용 핵심 레이아웃 파일을 자동 감지하지 못했습니다. HTML 마크업(<head>/<html>)이 있는 공통 레이아웃 소스를 선택하거나 폴더에 포함해 주세요.'
    );
    err.code = 'NO_SEO_FILES';
    err.status = 400;
    err.details = {
      scannedFileCount,
      issueCount: 0,
      backupZipUrl: backup.zipUrl,
      backupStatus: 'ok',
      skipped: dedupeSkipped,
    };
    throw err;
  }

  const patchResults = [];
  const allIssues = [];
  const resultZip = new AdmZip();

  const targetPathSet = new Set(targets.map((t) => t.relativePath));
  for (const entry of workingFiles) {
    if (!targetPathSet.has(entry.relativePath)) {
      resultZip.addFile(entry.relativePath, entry.buffer);
    }
  }

  // ── Phase 3: Parallel inject (concurrency + per-file timeout) ──
  emitProgress(onProgress, {
    step: 'inject',
    stage: 3,
    stagesTotal: 4,
    progress: 55,
    status: 'running',
    message: `[3/4] AI (gpt-4o-mini → Claude Haiku) SEO/GEO/Schema 스니펫 주입 중... (${targets.length}파일, 병렬 ${INJECT_CONCURRENCY})`,
  });

  let processedCount = 0;
  const fileReports = await mapPool(targets, INJECT_CONCURRENCY, async (entry, idx) => {
    const label = path.basename(entry.relativePath);
    emitProgress(onProgress, {
      step: 'inject',
      stage: 3,
      stagesTotal: 4,
      progress: 55 + Math.floor((idx / Math.max(targets.length, 1)) * 30),
      status: 'running',
      message: `${label} — 진단·주입 시작 (${idx + 1}/${targets.length})`,
      file: entry.relativePath,
      processedFiles: processedCount,
      totalFiles: targets.length,
    });

    let report;
    try {
      report = await withTimeout(
        processSourceEntry(entry, {
          cmsType,
          baseUrl,
          auditIssues,
          auditContext,
          onProgress,
        }),
        FILE_PROCESS_TIMEOUT_MS,
        `파일 처리(${label})`
      );
    } catch (err) {
      console.warn(
        `[LocalAutoInject] ${entry.relativePath} 타임아웃/오류 (파일 처리 제한 ${FILE_PROCESS_TIMEOUT_MS / 1000}초):`,
        err.message
      );
      emitProgress(onProgress, {
        step: 'inject',
        stage: 3,
        stagesTotal: 4,
        progress: 55 + Math.floor(((idx + 1) / Math.max(targets.length, 1)) * 30),
        status: 'warn',
        message: `${label} — ${FILE_PROCESS_TIMEOUT_MS / 1000}초 타임아웃/오류, 원본 유지 후 다음 파일로 진행 (${err.message})`,
        file: entry.relativePath,
      });
      const { text: decodedText, charset } = decodeHtmlBuffer(entry.buffer);
      report = {
        relativePath: entry.relativePath,
        originalContent: decodedText,
        recoveredContent: decodedText,
        modifiedContent: decodedText,
        changed: false,
        method: 'timeout-skip',
        skipReason: err.code || 'FILE_TIMEOUT',
        appliedChanges: [],
        issues: [],
        issueCount: 0,
        charset,
        modelUsage: null,
        codeRecovery: null,
        aiError: err.message,
        outputBuffer: entry.buffer,
        originalBuffer: entry.buffer,
      };
    }

    processedCount += 1;
    const pct = 55 + Math.floor((processedCount / Math.max(targets.length, 1)) * 35);
    emitProgress(onProgress, {
      step: 'inject',
      stage: 3,
      stagesTotal: 4,
      progress: Math.min(90, pct),
      status: report.changed ? 'ok' : 'info',
      message: report.changed
        ? `${label} 주입 완료 (${report.issueCount}이슈)`
        : `${label} 변경 없음 (${report.skipReason || 'skip'})`,
      file: entry.relativePath,
      processedFiles: processedCount,
      totalFiles: targets.length,
    });

    return report;
  });

  for (const report of fileReports) {
    resultZip.addFile(report.relativePath, report.outputBuffer);
    if (report.changed) {
      patchResults.push(report);
      report.gitDiff = createUnifiedDiffPatch(
        report.relativePath,
        report.originalContent,
        report.modifiedContent
      );
    }
    for (const issue of report.issues || []) {
      if (!allIssues.some((i) => i.code === issue.code)) allIssues.push(issue);
    }
  }

  const baseStats = {
    scannedFileCount,
    targetFileCount: targets.length,
    patchedFileCount: patchResults.length,
    issueCount: allIssues.length,
    failCount: allIssues.filter((i) => i.severity === 'FAIL').length,
    backupZipUrl: backup.zipUrl,
    backupDir: backup.backupDirName,
    backupStatus: backup.verified ? 'ok' : 'unknown',
    backupFiles: backup.backupFiles || [],
    selectionMode: resolvedMode || selectionMode,
    scanSummaryMessage: layoutSummary,
    autoDetectedLayoutCount: targets.length,
    cmsType: effectiveCmsType,
    cmsAutoDetected: Boolean(cmsResolved.autoDetected),
    cmsDetection: cmsDetection || cmsResolved.detection,
  };

  const changedCount = patchResults.length;
  if (changedCount === 0) {
    if (allIssues.length === 0) {
      emitProgress(onProgress, {
        step: 'complete',
        stage: 4,
        stagesTotal: 4,
        progress: 100,
        status: 'ok',
        message: `[4/4] 진단 완료 — 패치할 이슈 없음`,
      });
      return {
        ok: true,
        status: 'COMPLETED_NO_ISSUES',
        code: 'COMPLETED_NO_ISSUES',
        message: '진단된 SEO 이슈가 없습니다. (이미 최적화된 상태로 보입니다.)',
        jobId,
        timestamp,
        mode: targets.length > 1 ? 'multi' : 'single',
        originalFilename: originalFilename || targets[0]?.relativePath || 'upload',
        targetIssues: [],
        detectedIssues: [],
        files: fileReports.map(summarizeReport),
        skipped: dedupeSkipped,
        gitUnifiedDiff: '',
        commitMessage: 'chore(seo): no local auto-inject changes',
        patchedFileDownloadUrl: null,
        patchFileDownloadUrl: null,
        patchedFileUrl: null,
        patchFileUrl: null,
        ...baseStats,
        patchedFileCount: 0,
      };
    }

    const err = new Error(
      `SEO 이슈 ${allIssues.length}건이 감지되었으나 파일 구조에 스니펫을 주입하지 못했습니다. CMS/플랫폼 설정을 확인해 주세요.`
    );
    err.code = 'PATCH_NO_CHANGES';
    err.status = 400;
    err.details = {
      ...baseStats,
      issues: allIssues.map((i) => i.code),
      detectedIssues: allIssues.map((i) => ({
        id: i.id,
        code: i.code,
        severity: i.severity,
        title: i.title,
      })),
      files: fileReports.map(summarizeReport),
      skipped: dedupeSkipped,
    };
    throw err;
  }

  // ── Phase 4: Diff + ZIP ──
  emitProgress(onProgress, {
    step: 'export',
    stage: 4,
    stagesTotal: 4,
    progress: 92,
    status: 'running',
    message: `[4/4] Git Diff 패치 생성 및 ZIP 압축 중...`,
  });

  const gitUnifiedDiff = patchResults.map((r) => r.gitDiff).filter(Boolean).join('\n');
  const issueCodes = allIssues.map((i) => i.code);
  const uniqueCodes = [...new Set(issueCodes)].slice(0, 5);
  const commitMessage = `fix(seo): local auto-inject (${uniqueCodes.join(', ').toLowerCase() || 'seo'})`;

  const exportBase =
    sanitizeBaseName(
      (originalFilename || targets[0].relativePath || 'site').replace(/\.[^./]+$/, '')
    ) || 'site';

  let patchedFileDownloadUrl;
  let patchedFilePath;
  let patchedFilenames = [];
  let mode = 'single';
  let patchedSingleFileUrl = null;

  // 항상 수정본 ZIP 생성 (다운로드 버튼용) — ZIP 내부는 원본 상대경로 유지
  const resultZipPath = path.join(EXPORTS_DIR, `${jobId}_${exportBase}_patched.zip`);
  resultZip.writeZip(resultZipPath);
  const uploadZipName = `${exportBase}_patched.zip`;
  const uploadZipPath = path.join(UPLOADS_DIR, uploadZipName);
  fs.copyFileSync(resultZipPath, uploadZipPath);
  patchedFileDownloadUrl = `/storage/uploads/${uploadZipName}`;
  patchedFilenames = patchResults.map((r) => path.basename(r.relativePath));

  if (targets.length === 1 && workingFiles.length === 1 && !workingFiles[0].fromZip) {
    const report = patchResults[0] || fileReports[0];
    // 원본 파일명 그대로 저장 (head.php) — FS Access / 개별 다운로드용
    const originalBase = path.basename(report.relativePath);
    const jobUploadDir = path.join(UPLOADS_DIR, `job_${jobId.slice(0, 8)}`);
    fs.mkdirSync(jobUploadDir, { recursive: true });
    patchedFilePath = path.join(jobUploadDir, originalBase);
    fs.writeFileSync(patchedFilePath, report.outputBuffer);
    patchedSingleFileUrl = `/storage/uploads/job_${jobId.slice(0, 8)}/${encodeURIComponent(originalBase)}`;
    patchedFilenames = [originalBase];
    mode = 'single';
  } else {
    patchedFilePath = uploadZipPath;
    mode = 'multi';
  }

  // 브라우저 File System Access API용: 변경된 파일 원본명 + 내용
  const localWriteFiles = patchResults.map((r) => ({
    relativePath: r.relativePath,
    basename: path.basename(r.relativePath),
    content: r.modifiedContent,
    originalContent: r.originalContent,
    charset: r.charset || 'utf-8',
  }));

  const patchFilename = `${exportBase}_${jobId.slice(0, 8)}.patch`;
  const patchFilePath = path.join(PATCHES_DIR, patchFilename);
  fs.writeFileSync(patchFilePath, gitUnifiedDiff, 'utf8');
  const patchFileDownloadUrl = `/storage/patches/${patchFilename}`;

  const bundle = createUnifiedBundleZip({
    patchResults,
    timestamp,
    exportBase,
    jobId,
    patchFilePath,
    patchFilename,
  });

  emitProgress(onProgress, {
    step: 'complete',
    stage: 4,
    stagesTotal: 4,
    progress: 100,
    status: 'ok',
    message: `[4/4] Git Diff 패치 생성 및 ZIP 압축 완료!`,
  });

  return {
    ok: true,
    status: 'SUCCESS',
    jobId,
    patchId: jobId,
    timestamp,
    mode,
    originalFilename:
      mode === 'single'
        ? path.basename(targets[0]?.relativePath || originalFilename || 'file')
        : originalFilename || targets[0]?.relativePath || 'upload',
    patchedFilenames,
    localWriteFiles,
    naming: {
      patchedKeepsOriginalName: true,
      backupSuffix: '.backup',
      backupExample: `${path.basename(targets[0]?.relativePath || 'head.php')}.${timestamp}.backup`,
    },
    targetIssues: allIssues.map((i) => i.id || i.code),
    detectedIssues: allIssues.map((i) => ({
      id: i.id,
      code: i.code,
      severity: i.severity,
      title: i.title,
    })),
    files: fileReports.map(summarizeReport),
    skipped: dedupeSkipped,
    gitUnifiedDiff,
    commitMessage,
    patchedFileDownloadUrl,
    patchedZipUrl: patchedFileDownloadUrl,
    patchedSingleFileUrl,
    patchFileDownloadUrl,
    patchedFileUrl: patchedFileDownloadUrl,
    patchFileUrl: patchFileDownloadUrl,
    bundleZipUrl: bundle.bundleZipUrl,
    bundleFilename: bundle.bundleFilename,
    patchedFilePath,
    patchFilePath,
    autoDiagnosed: true,
    ...baseStats,
    patchedFileCount: changedCount,
  };
}

function summarizeReport(r) {
  return {
    relativePath: r.relativePath,
    changed: r.changed,
    method: r.method,
    skipReason: r.skipReason || null,
    appliedChanges: r.appliedChanges || [],
    issueCount: r.issueCount || 0,
    issues: (r.issues || []).map((i) => i.code),
    charset: r.charset,
    modelUsage: r.modelUsage,
    codeRecovery: r.codeRecovery,
    aiError: r.aiError || null,
  };
}

module.exports = {
  processLocalAutoInject,
  buildSyntheticIssuesFromAnalysis,
  buildAuditContextFromAnalysis,
  mergeIssues,
  processSourceEntry,
  preferSeoTargets,
  expandZipToEntries,
  isSkippedPath,
  looksLikeMarkup,
  MAX_SMART_TARGETS,
  FILE_PROCESS_TIMEOUT_MS,
  detectCmsFromTree,
  resolveCmsType,
};
