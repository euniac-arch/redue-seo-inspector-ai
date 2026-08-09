---

### 📄 `engines/AI_ENGINE.md` (Node.js 백엔드 SSE 파이프라인)

```markdown
# AI & Crawler Pipeline Specification
# Node.js Express SSE (Server-Sent Events) Stream

---

## 1. Express SSE Streaming Controller (`src/routes/audit.js`)

클라이언트(바닐라 JS)에서 `EventSource`를 통해 진단 진행 상태(0% ~ 100%)를 실시간으로 수신합니다.

```javascript
// Server-Side: Express SSE Route
router.get('/api/v1/audits/:auditId/stream', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');

  const sendProgress = (progress, step) => {
    res.write(`data: ${JSON.stringify({ progress, step })}\n\n`);
  };

  // 1. 크롤링 시작
  sendProgress(20, 'Target URL HTML 및 메타 데이터 크롤링 중...');
  
  // 2. Schema 파싱
  setTimeout(() => sendProgress(50, 'JSON-LD 구조화 데이터 분석 중...'), 2000);
  
  // 3. AI 진단
  setTimeout(() => sendProgress(80, 'AI (GPT-4o) 문제점 및 CMS 수정 코드 생성 중...'), 5000);

  // 4. 완료
  setTimeout(() => {
    sendProgress(100, '진단 완료!');
    res.end();
  }, 8000);
});


JavaScript
// Client-Side: public/js/app.js (Vanilla JS SSE Consumer)
function startAuditStream(auditId) {
  const eventSource = new EventSource(`/api/v1/audits/${auditId}/stream`);

  eventSource.onmessage = (event) => {
    const data = JSON.parse(event.data);
    
    // DOM 업데이트
    document.getElementById('progress-bar').style.width = `${data.progress}%`;
    document.getElementById('status-text').innerText = data.step;

    if (data.progress === 100) {
      eventSource.close();
      loadAuditResult(auditId); // 결과 페이지 렌더링
    }
  };
}


---

# 3. 변경사항 핵심 요약

| 구분 | 기존 명세 (Next.js/React) | **수정 후 명세 (HTML/CSS/JS + Node.js)** |
| :--- | :--- | :--- |
| **Front-End** | Next.js App Router, React, Tailwind CSS | **Pure HTML5, CSS3 (Native Variables), Vanilla JS** |
| **Back-End** | Next.js API Routes, BullMQ Queue | **Node.js + Express.js API Gateway** |
| **Database** | PostgreSQL + Prisma ORM | **SQLite (`better-sqlite3`) 단일 파일 임베디드 DB** |
| **차트 UI** | Recharts (React 전용) | **Chart.js (HTML Canvas / Vanilla JS 연동)** |
| **실시간 연동** | WebSockets / Server Actions | **Native EventSource (Server-Sent Events: SSE)** |
| **빌드 과정** | Complex `npm run build` (Babel/Webpack) | **빌드 과정 없음 (`node src/server.js`로 바로 실행)** |

위 문서들을 프로젝트 폴더의 `docs/` 및 `engines/` 내에 업데이트해 두시면, Cursor AI가 **복잡한 빌드 오류나 라이브러리 충돌 없이 완벽한 순수 HTML/JS/Node.js 코드를 한 번에 생성**할 수 있게 됩니다!