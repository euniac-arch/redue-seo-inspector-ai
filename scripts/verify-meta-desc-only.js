const fs = require('fs');
const p =
  'storage/backups/euniac.mycafe24.com_20260808_040441/head.sub.php';
const t = fs.readFileSync(p, 'utf8');
const descs = [...t.matchAll(/name="description"[^>]*content="([^"]*)"/g)].map(
  (m) => m[1]
);
const ogs = [
  ...t.matchAll(/property="og:description"[^>]*content="([^"]*)"/g),
].map((m) => m[1]);
console.log(
  JSON.stringify(
    {
      descriptionCount: descs.length,
      descriptionLens: descs.map((d) => [...d].length),
      descriptionSample: descs[0],
      ogDescriptionUnchanged: ogs.every(
        (d) => d === '레듀,웹컴퍼니,웹디자인과 ERP 디자인, 퍼블리싱, 반응형 웹, 웹프로그래밍'
      ),
      scriptsUntouched: t.includes('jquery-1.12.4.min.js') && t.includes('g5_url'),
    },
    null,
    2
  )
);
