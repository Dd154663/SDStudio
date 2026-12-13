// 제공자 호출 형식과 도구 반복의 뼈대는 hyo0076/nai-studio 의 src/server/llm-agent.ts 를 제작자 허락 아래 바탕으로 했다.
//
// 앱 안 대화 — 제공자 어댑터(순수 함수, 네트워크 없음). 요청 본문을 만들고 응답 본문을 해석한다.
// 주소·인증 헤더는 전송 다리(main·네이티브)가 붙인다 — 여기서는 본문과 허용 헤더(anthropic-version)만 만든다.

import type { AgentChatProfileOptions, AgentChatProviderKind } from '../../../shared/agentChat';
import { parseAgentChatExtraBody, redactAgentChatMessage } from '../../../shared/agentChat';
import type { AgentToolResult } from '../agent/agentEndpoint';

export interface ToolDef {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface ProviderToolCall {
  id: string;
  name: string;
  args: Record<string, unknown>;
  /** 인자를 해석하지 못함(JSON 아님·객체 아님) — 있으면 실행하지 않고 오류 결과를 돌려준다 */
  argsError?: string;
}

export type TurnStop = 'end' | 'tool' | 'length' | 'refusal' | 'other';

/**
 * 한 번(또는 합계)의 토큰 사용량. 두 형식 모두 같은 뜻으로 담는다.
 * - inputTokens: 캐시에서 읽은 몫·캐시에 쓴 몫을 뺀 「새 입력」(OpenAI 호환의 prompt_tokens 는 캐시 몫을 포함하므로 빼서 담는다)
 * - cacheReadTokens: 캐시에서 읽은 입력
 * - cacheWriteTokens: 캐시에 쓴 입력 전체(5분 + 1시간)
 * - cacheWrite1hTokens: 그 가운데 1시간 보관 몫(없으면 전부 5분)
 * - totalTokens: 새 입력 + 캐시 읽기 + 캐시 쓰기 + 출력(전체 합)
 */
export interface TurnUsage {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  cacheWrite1hTokens?: number;
}

export interface ProviderTurnResult {
  text: string;
  toolCalls: ProviderToolCall[];
  stop: TurnStop;
  /** 제공자가 준 원문(stop_reason·finish_reason) */
  finishReason?: string;
  usage: TurnUsage;
  /** 다음 요청의 messages 에 그대로 덧붙일 assistant 메시지(제공자 형식) */
  rawAssistantMessage: unknown;
}

/**
 * 호출 상세 설정 — 프로필 옵션(AgentChatProfileOptions)을 그대로 넘겨도 되고 일부만 줘도 된다.
 * 빠진 칸·null = 싣지 않음. stream·price 는 본문을 만들 때 쓰지 않는다(stream 은 TurnRequestInput.stream).
 */
export type TurnTuning = Partial<AgentChatProfileOptions>;

export interface TurnRequestInput {
  model: string;
  /** 시스템 프롬프트. 배열이면 블록 여러 개(anthropic) — openai 는 이어 붙인다 */
  system: string | string[];
  messages: unknown[];
  tools: ToolDef[];
  tuning?: TurnTuning;
  /** true = 응답을 조각으로 받는다(본문에 stream 을 싣는다) */
  stream?: boolean;
}

export class ProviderHttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    /** 응답의 Retry-After(ms) — 전송 다리가 준 값 */
    readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = 'ProviderHttpError';
  }
}

export const ANTHROPIC_VERSION = '2023-06-01';
/** 지금 모델은 기본으로 추론하므로 넉넉히 둔다. */
const ANTHROPIC_MAX_TOKENS = 16000;
const CACHE_5M = { type: 'ephemeral' } as const;
const CACHE_1H = { type: 'ephemeral', ttl: '1h' } as const;
/** openai 호환의 reasoning_effort 로 싣는 값(xhigh·max 는 Claude 만) */
const OPENAI_EFFORTS: readonly string[] = ['low', 'medium', 'high'];

