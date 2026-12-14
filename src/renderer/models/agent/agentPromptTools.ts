// AI 에이전트 A2 파트 2 — 새 읽기 도구 셋(preset_read·piece_list·옛 prompt_preview)의 처리기. 앱 상태는 deps 로만 받는다.
// 2026-12-04 통폐합 1군 — 프롬프트 미리보기는 scene_read 의 names 하나 + preview: true 로 부른다(처리기 promptPreview 는 그대로).
//
// 읽기 전용 보장(agentReadTools.ts 와 같은 규칙): deps 의 조회 함수만 부르고, 세션·씬·프리셋·조각 객체에서는 읽기만 한다.
// 프롬프트 미리보기는 씬 편집 창 미리보기(SceneEditor runPreview)와 같은 함수(createPrompts·createCharacterPrompts)를 쓰되,
// 조합을 전부 만들지 않도록 「한 조합만 든 씬 보기」(singleCombinationScene — 쓰기를 막은 Proxy)를 조합마다 넘긴다.
// 테스트: agentPromptTools.test.ts, 소스 검사는 agentGuard.test.ts.

import { ActionInputError, optInt, optString, readArgs } from './agentActions';
import { AgentToolResult, toolError } from './agentEndpoint';
import { NO_PROJECT, okResult, pageTooLarge, plainOfWorkflowObject, sanitizeForAgent } from './agentReadShared';
import { pieceGroupRevision, pieceLibraryRevision, presetListRevision, presetRevision } from './agentRevision';
import { characterPresetSnapshotOf, characterPresetsDetail } from './agentCharacterPresetWrite';
import {
  AGENT_RESULT_MAX_BYTES,
  CHARACTER_NAMES_MAX,
  PRESET_INCLUDE_KEYS,
  PresetIncludeKey,
  PIECE_GROUP_MAX_LENGTH,
  PIECE_LIST_DEFAULT_LIMIT,
  PIECE_LIST_MAX_LIMIT,
  PIECE_QUERY_MAX_LENGTH,
  PRESET_NAME_MAX_LENGTH,
  WORKFLOW_TYPE_MAX_LENGTH,
  PIECE_WHEN_TO_CREATE,
} from './agentToolDefs';
import type {
  AgentCombinationSegmentView,
  AgentPieceLibraryView,
  AgentReadDeps,
  AgentSceneView,
  AgentSessionView,
  AgentWorkflowDefView,
} from './agentReadTools';

function requireSession(deps: AgentReadDeps): AgentSessionView {
  const s = deps.getSession();
  if (!s) throw new ActionInputError(NO_PROJECT);
  return s;
}

function nonEmptyString(obj: Record<string, unknown>, key: string, maxLength: number): string | undefined {
  const v = optString(obj, key, maxLength);
  if (v !== undefined && v.length === 0) throw new ActionInputError(`${key}는 비어 있으면 안 됩니다(생략하거나 1자 이상).`);
  return v;
}

function mapEntries<V>(map: ReadonlyMap<string, V> | undefined): [string, V][] {
  return map ? Array.from(map.entries()) : [];
}

// ── 1. 사전 세팅 상세 ──

interface PresetDetailInput {
  workflow: string | undefined;
  name: string | undefined;
  /** true = 사전 세팅 대신 이 프로젝트의 캐릭터 프리셋 목록(agentCharacterPresetWrite.characterPresetsDetail) */
  characterPresets?: boolean;
  /** 사전 세팅 하나에서 읽을 칸 묶음(생략 = 전부) */
  include?: PresetIncludeKey[];
  /** 캐릭터 프리셋 — 그 이름들만 */
  characterNames?: string[];
  /** 캐릭터 프리셋 — 내용 없이 이름·적용 여부만 */
  namesOnly?: boolean;
}

export function parsePresetDetail(args: unknown): PresetDetailInput {
  const obj = readArgs(args, ['workflow', 'name', 'characterPresets', 'include', 'character_names', 'names_only']);
  const cp = obj.characterPresets;
  if (cp !== undefined && typeof cp !== 'boolean') throw new ActionInputError('characterPresets는 true 또는 false여야 합니다.');
  const workflow = nonEmptyString(obj, 'workflow', WORKFLOW_TYPE_MAX_LENGTH);
  const name = nonEmptyString(obj, 'name', PRESET_NAME_MAX_LENGTH);
  if (cp === true && (workflow !== undefined || name !== undefined)) {
    throw new ActionInputError('characterPresets: true는 workflow·name과 함께 쓰지 않습니다(캐릭터 프리셋 목록만 읽음).');
  }
  const namesOnly = obj.names_only;
  if (namesOnly !== undefined && typeof namesOnly !== 'boolean') throw new ActionInputError('names_only는 true 또는 false여야 합니다.');
  let characterNames: string[] | undefined;
  if (obj.character_names !== undefined) {
    const list = obj.character_names;
    if (
      !Array.isArray(list) ||
      list.length < 1 ||
      list.length > CHARACTER_NAMES_MAX ||
      list.some((n) => typeof n !== 'string' || !n || n.length > PRESET_NAME_MAX_LENGTH)
    ) {
      throw new ActionInputError(`character_names는 캐릭터 프리셋 이름 1~${CHARACTER_NAMES_MAX}개의 배열이어야 합니다.`);
    }
    characterNames = (list as string[]).filter((n, i, all) => all.indexOf(n) === i);
  }
  if (cp !== true && (characterNames !== undefined || namesOnly !== undefined)) {
    throw new ActionInputError('character_names·names_only는 characterPresets: true와 함께만 씁니다.');
  }
  if (characterNames !== undefined && namesOnly === true) {
    throw new ActionInputError('character_names와 names_only는 함께 쓸 수 없습니다.');
  }
  let include: PresetIncludeKey[] | undefined;
  if (obj.include !== undefined) {
    const known = PRESET_INCLUDE_KEYS as readonly string[];
    const raw = obj.include;
    if (cp === true) throw new ActionInputError('include는 사전 세팅 하나를 읽을 때만 씁니다(캐릭터 프리셋은 character_names·names_only).');
    if (!Array.isArray(raw) || raw.length === 0 || raw.some((v) => typeof v !== 'string' || !known.includes(v))) {
      throw new ActionInputError(`include는 ${known.join('·')} 중 하나 이상의 배열이어야 합니다(생략 = 전부).`);
    }
    include = known.filter((k) => raw.includes(k)) as PresetIncludeKey[];
  }
  return {
    workflow,
    name,
    ...(cp === true ? { characterPresets: true } : {}),
    ...(include ? { include } : {}),
    ...(characterNames ? { characterNames } : {}),
    ...(namesOnly === true ? { namesOnly: true } : {}),
  };
}

type FieldSource = 'preset' | 'shared' | 'session';

interface EditorField {
  kind: 'inline' | 'extraPrompt';
  field: string;
  fieldType?: string;
  label: string;
}

