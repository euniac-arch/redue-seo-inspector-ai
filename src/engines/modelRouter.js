/**
 * 모델 라우터 (Model Router)
 * -----------------------------------------------------------------------
 * SEO + GEO(Generative Engine Optimization) + Schema.org 진단을 위한
 * "가변적 모델 사용" 로직 (API 비용 최적화) + Multi-LLM 하이브리드
 *
 * 동작 방식:
 *   1) 1차 진단(기본 스캔): 항상 gpt-4o-mini.
 *   2) 2차 상세 분석(조건부): 역시 gpt-4o-mini 전담 (비용 최소화).
 *   3) 재검사(Re-diagnose): gpt-4o-mini + max_tokens 500.
 *   ※ SEO/GEO/Schema 코드 주입은 seoAutoGenerator(Claude Haiku) 전담.
 *   ※ 영업 제안서는 버튼 클릭 시에만 Claude Sonnet 호출.
 *
 * 구현 세부사항:
 *   - Structured Outputs(JSON 스키마 강제)를 사용해 응답 형식을 강제한다
 *     (파싱 실패/헛소리 방지). llmClient가 provider별로 동일한 스키마를
 *     OpenAI json_schema / Claude tool_choice 방식으로 각각 변환해 호출한다.
 *   - 프롬프트 캐싱(Prompt Caching) 적용을 위해, 매 호출마다 100% 동일한
 *     고정 가이드라인 텍스트를 system 메시지 "상단"에 그대로 배치하고,
 *     가변적인 사이트 데이터는 전부 user 메시지에만 넣는다.
 *     -> OpenAI는 요청 프리픽스가 이전 호출과 동일하면(최소 1024 토큰 이상)
 *        자동으로 캐시된 토큰에 대해 할인 요금을 적용한다. system 메시지를
 *        절대 변형하지 않아야 캐시 히트율이 유지된다.
 */

const { getLlmClient, TASKS, DEFAULT_OPENAI_MODEL } = require('./llmClient');

// 비용 최적화: 진단/재검사는 전부 gpt-4o-mini 전담
const PRIMARY_MODEL = process.env.OPENAI_MODEL_PRIMARY || DEFAULT_OPENAI_MODEL;
const REDIAGNOSE_MAX_TOKENS = 500;
const PRIMARY_MAX_TOKENS = 1200;

/**
 * 고정 가이드라인 (Prompt Caching 대상)
 * 이 문자열은 1차/2차 호출 모두에서 절대 변경 없이 system 메시지 상단에
 * 그대로 재사용된다. 사이트별 가변 데이터는 절대 포함하지 않는다.
 */
