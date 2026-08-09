/**
 * 업로드 파일 자동 주입용 SEO/GEO/Schema.org 생성기.
 * llmClient(Multi-LLM 하이브리드)를 사용해 모델 라우팅 원칙을 재사용한다:
 *   1차: 항상 gpt-4o-mini(OpenAI)로 누락 요소를 채우기 위한 값을 생성 (대량/단순 작업, 비용 절감).
 *   2차(조건부): SEO/GEO/Schema 핵심 코드 주입은 Claude Haiku 전담.
 *     - claude-haiku-4-5 (구 claude-3-5-haiku dated ID는 404 → 자동 정규화)
 *     - 404/500 시 gpt-4o-mini 자동 폴백
 *
 * Head Slicing: 소스 전체 대신 <head>/상단 레이아웃(최대 1500자)만 LLM에 전달.
 * 출력: 1차 max_tokens 1500 / 주입 max_tokens 2000 / 재검사 500.
 *
 * 중요: 1단계 URL 진단(auditResult)이 있으면 업로드 파일 문법만으로 "수정 불필요"를
 * 판단하지 않고, 진단된 누락 스키마·메타를 반드시 제안한다.
 */

const {
  getLlmClient,
  TASKS,
  DEFAULT_OPENAI_MODEL,
  DEFAULT_CLAUDE_MODEL,
} = require('./llmClient');
const { buildUnifiedSchemaGraph } = require('./seoHeadRewriter');
const { sliceHeadRegion, HEAD_SLICE_MAX_CHARS } = require('./smartLayoutDetector');

/** 1차 스캔 OpenAI max_tokens (토큰 과다 소비 방지) */
const PRIMARY_MAX_TOKENS = Math.min(
  2000,
  Math.max(1500, Number(process.env.LLM_PRIMARY_MAX_TOKENS) || 1500)
);

/** 코드 주입 단계 Claude/OpenAI max_tokens — 고정 2000 */
const INJECT_MAX_TOKENS = Number(process.env.LLM_INJECT_MAX_TOKENS) || 2000;

const PRIMARY_MODEL = process.env.OPENAI_MODEL_PRIMARY || DEFAULT_OPENAI_MODEL;

/** complexityFlags -> 2차 심층 생성에 사용할 llmClient task 결정 (schema > content > geo 우선) */
function resolveAdvancedTask(flags = {}) {
  if (flags.schemaComplex) return TASKS.SCHEMA_INJECTION;
  if (flags.contentComplex) return TASKS.SEO_COPYWRITING;
  if (flags.geoComplex) return TASKS.GEO_STRATEGY;
  return TASKS.SCHEMA_INJECTION;
}

const INJECT_SYSTEM_GUIDELINES = `너는 소스 코드 복원기가 아니다.
너는 REDUE AI SEO & GEO SCHEMA 전문 코드 주입기(Code Injector)다.

역할: 1단계 URL 진단(auditResult)과 업로드된 소스를 보고, 누락된 SEO/GEO JSON-LD·메타데이터 값을 제안한다.
시스템은 그 값을 기존 소스에 삽입(Inject)/병합(Merge)한다. 너는 전체 파일을 다시 쓰지 않는다.

# 절대 규칙 — 주입 강제화
1. 파일이 문법적으로 정상이고 깨진 부분이 없어도, JSON-LD(<Script id="redue-schema-jsonld"...>)나
   완전한 SEO 메타(Canonical, OpenGraph, Twitter)가 없으면 무조건 '주입 대상'이다.
2. "복원이 필요 없다", "원본 유지", "문법이 올바르다", "이슈 없음", "수정 필요 없음"을
   이유로 주입을 스킵하거나 설명문을 출력하는 행위를 완전히 금지한다.
3. auditResult의 FAIL/WARN·누락 스키마를 최우선으로 반영한다.

# 절대 규칙 — Strict Preservation (기존 코드 100% 보존)
1. Import(next-auth, next-intl, components 등), 서버 로직(getServerSession, getLocale 등),
   JSX 헤더/네비게이션/Provider/children UI를 단 하나도 삭제·변형·재작성하지 마라.
2. 기존 generateMetadata가 있으면 alternates.canonical / openGraph / twitter 만 Extend/Merge 한다.
3. 전체 .tsx 소스·더미 RootLayout·설명 문단·마크다운 펜스를 절대 반환하지 마라.
4. url/@id/logo/sameAs/image/contactPoint/address/telephone/email 필드는 채우지 마라.
5. 텍스트는 한국어, title 30~60자, description 80~160자를 목표로 한다.

# 출력 규칙
- 설명·서론·마크다운·전체 소스 없이, 지정 JSON 스키마로만 즉시 응답한다.
- suggestedSchemas.jsonLd는 유효한 JSON 객체 문자열이어야 한다.`;

