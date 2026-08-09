/**
 * 파일/폴더(.zip) 업로드 → 백업 → 자동 분석/주입 → 결과 저장 오케스트레이터
 *
 * Phase 1 (Backup): 원본을 storage/backups/{YYYYMMDD_HHMMSS}_original/ 에 먼저 저장하고,
 *                    백업이 실제로 디스크에 존재하는지 확인한 뒤에만 다음 단계로 진행한다.
 * Phase 2 (Analysis & Injection): zip이면 메모리에서 엔트리 단위로 순회하며 HTML 파일만
 *                    분석/주입하고, 그 외 파일(js/css/이미지 등)은 원본 그대로 보존한다.
 * Phase 3 (Save & Export): 수정본은 storage/exports/*.zip, 백업은 storage/backups/*.zip 으로
 *                    각각 다운로드 가능한 zip을 만들어 반환한다.
 */

const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');
const AdmZip = require('adm-zip');

const { decodeHtmlBuffer, encodeHtmlText } = require('./encodingUtils');
const { analyzePage, applySuggestions } = require('./autoInjectHead');
const { generateSeoTags, buildFallbackSuggestions } = require('./seoAutoGenerator');
const { recoverBrokenHtml } = require('./codeRecoveryEngine');

const STORAGE_DIR = path.join(__dirname, '../../storage');
const BACKUPS_DIR = path.join(STORAGE_DIR, 'backups');
const EXPORTS_DIR = path.join(STORAGE_DIR, 'exports');

for (const dir of [BACKUPS_DIR, EXPORTS_DIR]) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

function formatTimestamp(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate()),
    '_',
    pad(date.getHours()),
    pad(date.getMinutes()),
    pad(date.getSeconds()),
  ].join('');
}

function sanitizeBaseName(name) {
  return String(name || 'upload').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120) || 'upload';
}

function isZip(buffer, filename) {
  if (/\.zip$/i.test(filename || '')) return true;
  return (
    buffer &&
    buffer.length >= 4 &&
    buffer[0] === 0x50 &&
    buffer[1] === 0x4b &&
    (buffer[2] === 0x03 || buffer[2] === 0x05 || buffer[2] === 0x07)
  );
}

function isHtmlFile(name) {
  return /\.(html?|htm)$/i.test(name);
}

/**
 * Phase 1: 백업. 반드시 이 함수가 성공적으로 반환된 후에만 원본을 수정하는 단계로 진행한다.
 */
function createBackup(originalBuffer, originalFilename) {
  const timestamp = formatTimestamp();
  const backupDirName = `${timestamp}_original`;
  const backupDir = path.join(BACKUPS_DIR, backupDirName);
  fs.mkdirSync(backupDir, { recursive: true });

  const safeName = sanitizeBaseName(originalFilename);
  const backupFilePath = path.join(backupDir, safeName);
  fs.writeFileSync(backupFilePath, originalBuffer);

  if (!fs.existsSync(backupFilePath)) {
    throw new Error('원본 백업 생성에 실패했습니다. 안전을 위해 작업을 중단합니다.');
  }

  const backupZip = new AdmZip();
  backupZip.addFile(safeName, originalBuffer);
  const backupZipPath = path.join(BACKUPS_DIR, `${backupDirName}.zip`);
  backupZip.writeZip(backupZipPath);

  if (!fs.existsSync(backupZipPath)) {
    throw new Error('백업 zip 생성에 실패했습니다. 안전을 위해 작업을 중단합니다.');
  }

  return { timestamp, backupDirName, backupDir, backupFilePath, backupZipPath };
}

