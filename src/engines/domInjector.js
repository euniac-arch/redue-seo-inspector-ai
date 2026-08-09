/**
 * Cheerio 기반 SEO/Schema DOM 주입기
 * HTML head 영역에 메타태그·JSON-LD를 안전하게 삽입한다.
 * 플랫폼 문법 격리(Cafe24 Smarty ↔ Gnuboard PHP) + 파일 기준 CMS 자동 보정.
 */

const {
  injectSeoSnippet,
  detectFileType,
  buildSnippetFromIssues,
  buildFallbackInjectSnippet,
  buildFallbackHtmlSchemaSnippet,
  buildFallbackPhpEchoSchemaSnippet,
  injectSeoToTsxFile,
} = require('./patchGenerator');
const {
  containsPhpTags,
  containsSmarty,
  isInjectableSnippet,
  assertPlatformCompatibility,
  sanitizeSnippetForPlatform,
  ensurePhpLine1Preserved,
  normalizeCmsKey,
  resolveInjectionProfile,
  detectSnippetDialect,
} = require('./platformGuard');
const {
  upsertSeoHeadHtml,
  metaSpecFromAudit,
  buildUnifiedSchemaGraph,
  stripReduePhpSeoInjections,
  MARKER_START,
  MARKER_END,
} = require('./seoHeadRewriter');

function looksLikeHtml(content) {
  if (!content || typeof content !== 'string') return false;
  return /<\s*(!DOCTYPE|html|head|body|meta|title|script)\b/i.test(content);
}

function removeExistingRedueBlock(html) {
  const re =
    /<!--\s*REDUE SEO Inspector AI Auto-Fix Start\s*-->[\s\S]*?<!--\s*REDUE SEO Inspector AI Auto-Fix End\s*-->\s*/gi;
  return html.replace(re, '');
}

/**
 * Cheerio로 <head> 메타/스키마를 upsert(덮어쓰기)한다.
 * description·canonical·og·twitter·ld+json 중복 생성 금지.
 */
