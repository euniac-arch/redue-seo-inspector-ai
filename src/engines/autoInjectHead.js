/**
 * 업로드된 단일 HTML 파일에 대한 SEO/GEO/Schema.org 분석 + 병합형 주입.
 *
 * 원칙:
 *  - 기존에 "충분히 좋은" 값(title/description 등)은 절대 덮어쓰지 않는다 (훼손 금지).
 *  - 누락/미흡한 값만 AI 제안 또는 규칙 기반 폴백으로 채운다.
 *  - JSON-LD는 같은 @type이 이미 있으면 "병합"(누락 필드만 채움), 없으면 추가한다.
 *    => 중복 <script type="application/ld+json"> 생성 없이 하나의 @graph로 upsert.
 *  - 실제 DOM 쓰기는 이미 검증된 seoHeadRewriter.upsertSeoHeadHtml() 재사용 (단일 태그 upsert,
 *    dedup 보장).
 */

const cheerio = require('cheerio');
const path = require('path');
const { upsertSeoHeadHtml } = require('./seoHeadRewriter');
const { sliceHeadRegion } = require('./smartLayoutDetector');

const TITLE_MIN_LEN = 4;
const DESC_MIN_LEN = 20;

/**
 * PHP/Smarty/Blade/JSX 동적 표현식은 "이미 채워진 SEO 값"으로 보지 않는다.
 * cheerio가 `<?php echo $title; ?>` 등을 title 텍스트로 추출하는 오탐을 막는다.
 */
function sanitizeSeoText(value) {
  let s = String(value || '')
    .replace(/<\?(?:php|=)?[\s\S]*?\?>/gi, ' ')
    .replace(/\{\$[^}]+\}/g, ' ')
    .replace(/\{\{[^}]+\}\}/g, ' ')
    .replace(/\{%[^%]+%\}/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!s) return '';
  if (/^(echo|print)\b/i.test(s)) return '';
  if (/\$[a-zA-Z_][\w\[\]]*/.test(s) && s.length < 80) return '';
  if (/^(undefined|null|true|false)$/i.test(s)) return '';
  return s;
}

function adequate(value, minLen) {
  const cleaned = sanitizeSeoText(value);
  return Boolean(cleaned && cleaned.length >= minLen);
}

function normalizeType(type) {
  if (Array.isArray(type)) return type[0] || 'Thing';
  return type || 'Thing';
}

function fallbackTitleFromFilename(filename) {
  const base = path.basename(String(filename || 'page'), path.extname(String(filename || '')));
  const cleaned = base.replace(/[-_]+/g, ' ').trim();
  return cleaned || 'Untitled Page';
}

