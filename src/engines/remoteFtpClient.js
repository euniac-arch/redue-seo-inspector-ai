/**
 * FTP / SFTP 원격 클라이언트 추상화
 * - connect 기본 타임아웃 10초
 * - list/IO 작업 타임아웃 및 소켓 에러 캐치
 */

const path = require('path');
const { Writable, Readable } = require('stream');
const ftp = require('basic-ftp');
const SftpClient = require('ssh2-sftp-client');

const DEFAULT_CONNECT_TIMEOUT_MS = 10000;
const DEFAULT_OP_TIMEOUT_MS = 30000;

function normalizeRemotePath(...parts) {
  const joined = parts
    .filter((p) => p != null && String(p).length > 0)
    .map((p) => String(p).replace(/\\/g, '/'))
    .join('/');
  return joined.replace(/\/+/g, '/').replace(/\/$/, '') || '/';
}

function joinRemote(dir, name) {
  if (!dir || dir === '/') return `/${String(name).replace(/^\//, '')}`;
  return normalizeRemotePath(dir, name);
}

function withTimeout(promise, ms, message, code = 'TIMEOUT') {
  let timer;
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => {
      const err = new Error(message);
      err.code = code;
      reject(err);
    }, ms);
  });
  return Promise.race([
    Promise.resolve(promise).finally(() => clearTimeout(timer)),
    timeoutPromise,
  ]);
}

function connectionFailedError(cause) {
  const err = new Error('FTP 접속 실패: 호스트/포트 정보를 확인하세요');
  err.code = 'REMOTE_CONNECTION_FAILED';
  err.status = 400;
  err.cause = cause;
  err.details = cause?.message || String(cause || '');
  return err;
}

function isConnectionError(err) {
  if (!err) return false;
  const code = String(err.code || '').toUpperCase();
  const msg = String(err.message || '').toLowerCase();
  return (
    code === 'TIMEOUT' ||
    code === 'ECONNREFUSED' ||
    code === 'ENOTFOUND' ||
    code === 'EHOSTUNREACH' ||
    code === 'ETIMEDOUT' ||
    code === 'ECONNRESET' ||
    code === 'ERR_SOCKET' ||
    code === 'REMOTE_CONNECTION_FAILED' ||
    /timeout|timed out|econnrefused|enotfound|connect|handshake|authentication|login|auth/i.test(
      msg
    )
  );
}

class FtpRemoteClient {
  constructor({ connectTimeoutMs = DEFAULT_CONNECT_TIMEOUT_MS, opTimeoutMs = DEFAULT_OP_TIMEOUT_MS } = {}) {
    this.connectTimeoutMs = connectTimeoutMs;
    this.opTimeoutMs = opTimeoutMs;
    this.client = new ftp.Client(connectTimeoutMs);
    this.client.ftp.verbose = false;
    this.protocol = 'ftp';
    this._closed = false;
  }

  _attachSocketErrorHandler() {
    try {
      const sock = this.client?.ftp?.socket;
      if (sock && typeof sock.on === 'function' && !sock.__redueErrBound) {
        sock.__redueErrBound = true;
        sock.on('error', () => {
          /* access()/list() promise rejection으로 전달됨 */
        });
      }
    } catch {
      /* ignore */
    }
  }

  async connect({ host, port, username, password }) {
    try {
      await withTimeout(
        (async () => {
          await this.client.access({
            host,
            port: Number(port) || 21,
            user: username,
            password,
            secure: false,
          });
          this._attachSocketErrorHandler();
        })(),
        this.connectTimeoutMs,
        'FTP 접속 실패: 호스트/포트 정보를 확인하세요',
        'TIMEOUT'
      );
    } catch (err) {
      try {
        this.client.close();
      } catch {
        /* ignore */
      }
      if (isConnectionError(err)) throw connectionFailedError(err);
      throw err;
    }
  }

  async list(remoteDir) {
    return withTimeout(
      (async () => {
        const list = await this.client.list(remoteDir || '/');
        return list.map((item) => ({
          name: item.name,
          type: item.isDirectory ? 'd' : item.isSymbolicLink ? 'l' : 'f',
          size: item.size || 0,
          modifyTime: item.modifiedAt || null,
        }));
      })(),
      this.opTimeoutMs,
      `FTP 목록 조회 시간 초과: ${remoteDir || '/'}`,
      'TIMEOUT'
    );
  }

  async downloadBuffer(remotePath) {
    return withTimeout(
      (async () => {
        const chunks = [];
        const writable = new Writable({
          write(chunk, _enc, cb) {
            chunks.push(Buffer.from(chunk));
            cb();
          },
        });
        await this.client.downloadTo(writable, remotePath);
        return Buffer.concat(chunks);
      })(),
      this.opTimeoutMs,
      `FTP 다운로드 시간 초과: ${remotePath}`,
      'TIMEOUT'
    );
  }

