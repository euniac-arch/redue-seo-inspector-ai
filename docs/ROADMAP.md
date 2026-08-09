@docs/PRD.md @docs/DATABASE.md @docs/API_SPEC.md 참조해서
REDUE SEO Inspector AI 프로젝트의 메인 서버 엔트리 포인트 파일(`src/server.js`)의 기본 뼈대 코드를 작성해줘.

다음 요구사항을 정확히 준수해서 코드를 구현해줘:

1. **환경변수 및 기본 미들웨어 설정**:
   - `dotenv`를 활용해 포트(기본값: `3000`) 및 환경변수 로드
   - `express.json()` 및 `express.urlencoded({ extended: true })` 적용
   - `cors()` 미들웨어 적용

2. **정적 디렉토리 서빙 (Static Files)**:
   - `public` 폴더를 루트 정적 자원(`express.static('public')`)으로 지정하여 index.html, css, js 파일이 서빙되도록 설정
   - `/storage` 경로를 로컬 파일 저장소(`express.static('storage')`)로 서빙하여 업로드된 패치 파일 및 생성된 PDF/Excel 보고서가 직접 다운로드/조회 가능하도록 매핑

3. **DB 및 데이터베이스 초기화 연동**:
   - 서버가 시작될 때 `@src/db/init.js` 초기화 모듈을 자동으로 실행하여 SQLite 테이블 및 인덱스가 생성되도록 처리
   - DB 연결 실패 시 에러 로그를 출력하고 안전하게 프로세스가 종료되도록 예외 처리

4. **라우트 연결 준비**:
   - API 기본 뼈대 라우터 매핑 (`/api/v1/audits`, `/api/v1/patch`, `/api/v1/reports`)
   - (해당 라우트 파일들이 아직 없는 경우를 대비해 기본 헬스체크 라우트 `GET /api/v1/health` 추가)

5. **404 및 전역 에러 핸들러 (Global Error Handler)**:
   - 정의되지 않은 API 요청 시 JSON 형태의 404 응답 반환 (`{ error: true, code: "NOT_FOUND", message: "존재하지 않는 API 엔드포인트입니다." }`)
   - 서버 내부 에러 발생 시 500 응답 및 JSON 에러 스펙 준수

6. **서버 시작 로그 (Console Banner)**:
   - 서버 구동 성공 시 포트 번호와 함께 "REDUE SEO Inspector AI Server Started on http://localhost:3000" 콘솔 안내 출력

위 조건이 반영된 `src/server.js` 전체 코드를 작성해줘.