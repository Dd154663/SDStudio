// 앱 안 대화 — OpenAI Responses 형식(`POST …/responses`). 요청 본문을 만들고 응답·스트림을 해석한다(순수 함수).
//
// 대화 기록은 `input` 항목의 배열이다: 사용자 글 { role: 'user', content }, 받은 출력 항목(추론·글·도구 호출)을 그대로,
// 도구 결과 { type: 'function_call_output', call_id, output }.
// 서버에 대화를 두지 않는다(store: false) — 그래서 추론 항목은 암호문(encrypted_content)째 받아 다음 요청에 되돌려 보낸다.
// 2026-12 문서 기준으로 쓴 것이다(이벤트 이름·사용량 칸). 실제 키 실기로 확인한 범위는 플랜에 적는다.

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

/** reasoning.effort 로 싣는 값 */
const RESPONSES_EFFORTS: readonly string[] = ['low', 'medium', 'high', 'xhigh', 'max'];

function buildRequest(input: TurnRequestInput): { headers: Record<string, string>; body: string } {
  const tuning = input.tuning ?? {};
  const effort = tuning.effort && tuning.effort !== 'default' ? tuning.effort : undefined;
  const sys = systemBlocks(input.system).join('\n\n');
  const body: Record<string, unknown> = {
    model: input.model,
    ...(sys ? { instructions: sys } : {}),
    input: input.messages,
    ...(input.tools.length
      ? {
          // strict 의 기본은 true 인데, 그러면 선택 인자가 있는 스키마가 거절된다 — 늘 false 로 밝힌다
          tools: input.tools.map((t) => ({
            type: 'function',
            name: t.name,
            description: t.description,
            parameters: t.parameters,
            strict: false,
          })),
        }
      : {}),
    // 서버에 두지 않고, 추론 항목은 암호문째 받는다(다음 요청에 되돌려 보내려면 필요하다)
    store: false,
    include: ['reasoning.encrypted_content'],
    ...(effort && RESPONSES_EFFORTS.includes(effort) ? { reasoning: { effort } } : {}),
    ...(finite(tuning.maxTokens) ? { max_output_tokens: tuning.maxTokens } : {}),
    ...(finite(tuning.temperature) ? { temperature: tuning.temperature } : {}),
    ...(finite(tuning.topP) ? { top_p: tuning.topP } : {}),
    ...(input.stream ? { stream: true } : {}),
    ...extraBodyOf(tuning),
  };
  return { headers: {}, body: JSON.stringify(body) };
}

/**
 * Responses usage → TurnUsage. input_tokens 는 캐시에서 읽은 몫을 포함하므로 빼서 「새 입력」으로 담는다.
 * 캐시에 쓴 몫(cache_write_tokens)을 알려 주는 모델이면 그것도 뺀다(입력에 포함돼 온다고 본다 — 실기 확인 대상).
 */
export function responsesUsage(u: any): TurnUsage {
  u = u && typeof u === 'object' ? u : {};
  const input = num(u.input_tokens);
  const outputTokens = num(u.output_tokens);
  const details = u.input_tokens_details && typeof u.input_tokens_details === 'object' ? u.input_tokens_details : {};
  const cacheRead = Math.min(input, num(details.cached_tokens));
  const cacheWrite = Math.min(input - cacheRead, num(details.cache_write_tokens) || num(u.cache_write_tokens));
  return {
    inputTokens: input - cacheRead - cacheWrite,
    outputTokens,
    totalTokens: num(u.total_tokens) || input + outputTokens,
    ...(cacheRead ? { cacheReadTokens: cacheRead } : {}),
    ...(cacheWrite ? { cacheWriteTokens: cacheWrite } : {}),
  };
}

function isObject(v: unknown): v is Record<string, any> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

/** 출력 항목(들)·status·incomplete_details·usage → 결과. 비스트리밍·스트리밍이 함께 쓴다. */
export function responsesTurnResult(
  rawItems: unknown[],
  statusRaw: unknown,
  incomplete: unknown,
  rawUsage: unknown,
): ProviderTurnResult {
  const items = rawItems.filter(isObject);
  const status = typeof statusRaw === 'string' ? statusRaw : undefined;
  const reason = isObject(incomplete) && typeof incomplete.reason === 'string' ? incomplete.reason : undefined;

  const texts: string[] = [];
  let refused = false;
  for (const it of items) {
    if (it.type !== 'message' || !Array.isArray(it.content)) continue;
    let text = '';
    for (const part of it.content) {
      if (!isObject(part)) continue;
      if (part.type === 'output_text' && typeof part.text === 'string') text += part.text;
      else if (part.type === 'refusal') refused = true;
    }
    if (text) texts.push(text);
  }
  const text = texts.join('\n');

  const toolCalls: ProviderToolCall[] = [];
  let needsCleanIds = false;
  const kept: Record<string, any>[] = [];
  for (const it of items) {
    if (it.type === 'reasoning' && !(typeof it.encrypted_content === 'string' && it.encrypted_content)) {
      // 암호문 없이 온 추론 항목은 서버에 두지 않는 방식에서는 되돌려 보낼 수 없다 — 뺀다
      needsCleanIds = true;
      continue;
    }
    if (it.type === 'function_call') {
      const id = typeof it.call_id === 'string' && it.call_id ? it.call_id : localCallId('call', toolCalls.length);
      toolCalls.push({ id, name: typeof it.name === 'string' ? it.name : '', ...parseArgs(it.arguments) });
      kept.push(
        it.call_id === id && typeof it.arguments === 'string'
          ? it
          : { ...it, call_id: id, arguments: typeof it.arguments === 'string' ? it.arguments : JSON.stringify(it.arguments ?? {}) },
      );
      continue;
    }
    kept.push(it);
  }
  // 추론 항목을 뺐으면 남은 항목의 id 도 뗀다(id 가 있으면 짝이던 추론 항목을 찾다 거절될 수 있다)
  const back = needsCleanIds
    ? kept.map((it) => {
        const { id: _id, ...rest } = it;
        return rest;
      })
    : kept;

  let stop: TurnStop;
  if (status === 'incomplete') stop = reason === 'max_output_tokens' ? 'length' : reason === 'content_filter' ? 'refusal' : 'other';
  else if (refused && !text && !toolCalls.length) stop = 'refusal';
  else if (status === 'completed' || status === undefined) stop = 'end';
  else stop = 'other';
  if (toolCalls.length && (stop === 'end' || stop === 'other')) stop = 'tool';

  return {
    text,
    toolCalls,
    stop,
    finishReason: status === 'incomplete' && reason ? `incomplete:${reason}` : status,
    usage: responsesUsage(rawUsage),
    rawAssistantMessage: { role: 'assistant', content: text },
    rawAssistantItems: back,
  };
}