/** 편집 칸 트리(WFIElement)를 화면 순서대로 훑어 입력 칸(inline)과 추가 프롬프트 칸을 모은다. */
function editorFields(el: unknown, depth = 0): EditorField[] {
  if (!el || typeof el !== 'object' || depth > 20) return [];
  const e = el as any;
  switch (e.type) {
    case 'inline':
      return typeof e.field === 'string'
        ? [{ kind: 'inline', field: e.field, fieldType: e.fieldType, label: String(e.label ?? e.field) }]
        : [];
    case 'extraPrompt':
      return [{ kind: 'extraPrompt', field: 'extraPrompt', label: String(e.label ?? 'extraPrompt') }];
    case 'stack':
    case 'group':
      return (Array.isArray(e.inputs) ? e.inputs : []).reduce(
        (acc: EditorField[], child: unknown) => acc.concat(editorFields(child, depth + 1)),
        [] as EditorField[],
      );
    case 'ifIn':
    case 'sceneOnly':
      return editorFields(e.element, depth + 1);
    default:
      return [];
  }
}

/** 프롬프트 칸 판정 = 워크플로 정의의 변수 종류('prompt' = addPromptVar, 'characterPrompts' = 캐릭터 프롬프트 목록). */
const PROMPT_VAR_TYPES = new Set(['prompt', 'characterPrompts']);

export type PromptVarKind = 'text' | 'characters';

/**
 * 프롬프트 칸 판정의 단일 출처(preset_read·preset_edit·scene_prompt_edit 의 변형 씬 사전 세팅 칸이 함께 쓴다).
 * 그 작업 종류 정의에서 field 가 프롬프트 변수면 'text'(글 한 칸) 또는 'characters'(캐릭터 프롬프트 목록), 아니면 undefined.
 */
export function promptVarKind(
  def: AgentWorkflowDefView,
  source: 'preset' | 'shared',
  field: string,
): PromptVarKind | undefined {
  const v = (source === 'preset' ? def.presetVars : def.sharedVars).find((x) => x.name === field);
  if (!v || !PROMPT_VAR_TYPES.has(v.type)) return undefined;
  return v.type === 'characterPrompts' ? 'characters' : 'text';
}

/** 시드 칸 이름(작업 종류 정의의 nullInt 변수 — 화면 PreSetEdtior 의 NullIntInput 「시드」 줄) */
export const SEED_FIELD = 'seed';

/**
 * 그 작업 종류에 source 쪽 시드 칸이 있는가 — 정의에 nullInt 변수 seed 가 있고, 편집 칸 트리에 그 source 의 시드 입력 줄이 있을 때
 * (화면이 시드 입력을 보여 주는 종류와 같은 판정). scene_write 의 변형 씬 preset.seed('preset')·preset_edit 의 seed('shared')가 함께 쓴다.
 */
export function hasSeedField(def: AgentWorkflowDefView, source: 'preset' | 'shared'): boolean {
  const v = (source === 'preset' ? def.presetVars : def.sharedVars).find((x) => x.name === SEED_FIELD);
  if (!v || v.type !== 'nullInt') return false;
  return editorFields(def.editor)
    .concat(editorFields(def.innerEditor))
    .some((f) => f.kind === 'inline' && f.field === SEED_FIELD && f.fieldType === source);
}

/** 사전 세팅 편집기의 「샘플링/모델 설정」 칸 하나(preset_edit 의 settings — 화면 WFRInline 이 그리는 입력과 같은 재료) */
export interface SettingField {
  field: string;
  source: 'preset' | 'shared';
  label: string;
  /** 변수 종류('int'·'sampling'·'noiseSchedule'·'bool') */
  varType: string;
  min?: number;
  max?: number;
  step?: number;
}

/** 샘플링 칸으로 받는 변수 종류(프롬프트·캐릭터·바이브·레퍼런스·시드·이미지 칸은 다른 길) */
const SETTING_VAR_TYPES = new Set(['int', 'sampling', 'noiseSchedule', 'bool']);
const SETTING_GROUP_ID = 'sampling-group';

/**
 * 그 작업 종류의 편집 칸 트리에 「샘플링/모델 설정」 묶음(group)이 있으면 그 안의 입력 칸을 화면 순서로(정의에 같은 source 의 변수가 있고
 * 종류가 SETTING_VAR_TYPES 인 것만). 묶음이 없는 종류(변형 씬 — 메인 사전 세팅을 따름)는 빈 목록. preset_edit 의 settings 가 이것만 받는다.
 */
export function settingFieldsOf(def: AgentWorkflowDefView): SettingField[] {
  const groups = (el: unknown, depth = 0): unknown[] => {
    if (!el || typeof el !== 'object' || depth > 20) return [];
    const e = el as any;
    // 묶음의 안정 키(하단 아이콘 행 PRESET_ICON_ROW_KEYS 의 'sampling-group' — 배포 후 불변 계약)
    if (e.type === 'group' && e.id === SETTING_GROUP_ID) return [e];
    if (e.type === 'stack' || e.type === 'group') {
      return (Array.isArray(e.inputs) ? e.inputs : []).reduce((acc: unknown[], c: unknown) => acc.concat(groups(c, depth + 1)), [] as unknown[]);
    }
    if (e.type === 'ifIn' || e.type === 'sceneOnly') return groups(e.element, depth + 1);
    return [];
  };
  const inputs = groups(def.editor)
    .concat(groups(def.innerEditor))
    .reduce((acc: EditorField[], g) => acc.concat(editorFields(g)), [] as EditorField[]);
  let out: SettingField[] = [];
  for (const f of inputs) {
    if (f.kind !== 'inline' || (f.fieldType !== 'preset' && f.fieldType !== 'shared')) continue;
    const source = f.fieldType;
    const v = (source === 'preset' ? def.presetVars : def.sharedVars).find((x) => x.name === f.field) as
      | { name: string; type: string; min?: number; max?: number; step?: number }
      | undefined;
    if (!v || !SETTING_VAR_TYPES.has(v.type) || out.some((x) => x.field === f.field)) continue;
    out = out.concat([
      {
        field: f.field,
        source,
        label: f.label,
        varType: v.type,
        ...(typeof v.min === 'number' ? { min: v.min } : {}),
        ...(typeof v.max === 'number' ? { max: v.max } : {}),
        ...(typeof v.step === 'number' ? { step: v.step } : {}),
      },
    ]);
  }
  return out;
}

/** 기본 캐릭터 목록의 칸 이름(화면의 기본 캐릭터 = preset·shared 의 이 칸을 합친 것 — sceneCharacterPrompts.getOrderedBaseCharacterPrompts) */
export const BASE_CHARACTER_FIELD = 'characterPrompts';

/** 기본 캐릭터 하나의 자리(그 source 배열 안 번호) */
export interface BaseCharacterSpot {
  source: 'preset' | 'shared';
  index: number;
}

