/**
 * REDUE SEO Inspector AI — Frontend App
 * index.html: URL 입력 + SSE 진행률
 * dashboard.html: Chart.js 결과 렌더링
 */

const API_BASE = '/api/v1';

/** 프로젝트 업종 카테고리 표준 (백엔드와 동일) */
const PROJECT_CATEGORY_LABELS = {
  MEDICAL: '의료/병원',
  CORPORATE: '기업/브랜드',
  COMMERCE: '쇼핑몰/EC',
  PUBLIC: '관공서/교육',
  SOLUTIONS: 'AI/웹솔루션',
};
const DEFAULT_PROJECT_CATEGORY = 'SOLUTIONS';
const LEGACY_CATEGORY_MAP = {
  all: 'ALL',
  medical: 'MEDICAL',
  brand: 'CORPORATE',
  ecommerce: 'COMMERCE',
  public: 'PUBLIC',
  ai: 'SOLUTIONS',
  diagnosed: 'SOLUTIONS',
  '의료/병원': 'MEDICAL',
  '기업/브랜드': 'CORPORATE',
  '쇼핑몰/EC': 'COMMERCE',
  '관공서/교육': 'PUBLIC',
  'AI/웹솔루션': 'SOLUTIONS',
};

function normalizeProjectCategory(value, { allowAll = false } = {}) {
  if (value == null || value === '') {
    return allowAll ? 'ALL' : DEFAULT_PROJECT_CATEGORY;
  }
  const raw = String(value).trim();
  const upper = raw.toUpperCase();
  if (allowAll && (upper === 'ALL' || raw === 'all')) return 'ALL';
  if (PROJECT_CATEGORY_LABELS[upper]) return upper;
  if (LEGACY_CATEGORY_MAP[raw]) return LEGACY_CATEGORY_MAP[raw];
  const lower = raw.toLowerCase();
  if (LEGACY_CATEGORY_MAP[lower]) return LEGACY_CATEGORY_MAP[lower];
  return DEFAULT_PROJECT_CATEGORY;
}

function getProjectCategoryLabel(code) {
  const normalized = normalizeProjectCategory(code);
  return PROJECT_CATEGORY_LABELS[normalized] || PROJECT_CATEGORY_LABELS[DEFAULT_PROJECT_CATEGORY];
}

function categoryBadgeClass(code) {
  const normalized = normalizeProjectCategory(code).toLowerCase();
  return `project-cat project-cat--${normalized}`;
}

const REAL_DIAGNOSES_KEY = 'redue_real_diagnoses';

function getRealProjectData() {
  try {
    const raw = localStorage.getItem(REAL_DIAGNOSES_KEY) || '[]';
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map((item) => {
      if (!item || typeof item !== 'object') return item;
      const category = normalizeProjectCategory(item.category);
      return {
        ...item,
        category,
        categoryLabel: getProjectCategoryLabel(category),
      };
    });
  } catch {
    return [];
  }
}

function setRealProjectData(list) {
  try {
    const safe = Array.isArray(list) ? list.slice(0, 100) : [];
    localStorage.setItem(REAL_DIAGNOSES_KEY, JSON.stringify(safe));
  } catch {
    /* ignore quota / private mode */
  }
}