const SCHEMA_SUGGESTION_ITEM = {
  type: 'object',
  additionalProperties: false,
  required: ['type', 'jsonLd'],
  properties: {
    type: {
      type: 'string',
      description: 'Schema.org @type (예: Organization, WebSite, FAQPage, Article, Product, BreadcrumbList)',
    },
    jsonLd: {
      type: 'string',
      description: '해당 타입의 JSON-LD 객체 전체를 나타내는 유효한 JSON 문자열',
    },
  },
};

const META_SUGGESTION_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['title', 'description', 'ogTitle', 'ogDescription', 'twitterTitle', 'twitterDescription'],
  properties: {
    title: { type: ['string', 'null'], description: '누락 시 제안할 title (필요 없으면 null)' },
    description: { type: ['string', 'null'] },
    ogTitle: { type: ['string', 'null'] },
    ogDescription: { type: ['string', 'null'] },
    twitterTitle: { type: ['string', 'null'] },
    twitterDescription: { type: ['string', 'null'] },
  },
};

const PRIMARY_GEN_SCHEMA = {
  name: 'seo_auto_inject_primary',
  strict: true,
  schema: {
    type: 'object',
    additionalProperties: false,
    required: ['metaSuggestions', 'suggestedSchemas', 'complexityFlags', 'needsAdvancedAnalysis'],
    properties: {
      metaSuggestions: META_SUGGESTION_SCHEMA,
      suggestedSchemas: { type: 'array', items: SCHEMA_SUGGESTION_ITEM },
      complexityFlags: {
        type: 'object',
        additionalProperties: false,
        required: ['schemaComplex', 'geoComplex', 'contentComplex', 'deepDiveRecommended', 'reasoning'],
        properties: {
          schemaComplex: { type: 'boolean' },
          geoComplex: { type: 'boolean' },
          contentComplex: { type: 'boolean' },
          deepDiveRecommended: { type: 'boolean' },
          reasoning: { type: 'string' },
        },
      },
      needsAdvancedAnalysis: { type: 'boolean' },
    },
  },
};

const ADVANCED_GEN_SCHEMA = {
  name: 'seo_auto_inject_advanced',
  strict: true,
  schema: {
    type: 'object',
    additionalProperties: false,
    required: ['metaSuggestions', 'suggestedSchemas', 'geoStrategyNotes'],
    properties: {
      metaSuggestions: META_SUGGESTION_SCHEMA,
      suggestedSchemas: { type: 'array', items: SCHEMA_SUGGESTION_ITEM },
      geoStrategyNotes: {
        type: 'string',
        description: '생성형 AI 검색(ChatGPT/Perplexity 등) 노출을 위한 추가 권고사항 (한국어)',
      },
    },
  },
};

function truncate(value, max) {
  const str = typeof value === 'string' ? value : JSON.stringify(value);
  return str.length > max ? `${str.slice(0, max)}\n... (truncated)` : str;
}

function describeExisting(analysis) {
  const headSlice =
    analysis.headSlice ||
    sliceHeadRegion(
      analysis.rawHtml || analysis.headHtml || analysis.bodyTextSample || '',
      HEAD_SLICE_MAX_CHARS
    );

  return {
    filename: analysis.filename,
    titlePresent: Boolean(analysis.title),
    title: analysis.title || null,
    descriptionPresent: Boolean(analysis.description),
    description: analysis.description || null,
    canonical: analysis.canonical || null,
    lang: analysis.lang || null,
    h1Count: analysis.h1Count,
    headings: (analysis.headings || []).slice(0, 8),
    existingSchemaTypes: analysis.existingSchemaTypes,
    openGraph: {
      title: analysis.openGraph?.title || null,
      description: analysis.openGraph?.description || null,
    },
    twitter: {
      title: analysis.twitter?.title || null,
      description: analysis.twitter?.description || null,
    },
    hasFaqPattern: analysis.hasFaqPattern,
    hasMetadataExport: Boolean(analysis.hasMetadataExport),
    // 전체 소스 대신 head/상단 레이아웃 슬라이스만 전달 (입력 토큰 80%+ 절감)
    headSlice: truncate(headSlice, HEAD_SLICE_MAX_CHARS),
    bodyTextSample: truncate(analysis.bodyTextSample || '', 400),
  };
}

