// AI 에이전트 A2 파트 4 — scene_edit(씬의 프롬프트 글자 편집, 여러 씬). 순수 TypeScript — 앱은 deps(실행기)로만 고친다.
//
// · 고치는 것은 프롬프트 글자뿐: 조합 조각의 글·켬끔·캐릭터 덧붙임, 씬 네거티브, 씬 캐릭터 프롬프트의 글·네거티브,
//   씬 캐릭터 공통 네거티브, 변형 씬 사전 세팅의 프롬프트 칸(작업 종류 정의에서 프롬프트 변수로 판정되는 것 — promptVarKind).
// · 조각은 자리(열·행)로 가리킨다(조각 id 는 화면이 뒤늦게 채우는 값이라 개정 번호에서도 뺐다).
// · 빈 조합(생성 씬 slots `[]`·`[[]]`)에 쓰라는 요청은 거부 — 첫 조각은 combo_edit(create_first_piece — A4 파트 2)로 만든다.
// · 변형 씬: 조합 모드(미러·조합 모드 I2I·인페인트)의 조각과 씬 고유 사전 세팅의 프롬프트 칸. 조합 변형의 첫 조각(열 0·행 0)은
//   preset.prompt 와 이중 보관이라 값이 같으면 함께 고친다(batchInsert.insertIntoPiece 와 같은 규칙), 빈 조합이면 preset.prompt 한
//   조각으로 본다(variantCombo 전개·개정 번호 정규화와 같음). 조합 변형의 preset.prompt 를 preset_field 로 직접 고치는 것은 거부.
// · 되돌리기: 실행기 editScenePrompts 한 번 = 1항목(생성 씬 editScenesFields, 변형 씬 editVariantScenesFields, 섞이면 바깥 묶음 하나).
// · 대입에 배열 변경 메서드를 쓰지 않는다 — 새 배열을 만들어 넣는다(소스 검사).

import { isComboVariant } from '../comboMode';
import { ActionInputError, readArgs } from './agentActions';
import type { ActionContext, ActionDef, AgentSceneRef } from './agentActions';
import type { AgentToolResult } from './agentEndpoint';
import { promptVarKind } from './agentPromptTools';
import { revisionOfScene } from './agentRevision';
import { SCENE_NAME_MAX_LENGTH } from './agentToolDefs';
import {
  ALL_OR_NOTHING_HEAD,
  CHARACTER_INDEX_MAX,
  executeWrite,
  findScene,
  itemArray,
  itemInt,
  itemSceneType,
  itemString,
  PREVIEW_NOTE,
  readItemArgs,
  refusal,
  requireWriteSession,
  REVISION_MAX_LENGTH,
  revisionProblem,
  sceneKeyOf,
  sceneKindWord,
  sizedPreview,
  sizedResult,
  SLOT_INDEX_MAX,
  styleReport,
  textOf,
  UNDO_HINT,
  WRITE_EDITS_MAX,
  WRITE_TOOL_COMMON_NOTE,
  withCharacterPart,
  WRITE_TEXT_MAX_LENGTH,
  writerAvailable,
} from './agentWriteShared';
import type { AgentScenePromptEdit, Prepared, WriteProblem } from './agentWriteShared';
import type { PromptFieldEdit, PromptStyleCheckResult } from './promptStyleCheck';
import type { AgentPieceView, AgentReadDeps, AgentSceneView, AgentSessionView } from './agentReadTools';

export const SCENE_EDIT_TARGETS = [
  'piece_prompt',
  'piece_enabled',
  'piece_character',
  'scene_negative',
  'character_prompt',
  'character_negative',
  'scene_character_negative',
  'preset_field',
] as const;
export type SceneEditTarget = (typeof SCENE_EDIT_TARGETS)[number];

type DetailKey = 'column' | 'row' | 'index' | 'field' | 'text' | 'enabled';
const DETAIL_KEYS: readonly DetailKey[] = ['column', 'row', 'index', 'field', 'text', 'enabled'];

