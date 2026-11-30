// AI 에이전트 A4 파트 3 — scene_arrange(씬 목록 하나의 구성 편집: 빈 씬 추가·복제·순서·이름순 정렬). 순수 TypeScript — 앱은 deps(실행기)로만 고친다.
//
// · 한 호출 = 한 종류(생성 씬 목록 또는 변형 씬 목록). ops 를 적힌 순서대로, 뒤 연산은 앞 연산이 끝난 뒤의 목록을 본다.
//   준비 단계에서 이름 목록의 사본에 돌려 보고 하나라도 안 되면 아무것도 바꾸지 않는다(전부 아니면 전무 — 첫 실패 연산과 사유).
// · 규칙은 화면과 같은 함수(규칙 한 벌):
//     새 씬의 처음 값·자리 = models/sceneArrange.newGenerationSceneJSON + Session.addScene(맨 끝) — 화면 「씬 추가」(SceneQueueControl.addScene)
//     복제의 새 이름·자리 = copyName.suggestFolderCopyName(같은 종류 안 겹침, 「X 복사본」→「X 복사본 (2)」) + 맨 끝 — 화면 「해당 씬 복제」
//     이동 = Session.moveScene 과 같은 뜻(sceneArrange.movedOrder — 빼고 그 자리에, 맨 앞 0·맨 뒤 = 목록 끝)
//     이름순 = sceneArrange.nameSortMoves(대량 작업 「씬 이름순 정렬」과 같은 비교·이동)
//     이름 검사 = nameRules.validateName(kind 'scene'·pathSafe·같은 종류 안 같은 이름 — 화면 「씬 추가」와 같은 함수)
//       + 대소문자·끝의 점/공백만 다른 이름도 거부(sceneArrange.sameSceneFolderName — Windows·공용 저장소는 같은 폴더로 본다; 화면에는 없는 방어)
// · 개정 번호: 목록 번호(scene_list 의 listRevision)만 대조한다. 복제할 씬의 항목 번호는 요구하지 않는다(읽기만 하므로).
// · 충돌 대상(targets)은 비어 있다 — 추가·복제·순서는 열린 편집 창의 씬 객체·내용을 바꾸지 않는다(복제 원본은 읽기만,
//   Session.reorderScenes 는 Map 순서만 다시 세우고 씬 객체는 그대로). 사람이 입력 중인 곳을 가릴 수 없으면(unknown)은 그대로 거부된다.
// · 새 씬 이름은 프롬프트가 아니라 작성 방식 검사 대상이 아니다(edits 빈 목록).
// · 되돌리기: 실행기 arrangeScenes 한 번 = 바깥 묶음 하나(recordSceneOrder + recordScenesCreated) = 1항목. 추가·복제한 씬의 되돌림 = 휴지통행.
// · 배열 변경 메서드를 쓰지 않는다(소스 검사) — 사본은 concat·filter·slice 로만.

import { suggestFolderCopyName } from '../copyName';
import { validateName } from '../nameRules';
import { movedOrder, nameSortMoves, sameSceneFolderName } from '../sceneArrange';
import { ActionInputError, readArgs } from './agentActions';
import type { ActionContext, ActionDef, AgentSceneRef } from './agentActions';
import type { AgentToolResult } from './agentEndpoint';
import { revisionOfScene, sceneListRevisionOfSession } from './agentRevision';
import { SCENE_NAME_MAX_LENGTH } from './agentToolDefs';
import {
  ALL_OR_NOTHING_HEAD,
  executeWrite,
  itemArray,
  itemString,
  listRevisionProblem,
  PREVIEW_NOTE,
  readItemArgs,
  refusal,
  requireWriteSession,
  REVISION_MAX_LENGTH,
  sceneKindWord,
  sizedPreview,
  sizedResult,
  UNDO_HINT,
  WRITE_EDITS_MAX,
  WRITE_TOOL_COMMON_NOTE,
  writerAvailable,
} from './agentWriteShared';
import type { AgentArrangeLabelOp, AgentArrangeStep, Prepared } from './agentWriteShared';
import type { AgentReadDeps, AgentSceneView, AgentSessionView } from './agentReadTools';

