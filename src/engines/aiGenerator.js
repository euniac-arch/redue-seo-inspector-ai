/**
 * AI 설명 및 해결책 생성 엔진
 * Multi-LLM 하이브리드(llmClient: OpenAI + Claude, 자동 폴백) + 규칙 기반 폴백
 */

const { attachCmsCodesToIssues, buildPayloadData } = require('./cmsCodeGenerator');
const { getIssueSolutionGuide, formatSuggestedFixFromGuide } = require('./issueSolutionGuide');
const { runModelRoutedDiagnosis } = require('./modelRouter');
const { getLlmClient, TASKS } = require('./llmClient');
const { buildPrecisionAnalysis } = require('./precisionAnalysis');

const FALLBACK_IMPACTS = {
  CANONICAL_MISSING:
    '검색엔진이 중복 URL을 별개 페이지로 인식하여 SEO 점수가 분산될 수 있습니다.',
  META_DESC_MISSING:
    '검색 결과 스니펫이 자동 생성되어 클릭률(CTR)이 낮아질 수 있습니다.',
  TITLE_MISSING: '검색엔진이 페이지 주제를 파악하지 못해 노출 순위에 불리합니다.',
  SCHEMA_MISSING:
    '리치 결과 및 AI 검색엔진의 구조화된 인용(Citation) 기회를 놓칠 수 있습니다.',
  OG_INCOMPLETE:
    '소셜 미디어 공유 시 미리보기가 깨져 공유 전환율이 낮아집니다.',
  H1_MISSING: '페이지 주제 신호가 약해 SEO 및 접근성 점수에 불리합니다.',
  GPTBOT_BLOCKED:
    'ChatGPT 등 AI 검색엔진에서 사이트 콘텐츠가 인용·추천되지 않을 수 있습니다.',
  LCP_POOR: 'Core Web Vitals 불량으로 검색 순위 및 사용자 이탈률에 악영향을 줍니다.',
  NOT_HTTPS: '브라우저 보안 경고 및 검색엔진 신뢰도 하락이 발생합니다.',
};

const FALLBACK_FIXES = {
  CANONICAL_MISSING: 'head 영역에 절대 URL 형식의 canonical link 태그를 추가하세요.',
  META_DESC_MISSING: '80~160자 분량의 고유한 meta description을 작성하세요.',
  TITLE_MISSING: '30~60자 분량의 고유한 title 태그를 추가하세요.',
  SCHEMA_MISSING: 'Organization 또는 페이지 유형에 맞는 JSON-LD Schema를 추가하세요.',
  OG_INCOMPLETE: 'og:title, og:description, og:image, og:url 메타태그를 완성하세요.',
  H1_MISSING: '페이지당 H1 태그 1개를 콘텐츠 상단에 배치하세요.',
  GPTBOT_BLOCKED: 'robots.txt에서 GPTBot, ClaudeBot, PerplexityBot 허용 규칙을 추가하세요.',
};

function getAiProvider() {
  const configured = (process.env.AI_PROVIDER || 'auto').toLowerCase();
  if (configured === 'openai' && process.env.OPENAI_API_KEY) return 'openai';
  if (configured === 'claude' && process.env.ANTHROPIC_API_KEY) return 'claude';
  if (process.env.OPENAI_API_KEY) return 'openai';
  if (process.env.ANTHROPIC_API_KEY) return 'claude';
  return 'fallback';
}

/**
 * 이슈별 설명/총평 생성은 "대량의 단순 텍스트 생성" 작업이므로 llmClient의
 * BULK_EXTRACTION task(OpenAI gpt-4o-mini 우선, 비용 절감)로 라우팅한다.
 * 호출이 실패하면 llmClient가 자동으로 다른 provider(Claude)로 전환(Fallback)한다.
 * @returns {Promise<{text: string, provider: string}|null>}
 */
async function callLLM(systemPrompt, userPrompt) {
  const client = getLlmClient();
  if (client.availableProviders().length === 0) return null;
  const { text, provider } = await client.generateText({
    task: TASKS.BULK_EXTRACTION,
    systemPrompt,
    userPrompt,
    maxTokens: 800,
  });
  return { text, provider };
}

