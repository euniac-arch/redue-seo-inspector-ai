/**
 * Claude 기반 설득형 ROI 제안서 콘텐츠 생성기
 * SEO/GEO 마케팅 컨설턴트 + 영업 전문가 페르소나로 구조화 JSON을 생성한다.
 */

const { getLlmClient, TASKS, DEFAULT_CLAUDE_ADVANCED_MODEL } = require('./llmClient');
const {
  calculateRoiProjection,
  getActionableIssues,
  extractHost,
  formatKRW,
} = require('./roiCalculator');

function calculateEstimate(issues, hourlyRateKRW = 50000) {
  const actionable = (issues || []).filter((i) => i.severity !== 'PASS');
  const totalMinutes = actionable.reduce((sum, i) => sum + (i.estMinutes || 15), 0);
  const estimatedHours = Math.round((totalMinutes / 60) * 10) / 10;
  const totalEstimateKRW = Math.round(estimatedHours * hourlyRateKRW);
  return { estimatedHours, totalEstimateKRW, totalMinutes, issueCount: actionable.length };
}

/**
 * 영업 제안서 전용 — 유저가 [영업 제안서 생성] 버튼을 누를 때만 호출.
 * 요청 모델: claude-3-5-sonnet-latest → Anthropic 현행 Sonnet으로 정규화.
 * 404/500 시 gpt-4o-mini 폴백.
 */
const PROPOSAL_CLAUDE_MODEL =
  process.env.ANTHROPIC_PROPOSAL_MODEL ||
  'claude-3-5-sonnet-latest';

const PROPOSAL_SYSTEM_PROMPT = `당신은 SEO/GEO 마케팅 전문 컨설턴트이자 에이전시 영업 전문가입니다.
병원·클리닉·로컬 비즈니스 웹사이트의 검색·AI 가시성 진단을 바탕으로,
의사결정자를 설득하는 고품질 한국어 마케팅 카피와 ROI 시뮬레이션을 작성합니다.

원칙:
- 단순 결함 나열이 아니라, 조치 후 얻는 비즈니스 이점(유입·전환·광고비 절감·신뢰)을 강조합니다.
- 수치는 제공된 보수적 베이스라인을 그대로 사용합니다. 임의로 부풀리지 마세요.
- 과장·허위 단정은 피하고, "예상/시뮬레이션" 톤을 유지합니다.
- 문장은 짧고 임원 보고에 적합한 문어체로 작성합니다.
- 반드시 지정된 JSON 스키마 필드만 채웁니다.

금액 표기 규칙 (필수):
- "3M", "2.85M", "연 4.05억" 등 M 단위·과장된 억 단위 표기를 절대 사용하지 마세요.
- 모든 금액은 "00만 원" 또는 "₩00,000" 형태만 사용하세요.
- 예: "월 315만 원", "연간 약 2,640만 원 절감", "공사비 11.5만 원".`;