/** 개별 HTML 엔트리(단일 파일 또는 zip 내부 파일)를 분석 후 병합형으로 주입한다. */
async function processHtmlEntry(buffer, relativePath, baseUrl) {
  const { text: decodedText, charset } = decodeHtmlBuffer(buffer);

  // 손상된 마크업/인코딩 복원 (휴리스틱으로 손상이 감지된 경우에만 AI 호출, Claude 우선)
  const recovery = await recoverBrokenHtml(decodedText, { filename: relativePath });
  const text = recovery.html;

  const analysis = analyzePage(text, relativePath);

  let suggestions = null;
  let aiError = null;
  try {
    suggestions = await generateSeoTags(analysis);
  } catch (err) {
    aiError = err.message;
    console.warn(`[Inject] AI 생성 실패 (${relativePath}):`, err.message);
  }
  if (!suggestions) {
    suggestions = buildFallbackSuggestions(analysis, baseUrl);
  }

  const result = applySuggestions(text, analysis, suggestions, { baseUrl, filename: relativePath });
  const outputBuffer = encodeHtmlText(result.content, charset);

  return {
    relativePath,
    changed: result.changed,
    appliedChanges: result.appliedChanges,
    charset,
    modelUsage: suggestions.modelUsage || null,
    codeRecovery:
      recovery.reasons.length > 0
        ? { recovered: recovery.recovered, provider: recovery.provider, reasons: recovery.reasons, error: recovery.error }
        : null,
    aiError,
    outputBuffer,
  };
}

/**
 * Phase 2~3: 백업이 끝난 원본 버퍼를 분석/주입하고, 수정본 zip을 만들어 저장한다.
 */
async function processUploadJob({ originalBuffer, originalFilename, baseUrl = '' }) {
  if (!originalBuffer || !originalBuffer.length) {
    throw new Error('업로드된 파일 내용이 비어 있습니다.');
  }

  // Phase 1: Backup (필수 선행 단계)
  const backup = createBackup(originalBuffer, originalFilename);

  // Phase 2: Analysis & Injection
  const jobId = randomUUID();
  const fileReports = [];
  const resultZip = new AdmZip();
  let htmlFileCount = 0;

  if (isZip(originalBuffer, originalFilename)) {
    let sourceZip;
    try {
      sourceZip = new AdmZip(originalBuffer);
    } catch {
      throw new Error('zip 파일을 열 수 없습니다. 손상되었거나 지원하지 않는 형식입니다.');
    }

    const entries = sourceZip.getEntries();
    for (const entry of entries) {
      if (entry.isDirectory) continue;
      const relPath = entry.entryName.replace(/\\/g, '/');
      const entryData = entry.getData();

      if (isHtmlFile(relPath)) {
        htmlFileCount += 1;
        const report = await processHtmlEntry(entryData, relPath, baseUrl);
        resultZip.addFile(relPath, report.outputBuffer);
        fileReports.push(report);
      } else {
        resultZip.addFile(relPath, entryData);
      }
    }
  } else if (isHtmlFile(originalFilename)) {
    htmlFileCount = 1;
    const report = await processHtmlEntry(originalBuffer, originalFilename, baseUrl);
    resultZip.addFile(sanitizeBaseName(originalFilename), report.outputBuffer);
    fileReports.push(report);
  } else {
    // HTML이 아닌 단일 파일(.js 등): head 주입 대상이 아니므로 원본 그대로 보존해 반환
    resultZip.addFile(sanitizeBaseName(originalFilename), originalBuffer);
  }

  // Phase 3: Save & Export
  const exportBaseName = sanitizeBaseName(originalFilename.replace(/\.[^./]+$/, '')) || 'site';
  const resultZipPath = path.join(EXPORTS_DIR, `${jobId}_${exportBaseName}_patched.zip`);
  resultZip.writeZip(resultZipPath);

  return {
    jobId,
    timestamp: backup.timestamp,
    originalFilename,
    htmlFileCount,
    changedFileCount: fileReports.filter((r) => r.changed).length,
    fileReports: fileReports.map((r) => ({
      relativePath: r.relativePath,
      changed: r.changed,
      appliedChanges: r.appliedChanges,
      charset: r.charset,
      modelUsage: r.modelUsage,
      codeRecovery: r.codeRecovery,
      aiError: r.aiError,
    })),
    backup: {
      dirName: backup.backupDirName,
      zipPath: backup.backupZipPath,
      zipUrl: `/storage/backups/${path.basename(backup.backupZipPath)}`,
    },
    export: {
      zipPath: resultZipPath,
      zipUrl: `/storage/exports/${path.basename(resultZipPath)}`,
    },
  };
}

module.exports = {
  processUploadJob,
  createBackup,
  formatTimestamp,
  sanitizeBaseName,
  isZip,
  isHtmlFile,
  BACKUPS_DIR,
  EXPORTS_DIR,
};