/** 페이지의 기존 SEO/GEO/Schema 신호를 추출한다 (AI 입력 + 병합 기준 데이터). */
function analyzePage(html, filename = '') {
  const $ = cheerio.load(html || '', { decodeEntities: false });

  const title = sanitizeSeoText($('title').first().text());
  const description = sanitizeSeoText($('meta[name="description"]').attr('content'));
  const canonical = sanitizeSeoText($('link[rel="canonical"]').attr('href'));
  const lang = ($('html').attr('lang') || '').trim();
  const robots = sanitizeSeoText($('meta[name="robots"]').attr('content'));
  const author = sanitizeSeoText($('meta[name="author"]').attr('content'));
  const geoRegion = sanitizeSeoText(
    $('meta[name="geo.region"]').attr('content') || $('meta[name="ICBM"]').attr('content')
  );
  const geoPlacename = sanitizeSeoText($('meta[name="geo.placename"]').attr('content'));

  const openGraph = {
    title: sanitizeSeoText($('meta[property="og:title"]').attr('content')),
    description: sanitizeSeoText($('meta[property="og:description"]').attr('content')),
    image: sanitizeSeoText($('meta[property="og:image"]').attr('content')),
    url: sanitizeSeoText($('meta[property="og:url"]').attr('content')),
  };

  const twitter = {
    card: sanitizeSeoText($('meta[name="twitter:card"]').attr('content')),
    title: sanitizeSeoText($('meta[name="twitter:title"]').attr('content')),
    description: sanitizeSeoText($('meta[name="twitter:description"]').attr('content')),
  };

  const headings = ['h1', 'h2', 'h3']
    .flatMap((tag) => $(tag).map((_, el) => ({ tag, text: $(el).text().trim() })).get())
    .filter((h) => h.text)
    .slice(0, 30);

  const existingSchemas = [];
  $('script[type="application/ld+json"]').each((_, el) => {
    const raw = $(el).html()?.trim();
    if (!raw) return;
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) existingSchemas.push(...parsed);
      else if (parsed['@graph']) existingSchemas.push(...parsed['@graph']);
      else existingSchemas.push(parsed);
    } catch {
      // 파싱 불가한 JSON-LD는 건드리지 않고 무시(훼손 방지)
    }
  });

  const $bodyClone = $('body').clone();
  $bodyClone.find('script,style,noscript,template').remove();
  // 본문 샘플은 짧게 — LLM에는 headSlice가 우선
  const bodyTextSample = $bodyClone.text().replace(/\s+/g, ' ').trim().slice(0, 400);

  const hasFaqPattern = headings.some((h) => /^(faq|자주\s*묻는|q\s*&\s*a|무엇|어떻게|왜)/i.test(h.text));

  const hasHead =
    /<\/?head[\s>]/i.test(html || '') ||
    /export\s+const\s+metadata\b/i.test(html || '') ||
    /<Html[\s>]|<Head[\s>]/i.test(html || '');

  // Head Slicing: <head> 내부 및 상단 레이아웃만 (최대 1500자) — LLM 입력 토큰 절감
  const headSlice = sliceHeadRegion(html || '', 1500);

  return {
    filename,
    title,
    description,
    canonical,
    lang,
    robots,
    author,
    geoRegion,
    geoPlacename,
    openGraph,
    twitter,
    headings: headings.slice(0, 12),
    h1Count: $('h1').length,
    existingSchemaTypes: existingSchemas.map((s) => normalizeType(s['@type'])),
    existingSchemas,
    bodyTextSample,
    headSlice,
    hasFaqPattern,
    hasHead,
    hasPhp: /<\?(?:php|=)/i.test(html || ''),
    hasMetadataExport: /export\s+const\s+metadata\b/i.test(html || ''),
  };
}

/**
 * 기존 스키마 객체 배열 + AI/규칙 제안 스키마 배열을 @type 기준으로 병합한다.
 * - 같은 @type이 있으면: 기존 값이 있는 필드는 유지, 비어 있는 필드만 제안 값으로 채움 (Merge/Update).
 * - 없으면: 새 객체로 추가 (중복 없이 1회만 삽입).
 */
function mergeSchemaObjects(existingList = [], suggestedList = []) {
  const byType = new Map();

  for (const obj of existingList) {
    if (!obj || typeof obj !== 'object' || obj._parseError) continue;
    const key = normalizeType(obj['@type']);
    if (!byType.has(key)) byType.set(key, { ...obj });
  }

  for (const sug of suggestedList) {
    if (!sug) continue;
    const incoming = sug.jsonLd && typeof sug.jsonLd === 'object' ? sug.jsonLd : sug;
    const key = normalizeType(incoming['@type'] || sug.type);
    if (!key) continue;

    if (byType.has(key)) {
      const current = byType.get(key);
      for (const [field, val] of Object.entries(incoming)) {
        if (field === '@type') continue;
        const cur = current[field];
        const isEmpty = cur === undefined || cur === null || cur === '' || (Array.isArray(cur) && cur.length === 0);
        if (isEmpty && val !== undefined && val !== null && val !== '') {
          current[field] = val;
        }
      }
    } else {
      byType.set(key, { '@type': incoming['@type'] || sug.type, ...incoming });
    }
  }

  return Array.from(byType.values());
}

