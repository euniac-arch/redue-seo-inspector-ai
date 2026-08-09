const cheerio = require('cheerio');
const axios = require('axios');
const https = require('https');
const { XMLParser } = require('fast-xml-parser');
const { randomUUID } = require('crypto');

const SUPPORTED_SCHEMA_TYPES = [
  'Organization',
  'WebSite',
  'Product',
  'Offer',
  'FAQPage',
  'BreadcrumbList',
  'Article',
  'NewsArticle',
  'Review',
  'AggregateRating',
  'VideoObject',
  'ImageObject',
  'LocalBusiness',
  'Service',
];

const SCHEMA_REQUIRED_FIELDS = {
  Organization: ['name', 'url'],
  WebSite: ['name', 'url'],
  Product: ['name', 'description'],
  FAQPage: ['mainEntity'],
  BreadcrumbList: ['itemListElement'],
  Article: ['headline', 'datePublished'],
  NewsArticle: ['headline', 'datePublished'],
  LocalBusiness: ['name', 'address'],
  Service: ['name', 'description'],
};

const CATEGORY_WEIGHTS = {
  Security: 0.15,
  Meta: 0.25,
  Schema: 0.2,
  Performance: 0.2,
  GEO: 0.2,
};

function createIssue({ category, code, severity, title, description, impactReason, suggestedFix, weight = 1 }) {
  return {
    id: `iss_${randomUUID().slice(0, 8)}`,
    category,
    code,
    severity,
    title,
    description: description || '',
    impactReason: impactReason || '',
    suggestedFix: suggestedFix || '',
    weight,
  };
}

function isValidUrl(input) {
  try {
    const parsed = new URL(input);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function normalizeUrl(input) {
  const trimmed = input.trim();
  if (!/^https?:\/\//i.test(trimmed)) {
    return `https://${trimmed}`;
  }
  return trimmed;
}

async function fetchWithPlaywright(url) {
  const { launchBrowser } = require('../utils/playwrightLauncher');
  const { browser } = await launchBrowser();
  try {
    const page = await browser.newPage({
      userAgent: 'REDUE-SEO-Inspector/1.0 (+https://redue.ai)',
    });

    await page.addInitScript(() => {
      window.__redueCwv = { lcp: null, cls: null };
      try {
        new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            if (entry.entryType === 'largest-contentful-paint') {
              window.__redueCwv.lcp = entry.startTime;
            }
            if (entry.entryType === 'layout-shift' && !entry.hadRecentInput) {
              window.__redueCwv.cls = (window.__redueCwv.cls || 0) + entry.value;
            }
          }
        }).observe({ type: 'largest-contentful-paint', buffered: true });
        new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            if (entry.entryType === 'layout-shift' && !entry.hadRecentInput) {
              window.__redueCwv.cls = (window.__redueCwv.cls || 0) + entry.value;
            }
          }
        }).observe({ type: 'layout-shift', buffered: true });
      } catch {
        // PerformanceObserver may be unavailable in some contexts
      }
    });

    const response = await page.goto(url, {
      waitUntil: 'domcontentloaded',
      timeout: 30000,
    });

    await page.waitForTimeout(1500);

    const html = await page.content();
    const finalUrl = page.url();
    // PerformanceObserver 누락 시 getEntriesByType으로 fallback
    const cwvMetrics = await page.evaluate(() => {
      const metrics = window.__redueCwv || { lcp: null, cls: null };
      try {
        if (metrics.lcp == null) {
          const paints = performance.getEntriesByType('largest-contentful-paint');
          if (paints.length) {
            metrics.lcp = paints[paints.length - 1].startTime;
          }
        }
        if (metrics.cls == null) {
          const shifts = performance.getEntriesByType('layout-shift');
          if (shifts.length) {
            let cls = 0;
            for (const entry of shifts) {
              if (!entry.hadRecentInput) cls += entry.value;
            }
            metrics.cls = cls;
          }
        }
      } catch {
        // performance timeline API unavailable
      }
      return metrics;
    });

    return {
      html,
      finalUrl,
      status: response?.status() ?? 0,
      headers: response?.headers() ?? {},
      cwvMetrics,
      method: 'playwright',
    };
  } finally {
    await browser.close();
  }
}