/** 대상마다 꼭 있어야 하는 칸(나머지 칸은 쓰면 오류) */
const TARGET_NEEDS: Readonly<Record<SceneEditTarget, readonly DetailKey[]>> = {
  piece_prompt: ['column', 'row', 'text'],
  piece_enabled: ['column', 'row', 'enabled'],
  piece_character: ['column', 'row', 'index', 'text'],
  scene_negative: ['text'],
  character_prompt: ['index', 'text'],
  character_negative: ['index', 'text'],
  scene_character_negative: ['text'],
  preset_field: ['field', 'text'],
};

const FIELD_NAME_MAX_LENGTH = 100;

export interface SceneEditItem {
  at: number;
  type: 'scene' | 'inpaint';
  name: string;
  revision: string;
  target: SceneEditTarget;
  column?: number;
  row?: number;
  index?: number;
  field?: string;
  text?: string;
  enabled?: boolean;
}

export interface SceneEditInput {
  edits: SceneEditItem[];
}

// ── 1. 입력 검증 ──

export function parseSceneEdit(args: unknown): SceneEditInput {
  const obj = readArgs(args, ['edits']);
  const list = itemArray(obj, 'edits', WRITE_EDITS_MAX);
  const revisions: Record<string, string> = Object.create(null);
  const spots: Record<string, number> = Object.create(null);
  const edits = list.map((raw, at): SceneEditItem => {
    const where = `edits[${at}]`;
    const o = readItemArgs(raw, where, ['type', 'name', 'revision', 'target', ...DETAIL_KEYS]);
    const type = itemSceneType(o, where);
    const name = itemString(o, 'name', where, SCENE_NAME_MAX_LENGTH, { required: true, nonEmpty: true }) as string;
    const revision = itemString(o, 'revision', where, REVISION_MAX_LENGTH, { required: true, nonEmpty: true }) as string;
    const target = o.target;
    if (typeof target !== 'string' || !(SCENE_EDIT_TARGETS as readonly string[]).includes(target)) {
      throw new ActionInputError(`${where}: target 은 ${SCENE_EDIT_TARGETS.join('·')} 중 하나여야 합니다.`);
    }
    const t = target as SceneEditTarget;
    const needs = TARGET_NEEDS[t];
    for (const k of DETAIL_KEYS) {
      if (needs.includes(k) && o[k] === undefined) throw new ActionInputError(`${where}: target '${t}' 에는 ${k} 가 필요합니다.`);
      if (!needs.includes(k) && o[k] !== undefined) throw new ActionInputError(`${where}: target '${t}' 에는 ${k} 를 쓰지 않습니다.`);
    }
    if (o.enabled !== undefined && typeof o.enabled !== 'boolean') {
      throw new ActionInputError(`${where}: enabled 는 true 또는 false 여야 합니다.`);
    }
    const item: SceneEditItem = {
      at,
      type,
      name,
      revision,
      target: t,
      column: itemInt(o, 'column', where, SLOT_INDEX_MAX, false),
      row: itemInt(o, 'row', where, SLOT_INDEX_MAX, false),
      index: itemInt(o, 'index', where, CHARACTER_INDEX_MAX, false),
      field: itemString(o, 'field', where, FIELD_NAME_MAX_LENGTH, { nonEmpty: true }),
      text: itemString(o, 'text', where, WRITE_TEXT_MAX_LENGTH),
      enabled: o.enabled as boolean | undefined,
    };
    const key = sceneKeyOf(type, name);
    if (key in revisions && revisions[key] !== revision) {
      throw new ActionInputError(`${where}: 같은 씬(「${name}」)의 항목은 같은 revision 이어야 합니다.`);
    }
    revisions[key] = revision;
    const spot = [key, t, item.column, item.row, item.index, item.field].join('|');
    if (spot in spots) {
      throw new ActionInputError(`${where}: edits[${spots[spot]}] 와 같은 자리를 고칩니다 — 한 항목으로 합치세요.`);
    }
    spots[spot] = at;
    return item;
  });
  return { edits };
}

// ── 2. 대상 찾기·바뀔 내용 계산 ──

