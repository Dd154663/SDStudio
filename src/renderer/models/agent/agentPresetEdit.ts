// AI 에이전트 A2 파트 4 — preset_edit(프로젝트 사전 세팅의 프롬프트 칸 편집). 순수 TypeScript — 앱은 deps(실행기)로만 고친다.
//
// · 대상 고르기·개정 번호·고칠 수 있는 칸은 preset_detail 과 같은 함수(agentPromptTools.ts 의 resolvePresetTarget·
//   presetRevisionOfTarget·promptFieldsOf) — 칸 판정을 따로 두지 않는다. 변형 작업 종류는 거기서 거부되고 scene_edit 로 안내.
// · 되돌리기: 실행기 editWorkflow(= presetUndo.editWorkflowFields) 한 번 = 프로젝트 스택 1항목. 'session' 대상(추가 프롬프트)은
//   화면의 setExtraPromptRecorded 와 같은 상태 짝(fieldsAdapter, holder = session, keys ['extraPrompt'])·같은 스택이다.
//   글로벌 라이브러리(그림체·캐릭터 프리셋)는 범위 밖 — 손대지 않는다.
// · 기본 캐릭터 순서(character_order — 빈 곳 메우기 1차): preset·shared 의 characterPrompts 를 합친 기본 캐릭터 **전부**를 새 화면 순서로
//   ({source, index} 순열 — 빠짐·겹침·없는 번호는 각각 사유). 화면 순서 규칙 = agentPromptTools.baseCharacterOrderOf(읽기의 order 와 같은 함수).
//   대입은 화면의 reorderBaseCharacterPrompts 와 같은 자료(항목마다 {...item, order: 자리} 인 새 객체, 새 배열 대입). 새 기록 함수를 쓰지 않고
//   글 고침과 같은 editWorkflowFields(preset·shared 의 characterPrompts 칸 통째 보관)에 칸을 더해 같은 1항목. edits 와 함께 와도 1항목.
// · 시드(seed — 2026-12-06): 화면 「시드」 줄과 같은 칸 = 그 작업 종류의 공용 설정 shared.seed(사전 세팅 하나가 아니라 그 작업 종류 공용).
//   판정 = 화면 NullIntInput(양의 정수만 — 0 이하는 빈 값으로 돌림), 위는 생성이 쓰는 MAX_NAI_SEED 까지. null = 비움(undefined 대입, 화면과 같음).
//   시드 칸이 없는 작업 종류·그림체 카드 화면(동결 등급) 작업 종류는 사유로 거부. 기록은 같은 editWorkflowFields 에 ['shared','seed'] 를 더해 1항목.
// · 샘플링 칸(settings — 묶음 4): 화면 「샘플링/모델 설정」 묶음의 칸 전부(agentPromptTools.settingFieldsOf — 칸 이름 = preset_detail 의 values 이름).
//   판정은 화면 WFRInline 과 같게: 수 칸 = 변수의 min·max·step(슬라이더), 샘플러 = V5 계열이면 V5_SAMPLERS 아니면 Sampling 전부, 노이즈 스케줄 =
//   NoiseSchedule 전부, 켬끔 = true·false. 모델(config.modelVersion, 화면 편집기와 같은 normalizeModelVersion)이 V5 계열이면 화면이 숨기는 칸,
//   V5M 이면 화면이 고정값으로 잠그는 칸(스텝·샘플러·CFG 리스케일)은 사유로 거부. 그림체 카드 화면(동결 등급) 종류도 거부.
//   대입은 화면 setWorkflowField 와 같은 길 — 그림체의 샘플링 필드는 setPresetSamplingField(지금 모델 계열의 프로필까지 함께, 다른 계열의 값은
//   그대로 — SPEC §11), 그 밖(공용 설정의 바이브 강도 정규화)은 칸 대입. 기록은 1초 병합 판이 아니라 같은 editWorkflowFields 1항목
//   (샘플링 필드의 보관 칸 = presetUndo.workflowFieldKeys — 미러 필드 전부와 samplingProfiles·samplingProfileFamily). 스텝 28 초과는 막지 않고 note.
// · 새 씬 해상도(new_scene_resolution — 묶음 4): 세션 칸 newSceneResolution(화면 사전 세팅 패널의 「새 씬 해상도」 줄). 값 판정은 scene_write 의
//   해상도와 같은 함수(agentSceneWrite.resolveResolution — 1MP 이하, custom 은 화면과 같은 64 배수 보정). 없는 값 = portrait 로 본다(씬 추가와 같음).
//   기록은 같은 editWorkflowFields 에 ['session','newSceneResolution'] 을 더해 1항목(추가 프롬프트와 같은 세션 칸 — 화면의 1초 병합 판은 쓰지 않음).

