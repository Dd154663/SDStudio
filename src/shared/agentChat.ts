// AI 에이전트 — 앱 안 대화(호출 기반)의 공용 계약: 제공자 종류·프로필·키 상태·전송 다리 IPC.
//
// 원칙(바꾸지 않는다):
// - API 키는 입력받는 즉시 main(PC)·네이티브(Android)로 넘겨 암호화해 두고, 렌더러로 되돌려 주지 않는다.
//   렌더러가 아는 것은 「등록됨 / 없음」뿐이다. 복호화한 값을 돌려주는 IPC·플러그인 메서드는 만들지 않는다.
//   (렌더러 → main 채널은 일곱: 상태·저장·삭제·선택·요청·취소·모델 목록. main → 렌더러는 스트리밍 조각 하나.)
// - 요청은 main·네이티브가 보낸다. 주소는 프로필에 저장된 baseUrl 로만 계산하고(렌더러가 주소를 주지 않는다),
//   인증 헤더는 다리가 붙인다. 렌더러가 넘긴 헤더 가운데 허용 목록에 없는 것은 버린다.
// - 키는 제공자 종류·주소와 한 묶음이다. 종류나 주소를 바꾸면 키는 지워지고 다시 입력해야 한다.
// - 끄는 스위치(shared/agentPreview.ts)로 꺼 두면 기능이 「없다」(상태 조회가 null).
// 순수 값·함수만 둔다(main·렌더러 공용).

import type { AgentChatPresetId } from './agentChatPresets';

/**
 * 요청 형식(요청·응답을 만드는 방식). 사용자가 고르는 「종류」(프리셋)는 shared/agentChatPresets.ts 에 따로 있다.
 * - anthropic: Claude Messages(`…/messages`)
 * - openai-compatible: Chat Completions(`…/chat/completions`) — 호환 서비스·로컬 서버의 공통분모
 * - openai-responses: OpenAI Responses(`…/responses`)
 * - vertex: Google Cloud Vertex AI(본문은 Gemini 전용 형식 그대로, 인증·주소만 다르다 — shared/agentChatVertex.ts)
 */
export type AgentChatProviderKind =
  | 'anthropic'
  | 'openai-compatible'
  | 'openai-responses'
  | 'gemini'
  | 'openrouter'
  | 'vertex';

export const AGENT_CHAT_PROVIDER_KINDS: readonly AgentChatProviderKind[] = [
  'anthropic',
  'openai-compatible',
  'openai-responses',
  'gemini',
  'openrouter',
  'vertex',
];

export function isAgentChatProviderKind(value: unknown): value is AgentChatProviderKind {
  return typeof value === 'string' && (AGENT_CHAT_PROVIDER_KINDS as readonly string[]).includes(value);
}

/** 형식별 기본 주소(형식을 직접 고를 때 채워 주는 값 — 사용자가 바꿀 수 있다). */
export const AGENT_CHAT_DEFAULT_BASE_URL: Record<AgentChatProviderKind, string> = {
  anthropic: 'https://api.anthropic.com/v1',
  'openai-compatible': 'https://api.openai.com/v1',
  'openai-responses': 'https://api.openai.com/v1',
  gemini: 'https://generativelanguage.googleapis.com/v1beta',
  openrouter: 'https://openrouter.ai/api/v1',
  // 프로필에 적히는 고정 값 — 실제 호스트는 위치로 다리가 계산한다
  vertex: 'https://aiplatform.googleapis.com/v1',
};

/** 형식별 기본 모델(빈 문자열 = 사용자가 직접 입력). */
export const AGENT_CHAT_DEFAULT_MODEL: Record<AgentChatProviderKind, string> = {
  anthropic: 'claude-opus-5-5',
  'openai-compatible': '',
  'openai-responses': 'gpt-6.3-astra',
  gemini: 'gemini-4-hydrogen',
  openrouter: '',
  vertex: 'gemini-4-hydrogen',
};

/** 대화를 보낼 경로(형식별). Gemini·Vertex 는 경로에 모델 이름이 들어가 여기에 없다(agentChatEndpoint·agentChatVertexEndpoint 가 따로 만든다). */
const AGENT_CHAT_PATH: Record<Exclude<AgentChatProviderKind, 'gemini' | 'vertex'>, string> = {
  anthropic: '/messages',
  'openai-compatible': '/chat/completions',
  'openai-responses': '/responses',
  // OpenRouter 는 Chat Completions 형식에 보정을 켠 것이다(경로는 같다)
  openrouter: '/chat/completions',
};