function parseJsonFromLLM(text) {
  const match = text.match(/\{[\s\S]*\}/);
  if (!match) return null;
  try {
    return JSON.parse(match[0]);
  } catch {
    return null;
  }
}

function getFallbackExplanation(issue, context) {
  const guide = getIssueSolutionGuide(issue.code, context.cmsType, issue);
  return {
    explanation: `${issue.title}. ${guide.summary}`.trim(),
    impactReason: issue.impactReason || guide.impact || FALLBACK_IMPACTS[issue.code] || '검색엔진 최적화 및 사용자 경험에 부정적 영향을 줄 수 있습니다.',
    suggestedFix:
      issue.suggestedFix ||
      formatSuggestedFixFromGuide(guide) ||
      FALLBACK_FIXES[issue.code] ||
      '해당 SEO 항목을 점검하고 표준 가이드라인에 맞게 수정하세요.',
    solutionGuide: guide,
    source: 'rule-based',
  };
}

async function enrichIssueWithAI(issue, context) {
  const fallback = getFallbackExplanation(issue, context);
  if (getAiProvider() === 'fallback') return fallback;

  const prompt = `당신은 SEO 전문가입니다. 아래 진단 이슈에 대해 한국어로 간결하게 답변하세요.

대상 URL: ${context.targetUrl}
CMS: ${context.cmsType || 'UNKNOWN'}
이슈 코드: ${issue.code}
심각도: ${issue.severity}
제목: ${issue.title}
설명: ${issue.description || '없음'}

JSON 형식으로만 응답:
{
  "explanation": "2~3문장의 문제 설명",
  "impactReason": "검색엔진/AI 검색에 미치는 영향",
  "suggestedFix": "구체적인 해결 방법"
}`;

  try {
    const result = await callLLM(
      'SEO 및 GEO(Generative Engine Optimization) 전문가. JSON만 출력.',
      prompt
    );
    if (!result) return fallback;
    const { text: raw, provider } = result;

    const parsed = parseJsonFromLLM(raw);
    if (!parsed) return { ...fallback, explanation: raw || fallback.explanation, source: provider };

    return {
      explanation: parsed.explanation || fallback.explanation,
      impactReason: parsed.impactReason || fallback.impactReason,
      suggestedFix: parsed.suggestedFix || fallback.suggestedFix,
      solutionGuide: fallback.solutionGuide || getIssueSolutionGuide(issue.code, context.cmsType, issue),
      source: provider,
    };
  } catch (err) {
    console.warn(`[AI] Issue enrichment failed (${issue.code}):`, err.message);
    return fallback;
  }
}

async function generateAuditSummary(context, issues, scores) {
  const actionable = issues.filter((i) => i.severity !== 'PASS');
  const failCount = actionable.filter((i) => i.severity === 'FAIL').length;
  const warnCount = actionable.filter((i) => i.severity === 'WARNING').length;

  const fallback = [
    `${context.targetUrl} SEO 진단 결과, 종합 ${scores.overall}점입니다.`,
    `FAIL ${failCount}건, WARNING ${warnCount}건의 조치 항목이 발견되었습니다.`,
    failCount > 0
      ? 'Canonical, Schema, Meta 등 핵심 SEO 요소 우선 수정을 권장합니다.'
      : '전반적으로 양호하나 WARNING 항목을 개선하면 AI Visibility 점수를 높일 수 있습니다.',
  ].join(' ');

  if (getAiProvider() === 'fallback') return { summary: fallback, source: 'rule-based' };

  const topIssues = actionable
    .slice(0, 8)
    .map((i) => `- [${i.severity}] ${i.code}: ${i.title}`)
    .join('\n');

  try {
    const result = await callLLM(
      'SEO 컨설턴트. 한국어 3~4문장으로 종합 총평 작성.',
      `URL: ${context.targetUrl}
종합점수: ${scores.overall}
카테고리: 보안 ${scores.security}, Meta ${scores.meta}, Schema ${scores.schema}, 성능 ${scores.performance}, AI Visibility ${scores.aiVisibility}
주요 이슈:
${topIssues || '없음'}

종합 총평을 작성하세요.`
    );
    if (!result) return { summary: fallback, source: 'rule-based' };

    return { summary: result.text || fallback, source: result.provider };
  } catch (err) {
    console.warn('[AI] Summary generation failed:', err.message);
    return { summary: fallback, source: 'rule-based' };
  }
}