/**
 * 기본 캐릭터의 화면 순서(0부터) — sceneCharacterPrompts.getOrderedBaseCharacterPrompts 와 같은 규칙: preset·shared 의 characterPrompts 를
 * preset 먼저 이어 붙인 뒤 order 오름차순(유한하지 않으면 뒤), 같으면 이어 붙인 차례. 그 작업 종류에서 캐릭터 목록 변수가 아닌 source 는 뺀다
 * (preset_read·preset_edit 가 보이는 칸과 같게). 그 모듈은 앱 형식을 불러와 이 폴더에서 쓰지 못해 같은 규칙을 여기 두고, 테스트가 둘을 견준다.
 */
export function baseCharacterOrderOf(def: AgentWorkflowDefView, preset: any, shared: any): BaseCharacterSpot[] {
  const listOf = (source: 'preset' | 'shared', holder: any): { spot: BaseCharacterSpot; order: number }[] => {
    if (!holder || promptVarKind(def, source, BASE_CHARACTER_FIELD) !== 'characters') return [];
    const list: any[] = Array.isArray(holder[BASE_CHARACTER_FIELD]) ? holder[BASE_CHARACTER_FIELD] : [];
    return list.map((c, index) => ({ spot: { source, index }, order: Number.isFinite(c?.order) ? (c.order as number) : Infinity }));
  };
  const all = listOf('preset', preset).concat(listOf('shared', shared));
  return all
    .map((x, at) => ({ ...x, at }))
    .sort((a, b) => a.order - b.order || a.at - b.at)
    .map((x) => x.spot);
}

/**
 * 화면 캐릭터 프롬프트 편집기가 여는 기본 캐릭터 칸의 source — 편집 칸 트리에서 characterPrompts 입력 줄의 fieldType(그 source 에 캐릭터 목록
 * 변수가 있을 때만). 화면은 이 source 의 항목만 추가·삭제·켬끔·글 고침을 열고, 'preset' 이면 공용 설정 쪽 항목(적용된 캐릭터 프리셋)은
 * 잠근다(순서·위치만). 줄이 없으면 undefined. preset_edit 의 characters 가 쓴다.
 */
export function baseCharacterEditSource(def: AgentWorkflowDefView): 'preset' | 'shared' | undefined {
  const hit = editorFields(def.editor)
    .concat(editorFields(def.innerEditor))
    .find(
      (f) =>
        f.kind === 'inline' &&
        f.field === BASE_CHARACTER_FIELD &&
        (f.fieldType === 'preset' || f.fieldType === 'shared') &&
        promptVarKind(def, f.fieldType, BASE_CHARACTER_FIELD) === 'characters',
    );
  return hit ? (hit.fieldType as 'preset' | 'shared') : undefined;
}

/** 캐릭터 위치 좌표 하나 — 수가 아니면 화면과 같이 가운데(0.5) */
const unitOr = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0.5);

/** preset_read 의 prompts 목록(화면 순서) — preset_edit 가 고칠 수 있는 칸도 이것과 같다. */
export function promptFieldsOf(
  def: AgentWorkflowDefView,
  preset: any,
  shared: any,
  extraPrompt: string | undefined,
) {
  const fields = editorFields(def.editor).concat(editorFields(def.innerEditor));
  const labelOf = (field: string, source: FieldSource) =>
    fields.find((f) => f.kind === 'inline' && f.field === field && f.fieldType === source)?.label ??
    fields.find((f) => f.kind === 'inline' && f.field === field)?.label ??
    field;
  const varsOf = (source: 'preset' | 'shared') => (source === 'preset' ? def.presetVars : def.sharedVars);
  const holderOf = (source: 'preset' | 'shared') => (source === 'preset' ? preset : shared);
  // 기본 캐릭터의 화면 순서(두 source 를 합친 차례) — characterPrompts 칸의 캐릭터마다 order 로 싣는다(index 는 그 source 배열 안 번호 그대로)
  const baseOrder = baseCharacterOrderOf(def, preset, shared);
  const orderAt = (source: 'preset' | 'shared', index: number) =>
    baseOrder.findIndex((x) => x.source === source && x.index === index);

  const entryOf = (field: string, source: 'preset' | 'shared', varKind: PromptVarKind) => {
    const holder = holderOf(source);
    const label = labelOf(field, source);
    if (varKind === 'characters') {
      const list: any[] = Array.isArray(holder?.[field]) ? holder[field] : [];
      return {
        field,
        label,
        source,
        kind: 'characters',
        // id·position(2026-12-12) = preset_edit 의 characters 가 항목을 짝짓고 위치를 그대로 돌려받는 재료(없는 위치는 화면과 같이 가운데)
        characters: list.map((c, index) => ({
          index,
          ...(field === BASE_CHARACTER_FIELD ? { order: orderAt(source, index) } : {}),
          ...(typeof c?.id === 'string' && c.id ? { id: c.id } : {}),
          prompt: typeof c?.prompt === 'string' ? c.prompt : '',
          uc: typeof c?.uc === 'string' ? c.uc : '',
          enabled: c?.enabled !== false,
          position: { x: unitOr(c?.position?.x), y: unitOr(c?.position?.y) },
          ...(typeof c?.fromPreset === 'string' && c.fromPreset ? { fromPreset: c.fromPreset } : {}),
        })),
      };
    }
    const v = holder?.[field];
    return { field, label, source, kind: 'text', value: typeof v === 'string' ? v : '' };
  };

  const seen = new Set<string>();
  let out: Record<string, unknown>[] = [];
  const take = (source: 'preset' | 'shared', field: string) => {
    const key = `${source}:${field}`;
    if (seen.has(key) || !holderOf(source)) return;
    const kind = promptVarKind(def, source, field);
    if (!kind) return;
    seen.add(key);
    out = out.concat([entryOf(field, source, kind)]);
  };
  // 화면 순서
  for (const f of fields) {
    if (f.kind === 'extraPrompt') {
      if (!seen.has('session:extraPrompt')) {
        seen.add('session:extraPrompt');
        out = out.concat([
          { field: 'extraPrompt', label: f.label, source: 'session', kind: 'text', value: extraPrompt ?? '' },
        ]);
      }
    } else if (f.fieldType === 'preset' || f.fieldType === 'shared') {
      take(f.fieldType, f.field);
    }
  }
  // 화면에 칸이 없는 프롬프트 변수(예: 캐릭터 프리셋이 들어가는 공용 캐릭터 목록)는 정의 순서로 뒤에
  for (const source of ['preset', 'shared'] as const) {
    for (const v of varsOf(source)) take(source, v.name);
  }
  return { prompts: out, taken: seen };
}

function restValues(plain: unknown, source: 'preset' | 'shared', taken: ReadonlySet<string>) {
  if (!plain || typeof plain !== 'object') return null;
  const rest: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(plain as Record<string, unknown>)) {
    if (!taken.has(`${source}:${k}`)) rest[k] = v;
  }
  return sanitizeForAgent(rest, source);
}

