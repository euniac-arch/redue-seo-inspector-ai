# REDUE SEO Inspector AI

**AI SEO Operating System** — URL 진단부터 CMS 코드 생성, Git Patch, PDF/Excel 제안서까지 한 번에 처리하는 Node.js 플랫폼입니다.

> **Don't just inspect. Auto-fix and deliver.**

---

## Features

| Phase | 기능 |
|---|---|
| **진단** | Playwright/Cheerio 크롤링, Meta/Canonical/Schema/OpenGraph/robots/sitemap/CWV 검사 |
| **AI** | OpenAI/Claude 이슈 설명·총평 (API 키 없으면 규칙 기반 폴백) |
| **CMS 코드** | Cafe24, 그누보드, Next.js, WordPress, React, Laravel 스니펫 자동 생성 |
| **Patch** | `head.php` 등 업로드 → SEO 스니펫 주입 → Git Unified Diff (`.patch`) |
| **보고서** | Playwright PDF 제안서 + ExcelJS 체크리스트 |

---

## Tech Stack

- **Backend**: Node.js 18+, Express, better-sqlite3
- **Frontend**: Pure HTML5 / CSS3 / Vanilla JS, Chart.js
- **Crawler**: Playwright + Cheerio + Axios
- **Reports**: Playwright (PDF), ExcelJS (XLSX)
- **Realtime**: Server-Sent Events (SSE)

---

## Quick Start (Local)

### Prerequisites

- Node.js **18+** (Node 24 사용 시 `better-sqlite3` ^12.1.0 필요)
- npm 9+

### Install & Run

```bash
# Clone & install
npm install

# Playwright Chromium (최초 1회)
npx playwright install chromium

# Environment
cp .env.example .env
# .env 에 OPENAI_API_KEY 또는 ANTHROPIC_API_KEY 설정 (선택)

# Start server
npm start
# → http://localhost:3000
```

### Development (watch mode)

```bash
npm run dev
```

---

## Docker Deployment

### Build & Run

```bash
# .env 파일 준비 (선택)
cp .env.example .env

# Build and start
docker compose up -d --build

# Logs
docker compose logs -f

# Stop
docker compose down
```

Docker 이미지는 **Playwright 공식 베이스 이미지**를 사용하므로 Chromium이 포함되어 별도 브라우저 설치가 필요 없습니다.

`storage/` 볼륨에 SQLite DB, 업로드 파일, PDF/Excel 보고서가 영구 저장됩니다.

### Health Check

```bash
curl http://localhost:3000/api/v1/health
```

---

## Integration Tests

E2E 스모크 테스트 (서버 기동 → 진단 → Patch → PDF/Excel → 종료):

```bash
npm run test:integration
```

환경 변수:

| Variable | Default | Description |
|---|---|---|
| `TEST_PORT` | `3099` | 테스트 서버 포트 |
| `AUDIT_TIMEOUT_MS` | `90000` | 진단 완료 대기 시간 |

---

## API Overview

Base URL: `http://localhost:3000/api/v1`

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/health` | 서버·DB 상태 |
| `POST` | `/audits` | SEO 진단 시작 (202) |
| `GET` | `/audits/:id/stream` | SSE 진행률 |
| `GET` | `/audits/:id` | 진단 결과 |
| `POST` | `/patch/generate` | 파일 Patch 생성 (multipart) |
| `POST` | `/reports/proposal` | PDF + Excel 제안서 |
| `POST` | `/reports/excel` | Excel만 생성 |
| `POST` | `/reports/pdf` | PDF만 생성 |

자세한 스펙: [`docs/API_SPEC.md`](docs/API_SPEC.md)

---

## Project Structure

```
redue-seo-inspector-ai/
├── src/
│   ├── server.js              # Express entry point
│   ├── db/init.js             # SQLite schema
│   ├── engines/
│   │   ├── seoEvaluator.js    # Crawler & SEO rules
│   │   ├── aiGenerator.js     # OpenAI/Claude enrichment
│   │   ├── cmsCodeGenerator.js
│   │   ├── patchGenerator.js
│   │   └── reportGenerator.js
│   └── routes/
│       ├── auditRoutes.js
│       ├── patchRoutes.js
│       └── reportRoutes.js
├── public/                    # Static frontend
├── storage/                   # DB, uploads, reports (gitignored)
├── scripts/
│   └── integration-test.js
├── docs/                      # PRD, API, engine specs
├── Dockerfile
└── docker-compose.yml
```

---

## Environment Variables

```env
PORT=3000
AI_PROVIDER=auto          # auto | openai | claude
OPENAI_API_KEY=
OPENAI_MODEL=gpt-4o-mini
ANTHROPIC_API_KEY=
ANTHROPIC_MODEL=claude-sonnet-4-20250514
```

API 키가 없으면 AI 설명·총평은 **규칙 기반 폴백**으로 동작합니다.

---

## User Flow

```
index.html          dashboard.html
    │                    │
    ▼                    ▼
 POST /audits ──SSE──► Chart.js 점수
    │                    │
    │               CMS 코드 탭
    │               Patch 업로드
    │               PDF/Excel 다운로드
    ▼
 storage/reports/
 storage/patches/
```

---

## npm Scripts

| Script | Description |
|---|---|
| `npm start` | 프로덕션 서버 실행 |
| `npm run dev` | watch 모드 개발 서버 |
| `npm run db:init` | SQLite 스키마 초기화 |
| `npm run test:integration` | E2E 통합 테스트 |
| `npm run docker:build` | Docker 이미지 빌드 |
| `npm run docker:up` | Docker Compose 기동 |
| `npm run docker:down` | Docker Compose 중지 |

---

## Troubleshooting

### `better-sqlite3` install fails (Node 24)

```bash
# package.json 에 better-sqlite3 ^12.1.0 이상 사용
npm install better-sqlite3@^12.1.0
```

### Playwright browser not found (PDF generation)

PDF 제안서 생성에 Playwright Chromium이 필요합니다.

```bash
npm run playwright:install
```

또는 PC에 **Google Chrome** / **Microsoft Edge**가 설치되어 있으면 코드가 자동으로 사용합니다.

### Docker build slow

Playwright 베이스 이미지(~2GB)를 사용합니다. 최초 빌드 후 캐시됩니다.

---

## License

MIT