  async uploadBuffer(buffer, remotePath) {
    return withTimeout(
      (async () => {
        const readable = Readable.from(buffer);
        await this.client.uploadFrom(readable, remotePath);
      })(),
      this.opTimeoutMs,
      `FTP 업로드 시간 초과: ${remotePath}`,
      'TIMEOUT'
    );
  }

  async exists(remotePath) {
    try {
      await this.client.size(remotePath);
      return true;
    } catch {
      return false;
    }
  }

  async rename(from, to) {
    await this.client.rename(from, to);
  }

  async remove(remotePath) {
    await this.client.remove(remotePath);
  }

  async ensureDir(remoteDir) {
    return withTimeout(
      this.client.ensureDir(remoteDir),
      this.opTimeoutMs,
      `FTP 디렉터리 생성 시간 초과: ${remoteDir}`,
      'TIMEOUT'
    );
  }

  async end() {
    if (this._closed) return;
    this._closed = true;
    this.client.close();
  }
}

class SftpRemoteClient {
  constructor({ connectTimeoutMs = DEFAULT_CONNECT_TIMEOUT_MS, opTimeoutMs = DEFAULT_OP_TIMEOUT_MS } = {}) {
    this.connectTimeoutMs = connectTimeoutMs;
    this.opTimeoutMs = opTimeoutMs;
    this.client = new SftpClient();
    this.protocol = 'sftp';
    this._closed = false;
  }

  async connect({ host, port, username, password }) {
    try {
      await withTimeout(
        this.client.connect({
          host,
          port: Number(port) || 22,
          username,
          password,
          readyTimeout: this.connectTimeoutMs,
          retries: 1,
        }),
        this.connectTimeoutMs,
        'FTP 접속 실패: 호스트/포트 정보를 확인하세요',
        'TIMEOUT'
      );

      // ssh2 하위 소켓 에러 캐치 (미처리 시 프로세스 크래시/행 방지)
      try {
        const raw = this.client.client || this.client.sftp;
        if (raw && typeof raw.on === 'function' && !raw.__redueErrBound) {
          raw.__redueErrBound = true;
          raw.on('error', () => {
            /* connect/list promise 경로로 전달 */
          });
        }
      } catch {
        /* ignore */
      }
    } catch (err) {
      try {
        await this.client.end();
      } catch {
        /* ignore */
      }
      if (isConnectionError(err)) throw connectionFailedError(err);
      throw err;
    }
  }

  async list(remoteDir) {
    return withTimeout(
      (async () => {
        const list = await this.client.list(remoteDir || '/');
        return list.map((item) => ({
          name: item.name,
          type: item.type === 'd' || item.type === 'l' ? item.type : 'f',
          size: item.size || 0,
          modifyTime: item.modifyTime || null,
        }));
      })(),
      this.opTimeoutMs,
      `SFTP 목록 조회 시간 초과: ${remoteDir || '/'}`,
      'TIMEOUT'
    );
  }

  async downloadBuffer(remotePath) {
    return withTimeout(
      this.client.get(remotePath),
      this.opTimeoutMs,
      `SFTP 다운로드 시간 초과: ${remotePath}`,
      'TIMEOUT'
    );
  }

  async uploadBuffer(buffer, remotePath) {
    return withTimeout(
      this.client.put(buffer, remotePath),
      this.opTimeoutMs,
      `SFTP 업로드 시간 초과: ${remotePath}`,
      'TIMEOUT'
    );
  }

  async exists(remotePath) {
    return this.client.exists(remotePath);
  }

  async rename(from, to) {
    await this.client.rename(from, to);
  }

  async remove(remotePath) {
    await this.client.delete(remotePath);
  }

  async ensureDir(remoteDir) {
    return withTimeout(
      this.client.mkdir(remoteDir, true),
      this.opTimeoutMs,
      `SFTP 디렉터리 생성 시간 초과: ${remoteDir}`,
      'TIMEOUT'
    );
  }

  async end() {
    if (this._closed) return;
    this._closed = true;
    await this.client.end();
  }
}

async function createRemoteClient(protocol, options = {}) {
  const proto = String(protocol || 'sftp').toLowerCase();
  if (proto === 'ftp') return new FtpRemoteClient(options);
  return new SftpRemoteClient(options);
}

async function withRemoteClient(config, fn) {
  const client = await createRemoteClient(config.protocol);
  try {
    await client.connect(config);
    return await fn(client);
  } catch (err) {
    if (isConnectionError(err) && err.code !== 'REMOTE_CONNECTION_FAILED') {
      throw connectionFailedError(err);
    }
    throw err;
  } finally {
    try {
      await client.end();
    } catch {
      /* ignore close errors */
    }
  }
}

module.exports = {
  createRemoteClient,
  withRemoteClient,
  normalizeRemotePath,
  joinRemote,
  FtpRemoteClient,
  SftpRemoteClient,
  withTimeout,
  connectionFailedError,
  isConnectionError,
  DEFAULT_CONNECT_TIMEOUT_MS,
  DEFAULT_OP_TIMEOUT_MS,
};
