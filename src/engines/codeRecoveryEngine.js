/**
 * 손상된 HTML / 인코딩 복원 엔진 (Code Recovery)
 * ---------------------------------------------------------------------------
 * 업로드된 HTML이 아래와 같은 손상 신호를 보이면, Claude Haiku를 선택 호출해
 * 원본 구조와 텍스트를 최대한 보존하면서 마크업/인코딩을 복원한다.
 * (SEO 주입·복원 모두 Haiku — 구 Sonnet dated ID는 API 404이므로 사용하지 않음)
 *   - 인코딩 깨짐으로 인한 대체 문자(U+FFFD, "�") 다수 발생
 *   - <html>/<head>/<body> 태그 누락 또는 시작/종료 태그 개수 불일치(심각한 불균형)
 *   - 육안상 정상적인 HTML이라 보기 어려운 극단적인 마크업 밀도(꺾쇠 불균형)
 *
 * 실패하거나 Claude/OpenAI 키가 모두 없으면 원본 텍스트를 그대로 반환한다
 * (보수적 동작: 복원에 실패해도 원본 손상보다 더 나쁜 결과를 만들지 않는다).
 */

const {
  getLlmClient,
  TASKS,
} = require('./llmClient');

const REPLACEMENT_CHAR = '\uFFFD';

const RECOVERY_SYSTEM_PROMPT = `당신은 손상된 HTML 소스 코드를 복원하는 전문가입니다.
아래 규칙을 반드시 지키세요.

# 절대 규칙
1. 원본의 실제 텍스트 내용, 문구, 데이터를 절대 새로 창작하거나 변경하지 마세요.
   오직 "손상된 마크업 구조"와 "인코딩 오류로 깨진 문자"만 복원 대상입니다.
2. 대체 문자(�)가 보이는 위치는 원래 어떤 문자였을지 문맥으로 추론해 가장 가능성 높은
   한국어/영어 문자로 복원하세요. 추론이 불가능하면 해당 부분은 원문 그대로 두세요.
3. 태그가 잘못 닫혔거나(mismatched), 중첩이 깨졌거나, <head>/<body> 누락 등 구조적 문제를
   HTML 표준에 맞게 최소한으로 수정하세요. 불필요하게 태그를 추가/삭제하지 마세요.
4. 기존 <script>, <style> 내부 코드는 문법 오류가 명백한 경우에만 최소 수정하고,
   그렇지 않으면 그대로 보존하세요.
5. 응답은 오직 복원된 HTML 전체 소스 코드만 반환하세요. 마크다운 코드블록(\`\`\`)이나
   설명, 주석, "복원이 필요 없다", "원본 그대로 반환" 같은 서론을 절대 추가하지 마세요.
6. TSX/JSX/React 컴포넌트 파일은 이 복원기의 대상이 아닙니다. 그런 입력이면 원문을
   한 글자도 바꾸지 말고 그대로만 출력하세요.`;

/**
 * 손상 여부를 판단하는 저비용 휴리스틱 (API 호출 없이 규칙 기반으로 사전 필터링).
 * @returns {{ corrupted: boolean, severe: boolean, reasons: string[] }}
 */
function detectCorruption(html) {
  const reasons = [];
  if (!html || typeof html !== 'string') {
    return { corrupted: false, severe: false, reasons };
  }

  const replacementCount = (html.match(/\uFFFD/g) || []).length;
  if (replacementCount >= 3) {
    reasons.push(`인코딩 손상 의심: 대체 문자(U+FFFD) ${replacementCount}회 발견`);
  }

  const openCount = (html.match(/</g) || []).length;
  const closeCount = (html.match(/>/g) || []).length;
  if (openCount > 0 && Math.abs(openCount - closeCount) / openCount > 0.15) {
    reasons.push(`태그 꺾쇠(</>) 개수 불균형: <=${openCount}, >=${closeCount}`);
  }

  const hasHtmlTag = /<html[\s>]/i.test(html);
  const hasHeadTag = /<head[\s>]/i.test(html);
  const hasBodyTag = /<body[\s>]/i.test(html);
  const looksLikeFullDocument = html.length > 200 && /<\/(html|body)>/i.test(html);
  if (looksLikeFullDocument && (!hasHtmlTag || !hasHeadTag || !hasBodyTag)) {
    reasons.push('문서 종료 태그는 있으나 <html>/<head>/<body> 시작 태그 중 일부가 누락됨');
  }

  const openHead = (html.match(/<head[\s>]/gi) || []).length;
  const closeHead = (html.match(/<\/head>/gi) || []).length;
  const openBody = (html.match(/<body[\s>]/gi) || []).length;
  const closeBody = (html.match(/<\/body>/gi) || []).length;
  if (openHead !== closeHead) reasons.push(`<head> 시작/종료 태그 개수 불일치 (${openHead}/${closeHead})`);
  if (openBody !== closeBody) reasons.push(`<body> 시작/종료 태그 개수 불일치 (${openBody}/${closeBody})`);

  // 심각도: 다중 신호 또는 인코딩 대량 손상 → Sonnet 복원 대상
  const severe =
    reasons.length >= 2 ||
    replacementCount >= 8 ||
    (openCount > 0 && Math.abs(openCount - closeCount) / openCount > 0.25);

  return { corrupted: reasons.length > 0, severe, reasons };
}