/**
 * 주소의 경로에 넣을 모델 이름(Gemini). 앞의 `models/` 는 한 번 떼고, 영문·숫자·`.`·`_`·`-` 만 받는다
 * (`/`·`:`·`?`·`#`·`%`·`..` 로 다른 경로·메서드를 가리키지 못하게). 맞지 않으면 null.
 */
export function agentChatModelPathName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const name = raw.trim().replace(/^models\//, '');
  if (!/^[A-Za-z0-9._-]{1,200}$/.test(name) || /^\.+$/.test(name)) return null;
  return name;
}

/** Claude 모델 고르기 목록(직접 입력도 받는다). */
export const AGENT_CHAT_CLAUDE_MODELS: readonly string[] = [
  'claude-opus-5-5',
  'claude-sonnet-5-5',
  'claude-haiku-5-5',
  'claude-fable-5-2',
];

export const AGENT_CHAT_MAX_PROFILES = 20;
export const AGENT_CHAT_NAME_MAX = 60;
export const AGENT_CHAT_MODEL_MAX = 200;
export const AGENT_CHAT_URL_MAX = 500;
export const AGENT_CHAT_KEY_MAX = 8192;
/** 요청 본문 상한(글자) — 이미지 결과가 base64 로 실리므로 넉넉히. */
export const AGENT_CHAT_BODY_MAX = 48 * 1024 * 1024;
/** 응답 본문 상한(바이트). */
export const AGENT_CHAT_RESPONSE_MAX = 16 * 1024 * 1024;
export const AGENT_CHAT_TIMEOUT_MS = 180_000;
export const AGENT_CHAT_TIMEOUT_MAX_MS = 600_000;

/** Claude 프롬프트 캐시의 보관 시간(쓰기 값: 5분 = 입력의 1.25배, 1시간 = 2배). */
export type AgentChatCacheTtl = '5m' | '1h';
export const AGENT_CHAT_CACHE_TTLS: readonly AgentChatCacheTtl[] = ['5m', '1h'];

/** 추론 강도. default = 싣지 않음(모델 기본). xhigh·max 는 Claude·OpenAI Responses 만(Chat Completions 에는 싣지 않는다). */
export type AgentChatEffort = 'default' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';
export const AGENT_CHAT_EFFORTS: readonly AgentChatEffort[] = ['default', 'low', 'medium', 'high', 'xhigh', 'max'];

/** Claude 의 thinking 칸. default = 싣지 않음(지금 모델은 기본으로 추론), adaptive = 명시해서 켬(옛 모델용). */
export type AgentChatThinking = 'default' | 'adaptive';

/** 가격 직접 입력($ / 100만 토큰). null = 내장 가격표(없으면 계산하지 않음). */
export interface AgentChatPriceOverride {
  input: number | null;
  output: number | null;
  cacheRead: number | null;
  cacheWrite: number | null;
}

/**
 * 프로필의 호출 상세 설정(비밀 아님 — 프로필 파일에 평문으로 둔다). 화면에서는 「고급」으로 접어 둔다.
 * null = 싣지 않음(제공자·모델 기본).
 */
export interface AgentChatProfileOptions {
  /** Claude 만 — 도구·안내문 캐시의 보관 시간 */
  cacheTtl: AgentChatCacheTtl;
  /** 답을 조각으로 받는다(끄면 한 번에) */
  stream: boolean;
  effort: AgentChatEffort;
  /** Claude 만 */
  thinking: AgentChatThinking;
  maxTokens: number | null;
  temperature: number | null;
  topP: number | null;
  /** Chat Completions 만 */
  frequencyPenalty: number | null;
  /** Chat Completions 만 */
  presencePenalty: number | null;
  /** 요청 본문에 합칠 JSON 객체 글('' = 없음). 대화·도구·안내문·모델·스트리밍 칸(AGENT_CHAT_EXTRA_BODY_RESERVED)은 덮지 못한다. */
  extraBody: string;
  price: AgentChatPriceOverride;
}

export const AGENT_CHAT_DEFAULT_OPTIONS: AgentChatProfileOptions = {
  cacheTtl: '5m',
  stream: true,
  effort: 'default',
  thinking: 'default',
  maxTokens: null,
  temperature: null,
  topP: null,
  frequencyPenalty: null,
  presencePenalty: null,
  extraBody: '',
  price: { input: null, output: null, cacheRead: null, cacheWrite: null },
};