import { ActionInputError, readArgs } from './agentActions';
import type { ActionContext, ActionDef } from './agentActions';
import type { AgentToolResult } from './agentEndpoint';
import { orderListProblem } from './agentPieceEdit';
import {
  BASE_CHARACTER_FIELD,
  baseCharacterOrderOf,
  hasSeedField,
  settingFieldsOf,
  promptFieldsOf,
  SEED_FIELD,
  promptVarKind,
  presetRevisionOfTarget,
  resolvePresetTarget,
} from './agentPromptTools';
import type { BaseCharacterSpot, PresetTarget, SettingField } from './agentPromptTools';
import {
  parseResolutionInput,
  PRESET_SEED_MIN,
  RESOLUTION_PROP,
  resolutionSpecView,
  resolveResolution,
  seedInputProblem,
} from './agentSceneWrite';
import type { ResolutionInput } from './agentSceneWrite';
import { NoiseSchedule, Sampling } from '../../backends/imageGen';
import type { ModelVersion } from '../../backends/imageGen';
import { isV5ModelVersion, naiFixedSettings, normalizeModelVersion, V5_SAMPLERS } from '../../backends/genVendors/naiModelCapabilities';
import {
  MODEL_SAMPLING_FIELDS,
  samplingFamilyForModel,
  setPresetSamplingField,
  V5_MEDIUM_TEXT,
} from '../modelSamplingProfiles';
import { PRESET_NAME_MAX_LENGTH, WORKFLOW_TYPE_MAX_LENGTH } from './agentToolDefs';
import { presetPanelOf } from '../presetArrange';
import { seedValueOf } from '../sceneContentWrite';
import {
  ALL_OR_NOTHING_HEAD,
  CHARACTER_INDEX_MAX,
  executeWrite,
  itemArray,
  itemInt,
  itemString,
  PREVIEW_NOTE,
  readItemArgs,
  refusal,
  requireWriteSession,
  REVISION_MAX_LENGTH,
  revisionProblem,
  sizedPreview,
  sizedResult,
  styleReport,
  textOf,
  UNDO_HINT,
  withCharacterPart,
  WRITE_EDITS_MAX,
  WRITE_TEXT_MAX_LENGTH,
  writerAvailable,
} from './agentWriteShared';
import type { AgentWorkflowTarget, Prepared, WriteProblem } from './agentWriteShared';
import type { PromptFieldEdit, PromptStyleCheckResult } from './promptStyleCheck';
import type { AgentReadDeps, AgentSessionView } from './agentReadTools';

type Source = 'preset' | 'shared' | 'session';
const SOURCES: readonly Source[] = ['preset', 'shared', 'session'];
const FIELD_NAME_MAX_LENGTH = 100;

export interface PresetEditItem {
  at: number;
  source: Source;
  field: string;
  index?: number;
  part?: 'prompt' | 'uc';
  text: string;
}

export interface PresetEditInput {
  workflow: string | undefined;
  name: string | undefined;
  revision: string;
  edits: PresetEditItem[];
  /** 기본 캐릭터 전부의 새 화면 순서(없으면 순서는 그대로) */
  characterOrder?: BaseCharacterSpot[];
  /** 공용 설정의 시드 — 정수 = 정하기, null = 비우기, 없으면 그대로 */
  seed?: number | null;
  /** 샘플링 칸(칸 이름 → 새 값). 칸·값 판정은 준비 단계(작업 종류·모델에 따라) */
  settings?: Record<string, unknown>;
  /** 새 씬 기본 해상도(scene_list 의 resolution 모양) */
  newSceneResolution?: ResolutionInput;
}

/** 모델 사정(설정 읽기가 비동기라 준비 전에 한 번 읽는다 — 화면 편집기와 같은 normalizeModelVersion) */
interface SettingsModel {
  version: string;
  label: string;
}

/** character_order 항목 수 상한(preset·shared 의 캐릭터 전부) */
export const CHARACTER_ORDER_MAX = (CHARACTER_INDEX_MAX + 1) * 2;

export const NEED_EDITS_OR_ORDER = 'edits·character_order·seed·settings·new_scene_resolution 중 하나 이상이 필요합니다.';

/** 샘플링 칸으로 받을 수 있는 이름 전부(작업 종류마다 실제로 있는 칸은 준비 단계에서 — 화면 「샘플링/모델 설정」 묶음) */
export const SETTING_NAMES = [...MODEL_SAMPLING_FIELDS, 'normalizeStrength'] as const;
/** 화면 WFRInline 이 V5 계열 모델에서 그리지 않는 칸(PreSetEdtior 의 같은 목록 — 화면 쪽은 컴포넌트 안 배열이라 여기 같은 값을 둔다) */
export const V5_HIDDEN_SETTINGS: readonly string[] = [
  'noiseSchedule',
  'varietyPlus',
  'legacyPromptConditioning',
  'deliberateEulerAncestralBug',
  'normalizeStrength',
];
/** V5M(naiFixedSettings 가 있는 모델)에서 화면이 고정값으로 잠그는 칸 */
export const FIXED_MODEL_SETTINGS: readonly string[] = ['steps', 'cfgRescale', 'sampling'];
/** 이 값을 넘는 스텝은 무료 생성 조건 밖(isOpusFreeEligible 의 28) — 막지 않고 note */
export const FREE_STEPS_MAX = 28;
export const STEPS_ANLAS_NOTE = `${FREE_STEPS_MAX}을 넘는 스텝은 생성할 때 Anlas 가 듭니다.`;

// ── 1. 입력 검증 ──

