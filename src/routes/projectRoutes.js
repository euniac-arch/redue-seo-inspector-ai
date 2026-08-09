const express = require('express');
const { randomUUID } = require('crypto');
const {
  normalizeProjectCategory,
  getProjectCategoryLabel,
  isValidProjectCategory,
} = require('../constants/projectCategories');
const { captureProjectThumbnail } = require('../services/thumbnailService');

const router = express.Router();

function errorResponse(res, status, code, message) {
  return res.status(status).json({
    error: true,
    code,
    message,
    timestamp: new Date().toISOString(),
  });
}

function getDb(req) {
  return req.app.locals.db;
}

function mapProjectRow(row) {
  if (!row) return row;
  const category = normalizeProjectCategory(row.category);
  return {
    ...row,
    category,
    categoryLabel: getProjectCategoryLabel(category),
  };
}

router.get('/', (req, res) => {
  const db = getDb(req);
  const categoryParam = req.query.category;
  const filterCategory = categoryParam
    ? normalizeProjectCategory(categoryParam, { allowAll: true })
    : 'ALL';

  let projects = db
    .prepare(
      `SELECT
        p.id, p.name, p.target_url AS targetUrl, p.cms_type AS cmsType,
        p.category AS category, p.created_at AS createdAt, p.thumbnail_url AS thumbnailUrl,
        (SELECT COUNT(*) FROM audits WHERE project_id = p.id) AS auditCount,
        (SELECT overall_score FROM audits WHERE project_id = p.id AND status = 'COMPLETED' ORDER BY created_at DESC LIMIT 1) AS latestScore,
        (SELECT meta_score FROM audits WHERE project_id = p.id AND status = 'COMPLETED' ORDER BY created_at DESC LIMIT 1) AS latestSeoScore,
        (SELECT schema_score FROM audits WHERE project_id = p.id AND status = 'COMPLETED' ORDER BY created_at DESC LIMIT 1) AS latestSchemaScore,
        (SELECT perf_score FROM audits WHERE project_id = p.id AND status = 'COMPLETED' ORDER BY created_at DESC LIMIT 1) AS latestPerfScore,
        (SELECT ai_vis_score FROM audits WHERE project_id = p.id AND status = 'COMPLETED' ORDER BY created_at DESC LIMIT 1) AS latestGeoScore,
        (SELECT security_score FROM audits WHERE project_id = p.id AND status = 'COMPLETED' ORDER BY created_at DESC LIMIT 1) AS latestSecurityScore,
        (SELECT id FROM audits WHERE project_id = p.id ORDER BY created_at DESC LIMIT 1) AS latestAuditId
       FROM projects p
       ORDER BY p.created_at DESC`
    )
    .all()
    .map(mapProjectRow);

  if (filterCategory !== 'ALL') {
    projects = projects.filter((p) => p.category === filterCategory);
  }

  const recentAudits = db
    .prepare(
      `SELECT
        a.id AS auditId, a.project_id AS projectId, a.target_url AS targetUrl,
        a.status, a.overall_score AS overallScore, a.created_at AS createdAt,
        a.meta_score AS metaScore, a.schema_score AS schemaScore,
        a.perf_score AS perfScore, a.security_score AS securityScore,
        a.ai_vis_score AS aiVisScore,
        a.raw_json AS rawJson,
        p.name AS projectName,
        p.category AS category,
        p.thumbnail_url AS thumbnailUrl
       FROM audits a
       LEFT JOIN projects p ON p.id = a.project_id
       ORDER BY a.created_at DESC
       LIMIT 500`
    )
    .all()
    .map((row) => {
      const category = normalizeProjectCategory(row.category);
      let lcp = null;
      let cls = null;
      try {
        const parsed = row.rawJson ? JSON.parse(row.rawJson) : null;
        const metrics = parsed?.raw?.cwvMetrics || {};
        if (Number.isFinite(Number(metrics.lcp))) {
          lcp = `${(Number(metrics.lcp) / 1000).toFixed(2)}s`;
        }
        if (Number.isFinite(Number(metrics.cls))) {
          cls = Number(metrics.cls).toFixed(3);
        }
      } catch {
        // ignore malformed raw_json
      }
      // rawJson은 용량이 크므로 클라이언트 응답에서 제외
      const { rawJson: _rawJson, ...rest } = row;
      return {
        ...rest,
        category,
        categoryLabel: getProjectCategoryLabel(category),
        lcp,
        cls,
      };
    });

  return res.json({ projects, recentAudits, categoryFilter: filterCategory });
});

