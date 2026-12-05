// 씬 목록 구조(추가·순서·이름)의 계산 — 순수 모듈(형식 전용 import 와 순수 모듈 trashList·comboSlotOps 만 불러온다).
// 2026-11-30 AI 에이전트 A4 파트 3: 화면 안에 있던 계산을 글자 그대로 옮겼다. 화면과 에이전트(scene_arrange·scene_rename)가
// 같은 함수를 부른다 — 규칙을 두 벌로 만들지 않는다(조합 구조의 comboSlotOps.ts 와 같은 방식).
//   · 새 생성 씬의 처음 값(SceneQueueControl.addScene) — 기본 해상도 = 세션의 newSceneResolution(없으면 portrait), 빈 조각 하나
//   · 이름순 정렬의 이동 목록(BatchProcessService 대량 작업 「씬 이름순 정렬」) — 비교 = String.localeCompare(기본 로캘)
//   · 변형 씬 이름 확정 검사(InPaintEditor.commitName — deleteFlowRules 에서 옮김, deleteFlowRules 가 다시 내보낸다)
//   · 한 목록 안의 「씬 하나를 index 자리로」(Session.moveScene 과 같은 뜻 — 빼고 그 자리에 끼움, 범위 밖이면 끝)
//   · 폴더 이름 충돌 비교(trashList.trashSlotCompareKey — Windows·안드로이드 공용 저장소는 대소문자·끝 점/공백을 가리지 않는다)
import type { IScene } from './types';
import { newSlotPieceInit } from './comboSlotOps';
import { trashSlotCompareKey } from './trashList';

// ── 새 생성 씬(SceneQueueControl.addScene 에서 옮김) ──

/** 세션의 「새 씬 기본 해상도」(Session.newSceneResolution) */
export interface NewSceneResolutionSetting {
  resolution: string;
  width?: number;
  height?: number;
}

export interface NewSceneResolutionFields {
  resolution: string;
  resolutionWidth: number | undefined;
  resolutionHeight: number | undefined;
}

/** 새 씬 기본 해상도(프리셋 패널 하단 컨트롤, 세션 저장값) — 미지정 시 portrait. 생성·변형 씬 공용. */
export function newSceneResolutionFields(defRes: NewSceneResolutionSetting | undefined): NewSceneResolutionFields {
  return {
    resolution: defRes?.resolution ?? 'portrait',
    resolutionWidth: defRes?.resolution === 'custom' ? defRes.width : undefined,
    resolutionHeight: defRes?.resolution === 'custom' ? defRes.height : undefined,
  };
}

/** 「씬 추가」가 만드는 새 생성 씬의 JSON(Scene.fromJSON 에 넣는다) — 빈 조각 하나(켬), 이미지·기록 칸은 빈 값. */
export function newGenerationSceneJSON(name: string, res: NewSceneResolutionFields, pieceId: string): IScene {
  return {
    type: 'scene',
    name,
    ...res,
    slots: [
      [
        {
          id: pieceId,
          prompt: '',
          characterPrompts: [],
          enabled: true,
        },
      ],
    ],
    mains: [],
    imageMap: [],
    meta: {},
    round: undefined,
    game: undefined,
  };
}

/**
 * 처음 내용이 있는 새 생성 씬의 JSON(에이전트 scene_arrange 의 add — columns). columns = 열마다 조각 글 목록.
 * 씬의 나머지 값은 「씬 추가」(newGenerationSceneJSON)와 같고, 조각의 처음 값은 조합 에디터의 열 추가·조각 추가와 같다
 * (comboSlotOps.newSlotPieceInit — 켬, 캐릭터 덧붙임 없음). 조각 id 는 newPieceId 가 조각마다 준다.
 */
export function newGenerationSceneJSONWithColumns(
  name: string,
  res: NewSceneResolutionFields,
  columns: readonly (readonly string[])[],
  newPieceId: () => string,
): IScene {
  return {
    ...newGenerationSceneJSON(name, res, ''),
    slots: columns.map((column) => column.map((prompt) => ({ id: newPieceId(), ...newSlotPieceInit(prompt) }))),
  };
}

