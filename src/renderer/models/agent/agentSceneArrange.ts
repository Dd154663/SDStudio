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
// · 새 씬 이름은 프롬프트가 아니라 작성 방식 검사 대상이 아니다. 검사 대상은 add 의 처음 내용(columns)뿐이다(아래).
// · add 의 처음 내용(묶음 3 파트 3-9): columns = 열마다 조각 글 목록. 주면 그 열·조각으로 시작하고(조각의 처음 값은 조합 에디터의
//   열 추가·조각 추가와 같다 — sceneArrange.newGenerationSceneJSONWithColumns), 없으면 화면 「씬 추가」와 같은 빈 조각 하나.
//   빈 글이 아닌 조각 글은 다른 쓰기 도구와 같은 작성 방식 검사를 거친다(edits). 씬 네거티브·캐릭터 프롬프트·조각 이름·켬끔은
//   받지 않는다 — 결과의 created[].revision 으로 scene_edit·combo_edit 를 이어 부른다. 해상도는 이 도구가 정하지 않는다.
// · 되돌리기: 실행기 arrangeScenes 한 번 = 바깥 묶음 하나(recordSceneOrder + recordScenesCreated) = 1항목. 추가·복제한 씬의 되돌림 = 휴지통행.
// · 배열 변경 메서드를 쓰지 않는다(소스 검사) — 사본은 concat·filter·slice 로만.
// · add_from_template(묶음 3 파트 3-8) = 사람의 씬 템플릿 「프로젝트로 복사」(TemplateService.importSceneTemplate)와 같은 씬 복사·같은 번호 규칙
//   (sceneArrange.numberedSceneName — 「이름_1」부터). 생성 씬만, 템플릿 순서로 맨 끝에, 덮어쓰기 없음(on_conflict = number | skip).
//   템플릿 불러오기(비동기, 앱 쪽 실행기 sceneTemplateScenes)는 executeWrite **앞에서** 끝내고, 넣기는 같은 호출의 다른 연산과 함께
//   동기 구간에서(되돌리기 1항목 — 넣은 씬의 되돌림 = 휴지통행). 같은 이름 판정은 화면(정확히 같은 이름)보다 엄격하게 대소문자·끝의 점/공백만
//   다른 이름도 겹침으로 본다(sameSceneFolderName). 템플릿 하나의 씬 수에는 따로 상한이 없다 — 결과는 공용 크기 상한(sizedResult·sizedPreview)을 따른다.
// · order = 그 종류 씬 이름 전부를 새 순서로(정확히 한 번씩 — 앞 연산 뒤의 목록 기준, 앞에서 add 한 씬 포함). 빠짐·모름·겹침이 하나라도 있으면
//   전부 거부(project_folder 의 order 와 같은 규칙·말투 — sceneOrderProblem). 지금 순서와 같으면 바뀐 것 없음. 실행기는 같은 묶음의
//   recordSceneOrder 안에서 Session.reorderScenes 한 번.

import { suggestFolderCopyName } from '../copyName';
import { validateName } from '../nameRules';
import { movedOrder, nameSortMoves, numberedSceneName, sameSceneFolderName } from '../sceneArrange';
import { ActionInputError, readArgs } from './agentActions';
import type { ActionContext, ActionDef, AgentSceneRef } from './agentActions';
import type { AgentToolResult } from './agentEndpoint';
import { revisionOfScene, sceneListRevisionOfSession } from './agentRevision';
import { PROJECT_NAME_MAX_LENGTH, SCENE_NAME_MAX_LENGTH } from './agentToolDefs';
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
  styleReport,
  WRITE_EDITS_MAX,
  WRITE_TEXT_MAX_LENGTH,
  writerAvailable,
} from './agentWriteShared';
import type { AgentArrangeLabelOp, AgentArrangeStep, AgentSceneTemplateScenes, Prepared } from './agentWriteShared';
import type { AgentReadDeps, AgentSceneView, AgentSessionView } from './agentReadTools';
import type { PromptFieldEdit, PromptStyleCheckResult } from './promptStyleCheck';

export const SCENE_ARRANGE_OP_NAMES = ['add', 'duplicate', 'move', 'sort_by_name', 'add_from_template', 'order'] as const;
export type SceneArrangeOpName = (typeof SCENE_ARRANGE_OP_NAMES)[number];