export const SCENE_ARRANGE_OP_NAMES = ['add', 'duplicate', 'move', 'sort_by_name'] as const;
export type SceneArrangeOpName = (typeof SCENE_ARRANGE_OP_NAMES)[number];

export type SceneArrangeOp =
  | { op: 'add'; name: string }
  | { op: 'duplicate'; name: string; newName?: string }
  | { op: 'move'; name: string; before?: string; to?: 'first' | 'last' }
  | { op: 'sort_by_name' };

export interface SceneArrangeInput {
  type: 'scene' | 'inpaint';
  listRevision: string;
  ops: SceneArrangeOp[];
}

type OpKey = 'name' | 'new_name' | 'before' | 'to';
const OP_KEYS: readonly OpKey[] = ['name', 'new_name', 'before', 'to'];
const OP_NEEDS: Readonly<Record<SceneArrangeOpName, readonly OpKey[]>> = {
  add: ['name'],
  duplicate: ['name'],
  move: ['name'],
  sort_by_name: [],
};
const OP_OPTIONAL: Readonly<Partial<Record<SceneArrangeOpName, readonly OpKey[]>>> = {
  duplicate: ['new_name'],
  move: ['before', 'to'],
};

// ── 1. 입력 검증 ──

export function parseSceneArrange(args: unknown): SceneArrangeInput {
  const obj = readArgs(args, ['type', 'list_revision', 'ops']);
  const where = '입력';
  const typeRaw = obj.type;
  if (typeRaw !== undefined && typeRaw !== 'scene' && typeRaw !== 'inpaint') {
    throw new ActionInputError("type 은 'scene' 또는 'inpaint' 여야 합니다.");
  }
  const type = (typeRaw ?? 'scene') as 'scene' | 'inpaint';
  const listRevision = itemString(obj, 'list_revision', where, REVISION_MAX_LENGTH, { required: true, nonEmpty: true }) as string;
  const list = itemArray(obj, 'ops', WRITE_EDITS_MAX);
  const ops = list.map((raw, at): SceneArrangeOp => {
    const w = `ops[${at}]`;
    const o = readItemArgs(raw, w, ['op', ...OP_KEYS]);
    const op = o.op;
    if (typeof op !== 'string' || !(SCENE_ARRANGE_OP_NAMES as readonly string[]).includes(op)) {
      throw new ActionInputError(`${w}: op 는 ${SCENE_ARRANGE_OP_NAMES.join('·')} 중 하나여야 합니다.`);
    }
    const n = op as SceneArrangeOpName;
    const needs = OP_NEEDS[n];
    const optional = OP_OPTIONAL[n] ?? [];
    for (const k of OP_KEYS) {
      if (needs.includes(k) && o[k] === undefined) throw new ActionInputError(`${w}: op '${n}' 에는 ${k} 가 필요합니다.`);
      if (!needs.includes(k) && !optional.includes(k) && o[k] !== undefined) {
        throw new ActionInputError(`${w}: op '${n}' 에는 ${k} 를 쓰지 않습니다.`);
      }
    }
    const str = (k: OpKey) => itemString(o, k, w, SCENE_NAME_MAX_LENGTH, { nonEmpty: true });
    switch (n) {
      case 'add':
        return { op: n, name: str('name') as string };
      case 'duplicate': {
        const newName = str('new_name');
        return { op: n, name: str('name') as string, ...(newName !== undefined ? { newName } : {}) };
      }
      case 'move': {
        const before = str('before');
        const to = o.to;
        if (to !== undefined && to !== 'first' && to !== 'last') {
          throw new ActionInputError(`${w}: to 는 'first' 또는 'last' 여야 합니다.`);
        }
        if ((before === undefined) === (to === undefined)) {
          throw new ActionInputError(`${w}: op 'move' 에는 before(그 씬 바로 앞으로) 또는 to(first·last) 중 하나만 씁니다.`);
        }
        return { op: n, name: str('name') as string, ...(before !== undefined ? { before } : { to: to as 'first' | 'last' }) };
      }
      default:
        return { op: n };
    }
  });
  return { type, listRevision, ops };
}

// ── 2. 이름 목록 사본에 돌려 보기 ──