export const AGENT_CHAT_MAX_TOKENS_MIN = 256;
export const AGENT_CHAT_MAX_TOKENS_MAX = 128_000;
export const AGENT_CHAT_EXTRA_BODY_MAX = 4000;
/** 추가 본문으로 덮을 수 없는 칸 — 모든 형식의 대화·도구·안내문·모델·스트리밍 칸 */
export const AGENT_CHAT_EXTRA_BODY_RESERVED: readonly string[] = [
  'model',
  'messages',
  'tools',
  'system',
  'stream',
  // OpenAI Responses
  'input',
  'instructions',
  // Gemini 전용 형식
  'contents',
  'systemInstruction',
];

function numberIn(raw: unknown, min: number, max: number, integer = false): number | null {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return null;
  if (raw < min || raw > max) return null;
  return integer ? Math.round(raw) : raw;
}

/** 추가 본문 글을 객체로(빈 글 = 빈 객체). JSON 객체가 아니면 null. 덮을 수 없는 칸은 뺀다. */
export function parseAgentChatExtraBody(text: unknown): Record<string, unknown> | null {
  if (typeof text !== 'string' || !text.trim()) return {};
  if (text.length > AGENT_CHAT_EXTRA_BODY_MAX) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
    if (!AGENT_CHAT_EXTRA_BODY_RESERVED.includes(k)) out[k] = v;
  }
  return out;
}

/** 옵션 정규화 — 모르는 값·범위 밖 값은 기본값으로(옛 파일·잘못된 입력에도 던지지 않는다). */
export function normalizeAgentChatOptions(raw: unknown): AgentChatProfileOptions {
  const d = AGENT_CHAT_DEFAULT_OPTIONS;
  const r = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const p = r.price && typeof r.price === 'object' && !Array.isArray(r.price) ? (r.price as Record<string, unknown>) : {};
  const extraBody = typeof r.extraBody === 'string' && parseAgentChatExtraBody(r.extraBody) !== null ? r.extraBody.trim() : '';
  return {
    cacheTtl: r.cacheTtl === '1h' ? '1h' : d.cacheTtl,
    stream: typeof r.stream === 'boolean' ? r.stream : d.stream,
    effort: AGENT_CHAT_EFFORTS.includes(r.effort as AgentChatEffort) ? (r.effort as AgentChatEffort) : d.effort,
    thinking: r.thinking === 'adaptive' ? 'adaptive' : d.thinking,
    maxTokens: numberIn(r.maxTokens, AGENT_CHAT_MAX_TOKENS_MIN, AGENT_CHAT_MAX_TOKENS_MAX, true),
    temperature: numberIn(r.temperature, 0, 2),
    topP: numberIn(r.topP, 0, 1),
    frequencyPenalty: numberIn(r.frequencyPenalty, -2, 2),
    presencePenalty: numberIn(r.presencePenalty, -2, 2),
    extraBody,
    price: {
      input: numberIn(p.input, 0, 10_000),
      output: numberIn(p.output, 0, 10_000),
      cacheRead: numberIn(p.cacheRead, 0, 10_000),
      cacheWrite: numberIn(p.cacheWrite, 0, 10_000),
    },
  };
}

/** 렌더러가 보는 프로필 — 키 값도 키의 일부도 없다. */
export interface AgentChatProfile {
  id: string;
  name: string;
  /** 요청 형식 */
  provider: AgentChatProviderKind;
  /** 사용자가 고른 종류(늘 형식·주소와 맞는 값 — resolveAgentChatPreset) */
  preset: AgentChatPresetId;
  baseUrl: string;
  model: string;
  hasKey: boolean;
  /** 호출 상세 설정(늘 정규화된 값) */
  options: AgentChatProfileOptions;
  /** Vertex AI 만 — 위치(늘 정규화된 값) */
  location?: string;
  /** Vertex AI 만 — 등록한 JSON 키의 프로젝트 ID(키가 없으면 빈 글). 키에서 화면으로 나오는 것은 이것뿐이다. */
  projectId?: string;
}