export type SceneArrangeOp =
  | { op: 'add'; name: string; columns?: string[][] }
  | { op: 'duplicate'; name: string; newName?: string }
  | { op: 'move'; name: string; before?: string; to?: 'first' | 'last' }
  | { op: 'sort_by_name' }
  | { op: 'add_from_template'; template: string; onConflict: 'number' | 'skip' }
  | { op: 'order'; names: string[] };

export interface SceneArrangeInput {
  type: 'scene' | 'inpaint';
  listRevision: string;
  ops: SceneArrangeOp[];
}

type OpKey = 'name' | 'new_name' | 'before' | 'to' | 'template' | 'on_conflict' | 'columns' | 'names';
const OP_KEYS: readonly OpKey[] = ['name', 'new_name', 'before', 'to', 'template', 'on_conflict', 'columns', 'names'];
const OP_NEEDS: Readonly<Record<SceneArrangeOpName, readonly OpKey[]>> = {
  add: ['name'],
  duplicate: ['name'],
  move: ['name'],
  sort_by_name: [],
  add_from_template: ['template'],
  order: ['names'],
};
const OP_OPTIONAL: Readonly<Partial<Record<SceneArrangeOpName, readonly OpKey[]>>> = {
  add: ['columns'],
  duplicate: ['new_name'],
  move: ['before', 'to'],
  add_from_template: ['on_conflict'],
};

export const FROM_TEMPLATE_INPAINT_REASON =
  "add_from_template 은 생성 씬(type 'scene')만 됩니다 — 씬 템플릿의 생성 씬을 생성 씬 목록에 넣습니다(변형 씬은 불러오지 않음).";

/** add 의 columns: 한 씬의 열 수 상한 */
export const ADD_COLUMNS_MAX = 20;
/** add 의 columns: 한 열의 조각 수 상한 */
export const ADD_COLUMN_PIECES_MAX = 50;
/** 한 호출의 add 들이 새로 만드는 조각 수의 상한(처음 내용의 합) */
export const ADD_PIECES_PER_CALL_MAX = 500;
/** order 의 names 상한(그 종류 씬 이름 전부) */
export const ORDER_NAMES_MAX = 2000;
/** order 의 사유 글에 싣는 이름 수(빠진 것·모르는 것·겹친 것 각각) */
const ORDER_PROBLEM_SHOW = 10;

// ── 1. 입력 검증 ──

/** add 의 columns — 열마다 조각 글 목록(빈 열·빈 목록은 받지 않는다. 빈 글 조각은 받는다 — 화면의 조각 추가와 같은 처음 값) */
function parseAddColumns(raw: unknown, w: string): string[][] {
  const shape = '열마다 조각 글 목록이어야 합니다 — 예: [["첫 열의 글"], ["둘째 열 조각 1", "둘째 열 조각 2"]]';
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new ActionInputError(`${w}: columns 는 ${shape}. 빈 씬을 만들려면 columns 를 빼세요.`);
  }
  if (raw.length > ADD_COLUMNS_MAX) throw new ActionInputError(`${w}: columns 는 열 ${ADD_COLUMNS_MAX}개까지입니다.`);
  return raw.map((column: unknown, c: number) => {
    if (!Array.isArray(column) || column.length === 0) {
      throw new ActionInputError(`${w}: columns[${c}] 는 조각 글이 하나 이상 든 배열이어야 합니다(빈 열은 만들지 않습니다) — columns 는 ${shape}.`);
    }
    if (column.length > ADD_COLUMN_PIECES_MAX) {
      throw new ActionInputError(`${w}: columns[${c}] 는 조각 ${ADD_COLUMN_PIECES_MAX}개까지입니다.`);
    }
    return column.map((text: unknown, r: number) => {
      if (typeof text !== 'string' || text.length > WRITE_TEXT_MAX_LENGTH) {
        throw new ActionInputError(`${w}: columns[${c}][${r}] 는 ${WRITE_TEXT_MAX_LENGTH}자 이하의 문자열이어야 합니다.`);
      }
      return text;
    });
  });
}