export interface SceneChange {
  item: SceneEditItem;
  scene: AgentSceneView;
  before: string | boolean;
  after: string | boolean;
  /** 작성 방식 검사 대상(글자) */
  isText: boolean;
  /** 담을 키 — 생성 씬 = 씬 필드, 변형 씬 = 씬 필드 + 프리셋 키 */
  sceneKeys: readonly string[];
  presetKeys: readonly string[];
  apply(): void;
}

interface ScenePlan {
  session: AgentSessionView;
  /** 입력 순서의 고유 씬 */
  scenes: AgentSceneView[];
  changes: SceneChange[];
}

export const EMPTY_COMBO_REASON =
  '이 씬의 조합에 조각이 없습니다 — 조각을 새로 만드는 것은 이 도구가 하지 않습니다. combo_edit 의 op \'create_first_piece\' 로 첫 조각(열 0·행 0)을 만든 뒤 그 결과의 revision 으로 다시 고치세요.';
export const NOT_COMBO_VARIANT_REASON =
  '이 변형 씬은 조합을 쓰지 않습니다(단일 프롬프트) — target \'preset_field\', field \'prompt\' 로 프롬프트를 고치세요.';
export const COMBO_MIDDLE_REASON =
  '조합 모드 변형 씬의 중간 프롬프트(preset.prompt)는 첫 조각과 함께 보관됩니다 — target \'piece_prompt\', column 0, row 0 으로 고치세요.';

function fieldNameOf(item: SceneEditItem): string {
  const pos = `(${item.column},${item.row})`;
  switch (item.target) {
    case 'piece_prompt':
      return `${item.name}:조각${pos}`;
    case 'piece_enabled':
      return `${item.name}:조각${pos} 켬끔`;
    case 'piece_character':
      return `${item.name}:조각${pos} 캐릭터 ${item.index}`;
    case 'scene_negative':
      return `${item.name}:씬 네거티브`;
    case 'character_prompt':
      return `${item.name}:캐릭터 ${item.index}`;
    case 'character_negative':
      return `${item.name}:캐릭터 ${item.index} 네거티브`;
    case 'scene_character_negative':
      return `${item.name}:씬 캐릭터 네거티브`;
    default:
      return `${item.name}:${item.field}`;
  }
}

/** 캐릭터 덧붙임 배열의 j 번째를 바꾼 새 배열(빈 자리는 '' — 배열 변경 메서드 없이). */
function withCharacterAt(list: readonly string[] | undefined, j: number, text: string): string[] {
  const cur = Array.from(list ?? []);
  return Array.from({ length: Math.max(cur.length, j + 1) }, (_, k) => (k === j ? text : cur[k] ?? ''));
}

function emptyGenCombo(slots: readonly (readonly AgentPieceView[])[]): boolean {
  return slots.length === 0 || (slots.length === 1 && slots[0].length === 0);
}

function pieceAt(scene: AgentSceneView, item: SceneEditItem): AgentPieceView | string {
  const slots = scene.slots ?? [];
  const col = item.column as number;
  const row = item.row as number;
  if (col >= slots.length) return `열 ${col} 이 없습니다(이 씬의 조합 열 ${slots.length}개, 0부터).`;
  if (row >= slots[col].length) return `열 ${col} 에 행 ${row} 가 없습니다(그 열의 조각 ${slots[col].length}개, 0부터).`;
  return slots[col][row];
}

function change(
  item: SceneEditItem,
  scene: AgentSceneView,
  before: string | boolean,
  after: string | boolean,
  keys: { scene?: readonly string[]; preset?: readonly string[] },
  apply: () => void,
): SceneChange {
  return {
    item,
    scene,
    before,
    after,
    isText: typeof after === 'string',
    sceneKeys: keys.scene ?? [],
    presetKeys: keys.preset ?? [],
    apply,
  };
}

