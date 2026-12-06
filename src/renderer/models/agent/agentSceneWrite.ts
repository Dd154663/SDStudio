// AI 에이전트 — scene_write(생성 씬 여러 개의 내용 통째로 쓰기). 순수 TypeScript — 앱은 deps(실행기)로만 고친다.
//
// · 원칙(사용자 결정): 준 칸만 바꾼다 / 읽는 모양 = 쓰는 모양(scene_list 의 names 가 준 items[] 를 고쳐 그대로 넣음) /
//   에이전트가 정할 수 없는 칸은 받지 않는다. 읽기가 내는 읽기 전용 칸(READ_ONLY_KEYS)은 와도 무시하고, 그 밖의 모르는 칸은 거부한다
//   (오타 방지 — 사유에 받는 칸 목록). 그래서 입력 스키마의 scenes 항목에는 additionalProperties false 를 두지 않는다.
// · 받는 칸: slots(열마다 조각 객체) · sceneUC · sceneCharacterUC · sceneCharacterPrompts · sceneCharacterPromptMode · sceneSeed(씬 전용 시드 —
//   정수 0~2^32−1 = 정하기, null = 비우기, 화면 SceneSeedInput 과 같은 판정·저장 모양, 2026-12-06). 해상도·meta·이미지는 받지 않는다.
//   변형 씬은 아래(최상위 type 'inpaint').
// · 계산은 models/sceneContentWrite.ts 한 곳 — 이 파일은 그 함수로 「바뀌는가」와 작성 방식 검사 목록을 만들고, 실행기(applySceneContents)가
//   같은 모듈의 applySceneContent 로 진짜 씬에 대입한다. 지금 유효한 캐릭터 방식은 실행기의 sceneCharacterPromptModeOf(단일 출처
//   models/sceneCharacterPrompts 의 getSceneCharacterPromptMode)로 본다.
// · 전부 아니면 전무: 씬 하나라도 문제(없음·개정 번호 다름·모양 문제)가 있으면 아무것도 바꾸지 않고 사유를 모두 답한다.
// · 되돌리기: 실행기 applySceneContents 한 번 = editScenesFields 1항목(바뀌는 씬만, 바뀌는 칸의 합집합).
// · 배열 변경 메서드를 쓰지 않는다(소스 검사).
// · 변형 씬(빈 곳 메우기 1차 — 최상위 type 'inpaint', 한 호출 = 한 type): 받는 칸 name·revision·slots(조합을 쓰는 씬만 — comboMode.isComboVariant)·
//   preset(사전 세팅 — 그 작업 종류의 프롬프트 칸 글(promptVarKind 'text'), characterPrompts(생성 씬 sceneCharacterPrompts 와 같은 모양·짝짓기),
//   strength(강도가 있는 작업 종류 — 화면 일괄 강도와 같은 판정)·noise(I2I 만) 0~1·0.01 반올림, seed(시드 입력 줄이 있는 작업 종류 —
//   agentPromptTools.hasSeedField, 정수 1~2^32−1 또는 null = 비움, 2026-12-06)). 변형 씬 항목의 sceneSeed 는 preset.seed 를 가리키며 거부.
//   preset 의 그 밖의 칸은 읽기 모양에 있으면 무시,
//   없으면 거부. 조합 씬의 preset.prompt 는 첫 조각과 이중 보관이라 무시하고(slots 로), 첫 조각과의 동기는 scene_edit 와 같은 규칙
//   (sceneContentWrite.applyVariantContent). 기록 = 실행기 applyVariantContents 한 번 = editVariantScenesFields 1항목.

import { ActionInputError, readArgs } from './agentActions';
import type { ActionContext, ActionDef, AgentSceneRef } from './agentActions';
import type { AgentToolResult } from './agentEndpoint';
import { PIECE_NAME_MAX_LENGTH } from './agentComboEdit';
import { revisionOfScene } from './agentRevision';
import { ADD_COLUMN_PIECES_MAX, ADD_COLUMNS_MAX, GROUP_SEED_MAX } from './agentSceneArrange';
import { SCENE_DETAIL_NAMES_MAX, SCENE_NAME_MAX_LENGTH } from './agentToolDefs';
import {
  ALL_OR_NOTHING_HEAD,
  CHARACTER_INDEX_MAX,
  executeWrite,
  PREVIEW_NOTE,
  refusal,
  requireWriteSession,
  REVISION_MAX_LENGTH,
  revisionProblem,
  sizedPreview,
  sizedResult,
  styleReport,
  UNDO_HINT,
  WRITE_TEXT_MAX_LENGTH,
  writerAvailable,
} from './agentWriteShared';
import type { AgentSceneContentWrite, AgentVariantContentWrite, Prepared, WriteProblem } from './agentWriteShared';
import type { PromptFieldEdit, PromptStyleCheckResult } from './promptStyleCheck';
import type { AgentReadDeps, AgentSceneView, AgentSessionView } from './agentReadTools';
import { hasSeedField, promptVarKind, SEED_FIELD } from './agentPromptTools';
import { isComboVariant } from '../comboMode';
import { normalizeSlotPieceName } from '../comboSlotOps';
import {
  isEmptySceneSlots,
  SCENE_CHARACTER_MODE_NAMES,
  sceneContentChanges,
  sceneContentTextEdits,
  sceneContentUndoKeys,
  sceneSlotCounts,
  variantContentChanges,
  variantContentTextEdits,
  variantContentUndoKeys,
  variantSlotsWouldChange,
} from '../sceneContentWrite';
import type {
  SceneCharacterModeName,
  SceneCharacterSpec,
  SceneContentField,
  SceneContentHolder,
  SceneContentSpec,
  ScenePieceSpec,
  VariantContentHolder,
  VariantContentSpec,
} from '../sceneContentWrite';

