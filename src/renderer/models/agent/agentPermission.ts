// AI 에이전트 A2 — 권한 모드 모델(순수 데이터·함수). 모드 이름·설명 문구의 단일 출처(화면은 A3).
//
// 자료 구조 = 종류 3(편집·삭제(휴지통)·Anlas 소비) × 모드. 사람만 모드를 바꾼다(에이전트 불가).
// 어떤 모드도 관문의 금지(닫힘·쓰기 불가)를 풀지 않는다. 「권한 무시」 모드는 없다.
// 설계: guides/plans/2026-11-28-agent-a1-write-design.md 「설계안 2판 — 6번」.

import type { ActionKind } from './agentActions';

export type AgentPermissionMode = 'plan' | 'confirm' | 'edit-auto' | 'auto';
export const AGENT_PERMISSION_MODES: readonly AgentPermissionMode[] = ['plan', 'confirm', 'edit-auto', 'auto'];
/** 지금 고를 수 있는 모드 — auto 는 삭제·생성 도구가 생길 때 연다. */
export const AGENT_SELECTABLE_PERMISSION_MODES: readonly AgentPermissionMode[] = ['plan', 'confirm', 'edit-auto'];
export const DEFAULT_AGENT_PERMISSION_MODE: AgentPermissionMode = 'edit-auto';

export type AgentPermissionKind = 'edit' | 'delete' | 'anlas';
export const AGENT_PERMISSION_KINDS: readonly AgentPermissionKind[] = ['edit', 'delete', 'anlas'];

/** preview = 고치지 않고 바뀔 내용만 / deny = 실행 안 함 / ask = 사람에게 묻기 / allow = 바로 */
export type AgentModeDecision = 'preview' | 'deny' | 'ask' | 'allow';

export const AGENT_MODE_TABLE: Readonly<Record<AgentPermissionMode, Readonly<Record<AgentPermissionKind, AgentModeDecision>>>> = {
  plan: { edit: 'preview', delete: 'deny', anlas: 'deny' },
  confirm: { edit: 'ask', delete: 'ask', anlas: 'ask' },
  'edit-auto': { edit: 'allow', delete: 'ask', anlas: 'ask' },
  // Anlas 의 한도 판정은 나중(생성 도구가 생길 때) — 지금은 자리만.
  auto: { edit: 'allow', delete: 'allow', anlas: 'allow' },
};

export const AGENT_MODE_INFO: Readonly<Record<AgentPermissionMode, { label: string; description: string }>> = {
  plan: { label: '계획', description: '고치지 않고 무엇이 바뀔지만 알려 줍니다. 삭제·생성은 하지 않습니다.' },
  confirm: { label: '확인', description: '편집·삭제·생성 모두 SDStudio 창에서 먼저 묻습니다.' },
  'edit-auto': { label: '편집 자동', description: '편집은 바로 하고, 삭제·생성은 먼저 묻습니다.' },
  auto: { label: '자동', description: '편집·삭제는 바로 하고, 생성은 정한 한도 안에서 바로 합니다.' },
};

export const AGENT_PERMISSION_KIND_LABELS: Readonly<Record<AgentPermissionKind, string>> = {
  edit: '편집',
  delete: '삭제',
  anlas: 'Anlas 소비',
};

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

/** 행동 종류 → 권한 종류. read 는 권한 판정을 거치지 않는다(null). */
export function permissionKindOf(kind: ActionKind): AgentPermissionKind | null {
  switch (kind) {
    case 'edit':
      return 'edit';
    case 'delete':
      return 'delete';
    case 'generate':
      return 'anlas';
    default:
      return null;
  }
}

export function agentModeDecision(mode: AgentPermissionMode, kind: AgentPermissionKind): AgentModeDecision {
  const row = AGENT_MODE_TABLE[mode] ?? AGENT_MODE_TABLE[DEFAULT_AGENT_PERMISSION_MODE];
  return row[kind];
}

/** 모드가 실행을 막을 때 에이전트가 사용자에게 그대로 전할 사유. */
export function agentModeDenyReason(mode: AgentPermissionMode, kind: AgentPermissionKind): string {
  return `지금 권한 모드가 「${AGENT_MODE_INFO[mode].label}」이라 ${AGENT_PERMISSION_KIND_LABELS[kind]} 작업은 실행하지 않았습니다. 실행하려면 사용자가 SDStudio 에서 권한 모드를 바꿔야 합니다.`;
}
