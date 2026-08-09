/**
 * Safe cleanup: remove duplicate REDUE Auto-Fix / Cafe24 Smarty injections.
 * Preserves core PHP (include_once, define, run_event, layout HTML).
 * If a single html_head hook remains, it is wrapped with REDUE_SEO_HEAD_INJECTED.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const DEPLOY = path.join(ROOT, 'storage/uploads/euniac_seo_patch_diagnosis_20260808/gnuboard_sources');
const BACKUPS = path.join(ROOT, 'storage/backups');

const SINGLE_HEAD_HOOK = `// REDUE SEO Inspector AI Auto-Fix — Gnuboard html_head hook (dedupe guard)
if (!defined('REDUE_SEO_HEAD_INJECTED') && function_exists('add_replace')) {
    define('REDUE_SEO_HEAD_INJECTED', true);
    add_replace('html_head', function ($head_content) {
        // SEO meta/schema is emitted once from head.sub.php — no duplicate injection.
        return $head_content;
    });
}

`;

function stripHtmlHeadHooks(php) {
  // Remove every Auto-Fix html_head add_replace block (balanced-ish via non-greedy until });\n})
  let out = php;
  const re =
    /\/\/\s*REDUE SEO Inspector AI Auto-Fix\s*—\s*Gnuboard html_head hook\s*\n\s*if\s*\(\s*function_exists\s*\(\s*['"]add_replace['"]\s*\)\s*\)\s*\{\s*add_replace\s*\(\s*['"]html_head['"]\s*,\s*function\s*\(\s*\$head_content\s*\)\s*\{[\s\S]*?\}\s*\)\s*;\s*\}\s*/gi;
  out = out.replace(re, '');
  // Fallback: any add_replace('html_head' ... ) after REDUE comment
  out = out.replace(
    /(?:\/\/[^\n]*REDUE SEO Inspector AI[^\n]*\n)*\s*if\s*\(\s*function_exists\s*\(\s*['"]add_replace['"]\s*\)\s*\)\s*\{\s*add_replace\s*\(\s*['"]html_head['"]\s*,\s*function\s*\(\s*\$head_content\s*\)\s*\{[\s\S]*?\}\s*\)\s*;\s*\}\s*/gi,
    ''
  );
  return out;
}

function stripLeadingSmartyPollution(php) {
  let out = php;
  // PHP open then Auto-Fix / Smarty / HTML before real guard
  if (
    /\{\$/.test(out) ||
    /layout\/basic\/layout\.html/.test(out) ||
    /REDUE SEO Inspector AI Auto-Fix/.test(out)
  ) {
    // head.php / tail.php style: restore from first real PHP statement
    out = out.replace(
      /^<\?php\s*(?:\/\/[^\n]*REDUE[^\n]*\n)?[\s\S]*?(?=if\s*\(\s*!defined\s*\(\s*'_GNUBOARD_'\s*\))/i,
      '<?php\n'
    );
  }
  return out;
}

function stripInlineAutoFixEchoBlocks(php) {
  let out = php;

  // Entire leading Auto-Fix define/echo schema blocks before real _GNUBOARD_ (tail)
  out = out.replace(
    /^<\?php\s*\/\/\s*REDUE SEO Inspector AI Auto-Fix[\s\S]*?(?=if\s*\(\s*!defined\s*\(\s*'_GNUBOARD_'\s*\))/i,
    '<?php\n'
  );

  // Orphaned Auto-Fix echo / schema / Smarty Product blocks in PHP
  out = out.replace(
    /\/\/\s*REDUE SEO Inspector AI Auto-Fix[\s\S]*?(?=if\s*\(\s*!defined\s*\(\s*'_GNUBOARD_'\s*\)|<\?php\s*if\s*\(\s*!defined|<\/html>|$)/gi,
    ''
  );

  // Cafe24 instruction / Smarty Product JSON-LD leftovers
  out = out.replace(/<!--\s*layout\/basic\/layout\.html[\s\S]*?-->\s*/gi, '');
  out = out.replace(
    /<script type="application\/ld\+json">\s*\{\s*"@context"\s*:\s*"https:\/\/schema\.org"\s*,\s*"@type"\s*:\s*"Product"[\s\S]*?<\/script>\s*/gi,
    ''
  );
  out = out.replace(/<meta property="og:type" content="website" \/>\s*/g, (m, offset, str) => {
    // only strip when surrounded by Auto-Fix pollution markers nearby
    const slice = str.slice(Math.max(0, offset - 120), offset + 80);
    return /REDUE SEO|layout\/basic|\{\$product_/.test(slice) ? '' : m;
  });

  // Duplicate bare meta description Auto-Fix lines
  out = out.replace(
    /\/\/\s*REDUE SEO Inspector AI[^\n]*\n\s*echo\s*'<meta name="description"[^;]+;\s*/gi,
    ''
  );
  out = out.replace(
    /\/\/\s*REDUE SEO Inspector AI: Gnuboard Organization Schema[\s\S]*?echo\s*'<script type="application\/ld\+json">'\s*\.\s*json_encode\(\$redue_org_schema[^;]+;\s*/gi,
    ''
  );

  // Smarty leftovers
  out = out.replace(/\{\$[a-zA-Z0-9_.|]+\s*\}/g, '');
  out = out.replace(/\{if\s+\$[^}]+\}[\s\S]*?\{\/if\}/g, '');

  return out;
}

function cleanupIndexPhp(content) {
  let out = stripHtmlHeadHooks(content);
  // Remove ANY Auto-Fix / html_head hook material between _common and define(_INDEX_
  out = out.replace(
    /(include_once\s*\(\s*'\.\/_common\.php'\s*\)\s*;)\s*[\s\S]*?(?=define\s*\(\s*'_INDEX_'\s*,)/,
    `$1\n\n${SINGLE_HEAD_HOOK}`
  );
  // Collapse accidental duplicate dedupe guards to exactly one
  out = out.replace(
    /((?:\/\/\s*REDUE SEO Inspector AI Auto-Fix[^\n]*\n)?if\s*\(\s*!defined\s*\(\s*'REDUE_SEO_HEAD_INJECTED'\s*\)\s*&&\s*function_exists\s*\(\s*'add_replace'\s*\)\s*\)\s*\{[\s\S]*?\}\s*\n)+/g,
    SINGLE_HEAD_HOOK
  );
  if (!/REDUE_SEO_HEAD_INJECTED/.test(out) && /include_once\s*\(\s*'\.\/_common\.php'\s*\)\s*;/.test(out)) {
    out = out.replace(
      /(include_once\s*\(\s*'\.\/_common\.php'\s*\)\s*;\s*\n)/,
      `$1\n${SINGLE_HEAD_HOOK}`
    );
  }
  return out.replace(/\n{3,}/g, '\n\n');
}

function cleanupHeadOrTailPhp(content, basename) {
  let out = content;
  out = stripHtmlHeadHooks(out);
  out = stripLeadingSmartyPollution(out);
  out = stripInlineAutoFixEchoBlocks(out);

  // If still broken (Smarty/HTML before guard), fall back to deploy copy
  const deployPath = path.join(DEPLOY, basename);
  if (fs.existsSync(deployPath)) {
    const stillPolluted =
      /\{\$/.test(out) ||
      /layout\/basic\/layout\.html/.test(out) ||
      /add_replace\s*\(\s*['"]html_head['"]/.test(out) ||
      /REDUE SEO Inspector AI Auto-Fix/.test(out);
    if (stillPolluted || !/if\s*\(\s*!defined\s*\(\s*'_GNUBOARD_'\s*\)/.test(out)) {
      return fs.readFileSync(deployPath, 'utf8');
    }
  }
  return out.replace(/\n{3,}/g, '\n\n');
}

function cleanupHeadSubPhp(content) {
  // Prefer deploy source of truth (HTTPS + single robots/canonical + schema)
  const deployPath = path.join(DEPLOY, 'head.sub.php');
  if (!fs.existsSync(deployPath)) return content;
  const polluted =
    /add_replace\s*\(\s*['"]html_head['"]/.test(content) ||
    /\{\$/.test(content) ||
    /layout\/basic\/layout\.html/.test(content) ||
    /REDUE SEO Inspector AI Auto-Fix/.test(content) ||
    /http:\/\/redue\.kr/.test(content);
  return polluted ? fs.readFileSync(deployPath, 'utf8') : content;
}

function cleanupHtml(content) {
  let out = content;
  // Remove Cafe24 Smarty meta blocks injected into HTML
  out = out.replace(/\{if\s+\$[^}]+\}[\s\S]*?\{\/if\}/g, '');
  out = out.replace(/\{\$[a-zA-Z0-9_.|]+\s*\}/g, '');
  out = out.replace(/<!--\s*REDUE SEO Inspector AI Auto-Fix[\s\S]*?-->\s*/gi, '');
  out = out.replace(/<!--\s*layout\/basic\/layout\.html[\s\S]*?-->\s*/gi, '');
  // Broken empty attributes left by Smarty strip — drop those meta lines
  out = out.replace(/<meta[^>]*content=""[^>]*>\s*/gi, '');
  return out;
}

function walkPhpTargets() {
  const dirs = fs
    .readdirSync(BACKUPS)
    .filter((n) => n.startsWith('euniac.mycafe24.com_'))
    .map((n) => path.join(BACKUPS, n));

  const files = [];
  for (const dir of dirs) {
    for (const name of [
      'index.php',
      'head.php',
      'head.sub.php',
      'tail.php',
      'tail.sub.php',
      'index_old.html',
      'index_bak.html',
    ]) {
      const p = path.join(dir, name);
      if (fs.existsSync(p)) files.push(p);
    }
  }
  return files;
}

function needsCleanup(content, basename) {
  if (basename.endsWith('.html')) {
    return /\{\$/.test(content) || /REDUE SEO Inspector AI Auto-Fix/.test(content);
  }
  return (
    /add_replace\s*\(\s*['"]html_head['"]/.test(content) ||
    /\{\$/.test(content) ||
    /layout\/basic\/layout\.html/.test(content) ||
    (/REDUE SEO Inspector AI Auto-Fix/.test(content) && basename !== 'head.sub.php')
  );
}

function main() {
  const changed = [];
  for (const file of walkPhpTargets()) {
    const basename = path.basename(file);
    const before = fs.readFileSync(file, 'utf8');
    if (!needsCleanup(before, basename) && basename !== 'index.php') continue;

    // index.php: always ensure hooks are consolidated when Auto-Fix present
    if (basename === 'index.php' && !/add_replace\s*\(\s*['"]html_head['"]|REDUE SEO Inspector AI Auto-Fix/.test(before)) {
      continue;
    }

    let after = before;
    if (basename === 'index.php') after = cleanupIndexPhp(before);
    else if (basename === 'head.sub.php') after = cleanupHeadSubPhp(before);
    else if (basename.endsWith('.html')) after = cleanupHtml(before);
    else after = cleanupHeadOrTailPhp(before, basename);

    if (after !== before) {
      fs.writeFileSync(file, after, 'utf8');
      const hooks = (after.match(/add_replace\s*\(\s*['"]html_head['"]/g) || []).length;
      const hasGuard = after.includes('REDUE_SEO_HEAD_INJECTED');
      changed.push({
        file: path.relative(ROOT, file).replace(/\\/g, '/'),
        hooksRemaining: hooks,
        hasHeadInjectedGuard: hasGuard,
        smartyLeft: /\{\$/.test(after),
      });
    }
  }

  console.log(JSON.stringify({ cleaned: changed.length, files: changed }, null, 2));
}

main();
