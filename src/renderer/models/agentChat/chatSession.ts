// 앱 안 대화 — 대화 한 개의 상태(임시 대화 창이 보는 저장소). 메모리에만 둔다(앱을 끄면 사라짐 — 저장은 뒤 묶음).
// 대화 기록(messages)은 제공자 형식이라 제공자 종류에 묶인다 — 종류가 다른 프로필로 바꾸면 새 대화로 시작한다.
// Claude 는 모델에도 묶인다(추론 블록이 그 모델·그 대화에만 유효하고 캐시도 모델별) — 모델을 바꿔도 새 대화.
// 한 번에 한 턴만 돈다. 「계속」·「다시 시도」는 새 글을 붙이지 않고 같은 기록으로 반복을 다시 돈다.
// 호출 상세 설정(추론 강도·캐시 보관 시간·스트리밍 등)은 프로필의 options 를 턴마다 그대로 넘긴다.
// 비용은 「예상」이다 — 제공자가 돌려준 사용량 × 가격표(직접 입력 > 내장 표). 가격을 모르면 계산하지 않는다.

import { makeAutoObservable, runInAction } from 'mobx';
import type { AgentChatProfile, AgentChatProviderKind, AgentChatRequest, AgentChatResponse } from '../../../shared/agentChat';
import type { AgentToolResult } from '../agent/agentEndpoint';
import { AgentChatCost, estimateAgentChatCost, resolveAgentChatPrice } from './cost';
import type { ToolDef, TurnUsage } from './providers';
import { userTextMessage } from './providers';
import { ChatTurnEvent, ChatTurnResult, DEFAULT_MAX_MODEL_CALLS, runChatTurn } from './turnLoop';

export type ChatEntry =
  | { key: number; kind: 'user'; text: string }
  /** streaming = 아직 받는 중인 답(조각으로 그리는 줄 — 응답이 끝나면 전체 글로 확정, 버려지면 지운다) */
  | { key: number; kind: 'assistant'; text: string; streaming?: boolean }
  | { key: number; kind: 'tool'; callId: string; name: string; state: 'running' | 'ok' | 'error' }
  | { key: number; kind: 'notice'; tone: 'info' | 'error'; text: string };

/** 다시 돌릴 수 있는 멈춤 — 화면이 「계속」 또는 「다시 시도」 단추를 보인다. */
export type ChatResume = 'continue' | 'retry' | null;

export const AGENT_CHAT_TEXT = {
  noProfile: 'API 프로필이 없습니다. 환경설정 「에이전트」 탭의 「API」에서 먼저 등록해 주세요.',
  providerChanged: '제공자 종류가 바뀌어 새 대화로 시작합니다.',
  modelChanged: '모델이 바뀌어 새 대화로 시작합니다.',
  aborted: '중지했습니다.',
  limit: (n: number) => `모델 호출 한도(${n}회)에 도달해 멈췄습니다. 이어서 하려면 「계속」을 눌러 주세요.`,
  stoppedLength: '응답이 길이 제한에 걸려 끊겼습니다. 요청한 도구는 실행하지 않았습니다.',
  stoppedRefusal: '모델이 응답을 거절했습니다. 요청한 도구는 실행하지 않았습니다.',
  error: (message: string) => `오류: ${message}`,
  emptyAnswer: '(빈 응답)',
  retrying: (attempt: number, seconds: number, reason: string) => `${seconds}초 뒤 다시 시도(${attempt}번째, ${reason})`,
  calling: (index: number) => `모델 호출 중(${index})`,
  runningTool: (name: string) => `도구 실행 중: ${name}`,
} as const;

export interface AgentChatSessionDeps {
  /** 지금 쓰는 프로필(없으면 null) */
  activeProfile: () => Promise<AgentChatProfile | null>;
  /** onChunk = 스트리밍 조각(받은 글 그대로) */
  transport: (req: AgentChatRequest, onChunk?: (text: string) => void) => Promise<AgentChatResponse>;
  cancelTransport: (requestId: string) => void | Promise<void>;
  runTool: (name: string, args: Record<string, unknown>, signal: AbortSignal) => Promise<AgentToolResult>;
  tools: () => ToolDef[];
  system: () => string;
  /** 테스트용 */
  runTurn?: typeof runChatTurn;
}

function emptyUsage(): TurnUsage {
  return { inputTokens: 0, outputTokens: 0, totalTokens: 0 };
}

function emptyCost(): AgentChatCost {
  return { total: 0, input: 0, cacheRead: 0, cacheWrite: 0, output: 0 };
}

function addUsage(total: TurnUsage, u: TurnUsage): void {
  total.inputTokens += u.inputTokens;
  total.outputTokens += u.outputTokens;
  total.totalTokens += u.totalTokens;
  if (u.cacheReadTokens) total.cacheReadTokens = (total.cacheReadTokens ?? 0) + u.cacheReadTokens;
  if (u.cacheWriteTokens) total.cacheWriteTokens = (total.cacheWriteTokens ?? 0) + u.cacheWriteTokens;
  if (u.cacheWrite1hTokens) total.cacheWrite1hTokens = (total.cacheWrite1hTokens ?? 0) + u.cacheWrite1hTokens;
}

