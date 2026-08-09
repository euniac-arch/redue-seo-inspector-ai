/**
 * FTP / SFTP 접속 테스트 & 원격 경로 스캔 API
 * POST /api/v1/ftp/test
 * POST /api/v1/ftp/scan
 * POST /api/v1/sftp/connect  (alias)
 * POST /api/v1/sftp/test     (alias)
 */

const express = require('express');
const {
  withRemoteClient,
  normalizeRemotePath,
  joinRemote,
  isConnectionError,
  connectionFailedError,
} = require('../engines/remoteFtpClient');
const { isAllowedSourceFile } = require('../engines/patchGenerator');
const { passesPathFilter, matchesIgnoreList } = require('../engines/smartLayoutDetector');

const router = express.Router();

function errorResponse(res, status, code, message, extra = {}) {
  return res.status(status).json({
    error: true,
    ok: false,
    status: 'error',
    code,
    message,
    timestamp: new Date().toISOString(),
    ...extra,
  });
}

function parseConnection(body = {}) {
  const protocol = String(body.protocol || 'sftp').toLowerCase() === 'ftp' ? 'ftp' : 'sftp';
  const host = String(body.host || body.hostname || '').trim();
  const username = String(body.username || body.user || '').trim();
  const password = body.password != null ? String(body.password) : '';
  const targetDirectory = String(
    body.targetDirectory || body.targetPath || body.path || body.remotePath || '/'
  ).trim() || '/';
  let port = Number(body.port);

  if (!Number.isFinite(port) || port <= 0) {
    port = protocol === 'ftp' ? 21 : 22;
  }

  return { protocol, host, port, username, password, targetDirectory };
}

function validateConnection(conn) {
  if (!conn.host) return '호스트(Host)는 필수입니다.';
  if (!conn.username) return 'Username은 필수입니다.';
  if (!conn.password) return 'Password는 필수입니다.';
  return null;
}

function mapListing(listing, targetDirectory) {
  const entries = (listing || []).map((item) => ({
    name: item.name,
    type: item.type === 'd' ? 'directory' : item.type === 'l' ? 'symlink' : 'file',
    size: item.size || 0,
    modifyTime: item.modifyTime || null,
    path: joinRemote(targetDirectory, item.name),
    isSeoRelated: item.type === 'f' && passesPathFilter(item.name) && !matchesIgnoreList(item.name),
    isPatchable: item.type === 'f' && (passesPathFilter(item.name) || isAllowedSourceFile(item.name)),
  }));

  const files = entries.filter((e) => e.type === 'file');
  const directories = entries.filter((e) => e.type === 'directory');
  const patchable = files.filter((e) => e.isPatchable);
  const seoFiles = files.filter((e) => e.isSeoRelated);

  return { entries, files, directories, patchable, seoFiles };
}

/**
 * 실제 FTP/SFTP 접속 + Target Directory 존재 확인 + 목록 반환
 */
async function connectAndScan(connection) {
  const targetDirectory = normalizeRemotePath(connection.targetDirectory || '/');

  return withRemoteClient(connection, async (client) => {
    let listing;
    try {
      listing = await client.list(targetDirectory);
    } catch (err) {
      const wrapped = new Error(
        `원격 작업 경로를 확인할 수 없습니다: ${targetDirectory} (${err.message})`
      );
      wrapped.code = 'TARGET_DIR_NOT_FOUND';
      wrapped.status = 400;
      throw wrapped;
    }

    const mapped = mapListing(listing, targetDirectory);

    return {
      ok: true,
      error: false,
      status: 'success',
      connected: true,
      protocol: client.protocol,
      host: connection.host,
      port: connection.port,
      targetDirectory,
      targetExists: true,
      totalEntries: mapped.entries.length,
      fileCount: mapped.files.length,
      directoryCount: mapped.directories.length,
      seoFileCount: mapped.seoFiles.length,
      patchableFileCount: mapped.patchable.length,
      sampleFiles: mapped.patchable.slice(0, 20).map((f) => f.name),
      files: mapped.files.map((f) => ({
        name: f.name,
        size: f.size,
        path: f.path,
        isSeoRelated: f.isSeoRelated,
        isPatchable: f.isPatchable,
      })),
      directories: mapped.directories.map((d) => ({
        name: d.name,
        path: d.path,
      })),
      entries: mapped.entries,
      message: `접속 성공 · ${targetDirectory} · 파일 ${mapped.files.length}개 / 폴더 ${mapped.directories.length}개 (패치 가능 ${mapped.patchable.length}개)`,
      timestamp: new Date().toISOString(),
    };
  });
}

async function handleTest(req, res) {
  const connection = parseConnection(req.body);
  // URL이 /sftp/* 이면 protocol 강제
  if (req.baseUrl && /\/sftp$/i.test(req.baseUrl)) {
    connection.protocol = 'sftp';
    if (!req.body?.port) connection.port = 22;
  }
  if (req.baseUrl && /\/ftp$/i.test(req.baseUrl) && !req.body?.protocol) {
    // /ftp/* 기본은 body.protocol 우선, 없으면 sftp도 허용(UI가 protocol 전달)
  }

  const validationError = validateConnection(connection);
  if (validationError) {
    return errorResponse(res, 400, 'INVALID_CONNECTION', validationError);
  }

  try {
    const result = await connectAndScan(connection);
    return res.status(200).json(result);
  } catch (err) {
    const fail = isConnectionError(err) ? connectionFailedError(err) : err;
    const status = fail.status || err.status || 400;
    const code = fail.code || err.code || 'REMOTE_CONNECTION_FAILED';
    return errorResponse(
      res,
      status,
      code,
      fail.message || 'FTP 접속 실패: 호스트/포트 정보를 확인하세요',
      {
        protocol: connection.protocol,
        host: connection.host,
        port: connection.port,
        targetDirectory: connection.targetDirectory,
      }
    );
  }
}

async function handleScan(req, res) {
  return handleTest(req, res);
}

// Primary endpoints
router.post('/test', handleTest);
router.post('/scan', handleScan);
router.post('/connect', handleTest);

module.exports = router;
module.exports.handleTest = handleTest;
module.exports.connectAndScan = connectAndScan;
module.exports.parseConnection = parseConnection;
