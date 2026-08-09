/**
 * Multi-LLM 하이브리드 래퍼 (OpenAI SDK + @anthropic-ai/sdk)
 * ---------------------------------------------------------------------------
 * 작업 특성(task)에 따라 OpenAI(gpt-4o-mini)와 Claude를 교차 활용한다.
 *
 * 모델 할당 기준 (비용 최적화):
 *   - OpenAI (gpt-4o-mini): 대량 단순 태그 추출, 기본 데이터 폼 변환,
 *     비용 절감이 최우선인 1차 스캔 작업.
 *   - Claude 3.5 Haiku: <head> 스키마(JSON-LD) 주입, SEO/GEO 메타 생성,
 *     표준 구조화 출력 및 심층 분석(구 Sonnet dated ID는 404로 Haiku 통일).
 *   - Claude 실패(404/500) 시 gpt-4o-mini로 자동 폴백해 진단을 중단하지 않는다.
 *
 * 한 provider 호출이 실패하면(키 미설정/네트워크/API 오류) 자동으로 다른 provider로
 * 전환해 재시도한다(Fallback). 두 provider 모두 사용할 수 없을 때만 예외를 던지므로,
 * 호출자는 그 경우에만 규칙 기반(rule-based) 폴백을 적용하면 된다.
 */

const OpenAI = require('openai');
const Anthropic = require('@anthropic-ai/sdk');

/** 작업 유형: 어떤 성격의 작업인지에 따라 기본 provider가 결정된다. */
const TASKS = {
  BULK_EXTRACTION: 'BULK_EXTRACTION', // 대량 단순 태그 추출
  FORM_TRANSFORM: 'FORM_TRANSFORM', // 기본 데이터 폼 변환
  PRIMARY_SCAN: 'PRIMARY_SCAN', // 비용 절감이 최우선인 1차 스캔
  SCHEMA_INJECTION: 'SCHEMA_INJECTION', // head/JSON-LD 주입 (기본: Haiku)
  SEO_COPYWRITING: 'SEO_COPYWRITING', // SEO/GEO 본문 라이팅 (기본: Haiku)
  GEO_STRATEGY: 'GEO_STRATEGY', // GEO 전략 (기본: Haiku)
  CODE_RECOVERY: 'CODE_RECOVERY', // 손상 HTML 복원 (Haiku, 실패 시 mini 폴백)
  SALES_PROPOSAL: 'SALES_PROPOSAL', // 영업 제안서 — Sonnet 한정 (버튼 클릭 시만)
};

/** 작업 유형 → 우선 provider */
const TASK_PROVIDER_MAP = {
  [TASKS.BULK_EXTRACTION]: 'openai',
  [TASKS.FORM_TRANSFORM]: 'openai',
  [TASKS.PRIMARY_SCAN]: 'openai',
  [TASKS.SCHEMA_INJECTION]: 'claude',
  [TASKS.SEO_COPYWRITING]: 'claude',
  [TASKS.GEO_STRATEGY]: 'claude',
  [TASKS.CODE_RECOVERY]: 'claude',
  [TASKS.SALES_PROPOSAL]: 'claude',
};

/** Sonnet이 필요한 고난도 task — 영업 제안서만 (주입/진단은 Haiku/mini) */
const CLAUDE_ADVANCED_TASKS = new Set([TASKS.SALES_PROPOSAL]);
const CLAUDE_SONNET_TASKS = new Set([TASKS.SALES_PROPOSAL]);

const DEFAULT_OPENAI_MODEL =
  process.env.OPENAI_MODEL_PRIMARY || process.env.OPENAI_MODEL || 'gpt-4o-mini';
const DEFAULT_OPENAI_ADVANCED_MODEL = process.env.OPENAI_MODEL_ADVANCED || 'gpt-4o';

/**
 * 현재 Anthropic API에서 유효한 Haiku ID.
 * 구 claude-3-5-haiku-* 는 not_found(404)이므로 현행 Haiku로 정규화한다.
 */
const CLAUDE_HAIKU_PINNED = 'claude-haiku-4-5-20251001';
const CLAUDE_HAIKU_ALIAS = 'claude-haiku-4-5';
/** 영업 제안서용 Sonnet (요청: claude-3-5-sonnet-latest → 현행 sonnet-4-5 계열) */
const CLAUDE_SONNET_PINNED = 'claude-sonnet-4-5';
const CLAUDE_SONNET_ALIAS = 'claude-sonnet-4-5';