export function parsePresetEdit(args: unknown): PresetEditInput {
  const obj = readArgs(args, ['workflow', 'name', 'revision', 'edits', 'character_order', 'seed', 'settings', 'new_scene_resolution']);
  const top = '입력';
  const workflow = itemString(obj, 'workflow', top, WORKFLOW_TYPE_MAX_LENGTH, { nonEmpty: true });
  const name = itemString(obj, 'name', top, PRESET_NAME_MAX_LENGTH, { nonEmpty: true });
  const revision = itemString(obj, 'revision', top, REVISION_MAX_LENGTH, { required: true, nonEmpty: true }) as string;
  if (
    obj.edits === undefined &&
    obj.character_order === undefined &&
    obj.seed === undefined &&
    obj.settings === undefined &&
    obj.new_scene_resolution === undefined
  ) {
    throw new ActionInputError(NEED_EDITS_OR_ORDER);
  }
  const settings = obj.settings === undefined ? undefined : parseSettings(obj.settings);
  const newSceneResolution =
    obj.new_scene_resolution === undefined ? undefined : parseResolutionInput(obj.new_scene_resolution, 'new_scene_resolution');
  // 시드 — 화면 NullIntInput 과 같은 판정(0 이하는 받지 않음), 위는 생성이 쓰는 MAX_NAI_SEED 까지
  const seedBad = obj.seed === undefined ? undefined : seedInputProblem(obj.seed, PRESET_SEED_MIN, 'seed');
  if (seedBad) throw new ActionInputError(seedBad);
  const list = obj.edits === undefined ? [] : itemArray(obj, 'edits', WRITE_EDITS_MAX);
  const spots: Record<string, number> = Object.create(null);
  const edits = list.map((raw, at): PresetEditItem => {
    const where = `edits[${at}]`;
    const o = readItemArgs(raw, where, ['source', 'field', 'index', 'part', 'text']);
    const source = o.source;
    if (typeof source !== 'string' || !(SOURCES as readonly string[]).includes(source)) {
      throw new ActionInputError(`${where}: source 는 'preset'·'shared'·'session' 중 하나여야 합니다(preset_detail 의 prompts[].source).`);
    }
    const field = itemString(o, 'field', where, FIELD_NAME_MAX_LENGTH, { required: true, nonEmpty: true }) as string;
    const index = itemInt(o, 'index', where, CHARACTER_INDEX_MAX, false);
    const part = o.part;
    if (part !== undefined && part !== 'prompt' && part !== 'uc') {
      throw new ActionInputError(`${where}: part 는 'prompt' 또는 'uc' 여야 합니다.`);
    }
    if (part !== undefined && index === undefined) throw new ActionInputError(`${where}: part 는 index 와 함께 씁니다.`);
    const text = itemString(o, 'text', where, WRITE_TEXT_MAX_LENGTH, { required: true }) as string;
    const spot = [source, field, index, index === undefined ? '' : part ?? 'prompt'].join('|');
    if (spot in spots) {
      throw new ActionInputError(`${where}: edits[${spots[spot]}] 와 같은 칸을 고칩니다 — 한 항목으로 합치세요.`);
    }
    spots[spot] = at;
    return { at, source: source as Source, field, index, part: part as PresetEditItem['part'], text };
  });
  const characterOrder =
    obj.character_order === undefined
      ? undefined
      : itemArray(obj, 'character_order', CHARACTER_ORDER_MAX).map((raw, at): BaseCharacterSpot => {
          const where = `character_order[${at}]`;
          const o = readItemArgs(raw, where, ['source', 'index']);
          if (o.source !== 'preset' && o.source !== 'shared') {
            throw new ActionInputError(`${where}: source 는 'preset' 또는 'shared' 여야 합니다(preset_detail 의 prompts[].source).`);
          }
          return { source: o.source, index: itemInt(o, 'index', where, CHARACTER_INDEX_MAX, true) as number };
        });
  return {
    workflow,
    name,
    revision,
    edits,
    ...(characterOrder ? { characterOrder } : {}),
    ...(obj.seed !== undefined ? { seed: obj.seed as number | null } : {}),
    ...(settings ? { settings } : {}),
    ...(newSceneResolution ? { newSceneResolution } : {}),
  };
}

/** settings 모양 — 칸 이름 → 수·글·켬끔 하나(칸이 그 작업 종류에 있는가·값 범위는 준비 단계) */
function parseSettings(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new ActionInputError('settings 는 칸 이름 → 값 객체여야 합니다.');
  const o = raw as Record<string, unknown>;
  const keys = Object.keys(o);
  if (keys.length === 0) throw new ActionInputError('settings 에 칸이 하나 이상 필요합니다.');
  for (const key of keys) {
    if (!(SETTING_NAMES as readonly string[]).includes(key)) {
      throw new ActionInputError(`settings: 알 수 없는 칸 「${key}」 — 샘플링 칸: ${SETTING_NAMES.join(', ')}(preset_detail 의 values 이름)`);
    }
    const v = o[key];
    if (typeof v !== 'number' && typeof v !== 'string' && typeof v !== 'boolean') {
      throw new ActionInputError(`settings.${key} 는 수·글·true/false 중 하나여야 합니다.`);
    }
  }
  return { ...o };
}

// ── 2. 대상 찾기·바뀔 내용 계산 ──

export interface PresetChange {
  item: PresetEditItem;
  label: string;
  before: string;
  after: string;
  apply(): void;
}

/** 기본 캐릭터 순서 바꾸기(바뀔 때만) */
interface CharacterOrderChange {
  before: BaseCharacterSpot[];
  after: BaseCharacterSpot[];
  /** 대입 칸(characterPrompts 가 캐릭터 목록 변수인 source) */
  sources: ('preset' | 'shared')[];
  changed: boolean;
}

/** 공용 설정의 시드 바꾸기(seed 를 줬을 때) — before = 지금 값(숫자가 아니면 null) */
interface SeedChange {
  before: number | null;
  after: number | null;
  changed: boolean;
}

/** 샘플링 칸 하나 바꾸기 */
interface SettingChange {
  field: string;
  source: 'preset' | 'shared';
  label: string;
  before: unknown;
  after: string | number | boolean;
  changed: boolean;
}

/** 새 씬 해상도 바꾸기(new_scene_resolution 을 줬을 때) */
interface NewSceneResolutionChange {
  before: ReturnType<typeof resolutionSpecView>;
  value: { resolution: string; width?: number; height?: number };
  changed: boolean;
  adjusted: boolean;
}

interface PresetPlan {
  session: AgentSessionView;
  target: PresetTarget;
  changes: PresetChange[];
  order?: CharacterOrderChange;
  seed?: SeedChange;
  settings?: SettingChange[];
  /** 샘플링 필드 대입에 쓰는 지금 모델 계열(없으면 칸만 대입 — 화면과 같음) */
  family?: ReturnType<typeof samplingFamilyForModel>;
  newScene?: NewSceneResolutionChange;
}

export const NO_SEED_FIELD = (title: string) => `「${title}」 에는 시드 칸이 없어 seed 를 쓸 수 없습니다.`;
/** 그림체 카드 화면(동결 등급)의 작업 종류 — 새 칸을 열지 않는다(사유 글에서만 화면 이름을 꺼낸다) */
export const SEED_FROZEN_KIND = (title: string) =>
  `「${title}」(이지 모드 화면)의 시드는 이 도구로 바꾸지 않습니다 — 사용자가 SDStudio 화면에서 바꿉니다.`;

