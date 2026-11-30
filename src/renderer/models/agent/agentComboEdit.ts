// AI 에이전트 A4 파트 2 — combo_edit(씬 하나의 조합 구조 편집). 순수 TypeScript — 앱은 deps(실행기)로만 고친다.
//
// · 조합을 바꾸는 계산은 models/comboSlotOps.ts 한 곳(씬 편집 창의 조합 에디터가 부르는 것과 같은 함수). 이 파일은
//   ① 일반 객체 사본에 그 함수를 돌려 전부 되는지 미리 보고 ② 실행기(editComboSlots)가 진짜 scene.slots 에 같은 함수를 돌린다.
// · 연산은 적힌 순서대로, 뒤 연산의 자리는 앞 연산이 끝난 뒤의 조합을 가리킨다. 하나라도 안 되면 아무것도 바꾸지 않고
//   몇 번째 연산이 왜 안 되는지 답한다(전부 아니면 전무 — 사본 단계에서 판정).
// · 조각은 자리(열·행, 0부터)로 가리킨다(조각 id 는 화면이 뒤늦게 채우는 값이라 쓰지 않는다).
// · 빈 조합(생성 씬 `[]`·`[[]]`, 조합 변형 `[]`)은 편집 창이 보여 주는 첫 조각이 있는 것으로 본다 — 개정 번호의 정규화와 같은 뜻
//   (같은 번호면 같은 결과). 연산 전에 그 첫 조각을 만든다(같은 되돌리기 1항목 안).
// · 변형 씬: 조합을 쓰는 것(미러·조합 모드 I2I·인페인트)만. 화면의 조합 에디터는 변형 씬에서도 slots 만 고친다
//   (editSlots → editSceneFields(['slots']) — 첫 조각과 preset.prompt 를 맞추는 것은 글을 고치는 「중간 프롬프트」 칸뿐이고,
//   구조 편집은 맞추지 않는다) → 같은 길(slots 만). 조합을 쓰지 않는 변형 씬은 거부.
// · 새 조각의 글(add_column·add_piece 의 text)만 작성 방식 검사를 거친다.
// · 되돌리기: 실행기 editComboSlots 한 번 = editScenesFields(session, [scene], ['slots'], …) 1항목.
// · 대입에 배열 변경 메서드를 쓰지 않는다(소스 검사) — 사본도 진짜도 comboSlotOps 가 바꾼다.

import { isComboVariant } from '../comboMode';
import { applyComboSlotOps, COMBO_SLOT_OP_NAMES } from '../comboSlotOps';
import type {
  ComboFirstPieceRule,
  ComboSlotOp,
  ComboSlotOpName,
  ComboSlotOpProblem,
  SlotPieceInit,
  SlotPieceLike,
} from '../comboSlotOps';
import { ActionInputError, readArgs } from './agentActions';
import type { ActionContext, ActionDef, AgentSceneRef } from './agentActions';
import type { AgentToolResult } from './agentEndpoint';
import { revisionOfScene } from './agentRevision';
import { SCENE_NAME_MAX_LENGTH } from './agentToolDefs';
import {
  ALL_OR_NOTHING_HEAD,
  CHARACTER_INDEX_MAX,
  executeWrite,
  findScene,
  itemArray,
  itemInt,
  itemString,
  PREVIEW_NOTE,
  readItemArgs,
  refusal,
  requireWriteSession,
  REVISION_MAX_LENGTH,
  revisionProblem,
  sceneKindWord,
  sizedPreview,
  sizedResult,
  SLOT_INDEX_MAX,
  styleReport,
  textOf,
  UNDO_HINT,
  WRITE_EDITS_MAX,
  WRITE_TEXT_MAX_LENGTH,
  WRITE_TOOL_COMMON_NOTE,
  writerAvailable,
} from './agentWriteShared';
import type { Prepared } from './agentWriteShared';
import type { PromptFieldEdit, PromptStyleCheckResult } from './promptStyleCheck';
import type { AgentPieceView, AgentReadDeps, AgentSceneView, AgentSessionView } from './agentReadTools';

