// 사전 세팅(그림체)·로컬 캐릭터 프리셋을 휴지통으로 지우는 「삭제」의 되돌리기 기록(2026-12-12 — presetTrash.ts).
//
// 사람(사전 세팅 편집기·캐릭터 프리셋 창)과 에이전트가 함께 부른다. 프로젝트 스택 1항목(새 기록 — service.record 직접).
//   · Ctrl+Z 는 종전과 같다(사용자 결정 2): 사전 세팅 = presetUndo.applyPresetListDiff(같은 객체를 원래 자리로·선택 복원·이름이
//     겹치면 그 객체만 실패), 캐릭터 프리셋 = presetUndo.snapCharacterState/restoreCharacterState(프리셋 + 모든 작업 종류의 적용 상태
//     통째 복원, 기록 밖 변경과 겹치면 확인 — D16). 여기에 **그 삭제가 만든 휴지통 항목만** 함께 다룬다:
//       - 되돌리기 = 목록을 되살린 뒤, 실제로 돌아온 프리셋의 항목만 휴지통에서 뺀다(그사이 화면에서 복원·영구 삭제해 항목이 없으면 건너뜀).
//       - 다시 실행 = 지금 목록에 있는 그 프리셋으로 같은 id 의 항목을 다시 만들어 넣은 뒤 목록에서 뺀다(넣은 주체 표시는 처음 것 그대로).
//     휴지통 배열을 통째로 보관·복원하지 않는다(그사이 휴지통 화면의 복원·영구 삭제를 덮어쓰지 않게, 무관한 기록의 되돌림은 휴지통을 건드리지 않음).
//   · 미러·되돌리기 실행 중·바깥 캐릭터 프리셋 기록이 열려 있으면 기록 없이 옮기기만 한다.
//   · 휴지통 화면의 복원·영구 삭제·비우기는 기록하지 않는다(presetTrash.ts 의 함수를 그대로 부른다).
import type { Session } from './types';
import type { TrashOrigin } from './agentTrashMark';
import { flushSceneFieldEdit } from './sceneFieldUndo';
import {
  applyPresetListDiff,
  isCharacterRecordOpen,
  restoreCharacterState,
  samePresetLists,
  snapCharacterState,
  snapPresetLists,
} from './presetUndo';
import {
  moveCharacterPresetsToTrash,
  movePresetsToTrash,
  putBackPresetTrashItems,
  takeBackPresetTrashItems,
} from './presetTrash';
import type { CharacterPresetTrashMoveResult, PresetTrashItem, PresetTrashMoveResult } from './presetTrash';
import { undoDeepEqual, undoService, UNDO_TEXT, UndoService } from './undoService';

export interface PresetTrashDeleteOptions {
  service?: UndoService;
  /** 넣은 주체 — 에이전트면 항목에 표시(없으면 사람) */
  origin?: TrashOrigin;
  /** 삭제 시각(ms, 기본 Date.now()) */
  now?: number;
  /** 되돌리기 라벨(기본 UNDO_TEXT.presetRemove / characterPresetRemove — 실제로 옮긴 이름) */
  label?: string;
  /**
   * 사전 세팅만 — 옮긴 직후 같은 기록 안에서 할 일(화면의 선택 재설정 등). 아무것도 옮기지 않았으면 부르지 않는다.
   */
  afterMove?: () => void;
}

/**
 * 사전 세팅(그림체)을 휴지통으로 + 되돌리기 1항목. 마지막 하나 규칙에 걸리면 아무것도 하지 않고 refused 를 돌려준다.
 * 반환 = 옮긴 결과(항목 사본·없던 이름·거절 사유).
 */