/** seed → 시드 바꾸기 계획 또는 사유 글. 대상 = 그 작업 종류의 공용 설정(shared.seed — 화면 「시드」 줄과 같은 칸) */
function seedChangeOf(t: PresetTarget, wanted: number | null): SeedChange | string {
  if (presetPanelOf(t.def.editor) === 'cards') return SEED_FROZEN_KIND(t.def.title);
  if (!t.shared || !hasSeedField(t.def, 'shared')) return NO_SEED_FIELD(t.def.title);
  const before = seedValueOf(t.shared[SEED_FIELD]);
  return { before, after: wanted, changed: before !== wanted };
}

export const NO_SETTINGS = (title: string) => `「${title}」 에는 샘플링 칸이 없어 settings 를 쓸 수 없습니다.`;
export const SETTINGS_FROZEN_KIND = (title: string) =>
  `「${title}」(이지 모드 화면)의 샘플링 칸은 이 도구로 바꾸지 않습니다 — 사용자가 SDStudio 화면에서 바꿉니다.`;

/** 수 칸 하나 — 변수의 min·max·step(화면 슬라이더)에 맞으면 step 자릿수로 다듬은 값, 아니면 undefined */
function gridValue(v: number, f: SettingField): number | undefined {
  const min = f.min ?? 0;
  const max = f.max ?? Infinity;
  const step = f.step ?? 1;
  if (!Number.isFinite(v) || v < min - 1e-9 || v > max + 1e-9) return undefined;
  const k = Math.round((v - min) / step);
  if (Math.abs(min + k * step - v) > 1e-6) return undefined;
  const digits = (String(step).split('.')[1] ?? '').length;
  return Number((min + k * step).toFixed(digits));
}

/** settings → 바꾸기 목록 또는 사유들(칸마다). 화면 WFRInline 과 같은 판정 — 위 머리 주석 */
function settingChangesOf(t: PresetTarget, wanted: Record<string, unknown>, model: SettingsModel): SettingChange[] | WriteProblem[] {
  const where = (k: string) => `settings.${k}`;
  if (presetPanelOf(t.def.editor) === 'cards') return [{ item: 'settings', reason: SETTINGS_FROZEN_KIND(t.def.title) }];
  const fields = settingFieldsOf(t.def);
  if (fields.length === 0) return [{ item: 'settings', reason: NO_SETTINGS(t.def.title) }];
  const v5 = isV5ModelVersion(model.version as ModelVersion);
  const fixed = naiFixedSettings(model.version as ModelVersion);
  let problems: WriteProblem[] = [];
  let out: SettingChange[] = [];
  for (const key of Object.keys(wanted)) {
    const raw = wanted[key];
    const f = fields.find((x) => x.field === key);
    const bad = (reason: string) => {
      problems = problems.concat([{ item: where(key), reason }]);
    };
    if (!f) {
      bad(`「${t.def.title}」 에서 고칠 수 있는 샘플링 칸이 아닙니다(칸: ${fields.map((x) => x.field).join(', ')}).`);
      continue;
    }
    const holder = f.source === 'preset' ? t.preset : t.shared;
    if (!holder) {
      bad(f.source === 'preset' ? '고른 사전 세팅이 없어 쓸 수 없습니다.' : '공용 설정이 없어 쓸 수 없습니다.');
      continue;
    }
    if (v5 && V5_HIDDEN_SETTINGS.includes(key)) {
      bad(`지금 모델(${model.label})에서는 SDStudio 화면에도 없는 칸이라 쓰지 않습니다.`);
      continue;
    }
    if (fixed && FIXED_MODEL_SETTINGS.includes(key)) {
      const head =
        key === 'cfgRescale'
          ? V5_MEDIUM_TEXT.cfgRescaleUnsupported
          : V5_MEDIUM_TEXT.fixedField(String(key === 'steps' ? fixed.steps : fixed.sampler));
      bad(`${head} — 화면에서도 바꿀 수 없는 칸입니다.`);
      continue;
    }
    let after: string | number | boolean | undefined;
    if (f.varType === 'int') {
      after = typeof raw === 'number' ? gridValue(raw, f) : undefined;
      if (after === undefined) {
        bad(`${f.min ?? 0}~${f.max ?? '∞'} 사이, ${f.step ?? 1} 단위의 수여야 합니다(화면 슬라이더와 같음).`);
        continue;
      }
    } else if (f.varType === 'sampling') {
      const options: readonly string[] = v5 ? V5_SAMPLERS : Object.values(Sampling);
      if (typeof raw !== 'string' || !options.includes(raw)) {
        bad(`지금 모델(${model.label})에서 고를 수 있는 샘플러: ${options.join(', ')}`);
        continue;
      }
      after = raw;
    } else if (f.varType === 'noiseSchedule') {
      const options: readonly string[] = Object.values(NoiseSchedule);
      if (typeof raw !== 'string' || !options.includes(raw)) {
        bad(`고를 수 있는 노이즈 스케줄: ${options.join(', ')}`);
        continue;
      }
      after = raw;
    } else {
      if (typeof raw !== 'boolean') {
        bad('true 또는 false 여야 합니다.');
        continue;
      }
      after = raw;
    }
    const before = holder[key];
    out = out.concat([{ field: key, source: f.source, label: f.label, before, after, changed: !Object.is(before, after) }]);
  }
  return problems.length > 0 ? problems : out;
}

const spotKey = (x: BaseCharacterSpot) => `${x.source}:${x.index}`;

export const NO_BASE_CHARACTERS = (title: string) =>
  `「${title}」 에는 기본 캐릭터 목록(characterPrompts)이 없어 character_order 를 쓸 수 없습니다.`;

