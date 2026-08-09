/**

 * 개선 기대효과 & ROI 비즈니스 지표 산출

 * 진단 점수·이슈·견적 공수를 기반으로 영업용 Before/After 시뮬레이션을 생성한다.

 *

 * 금액은 보수적 한글 원화(원/만 원)만 사용한다. M·억 단위 표기 금지.

 */



/** 클라이언트가 납득 가능한 보수적 베이스라인 (원 단위) */

const CONSERVATIVE_ROI_BASELINE = {

  /** 월간 키워드/마케팅 광고비 가정 구간 */

  monthlyAdSpendMinKRW: 1_500_000, // 150만 원

  monthlyAdSpendMaxKRW: 2_000_000, // 200만 원

  /** 표시·계산용 중간값 */

  monthlyAdSpendKRW: 1_750_000,

  /** 자연 유입 환자 1인당 가치 (보수적) */

  patientValueKRW: 50_000, // 5만 원

  /** 현재 자연 유입 */

  organicPatientsBeforePerMonth: 19,

  /** 개선 후 자연 유입 */

  organicPatientsAfterPerMonth: 63,

  /** 월간 광고비 대체 절감액 */

  monthlyAdEquivalentSavedKRW: 2_200_000, // 220만 원

};



/**

 * 보수적 한글 원화 표기 — M / 억 단위 금지

 * 1만 원 이상: "315만 원" / "11.5만 원", 미만: "₩5,000"

 * @param {number} n

 * @returns {string}

 */

function formatKRW(n) {

  const v = Math.round(Number(n) || 0);

  const abs = Math.abs(v);

  if (abs >= 10_000) {

    const man = v / 10_000;

    const manStr = Number.isInteger(man)

      ? man.toLocaleString('ko-KR')

      : man.toLocaleString('ko-KR', { maximumFractionDigits: 1, minimumFractionDigits: 0 });

    return `${manStr}만 원`;

  }

  return `₩${v.toLocaleString('ko-KR')}`;

}



/** 광고비 가정 구간 라벨: "150만~200만 원" */

function formatAdSpendRangeLabel(

  minKRW = CONSERVATIVE_ROI_BASELINE.monthlyAdSpendMinKRW,

  maxKRW = CONSERVATIVE_ROI_BASELINE.monthlyAdSpendMaxKRW

) {

  const minMan = minKRW / 10_000;

  const maxMan = maxKRW / 10_000;

  return `${minMan}만~${maxMan}만 원`;

}



function getActionableIssues(issues = []) {

  return issues.filter((i) => i.severity !== 'PASS');

}



function extractHost(url) {

  try {

    return new URL(url).hostname.replace(/^www\./, '');

  } catch {

    return url || 'unknown';

  }

}



function hasSecurityRisk(issues = [], scores = {}) {

  const securityFail = issues.some(

    (i) =>

      (i.category === 'Security' || /HTTPS|SSL|HSTS|NOT_HTTPS/i.test(i.code || '')) &&

      i.severity !== 'PASS'

  );

  return securityFail || (scores.security != null && scores.security < 70);

}



/**

 * @param {object} auditData

 * @param {{ estimatedHours: number, totalEstimateKRW: number, issueCount: number, totalMinutes?: number }} estimate

 * @param {{ monthlyAdSpendKRW?: number, patientValueKRW?: number, clientName?: string }} [options]

 */

