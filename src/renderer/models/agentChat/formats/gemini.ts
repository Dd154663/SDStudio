// 앱 안 대화 — Gemini 전용 형식(`POST …/models/{모델}:generateContent`, 스트리밍은 `:streamGenerateContent?alt=sse`).
// 요청 본문을 만들고 응답·스트림을 해석한다(순수 함수). 모델 이름은 본문이 아니라 주소에 들어간다(전송 다리가 붙인다).
//
// 대화 기록은 `contents` 의 배열이다: 사용자 글 { role: 'user', parts: [{ text }] }, 받은 답 { role: 'model', parts } 를 그대로,
// 도구 결과 { role: 'user', parts: [{ functionResponse }] }(한 응답의 결과를 content 하나에 모은다).
// 추론 서명(thoughtSignature)이 붙은 부분은 받은 그대로 되돌려 보내야 한다(빠지면 400) — 부분을 고치거나 버리지 않는다.
// 2026-12 문서 기준으로 쓴 것이다. 실제 키 실기로 확인한 범위는 플랜에 적는다.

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

/**
 * 추론 강도 → thinkingLevel. `xhigh`·`max` 에 맞는 값이 있는지는 확인되지 않아 HIGH 로 보낸다(화면에서도 내지 않는다).
 * thinkingBudget 은 쓰지 않는다(thinkingLevel 과 함께 보내면 거절된다).
 */
const GEMINI_LEVEL: Record<string, string> = { low: 'LOW', medium: 'MEDIUM', high: 'HIGH', xhigh: 'HIGH', max: 'HIGH' };

/** id 없이 온 호출에 우리가 붙이는 id 의 머리 — 결과를 돌려줄 때 이 id 는 싣지 않는다 */
const LOCAL_ID_PREFIX = 'gemini';
const LOCAL_ID_HEAD = `${LOCAL_ID_PREFIX}_local_`;

/** 길이 제한이 아닌데 답이 막힌 까닭들 */
const REFUSAL_REASONS: readonly string[] = ['SAFETY', 'RECITATION', 'PROHIBITED_CONTENT', 'BLOCKLIST', 'SPII', 'IMAGE_SAFETY'];
/** 모델이 도구 호출을 잘못 낸 까닭들 — 내용이 비어 온다 */
const BAD_CALL_REASONS: readonly string[] = ['MALFORMED_FUNCTION_CALL', 'UNEXPECTED_TOOL_CALL'];

function isObject(v: unknown): v is Record<string, any> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function buildRequest(input: TurnRequestInput): { headers: Record<string, string>; body: string } {
  const tuning = input.tuning ?? {};
  const level = tuning.effort && tuning.effort !== 'default' ? GEMINI_LEVEL[tuning.effort] : undefined;
  const sys = systemBlocks(input.system).join('\n\n');
  const extra = extraBodyOf(tuning);
  // 이 형식의 설정은 거의 다 generationConfig 안에 있다 — 추가 본문의 generationConfig 는 통째로 덮지 않고 칸 단위로 합친다
  const { generationConfig: extraConfig, ...extraRest } = extra;
  const config: Record<string, unknown> = {
    ...(finite(tuning.maxTokens) ? { maxOutputTokens: tuning.maxTokens } : {}),
    ...(finite(tuning.temperature) ? { temperature: tuning.temperature } : {}),
    ...(finite(tuning.topP) ? { topP: tuning.topP } : {}),
    ...(level ? { thinkingConfig: { thinkingLevel: level } } : {}),
    ...(isObject(extraConfig) ? extraConfig : {}),
  };
  const body: Record<string, unknown> = {
    ...(sys ? { systemInstruction: { parts: [{ text: sys }] } } : {}),
    contents: input.messages,
    ...(input.tools.length
      ? {
          tools: [
            {
              // parameters(OpenAPI 부분집합)가 아니라 parametersJsonSchema 로 보낸다 —
              // 우리 스키마에는 정수 enum·null 이 섞인 enum·배열 type 이 있어 parameters 에서는 거절된다
              functionDeclarations: input.tools.map((t) => ({
                name: t.name,
                description: t.description,
                parametersJsonSchema: t.parameters,
              })),
            },
          ],
        }
      : {}),
    ...(Object.keys(config).length ? { generationConfig: config } : {}),
    ...extraRest,
  };
  return { headers: {}, body: JSON.stringify(body) };
}

