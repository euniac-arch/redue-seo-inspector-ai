const fs = require('fs');
const path = require('path');

/**
 * Send contact inquiry notification email.
 * Uses nodemailer when SMTP env is configured; otherwise logs to storage/contact-mail.log.
 */
async function sendContactEmail(inquiry) {
  const to = process.env.CONTACT_TO_EMAIL || process.env.ADMIN_EMAIL || '';
  const from = process.env.CONTACT_FROM_EMAIL || process.env.SMTP_USER || 'noreply@redue.local';
  const subject = `[REDUE 문의] ${inquiry.name}${inquiry.company ? ` · ${inquiry.company}` : ''}`;
  const text = [
    '새 고객 문의가 접수되었습니다.',
    '',
    `ID: ${inquiry.id}`,
    `성함: ${inquiry.name}`,
    `회사: ${inquiry.company || '—'}`,
    `이메일: ${inquiry.email}`,
    `연락처: ${inquiry.phone || '—'}`,
    `문의유형: ${inquiry.inquiryType || inquiry.inquiry_type || '—'}`,
    `접속 URL: ${inquiry.pageUrl || inquiry.page_url || '—'}`,
    `제출일시: ${inquiry.createdAt || inquiry.created_at || ''}`,
    '',
    '—— 문의 내용 ——',
    inquiry.message || '',
    '',
    `관리자: /admin/inquiries/${inquiry.id}`,
  ].join('\n');

  const smtpHost = process.env.SMTP_HOST || '';
  const smtpUser = process.env.SMTP_USER || '';
  const smtpPass = process.env.SMTP_PASS || process.env.SMTP_PASSWORD || '';

  if (to && smtpHost && smtpUser && smtpPass) {
    try {
      const nodemailer = require('nodemailer');
      const transporter = nodemailer.createTransport({
        host: smtpHost,
        port: Number(process.env.SMTP_PORT || 587),
        secure: String(process.env.SMTP_SECURE || '').toLowerCase() === 'true',
        auth: { user: smtpUser, pass: smtpPass },
      });
      const info = await transporter.sendMail({ from, to, subject, text });
      return { sent: true, messageId: info.messageId, mode: 'smtp' };
    } catch (err) {
      console.error('[Mailer] SMTP send failed:', err.message);
      appendMailLog(subject, text, `SMTP_ERROR: ${err.message}`);
      return { sent: false, reason: err.message, mode: 'smtp_failed' };
    }
  }

  appendMailLog(subject, text, to ? 'SMTP_NOT_CONFIGURED' : 'NO_RECIPIENT');
  return {
    sent: false,
    reason: to ? 'SMTP_NOT_CONFIGURED' : 'NO_RECIPIENT',
    mode: 'log',
  };
}

function appendMailLog(subject, text, note) {
  try {
    const { getStorageDir, ensureDir } = require('./paths');
    const storageDir = getStorageDir();
    ensureDir(storageDir);
    const logPath = path.join(storageDir, 'contact-mail.log');
    const block = [
      `\n===== ${new Date().toISOString()} (${note}) =====`,
      `Subject: ${subject}`,
      text,
      '',
    ].join('\n');
    fs.appendFileSync(logPath, block, 'utf8');
  } catch (err) {
    console.error('[Mailer] Failed to write contact-mail.log:', err.message);
  }
}

module.exports = { sendContactEmail };