export const CHARACTER_ORDER_PROBLEM = (detail: string) =>
  `character_order 는 기본 캐릭터 전부를 {source, index} 로 한 번씩 넣은 새 화면 순서여야 합니다 — ${detail}. preset_detail 의 characters[].order 순서를 고쳐서 넣으세요.`;

/** character_order → 순서 바꾸기 계획 또는 사유 글 */
function characterOrderOf(t: PresetTarget, wanted: readonly BaseCharacterSpot[]): CharacterOrderChange | string {
  const before = baseCharacterOrderOf(t.def, t.presetPlain, t.sharedPlain);
  const sources = (['preset', 'shared'] as const).filter((src) => hasBaseList(t, src));
  if (sources.length === 0) return NO_BASE_CHARACTERS(t.def.title);
  const bad = orderListProblem(wanted.map(spotKey), before.map(spotKey));
  if (bad) return CHARACTER_ORDER_PROBLEM(bad);
  return { before, after: wanted.slice(), sources: sources.slice(), changed: wanted.some((x, i) => spotKey(x) !== spotKey(before[i])) };
}

/** 그 source 에 기본 캐릭터 목록 칸이 있는가(빈 목록 포함 — baseCharacterOrderOf 와 같은 판정) */
function hasBaseList(t: PresetTarget, source: 'preset' | 'shared'): boolean {
  const holder = source === 'preset' ? t.presetPlain : t.sharedPlain;
  return !!holder && promptVarKind(t.def, source, BASE_CHARACTER_FIELD) === 'characters';
}

/** 화면의 reorderBaseCharacterPrompts 와 같은 대입 — 항목마다 {...item, order: 자리} 인 새 객체, 새 배열 */
function applyCharacterOrder(t: PresetTarget, order: CharacterOrderChange): void {
  const at = new Map(order.after.map((x, i) => [spotKey(x), i] as const));
  for (const source of order.sources) {
    const holder = source === 'preset' ? t.preset : t.shared;
    if (!holder || !Array.isArray(holder[BASE_CHARACTER_FIELD])) continue;
    holder[BASE_CHARACTER_FIELD] = holder[BASE_CHARACTER_FIELD].map((item: any, index: number) => ({
      ...item,
      order: at.get(spotKey({ source, index })),
    }));
  }
}

function holderOf(session: AgentSessionView, t: PresetTarget, source: Source): any {
  if (source === 'session') return session;
  return source === 'preset' ? t.preset : t.shared;
}

function fieldNameOf(item: PresetEditItem, label: string): string {
  const head = `${item.source}:${label}`;
  return item.index === undefined ? head : `${head} 캐릭터 ${item.index}${item.part === 'uc' ? ' 네거티브' : ''}`;
}

/**
 * 고른 사전 세팅(t)의 칸 하나를 it.text 로 바꾸는 변경, 고칠 수 없으면 사유 글. preset_edit 와 prompt_replace(A4 파트 7)가 같은 함수를 쓴다
 * (칸 판정 = preset_detail 의 prompts, 대입 규칙·캐릭터 목록 처리 한 벌). 대입은 돌려준 변경의 apply 로만(실행기 editWorkflow 안에서).
 */
export function presetChangeOf(session: AgentSessionView, t: PresetTarget, it: PresetEditItem): PresetChange | string {
  const { prompts } = promptFieldsOf(t.def, t.presetPlain, t.sharedPlain, session.extraPrompt);
  const entry = prompts.find((p) => p.source === it.source && p.field === it.field) as
    | { label?: string; kind?: string }
    | undefined;
  if (!entry) {
    const names = prompts.map((p) => `${String(p.source)}.${String(p.field)}`).join(', ') || '없음';
    return `이 사전 세팅에서 고칠 수 있는 프롬프트 칸이 아닙니다(고칠 수 있는 칸: ${names} — preset_detail 의 prompts).`;
  }
  const holder = holderOf(session, t, it.source);
  const label = String(entry.label ?? it.field);
  if (entry.kind === 'characters') {
    if (it.index === undefined) return '캐릭터 프롬프트 칸은 index(캐릭터 번호, 0부터)가 필요합니다.';
    const list: any[] = Array.isArray(holder?.[it.field]) ? holder[it.field] : [];
    const index = it.index;
    if (index >= list.length) return `캐릭터 ${index} 가 없습니다(캐릭터 프롬프트 ${list.length}개, 0부터).`;
    const part = it.part ?? 'prompt';
    return {
      item: it,
      label,
      before: textOf(list[index]?.[part]),
      after: it.text,
      apply: () => {
        holder[it.field] = withCharacterPart(holder[it.field] ?? [], index, part, it.text);
      },
    };
  }
  if (it.index !== undefined) return '글 한 칸이라 index·part 를 쓰지 않습니다.';
  return {
    item: it,
    label,
    before: textOf(holder?.[it.field]),
    after: it.text,
    apply: () => {
      holder[it.field] = it.text;
    },
  };
}