/** 프로젝트에 있는 작업 종류(프리셋·공용 값이 있는 것 + 지금 고른 것) — prompt_search(A4 파트 6)도 같은 목록을 훑는다. */
export function workflowsOf(session: AgentSessionView, deps: AgentReadDeps) {
  const types = Array.from(
    new Set(
      mapEntries(session.presets)
        .map(([k]) => k)
        .concat(mapEntries(session.presetShareds).map(([k]) => k))
        .concat(session.selectedWorkflow ? [session.selectedWorkflow.workflowType] : []),
    ),
  );
  return types.map((type) => {
    const def = deps.workflowDef(type);
    return {
      type,
      title: def?.title ?? type,
      variant: !!def?.i2i,
      presetNames: presetNamesOf(session, type),
    };
  });
}

function presetNamesOf(session: AgentSessionView, type: string): string[] {
  const list = session.presets?.get(type) ?? [];
  return list.map((p) => p?.name).filter((n): n is string => typeof n === 'string');
}

/** preset_read·preset_edit 가 함께 쓰는 대상 사전 세팅(같은 규칙으로 고르고 같은 재료로 개정 번호를 만든다). */
export interface PresetTarget {
  type: string;
  def: AgentWorkflowDefView;
  names: string[];
  presetName: string | undefined;
  /** 실제 객체(편집 대상) — 없으면 undefined */
  preset: any;
  shared: any;
  /** 읽을 모양(toJSON) */
  presetPlain: unknown;
  sharedPlain: unknown;
  workflows: ReturnType<typeof workflowsOf>;
}

export type PresetTargetResult = { ok: true; target: PresetTarget } | { ok: false; error: AgentToolResult };

/** workflow·name 생략 = 지금 고른 것(preset_read 의 규칙). 변형 작업 종류는 사전 세팅이 씬마다 있어 거부. */
export function resolvePresetTarget(
  session: AgentSessionView,
  deps: AgentReadDeps,
  input: { workflow: string | undefined; name: string | undefined },
): PresetTargetResult {
  const fail = (text: string): PresetTargetResult => ({ ok: false, error: toolError(text) });
  const sel = session.selectedWorkflow;
  const workflows = workflowsOf(session, deps);
  const typeList = workflows.map((w) => w.type).join(', ') || '없음';
  const type = input.workflow ?? sel?.workflowType;
  if (!type) return fail(`지금 선택한 작업 종류가 없습니다. workflow를 지정하세요(있는 것: ${typeList}).`);
  const def = deps.workflowDef(type);
  if (!def) return fail(`「${type}」은 알 수 없는 작업 종류입니다(있는 것: ${typeList}).`);
  if (def.i2i) {
    return fail(
      `「${def.title}」은 변형 작업 종류라 사전 세팅이 씬마다 따로 있습니다. scene_read(type 'inpaint', names)로 그 씬의 preset을 읽으세요.`,
    );
  }
  const names = presetNamesOf(session, type);
  if (input.name !== undefined && !names.includes(input.name)) {
    return fail(
      `「${def.title}」에 「${input.name}」 프리셋이 없습니다(있는 것: ${names.join(', ') || '없음'}). (Preset not found.)`,
    );
  }
  const presetName = input.name ?? (sel && sel.workflowType === type ? sel.presetName : names[0]);
  const { preset, shared } = deps.commonSetup(session, { workflowType: type, presetName });
  return {
    ok: true,
    target: {
      type,
      def,
      names,
      presetName,
      preset,
      shared,
      presetPlain: preset ? plainOfWorkflowObject(preset) : undefined,
      sharedPlain: shared ? plainOfWorkflowObject(shared) : undefined,
      workflows,
    },
  };
}

/** 사전 세팅 개정 번호(preset_read 의 revision 과 같은 재료). */
export function presetRevisionOfTarget(session: AgentSessionView, t: PresetTarget): string {
  return presetRevision(
    { id: session.id, name: session.name },
    {
      workflowType: t.type,
      presetName: t.presetPlain ? t.presetName : undefined,
      preset: t.presetPlain,
      shared: t.sharedPlain,
      extraPrompt: session.extraPrompt,
    },
  );
}

/**
 * 사전 세팅 목록 번호(A4 파트 1 — agentRevision.presetListRevision): 작업 종류별 프리셋 이름 순서 + 지금 고른 것.
 * 어느 사전 세팅을 읽었는지(workflow·name)와 무관하게 프로젝트 하나에 하나. 구조를 고치는 도구가 같은 함수로 대조한다.
 */
export function presetListRevisionOf(session: AgentSessionView): string {
  const sel = session.selectedWorkflow;
  return presetListRevision(
    { id: session.id, name: session.name },
    {
      lists: mapEntries(session.presets).map(([type]) => [type, presetNamesOf(session, type)] as const),
      selected: sel ? { workflowType: sel.workflowType, presetName: sel.presetName } : undefined,
    },
  );
}

export async function presetDetail(input: PresetDetailInput, deps: AgentReadDeps): Promise<AgentToolResult> {
  const session = requireSession(deps);
  if (input.characterPresets) return characterPresetsDetail(session, { names: input.characterNames, namesOnly: input.namesOnly });
  const sel = session.selectedWorkflow;
  const resolved = resolvePresetTarget(session, deps, input);
  if (!resolved.ok) return resolved.error;
  const t = resolved.target;
  const { type, def, names, presetName, presetPlain, sharedPlain, workflows } = t;
  const { prompts, taken } = promptFieldsOf(def, presetPlain, sharedPlain, session.extraPrompt);
  const wants = (k: PresetIncludeKey) => !input.include || input.include.includes(k);
  const data: Record<string, unknown> = {
    project: session.name,
    workflow: type,
    workflowTitle: def.title,
    presetName: presetPlain ? presetName ?? null : null,
    presetNames: names,
    selected: { workflow: sel?.workflowType ?? null, presetName: sel?.presetName ?? null },
    workflows,
    // include 로 고르지 않은 칸은 싣지 않는다(생략 = 전부). 번호는 늘 전체 상태 기준
    ...(wants('prompts') ? { prompts } : {}),
    ...(wants('values')
      ? {
          values: {
            preset: restValues(presetPlain, 'preset', taken),
            shared: restValues(sharedPlain, 'shared', taken),
          },
        }
      : {}),
    revision: presetRevisionOfTarget(session, t),
    listRevision: presetListRevisionOf(session),
  };
  // 이 답의 프롬프트 칸·값이 참조하는 조각의 실제 글(참조가 없으면 칸 없음, 실으면 상한을 넘을 때는 표시만)
  const referenced = wants('pieces')
    ? referencedPiecesOf(
        // 답에 실은 칸이 아니라 원본 글에서 찾는다(pieces 만 골라도 조각 글이 나오게)
        stringsIn([prompts, restValues(presetPlain, 'preset', taken), restValues(sharedPlain, 'shared', taken)]),
        session.library,
        globalPiecesOrEmpty(deps),
      )
    : undefined;
  const withPieces = referenced ? okResult({ ...data, referencedPieces: referenced }) : undefined;
  const { result, bytes } =
    withPieces && withPieces.bytes <= AGENT_RESULT_MAX_BYTES * 4
      ? withPieces
      : okResult(referenced ? { ...data, referencedPieces: REFERENCED_PIECES_OMITTED } : data);
  if (bytes > AGENT_RESULT_MAX_BYTES * 4) {
    return toolError(`이 사전 세팅의 값이 약 ${Math.ceil(bytes / 1000)}KB로 너무 커서 보내지 않았습니다. (Preset detail too large.)`);
  }
  return result;
}

