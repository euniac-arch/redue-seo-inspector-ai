---

### 📄 3. `docs/engines/patch/GitHub.md`

```markdown
# GitHub API Integration & PR Generator

---

## 1. Overview
개발자 및 기업 사용자의 GitHub 리포지토리에 연동하여 클릭 한 번으로 SEO 수정 코드가 적용된 새로운 브랜치 및 Pull Request(PR)를 자동으로 작성한다.

## 2. Octokit PR Creation Workflow

```javascript
const { Octokit } = require('@octokit/rest');

async function createGitHubPullRequest({ token, owner, repo, baseBranch, filePath, newContent, prTitle }) {
  const octokit = new Octokit({ auth: token });
  const newBranchName = `fix/redue-seo-${Date.now()}`;

  // 1. 최신 커밋 SHA 가져오기
  const { data: refData } = await octokit.git.getRef({ owner, repo, ref: `heads/${baseBranch}` });
  const baseSha = refData.object.sha;

  // 2. 새 브랜치 생성
  await octokit.git.createRef({ owner, repo, ref: `refs/heads/${newBranchName}`, sha: baseSha });

  // 3. 기존 파일 SHA 조회
  const { data: fileData } = await octokit.repos.getContent({ owner, repo, path: filePath, ref: baseBranch });

  // 4. 파일 수정 커밋
  await octokit.repos.createOrUpdateFileContents({
    owner, repo, path: filePath,
    message: 'fix(seo): REDUE AI Automated SEO Patch',
    content: Buffer.from(newContent).toString('base64'),
    sha: fileData.sha,
    branch: newBranchName
  });

  // 5. PR 생성
  const { data: pr } = await octokit.pulls.create({
    owner, repo, title: prTitle,
    head: newBranchName, base: baseBranch,
    body: 'REDUE SEO Inspector AI에 의해 자동 생성된 SEO 개선 패치 PR입니다.'
  });

  return pr.html_url;
}