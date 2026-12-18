// AI 에이전트 A3 파트 1 — 권한 모드·작성 방식의 「값 정의」 단일 출처(2026-11-29). main·렌더러 공용 순수 파일.
//
// 여기에는 값 목록·처음 값·정규화만 둔다. 화면 문구(이름·설명)는 렌더러의 단일 출처에 그대로 있다:
//   권한 모드 = models/agent/agentPermission.ts `AGENT_MODE_INFO`, 작성 방식 = models/agent/promptStyleCheck.ts `PROMPT_STYLE_MODES`.
// 그 두 파일은 아래 값을 다시 내보낸다(바깥 이름·동작 불변).
//
// 저장: main 이 userData/agent-settings.json 에 { version, permissionMode, promptStyle, generationStart, generationScope,
// generationLimit } 를 쓴다(src/main/agent/settingsStore.ts — 생성 맡기기 세 칸은 2026-12-06 추가, 칸이 없는 옛 파일은 처음 값).
// 토큰 파일(agent-connection.json)과 섞지 않는다. config.json·백업·동기화에 넣지 않는다. 바꾸는 길은 설정 화면 IPC 하나뿐 —
// MCP 도구·접속점·중계기로는 바꿀 수 없다.

// ── 권한 모드 ──

export type AgentPermissionMode = 'plan' | 'confirm' | 'edit-auto' | 'auto' | 'bypass';
export const AGENT_PERMISSION_MODES: readonly AgentPermissionMode[] = ['plan', 'confirm', 'edit-auto', 'auto', 'bypass'];
/**
 * 지금 고를 수 있는 모드 — auto 는 삭제 도구(delete — 덩어리 1 파트 1-3, 2026-12-02)와 함께 열었다(생성은 뒤 묶음).
 * confirm(편집마다 SDStudio 창에서 묻기)은 **지금은** 고를 수 없다(2026-11-30 사용자 결정 — 지운 것이 아니라 꺼 둔 것):
 *   · MCP 로 연결한 도구(Claude 등)는 자기 권한 설정으로 건별 허용·거부를 한다 — 양쪽에서 같은 승인을 두 번 받게 하지 않는다.
 *   · 나중에 SDStudio 안에서 API 를 물려 에이전트를 직접 돌리게 되면(앱 안 대화) 건별 승인을 앱이 맡아야 하므로,
 *     **그 연결에서만 고를 수 있는 모드로 다시 연다.** 그때 이 목록은 연결 종류(MCP / 앱 안 API)별로 갈라진다.
 * 확인 창 장치(판정표의 ask·confirmThenRun·확인 창·취소)는 그대로 남아 있고 테스트가 지킨다.
 * 판정표의 edit-auto 는 삭제·Anlas 를 「묻기」로 둔다 — **MCP 연결에서는 그 「묻기」를 거부로 읽는다**(연결 종류 — 아래
 * AgentConnectionKind, 판정은 models/agent/agentPermission.ts agentModeDecision). 앱 안 연결(나중)에서는 같은 표가 확인 창으로 간다.
 */
export const AGENT_SELECTABLE_PERMISSION_MODES: readonly AgentPermissionMode[] = ['plan', 'edit-auto', 'auto', 'bypass'];

/**
 * 「권한 무시」(bypass — 2026-12-13 사용자 결정): 판정표는 auto 와 같고, 더해서 「사람이 일하는 중」이라는 사유(입력 칸의 커서·열린 편집 창·
 * 캐릭터 프리셋 관리 창·프로젝트 전환 때의 입력 중)를 기다리지 않는다(실행 쪽 models/agent/agentHumanIgnore.ts).
 * 풀지 않는 것: 닫힌 작업·미러·잠금·바쁨·개정 번호 대조·삭제 종류의 사람 충돌·확인 창과 진행 창·순차 생성과 사이클 생성·생성 맡기기.
 * **저장하지 않는다** — 파일에는 auto 로 적고(persistedAgentSettings), 읽을 때도 auto 로 내린다. 앱을 다시 켜면 「전체 허용」이다.
 */
export const AGENT_BYPASS_PERMISSION_MODE: AgentPermissionMode = 'bypass';

/** 삭제·생성 시작까지 바로 하는 모드(auto·bypass)인가 — 「생성 맡기기」 스위치가 동작하는 모드 */
export function isAgentFullPermissionMode(mode: unknown): boolean {
  return mode === 'auto' || mode === 'bypass';
}

/** 사람이 일하는 중이라는 사유를 기다리지 않는 모드인가 */
export function agentModeIgnoresHuman(mode: unknown): boolean {
  return mode === 'bypass';
}
export const DEFAULT_AGENT_PERMISSION_MODE: AgentPermissionMode = 'edit-auto';