// ── 1-2. 개요의 목록(project_overview 의 presets·characterPresets·pieceGroups) ──

/** 개요의 이름 목록 하나의 상한 — 넘으면 앞에서부터 이만큼과 more(남은 수) */
export const OVERVIEW_NAMES_MAX = 30;

function capped<T>(list: readonly T[]): { list: T[]; more: number } {
  return { list: list.slice(0, OVERVIEW_NAMES_MAX), more: Math.max(0, list.length - OVERVIEW_NAMES_MAX) };
}

/**
 * project_overview 에 싣는 목록 셋 — 이름과 「어느 도구로 읽는가」만(내용은 각 읽기 도구). 메모리에 있는 값만 읽는다
 * (전역 조각은 deps.globalPieceLibrary — 로드·저장 없음). 사전 세팅 이름 = presetNamesOf, 캐릭터 프리셋의 화면 순서·적용 중 판정 =
 * characterPresetSnapshotOf(preset_read 의 characterPresets: true 와 같은 함수).
 */
export function overviewCatalogFields(session: AgentSessionView, deps: AgentReadDeps) {
  const sel = session.selectedWorkflow;
  const presetNames = sel ? capped(presetNamesOf(session, sel.workflowType)) : { list: [], more: 0 };
  const snap = characterPresetSnapshotOf(session);
  const cpNames = snap.presets.map((p) => p.name);
  const cp = capped(cpNames);
  const groupsOf = (map: ReadonlyMap<string, AgentPieceLibraryView> | undefined) => {
    const g = capped(mapEntries(map).map(([name, lib]) => ({ name, pieces: lib?.pieces?.length ?? 0 })));
    return { groups: g.list, ...(g.more > 0 ? { more: g.more } : {}) };
  };
  // 전역 조각을 못 읽으면 그 칸만 null(개요 전체를 실패시키지 않음 — sceneBookmark 와 같은 방식)
  let globalGroups: ReturnType<typeof groupsOf> | null;
  try {
    globalGroups = groupsOf(deps.globalPieceLibrary());
  } catch {
    globalGroups = null;
  }
  return {
    presets: {
      workflow: sel?.workflowType ?? null,
      ...(sel ? { workflowTitle: deps.workflowDef(sel.workflowType)?.title ?? sel.workflowType } : {}),
      selected: sel?.presetName ?? null,
      names: presetNames.list,
      ...(presetNames.more > 0 ? { more: presetNames.more } : {}),
      readWith: 'preset_read',
    },
    characterPresets: {
      names: cp.list,
      ...(cp.more > 0 ? { more: cp.more } : {}),
      // 적용 중(preset_read 의 characterPresets: true 의 applied 와 같은 판정 — 목록에 있는 이름만)
      applied: cpNames.filter((n) => snap.applied.includes(n)),
      readWith: 'preset_read(characterPresets: true)',
    },
    pieceGroups: {
      reference: '<그룹.조각>',
      project: groupsOf(session.library),
      global: globalGroups,
      // PromptService.tryExpandPiece — 프로젝트 그룹의 조각을 먼저 찾고 없으면 전역
      priority: '같은 <그룹.조각> 이 양쪽에 있으면 프로젝트 것이 쓰입니다.',
      whenToCreate: PIECE_WHEN_TO_CREATE,
      readWith: 'piece_list',
    },
  };
}

// ── 1-3. 답에 실린 글이 참조하는 조각의 실제 글(scene_read 상세·preset_read 의 referencedPieces) ──

/** 한 답에 싣는 참조 조각 수의 상한(넘으면 more) */
export const REFERENCED_PIECES_MAX = 30;
/** 조각 하나의 글 길이 상한(넘으면 잘라 truncated·length) */
export const REFERENCED_PIECE_TEXT_MAX = 600;

/** 조각 참조 꼴 — PromptService.findMissingPieces 와 같은 정규식, 점으로 나눠 정확히 두 부분인 것만(tryExpandPiece 와 같음) */
const PIECE_REF_PATTERN = /<([^<>]+\.[^<>]+)>/g;

/** 글에서 조각 참조(`<그룹.조각>`)를 나온 순서로, 겹치지 않게 */
export function pieceRefsIn(text: string): { group: string; name: string; reference: string }[] {
  const seen = new Set<string>();
  let out: { group: string; name: string; reference: string }[] = [];
  for (const m of Array.from(text.matchAll(PIECE_REF_PATTERN))) {
    const parts = m[1].split('.');
    if (parts.length !== 2) continue;
    const reference = `<${parts[0]}.${parts[1]}>`;
    if (seen.has(reference)) continue;
    seen.add(reference);
    out = out.concat([{ group: parts[0], name: parts[1], reference }]);
  }
  return out;
}

/** 참조가 가리키는 조각(PromptService.tryExpandPiece 와 같은 순서 — 프로젝트 그룹의 앞 조각, 없으면 전역 그룹의 앞 조각) */
function resolvePieceRef(
  group: string,
  name: string,
  local: ReadonlyMap<string, AgentPieceLibraryView> | undefined,
  global: ReadonlyMap<string, AgentPieceLibraryView>,
): { scope: 'project' | 'global'; prompt: string; multi: boolean } | undefined {
  const own = local?.get(group)?.pieces.find((x) => x.name === name);
  if (own) return { scope: 'project', prompt: own.prompt ?? '', multi: !!own.multi };
  const shared = global.get(group)?.pieces.find((x) => x.name === name);
  if (shared) return { scope: 'global', prompt: shared.prompt ?? '', multi: !!shared.multi };
  return undefined;
}

/** 값 안의 글을 모두(배열·객체를 따라 — 답에 실은 값만 넘긴다) */
export function stringsIn(value: unknown, depth = 0): string[] {
  if (typeof value === 'string') return [value];
  if (!value || typeof value !== 'object' || depth > 10) return [];
  const children = Array.isArray(value) ? value : Object.values(value as Record<string, unknown>);
  return children.reduce((acc: string[], v) => acc.concat(stringsIn(v, depth + 1)), [] as string[]);
}

export const REFERENCED_PIECES_NOTE = `items = 이 답의 글이 참조하는 조각의 실제 글(같은 참조는 한 번, scope = 쓰이는 쪽). depth 2 = 조각 안에서 참조한 조각이고, 그보다 깊은 참조는 펼치지 않고 notExpanded에 이름만 둡니다. ${REFERENCED_PIECE_TEXT_MAX}자를 넘는 글은 잘라 truncated·length를 붙였습니다. multi 조각은 줄 하나를 무작위로 씁니다.`;