async function fetchWithAxios(url) {
  const response = await axios.get(url, {
    timeout: 20000,
    maxRedirects: 5,
    validateStatus: () => true,
    headers: {
      'User-Agent': 'REDUE-SEO-Inspector/1.0 (+https://redue.ai)',
      Accept: 'text/html,application/xhtml+xml',
    },
  });

  return {
    html: typeof response.data === 'string' ? response.data : '',
    finalUrl: response.request?.res?.responseUrl || url,
    status: response.status,
    headers: response.headers,
    cwvMetrics: {},
    method: 'axios',
  };
}

async function crawlPage(url) {
  try {
    return await fetchWithPlaywright(url);
  } catch (err) {
    return fetchWithAxios(url);
  }
}

function extractPageData(html, pageUrl) {
  const $ = cheerio.load(html);

  const title = $('title').first().text().trim();
  const description = $('meta[name="description"]').attr('content')?.trim() || '';
  const canonicalLinks = $('head link[rel="canonical"]')
    .map((_, el) => $(el).attr('href')?.trim())
    .get()
    .filter(Boolean);

  const headings = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'].flatMap((tag) =>
    $(tag)
      .map((_, el) => ({ tag, text: $(el).text().trim() }))
      .get()
  );

  const openGraph = {
    title: $('meta[property="og:title"]').attr('content')?.trim() || '',
    description: $('meta[property="og:description"]').attr('content')?.trim() || '',
    image: $('meta[property="og:image"]').attr('content')?.trim() || '',
    url: $('meta[property="og:url"]').attr('content')?.trim() || '',
    type: $('meta[property="og:type"]').attr('content')?.trim() || '',
    siteName: $('meta[property="og:site_name"]').attr('content')?.trim() || '',
  };

  const twitter = {
    card: $('meta[name="twitter:card"]').attr('content')?.trim() || '',
    title: $('meta[name="twitter:title"]').attr('content')?.trim() || '',
    description: $('meta[name="twitter:description"]').attr('content')?.trim() || '',
    image: $('meta[name="twitter:image"]').attr('content')?.trim() || '',
  };

  const schemas = [];
  $('script[type="application/ld+json"]').each((_, el) => {
    const raw = $(el).html()?.trim();
    if (!raw) return;
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        schemas.push(...parsed);
      } else if (parsed['@graph']) {
        schemas.push(...parsed['@graph']);
      } else {
        schemas.push(parsed);
      }
    } catch {
      schemas.push({ _parseError: true, raw: raw.slice(0, 200) });
    }
  });

  return {
    url: pageUrl,
    title,
    description,
    canonical: canonicalLinks,
    headings,
    openGraph,
    twitter,
    schemas,
    h1Count: $('h1').length,
    htmlLength: html.length,
  };
}

function auditHttpsProtocol(url) {
  const issues = [];
  const parsed = new URL(url);

  if (parsed.protocol !== 'https:') {
    issues.push(
      createIssue({
        category: 'Security',
        code: 'NOT_HTTPS',
        severity: 'FAIL',
        title: 'HTTPS 미사용',
        description: '페이지가 HTTP 프로토콜로 제공되고 있습니다.',
        impactReason: '검색엔진 및 브라우저가 비보안 사이트로 분류할 수 있습니다.',
        suggestedFix: 'SSL 인증서를 적용하고 301 리다이렉트로 HTTPS를 강제하세요.',
      })
    );
  } else {
    issues.push(
      createIssue({
        category: 'Security',
        code: 'HTTPS_ENABLED',
        severity: 'PASS',
        title: 'HTTPS 사용',
        description: '페이지가 HTTPS로 제공됩니다.',
      })
    );
  }

  return issues;
}