/**
 * 키를 어디에 두고 있는가.
 * - encrypted: OS 보안 저장소로 암호화해 디스크에 둠(앱을 다시 켜도 남는다)
 * - memory-only: 안전하게 암호화할 수 없어 실행 중에만 든다(앱을 끄면 키가 사라진다)
 */
export type AgentChatKeyStorage = 'encrypted' | 'memory-only';

// ── 지시문(전역 — 모든 프로필 공통) ──

/** 「추가 지시」 글자 수 상한 */
export const AGENT_CHAT_EXTRA_INSTRUCTIONS_MAX = 2000;
/** 안내문 전체를 고친 글의 글자 수 상한 */
export const AGENT_CHAT_CUSTOM_PROMPT_MAX = 20000;
/** customBase(기본 안내문 지문) 글자 수 상한 */
export const AGENT_CHAT_PROMPT_MARK_MAX = 64;

export interface AgentChatInstructions {
  /** 안내문 뒤에 붙는 「추가 지시」(빈 글 = 없음) */
  extra: string;
  /** 안내문 전체를 고친 글. null = 기본 안내문을 쓴다. */
  custom: string | null;
  /** custom 을 저장할 때의 기본 안내문 지문 — 앱 업데이트로 기본이 바뀌었는지 알리는 데만 쓴다(custom 이 null 이면 빈 글) */
  customBase: string;
}

export const AGENT_CHAT_DEFAULT_INSTRUCTIONS: AgentChatInstructions = Object.freeze({
  extra: '',
  custom: null,
  customBase: '',
}) as AgentChatInstructions;

/** 저장 파일 등 바깥에서 온 값을 지시문으로 — 글이 아니거나 상한을 넘는 칸은 기본값(잘라 쓰지 않는다). */
export function normalizeAgentChatInstructions(raw: unknown): AgentChatInstructions {
  const o = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const extra = typeof o.extra === 'string' && o.extra.length <= AGENT_CHAT_EXTRA_INSTRUCTIONS_MAX ? o.extra : '';
  const custom =
    typeof o.custom === 'string' && o.custom.trim() && o.custom.length <= AGENT_CHAT_CUSTOM_PROMPT_MAX ? o.custom : null;
  const customBase =
    custom !== null && typeof o.customBase === 'string' && o.customBase.length <= AGENT_CHAT_PROMPT_MARK_MAX
      ? o.customBase
      : '';
  return { extra, custom, customBase };
}

/**
 * 지시문 저장 입력 — 준 칸만 바꾼다(생략 = 그대로).
 * custom: null 또는 빈 글 = 기본 안내문으로 되돌린다(customBase 도 비운다).
 */
export interface AgentChatInstructionsInput {
  extra?: string;
  custom?: string | null;
  customBase?: string;
}

/**
 * 저장 입력을 지금 값에 적용한다. 받을 수 없는 값(글이 아님·상한 초과·모르는 칸)이 하나라도 있으면 null(아무것도 바꾸지 않음).
 */
export function applyAgentChatInstructionsInput(
  current: AgentChatInstructions,
  input: unknown,
): AgentChatInstructions | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const o = input as Record<string, unknown>;
  for (const key of Object.keys(o)) {
    if (key !== 'extra' && key !== 'custom' && key !== 'customBase') return null;
  }
  const next: AgentChatInstructions = { ...current };
  if ('extra' in o) {
    if (typeof o.extra !== 'string' || o.extra.length > AGENT_CHAT_EXTRA_INSTRUCTIONS_MAX) return null;
    next.extra = o.extra;
  }
  if ('custom' in o) {
    if (o.custom === null || (typeof o.custom === 'string' && !o.custom.trim())) {
      next.custom = null;
      next.customBase = '';
    } else {
      if (typeof o.custom !== 'string' || o.custom.length > AGENT_CHAT_CUSTOM_PROMPT_MAX) return null;
      const base = 'customBase' in o ? o.customBase : '';
      if (typeof base !== 'string' || base.length > AGENT_CHAT_PROMPT_MARK_MAX) return null;
      next.custom = o.custom;
      next.customBase = base;
    }
  } else if ('customBase' in o) {
    return null;
  }
  return next;
}

export interface AgentChatState {
  profiles: AgentChatProfile[];
  activeId: string | null;
  keyStorage: AgentChatKeyStorage;
  /** 지시문(늘 정규화된 값) */
  instructions: AgentChatInstructions;
}