/** 폐기된 Haiku/구 주입용 ID → 현행 Haiku로 자동 치환 (제안서 Sonnet은 별도 유지) */
const LEGACY_CLAUDE_HAIKU_MAP = {
  'claude-3-5-haiku-20241022': CLAUDE_HAIKU_PINNED,
  'claude-3-5-haiku-latest': CLAUDE_HAIKU_ALIAS,
  'claude-3-haiku-20240307': CLAUDE_HAIKU_PINNED,
};

const LEGACY_CLAUDE_SONNET_MAP = {
  'claude-3-5-sonnet-20241022': CLAUDE_SONNET_PINNED,
  'claude-3-5-sonnet-20240620': CLAUDE_SONNET_PINNED,
  'claude-3-5-sonnet-latest': CLAUDE_SONNET_PINNED,
  'claude-3-sonnet-20240229': CLAUDE_SONNET_PINNED,
};

function normalizeClaudeModelId(modelId, { allowSonnet = false } = {}) {
  const id = String(modelId || '').trim();
  if (!id) return allowSonnet ? CLAUDE_SONNET_PINNED : CLAUDE_HAIKU_PINNED;

  if (allowSonnet) {
    if (LEGACY_CLAUDE_SONNET_MAP[id]) return LEGACY_CLAUDE_SONNET_MAP[id];
    if (/^claude-3(-5)?-sonnet/i.test(id)) return CLAUDE_SONNET_PINNED;
    if (/^claude-sonnet/i.test(id)) return id;
    // 제안서에 Haiku ID가 오면 Sonnet으로 승격
    if (LEGACY_CLAUDE_HAIKU_MAP[id] || /^claude-.*haiku/i.test(id)) return CLAUDE_SONNET_PINNED;
    return id;
  }

  if (LEGACY_CLAUDE_HAIKU_MAP[id]) return LEGACY_CLAUDE_HAIKU_MAP[id];
  // 주입/복원 경로: 구 Sonnet dated ID도 Haiku로 (비용 절감) — 제안서는 allowSonnet
  if (LEGACY_CLAUDE_SONNET_MAP[id]) return CLAUDE_HAIKU_PINNED;
  if (/^claude-3(-5)?-(haiku|sonnet)/i.test(id)) return CLAUDE_HAIKU_PINNED;
  return id;
}

/** 기본 Claude: Haiku 4.5 (가성비·고속) — 코드 주입 전담 */
const DEFAULT_CLAUDE_MODEL = normalizeClaudeModelId(
  process.env.ANTHROPIC_MODEL || process.env.ANTHROPIC_MODEL_PRIMARY || CLAUDE_HAIKU_PINNED
);

/** 영업 제안서용 Sonnet */
const DEFAULT_CLAUDE_ADVANCED_MODEL = normalizeClaudeModelId(
  process.env.ANTHROPIC_PROPOSAL_MODEL ||
    process.env.ANTHROPIC_MODEL_ADVANCED ||
    'claude-3-5-sonnet-latest',
  { allowSonnet: true }
);

/** 404 시 재시도 후보 (폐기 ID 제외) */
const CLAUDE_HAIKU_FALLBACKS = [CLAUDE_HAIKU_PINNED, CLAUDE_HAIKU_ALIAS].filter(
  (v, i, arr) => v && arr.indexOf(v) === i
);
const CLAUDE_SONNET_FALLBACKS = [CLAUDE_SONNET_PINNED, CLAUDE_SONNET_ALIAS, 'claude-sonnet-4-5-20250929'].filter(
  (v, i, arr) => v && arr.indexOf(v) === i
);

/** Haiku에서도 tool_choice JSON이 흔들리지 않도록 고정 가드 (프롬프트 캐시 친화: 동일 문자열) */
const CLAUDE_STRUCTURED_OUTPUT_GUARD = `
# 출력 형식 가드 (필수 · 구조화 모드)
- 반드시 제공된 tool/function 스키마의 필드만 채워 반환하세요.
- 스키마 외 설명 문장, 마크다운, 코드펜스를 출력하지 마세요.
- JSON 값의 타입(문자열/불리언/배열/객체)을 스키마와 일치시키세요.
- <head> SEO/GEO/Schema 스니펫 관련 필드는 실행 가능한 마크업·유효한 JSON-LD만 넣으세요.`;

