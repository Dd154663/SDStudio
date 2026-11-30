// AI 에이전트 A4 파트 5 — piece_edit(이 프로젝트의 프롬프트 조각 편집: 그룹 추가·조각 추가·조각 글/multi 고치기).
// 순수 TypeScript — 앱은 deps(실행기)로만 고친다.
//
// · 범위 = **이 프로젝트의 조각만**(session.library). 전역 조각(모든 프로젝트 공용)을 가리키는 요청은 거부한다(사유 안내 — 전역 조각은
//   SDStudio 화면에서). 조각 이름 바꾸기(씬에 적힌 <그룹.조각> 참조가 따라 바뀌지 않아 그 조각을 쓰던 씬이 조용히 깨짐)·조각/그룹 삭제
//   (사람에게 확인 창이 뜸)·조각 순서는 넣지 않는다.
// · ops 를 적힌 순서대로, 뒤 연산은 앞 연산이 끝난 뒤의 라이브러리를 본다. 준비 단계에서 일반 객체 사본에 돌려 보고 하나라도 안 되면
//   아무것도 바꾸지 않는다(전부 아니면 전무 — 첫 실패 연산과 사유).
// · 규칙은 화면과 같은 함수(규칙 한 벌 — models/pieceLibraryOps.ts):
//     새 그룹 = newPieceGroupJSON(빈 그룹) + 라이브러리 맨 끝 — 화면 「조각그룹 추가」
//     새 조각 = newPieceJSON(빈 글·multi 끔)에 글·multi 를 덮음 + 그룹 맨 끝 — 화면 「조각 추가」(화면은 빈 조각을 만든 뒤 사람이 글을 침)
//     이름 검사 = nameRules.validateName(pieceGroupNameRules·pieceNameRules — 화면의 이름 입력 창과 같은 종류 라벨·같은 이름 판정)
//     + pieceReferenceNameProblem(화면에는 없는 검사 — 참조 문법 <그룹.이름> 을 깨는 이름 거부. 화면보다 엄격)
// · 개정 번호: add_group 은 프로젝트 조각 라이브러리 번호(piece_list 의 libraryRevision), add_piece·edit_piece 는 그 그룹의 번호
//   (piece_list 의 groups[].revision)를 대조한다. 같은 호출에서 방금 add_group 한 그룹에는 번호 없이 넣는다.
// · 새 글·고친 글은 작성 방식 검사를 거친다(runStyleCheck — 조각의 글도 프롬프트. 쉼표·줄바꿈으로 나눈 구획마다 보므로 multi 조각의
//   줄마다 다른 후보도 구획으로 검사된다).
// · 충돌 대상(targets) = pieces: true — 사람이 조각 편집 창에서 입력 중이면 거부. 씬·사전 세팅은 건드리지 않는다.
// · 되돌리기: 실행기 editPieces 한 번 = 바깥 묶음 하나 = 1항목(프로젝트 스택).
// · 배열·Map 변경 메서드를 쓰지 않는다(소스 검사) — 사본은 concat·filter·map 으로만.

import { validateName } from '../nameRules';
import { newPieceJSON, pieceGroupNameRules, pieceNameRules, pieceReferenceNameProblem } from '../pieceLibraryOps';
import { ActionInputError, readArgs } from './agentActions';
import type { ActionContext, ActionDef, AgentSceneRef } from './agentActions';
import type { AgentToolResult } from './agentEndpoint';
import { pieceGroupRevision, pieceLibraryRevision } from './agentRevision';
import { PIECE_GROUP_MAX_LENGTH, PIECE_NAME_MAX_LENGTH } from './agentToolDefs';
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
  sizedPreview,
  sizedResult,
  styleReport,
  UNDO_HINT,
  WRITE_EDITS_MAX,
  WRITE_TEXT_MAX_LENGTH,
  WRITE_TOOL_COMMON_NOTE,
  writerAvailable,
} from './agentWriteShared';
import type { AgentPieceLabelOp, AgentPieceStep, Prepared, WriteProblem } from './agentWriteShared';
import type { PromptFieldEdit, PromptStyleCheckResult } from './promptStyleCheck';
import type { AgentPieceLibraryView, AgentReadDeps, AgentSessionView } from './agentReadTools';