const PROPOSAL_RESPONSE_SCHEMA = {
  name: 'roi_business_proposal',
  strict: true,
  schema: {
    type: 'object',
    additionalProperties: false,
    required: ['cover', 'executiveSummary', 'beforeAfter', 'roi', 'roadmap'],
    properties: {
      cover: {
        type: 'object',
        additionalProperties: false,
        required: ['title', 'subtitle', 'tagline'],
        properties: {
          title: { type: 'string', description: '표지 메인 타이틀 (한국어)' },
          subtitle: { type: 'string', description: '표지 서브 카피' },
          tagline: { type: 'string', description: '한 줄 영업 훅' },
        },
      },
      executiveSummary: {
        type: 'object',
        additionalProperties: false,
        required: [
          'headline',
          'riskSummary',
          'impactSummary',
          'currentScore',
          'projectedScore',
          'conversionBeforePct',
          'conversionAfterPct',
          'curveLabels',
        ],
        properties: {
          headline: { type: 'string' },
          riskSummary: { type: 'string', description: '현재 상태의 위험성 요약 (2~4문장)' },
          impactSummary: { type: 'string', description: '개선 후 파급 효과 요약 (2~4문장)' },
          currentScore: { type: 'number' },
          projectedScore: { type: 'number' },
          conversionBeforePct: { type: 'number' },
          conversionAfterPct: { type: 'number' },
          curveLabels: {
            type: 'array',
            items: { type: 'string' },
            description: '전환율 곡선 4단계 라벨 (예: 현재, 1차, 2차, 개선 후)',
          },
        },
      },
      beforeAfter: {
        type: 'object',
        additionalProperties: false,
        required: [
          'bounceBeforePct',
          'bounceAfterPct',
          'bounceNarrative',
          'organicLiftPct',
          'organicNarrative',
          'geoBeforeLabel',
          'geoAfterLabel',
          'geoVisibilityLiftPct',
          'geoNarrative',
        ],
        properties: {
          bounceBeforePct: { type: 'number' },
          bounceAfterPct: { type: 'number' },
          bounceNarrative: { type: 'string' },
          organicLiftPct: { type: 'number' },
          organicNarrative: { type: 'string' },
          geoBeforeLabel: { type: 'string' },
          geoAfterLabel: { type: 'string' },
          geoVisibilityLiftPct: { type: 'number' },
          geoNarrative: { type: 'string' },
        },
      },
      roi: {
        type: 'object',
        additionalProperties: false,
        required: [
          'monthlyAdSpendKRW',
          'patientValueKRW',
          'organicPatientsBeforePerMonth',
          'organicPatientsPerMonth',
          'monthlyOrganicValueBeforeKRW',
          'monthlyOrganicValueKRW',
          'annualOrganicValueKRW',
          'monthlyAdEquivalentSavedKRW',
          'annualAdEquivalentSavedKRW',
          'roiMultiple',
          'paybackDays',
          'valueNarrative',
        ],
        properties: {
          monthlyAdSpendKRW: {
            type: 'number',
            description: '월 광고비 가정(원). 150만~200만 원 구간. M/억 표기 금지.',
          },
          patientValueKRW: {
            type: 'number',
            description: '자연 유입 환자 1인당 보수적 단가(원). 기본 5만 원.',
          },
          organicPatientsBeforePerMonth: {
            type: 'number',
            description: '현재 월 자연 유입 환자 수 (기본 19)',
          },
          organicPatientsPerMonth: {
            type: 'number',
            description: '개선 후 월 자연 유입 환자 수 (기본 63)',
          },
          monthlyOrganicValueBeforeKRW: {
            type: 'number',
            description: '현재 월 자연 유입 가치(원). 예: 95만 원 = 950000',
          },
          monthlyOrganicValueKRW: {
            type: 'number',
            description: '개선 후 월 자연 유입 가치(원). 예: 315만 원 = 3150000',
          },
          annualOrganicValueKRW: { type: 'number' },
          monthlyAdEquivalentSavedKRW: {
            type: 'number',
            description: '월간 광고비 대체 절감(원). 기본 220만 원 = 2200000',
          },
          annualAdEquivalentSavedKRW: {
            type: 'number',
            description: '연간 광고비 절감(원). 기본 2,640만 원 = 26400000',
          },
          roiMultiple: {
            type: 'number',
            description: '투자 대비 효과 배수. 공사비 11.5만~15만 원 기준 약 23배',
          },
          paybackDays: {
            type: 'number',
            description: '투자 회수 일수. 2주(14일) 이내',
          },
          valueNarrative: {
            type: 'string',
            description:
              'ROI 내러티브. 반드시 "만 원"/"원" 표기. M·억 금지. 예: 월 95만→315만 원, 연간 약 2,640만 원 절감, ROI 약 23배·2주 내 회수',
          },
        },
      },
      roadmap: {
        type: 'object',
        additionalProperties: false,
        required: ['intro', 'phases', 'closingCta'],
        properties: {
          intro: { type: 'string' },
          phases: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['phase', 'title', 'focus', 'items', 'estHours'],
              properties: {
                phase: { type: 'string' },
                title: { type: 'string' },
                focus: { type: 'string' },
                items: { type: 'array', items: { type: 'string' } },
                estHours: { type: 'number' },
              },
            },
          },
          closingCta: { type: 'string' },
        },
      },
    },
  },
};