/** 결과·미리보기·확인 창에 싣는 연산 한 줄 */
export interface SceneArrangeOpView {
  at: number;
  op: SceneArrangeOpName;
  /** add = 새 씬 이름, duplicate = 원본, move = 옮길 씬 */
  name?: string;
  /** duplicate 의 새 이름 */
  new_name?: string;
  before?: string;
  to?: 'first' | 'last';
  /** move: 옮기기 전 자리(0부터) */
  from_index?: number;
  /** 연산 뒤 그 씬의 자리(0부터 — add·duplicate·move) */
  index?: number;
  /** sort_by_name: 자리가 바뀐 씬 수 */
  moved?: number;
  changed: boolean;
}

interface ArrangePlan {
  session: AgentSessionView;
  type: 'scene' | 'inpaint';
  listRevision: string;
  steps: AgentArrangeStep[];
  views: SceneArrangeOpView[];
  /** 새로 생길 씬 이름(적힌 순서) — 미리보기 */
  createdNames: string[];
  finalOrder: string[];
  changed: boolean;
  /** 실행 뒤 실행기가 돌려준 새 씬(결과의 revision) */
  created?: readonly AgentSceneView[];
}

export const ADD_INPAINT_REASON =
  "빈 씬 추가는 생성 씬(type 'scene')만 됩니다 — 변형 씬은 작업 종류·이미지·프롬프트 구성을 정해야 해서 이 도구로 새로 만들지 않습니다(SDStudio 화면에서 만드세요).";

export function folderClashReason(name: string, other: string): string {
  return `같은 종류에 「${other}」 씬이 있습니다 — 대소문자·끝의 점/공백만 다른 이름은 같은 이미지 폴더 이름이 되므로(Windows·공용 저장소) 쓰지 않습니다. 다른 이름을 쓰세요.`;
}

/** 새 씬 이름 검사 — 화면 「씬 추가」와 같은 validateName + 폴더 이름 충돌. 통과면 null. */
export function newSceneNameProblem(name: string, order: readonly string[]): string | null {
  if (name.length > SCENE_NAME_MAX_LENGTH) return `이름은 ${SCENE_NAME_MAX_LENGTH}자 이하여야 합니다.`;
  const p = validateName(name, { kind: 'scene', pathSafe: true, existing: (n) => order.includes(n) });
  if (p) return p;
  const clash = order.find((n) => sameSceneFolderName(n, name));
  return clash !== undefined ? folderClashReason(name, clash) : null;
}

function notFound(session: AgentSessionView, type: 'scene' | 'inpaint', name: string): string {
  return `「${name}」 ${sceneKindWord(type)} 씬이 (그 연산 직전의) 목록에 없습니다(프로젝트 ${session.name}). scene_list 로 이름을 확인하세요.`;
}

const sameOrder = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