export const PIECE_EDIT_OP_NAMES = ['add_group', 'add_piece', 'edit_piece'] as const;
export type PieceEditOpName = (typeof PIECE_EDIT_OP_NAMES)[number];

export type PieceEditOp =
  | { op: 'add_group'; group: string }
  | { op: 'add_piece'; group: string; name: string; text?: string; multi?: boolean; revision?: string }
  | { op: 'edit_piece'; group: string; name: string; text?: string; multi?: boolean; revision?: string };

export interface PieceEditInput {
  libraryRevision: string | undefined;
  ops: PieceEditOp[];
}

type OpKey = 'name' | 'text' | 'multi' | 'revision';
const OP_KEYS: readonly OpKey[] = ['name', 'text', 'multi', 'revision'];
const OP_NEEDS: Readonly<Record<PieceEditOpName, readonly OpKey[]>> = {
  add_group: [],
  add_piece: ['name'],
  edit_piece: ['name'],
};
const OP_OPTIONAL: Readonly<Record<PieceEditOpName, readonly OpKey[]>> = {
  add_group: [],
  add_piece: ['text', 'multi', 'revision'],
  edit_piece: ['text', 'multi', 'revision'],
};

const projectOf = (session: AgentSessionView) => ({ id: session.id, name: session.name });
const refOf = (group: string, name: string) => `<${group}.${name}>`;

// ── 1. 입력 검증 ──

export const NEED_LIBRARY_REVISION =
  "op 'add_group' 이 있으면 library_revision(piece_list 의 libraryRevision)이 필요합니다.";

export function parsePieceEdit(args: unknown): PieceEditInput {
  const obj = readArgs(args, ['library_revision', 'ops']);
  const libraryRevision = itemString(obj, 'library_revision', '입력', REVISION_MAX_LENGTH, { nonEmpty: true });
  const list = itemArray(obj, 'ops', WRITE_EDITS_MAX);
  // 같은 호출에서 add_group 으로 만든 그룹(앞의 연산만) / 그룹마다 처음 받은 revision
  let created: string[] = [];
  let revisions: [string, string][] = [];
  const ops = list.map((raw, at): PieceEditOp => {
    const w = `ops[${at}]`;
    const o = readItemArgs(raw, w, ['op', 'group', ...OP_KEYS]);
    const op = o.op;
    if (typeof op !== 'string' || !(PIECE_EDIT_OP_NAMES as readonly string[]).includes(op)) {
      throw new ActionInputError(`${w}: op 는 ${PIECE_EDIT_OP_NAMES.join('·')} 중 하나여야 합니다.`);
    }
    const n = op as PieceEditOpName;
    for (const k of OP_KEYS) {
      if (OP_NEEDS[n].includes(k) && o[k] === undefined) throw new ActionInputError(`${w}: op '${n}' 에는 ${k} 가 필요합니다.`);
      if (!OP_NEEDS[n].includes(k) && !OP_OPTIONAL[n].includes(k) && o[k] !== undefined) {
        throw new ActionInputError(`${w}: op '${n}' 에는 ${k} 를 쓰지 않습니다.`);
      }
    }
    const group = itemString(o, 'group', w, PIECE_GROUP_MAX_LENGTH, { required: true, nonEmpty: true }) as string;
    if (n === 'add_group') {
      if (libraryRevision === undefined) throw new ActionInputError(`${w}: ${NEED_LIBRARY_REVISION}`);
      created = created.concat([group.trim()]);
      return { op: n, group };
    }
    const name = itemString(o, 'name', w, PIECE_NAME_MAX_LENGTH, { required: true, nonEmpty: true }) as string;
    const text = itemString(o, 'text', w, WRITE_TEXT_MAX_LENGTH);
    const multi = o.multi;
    if (multi !== undefined && typeof multi !== 'boolean') throw new ActionInputError(`${w}: multi 는 true 또는 false 여야 합니다.`);
    const revision = itemString(o, 'revision', w, REVISION_MAX_LENGTH, { nonEmpty: true });
    if (n === 'edit_piece' && text === undefined && multi === undefined) {
      throw new ActionInputError(`${w}: op 'edit_piece' 에는 text 또는 multi 중 하나 이상이 필요합니다.`);
    }
    const fresh = created.includes(group);
    if (fresh && revision !== undefined) {
      throw new ActionInputError(`${w}: 「${group}」 은 이 호출의 앞 연산(add_group)에서 만드는 그룹이라 revision 을 쓰지 않습니다.`);
    }
    if (!fresh && revision === undefined) {
      throw new ActionInputError(`${w}: op '${n}' 에는 그 그룹의 revision(piece_list 의 groups[].revision)이 필요합니다.`);
    }
    if (revision !== undefined) {
      const seen = revisions.find(([g]) => g === group);
      if (seen && seen[1] !== revision) {
        throw new ActionInputError(`${w}: 같은 그룹 「${group}」 을 건드리는 연산은 같은 revision 을 씁니다(앞 연산과 다름).`);
      }
      if (!seen) revisions = revisions.concat([[group, revision]]);
    }
    return {
      op: n,
      group,
      name,
      ...(text !== undefined ? { text } : {}),
      ...(multi !== undefined ? { multi } : {}),
      ...(revision !== undefined ? { revision } : {}),
    };
  });
  return { libraryRevision, ops };
}