function systemBlocks(system: string | string[]): string[] {
  return (Array.isArray(system) ? system : [system]).filter((s) => typeof s === 'string' && s.length > 0);
}

function finite(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

/** 대화 기록 캐시에 표시를 붙일 수 없는 블록 */
const NO_CACHE_BLOCKS: readonly string[] = ['thinking', 'redacted_thinking'];

/**
 * 대화 기록 캐시 — 마지막 메시지의 마지막(붙일 수 있는) 블록에 5분 캐시 표시를 붙인 사본.
 * 원본 배열·메시지·블록은 고치지 않는다(다음 호출에서는 표시가 새 끝으로 옮겨가야 한다). 붙일 곳이 없으면 원본 그대로.
 */
export function withHistoryCacheMark(messages: unknown[]): unknown[] {
  if (!messages.length) return messages;
  const last = messages[messages.length - 1] as any;
  if (!last || typeof last !== 'object') return messages;
  let content: unknown[] | null = null;
  if (typeof last.content === 'string') {
    if (!last.content) return messages;
    content = [{ type: 'text', text: last.content, cache_control: CACHE_5M }];
  } else if (Array.isArray(last.content)) {
    for (let i = last.content.length - 1; i >= 0; i--) {
      const b = last.content[i];
      if (!b || typeof b !== 'object' || NO_CACHE_BLOCKS.includes(b.type)) continue;
      content = last.content.slice();
      content![i] = { ...b, cache_control: CACHE_5M };
      break;
    }
  }
  if (!content) return messages;
  const copy = messages.slice();
  copy[copy.length - 1] = { ...last, content };
  return copy;
}

/**
 * 대화 기록에서 추론 블록(thinking·redacted_thinking)을 모두 뺀 사본(Anthropic 형식 — 다른 형식의 메시지는 그대로 지나간다).
 * 추론 블록은 그것을 만든 안내문·도구·앞 기록에 묶여 있어, 그 가운데 하나라도 바뀐 뒤 그대로 보내면 400 으로 거절된다.
 * 전부 빼는 것은 허용된 복구다(글·도구 호출 블록은 남는다). 블록이 하나도 안 남는 메시지에는 자리 표시 글을 둔다
 * (내용이 빈 assistant 메시지는 거절된다). 바뀐 것이 없으면 원본 배열을 그대로 돌려준다.
 */
export function stripThinkingBlocks(messages: unknown[]): unknown[] {
  let changed = false;
  const out = messages.map((m: any) => {
    if (!m || typeof m !== 'object' || !Array.isArray(m.content)) return m;
    const kept = m.content.filter((b: any) => !(b && typeof b === 'object' && NO_CACHE_BLOCKS.includes(b.type)));
    if (kept.length === m.content.length) return m;
    changed = true;
    return { ...m, content: kept.length ? kept : [{ type: 'text', text: '(no text)' }] };
  });
  return changed ? out : messages;
}

/** 추가 본문(JSON 글)을 객체로 — 잘못된 글이면 빈 객체(정규화에서 이미 걸러지지만 한 번 더). */
function extraBodyOf(tuning: TurnTuning): Record<string, unknown> {
  return parseAgentChatExtraBody(tuning.extraBody ?? '') ?? {};
}

/** 한 턴의 요청 본문(JSON 글)과 허용 헤더. */
export function buildTurnRequest(
  provider: AgentChatProviderKind,
  input: TurnRequestInput,
): { headers: Record<string, string>; body: string } {
  const tuning = input.tuning ?? {};
  const effort = tuning.effort && tuning.effort !== 'default' ? tuning.effort : undefined;
  if (provider === 'anthropic') {
    // default = 싣지 않음(지금 모델은 기본으로 추론). adaptive 는 옛 모델용으로 명시해서 켤 때만.
    // 옛 형식 { type: 'enabled', budget_tokens } 는 지금 모델에서 400 — 쓰지 않는다.
    // temperature·top_p 는 싣지 않는다 — 지금 Claude 모델은 기본값이 아닌 값을 400 으로 거절한다(꼭 필요하면 「추가 본문」으로).
    const thinking = tuning.thinking === 'adaptive';
    const cache = tuning.cacheTtl === '1h' ? CACHE_1H : CACHE_5M;
    const sys = systemBlocks(input.system);
    const body: Record<string, unknown> = {
      model: input.model,
      max_tokens: finite(tuning.maxTokens) ? tuning.maxTokens : ANTHROPIC_MAX_TOKENS,
      ...(sys.length
        ? {
            system: sys.map((text, i) => ({
              type: 'text',
              text,
              ...(i === sys.length - 1 ? { cache_control: cache } : {}),
            })),
          }
        : {}),
      // 캐시 표시는 넷까지: 도구 1 + system 1 + 대화 1. 긴 보관(1시간)이 앞, 대화는 늘 5분.
      messages: withHistoryCacheMark(input.messages),
      ...(thinking ? { thinking: { type: 'adaptive' } } : {}),
      ...(effort ? { output_config: { effort } } : {}),
      ...(input.tools.length
        ? {
            // 도구 목록이 길어 요청마다 비용이 크다 — 마지막 도구에 캐시 표시
            tools: input.tools.map((t, i) => ({
              name: t.name,
              description: t.description,
              input_schema: t.parameters,
              ...(i === input.tools.length - 1 ? { cache_control: cache } : {}),
            })),
          }
        : {}),
      ...(input.stream ? { stream: true } : {}),
      // 맨 마지막에 얕게 합친다(model·messages·tools·system·stream 은 shared 함수가 이미 뺐다)
      ...extraBodyOf(tuning),
    };
    return { headers: { 'anthropic-version': ANTHROPIC_VERSION }, body: JSON.stringify(body) };
  }
  const sys = systemBlocks(input.system).join('\n\n');
  const body: Record<string, unknown> = {
    model: input.model,
    messages: [...(sys ? [{ role: 'system', content: sys }] : []), ...input.messages],
    ...(finite(tuning.temperature) ? { temperature: tuning.temperature } : {}),
    ...(finite(tuning.topP) ? { top_p: tuning.topP } : {}),
    ...(finite(tuning.maxTokens) ? { max_tokens: tuning.maxTokens } : {}),
    ...(finite(tuning.frequencyPenalty) ? { frequency_penalty: tuning.frequencyPenalty } : {}),
    ...(finite(tuning.presencePenalty) ? { presence_penalty: tuning.presencePenalty } : {}),
    ...(effort && OPENAI_EFFORTS.includes(effort) ? { reasoning_effort: effort } : {}),
    ...(input.tools.length
      ? {
          tools: input.tools.map((t) => ({
            type: 'function',
            function: { name: t.name, description: t.description, parameters: t.parameters },
          })),
        }
      : {}),
    // 조각 응답의 마지막에 usage 를 받으려면 include_usage 가 있어야 한다
    ...(input.stream ? { stream: true, stream_options: { include_usage: true } } : {}),
    ...extraBodyOf(tuning),
  };
  return { headers: {}, body: JSON.stringify(body) };
}

/** 오류 본문에서 사람이 읽을 문구를 뽑는다({ error: { message } }·{ error: '…' }·{ message } — 아니면 본문 그대로). */
export function extractErrorText(bodyText: string): string {
  try {
    const j = JSON.parse(bodyText);
    if (j && typeof j === 'object') {
      const e = (j as any).error;
      if (e && typeof e === 'object' && typeof e.message === 'string' && e.message) return e.message;
      if (typeof e === 'string' && e) return e;
      if (typeof (j as any).message === 'string' && (j as any).message) return (j as any).message;
    }
  } catch {
    // JSON 이 아님 — 본문 그대로
  }
  return bodyText.trim();
}

/** id 없이 온 호출에 붙이는 id — 턴마다 겹치지 않게 */
function localCallId(prefix: string, i: number): string {
  return `${prefix}_local_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}_${i}`;
}

function num(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
}

/** 인자 해석: 객체는 그대로, 글이면 JSON, 빈 값은 빈 객체. 그 밖은 해석 실패. */
function parseArgs(raw: unknown): { args: Record<string, unknown>; argsError?: string } {
  if (raw === undefined || raw === null) return { args: {} };
  if (typeof raw === 'object' && !Array.isArray(raw)) return { args: raw as Record<string, unknown> };
  if (typeof raw === 'string') {
    if (!raw.trim()) return { args: {} };
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return { args: parsed };
      return { args: {}, argsError: 'Tool arguments must be a JSON object.' };
    } catch {
      return { args: {}, argsError: 'Tool arguments are not valid JSON.' };
    }
  }
  return { args: {}, argsError: 'Tool arguments must be a JSON object.' };
}