function buildUserPrompt(auditData, baseline, clientInfo = {}) {
  const actionable = getActionableIssues(auditData.issues || []).slice(0, 15).map((i) => ({
    severity: i.severity,
    category: i.category,
    code: i.code,
    title: i.title,
    description: i.description || '',
    suggestedFix: i.suggestedFix || '',
    estMinutes: i.estMinutes || 15,
  }));

  const siteName = clientInfo.clientName || baseline.siteName || extractHost(auditData.targetUrl);

  return `아래 사이트 진단 데이터와 보수적 ROI 베이스라인 수치를 바탕으로 영업용 제안서 JSON을 작성하세요.

# 고객/사이트
- 사이트명: ${siteName}
- URL: ${auditData.targetUrl}
- 에이전시: ${clientInfo.agencyName || 'REDUE AI Studio'}
- CMS: ${clientInfo.cmsType || 'UNKNOWN'}

# 진단 점수
- 종합: ${baseline.currentScore}/100 → 목표 ${baseline.projectedScore}+
- Security: ${baseline.scores?.security ?? '—'}
- Meta: ${baseline.scores?.meta ?? '—'}
- Schema: ${baseline.scores?.schema ?? '—'}
- Performance: ${baseline.scores?.performance ?? '—'}
- AI Visibility: ${baseline.scores?.aiVisibility ?? '—'}
- AI 총평: ${auditData.aiSummary || '(없음)'}

# 조치/견적 베이스라인
- 조치 항목 수: ${baseline.issueCount}
- 예상 공수(시간): ${baseline.estimatedHours}
- 예상 비용: ${formatKRW(baseline.totalEstimateKRW)} (${baseline.totalEstimateKRW}원)

# Before/After · 보수적 ROI 베이스라인 (이 수치를 그대로 사용 — 부풀리기 금지)
- 이탈률: ${baseline.bounceBeforePct}% → ${baseline.bounceAfterPct}%
- 자연검색 유입 상승: +${baseline.organicLiftPct}%
- GEO: ${baseline.geoBeforeLabel} → ${baseline.geoAfterLabel} (+${baseline.geoVisibilityLiftPct}%)
- 전환율: ${baseline.conversionBeforePct}% → ${baseline.conversionAfterPct}%
- 월 광고비 가정: ${baseline.monthlyAdSpendRangeLabel || '150만~200만 원'} (계산 중간값 ${formatKRW(baseline.monthlyAdSpendKRW)})
- 환자 1인당 가치(보수): ${formatKRW(baseline.patientValueKRW)}
- 현재 자연 유입: 월 ${baseline.organicPatientsBeforePerMonth}명 → ${formatKRW(baseline.monthlyOrganicValueBeforeKRW)} 가치
- 개선 후 자연 유입: 월 ${baseline.organicPatientsPerMonth}명 → ${formatKRW(baseline.monthlyOrganicValueKRW)} 가치
- 연간 환산(개선 후): ${formatKRW(baseline.annualOrganicValueKRW)}
- 월간 광고비 대체 절감: ${formatKRW(baseline.monthlyAdEquivalentSavedKRW)}
- 연간 광고비 절감 효과: ${formatKRW(baseline.annualAdEquivalentSavedKRW)}
- ROI 배수: 약 ${baseline.roiMultiple}배 (공사비 ${formatKRW(baseline.totalEstimateKRW)} 기준)
- 투자 회수: ${baseline.paybackDays ?? 14}일 이내 (2주 내)

# 결함/조치 이슈 목록
${JSON.stringify(actionable, null, 2)}

# 작성 지침
1) Executive Summary: 현재 위험성과 개선 후 파급효과를 설득력 있게.
2) Before vs After: 보안 이탈·네이버/구글 유입(+200% 이상)·ChatGPT/Perplexity 인용 가시성.
3) ROI: 위 보수적 원화 수치만 인용. "월 95만 원 → 월 315만 원", "월 220만 원 절감", "연간 약 2,640만 원 절감", "ROI 약 23배 / 2주 내 회수" 톤.
4) 로드맵: 3단계 우선순위 전략 (긴급 신뢰 → 검색 유입 → GEO/전환).
5) organicLiftPct는 200 이상, projectedScore는 95 이상(이미 95+면 소폭 상향).
6) 모든 카피는 한국어. 금액은 "만 원" 또는 "₩"만 — M·억 금지.
7) roi.* 숫자 필드는 위 베이스라인과 동일하게 채우세요.`;
}

