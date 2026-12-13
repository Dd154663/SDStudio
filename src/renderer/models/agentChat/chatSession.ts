// 앱 안 대화 — 대화 한 개의 상태(임시 대화 창이 보는 저장소).
// 저장(2026-12-13): 턴이 끝날 때마다 대화 전체를 앱 설정 폴더에 쓴다(deps.store — main 의 대화 저장소, 상한 20개·오래된 것부터 자동 삭제).
// 턴 도중에는 쓰지 않는다(대화 기록이 늘 제공자가 받는 모양일 때만). 저장에 실패해도 대화는 계속된다(한 줄 알림).
// 다시 연 대화는 그대로 이어 갈 수 있다. 다만 안내문·도구가 저장 때와 다르면 Claude 는 추론 블록을 빼고 이어 간다(아래 지문).
// 대화 기록(messages)은 제공자 형식이라 제공자 종류에 묶인다 — 종류가 다른 프로필로 바꾸면 새 대화로 시작한다.
// Claude 는 모델에도 묶인다(추론 블록이 그 모델·그 대화에만 유효하고 캐시도 모델별) — 모델을 바꿔도 새 대화.
// 한 번에 한 턴만 돈다. 「계속」·「다시 시도」는 새 글을 붙이지 않고 같은 기록으로 반복을 다시 돈다.
// 호출 상세 설정(추론 강도·캐시 보관 시간·스트리밍 등)은 프로필의 options 를 턴마다 그대로 넘긴다.
// 비용은 「예상」이다 — 제공자가 돌려준 사용량 × 가격표(직접 입력 > 내장 표). 가격을 모르면 계산하지 않는다.
// 지문(mark) = 안내문 + 도구 정의의 지문. Claude 의 추론 블록은 그것을 만든 안내문·도구·앞 기록에 묶여 있어, 지문이 달라진 뒤
// 그대로 보내면 400 으로 거절된다 — 달라졌으면 추론 블록을 모두 빼고 보낸다(지시문 편집·앱 업데이트·저장된 대화 이어 가기 공통).
// 「이 답변의 편집 되돌리기」: 턴 동안 쓰기 도구가 쌓은 되돌리기 항목을 모아 답 아래 한 줄로 둔다(판정·실행은 turnUndo).
// 긴 대화: 호출 하나의 입력이 AGENT_CHAT_LONG_INPUT_TOKENS 이상이면 대화마다 한 번 알린다(알림만 — 기록을 줄이지 않는다).

import { makeAutoObservable, runInAction } from 'mobx';
import {
  AGENT_CHAT_CONVERSATION_MAX,
  isAgentChatProviderKind,
} from '../../../shared/agentChat';
import type {
  AgentChatConversationLoaded,
  AgentChatConversationMeta,
  AgentChatConversationSave,
  AgentChatConversationSaveResult,
  AgentChatProfile,
  AgentChatProviderKind,
  AgentChatRequest,
  AgentChatResponse,
} from '../../../shared/agentChat';
import type { AgentToolImageContent, AgentToolResult } from '../agent/agentEndpoint';
import { AgentChatCost, estimateAgentChatCost, resolveAgentChatPrice } from './cost';
import type { ToolDef, TurnUsage } from './providers';
import { stripThinkingBlocks, userTextMessage } from './providers';
import { agentChatPromptMark } from './systemPrompt';
import {
  AGENT_TOOL_DETAIL_MAX,
  AGENT_TOOL_TARGET_MAX,
  AGENT_TOOL_THUMB_MAX,
  agentToolArgsText,
  agentToolTarget,
  summarizeAgentToolResult,
} from './toolDisplay';
import { ChatTurnEvent, ChatTurnResult, DEFAULT_MAX_MODEL_CALLS, runChatTurn } from './turnLoop';
import { runTurnUndo, turnUndoPlan, uniqueTurnUndoRefs } from './turnUndo';
import type { TurnUndoDeps, TurnUndoPlan, TurnUndoRef } from './turnUndo';

export type ChatEntry =
  | { key: number; kind: 'user'; text: string }
  /** streaming = 아직 받는 중인 답(조각으로 그리는 줄 — 응답이 끝나면 전체 글로 확정, 버려지면 지운다) */
  | { key: number; kind: 'assistant'; text: string; streaming?: boolean }
  | ({ key: number; kind: 'tool'; callId: string; name: string; state: ChatToolState } & ChatToolDetail)
  /** transient = 저장하지 않는 알림(「저장된 대화를 열었습니다」 등 — 열 때마다 쌓이지 않게) */
  | { key: number; kind: 'notice'; tone: 'info' | 'error'; text: string; transient?: boolean }
  /**
   * 그 턴의 편집 묶음 — count = 되돌리기 항목 수, plain = 되돌리기 기록이 없는 일의 수. 저장하지 않는다.
   * 항목 자체(프로젝트 객체를 든다)는 관찰 상태 밖(AgentChatSession.turnRefs)에 둔다 — 관찰 사본이 되면 같은 객체인지 견줄 수 없다.
   */
  | { key: number; kind: 'turnUndo'; count: number; plain: number };

