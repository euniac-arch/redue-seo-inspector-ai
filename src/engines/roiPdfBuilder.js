/**
 * Claude 생성 JSON 기반 ROI 비즈니스 제안서 PDF HTML 빌더
 * 보라/청록 인포그래픽 · Before/After 카드 · 3~4페이지 구성
 */

const { formatKRW } = require('./roiCalculator');

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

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

function buildConversionBars(curve) {
  const max = Math.max(...(curve || []).map((c) => c.conversion), 1);
  return (curve || [])
    .map(
      (c) => `
    <div class="curve-col">
      <div class="curve-bar-wrap">
        <div class="curve-bar" style="height:${Math.round((c.conversion / max) * 100)}%"></div>
      </div>
      <div class="curve-val">${c.conversion}%</div>
      <div class="curve-lbl">${escapeHtml(c.label)}</div>
      <div class="curve-score">${c.score}점</div>
    </div>`
    )
    .join('');
}

function severityBadge(severity) {
  if (severity === 'FAIL') return '<span class="badge badge-fail">긴급</span>';
  if (severity === 'WARNING') return '<span class="badge badge-warn">권장</span>';
  return '<span class="badge">일반</span>';
}

/**
 * @param {object} proposal - mergeProposalContent 결과 (Claude + baseline)
 * @param {{ clientName?: string, agencyName?: string }} clientInfo
 */
