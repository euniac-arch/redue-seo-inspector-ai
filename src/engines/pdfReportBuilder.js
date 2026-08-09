/**
 * 상세 SEO/GEO 통합 검토 보고서 PDF HTML 빌더
 * (에이전시 납품용 다단계 보고서 형식)
 */

const CATEGORY_SECTIONS = [
  {
    id: 'security',
    title: '3. 보안 연결(HTTPS) · SSL/TLS',
    intro:
      '검색 순위, 브라우저 신뢰 표시, 이커머스 결제 신뢰에 직접 영향을 미치는 보안 연결 및 HSTS 설정을 점검합니다.',
    categories: ['Security'],
  },
  {
    id: 'meta',
    title: '4. 메타데이터 · 헤딩 · 색인 기술',
    intro:
      'Title, Meta Description, H1 계층, Canonical, robots.txt, sitemap.xml 등 검색엔진이 페이지를 이해하고 발견하는 핵심 신호를 점검합니다.',
    categories: ['Meta'],
  },
  {
    id: 'schema',
    title: '5. 구조화 데이터 · OpenGraph · 소셜',
    intro:
      'JSON-LD Schema.org, OpenGraph, Twitter Card 등 리치 결과 및 소셜 공유 최적화 요소를 점검합니다.',
    categories: ['Schema'],
  },
  {
    id: 'performance',
    title: '6. 성능(Core Web Vitals) · AI Visibility(GEO)',
    intro:
      'Core Web Vitals(LCP, CLS) 및 AI 검색엔진(GPTBot 등) 크롤링 허용 상태 등 사용자 경험·GEO 신호를 점검합니다.',
    categories: ['Performance', 'GEO'],
  },
];

const METRIC_LABELS = {
  NOT_HTTPS: 'HTTPS 미적용',
  HTTPS_ENABLED: 'HTTPS 적용',
  SSL_CERT_VALID: 'SSL 인증서',
  SSL_CERT_EXPIRED: 'SSL 인증서 만료',
  HSTS_MISSING: 'HSTS 헤더',
  HSTS_ENABLED: 'HSTS 헤더',
  TITLE_MISSING: 'Title 태그',
  TITLE_OK: 'Title 태그',
  TITLE_LENGTH_SUBOPTIMAL: 'Title 길이',
  META_DESC_MISSING: 'Meta Description',
  META_DESC_OK: 'Meta Description',
  H1_MISSING: 'H1 태그',
  H1_MULTIPLE: 'H1 중복',
  H1_OK: 'H1 태그',
  CANONICAL_MISSING: 'Canonical',
  CANONICAL_OK: 'Canonical',
  OG_INCOMPLETE: 'OpenGraph',
  OG_COMPLETE: 'OpenGraph',
  SCHEMA_MISSING: 'JSON-LD Schema',
  SCHEMA_FOUND: 'JSON-LD Schema',
  ROBOTS_ACCESSIBLE: 'robots.txt',
  ROBOTS_NOT_FOUND: 'robots.txt',
  SITEMAP_VALID: 'sitemap.xml',
  SITEMAP_NOT_FOUND: 'sitemap.xml',
  GPTBOT_BLOCKED: 'AI 크롤러(GPTBot)',
  LCP_GOOD: 'LCP',
  LCP_POOR: 'LCP',
  CLS_GOOD: 'CLS',
};

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function severityToGrade(severity) {
  if (severity === 'FAIL') return { label: '심각', class: 'grade-critical' };
  if (severity === 'WARNING') return { label: '주의', class: 'grade-warn' };
  if (severity === 'PASS') return { label: '양호', class: 'grade-ok' };
  return { label: '정보', class: 'grade-info' };
}

function extractHost(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url || 'unknown';
  }
}

function getActionableIssues(issues) {
  return (issues || []).filter((i) => i.severity !== 'PASS');
}

function getTopIssues(issues, limit = 5) {
  const order = { FAIL: 0, WARNING: 1, PASS: 2 };
  return [...getActionableIssues(issues)]
    .sort((a, b) => (order[a.severity] ?? 9) - (order[b.severity] ?? 9))
    .slice(0, limit);
}

