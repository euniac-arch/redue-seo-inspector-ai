# UI/UX & Design System Guide
# REDUE SEO Inspector AI - Pure HTML5 / CSS3 / Vanilla JS Specification

---

## 1. Design Principles & CSS Design Tokens (`public/css/style.css`)

외부 프레임워크(Tailwind CSS, React UI 등) 없이 **Native CSS Variables (Custom Properties)**를 사용하여 다크 모드 중심의 High-tech Agency UI 스타일을 구축합니다.

```css
:root {
  /* Color Palette */
  --bg-main: #0f172a;       /* Dark Slate 900 (Main Background) */
  --bg-card: #1e293b;       /* Dark Slate 800 (Card & Surface) */
  --bg-input: #334155;      /* Slate 700 (Input / Border) */
  --primary: #2563eb;       /* Deep Electric Blue (Brand Primary) */
  --primary-hover: #1d4ed8;
  --accent-ai: #7c3aed;     /* Vivid Purple-Indigo (AI Glow Accent) */
  
  /* Status Colors */
  --pass: #059669;          /* Emerald Green (PASS) */
  --warning: #d97706;       /* Amber Yellow (WARNING) */
  --fail: #dc2626;          /* Crimson Red (FAIL / Critical) */
  
  /* Text & Typography */
  --text-main: #f8fafc;     /* Slate 50 (Primary Text) */
  --text-muted: #94a3b8;    /* Slate 400 (Secondary / Muted Text) */
  --border: #334155;
  --font-family: 'Pretendard', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
  
  /* Layout Radius & Shadow */
  --radius-sm: 6px;
  --radius-md: 12px;
  --shadow-glow: 0 0 20px rgba(124, 58, 237, 0.25);
}

body {
  background-color: var(--bg-main);
  color: var(--text-main);
  font-family: var(--font-family);
  margin: 0;
  padding: 0;
  line-height: 1.6;
}



2. Main Page Layouts & Component Hierarchy
2.1 Global Header (<header>)
Logo: REDUE SEO Inspector AI (Glow Text Effect 적용: text-shadow: 0 0 10px var(--accent-ai))

Global Navigation Menu:

[Dashboard] (index.html / dashboard.html)

[Projects] (project.html)

[Competitors] (경쟁사 비교)

[Monitoring] (SEO 모니터링)

Status Badge: API 연결 상태 및 사용량 크레딧 표시

2.2 URL Input Hero Section (The 10-Second Analyzer)
HTML
<section class="hero-section">
  <h1>REDUE SEO Inspector AI</h1>
  <p class="subtitle">Fix Issues. Generate Patches. Deliver Client Results.</p>
  
  <form id="audit-form" class="url-input-box">
    <input type="url" id="target-url" placeholder="[https://example.com](https://example.com)" required />
    <select id="cms-type">
      <option value="UNKNOWN">CMS 자동 감지</option>
      <option value="Gnuboard">그누보드 (Gnuboard)</option>
      <option value="Cafe24">카페24 (Cafe24)</option>
      <option value="WordPress">워드프레스 (WordPress)</option>
      <option value="Next.js">Next.js</option>
    </select>
    <button type="submit" id="btn-analyze">진단하기</button>
  </form>
  
  <!-- SSE 실시간 프로그래스 바 -->
  <div id="progress-container" class="hidden">
    <div class="progress-bar-bg">
      <div id="progress-fill" style="width: 0%;"></div>
    </div>
    <p id="progress-text">진단 준비 중...</p>
  </div>
</section>
2.3 Dashboard Component & Tab Structure
Top Score Overview:

Overall Score Gauge: 종합 점수 (0~100점) 대형 게이지

Category Score Badges: 보안, Meta/기술, Schema, 성능/CWV, AI Visibility 5개 카테고리

Main Tab System:

[진단 요약] (#tab-summary)

[AI 해결 & CMS 코드] (#tab-cms-code)

[파일 패치 & Git Diff] (#tab-patch)

[제안서 & 견적 출력] (#tab-proposal)

Issue Item UI Structure:

HTML
<div class="issue-card severity-fail">
  <div class="issue-header">
    <span class="badge badge-fail">[ FAIL ]</span>
    <h3 class="issue-title">Product Schema.org 구조화 데이터 누락</h3>
    <span class="est-time">예상 작업시간: 30분</span>
  </div>
  <p class="issue-impact"><strong>검색엔진 영향:</strong> 구글 쇼핑 탭 및 AI 검색 추천 대상에서 제외됩니다.</p>
  
  <div class="ai-explanation">
    <p>이 URL은 상품 상세 페이지이지만 JSON-LD Product 마크업이 부재합니다...</p>
  </div>
  
  <div class="code-box">
    <pre><code id="code-snippet-101"><!-- 자동 생성된 CMS 코드 --></code></pre>
    <button class="btn-copy" onclick="copyCode('code-snippet-101')">코드 복사</button>
  </div>
</div>
3. Dynamic Visualizations & Chart.js Integration
3.1 Chart.js Canvas Radar Chart (public/js/chart.js)
HTML5 Canvas 기반으로 Chart.js를 불러와 5대 카테고리 레이더 차트를 렌더링합니다.

JavaScript
// public/js/chart.js - Chart.js Radar Chart Initializer
function renderRadarChart(canvasId, scores) {
  const ctx = document.getElementById(canvasId).getContext('2d');
  
  // 기존 차트 객체 재사용 방지 (Destroy if exists)
  if (window.seoRadarChart) {
    window.seoRadarChart.destroy();
  }

  window.seoRadarChart = new Chart(ctx, {
    type: 'radar',
    data: {
      labels: ['보안', 'Meta/기술', 'Schema', '성능/CWV', 'AI Visibility'],
      datasets: [{
        label: 'SEO 카테고리 점수',
        data: [
          scores.security || 0,
          scores.meta || 0,
          scores.schema || 0,
          scores.performance || 0,
          scores.aiVisibility || 0
        ],
        backgroundColor: 'rgba(37, 99, 235, 0.25)',
        borderColor: '#2563eb',
        pointBackgroundColor: '#7c3aed',
        pointBorderColor: '#fff',
        borderWidth: 2
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      scales: {
        r: {
          min: 0,
          max: 100,
          ticks: { color: '#94a3b8', stepSize: 20 },
          grid: { color: '#334155' },
          angleLines: { color: '#334155' },
          pointLabels: { color: '#f8fafc', font: { size: 13, weight: 'bold' } }
        }
      },
      plugins: {
        legend: { display: false }
      }
    }
  });
}
4. Interaction Rules (Vanilla JS)
Code Block 1-Click Copy: navigator.clipboard.writeText() API를 사용하여 복사 후 "복사 완료!" 토스트 메시지 출력.

Tab Switching: 바닐라 JS 이벤트 리스너로 active 클래스를 토글하여 화면 전환(SPA 느낌 구현).

SSE Client Connector: new EventSource('/api/v1/audits/:id/stream')를 통해 실시간 프로그래스 바 UI를 부드럽게 애니메이션 처리.


---

### 💡 이 문서를 나중에 Cursor에 전달할 프롬프트

`docs/UI_GUIDE.md` 저장을 완료하신 후, 프론트엔드 스타일 및 스크립트를 작성시킬 때 Cursor에 아래 프롬프트를 전달하시면 됩니다.

```text
@docs/UI_GUIDE.md 참조해서
1. public/css/style.css 파일에 디자인 토큰, 다크 모드 레이아웃, 카드 컴포넌트, 코드 블록 스타일을 작성해줘.
2. public/js/chart.js 파일에 Chart.js 기반의 레이더 차트 및 카테고리별 바 차트를 안전하게 그려주는 렌더링 함수를 작성해줘.
3. public/js/app.js 파일에 폼 제출 시 POST /api/v1/audits 호출 후 SSE 스트리밍으로 진행률 프로그래스 바를 갱신하고, 완료 시 dashboard 화면을 채워주는 바닐라 JS 이벤트를 구현해줘.