function buildRoiPdfHtml(proposal, clientInfo = {}) {
  const agency = clientInfo.agencyName || 'REDUE AI Studio';
  const client = clientInfo.clientName || proposal.siteName || '고객사';
  const dateStr = formatDate(proposal.generatedAt);
  const copy = proposal.copy || {};
  const cover = proposal.cover || {};

  const phaseHtml = (proposal.roadmapPhases || [])
    .map(
      (p) => `
    <div class="phase-card">
      <div class="phase-head">
        <span class="phase-tag">${escapeHtml(p.phase)}</span>
        <strong>${escapeHtml(p.title)}</strong>
        <em>${escapeHtml(p.focus)}</em>
      </div>
      <ul>${(p.items || []).map((it) => `<li>${escapeHtml(it)}</li>`).join('')}</ul>
      <div class="phase-hours">${p.estHours}h</div>
    </div>`
    )
    .join('');

  const roadmapRows = (proposal.roadmapItems || [])
    .slice(0, 8)
    .map(
      (item) => `
    <tr>
      <td>${severityBadge(item.severity)}</td>
      <td>${escapeHtml(item.title)}</td>
      <td>${escapeHtml(item.category || '—')}</td>
      <td class="num">${item.estMinutes}분</td>
    </tr>`
    )
    .join('');

  return `<!DOCTYPE html>
<html lang="ko">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(cover.title || 'ROI 제안서')} — ${escapeHtml(client)}</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: "Pretendard", "Noto Sans KR", "Malgun Gothic", sans-serif;
      color: #0f172a;
      background: #fff;
      font-size: 11.5px;
      line-height: 1.55;
    }
    .page-break { page-break-after: always; }
    .cover {
      background: linear-gradient(145deg, #1e1b4b 0%, #4c1d95 42%, #0f766e 100%);
      color: #fff;
      border-radius: 14px;
      padding: 40px 34px 32px;
      min-height: 260px;
      position: relative;
      overflow: hidden;
    }
    .cover::after {
      content: "";
      position: absolute;
      right: -40px; top: -40px;
      width: 220px; height: 220px;
      border-radius: 50%;
      background: rgba(167, 139, 250, 0.25);
    }
    .cover-eyebrow {
      font-size: 11px;
      letter-spacing: 0.14em;
      text-transform: uppercase;
      color: #c4b5fd;
      font-weight: 700;
      margin-bottom: 12px;
    }
    .cover h1 {
      font-size: 26px;
      font-weight: 800;
      line-height: 1.25;
      margin-bottom: 12px;
      max-width: 520px;
      position: relative;
      z-index: 1;
    }
    .cover-sub { color: #e9d5ff; font-size: 13px; margin-bottom: 10px; max-width: 500px; position: relative; z-index: 1; }
    .cover-tag {
      display: inline-block;
      margin-top: 8px;
      padding: 8px 12px;
      border-radius: 999px;
      background: rgba(255,255,255,0.12);
      color: #ccfbf1;
      font-size: 11px;
      font-weight: 600;
      position: relative;
      z-index: 1;
    }
    .cover-meta {
      display: flex;
      flex-wrap: wrap;
      gap: 10px 18px;
      font-size: 12px;
      color: #e2e8f0;
      margin-top: 28px;
      position: relative;
      z-index: 1;
    }
    .cover-meta strong { color: #fff; }
    .ai-chip {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      margin-top: 14px;
      font-size: 10px;
      color: #c4b5fd;
      position: relative;
      z-index: 1;
    }
    .section { margin: 20px 0; page-break-inside: avoid; }
    .section h2 {
      font-size: 15px;
      font-weight: 800;
      color: #1e1b4b;
      border-left: 4px solid #7c3aed;
      padding-left: 10px;
      margin-bottom: 10px;
    }
    .section-desc { color: #64748b; margin-bottom: 12px; font-size: 11px; }
    .narrative {
      background: linear-gradient(90deg, rgba(124,58,237,0.06), rgba(15,118,110,0.06));
      border: 1px solid #e9d5ff;
      border-radius: 10px;
      padding: 12px 14px;
      margin-bottom: 14px;
      color: #334155;
    }
    .score-compare {
      display: grid;
      grid-template-columns: 1fr auto 1fr;
      gap: 14px;
      align-items: center;
      margin-bottom: 16px;
    }
    .score-card {
      border: 1px solid #e2e8f0;
      border-radius: 12px;
      padding: 16px;
      text-align: center;
      background: #f8fafc;
    }
    .score-card.after {
      background: linear-gradient(160deg, #f5f3ff 0%, #ecfdf5 100%);
      border-color: #c4b5fd;
    }
    .score-card .lbl { font-size: 10px; color: #64748b; font-weight: 600; margin-bottom: 4px; }
    .score-card .val { font-size: 36px; font-weight: 800; line-height: 1; }
    .score-card .val span { font-size: 14px; font-weight: 600; color: #64748b; }
    .score-card.before .val { color: #b45309; }
    .score-card.after .val { color: #0f766e; }
    .score-arrow { font-size: 22px; color: #7c3aed; font-weight: 800; }
    .curve-row {
      display: flex;
      gap: 8px;
      align-items: flex-end;
      height: 140px;
      padding: 8px 4px 0;
      border-bottom: 1px solid #e2e8f0;
    }
    .curve-col { flex: 1; text-align: center; display: flex; flex-direction: column; align-items: center; height: 100%; justify-content: flex-end; }
    .curve-bar-wrap { flex: 1; width: 100%; display: flex; align-items: flex-end; justify-content: center; min-height: 60px; }
    .curve-bar {
      width: 70%;
      max-width: 48px;
      background: linear-gradient(180deg, #a78bfa 0%, #0f766e 100%);
      border-radius: 6px 6px 2px 2px;
      min-height: 8px;
    }
    .curve-val { font-weight: 800; font-size: 12px; color: #5b21b6; margin-top: 4px; }
    .curve-lbl { font-size: 10px; color: #475569; font-weight: 600; }
    .curve-score { font-size: 9px; color: #94a3b8; }
    .sim-grid { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 10px; }
    .sim-card {
      border: 1px solid #e2e8f0;
      border-radius: 12px;
      padding: 14px;
      background: #fff;
      box-shadow: 0 1px 0 rgba(124,58,237,0.06);
    }
    .sim-card h3 { font-size: 11px; color: #334155; margin-bottom: 10px; font-weight: 700; }
    .sim-before { color: #b45309; font-size: 13px; font-weight: 700; }
    .sim-after { color: #0f766e; font-size: 15px; font-weight: 800; margin-top: 4px; }
    .sim-note { font-size: 10px; color: #64748b; margin-top: 8px; }
    .kpi-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-bottom: 12px; }
    .kpi {
      border-radius: 12px;
      padding: 14px 16px;
      background: linear-gradient(145deg, #1e1b4b, #312e81);
      color: #fff;
    }
    .kpi.alt { background: linear-gradient(135deg, #0f766e 0%, #115e59 100%); }
    .kpi .k-lbl { font-size: 10px; color: #c4b5fd; margin-bottom: 4px; }
    .kpi.alt .k-lbl { color: #ccfbf1; }
    .kpi .k-val { font-size: 20px; font-weight: 800; }
    .kpi .k-sub { font-size: 10px; color: #cbd5e1; margin-top: 4px; }
    .phase-grid { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 10px; margin-bottom: 14px; }
    .phase-card {
      border: 1px solid #e9d5ff;
      border-radius: 12px;
      padding: 12px;
      background: #faf5ff;
    }
    .phase-head { margin-bottom: 8px; }
    .phase-tag {
      display: inline-block;
      font-size: 9px;
      font-weight: 800;
      color: #fff;
      background: #7c3aed;
      border-radius: 4px;
      padding: 2px 6px;
      margin-bottom: 4px;
    }
    .phase-head strong { display: block; font-size: 12px; color: #1e1b4b; }
    .phase-head em { font-style: normal; font-size: 10px; color: #0f766e; font-weight: 600; }
    .phase-card ul { padding-left: 14px; color: #475569; font-size: 10px; }
    .phase-card li { margin: 3px 0; }
    .phase-hours { margin-top: 8px; font-weight: 800; color: #7c3aed; font-size: 12px; }
    table { width: 100%; border-collapse: collapse; font-size: 11px; }
    th, td { border: 1px solid #e2e8f0; padding: 8px 10px; text-align: left; vertical-align: top; }
    th { background: #f5f3ff; font-weight: 700; color: #334155; }
    td.num { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
    .badge {
      display: inline-block;
      padding: 2px 6px;
      border-radius: 4px;
      font-size: 9px;
      font-weight: 700;
      background: #e2e8f0;
      color: #475569;
    }
    .badge-fail { background: #fee2e2; color: #b91c1c; }
    .badge-warn { background: #ffedd5; color: #c2410c; }
    .estimate-box {
      display: grid;
      grid-template-columns: 1fr 1fr 1fr;
      gap: 10px;
      margin-top: 12px;
    }
    .est-item {
      background: #f8fafc;
      border: 1px solid #e2e8f0;
      border-radius: 10px;
      padding: 12px;
      text-align: center;
    }
    .est-item .e-lbl { font-size: 10px; color: #64748b; }
    .est-item .e-val { font-size: 18px; font-weight: 800; color: #0f172a; margin-top: 2px; }
    .est-item.hl {
      background: linear-gradient(135deg, #f5f3ff, #ecfdf5);
      border-color: #c4b5fd;
    }
    .est-item.hl .e-val { color: #5b21b6; }
    .cta-box {
      margin-top: 14px;
      padding: 14px 16px;
      border-radius: 12px;
      background: linear-gradient(90deg, #4c1d95, #0f766e);
      color: #fff;
      font-size: 13px;
      font-weight: 700;
    }
    .footer-note {
      margin-top: 16px;
      padding-top: 10px;
      border-top: 1px solid #e2e8f0;
      font-size: 9.5px;
      color: #94a3b8;
    }
    .agency { font-weight: 700; color: #7c3aed; }
  </style>
</head>
<body>
  <section class="cover page-break">
    <div class="cover-eyebrow">Claude AI · Improvement Impact &amp; ROI</div>
    <h1>${escapeHtml(cover.title || '개선 기대효과 & ROI 비즈니스 제안서')}</h1>
    <p class="cover-sub">${escapeHtml(cover.subtitle || '')}</p>
    <div class="cover-tag">${escapeHtml(cover.tagline || '')}</div>
    <div class="cover-meta">
      <div><strong>고객사</strong> ${escapeHtml(client)}</div>
      ${
        proposal.contactName
          ? `<div><strong>담당자</strong> ${escapeHtml(proposal.contactName)}</div>`
          : ''
      }
      <div><strong>URL</strong> ${escapeHtml(proposal.targetUrl || '')}</div>
      <div><strong>작성일</strong> ${escapeHtml(dateStr)}</div>
      <div><strong>작성</strong> ${escapeHtml(agency)}</div>
    </div>
    <div class="ai-chip">${
      proposal.aiGenerated
        ? '✦ Claude AI 맞춤 카피 · 진단 데이터 기반'
        : proposal.hybridMode
          ? '✦ 하이브리드 · 사용자 편집 내용 + 진단 기반 렌더링'
          : '✦ 진단 데이터 기반 시뮬레이션'
    }</div>
  </section>

  <section class="section">
    <h2>1. Executive Summary</h2>
    <p class="section-desc">${escapeHtml(copy.executiveHeadline || '')}</p>
    <div class="narrative">
      <p><strong>현재 위험</strong> — ${escapeHtml(copy.riskSummary || '')}</p>
      <p style="margin-top:8px"><strong>개선 파급효과</strong> — ${escapeHtml(copy.impactSummary || '')}</p>
    </div>
    <div class="score-compare">
      <div class="score-card before">
        <div class="lbl">현재 상태</div>
        <div class="val">${proposal.currentScore}<span>/100</span></div>
      </div>
      <div class="score-arrow">→</div>
      <div class="score-card after">
        <div class="lbl">개선 후 예상</div>
        <div class="val">${proposal.projectedScore}<span>+</span></div>
      </div>
    </div>
    <div class="curve-row">${buildConversionBars(proposal.conversionCurve || [])}</div>
    <p class="section-desc" style="margin-top:8px;margin-bottom:0">전환율 상승 곡선 (문의·예약 전환 가정 모델)</p>
  </section>

  <section class="section page-break">
    <h2>2. Before vs After 유입 시뮬레이션</h2>
    <div class="sim-grid">
      <div class="sim-card">
        <h3>보안 경고 제거 → 이탈률</h3>
        <div class="sim-before">Before ${proposal.bounceBeforePct}%</div>
        <div class="sim-after">After ${proposal.bounceAfterPct}%</div>
        <p class="sim-note">${escapeHtml(copy.bounceNarrative || '')}</p>
      </div>
      <div class="sim-card">
        <h3>네이버 / 구글 자연 검색</h3>
        <div class="sim-before">현재 대비</div>
        <div class="sim-after">+${proposal.organicLiftPct}% 이상</div>
        <p class="sim-note">${escapeHtml(copy.organicNarrative || '')}</p>
      </div>
      <div class="sim-card">
        <h3>ChatGPT / Perplexity GEO</h3>
        <div class="sim-before">${escapeHtml(proposal.geoBeforeLabel)}</div>
        <div class="sim-after">${escapeHtml(proposal.geoAfterLabel)}</div>
        <p class="sim-note">${escapeHtml(copy.geoNarrative || '')} · +${proposal.geoVisibilityLiftPct}%</p>
      </div>
    </div>
  </section>

  <section class="section">
    <h2>3. ROI &amp; 마케팅 비용 절감 효과</h2>
    <div class="narrative">${escapeHtml(copy.valueNarrative || '')}</div>
    <div class="kpi-grid">
      <div class="kpi">
        <div class="k-lbl">월간 자연 유입 환자 가치</div>
        <div class="k-val">${formatKRW(proposal.monthlyOrganicValueKRW)}</div>
        <div class="k-sub">현재 ${proposal.organicPatientsBeforePerMonth ?? 19}명(${formatKRW(proposal.monthlyOrganicValueBeforeKRW ?? 950000)}) → 개선 후 ${proposal.organicPatientsPerMonth}명 × ${formatKRW(proposal.patientValueKRW)}</div>
      </div>
      <div class="kpi alt">
        <div class="k-lbl">투자 대비 효과 (ROI)</div>
        <div class="k-val">약 ${proposal.roiMultiple}배</div>
        <div class="k-sub">${proposal.paybackDays}일 내 회수 · 공사 ${formatKRW(proposal.totalEstimateKRW)}</div>
      </div>
      <div class="kpi">
        <div class="k-lbl">월간 광고비 대체 절감</div>
        <div class="k-val">${formatKRW(proposal.monthlyAdEquivalentSavedKRW)}</div>
        <div class="k-sub">연간 약 ${formatKRW(proposal.annualAdEquivalentSavedKRW)} 절감 · 가정 광고비 ${escapeHtml(proposal.monthlyAdSpendRangeLabel || '150만~200만 원')}</div>
      </div>
      <div class="kpi alt">
        <div class="k-lbl">자연 검색 유입 성장</div>
        <div class="k-val">+${proposal.organicLiftPct}%</div>
        <div class="k-sub">유료 의존도를 낮추는 자산형 유입</div>
      </div>
    </div>
  </section>

  <section class="section">
    <h2>4. 전략적 단계별 로드맵 및 견적</h2>
    <p class="section-desc">${escapeHtml(copy.roadmapIntro || '')}</p>
    <div class="phase-grid">${phaseHtml}</div>
    <table>
      <thead>
        <tr><th>우선순위</th><th>조치 항목</th><th>영역</th><th>예상</th></tr>
      </thead>
      <tbody>
        ${roadmapRows || '<tr><td colspan="4">조치 필요 항목이 없습니다.</td></tr>'}
      </tbody>
    </table>
    <div class="estimate-box">
      <div class="est-item">
        <div class="e-lbl">조치 항목</div>
        <div class="e-val">${proposal.issueCount}건</div>
      </div>
      <div class="est-item">
        <div class="e-lbl">예상 공수</div>
        <div class="e-val">${proposal.estimatedHours}h</div>
      </div>
      <div class="est-item hl">
        <div class="e-lbl">예상 비용</div>
        <div class="e-val">${formatKRW(proposal.totalEstimateKRW)}</div>
      </div>
    </div>
    <div class="cta-box">${escapeHtml(copy.closingCta || '')}</div>
    <p class="footer-note">
      본 제안서의 유입·전환·ROI 수치는 진단 점수와 업계 가정을 결합한 <strong>시뮬레이션</strong>이며 실제 성과는 업종·경쟁·콘텐츠·광고 여건에 따라 달라질 수 있습니다.
      Generated by <span class="agency">${escapeHtml(agency)}</span> · REDUE SEO Inspector AI${proposal.aiGenerated ? ' · Claude AI' : ''}
    </p>
  </section>
</body>
</html>`;
}

module.exports = { buildRoiPdfHtml };