function auditSslCertificate(url) {
  return new Promise((resolve) => {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:') {
      resolve([]);
      return;
    }

    const req = https.request(
      { host: parsed.hostname, port: 443, method: 'HEAD', timeout: 10000 },
      (res) => {
        const cert = res.socket.getPeerCertificate();
        const hsts = res.headers['strict-transport-security'];
        const issues = [];

        if (!cert || Object.keys(cert).length === 0) {
          issues.push(
            createIssue({
              category: 'Security',
              code: 'SSL_CERT_MISSING',
              severity: 'FAIL',
              title: 'SSL 인증서 없음',
              description: '유효한 SSL 인증서를 확인할 수 없습니다.',
            })
          );
        } else {
          const validTo = new Date(cert.valid_to);
          const daysLeft = Math.floor((validTo - Date.now()) / (1000 * 60 * 60 * 24));

          if (daysLeft < 0) {
            issues.push(
              createIssue({
                category: 'Security',
                code: 'SSL_CERT_EXPIRED',
                severity: 'FAIL',
                title: 'SSL 인증서 만료',
                description: `인증서가 만료되었습니다. (만료일: ${cert.valid_to})`,
              })
            );
          } else if (daysLeft < 30) {
            issues.push(
              createIssue({
                category: 'Security',
                code: 'SSL_CERT_EXPIRING',
                severity: 'WARNING',
                title: 'SSL 인증서 만료 임박',
                description: `인증서 만료까지 ${daysLeft}일 남았습니다.`,
              })
            );
          } else {
            issues.push(
              createIssue({
                category: 'Security',
                code: 'SSL_CERT_VALID',
                severity: 'PASS',
                title: 'SSL 인증서 유효',
                description: `인증서가 유효합니다. (만료까지 ${daysLeft}일)`,
              })
            );
          }
        }

        if (hsts) {
          issues.push(
            createIssue({
              category: 'Security',
              code: 'HSTS_ENABLED',
              severity: 'PASS',
              title: 'HSTS 헤더 설정됨',
              description: 'Strict-Transport-Security 헤더가 설정되어 있습니다.',
            })
          );
        } else {
          issues.push(
            createIssue({
              category: 'Security',
              code: 'HSTS_MISSING',
              severity: 'WARNING',
              title: 'HSTS 헤더 미설정',
              description: 'Strict-Transport-Security 헤더가 없습니다.',
              suggestedFix: '서버에 HSTS 헤더를 추가하여 HTTPS 연결을 강화하세요.',
            })
          );
        }

        resolve(issues);
      }
    );

    req.on('error', () => {
      resolve([
        createIssue({
          category: 'Security',
          code: 'SSL_CHECK_ERROR',
          severity: 'WARNING',
          title: 'SSL 검사 실패',
          description: 'SSL 인증서 검사 중 오류가 발생했습니다.',
        }),
      ]);
    });

    req.on('timeout', () => {
      req.destroy();
      resolve([
        createIssue({
          category: 'Security',
          code: 'SSL_CHECK_TIMEOUT',
          severity: 'WARNING',
          title: 'SSL 검사 시간 초과',
          description: 'SSL 인증서 검사가 시간 초과되었습니다.',
        }),
      ]);
    });

    req.end();
  });
}

