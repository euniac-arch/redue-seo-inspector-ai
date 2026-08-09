const ADMIN_API = '/api/v1/admin';

function $(sel) {
  return document.querySelector(sel);
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatDateTime(value) {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${y}.${m}.${day} ${hh}:${mm}`;
}

function inquiryTypeLabel(type) {
  const map = {
    general: '일반 문의',
    diagnose: '무상 진단',
    project: '프로젝트 문의',
    seo: 'SEO 컨설팅',
    other: '기타',
  };
  return map[type] || type || '일반 문의';
}

function statusBadge(status) {
  const isRead = String(status).toUpperCase() === 'READ';
  return `<span class="admin-status ${isRead ? 'is-read' : 'is-unread'}">${
    isRead ? '확인 완료' : '미확인'
  }</span>`;
}

async function adminFetch(url, options = {}) {
  const res = await fetch(url, {
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) {
    const next = encodeURIComponent(location.pathname + location.search);
    location.href = `/admin/login?next=${next}`;
    throw new Error('UNAUTHORIZED');
  }
  if (!res.ok) throw new Error(data.message || '요청에 실패했습니다.');
  return data;
}

function bindLogout() {
  $('#admin-logout-btn')?.addEventListener('click', async () => {
    try {
      await adminFetch(`${ADMIN_API}/logout`, { method: 'POST', body: '{}' });
    } catch {
      /* ignore */
    }
    location.href = '/admin/login';
  });
}

async function initLoginPage() {
  const form = $('#admin-login-form');
  if (!form) return;

  // Already logged in → go to list
  try {
    const session = await fetch(`${ADMIN_API}/session`, { credentials: 'same-origin' }).then((r) =>
      r.json()
    );
    if (session.authenticated) {
      const params = new URLSearchParams(location.search);
      location.href = params.get('next') || '/admin/inquiries';
      return;
    }
  } catch {
    /* stay on login */
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const errorEl = $('#admin-login-error');
    const password = $('#admin-password')?.value || '';
    if (errorEl) {
      errorEl.hidden = true;
      errorEl.textContent = '';
    }
    try {
      await adminFetch(`${ADMIN_API}/login`, {
        method: 'POST',
        body: JSON.stringify({ password }),
      });
      const params = new URLSearchParams(location.search);
      location.href = params.get('next') || '/admin/inquiries';
    } catch (err) {
      if (errorEl) {
        errorEl.hidden = false;
        errorEl.textContent = err.message || '로그인에 실패했습니다.';
      }
    }
  });
}

async function initInquiriesPage() {
  bindLogout();
  const listEl = $('#inquiry-list');
  const filterEl = $('#inquiry-status-filter');
  const countEl = $('#inquiry-result-count');
  const badgeEl = $('#admin-unread-badge');
  if (!listEl) return;

  async function load() {
    const status = filterEl?.value || 'all';
    listEl.innerHTML = '<div class="loading-spinner">불러오는 중...</div>';
    try {
      const qs = status && status !== 'all' ? `?status=${encodeURIComponent(status)}` : '';
      const data = await adminFetch(`${ADMIN_API}/inquiries${qs}`);
      const rows = data.inquiries || [];

      if (countEl) countEl.textContent = `전체 ${data.total || rows.length}건`;
      if (badgeEl) {
        const n = Number(data.unreadCount || 0);
        badgeEl.hidden = n <= 0;
        badgeEl.textContent = `미확인 ${n}`;
      }

      if (!rows.length) {
        listEl.innerHTML = `
          <div class="admin-empty">
            <strong>등록된 문의가 없습니다.</strong>
            <p>고객이 문의 폼을 제출하면 이곳에 표시됩니다.</p>
          </div>`;
        return;
      }

      listEl.innerHTML = `
        <table class="admin-table">
          <thead>
            <tr>
              <th>번호</th>
              <th>신청일시</th>
              <th>고객/회사명</th>
              <th>연락처</th>
              <th>이메일</th>
              <th>열람상태</th>
            </tr>
          </thead>
          <tbody>
            ${rows
              .map((item, idx) => {
                const customer = item.company
                  ? `${escapeHtml(item.name)} / ${escapeHtml(item.company)}`
                  : escapeHtml(item.name);
                return `
              <tr class="admin-row ${item.status === 'UNREAD' ? 'is-unread' : ''}" data-href="/admin/inquiries/${encodeURIComponent(item.id)}">
                <td>${rows.length - idx}</td>
                <td>${escapeHtml(formatDateTime(item.createdAt))}</td>
                <td>${customer}</td>
                <td>${escapeHtml(item.phone || '—')}</td>
                <td>${escapeHtml(item.email)}</td>
                <td>${statusBadge(item.status)}</td>
              </tr>`;
              })
              .join('')}
          </tbody>
        </table>`;

      listEl.querySelectorAll('.admin-row').forEach((row) => {
        row.addEventListener('click', () => {
          const href = row.getAttribute('data-href');
          if (href) location.href = href;
        });
        row.addEventListener('keydown', (ev) => {
          if (ev.key === 'Enter' || ev.key === ' ') {
            ev.preventDefault();
            const href = row.getAttribute('data-href');
            if (href) location.href = href;
          }
        });
        row.tabIndex = 0;
      });
    } catch (err) {
      if (err.message === 'UNAUTHORIZED') return;
      listEl.innerHTML = `<div class="admin-empty"><strong>${escapeHtml(err.message)}</strong></div>`;
    }
  }

  filterEl?.addEventListener('change', load);
  await load();
}

function getInquiryIdFromPath() {
  const parts = location.pathname.split('/').filter(Boolean);
  // /admin/inquiries/:id
  if (parts[0] === 'admin' && parts[1] === 'inquiries' && parts[2]) {
    return decodeURIComponent(parts[2]);
  }
  return new URLSearchParams(location.search).get('id') || '';
}

async function initInquiryDetailPage() {
  bindLogout();
  const root = $('#inquiry-detail');
  const id = getInquiryIdFromPath();
  if (!root) return;

  if (!id) {
    root.innerHTML = `<div class="admin-empty"><strong>문의 ID가 없습니다.</strong><p><a href="/admin/inquiries">목록으로 돌아가기</a></p></div>`;
    return;
  }

  try {
    // Auto mark as READ on entry
    await adminFetch(`${ADMIN_API}/inquiries/${encodeURIComponent(id)}/read`, {
      method: 'POST',
      body: '{}',
    });
    const data = await adminFetch(`${ADMIN_API}/inquiries/${encodeURIComponent(id)}`);
    const item = data.inquiry;
    if (!item) throw new Error('문의를 찾을 수 없습니다.');

    root.innerHTML = `
      <div class="admin-detail-head">
        <div>
          <p class="admin-eyebrow">Inquiry Detail</p>
          <h1>${escapeHtml(item.name)} 님의 문의</h1>
          <p class="admin-detail-meta">${statusBadge(item.status)} · ${escapeHtml(formatDateTime(item.createdAt))}</p>
        </div>
        <div class="admin-detail-actions">
          <a class="btn-batch" href="/admin/inquiries">목록으로 돌아가기</a>
          <button type="button" class="btn-batch btn-batch-danger" id="btn-delete-inquiry">문의 삭제</button>
        </div>
      </div>

      <section class="admin-info-card" aria-label="고객 상세정보">
        <h2>고객 상세정보</h2>
        <dl class="admin-info-grid">
          <div><dt>성함</dt><dd>${escapeHtml(item.name)}</dd></div>
          <div><dt>회사명</dt><dd>${escapeHtml(item.company || '—')}</dd></div>
          <div><dt>연락처</dt><dd>${escapeHtml(item.phone || '—')}</dd></div>
          <div><dt>이메일</dt><dd><a href="mailto:${escapeHtml(item.email)}">${escapeHtml(item.email)}</a></dd></div>
          <div><dt>접속 URL</dt><dd>${
            item.pageUrl
              ? `<a href="${escapeHtml(item.pageUrl)}" target="_blank" rel="noopener">${escapeHtml(item.pageUrl)}</a>`
              : '—'
          }</dd></div>
          <div><dt>문의 유형</dt><dd>${escapeHtml(inquiryTypeLabel(item.inquiryType))}</dd></div>
          <div><dt>제출 일시</dt><dd>${escapeHtml(formatDateTime(item.createdAt))}</dd></div>
          <div><dt>열람 상태</dt><dd>${statusBadge(item.status)}</dd></div>
        </dl>
      </section>

      <section class="admin-message-card" aria-label="문의 본문">
        <h2>문의 상세 본문</h2>
        <div class="admin-message-body">${escapeHtml(item.message).replace(/\n/g, '<br>')}</div>
      </section>
    `;

    $('#btn-delete-inquiry')?.addEventListener('click', async () => {
      if (!window.confirm('이 문의를 삭제할까요? 삭제 후 복구할 수 없습니다.')) return;
      try {
        await adminFetch(`${ADMIN_API}/inquiries/${encodeURIComponent(id)}`, {
          method: 'DELETE',
        });
        location.href = '/admin/inquiries';
      } catch (err) {
        alert(err.message || '삭제에 실패했습니다.');
      }
    });
  } catch (err) {
    if (err.message === 'UNAUTHORIZED') return;
    root.innerHTML = `
      <div class="admin-empty">
        <strong>${escapeHtml(err.message || '문의를 불러오지 못했습니다.')}</strong>
        <p><a href="/admin/inquiries">목록으로 돌아가기</a></p>
      </div>`;
  }
}

function getSavedTheme() {
  try {
    if (!localStorage.getItem('redue_theme_stripe_v1')) {
      localStorage.setItem('theme', 'light');
      localStorage.setItem('redue_theme', 'light');
      localStorage.setItem('rd-theme', 'light');
      localStorage.setItem('redue_theme_stripe_v1', '1');
    }
  } catch {
    /* ignore */
  }
  const saved =
    localStorage.getItem('theme') ||
    localStorage.getItem('redue_theme') ||
    localStorage.getItem('rd-theme') ||
    'light';
  return saved === 'dark' ? 'dark' : 'light';
}

function applyTheme(theme) {
  const root = document.documentElement;
  const isDark = theme === 'dark';
  root.classList.toggle('dark', isDark);
  root.classList.toggle('dark-mode', isDark);
  root.classList.toggle('light-mode', !isDark);
  localStorage.setItem('theme', isDark ? 'dark' : 'light');
  localStorage.setItem('redue_theme', isDark ? 'dark' : 'light');
  localStorage.setItem('rd-theme', isDark ? 'dark' : 'light');
}

function initThemeToggle() {
  applyTheme(getSavedTheme());
  const btn = document.getElementById('theme-toggle');
  if (!btn || btn.dataset.bound === '1') return;
  btn.dataset.bound = '1';

  const syncUi = () => {
    const isDark = document.documentElement.classList.contains('dark');
    btn.setAttribute('aria-pressed', isDark ? 'true' : 'false');
    btn.setAttribute('aria-label', isDark ? '라이트 모드로 변경' : '다크 모드로 변경');
  };
  syncUi();

  btn.addEventListener('click', () => {
    const root = document.documentElement;
    const isDark = root.classList.toggle('dark');
    root.classList.toggle('dark-mode', isDark);
    root.classList.toggle('light-mode', !isDark);
    localStorage.setItem('theme', isDark ? 'dark' : 'light');
    localStorage.setItem('redue_theme', isDark ? 'dark' : 'light');
    localStorage.setItem('rd-theme', isDark ? 'dark' : 'light');
    syncUi();
  });
}

document.addEventListener('DOMContentLoaded', () => {
  initThemeToggle();
  const page = document.body?.dataset?.page;
  if (page === 'admin-login') initLoginPage();
  else if (page === 'admin-inquiries') initInquiriesPage();
  else if (page === 'admin-inquiry-detail') initInquiryDetailPage();
});
