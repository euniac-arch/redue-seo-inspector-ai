/**
 * Claude 생성 JSON 기반 영업용 ROI 제안서 PPTX (pptxgenjs)
 * 슬라이드: 표지 / 위기 상황 분석 / ROI·개선 효과 / 견적·실행 로드맵
 */

const fs = require('fs');
const path = require('path');
const pptxgen = require('pptxgenjs');
const { formatKRW } = require('./roiCalculator');

const COLORS = {
  bg: '1E1B4B',
  bgDeep: '0F172A',
  purple: '7C3AED',
  purpleSoft: 'A78BFA',
  teal: '0F766E',
  tealLight: '14B8A6',
  amber: 'B45309',
  text: '0F172A',
  muted: '64748B',
  white: 'FFFFFF',
  line: 'E2E8F0',
  lav: 'F5F3FF',
};

function formatDate(iso) {
  try {
    return new Date(iso || Date.now()).toLocaleDateString('ko-KR', {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    });
  } catch {
    return '';
  }
}

function ensureDir(dir) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

/**
 * @param {object} proposal - Claude merge 결과
 * @param {{ clientName?: string, agencyName?: string }} clientInfo
 * @param {string} outputPath
 */
async function generateRoiPptxFile(proposal, clientInfo, outputPath) {
  const pptx = new pptxgen();
  pptx.defineLayout({ name: 'LAYOUT_16x9', width: 13.333, height: 7.5 });
  pptx.layout = 'LAYOUT_16x9';
  pptx.author = clientInfo.agencyName || 'REDUE AI Studio';
  pptx.title = `${proposal.cover?.title || 'ROI 제안서'} — ${clientInfo.clientName || proposal.siteName}`;

  const client = clientInfo.clientName || proposal.siteName || '고객사';
  const agency = clientInfo.agencyName || 'REDUE AI Studio';
  const dateStr = formatDate(proposal.generatedAt);
  const copy = proposal.copy || {};
  const cover = proposal.cover || {};

  // —— 1. 표지 ——
  {
    const s = pptx.addSlide();
    s.addShape(pptx.shapes.RECTANGLE, {
      x: 0, y: 0, w: '100%', h: '100%',
      fill: { color: COLORS.bg },
    });
    s.addShape(pptx.shapes.RECTANGLE, {
      x: 0, y: 0, w: 0.2, h: '100%',
      fill: { color: COLORS.tealLight },
    });
    s.addShape(pptx.shapes.OVAL, {
      x: 10.2, y: -1.2, w: 4.5, h: 4.5,
      fill: { color: '4C1D95' },
    });
    s.addText(proposal.aiGenerated ? 'CLAUDE AI  ·  IMPACT & ROI' : 'IMPACT & ROI PROPOSAL', {
      x: 0.85, y: 1.5, w: 11, h: 0.35,
      fontSize: 12, fontFace: 'Arial', color: COLORS.purpleSoft, bold: true, charSpacing: 3,
    });
    s.addText(cover.title || '개선 기대효과 & ROI\n비즈니스 제안서', {
      x: 0.85, y: 2.0, w: 10.5, h: 1.5,
      fontSize: 34, fontFace: 'Arial', color: COLORS.white, bold: true,
    });
    s.addText(cover.subtitle || '', {
      x: 0.85, y: 3.6, w: 10.5, h: 0.45,
      fontSize: 15, fontFace: 'Arial', color: 'C4B5FD',
    });
    s.addText(cover.tagline || '', {
      x: 0.85, y: 4.2, w: 10.5, h: 0.4,
      fontSize: 13, fontFace: 'Arial', color: '99F6E4',
    });
    s.addText(
      `${client}${proposal.contactName ? ` · ${proposal.contactName}` : ''}  ·  ${proposal.targetUrl || ''}`,
      {
        x: 0.85, y: 5.5, w: 11, h: 0.35,
        fontSize: 14, fontFace: 'Arial', color: '94A3B8',
      }
    );
    s.addText(`${dateStr}  |  ${agency}`, {
      x: 0.85, y: 6.55, w: 11, h: 0.3,
      fontSize: 12, fontFace: 'Arial', color: '64748B',
    });
  }

  // —— 2. 위기 상황 분석 (Executive + Before/After) ——
  {
    const s = pptx.addSlide();
    s.addText('위기 상황 분석 · Executive Summary', {
      x: 0.6, y: 0.3, w: 12, h: 0.4,
      fontSize: 22, fontFace: 'Arial', color: COLORS.text, bold: true,
    });
    s.addText(copy.executiveHeadline || '', {
      x: 0.6, y: 0.75, w: 12.1, h: 0.35,
      fontSize: 13, fontFace: 'Arial', color: COLORS.purple, bold: true,
    });

    s.addShape(pptx.shapes.ROUNDED_RECTANGLE, {
      x: 0.6, y: 1.2, w: 6.0, h: 1.7,
      fill: { color: 'FFF7ED' }, rectRadius: 0.08,
    });
    s.addText('현재 위험', {
      x: 0.8, y: 1.35, w: 5.6, h: 0.28,
      fontSize: 12, fontFace: 'Arial', color: COLORS.amber, bold: true,
    });
    s.addText(copy.riskSummary || '', {
      x: 0.8, y: 1.7, w: 5.6, h: 1.0,
      fontSize: 12, fontFace: 'Arial', color: COLORS.text,
    });

    s.addShape(pptx.shapes.ROUNDED_RECTANGLE, {
      x: 6.85, y: 1.2, w: 5.9, h: 1.7,
      fill: { color: 'ECFDF5' }, rectRadius: 0.08,
    });
    s.addText('개선 파급효과', {
      x: 7.05, y: 1.35, w: 5.5, h: 0.28,
      fontSize: 12, fontFace: 'Arial', color: COLORS.teal, bold: true,
    });
    s.addText(copy.impactSummary || '', {
      x: 7.05, y: 1.7, w: 5.5, h: 1.0,
      fontSize: 12, fontFace: 'Arial', color: COLORS.text,
    });

    // score cards
    s.addShape(pptx.shapes.ROUNDED_RECTANGLE, {
      x: 0.6, y: 3.15, w: 3.5, h: 1.55,
      fill: { color: 'FFF7ED' }, rectRadius: 0.08,
    });
    s.addText('현재', {
      x: 0.8, y: 3.3, w: 3.1, h: 0.28,
      fontSize: 12, fontFace: 'Arial', color: COLORS.amber, bold: true,
    });
    s.addText(`${proposal.currentScore}`, {
      x: 0.8, y: 3.6, w: 3.1, h: 0.7,
      fontSize: 40, fontFace: 'Arial', color: COLORS.amber, bold: true,
    });

    s.addShape(pptx.shapes.ROUNDED_RECTANGLE, {
      x: 4.3, y: 3.15, w: 3.5, h: 1.55,
      fill: { color: 'ECFDF5' }, rectRadius: 0.08,
    });
    s.addText('개선 후', {
      x: 4.5, y: 3.3, w: 3.1, h: 0.28,
      fontSize: 12, fontFace: 'Arial', color: COLORS.teal, bold: true,
    });
    s.addText(`${proposal.projectedScore}+`, {
      x: 4.5, y: 3.6, w: 3.1, h: 0.7,
      fontSize: 40, fontFace: 'Arial', color: COLORS.teal, bold: true,
    });

    s.addShape(pptx.shapes.ROUNDED_RECTANGLE, {
      x: 8.0, y: 3.15, w: 4.75, h: 1.55,
      fill: { color: COLORS.bg }, rectRadius: 0.08,
    });
    s.addText('전환율', {
      x: 8.25, y: 3.35, w: 4.3, h: 0.28,
      fontSize: 12, fontFace: 'Arial', color: COLORS.purpleSoft, bold: true,
    });
    s.addText(`${proposal.conversionBeforePct}%  →  ${proposal.conversionAfterPct}%`, {
      x: 8.25, y: 3.8, w: 4.3, h: 0.55,
      fontSize: 22, fontFace: 'Arial', color: COLORS.white, bold: true,
    });

    // before/after mini row
    const ba = [
      { t: '이탈률', b: `${proposal.bounceBeforePct}%`, a: `${proposal.bounceAfterPct}%` },
      { t: '자연검색', b: '현재', a: `+${proposal.organicLiftPct}%` },
      { t: 'AI 가시성', b: String(proposal.geoBeforeLabel || '').slice(0, 18), a: String(proposal.geoAfterLabel || '').slice(0, 18) },
    ];
    ba.forEach((item, i) => {
      const x = 0.6 + i * 4.15;
      s.addShape(pptx.shapes.ROUNDED_RECTANGLE, {
        x, y: 5.0, w: 3.95, h: 1.95,
        fill: { color: COLORS.lav },
        line: { color: 'E9D5FF', width: 1 },
        rectRadius: 0.08,
      });
      s.addText(item.t, {
        x: x + 0.2, y: 5.15, w: 3.55, h: 0.3,
        fontSize: 12, fontFace: 'Arial', color: COLORS.purple, bold: true,
      });
      s.addText(`Before  ${item.b}`, {
        x: x + 0.2, y: 5.55, w: 3.55, h: 0.35,
        fontSize: 13, fontFace: 'Arial', color: COLORS.amber,
      });
      s.addText(`After  ${item.a}`, {
        x: x + 0.2, y: 6.05, w: 3.55, h: 0.45,
        fontSize: 16, fontFace: 'Arial', color: COLORS.teal, bold: true,
      });
    });
  }

  // —— 3. ROI 및 개선 효과 ——
  {
    const s = pptx.addSlide();
    s.addText('ROI 및 개선 효과', {
      x: 0.6, y: 0.3, w: 12, h: 0.4,
      fontSize: 22, fontFace: 'Arial', color: COLORS.text, bold: true,
    });
    s.addText(copy.valueNarrative || '', {
      x: 0.6, y: 0.8, w: 12.1, h: 0.55,
      fontSize: 13, fontFace: 'Arial', color: COLORS.muted,
    });

    const kpis = [
      {
        label: '월간 자연 유입 환자 가치',
        value: formatKRW(proposal.monthlyOrganicValueKRW),
        sub: `현재 ${proposal.organicPatientsBeforePerMonth ?? 19}명 → 개선 후 ${proposal.organicPatientsPerMonth}명/월`,
      },
      {
        label: '투자 대비 효과 (ROI)',
        value: `약 ${proposal.roiMultiple}배`,
        sub: `${proposal.paybackDays}일 내 회수 · 공사 ${formatKRW(proposal.totalEstimateKRW)}`,
      },
      {
        label: '월간 광고비 대체 절감',
        value: formatKRW(proposal.monthlyAdEquivalentSavedKRW),
        sub: `연간 약 ${formatKRW(proposal.annualAdEquivalentSavedKRW)} 절감`,
      },
      {
        label: '가정 월 광고비',
        value: proposal.monthlyAdSpendRangeLabel || '150만~200만 원',
        sub: `환자 단가 ${formatKRW(proposal.patientValueKRW)}`,
      },
    ];

    kpis.forEach((k, i) => {
      const col = i % 2;
      const row = Math.floor(i / 2);
      const x = 0.6 + col * 6.3;
      const y = 1.55 + row * 2.45;
      const dark = i % 2 === 0;
      s.addShape(pptx.shapes.ROUNDED_RECTANGLE, {
        x, y, w: 6.0, h: 2.2,
        fill: { color: dark ? COLORS.bg : COLORS.teal },
        rectRadius: 0.1,
      });
      s.addText(k.label, {
        x: x + 0.35, y: y + 0.35, w: 5.3, h: 0.35,
        fontSize: 13, fontFace: 'Arial', color: dark ? COLORS.purpleSoft : 'CCFBF1',
      });
      s.addText(k.value, {
        x: x + 0.35, y: y + 0.8, w: 5.3, h: 0.7,
        fontSize: 28, fontFace: 'Arial', color: COLORS.white, bold: true,
      });
      s.addText(k.sub, {
        x: x + 0.35, y: y + 1.55, w: 5.3, h: 0.35,
        fontSize: 12, fontFace: 'Arial', color: dark ? 'CBD5E1' : '99F6E4',
      });
    });
  }

  // —— 4. 견적서 및 실행 로드맵 ——
  {
    const s = pptx.addSlide();
    s.addText('견적서 및 실행 로드맵', {
      x: 0.6, y: 0.3, w: 12, h: 0.4,
      fontSize: 22, fontFace: 'Arial', color: COLORS.text, bold: true,
    });
    s.addText(copy.roadmapIntro || `${proposal.issueCount}건 · ${proposal.estimatedHours}시간 · ${formatKRW(proposal.totalEstimateKRW)}`, {
      x: 0.6, y: 0.75, w: 12.1, h: 0.35,
      fontSize: 13, fontFace: 'Arial', color: COLORS.muted,
    });

    const phases = proposal.roadmapPhases || [];
    phases.slice(0, 3).forEach((p, i) => {
      const x = 0.6 + i * 4.15;
      s.addShape(pptx.shapes.ROUNDED_RECTANGLE, {
        x, y: 1.25, w: 3.95, h: 3.6,
        fill: { color: COLORS.lav },
        line: { color: 'E9D5FF', width: 1 },
        rectRadius: 0.1,
      });
      s.addShape(pptx.shapes.ROUNDED_RECTANGLE, {
        x: x + 0.2, y: 1.45, w: 1.1, h: 0.32,
        fill: { color: COLORS.purple }, rectRadius: 0.05,
      });
      s.addText(p.phase || `${i + 1}단계`, {
        x: x + 0.2, y: 1.47, w: 1.1, h: 0.28,
        fontSize: 11, fontFace: 'Arial', color: COLORS.white, bold: true, align: 'center',
      });
      s.addText(p.title || '', {
        x: x + 0.2, y: 1.95, w: 3.55, h: 0.55,
        fontSize: 15, fontFace: 'Arial', color: COLORS.text, bold: true,
      });
      s.addText(p.focus || '', {
        x: x + 0.2, y: 2.5, w: 3.55, h: 0.3,
        fontSize: 12, fontFace: 'Arial', color: COLORS.teal, bold: true,
      });
      s.addText((p.items || []).slice(0, 4).map((it) => `• ${it}`).join('\n'), {
        x: x + 0.2, y: 2.95, w: 3.55, h: 1.35,
        fontSize: 12, fontFace: 'Arial', color: COLORS.muted,
      });
      s.addText(`${p.estHours}h`, {
        x: x + 0.2, y: 4.4, w: 3.55, h: 0.3,
        fontSize: 14, fontFace: 'Arial', color: COLORS.purple, bold: true,
      });
    });

    s.addShape(pptx.shapes.ROUNDED_RECTANGLE, {
      x: 0.6, y: 5.15, w: 12.1, h: 1.0,
      fill: { color: 'ECFDF5' }, rectRadius: 0.08,
    });
    s.addText(
      `예상 공수 ${proposal.estimatedHours}h   ·   예상 비용 ${formatKRW(proposal.totalEstimateKRW)}   ·   연간 광고비 절감 ${formatKRW(proposal.annualAdEquivalentSavedKRW)}   ·   ROI 약 ${proposal.roiMultiple}배`,
      {
        x: 0.85, y: 5.25, w: 11.6, h: 0.35,
        fontSize: 14, fontFace: 'Arial', color: COLORS.teal, bold: true, align: 'center',
      }
    );
    s.addText(copy.closingCta || '', {
      x: 0.85, y: 5.65, w: 11.6, h: 0.35,
      fontSize: 12, fontFace: 'Arial', color: COLORS.muted, align: 'center',
    });

    s.addText(`${agency}  ·  REDUE SEO Inspector AI${proposal.aiGenerated ? '  ·  Claude AI' : ''}`, {
      x: 0.6, y: 6.9, w: 12.1, h: 0.3,
      fontSize: 11, fontFace: 'Arial', color: '94A3B8',
    });
  }

  // —— 5. Closing (optional short) ——
  {
    const s = pptx.addSlide();
    s.addShape(pptx.shapes.RECTANGLE, {
      x: 0, y: 0, w: '100%', h: '100%',
      fill: { color: COLORS.bg },
    });
    s.addText('다음 단계', {
      x: 0.85, y: 2.3, w: 11.5, h: 0.4,
      fontSize: 14, fontFace: 'Arial', color: COLORS.tealLight, bold: true,
    });
    s.addText(copy.closingCta || '핵심 조치부터 적용하면\n유입·전환·광고비 절감이 동시에 열립니다.', {
      x: 0.85, y: 2.85, w: 11.5, h: 1.4,
      fontSize: 28, fontFace: 'Arial', color: COLORS.white, bold: true,
    });
    s.addText(`${agency}  ·  REDUE SEO Inspector AI`, {
      x: 0.85, y: 6.5, w: 11.5, h: 0.35,
      fontSize: 13, fontFace: 'Arial', color: '64748B',
    });
  }

  ensureDir(path.dirname(outputPath));
  await pptx.writeFile({ fileName: outputPath });
  return outputPath;
}

module.exports = { generateRoiPptxFile };