function auditMetaAndHeadings(pageData) {
  const issues = [];
  const { title, description, h1Count, headings } = pageData;

  if (!title) {
    issues.push(
      createIssue({
        category: 'Meta',
        code: 'TITLE_MISSING',
        severity: 'FAIL',
        title: 'Title 태그 없음',
        description: '<title> 태그가 존재하지 않습니다.',
        suggestedFix: '페이지 주제를 설명하는 고유한 title 태그를 추가하세요.',
      })
    );
  } else if (title.length < 10 || title.length > 70) {
    issues.push(
      createIssue({
        category: 'Meta',
        code: 'TITLE_LENGTH_SUBOPTIMAL',
        severity: 'WARNING',
        title: 'Title 길이 최적화 필요',
        description: `Title 길이: ${title.length}자 (권장 30~60자)`,
      })
    );
  } else {
    issues.push(
      createIssue({
        category: 'Meta',
        code: 'TITLE_OK',
        severity: 'PASS',
        title: 'Title 태그 적정',
        description: `Title: "${title.slice(0, 60)}${title.length > 60 ? '...' : ''}"`,
      })
    );
  }

  if (!description) {
    issues.push(
      createIssue({
        category: 'Meta',
        code: 'META_DESC_MISSING',
        severity: 'FAIL',
        title: 'Meta Description 없음',
        description: 'meta description 태그가 없습니다.',
        suggestedFix: '80~160자 분량의 meta description을 추가하세요.',
      })
    );
  } else if (description.length < 50 || description.length > 170) {
    issues.push(
      createIssue({
        category: 'Meta',
        code: 'META_DESC_LENGTH_SUBOPTIMAL',
        severity: 'WARNING',
        title: 'Meta Description 길이 최적화 필요',
        description: `Description 길이: ${description.length}자 (권장 80~160자)`,
      })
    );
  } else {
    issues.push(
      createIssue({
        category: 'Meta',
        code: 'META_DESC_OK',
        severity: 'PASS',
        title: 'Meta Description 적정',
        description: `Description 길이: ${description.length}자`,
      })
    );
  }

  if (h1Count === 0) {
    issues.push(
      createIssue({
        category: 'Meta',
        code: 'H1_MISSING',
        severity: 'FAIL',
        title: 'H1 태그 없음',
        description: '페이지에 H1 태그가 없습니다.',
        suggestedFix: '페이지 주제를 나타내는 H1 태그를 1개 추가하세요.',
      })
    );
  } else if (h1Count > 1) {
    issues.push(
      createIssue({
        category: 'Meta',
        code: 'H1_MULTIPLE',
        severity: 'WARNING',
        title: 'H1 태그 중복',
        description: `H1 태그가 ${h1Count}개 존재합니다. (권장: 1개)`,
      })
    );
  } else {
    issues.push(
      createIssue({
        category: 'Meta',
        code: 'H1_OK',
        severity: 'PASS',
        title: 'H1 태그 적정',
        description: 'H1 태그가 1개 존재합니다.',
      })
    );
  }

  const levels = headings.map((h) => Number(h.tag.replace('h', '')));
  for (let i = 1; i < levels.length; i += 1) {
    if (levels[i] - levels[i - 1] > 1) {
      issues.push(
        createIssue({
          category: 'Meta',
          code: 'HEADING_LEVEL_SKIPPED',
          severity: 'WARNING',
          title: 'Heading 계층 구조 건너뜀',
          description: `H${levels[i - 1]} 다음에 H${levels[i]}가 사용되었습니다.`,
        })
      );
      break;
    }
  }

  return issues;
}

function auditCanonical(pageData, currentUrl) {
  const issues = [];
  const { canonical } = pageData;

  if (canonical.length === 0) {
    issues.push(
      createIssue({
        category: 'Meta',
        code: 'CANONICAL_MISSING',
        severity: 'FAIL',
        title: 'Canonical 태그 없음',
        description: 'link rel="canonical" 태그가 존재하지 않습니다.',
        suggestedFix: '<link rel="canonical" href="절대URL"> 태그를 head에 추가하세요.',
      })
    );
    return issues;
  }

  if (canonical.length > 1) {
    issues.push(
      createIssue({
        category: 'Meta',
        code: 'CANONICAL_DUPLICATED',
        severity: 'FAIL',
        title: 'Canonical 태그 중복',
        description: `Canonical 태그가 ${canonical.length}개 존재합니다.`,
      })
    );
    return issues;
  }

  const href = canonical[0];
  if (!/^https?:\/\//i.test(href)) {
    issues.push(
      createIssue({
        category: 'Meta',
        code: 'CANONICAL_RELATIVE_PATH',
        severity: 'WARNING',
        title: 'Canonical 상대 경로',
        description: `Canonical이 상대 경로입니다: ${href}`,
        suggestedFix: '프로토콜을 포함한 절대 URL을 사용하세요.',
      })
    );
  } else {
    issues.push(
      createIssue({
        category: 'Meta',
        code: 'CANONICAL_OK',
        severity: 'PASS',
        title: 'Canonical 태그 설정됨',
        description: `Canonical URL: ${href}`,
      })
    );
  }

  try {
    const canonicalHost = new URL(href).hostname.replace(/^www\./, '');
    const currentHost = new URL(currentUrl).hostname.replace(/^www\./, '');
    if (canonicalHost !== currentHost) {
      issues.push(
        createIssue({
          category: 'Meta',
          code: 'CANONICAL_CROSS_DOMAIN',
          severity: 'WARNING',
          title: 'Canonical 도메인 불일치',
          description: `현재 URL(${currentHost})과 Canonical(${canonicalHost}) 도메인이 다릅니다.`,
        })
      );
    }
  } catch {
    // ignore invalid canonical URL parsing
  }

  return issues;
}