/** order 의 names — 이름 글 목록(1~ORDER_NAMES_MAX개). 빠짐·모름·겹침은 준비 단계가 그 연산 직전 목록과 대조한다. */
function parseOrderNames(raw: unknown, w: string): string[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new ActionInputError(`${w}: names 는 그 종류 씬 이름 전부를 새 순서로 든 배열이어야 합니다(scene_list 의 순서를 고쳐서 넣으세요).`);
  }
  if (raw.length > ORDER_NAMES_MAX) throw new ActionInputError(`${w}: names 는 ${ORDER_NAMES_MAX}개까지입니다.`);
  return raw.map((n: unknown, i: number) => {
    if (typeof n !== 'string' || n.length === 0 || n.length > SCENE_NAME_MAX_LENGTH) {
      throw new ActionInputError(`${w}: names[${i}] 는 ${SCENE_NAME_MAX_LENGTH}자 이하의 비어 있지 않은 문자열이어야 합니다.`);
    }
    return n;
  });
}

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
      case 'add': {
        const columns = o.columns !== undefined ? parseAddColumns(o.columns, w) : undefined;
        return { op: n, name: str('name') as string, ...(columns !== undefined ? { columns } : {}) };
      }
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
      case 'add_from_template': {
        if (type !== 'scene') throw new ActionInputError(`${w}: ${FROM_TEMPLATE_INPAINT_REASON}`);
        const template = itemString(o, 'template', w, PROJECT_NAME_MAX_LENGTH, { nonEmpty: true }) as string;
        const onConflict = o.on_conflict;
        if (onConflict !== undefined && onConflict !== 'number' && onConflict !== 'skip') {
          throw new ActionInputError(`${w}: on_conflict 는 'number'(기본 — 「이름_1」처럼 번호를 붙임) 또는 'skip'(같은 이름은 넣지 않음)이어야 합니다.`);
        }
        return { op: n, template, onConflict: (onConflict ?? 'number') as 'number' | 'skip' };
      }
      case 'order':
        return { op: n, names: parseOrderNames(o.names, w) };
      default:
        return { op: n };
    }
  });
  const newPieces = ops.reduce((n, op) => n + (op.op === 'add' && op.columns ? op.columns.reduce((m, col) => m + col.length, 0) : 0), 0);
  if (newPieces > ADD_PIECES_PER_CALL_MAX) {
    throw new ActionInputError(`한 호출에 처음 내용으로 만드는 조각은 ${ADD_PIECES_PER_CALL_MAX}개까지입니다(지금 ${newPieces}개). 나눠서 부르세요.`);
  }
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
  /** add 에 처음 내용(columns)을 줬을 때: 열 수 */
  columns?: number;
  /** add 에 처음 내용(columns)을 줬을 때: 조각 수(모든 열의 합) */
  pieces?: number;
  /** move: 옮기기 전 자리(0부터) */
  from_index?: number;
  /** 연산 뒤 그 씬의 자리(0부터 — add·duplicate·move) */
  index?: number;
  /** sort_by_name·order: 자리가 바뀐 씬 수 */
  moved?: number;
  /** add_from_template: 씬 템플릿 이름 */
  template?: string;
  /** add_from_template: 넣은 씬(넣은 이름, 템플릿 순서) */
  added?: string[];
  /** add_from_template: 번호가 붙어 이름이 바뀐 씬(from = 템플릿 안 이름, to = 넣은 이름) */
  renamed?: { from: string; to: string }[];
  /** add_from_template: 같은 이름이 있어 넣지 않은 씬(on_conflict skip) */
  skipped?: string[];
  /** add_from_template: 템플릿 안에서 읽지 못해 뺀 씬 수(사람 경로도 건너뜀) — 0 이면 없음 */
  unreadable?: number;
  changed: boolean;
}

/** 불러 둔 씬 템플릿(이름 → 앱 쪽 불러오기 결과 중 성공한 것) */
export type LoadedSceneTemplates = ReadonlyMap<string, Extract<AgentSceneTemplateScenes, { ok: true }>>;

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
  /** add 의 처음 내용에 글이 있어 작성 방식 검사를 받았는가(결과에 styleCheck 를 싣는 조건) */
  hasText: boolean;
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

const listed = (list: readonly string[]) => {
  const shown = list.slice(0, ORDER_PROBLEM_SHOW).map((n) => `「${n}」`).join(', ');
  return list.length > ORDER_PROBLEM_SHOW ? `${shown} 외 ${list.length - ORDER_PROBLEM_SHOW}개` : shown;
};

