/**
 * CMS별 SEO 수정 코드 자동 생성 엔진
 * Cafe24, 그누보드, Next.js, WordPress, React, Laravel + 범용 마스터 블록
 */

const { buildMasterInjectionBlock, buildUniversalPhpMasterBlock } = require('./universalMasterInjector');

const CMS_TARGETS = {
  Cafe24: { file: 'layout/basic/header.html', injection: 'HEAD_TOP', fallback: 'layout/basic/layout.html' },
  Gnuboard: { file: 'theme/{theme}/head.sub.php', injection: 'HEAD_BOTTOM', fallback: 'head.php' },
  WordPress: { file: 'wp-content/themes/{theme}/functions.php', injection: 'HOOK', fallback: 'header.php' },
  'Next.js': { file: 'app/layout.tsx', injection: 'HEAD_BOTTOM', fallback: 'pages/_document.tsx' },
  React: { file: 'public/index.html', injection: 'HEAD_TOP' },
  Laravel: { file: 'resources/views/layouts/app.blade.php', injection: 'HEAD_BOTTOM' },
  PHP: { file: 'header.php', injection: 'HEAD_BOTTOM', fallback: 'index.php' },
  HTML: { file: 'index.html', injection: 'HEAD_TOP' },
  UNKNOWN: { file: 'index.html', injection: 'HEAD_TOP' },
};

function escapeForJs(str) {
  return String(str || '')
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'")
    .replace(/\n/g, ' ');
}