/** 조각 편집(생성 씬·조합 변형 공용) */
function pieceChange(scene: AgentSceneView, item: SceneEditItem, piece: AgentPieceView, middleHolder?: any): SceneChange {
  const p = piece as any;
  if (item.target === 'piece_enabled') {
    const before = p.enabled !== false;
    return change(item, scene, before, item.enabled as boolean, { scene: ['slots'] }, () => {
      p.enabled = item.enabled;
    });
  }
  if (item.target === 'piece_character') {
    const j = item.index as number;
    return change(item, scene, textOf(p.characterPrompts?.[j]), item.text as string, { scene: ['slots'] }, () => {
      p.characterPrompts = withCharacterAt(p.characterPrompts, j, item.text as string);
    });
  }
  // piece_prompt — 조합 변형의 첫 조각은 preset.prompt 와 이중 보관(값이 같으면 함께)
  const first = !!middleHolder && item.column === 0 && item.row === 0;
  return change(
    item,
    scene,
    textOf(p.prompt),
    item.text as string,
    { scene: ['slots'], preset: first ? ['prompt'] : [] },
    () => {
      if (first && middleHolder.prompt === p.prompt) middleHolder.prompt = item.text;
      p.prompt = item.text;
    },
  );
}

function generationChange(scene: AgentSceneView, item: SceneEditItem): SceneChange | string {
  const s = scene as any;
  switch (item.target) {
    case 'piece_prompt':
    case 'piece_enabled':
    case 'piece_character': {
      if (emptyGenCombo(scene.slots ?? [])) return EMPTY_COMBO_REASON;
      const piece = pieceAt(scene, item);
      return typeof piece === 'string' ? piece : pieceChange(scene, item, piece);
    }
    case 'scene_negative':
      return change(item, scene, textOf(s.sceneUC), item.text as string, { scene: ['sceneUC'] }, () => {
        s.sceneUC = item.text;
      });
    case 'scene_character_negative':
      return change(item, scene, textOf(s.sceneCharacterUC), item.text as string, { scene: ['sceneCharacterUC'] }, () => {
        s.sceneCharacterUC = item.text;
      });
    case 'character_prompt':
    case 'character_negative': {
      const list: any[] = Array.isArray(s.sceneCharacterPrompts) ? s.sceneCharacterPrompts : [];
      const index = item.index as number;
      if (index >= list.length) return `씬 캐릭터 ${index} 가 없습니다(씬 캐릭터 프롬프트 ${list.length}개, 0부터).`;
      const part = item.target === 'character_prompt' ? 'prompt' : 'uc';
      return change(item, scene, textOf(list[index]?.[part]), item.text as string, { scene: ['sceneCharacterPrompts'] }, () => {
        s.sceneCharacterPrompts = withCharacterPart(s.sceneCharacterPrompts ?? [], index, part, item.text as string);
      });
    }
    default:
      return '생성 씬에는 씬 고유 사전 세팅이 없습니다 — 사전 세팅의 프롬프트는 preset_edit 로 고치세요.';
  }
}

function variantChange(scene: AgentSceneView, item: SceneEditItem, deps: AgentReadDeps): SceneChange | string {
  const preset = scene.preset as any;
  if (!preset || typeof preset !== 'object') return '이 변형 씬에는 사전 세팅이 없어 고칠 수 없습니다.';
  const def = deps.workflowDef(scene.workflowType ?? '');
  if (!def) return `작업 종류 「${scene.workflowType ?? ''}」 를 알 수 없어 고칠 수 없습니다.`;
  const combo = isComboVariant(scene);
  switch (item.target) {
    case 'piece_prompt':
    case 'piece_enabled':
    case 'piece_character': {
      if (!combo) return NOT_COMBO_VARIANT_REASON;
      const slots = scene.slots ?? [];
      if (slots.length === 0) {
        // 빈 조합 = preset.prompt 한 조각(variantCombo 전개와 같음) — 그 글만 고칠 수 있다
        if (item.target !== 'piece_prompt' || item.column !== 0 || item.row !== 0) return EMPTY_COMBO_REASON;
        return change(item, scene, textOf(preset.prompt), item.text as string, { preset: ['prompt'] }, () => {
          preset.prompt = item.text;
        });
      }
      const piece = pieceAt(scene, item);
      return typeof piece === 'string' ? piece : pieceChange(scene, item, piece, preset);
    }
    case 'preset_field': {
      const field = item.field as string;
      if (promptVarKind(def, 'preset', field) !== 'text') {
        const fields = def.presetVars.filter((v) => promptVarKind(def, 'preset', v.name) === 'text').map((v) => v.name);
        return `「${field}」 은 이 작업 종류(${def.title})의 프롬프트 칸이 아닙니다(프롬프트 칸: ${fields.join(', ') || '없음'}).`;
      }
      if (combo && field === 'prompt') return COMBO_MIDDLE_REASON;
      return change(item, scene, textOf(preset[field]), item.text as string, { preset: [field] }, () => {
        preset[field] = item.text;
      });
    }
    case 'character_prompt':
    case 'character_negative': {
      if (promptVarKind(def, 'preset', 'characterPrompts') !== 'characters') {
        return `이 작업 종류(${def.title})에는 캐릭터 프롬프트가 없습니다.`;
      }
      const list: any[] = Array.isArray(preset.characterPrompts) ? preset.characterPrompts : [];
      const index = item.index as number;
      if (index >= list.length) return `캐릭터 ${index} 가 없습니다(이 씬 사전 세팅의 캐릭터 프롬프트 ${list.length}개, 0부터).`;
      const part = item.target === 'character_prompt' ? 'prompt' : 'uc';
      return change(item, scene, textOf(list[index]?.[part]), item.text as string, { preset: ['characterPrompts'] }, () => {
        preset.characterPrompts = withCharacterPart(preset.characterPrompts ?? [], index, part, item.text as string);
      });
    }
    default:
      return '변형 씬에는 이 칸이 없습니다 — 네거티브는 target \'preset_field\', field \'uc\' 로 고치세요.';
  }
}