/** 조각 이름 글자 수 상한(입력 검증 — 화면에는 상한이 없다) */
export const PIECE_NAME_MAX_LENGTH = 100;

type OpKey = 'column' | 'row' | 'to_column' | 'to_row' | 'index' | 'text' | 'piece_name';
const OP_KEYS: readonly OpKey[] = ['column', 'row', 'to_column', 'to_row', 'index', 'text', 'piece_name'];

/** 연산마다 꼭 있어야 하는 칸 / 있어도 되는 칸(나머지는 쓰면 오류) */
const OP_NEEDS: Readonly<Record<ComboSlotOpName, readonly OpKey[]>> = {
  create_first_piece: [],
  add_column: [],
  add_piece: ['column'],
  duplicate_piece: ['column', 'row'],
  move_piece: ['column', 'row', 'to_column', 'to_row'],
  remove_piece: ['column', 'row'],
  rename_piece: ['column', 'row', 'piece_name'],
  add_character_slot: ['column', 'row'],
  remove_character_slot: ['column', 'row', 'index'],
};
const OP_OPTIONAL: Readonly<Partial<Record<ComboSlotOpName, readonly OpKey[]>>> = {
  add_column: ['text'],
  add_piece: ['text'],
};

export interface ComboEditInput {
  type: 'scene' | 'inpaint';
  name: string;
  revision: string;
  ops: ComboSlotOp[];
}

// ── 1. 입력 검증 ──

function toOp(name: ComboSlotOpName, o: Record<string, unknown>, where: string): ComboSlotOp {
  const int = (k: OpKey, max: number) => itemInt(o, k, where, max, true) as number;
  const text = () => itemString(o, 'text', where, WRITE_TEXT_MAX_LENGTH) ?? '';
  switch (name) {
    case 'create_first_piece':
      return { op: name };
    case 'add_column':
      return { op: name, text: text() };
    case 'add_piece':
      return { op: name, column: int('column', SLOT_INDEX_MAX), text: text() };
    case 'move_piece':
      return {
        op: name,
        column: int('column', SLOT_INDEX_MAX),
        row: int('row', SLOT_INDEX_MAX),
        toColumn: int('to_column', SLOT_INDEX_MAX),
        toRow: int('to_row', SLOT_INDEX_MAX),
      };
    case 'rename_piece':
      return {
        op: name,
        column: int('column', SLOT_INDEX_MAX),
        row: int('row', SLOT_INDEX_MAX),
        name: itemString(o, 'piece_name', where, PIECE_NAME_MAX_LENGTH, { required: true }) as string,
      };
    case 'remove_character_slot':
      return {
        op: name,
        column: int('column', SLOT_INDEX_MAX),
        row: int('row', SLOT_INDEX_MAX),
        index: int('index', CHARACTER_INDEX_MAX),
      };
    default:
      return { op: name, column: int('column', SLOT_INDEX_MAX), row: int('row', SLOT_INDEX_MAX) };
  }
}

export function parseComboEdit(args: unknown): ComboEditInput {
  const obj = readArgs(args, ['type', 'name', 'revision', 'ops']);
  const where = '입력';
  const typeRaw = obj.type;
  if (typeRaw !== undefined && typeRaw !== 'scene' && typeRaw !== 'inpaint') {
    throw new ActionInputError("type 은 'scene' 또는 'inpaint' 여야 합니다.");
  }
  const type = (typeRaw ?? 'scene') as 'scene' | 'inpaint';
  const name = itemString(obj, 'name', where, SCENE_NAME_MAX_LENGTH, { required: true, nonEmpty: true }) as string;
  const revision = itemString(obj, 'revision', where, REVISION_MAX_LENGTH, { required: true, nonEmpty: true }) as string;
  const list = itemArray(obj, 'ops', WRITE_EDITS_MAX);
  const ops = list.map((raw, at): ComboSlotOp => {
    const w = `ops[${at}]`;
    const o = readItemArgs(raw, w, ['op', ...OP_KEYS]);
    const op = o.op;
    if (typeof op !== 'string' || !(COMBO_SLOT_OP_NAMES as readonly string[]).includes(op)) {
      throw new ActionInputError(`${w}: op 는 ${COMBO_SLOT_OP_NAMES.join('·')} 중 하나여야 합니다.`);
    }
    const n = op as ComboSlotOpName;
    const needs = OP_NEEDS[n];
    const optional = OP_OPTIONAL[n] ?? [];
    for (const k of OP_KEYS) {
      if (needs.includes(k) && o[k] === undefined) throw new ActionInputError(`${w}: op '${n}' 에는 ${k} 가 필요합니다.`);
      if (!needs.includes(k) && !optional.includes(k) && o[k] !== undefined) {
        throw new ActionInputError(`${w}: op '${n}' 에는 ${k} 를 쓰지 않습니다.`);
      }
    }
    return toOp(n, o, w);
  });
  return { type, name, revision, ops };
}

