/**
 * 사이트 진단 정밀 분석 어댑터
 * - SEO/GEO (메타·Canonical·OG·AI 인용 친화도)
 * - JSON-LD 스키마 (site-wide / 비즈니스 맞춤)
 * - 상위노출 키워드 범주 (Primary / Long-tail / GEO Local / LSI)
 *
 * LLM(modelRouting) 결과가 있으면 병합하고, 없어도 규칙 기반으로 리포트 UI가
 * 항상 채워지도록 한다.
 */

const SITE_WIDE_SCHEMA_TYPES = ['Organization', 'WebSite', 'WebPage', 'BreadcrumbList'];
const BUSINESS_SCHEMA_TYPES = [
  'LocalBusiness',
  'Organization',
  'Service',
  'Product',
  'Offer',
  'FAQPage',
  'Article',
  'NewsArticle',
  'Review',
  'AggregateRating',
];

function uniqStrings(list = [], max = 10) {
  const out = [];
  const seen = new Set();
  for (const raw of list) {
    const s = String(raw || '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!s || s.length < 2) continue;
    const key = s.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(s);
    if (out.length >= max) break;
  }
  return out;
}

function extractTokensFromText(text = '') {
  return String(text || '')
    .replace(/[|·•\-–—_/\\]+/g, ' ')
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 && !/^(https?:|www\.|com|kr|의|및|그리고|공식)$/i.test(t));
}

function hostBrand(url = '') {
  try {
    const host = new URL(url.includes('://') ? url : `https://${url}`).hostname.replace(/^www\./, '');
    return host.split('.')[0] || host;
  } catch {
    return '';
  }
}

function collectSchemaTypes(schemas = []) {
  const types = new Set();
  const walk = (node) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    const t = node['@type'];
    if (typeof t === 'string') types.add(t);
    else if (Array.isArray(t)) t.forEach((x) => typeof x === 'string' && types.add(x));
    if (node['@graph']) walk(node['@graph']);
    Object.values(node).forEach((v) => {
      if (v && typeof v === 'object') walk(v);
    });
  };
  schemas.forEach(walk);
  return [...types];
}

function statusFromBool(ok, warn = false) {
  if (ok) return 'ok';
  if (warn) return 'warn';
  return 'fail';
}

function buildRuleBasedKeywords(auditResult = {}) {
  const parsed = auditResult.parsed || {};
  const title = parsed.title || '';
  const description = parsed.description || parsed.metaDescription || '';
  const h1 =
    (parsed.headings || []).find((h) => String(h.tag || h.level || '').toLowerCase().includes('h1'))
      ?.text ||
    (parsed.headings || [])[0]?.text ||
    '';
  const brand = hostBrand(auditResult.targetUrl || parsed.url || '');
  const baseTokens = uniqStrings(
    [...extractTokensFromText(title), ...extractTokensFromText(h1), ...extractTokensFromText(description)],
    12
  );

  const primary = uniqStrings(
    [brand && title ? `${brand} ${baseTokens[0] || ''}`.trim() : null, ...baseTokens.slice(0, 5), brand].filter(
      Boolean
    ),
    6
  );

  const longTail = uniqStrings(
    [
      title && '견적 문의',
      title && `${baseTokens[0] || title} 비용`,
      `${baseTokens[0] || brand || '서비스'} 상담`,
      `${baseTokens[0] || brand || '서비스'} 비교`,
      description && `${baseTokens[0] || ''} 후기`.trim(),
    ],
    6
  );

  const geoLocal = uniqStrings(
    [
      brand && `${brand} 근처`,
      `${baseTokens[0] || brand || '업체'} 지역`,
      `${baseTokens[0] || '서비스'} 로컬`,
      '우리동네 추천',
      `${baseTokens[0] || brand || '서비스'} 방문`,
    ],
    6
  );

  const lsi = uniqStrings(
    [
      ...baseTokens.slice(1, 8),
      '검색 최적화',
      '구조화 데이터',
      'AI 검색',
      '스키마 마크업',
      '상위노출',
    ],
    8
  );

  return { primary, longTail, geoLocal, lsi };
}