function hostFromUrl(url) {
  try {
    return new URL(url).hostname.replace(/^www\./i, '') || String(url || 'site');
  } catch {
    return String(url || 'site').replace(/^https?:\/\//, '').split('/')[0] || 'site';
  }
}

function formatShortDate(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}.${m}.${d}`;
}

const PORTFOLIO_VIS_KEY = 'redue_portfolio_visibility';

function getPortfolioVisibilityMap() {
  try {
    const parsed = JSON.parse(localStorage.getItem(PORTFOLIO_VIS_KEY) || '{}');
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function setPortfolioVisibilityKeys(keys = [], visible) {
  const map = getPortfolioVisibilityMap();
  keys.filter(Boolean).forEach((key) => {
    map[String(key)] = !!visible;
  });
  try {
    localStorage.setItem(PORTFOLIO_VIS_KEY, JSON.stringify(map));
  } catch {
    /* ignore */
  }
  return map;
}

function isPortfolioVisibleFor(projectId, url, auditId) {
  const map = getPortfolioVisibilityMap();
  if (projectId != null && map[String(projectId)] != null) return !!map[String(projectId)];
  if (url && map[String(url)] != null) return !!map[String(url)];
  if (auditId != null && map[String(auditId)] != null) return !!map[String(auditId)];

  const record = getRealProjectData().find(
    (r) =>
      (projectId && (r.projectId === projectId || r.id === projectId)) ||
      (url && r.url === url) ||
      (auditId && r.id === auditId)
  );
  return !!record?.isPortfolioVisible;
}

function updateProjectPortfolioStatus(projectId, isChecked, url = '', auditId = '') {
  const visible = !!isChecked;
  setPortfolioVisibilityKeys([projectId, url, auditId], visible);

  const list = getRealProjectData().map((r) => {
    const match =
      (projectId && (r.projectId === projectId || r.id === projectId)) ||
      (url && r.url === url) ||
      (auditId && r.id === auditId);
    if (!match) return r;
    return { ...r, isPortfolioVisible: visible };
  });
  setRealProjectData(list);
  return visible;
}

/**
 * 진단 API / raw_json 에서 LCP·CLS를 추출해 화면 표시용 문자열로 정규화한다.
 * - LCP: ms 수치 → "0.58s" (이미 "…s"/"…ms" 문자열이면 그대로 사용)
 * - CLS: 수치 → "0.024" (소수 3자리)
 */
function formatCwvDisplay(audit = {}) {
  const metrics =
    audit.cwvMetrics ||
    audit.parsed?.raw?.cwvMetrics ||
    audit.parsed?.cwvMetrics ||
    audit.raw?.cwvMetrics ||
    {};

  const rawLcp = audit.lcp ?? metrics.lcp;
  const rawCls = audit.cls ?? metrics.cls;

  let lcp = '—';
  if (rawLcp != null && rawLcp !== '' && rawLcp !== '—') {
    if (typeof rawLcp === 'string' && /[a-z]/i.test(rawLcp)) {
      // API가 이미 "0.58s" / "576ms" 형태로 준 경우
      lcp = rawLcp.trim();
    } else {
      const n = Number(rawLcp);
      if (Number.isFinite(n)) {
        // Playwright startTime / cwvMetrics.lcp 는 ms
        lcp = `${(n / 1000).toFixed(2)}s`;
      }
    }
  }

  let cls = '—';
  if (rawCls != null && rawCls !== '' && rawCls !== '—') {
    if (typeof rawCls === 'string' && !Number.isFinite(Number(rawCls))) {
      cls = rawCls.trim();
    } else {
      const n = Number(rawCls);
      if (Number.isFinite(n)) cls = n.toFixed(3);
    }
  }

  return { lcp, cls };
}

function mapAuditToRealDiagnosis(audit = {}) {
  const scores = audit.scores || {};
  const seo = Number(scores.meta ?? scores.seo ?? audit.metaScore ?? audit.overallScore ?? 0) || 0;
  const performance = Number(scores.performance ?? audit.perfScore ?? 0) || 0;
  const schema = Number(scores.schema ?? audit.schemaScore ?? 0) || 0;
  const accessibility =
    Number(scores.security ?? scores.accessibility ?? audit.securityScore ?? Math.round((seo + performance) / 2)) || 0;
  const geo = Number(scores.aiVisibility ?? scores.geo ?? audit.aiVisScore ?? 0) || 0;
  const overall =
    Number(
      audit.overallScore ??
        Math.round((seo + performance + schema + accessibility + geo) / 5)
    ) || 0;
  const createdAt = audit.createdAt || new Date().toISOString();
  const url = audit.targetUrl || audit.url || '';
  const name = audit.projectName || audit.name || hostFromUrl(url);
  const schemaOk = schema >= 80;
  const geoOk = geo >= 70;
  const projectId = audit.projectId || null;
  const id = String(audit.auditId || audit.id || `diag-${Date.now()}`);
  const { lcp, cls } = formatCwvDisplay(audit);

  const category = normalizeProjectCategory(audit.category || audit.categoryCode);
  const categoryLabel =
    audit.categoryLabel || getProjectCategoryLabel(category);

  return {
    id,
    name,
    url,
    category,
    categoryLabel,
    thumbnailUrl: audit.thumbnailUrl || '',
    requestDate: formatShortDate(createdAt),
    completeDate: formatShortDate(createdAt),
    durationDays: 0,
    tech: [
      '실제 SEO 진단',
      schemaOk ? 'Schema 검증' : 'Schema 개선 필요',
      geoOk ? 'GEO 대응' : 'GEO 개선 필요',
    ],
    scores: { seo, performance, schema, accessibility, geo },
    overall,
    lcp,
    cls,
    richResults: schemaOk ? `스키마 ${schema}점` : `스키마 개선 필요 (${schema})`,
    schemaLabel: `스키마 ${schema}점`,
    schemaDesc: schemaOk
      ? 'Schema.org 구조화 데이터 진단 완료'
      : '구조화 데이터 보완이 필요합니다',
    geoLabel: `GEO ${geo}점`,
    geoDesc: geoOk
      ? 'AI 검색 가시성 진단 완료'
      : 'GEO(AI 검색) 대응 보완이 필요합니다',
    schemaLog: [
      `스키마 점수: ${schema}`,
      `메타/SEO 점수: ${seo}`,
      `성능 점수: ${performance}`,
      `종합: ${overall}`,
    ],
    geoStatus: [
      `AI Visibility: ${geo}`,
      audit.geoGrade ? `GEO Grade: ${audit.geoGrade}` : null,
    ].filter(Boolean),
    createdAt,
    cmsType: audit.cmsType || 'UNKNOWN',
    projectId,
    isPortfolioVisible: isPortfolioVisibleFor(projectId, url, id),
  };
}

function upsertRealDiagnosis(record) {
  if (!record?.id) return getRealProjectData();
  const existing = getRealProjectData().find(
    (r) => r.id === record.id || (record.url && r.url === record.url)
  );
  const mergedRecord = {
    ...record,
    isPortfolioVisible:
      record.isPortfolioVisible ??
      existing?.isPortfolioVisible ??
      isPortfolioVisibleFor(record.projectId, record.url, record.id),
  };
  const prev = getRealProjectData().filter(
    (r) => r.id !== mergedRecord.id && r.url !== mergedRecord.url
  );
  prev.unshift(mergedRecord);
  setRealProjectData(prev);
  return prev;
}

function mergeRealDiagnoses(records = []) {
  const byKey = new Map();
  [...getRealProjectData(), ...records].forEach((item) => {
    if (!item?.id && !item?.url) return;
    const key = item.url || item.id;
    const prev = byKey.get(key);
    if (!prev) {
      byKey.set(key, {
        ...item,
        isPortfolioVisible:
          item.isPortfolioVisible ??
          isPortfolioVisibleFor(item.projectId, item.url, item.id),
      });
      return;
    }
    const prevTime = new Date(prev.createdAt || 0).getTime();
    const nextTime = new Date(item.createdAt || 0).getTime();
    const newer = nextTime >= prevTime ? item : prev;
    const older = newer === item ? prev : item;
    byKey.set(key, {
      ...newer,
      // 목록 API에 CWV가 없는 쪽과 병합될 때 기존 LCP/CLS 유지
      lcp: newer.lcp && newer.lcp !== '—' ? newer.lcp : older.lcp || '—',
      cls: newer.cls && newer.cls !== '—' ? newer.cls : older.cls || '—',
      isPortfolioVisible:
        older.isPortfolioVisible ||
        newer.isPortfolioVisible ||
        isPortfolioVisibleFor(newer.projectId || older.projectId, newer.url || older.url, newer.id),
    });
  });
  const merged = [...byKey.values()].sort(
    (a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0)
  );
  setRealProjectData(merged);
  return merged;
}

async function persistCompletedAudit(auditId) {
  if (!auditId) return null;
  try {
    const audit = await fetchAuditResult(auditId);
    if (String(audit.status || '').toUpperCase() !== 'COMPLETED') return null;
    const record = mapAuditToRealDiagnosis(audit);
    upsertRealDiagnosis(record);
    return record;
  } catch {
    return null;
  }
}

async function syncRealDiagnosesFromApi({ replace = false } = {}) {
  try {
    const res = await fetch(`${API_BASE}/projects`);
    const data = await res.json();
    if (!res.ok) return getRealProjectData();

    const cwvByAuditId = new Map();
    for (const a of data.recentAudits || []) {
      if (a?.auditId) cwvByAuditId.set(String(a.auditId), { lcp: a.lcp, cls: a.cls });
    }

    const fromAudits = (data.recentAudits || [])
      .filter((a) => String(a.status || '').toUpperCase() === 'COMPLETED')
      .map((a) =>
        mapAuditToRealDiagnosis({
          auditId: a.auditId,
          projectId: a.projectId,
          targetUrl: a.targetUrl,
          projectName: a.projectName,
          overallScore: a.overallScore,
          createdAt: a.createdAt,
          category: a.category,
          categoryLabel: a.categoryLabel,
          thumbnailUrl: a.thumbnailUrl,
          lcp: a.lcp,
          cls: a.cls,
          scores: {
            meta: a.metaScore,
            schema: a.schemaScore,
            performance: a.perfScore,
            security: a.securityScore,
            aiVisibility: a.aiVisScore,
          },
        })
      );

    const fromProjects = (data.projects || [])
      .filter((p) => p.latestAuditId && p.latestScore != null)
      .map((p) => {
        const cwv = cwvByAuditId.get(String(p.latestAuditId)) || {};
        return mapAuditToRealDiagnosis({
          auditId: p.latestAuditId,
          projectId: p.id,
          targetUrl: p.targetUrl,
          projectName: p.name,
          overallScore: p.latestScore,
          createdAt: p.createdAt,
          cmsType: p.cmsType,
          category: p.category,
          categoryLabel: p.categoryLabel,
          thumbnailUrl: p.thumbnailUrl,
          lcp: cwv.lcp,
          cls: cwv.cls,
          scores: {
            meta: p.latestSeoScore,
            schema: p.latestSchemaScore,
            performance: p.latestPerfScore,
            security: p.latestSecurityScore,
            aiVisibility: p.latestGeoScore,
          },
        });
      });

    const incoming = [...fromAudits, ...fromProjects];
    // After delete/reload: API is source of truth (prevent localStorage resurrection)
    if (replace) {
      const byKey = new Map();
      incoming.forEach((item) => {
        if (!item?.id && !item?.url) return;
        const key = item.id || item.url;
        const prev = byKey.get(key);
        byKey.set(key, {
          ...(prev || {}),
          ...item,
          lcp: item.lcp && item.lcp !== '—' ? item.lcp : prev?.lcp || item.lcp || '—',
          cls: item.cls && item.cls !== '—' ? item.cls : prev?.cls || item.cls || '—',
          isPortfolioVisible: isPortfolioVisibleFor(item.projectId, item.url, item.id),
        });
      });
      const next = [...byKey.values()].sort(
        (a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0)
      );
      setRealProjectData(next);
      return next;
    }

    return mergeRealDiagnoses(incoming);
  } catch {
    return getRealProjectData();
  }
}

function renderEmptyStateContainer({
  title = '등록되거나 최근 진단된 실제 프로젝트 내역이 없습니다.',
  subtext = '상단 URL 진단창에서 사이트 진단을 실행하거나 새로운 프로젝트를 등록해보세요.',
  ctaHref = '/#diagnose',
  ctaLabel = '첫 프로젝트 진단 시작하기',
} = {}) {
  return `
    <div class="empty-state-container">
      <div class="empty-state-icon" aria-hidden="true">
        <svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">
          <path d="M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2"/>
          <rect x="9" y="3" width="6" height="4" rx="1"/>
          <circle cx="12" cy="14" r="3"/>
          <path d="m16 18 2 2"/>
        </svg>
      </div>
      <p class="empty-state-title">${title}</p>
      <p class="empty-state-subtext">${subtext}</p>
      <a class="btn empty-state-cta" href="${ctaHref}">${ctaLabel}</a>
    </div>`;
}

function getDiagnosisData() {
  return getRealProjectData();
}

function getPortfolioData() {
  return getRealProjectData().filter((item) =>
    isPortfolioVisibleFor(item.projectId || item.id, item.url, item.id)
  );
}


let activeEventSource = null;

function $(selector) {
  return document.querySelector(selector);
}

const RESULT_COUNT_ICON_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/></svg>';

/** Keep leading icon while updating "전체 N건" style count labels. */
function setResultCountText(el, text) {
  if (!el) return;
  let textEl = el.querySelector('.result-count-text');
  if (!textEl) {
    el.innerHTML = `
      <span class="result-count-icon" aria-hidden="true">${RESULT_COUNT_ICON_SVG}</span>
      <span class="result-count-text"></span>
    `;
    textEl = el.querySelector('.result-count-text');
  } else if (!el.querySelector('.result-count-icon')) {
    const icon = document.createElement('span');
    icon.className = 'result-count-icon';
    icon.setAttribute('aria-hidden', 'true');
    icon.innerHTML = RESULT_COUNT_ICON_SVG;
    el.insertBefore(icon, textEl);
  }
  textEl.textContent = text;
}

function showToast(message) {
  const existing = document.querySelector('.toast');
  if (existing) existing.remove();

  const toast = document.createElement('div');
  toast.className = 'toast';
  toast.textContent = message;
  document.body.appendChild(toast);

  setTimeout(() => toast.remove(), 2500);
}

function showError(elementId, message) {
  const el = $(elementId);
  if (!el) return;
  el.textContent = message;
  el.classList.remove('hidden');
}

function hideError(elementId) {
  const el = $(elementId);
  if (!el) return;
  el.classList.add('hidden');
  el.textContent = '';
}

function getQueryParam(name) {
  return new URLSearchParams(window.location.search).get(name);
}

async function checkApiHealth() {
  const badge = $('#api-status');
  if (!badge) return;

  try {
    const res = await fetch(`${API_BASE}/health`);
    if (!res.ok) throw new Error('offline');
    const data = await res.json();
    const online =
      data.ok === true || data.status === 'online' || data.status === 'ok';
    badge.textContent = online ? '● API 연결됨' : '● API 오류';
    badge.classList.remove('offline');
  } catch {
    badge.textContent = '● API 오프라인';
    badge.classList.add('offline');
  }
}

function updateProgress(progress, step) {
  const fill = $('#progress-fill');
  const text = $('#progress-text');
  const percent = $('#progress-percent');

  if (fill) fill.style.width = `${progress}%`;
  if (percent) percent.textContent = `${progress}%`;
  if (text) {
    text.innerHTML = `<span id="progress-percent">${progress}%</span> ${step || '진단 중...'}`;
  }
}

function closeEventSource() {
  if (activeEventSource) {
    activeEventSource.close();
    activeEventSource = null;
  }
}

function startAuditStream(auditId) {
  return new Promise((resolve, reject) => {
    closeEventSource();

    const streamUrl = `${API_BASE}/audits/${auditId}/stream`;
    activeEventSource = new EventSource(streamUrl);

    activeEventSource.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data);
        updateProgress(data.progress ?? 0, data.currentStep);

        if (data.status === 'COMPLETED') {
          closeEventSource();
          resolve(data);
        } else if (data.status === 'FAILED') {
          closeEventSource();
          reject(new Error(data.currentStep || '진단에 실패했습니다.'));
        }
      } catch (err) {
        closeEventSource();
        reject(err);
      }
    };

    activeEventSource.onerror = () => {
      closeEventSource();
      fetch(`${API_BASE}/audits/${auditId}`)
        .then((res) => res.json())
        .then((audit) => {
          if (audit.status === 'COMPLETED') {
            updateProgress(100, '진단 완료!');
            resolve({ progress: 100, status: 'COMPLETED' });
          } else if (audit.status === 'FAILED') {
            reject(new Error('진단에 실패했습니다.'));
          } else {
            reject(new Error('SSE 연결이 끊어졌습니다. 잠시 후 다시 시도해주세요.'));
          }
        })
        .catch(() => reject(new Error('SSE 연결 오류')));
    };
  });
}

async function submitAudit(url, cmsType, options = {}) {
  const res = await fetch(`${API_BASE}/audits`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      url,
      cmsType,
      rediagnose: Boolean(options.rediagnose || options.rescan),
    }),
  });

  const data = await res.json();

  if (!res.ok) {
    throw new Error(data.message || '진단 요청에 실패했습니다.');
  }

  return data;
}

async function fetchAuditResult(auditId) {
  const res = await fetch(`${API_BASE}/audits/${auditId}`);
  const data = await res.json();

  if (!res.ok) {
    throw new Error(data.message || '진단 결과를 불러올 수 없습니다.');
  }

  return data;
}

function scrollToHashTarget(options = {}) {
  const hash = location.hash;
  if (!hash || hash === '#') return false;

  let id = '';
  try {
    id = decodeURIComponent(hash.slice(1));
  } catch {
    id = hash.slice(1);
  }
  if (!id) return false;

  const behavior = options.behavior || 'smooth';
  const maxAttempts = options.retries ?? 12;

  const tryScroll = (attempt) => {
    const el = document.getElementById(id);
    if (!el) {
      if (attempt < maxAttempts) {
        window.requestAnimationFrame(() => tryScroll(attempt + 1));
      }
      return;
    }
    el.scrollIntoView({ behavior, block: 'start' });
  };

  // Wait a tick so sticky header / late layout don't cancel native hash scroll.
  window.setTimeout(() => tryScroll(0), options.delay ?? 60);
  return true;
}

function initLandingNav() {
  const nav = document.getElementById('main-nav');
  if (!nav) return;

  const links = [...nav.querySelectorAll('a[data-nav-section]')];
  const sections = links
    .map((link) => {
      const id = link.getAttribute('data-nav-section');
      const el = document.getElementById(id);
      return el ? { id, el, link } : null;
    })
    .filter(Boolean);

  const setActive = (id) => {
    links.forEach((link) => {
      link.classList.toggle('active', link.getAttribute('data-nav-section') === id);
    });
  };

  links.forEach((link) => {
    link.addEventListener('click', (e) => {
      const href = link.getAttribute('href') || '';
      if (!href.startsWith('#')) return;
      const target = document.querySelector(href);
      if (!target) return;
      e.preventDefault();
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      history.replaceState(null, '', href);
      setActive(link.getAttribute('data-nav-section'));
    });
  });

  if (!sections.length) return;

  const observer = new IntersectionObserver(
    (entries) => {
      const visible = entries
        .filter((entry) => entry.isIntersecting)
        .sort((a, b) => b.intersectionRatio - a.intersectionRatio);
      if (visible[0]) setActive(visible[0].target.id);
    },
    { rootMargin: '-40% 0px -50% 0px', threshold: [0.1, 0.35, 0.6] }
  );

  sections.forEach(({ el }) => observer.observe(el));

  if (location.hash) {
    const hashId = location.hash.slice(1);
    if (document.getElementById(hashId)) setActive(hashId);
    if ('scrollRestoration' in history) {
      history.scrollRestoration = 'manual';
    }
    scrollToHashTarget({ behavior: 'smooth' });
  } else {
    setActive('diagnose');
  }

  window.addEventListener('hashchange', () => {
    const hashId = location.hash.slice(1);
    if (hashId && document.getElementById(hashId)) setActive(hashId);
    scrollToHashTarget({ behavior: 'smooth', delay: 0 });
  });
}

function initContactForm() {
  const form = document.getElementById('contact-form');
  if (!form) return;

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = form.querySelector('button[type="submit"]');
    const fd = new FormData(form);
    const payload = {
      name: String(fd.get('name') || '').trim(),
      company: String(fd.get('company') || '').trim(),
      email: String(fd.get('email') || '').trim(),
      phone: String(fd.get('phone') || '').trim(),
      inquiryType: String(fd.get('inquiryType') || 'general').trim(),
      message: String(fd.get('message') || '').trim(),
      pageUrl: window.location.href,
    };

    if (btn) btn.disabled = true;
    try {
      const res = await fetch('/api/contact', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message || '문의 접수에 실패했습니다.');
      form.reset();
      if (typeof showToast === 'function') {
        showToast(data.message || '문의가 접수되었습니다. 확인 후 연락드리겠습니다.');
      }
    } catch (err) {
      if (typeof showToast === 'function') {
        showToast(err.message || '문의 접수에 실패했습니다.');
      } else {
        alert(err.message || '문의 접수에 실패했습니다.');
      }
    } finally {
      if (btn) btn.disabled = false;
    }
  });
}

/** Real diagnosis records only — populated via localStorage / API sync. */
const DIAGNOSIS_DATA = [];

const RADAR_LABEL_BASE = [
  'SEO(검색엔진 최적화) 점수',
  '웹 성능 (LCP/CLS)',
  '스키마(구조화 데이터) 정밀도',
  '웹 접근성',
  'GEO(AI 검색) 가독성',
];

const RADAR_LABEL_BASE_COMPACT = [
  'SEO 점수',
  '웹 성능',
  '스키마 정밀도',
  '웹 접근성',
  'GEO AI',
];

function isDarkModeActive() {
  const root = document.documentElement;
  return root.classList.contains('dark') || root.classList.contains('dark-mode');
}

function isLightModeActive() {
  return !isDarkModeActive();
}

function getSeoChartTheme() {
  const isLight = isLightModeActive();
  return {
    text: isLight ? '#0f172a' : '#EDEDED',
    grid: isLight ? 'rgba(0, 0, 0, 0.1)' : 'rgba(255, 255, 255, 0.08)',
    angle: isLight ? 'rgba(0, 0, 0, 0.1)' : 'rgba(255, 255, 255, 0.1)',
    datalabel: isLight ? '#2563eb' : '#38BDF8',
    tooltipBg: isLight ? 'rgba(255, 255, 255, 0.96)' : '#151719',
    tooltipText: isLight ? '#0f172a' : '#EDEDED',
  };
}

function applyChartThemeToInstance(chart) {
  if (!chart?.options) return;
  const theme = getSeoChartTheme();
  const scaleR = chart.options.scales?.r;
  if (scaleR) {
    scaleR.ticks = {
      ...(scaleR.ticks || {}),
      color: theme.text,
      backdropColor: 'transparent',
    };
    scaleR.pointLabels = {
      ...(scaleR.pointLabels || {}),
      color: theme.text,
    };
    scaleR.grid = { ...(scaleR.grid || {}), color: theme.grid };
    scaleR.angleLines = { ...(scaleR.angleLines || {}), color: theme.angle };
  }
  ['x', 'y'].forEach((axis) => {
    const scale = chart.options.scales?.[axis];
    if (!scale) return;
    scale.ticks = { ...(scale.ticks || {}), color: theme.text };
    if (scale.grid) scale.grid = { ...scale.grid, color: theme.grid };
  });
  if (chart.options.plugins?.datalabels) {
    chart.options.plugins.datalabels.color = theme.datalabel;
  }
  if (chart.options.plugins?.tooltip) {
    chart.options.plugins.tooltip.backgroundColor = theme.tooltipBg;
    chart.options.plugins.tooltip.titleColor = theme.tooltipText;
    chart.options.plugins.tooltip.bodyColor = theme.tooltipText;
  }
  chart.update('none');
}

function updateChartTheme(_isLight) {
  applyChartThemeToInstance(seoRadarChartInstance);
  applyChartThemeToInstance(pfModalRadarChart);
  if (typeof window !== 'undefined') {
    applyChartThemeToInstance(window.seoRadarChart);
    applyChartThemeToInstance(window.seoBarChart);
    if (typeof window.updateDashboardChartsTheme === 'function') {
      window.updateDashboardChartsTheme();
    }
  }
}

let seoRadarChartInstance = null;
let pfModalRadarChart = null;
let activeDiagnosisId = getDiagnosisData()[0]?.id || null;

function getDiagnosisById(id) {
  const list = getDiagnosisData();
  return list.find((item) => item.id === id) || list[0] || null;
}

function radarValuesFromSite(site) {
  const s = site.scores;
  return [s.seo, s.performance, s.schema, s.accessibility, s.geo];
}

function radarLabelsFromSite(_site, compact = false) {
  return compact ? [...RADAR_LABEL_BASE_COMPACT] : [...RADAR_LABEL_BASE];
}

function applySeoChartTheme(chart) {
  applyChartThemeToInstance(chart);
}

function getRadarPointPixel(chart, index) {
  try {
    const meta = chart.getDatasetMeta(0);
    const el = meta?.data?.[index];
    if (!el) return null;
    const props = typeof el.getProps === 'function' ? el.getProps(['x', 'y'], true) : el;
    if (typeof props?.x !== 'number' || typeof props?.y !== 'number') return null;
    return { x: props.x, y: props.y };
  } catch {
    return null;
  }
}

function clearRadarBadgeHighlight() {
  document.querySelectorAll('.rd-bottom-score-badge.is-pulsing').forEach((el) => {
    el.classList.remove('is-pulsing');
  });
  if (!seoRadarChartInstance) return;
  seoRadarChartInstance.setActiveElements([]);
  seoRadarChartInstance.tooltip?.setActiveElements([], { x: 0, y: 0 });
  seoRadarChartInstance.update('none');
}

function highlightRadarNodeFromBadge(index) {
  const chart = seoRadarChartInstance;
  if (!chart) return;
  const active = [{ datasetIndex: 0, index }];
  chart.setActiveElements(active);
  const point = getRadarPointPixel(chart, index);
  if (point && chart.tooltip) {
    chart.tooltip.setActiveElements(active, point);
  }
  chart.update('none');
}

function bindRadarLegendHover() {
  const badges = document.querySelectorAll('.rd-bottom-score-badge');
  badges.forEach((btn) => {
    const index = Number(btn.dataset.radarIndex);
    if (Number.isNaN(index)) return;

    btn.addEventListener('mouseenter', () => {
      clearRadarBadgeHighlight();
      btn.classList.add('is-pulsing');
      highlightRadarNodeFromBadge(index);
    });

    btn.addEventListener('mouseleave', () => {
      btn.classList.remove('is-pulsing');
      clearRadarBadgeHighlight();
    });

    btn.addEventListener('focus', () => {
      clearRadarBadgeHighlight();
      btn.classList.add('is-pulsing');
      highlightRadarNodeFromBadge(index);
    });

    btn.addEventListener('blur', () => {
      btn.classList.remove('is-pulsing');
      clearRadarBadgeHighlight();
    });
  });
}

function renderRadarLegend(site) {
  const legend = document.getElementById('seo-radar-legend');
  if (!legend || !site) return;
  const pairs = [
    ['SEO 점수', site.scores.seo],
    ['웹 성능', site.scores.performance],
    ['스키마', site.scores.schema],
    ['웹 접근성', site.scores.accessibility],
    ['GEO AI', site.scores.geo],
  ];
  legend.innerHTML = pairs
    .map(
      ([label, value], index) => `
      <li>
        <button
          type="button"
          class="rd-bottom-score-badge"
          data-radar-index="${index}"
          aria-label="${label} ${value}점"
        >
          <span>${label}</span>
          <strong>${value}</strong>
        </button>
      </li>`
    )
    .join('');
  bindRadarLegendHover();
}

function overallStatusBadge(score) {
  if (score >= 99) return { text: '💯 최우수', tone: 'excellent' };
  if (score >= 97) return { text: '⚡ 최적화 완료', tone: 'optimized' };
  return { text: '🚀 고득점', tone: 'high' };
}

function formatOverallScore(score) {
  const n = Number(score);
  if (Number.isNaN(n)) return '0.0';
  return n.toFixed(1);
}

function renderOverallScoreHero(site) {
  const hero = document.getElementById('seo-overall-hero');
  if (!hero || !site) return;

  const scoreText = formatOverallScore(site.overall);
  const badge = overallStatusBadge(site.overall);

  hero.classList.remove('is-updating');
  // Force reflow so tab-switch animation restarts
  void hero.offsetWidth;
  hero.classList.add('is-updating');

  hero.innerHTML = `
    <div class="overall-score-kicker">
      <p class="overall-score-label">종합 점수</p>
      <span class="overall-status-badge overall-status-badge--${badge.tone}">${badge.text}</span>
    </div>
    <div class="overall-score-display">
      <span class="score-num rd-main-score-value">${scoreText}</span>
      <sub class="score-max">/ 100</sub>
    </div>
    <p class="overall-score-site">${site.name} · 종합 점수</p>
  `;

  window.setTimeout(() => hero.classList.remove('is-updating'), 600);
}

function renderDiagnosisDetailList(site) {
  const list = document.getElementById('seo-detail-list');
  if (!list || !site) return;

  renderOverallScoreHero(site);

  const perfBar = site.scores.performance;
  const schemaBar = site.scores.schema;
  const geoBar = site.scores.geo;

  list.innerHTML = `
    <li class="highscore-detail-item score-card-item metric-group">
      <div class="highscore-detail-top">
        <span class="highscore-detail-label">Core Web Vitals(웹 핵심 지표)</span>
        <span class="highscore-badge highscore-badge--fast">LCP ${site.lcp} · CLS ${site.cls}</span>
      </div>
      <p class="highscore-detail-desc">LCP / CLS 웹 성능 지표</p>
      <div class="highscore-bar" role="progressbar" aria-valuenow="${perfBar}" aria-valuemin="0" aria-valuemax="100">
        <span style="--score: ${perfBar}%"></span>
      </div>
    </li>
    <li class="highscore-detail-item score-card-item metric-group">
      <div class="highscore-detail-top">
        <span class="highscore-detail-label">Schema.org JSON-LD(구조화 데이터)</span>
        <span class="highscore-badge highscore-badge--pass">${site.schemaLabel}</span>
      </div>
      <p class="highscore-detail-desc">${site.schemaDesc}</p>
      <div class="highscore-bar" role="progressbar" aria-valuenow="${schemaBar}" aria-valuemin="0" aria-valuemax="100">
        <span style="--score: ${schemaBar}%"></span>
      </div>
    </li>
    <li class="highscore-detail-item score-card-item metric-group">
      <div class="highscore-detail-top">
        <span class="highscore-detail-label">GEO(AI 검색) 대응 지수</span>
        <span class="highscore-badge highscore-badge--geo">${site.geoLabel}</span>
      </div>
      <p class="highscore-detail-desc">${site.geoDesc}</p>
      <div class="highscore-bar" role="progressbar" aria-valuenow="${geoBar}" aria-valuemin="0" aria-valuemax="100">
        <span style="--score: ${geoBar}%"></span>
      </div>
    </li>
  `;
}

function selectDiagnosisSite(id) {
  const site = getDiagnosisById(id);
  if (!site) {
    renderDiagnosisEmptyState();
    return;
  }
  activeDiagnosisId = site.id;

  document.querySelectorAll('.rd-chart-tab').forEach((tab) => {
    const active = tab.dataset.siteId === site.id;
    tab.classList.toggle('active', active);
    tab.setAttribute('aria-selected', active ? 'true' : 'false');
  });

  if (seoRadarChartInstance) {
    const compact = window.matchMedia('(max-width: 900px)').matches;
    seoRadarChartInstance.data.labels = radarLabelsFromSite(site, compact);
    seoRadarChartInstance.data.datasets[0].data = radarValuesFromSite(site);
    seoRadarChartInstance.data.datasets[0].label = site.name;
    seoRadarChartInstance.update();
  }

  renderRadarLegend(site);
  renderDiagnosisDetailList(site);
}

function renderDiagnosisEmptyState() {
  const tabs = document.getElementById('rd-chart-tabs');
  const layout = document.querySelector('#works .highscore-layout');
  if (tabs) tabs.innerHTML = '';
  if (!layout) return;

  if (seoRadarChartInstance) {
    seoRadarChartInstance.destroy();
    seoRadarChartInstance = null;
  }

  layout.innerHTML = renderEmptyStateContainer({
    title: '등록되거나 최근 진단된 실제 프로젝트 내역이 없습니다.',
    subtext: '상단 URL 진단창에서 사이트 진단을 실행하거나 새로운 프로젝트를 등록해보세요.',
    ctaHref: '/#diagnose',
    ctaLabel: '첫 프로젝트 진단 시작하기',
  });
}

function restoreDiagnosisLayoutShell() {
  const layout = document.querySelector('#works .highscore-layout');
  if (!layout || layout.querySelector('#seoRadarChart')) return;
  layout.innerHTML = `
    <div class="highscore-chart-panel rd-chart-container">
      <div class="highscore-chart-wrap rd-chart-wrapper">
        <div class="rd-chart-canvas-float">
          <canvas id="seoRadarChart" aria-label="사이트별 SEO 레이더 차트"></canvas>
        </div>
      </div>
      <ul class="highscore-legend" id="seo-radar-legend" aria-hidden="true"></ul>
    </div>
    <div class="highscore-detail-panel rd-score-right-container">
      <div id="seo-overall-hero" class="overall-score-hero" aria-live="polite"></div>
      <ul class="highscore-detail-list" id="seo-detail-list"></ul>
    </div>`;
}

function initDiagnosisTabs() {
  const tabs = document.getElementById('rd-chart-tabs');
  if (!tabs) return;

  const list = getDiagnosisData();
  if (!list.length) {
    activeDiagnosisId = null;
    renderDiagnosisEmptyState();
    return;
  }

  restoreDiagnosisLayoutShell();
  activeDiagnosisId = list[0].id;

  tabs.innerHTML = list
    .map(
      (site, index) => `
    <button
      type="button"
      class="rd-chart-tab${index === 0 ? ' active' : ''}"
      role="tab"
      data-site-id="${escapeHtml(site.id)}"
      aria-selected="${index === 0 ? 'true' : 'false'}"
    >${escapeHtml(site.name)}</button>`
    )
    .join('');

  tabs.onclick = (e) => {
    const btn = e.target.closest('.rd-chart-tab');
    if (!btn) return;
    selectDiagnosisSite(btn.dataset.siteId);
  };
}

function initSeoRadarChart() {
  const site = getDiagnosisById(activeDiagnosisId);
  if (!site) {
    renderDiagnosisEmptyState();
    return;
  }

  restoreDiagnosisLayoutShell();
  const canvas = document.getElementById('seoRadarChart');
  if (!canvas || typeof Chart === 'undefined') return;

  if (typeof ChartDataLabels !== 'undefined') {
    Chart.register(ChartDataLabels);
  }

  const theme = getSeoChartTheme();
  const blue = '#3b6ef5';
  const purple = '#7c5cfc';

  if (seoRadarChartInstance) {
    seoRadarChartInstance.destroy();
    seoRadarChartInstance = null;
  }

  const isCompact = window.matchMedia('(max-width: 900px)').matches;

  seoRadarChartInstance = new Chart(canvas, {
    type: 'radar',
    data: {
      labels: radarLabelsFromSite(site, isCompact),
      datasets: [
        {
          label: site.name,
          data: radarValuesFromSite(site),
          backgroundColor: (ctx) => {
            const chart = ctx.chart;
            const { ctx: c, chartArea } = chart;
            if (!chartArea) return 'rgba(59, 110, 245, 0.22)';
            const g = c.createRadialGradient(
              (chartArea.left + chartArea.right) / 2,
              (chartArea.top + chartArea.bottom) / 2,
              8,
              (chartArea.left + chartArea.right) / 2,
              (chartArea.top + chartArea.bottom) / 2,
              Math.min(chartArea.right - chartArea.left, chartArea.bottom - chartArea.top) / 2
            );
            g.addColorStop(0, 'rgba(124, 92, 252, 0.45)');
            g.addColorStop(0.55, 'rgba(59, 110, 245, 0.28)');
            g.addColorStop(1, 'rgba(59, 110, 245, 0.06)');
            return g;
          },
          borderColor: blue,
          borderWidth: 3,
          pointBackgroundColor: purple,
          pointBorderColor: '#fff',
          pointBorderWidth: 3,
          pointHoverBackgroundColor: '#fff',
          pointHoverBorderColor: purple,
          pointRadius: 6,
          pointHoverRadius: 10,
          pointHoverBorderWidth: 3,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: true,
      interaction: {
        mode: 'nearest',
        intersect: true,
      },
      layout: {
        padding: isCompact
          ? { top: 36, bottom: 36, left: 36, right: 36 }
          : { top: 52, bottom: 52, left: 58, right: 58 },
      },
      animation: {
        duration: 650,
        easing: 'easeOutQuart',
      },
      plugins: {
        legend: { display: false },
        tooltip: {
          enabled: true,
          backgroundColor: 'rgba(16, 21, 34, 0.9)',
          borderColor: 'rgba(59, 110, 245, 0.5)',
          borderWidth: 1,
          padding: 10,
          displayColors: false,
          filter(tooltipItem) {
            return tooltipItem.datasetIndex === 0;
          },
          callbacks: {
            title(items) {
              return items[0]?.label || '';
            },
            label(context) {
              return ` 점수: ${context.raw}점`;
            },
          },
        },
        datalabels: {
          display: false,
        },
      },
      scales: {
        r: {
          min: 0,
          max: 100,
          ticks: {
            display: false,
            stepSize: 20,
            color: theme.text,
            backdropColor: 'transparent',
            showLabelBackdrop: false,
          },
          pointLabels: {
            color: theme.text,
            padding: 18,
            font: {
              size: isCompact ? 12 : 13,
              weight: '600',
            },
          },
          grid: { color: theme.grid },
          angleLines: { color: theme.angle },
        },
      },
    },
  });

  renderRadarLegend(site);
  renderDiagnosisDetailList(site);
  applySeoChartTheme(seoRadarChartInstance);

  const root = document.documentElement;
  if (!root.dataset.seoChartObserver) {
    const observer = new MutationObserver(() => {
      updateChartTheme(isLightModeActive());
    });
    observer.observe(root, { attributes: true, attributeFilter: ['class'] });
    root.dataset.seoChartObserver = '1';
  }
}

function initAboutSeoFold(section) {
  const fold = section.querySelector('[data-about-seo-fold]');
  const toggle = section.querySelector('[data-about-seo-fold-toggle]');
  if (!fold || !toggle || toggle.dataset.bound === '1') return;
  toggle.dataset.bound = '1';

  toggle.addEventListener('click', () => {
    const collapsed = fold.classList.toggle('is-collapsed');
    toggle.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
    toggle.setAttribute('aria-label', collapsed ? '상세 내용 펼치기' : '상세 내용 접기');
  });
}

function initAboutSeoSection() {
  const section = document.getElementById('about');
  if (!section) return;

  if (typeof lucide !== 'undefined' && typeof lucide.createIcons === 'function') {
    lucide.createIcons({ root: section, attrs: { 'stroke-width': 1.75 } });
  }

  initAboutSeoFold(section);

  if (typeof gsap === 'undefined') return;

  if (typeof ScrollTrigger !== 'undefined') {
    gsap.registerPlugin(ScrollTrigger);
  }

  const eyebrow = section.querySelector('.about-seo-eyebrow');
  const title = section.querySelector('.about-seo-title');
  const lead = section.querySelector('.about-seo-lead');
  const features = section.querySelectorAll('.about-seo-feature');
  const cta = section.querySelector('.about-seo-cta');
  const visual = section.querySelector('.about-seo-visual');
  const cards = section.querySelectorAll('.about-seo-card');
  const steps = section.querySelectorAll('.about-seo-step');
  const curves = section.querySelectorAll('.about-seo-curve path');
  const glow = section.querySelector('.about-seo-core-glow');

  gsap.set([eyebrow, title, lead, cta, visual, ...features, ...cards, ...steps].filter(Boolean), {
    opacity: 0,
    y: 28,
  });
  if (steps.length) gsap.set(steps, { x: -16 });
  if (curves.length) gsap.set(curves, { opacity: 0 });

  const tl = gsap.timeline({
    scrollTrigger: {
      trigger: section,
      start: 'top 72%',
      once: true,
    },
  });

  if (eyebrow) tl.to(eyebrow, { opacity: 1, y: 0, duration: 0.55, ease: 'power2.out' }, 0);
  if (title) tl.to(title, { opacity: 1, y: 0, duration: 0.8, ease: 'power2.out' }, 0.05);
  if (lead) tl.to(lead, { opacity: 1, y: 0, duration: 0.9, ease: 'power2.out' }, 0.12);
  if (features.length) {
    tl.to(features, { opacity: 1, y: 0, duration: 0.55, stagger: 0.15, ease: 'power2.out' }, 0.22);
  }
  if (cta) tl.to(cta, { opacity: 1, y: 0, duration: 0.5, ease: 'power2.out' }, 0.55);
  if (visual) tl.to(visual, { opacity: 1, y: 0, duration: 0.85, ease: 'power2.out' }, 0.18);
  if (cards.length) {
    tl.to(cards, { opacity: 1, y: 0, duration: 0.55, stagger: 0.15, ease: 'power2.out' }, 0.42);
  }
  if (steps.length) {
    tl.to(steps, { opacity: 1, y: 0, x: 0, duration: 0.55, stagger: 0.15, ease: 'power2.out' }, 0.68);
  }
  if (curves.length) {
    tl.to(curves, { opacity: 1, duration: 0.45, stagger: 0.15, ease: 'power2.out' }, 0.78);
  }

  if (glow) {
    gsap.to(glow, {
      opacity: 0.95,
      scale: 1.08,
      duration: 2.8,
      yoyo: true,
      repeat: -1,
      ease: 'sine.inOut',
    });
  }
}

async function refreshDiagnosisShowcase() {
  await syncRealDiagnosesFromApi();
  const list = getDiagnosisData();
  activeDiagnosisId = list[0]?.id || null;
  initDiagnosisTabs();
  if (list.length) initSeoRadarChart();
}

function initIndexPage() {
  const form = $('#audit-form');
  if (!form) return;

  checkApiHealth();
  initLandingNav();
  initContactForm();
  initAboutSeoSection();
  refreshDiagnosisShowcase();

  // Cross-page links like /portfolio → /#contact: re-scroll after layout/animations settle.
  if (location.hash) {
    window.setTimeout(() => {
      scrollToHashTarget({ behavior: 'auto', delay: 0 });
    }, 280);
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    hideError('#error-message');

    const urlInput = $('#target-url');
    const cmsSelect = $('#cms-type');
    const btn = $('#btn-analyze');
    const progressContainer = $('#progress-container');

    const url = urlInput?.value?.trim();
    const cmsType = cmsSelect?.value || 'UNKNOWN';

    if (!url) return;

    btn.disabled = true;
    progressContainer?.classList.remove('hidden');
    updateProgress(0, '진단 요청 전송 중...');

    try {
      const { auditId } = await submitAudit(url, cmsType);
      updateProgress(5, '진단 엔진 시작...');
      await startAuditStream(auditId);
      await persistCompletedAudit(auditId);
      updateProgress(100, '진단 완료! 결과 페이지로 이동합니다...');

      setTimeout(() => {
        window.location.href = `/dashboard.html?auditId=${encodeURIComponent(auditId)}`;
      }, 600);
    } catch (err) {
      showError('#error-message', err.message || '알 수 없는 오류가 발생했습니다.');
      progressContainer?.classList.add('hidden');
      btn.disabled = false;
    }
  });
}

function severityClass(severity) {
  const map = { FAIL: 'fail', WARNING: 'warning', PASS: 'pass' };
  return map[severity] || 'warning';
}

function severityBadge(severity) {
  const labels = { FAIL: 'FAIL', WARNING: 'WARN', PASS: 'PASS' };
  return labels[severity] || severity;
}

function getScoreGrade(score) {
  const n = Number(score) || 0;
  if (n >= 80) return { label: '양호', class: 'grade-good', color: '#10b981' };
  if (n >= 50) return { label: '개선 필요', class: 'grade-warn', color: '#f59e0b' };
  return { label: '즉시 조치', class: 'grade-poor', color: '#ef4444' };
}

function scoreLevelClass(score) {
  const n = Number(score) || 0;
  if (n >= 80) return 'score-good';
  if (n >= 50) return 'score-warn';
  return 'score-poor';
}

function updateScoreRing(score) {
  const ring = document.querySelector('.score-ring-progress');
  const grade = getScoreGrade(score);
  const circumference = 2 * Math.PI * 54;

  if (ring) {
    ring.style.strokeDasharray = `${circumference}`;
    ring.style.strokeDashoffset = `${circumference - (Math.min(100, Math.max(0, score)) / 100) * circumference}`;
    ring.style.stroke = grade.color;
  }

  const statusEl = $('#score-status-text');
  const gradeBadge = $('#score-grade-badge');
  const gradeText = $('#score-grade-text');

  if (statusEl) {
    statusEl.textContent = grade.label;
    statusEl.className = `score-status-text ${grade.class}`;
  }
  if (gradeBadge) {
    gradeBadge.classList.remove('hidden', 'grade-good', 'grade-warn', 'grade-poor');
    gradeBadge.classList.add(grade.class);
  }
  if (gradeText) gradeText.textContent = grade.label;

  const ringCard = document.querySelector('.score-ring-card');
  if (ringCard) {
    ringCard.classList.remove('grade-good', 'grade-warn', 'grade-poor');
    ringCard.classList.add(grade.class);
  }
}

function renderCategoryBadges(scores) {
  const container = $('#category-badges');
  if (!container) return;

  const categories = [
    { key: 'security', label: '보안', icon: '🔒' },
    { key: 'meta', label: 'Meta/기술', icon: '🏷️' },
    { key: 'schema', label: '스키마', icon: '📋' },
    { key: 'performance', label: '성능/CWV', icon: '⚡' },
    { key: 'aiVisibility', label: 'AI 가시성', icon: '🤖' },
  ];

  container.innerHTML = categories
    .map(({ key, label, icon }) => {
      const val = scores[key] ?? 0;
      const level = scoreLevelClass(val);
      return `
    <div class="category-score-card ${level}">
      <div class="category-score-head">
        <span class="category-icon" aria-hidden="true">${icon}</span>
        <span class="category-score-val">${val}</span>
      </div>
      <div class="category-progress" role="progressbar" aria-valuenow="${val}" aria-valuemin="0" aria-valuemax="100">
        <div class="category-progress-fill" style="width:${val}%"></div>
      </div>
      <div class="category-score-label">${label}</div>
    </div>`;
    })
    .join('');
}

function renderIssueList(issues) {
  const container = $('#issue-list');
  const stats = $('#issue-summary-stats');
  if (!container) return;

  const actionable = issues.filter((i) => i.severity !== 'PASS');

  if (stats) {
    const failCount = actionable.filter((i) => i.severity === 'FAIL').length;
    const warnCount = actionable.filter((i) => i.severity === 'WARNING').length;
    stats.textContent = `총 ${actionable.length}건의 조치 필요 항목 (FAIL ${failCount} · WARN ${warnCount})`;
  }

  if (actionable.length === 0) {
    container.innerHTML =
      '<div class="placeholder-panel"><p>조치가 필요한 이슈가 없습니다. SEO 상태가 양호합니다!</p></div>';
    return;
  }

  container.innerHTML = actionable
    .map((issue) => {
      const sev = severityClass(issue.severity);
      return `
      <article class="issue-card severity-${sev}">
        <div class="issue-header">
          <span class="badge badge-${sev}">${severityBadge(issue.severity)}</span>
          <h3 class="issue-title">${escapeHtml(issue.title)}</h3>
          <span class="est-time">${issue.estMinutes ? `예상 ${issue.estMinutes}분` : ''}</span>
        </div>
        <p class="issue-desc">${escapeHtml(issue.description || '')}</p>
        ${
          issue.impactReason
            ? `<p class="issue-impact"><strong>검색엔진 영향:</strong> ${escapeHtml(issue.impactReason)}</p>`
            : ''
        }
        ${
          issue.aiExplanation
            ? `<div class="ai-explanation"><strong>AI 분석:</strong> ${escapeHtml(issue.aiExplanation)}</div>`
            : ''
        }
        ${
          issue.suggestedFix
            ? `<div class="issue-fix"><strong>권장 조치:</strong> ${escapeHtml(issue.suggestedFix)}</div>`
            : ''
        }
        <p class="issue-desc" style="margin-top:0.5rem;font-size:0.8rem;">${escapeHtml(issue.category)} · ${escapeHtml(issue.code)}</p>
      </article>`;
    })
    .join('');
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function activateDashboardTab(targetId) {
  if (!targetId) return;
  const tabBtns = document.querySelectorAll('.tab-btn');
  tabBtns.forEach((b) => b.classList.toggle('active', b.dataset.tab === targetId));
  document.querySelectorAll('.tab-panel').forEach((panel) => {
    panel.classList.toggle('active', panel.id === targetId);
  });
}

function initTabs() {
  const tabBtns = document.querySelectorAll('.tab-btn');
  tabBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      activateDashboardTab(btn.dataset.tab);
    });
  });

  const initialTab = getQueryParam('tab');
  if (initialTab && document.getElementById(initialTab)) {
    activateDashboardTab(initialTab);
  }
}

let isSeoRescanning = false;

function withTimeout(promise, ms, message) {
  let timer = null;
  const timeoutPromise = new Promise((_, reject) => {
    timer = window.setTimeout(() => {
      reject(new Error(message || `요청 시간이 초과되었습니다. (${Math.round(ms / 1000)}초)`));
    }, ms);
  });
  return Promise.race([promise, timeoutPromise]).finally(() => {
    if (timer) window.clearTimeout(timer);
  });
}

function waitForAuditStream(auditId, { onProgress, idleTimeoutMs = 30000, overallTimeoutMs = 180000 } = {}) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let idleTimer = null;
    let overallTimer = null;

    const cleanup = () => {
      if (idleTimer) window.clearTimeout(idleTimer);
      if (overallTimer) window.clearTimeout(overallTimer);
      closeEventSource();
    };

    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      cleanup();
      fn(value);
    };

    const bumpIdle = () => {
      if (idleTimer) window.clearTimeout(idleTimer);
      idleTimer = window.setTimeout(() => {
        finish(
          reject,
          new Error('재검사 응답이 30초 이상 없습니다. 네트워크 상태를 확인한 뒤 다시 시도해주세요.')
        );
      }, idleTimeoutMs);
    };

    overallTimer = window.setTimeout(() => {
      finish(reject, new Error('재검사 전체 대기 시간이 초과되었습니다. 잠시 후 다시 시도해주세요.'));
    }, overallTimeoutMs);

    bumpIdle();
    closeEventSource();
    const streamUrl = `${API_BASE}/audits/${auditId}/stream`;
    activeEventSource = new EventSource(streamUrl);

    activeEventSource.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data);
        bumpIdle();
        if (typeof onProgress === 'function') {
          onProgress(data.progress ?? 0, data.currentStep || '재검사 중...');
        }
        if (data.status === 'COMPLETED') {
          finish(resolve, data);
        } else if (data.status === 'FAILED') {
          finish(reject, new Error(data.currentStep || '재검사에 실패했습니다.'));
        }
      } catch (err) {
        finish(reject, err);
      }
    };

    activeEventSource.onerror = () => {
      // Transient SSE drops: poll audit status once before failing.
      fetch(`${API_BASE}/audits/${auditId}`)
        .then((res) => res.json())
        .then((audit) => {
          bumpIdle();
          if (audit.status === 'COMPLETED') {
            if (typeof onProgress === 'function') onProgress(100, '재검사 완료!');
            finish(resolve, { progress: 100, status: 'COMPLETED', auditId });
          } else if (audit.status === 'FAILED') {
            finish(reject, new Error('재검사에 실패했습니다.'));
          }
          // still PROCESSING: keep waiting for next SSE/poll cycle
        })
        .catch(() => {
          finish(reject, new Error('재검사 SSE 연결 오류가 발생했습니다.'));
        });
    };
  });
}

async function runSeoRescan({ url, cmsType = 'UNKNOWN', onProgress } = {}) {
  if (!url) throw new Error('재검사 URL이 없습니다.');
  if (isSeoRescanning) throw new Error('이미 재검사가 진행 중입니다.');

  const notify = (progress, step) => {
    if (typeof onProgress === 'function') onProgress(progress, step);
  };

  isSeoRescanning = true;
  try {
    notify(3, '재검사 요청 중...');
    const created = await withTimeout(
      submitAudit(url, cmsType, { rediagnose: true }),
      30000,
      '재검사 요청이 30초 이상 응답하지 않습니다.'
    );
    const auditId = created.auditId;
    notify(8, '진단 엔진 시작...');

    await waitForAuditStream(auditId, {
      onProgress: notify,
      idleTimeoutMs: 30000,
      overallTimeoutMs: 180000,
    });

    notify(96, '결과 저장 중...');
    await withTimeout(
      persistCompletedAudit(auditId),
      30000,
      '재검사 결과 저장이 시간 초과되었습니다.'
    );

    notify(100, '대시보드 갱신 중...');
    const audit = await withTimeout(
      fetchAuditResult(auditId),
      30000,
      '대시보드 갱신 중 응답이 지연되고 있습니다.'
    );

    // Keep URL shareable / reload-safe
    try {
      const nextUrl = new URL(window.location.href);
      nextUrl.searchParams.set('auditId', auditId);
      nextUrl.searchParams.set('tab', 'tab-patch');
      nextUrl.searchParams.set('workmode', 'remote');
      window.history.replaceState({}, '', nextUrl.toString());
    } catch {
      /* ignore */
    }

    // Atomic dashboard refresh with latest scores / WARN list / report inputs.
    renderDashboard(audit);
    activateDashboardTab('tab-patch');
    if (window.ReduePatch?.setWorkMode) {
      window.ReduePatch.setWorkMode('remote');
    }

    notify(100, '재검사 완료');
    const warnCount = (audit.issues || []).filter((i) => i.severity === 'WARNING').length;
    const failCount = (audit.issues || []).filter((i) => i.severity === 'FAIL').length;
    showToast(
      `재검사 완료 · 종합 ${audit.overallScore ?? '—'}점 · FAIL ${failCount} · WARN ${warnCount}`
    );

    return audit;
  } finally {
    isSeoRescanning = false;
  }
}

const CMS_TAB_META = {
  cafe24: { label: 'Cafe24', file: 'layout/basic/layout.html', admin: '쇼핑몰관리 → 디자인 → HTML/CSS 편집' },
  gnuboard: { label: 'Gnuboard', file: 'theme/{테마}/head.php', admin: 'FTP 또는 테마 head.php 직접 수정' },
  nextjs: { label: 'Next.js', file: 'app/layout.tsx', admin: '프로젝트 layout.tsx 수정 후 배포' },
  wordpress: { label: 'WordPress', file: 'functions.php / SEO 플러그인', admin: '외모 → 테마 파일 또는 Yoast/RankMath' },
  react: { label: 'React', file: 'public/index.html', admin: 'public/index.html 또는 react-helmet' },
  laravel: { label: 'Laravel', file: 'layouts/app.blade.php', admin: 'Blade 레이아웃 파일 수정' },
};

function getCmsHowTo(cmsKey, hasCode) {
  const meta = CMS_TAB_META[cmsKey] || CMS_TAB_META.nextjs;
  if (hasCode) {
    return `${meta.admin} — ${meta.file}의 <head> 영역에 아래 코드를 붙여넣으세요.`;
  }
  return `${meta.admin}에서 위 단계에 따라 설정을 변경하세요.`;
}

function normalizeCmsKey(cmsType) {
  const map = {
    Cafe24: 'cafe24',
    Gnuboard: 'gnuboard',
    'Next.js': 'nextjs',
    WordPress: 'wordpress',
    React: 'react',
    Laravel: 'laravel',
  };
  return map[cmsType] || 'nextjs';
}

function difficultyLabel(level) {
  const map = { easy: '쉬움', medium: '보통', hard: '어려움' };
  return map[level] || '보통';
}

function calculateClientEstimate(issues, hourlyRate = 50000) {
  const actionable = (issues || []).filter((i) => i.severity !== 'PASS');
  const totalMinutes = actionable.reduce((sum, i) => sum + (i.estMinutes || 15), 0);
  const estimatedHours = Math.round((totalMinutes / 60) * 10) / 10;
  const totalEstimateKRW = Math.round(estimatedHours * hourlyRate);
  return { estimatedHours, totalEstimateKRW, issueCount: actionable.length, failCount: actionable.filter((i) => i.severity === 'FAIL').length };
}

let currentAuditData = null;
let preferredCmsType = 'Cafe24';

function updateProposalPreview(audit) {
  if (!audit) return;
  const hourlyRate = Number($('#hourly-rate')?.value) || 50000;
  const est = calculateClientEstimate(audit.issues, hourlyRate);

  const scoreEl = $('#preview-score');
  const issuesEl = $('#preview-issues');
  const hoursEl = $('#preview-hours');
  const costEl = $('#preview-cost');

  if (scoreEl) scoreEl.textContent = audit.overallScore ?? '—';
  if (issuesEl) issuesEl.textContent = `${est.issueCount}건`;
  if (hoursEl) hoursEl.textContent = `${est.estimatedHours}h`;
  if (costEl) costEl.textContent = `₩${est.totalEstimateKRW.toLocaleString('ko-KR')}`;
}

function renderSolutionSteps(steps) {
  if (!steps?.length) return '';
  return `
    <ol class="solution-steps">
      ${steps
        .map(
          (step) => `
        <li class="solution-step">
          <strong>${escapeHtml(step.title)}</strong>
          <p>${escapeHtml(step.detail)}</p>
        </li>`
        )
        .join('')}
    </ol>`;
}

function renderVerifyList(items) {
  if (!items?.length) return '';
  return `
    <ul class="verify-list">
      ${items.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}
    </ul>`;
}

function renderCmsCodeList(issues) {
  const container = $('#cms-code-list');
  if (!container) return;

  const actionable = (issues || []).filter((i) => i.severity !== 'PASS');

  if (actionable.length === 0) {
    container.innerHTML =
      '<div class="placeholder-panel"><p>조치가 필요한 이슈가 없습니다. SEO 상태가 양호합니다!</p></div>';
    return;
  }

  const prefKey = normalizeCmsKey(preferredCmsType);

  container.innerHTML = actionable
    .map((issue, idx) => {
      const sev = severityClass(issue.severity);
      const guide = issue.solutionGuide || {};
      const cms = guide.cms || {};
      const cmsKeys = issue.cmsCode ? Object.keys(issue.cmsCode) : [];
      const activeCms = cmsKeys.includes(prefKey) ? prefKey : cmsKeys[0] || prefKey;
      const codeId = `cms-code-${idx}`;
      const tabMeta = CMS_TAB_META[activeCms] || CMS_TAB_META.nextjs;
      const codeContent = issue.cmsCode?.[activeCms] || '';
      const hasCode = Boolean(codeContent && !codeContent.includes('수정 --'));

      return `
      <article class="solution-card severity-${sev}" data-issue-idx="${idx}">
        <header class="solution-card-header">
          <div class="solution-card-title-row">
            <span class="badge badge-${sev}">${severityBadge(issue.severity)}</span>
            <span class="solution-category">${escapeHtml(issue.category)}</span>
            <span class="solution-difficulty">${difficultyLabel(guide.difficulty)}</span>
            ${issue.estMinutes ? `<span class="est-time">약 ${issue.estMinutes}분</span>` : ''}
          </div>
          <h3 class="solution-title">${escapeHtml(issue.title)}</h3>
          <p class="solution-summary">${escapeHtml(guide.summary || issue.description || '')}</p>
        </header>

        <div class="solution-grid">
          <div class="solution-block">
            <h4>왜 중요한가요?</h4>
            <p>${escapeHtml(guide.impact || issue.impactReason || '검색·AI 노출에 영향을 줄 수 있습니다.')}</p>
          </div>
          ${
            issue.aiExplanation
              ? `<div class="solution-block ai-block">
            <h4>AI 분석</h4>
            <p>${escapeHtml(issue.aiExplanation)}</p>
          </div>`
              : ''
          }
        </div>

        <div class="solution-block steps-block">
          <h4>단계별 해결 방법</h4>
          ${renderSolutionSteps(guide.steps)}
          ${
            !guide.steps?.length && issue.suggestedFix
              ? `<p class="fallback-fix">${escapeHtml(issue.suggestedFix)}</p>`
              : ''
          }
        </div>

        <div class="solution-block verify-block">
          <h4>적용 후 확인</h4>
          ${renderVerifyList(guide.verify)}
        </div>

        ${
          hasCode
            ? `
        <div class="solution-block code-block">
          <h4>CMS 코드 — ${escapeHtml(tabMeta.label)}</h4>
          <p class="cms-howto">${escapeHtml(getCmsHowTo(activeCms, true))}</p>
          ${
            cmsKeys.length > 1
              ? `<div class="cms-tabs" data-issue-idx="${idx}">
              ${cmsKeys
                .map(
                  (k) =>
                    `<button type="button" class="cms-tab-btn ${k === activeCms ? 'active' : ''}" data-cms="${k}">${(CMS_TAB_META[k]?.label || k).toUpperCase()}</button>`
                )
                .join('')}
            </div>`
              : ''
          }
          <div class="code-box">
            <div class="code-box-header">
              <span class="cms-file-label" id="cms-file-${idx}">${escapeHtml(CMS_TAB_META[activeCms]?.file || tabMeta.file)}</span>
              <button type="button" class="btn-copy" data-copy-target="${codeId}">코드 복사</button>
            </div>
            <pre><code id="${codeId}">${escapeHtml(codeContent)}</code></pre>
          </div>
        </div>`
            : `<div class="solution-block no-code-block">
          <h4>코드 삽입</h4>
          <p class="cms-howto">${escapeHtml(guide.cms?.note || getCmsHowTo(prefKey, false))}</p>
        </div>`
        }
      </article>`;
    })
    .join('');

  container.querySelectorAll('.cms-tabs').forEach((tabBar) => {
    const idx = tabBar.dataset.issueIdx;
    const issue = actionable[Number(idx)];
    if (!issue?.cmsCode) return;

    tabBar.querySelectorAll('.cms-tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        tabBar.querySelectorAll('.cms-tab-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        const cmsKey = btn.dataset.cms;
        const codeEl = document.getElementById(`cms-code-${idx}`);
        const fileEl = document.getElementById(`cms-file-${idx}`);
        if (codeEl && issue.cmsCode[cmsKey]) {
          codeEl.textContent = issue.cmsCode[cmsKey];
        }
        if (fileEl && CMS_TAB_META[cmsKey]) {
          fileEl.textContent = CMS_TAB_META[cmsKey].file;
        }
      });
    });
  });

  container.querySelectorAll('[data-copy-target]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const el = document.getElementById(btn.dataset.copyTarget);
      if (el) {
        navigator.clipboard.writeText(el.textContent || '').then(() => showToast('코드가 클립보드에 복사되었습니다.'));
      }
    });
  });
}

let currentAuditId = null;
let reportHandlersBound = false;

function getReportClientPayload(overrides = {}) {
  return {
    auditId: currentAuditId,
    clientName: $('#client-name')?.value || '고객사',
    agencyName: $('#agency-name')?.value || 'REDUE AI Studio',
    hourlyRateKRW: Number($('#hourly-rate')?.value) || 50000,
    cmsType: $('#report-cms-type')?.value || 'UNKNOWN',
    ...overrides,
  };
}

function decodeHeaderValue(raw) {
  if (!raw) return null;
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function getDefaultSiteNameFromAudit() {
  const fromForm = ($('#client-name')?.value || '').trim();
  if (fromForm) return fromForm;
  const url = currentAuditData?.targetUrl;
  if (!url) return '고객사';
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

function getAutoQuoteKRW() {
  if (!currentAuditData) return 0;
  const hourlyRate = Number($('#hourly-rate')?.value) || 50000;
  return calculateClientEstimate(currentAuditData.issues, hourlyRate).totalEstimateKRW;
}

function openProposalEditModal() {
  const modal = $('#proposalEditModal');
  if (!modal) return;
  if (!currentAuditId) {
    showToast('진단 결과가 없습니다. 먼저 URL 진단을 완료해주세요.');
    return;
  }

  const autoQuote = getAutoQuoteKRW();
  const clientInput = $('#edit-client-name');
  const quoteInput = $('#edit-final-quote');
  const hint = $('#edit-auto-quote-hint');

  if (clientInput && !clientInput.value) {
    clientInput.value = getDefaultSiteNameFromAudit();
  } else if (clientInput) {
    clientInput.value = ($('#client-name')?.value || clientInput.value || getDefaultSiteNameFromAudit()).trim();
  }
  if (quoteInput && !quoteInput.value && autoQuote) {
    quoteInput.placeholder = String(autoQuote);
  }
  if (hint) {
    hint.textContent = autoQuote
      ? `자동 계산: ₩${autoQuote.toLocaleString('ko-KR')} (비우면 할인율 또는 자동 금액 적용)`
      : '자동 계산: —';
  }

  modal.hidden = false;
  document.body.classList.add('proposal-edit-open');
  clientInput?.focus();
}

function closeProposalEditModal() {
  const modal = $('#proposalEditModal');
  if (!modal) return;
  modal.hidden = true;
  document.body.classList.remove('proposal-edit-open');
}

function collectProposalEditOverrides() {
  const clientName = ($('#edit-client-name')?.value || '').trim() || getDefaultSiteNameFromAudit();
  const contactName = ($('#edit-contact-name')?.value || '').trim();
  const discountRaw = ($('#edit-discount-rate')?.value || '').trim();
  const quoteRaw = ($('#edit-final-quote')?.value || '').trim();
  const focusKeywords = ($('#edit-focus-keywords')?.value || '').trim();
  const customMessage = ($('#edit-custom-message')?.value || '').trim();

  const overrides = {
    clientName,
    contactName,
    focusKeywords,
    customMessage,
    hybridMode: true,
    skipLlm: true,
  };

  if (discountRaw !== '' && Number.isFinite(Number(discountRaw))) {
    overrides.discountRatePct = Number(discountRaw);
  }
  if (quoteRaw !== '' && Number.isFinite(Number(quoteRaw))) {
    overrides.finalQuoteKRW = Number(quoteRaw);
  } else if (!overrides.discountRatePct) {
    // 견적 미입력 + 할인 없음 → 자동 계산 금액 명시 전달
    const auto = getAutoQuoteKRW();
    if (auto > 0) overrides.finalQuoteKRW = auto;
  }

  // Sync main form client name for consistency
  const mainClient = $('#client-name');
  if (mainClient) mainClient.value = clientName;

  return overrides;
}

function setRoiButtonLoading(btn, loading) {
  if (!btn) return;
  const label = btn.querySelector('.btn-roi-label');
  const loadingEl = btn.querySelector('.btn-roi-loading');
  btn.disabled = loading;
  if (loading) {
    label?.classList.add('hidden');
    loadingEl?.classList.remove('hidden');
  } else {
    label?.classList.remove('hidden');
    loadingEl?.classList.add('hidden');
  }
}

function parseProposalFilename(contentDisposition, format) {
  if (!contentDisposition) return format === 'pdf' ? 'ROI_Proposal.pdf' : 'Sales_ROI.pptx';
  const utfMatch = contentDisposition.match(/filename\*=UTF-8''([^;]+)/i);
  if (utfMatch?.[1]) {
    try {
      return decodeURIComponent(utfMatch[1].trim());
    } catch {
      /* fall through */
    }
  }
  const plainMatch = contentDisposition.match(/filename="?([^";]+)"?/i);
  if (plainMatch?.[1]) return plainMatch[1].trim();
  return format === 'pdf' ? 'ROI_Proposal.pdf' : 'Sales_ROI.pptx';
}

function readProposalMetaFromHeaders(headers) {
  const hours = headers.get('X-Estimated-Hours');
  const estimate = headers.get('X-Total-Estimate-KRW');
  const projected = headers.get('X-Projected-Score');
  const current = headers.get('X-Current-Score');
  const roi = headers.get('X-Roi-Multiple');
  return {
    estimatedHours: hours ? Number(hours) : null,
    totalEstimateKRW: estimate ? Number(estimate) : null,
    projectedScore: projected || null,
    currentScore: current || null,
    roiMultiple: roi || null,
    aiGenerated: headers.get('X-Ai-Generated') === '1',
    hybridMode: headers.get('X-Hybrid-Mode') === '1',
    provider: headers.get('X-Provider') || null,
    model: headers.get('X-Model') || null,
    fileUrl: decodeHeaderValue(headers.get('X-File-Url')),
  };
}

function triggerBlobDownload(blob, filename) {
  const downloadUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = downloadUrl;
  anchor.download = filename;
  anchor.rel = 'noopener';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(downloadUrl), 2_000);
  // Separate object URL for the on-page re-download card
  return URL.createObjectURL(blob);
}

function renderRoiDownloadResult(data, format) {
  const resultEl = $('#roi-report-result');
  if (!resultEl) return;

  const isPdf = format === 'pdf';
  const url = isPdf ? (data.pdfUrl || data.roiPdfUrl) : (data.pptxUrl || data.roiPptxUrl);
  const typeLabel = isPdf ? 'PDF' : 'PPTX';
  const desc = isPdf ? 'Claude ROI 비즈니스 제안서' : 'Claude 영업용 제안서';
  const cardClass = isPdf ? 'pdf' : 'pptx';
  const aiBadge = data.aiGenerated ? ' · Claude AI' : data.hybridMode ? ' · 하이브리드 편집' : '';
  const downloadAttr = data.filename ? ` download="${escapeHtml(data.filename)}"` : '';

  const existing = resultEl.querySelector('.report-download-grid') || null;
  const cardHtml = `
    <a class="report-dl-card ${cardClass}" href="${url}"${downloadAttr} target="_blank" rel="noopener">
      <span class="report-dl-type">${typeLabel}</span>
      <span class="report-dl-desc">${desc}</span>
      <span class="report-dl-action">다운로드 →</span>
    </a>`;

  if (existing) {
    const prev = existing.querySelector(`.report-dl-card.${cardClass}`);
    if (prev) prev.outerHTML = cardHtml.trim();
    else existing.insertAdjacentHTML('beforeend', cardHtml);
  } else {
    resultEl.innerHTML = `
      <div class="report-success">
        <div class="report-success-icon">✓</div>
        <strong>ROI 제안서 생성 완료${aiBadge}</strong>
        <p class="report-success-meta">예상 ${data.estimatedHours ?? '—'}시간 · 목표 ${data.projectedScore ?? '—'}점+ · ROI ${data.roiMultiple ?? '—'}×</p>
        <div class="report-download-grid">${cardHtml}</div>
      </div>`;
  }

  const meta = resultEl.querySelector('.report-success-meta');
  if (meta) {
    const modelHint = data.model ? ` · ${data.model}` : '';
    const cost =
      data.totalEstimateKRW != null && !Number.isNaN(Number(data.totalEstimateKRW))
        ? ` · ₩${Number(data.totalEstimateKRW).toLocaleString('ko-KR')}`
        : '';
    meta.textContent = `예상 ${data.estimatedHours ?? '—'}시간 · 목표 ${data.projectedScore ?? '—'}점+ · ROI ${data.roiMultiple ?? '—'}×${cost}${modelHint}`;
  }

  resultEl.classList.remove('hidden');
}

async function generateRoiDocument(format, options = {}) {
  if (!currentAuditId) {
    showToast('진단 결과가 없습니다. 먼저 URL 진단을 완료해주세요.');
    return;
  }

  const { overrides = null, loadingButtons = null } = options;
  const buttons = loadingButtons
    ? loadingButtons.filter(Boolean)
    : format === 'pdf'
      ? [$('#btn-roi-pdf')].filter(Boolean)
      : [$('#btn-roi-pptx')].filter(Boolean);

  buttons.forEach((btn) => setRoiButtonLoading(btn, true));

  try {
    const endpoint = format === 'pdf' ? '/api/proposal/pdf' : '/api/proposal/pptx';
    const payload = getReportClientPayload(overrides || {});
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept:
          format === 'pdf'
            ? 'application/pdf'
            : 'application/vnd.openxmlformats-officedocument.presentationml.presentation, application/json',
      },
      body: JSON.stringify(payload),
    });

    const contentType = res.headers.get('content-type') || '';

    if (!res.ok || (contentType && contentType.includes('text/html'))) {
      const text = await res.text();
      let message = 'API 엔드포인트를 찾을 수 없거나 서버 에러가 발생했습니다.';
      try {
        const parsed = JSON.parse(text);
        message = parsed.details || parsed.error || parsed.message || message;
      } catch {
        if (text && !text.trimStart().startsWith('<')) message = text.slice(0, 200);
      }
      throw new Error(message);
    }

    if (contentType.includes('application/json')) {
      const data = await res.json();
      throw new Error(data.details || data.error || data.message || 'ROI 제안서 생성 실패');
    }

    const expectedMime =
      format === 'pdf'
        ? 'application/pdf'
        : 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
    if (contentType && !contentType.includes(expectedMime) && !contentType.includes('application/octet-stream')) {
      const text = await res.text();
      throw new Error(
        text?.trimStart().startsWith('<')
          ? 'API 엔드포인트를 찾을 수 없거나 서버 에러가 발생했습니다.'
          : `예상치 못한 응답 형식입니다 (${contentType}).`
      );
    }

    const blob = await res.blob();
    const filename = parseProposalFilename(res.headers.get('content-disposition'), format);
    const objectUrl = triggerBlobDownload(blob, filename);
    const meta = readProposalMetaFromHeaders(res.headers);

    const data = {
      ...meta,
      filename,
      pdfUrl: format === 'pdf' ? objectUrl : meta.fileUrl,
      pptxUrl: format === 'pptx' ? objectUrl : meta.fileUrl,
      roiPdfUrl: format === 'pdf' ? objectUrl : meta.fileUrl,
      roiPptxUrl: format === 'pptx' ? objectUrl : meta.fileUrl,
    };

    renderRoiDownloadResult(data, format);
    showToast(
      data.hybridMode
        ? (format === 'pdf' ? '편집 내용 기반 ROI PDF가 생성되었습니다.' : '편집 내용 기반 영업용 PPTX가 생성되었습니다.')
        : data.aiGenerated
          ? (format === 'pdf' ? 'Claude AI ROI PDF가 생성되었습니다.' : 'Claude AI 영업용 PPTX가 생성되었습니다.')
          : (format === 'pdf' ? 'ROI PDF 제안서가 생성되었습니다.' : '영업용 PPTX 제안서가 생성되었습니다.')
    );
    if (overrides?.hybridMode) closeProposalEditModal();
  } catch (err) {
    showToast(err.message || 'ROI 제안서 생성 실패');
  } finally {
    buttons.forEach((btn) => setRoiButtonLoading(btn, false));
  }
}

function updatePatchPreview(audit) {
  if (!audit) return;

  const actionable = (audit.issues || []).filter((i) => i.severity !== 'PASS');
  const failCount = actionable.filter((i) => i.severity === 'FAIL').length;

  const countEl = $('#patch-issue-count');
  const failEl = $('#patch-fail-count');
  if (countEl) countEl.textContent = `${actionable.length}건`;
  if (failEl) failEl.textContent = `${failCount}건`;

  if (window.ReduePatch?.updatePreview) {
    window.ReduePatch.updatePreview(audit);
  }
}

function initPatchAndReport(auditId) {
  currentAuditId = auditId;

  if (window.ReduePatch?.setAuditContext) {
    window.ReduePatch.setAuditContext(auditId, currentAuditData);
  } else if (window.ReduePatch?.init) {
    window.ReduePatch.init(auditId, { showToast, escapeHtml, audit: currentAuditData });
  }

  if (reportHandlersBound) return;
  reportHandlersBound = true;

  $('#report-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('#btn-report');
    const resultEl = $('#report-result');
    const btnLabel = btn?.querySelector('.btn-report-label');
    const btnLoading = btn?.querySelector('.btn-report-loading');
    if (!currentAuditId) return;

    btn.disabled = true;
    btnLabel?.classList.add('hidden');
    btnLoading?.classList.remove('hidden');
    resultEl?.classList.add('hidden');

    try {
      const res = await fetch(`${API_BASE}/reports/proposal`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(getReportClientPayload()),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || '보고서 생성 실패');

      resultEl.innerHTML = `
        <div class="report-success">
          <div class="report-success-icon">✓</div>
          <strong>보고서 생성 완료</strong>
          <p class="report-success-meta">예상 ${data.estimatedHours}시간 · ₩${Number(data.totalEstimateKRW).toLocaleString('ko-KR')}</p>
          <div class="report-download-grid">
            <a class="report-dl-card pdf" href="${data.proposalPdfUrl}" target="_blank" rel="noopener">
              <span class="report-dl-type">PDF</span>
              <span class="report-dl-desc">SEO/GEO 통합 제안서</span>
              <span class="report-dl-action">다운로드 →</span>
            </a>
            <a class="report-dl-card excel" href="${data.excelUrl}" target="_blank" rel="noopener">
              <span class="report-dl-type">Excel</span>
              <span class="report-dl-desc">이슈 체크리스트</span>
              <span class="report-dl-action">다운로드 →</span>
            </a>
          </div>
        </div>`;
      resultEl.classList.remove('hidden');
      showToast('PDF/Excel 보고서가 생성되었습니다.');
    } catch (err) {
      showToast(err.message);
    } finally {
      btn.disabled = false;
      btnLabel?.classList.remove('hidden');
      btnLoading?.classList.add('hidden');
    }
  });

  $('#hourly-rate')?.addEventListener('input', () => {
    if (currentAuditData) updateProposalPreview(currentAuditData);
  });

  const bindRoi = (id, format) => {
    $(id)?.addEventListener('click', () => generateRoiDocument(format));
  };
  bindRoi('#btn-roi-pdf', 'pdf');
  bindRoi('#btn-roi-pptx', 'pptx');

  $('#btn-roi-edit')?.addEventListener('click', () => openProposalEditModal());

  const editModal = $('#proposalEditModal');
  editModal?.querySelectorAll('[data-proposal-edit-close]').forEach((el) => {
    el.addEventListener('click', () => closeProposalEditModal());
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && editModal && !editModal.hidden) closeProposalEditModal();
  });

  const runHybridGenerate = (format) => {
    const overrides = collectProposalEditOverrides();
    const loadingButtons =
      format === 'pdf' ? [$('#btn-edit-gen-pdf')] : [$('#btn-edit-gen-pptx')];
    return generateRoiDocument(format, { overrides, loadingButtons });
  };

  $('#proposal-edit-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    runHybridGenerate('pdf');
  });
  $('#btn-edit-gen-pptx')?.addEventListener('click', () => runHybridGenerate('pptx'));
}

function precisionStatusLabel(status) {
  if (status === 'ok') return '양호';
  if (status === 'warn') return '보완';
  return '개선필요';
}

function renderKeywordChips(list = []) {
  if (!list.length) return '<span class="precision-empty">추천 키워드 없음</span>';
  return list
    .map((kw) => `<span class="precision-chip">${escapeHtml(kw)}</span>`)
    .join('');
}

function renderFindingMini(findings = []) {
  if (!findings.length) return '';
  return `<ul class="precision-findings">${findings
    .slice(0, 4)
    .map((f) => {
      const text = typeof f === 'string' ? f : f.finding || f.recommendation || '';
      const sev = f.severity ? ` <em>${escapeHtml(f.severity)}</em>` : '';
      return `<li>${escapeHtml(text)}${sev}</li>`;
    })
    .join('')}</ul>`;
}

/** 진단 요약 탭: SEO/GEO · Schema · 키워드 정밀 카드 */
function renderPrecisionAnalysis(audit) {
  const grid = $('#precision-analysis-grid');
  const section = $('#precision-analysis-section');
  if (!grid || !section) return;

  let pa = audit.precisionAnalysis;
  if (!pa && audit.modelRouting?.primary) {
    // 구버전 저장 데이터 호환: modelRouting findings만이라도 표시
    pa = {
      seoGeo: {
        metaTags: { status: 'warn', note: '저장된 메타 상세 없음' },
        canonical: { status: 'warn', note: '—' },
        openGraph: { status: 'warn', note: '—' },
        aiCitation: { score: null, status: 'warn', note: 'AI 인용 분석은 재진단 후 제공됩니다.' },
        findings: [
          ...(audit.modelRouting.primary.seoFindings || []),
          ...(audit.modelRouting.primary.geoFindings || []),
        ],
      },
      schema: {
        status: 'warn',
        coverageScore: null,
        note: '스키마 정밀 분석은 재진단 후 제공됩니다.',
        siteWideRequired: [],
        businessCustom: [],
        findings: audit.modelRouting.primary.schemaFindings || [],
      },
      keywords: audit.modelRouting.primary.keywordRecommendations || {
        primary: [],
        longTail: [],
        geoLocal: [],
        lsi: [],
      },
    };
  }

  if (!pa) {
    section.classList.add('is-empty');
    grid.innerHTML =
      '<p class="precision-empty-block">정밀 진단 데이터가 없습니다. 사이트를 다시 진단하면 SEO/GEO·스키마·키워드 카드가 표시됩니다.</p>';
    return;
  }

  section.classList.remove('is-empty');
  const seo = pa.seoGeo || {};
  const schema = pa.schema || {};
  const kw = pa.keywords || {};

  const schemaSite = (schema.siteWideRequired || [])
    .map(
      (s) =>
        `<span class="precision-chip ${s.present ? 'is-on' : 'is-off'}">${escapeHtml(s.type)}${
          s.present ? '' : ' · 없음'
        }</span>`
    )
    .join('');
  const schemaBiz = (schema.businessCustom || [])
    .map(
      (s) =>
        `<span class="precision-chip ${s.present ? 'is-on' : 'is-off'}">${escapeHtml(s.type)}${
          s.present ? '' : ' · 권장'
        }</span>`
    )
    .join('');

  grid.innerHTML = `
    <article class="precision-card precision-card--seo">
      <header class="precision-card-head">
        <h4>SEO / GEO 진단</h4>
        <span class="precision-badge status-${escapeHtml(seo.aiCitation?.status || 'warn')}">${escapeHtml(
          precisionStatusLabel(seo.aiCitation?.status || 'warn')
        )}</span>
      </header>
      <p class="precision-card-lead">메타 · Canonical · OG · AI 검색(ChatGPT/Perplexity) 인용 친화도</p>
      <dl class="precision-dl">
        <div><dt>메타 태그</dt><dd class="status-${escapeHtml(seo.metaTags?.status || 'warn')}">${escapeHtml(
          seo.metaTags?.note || '—'
        )}</dd></div>
        <div><dt>Canonical</dt><dd class="status-${escapeHtml(seo.canonical?.status || 'warn')}">${escapeHtml(
          seo.canonical?.note || '—'
        )}</dd></div>
        <div><dt>OG 태그</dt><dd class="status-${escapeHtml(seo.openGraph?.status || 'warn')}">${escapeHtml(
          seo.openGraph?.note || '—'
        )}</dd></div>
        <div><dt>AI 인용 친화도</dt><dd class="status-${escapeHtml(seo.aiCitation?.status || 'warn')}">${
          seo.aiCitation?.score != null ? `${seo.aiCitation.score}점 · ` : ''
        }${escapeHtml(seo.aiCitation?.note || '—')}</dd></div>
      </dl>
      ${renderFindingMini(seo.findings)}
    </article>

    <article class="precision-card precision-card--schema">
      <header class="precision-card-head">
        <h4>JSON-LD 스키마 진단</h4>
        <span class="precision-badge status-${escapeHtml(schema.status || 'warn')}">${
          schema.coverageScore != null ? `${schema.coverageScore}%` : escapeHtml(precisionStatusLabel(schema.status || 'warn'))
        }</span>
      </header>
      <p class="precision-card-lead">${escapeHtml(schema.note || 'site-wide / 비즈니스 맞춤 스키마 구조')}</p>
      <div class="precision-subblock">
        <span class="precision-sublabel">Site-wide 필수</span>
        <div class="precision-chip-row">${schemaSite || '<span class="precision-empty">데이터 없음</span>'}</div>
      </div>
      <div class="precision-subblock">
        <span class="precision-sublabel">비즈니스 맞춤</span>
        <div class="precision-chip-row">${schemaBiz || '<span class="precision-empty">데이터 없음</span>'}</div>
      </div>
      ${renderFindingMini(schema.findings)}
    </article>

    <article class="precision-card precision-card--keywords">
      <header class="precision-card-head">
        <h4>상위노출 키워드 추천</h4>
        <span class="precision-badge status-ok">4범주</span>
      </header>
      <p class="precision-card-lead">Primary · Long-tail · GEO Local · LSI 파이프라인</p>
      <div class="precision-kw-grid">
        <div>
          <span class="precision-sublabel">메인 타겟 (Primary)</span>
          <div class="precision-chip-row">${renderKeywordChips(kw.primary)}</div>
        </div>
        <div>
          <span class="precision-sublabel">구매 전환 롱테일</span>
          <div class="precision-chip-row">${renderKeywordChips(kw.longTail)}</div>
        </div>
        <div>
          <span class="precision-sublabel">지역/로컬 (GEO Local)</span>
          <div class="precision-chip-row">${renderKeywordChips(kw.geoLocal)}</div>
        </div>
        <div>
          <span class="precision-sublabel">LSI 연관 검색어</span>
          <div class="precision-chip-row">${renderKeywordChips(kw.lsi)}</div>
        </div>
      </div>
    </article>
  `;
}

function renderDashboard(audit) {
  currentAuditData = audit;
  const loading = $('#dashboard-loading');
  const content = $('#dashboard-content');
  const errorEl = $('#dashboard-error');

  loading?.classList.add('hidden');
  errorEl?.classList.add('hidden');
  content?.classList.remove('hidden');

  if (audit.status === 'FAILED') {
    showError('#dashboard-error', '진단이 실패했습니다. URL을 확인하고 다시 시도해주세요.');
    content?.classList.add('hidden');
    return;
  }

  const overallScore = audit.overallScore ?? 0;
  const overallEl = $('#overall-score');
  if (overallEl) overallEl.textContent = overallScore;
  updateScoreRing(overallScore);

  const urlEl = $('#audit-target-url');
  if (urlEl) {
    if (audit.targetUrl) {
      urlEl.textContent = audit.targetUrl;
      urlEl.title = audit.targetUrl;
    } else {
      urlEl.textContent = '';
    }
  }

  const dateEl = $('#audit-created-at');
  if (dateEl && audit.createdAt) {
    try {
      const d = new Date(audit.createdAt);
      dateEl.textContent = d.toLocaleString('ko-KR', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      dateEl.textContent = audit.createdAt;
    }
  }

  const summaryEl = $('#ai-summary');
  if (summaryEl && audit.aiSummary) {
    summaryEl.textContent = audit.aiSummary;
    summaryEl.classList.remove('hidden');
  }

  if (audit.cmsType && audit.cmsType !== 'UNKNOWN') {
    preferredCmsType = audit.cmsType;
    const cmsPref = $('#cms-pref-select');
    const reportCms = $('#report-cms-type');
    const patchCms = $('#patch-cms-type');
    const remoteCms = $('#remote-cms-type');
    if (cmsPref) cmsPref.value = audit.cmsType;
    if (reportCms) reportCms.value = audit.cmsType;
    if (patchCms) patchCms.value = audit.cmsType;
    if (remoteCms) remoteCms.value = audit.cmsType;
    [cmsPref, reportCms, patchCms, remoteCms].forEach((el) => {
      if (el) syncCustomSelectUI(el);
    });
  }

  try {
    const host = new URL(audit.targetUrl).hostname.replace(/^www\./, '');
    const clientInput = $('#client-name');
    if (clientInput && !clientInput.value) clientInput.placeholder = `예: ${host}`;
  } catch {
    /* ignore */
  }

  renderCategoryBadges(audit.scores || {});

  if (typeof window.renderAllCharts === 'function') {
    window.renderAllCharts(audit.scores || {});
  }

  renderPrecisionAnalysis(audit);
  renderIssueList(audit.issues || []);
  renderCmsCodeList(audit.issues || []);
  updateExternalVerifyLinks(audit.targetUrl || '');
  updateProposalPreview(audit);
  updatePatchPreview(audit);
  initPatchAndReport(audit.auditId);
}

/** Build official external SEO/Schema/GEO verification URLs for the audited site. */
function buildExternalVerifyUrls(rawUrl) {
  let absoluteUrl = String(rawUrl || '').trim();
  if (!absoluteUrl) return null;

  if (!/^https?:\/\//i.test(absoluteUrl)) {
    absoluteUrl = `https://${absoluteUrl.replace(/^\/+/, '')}`;
  }

  let hostname = '';
  try {
    const parsed = new URL(absoluteUrl);
    absoluteUrl = parsed.origin + (parsed.pathname === '/' ? '' : parsed.pathname.replace(/\/$/, '')) + parsed.search;
    hostname = parsed.hostname.replace(/^www\./, '');
  } catch {
    return null;
  }

  const encoded = encodeURIComponent(absoluteUrl);
  return {
    absoluteUrl,
    hostname,
    pagespeed: `https://pagespeed.web.dev/analysis?url=${encoded}`,
    schema: `https://validator.schema.org/#url=${encoded}`,
    richResults: `https://search.google.com/test/rich-results?url=${encoded}`,
    seoptimer: `https://www.seoptimer.com/${hostname}`,
  };
}

