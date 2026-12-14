// 씬 묶음(2026-12-14 사용자 요청): 미리 정해 둔 씬들에 한 번에 예약하기 위한 이름 붙은 묶음.
//
// 저장 = 씬마다의 메타(Scene.meta·InpaintScene.meta, 시드 그룹과 같은 자리)에 「이 씬이 든 묶음 이름들」을 적는다.
// 따로 목록을 두지 않으므로 씬 이름을 바꾸면 그대로 따라가고, 씬을 지우면 묶음에서 빠지며, 휴지통에서 되살리면
// 다시 들어온다. 묶음은 「그 이름을 가진 씬이 하나라도 있을 때」만 존재한다(빈 묶음 없음).
// 묶음은 탭(씬 종류)별로 따로다. 같은 이름이 두 탭에 있어도 서로 다른 묶음이다.
// 메타를 통째로 옮기는 복사(씬 복제, 다른 프로젝트로 복사)는 묶음 이름도 함께 옮긴다.
// 되돌리기 대상이 아니다(SPEC 「제외 범위」). 서비스·backend 를 import 하지 않는다(순수 함수, jest sceneSets.test.ts).
import type { GenericScene, InpaintScene, Scene, Session } from './types';

export const SCENE_SET_META_KEY = '__sdstudioSceneSetsV1';
export const SCENE_SET_NAME_MAX = 40;

export type SceneSetKind = 'scene' | 'inpaint';
type SetScene = Scene | InpaintScene;

export interface SceneSetInfo {
  name: string;
  /** 탭 순서대로 */
  scenes: GenericScene[];
}

/** 이름 다듬기: 앞뒤 공백 제거, 연속 공백은 하나로. 비었거나 너무 길면 undefined. */
export function normalizeSceneSetName(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const name = raw.replace(/\s+/g, ' ').trim();
  if (!name || name.length > SCENE_SET_NAME_MAX) return undefined;
  return name;
}

/** 이 씬이 든 묶음 이름들. 손상값·모르는 모양은 없음으로 본다. */
export function readSceneSets(scene: GenericScene | undefined): string[] {
  const raw = (scene as SetScene | undefined)?.meta?.get?.(SCENE_SET_META_KEY);
  if (!raw || typeof raw !== 'object' || raw.version !== 1 || !Array.isArray(raw.names)) return [];
  const names: string[] = [];
  for (const item of raw.names) {
    const name = normalizeSceneSetName(item);
    if (name && !names.includes(name)) names.push(name);
  }
  return names;
}

function writeSceneSets(scene: GenericScene, names: string[]): void {
  const meta = (scene as SetScene).meta;
  if (!meta) return;
  if (names.length === 0) meta.delete(SCENE_SET_META_KEY);
  else meta.set(SCENE_SET_META_KEY, { version: 1, names });
}

/** 한 탭의 묶음 목록(이름순). */
export function listSceneSets(session: Session, type: SceneSetKind): SceneSetInfo[] {
  const byName = new Map<string, GenericScene[]>();
  for (const scene of session.getScenes(type)) {
    for (const name of readSceneSets(scene)) {
      const found = byName.get(name);
      if (found) found.push(scene);
      else byName.set(name, [scene]);
    }
  }
  return Array.from(byName.entries())
    .sort(([a], [b]) => a.localeCompare(b, 'ko'))
    .map(([name, scenes]) => ({ name, scenes }));
}

/** 묶음에 든 씬(탭 순서). 없는 묶음이면 빈 배열. */
export function scenesOfSceneSet(session: Session, type: SceneSetKind, name: string): GenericScene[] {
  return session.getScenes(type).filter((scene) => readSceneSets(scene).includes(name));
}

/**
 * 묶음 저장: 이 탭에서 그 이름의 묶음이 **정확히 scenes** 가 되게 한다(같은 이름이 있으면 바꿔치기).
 * 다른 종류의 씬은 무시한다. 돌려주는 값 = 묶음에 든 씬 수(0 이면 저장하지 않음).
 */
export function saveSceneSet(
  session: Session,
  type: SceneSetKind,
  rawName: string,
  scenes: readonly GenericScene[],
): number {
  const name = normalizeSceneSetName(rawName);
  if (!name) return 0;
  const members = new Set(scenes.filter((scene) => scene.type === type));
  if (members.size === 0) return 0;
  for (const scene of session.getScenes(type)) {
    const names = readSceneSets(scene);
    const has = names.includes(name);
    if (members.has(scene) && !has) writeSceneSets(scene, [...names, name]);
    else if (!members.has(scene) && has) writeSceneSets(scene, names.filter((n) => n !== name));
  }
  return scenesOfSceneSet(session, type, name).length;
}

/** 묶음 지우기(씬은 그대로). 돌려주는 값 = 묶음에서 뺀 씬 수. */
export function deleteSceneSet(session: Session, type: SceneSetKind, name: string): number {
  let changed = 0;
  for (const scene of session.getScenes(type)) {
    const names = readSceneSets(scene);
    if (!names.includes(name)) continue;
    writeSceneSets(scene, names.filter((n) => n !== name));
    changed++;
  }
  return changed;
}

export const SCENE_SET_TEXT = {
  section: '씬 묶음',
  empty: '씬을 선택한 뒤 묶음으로 저장해 두면, 다음부터 그 씬들에 한 번에 예약할 수 있습니다.',
  count: (n: number) => `${n}개`,
  reserveLabel: (name: string, n: number) => `「${name}」 묶음의 씬 ${n}개에 예약 추가`,
  select: '묶음의 씬을 선택',
  remove: '묶음 삭제',
  save: (n: number) => (n > 0 ? `선택한 씬을 묶음으로 저장 (${n})` : '선택한 씬을 묶음으로 저장'),
  askName: '묶음 이름을 입력하세요.',
  badName: `묶음 이름은 1자에서 ${SCENE_SET_NAME_MAX}자까지 쓸 수 있습니다.`,
  askOverwrite: (name: string, n: number) =>
    `「${name}」 묶음이 이미 있습니다. 지금 선택한 씬 ${n}개로 바꿀까요?`,
  overwrite: '바꾸기',
  saved: (name: string, n: number) => `「${name}」 묶음에 씬 ${n}개를 저장했습니다.`,
  askRemove: (name: string) => `「${name}」 묶음을 지울까요? 씬과 이미지는 그대로 남습니다.`,
  removed: (name: string) => `「${name}」 묶음을 지웠습니다.`,
  selected: (name: string, n: number) => `「${name}」 묶음의 씬 ${n}개를 선택했습니다.`,
} as const;
