const express = require('express');
const multer = require('multer');
const { processUploadJob } = require('../engines/zipInjectEngine');
const { processLocalAutoInject } = require('../engines/localAutoInjectEngine');

const router = express.Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 50 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    const allowed = /\.(zip|html?|htm|php|tsx|jsx|js|ts)$/i;
    if (allowed.test(file.originalname)) {
      cb(null, true);
    } else {
      cb(new Error('zip, html, htm, php, tsx, jsx, js, ts 파일만 업로드할 수 있습니다.'));
    }
  },
});

function errorResponse(res, status, code, message) {
  return res.status(status).json({
    error: true,
    code,
    message,
    timestamp: new Date().toISOString(),
  });
}

/**
 * 단일 파일 또는 전체 폴더(.zip) 업로드 → 백업 → SEO/GEO/Schema.org 자동 분석/주입.
 * multipart/form-data: file (필수), baseUrl (선택), cmsType (선택)
 *
 * PHP/TSX 등 CMS 소스는 localAutoInjectEngine(원격 패치와 동일 주입기)을 사용하고,
 * 순수 HTML/zip(HTML only) 하위 호환은 zipInjectEngine으로 폴백한다.
 */
router.post('/upload', (req, res, next) => {
  upload.single('file')(req, res, (err) => {
    if (err) {
      return errorResponse(
        res,
        err.code === 'LIMIT_FILE_SIZE' ? 413 : 400,
        err.code || 'UPLOAD_ERROR',
        err.message || '파일 업로드에 실패했습니다.'
      );
    }
    next();
  });
}, async (req, res) => {
  if (!req.file) {
    return errorResponse(res, 400, 'MISSING_FILE', 'file 필드(업로드 파일)는 필수입니다.');
  }

  const baseUrl = String(req.body?.baseUrl || '').trim();
  const cmsType = String(req.body?.cmsType || 'Gnuboard').trim() || 'Gnuboard';
  const name = req.file.originalname || '';
  const useFullPipeline = /\.(zip|php|tsx|jsx|ts|js)$/i.test(name) || !/\.html?$/i.test(name);

  try {
    if (useFullPipeline) {
      const result = await processLocalAutoInject({
        files: [
          {
            buffer: req.file.buffer,
            originalname: req.file.originalname,
            relativePath: req.file.originalname,
          },
        ],
        cmsType,
        baseUrl,
        originalFilename: req.file.originalname,
      });

      return res.status(200).json({
        ok: true,
        jobId: result.jobId,
        timestamp: result.timestamp,
        originalFilename: result.originalFilename,
        htmlFileCount: result.files?.length || 0,
        changedFileCount: result.patchedFileCount || 0,
        issueCount: result.issueCount || 0,
        files: result.files || [],
        backupZipUrl: result.backupZipUrl,
        patchedZipUrl: result.patchedFileDownloadUrl,
        patchFileDownloadUrl: result.patchFileDownloadUrl,
        gitUnifiedDiff: result.gitUnifiedDiff,
        status: result.status,
      });
    }

    const result = await processUploadJob({
      originalBuffer: req.file.buffer,
      originalFilename: req.file.originalname,
      baseUrl,
    });

    return res.status(200).json({
      ok: true,
      jobId: result.jobId,
      timestamp: result.timestamp,
      originalFilename: result.originalFilename,
      htmlFileCount: result.htmlFileCount,
      changedFileCount: result.changedFileCount,
      files: result.fileReports,
      backupZipUrl: result.backup.zipUrl,
      patchedZipUrl: result.export.zipUrl,
    });
  } catch (err) {
    return errorResponse(
      res,
      err.status || 500,
      err.code || 'INJECT_FAILED',
      err.message || '자동 분석/주입에 실패했습니다.'
    );
  }
});

module.exports = router;
