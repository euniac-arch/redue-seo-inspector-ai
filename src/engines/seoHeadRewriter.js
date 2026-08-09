/**
 * SEO <head> rewriter — upsert meta tags + single unified JSON-LD (@graph)
 * Prevents duplicate description / canonical / og:* / twitter:* / ld+json on re-inject.
 */

const cheerio = require('cheerio');

const SCHEMA_SCRIPT_ID = 'redue-schema-jsonld';
const VALIDATED_SCHEMA_SCRIPT_ID = 'redue-jsonld-schema';
const MARKER_START = '<!-- REDUE SEO Inspector AI Auto-Fix Start -->';
const MARKER_END = '<!-- REDUE SEO Inspector AI Auto-Fix End -->';

function safeOrigin(url, preferHttp = false) {
  try {
    const u = new URL(url.includes('://') ? url : `https://${url}`);
    if (preferHttp) u.protocol = 'http:';
    return u.origin;
  } catch {
    return preferHttp ? 'http://example.com' : 'https://example.com';
  }
}

function siteLabel(name, url) {
  const n = String(name || '').trim();
  if (n) return n;
  try {
    return new URL(url).hostname.replace(/^www\./i, '');
  } catch {
    return 'Site';
  }
}

/**
 * Build one Schema.org @graph document (WebSite + Organization)
 */
function buildUnifiedSchemaGraph({
  origin,
  name,
  description,
  logoPath = '/web/upload/logo.png',
} = {}) {
  const base = String(origin || 'https://example.com').replace(/\/$/, '');
  const brand = siteLabel(name, base);
  const desc =
    description ||
    `${brand} 공식 쇼핑몰 - 고품질 상품 및 다양한 혜택 제공`;
  const logo = logoPath.startsWith('http')
    ? logoPath
    : `${base}${logoPath.startsWith('/') ? '' : '/'}${logoPath}`;

  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'WebSite',
        '@id': `${base}/#website`,
        url: base,
        name: brand,
        description: desc,
        inLanguage: 'ko-KR',
      },
      {
        '@type': 'Organization',
        '@id': `${base}/#organization`,
        name: brand,
        url: base,
        logo,
      },
      {
        '@type': 'BreadcrumbList',
        '@id': `${base}/#breadcrumb`,
        itemListElement: [
          {
            '@type': 'ListItem',
            position: 1,
            name: '홈',
            item: base,
          },
        ],
      },
    ],
  };
}

/**
 * FTP/Gnuboard injector: Schema.org JSON-LD with runtime host/protocol detection.
 * Never hardcodes a specific domain — uses $_SERVER['HTTP_HOST'] + HTTPS signals.
 */
function buildDynamicValidatedSchemaInjectorPhp() {
  return `<?php
// REDUE AI SEO & GEO — Universal Google Rich Results & Schema.org Validated Injector
if (!defined('REDUE_VALIDATED_SCHEMA_INJECTED')) {
    define('REDUE_VALIDATED_SCHEMA_INJECTED', true);

    if (function_exists('add_replace')) {
        add_replace('html_head', function ($head_content) {
            // Runtime single-output guard — one JSON-LD/meta per page render
            if (defined('REDUE_SEO_HEAD_INJECTED') || defined('REDUE_SCHEMA_OUTPUT_DONE')) {
                return $head_content;
            }
            define('REDUE_SEO_HEAD_INJECTED', true);
            define('REDUE_SCHEMA_OUTPUT_DONE', true);

            ob_start();

            // Dynamic Host & Protocol Detection
            $is_https = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off')
                || (isset($_SERVER['SERVER_PORT']) && (string)$_SERVER['SERVER_PORT'] === '443')
                || (isset($_SERVER['HTTP_X_FORWARDED_PROTO']) && $_SERVER['HTTP_X_FORWARDED_PROTO'] === 'https');

            $host = isset($_SERVER['HTTP_HOST']) ? $_SERVER['HTTP_HOST'] : 'localhost';
            $site_origin = ($is_https ? 'https' : 'http') . '://' . $host;
            $site_name = preg_replace('/:\\d+$/', '', $host);

            $schema_data = [
                '@context' => 'https://schema.org',
                '@graph' => [
                    [
                        '@type' => 'WebSite',
                        '@id' => $site_origin . '/#website',
                        'url' => $site_origin,
                        'name' => $site_name,
                        'description' => $site_name . ' 공식 웹사이트입니다. 고품질 서비스와 최신 정보를 확인해보세요.',
                        'inLanguage' => 'ko-KR',
                    ],
                    [
                        '@type' => 'Organization',
                        '@id' => $site_origin . '/#organization',
                        'name' => $site_name,
                        'url' => $site_origin,
                    ],
                    [
                        '@type' => 'BreadcrumbList',
                        '@id' => $site_origin . '/#breadcrumb',
                        'itemListElement' => [
                            [
                                '@type' => 'ListItem',
                                'position' => 1,
                                'name' => '홈',
                                'item' => $site_origin,
                            ],
                        ],
                    ],
                ],
            ];

            echo "\\n" . '<script type="application/ld+json" id="redue-jsonld-schema">' . "\\n";
            echo json_encode($schema_data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRETTY_PRINT);
            echo "\\n" . '</script>' . "\\n";

            $head_content .= ob_get_clean();
            return $head_content;
        });
    }
}
?>`;
}

