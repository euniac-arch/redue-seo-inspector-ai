/**
 * 파일 Patch 생성 엔진
 * 업로드된 소스 파일에 SEO 스니펫 주입 + Git Unified Diff 생성
 * 단일 파일 / 다중 파일(프로젝트 폴더) 모두 지원
 */

const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');
const Diff = require('diff');
const AdmZip = require('adm-zip');
const { buildPayloadData, generateCmsCode, normalizeCmsType } = require('./cmsCodeGenerator');
const {
  containsSmarty,
  containsPhpTags,
  isInjectableSnippet,
  detectSnippetDialect,
  assertPlatformCompatibility,
  sanitizeSnippetForPlatform,
  ensurePhpLine1Preserved,
  isGnuboardBootstrapFile,
  normalizeCmsKey,
} = require('./platformGuard');
const {
  buildUnifiedSchemaGraph,
  buildUnifiedSchemaScriptTag,
  metaSpecFromAudit,
  buildPhpUniversalHeadEcho,
  buildDynamicValidatedSchemaInjectorPhp,
  stripReduePhpSeoInjections,
} = require('./seoHeadRewriter');

const { getStorageDir, ensureDir } = require('../utils/paths');
const UPLOADS_DIR = path.join(getStorageDir(), 'uploads');
const PATCHES_DIR = path.join(getStorageDir(), 'patches');

const SEO_RELATED_NAMES = new Set([
  'head.php',
  'head.sub.php',
  'tail.php',
  'tail.sub.php',
  'layout.tsx',
  'layout.jsx',
  'layout.html',
  'layout.php',
  'index.html',
  'index.php',
  'functions.php',
  'header.php',
  'footer.php',
  'theme.head.html',
  '_app.tsx',
  '_document.tsx',
  'app.html',
  'base.html',
  'meta.php',
  'seo.php',
  'wp-config.php',
]);

/** Prefer head.sub.php over head.php as the single schema/meta injection point */
const HEAD_PRIMARY_BASENAMES = ['head.sub.php', 'head.php'];
/** Skip these when a head primary exists — they share the same page render */
const LAYOUT_TAIL_BASENAMES = ['tail.php', 'tail.sub.php', 'footer.php'];
/** Extra files that would also emit schema via bootstrap hooks when head is present */
const LAYOUT_BOOTSTRAP_BASENAMES = ['index.php', 'index.html', 'index.htm', 'header.php'];

function seoFileBasename(filepath) {
  return path.basename(String(filepath || '')).toLowerCase();
}

function isHeadPrimaryFile(filepath) {
  return HEAD_PRIMARY_BASENAMES.includes(seoFileBasename(filepath));
}

function isLayoutTailFile(filepath) {
  return LAYOUT_TAIL_BASENAMES.includes(seoFileBasename(filepath));
}

function fileEntryPath(file) {
  if (!file) return '';
  if (typeof file === 'string') return file;
  return file.relativePath || file.name || '';
}

const ALLOWED_EXTENSIONS = ['.php', '.html', '.htm', '.tpl', '.tsx', '.jsx', '.js', '.ts'];

function ensureStorageDirs() {
  for (const dir of [UPLOADS_DIR, PATCHES_DIR]) {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }
}

function detectFileType(filename) {
  const ext = path.extname(filename).toLowerCase();
  if (['.php'].includes(ext)) return 'php';
  if (['.html', '.htm'].includes(ext)) return 'html';
  if (['.tsx', '.jsx'].includes(ext)) return 'tsx';
  if (['.js', '.ts'].includes(ext)) return 'js';
  if (filename.toLowerCase().endsWith('.blade.php')) return 'blade';
  return 'text';
}

function isAllowedSourceFile(filename) {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.blade.php')) return true;
  const ext = path.extname(lower);
  return ALLOWED_EXTENSIONS.includes(ext);
}

function isSeoRelatedFilename(filename) {
  const base = path.basename(filename).toLowerCase();
  if (SEO_RELATED_NAMES.has(base)) return true;

  const stem = base.replace(/\.[^.]+$/i, '');
  if (/^(head|header|layout|meta|seo|functions|footer|tail|index|base|app|document)/i.test(stem)) {
    return true;
  }

  return false;
}

function isSeoRelatedFile(filepath) {
  return isAllowedSourceFile(filepath) && isSeoRelatedFilename(filepath);
}

/**
 * Pick a single primary head file: head.sub.php > head.php, then shallower path.
 */
function findPrimaryHeadFile(files = []) {
  const heads = (files || []).filter((f) => isHeadPrimaryFile(fileEntryPath(f)));
  if (!heads.length) return null;

  heads.sort((a, b) => {
    const aPath = fileEntryPath(a);
    const bPath = fileEntryPath(b);
    const aBase = seoFileBasename(aPath);
    const bBase = seoFileBasename(bPath);
    const aRank = aBase === 'head.sub.php' ? 0 : 1;
    const bRank = bBase === 'head.sub.php' ? 0 : 1;
    if (aRank !== bRank) return aRank - bRank;
    const aDepth = Number.isFinite(a.depth) ? a.depth : aPath.split(/[/\\]/).length;
    const bDepth = Number.isFinite(b.depth) ? b.depth : bPath.split(/[/\\]/).length;
    if (aDepth !== bDepth) return aDepth - bDepth;
    return aPath.localeCompare(bPath);
  });

  return heads[0];
}

/**
 * File-level dedupe for Gnuboard/PHP layouts:
 * - One primary head (head.sub.php || head.php)
 * - When head exists → skip tails/footers (+ bootstrap index/header) to avoid double JSON-LD
 */
function selectUniqueSchemaPatchTargets(files = []) {
  const list = Array.isArray(files) ? [...files] : [];
  const primaryHead = findPrimaryHeadFile(list);
  const skipped = [];

  if (!primaryHead) {
    return { targets: list, skipped, primaryHead: null };
  }

  const primaryPath = fileEntryPath(primaryHead).replace(/\\/g, '/');
  const primaryBase = seoFileBasename(primaryPath);
  const targets = [];

  for (const file of list) {
    const rel = fileEntryPath(file).replace(/\\/g, '/');
    const base = seoFileBasename(rel);

    if (rel === primaryPath) {
      targets.push(file);
      continue;
    }

    if (isHeadPrimaryFile(rel)) {
      skipped.push({
        file: rel,
        reason: 'alternate_head_skipped',
        message: `${base}: ${primaryBase}가 Primary Target으로 선정되어 스키마 중복 주입을 건너뜁니다 (Skipped)`,
      });
      continue;
    }

    if (isLayoutTailFile(rel)) {
      skipped.push({
        file: rel,
        reason: 'head_primary_layout_skip',
        message: `${base}: ${primaryBase}에 이미 스키마 주입이 완료되어 중복 주입을 건너뜁니다 (Skipped)`,
      });
      continue;
    }

    if (LAYOUT_BOOTSTRAP_BASENAMES.includes(base)) {
      skipped.push({
        file: rel,
        reason: 'head_primary_exclusive',
        message: `${base}: ${primaryBase}가 Primary Target으로 선정되어 스키마 중복 주입을 건너뜁니다 (Skipped)`,
      });
      continue;
    }

    targets.push(file);
  }

  targets.sort((a, b) => {
    const aIs = fileEntryPath(a).replace(/\\/g, '/') === primaryPath ? 0 : 1;
    const bIs = fileEntryPath(b).replace(/\\/g, '/') === primaryPath ? 0 : 1;
    return aIs - bIs;
  });

  return { targets, skipped, primaryHead };
}