/**
 * 글들이 참조하는 조각의 실제 글 — 글에 바로 쓰인 참조(depth 1)와 그 조각 안의 참조(depth 2)까지만 펼친다. 없는 조각은 missing 에
 * (knownMissing 에 든 참조 = 답의 다른 칸 missingPieces 가 이미 알린 것은 빼고). 참조가 하나도 없으면 undefined(칸을 싣지 않음).
 */
export function referencedPiecesOf(
  texts: readonly string[],
  local: ReadonlyMap<string, AgentPieceLibraryView> | undefined,
  global: ReadonlyMap<string, AgentPieceLibraryView>,
  knownMissing: ReadonlySet<string> = new Set(),
) {
  type Found = { reference: string; depth: 1 | 2; scope: 'project' | 'global'; prompt: string; multi: boolean; via?: string };
  const seen = new Set<string>();
  let found: Found[] = [];
  let missing: string[] = [];
  const visit = (refs: ReturnType<typeof pieceRefsIn>, depth: 1 | 2, via?: string) => {
    for (const r of refs) {
      if (seen.has(r.reference)) continue;
      seen.add(r.reference);
      const piece = resolvePieceRef(r.group, r.name, local, global);
      if (!piece) {
        if (!knownMissing.has(r.reference)) missing = missing.concat([r.reference]);
        continue;
      }
      found = found.concat([{ reference: r.reference, depth, ...piece, ...(via ? { via } : {}) }]);
    }
  };
  visit(pieceRefsIn(texts.join('\n')), 1);
  // 한 단계만 더(조각 안의 참조) — 그 안의 참조는 notExpanded 에 이름만
  for (const f of found.filter((x) => x.depth === 1)) visit(pieceRefsIn(f.prompt), 2, f.reference);
  if (found.length === 0 && missing.length === 0) return undefined;
  const shown = found.slice(0, REFERENCED_PIECES_MAX);
  const items = shown.map((f) => {
    const deeper = f.depth === 2 ? pieceRefsIn(f.prompt).map((r) => r.reference).filter((ref) => !seen.has(ref)) : [];
    const cut = f.prompt.length > REFERENCED_PIECE_TEXT_MAX;
    return {
      reference: f.reference,
      scope: f.scope,
      depth: f.depth,
      ...(f.via ? { via: f.via } : {}),
      prompt: cut ? f.prompt.slice(0, REFERENCED_PIECE_TEXT_MAX) : f.prompt,
      ...(cut ? { truncated: true, length: f.prompt.length } : {}),
      ...(f.multi ? { multi: true } : {}),
      ...(deeper.length > 0 ? { notExpanded: deeper } : {}),
    };
  });
  return {
    items,
    ...(found.length > shown.length ? { more: found.length - shown.length } : {}),
    ...(missing.length > 0 ? { missing } : {}),
    note: REFERENCED_PIECES_NOTE,
  };
}

/** 전역 조각(메모리 값) — 못 읽으면 빈 표(참조 조각 칸 때문에 씬 상세·사전 세팅 읽기 전체가 실패하지 않게) */
export function globalPiecesOrEmpty(deps: AgentReadDeps): ReadonlyMap<string, AgentPieceLibraryView> {
  try {
    return deps.globalPieceLibrary() ?? new Map();
  } catch {
    return new Map();
  }
}

/** referencedPieces 를 실으면 상한을 넘을 때 대신 싣는 표시(조용히 빼지 않음) */
export const REFERENCED_PIECES_OMITTED = {
  omitted: 'size',
  note: '결과 크기 상한 때문에 참조 조각의 글은 싣지 않았습니다 — piece_list로 읽으세요.',
};

// ── 2. 프롬프트 조각 목록 ──

type PieceScope = 'project' | 'global' | 'all';

export interface PieceListInput {
  scope: PieceScope;
  group: string | undefined;
  query: string | undefined;
  offset: number;
  limit: number;
  /** 글 없이 이름만(2026-12-14 골라 읽기) */
  namesOnly?: boolean;
}

export function parsePieceList(args: unknown): PieceListInput {
  const obj = readArgs(args, ['scope', 'group', 'query', 'offset', 'limit', 'names_only']);
  const namesOnly = obj.names_only;
  if (namesOnly !== undefined && typeof namesOnly !== 'boolean') throw new ActionInputError('names_only는 true 또는 false여야 합니다.');
  const scope = obj.scope === undefined ? 'all' : obj.scope;
  if (scope !== 'project' && scope !== 'global' && scope !== 'all') {
    throw new ActionInputError("scope는 'project'·'global'·'all' 중 하나여야 합니다.");
  }
  return {
    scope,
    group: nonEmptyString(obj, 'group', PIECE_GROUP_MAX_LENGTH),
    query: optString(obj, 'query', PIECE_QUERY_MAX_LENGTH)?.trim().toLowerCase() || undefined,
    offset: optInt(obj, 'offset', 0, 0, Number.MAX_SAFE_INTEGER),
    limit: optInt(obj, 'limit', PIECE_LIST_DEFAULT_LIMIT, 1, PIECE_LIST_MAX_LIMIT),
    ...(namesOnly === true ? { namesOnly: true } : {}),
  };
}

export interface PieceItem {
  scope: 'project' | 'global';
  group: string;
  name: string;
  reference: string;
  prompt: string;
  multi: boolean;
  shadowed: boolean;
  alsoInGlobal?: boolean;
}

function hasPiece(lib: AgentPieceLibraryView | undefined, name: string): boolean {
  return !!lib && lib.pieces.some((p) => p.name === name);
}

/**
 * 프롬프트에서 쓰이는 순서(PromptService.tryExpandPiece — 프로젝트 그룹에서 먼저 찾고 없으면 전역, 같은 그룹 안에서는 앞의 것).
 * prompt_search(A4 파트 6)도 같은 목록·같은 가려짐 판정으로 조각을 훑는다.
 */
export function pieceItems(
  scope: 'project' | 'global',
  libs: [string, AgentPieceLibraryView][],
  local: ReadonlyMap<string, AgentPieceLibraryView> | undefined,
  global: ReadonlyMap<string, AgentPieceLibraryView>,
): PieceItem[] {
  return libs.reduce((acc, [group, lib]) => {
    const pieces = lib?.pieces ?? [];
    return acc.concat(
      pieces.map((p, i) => {
        const firstInGroup = pieces.findIndex((x) => x.name === p.name) === i;
        const hiddenByProject = scope === 'global' && hasPiece(local?.get(group), p.name);
        return {
          scope,
          group,
          name: p.name,
          reference: `<${group}.${p.name}>`,
          prompt: p.prompt ?? '',
          multi: !!p.multi,
          shadowed: !firstInGroup || hiddenByProject,
          ...(scope === 'project' && hasPiece(global.get(group), p.name) ? { alsoInGlobal: true } : {}),
        };
      }),
    );
  }, [] as PieceItem[]);
}

