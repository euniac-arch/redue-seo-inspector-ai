const assert = require('assert');
const { injectSeoSchemaCode } = require('../src/engines/domInjector');
const { buildSnippetFromIssues, injectSeoToPhpFile, patchFileContent } = require('../src/engines/patchGenerator');
const { assertPlatformCompatibility, isInjectableSnippet } = require('../src/engines/platformGuard');

const gnuboardIndex = `<?php
include_once('./_common.php');

define('_INDEX_', true);
if (!defined('_GNUBOARD_')) exit;

$g5['title'] = 'Redue';
include_once(G5_PATH.'/head.sub.php');
?>

<main>hello</main>
<?php
include_once(G5_PATH.'/tail.sub.php');
`;

const cafe24Snippet = `<!-- REDUE SEO Inspector AI: Cafe24 Meta Description -->
<meta name="description" content="{$page_description|default:$shop_name|escape}" />
<link rel="canonical" href="https://{$Shop.getDomain}{$Shop.getRequestUri}" />`;

const issues = [
  {
    severity: 'FAIL',
    code: 'META_DESC_MISSING',
    cmsCode: {
      cafe24: cafe24Snippet,
      gnuboard: `<?php
echo '<meta name="description" content="desc" />' . "\\n";
?>`,
    },
  },
  {
    severity: 'FAIL',
    code: 'HSTS_MISSING',
    cmsCode: {
      cafe24: `<!-- REDUE SEO Inspector AI: Cafe24 — HSTS_MISSING -->
<!-- layout/basic/layout.html 의 <head> 태그 직후에 배치하세요 -->`,
      gnuboard: '',
    },
  },
];

// 1) Cafe24 Smarty must NOT enter Gnuboard PHP
const blocked = assertPlatformCompatibility({
  cmsType: 'Cafe24',
  filename: 'index.php',
  content: gnuboardIndex,
  snippet: cafe24Snippet,
});
assert.strictEqual(blocked.ok, false, 'Cafe24→PHP must fail preflight');
assert.ok(blocked.errors.some((e) => e.code === 'SMARTY_INTO_PHP_FORBIDDEN' || e.code === 'CMS_FILE_MISMATCH'));

// 2) Direct PHP inject with Smarty must no-op and keep line 1
const poisoned = injectSeoToPhpFile(gnuboardIndex, cafe24Snippet, 'index.php', 'Cafe24');
assert.strictEqual(poisoned, gnuboardIndex, 'Smarty inject into PHP must be no-op');
assert.ok(poisoned.startsWith('<?php'), 'PHP line 1 must stay <?php');

// 3) Wrong CMS selection path via injectSeoSchemaCode
const wrong = injectSeoSchemaCode(gnuboardIndex, 'index.php', issues, { targetUrl: 'https://redue.kr' }, 'Cafe24');
assert.strictEqual(wrong.changed, false, 'Cafe24 cms on index.php must not change file');
assert.ok(wrong.modifiedContent.startsWith('<?php'));

// 4) Correct Gnuboard path uses html_head hook, keeps <?php line 1
const ok = injectSeoSchemaCode(gnuboardIndex, 'index.php', issues, { targetUrl: 'https://redue.kr' }, 'Gnuboard');
assert.strictEqual(ok.changed, true, 'Gnuboard inject should change index.php via hook');
assert.ok(ok.modifiedContent.startsWith('<?php'), 'Line 1 must remain <?php');
assert.ok(!ok.modifiedContent.includes('{$page_description'), 'No Smarty in Gnuboard output');
assert.ok(ok.modifiedContent.includes('add_replace') || ok.modifiedContent.includes('meta name="description"'));

// 5) Instruction-only snippets are not injectable
assert.strictEqual(
  isInjectableSnippet(issues[1].cmsCode.cafe24),
  false,
  'Cafe24 instruction comments must not be injectable'
);

// 6) buildSnippetFromIssues with Gnuboard must not pull Cafe24 primary
const snippet = buildSnippetFromIssues(issues, { targetUrl: 'https://redue.kr' }, 'Gnuboard');
assert.ok(!snippet.includes('{$'), 'Gnuboard snippet must not contain Smarty');
assert.ok(snippet.includes('<?php') || snippet.includes('meta name="description"'));

// 7) Cafe24 HTML file accepts Smarty, rejects PHP
const cafe24Html = `<!DOCTYPE html><html><head><title>Shop</title></head><body></body></html>`;
const cafe24Ok = patchFileContent({
  originalContent: cafe24Html,
  filename: 'layout/basic/layout.html',
  issues,
  auditContext: { targetUrl: 'https://shop.example.com' },
  cmsType: 'Cafe24',
});
assert.strictEqual(cafe24Ok.changed, true);
assert.ok(cafe24Ok.modifiedContent.includes('{$page_description'));
assert.ok(!cafe24Ok.modifiedContent.includes('<?php'));

console.log('platform-guard tests: OK');