/** id 없이 온 tool_use 에 붙인 id 를 채우고, 객체가 아닌 input 은 해석한 인자(실패면 빈 객체)로 — 다음 요청에서 거절되지 않게. */
function withToolUseIds(blocks: any[], calls: ProviderToolCall[]): any[] {
  let k = 0;
  return blocks.map((b) => {
    if (!b || b.type !== 'tool_use') return b;
    const call = calls[k++];
    const inputOk = b.input && typeof b.input === 'object' && !Array.isArray(b.input);
    if (b.id === call.id && inputOk) return b;
    return { ...b, id: call.id, ...(inputOk ? {} : { input: call.args }) };
  });
}

function anthropicStop(reason: string | undefined): TurnStop {
  switch (reason) {
    case 'end_turn':
      return 'end';
    case 'tool_use':
      return 'tool';
    case 'max_tokens':
    case 'model_context_window_exceeded':
      return 'length';
    case 'refusal':
      return 'refusal';
    default:
      return 'other';
  }
}

function openaiStop(reason: string | undefined): TurnStop {
  switch (reason) {
    case 'stop':
      return 'end';
    case 'tool_calls':
      return 'tool';
    case 'length':
      return 'length';
    case 'content_filter':
      return 'refusal';
    default:
      return 'other';
  }
}