/** 도구 줄의 상태. stopped = 사용자가 중지해 끝나지 못한 호출. */
export type ChatToolState = 'running' | 'ok' | 'error' | 'stopped';

/**
 * 도구 줄의 상세(모두 선택 — 이 기능 전에 저장된 대화의 줄에는 없다). 글은 길이를 잘라 담는다(toolDisplay).
 * flag: edit = 편집이 적용됨, preview = 미리보기만(바뀐 것 없음), held = 사용자의 승인을 기다리는 보류.
 * thumbs = 결과 그림의 작은 미리보기(data URL) — 원본은 저장하지 않는다(제공자 메시지 기록에 따로 있다).
 */
export type ChatToolDetail = {
  target?: string;
  args?: string;
  result?: string;
  flag?: 'edit' | 'preview' | 'held';
  imageCount?: number;
  thumbs?: string[];
};

/** 호출 하나의 입력(새 입력 + 캐시 읽기 + 캐시 쓰기)이 이 값 이상이면 「새 대화」를 권한다(2026-12-13 사용자 결정 — 알림만). */
export const AGENT_CHAT_LONG_INPUT_TOKENS = 150_000;
/** 저장 제목 길이(첫 글의 앞부분) */
export const AGENT_CHAT_TITLE_LENGTH = 60;

/** 다시 돌릴 수 있는 멈춤 — 화면이 「계속」 또는 「다시 시도」 단추를 보인다. */
export type ChatResume = 'continue' | 'retry' | null;

/** 대화 기록이 모델에 묶인 형식 — 대화 도중 모델이 바뀌면 새 대화로 시작한다 */
const MODEL_BOUND_FORMATS: readonly AgentChatProviderKind[] = ['anthropic', 'openai-responses', 'gemini', 'openrouter'];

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
  promptChanged: '안내문이나 도구가 바뀌어, 이전 추론 기록 없이 이어 갑니다.',
  opened: (tokens: number) =>
    tokens > 0
      ? `저장된 대화를 열었습니다. 이어 가면 첫 호출에서 기록 전체(약 ${tokens.toLocaleString()}토큰)를 다시 보내므로 그만큼 비용이 듭니다.`
      : '저장된 대화를 열었습니다. 이어 가면 첫 호출에서 기록 전체를 다시 보냅니다.',
  openFailed: '대화를 열지 못했습니다.',
  openBroken: '저장된 대화를 읽을 수 없습니다(형식이 맞지 않음).',
  deleteFailed: '대화를 지우지 못했습니다.',
  saveFailed: (message: string) => `대화를 저장하지 못했습니다(${message}). 대화는 계속할 수 있습니다.`,
  pruned: (count: number) =>
    `저장된 대화가 ${AGENT_CHAT_CONVERSATION_MAX}개를 넘어, 가장 오래 쓰지 않은 대화 ${count}개를 지웠습니다.`,
  longChat: (tokens: number) =>
    `대화가 길어져 호출 한 번에 입력 ${tokens.toLocaleString()}토큰이 들어갑니다. 「새 대화」로 시작하면 비용이 줄어듭니다.`,
  undoDone: (count: number) => `이 답변의 편집 ${count}건을 되돌렸습니다.`,
  undoPartial: (done: number, left: number) => `편집 ${done}건을 되돌렸고 ${left}건이 남았습니다.`,
  undoNone: '되돌리지 못했습니다.',
} as const;

/** 사용자가 답변의 편집을 되돌린 뒤, 다음 글 앞에 붙여 모델에게 알리는 한 줄(모델이 끝난 일로 알지 않게). */
export const AGENT_CHAT_UNDO_NOTE = (count: number) =>
  `[SDStudio] The user reverted ${count} edit(s) from your earlier answer with the app's undo. Read the current state before editing again.`;

/** 대화 저장소(main 의 다리 — backend.agentChatConversation*). null·unavailable = 기능 없음. */
export interface AgentChatConversationStore {
  list: () => Promise<AgentChatConversationMeta[] | null>;
  load: (id: string) => Promise<AgentChatConversationLoaded | null>;
  save: (input: AgentChatConversationSave) => Promise<AgentChatConversationSaveResult>;
  remove: (id: string) => Promise<AgentChatConversationMeta[] | null>;
}

/** 쓰기 도구가 고친 일 하나(agentActivityApp.AgentAppliedEvent 와 같은 모양) */
export interface ChatAppliedEvent {
  scope: 'project' | 'workspace';
  session?: object;
  undoEntryId?: number;
}

export interface AgentChatUndoDeps extends TurnUndoDeps {
  /** 턴 동안 고친 일을 듣는다(돌려받은 함수 = 그만 듣기) */
  subscribe: (listener: (event: ChatAppliedEvent) => void) => () => void;
  /** 되돌리기 기록이 바뀌면 화면이 다시 그려지게 관찰 값을 읽는다 */
  touch?: () => unknown;
}

