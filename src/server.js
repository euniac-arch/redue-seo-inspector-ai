require('dotenv').config();

const express = require('express');
const cors = require('cors');
const path = require('path');
const { requireAdminPage } = require('./middleware/adminAuth');

/** Env var guards — log missing keys so Vercel/local misconfig is visible in logs */
(function guardEnvVars() {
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
})();

const app = express();
const ADMIN_UI_DIR = path.join(__dirname, 'admin-ui');

/** CORS: allow all Origins (incl. Vercel preview/production domains) */
app.use(
  cors({
    origin: true,
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'Accept'],
    exposedHeaders: [
      'Content-Disposition',
      'X-Proposal-Format',
      'X-File-Url',
      'X-Estimated-Hours',
      'X-Total-Estimate-KRW',
      'X-Projected-Score',
      'X-Current-Score',
      'X-Roi-Multiple',
      'X-Ai-Generated',
      'X-Hybrid-Mode',
      'X-Provider',
      'X-Model',
    ],
  })
);
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

let db = null;
try {
  db = require('./db/init');
} catch (err) {
  console.error('[DB] Failed to initialize SQLite database:', err.message);
  // Local CLI: hard-fail. Vercel/serverless: soft-fail so health routes can still answer.
  if (process.env.NODE_ENV !== 'production' && require.main === module) {
    process.exit(1);
  }
  console.warn('[DB] Continuing without database (production/serverless soft-fail).');
}

app.locals.db = db;

/** —— Admin pages (auth-gated; templates outside public/) —— */
app.get('/admin', (_req, res) => res.redirect('/admin/inquiries'));
app.get('/admin/login', (_req, res) => {
  res.sendFile(path.join(ADMIN_UI_DIR, 'login.html'));
});
app.get('/admin/inquiries', requireAdminPage, (_req, res) => {
  res.sendFile(path.join(ADMIN_UI_DIR, 'inquiries.html'));
});
app.get('/admin/inquiries/:id', requireAdminPage, (_req, res) => {
  res.sendFile(path.join(ADMIN_UI_DIR, 'inquiry-detail.html'));
});

app.use(express.static(path.join(__dirname, '../public')));
app.use('/storage', express.static(path.join(__dirname, '../storage')));

app.get('/about-seo-geo', (_req, res) => {
  res.sendFile(path.join(__dirname, '../public/about-seo-geo.html'));
});

app.get('/portfolio', (_req, res) => {
  res.sendFile(path.join(__dirname, '../public/portfolio.html'));
});

app.get('/services', (_req, res) => {
  res.sendFile(path.join(__dirname, '../public/services.html'));
});

app.get('/patch/result', (_req, res) => {
  res.sendFile(path.join(__dirname, '../public/patch-result.html'));
});

/** Lightweight health probes for Vercel / load balancers */
function sendOnlineHealth(_req, res) {
  res.status(200).json({ status: 'online', ok: true });
}
app.get('/api/health', sendOnlineHealth);
app.get('/api/status', sendOnlineHealth);

app.get('/api/v1/health', (_req, res) => {
  let tables = [];
  let database = 'disconnected';

  if (db) {
    try {
      tables = db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
        .all()
        .map((row) => row.name);
      database = 'connected';
    } catch (err) {
      console.error('[Health] DB probe failed:', err.message);
      database = 'error';
    }
  }

  res.status(200).json({
    status: 'ok',
    ok: true,
    service: 'REDUE SEO Inspector AI',
    database,
    tables,
    timestamp: new Date().toISOString(),
  });
});

const contactRoutes = require('./routes/contactRoutes');
app.use('/api/contact', contactRoutes);
app.use('/api/v1/contact', contactRoutes);
app.use('/api/v1/admin', require('./routes/adminRoutes'));

app.use('/api/v1/audits', require('./routes/auditRoutes'));
app.use('/api/v1/projects', require('./routes/projectRoutes'));
app.use('/api/v1/patch', require('./routes/patchRoutes'));
app.use('/api/v1/reports', require('./routes/reportRoutes'));
app.use('/api/v1/inject', require('./routes/injectRoutes'));

const proposalRoutes = require('./routes/proposalRoutes');
app.use('/api/proposal', proposalRoutes);
app.use('/api/v1/proposal', proposalRoutes);

// FTP/SFTP 전용 엔드포인트 (접속 테스트 · 경로 스캔)
const ftpRoutes = require('./routes/ftpRoutes');
app.use('/api/v1/ftp', ftpRoutes);
app.use('/api/v1/sftp', ftpRoutes);

app.use('/api/v1', (_req, res) => {
  res.status(404).json({
    error: true,
    code: 'NOT_FOUND',
    message: '존재하지 않는 API 엔드포인트입니다.',
    path: _req.originalUrl,
  });
});

/** Prevent Express default HTML 404/500 pages for any unmatched /api/* path */
app.use('/api', (_req, res) => {
  res.status(404).json({
    error: 'API 엔드포인트를 찾을 수 없습니다',
    details: _req.originalUrl,
    path: _req.originalUrl,
  });
});

app.use((err, req, res, _next) => {
  console.error('[Server Error]', err);
  if (res.headersSent) return;
  if (req.path?.startsWith('/api') || req.originalUrl?.startsWith('/api')) {
    return res.status(err.status || 500).json({
      error: err.message || '서버 내부 오류가 발생했습니다.',
      details: err.details || err.message || '서버 내부 오류가 발생했습니다.',
      code: err.code || 'INTERNAL_SERVER_ERROR',
    });
  }
  res.status(err.status || 500).json({
    error: true,
    code: err.code || 'INTERNAL_SERVER_ERROR',
    message: err.message || '서버 내부 오류가 발생했습니다.',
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
  const isProduction = process.env.NODE_ENV === 'production';
  const maxAttempts = isProduction ? 1 : 10;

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

/** Local only — skip app.listen on Vercel (NODE_ENV=production) serverless */
if (process.env.NODE_ENV !== 'production') {
  if (require.main === module) {
    startServer();
  }
}

/** Vercel Serverless / require() consumers */
module.exports = app;