export function preparePresetEdit(
  session: AgentSessionView,
  deps: AgentReadDeps,
  input: PresetEditInput,
  model?: SettingsModel,
): Prepared<PresetPlan> {
  const resolved = resolvePresetTarget(session, deps, { workflow: input.workflow, name: input.name });
  if (!resolved.ok) return { ok: false, result: resolved.error };
  const t = resolved.target;
  const current = presetRevisionOfTarget(session, t);
  const bad = revisionProblem(input.revision, current);
  if (bad) return { ok: false, result: refusal(ALL_OR_NOTHING_HEAD, [{ item: `사전 세팅 「${t.presetName ?? t.def.title}」`, reason: bad }]) };
  let problems: WriteProblem[] = [];
  let changes: PresetChange[] = [];
  for (const it of input.edits) {
    const c = presetChangeOf(session, t, it);
    if (typeof c === 'string') problems = problems.concat([{ item: `edits[${it.at}] ${it.source}.${it.field}`, reason: c }]);
    else changes = changes.concat([c]);
  }
  let order: CharacterOrderChange | undefined;
  if (input.characterOrder) {
    const o = characterOrderOf(t, input.characterOrder);
    if (typeof o === 'string') problems = problems.concat([{ item: 'character_order', reason: o }]);
    else order = o;
  }
  let seed: SeedChange | undefined;
  if (input.seed !== undefined) {
    const sc = seedChangeOf(t, input.seed);
    if (typeof sc === 'string') problems = problems.concat([{ item: 'seed', reason: sc }]);
    else seed = sc;
  }
  let settings: SettingChange[] | undefined;
  if (input.settings) {
    const sc = settingChangesOf(t, input.settings, model ?? { version: normalizeModelVersion(undefined), label: '' });
    if (sc.length > 0 && 'reason' in sc[0]) problems = problems.concat(sc as WriteProblem[]);
    else settings = sc as SettingChange[];
  }
  let newScene: NewSceneResolutionChange | undefined;
  if (input.newSceneResolution) {
    const cur = session.newSceneResolution;
    const holder = {
      resolution: cur?.resolution ?? 'portrait',
      resolutionWidth: cur?.width,
      resolutionHeight: cur?.height,
    };
    const r = resolveResolution(input.newSceneResolution, holder, deps);
    if (!r.ok) problems = problems.concat([{ item: 'new_scene_resolution', reason: r.reason }]);
    else {
      const before = resolutionSpecView({ resolution: holder.resolution, width: holder.resolutionWidth, height: holder.resolutionHeight });
      newScene = { before, value: r.value, changed: r.changed, adjusted: r.changed && r.adjusted };
    }
  }
  if (problems.length > 0) return { ok: false, result: refusal(ALL_OR_NOTHING_HEAD, problems) };
  const family = model ? samplingFamilyForModel(model.version as ModelVersion) : undefined;
  const edits: PromptFieldEdit[] = changes.map((c) => ({ field: fieldNameOf(c.item, c.label), before: c.before, after: c.after }));
  return {
    ok: true,
    plan: {
      session,
      target: t,
      changes,
      ...(order ? { order } : {}),
      ...(seed ? { seed } : {}),
      ...(settings ? { settings, family } : {}),
      ...(newScene ? { newScene } : {}),
    },
    edits,
    fingerprint: JSON.stringify([
      current,
      changes.map((c) => [c.item.at, c.before, c.after]),
      order ? order.after.map(spotKey) : null,
      ...(seed ? [[seed.before, seed.after]] : []),
      // 샘플링 칸·새 씬 해상도는 개정 번호의 재료가 아닌 계열 프로필·세션 칸도 닿아 지금 값을 함께 넣는다
      ...(settings ? [settings.map((c) => [c.field, c.before, c.after]), family ?? null] : []),
      ...(newScene ? [[newScene.before, newScene.value]] : []),
    ]),
  };
}

// ── 3. 실행·결과 ──

const changed = (c: PresetChange) => c.before !== c.after;
const orderChanged = (plan: PresetPlan) => !!plan.order?.changed;
const seedChanged = (plan: PresetPlan) => !!plan.seed?.changed;
const liveSettings = (plan: PresetPlan) => (plan.settings ?? []).filter((c) => c.changed);
const newSceneChanged = (plan: PresetPlan) => !!plan.newScene?.changed;
/** 바뀐 항목 수(글 칸 + 순서 바꾸기 1 + 시드 1 + 샘플링 칸마다 + 새 씬 해상도 1) */
const changedCount = (plan: PresetPlan) =>
  plan.changes.filter(changed).length +
  (orderChanged(plan) ? 1 : 0) +
  (seedChanged(plan) ? 1 : 0) +
  liveSettings(plan).length +
  (newSceneChanged(plan) ? 1 : 0);
/** 준 것 가운데 바뀌지 않은 항목 수 */
const unchangedCountOf = (plan: PresetPlan) =>
  plan.changes.filter((c) => !changed(c)).length +
  (plan.order && !plan.order.changed ? 1 : 0) +
  (plan.seed && !plan.seed.changed ? 1 : 0) +
  (plan.settings ?? []).filter((c) => !c.changed).length +
  (plan.newScene && !plan.newScene.changed ? 1 : 0);

function ownerOf(plan: PresetPlan): string {
  const live = plan.changes.filter(changed);
  const order = orderChanged(plan) ? plan.order!.sources : [];
  const sets = liveSettings(plan);
  if (live.some((c) => c.item.source === 'preset') || order.includes('preset') || sets.some((c) => c.source === 'preset')) {
    return plan.target.presetName ?? plan.target.def.title;
  }
  if (live.some((c) => c.item.source === 'shared') || order.includes('shared') || seedChanged(plan) || sets.length > 0) return '공용 설정';
  if (live.length === 0 && newSceneChanged(plan)) return '새 씬 해상도';
  return '추가 프롬프트';
}