function buildMetricRows(auditData) {
  const issues = auditData.issues || [];
  const parsed = auditData.parsed?.parsed || auditData.parsed || {};
  const scores = auditData.scores || {};
  const rows = [];

  const findIssue = (codes) => issues.find((i) => codes.includes(i.code));

  const httpsIssue = findIssue(['NOT_HTTPS', 'HTTPS_ENABLED']);
  rows.push({
    label: '보안 연결(HTTPS)',
    value: httpsIssue
      ? httpsIssue.description || httpsIssue.title
      : scores.security >= 80
        ? 'HTTPS 적용'
        : '미확인',
    grade: httpsIssue ? severityToGrade(httpsIssue.severity) : { label: '양호', class: 'grade-ok' },
  });

  const titleIssue = findIssue(['TITLE_MISSING', 'TITLE_LENGTH_SUBOPTIMAL', 'TITLE_OK']);
  rows.push({
    label: 'Title 태그',
    value: parsed.title
      ? `"${parsed.title.slice(0, 50)}${parsed.title.length > 50 ? '…' : ''}" (${parsed.title.length}자)`
      : titleIssue?.description || '없음',
    grade: titleIssue ? severityToGrade(titleIssue.severity) : { label: '정보', class: 'grade-info' },
  });

  const descIssue = findIssue(['META_DESC_MISSING', 'META_DESC_LENGTH_SUBOPTIMAL', 'META_DESC_OK']);
  rows.push({
    label: 'Meta Description',
    value: parsed.description
      ? `${parsed.description.slice(0, 60)}… (${parsed.description.length}자)`
      : descIssue?.description || '없음',
    grade: descIssue ? severityToGrade(descIssue.severity) : { label: '정보', class: 'grade-info' },
  });

  const h1Issue = findIssue(['H1_MISSING', 'H1_MULTIPLE', 'H1_OK']);
  rows.push({
    label: 'H1 / Heading',
    value: h1Issue?.description || (parsed.h1Count != null ? `H1 ${parsed.h1Count}개` : '—'),
    grade: h1Issue ? severityToGrade(h1Issue.severity) : { label: '정보', class: 'grade-info' },
  });

  const canonIssue = findIssue(['CANONICAL_MISSING', 'CANONICAL_OK', 'CANONICAL_RELATIVE_PATH']);
  rows.push({
    label: 'Canonical',
    value: parsed.canonical?.[0] || canonIssue?.description || '없음',
    grade: canonIssue ? severityToGrade(canonIssue.severity) : { label: '정보', class: 'grade-info' },
  });

  const schemaIssue = findIssue(['SCHEMA_MISSING', 'SCHEMA_FOUND', 'SCHEMA_TYPE_UNSUPPORTED']);
  const schemaTypes = (parsed.schemas || []).map((s) => s['@type']).filter(Boolean).join(', ');
  rows.push({
    label: 'JSON-LD Schema',
    value: schemaIssue?.description || schemaTypes || '없음',
    grade: schemaIssue ? severityToGrade(schemaIssue.severity) : { label: '정보', class: 'grade-info' },
  });

  const ogIssue = findIssue(['OG_INCOMPLETE', 'OG_COMPLETE']);
  rows.push({
    label: 'OpenGraph',
    value: ogIssue?.description || (parsed.openGraph?.title ? '일부 설정됨' : '미설정'),
    grade: ogIssue ? severityToGrade(ogIssue.severity) : { label: '정보', class: 'grade-info' },
  });

  const sitemapIssue = findIssue(['SITEMAP_VALID', 'SITEMAP_NOT_FOUND']);
  rows.push({
    label: 'sitemap.xml',
    value: sitemapIssue?.description || '—',
    grade: sitemapIssue ? severityToGrade(sitemapIssue.severity) : { label: '정보', class: 'grade-info' },
  });

  const gptIssue = findIssue(['GPTBOT_BLOCKED']);
  rows.push({
    label: 'AI 크롤러(GPTBot)',
    value: gptIssue ? gptIssue.description : '허용(추정)',
    grade: gptIssue ? severityToGrade(gptIssue.severity) : { label: '양호', class: 'grade-ok' },
  });

  rows.push({
    label: '종합 SEO 점수',
    value: `${auditData.overallScore ?? 0} / 100`,
    grade:
      (auditData.overallScore ?? 0) >= 80
        ? { label: '양호', class: 'grade-ok' }
        : (auditData.overallScore ?? 0) >= 50
          ? { label: '주의', class: 'grade-warn' }
          : { label: '심각', class: 'grade-critical' },
  });

  return rows;
}

