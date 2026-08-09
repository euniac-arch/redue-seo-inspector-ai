---

### 📄 2. `docs/engines/report/Excel.md`

```markdown
# ExcelJS Audit Checklist & Issue Exporter

---

## 1. Overview
전체 SEO 이슈 검사 결과, 영향도, 수정 방법 및 권장 공수 시간을 엑셀(.xlsx) 파일로 내보낸다.

## 2. Excel Generator Logic

```javascript
const ExcelJS = require('exceljs');
const path = require('path');

async function generateExcelReport(issues, auditId) {
  const workbook = new ExcelJS.Workbook();
  const worksheet = workbook.addWorksheet('SEO 진단 결과 리스트');

  // 컬럼 헤더 설정
  worksheet.columns = [
    { header: '카테고리', key: 'category', width: 15 },
    { header: '이슈 코드', key: 'code', width: 25 },
    { header: '심각도', key: 'severity', width: 12 },
    { header: '이슈 제목', key: 'title', width: 35 },
    { header: '예상 작업시간(분)', key: 'estMinutes', width: 18 }
  ];

  // 데이터 추가
  issues.forEach(issue => {
    worksheet.addRow({
      category: issue.category,
      code: issue.code,
      severity: issue.severity,
      title: issue.title,
      estMinutes: issue.estMinutes
    });
  });

  const filePath = path.join(__dirname, `../../storage/reports/Audit_${auditId}.xlsx`);
  await workbook.xlsx.writeFile(filePath);
  
  return `/reports/Audit_${auditId}.xlsx`;
}