/**
 * piece_list 의 groups 칸(A4 파트 1): 이번 쪽에 나온 그룹마다 {scope, group, revision}(나온 순서, 겹치지 않게) + group 입력으로
 * 고른 그룹은 조각이 없어 쪽에 안 나와도(빈 그룹) 그 범위에 있으면 싣는다. 번호 = agentRevision.pieceGroupRevision
 * (전역 그룹은 프로젝트와 무관한 고정 프로젝트 부분). 프로젝트가 없으면 프로젝트 그룹은 없다.
 */
function pieceGroupRevisions(
  session: AgentSessionView | undefined,
  local: ReadonlyMap<string, AgentPieceLibraryView> | undefined,
  global: ReadonlyMap<string, AgentPieceLibraryView>,
  page: readonly PieceItem[],
  scope: PieceScope,
  group: string | undefined,
) {
  const project = session ? { id: session.id, name: session.name } : { name: '' };
  const picked = page.map((p) => [p.scope, p.group] as const);
  const extra =
    group === undefined
      ? []
      : (['project', 'global'] as const)
          .filter((s) => scope === 'all' || scope === s)
          .filter((s) => (s === 'project' ? !!local?.has(group) : global.has(group)))
          .map((s) => [s, group] as const);
  const seen = new Set<string>();
  return picked.concat(extra).reduce(
    (acc, [s, g]) => {
      const key = `${s}\u0000${g}`;
      if (seen.has(key)) return acc;
      seen.add(key);
      const lib = s === 'project' ? local?.get(g) : global.get(g);
      return acc.concat([{ scope: s, group: g, revision: pieceGroupRevision(project, s, g, lib) }]);
    },
    [] as { scope: 'project' | 'global'; group: string; revision: string }[],
  );
}

export async function pieceList(input: PieceListInput, deps: AgentReadDeps): Promise<AgentToolResult> {
  const { scope, group, query, offset, limit } = input;
  const session = scope === 'global' ? deps.getSession() : requireSession(deps);
  const local = session?.library;
  const global = deps.globalPieceLibrary();
  let list: PieceItem[] = [];
  if (scope !== 'global') list = list.concat(pieceItems('project', mapEntries(local), local, global));
  if (scope !== 'project') list = list.concat(pieceItems('global', mapEntries(global), local, global));
  if (group !== undefined) list = list.filter((p) => p.group === group);
  if (query) {
    list = list.filter((p) => p.name.toLowerCase().includes(query) || p.prompt.toLowerCase().includes(query));
  }
  const page = list.slice(offset, offset + limit);
  const nextOffset = offset + page.length < list.length ? offset + page.length : null;
  const { result, bytes } = okResult({
    project: session?.name ?? null,
    scope,
    total: list.length,
    offset,
    nextOffset,
    // names_only = 글·참조 글자 없이 이름만(참조는 <그룹.이름>). 번호는 그대로 싣는다
    items: input.namesOnly
      ? page.map((p) => ({
          scope: p.scope,
          group: p.group,
          name: p.name,
          ...(p.multi ? { multi: true } : {}),
          ...(p.shadowed ? { shadowed: true } : {}),
        }))
      : page,
    note: input.namesOnly
      ? '프롬프트에는 <그룹.이름>으로 씁니다. 글은 names_only 없이 group·query로 좁혀 읽으세요.'
      : 'reference를 프롬프트에 그대로 쓰면 그 조각의 글로 펼쳐집니다. shadowed = 같은 <그룹.이름> 의 다른 조각(프로젝트 것, 또는 같은 그룹의 앞 조각)이 먼저 쓰여 이 조각은 쓰이지 않음.',
    // A4 파트 1 — 목록 단위 개정 번호(칸 추가만)
    groups: pieceGroupRevisions(session, local, global, page, scope, group),
    libraryRevision: session ? pieceLibraryRevision(session, Array.from(local?.keys() ?? [])) : null,
  });
  if (bytes > AGENT_RESULT_MAX_BYTES) {
    if (page.length <= 1) {
      return toolError(
        `조각 하나(offset ${offset})의 글이 약 ${Math.ceil(bytes / 1000)}KB로 상한(${AGENT_RESULT_MAX_BYTES / 1000}KB)을 넘어 보내지 않았습니다. 다음 조각은 offset ${offset + 1}부터 읽으세요. (Single piece too large.)`,
      );
    }
    return pageTooLarge(bytes, limit, offset);
  }
  return result;
}

// ── 3. 프롬프트 미리보기 ──

/** 입력 검증은 scene_read 의 parse(agentReadTools.ts — names 하나 + preview: true, limit 기본·상한은 PROMPT_PREVIEW_*)가 한다. */
export interface PromptPreviewInput {
  type: 'scene' | 'inpaint';
  name: string;
  limit: number;
}

export const PROMPT_PREVIEW_VARIANT_UNSUPPORTED =
  '변형 씬(I2I·인페인트·미러)의 프롬프트 미리보기는 아직 지원하지 않습니다 — 변형 씬은 전송 때 다른 길(조합 전개·단일 프롬프트)로 프롬프트를 만듭니다. scene_read의 names로 읽은 preset과 slots를 보세요. (Not supported for variant scenes yet.)';

export const PROMPT_PREVIEW_NOTE =
  '품질 태그는 전송 직전에 설정(품질 태그·모델)에 따라 프롬프트 끝에, 네거티브 프리셋(UC 프리셋)은 네거티브 앞에 더 붙으며 여기에는 들어 있지 않습니다(V5 Medium은 네거티브가 고정 프리셋 문구로 바뀝니다). 퍼리 모드면 프롬프트 앞에 fur dataset이 붙고, 프롬프트가 비면 1girl로 보냅니다. {a|b}나 multi 조각 같은 무작위 요소는 부를 때마다 다시 선택하는 표본입니다.';

/** 미리보기 한 번의 시간 예산(도구 호출 시간 초과 30초보다 짧게). 넘으면 거기서 멈추고 stoppedEarly 로 알린다. */
const PROMPT_PREVIEW_BUDGET_MS = 15_000;

/** 한 조합만 든 씬 보기 — slots 만 [[그 조합의 조각], …] 로 보이고 나머지는 원래 씬 그대로 읽힌다. 쓰기는 막는다. */
function singleCombinationScene(
  scene: AgentSceneView,
  combo: readonly AgentCombinationSegmentView[],
): AgentSceneView {
  const slots = combo.map((seg) => [seg.piece]);
  const deny = () => {
    throw new Error('미리보기용 씬 보기는 읽기 전용입니다.');
  };
  return new Proxy(scene, {
    get: (target, key) => (key === 'slots' ? slots : Reflect.get(target, key, target)),
    set: deny,
    deleteProperty: deny,
    defineProperty: deny,
  });
}

