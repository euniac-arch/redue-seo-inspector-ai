/**
 * SQLite bootstrap — safe for Vercel (/tmp) and local (process.cwd()/storage).
 * Never throws: exports null when DB cannot be opened.
 */
const path = require('path');
const { getStorageDir, ensureDir } = require('../utils/paths');

let db = null;

try {
  const Database = require('better-sqlite3');
  const storageDir = getStorageDir();
  const uploadsDir = path.join(storageDir, 'uploads');
  const reportsDir = path.join(storageDir, 'reports');
  const patchesDir = path.join(storageDir, 'patches');
  const backupsDir = path.join(storageDir, 'backups');
  const exportsDir = path.join(storageDir, 'exports');

  for (const dir of [storageDir, uploadsDir, reportsDir, patchesDir, backupsDir, exportsDir]) {
    ensureDir(dir);
  }

  const dbPath = path.join(storageDir, 'redue_seo.db');
  db = new Database(dbPath);
  db.pragma('foreign_keys = ON');

  db.exec(`
  CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    target_url TEXT NOT NULL,
    cms_type TEXT DEFAULT 'UNKNOWN',
    category TEXT DEFAULT 'SOLUTIONS',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS audits (
    id TEXT PRIMARY KEY,
    project_id TEXT,
    target_url TEXT NOT NULL,
    status TEXT DEFAULT 'PENDING',
    overall_score INTEGER DEFAULT 0,
    security_score INTEGER DEFAULT 0,
    meta_score INTEGER DEFAULT 0,
    schema_score INTEGER DEFAULT 0,
    perf_score INTEGER DEFAULT 0,
    ai_vis_score INTEGER DEFAULT 0,
    raw_json TEXT,
    ai_summary TEXT,
    estimated_cost_krw INTEGER DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS issues (
    id TEXT PRIMARY KEY,
    audit_id TEXT NOT NULL,
    category TEXT NOT NULL,
    code TEXT NOT NULL,
    severity TEXT NOT NULL,
    title TEXT NOT NULL,
    description TEXT,
    impact_reason TEXT,
    suggested_fix TEXT,
    cms_code_json TEXT,
    est_minutes INTEGER DEFAULT 15,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(audit_id) REFERENCES audits(id) ON DELETE CASCADE
  );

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

  CREATE TABLE IF NOT EXISTS reports (
    id TEXT PRIMARY KEY,
    audit_id TEXT NOT NULL,
    type TEXT NOT NULL,
    file_path TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(audit_id) REFERENCES audits(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS competitors (
    id TEXT PRIMARY KEY,
    audit_id TEXT NOT NULL,
    competitor_url TEXT NOT NULL,
    overall_score INTEGER DEFAULT 0,
    ai_vis_score INTEGER DEFAULT 0,
    raw_json TEXT,
    FOREIGN KEY(audit_id) REFERENCES audits(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS monitoring_configs (
    id TEXT PRIMARY KEY,
    project_id TEXT UNIQUE NOT NULL,
    is_enabled INTEGER DEFAULT 1,
    interval_days INTEGER DEFAULT 7,
    webhook_url TEXT,
    last_run_at DATETIME,
    next_run_at DATETIME,
    FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS contacts (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    company TEXT DEFAULT '',
    email TEXT NOT NULL,
    phone TEXT DEFAULT '',
    message TEXT NOT NULL,
    inquiry_type TEXT DEFAULT 'general',
    page_url TEXT DEFAULT '',
    status TEXT DEFAULT 'UNREAD',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    read_at DATETIME
  );

  CREATE INDEX IF NOT EXISTS idx_audits_project_id ON audits(project_id);
  CREATE INDEX IF NOT EXISTS idx_issues_audit_id ON issues(audit_id);
  CREATE INDEX IF NOT EXISTS idx_patches_audit_id ON patches(audit_id);
  CREATE INDEX IF NOT EXISTS idx_reports_audit_id ON reports(audit_id);
  CREATE INDEX IF NOT EXISTS idx_contacts_status ON contacts(status);
  CREATE INDEX IF NOT EXISTS idx_contacts_created_at ON contacts(created_at);
`);

  // 기존 DB 마이그레이션: projects.category
  (function migrateProjectsCategory() {
    try {
      const {
        DEFAULT_PROJECT_CATEGORY,
        normalizeProjectCategory,
      } = require('../constants/projectCategories');

      const cols = db.prepare('PRAGMA table_info(projects)').all().map((c) => c.name);
      if (!cols.includes('category')) {
        db.exec(
          `ALTER TABLE projects ADD COLUMN category TEXT DEFAULT '${DEFAULT_PROJECT_CATEGORY}'`
        );
      }

      db.prepare(
        `UPDATE projects
         SET category = ?
         WHERE category IS NULL OR TRIM(category) = ''`
      ).run(DEFAULT_PROJECT_CATEGORY);

      const rows = db.prepare('SELECT id, category FROM projects').all();
      const update = db.prepare('UPDATE projects SET category = ? WHERE id = ?');
      const normalize = db.transaction((list) => {
        for (const row of list) {
          const next = normalizeProjectCategory(row.category);
          if (next !== row.category) update.run(next, row.id);
        }
      });
      normalize(rows);

      db.exec('CREATE INDEX IF NOT EXISTS idx_projects_category ON projects(category)');
    } catch (err) {
      console.warn('[DB] category migration skipped:', err.message);
    }
  })();

  // 기존 DB 마이그레이션: projects.thumbnail_url
  (function migrateProjectsThumbnailUrl() {
    try {
      const cols = db.prepare('PRAGMA table_info(projects)').all().map((c) => c.name);
      if (!cols.includes('thumbnail_url')) {
        db.exec('ALTER TABLE projects ADD COLUMN thumbnail_url TEXT');
      }
    } catch (err) {
      console.warn('[DB] thumbnail_url migration skipped:', err.message);
    }
  })();

  console.log('[DB] SQLite ready at', dbPath);
} catch (err) {
  console.error('[DB] Failed to initialize SQLite database:', err.message);
  db = null;
}

module.exports = db;