function clampNumber(value, fallback, min = null, max = null) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  let out = n;
  if (min != null) out = Math.max(min, out);
  if (max != null) out = Math.min(max, out);
  return out;
}

function buildFallbackClaudeContent(baseline, clientInfo = {}) {
  const site = clientInfo.clientName || baseline.siteName;
  return {
    cover: {
      title: '개선 기대효과 & ROI 비즈니스 제안서',
      subtitle: `${site} 검색·AI 가시성 개선 시나리오`,
      tagline: '결함 나열이 아닌, 조치 후 열리는 유입·전환·비용 절감의 설계도',
    },
    executiveSummary: {
      headline: `종합 ${baseline.currentScore}점에서 ${baseline.projectedScore}점+로 — 전환 성장 곡선`,
      riskSummary: `현재 SEO/GEO 종합 ${baseline.currentScore}점으로, 검색 신뢰·메타 신호·AI 인용이 동시에 약해 신규 환자 유입이 유료 광고에 과도하게 의존할 위험이 큽니다.`,
      impactSummary: `핵심 조치 완료 시 ${baseline.projectedScore}점+ 달성과 함께 이탈 감소, 자연 검색 유입, AI 추천 노출이 맞물리며 전환율이 ${baseline.conversionBeforePct}% → ${baseline.conversionAfterPct}%로 상승하는 시나리오를 기대합니다.`,
      currentScore: baseline.currentScore,
      projectedScore: baseline.projectedScore,
      conversionBeforePct: baseline.conversionBeforePct,
      conversionAfterPct: baseline.conversionAfterPct,
      curveLabels: (baseline.conversionCurve || []).map((c) => c.label),
    },
    beforeAfter: {
      bounceBeforePct: baseline.bounceBeforePct,
      bounceAfterPct: baseline.bounceAfterPct,
      bounceNarrative: '보안 경고·신뢰 신호 부재로 발생하는 첫 방문 이탈을 제거합니다.',
      organicLiftPct: baseline.organicLiftPct,
      organicNarrative: '네이버/구글 기술 SEO·스키마 정비로 유기 유입 +200% 이상 성장을 목표합니다.',
      geoBeforeLabel: baseline.geoBeforeLabel,
      geoAfterLabel: baseline.geoAfterLabel,
      geoVisibilityLiftPct: baseline.geoVisibilityLiftPct,
      geoNarrative: 'ChatGPT·Perplexity 등 AI 검색에서 추천 병원 후보로 올라갈 가시성을 설계합니다.',
    },
    roi: {
      monthlyAdSpendKRW: baseline.monthlyAdSpendKRW,
      patientValueKRW: baseline.patientValueKRW,
      organicPatientsBeforePerMonth: baseline.organicPatientsBeforePerMonth,
      organicPatientsPerMonth: baseline.organicPatientsPerMonth,
      monthlyOrganicValueBeforeKRW: baseline.monthlyOrganicValueBeforeKRW,
      monthlyOrganicValueKRW: baseline.monthlyOrganicValueKRW,
      annualOrganicValueKRW: baseline.annualOrganicValueKRW,
      monthlyAdEquivalentSavedKRW: baseline.monthlyAdEquivalentSavedKRW,
      annualAdEquivalentSavedKRW: baseline.annualAdEquivalentSavedKRW,
      roiMultiple: baseline.roiMultiple,
      paybackDays: baseline.paybackDays ?? 14,
      valueNarrative:
        `현재 자연 유입 월 ${baseline.organicPatientsBeforePerMonth}명(${formatKRW(baseline.monthlyOrganicValueBeforeKRW)})` +
        ` → 개선 후 월 ${baseline.organicPatientsPerMonth}명(${formatKRW(baseline.monthlyOrganicValueKRW)}). ` +
        `월간 광고비 대체 절감 ${formatKRW(baseline.monthlyAdEquivalentSavedKRW)}, ` +
        `연간 약 ${formatKRW(baseline.annualAdEquivalentSavedKRW)} 절감. ` +
        `공사비 ${formatKRW(baseline.totalEstimateKRW)} 기준 ROI 약 ${baseline.roiMultiple}배 · ` +
        `${baseline.paybackDays ?? 14}일 내(2주 이내) 투자 회수 시나리오입니다.`,
    },
    roadmap: {
      intro: `${baseline.issueCount}건 조치 · ${baseline.estimatedHours}시간 기준의 단계별 실행안입니다.`,
      phases: [
        {
          phase: '1단계',
          title: '신뢰·보안 긴급 복구',
          focus: '이탈 제거',
          items: baseline.roadmapItems.filter((i) => i.category === 'Security' || i.severity === 'FAIL').slice(0, 3).map((i) => i.title),
          estHours: Math.round(baseline.estimatedHours * 0.35 * 10) / 10,
        },
        {
          phase: '2단계',
          title: '검색 유입 엔진 정비',
          focus: '네이버/구글',
          items: baseline.roadmapItems.filter((i) => /Meta|Schema/i.test(i.category || '')).slice(0, 3).map((i) => i.title),
          estHours: Math.round(baseline.estimatedHours * 0.4 * 10) / 10,
        },
        {
          phase: '3단계',
          title: 'GEO·전환 강화',
          focus: 'AI 추천',
          items: baseline.roadmapItems.filter((i) => /GEO|Performance/i.test(i.category || '')).slice(0, 3).map((i) => i.title),
          estHours: Math.round(baseline.estimatedHours * 0.25 * 10) / 10,
        },
      ].map((p) => ({
        ...p,
        items: p.items.length ? p.items : baseline.roadmapItems.slice(0, 3).map((i) => i.title),
      })),
      closingCta: '핵심 조치부터 적용하면 유입·전환·광고비 절감이 동시에 열립니다.',
    },
  };
}