// ── 순서 ──

/** 씬 이름 비교(대량 작업 「씬 이름순 정렬」과 같은 규칙) */
export function compareSceneNames(a: string, b: string): number {
  return a.localeCompare(b);
}

/**
 * 이름순 정렬의 이동 목록(BatchProcessService 에서 옮김) — 고른 씬들이 차지하던 자리(목록 순서)에 이름순으로 하나씩 옮긴다.
 * 부르는 쪽이 이 순서대로 Session.moveScene(scene, index) 를 부른다(전부 고르면 = 그 종류 전체 이름순).
 */
export function nameSortMoves<T extends { name: string }>(
  all: readonly T[],
  selected: readonly T[],
): { scene: T; index: number }[] {
  const selectedSet = new Set(selected.map((s) => s.name));
  const selectedSorted = [...selected].sort((a, b) => compareSceneNames(a.name, b.name));
  const indices = all.map((s, i) => (selectedSet.has(s.name) ? i : -1)).filter((i) => i !== -1);
  return indices.map((index, i) => ({ scene: selectedSorted[i], index }));
}

/** 목록에서 item 을 빼고 index 자리에 끼운 새 배열(Session.moveScene 과 같은 뜻 — 범위 밖 index 는 끝). 원본 불변. */
export function movedOrder<T>(order: readonly T[], item: T, index: number): T[] {
  const rest = order.filter((x) => x !== item);
  const at = Math.max(0, Math.min(index, rest.length));
  return rest.slice(0, at).concat([item], rest.slice(at));
}

// ── 이름 ──

/** 폴더 이름으로 같아지는가(대소문자·끝 점/공백 무시 — trashSlotCompareKey). */
export function sameSceneFolderName(a: string, b: string): boolean {
  return trashSlotCompareKey(a) === trashSlotCompareKey(b);
}

/**
 * 씬 템플릿에서 씬 불러오기의 「번호 붙이기」 새 이름 — `${base}_1`, 겹치면 `_2`·`_3`… 중 빈 첫 이름(TemplateService.importSceneTemplate 에서
 * 글자 그대로 옮김, 2026-12-05 AI 에이전트 묶음 3 파트 3-8 — 사람 경로와 scene_arrange 의 add_from_template 가 함께 쓴다).
 * taken = 그 이름이 이미 있는가(사람 경로는 같은 종류의 씬 이름 그대로 비교).
 */
export function numberedSceneName(base: string, taken: (name: string) => boolean): string {
  let cnt = 1;
  while (taken(`${base}_${cnt}`)) cnt++;
  return `${base}_${cnt}`;
}

export type SceneRenameCheck =
  | { kind: 'unchanged' }
  | { kind: 'invalid'; message: string }
  | { kind: 'duplicate'; message: string }
  | { kind: 'ok'; name: string };

/**
 * 변형(인페인트) 씬의 새 이름을 확정해도 되는지 — 끝 공백 제거 후 판단.
 * 빈 이름·경로 구분자·점(.) 시작('.trash' 등 예약 폴더와 충돌)은 거부, 같은 종류 동명은 거부.
 */
export function checkInpaintSceneRename(
  oldName: string,
  typed: string,
  exists: (name: string) => boolean,
): SceneRenameCheck {
  const name = (typed ?? '').trimEnd();
  if (name === oldName) return { kind: 'unchanged' };
  if (!name.trim()) return { kind: 'invalid', message: '씬 이름을 입력해주세요.' };
  if (name.includes('/') || name.includes('\\') || name.startsWith('.')) {
    return {
      kind: 'invalid',
      message: '씬 이름에 / \\ 를 쓰거나 점(.)으로 시작할 수 없습니다.',
    };
  }
  if (exists(name)) {
    return {
      kind: 'duplicate',
      message: `같은 이름의 변형 씬 "${name}"이(가) 이미 있어 이름을 바꾸지 않았습니다.`,
    };
  }
  return { kind: 'ok', name };
}