function updateExternalVerifyLinks(targetUrl) {
  const section = $('#external-verify-section');
  const targetEl = $('#external-verify-target');
  const links = {
    pagespeed: $('#ext-verify-pagespeed'),
    schema: $('#ext-verify-schema'),
    richResults: $('#ext-verify-rich-results'),
    seoptimer: $('#ext-verify-seoptimer'),
  };

  const urls = buildExternalVerifyUrls(targetUrl);
  if (!urls) {
    section?.setAttribute('aria-disabled', 'true');
    if (targetEl) {
      targetEl.hidden = true;
      targetEl.textContent = '';
    }
    return;
  }

  section?.removeAttribute('aria-disabled');
  if (links.pagespeed) links.pagespeed.href = urls.pagespeed;
  if (links.schema) links.schema.href = urls.schema;
  if (links.richResults) links.richResults.href = urls.richResults;
  if (links.seoptimer) links.seoptimer.href = urls.seoptimer;

  if (targetEl) {
    targetEl.hidden = false;
    targetEl.textContent = `대상: ${urls.absoluteUrl}`;
  }
}

function initCmsPrefSelector() {
  $('#cms-pref-select')?.addEventListener('change', (e) => {
    preferredCmsType = e.target.value;
    const reportCms = $('#report-cms-type');
    const patchCms = $('#patch-cms-type');
    const remoteCms = $('#remote-cms-type');
    if (reportCms) reportCms.value = preferredCmsType;
    if (patchCms) patchCms.value = preferredCmsType;
    if (remoteCms) remoteCms.value = preferredCmsType;
    [reportCms, patchCms, remoteCms].forEach((el) => {
      if (el) syncCustomSelectUI(el);
    });
    if (currentAuditData?.issues) {
      renderCmsCodeList(currentAuditData.issues);
    }
  });
}