export function isAgentPermissionMode(value: unknown): value is AgentPermissionMode {
  return typeof value === 'string' && (AGENT_PERMISSION_MODES as readonly string[]).includes(value);
}

// ── 연결 종류(덩어리 1 파트 1-3) ──

/**
 * 도구 호출이 들어온 연결. mcp = 외부 도구(Claude 등)가 MCP 로 붙음 — 그 도구가 건별 승인을 하므로 SDStudio 는 다시 묻지 않는다
 * (판정의 「묻기」 = 거부). in-app = 앱 안 대화(나중) — 건별 승인을 SDStudio 가 맡는다(「묻기」 = 확인 창).
 * 값은 main 이 도구 호출을 창에 넘길 때 요청의 context 에 싣는다(MCP 요청 내용으로 바꿀 수 없는 칸).
 */
export type AgentConnectionKind = 'mcp' | 'in-app';
export const AGENT_CONNECTION_KINDS: readonly AgentConnectionKind[] = ['mcp', 'in-app'];

/** 바깥에서 온 값을 연결 종류로 — 모르는 값·없음은 undefined(판정은 연결 종류가 없던 때와 같다). */
export function normalizeAgentConnectionKind(value: unknown): AgentConnectionKind | undefined {
  return value === 'mcp' || value === 'in-app' ? value : undefined;
}

/**
 * 저장값 등 바깥에서 온 값을 모드로. 지금 고를 수 없는 값(알 수 없는 값)은 처음 값으로 되돌린다
 * — 손으로 고친 파일로 열지 않은 모드가 켜지지 않게.
 */
export function normalizeAgentPermissionMode(value: unknown): AgentPermissionMode {
  // 예전에 「확인」을 골라 둔 저장값은 더 조심스러운 쪽(계획)으로 읽는다 — 묻지 않고 고치는 쪽으로 풀리지 않게.
  if (value === 'confirm') return 'plan';
  return typeof value === 'string' && (AGENT_SELECTABLE_PERMISSION_MODES as readonly string[]).includes(value)
    ? (value as AgentPermissionMode)
    : DEFAULT_AGENT_PERMISSION_MODE;
}

/**
 * 실행 쪽(다리)이 요청의 context 에서 받는 모드 — 판정표에 있는 네 모드는 그대로, 모르는 값은 처음 값.
 * confirm 은 화면·저장에서는 고를 수 없지만(위) 실행 쪽 장치는 살아 있다: main 은 정규화한 설정값만 싣기 때문에
 * 앱에서는 confirm 이 오지 않고, 온다 해도 「묻는」 쪽이라 안전하다(확인 창 장치의 테스트가 이 길을 쓴다).
 */
export function runtimeAgentPermissionMode(value: unknown): AgentPermissionMode {
  return value === 'plan' || value === 'confirm' || value === 'edit-auto' || value === 'auto' || value === 'bypass'
    ? value
    : DEFAULT_AGENT_PERMISSION_MODE;
}

// ── 프롬프트 작성 방식 ──

export type PromptStyleMode = 'natural' | 'guided' | 'strict';
/** 순서 = 느슨함 → 엄격함(화면 목록 PROMPT_STYLE_MODES 와 같은 순서). */
export const PROMPT_STYLE_MODE_VALUES: readonly PromptStyleMode[] = ['natural', 'guided', 'strict'];
export const DEFAULT_PROMPT_STYLE_MODE: PromptStyleMode = 'guided';

export function isPromptStyleMode(v: unknown): v is PromptStyleMode {
  return typeof v === 'string' && (PROMPT_STYLE_MODE_VALUES as readonly string[]).includes(v);
}

/** 저장값 등 알 수 없는 값을 방식으로 — 아니면 기본값. */
export function normalizePromptStyleMode(v: unknown): PromptStyleMode {
  return isPromptStyleMode(v) ? v : DEFAULT_PROMPT_STYLE_MODE;
}

// ── 생성 맡기기(시작 도구 묶음 파트 2, 2026-12-06) ──
//
// 에이전트가 자기가 넣은 예약의 생성을 직접 시작·정지할 수 있게 하는 스위치와 그 범위·한도. 사람이 설정 화면에서만 바꾼다.
// 스위치는 권한 모드 「자동」에서만 동작한다(판정은 실행 쪽). 화면 문구는 렌더러 ConfigAgentTab 의 AGENT_SECTION_TEXT 에 있다.