export function prepareSceneArrange(session: AgentSessionView, input: SceneArrangeInput): Prepared<ArrangePlan> {
  const type = input.type;
  const map = type === 'scene' ? session.scenes : session.inpaints;
  const current = sceneListRevisionOfSession(session, type);
  const bad = listRevisionProblem(input.listRevision, current);
  if (bad) {
    return { ok: false, result: refusal(ALL_OR_NOTHING_HEAD, [{ item: `${sceneKindWord(type)} 씬 목록`, reason: bad }]) };
  }
  let order: string[] = Array.from(map.keys());
  let steps: AgentArrangeStep[] = [];
  let views: SceneArrangeOpView[] = [];
  let createdNames: string[] = [];
  const fail = (at: number, op: SceneArrangeOp, reason: string): Prepared<ArrangePlan> => ({
    ok: false,
    result: refusal(ALL_OR_NOTHING_HEAD, [{ item: `ops[${at}](${at + 1}번째 연산) ${op.op}`, reason }]),
  });
  for (let at = 0; at < input.ops.length; at++) {
    const op = input.ops[at];
    if (op.op === 'add') {
      if (type !== 'scene') return fail(at, op, ADD_INPAINT_REASON);
      // 화면의 여러 줄 입력(splitNameLines)과 같이 앞뒤 공백을 지운 이름
      const name = op.name.trim();
      const problem = newSceneNameProblem(name, order);
      if (problem) return fail(at, op, problem);
      order = order.concat([name]);
      steps = steps.concat([{ kind: 'add', name }]);
      createdNames = createdNames.concat([name]);
      views = views.concat([{ at, op: 'add', name, index: order.length - 1, changed: true }]);
    } else if (op.op === 'duplicate') {
      if (!order.includes(op.name)) return fail(at, op, notFound(session, type, op.name));
      // 새 이름: 주면 그 이름(앞뒤 공백 제거), 없으면 화면 「복제」와 같은 규칙(같은 종류 안 겹침)
      const name = op.newName !== undefined ? op.newName.trim() : suggestFolderCopyName(op.name, (n) => order.includes(n));
      const problem = newSceneNameProblem(name, order);
      if (problem) return fail(at, op, op.newName !== undefined ? problem : `자동으로 정한 새 이름 「${name}」: ${problem} new_name 으로 이름을 정해 주세요.`);
      order = order.concat([name]);
      steps = steps.concat([{ kind: 'duplicate', from: op.name, name }]);
      createdNames = createdNames.concat([name]);
      views = views.concat([{ at, op: 'duplicate', name: op.name, new_name: name, index: order.length - 1, changed: true }]);
    } else if (op.op === 'move') {
      if (!order.includes(op.name)) return fail(at, op, notFound(session, type, op.name));
      const rest = order.filter((n) => n !== op.name);
      let index: number;
      if (op.before !== undefined) {
        if (op.before === op.name) return fail(at, op, '자기 자신의 앞으로는 옮길 수 없습니다 — before 에는 다른 씬 이름을 쓰세요.');
        if (!order.includes(op.before)) return fail(at, op, notFound(session, type, op.before));
        index = rest.indexOf(op.before);
      } else {
        // 맨 앞 = 0, 맨 뒤 = 그 종류 목록 끝(화면 「해당 씬 맨 뒤로」 — 목록 길이 − 1, 뺀 뒤의 끝과 같음)
        index = op.to === 'first' ? 0 : rest.length;
      }
      const fromIndex = order.indexOf(op.name);
      const next = movedOrder(order, op.name, index);
      const changed = !sameOrder(order, next);
      order = next;
      steps = steps.concat([{ kind: 'move', name: op.name, index }]);
      views = views.concat([
        {
          at,
          op: 'move',
          name: op.name,
          ...(op.before !== undefined ? { before: op.before } : { to: op.to }),
          from_index: fromIndex,
          index: order.indexOf(op.name),
          changed,
        },
      ]);
    } else {
      // 화면 대량 작업 「씬 이름순 정렬」을 그 종류 전체에 — 같은 이동 목록을 같은 뜻(movedOrder = Session.moveScene)으로
      let objs = order.map((name) => ({ name }));
      for (const m of nameSortMoves(objs, objs)) objs = movedOrder(objs, m.scene, m.index);
      const next = objs.map((o) => o.name);
      const moved = next.filter((n, i) => order[i] !== n).length;
      const changed = moved > 0;
      order = next;
      steps = steps.concat([{ kind: 'sort' }]);
      views = views.concat([{ at, op: 'sort_by_name', moved, changed }]);
    }
  }
  const changed = views.some((v) => v.changed);
  return {
    ok: true,
    plan: { session, type, listRevision: current, steps, views, createdNames, finalOrder: order, changed },
    // 새 씬 이름은 프롬프트가 아니다 — 작성 방식 검사 대상 없음
    edits: [],
    fingerprint: JSON.stringify([current, steps, order]),
  };
}

// ── 3. 실행·결과 ──

function changedCountOf(plan: ArrangePlan): number {
  return plan.views.filter((v) => v.changed).length;
}

/** 이름표에 쓰는 「실제로 바뀐 연산」(하나면 그 연산이 이름표에 — A4 파트 5 다듬기) */
function labelOpsOf(plan: ArrangePlan): AgentArrangeLabelOp[] {
  return plan.views
    .filter((v) => v.changed)
    .map((v): AgentArrangeLabelOp => {
      switch (v.op) {
        case 'add':
          return { op: 'add', name: v.name ?? '' };
        case 'duplicate':
          return { op: 'duplicate', name: v.name ?? '', newName: v.new_name ?? '' };
        case 'move':
          return { op: 'move', name: v.name ?? '' };
        default:
          return { op: 'sort_by_name' };
      }
    });
}