function stripPhpTags(snippet) {
  return snippet
    .replace(/^<\?php\s*/i, '')
    .replace(/\?>\s*$/i, '')
    .trim();
}

function injectSeoToHtmlFile(fileContent, seoSnippet) {
  // Cafe24 HTML/Smarty: PHP 태그 삽입 금지
  if (containsPhpTags(seoSnippet)) {
    return fileContent;
  }

  // 이전 Auto-Fix 블록 제거 후 </head> 직전에 단일 블록 배치 (중복 방지)
  let base = stripReduePhpSeoInjections(fileContent);
  base = base.replace(
    /<!--\s*REDUE AI SEO & GEO: Unified Schema[\s\S]*?<script[^>]*id=["']redue-schema-jsonld["'][^>]*>[\s\S]*?<\/script>\s*/gi,
    ''
  );
  // 기존 redue schema script 제거 (재주입 overwrite)
  base = base.replace(
    /<script[^>]*id=["']redue-schema-jsonld["'][^>]*>[\s\S]*?<\/script>\s*/gi,
    ''
  );

  const markerStart = '<!-- REDUE SEO Inspector AI Auto-Fix Start -->';
  const markerEnd = '<!-- REDUE SEO Inspector AI Auto-Fix End -->';
  const block = `\n${markerStart}\n${seoSnippet}\n${markerEnd}\n`;

  if (/<\/head>/i.test(base)) {
    return base.replace(/<\/head>/i, `${block}</head>`);
  }

  if (/<head[^>]*>/i.test(base) && !/<\/head>/i.test(base)) {
    return base.replace(/(<head[^>]*>)/i, `$1${block}`);
  }

  return `${base}\n${block}`;
}

function wrapHtmlSeoBlock(seoSnippet) {
  const markerStart = '<!-- REDUE SEO Inspector AI Auto-Fix Start -->';
  const markerEnd = '<!-- REDUE SEO Inspector AI Auto-Fix End -->';
  return `\n${markerStart}\n${seoSnippet}\n${markerEnd}\n`;
}

function resolveAuditUrlAndName(auditContext = {}) {
  const payload = buildPayloadData(auditContext);
  let url = payload.targetUrl || auditContext.targetUrl || 'https://example.com';
  let name = payload.siteName || payload.title || '';
  try {
    const parsed = new URL(url.includes('://') ? url : `https://${url}`);
    url = parsed.origin;
    if (!name) name = parsed.hostname.replace(/^www\./i, '');
  } catch {
    if (!name) name = String(url).replace(/^https?:\/\//i, '').split('/')[0] || 'Site';
  }
  return { url, name: name || 'Site', title: payload.title || name || 'Site' };
}

/** 도메인 기반 통합 @graph JSON-LD 1개 (HTML) */
function buildFallbackHtmlSchemaSnippet(auditContext = {}) {
  const meta = metaSpecFromAudit(auditContext);
  const schema = buildUnifiedSchemaGraph({
    origin: meta.origin,
    name: meta.name,
    description: meta.description,
    logoPath: meta.logo,
  });
  return `<!-- REDUE AI SEO & GEO: Unified Schema (@graph) -->
${buildUnifiedSchemaScriptTag(schema)}`;
}

/** Gnuboard/PHP 안전: 런타임 도메인 감지 Schema.org + Rich Results JSON-LD */
function buildFallbackPhpEchoSchemaSnippet(auditContext = {}) {
  // Prefer dedicated html_head hook with dynamic $_SERVER host (any domain).
  // Meta upsert block remains available for </head> injection paths.
  void auditContext;
  return buildDynamicValidatedSchemaInjectorPhp();
}

/** Meta + dynamic schema (for </head> echo insertion inside head.sub.php etc.) */
function buildFallbackPhpMetaAndSchemaSnippet(auditContext = {}) {
  const meta = metaSpecFromAudit(auditContext);
  return buildPhpUniversalHeadEcho({ metaSpec: meta });
}

function buildFallbackInjectSnippet(auditContext = {}, profile = {}) {
  const forPhp =
    profile.effectiveCms === 'gnuboard' ||
    profile.fileKind === 'gnuboard' ||
    profile.fileKind === 'php' ||
    /\.php$/i.test(profile.filename || '');
  if (forPhp) return buildFallbackPhpEchoSchemaSnippet(auditContext);

  // Next.js/TSX: HTML 폴백 스니펫을 반환하지 않음 — injectSeoToTsxFile이 auditContext로 수술 주입
  if (
    profile.effectiveCms === 'nextjs' ||
    profile.fileKind === 'nextjs' ||
    /\.(tsx|jsx)$/i.test(profile.filename || '')
  ) {
    return `/* REDUE_NEXT_SEO_INJECT: preserve layout, merge metadata + Script id="redue-schema-jsonld" */`;
  }

  return buildFallbackHtmlSchemaSnippet(auditContext);
}

/** HTML SEO 블록을 PHP echo 문으로 감싸 파싱 에러 없이 출력 */
function wrapHtmlAsPhpEcho(htmlSnippet) {
  const lines = String(htmlSnippet || '')
    .replace(/\r\n/g, '\n')
    .trim()
    .split('\n');
  const echoes = lines
    .map((line) => {
      const escaped = line.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
      return `    echo '${escaped}' . "\\n";`;
    })
    .join('\n');
  return `<?php
/* Auto-injected by REDUE AI SEO & GEO */
if (!defined('REDUE_SCHEMA_INJECTED')) {
    define('REDUE_SCHEMA_INJECTED', true);
${echoes}
}
?>`;
}

/**
 * Gnuboard: html_head 훅으로 head 출력에 SEO 코드 합류 (index.php 등 bootstrap 안전)
 * head.sub.php include 이전에 등록해야 한다.
 */
function injectGnuboardHtmlHeadHook(fileContent, seoSnippet) {
  const inner = stripPhpTags(seoSnippet);
  if (!inner.trim()) return fileContent;

  // Snippet already registers add_replace('html_head') — insert as-is (no double-wrap)
  const alreadyHooked = /add_replace\s*\(\s*['"]html_head['"]/.test(inner);
  const hook = alreadyHooked
    ? `\n${inner.trim()}\n`
    : `
// REDUE SEO Inspector AI Auto-Fix — Gnuboard html_head hook
if (function_exists('add_replace')) {
    add_replace('html_head', function ($head_content) {
        if (defined('REDUE_SEO_HEAD_INJECTED')) {
            return $head_content;
        }
        define('REDUE_SEO_HEAD_INJECTED', true);
        ob_start();
${inner.split('\n').map((line) => (line ? `        ${line}` : '')).join('\n')}
        $head_content .= ob_get_clean();
        return $head_content;
    });
}
`;

  // _common.php 직후 (head 출력 전)
  if (/include_once\s*\(\s*['"]\.\/_common\.php['"]\s*\)\s*;/i.test(fileContent)) {
    return fileContent.replace(
      /(include_once\s*\(\s*['"]\.\/_common\.php['"]\s*\)\s*;)/i,
      `$1\n${hook}`
    );
  }

  // head.sub.php include 직전
  if (/include_once\s*\(\s*G5_PATH\s*\.\s*['"]\/head(?:\.sub)?\.php['"]\s*\)\s*;/i.test(fileContent)) {
    return fileContent.replace(
      /(include_once\s*\(\s*G5_PATH\s*\.\s*['"]\/head(?:\.sub)?\.php['"]\s*\)\s*;)/i,
      `${hook}\n$1`
    );
  }

  return null;
}

function injectSeoToPhpFile(fileContent, seoSnippet, filename = 'file.php', cmsType = 'UNKNOWN') {
  // CRITICAL: Cafe24 Smarty → PHP 주입 절대 금지 (백지 화면)
  if (containsSmarty(seoSnippet)) {
    return fileContent;
  }

  // 재주입 시 기존 REDUE 블록/스키마 중복 제거 후 덮어쓰기
  fileContent = stripReduePhpSeoInjections(fileContent);

  const cms = normalizeCmsKey(cmsType);
  const dialect = detectSnippetDialect(seoSnippet);

  // head.php 등 </head>가 있는 그누보드 테마 파일: PHP 블록을 </head> 직전에 삽입
  if (/<\/head>/i.test(fileContent) && (dialect === 'php' || /<\?php/i.test(seoSnippet))) {
    // add_replace hooks belong in bootstrap files — convert to runtime echo for </head>
    let snippetForHead = seoSnippet.trim();
    if (/add_replace\s*\(\s*['"]html_head['"]/.test(snippetForHead)) {
      snippetForHead = buildFallbackPhpMetaAndSchemaSnippet({});
    }
    const block = wrapHtmlSeoBlock(snippetForHead);
    return ensurePhpLine1Preserved(
      fileContent,
      fileContent.replace(/<\/head>/i, `${block}</head>`),
      filename
    );
  }

  if (/<\/head>/i.test(fileContent) && dialect === 'html' && !containsSmarty(seoSnippet)) {
    return ensurePhpLine1Preserved(
      fileContent,
      injectSeoToHtmlFile(fileContent, seoSnippet),
      filename
    );
  }

  // Gnuboard index.php 등: html_head 훅 사용 (Smarty/HTML raw 삽입 금지)
  if (
    (cms === 'gnuboard' || isGnuboardBootstrapFile(filename, fileContent)) &&
    (dialect === 'php' || /<\?php/i.test(seoSnippet))
  ) {
    const hooked = injectGnuboardHtmlHeadHook(fileContent, seoSnippet);
    if (hooked) {
      return ensurePhpLine1Preserved(fileContent, hooked, filename);
    }
  }

  // HTML-only 스니펫(비 Smarty): </head> / ?> 뒤 / PHP echo 폴백
  const htmlOnly =
    (dialect === 'html' || (/<(?:meta|link|script|title)\b/i.test(seoSnippet) && !/<\?php/i.test(seoSnippet))) &&
    !containsSmarty(seoSnippet);

  if (htmlOnly) {
    const block = wrapHtmlSeoBlock(seoSnippet);
    const base = String(filename || '').replace(/\\/g, '/').toLowerCase();
    const isHeadInclude =
      /head\.sub\.php$|head\.php$|tail\.php$|tail\.sub\.php$|header\.php$|footer\.php$/i.test(base);

    // 1) </head> 직전 HTML 삽입
    if (/<\/head>/i.test(fileContent)) {
      return ensurePhpLine1Preserved(
        fileContent,
        fileContent.replace(/<\/head>/i, `${block}</head>`),
        filename
      );
    }

    // 2) ?> 이후 HTML 구간
    if (/\?>/.test(fileContent) && !isGnuboardBootstrapFile(filename, fileContent)) {
      return ensurePhpLine1Preserved(
        fileContent,
        fileContent.replace(/\?>/, `?>${block}`),
        filename
      );
    }

    // 3) head.sub.php / head.php / index.php 등: PHP echo 안전 감싸기
    if (
      isHeadInclude ||
      cms === 'gnuboard' ||
      isGnuboardBootstrapFile(filename, fileContent) ||
      /\.php$/i.test(filename)
    ) {
      const echoPhp = wrapHtmlAsPhpEcho(seoSnippet);
      const phpBody = stripPhpTags(echoPhp);

      if (isGnuboardBootstrapFile(filename, fileContent)) {
        const hooked = injectGnuboardHtmlHeadHook(fileContent, echoPhp);
        if (hooked) {
          return ensurePhpLine1Preserved(fileContent, hooked, filename);
        }
      }

      if (fileContent.startsWith('<?php')) {
        return ensurePhpLine1Preserved(
          fileContent,
          fileContent.replace(/^<\?php/, `<?php\n${phpBody}\n`),
          filename
        );
      }

      // PHP 오프닝이 없는 변형: 파일 상단에 echo 블록 추가하되, 원본이 <?php 로 시작하면 유지
      if (/<\?php/i.test(fileContent)) {
        return ensurePhpLine1Preserved(
          fileContent,
          fileContent.replace(/<\?php/, `<?php\n${phpBody}\n`),
          filename
        );
      }
    }

    return fileContent;
  }

  // 순수 PHP 스니펫: 파일 선두 <?php 직후가 아니라, 기존 include 이후 안전한 지점에 삽입
  // (Line 1 `<?php` 앞에 아무것도 붙이지 않음)
  if (/<\?php/i.test(seoSnippet) || dialect === 'php') {
    const phpBlock = `// REDUE SEO Inspector AI Auto-Fix\n${stripPhpTags(seoSnippet)}`;

    if (/include_once\s*\(\s*['"]\.\/_common\.php['"]\s*\)\s*;/i.test(fileContent)) {
      return ensurePhpLine1Preserved(
        fileContent,
        fileContent.replace(
          /(include_once\s*\(\s*['"]\.\/_common\.php['"]\s*\)\s*;)/i,
          `$1\n${phpBlock}\n`
        ),
        filename
      );
    }

    // head.php 등: 첫 <?php 다음 줄에 삽입하되, 파일은 여전히 <?php 로 시작
    if (fileContent.startsWith('<?php')) {
      return ensurePhpLine1Preserved(
        fileContent,
        fileContent.replace(/^<\?php/, `<?php\n${phpBlock}\n`),
        filename
      );
    }
  }

  // 안전하지 않으면 원본 유지
  return fileContent;
}

function escapeJsxAttr(str) {
  return String(str || '')
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'")
    .replace(/\n/g, ' ');
}

/**
 * AI 복원기가 설명문·마크다운 펜스를 파일에 써 넣은 오염 소스를 정제한다.
 * 가장 긴 유효 TSX 펜스(RootLayout/export default 포함)를 우선 복구한다.
 */
function sanitizePossiblyContaminatedSource(raw) {
  const src = String(raw || '');
  if (!src.trim()) return src;

  const contaminated =
    /복원이 필요|원본 그대로 반환|파일 내용을 검토|문법이 올바릅니다|손상되거나 깨진 부분이 없습니다|이것은 TypeScript\/Next\.js/i.test(
      src
    ) ||
    (/```(?:tsx|typescript|jsx|javascript)?/i.test(src) && /export\s+default/.test(src));

  if (!contaminated) {
    // 마스터 더미 + 실제 코드가 섞인 경우: 실제 RootLayout 펜스/블록 우선
    if (
      /REDUE SEO\/GEO\/Schema Universal Master/i.test(src) &&
      /export\s+(?:async\s+)?(?:default\s+)?(?:async\s+)?function\s+RootLayout/.test(src)
    ) {
      // fall through to extract best component block below
    } else {
      return src;
    }
  }

  const fences = [...src.matchAll(/```(?:tsx|typescript|jsx|javascript)?\s*([\s\S]*?)```/gi)].map((m) =>
    String(m[1] || '').trim()
  );
  const scored = fences
    .filter((code) => /export\s+default/.test(code) || /function\s+RootLayout/.test(code))
    .sort((a, b) => {
      const score = (c) =>
        (c.length || 0) +
        (/RootLayout/.test(c) ? 5000 : 0) +
        (/generateMetadata/.test(c) ? 1000 : 0) +
        (/getServerSession|next-intl|Providers/.test(c) ? 2000 : 0);
      return score(b) - score(a);
    });

  if (scored[0] && scored[0].length > 80) {
    return scored[0];
  }

  // 펜스가 없으면 import~마지막 export default 함수 블록만 추출 시도
  const importIdx = src.search(/^import\s+/m);
  if (importIdx >= 0) {
    const fromImport = src.slice(importIdx);
    const proseIdx = fromImport.search(
      /\n(?:이것은 |파일 내용을 검토|따라서 복원이 필요|복원이 필요 없)/
    );
    const sliced = proseIdx > 0 ? fromImport.slice(0, proseIdx).trim() : fromImport.trim();
    if (/export\s+default/.test(sliced) && sliced.length > 80) {
      return sliced.replace(/```[\s\S]*$/, '').trim();
    }
  }

  return src;
}

/**
 * 패치 결과가 원본의 Import / 주 컴포넌트 / UI 골격을 잃었는지 검증한다.
 * 파괴가 감지되면 호출자가 원본으로 롤백해야 한다.
 */
function assertSourcePreserved(original, modified, filename = '') {
  const orig = sanitizePossiblyContaminatedSource(original);
  const mod = String(modified || '');
  const reasons = [];

  if (!mod.trim()) {
    return { ok: false, reasons: ['empty_output'], filename };
  }

  // 주입으로 길이가 늘 수는 있어도, 원본의 ~55% 미만이면 삭제된 것으로 간주
  if (orig.length > 80 && mod.length < orig.length * 0.55) {
    reasons.push('output_too_short');
  }

  // AI 설명문이 결과에 남아 있으면 실패
  if (/복원이 필요|원본 그대로 반환|파일 내용을 검토한 결과/i.test(mod)) {
    reasons.push('ai_prose_leak');
  }
  if (/```/.test(mod) && /export\s+default/.test(mod)) {
    reasons.push('markdown_fence_leak');
  }

  const defFn = orig.match(/export\s+default\s+(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/);
  if (defFn?.[1]) {
    const name = defFn[1];
    const kept =
      new RegExp(`(?:export\\s+default\\s+(?:async\\s+)?function\\s+${name}\\b)|(?:function\\s+${name}\\b)`).test(
        mod
      );
    if (!kept) reasons.push(`missing_component:${name}`);
  }

  if (/\bRootLayout\b/.test(orig) && !/\bRootLayout\b/.test(mod)) {
    reasons.push('missing_RootLayout');
  }

  if (/\{children\}/.test(orig) && !/\{?\s*children\s*\}?/.test(mod)) {
    reasons.push('missing_children_prop');
  }

  const importPaths = [...orig.matchAll(/from\s+['"]([^'"]+)['"]/g)].map((m) => m[1]);
  const criticalImports = importPaths.filter(
    (p) => p && p !== 'next' && p !== 'next/script' && !String(p).startsWith('next/')
  );
  const lost = criticalImports.filter((p) => !mod.includes(p));
  if (criticalImports.length > 0 && lost.length >= Math.max(1, Math.ceil(criticalImports.length * 0.34))) {
    reasons.push(`lost_imports:${lost.slice(0, 5).join(',')}`);
  }

  for (const tag of ['html', 'body', 'header', 'main', 'footer', 'nav', 'Providers', 'ThemeProvider']) {
    const re =
      tag[0] === tag[0].toUpperCase() ? new RegExp(`<${tag}\\b`) : new RegExp(`<${tag}\\b`, 'i');
    if (re.test(orig) && !re.test(mod)) {
      reasons.push(`missing_ui:${tag}`);
    }
  }

  if (/export\s+default\b/.test(orig) && !/export\s+default\b/.test(mod)) {
    reasons.push('missing_export_default');
  }

  return { ok: reasons.length === 0, reasons, filename };
}

/** metadata 객체 블록의 [start, endExclusive) 범위를 중괄호 균형으로 찾는다. */
function findExportMetadataRange(src) {
  const re = /export\s+const\s+metadata\s*(?::\s*Metadata)?\s*=\s*/;
  const m = String(src || '').match(re);
  if (!m || m.index == null) return null;
  const assignEnd = m.index + m[0].length;
  const braceStart = String(src).indexOf('{', assignEnd - 1);
  if (braceStart < 0) return null;

  let depth = 0;
  let inStr = null;
  let escaped = false;
  for (let i = braceStart; i < src.length; i += 1) {
    const ch = src[i];
    if (inStr) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === inStr) {
        inStr = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      inStr = ch;
      continue;
    }
    if (ch === '{') depth += 1;
    if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        let end = i + 1;
        if (src[end] === ';') end += 1;
        return { start: m.index, braceStart, end };
      }
    }
  }
  return null;
}

/**
 * 기존 metadata 객체를 통째로 교체하지 않고, 누락된 SEO 키만 병합한다.
 */
function mergeMetadataObject(content, { title, description, url }) {
  const range = findExportMetadataRange(content);
  if (!range) return { content, changed: false };

  const rawBlock = content.slice(range.braceStart, range.end);
  const hadTrailingSemi = /;\s*$/.test(rawBlock);
  const objText = rawBlock.replace(/;?\s*$/, '');
  const hasOg = /openGraph\s*:/.test(objText);
  const hasTwitter = /twitter\s*:/.test(objText);
  const hasCanonical = /alternates\s*:|canonical\s*:/.test(objText);
  const hasDescription = /(?:^|[,{\s])description\s*:/.test(objText);

  if (hasOg && hasTwitter && hasCanonical && hasDescription) {
    return { content, changed: false };
  }

  const insertions = [];
  if (!hasDescription) {
    insertions.push(`  description: '${escapeJsxAttr(description)}',`);
  }
  if (!hasCanonical) {
    insertions.push(`  alternates: { canonical: '${escapeJsxAttr(url || '/')}' },`);
  }
  if (!hasOg) {
    insertions.push(`  openGraph: {
    type: 'website',
    title: '${escapeJsxAttr(title)}',
    description: '${escapeJsxAttr(description)}',
    url: '${escapeJsxAttr(url || '/')}',
    siteName: '${escapeJsxAttr(title)}',
  },`);
  }
  if (!hasTwitter) {
    insertions.push(`  twitter: {
    card: 'summary_large_image',
    title: '${escapeJsxAttr(title)}',
    description: '${escapeJsxAttr(description)}',
  },`);
  }

  if (insertions.length === 0) return { content, changed: false };

  const mergedObj = objText.replace(/\}\s*$/, `${insertions.join('\n')}\n}`);
  const rebuilt =
    content.slice(0, range.braceStart) +
    mergedObj +
    (hadTrailingSemi ? ';' : '') +
    content.slice(range.end);

  return { content: rebuilt, changed: true };
}

/**
 * generateMetadata() 의 return { ... } 객체에 canonical/OG/twitter를 Extend/Merge.
 */
function mergeGenerateMetadataReturn(content, { title, description, url }) {
  if (!/function\s+generateMetadata\b/.test(content)) {
    return { content, changed: false };
  }

  // return { ... } 중 generateMetadata 함수 안의 첫 번째 object return
  const fnMatch = content.match(
    /export\s+async\s+function\s+generateMetadata[\s\S]*?\{([\s\S]*?)\n\}/
  );
  // 위 정규는 nested braces에 취약 → 직접 스캔
  const startRe = /export\s+async\s+function\s+generateMetadata\b/;
  const sm = content.match(startRe);
  if (!sm || sm.index == null) return { content, changed: false };

  const fnStart = sm.index;
  const braceOpen = content.indexOf('{', fnStart);
  if (braceOpen < 0) return { content, changed: false };

  let depth = 0;
  let fnEnd = -1;
  let inStr = null;
  let escaped = false;
  for (let i = braceOpen; i < content.length; i += 1) {
    const ch = content[i];
    if (inStr) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === inStr) inStr = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      inStr = ch;
      continue;
    }
    if (ch === '{') depth += 1;
    if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        fnEnd = i;
        break;
      }
    }
  }
  if (fnEnd < 0) return { content, changed: false };

  const fnBody = content.slice(braceOpen, fnEnd + 1);
  if (/openGraph\s*:/.test(fnBody) && /twitter\s*:/.test(fnBody) && /alternates\s*:|canonical\s*:/.test(fnBody)) {
    return { content, changed: false };
  }

  const returnObjMatch = fnBody.match(/return\s*(\{)/);
  if (!returnObjMatch || returnObjMatch.index == null) return { content, changed: false };

  const absReturnBrace = braceOpen + returnObjMatch.index + returnObjMatch[0].lastIndexOf('{');
  let rDepth = 0;
  let rEnd = -1;
  inStr = null;
  escaped = false;
  for (let i = absReturnBrace; i <= fnEnd; i += 1) {
    const ch = content[i];
    if (inStr) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === inStr) inStr = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      inStr = ch;
      continue;
    }
    if (ch === '{') rDepth += 1;
    if (ch === '}') {
      rDepth -= 1;
      if (rDepth === 0) {
        rEnd = i;
        break;
      }
    }
  }
  if (rEnd < 0) return { content, changed: false };

  const objText = content.slice(absReturnBrace, rEnd + 1);
  const insertions = [];
  if (!/alternates\s*:|canonical\s*:/.test(objText)) {
    insertions.push(`\t\talternates: { canonical: '${escapeJsxAttr(url || '/')}' },`);
  }
  if (!/openGraph\s*:/.test(objText)) {
    insertions.push(`\t\topenGraph: {
\t\t\ttype: 'website',
\t\t\ttitle: '${escapeJsxAttr(title)}',
\t\t\tdescription: '${escapeJsxAttr(description)}',
\t\t\turl: '${escapeJsxAttr(url || '/')}',
\t\t\tsiteName: '${escapeJsxAttr(title)}',
\t\t},`);
  }
  if (!/twitter\s*:/.test(objText)) {
    insertions.push(`\t\ttwitter: {
\t\t\tcard: 'summary_large_image',
\t\t\ttitle: '${escapeJsxAttr(title)}',
\t\t\tdescription: '${escapeJsxAttr(description)}',
\t\t},`);
  }
  if (insertions.length === 0) return { content, changed: false };

  const mergedObj = objText.replace(/\}\s*$/, `${insertions.join('\n')}\n\t}`);
  const rebuilt = content.slice(0, absReturnBrace) + mergedObj + content.slice(rEnd + 1);
  void fnMatch;
  return { content: rebuilt, changed: true };
}

/**
 * Next.js layout.tsx / .jsx — 원본 Import/컴포넌트/UI 100% 보존 + Metadata/JSON-LD만 삽입.
 * 문법 정상 여부와 무관하게 누락 스키마/메타가 있으면 무조건 주입한다.
 */
function injectSeoToTsxFile(fileContent, seoSnippet, auditContext = {}) {
  void seoSnippet;
  const cleanedInput = sanitizePossiblyContaminatedSource(fileContent);
  const original = cleanedInput;
  let content = cleanedInput;

  // cheerio가 TSX를 <html><head>…</head><body>원본</body></html> 로 감싼 경우만 복구
  const cheerioWrapped =
    /^[\s\n]*<html[\s>]/i.test(content) &&
    /<\/head>/i.test(content) &&
    /export\s+default/i.test(content) &&
    /id=["']redue-schema-jsonld["']/i.test(content) &&
    content.indexOf('export') > content.indexOf('</head>');
  if (cheerioWrapped) {
    const unwrapped = content
      .replace(/^[\s\S]*?<body[^>]*>/i, '')
      .replace(/<\/body>\s*<\/html>\s*$/i, '')
      .trim();
    if (/export\s+default/.test(unwrapped) && unwrapped.length > 40) {
      content = unwrapped;
    }
  }

  // 이전 REDUE 더미/주입분만 제거 (실제 RootLayout 코드는 유지)
  content = content
    .replace(/\/\*\s*REDUE SEO\/GEO\/Schema Universal Master[\s\S]*?(?=^import\s|^export\s)/gm, '')
    .replace(/\/\*\s*REDUE SEO[\s\S]*?\*\/\s*/g, '')
    .replace(/\/\*\s*REDUE_NEXT_SEO_INJECT[\s\S]*?\*\/\s*/g, '')
    .replace(/const\s+redueJsonLd\s*=\s*\{[\s\S]*?\};\s*/g, '')
    .replace(/export\s+function\s+RedueJsonLd\s*\(\)\s*\{[\s\S]*?\n\}\s*/g, '')
    .replace(/<Script[^>]*id=["']redue-schema-jsonld["'][^>]*\/>\s*/gi, '')
    .replace(/<Script[^>]*id=["']redue-schema-jsonld["'][^>]*>[\s\S]*?<\/Script>\s*/gi, '')
    .replace(/<RedueJsonLd\s*\/>\s*/g, '');

  // 잘못 주입된 더미 Page()가 RootLayout과 공존하면 더미 제거
  if (/function\s+RootLayout\b/.test(content) && /export\s+default\s+function\s+Page\b/.test(content)) {
    content = content.replace(
      /\/\/\s*Next\.js App Router[\s\S]*?export\s+default\s+function\s+Page\s*\([^)]*\)\s*\{[\s\S]*?\n\}\s*/g,
      ''
    );
  }

  const payload = buildPayloadData(auditContext || {});
  const meta = metaSpecFromAudit(auditContext || {});
  const title = meta.name || payload.title || payload.siteName || 'Site';
  const description =
    meta.description ||
    payload.description ||
    `${title} — 검색 및 AI 인용에 최적화된 공식 웹사이트입니다.`;
  const url = (meta.origin || payload.targetUrl || '').replace(/\/$/, '');

  // Script import만 필요 시 추가 (기존 import 유지)
  if (!/from\s+['"]next\/script['"]/.test(content)) {
    const firstImport = content.match(/^import\s.+$/m);
    if (firstImport && firstImport.index != null) {
      const idx = firstImport.index + firstImport[0].length;
      content = `${content.slice(0, idx)}\nimport Script from 'next/script';${content.slice(idx)}`;
    } else {
      content = `import Script from 'next/script';\n${content}`;
    }
  }

  const hasMetadataExport = /export\s+const\s+metadata\b/.test(content);
  const hasGenerateMetadata = /function\s+generateMetadata\b/.test(content);

  if (hasGenerateMetadata) {
    const mergedGen = mergeGenerateMetadataReturn(content, { title, description, url });
    content = mergedGen.content;
  } else if (!hasMetadataExport) {
    if (!/import\s+type\s+\{\s*Metadata\s*\}\s+from\s+['"]next['"]/.test(content)) {
      const firstImport = content.match(/^import\s.+$/m);
      if (firstImport && firstImport.index != null) {
        content = `${content.slice(0, firstImport.index)}import type { Metadata } from 'next';\n${content.slice(firstImport.index)}`;
      } else {
        content = `import type { Metadata } from 'next';\n${content}`;
      }
    }

    const metadataBlock = `export const metadata: Metadata = {
  title: {
    default: '${escapeJsxAttr(title)}',
    template: '%s | ${escapeJsxAttr(title)}',
  },
  description: '${escapeJsxAttr(description)}',
  robots: { index: true, follow: true },
  alternates: { canonical: '${escapeJsxAttr(url || '/')}' },
  openGraph: {
    type: 'website',
    title: '${escapeJsxAttr(title)}',
    description: '${escapeJsxAttr(description)}',
    url: '${escapeJsxAttr(url || '/')}',
    siteName: '${escapeJsxAttr(title)}',
  },
  twitter: {
    card: 'summary_large_image',
    title: '${escapeJsxAttr(title)}',
    description: '${escapeJsxAttr(description)}',
  },
};

`;
    if (/export\s+default\s+/.test(content)) {
      content = content.replace(/export\s+default\s+/, `${metadataBlock}export default `);
    } else {
      content = `${metadataBlock}${content}`;
    }
  } else {
    const merged = mergeMetadataObject(content, { title, description, url });
    content = merged.content;
  }

  const schema = buildUnifiedSchemaGraph({
    origin: url || 'https://example.com',
    name: title,
    description,
    logoPath: meta.logo || '/web/upload/logo.png',
  });
  const redueConst = `const redueJsonLd = ${JSON.stringify(schema, null, 2)};\n\n`;

  if (!/const\s+redueJsonLd\s*=/.test(content)) {
    if (/export\s+default\s+/.test(content)) {
      content = content.replace(/export\s+default\s+/, `${redueConst}export default `);
    } else {
      content = `${content}\n${redueConst}`;
    }
  }

  const scriptJsx = `<Script
        id="redue-schema-jsonld"
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(redueJsonLd) }}
      />`;

  // 문법 정상 여부와 무관 — JSON-LD Script 없으면 무조건 주입
  if (!/id=["']redue-schema-jsonld["']/.test(content)) {
    if (/<body[^>]*>/i.test(content)) {
      content = content.replace(/(<body[^>]*>)/i, `$1\n\t\t\t\t${scriptJsx}\n\t\t\t\t`);
    } else if (/<html\b[^>]*>/i.test(content)) {
      content = content.replace(/(<html\b[^>]*>)/i, `$1\n\t\t\t${scriptJsx}\n\t\t\t`);
    } else if (/return\s*\(\s*\n?\s*<>/.test(content)) {
      content = content.replace(/(return\s*\(\s*\n?\s*<>)/, `$1\n      ${scriptJsx}\n      `);
    }
  }

  const preserved = assertSourcePreserved(original, content);
  if (!preserved.ok) {
    console.warn(
      `[patchGenerator] TSX 주입이 원본을 파괴할 위험이 있어 원본을 유지합니다: ${preserved.reasons.join(', ')}`
    );
    return original;
  }

  return content;
}

function injectSeoSnippet(fileContent, seoSnippet, fileType, filename = '', cmsType = 'UNKNOWN', auditContext = {}) {
  if (!seoSnippet || !String(seoSnippet).trim()) {
    // layout.tsx는 스니펫이 비어도 auditContext로 TSX 강제 주입
    if ((fileType === 'tsx' || fileType === 'jsx') && auditContext) {
      return injectSeoToTsxFile(fileContent, '', auditContext);
    }
    return fileContent;
  }
  if (!isInjectableSnippet(seoSnippet) && fileType !== 'tsx' && fileType !== 'jsx') {
    return fileContent;
  }

  const sanitized = sanitizeSnippetForPlatform(seoSnippet, cmsType);
  if (!sanitized || (!isInjectableSnippet(sanitized) && fileType !== 'tsx' && fileType !== 'jsx')) {
    if ((fileType === 'tsx' || fileType === 'jsx') && auditContext) {
      return injectSeoToTsxFile(fileContent, seoSnippet || '', auditContext);
    }
    return fileContent;
  }

  const preflight = assertPlatformCompatibility({
    cmsType,
    filename: filename || `file.${fileType}`,
    content: fileContent,
    snippet: sanitized,
  });

  if ((!preflight.ok || preflight.skip) && fileType !== 'tsx' && fileType !== 'jsx') {
    return fileContent;
  }

  let modified;
  switch (fileType) {
    case 'php':
    case 'blade':
      modified = injectSeoToPhpFile(fileContent, sanitized, filename, cmsType);
      break;
    case 'tsx':
    case 'jsx':
      modified = injectSeoToTsxFile(fileContent, sanitized, auditContext);
      break;
    case 'html':
    default:
      modified = injectSeoToHtmlFile(fileContent, sanitized);
      break;
  }

  if ((fileType === 'tsx' || fileType === 'jsx') && modified !== fileContent) {
    const preserved = assertSourcePreserved(fileContent, modified, filename);
    if (!preserved.ok) {
      console.warn(
        `[injectSeoSnippet] preservation failed (${filename}): ${preserved.reasons.join(', ')}`
      );
      return fileContent;
    }
  }

  return ensurePhpLine1Preserved(fileContent, modified, filename);
}

function createUnifiedDiffPatch(filename, originalCode, modifiedCode) {
  return Diff.createTwoFilesPatch(
    `a/${filename}`,
    `b/${filename}`,
    originalCode,
    modifiedCode,
    'Original',
    'REDUE SEO Patched',
    { context: 3 }
  );
}

function buildSnippetFromIssues(issues, auditContext, cmsType = 'UNKNOWN', options = {}) {
  const payload = buildPayloadData(auditContext);
  const cmsKey = normalizeCmsType(cmsType);
  const snippets = [];
  const allowFallback = options.allowFallback !== false;

  for (const issue of issues || []) {
    if (issue.severity === 'PASS') continue;

    // 선택된 CMS dialect만 사용 — 다른 플랫폼 cmsCodePrimary 혼입 금지
    let code = '';
    if (issue.cmsCode && issue.cmsCode[cmsKey]) {
      code = issue.cmsCode[cmsKey];
    } else {
      code = generateCmsCode(issue.code, cmsType, payload).generatedCode;
    }

    code = sanitizeSnippetForPlatform(code, cmsType);
    if (!isInjectableSnippet(code)) continue;

    // CMS별 dialect 강제
    const dialect = detectSnippetDialect(code);
    if (cmsKey === 'cafe24' && (dialect === 'php' || containsPhpTags(code))) continue;
    if (cmsKey === 'gnuboard' && (dialect === 'smarty' || containsSmarty(code))) continue;

    if (code && !snippets.includes(code)) {
      snippets.push(code);
    }
  }

  if (snippets.length > 0) {
    return snippets.join('\n\n');
  }

  // 이슈 스니펫이 없거나 dialect 불일치로 전부 스킵된 경우 → 도메인 기반 Schema 폴백
  if (!allowFallback) return '';
  const cms = normalizeCmsKey(cmsType);
  if (cms === 'gnuboard' || cms === 'php') {
    return buildFallbackPhpEchoSchemaSnippet(auditContext);
  }
  return buildFallbackHtmlSchemaSnippet(auditContext);
}

function generateCommitMessage(issueCodes) {
  const unique = [...new Set(issueCodes)].slice(0, 5);
  const summary = unique.length > 0 ? unique.join(', ').toLowerCase() : 'seo improvements';
  return `fix(seo): apply REDUE AI automated patches (${summary})`;
}

function patchFileContent({ originalContent, filename, issues, auditContext, cmsType = 'UNKNOWN' }) {
  const fileType = detectFileType(filename);
  const seoSnippet = buildSnippetFromIssues(issues, auditContext, cmsType);

  if (!seoSnippet.trim()) {
    return {
      filename,
      originalContent,
      modifiedContent: originalContent,
      changed: false,
      seoSnippet: '',
      fileType,
      skipReason: 'NO_INJECTABLE_SNIPPET',
    };
  }

  const preflight = assertPlatformCompatibility({
    cmsType,
    filename,
    content: originalContent,
    snippet: seoSnippet,
  });

  if (!preflight.ok) {
    return {
      filename,
      originalContent,
      modifiedContent: originalContent,
      changed: false,
      seoSnippet,
      fileType,
      skipReason: preflight.errors.map((e) => e.code).join(','),
      preflight,
    };
  }

  const modifiedContent = injectSeoSnippet(
    originalContent,
    seoSnippet,
    fileType,
    filename,
    cmsType,
    auditContext
  );

  return {
    filename,
    originalContent,
    modifiedContent,
    changed: modifiedContent !== originalContent,
    seoSnippet,
    fileType,
    preflight,
  };
}

function buildStorageUrls(patchedFilename, patchFilename) {
  return {
    patchedFileDownloadUrl: `/storage/uploads/${patchedFilename}`,
    patchFileDownloadUrl: `/storage/patches/${patchFilename}`,
    patchedFileUrl: `/storage/uploads/${patchedFilename}`,
    patchFileUrl: `/storage/patches/${patchFilename}`,
  };
}

function generatePatch({ originalContent, filename, issues, auditContext, cmsType = 'UNKNOWN' }) {
  ensureStorageDirs();

  const patched = patchFileContent({ originalContent, filename, issues, auditContext, cmsType });

  if (!patched.changed) {
    const err = new Error('주입할 SEO 스니펫이 없거나 파일 구조를 인식하지 못했습니다.');
    err.code = 'PATCH_NO_CHANGES';
    err.status = 400;
    throw err;
  }

  const gitUnifiedDiff = createUnifiedDiffPatch(filename, patched.originalContent, patched.modifiedContent);
  const commitMessage = generateCommitMessage(issues.map((i) => i.code));
  const patchId = randomUUID();
  const baseName = path.basename(filename, path.extname(filename));
  const ext = path.extname(filename);

  const patchedFilename = `${baseName}_redue_patched${ext}`;
  const patchFilename = `${baseName}_redue_${patchId.slice(0, 8)}.patch`;

  const patchedFilePath = path.join(UPLOADS_DIR, patchedFilename);
  const patchFilePath = path.join(PATCHES_DIR, patchFilename);

  fs.writeFileSync(patchedFilePath, patched.modifiedContent, 'utf8');
  fs.writeFileSync(patchFilePath, gitUnifiedDiff, 'utf8');

  const urls = buildStorageUrls(patchedFilename, patchFilename);

  return {
    patchId,
    originalFilename: filename,
    patchedFilename,
    patchedFilePath,
    patchFilePath,
    ...urls,
    gitUnifiedDiff,
    commitMessage,
    injectedSnippet: patched.seoSnippet,
    changedLines: patched.modifiedContent.split('\n').length - patched.originalContent.split('\n').length,
    patchedFileCount: 1,
    mode: 'single',
  };
}

function generateMultiPatch({ files, issues, auditContext, cmsType = 'UNKNOWN' }) {
  ensureStorageDirs();

  if (!files || files.length === 0) {
    const err = new Error('패치할 파일이 없습니다.');
    err.code = 'MISSING_FILES';
    err.status = 400;
    throw err;
  }

  // Prefer single head primary; skip tails/footers when head exists
  const { targets: dedupedFiles } = selectUniqueSchemaPatchTargets(
    files.map((f) => ({
      ...f,
      name: f.relativePath || f.filename,
      relativePath: f.relativePath || f.filename,
    }))
  );

  const patchResults = [];
  for (const file of dedupedFiles) {
    const displayName = file.relativePath || file.filename;
    const patched = patchFileContent({
      originalContent: file.content,
      filename: displayName,
      issues,
      auditContext,
      cmsType,
    });

    if (patched.changed) {
      patchResults.push({
        ...patched,
        relativePath: file.relativePath || file.filename,
        storageName: path.basename(file.filename),
      });
    }
  }

  if (patchResults.length === 0) {
    const err = new Error('주입할 SEO 스니펫이 없거나 파일 구조를 인식하지 못했습니다.');
    err.code = 'PATCH_NO_CHANGES';
    err.status = 400;
    throw err;
  }

  const gitUnifiedDiff = patchResults
    .map((r) => createUnifiedDiffPatch(r.relativePath, r.originalContent, r.modifiedContent))
    .join('\n');

  const commitMessage = generateCommitMessage(issues.map((i) => i.code));
  const patchId = randomUUID();
  const patchFilename = `seo_redue_${patchId.slice(0, 8)}.patch`;
  const patchFilePath = path.join(PATCHES_DIR, patchFilename);
  fs.writeFileSync(patchFilePath, gitUnifiedDiff, 'utf8');

  const isMulti = patchResults.length >= 2;
  let patchedFilename;
  let patchedFilePath;

  if (isMulti) {
    patchedFilename = 'seo_patched_files.zip';
    patchedFilePath = path.join(UPLOADS_DIR, `${patchId.slice(0, 8)}_${patchedFilename}`);

    const zip = new AdmZip();
    for (const result of patchResults) {
      zip.addFile(result.relativePath.replace(/\\/g, '/'), Buffer.from(result.modifiedContent, 'utf8'));
    }
    zip.writeZip(patchedFilePath);
  } else {
    const single = patchResults[0];
    const baseName = path.basename(single.storageName, path.extname(single.storageName));
    const ext = path.extname(single.storageName);
    patchedFilename = `${baseName}_redue_patched${ext}`;
    patchedFilePath = path.join(UPLOADS_DIR, patchedFilename);
    fs.writeFileSync(patchedFilePath, single.modifiedContent, 'utf8');
  }

  const urls = buildStorageUrls(path.basename(patchedFilePath), patchFilename);

  return {
    patchId,
    originalFilename: patchResults.map((r) => r.relativePath).join(', '),
    patchedFilenames: patchResults.map((r) => r.relativePath),
    patchedFilePath,
    patchFilePath,
    ...urls,
    gitUnifiedDiff,
    commitMessage,
    patchedFileCount: patchResults.length,
    mode: isMulti ? 'multi' : 'single',
    skippedFiles: files.length - patchResults.length,
  };
}

module.exports = {
  generatePatch,
  generateMultiPatch,
  createUnifiedDiffPatch,
  injectSeoSnippet,
  injectSeoToHtmlFile,
  injectSeoToPhpFile,
  injectSeoToTsxFile,
  assertSourcePreserved,
  sanitizePossiblyContaminatedSource,
  buildSnippetFromIssues,
  buildFallbackHtmlSchemaSnippet,
  buildFallbackPhpEchoSchemaSnippet,
  buildFallbackPhpMetaAndSchemaSnippet,
  buildFallbackInjectSnippet,
  wrapHtmlAsPhpEcho,
  patchFileContent,
  detectFileType,
  isSeoRelatedFile,
  isAllowedSourceFile,
  isSeoRelatedFilename,
  isHeadPrimaryFile,
  isLayoutTailFile,
  findPrimaryHeadFile,
  selectUniqueSchemaPatchTargets,
  seoFileBasename,
  SEO_RELATED_NAMES,
  HEAD_PRIMARY_BASENAMES,
  LAYOUT_TAIL_BASENAMES,
};