/**
 * 1단계 URL 진단(auditResult) + 이슈 목록을 LLM 프롬프트용으로 압축한다.
 */
function summarizeAuditResultForPrompt(auditResult = null, auditIssues = null) {
  if (!auditResult && (!auditIssues || auditIssues.length === 0)) return null;

  const parsed = auditResult?.parsed || auditResult || {};
  const issues = (auditIssues || auditResult?.issues || [])
    .filter((i) => i && i.severity !== 'PASS')
    .slice(0, 24)
    .map((i) => ({
      code: i.code,
      severity: i.severity,
      title: i.title,
      description: i.description || null,
      suggestedFix: i.suggestedFix || null,
    }));

  const schemaTypes = [];
  const schemas = parsed.schemas || parsed.schema || [];
  for (const s of Array.isArray(schemas) ? schemas : []) {
    const t = s?.['@type'] || s?.type;
    if (t) schemaTypes.push(Array.isArray(t) ? t[0] : t);
  }

  const missingSchemas =
    parsed.missingSchemas ||
    parsed.recommendedSchemas ||
    issues.filter((i) => /^SCHEMA_/i.test(i.code || '')).map((i) => i.code);

  return {
    targetUrl: auditResult?.targetUrl || parsed.url || null,
    title: parsed.title || null,
    description: parsed.description || null,
    keywords: parsed.keywords || parsed.metaKeywords || null,
    openGraph: parsed.openGraph || null,
    twitter: parsed.twitter || null,
    existingSchemaTypes: schemaTypes.slice(0, 12),
    missingSchemas: Array.isArray(missingSchemas) ? missingSchemas.slice(0, 12) : missingSchemas,
    recommendedJsonLd: parsed.recommendedJsonLd || parsed.suggestedJsonLd || null,
    issueCount: issues.length,
    failCount: issues.filter((i) => i.severity === 'FAIL').length,
    issues,
  };
}

function buildPrimaryPrompt(analysis, auditSummary = null) {
  const hasAudit = Boolean(auditSummary && (auditSummary.issueCount > 0 || auditSummary.targetUrl));
  const auditBlock = hasAudit
    ? `## 1단계 URL 진단 auditResult (필수 컨텍스트 — 이 진단이 우선)
${truncate(auditSummary, 2200)}

위 진단에서 누락/FAIL/WARN으로 표시된 스키마·메타·OG·Twitter는 소스에 비슷해 보여도 반드시 보완 값을 제안하세요.
"복원 불필요" / "수정 필요 없음" / null-only 응답은 금지입니다.`
    : `## 1단계 URL 진단
(auditResult 없음 — 업로드 소스 기준으로 누락 SEO/GEO/Schema를 제안하세요.
 문법 정상이어도 JSON-LD/완전 메타 누락이면 주입 대상입니다.)`;

  return `너는 코드 복원기가 아니라 SEO/GEO JSON-LD·메타 코드 주입기다.
아래는 주입 대상이다. 전체 소스를 반환하지 말고 값만 JSON으로 제안하라.

${auditBlock}

## 업로드된 소스 상태
needsSchemaInject: ${Boolean(analysis.needsSchemaInject)}
needsMetaInject: ${Boolean(analysis.needsMetaInject)}
${truncate(describeExisting(analysis), 2200)}

auditResult 누락 항목은 Present=true여도 값을 제안하세요.
설명·서론 없이 JSON 스키마로만 즉시 응답하세요.`;
}

