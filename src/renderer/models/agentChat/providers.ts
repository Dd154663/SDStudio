// 제공자 호출 형식과 도구 반복의 뼈대는 hyo0076/nai-studio 의 src/server/llm-agent.ts 를 제작자 허락 아래 바탕으로 했다.
//
// 앱 안 대화 — 제공자 어댑터의 창구(순수 함수, 네트워크 없음). 형식별 코드는 formats/ 에 있고,
// 여기서는 형식 이름(AgentChatProviderKind)으로 갈라 부른다. 주소·인증 헤더는 전송 다리(main·네이티브)가 붙인다.

import type { AgentChatProviderKind } from '../../../shared/agentChat';
import { anthropicFormat } from './formats/anthropic';
import { httpError } from './formats/common';
import { geminiFormat } from './formats/gemini';
import { openaiChatFormat, openrouterFormat } from './formats/openaiChat';
import { openaiResponsesFormat } from './formats/openaiResponses';
import type { ChatFormat, ProviderTurnResult, ToolDef, ToolResultItem, TurnRequestInput, UserImage } from './formats/types';

export type {
  ChatFormat,
  ProviderToolCall,
  ProviderTurnResult,
  ToolDef,
  ToolResultItem,
  TurnRequestInput,
  TurnStop,
  TurnStreamParser,
  TurnTuning,
  TurnUsage,
  UserImage,
} from './formats/types';
export { ProviderHttpError } from './formats/types';
export { extractErrorText } from './formats/common';
export {
  ANTHROPIC_VERSION,
  anthropicTurnResult,
  anthropicUsage,
  stripThinkingBlocks,
  withHistoryCacheMark,
} from './formats/anthropic';
export { openaiTurnResult, openaiUsage } from './formats/openaiChat';
export { responsesTurnResult, responsesUsage } from './formats/openaiResponses';
export { geminiTurnResult, geminiUsage } from './formats/gemini';

const FORMATS: Record<AgentChatProviderKind, ChatFormat> = {
  anthropic: anthropicFormat,
  'openai-compatible': openaiChatFormat,
  'openai-responses': openaiResponsesFormat,
  gemini: geminiFormat,
  openrouter: openrouterFormat,
  // Vertex AI 의 본문·응답은 Gemini 전용 형식과 같다(인증·주소만 다리가 따로 한다)
  vertex: geminiFormat,
};

/** 형식 이름 → 형식. 모르는 이름이면 가장 보수적인 Chat Completions. */
export function chatFormat(provider: AgentChatProviderKind): ChatFormat {
  return FORMATS[provider] ?? openaiChatFormat;
}

/** 한 턴의 요청 본문(JSON 글)과 허용 헤더. */
export function buildTurnRequest(
  provider: AgentChatProviderKind,
  input: TurnRequestInput,
): { headers: Record<string, string>; body: string } {
  return chatFormat(provider).buildRequest(input);
}

/** 응답 본문 해석. 2xx 가 아니면 ProviderHttpError, JSON 이 아니거나 메시지가 비면 Error. */
export function parseTurnResponse(
  provider: AgentChatProviderKind,
  status: number,
  bodyText: string,
  retryAfterMs?: number,
): ProviderTurnResult {
  if (status < 200 || status >= 300) throw httpError(status, bodyText, retryAfterMs);
  let json: any;
  try {
    json = JSON.parse(bodyText);
  } catch {
    throw new Error('제공자 응답을 해석하지 못했습니다(JSON 아님).');
  }
  if (!json || typeof json !== 'object') throw new Error('제공자 응답을 해석하지 못했습니다(JSON 아님).');
  return chatFormat(provider).parseResponse(json);
}

/** 사용자의 글 한 줄을 제공자 형식의 대화 기록 항목으로. images = 글에 붙인 그림(모델에게 보일 것). */
export function userTextMessage(provider: AgentChatProviderKind, text: string, images?: readonly UserImage[]): unknown {
  return chatFormat(provider).userMessage(text, images);
}

/** 도구 결과들을 다음 요청에 덧붙일 기록 항목(들)으로. 호출 순서 그대로. */
export function toolResultMessages(provider: AgentChatProviderKind, items: ToolResultItem[]): unknown[] {
  if (!items.length) return [];
  return chatFormat(provider).toolResultMessages(items);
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