/**
 * 에이전트가 넣고 사람이 승인하지 않은 예약에 적용하는 Anlas 범위(부스트 「참여 범위」와 같은 이름 — boostMode.BOOST_SCOPE_LABEL).
 * free = 무료 할당만(처음 값) / purchased = 추가 충전 할당까지 / anlas = Anlas 까지.
 */
export type AgentGenerationScope = 'free' | 'purchased' | 'anlas';
export const AGENT_GENERATION_SCOPES: readonly AgentGenerationScope[] = ['free', 'purchased', 'anlas'];
export const DEFAULT_AGENT_GENERATION_SCOPE: AgentGenerationScope = 'free';
/** 에이전트가 시작한 생성의 장수 한도 처음 값(앱을 켠 동안 누적). 0 = 한도 없음. */
export const AGENT_GENERATION_LIMIT_DEFAULT = 500;
/** 한도로 받는 가장 큰 값(0 을 빼면 1 ~ 이것). */
export const AGENT_GENERATION_LIMIT_MAX = 100000;

export function isAgentGenerationScope(v: unknown): v is AgentGenerationScope {
  return typeof v === 'string' && (AGENT_GENERATION_SCOPES as readonly string[]).includes(v);
}

/** 모르는 값·없음 = free(가장 보수적인 범위). */
export function normalizeAgentGenerationScope(v: unknown): AgentGenerationScope {
  return isAgentGenerationScope(v) ? v : DEFAULT_AGENT_GENERATION_SCOPE;
}

/** 한도로 받을 수 있는 값인가 — 정수 0(없음) 또는 1 ~ AGENT_GENERATION_LIMIT_MAX. 문자열·소수·음수는 아니다. */
export function isAgentGenerationLimit(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= AGENT_GENERATION_LIMIT_MAX;
}

/** 받을 수 없는 값은 처음 값(500) — 손으로 고친 파일로 한도가 풀리지 않게. */
export function normalizeAgentGenerationLimit(v: unknown): number {
  return isAgentGenerationLimit(v) ? v : AGENT_GENERATION_LIMIT_DEFAULT;
}

/** 실행 쪽(요청의 context)으로 넘기는 생성 맡기기 값 — main 이 정규화한 설정에서 채운다. */
export interface AgentGenerationContext {
  start: boolean;
  scope: AgentGenerationScope;
  limit: number;
  automationId?: number;
}

/** 바깥에서 온 값(요청의 context 칸)을 생성 맡기기 값으로 — 객체가 아니면 undefined, 칸마다 정규화(start 는 true 일 때만 켜짐). */
export function normalizeAgentGenerationContext(v: unknown): AgentGenerationContext | undefined {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
  const g = v as Record<string, unknown>;
  return {
    start: g.start === true,
    scope: normalizeAgentGenerationScope(g.scope),
    limit: normalizeAgentGenerationLimit(g.limit),
    ...(typeof g.automationId === 'number' && Number.isSafeInteger(g.automationId) && g.automationId > 0
      ? { automationId: g.automationId } : {}),
  };
}

// ── 프로젝트 열람 범위(2026-12-13 사용자 결정) ──
//
// 에이전트가 볼 수 있는 프로젝트의 범위. 사람이 설정 화면에서만 바꾼다(에이전트는 못 바꾼다). 두 입구(MCP 연결·앱 안 대화) 공통이고,
// 권한 모드와 따로 본다(「권한 무시」도 이 범위를 넘지 못한다). 판정은 렌더러 models/agent/agentProjectScope.ts 한 곳.
//   all = 제한 없음(처음 값) / folder = 지금 프로젝트가 속한 최상위 폴더 묶음 안만(폴더에 없으면 그 프로젝트 하나) /
//   project = 지금 열린 프로젝트 하나만. folder·project 는 프로젝트를 열지 않은 상태면 아무 프로젝트도 볼 수 없다.
export type AgentProjectScope = 'all' | 'folder' | 'project';
export const AGENT_PROJECT_SCOPES: readonly AgentProjectScope[] = ['all', 'folder', 'project'];
export const DEFAULT_AGENT_PROJECT_SCOPE: AgentProjectScope = 'all';
export function isAgentProjectScope(v: unknown): v is AgentProjectScope {
  return typeof v === 'string' && (AGENT_PROJECT_SCOPES as readonly string[]).includes(v);
}
/** 모르는 값(옛 파일·옛 요청 포함)은 처음 값(전체). */
export function normalizeAgentProjectScope(v: unknown): AgentProjectScope {
  return isAgentProjectScope(v) ? v : DEFAULT_AGENT_PROJECT_SCOPE;
}

// ── 저장되는 설정 ──

/** userData 안 파일 이름(데이터 루트 밖). */
export const AGENT_SETTINGS_FILE = 'agent-settings.json';