function renderMetricTable(rows) {
  return `
    <table class="audit-table">
      <thead><tr><th>점검 지표</th><th>실측 결과</th><th>등급</th></tr></thead>
      <tbody>
        ${rows
          .map(
            (r) => `
          <tr>
            <td>${escapeHtml(r.label)}</td>
            <td>${escapeHtml(r.value)}</td>
            <td><span class="grade ${r.grade.class}">${r.grade.label}</span></td>
          </tr>`
          )
          .join('')}
      </tbody>
    </table>`;
}

function renderIssueAuditTable(issues) {
  const actionable = getActionableIssues(issues);
  if (actionable.length === 0) {
    return '<p class="muted">해당 영역에서 조치가 필요한 항목이 없습니다.</p>';
  }

  return `
    <table class="audit-table">
      <thead>
        <tr><th>점검 항목</th><th>현재 상태</th><th>등급</th><th>권장 조치</th></tr>
      </thead>
      <tbody>
        ${actionable
          .map((issue) => {
            const grade = severityToGrade(issue.severity);
            return `
          <tr>
            <td>${escapeHtml(METRIC_LABELS[issue.code] || issue.title)}</td>
            <td>${escapeHtml(issue.description || issue.title)}</td>
            <td><span class="grade ${grade.class}">${grade.label}</span></td>
            <td>${escapeHtml(issue.suggestedFix || issue.impactReason || '—')}</td>
          </tr>`;
          })
          .join('')}
      </tbody>
    </table>`;
}

function buildRoadmap(issues) {
  const fails = getActionableIssues(issues).filter((i) => i.severity === 'FAIL');
  const warnings = getActionableIssues(issues).filter((i) => i.severity === 'WARNING');

  const phase1Codes = ['NOT_HTTPS', 'CANONICAL_MISSING', 'SITEMAP_NOT_FOUND', 'ROBOTS_NOT_FOUND', 'TITLE_MISSING', 'META_DESC_MISSING'];
  const phase2Codes = ['SCHEMA_MISSING', 'OG_INCOMPLETE', 'H1_MISSING', 'H1_MULTIPLE', 'GPTBOT_BLOCKED', 'HSTS_MISSING'];
  const phase3Codes = ['LCP_POOR', 'LCP_NEEDS_IMPROVEMENT', 'CLS_POOR', 'HEADING_LEVEL_SKIPPED'];

  const pick = (list, codes) =>
    list.filter((i) => codes.some((c) => i.code.includes(c) || i.code === c));

  const p1 = pick(fails, phase1Codes).length ? pick(fails, phase1Codes) : fails.slice(0, 3);
  const p2 = pick([...fails, ...warnings], phase2Codes).slice(0, 5);
  const p3 = pick(warnings, phase3Codes).slice(0, 4);

  const renderPhase = (title, items, defaultItems) => {
    const list = items.length ? items : defaultItems;
    if (!list.length) return '';
    return `
      <div class="roadmap-phase">
        <h4>${title}</h4>
        <table class="roadmap-table">
          <thead><tr><th>#</th><th>과제</th><th>영향도</th></tr></thead>
          <tbody>
            ${list
              .map(
                (issue, idx) => `
              <tr>
                <td>${idx + 1}</td>
                <td>${escapeHtml(issue.title)} — ${escapeHtml(issue.suggestedFix || issue.description || '')}</td>
                <td>${issue.severity === 'FAIL' ? '매우 높음' : '높음'}</td>
              </tr>`
              )
              .join('')}
          </tbody>
        </table>
      </div>`;
  };

  return `
    <section class="section page-break">
      <h2>7. 통합 개선 로드맵</h2>
      <p class="section-intro">확인된 과제를 영향도·난이도 기준으로 단계별로 정리했습니다.</p>
      ${renderPhase('1단계 — 즉시 (보안 · 색인 · 카탈로그)', p1, fails.slice(0, 4))}
      ${renderPhase('2단계 — 단기 (메타 · Schema · OG)', p2, warnings.slice(0, 4))}
      ${renderPhase('3단계 — 중장기 (성능 · GEO · 콘텐츠)', p3, warnings.slice(4, 8))}
    </section>`;
}

