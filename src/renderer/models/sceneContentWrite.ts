// 생성 씬 내용 통째로 쓰기(에이전트 scene_write)의 계산 단일 출처 — 순수 TypeScript(서비스·backend·앱 상태 없음).
//
// 준비 단계(models/agent/agentSceneWrite.ts — 바뀌는가 판정·작성 방식 검사 목록)와 실행기(agentWriteRuntime.ts — 실제 대입)가
// 같은 함수를 쓴다(comboSlotOps 와 같은 꼴 — 규칙은 한 벌). 새 조각·새 id·캐릭터 방식 대입은 부르는 쪽이 함수로 넘긴다
// (조각 = PromptPiece.fromJSON + uuid, 방식 = models/sceneCharacterPrompts 의 setSceneCharacterPromptMode·getSceneCharacterPromptMode).
//
// 규칙:
//   · 준 칸만 바꾼다. 준 칸은 그 값 전체가 된다(조합이면 목록에 없는 조각은 사라짐).
//   · 「바뀌는가」는 개정 번호(agentRevision)의 조각 재료와 같은 기준 — prompt·characterPrompts·enabled !== false·name(있을 때만),
//     빈 조합(`[]`·`[[]]`)은 빈 조각 하나로 본다. 조각 id 는 재료가 아니다.
//   · 조각·씬 캐릭터 항목의 id 는 값이 아니라 객체 다시 쓰기 힌트 — 지금 그 씬에 같은 id 가 있으면 그 살아 있는 객체(첫 번째로 든 것)에
//     값을 넣어 다시 쓰고(한 객체는 한 번만 — sceneFieldUndo.restoreSlotsPreservingPieces 와 같은 규칙), 없거나 이미 쓴 id 면 새로 만든다
//     (새 id 는 부르는 쪽이 만듦 — 준 id 글자를 그대로 쓰지 않는다).
//   · 다시 쓰는 항목의 enabled 는 뜻이 같으면 옛 원시값을 그대로 둔다(undefined → true 로 바뀌어 기록만 생기는 일 방지).
//   · 씬 캐릭터 항목을 다시 쓸 때는 다른 키(fromPreset·order 등)를 보존한 새 객체로, 배열은 언제나 새 배열로 대입한다(화면 SceneEditor 와 같음).
//   · 캐릭터 방식은 지금 유효한 방식(getSceneCharacterPromptMode)과 같으면 바뀐 것으로 치지 않는다.

import { isEmptyCombo } from './comboSlotOps';
import type { MakeSlotPiece, SlotPieceLike } from './comboSlotOps';

export const SCENE_CHARACTER_MODE_NAMES = ['base', 'mix', 'scene'] as const;
export type SceneCharacterModeName = (typeof SCENE_CHARACTER_MODE_NAMES)[number];

/** 쓸 조각 하나(입력 검사를 마친 값 — name 은 normalizeSlotPieceName 을 거친 것, 빈 값 = 이름 없음) */
export interface ScenePieceSpec {
  id?: string;
  name?: string;
  prompt: string;
  characterPrompts: string[];
  enabled: boolean;
}

/** 쓸 씬 캐릭터 항목 하나 */
export interface SceneCharacterSpec {
  id?: string;
  prompt: string;
  uc: string;
  enabled: boolean;
  position: { x: number; y: number };
}

/** 씬 하나에 쓸 칸(없는 칸은 그대로). slots 의 빈 배열 = 빈 조합(지금도 빈 조합일 때만 받는다 — 부르는 쪽이 판정) */
export interface SceneContentSpec {
  slots?: ScenePieceSpec[][];
  sceneUC?: string;
  sceneCharacterUC?: string;
  sceneCharacterPrompts?: SceneCharacterSpec[];
  sceneCharacterPromptMode?: SceneCharacterModeName;
  /** 씬 전용 시드 — 정수 = 정하기, null = 비우기(화면과 같이 키 생략 = undefined 로 저장). 범위 검사는 부르는 쪽 */
  sceneSeed?: number | null;
  /** 씬 해상도(검사·64 배수 보정을 마친 값 — 1MP 판정은 부르는 쪽) */
  resolution?: SceneResolutionSpec;
}

