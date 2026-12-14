// AI 에이전트 — scene_write(생성 씬 여러 개의 내용 통째로 쓰기). 순수 TypeScript — 앱은 deps(실행기)로만 고친다.
//
// · 원칙(사용자 결정): 준 칸만 바꾼다 / 읽는 모양 = 쓰는 모양(scene_read 의 names 가 준 items[] 를 고쳐 그대로 넣음) /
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
//   없으면 거부. 조합 씬의 preset.prompt 는 첫 조각과 이중 보관이라 무시하고(slots 로), 첫 조각과의 동기는 scene_prompt_edit 와 같은 규칙
//   (sceneContentWrite.applyVariantContent). 기록 = 실행기 applyVariantContents 한 번 = editVariantScenesFields 1항목.
// · 해상도(resolution — 묶음 4, 생성 씬·변형 씬 공용): scene_read 의 resolution 모양({preset, width, height}) 그대로 받는다. 이름 붙은 크기 =
//   화면 목록(small 계열 제외)의 이름, custom = 가로·세로(화면 직접 입력과 같은 parseCustomResolution — 64 배수로 올림 보정). 1MP
//   (NAI_FREE_PIXEL_LIMIT)를 넘는 값은 화면에서도 확인 창이 뜨는 값이라 거부(사용자 결정). 지금 값과 같으면(읽은 그대로) 판정 없이 바뀐 것 없음.
//   미러 씬은 예약 때마다 미러 캔버스 크기로 다시 맞춰져 거부. 저장 모양·기록은 화면의 해상도 고르기와 같음(같은 세 칸, 같은 1항목에).

