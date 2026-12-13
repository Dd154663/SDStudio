// 제공자 호출 형식과 도구 반복의 뼈대는 hyo0076/nai-studio 의 src/server/llm-agent.ts 를 제작자 허락 아래 바탕으로 했다.
//
// 앱 안 대화 — OpenAI 호환(Chat Completions) 형식. 요청 본문을 만들고 응답·스트림을 해석한다(순수 함수).
// 가장 보수적인 모양으로 보낸다(로컬 서버·여러 호환 서비스가 받는 공통분모).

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

/** reasoning_effort 로 싣는 값(xhigh·max 는 싣지 않는다) */
const OPENAI_EFFORTS: readonly string[] = ['low', 'medium', 'high'];

function buildRequest(input: TurnRequestInput): { headers: Record<string, string>; body: string } {
  const tuning = input.tuning ?? {};
  const effort = tuning.effort && tuning.effort !== 'default' ? tuning.effort : undefined;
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

function parseResponse(json: any): ProviderTurnResult {
  const choice = Array.isArray(json.choices) ? json.choices[0] : undefined;
  const msg = choice?.message;
  if (!msg || typeof msg !== 'object') throw new Error('API 응답에 메시지가 비어 있습니다.');
  return openaiTurnResult(msg, choice?.finish_reason, json.usage);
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

function createStreamParser(onDelta: (text: string) => void): TurnStreamParser {
  let text = '';
  const calls = new Map<number, OpenAiCall>();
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
      const err = typeof j.error === 'string' ? { message: j.error } : j.error;
      error = streamError(err);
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
      const msg = { role: 'assistant', content: text || null, ...(toolCalls.length ? { tool_calls: toolCalls } : {}) };
      return openaiTurnResult(msg, finishReason, usage);
    },
  };
}

export const openaiChatFormat: ChatFormat = {
  buildRequest,
  parseResponse,
  createStreamParser,
  userMessage: (text) => ({ role: 'user', content: text }),
  toolResultMessages,
};