/** `{a|b}` 처럼 중괄호 안에 `|` 가 있으면 인라인 무작위(PromptService.expandInlineRandom 의 규칙). */
export function hasInlineRandom(text: string): boolean {
  let depth = 0;
  for (const ch of text) {
    if (ch === '{') depth++;
    else if (ch === '}') depth = Math.max(0, depth - 1);
    else if (ch === '|' && depth > 0) return true;
  }
  return false;
}

/** 프롬프트 노드(PromptNode)에 무작위 요소가 있는가 — random 노드(multi 조각) 또는 인라인 무작위 글. */
function nodeHasRandom(node: unknown, depth = 0): boolean {
  if (!node || typeof node !== 'object' || depth > 200) return false;
  const n = node as any;
  if (n.type === 'random') return true;
  if (n.type === 'text') return hasInlineRandom(String(n.text ?? ''));
  return Array.isArray(n.children) && n.children.some((c: unknown) => nodeHasRandom(c, depth + 1));
}

/** 노드를 거치지 않는 글(네거티브)의 무작위 요소 — 인라인 무작위, 또는 multi 조각을 (중첩해서라도) 참조. */
function textHasRandom(
  text: string,
  local: ReadonlyMap<string, AgentPieceLibraryView> | undefined,
  global: ReadonlyMap<string, AgentPieceLibraryView>,
  visited: ReadonlySet<string> = new Set(),
  depth = 0,
): boolean {
  if (!text) return false;
  if (hasInlineRandom(text)) return true;
  if (depth > 50) return false;
  const refs = Array.from(text.matchAll(/<([^<>]+)>/g)).map((m) => m[1]);
  return refs.some((inner) => {
    const parts = inner.split('.');
    if (parts.length !== 2 || visited.has(inner)) return false;
    const piece =
      local?.get(parts[0])?.pieces.find((x) => x.name === parts[1]) ??
      global.get(parts[0])?.pieces.find((x) => x.name === parts[1]);
    if (!piece) return false;
    if (piece.multi) return true;
    return textHasRandom(piece.prompt, local, global, new Set([...Array.from(visited), inner]), depth + 1);
  });
}

export async function promptPreview(input: PromptPreviewInput, deps: AgentReadDeps): Promise<AgentToolResult> {
  const { type, name, limit } = input;
  const session = requireSession(deps);
  const scene = (type === 'scene' ? session.scenes : session.inpaints).get(name);
  if (!scene) {
    return toolError(
      `「${name}」 ${type === 'scene' ? '생성' : '변형'} 씬이 이 프로젝트(${session.name})에 없습니다. scene_read로 이름을 확인하세요. (Scene not found.)`,
    );
  }
  if (type === 'inpaint') return toolError(PROMPT_PREVIEW_VARIANT_UNSUPPORTED);
  const sel = session.selectedWorkflow;
  if (!sel) return toolError('이 프로젝트에 선택한 사전 세팅이 없어 미리보기를 만들 수 없습니다.');
  const { type: workflow, preset, shared } = deps.commonSetup(session, sel);
  const def = deps.workflowDef(workflow);
  if (!def || typeof def.createPrompt !== 'function') {
    return toolError(`지금 선택한 작업 종류(${def?.title ?? workflow})는 프롬프트 미리보기를 지원하지 않습니다.`);
  }
  if (!preset) return toolError('지금 선택한 프리셋을 찾지 못해 미리보기를 만들 수 없습니다. preset_read로 확인하세요.');

  const total = deps.combinationCount(scene);
  const combos = total === 0 ? [] : deps.enumerateCombinations(scene, limit);
  const local = session.library;
  const global = deps.globalPieceLibrary();
  const started = Date.now();
  let items: Record<string, unknown>[] = [];
  let hasRandom = false;
  let stoppedEarly = false;
  for (let index = 0; index < combos.length; index++) {
    if (Date.now() - started > PROMPT_PREVIEW_BUDGET_MS) {
      stoppedEarly = true;
      break;
    }
    const combo = combos[index];
    const pieces = combo.map((seg) => ({ column: seg.columnIndex, ...(seg.piece.name ? { name: seg.piece.name } : {}) }));
    try {
      const view = singleCombinationScene(scene, combo);
      const prompts = await deps.createPrompts(workflow, session, view, preset, shared);
      const prompt = prompts[0];
      if (prompt === undefined) continue;
      const characterNodes =
        typeof def.createCharacterPrompts === 'function'
          ? ((await deps.createCharacterPrompts(workflow, session, view, preset, shared))[0] ?? [])
          : [];
      const job = deps.buildImageGenJob(workflow, view, prompt, characterNodes, preset, shared);
      if (!job) {
        return toolError(`지금 선택한 작업 종류(${def.title})는 프롬프트 미리보기를 지원하지 않습니다.`);
      }
      const characters = job.characterPrompts.map((c) => ({
        prompt: deps.lowerPromptNode(c.prompt),
        uc: deps.expandPieces(c.uc ?? '', session, scene),
      }));
      hasRandom =
        hasRandom ||
        nodeHasRandom(prompt) ||
        job.characterPrompts.some((c) => nodeHasRandom(c.prompt) || textHasRandom(c.uc ?? '', local, global)) ||
        textHasRandom(job.uc ?? '', local, global);
      items = items.concat([
        {
          index,
          pieces,
          prompt: deps.lowerPromptNode(prompt),
          characterPrompts: characters,
          negative: deps.expandPieces(job.uc ?? '', session, scene),
        },
      ]);
    } catch (e: any) {
      items = items.concat([{ index, pieces, error: e?.message || String(e) }]);
    }
  }
  const data = {
    project: session.name,
    scene: scene.name,
    workflow,
    workflowTitle: def.title,
    presetName: sel.presetName ?? null,
    total,
    shown: items.length,
    combinations: items,
    hasRandom,
    ...(stoppedEarly ? { stoppedEarly: true } : {}),
    missingPieces: deps.findMissingPieces(session, scene).map((m) => ({
      library: m.library,
      piece: m.piece,
      reference: `<${m.library}.${m.piece}>`,
    })),
    note: PROMPT_PREVIEW_NOTE,
  };
  const { result, bytes } = okResult(data);
  if (bytes > AGENT_RESULT_MAX_BYTES) {
    if (limit <= 1) {
      return toolError(
        `조합 하나의 프롬프트가 약 ${Math.ceil(bytes / 1000)}KB로 상한(${AGENT_RESULT_MAX_BYTES / 1000}KB)을 넘어 보내지 않았습니다. (Single combination too large.)`,
      );
    }
    const suggested = Math.max(1, Math.floor((limit * AGENT_RESULT_MAX_BYTES) / bytes) - 1);
    return toolError(
      `결과가 약 ${Math.ceil(bytes / 1000)}KB로 상한(${AGENT_RESULT_MAX_BYTES / 1000}KB)을 넘어 보내지 않았습니다. limit을 ${suggested} 이하로 줄여 다시 부르세요. (Result too large — call again with a smaller limit.)`,
    );
  }
  return result;
}