/** 한 호출의 조각 수 합계 상한 */
export const SCENE_WRITE_PIECES_MAX = 2000;
/** 조각·씬 캐릭터 항목의 id 글자 수 상한 */
const ID_MAX_LENGTH = 100;
/** 조각의 캐릭터 덧붙임 칸 수·씬 캐릭터 항목 수 상한 */
const CHARACTER_SLOTS_MAX = CHARACTER_INDEX_MAX + 1;

/** 받는 칸(scenes 항목) */
export const SCENE_WRITE_KEYS = [
  'name',
  'revision',
  'slots',
  'sceneUC',
  'sceneCharacterUC',
  'sceneCharacterPrompts',
  'sceneCharacterPromptMode',
  'sceneSeed',
] as const;
/** 상세 읽기가 내는 읽기 전용 칸 — 와도 무시(읽은 것을 그대로 돌려줄 수 있게). type 은 따로 본다('inpaint' 면 거부). */
export const SCENE_WRITE_READ_ONLY_KEYS = [
  'project',
  'type',
  'resolution',
  'counts',
  'meta',
  'combination',
  'missingPieces',
  'useSceneCharacterPrompts',
] as const;
/** 씬 전용 시드의 범위 — 화면 SceneSeedInput 의 isValidNaiSeed(0~MAX_NAI_SEED 정수)와 같다 */
export const SCENE_SEED_MIN = 0;
/** 변형 씬 사전 세팅 시드의 범위 — 화면 NullIntInput 은 0 이하를 빈 값으로 돌리고, 생성은 MAX_NAI_SEED 를 넘는 값을 쓰지 않는다 */
export const PRESET_SEED_MIN = 1;
export const SCENE_WRITE_SEED_IN_VARIANT_REASON = '변형 씬에는 「sceneSeed」 칸이 없습니다 — 변형 씬의 시드는 preset.seed 로 쓰세요.';

/** 시드 값 — 정수 min~GROUP_SEED_MAX 또는 null(비움). 아니면 사유 글 */
export function seedInputProblem(v: unknown, min: number, label: string): string | undefined {
  if (v === null) return undefined;
  if (typeof v === 'number' && Number.isInteger(v) && v >= min && v <= GROUP_SEED_MAX) return undefined;
  return `${label} 는 ${min}~${GROUP_SEED_MAX} 사이의 정수여야 합니다(비우려면 null).`;
}
const PIECE_KEYS = ['id', 'name', 'prompt', 'characterPrompts', 'enabled'] as const;
const CHARACTER_KEYS = ['id', 'prompt', 'uc', 'enabled', 'position'] as const;
/** 씬 캐릭터 항목에서 읽기만 나오는 칸 — 와도 무시 */
const CHARACTER_IGNORED_KEYS = ['fromPreset', 'order'] as const;

export const SCENE_WRITE_INPAINT_REASON = "변형 씬은 최상위 type 을 'inpaint' 로 주세요(한 호출 = 한 type).";
export const SCENE_WRITE_SCENE_IN_VARIANT_REASON = "생성 씬은 최상위 type 을 'scene'(또는 생략)으로 주세요(한 호출 = 한 type).";
export const SCENE_WRITE_EMPTY_SLOTS_REASON =
  '빈 조합(열 없음·빈 열)으로는 쓰지 않습니다 — 조각이 하나 이상 든 열을 넣으세요(지금도 빈 조합인 씬은 읽은 그대로 돌려줘도 됩니다).';
export const SCENE_WRITE_NOT_COMBO_REASON =
  '이 변형 씬은 조합을 쓰지 않아 slots 를 바꿀 수 없습니다 — 프롬프트는 preset.prompt 로 쓰세요(slots 는 읽은 그대로 두거나 빼세요).';

/** 변형 씬 항목에서 받는 칸 */
export const SCENE_WRITE_VARIANT_KEYS = ['name', 'revision', 'slots', 'preset'] as const;
/** 변형 씬 상세 읽기가 내는 읽기 전용 칸 — 와도 무시 */
export const SCENE_WRITE_VARIANT_READ_ONLY_KEYS = [
  'project',
  'type',
  'resolution',
  'counts',
  'meta',
  'combination',
  'missingPieces',
  'workflowType',
  'workflowTitle',
  'sceneRef',
  'hasSourceImage',
  'mirrorCropX',
  'comboMode',
] as const;
/** 생성 씬에만 있는 칸 — 변형 씬 항목에 오면 preset 의 칸을 가리키며 거부 */
const GENERATION_ONLY_KEYS = ['sceneUC', 'sceneCharacterUC', 'sceneCharacterPrompts', 'sceneCharacterPromptMode', 'useSceneCharacterPrompts', 'sceneSeed'] as const;

export interface SceneWriteItem {
  at: number;
  name: string;
  revision: string;
  spec: SceneContentSpec;
}

/** 변형 씬 항목 하나 — preset 의 칸은 씬의 작업 종류에 따라 준비 단계에서 거른다 */
export interface VariantWriteItem {
  at: number;
  name: string;
  revision: string;
  slots?: ScenePieceSpec[][];
  preset?: Record<string, unknown>;
}

export interface SceneWriteInput {
  /** 없으면 'scene'(옛 모양) */
  type?: 'scene' | 'inpaint';
  scenes: SceneWriteItem[];
  /** type 'inpaint' 의 항목(그때 scenes 는 빈 배열) */
  variants?: VariantWriteItem[];
}

// ── 1. 입력 검증 ──

function checkKeys(obj: Record<string, unknown>, where: string, accepted: readonly string[], ignored: readonly string[]): void {
  for (const key of Object.keys(obj)) {
    if (accepted.includes(key) || ignored.includes(key)) continue;
    const tail = ignored.length > 0 ? ` (읽기만 나오는 ${ignored.join(', ')} 는 와도 무시)` : '';
    throw new ActionInputError(`${where}: 알 수 없는 칸 「${key}」 — 받는 칸: ${accepted.join(', ')}${tail}`);
  }
}

