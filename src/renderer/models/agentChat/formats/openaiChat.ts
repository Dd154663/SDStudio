// 제공자 호출 형식과 도구 반복의 뼈대는 hyo0076/nai-studio 의 src/server/llm-agent.ts 를 제작자 허락 아래 바탕으로 했다.
//
// 앱 안 대화 — OpenAI 호환(Chat Completions) 형식. 요청 본문을 만들고 응답·스트림을 해석한다(순수 함수).
// 가장 보수적인 모양으로 보낸다(로컬 서버·여러 호환 서비스가 받는 공통분모).
// 같은 형식을 쓰되 서비스에 맞춘 보정이 필요한 곳(OpenRouter)은 ChatFlavor 의 깃발로 켠다 — 깃발이 없으면 전과 똑같다.

import { redactAgentChatMessage } from '../../../../shared/agentChat';
import { TransportError } from '../retry';
import {
  CUT_MESSAGE,
  extraBodyOf,
  finite,
  localCallId,
  num,
  parseArgs,
  parseJson,
  resultImages,
  resultText,
  SseEvent,
  SseReader,
  systemBlocks,
} from './common';
import { ProviderHttpError } from './types';
import type {
  ChatFormat,
  ProviderToolCall,
  ProviderTurnResult,
  ToolResultItem,
  TurnRequestInput,
  TurnStop,
  TurnStreamParser,
  TurnUsage,
} from './types';

/** 서비스에 맞춘 보정 깃발. 모두 꺼져 있으면 가장 보수적인 공통 모양이다. */
export interface ChatFlavor {
  /** 받은 assistant 메시지의 추론 기록(reasoning_details)과 도구 호출의 덧붙은 칸을 고치지 않고 기록에 보관해 되돌려 보낸다 */
  keepReasoning?: boolean;
  /** 추론 강도를 reasoning_effort 대신 reasoning: { effort } 로 싣는다(xhigh 까지, max 는 xhigh 로) */
  reasoningObject?: boolean;
  /** Claude 모델(`anthropic/…`)이면 시스템 지시와 마지막 사용자 글에 캐시 표시(cache_control)를 붙인다 */
  claudeCacheMarks?: boolean;
  /** 응답의 usage.cost(달러)를 실제 비용으로 담는다 */
  reportedCost?: boolean;
}

/** reasoning_effort 로 싣는 값(xhigh·max 는 싣지 않는다) */
const OPENAI_EFFORTS: readonly string[] = ['low', 'medium', 'high'];
/** reasoning: { effort } 로 싣는 값 */
const REASONING_OBJECT_EFFORT: Record<string, string> = { low: 'low', medium: 'medium', high: 'high', xhigh: 'xhigh', max: 'xhigh' };

const EPHEMERAL = { type: 'ephemeral' };

function isObject(v: unknown): v is Record<string, any> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

/**
 * Claude 모델용 캐시 표시 — 사본에만 붙인다(저장된 기록은 그대로).
 * 표시하려면 content 가 부분 배열이어야 한다: 시스템 지시의 글 부분과, 글이 든 마지막 사용자 메시지의 마지막 글 부분.
 */
function withClaudeCacheMarks(sys: string, messages: unknown[]): unknown[] {
  const out: unknown[] = sys ? [{ role: 'system', content: [{ type: 'text', text: sys, cache_control: EPHEMERAL }] }] : [];
  let target = -1;
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (!isObject(m) || m.role !== 'user') continue;
    const hasText =
      (typeof m.content === 'string' && m.content.length > 0) ||
      (Array.isArray(m.content) && m.content.some((p: any) => isObject(p) && p.type === 'text'));
    if (hasText) {
      target = i;
      break;
    }
  }
  messages.forEach((m, i) => {
    if (i !== target || !isObject(m)) {
      out.push(m);
      return;
    }
    if (typeof m.content === 'string') {
      out.push({ ...m, content: [{ type: 'text', text: m.content, cache_control: EPHEMERAL }] });
      return;
    }
    const parts = m.content as any[];
    let last = -1;
    parts.forEach((p, pi) => {
      if (isObject(p) && p.type === 'text') last = pi;
    });
    out.push({ ...m, content: parts.map((p, pi) => (pi === last ? { ...p, cache_control: EPHEMERAL } : p)) });
  });
  return out;
}