// ── 2. 사본에 돌려 보기 ──

type PlainPiece = SlotPieceLike;

/** 사본 — 일반 객체(조각 id 는 그대로 담되 비교에는 쓰지 않는다) */
function plainSlots(slots: readonly (readonly AgentPieceView[])[] | undefined): PlainPiece[][] {
  return (slots ?? []).map((col) =>
    col.map((p) => ({
      prompt: textOf(p.prompt),
      characterPrompts: Array.from(p.characterPrompts ?? []),
      id: p.id,
      enabled: p.enabled,
      ...(p.name ? { name: p.name } : {}),
    })),
  );
}

const plainPiece = (init: SlotPieceInit): PlainPiece => ({
  ...init,
  characterPrompts: Array.from(init.characterPrompts ?? []),
  id: '',
});

/** 비교 재료(id 빼고) */
function materialOf(slots: readonly (readonly SlotPieceLike[])[]): string {
  return JSON.stringify(
    slots.map((col) =>
      col.map((p) => [p.prompt, Array.from(p.characterPrompts ?? []), p.enabled === undefined ? null : p.enabled, p.name ?? null]),
    ),
  );
}

/** 결과·미리보기·확인 창에 싣는 연산 한 줄 */
export interface ComboOpView {
  at: number;
  op: ComboSlotOpName;
  column?: number;
  row?: number;
  to_column?: number;
  to_row?: number;
  index?: number;
  text?: string;
  piece_name?: string;
  /** 연산 직전 그 조각의 글(복제·이동·삭제·이름·캐릭터 칸) */
  piece?: string;
  /** 이름 바꾸기 전의 이름 */
  name_before?: string;
  /** 지우는 캐릭터 칸의 글 */
  character?: string;
  changed: boolean;
}

interface ComboPlan {
  session: AgentSessionView;
  scene: AgentSceneView;
  ops: readonly ComboSlotOp[];
  rule: ComboFirstPieceRule;
  views: ComboOpView[];
  firstPieceCreated: boolean;
  changed: boolean;
  after: PlainPiece[][];
}

export const NOT_COMBO_VARIANT_COMBO_REASON =
  "이 변형 씬은 조합을 쓰지 않습니다(단일 프롬프트) — 고칠 조합 구조가 없습니다. 프롬프트는 scene_edit 의 target 'preset_field'(field 'prompt')로 고치세요.";

export function comboProblemText(p: ComboSlotOpProblem): string {
  switch (p.code) {
    case 'no-column':
      return `열 ${p.column} 이 없습니다(그 연산 직전 조합 열 ${p.columns}개, 0부터).`;
    case 'no-row':
      return `열 ${p.column} 에 행 ${p.row} 가 없습니다(그 연산 직전 그 열의 조각 ${p.rows}개, 0부터).`;
    case 'first-piece':
      return '첫 조각(열 0·행 0)은 지울 수 없습니다 — 편집 창의 중간 프롬프트와 연동됩니다(SDStudio 화면과 같은 규칙).';
    case 'same-place':
      return '옮길 자리가 지금 자리와 같습니다.';
    default:
      return `그 조각에 캐릭터 칸 ${p.index} 가 없습니다(캐릭터 칸 ${p.count}개, 0부터).`;
  }
}