export interface AgentSettings {
  /** 전역 자동화 1회 식별자. 메모리 전용이며 설정 파일·도구 인자로 받지 않는다. */
  automationId?: number;
  automationScope?: AgentGenerationScope;
  automationLimit?: number;
  permissionMode: AgentPermissionMode;
  promptStyle: PromptStyleMode;
  /** 에이전트가 생성을 시작·정지할 수 있게 하기(처음 값 false) */
  generationStart: boolean;
  /** 에이전트가 넣은 예약의 Anlas 범위(처음 값 free) */
  generationScope: AgentGenerationScope;
  /** 에이전트가 시작한 생성의 장수 한도(정수, 처음 값 500, 0 = 없음) */
  generationLimit: number;
  /** 에이전트의 프로젝트 열람 범위(처음 값 all) */
  projectScope: AgentProjectScope;
}

export const DEFAULT_AGENT_SETTINGS: AgentSettings = Object.freeze({
  permissionMode: DEFAULT_AGENT_PERMISSION_MODE,
  promptStyle: DEFAULT_PROMPT_STYLE_MODE,
  generationStart: false,
  generationScope: DEFAULT_AGENT_GENERATION_SCOPE,
  generationLimit: AGENT_GENERATION_LIMIT_DEFAULT,
  projectScope: DEFAULT_AGENT_PROJECT_SCOPE,
}) as AgentSettings;

/** 파일에 적는(그리고 파일에서 읽어 쓰는) 모양 — 「권한 무시」는 저장하지 않고 auto 로 내린다(앱을 다시 켜면 「전체 허용」). */
export function persistedAgentSettings(settings: AgentSettings): AgentSettings {
  if (settings.automationId !== undefined) {
    settings = { ...settings };
    delete settings.automationId;
  }
  return agentModeIgnoresHuman(settings.permissionMode) ? { ...settings, permissionMode: 'auto' } : settings;
}

export function effectiveAgentPermission(settings: AgentSettings): AgentPermissionMode {
  return settings.automationId ? AGENT_BYPASS_PERMISSION_MODE : settings.permissionMode;
}

/** 설정에서 실행 쪽으로 넘길 값(main getContext). */
export function agentGenerationContextOf(settings: AgentSettings): AgentGenerationContext {
  if (settings.automationId) {
    return {
      start: true, automationId: settings.automationId,
      scope: normalizeAgentGenerationScope(settings.automationScope),
      limit: normalizeAgentGenerationLimit(settings.automationLimit),
    };
  }
  return { start: settings.generationStart, scope: settings.generationScope, limit: settings.generationLimit };
}

/** 바꿀 칸만 담는다(설정 화면 → main). */
export type AgentSettingsPatch = Partial<Omit<AgentSettings, 'automationId'>> & { automationEnabled?: boolean };

/**
 * 바깥에서 온 값(저장 파일 등)을 설정으로 — 칸마다 정규화, 객체가 아니면 처음 값.
 * 생성 맡기기 칸이 없는 옛 파일은 처음 값(꺼짐·free·500)으로 읽는다. generationStart 는 true 일 때만 켜짐.
 */
export function normalizeAgentSettings(raw: unknown): AgentSettings {
  const o = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  return {
    permissionMode: normalizeAgentPermissionMode(o.permissionMode),
    promptStyle: normalizePromptStyleMode(o.promptStyle),
    generationStart: o.generationStart === true,
    generationScope: normalizeAgentGenerationScope(o.generationScope),
    generationLimit: normalizeAgentGenerationLimit(o.generationLimit),
    ...(isAgentGenerationScope(o.automationScope) ? { automationScope: o.automationScope } : {}),
    ...(isAgentGenerationLimit(o.automationLimit) ? { automationLimit: o.automationLimit } : {}),
    projectScope: normalizeAgentProjectScope(o.projectScope),
  };
}

/**
 * 저장된 JSON 을 해석한다. JSON 이 아니거나 객체가 아니면 corrupted=true 와 처음 값, 칸마다 모르는 값은 처음 값.
 * PC(main settingsStore)와 Android(플러그인 전용 폴더)가 같은 함수로 읽는다.
 */
