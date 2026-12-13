// 앱 안 대화 — 요청 형식(제공자 어댑터)들이 함께 쓰는 타입. 형식마다 파일 하나(anthropic·openaiChat·openaiResponses),
// 턴 반복·대화 세션은 여기의 ChatFormat 만 보고 형식을 가리지 않는다.

import type { AgentChatProfileOptions } from '../../../../shared/agentChat';
import type { AgentToolResult } from '../../agent/agentEndpoint';

/** 사용자 글에 붙여 모델에게 보이는 그림 한 장(data = base64) */
export interface UserImage {
  data: string;
  mimeType: string;
}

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
 * 한 번(또는 합계)의 토큰 사용량. 모든 형식이 같은 뜻으로 담는다.
 * - inputTokens: 캐시에서 읽은 몫·캐시에 쓴 몫을 뺀 「새 입력」(OpenAI 계열의 입력 토큰은 캐시 몫을 포함하므로 빼서 담는다)
 * - cacheReadTokens: 캐시에서 읽은 입력
 * - cacheWriteTokens: 캐시에 쓴 입력 전체(5분 + 1시간)
 * - cacheWrite1hTokens: 그 가운데 1시간 보관 몫(없으면 전부 5분)
 * - totalTokens: 새 입력 + 캐시 읽기 + 캐시 쓰기 + 출력(전체 합)
 * - reportedCost: 제공자가 응답에 실어 준 실제 비용(달러, OpenRouter 의 usage.cost) — 있으면 예상 계산 대신 이것을 쓴다
 */
export interface TurnUsage {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  cacheWrite1hTokens?: number;
  reportedCost?: number;
}

export interface ProviderTurnResult {
  text: string;
  toolCalls: ProviderToolCall[];
  stop: TurnStop;
  /** 제공자가 준 원문(stop_reason·finish_reason·status) */
  finishReason?: string;
  usage: TurnUsage;
  /** 다음 요청의 대화 기록에 그대로 덧붙일 assistant 메시지(제공자 형식) */
  rawAssistantMessage: unknown;
  /**
   * 응답 하나가 기록 항목 여럿인 형식(OpenAI Responses 의 출력 항목들)이면 이것을 차례대로 덧붙인다
   * (있으면 rawAssistantMessage 대신 쓴다. 빈 배열 = 덧붙일 것 없음).
   */
  rawAssistantItems?: unknown[];
}

/**
 * 호출 상세 설정 — 프로필 옵션(AgentChatProfileOptions)을 그대로 넘겨도 되고 일부만 줘도 된다.
 * 빠진 칸·null = 싣지 않음. stream·price 는 본문을 만들 때 쓰지 않는다(stream 은 TurnRequestInput.stream).
 */
export type TurnTuning = Partial<AgentChatProfileOptions>;

export interface TurnRequestInput {
  model: string;
  /** 시스템 프롬프트. 배열이면 블록 여러 개(anthropic) — 다른 형식은 이어 붙인다 */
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
    /** true = 다시 보내도 풀리지 않는 실패(잔액·결제 한도) — 상태 코드가 재시도 대상이어도 재시도하지 않는다 */
    readonly noRetry?: boolean,
  ) {
    super(message);
    this.name = 'ProviderHttpError';
  }
}

export interface ToolResultItem {
  call: ProviderToolCall;
  result: AgentToolResult;
}

export interface TurnStreamParser {
  /** 받은 글 조각(줄·JSON·글자 중간에서 잘려 와도 된다) */
  feed(text: string): void;
  /** 끝 — 결과. 오류 이벤트·끝 표시 없이 끊김이면 던진다. */
  finish(): ProviderTurnResult;
}

/** 요청 형식 하나. 순수 함수뿐이다(네트워크 없음). 주소·인증 헤더는 전송 다리가 붙인다. */
export interface ChatFormat {
  /** 한 턴의 요청 본문(JSON 글)과 허용 헤더 */
  buildRequest(input: TurnRequestInput): { headers: Record<string, string>; body: string };
  /** 2xx 응답의 JSON(객체) → 결과. 메시지가 비면 Error. */
  parseResponse(json: any): ProviderTurnResult;
  /** 스트리밍 해석기. onDelta = 답 글 조각(추론 글은 넘기지 않는다) */
  createStreamParser(onDelta: (text: string) => void): TurnStreamParser;
  /** 사용자의 글 한 줄을 대화 기록 항목으로. images = 글에 붙인 그림(없으면 글만 든 종전 모양 그대로) */
  userMessage(text: string, images?: readonly UserImage[]): unknown;
  /** 도구 결과들을 다음 요청에 덧붙일 기록 항목(들)으로. 호출 순서 그대로. */
  toolResultMessages(items: ToolResultItem[]): unknown[];
}