async function initDashboardPage() {
  checkApiHealth();
  initTabs();
  initCmsPrefSelector();

  if (window.ReduePatch?.bindUI) {
    window.ReduePatch.bindUI({
      showToast,
      escapeHtml,
      getCurrentAuditUrl: () => currentAuditData?.targetUrl || '',
      runSeoRescan,
    });
  }

  const auditId = getQueryParam('auditId');

  $('#btn-new-audit')?.addEventListener('click', () => {
    window.location.href = '/';
  });

  if (!auditId) {
    showError('#dashboard-error', 'auditId가 없습니다. 메인 페이지에서 진단을 시작해주세요.');
    $('#dashboard-loading')?.classList.add('hidden');
    return;
  }

  try {
    const audit = await fetchAuditResult(auditId);
    if (String(audit.status || '').toUpperCase() === 'COMPLETED') {
      upsertRealDiagnosis(mapAuditToRealDiagnosis(audit));
    }
    renderDashboard(audit);
    if (getQueryParam('workmode') === 'remote' && window.ReduePatch?.setWorkMode) {
      window.ReduePatch.setWorkMode('remote');
    }
  } catch (err) {
    $('#dashboard-loading')?.classList.add('hidden');
    showError('#dashboard-error', err.message || '결과를 불러올 수 없습니다.');
  }
}

