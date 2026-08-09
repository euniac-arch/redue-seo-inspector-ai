#!/usr/bin/env node
/**
 * REDUE SEO Inspector AI — End-to-End Integration Test
 *
 * Usage:
 *   npm run test:integration
 *   TEST_PORT=3099 node scripts/integration-test.js
 *
 * Spawns a temporary server, runs API smoke tests, then shuts down.
 */

const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const TEST_PORT = Number(process.env.TEST_PORT) || 3099;
const BASE_URL = `http://127.0.0.1:${TEST_PORT}`;
const AUDIT_TIMEOUT_MS = Number(process.env.AUDIT_TIMEOUT_MS) || 90000;
const POLL_INTERVAL_MS = 2000;

let serverProcess = null;
let passed = 0;
let failed = 0;

function log(msg, type = 'info') {
  const prefix = { info: '  ', pass: '✓ ', fail: '✗ ', step: '→ ' }[type] || '  ';
  console.log(`${prefix}${msg}`);
}

function assert(condition, message) {
  if (condition) {
    passed += 1;
    log(message, 'pass');
    return true;
  }
  failed += 1;
  log(message, 'fail');
  return false;
}

async function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchJson(url, options = {}) {
  const res = await fetch(url, options);
  let data = null;
  const text = await res.text();
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text };
  }
  return { res, data };
}

function startServer() {
  return new Promise((resolve, reject) => {
    const env = {
      ...process.env,
      PORT: String(TEST_PORT),
      NODE_ENV: 'test',
    };

    serverProcess = spawn('node', ['src/server.js'], {
      cwd: path.join(__dirname, '..'),
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let started = false;

    const onData = (chunk) => {
      const text = chunk.toString();
      if (!started && text.includes('Server Started')) {
        started = true;
        resolve();
      }
    };

    serverProcess.stdout.on('data', onData);
    serverProcess.stderr.on('data', onData);

    serverProcess.on('error', reject);
    serverProcess.on('exit', (code) => {
      if (!started) reject(new Error(`Server exited early with code ${code}`));
    });

    setTimeout(() => {
      if (!started) reject(new Error('Server startup timeout (15s)'));
    }, 15000);
  });
}

function stopServer() {
  return new Promise((resolve) => {
    if (!serverProcess) return resolve();
    serverProcess.on('exit', () => resolve());
    serverProcess.kill('SIGTERM');
    setTimeout(() => {
      if (serverProcess && !serverProcess.killed) {
        serverProcess.kill('SIGKILL');
      }
      resolve();
    }, 3000);
  });
}

async function waitForAudit(auditId) {
  const deadline = Date.now() + AUDIT_TIMEOUT_MS;

  while (Date.now() < deadline) {
    const { res, data } = await fetchJson(`${BASE_URL}/api/v1/audits/${auditId}`);
    if (!res.ok) throw new Error(`Audit poll failed: ${res.status}`);

    if (data.status === 'COMPLETED' || data.status === 'FAILED') {
      return data;
    }
    await sleep(POLL_INTERVAL_MS);
  }

  throw new Error(`Audit ${auditId} did not complete within ${AUDIT_TIMEOUT_MS}ms`);
}

async function testHealth() {
  log('Health check', 'step');
  const { res, data } = await fetchJson(`${BASE_URL}/api/v1/health`);
  assert(res.ok, `GET /api/v1/health → ${res.status}`);
  assert(data.status === 'ok', 'Health status is ok');
  assert(Array.isArray(data.tables) && data.tables.includes('audits'), 'DB tables include audits');
}

async function testStaticFiles() {
  log('Static files', 'step');
  const index = await fetch(`${BASE_URL}/`);
  assert(index.ok, `GET / → ${index.status}`);

  const dashboard = await fetch(`${BASE_URL}/dashboard.html`);
  assert(dashboard.ok, `GET /dashboard.html → ${dashboard.status}`);
}

async function testAuditFlow() {
  log('SEO audit flow', 'step');
  const { res, data } = await fetchJson(`${BASE_URL}/api/v1/audits`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url: 'https://example.com', cmsType: 'Gnuboard' }),
  });

  assert(res.status === 202, `POST /api/v1/audits → ${res.status}`);
  assert(Boolean(data.auditId), 'auditId returned');

  const audit = await waitForAudit(data.auditId);
  assert(audit.status === 'COMPLETED', `Audit completed (status=${audit.status})`);
  assert(typeof audit.overallScore === 'number', `Overall score: ${audit.overallScore}`);
  assert(Array.isArray(audit.issues) && audit.issues.length > 0, `Issues found: ${audit.issues?.length}`);
  assert(Boolean(audit.aiSummary), 'AI summary generated');

  const withCms = audit.issues.filter((i) => i.cmsCode);
  assert(withCms.length > 0, `Issues with CMS code: ${withCms.length}`);

  return audit;
}

