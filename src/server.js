require('dotenv').config();

const express = require('express');
const cors = require('cors');
const path = require('path');
const {
  getPublicDir,
  getAdminUiDir,
  getStorageDir,
  safeReadJson,
} = require('./utils/paths');

/** Env var guards — log missing keys (never crash) */
(function guardEnvVars() {
  try {
    const keys = [
      'OPENAI_API_KEY',
      'ANTHROPIC_API_KEY',
      'ADMIN_PASSWORD',
      'ADMIN_SESSION_SECRET',
      'SMTP_HOST',
      'SMTP_USER',
      'SMTP_PASS',
    ];
    for (const key of keys) {
      if (!process.env[key]) {
        console.warn(`[Env] ${key} is not set — related features may be limited or unavailable.`);
      }
    }
    if (!process.env.OPENAI_API_KEY && !process.env.ANTHROPIC_API_KEY) {
      console.warn(
        '[Env] Neither OPENAI_API_KEY nor ANTHROPIC_API_KEY is configured. AI features will use rule-based fallbacks.'
      );
    }
  } catch (err) {
    console.warn('[Env] guard failed:', err.message);
  }
})();

const app = express();

/** CORS — allow all origins (incl. Vercel domains) */
app.use(cors({ origin: '*', credentials: true }));
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));

/**
 * Health checks FIRST — no DB / filesystem / heavy requires.
 * Must stay above every other route registration.
 */
function sendOnlineHealth(_req, res) {
  return res.status(200).json({
    status: 'online',
    ok: true,
    timestamp: new Date().toISOString(),
  });
}
app.get('/api/health', sendOnlineHealth);
app.get('/api/status', sendOnlineHealth);
app.get('/api/v1/health', sendOnlineHealth);

/** Soft DB init — never crash the serverless function */
let db = null;
try {
  db = require('./db/init');
} catch (err) {
  console.error('[DB] require failed:', err.message);
  db = null;
}
app.locals.db = db;

const ADMIN_UI_DIR = getAdminUiDir();
const PUBLIC_DIR = getPublicDir();
const STORAGE_DIR = getStorageDir();

/** Safe route mount — one bad require must not kill the whole app */
function safeMount(mountPath, loader) {
  try {
    const router = loader();
    app.use(mountPath, router);
  } catch (err) {
    console.error(`[Routes] Failed to mount ${mountPath}:`, err.message);
    app.use(mountPath, (_req, res) => {
      res.status(503).json({
        error: true,
        ok: false,
        code: 'ROUTE_UNAVAILABLE',
        message: `${mountPath} is temporarily unavailable.`,
        details: err.message,
        timestamp: new Date().toISOString(),
      });
    });
  }
}

/** Admin pages (optional — skip if templates missing) */
try {
  const { requireAdminPage } = require('./middleware/adminAuth');
  app.get('/admin', (_req, res) => res.redirect('/admin/inquiries'));
  app.get('/admin/login', (_req, res) => {
    try {
      res.sendFile(path.join(ADMIN_UI_DIR, 'login.html'));
    } catch (err) {
      res.status(404).json({ error: true, message: err.message });
    }
  });
  app.get('/admin/inquiries', requireAdminPage, (_req, res) => {
    try {
      res.sendFile(path.join(ADMIN_UI_DIR, 'inquiries.html'));
    } catch (err) {
      res.status(404).json({ error: true, message: err.message });
    }
  });
  app.get('/admin/inquiries/:id', requireAdminPage, (_req, res) => {
    try {
      res.sendFile(path.join(ADMIN_UI_DIR, 'inquiry-detail.html'));
    } catch (err) {
      res.status(404).json({ error: true, message: err.message });
    }
  });
} catch (err) {
  console.warn('[Admin] UI routes skipped:', err.message);
}

try {
  app.use(express.static(PUBLIC_DIR));
  app.use('/storage', express.static(STORAGE_DIR));
} catch (err) {
  console.warn('[Static] mount skipped:', err.message);
}

