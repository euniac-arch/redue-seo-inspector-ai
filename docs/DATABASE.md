# Embedded SQLite Database Specification
# REDUE SEO Inspector AI - Schema & Initializer Definition (better-sqlite3)

---

## 1. Overview
REDUE SEO Inspector AI는 별도의 외부 DB 서버 없이 **Node.js 파일 기반의 경량화된 SQLite(`better-sqlite3`)**를 사용합니다.
모든 테이블은 외래키 제약조건(Foreign Key Constraint) 및 빠른 조회를 위한 인덱스가 세팅되어야 합니다.

---

## 2. Database Initializer Script (`src/db/init.js`)

`src/db/init.js` 파일 실행 시 데이터베이스 연결 생성, 외래키 활성화 및 필요한 모든 테이블과 인덱스를 자동으로 DDL 작성합니다.

```javascript
const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');

// storage 디렉토리 존재 확인 및 생성
const storageDir = path.join(__dirname, '../../storage');
if (!fs.existsSync(storageDir)) {
  fs.mkdirSync(storageDir, { recursive: true });
}

const dbPath = path.join(storageDir, 'redue_seo.db');
const db = new Database(dbPath);

// 외래키(Foreign Key) 활성화
db.pragma('foreign_keys = ON');

// 1. DDL 실행 (테이블 생성)
db.exec(`
  -- 프로젝트 테이블
  CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    target_url TEXT NOT NULL,
    cms_type TEXT DEFAULT 'UNKNOWN',
    category TEXT DEFAULT 'SOLUTIONS', -- MEDICAL | CORPORATE | COMMERCE | PUBLIC | SOLUTIONS
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  -- 진단(Audit) 메인 테이블
  CREATE TABLE IF NOT EXISTS audits (
    id TEXT PRIMARY KEY,
    project_id TEXT,
    target_url TEXT NOT NULL,
    status TEXT DEFAULT 'PENDING', -- PENDING, PROCESSING, COMPLETED, FAILED
    overall_score INTEGER DEFAULT 0,
    security_score INTEGER DEFAULT 0,
    meta_score INTEGER DEFAULT 0,
    schema_score INTEGER DEFAULT 0,
    perf_score INTEGER DEFAULT 0,
    ai_vis_score INTEGER DEFAULT 0,
    raw_json TEXT,                -- 크롤러 원본 파싱 결과 (JSON String)
    ai_summary TEXT,              -- AI 종합 총평
    estimated_cost_krw INTEGER DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE CASCADE
  );

  -- 진단 이슈 세부 항목 테이블
  CREATE TABLE IF NOT EXISTS issues (
    id TEXT PRIMARY KEY,
    audit_id TEXT NOT NULL,
    category TEXT NOT NULL,       -- Security, Meta, Schema, Performance, GEO
    code TEXT NOT NULL,           -- e.g. CANONICAL_MISSING
    severity TEXT NOT NULL,       -- PASS, WARNING, FAIL
    title TEXT NOT NULL,
    description TEXT,
    impact_reason TEXT,
    suggested_fix TEXT,
    cms_code_json TEXT,           -- CMS별 생성 코드 객체 (JSON String)
    est_minutes INTEGER DEFAULT 15,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(audit_id) REFERENCES audits(id) ON DELETE CASCADE
  );

  -- 생성된 패치 파일 및 Diff 이력 테이블
  CREATE TABLE IF NOT EXISTS patches (
    id TEXT PRIMARY KEY,
    audit_id TEXT NOT NULL,
    original_filename TEXT NOT NULL,
    patched_file_path TEXT NOT NULL,
    patch_file_path TEXT NOT NULL,
    git_diff_text TEXT,
    commit_message TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(audit_id) REFERENCES audits(id) ON DELETE CASCADE
  );

  -- 생성된 보고서(PDF, Excel) 이력 테이블
  CREATE TABLE IF NOT EXISTS reports (
    id TEXT PRIMARY KEY,
    audit_id TEXT NOT NULL,
    type TEXT NOT NULL,           -- PROPOSAL_PDF, EXCEL_CHECKLIST
    file_path TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(audit_id) REFERENCES audits(id) ON DELETE CASCADE
  );

  -- 경쟁사 비교 테이블 (V2)
  CREATE TABLE IF NOT EXISTS competitors (
    id TEXT PRIMARY KEY,
    audit_id TEXT NOT NULL,
    competitor_url TEXT NOT NULL,
    overall_score INTEGER DEFAULT 0,
    ai_vis_score INTEGER DEFAULT 0,
    raw_json TEXT,
    FOREIGN KEY(audit_id) REFERENCES audits(id) ON DELETE CASCADE
  );

  -- 모니터링 설정 테이블 (V2)
  CREATE TABLE IF NOT EXISTS monitoring_configs (
    id TEXT PRIMARY KEY,
    project_id TEXT UNIQUE NOT NULL,
    is_enabled INTEGER DEFAULT 1,  -- 0: Disabled, 1: Enabled
    interval_days INTEGER DEFAULT 7,
    webhook_url TEXT,
    last_run_at DATETIME,
    next_run_at DATETIME,
    FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE CASCADE
  );

  -- Performance Index
  CREATE INDEX IF NOT EXISTS idx_audits_project_id ON audits(project_id);
  CREATE INDEX IF NOT EXISTS idx_issues_audit_id ON issues(audit_id);
  CREATE INDEX IF NOT EXISTS idx_patches_audit_id ON patches(audit_id);
  CREATE INDEX IF NOT EXISTS idx_reports_audit_id ON reports(audit_id);
`);

module.exports = db;


---

### 💡 이 문서를 나중에 Cursor에 전달할 프롬프트

나중에 데이터베이스 초기화 코드를 실제 작성시킬 때 Cursor에 아래 프롬프트를 전달하시면 됩니다.

```text
@docs/DATABASE.md 참조해서
better-sqlite3 기반의 DB 초기화 모듈(src/db/init.js)을 구현해줘.

요구사항:
1. storage/redue_seo.db 파일 연결 및 storage 디렉토리가 없으면 자동 생성하도록 할 것.
2. db.pragma('foreign_keys = ON')으로 외래키 제약조건을 반드시 활성화할 것.
3. 문서에 명시된 테이블(projects, audits, issues, patches, reports, competitors, monitoring_configs)과 인덱스 DDL이 모두 정상 실행되도록 코드를 작성해줘.