/**
 * order 의 names 가 그 종류 씬 이름 전부의 순열인가(project_folder 의 folderOrderProblem 과 같은 규칙·말투). 통과면 null.
 * 사유에는 겹친 것·모르는 것·빠진 것을 각각 앞 10개까지 싣는다.
 */
export function sceneOrderProblem(names: readonly string[], current: readonly string[], kindWord: string): string | null {
  const dup = Array.from(new Set(names.filter((n, i) => names.indexOf(n) !== i)));
  const unknown = names.filter((n) => !current.includes(n));
  const missing = current.filter((n) => !names.includes(n));
  if (dup.length === 0 && unknown.length === 0 && missing.length === 0) return null;
  const parts = [
    ...(dup.length > 0 ? [`두 번 넣은 이름: ${listed(dup)}`] : []),
    ...(unknown.length > 0 ? [`없는 이름: ${listed(unknown)}`] : []),
    ...(missing.length > 0 ? [`빠진 이름: ${listed(missing)}`] : []),
  ];
  return `names 는 ${kindWord} 씬 이름 전부(같은 호출에서 앞서 더한 씬 포함)를 한 번씩 넣은 순서여야 합니다 — ${parts.join(' / ')}. scene_list 의 순서를 고쳐서 넣으세요.`;
}

export function prepareSceneArrange(
  session: AgentSessionView,
  input: SceneArrangeInput,
  templates: LoadedSceneTemplates = new Map(),
): Prepared<ArrangePlan> {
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
  let edits: PromptFieldEdit[] = [];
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
      const columns = op.columns;
      steps = steps.concat([{ kind: 'add', name, ...(columns ? { columns } : {}) }]);
      createdNames = createdNames.concat([name]);
      if (columns) {
        // 처음 내용의 글(빈 글 제외)은 작성 방식 검사 대상 — 다른 쓰기 도구의 새 조각과 같은 꼴
        edits = edits.concat(
          columns.flatMap((column, c) =>
            column
              .map((text, r) => ({ field: `${name}:새 조각(ops[${at}] 열 ${c}·조각 ${r})`, before: '', after: text }))
              .filter((e) => e.after !== ''),
          ),
        );
      }
      views = views.concat([
        {
          at,
          op: 'add',
          name,
          ...(columns ? { columns: columns.length, pieces: columns.reduce((n, column) => n + column.length, 0) } : {}),
          index: order.length - 1,
          changed: true,
        },
      ]);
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
    } else if (op.op === 'add_from_template') {
      if (type !== 'scene') return fail(at, op, FROM_TEMPLATE_INPAINT_REASON);
      if (op.template === session.name) return fail(at, op, templateRefusalText({ ok: false, refusal: 'self' }));
      const tpl = templates.get(op.template);
      if (!tpl) return fail(at, op, templateRefusalText({ ok: false, refusal: 'load-failed' }));
      // 같은 이름 = 정확히 같거나 대소문자·끝의 점/공백만 다름(화면보다 엄격 — 같은 이미지 폴더가 되므로)
      const taken = (n: string) => order.includes(n) || order.some((o) => sameSceneFolderName(o, n));
      let added: string[] = [];
      let renamed: { from: string; to: string }[] = [];
      let skipped: string[] = [];
      for (const sc of tpl.scenes) {
        const clash = taken(sc.name);
        if (clash && op.onConflict === 'skip') {
          skipped = skipped.concat([sc.name]);
          continue;
        }
        // 화면 「프로젝트로 복사」와 같은 번호 규칙(「이름_1」부터 빈 번호)
        const name = clash ? numberedSceneName(sc.name, taken) : sc.name;
        const problem = newSceneNameProblem(name, order);
        if (problem) return fail(at, op, `씬 템플릿 「${op.template}」의 씬 「${sc.name}」${name !== sc.name ? `(새 이름 「${name}」)` : ''}: ${problem}`);
        order = order.concat([name]);
        steps = steps.concat([{ kind: 'import', template: op.template, from: sc.name, name, make: sc.make }]);
        createdNames = createdNames.concat([name]);
        added = added.concat([name]);
        if (name !== sc.name) renamed = renamed.concat([{ from: sc.name, to: name }]);
      }
      views = views.concat([
        {
          at,
          op: 'add_from_template',
          template: op.template,
          added,
          renamed,
          skipped,
          ...(tpl.unreadable > 0 ? { unreadable: tpl.unreadable } : {}),
          changed: added.length > 0,
        },
      ]);
    } else if (op.op === 'order') {
      const problem = sceneOrderProblem(op.names, order, sceneKindWord(type));
      if (problem) return fail(at, op, problem);
      const next = op.names.slice();
      const moved = next.filter((n, i) => order[i] !== n).length;
      const changed = moved > 0;
      order = next;
      steps = steps.concat([{ kind: 'order', names: next }]);
      views = views.concat([{ at, op: 'order', moved, changed }]);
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
    plan: { session, type, listRevision: current, steps, views, createdNames, finalOrder: order, changed, hasText: edits.length > 0 },
    // 새 씬 이름은 프롬프트가 아니다 — 작성 방식 검사 대상은 add 의 처음 내용(columns)뿐
    edits,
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
        case 'add_from_template':
          return { op: 'add_from_template', template: v.template ?? '', count: (v.added ?? []).length };
        case 'order':
          return { op: 'order' };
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

function previewSceneArrange(plan: ArrangePlan, style: PromptStyleCheckResult): AgentToolResult {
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
    ...(plan.hasText ? { styleCheck: styleReport(style, 'preview') } : {}),
  });
}