// ── 대화 저장(userData/agent-chat-conversations — 데이터 루트 밖, 백업·동기화·내보내기에 넣지 않는다) ──

/** 저장해 두는 대화 수 상한 — 넘으면 오래 안 쓴 것부터 지운다(2026-12-13 사용자 결정) */
export const AGENT_CHAT_CONVERSATION_MAX = 20;
/** 대화 하나의 본문 크기 상한(UTF-8 바이트) — 넘으면 저장하지 않는다 */
export const AGENT_CHAT_CONVERSATION_BYTES_MAX = 64 * 1024 * 1024;
export const AGENT_CHAT_CONVERSATION_TITLE_MAX = 80;
/** userData 안 폴더 이름 */
export const AGENT_CHAT_CONVERSATION_DIR = 'agent-chat-conversations';

// ── 대화에 붙인 이미지(userData/agent-chat-attachments/<대화 id> — 대화 저장과 같이 데이터 루트 밖, 2026-12-13 사용자 결정) ──

/** userData 안 폴더 이름 */
export const AGENT_CHAT_ATTACHMENT_DIR = 'agent-chat-attachments';
/** 붙이는 이미지 한 장의 원본 크기 상한(도구의 이미지 상한 IMAGE_ATTACH_MAX_BYTES 와 같은 값) */
export const AGENT_CHAT_ATTACHMENT_BYTES_MAX = 20 * 1024 * 1024;
/** 글 하나에 붙일 수 있는 이미지 수 */
export const AGENT_CHAT_ATTACHMENTS_PER_MESSAGE = 8;
/** 대화 하나에서 쓰는 번호의 상한(1부터) */
export const AGENT_CHAT_ATTACHMENT_INDEX_MAX = 9999;
/** 붙일 수 있는 형식 */
export const AGENT_CHAT_ATTACHMENT_MIME_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;

/** 붙인 이미지의 번호 — 대화 안에서 1부터 */
export function isAgentChatAttachmentIndex(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= AGENT_CHAT_ATTACHMENT_INDEX_MAX;
}

/** 원본 한 장 보관 요청(data = base64). 형식은 main 이 바이트로 본다. */
export interface AgentChatAttachmentSave {
  conversationId: string;
  index: number;
  data: string;
}

/** 원본 한 장(data = base64) */
export interface AgentChatAttachmentLoaded {
  mimeType: string;
  data: string;
}

/** 대화 id — 파일 이름으로 쓰므로 소문자·숫자·붙임표만(8~64자, 첫 글자는 소문자나 숫자). */
export function isAgentChatConversationId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z0-9][a-z0-9-]{7,63}$/.test(value);
}

/** 목록에 보이는 것(파일 첫 줄의 머리) */
export interface AgentChatConversationMeta {
  id: string;
  title: string;
  createdAt: number;
  /** 마지막으로 저장한 시각(main 이 적는다) */
  updatedAt: number;
  provider: AgentChatProviderKind;
  model: string;
  profileName: string;
  /** 본문 크기(UTF-8 바이트) */
  bytes: number;
}

/** 저장 입력. payload = 렌더러가 만든 JSON 글(main 은 열어 보지 않는다 — 해석은 models/agentChat/chatSession). */
export interface AgentChatConversationSave {
  /** 늦게 도착한 작업 결과는 읽었던 대화가 그대로 남아 있을 때만 저장한다. */
  expectedUpdatedAt?: number;
  id: string;
  title: string;
  /** 새 대화일 때만 쓰인다(이미 있는 id 면 저장돼 있던 값을 지킨다) */
  createdAt: number;
  provider: AgentChatProviderKind;
  model: string;
  profileName: string;
  payload: string;
}

export interface AgentChatConversationLoaded {
  meta: AgentChatConversationMeta;
  payload: string;
}

export type AgentChatConversationSaveFailure = 'unavailable' | 'invalid' | 'too-large' | 'io';

export type AgentChatConversationSaveResult =
  | {
      ok: true;
      /** 저장 뒤의 목록(최근에 쓴 것부터) */
      list: AgentChatConversationMeta[];
      /** 상한을 넘어 이번에 지운 대화의 id */
      removed: string[];
    }
  | { ok: false; reason: AgentChatConversationSaveFailure; message: string };