/**
 * 씬 해상도 값 — 화면의 해상도 고르기와 같은 저장 모양: 이름 붙은 크기 = resolution 만(가로·세로 칸은 그대로 둔다 — SceneEditor·
 * 대량 작업 「해상도 변경」과 같음), custom = resolution + resolutionWidth·resolutionHeight.
 */
export interface SceneResolutionSpec {
  resolution: string;
  width?: number;
  height?: number;
}

/** 해상도 칸 쪽 모양(생성 씬·변형 씬 공용) */
export interface SceneResolutionHolder {
  resolution?: string;
  resolutionWidth?: number;
  resolutionHeight?: number;
}

/** 해상도가 바뀌는가 — 이름 붙은 크기는 이름만, custom 은 이름과 가로·세로 */
export function resolutionWouldChange(scene: SceneResolutionHolder, next: SceneResolutionSpec): boolean {
  if (scene.resolution !== next.resolution) return true;
  return next.resolution === 'custom' && (scene.resolutionWidth !== next.width || scene.resolutionHeight !== next.height);
}

/** 해상도 대입(화면과 같은 저장 모양) */
export function applyResolution(scene: SceneResolutionHolder, next: SceneResolutionSpec): void {
  scene.resolution = next.resolution;
  if (next.resolution === 'custom') {
    scene.resolutionWidth = next.width;
    scene.resolutionHeight = next.height;
  }
}

/** 되돌리기에 담을 해상도 칸 — 화면의 해상도 선택 1항목과 같은 세 칸(SceneEditor·InPaintEditor 의 editResolution) */
export const RESOLUTION_UNDO_KEYS = ['resolution', 'resolutionWidth', 'resolutionHeight'] as const;

export const SCENE_CONTENT_FIELDS = [
  'slots',
  'sceneUC',
  'sceneCharacterUC',
  'sceneCharacterPrompts',
  'sceneCharacterPromptMode',
  'sceneSeed',
  'resolution',
] as const;
export type SceneContentField = (typeof SCENE_CONTENT_FIELDS)[number];

/** 생성 씬 쪽 모양(Scene 과 일반 객체 공용) */
export interface SceneContentHolder extends SceneResolutionHolder {
  slots?: SlotPieceLike[][];
  sceneUC?: string;
  sceneCharacterUC?: string;
  sceneCharacterPrompts?: any[];
  sceneCharacterPromptMode?: string;
  useSceneCharacterPrompts?: boolean;
  sceneSeed?: number;
}

/** 시드 칸의 지금 값(숫자가 아니면 빈 값 null) — 시드 세 곳(씬 전용·변형 씬 사전 세팅·공용 설정)의 「바뀌는가」 비교 */
export const seedValueOf = (v: unknown): number | null => (typeof v === 'number' ? v : null);

/** 대입에 부르는 쪽이 넘기는 함수들 */
export interface SceneContentMakers<P extends SlotPieceLike> {
  makePiece: MakeSlotPiece<P>;
  newId: () => string;
  /** 캐릭터 방식 대입(방식과 useSceneCharacterPrompts 를 함께 — sceneCharacterPrompts.setSceneCharacterPromptMode) */
  setMode: (scene: SceneContentHolder, mode: SceneCharacterModeName) => void;
}

/** 작성 방식 검사에 넣는 글 변경 하나(promptStyleCheck 의 PromptFieldEdit 와 같은 모양) */
export interface SceneContentTextEdit {
  field: string;
  before: string;
  after: string;
}

const textOf = (v: unknown): string => (typeof v === 'string' ? v : '');

// ── 바뀌는가 ──

function pieceMaterial(p: { prompt?: string; characterPrompts?: readonly string[]; enabled?: boolean; name?: string }) {
  return {
    prompt: p.prompt ?? '',
    characterPrompts: Array.from(p.characterPrompts ?? []),
    enabled: p.enabled !== false,
    ...(p.name ? { name: p.name } : {}),
  };
}