function asObject(raw: unknown, where: string): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new ActionInputError(`${where} 는 객체여야 합니다.`);
  return raw as Record<string, unknown>;
}

function str(obj: Record<string, unknown>, key: string, where: string, max: number, required = false): string | undefined {
  const v = obj[key];
  if (v === undefined) {
    if (required) throw new ActionInputError(`${where}: ${key} 가 필요합니다.`);
    return undefined;
  }
  if (typeof v !== 'string' || v.length > max) throw new ActionInputError(`${where}: ${key} 는 ${max}자 이하의 문자열이어야 합니다.`);
  return v;
}

function bool(obj: Record<string, unknown>, key: string, where: string): boolean {
  const v = obj[key];
  if (v === undefined) return true;
  if (typeof v !== 'boolean') throw new ActionInputError(`${where}: ${key} 는 true 또는 false 여야 합니다.`);
  return v;
}

function parsePiece(raw: unknown, where: string): ScenePieceSpec {
  const o = asObject(raw, where);
  checkKeys(o, where, PIECE_KEYS, []);
  const prompt = str(o, 'prompt', where, WRITE_TEXT_MAX_LENGTH, true) as string;
  const nameRaw = str(o, 'name', where, PIECE_NAME_MAX_LENGTH);
  const name = nameRaw !== undefined ? normalizeSlotPieceName(nameRaw) : undefined;
  const id = str(o, 'id', where, ID_MAX_LENGTH);
  let characterPrompts: string[] = [];
  if (o.characterPrompts !== undefined) {
    const list = o.characterPrompts;
    if (!Array.isArray(list) || list.length > CHARACTER_SLOTS_MAX) {
      throw new ActionInputError(`${where}: characterPrompts 는 글 ${CHARACTER_SLOTS_MAX}칸까지의 배열이어야 합니다.`);
    }
    characterPrompts = list.map((t: unknown, j: number) => {
      if (typeof t !== 'string' || t.length > WRITE_TEXT_MAX_LENGTH) {
        throw new ActionInputError(`${where}: characterPrompts[${j}] 는 ${WRITE_TEXT_MAX_LENGTH}자 이하의 문자열이어야 합니다.`);
      }
      return t;
    });
  }
  return {
    ...(id !== undefined ? { id } : {}),
    ...(name !== undefined ? { name } : {}),
    prompt,
    characterPrompts,
    enabled: bool(o, 'enabled', where),
  };
}

/** slots — 빈 조합(`[]`·`[[]]`)은 빈 배열로 받아 두고 준비 단계에서 판정(지금도 빈 조합일 때만 바뀐 것 없음으로) */
function parseSlots(raw: unknown, where: string): ScenePieceSpec[][] {
  const shape = '열마다 조각 객체 목록이어야 합니다 — 예: [[{"prompt": "1girl"}], [{"prompt": "smile"}, {"prompt": "cry", "enabled": false}]]';
  if (!Array.isArray(raw)) throw new ActionInputError(`${where}: slots 는 ${shape}.`);
  if (raw.length === 0 || (raw.length === 1 && Array.isArray(raw[0]) && raw[0].length === 0)) return [];
  if (raw.length > ADD_COLUMNS_MAX) throw new ActionInputError(`${where}: slots 는 열 ${ADD_COLUMNS_MAX}개까지입니다.`);
  return raw.map((column: unknown, c: number) => {
    if (!Array.isArray(column) || column.length === 0) {
      throw new ActionInputError(`${where}: slots[${c}] 는 조각이 하나 이상 든 배열이어야 합니다(빈 열은 만들지 않습니다) — slots 는 ${shape}.`);
    }
    if (column.length > ADD_COLUMN_PIECES_MAX) throw new ActionInputError(`${where}: slots[${c}] 는 조각 ${ADD_COLUMN_PIECES_MAX}개까지입니다.`);
    return column.map((p: unknown, r: number) => parsePiece(p, `${where}.slots[${c}][${r}]`));
  });
}

function unitNumber(obj: Record<string, unknown>, key: string, where: string): number {
  const v = obj[key];
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 1) throw new ActionInputError(`${where}: ${key} 는 0~1 사이의 수여야 합니다.`);
  return v;
}

function parseCharacter(raw: unknown, where: string): SceneCharacterSpec {
  const o = asObject(raw, where);
  checkKeys(o, where, CHARACTER_KEYS, CHARACTER_IGNORED_KEYS);
  const id = str(o, 'id', where, ID_MAX_LENGTH);
  let position = { x: 0.5, y: 0.5 };
  if (o.position !== undefined) {
    const p = asObject(o.position, `${where}.position`);
    checkKeys(p, `${where}.position`, ['x', 'y'], []);
    position = { x: unitNumber(p, 'x', `${where}.position`), y: unitNumber(p, 'y', `${where}.position`) };
  }
  return {
    ...(id !== undefined ? { id } : {}),
    prompt: str(o, 'prompt', where, WRITE_TEXT_MAX_LENGTH) ?? '',
    uc: str(o, 'uc', where, WRITE_TEXT_MAX_LENGTH) ?? '',
    enabled: bool(o, 'enabled', where),
    position,
  };
}

