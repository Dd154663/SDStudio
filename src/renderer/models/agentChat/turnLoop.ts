// 제공자 호출 형식과 도구 반복의 뼈대는 hyo0076/nai-studio 의 src/server/llm-agent.ts 를 제작자 허락 아래 바탕으로 했다.
//
// 앱 안 대화 — 한 번의 사용자 요청을 끝까지 돌리는 반복(모델 호출 → 도구 실행 → 결과 → 다시 모델).
// 원본과 다른 점: 반복 상한을 실제로 적용, length·refusal 이면 도구를 실행하지 않음, 빈 응답 재촉 없음,
// 실행하지 않은 도구 호출에는 「실행하지 않음」 결과를 채워 대화 기록을 늘 제공자가 받는 모양으로 둔다.

import type { AgentChatProviderKind, AgentChatRequest, AgentChatResponse } from '../../../shared/agentChat';
import { redactAgentChatMessage } from '../../../shared/agentChat';
import type { AgentToolResult } from '../agent/agentEndpoint';
import {
  buildTurnRequest,
  parseTurnResponse,
  ProviderToolCall,
  ProviderTurnResult,
  ToolDef,
  ToolResultItem,
  toolResultMessages,
  TurnTuning,
  TurnUsage,
} from './providers';
import { ChatAbortedError, RetryInfo, SleepFn, TransportError, withRetry } from './retry';
import { createTurnStreamParser } from './streamParse';
import { agentChatTextMark } from './systemPrompt';

export const DEFAULT_MAX_MODEL_CALLS = 20;

export type ChatTurnEvent =
  | { type: 'model_call'; index: number }
  /** 응답이 끝나면 전체 글 — 스트리밍이면 화면은 assistant_delta 로 그리던 줄을 이 글로 확정한다 */
  | { type: 'assistant_text'; text: string }
  /** 스트리밍 글 조각(thinking 은 오지 않는다) */
  | { type: 'assistant_delta'; text: string }
  /** 그 호출에서 흘려 보낸 조각을 버린다(재시도 직전·오류·취소·글이 빈 응답). 조각을 하나도 안 보냈으면 오지 않는다. */
  | { type: 'assistant_reset' }
  | { type: 'tool_call'; id: string; name: string; args: Record<string, unknown> }
  /** result = 도구가 돌려준 것(화면이 요약·그림을 보이는 데 쓴다) */
  | { type: 'tool_result'; id: string; name: string; isError: boolean; result?: AgentToolResult }
  | { type: 'retry'; attempt: number; delayMs: number; reason: string }
  | { type: 'usage'; usage: TurnUsage; total: TurnUsage };

export type ChatTurnStatus = 'done' | 'limit' | 'aborted' | 'stopped' | 'error';

export interface ChatTurnResult {
  status: ChatTurnStatus;
  /** 마지막으로 받은 비지 않은 답 글 */
  text: string;
  usage: TurnUsage;
  modelCalls: number;
  finishReason?: string;
  error?: string;
}

export interface RunChatTurnOptions {
  provider: AgentChatProviderKind;
  profileId: string;
  model: string;
  system: string | string[];
  /** 제공자 형식 대화 기록 — 제자리에서 덧붙인다 */
  messages: unknown[];
  tools: ToolDef[];
  tuning?: TurnTuning;
  /** onChunk = 스트리밍 조각(받은 글 그대로). req.stream 이 true 이고 응답이 조각으로 올 때만 불린다. */
  transport: (req: AgentChatRequest, onChunk?: (text: string) => void) => Promise<AgentChatResponse>;
  /** true = 응답을 조각으로 받는다(서버가 통째로 주면 그대로 해석한다) */
  stream?: boolean;
  cancelTransport?: (requestId: string) => void | Promise<void>;
  runTool: (name: string, args: Record<string, unknown>, signal: AbortSignal) => Promise<AgentToolResult>;
  signal: AbortSignal;
  maxModelCalls?: number;
  automationCheck?: () => Promise<string>;
  timeoutMs?: number;
  onEvent?: (event: ChatTurnEvent) => void;
  /** 테스트용 주입 */
  retryDelays?: readonly number[];
  sleep?: SleepFn;
  newRequestId?: () => string;
}

