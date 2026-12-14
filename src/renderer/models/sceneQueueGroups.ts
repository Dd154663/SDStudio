import { v4 as uuidv4 } from 'uuid';
import type { GenericScene, Session } from './types';

/**
 * 예약 그룹(2026-12-14): 미리 묶어 둔 씬들에 한 번에 예약하기 위한 표식. 시드 그룹(sceneSeedGroups.ts)과 같은 방식이다.
 * 이름을 묻지 않고 묶으며, 이름표는 탭(씬 종류) 안에서 1, 2, 3… 으로 매긴다. 한 씬은 그룹 하나에만 든다.
 * 씬 메타에 적으므로 씬 이름 변경을 그대로 따라가고, 씬을 지우면 그룹에서도 빠진다.
 */
export const SCENE_QUEUE_GROUP_META_KEY = '__sdstudioSceneQueueGroupV1';

export interface SceneQueueGroupMeta {
  version: 1;
  id: string;
  order: number;
}

export interface SceneQueueGroupInfo extends SceneQueueGroupMeta {
  label: string;
  displayIndex: number;
  scenes: GenericScene[];
}

export function readSceneQueueGroup(scene: GenericScene): SceneQueueGroupMeta | undefined {
  // meta 가 없는 객체(테스트·보조 경로의 임시 씬 모양)는 그룹 없음으로 본다
  const raw = scene?.meta?.get?.(SCENE_QUEUE_GROUP_META_KEY);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  if (raw.version !== 1 || typeof raw.id !== 'string' || raw.id.length === 0) return undefined;
  if (!Number.isFinite(raw.order) || raw.order < 0) return undefined;
  return { version: 1, id: raw.id, order: Math.floor(raw.order) };
}

/** 한 종류의 씬 목록이면 그 종류, 섞였거나 비었으면 undefined. */
function sceneKindOf(scenes: readonly GenericScene[]): GenericScene['type'] | undefined {
  if (scenes.length === 0) return undefined;
  const kind = scenes[0].type;
  return scenes.every((scene) => scene.type === kind) ? kind : undefined;
}

/** 한 탭의 예약 그룹 목록. 이름표는 만든 순서대로 1, 2, 3…(그룹이 없어지면 뒤 번호가 당겨진다). */
export function listSceneQueueGroups(
  session: Session,
  type: GenericScene['type'],
): SceneQueueGroupInfo[] {
  const byId = new Map<string, { order: number; scenes: GenericScene[]; firstIndex: number }>();
  (session.getScenes(type) as GenericScene[]).forEach((scene, firstIndex) => {
    const meta = readSceneQueueGroup(scene);
    if (!meta) return;
    const found = byId.get(meta.id);
    if (found) {
      found.scenes.push(scene);
      found.order = Math.min(found.order, meta.order);
      return;
    }
    byId.set(meta.id, { order: meta.order, scenes: [scene], firstIndex });
  });
  return Array.from(byId.entries())
    .sort(([idA, a], [idB, b]) => a.order - b.order || a.firstIndex - b.firstIndex || idA.localeCompare(idB))
    .map(([id, group], index) => ({
      version: 1 as const,
      id,
      order: group.order,
      scenes: group.scenes,
      label: String(index + 1),
      displayIndex: index,
    }));
}

export function getSceneQueueGroupInfo(
  session: Session,
  scene: GenericScene,
): SceneQueueGroupInfo | undefined {
  const meta = readSceneQueueGroup(scene);
  if (!meta) return undefined;
  return listSceneQueueGroups(session, scene.type).find((group) => group.id === meta.id);
}

/** 같은 종류의 씬 2개 이상을 새 그룹으로. 종류가 섞이면 만들지 않는다(undefined). */
export function createSceneQueueGroup(
  session: Session,
  scenes: GenericScene[],
): SceneQueueGroupInfo | undefined {
  const unique = Array.from(new Set(scenes));
  if (unique.length < 2) return undefined;
  const kind = sceneKindOf(unique);
  if (!kind) return undefined;
  const order = listSceneQueueGroups(session, kind).reduce((max, group) => Math.max(max, group.order), -1) + 1;
  const id = uuidv4();
  for (const scene of unique) {
    scene.meta.set(SCENE_QUEUE_GROUP_META_KEY, { version: 1, id, order });
  }
  return getSceneQueueGroupInfo(session, unique[0]);
}

/** 있는 그룹에 넣기. 그룹은 씬과 같은 탭에서만 찾는다. */
export function assignScenesToQueueGroup(
  session: Session,
  scenes: GenericScene[],
  groupId: string,
): boolean {
  const unique = Array.from(new Set(scenes));
  const kind = sceneKindOf(unique);
  if (!kind) return false;
  const target = listSceneQueueGroups(session, kind).find((group) => group.id === groupId);
  if (!target) return false;
  for (const scene of unique) {
    scene.meta.set(SCENE_QUEUE_GROUP_META_KEY, { version: 1, id: target.id, order: target.order });
  }
  return true;
}

export function removeScenesFromQueueGroups(scenes: GenericScene[]): number {
  let changed = 0;
  for (const scene of new Set(scenes)) {
    if (scene.meta.delete(SCENE_QUEUE_GROUP_META_KEY)) changed++;
  }
  return changed;
}

export function dissolveSceneQueueGroup(
  session: Session,
  groupId: string,
  type: GenericScene['type'],
): number {
  const target = listSceneQueueGroups(session, type).find((group) => group.id === groupId);
  return target ? removeScenesFromQueueGroups(target.scenes) : 0;
}

/** 화면 문구(우클릭 메뉴, 예약 메뉴, 카드 배지 공용). */
export const SCENE_QUEUE_GROUP_TEXT = {
  section: '예약 그룹',
  empty: '씬을 2개 이상 선택하고 우클릭(모바일은 길게 누르기) 메뉴에서 예약 그룹으로 묶어 두면, 여기서 그 씬들에만 예약할 수 있습니다.',
  reserve: (label: string) => `그룹 ${label} 예약`,
  count: (count: number) => `${count}개`,
  badge: (label: string) => `예약 그룹 ${label}`,
  menuSet: (count: number) => `선택한 씬 예약 그룹 설정 (${count})`,
  menuRemoveSelected: '선택한 씬을 예약 그룹에서 제외',
  menuDissolve: '현재 예약 그룹 해제',
  needTwo: (inpaint: boolean) => `${inpaint ? '변형' : '일반'} 씬을 2개 이상 선택한 뒤 실행해 주세요.`,
  ask: (count: number) => `선택한 ${count}개 씬의 예약 그룹을 설정합니다.`,
  askNew: '새 그룹으로 묶기',
  askAdd: (label: string) => `그룹 ${label}에 추가`,
  failed: '예약 그룹을 설정하지 못했습니다.',
  done: (count: number, label: string) => `${count}개 씬을 예약 그룹 ${label}로 설정했습니다.`,
  nothing: '해제할 예약 그룹이 없습니다.',
  removed: '예약 그룹을 해제했습니다.',
} as const;