function initProjectPage() {
  checkApiHealth();
  loadProjects();
  initProjectPageUi();

  $('#project-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    hideError('#project-error');

    const name = $('#project-name')?.value?.trim();
    const targetUrl = $('#project-url')?.value?.trim();
    const cmsType = $('#project-cms')?.value || 'UNKNOWN';
    const category = $('#project-category')?.value?.trim();

    if (!category || !PROJECT_CATEGORY_LABELS[category]) {
      showError('#project-error', '카테고리를 선택해 주세요.');
      $('#project-category')?.focus();
      return;
    }

    try {
      const res = await fetch(`${API_BASE}/projects`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, targetUrl, cmsType, category }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || '프로젝트 등록 실패');

      showToast('프로젝트가 등록되었습니다.');
      $('#project-form')?.reset();
      const catSelect = $('#project-category');
      if (catSelect) catSelect.selectedIndex = 0;
      if (typeof syncCustomSelectUI === 'function' && catSelect) {
        syncCustomSelectUI(catSelect);
      }
      loadProjects();
    } catch (err) {
      showError('#project-error', err.message);
    }
  });
}

/**
 * KPI from real projects + audits only (no mock fallbacks).
 * { projectCount, averageSeoScore, averageGeoScore, monthlyDiagnosis }
 */
function getProjectKpiData(projects = [], audits = []) {
  const now = new Date();
  const monthAudits = (audits || []).filter((a) => {
    const d = new Date(a.createdAt);
    return (
      !Number.isNaN(d.getTime()) &&
      d.getFullYear() === now.getFullYear() &&
      d.getMonth() === now.getMonth()
    );
  });

  const seoScores = (projects || [])
    .map((p) => {
      if (p.latestSeoScore != null) return Number(p.latestSeoScore);
      if (p.latestScore != null) return Number(p.latestScore);
      return null;
    })
    .filter((n) => n != null && !Number.isNaN(n));

  const geoScores = (projects || [])
    .map((p) => {
      if (p.latestGeoScore != null) return Number(p.latestGeoScore);
      if (p.latestScore != null) return Math.min(100, Math.round(Number(p.latestScore) * 0.92));
      return null;
    })
    .filter((n) => n != null && !Number.isNaN(n));

  const avgSeo = averageNumbers(seoScores);
  const avgGeo = averageNumbers(geoScores);

  return {
    projectCount: (projects || []).length,
    averageSeoScore: avgSeo == null ? 0 : avgSeo,
    averageGeoScore: avgGeo == null ? 0 : avgGeo,
    monthlyDiagnosis: monthAudits.length,
  };
}

function renderProjectKpi(kpi = {}) {
  const data = {
    projectCount: kpi.projectCount ?? 0,
    averageSeoScore: kpi.averageSeoScore ?? 0,
    averageGeoScore: kpi.averageGeoScore ?? 0,
    monthlyDiagnosis: kpi.monthlyDiagnosis ?? 0,
  };

  Object.entries(data).forEach(([key, value]) => {
    const el = document.querySelector(`[data-kpi="${key}"]`);
    if (el) el.textContent = String(value);

    const bar = document.querySelector(`[data-kpi-bar="${key}"]`);
    if (bar) {
      const width = Math.max(0, Math.min(100, Number(value) || 0));
      bar.style.width = `${width}%`;
    }
  });
}

function initProjectPageUi() {
  const page = document.querySelector('.pm-page');
  if (!page) return;

  renderProjectKpi(getProjectKpiData());

  if (typeof lucide !== 'undefined' && typeof lucide.createIcons === 'function') {
    lucide.createIcons({ root: page, attrs: { 'stroke-width': 1.75 } });
  }

  if (typeof gsap === 'undefined') return;
  if (typeof ScrollTrigger !== 'undefined') gsap.registerPlugin(ScrollTrigger);

  const header = page.querySelector('.pm-header');
  const kpiCards = page.querySelectorAll('.pm-kpi-card');
  const register = page.querySelector('.pm-register');
  const widgets = page.querySelectorAll('.pm-widget');

  gsap.set([header, register, ...kpiCards, ...widgets].filter(Boolean), { opacity: 0, y: 24 });

  const tl = gsap.timeline({ defaults: { ease: 'power2.out' } });
  if (header) tl.to(header, { opacity: 1, y: 0, duration: 0.8 }, 0);
  if (kpiCards.length) {
    tl.to(kpiCards, { opacity: 1, y: 0, duration: 0.55, stagger: 0.12 }, 0.1);
  }
  if (register) tl.to(register, { opacity: 1, y: 0, duration: 0.9 }, 0.28);
  if (widgets.length) {
    tl.to(widgets, { opacity: 1, y: 0, duration: 0.55, stagger: 0.1 }, 0.4);
  }
}

function cmsBadgeClass(cmsType = '') {
  const key = String(cmsType).toLowerCase();
  if (key.includes('gnu')) return 'project-cms--gnuboard';
  if (key.includes('cafe')) return 'project-cms--cafe24';
  if (key.includes('word')) return 'project-cms--wordpress';
  if (key.includes('next') || key.includes('react')) return 'project-cms--next';
  if (key.includes('laravel')) return 'project-cms--laravel';
  return 'project-cms--unknown';
}