function buildAdvancedPrompt(analysis, primaryResult, auditSummary = null) {
  const hasAudit = Boolean(auditSummary && (auditSummary.issueCount > 0 || auditSummary.targetUrl));
  return `1차 생성 이후 심층 주입 값이 필요합니다.
전체 소스 파일을 반환하지 마세요. metaSuggestions + suggestedSchemas 값만 JSON으로 반환하세요.
기존 Import/RootLayout/JSX/UI는 시스템이 100% 보존한 채 값만 병합합니다.
${hasAudit ? 'auditResult 진단을 최우선으로 반영하세요.\n' : ''}
## 1단계 URL 진단 auditResult
${truncate(auditSummary || { note: '없음' }, 1800)}

## 페이지 head/상단 레이아웃 (슬라이스 — 참고용, 재작성 금지)
${truncate(describeExisting(analysis), 2000)}

## 1차 생성 결과 (참고용)
${truncate(primaryResult, 1200)}`;
}

// LLM은 실제 도메인/연락처를 알 수 없으므로 이 필드들은 절대 신뢰하지 않고 항상 제거한다.
// URL/식별자/연락처 등은 호출자가 baseUrl로 넘긴 "진짜" 값으로만 코드 레벨에서 채운다
// (autoInjectHead.js). 프롬프트 지시만으로는 모델의 URL 환각(hallucination)을 막을 수 없다.
const UNTRUSTED_SCHEMA_FIELDS = ['url', '@id', 'logo', 'sameAs', 'image', 'contactPoint', 'address', 'telephone', 'email'];

function sanitizeSchemaObject(obj) {
  if (!obj || typeof obj !== 'object') return obj;
  const clean = { ...obj };
  for (const field of UNTRUSTED_SCHEMA_FIELDS) delete clean[field];
  return clean;
}

function pickNonNull(obj = {}) {
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== null && v !== undefined && v !== '') out[k] = v;
  }
  return out;
}

/**
 * 1차(OpenAI mini) -> 2차(Claude Haiku SEO/GEO/Schema 주입, 실패 시 gpt-4o-mini 폴백).
 * OpenAI/Claude 키가 모두 없으면 null을 반환하고, 호출자는 buildFallbackSuggestions로 대체해야 한다.
 * @param {object} analysis
 * @param {{
 *   skipAdvanced?: boolean,
 *   forceInjectPass?: boolean,
 *   auditResult?: object|null,
 *   auditIssues?: array|null,
 *   injectMaxTokens?: number
 * }} [options]
 *   - skipAdvanced=true: 2차 Claude 호출 생략(속도 우선)
 *   - forceInjectPass=true: 복잡도 플래그와 무관하게 Haiku 주입 패스 강제(로컬/FTP 단독 패치)
 *   - auditResult / auditIssues: 1단계 URL 진단 컨텍스트 (프롬프트 필수 전달)
 */