function buildUnifiedSchemaScriptTag(schemaObj) {
  const json = JSON.stringify(schemaObj, null, 2);
  return `<script type="application/ld+json" id="${SCHEMA_SCRIPT_ID}">\n${json}\n</script>`;
}

function normalizeMetaSpec(spec = {}) {
  const origin = String(spec.origin || spec.canonical || '').replace(/\/$/, '');
  const title = spec.title || siteLabel(spec.name, origin);
  const description = spec.description || '';
  const image =
    spec.image ||
    (origin ? `${origin}/web/upload/og_image.png` : '');
  const canonical = spec.canonical || origin || '';
  return {
    origin,
    title,
    description,
    image,
    canonical,
    name: spec.name || title,
    twitterDescription: spec.twitterDescription || description,
  };
}

function upsertAttr($, selector, attrName, attrValue, createTag) {
  const $nodes = $(selector);
  if ($nodes.length) {
    $nodes.first().attr(attrName, attrValue);
    $nodes.slice(1).remove();
    return;
  }
  $('head').append(createTag);
}

/**
 * Upsert meta/canonical/twitter/og and replace JSON-LD with one unified graph.
 * Pure HTML / Cafe24 templates (no PHP processing).
 */
function upsertSeoHeadHtml(html, metaSpec = {}, schemaObj = null) {
  if (!html || !/<\/?head[\s>]/i.test(html)) {
    return { content: html, changed: false };
  }

  const meta = normalizeMetaSpec(metaSpec);
  const schema =
    schemaObj ||
    buildUnifiedSchemaGraph({
      origin: meta.origin || meta.canonical,
      name: meta.name,
      description: meta.description,
      logoPath: meta.logo || '/web/upload/logo.png',
    });

  let working = String(html).replace(
    /<!--\s*REDUE SEO Inspector AI Auto-Fix Start\s*-->[\s\S]*?<!--\s*REDUE SEO Inspector AI Auto-Fix End\s*-->\s*/gi,
    ''
  );

  const $ = cheerio.load(working, { decodeEntities: false, xmlMode: false });
  const $head = $('head').first();
  if (!$head.length) {
    return { content: html, changed: false };
  }

  // Remove prior REDUE schema / duplicate ld+json we manage
  $(`script#${SCHEMA_SCRIPT_ID}`).remove();
  $('script[type="application/ld+json"]').each((_, el) => {
    const txt = $(el).html() || '';
    // Replace all existing JSON-LD with the single unified graph (user rule)
    $(el).remove();
    void txt;
  });

  if (meta.description) {
    upsertAttr(
      $,
      'meta[name="description"]',
      'content',
      meta.description,
      `<meta name="description" content="${meta.description}" />`
    );
  }

  if (meta.canonical) {
    upsertAttr(
      $,
      'link[rel="canonical"]',
      'href',
      meta.canonical,
      `<link rel="canonical" href="${meta.canonical}" />`
    );
  }

  const ogPairs = [
    ['og:type', 'website'],
    ['og:title', meta.title],
    ['og:description', meta.description],
    ['og:url', meta.canonical],
    ['og:image', meta.image],
  ];
  for (const [prop, val] of ogPairs) {
    if (!val) continue;
    upsertAttr(
      $,
      `meta[property="${prop}"]`,
      'content',
      val,
      `<meta property="${prop}" content="${val}" />`
    );
  }

  const twPairs = [
    ['twitter:card', 'summary_large_image'],
    ['twitter:title', meta.title],
    ['twitter:description', meta.twitterDescription || meta.description],
    ['twitter:image', meta.image],
  ];
  for (const [name, val] of twPairs) {
    if (!val) continue;
    upsertAttr(
      $,
      `meta[name="${name}"]`,
      'content',
      val,
      `<meta name="${name}" content="${val}" />`
    );
  }

  // Place unified schema immediately before </head>
  $head.append(`\n${buildUnifiedSchemaScriptTag(schema)}\n`);

  const hasHtmlShell = /<\s*html[\s>]/i.test(html) || /<\s*!DOCTYPE/i.test(html);
  let modified;
  if (hasHtmlShell) {
    modified = $.html({ decodeEntities: false });
  } else {
    modified = working.replace(/<head([^>]*)>([\s\S]*?)<\/head>/i, (_m, attrs) => {
      return `<head${attrs}>${$head.html()}</head>`;
    });
    if (modified === working) modified = $.html({ decodeEntities: false });
  }

  return {
    content: modified,
    changed: modified !== html,
  };
}

/**
 * Strip previous REDUE PHP echo injections / duplicate meta echoes from PHP sources
 * so re-inject does not stack duplicates.
 */
