const express = require('express');
const { randomUUID } = require('crypto');
const { sendContactEmail } = require('../utils/mailer');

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

/**
 * POST /api/contact  (also mounted at /api/v1/contact)
 * Save inquiry to SQLite, then attempt email notification.
 */
router.post('/', async (req, res) => {
  const db = getDb(req);
  const body = req.body || {};

  const name = String(body.name || '').trim();
  const email = String(body.email || '').trim();
  const message = String(body.message || '').trim();
  const company = String(body.company || '').trim();
  const phone = String(body.phone || body.tel || '').trim();
  const inquiryType = String(body.inquiryType || body.type || 'general').trim() || 'general';
  const pageUrl = String(body.pageUrl || body.url || body.referrer || '').trim();

  if (!name) return errorResponse(res, 400, 'MISSING_NAME', '이름은 필수입니다.');
  if (!email) return errorResponse(res, 400, 'MISSING_EMAIL', '이메일은 필수입니다.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return errorResponse(res, 400, 'INVALID_EMAIL', '올바른 이메일 형식이 아닙니다.');
  }
  if (!message) return errorResponse(res, 400, 'MISSING_MESSAGE', '문의 내용은 필수입니다.');

  const id = randomUUID();
  const createdAt = new Date().toISOString();

  try {
    db.prepare(
      `INSERT INTO contacts (
        id, name, company, email, phone, message, inquiry_type, page_url, status, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'UNREAD', ?)`
    ).run(id, name, company, email, phone, message, inquiryType, pageUrl, createdAt);
  } catch (err) {
    console.error('[Contact] DB insert failed:', err.message);
    return errorResponse(res, 500, 'CONTACT_SAVE_FAILED', '문의 저장에 실패했습니다.');
  }

  const inquiry = {
    id,
    name,
    company,
    email,
    phone,
    message,
    inquiryType,
    pageUrl,
    status: 'UNREAD',
    createdAt,
  };

  let emailResult = { sent: false };
  try {
    emailResult = await sendContactEmail(inquiry);
  } catch (err) {
    console.error('[Contact] Email failed:', err.message);
    emailResult = { sent: false, reason: err.message };
  }

  return res.status(201).json({
    ok: true,
    inquiry: mapRow({
      id,
      name,
      company,
      email,
      phone,
      message,
      inquiry_type: inquiryType,
      page_url: pageUrl,
      status: 'UNREAD',
      created_at: createdAt,
      read_at: null,
    }),
    email: {
      sent: !!emailResult.sent,
      mode: emailResult.mode || null,
    },
    message: '문의가 접수되었습니다. 확인 후 연락드리겠습니다.',
  });
});

module.exports = router;
module.exports.mapContactRow = mapRow;