const SYSTEM_GUIDELINES = `당신은 REDUE AI SEO & GEO 진단 시스템의 핵심 분석 엔진입니다.
검색엔진 최적화(SEO), 생성형 AI 검색 최적화(GEO, Generative Engine Optimization),
Schema.org 구조화 데이터를 통합적으로 평가하는 전문가로서 행동하세요.

# 평가 범위
1. SEO: title/meta description 품질, heading 구조(H1~H6), canonical, OpenGraph/Twitter 카드,
   콘텐츠의 검색 의도 부합도.
2. GEO (Generative Engine Optimization): ChatGPT, Perplexity, Gemini 등 생성형 AI 검색이
   해당 페이지를 인용(citation)하거나 추천하기 쉬운 구조인지 여부. 저자/기관 정보, FAQ 패턴,
   명확한 사실 진술, AI 크롤러(GPTBot 등) 접근 허용 여부를 포함.
3. Schema.org: JSON-LD 구조화 데이터의 타입 적합성, 필수 필드 누락, 문법 오류, 리치 결과
   자격 여부(Organization, WebSite, Product, FAQPage, BreadcrumbList, Article 등).
4. 상위노출 키워드: Primary / Long-tail / GEO Local / LSI 연관어를 실제 페이지 맥락에 맞게 제안.

# 카테고리 가중치 (참고용, 종합점수 산정 기준과 동일)
보안 15% / Meta·콘텐츠 25% / Schema 20% / 성능 20% / GEO(AI Visibility) 20%

# 복잡도 판단 기준 (2차 심층 분석 필요 여부)
아래 3개 조건을 검토하고 각각 true/false로 판단하세요:
  - schemaRedesignNeeded: Schema.org 오류/누락이 심각하여 단순 필드 추가로 해결되지 않고
    구조 자체를 재설계해야 하는 경우 true.
  - geoStrategyOverhaulNeeded: 페이지 구조(정보 계층, FAQ 부재, 저자/기관 신호 부재 등)가
    복잡하거나 부실하여 GEO 최적화 전략을 처음부터 다시 세워야 하는 경우 true.
  - longformRewriteNeeded: title/description/본문 등 SEO 텍스트 및 메타데이터를 부분 수정이
    아닌 대대적인 롱폼 라이팅/재작성으로 개선해야 하는 경우 true.
추가로 deepDiveRecommended 필드에는, 위 3개 중 2개 미만이 true여도 종합적으로 볼 때
심층 분석(고급 모델 재호출)이 필요하다고 판단되면 true를 반환하세요.

# 키워드 추천 규칙
- primary: 브랜드·핵심 서비스·검색 의도 메인 키워드
- longTail: 구매/상담/견적 등 전환 의도가 담긴 롱테일
- geoLocal: 지역명·로컬 의도가 포함된 키워드 (지역 정보가 없으면 일반 로컬 패턴으로 제안)
- lsi: 동의어·연관 검색어 파이프라인 (Primary를 보강하는 주변어)

# 출력 규칙
- 모든 서술형 텍스트는 한국어로 작성합니다.
- 제공된 데이터에 근거해서만 판단하고, 근거 없는 내용(존재하지 않는 URL, 임의의 통계 등)을
  생성하지 마세요.
- 간결하되 실행 가능한(actionable) 조언을 제공하세요.
- 응답은 반드시 지정된 JSON 스키마 형식을 따르세요. 스키마 외 텍스트를 추가하지 마세요.`;

// ---------------------------------------------------------------------------
// Structured Outputs (JSON Schema, strict mode)
// ---------------------------------------------------------------------------

const FINDING_ITEM_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['finding', 'severity', 'recommendation'],
  properties: {
    finding: { type: 'string', description: '발견된 사실/문제 (한국어)' },
    severity: { type: 'string', enum: ['LOW', 'MEDIUM', 'HIGH'] },
    recommendation: { type: 'string', description: '구체적인 개선 방법 (한국어)' },
  },
};

const KEYWORD_LIST_SCHEMA = {
  type: 'array',
  items: { type: 'string' },
  description: '한국어 키워드 문자열 배열',
};

const PRIMARY_RESPONSE_SCHEMA = {
  name: 'seo_geo_schema_primary_diagnosis',
  strict: true,
  schema: {
    type: 'object',
    additionalProperties: false,
    required: [
      'overallAssessment',
      'seoFindings',
      'geoFindings',
      'schemaFindings',
      'keywordRecommendations',
      'complexityFlags',
      'needsAdvancedAnalysis',
      'advancedFocusAreas',
    ],
    properties: {
      overallAssessment: {
        type: 'string',
        description: '전체 진단 총평 (한국어 3~4문장)',
      },
      seoFindings: { type: 'array', items: FINDING_ITEM_SCHEMA },
      geoFindings: { type: 'array', items: FINDING_ITEM_SCHEMA },
      schemaFindings: { type: 'array', items: FINDING_ITEM_SCHEMA },
      keywordRecommendations: {
        type: 'object',
        additionalProperties: false,
        required: ['primary', 'longTail', 'geoLocal', 'lsi'],
        properties: {
          primary: {
            ...KEYWORD_LIST_SCHEMA,
            description: '메인 타겟 키워드 (Primary Keywords) 3~8개',
          },
          longTail: {
            ...KEYWORD_LIST_SCHEMA,
            description: '구매 전환용 롱테일 키워드 3~8개',
          },
          geoLocal: {
            ...KEYWORD_LIST_SCHEMA,
            description: '지역/로컬 타겟 키워드 (GEO Local) 3~8개',
          },
          lsi: {
            ...KEYWORD_LIST_SCHEMA,
            description: 'LSI 연관 검색어 파이프라인 제안 4~10개',
          },
        },
      },
      complexityFlags: {
        type: 'object',
        additionalProperties: false,
        required: [
          'schemaRedesignNeeded',
          'geoStrategyOverhaulNeeded',
          'longformRewriteNeeded',
          'deepDiveRecommended',
          'reasoning',
        ],
        properties: {
          schemaRedesignNeeded: { type: 'boolean' },
          geoStrategyOverhaulNeeded: { type: 'boolean' },
          longformRewriteNeeded: { type: 'boolean' },
          deepDiveRecommended: { type: 'boolean' },
          reasoning: { type: 'string', description: '판단 근거 (한국어 1~2문장)' },
        },
      },
      needsAdvancedAnalysis: {
        type: 'boolean',
        description: '모델 자체 판단으로 2차 상세 분석이 필요한지 여부',
      },
      advancedFocusAreas: {
        type: 'array',
        items: { type: 'string', enum: ['schema', 'geo', 'content'] },
        description: '심층 분석이 필요한 영역 목록 (필요 없으면 빈 배열)',
      },
    },
  },
};

