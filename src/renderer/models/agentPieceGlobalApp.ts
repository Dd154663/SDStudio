// AI 에이전트 — piece_edit 의 조각 그룹 복사 중 전역 조각(GlobalPieceService)을 만지는 일을 실제 앱에 잇는 곳(models/agent 의 순수 파일은
// 서비스 이름을 모른다). 부르는 쪽은 agentRuntime.ts 의 deps(globalPieceLoadFailed)와 agentWriteRuntime.ts 의 실행기(sendPiecesToGlobal)뿐.
//
// · 읽기(globalPiecesUnreadableForAgent): 전역 조각 파일을 읽지 못해 쓰기가 막힌 상태인가(서비스의 loadFailed — 조회만). 그 상태에서 서비스의
//   addLibrary 는 말없이 아무것도 하지 않으므로, 순수 쪽이 이것으로 import_global·to_global 을 먼저 거절한다(성공한 것처럼 답하지 않게).
// · to_global(sendPieceGroupsToGlobalForAgent): 사람 화면(PieceEditor 의 「로컬 → 전역 복사」)과 같은 기록·같은 저장 길만 쓴다 —
//     새 그룹 = editPieceGroups(session, 전역 조각 Map, [이름], UNDO_TEXT.pieceGroupToGlobal(이름, 방식), () => 서비스의 addLibrary(이름, 사본))
//              (화면의 「통째로 복사」 doFullCopy 와 같은 함수 — addLibrary 가 저장 예약까지 한다)
//     더하기   = 같은 editPieceGroups 안에서 그 전역 그룹 끝에 조각 사본을 붙이고(appendPieceTo — 화면 doMerge 의 pieces.push 와 같은 자리)
//              저장 예약(서비스의 scheduleSave — 화면 doMerge 와 같음). 있던 조각은 건드리지 않는다(화면의 「병합(겹치는 조각 건너뛰기)」와 같은 결과).
//   화면과 다른 점: 덮어쓰기·「병합(겹치는 조각 덮어쓰기)」 갈래가 없다(무엇을 더할지는 순수 쪽이 「받는 쪽에 없는 조각만」으로 정해 넘긴다),
//   여러 그룹을 한 번에 넘기면 전역 되돌리기 묶음 하나(바깥 이름표 label)로 감싼다 — 한 호출 = 전역 스택 1항목. 사본은 넘겨받은 일반 객체에서
//   새로 만든다(Piece.fromJSON — 원본 객체를 공유하지 않음). 자동완성 사전 갱신은 부르는 쪽(실행기)이 한다(화면 reloadDB 와 같은 함수).
// · 전역 파일에 직접 쓰지 않는다 — 저장은 서비스의 저장 예약(StoreFile → 읽기 실패 상태면 쓰지 않음)으로만. 지우는 함수는 부르지 않는다.
import { runInAction } from 'mobx';
import { globalPieceService } from '.';
import { editPieceGroups } from './pieceUndo';
import { appendPieceTo, newPieceGroupJSON } from './pieceLibraryOps';
import { Piece, PieceLibrary } from './types';
import type { Session } from './types';
import { GLOBAL_UNDO_SCOPE, UNDO_TEXT, undoService } from './undoService';
import type { UndoService } from './undoService';
import { flushSceneFieldEdit } from './sceneFieldUndo';
import { newTopUndoEntryId, topUndoEntryId } from './agentActivity';
import type { AgentGlobalPieceStep } from './agent/agentWriteShared';

/** 전역 조각 파일을 읽지 못해 쓰기가 막힌 상태인가 — 조회가 던지면 막힌 것으로 본다(성공한 척 하지 않는 쪽) */
export function globalPiecesUnreadableForAgent(): boolean {
  try {
    return globalPieceService.loadFailed === true;
  } catch {
    return true;
  }
}

export interface AgentPieceGlobalAppOptions {
  service?: UndoService;
}

/** 넘겨받은 조각 값으로 새 조각 객체(원본과 공유하지 않는 사본) */
const pieceOf = (p: { name: string; prompt: string; multi?: boolean }) => Piece.fromJSON({ ...p });

/**
 * 이 프로젝트의 조각 그룹을 전역으로 복사(더하기만 — 머리 주석). 전역 되돌리기 묶음 하나(label)로 감싸 한 호출 = 1항목.
 * 돌려줌 = 그 묶음 항목의 id(잡지 못하면 undefined). 전역을 읽지 못한 상태면 아무것도 하지 않고 던진다.
 */
export function sendPieceGroupsToGlobalForAgent(
  session: Session,
  steps: readonly AgentGlobalPieceStep[],
  label: string,
  opts: AgentPieceGlobalAppOptions = {},
): number | undefined {
  if (globalPiecesUnreadableForAgent()) throw new Error('전역 조각 파일을 읽지 못한 상태라 전역으로 복사하지 않았습니다.');
  const service = opts.service ?? undoService;
  let before: number | undefined;
  let known = true;
  try {
    before = topUndoEntryId(service, GLOBAL_UNDO_SCOPE);
  } catch {
    known = false;
  }
  // 묶음을 열기 전에 열린 편집 세션 확정(사람의 편집이 묶음에 섞이지 않게 — 다른 에이전트 묶음과 같은 순서)
  flushSceneFieldEdit();
  const group = service.beginGroup(GLOBAL_UNDO_SCOPE, label);
  try {
    for (const step of steps) {
      // 부를 때의 전역 Map(load 가 새 Map 으로 바꿀 수 있다 — 화면도 부를 때의 globalPieceService.library 를 넘긴다)
      const target = globalPieceService.library;
      if (step.kind === 'new_group') {
        // 덮어쓰지 않는다 — 같은 이름이 그사이 생겼으면(준비 단계가 막지만) 멈춘다
        if (target.has(step.group)) throw new Error(`전역에 이미 「${step.group}」 조각 그룹이 있어 새로 만들지 않았습니다.`);
        const lib = PieceLibrary.fromJSON({ ...newPieceGroupJSON(step.group), pieces: step.pieces.map((p) => ({ ...p })) });
        editPieceGroups(
          session,
          target,
          [step.group],
          UNDO_TEXT.pieceGroupToGlobal(step.group, step.how),
          () => globalPieceService.addLibrary(step.group, lib),
          { service },
        );
        // addLibrary 는 쓰기가 막혔으면 말없이 돌아온다 — 조용히 넘기지 않는다
        if (globalPieceService.library.get(step.group) !== lib) {
          throw new Error(`전역 조각 그룹 「${step.group}」을(를) 만들지 못했습니다.`);
        }
      } else {
        const lib = target.get(step.group);
        // 준비 단계(같은 동기 흐름에서 다시 확인함)가 있다고 본 그룹이라 없을 수 없다 — 그래도 없으면 조용히 넘기지 않는다
        if (!lib) throw new Error(`전역 조각 그룹 「${step.group}」을(를) 찾지 못했습니다.`);
        editPieceGroups(
          session,
          target,
          [step.group],
          UNDO_TEXT.pieceGroupToGlobal(step.group, '병합'),
          () => {
            runInAction(() => {
              for (const p of step.pieces) appendPieceTo(lib, pieceOf(p));
            });
            globalPieceService.scheduleSave();
          },
          { service },
        );
      }
    }
  } finally {
    group.commit();
  }
  try {
    return known ? newTopUndoEntryId(service, GLOBAL_UNDO_SCOPE, before, label) : undefined;
  } catch {
    return undefined;
  }
}
