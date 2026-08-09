/**
 * REDUE SEO Inspector AI — Platform Syntax Isolation & Pre-flight Guards
 *
 * CRITICAL RULES:
 * - Never mix Cafe24 Smarty with Gnuboard PHP
 * - PHP files MUST start with `<?php` on line 1 (no preceding whitespace/HTML)
 * - Cafe24 HTML must not contain PHP tags
 * - Comment-only / cross-platform instruction snippets are not injectable
 */

const SMARTY_RE = /\{\$[a-zA-Z_][\w.|]*\}|\{\$[a-zA-Z_][\w.]*\.[a-zA-Z_]\w*\}|\$Shop\.|\|escape\b|\|default:/;
const PHP_OPEN_RE = /<\?(?:php|=)/i;
const PHP_TAG_RE = /<\?(?:php|=)|include_once\s*\(|define\s*\(\s*['"]_/i;
const EXECUTABLE_SEO_RE =
  /<(?:meta|link|script|title|h1)\b|<\?php|export const metadata|add_action\s*\(|add_replace\s*\(/i;

function normalizeCmsKey(cmsType) {
  const map = {
    Cafe24: 'cafe24',
    cafe24: 'cafe24',
    Gnuboard: 'gnuboard',
    gnuboard: 'gnuboard',
    'Next.js': 'nextjs',
    NextJS: 'nextjs',
    nextjs: 'nextjs',
    WordPress: 'wordpress',
    wordpress: 'wordpress',
    React: 'react',
    react: 'react',
    Laravel: 'laravel',
    laravel: 'laravel',
    UNKNOWN: 'unknown',
    unknown: 'unknown',
  };
  return map[cmsType] || String(cmsType || 'unknown').toLowerCase();
}

function containsSmarty(code) {
  return SMARTY_RE.test(String(code || ''));
}

function containsPhpTags(code) {
  return PHP_TAG_RE.test(String(code || ''));
}

function stripComments(code) {
  return String(code || '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '')
    .replace(/^\s*#(?!!).*$/gm, '')
    .replace(/\{\{--[\s\S]*?--\}\}/g, '')
    .trim();
}

/** Comment-only / "배치하세요" instruction snippets must not be injected */
function isInjectableSnippet(code) {
  if (!code || !String(code).trim()) return false;
  if (/배치하세요|추가하세요|수정하세요|FTP 업로드/i.test(code) && !EXECUTABLE_SEO_RE.test(stripComments(code))) {
    return false;
  }
  const body = stripComments(code);
  if (!body) return false;
  return EXECUTABLE_SEO_RE.test(code);
}

function detectSnippetDialect(code) {
  const src = String(code || '');
  if (!src.trim()) return 'empty';
  if (!isInjectableSnippet(src)) return 'instruction';
  if (containsSmarty(src)) return 'smarty';
  if (/export const metadata|from 'next'|dangerouslySetInnerHTML/i.test(src)) return 'nextjs';
  if (/add_action\s*\(\s*['"]wp_head['"]/i.test(src)) return 'wordpress';
  if (PHP_OPEN_RE.test(src) || /add_replace\s*\(\s*['"]html_head['"]/i.test(src)) return 'php';
  if (/<(?:meta|link|script|title)\b/i.test(src)) return 'html';
  return 'unknown';
}

function detectFileKind(filename, content = '') {
  const base = String(filename || '').replace(/\\/g, '/').toLowerCase();
  const src = String(content || '');

  if (/\.(tsx|jsx)$/i.test(base) || /layout\.tsx$|_document\.tsx$|_app\.tsx$/i.test(base)) {
    return 'nextjs';
  }
  if (/\.blade\.php$/i.test(base)) return 'laravel';
  if (/functions\.php$/i.test(base) || /wp-content\//i.test(base)) return 'wordpress';

  if (/\.(html|htm)$/i.test(base)) {
    if (containsSmarty(src) || /layout\/basic\//i.test(base) || /\$Shop\./i.test(src)) {
      return 'cafe24';
    }
    return 'html';
  }

  if (/\.php$/i.test(base)) {
    if (
      /_common\.php|G5_PATH|G5_THEME|_GNUBOARD_|head\.sub\.php/i.test(src) ||
      /head\.php$|head\.sub\.php$|tail\.php$/i.test(base)
    ) {
      return 'gnuboard';
    }
    return 'php';
  }

  return 'unknown';
}

/**
 * PHP 파일이 Line 1에서 `<?php`로 시작하는지 검증 (선행 공백/HTML 금지)
 */
function assertPhpLine1Clean(content, filename = 'file.php') {
  if (!/\.php$/i.test(filename) && !/<\?php/i.test(content || '')) {
    return { ok: true };
  }
  if (!/\.php$/i.test(filename) && !String(filename).toLowerCase().endsWith('.php')) {
    // only enforce for .php targets
  }

  const text = String(content || '');
  if (!/\.php$/i.test(String(filename))) {
    return { ok: true };
  }

  if (!text.startsWith('<?php')) {
    const firstLine = text.split(/\r?\n/, 1)[0] || '';
    return {
      ok: false,
      code: 'PHP_LINE1_INVALID',
      message:
        `${filename}: PHP 파일은 1행이 반드시 \`<?php\` 여야 합니다. ` +
        `선행 공백/HTML/Smarty 삽입은 Parse Error(백지 화면)를 유발합니다. (현재: ${JSON.stringify(firstLine.slice(0, 40))})`,
    };
  }
  return { ok: true };
}

/**
 * CMS ↔ 파일 ↔ 스니펫 호환성 프리플라이트
 */
function assertPlatformCompatibility({ cmsType, filename, content = '', snippet = '' }) {
  const cms = normalizeCmsKey(cmsType);
  const fileKind = detectFileKind(filename, content);
  const dialect = detectSnippetDialect(snippet);
  const errors = [];

  if (dialect === 'instruction' || dialect === 'empty') {
    errors.push({
      code: 'SNIPPET_NOT_INJECTABLE',
      message: '실행 가능한 SEO 코드가 아닌 안내 주석/지시문이라 주입을 건너뜁니다.',
    });
  }

  // Cafe24 Smarty must never enter PHP / Gnuboard files
  if (dialect === 'smarty' && (fileKind === 'gnuboard' || fileKind === 'php' || /\.php$/i.test(filename))) {
    errors.push({
      code: 'SMARTY_INTO_PHP_FORBIDDEN',
      message:
        'Cafe24 Smarty 문법({$...})을 PHP/그누보드 파일에 주입할 수 없습니다. CMS를 Gnuboard로 선택하세요.',
    });
  }

  // PHP tags must never enter Cafe24 HTML/Smarty templates
  if (
    (dialect === 'php' || containsPhpTags(snippet)) &&
    (cms === 'cafe24' || fileKind === 'cafe24' || (/\.html?$/i.test(filename) && cms === 'cafe24'))
  ) {
    errors.push({
      code: 'PHP_INTO_CAFE24_FORBIDDEN',
      message: 'PHP 태그/함수를 Cafe24 Smarty HTML 템플릿에 삽입할 수 없습니다.',
    });
  }

  // Soft mismatch: HTML/JSON-LD는 PHP·Cafe24 모두 적응 주입 가능 → 차단하지 않음
  // Smarty → PHP 는 위에서 이미 차단. PHP → Cafe24 HTML 도 위에서 차단.
  if (cms === 'cafe24' && (fileKind === 'gnuboard' || fileKind === 'php')) {
    if (dialect !== 'html' && dialect !== 'php' && dialect !== 'smarty') {
      errors.push({
        code: 'CMS_FILE_MISMATCH',
        message: `CMS=Cafe24 인데 대상 파일이 PHP/그누보드(${filename})입니다. CMS를 Gnuboard로 바꾸거나 Cafe24 layout.html을 선택하세요.`,
      });
    }
  }

  if (cms === 'gnuboard' && fileKind === 'cafe24') {
    if (dialect !== 'html' && dialect !== 'smarty') {
      errors.push({
        code: 'CMS_FILE_MISMATCH',
        message: `CMS=Gnuboard 인데 대상이 Cafe24 HTML/Smarty(${filename})입니다. CMS를 Cafe24로 바꾸세요.`,
      });
    }
  }

  if (cms === 'gnuboard' && dialect === 'smarty') {
    errors.push({
      code: 'WRONG_DIALECT_FOR_CMS',
      message: 'Gnuboard 패치에 Smarty 스니펫이 선택되었습니다. 그누보드 PHP 스니펫만 허용됩니다.',
    });
  }

  if (cms === 'cafe24' && dialect === 'php' && fileKind === 'cafe24') {
    errors.push({
      code: 'WRONG_DIALECT_FOR_CMS',
      message: 'Cafe24 패치에 PHP 스니펫이 선택되었습니다. Smarty/HTML 스니펫만 허용됩니다.',
    });
  }

  // PHP line-1 rule for existing content
  if (/\.php$/i.test(filename || '')) {
    const line1 = assertPhpLine1Clean(content, filename);
    if (!line1.ok) errors.push(line1);
  }

  const blocking = errors.filter((e) => e.code !== 'SNIPPET_NOT_INJECTABLE');
  return {
    ok: blocking.length === 0,
    skip: dialect === 'instruction' || dialect === 'empty',
    cms,
    fileKind,
    dialect,
    errors,
  };
}

/**
 * 스니펫에서 플랫폼 불일치 잔여물 제거
 */
function sanitizeSnippetForPlatform(snippet, cmsType) {
  const cms = normalizeCmsKey(cmsType);
  let code = String(snippet || '');

  if (cms === 'gnuboard' || cms === 'php') {
    // Strip Cafe24 layout instruction comments
    code = code.replace(/<!--\s*REDUE SEO Inspector AI:\s*Cafe24[\s\S]*?-->/gi, '');
    code = code.replace(/<!--\s*layout\/basic\/layout\.html[\s\S]*?-->/gi, '');
    // If Smarty remains, reject entirely
    if (containsSmarty(code)) return '';
  }

  if (cms === 'cafe24') {
    code = code.replace(/<\?php[\s\S]*?\?>/gi, '');
    code = code.replace(/<\?php[\s\S]*$/gi, '');
    if (containsPhpTags(code)) return '';
  }

  return code.trim();
}

/**
 * 주입 결과 PHP가 1행 `<?php`를 유지하는지 강제
 */
function ensurePhpLine1Preserved(originalContent, modifiedContent, filename) {
  if (!/\.php$/i.test(filename || '')) return modifiedContent;
  if (!String(originalContent || '').startsWith('<?php')) return modifiedContent;

  let out = String(modifiedContent || '');
  // Remove any accidental BOM / leading whitespace / HTML before <?php
  out = out.replace(/^\uFEFF/, '');
  if (!out.startsWith('<?php')) {
    const idx = out.indexOf('<?php');
    if (idx > 0) {
      out = out.slice(idx);
    } else if (!out.includes('<?php')) {
      return originalContent; // refuse broken output
    }
  }
  return out;
}

function isGnuboardBootstrapFile(filename, content) {
  const base = String(filename || '').replace(/\\/g, '/').toLowerCase();
  const src = String(content || '');
  if (!base.endsWith('.php')) return false;
  if (/head\.php$|head\.sub\.php$|tail\.php$/i.test(base)) return false;
  return (
    /include_once\s*\(\s*['"]\.\/_common\.php['"]\s*\)/i.test(src) ||
    /define\s*\(\s*['"]_INDEX_['"]/i.test(src) ||
    (/G5_PATH/i.test(src) && /head\.sub\.php/i.test(src))
  );
}

/**
 * UI CMS 선택과 실제 파일 종류가 어긋날 때 주입용 CMS를 파일 기준으로 보정한다.
 */
function resolveInjectionProfile(cmsType, filename, content = '') {
  const requestedCms = normalizeCmsKey(cmsType);
  const fileKind = detectFileKind(filename, content);
  const base = String(filename || '').replace(/\\/g, '/').toLowerCase();

  let effectiveCms = requestedCms;
  let adapted = false;

  if (
    fileKind === 'gnuboard' ||
    (fileKind === 'php' && /head\.sub\.php$|head\.php$|tail\.php$|tail\.sub\.php$/i.test(base))
  ) {
    effectiveCms = 'gnuboard';
    adapted = requestedCms !== 'gnuboard';
  } else if (fileKind === 'cafe24') {
    effectiveCms = 'cafe24';
    adapted = requestedCms !== 'cafe24';
  } else if (fileKind === 'wordpress') {
    effectiveCms = 'wordpress';
    adapted = requestedCms !== 'wordpress';
  } else if (fileKind === 'nextjs') {
    effectiveCms = 'nextjs';
    adapted = requestedCms !== 'nextjs';
  } else if (fileKind === 'php' && requestedCms === 'cafe24') {
    // Cafe24 UI + 일반 PHP 파일 → PHP 안전 주입 경로로 보정
    effectiveCms = 'gnuboard';
    adapted = true;
  }

  const effectiveCmsType =
    effectiveCms === 'gnuboard'
      ? 'Gnuboard'
      : effectiveCms === 'cafe24'
        ? 'Cafe24'
        : effectiveCms === 'wordpress'
          ? 'WordPress'
          : effectiveCms === 'nextjs'
            ? 'Next.js'
            : cmsType || 'UNKNOWN';

  return {
    requestedCms,
    effectiveCms,
    effectiveCmsType,
    fileKind,
    adapted,
  };
}

module.exports = {
  normalizeCmsKey,
  containsSmarty,
  containsPhpTags,
  isInjectableSnippet,
  detectSnippetDialect,
  detectFileKind,
  assertPhpLine1Clean,
  assertPlatformCompatibility,
  sanitizeSnippetForPlatform,
  ensurePhpLine1Preserved,
  isGnuboardBootstrapFile,
  resolveInjectionProfile,
  stripComments,
};