function mergeProposalContent(baseline, claudeData, clientInfo = {}) {
  const fallback = buildFallbackClaudeContent(baseline, clientInfo);
  const c = claudeData || {};
  const es = c.executiveSummary || {};
  const ba = c.beforeAfter || {};
  const roi = c.roi || {};
  const rm = c.roadmap || {};

  const projectedScore = clampNumber(es.projectedScore, baseline.projectedScore, 95, 99);
  const currentScore = clampNumber(es.currentScore, baseline.currentScore, 0, 100);
  const conversionBeforePct = clampNumber(es.conversionBeforePct, baseline.conversionBeforePct, 0.1, 20);
  const conversionAfterPct = clampNumber(es.conversionAfterPct, baseline.conversionAfterPct, conversionBeforePct, 30);
  const organicLiftPct = clampNumber(ba.organicLiftPct, baseline.organicLiftPct, 200, 280);

  const curveLabels =
    Array.isArray(es.curveLabels) && es.curveLabels.length >= 4
      ? es.curveLabels.slice(0, 4)
      : (baseline.conversionCurve || []).map((x) => x.label);

  const conversionCurve = (baseline.conversionCurve || []).map((point, idx) => {
    const t = idx / Math.max(1, (baseline.conversionCurve || []).length - 1);
    return {
      label: curveLabels[idx] || point.label,
      score: Math.round(currentScore + (projectedScore - currentScore) * t),
      conversion: Math.round((conversionBeforePct + (conversionAfterPct - conversionBeforePct) * t) * 10) / 10,
    };
  });

  const phases =
    Array.isArray(rm.phases) && rm.phases.length
      ? rm.phases.map((p) => ({
          phase: String(p.phase || ''),
          title: String(p.title || ''),
          focus: String(p.focus || ''),
          items: Array.isArray(p.items) ? p.items.map(String).slice(0, 6) : [],
          estHours: clampNumber(p.estHours, 0.5, 0, 40),
        }))
      : fallback.roadmap.phases;

  return {
    ...baseline,
    currentScore,
    projectedScore,
    scoreGap: Math.max(0, projectedScore - currentScore),
    bounceBeforePct: clampNumber(ba.bounceBeforePct, baseline.bounceBeforePct, 0, 80),
    bounceAfterPct: clampNumber(ba.bounceAfterPct, baseline.bounceAfterPct, 0, 40),
    organicLiftPct,
    geoBeforeLabel: ba.geoBeforeLabel || baseline.geoBeforeLabel,
    geoAfterLabel: ba.geoAfterLabel || baseline.geoAfterLabel,
    geoVisibilityLiftPct: clampNumber(ba.geoVisibilityLiftPct, baseline.geoVisibilityLiftPct, 100, 800),
    conversionBeforePct,
    conversionAfterPct,
    conversionCurve,
    // 재무 수치는 보수적 베이스라인으로 고정 (Claude 부풀리기·M/억 표기 차단)
    monthlyAdSpendKRW: baseline.monthlyAdSpendKRW,
    monthlyAdSpendMinKRW: baseline.monthlyAdSpendMinKRW,
    monthlyAdSpendMaxKRW: baseline.monthlyAdSpendMaxKRW,
    monthlyAdSpendRangeLabel: baseline.monthlyAdSpendRangeLabel,
    patientValueKRW: baseline.patientValueKRW,
    organicPatientsBeforePerMonth: baseline.organicPatientsBeforePerMonth,
    organicPatientsPerMonth: baseline.organicPatientsPerMonth,
    monthlyOrganicValueBeforeKRW: baseline.monthlyOrganicValueBeforeKRW,
    monthlyOrganicValueKRW: baseline.monthlyOrganicValueKRW,
    annualOrganicValueKRW: baseline.annualOrganicValueKRW,
    monthlyAdEquivalentSavedKRW: baseline.monthlyAdEquivalentSavedKRW,
    annualAdEquivalentSavedKRW: baseline.annualAdEquivalentSavedKRW,
    roiMultiple: baseline.roiMultiple,
    paybackDays: baseline.paybackDays ?? 14,
    cover: {
      title: c.cover?.title || fallback.cover.title,
      subtitle: c.cover?.subtitle || fallback.cover.subtitle,
      tagline: c.cover?.tagline || fallback.cover.tagline,
    },
    copy: {
      executiveHeadline: es.headline || fallback.executiveSummary.headline,
      riskSummary: sanitizeMoneyCopy(es.riskSummary || fallback.executiveSummary.riskSummary, baseline),
      impactSummary: sanitizeMoneyCopy(es.impactSummary || fallback.executiveSummary.impactSummary, baseline),
      bounceNarrative: ba.bounceNarrative || fallback.beforeAfter.bounceNarrative,
      organicNarrative: ba.organicNarrative || fallback.beforeAfter.organicNarrative,
      geoNarrative: ba.geoNarrative || fallback.beforeAfter.geoNarrative,
      valueNarrative: sanitizeMoneyCopy(
        roi.valueNarrative || fallback.roi.valueNarrative,
        baseline
      ),
      roadmapIntro: rm.intro || fallback.roadmap.intro,
      closingCta: rm.closingCta || fallback.roadmap.closingCta,
    },
    roadmapPhases: phases,
    aiGenerated: Boolean(claudeData),
  };
}