/** 프로필 저장 입력. id 없음 = 새로 만들기. apiKey 는 이 호출에서만 평문으로 건너간다. */
export interface AgentChatProfileInput {
  id?: string;
  name: string;
  provider: AgentChatProviderKind;
  /** 고른 종류. 생략·형식이나 주소와 맞지 않는 값 = 형식·주소로 추정한다. */
  preset?: AgentChatPresetId;
  baseUrl: string;
  model: string;
  /** 주면 키를 등록·교체한다. 빈 문자열·생략 = 키를 건드리지 않는다. Vertex AI 는 서비스 계정 JSON 키의 글. */
  apiKey?: string;
  /** Vertex AI 만 — 위치. 생략 = 그대로 둔다(새 프로필이면 기본값). */
  location?: string;
  /** true = 등록된 키를 지운다(apiKey 와 함께 주면 apiKey 가 우선). */
  clearKey?: boolean;
  /** 호출 상세 설정. 생략 = 그대로 둔다(새 프로필이면 기본값). 주면 정규화해서 통째로 바꾼다. */
  options?: unknown;
}

export type AgentChatSaveFailure =
  | 'invalid-name'
  | 'invalid-provider'
  | 'invalid-url'
  | 'invalid-model'
  | 'invalid-key'
  | 'invalid-vertex-key'
  | 'invalid-location'
  | 'not-found'
  | 'limit';

export type AgentChatSaveResult =
  | {
      ok: true;
      state: AgentChatState;
      profileId: string;
      /** 종류·주소가 바뀌어 등록돼 있던 키를 지웠다(새 키를 함께 주지 않았을 때). */
      keyCleared: boolean;
    }
  | { ok: false; reason: AgentChatSaveFailure };

/** 전송 요청. 주소는 없다(프로필의 주소로만 간다). body = JSON 글. */
export interface AgentChatRequest {
  requestId: string;
  profileId: string;
  /** 허용 목록(AGENT_CHAT_ALLOWED_HEADERS)에 든 것만 실린다. 인증 헤더는 다리가 붙인다. */
  headers?: Record<string, string>;
  body: string;
  timeoutMs?: number;
  /**
   * true = 응답이 조각(text/event-stream)으로 오면 받는 대로 창에 넘긴다(AGENT_CHAT_CHANNEL.streamChunk).
   * 본문의 stream 칸은 렌더러가 넣는다 — 다리는 응답의 형식만 본다.
   */
  stream?: boolean;
}

/**
 * 모델 목록 요청. 주소는 (종류, baseUrl) 로 다리가 계산한다(`…/models`).
 * 키: apiKey 를 주면 그것(저장하지 않는다). 없으면 profileId 의 등록된 키 — **그 프로필의 종류·주소가
 * 요청의 것과 같을 때만**(키는 종류·주소에 묶여 있다). 그 밖에는 키 없이 보낸다.
 */
export interface AgentChatModelsRequest {
  requestId: string;
  provider: AgentChatProviderKind;
  baseUrl: string;
  profileId?: string;
  apiKey?: string;
}

/** main → 렌더러: 스트리밍 조각(받은 글 그대로 — SSE 해석은 렌더러의 제공자 코드가 한다). */
export interface AgentChatStreamChunk {
  requestId: string;
  text: string;
}

export type AgentChatRequestFailure =
  | 'unavailable'
  | 'no-profile'
  | 'invalid-request'
  | 'aborted'
  | 'timeout'
  | 'network'
  | 'too-large';

export type AgentChatResponse =
  | {
      ok: true;
      /** HTTP 상태(2xx 가 아니어도 ok: true — 본문과 함께 렌더러의 제공자 코드가 판정한다). */
      status: number;
      body: string;
      /** 응답의 Retry-After(초·날짜)를 ms 로 바꾼 값. 없으면 생략. */
      retryAfterMs?: number;
      /** true = 본문을 조각으로 이미 넘겼다(body 는 빈 글). 2xx 이고 text/event-stream 일 때만. */
      streamed?: boolean;
    }
  | { ok: false; reason: AgentChatRequestFailure; message: string };

