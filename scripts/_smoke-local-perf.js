const { preferSeoTargets, processLocalAutoInject, MAX_SMART_TARGETS } = require('../src/engines/localAutoInjectEngine');

function fake(path, content = '<html><head></head><body></body></html>') {
  return {
    buffer: Buffer.from(content),
    originalname: path.split('/').pop(),
    relativePath: path,
  };
}

(async () => {
  const many = [
    fake('node_modules/x/index.js', 'module.exports=1'),
    fake('vendor/lib.php', '<?php'),
    fake('assets/app.js', 'console.log(1)'),
    fake('images/logo.png', 'x'),
    fake('theme/a.php', '<?php echo 1;'),
    fake('theme/b.php', '<?php echo 2;'),
    fake('theme/basic/head.php', '<?php\n?>\n<html><head></head><body></body></html>'),
    fake('theme/basic/tail.php', '<?php\n?>\n</body></html>'),
    fake('theme/basic/index.php', '<?php include "head.php";'),
    ...Array.from({ length: 50 }, (_, i) => fake(`skin/board/list${i}.php`, '<?php // list')),
  ];

  const { targets, skipped, scannedCount } = preferSeoTargets(many, { mode: 'smart' });
  console.log('smart-classify', {
    scannedCount,
    targets: targets.map((t) => t.relativePath),
    targetCount: targets.length,
    max: MAX_SMART_TARGETS,
    skippedSample: skipped.slice(0, 5).map((s) => s.reason),
  });

  if (targets.length > MAX_SMART_TARGETS) {
    throw new Error('smart cap failed');
  }

  const logs = [];
  const result = await processLocalAutoInject({
    files: [
      fake('theme/basic/head.php', '<?php\nif (!defined("_GNUBOARD_")) exit;\n?>\n<html><head><title><?php echo $t; ?></title></head><body></body></html>'),
      fake('node_modules/x.js', '1'),
      fake('assets/a.js', '1'),
    ],
    cmsType: 'Gnuboard',
    baseUrl: 'https://example.com',
    selectionMode: 'smart',
    onProgress: (e) => logs.push(`${e.progress}|${e.message}`),
  });

  console.log('inject', {
    status: result.status,
    targets: result.targetFileCount,
    patched: result.patchedFileCount,
    issues: result.issueCount,
    progressEvents: logs.length,
    first: logs[0],
    last: logs[logs.length - 1],
  });

  if (!logs.some((l) => l.includes('[1/4]'))) throw new Error('missing backup progress');
  if (!logs.some((l) => /100\|/.test(l))) throw new Error('missing 100% progress');
  console.log('ok');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
