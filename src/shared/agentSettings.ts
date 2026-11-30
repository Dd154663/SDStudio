// AI 에이전트 A3 파트 1 — 권한 모드·작성 방식의 「값 정의」 단일 출처(2026-11-29). main·렌더러 공용 순수 파일.
//
// 여기에는 값 목록·처음 값·정규화만 둔다. 화면 문구(이름·설명)는 렌더러의 단일 출처에 그대로 있다:
//   권한 모드 = models/agent/agentPermission.ts `AGENT_MODE_INFO`, 작성 방식 = models/agent/promptStyleCheck.ts `PROMPT_STYLE_MODES`.
// 그 두 파일은 아래 값을 다시 내보낸다(바깥 이름·동작 불변).
//
// 저장: main 이 userData/agent-settings.json 에 { version, permissionMode, promptStyle } 를 쓴다(src/main/agent/settingsStore.ts).
// 토큰 파일(agent-connection.json)과 섞지 않는다. config.json·백업·동기화에 넣지 않는다. 바꾸는 길은 설정 화면 IPC 하나뿐 —
// MCP 도구·접속점·중계기로는 바꿀 수 없다.

// ── 권한 모드 ──

export type AgentPermissionMode = 'plan' | 'confirm' | 'edit-auto' | 'auto';
export const AGENT_PERMISSION_MODES: readonly AgentPermissionMode[] = ['plan', 'confirm', 'edit-auto', 'auto'];
/** 지금 고를 수 있는 모드 — auto 는 삭제·생성 도구가 생길 때 연다. */
export const AGENT_SELECTABLE_PERMISSION_MODES: readonly AgentPermissionMode[] = ['plan', 'confirm', 'edit-auto'];
export const DEFAULT_AGENT_PERMISSION_MODE: AgentPermissionMode = 'edit-auto';

export function isAgentPermissionMode(value: unknown): value is AgentPermissionMode {
  return typeof value === 'string' && (AGENT_PERMISSION_MODES as readonly string[]).includes(value);
}

/**
 * 저장값 등 바깥에서 온 값을 모드로. 지금 고를 수 없는 값(알 수 없는 값, 아직 닫힌 auto)은 처음 값으로 되돌린다
 * — 손으로 고친 파일로 아직 열지 않은 모드가 켜지지 않게.
 */
export function normalizeAgentPermissionMode(value: unknown): AgentPermissionMode {
  return typeof value === 'string' && (AGENT_SELECTABLE_PERMISSION_MODES as readonly string[]).includes(value)
    ? (value as AgentPermissionMode)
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

// ── 저장되는 설정 ──

/** userData 안 파일 이름(데이터 루트 밖). */
export const AGENT_SETTINGS_FILE = 'agent-settings.json';

export interface AgentSettings {
  permissionMode: AgentPermissionMode;
  promptStyle: PromptStyleMode;
}

export const DEFAULT_AGENT_SETTINGS: AgentSettings = Object.freeze({
  permissionMode: DEFAULT_AGENT_PERMISSION_MODE,
  promptStyle: DEFAULT_PROMPT_STYLE_MODE,
}) as AgentSettings;

/** 바꿀 칸만 담는다(설정 화면 → main). */
export type AgentSettingsPatch = Partial<AgentSettings>;

/** 바깥에서 온 값(저장 파일 등)을 설정으로 — 칸마다 정규화, 객체가 아니면 처음 값. */
export function normalizeAgentSettings(raw: unknown): AgentSettings {
  const o = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  return {
    permissionMode: normalizeAgentPermissionMode(o.permissionMode),
    promptStyle: normalizePromptStyleMode(o.promptStyle),
  };
}

/**
 * 변경 요청을 검사해 새 설정을 만든다. 모르는 칸·고를 수 없는 값(auto 포함)이 하나라도 있으면 null(아무것도 바꾸지 않음).
 */
export function applyAgentSettingsPatch(current: AgentSettings, patch: unknown): AgentSettings | null {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return null;
  const p = patch as Record<string, unknown>;
  const keys = Object.keys(p);
  if (keys.length === 0 || keys.some((k) => k !== 'permissionMode' && k !== 'promptStyle')) return null;
  const next: AgentSettings = { ...current };
  if ('permissionMode' in p) {
    if (!(AGENT_SELECTABLE_PERMISSION_MODES as readonly unknown[]).includes(p.permissionMode)) return null;
    next.permissionMode = p.permissionMode as AgentPermissionMode;
  }
  if ('promptStyle' in p) {
    if (!isPromptStyleMode(p.promptStyle)) return null;
    next.promptStyle = p.promptStyle;
  }
  return next;
}