function auditOpenGraph(pageData) {
  const issues = [];
  const { openGraph, twitter } = pageData;
  const missing = [];

  if (!openGraph.title) missing.push('og:title');
  if (!openGraph.description) missing.push('og:description');
  if (!openGraph.image) missing.push('og:image');
  if (!openGraph.url) missing.push('og:url');

  if (missing.length > 0) {
    issues.push(
      createIssue({
        category: 'Meta',
        code: 'OG_INCOMPLETE',
        severity: 'WARNING',
        title: 'OpenGraph 메타 불완전',
        description: `누락된 태그: ${missing.join(', ')}`,
        suggestedFix: 'og:title, og:description, og:image, og:url 태그를 추가하세요.',
      })
    );
  } else {
    const imageIsAbsolute = /^https?:\/\//i.test(openGraph.image);
    issues.push(
      createIssue({
        category: 'Meta',
        code: 'OG_COMPLETE',
        severity: imageIsAbsolute ? 'PASS' : 'WARNING',
        title: imageIsAbsolute ? 'OpenGraph 메타 완비' : 'OpenGraph 이미지 URL 확인 필요',
        description: imageIsAbsolute
          ? '필수 OpenGraph 태그가 모두 설정되어 있습니다.'
          : 'og:image가 절대 URL(https://)이 아닙니다.',
      })
    );
  }

  if (!twitter.card) {
    issues.push(
      createIssue({
        category: 'Meta',
        code: 'TWITTER_CARD_MISSING',
        severity: 'WARNING',
        title: 'Twitter Card 없음',
        description: 'twitter:card 메타 태그가 없습니다.',
      })
    );
  }

  return issues;
}

function getSchemaType(schema) {
  const type = schema['@type'];
  if (Array.isArray(type)) return type[0];
  return type;
}

function auditSchemaJsonLd(pageData) {
  const issues = [];
  const validSchemas = pageData.schemas.filter((s) => !s._parseError);
  const parseErrors = pageData.schemas.filter((s) => s._parseError);

  if (parseErrors.length > 0) {
    issues.push(
      createIssue({
        category: 'Schema',
        code: 'SCHEMA_JSON_PARSE_ERROR',
        severity: 'FAIL',
        title: 'JSON-LD 구문 오류',
        description: `${parseErrors.length}개의 JSON-LD 블록 파싱에 실패했습니다.`,
      })
    );
  }

  if (validSchemas.length === 0) {
    issues.push(
      createIssue({
        category: 'Schema',
        code: 'SCHEMA_MISSING',
        severity: 'FAIL',
        title: 'JSON-LD 구조화 데이터 없음',
        description: 'application/ld+json 스크립트가 존재하지 않습니다.',
        suggestedFix: 'Organization, Product, FAQPage 등 Schema.org JSON-LD를 추가하세요.',
      })
    );
    return issues;
  }

  const types = validSchemas.map(getSchemaType).filter(Boolean);
  const supportedFound = types.filter((t) =>
    SUPPORTED_SCHEMA_TYPES.some((st) => t === st || t?.includes?.(st))
  );

  issues.push(
    createIssue({
      category: 'Schema',
      code: 'SCHEMA_FOUND',
      severity: 'PASS',
      title: 'JSON-LD 구조화 데이터 발견',
      description: `${validSchemas.length}개 블록, 타입: ${types.join(', ') || 'Unknown'}`,
    })
  );

  if (supportedFound.length === 0) {
    issues.push(
      createIssue({
        category: 'Schema',
        code: 'SCHEMA_TYPE_UNSUPPORTED',
        severity: 'WARNING',
        title: '지원 Schema 타입 미발견',
        description: `발견된 타입: ${types.join(', ') || '없음'}`,
      })
    );
  }

  for (const schema of validSchemas) {
    const type = getSchemaType(schema);
    if (!type || !SCHEMA_REQUIRED_FIELDS[type]) continue;

    const missingFields = SCHEMA_REQUIRED_FIELDS[type].filter((field) => {
      const value = schema[field];
      return value === undefined || value === null || value === '';
    });

    if (missingFields.length > 0) {
      issues.push(
        createIssue({
          category: 'Schema',
          code: `SCHEMA_${type.toUpperCase()}_INCOMPLETE`,
          severity: 'WARNING',
          title: `${type} Schema 필수 필드 누락`,
          description: `누락 필드: ${missingFields.join(', ')}`,
        })
      );
    }
  }

  return issues;
}

