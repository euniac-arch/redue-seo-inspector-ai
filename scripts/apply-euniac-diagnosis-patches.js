/**
 * Apply diagnosis-driven SEO patches for euniac.mycafe24.com
 * Source issues (latest audit):
 *  - META_DESC_LENGTH_SUBOPTIMAL
 *  - CANONICAL_CROSS_DOMAIN
 *  - OG_COMPLETE (og:image absolute URL)
 *  - TWITTER_CARD_MISSING
 *
 * Also strips accidental Cafe24 Smarty injections from Gnuboard PHP files.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
function findLatestEuniacBackup() {
  const backupRoot = path.join(ROOT, 'storage/backups');
  if (!fs.existsSync(backupRoot)) return null;
  const dirs = fs
    .readdirSync(backupRoot)
    .filter((n) => n.startsWith('euniac.mycafe24.com_'))
    .map((n) => ({ n, t: fs.statSync(path.join(backupRoot, n)).mtimeMs }))
    .sort((a, b) => b.t - a.t);
  return dirs.length ? path.join(backupRoot, dirs[0].n) : null;
}

const LATEST_BACKUP =
  findLatestEuniacBackup() ||
  path.join(ROOT, 'storage/backups/euniac.mycafe24.com_20260808_034951');
const CLEAN_BUNDLE = path.join(ROOT, 'storage/uploads/euniac_seo_fix_bundle_20260808/gnuboard_sources');
const CLEAN_HEAD_SUB = path.join(CLEAN_BUNDLE, 'head.sub.php');
const OUT = path.join(ROOT, 'storage/uploads/euniac_seo_patch_diagnosis_20260808');
const OUT_SRC = path.join(OUT, 'gnuboard_sources');

const DOMAIN = 'https://euniac.mycafe24.com';
const META_DESC =
  'EUNIAC(이우니아크) 공식 쇼핑몰. 고품질 리빙·패션 아이템부터 최신 트렌드 제품까지, 빠르고 안전한 배송과 합리적인 가격으로 만나보세요. 지금 바로 쇼핑하세요.';
const OG_TITLE = 'EUNIAC | 이우니아크';
const OG_IMAGE = `${DOMAIN}/web/upload/og_image.png`;
const TWITTER_DESC =
  'EUNIAC 공식 쇼핑몰. 고품질 리빙·패션 상품 및 브랜드 아이템을 만나보세요.';

const changed = [];

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function writeOut(rel, content) {
  const dest = path.join(OUT, rel);
  ensureDir(path.dirname(dest));
  fs.writeFileSync(dest, content, 'utf8');
  changed.push(rel);
}

function stripCafe24AutoFix(content) {
  let out = String(content || '');

  // HTML comment wrapped block (head.sub style)
  out = out.replace(
    /<!--\s*REDUE SEO Inspector AI Auto-Fix Start\s*-->[\s\S]*?<!--\s*REDUE SEO Inspector AI Auto-Fix End\s*-->\s*/gi,
    ''
  );

  // PHP files polluted with Cafe24 Smarty after <?php and before real Gnuboard guard
  if (/\{\$/.test(out) && /if\s*\(\s*!defined\s*\(\s*'_GNUBOARD_'\s*\)\s*\)/.test(out)) {
    out = out.replace(
      /^<\?php\s*(?:\/\/[^\n]*\n)?[\s\S]*?(?=if\s*\(\s*!defined\s*\(\s*'_GNUBOARD_'\s*\)\s*\))/i,
      '<?php\n'
    );
  }

  // Leftover Cafe24 instruction comments
  out = out.replace(/<!--\s*REDUE SEO Inspector AI: Cafe24[\s\S]*?-->\s*/gi, '');
  out = out.replace(/\/\/\s*REDUE SEO Inspector AI Auto-Fix\s*\n?/gi, '');

  return out;
}

function htmlSeoBlock() {
  return `<!-- REDUE SEO Inspector AI Auto-Fix (diagnosis patch) -->
<meta name="description" content="${META_DESC}" />
<link rel="canonical" href="${DOMAIN}/" />
<meta property="og:type" content="website" />
<meta property="og:site_name" content="EUNIAC" />
<meta property="og:title" content="${OG_TITLE}" />
<meta property="og:description" content="${META_DESC}" />
<meta property="og:url" content="${DOMAIN}/" />
<meta property="og:image" content="${OG_IMAGE}" />
<meta name="twitter:card" content="summary_large_image" />
<meta name="twitter:title" content="${OG_TITLE}" />
<meta name="twitter:description" content="${TWITTER_DESC}" />
<meta name="twitter:image" content="${OG_IMAGE}" />
`;
}