/** 조합의 재료 — 개정 번호와 같은 정규화(빈 조합 = 빈 조각 하나) */
function slotsMaterial(slots: readonly (readonly { prompt?: string; characterPrompts?: readonly string[]; enabled?: boolean; name?: string }[])[]) {
  if (isEmptyCombo(slots, { kind: 'scene' })) return [[pieceMaterial({ prompt: '' })]];
  return slots.map((slot) => slot.map(pieceMaterial));
}

/** 조합이 바뀌는가(빈 배열 = 빈 조합) */
export function slotsWouldChange(current: readonly (readonly SlotPieceLike[])[] | undefined, next: readonly (readonly ScenePieceSpec[])[]): boolean {
  return JSON.stringify(slotsMaterial(current ?? [])) !== JSON.stringify(slotsMaterial(next));
}

/** 빈 조합(`[]`·`[[]]`)인가 */
export function isEmptySceneSlots(slots: readonly (readonly unknown[])[] | undefined): boolean {
  return isEmptyCombo(slots ?? [], { kind: 'scene' });
}

const sameMeaningEnabled = (old: unknown, next: boolean) => (old !== false) === next;

/** 씬 캐릭터 항목 목록이 바뀌는가 — 번호마다 글·네거티브·켬끔(뜻)·위치, 그리고 준 id 가 그 번호의 id 와 다른가 */
export function charactersWouldChange(current: readonly any[] | undefined, next: readonly SceneCharacterSpec[]): boolean {
  const list = current ?? [];
  if (list.length !== next.length) return true;
  return next.some((c, i) => {
    const old = list[i] ?? {};
    return (
      textOf(old.prompt) !== c.prompt ||
      textOf(old.uc) !== c.uc ||
      !sameMeaningEnabled(old.enabled, c.enabled) ||
      // 위치가 없는 옛 항목은 화면과 같이 가운데(0.5)로 본다 — 읽은 그대로 돌려줬을 때 바뀐 것으로 치지 않게
      (old.position?.x ?? 0.5) !== c.position.x ||
      (old.position?.y ?? 0.5) !== c.position.y ||
      (c.id !== undefined && c.id !== old.id)
    );
  });
}

/** 준 칸 가운데 실제로 바뀌는 칸(SCENE_CONTENT_FIELDS 순서). effectiveMode = 지금 유효한 캐릭터 방식. */
export function sceneContentChanges(
  scene: SceneContentHolder,
  spec: SceneContentSpec,
  effectiveMode: (scene: SceneContentHolder) => SceneCharacterModeName,
): SceneContentField[] {
  return SCENE_CONTENT_FIELDS.filter((field) => {
    switch (field) {
      case 'slots':
        return spec.slots !== undefined && slotsWouldChange(scene.slots, spec.slots);
      case 'sceneUC':
        return spec.sceneUC !== undefined && textOf(scene.sceneUC) !== spec.sceneUC;
      case 'sceneCharacterUC':
        return spec.sceneCharacterUC !== undefined && textOf(scene.sceneCharacterUC) !== spec.sceneCharacterUC;
      case 'sceneCharacterPrompts':
        return spec.sceneCharacterPrompts !== undefined && charactersWouldChange(scene.sceneCharacterPrompts, spec.sceneCharacterPrompts);
      case 'sceneSeed':
        return spec.sceneSeed !== undefined && seedValueOf(scene.sceneSeed) !== spec.sceneSeed;
      case 'resolution':
        return spec.resolution !== undefined && resolutionWouldChange(scene, spec.resolution);
      default:
        return spec.sceneCharacterPromptMode !== undefined && effectiveMode(scene) !== spec.sceneCharacterPromptMode;
    }
  });
}