export function prepareSceneEdit(
  session: AgentSessionView,
  deps: AgentReadDeps,
  input: SceneEditInput,
): Prepared<ScenePlan> {
  let problems: WriteProblem[] = [];
  const addProblem = (item: string, reason: string) => {
    problems = problems.concat([{ item, reason }]);
  };
  const sceneByKey: Record<string, AgentSceneView | null> = Object.create(null);
  let scenes: AgentSceneView[] = [];
  let revisions: string[] = [];
  for (const it of input.edits) {
    const key = sceneKeyOf(it.type, it.name);
    if (key in sceneByKey) continue;
    const scene = findScene(session, it.type, it.name);
    const label = `「${it.name}」(${sceneKindWord(it.type)} 씬)`;
    if (!scene) {
      sceneByKey[key] = null;
      addProblem(label, `이 프로젝트(${session.name})에 없습니다. scene_list 로 이름을 확인하세요.`);
      continue;
    }
    const current = revisionOfScene(session, scene);
    const bad = revisionProblem(it.revision, current);
    if (bad) {
      sceneByKey[key] = null;
      addProblem(label, bad);
      continue;
    }
    sceneByKey[key] = scene;
    scenes = scenes.concat([scene]);
    revisions = revisions.concat([current]);
  }
  let changes: SceneChange[] = [];
  for (const it of input.edits) {
    const scene = sceneByKey[sceneKeyOf(it.type, it.name)];
    if (!scene) continue; // 씬 단위 문제는 위에서 한 번만
    const c = it.type === 'scene' ? generationChange(scene, it) : variantChange(scene, it, deps);
    if (typeof c === 'string') addProblem(`edits[${it.at}] 「${it.name}」 ${it.target}`, c);
    else changes = changes.concat([c]);
  }
  if (problems.length > 0) return { ok: false, result: refusal(ALL_OR_NOTHING_HEAD, problems) };
  const edits: PromptFieldEdit[] = changes
    .filter((c) => c.isText)
    .map((c) => ({ field: fieldNameOf(c.item), before: c.before as string, after: c.after as string }));
  return {
    ok: true,
    plan: { session, scenes, changes },
    edits,
    fingerprint: JSON.stringify([revisions, changes.map((c) => [c.item.at, c.before, c.after])]),
  };
}

// ── 3. 실행·결과 ──

function changed(c: SceneChange): boolean {
  return c.before !== c.after;
}

function uniqueScenes(list: readonly SceneChange[]): AgentSceneView[] {
  return list.reduce<AgentSceneView[]>((acc, c) => (acc.includes(c.scene) ? acc : acc.concat([c.scene])), []);
}

