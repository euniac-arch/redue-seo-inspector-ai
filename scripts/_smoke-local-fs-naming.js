const { processLocalAutoInject } = require('../src/engines/localAutoInjectEngine');
const path = require('path');
const fs = require('fs');

(async () => {
  const result = await processLocalAutoInject({
    files: [
      {
        buffer: Buffer.from(
          '<?php\nif (!defined("_GNUBOARD_")) exit;\n?>\n<html><head></head><body></body></html>'
        ),
        originalname: 'head.php',
        relativePath: 'theme/basic/head.php',
      },
    ],
    cmsType: 'Gnuboard',
    baseUrl: 'https://example.com',
  });

  console.log({
    status: result.status,
    originalFilename: result.originalFilename,
    patchedFilenames: result.patchedFilenames,
    download: result.patchedFileDownloadUrl,
    bundle: result.bundleZipUrl,
    backupFiles: result.backupFiles?.map((b) => b.name),
    localWrite: result.localWriteFiles?.map((f) => ({
      basename: f.basename,
      relativePath: f.relativePath,
      contentLen: f.content?.length,
    })),
    naming: result.naming,
    hasReduePatched: /_redue_patched/.test(result.patchedFileDownloadUrl || ''),
  });

  if (/_redue_patched/.test(result.patchedFileDownloadUrl || '')) {
    throw new Error('still using _redue_patched name');
  }
  if (result.patchedFilenames?.[0] !== 'head.php') {
    throw new Error('patched filename should be head.php');
  }
  if (!result.localWriteFiles?.[0]?.content) {
    throw new Error('missing localWriteFiles content');
  }
  if (!result.bundleZipUrl) {
    throw new Error('missing bundleZipUrl');
  }
  if (!result.backupFiles?.length) {
    throw new Error('missing backupFiles');
  }
  if (!String(result.backupFiles[0].name).endsWith('.backup')) {
    throw new Error('backup file should end with .backup');
  }

  // file on disk uses original name
  if (result.patchedFilePath && !fs.existsSync(result.patchedFilePath)) {
    throw new Error('patched file missing on disk');
  }
  if (result.patchedFilePath && path.basename(result.patchedFilePath) !== 'head.php') {
    throw new Error('disk basename must be head.php');
  }

  console.log('ok');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