/** 되돌리기에 담을 씬 필드(SceneFieldKey) — 캐릭터 방식은 useSceneCharacterPrompts 와 함께 */
export function sceneContentUndoKeys(fields: readonly SceneContentField[]): string[] {
  return fields.reduce<string[]>(
    (acc, f) =>
      acc.concat(
        f === 'sceneCharacterPromptMode'
          ? ['sceneCharacterPromptMode', 'useSceneCharacterPrompts']
          : f === 'resolution'
            ? Array.from(RESOLUTION_UNDO_KEYS)
            : [f],
      ),
    [],
  );
}

// ── id 짝짓기(대입과 작성 방식 검사가 같은 규칙) ──

/** id → 그 id 가 든 첫 객체(빈 id 는 뺌) */
function liveById<T extends { id?: unknown }>(items: readonly T[]): Map<string, T> {
  const live = new Map<string, T>();
  for (const item of items) {
    const id = item?.id;
    if (typeof id === 'string' && id !== '' && !live.has(id)) live.set(id, item);
  }
  return live;
}

/** 새 목록의 항목마다 다시 쓸 옛 객체(같은 id — 한 객체는 한 번만) 또는 undefined */
function pairById<T extends { id?: unknown }>(old: readonly T[], next: readonly { id?: string }[]): (T | undefined)[] {
  const live = liveById(old);
  const used = new Set<T>();
  return next.map((n) => {
    const hit = n.id !== undefined ? live.get(n.id) : undefined;
    if (!hit || used.has(hit)) return undefined;
    used.add(hit);
    return hit;
  });
}

// ── 대입 ──

/** 새 조합 — 같은 id 의 살아 있는 조각은 값을 넣어 다시 쓰고, 나머지는 새 조각(makePiece) */
export function nextSceneSlots<P extends SlotPieceLike>(
  current: readonly (readonly P[])[] | undefined,
  next: readonly (readonly ScenePieceSpec[])[],
  makePiece: MakeSlotPiece<P>,
): P[][] {
  const flatOld = (current ?? []).reduce<P[]>((acc, slot) => acc.concat(slot), []);
  const flatNew = next.reduce<ScenePieceSpec[]>((acc, slot) => acc.concat(slot), []);
  const pairs = pairById(flatOld, flatNew);
  let k = 0;
  return next.map((slot) =>
    slot.map((spec) => {
      const hit = pairs[k++];
      if (!hit) {
        return makePiece({
          prompt: spec.prompt,
          characterPrompts: Array.from(spec.characterPrompts),
          enabled: spec.enabled,
          ...(spec.name !== undefined ? { name: spec.name } : {}),
        });
      }
      hit.prompt = spec.prompt;
      hit.characterPrompts = Array.from(spec.characterPrompts);
      if (!sameMeaningEnabled(hit.enabled, spec.enabled)) hit.enabled = spec.enabled;
      hit.name = spec.name;
      return hit;
    }),
  );
}

/** 새 씬 캐릭터 목록 — 같은 id 의 항목은 다른 키를 보존한 새 객체, 나머지는 새 id(화면 「캐릭터 추가」와 같은 모양) */
export function nextSceneCharacters(current: readonly any[] | undefined, next: readonly SceneCharacterSpec[], newId: () => string): any[] {
  const pairs = pairById(current ?? [], next);
  return next.map((c, i) => {
    const old = pairs[i];
    const position = { x: c.position.x, y: c.position.y };
    if (!old) return { id: newId(), prompt: c.prompt, uc: c.uc, position, enabled: c.enabled };
    return { ...old, prompt: c.prompt, uc: c.uc, position, ...(sameMeaningEnabled(old.enabled, c.enabled) ? {} : { enabled: c.enabled }) };
  });
}