function calculateAIVisibilityScore(auditResult) {
  let score = 0;
  const parsed = auditResult.parsed || {};
  const issues = auditResult.issues || [];

  const schemaPass = issues.some(
    (i) => i.code === 'SCHEMA_FOUND' || (i.category === 'Schema' && i.severity === 'PASS')
  );
  const schemaFail = issues.some((i) => i.code === 'SCHEMA_MISSING');
  if (schemaPass) score += 30;
  else if (!schemaFail) score += 15;

  const gptBlocked = issues.some((i) => i.code === 'GPTBOT_BLOCKED');
  if (!gptBlocked) score += 30;

  const hasAuthor = Boolean(parsed.meta?.author);
  const hasOrgSchema = (parsed.schemas || []).some(
    (s) => s['@type'] === 'Organization' || s['@type']?.includes?.('Organization')
  );
  if (hasAuthor || hasOrgSchema || parsed.title) score += 20;

  const headings = parsed.headings || [];
  const hasFaqPattern = headings.some(
    (h) => h.tag === 'h2' && /^(what|how|why|무엇|어떻|왜|FAQ)/i.test(h.text)
  );
  const hasFaqSchema = (parsed.schemas || []).some((s) => {
    const t = s['@type'];
    return t === 'FAQPage' || (Array.isArray(t) && t.includes('FAQPage')) || String(t || '').includes('FAQPage');
  });
  // FAQPage JSON-LD도 AI 인용 친화 신호로 인정 (레이아웃 h2 없이도 GEO 만점 가능)
  if (hasFaqPattern || hasFaqSchema) score += 20;
  else if (headings.length >= 3) score += 10;

  score = Math.min(100, score);

  return {
    score,
    grade: score >= 80 ? 'EXCELLENT' : score >= 50 ? 'MODERATE' : 'POOR',
  };
}

function extractGeoSignals(auditResult, issues) {
  const parsed = auditResult.parsed || {};
  return {
    gptBotBlocked: issues.some((i) => i.code === 'GPTBOT_BLOCKED'),
    hasAuthor: Boolean(parsed.meta?.author),
    hasOrganizationSchema: (parsed.schemas || []).some(
      (s) => s['@type'] === 'Organization' || s['@type']?.includes?.('Organization')
    ),
    hasFaqSchema: (parsed.schemas || []).some((s) => String(s['@type'] || '').includes('FAQPage')),
    headingCount: (parsed.headings || []).length,
  };
}

/**
 * 모델 라우터(modelRouter.js)에 전달할 사이트 데이터를 구성한다.
 * HTML 전체 대신, 이미 파싱된 메타/헤딩/Schema/규칙 기반 이슈·점수를 요약해
 * 프롬프트 토큰 비용을 절감한다.
 */
function buildRouterSiteData(auditResult, issues, scores, cmsType) {
  const parsed = auditResult.parsed || {};
  return {
    url: auditResult.targetUrl,
    cmsType,
    title: parsed.title,
    metaDescription: parsed.description,
    canonical: parsed.canonical,
    h1Count: parsed.h1Count,
    headings: parsed.headings,
    openGraph: parsed.openGraph,
    schemas: parsed.schemas,
    geoSignals: extractGeoSignals(auditResult, issues),
    ruleBasedIssues: issues
      .filter((i) => i.severity !== 'PASS')
      .map((i) => ({ code: i.code, category: i.category, severity: i.severity, title: i.title })),
    ruleBasedScores: scores,
  };
}

/**
 * 모델 라우팅 로직(1차 gpt-4o-mini -> 조건부 2차 Claude/gpt-4o)을 실행한다.
 * OpenAI/Claude 키가 모두 없으면 건너뛴다(비용 발생 없음).
 * 실패 시에도 기존 진단 결과에는 영향을 주지 않도록 예외를 흡수한다.
 */