/**
 * Claude 카피에서 M/억 등 비현실 금액 표기를 보수적 원화 표현으로 치환
 */
function sanitizeMoneyCopy(text, baseline) {
  if (!text) return text;
  let out = String(text);
  // 3M, 2.85M, $3M 등
  out = out.replace(/\d+(?:\.\d+)?\s*M\b/gi, formatKRW(baseline.monthlyOrganicValueKRW));
  // 연 N억 / N.NN억
  out = out.replace(
    /연\s*\d+(?:\.\d+)?\s*억\s*원?/g,
    `연간 약 ${formatKRW(baseline.annualAdEquivalentSavedKRW)}`
  );
  out = out.replace(/\d+(?:\.\d+)?\s*억\s*원?/g, formatKRW(baseline.annualAdEquivalentSavedKRW));
  // "원절감" → "원 절감" 등 치환 후 공백 정리
  out = out.replace(/원(?=[가-힣])/g, '원 ');
  out = out.replace(/\s{2,}/g, ' ').trim();
  return out;
}

/**
 * 하이브리드 모드: 할인율 / 최종 견적 금액 오버라이드
 */
function applyEstimateOverrides(estimate, clientInfo = {}) {
  const next = { ...estimate };
  const finalQuote =
    clientInfo.finalQuoteKRW != null && Number.isFinite(Number(clientInfo.finalQuoteKRW))
      ? Math.max(0, Math.round(Number(clientInfo.finalQuoteKRW)))
      : null;
  const discount =
    clientInfo.discountRatePct != null && Number.isFinite(Number(clientInfo.discountRatePct))
      ? Math.min(90, Math.max(0, Number(clientInfo.discountRatePct)))
      : null;

  if (finalQuote != null) {
    next.totalEstimateKRW = finalQuote;
    next.quoteOverride = 'final';
  } else if (discount != null && discount > 0) {
    next.totalEstimateKRW = Math.round(estimate.totalEstimateKRW * (1 - discount / 100));
    next.discountRatePct = discount;
    next.quoteOverride = 'discount';
  }
  return next;
}