async function generateSeoTags(analysis, options = {}) {
  const client = getLlmClient();
  if (client.availableProviders().length === 0) return null;

  const auditSummary = summarizeAuditResultForPrompt(
    options.auditResult || options.auditContext || null,
    options.auditIssues || null
  );
  const hasAuditContext = Boolean(
    auditSummary && (auditSummary.issueCount > 0 || auditSummary.targetUrl || auditSummary.missingSchemas)
  );

  const { data: primary } = await client.generateStructured({
    task: TASKS.PRIMARY_SCAN,
    openaiModel: PRIMARY_MODEL,
    systemPrompt: INJECT_SYSTEM_GUIDELINES,
    userPrompt: buildPrimaryPrompt(analysis, auditSummary),
    responseSchema: PRIMARY_GEN_SCHEMA,
    maxTokens: PRIMARY_MAX_TOKENS,
  });

  const flags = primary.complexityFlags || {};
  const trueCount = [flags.schemaComplex, flags.geoComplex, flags.contentComplex].filter(Boolean).length;
  const needsAdvancedAnalysis =
    Boolean(options.forceInjectPass) ||
    hasAuditContext ||
    (!options.skipAdvanced &&
      (trueCount >= 2 || Boolean(flags.deepDiveRecommended) || Boolean(primary.needsAdvancedAnalysis)));

  let advanced = null;
  let advancedProvider = null;
  let advancedClaudeModel = null;
  let advancedOpenAiModel = null;
  if (needsAdvancedAnalysis) {
    // 코드 주입: max_tokens 2000 고정
    const injectMaxTokens = Number(options.injectMaxTokens) || INJECT_MAX_TOKENS;
    const task = options.forceInjectPass || hasAuditContext ? TASKS.SCHEMA_INJECTION : resolveAdvancedTask(flags);
    const res = await client.generateStructured({
      task,
      openaiModel: DEFAULT_OPENAI_MODEL,
      useAdvancedClaude: false,
      claudeModel: DEFAULT_CLAUDE_MODEL,
      systemPrompt: INJECT_SYSTEM_GUIDELINES,
      userPrompt: buildAdvancedPrompt(analysis, primary, auditSummary),
      responseSchema: ADVANCED_GEN_SCHEMA,
      maxTokens: injectMaxTokens,
    });
    advanced = res.data;
    advancedProvider = res.provider;
    advancedClaudeModel = res.claudeModel || DEFAULT_CLAUDE_MODEL;
    advancedOpenAiModel = res.openaiModel || DEFAULT_OPENAI_MODEL;
  }

  const parsedSchemas = [...(primary.suggestedSchemas || []), ...(advanced?.suggestedSchemas || [])]
    .map((s) => {
      try {
        return { type: s.type, jsonLd: sanitizeSchemaObject(JSON.parse(s.jsonLd)) };
      } catch {
        return null;
      }
    })
    .filter(Boolean);

  return {
    modelUsage: {
      primaryModel: PRIMARY_MODEL,
      advancedProvider,
      advancedModel: advanced
        ? advancedProvider === 'openai'
          ? advancedOpenAiModel || DEFAULT_OPENAI_MODEL
          : advancedClaudeModel || DEFAULT_CLAUDE_MODEL
        : null,
      defaultClaudeModel: DEFAULT_CLAUDE_MODEL,
      needsAdvancedAnalysis,
      complexityFlags: flags,
      skipAdvanced: Boolean(options.skipAdvanced),
      auditContextAttached: hasAuditContext,
    },
    meta: {
      ...primary.metaSuggestions,
      ...(advanced ? pickNonNull(advanced.metaSuggestions) : {}),
    },
    schemas: parsedSchemas,
    geoStrategyNotes: advanced?.geoStrategyNotes || null,
  };
}

/** OPENAI_API_KEY 미설정 시 규칙 기반 폴백 (비용 없이 기본 골격만 채움). */
function buildFallbackSuggestions(analysis, baseUrl = '') {
  let origin = '';
  if (baseUrl) {
    try {
      origin = new URL(baseUrl.includes('://') ? baseUrl : `https://${baseUrl}`).origin;
    } catch {
      origin = '';
    }
  }

  const name = analysis.title || '웹사이트';
  const description = analysis.description || `${name} 공식 페이지 - 자세한 내용을 확인해보세요.`;

  // baseUrl이 없으면 실제 도메인을 알 수 없으므로 URL/@id/logo를 지어내지 않고
  // (buildUnifiedSchemaGraph의 example.com 기본값을 피해) 이름/설명만 있는 최소 골격만 제안한다.
  const graphObjects = origin
    ? buildUnifiedSchemaGraph({ origin, name, description })['@graph']
    : [
        { '@type': 'WebSite', name, description, inLanguage: 'ko-KR' },
        { '@type': 'Organization', name },
      ];

  return {
    modelUsage: {
      primaryModel: null,
      advancedProvider: null,
      advancedModel: null,
      needsAdvancedAnalysis: false,
      complexityFlags: null,
    },
    meta: {
      title: analysis.title ? null : name,
      description: analysis.description ? null : description,
      ogTitle: null,
      ogDescription: null,
      twitterTitle: null,
      twitterDescription: null,
    },
    schemas: graphObjects.map((obj) => ({ type: obj['@type'], jsonLd: obj })),
    geoStrategyNotes: null,
    source: 'rule-based',
  };
}

module.exports = {
  generateSeoTags,
  buildFallbackSuggestions,
  summarizeAuditResultForPrompt,
  INJECT_SYSTEM_GUIDELINES,
  PRIMARY_GEN_SCHEMA,
  ADVANCED_GEN_SCHEMA,
  PRIMARY_MAX_TOKENS,
  INJECT_MAX_TOKENS,
};