function viewBase(op: ComboSlotOp, at: number): ComboOpView {
  const o = op as any;
  return {
    at,
    op: op.op,
    ...(typeof o.column === 'number' ? { column: o.column } : {}),
    ...(typeof o.row === 'number' ? { row: o.row } : {}),
    ...(typeof o.toColumn === 'number' ? { to_column: o.toColumn } : {}),
    ...(typeof o.toRow === 'number' ? { to_row: o.toRow } : {}),
    ...(typeof o.index === 'number' ? { index: o.index } : {}),
    ...(typeof o.text === 'string' ? { text: o.text } : {}),
    ...(op.op === 'rename_piece' ? { piece_name: o.name } : {}),
    changed: false,
  };
}

export function prepareComboEdit(
  session: AgentSessionView,
  _deps: AgentReadDeps,
  input: ComboEditInput,
): Prepared<ComboPlan> {
  const label = `「${input.name}」(${sceneKindWord(input.type)} 씬)`;
  const scene = findScene(session, input.type, input.name);
  if (!scene) {
    return {
      ok: false,
      result: refusal(ALL_OR_NOTHING_HEAD, [
        { item: label, reason: `이 프로젝트(${session.name})에 없습니다. scene_list 로 이름을 확인하세요.` },
      ]),
    };
  }
  if (scene.type === 'inpaint' && !isComboVariant(scene)) {
    return { ok: false, result: refusal(ALL_OR_NOTHING_HEAD, [{ item: label, reason: NOT_COMBO_VARIANT_COMBO_REASON }]) };
  }
  const current = revisionOfScene(session, scene);
  const bad = revisionProblem(input.revision, current);
  if (bad) return { ok: false, result: refusal(ALL_OR_NOTHING_HEAD, [{ item: label, reason: bad }]) };

  const rule: ComboFirstPieceRule =
    scene.type === 'inpaint' ? { kind: 'variant', presetPrompt: textOf((scene.preset as any)?.prompt) } : { kind: 'scene' };
  const beforeMaterial = materialOf(plainSlots(scene.slots));
  const copy = { slots: plainSlots(scene.slots) };
  let views: ComboOpView[] = [];
  let stepBefore = '';
  const outcome = applyComboSlotOps(copy, input.ops, rule, plainPiece, {
    before: (at, slots) => {
      const op = input.ops[at] as any;
      const view = viewBase(input.ops[at], at);
      const piece = typeof op.column === 'number' && typeof op.row === 'number' ? slots[op.column]?.[op.row] : undefined;
      if (piece && op.op !== 'add_piece') {
        view.piece = piece.prompt;
        if (op.op === 'rename_piece' && piece.name) view.name_before = piece.name;
        if (op.op === 'remove_character_slot' && typeof op.index === 'number' && op.index < piece.characterPrompts.length) {
          view.character = piece.characterPrompts[op.index];
        }
      }
      // 새로 생길 자리(열 추가 = 맨 끝 열, 조각 추가 = 그 열의 맨 끝)
      if (op.op === 'add_column') view.column = slots.length;
      if (op.op === 'add_piece' && slots[op.column]) view.row = slots[op.column].length;
      views = views.concat([view]);
      stepBefore = materialOf(slots);
    },
    after: (at, slots) => {
      views[at].changed = materialOf(slots) !== stepBefore;
    },
  });
  if (!outcome.ok) {
    const op = input.ops[outcome.at];
    return {
      ok: false,
      result: refusal(ALL_OR_NOTHING_HEAD, [
        { item: `ops[${outcome.at}](${outcome.at + 1}번째 연산) ${op.op}`, reason: comboProblemText(outcome.problem) },
      ]),
    };
  }
  // 첫 조각 만들기 연산은 빈 조합이었을 때만 「바뀜」(첫 번째 것만)
  const firstCreate = views.findIndex((v) => v.op === 'create_first_piece');
  if (firstCreate >= 0 && outcome.firstPieceCreated) views[firstCreate].changed = true;
  const changed = outcome.firstPieceCreated || materialOf(copy.slots) !== beforeMaterial;
  const edits: PromptFieldEdit[] = views
    .filter((v) => (v.op === 'add_column' || v.op === 'add_piece') && v.text)
    .map((v) => ({ field: `${input.name}:새 조각(ops[${v.at}])`, before: '', after: v.text as string }));
  return {
    ok: true,
    plan: {
      session,
      scene,
      ops: input.ops,
      rule,
      views,
      firstPieceCreated: outcome.firstPieceCreated,
      changed,
      after: copy.slots,
    },
    edits,
    fingerprint: JSON.stringify([current, materialOf(copy.slots), views.map((v) => v.changed), outcome.firstPieceCreated]),
  };
}