const ADVANCED_RESPONSE_SCHEMA = {
  name: 'seo_geo_schema_advanced_diagnosis',
  strict: true,
  schema: {
    type: 'object',
    additionalProperties: false,
    required: ['executiveSummary', 'schemaRedesign', 'geoStrategy', 'longformContent'],
    properties: {
      executiveSummary: { type: 'string', description: '심층 분석 종합 요약 (한국어)' },
      schemaRedesign: {
        type: ['object', 'null'],
        additionalProperties: false,
        required: ['diagnosis', 'recommendedJsonLd', 'implementationNotes'],
        properties: {
          diagnosis: { type: 'string', description: 'Schema.org 문제 진단' },
          recommendedJsonLd: {
            type: 'string',
            description: '<script type="application/ld+json"> 안에 넣을 개선된 JSON-LD 코드 (문자열)',
          },
          implementationNotes: { type: 'string', description: '적용 시 주의사항' },
        },
      },
      geoStrategy: {
        type: ['object', 'null'],
        additionalProperties: false,
        required: ['diagnosis', 'strategy', 'actionItems'],
        properties: {
          diagnosis: { type: 'string', description: 'GEO(생성형 AI 검색 노출) 문제 진단' },
          strategy: { type: 'string', description: '재수립된 GEO 최적화 전략' },
          actionItems: { type: 'array', items: { type: 'string' } },
        },
      },
      longformContent: {
        type: ['object', 'null'],
        additionalProperties: false,
        required: ['diagnosis', 'improvedTitle', 'improvedMetaDescription', 'contentDraft'],
        properties: {
          diagnosis: { type: 'string', description: 'SEO 텍스트/메타데이터 문제 진단' },
          improvedTitle: { type: 'string', description: '개선된 title 태그 (30~60자)' },
          improvedMetaDescription: { type: 'string', description: '개선된 meta description (80~160자)' },
          contentDraft: { type: 'string', description: '롱폼 개선 초안 (핵심 문단 또는 개요)' },
        },
      },
    },
  },
};

// ---------------------------------------------------------------------------
// Low-level LLM 호출 (Structured Outputs, Multi-LLM 하이브리드 + 자동 폴백)
// ---------------------------------------------------------------------------

/**
 * @param {object} params
 * @param {string} params.task - llmClient.TASKS 값 (provider 라우팅 기준)
 * @param {string} [params.openaiModel] - task가 openai로 라우팅될 때 사용할 모델
 * @param {string} [params.claudeModel] - task가 claude로 라우팅될 때 사용할 모델
 */
async function callStructured({ task, openaiModel, claudeModel, useAdvancedClaude, systemPrompt, userPrompt, responseSchema, maxTokens = 1200 }) {
  const client = getLlmClient();
  // 고정 가이드라인(system)을 항상 첫 메시지·동일 문자열로 유지해야
  // 프롬프트 캐싱이 적용된다. 가변 데이터는 user 메시지에만 넣는다.
  const { data, provider, usedFallback } = await client.generateStructured({
    task,
    openaiModel,
    claudeModel,
    useAdvancedClaude,
    systemPrompt,
    userPrompt,
    responseSchema,
    maxTokens,
  });
  return { result: data, provider, usedFallback };
}