function parseItem(raw: unknown, at: number): SceneWriteItem {
  const where = `scenes[${at}]`;
  const o = asObject(raw, where);
  if (o.type === 'inpaint') throw new ActionInputError(`${where}: ${SCENE_WRITE_INPAINT_REASON}`);
  if (o.type !== undefined && o.type !== 'scene') throw new ActionInputError(`${where}: type 은 'scene' 이어야 합니다(이 호출은 생성 씬 — 생략 가능).`);
  checkKeys(o, where, SCENE_WRITE_KEYS, SCENE_WRITE_READ_ONLY_KEYS);
  const name = str(o, 'name', where, SCENE_NAME_MAX_LENGTH, true) as string;
  if (name.length === 0) throw new ActionInputError(`${where}: name 이 비었습니다.`);
  const revision = str(o, 'revision', where, REVISION_MAX_LENGTH, true) as string;
  if (revision.length === 0) throw new ActionInputError(`${where}: revision 이 비었습니다.`);
  let spec: SceneContentSpec = {};
  if (o.slots !== undefined) spec = { ...spec, slots: parseSlots(o.slots, where) };
  const uc = str(o, 'sceneUC', where, WRITE_TEXT_MAX_LENGTH);
  if (uc !== undefined) spec = { ...spec, sceneUC: uc };
  const cuc = str(o, 'sceneCharacterUC', where, WRITE_TEXT_MAX_LENGTH);
  if (cuc !== undefined) spec = { ...spec, sceneCharacterUC: cuc };
  if (o.sceneCharacterPrompts !== undefined) {
    const list = o.sceneCharacterPrompts;
    if (!Array.isArray(list) || list.length > CHARACTER_SLOTS_MAX) {
      throw new ActionInputError(`${where}: sceneCharacterPrompts 는 항목 ${CHARACTER_SLOTS_MAX}개까지의 배열이어야 합니다(빈 배열 = 전부 비움).`);
    }
    spec = { ...spec, sceneCharacterPrompts: list.map((c: unknown, i: number) => parseCharacter(c, `${where}.sceneCharacterPrompts[${i}]`)) };
  }
  const mode = o.sceneCharacterPromptMode;
  if (mode !== undefined && mode !== null) {
    if (typeof mode !== 'string' || !(SCENE_CHARACTER_MODE_NAMES as readonly string[]).includes(mode)) {
      throw new ActionInputError(`${where}: sceneCharacterPromptMode 는 ${SCENE_CHARACTER_MODE_NAMES.join('·')} 중 하나여야 합니다(null·생략 = 그대로).`);
    }
    spec = { ...spec, sceneCharacterPromptMode: mode as SceneCharacterModeName };
  }
  if (o.sceneSeed !== undefined) {
    const bad = seedInputProblem(o.sceneSeed, SCENE_SEED_MIN, 'sceneSeed');
    if (bad) throw new ActionInputError(`${where}: ${bad}`);
    spec = { ...spec, sceneSeed: o.sceneSeed as number | null };
  }
  return { at, name, revision, spec };
}

function parseVariantItem(raw: unknown, at: number): VariantWriteItem {
  const where = `scenes[${at}]`;
  const o = asObject(raw, where);
  if (o.type === 'scene') throw new ActionInputError(`${where}: ${SCENE_WRITE_SCENE_IN_VARIANT_REASON}`);
  if (o.type !== undefined && o.type !== 'inpaint') throw new ActionInputError(`${where}: type 은 'inpaint' 여야 합니다(이 호출은 변형 씬 — 생략 가능).`);
  if (o.sceneSeed !== undefined) throw new ActionInputError(`${where}: ${SCENE_WRITE_SEED_IN_VARIANT_REASON}`);
  const genKey = GENERATION_ONLY_KEYS.find((k) => o[k] !== undefined);
  if (genKey) {
    throw new ActionInputError(
      `${where}: 변형 씬에는 「${genKey}」 칸이 없습니다 — 네거티브·캐릭터 프롬프트는 preset 의 그 칸(예: preset.uc·preset.characterPrompts)으로 쓰세요.`,
    );
  }
  checkKeys(o, where, SCENE_WRITE_VARIANT_KEYS, SCENE_WRITE_VARIANT_READ_ONLY_KEYS);
  const name = str(o, 'name', where, SCENE_NAME_MAX_LENGTH, true) as string;
  if (name.length === 0) throw new ActionInputError(`${where}: name 이 비었습니다.`);
  const revision = str(o, 'revision', where, REVISION_MAX_LENGTH, true) as string;
  if (revision.length === 0) throw new ActionInputError(`${where}: revision 이 비었습니다.`);
  // preset 은 null(읽기가 사전 세팅 없는 씬에 내는 값)이면 없는 것으로 — 칸 판정은 씬의 작업 종류를 알아야 해서 준비 단계에서
  const preset = o.preset === undefined || o.preset === null ? undefined : asObject(o.preset, `${where}.preset`);
  return {
    at,
    name,
    revision,
    ...(o.slots !== undefined ? { slots: parseSlots(o.slots, where) } : {}),
    ...(preset ? { preset } : {}),
  };
}

function checkOneEach(items: readonly { at: number; name: string }[]): void {
  const seen: Record<string, number> = Object.create(null);
  for (const it of items) {
    if (it.name in seen) throw new ActionInputError(`scenes[${it.at}]: scenes[${seen[it.name]}] 와 같은 씬(「${it.name}」)입니다 — 한 항목으로 합치세요.`);
    seen[it.name] = it.at;
  }
}

function checkPieceTotal(slotsList: readonly (ScenePieceSpec[][] | undefined)[]): void {
  const pieces = slotsList.reduce((n, slots) => n + (slots ?? []).reduce((m, col) => m + col.length, 0), 0);
  if (pieces > SCENE_WRITE_PIECES_MAX) {
    throw new ActionInputError(`한 호출의 조각은 모두 ${SCENE_WRITE_PIECES_MAX}개까지입니다(지금 ${pieces}개). 나눠서 부르세요.`);
  }
}