// ── 3. 실행·결과 ──

function changedCountOf(plan: ComboPlan): number {
  const n = plan.views.filter((v) => v.changed).length;
  const createCounted = plan.views.some((v) => v.op === 'create_first_piece' && v.changed);
  return n + (plan.firstPieceCreated && !createCounted ? 1 : 0);
}

/** 조합 요약 — 열마다 조각 수·켜진 수, 전체 조합 수(scene_detail 의 combination 과 같은 판정) */
function combinationSummary(deps: AgentReadDeps, scene: AgentSceneView, slots: readonly (readonly AgentPieceView[])[]) {
  const view = { type: scene.type, name: scene.name, slots } as unknown as AgentSceneView;
  return {
    columns: slots.map((slot, index) => ({
      index,
      pieces: slot.length,
      enabled: slot.filter((p) => p.enabled === undefined || !!p.enabled).length,
    })),
    total: deps.combinationCount(view),
  };
}

function sceneRef(plan: ComboPlan) {
  return { type: plan.scene.type, name: plan.scene.name, revision: revisionOfScene(plan.session, plan.scene) };
}

function applyComboPlan(deps: AgentReadDeps, plan: ComboPlan): void {
  const writer = deps.writer;
  if (!writer) return;
  writer.editComboSlots(plan.session, plan.scene, plan.ops, plan.rule, writer.undoLabels.comboEdit(plan.scene.name));
}

function previewComboEdit(deps: AgentReadDeps, plan: ComboPlan, style: PromptStyleCheckResult): AgentToolResult {
  return sizedPreview({
    ok: true,
    preview: true,
    note: PREVIEW_NOTE,
    project: plan.session.name,
    scene: sceneRef(plan),
    firstPieceCreated: plan.firstPieceCreated,
    changedCount: changedCountOf(plan),
    ops: plan.views,
    combination: combinationSummary(deps, plan.scene, plan.after),
    styleCheck: styleReport(style, 'preview'),
  });
}

function reportComboEdit(
  deps: AgentReadDeps,
  plan: ComboPlan,
  style: PromptStyleCheckResult,
  extra: { savedNow: boolean },
): AgentToolResult {
  const count = plan.changed ? changedCountOf(plan) : 0;
  const base = {
    ok: true,
    project: plan.session.name,
    scene: sceneRef(plan),
    firstPieceCreated: plan.changed && plan.firstPieceCreated,
    changedCount: count,
    undo:
      plan.changed && deps.writer
        ? { label: deps.writer.undoLabels.comboEdit(plan.scene.name), note: UNDO_HINT }
        : { label: null, note: '바뀐 것이 없어 되돌리기 기록도 없습니다.' },
    combination: combinationSummary(deps, plan.scene, plan.scene.slots ?? []),
    styleCheck: styleReport(style),
    ...(extra.savedNow ? { savedNow: true } : {}),
  };
  const slimView = (v: ComboOpView): ComboOpView => {
    const { text: _t, piece: _p, character: _c, ...rest } = v;
    return rest;
  };
  return sizedResult({ ...base, ops: plan.views }, () => ({ ...base, ops: plan.views.map(slimView) }));
}