// ---------------------------------------------------------------------------
// 사이트 데이터 -> 프롬프트 직렬화
// ---------------------------------------------------------------------------

function truncate(value, max) {
  const str = typeof value === 'string' ? value : JSON.stringify(value);
  return str.length > max ? `${str.slice(0, max)}\n... (truncated)` : str;
}

function serializeSiteData(siteData) {
  const safe = {
    url: siteData.url || siteData.targetUrl,
    cmsType: siteData.cmsType || 'UNKNOWN',
    title: siteData.title,
    metaDescription: siteData.metaDescription,
    canonical: siteData.canonical,
    h1Count: siteData.h1Count,
    headings: (siteData.headings || []).slice(0, 12),
    openGraph: siteData.openGraph
      ? { title: siteData.openGraph.title, description: siteData.openGraph.description }
      : undefined,
    schemaTypes: Array.isArray(siteData.schemas)
      ? siteData.schemas.map((s) => s['@type'] || s.type).filter(Boolean).slice(0, 12)
      : siteData.existingSchemaTypes || [],
    geoSignals: siteData.geoSignals,
    ruleBasedIssues: (siteData.ruleBasedIssues || []).slice(0, 20).map((i) => ({
      code: i.code,
      severity: i.severity,
      title: i.title,
    })),
    ruleBasedScores: siteData.ruleBasedScores,
  };
  return truncate(safe, 2500);
}

function buildPrimaryUserPrompt(siteData) {
  return `아래는 SEO/GEO/Schema.org 자동 진단 대상 사이트의 데이터입니다. (JSON)

${serializeSiteData(siteData)}

위 데이터를 기반으로 1차 진단을 수행하고, 지정된 스키마 형식으로만 응답하세요.`;
}

function buildAdvancedUserPrompt(siteData, primaryResult, focusAreas) {
  return `아래는 1차 진단(gpt-4o-mini)에서 심층 분석이 필요하다고 판단된 사이트입니다.
이번에는 "심층 분석이 필요한 영역"에 한해서만 상세 개선안을 작성하세요.
필요하지 않은 영역의 필드는 null로 반환하세요.

## 심층 분석 필요 영역
${JSON.stringify(focusAreas)}

## 1차 진단 결과 (참고용)
${truncate(primaryResult, 3000)}

## 사이트 원본 데이터 (JSON)
${serializeSiteData(siteData)}

focusAreas에 "schema"가 포함된 경우에만 schemaRedesign을 작성하고,
"geo"가 포함된 경우에만 geoStrategy를, "content"가 포함된 경우에만
longformContent를 작성하세요. 그 외 필드는 null로 반환하세요.`;
}

// ---------------------------------------------------------------------------
// 1차 진단 (기본 스캔) - 항상 gpt-4o-mini
// ---------------------------------------------------------------------------

async function runPrimaryScan(siteData, { maxTokens = PRIMARY_MAX_TOKENS } = {}) {
  const { result, provider } = await callStructured({
    task: TASKS.PRIMARY_SCAN,
    openaiModel: PRIMARY_MODEL,
    systemPrompt: SYSTEM_GUIDELINES,
    userPrompt: buildPrimaryUserPrompt(siteData),
    responseSchema: PRIMARY_RESPONSE_SCHEMA,
    maxTokens,
  });

  const flags = result.complexityFlags || {};
  const trueFlagCount = [
    flags.schemaRedesignNeeded,
    flags.geoStrategyOverhaulNeeded,
    flags.longformRewriteNeeded,
  ].filter(Boolean).length;

  // 최종 규칙: 3개 조건 중 2개 이상 true, 또는 모델이 스스로 심층 분석이
  // 필요하다고 판단(deepDiveRecommended / needsAdvancedAnalysis)한 경우 true.
  const needsAdvancedAnalysis =
    trueFlagCount >= 2 || Boolean(flags.deepDiveRecommended) || Boolean(result.needsAdvancedAnalysis);

  let advancedFocusAreas = Array.isArray(result.advancedFocusAreas) ? result.advancedFocusAreas : [];
  if (needsAdvancedAnalysis && advancedFocusAreas.length === 0) {
    // 모델이 focusAreas를 비워뒀지만 플래그상 필요한 경우, 플래그 기준으로 보정
    if (flags.schemaRedesignNeeded) advancedFocusAreas.push('schema');
    if (flags.geoStrategyOverhaulNeeded) advancedFocusAreas.push('geo');
    if (flags.longformRewriteNeeded) advancedFocusAreas.push('content');
    if (advancedFocusAreas.length === 0) advancedFocusAreas = ['schema', 'geo', 'content'];
  }

  return {
    ...result,
    needsAdvancedAnalysis,
    advancedFocusAreas,
    keywordRecommendations: result.keywordRecommendations || {
      primary: [],
      longTail: [],
      geoLocal: [],
      lsi: [],
    },
    provider,
    model: PRIMARY_MODEL,
  };
}