/** 바뀌는 칸(fields — sceneContentChanges 의 결과)만 씬에 대입한다. 부르는 쪽이 되돌리기 기록·MobX 액션으로 감싼다. */
export function applySceneContent<P extends SlotPieceLike>(
  scene: SceneContentHolder,
  spec: SceneContentSpec,
  fields: readonly SceneContentField[],
  makers: SceneContentMakers<P>,
): void {
  for (const field of fields) {
    if (field === 'slots' && spec.slots !== undefined) {
      scene.slots = nextSceneSlots(scene.slots as P[][] | undefined, spec.slots, makers.makePiece);
    } else if (field === 'sceneUC' && spec.sceneUC !== undefined) {
      scene.sceneUC = spec.sceneUC;
    } else if (field === 'sceneCharacterUC' && spec.sceneCharacterUC !== undefined) {
      scene.sceneCharacterUC = spec.sceneCharacterUC;
    } else if (field === 'sceneCharacterPrompts' && spec.sceneCharacterPrompts !== undefined) {
      scene.sceneCharacterPrompts = nextSceneCharacters(scene.sceneCharacterPrompts, spec.sceneCharacterPrompts, makers.newId);
    } else if (field === 'sceneCharacterPromptMode' && spec.sceneCharacterPromptMode !== undefined) {
      makers.setMode(scene, spec.sceneCharacterPromptMode);
    } else if (field === 'sceneSeed' && spec.sceneSeed !== undefined) {
      // 화면 SceneSeedInput 과 같은 저장 모양 — 비움 = undefined(직렬화에서 키 생략)
      scene.sceneSeed = spec.sceneSeed === null ? undefined : spec.sceneSeed;
    } else if (field === 'resolution' && spec.resolution !== undefined) {
      applyResolution(scene, spec.resolution);
    }
  }
}

// ── 작성 방식 검사에 넣을 글 변경 ──

/**
 * 바뀌는 칸의 글 변경(작성 방식 검사 대상). 이름표는 scene_prompt_edit 와 같은 말투(「씬:조각(열,행)」 등).
 *   · 조각 글: 새 글이 그 씬의 옛 조각 글 가운데 하나와 글자까지 같으면 넣지 않는다(자리만 옮긴 것). 아니면 before = 같은 id 로 다시 쓰는
 *     조각의 옛 글 → 없으면 같은 자리(열·행)의 옛 글 → 없으면 ''. 조각의 캐릭터 덧붙임 칸도 같은 짝짓기로 칸 번호마다(옛 덧붙임 글과
 *     같으면 넣지 않음).
 *   · 씬 캐릭터 항목의 글·네거티브: before = 같은 id → 같은 번호 → ''.
 *   · 씬 네거티브·씬 캐릭터 네거티브: 그대로 전/후.
 * before 와 after 가 같은 것은 넣지 않는다.
 */
export function sceneContentTextEdits(
  sceneName: string,
  scene: SceneContentHolder,
  spec: SceneContentSpec,
  fields: readonly SceneContentField[],
): SceneContentTextEdit[] {
  let out: SceneContentTextEdit[] = [];
  const add = (field: string, before: string, after: string) => {
    if (before !== after) out = out.concat([{ field, before, after }]);
  };
  if (fields.includes('slots') && spec.slots !== undefined) {
    const oldSlots = scene.slots ?? [];
    const flatOld = oldSlots.reduce<SlotPieceLike[]>((acc, slot) => acc.concat(slot), []);
    const flatNew = spec.slots.reduce<ScenePieceSpec[]>((acc, slot) => acc.concat(slot), []);
    const pairs = pairById(flatOld, flatNew);
    const oldPrompts = new Set(flatOld.map((p) => textOf(p.prompt)));
    const oldCharacters = new Set(flatOld.reduce<string[]>((acc, p) => acc.concat(Array.from(p.characterPrompts ?? []).map(textOf)), []));
    let k = 0;
    spec.slots.forEach((slot, c) =>
      slot.forEach((p, r) => {
        const old = pairs[k++] ?? oldSlots[c]?.[r];
        const pos = `(${c},${r})`;
        if (!oldPrompts.has(p.prompt)) add(`${sceneName}:조각${pos}`, textOf(old?.prompt), p.prompt);
        p.characterPrompts.forEach((text, j) => {
          if (!oldCharacters.has(text)) add(`${sceneName}:조각${pos} 캐릭터 ${j}`, textOf(old?.characterPrompts?.[j]), text);
        });
      }),
    );
  }
  if (fields.includes('sceneUC') && spec.sceneUC !== undefined) add(`${sceneName}:씬 네거티브`, textOf(scene.sceneUC), spec.sceneUC);
  if (fields.includes('sceneCharacterUC') && spec.sceneCharacterUC !== undefined) {
    add(`${sceneName}:씬 캐릭터 네거티브`, textOf(scene.sceneCharacterUC), spec.sceneCharacterUC);
  }
  if (fields.includes('sceneCharacterPrompts') && spec.sceneCharacterPrompts !== undefined) {
    const oldList = scene.sceneCharacterPrompts ?? [];
    const pairs = pairById(oldList, spec.sceneCharacterPrompts);
    spec.sceneCharacterPrompts.forEach((c, i) => {
      const old = pairs[i] ?? oldList[i];
      add(`${sceneName}:캐릭터 ${i}`, textOf(old?.prompt), c.prompt);
      add(`${sceneName}:캐릭터 ${i} 네거티브`, textOf(old?.uc), c.uc);
    });
  }
  return out;
}