function buildSeoGeoPrecision(auditResult = {}, modelRouting = null) {
  const parsed = auditResult.parsed || {};
  const og = parsed.openGraph || {};
  const hasTitle = Boolean(parsed.title);
  const hasDesc = Boolean(parsed.description || parsed.metaDescription);
  const canonical = Array.isArray(parsed.canonical)
    ? parsed.canonical[0]
    : parsed.canonical || null;
  const hasCanonical = Boolean(canonical);
  const hasOg =
    Boolean(og.title || og['og:title']) && Boolean(og.description || og['og:description']);

  const seoFindings = modelRouting?.primary?.seoFindings || [];
  const geoFindings = modelRouting?.primary?.geoFindings || [];

  const citationSignals = {
    hasFaqSchema: collectSchemaTypes(parsed.schemas || []).some((t) => /FAQ/i.test(t)),
    hasOrgSchema: collectSchemaTypes(parsed.schemas || []).some((t) => /Organization|LocalBusiness/i.test(t)),
    hasAuthorish: /author|기자|작성자/i.test(JSON.stringify(parsed.schemas || []).slice(0, 2000)),
  };
  const citationScore = Math.min(
    100,
    (hasTitle ? 15 : 0) +
      (hasDesc ? 15 : 0) +
      (hasCanonical ? 10 : 0) +
      (hasOg ? 15 : 0) +
      (citationSignals.hasOrgSchema ? 20 : 0) +
      (citationSignals.hasFaqSchema ? 15 : 0) +
      (citationSignals.hasAuthorish ? 10 : 0)
  );

  return {
    metaTags: {
      status: statusFromBool(hasTitle && hasDesc, hasTitle || hasDesc),
      title: parsed.title || null,
      description: parsed.description || parsed.metaDescription || null,
      note: hasTitle && hasDesc ? 'Title/Description 확인됨' : '메타 태그 보완 필요',
    },
    canonical: {
      status: statusFromBool(hasCanonical),
      value: canonical || null,
      note: hasCanonical ? 'Canonical 설정됨' : 'Canonical 누락',
    },
    openGraph: {
      status: statusFromBool(hasOg, Boolean(og.title || og.description)),
      title: og.title || og['og:title'] || null,
      description: og.description || og['og:description'] || null,
      note: hasOg ? 'OG 핵심 태그 확인됨' : 'OG 태그 보완 필요',
    },
    aiCitation: {
      score: citationScore,
      status: citationScore >= 70 ? 'ok' : citationScore >= 40 ? 'warn' : 'fail',
      engines: ['ChatGPT', 'Perplexity', 'Gemini'],
      signals: citationSignals,
      note:
        citationScore >= 70
          ? 'AI 검색(ChatGPT/Perplexity) 인용에 유리한 신호가 충분합니다.'
          : 'FAQ·Organization·명확한 사실 진술을 보강하면 AI 인용 친화도가 올라갑니다.',
    },
    findings: [...seoFindings, ...geoFindings].slice(0, 8),
  };
}

function buildSchemaPrecision(auditResult = {}, modelRouting = null) {
  const parsed = auditResult.parsed || {};
  const presentTypes = collectSchemaTypes(parsed.schemas || []);
  const siteWide = SITE_WIDE_SCHEMA_TYPES.map((type) => ({
    type,
    present: presentTypes.some((t) => t.toLowerCase() === type.toLowerCase()),
  }));
  const business = BUSINESS_SCHEMA_TYPES.map((type) => ({
    type,
    present: presentTypes.some((t) => t.toLowerCase() === type.toLowerCase()),
  })).filter((x) => x.present || ['LocalBusiness', 'Service', 'Product', 'FAQPage'].includes(x.type));

  const presentCount = siteWide.filter((x) => x.present).length;
  const coverageScore = Math.round((presentCount / Math.max(siteWide.length, 1)) * 100);
  const findings = modelRouting?.primary?.schemaFindings || [];
  const recommendedJsonLd = modelRouting?.advanced?.schemaRedesign?.recommendedJsonLd || null;

  return {
    coverageScore,
    status: coverageScore >= 75 ? 'ok' : coverageScore >= 40 ? 'warn' : 'fail',
    presentTypes,
    siteWideRequired: siteWide,
    businessCustom: business,
    findings: findings.slice(0, 8),
    recommendedJsonLd,
    note:
      presentTypes.length === 0
        ? 'JSON-LD 스키마가 감지되지 않았습니다. Organization/WebSite부터 주입하세요.'
        : `감지된 스키마 타입 ${presentTypes.length}개 · site-wide 커버리지 ${coverageScore}%`,
  };
}

function mergeKeywords(llmKeywords, ruleKeywords) {
  const pick = (key) =>
    uniqStrings([...(llmKeywords?.[key] || []), ...(ruleKeywords?.[key] || [])], key === 'lsi' ? 10 : 8);
  return {
    primary: pick('primary'),
    longTail: pick('longTail'),
    geoLocal: pick('geoLocal'),
    lsi: pick('lsi'),
  };
}

/**
 * @param {object} auditResult
 * @param {object|null} modelRouting
 */
function buildPrecisionAnalysis(auditResult, modelRouting = null) {
  const ruleKeywords = buildRuleBasedKeywords(auditResult);
  const llmKeywords = modelRouting?.primary?.keywordRecommendations || null;
  const keywords = mergeKeywords(llmKeywords, ruleKeywords);

  return {
    generatedAt: new Date().toISOString(),
    source: modelRouting ? 'model+rules' : 'rules',
    seoGeo: buildSeoGeoPrecision(auditResult, modelRouting),
    schema: buildSchemaPrecision(auditResult, modelRouting),
    keywords,
  };
}

module.exports = {
  buildPrecisionAnalysis,
  buildRuleBasedKeywords,
  buildSeoGeoPrecision,
  buildSchemaPrecision,
  SITE_WIDE_SCHEMA_TYPES,
  BUSINESS_SCHEMA_TYPES,
};