// ── 2. 라이브러리 사본에 돌려 보기 ──

/** 결과·미리보기·확인 창에 싣는 연산 한 줄 */
export interface PieceEditOpView {
  at: number;
  op: PieceEditOpName;
  group: string;
  /** add_piece·edit_piece 의 조각 이름 */
  name?: string;
  /** 프롬프트에 넣는 참조 <그룹.이름> */
  reference?: string;
  /** add_piece: 새 조각의 글 */
  text?: string;
  /** edit_piece: 고치기 전·후의 글 */
  before?: string;
  after?: string;
  /** add_piece: 새 조각의 multi / edit_piece: 고친 뒤의 multi */
  multi?: boolean;
  /** edit_piece: 고치기 전의 multi */
  multi_before?: boolean;
  /** add_group·add_piece: 연산 뒤 그 그룹·조각의 자리(0부터) */
  index?: number;
  /** add_group: 전역에도 같은 이름의 그룹이 있음 / edit_piece: 같은 <그룹.이름> 이 전역에도 있음(프로젝트 것이 먼저 쓰임) */
  alsoInGlobal?: boolean;
  /** add_piece: 같은 <그룹.이름> 의 전역 조각이 있어 이제 이 조각이 먼저 쓰임(그 전역 조각을 쓰던 씬의 프롬프트가 바뀜) */
  shadowsGlobal?: boolean;
  changed: boolean;
}

interface PieceCopy {
  name: string;
  prompt: string;
  multi: boolean;
}

interface GroupCopy {
  name: string;
  pieces: PieceCopy[];
}

interface PieceEditPlan {
  session: AgentSessionView;
  libraryRevision: string;
  steps: AgentPieceStep[];
  views: PieceEditOpView[];
  /** 건드린 그룹(적힌 순서, 겹치지 않게) */
  touched: string[];
  /** 끝난 뒤 그룹 이름 순서(미리보기) */
  finalGroups: string[];
  notes: string[];
  changed: boolean;
}

export const GLOBAL_GROUP_REASON = (group: string) =>
  `「${group}」 은 이 프로젝트에 없는 전역 조각 그룹입니다 — 이 도구는 이 프로젝트의 조각만 고칩니다. 전역 조각(모든 프로젝트 공용)은 SDStudio 화면의 프롬프트조각 편집 창(「전역」)에서 고쳐 달라고 사용자에게 알려 주세요.`;

export const GLOBAL_PIECE_REASON = (group: string, name: string) =>
  `${refOf(group, name)} 는 이 프로젝트가 아니라 전역 조각입니다(이 프로젝트의 「${group}」 그룹에는 「${name}」 조각이 없음) — 이 도구는 이 프로젝트의 조각만 고칩니다. 전역 조각은 SDStudio 화면의 프롬프트조각 편집 창(「전역」)에서 고쳐 달라고 사용자에게 알려 주세요.`;

function groupNotFound(session: AgentSessionView, group: string): string {
  return `「${group}」 조각 그룹이 이 프로젝트(${session.name})에 (그 연산 직전에) 없습니다. piece_list(scope project)로 그룹 이름을 확인하거나, 먼저 add_group 으로 만드세요.`;
}

