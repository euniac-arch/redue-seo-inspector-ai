const fs = require('fs');
const {
  upsertSeoHeadHtml,
  buildUnifiedSchemaGraph,
} = require('../src/engines/seoHeadRewriter');
const { injectSeoSchemaCode } = require('../src/engines/domInjector');
const { buildFallbackHtmlSchemaSnippet } = require('../src/engines/patchGenerator');

const meta = {
  origin: 'http://euniac.mycafe24.com',
  name: 'euniac',
  title: 'euniac',
  description:
    'euniac 공식 쇼핑몰입니다. 고품질 상품 라인업과 신속한 배송 서비스, 신규 회원 전용 특별 혜택을 지금 만나보세요.',
  image: 'http://euniac.mycafe24.com/web/upload/og_image.png',
  canonical: 'http://euniac.mycafe24.com',
  logo: 'http://euniac.mycafe24.com/web/upload/logo.png',
};

const html = `<html><head>
<meta name="description" content="old short">
<link rel="canonical" href="/relative">
<meta property="og:title" content="old">
<meta property="og:description" content="old">
<meta property="og:image" content="/web/a.png">
<meta property="og:url" content="http://euniac.mycafe24.com">
<script type="application/ld+json">{"@type":"Organization"}</script>
<script type="application/ld+json">{"@type":"WebSite"}</script>
</head><body></body></html>`;

const schema = buildUnifiedSchemaGraph({
  origin: meta.origin,
  name: meta.name,
  description: 'euniac 공식 쇼핑몰 - 고품질 상품 및 다양한 혜택 제공',
  logoPath: meta.logo,
});

const r = upsertSeoHeadHtml(html, meta, schema);
const c = r.content;
console.log('upsert', {
  changed: r.changed,
  desc: [...c.matchAll(/name="description"/gi)].length,
  canon: [...c.matchAll(/rel="canonical"/gi)].length,
  ld: [...c.matchAll(/application\/ld\+json/gi)].length,
  tw: [...c.matchAll(/twitter:card/gi)].length,
  hasId: /redue-schema-jsonld/.test(c),
  graph: /@graph/.test(c),
});

const r2 = upsertSeoHeadHtml(c, meta, schema);
console.log('re-upsert ld', [...r2.content.matchAll(/application\/ld\+json/gi)].length);

const fb = buildFallbackHtmlSchemaSnippet({
  targetUrl: 'http://euniac.mycafe24.com/',
  parsed: {
    title: 'euniac',
    description: meta.description,
    openGraph: { siteName: 'euniac' },
  },
});
console.log('fallback scripts', [...fb.matchAll(/ld\+json/g)].length);

const dirty = fs.readFileSync(
  'storage/backups/euniac.mycafe24.com_20260808_033818/head.sub.php',
  'utf8'
);
const issues = [
  { code: 'SCHEMA_MISSING', severity: 'FAIL' },
  { code: 'META_DESC_LENGTH_SUBOPTIMAL', severity: 'WARNING' },
  { code: 'TWITTER_CARD_MISSING', severity: 'WARNING' },
];
const inj = injectSeoSchemaCode(
  dirty,
  'head.sub.php',
  issues,
  {
    targetUrl: 'http://euniac.mycafe24.com/',
    parsed: {
      title: 'euniac',
      description: meta.description,
      openGraph: {
        siteName: 'euniac',
        image: 'http://euniac.mycafe24.com/web/upload/og_image.png',
      },
    },
  },
  'Cafe24'
);
const m = inj.modifiedContent;
console.log('php inject', {
  changed: inj.changed,
  ld: [...m.matchAll(/ld\+json/gi)].length,
  headGuard: (m.match(/REDUE_SEO_HEAD_INJECTED/g) || []).length,
  smarty: /\{\$/.test(m),
});

const head = fs.readFileSync(
  'storage/uploads/euniac_seo_patch_diagnosis_20260808/gnuboard_sources/head.sub.php',
  'utf8'
);
console.log('head.sub', {
  descEchoes: [...head.matchAll(/name="description"/g)].length,
  ld: [...head.matchAll(/ld\+json/g)].length,
  graph: /@graph/.test(head),
  beforeHeadClose: head.indexOf('redue-schema-jsonld') < head.indexOf('</head>'),
  descLen: [...meta.description].length,
});