function calculateRoiProjection(auditData, estimate, options = {}) {

  const scores = auditData.scores || {};

  const issues = auditData.issues || [];

  const actionable = getActionableIssues(issues);

  const currentScore = Number(auditData.overallScore) || 0;



  // 조치 후 목표: 95점+ (이미 높으면 소폭 상승)

  let projectedScore;

  if (currentScore >= 95) {

    projectedScore = Math.min(99, currentScore + 2);

  } else if (actionable.length === 0) {

    projectedScore = Math.min(98, Math.max(95, currentScore + 5));

  } else {

    const lift = Math.round((100 - currentScore) * 0.88);

    projectedScore = Math.min(98, Math.max(95, currentScore + lift));

  }



  const scoreGap = Math.max(0, projectedScore - currentScore);

  const securityRisk = hasSecurityRisk(issues, scores);



  // 보안 경고로 인한 이탈률 (요구사항: 40% → 0%)

  const bounceBeforePct = securityRisk || currentScore < 55 ? 40 : Math.max(12, Math.round(40 * (1 - currentScore / 100)));

  const bounceAfterPct = 0;



  // 자연 유입 19명 → 63명 기준 상승률 (+232%) — 점수 갭으로 소폭 가감하되 보수 구간 유지

  const organicLiftPct = Math.max(

    200,

    Math.min(280, Math.round(232 + scoreGap * 0.15))

  );



  // AI 추천 가시성 (ChatGPT / Perplexity)

  const aiScore = Number(scores.aiVisibility) || 0;

  const geoBeforeLabel =

    aiScore < 40 ? 'AI 미인용 · 추천 후보 밖' : aiScore < 70 ? '부분 노출 · 인용 불안정' : '일부 추천 노출';

  const geoAfterLabel = 'ChatGPT · Perplexity 추천 병원 상위 후보';

  const geoVisibilityLiftPct = Math.max(180, Math.round(150 + (100 - aiScore) * 1.2));



  // 전환율 곡선 (점수 기반 간이 모델, %)

  const conversionBeforePct = Math.max(0.4, Math.round((currentScore / 100) * 2.2 * 10) / 10);

  const conversionAfterPct = Math.max(

    conversionBeforePct * 1.8,

    Math.round((projectedScore / 100) * 4.8 * 10) / 10

  );

  const conversionCurve = [

    { label: '현재', score: currentScore, conversion: conversionBeforePct },

    {

      label: '1차 조치',

      score: Math.round(currentScore + scoreGap * 0.45),

      conversion: Math.round((conversionBeforePct + (conversionAfterPct - conversionBeforePct) * 0.4) * 10) / 10,

    },

    {

      label: '2차 조치',

      score: Math.round(currentScore + scoreGap * 0.75),

      conversion: Math.round((conversionBeforePct + (conversionAfterPct - conversionBeforePct) * 0.75) * 10) / 10,

    },

    { label: '개선 후', score: projectedScore, conversion: conversionAfterPct },

  ];



  // —— 보수적 한글 원화 ROI ——

  const patientValueKRW =

    Number(options.patientValueKRW) > 0

      ? Number(options.patientValueKRW)

      : CONSERVATIVE_ROI_BASELINE.patientValueKRW;



  let monthlyAdSpendKRW =

    Number(options.monthlyAdSpendKRW) > 0

      ? Number(options.monthlyAdSpendKRW)

      : CONSERVATIVE_ROI_BASELINE.monthlyAdSpendKRW;

  // 비현실적 광고비(구 3M 등) 유입 시 보수 구간으로 클램프

  monthlyAdSpendKRW = Math.min(

    CONSERVATIVE_ROI_BASELINE.monthlyAdSpendMaxKRW,

    Math.max(CONSERVATIVE_ROI_BASELINE.monthlyAdSpendMinKRW, monthlyAdSpendKRW)

  );



  const organicPatientsBeforePerMonth = CONSERVATIVE_ROI_BASELINE.organicPatientsBeforePerMonth;

  const organicPatientsPerMonth = CONSERVATIVE_ROI_BASELINE.organicPatientsAfterPerMonth;



  const monthlyOrganicValueBeforeKRW = organicPatientsBeforePerMonth * patientValueKRW; // 95만 원

  const monthlyOrganicValueKRW = organicPatientsPerMonth * patientValueKRW; // 315만 원

  const annualOrganicValueKRW = monthlyOrganicValueKRW * 12;



  const monthlyAdEquivalentSavedKRW = CONSERVATIVE_ROI_BASELINE.monthlyAdEquivalentSavedKRW; // 220만 원

  const annualAdEquivalentSavedKRW = monthlyAdEquivalentSavedKRW * 12; // 2,640만 원



  const projectCost = estimate.totalEstimateKRW || 0;

  // 공사비 11.5만~15만 원 기준 약 23배 (월간 자연 유입 환자 가치 ÷ 공사비)

  const roiMultiple =

    projectCost > 0

      ? Math.round((monthlyOrganicValueKRW / projectCost) * 10) / 10

      : 23;

  // 2주(14일) 내 회수 — 월 절감액 기준

  const paybackDays =

    projectCost > 0 && monthlyAdEquivalentSavedKRW > 0

      ? Math.min(14, Math.max(1, Math.ceil((projectCost / monthlyAdEquivalentSavedKRW) * 30)))

      : 14;



  const roadmapItems = actionable

    .slice()

    .sort((a, b) => {

      const order = { FAIL: 0, WARNING: 1 };

      return (order[a.severity] ?? 9) - (order[b.severity] ?? 9);

    })

    .slice(0, 12)

    .map((issue) => ({

      title: issue.title,

      severity: issue.severity,

      category: issue.category,

      estMinutes: issue.estMinutes || 15,

      suggestedFix: issue.suggestedFix || '',

    }));



  const siteName =

    options.clientName ||

    extractHost(auditData.targetUrl);



  return {

    siteName,

    targetUrl: auditData.targetUrl,

    generatedAt: new Date().toISOString(),

    currentScore,

    projectedScore,

    scoreGap,

    scores,

    bounceBeforePct,

    bounceAfterPct,

    organicLiftPct,

    geoBeforeLabel,

    geoAfterLabel,

    geoVisibilityLiftPct,

    conversionBeforePct,

    conversionAfterPct,

    conversionCurve,

    monthlyAdSpendKRW,

    monthlyAdSpendMinKRW: CONSERVATIVE_ROI_BASELINE.monthlyAdSpendMinKRW,

    monthlyAdSpendMaxKRW: CONSERVATIVE_ROI_BASELINE.monthlyAdSpendMaxKRW,

    monthlyAdSpendRangeLabel: formatAdSpendRangeLabel(),

    patientValueKRW,

    organicPatientsBeforePerMonth,

    organicPatientsPerMonth,

    monthlyOrganicValueBeforeKRW,

    monthlyOrganicValueKRW,

    annualOrganicValueKRW,

    monthlyAdEquivalentSavedKRW,

    annualAdEquivalentSavedKRW,

    roiMultiple,

    paybackDays,

    estimatedHours: estimate.estimatedHours,

    totalEstimateKRW: estimate.totalEstimateKRW,

    issueCount: estimate.issueCount,

    roadmapItems,

    aiSummary: auditData.aiSummary || '',

  };

}



module.exports = {

  calculateRoiProjection,

  extractHost,

  getActionableIssues,

  formatKRW,

  formatAdSpendRangeLabel,

  CONSERVATIVE_ROI_BASELINE,

};