function pieceNotFound(group: string, name: string): string {
  return `「${group}」 그룹에 「${name}」 조각이 (그 연산 직전에) 없습니다. piece_list 로 조각 이름을 확인하세요(새로 만들려면 add_piece).`;
}

export const SHADOW_GLOBAL_NOTE = (refs: readonly string[]) =>
  `${refs.join(', ')}: 같은 <그룹.이름> 의 전역 조각이 있어, 이제 프롬프트에서는 이 프로젝트의 조각이 먼저 쓰입니다 — 그 전역 조각을 쓰던 이 프로젝트의 씬은 새 조각의 글로 바뀝니다.`;

export const ALSO_IN_GLOBAL_NOTE = (refs: readonly string[]) =>
  `${refs.join(', ')}: 같은 <그룹.이름> 이 전역에도 있지만 프롬프트에서는 이 프로젝트의 것이 먼저 쓰입니다(고친 글이 쓰임 — 전역 조각은 그대로).`;

export const PIECE_TEXT_NOTE =
  '조각의 글을 고치면 그 조각을 쓰는 모든 씬의 프롬프트가 함께 바뀝니다(씬의 revision 은 그대로입니다 — 결과는 prompt_preview 로 확인할 수 있음).';

/** 전역 조각 Map 에 그 그룹·조각이 있는가(piece_list 의 alsoInGlobal 과 같은 판정) */
function globalHas(global: ReadonlyMap<string, AgentPieceLibraryView>, group: string, name?: string): boolean {
  const lib = global.get(group);
  if (!lib) return false;
  return name === undefined ? true : lib.pieces.some((p) => p.name === name);
}