function applyPresetPlan(deps: AgentReadDeps, plan: PresetPlan): void {
  const writer = deps.writer;
  if (!writer) return;
  const live = plan.changes.filter(changed);
  const order = orderChanged(plan) ? plan.order : undefined;
  const seed = seedChanged(plan) ? plan.seed : undefined;
  const sets = liveSettings(plan);
  const newScene = newSceneChanged(plan) ? plan.newScene : undefined;
  const targets = live
    .map((c): AgentWorkflowTarget => [c.item.source, c.item.field])
    .concat(order ? order.sources.map((src): AgentWorkflowTarget => [src, BASE_CHARACTER_FIELD]) : [])
    .concat(seed ? [['shared', SEED_FIELD] as AgentWorkflowTarget] : [])
    // 샘플링 필드는 editWorkflowFields 가 미러 필드 전부·계열 프로필까지 함께 보관한다(presetUndo.workflowFieldKeys)
    .concat(sets.map((c): AgentWorkflowTarget => [c.source, c.field]))
    .concat(newScene ? [['session', 'newSceneResolution'] as AgentWorkflowTarget] : [])
    .filter((x, i, all) => all.findIndex((y) => y[0] === x[0] && y[1] === x[1]) === i);
  writer.editWorkflow(
    plan.session,
    { preset: plan.target.preset, shared: plan.target.shared },
    targets,
    writer.undoLabels.presetEdit(ownerOf(plan)),
    () => {
      live.forEach((c) => c.apply());
      if (order) applyCharacterOrder(plan.target, order);
      // 화면 시드 입력(NullIntInput → setWorkflowField)과 같은 저장 모양 — 비움 = undefined
      if (seed) plan.target.shared[SEED_FIELD] = seed.after === null ? undefined : seed.after;
      for (const c of sets) applySetting(plan, c);
      // 화면 「새 씬 해상도」(ResolutionPicker → setNewSceneResolutionRecorded)와 같은 저장 모양 — 사본 객체
      if (newScene) plan.session.newSceneResolution = { ...newScene.value };
    },
  );
}

/** 화면 setWorkflowField(assignWorkflowField)와 같은 대입 — 그림체의 샘플링 필드는 지금 계열 프로필까지, 그 밖은 칸 대입 */
function applySetting(plan: PresetPlan, c: SettingChange): void {
  const holder = c.source === 'preset' ? plan.target.preset : plan.target.shared;
  if (!holder) return;
  if (c.source === 'preset' && plan.family && setPresetSamplingField(holder, plan.family, c.field, c.after)) return;
  holder[c.field] = c.after;
}

function changeView(c: PresetChange, withText: boolean) {
  return {
    edit: c.item.at,
    source: c.item.source,
    field: c.item.field,
    label: c.label,
    ...(c.item.index !== undefined ? { index: c.item.index, part: c.item.part ?? 'prompt' } : {}),
    changed: changed(c),
    ...(withText ? { before: c.before, after: c.after } : {}),
  };
}

function targetView(plan: PresetPlan, revision: string) {
  return {
    workflow: plan.target.type,
    workflowTitle: plan.target.def.title,
    presetName: plan.target.presetPlain ? plan.target.presetName ?? null : null,
    revision,
  };
}

function orderView(plan: PresetPlan) {
  const o = plan.order;
  const s = plan.seed;
  const n = plan.newScene;
  const sets = plan.settings;
  const overFree = (sets ?? []).some((c) => c.changed && c.field === 'steps' && typeof c.after === 'number' && c.after > FREE_STEPS_MAX);
  return {
    ...(o ? { characterOrder: { before: o.before, after: o.after, changed: o.changed } } : {}),
    ...(s ? { seed: { before: s.before, after: s.after, changed: s.changed } } : {}),
    ...(sets
      ? { settings: sets.map((c) => ({ field: c.field, source: c.source, label: c.label, before: c.before ?? null, after: c.after, changed: c.changed })) }
      : {}),
    ...(n ? { newSceneResolution: { before: n.before, after: newSceneAfterView(n), changed: n.changed } } : {}),
    ...(overFree ? { settingsNote: STEPS_ANLAS_NOTE } : {}),
  };
}

function newSceneAfterView(n: NewSceneResolutionChange) {
  const view = resolutionSpecView(n.value);
  return n.adjusted ? { ...view, adjusted: true } : view;
}

function previewPresetEdit(plan: PresetPlan, style: PromptStyleCheckResult): AgentToolResult {
  return sizedPreview({
    ok: true,
    preview: true,
    note: PREVIEW_NOTE,
    project: plan.session.name,
    preset: targetView(plan, presetRevisionOfTarget(plan.session, plan.target)),
    changes: plan.changes.map((c) => changeView(c, true)),
    ...orderView(plan),
    styleCheck: styleReport(style, 'preview'),
  });
}

function reportPresetEdit(
  deps: AgentReadDeps,
  input: PresetEditInput,
  plan: PresetPlan,
  style: PromptStyleCheckResult,
  extra: { savedNow: boolean },
): AgentToolResult {
  // 고친 뒤 값으로 다시 골라 새 번호(preset_detail 의 revision 과 같은 값)
  const again = resolvePresetTarget(plan.session, deps, { workflow: input.workflow, name: input.name });
  const revision = presetRevisionOfTarget(plan.session, again.ok ? again.target : plan.target);
  const base = {
    ok: true,
    project: plan.session.name,
    preset: targetView(plan, revision),
    changedCount: changedCount(plan),
    unchangedCount: unchangedCountOf(plan),
    ...orderView(plan),
    undo:
      changedCount(plan) > 0 && deps.writer
        ? { label: deps.writer.undoLabels.presetEdit(ownerOf(plan)), note: UNDO_HINT }
        : { label: null, note: '바뀐 값이 없어 되돌리기 기록도 없습니다.' },
    styleCheck: styleReport(style),
    ...(extra.savedNow ? { savedNow: true } : {}),
  };
  return sizedResult(
    { ...base, changes: plan.changes.map((c) => changeView(c, true)) },
    () => ({ ...base, changes: plan.changes.map((c) => changeView(c, false)) }),
  );
}

function steps(ctx: ActionContext<AgentReadDeps>, input: PresetEditInput, model?: SettingsModel) {
  const session = requireWriteSession(ctx.deps);
  return {
    session,
    prepare: () => preparePresetEdit(session, ctx.deps, input, model),
    preview: previewPresetEdit,
    apply: (plan: PresetPlan) => applyPresetPlan(ctx.deps, plan),
    report: (plan: PresetPlan, style: PromptStyleCheckResult, extra: { savedNow: boolean }) =>
      reportPresetEdit(ctx.deps, input, plan, style, extra),
    hasChanges: (plan: PresetPlan) => changedCount(plan) > 0,
    // 프로젝트 사전 세팅만(씬은 건드리지 않음) — 칸이 늘 떠 있어 「열려 있음」은 보지 않고 입력 중일 때만 거부
    targets: () => ({ scenes: [], workflow: true }),
    activity: (plan: PresetPlan) => ({
      tool: 'preset_edit' as const,
      label: ctx.deps.writer ? ctx.deps.writer.undoLabels.presetEdit(ownerOf(plan)) : '',
      changedCount: changedCount(plan),
      targets: [ownerOf(plan)],
    }),
  };
}