/**
 * usageMetadata → TurnUsage. promptTokenCount 는 캐시에서 읽은 몫을 포함하므로 빼서 「새 입력」으로 담고,
 * 추론 토큰(thoughtsTokenCount)은 출력으로 과금되므로 출력에 더한다.
 */
export function geminiUsage(u: any): TurnUsage {
  u = isObject(u) ? u : {};
  const prompt = num(u.promptTokenCount);
  const cacheRead = Math.min(prompt, num(u.cachedContentTokenCount));
  const outputTokens = num(u.candidatesTokenCount) + num(u.thoughtsTokenCount);
  return {
    inputTokens: prompt - cacheRead,
    outputTokens,
    totalTokens: num(u.totalTokenCount) || prompt + outputTokens,
    ...(cacheRead ? { cacheReadTokens: cacheRead } : {}),
  };
}

/** 답의 부분들·finishReason·막힌 까닭·usageMetadata → 결과. 비스트리밍·스트리밍이 함께 쓴다. */
export function geminiTurnResult(
  rawParts: unknown[],
  finishRaw: unknown,
  blockRaw: unknown,
  rawUsage: unknown,
): ProviderTurnResult {
  const parts = rawParts.filter(isObject);
  const finish = typeof finishRaw === 'string' && finishRaw ? finishRaw : undefined;
  const block = typeof blockRaw === 'string' && blockRaw ? blockRaw : undefined;

  let text = '';
  const toolCalls: ProviderToolCall[] = [];
  for (const part of parts) {
    // 추론 요약(thought: true)은 답 글이 아니다
    if (typeof part.text === 'string' && !part.thought) text += part.text;
    if (isObject(part.functionCall)) {
      const fc = part.functionCall;
      const id = typeof fc.id === 'string' && fc.id ? fc.id : localCallId(LOCAL_ID_PREFIX, toolCalls.length);
      toolCalls.push({ id, name: typeof fc.name === 'string' ? fc.name : '', ...parseArgs(fc.args) });
    }
  }

  if (finish && BAD_CALL_REASONS.includes(finish) && !toolCalls.length && !text) {
    throw new Error(`모델이 도구 호출을 잘못된 모양으로 냈습니다(${finish}). 다시 보내 주세요.`);
  }

  let stop: TurnStop;
  if (finish === 'MAX_TOKENS') stop = 'length';
  else if ((finish && REFUSAL_REASONS.includes(finish)) || (block && !parts.length)) stop = 'refusal';
  else if (finish === 'STOP' || finish === undefined) stop = 'end';
  else stop = 'other';
  if (toolCalls.length && (stop === 'end' || stop === 'other')) stop = 'tool';

  // 받은 부분을 그대로 기록에 붙인다(서명 보존). 부분이 없으면 붙이지 않는다(빈 content 는 다음 요청에서 거절된다).
  const content = { role: 'model', parts };
  return {
    text,
    toolCalls,
    stop,
    finishReason: finish ?? (block ? `blocked:${block}` : undefined),
    usage: geminiUsage(rawUsage),
    rawAssistantMessage: content,
    rawAssistantItems: parts.length ? [content] : [],
  };
}

/** 오류 객체({ code, message, status }) → 오류. 한도·과부하는 재시도 대상(429·503 처럼). */
function geminiError(e: Record<string, any>): Error {
  const status = typeof e.status === 'string' ? e.status : '';
  const code = typeof e.code === 'number' ? e.code : 0;
  const message = typeof e.message === 'string' && e.message ? e.message : status || 'unknown error';
  const text = redactAgentChatMessage(`API 오류${status || code ? `(${status || code})` : ''}: ${message}`);
  if (status === 'RESOURCE_EXHAUSTED' || code === 429) return new ProviderHttpError(429, text);
  if (status === 'UNAVAILABLE' || code === 503) return new ProviderHttpError(503, text);
  return new Error(text);
}

