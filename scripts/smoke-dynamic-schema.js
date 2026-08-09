const {
  buildFallbackPhpEchoSchemaSnippet,
  injectSeoToPhpFile,
} = require('../src/engines/patchGenerator');

const s = buildFallbackPhpEchoSchemaSnippet({});
const checks = {
  hasHttpHost: s.includes('HTTP_HOST'),
  noEuniac: !/euniac/i.test(s),
  hasBreadcrumb: s.includes('BreadcrumbList'),
  hasValidatedFlag: s.includes('REDUE_VALIDATED_SCHEMA_INJECTED'),
  schemaOrgContext: s.includes("'@context' => 'https://schema.org'"),
};

const sample = "<?php\ninclude_once('./_common.php');\n\ndefine('_INDEX_', true);\n";
const out = injectSeoToPhpFile(sample, s, 'index.php', 'Gnuboard');
checks.injected = out.includes('REDUE_VALIDATED_SCHEMA_INJECTED');
// Count real registrations (exclude function_exists('add_replace'))
const hookCount = (out.match(/add_replace\s*\(\s*['"]html_head['"]/g) || []).length;
checks.oneHook = hookCount === 1;
checks.outClean = !/euniac/i.test(out);
checks.hasScriptId = out.includes('redue-jsonld-schema');

console.log(JSON.stringify({ ...checks, hookCount }, null, 2));
if (Object.values(checks).some((v) => !v)) {
  console.log('---OUT---\n' + out);
  process.exit(1);
}