async function auditRobotsTxt(baseUrl) {
  const robotsUrl = new URL('/robots.txt', baseUrl).href;

  try {
    const res = await axios.get(robotsUrl, {
      timeout: 8000,
      validateStatus: () => true,
      headers: { 'User-Agent': 'REDUE-SEO-Inspector/1.0' },
    });

    if (res.status !== 200) {
      return {
        issues: [
          createIssue({
            category: 'Meta',
            code: 'ROBOTS_NOT_FOUND',
            severity: 'WARNING',
            title: 'robots.txt 접근 불가',
            description: `robots.txt 응답 코드: ${res.status}`,
          }),
        ],
        sitemapUrl: new URL('/sitemap.xml', baseUrl).href,
      };
    }

    const content = String(res.data);
    const hasSitemap = /sitemap:/i.test(content);
    const blocksGptBot = /User-agent:\s*GPTBot[\s\S]*?Disallow:\s*\//i.test(content);
    const blocksCss = /Disallow:\s*\/\*\.css/i.test(content);

    const issues = [
      createIssue({
        category: 'Meta',
        code: 'ROBOTS_ACCESSIBLE',
        severity: 'PASS',
        title: 'robots.txt 접근 가능',
        description: 'robots.txt 파일이 정상적으로 응답합니다.',
      }),
    ];

    if (!hasSitemap) {
      issues.push(
        createIssue({
          category: 'Meta',
          code: 'ROBOTS_SITEMAP_MISSING',
          severity: 'WARNING',
          title: 'robots.txt Sitemap 지시어 없음',
          description: 'robots.txt에 Sitemap: 지시어가 없습니다.',
        })
      );
    }

    if (blocksCss) {
      issues.push(
        createIssue({
          category: 'Meta',
          code: 'ROBOTS_BLOCKS_STATIC',
          severity: 'WARNING',
          title: 'robots.txt CSS/JS 차단',
          description: '정적 자원(CSS) 크롤링이 차단되어 렌더링에 영향을 줄 수 있습니다.',
        })
      );
    }

    if (blocksGptBot) {
      issues.push(
        createIssue({
          category: 'GEO',
          code: 'GPTBOT_BLOCKED',
          severity: 'WARNING',
          title: 'GPTBot 크롤링 차단',
          description: 'robots.txt에서 GPTBot 접근이 차단되어 있습니다.',
        })
      );
    }

    return { issues, sitemapUrl: extractSitemapUrl(content, baseUrl) };
  } catch {
    return {
      issues: [
        createIssue({
          category: 'Meta',
          code: 'ROBOTS_FETCH_ERROR',
          severity: 'WARNING',
          title: 'robots.txt 조회 실패',
          description: 'robots.txt 파일을 가져올 수 없습니다.',
        }),
      ],
      sitemapUrl: new URL('/sitemap.xml', baseUrl).href,
    };
  }
}

function extractSitemapUrl(robotsContent, baseUrl) {
  const match = robotsContent.match(/^Sitemap:\s*(.+)$/im);
  if (match) return match[1].trim();
  return new URL('/sitemap.xml', baseUrl).href;
}