function stripReduePhpSeoInjections(phpSource) {
  let out = String(phpSource || '');

  out = out.replace(
    /<!--\s*REDUE SEO Inspector AI Auto-Fix Start\s*-->[\s\S]*?<!--\s*REDUE SEO Inspector AI Auto-Fix End\s*-->\s*/gi,
    ''
  );

  // Guarded PHP blocks from prior injects
  out = out.replace(
    /<\?php\s*\/\*\s*Auto-injected by REDUE AI SEO & GEO\s*\*\/[\s\S]*?\?>\s*/gi,
    ''
  );
  out = out.replace(
    /<\?php\s*\/\/\s*REDUE SEO Inspector AI: Universal Meta[\s\S]*?\?>\s*/gi,
    ''
  );
  out = out.replace(
    /<\?php\s*\/\*\*\s*\n\s*\*\s*REDUE SEO\/GEO\/Schema Universal Master Block[\s\S]*?\?>\s*/gi,
    ''
  );
  out = out.replace(
    /\/\*\s*===== REDUE SEO Inspector AI Auto-Fix[\s\S]*?\*\/\s*/g,
    ''
  );

  // Guarded PHP blocks from prior injects
  out = out.replace(
    /if\s*\(\s*!defined\s*\(\s*['"]REDUE_SCHEMA_INJECTED['"]\s*\)\s*\)\s*\{[\s\S]*?\}\s*/gi,
    ''
  );
  out = out.replace(
    /if\s*\(\s*!defined\s*\(\s*['"]REDUE_SEO_META_INJECTED['"]\s*\)\s*\)\s*\{[\s\S]*?\}\s*/gi,
    ''
  );
  out = out.replace(
    /if\s*\(\s*!defined\s*\(\s*['"]REDUE_SEO_HEAD_INJECTED['"]\s*\)\s*\)\s*\{[\s\S]*?\}\s*/gi,
    ''
  );
  out = out.replace(
    /if\s*\(\s*!defined\s*\(\s*['"]REDUE_SEO_MASTER_INJECTED['"]\s*\)\s*\)\s*\{[\s\S]*?\}\s*/gi,
    ''
  );
  out = out.replace(
    /if\s*\(\s*!defined\s*\(\s*['"]REDUE_VALIDATED_SCHEMA_INJECTED['"]\s*\)\s*\)\s*\{[\s\S]*?\}\s*/gi,
    ''
  );
  out = out.replace(
    /\/\/\s*REDUE AI SEO & GEO — Universal Google Rich Results[\s\S]*?(?=if\s*\(\s*!defined\s*\(\s*'_GNUBOARD_'|define\s*\(\s*'_INDEX_'|<\?php\s*if\s*\(\s*!defined|<\/html>|$)/gi,
    ''
  );

  // Raw HTML ld+json with our ids
  out = out.replace(
    /<script[^>]*id=["']redue-schema-jsonld["'][^>]*>[\s\S]*?<\/script>\s*/gi,
    ''
  );
  out = out.replace(
    /<script[^>]*id=["']redue-jsonld-schema["'][^>]*>[\s\S]*?<\/script>\s*/gi,
    ''
  );

  return out;
}

/**
 * Build PHP echo block that prints meta once + runtime-dynamic Schema.org @graph.
 * Origin / canonical / og:image resolve from $_SERVER — 게시판/서브페이지 분기 포함.
 */
function buildPhpUniversalHeadEcho({ metaSpec } = {}) {
  const { buildUniversalPhpMasterBlock } = require('./universalMasterInjector');
  const meta = normalizeMetaSpec(metaSpec || {});
  return buildUniversalPhpMasterBlock({
    title: meta.title || '',
    description: meta.description || '',
    siteName: meta.title || '',
  });
}

function metaSpecFromAudit(auditContext = {}) {
  const parsed = auditContext.parsed || {};
  let origin = '';
  try {
    origin = new URL(auditContext.targetUrl || parsed.url || 'https://example.com').origin;
  } catch {
    origin = 'https://example.com';
  }
  // Prefer http when audit URL is http
  if (/^http:\/\//i.test(auditContext.targetUrl || '')) {
    origin = origin.replace(/^https:/i, 'http:');
  }
  const name = parsed.openGraph?.siteName || parsed.title || siteLabel('', origin);
  const description =
    parsed.description ||
    `${name} 공식 쇼핑몰 - 고품질 상품 및 다양한 혜택 제공`;
  const image =
    parsed.openGraph?.image && /^https?:\/\//i.test(parsed.openGraph.image)
      ? parsed.openGraph.image
      : `${origin}/web/upload/og_image.png`;

  return {
    origin,
    name,
    title: parsed.title || name,
    description,
    image,
    canonical: origin,
    logo: `${origin}/web/upload/logo.png`,
  };
}

module.exports = {
  SCHEMA_SCRIPT_ID,
  VALIDATED_SCHEMA_SCRIPT_ID,
  MARKER_START,
  MARKER_END,
  safeOrigin,
  buildUnifiedSchemaGraph,
  buildUnifiedSchemaScriptTag,
  normalizeMetaSpec,
  upsertSeoHeadHtml,
  stripReduePhpSeoInjections,
  buildPhpUniversalHeadEcho,
  buildDynamicValidatedSchemaInjectorPhp,
  metaSpecFromAudit,
};
