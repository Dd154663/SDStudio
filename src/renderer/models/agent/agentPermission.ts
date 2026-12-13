// AI 에이전트 A2 — 권한 모드 모델(순수 데이터·함수). 모드 이름·설명 문구의 단일 출처(화면은 A3).
//
// 자료 구조 = 종류 3(편집·삭제(휴지통)·Anlas 소비) × 모드. 사람만 모드를 바꾼다(에이전트 불가).
// 어떤 모드도 관문의 금지(닫힘·미러·잠금·바쁨)를 풀지 않는다.
// 「권한 무시」(bypass — 2026-12-13 사용자 결정으로 생김, 종전 「그런 모드는 없다」를 바꿈)는 판정표가 auto 와 같고, 「사람이 일하는 중」이라는
// 사유만 기다리지 않는다(agentHumanIgnore.ts). 개정 번호 대조·삭제 종류의 사람 충돌·진행 중인 작업은 그대로 막는다.
// 설계: guides/plans/2026-11-28-agent-a1-write-design.md 「설계안 2판 — 6번」.
//
// 덩어리 1 파트 1-3(2026-12-02): 판정에 연결 종류(MCP / 앱 안)를 받는다. 판정표(AGENT_MODE_TABLE)는 그대로 두고,
// **MCP 연결에서는 「묻기(ask)」를 거부로 읽는다** — 연결한 도구(Claude 등)가 건별 승인을 하므로 SDStudio 가 같은 일을 다시 묻지 않는다.
// 연결 종류가 앱 안이거나 주어지지 않으면 판정은 표 그대로(확인 창 장치 confirmThenRun 이 받는다).

import type { ActionKind } from './agentActions';
import {
  AGENT_SELECTABLE_PERMISSION_MODES,
  agentModeIgnoresHuman,
  DEFAULT_AGENT_PERMISSION_MODE,
  type AgentConnectionKind,
  type AgentPermissionMode,
} from '../../../shared/agentSettings';
import { AGENT_CONFIRM_TIMEOUT_MS } from '../../../shared/agentPreview';

// 값 목록·처음 값·정규화의 단일 출처는 shared/agentSettings.ts(main 의 설정 저장과 함께 쓴다 — A3 파트 1). 여기서는 다시 내보낸다.
export {
  AGENT_CONNECTION_KINDS,
  AGENT_PERMISSION_MODES,
  AGENT_SELECTABLE_PERMISSION_MODES,
  agentModeIgnoresHuman,
  isAgentFullPermissionMode,
  DEFAULT_AGENT_PERMISSION_MODE,
  isAgentPermissionMode,
  normalizeAgentConnectionKind,
  normalizeAgentPermissionMode,
} from '../../../shared/agentSettings';
export type { AgentConnectionKind, AgentPermissionMode } from '../../../shared/agentSettings';

// reserve(묶음 4) = 생성 예약을 넣고 빼기. 시작은 사람이 하므로 Anlas 소비(anlas — 생성 시작, 닫힘)와 따로 둔다.
export type AgentPermissionKind = 'edit' | 'delete' | 'anlas' | 'reserve';
export const AGENT_PERMISSION_KINDS: readonly AgentPermissionKind[] = ['edit', 'delete', 'anlas', 'reserve'];

/** preview = 고치지 않고 바뀔 내용만 / deny = 실행 안 함 / ask = 사람에게 묻기 / allow = 바로 */
export type AgentModeDecision = 'preview' | 'deny' | 'ask' | 'allow';