router.post('/', (req, res) => {
  const db = getDb(req);
  const { name, targetUrl, cmsType = 'UNKNOWN', category } = req.body || {};

  if (!name || !targetUrl) {
    return errorResponse(res, 400, 'MISSING_FIELDS', 'name과 targetUrl은 필수입니다.');
  }

  if (!isValidProjectCategory(category)) {
    return errorResponse(
      res,
      400,
      'INVALID_CATEGORY',
      'category는 MEDICAL, CORPORATE, COMMERCE, PUBLIC, SOLUTIONS 중 하나여야 합니다.'
    );
  }

  const normalizedCategory = normalizeProjectCategory(category);
  const id = randomUUID();
  db.prepare(
    `INSERT INTO projects (id, name, target_url, cms_type, category) VALUES (?, ?, ?, ?, ?)`
  ).run(id, name.trim(), targetUrl.trim(), cmsType, normalizedCategory);

  const project = db
    .prepare(
      `SELECT id, name, target_url AS targetUrl, cms_type AS cmsType,
              category AS category, created_at AS createdAt
       FROM projects WHERE id = ?`
    )
    .get(id);

  // 메인 화면 썸네일 캡쳐는 API 응답을 지연시키지 않도록 백그라운드에서 비동기(fire-and-forget)로 실행한다.
  // 실패하더라도 캡쳐 서비스 내부에서 예외를 처리하므로 프로젝트 생성 응답에는 영향을 주지 않는다.
  captureProjectThumbnail(db, id, project.targetUrl).catch((err) => {
    console.error(`[projectRoutes] 썸네일 캡쳐 백그라운드 실행 중 예기치 않은 오류: projectId=${id}`, err);
  });

  return res.status(201).json(mapProjectRow(project));
});

/**
 * 프로젝트 썸네일(사이트 캡쳐 이미지) URL 등록/수정
 * 자동 캡쳐(Microlink)가 안되는 사이트(SSL 인증서 오류, 호스팅 측 봇 차단 등)에
 * 직접 캡쳐한 이미지 경로를 등록해 포트폴리오 카드에서 우선 사용하도록 한다.
 * body: { thumbnailUrl: string }
 */
router.patch('/:projectId/thumbnail', (req, res) => {
  const db = getDb(req);
  const { projectId } = req.params;
  const { thumbnailUrl } = req.body || {};

  const project = db.prepare('SELECT id FROM projects WHERE id = ?').get(projectId);
  if (!project) {
    return errorResponse(res, 404, 'PROJECT_NOT_FOUND', '프로젝트를 찾을 수 없습니다.');
  }

  const value = typeof thumbnailUrl === 'string' ? thumbnailUrl.trim() : '';
  db.prepare('UPDATE projects SET thumbnail_url = ? WHERE id = ?').run(value || null, projectId);

  const updated = db
    .prepare(
      `SELECT id, name, target_url AS targetUrl, cms_type AS cmsType,
              category AS category, created_at AS createdAt, thumbnail_url AS thumbnailUrl
       FROM projects WHERE id = ?`
    )
    .get(projectId);

  return res.json(mapProjectRow(updated));
});

/**
 * 프로젝트 일괄/전체 삭제 (연관 audits는 FK CASCADE)
 * body: { ids?: string[], all?: boolean }
 */
router.post('/bulk-delete', (req, res) => {
  const db = getDb(req);
  const { ids, all } = req.body || {};

  try {
    if (all === true) {
      const info = db.prepare('DELETE FROM projects').run();
      return res.json({ ok: true, deleted: info.changes, all: true });
    }

    const list = Array.isArray(ids)
      ? [...new Set(ids.map((id) => String(id || '').trim()).filter(Boolean))]
      : [];
    if (list.length === 0) {
      return errorResponse(res, 400, 'MISSING_IDS', '삭제할 프로젝트 ID가 필요합니다.');
    }

    const del = db.prepare('DELETE FROM projects WHERE id = ?');
    const deleted = db.transaction((rows) => {
      let n = 0;
      for (const id of rows) n += del.run(id).changes;
      return n;
    })(list);

    return res.json({ ok: true, deleted, ids: list, all: false });
  } catch (err) {
    return errorResponse(
      res,
      500,
      'PROJECT_DELETE_FAILED',
      err.message || '프로젝트 삭제에 실패했습니다.'
    );
  }
});

router.get('/:projectId/audits', (req, res) => {
  const db = getDb(req);
  const { projectId } = req.params;

  const project = db
    .prepare(
      `SELECT id, name, category FROM projects WHERE id = ?`
    )
    .get(projectId);
  if (!project) {
    return errorResponse(res, 404, 'PROJECT_NOT_FOUND', '프로젝트를 찾을 수 없습니다.');
  }

  const audits = db
    .prepare(
      `SELECT id AS auditId, target_url AS targetUrl, status,
              overall_score AS overallScore, created_at AS createdAt
       FROM audits WHERE project_id = ?
       ORDER BY created_at DESC`
    )
    .all(projectId);

  return res.json({
    project: mapProjectRow(project),
    audits,
  });
});

module.exports = router;
