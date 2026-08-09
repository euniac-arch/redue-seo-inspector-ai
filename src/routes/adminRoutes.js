const express = require('express');
const {
  requireAdminApi,
  verifyAdminPassword,
  setAdminSessionCookie,
  clearAdminSessionCookie,
  isAdminAuthenticated,
} = require('../middleware/adminAuth');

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

function mapRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    company: row.company || '',
    email: row.email,
    phone: row.phone || '',
    message: row.message,
    inquiryType: row.inquiry_type || 'general',
    pageUrl: row.page_url || '',
    status: row.status || 'UNREAD',
    createdAt: row.created_at,
    readAt: row.read_at || null,
  };
}

router.get('/session', (req, res) => {
  return res.json({ authenticated: isAdminAuthenticated(req) });
});

router.post('/login', (req, res) => {
  const password = String(req.body?.password || '');
  if (!verifyAdminPassword(password)) {
    return errorResponse(res, 401, 'INVALID_PASSWORD', '비밀번호가 올바르지 않습니다.');
  }
  setAdminSessionCookie(res);
  return res.json({ ok: true, message: '로그인되었습니다.' });
});

router.post('/logout', (req, res) => {
  clearAdminSessionCookie(res);
  return res.json({ ok: true });
});

router.get('/inquiries', requireAdminApi, (req, res) => {
  const db = getDb(req);
  const status = String(req.query.status || 'all').toUpperCase();
  let rows;
  if (status === 'UNREAD' || status === 'READ') {
    rows = db
      .prepare(
        `SELECT * FROM contacts WHERE status = ? ORDER BY datetime(created_at) DESC`
      )
      .all(status);
  } else {
    rows = db
      .prepare(`SELECT * FROM contacts ORDER BY datetime(created_at) DESC`)
      .all();
  }

  const inquiries = rows.map(mapRow);
  const unreadCount = db
    .prepare(`SELECT COUNT(*) AS c FROM contacts WHERE status = 'UNREAD'`)
    .get().c;

  return res.json({
    inquiries,
    total: inquiries.length,
    unreadCount,
    filter: status === 'UNREAD' || status === 'READ' ? status : 'all',
  });
});

router.get('/inquiries/:id', requireAdminApi, (req, res) => {
  const db = getDb(req);
  const row = db.prepare(`SELECT * FROM contacts WHERE id = ?`).get(req.params.id);
  if (!row) return errorResponse(res, 404, 'NOT_FOUND', '문의를 찾을 수 없습니다.');
  return res.json({ inquiry: mapRow(row) });
});

/** Mark as READ on detail view */
router.post('/inquiries/:id/read', requireAdminApi, (req, res) => {
  const db = getDb(req);
  const row = db.prepare(`SELECT * FROM contacts WHERE id = ?`).get(req.params.id);
  if (!row) return errorResponse(res, 404, 'NOT_FOUND', '문의를 찾을 수 없습니다.');

  if (row.status !== 'READ') {
    const readAt = new Date().toISOString();
    db.prepare(
      `UPDATE contacts SET status = 'READ', read_at = ? WHERE id = ?`
    ).run(readAt, req.params.id);
    row.status = 'READ';
    row.read_at = readAt;
  }

  return res.json({ ok: true, inquiry: mapRow(row) });
});

router.patch('/inquiries/:id/status', requireAdminApi, (req, res) => {
  const db = getDb(req);
  const next = String(req.body?.status || '').toUpperCase();
  if (next !== 'READ' && next !== 'UNREAD') {
    return errorResponse(res, 400, 'INVALID_STATUS', 'status는 READ 또는 UNREAD 여야 합니다.');
  }
  const row = db.prepare(`SELECT * FROM contacts WHERE id = ?`).get(req.params.id);
  if (!row) return errorResponse(res, 404, 'NOT_FOUND', '문의를 찾을 수 없습니다.');

  const readAt = next === 'READ' ? new Date().toISOString() : null;
  db.prepare(`UPDATE contacts SET status = ?, read_at = ? WHERE id = ?`).run(
    next,
    readAt,
    req.params.id
  );
  row.status = next;
  row.read_at = readAt;
  return res.json({ ok: true, inquiry: mapRow(row) });
});

router.delete('/inquiries/:id', requireAdminApi, (req, res) => {
  const db = getDb(req);
  const info = db.prepare(`DELETE FROM contacts WHERE id = ?`).run(req.params.id);
  if (!info.changes) return errorResponse(res, 404, 'NOT_FOUND', '문의를 찾을 수 없습니다.');
  return res.json({ ok: true, deleted: info.changes });
});

module.exports = router;
