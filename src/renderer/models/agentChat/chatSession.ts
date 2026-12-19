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
  AGENT_CHAT_ATTACHMENTS_PER_MESSAGE,
  AGENT_CHAT_CONVERSATION_MAX,
  isAgentChatAttachmentIndex,
  isAgentChatProviderKind,
} from '../../../shared/agentChat';
import type {
  AgentChatAttachmentLoaded,
  AgentChatAttachmentSave,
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
import type { ToolDef, TurnUsage, UserImage } from './providers';
import { stripThinkingBlocks, userTextMessage } from './providers';
import { agentChatPromptMark } from './systemPrompt';
import { readRecovery, type AutomationRecovery, type recoveryReview } from './recovery';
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
  /** at = 이 글이 제공자 형식 기록(messages)에 들어간 자리 — 대화 되돌리기·갈라내기의 자르는 곳(이 기능 전에 저장된 줄에는 없을 수 있다) */
  | { key: number; kind: 'user'; text: string; at?: number; images?: ChatEntryImage[] }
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

/** 사용자 글에 붙인 이미지 한 장 — n = 대화 안 번호(도구가 { attachment: n } 으로 가리킨다), thumb = 작은 미리보기(data URL, 없으면 빈 글자) */
export interface ChatEntryImage {
  n: number;
  thumb: string;
  name?: string;
}

/** 보낼 글에 붙이는 이미지 한 장(입력 상자가 만든다) — original = 원본 바이트(도구가 쓴다), model = 모델에게 보일 줄인 그림 */
export interface ChatAttachmentInput {
  name?: string;
  original: AgentChatAttachmentLoaded;
  model: UserImage;
  thumb: string;
}

/** 붙인 이미지의 원본 보관소(main 의 다리 — backend.agentChatAttachment*). 없으면 이 창이 떠 있는 동안 메모리에만 둔다. */
export interface AgentChatAttachmentDeps {
  save: (input: AgentChatAttachmentSave) => Promise<boolean>;
  load: (conversationId: string, index: number) => Promise<AgentChatAttachmentLoaded | null>;
  copy: (from: string, to: string) => Promise<boolean>;
}

/** 저장하는 미리보기 한 장의 글자 수 상한(160px JPEG 는 이보다 훨씬 작다) */
const ATTACH_THUMB_CHARS_MAX = 60_000;
const ATTACH_NAME_MAX = 120;

const attachmentList = (numbers: readonly number[]) => numbers.map((n) => `attachment ${n}`).join(', ');
/** 그림을 붙인 글 끝에 붙여 모델에게 번호를 알리는 줄 */
export const AGENT_CHAT_ATTACH_NOTE = (numbers: readonly number[]) =>
  `[SDStudio] Images attached to this message, in order: ${attachmentList(numbers)}. To use an original in a tool, pass { "attachment": N } where an image source is accepted.`;
/** 그림을 빼고 다시 보낼 때 그 자리에 넣는 줄 */
export const AGENT_CHAT_ATTACH_DROPPED_NOTE = (numbers: readonly number[]) =>
  `[SDStudio] The user attached images to this message (${attachmentList(numbers)}), but they are not shown to you because the model did not accept images. Tools can still use the originals: pass { "attachment": N } where an image source is accepted.`;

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
const MODEL_BOUND_FORMATS: readonly AgentChatProviderKind[] = ['anthropic', 'openai-responses', 'gemini', 'openrouter', 'vertex'];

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
  imageTitle: '이미지',
  attachKeepFailed: '붙인 이미지의 원본을 보관하지 못했습니다. 이 창을 닫기 전까지만 에이전트가 그 이미지를 쓸 수 있습니다.',
  rewound: (hadEdits: boolean) =>
    '대화를 그 글을 보내기 전으로 되돌렸습니다.' + (hadEdits ? ' 프로젝트에 한 편집은 그대로 남아 있습니다.' : ''),
  branched: (hadEdits: boolean) =>
    '여기서부터 새 대화입니다. 원래 대화는 대화 목록에 그대로 있습니다.' + (hadEdits ? ' 프로젝트에 한 편집은 그대로 남아 있습니다.' : ''),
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

/** 대화를 되돌리거나 갈라낸 뒤 다음 글 앞에 붙여 모델에게 알리는 줄 — 잘려 나간 부분에 편집이 있었을 때만 */
export const AGENT_CHAT_CUT_NOTE =
  '[SDStudio] The user rewound this conversation to an earlier point. Edits made to the project after that point were kept and are not shown here. Read the current state before editing.';

/** 갈라낸 대화의 제목 */
export function agentChatBranchTitle(title: string): string {
  const mark = '(갈래)';
  const base = title.endsWith(mark) ? title.slice(0, -mark.length) : title;
  return base.slice(0, AGENT_CHAT_TITLE_LENGTH) + mark;
}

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
  review?: (saved: AutomationRecovery) => ReturnType<typeof recoveryReview>;
  automation?: (signal: AbortSignal, progress: (text: string) => void, persist: (state: AutomationRecovery) => Promise<boolean>,
    onProjectChange: () => void) => Promise<{
    snapshot: () => AutomationRecovery;
    restore: (saved: AutomationRecovery) => boolean;
    follow?: (saved: AutomationRecovery, publish: (state: AutomationRecovery) => void) =>
      { state: AutomationRecovery; pending: boolean } | undefined;
    tools: (tools: ToolDef[]) => ToolDef[];
    note: string;
    check: () => Promise<string>;
    runTool: AgentChatSessionDeps['runTool'];
    dispose: () => void;
  } | undefined>;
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
  /** 붙인 이미지의 원본 보관소 — 없으면 이 창이 떠 있는 동안 메모리에만 둔다 */
  attachments?: AgentChatAttachmentDeps;
  /** 결과 그림 하나를 작은 미리보기(data URL)로 — 없거나 null 이면 미리보기를 담지 않는다 */
  thumbnail?: (image: AgentToolImageContent) => Promise<string | null>;
  /**
   * 턴(요청·도구 실행)이 도는 동안 앱을 깨어 있게 붙잡기·놓기(모바일 — 백그라운드에서 약 1분 뒤 JS 가 멈추지 않게).
   * 턴이 어떻게 끝나든(완료·오류·중지) 한 번씩 짝을 맞춘다. 없으면 아무것도 하지 않는다.
   */
  keepAwake?: { acquire: () => void; release: () => void };
  /** 테스트용 */
  runTurn?: typeof runChatTurn;
  now?: () => number;
  newId?: () => string;
}