/** 모델 응답에서 마크다운 펜스/설명문을 제거하고 순수 코드만 남긴다. */
function stripCodeFence(text) {
  const trimmed = String(text || '').trim();
  const fences = [...trimmed.matchAll(/```(?:html|tsx|typescript|jsx|javascript)?\s*([\s\S]*?)```/gi)];
  if (fences.length > 0) {
    const best = fences.map((m) => String(m[1] || '').trim()).sort((a, b) => b.length - a.length)[0];
    if (best && best.length > 40) return best;
  }
  const fenceMatch = trimmed.match(/^```(?:html|tsx|typescript|jsx)?\s*([\s\S]*?)\s*```$/i);
  return fenceMatch ? fenceMatch[1].trim() : trimmed;
}

function looksLikeAiProseNotCode(text) {
  const t = String(text || '');
  if (/복원이 필요|원본 그대로 반환|파일 내용을 검토|문법이 올바릅니다|이것은 TypeScript/i.test(t)) {
    return true;
  }
  const codeSignals = (t.match(/<\/?[a-zA-Z]|import\s+|export\s+|function\s+|<\?php/g) || []).length;
  const hangul = (t.match(/[가-힣]/g) || []).length;
  return hangul > 80 && codeSignals < 5;
}

/**
 * 손상된 HTML을 복원한다.
 * - 복원 호출은 Claude Haiku (구 Sonnet dated ID 404 방지)
 * - 실패 시 gpt-4o-mini 폴백 후, 그래도 실패하면 원본 유지
 * @returns {Promise<{ html: string, recovered: boolean, provider: string|null, reasons: string[], error: string|null, model?: string }>}
 */
async function recoverBrokenHtml(html, { filename = '' } = {}) {
  // TSX/JSX/TS/JS는 HTML 복원 대상이 아님 — LLM이 컴포넌트를 더미로 재작성하는 사고 방지
  if (/\.(tsx|jsx|ts|js|mjs|cjs)$/i.test(filename || '')) {
    return { html, recovered: false, provider: null, reasons: [], error: null };
  }

  const { corrupted, severe, reasons } = detectCorruption(html);
  if (!corrupted) {
    return { html, recovered: false, provider: null, reasons: [], error: null };
  }

  const client = getLlmClient();
  if (client.availableProviders().length === 0) {
    return { html, recovered: false, provider: null, reasons, error: 'AI provider 키가 설정되지 않음' };
  }

  const userPrompt = `아래는 "${filename || '업로드된 파일'}"에서 발견된, 손상된 것으로 의심되는 HTML입니다.
감지된 손상 신호:
${reasons.map((r) => `- ${r}`).join('\n')}
${severe ? '\n(심각한 손상으로 분류됨 — 구조 복원에 집중하세요)\n' : ''}
복원 대상 HTML (원본 그대로, 손상 포함):
${html}`;

  try {
    const { text, provider, claudeModel } = await client.generateText({
      task: TASKS.CODE_RECOVERY,
      // Haiku 고정 (Sonnet dated ID 404) — 실패 시 llmClient가 gpt-4o-mini로 폴백
      useAdvancedClaude: false,
      systemPrompt: RECOVERY_SYSTEM_PROMPT,
      userPrompt,
      maxTokens: Math.min(8000, Math.max(2000, Math.ceil(html.length / 2))),
    });

    const repaired = stripCodeFence(text || '');
    // 설명문/"복원 불필요" 응답은 파일에 절대 쓰지 않고 원본 유지
    if (!repaired || looksLikeAiProseNotCode(repaired)) {
      return {
        html,
        recovered: false,
        provider,
        reasons,
        error: '복원 모델이 설명문을 반환해 원본을 유지합니다.',
        model: claudeModel || null,
      };
    }
    // 복원 결과가 지나치게 짧아지면(원본 대비 40% 미만) 모델이 내용을 누락시켰을
    // 가능성이 높으므로, 안전하게 원본을 그대로 유지한다.
    if (repaired.length < html.length * 0.4) {
      return {
        html,
        recovered: false,
        provider,
        reasons,
        error: '복원 결과가 비정상적으로 짧아 원본을 유지합니다.',
        model: claudeModel || null,
      };
    }

    return {
      html: repaired,
      recovered: true,
      provider,
      reasons,
      error: null,
      model: claudeModel || null,
      severe,
    };
  } catch (err) {
    console.warn(`[CodeRecovery] 복원 실패 (${filename}):`, err.message);
    return { html, recovered: false, provider: null, reasons, error: err.message };
  }
}

module.exports = {
  detectCorruption,
  recoverBrokenHtml,
  REPLACEMENT_CHAR,
};