function buildDetailedPdfHtml(auditData, clientInfo, estimate) {
  const scores = auditData.scores || {};
  const issues = auditData.issues || [];
  const host = extractHost(auditData.targetUrl);
  const topFive = getTopIssues(issues, 5);
  const metricRows = buildMetricRows(auditData);
  const dateStr = new Date().toLocaleDateString('ko-KR', {
    year: 'numeric',
    month: 'long',
  });
  const cmsType = clientInfo.cmsType || auditData.cmsType || '자동 감지';
  const crawlMethod = auditData.crawlMethod || 'Playwright/Cheerio';

  const categorySections = CATEGORY_SECTIONS.map((sec) => {
    const sectionIssues = issues.filter((i) => sec.categories.includes(i.category));
    return `
      <section class="section">
        <h2>${sec.title}</h2>
        <p class="section-intro">${sec.intro}</p>
        ${renderIssueAuditTable(sectionIssues)}
      </section>`;
  }).join('');

  const topFiveList = topFive
    .map((issue) => `<li><strong>${escapeHtml(issue.title)}</strong> — ${escapeHtml(issue.description || issue.suggestedFix || '')}</li>`)
    .join('');

  const failCount = getActionableIssues(issues).filter((i) => i.severity === 'FAIL').length;
  const warnCount = getActionableIssues(issues).filter((i) => i.severity === 'WARNING').length;

  return `<!DOCTYPE html>
<html lang="ko">
<head>
  <meta charset="UTF-8" />
  <style>
    @page { margin: 18mm 15mm; }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: 'Malgun Gothic', 'Apple SD Gothic Neo', 'Segoe UI', sans-serif;
      color: #1a1a2e;
      line-height: 1.75;
      font-size: 11pt;
    }
    .cover {
      min-height: 90vh;
      padding: 48px 40px;
      background: linear-gradient(160deg, #0f172a 0%, #1e3a8a 55%, #312e81 100%);
      color: #fff;
      page-break-after: always;
    }
    .cover-brand { font-size: 13pt; color: #94a3b8; margin-bottom: 24px; }
    .cover-client { font-size: 22pt; font-weight: 700; margin-bottom: 6px; }
    .cover-url { font-size: 12pt; color: #cbd5e1; margin-bottom: 32px; }
    .cover-title {
      font-size: 26pt;
      font-weight: 800;
      line-height: 1.35;
      margin-bottom: 12px;
      letter-spacing: -0.02em;
    }
    .cover-subtitle { font-size: 12pt; color: #a5b4fc; margin-bottom: 40px; }
    .cover-meta { font-size: 11pt; color: #94a3b8; line-height: 1.9; }
    .cover-note {
      margin-top: 48px;
      padding: 16px 20px;
      background: rgba(255,255,255,0.08);
      border-radius: 8px;
      font-size: 10pt;
      color: #cbd5e1;
    }
    .content { padding: 0 4px; }
    .section { margin-bottom: 28px; }
    .section h2 {
      font-size: 14pt;
      font-weight: 800;
      color: #1e3a8a;
      border-bottom: 2px solid #2563eb;
      padding-bottom: 6px;
      margin-bottom: 12px;
    }
    .section h4 { font-size: 11pt; margin: 16px 0 8px; color: #334155; }
    .section-intro { color: #475569; margin-bottom: 14px; font-size: 10.5pt; }
    .score-banner {
      display: flex;
      gap: 16px;
      align-items: center;
      background: #f8fafc;
      border: 1px solid #e2e8f0;
      border-radius: 10px;
      padding: 20px 24px;
      margin: 16px 0;
    }
    .overall-score {
      font-size: 42pt;
      font-weight: 900;
      color: #7c3aed;
      line-height: 1;
      min-width: 100px;
      text-align: center;
    }
    .score-grid {
      display: grid;
      grid-template-columns: repeat(5, 1fr);
      gap: 8px;
      flex: 1;
    }
    .score-chip {
      text-align: center;
      background: #fff;
      border: 1px solid #e2e8f0;
      border-radius: 6px;
      padding: 8px 4px;
    }
    .score-chip .val { font-size: 16pt; font-weight: 800; color: #2563eb; }
    .score-chip .lbl { font-size: 8pt; color: #64748b; margin-top: 2px; }
    .summary-box {
      background: #f5f3ff;
      border-left: 4px solid #7c3aed;
      padding: 16px 20px;
      margin: 16px 0;
      border-radius: 0 8px 8px 0;
    }
    .summary-box strong { display: block; margin-bottom: 8px; color: #5b21b6; }
    .top-five { margin: 16px 0; padding-left: 20px; }
    .top-five li { margin-bottom: 8px; font-size: 10.5pt; }
    .audit-table, .roadmap-table {
      width: 100%;
      border-collapse: collapse;
      font-size: 9.5pt;
      margin-top: 10px;
    }
    .audit-table th, .audit-table td,
    .roadmap-table th, .roadmap-table td {
      border: 1px solid #cbd5e1;
      padding: 7px 10px;
      text-align: left;
      vertical-align: top;
    }
    .audit-table th, .roadmap-table th {
      background: #f1f5f9;
      font-weight: 700;
      color: #334155;
    }
    .audit-table tr:nth-child(even) td { background: #fafafa; }
    .grade {
      display: inline-block;
      padding: 2px 8px;
      border-radius: 4px;
      font-size: 8.5pt;
      font-weight: 700;
    }
    .grade-critical { background: #fee2e2; color: #b91c1c; }
    .grade-warn { background: #fef3c7; color: #b45309; }
    .grade-ok { background: #d1fae5; color: #047857; }
    .grade-info { background: #e0e7ff; color: #4338ca; }
    .estimate-box {
      background: #eff6ff;
      border: 1px solid #bfdbfe;
      border-radius: 10px;
      padding: 20px 24px;
      margin-top: 20px;
    }
    .estimate-box h3 { font-size: 12pt; margin-bottom: 10px; color: #1e40af; }
    .stats-row { display: flex; gap: 24px; margin: 12px 0; font-size: 10.5pt; }
    .stat-item strong { color: #1e40af; }
    .closing {
      margin-top: 24px;
      padding: 16px 20px;
      background: #f8fafc;
      border-radius: 8px;
      font-size: 10pt;
      color: #475569;
    }
    .footer {
      margin-top: 32px;
      padding-top: 12px;
      border-top: 1px solid #e2e8f0;
      text-align: center;
      font-size: 9pt;
      color: #94a3b8;
    }
    .page-break { page-break-before: always; }
    .muted { color: #64748b; font-size: 10pt; }
    .roadmap-phase { margin-bottom: 20px; }
  </style>
</head>
<body>
  <div class="cover">
    <div class="cover-brand">${escapeHtml(clientInfo.agencyName || 'REDUE AI Studio')}</div>
    <div class="cover-client">${escapeHtml(clientInfo.clientName || host)}</div>
    <div class="cover-url">${escapeHtml(auditData.targetUrl || '')}</div>
    <div class="cover-title">SEO / GEO 통합 검토 보고서</div>
    <div class="cover-subtitle">HTTPS · Meta · Schema · 색인 · Core Web Vitals · AI Visibility 종합</div>
    <div class="cover-meta">
      검토 대상: ${escapeHtml(auditData.targetUrl || '')}<br/>
      CMS/플랫폼: ${escapeHtml(cmsType)} · 크롤링: ${escapeHtml(crawlMethod)}<br/>
      작성: ${escapeHtml(clientInfo.agencyName || 'REDUE AI Studio')} · ${dateStr}
    </div>
    <div class="cover-note">
      본 보고서는 REDUE SEO Inspector AI의 자동 진단(${escapeHtml(crawlMethod)})과
      규칙 기반 SEO/GEO 분석을 교차한 1차 진단 자료입니다.
      FAIL ${failCount}건 · WARNING ${warnCount}건이 확인되었습니다.
    </div>
  </div>

  <div class="content">
    <section class="section">
      <h2>1. 핵심 요약</h2>
      <div class="score-banner">
        <div class="overall-score">${auditData.overallScore ?? 0}</div>
        <div class="score-grid">
          <div class="score-chip"><div class="val">${scores.security ?? 0}</div><div class="lbl">Security</div></div>
          <div class="score-chip"><div class="val">${scores.meta ?? 0}</div><div class="lbl">Meta/기술</div></div>
          <div class="score-chip"><div class="val">${scores.schema ?? 0}</div><div class="lbl">Schema</div></div>
          <div class="score-chip"><div class="val">${scores.performance ?? 0}</div><div class="lbl">성능/CWV</div></div>
          <div class="score-chip"><div class="val">${scores.aiVisibility ?? 0}</div><div class="lbl">AI Visibility</div></div>
        </div>
      </div>
      ${
        auditData.aiSummary
          ? `<div class="summary-box"><strong>AI 종합 분석</strong><p>${escapeHtml(auditData.aiSummary)}</p></div>`
          : ''
      }
      <p class="section-intro">
        <strong>${escapeHtml(host)}</strong>에 대한 SEO/GEO 통합 진단 결과,
        종합 점수 <strong>${auditData.overallScore ?? 0}/100</strong>점으로
        ${(auditData.overallScore ?? 0) >= 80 ? '전반적으로 양호하나 세부 개선 여지가 있습니다.' : (auditData.overallScore ?? 0) >= 50 ? '개선이 필요한 항목이 다수 확인되었습니다.' : '검색·AI 노출을 위해 즉각적인 조치가 필요합니다.'}
      </p>
      ${
        topFive.length
          ? `<p><strong>가장 먼저 다뤄야 할 ${topFive.length}가지</strong></p><ul class="top-five">${topFiveList}</ul>`
          : ''
      }
      <p style="margin-top:12px;font-weight:700;font-size:10.5pt;">아래 표는 이번 실측의 핵심 지표입니다.</p>
      ${renderMetricTable(metricRows)}
    </section>

    <section class="section">
      <h2>2. 검토 범위 및 방법</h2>
      <p class="section-intro">
        본 검토는 <strong>${escapeHtml(auditData.targetUrl || '')}</strong>의 HTML, Meta 태그, Canonical,
        JSON-LD Schema, OpenGraph, robots.txt, sitemap.xml, HTTPS/SSL, Core Web Vitals,
        AI 크롤러(GPTBot) 허용 여부를 자동 크롤링(${escapeHtml(crawlMethod)})으로 확인했습니다.
      </p>
      <div class="stats-row">
        <div class="stat-item">조치 필요: <strong>${failCount + warnCount}건</strong></div>
        <div class="stat-item">FAIL: <strong>${failCount}건</strong></div>
        <div class="stat-item">WARNING: <strong>${warnCount}건</strong></div>
        <div class="stat-item">예상 공수: <strong>${estimate.estimatedHours}시간</strong></div>
      </div>
    </section>

    ${categorySections}

    ${buildRoadmap(issues)}

    <section class="section">
      <h2>8. 견적 요약</h2>
      <div class="estimate-box">
        <h3>프로젝트 견적</h3>
        <p>총 예상 작업시간: <strong>${estimate.estimatedHours}시간</strong> (${estimate.totalMinutes}분)</p>
        <p>총 견적 금액: <strong>₩${estimate.totalEstimateKRW.toLocaleString('ko-KR')}</strong>
          (시간당 ₩${(clientInfo.hourlyRateKRW || 50000).toLocaleString('ko-KR')})</p>
        <p style="margin-top:8px;font-size:10pt;color:#64748b;">
          이슈 ${estimate.issueCount}건 기준 자동 산출 · CMS: ${escapeHtml(cmsType)}
        </p>
      </div>
      <div class="closing">
        본 보고서는 REDUE SEO Inspector AI가 실제 페이지 크롤링 데이터를 기반으로 작성했습니다.
        HTTPS·Meta·Schema·색인 기술 개선이 검색 및 AI Visibility(GEO) 노출에 가장 큰 영향을 미칩니다.
        1단계 보안·색인 과제부터 순차적으로 개선하는 것을 권장합니다.
      </div>
      <div class="footer">
        Generated by REDUE SEO Inspector AI · ${escapeHtml(clientInfo.agencyName || 'REDUE AI Studio')} · ${new Date().toISOString().slice(0, 10)}
      </div>
    </section>
  </div>
</body>
</html>`;
}

module.exports = {
  buildDetailedPdfHtml,
  buildMetricRows,
  severityToGrade,
};