export class AgentChatSession {
  entries: ChatEntry[] = [];
  running = false;
  /** 진행 한 줄(모델 호출 중·도구 실행 중·다시 시도 대기) */
  progress = '';
  resume: ChatResume = null;
  /** 이 대화의 누적 사용량. inputTokens 는 캐시 몫을 뺀 새 입력이다. */
  usage: TurnUsage = emptyUsage();
  /** 이 대화의 예상 비용(달러) — 가격을 아는 호출만 더한다 */
  cost: AgentChatCost = emptyCost();
  /** 가격을 몰라 비용에 넣지 못한 호출이 있다 */
  costUnknown = false;
  /** 이 대화가 묶인 제공자 종류(첫 글을 보낼 때 정해짐) */
  provider: AgentChatProviderKind | null = null;
  /** 이 대화가 묶인 모델(Claude 만 — 바뀌면 새 대화) */
  model: string | null = null;
  /** 마지막으로 쓴 프로필 이름·모델(머리에 표시) */
  profileLabel = '';

  private messages: unknown[] = [];
  private abort: AbortController | null = null;
  private nextKey = 1;
  /** 「새 대화」마다 올라간다 — 지워진 대화의 턴이 뒤늦게 끝나도 새 대화에 줄을 남기지 않게 */
  private epoch = 0;

  constructor(private readonly deps: AgentChatSessionDeps) {
    makeAutoObservable<this, 'messages' | 'abort' | 'nextKey' | 'deps' | 'epoch'>(this, {
      epoch: false,
      messages: false,
      abort: false,
      nextKey: false,
      deps: false,
    });
  }

  get hasConversation(): boolean {
    return this.entries.length > 0;
  }

  get hasUsage(): boolean {
    return this.usage.totalTokens > 0;
  }

  /** 새 대화(도는 중이면 먼저 멈춘다). */
  reset(): void {
    this.stop();
    this.epoch += 1;
    this.running = false;
    this.entries = [];
    this.messages = [];
    this.clearTotals();
    this.resume = null;
    this.progress = '';
    this.provider = null;
    this.model = null;
  }

  private clearTotals(): void {
    this.usage = emptyUsage();
    this.cost = emptyCost();
    this.costUnknown = false;
  }

  stop(): void {
    this.abort?.abort();
  }

  /** 글을 보내고 한 턴을 돈다. 도는 중이거나 빈 글이면 아무것도 안 한다. */
  async send(text: string): Promise<void> {
    const trimmed = text.trim();
    if (!trimmed || this.running) return;
    await this.run(trimmed);
  }

  /** 「계속」·「다시 시도」 — 새 글 없이 같은 기록으로 다시 돈다. */
  async resumeTurn(): Promise<void> {
    if (this.running || !this.resume) return;
    await this.run(null);
  }

  private push(entry: Record<string, unknown> & { kind: ChatEntry['kind'] }): void {
    this.entries.push({ key: this.nextKey++, ...entry } as ChatEntry);
  }

