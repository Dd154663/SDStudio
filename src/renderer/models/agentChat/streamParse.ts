// 앱 안 대화 — 스트리밍(SSE) 응답 해석. 전송 다리가 받은 글 조각을 그대로 넘기면(feed) 이벤트로 풀어
// 제공자별로 모으고, 끝나면(finish) 비스트리밍 parseTurnResponse 와 같은 모양의 결과를 돌려준다.
// 결과를 만드는 마지막 단계는 비스트리밍과 같은 함수(anthropicTurnResult·openaiTurnResult)를 쓴다.

import type { AgentChatProviderKind } from '../../../shared/agentChat';
import { redactAgentChatMessage } from '../../../shared/agentChat';
import { anthropicTurnResult, openaiTurnResult, ProviderHttpError, ProviderTurnResult } from './providers';
import { TransportError } from './retry';

export interface TurnStreamParser {
  /** 받은 글 조각(줄·JSON·글자 중간에서 잘려 와도 된다) */
  feed(text: string): void;
  /** 끝 — 결과. 오류 이벤트·끝 표시 없이 끊김이면 던진다. */
  finish(): ProviderTurnResult;
}

/** 끝 표시 없이 끊긴 스트림 — 재시도 대상 전송 실패로 본다. */
const CUT_MESSAGE = '응답이 도중에 끊겼습니다.';

interface SseEvent {
  event: string;
  data: string;
}

/** SSE 줄 버퍼 — \r\n·\n·\r 모두 줄 끝, 빈 줄에서 이벤트 하나. */
class SseReader {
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

function parseJson(data: string): any {
  try {
    return JSON.parse(data);
  } catch {
    return undefined;
  }
}

function mergeUsage(into: Record<string, unknown>, u: unknown): void {
  if (!u || typeof u !== 'object') return;
  for (const [k, v] of Object.entries(u as Record<string, unknown>)) {
    if (v === null || v === undefined) continue;
    into[k] = v;
  }
}

/** 스트림의 오류 본문 → 오류. overloaded_error 는 재시도 대상(503 처럼), 그 밖은 일반 오류. */
function streamError(err: any): Error {
  const type = typeof err?.type === 'string' ? err.type : '';
  const message = typeof err?.message === 'string' && err.message ? err.message : type || 'unknown error';
  const text = redactAgentChatMessage(`API 오류${type ? `(${type})` : ''}: ${message}`);
  if (type === 'overloaded_error') return new ProviderHttpError(503, text);
  return new Error(text);
}

interface AnthropicBlock {
  block: any;
  json: string;
  hasJson: boolean;
}

function anthropicParser(onDelta: (text: string) => void): TurnStreamParser {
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

interface OpenAiCall {
  id: string;
  type: string;
  name: string;
  args: string;
}

function openaiParser(onDelta: (text: string) => void): TurnStreamParser {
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

/**
 * 스트림 해석기. onDelta = 답 글 조각(화면에 흘려 보여 줄 용도 — thinking 은 넘기지 않는다).
 * onDelta 가 던져도 해석은 계속한다.
 */
export function createTurnStreamParser(
  provider: AgentChatProviderKind,
  onDelta?: (text: string) => void,
): TurnStreamParser {
  const safe = (t: string) => {
    try {
      onDelta?.(t);
    } catch {
      // 화면 쪽 오류가 해석을 멈추지 않게
    }
  };
  return provider === 'anthropic' ? anthropicParser(safe) : openaiParser(safe);
}
