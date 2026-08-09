# Product Requirement Document (PRD)
# REDUE SEO Inspector AI - AI SEO Operating System (OS)
### (Node.js Express & Pure Vanilla JS Architecture Edition)

---

## 1. Executive Summary (개요 및 비전)

### 1.1 Product Vision
**REDUE SEO Inspector AI**는 단순히 문제점만 열거하고 끝나는 기존의 진단 도구(Lighthouse, Screaming Frog 등)에서 벗어나, **"문제를 분석하고 실제 코드 수정, 패치 생성, 보고서 및 제안서 작성까지 완결하는 AI SEO 운영 플랫폼(AI SEO Operating System)"**이다.

### 1.2 Core Philosophy
> **"Don't just inspect. Auto-fix and deliver."**  
> (단순 진단에 그치지 않고, 자동 수정부터 고객 납품까지 완결한다.)

### 1.3 Target Audience
1. **웹 에이전시 및 프리랜서**: 고객사 사이트 SEO 진단, 제안서/견적서 자동 생성 및 유지보수
2. **인하우스 개발자 & 마케터**: CMS별 코드 적용, Git Patch 생성 및 AI 검색엔진(LLM) 노출 최적화
3. **지자체 및 기업 서비스 운영자**: 웹 접근성, Core Web Vitals, 지속적 SEO 모니터링

---

## 2. Key Product Features (핵심 기능 명세)

### 2.1 Core Analysis Engine (10초 단일 URL 진단)
* **기본 기술 SEO**: HTTPS, SSL, 301/302 Redirect, Canonical, Meta Title/Description, H1~H6 구조, OpenGraph, Twitter Cards.
* **시맨틱 구조화 데이터 (JSON-LD Schema)**: Organization, Product, Offer, FAQ, Breadcrumb, Article, Review, LocalBusiness, Service 등 15종 이상 자동 검증.
* **크롤링 및 색인**: `robots.txt`, `sitemap.xml`, hreflang, Indexability, Broken Links (404/500).
* **성능 및 접근성**: Core Web Vitals (LCP, CLS, INP), Mobile Responsiveness, Dark Mode 대응.
* **AI Visibility (GEO - Generative Engine Optimization)**: ChatGPT, Google AI Overview, Perplexity, Gemini, Claude 등 AI 검색엔진 내 브랜드/URL 인용 가능성 진단 및 점수화.

### 2.2 Score & Visual Reporting
* **종합 SEO Score (100점 만점)**: 보안, Meta, Schema, 성능, AI Visibility 카테고리별 분할 점수 산출.
* **시각화 차트**: Chart.js (HTML5 Canvas) 기반의 Radar Chart, Category Gauge, Bar Chart를 통한 직관적 현황 제공.

### 2.3 Automated Fix & CMS Integration Engine
* **CMS별 맞춤 코드 자동 생성**:
  * Cafe24, 그누보드(Gnuboard), WordPress, React, Next.js, Vue, Laravel, Spring, ASP.NET, PHP, Node.js 지원.
  * 대상 파일 위치 및 주입 지점(Head/Body) 명시 및 1-Click Copy 제공.
* **소스코드 파일 업로드 및 자동 수정 (Direct File Patching)**:
  * `head.php`, `tail.php`, `functions.php`, `layout.tsx` 파일 업로드 시 AI가 AST/Regex 기반으로 즉시 수정 후 다운로드 제공.
* **Git Unified Diff & Patch 생성**:
  * Unified Diff 파일(`.patch`) 및 커밋 메시지 자동 생성, GitHub Pull Request 연동 지원.

### 2.4 Agency Workflow & Business Automation
* **AI 자동 제안서 및 견적서 (Proposal & Estimate Generator)**:
  * 진단 결과 기반 공수 계산 (예: Canonical 수정 20분, Schema 구현 2시간, CWV 개선 4시간 등).
  * 웹 에이전시용 커스텀 브랜딩(REDUE 로고 및 파트너 로고)이 반영된 PDF/Excel 제안서 자동 다운로드.
* **SEO Health Timeline & Monitoring**:
  * 주기적 자동 크롤링을 통한 SEO 점수 추이 기록 (7일, 30일, 90일, 1년).
  * 스펙 변경 및 새 문제 발생 시 Email, Slack, Discord, Telegram 알림 발송.
* **경쟁사 SEO & AI Visibility 비교 (Up to 10 Competitors)**:
  * 자사 대 경쟁사의 SEO 및 AI 검색 노출 우위 분석, 차트 및 PDF 보고서 생성.

---

## 3. System Architecture & Tech Stack (확정 기술 스택)

```text
[User Browser (Pure HTML5 / CSS3 / Vanilla JS)]
       │
       ├─► HTTP REST API Requests (Fetch API)
       ├─► Real-time Progress (Server-Sent Events: SSE)
       └─► Charts Rendering (Chart.js / Canvas)
       │
       ▼
[Express.js / Node.js Backend Engine]
       ├─► SEO Crawler Service (Playwright / Cheerio / Axios)
       ├─► AI Engine (OpenAI API / Claude API)
       ├─► Patch Service (Node.js FS / diff module)
       └─► Report Service (Puppeteer PDF / ExcelJS)
       │
       ▼
[Embedded Database & Local Storage]
       ├─► SQLite (better-sqlite3) - Single-file Database
       └─► Local Storage (`/storage/uploads`, `/storage/reports`)


1. [URL 입력] ---> 2. [비동기 수집 및 SSE 스트리밍] ---> 3. [SEO & AI Visibility 점수 확인]
                                                                  │
┌─────────────────────────────────────────────────────────────────┴────────────────────────────────────────────────────────────────┐
▼                                                                 ▼                                                                ▼
[AI 수정 코드 / Git Patch 생성]                             [PDF/Excel 제안서 & 견적 자동 출력]                            [경쟁사 비교 & 모니터링 등록]
│                                                                 │                                                                │
└─► 파일 업로드 수정 / `.patch` 다운로드                           └─► 고객사 제출 및 프로젝트 수주                                  └─► 정기 점수 변화 알림 (Slack/Email)


---

### 💡 이 문서를 나중에 Cursor에 전달할 프롬프트

`PRD.md` 파일 저장을 마친 후, 전체적인 프로젝트 컨텍스트나 메인 서버 뼈대를 잡을 때 Cursor에 아래 프롬프트를 전달하시면 됩니다.

```text
@docs/PRD.md @docs/DATABASE.md 참조해서
REDUE SEO Inspector AI 프로젝트의 핵심 비전과 기술 스택에 맞게
Node.js Express 메인 서버(src/server.js)의 기본 뼈대를 구현해줘.

요구사항:
1. public 디렉토리를 Express 정적 파일(express.static)로 서빙할 것.
2. body-parser (json, urlencoded) 및 CORS 미들웨어를 세팅할 것.
3. DB 초기화 모듈(src/db/init.js)을 불러와서 서버 시작 시 테이블이 자동 생성되도록 작성해줘.