function unionKeys(list: readonly (readonly string[])[]): string[] {
  return Array.from(new Set(list.reduce<string[]>((acc, k) => acc.concat(k), [])));
}

function changeView(c: SceneChange, withText: boolean) {
  const it = c.item;
  return {
    edit: it.at,
    type: it.type,
    name: it.name,
    target: it.target,
    ...(it.column !== undefined ? { column: it.column } : {}),
    ...(it.row !== undefined ? { row: it.row } : {}),
    ...(it.index !== undefined ? { index: it.index } : {}),
    ...(it.field !== undefined ? { field: it.field } : {}),
    changed: changed(c),
    ...(withText ? { before: c.before, after: c.after } : {}),
  };
}

/**
 * 바뀌는 변경들 → 실행기 editScenePrompts 의 묶음(생성 씬·변형 씬으로 나눠 담을 키와 대입). scene_edit 와 prompt_replace(A4 파트 7)가
 * 같은 함수로 만든다(담을 키·대입 규칙 한 벌).
 */
export function scenePromptEditOf(live: readonly SceneChange[]): AgentScenePromptEdit {
  const gen = live.filter((c) => c.scene.type === 'scene');
  const vars = live.filter((c) => c.scene.type === 'inpaint');
  return {
    scenes: uniqueScenes(gen),
    sceneKeys: unionKeys(gen.map((c) => c.sceneKeys)),
    applyScenes: () => gen.forEach((c) => c.apply()),
    variants: uniqueScenes(vars),
    variantKeys: {
      scene: unionKeys(vars.map((c) => c.sceneKeys)),
      preset: unionKeys(vars.map((c) => c.presetKeys)),
    },
    applyVariants: () => vars.forEach((c) => c.apply()),
  };
}

function applyScenePlan(deps: AgentReadDeps, plan: ScenePlan): void {
  const writer = deps.writer;
  if (!writer) return;
  const live = plan.changes.filter(changed);
  const names = uniqueScenes(live).map((s) => s.name);
  writer.editScenePrompts(plan.session, scenePromptEditOf(live), writer.undoLabels.sceneEdit(names));
}

function sceneRefs(session: AgentSessionView, plan: ScenePlan) {
  return plan.scenes.map((s) => ({ type: s.type, name: s.name, revision: revisionOfScene(session, s) }));
}

function previewSceneEdit(plan: ScenePlan, style: PromptStyleCheckResult): AgentToolResult {
  return sizedPreview({
    ok: true,
    preview: true,
    note: PREVIEW_NOTE,
    project: plan.session.name,
    scenes: sceneRefs(plan.session, plan),
    changes: plan.changes.map((c) => changeView(c, true)),
    styleCheck: styleReport(style, 'preview'),
  });
}

function reportSceneEdit(
  deps: AgentReadDeps,
  plan: ScenePlan,
  style: PromptStyleCheckResult,
  extra: { savedNow: boolean },
): AgentToolResult {
  const live = plan.changes.filter(changed);
  const names = uniqueScenes(live).map((s) => s.name);
  const base = {
    ok: true,
    project: plan.session.name,
    changedCount: live.length,
    unchangedCount: plan.changes.length - live.length,
    undo:
      live.length > 0 && deps.writer
        ? { label: deps.writer.undoLabels.sceneEdit(names), note: UNDO_HINT }
        : { label: null, note: '바뀐 값이 없어 되돌리기 기록도 없습니다.' },
    scenes: sceneRefs(plan.session, plan),
    styleCheck: styleReport(style),
    ...(extra.savedNow ? { savedNow: true } : {}),
  };
  return sizedResult(
    { ...base, changes: plan.changes.map((c) => changeView(c, true)) },
    () => ({ ...base, changes: plan.changes.map((c) => changeView(c, false)) }),
  );
}

