/**
 * Vercel Serverless Function entry.
 * Crash-proof: health always responds even if the full Express app fails to load.
 */
const express = require('express');
const cors = require('cors');

function createFallbackApp(bootError) {
  const app = express();
  app.use(cors({ origin: '*', credentials: true }));

  function sendOnlineHealth(_req, res) {
    return res.status(200).json({
      status: 'online',
      ok: true,
      timestamp: new Date().toISOString(),
      degraded: true,
      bootError: bootError ? String(bootError.message || bootError) : undefined,
    });
  }

  app.get('/api/health', sendOnlineHealth);
  app.get('/api/status', sendOnlineHealth);
  app.get('/api/v1/health', sendOnlineHealth);

  app.use('/api', (_req, res) => {
    res.status(503).json({
      error: true,
      ok: false,
      code: 'BOOT_FAILED',
      message: 'API boot failed — health is available, other routes are offline.',
      details: bootError ? String(bootError.message || bootError) : 'unknown',
      timestamp: new Date().toISOString(),
    });
  });

  return app;
}

let exportedApp;
try {
  exportedApp = require('../src/server');
} catch (err) {
  console.error('[api/index] Full app load failed:', err);
  exportedApp = createFallbackApp(err);
}

module.exports = exportedApp;