export function preparePieceEdit(
  session: AgentSessionView,
  deps: AgentReadDeps,
  input: PieceEditInput,
): Prepared<PieceEditPlan> {
  const live: ReadonlyMap<string, AgentPieceLibraryView> = session.library ?? new Map();
  const global = deps.globalPieceLibrary();
  const project = projectOf(session);
  const libraryRevision = pieceLibraryRevision(project, Array.from(live.keys()));

  // 개정 번호 대조(전부 모아서)
  let problems: WriteProblem[] = [];
  if (input.libraryRevision !== undefined) {
    const bad = listRevisionProblem(input.libraryRevision, libraryRevision);
    if (bad) problems = problems.concat([{ item: '조각 라이브러리(그룹 목록)', reason: bad }]);
  }
  let checked: string[] = [];
  for (const op of input.ops) {
    if (op.op === 'add_group' || op.revision === undefined || checked.includes(op.group)) continue;
    checked = checked.concat([op.group]);
    const lib = live.get(op.group);
    if (!lib) {
      problems = problems.concat([
        { item: `「${op.group}」 그룹`, reason: globalHas(global, op.group) ? GLOBAL_GROUP_REASON(op.group) : groupNotFound(session, op.group) },
      ]);
      continue;
    }
    const bad = listRevisionProblem(op.revision, pieceGroupRevision(project, 'project', op.group, lib));
    if (bad) problems = problems.concat([{ item: `「${op.group}」 그룹`, reason: bad }]);
  }
  if (problems.length > 0) return { ok: false, result: refusal(ALL_OR_NOTHING_HEAD, problems) };

  // 사본(일반 객체) — multi 는 undefined 와 false 를 같게(생성 규칙·개정 번호와 같은 뜻)
  let groups: GroupCopy[] = Array.from(live.entries()).map(([name, lib]) => ({
    name,
    pieces: (lib?.pieces ?? []).map((p) => ({ name: p.name, prompt: p.prompt ?? '', multi: !!p.multi })),
  }));
  let steps: AgentPieceStep[] = [];
  let views: PieceEditOpView[] = [];
  let edits: PromptFieldEdit[] = [];
  let touched: string[] = [];
  const touch = (g: string) => {
    if (!touched.includes(g)) touched = touched.concat([g]);
  };
  const fail = (at: number, op: PieceEditOp, reason: string): Prepared<PieceEditPlan> => ({
    ok: false,
    result: refusal(ALL_OR_NOTHING_HEAD, [{ item: `ops[${at}](${at + 1}번째 연산) ${op.op}`, reason }]),
  });
  const groupMissing = (g: string) => (globalHas(global, g) ? GLOBAL_GROUP_REASON(g) : groupNotFound(session, g));

  for (let at = 0; at < input.ops.length; at++) {
    const op = input.ops[at];
    if (op.op === 'add_group') {
      // 화면의 이름 입력 창(promptName)과 같이 앞뒤 공백을 지운 이름
      const name = op.group.trim();
      const problem =
        validateName(name, pieceGroupNameRules((n) => groups.some((g) => g.name === n))) ?? pieceReferenceNameProblem(name, 'group');
      if (problem) return fail(at, op, problem);
      groups = groups.concat([{ name, pieces: [] }]);
      steps = steps.concat([{ kind: 'add_group', group: name }]);
      touch(name);
      views = views.concat([
        { at, op: 'add_group', group: name, index: groups.length - 1, changed: true, ...(globalHas(global, name) ? { alsoInGlobal: true } : {}) },
      ]);
      continue;
    }
    const gi = groups.findIndex((g) => g.name === op.group);
    if (gi < 0) return fail(at, op, groupMissing(op.group));
    const cur = groups[gi];
    const reference = (name: string) => refOf(cur.name, name);
    if (op.op === 'add_piece') {
      const name = op.name.trim();
      const problem = validateName(name, pieceNameRules(cur.pieces)) ?? pieceReferenceNameProblem(name, 'piece');
      if (problem) return fail(at, op, problem);
      // 화면 「조각 추가」의 처음 값에 글·multi 를 덮는다
      const piece: PieceCopy = {
        ...newPieceJSON(name),
        ...(op.text !== undefined ? { prompt: op.text } : {}),
        ...(op.multi !== undefined ? { multi: op.multi } : {}),
      };
      const next = { name: cur.name, pieces: cur.pieces.concat([piece]) };
      groups = groups.map((g, i) => (i === gi ? next : g));
      steps = steps.concat([{ kind: 'add_piece', group: cur.name, name, prompt: piece.prompt, multi: piece.multi }]);
      touch(cur.name);
      if (piece.prompt) edits = edits.concat([{ field: reference(name), before: '', after: piece.prompt }]);
      views = views.concat([
        {
          at,
          op: 'add_piece',
          group: cur.name,
          name,
          reference: reference(name),
          text: piece.prompt,
          multi: piece.multi,
          index: next.pieces.length - 1,
          changed: true,
          ...(globalHas(global, cur.name, name) ? { shadowsGlobal: true } : {}),
        },
      ]);
      continue;
    }
    // edit_piece — 같은 이름이 여럿이면 앞의 것(프롬프트가 쓰는 것 — tryExpandPiece 와 같은 순서)
    const pi = cur.pieces.findIndex((p) => p.name === op.name);
    if (pi < 0) {
      return fail(at, op, globalHas(global, cur.name, op.name) ? GLOBAL_PIECE_REASON(cur.name, op.name) : pieceNotFound(cur.name, op.name));
    }
    const before = cur.pieces[pi];
    const prompt = op.text ?? before.prompt;
    const multi = op.multi ?? before.multi;
    const textChanged = prompt !== before.prompt;
    const multiChanged = multi !== before.multi;
    const changed = textChanged || multiChanged;
    if (changed) {
      const next = { name: cur.name, pieces: cur.pieces.map((p, i) => (i === pi ? { name: p.name, prompt, multi } : p)) };
      groups = groups.map((g, i) => (i === gi ? next : g));
      steps = steps.concat([
        {
          kind: 'edit_piece',
          group: cur.name,
          name: before.name,
          ...(textChanged ? { prompt } : {}),
          ...(multiChanged ? { multi } : {}),
        },
      ]);
      touch(cur.name);
    }
    if (textChanged) edits = edits.concat([{ field: reference(before.name), before: before.prompt, after: prompt }]);
    views = views.concat([
      {
        at,
        op: 'edit_piece',
        group: cur.name,
        name: before.name,
        reference: reference(before.name),
        before: before.prompt,
        after: prompt,
        multi_before: before.multi,
        multi,
        changed,
        ...(globalHas(global, cur.name, before.name) ? { alsoInGlobal: true } : {}),
      },
    ]);
  }

  const changedViews = views.filter((v) => v.changed);
  const shadowRefs = changedViews.filter((v) => v.shadowsGlobal).map((v) => v.reference as string);
  const alsoRefs = changedViews.filter((v) => v.op === 'edit_piece' && v.alsoInGlobal).map((v) => v.reference as string);
  const notes = ([] as string[])
    .concat(shadowRefs.length > 0 ? [SHADOW_GLOBAL_NOTE(shadowRefs)] : [])
    .concat(alsoRefs.length > 0 ? [ALSO_IN_GLOBAL_NOTE(alsoRefs)] : [])
    .concat(changedViews.some((v) => v.op === 'edit_piece' && v.before !== v.after) ? [PIECE_TEXT_NOTE] : []);
  // 지문 = 라이브러리 번호 + 건드린(있던) 그룹의 번호 + 단계 — 작성 방식 검사 동안 사람이 고쳤으면 두 번째 준비에서 달라진다
  const liveRevisions = touched.map((g) => {
    const lib = live.get(g);
    return lib ? pieceGroupRevision(project, 'project', g, lib) : null;
  });
  return {
    ok: true,
    plan: {
      session,
      libraryRevision,
      steps,
      views,
      touched,
      finalGroups: groups.map((g) => g.name),
      notes,
      changed: changedViews.length > 0,
    },
    edits,
    fingerprint: JSON.stringify([libraryRevision, touched, liveRevisions, steps]),
  };
}

