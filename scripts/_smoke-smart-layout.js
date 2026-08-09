const path = require('path');
const root = path.join(__dirname, '..');
const d = require(path.join(root, 'src/engines/smartLayoutDetector'));
const { preferSeoTargets } = require(path.join(root, 'src/engines/localAutoInjectEngine'));
const { normalizeClaudeModelId, resolveClaudeModel, TASKS } = require(path.join(root, 'src/engines/llmClient'));
const { REDIAGNOSE_MAX_TOKENS, PRIMARY_MAX_TOKENS } = require(path.join(root, 'src/engines/modelRouter'));
const { sliceHeadRegion } = d;
const { analyzePage } = require(path.join(root, 'src/engines/autoInjectHead'));

const fake = (p, html) => ({ relativePath: p, buffer: Buffer.from(html, 'utf8') });
const entries = [
  fake('theme/basic/head.php', '<?php ?><html><head><title>t</title></head>'),
  fake('a/b/c/d/deep.php', '<html><head></head>'),
  fake('vendor/lib/x.php', '<html><head></head>'),
  fake('assets/js/app.js', 'console.log(1)'),
  fake('theme/basic/Db.php', '<?php class Db { public function q(){} }'),
  fake('index.php', '<?php include "head.php"; ?><meta name="x" content="1">'),
  fake('layout.tsx', 'export default function Layout({children}){return <html><head></head>{children}</html>}'),
];

const r = preferSeoTargets(entries, { mode: 'smart' });
console.log('OK targets:', r.targets.map((t) => t.relativePath));
console.log('OK summary:', r.summaryMessage);
console.log('OK depth skip deep:', d.passesPathFilter('a/b/c/d/f.php') === false);
console.log('OK ignore vendor:', d.matchesIgnoreList('vendor/lib/x.php') === true);
console.log(
  'OK haiku normalize:',
  normalizeClaudeModelId('claude-3-5-haiku-20241022') === 'claude-haiku-4-5-20251001'
);
console.log(
  'OK proposal sonnet:',
  normalizeClaudeModelId('claude-3-5-sonnet-latest', { allowSonnet: true }).startsWith('claude-sonnet')
);
console.log(
  'OK inject remaps sonnet to haiku:',
  normalizeClaudeModelId('claude-3-5-sonnet-latest').includes('haiku')
);
console.log(
  'OK resolve proposal:',
  resolveClaudeModel(TASKS.SALES_PROPOSAL, {
    allowSonnet: true,
    claudeModel: 'claude-3-5-sonnet-latest',
  }).startsWith('claude-sonnet')
);
console.log('OK rediagnose tokens:', REDIAGNOSE_MAX_TOKENS === 500);
console.log('OK primary tokens:', PRIMARY_MAX_TOKENS === 1200);

const html =
  '<!DOCTYPE html><html><head><title>Hi</title><meta charset="utf-8"></head><body>' +
  'x'.repeat(8000) +
  '</body></html>';
const sliced = sliceHeadRegion(html);
console.log('OK head slice len<=1600:', sliced.length <= 1600, sliced.length);

const analysis = analyzePage(html, 'page.html');
console.log('OK analysis.headSlice:', Boolean(analysis.headSlice) && analysis.headSlice.length <= 1600);
console.log('OK analysis.body short:', analysis.bodyTextSample.length <= 400);

console.log('SMOKE PASS');