app.get('/about-seo-geo', (_req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'about-seo-geo.html'), (err) => {
    if (err) res.status(404).json({ error: true, message: 'Page not found' });
  });
});
app.get('/portfolio', (_req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'portfolio.html'), (err) => {
    if (err) res.status(404).json({ error: true, message: 'Page not found' });
  });
});
app.get('/services', (_req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'services.html'), (err) => {
    if (err) res.status(404).json({ error: true, message: 'Page not found' });
  });
});
app.get('/patch/result', (_req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'patch-result.html'), (err) => {
    if (err) res.status(404).json({ error: true, message: 'Page not found' });
  });
});

/** Optional local JSON config probe (never throws) */
safeReadJson(path.join(process.cwd(), 'package.json'), {});

safeMount('/api/contact', () => require('./routes/contactRoutes'));
safeMount('/api/v1/contact', () => require('./routes/contactRoutes'));
safeMount('/api/v1/admin', () => require('./routes/adminRoutes'));
safeMount('/api/v1/audits', () => require('./routes/auditRoutes'));
safeMount('/api/v1/projects', () => require('./routes/projectRoutes'));
safeMount('/api/v1/patch', () => require('./routes/patchRoutes'));
safeMount('/api/v1/reports', () => require('./routes/reportRoutes'));
safeMount('/api/v1/inject', () => require('./routes/injectRoutes'));
safeMount('/api/proposal', () => require('./routes/proposalRoutes'));
safeMount('/api/v1/proposal', () => require('./routes/proposalRoutes'));
safeMount('/api/v1/ftp', () => require('./routes/ftpRoutes'));
safeMount('/api/v1/sftp', () => require('./routes/ftpRoutes'));

app.use('/api/v1', (_req, res) => {
  res.status(404).json({
    error: true,
    code: 'NOT_FOUND',
    message: '존재하지 않는 API 엔드포인트입니다.',
    path: _req.originalUrl,
    timestamp: new Date().toISOString(),
  });
});

app.use('/api', (_req, res) => {
  res.status(404).json({
    error: 'API 엔드포인트를 찾을 수 없습니다',
    details: _req.originalUrl,
    path: _req.originalUrl,
    timestamp: new Date().toISOString(),
  });
});

app.use((err, req, res, _next) => {
  console.error('[Server Error]', err);
  if (res.headersSent) return;
  const payload = {
    error: err.message || '서버 내부 오류가 발생했습니다.',
    details: err.details || err.message || '서버 내부 오류가 발생했습니다.',
    code: err.code || 'INTERNAL_SERVER_ERROR',
    ok: false,
    timestamp: new Date().toISOString(),
  };
  if (req.path?.startsWith('/api') || req.originalUrl?.startsWith('/api')) {
    return res.status(err.status || 500).json(payload);
  }
  res.status(err.status || 500).json({
    error: true,
    code: payload.code,
    message: payload.error,
    timestamp: payload.timestamp,
  });
});

function tryListen(port) {
  return new Promise((resolve, reject) => {
    const server = app.listen(port, () => resolve({ server, port }));
    server.on('error', reject);
  });
}

function printPortInUseHelp(port) {
  console.error(`\n[Server] 포트 ${port}이(가) 이미 사용 중입니다 (EADDRINUSE).`);
  console.error('  해결 방법:');
  console.error(`  1) 점유 프로세스 종료: netstat -ano | findstr :${port}`);
  console.error('                  taskkill /PID <PID> /F');
  console.error(`  2) 다른 포트 사용:  set PORT=3001 && npm run dev\n`);
}

async function startServer() {
  const basePort = Number(process.env.PORT) || 3000;
  const maxAttempts = 10;

  for (let i = 0; i < maxAttempts; i += 1) {
    const port = basePort + i;
    try {
      const { port: boundPort } = await tryListen(port);

      if (boundPort !== basePort) {
        console.warn(`[Server] 포트 ${basePort} 사용 중 → ${boundPort}으로 시작합니다.`);
      }

      console.log(`REDUE SEO Inspector AI Server Started on http://localhost:${boundPort}`);
      return;
    } catch (err) {
      if (err.code === 'EADDRINUSE' && i < maxAttempts - 1) {
        continue;
      }

      if (err.code === 'EADDRINUSE') {
        printPortInUseHelp(basePort);
      } else {
        console.error('[Server] Failed to start:', err.message);
      }
      process.exit(1);
    }
  }
}

/** Local only — never bind a port on Vercel production serverless */
if (process.env.NODE_ENV !== 'production') {
  if (require.main === module) {
    startServer();
  }
}

module.exports = app;