async function auditSitemap(sitemapUrl) {
  try {
    const res = await axios.get(sitemapUrl, {
      timeout: 8000,
      validateStatus: () => true,
      headers: { Accept: 'application/xml,text/xml' },
    });

    if (res.status !== 200) {
      return [
        createIssue({
          category: 'Meta',
          code: 'SITEMAP_NOT_FOUND',
          severity: 'WARNING',
          title: 'sitemap.xml 접근 불가',
          description: `sitemap 응답 코드: ${res.status}`,
        }),
      ];
    }

    const parser = new XMLParser({ ignoreAttributes: false });
    const jsonObj = parser.parse(String(res.data));

    if (!jsonObj.urlset && !jsonObj.sitemapindex) {
      return [
        createIssue({
          category: 'Meta',
          code: 'INVALID_SITEMAP_XML',
          severity: 'FAIL',
          title: '유효하지 않은 sitemap.xml',
          description: '표준 urlset 또는 sitemapindex 구조가 아닙니다.',
        }),
      ];
    }

    let urlCount = 0;
    if (jsonObj.urlset?.url) {
      urlCount = Array.isArray(jsonObj.urlset.url) ? jsonObj.urlset.url.length : 1;
    }

    const issues = [
      createIssue({
        category: 'Meta',
        code: 'SITEMAP_VALID',
        severity: 'PASS',
        title: 'sitemap.xml 유효',
        description: `타입: ${jsonObj.urlset ? 'URLSET' : 'INDEX'}${urlCount ? `, URL ${urlCount}개` : ''}`,
      }),
    ];

    if (urlCount > 50000) {
      issues.push(
        createIssue({
          category: 'Meta',
          code: 'SITEMAP_URL_LIMIT',
          severity: 'WARNING',
          title: 'sitemap URL 수 초과',
          description: `URL ${urlCount}개 (권장 최대 50,000개)`,
        })
      );
    }

    return issues;
  } catch {
    return [
      createIssue({
        category: 'Meta',
        code: 'SITEMAP_FETCH_ERROR',
        severity: 'WARNING',
        title: 'sitemap.xml 조회 실패',
        description: 'sitemap.xml 파일을 가져올 수 없습니다.',
      }),
    ];
  }
}

function auditCoreWebVitals(cwvMetrics) {
  const issues = [];
  const { lcp, cls } = cwvMetrics || {};

  if (lcp == null) {
    issues.push(
      createIssue({
        category: 'Performance',
        code: 'LCP_NOT_MEASURED',
        severity: 'WARNING',
        title: 'LCP 측정 불가',
        description: 'Largest Contentful Paint를 측정하지 못했습니다.',
      })
    );
  } else if (lcp <= 2500) {
    issues.push(
      createIssue({
        category: 'Performance',
        code: 'LCP_GOOD',
        severity: 'PASS',
        title: 'LCP 양호',
        description: `LCP: ${Math.round(lcp)}ms (기준 ≤ 2500ms)`,
      })
    );
  } else if (lcp <= 4000) {
    issues.push(
      createIssue({
        category: 'Performance',
        code: 'LCP_NEEDS_IMPROVEMENT',
        severity: 'WARNING',
        title: 'LCP 개선 필요',
        description: `LCP: ${Math.round(lcp)}ms (기준 ≤ 2500ms)`,
      })
    );
  } else {
    issues.push(
      createIssue({
        category: 'Performance',
        code: 'LCP_POOR',
        severity: 'FAIL',
        title: 'LCP 불량',
        description: `LCP: ${Math.round(lcp)}ms (기준 ≤ 2500ms)`,
      })
    );
  }

  if (cls != null) {
    if (cls <= 0.1) {
      issues.push(
        createIssue({
          category: 'Performance',
          code: 'CLS_GOOD',
          severity: 'PASS',
          title: 'CLS 양호',
          description: `CLS: ${cls.toFixed(3)} (기준 ≤ 0.1)`,
        })
      );
    } else if (cls <= 0.25) {
      issues.push(
        createIssue({
          category: 'Performance',
          code: 'CLS_NEEDS_IMPROVEMENT',
          severity: 'WARNING',
          title: 'CLS 개선 필요',
          description: `CLS: ${cls.toFixed(3)} (기준 ≤ 0.1)`,
        })
      );
    } else {
      issues.push(
        createIssue({
          category: 'Performance',
          code: 'CLS_POOR',
          severity: 'FAIL',
          title: 'CLS 불량',
          description: `CLS: ${cls.toFixed(3)} (기준 ≤ 0.1)`,
        })
      );
    }
  }

  return issues;
}