import { ActionInputError, readArgs } from './agentActions';
import type { ActionContext, ActionDef, AgentSceneRef } from './agentActions';
import type { AgentToolResult } from './agentEndpoint';
import { PIECE_NAME_MAX_LENGTH } from './agentComboEdit';
import { revisionOfScene } from './agentRevision';
import { ADD_COLUMN_PIECES_MAX, ADD_COLUMNS_MAX, GROUP_SEED_MAX, SCENE_DETAIL_NAMES_MAX, SCENE_NAME_MAX_LENGTH } from './agentToolDefs';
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
  WRITE_TEXT_MAX_LENGTH,
  writerAvailable,
} from './agentWriteShared';
import type { AgentSceneContentWrite, AgentVariantContentWrite, Prepared, WriteProblem } from './agentWriteShared';
import type { PromptFieldEdit, PromptStyleCheckResult } from './promptStyleCheck';
import type { AgentReadDeps, AgentSceneView, AgentSessionView } from './agentReadTools';
import { hasSeedField, promptVarKind, SEED_FIELD } from './agentPromptTools';
import { isComboVariant, MIRROR_WORKFLOW } from '../comboMode';
import { resolutionMap } from '../../backends/imageGen';
import { NAI_FREE_PIXEL_LIMIT } from '../../backends/genVendors/naiModelCapabilities';
import { normalizeSlotPieceName } from '../comboSlotOps';
import {
  isEmptySceneSlots,
  resolutionWouldChange,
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
  SceneResolutionHolder,
  SceneResolutionSpec,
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
  'resolution',
] as const;
/** 상세 읽기가 내는 읽기 전용 칸 — 와도 무시(읽은 것을 그대로 돌려줄 수 있게). type 은 따로 본다('inpaint' 면 거부). */
export const SCENE_WRITE_READ_ONLY_KEYS = [
  'project',
  'type',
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
export const SCENE_WRITE_SEED_IN_VARIANT_REASON = '변형 씬에는 「sceneSeed」 칸이 없습니다 — 변형 씬의 시드는 preset.seed로 쓰세요.';

/** 시드 값 — 정수 min~GROUP_SEED_MAX 또는 null(비움). 아니면 사유 글 */
export function seedInputProblem(v: unknown, min: number, label: string): string | undefined {
  if (v === null) return undefined;
  if (typeof v === 'number' && Number.isInteger(v) && v >= min && v <= GROUP_SEED_MAX) return undefined;
  return `${label}는 ${min}~${GROUP_SEED_MAX} 사이의 정수여야 합니다(비우려면 null).`;
}
const PIECE_KEYS = ['id', 'name', 'prompt', 'characterPrompts', 'enabled'] as const;
const CHARACTER_KEYS = ['id', 'prompt', 'uc', 'enabled', 'position'] as const;
/** 씬 캐릭터 항목에서 읽기만 나오는 칸 — 와도 무시 */
const CHARACTER_IGNORED_KEYS = ['fromPreset', 'order'] as const;

export const SCENE_WRITE_INPAINT_REASON = "변형 씬은 최상위 type을 'inpaint'로 주세요(한 호출 = 한 type).";
export const SCENE_WRITE_SCENE_IN_VARIANT_REASON = "생성 씬은 최상위 type을 'scene'(또는 생략)으로 주세요(한 호출 = 한 type).";
export const SCENE_WRITE_EMPTY_SLOTS_REASON =
  '빈 조합(열 없음·빈 열)으로는 쓰지 않습니다 — 조각이 하나 이상 든 열을 넣으세요(지금도 빈 조합인 씬은 읽은 그대로 돌려줘도 됩니다).';
export const SCENE_WRITE_NOT_COMBO_REASON =
  '이 변형 씬은 조합을 쓰지 않아 slots를 바꿀 수 없습니다 — 프롬프트는 preset.prompt로 쓰세요(slots는 읽은 그대로 두거나 빼세요).';

/** 변형 씬 항목에서 받는 칸 */
export const SCENE_WRITE_VARIANT_KEYS = ['name', 'revision', 'slots', 'preset', 'resolution'] as const;
/** 변형 씬 상세 읽기가 내는 읽기 전용 칸 — 와도 무시 */
export const SCENE_WRITE_VARIANT_READ_ONLY_KEYS = [
  'project',
  'type',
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
  /** 해상도 입력(값 판정·보정은 준비 단계 — 지금 값과 견줘 spec.resolution 으로) */
  resolution?: ResolutionInput;
}

/** 변형 씬 항목 하나 — preset 의 칸은 씬의 작업 종류에 따라 준비 단계에서 거른다 */
export interface VariantWriteItem {
  at: number;
  name: string;
  revision: string;
  slots?: ScenePieceSpec[][];
  preset?: Record<string, unknown>;
  resolution?: ResolutionInput;
}

// ── 해상도(scene_write 의 resolution·preset_edit 의 new_scene_resolution 공용) ──

/** 해상도 입력 — scene_read 의 resolution 모양({preset, width, height}) 그대로 */
export interface ResolutionInput {
  preset: string;
  width?: number;
  height?: number;
}

const RESOLUTION_PRESET_MAX_LENGTH = 40;
const NAMED_SIZES = resolutionMap as Record<string, { width: number; height: number }>;
/** 화면 목록에 있는 이름 붙은 크기(SceneEditor·InPaintEditor·대량 작업·ResolutionPicker 와 같이 small 계열과 custom 은 뺌) */
const PICKABLE_SIZES = Object.keys(NAMED_SIZES).filter((k) => !k.startsWith('small') && k !== 'custom');
const fitsFree = (w: number, h: number) => w * h <= NAI_FREE_PIXEL_LIMIT;

/** 사유 글 끝에 붙는 고를 수 있는 값(1MP 이하만) */
export function resolutionChoicesText(): string {
  const named = PICKABLE_SIZES.filter((k) => fitsFree(NAMED_SIZES[k].width, NAMED_SIZES[k].height)).map(
    (k) => `${k}(${NAMED_SIZES[k].width}x${NAMED_SIZES[k].height})`,
  );
  return `선택할 수 있는 값: ${named.join(', ')}, custom(width·height — 64 배수로 올림, 곱 ${NAI_FREE_PIXEL_LIMIT} 이하)`;
}

/** 저장 모양 → 읽기 모양({preset, width, height} — scene_read 의 resolution 과 같음) */
export function resolutionSpecView(r: SceneResolutionSpec): { preset: string; width?: number; height?: number } {
  const size = r.resolution === 'custom' ? { width: r.width, height: r.height } : NAMED_SIZES[r.resolution];
  return {
    preset: r.resolution,
    ...(size?.width ? { width: size.width } : {}),
    ...(size?.height ? { height: size.height } : {}),
  };
}

export const RESOLUTION_OVER_FREE = (size: string) =>
  `${size}는 1MP를 넘습니다 — 1MP를 넘는 해상도는 SDStudio 화면에서 바꿉니다. ${resolutionChoicesText()}`;
export const RESOLUTION_MIRROR_REASON = '미러 씬의 해상도는 예약할 때마다 미러 캔버스 크기로 맞춰져 바꾸지 않습니다.';

/** 해상도 입력 모양 검사(값 판정은 resolveResolution) */
export function parseResolutionInput(raw: unknown, where: string): ResolutionInput {
  const o = asObject(raw, where);
  checkKeys(o, where, ['preset', 'width', 'height'], []);
  const preset = str(o, 'preset', where, RESOLUTION_PRESET_MAX_LENGTH, true) as string;
  const num = (key: 'width' | 'height') => {
    const v = o[key];
    if (v === undefined) return undefined;
    if (typeof v !== 'number' || !Number.isFinite(v)) throw new ActionInputError(`${where}: ${key}는 수여야 합니다.`);
    return v;
  };
  const width = num('width');
  const height = num('height');
  return { preset, ...(width !== undefined ? { width } : {}), ...(height !== undefined ? { height } : {}) };
}

export type ResolvedResolution =
  | { ok: true; value: SceneResolutionSpec; changed: boolean; adjusted: boolean }
  | { ok: false; reason: string };

/**
 * 해상도 입력 → 저장할 값(화면과 같은 모양) 또는 사유. current = 지금 값(같으면 changed false — 1MP·목록 판정 없이 통과해 읽은 그대로
 * 돌려줘도 된다). custom 의 검사·보정은 화면과 같은 함수(실행기 customResolution).
 */
export function resolveResolution(input: ResolutionInput, current: SceneResolutionHolder, deps: AgentReadDeps): ResolvedResolution {
  const no = (reason: string): ResolvedResolution => ({ ok: false, reason });
  // 읽은 그대로(지금 값과 같은 이름·크기)면 이름·크기 판정 없이 바뀐 것 없음 — 옛 데이터의 빈 이름·목록 밖 이름도 그대로 돌려줄 수 있게
  const custom = input.preset === 'custom';
  if (
    input.preset === (current.resolution ?? '') &&
    (!custom || (input.width === current.resolutionWidth && input.height === current.resolutionHeight))
  ) {
    const same = custom ? { resolution: 'custom', width: input.width, height: input.height } : { resolution: input.preset };
    return { ok: true, value: same, changed: false, adjusted: false };
  }
  let value: SceneResolutionSpec;
  let adjusted = false;
  if (input.preset === 'custom') {
    if (input.width === undefined || input.height === undefined) return no(`custom은 width·height가 필요합니다. ${resolutionChoicesText()}`);
    const parse = deps.writer?.customResolution;
    if (!parse) return no('이 SDStudio에서는 사용자 지정 해상도를 검사할 수 없어 쓰지 않았습니다.');
    const r = parse(input.width, input.height);
    if (!r.ok) return no(`width·height: ${r.message}(양의 정수). ${resolutionChoicesText()}`);
    value = { resolution: 'custom', width: r.width, height: r.height };
    adjusted = r.adjusted;
  } else {
    const size = NAMED_SIZES[input.preset];
    if (!size) return no(`「${input.preset}」는 알 수 없는 해상도 이름입니다. ${resolutionChoicesText()}`);
    if ((input.width !== undefined && input.width !== size.width) || (input.height !== undefined && input.height !== size.height)) {
      return no(`${input.preset}의 크기는 ${size.width}x${size.height}입니다 — 다른 크기는 preset을 custom으로 주세요.`);
    }
    value = { resolution: input.preset };
  }
  if (!resolutionWouldChange(current, value)) return { ok: true, value, changed: false, adjusted };
  if (value.resolution === 'custom') {
    const w = value.width as number;
    const h = value.height as number;
    if (!fitsFree(w, h)) return no(RESOLUTION_OVER_FREE(`${w}x${h}${adjusted ? '(64 배수로 올린 값)' : ''}`));
  } else {
    const size = NAMED_SIZES[value.resolution];
    if (!fitsFree(size.width, size.height)) return no(RESOLUTION_OVER_FREE(`${value.resolution}(${size.width}x${size.height})`));
    if (!PICKABLE_SIZES.includes(value.resolution)) {
      return no(`${value.resolution}는 SDStudio 화면의 해상도 목록에 없는 크기라 쓰지 않습니다. ${resolutionChoicesText()}`);
    }
  }
  return { ok: true, value, changed: true, adjusted };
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
    const tail = ignored.length > 0 ? ` (읽기만 나오는 ${ignored.join(', ')}는 와도 무시)` : '';
    throw new ActionInputError(`${where}: 알 수 없는 칸 「${key}」 — 받는 칸: ${accepted.join(', ')}${tail}`);
  }
}

