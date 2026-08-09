const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const backups = fs
  .readdirSync(path.join(ROOT, 'storage/backups'))
  .filter((n) => n.startsWith('euniac.mycafe24.com_'))
  .sort()
  .reverse();
const latest = path.join(ROOT, 'storage/backups', backups[0]);
const deploy = path.join(ROOT, 'storage/uploads/euniac_seo_patch_diagnosis_20260808');

console.log('latest backup:', backups[0]);

function analyze(label, file) {
  if (!fs.existsSync(file)) {
    console.log(JSON.stringify({ label, status: 'MISSING' }));
    return null;
  }
  const t = fs.readFileSync(file, 'utf8');
  const descs = [...t.matchAll(/name=["']description["'][^>]*content=["']([^"']*)["']/gi)].map(
    (m) => m[1]
  );
  const descVar = (t.match(/\$redue_seo_desc\s*=\s*'([^']*)'/) || [])[1];
  const httpBad = [
    ...t.matchAll(/http:\/\/(?!schema\.org)[^\s"'<>]+/g),
  ]
    .map((m) => m[0])
    .filter((u) => /euniac|redue\.kr/i.test(u));
  const h1 = (t.match(/<h1\b/gi) || []).length;
  const logoH1 = /<h1[^>]*class=["'][^"']*logo/i.test(t);
  const httpsOk = /https:\/\/euniac\.mycafe24\.com/.test(t);
  const schema = /application\/ld\+json/.test(t);
  const smarty = /\{\$/.test(t);
  const autofix = (t.match(/REDUE SEO Inspector AI Auto-Fix/g) || []).length;
  const shortDesc =
    descs.some((d) => [...d].length < 80) || (descVar ? [...descVar].length < 80 : false);
  const multiDesc = descs.length > 1 || (descs.length === 0 && (t.match(/name=["']description["']/g) || []).length > 1);
  const descEchoCount = (t.match(/name=["']description["']/g) || []).length;

  const report = {
    label,
    file: path.basename(file),
    descEchoCount,
    descLens: descs.map((d) => [...d].length),
    descVarLen: descVar ? [...descVar].length : null,
    httpBad: [...new Set(httpBad)],
    h1,
    logoH1,
    httpsOk,
    schema,
    smarty,
    autofix,
    shortDesc,
    needsWork: Boolean(
      smarty ||
        httpBad.length ||
        logoH1 ||
        h1 > 1 ||
        shortDesc ||
        descEchoCount > 1 ||
        autofix > 0
    ),
  };
  console.log(JSON.stringify(report));
  return report;
}

const files = ['head.sub.php', 'head.php', 'index.php', 'index_old.html', 'tail.php', 'tail.sub.php'];
const results = [];
for (const f of files) {
  results.push(analyze('backup', path.join(latest, f)));
  results.push(analyze('deploy', path.join(deploy, 'gnuboard_sources', f)));
}
results.push(analyze('deploy', path.join(deploy, 'robots.txt')));

const needs = results.filter((r) => r && r.needsWork);
const ok = results.filter((r) => r && !r.needsWork && r.status !== 'MISSING');
console.log('\n=== NEEDS WORK ===');
needs.forEach((r) => console.log(r.label + '/' + r.file));
console.log('\n=== OK / SKIP ===');
ok.forEach((r) => console.log(r.label + '/' + r.file));
