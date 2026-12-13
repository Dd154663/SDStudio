// 제공자 호출 형식과 도구 반복의 뼈대는 hyo0076/nai-studio 의 src/server/llm-agent.ts 를 제작자 허락 아래 바탕으로 했다.
//
// 앱 안 대화 — Claude(Anthropic Messages) 형식. 요청 본문을 만들고 응답·스트림을 해석한다(순수 함수).

import type { AgentChatProfileOptions } from '../../../../shared/agentChat';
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
  streamError,
  systemBlocks,
} from './common';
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

export const ANTHROPIC_VERSION = '2023-06-01';
/** 지금 모델은 기본으로 추론하므로 넉넉히 둔다. */
const ANTHROPIC_MAX_TOKENS = 16000;
const CACHE_5M = { type: 'ephemeral' } as const;
const CACHE_1H = { type: 'ephemeral', ttl: '1h' } as const;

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

function buildRequest(input: TurnRequestInput): { headers: Record<string, string>; body: string } {
  const tuning: Partial<AgentChatProfileOptions> = input.tuning ?? {};
  const effort = tuning.effort && tuning.effort !== 'default' ? tuning.effort : undefined;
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
    // 맨 마지막에 얕게 합친다(덮을 수 없는 칸은 shared 함수가 이미 뺐다)
    ...extraBodyOf(tuning),
  };
  return { headers: { 'anthropic-version': ANTHROPIC_VERSION }, body: JSON.stringify(body) };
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

function parseResponse(json: any): ProviderTurnResult {
  if (!Array.isArray(json.content)) throw new Error('API 응답에 메시지가 비어 있습니다.');
  return anthropicTurnResult(json.content, json.stop_reason, json.usage);
}

function toolResultMessages(items: ToolResultItem[]): unknown[] {
  if (!items.length) return [];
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

function mergeUsage(into: Record<string, unknown>, u: unknown): void {
  if (!u || typeof u !== 'object') return;
  for (const [k, v] of Object.entries(u as Record<string, unknown>)) {
    if (v === null || v === undefined) continue;
    into[k] = v;
  }
}

interface AnthropicBlock {
  block: any;
  json: string;
  hasJson: boolean;
}

function createStreamParser(onDelta: (text: string) => void): TurnStreamParser {
  const blocks = new Map<number, AnthropicBlock>();
  const usage: Record<string, unknown> = {};
  let stopReason: unknown;
  let ended = false;
  let error: Error | null = null;
  let textSent = false;
  let lastTextIndex: number | null = null;

  const handle = (e: SseEvent) => {
    if (error) return;
    const j = parseJson(e.data);
    if (!j || typeof j !== 'object') return;
    const type = typeof j.type === 'string' ? j.type : e.event;
    switch (type) {
      case 'message_start':
        mergeUsage(usage, j.message?.usage);
        return;
      case 'content_block_start': {
        const idx = typeof j.index === 'number' ? j.index : blocks.size;
        const cb = j.content_block && typeof j.content_block === 'object' ? { ...j.content_block } : { type: 'unknown' };
        blocks.set(idx, { block: cb, json: '', hasJson: false });
        return;
      }
      case 'content_block_delta': {
        const idx = typeof j.index === 'number' ? j.index : -1;
        let entry = blocks.get(idx);
        const d = j.delta ?? {};
        if (!entry) {
          // 시작 이벤트 없이 온 조각 — 종류를 조각으로 짐작해 만든다
          const guess = d.type === 'text_delta' ? { type: 'text', text: '' } : d.type === 'thinking_delta' || d.type === 'signature_delta' ? { type: 'thinking', thinking: '', signature: '' } : { type: 'unknown' };
          entry = { block: guess, json: '', hasJson: false };
          blocks.set(idx, entry);
        }
        const b = entry.block;
        if (d.type === 'text_delta' && typeof d.text === 'string') {
          b.text = (typeof b.text === 'string' ? b.text : '') + d.text;
          if (d.text) {
            // 글 블록이 바뀌면 줄을 나눈다(비스트리밍 결과는 블록을 \n 으로 잇는다)
            if (textSent && lastTextIndex !== idx) onDelta('\n');
            lastTextIndex = idx;
            textSent = true;
            onDelta(d.text);
          }
        } else if (d.type === 'input_json_delta' && typeof d.partial_json === 'string') {
          entry.json += d.partial_json;
          entry.hasJson = true;
        } else if (d.type === 'thinking_delta' && typeof d.thinking === 'string') {
          b.thinking = (typeof b.thinking === 'string' ? b.thinking : '') + d.thinking;
        } else if (d.type === 'signature_delta' && typeof d.signature === 'string') {
          // 서명은 다음 요청에 블록이 그대로 실려야 하므로 반드시 보존한다
          b.signature = (typeof b.signature === 'string' ? b.signature : '') + d.signature;
        }
        return;
      }
      case 'message_delta':
        mergeUsage(usage, j.usage);
        if (j.delta && typeof j.delta === 'object' && j.delta.stop_reason !== undefined) stopReason = j.delta.stop_reason;
        ended = true;
        return;
      case 'message_stop':
        ended = true;
        return;
      case 'error':
        error = streamError(j.error);
        return;
      default:
        // ping·content_block_stop·모르는 이벤트는 무시
        return;
    }
  };

  const reader = new SseReader(handle);
  return {
    feed(text) {
      reader.feed(text);
    },
    finish() {
      reader.end();
      if (error) throw error;
      if (!ended) throw new TransportError('network', CUT_MESSAGE);
      const content = [...blocks.entries()]
        .sort((a, b) => a[0] - b[0])
        // 빈 글 블록은 다음 요청에서 거절되므로 뺀다
        .filter(([, e]) => e.block.type !== 'unknown' && !(e.block.type === 'text' && !e.block.text))
        .map(([, e]) => {
          if (!e.hasJson) return e.block;
          // 인자 조각을 이어 붙인 JSON — 빈 글은 빈 객체, 해석 실패는 글 그대로(결과 함수가 해석 실패로 표시한다)
          const raw = e.json;
          if (!raw.trim()) return { ...e.block, input: {} };
          const parsed = parseJson(raw);
          return { ...e.block, input: parsed !== undefined ? parsed : raw };
        });
      return anthropicTurnResult(content, stopReason, usage);
    },
  };
}

export const anthropicFormat: ChatFormat = {
  buildRequest,
  parseResponse,
  createStreamParser,
  // 그림이 있으면 그림을 먼저, 글을 뒤에(그림 없는 글은 종전 모양 그대로)
  userMessage: (text, images) =>
    images?.length
      ? {
          role: 'user',
          content: [
            ...images.map((img) => ({ type: 'image', source: { type: 'base64', media_type: img.mimeType, data: img.data } })),
            { type: 'text', text },
          ],
        }
      : { role: 'user', content: text },
  toolResultMessages,
};