function parseResponse(json: any): ProviderTurnResult {
  if (isObject(json.error)) throw geminiError(json.error);
  const cand = Array.isArray(json.candidates) ? json.candidates.find(isObject) : undefined;
  const block = isObject(json.promptFeedback) ? json.promptFeedback.blockReason : undefined;
  if (!cand && !(typeof block === 'string' && block)) throw new Error('API 응답에 메시지가 비어 있습니다.');
  const parts = isObject(cand?.content) && Array.isArray(cand.content.parts) ? cand.content.parts : [];
  return geminiTurnResult(parts, cand?.finishReason, block, json.usageMetadata);
}

const IMAGE_EXT: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };

/**
 * 한 응답의 도구 결과를 content 하나에 모은다(호출 순서 그대로). response 는 객체여야 한다.
 * 그림은 functionResponse.parts 의 inlineData 로 싣고 response 에서 이름($ref)으로 가리킨다.
 * 호출에 id 가 왔으면 같은 id 를 돌려준다(우리가 붙인 id 는 싣지 않는다).
 */
function toolResultMessages(items: ToolResultItem[]): unknown[] {
  let imageNo = 0;
  const parts = items.map(({ call, result }) => {
    const text = resultText(result) || '(empty result)';
    const response: Record<string, unknown> = result.isError ? { error: text } : { result: text };
    const images = resultImages(result).map((img) => {
      imageNo += 1;
      const displayName = `image_${imageNo}.${IMAGE_EXT[img.mimeType] ?? 'bin'}`;
      response[`image_${imageNo}`] = { $ref: displayName };
      return { inlineData: { mimeType: img.mimeType, data: img.data, displayName } };
    });
    return {
      functionResponse: {
        ...(call.id && !call.id.startsWith(LOCAL_ID_HEAD) ? { id: call.id } : {}),
        name: call.name,
        response,
        ...(images.length ? { parts: images } : {}),
      },
    };
  });
  return [{ role: 'user', parts }];
}

/** 글만 든 부분인가(서명·호출·그 밖의 칸이 없다) — 이런 부분끼리만 이어 붙인다 */
function isPlainText(part: Record<string, any>): boolean {
  return typeof part.text === 'string' && Object.keys(part).every((k) => k === 'text' || k === 'thought');
}

function createStreamParser(onDelta: (text: string) => void): TurnStreamParser {
  const parts: Record<string, any>[] = [];
  let finish: string | undefined;
  let block: string | undefined;
  // 조각마다 오는 사용량은 누적값이다 — 더하지 않고 마지막 값으로 덮는다
  let usage: unknown;
  let error: Error | null = null;

  const handle = (e: SseEvent) => {
    if (error) return;
    const j = parseJson(e.data.trim());
    if (!isObject(j)) return;
    if (isObject(j.error)) {
      error = geminiError(j.error);
      return;
    }
    if (isObject(j.usageMetadata)) usage = j.usageMetadata;
    if (isObject(j.promptFeedback) && typeof j.promptFeedback.blockReason === 'string') block = j.promptFeedback.blockReason;
    const cand = Array.isArray(j.candidates) ? j.candidates.find(isObject) : undefined;
    if (!cand) return;
    if (typeof cand.finishReason === 'string' && cand.finishReason) finish = cand.finishReason;
    const incoming = isObject(cand.content) && Array.isArray(cand.content.parts) ? cand.content.parts : [];
    for (const part of incoming) {
      if (!isObject(part)) continue;
      const last = parts[parts.length - 1];
      // 글 조각끼리는 잇는다. 서명이 붙은 부분(글이 빈 부분 포함)·도구 호출은 받은 그대로 따로 둔다.
      if (last && isPlainText(part) && isPlainText(last) && !!last.thought === !!part.thought) last.text += part.text;
      else parts.push({ ...part });
      if (typeof part.text === 'string' && part.text && !part.thought) onDelta(part.text);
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
      // 끝 표시(finishReason·막힌 까닭) 없이 끝났으면 도중에 끊긴 것이다
      if (finish === undefined && block === undefined) throw new TransportError('network', CUT_MESSAGE);
      return geminiTurnResult(parts, finish, block, usage);
    },
  };
}

export const geminiFormat: ChatFormat = {
  buildRequest,
  parseResponse,
  createStreamParser,
  userMessage: (text, images) => ({
    role: 'user',
    parts: [...(images ?? []).map((img) => ({ inlineData: { mimeType: img.mimeType, data: img.data } })), { text }],
  }),
  toolResultMessages,
};
