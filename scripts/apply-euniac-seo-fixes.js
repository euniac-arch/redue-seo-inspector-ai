/**
 * Apply REDUE SEO fixes to euniac.mycafe24.com FTP backup + deploy bundle.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const BACKUP = path.join(ROOT, 'storage/backups/euniac.mycafe24.com_20260807_235410');
const BUNDLE = path.join(ROOT, 'storage/uploads/euniac_seo_fix_bundle_20260808');
const CAFE24 = path.join(BUNDLE, 'cafe24_skin_fragments');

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

function writeFile(filePath, content, label) {
  ensureDir(path.dirname(filePath));
  fs.writeFileSync(filePath, content, 'utf8');
  changed.push(label || path.relative(ROOT, filePath));
}

function copyFile(src, dest, label) {
  ensureDir(path.dirname(dest));
  fs.copyFileSync(src, dest);
  changed.push(label || path.relative(ROOT, dest));
}

function htmlSeoHeadBlock({ includeExistingOg = true } = {}) {
  return `<!-- REDUE SEO Inspector AI Auto-Fix -->
<meta name="description" content="${META_DESC}" />
<link rel="canonical" href="${DOMAIN}" />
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

function patchIndexOldHtml() {
  const file = path.join(BACKUP, 'index_old.html');
  let html = fs.readFileSync(file, 'utf8');

  html = html.replace(
    /<meta name="description"[^>]*>/i,
    `<meta name="description" lang="ko" content="${META_DESC}" />`
  );
  html = html.replace(
    /<meta property="og:title"[^>]*>/i,
    `<meta property="og:title" content="${OG_TITLE}" />`
  );
  html = html.replace(
    /<meta property="og:description"[^>]*>/i,
    `<meta property="og:description" content="${META_DESC}" />`
  );
  html = html.replace(
    /<meta property="og:image"[^>]*>/i,
    `<meta property="og:image" content="${OG_IMAGE}" />`
  );
  html = html.replace(
    /<meta property="og:url"[^>]*>/i,
    `<meta property="og:url" content="${DOMAIN}/" />`
  );
  html = html.replace(
    /<link rel="canonical"[^>]*>/i,
    `<link rel="canonical" href="${DOMAIN}/" />`
  );

  if (!/twitter:card/i.test(html)) {
    html = html.replace(
      /(<link rel="canonical"[^>]*>\s*)/i,
      `$1<meta name="twitter:card" content="summary_large_image" />
	<meta name="twitter:title" content="${OG_TITLE}" />
	<meta name="twitter:description" content="${TWITTER_DESC}" />
	<meta name="twitter:image" content="${OG_IMAGE}" />
`
    );
  }

  writeFile(file, html, 'backups/.../index_old.html');
}

function patchIndexBakHtml() {
  const file = path.join(BACKUP, 'index_bak.html');
  let html = fs.readFileSync(file, 'utf8');
  if (/REDUE SEO Inspector AI Auto-Fix/.test(html)) return;

  html = html.replace(
    /(<title>[\s\S]*?<\/title>\s*)/i,
    `$1\n${htmlSeoHeadBlock()}`
  );
  writeFile(file, html, 'backups/.../index_bak.html');
}

function patchHeadSubPhp() {
  const file = path.join(BACKUP, 'head.sub.php');
  // head.sub.php is maintained as a full rewritten source (safe re-run).
  // If already fixed, only refresh SEO string constants.
  let php = fs.readFileSync(file, 'utf8');
  if (!/REDUE SEO Inspector AI Auto-Fix/.test(php)) {
    throw new Error('head.sub.php missing REDUE SEO block — restore cleaned source first');
  }
  php = php
    .replace(/\$redue_seo_desc = '[^']*';/, `$redue_seo_desc = '${META_DESC.replace(/'/g, "\\'")}';`)
    .replace(/\$redue_seo_title = '[^']*';/, `$redue_seo_title = '${OG_TITLE.replace(/'/g, "\\'")}';`)
    .replace(/\$redue_seo_twitter_desc = '[^']*';/, `$redue_seo_twitter_desc = '${TWITTER_DESC.replace(/'/g, "\\'")}';`)
    .replace(/\$redue_seo_image = '[^']*';/, `$redue_seo_image = '${OG_IMAGE}';`)
    .replace(/\$redue_seo_origin = '[^']*';/, `$redue_seo_origin = '${DOMAIN}';`);
  writeFile(file, php, 'backups/.../head.sub.php');
}

function writeRootConfigs(targetDir, labelPrefix) {
  const robots = `User-agent: *
Allow: /

Sitemap: ${DOMAIN}/sitemap.xml
`;

  const today = new Date().toISOString().slice(0, 10);
  const urls = [
    '/',
    '/product/list.html?cate_no=1',
    '/product/list.html?cate_no=2',
    '/product/list.html?cate_no=3',
    '/product/list.html?cate_no=4',
    '/board/free/list.html',
    '/shopinfo/company.html',
    '/shopinfo/guide.html',
    '/member/login.html',
    '/order/basket.html',
  ];

  const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls
  .map(
    (u) => `  <url>
    <loc>${DOMAIN}${u}</loc>
    <lastmod>${today}</lastmod>
    <changefreq>${u === '/' ? 'daily' : 'weekly'}</changefreq>
    <priority>${u === '/' ? '1.0' : '0.7'}</priority>
  </url>`
  )
  .join('\n')}
</urlset>
`;

  const htaccess = `# REDUE SEO Inspector AI — HSTS / security headers
<IfModule mod_headers.c>
  Header always set Strict-Transport-Security "max-age=31536000; includeSubDomains; preload"
</IfModule>
`;

  writeFile(path.join(targetDir, 'robots.txt'), robots, `${labelPrefix}/robots.txt`);
  writeFile(path.join(targetDir, 'sitemap.xml'), sitemap, `${labelPrefix}/sitemap.xml`);
  writeFile(path.join(targetDir, '.htaccess'), htaccess, `${labelPrefix}/.htaccess`);
}

function writeCafe24Fragments() {
  ensureDir(CAFE24);

  const layoutHead = `<!-- REDUE SEO Inspector AI: Cafe24 layout head fragment -->
<!-- Place inside <head> of layout/basic/layout.html (or equivalent skin layout) -->
<meta name="description" content="{$page_description|default:'${META_DESC}'|escape}" />
<link rel="canonical" href="${DOMAIN}{$request_uri|default:''}" />
<meta property="og:type" content="website" />
<meta property="og:site_name" content="EUNIAC" />
<meta property="og:title" content="{$page_title|default:'${OG_TITLE}'|escape}" />
<meta property="og:description" content="{$page_description|default:'${META_DESC}'|escape}" />
<meta property="og:url" content="${DOMAIN}{$request_uri|default:''}" />
<meta property="og:image" content="{if $og_image && $og_image|strpos:'http' === 0}{$og_image}{elseif $og_image}${DOMAIN}{$og_image}{else}${OG_IMAGE}{/if}" />
<meta name="twitter:card" content="summary_large_image" />
<meta name="twitter:title" content="{$page_title|default:'${OG_TITLE}'|escape}" />
<meta name="twitter:description" content="{$page_description|default:'${TWITTER_DESC}'|escape}" />
<meta name="twitter:image" content="{if $og_image && $og_image|strpos:'http' === 0}{$og_image}{elseif $og_image}${DOMAIN}{$og_image}{else}${OG_IMAGE}{/if}" />
`;

  // Simpler Cafe24-safe absolute tags (no complex Smarty) for reliable deploy
  const layoutHeadSimple = `<!-- REDUE SEO Inspector AI: Cafe24 layout head (absolute domain) -->
<meta name="description" content="${META_DESC}" />
<link rel="canonical" href="${DOMAIN}{$request_uri|default:''}" />
<meta property="og:type" content="website" />
<meta property="og:site_name" content="EUNIAC" />
<meta property="og:title" content="${OG_TITLE}" />
<meta property="og:description" content="${META_DESC}" />
<meta property="og:url" content="${DOMAIN}{$request_uri|default:''}" />
<meta property="og:image" content="${OG_IMAGE}" />
<meta name="twitter:card" content="summary_large_image" />
<meta name="twitter:title" content="${OG_TITLE}" />
<meta name="twitter:description" content="${TWITTER_DESC}" />
<meta name="twitter:image" content="${OG_IMAGE}" />
`;

  writeFile(path.join(CAFE24, 'layout_head_seo.html'), layoutHeadSimple, 'bundle/cafe24/.../layout_head_seo.html');
  writeFile(path.join(CAFE24, 'layout_head_seo_smarty.html'), layoutHead, 'bundle/cafe24/.../layout_head_seo_smarty.html');
  writeRootConfigs(CAFE24, 'bundle/cafe24');
}

function writeChangelog() {
  const md = `# EUNIAC SEO Fix Bundle — 2026-08-08

## 환경 확인
- FTP 백업 경로: \`storage/backups/euniac.mycafe24.com_20260807_235410\`
- 실제 다운로드된 대상 파일: **7개** (요청하신 31개 Cafe24 HTML 스킨은 백업에 없음)
- 백업 파일 성격: Gnuboard PHP/HTML (Cafe24 Smarty 스킨 구조 아님)
- 라이브 진단에서 Canonical이 \`{$shop.getdomain}...\`로 노출 → 치환자 미치환 패치가 배포된 상태였음

## 적용한 6가지 조치
1. **Meta Description** → 80~160자 EUNIAC 쇼핑몰 설명으로 교체
2. **Canonical** → \`https://euniac.mycafe24.com{REQUEST_URI}\` 절대 URL (도메인 일치)
3. **og:image** → \`https://euniac.mycafe24.com/web/upload/og_image.png\` 절대 URL
4. **Twitter Card** 4종 추가 (summary_large_image)
5. **robots.txt** + **sitemap.xml** 생성 (Sitemap 지시어 포함)
6. **.htaccess** HSTS 헤더 추가

## 수정/생성 파일
${changed.map((f) => `- ${f}`).join('\n')}

## 배포 가이드
1. Gnuboard 운영 중이라면: \`head.sub.php\` + 루트 \`robots.txt\` / \`sitemap.xml\` / \`.htaccess\` 업로드
2. 실제 Cafe24 스킨이 별도라면: \`cafe24_skin_fragments/layout_head_seo.html\`을 \`layout/basic/layout.html\` \`<head>\`에 삽입 후 동일 루트 설정 파일 업로드
3. \`/web/upload/og_image.png\` 실제 OG 이미지 파일 업로드 필요
`;

  writeFile(path.join(BUNDLE, 'CHANGELOG.md'), md, 'bundle/CHANGELOG.md');
  writeFile(path.join(BACKUP, 'REDUE_SEO_CHANGELOG.md'), md, 'backups/.../REDUE_SEO_CHANGELOG.md');
}

function main() {
  if (!fs.existsSync(BACKUP)) {
    throw new Error(`Backup not found: ${BACKUP}`);
  }
  ensureDir(BUNDLE);

  patchHeadSubPhp();
  patchIndexOldHtml();
  patchIndexBakHtml();
  writeRootConfigs(BACKUP, 'backups/euniac...');
  writeRootConfigs(BUNDLE, 'bundle');
  writeCafe24Fragments();

  // Copy patched sources into deploy bundle
  for (const name of ['head.sub.php', 'index_old.html', 'index_bak.html', 'head.php', 'index.php', 'tail.php', 'tail.sub.php']) {
    const src = path.join(BACKUP, name);
    if (fs.existsSync(src)) {
      copyFile(src, path.join(BUNDLE, 'gnuboard_sources', name), `bundle/gnuboard_sources/${name}`);
    }
  }

  writeChangelog();

  console.log('Done. Files touched:');
  for (const f of changed) console.log(' -', f);
  console.log(`\nMeta description length: ${[...META_DESC].length} chars`);
}

main();
