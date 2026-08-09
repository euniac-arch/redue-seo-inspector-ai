const { processLocalAutoInject, buildSyntheticIssuesFromAnalysis } = require('../src/engines/localAutoInjectEngine');
const { analyzePage } = require('../src/engines/autoInjectHead');

async function run() {
  const cases = [
    {
      name: 'bare-html',
      cms: 'Cafe24',
      path: 'index.html',
      content: '<!DOCTYPE html><html><head></head><body><h1>Hi</h1></body></html>',
    },
    {
      name: 'html-named-php',
      cms: 'Gnuboard',
      path: 'theme/basic/head.php',
      content: '<html><head></head><body></body></html>',
    },
    {
      name: 'gnuboard-php',
      cms: 'Gnuboard',
      path: 'theme/basic/head.php',
      content: `<?php
if (!defined('_GNUBOARD_')) exit;
?>
<!DOCTYPE html>
<html><head>
<title><?php echo $g5_head_title; ?></title>
</head><body></body></html>`,
    },
    {
      name: 'next-layout',
      cms: 'Next.js',
      path: 'app/layout.tsx',
      content: `export default function RootLayout({ children }) {
  return (
    <html lang="ko">
      <head></head>
      <body>{children}</body>
    </html>
  );
}
`,
    },
  ];

  for (const c of cases) {
    const analysis = analyzePage(c.content, c.path);
    const issues = buildSyntheticIssuesFromAnalysis(analysis, { meta: {}, schemas: [] });
    try {
      const result = await processLocalAutoInject({
        files: [{ buffer: Buffer.from(c.content), originalname: c.path.split('/').pop(), relativePath: c.path }],
        cmsType: c.cms,
        baseUrl: 'https://example.com',
      });
      console.log(c.name, {
        status: result.status,
        issues: result.issueCount,
        patched: result.patchedFileCount,
        backup: result.backupStatus,
        scanned: result.scannedFileCount,
        codes: issues.map((i) => i.code).slice(0, 6),
        title: analysis.title,
      });
    } catch (e) {
      console.log(c.name, 'ERROR', e.code, e.message, e.details && { issueCount: e.details.issueCount, backup: e.details.backupStatus });
    }
  }

  // folder with skip dirs
  try {
    const result = await processLocalAutoInject({
      files: [
        { buffer: Buffer.from('x'), originalname: 'a.js', relativePath: 'node_modules/pkg/a.js' },
        { buffer: Buffer.from('x'), originalname: 'b.js', relativePath: 'assets/app.js' },
        {
          buffer: Buffer.from('<html><head></head><body></body></html>'),
          originalname: 'head.php',
          relativePath: 'theme/basic/head.php',
        },
      ],
      cmsType: 'Gnuboard',
      baseUrl: 'https://example.com',
      selectionMode: 'smart',
    });
    console.log('folder-smart', {
      status: result.status,
      issues: result.issueCount,
      patched: result.patchedFileCount,
      scanned: result.scannedFileCount,
      files: result.files?.map((f) => f.relativePath),
    });
  } catch (e) {
    console.log('folder-smart ERROR', e.code, e.message, e.details?.issueCount);
  }
}

run().catch((e) => {
  console.error(e);
  process.exit(1);
});