function steps(ctx: ActionContext<AgentReadDeps>, input: ComboEditInput) {
  const session = requireWriteSession(ctx.deps);
  return {
    session,
    prepare: () => prepareComboEdit(session, ctx.deps, input),
    preview: (plan: ComboPlan, style: PromptStyleCheckResult) => previewComboEdit(ctx.deps, plan, style),
    apply: (plan: ComboPlan) => applyComboPlan(ctx.deps, plan),
    report: (plan: ComboPlan, style: PromptStyleCheckResult, extra: { savedNow: boolean }) =>
      reportComboEdit(ctx.deps, plan, style, extra),
    hasChanges: (plan: ComboPlan) => plan.changed,
    targets: (plan: ComboPlan) => ({
      scenes: [{ type: plan.scene.type, name: plan.scene.name }],
      workflow: false,
    }),
    activity: (plan: ComboPlan) => ({
      tool: 'combo_edit' as const,
      label: ctx.deps.writer ? ctx.deps.writer.undoLabels.comboEdit(plan.scene.name) : '',
      changedCount: changedCountOf(plan),
      targets: [plan.scene.name],
    }),
  };
}

// ── 4. 행동 정의 ──

const INDEX_PROP = (description: string) => ({ type: 'integer', minimum: 0, maximum: SLOT_INDEX_MAX, description });

export const COMBO_EDIT_DESCRIPTION =
  '열린 프로젝트의 씬 하나의 조합 구조(열·조각)를 고칩니다 — 열 추가, 조각 추가·복제·이동·삭제·이름 붙이기, 조각의 캐릭터 칸 추가·삭제, 빈 조합에 첫 조각 만들기. SDStudio 편집 창의 조합 에디터와 같은 규칙입니다. 먼저 scene_detail 로 그 씬을 읽어 revision 과 조각 자리(slots 의 열 column·행 row, 0부터)를 확인하고, 받은 revision 을 그대로 넣으세요. ' +
  'ops 는 적힌 순서대로 적용되고, 뒤 연산의 자리(column·row·to_column·to_row)는 앞 연산이 끝난 뒤의 조합을 가리킵니다(예: 조각을 지우면 같은 열의 뒤 조각 row 가 하나씩 당겨지고, 열의 마지막 조각을 지우거나 옮기면 그 열이 사라져 뒤 열의 column 이 하나씩 당겨집니다). 연산 하나라도 안 되면(없는 자리·첫 조각 삭제 등) 아무것도 바꾸지 않고 몇 번째 연산이 왜 안 되는지 답합니다(전부 아니면 전무). ' +
  '연산: add_column = 맨 끝에 조각 하나짜리 새 열(text = 그 조각의 글, 없으면 빈 글) / add_piece = column 열의 맨 끝에 새 조각(text 같음) / duplicate_piece = 그 조각 바로 다음 자리에 사본(이름이 있으면 「이름 복사본」) / move_piece = (column,row) 조각을 (to_column,to_row) 조각이 있는 자리로 옮김(화면에서 그 조각 위에 끌어 놓는 것과 같음 — 옮긴 조각이 to_column 열의 to_row 번째가 되고, to 자리는 지금 조각이 있는 자리여야 함) / remove_piece = 조각 삭제(첫 조각 = 열 0·행 0 은 지울 수 없음) / rename_piece = 조각 이름(piece_name, 빈 글 = 이름 없앰) / add_character_slot = 그 조각 끝에 빈 캐릭터 칸 / remove_character_slot = 그 조각의 index 번째 캐릭터 칸 삭제 / create_first_piece = 빈 조합이면 첫 조각만 만들고, 조각이 있으면 아무것도 하지 않음. ' +
  '빈 조합(slots 가 [] 이거나 조각 없는 열 하나)은 편집 창이 보여 주는 대로 첫 조각(열 0·행 0 — 생성 씬은 빈 글, 변형 씬은 사전 세팅의 prompt)이 있는 것으로 보고 연산보다 먼저 그 조각을 만듭니다(첫 조각의 글은 결과의 revision 으로 scene_edit 에서 고치세요). 조합을 쓰지 않는 변형 씬(단일 프롬프트)은 고치지 않습니다. ' +
  '조각의 글·켬끔을 고치는 것은 scene_edit, 여러 씬에 같은 말을 넣는 것은 batch_insert 입니다. 해상도·시드·이미지·씬 추가/삭제/이름은 고치지 않습니다. 지운 조각도 SDStudio 의 되돌리기로 돌아옵니다(한 호출 = 되돌리기 한 번). ' +
  WRITE_TOOL_COMMON_NOTE;