function formatProjectDate(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleDateString('ko-KR', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
}

function isSameLocalDay(value, now = new Date()) {
  if (!value) return false;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return false;
  return (
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate()
  );
}

function averageNumbers(values) {
  const nums = values.filter((v) => typeof v === 'number' && !Number.isNaN(v));
  if (!nums.length) return null;
  return Math.round(nums.reduce((sum, n) => sum + n, 0) / nums.length);
}

function updateProjectDashboard(projects = [], audits = []) {
  const scores = projects
    .map((p) => (p.latestScore == null ? null : Number(p.latestScore)))
    .filter((n) => n != null && !Number.isNaN(n));
  const avgScore = averageNumbers(scores);
  const todayAudits = audits.filter((a) => isSameLocalDay(a.createdAt));
  const completed = audits.filter((a) => String(a.status || '').toUpperCase() === 'COMPLETED');
  const successRate = audits.length
    ? Math.round((completed.length / audits.length) * 100)
    : null;
  const schemaScores = projects
    .map((p) => (p.latestSchemaScore == null ? null : Number(p.latestSchemaScore)))
    .filter((n) => n != null && !Number.isNaN(n));
  const geoScores = projects
    .map((p) => (p.latestGeoScore == null ? null : Number(p.latestGeoScore)))
    .filter((n) => n != null && !Number.isNaN(n));
  const seoScores = projects
    .map((p) => {
      if (p.latestSeoScore != null) return Number(p.latestSeoScore);
      if (p.latestScore != null) return Number(p.latestScore);
      return null;
    })
    .filter((n) => n != null && !Number.isNaN(n));
  const avgSeo = averageNumbers(seoScores);
  const avgGeo = averageNumbers(geoScores);
  const avgSchema = averageNumbers(schemaScores);
  const schemaReady = schemaScores.filter((n) => n >= 70).length;
  const schemaRate = schemaScores.length
    ? Math.round((schemaReady / schemaScores.length) * 100)
    : null;
  const latestAudit = audits[0];

  const setText = (id, value) => {
    const el = document.getElementById(id);
    if (el) el.textContent = value;
  };

  setText('pm-stat-total', String(projects.length));
  setText('pm-stat-today', String(todayAudits.length));
  setText('pm-stat-avg', avgScore == null ? '—' : String(avgScore));
  setText('pm-widget-today', String(todayAudits.length));
  setText('pm-widget-avg', avgScore == null ? '—' : String(avgScore));
  setText('pm-widget-seo', avgSeo == null ? '—' : String(avgSeo));
  setText('pm-widget-geo', avgGeo == null ? '—' : String(avgGeo));
  setText('pm-widget-success', successRate == null ? '—' : `${successRate}%`);
  setText(
    'pm-widget-schema',
    avgSchema == null && schemaRate == null
      ? '—'
      : schemaRate == null
        ? String(avgSchema)
        : `${schemaRate}%`
  );
  if (latestAudit) {
    let host = '';
    try {
      host = new URL(latestAudit.targetUrl || '').hostname;
    } catch {
      host = String(latestAudit.targetUrl || '').replace(/^https?:\/\//, '').split('/')[0];
    }
    setText('pm-widget-recent', latestAudit.projectName || host || '최근 분석');
    const recentMeta = [host, formatProjectDate(latestAudit.createdAt)].filter(Boolean).join(' · ');
    setText('pm-widget-recent-meta', recentMeta || '이력이 없습니다');
  } else {
    setText('pm-widget-recent', '—');
    setText('pm-widget-recent-meta', '이력이 없습니다');
  }

  renderProjectKpi(getProjectKpiData(projects, audits));
}

const PROJECT_PAGE_SIZE = 6;

const projectListState = {
  projects: [],
  audits: [],
  page: 1,
  pageSize: PROJECT_PAGE_SIZE,
  search: '',
  cmsFilter: 'all',
  categoryFilter: 'ALL',
  controlsBound: false,
  selectedProjectIds: [],
  batchBound: false,
};

function renderRdCheckbox({
  id = '',
  checked = false,
  extraClass = '',
  dataAttrs = '',
  label = '',
  ariaLabel = '',
} = {}) {
  return `
    <label class="rd-check ${extraClass}">
      <input
        type="checkbox"
        class="rd-check-input"
        ${id ? `id="${escapeHtml(id)}"` : ''}
        ${checked ? 'checked' : ''}
        ${dataAttrs}
        ${ariaLabel ? `aria-label="${escapeHtml(ariaLabel)}"` : ''}
      />
      <span class="rd-check-box" aria-hidden="true"></span>
      ${label ? `<span class="rd-check-text">${escapeHtml(label)}</span>` : ''}
    </label>`;
}

function pruneSelectedIds(selectedIds = [], validIds = []) {
  const valid = new Set((validIds || []).map(String));
  return (selectedIds || []).map(String).filter((id) => valid.has(id));
}

function updateBatchActionUi({
  selectAllId,
  countId,
  deleteSelectedId,
  selectedIds = [],
  pageIds = [],
}) {
  const selectedCount = selectedIds.length;
  const countEl = document.getElementById(countId);
  const deleteBtn = document.getElementById(deleteSelectedId);
  const selectAll = document.getElementById(selectAllId);

  if (countEl) countEl.textContent = `(${selectedCount}건)`;
  if (deleteBtn) {
    deleteBtn.disabled = selectedCount === 0;
    deleteBtn.classList.toggle('is-active', selectedCount > 0);
  }
  if (selectAll) {
    const pageSelected = pageIds.filter((id) => selectedIds.includes(id));
    selectAll.checked = pageIds.length > 0 && pageSelected.length === pageIds.length;
    selectAll.indeterminate =
      pageSelected.length > 0 && pageSelected.length < pageIds.length;
  }
}

function removeDiagnosesFromLocalStorage({ auditIds = [], projectIds = [], all = false } = {}) {
  if (all) {
    setRealProjectData([]);
    try {
      localStorage.setItem(PORTFOLIO_VIS_KEY, '{}');
    } catch {
      /* ignore */
    }
    return;
  }

  const auditSet = new Set((auditIds || []).map(String));
  const projectSet = new Set((projectIds || []).map(String));
  const next = getRealProjectData().filter((r) => {
    const id = String(r.id || '');
    const pid = String(r.projectId || '');
    if (auditSet.has(id)) return false;
    if (projectSet.has(pid) || projectSet.has(id)) return false;
    return true;
  });
  setRealProjectData(next);

  const map = getPortfolioVisibilityMap();
  [...auditSet, ...projectSet].forEach((key) => {
    delete map[key];
  });
  try {
    localStorage.setItem(PORTFOLIO_VIS_KEY, JSON.stringify(map));
  } catch {
    /* ignore */
  }
}

async function apiBulkDelete(resource, { ids = [], all = false } = {}) {
  const res = await fetch(`${API_BASE}/${resource}/bulk-delete`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(all ? { all: true } : { ids }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 404) {
      throw new Error(
        '삭제 API를 찾을 수 없습니다. 서버를 재시작(npm start)한 뒤 다시 시도해 주세요.'
      );
    }
    throw new Error(data.message || '삭제에 실패했습니다.');
  }
  return data;
}

async function loadProjects() {
  const projectList = $('#project-list');
  const auditHistory = $('#audit-history');

  try {
    const res = await fetch(`${API_BASE}/projects`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.message || '목록 로드 실패');

    const projects = data.projects || [];
    const audits = data.recentAudits || [];

    // Keep localStorage history aligned with real API diagnosis records.
    await syncRealDiagnosesFromApi({ replace: true });

    projectListState.selectedProjectIds = pruneSelectedIds(
      projectListState.selectedProjectIds,
      projects.map((p) => p.id)
    );
    auditHistoryState.selectedAuditIds = pruneSelectedIds(
      auditHistoryState.selectedAuditIds,
      audits.map((a) => a.auditId || a.id)
    );

    renderProjectList(projects, audits, { resetPage: true });
    renderAuditHistory(audits);
    updateProjectDashboard(projects, audits);
  } catch (err) {
    if (projectList) {
      projectList.innerHTML = `<div class="placeholder-panel">${escapeHtml(err.message)}</div>`;
    }
    if (auditHistory) {
      auditHistory.innerHTML = `<div class="placeholder-panel">${escapeHtml(err.message)}</div>`;
    }
    projectListState.projects = [];
    projectListState.audits = [];
    renderProjectPaginationBars(projectListState, 0);
    updateProjectDashboard([], []);
  }
}

function getFilteredProjects(state = projectListState) {
  const query = String(state.search || '')
    .trim()
    .toLowerCase();
  const cmsFilter = state.cmsFilter || 'all';
  const categoryFilter = normalizeProjectCategory(state.categoryFilter || 'ALL', {
    allowAll: true,
  });

  return (state.projects || []).filter((p) => {
    const cmsLabel = p.cmsType || 'UNKNOWN';
    const category = normalizeProjectCategory(p.category);
    if (cmsFilter !== 'all' && cmsLabel !== cmsFilter) return false;
    if (categoryFilter !== 'ALL' && category !== categoryFilter) return false;
    if (!query) return true;
    const haystack = [
      p.name,
      p.targetUrl,
      cmsLabel,
      getProjectCategoryLabel(category),
      category,
    ]
      .join(' ')
      .toLowerCase();
    return haystack.includes(query);
  });
}

function buildProjectCardHtml(p, latestByProject = {}) {
  const score = p.latestScore == null ? null : Number(p.latestScore);
  const seoRaw = p.latestSeoScore != null ? Number(p.latestSeoScore) : score;
  const geoRaw = p.latestGeoScore != null ? Number(p.latestGeoScore) : null;
  const seoScore =
    seoRaw == null || Number.isNaN(seoRaw) ? null : Math.max(0, Math.min(100, seoRaw));
  const geoScore =
    geoRaw == null || Number.isNaN(geoRaw) ? null : Math.max(0, Math.min(100, geoRaw));
  const cmsLabel = p.cmsType || 'UNKNOWN';
  const category = normalizeProjectCategory(p.category);
  const categoryLabel = p.categoryLabel || getProjectCategoryLabel(category);
  const latestDate = latestByProject[p.id] || null;
  const portfolioOn = isPortfolioVisibleFor(p.id, p.targetUrl, p.latestAuditId);
  const action = p.latestAuditId
    ? `<a class="project-card-action" href="/dashboard.html?auditId=${encodeURIComponent(p.latestAuditId)}">최근 결과 보기</a>`
    : `<a class="project-card-action" href="/?url=${encodeURIComponent(p.targetUrl)}">진단 시작</a>`;

  const selected = projectListState.selectedProjectIds.includes(String(p.id));

  return `
    <article class="project-card${selected ? ' is-selected' : ''}" data-project-id="${escapeHtml(p.id)}" data-category="${escapeHtml(category)}">
      ${renderRdCheckbox({
        checked: selected,
        extraClass: 'project-card-check',
        dataAttrs: `data-project-id="${escapeHtml(p.id)}" data-role="project-select"`,
        ariaLabel: `${p.name} 선택`,
      })}
      <div class="project-card-top">
        <span class="${categoryBadgeClass(category)}">[${escapeHtml(categoryLabel)}]</span>
        <h3>${escapeHtml(p.name)}</h3>
        <p class="project-url">${escapeHtml(p.targetUrl)}</p>
      </div>
      <div class="project-meta">
        <span class="project-cms ${cmsBadgeClass(cmsLabel)}">${escapeHtml(cmsLabel)}</span>
      </div>
      <div class="project-score-badges">
        <span class="project-score-badge project-score-badge--seo">
          SEO <strong>${seoScore == null ? '—' : seoScore}</strong>
        </span>
        <span class="project-score-badge project-score-badge--geo">
          GEO <strong>${geoScore == null ? '—' : geoScore}</strong>
        </span>
      </div>
      <div class="project-card-stats">
        <div>
          <em>최근 진단일</em>
          <strong>${escapeHtml(formatProjectDate(latestDate))}</strong>
        </div>
        <div>
          <em>진단 횟수</em>
          <strong>${Number(p.auditCount || 0)}회</strong>
        </div>
      </div>
      <div class="portfolio-toggle-wrapper${portfolioOn ? ' is-on' : ''}">
        <span class="portfolio-toggle-label">포트폴리오 등록</span>
        <label class="rd-switch" title="포트폴리오 페이지 노출 ON/OFF">
          <input
            type="checkbox"
            class="rd-portfolio-toggle-input sr-only"
            data-project-id="${escapeHtml(p.id)}"
            data-project-url="${escapeHtml(p.targetUrl)}"
            data-audit-id="${escapeHtml(p.latestAuditId || '')}"
            ${portfolioOn ? 'checked' : ''}
            aria-label="${escapeHtml(p.name)} 포트폴리오 등록"
          />
          <span class="rd-switch-track" aria-hidden="true"><span class="rd-switch-thumb"></span></span>
        </label>
        <em class="portfolio-toggle-state">${portfolioOn ? 'ON' : 'OFF'}</em>
      </div>
      ${action}
    </article>`;
}

function renderProjectPaginationBars(state, totalItems) {
  const bottom = document.getElementById('project-pagination-bottom');
  const targets = [bottom].filter(Boolean);
  if (!targets.length) return;

  const totalPages = Math.max(1, Math.ceil(totalItems / state.pageSize) || 1);
  if (totalItems === 0) {
    targets.forEach((el) => {
      el.innerHTML = '';
      el.hidden = true;
    });
    return;
  }

  const pages = buildPortfolioPageNumbers(state.page, totalPages);
  const pageButtons = pages
    .map((page) => {
      if (page === '…') {
        return `<span class="pm-page-ellipsis" aria-hidden="true">…</span>`;
      }
      const current = page === state.page;
      return `<button type="button" class="pm-page-btn${current ? ' is-active' : ''}" data-page="${page}" aria-label="${page}페이지"${current ? ' aria-current="page"' : ''}>${page}</button>`;
    })
    .join('');

  const html = `
    <button type="button" class="pm-page-btn pm-page-nav" data-page-action="prev" ${state.page <= 1 ? 'disabled' : ''} aria-label="이전 페이지">이전</button>
    <div class="pm-page-numbers">${pageButtons}</div>
    <button type="button" class="pm-page-btn pm-page-nav" data-page-action="next" ${state.page >= totalPages ? 'disabled' : ''} aria-label="다음 페이지">다음</button>
  `;

  targets.forEach((el) => {
    el.hidden = false;
    el.innerHTML = html;
  });
}

function scrollToProjectListTop() {
  const anchor = document.getElementById('project-list-section');
  if (!anchor) return;
  if (typeof anchor.scrollIntoView === 'function') {
    anchor.scrollIntoView({ behavior: 'smooth', block: 'start' });
  } else {
    window.scrollTo({ top: anchor.offsetTop || 0, behavior: 'smooth' });
  }
}

function getProjectListPageItems() {
  return getFilteredProjects(projectListState).slice(
    (projectListState.page - 1) * projectListState.pageSize,
    projectListState.page * projectListState.pageSize
  );
}

function syncProjectBatchBar(pageItems = getProjectListPageItems()) {
  const pageIds = pageItems.map((p) => String(p.id || '')).filter(Boolean);
  updateBatchActionUi({
    selectAllId: 'project-select-all',
    countId: 'project-selected-count',
    deleteSelectedId: 'btn-project-delete-selected',
    selectedIds: projectListState.selectedProjectIds,
    pageIds,
  });
}

function applyProjectSelectAll(checked) {
  const pageItems = getProjectListPageItems();
  const pageIds = pageItems.map((p) => String(p.id || '')).filter(Boolean);
  if (checked) {
    const set = new Set(projectListState.selectedProjectIds.map(String));
    pageIds.forEach((id) => set.add(id));
    projectListState.selectedProjectIds = [...set];
  } else {
    const drop = new Set(pageIds);
    projectListState.selectedProjectIds = projectListState.selectedProjectIds
      .map(String)
      .filter((id) => !drop.has(id));
  }

  const selectedSet = new Set(projectListState.selectedProjectIds.map(String));
  document.querySelectorAll('#project-list input[data-role="project-select"]').forEach((input) => {
    const id = String(input.getAttribute('data-project-id') || '');
    const isChecked = selectedSet.has(id);
    input.checked = isChecked;
    input.closest('.project-card')?.classList.toggle('is-selected', isChecked);
  });
  syncProjectBatchBar(pageItems);
}

function bindProjectBatchActions() {
  if (projectListState.batchBound) return;
  const section = document.getElementById('project-list-section');
  if (!section) return;
  projectListState.batchBound = true;

  const selectAll = document.getElementById('project-select-all');
  selectAll?.addEventListener('change', () => {
    applyProjectSelectAll(!!selectAll.checked);
  });

  section.addEventListener('change', (e) => {
    const input = e.target;
    if (!(input instanceof HTMLInputElement)) return;
    if (input.id === 'project-select-all') return;
    if (input.getAttribute('data-role') !== 'project-select') return;
    const id = String(input.getAttribute('data-project-id') || '');
    if (!id) return;
    if (input.checked) {
      if (!projectListState.selectedProjectIds.map(String).includes(id)) {
        projectListState.selectedProjectIds.push(id);
      }
    } else {
      projectListState.selectedProjectIds = projectListState.selectedProjectIds
        .map(String)
        .filter((x) => x !== id);
    }
    const card = input.closest('.project-card');
    card?.classList.toggle('is-selected', input.checked);
    syncProjectBatchBar();
  });

  document.getElementById('btn-project-delete-selected')?.addEventListener('click', async () => {
    const ids = [...projectListState.selectedProjectIds];
    if (!ids.length) return;
    if (
      !window.confirm(
        `선택한 프로젝트 ${ids.length}건을 삭제할까요?\n연결된 진단 이력도 함께 삭제됩니다.`
      )
    ) {
      return;
    }
    const btn = document.getElementById('btn-project-delete-selected');
    if (btn) btn.disabled = true;
    try {
      const result = await apiBulkDelete('projects', { ids });
      removeDiagnosesFromLocalStorage({ projectIds: ids });
      projectListState.selectedProjectIds = [];
      await loadProjects();
      showToast(`프로젝트 ${result.deleted ?? ids.length}건을 삭제했습니다.`);
    } catch (err) {
      showToast(err.message || '프로젝트 삭제에 실패했습니다.');
      syncProjectBatchBar(
        getFilteredProjects(projectListState).slice(
          (projectListState.page - 1) * projectListState.pageSize,
          projectListState.page * projectListState.pageSize
        )
      );
    }
  });

  document.getElementById('btn-project-delete-all')?.addEventListener('click', async () => {
    const total = projectListState.projects.length;
    if (!total) {
      showToast('삭제할 항목이 없거나 등록된 내역이 없습니다.');
      return;
    }
    if (
      !window.confirm(
        `등록된 프로젝트 전체(${total}건)를 삭제할까요?\n이 작업은 되돌릴 수 없으며 연결된 진단 이력도 함께 삭제됩니다.`
      )
    ) {
      return;
    }
    const btn = document.getElementById('btn-project-delete-all');
    if (btn) btn.disabled = true;
    try {
      // 프로젝트 + 남은 orphan 진단 이력까지 DB에서 정리
      const result = await apiBulkDelete('projects', { all: true });
      try {
        await apiBulkDelete('audits', { all: true });
      } catch {
        /* audits already cascaded or empty */
      }
      removeDiagnosesFromLocalStorage({ all: true });
      projectListState.selectedProjectIds = [];
      auditHistoryState.selectedAuditIds = [];
      await loadProjects();
      showToast(`모든 프로젝트를 삭제했습니다. (${result.deleted ?? total}건)`);
    } catch (err) {
      showToast(err.message || '전체 삭제에 실패했습니다.');
      if (btn) btn.disabled = false;
    }
  });
}

function bindProjectListControls() {
  if (projectListState.controlsBound) return;
  const section = document.getElementById('project-list-section');
  if (!section) return;
  projectListState.controlsBound = true;
  bindProjectBatchActions();

  const searchInput = document.getElementById('project-search');
  const cmsFilter = document.getElementById('project-cms-filter');

  let searchTimer = null;
  searchInput?.addEventListener('input', () => {
    window.clearTimeout(searchTimer);
    searchTimer = window.setTimeout(() => {
      projectListState.search = searchInput.value || '';
      projectListState.page = 1;
      renderProjectListFromState();
    }, 180);
  });

  cmsFilter?.addEventListener('change', () => {
    projectListState.cmsFilter = cmsFilter.value || 'all';
    projectListState.page = 1;
    renderProjectListFromState();
    if (typeof syncCustomSelectUI === 'function') syncCustomSelectUI(cmsFilter);
  });

  const categoryFilters = document.getElementById('project-category-filters');
  categoryFilters?.addEventListener('click', (e) => {
    const btn = e.target.closest('.pm-cat-filter');
    if (!btn) return;
    categoryFilters.querySelectorAll('.pm-cat-filter').forEach((el) => {
      const active = el === btn;
      el.classList.toggle('is-active', active);
      el.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    projectListState.categoryFilter = normalizeProjectCategory(btn.dataset.filter || 'ALL', {
      allowAll: true,
    });
    projectListState.page = 1;
    renderProjectListFromState();
  });

  section.addEventListener('click', (e) => {
    const nav = e.target.closest('.pm-pagination');
    if (!nav) return;

    const filtered = getFilteredProjects(projectListState);
    const totalPages = Math.max(1, Math.ceil(filtered.length / projectListState.pageSize) || 1);

    const navBtn = e.target.closest('[data-page-action]');
    if (navBtn) {
      const action = navBtn.dataset.pageAction;
      if (action === 'prev' && projectListState.page > 1) projectListState.page -= 1;
      else if (action === 'next' && projectListState.page < totalPages) projectListState.page += 1;
      else return;
      renderProjectListFromState();
      scrollToProjectListTop();
      return;
    }

    const pageBtn = e.target.closest('[data-page]');
    if (!pageBtn) return;
    const nextPage = Number(pageBtn.dataset.page);
    if (!Number.isFinite(nextPage) || nextPage === projectListState.page) return;
    projectListState.page = nextPage;
    renderProjectListFromState();
    scrollToProjectListTop();
  });
}

function renderProjectListFromState() {
  const container = $('#project-list');
  if (!container) return;

  const state = projectListState;
  const countEl = document.getElementById('project-result-count');
  state.selectedProjectIds = pruneSelectedIds(
    state.selectedProjectIds,
    (state.projects || []).map((p) => p.id)
  );
  const filtered = getFilteredProjects(state);
  const totalPages = Math.max(1, Math.ceil(filtered.length / state.pageSize) || 1);
  if (state.page > totalPages) state.page = totalPages;
  if (state.page < 1) state.page = 1;

  const start = (state.page - 1) * state.pageSize;
  const pageItems = filtered.slice(start, start + state.pageSize);

  if (state.projects.length === 0) {
    container.innerHTML = renderEmptyStateContainer({
      title: '삭제할 항목이 없거나 등록된 내역이 없습니다.',
      subtext: '상단 URL 진단창에서 사이트 진단을 실행하거나 새로운 프로젝트를 등록해보세요.',
      ctaHref: '/#diagnose',
      ctaLabel: '첫 프로젝트 진단 시작하기',
    });
    setResultCountText(countEl, '전체 0건');
    renderProjectPaginationBars(state, 0);
    syncProjectBatchBar([]);
    return;
  }

  if (filtered.length === 0) {
    container.innerHTML = renderEmptyStateContainer({
      title: '검색·필터 조건에 맞는 프로젝트가 없습니다.',
      subtext: '검색어나 CMS 필터를 변경한 뒤 다시 확인해 주세요.',
      ctaHref: '/project.html',
      ctaLabel: '필터 초기화',
    });
    setResultCountText(countEl, '필터 결과 0건');
    renderProjectPaginationBars(state, 0);
    syncProjectBatchBar([]);
    return;
  }

  const latestByProject = {};
  (state.audits || []).forEach((a) => {
    if (!a.projectId || latestByProject[a.projectId]) return;
    latestByProject[a.projectId] = a.createdAt;
  });

  container.innerHTML = pageItems.map((p) => buildProjectCardHtml(p, latestByProject)).join('');
  bindProjectPortfolioToggles(container);
  renderProjectPaginationBars(state, filtered.length);
  syncProjectBatchBar(pageItems);

  if (countEl) {
    const from = start + 1;
    const to = start + pageItems.length;
    setResultCountText(
      countEl,
      `전체 ${filtered.length}건 · ${from}–${to} 표시 · ${state.page}/${totalPages}페이지`
    );
  }

  if (typeof gsap !== 'undefined') {
    const cards = container.querySelectorAll('.project-card');
    if (cards.length) {
      gsap.fromTo(
        cards,
        { opacity: 0, y: 22 },
        { opacity: 1, y: 0, duration: 0.55, stagger: 0.15, ease: 'power2.out' }
      );
    }
  }
}

function renderProjectList(projects, audits = [], { resetPage = false } = {}) {
  projectListState.projects = projects || [];
  projectListState.audits = audits || [];
  projectListState.pageSize = PROJECT_PAGE_SIZE;
  if (resetPage) projectListState.page = 1;
  bindProjectListControls();
  renderProjectListFromState();
}

function bindProjectPortfolioToggles(container) {
  if (!container || container.dataset.portfolioToggleBound === '1') return;
  container.dataset.portfolioToggleBound = '1';

  container.addEventListener('change', (e) => {
    const input = e.target;
    if (!(input instanceof HTMLInputElement)) return;
    if (!input.classList.contains('rd-portfolio-toggle-input')) return;

    const projectId = input.getAttribute('data-project-id') || '';
    const url = input.getAttribute('data-project-url') || '';
    const auditId = input.getAttribute('data-audit-id') || '';
    const isChecked = input.checked;

    updateProjectPortfolioStatus(projectId, isChecked, url, auditId);

    const wrap = input.closest('.portfolio-toggle-wrapper');
    const stateEl = wrap?.querySelector('.portfolio-toggle-state');
    if (stateEl) stateEl.textContent = isChecked ? 'ON' : 'OFF';
    wrap?.classList.toggle('is-on', isChecked);

    showToast(
      isChecked
        ? '포트폴리오 노출이 ON으로 설정되었습니다.'
        : '포트폴리오 노출이 OFF로 설정되었습니다.'
    );
  });
}

const auditHistoryState = {
  audits: [],
  page: 1,
  pageSize: 20,
  sort: 'newest',
  controlsBound: false,
  selectedAuditIds: [],
  batchBound: false,
};

function getAuditHistoryPageItems() {
  const sorted = getSortedAuditHistory(auditHistoryState.audits || [], auditHistoryState.sort);
  return sorted.slice(
    (auditHistoryState.page - 1) * auditHistoryState.pageSize,
    auditHistoryState.page * auditHistoryState.pageSize
  );
}

function syncAuditBatchBar(pageItems = getAuditHistoryPageItems()) {
  const pageIds = pageItems.map((a) => String(a.auditId || a.id || '')).filter(Boolean);
  updateBatchActionUi({
    selectAllId: 'audit-select-all',
    countId: 'audit-selected-count',
    deleteSelectedId: 'btn-audit-delete-selected',
    selectedIds: auditHistoryState.selectedAuditIds,
    pageIds,
  });
}

function applyAuditSelectAll(checked) {
  const pageItems = getAuditHistoryPageItems();
  const pageIds = pageItems.map((a) => String(a.auditId || a.id || '')).filter(Boolean);
  if (checked) {
    const set = new Set(auditHistoryState.selectedAuditIds.map(String));
    pageIds.forEach((id) => set.add(id));
    auditHistoryState.selectedAuditIds = [...set];
  } else {
    const drop = new Set(pageIds);
    auditHistoryState.selectedAuditIds = auditHistoryState.selectedAuditIds
      .map(String)
      .filter((id) => !drop.has(id));
  }

  const selectedSet = new Set(auditHistoryState.selectedAuditIds.map(String));
  document.querySelectorAll('#audit-history input[data-role="audit-select"]').forEach((input) => {
    const id = String(input.getAttribute('data-audit-id') || '');
    const isChecked = selectedSet.has(id);
    input.checked = isChecked;
    input.closest('tr')?.classList.toggle('is-selected', isChecked);
  });
  syncAuditBatchBar(pageItems);
}

function bindAuditBatchActions() {
  if (auditHistoryState.batchBound) return;
  const section = document.getElementById('audit-history-section');
  if (!section) return;
  auditHistoryState.batchBound = true;

  const selectAll = document.getElementById('audit-select-all');
  selectAll?.addEventListener('change', () => {
    applyAuditSelectAll(!!selectAll.checked);
  });

  section.addEventListener('change', (e) => {
    const input = e.target;
    if (!(input instanceof HTMLInputElement)) return;
    if (input.id === 'audit-select-all') return;
    if (input.getAttribute('data-role') !== 'audit-select') return;
    const id = String(input.getAttribute('data-audit-id') || '');
    if (!id) return;
    if (input.checked) {
      if (!auditHistoryState.selectedAuditIds.map(String).includes(id)) {
        auditHistoryState.selectedAuditIds.push(id);
      }
    } else {
      auditHistoryState.selectedAuditIds = auditHistoryState.selectedAuditIds
        .map(String)
        .filter((x) => x !== id);
    }
    input.closest('tr')?.classList.toggle('is-selected', input.checked);
    syncAuditBatchBar();
  });

  document.getElementById('btn-audit-delete-selected')?.addEventListener('click', async () => {
    const ids = [...auditHistoryState.selectedAuditIds];
    if (!ids.length) return;
    if (!window.confirm(`선택한 진단 이력 ${ids.length}건을 삭제할까요?`)) return;
    const btn = document.getElementById('btn-audit-delete-selected');
    if (btn) btn.disabled = true;
    try {
      const result = await apiBulkDelete('audits', { ids });
      removeDiagnosesFromLocalStorage({ auditIds: ids });
      auditHistoryState.selectedAuditIds = [];
      await loadProjects();
      showToast(`진단 이력 ${result.deleted ?? ids.length}건을 삭제했습니다.`);
    } catch (err) {
      showToast(err.message || '진단 이력 삭제에 실패했습니다.');
      syncAuditBatchBar(
        getSortedAuditHistory(auditHistoryState.audits || [], auditHistoryState.sort).slice(
          (auditHistoryState.page - 1) * auditHistoryState.pageSize,
          auditHistoryState.page * auditHistoryState.pageSize
        )
      );
    }
  });

  document.getElementById('btn-audit-delete-all')?.addEventListener('click', async () => {
    const total = auditHistoryState.audits.length;
    if (!total) {
      showToast('삭제할 항목이 없거나 등록된 내역이 없습니다.');
      return;
    }
    if (
      !window.confirm(
        `최근 진단 이력 전체(${total}건)를 삭제할까요?\n이 작업은 되돌릴 수 없습니다.`
      )
    ) {
      return;
    }
    const btn = document.getElementById('btn-audit-delete-all');
    if (btn) btn.disabled = true;
    try {
      const result = await apiBulkDelete('audits', { all: true });
      removeDiagnosesFromLocalStorage({ all: false, auditIds: (auditHistoryState.audits || []).map((a) => a.auditId) });
      // Wipe diagnosis cache keyed by deleted audits (API reload is source of truth)
      await syncRealDiagnosesFromApi({ replace: true });
      auditHistoryState.selectedAuditIds = [];
      await loadProjects();
      showToast(`모든 진단 이력을 삭제했습니다. (${result.deleted ?? total}건)`);
    } catch (err) {
      showToast(err.message || '전체 삭제에 실패했습니다.');
      if (btn) btn.disabled = false;
    }
  });
}

function getSortedAuditHistory(audits = [], sort = 'newest') {
  const list = [...(audits || [])];
  const scoreOf = (a) => {
    const n = Number(a?.overallScore);
    return Number.isFinite(n) ? n : null;
  };
  const timeOf = (a) => {
    const t = Date.parse(a?.createdAt || '');
    return Number.isFinite(t) ? t : 0;
  };

  if (sort === 'score-desc') {
    return list.sort((a, b) => {
      const as = scoreOf(a);
      const bs = scoreOf(b);
      if (as == null && bs == null) return timeOf(b) - timeOf(a);
      if (as == null) return 1;
      if (bs == null) return -1;
      if (bs !== as) return bs - as;
      return timeOf(b) - timeOf(a);
    });
  }

  if (sort === 'score-asc') {
    return list.sort((a, b) => {
      const as = scoreOf(a);
      const bs = scoreOf(b);
      if (as == null && bs == null) return timeOf(b) - timeOf(a);
      if (as == null) return 1;
      if (bs == null) return -1;
      if (as !== bs) return as - bs;
      return timeOf(b) - timeOf(a);
    });
  }

  // newest (default)
  return list.sort((a, b) => timeOf(b) - timeOf(a));
}

function renderAuditHistoryPagination(state, totalItems) {
  const pagination = document.getElementById('audit-history-pagination');
  if (!pagination) return;

  const totalPages = Math.max(1, Math.ceil(totalItems / state.pageSize) || 1);
  if (totalItems === 0) {
    pagination.innerHTML = '';
    pagination.hidden = true;
    return;
  }

  const pages = buildPortfolioPageNumbers(state.page, totalPages);
  const pageButtons = pages
    .map((page) => {
      if (page === '…') {
        return `<span class="pm-page-ellipsis" aria-hidden="true">…</span>`;
      }
      const current = page === state.page;
      return `<button type="button" class="pm-page-btn${current ? ' is-active' : ''}" data-page="${page}" aria-label="${page}페이지"${current ? ' aria-current="page"' : ''}>${page}</button>`;
    })
    .join('');

  pagination.hidden = false;
  pagination.innerHTML = `
    <button type="button" class="pm-page-btn pm-page-nav" data-page-action="prev" ${state.page <= 1 ? 'disabled' : ''} aria-label="이전 페이지">이전</button>
    <div class="pm-page-numbers">${pageButtons}</div>
    <button type="button" class="pm-page-btn pm-page-nav" data-page-action="next" ${state.page >= totalPages ? 'disabled' : ''} aria-label="다음 페이지">다음</button>
  `;
}

function scrollToAuditHistoryTop() {
  const anchor = document.getElementById('audit-history-section');
  if (!anchor) return;
  if (typeof anchor.scrollIntoView === 'function') {
    anchor.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}

function bindAuditHistoryControls() {
  if (auditHistoryState.controlsBound) return;
  const section = document.getElementById('audit-history-section');
  const pageSizeSelect = document.getElementById('audit-history-page-size');
  const sortSelect = document.getElementById('audit-history-sort');
  if (!section) return;
  auditHistoryState.controlsBound = true;
  bindAuditBatchActions();

  if (pageSizeSelect) {
    const initial = Number(pageSizeSelect.value) || 20;
    auditHistoryState.pageSize = [20, 50, 100].includes(initial) ? initial : 20;
    pageSizeSelect.value = String(auditHistoryState.pageSize);
  }

  if (sortSelect) {
    const allowed = ['newest', 'score-desc', 'score-asc'];
    const initialSort = sortSelect.value || 'newest';
    auditHistoryState.sort = allowed.includes(initialSort) ? initialSort : 'newest';
    sortSelect.value = auditHistoryState.sort;
  }

  pageSizeSelect?.addEventListener('change', () => {
    const next = Number(pageSizeSelect.value) || 20;
    auditHistoryState.pageSize = [20, 50, 100].includes(next) ? next : 20;
    auditHistoryState.page = 1;
    renderAuditHistoryFromState();
  });

  sortSelect?.addEventListener('change', () => {
    const allowed = ['newest', 'score-desc', 'score-asc'];
    const next = sortSelect.value || 'newest';
    auditHistoryState.sort = allowed.includes(next) ? next : 'newest';
    auditHistoryState.page = 1;
    renderAuditHistoryFromState();
  });

  section.addEventListener('click', (e) => {
    const nav = e.target.closest('#audit-history-pagination');
    if (!nav) return;

    const totalItems = auditHistoryState.audits.length;
    const totalPages = Math.max(1, Math.ceil(totalItems / auditHistoryState.pageSize) || 1);

    const navBtn = e.target.closest('[data-page-action]');
    if (navBtn) {
      const action = navBtn.dataset.pageAction;
      if (action === 'prev' && auditHistoryState.page > 1) auditHistoryState.page -= 1;
      else if (action === 'next' && auditHistoryState.page < totalPages) auditHistoryState.page += 1;
      else return;
      renderAuditHistoryFromState();
      scrollToAuditHistoryTop();
      return;
    }

    const pageBtn = e.target.closest('[data-page]');
    if (!pageBtn) return;
    const nextPage = Number(pageBtn.dataset.page);
    if (!Number.isFinite(nextPage) || nextPage === auditHistoryState.page) return;
    auditHistoryState.page = nextPage;
    renderAuditHistoryFromState();
    scrollToAuditHistoryTop();
  });

  if (typeof lucide !== 'undefined' && typeof lucide.createIcons === 'function') {
    lucide.createIcons({ root: section, attrs: { 'stroke-width': 1.75 } });
  }
}

function renderAuditHistoryFromState() {
  const container = $('#audit-history');
  if (!container) return;

  const state = auditHistoryState;
  const countEl = document.getElementById('audit-history-count');
  state.selectedAuditIds = pruneSelectedIds(
    state.selectedAuditIds,
    (state.audits || []).map((a) => a.auditId || a.id)
  );
  const sorted = getSortedAuditHistory(state.audits || [], state.sort);
  const totalPages = Math.max(1, Math.ceil(sorted.length / state.pageSize) || 1);
  if (state.page > totalPages) state.page = totalPages;
  if (state.page < 1) state.page = 1;

  const start = (state.page - 1) * state.pageSize;
  const pageItems = sorted.slice(start, start + state.pageSize);

  if (sorted.length === 0) {
    container.innerHTML = renderEmptyStateContainer({
      title: '삭제할 항목이 없거나 등록된 내역이 없습니다.',
      subtext: '상단 URL 진단창에서 사이트 진단을 실행하거나 새로운 프로젝트를 등록해보세요.',
      ctaHref: '/#diagnose',
      ctaLabel: '첫 프로젝트 진단 시작하기',
    });
    setResultCountText(countEl, '전체 0건');
    renderAuditHistoryPagination(state, 0);
    syncAuditBatchBar([]);
    return;
  }

  if (countEl) {
    const from = start + 1;
    const to = start + pageItems.length;
    setResultCountText(
      countEl,
      `전체 ${sorted.length}건 · ${from}–${to} 표시 · ${state.page}/${totalPages}페이지`
    );
  }

  container.innerHTML = `
    <table class="audit-table">
      <thead>
        <tr>
          <th class="audit-col-check"><span class="sr-only">선택</span></th>
          <th>대상 URL</th>
          <th>프로젝트</th>
          <th>상태</th>
          <th>점수</th>
          <th>일시</th>
          <th></th>
        </tr>
      </thead>
      <tbody>
        ${pageItems
          .map((a) => {
            const id = String(a.auditId || a.id || '');
            const selected = state.selectedAuditIds.map(String).includes(id);
            return `
          <tr class="${selected ? 'is-selected' : ''}" data-audit-id="${escapeHtml(id)}">
            <td class="audit-col-check">
              ${renderRdCheckbox({
                checked: selected,
                extraClass: 'audit-row-check',
                dataAttrs: `data-audit-id="${escapeHtml(id)}" data-role="audit-select"`,
                ariaLabel: `${a.targetUrl || '진단'} 선택`,
              })}
            </td>
            <td>${escapeHtml(a.targetUrl)}</td>
            <td>${escapeHtml(a.projectName || '—')}</td>
            <td><span class="status-pill ${a.status?.toLowerCase() || ''}">${escapeHtml(a.status)}</span></td>
            <td>${a.overallScore ?? '—'}</td>
            <td>${escapeHtml(a.createdAt || '')}</td>
            <td>${
              a.status === 'COMPLETED'
                ? `<a href="/dashboard.html?auditId=${encodeURIComponent(a.auditId)}">결과</a>`
                : '—'
            }</td>
          </tr>`;
          })
          .join('')}
      </tbody>
    </table>`;

  renderAuditHistoryPagination(state, sorted.length);
  syncAuditBatchBar(pageItems);
}

function renderAuditHistory(audits, { resetPage = true } = {}) {
  auditHistoryState.audits = audits || [];
  if (resetPage) auditHistoryState.page = 1;
  bindAuditHistoryControls();
  renderAuditHistoryFromState();
}

function closeAllCustomSelects(except = null) {
  document.querySelectorAll('.rd-select.is-open').forEach((wrap) => {
    if (except && wrap === except) return;
    wrap.classList.remove('is-open');
    const trigger = wrap.querySelector('.rd-select-trigger');
    trigger?.setAttribute('aria-expanded', 'false');
  });
}

function syncCustomSelectUI(select) {
  const wrap = select.closest('.rd-select');
  if (!wrap) return;
  const triggerLabel = wrap.querySelector('.rd-select-label');
  let selected = select.options[select.selectedIndex];
  // Ensure a visible default when nothing is selected yet
  if (!selected && select.options.length > 0) {
    select.selectedIndex = 0;
    selected = select.options[0];
  }
  if (triggerLabel) {
    triggerLabel.textContent = selected?.textContent?.trim() || select.options[0]?.textContent?.trim() || '선택';
  }
  wrap.querySelectorAll('.rd-select-option').forEach((btn) => {
    const selectedOpt = btn.dataset.value === select.value;
    btn.classList.toggle('is-selected', selectedOpt);
    btn.setAttribute('aria-selected', selectedOpt ? 'true' : 'false');
  });
}

function enhanceSelect(select) {
  if (!select || select.dataset.rdEnhanced === '1') return;
  if (select.multiple || select.size > 1) return;
  // Compact toolbar selects should stay native (avoid duplicate label/layout break).
  if (
    select.id === 'pf-page-size' ||
    select.id === 'audit-history-page-size' ||
    select.id === 'audit-history-sort' ||
    select.classList.contains('pf-page-size-select') ||
    select.classList.contains('pm-history-page-size') ||
    select.classList.contains('pm-history-sort') ||
    select.classList.contains('pm-history-select')
  ) {
    return;
  }

  select.dataset.rdEnhanced = '1';

  const wrap = document.createElement('div');
  wrap.className = 'rd-select';
  select.parentNode.insertBefore(wrap, select);
  wrap.appendChild(select);
  select.classList.add('rd-select-native');
  select.setAttribute('tabindex', '-1');

  const trigger = document.createElement('button');
  trigger.type = 'button';
  trigger.className = 'rd-select-trigger';
  trigger.setAttribute('aria-haspopup', 'listbox');
  trigger.setAttribute('aria-expanded', 'false');
  trigger.innerHTML = `
    <span class="rd-select-label"></span>
    <svg class="rd-select-caret" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <polyline points="6 9 12 15 18 9" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"></polyline>
    </svg>
  `;

  const menu = document.createElement('ul');
  menu.className = 'rd-select-menu';
  menu.setAttribute('role', 'listbox');

  const rebuildOptions = () => {
    menu.innerHTML = '';
    [...select.options].forEach((opt, index) => {
      const li = document.createElement('li');
      li.setAttribute('role', 'none');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'rd-select-option';
      btn.setAttribute('role', 'option');
      btn.dataset.value = opt.value;
      btn.dataset.index = String(index);
      btn.textContent = opt.textContent?.trim() || opt.value;
      if (opt.disabled) {
        btn.disabled = true;
        btn.style.opacity = '0.45';
      }
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        if (opt.disabled) return;
        select.value = opt.value;
        select.dispatchEvent(new Event('change', { bubbles: true }));
        syncCustomSelectUI(select);
        closeAllCustomSelects();
        trigger.focus();
      });
      li.appendChild(btn);
      menu.appendChild(li);
    });
    syncCustomSelectUI(select);
  };

  wrap.appendChild(trigger);
  wrap.appendChild(menu);
  rebuildOptions();

  trigger.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    const willOpen = !wrap.classList.contains('is-open');
    closeAllCustomSelects(willOpen ? wrap : null);
    wrap.classList.toggle('is-open', willOpen);
    trigger.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
    if (willOpen) {
      const selectedBtn = menu.querySelector('.rd-select-option.is-selected');
      selectedBtn?.focus();
    }
  });

  trigger.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (!wrap.classList.contains('is-open')) trigger.click();
    }
  });

  menu.addEventListener('keydown', (e) => {
    const options = [...menu.querySelectorAll('.rd-select-option:not(:disabled)')];
    const current = document.activeElement;
    const idx = options.indexOf(current);
    if (e.key === 'Escape') {
      e.preventDefault();
      closeAllCustomSelects();
      trigger.focus();
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      options[Math.min(options.length - 1, idx + 1)]?.focus();
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      options[Math.max(0, idx - 1)]?.focus();
    }
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      current?.click();
    }
  });

  select.addEventListener('change', () => syncCustomSelectUI(select));

  // Keep UI in sync if options are mutated later
  const observer = new MutationObserver(() => rebuildOptions());
  observer.observe(select, { childList: true, subtree: true, characterData: true });
}