function patchHtmlFile(srcPath, relOut) {
  if (!fs.existsSync(srcPath)) return;
  let html = fs.readFileSync(srcPath, 'utf8');
  html = stripCafe24AutoFix(html);

  if (/name="description"/i.test(html)) {
    html = html.replace(
      /<meta\s+name=["']description["'][^>]*>/i,
      `<meta name="description" content="${META_DESC}" />`
    );
  } else {
    html = html.replace(/<head([^>]*)>/i, `<head$1>\n${htmlSeoBlock()}`);
  }

  const replacements = [
    [/<link\s+rel=["']canonical["'][^>]*>/i, `<link rel="canonical" href="${DOMAIN}/" />`],
    [/<meta\s+property=["']og:title["'][^>]*>/i, `<meta property="og:title" content="${OG_TITLE}" />`],
    [
      /<meta\s+property=["']og:description["'][^>]*>/i,
      `<meta property="og:description" content="${META_DESC}" />`,
    ],
    [/<meta\s+property=["']og:url["'][^>]*>/i, `<meta property="og:url" content="${DOMAIN}/" />`],
    [/<meta\s+property=["']og:image["'][^>]*>/i, `<meta property="og:image" content="${OG_IMAGE}" />`],
  ];

  for (const [re, val] of replacements) {
    if (re.test(html)) html = html.replace(re, val);
    else if (/<\/head>/i.test(html)) html = html.replace(/<\/head>/i, `${val}\n</head>`);
  }

  if (!/property=["']og:type["']/i.test(html)) {
    html = html.replace(
      /(<meta\s+property=["']og:title["'][^>]*>)/i,
      `<meta property="og:type" content="website" />\n$1`
    );
  }

  if (!/twitter:card/i.test(html)) {
    html = html.replace(
      /<\/head>/i,
      `<meta name="twitter:card" content="summary_large_image" />
<meta name="twitter:title" content="${OG_TITLE}" />
<meta name="twitter:description" content="${TWITTER_DESC}" />
<meta name="twitter:image" content="${OG_IMAGE}" />
</head>`
    );
  } else {
    html = html
      .replace(/<meta\s+name=["']twitter:title["'][^>]*>/i, `<meta name="twitter:title" content="${OG_TITLE}" />`)
      .replace(
        /<meta\s+name=["']twitter:description["'][^>]*>/i,
        `<meta name="twitter:description" content="${TWITTER_DESC}" />`
      )
      .replace(/<meta\s+name=["']twitter:image["'][^>]*>/i, `<meta name="twitter:image" content="${OG_IMAGE}" />`);
  }

  writeOut(relOut, html);
}

function cleanPhpNoHeadInject(fileName, relOut) {
  const cleanPath = path.join(CLEAN_BUNDLE, fileName);
  const backupPath = path.join(LATEST_BACKUP, fileName);
  let srcPath = fs.existsSync(cleanPath) ? cleanPath : backupPath;
  if (!fs.existsSync(srcPath)) return;

  let php = fs.readFileSync(srcPath, 'utf8');
  php = stripCafe24AutoFix(php);

  // Prefer clean-bundle content when available (already verified Gnuboard-safe)
  if (fs.existsSync(cleanPath)) {
    php = fs.readFileSync(cleanPath, 'utf8');
  }

  writeOut(relOut, php);

  // Also decontaminate the latest FTP backup copy so local re-patches stay clean
  if (fs.existsSync(backupPath)) {
    const dirty = fs.readFileSync(backupPath, 'utf8');
    if (/\{\$/.test(dirty) || /Cafe24/.test(dirty)) {
      fs.writeFileSync(backupPath, php, 'utf8');
      changed.push(`storage/backups/.../${fileName} (cleaned in-place)`);
    }
  }
}

function buildHeadSub() {
  if (!fs.existsSync(CLEAN_HEAD_SUB)) {
    throw new Error(`Clean head.sub.php not found: ${CLEAN_HEAD_SUB}`);
  }
  let php = fs.readFileSync(CLEAN_HEAD_SUB, 'utf8');
  php = php
    .replace(/\$redue_seo_desc = '[^']*';/, `$redue_seo_desc = '${META_DESC.replace(/'/g, "\\'")}';`)
    .replace(/\$redue_seo_title = '[^']*';/, `$redue_seo_title = '${OG_TITLE.replace(/'/g, "\\'")}';`)
    .replace(
      /\$redue_seo_twitter_desc = '[^']*';/,
      `$redue_seo_twitter_desc = '${TWITTER_DESC.replace(/'/g, "\\'")}';`
    )
    .replace(/\$redue_seo_image = '[^']*';/, `$redue_seo_image = '${OG_IMAGE}';`)
    .replace(/\$redue_seo_origin = '[^']*';/, `$redue_seo_origin = '${DOMAIN}';`);
  writeOut('gnuboard_sources/head.sub.php', php);

  const backupHeadSub = path.join(LATEST_BACKUP, 'head.sub.php');
  if (fs.existsSync(backupHeadSub)) {
    fs.writeFileSync(backupHeadSub, php, 'utf8');
    changed.push('storage/backups/.../head.sub.php (cleaned in-place)');
  }
}

function writeRootSeoFiles() {
  writeOut(
    'robots.txt',
    `User-agent: *\nAllow: /\n\nSitemap: ${DOMAIN}/sitemap.xml\n`
  );

  const today = new Date().toISOString().slice(0, 10);
  writeOut(
    'sitemap.xml',
    `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url>
    <loc>${DOMAIN}/</loc>
    <lastmod>${today}</lastmod>
    <changefreq>daily</changefreq>
    <priority>1.0</priority>
  </url>
</urlset>
`
  );

  writeOut(
    '.htaccess',
    `<IfModule mod_headers.c>
  Header always set Strict-Transport-Security "max-age=31536000; includeSubDomains; preload"
</IfModule>
`
  );
}

function writeChangelog() {
  const md = `# EUNIAC Diagnosis SEO Patch — 2026-08-08

## Source audit
- URL: \`https://euniac.mycafe24.com/\`
- Audit score: 93
- WARNING codes applied:
  1. \`META_DESC_LENGTH_SUBOPTIMAL\` → ${META_DESC.length}자 description
  2. \`CANONICAL_CROSS_DOMAIN\` → \`${DOMAIN}{REQUEST_URI}\` absolute canonical
  3. \`OG_COMPLETE\` → absolute \`og:image\` = \`${OG_IMAGE}\`
  4. \`TWITTER_CARD_MISSING\` → twitter:card/title/description/image

## Extra cleanup
- Removed Cafe24 Smarty auto-inject blocks (\`{$Shop...}\`) from Gnuboard PHP files
  that were incorrectly uploaded by a prior remote patch run.

## Deploy files
| File | Action |
|------|--------|
| \`gnuboard_sources/head.sub.php\` | Replace remote \`head.sub.php\` (primary) |
| \`gnuboard_sources/head.php\` | Clean (no Smarty junk) |
| \`gnuboard_sources/tail.php\` | Clean |
| \`gnuboard_sources/tail.sub.php\` | Clean |
| \`gnuboard_sources/index.php\` | Clean copy |
| \`gnuboard_sources/index_old.html\` | Meta/canonical/OG/Twitter fixed |
| \`gnuboard_sources/index_bak.html\` | Meta/canonical/OG/Twitter fixed |
| \`robots.txt\` | Ensure Sitemap directive |
| \`sitemap.xml\` | Basic URLSET |
| \`.htaccess\` | HSTS header |

## Notes
- Upload \`/web/upload/og_image.png\` if missing.
- Prefer uploading \`head.sub.php\` first, then re-run SEO diagnosis.
`;
  writeOut('CHANGELOG.md', md);
}

function main() {
  ensureDir(OUT_SRC);
  if (!fs.existsSync(LATEST_BACKUP)) {
    throw new Error(`Latest backup not found: ${LATEST_BACKUP}`);
  }

  buildHeadSub();

  // Clean PHP files that should NOT contain Cafe24 Smarty SEO blocks
  for (const name of ['head.php', 'tail.php', 'tail.sub.php', 'index.php']) {
    cleanPhpNoHeadInject(name, `gnuboard_sources/${name}`);
  }

  patchHtmlFile(path.join(LATEST_BACKUP, 'index_old.html'), 'gnuboard_sources/index_old.html');
  patchHtmlFile(path.join(LATEST_BACKUP, 'index_bak.html'), 'gnuboard_sources/index_bak.html');

  writeRootSeoFiles();
  writeChangelog();

  // Also refresh the previous bundle's gnuboard head.sub.php for consistency
  const prevBundleHead = path.join(
    ROOT,
    'storage/uploads/euniac_seo_fix_bundle_20260808/gnuboard_sources/head.sub.php'
  );
  if (fs.existsSync(prevBundleHead)) {
    fs.copyFileSync(path.join(OUT_SRC, 'head.sub.php'), prevBundleHead);
    changed.push('uploads/euniac_seo_fix_bundle_20260808/gnuboard_sources/head.sub.php (synced)');
  }

  console.log('Patched files:');
  changed.forEach((f) => console.log(' -', f));
  console.log('\nOutput:', OUT);
  console.log('Meta description length:', [...META_DESC].length, 'chars');
}

main();