export interface AgentChatSessionDeps {
  /** 지금 쓰는 프로필(없으면 null) */
  activeProfile: () => Promise<AgentChatProfile | null>;
  /** onChunk = 스트리밍 조각(받은 글 그대로) */
  transport: (req: AgentChatRequest, onChunk?: (text: string) => void) => Promise<AgentChatResponse>;
  cancelTransport: (requestId: string) => void | Promise<void>;
  runTool: (name: string, args: Record<string, unknown>, signal: AbortSignal) => Promise<AgentToolResult>;
  tools: () => ToolDef[];
  /** 시스템 프롬프트(지시문 설정을 읽어 만든다) */
  system: () => string | Promise<string>;
  /** 대화 저장소 — 없으면 저장하지 않는다(메모리에만) */
  store?: AgentChatConversationStore;
  /** 「이 답변의 편집 되돌리기」 — 없으면 그 줄을 만들지 않는다 */
  undo?: AgentChatUndoDeps;
  /** 결과 그림 하나를 작은 미리보기(data URL)로 — 없거나 null 이면 미리보기를 담지 않는다 */
  thumbnail?: (image: AgentToolImageContent) => Promise<string | null>;
  /** 테스트용 */
  runTurn?: typeof runChatTurn;
  now?: () => number;
  newId?: () => string;
}

// ── 저장 본문(렌더러만 읽고 쓴다 — main 은 열어 보지 않는다) ──

type SavedEntry =
  | { kind: 'user'; text: string }
  | { kind: 'assistant'; text: string }
  | ({ kind: 'tool'; callId: string; name: string; state: 'ok' | 'error' | 'stopped' } & ChatToolDetail)
  | { kind: 'notice'; tone: 'info' | 'error'; text: string };

export interface SavedAgentChat {
  v: 1;
  provider: AgentChatProviderKind;
  model: string;
  profileLabel: string;
  /** 안내문 + 도구 정의의 지문(저장할 때의 것) */
  mark: string;
  /** 마지막 호출의 입력 크기(토큰) */
  lastInput: number;
  longNoticed: boolean;
  resume: ChatResume;
  usage: TurnUsage;
  cost: AgentChatCost;
  costUnknown: boolean;
  entries: SavedEntry[];
  /** 제공자 형식 대화 기록 */
  messages: unknown[];
}

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);

function savedEntryOf(e: any): SavedEntry | null {
  if (!e || typeof e !== 'object') return null;
  if (e.kind === 'user' && typeof e.text === 'string') return { kind: 'user', text: e.text };
  if (e.kind === 'assistant' && typeof e.text === 'string') return { kind: 'assistant', text: e.text };
  if (e.kind === 'tool' && typeof e.callId === 'string' && typeof e.name === 'string') {
    return {
      kind: 'tool',
      callId: e.callId,
      name: e.name,
      state: e.state === 'ok' ? 'ok' : e.state === 'stopped' ? 'stopped' : 'error',
      ...savedToolDetailOf(e),
    };
  }
  if (e.kind === 'notice' && typeof e.text === 'string') {
    return { kind: 'notice', tone: e.tone === 'error' ? 'error' : 'info', text: e.text };
  }
  return null;
}

const clipped = (v: unknown, max: number): string | undefined =>
  typeof v === 'string' && v ? (v.length > max + 1 ? v.slice(0, max + 1) : v) : undefined;

/** 도구 줄의 상세 — 모양이 맞는 칸만 옮긴다(없는 칸은 만들지 않는다). */
function savedToolDetailOf(e: any): ChatToolDetail {
  const target = clipped(e.target, AGENT_TOOL_TARGET_MAX);
  const args = clipped(e.args, AGENT_TOOL_DETAIL_MAX);
  const result = clipped(e.result, AGENT_TOOL_DETAIL_MAX);
  const flag = e.flag === 'edit' || e.flag === 'preview' || e.flag === 'held' ? e.flag : undefined;
  const imageCount = typeof e.imageCount === 'number' && e.imageCount > 0 ? Math.floor(e.imageCount) : undefined;
  const thumbs = Array.isArray(e.thumbs)
    ? e.thumbs.filter((t: unknown) => typeof t === 'string' && /^data:image\/[a-z0-9.+-]+;base64,/i.test(t)).slice(0, AGENT_TOOL_THUMB_MAX)
    : [];
  return {
    ...(target ? { target } : {}),
    ...(args ? { args } : {}),
    ...(result ? { result } : {}),
    ...(flag ? { flag } : {}),
    ...(imageCount ? { imageCount } : {}),
    ...(thumbs.length ? { thumbs } : {}),
  };
}