export function parseSceneWrite(args: unknown): SceneWriteInput {
  const obj = readArgs(args, ['scenes', 'type']);
  if (obj.type !== undefined && obj.type !== 'scene' && obj.type !== 'inpaint') {
    throw new ActionInputError("type 은 'scene'(생성 씬 — 기본) 또는 'inpaint'(변형 씬)여야 합니다.");
  }
  const type: 'scene' | 'inpaint' = obj.type === 'inpaint' ? 'inpaint' : 'scene';
  const list = obj.scenes;
  if (!Array.isArray(list) || list.length === 0) throw new ActionInputError('scenes 는 1개 이상의 배열이어야 합니다.');
  if (list.length > SCENE_DETAIL_NAMES_MAX) throw new ActionInputError(`scenes 는 한 번에 ${SCENE_DETAIL_NAMES_MAX}개까지입니다. 나눠서 부르세요.`);
  if (type === 'inpaint') {
    const variants = list.map((raw, at) => parseVariantItem(raw, at));
    checkOneEach(variants);
    checkPieceTotal(variants.map((v) => v.slots));
    return { type, scenes: [], variants };
  }
  const scenes = list.map((raw, at) => parseItem(raw, at));
  checkOneEach(scenes);
  checkPieceTotal(scenes.map((it) => it.spec.slots));
  return { type, scenes };
}

// ── 2. 대상 찾기·바뀔 내용 계산 ──

interface SceneWriteEntry {
  item: SceneWriteItem;
  scene: AgentSceneView;
  /** 실제로 바뀌는 칸(없으면 []) */
  fields: SceneContentField[];
}

/** 변형 씬 하나 — spec 은 준비 단계가 작업 종류로 거른 것, fields 는 바뀌는 칸('slots'·'preset.<칸>') */
interface VariantWriteEntry {
  item: VariantWriteItem;
  scene: AgentSceneView;
  spec: VariantContentSpec;
  fields: string[];
  combo: boolean;
}

interface SceneWritePlan {
  session: AgentSessionView;
  type: 'scene' | 'inpaint';
  entries: SceneWriteEntry[];
  variantEntries: VariantWriteEntry[];
}

const holderOf = (scene: AgentSceneView) => scene as unknown as SceneContentHolder;
const variantHolderOf = (scene: AgentSceneView) => scene as unknown as VariantContentHolder;

function prepareGenerationWrite(session: AgentSessionView, deps: AgentReadDeps, input: SceneWriteInput): Prepared<SceneWritePlan> {
  const modeOf = deps.writer?.sceneCharacterPromptModeOf;
  let problems: WriteProblem[] = [];
  let entries: SceneWriteEntry[] = [];
  let revisions: string[] = [];
  let edits: PromptFieldEdit[] = [];
  for (const it of input.scenes) {
    const label = `scenes[${it.at}] 「${it.name}」`;
    const scene = session.scenes.get(it.name);
    if (!scene) {
      const reason = session.inpaints.has(it.name)
        ? `생성 씬 목록에 없습니다(같은 이름의 변형 씬은 있음). ${SCENE_WRITE_INPAINT_REASON}`
        : `이 프로젝트(${session.name})의 생성 씬에 없습니다. scene_list 로 이름을 확인하세요.`;
      problems = problems.concat([{ item: label, reason }]);
      continue;
    }
    const current = revisionOfScene(session, scene);
    const bad = revisionProblem(it.revision, current);
    if (bad) {
      problems = problems.concat([{ item: label, reason: bad }]);
      continue;
    }
    if (it.spec.slots !== undefined && it.spec.slots.length === 0 && !isEmptySceneSlots(scene.slots)) {
      problems = problems.concat([{ item: label, reason: SCENE_WRITE_EMPTY_SLOTS_REASON }]);
      continue;
    }
    if (it.spec.sceneCharacterPromptMode !== undefined && !modeOf) {
      problems = problems.concat([{ item: label, reason: '이 SDStudio 에서는 씬 캐릭터 방식을 읽을 수 없어 sceneCharacterPromptMode 를 쓰지 않았습니다.' }]);
      continue;
    }
    const fields = sceneContentChanges(holderOf(scene), it.spec, (s) => (modeOf ? modeOf(s as unknown as AgentSceneView) : 'base'));
    revisions = revisions.concat([current]);
    entries = entries.concat([{ item: it, scene, fields }]);
    edits = edits.concat(sceneContentTextEdits(it.name, holderOf(scene), it.spec, fields));
  }
  if (problems.length > 0) return { ok: false, result: refusal(ALL_OR_NOTHING_HEAD, problems) };
  return {
    ok: true,
    plan: { session, type: 'scene', entries, variantEntries: [] },
    edits,
    // 대상 씬들의 지금 개정 번호(바뀔 내용은 번호와 입력으로 정해진다)
    fingerprint: JSON.stringify(revisions),
  };
}

/** 사전 세팅의 읽기 모양에 있는 칸(그 밖의 받지 않는 칸은 거부, 이것들은 무시) */
function presetReadKeys(scene: AgentSceneView): string[] {
  const p = scene.preset;
  if (!p || typeof p !== 'object') return [];
  const json = typeof p.toJSON === 'function' ? p.toJSON() : p;
  return json && typeof json === 'object' ? Object.keys(json as object) : [];
}

/**
 * 변형 씬 preset 칸 거르기 — 받는 칸: 프롬프트 칸 글(조합 씬의 prompt 는 첫 조각과 이중 보관이라 무시), characterPrompts, strength·noise
 * (그 작업 종류에 있을 때). 읽기 모양에 있는 그 밖의 칸은 무시, 없는 칸은 거부. 돌려줌 = spec 조각 또는 사유 글.
 */
