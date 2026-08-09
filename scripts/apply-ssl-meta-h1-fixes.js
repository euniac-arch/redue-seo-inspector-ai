const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const DEPLOY = path.join(ROOT, 'storage/uploads/euniac_seo_patch_diagnosis_20260808/gnuboard_sources');
const BACKUP = path.join(ROOT, 'storage/backups/euniac.mycafe24.com_20260808_041206');

function stripRedueHeadHooks(php) {
  let out = String(php);
  // Remove all REDUE html_head hook blocks before define('_INDEX_'
  out = out.replace(
    /\r?\n\/\/ REDUE SEO Inspector AI Auto-Fix[\s\S]*?(?=define\s*\(\s*'_INDEX_'\s*,)/g,
    '\n\n'
  );
  // Also remove broken leftover after include_once if present at top
  out = out.replace(
    /(include_once\s*\(\s*'\.\/_common\.php'\s*\)\s*;)\s*[\s\S]*?(?=define\s*\(\s*'_INDEX_'\s*,)/,
    "$1\n\n"
  );
  return out;
}

function syncFile(name) {
  const src = path.join(DEPLOY, name);
  const dest = path.join(BACKUP, name);
  if (!fs.existsSync(src)) throw new Error('missing ' + src);
  fs.copyFileSync(src, dest);
  console.log('synced', name);
}

// 1) Clean index.php pollution (duplicate meta hooks)
const indexPath = path.join(BACKUP, 'index.php');
const before = fs.readFileSync(indexPath, 'utf8');
const cleaned = stripRedueHeadHooks(before);
fs.writeFileSync(indexPath, cleaned, 'utf8');
const descCount = (cleaned.match(/name=["']description["']/g) || []).length;
const hookCount = (cleaned.match(/REDUE SEO Inspector AI Auto-Fix/g) || []).length;
console.log('index.php cleaned', { descCount, hookCount, h1: (cleaned.match(/<h1\b/gi) || []).length });

// Copy cleaned index tip: also write a deploy copy of cleaned index only if deploy index has no hooks
const deployIndex = path.join(DEPLOY, 'index.php');
if (fs.existsSync(deployIndex)) {
  const di = fs.readFileSync(deployIndex, 'utf8');
  if (/REDUE SEO Inspector AI Auto-Fix/.test(di)) {
    fs.writeFileSync(deployIndex, stripRedueHeadHooks(di), 'utf8');
    console.log('deploy index.php hooks stripped');
  }
}

// 2) Sync head.sub.php + head.php from deploy
syncFile('head.sub.php');
syncFile('head.php');

// 3) Verify deploy head.sub.php
const head = fs.readFileSync(path.join(DEPLOY, 'head.sub.php'), 'utf8');
const httpHits = (head.match(/http:\/\/(?!schema\.org)/g) || []).length;
const descs = (head.match(/name=["']description["']/g) || []).length;
const httpsOrigin = /https:\/\/euniac\.mycafe24\.com/.test(head);
console.log('head.sub verify', { httpHits, descs, httpsOrigin });

// 4) Verify index_old h1
const old = fs.readFileSync(path.join(DEPLOY, 'index_old.html'), 'utf8');
console.log('index_old h1 count', (old.match(/<h1\b/gi) || []).length);

console.log('done');