function escapeForPhp(str) {
  return String(str || '').replace(/'/g, "\\'");
}

function buildOrganizationSchema(data) {
  const hostname = safeHostname(data.targetUrl);
  return {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    name: data.siteName || data.title || hostname,
    url: data.targetUrl,
  };
}

function safeHostname(url) {
  try {
    return new URL(url).hostname;
  } catch {
    return 'example.com';
  }
}

function resolveOrigin(url) {
  try {
    const u = new URL(url);
    return u.origin;
  } catch {
    return '';
  }
}

/** Unicode-aware length (한글 1자 = 1) */
function charLen(str) {
  return [...String(str || '')].length;
}

/**
 * Meta description을 80~160자로 확장/보정
 */
function expandMetaDescription(data = {}) {
  const brand = String(data.siteName || safeHostname(data.targetUrl) || '공식 사이트').trim();
  const title = String(data.title || brand).trim();
  let desc = String(data.description || '').trim();

  if (charLen(desc) >= 80 && charLen(desc) <= 160) return desc;

  if (!desc || charLen(desc) < 80) {
    desc = `${title} — ${brand} 공식 웹사이트입니다. 핵심 서비스와 최신 정보를 한곳에서 확인하고, 검색·공유에 최적화된 콘텐츠를 지금 바로 만나보세요.`;
  }

  // 짧은 브랜드명 등으로 80자 미만이면 CTA 문장 보강
  const fillers = [
    ' 빠르고 정확한 안내로 필요한 정보를 쉽게 찾을 수 있습니다.',
    ' 모바일과 PC에서 동일한 품질의 이용 경험을 제공합니다.',
  ];
  let fi = 0;
  while (charLen(desc) < 80 && fi < fillers.length) {
    desc += fillers[fi++];
  }
  if (charLen(desc) < 80) {
    desc = `${desc} ${brand}과 함께하세요.`.trim();
  }

  if (charLen(desc) > 160) {
    desc = [...desc].slice(0, 157).join('') + '...';
  }
  return desc;
}

/** 상대경로(/web/...) → 절대 URL */
function toAbsoluteUrl(urlOrPath, baseUrl) {
  const raw = String(urlOrPath || '').trim();
  const origin = resolveOrigin(baseUrl);
  if (!raw) return origin ? `${origin}/og-image.png` : '';
  if (/^https?:\/\//i.test(raw)) return raw;
  try {
    return new URL(raw, baseUrl || (origin ? `${origin}/` : 'https://example.com/')).href;
  } catch {
    if (!origin) return raw;
    return origin + (raw.startsWith('/') ? raw : `/${raw}`);
  }
}

function enrichPayload(data = {}) {
  const targetUrl = data.targetUrl || '';
  const origin = resolveOrigin(targetUrl);
  const title = String(data.title || data.siteName || safeHostname(targetUrl)).trim();
  const description = expandMetaDescription(data);
  const ogImage = toAbsoluteUrl(
    data.ogImage || data.openGraphImage || data.image || '/web/upload/og_image.png',
    targetUrl || (origin ? `${origin}/` : '')
  );
  return {
    ...data,
    targetUrl,
    origin,
    title,
    description,
    siteName: data.siteName || safeHostname(targetUrl),
    ogImage,
  };
}

/** Gnuboard/PHP — 서브페이지·게시판·상품 동적 메타 + 통합 @graph 마스터 블록 */
function buildGnuboardUniversalMetaBlock(data) {
  return buildUniversalPhpMasterBlock(enrichPayload(data));
}

function generateCafe24Snippet(issueCode, data) {
  const d = enrichPayload(data);
  const desc = escapeForJs(d.description);
  const title = escapeForJs(d.title);
  const absImage = escapeForJs(d.ogImage);
  const absUrl = escapeForJs(d.targetUrl || d.origin || '');

  switch (issueCode) {
    case 'CANONICAL_MISSING':
    case 'CANONICAL_RELATIVE_PATH':
    case 'CANONICAL_CROSS_DOMAIN':
    case 'CANONICAL_DUPLICATED':
      // 깨진 {$shop.getdomain} 대신 Shop 객체 + 감사 URL 폴백
      return `<!-- REDUE SEO Inspector AI: Cafe24 Canonical -->
<link rel="canonical" href="{if $Shop.getDomain}https://{$Shop.getDomain}{$Shop.getRequestUri}{else}${absUrl}{/if}" />`;

    case 'META_DESC_MISSING':
    case 'META_DESC_LENGTH_SUBOPTIMAL':
      return `<!-- REDUE SEO Inspector AI: Cafe24 Meta Description -->
<meta name="description" content="{if $page_description}{$page_description|escape}{else}${desc}{/if}" />`;

    case 'TITLE_MISSING':
    case 'TITLE_LENGTH_SUBOPTIMAL':
      return `<!-- REDUE SEO Inspector AI: Cafe24 Title -->
<title>{$page_title|default:$shop_name|escape}</title>`;

    case 'OG_INCOMPLETE':
    case 'OG_COMPLETE':
      // og:image는 상대경로 금지 — 감사 도메인 절대 URL(+ Smarty 도메인 접두) 보장
      return `<!-- REDUE SEO Inspector AI: Cafe24 OpenGraph -->
<meta property="og:title" content="{if $page_title}{$page_title|escape}{else}${title}{/if}" />
<meta property="og:description" content="{if $page_description}{$page_description|escape}{else}${desc}{/if}" />
<meta property="og:image" content="${absImage}" />
<meta property="og:url" content="{if $Shop.getDomain}https://{$Shop.getDomain}{$Shop.getRequestUri}{else}${absUrl}{/if}" />
<meta property="og:type" content="website" />`;

    case 'TWITTER_CARD_MISSING':
      return `<!-- REDUE SEO Inspector AI: Cafe24 Twitter Card -->
<meta name="twitter:card" content="summary_large_image" />
<meta name="twitter:title" content="{if $page_title}{$page_title|escape}{else}${title}{/if}" />
<meta name="twitter:description" content="{if $page_description}{$page_description|escape}{else}${desc}{/if}" />
<meta name="twitter:image" content="${absImage}" />`;

    case 'SCHEMA_MISSING':
    case 'SCHEMA_TYPE_UNSUPPORTED':
      return `<!-- REDUE SEO Inspector AI: Cafe24 Unified Schema (@graph) -->
<script type="application/ld+json" id="redue-schema-jsonld">
{
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "WebSite",
      "@id": "{if $Shop.getDomain}https://{$Shop.getDomain}{else}${escapeForJs(d.origin || absUrl)}{/if}/#website",
      "url": "{if $Shop.getDomain}https://{$Shop.getDomain}{else}${escapeForJs(d.origin || absUrl)}{/if}",
      "name": "{if $Shop.getDomain}{$Shop.getDomain}{else}${escapeForJs(d.siteName || d.title)}{/if}",
      "description": "${desc}",
      "inLanguage": "ko-KR"
    },
    {
      "@type": "Organization",
      "@id": "{if $Shop.getDomain}https://{$Shop.getDomain}{else}${escapeForJs(d.origin || absUrl)}{/if}/#organization",
      "name": "{if $Shop.getDomain}{$Shop.getDomain}{else}${escapeForJs(d.siteName || d.title)}{/if}",
      "url": "{if $Shop.getDomain}https://{$Shop.getDomain}{else}${escapeForJs(d.origin || absUrl)}{/if}",
      "logo": "{if $Shop.getDomain}https://{$Shop.getDomain}/web/upload/logo.png{else}${escapeForJs(toAbsoluteUrl('/web/upload/logo.png', d.targetUrl || d.origin))}{/if}"
    },
    {
      "@type": "BreadcrumbList",
      "@id": "{if $Shop.getDomain}https://{$Shop.getDomain}{else}${escapeForJs(d.origin || absUrl)}{/if}/#breadcrumb",
      "itemListElement": [
        {
          "@type": "ListItem",
          "position": 1,
          "name": "홈",
          "item": "{if $Shop.getDomain}https://{$Shop.getDomain}{else}${escapeForJs(d.origin || absUrl)}{/if}"
        }
      ]
    }
  ]
}
</script>`;

    case 'GPTBOT_BLOCKED':
      return `# robots.txt — 전체 허용 (FTP 루트 업로드)
User-agent: *
Allow: /

Sitemap: ${d.origin || 'https://example.com'}/sitemap.xml`;

    default:
      // 메타/스키마 일괄 — Cafe24 마스터 블록
      return buildMasterInjectionBlock('cafe24', enrichPayload(data)).code;
  }
}

function generateGnuboardSnippet(issueCode, data) {
  const d = enrichPayload(data);
  const title = escapeForPhp(d.title);
  const desc = escapeForPhp(d.description);

  switch (issueCode) {
    case 'CANONICAL_MISSING':
    case 'CANONICAL_RELATIVE_PATH':
    case 'CANONICAL_DUPLICATED':
    case 'CANONICAL_CROSS_DOMAIN':
    case 'META_DESC_MISSING':
    case 'META_DESC_LENGTH_SUBOPTIMAL':
    case 'OG_INCOMPLETE':
    case 'OG_COMPLETE':
    case 'TWITTER_CARD_MISSING':
      return buildGnuboardUniversalMetaBlock(d);

    case 'TITLE_MISSING':
    case 'TITLE_LENGTH_SUBOPTIMAL':
      return `<?php
// REDUE SEO Inspector AI: Gnuboard Title
echo '<title>${title}</title>' . "\\n";
?>`;

    case 'SCHEMA_MISSING':
    case 'SCHEMA_TYPE_UNSUPPORTED':
      return buildGnuboardUniversalMetaBlock(d);

    case 'H1_MISSING':
      return `<!-- REDUE SEO Inspector AI: Gnuboard H1 -->
<!-- 해당 페이지 템플릿에 페이지 제목 H1 태그 1개를 추가하세요 -->
<h1 class="redue-page-title"><?php echo get_text($g5['title']); ?></h1>`;

    default:
      // 안내 전용 — 자동 주입 대상 아님
      return '';
  }
}

function generateNextJsSnippet(issueCode, data) {
  const d = enrichPayload(data);
  switch (issueCode) {
    case 'H1_MISSING':
      return `// Next.js App Router — app/page.tsx (안내: 기존 페이지 컴포넌트의 H1만 확인)
// DO NOT REPLACE FILE — 기존 Import/컴포넌트/UI를 유지한 채 H1만 보강하세요.
export default function Page() {
  return (
    <main>
      <h1>${escapeForJs(d.title)}</h1>
    </main>
  );
}`;

    default:
      // 전체 layout 더미 파일 반환 금지 — 패처가 기존 layout.tsx에 수술적으로 병합한다.
      return `/* REDUE_NEXT_SEO_INJECT
 * DO NOT REPLACE FILE.
 * Preserve all existing imports, RootLayout/component JSX, providers, i18n, auth, styles.
 * Only merge: export const metadata (canonical/openGraph/twitter) +
 * <Script id="redue-schema-jsonld" type="application/ld+json" ... />
 * title=${escapeForJs(d.title)}
 * description=${escapeForJs(d.description)}
 * url=${escapeForJs(d.targetUrl)}
 */`;
  }
}

function generateWordPressSnippet(issueCode, data) {
  const d = enrichPayload(data);
  switch (issueCode) {
    case 'CANONICAL_MISSING':
    case 'CANONICAL_RELATIVE_PATH':
    case 'CANONICAL_DUPLICATED':
    case 'CANONICAL_CROSS_DOMAIN':
    case 'META_DESC_MISSING':
    case 'META_DESC_LENGTH_SUBOPTIMAL':
    case 'OG_INCOMPLETE':
    case 'OG_COMPLETE':
    case 'TWITTER_CARD_MISSING':
    case 'SCHEMA_MISSING':
    case 'SCHEMA_TYPE_UNSUPPORTED':
    case 'SCHEMA_JSON_PARSE_ERROR':
    case 'TITLE_MISSING':
    case 'TITLE_LENGTH_SUBOPTIMAL':
      return buildMasterInjectionBlock('wordpress', d).code;

    case 'H1_MISSING':
      return `<!-- REDUE: WordPress H1 — 테마 템플릿에 the_title() H1 1개 유지 -->
<h1 class="entry-title"><?php the_title(); ?></h1>`;

    default:
      return buildMasterInjectionBlock('wordpress', d).code;
  }
}

function generateReactSnippet(issueCode, data) {
  const title = escapeForJs(data.title || '페이지 제목');
  const desc = escapeForJs(data.description || '페이지 설명');
  const url = escapeForJs(data.targetUrl);

  switch (issueCode) {
    case 'CANONICAL_MISSING':
    case 'META_DESC_MISSING':
    case 'OG_INCOMPLETE':
    case 'TITLE_MISSING':
      return `// React — react-helmet-async 사용 (public/index.html 또는 App.jsx)
import { Helmet } from 'react-helmet-async';

export function SeoHead() {
  return (
    <Helmet>
      <title>${title}</title>
      <meta name="description" content="${desc}" />
      <link rel="canonical" href="${url}" />
      <meta property="og:title" content="${title}" />
      <meta property="og:description" content="${desc}" />
      <meta property="og:url" content="${url}" />
    </Helmet>
  );
}`;

    case 'SCHEMA_MISSING':
      return `// React — JSON-LD Schema
const orgSchema = ${JSON.stringify(buildOrganizationSchema(data), null, 2)};

export function JsonLdSchema() {
  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: JSON.stringify(orgSchema) }}
    />
  );
}`;

    default:
      return `<!-- React SPA — public/index.html <head> 내부 -->
<title>${title}</title>
<meta name="description" content="${desc}" />
<link rel="canonical" href="${url}" />`;
  }
}

function generateLaravelSnippet(issueCode, data) {
  const title = escapeForJs(data.title || '페이지 제목');
  const desc = escapeForJs(data.description || '페이지 설명');
  const url = escapeForJs(data.targetUrl);

  switch (issueCode) {
    case 'CANONICAL_MISSING':
    case 'META_DESC_MISSING':
    case 'OG_INCOMPLETE':
    case 'TITLE_MISSING':
      return `{{-- Laravel — resources/views/layouts/app.blade.php --}}
@section('meta')
  <title>${title}</title>
  <meta name="description" content="${desc}" />
  <link rel="canonical" href="${url}" />
  <meta property="og:title" content="${title}" />
  <meta property="og:description" content="${desc}" />
  <meta property="og:url" content="${url}" />
@endsection`;

    case 'SCHEMA_MISSING':
      return `@push('head')
<script type="application/ld+json">
${JSON.stringify(buildOrganizationSchema(data), null, 2)}
</script>
@endpush`;

    default:
      return `{{-- Laravel — ${issueCode} 수정 --}}
{{-- layouts/app.blade.php 의 <head> 섹션에 SEO 메타태그 추가 --}}`;
  }
}

function generatePhpGenericSnippet(issueCode, data) {
  return buildMasterInjectionBlock('php', enrichPayload(data)).code;
}

function generateHtmlGenericSnippet(issueCode, data) {
  return buildMasterInjectionBlock('html', enrichPayload(data)).code;
}

const CMS_GENERATORS = {
  cafe24: generateCafe24Snippet,
  gnuboard: generateGnuboardSnippet,
  nextjs: generateNextJsSnippet,
  wordpress: generateWordPressSnippet,
  react: generateReactSnippet,
  laravel: generateLaravelSnippet,
  php: generatePhpGenericSnippet,
  html: generateHtmlGenericSnippet,
};

function normalizeCmsType(cmsType) {
  const map = {
    Cafe24: 'cafe24',
    cafe24: 'cafe24',
    Gnuboard: 'gnuboard',
    gnuboard: 'gnuboard',
    'Next.js': 'nextjs',
    NextJS: 'nextjs',
    nextjs: 'nextjs',
    WordPress: 'wordpress',
    wordpress: 'wordpress',
    React: 'react',
    react: 'react',
    Laravel: 'laravel',
    laravel: 'laravel',
    PHP: 'php',
    php: 'php',
    HTML: 'html',
    html: 'html',
    UNKNOWN: 'unknown',
    unknown: 'unknown',
  };
  return map[cmsType] || String(cmsType || 'unknown').toLowerCase().replace(/\s+/g, '') || 'unknown';
}

function buildPayloadData(auditContext) {
  const parsed = auditContext.parsed || {};
  const targetUrl = auditContext.targetUrl || parsed.url || '';
  const base = {
    targetUrl,
    title: parsed.title || '',
    description: parsed.description || '',
    siteName: parsed.openGraph?.siteName || safeHostname(targetUrl),
    ogImage: parsed.openGraph?.image || '',
    openGraphImage: parsed.openGraph?.image || '',
    schema: buildOrganizationSchema({
      targetUrl,
      title: parsed.title,
      siteName: parsed.openGraph?.siteName,
    }),
  };
  return enrichPayload(base);
}

function resolveCmsTarget(cmsType) {
  if (CMS_TARGETS[cmsType]) return CMS_TARGETS[cmsType];
  const key = normalizeCmsType(cmsType);
  const byKey = {
    cafe24: CMS_TARGETS.Cafe24,
    gnuboard: CMS_TARGETS.Gnuboard,
    nextjs: CMS_TARGETS['Next.js'],
    wordpress: CMS_TARGETS.WordPress,
    react: CMS_TARGETS.React,
    laravel: CMS_TARGETS.Laravel,
    php: CMS_TARGETS.PHP,
    html: CMS_TARGETS.HTML,
  };
  return byKey[key] || CMS_TARGETS.UNKNOWN;
}

function generateCmsCode(issueCode, cmsType, payloadData) {
  let key = normalizeCmsType(cmsType);
  // unknown → PHP 범용 마스터로 폴백 (자동 감지 전 안전망)
  if (key === 'unknown' || !CMS_GENERATORS[key]) {
    key = 'php';
  }

  const generator = CMS_GENERATORS[key];
  const code = generator(issueCode, payloadData);
  const target = resolveCmsTarget(key === 'php' && normalizeCmsType(cmsType) === 'unknown' ? 'PHP' : cmsType);

  return {
    cmsType: cmsType || 'PHP',
    targetFileName: target.file,
    injectionMethod: target.injection,
    generatedCode: code,
    explanation: `${key} 마스터 레이아웃 주입 코드 (${target.file} · ${target.injection})`,
  };
}

function generateAllCmsCodes(issueCode, payloadData) {
  const result = {};
  for (const [key, generator] of Object.entries(CMS_GENERATORS)) {
    result[key] = generator(issueCode, payloadData);
  }
  return result;
}

function attachCmsCodesToIssues(issues, auditContext, preferredCmsType = 'UNKNOWN') {
  const payload = buildPayloadData(auditContext);
  const preferred = normalizeCmsType(preferredCmsType);

  return issues.map((issue) => {
    if (issue.severity === 'PASS') return issue;

    const allCodes = generateAllCmsCodes(issue.code, payload);
    const primary = generateCmsCode(issue.code, preferredCmsType, payload);

    return {
      ...issue,
      cmsCode: allCodes,
      cmsCodePrimary: {
        cms: preferred,
        ...primary,
      },
    };
  });
}

module.exports = {
  generateCmsCode,
  generateAllCmsCodes,
  attachCmsCodesToIssues,
  buildPayloadData,
  normalizeCmsType,
  resolveCmsTarget,
  expandMetaDescription,
  toAbsoluteUrl,
  enrichPayload,
  buildGnuboardUniversalMetaBlock,
  CMS_TARGETS,
};