function variantPresetSpec(
  scene: AgentSceneView,
  raw: Record<string, unknown>,
  combo: boolean,
  deps: AgentReadDeps,
  where: string,
): Omit<VariantContentSpec, 'slots'> | string {
  const preset = scene.preset as any;
  if (!preset || typeof preset !== 'object') return '이 변형 씬에는 사전 세팅이 없어 preset 을 쓸 수 없습니다.';
  const def = deps.workflowDef(scene.workflowType ?? '');
  if (!def) return `작업 종류 「${scene.workflowType ?? ''}」 를 알 수 없어 preset 을 쓸 수 없습니다.`;
  const writer = deps.writer;
  const kinds = writer?.variantStrengthKinds && writer.unitValue ? writer.variantStrengthKinds(scene) : { strength: false, noise: false };
  const textKeys = def.presetVars.filter((v) => promptVarKind(def, 'preset', v.name) === 'text').map((v) => v.name);
  const hasCharacters = promptVarKind(def, 'preset', 'characterPrompts') === 'characters';
  const accepted = textKeys
    .filter((k) => !(combo && k === 'prompt'))
    .concat(hasCharacters ? ['characterPrompts'] : [])
    .concat(kinds.strength ? ['strength'] : [])
    .concat(kinds.noise ? ['noise'] : [])
    .concat(hasSeedField(def, 'preset') ? [SEED_FIELD] : []);
  const ignored = presetReadKeys(scene);
  let texts: Record<string, string> = {};
  let out: Omit<VariantContentSpec, 'slots'> = {};
  for (const key of Object.keys(raw)) {
    const v = raw[key];
    if (!accepted.includes(key)) {
      if (ignored.includes(key) || (combo && key === 'prompt')) continue;
      return `${where}.preset: 알 수 없는 칸 「${key}」 — 받는 칸: ${accepted.join(', ') || '없음'} (읽기 모양의 다른 칸은 와도 무시)`;
    }
    if (key === 'characterPrompts') {
      if (!Array.isArray(v) || v.length > CHARACTER_SLOTS_MAX) {
        return `${where}.preset: characterPrompts 는 항목 ${CHARACTER_SLOTS_MAX}개까지의 배열이어야 합니다(빈 배열 = 전부 비움).`;
      }
      try {
        out = { ...out, characterPrompts: v.map((c: unknown, i: number) => parseCharacter(c, `${where}.preset.characterPrompts[${i}]`)) };
      } catch (e) {
        if (e instanceof ActionInputError) return e.message;
        throw e;
      }
    } else if (key === 'strength' || key === 'noise') {
      const n = typeof v === 'number' && writer?.unitValue ? writer.unitValue(v) : undefined;
      if (n === undefined) return `${where}.preset: ${key} 는 0~1 사이의 수여야 합니다(0.01 단위로 반올림).`;
      out = key === 'strength' ? { ...out, strength: n } : { ...out, noise: n };
    } else if (key === SEED_FIELD) {
      const bad = seedInputProblem(v, PRESET_SEED_MIN, 'seed');
      if (bad) return `${where}.preset: ${bad}`;
      out = { ...out, seed: v as number | null };
    } else {
      if (typeof v !== 'string' || v.length > WRITE_TEXT_MAX_LENGTH) return `${where}.preset: ${key} 는 ${WRITE_TEXT_MAX_LENGTH}자 이하의 문자열이어야 합니다.`;
      texts = { ...texts, [key]: v };
    }
  }
  return Object.keys(texts).length > 0 ? { ...out, texts } : out;
}

function prepareVariantWrite(session: AgentSessionView, deps: AgentReadDeps, input: SceneWriteInput): Prepared<SceneWritePlan> {
  let problems: WriteProblem[] = [];
  let entries: VariantWriteEntry[] = [];
  let revisions: string[] = [];
  let edits: PromptFieldEdit[] = [];
  for (const it of input.variants ?? []) {
    const label = `scenes[${it.at}] 「${it.name}」`;
    const scene = session.inpaints.get(it.name);
    if (!scene) {
      const reason = session.scenes.has(it.name)
        ? `변형 씬 목록에 없습니다(같은 이름의 생성 씬은 있음). ${SCENE_WRITE_SCENE_IN_VARIANT_REASON}`
        : `이 프로젝트(${session.name})의 변형 씬에 없습니다. scene_list(type: inpaint)로 이름을 확인하세요.`;
      problems = problems.concat([{ item: label, reason }]);
      continue;
    }
    const current = revisionOfScene(session, scene);
    const bad = revisionProblem(it.revision, current);
    if (bad) {
      problems = problems.concat([{ item: label, reason: bad }]);
      continue;
    }
    const combo = isComboVariant(scene);
    const holder = variantHolderOf(scene);
    let spec: VariantContentSpec = {};
    if (it.slots !== undefined) {
      if (!combo) {
        // 조합을 쓰지 않는 씬 — 읽은 그대로(바뀌지 않음)면 무시, 바뀌면 거부
        if (variantSlotsWouldChange(holder, it.slots)) {
          problems = problems.concat([{ item: label, reason: SCENE_WRITE_NOT_COMBO_REASON }]);
          continue;
        }
      } else if (it.slots.length === 0 && (scene.slots ?? []).length > 0) {
        problems = problems.concat([{ item: label, reason: SCENE_WRITE_EMPTY_SLOTS_REASON }]);
        continue;
      } else {
        spec = { ...spec, slots: it.slots };
      }
    }
    if (it.preset !== undefined) {
      const part = variantPresetSpec(scene, it.preset, combo, deps, `scenes[${it.at}]`);
      if (typeof part === 'string') {
        problems = problems.concat([{ item: label, reason: part }]);
        continue;
      }
      spec = { ...spec, ...part };
    }
    const fields = variantContentChanges(holder, spec);
    revisions = revisions.concat([current]);
    entries = entries.concat([{ item: it, scene, spec, fields, combo }]);
    edits = edits.concat(variantContentTextEdits(it.name, holder, spec, fields));
  }
  if (problems.length > 0) return { ok: false, result: refusal(ALL_OR_NOTHING_HEAD, problems) };
  return {
    ok: true,
    plan: { session, type: 'inpaint', entries: [], variantEntries: entries },
    edits,
    fingerprint: JSON.stringify(revisions),
  };
}

