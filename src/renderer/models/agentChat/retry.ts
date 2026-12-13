// 제공자 호출 형식과 도구 반복의 뼈대는 hyo0076/nai-studio 의 src/server/llm-agent.ts 를 제작자 허락 아래 바탕으로 했다.
//
// 앱 안 대화 — 제공자 요청의 재시도 판정과 대기. 원본의 「TypeError 전부 재시도」는 가져오지 않았다:
// 전송 실패는 다리가 준 사유(network·timeout)로만 가린다.

import type { AgentChatRequestFailure } from '../../../shared/agentChat';
import { ProviderHttpError } from './formats/types';

export const DEFAULT_RETRY_DELAYS_MS: readonly number[] = [3000, 6000, 12000, 20000, 30000, 30000];
export const RETRY_AFTER_MAX_MS = 60_000;
export const RETRYABLE_HTTP_STATUS: ReadonlySet<number> = new Set([408, 425, 429, 500, 502, 503, 504, 520, 522, 524]);
const RETRYABLE_TRANSPORT: ReadonlySet<AgentChatRequestFailure> = new Set<AgentChatRequestFailure>(['network', 'timeout']);

/** 전송 다리가 ok: false 로 답한 실패. */
export class TransportError extends Error {
  constructor(
    readonly reason: AgentChatRequestFailure,
    message: string,
  ) {
    super(message);
    this.name = 'TransportError';
  }
}

/** 사용자가 멈춤(취소 신호) — 재시도·오류 보고 대상이 아니다. */
export class ChatAbortedError extends Error {
  constructor() {
    super('작업이 중단되었습니다.');
    this.name = 'ChatAbortedError';
  }
}

export function isRetryableError(error: unknown): boolean {
  // 잔액·결제 한도 같은 실패는 상태 코드가 429 여도 다시 보내지 않는다
  if (error instanceof ProviderHttpError) return !error.noRetry && RETRYABLE_HTTP_STATUS.has(error.status);
  if (error instanceof TransportError) return RETRYABLE_TRANSPORT.has(error.reason);
  return false;
}

/** n번째(0부터) 재시도 전 대기. 응답의 Retry-After 가 있으면 그것(상한 60초). 기본 표를 넘으면 null(그만). */
export function retryDelayMs(
  retryIndex: number,
  retryAfterMs: number | undefined,
  delays: readonly number[] = DEFAULT_RETRY_DELAYS_MS,
): number | null {
  if (retryIndex >= delays.length) return null;
  if (typeof retryAfterMs === 'number' && Number.isFinite(retryAfterMs) && retryAfterMs >= 0) {
    return Math.min(retryAfterMs, RETRY_AFTER_MAX_MS);
  }
  return delays[retryIndex];
}

export type SleepFn = (ms: number, signal: AbortSignal) => Promise<void>;

/** 취소 신호로 끊기는 대기. 끊기면 ChatAbortedError. */
export const sleepAbortable: SleepFn = (ms, signal) => {
  if (signal.aborted) return Promise.reject(new ChatAbortedError());
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(new ChatAbortedError());
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
};

export interface RetryInfo {
  /** 몇 번째 재시도인가(1부터) */
  attempt: number;
  delayMs: number;
  reason: string;
}

/**
 * attemptFn 을 부르고, 재시도 대상 오류면 기다렸다 다시 부른다. 취소되면 ChatAbortedError.
 * 재시도 대상이 아니거나 표를 다 쓰면 마지막 오류를 그대로 던진다.
 */
export async function withRetry<T>(
  attemptFn: (attempt: number) => Promise<T>,
  opts: {
    signal: AbortSignal;
    delays?: readonly number[];
    sleep?: SleepFn;
    onRetry?: (info: RetryInfo) => void;
  },
): Promise<T> {
  const sleep = opts.sleep ?? sleepAbortable;
  for (let attempt = 0; ; attempt += 1) {
    if (opts.signal.aborted) throw new ChatAbortedError();
    try {
      return await attemptFn(attempt);
    } catch (e) {
      if (e instanceof ChatAbortedError || opts.signal.aborted) throw new ChatAbortedError();
      if (!isRetryableError(e)) throw e;
      const retryAfter = e instanceof ProviderHttpError ? e.retryAfterMs : undefined;
      const delay = retryDelayMs(attempt, retryAfter, opts.delays);
      if (delay === null) throw e;
      const reason = e instanceof ProviderHttpError ? `HTTP ${e.status}` : (e as TransportError).reason;
      opts.onRetry?.({ attempt: attempt + 1, delayMs: delay, reason });
      await sleep(delay, opts.signal);
    }
  }
}
