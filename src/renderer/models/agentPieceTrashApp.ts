// AI 에이전트 — 프로젝트 조각 휴지통(delete·trash_restore 의 target: 'piece', piece_list 의 trash: true)을 실제 앱에 잇는 곳
// (models/agent 의 순수 파일은 휴지통·기록 함수 이름을 모른다). 부르는 쪽은 agentRuntime.ts 의 deps(pieceBin·pieceBinPlan)와
// agentWriteRuntime.ts 의 실행기(binPiece·bringBackPieces)뿐.
//
// · 읽기(pieceBinForAgent·pieceBinPlanForAgent): 화면의 조각 휴지통과 같은 목록(pieceTrash.listPieceTrash — 최근 삭제 순)과 항목 사본
//   (getPieceTrashItem — 깊은 사본), 복원 계획(planPieceTrashRestore — 아무것도 바꾸지 않음). 메모리 값만 읽는다.
// · 휴지통으로(binPieceForAgent): 화면 조각 편집 창의 삭제와 같은 기록 함수 — 조각 = deletePieceRecorded, 그룹 = deletePieceGroupRecorded
//   (둘 다 휴지통 이동 + 프로젝트 스택 되돌리기 1항목). 바깥 묶음·이름표·자동완성 갱신은 부르는 쪽(실행기)이 한다.
// · 되살리기(bringBackPiecesForAgent): 화면 조각 휴지통의 「복원」과 같은 restoreFromPieceTrash(기록 없음). 정책은 rename·skip 만 넘긴다 —
//   덮어쓰기(overwrite)는 에이전트에게 열지 않는다(형식으로 막음). 자동완성 갱신은 부르는 쪽.
// · 영구 삭제·비우기(purgePieceTrashItem·emptyPieceTrash)는 부르지 않는다. 전역 조각은 다루지 않는다(기록 함수가 프로젝트 조각 전용).
import { getPieceTrashItem, listPieceTrash, planPieceTrashRestore, restoreFromPieceTrash } from './pieceTrash';
import { deletePieceGroupRecorded, deletePieceRecorded } from './pieceUndo';
import type { Session } from './types';
import type { UndoService } from './undoService';
import type { AgentPieceBinEntry, AgentPieceBinPlan } from './agent/agentReadTools';
import type { AgentPieceBringBackOutcome, AgentPieceConflictPolicy } from './agent/agentWriteShared';

/** 이 프로젝트의 조각 휴지통(최근 삭제 순) — 항목마다 담긴 조각의 이름·글·multi(사본) */
export function pieceBinForAgent(session: Session): AgentPieceBinEntry[] {
  return listPieceTrash(session).map((s) => {
    const item = getPieceTrashItem(session, s.id);
    const raw = item?.kind === 'group' ? item.library?.pieces ?? [] : item?.piece ? [item.piece] : [];
    return {
      id: s.id,
      kind: s.kind,
      group: s.group,
      name: s.name,
      deletedAt: s.deletedAt,
      pieces: raw.map((p) => ({ name: p.name, prompt: p.prompt ?? '', ...(p.multi ? { multi: true } : {}) })),
    };
  });
}

/** 복원 계획(아무것도 바꾸지 않음) — 휴지통에 없는 id, 글이 든 같은 이름 조각과의 충돌, 빈 조각 채우기, 다시 만들 그룹 */
export function pieceBinPlanForAgent(session: Session, ids: readonly string[]): AgentPieceBinPlan {
  const plan = planPieceTrashRestore(session, ids);
  return {
    missing: [...plan.missing],
    conflicts: plan.conflicts.map((c) => ({ itemId: c.itemId, group: c.group, piece: c.piece })),
    fills: plan.fills.map((f) => ({ itemId: f.itemId, group: f.group, piece: f.piece })),
    recreateGroups: [...plan.recreateGroups],
  };
}

export interface AgentPieceTrashAppOptions {
  service?: UndoService;
}

/**
 * 이 프로젝트의 조각 하나(piece 이름) 또는 그룹 통째(piece 생략)를 휴지통으로 — 화면과 같은 기록 함수(되돌리기 1항목).
 * 돌려줌 = 만든 휴지통 항목의 id, 그룹·조각이 없어 옮기지 않았으면 undefined.
 */
export function binPieceForAgent(
  session: Session,
  group: string,
  piece: string | undefined,
  opts: AgentPieceTrashAppOptions = {},
): { id: string } | undefined {
  const service = opts.service ? { service: opts.service } : {};
  const item = piece === undefined ? deletePieceGroupRecorded(session, group, service) : deletePieceRecorded(session, group, piece, service);
  return item ? { id: item.id } : undefined;
}

/** 휴지통에서 되살리기(기록 없음 — 화면 조각 휴지통의 「복원」과 같은 함수). 정책은 rename·skip 만(덮어쓰기 없음). */
export function bringBackPiecesForAgent(
  session: Session,
  ids: readonly string[],
  policy: AgentPieceConflictPolicy | undefined,
): AgentPieceBringBackOutcome {
  const r = restoreFromPieceTrash(session, ids, policy);
  return {
    applied: r.applied,
    missing: [...r.missing],
    conflicts: r.conflicts.map((c) => ({ itemId: c.itemId, group: c.group, piece: c.piece })),
    restored: r.restored.map((x) => ({ itemId: x.itemId, group: x.group, piece: x.piece, as: x.as, how: x.how })),
    skipped: r.skipped.map((x) => ({ itemId: x.itemId, group: x.group, piece: x.piece })),
    recreatedGroups: [...r.recreatedGroups],
    removedItemIds: [...r.removedItemIds],
  };
}