export const AGENT_MODE_TABLE: Readonly<Record<AgentPermissionMode, Readonly<Record<AgentPermissionKind, AgentModeDecision>>>> = {
  // 계획 모드의 삭제 = 미리보기(편집과 같게 — 「고치지 않고 무엇이 바뀔지만」, 덩어리 1 파트 1-3). Anlas 는 생성 묶음에서.
  // 예약(reserve): 계획 = 미리보기, 편집 자동부터 바로(2026-12-06 사용자 결정 — 예약은 편집 자동 이상).
  plan: { edit: 'preview', delete: 'preview', anlas: 'deny', reserve: 'preview' },
  confirm: { edit: 'ask', delete: 'ask', anlas: 'ask', reserve: 'ask' },
  'edit-auto': { edit: 'allow', delete: 'ask', anlas: 'ask', reserve: 'allow' },
  // Anlas(생성 시작 queue_run — 시작 도구 묶음 2026-12-06)는 자동에서만. 스위치·한도·범위는 정의(available)와 큐가 따로 본다.
  auto: { edit: 'allow', delete: 'allow', anlas: 'allow', reserve: 'allow' },
  // 권한 무시 = auto 와 같은 줄(다른 점은 사람 쪽 사유를 기다리지 않는 것 — agentHumanIgnore.ts)
  bypass: { edit: 'allow', delete: 'allow', anlas: 'allow', reserve: 'allow' },
};

/**
 * 모드 이름·설명. description = 연결 종류를 따지지 않은 표 그대로의 뜻(앱 안 연결에서 보일 문구).
 * MCP 연결에서 뜻이 달라지는 모드는 AGENT_MODE_MCP_DESCRIPTIONS 에 따로 — 화면은 agentModeDescription(mode, connection) 으로 읽는다.
 */
export const AGENT_MODE_INFO: Readonly<Record<AgentPermissionMode, { label: string; description: string }>> = {
  plan: { label: '계획', description: '아무것도 바꾸지 않고, 바뀔 내용(삭제·만들기 포함)만 미리 보여 줍니다.' },
  confirm: {
    label: '확인',
    description: `편집·삭제·생성 모두 SDStudio 창에서 먼저 묻습니다(「허용」을 눌러야 하고, ${Math.round(AGENT_CONFIRM_TIMEOUT_MS / 1000)}초 안에 답하지 않으면 거부됩니다).`,
  },
  // 만들기(프로젝트·씬 템플릿 — 행동 종류 create)는 편집과 같은 급(permissionKindOf). 「생성」은 이미지 생성(Anlas)을 뜻한다(묶음 3 파트 3-2).
  'edit-auto': {
    label: '편집 허용',
    description:
      '편집·만들기·생성 예약은 바로 실행하고, 삭제와 이미지 생성은 먼저 묻습니다.',
  },
  // 시작 도구 묶음(2026-12-06): 생성 시작·멈춤(queue_run)은 이 모드에서, 사용자가 「생성 맡기기」를 켜 둔 경우에만.
  auto: {
    label: '전체 허용',
    description:
      '편집·만들기·휴지통 삭제를 바로 실행합니다. 이미지 생성 시작은 아래 「생성 맡기기」를 켠 경우에만 합니다.',
  },
  // 2026-12-13 사용자 결정. 이름은 사용자가 정함. 덮이는 경우(캐릭터 프리셋 관리 창)와 다시 켤 때 내려가는 것을 설명에 적는다.
  bypass: {
    label: '권한 무시',
    description:
      '「전체 허용」에 더해, 사용자가 입력 중인 칸이나 열어 둔 편집 창을 기다리지 않고 편집합니다(눈앞의 글이 바뀔 수 있습니다). 캐릭터 프리셋 관리 창을 열어 둔 채 그 창에서 저장하면 에이전트가 편집한 것이 창의 값으로 덮입니다. 앱을 다시 켜면 「전체 허용」으로 돌아갑니다.',
  },
};

/** MCP 연결에서 표의 「묻기」가 거부로 읽혀 뜻이 달라지는 모드의 설명(덩어리 1 파트 1-3). */
export const AGENT_MODE_MCP_DESCRIPTIONS: Readonly<Partial<Record<AgentPermissionMode, string>>> = {
  'edit-auto':
    '편집·만들기·생성 예약은 바로 실행하고, 삭제와 이미지 생성 시작은 하지 않습니다.',
};