/**
 * 분석 결과 + 제안(suggestions)을 병합해 최종 head를 upsert한다.
 * 기존에 충분한 값이 있으면 그대로 유지하고, 없는 부분만 채운다.
 */
function applySuggestions(html, analysis, suggestions = {}, options = {}) {
  const { baseUrl = '', filename = '' } = options;
  const meta = suggestions.meta || {};
  const appliedChanges = [];

  const finalTitle = adequate(analysis.title, TITLE_MIN_LEN)
    ? analysis.title
    : meta.title || fallbackTitleFromFilename(filename);
  if (!adequate(analysis.title, TITLE_MIN_LEN)) appliedChanges.push('title');

  const finalDescription = adequate(analysis.description, DESC_MIN_LEN)
    ? analysis.description
    : meta.description || `${finalTitle} — 자세한 내용을 확인해보세요.`;
  if (!adequate(analysis.description, DESC_MIN_LEN)) appliedChanges.push('metaDescription');

  const finalImage = analysis.openGraph.image || '';

  let origin = '';
  if (baseUrl) {
    try {
      origin = new URL(baseUrl.includes('://') ? baseUrl : `https://${baseUrl}`).origin;
    } catch {
      origin = '';
    }
  }
  const finalCanonical = analysis.canonical || (origin ? origin : '');
  if (!analysis.canonical && finalCanonical) appliedChanges.push('canonical');

  const ogChanged = !adequate(analysis.openGraph.title, TITLE_MIN_LEN) || !adequate(analysis.openGraph.description, DESC_MIN_LEN);
  if (ogChanged) appliedChanges.push('openGraph');
  const twitterChanged = !adequate(analysis.twitter.title, TITLE_MIN_LEN) || !adequate(analysis.twitter.description, DESC_MIN_LEN);
  if (twitterChanged) appliedChanges.push('twitterCard');

  const suggestedSchemas = suggestions.schemas || [];
  let mergedSchemaList = mergeSchemaObjects(analysis.existingSchemas, suggestedSchemas);

  // url/@id는 AI가 아니라 사용자가 입력한 실제 baseUrl로만 채운다 (모델의 URL 환각 방지).
  // 이미 값이 있는 필드는 mergeSchemaObjects가 덮어쓰지 않으므로 안전하게 누락분만 보완된다.
  if (origin) {
    const originFillers = [
      { type: 'WebSite', jsonLd: { url: origin, '@id': `${origin}/#website` } },
      { type: 'Organization', jsonLd: { url: origin, '@id': `${origin}/#organization` } },
    ];
    mergedSchemaList = mergeSchemaObjects(mergedSchemaList, originFillers);
  }

  const hasSiteIdentity = mergedSchemaList.some((s) => ['WebSite', 'Organization'].includes(normalizeType(s['@type'])));
  if (!hasSiteIdentity) {
    mergedSchemaList.push({
      '@type': 'WebSite',
      ...(origin ? { url: origin } : {}),
      name: finalTitle,
      description: finalDescription,
      inLanguage: analysis.lang || 'ko-KR',
    });
    appliedChanges.push('schema:WebSite');
  }
  if (suggestedSchemas.length > 0) appliedChanges.push('schema:merge');

  const schemaObj = mergedSchemaList.length
    ? { '@context': 'https://schema.org', '@graph': mergedSchemaList }
    : null;

  const metaSpec = {
    origin,
    title: finalTitle,
    name: finalTitle,
    description: finalDescription,
    twitterDescription: analysis.twitter.description || finalDescription,
    image: finalImage,
    canonical: finalCanonical,
  };

  const { content, changed } = upsertSeoHeadHtml(html, metaSpec, schemaObj);

  return {
    content,
    changed,
    appliedChanges: [...new Set(appliedChanges)],
    finalTitle,
    finalDescription,
  };
}

module.exports = {
  analyzePage,
  mergeSchemaObjects,
  applySuggestions,
  adequate,
  sanitizeSeoText,
  fallbackTitleFromFilename,
  TITLE_MIN_LEN,
  DESC_MIN_LEN,
};