function severityToScore(severity) {
  if (severity === 'PASS') return 1.0;
  if (severity === 'WARNING') return 0.5;
  return 0.0;
}

function calculateCategoryScores(issues) {
  const categories = ['Security', 'Meta', 'Schema', 'Performance', 'GEO'];
  const scores = {};

  for (const category of categories) {
    const categoryIssues = issues.filter((i) => i.category === category);
    if (categoryIssues.length === 0) {
      scores[category] = category === 'GEO' ? 50 : 100;
      continue;
    }

    const totalWeight = categoryIssues.reduce((sum, i) => sum + (i.weight || 1), 0);
    const weighted = categoryIssues.reduce(
      (sum, i) => sum + (i.weight || 1) * severityToScore(i.severity),
      0
    );
    scores[category] = Math.round((weighted / totalWeight) * 100);
  }

  const overall = Math.round(
    scores.Security * CATEGORY_WEIGHTS.Security +
      scores.Meta * CATEGORY_WEIGHTS.Meta +
      scores.Schema * CATEGORY_WEIGHTS.Schema +
      scores.Performance * CATEGORY_WEIGHTS.Performance +
      scores.GEO * CATEGORY_WEIGHTS.GEO
  );

  return {
    overall,
    security: scores.Security,
    meta: scores.Meta,
    schema: scores.Schema,
    performance: scores.Performance,
    aiVisibility: scores.GEO,
  };
}

async function runSeoAudit(inputUrl, onProgress = () => {}) {
  if (!isValidUrl(normalizeUrl(inputUrl))) {
    const err = new Error('유효한 HTTP/HTTPS URL 형식이 아닙니다.');
    err.code = 'INVALID_URL_FORMAT';
    err.status = 400;
    throw err;
  }

  const url = normalizeUrl(inputUrl);
  onProgress(5, 'URL 유효성 검사 완료');

  onProgress(15, 'Target URL HTML 및 메타 데이터 크롤링 중...');
  const crawlResult = await crawlPage(url);
  onProgress(30, `페이지 수집 완료 (${crawlResult.method})`);

  onProgress(40, 'Meta, Canonical, OpenGraph 파싱 중...');
  const pageData = extractPageData(crawlResult.html, crawlResult.finalUrl);

  onProgress(50, 'JSON-LD 구조화 데이터 분석 중...');
  const allIssues = [];

  allIssues.push(...auditHttpsProtocol(crawlResult.finalUrl));
  allIssues.push(...auditMetaAndHeadings(pageData));
  allIssues.push(...auditCanonical(pageData, crawlResult.finalUrl));
  allIssues.push(...auditOpenGraph(pageData));
  allIssues.push(...auditSchemaJsonLd(pageData));

  onProgress(65, 'HTTPS/SSL 및 robots.txt 검사 중...');
  allIssues.push(...(await auditSslCertificate(crawlResult.finalUrl)));

  const robotsResult = await auditRobotsTxt(crawlResult.finalUrl);
  allIssues.push(...robotsResult.issues);

  onProgress(75, 'sitemap.xml 검증 중...');
  allIssues.push(...(await auditSitemap(robotsResult.sitemapUrl)));

  onProgress(85, 'Core Web Vitals 측정 중...');
  allIssues.push(...auditCoreWebVitals(crawlResult.cwvMetrics));

  onProgress(95, '점수 산출 및 이슈 매핑 중...');
  const scores = calculateCategoryScores(allIssues);

  const actionableIssues = allIssues.filter((i) => i.severity !== 'PASS');

  onProgress(100, '진단 완료!');

  return {
    targetUrl: crawlResult.finalUrl,
    requestedUrl: url,
    httpStatus: crawlResult.status,
    crawlMethod: crawlResult.method,
    scores,
    issues: allIssues,
    actionableIssues,
    parsed: pageData,
    raw: {
      headers: crawlResult.headers,
      cwvMetrics: crawlResult.cwvMetrics,
      htmlLength: crawlResult.html.length,
    },
  };
}

module.exports = {
  runSeoAudit,
  isValidUrl,
  normalizeUrl,
  crawlPage,
  extractPageData,
};