function initCustomSelects() {
  document.querySelectorAll('select').forEach((select) => enhanceSelect(select));

  if (!document.body.dataset.rdSelectOutsideClose) {
    document.addEventListener('click', (e) => {
      if (e.target.closest('.rd-select')) return;
      closeAllCustomSelects();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') closeAllCustomSelects();
    });
    document.body.dataset.rdSelectOutsideClose = '1';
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

function syncThemeToggleUi(btn) {
  if (!btn) return;
  const isDark = isDarkModeActive();
  btn.setAttribute('aria-pressed', isDark ? 'true' : 'false');
  btn.setAttribute('aria-label', isDark ? '라이트 모드로 변경' : '다크 모드로 변경');
  btn.dataset.theme = isDark ? 'dark' : 'light';
}

function initThemeToggle() {
  const root = document.documentElement;
  applyTheme(getSavedTheme());

  const btn =
    document.getElementById('theme-toggle') ||
    document.getElementById('themeToggleBtn');
  if (!btn || btn.dataset.bound === '1') return;
  btn.dataset.bound = '1';

  syncThemeToggleUi(btn);

  btn.addEventListener('click', () => {
    const isDark = root.classList.toggle('dark');
    root.classList.toggle('dark-mode', isDark);
    root.classList.toggle('light-mode', !isDark);
    localStorage.setItem('theme', isDark ? 'dark' : 'light');
    localStorage.setItem('redue_theme', isDark ? 'dark' : 'light');
    localStorage.setItem('rd-theme', isDark ? 'dark' : 'light');
    syncThemeToggleUi(btn);
    setTimeout(() => {
      updateChartTheme(isLightModeActive());
    }, 50);
  });
}

// Apply saved theme as early as this script runs (reduces flash if head script missing).
applyTheme(getSavedTheme());

/** Real portfolio/diagnosis records only — no mock listings. */
let PORTFOLIO_DATA = [];

function getPortfolioById(id) {
  return getPortfolioData().find((item) => item.id === id) || null;
}

function portfolioStatusLabel(overall) {
  if (overall >= 99) return '💯 최우수';
  if (overall >= 97) return '⚡ 최적화 완료';
  return '🚀 고득점';
}

function destroyPortfolioModalChart() {
  if (pfModalRadarChart) {
    pfModalRadarChart.destroy();
    pfModalRadarChart = null;
  }
}

function renderPortfolioModalChart(item) {
  const canvas = document.getElementById('pf-modal-radar');
  if (!canvas || typeof Chart === 'undefined' || !item) return;

  destroyPortfolioModalChart();
  const theme = getSeoChartTheme();
  const values = [
    item.scores.seo,
    item.scores.performance,
    item.scores.schema,
    item.scores.accessibility,
    item.scores.geo,
  ];

  pfModalRadarChart = new Chart(canvas.getContext('2d'), {
    type: 'radar',
    data: {
      labels: ['SEO', '웹 성능', '스키마', '웹 접근성', 'GEO AI'],
      datasets: [
        {
          label: item.name,
          data: values,
          borderColor: '#7c5cfc',
          backgroundColor: 'rgba(124, 92, 252, 0.22)',
          pointBackgroundColor: '#93c5fd',
          pointBorderColor: '#fff',
          borderWidth: 2,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: true,
      plugins: {
        legend: { display: false },
      },
      scales: {
        r: {
          min: 0,
          max: 100,
          ticks: { display: false, backdropColor: 'transparent' },
          grid: { color: theme.grid },
          angleLines: { color: theme.angle },
          pointLabels: {
            color: theme.text,
            font: { size: 11, weight: '600' },
          },
        },
      },
    },
  });
}

function openPortfolioReportModal(item) {
  const modal = document.getElementById('portfolioReportModal');
  if (!modal || !item) return;

  const title = document.getElementById('pf-modal-title');
  const sub = document.getElementById('pf-modal-sub');
  const scoresEl = document.getElementById('pf-modal-scores');
  const schemaEl = document.getElementById('pf-modal-schema');
  const geoEl = document.getElementById('pf-modal-geo');

  if (title) title.textContent = `${item.name} 상세 점수표`;
  if (sub) {
    sub.textContent = `종합 점수 ${formatOverallScore(item.overall)} / 100 · ${item.richResults}`;
  }
  if (scoresEl) {
    scoresEl.innerHTML = [
      ['SEO(검색엔진 최적화)', item.scores.seo],
      ['웹 성능', item.scores.performance],
      ['스키마(구조화 데이터)', item.scores.schema],
      ['웹 접근성', item.scores.accessibility],
      ['GEO(AI 검색)', item.scores.geo],
      ['LCP', item.lcp],
      ['CLS', item.cls],
    ]
      .map(([label, value]) => `<li><span>${escapeHtml(label)}</span><strong>${escapeHtml(String(value))}</strong></li>`)
      .join('');
  }
  if (schemaEl) {
    schemaEl.innerHTML = (item.schemaLog || [])
      .map((line) => `<li class="is-pass">${escapeHtml(line)}</li>`)
      .join('');
  }
  if (geoEl) {
    geoEl.innerHTML = (item.geoStatus || [])
      .map((line) => `<li class="is-pass">${escapeHtml(line)}</li>`)
      .join('');
  }

  modal.hidden = false;
  document.body.classList.add('pf-modal-open');
  requestAnimationFrame(() => renderPortfolioModalChart(item));
}

function closePortfolioReportModal() {
  const modal = document.getElementById('portfolioReportModal');
  if (!modal) return;
  modal.hidden = true;
  document.body.classList.remove('pf-modal-open');
  destroyPortfolioModalChart();
}

/**
 * 도메인 기반 사이트 캡쳐 썸네일 URL을 결정한다.
 * DB에 thumbnailUrl이 있으면 그대로 사용하고, 없으면 Microlink 스크린샷 API로 폴백한다.
 *
 * 항상 http:// 로 캡쳐를 요청한다: 인증서가 만료/자체서명 등으로 깨진 사이트를 https로 요청하면
 * Microlink 헤드리스 브라우저가 "연결이 비공개로 설정되어 있지 않음" 경고 화면을 그대로 캡쳐해버린다.
 * http로 요청하면 (1) https가 정상인 사이트는 서버가 301로 리다이렉트해 그대로 정상 캡쳐되고,
 * (2) https 인증서만 깨진 사이트는 http에서 정상 페이지를 캡쳐할 수 있다.
 */
function getPortfolioThumbUrl(item) {
  const explicit = item?.thumbnailUrl || item?.thumbnail_url || item?.thumbnail;
  if (explicit) return explicit;
  const domain = hostFromUrl(item?.url);
  if (!domain || domain === 'site') return '';
  const target = `http://${domain}`;
  return `https://api.microlink.io/?url=${encodeURIComponent(target)}&screenshot=true&meta=false&embed=screenshot.url`;
}

function renderPortfolioThumb(item) {
  const thumbUrl = getPortfolioThumbUrl(item);
  const imgTag = thumbUrl
    ? `<img class="rd-portfolio-thumb-img" src="${escapeHtml(thumbUrl)}" alt="${escapeHtml(item.name)} 사이트 미리보기" loading="lazy" referrerpolicy="no-referrer" />`
    : '';
  return `
      <div class="rd-portfolio-thumb">
        <div class="rd-portfolio-thumb-media${thumbUrl ? '' : ' is-error'}">
          <div class="rd-portfolio-thumb-skeleton" aria-hidden="true"></div>
          ${imgTag}
          <div class="rd-portfolio-thumb-fallback" aria-hidden="true">
            <div class="rd-portfolio-thumb-browser">
              <div class="rd-portfolio-thumb-browser-bar">
                <span></span><span></span><span></span>
                <span class="rd-portfolio-thumb-browser-url"></span>
              </div>
              <div class="rd-portfolio-thumb-browser-body">
                <svg xmlns="http://www.w3.org/2000/svg" width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/></svg>
              </div>
            </div>
          </div>
          <a class="rd-portfolio-thumb-visit" href="${escapeHtml(item.url)}" target="_blank" rel="noopener noreferrer" aria-label="${escapeHtml(item.name)} 사이트 바로가기">
            <span>사이트 바로가기 ↗</span>
          </a>
        </div>
      </div>`;
}

function renderPortfolioRows(listEl, items) {
  if (!listEl) return;
  const data = Array.isArray(items) ? items : [];
  listEl.innerHTML = data
    .map((item) => {
      const overall = formatOverallScore(item.overall);
      const status = portfolioStatusLabel(item.overall);
      const category = normalizeProjectCategory(item.category);
      const categoryLabel = item.categoryLabel || getProjectCategoryLabel(category);
      return `
    <article class="rd-portfolio-row" data-category="${escapeHtml(category)}" data-id="${escapeHtml(item.id)}" tabindex="0" role="button" aria-label="${escapeHtml(item.name)} 상세 리포트 열기">
      ${renderPortfolioThumb(item)}
      <div class="rd-portfolio-row-left">
        <span class="rd-portfolio-cat ${categoryBadgeClass(category)}">[${escapeHtml(categoryLabel)}]</span>
        <div class="rd-portfolio-title-row">
          <h3>${escapeHtml(item.name)}</h3>
          <a class="rd-portfolio-link" href="${escapeHtml(item.url)}" target="_blank" rel="noopener noreferrer">URL ↗</a>
        </div>
        <div class="rd-portfolio-timeline">
          <div><em>요청일</em><strong>${escapeHtml(item.requestDate)}</strong></div>
          <div><em>완료일</em><strong>${escapeHtml(item.completeDate)}</strong><span>경과일: ${item.durationDays}일 소요</span></div>
        </div>
        <div class="rd-portfolio-tech">
          ${item.tech.map((tag) => `<span>${escapeHtml(tag)}</span>`).join('')}
        </div>
      </div>
      <div class="rd-portfolio-row-right">
        <div class="rd-portfolio-overall">
          <strong>${overall} <small>/ 100</small></strong>
          <em>${status}</em>
        </div>
        <div class="rd-portfolio-score-chips">
          <span>SEO ${item.scores.seo}</span>
          <span>웹 성능 ${item.scores.performance}</span>
          <span>스키마 ${item.scores.schema}</span>
          <span>웹 접근성 ${item.scores.accessibility}</span>
          <span>GEO AI ${item.scores.geo}</span>
        </div>
        <div class="rd-portfolio-metrics">
          <span>LCP ${escapeHtml(item.lcp)}</span>
          <span>CLS ${escapeHtml(item.cls)}</span>
          <span>${escapeHtml(item.richResults)}</span>
        </div>
        <button type="button" class="rd-btn-sm btn-view-report" data-report-id="${escapeHtml(item.id)}">상세 점수표 보기 🔍</button>
      </div>
    </article>`;
    })
    .join('');
}

function getFilteredPortfolioItems(state) {
  const query = String(state.search || '')
    .trim()
    .toLowerCase();
  const filter = normalizeProjectCategory(state.filter || 'ALL', { allowAll: true });

  return getPortfolioData().filter((item) => {
    const category = normalizeProjectCategory(item.category);
    const catOk = filter === 'ALL' || category === filter;
    if (!catOk) return false;
    if (!query) return true;
    const haystack = [
      item.name,
      item.categoryLabel || getProjectCategoryLabel(category),
      category,
      item.url,
      ...(item.tech || []),
    ]
      .join(' ')
      .toLowerCase();
    return haystack.includes(query);
  });
}

function buildPortfolioPageNumbers(current, total) {
  if (total <= 7) {
    return Array.from({ length: total }, (_, i) => i + 1);
  }
  const pages = new Set([1, total, current, current - 1, current + 1]);
  if (current <= 3) {
    pages.add(2);
    pages.add(3);
    pages.add(4);
  }
  if (current >= total - 2) {
    pages.add(total - 1);
    pages.add(total - 2);
    pages.add(total - 3);
  }
  const sorted = [...pages].filter((n) => n >= 1 && n <= total).sort((a, b) => a - b);
  const result = [];
  sorted.forEach((n, idx) => {
    if (idx > 0 && n - sorted[idx - 1] > 1) result.push('…');
    result.push(n);
  });
  return result;
}

function renderPortfolioPagination(paginationEl, state, totalItems) {
  if (!paginationEl) return;
  const totalPages = Math.max(1, Math.ceil(totalItems / state.pageSize));
  if (totalItems === 0) {
    paginationEl.innerHTML = '';
    paginationEl.hidden = true;
    return;
  }
  paginationEl.hidden = false;

  const pages = buildPortfolioPageNumbers(state.page, totalPages);
  const pageButtons = pages
    .map((page) => {
      if (page === '…') {
        return `<span class="pf-page-ellipsis" aria-hidden="true">…</span>`;
      }
      const current = page === state.page;
      return `<button type="button" class="pf-page-btn${current ? ' is-active' : ''}" data-page="${page}" aria-label="${page}페이지"${current ? ' aria-current="page"' : ''}>${page}</button>`;
    })
    .join('');

  paginationEl.innerHTML = `
    <button type="button" class="pf-page-btn pf-page-nav" data-page-action="prev" ${state.page <= 1 ? 'disabled' : ''} aria-label="이전 페이지">
      <svg class="pf-page-nav-icon" xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="15 18 9 12 15 6"/></svg>
      <span>이전</span>
    </button>
    <div class="pf-page-numbers">${pageButtons}</div>
    <button type="button" class="pf-page-btn pf-page-nav" data-page-action="next" ${state.page >= totalPages ? 'disabled' : ''} aria-label="다음 페이지">
      <span>다음</span>
      <svg class="pf-page-nav-icon" xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 18 15 12 9 6"/></svg>
    </button>
  `;
}

function initPortfolioPage() {
  checkApiHealth();

  const list = document.getElementById('pf-list');
  const filters = document.getElementById('pf-filters');
  const empty = document.getElementById('pf-empty');
  const pagination = document.getElementById('pf-pagination');
  const resultCount = document.getElementById('pf-result-count');
  const pageSizeSelect = document.getElementById('pf-page-size');
  const searchInput = document.getElementById('pf-search');
  const modal = document.getElementById('portfolioReportModal');
  if (!list || !filters) return;

  const state = {
    filter: 'ALL',
    search: '',
    page: 1,
    pageSize: Number(pageSizeSelect?.value) || 5,
  };

  const render = () => {
    PORTFOLIO_DATA = getPortfolioData();
    const filtered = getFilteredPortfolioItems(state);
    const totalPages = Math.max(1, Math.ceil(filtered.length / state.pageSize) || 1);
    if (state.page > totalPages) state.page = totalPages;
    if (state.page < 1) state.page = 1;

    const start = (state.page - 1) * state.pageSize;
    const pageItems = filtered.slice(start, start + state.pageSize);

    if (!filtered.length) {
      list.innerHTML = '';
      if (empty) {
        empty.classList.remove('hidden');
        const hasDiagnoses = getRealProjectData().length > 0;
        empty.innerHTML = renderEmptyStateContainer({
          title: hasDiagnoses
            ? '현재 등록된 포트폴리오 항목이 없습니다.'
            : '등록되거나 최근 진단된 실제 프로젝트 내역이 없습니다.',
          subtext: hasDiagnoses
            ? '프로젝트 관리에서 포트폴리오 노출을 ON으로 설정해보세요.'
            : '상단 URL 진단창에서 사이트 진단을 실행하거나 새로운 프로젝트를 등록해보세요.',
          ctaHref: hasDiagnoses ? '/project.html' : '/#diagnose',
          ctaLabel: hasDiagnoses ? '프로젝트 관리에서 설정하기' : '첫 프로젝트 진단 시작하기',
        });
      }
    } else {
      if (empty) {
        empty.classList.add('hidden');
        empty.innerHTML = '';
      }
      renderPortfolioRows(list, pageItems);
    }

    renderPortfolioPagination(pagination, state, filtered.length);

    if (resultCount) {
      if (filtered.length === 0) {
        setResultCountText(resultCount, '실제 진단 결과 0건');
      } else {
        const from = start + 1;
        const to = start + pageItems.length;
        setResultCountText(
          resultCount,
          `전체 ${filtered.length}건 · ${from}–${to} 표시 · ${state.page}/${totalPages}페이지`
        );
      }
    }
  };

  syncRealDiagnosesFromApi().finally(() => render());

  filters.addEventListener('click', (e) => {
    const btn = e.target.closest('.pf-filter');
    if (!btn) return;
    filters.querySelectorAll('.pf-filter').forEach((el) => {
      const active = el === btn;
      el.classList.toggle('is-active', active);
      el.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    state.filter = normalizeProjectCategory(btn.dataset.filter || 'ALL', { allowAll: true });
    state.page = 1;
    render();
  });

  pageSizeSelect?.addEventListener('change', () => {
    const next = Number(pageSizeSelect.value) || 5;
    state.pageSize = next;
    state.page = 1;
    render();
  });

  let searchTimer = null;
  searchInput?.addEventListener('input', () => {
    window.clearTimeout(searchTimer);
    searchTimer = window.setTimeout(() => {
      state.search = searchInput.value || '';
      state.page = 1;
      render();
    }, 180);
  });

  pagination?.addEventListener('click', (e) => {
    const filtered = getFilteredPortfolioItems(state);
    const totalPages = Math.max(1, Math.ceil(filtered.length / state.pageSize) || 1);
    const navBtn = e.target.closest('[data-page-action]');
    if (navBtn) {
      const action = navBtn.dataset.pageAction;
      if (action === 'prev' && state.page > 1) state.page -= 1;
      if (action === 'next' && state.page < totalPages) state.page += 1;
      render();
      list.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
    const pageBtn = e.target.closest('[data-page]');
    if (!pageBtn) return;
    const nextPage = Number(pageBtn.dataset.page);
    if (!Number.isFinite(nextPage) || nextPage === state.page) return;
    state.page = nextPage;
    render();
    list.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  const openById = (id) => {
    const item = getPortfolioById(id);
    if (item) openPortfolioReportModal(item);
  };

  list.addEventListener('click', (e) => {
    const link = e.target.closest('a.rd-portfolio-link');
    if (link) {
      e.stopPropagation();
      return;
    }
    const visitLink = e.target.closest('a.rd-portfolio-thumb-visit');
    if (visitLink) {
      e.stopPropagation();
      return;
    }
    const reportBtn = e.target.closest('.btn-view-report');
    if (reportBtn) {
      e.stopPropagation();
      openById(reportBtn.dataset.reportId);
      return;
    }
    const row = e.target.closest('.rd-portfolio-row');
    if (row) openById(row.dataset.id);
  });

  /** 썸네일 로딩/실패 상태를 스켈레톤 ↔ 이미지 ↔ 폴백 그래픽으로 전환한다 (이벤트 위임, 캡처 단계) */
  list.addEventListener(
    'load',
    (e) => {
      if (!e.target.classList || !e.target.classList.contains('rd-portfolio-thumb-img')) return;
      const media = e.target.closest('.rd-portfolio-thumb-media');
      if (media) media.classList.add('is-loaded');
    },
    true
  );

  list.addEventListener(
    'error',
    (e) => {
      if (!e.target.classList || !e.target.classList.contains('rd-portfolio-thumb-img')) return;
      const media = e.target.closest('.rd-portfolio-thumb-media');
      if (media) media.classList.add('is-error');
    },
    true
  );

  list.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const row = e.target.closest('.rd-portfolio-row');
    if (!row) return;
    e.preventDefault();
    openById(row.dataset.id);
  });

  modal?.addEventListener('click', (e) => {
    if (e.target.closest('[data-pf-close]')) closePortfolioReportModal();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && modal && !modal.hidden) closePortfolioReportModal();
  });

  render();
}

function initAboutGuidePage() {
  checkApiHealth();

  const fadeEls = document.querySelectorAll('.rd-fade-up');
  if (!fadeEls.length) return;

  if (!('IntersectionObserver' in window)) {
    fadeEls.forEach((el) => el.classList.add('is-in'));
    return;
  }

  const observer = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry, i) => {
        if (!entry.isIntersecting) return;
        const el = entry.target;
        const delay = Number(el.dataset.stagger || 0);
        window.setTimeout(() => el.classList.add('is-in'), delay);
        observer.unobserve(el);
      });
    },
    { threshold: 0.12, rootMargin: '0px 0px -8% 0px' }
  );

  fadeEls.forEach((el, index) => {
    el.dataset.stagger = String((index % 6) * 60);
    observer.observe(el);
  });
}

function initApp() {
  const page = document.body.dataset.page;

  if (page === 'index') {
    initIndexPage();
  } else if (page === 'dashboard') {
    initDashboardPage();
  } else if (page === 'project') {
    initProjectPage();
  } else if (page === 'about-guide') {
    initAboutGuidePage();
  } else if (page === 'portfolio') {
    initPortfolioPage();
  } else if (page === 'services') {
    checkApiHealth();
  }

  initCustomSelects();
  initThemeToggle();
}

document.addEventListener('DOMContentLoaded', initApp);

window.showToast = showToast;
window.copyCode = function copyCode(elementId) {
  const el = document.getElementById(elementId);
  if (!el) return;
  navigator.clipboard.writeText(el.textContent || '').then(() => {
    showToast('복사 완료!');
  });
};
