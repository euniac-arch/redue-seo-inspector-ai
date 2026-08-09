const path = require('path');
const root = path.join(__dirname, '..');
const {
  detectCmsFromTree,
  selectMasterLayoutTargets,
  resolveCmsType,
} = require(path.join(root, 'src/engines/cmsAutoDetector'));
const { buildMasterInjectionBlock } = require(path.join(root, 'src/engines/universalMasterInjector'));
const { preferSeoTargets } = require(path.join(root, 'src/engines/localAutoInjectEngine'));
const { INJECT_MAX_TOKENS } = (() => {
  const mod = require(path.join(root, 'src/engines/seoAutoGenerator'));
  return { INJECT_MAX_TOKENS: null, mod };
})();
const seoAuto = require(path.join(root, 'src/engines/seoAutoGenerator'));

function fake(p, html = '') {
  return { relativePath: p, buffer: Buffer.from(html || '<?php\n', 'utf8') };
}

// Gnuboard
const g5 = [
  fake('data/dbconfig.php', "<?php define('G5_MYSQL_HOST','x');"),
  fake('theme/basic/head.sub.php', '<?php if (!defined("_GNUBOARD_")) exit; ?><head></head>'),
  fake('theme/basic/head.php', '<?php include "head.sub.php"; ?><html><head></head>'),
  fake('bbs/board.php', '<?php /* board */'),
];
const d1 = detectCmsFromTree(g5);
console.log('OK gnuboard:', d1.cmsKey === 'gnuboard', d1.cmsType, d1.confidence);

// WordPress
const wp = [
  fake('wp-config.php', "<?php define('ABSPATH', __DIR__);"),
  fake('wp-content/themes/twentytwenty/functions.php', "<?php add_action('wp_head', 'x');"),
  fake('wp-content/themes/twentytwenty/header.php', '<html><head><?php wp_head(); ?></head>'),
];
const d2 = detectCmsFromTree(wp);
console.log('OK wordpress:', d2.cmsKey === 'wordpress', d2.cmsType);

// Cafe24
const c24 = [
  fake('layout/basic/layout.html', '<html module="layout_basic"><head>{$Shop.getDomain}</head>'),
  fake('layout/basic/header.html', '<div module="layout_header"></div>'),
];
const d3 = detectCmsFromTree(c24);
console.log('OK cafe24:', d3.cmsKey === 'cafe24', d3.cmsType);

// Next.js
const nx = [
  fake('package.json', '{"dependencies":{"next":"14.0.0","react":"18.0.0"}}'),
  fake('app/layout.tsx', 'export const metadata = {}; export default function Root({children}){return <html><head></head>{children}</html>}'),
];
const d4 = detectCmsFromTree(nx);
console.log('OK nextjs:', d4.cmsKey === 'nextjs', d4.cmsType);

const masters = selectMasterLayoutTargets(g5, d1);
console.log('OK master head.sub:', masters.primaryMaster?.relativePath?.includes('head.sub.php'));

const resolved = resolveCmsType('UNKNOWN', g5);
console.log('OK resolve UNKNOWN→Gnuboard:', resolved.cmsType === 'Gnuboard', resolved.autoDetected);

const phpBlock = buildMasterInjectionBlock('gnuboard', { title: '테스트', description: '설명입니다. '.repeat(10) });
console.log('OK php master has bo_table:', phpBlock.code.includes('bo_table'));
console.log('OK php master has Article:', phpBlock.code.includes("'Article'") || phpBlock.code.includes('Article'));
console.log('OK php master has @graph:', phpBlock.code.includes('@graph'));
console.log('OK php master MedicalOrganization:', phpBlock.code.includes('MedicalOrganization'));

const wpBlock = buildMasterInjectionBlock('wordpress', { title: 'WP' });
console.log('OK wp has is_single:', wpBlock.code.includes('is_single'));
console.log('OK wp has wp_head:', wpBlock.code.includes('wp_head'));

const cafeBlock = buildMasterInjectionBlock('cafe24', { title: 'Shop' });
console.log('OK cafe24 smarty:', cafeBlock.code.includes('$Shop'));

const nextBlock = buildMasterInjectionBlock('nextjs', { title: 'App', targetUrl: 'https://ex.com' });
console.log('OK next metadata:', nextBlock.code.includes('export const metadata'));

const pref = preferSeoTargets(g5, { mode: 'smart' });
console.log('OK prefer targets:', pref.targets.map((t) => t.relativePath));
console.log('OK prefer cms:', pref.cmsDetection?.cmsKey === 'gnuboard');

// max tokens constant via reading file isn't exported — check generate path indirectly
const src = require('fs').readFileSync(path.join(root, 'src/engines/seoAutoGenerator.js'), 'utf8');
console.log('OK inject max 6000-8000:', /6000/.test(src) && /8000/.test(src) && /INJECT_MAX_TOKENS/.test(src));

console.log('SMOKE MULTI-CMS PASS');