async function runRoutedDiagnosis(auditResult, issues, scores, cmsType, options = {}) {
  if (getAiProvider() === 'fallback') return null;

  try {
    const siteData = buildRouterSiteData(auditResult, issues, scores, cmsType);
    if (options.rediagnose) siteData.rediagnose = true;
    return await runModelRoutedDiagnosis(siteData, { rediagnose: Boolean(options.rediagnose) });
  } catch (err) {
    console.warn('[AI] Model-routed diagnosis failed:', err.message);
    return null;
  }
}

function recalculateOverallScore(scores) {
  return Math.round(
    scores.security * 0.15 +
      scores.meta * 0.25 +
      scores.schema * 0.2 +
      scores.performance * 0.2 +
      scores.aiVisibility * 0.2
  );
}

async function enrichAuditResults(auditResult, options = {}) {
  const { cmsType = 'UNKNOWN', onProgress = () => {}, rediagnose = false } = options;
  const context = {
    targetUrl: auditResult.targetUrl,
    cmsType,
    parsed: auditResult.parsed,
  };

  onProgress(
    88,
    rediagnose
      ? 'AI (gpt-4o-mini) 재검사 · 경량 검증 중...'
      : 'AI (gpt-4o-mini) 기술 진단 및 CMS 수정 코드 생성 중...'
  );

  let issues = attachCmsCodesToIssues(auditResult.issues, auditResult, cmsType);
  const actionable = issues.filter((i) => i.severity !== 'PASS');

  const provider = getAiProvider();
  const batchSize = provider === 'fallback' ? actionable.length : 5;

  for (let i = 0; i < actionable.length; i += 1) {
    const issue = actionable[i];
    if (provider !== 'fallback' && i >= batchSize) {
      const fb = getFallbackExplanation(issue, context);
      issue.aiExplanation = fb.explanation;
      issue.solutionGuide = fb.solutionGuide;
      if (!issue.impactReason) issue.impactReason = fb.impactReason;
      if (!issue.suggestedFix) issue.suggestedFix = fb.suggestedFix;
      continue;
    }

    const enriched = await enrichIssueWithAI(issue, context);
    issue.aiExplanation = enriched.explanation;
    issue.solutionGuide = enriched.solutionGuide || getIssueSolutionGuide(issue.code, cmsType, issue);
    if (!issue.impactReason || enriched.source !== 'rule-based') {
      issue.impactReason = enriched.impactReason;
    }
    if (!issue.suggestedFix || enriched.source !== 'rule-based') {
      issue.suggestedFix = enriched.suggestedFix;
    }
    issue.aiSource = enriched.source;

    if (actionable.length > 3) {
      const pct = 88 + Math.floor((i / actionable.length) * 7);
      onProgress(pct, `AI 분석 중... (${i + 1}/${Math.min(actionable.length, batchSize)})`);
    }
  }

  issues = issues.map((issue) => {
    const updated = actionable.find((a) => a.id === issue.id);
    return updated || issue;
  });

  const geo = calculateAIVisibilityScore({ ...auditResult, issues });
  const scores = { ...auditResult.scores, aiVisibility: geo.score };
  scores.overall = recalculateOverallScore(scores);

  onProgress(96, 'AI 종합 총평 생성 중...');
  const { summary, source } = await generateAuditSummary(context, issues, scores);

  onProgress(98, rediagnose ? '재검사 모델 라우팅(gpt-4o-mini) 중...' : '모델 라우팅: 심층 분석 및 키워드 정밀 진단 중...');
  const modelRouting = await runRoutedDiagnosis(auditResult, issues, scores, cmsType, { rediagnose });
  const precisionAnalysis = buildPrecisionAnalysis(
    { ...auditResult, issues, scores },
    modelRouting
  );

  return {
    issues,
    scores,
    aiSummary: summary,
    aiSummarySource: source,
    geoGrade: geo.grade,
    aiProvider: provider,
    modelRouting,
    precisionAnalysis,
  };
}

module.exports = {
  enrichAuditResults,
  enrichIssueWithAI,
  generateAuditSummary,
  calculateAIVisibilityScore,
  getAiProvider,
  getFallbackExplanation,
  runRoutedDiagnosis,
  buildRouterSiteData,
  buildPrecisionAnalysis: require('./precisionAnalysis').buildPrecisionAnalysis,
};