function reportSceneArrange(
  deps: AgentReadDeps,
  plan: ArrangePlan,
  style: PromptStyleCheckResult,
  extra: { savedNow: boolean },
): AgentToolResult {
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
    ...(plan.hasText ? { styleCheck: styleReport(style) } : {}),
    ...(extra.savedNow ? { savedNow: true } : {}),
  };
  return sizedResult({ ...base, ops: plan.views }, () => ({
    ...base,
    ops: plan.views.map(({ at, op, changed, template, added, renamed, skipped }) => ({
      at,
      op,
      changed,
      ...(template !== undefined
        ? { template, addedCount: (added ?? []).length, renamedCount: (renamed ?? []).length, skippedCount: (skipped ?? []).length }
        : {}),
    })),
  }));
}

/** 씬 템플릿을 불러오지 못한 사유(아무것도 바꾸지 않음) */
export function templateRefusalText(r: Extract<AgentSceneTemplateScenes, { ok: false }>): string {
  const d = r.detail ? `(${r.detail})` : '';
  switch (r.refusal) {
    case 'not-template':
      return '씬 템플릿으로 지정된 프로젝트가 아닙니다 — project_list 의 씬 템플릿 표시를 확인하세요.';
    case 'self':
      return '지금 열린 프로젝트 자신은 불러올 수 없습니다.';
    case 'other-window':
      return '그 씬 템플릿이 다른 SDStudio 창에 열려 있어 불러오지 않았습니다 — 그 창에서 닫은 뒤 다시 부르세요.';
    case 'unavailable':
      return `씬 템플릿 지정 목록을 읽지 못했습니다${d}.`;
    case 'empty':
      return `불러올 생성 씬이 없습니다${d}(변형 씬은 불러오지 않습니다).`;
    default:
      return `씬 템플릿을 불러오지 못했습니다${d}.`;
  }
}

type TemplateLoad = { ok: true; templates: LoadedSceneTemplates } | { ok: false; result: AgentToolResult };

/**
 * add_from_template 의 씬 템플릿을 executeWrite 앞에서 불러 둔다(비동기 — 넣기는 동기 구간에서). 아무것도 쓰지 않는다.
 * 하나라도 못 불러오면 전부 거부(사유를 템플릿마다).
 */