/** 응답 객체의 error 칸 → 오류(없으면 null) */
function responseError(json: any): Error | null {
  const e = json?.error;
  if (!isObject(e)) return null;
  const code = typeof e.code === 'string' ? e.code : typeof e.type === 'string' ? e.type : '';
  const message = typeof e.message === 'string' && e.message ? e.message : code || 'response failed';
  return new Error(redactAgentChatMessage(`API 오류${code ? `(${code})` : ''}: ${message}`));
}

function parseResponse(json: any): ProviderTurnResult {
  const failed = json.status === 'failed' ? (responseError(json) ?? new Error('API 오류: response failed')) : null;
  if (failed) throw failed;
  if (!Array.isArray(json.output)) throw new Error('API 응답에 메시지가 비어 있습니다.');
  return responsesTurnResult(json.output, json.status, json.incomplete_details, json.usage);
}

/** 호출마다 function_call_output 하나. 그림은 결과 안에 함께 싣는다(input_image). */
function toolResultMessages(items: ToolResultItem[]): unknown[] {
  return items.map(({ call, result }) => {
    const images = resultImages(result);
    let text = resultText(result) || '(empty result)';
    if (result.isError) text = `Error: ${text}`;
    return {
      type: 'function_call_output',
      call_id: call.id,
      output: images.length
        ? [
            { type: 'input_text', text },
            ...images.map((img) => ({ type: 'input_image', image_url: `data:${img.mimeType};base64,${img.data}` })),
          ]
        : text,
    };
  });
}

function createStreamParser(onDelta: (text: string) => void): TurnStreamParser {
  const done = new Map<number, unknown>();
  let final: any = null;
  let error: Error | null = null;
  let textSent = false;
  let lastTextIndex: number | null = null;

  const handle = (e: SseEvent) => {
    if (error) return;
    const j = parseJson(e.data.trim());
    if (!isObject(j)) return;
    const type = typeof j.type === 'string' ? j.type : e.event;
    switch (type) {
      case 'response.output_text.delta': {
        if (typeof j.delta !== 'string' || !j.delta) return;
        const idx = typeof j.output_index === 'number' ? j.output_index : 0;
        // 글 항목이 바뀌면 줄을 나눈다(결과는 항목을 \n 으로 잇는다)
        if (textSent && lastTextIndex !== idx) onDelta('\n');
        lastTextIndex = idx;
        textSent = true;
        onDelta(j.delta);
        return;
      }
      case 'response.output_item.done':
        if (isObject(j.item)) done.set(typeof j.output_index === 'number' ? j.output_index : done.size, j.item);
        return;
      case 'response.completed':
      case 'response.incomplete':
        if (isObject(j.response)) final = j.response;
        return;
      case 'response.failed':
        error = responseError(j.response) ?? new Error('API 오류: response failed');
        return;
      case 'error': {
        const err = isObject(j.error) ? j.error : j;
        error = streamError({ type: typeof err.code === 'string' ? err.code : undefined, message: err.message });
        return;
      }
      default:
        // 그 밖의 진행 이벤트(created·in_progress·content_part·arguments 조각 등)는 끝 이벤트의 전체 응답으로 충분하다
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
      if (!final) throw new TransportError('network', CUT_MESSAGE);
      // 끝 이벤트의 output 이 비어 오면 항목마다 받은 것으로 채운다
      const output =
        Array.isArray(final.output) && final.output.length
          ? final.output
          : [...done.entries()].sort((a, b) => a[0] - b[0]).map(([, item]) => item);
      return responsesTurnResult(output, final.status, final.incomplete_details, final.usage);
    },
  };
}

export const openaiResponsesFormat: ChatFormat = {
  buildRequest,
  parseResponse,
  createStreamParser,
  userMessage: (text, images) =>
    images?.length
      ? {
          role: 'user',
          content: [
            { type: 'input_text', text },
            ...images.map((img) => ({ type: 'input_image', image_url: `data:${img.mimeType};base64,${img.data}` })),
          ],
        }
      : { role: 'user', content: text },
  toolResultMessages,
};