// ── 변형 씬(scene_write 의 type 'inpaint' — 빈 곳 메우기 1차) ──
//
// 규칙(새로 만들지 않고 이미 있는 것을 그대로):
//   · 조합의 재료 = 개정 번호(agentRevision)와 같은 정규화 — 변형 씬의 빈 조합(`[]`)은 preset.prompt 한 조각
//     (comboSlotOps.variantFirstSlots — 조합 에디터 탭이 빈 조합에 만드는 첫 조각과 같음).
//   · 첫 조각(1열 1행)과 preset.prompt 의 이중 보관 = scene_prompt_edit 의 piece_prompt 와 같은 규칙: 지금 preset.prompt 가 지금 첫 조각 글과
//     글자까지 같을 때만 새 첫 조각 글로 함께 바꾼다. 빈 조합이면 첫 조각이 preset.prompt 에서 만들어지므로 언제나 함께 바뀐다
//     (scene_prompt_edit 가 빈 조합의 첫 조각 글을 preset.prompt 에 쓰는 것과 같은 결과).
//   · 프롬프트 칸 글·캐릭터 항목·강도·노이즈는 준 것만, 준 값 전체로. 캐릭터 항목은 생성 씬 sceneCharacterPrompts 와 같은 짝짓기.
//   · 바뀐 칸 이름: 'slots' · 'preset.<칸>'(preset.prompt·preset.characterPrompts·preset.strength·preset.noise·preset.seed 등).
//   · 시드(preset.seed, 2026-12-06): null = 비움 → undefined 로 대입(화면 시드 입력과 같음). 지금 값이 숫자가 아니면(null·undefined) 빈 값으로 본다.

/** 변형 씬 하나에 쓸 칸(없는 칸은 그대로). texts = 사전 세팅의 프롬프트 칸(부르는 쪽이 작업 종류 정의로 거른 것) */
export interface VariantContentSpec {
  slots?: ScenePieceSpec[][];
  texts?: Record<string, string>;
  characterPrompts?: SceneCharacterSpec[];
  strength?: number;
  noise?: number;
  /** 사전 세팅 시드 — 정수 = 정하기, null = 비우기(화면 시드 입력과 같이 undefined 로 저장). 시드 칸 유무·범위는 부르는 쪽 */
  seed?: number | null;
  /** 씬 해상도(생성 씬과 같은 값·같은 저장 모양 — 씬 필드라 바뀐 칸 이름은 'resolution') */
  resolution?: SceneResolutionSpec;
}

/** 변형 씬 쪽 모양(InpaintScene 과 일반 객체 공용) */
export interface VariantContentHolder extends SceneResolutionHolder {
  slots?: SlotPieceLike[][];
  preset?: Record<string, any> | null;
}