/** 그 연결에서 보일 모드 설명 — MCP 면 AGENT_MODE_MCP_DESCRIPTIONS 가 있을 때 그것, 아니면 AGENT_MODE_INFO 의 설명. */
export function agentModeDescription(mode: AgentPermissionMode, connection?: AgentConnectionKind): string {
  const mcp = connection === 'mcp' ? AGENT_MODE_MCP_DESCRIPTIONS[mode] : undefined;
  return mcp ?? AGENT_MODE_INFO[mode].description;
}

export const AGENT_PERMISSION_KIND_LABELS: Readonly<Record<AgentPermissionKind, string>> = {
  edit: '편집',
  delete: '삭제',
  anlas: 'Anlas 소비',
  reserve: '생성 예약',
};

/**
 * 행동 종류 → 권한 종류. read 만 권한 판정을 거치지 않는다(null). create(만들기)는 편집과 같은 급('edit' — 묶음 3 파트 3-2).
 * 새 종류를 더하면 이 switch 에 반드시 넣는다 — 빠뜨리면 타입 검사(never)가 실패하고, 관문(judge)도 read 가 아닌데 null 인 종류를
 * 허용으로 흘리지 않고 금지한다(agentGate CLOSED_REASON_BAD_KIND).
 */
export function permissionKindOf(kind: ActionKind): AgentPermissionKind | null {
  switch (kind) {
    case 'read':
      return null;
    case 'edit':
    case 'create':
      return 'edit';
    case 'delete':
      return 'delete';
    case 'generate':
      return 'anlas';
    case 'reserve':
      return 'reserve';
    default: {
      const unknownKind: never = kind;
      void unknownKind;
      return null;
    }
  }
}

/**
 * 모드 판정. connection 'mcp' 면 표의 ask 를 deny 로 읽는다(SDStudio 확인 창을 띄우지 않음 — 연결한 도구가 건별 승인을 함).
 * 앱 안이거나 주어지지 않으면 표 그대로.
 */
export function agentModeDecision(
  mode: AgentPermissionMode,
  kind: AgentPermissionKind,
  connection?: AgentConnectionKind,
): AgentModeDecision {
  const row = AGENT_MODE_TABLE[mode] ?? AGENT_MODE_TABLE[DEFAULT_AGENT_PERMISSION_MODE];
  const decision = row[kind];
  return decision === 'ask' && connection === 'mcp' ? 'deny' : decision;
}

/** 그 연결에서 그 종류를 바로 하는(allow) 고를 수 있는 모드 — 거부 사유에 「무엇으로 바꾸면 되는지」를 적는 데 쓴다. */
export function modesAllowing(kind: AgentPermissionKind, connection?: AgentConnectionKind): AgentPermissionMode[] {
  // 「권한 무시」는 권하지 않는다(그 종류를 하게 하려는 것이면 그 아래 모드로 충분하다)
  return AGENT_SELECTABLE_PERMISSION_MODES.filter(
    (m) => !agentModeIgnoresHuman(m) && agentModeDecision(m, kind, connection) === 'allow',
  );
}

/** 모드가 실행을 막을 때 에이전트가 사용자에게 그대로 전할 사유. */
export function agentModeDenyReason(
  mode: AgentPermissionMode,
  kind: AgentPermissionKind,
  connection?: AgentConnectionKind,
): string {
  const head = `지금 권한 모드(「${AGENT_MODE_INFO[mode].label}」)에서는 ${AGENT_PERMISSION_KIND_LABELS[kind]} 작업을 하지 않았습니다(아무것도 바뀌지 않음).`;
  const to = modesAllowing(kind, connection);
  const tail =
    to.length > 0
      ? ` 하려면 사용자가 SDStudio에서 권한 모드를 ${to.map((m) => `「${AGENT_MODE_INFO[m].label}」`).join('·')}(으)로 바꾸면 됩니다 — 도구로는 바꿀 수 없으니 사용자에게 알려 주세요.`
      : ' 실행하려면 사용자가 SDStudio에서 권한 모드를 바꿔야 합니다.';
  return head + tail;
}