// ── 3. 실행·결과 ──

function changedCountOf(plan: PieceEditPlan): number {
  return plan.views.filter((v) => v.changed).length;
}

/** 이름표에 쓰는 「실제로 바뀐 연산」(하나면 그 연산이 이름표에) */
function labelOpsOf(plan: PieceEditPlan): AgentPieceLabelOp[] {
  return plan.views
    .filter((v) => v.changed)
    .map((v): AgentPieceLabelOp => {
      if (v.op === 'add_group') return { op: 'add_group', group: v.group };
      if (v.op === 'add_piece') return { op: 'add_piece', group: v.group, name: v.name ?? '' };
      return { op: 'edit_piece', group: v.group, name: v.name ?? '', textChanged: v.before !== v.after };
    });
}

function labelOf(deps: AgentReadDeps, plan: PieceEditPlan): string {
  return deps.writer ? deps.writer.undoLabels.pieceEdit(labelOpsOf(plan)) : '';
}

function applyPieceEditPlan(deps: AgentReadDeps, plan: PieceEditPlan): void {
  const writer = deps.writer;
  if (!writer) return;
  writer.editPieces(plan.session, plan.steps, labelOf(deps, plan));
}

/** 건드린 그룹의 지금 번호(없는 그룹 = 미리보기에서 아직 안 만든 것 → null) */
function groupRevisionsOf(plan: PieceEditPlan): { group: string; revision: string | null }[] {
  const live = plan.session.library ?? new Map<string, AgentPieceLibraryView>();
  return plan.touched.map((g) => {
    const lib = live.get(g);
    return { group: g, revision: lib ? pieceGroupRevision(projectOf(plan.session), 'project', g, lib) : null };
  });
}

function previewPieceEdit(plan: PieceEditPlan, style: PromptStyleCheckResult): AgentToolResult {
  return sizedPreview({
    ok: true,
    preview: true,
    note: PREVIEW_NOTE,
    project: plan.session.name,
    changedCount: changedCountOf(plan),
    ops: plan.views,
    groupsAfter: plan.finalGroups,
    groups: groupRevisionsOf(plan),
    libraryRevision: plan.libraryRevision,
    ...(plan.notes.length > 0 ? { notes: plan.notes } : {}),
    styleCheck: styleReport(style, 'preview'),
  });
}