/** 저장 본문 읽기 — 모양이 맞지 않으면 null(그 대화는 열지 않는다). */
export function decodeSavedAgentChat(text: string): SavedAgentChat | null {
  let o: any;
  try {
    o = JSON.parse(text);
  } catch {
    return null;
  }
  if (!o || typeof o !== 'object' || o.v !== 1) return null;
  if (!isAgentChatProviderKind(o.provider) || typeof o.model !== 'string' || !o.model) return null;
  if (!Array.isArray(o.messages) || !Array.isArray(o.entries)) return null;
  const u = o.usage && typeof o.usage === 'object' ? o.usage : {};
  const c = o.cost && typeof o.cost === 'object' ? o.cost : {};
  const usage: TurnUsage = {
    inputTokens: num(u.inputTokens),
    outputTokens: num(u.outputTokens),
    totalTokens: num(u.totalTokens),
    ...(num(u.cacheReadTokens) ? { cacheReadTokens: num(u.cacheReadTokens) } : {}),
    ...(num(u.cacheWriteTokens) ? { cacheWriteTokens: num(u.cacheWriteTokens) } : {}),
    ...(num(u.cacheWrite1hTokens) ? { cacheWrite1hTokens: num(u.cacheWrite1hTokens) } : {}),
  };
  return {
    v: 1,
    provider: o.provider,
    model: o.model,
    profileLabel: typeof o.profileLabel === 'string' ? o.profileLabel : '',
    mark: typeof o.mark === 'string' ? o.mark : '',
    lastInput: num(o.lastInput),
    longNoticed: o.longNoticed === true,
    resume: o.resume === 'continue' || o.resume === 'retry' ? o.resume : null,
    usage,
    cost: {
      total: num(c.total),
      input: num(c.input),
      cacheRead: num(c.cacheRead),
      cacheWrite: num(c.cacheWrite),
      output: num(c.output),
    },
    costUnknown: o.costUnknown === true,
    entries: (o.entries as unknown[]).map(savedEntryOf).filter((e): e is SavedEntry => e !== null),
    messages: o.messages,
  };
}

export function agentChatTitleOf(text: string): string {
  return text.replace(/\s+/g, ' ').trim().slice(0, AGENT_CHAT_TITLE_LENGTH);
}