async function testPatchGeneration(auditId) {
  log('Patch generation', 'step');

  const sampleHtml = `<!DOCTYPE html>
<html>
<head>
<meta charset="UTF-8">
<title>Integration Test</title>
</head>
<body><h1>Test</h1></body>
</html>`;

  const formData = new FormData();
  formData.append('file', new Blob([sampleHtml], { type: 'text/html' }), 'head.php');
  formData.append('auditId', auditId);
  formData.append('cmsType', 'Gnuboard');

  const res = await fetch(`${BASE_URL}/api/v1/patch/generate`, {
    method: 'POST',
    body: formData,
  });
  const data = await res.json();

  assert(res.ok, `POST /api/v1/patch/generate → ${res.status}`);
  assert(Boolean(data.patchId), 'patchId returned');
  assert(Boolean(data.gitUnifiedDiff), 'gitUnifiedDiff generated');
  assert(Boolean(data.patchedFileUrl), 'patchedFileUrl returned');

  if (data.patchedFileUrl) {
    const patchedRes = await fetch(`${BASE_URL}${data.patchedFileUrl}`);
    assert(patchedRes.ok, `Patched file downloadable → ${patchedRes.status}`);
  }

  return data;
}

async function testReportGeneration(auditId) {
  log('PDF & Excel report generation', 'step');

  const { res, data } = await fetchJson(`${BASE_URL}/api/v1/reports/proposal`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      auditId,
      clientName: 'Integration Test Client',
      agencyName: 'REDUE AI Studio',
      hourlyRateKRW: 50000,
    }),
  });

  assert(res.ok, `POST /api/v1/reports/proposal → ${res.status}`);
  assert(Boolean(data.proposalPdfUrl), 'proposalPdfUrl returned');
  assert(Boolean(data.excelUrl), 'excelUrl returned');
  assert(typeof data.estimatedHours === 'number', `estimatedHours: ${data.estimatedHours}`);
  assert(typeof data.totalEstimateKRW === 'number', `totalEstimateKRW: ${data.totalEstimateKRW}`);

  if (data.proposalPdfUrl) {
    const pdfRes = await fetch(`${BASE_URL}${data.proposalPdfUrl}`);
    assert(pdfRes.ok, `PDF downloadable → ${pdfRes.status}`);
    const buf = Buffer.from(await pdfRes.arrayBuffer());
    assert(buf.length > 1000, `PDF size OK (${buf.length} bytes)`);
  }

  if (data.excelUrl) {
    const xlsxRes = await fetch(`${BASE_URL}${data.excelUrl}`);
    assert(xlsxRes.ok, `Excel downloadable → ${xlsxRes.status}`);
  }

  return data;
}

async function testInvalidUrl() {
  log('Error handling (invalid URL body)', 'step');
  const { res, data } = await fetchJson(`${BASE_URL}/api/v1/audits`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  });
  assert(res.status === 400, `Missing URL returns 400 → ${res.status}`);
  assert(data.error === true, 'Error response has error:true');
}

async function main() {
  console.log('\nREDUE SEO Inspector AI — Integration Tests');
  console.log(`Target: ${BASE_URL}\n`);

  try {
    log('Starting test server...', 'step');
    await startServer();
    await sleep(500);

    await testHealth();
    await testStaticFiles();
    await testInvalidUrl();
    const audit = await testAuditFlow();
    await testPatchGeneration(audit.auditId);
    await testReportGeneration(audit.auditId);
  } catch (err) {
    failed += 1;
    log(`Unhandled error: ${err.message}`, 'fail');
    if (process.env.DEBUG) console.error(err);
  } finally {
    await stopServer();
  }

  console.log('\n────────────────────────────────');
  console.log(`Results: ${passed} passed, ${failed} failed`);
  console.log('────────────────────────────────\n');

  process.exit(failed > 0 ? 1 : 0);
}

main();