function steps(ctx: ActionContext<AgentReadDeps>, input: SceneEditInput) {
  const session = requireWriteSession(ctx.deps);
  return {
    session,
    prepare: () => prepareSceneEdit(session, ctx.deps, input),
    preview: previewSceneEdit,
    apply: (plan: ScenePlan) => applyScenePlan(ctx.deps, plan),
    report: (plan: ScenePlan, style: PromptStyleCheckResult, extra: { savedNow: boolean }) =>
      reportSceneEdit(ctx.deps, plan, style, extra),
    hasChanges: (plan: ScenePlan) => plan.changes.some(changed),
    targets: (plan: ScenePlan) => ({
      scenes: plan.scenes.map((s) => ({ type: s.type, name: s.name })),
      workflow: false,
    }),
    activity: (plan: ScenePlan) => {
      const live = plan.changes.filter(changed);
      const names = uniqueScenes(live).map((s) => s.name);
      return {
        tool: 'scene_edit' as const,
        label: ctx.deps.writer ? ctx.deps.writer.undoLabels.sceneEdit(names) : '',
        changedCount: live.length,
        targets: names,
      };
    },
  };
}

// ── 찾기(prompt_search — A4 파트 6)가 쓰는 읽기 전용 조회 ──

/** scene_edit 항목에서 「자리」만(고칠 값·revision 제외) — prompt_search 결과의 where 와 같은 말. */
export type SceneEditSpot = Pick<SceneEditItem, 'type' | 'name' | 'target' | 'column' | 'row' | 'index' | 'field'>;

/**
 * 그 자리를 scene_edit 가 고칠 수 있으면 지금 글(고치기 전 값), 고칠 수 없는 자리거나 글이 아닌 칸(켬끔)이면 undefined.
 * 자리 해석·거부 판정은 scene_edit 의 준비 단계와 같은 함수(generationChange·variantChange) — 찾는 범위와 고치는 범위가 한 벌이다.
 * 만든 변경의 apply 는 부르지 않는다(읽기만). 부르는 쪽(prompt_search)은 쓰기를 막은 씬 보기를 넘긴다.
 */
export function sceneEditTextAt(scene: AgentSceneView, spot: SceneEditSpot, deps: AgentReadDeps): string | undefined {
  const item: SceneEditItem =
    spot.target === 'piece_enabled' ? { ...spot, at: 0, revision: '', enabled: true } : { ...spot, at: 0, revision: '', text: '' };
  const c = spot.type === 'scene' ? generationChange(scene, item) : variantChange(scene, item, deps);
  if (typeof c === 'string' || !c.isText) return undefined;
  return c.before as string;
}

/**
 * 그 자리의 글을 text 로 바꾸는 변경(prompt_replace — A4 파트 7). scene_edit 의 준비와 같은 함수(generationChange·variantChange)라
 * 자리 해석·거부 판정·대입 규칙(변형 씬 첫 조각과 preset.prompt 의 이중 보관 등)이 한 벌이다. 고칠 수 없으면 사유 글.
 * 대입은 돌려준 변경의 apply 로만(실행기 editScenePrompts 안에서).
 */
export function sceneChangeAt(
  scene: AgentSceneView,
  spot: SceneEditSpot,
  text: string,
  deps: AgentReadDeps,
): SceneChange | string {
  if (spot.target === 'piece_enabled') return '켬끔은 글이 아닙니다.';
  const item: SceneEditItem = { ...spot, at: 0, revision: '', text };
  return spot.type === 'scene' ? generationChange(scene, item) : variantChange(scene, item, deps);
}

// ── 4. 행동 정의 ──

const SCENE_TYPE_PROP = {
  type: 'string',
  enum: ['scene', 'inpaint'],
  description: "'scene' = 이미지생성 씬, 'inpaint' = 이미지변형(I2I·인페인트·미러) 씬. 기본 'scene'.",
};