export function deletePresetsRecorded(
  session: Session,
  workflowType: string,
  names: readonly string[],
  opts: PresetTrashDeleteOptions = {},
): PresetTrashMoveResult {
  const service = opts.service ?? undoService;
  const recordable = service.canRecord(session);
  if (recordable) flushSceneFieldEdit();
  const before = recordable ? snapPresetLists(session) : undefined;
  const r = movePresetsToTrash(session, workflowType, names, { now: opts.now, origin: opts.origin });
  if (r.items.length === 0) return r;
  opts.afterMove?.();
  if (!before || !service.canRecord(session)) return r;
  const after = snapPresetLists(session);
  if (samePresetLists(before, after)) return r;
  // 항목 ↔ 지운 객체(항목의 index = 지우기 전 목록 자리)
  const beforeList = before.lists.get(workflowType) ?? [];
  const pairs = r.items
    .map((item) => ({ item, obj: beforeList[item.index] }))
    .filter((p) => p.obj && p.obj.name === p.item.name);
  service.record(session, {
    label: opts.label ?? UNDO_TEXT.presetRemove(r.items.map((i) => i.name)),
    undo: () => {
      const out = applyPresetListDiff(session, after, before);
      const live = new Set(session.presets.get(workflowType) ?? []);
      takeBackPresetTrashItems(
        session,
        pairs.filter((p) => live.has(p.obj)).map((p) => p.item.id),
      );
      return out;
    },
    redo: () => {
      const list = session.presets.get(workflowType) ?? [];
      const now = Date.now();
      const items: PresetTrashItem[] = pairs
        .filter((p) => list.includes(p.obj))
        .map((p) => ({
          ...p.item,
          name: p.obj.name,
          index: list.indexOf(p.obj),
          deletedAt: now,
          data: p.obj.toJSON(),
        }));
      putBackPresetTrashItems(session, items);
      return applyPresetListDiff(session, before, after);
    },
  });
  return r;
}

/**
 * 로컬 캐릭터 프리셋을 휴지통으로 + 되돌리기 1항목 — 적용 해제는 모든 작업 종류에서 한 번에(같은 기록 안).
 * 되돌리기 = 프리셋과 적용 상태를 함께 되살린다(종전과 같음). 반환 = 옮긴 결과 + 푼 적용(작업 종류별 개수).
 */
export function deleteCharacterPresetsRecorded(
  session: Session,
  names: readonly string[],
  opts: PresetTrashDeleteOptions = {},
): CharacterPresetTrashMoveResult {
  const service = opts.service ?? undoService;
  const recordable = service.canRecord(session) && !isCharacterRecordOpen();
  if (recordable) flushSceneFieldEdit();
  const before = recordable ? snapCharacterState(session) : undefined;
  const r = moveCharacterPresetsToTrash(session, names, { now: opts.now, origin: opts.origin });
  if (r.items.length === 0 || !before || !service.canRecord(session)) return r;
  const after = snapCharacterState(session);
  if (undoDeepEqual(before, after)) return r;
  const items = r.items;
  service.record(session, {
    label: opts.label ?? UNDO_TEXT.characterPresetRemove(items.map((i) => i.name)),
    // D16 — 통째 복원이라 기록 밖 변경과 겹치면 묻는다(editCharacterPresets 와 같은 판정, 휴지통은 비교에 넣지 않음)
    conflict: (dir) => !undoDeepEqual(snapCharacterState(session), dir === 'undo' ? after : before),
    undo: () => {
      restoreCharacterState(session, before);
      takeBackPresetTrashItems(
        session,
        items.filter((i) => session.characterPresets.has(i.name)).map((i) => i.id),
      );
    },
    redo: () => {
      const keys = Array.from(session.characterPresets.keys());
      const now = Date.now();
      const again: PresetTrashItem[] = [];
      for (const i of items) {
        const live = session.characterPresets.get(i.name);
        if (!live) continue;
        again.push({
          ...i,
          index: keys.indexOf(i.name),
          deletedAt: now,
          data: live.toJSON() as unknown as Record<string, unknown>,
        });
      }
      putBackPresetTrashItems(session, again);
      restoreCharacterState(session, after);
    },
  });
  return r;
}
