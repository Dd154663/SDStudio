// 앱 안 대화 — 요청 형식들이 함께 쓰는 작은 함수(값 해석·오류 문구·SSE 줄 읽기).

import { parseAgentChatExtraBody, redactAgentChatMessage } from '../../../../shared/agentChat';
import type { AgentToolResult } from '../../agent/agentEndpoint';
import { ProviderHttpError, TurnTuning } from './types';

/** 끝 표시 없이 끊긴 스트림 — 재시도 대상 전송 실패로 본다. */
export const CUT_MESSAGE = '응답이 도중에 끊겼습니다.';

export function systemBlocks(system: string | string[]): string[] {
  return (Array.isArray(system) ? system : [system]).filter((s) => typeof s === 'string' && s.length > 0);
}

export function finite(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

export function num(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
}

/** 추가 본문(JSON 글)을 객체로 — 잘못된 글이면 빈 객체(정규화에서 이미 걸러지지만 한 번 더). */
export function extraBodyOf(tuning: TurnTuning): Record<string, unknown> {
  return parseAgentChatExtraBody(tuning.extraBody ?? '') ?? {};
}

/**
 * 오류 본문에서 사람이 읽을 문구를 뽑는다({ error: { message } }·{ error: '…' }·{ message } — 아니면 본문 그대로).
 * 배열로 감싸 온 본문([{ error }] — Google 의 스트리밍 주소)은 첫 항목을 본다.
 */
export function extractErrorText(bodyText: string): string {
  try {
    const parsed = JSON.parse(bodyText);
    const j = Array.isArray(parsed) ? parsed[0] : parsed;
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

/** 잔액·결제 한도로 보이는 오류 종류(code·type) — 기다렸다 다시 보내도 풀리지 않는다 */
const NO_RETRY_CODE = /insufficient_quota|billing|credit|spend_limit|budget/i;

function isNoRetryBody(bodyText: string): boolean {
  try {
    const e = (JSON.parse(bodyText) as any)?.error;
    if (!e || typeof e !== 'object') return false;
    return [e.code, e.type].some((v) => typeof v === 'string' && NO_RETRY_CODE.test(v));
  } catch {
    return false;
  }
}

/** 2xx 가 아닌 응답 → 오류. 문구는 키 모양을 가린다. */
export function httpError(status: number, bodyText: string, retryAfterMs?: number): ProviderHttpError {
  const detail = extractErrorText(bodyText || '') || `HTTP ${status}`;
  return new ProviderHttpError(
    status,
    redactAgentChatMessage(`API 오류(${status}): ${detail}`),
    retryAfterMs,
    isNoRetryBody(bodyText || '') || undefined,
  );
}

/** id 없이 온 호출에 붙이는 id — 턴마다 겹치지 않게 */
export function localCallId(prefix: string, i: number): string {
  return `${prefix}_local_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}_${i}`;
}

/** 인자 해석: 객체는 그대로, 글이면 JSON, 빈 값은 빈 객체. 그 밖은 해석 실패. */
export function parseArgs(raw: unknown): { args: Record<string, unknown>; argsError?: string } {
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

export function resultText(result: AgentToolResult): string {
  const texts = result.content.filter((c) => c.type === 'text').map((c) => (c as { text: string }).text);
  if (texts.length) return texts.join('\n');
  if (result.structuredContent) return JSON.stringify(result.structuredContent);
  return '';
}

export function resultImages(result: AgentToolResult): { data: string; mimeType: string }[] {
  return result.content
    .filter((c) => c.type === 'image')
    .map((c) => ({ data: (c as any).data as string, mimeType: (c as any).mimeType as string }));
}

export function parseJson(data: string): any {
  try {
    return JSON.parse(data);
  } catch {
    return undefined;
  }
}

/** 스트림의 오류 본문 → 오류. overloaded_error 는 재시도 대상(503 처럼), 그 밖은 일반 오류. */
export function streamError(err: any): Error {
  const type = typeof err?.type === 'string' ? err.type : '';
  const message = typeof err?.message === 'string' && err.message ? err.message : type || 'unknown error';
  const text = redactAgentChatMessage(`API 오류${type ? `(${type})` : ''}: ${message}`);
  if (type === 'overloaded_error') return new ProviderHttpError(503, text);
  return new Error(text);
}

export interface SseEvent {
  event: string;
  data: string;
}

/** SSE 줄 버퍼 — \r\n·\n·\r 모두 줄 끝, 빈 줄에서 이벤트 하나. `:` 로 시작하는 줄(주석)은 건너뛴다. */
export class SseReader {
  private buf = '';
  private eventName = '';
  private dataLines: string[] = [];

  constructor(private readonly onEvent: (e: SseEvent) => void) {}

  feed(text: string): void {
    this.buf += text;
    const buf = this.buf;
    let start = 0;
    let i = 0;
    while (i < buf.length) {
      const c = buf[i];
      if (c !== '\n' && c !== '\r') {
        i++;
        continue;
      }
      // 조각이 \r 로 끝나면 다음 조각의 \n 과 짝일 수 있다 — 기다린다
      if (c === '\r' && i === buf.length - 1) break;
      const line = buf.slice(start, i);
      i += c === '\r' && buf[i + 1] === '\n' ? 2 : 1;
      start = i;
      this.line(line);
    }
    this.buf = buf.slice(start);
  }

  /** 남은 줄과 빈 줄 없이 끝난 마지막 이벤트를 마저 낸다. */
  end(): void {
    const rest = this.buf.replace(/\r$/, '');
    this.buf = '';
    if (rest) this.line(rest);
    this.dispatch();
  }

  private line(line: string): void {
    if (line === '') {
      this.dispatch();
      return;
    }
    if (line.startsWith(':')) return;
    const colon = line.indexOf(':');
    const field = colon < 0 ? line : line.slice(0, colon);
    let value = colon < 0 ? '' : line.slice(colon + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    if (field === 'event') this.eventName = value;
    else if (field === 'data') this.dataLines.push(value);
  }

  private dispatch(): void {
    if (!this.dataLines.length) {
      this.eventName = '';
      return;
    }
    const e = { event: this.eventName, data: this.dataLines.join('\n') };
    this.eventName = '';
    this.dataLines = [];
    this.onEvent(e);
  }
}