function buildRequest(flavor: ChatFlavor, input: TurnRequestInput): { headers: Record<string, string>; body: string } {
  const tuning = input.tuning ?? {};
  const effort = tuning.effort && tuning.effort !== 'default' ? tuning.effort : undefined;
  const sys = systemBlocks(input.system).join('\n\n');
  const marked = !!flavor.claudeCacheMarks && /^anthropic\//i.test(input.model.trim());
  const body: Record<string, unknown> = {
    model: input.model,
    messages: marked
      ? withClaudeCacheMarks(sys, input.messages)
      : [...(sys ? [{ role: 'system', content: sys }] : []), ...input.messages],
    ...(finite(tuning.temperature) ? { temperature: tuning.temperature } : {}),
    ...(finite(tuning.topP) ? { top_p: tuning.topP } : {}),
    ...(finite(tuning.maxTokens) ? { max_tokens: tuning.maxTokens } : {}),
    ...(finite(tuning.frequencyPenalty) ? { frequency_penalty: tuning.frequencyPenalty } : {}),
    ...(finite(tuning.presencePenalty) ? { presence_penalty: tuning.presencePenalty } : {}),
    ...(flavor.reasoningObject
      ? effort && REASONING_OBJECT_EFFORT[effort]
        ? { reasoning: { effort: REASONING_OBJECT_EFFORT[effort] } }
        : {}
      : effort && OPENAI_EFFORTS.includes(effort)
        ? { reasoning_effort: effort }
        : {}),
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

/**
 * openai 호환 usage → TurnUsage. prompt_tokens 는 캐시 몫을 포함하므로 빼서 「새 입력」으로 담는다.
 * 캐시에 쓴 몫(cache_write_tokens)을 알려 주는 서비스면 그것도 뺀다. flavor.reportedCost 면 usage.cost 를 실제 비용으로 담는다.
 */
export function openaiUsage(u: any, flavor: ChatFlavor = {}): TurnUsage {
  u = u && typeof u === 'object' ? u : {};
  const prompt = num(u.prompt_tokens);
  const outputTokens = num(u.completion_tokens);
  // cached_tokens(OpenAI) — 없으면 일부 호환 서버의 prompt_cache_hit_tokens
  const cacheRead = Math.min(prompt, num(u.prompt_tokens_details?.cached_tokens) || num(u.prompt_cache_hit_tokens));
  const cacheWrite = Math.min(prompt - cacheRead, num(u.prompt_tokens_details?.cache_write_tokens));
  const cost = flavor.reportedCost && typeof u.cost === 'number' && Number.isFinite(u.cost) && u.cost >= 0 ? u.cost : undefined;
  return {
    inputTokens: prompt - cacheRead - cacheWrite,
    outputTokens,
    totalTokens: num(u.total_tokens) || prompt + outputTokens,
    ...(cacheRead ? { cacheReadTokens: cacheRead } : {}),
    ...(cacheWrite ? { cacheWriteTokens: cacheWrite } : {}),
    ...(cost !== undefined ? { reportedCost: cost } : {}),
  };
}

/** 응답 본문·스트림 조각의 error 칸 → 오류. code 가 HTTP 상태 숫자면 그 상태의 오류로 본다(429·502 등은 재시도 대상). */
function chatBodyError(raw: unknown): Error {
  const e = typeof raw === 'string' ? { message: raw } : isObject(raw) ? raw : {};
  const code = typeof e.code === 'number' && Number.isFinite(e.code) ? e.code : undefined;
  const type = typeof e.type === 'string' ? e.type : typeof e.code === 'string' ? e.code : '';
  const message = typeof e.message === 'string' && e.message ? e.message : type || 'unknown error';
  const label = code !== undefined ? String(code) : type;
  const text = redactAgentChatMessage(`API 오류${label ? `(${label})` : ''}: ${message}`);
  if (code !== undefined && code >= 400 && code <= 599) return new ProviderHttpError(code, text);
  if (type === 'overloaded_error') return new ProviderHttpError(503, text);
  return new Error(text);
}

/** openai 호환 응답(message·finish_reason·usage) → 결과. 비스트리밍·스트리밍이 함께 쓴다. */
export function openaiTurnResult(
  msg: any,
  finishReasonRaw: unknown,
  rawUsage: unknown,
  flavor: ChatFlavor = {},
): ProviderTurnResult {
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
    usage: openaiUsage(rawUsage, flavor),
    // 결과 메시지의 tool_call_id 와 맞도록 id 를 채운 호출로 다시 싣는다(id 없이 온 호환 서버 대비)
    rawAssistantMessage: {
      role: 'assistant',
      content: text || null,
      // 추론 기록은 받은 그대로(고치면 서명이 맞지 않아 거절된다)
      ...(flavor.keepReasoning && Array.isArray(msg.reasoning_details) && msg.reasoning_details.length
        ? { reasoning_details: msg.reasoning_details }
        : {}),
      ...(rawCalls.length
        ? {
            tool_calls: rawCalls.map((tc, i) => ({
              // 호출에 덧붙어 온 칸(서명 등)도 지킨다
              ...(flavor.keepReasoning && isObject(tc) ? tc : {}),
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

function parseResponse(flavor: ChatFlavor, json: any): ProviderTurnResult {
  const choice = Array.isArray(json.choices) ? json.choices[0] : undefined;
  const msg = choice?.message;
  if (!msg || typeof msg !== 'object') {
    // 상태는 200 인데 본문이 오류인 서비스가 있다(OpenRouter 등)
    if (json.error) throw chatBodyError(json.error);
    throw new Error('API 응답에 메시지가 비어 있습니다.');
  }
  return openaiTurnResult(msg, choice?.finish_reason, json.usage, flavor);
}

/**
 * 스트리밍으로 온 추론 기록 조각을 합친다. 같은 index(와 type)의 항목은 글 칸(text·summary·data)을 잇고
 * 나머지 칸(signature·id·format)은 마지막으로 온 값으로 둔다. index 가 없으면 합치지 않고 따로 둔다.
 */
function mergeReasoningDetails(acc: Record<string, any>[], incoming: unknown[]): void {
  for (const det of incoming) {
    if (!isObject(det)) continue;
    const cur =
      typeof det.index === 'number'
        ? acc.find((a) => a.index === det.index && (a.type === det.type || !a.type || !det.type))
        : undefined;
    if (!cur) {
      acc.push({ ...det });
      continue;
    }
    for (const [k, v] of Object.entries(det)) {
      if (v === null || v === undefined || k === 'index') continue;
      if ((k === 'text' || k === 'summary' || k === 'data') && typeof v === 'string' && typeof cur[k] === 'string') cur[k] += v;
      else cur[k] = v;
    }
  }
}

/** 호출마다 tool 메시지(글만). 그림은 모든 tool 메시지 뒤에 user 메시지 하나로. */
function toolResultMessages(items: ToolResultItem[]): unknown[] {
  if (!items.length) return [];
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

interface OpenAiCall {
  id: string;
  type: string;
  name: string;
  args: string;
}

function createStreamParser(flavor: ChatFlavor, onDelta: (text: string) => void): TurnStreamParser {
  let text = '';
  const calls = new Map<number, OpenAiCall>();
  const reasoning: Record<string, any>[] = [];
  let finishReason: unknown;
  let usage: unknown;
  let done = false;
  let error: Error | null = null;

  const handle = (e: SseEvent) => {
    if (error) return;
    const data = e.data.trim();
    if (data === '[DONE]') {
      done = true;
      return;
    }
    const j = parseJson(data);
    if (!j || typeof j !== 'object') return;
    if (j.error) {
      error = chatBodyError(j.error);
      return;
    }
    if (j.usage && typeof j.usage === 'object') usage = j.usage;
    const choice = Array.isArray(j.choices) ? j.choices[0] : undefined;
    if (!choice) return;
    const d = choice.delta ?? {};
    if (typeof d.content === 'string' && d.content) {
      text += d.content;
      onDelta(d.content);
    }
    if (flavor.keepReasoning && Array.isArray(d.reasoning_details)) mergeReasoningDetails(reasoning, d.reasoning_details);
    if (Array.isArray(d.tool_calls)) {
      d.tool_calls.forEach((tc: any, pos: number) => {
        const idx = typeof tc?.index === 'number' ? tc.index : pos;
        let c = calls.get(idx);
        if (!c) {
          c = { id: '', type: 'function', name: '', args: '' };
          calls.set(idx, c);
        }
        if (typeof tc?.id === 'string' && tc.id && !c.id) c.id = tc.id;
        if (typeof tc?.type === 'string' && tc.type) c.type = tc.type;
        if (typeof tc?.function?.name === 'string') c.name += tc.function.name;
        if (typeof tc?.function?.arguments === 'string') c.args += tc.function.arguments;
      });
    }
    if (typeof choice.finish_reason === 'string' && choice.finish_reason) finishReason = choice.finish_reason;
  };

  const reader = new SseReader(handle);
  return {
    feed(chunk) {
      reader.feed(chunk);
    },
    finish() {
      reader.end();
      if (error) throw error;
      if (!done && finishReason === undefined) throw new TransportError('network', CUT_MESSAGE);
      const toolCalls = [...calls.entries()]
        .sort((a, b) => a[0] - b[0])
        .map(([, c]) => ({
          ...(c.id ? { id: c.id } : {}),
          type: c.type,
          function: { name: c.name, arguments: c.args },
        }));
      const msg = {
        role: 'assistant',
        content: text || null,
        ...(reasoning.length ? { reasoning_details: reasoning } : {}),
        ...(toolCalls.length ? { tool_calls: toolCalls } : {}),
      };
      return openaiTurnResult(msg, finishReason, usage, flavor);
    },
  };
}

/** Chat Completions 형식 하나를 만든다(깃발 없음 = 공통 모양). */
export function createOpenaiChatFormat(flavor: ChatFlavor = {}): ChatFormat {
  return {
    buildRequest: (input) => buildRequest(flavor, input),
    parseResponse: (json) => parseResponse(flavor, json),
    createStreamParser: (onDelta) => createStreamParser(flavor, onDelta),
    userMessage: (text, images) =>
      images?.length
        ? {
            role: 'user',
            content: [
              { type: 'text', text },
              ...images.map((img) => ({ type: 'image_url', image_url: { url: `data:${img.mimeType};base64,${img.data}` } })),
            ],
          }
        : { role: 'user', content: text },
    toolResultMessages,
  };
}

/** OpenAI 호환 — 보정 없이 가장 보수적으로 */
export const openaiChatFormat: ChatFormat = createOpenaiChatFormat();

/**
 * OpenRouter — 같은 형식에 이 서비스의 문서에 맞춘 보정을 켠다: 추론 기록 보관, reasoning: { effort },
 * Claude 모델의 캐시 표시, usage.cost. 2026-12 문서 기준이며 실제 키로는 확인하지 못했다(가짜 서버로만 확인).
 */
export const OPENROUTER_FLAVOR: ChatFlavor = { keepReasoning: true, reasoningObject: true, claudeCacheMarks: true, reportedCost: true };
export const openrouterFormat: ChatFormat = createOpenaiChatFormat(OPENROUTER_FLAVOR);