  private async run(userText: string | null): Promise<void> {
    runInAction(() => {
      this.running = true;
      this.resume = null;
      this.progress = '';
    });
    const abort = new AbortController();
    this.abort = abort;
    const epoch = this.epoch;
    const live = () => this.epoch === epoch;
    try {
      let profile: AgentChatProfile | null = null;
      try {
        profile = await this.deps.activeProfile();
      } catch {
        profile = null;
      }
      if (!live()) return;
      if (!profile) {
        runInAction(() => this.push({ kind: 'notice', tone: 'error', text: AGENT_CHAT_TEXT.noProfile }));
        return;
      }
      const p = profile;
      const price = resolveAgentChatPrice(p.model, p.options?.price);
      let usageSeen = false;
      const addCall = (u: TurnUsage) => {
        addUsage(this.usage, u);
        if (!price) {
          if (u.totalTokens > 0) this.costUnknown = true;
          return;
        }
        const c = estimateAgentChatCost(u, price);
        this.cost.total += c.total;
        this.cost.input += c.input;
        this.cost.cacheRead += c.cacheRead;
        this.cost.cacheWrite += c.cacheWrite;
        this.cost.output += c.output;
      };
      runInAction(() => {
        const providerChanged = !!this.provider && this.provider !== p.provider;
        const modelChanged = !providerChanged && p.provider === 'anthropic' && !!this.model && this.model !== p.model;
        if ((providerChanged || modelChanged) && this.messages.length) {
          this.entries = [];
          this.messages = [];
          this.clearTotals();
          this.push({
            kind: 'notice',
            tone: 'info',
            text: providerChanged ? AGENT_CHAT_TEXT.providerChanged : AGENT_CHAT_TEXT.modelChanged,
          });
        }
        this.provider = p.provider;
        this.model = p.model;
        this.profileLabel = `${p.name} · ${p.model}`;
        if (userText !== null) {
          this.push({ kind: 'user', text: userText });
          this.messages.push(userTextMessage(p.provider, userText));
        }
      });
      const result = await (this.deps.runTurn ?? runChatTurn)({
        provider: p.provider,
        profileId: p.id,
        model: p.model,
        system: this.deps.system(),
        messages: this.messages,
        tools: this.deps.tools(),
        tuning: p.options,
        stream: !!p.options?.stream,
        transport: this.deps.transport,
        cancelTransport: this.deps.cancelTransport,
        runTool: this.deps.runTool,
        signal: abort.signal,
        onEvent: (e) => {
          if (!live()) return;
          if (e.type === 'usage') {
            usageSeen = true;
            runInAction(() => addCall(e.usage));
            return;
          }
          this.onEvent(e);
        },
      });
      if (live()) {
        runInAction(() => {
          // 호출마다 온 사용량을 이미 더했다 — 못 받았을 때만 턴 합계로 더한다
          if (!usageSeen) addCall(result.usage);
          this.finish(result);
        });
      }
    } catch (e: any) {
      if (!live()) return;
      runInAction(() => {
        this.push({ kind: 'notice', tone: 'error', text: AGENT_CHAT_TEXT.error(e?.message || String(e)) });
        this.resume = 'retry';
      });
    } finally {
      if (live()) runInAction(() => {
        this.running = false;
        this.progress = '';
        // 끝나지 못한 도구 줄·받다 만 답 줄이 남지 않게
        for (const entry of this.entries) {
          if (entry.kind === 'tool' && entry.state === 'running') entry.state = 'error';
        }
        this.dropStreaming();
      });
      if (this.abort === abort) this.abort = null;
    }
  }

  private streamingEntry(): Extract<ChatEntry, { kind: 'assistant' }> | undefined {
    const last = this.entries[this.entries.length - 1];
    return last && last.kind === 'assistant' && last.streaming ? last : undefined;
  }

  private dropStreaming(): void {
    if (this.entries.some((x) => x.kind === 'assistant' && x.streaming)) {
      this.entries = this.entries.filter((x) => !(x.kind === 'assistant' && x.streaming));
    }
  }

  private onEvent(e: ChatTurnEvent): void {
    runInAction(() => {
      switch (e.type) {
        case 'model_call':
          this.progress = AGENT_CHAT_TEXT.calling(e.index);
          break;
        case 'assistant_delta': {
          const entry = this.streamingEntry();
          if (entry) entry.text += e.text;
          else this.push({ kind: 'assistant', text: e.text, streaming: true });
          break;
        }
        case 'assistant_reset':
          this.dropStreaming();
          break;
        case 'assistant_text': {
          const entry = this.streamingEntry();
          if (entry) {
            entry.text = e.text.trim();
            entry.streaming = false;
          } else {
            this.push({ kind: 'assistant', text: e.text.trim() });
          }
          break;
        }
        case 'tool_call':
          this.push({ kind: 'tool', callId: e.id, name: e.name || '?', state: 'running' });
          this.progress = AGENT_CHAT_TEXT.runningTool(e.name || '?');
          break;
        case 'tool_result': {
          const entry = this.entries.find((x) => x.kind === 'tool' && x.callId === e.id);
          if (entry && entry.kind === 'tool') entry.state = e.isError ? 'error' : 'ok';
          break;
        }
        case 'retry':
          this.progress = AGENT_CHAT_TEXT.retrying(e.attempt, Math.ceil(e.delayMs / 1000), e.reason);
          break;
        case 'usage':
          break;
      }
    });
  }

  private finish(result: ChatTurnResult): void {
    switch (result.status) {
      case 'done':
        if (!result.text) this.push({ kind: 'notice', tone: 'info', text: AGENT_CHAT_TEXT.emptyAnswer });
        break;
      case 'aborted':
        this.push({ kind: 'notice', tone: 'info', text: AGENT_CHAT_TEXT.aborted });
        break;
      case 'limit':
        this.push({ kind: 'notice', tone: 'info', text: AGENT_CHAT_TEXT.limit(result.modelCalls || DEFAULT_MAX_MODEL_CALLS) });
        this.resume = 'continue';
        break;
      case 'stopped':
        this.push({
          kind: 'notice',
          tone: 'error',
          text: result.finishReason === 'refusal' || result.finishReason === 'content_filter'
            ? AGENT_CHAT_TEXT.stoppedRefusal
            : AGENT_CHAT_TEXT.stoppedLength,
        });
        break;
      case 'error':
        this.push({ kind: 'notice', tone: 'error', text: AGENT_CHAT_TEXT.error(result.error || '알 수 없는 오류') });
        this.resume = 'retry';
        break;
    }
  }
}