/**
 * 사용자 직접 입력 카피/담당자/키워드를 규칙 기반 제안에 반영 (LLM 생략)
 */
function applyHybridCustomizations(proposal, clientInfo = {}) {
  const next = {
    ...proposal,
    cover: { ...(proposal.cover || {}) },
    copy: { ...(proposal.copy || {}) },
  };

  const contact = String(clientInfo.contactName || '').trim();
  const keywords = String(clientInfo.focusKeywords || '').trim();
  const message = String(clientInfo.customMessage || '').trim();
  const site = clientInfo.clientName || proposal.siteName || '고객사';

  if (contact) {
    next.contactName = contact;
    next.cover.subtitle = `${contact} 귀하 · ${site} 맞춤 개선 시나리오`;
  }

  if (keywords) {
    next.focusKeywords = keywords;
    next.cover.tagline = `핵심 진료·서비스: ${keywords}`;
    next.copy.organicNarrative =
      `${keywords} 키워드 중심으로 네이버/구글·AI 검색 유입을 설계합니다. ` +
      (next.copy.organicNarrative || '');
  }

  if (message) {
    next.copy.customMessage = message;
    next.copy.closingCta = message;
    next.copy.impactSummary =
      (next.copy.impactSummary || '') + (next.copy.impactSummary ? ' ' : '') + message;
  }

  if (clientInfo.discountRatePct != null && Number(clientInfo.discountRatePct) > 0) {
    next.copy.valueNarrative =
      `특별 할인 ${Number(clientInfo.discountRatePct)}% 적용 견적 ${formatKRW(
        proposal.totalEstimateKRW
      )} 기준 · ` + (next.copy.valueNarrative || '');
  }

  next.hybridMode = true;
  next.aiGenerated = false;
  return next;
}