function labelOf(deps: AgentReadDeps, plan: ArrangePlan): string {
  return deps.writer ? deps.writer.undoLabels.sceneArrange(sceneKindWord(plan.type), labelOpsOf(plan)) : '';
}

function applyArrangePlan(deps: AgentReadDeps, plan: ArrangePlan): void {
  const writer = deps.writer;
  if (!writer) return;
  plan.created = writer.arrangeScenes(plan.session, plan.type, plan.steps, labelOf(deps, plan));
}

function previewSceneArrange(plan: ArrangePlan): AgentToolResult {
  return sizedPreview({
    ok: true,
    preview: true,
    note: PREVIEW_NOTE,
    project: plan.session.name,
    type: plan.type,
    changedCount: changedCountOf(plan),
    ops: plan.views,
    created: plan.createdNames,
    total: plan.finalOrder.length,
    listRevision: plan.listRevision,
  });
}

function reportSceneArrange(deps: AgentReadDeps, plan: ArrangePlan, extra: { savedNow: boolean }): AgentToolResult {
  const count = plan.changed ? changedCountOf(plan) : 0;
  const created = (plan.created ?? []).map((sc) => ({ name: sc.name, revision: revisionOfScene(plan.session, sc) }));
  const base = {
    ok: true,
    project: plan.session.name,
    type: plan.type,
    changedCount: count,
    created,
    total: (plan.type === 'scene' ? plan.session.scenes : plan.session.inpaints).size,
    listRevision: sceneListRevisionOfSession(plan.session, plan.type),
    undo:
      plan.changed && deps.writer
        ? { label: labelOf(deps, plan), note: UNDO_HINT + ' 추가·복제한 씬은 되돌리면 휴지통으로 갑니다.' }
        : { label: null, note: '바뀐 것이 없어 되돌리기 기록도 없습니다.' },
    ...(extra.savedNow ? { savedNow: true } : {}),
  };
  return sizedResult({ ...base, ops: plan.views }, () => ({ ...base, ops: plan.views.map(({ at, op, changed }) => ({ at, op, changed })) }));
}

function steps(ctx: ActionContext<AgentReadDeps>, input: SceneArrangeInput) {
  const session = requireWriteSession(ctx.deps);
  return {
    session,
    prepare: () => prepareSceneArrange(session, input),
    preview: (plan: ArrangePlan) => previewSceneArrange(plan),
    apply: (plan: ArrangePlan) => applyArrangePlan(ctx.deps, plan),
    report: (plan: ArrangePlan, _style: unknown, extra: { savedNow: boolean }) => reportSceneArrange(ctx.deps, plan, extra),
    hasChanges: (plan: ArrangePlan) => plan.changed,
    // 추가·복제·순서는 열린 편집 창의 씬을 바꾸지 않는다(머리 주석) — 대상 씬 없음
    targets: () => ({ scenes: [] as AgentSceneRef[], workflow: false }),
    activity: (plan: ArrangePlan) => ({
      tool: 'scene_arrange' as const,
      label: labelOf(ctx.deps, plan),
      changedCount: changedCountOf(plan),
      targets: plan.createdNames.length > 0 ? plan.createdNames : plan.views.filter((v) => v.changed && v.name).map((v) => v.name as string),
    }),
  };
}

// ── 4. 행동 정의 ──

const NAME_PROP = (description: string) => ({ type: 'string', minLength: 1, maxLength: SCENE_NAME_MAX_LENGTH, description });