/** 응답 본문 해석. 2xx 가 아니면 ProviderHttpError, JSON 이 아니거나 메시지가 비면 Error. */
export function parseTurnResponse(
  provider: AgentChatProviderKind,
  status: number,
  bodyText: string,
  retryAfterMs?: number,
): ProviderTurnResult {
  if (status < 200 || status >= 300) {
    const detail = extractErrorText(bodyText || '') || `HTTP ${status}`;
    throw new ProviderHttpError(status, redactAgentChatMessage(`API 오류(${status}): ${detail}`), retryAfterMs);
  }
  let json: any;
  try {
    json = JSON.parse(bodyText);
  } catch {
    throw new Error('제공자 응답을 해석하지 못했습니다(JSON 아님).');
  }
  if (!json || typeof json !== 'object') throw new Error('제공자 응답을 해석하지 못했습니다(JSON 아님).');

  if (provider === 'anthropic') {
    if (!Array.isArray(json.content)) throw new Error('API 응답에 메시지가 비어 있습니다.');
    return anthropicTurnResult(json.content, json.stop_reason, json.usage);
  }

  const choice = Array.isArray(json.choices) ? json.choices[0] : undefined;
  const msg = choice?.message;
  if (!msg || typeof msg !== 'object') throw new Error('API 응답에 메시지가 비어 있습니다.');
  return openaiTurnResult(msg, choice?.finish_reason, json.usage);
}

