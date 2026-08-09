const assert = require('assert');
const {
  selectUniqueSchemaPatchTargets,
  findPrimaryHeadFile,
} = require('../src/engines/patchGenerator');
const { buildDynamicValidatedSchemaInjectorPhp } = require('../src/engines/seoHeadRewriter');

const files = [
  { name: 'tail.php', relativePath: 'tail.php', depth: 0 },
  { name: 'index.php', relativePath: 'index.php', depth: 0 },
  { name: 'head.php', relativePath: 'head.php', depth: 0 },
  { name: 'head.sub.php', relativePath: 'head.sub.php', depth: 0 },
  { name: 'footer.php', relativePath: 'theme/footer.php', depth: 1 },
  { name: 'tail.sub.php', relativePath: 'tail.sub.php', depth: 0 },
];

const primary = findPrimaryHeadFile(files);
assert.strictEqual(primary.relativePath, 'head.sub.php', 'primary should be head.sub.php');

const { targets, skipped, primaryHead } = selectUniqueSchemaPatchTargets(files);
assert.strictEqual(primaryHead.relativePath, 'head.sub.php');
assert.strictEqual(targets.length, 1, 'only primary head should remain');
assert.strictEqual(targets[0].relativePath, 'head.sub.php');

const skippedBases = skipped.map((s) => s.file.replace(/^.*\//, '')).sort();
assert.deepStrictEqual(
  skippedBases,
  ['footer.php', 'head.php', 'index.php', 'tail.php', 'tail.sub.php'].sort()
);

const tailSkip = skipped.find((s) => s.file === 'tail.php');
assert.ok(
  /head\.sub\.php에 이미 스키마 주입이 완료되어 중복 주입을 건너뜁니다 \(Skipped\)/.test(
    tailSkip.message
  ),
  'tail skip message format'
);

const php = buildDynamicValidatedSchemaInjectorPhp();
assert.ok(php.includes("defined('REDUE_SEO_HEAD_INJECTED')"));
assert.ok(php.includes("define('REDUE_SEO_HEAD_INJECTED', true)"));
assert.ok(php.includes('return $head_content'));

// No head → keep all
const noHead = selectUniqueSchemaPatchTargets([
  { name: 'index.php', relativePath: 'index.php' },
  { name: 'tail.php', relativePath: 'tail.php' },
]);
assert.strictEqual(noHead.targets.length, 2);
assert.strictEqual(noHead.skipped.length, 0);

console.log(
  JSON.stringify(
    {
      ok: true,
      primary: primaryHead.relativePath,
      targets: targets.map((t) => t.relativePath),
      skipped: skipped.map((s) => s.message),
      runtimeGuard: true,
    },
    null,
    2
  )
);