/**
 * 진단 데이터 → 베이스라인 ROI → Claude 카피/수치 → 렌더용 통합 객체
 * hybridMode/skipLlm 시 Claude 호출을 건너뛰고 규칙 기반 렌더만 수행 (토큰 절감)
 */
async function generateClaudeProposalContent(auditData, clientInfo = {}) {
  let estimate = calculateEstimate(auditData.issues || [], clientInfo.hourlyRateKRW || 50000);
  estimate = applyEstimateOverrides(estimate, clientInfo);

  const baseline = calculateRoiProjection(auditData, estimate, {
    clientName: clientInfo.clientName,
    monthlyAdSpendKRW: clientInfo.monthlyAdSpendKRW,
    patientValueKRW: clientInfo.patientValueKRW,
  });

  const useHybrid = Boolean(clientInfo.skipLlm || clientInfo.hybridMode);

  if (useHybrid) {
    let proposal = mergeProposalContent(baseline, null, clientInfo);
    proposal = applyHybridCustomizations(proposal, clientInfo);
    console.info('[Proposal] Hybrid manual mode — skipped Claude LLM (render-only)');
    return {
      estimate,
      baseline,
      proposal,
      providerMeta: {
        provider: 'hybrid-manual',
        claudeModel: null,
        usedFallback: true,
        skipLlm: true,
      },
    };
  }

  let claudeData = null;
  let providerMeta = { provider: 'fallback', claudeModel: null, usedFallback: false };

  try {
    const client = getLlmClient();
    const result = await client.generateStructured({
      task: TASKS.SALES_PROPOSAL,
      useAdvancedClaude: true,
      allowSonnet: true,
      claudeModel: PROPOSAL_CLAUDE_MODEL,
      systemPrompt: PROPOSAL_SYSTEM_PROMPT,
      userPrompt: buildUserPrompt(auditData, baseline, clientInfo),
      responseSchema: PROPOSAL_RESPONSE_SCHEMA,
      maxTokens: 3500,
    });
    claudeData = result.data;
    providerMeta = {
      provider: result.provider,
      claudeModel: result.claudeModel || result.openaiModel || DEFAULT_CLAUDE_ADVANCED_MODEL,
      usedFallback: Boolean(result.usedFallback),
    };
    console.info(
      `[Proposal] Claude content ready via ${providerMeta.provider}` +
        (providerMeta.claudeModel ? ` (${providerMeta.claudeModel})` : '')
    );
  } catch (err) {
    console.warn('[Proposal] Claude content generation failed — using rule baseline:', err.message);
    providerMeta = { provider: 'fallback', claudeModel: null, usedFallback: true, error: err.message };
  }

  let proposal = mergeProposalContent(baseline, claudeData, clientInfo);
  // Auto mode에서도 견적/담당자 등 부분 커스텀이 있으면 가볍게 반영
  if (
    clientInfo.contactName ||
    clientInfo.focusKeywords ||
    clientInfo.customMessage ||
    clientInfo.finalQuoteKRW != null ||
    (clientInfo.discountRatePct != null && Number(clientInfo.discountRatePct) > 0)
  ) {
    proposal = applyHybridCustomizations(proposal, clientInfo);
    proposal.aiGenerated = Boolean(claudeData);
  }

  return {
    estimate,
    baseline,
    proposal,
    providerMeta,
  };
}

module.exports = {
  generateClaudeProposalContent,
  mergeProposalContent,
  buildFallbackClaudeContent,
  applyEstimateOverrides,
  applyHybridCustomizations,
  sanitizeMoneyCopy,
  PROPOSAL_CLAUDE_MODEL,
  PROPOSAL_SYSTEM_PROMPT,
  PROPOSAL_RESPONSE_SCHEMA,
};
