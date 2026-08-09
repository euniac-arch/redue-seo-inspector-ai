/**
 * Shared path helpers — prefer process.cwd() over __dirname for Vercel serverless.
 */
const fs = require('fs');
const path = require('path');

function isServerless() {
  return !!(
    process.env.VERCEL ||
    process.env.VERCEL_ENV ||
    process.env.AWS_LAMBDA_FUNCTION_NAME
  );
}

function getStorageDir() {
  if (isServerless()) {
    return path.join('/tmp', 'redue-seo-storage');
  }
  return path.join(process.cwd(), 'storage');
}

function getPublicDir() {
  return path.join(process.cwd(), 'public');
}

function getAdminUiDir() {
  return path.join(process.cwd(), 'src', 'admin-ui');
}

function ensureDir(dirPath) {
  try {
    if (!fs.existsSync(dirPath)) {
      fs.mkdirSync(dirPath, { recursive: true });
    }
    return true;
  } catch (err) {
    console.warn('[paths] ensureDir failed:', dirPath, err.message);
    return false;
  }
}

function safeReadJson(relOrAbsPath, fallback = {}) {
  try {
    const full = path.isAbsolute(relOrAbsPath)
      ? relOrAbsPath
      : path.join(process.cwd(), relOrAbsPath);
    if (!fs.existsSync(full)) return fallback;
    const raw = fs.readFileSync(full, 'utf8');
    return JSON.parse(raw);
  } catch (err) {
    console.warn('[paths] safeReadJson failed:', relOrAbsPath, err.message);
    return fallback;
  }
}

function safeReadFile(relOrAbsPath, fallback = '') {
  try {
    const full = path.isAbsolute(relOrAbsPath)
      ? relOrAbsPath
      : path.join(process.cwd(), relOrAbsPath);
    if (!fs.existsSync(full)) return fallback;
    return fs.readFileSync(full, 'utf8');
  } catch (err) {
    console.warn('[paths] safeReadFile failed:', relOrAbsPath, err.message);
    return fallback;
  }
}

module.exports = {
  isServerless,
  getStorageDir,
  getPublicDir,
  getAdminUiDir,
  ensureDir,
  safeReadJson,
  safeReadFile,
};