export const SCENE_ARRANGE_DESCRIPTION =
  "열린 프로젝트의 씬 목록 하나(type — 생성 씬 'scene' 또는 변형 씬 'inpaint')의 구성을 바꿉니다: 빈 씬 추가(생성 씬만), 씬 복제, 순서 바꾸기, 이름순 정렬. SDStudio 화면의 「씬 추가」·「해당 씬 복제」·「해당 씬 맨 위로/맨 뒤로」·끌어 옮기기·대량 작업 「씬 이름순 정렬」과 같은 규칙입니다. 먼저 scene_list 로 그 종류의 목록을 읽어 listRevision 을 받고 list_revision 에 그대로 넣으세요(복제할 씬의 revision 은 필요 없습니다). " +
  'ops 는 적힌 순서대로 적용되고, 뒤 연산은 앞 연산이 끝난 뒤의 목록을 봅니다(예: 앞에서 추가한 씬을 뒤 연산에서 옮기거나 복제할 수 있음). 연산 하나라도 안 되면(없는 씬·이미 있는 이름·이름 규칙 위반 등) 아무것도 바꾸지 않고 몇 번째 연산이 왜 안 되는지 답합니다(전부 아니면 전무). ' +
  "연산: add = name 이름의 빈 생성 씬을 목록 맨 끝에(화면의 「씬 추가」와 같은 처음 값 — 프로젝트의 새 씬 기본 해상도, 빈 조각 하나) / duplicate = name 씬을 복제해 목록 맨 끝에(새 이름은 new_name, 없으면 화면과 같이 「name 복사본」·「name 복사본 (2)」… — 프롬프트·해상도 등 설정을 베끼고 이미지 파일은 베끼지 않음) / move = name 씬을 before 씬 바로 앞으로, 또는 to 'first'(맨 앞)·'last'(맨 뒤) / sort_by_name = 그 종류의 씬 전체를 이름순으로. " +
  '씬 이름은 이미지 폴더 이름이 됩니다 — 쓸 수 없는 글자(< > : " / \\ | ? * 와 제어 문자)·점으로 시작·시스템 예약 이름·같은 종류에 이미 있는 이름(대소문자·끝의 점/공백만 다른 이름 포함)은 거부합니다. 씬을 지우는 일은 이 도구로 못 합니다. 이름 바꾸기는 scene_rename, 새 씬의 프롬프트는 결과의 created[].revision 으로 scene_edit·combo_edit 에서 고치세요. 한 호출 = SDStudio 의 되돌리기 한 번(추가·복제한 씬은 되돌리면 휴지통으로 갑니다). 결과에는 새 listRevision 도 옵니다. ' +
  WRITE_TOOL_COMMON_NOTE;

export const SCENE_ARRANGE_DEF: ActionDef<SceneArrangeInput, AgentToolResult, AgentReadDeps> = {
  name: 'scene_arrange',
  title: '씬 구성 편집',
  description: SCENE_ARRANGE_DESCRIPTION,
  kind: 'edit',
  inputSchema: {
    type: 'object',
    properties: {
      type: {
        type: 'string',
        enum: ['scene', 'inpaint'],
        description: "'scene' = 이미지생성 씬 목록, 'inpaint' = 이미지변형 씬 목록(빈 씬 추가는 안 됨). 기본 'scene'.",
      },
      list_revision: {
        type: 'string',
        minLength: 1,
        maxLength: REVISION_MAX_LENGTH,
        description: '그 종류의 씬 목록을 scene_list 로 읽을 때 받은 listRevision.',
      },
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
              enum: [...SCENE_ARRANGE_OP_NAMES],
              description: "add(name) / duplicate(name, new_name 선택) / move(name, before 또는 to) / sort_by_name().",
            },
            name: NAME_PROP('add: 새 씬 이름 / duplicate: 복제할 씬 / move: 옮길 씬(그 연산 직전 목록의 이름 그대로).'),
            new_name: NAME_PROP('duplicate: 복제본의 이름(없으면 「name 복사본」 규칙).'),
            before: NAME_PROP('move: 이 씬의 바로 앞으로 옮깁니다(to 와 함께 쓰지 않음).'),
            to: { type: 'string', enum: ['first', 'last'], description: "move: 'first' = 맨 앞, 'last' = 맨 뒤(before 와 함께 쓰지 않음)." },
          },
          required: ['op'],
          additionalProperties: false,
        },
      },
    },
    required: ['list_revision', 'ops'],
    additionalProperties: false,
  },
  parse: parseSceneArrange,
  humanConfirm: false,
  recovery: 'undo',
  // 열린 편집 창과 부딪히지 않는다(머리 주석) — 대상 씬 없음
  targetScenes: (): readonly AgentSceneRef[] => [],
  available: writerAvailable,
  describe: (input) => `${sceneKindWord(input.type)} 씬 목록 구성 편집 ${input.ops.length}개 연산`,
  run: (input, ctx) => executeWrite(ctx, steps(ctx, input), false),
  preview: (input, ctx) => executeWrite(ctx, steps(ctx, input), true),
};
