/**
 * 프로젝트 업종 카테고리 표준 정의
 * MEDICAL | CORPORATE | COMMERCE | PUBLIC | SOLUTIONS (+ ALL for filters)
 */

const PROJECT_CATEGORY_LABELS = {
  MEDICAL: '의료/병원',
  CORPORATE: '기업/브랜드',
  COMMERCE: '쇼핑몰/EC',
  PUBLIC: '관공서/교육',
  SOLUTIONS: 'AI/웹솔루션',
};

const PROJECT_CATEGORY_CODES = Object.keys(PROJECT_CATEGORY_LABELS);

/** 기존 미지정 데이터 / 자동 생성 프로젝트 Fallback */
const DEFAULT_PROJECT_CATEGORY = 'SOLUTIONS';

/** UI·쿼리 호환용 레거시 키 → 표준 코드 */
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
  if (LEGACY_CATEGORY_MAP[raw.toLowerCase()]) {
    return LEGACY_CATEGORY_MAP[raw.toLowerCase()];
  }
  return DEFAULT_PROJECT_CATEGORY;
}

function getProjectCategoryLabel(code) {
  const normalized = normalizeProjectCategory(code);
  return PROJECT_CATEGORY_LABELS[normalized] || PROJECT_CATEGORY_LABELS[DEFAULT_PROJECT_CATEGORY];
}

function isValidProjectCategory(value) {
  if (value == null || value === '') return false;
  const upper = String(value).trim().toUpperCase();
  return Boolean(PROJECT_CATEGORY_LABELS[upper]);
}

module.exports = {
  PROJECT_CATEGORY_LABELS,
  PROJECT_CATEGORY_CODES,
  DEFAULT_PROJECT_CATEGORY,
  LEGACY_CATEGORY_MAP,
  normalizeProjectCategory,
  getProjectCategoryLabel,
  isValidProjectCategory,
};