function asObject(raw: unknown, where: string): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new ActionInputError(`${where}는 객체여야 합니다.`);
  return raw as Record<string, unknown>;
}

function str(obj: Record<string, unknown>, key: string, where: string, max: number, required = false): string | undefined {
  const v = obj[key];
  if (v === undefined) {
    if (required) throw new ActionInputError(`${where}: ${key}가 필요합니다.`);
    return undefined;
  }
  if (typeof v !== 'string' || v.length > max) throw new ActionInputError(`${where}: ${key}는 ${max}자 이하의 문자열이어야 합니다.`);
  return v;
}

function bool(obj: Record<string, unknown>, key: string, where: string): boolean {
  const v = obj[key];
  if (v === undefined) return true;
  if (typeof v !== 'boolean') throw new ActionInputError(`${where}: ${key}는 true 또는 false여야 합니다.`);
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
      throw new ActionInputError(`${where}: characterPrompts는 글 ${CHARACTER_SLOTS_MAX}칸까지의 배열이어야 합니다.`);
    }
    characterPrompts = list.map((t: unknown, j: number) => {
      if (typeof t !== 'string' || t.length > WRITE_TEXT_MAX_LENGTH) {
        throw new ActionInputError(`${where}: characterPrompts[${j}]는 ${WRITE_TEXT_MAX_LENGTH}자 이하의 문자열이어야 합니다.`);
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
  if (!Array.isArray(raw)) throw new ActionInputError(`${where}: slots는 ${shape}.`);
  if (raw.length === 0 || (raw.length === 1 && Array.isArray(raw[0]) && raw[0].length === 0)) return [];
  if (raw.length > ADD_COLUMNS_MAX) throw new ActionInputError(`${where}: slots는 열 ${ADD_COLUMNS_MAX}개까지입니다.`);
  return raw.map((column: unknown, c: number) => {
    if (!Array.isArray(column) || column.length === 0) {
      throw new ActionInputError(`${where}: slots[${c}]는 조각이 하나 이상 든 배열이어야 합니다(빈 열은 만들지 않습니다) — slots는 ${shape}.`);
    }
    if (column.length > ADD_COLUMN_PIECES_MAX) throw new ActionInputError(`${where}: slots[${c}]는 조각 ${ADD_COLUMN_PIECES_MAX}개까지입니다.`);
    return column.map((p: unknown, r: number) => parsePiece(p, `${where}.slots[${c}][${r}]`));
  });
}

function unitNumber(obj: Record<string, unknown>, key: string, where: string): number {
  const v = obj[key];
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 1) throw new ActionInputError(`${where}: ${key}는 0~1 사이의 수여야 합니다.`);
  return v;
}

/** 캐릭터 항목 하나(씬 캐릭터·변형 씬 preset.characterPrompts·preset_edit 의 characters 공용). ignored = 읽기만 나오는 칸(와도 무시) */
export function parseCharacter(raw: unknown, where: string, ignored: readonly string[] = CHARACTER_IGNORED_KEYS): SceneCharacterSpec {
  const o = asObject(raw, where);
  checkKeys(o, where, CHARACTER_KEYS, ignored);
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

/** 생성 씬의 글·캐릭터·시드 칸(슬롯·해상도 제외) — scene_write 의 항목과 scene_manage add 의 scene 이 같은 검사를 쓴다 */
export const SCENE_NEW_CONTENT_KEYS = ['sceneUC', 'sceneCharacterUC', 'sceneCharacterPrompts', 'sceneCharacterPromptMode', 'sceneSeed'] as const;

function parseSceneTextContent(o: Record<string, unknown>, where: string): SceneContentSpec {
  let spec: SceneContentSpec = {};
  const uc = str(o, 'sceneUC', where, WRITE_TEXT_MAX_LENGTH);
  if (uc !== undefined) spec = { ...spec, sceneUC: uc };
  const cuc = str(o, 'sceneCharacterUC', where, WRITE_TEXT_MAX_LENGTH);
  if (cuc !== undefined) spec = { ...spec, sceneCharacterUC: cuc };
  if (o.sceneCharacterPrompts !== undefined) {
    const list = o.sceneCharacterPrompts;
    if (!Array.isArray(list) || list.length > CHARACTER_SLOTS_MAX) {
      throw new ActionInputError(`${where}: sceneCharacterPrompts는 항목 ${CHARACTER_SLOTS_MAX}개까지의 배열이어야 합니다(빈 배열 = 전부 비움).`);
    }
    spec = { ...spec, sceneCharacterPrompts: list.map((c: unknown, i: number) => parseCharacter(c, `${where}.sceneCharacterPrompts[${i}]`)) };
  }
  const mode = o.sceneCharacterPromptMode;
  if (mode !== undefined && mode !== null) {
    if (typeof mode !== 'string' || !(SCENE_CHARACTER_MODE_NAMES as readonly string[]).includes(mode)) {
      throw new ActionInputError(`${where}: sceneCharacterPromptMode는 ${SCENE_CHARACTER_MODE_NAMES.join('·')} 중 하나여야 합니다(null·생략 = 그대로).`);
    }
    spec = { ...spec, sceneCharacterPromptMode: mode as SceneCharacterModeName };
  }
  if (o.sceneSeed !== undefined) {
    const bad = seedInputProblem(o.sceneSeed, SCENE_SEED_MIN, 'sceneSeed');
    if (bad) throw new ActionInputError(`${where}: ${bad}`);
    spec = { ...spec, sceneSeed: o.sceneSeed as number | null };
  }
  return spec;
}

/** scene_manage 의 add(scene) — 새 씬에 함께 쓸 칸(2026-12-14). 받는 칸 = SCENE_NEW_CONTENT_KEYS(조합은 columns, 이름은 name). */
export function parseNewSceneContent(raw: unknown, where: string): SceneContentSpec {
  const o = asObject(raw, where);
  checkKeys(o, where, SCENE_NEW_CONTENT_KEYS, []);
  return parseSceneTextContent(o, where);
}

function parseItem(raw: unknown, at: number): SceneWriteItem {
  const where = `scenes[${at}]`;
  const o = asObject(raw, where);
  if (o.type === 'inpaint') throw new ActionInputError(`${where}: ${SCENE_WRITE_INPAINT_REASON}`);
  if (o.type !== undefined && o.type !== 'scene') throw new ActionInputError(`${where}: type은 'scene'이어야 합니다(이 호출은 생성 씬 — 생략 가능).`);
  checkKeys(o, where, SCENE_WRITE_KEYS, SCENE_WRITE_READ_ONLY_KEYS);
  const name = str(o, 'name', where, SCENE_NAME_MAX_LENGTH, true) as string;
  if (name.length === 0) throw new ActionInputError(`${where}: name이 비었습니다.`);
  const revision = str(o, 'revision', where, REVISION_MAX_LENGTH, true) as string;
  if (revision.length === 0) throw new ActionInputError(`${where}: revision이 비었습니다.`);
  let spec: SceneContentSpec = {};
  if (o.slots !== undefined) spec = { ...spec, slots: parseSlots(o.slots, where) };
  spec = { ...spec, ...parseSceneTextContent(o, where) };
  const resolution = o.resolution !== undefined ? parseResolutionInput(o.resolution, `${where}.resolution`) : undefined;
  return { at, name, revision, spec, ...(resolution ? { resolution } : {}) };
}

function parseVariantItem(raw: unknown, at: number): VariantWriteItem {
  const where = `scenes[${at}]`;
  const o = asObject(raw, where);
  if (o.type === 'scene') throw new ActionInputError(`${where}: ${SCENE_WRITE_SCENE_IN_VARIANT_REASON}`);
  if (o.type !== undefined && o.type !== 'inpaint') throw new ActionInputError(`${where}: type은 'inpaint'여야 합니다(이 호출은 변형 씬 — 생략 가능).`);
  if (o.sceneSeed !== undefined) throw new ActionInputError(`${where}: ${SCENE_WRITE_SEED_IN_VARIANT_REASON}`);
  const genKey = GENERATION_ONLY_KEYS.find((k) => o[k] !== undefined);
  if (genKey) {
    throw new ActionInputError(
      `${where}: 변형 씬에는 「${genKey}」 칸이 없습니다 — 네거티브·캐릭터 프롬프트는 preset의 그 칸(예: preset.uc·preset.characterPrompts)으로 쓰세요.`,
    );
  }
  checkKeys(o, where, SCENE_WRITE_VARIANT_KEYS, SCENE_WRITE_VARIANT_READ_ONLY_KEYS);
  const name = str(o, 'name', where, SCENE_NAME_MAX_LENGTH, true) as string;
  if (name.length === 0) throw new ActionInputError(`${where}: name이 비었습니다.`);
  const revision = str(o, 'revision', where, REVISION_MAX_LENGTH, true) as string;
  if (revision.length === 0) throw new ActionInputError(`${where}: revision이 비었습니다.`);
  // preset 은 null(읽기가 사전 세팅 없는 씬에 내는 값)이면 없는 것으로 — 칸 판정은 씬의 작업 종류를 알아야 해서 준비 단계에서
  const preset = o.preset === undefined || o.preset === null ? undefined : asObject(o.preset, `${where}.preset`);
  return {
    at,
    name,
    revision,
    ...(o.slots !== undefined ? { slots: parseSlots(o.slots, where) } : {}),
    ...(preset ? { preset } : {}),
    ...(o.resolution !== undefined ? { resolution: parseResolutionInput(o.resolution, `${where}.resolution`) } : {}),
  };
}

function checkOneEach(items: readonly { at: number; name: string }[]): void {
  const seen: Record<string, number> = Object.create(null);
  for (const it of items) {
    if (it.name in seen) throw new ActionInputError(`scenes[${it.at}]: scenes[${seen[it.name]}]와 같은 씬(「${it.name}」)입니다 — 한 항목으로 합치세요.`);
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
    throw new ActionInputError("type은 'scene'(생성 씬 — 기본) 또는 'inpaint'(변형 씬)여야 합니다.");
  }
  const type: 'scene' | 'inpaint' = obj.type === 'inpaint' ? 'inpaint' : 'scene';
  const list = obj.scenes;
  if (!Array.isArray(list) || list.length === 0) throw new ActionInputError('scenes는 1개 이상의 배열이어야 합니다.');
  if (list.length > SCENE_DETAIL_NAMES_MAX) throw new ActionInputError(`scenes는 한 번에 ${SCENE_DETAIL_NAMES_MAX}개까지입니다. 나눠서 부르세요.`);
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
  /** 쓸 칸(item.spec + 판정을 마친 해상도) */
  spec: SceneContentSpec;
  /** 사용자 지정 해상도를 64 배수로 올려 보정했는가(바뀔 때만) */
  adjusted: boolean;
}

/** 변형 씬 하나 — spec 은 준비 단계가 작업 종류로 거른 것, fields 는 바뀌는 칸('slots'·'preset.<칸>') */
interface VariantWriteEntry {
  item: VariantWriteItem;
  scene: AgentSceneView;
  spec: VariantContentSpec;
  fields: string[];
  combo: boolean;
  /** 사용자 지정 해상도를 64 배수로 올려 보정했는가(바뀔 때만) */
  adjusted: boolean;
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
        : `이 프로젝트(${session.name})의 생성 씬에 없습니다. scene_read로 이름을 확인하세요.`;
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
      problems = problems.concat([{ item: label, reason: '이 SDStudio에서는 씬 캐릭터 방식을 읽을 수 없어 sceneCharacterPromptMode를 쓰지 않았습니다.' }]);
      continue;
    }
    let spec = it.spec;
    let adjusted = false;
    if (it.resolution) {
      const r = resolveResolution(it.resolution, holderOf(scene), deps);
      if (!r.ok) {
        problems = problems.concat([{ item: label, reason: `resolution: ${r.reason}` }]);
        continue;
      }
      spec = { ...spec, resolution: r.value };
      adjusted = r.changed && r.adjusted;
    }
    const fields = sceneContentChanges(holderOf(scene), spec, (s) => (modeOf ? modeOf(s as unknown as AgentSceneView) : 'base'));
    revisions = revisions.concat([current]);
    entries = entries.concat([{ item: it, scene, fields, spec, adjusted }]);
    edits = edits.concat(sceneContentTextEdits(it.name, holderOf(scene), spec, fields));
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
  if (!preset || typeof preset !== 'object') return '이 변형 씬에는 사전 세팅이 없어 preset을 쓸 수 없습니다.';
  const def = deps.workflowDef(scene.workflowType ?? '');
  if (!def) return `작업 종류 「${scene.workflowType ?? ''}」를 알 수 없어 preset을 쓸 수 없습니다.`;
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
        return `${where}.preset: characterPrompts는 항목 ${CHARACTER_SLOTS_MAX}개까지의 배열이어야 합니다(빈 배열 = 전부 비움).`;
      }
      try {
        out = { ...out, characterPrompts: v.map((c: unknown, i: number) => parseCharacter(c, `${where}.preset.characterPrompts[${i}]`)) };
      } catch (e) {
        if (e instanceof ActionInputError) return e.message;
        throw e;
      }
    } else if (key === 'strength' || key === 'noise') {
      const n = typeof v === 'number' && writer?.unitValue ? writer.unitValue(v) : undefined;
      if (n === undefined) return `${where}.preset: ${key}는 0~1 사이의 수여야 합니다(0.01 단위로 반올림).`;
      out = key === 'strength' ? { ...out, strength: n } : { ...out, noise: n };
    } else if (key === SEED_FIELD) {
      const bad = seedInputProblem(v, PRESET_SEED_MIN, 'seed');
      if (bad) return `${where}.preset: ${bad}`;
      out = { ...out, seed: v as number | null };
    } else {
      if (typeof v !== 'string' || v.length > WRITE_TEXT_MAX_LENGTH) return `${where}.preset: ${key}는 ${WRITE_TEXT_MAX_LENGTH}자 이하의 문자열이어야 합니다.`;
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
        : `이 프로젝트(${session.name})의 변형 씬에 없습니다. scene_read(type: inpaint)로 이름을 확인하세요.`;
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
    let adjusted = false;
    if (it.resolution) {
      const r = resolveResolution(it.resolution, variantHolderOf(scene), deps);
      if (!r.ok || (r.changed && scene.workflowType === MIRROR_WORKFLOW)) {
        problems = problems.concat([{ item: label, reason: `resolution: ${r.ok ? RESOLUTION_MIRROR_REASON : r.reason}` }]);
        continue;
      }
      spec = { ...spec, resolution: r.value };
      adjusted = r.changed && r.adjusted;
    }
    const fields = variantContentChanges(holder, spec);
    revisions = revisions.concat([current]);
    entries = entries.concat([{ item: it, scene, spec, fields, combo, adjusted }]);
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
    if (!writer.applyVariantContents) throw new Error('이 SDStudio에서는 변형 씬 내용 쓰기를 할 수 없습니다.');
    const scene = Array.from(new Set(live.reduce<string[]>((acc, e) => acc.concat(variantContentUndoKeys(e.fields).scene), [])));
    const preset = Array.from(new Set(live.reduce<string[]>((acc, e) => acc.concat(variantContentUndoKeys(e.fields).preset), [])));
    const items: AgentVariantContentWrite[] = live.map((e) => ({ scene: e.scene, spec: e.spec, fields: e.fields, combo: e.combo }));
    writer.applyVariantContents(plan.session, items, { scene, preset }, labelOf(deps, plan));
    return;
  }
  const live = liveEntries(plan);
  const keys = Array.from(new Set(live.reduce<string[]>((acc, e) => acc.concat(sceneContentUndoKeys(e.fields)), [])));
  const items: AgentSceneContentWrite[] = live.map((e) => ({ scene: e.scene, spec: e.spec, fields: e.fields }));
  writer.applySceneContents(plan.session, items, keys, labelOf(deps, plan));
}

