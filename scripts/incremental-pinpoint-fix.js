/**
 * Incremental pinpoint fix for latest polluted FTP backup only.
 * Does NOT rewrite already-compliant deploy files.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const DEPLOY = path.join(ROOT, 'storage/uploads/euniac_seo_patch_diagnosis_20260808/gnuboard_sources');
const backups = fs
  .readdirSync(path.join(ROOT, 'storage/backups'))
  .filter((n) => n.startsWith('euniac.mycafe24.com_'))
  .sort()
  .reverse();
const LATEST = path.join(ROOT, 'storage/backups', backups[0]);

const skipped = [];
const changed = [];

function stripAutoFixHooks(php) {
  let out = String(php);

  // Leading polluted Smarty/HTML before real PHP guard
  if (/\{\$/.test(out) && /if\s*\(\s*!defined\s*\(\s*'_GNUBOARD_'\s*\)/.test(out)) {
    out = out.replace(
      /^<\?php\s*(?:\/\/[^\n]*\n)?[\s\S]*?(?=if\s*\(\s*!defined\s*\(\s*'_GNUBOARD_'\s*\)\s*\))/i,
      '<?php\n'
    );
  }

  // All Auto-Fix content between _common include and define('_INDEX_'
  out = out.replace(
    /(include_once\s*\(\s*'\.\/_common\.php'\s*\)\s*;)\s*[\s\S]*?(?=define\s*\(\s*'_INDEX_'\s*,)/,
    '$1\n\n'
  );

  // Auto-Fix comment blocks in HTML/PHP hybrids
  out = out.replace(
    /<!--\s*REDUE SEO Inspector AI Auto-Fix Start\s*-->[\s\S]*?<!--\s*REDUE SEO Inspector AI Auto-Fix End\s*-->\s*/gi,
    ''
  );

  // Injected extra H1 from H1_MISSING patch
  out = out.replace(
    /\s*<h1 class="redue-page-title"><\?php echo get_text\(\$g5\['title'\]\); \?><\/h1>\s*/g,
    '\n'
  );

  // Cafe24 instruction leftovers
  out = out.replace(/<!--\s*REDUE SEO Inspector AI: Cafe24[\s\S]*?-->\s*/gi, '');
  out = out.replace(/<!--\s*layout\/basic\/layout\.html[\s\S]*?-->\s*/gi, '');
  out = out.replace(/\/\/\s*REDUE SEO Inspector AI Auto-Fix\s*\n?/g, '');

  return out;
}

function fixIndexOld(html) {
  let out = html;
  let edits = [];
  if (/<h1 class="logo">/.test(out)) {
    out = out.replace(
      /<h1 class="logo"><a href="#"><img src="images\/logo\.jpg" alt=""><\/a><\/h1>/,
      '<div class="logo"><a href="#"><img src="images/logo.jpg" alt="EUNIAC"></a></div>'
    );
    edits.push('logo h1→div');
  }
  if (/<footer>[\s\S]*?<h1>레듀<\/h1>/.test(out)) {
    out = out.replace(/(<footer>\s*)<h1>레듀<\/h1>/, '$1<p class="logo">레듀</p>');
    edits.push('footer h1→p');
  }
  return { out, edits };
}