export function prepareSceneWrite(session: AgentSessionView, deps: AgentReadDeps, input: SceneWriteInput): Prepared<SceneWritePlan> {
  return input.type === 'inpaint' ? prepareVariantWrite(session, deps, input) : prepareGenerationWrite(session, deps, input);
}

// ── 3. 실행·결과 ──

const liveEntries = (plan: SceneWritePlan) => plan.entries.filter((e) => e.fields.length > 0);
const liveVariants = (plan: SceneWritePlan) => plan.variantEntries.filter((e) => e.fields.length > 0);
const liveNames = (plan: SceneWritePlan) =>
  plan.type === 'inpaint' ? liveVariants(plan).map((e) => e.scene.name) : liveEntries(plan).map((e) => e.scene.name);
const totalCount = (plan: SceneWritePlan) => (plan.type === 'inpaint' ? plan.variantEntries.length : plan.entries.length);

function labelOf(deps: AgentReadDeps, plan: SceneWritePlan): string {
  return deps.writer ? deps.writer.undoLabels.sceneWrite(liveNames(plan)) : '';
}

function applySceneWrite(deps: AgentReadDeps, plan: SceneWritePlan): void {
  const writer = deps.writer;
  if (!writer) return;
  if (plan.type === 'inpaint') {
    const live = liveVariants(plan);
    if (!writer.applyVariantContents) throw new Error('이 SDStudio 에서는 변형 씬 내용 쓰기를 할 수 없습니다.');
    const scene = Array.from(new Set(live.reduce<string[]>((acc, e) => acc.concat(variantContentUndoKeys(e.fields).scene), [])));
    const preset = Array.from(new Set(live.reduce<string[]>((acc, e) => acc.concat(variantContentUndoKeys(e.fields).preset), [])));
    const items: AgentVariantContentWrite[] = live.map((e) => ({ scene: e.scene, spec: e.spec, fields: e.fields, combo: e.combo }));
    writer.applyVariantContents(plan.session, items, { scene, preset }, labelOf(deps, plan));
    return;
  }
  const live = liveEntries(plan);
  const keys = Array.from(new Set(live.reduce<string[]>((acc, e) => acc.concat(sceneContentUndoKeys(e.fields)), [])));
  const items: AgentSceneContentWrite[] = live.map((e) => ({ scene: e.scene, spec: e.item.spec, fields: e.fields }));
  writer.applySceneContents(plan.session, items, keys, labelOf(deps, plan));
}

/** 씬 한 줄 — 미리보기는 지금 번호·쓸 조합의 크기, 결과는 대입 뒤 번호·크기 */
function sceneView(session: AgentSessionView, e: SceneWriteEntry, after: boolean) {
  const slots = after || e.item.spec.slots === undefined || e.item.spec.slots.length === 0 ? e.scene.slots : e.item.spec.slots;
  return {
    type: 'scene' as const,
    name: e.scene.name,
    revision: revisionOfScene(session, e.scene),
    changed: e.fields,
    ...sceneSlotCounts(slots),
  };
}

function variantView(session: AgentSessionView, e: VariantWriteEntry, after: boolean) {
  const slots = after || e.spec.slots === undefined || e.spec.slots.length === 0 ? e.scene.slots : e.spec.slots;
  return {
    type: 'inpaint' as const,
    name: e.scene.name,
    revision: revisionOfScene(session, e.scene),
    changed: e.fields,
    ...sceneSlotCounts(slots),
  };
}

const viewsOf = (plan: SceneWritePlan, after: boolean) =>
  plan.type === 'inpaint'
    ? plan.variantEntries.map((e) => variantView(plan.session, e, after))
    : plan.entries.map((e) => sceneView(plan.session, e, after));

function previewSceneWrite(plan: SceneWritePlan, style: PromptStyleCheckResult): AgentToolResult {
  const changedCount = liveNames(plan).length;
  return sizedPreview({
    ok: true,
    preview: true,
    note: PREVIEW_NOTE,
    project: plan.session.name,
    ...(plan.type === 'inpaint' ? { type: 'inpaint' } : {}),
    changedCount,
    unchangedCount: totalCount(plan) - changedCount,
    scenes: viewsOf(plan, false),
    styleCheck: styleReport(style, 'preview'),
  });
}

function reportSceneWrite(deps: AgentReadDeps, plan: SceneWritePlan, style: PromptStyleCheckResult, extra: { savedNow: boolean }): AgentToolResult {
  const changedCount = liveNames(plan).length;
  const base = {
    ok: true,
    project: plan.session.name,
    ...(plan.type === 'inpaint' ? { type: 'inpaint' } : {}),
    changedCount,
    unchangedCount: totalCount(plan) - changedCount,
    undo:
      changedCount > 0 && deps.writer
        ? { label: labelOf(deps, plan), note: UNDO_HINT }
        : { label: null, note: '바뀐 값이 없어 되돌리기 기록도 없습니다.' },
    styleCheck: styleReport(style),
    ...(extra.savedNow ? { savedNow: true } : {}),
  };
  const views = viewsOf(plan, true);
  return sizedResult({ ...base, scenes: views }, () => ({
    ...base,
    scenes: views.map(({ name, revision, changed }) => ({ name, revision, changed })),
  }));
}