/** settings 를 줬을 때만 모델을 읽는다(설정 읽기가 비동기 — 준비 전에 한 번). 못 읽으면 화면과 같이 기본 모델(normalizeModelVersion). */
async function modelOf(deps: AgentReadDeps, input: PresetEditInput): Promise<SettingsModel | undefined> {
  if (!input.settings) return undefined;
  let raw: string | undefined;
  try {
    raw = await deps.modelVersion();
  } catch {
    raw = undefined;
  }
  const version = normalizeModelVersion(raw);
  return { version, label: deps.modelLabel(version) ?? version };
}

async function runOrPreview(input: PresetEditInput, ctx: ActionContext<AgentReadDeps>, previewOnly: boolean): Promise<AgentToolResult> {
  requireWriteSession(ctx.deps);
  const model = await modelOf(ctx.deps, input);
  return executeWrite(ctx, steps(ctx, input, model), previewOnly);
}

// ── 4. 행동 정의 ──

export const PRESET_EDIT_DEF: ActionDef<PresetEditInput, AgentToolResult, AgentReadDeps> = {
  name: 'preset_edit',
  title: '사전 세팅 편집',
  description:
    '프로젝트 사전 세팅을 고칩니다(revision 은 preset_detail). edits = 프롬프트 칸 글(source·field 는 그 prompts 에서) — text 는 그 칸의 새 글 전체입니다(덧붙이기 아님 — 읽은 글을 고쳐서 넣으세요). index(0부터)·part(기본 prompt, 네거티브 uc)는 kind 가 characters 인 칸에만. character_order = 기본 캐릭터 전부를 새 화면 순서로(읽기의 order). seed: 공용 시드(null=비움). settings 는 지금 모델 계열의 값만 바꿉니다. 글로벌 프리셋은 못 고치고, 변형 씬의 사전 세팅은 scene_edit 로.',
  kind: 'edit',
  inputSchema: {
    type: 'object',
    properties: {
      workflow: {
        type: 'string',
        minLength: 1,
        maxLength: WORKFLOW_TYPE_MAX_LENGTH,
      },
      name: {
        type: 'string',
        minLength: 1,
        maxLength: PRESET_NAME_MAX_LENGTH,
      },
      revision: { type: 'string', minLength: 1, maxLength: REVISION_MAX_LENGTH },
      edits: {
        type: 'array',
        minItems: 1,
        maxItems: WRITE_EDITS_MAX,
        items: {
          type: 'object',
          properties: {
            source: { type: 'string', enum: [...SOURCES] },
            field: { type: 'string', minLength: 1, maxLength: FIELD_NAME_MAX_LENGTH },
            index: {
              type: 'integer',
              minimum: 0,
              maximum: CHARACTER_INDEX_MAX,
            },
            part: { type: 'string', enum: ['prompt', 'uc'] },
            text: { type: 'string', maxLength: WRITE_TEXT_MAX_LENGTH },
          },
          required: ['source', 'field', 'text'],
          additionalProperties: false,
        },
      },
      character_order: {
        type: 'array',
        minItems: 1,
        maxItems: CHARACTER_ORDER_MAX,
        description: '기본 캐릭터 전부를 새 화면 순서로. index = 그 source 배열 안 번호(order 아님). edits 와 함께 가능.',
        items: {
          type: 'object',
          properties: {
            source: { type: 'string', enum: ['preset', 'shared'] },
            index: { type: 'integer', minimum: 0, maximum: CHARACTER_INDEX_MAX },
          },
          required: ['source', 'index'],
          additionalProperties: false,
        },
      },
      seed: { type: ['integer', 'null'] },
      settings: {
        type: 'object',
        description: '샘플링 칸 → 새 값(이름·값은 preset_detail 의 values 그대로). 범위·고를 값은 실패 사유에.',
        properties: {
          steps: { type: 'integer' },
          promptGuidance: { type: 'number' },
          sampling: { type: 'string' },
          noiseSchedule: { type: 'string' },
          cfgRescale: { type: 'number' },
          legacyPromptConditioning: { type: 'boolean' },
          varietyPlus: { type: 'boolean' },
          deliberateEulerAncestralBug: { type: 'boolean' },
          normalizeStrength: { type: 'boolean' },
        },
        additionalProperties: false,
      },
      new_scene_resolution: { ...RESOLUTION_PROP(), description: '새 씬 기본 해상도(지금 값은 project_overview). 1MP 이하만.' },
    },
    required: ['revision'],
    additionalProperties: false,
  },
  parse: parsePresetEdit,
  humanConfirm: false,
  recovery: 'undo',
  available: writerAvailable,
  describe: (input) =>
    [
      ...(input.edits.length > 0 ? [`사전 세팅 프롬프트 ${input.edits.length}칸 편집`] : []),
      ...(input.characterOrder ? ['기본 캐릭터 순서 바꾸기'] : []),
      ...(input.seed !== undefined ? [input.seed === null ? '시드 비우기' : `시드 ${input.seed} 로`] : []),
      ...(input.settings ? [`샘플링 ${Object.keys(input.settings).length}칸`] : []),
      ...(input.newSceneResolution ? ['새 씬 해상도'] : []),
    ].join(' + '),
  run: (input, ctx) => runOrPreview(input, ctx, false),
  preview: (input, ctx) => runOrPreview(input, ctx, true),
};