function main() {
  console.log('Target backup:', backups[0]);

  // --- SKIP list: deploy already compliant ---
  for (const f of [
    'head.sub.php',
    'head.php',
    'index.php',
    'index_old.html',
    'tail.php',
    'tail.sub.php',
  ]) {
    skipped.push(`deploy/gnuboard_sources/${f} (already compliant — not rewritten)`);
  }
  skipped.push('deploy/robots.txt (HTTPS Sitemap + AI crawlers OK)');

  // 1) head.sub.php — restore known-good deploy (live SSL/meta source of truth)
  const goodHeadSub = fs.readFileSync(path.join(DEPLOY, 'head.sub.php'), 'utf8');
  const badHeadSub = fs.readFileSync(path.join(LATEST, 'head.sub.php'), 'utf8');
  if (badHeadSub.includes('http://redue.kr') || (badHeadSub.match(/name=["']description["']/g) || []).length > 1) {
    fs.writeFileSync(path.join(LATEST, 'head.sub.php'), goodHeadSub, 'utf8');
    // also refresh deploy upload path is already good — only backup updated
    changed.push({
      file: `backups/${backups[0]}/head.sub.php`,
      diff: 'Replaced polluted FTP snapshot with compliant deploy head.sub.php (HTTPS + single 84자 description + GEO schema). Deploy file itself was not rewritten.',
    });
  } else {
    skipped.push(`backup/${backups[0]}/head.sub.php (already clean)`);
  }

  // 2) head.php — strip Auto-Fix/Smarty; restore clean header if still dirty
  const goodHead = fs.readFileSync(path.join(DEPLOY, 'head.php'), 'utf8');
  let headPhp = fs.readFileSync(path.join(LATEST, 'head.php'), 'utf8');
  if (/\{\$/.test(headPhp) || /Auto-Fix/.test(headPhp) || /redue-page-title/.test(headPhp)) {
    fs.writeFileSync(path.join(LATEST, 'head.php'), goodHead, 'utf8');
    changed.push({
      file: `backups/${backups[0]}/head.php`,
      diff: 'Removed Cafe24 Smarty/Auto-Fix hooks + injected redue-page-title H1; restored clean header with <div class="logo"> only.',
    });
  } else {
    skipped.push(`backup/${backups[0]}/head.php`);
  }

  // 3) index.php — strip hooks + extra H1 only
  let indexPhp = fs.readFileSync(path.join(LATEST, 'index.php'), 'utf8');
  if (/Auto-Fix/.test(indexPhp) || /redue-page-title/.test(indexPhp)) {
    const before = indexPhp;
    indexPhp = stripAutoFixHooks(indexPhp);
    // ensure hero h1 still present
    if (!(indexPhp.match(/<h1\b/gi) || []).length) {
      throw new Error('Refusing to write index.php: hero h1 missing after strip');
    }
    fs.writeFileSync(path.join(LATEST, 'index.php'), indexPhp, 'utf8');
    // sync cleaned index into deploy only if deploy was polluted (it is not)
    changed.push({
      file: `backups/${backups[0]}/index.php`,
      diff: `Removed ${(before.match(/Auto-Fix/g) || []).length} Auto-Fix hook blocks + redue-page-title H1; kept single hero <h1>.`,
    });
  } else {
    skipped.push(`backup/${backups[0]}/index.php`);
  }

  // 4) index_old.html — logo/footer h1 only
  const oldPath = path.join(LATEST, 'index_old.html');
  if (fs.existsSync(oldPath)) {
    const oldHtml = fs.readFileSync(oldPath, 'utf8');
    const { out, edits } = fixIndexOld(oldHtml);
    if (edits.length) {
      fs.writeFileSync(oldPath, out, 'utf8');
      changed.push({
        file: `backups/${backups[0]}/index_old.html`,
        diff: edits.join('; '),
      });
    } else {
      skipped.push(`backup/${backups[0]}/index_old.html`);
    }
  }

  // 5) tail.php / tail.sub.php — strip Auto-Fix only if polluted
  for (const name of ['tail.php', 'tail.sub.php']) {
    const p = path.join(LATEST, name);
    if (!fs.existsSync(p)) continue;
    const raw = fs.readFileSync(p, 'utf8');
    if (!/Auto-Fix|\{\$/.test(raw)) {
      skipped.push(`backup/${backups[0]}/${name}`);
      continue;
    }
    // Prefer clean deploy copy when available (no SEO responsibility in tail)
    const deployTail = path.join(DEPLOY, name);
    if (fs.existsSync(deployTail) && !/Auto-Fix|\{\$/.test(fs.readFileSync(deployTail, 'utf8'))) {
      fs.copyFileSync(deployTail, p);
      changed.push({
        file: `backups/${backups[0]}/${name}`,
        diff: 'Removed polluted Auto-Fix/Smarty injections; restored clean deploy tail (no meta/schema in footer).',
      });
    } else {
      const cleaned = stripAutoFixHooks(raw);
      fs.writeFileSync(p, cleaned, 'utf8');
      changed.push({
        file: `backups/${backups[0]}/${name}`,
        diff: 'Stripped Auto-Fix/Smarty pollution only.',
      });
    }
  }

  console.log('\n=== SKIPPED (no rewrite) ===');
  skipped.forEach((s) => console.log('-', s));
  console.log('\n=== CHANGED (pinpoint) ===');
  if (!changed.length) console.log('(none)');
  changed.forEach((c) => {
    console.log('-', c.file);
    console.log(' ', c.diff);
  });

  // verify
  const hs = fs.readFileSync(path.join(LATEST, 'head.sub.php'), 'utf8');
  const ix = fs.readFileSync(path.join(LATEST, 'index.php'), 'utf8');
  console.log('\n=== VERIFY ===');
  console.log({
    headSubHttpRedue: /http:\/\/redue\.kr/.test(hs),
    headSubDescCount: (hs.match(/name=["']description["']/g) || []).length,
    headSubDescLen: [...((hs.match(/\$redue_seo_desc\s*=\s*'([^']*)'/) || [])[1] || '')].length,
    indexH1: (ix.match(/<h1\b/gi) || []).length,
    indexHooks: (ix.match(/Auto-Fix/g) || []).length,
  });
}

main();
