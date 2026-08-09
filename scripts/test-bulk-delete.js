/**
 * End-to-end smoke test for project/audit bulk-delete APIs.
 * Usage: node scripts/test-bulk-delete.js [baseUrl]
 */
const base = process.argv[2] || 'http://localhost:3000';

async function json(res) {
  const data = await res.json().catch(() => ({}));
  return { status: res.status, ok: res.ok, data };
}

async function main() {
  const health = await json(await fetch(`${base}/api/v1/health`));
  if (!health.ok) throw new Error(`health failed: ${health.status}`);

  // Create disposable project
  const created = await json(
    await fetch(`${base}/api/v1/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: `DELETE-TEST-${Date.now()}`,
        targetUrl: `https://delete-test-${Date.now()}.example.com`,
        cmsType: 'UNKNOWN',
      }),
    })
  );
  if (!created.ok) throw new Error(`create project failed: ${JSON.stringify(created.data)}`);
  const projectId = created.data.id;
  console.log('created project', projectId);

  // Insert a fake audit row via sqlite would be ideal; instead verify project delete API
  const delOne = await json(
    await fetch(`${base}/api/v1/projects/bulk-delete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids: [projectId] }),
    })
  );
  console.log('delete project', delOne);

  const list = await json(await fetch(`${base}/api/v1/projects`));
  const stillThere = (list.data.projects || []).some((p) => p.id === projectId);
  if (stillThere) throw new Error('project still present after delete');

  // Create another project then delete via verifying audits endpoint exists
  const created2 = await json(
    await fetch(`${base}/api/v1/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: `DELETE-TEST-AUDIT-${Date.now()}`,
        targetUrl: `https://delete-audit-${Date.now()}.example.com`,
        cmsType: 'UNKNOWN',
      }),
    })
  );
  const projectId2 = created2.data.id;

  // Use DB helper for audit insert through raw require (same process DB file)
  const db = require('../src/db/init');
  const auditId = `audit-del-test-${Date.now()}`;
  db.prepare(
    `INSERT INTO audits (id, project_id, target_url, status, overall_score)
     VALUES (?, ?, ?, 'COMPLETED', 80)`
  ).run(auditId, projectId2, created2.data.targetUrl);

  const delAudit = await json(
    await fetch(`${base}/api/v1/audits/bulk-delete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids: [auditId] }),
    })
  );
  console.log('delete audit', delAudit);

  const auditGone = !db.prepare('SELECT id FROM audits WHERE id = ?').get(auditId);
  if (!auditGone) throw new Error('audit still in DB after delete');

  // cleanup project
  await fetch(`${base}/api/v1/projects/bulk-delete`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ids: [projectId2] }),
  });

  console.log(JSON.stringify({ ok: true, projectDeleted: !stillThere, auditDeleted: auditGone }, null, 2));
}

main().catch((err) => {
  console.error('FAIL', err.message);
  process.exit(1);
});
