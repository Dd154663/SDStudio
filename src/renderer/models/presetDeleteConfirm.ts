// 그림체(사전 세팅) 삭제 확인 — 「이번 세션에서 다시 묻지 않음」(2026-11-22).
//
// 호출부(사전 세팅 줄의 삭제 버튼·우클릭 「그림체 삭제」·일괄 삭제 창)는 차단 검사(마지막 하나 등)를 먼저 하고
// 삭제 본체(run — editPresetList 기록 포함)를 넘긴다. 이번 실행에서 체크하고 확인한 적이 있으면 창 없이 run,
// 아니면 deleteConfirmText('undoable') 확인 창 + 체크(confirmCheck). 체크한 채 [삭제]일 때만 플래그를 켠다
// (취소·Esc·뒤로 가기 = 플래그 불변). 플래그 = appState.skipPresetDeleteConfirm(저장하지 않음, 이미지 삭제 플래그와 별개).
// 2026-12-12: 사전 세팅 휴지통(presetTrash.ts)으로 가는 삭제(사전 세팅 줄·일괄 삭제 창)는 outcome 'trash' 를 넘긴다 →
// 씬·이미지와 같은 휴지통 문구 「휴지통으로 이동되어 14일 동안 복원할 수 있습니다」(deleteConfirmText 의 trashDays 갈래,
// 일수 = projectJsonTrashRetention.PROJECT_JSON_TRASH_RETENTION_DAYS — 그 프로젝트를 열 때 기한 정리).
// 휴지통을 타지 않는 이지 모드 카드 메뉴(동결)는 종전 'undoable' 그대로(outcome 을 넘기지 않음).

import { appState } from './AppService';
import {
  deleteConfirmText,
  shouldSkipPresetDeleteConfirm,
  SKIP_DELETE_CONFIRM_LABEL,
} from './deleteFlowRules';
import { PROJECT_JSON_TRASH_RETENTION_DAYS } from './projectJsonTrashRetention';

export interface PresetDeleteTarget {
  /** 확인 문구의 종류 — 단건 = 'style'(「그림체 "이름"」), 일괄 = 'preset'(「사전 세팅 N개」) */
  kind: 'style' | 'preset';
  name?: string;
  count?: number;
  /** 확인 문구 갈래 — 'trash' = 사전 세팅 휴지통으로 이동(14일 보관 문구), 생략 = 'undoable'(종전 — 되돌리기로만 되살림) */
  outcome?: 'trash' | 'undoable';
}

export function confirmPresetDelete(
  target: PresetDeleteTarget,
  run: () => void | Promise<void>,
): void {
  const count = target.count ?? 1;
  if (shouldSkipPresetDeleteConfirm(appState.skipPresetDeleteConfirm, count)) {
    void run();
    return;
  }
  let checked = false;
  appState.pushDialog({
    type: 'confirm',
    // 'undoable' = 휴지통 없이 editPresetList 기록으로만 되돌리기(빨강·Enter 무시, 2026-11-15)
    // 'trash' = 사전 세팅 휴지통으로 이동(2026-12-12, 14일 보관 — trashDays 갈래, Enter = 확인)
    ...deleteConfirmText({
      kind: target.kind,
      name: target.name,
      count: target.count,
      outcome:
        target.outcome === 'trash' ? { trashDays: PROJECT_JSON_TRASH_RETENTION_DAYS } : 'undoable',
    }),
    confirmCheck: {
      label: SKIP_DELETE_CONFIRM_LABEL,
      onChange: (c) => {
        checked = c;
      },
    },
    callback: () => {
      if (checked) appState.skipPresetDeleteConfirm = true;
      return run();
    },
  });
}