export interface VariantContentMakers<P extends SlotPieceLike> {
  makePiece: MakeSlotPiece<P>;
  newId: () => string;
  /** 강도·노이즈 대입(undefined = 그 값은 그대로) — 화면 일괄 강도 적용(variantBatch.applyStrengthBatch)과 같은 함수를 넘긴다 */
  setStrengthNoise: (holder: VariantContentHolder, strength: number | undefined, noise: number | undefined) => void;
}

/** 변형 씬 조합의 재료 — 빈 조합 = preset.prompt 한 조각 */
function variantSlotsMaterial(slots: readonly (readonly SlotPieceLike[])[] | readonly (readonly ScenePieceSpec[])[], presetPrompt: unknown) {
  if (isEmptyCombo(slots, { kind: 'variant', presetPrompt: textOf(presetPrompt) })) return [[pieceMaterial({ prompt: textOf(presetPrompt) })]];
  return (slots as readonly (readonly SlotPieceLike[])[]).map((slot) => slot.map(pieceMaterial));
}

/** 변형 씬 조합이 바뀌는가(빈 배열 = 빈 조합) */
export function variantSlotsWouldChange(holder: VariantContentHolder, next: readonly (readonly ScenePieceSpec[])[]): boolean {
  const presetPrompt = holder.preset?.prompt;
  return JSON.stringify(variantSlotsMaterial(holder.slots ?? [], presetPrompt)) !== JSON.stringify(variantSlotsMaterial(next, presetPrompt));
}

/** slots 를 쓰면 preset.prompt 가 무엇이 되는가(이중 보관 — 머리 규칙). undefined = 그대로 */
function syncedPresetPrompt(holder: VariantContentHolder, next: readonly (readonly ScenePieceSpec[])[]): string | undefined {
  const preset = holder.preset;
  const newFirst = next[0]?.[0]?.prompt;
  if (!preset || newFirst === undefined) return undefined;
  const cur = holder.slots ?? [];
  if (cur.length === 0) return textOf(preset.prompt) !== newFirst ? newFirst : undefined;
  return preset.prompt === cur[0]?.[0]?.prompt && preset.prompt !== newFirst ? newFirst : undefined;
}

/** 준 칸 가운데 실제로 바뀌는 칸 */
export function variantContentChanges(holder: VariantContentHolder, spec: VariantContentSpec): string[] {
  const preset = holder.preset ?? {};
  let out: string[] = [];
  if (spec.slots !== undefined && variantSlotsWouldChange(holder, spec.slots)) {
    out = out.concat(['slots']);
    if (syncedPresetPrompt(holder, spec.slots) !== undefined) out = out.concat(['preset.prompt']);
  }
  for (const key of Object.keys(spec.texts ?? {})) {
    const field = `preset.${key}`;
    if (!out.includes(field) && textOf(preset[key]) !== (spec.texts as Record<string, string>)[key]) out = out.concat([field]);
  }
  if (spec.characterPrompts !== undefined && charactersWouldChange(preset.characterPrompts, spec.characterPrompts)) {
    out = out.concat(['preset.characterPrompts']);
  }
  if (spec.strength !== undefined && preset.strength !== spec.strength) out = out.concat(['preset.strength']);
  if (spec.noise !== undefined && preset.noise !== spec.noise) out = out.concat(['preset.noise']);
  if (spec.seed !== undefined && seedValueOf(preset.seed) !== spec.seed) out = out.concat(['preset.seed']);
  if (spec.resolution !== undefined && resolutionWouldChange(holder, spec.resolution)) out = out.concat(['resolution']);
  return out;
}

/** 되돌리기에 담을 칸(variantSceneUndo 의 VariantFieldKeys 모양) */
export function variantContentUndoKeys(fields: readonly string[]): { scene: string[]; preset: string[] } {
  return {
    scene: (fields.includes('slots') ? ['slots'] : []).concat(fields.includes('resolution') ? Array.from(RESOLUTION_UNDO_KEYS) : []),
    preset: fields.filter((f) => f.startsWith('preset.')).map((f) => f.slice('preset.'.length)),
  };
}