/** 렌더러 ↔ main IPC 채널(preload Channels 에 등록). */
export const AGENT_CHAT_CHANNEL = {
  /** 렌더러 → main: 상태 조회 → AgentChatState | null(스위치 없음) */
  state: 'agent-chat-state',
  /** 렌더러 → main: 프로필 저장(AgentChatProfileInput) → AgentChatSaveResult | null */
  saveProfile: 'agent-chat-save-profile',
  /** 렌더러 → main: 프로필 삭제(id) → AgentChatState | null */
  deleteProfile: 'agent-chat-delete-profile',
  /** 렌더러 → main: 쓰는 프로필 고르기(id) → AgentChatState | null */
  setActive: 'agent-chat-set-active',
  /** 렌더러 → main: 제공자에 요청(AgentChatRequest) → AgentChatResponse */
  request: 'agent-chat-request',
  /** 렌더러 → main: 진행 중 요청 취소(requestId) */
  cancel: 'agent-chat-cancel',
  /** 렌더러 → main: 모델 목록(AgentChatModelsRequest) → AgentChatResponse(본문 = 제공자 응답 그대로) */
  models: 'agent-chat-models',
  /** main → 렌더러: 스트리밍 조각(AgentChatStreamChunk) — 요청을 보낸 창에만 */
  streamChunk: 'agent-chat-stream-chunk',
  /** 렌더러 → main: 지시문 저장(AgentChatInstructionsInput) → AgentChatState | null(스위치 없음·받을 수 없는 값·쓰기 실패) */
  saveInstructions: 'agent-chat-save-instructions',
  /** 렌더러 → main: 저장된 대화 목록 → AgentChatConversationMeta[] | null(스위치 없음). 최근에 쓴 것부터. */
  conversationList: 'agent-chat-conversation-list',
  /** 렌더러 → main: 대화 열기(id) → AgentChatConversationLoaded | null(없음·읽기 실패·스위치 없음) */
  conversationLoad: 'agent-chat-conversation-load',
  /** 렌더러 → main: 대화 저장(AgentChatConversationSave) → AgentChatConversationSaveResult */
  conversationSave: 'agent-chat-conversation-save',
  /** 렌더러 → main: 대화 지우기(id) → 지운 뒤의 목록 | null(스위치 없음·쓰기 실패) */
  conversationDelete: 'agent-chat-conversation-delete',
  /** 렌더러 → main: 붙인 이미지 원본 보관(AgentChatAttachmentSave) → boolean */
  attachmentSave: 'agent-chat-attachment-save',
  /** 렌더러 → main: 붙인 이미지 원본 읽기({ conversationId, index }) → AgentChatAttachmentLoaded | null */
  attachmentLoad: 'agent-chat-attachment-load',
  /** 렌더러 → main: 대화를 갈라낼 때 원본 복사({ from, to }) → boolean */
  attachmentCopy: 'agent-chat-attachment-copy',
} as const;

/** Anthropic 형식에서 다리가 직접 붙이는 버전 헤더 값(모델 목록 요청 — 대화 요청은 렌더러가 허용 헤더로 싣는다). */
export const AGENT_CHAT_ANTHROPIC_VERSION = '2023-06-01';

/** 렌더러가 실을 수 있는 헤더(소문자). 그 밖의 것은 다리가 버린다. */
export const AGENT_CHAT_ALLOWED_HEADERS: readonly string[] = ['anthropic-version', 'anthropic-beta'];

/** 허용 목록에 든 헤더만 남긴다(이름은 소문자로, 값은 한 줄 문자열만). */
export function filterAgentChatHeaders(headers: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!headers || typeof headers !== 'object' || Array.isArray(headers)) return out;
  for (const [rawName, rawValue] of Object.entries(headers as Record<string, unknown>)) {
    const name = rawName.trim().toLowerCase();
    if (!AGENT_CHAT_ALLOWED_HEADERS.includes(name)) continue;
    if (typeof rawValue !== 'string') continue;
    const value = rawValue.trim();
    if (!value || value.length > 200 || /[\r\n]/.test(value)) continue;
    out[name] = value;
  }
  return out;
}

/**
 * 주소 정규화 — http·https 만, 사용자 정보(아이디:비밀번호@)·쿼리·해시 없음, 끝의 `/` 는 뗀다.
 * 받을 수 없으면 null.
 */
export function normalizeAgentChatBaseUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const text = raw.trim();
  if (!text || text.length > AGENT_CHAT_URL_MAX) return null;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (url.username || url.password || url.search || url.hash) return null;
  if (!url.hostname) return null;
  const path = url.pathname.replace(/\/+$/, '');
  return `${url.protocol}//${url.host}${path}`;
}