export const COMBO_EDIT_DEF: ActionDef<ComboEditInput, AgentToolResult, AgentReadDeps> = {
  name: 'combo_edit',
  title: '조합 구조 편집',
  description: COMBO_EDIT_DESCRIPTION,
  kind: 'edit',
  inputSchema: {
    type: 'object',
    properties: {
      type: {
        type: 'string',
        enum: ['scene', 'inpaint'],
        description: "'scene' = 이미지생성 씬, 'inpaint' = 이미지변형 씬(조합을 쓰는 미러·조합 모드 I2I·인페인트만). 기본 'scene'.",
      },
      name: { type: 'string', minLength: 1, maxLength: SCENE_NAME_MAX_LENGTH, description: '씬 이름(scene_list 의 name 그대로).' },
      revision: { type: 'string', minLength: 1, maxLength: REVISION_MAX_LENGTH, description: '그 씬을 읽을 때 받은 revision.' },
      ops: {
        type: 'array',
        minItems: 1,
        maxItems: WRITE_EDITS_MAX,
        description: `적용할 연산(적힌 순서대로, 최대 ${WRITE_EDITS_MAX}개). 연산마다 그 op 에 맞는 칸만 씁니다.`,
        items: {
          type: 'object',
          properties: {
            op: {
              type: 'string',
              enum: [...COMBO_SLOT_OP_NAMES],
              description:
                'create_first_piece() / add_column(text 선택) / add_piece(column, text 선택) / duplicate_piece(column·row) / move_piece(column·row·to_column·to_row) / remove_piece(column·row) / rename_piece(column·row·piece_name) / add_character_slot(column·row) / remove_character_slot(column·row·index).',
            },
            column: INDEX_PROP('조합 열(0부터) — 앞 연산이 끝난 뒤의 번호.'),
            row: INDEX_PROP('그 열 안의 조각 번호(0부터).'),
            to_column: INDEX_PROP('move_piece: 옮겨 갈 열(0부터).'),
            to_row: INDEX_PROP('move_piece: 옮겨 갈 자리 — 그 열에 지금 있는 조각 번호(0부터).'),
            index: {
              type: 'integer',
              minimum: 0,
              maximum: CHARACTER_INDEX_MAX,
              description: 'remove_character_slot: 지울 캐릭터 칸 번호(0부터).',
            },
            text: { type: 'string', maxLength: WRITE_TEXT_MAX_LENGTH, description: 'add_column·add_piece: 새 조각의 글(없으면 빈 글).' },
            piece_name: {
              type: 'string',
              maxLength: PIECE_NAME_MAX_LENGTH,
              description: 'rename_piece: 새 이름(앞뒤 공백은 지움, 빈 글 = 이름 없앰).',
            },
          },
          required: ['op'],
          additionalProperties: false,
        },
      },
    },
    required: ['name', 'revision', 'ops'],
    additionalProperties: false,
  },
  parse: parseComboEdit,
  humanConfirm: false,
  recovery: 'undo',
  targetScenes: (input): readonly AgentSceneRef[] => [{ type: input.type, name: input.name }],
  available: writerAvailable,
  describe: (input) => `「${input.name}」 씬의 조합 구조 편집 ${input.ops.length}개 연산`,
  run: (input, ctx) => executeWrite(ctx, steps(ctx, input), false),
  preview: (input, ctx) => executeWrite(ctx, steps(ctx, input), true),
};