function reportPieceEdit(
  deps: AgentReadDeps,
  plan: PieceEditPlan,
  style: PromptStyleCheckResult,
  extra: { savedNow: boolean },
): AgentToolResult {
  const count = plan.changed ? changedCountOf(plan) : 0;
  const base = {
    ok: true,
    project: plan.session.name,
    changedCount: count,
    groups: groupRevisionsOf(plan),
    libraryRevision: pieceLibraryRevision(projectOf(plan.session), Array.from((plan.session.library ?? new Map()).keys())),
    ...(plan.notes.length > 0 ? { notes: plan.notes } : {}),
    undo:
      plan.changed && deps.writer
        ? { label: labelOf(deps, plan), note: UNDO_HINT }
        : { label: null, note: '바뀐 것이 없어 되돌리기 기록도 없습니다.' },
    styleCheck: styleReport(style),
    ...(extra.savedNow ? { savedNow: true } : {}),
  };
  // 상한을 넘으면 글(전/후·새 글)을 뺀 모양으로
  const slim = (v: PieceEditOpView): PieceEditOpView => {
    const { text: _t, before: _b, after: _a, ...rest } = v;
    return rest;
  };
  return sizedResult({ ...base, ops: plan.views }, () => ({ ...base, ops: plan.views.map(slim) }));
}

function steps(ctx: ActionContext<AgentReadDeps>, input: PieceEditInput) {
  const session = requireWriteSession(ctx.deps);
  return {
    session,
    prepare: () => preparePieceEdit(session, ctx.deps, input),
    preview: (plan: PieceEditPlan, style: PromptStyleCheckResult) => previewPieceEdit(plan, style),
    apply: (plan: PieceEditPlan) => applyPieceEditPlan(ctx.deps, plan),
    report: (plan: PieceEditPlan, style: PromptStyleCheckResult, extra: { savedNow: boolean }) =>
      reportPieceEdit(ctx.deps, plan, style, extra),
    hasChanges: (plan: PieceEditPlan) => plan.changed,
    // 프로젝트 조각 라이브러리만(씬·사전 세팅은 건드리지 않음) — 사람이 조각 편집 창에서 입력 중일 때만 거부
    targets: () => ({ scenes: [] as AgentSceneRef[], workflow: false, pieces: true }),
    activity: (plan: PieceEditPlan) => ({
      tool: 'piece_edit' as const,
      label: labelOf(ctx.deps, plan),
      changedCount: changedCountOf(plan),
      targets: plan.views.filter((v) => v.changed).map((v) => v.reference ?? v.group),
    }),
  };
}

// ── 4. 행동 정의 ──

export const PIECE_EDIT_DESCRIPTION =
  '열린 프로젝트의 프롬프트 조각(이 프로젝트의 것만)을 고칩니다: 그룹 추가, 조각 추가, 조각의 글 고치기. 조각은 프롬프트에 <그룹.이름> 으로 넣으면 그 조각의 글로 펼쳐지는 글 묶음입니다. SDStudio 화면의 프롬프트조각 편집 창 「조각그룹 추가」·「조각 추가」·조각 글 입력·「랜덤 줄 선택 모드」와 같은 규칙입니다. 먼저 piece_list(scope project)로 읽어 고칠 그룹의 groups[].revision 과, 그룹을 더할 때는 libraryRevision 을 받으세요. ' +
  'ops 는 적힌 순서대로 적용되고, 뒤 연산은 앞 연산이 끝난 뒤의 라이브러리를 봅니다(예: 앞의 add_group 으로 만든 그룹에는 뒤 연산에서 revision 없이 조각을 넣음). 연산 하나라도 안 되면(없는 그룹·조각, 이미 있는 이름, 이름 규칙 위반, 읽은 뒤 바뀐 그룹 등) 아무것도 바꾸지 않고 몇 번째 연산이 왜 안 되는지 답합니다(전부 아니면 전무). ' +
  '연산: add_group = group 이름의 빈 그룹을 라이브러리 맨 끝에(library_revision 필요) / add_piece = group 그룹의 맨 끝에 name 조각(글은 text, 없으면 빈 글 / multi 선택) / edit_piece = group 그룹의 name 조각의 글을 text 로 통째로 바꿈(multi 를 주면 그것도). add_piece·edit_piece 에는 그 그룹의 revision 을 넣고, 같은 그룹을 건드리는 연산은 같은 revision 을 씁니다. ' +
  'multi 가 true 인 조각은 생성할 때마다 글의 줄(##주석## 밖의 줄바꿈으로 나눈 줄) 하나를 무작위로 골라 씁니다 — 후보를 한 줄에 하나씩 적으세요. ' +
  '조각의 글을 고치면 그 조각을 쓰는 모든 씬의 프롬프트가 함께 바뀝니다(씬의 revision 은 그대로 — 결과는 prompt_preview 로 확인). ' +
  '그룹·조각 이름에는 . < > , ## 와 줄바꿈을 쓸 수 없습니다(프롬프트에서 <그룹.이름> 으로 가리킬 수 없게 되므로). 같은 그룹에 이미 있는 이름은 거부합니다. ' +
  '조각 이름 바꾸기, 조각·그룹 지우기, 조각 순서 바꾸기, 전역 조각(모든 프로젝트 공용)은 이 도구로 못 합니다 — 이름을 바꾸면 씬에 적힌 <그룹.이름> 이 따라 바뀌지 않아 그 조각을 쓰던 씬이 깨지고, 전역 조각은 SDStudio 화면에서 고칩니다. 같은 <그룹.이름> 이 전역에도 있으면 프롬프트에서는 이 프로젝트의 것이 먼저 쓰입니다(결과의 alsoInGlobal·shadowsGlobal·notes). 한 호출 = SDStudio 의 되돌리기 한 번. 결과에는 건드린 그룹의 새 revision(groups)과 새 libraryRevision 도 옵니다. ' +
  WRITE_TOOL_COMMON_NOTE;

