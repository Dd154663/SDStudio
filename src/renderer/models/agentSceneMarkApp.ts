// AI 에이전트 — scene_arrange 의 시드 그룹(seed_group·seed_ungroup)·씬 북마크(bookmark)와 그 읽기를 실제 앱에 잇는 곳
// (models/agent 의 순수 파일은 씬 meta·전역 북마크 파일·기록 함수를 모른다).
//
// 부르는 쪽: 실행기(agent/agentWriteRuntime.ts — 쓰기)와 읽기 배선(agent/agentRuntime.ts — 읽기)뿐.
// · 시드 그룹 읽기(sceneSeedGroupsForAgent): 화면 메뉴와 같은 listSceneSeedGroups(탭별 이름표 A·B…) — 읽기만.
// · 시드 그룹 쓰기: 화면 우클릭 메뉴(AppContextMenu.configureSceneSeedGroup·removeSceneSeedGroup)와 같은 함수 —
//   새 그룹 = createSceneSeedGroup, 있는 그룹에 넣기 = assignScenesToSeedGroup(그 그룹에 시드가 있으면 넣은 씬도 그 시드를 따름 — 그룹의 뜻),
//   빼기 = removeScenesFromSeedGroups. 기록은 화면과 같은 editSeedGroups(그 종류 씬 전부의 그룹 키) — 실행기가 씬 구성 편집의 묶음 안에서
//   단계 전체를 감싸 부른다(한 호출 = 되돌리기 1항목). 그룹 시드 값 = 화면 그룹 시드 입력(SceneQueueControl)과 같은
//   setSceneSeedGroupSeed(정하기·비우기 — 그룹의 모든 씬), 같은 editSeedGroups 기록 안에서.
// · 북마크 읽기(sceneBookmarkForAgent): SessionService.getSceneBookmark(전역 bookmarks.json, 프로젝트당 1개) — 읽기만.
// · 북마크 쓰기(setSceneBookmarkForAgent): sceneStructureUndo.setSceneBookmarkRecorded(절대값 — 토글과 같은 service.run·이름표).
//   첫 await 전에 저장이 시작된다(service.run 이 apply 를 바로 부름). 저장이 끝난 뒤 기록된다.
import { sessionService } from '.';
import { editSeedGroups } from './sceneFieldUndo';
import {
  assignScenesToSeedGroup,
  createSceneSeedGroup,
  listSceneSeedGroups,
  readSceneSeedGroup,
  removeScenesFromSeedGroups,
  setSceneSeedGroupSeed,
} from './sceneSeedGroups';
import type { SeedGroupScene } from './sceneSeedGroups';
import { setSceneBookmarkRecorded } from './sceneStructureUndo';
import type { SceneStructureUndoOptions } from './sceneStructureUndo';
import type { Session } from './types';
import type { UndoService } from './undoService';
import type { AgentSceneBookmarkView, AgentSeedGroupView } from './agent/agentReadTools';
import type { AgentArrangeStep } from './agent/agentWriteShared';

/** 그 종류(탭)의 시드 그룹 — 이름표 순서, 씬은 목록 순서. 읽기만. */
export function sceneSeedGroupsForAgent(session: Session, type: 'scene' | 'inpaint'): AgentSeedGroupView[] {
  return listSceneSeedGroups(session, type).map((g) => ({
    id: g.id,
    label: g.label,
    names: g.scenes.map((sc) => sc.name),
    hasSeed: g.seed !== undefined,
    ...(g.seed !== undefined ? { seed: g.seed } : {}),
  }));
}

/** 이 프로젝트의 씬 북마크(없으면 undefined). 읽기만. */
export function sceneBookmarkForAgent(session: Session): AgentSceneBookmarkView | undefined {
  const b = sessionService.getSceneBookmark(session.name);
  if (!b || typeof b.name !== 'string') return undefined;
  return { name: b.name, type: b.type === 'inpaint' ? 'inpaint' : 'scene' };
}

/** 시드 그룹 단계들을 화면과 같은 기록(editSeedGroups — 그 종류 씬 전부의 그룹 키)으로 감싼다. 열린 묶음 안에서 부른다. */
export function recordSeedGroupsForAgent<R>(
  session: Session,
  type: 'scene' | 'inpaint',
  label: string,
  mutate: () => R,
  opts: { service?: UndoService } = {},
): R {
  return editSeedGroups(session, label, mutate, { type, ...(opts.service ? { service: opts.service } : {}) });
}

type SeedStep = Extract<AgentArrangeStep, { kind: 'seed_new' | 'seed_join' | 'seed_leave' | 'seed_value' }>;

/**
 * 시드 그룹 단계 하나(준비 단계가 사본에서 된다고 확인한 것) — 화면 메뉴와 같은 함수. 기록은 부르는 쪽(recordSeedGroupsForAgent).
 * 안 되면 던진다(조용히 넘기지 않는다).
 */
export function applySeedGroupStepForAgent(session: Session, type: 'scene' | 'inpaint', step: SeedStep): void {
  const sceneOf = (name: string): SeedGroupScene => {
    const sc = session.getScene(type, name) as SeedGroupScene | undefined;
    if (!sc) throw new Error(`시드 그룹: 씬 「${name}」을(를) 찾지 못했습니다.`);
    return sc;
  };
  if (step.kind === 'seed_value') {
    const id = readSceneSeedGroup(sceneOf(step.anchor))?.id;
    if (!id || !setSceneSeedGroupSeed(session, id, step.seed, type)) {
      throw new Error(`시드 그룹: 「${step.anchor}」 씬의 그룹 시드를 바꾸지 못했습니다.`);
    }
    return;
  }
  const scenes = step.names.map(sceneOf);
  if (step.kind === 'seed_new') {
    if (!createSceneSeedGroup(session, scenes)) throw new Error('시드 그룹: 새 그룹을 만들지 못했습니다.');
  } else if (step.kind === 'seed_join') {
    const id = readSceneSeedGroup(sceneOf(step.anchor))?.id;
    if (!id || !assignScenesToSeedGroup(session, scenes, id)) {
      throw new Error(`시드 그룹: 「${step.anchor}」 씬의 그룹에 넣지 못했습니다.`);
    }
  } else {
    removeScenesFromSeedGroups(scenes);
  }
}

/** 북마크를 절대값으로(value 없음 = 풂). 돌려줌 = 기록한 이름표, 바뀌지 않았으면 undefined. 저장 실패는 던진다. */
export function setSceneBookmarkForAgent(
  session: Session,
  value: AgentSceneBookmarkView | undefined,
  opts: SceneStructureUndoOptions = {},
): Promise<string | undefined> {
  return setSceneBookmarkRecorded(session, value, opts);
}