async function loadTemplates(ctx: ActionContext<AgentReadDeps>, input: SceneArrangeInput): Promise<TemplateLoad> {
  let names: string[] = [];
  for (const op of input.ops) if (op.op === 'add_from_template' && !names.includes(op.template)) names = names.concat([op.template]);
  if (names.length === 0) return { ok: true, templates: new Map() };
  const session = requireWriteSession(ctx.deps);
  const writer = ctx.deps.writer;
  if (!writer?.sceneTemplateScenes) {
    return { ok: false, result: refusal(ALL_OR_NOTHING_HEAD, [{ item: 'add_from_template', reason: '이 SDStudio 에서는 씬 템플릿 불러오기를 쓸 수 없습니다.' }]) };
  }
  let problems: { item: string; reason: string }[] = [];
  let loaded: [string, Extract<AgentSceneTemplateScenes, { ok: true }>][] = [];
  for (const name of names) {
    let r: AgentSceneTemplateScenes;
    try {
      r = await writer.sceneTemplateScenes(name, session);
    } catch (e) {
      r = { ok: false, refusal: 'load-failed', detail: e instanceof Error && e.message ? e.message : String(e) };
    }
    if (r.ok) loaded = loaded.concat([[name, r]]);
    else problems = problems.concat([{ item: `씬 템플릿 「${name}」`, reason: templateRefusalText(r) }]);
  }
  if (problems.length > 0) return { ok: false, result: refusal(ALL_OR_NOTHING_HEAD, problems) };
  return { ok: true, templates: new Map(loaded) };
}

async function runSceneArrange(input: SceneArrangeInput, ctx: ActionContext<AgentReadDeps>, previewOnly: boolean): Promise<AgentToolResult> {
  const loaded = await loadTemplates(ctx, input);
  if (!loaded.ok) return loaded.result;
  return executeWrite(ctx, steps(ctx, input, loaded.templates), previewOnly);
}

function steps(ctx: ActionContext<AgentReadDeps>, input: SceneArrangeInput, templates: LoadedSceneTemplates) {
  const session = requireWriteSession(ctx.deps);
  return {
    session,
    prepare: () => prepareSceneArrange(session, input, templates),
    preview: (plan: ArrangePlan, style: PromptStyleCheckResult) => previewSceneArrange(plan, style),
    apply: (plan: ArrangePlan) => applyArrangePlan(ctx.deps, plan),
    report: (plan: ArrangePlan, style: PromptStyleCheckResult, extra: { savedNow: boolean }) =>
      reportSceneArrange(ctx.deps, plan, style, extra),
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

const NAME_PROP = () => ({ type: 'string', minLength: 1, maxLength: SCENE_NAME_MAX_LENGTH });

export const SCENE_ARRANGE_DESCRIPTION =
  '씬 목록을 순서대로 바꿉니다(list_revision = scene_list 의 listRevision; 삭제·이름 변경은 scene_delete·scene_rename). ops: add(name, columns? — 생성 씬을 끝에; columns = 처음 내용, 열마다 조각 글 [[글, …], …], 없으면 빈 조각 하나) / duplicate(name, new_name? — 이미지 제외) / move(name, before = 그 씬 앞 또는 to 중 하나) / sort_by_name / order(names — 그 종류 씬 이름 전부를 새 순서로) / add_from_template(template = 씬 템플릿 이름, on_conflict? — 그 생성 씬들을 끝에, 이미지 제외).';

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
      },
      list_revision: {
        type: 'string',
        minLength: 1,
        maxLength: REVISION_MAX_LENGTH,
      },
      ops: {
        type: 'array',
        minItems: 1,
        maxItems: WRITE_EDITS_MAX,
        items: {
          type: 'object',
          properties: {
            op: {
              type: 'string',
              enum: [...SCENE_ARRANGE_OP_NAMES],
            },
            name: NAME_PROP(),
            new_name: NAME_PROP(),
            before: NAME_PROP(),
            to: { type: 'string', enum: ['first', 'last'] },
            template: { type: 'string', minLength: 1, maxLength: PROJECT_NAME_MAX_LENGTH },
            on_conflict: { type: 'string', enum: ['number', 'skip'], description: '같은 이름이 있을 때: number(기본) = 「이름_1」 로 넣음, skip = 넣지 않음.' },
            names: { type: 'array', minItems: 1, maxItems: ORDER_NAMES_MAX, items: NAME_PROP() },
            columns: {
              type: 'array',
              minItems: 1,
              maxItems: ADD_COLUMNS_MAX,
              items: {
                type: 'array',
                minItems: 1,
                maxItems: ADD_COLUMN_PIECES_MAX,
                items: { type: 'string', maxLength: WRITE_TEXT_MAX_LENGTH },
              },
            },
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
  run: (input, ctx) => runSceneArrange(input, ctx, false),
  preview: (input, ctx) => runSceneArrange(input, ctx, true),
};