/** 요청을 보낼 주소 — 프로필의 주소 + 종류별 경로(이미 그 경로로 끝나면 그대로). */
export function agentChatEndpoint(provider: Exclude<AgentChatProviderKind, 'gemini' | 'vertex'>, baseUrl: string): string;
export function agentChatEndpoint(
  provider: AgentChatProviderKind,
  baseUrl: string,
  target?: { model?: unknown; stream?: boolean },
): string | null;
export function agentChatEndpoint(
  provider: AgentChatProviderKind,
  baseUrl: string,
  target?: { model?: unknown; stream?: boolean },
): string | null {
  const root = baseUrl.replace(/\/+$/, '');
  // Vertex AI 의 주소는 프로젝트 ID·위치가 있어야 한다 — agentChatVertexEndpoint 로만 만든다
  if (provider === 'vertex') return null;
  if (provider === 'gemini') {
    // 모델 이름과 스트리밍 여부가 주소에 들어간다 — 둘 다 다리가 저장된 프로필과 요청의 stream 표시에서 얻는다
    const model = agentChatModelPathName(target?.model);
    if (!model) return null;
    return `${root}/models/${model}:${target?.stream ? 'streamGenerateContent?alt=sse' : 'generateContent'}`;
  }
  const suffix = AGENT_CHAT_PATH[provider] ?? AGENT_CHAT_PATH['openai-compatible'];
  return root.endsWith(suffix) ? root : `${root}${suffix}`;
}

/** 모델 목록을 물을 주소 — 프로필의 주소(대화 경로로 끝나면 떼고) + `/models`. */
export function agentChatModelsEndpoint(provider: AgentChatProviderKind, baseUrl: string): string {
  let root = baseUrl.replace(/\/+$/, '');
  if (provider === 'gemini' || provider === 'vertex') return `${root}/models?pageSize=1000`;
  const suffix = AGENT_CHAT_PATH[provider] ?? AGENT_CHAT_PATH['openai-compatible'];
  if (root.endsWith(suffix)) root = root.slice(0, -suffix.length);
  return provider === 'anthropic' ? `${root}/models?limit=1000` : `${root}/models`;
}

/** 종류별 인증 헤더(이름은 소문자). 키가 없으면 붙이지 않는다(키 없는 로컬 서버). */
export function agentChatAuthHeader(provider: AgentChatProviderKind, apiKey: string): [string, string] | null {
  if (!apiKey) return null;
  if (provider === 'anthropic') return ['x-api-key', apiKey];
  if (provider === 'gemini') return ['x-goog-api-key', apiKey];
  return ['authorization', `Bearer ${apiKey}`];
}

/** 키가 묶인 것(종류·주소)이 바뀌었는가 — 바뀌면 등록된 키를 지운다. */
export function agentChatKeyBindingChanged(
  before: Pick<AgentChatProfile, 'provider' | 'baseUrl'>,
  after: Pick<AgentChatProfile, 'provider' | 'baseUrl'>,
): boolean {
  return before.provider !== after.provider || before.baseUrl !== after.baseUrl;
}

/**
 * 오류 글에서 키 값을 가린다(제공자가 오류 본문에 키를 되풀이해 싣는 경우). 500자로 자른다.
 * 키 원문을 모르는 자리(렌더러)에서도 가려지도록 알려진 키 모양을 함께 가린다: `sk-…`(OpenAI·Anthropic·OpenRouter 등),
 * `AIza…`(Google), `xai-…`(xAI), `ya29.…`(Google 출입증), PEM 개인 키 덩어리.
 */
export function redactAgentChatMessage(message: string, apiKey?: string): string {
  let out = message;
  if (apiKey && apiKey.length >= 6) out = out.split(apiKey).join('[REDACTED]');
  out = out.replace(/(sk-[A-Za-z0-9_-]{8})[A-Za-z0-9_-]{8,}/g, '$1[REDACTED]');
  out = out.replace(/(AIza[A-Za-z0-9_-]{4})[A-Za-z0-9_-]{16,}/g, '$1[REDACTED]');
  out = out.replace(/(xai-[A-Za-z0-9_-]{4})[A-Za-z0-9_-]{12,}/g, '$1[REDACTED]');
  out = out.replace(/(ya29\.[A-Za-z0-9_-]{4})[A-Za-z0-9._-]{12,}/g, '$1[REDACTED]');
  out = out.replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g, '[REDACTED]');
  return out.length > 500 ? `${out.slice(0, 500)}…` : out;
}