/** anthropic usage → TurnUsage. input_tokens 는 원래 캐시 몫을 빼고 센다. cache_creation 이 없으면 쓰기는 전부 5분으로 본다. */
export function anthropicUsage(u: any): TurnUsage {
  u = u && typeof u === 'object' ? u : {};
  const inputTokens = num(u.input_tokens);
  const outputTokens = num(u.output_tokens);
  const cacheRead = num(u.cache_read_input_tokens);
  const cacheWrite = num(u.cache_creation_input_tokens);
  const cacheWrite1h = Math.min(cacheWrite, num(u.cache_creation?.ephemeral_1h_input_tokens));
  return {
    inputTokens,
    outputTokens,
    totalTokens: inputTokens + cacheRead + cacheWrite + outputTokens,
    ...(cacheRead ? { cacheReadTokens: cacheRead } : {}),
    ...(cacheWrite ? { cacheWriteTokens: cacheWrite } : {}),
    ...(cacheWrite1h ? { cacheWrite1hTokens: cacheWrite1h } : {}),
  };
}

/** openai 호환 usage → TurnUsage. prompt_tokens 는 캐시 몫을 포함하므로 빼서 「새 입력」으로 담는다. */
export function openaiUsage(u: any): TurnUsage {
  u = u && typeof u === 'object' ? u : {};
  const prompt = num(u.prompt_tokens);
  const outputTokens = num(u.completion_tokens);
  // cached_tokens(OpenAI) — 없으면 일부 호환 서버의 prompt_cache_hit_tokens
  const cacheRead = Math.min(prompt, num(u.prompt_tokens_details?.cached_tokens) || num(u.prompt_cache_hit_tokens));
  return {
    inputTokens: prompt - cacheRead,
    outputTokens,
    totalTokens: num(u.total_tokens) || prompt + outputTokens,
    ...(cacheRead ? { cacheReadTokens: cacheRead } : {}),
  };
}

/** anthropic 응답(content 블록·stop_reason·usage) → 결과. 비스트리밍·스트리밍이 함께 쓴다. */
export function anthropicTurnResult(blocks: any[], stopReason: unknown, rawUsage: unknown): ProviderTurnResult {
  const finishReason = typeof stopReason === 'string' ? stopReason : undefined;
  const text = blocks
    .filter((b) => b && b.type === 'text' && typeof b.text === 'string' && b.text)
    .map((b) => b.text as string)
    .join('\n');
  const toolCalls: ProviderToolCall[] = blocks
    .filter((b) => b && b.type === 'tool_use')
    .map((b, i) => {
      const parsed = parseArgs(b.input);
      return {
        id: typeof b.id === 'string' && b.id ? b.id : localCallId('toolu', i),
        name: typeof b.name === 'string' ? b.name : '',
        ...parsed,
      };
    });
  let stop = anthropicStop(finishReason);
  if (toolCalls.length && (stop === 'end' || stop === 'other')) stop = 'tool';
  return {
    text,
    toolCalls,
    stop,
    finishReason,
    usage: anthropicUsage(rawUsage),
    // thinking 블록까지 원본 그대로(다음 요청에서 지우면 거절된다). id 없이 온 tool_use 만 붙인 id 를 채운다.
    rawAssistantMessage: { role: 'assistant', content: withToolUseIds(blocks, toolCalls) },
  };
}

/** openai 호환 응답(message·finish_reason·usage) → 결과. 비스트리밍·스트리밍이 함께 쓴다. */
export function openaiTurnResult(msg: any, finishReasonRaw: unknown, rawUsage: unknown): ProviderTurnResult {
  const finishReason = typeof finishReasonRaw === 'string' ? finishReasonRaw : undefined;
  const text =
    typeof msg.content === 'string'
      ? msg.content
      : Array.isArray(msg.content)
        ? msg.content.map((p: any) => (typeof p?.text === 'string' ? p.text : '')).join('')
        : '';
  const rawCalls: any[] = Array.isArray(msg.tool_calls) ? msg.tool_calls : [];
  const toolCalls: ProviderToolCall[] = rawCalls.map((tc, i) => {
    const parsed = parseArgs(tc?.function?.arguments);
    return {
      id: typeof tc?.id === 'string' && tc.id ? tc.id : localCallId('call', i),
      name: typeof tc?.function?.name === 'string' ? tc.function.name : '',
      ...parsed,
    };
  });
  let stop = openaiStop(finishReason);
  if (toolCalls.length && (stop === 'end' || stop === 'other')) stop = 'tool';
  return {
    text,
    toolCalls,
    stop,
    finishReason,
    usage: openaiUsage(rawUsage),
    // 결과 메시지의 tool_call_id 와 맞도록 id 를 채운 호출로 다시 싣는다(id 없이 온 호환 서버 대비)
    rawAssistantMessage: {
      role: 'assistant',
      content: text || null,
      ...(rawCalls.length
        ? {
            tool_calls: rawCalls.map((tc, i) => ({
              id: toolCalls[i].id,
              type: 'function',
              function: {
                name: toolCalls[i].name,
                arguments:
                  typeof tc?.function?.arguments === 'string'
                    ? tc.function.arguments
                    : JSON.stringify(tc?.function?.arguments ?? {}),
              },
            })),
          }
        : {}),
    },
  };
}