/** 씬 한 줄 — 미리보기는 지금 번호·쓸 조합의 크기, 결과는 대입 뒤 번호·크기 */
/** 해상도를 바꾸는 씬이면 쓸 값(보정했으면 adjusted) — 결과·미리보기의 씬 한 줄에 */
function resolutionView(spec: { resolution?: SceneResolutionSpec }, fields: readonly string[], adjusted: boolean) {
  if (!fields.includes('resolution') || !spec.resolution) return {};
  return { resolution: { ...resolutionSpecView(spec.resolution), ...(adjusted ? { adjusted: true } : {}) } };
}

function sceneView(session: AgentSessionView, e: SceneWriteEntry, after: boolean) {
  const slots = after || e.item.spec.slots === undefined || e.item.spec.slots.length === 0 ? e.scene.slots : e.item.spec.slots;
  return {
    type: 'scene' as const,
    name: e.scene.name,
    revision: revisionOfScene(session, e.scene),
    changed: e.fields,
    ...sceneSlotCounts(slots),
    ...resolutionView(e.spec, e.fields, e.adjusted),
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
    ...resolutionView(e.spec, e.fields, e.adjusted),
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
        ? { label: labelOf(deps, plan) }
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
/** 해상도 칸 스키마(scene_write·preset_edit 공용) — 값 목록·1MP 판정은 길어서 실패 사유로 */
export const RESOLUTION_PROP = () => ({
  type: 'object',
  description: 'scene_read의 resolution 모양 그대로. 1MP 이하만(넘으면 사유에 선택할 수 있는 값).',
  properties: {
    preset: { type: 'string', maxLength: RESOLUTION_PRESET_MAX_LENGTH },
    width: { type: 'integer' },
    height: { type: 'integer' },
  },
  required: ['preset'],
  additionalProperties: false,
});

/** 캐릭터 항목 하나의 스키마(씬 캐릭터와 preset_edit 의 characters 공용 — parseCharacter 와 짝) */
export const CHARACTER_ITEM_PROP = () => ({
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
});

export const SCENE_WRITE_DESCRIPTION =
  '씬 여러 개의 내용을 통째로 씀. scene_read(names)의 items를 편집해 그대로 넣을 것(name·revision 필수, 한 호출 = 한 type). 적은 칸만 바뀌고 그 칸은 준 값 전체가 됨. 생성 씬: slots(열마다 조각 객체 목록, 목록에 없는 조각은 사라짐), sceneUC, sceneCharacterUC, sceneCharacterPrompts(빈 배열 = 전부 비움), sceneCharacterPromptMode(base·mix·scene), sceneSeed(null = 비움). 변형 씬(type: inpaint): slots(조합을 쓰는 씬만), preset. 두 type 공통 resolution. 조각·캐릭터의 id는 읽은 그대로 두고 새것에는 쓰지 말 것. meta·이미지는 바꾸지 않음(와도 무시). 글 한 칸만 편집할 때는 scene_prompt_edit.';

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
              items: CHARACTER_ITEM_PROP(),
            },
            // 읽기는 방식이 정해지지 않은 씬에 null 을 낸다 — 그대로 돌려줄 수 있게 null(= 그대로)도 받는다
            sceneCharacterPromptMode: { type: ['string', 'null'], enum: [...SCENE_CHARACTER_MODE_NAMES, null] },
            // 씬 전용 시드 — null = 비움(같은 선례: 타입 배열에 null). 범위는 parse 가 사유와 함께 답한다
            sceneSeed: { type: ['integer', 'null'] },
            resolution: RESOLUTION_PROP(),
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