export const PIECE_EDIT_DEF: ActionDef<PieceEditInput, AgentToolResult, AgentReadDeps> = {
  name: 'piece_edit',
  title: '프롬프트 조각 편집',
  description: PIECE_EDIT_DESCRIPTION,
  kind: 'edit',
  inputSchema: {
    type: 'object',
    properties: {
      library_revision: {
        type: 'string',
        minLength: 1,
        maxLength: REVISION_MAX_LENGTH,
        description: 'piece_list 가 준 libraryRevision(이 프로젝트의 그룹 목록 번호). add_group 이 있으면 필요.',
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
              enum: [...PIECE_EDIT_OP_NAMES],
              description: 'add_group(group) / add_piece(group, name, text·multi 선택, revision) / edit_piece(group, name, text 또는 multi, revision).',
            },
            group: {
              type: 'string',
              minLength: 1,
              maxLength: PIECE_GROUP_MAX_LENGTH,
              description: 'add_group: 새 그룹 이름 / add_piece·edit_piece: 이 프로젝트의 그룹 이름(그 연산 직전의 이름 그대로).',
            },
            name: {
              type: 'string',
              minLength: 1,
              maxLength: PIECE_NAME_MAX_LENGTH,
              description: 'add_piece: 새 조각 이름 / edit_piece: 고칠 조각 이름.',
            },
            text: {
              type: 'string',
              maxLength: WRITE_TEXT_MAX_LENGTH,
              description: 'add_piece: 새 조각의 글(없으면 빈 글) / edit_piece: 바꿀 글 전체(통째로 바꿈).',
            },
            multi: {
              type: 'boolean',
              description: '랜덤 줄 선택 — true 면 생성할 때마다 줄 하나를 무작위로 고름. add_piece 기본 false, edit_piece 는 주면 바꿈.',
            },
            revision: {
              type: 'string',
              minLength: 1,
              maxLength: REVISION_MAX_LENGTH,
              description: 'add_piece·edit_piece: piece_list 의 groups[].revision(그 그룹). 같은 호출의 add_group 으로 만든 그룹이면 쓰지 않음.',
            },
          },
          required: ['op', 'group'],
          additionalProperties: false,
        },
      },
    },
    required: ['ops'],
    additionalProperties: false,
  },
  parse: parsePieceEdit,
  humanConfirm: false,
  recovery: 'undo',
  // 씬을 건드리지 않는다(머리 주석) — 대상 씬 없음
  targetScenes: (): readonly AgentSceneRef[] => [],
  available: writerAvailable,
  describe: (input) => `프로젝트 조각 편집 ${input.ops.length}개 연산`,
  run: (input, ctx) => executeWrite(ctx, steps(ctx, input), false),
  preview: (input, ctx) => executeWrite(ctx, steps(ctx, input), true),
};