// ── 저장 본문(렌더러만 읽고 쓴다 — main 은 열어 보지 않는다) ──

export type SavedEntry =
  | { kind: 'user'; text: string; at?: number; images?: ChatEntryImage[] }
  | { kind: 'assistant'; text: string }
  | ({ kind: 'tool'; callId: string; name: string; state: 'ok' | 'error' | 'stopped' } & ChatToolDetail)
  | { kind: 'notice'; tone: 'info' | 'error'; text: string };

export interface SavedAgentChat {
  recovery?: AutomationRecovery;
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

/** 사용자 글의 붙인 이미지 — 모양과 길이를 검사한다(번호가 틀린 것은 버리고, 미리보기가 이상하면 미리보기만 비운다). */
function savedUserImagesOf(v: unknown): ChatEntryImage[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out: ChatEntryImage[] = [];
  for (const x of v.slice(0, AGENT_CHAT_ATTACHMENTS_PER_MESSAGE)) {
    if (!x || typeof x !== 'object' || !isAgentChatAttachmentIndex(x.n)) continue;
    const thumb =
      typeof x.thumb === 'string' && x.thumb.startsWith('data:image/') && x.thumb.length <= ATTACH_THUMB_CHARS_MAX ? x.thumb : '';
    const name = typeof x.name === 'string' && x.name ? x.name.slice(0, ATTACH_NAME_MAX) : '';
    out.push({ n: x.n, thumb, ...(name ? { name } : {}) });
  }
  return out.length ? out : undefined;
}

function savedEntryOf(e: any): SavedEntry | null {
  if (!e || typeof e !== 'object') return null;
  if (e.kind === 'user' && typeof e.text === 'string') {
    const at = Number.isInteger(e.at) && e.at >= 0 ? (e.at as number) : undefined;
    const images = savedUserImagesOf(e.images);
    return { kind: 'user', text: e.text, ...(at !== undefined ? { at } : {}), ...(images ? { images } : {}) };
  }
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
    recovery: readRecovery(o.recovery),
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

/**
 * 사용자 글 줄마다의 자르는 곳(at)을 맞춘다 — 저장된 값이 순서에 맞으면 그대로, 없거나 어긋나면 기록에서 그 글과 똑같은 항목을 차례로 찾아 채운다
 * (이 기능 전에 저장된 대화). 못 찾은 줄에는 두지 않는다(그 줄에는 되돌리기·갈라내기 버튼이 없다).
 */
export function fillUserCutPoints(entries: SavedEntry[], messages: unknown[], provider: AgentChatProviderKind): void {
  let cursor = 0;
  let texts: string[] | null = null;
  for (const e of entries) {
    if (e.kind !== 'user') continue;
    if (typeof e.at === 'number' && e.at >= cursor && e.at < messages.length) {
      cursor = e.at + 1;
      continue;
    }
    delete e.at;
    if (!texts) {
      texts = messages.map((m) => {
        try {
          return JSON.stringify(m);
        } catch {
          return '';
        }
      });
    }
    let want: string;
    try {
      want = JSON.stringify(userTextMessage(provider, e.text));
    } catch {
      continue;
    }
    const found = texts.indexOf(want, cursor);
    if (found >= 0) {
      e.at = found;
      cursor = found + 1;
    }
  }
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
  automating = false;
  reading: AgentChatSession | null = null;
  recovery: AutomationRecovery | undefined = undefined;

  get recoverySummary() {
    return this.recovery && this.deps.review?.(this.recovery)?.summary;
  }

  returnToAutomation() {
    this.reading = null;
  }

  async reviewRecovery() {
    if (!this.recovery || this.running || this.busy) return;
    await this.run(null, [], this.recovery);
  }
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
  /** 방금 대화의 예상 비용(달러, 가격을 아는 호출만). turnUsage 와 함께 비우고 함께 더한다. 저장하지 않는다. */
  turnCost = 0;
  /** 방금 대화에서 모델을 부른 횟수(사용량이 온 호출). 저장하지 않는다. */
  turnCalls = 0;
  /** 마지막 요청(모델 호출 한 번)의 사용량 — 화면의 「마지막 요청」에 쓴다. 저장하지 않는다. */
  lastCallUsage: TurnUsage | null = null;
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
  /** 입력 상자에 넣을 글(대화 되돌리기·갈라내기가 그 글을 돌려놓는다) — draftStamp 가 바뀌면 입력 상자가 받아 간다 */
  draft = '';
  draftStamp = 0;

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
  /** 붙인 이미지의 원본 가운데 아직 보관소에 넣지 못한 것(번호 → 원본) — 관찰하지 않고 대화 파일에 저장하지 않는다 */
  private attachmentData = new Map<number, AgentChatAttachmentLoaded>();
  /** 그림을 붙여 보낸 마지막 글(「이미지를 빼고 다시 시도」가 그 항목을 글만으로 바꾼다) — 관찰하지 않는다 */
  private lastImageSend: { at: number; parts: string[]; numbers: number[] } | null = null;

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
      | 'attachmentData'
      | 'lastImageSend'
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
      attachmentData: false,
      lastImageSend: false,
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
    if (this.automating) return;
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

  /**
   * 마지막 요청(모델 호출 한 번) — input = 그 요청의 입력 전체(새 입력 + 캐시 읽기 + 캐시 쓰기), rate = 그 가운데 캐시에서 읽은 몫.
   * 제공자가 응답에 실어 준 값 그대로다. 아직 호출이 없거나 입력이 0 이면 null.
   */
  get lastCall(): { hit: boolean; rate: number; input: number; newInput: number; cacheRead: number; cacheWrite: number; output: number } | null {
    const u = this.lastCallUsage;
    if (!u) return null;
    const cacheRead = u.cacheReadTokens ?? 0;
    const cacheWrite = u.cacheWriteTokens ?? 0;
    const input = u.inputTokens + cacheRead + cacheWrite;
    if (input <= 0) return null;
    return { hit: cacheRead > 0, rate: cacheRead / input, input, newInput: u.inputTokens, cacheRead, cacheWrite, output: u.outputTokens };
  }

  private clearTurn(): void {
    this.turnUsage = null;
    this.turnCost = 0;
    this.turnCalls = 0;
    this.lastCallUsage = null;
  }

  private clearTotals(): void {
    this.usage = emptyUsage();
    this.clearTurn();
    this.cost = emptyCost();
    this.costUnknown = false;
  }

  /** 저장 id·지문 등 「이 대화」에 딸린 것을 비운다(다음 글이 새 대화로 저장된다). */
  private clearIdentity(): void {
    this.recovery = undefined;
    this.reading = null;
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
    this.attachmentData.clear();
    this.lastImageSend = null;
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

  /** 자동화 중에는 다른 대화를 읽기 전용으로 보여 주고 실행 중인 기록은 유지한다. */
  async openConversation(id: string): Promise<boolean> {
    const store = this.deps.store;
    if (this.reading && id === this.conversationId && !this.busy) {
      this.returnToAutomation();
      return true;
    }
    if (store && this.automating && !this.busy) {
      if (id === this.conversationId) return true;
      // 실행 중인 세션은 그대로 둔다. 도구 결과·첨부·저장 대상이 읽고 있는 대화로 넘어가지 않는다.
      const other = new AgentChatSession(this.deps);
      const epoch = this.epoch;
      this.busy = true;
      try {
        const ok = await other.openConversation(id);
        if (epoch !== this.epoch) return false;
        runInAction(() => {
          if (ok) this.reading = other;
          this.storeMessage = other.storeMessage;
        });
        return ok;
      } finally {
        runInAction(() => { this.busy = false; });
      }
    }
    if (!store || this.running || this.busy) return false;
    runInAction(() => {
      this.busy = true;
      this.storeMessage = '';
    });
    try {
      let loaded: AgentChatConversationLoaded | null = null;
      try {
        await this.saveChain;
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
        fillUserCutPoints(saved.entries, saved.messages, saved.provider);
        for (const e of saved.entries) this.push(e);
        this.messages = saved.messages;
        this.usage = saved.usage;
        this.clearTurn();
        this.cost = saved.cost;
        this.costUnknown = saved.costUnknown;
        this.provider = saved.provider;
        this.model = saved.model;
        this.profileLabel = saved.profileLabel;
        this.resume = saved.resume;
        this.clearIdentity();
        this.conversationId = meta.id;
        this.recovery = saved.recovery;
        if (this.recovery) this.resume = null;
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

  /** 중간 저장은 도구 결과가 모두 있는 지점까지만 직렬화한다. */
  private snapshot(messageEnd?: number): AgentChatConversationSave | null {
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
      messages: messageEnd === undefined ? this.messages : this.messages.slice(0, messageEnd),
      recovery: this.recovery,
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

  // 대화를 바꾼 뒤에는 디스크의 최신 본문에서 같은 작업의 복구 칸만 교체한다.
  private updateRecovery(id: string, state: AutomationRecovery) {
    const store = this.deps.store;
    if (!store) return;
    const matches = (r?: AutomationRecovery) => r?.jobId === state.jobId && r?.usageKey === state.usageKey;
    if (this.conversationId === id && matches(this.recovery)) this.recovery = state;
    this.saveChain = this.saveChain.then(async () => {
      const loaded = await store.load(id);
      if (!loaded) return;
      const body = JSON.parse(loaded.payload);
      if (!matches(body.recovery)) return;
      body.recovery = state;
      const result = await store.save({
        ...loaded.meta, expectedUpdatedAt: loaded.meta.updatedAt, payload: JSON.stringify(body),
      });
      runInAction(() => {
        if (result.ok) {
          this.conversations = result.list;
          if (this.conversationId === id && matches(this.recovery)) this.recovery = state;
        } else if (result.reason !== 'invalid') this.storeMessage = AGENT_CHAT_TEXT.saveFailed(result.message);
      });
    }).catch(() => {
      runInAction(() => { this.storeMessage = AGENT_CHAT_TEXT.openFailed; });
    });
  }

  /** 저장을 차례로 건다(앞 저장이 끝난 뒤). 실패는 대화마다 한 번만 알린다. */
  private async queueSave(messageEnd?: number): Promise<boolean> {
    const store = this.deps.store;
    const input = this.snapshot(messageEnd);
    if (!store || !input) return false;
    let ok = false;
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
          ok = true;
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
    await this.saveChain;
    return ok;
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

  // ── 대화 되돌리기·갈라내기(2026-12-13) ──
  // 자르는 곳은 턴의 경계뿐이다(사용자 글의 앞) — 도구 호출과 그 결과가 짝을 잃지 않는다. 프로젝트에 한 편집은 건드리지 않는다
  // (편집 되돌리기는 턴마다의 「편집 되돌리기」가 따로 한다).

  /**
   * 그 줄에서 자를 곳. 사용자 글 = 그 글의 앞(글은 입력 상자로 돌아간다), 턴의 마지막 답 = 그 턴의 끝(다음 사용자 글의 앞, 없으면 대화 끝).
   * 턴 중간의 답·자리를 모르는 옛 줄·받는 중인 답은 null.
   */
  private cutPoint(key: number): { entryIndex: number; messageIndex: number; text?: string } | null {
    const i = this.entries.findIndex((e) => e.key === key);
    if (i < 0) return null;
    const entry = this.entries[i];
    const ok = (at: unknown): at is number => typeof at === 'number' && at >= 0 && at <= this.messages.length;
    if (entry.kind === 'user') return ok(entry.at) ? { entryIndex: i, messageIndex: entry.at, text: entry.text } : null;
    if (entry.kind !== 'assistant' || entry.streaming) return null;
    for (let j = i + 1; j < this.entries.length; j += 1) {
      const next = this.entries[j];
      if (next.kind === 'assistant' || next.kind === 'tool') return null;
      if (next.kind === 'user') return ok(next.at) ? { entryIndex: j, messageIndex: next.at } : null;
    }
    return { entryIndex: this.entries.length, messageIndex: this.messages.length };
  }

  /** 그 줄에 보일 대화 조작 — rewind = 대화 되돌리기(사용자 글만), branch = 새 대화로 갈라내기(저장 기능이 있을 때만). */
  conversationCutOf(key: number): { rewind: boolean; branch: boolean; kind: 'user' | 'answer' } | null {
    if (this.running || this.busy) return null;
    const point = this.cutPoint(key);
    if (!point) return null;
    const user = point.text !== undefined;
    const branch = this.canStore;
    if (!user && !branch) return null;
    return { rewind: user, branch, kind: user ? 'user' : 'answer' };
  }

  /** 자른다(동기). 잘려 나간 줄의 되돌리기 항목·그림 원본을 놓고, 잘려 나간 부분에 편집이 있었으면 다음 글 앞에 알림 줄을 붙인다. */
  private applyCut(point: { entryIndex: number; messageIndex: number }): { hadEdits: boolean } {
    const dropped = this.entries.slice(point.entryIndex);
    const hadEdits = dropped.some((e) => e.kind === 'turnUndo' || (e.kind === 'tool' && e.flag === 'edit'));
    const whole = point.entryIndex >= this.entries.length && point.messageIndex >= this.messages.length;
    for (const e of dropped) {
      if (e.kind === 'turnUndo') this.turnRefs.delete(e.key);
      if (e.kind === 'tool') this.toolImages.delete(e.callId);
    }
    this.epoch += 1;
    this.entries = this.entries.slice(0, point.entryIndex).filter((e) => !(e.kind === 'notice' && e.transient));
    this.messages = this.messages.slice(0, point.messageIndex);
    if (!whole) {
      this.resume = null;
      this.recovery = undefined;
    }
    this.progress = '';
    this.clearTurn();
    if (!whole) this.lastInput = 0;
    this.lastImageSend = null;
    if (hadEdits && !this.pendingNotes.includes(AGENT_CHAT_CUT_NOTE)) this.pendingNotes.push(AGENT_CHAT_CUT_NOTE);
    if (!this.entries.some((e) => e.kind === 'user')) this.title = '';
    return { hadEdits };
  }

  private putDraft(text: string | undefined): void {
    if (text === undefined) return;
    this.draft = text;
    this.draftStamp += 1;
  }

  /**
   * 대화 되돌리기 — 그 사용자 글을 보내기 전으로 이 대화를 자르고(뒤의 대화는 사라진다), 글을 입력 상자에 돌려놓는다.
   * 프로젝트에 한 편집은 그대로다. 저장된 대화도 같은 모습으로 덮어쓴다(남은 것이 없으면 다음 글을 보낼 때).
   */
  rewindConversation(key: number): boolean {
    if (this.running || this.busy) return false;
    const point = this.cutPoint(key);
    if (!point || point.text === undefined) return false;
    const { hadEdits } = this.applyCut(point);
    this.putDraft(point.text);
    this.push({ kind: 'notice', tone: 'info', text: AGENT_CHAT_TEXT.rewound(hadEdits), transient: true });
    this.queueSave();
    return true;
  }

  /**
   * 새 대화로 갈라내기 — 지금 대화는 저장된 채 목록에 남기고, 자른 곳까지를 새 대화(새 id)로 이어 간다. 사용자 글에서 가르면 그 글은
   * 입력 상자로 간다. 사용량·예상 비용은 새 대화에서 다시 센다. 저장 기능이 없으면 하지 않는다(원래 대화를 남길 곳이 없다).
   */
  async branchConversation(key: number): Promise<boolean> {
    if (!this.deps.store || this.running || this.busy) return false;
    if (!this.cutPoint(key)) return false;
    runInAction(() => {
      this.busy = true;
    });
    try {
      // 원래 대화를 지금 모습대로 저장해 둔다(턴이 끝날 때마다 저장하지만, 걸려 있는 저장이 끝나기를 기다린다)
      this.queueSave();
      await this.whenSaved();
      const point = this.cutPoint(key);
      if (!point) return false;
      // 새 대화에 남는 글에 붙인 이미지가 있으면 원본도 새 대화로 복사한다(원래 대화의 것은 그대로)
      const from = this.conversationId;
      const nextId = point.messageIndex > 0 ? (this.deps.newId ?? defaultConversationId)() : null;
      const keepsImages = this.entries.slice(0, point.entryIndex).some((e) => e.kind === 'user' && !!e.images?.length);
      if (from && nextId && keepsImages && this.deps.attachments) {
        try {
          await this.deps.attachments.copy(from, nextId);
        } catch {
          // 복사하지 못하면 새 대화에서 그 원본은 도구가 쓰지 못한다(미리보기는 남는다)
        }
        if (!this.cutPoint(key) || this.conversationId !== from) return false;
      }
      runInAction(() => {
        const title = this.title;
        const { hadEdits } = this.applyCut(point);
        this.clearTotals();
        this.longNoticed = false;
        this.saveFailedShown = false;
        if (this.messages.length && nextId) {
          this.conversationId = nextId;
          this.createdAt = (this.deps.now ?? Date.now)();
          this.title = agentChatBranchTitle(title);
        } else {
          // 첫 글에서 갈랐다 — 남는 것이 없으니 새 대화와 같다(저장 id 는 첫 글을 보낼 때)
          this.conversationId = null;
          this.createdAt = 0;
          this.title = '';
          this.mark = '';
        }
        this.putDraft(point.text);
        this.push({ kind: 'notice', tone: 'info', text: AGENT_CHAT_TEXT.branched(hadEdits), transient: true });
        this.queueSave();
      });
      return true;
    } finally {
      runInAction(() => {
        this.busy = false;
      });
    }
  }

  /** 글을 보내고 한 턴을 돈다. 도는 중이거나, 글도 붙인 이미지도 없으면 아무것도 안 한다. */
  async send(text: string, images: readonly ChatAttachmentInput[] = []): Promise<void> {
    const trimmed = text.trim();
    const attached = images.slice(0, AGENT_CHAT_ATTACHMENTS_PER_MESSAGE);
    if ((!trimmed && !attached.length) || this.running || this.busy || this.reading) return;
    await this.run(trimmed, attached);
  }

  /** 「계속」·「다시 시도」 — 새 글 없이 같은 기록으로 다시 돈다. */
  async resumeTurn(): Promise<void> {
    if (this.running || this.busy || this.reading || this.recovery || !this.resume) return;
    await this.run(null);
  }

  // ── 붙인 이미지(2026-12-13) ──

  /** 그 번호의 원본 — 지금 대화의 글에 붙어 있는 번호만(되돌려 사라진 글의 것은 주지 않는다). 없거나 읽지 못하면 null. */
  async readAttachment(n: number): Promise<AgentChatAttachmentLoaded | null> {
    if (!this.entries.some((e) => e.kind === 'user' && !!e.images?.some((image) => image.n === n))) return null;
    const held = this.attachmentData.get(n);
    if (held) return held;
    const id = this.conversationId;
    const store = this.deps.attachments;
    if (!id || !store) return null;
    try {
      return await store.load(id, n);
    } catch {
      return null;
    }
  }

  /** 원본을 보관소로 옮긴다 — 넣은 것은 메모리에서 내린다. 넣지 못한 것은 이 창이 떠 있는 동안 메모리에 남는다. */
  private async persistAttachments(numbers: readonly number[], live: () => boolean): Promise<void> {
    const store = this.deps.attachments;
    const id = this.conversationId;
    if (!store || !id) return;
    let failed = 0;
    for (const n of numbers) {
      const held = this.attachmentData.get(n);
      if (!held) continue;
      let ok = false;
      try {
        ok = await store.save({ conversationId: id, index: n, data: held.data });
      } catch {
        ok = false;
      }
      if (!live() || this.conversationId !== id) return;
      if (ok) this.attachmentData.delete(n);
      else failed += 1;
    }
    if (failed) runInAction(() => this.push({ kind: 'notice', tone: 'info', text: AGENT_CHAT_TEXT.attachKeepFailed, transient: true }));
  }

  /** 그림을 붙여 보낸 글이 실패로 끝났고, 그 글이 아직 기록의 마지막이다(제공자가 그림을 받지 않았을 수 있다). */
  get canDropImages(): boolean {
    const last = this.lastImageSend;
    return !this.running && !this.busy && this.resume === 'retry' && !!last && !!this.provider && this.messages.length === last.at + 1;
  }

  /** 「이미지를 빼고 다시 시도」 — 그 글을 글만 든 항목으로 바꿔 다시 돈다(원본은 그대로 있어 도구는 쓸 수 있다). */
  async retryWithoutImages(): Promise<void> {
    const last = this.lastImageSend;
    if (!this.canDropImages || !last || !this.provider) return;
    const text = last.parts.concat([AGENT_CHAT_ATTACH_DROPPED_NOTE(last.numbers)]).filter(Boolean).join('\n\n');
    this.messages[last.at] = userTextMessage(this.provider, text);
    this.lastImageSend = null;
    await this.run(null);
  }

  private push(entry: Record<string, unknown> & { kind: ChatEntry['kind'] }): void {
    this.entries.push({ key: this.nextKey++, ...entry } as ChatEntry);
  }

  private async run(userText: string | null, images: readonly ChatAttachmentInput[] = [], review?: AutomationRecovery): Promise<void> {
    runInAction(() => {
      this.running = true;
      this.resume = null;
      this.progress = '';
    });
    const abort = new AbortController();
    this.abort = abort;
    const epoch = this.epoch;
    const live = () => this.epoch === epoch;
    let safeEnd = this.messages.length;
    let tracked: AutomationRecovery | undefined;
    const checkpoint = async (state: AutomationRecovery) => {
      if (!live()) return false;
      // 중지와 예약 접수가 겹쳐도 실제 접수된 번호는 종료 시 기록한다.
      tracked = state;
      if (abort.signal.aborted) return false;
      runInAction(() => { this.recovery = state; });
      return this.queueSave(safeEnd);
    };
    const reviewTools = new Set(['image_view', 'scene_read', 'project_overview']);
    // 이 턴에서 쓰기 도구가 고친 일(되돌리기 항목이 있는 것 / 없는 것)
    const turnRefs: TurnUndoRef[] = [];
    let turnPlain = 0;
    let longHit = 0;
    // 이 대화가 부른 도구가 도는 동안의 일만 센다(같은 때 MCP 접속점으로 들어온 다른 에이전트의 편집을 섞지 않게)
    let toolDepth = 0;
    let automation: Awaited<ReturnType<NonNullable<AgentChatSessionDeps['automation']>>>;
    let answered = false;
    const runTool: AgentChatSessionDeps['runTool'] = async (name, args, signal) => {
      toolDepth += 1;
      try {
        if (review && (!reviewTools.has(name) || !this.deps.review?.(review))) {
          return { isError: true, content: [{ type: 'text', text: '복구 중에는 원래 프로젝트의 검수만 가능합니다.' }] };
        }
        return await (automation?.runTool ?? this.deps.runTool)(name, args, signal);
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
    let held = false;
    try {
      this.deps.keepAwake?.acquire();
      held = !!this.deps.keepAwake;
    } catch {
      held = false;
    }
    try {
      // 프로필·지시문을 기다리는 동안에도 시작 시점의 프로젝트를 지킨다.
      if (this.deps.automation) {
        automation = await this.deps.automation(abort.signal, text => {
          if (live()) runInAction(() => { this.progress = text; });
        }, checkpoint, () => abort.abort('project-changed'));
      }
      if (!live() || abort.signal.aborted) return;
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
          if (userText !== null || !this.turnUsage) {
            this.turnUsage = emptyUsage();
            this.turnCost = 0;
            this.turnCalls = 0;
          }
        }
        if (this.turnUsage) addUsage(this.turnUsage, u);
        this.turnCalls += 1;
        if (u.inputTokens + (u.cacheReadTokens ?? 0) + (u.cacheWriteTokens ?? 0) > 0) this.lastCallUsage = { ...u };
        const callInput = u.inputTokens + (u.cacheReadTokens ?? 0) + (u.cacheWriteTokens ?? 0);
        if (callInput > 0) this.lastInput = callInput;
        if (!this.longNoticed && callInput >= AGENT_CHAT_LONG_INPUT_TOKENS) {
          this.longNoticed = true;
          longHit = callInput;
        }
        // 제공자가 실제 비용을 실어 줬으면 합계는 그 값으로(가격을 몰라도 된다). 나눈 값은 가격을 알 때만 예상으로 더한다.
        const reported = u.reportedCost;
        if (!price) {
          if (reported !== undefined) {
            this.cost.total += reported;
            this.turnCost += reported;
          } else if (u.totalTokens > 0) this.costUnknown = true;
          return;
        }
        const c = estimateAgentChatCost(u, price);
        this.cost.total += reported ?? c.total;
        this.turnCost += reported ?? c.total;
        this.cost.input += c.input;
        this.cost.cacheRead += c.cacheRead;
        this.cost.cacheWrite += c.cacheWrite;
        this.cost.output += c.output;
      };
      if (!live() || abort.signal.aborted) return;
      const report = review && this.deps.review?.(review);
      if (review && (!report || p.provider !== this.provider || p.model !== this.model || !automation?.restore(review))) {
        runInAction(() => this.push({ kind: 'notice', tone: 'info', transient: true,
          text: '원래 프로젝트와 모델을 선택하고 생성이 끝난 뒤, 생성 창에서 자동화 모드를 직접 켜 주세요.' }));
        return;
      }
      const tools = review ? this.deps.tools().filter(t => reviewTools.has(t.name))
        : automation ? automation.tools(this.deps.tools()) : this.deps.tools();
      const system = (await this.deps.system()) + (automation && !review ? '\n\n' + automation.note : '');
      if (!live() || abort.signal.aborted) return;
      const mark = agentChatPromptMark(system, tools);
      let persist: number[] = [];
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
        this.automating = !!automation;
        if (userText !== null) this.recovery = undefined;
        this.profileLabel = `${p.name} · ${p.model}`;
        if (userText !== null) {
          if (!this.conversationId) {
            this.conversationId = (this.deps.newId ?? defaultConversationId)();
            this.createdAt = (this.deps.now ?? Date.now)();
            this.title = agentChatTitleOf(userText) || AGENT_CHAT_TEXT.imageTitle;
          } else if (!this.title) {
            // 첫 글 앞으로 되돌린 대화 — 새 첫 글로 제목을 다시 짓는다
            this.title = agentChatTitleOf(userText) || AGENT_CHAT_TEXT.imageTitle;
          }
          const notes = this.pendingNotes.splice(0);
          const at = this.messages.length;
          // 번호는 지금 남아 있는 글의 가장 큰 번호 다음부터(되돌려 사라진 글의 번호는 다시 쓴다 — 보관소의 옛 파일은 덮인다)
          let top = 0;
          for (const e of this.entries) if (e.kind === 'user') for (const image of e.images ?? []) top = Math.max(top, image.n);
          const numbers = images.map((_, i) => top + 1 + i).filter(isAgentChatAttachmentIndex);
          const attached = images.slice(0, numbers.length);
          attached.forEach((image, i) => this.attachmentData.set(numbers[i], image.original));
          this.push({
            kind: 'user',
            text: userText,
            at,
            ...(attached.length
              ? { images: attached.map((image, i) => ({ n: numbers[i], thumb: image.thumb, ...(image.name ? { name: image.name.slice(0, ATTACH_NAME_MAX) } : {}) })) }
              : {}),
          });
          const parts = [notes.join('\n'), userText];
          this.messages.push(
            userTextMessage(
              p.provider,
              parts.concat(attached.length ? [AGENT_CHAT_ATTACH_NOTE(numbers)] : []).filter(Boolean).join('\n\n'),
              attached.map((image) => image.model),
            ),
          );
          this.lastImageSend = attached.length ? { at, parts, numbers } : null;
          persist = numbers;
        }
      });
      if (persist.length) {
        await this.persistAttachments(persist, live);
        if (!live()) return;
      }
      safeEnd = this.messages.length;
      if (automation && !review && !(await checkpoint(automation.snapshot()))) {
        if (live()) runInAction(() => this.push({ kind: 'notice', tone: 'error', text: '진행 상황을 저장할 수 없어 자동화를 시작하지 않았습니다.' }));
        return;
      }
      if (report) this.messages.push(userTextMessage(p.provider, report.prompt));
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
        automationCheck: automation?.check,
        signal: abort.signal,
        onEvent: (e) => {
          if (!live()) return;
          // 도구 호출이 아직 결과와 짝을 이루지 않은 assistant 메시지는 중간 저장에 넣지 않는다.
          if (e.type === 'model_call') safeEnd = this.messages.length;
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
          answered = result.status === 'done' || (result.status === 'limit' && !review && !this.recovery?.jobId);
        });
      }
    } catch (e: any) {
      if (!live()) return;
      runInAction(() => {
        this.push({ kind: 'notice', tone: 'error', text: AGENT_CHAT_TEXT.error(e?.message || String(e)) });
        this.resume = this.recovery ? null : 'retry';
      });
    } finally {
      automation?.dispose();
      unsubscribe?.();
      if (live()) runInAction(() => {
        const id = this.conversationId;
        const tracking = id && tracked?.jobId
          ? automation?.follow?.(tracked, state => this.updateRecovery(id, state)) : undefined;
        if (answered && !tracking?.pending) this.recovery = undefined;
        else if (tracking) this.recovery = tracking.state;
        if (this.recovery) this.resume = null;
        this.running = false;
        this.progress = '';
        this.automating = false;
        if (abort.signal.reason === 'project-changed') {
          this.push({ kind: 'notice', tone: 'info', text: '프로젝트가 바뀌어 자동화를 멈췄습니다. 이미 시작된 생성은 생성 큐에서 확인하세요.' });
        }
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
      if (held) {
        try {
          this.deps.keepAwake?.release();
        } catch {
          // 놓기 실패는 대화와 무관
        }
      }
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
        if (result.error) {
          this.push({ kind: 'notice', tone: 'error', text: result.error });
          break;
        }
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