function otherProvider(provider) {
  return provider === 'openai' ? 'claude' : 'openai';
}

function isRetriableLlmError(err) {
  const status = err?.status || err?.statusCode || err?.response?.status || err?.error?.status;
  const msg = String(err?.message || err || '').toLowerCase();
  if (status === 404 || status === 500 || status === 502 || status === 503 || status === 529) {
    return true;
  }
  return (
    msg.includes('not_found') ||
    msg.includes('model:') ||
    msg.includes('model not found') ||
    msg.includes('404') ||
    msg.includes('overloaded') ||
    msg.includes('internal server error') ||
    msg.includes('529')
  );
}

/** SCHEMA/SEO Claude 실패 시 OpenAI는 고가 gpt-4o가 아니라 mini로 폴백 */
function resolveOpenAIFallbackModel(task, openaiModel) {
  const preferMini = new Set([
    TASKS.SCHEMA_INJECTION,
    TASKS.SEO_COPYWRITING,
    TASKS.GEO_STRATEGY,
    TASKS.PRIMARY_SCAN,
    TASKS.BULK_EXTRACTION,
    TASKS.FORM_TRANSFORM,
    TASKS.CODE_RECOVERY,
    TASKS.SALES_PROPOSAL,
  ]);
  if (preferMini.has(task)) return DEFAULT_OPENAI_MODEL;
  return openaiModel || DEFAULT_OPENAI_ADVANCED_MODEL;
}

/**
 * task / 옵션에 따라 Claude 모델을 고른다.
 * - SALES_PROPOSAL → Sonnet (allowSonnet)
 * - SCHEMA_INJECTION / SEO / GEO / CODE_RECOVERY → Haiku
 */
function resolveClaudeModel(task, opts = {}) {
  const allowSonnet = Boolean(opts.allowSonnet) || CLAUDE_SONNET_TASKS.has(task);
  if (opts.claudeModel) return normalizeClaudeModelId(opts.claudeModel, { allowSonnet });
  if (allowSonnet || opts.useAdvancedClaude === true || CLAUDE_ADVANCED_TASKS.has(task)) {
    return DEFAULT_CLAUDE_ADVANCED_MODEL;
  }
  if (opts.useAdvancedClaude === false) return DEFAULT_CLAUDE_MODEL;
  return DEFAULT_CLAUDE_MODEL;
}