export function decodeAgentSettings(text: string): { settings: AgentSettings; corrupted: boolean } {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { settings: { ...DEFAULT_AGENT_SETTINGS }, corrupted: true };
  }
  if (!json || typeof json !== 'object' || Array.isArray(json)) {
    return { settings: { ...DEFAULT_AGENT_SETTINGS }, corrupted: true };
  }
  // 「권한 무시」는 저장하지 않는 값이다 — 손으로 고친 파일에 있어도 auto 로 내려 읽는다(아래 비교에서 깨짐으로 잡힌다)
  const settings = persistedAgentSettings(normalizeAgentSettings(json));
  const raw = json as Record<string, unknown>;
  // 생성 맡기기 세 칸(2026-12-06 추가)은 칸이 없으면 옛 파일 — 처음 값으로 읽되 깨짐으로 보지 않는다. 있는데 틀리면 깨짐.
  const laterKeyBad = (['generationStart', 'generationScope', 'generationLimit', 'projectScope', 'automationScope', 'automationLimit'] as const).some(
    (k) => k in raw && raw[k] !== settings[k],
  );
  const corrupted =
    raw.permissionMode !== settings.permissionMode || raw.promptStyle !== settings.promptStyle || laterKeyBad;
  return { settings, corrupted };
}

/** 파일에 적는 글 — 「권한 무시」는 auto 로 적는다(메모리 값은 부르는 쪽이 그대로 든다 — 앱을 다시 켜면 「전체 허용」). */
export function encodeAgentSettings(settings: AgentSettings): string {
  const clean = persistedAgentSettings(normalizeAgentSettings(settings));
  // version 은 1 그대로 — 칸을 더하기만 했다(옛 앱은 모르는 칸을 무시하고 두 칸만 읽는다).
  return JSON.stringify({
    version: 1,
    permissionMode: clean.permissionMode,
    promptStyle: clean.promptStyle,
    generationStart: clean.generationStart,
    generationScope: clean.generationScope,
    generationLimit: clean.generationLimit,
    automationScope: clean.automationScope,
    automationLimit: clean.automationLimit,
    projectScope: clean.projectScope,
  });
}

/** 변경 요청(patch)이 받는 칸. */
const AGENT_SETTINGS_PATCH_KEYS: readonly string[] = [
  'automationEnabled',
  'automationScope',
  'automationLimit',
  'permissionMode',
  'promptStyle',
  'generationStart',
  'generationScope',
  'generationLimit',
  'projectScope',
];

let automationSequence = 0;

/**
 * 변경 요청을 검사해 새 설정을 만든다. 모르는 칸·고를 수 없는 값(confirm 포함)이 하나라도 있으면 null(아무것도 바꾸지 않음).
 * 생성 맡기기 칸: generationStart 는 boolean, generationScope 는 셋 중 하나, generationLimit 은 정수 0 ~ 100000 만.
 */
export function applyAgentSettingsPatch(current: AgentSettings, patch: unknown): AgentSettings | null {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return null;
  const p = patch as Record<string, unknown>;
  const keys = Object.keys(p);
  if (keys.length === 0 || keys.some((k) => !AGENT_SETTINGS_PATCH_KEYS.includes(k))) return null;
  const next: AgentSettings = { ...current };
  if ('automationEnabled' in p) {
    if (typeof p.automationEnabled !== 'boolean') return null;
    if (!p.automationEnabled) {
      if (keys.length !== 1) return null;
      delete next.automationId;
      return next;
    }
    // 확인 창에서 본 두 값을 한 번에 받는다. 중복 시작으로 장수 한도를 초기화할 수 없다.
    if (current.automationId || keys.length !== 3 ||
        !isAgentGenerationScope(p.automationScope) || !isAgentGenerationLimit(p.automationLimit)) return null;
    return { ...current, automationId: ++automationSequence, automationScope: p.automationScope, automationLimit: p.automationLimit };
  }
  if ('automationScope' in p || 'automationLimit' in p) return null;
  if (current.automationId && keys.some(k => k === 'permissionMode' || k.startsWith('generation'))) return null;
  if ('permissionMode' in p) {
    if (!(AGENT_SELECTABLE_PERMISSION_MODES as readonly unknown[]).includes(p.permissionMode)) return null;
    next.permissionMode = p.permissionMode as AgentPermissionMode;
  }
  if ('promptStyle' in p) {
    if (!isPromptStyleMode(p.promptStyle)) return null;
    next.promptStyle = p.promptStyle;
  }
  if ('generationStart' in p) {
    if (typeof p.generationStart !== 'boolean') return null;
    next.generationStart = p.generationStart;
  }
  if ('generationScope' in p) {
    if (!isAgentGenerationScope(p.generationScope)) return null;
    next.generationScope = p.generationScope;
  }
  if ('generationLimit' in p) {
    if (!isAgentGenerationLimit(p.generationLimit)) return null;
    next.generationLimit = p.generationLimit;
  }
  if ('projectScope' in p) {
    if (!isAgentProjectScope(p.projectScope)) return null;
    next.projectScope = p.projectScope;
  }
  return next;
}