export const SCENE_EDIT_DEF: ActionDef<SceneEditInput, AgentToolResult, AgentReadDeps> = {
  name: 'scene_edit',
  title: '씬 프롬프트 편집',
  description:
    '열린 프로젝트의 씬 프롬프트 글자만 고칩니다(여러 씬·여러 칸을 한 번에). 먼저 scene_detail 로 그 씬을 읽어 revision 과 조각 자리(slots 의 열 column·행 row, 0부터)를 확인하고, 받은 revision 을 그대로 넣으세요(같은 씬의 항목은 같은 값). 고칠 수 있는 것(target): 조합 조각의 글(piece_prompt)·켬끔(piece_enabled)·조각의 캐릭터 덧붙임(piece_character), 씬 네거티브(scene_negative), 씬 캐릭터 프롬프트의 글(character_prompt)·네거티브(character_negative), 씬 캐릭터 공통 네거티브(scene_character_negative), 변형 씬 사전 세팅의 프롬프트 칸(preset_field — 예: prompt·uc). text 는 덧붙일 말이 아니라 그 칸의 새 글 전체입니다. 항목 하나라도 맞지 않으면 아무것도 바꾸지 않고 항목별 사유를 모두 답합니다(전부 아니면 전무). 해상도·시드·이미지·씬 추가/삭제/이름·조합 열 추가/삭제는 고치지 않습니다(조합의 열·조각 구조는 combo_edit). 한 호출 = SDStudio 되돌리기 한 번. ' +
    WRITE_TOOL_COMMON_NOTE,
  kind: 'edit',
  inputSchema: {
    type: 'object',
    properties: {
      edits: {
        type: 'array',
        minItems: 1,
        maxItems: WRITE_EDITS_MAX,
        description: `고칠 항목 목록(최대 ${WRITE_EDITS_MAX}개). 항목마다 target 에 맞는 칸만 씁니다.`,
        items: {
          type: 'object',
          properties: {
            type: SCENE_TYPE_PROP,
            name: { type: 'string', minLength: 1, maxLength: SCENE_NAME_MAX_LENGTH, description: '씬 이름(scene_list 의 name 그대로).' },
            revision: { type: 'string', minLength: 1, maxLength: REVISION_MAX_LENGTH, description: '그 씬을 읽을 때 받은 revision.' },
            target: {
              type: 'string',
              enum: [...SCENE_EDIT_TARGETS],
              description:
                'piece_prompt(column·row·text) / piece_enabled(column·row·enabled) / piece_character(column·row·index·text) / scene_negative(text) / character_prompt(index·text) / character_negative(index·text) / scene_character_negative(text) / preset_field(field·text — 변형 씬만).',
            },
            column: { type: 'integer', minimum: 0, maximum: SLOT_INDEX_MAX, description: '조합 열(slots 바깥 배열 번호, 0부터).' },
            row: { type: 'integer', minimum: 0, maximum: SLOT_INDEX_MAX, description: '그 열 안의 조각 번호(0부터).' },
            index: {
              type: 'integer',
              minimum: 0,
              maximum: CHARACTER_INDEX_MAX,
              description: '캐릭터 번호(0부터) — piece_character 는 기준 캐릭터 번호, character_* 는 캐릭터 프롬프트 목록 번호.',
            },
            field: { type: 'string', minLength: 1, maxLength: FIELD_NAME_MAX_LENGTH, description: '변형 씬 사전 세팅의 프롬프트 칸 이름(예: prompt·uc).' },
            text: { type: 'string', maxLength: WRITE_TEXT_MAX_LENGTH, description: '새 글 전체(빈 글 = 비우기).' },
            enabled: { type: 'boolean', description: '조각 켬(true)·끔(false).' },
          },
          required: ['name', 'revision', 'target'],
          additionalProperties: false,
        },
      },
    },
    required: ['edits'],
    additionalProperties: false,
  },
  parse: parseSceneEdit,
  humanConfirm: false,
  recovery: 'undo',
  targetScenes: (input): readonly AgentSceneRef[] =>
    input.edits.reduce<AgentSceneRef[]>(
      (acc, e) => (acc.some((r) => r.type === e.type && r.name === e.name) ? acc : acc.concat([{ type: e.type, name: e.name }])),
      [],
    ),
  available: writerAvailable,
  describe: (input) => {
    const n = new Set(input.edits.map((e) => sceneKeyOf(e.type, e.name))).size;
    return `씬 ${n}개의 프롬프트 ${input.edits.length}곳 편집`;
  },
  run: (input, ctx) => executeWrite(ctx, steps(ctx, input), false),
  preview: (input, ctx) => executeWrite(ctx, steps(ctx, input), true),
};