function defaultConversationId(): string {
  return `c${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10).padEnd(8, '0')}`;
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
  /**
   * 방금 대화(마지막으로 보낸 글 한 번 — 그 글에 답하느라 일어난 모델 호출 전부)의 사용량. 화면의 캐시 성공 여부·캐시율에 쓴다.
   * 저장하지 않는다: 저장된 대화를 열거나 새 대화로 넘어가면 비운다. 「계속」·「다시 시도」는 같은 글의 이어짐이라 더한다.
   */
  turnUsage: TurnUsage | null = null;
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
  /** 지금 대화의 저장 id(첫 글을 보낼 때 정해짐 — 아직 보낸 글이 없으면 null) */
  conversationId: string | null = null;
  /** 저장된 대화 목록(최근에 쓴 것부터). null = 아직 읽지 않았거나 저장 기능 없음. */
  conversations: AgentChatConversationMeta[] | null = null;
  /** 목록 구역에 보일 한 줄(열기·지우기 실패) */
  storeMessage = '';
  /** 대화를 여는 중·되돌리는 중(그동안 다른 조작을 막는다) */
  busy = false;

  private messages: unknown[] = [];
  private abort: AbortController | null = null;
  private nextKey = 1;
  /** 「새 대화」마다 올라간다 — 지워진 대화의 턴이 뒤늦게 끝나도 새 대화에 줄을 남기지 않게 */
  private epoch = 0;
  private createdAt = 0;
  private title = '';
  private profileName = '';
  /** 이 대화가 묶인 안내문 + 도구 정의의 지문 */
  private mark = '';
  private lastInput = 0;
  private longNoticed = false;
  /** 다음 글 앞에 붙여 모델에게 알릴 줄(되돌리기 등) */
  private pendingNotes: string[] = [];
  private saveFailedShown = false;
  private saveChain: Promise<void> = Promise.resolve();
  /** 편집 묶음 줄(key)마다의 되돌리기 항목 — 관찰하지 않는다 */
  private turnRefs = new Map<number, TurnUndoRef[]>();
  /** 도구 호출(callId)마다의 결과 그림 원본 — 관찰하지 않고 저장하지 않는다(이 창이 떠 있는 동안만, 펼친 상세가 쓴다) */
  private toolImages = new Map<string, AgentToolImageContent[]>();
  /** 지금 도는 도구 호출이 고친 일의 수(줄의 「편집」 표시) */
  private callEdits = 0;

  constructor(private readonly deps: AgentChatSessionDeps) {
    makeAutoObservable<
      this,
      | 'messages'
      | 'abort'
      | 'nextKey'
      | 'deps'
      | 'epoch'
      | 'createdAt'
      | 'title'
      | 'profileName'
      | 'mark'
      | 'lastInput'
      | 'longNoticed'
      | 'pendingNotes'
      | 'saveFailedShown'
      | 'saveChain'
      | 'turnRefs'
      | 'toolImages'
      | 'callEdits'
    >(this, {
      epoch: false,
      messages: false,
      abort: false,
      nextKey: false,
      deps: false,
      createdAt: false,
      title: false,
      profileName: false,
      mark: false,
      lastInput: false,
      longNoticed: false,
      pendingNotes: false,
      saveFailedShown: false,
      saveChain: false,
      turnRefs: false,
      toolImages: false,
      callEdits: false,
    });
  }

  /** 대화 저장을 쓸 수 있는가(저장소가 있고 목록을 읽었다) */
  get canStore(): boolean {
    return !!this.deps.store && this.conversations !== null;
  }

  get hasConversation(): boolean {
    return this.entries.length > 0;
  }

  get hasUsage(): boolean {
    return this.usage.totalTokens > 0;
  }

  /** 새 대화(도는 중이면 먼저 멈춘다). 저장돼 있던 대화는 목록에 그대로 남는다. */
  reset(): void {
    this.stop();
    this.epoch += 1;
    this.running = false;
    this.entries = [];
    this.messages = [];
    this.clearTotals();
    this.clearIdentity();
    this.resume = null;
    this.progress = '';
    this.provider = null;
    this.model = null;
  }

  /**
   * 방금 대화의 캐시 — hit = 캐시에서 읽은 입력이 있었나, rate = 입력 전체(새 입력 + 캐시 읽기 + 캐시 쓰기) 가운데 캐시에서 읽은 몫(0~1).
   * 수치는 제공자가 응답에 실어 준 사용량 그대로다. 아직 호출이 없거나 입력이 0 이면 null.
   */
  get turnCache(): { hit: boolean; rate: number; input: number; cacheRead: number } | null {
    const u = this.turnUsage;
    if (!u) return null;
    const cacheRead = u.cacheReadTokens ?? 0;
    const input = u.inputTokens + cacheRead + (u.cacheWriteTokens ?? 0);
    if (input <= 0) return null;
    return { hit: cacheRead > 0, rate: cacheRead / input, input, cacheRead };
  }

  private clearTotals(): void {
    this.usage = emptyUsage();
    this.turnUsage = null;
    this.cost = emptyCost();
    this.costUnknown = false;
  }

  /** 저장 id·지문 등 「이 대화」에 딸린 것을 비운다(다음 글이 새 대화로 저장된다). */
  private clearIdentity(): void {
    this.conversationId = null;
    this.createdAt = 0;
    this.title = '';
    this.mark = '';
    this.lastInput = 0;
    this.longNoticed = false;
    this.pendingNotes = [];
    this.saveFailedShown = false;
    this.turnRefs.clear();
    this.toolImages.clear();
  }

  /** 그 호출의 결과 그림 원본(이 창에서 받은 것만 — 저장된 대화를 다시 연 줄에는 없다). */
  toolImagesOf(callId: string): readonly AgentToolImageContent[] {
    return this.toolImages.get(callId) ?? [];
  }

  // ── 저장된 대화 ──

  /** 목록을 다시 읽는다(창을 열 때·목록 구역을 펼 때). 저장 기능이 없으면 null 로 남는다. */
  async refreshConversations(): Promise<void> {
    const store = this.deps.store;
    if (!store) return;
    let list: AgentChatConversationMeta[] | null = null;
    try {
      list = await store.list();
    } catch {
      list = null;
    }
    runInAction(() => {
      this.conversations = list;
    });
  }

  /** 저장된 대화를 연다(지금 대화는 이미 저장돼 있다 — 턴이 끝날 때마다 쓴다). 도는 중이면 열지 않는다. */
  async openConversation(id: string): Promise<boolean> {
    const store = this.deps.store;
    if (!store || this.running || this.busy) return false;
    runInAction(() => {
      this.busy = true;
      this.storeMessage = '';
    });
    try {
      let loaded: AgentChatConversationLoaded | null = null;
      try {
        loaded = await store.load(id);
      } catch {
        loaded = null;
      }
      if (!loaded) {
        runInAction(() => {
          this.storeMessage = AGENT_CHAT_TEXT.openFailed;
        });
        return false;
      }
      const saved = decodeSavedAgentChat(loaded.payload);
      if (!saved) {
        runInAction(() => {
          this.storeMessage = AGENT_CHAT_TEXT.openBroken;
        });
        return false;
      }
      const meta = loaded.meta;
      runInAction(() => {
        this.stop();
        this.epoch += 1;
        this.running = false;
        this.progress = '';
        this.entries = [];
        for (const e of saved.entries) this.push(e);
        this.messages = saved.messages;
        this.usage = saved.usage;
        this.turnUsage = null;
        this.cost = saved.cost;
        this.costUnknown = saved.costUnknown;
        this.provider = saved.provider;
        this.model = saved.model;
        this.profileLabel = saved.profileLabel;
        this.resume = saved.resume;
        this.clearIdentity();
        this.conversationId = meta.id;
        this.createdAt = meta.createdAt;
        this.title = meta.title;
        this.profileName = meta.profileName;
        this.mark = saved.mark;
        this.lastInput = saved.lastInput;
        this.longNoticed = saved.longNoticed;
        this.push({ kind: 'notice', tone: 'info', text: AGENT_CHAT_TEXT.opened(saved.lastInput), transient: true });
      });
      return true;
    } finally {
      runInAction(() => {
        this.busy = false;
      });
    }
  }

  /** 저장된 대화를 지운다(되살릴 수 없다 — 화면이 한 번 더 묻는다). 지금 열려 있는 대화면 새 대화로 비운다. */
  async deleteConversation(id: string): Promise<boolean> {
    const store = this.deps.store;
    if (!store || this.busy) return false;
    if (id === this.conversationId && this.running) return false;
    let list: AgentChatConversationMeta[] | null = null;
    try {
      // 쓰는 중인 저장이 끝난 뒤에 지운다(지운 것이 뒤늦은 저장으로 되살아나지 않게)
      await this.saveChain;
      list = await store.remove(id);
    } catch {
      list = null;
    }
    if (!list) {
      runInAction(() => {
        this.storeMessage = AGENT_CHAT_TEXT.deleteFailed;
      });
      return false;
    }
    runInAction(() => {
      this.storeMessage = '';
      this.conversations = list;
      if (id === this.conversationId) this.reset();
    });
    return true;
  }

  /** 지금 대화를 저장 입력으로(쓸 것이 없으면 null). 턴이 끝난 자리에서 바로 글로 굳힌다 — 뒤의 변경이 섞이지 않게. */
  private snapshot(): AgentChatConversationSave | null {
    if (!this.deps.store || !this.conversationId || !this.provider || !this.model || !this.messages.length) return null;
    const entries: SavedEntry[] = [];
    for (const e of this.entries) {
      if (e.kind === 'turnUndo') continue;
      if (e.kind === 'notice' && e.transient) continue;
      if (e.kind === 'assistant' && e.streaming) continue;
      const saved = savedEntryOf(e.kind === 'tool' && e.state === 'running' ? { ...e, state: 'error' } : e);
      if (saved) entries.push(saved);
    }
    const body: SavedAgentChat = {
      v: 1,
      provider: this.provider,
      model: this.model,
      profileLabel: this.profileLabel,
      mark: this.mark,
      lastInput: this.lastInput,
      longNoticed: this.longNoticed,
      resume: this.resume,
      usage: { ...this.usage },
      cost: { ...this.cost },
      costUnknown: this.costUnknown,
      entries,
      messages: this.messages,
    };
    let payload: string;
    try {
      payload = JSON.stringify(body);
    } catch {
      return null;
    }
    return {
      id: this.conversationId,
      title: this.title || '대화',
      createdAt: this.createdAt,
      provider: this.provider,
      model: this.model,
      profileName: this.profileName,
      payload,
    };
  }

  /** 저장을 차례로 건다(앞 저장이 끝난 뒤). 실패는 대화마다 한 번만 알린다. */
  private queueSave(): void {
    const store = this.deps.store;
    const input = this.snapshot();
    if (!store || !input) return;
    const epoch = this.epoch;
    this.saveChain = this.saveChain.then(async () => {
      let res: AgentChatConversationSaveResult;
      try {
        res = await store.save(input);
      } catch (e: any) {
        res = { ok: false, reason: 'io', message: e?.message || String(e) };
      }
      runInAction(() => {
        if (res.ok) {
          this.conversations = res.list;
          if (res.removed.length && this.epoch === epoch) {
            this.push({ kind: 'notice', tone: 'info', text: AGENT_CHAT_TEXT.pruned(res.removed.length), transient: true });
          }
          return;
        }
        if (res.reason === 'unavailable') return;
        if (this.epoch !== epoch || this.saveFailedShown) return;
        this.saveFailedShown = true;
        this.push({ kind: 'notice', tone: 'error', text: AGENT_CHAT_TEXT.saveFailed(res.message), transient: true });
      });
    });
  }

  /** 테스트·창 닫기 직전: 걸어 둔 저장이 끝날 때까지 기다린다. */
  whenSaved(): Promise<void> {
    return this.saveChain;
  }

  // ── 이 답변의 편집 되돌리기 ──

  /** 그 줄의 지금 판정(되돌리기 기록을 읽는다). 되돌리기 배선이 없으면 null. */
  turnUndoPlanOf(entry: Extract<ChatEntry, { kind: 'turnUndo' }>): TurnUndoPlan | null {
    const undo = this.deps.undo;
    const refs = this.turnRefs.get(entry.key);
    if (!undo || !refs?.length) return null;
    undo.touch?.();
    return turnUndoPlan(undo.reader, undo.curSession(), refs);
  }

  /** 그 답변의 남은 편집을 되돌린다. 도는 중에는 하지 않는다. */
  async undoTurn(key: number): Promise<void> {
    const undo = this.deps.undo;
    const entry = this.entries.find((e) => e.key === key);
    const refs = this.turnRefs.get(key);
    if (!undo || !refs?.length || !entry || entry.kind !== 'turnUndo' || this.running || this.busy) return;
    runInAction(() => {
      this.busy = true;
    });
    const epoch = this.epoch;
    try {
      const res = await runTurnUndo(undo, refs);
      if (this.epoch !== epoch) return;
      runInAction(() => {
        if (res.undone <= 0) {
          this.push({ kind: 'notice', tone: 'error', text: AGENT_CHAT_TEXT.undoNone });
          return;
        }
        this.pendingNotes.push(AGENT_CHAT_UNDO_NOTE(res.undone));
        this.push({
          kind: 'notice',
          tone: 'info',
          text:
            res.plan.remaining > 0
              ? AGENT_CHAT_TEXT.undoPartial(res.undone, res.plan.remaining)
              : AGENT_CHAT_TEXT.undoDone(res.undone),
        });
      });
    } finally {
      runInAction(() => {
        this.busy = false;
      });
    }
  }

  stop(): void {
    this.abort?.abort();
  }

  /** 글을 보내고 한 턴을 돈다. 도는 중이거나 빈 글이면 아무것도 안 한다. */
  async send(text: string): Promise<void> {
    const trimmed = text.trim();
    if (!trimmed || this.running || this.busy) return;
    await this.run(trimmed);
  }

  /** 「계속」·「다시 시도」 — 새 글 없이 같은 기록으로 다시 돈다. */
  async resumeTurn(): Promise<void> {
    if (this.running || this.busy || !this.resume) return;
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
    // 이 턴에서 쓰기 도구가 고친 일(되돌리기 항목이 있는 것 / 없는 것)
    const turnRefs: TurnUndoRef[] = [];
    let turnPlain = 0;
    let longHit = 0;
    // 이 대화가 부른 도구가 도는 동안의 일만 센다(같은 때 MCP 접속점으로 들어온 다른 에이전트의 편집을 섞지 않게)
    let toolDepth = 0;
    const runTool: AgentChatSessionDeps['runTool'] = async (name, args, signal) => {
      toolDepth += 1;
      try {
        return await this.deps.runTool(name, args, signal);
      } finally {
        toolDepth -= 1;
      }
    };
    const unsubscribe = this.deps.undo?.subscribe((e) => {
      if (!live() || toolDepth <= 0) return;
      this.callEdits += 1;
      if (typeof e.undoEntryId === 'number' && (e.scope === 'workspace' || e.session)) {
        turnRefs.push({ scope: e.scope, ...(e.scope === 'project' ? { session: e.session } : {}), entryId: e.undoEntryId });
      } else {
        turnPlain += 1;
      }
    });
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
      let turnOpened = false;
      const addCall = (u: TurnUsage) => {
        addUsage(this.usage, u);
        // 새 글이면 방금 대화의 사용량을 새로 세고, 「계속」·「다시 시도」면 이어서 더한다
        if (!turnOpened) {
          turnOpened = true;
          if (userText !== null || !this.turnUsage) this.turnUsage = emptyUsage();
        }
        if (this.turnUsage) addUsage(this.turnUsage, u);
        const callInput = u.inputTokens + (u.cacheReadTokens ?? 0) + (u.cacheWriteTokens ?? 0);
        if (callInput > 0) this.lastInput = callInput;
        if (!this.longNoticed && callInput >= AGENT_CHAT_LONG_INPUT_TOKENS) {
          this.longNoticed = true;
          longHit = callInput;
        }
        // 제공자가 실제 비용을 실어 줬으면 합계는 그 값으로(가격을 몰라도 된다). 나눈 값은 가격을 알 때만 예상으로 더한다.
        const reported = u.reportedCost;
        if (!price) {
          if (reported !== undefined) this.cost.total += reported;
          else if (u.totalTokens > 0) this.costUnknown = true;
          return;
        }
        const c = estimateAgentChatCost(u, price);
        this.cost.total += reported ?? c.total;
        this.cost.input += c.input;
        this.cost.cacheRead += c.cacheRead;
        this.cost.cacheWrite += c.cacheWrite;
        this.cost.output += c.output;
      };
      const tools = this.deps.tools();
      const system = await this.deps.system();
      if (!live()) return;
      const mark = agentChatPromptMark(system, tools);
      runInAction(() => {
        const providerChanged = !!this.provider && this.provider !== p.provider;
        // 추론 기록이 그것을 만든 모델에 묶인 형식(Claude 의 추론 블록, Responses 의 암호화된 추론 항목)은 모델이 바뀌면 새 대화
        const modelChanged =
          !providerChanged && MODEL_BOUND_FORMATS.includes(p.provider) && !!this.model && this.model !== p.model;
        if ((providerChanged || modelChanged) && this.messages.length) {
          // 옛 대화는 저장된 채 목록에 남는다 — 여기서부터는 새 대화(새 id)
          this.entries = [];
          this.messages = [];
          this.clearTotals();
          this.clearIdentity();
          this.resume = null;
          this.push({
            kind: 'notice',
            tone: 'info',
            text: providerChanged ? AGENT_CHAT_TEXT.providerChanged : AGENT_CHAT_TEXT.modelChanged,
          });
        }
        // 안내문·도구가 이 대화가 묶인 것과 다르다 — Claude 는 앞선 추론 블록을 빼고 보낸다(그대로 보내면 400)
        if (this.messages.length && this.mark && this.mark !== mark && p.provider === 'anthropic') {
          const stripped = stripThinkingBlocks(this.messages);
          if (stripped !== this.messages) {
            this.messages = stripped;
            this.push({ kind: 'notice', tone: 'info', text: AGENT_CHAT_TEXT.promptChanged });
          }
        }
        this.mark = mark;
        this.provider = p.provider;
        this.model = p.model;
        this.profileName = p.name;
        this.profileLabel = `${p.name} · ${p.model}`;
        if (userText !== null) {
          if (!this.conversationId) {
            this.conversationId = (this.deps.newId ?? defaultConversationId)();
            this.createdAt = (this.deps.now ?? Date.now)();
            this.title = agentChatTitleOf(userText);
          }
          const notes = this.pendingNotes.splice(0);
          this.push({ kind: 'user', text: userText });
          this.messages.push(
            userTextMessage(p.provider, notes.length ? `${notes.join('\n')}\n\n${userText}` : userText),
          );
        }
      });
      const result = await (this.deps.runTurn ?? runChatTurn)({
        provider: p.provider,
        profileId: p.id,
        model: p.model,
        system,
        messages: this.messages,
        tools,
        tuning: p.options,
        stream: !!p.options?.stream,
        transport: this.deps.transport,
        cancelTransport: this.deps.cancelTransport,
        runTool,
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
      unsubscribe?.();
      if (live()) runInAction(() => {
        this.running = false;
        this.progress = '';
        // 끝나지 못한 도구 줄·받다 만 답 줄이 남지 않게
        for (const entry of this.entries) {
          if (entry.kind === 'tool' && entry.state === 'running') entry.state = abort.signal.aborted ? 'stopped' : 'error';
        }
        this.dropStreaming();
        // 이 턴의 편집 묶음(중지·오류로 끝났어도 고친 것은 고친 것이다)
        const refs = uniqueTurnUndoRefs(turnRefs);
        if (refs.length || turnPlain) {
          this.turnRefs.set(this.nextKey, refs);
          this.push({ kind: 'turnUndo', count: refs.length, plain: turnPlain });
        }
        if (longHit) this.push({ kind: 'notice', tone: 'info', text: AGENT_CHAT_TEXT.longChat(longHit) });
        this.queueSave();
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
        case 'tool_call': {
          const target = agentToolTarget(e.args);
          const args = agentToolArgsText(e.args);
          this.callEdits = 0;
          this.push({
            kind: 'tool',
            callId: e.id,
            name: e.name || '?',
            state: 'running',
            ...(target ? { target } : {}),
            ...(args ? { args } : {}),
          });
          this.progress = AGENT_CHAT_TEXT.runningTool(e.name || '?');
          break;
        }
        case 'tool_result': {
          const entry = this.entries.find((x) => x.kind === 'tool' && x.callId === e.id);
          if (!entry || entry.kind !== 'tool') break;
          entry.state = e.isError ? 'error' : 'ok';
          const summary = summarizeAgentToolResult(e.result);
          if (summary.text) entry.result = summary.text;
          const flag = summary.flag ?? (!e.isError && this.callEdits > 0 ? 'edit' : undefined);
          if (flag) entry.flag = flag;
          this.callEdits = 0;
          if (summary.imageCount) {
            entry.imageCount = summary.imageCount;
            const images = (e.result?.content ?? []).filter((c): c is AgentToolImageContent => c?.type === 'image');
            this.toolImages.set(e.id, images);
            void this.makeThumbs(e.id, images);
          }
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

  /** 결과 그림의 작은 미리보기를 만들어 그 줄에 담는다(만드는 동안 대화가 바뀌었으면 버린다). */
  private async makeThumbs(callId: string, images: AgentToolImageContent[]): Promise<void> {
    const make = this.deps.thumbnail;
    if (!make || !images.length) return;
    const epoch = this.epoch;
    const thumbs: string[] = [];
    for (const image of images.slice(0, AGENT_TOOL_THUMB_MAX)) {
      let thumb: string | null = null;
      try {
        thumb = await make(image);
      } catch {
        thumb = null;
      }
      if (thumb) thumbs.push(thumb);
    }
    if (!thumbs.length || this.epoch !== epoch) return;
    runInAction(() => {
      const entry = this.entries.find((x) => x.kind === 'tool' && x.callId === callId);
      if (!entry || entry.kind !== 'tool') return;
      entry.thumbs = thumbs;
      // 턴이 이미 끝나 저장된 뒤라면 미리보기가 든 채로 한 번 더 저장한다
      if (!this.running) this.queueSave();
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