/** 사용자의 글 한 줄을 제공자 형식 메시지로. */
export function userTextMessage(_provider: AgentChatProviderKind, text: string): unknown {
  return { role: 'user', content: text };
}

export interface ToolResultItem {
  call: ProviderToolCall;
  result: AgentToolResult;
}

function resultText(result: AgentToolResult): string {
  const texts = result.content.filter((c) => c.type === 'text').map((c) => (c as { text: string }).text);
  if (texts.length) return texts.join('\n');
  if (result.structuredContent) return JSON.stringify(result.structuredContent);
  return '';
}

function resultImages(result: AgentToolResult): { data: string; mimeType: string }[] {
  return result.content
    .filter((c) => c.type === 'image')
    .map((c) => ({ data: (c as any).data as string, mimeType: (c as any).mimeType as string }));
}

/** 도구 결과들을 다음 요청에 덧붙일 메시지(들)로. 호출 순서 그대로. */
export function toolResultMessages(provider: AgentChatProviderKind, items: ToolResultItem[]): unknown[] {
  if (!items.length) return [];
  if (provider === 'anthropic') {
    return [
      {
        role: 'user',
        content: items.map(({ call, result }) => {
          const text = resultText(result);
          const images = resultImages(result);
          const content: unknown[] = [
            ...(text || !images.length ? [{ type: 'text', text: text || '(empty result)' }] : []),
            ...images.map((img) => ({
              type: 'image',
              source: { type: 'base64', media_type: img.mimeType, data: img.data },
            })),
          ];
          return {
            type: 'tool_result',
            tool_use_id: call.id,
            content,
            ...(result.isError ? { is_error: true } : {}),
          };
        }),
      },
    ];
  }
  // openai: 호출마다 tool 메시지(글만). 그림은 모든 tool 메시지 뒤에 user 메시지 하나로.
  const out: unknown[] = [];
  const imageParts: unknown[] = [];
  for (const { call, result } of items) {
    const images = resultImages(result);
    let text = resultText(result) || '(empty result)';
    if (result.isError) text = `Error: ${text}`;
    if (images.length) text += `\n[${images.length} image(s) attached in the next user message]`;
    out.push({ role: 'tool', tool_call_id: call.id, content: text });
    if (images.length) {
      imageParts.push({ type: 'text', text: `Images returned by tool ${call.name} (call ${call.id}):` });
      for (const img of images) {
        imageParts.push({ type: 'image_url', image_url: { url: `data:${img.mimeType};base64,${img.data}` } });
      }
    }
  }
  if (imageParts.length) out.push({ role: 'user', content: imageParts });
  return out;
}

/** endpointToolList(...).tools 를 ToolDef 로. */
export function toolDefsFromEndpoint(
  tools: readonly { name: string; description?: string; inputSchema?: Record<string, unknown> }[],
): ToolDef[] {
  return tools.map((t) => ({
    name: t.name,
    description: t.description ?? '',
    parameters: t.inputSchema ?? { type: 'object', properties: {} },
  }));
}
