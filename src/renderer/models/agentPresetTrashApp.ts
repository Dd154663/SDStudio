// AI 에이전트 — 사전 세팅·로컬 캐릭터 프리셋 휴지통(delete·trash_restore 의 target: preset·character_preset, preset_detail 의 trash: true)을
// 실제 앱에 잇는 곳(models/agent 의 순수 파일은 휴지통·기록 함수 이름을 모른다). 부르는 쪽은 agentRuntime.ts 의 deps(presetBin·presetBinPlan)와
// agentWriteRuntime.ts 의 실행기(binPresets·binCharacterPresets·bringBackPresets)뿐.
//
// · 읽기(presetBinForAgent·presetBinPlanForAgent): 화면 휴지통과 같은 목록(presetTrash.listPresetTrash — 최근 삭제 순)과 복원 때 이름이 겹칠
//   항목(planPresetTrashRestore — 아무것도 바꾸지 않음). 메모리 값만 읽는다.
// · 휴지통으로(binPresetsForAgent·binCharacterPresetsForAgent): 화면 사전 세팅 편집기·캐릭터 프리셋 창의 삭제와 같은 기록 함수
//   (presetTrashUndo.deletePresetsRecorded·deleteCharacterPresetsRecorded — 휴지통 이동 + 프로젝트 스택 되돌리기 1항목), 출처 = 에이전트(delete).
//   바깥 묶음·이름표는 부르는 쪽(실행기)이 한다.
// · 되살리기(bringBackPresetsForAgent): 화면 휴지통 「복원」과 같은 restoreFromPresetTrash(기록 없음). 정책은 rename·skip 만 — 덮어쓰기는 없다.
// · 영구 삭제·비우기(purgePresetTrashItems·emptyPresetTrash)는 부르지 않는다.
import { listPresetTrash, planPresetTrashRestore, restoreFromPresetTrash } from './presetTrash';
import { deleteCharacterPresetsRecorded, deletePresetsRecorded } from './presetTrashUndo';
import type { Session } from './types';
import type { UndoService } from './undoService';
import type { AgentPresetBinConflict, AgentPresetBinEntry } from './agent/agentReadTools';
import type { AgentPieceConflictPolicy, AgentPresetBinMoved, AgentPresetBringBackOutcome } from './agent/agentWriteShared';

/** 휴지통 항목의 출처 — 에이전트의 delete(씬 휴지통 표시와 같은 모양) */
const AGENT_ORIGIN = { by: 'agent', tool: 'delete' } as const;

/** 이 프로젝트의 사전 세팅·캐릭터 프리셋 휴지통(최근 삭제 순) */
export function presetBinForAgent(session: Session): AgentPresetBinEntry[] {
  return listPresetTrash(session).map((s) => ({
    id: s.id,
    kind: s.kind,
    name: s.name,
    ...(s.workflowType !== undefined ? { workflowType: s.workflowType } : {}),
    deletedAt: s.deletedAt,
    byAgent: s.byAgent,
  }));
}

/** 복원 때 이름이 겹칠 항목(아무것도 바꾸지 않음) */
export function presetBinPlanForAgent(session: Session, ids: readonly string[]): AgentPresetBinConflict[] {
  return planPresetTrashRestore(session, ids).map((c) => ({
    itemId: c.itemId,
    kind: c.kind,
    ...(c.workflowType !== undefined ? { workflowType: c.workflowType } : {}),
    name: c.name,
  }));
}

export interface AgentPresetTrashAppOptions {
  service?: UndoService;
  label?: string;
}

const movedOf = (r: { items: readonly { id: string; name: string }[]; missing: readonly string[]; refused?: string }): AgentPresetBinMoved => ({
  items: r.items.map((i) => ({ id: i.id, name: i.name })),
  missing: [...r.missing],
  ...(r.refused ? { refused: r.refused } : {}),
});

/** 사전 세팅을 휴지통으로 — 화면과 같은 기록 함수(되돌리기 1항목, 에이전트 표시) */
export function binPresetsForAgent(
  session: Session,
  workflowType: string,
  names: readonly string[],
  opts: AgentPresetTrashAppOptions = {},
): AgentPresetBinMoved {
  const r = deletePresetsRecorded(session, workflowType, names, {
    origin: AGENT_ORIGIN,
    ...(opts.service ? { service: opts.service } : {}),
    ...(opts.label ? { label: opts.label } : {}),
  });
  return movedOf(r);
}

/** 로컬 캐릭터 프리셋을 휴지통으로 — 화면과 같은 기록 함수(모든 작업 종류의 적용 해제 + 되돌리기 1항목, 에이전트 표시) */
export function binCharacterPresetsForAgent(
  session: Session,
  names: readonly string[],
  opts: AgentPresetTrashAppOptions = {},
): AgentPresetBinMoved & { released: { byWorkflow: Record<string, number>; total: number } } {
  const r = deleteCharacterPresetsRecorded(session, names, {
    origin: AGENT_ORIGIN,
    ...(opts.service ? { service: opts.service } : {}),
    ...(opts.label ? { label: opts.label } : {}),
  });
  return { ...movedOf(r), released: { byWorkflow: { ...r.released.byWorkflow }, total: r.released.total } };
}

/** 휴지통에서 되살리기(기록 없음 — 화면 휴지통 「복원」과 같은 함수). 정책은 rename·skip 만(덮어쓰기 없음). */
export function bringBackPresetsForAgent(
  session: Session,
  ids: readonly string[],
  policy: AgentPieceConflictPolicy | undefined,
): AgentPresetBringBackOutcome {
  const r = restoreFromPresetTrash(session, ids, policy);
  return {
    applied: r.applied,
    conflicts: r.conflicts.map((c) => ({ itemId: c.itemId, name: c.name })),
    missing: [...r.missing],
    entries: r.entries.map((e) => ({
      itemId: e.itemId,
      name: e.name,
      ...(e.workflowType !== undefined ? { workflowType: e.workflowType } : {}),
      status: e.status,
      ...(e.as !== undefined ? { as: e.as } : {}),
      ...(e.reason !== undefined ? { reason: e.reason } : {}),
    })),
  };
}