class LLMClient {
  constructor() {
    this.openai = process.env.OPENAI_API_KEY ? new OpenAI({ apiKey: process.env.OPENAI_API_KEY }) : null;
    this.claude = process.env.ANTHROPIC_API_KEY
      ? new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY })
      : null;
  }

  hasProvider(provider) {
    return provider === 'openai' ? Boolean(this.openai) : Boolean(this.claude);
  }

  availableProviders() {
    return ['openai', 'claude'].filter((p) => this.hasProvider(p));
  }

  /** 작업 유형에 대한 실제 사용 provider를 결정한다 (선호 provider 키가 없으면 대체). */
  resolveProvider(task) {
    const preferred = TASK_PROVIDER_MAP[task] || 'openai';
    if (this.hasProvider(preferred)) return preferred;
    const fallback = otherProvider(preferred);
    if (this.hasProvider(fallback)) return fallback;
    return null;
  }

  /** 호출 순서: [우선 provider, 사용 가능하면 다른 provider] (중복 제거) */
  _callOrder(task) {
    const primary = this.resolveProvider(task);
    if (!primary) return [];
    const secondary = otherProvider(primary);
    return this.hasProvider(secondary) ? [primary, secondary] : [primary];
  }

  async _callOpenAIText({ systemPrompt, userPrompt, openaiModel, maxTokens, temperature }) {
    // temperature는 명시적으로 전달된 경우에만 포함한다. 일부 최신 모델(o-시리즈 등)은
    // temperature 파라미터 자체를 거부(400)하므로 기본값을 강제 주입하지 않는다.
    const res = await this.openai.chat.completions.create({
      model: openaiModel || DEFAULT_OPENAI_MODEL,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
      ...(temperature !== undefined ? { temperature } : {}),
      max_tokens: maxTokens || 800,
    });
    return res.choices?.[0]?.message?.content?.trim() || '';
  }

  async _callClaudeText({ systemPrompt, userPrompt, claudeModel, maxTokens, temperature }) {
    // Claude 최신 모델 일부는 temperature 파라미터를 지원하지 않아 400을 반환하므로
    // 호출자가 명시하지 않으면 아예 보내지 않는다.
    const res = await this.claude.messages.create({
      model: claudeModel || DEFAULT_CLAUDE_MODEL,
      max_tokens: maxTokens || 800,
      ...(temperature !== undefined ? { temperature } : {}),
      system: systemPrompt,
      messages: [{ role: 'user', content: userPrompt }],
    });
    const block = res.content?.find((b) => b.type === 'text');
    return block?.text?.trim() || '';
  }

  /** OpenAI Structured Outputs (response_format: json_schema, strict) */
  async _callOpenAIStructured({ systemPrompt, userPrompt, openaiModel, responseSchema, maxTokens }) {
    const res = await this.openai.chat.completions.create({
      model: openaiModel || DEFAULT_OPENAI_ADVANCED_MODEL,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
      max_tokens: maxTokens || 1200,
      response_format: { type: 'json_schema', json_schema: responseSchema },
    });

    const message = res.choices?.[0]?.message;
    if (message?.refusal) throw new Error(`OpenAI가 응답을 거부했습니다: ${message.refusal}`);
    if (!message?.content) throw new Error('OpenAI 응답에 content가 없습니다.');
    return JSON.parse(message.content);
  }

  /**
   * Claude에는 OpenAI의 json_schema response_format이 없으므로,
   * 동일한 responseSchema({name, schema})를 강제 tool_choice로 변환해
   * 같은 형태의 구조화 출력을 얻는다. (Haiku/Sonnet 공통)
   */
  async _callClaudeStructured({ systemPrompt, userPrompt, claudeModel, responseSchema, maxTokens }) {
    const toolName = responseSchema.name || 'structured_output';
    const systemWithGuard = `${systemPrompt}\n${CLAUDE_STRUCTURED_OUTPUT_GUARD}`;
    const res = await this.claude.messages.create({
      model: claudeModel || DEFAULT_CLAUDE_MODEL,
      max_tokens: maxTokens || 1500,
      system: systemWithGuard,
      messages: [{ role: 'user', content: userPrompt }],
      tools: [
        {
          name: toolName,
          description: '지정된 JSON 스키마 형식으로만 결과를 반환합니다.',
          input_schema: responseSchema.schema,
        },
      ],
      tool_choice: { type: 'tool', name: toolName },
    });

    const toolUse = res.content?.find((b) => b.type === 'tool_use');
    if (!toolUse) throw new Error('Claude 응답에서 구조화된 tool_use 블록을 찾을 수 없습니다.');
    return toolUse.input;
  }

  /**
   * model 옵션은 provider별로 분리되어 있다(openaiModel/claudeModel). 이렇게 해야
   * 폴백 시 한 provider용 모델명이 다른 provider 호출에 잘못 재사용되지 않는다.
   */
  async _callOnce(mode, provider, opts) {
    const { systemPrompt, userPrompt, openaiModel, maxTokens, temperature, responseSchema, task } = opts;
    const claudeModel = resolveClaudeModel(task, opts);
    if (mode === 'text') {
      return provider === 'openai'
        ? this._callOpenAIText({ systemPrompt, userPrompt, openaiModel, maxTokens, temperature })
        : this._callClaudeText({ systemPrompt, userPrompt, claudeModel, maxTokens, temperature });
    }
    return provider === 'openai'
      ? this._callOpenAIStructured({ systemPrompt, userPrompt, openaiModel, responseSchema, maxTokens })
      : this._callClaudeStructured({ systemPrompt, userPrompt, claudeModel, responseSchema, maxTokens });
  }

  /**
   * task 기준으로 provider를 정하고, 실패 시 다른 provider로 자동 전환(Fallback)한다.
   * Claude 모델 404/500 시 Haiku 4.5 계열로 재시도한 뒤, OpenAI gpt-4o-mini로 폴백한다.
   * @returns {Promise<{text?: string, data?: object, provider: string, usedFallback: boolean, claudeModel?: string}>}
   */
  async _dispatch(mode, opts) {
    const order = this._callOrder(opts.task);
    if (order.length === 0) {
      throw new Error('OPENAI_API_KEY 또는 ANTHROPIC_API_KEY가 설정되어 있지 않습니다.');
    }

    let lastErr;
    for (let i = 0; i < order.length; i += 1) {
      const provider = order[i];
      try {
        if (provider === 'claude') {
          const allowSonnet = CLAUDE_SONNET_TASKS.has(opts.task) || Boolean(opts.allowSonnet);
          const candidates = [
            resolveClaudeModel(opts.task, opts),
            ...(allowSonnet ? CLAUDE_SONNET_FALLBACKS : CLAUDE_HAIKU_FALLBACKS),
          ]
            .map((id) => normalizeClaudeModelId(id, { allowSonnet }))
            .filter((v, idx, arr) => v && arr.indexOf(v) === idx);

          let claudeErr;
          for (const claudeModel of candidates) {
            try {
              const result = await this._callOnce(mode, 'claude', { ...opts, claudeModel });
              return {
                ...(mode === 'text' ? { text: result } : { data: result }),
                provider: 'claude',
                usedFallback: i > 0 || claudeModel !== candidates[0],
                claudeModel,
              };
            } catch (err) {
              claudeErr = err;
              // not_found(폐기 모델)는 재시도 소음이 크므로 debug만 — 최종 OpenAI 폴백 시 한 줄 요약
              if (isRetriableLlmError(err) && /not_found|404|model:/i.test(String(err.message || ''))) {
                console.debug(
                  `[LLM] claude model unavailable (task=${opts.task}, model=${claudeModel}) — trying next`
                );
              } else {
                console.warn(
                  `[LLM] claude 호출 실패 (task=${opts.task}, model=${claudeModel}):`,
                  err.message
                );
              }
              if (!isRetriableLlmError(err)) break;
            }
          }
          lastErr = claudeErr;
          continue;
        }

        // OpenAI 경로 — Claude 폴백 시 SCHEMA/SEO는 gpt-4o-mini 강제
        const openaiModel =
          i > 0
            ? resolveOpenAIFallbackModel(opts.task, opts.openaiModel)
            : opts.openaiModel || DEFAULT_OPENAI_MODEL;
        const result = await this._callOnce(mode, 'openai', { ...opts, openaiModel });
        if (i > 0) {
          console.info(
            `[LLM] Claude 사용 불가 → OpenAI(${openaiModel})로 폴백 완료 (task=${opts.task})`
          );
        }
        return {
          ...(mode === 'text' ? { text: result } : { data: result }),
          provider: 'openai',
          usedFallback: i > 0,
          openaiModel,
        };
      } catch (err) {
        lastErr = err;
        console.warn(`[LLM] ${provider} 호출 실패 (task=${opts.task}):`, err.message);
      }
    }
    throw lastErr || new Error('모든 LLM provider 호출이 실패했습니다.');
  }

  /** 자유 텍스트 생성 (설명, 요약, 카피라이팅 등). */
  async generateText(opts) {
    return this._dispatch('text', opts);
  }

  /** Structured Outputs 생성. opts.responseSchema = { name, strict, schema }. */
  async generateStructured(opts) {
    return this._dispatch('structured', opts);
  }
}

let _instance = null;
function getLlmClient() {
  if (!_instance) _instance = new LLMClient();
  return _instance;
}

/** 테스트/키 변경 후 재초기화가 필요할 때 사용 */
function resetLlmClient() {
  _instance = null;
}

module.exports = {
  LLMClient,
  getLlmClient,
  resetLlmClient,
  TASKS,
  TASK_PROVIDER_MAP,
  CLAUDE_ADVANCED_TASKS,
  CLAUDE_SONNET_TASKS,
  resolveClaudeModel,
  normalizeClaudeModelId,
  isRetriableLlmError,
  resolveOpenAIFallbackModel,
  DEFAULT_OPENAI_MODEL,
  DEFAULT_OPENAI_ADVANCED_MODEL,
  DEFAULT_CLAUDE_MODEL,
  DEFAULT_CLAUDE_ADVANCED_MODEL,
  CLAUDE_HAIKU_PINNED,
  CLAUDE_HAIKU_ALIAS,
  CLAUDE_SONNET_PINNED,
  CLAUDE_SONNET_ALIAS,
  CLAUDE_HAIKU_FALLBACKS,
  CLAUDE_SONNET_FALLBACKS,
  CLAUDE_STRUCTURED_OUTPUT_GUARD,
};