// ---------------------------------------------------------------------------
// 2차 상세 분석 (조건부 실행) - 고난도 영역에 한해서만 gpt-4o
// ---------------------------------------------------------------------------

async function runAdvancedScan(siteData, primaryResult) {
  const focusAreas = primaryResult.advancedFocusAreas?.length
    ? primaryResult.advancedFocusAreas
    : ['schema', 'geo', 'content'];

  // 사이트 기술 진단 2차도 gpt-4o-mini 전담 (Claude는 코드 주입·제안서만)
  const { result, provider, usedFallback } = await callStructured({
    task: TASKS.PRIMARY_SCAN,
    openaiModel: PRIMARY_MODEL,
    systemPrompt: SYSTEM_GUIDELINES,
    userPrompt: buildAdvancedUserPrompt(siteData, primaryResult, focusAreas),
    responseSchema: ADVANCED_RESPONSE_SCHEMA,
    maxTokens: PRIMARY_MAX_TOKENS,
  });

  return {
    ...result,
    focusAreas,
    task: TASKS.PRIMARY_SCAN,
    provider,
    usedFallback,
    model: PRIMARY_MODEL,
  };
}

// ---------------------------------------------------------------------------
// 최상위 오케스트레이터
// ---------------------------------------------------------------------------

/**
 * @param {object} siteData - HTML/Meta/Schema/GEO 정보를 담은 사이트 데이터
 * @param {{ rediagnose?: boolean }} [options] - rediagnose=true 시 max_tokens 500 경량 검증
 * @returns {Promise<{modelUsage: object, primary: object, advanced: object|null}>}
 */
async function runModelRoutedDiagnosis(siteData, options = {}) {
  const isRediagnose = Boolean(options.rediagnose || options.rescan || siteData?.rediagnose);
  const primary = await runPrimaryScan(siteData, {
    maxTokens: isRediagnose ? REDIAGNOSE_MAX_TOKENS : PRIMARY_MAX_TOKENS,
  });

  let advanced = null;
  // 재검사는 1차 mini만 — 2차 호출 생략으로 토큰 추가 절감
  if (!isRediagnose && primary.needsAdvancedAnalysis) {
    advanced = await runAdvancedScan(siteData, primary);
  }

  return {
    modelUsage: {
      primaryModel: PRIMARY_MODEL,
      primaryProvider: primary.provider || 'openai',
      advancedModel: advanced ? PRIMARY_MODEL : null,
      advancedProvider: advanced ? advanced.provider : null,
      advancedUsedFallback: advanced ? Boolean(advanced.usedFallback) : false,
      needsAdvancedAnalysis: Boolean(primary.needsAdvancedAnalysis),
      complexityFlags: primary.complexityFlags,
      advancedFocusAreas: advanced ? advanced.focusAreas : [],
      rediagnose: isRediagnose,
      maxTokens: isRediagnose ? REDIAGNOSE_MAX_TOKENS : PRIMARY_MAX_TOKENS,
    },
    primary,
    advanced,
  };
}

module.exports = {
  runModelRoutedDiagnosis,
  runPrimaryScan,
  runAdvancedScan,
  callStructured,
  PRIMARY_MODEL,
  REDIAGNOSE_MAX_TOKENS,
  PRIMARY_MAX_TOKENS,
  SYSTEM_GUIDELINES,
  PRIMARY_RESPONSE_SCHEMA,
  ADVANCED_RESPONSE_SCHEMA,
};
