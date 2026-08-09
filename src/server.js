require('dotenv').config();

const express = require('express');
const cors = require('cors');
const path = require('path');
const { requireAdminPage } = require('./middleware/adminAuth');

const app = express();
const ADMIN_UI_DIR = path.join(__dirname, 'admin-ui');

app.use(
  cors({
    origin: true,
    credentials: true,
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

let db;
try {
  db = require('./db/init');
} catch (err) {
  console.error('[DB] Failed to initialize SQLite database:', err.message);
  process.exit(1);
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

app.get('/api/v1/health', (_req, res) => {
  const tables = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
    .all()
    .map((row) => row.name);

  res.json({
    status: 'ok',
    service: 'REDUE SEO Inspector AI',
    database: 'connected',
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

if (require.main === module) {
  startServer();
}

module.exports = app;