/** 바뀌는 칸(fields — variantContentChanges 의 결과)만 대입한다. 부르는 쪽이 되돌리기 기록·MobX 액션으로 감싼다. */
export function applyVariantContent<P extends SlotPieceLike>(
  holder: VariantContentHolder,
  spec: VariantContentSpec,
  fields: readonly string[],
  makers: VariantContentMakers<P>,
): void {
  const preset = holder.preset;
  if (fields.includes('slots') && spec.slots !== undefined) {
    // 이중 보관 판정은 조각을 다시 쓰기 전의 첫 조각 글로(nextSceneSlots 가 같은 id 의 조각 객체를 제자리에서 바꾼다)
    const synced = syncedPresetPrompt(holder, spec.slots);
    holder.slots = nextSceneSlots(holder.slots as P[][] | undefined, spec.slots, makers.makePiece);
    if (synced !== undefined && preset) preset.prompt = synced;
  }
  if (fields.includes('resolution') && spec.resolution !== undefined) applyResolution(holder, spec.resolution);
  if (!preset) return;
  for (const key of Object.keys(spec.texts ?? {})) {
    if (fields.includes(`preset.${key}`)) preset[key] = (spec.texts as Record<string, string>)[key];
  }
  if (fields.includes('preset.characterPrompts') && spec.characterPrompts !== undefined) {
    preset.characterPrompts = nextSceneCharacters(preset.characterPrompts, spec.characterPrompts, makers.newId);
  }
  const strength = fields.includes('preset.strength') ? spec.strength : undefined;
  const noise = fields.includes('preset.noise') ? spec.noise : undefined;
  if (strength !== undefined || noise !== undefined) makers.setStrengthNoise(holder, strength, noise);
  if (fields.includes('preset.seed') && spec.seed !== undefined) preset.seed = spec.seed === null ? undefined : spec.seed;
}

/** 바뀌는 칸의 글 변경(작성 방식 검사 대상) — 조각은 생성 씬과 같은 규칙(빈 조합의 옛 첫 조각 = preset.prompt), 프롬프트 칸은 「씬:칸」 */
export function variantContentTextEdits(
  sceneName: string,
  holder: VariantContentHolder,
  spec: VariantContentSpec,
  fields: readonly string[],
): SceneContentTextEdit[] {
  const preset = holder.preset ?? {};
  let out: SceneContentTextEdit[] = [];
  const add = (field: string, before: string, after: string) => {
    if (before !== after) out = out.concat([{ field, before, after }]);
  };
  if (fields.includes('slots') && spec.slots !== undefined) {
    const cur = holder.slots ?? [];
    const oldSlots = cur.length === 0 ? [[{ prompt: textOf(preset.prompt), characterPrompts: [] as string[] }]] : cur;
    out = out.concat(sceneContentTextEdits(sceneName, { slots: oldSlots as SlotPieceLike[][] }, { slots: spec.slots }, ['slots']));
  }
  for (const key of Object.keys(spec.texts ?? {})) {
    if (fields.includes(`preset.${key}`)) add(`${sceneName}:${key}`, textOf(preset[key]), (spec.texts as Record<string, string>)[key]);
  }
  if (fields.includes('preset.characterPrompts') && spec.characterPrompts !== undefined) {
    const oldList: any[] = Array.isArray(preset.characterPrompts) ? preset.characterPrompts : [];
    const pairs = pairById(oldList, spec.characterPrompts);
    spec.characterPrompts.forEach((c, i) => {
      const old = pairs[i] ?? oldList[i];
      add(`${sceneName}:캐릭터 ${i}`, textOf(old?.prompt), c.prompt);
      add(`${sceneName}:캐릭터 ${i} 네거티브`, textOf(old?.uc), c.uc);
    });
  }
  return out;
}

/** 조합의 열·조각 수 */
export function sceneSlotCounts(slots: readonly (readonly unknown[])[] | undefined): { columns: number; pieces: number } {
  const list = slots ?? [];
  return { columns: list.length, pieces: list.reduce((n, slot) => n + slot.length, 0) };
}