function defaultRequestId(): string {
  return `chat-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function notRun(reason: string): AgentToolResult {
  return { content: [{ type: 'text', text: `Not executed: ${reason}` }], isError: true };
}

function addUsage(total: TurnUsage, u: TurnUsage): void {
  total.inputTokens += u.inputTokens;
  total.outputTokens += u.outputTokens;
  total.totalTokens += u.totalTokens;
  if (u.cacheReadTokens) total.cacheReadTokens = (total.cacheReadTokens ?? 0) + u.cacheReadTokens;
  if (u.cacheWriteTokens) total.cacheWriteTokens = (total.cacheWriteTokens ?? 0) + u.cacheWriteTokens;
  if (u.cacheWrite1hTokens) total.cacheWrite1hTokens = (total.cacheWrite1hTokens ?? 0) + u.cacheWrite1hTokens;
  if (u.reportedCost !== undefined) total.reportedCost = (total.reportedCost ?? 0) + u.reportedCost;
}

/**
 * 전송 하나 — 취소되면 진행 중 요청을 끊고 곧바로 ChatAbortedError.
 * 스트리밍이면 조각마다 assistant_delta, 이 응답이 버려지면(실패·취소) assistant_reset.
 */
async function sendOnce(
  opts: RunChatTurnOptions,
  body: string,
  headers: Record<string, string>,
  emit: (e: ChatTurnEvent) => void,
): Promise<ProviderTurnResult> {
  const { signal } = opts;
  if (signal.aborted) throw new ChatAbortedError();
  const requestId = (opts.newRequestId ?? defaultRequestId)();
  const stream = !!opts.stream;
  const req: AgentChatRequest = {
    requestId,
    profileId: opts.profileId,
    headers,
    body,
    ...(opts.timeoutMs !== undefined ? { timeoutMs: opts.timeoutMs } : {}),
    ...(stream ? { stream: true } : {}),
  };
  // 이 호출이 끝난 뒤(재시도·취소 뒤) 늦게 온 조각은 버린다
  let open = true;
  let deltaSent = false;
  const parser = stream
    ? createTurnStreamParser(opts.provider, (text) => {
        if (!open || signal.aborted) return;
        deltaSent = true;
        emit({ type: 'assistant_delta', text });
      })
    : null;
  const onChunk = parser
    ? (text: string) => {
        if (open && !signal.aborted) parser.feed(text);
      }
    : undefined;
  let onAbort: (() => void) | undefined;
  const aborted = new Promise<never>((_, reject) => {
    onAbort = () => {
      void Promise.resolve(opts.cancelTransport?.(requestId)).catch(() => {});
      reject(new ChatAbortedError());
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
  aborted.catch(() => {});
  try {
    const res = await Promise.race([onChunk ? opts.transport(req, onChunk) : opts.transport(req), aborted]);
    if (signal.aborted) throw new ChatAbortedError();
    if (!res.ok) {
      if (res.reason === 'aborted') throw new ChatAbortedError();
      throw new TransportError(res.reason, res.message);
    }
    // 조각으로 받았으면 해석기, 서버가 통째로 줬으면(스트리밍 안 함·2xx 아님) 기존 해석
    const result =
      parser && res.streamed
        ? parser.finish()
        : parseTurnResponse(opts.provider, res.status, res.body, res.retryAfterMs);
    open = false;
    // 글이 빈 응답 — 흘려 보낸 공백 조각을 확정할 글이 없으므로 버린다
    if (deltaSent && !result.text.trim()) emit({ type: 'assistant_reset' });
    return result;
  } catch (e) {
    open = false;
    if (deltaSent) emit({ type: 'assistant_reset' });
    throw e;
  } finally {
    open = false;
    if (onAbort) signal.removeEventListener('abort', onAbort);
  }
}

export async function runChatTurn(opts: RunChatTurnOptions): Promise<ChatTurnResult> {
  const { provider, messages, signal } = opts;
  const maxCalls = Math.max(1, opts.maxModelCalls ?? DEFAULT_MAX_MODEL_CALLS);
  const seen = new Set<string>();
  let progress = false;
  let failures = 0;
  let pause = '';
  const usage: TurnUsage = { inputTokens: 0, outputTokens: 0, totalTokens: 0 };
  let modelCalls = 0;
  let text = '';
  let finishReason: string | undefined;
  const emit = (e: ChatTurnEvent) => {
    try {
      opts.onEvent?.(e);
    } catch {
      // 화면 쪽 오류가 반복을 멈추지 않게
    }
  };
  const finish = (status: ChatTurnStatus, error?: string): ChatTurnResult => ({
    status,
    text,
    usage,
    modelCalls,
    ...(finishReason !== undefined ? { finishReason } : {}),
    ...(error !== undefined ? { error: redactAgentChatMessage(error) } : {}),
  });

  // 도구 호출이 든 assistant 메시지를 붙인 뒤 실행하지 못한 호출 — 끝내기 전에 「실행하지 않음」 결과로 채운다
  let pending: { calls: ProviderToolCall[]; done: ToolResultItem[] } | null = null;
  const flushPending = (reason: string) => {
    if (!pending) return;
    const done = new Map(pending.done.map((d) => [d.call, d.result] as const));
    // 호출 순서대로, 실행한 것은 그 결과·못 한 것은 「실행하지 않음」
    const items: ToolResultItem[] = pending.calls.map((call) => ({ call, result: done.get(call) ?? notRun(reason) }));
    messages.push(...toolResultMessages(provider, items));
    pending = null;
  };

  try {
    for (;;) {
      if (signal.aborted) return finish('aborted');
      if (opts.automationCheck) {
        pause ||= await opts.automationCheck();
        if (signal.aborted) return finish('aborted');
        if (pause) return finish('stopped', pause);
        if (modelCalls && modelCalls % maxCalls === 0) {
          if (!progress) return finish('stopped', '같은 작업을 반복해 자동 진행을 멈췄습니다.');
          if (modelCalls >= maxCalls * 10) return finish('limit');
          progress = false;
        }
      } else if (modelCalls >= maxCalls) return finish('limit');
      modelCalls += 1;
      emit({ type: 'model_call', index: modelCalls });
      const { headers, body } = buildTurnRequest(provider, {
        model: opts.model,
        system: opts.system,
        messages,
        tools: opts.tools,
        tuning: opts.tuning,
        stream: !!opts.stream,
      });
      const res = await withRetry(() => sendOnce(opts, body, headers, emit), {
        signal,
        delays: opts.retryDelays,
        sleep: opts.sleep,
        onRetry: (info: RetryInfo) => emit({ type: 'retry', ...info }),
      });
      finishReason = res.finishReason;
      addUsage(usage, res.usage);
      emit({ type: 'usage', usage: res.usage, total: { ...usage } });
      // anthropic 은 내용이 빈 assistant 메시지를 다음 요청에서 거절한다 — 빈 응답은 기록에 붙이지 않는다
      const emptyAnthropic =
        provider === 'anthropic' && Array.isArray((res.rawAssistantMessage as any)?.content) &&
        (res.rawAssistantMessage as any).content.length === 0;
      // 응답 하나가 기록 항목 여럿인 형식(Responses)은 항목들을 차례대로 붙인다
      if (res.rawAssistantItems) messages.push(...res.rawAssistantItems);
      else if (!emptyAnthropic) messages.push(res.rawAssistantMessage);
      if (res.toolCalls.length) pending = { calls: res.toolCalls, done: [] };
      if (res.text.trim()) {
        text = res.text.trim();
        emit({ type: 'assistant_text', text: res.text });
      }

      if (res.stop === 'length' || res.stop === 'refusal') {
        flushPending(res.stop === 'length' ? 'the response was cut off (output limit).' : 'the response was a refusal.');
        return finish('stopped');
      }
      if (!res.toolCalls.length) return finish('done');

      // 한 응답의 도구는 차례대로
      for (const call of res.toolCalls) {
        if (signal.aborted) {
          flushPending('the user stopped the run.');
          return finish('aborted');
        }
        emit({ type: 'tool_call', id: call.id, name: call.name, args: call.args });
        let result: AgentToolResult;
        if (!call.name) {
          result = { content: [{ type: 'text', text: 'Tool call has no name.' }], isError: true };
        } else if (call.argsError) {
          result = { content: [{ type: 'text', text: call.argsError }], isError: true };
        } else {
          try {
            result = await opts.runTool(call.name, call.args, signal);
          } catch (e: any) {
            result = {
              content: [{ type: 'text', text: `Tool failed: ${redactAgentChatMessage(e?.message || String(e))}` }],
              isError: true,
            };
          }
        }
        pending!.done.push({ call, result });
        emit({ type: 'tool_result', id: call.id, name: call.name, isError: !!result.isError, result });
        if (opts.automationCheck) {
          failures = result.isError ? failures + 1 : 0;
          if (failures >= 3) {
            pause = '도구 실행이 세 번 연속 실패해 자동 진행을 멈췄습니다. 마지막 도구 결과를 확인하세요.';
            break;
          }
          if (!result.isError) {
            const key = agentChatTextMark(call.name + JSON.stringify(call.args));
            if (!seen.has(key) || call.name === 'automation_next') progress = true;
            seen.add(key);
          }
        }
      }
      flushPending('not executed.');
    }
  } catch (e: any) {
    if (e instanceof ChatAbortedError || signal.aborted) {
      flushPending('the user stopped the run.');
      return finish('aborted');
    }
    flushPending('an error stopped the run.');
    return finish('error', e?.message || String(e));
  }
}