function steps(ctx: ActionContext<AgentReadDeps>, input: SceneWriteInput) {
  const session = requireWriteSession(ctx.deps);
  return {
    session,
    prepare: () => prepareSceneWrite(session, ctx.deps, input),
    preview: previewSceneWrite,
    apply: (plan: SceneWritePlan) => applySceneWrite(ctx.deps, plan),
    report: (plan: SceneWritePlan, style: PromptStyleCheckResult, extra: { savedNow: boolean }) =>
      reportSceneWrite(ctx.deps, plan, style, extra),
    hasChanges: (plan: SceneWritePlan) => liveNames(plan).length > 0,
    targets: (plan: SceneWritePlan) => ({
      scenes: (plan.type === 'inpaint' ? plan.variantEntries : plan.entries).map((e) => ({ type: plan.type, name: e.scene.name })),
      workflow: false,
    }),
    activity: (plan: SceneWritePlan) => {
      const names = liveNames(plan);
      return { tool: 'scene_write' as const, label: labelOf(ctx.deps, plan), changedCount: names.length, targets: names };
    },
  };
}

// ── 4. 행동 정의 ──

const TEXT_PROP = () => ({ type: 'string', maxLength: WRITE_TEXT_MAX_LENGTH });
const ID_PROP = () => ({ type: 'string', maxLength: ID_MAX_LENGTH });

export const SCENE_WRITE_DESCRIPTION =
  '씬 여러 개의 내용을 통째로 씁니다 — scene_list(names)의 items 를 고쳐 그대로 넣으세요(name·revision 필수, 한 호출 = 한 type). 적은 칸만 바뀌고 그 칸은 준 값 전체가 됩니다. 생성 씬: slots(열마다 조각 객체 목록 — 목록에 없는 조각은 사라짐), sceneUC, sceneCharacterUC, sceneCharacterPrompts(빈 배열 = 전부 비움), sceneCharacterPromptMode(base·mix·scene), sceneSeed(null=비움). 변형 씬(type: inpaint): slots(조합을 쓰는 씬만), preset. 조각·캐릭터의 id 는 읽은 그대로 두고 새 것에는 쓰지 마세요. 해상도·meta·이미지는 바꾸지 않습니다(와도 무시). 글 한 칸만 고칠 때는 scene_edit.';

export const SCENE_WRITE_DEF: ActionDef<SceneWriteInput, AgentToolResult, AgentReadDeps> = {
  name: 'scene_write',
  title: '씬 내용 통째로 쓰기',
  description: SCENE_WRITE_DESCRIPTION,
  kind: 'edit',
  inputSchema: {
    type: 'object',
    properties: {
      type: { type: 'string', enum: ['scene', 'inpaint'] },
      scenes: {
        type: 'array',
        minItems: 1,
        maxItems: SCENE_DETAIL_NAMES_MAX,
        items: {
          type: 'object',
          properties: {
            name: { type: 'string', minLength: 1, maxLength: SCENE_NAME_MAX_LENGTH },
            revision: { type: 'string', minLength: 1, maxLength: REVISION_MAX_LENGTH },
            slots: {
              type: 'array',
              maxItems: ADD_COLUMNS_MAX,
              items: {
                type: 'array',
                maxItems: ADD_COLUMN_PIECES_MAX,
                items: {
                  type: 'object',
                  properties: {
                    id: ID_PROP(),
                    name: { type: 'string', maxLength: PIECE_NAME_MAX_LENGTH },
                    prompt: TEXT_PROP(),
                    characterPrompts: { type: 'array', maxItems: CHARACTER_SLOTS_MAX, items: TEXT_PROP() },
                    enabled: { type: 'boolean' },
                  },
                  required: ['prompt'],
                },
              },
            },
            sceneUC: TEXT_PROP(),
            sceneCharacterUC: TEXT_PROP(),
            sceneCharacterPrompts: {
              type: 'array',
              maxItems: CHARACTER_SLOTS_MAX,
              items: {
                type: 'object',
                properties: {
                  id: ID_PROP(),
                  prompt: TEXT_PROP(),
                  uc: TEXT_PROP(),
                  enabled: { type: 'boolean' },
                  position: {
                    type: 'object',
                    properties: {
                      x: { type: 'number', minimum: 0, maximum: 1 },
                      y: { type: 'number', minimum: 0, maximum: 1 },
                    },
                  },
                },
              },
            },
            // 읽기는 방식이 정해지지 않은 씬에 null 을 낸다 — 그대로 돌려줄 수 있게 null(= 그대로)도 받는다
            sceneCharacterPromptMode: { type: ['string', 'null'], enum: [...SCENE_CHARACTER_MODE_NAMES, null] },
            // 씬 전용 시드 — null = 비움(같은 선례: 타입 배열에 null). 범위는 parse 가 사유와 함께 답한다
            sceneSeed: { type: ['integer', 'null'] },
            // 변형 씬의 사전 세팅 — 받는 칸은 씬의 작업 종류에 따라 준비 단계가 거른다(읽기는 사전 세팅 없는 씬에 null)
            preset: {
              type: ['object', 'null'],
              description: '변형 씬만. 프롬프트 칸·characterPrompts·strength·noise(0~1)·seed만 쓰고 다른 칸은 와도 무시.',
            },
          },
          required: ['name', 'revision'],
        },
      },
    },
    required: ['scenes'],
    additionalProperties: false,
  },
  parse: parseSceneWrite,
  humanConfirm: false,
  recovery: 'undo',
  targetScenes: (input): readonly AgentSceneRef[] =>
    input.type === 'inpaint'
      ? (input.variants ?? []).map((s) => ({ type: 'inpaint' as const, name: s.name }))
      : input.scenes.map((s) => ({ type: 'scene' as const, name: s.name })),
  available: writerAvailable,
  describe: (input) =>
    input.type === 'inpaint' ? `변형 씬 ${(input.variants ?? []).length}개의 내용 쓰기` : `생성 씬 ${input.scenes.length}개의 내용 쓰기`,
  run: (input, ctx) => executeWrite(ctx, steps(ctx, input), false),
  preview: (input, ctx) => executeWrite(ctx, steps(ctx, input), true),
};