function injectWithCheerio(originalHtml, seoSnippet, auditContext = {}) {
  if (!seoSnippet || !seoSnippet.trim()) {
    return { content: originalHtml, changed: false, method: 'none' };
  }

  if (containsPhpTags(seoSnippet)) {
    return { content: originalHtml, changed: false, method: 'blocked-php-into-html' };
  }

  const meta = metaSpecFromAudit(auditContext);
  // 스니펫에 명시된 description/og:image 등이 있으면 우선
  const descMatch = seoSnippet.match(
    /<meta\s+name=["']description["'][^>]*content=["']([^"']*)["']/i
  );
  const canonMatch = seoSnippet.match(/<link\s+rel=["']canonical["'][^>]*href=["']([^"']*)["']/i);
  const ogImgMatch = seoSnippet.match(
    /<meta\s+property=["']og:image["'][^>]*content=["']([^"']*)["']/i
  );
  const ogTitleMatch = seoSnippet.match(
    /<meta\s+property=["']og:title["'][^>]*content=["']([^"']*)["']/i
  );
  if (descMatch) meta.description = descMatch[1];
  if (canonMatch) meta.canonical = canonMatch[1];
  if (ogImgMatch) meta.image = ogImgMatch[1];
  if (ogTitleMatch) meta.title = ogTitleMatch[1];

  const schema = buildUnifiedSchemaGraph({
    origin: meta.origin || meta.canonical,
    name: meta.name,
    description: meta.description,
    logoPath: meta.logo || '/web/upload/logo.png',
  });

  const upserted = upsertSeoHeadHtml(originalHtml, meta, schema);
  if (upserted.changed) {
    return { content: upserted.content, changed: true, method: 'cheerio-upsert' };
  }

  // upsert 불가 시 레거시: 기존 블록 제거 후 </head> 직전 1회 삽입
  let html = removeExistingRedueBlock(originalHtml);
  html = stripReduePhpSeoInjections(html);
  const block = `\n${MARKER_START}\n${seoSnippet.trim()}\n${MARKER_END}\n`;
  if (/<\/head>/i.test(html)) {
    const modified = html.replace(/<\/head>/i, `${block}</head>`);
    return {
      content: modified,
      changed: modified !== originalHtml,
      method: 'cheerio-append-once',
    };
  }

  const fallback = injectSeoSnippet(originalHtml, seoSnippet, 'html');
  return {
    content: fallback,
    changed: fallback !== originalHtml,
    method: 'fallback-html',
  };
}

function prepareInjectableSnippet(issues, auditContext, profile) {
  const effectiveCmsType = profile.effectiveCmsType;
  let seoSnippet = buildSnippetFromIssues(issues, auditContext, effectiveCmsType, {
    allowFallback: true,
  });
  seoSnippet = sanitizeSnippetForPlatform(seoSnippet, effectiveCmsType);

  // Smarty가 PHP 파일에 남은 경우 → PHP echo Schema로 교체
  if (
    (containsSmarty(seoSnippet) || detectSnippetDialect(seoSnippet) === 'smarty') &&
    (profile.fileKind === 'gnuboard' || profile.fileKind === 'php' || /\.php$/i.test(profile.filename || ''))
  ) {
    seoSnippet = buildFallbackPhpEchoSchemaSnippet(auditContext);
  }

  if (!seoSnippet.trim() || !isInjectableSnippet(seoSnippet)) {
    seoSnippet = buildFallbackInjectSnippet(auditContext, {
      ...profile,
      filename: profile.filename,
    });
  }

  // Cafe24 HTML인데 PHP 태그가 있으면 HTML Schema로 교체
  if (
    containsPhpTags(seoSnippet) &&
    (profile.fileKind === 'cafe24' || profile.fileKind === 'html')
  ) {
    seoSnippet = buildFallbackHtmlSchemaSnippet(auditContext);
  }

  return seoSnippet;
}

/**
 * 파일 타입·CMS에 따라 Cheerio 또는 플랫폼 안전 주입을 선택한다.
 */
function injectSeoSchemaCode(originalContent, filename, issues, auditContext, cmsType = 'UNKNOWN') {
  const fileType = detectFileType(filename);
  const profile = resolveInjectionProfile(cmsType, filename, originalContent);
  profile.filename = filename;

  // Next.js / TSX / JSX: 스니펫 injectable 여부와 무관하게 수술적 강제 주입
  // (문법 정상·복원 불필요를 이유로 스킵하지 않음)
  if (fileType === 'tsx' || fileType === 'jsx' || profile.fileKind === 'nextjs') {
    const modifiedContent = injectSeoToTsxFile(originalContent, '', auditContext);
    const changed = modifiedContent !== originalContent;
    return {
      filename,
      originalContent,
      modifiedContent,
      changed,
      seoSnippet: '',
      fileType,
      method: changed ? 'tsx-force-inject' : 'tsx-no-change',
      skipReason: changed ? undefined : 'TSX_ALREADY_COMPLETE',
      profile,
      usedFallback: true,
    };
  }

  // PHP/Gnuboard: 이전 Cafe24 Smarty Auto-Fix 잔여물 제거 후 재주입
  let workingContent = originalContent;
  if (
    (profile.fileKind === 'gnuboard' || profile.fileKind === 'php' || /\.php$/i.test(filename)) &&
    /REDUE SEO Inspector AI Auto-Fix/i.test(workingContent)
  ) {
    const stripped = removeExistingRedueBlock(workingContent);
    // Smarty 잔여가 마커 밖에 남은 경우도 제거
    if (containsSmarty(stripped) && /_GNUBOARD_|G5_PATH|head\.sub/i.test(stripped + filename)) {
      workingContent = stripped
        .replace(/<!--\s*REDUE SEO Inspector AI: Cafe24[\s\S]*?-->\s*/gi, '')
        .replace(/<meta[^>]*\{\$[^>]*>\s*/gi, '')
        .replace(/<link[^>]*\{\$[^>]*>\s*/gi, '');
    } else {
      workingContent = stripped;
    }
  }

  let seoSnippet = prepareInjectableSnippet(issues, auditContext, profile);
  let usedFallback =
    /Auto Schema Fallback|REDUE_SCHEMA_INJECTED|REDUE_VALIDATED_SCHEMA_INJECTED|Auto-injected by REDUE AI SEO & GEO|Universal Google Rich Results/i.test(
      seoSnippet
    );

  if (!seoSnippet.trim() || !isInjectableSnippet(seoSnippet)) {
    return {
      filename,
      originalContent,
      modifiedContent: originalContent,
      changed: false,
      seoSnippet: '',
      fileType,
      method: 'none',
      skipReason: 'NO_INJECTABLE_SNIPPET',
      profile,
    };
  }

  const preflight = assertPlatformCompatibility({
    cmsType: profile.effectiveCmsType,
    filename,
    content: workingContent,
    snippet: seoSnippet,
  });

  // 보정된 CMS로도 막히면 폴백 스니펫으로 한 번 더 시도
  if (!preflight.ok || preflight.skip) {
    const retrySnippet = buildFallbackInjectSnippet(auditContext, profile);
    const retryFlight = assertPlatformCompatibility({
      cmsType: profile.effectiveCmsType,
      filename,
      content: workingContent,
      snippet: retrySnippet,
    });

    if (!retryFlight.ok || retryFlight.skip) {
      return {
        filename,
        originalContent,
        modifiedContent: originalContent,
        changed: false,
        seoSnippet,
        fileType,
        method: 'blocked',
        skipReason: (preflight.errors || []).map((e) => e.code).join(',') || 'PREFLIGHT_BLOCKED',
        preflight,
        profile,
      };
    }

    seoSnippet = retrySnippet;
    usedFallback = true;
  }

  const cms = normalizeCmsKey(profile.effectiveCmsType);

  // Cheerio: 순수 HTML/Cafe24 (PHP 태그 없는 파일 + head 존재)
  const hasPhpTags = /<\?(?:php|=)/i.test(workingContent);
  const hasHead = /<\/?head[\s>]/i.test(workingContent);
  const useCheerio =
    !hasPhpTags &&
    hasHead &&
    looksLikeHtml(workingContent) &&
    (fileType === 'html' || fileType === 'text') &&
    (cms === 'cafe24' || cms === 'unknown' || !containsPhpTags(seoSnippet)) &&
    !containsPhpTags(seoSnippet) &&
    !seoSnippet.includes('export const metadata');

  if (useCheerio) {
    if (containsSmarty(seoSnippet) && cms !== 'cafe24') {
      seoSnippet = buildFallbackHtmlSchemaSnippet(auditContext);
      usedFallback = true;
    }

    const result = injectWithCheerio(workingContent, seoSnippet, auditContext);
    return {
      filename,
      originalContent,
      modifiedContent: result.content,
      changed: result.content !== originalContent,
      seoSnippet,
      fileType,
      method: usedFallback ? `${result.method}-fallback-schema` : result.method,
      skipReason: result.content !== originalContent ? undefined : 'CHEERIO_NO_CHANGE',
      profile,
      usedFallback,
    };
  }

  const modifiedContent = injectSeoSnippet(
    workingContent,
    seoSnippet,
    fileType,
    filename,
    profile.effectiveCmsType,
    auditContext
  );

  const safe = ensurePhpLine1Preserved(workingContent, modifiedContent, filename);
  const changed = safe !== originalContent;

  let method = `regex-${fileType}`;
  if (
    changed &&
    /REDUE_SCHEMA_INJECTED|REDUE_VALIDATED_SCHEMA_INJECTED|Auto-injected by REDUE AI SEO & GEO|redue-jsonld-schema/i.test(
      safe
    )
  ) {
    method = /REDUE_VALIDATED_SCHEMA_INJECTED|redue-jsonld-schema/i.test(safe)
      ? 'php-dynamic-schema-hook'
      : 'php-echo-schema';
  } else if (usedFallback && changed) {
    method = `${method}-fallback-schema`;
  }

  return {
    filename,
    originalContent,
    modifiedContent: safe,
    changed,
    seoSnippet,
    fileType,
    method,
    skipReason: changed ? undefined : 'INJECT_NO_CHANGE',
    profile,
    usedFallback,
  };
}

module.exports = {
  injectWithCheerio,
  injectSeoSchemaCode,
  removeExistingRedueBlock,
  looksLikeHtml,
  prepareInjectableSnippet,
  MARKER_START,
  MARKER_END,
};
