// AI 에이전트 A4 파트 5 — piece_edit(이 프로젝트의 프롬프트 조각 편집: 그룹 추가·조각 추가·조각 글/multi 고치기).
// 순수 TypeScript — 앱은 deps(실행기)로만 고친다.
//
// · 범위 = **이 프로젝트의 조각만**(session.library). 전역 조각(모든 프로젝트 공용)을 고치는 요청은 거부한다(사유 안내 — 전역 조각은
//   SDStudio 화면에서). 예외는 그룹 복사 둘(2026-12-08 사용자 결정 — 더하기만, 아무것도 덮어쓰지 않음):
//     import_global = 전역 그룹 하나를 이 프로젝트로, to_global = 이 프로젝트 그룹 하나를 전역으로(프로젝트 쪽은 그대로). 화면 「복사」와 같은
//     그룹 단위 깊은 사본. 받는 쪽에 같은 이름의 그룹이 없으면(또는 new_name) 새 그룹(맨 끝), 있으면 그 그룹에 없는 이름의 조각만 뒤에 더하고
//     겹치는 조각은 건너뛴다(받는 쪽 글 불변 — 화면 「병합(겹치는 조각 건너뛰기)」와 같은 결과, 계산은 이 파일의 piecesToAdd). new_name 이 이미
//     있으면 거절. 더할 것이 없으면 바뀐 것 없음. 전역을 읽지 못한 상태(deps.globalPieceLoadFailed)면 두 op 모두 거절.
//     번호: import_global 이 있던 프로젝트 그룹에 더하면 그 그룹의 revision, 새 그룹이면 library_revision. to_global 은 보내는 그룹의 revision
//     (전역 쪽 번호는 받지 않음 — 더하기만이라). 되돌리기: import_global = 다른 op 와 함께 프로젝트 스택 1항목, to_global = 실행기
//     sendPiecesToGlobal(앱 쪽 models/agentPieceGlobalApp.ts — 사람의 「로컬 → 전역 복사」와 같은 기록·저장 길)로 전역 스택 1항목. 그래서
//     to_global 은 다른 종류의 op 와 한 호출에 섞지 않는다(parse 가 거절). 복사한 글은 사람이 쓴 글을 옮길 뿐이라 작성 방식 검사에 넣지 않는다.
//   조각 이름 바꾸기(씬에 적힌 <그룹.조각> 참조가 따라 바뀌지 않아 그 조각을 쓰던 씬이 조용히 깨짐)·조각/그룹 삭제
//   (사람에게 확인 창이 뜸)은 넣지 않는다. 그룹끼리의 순서도 다루지 않는다(화면도 되돌리기 기록도 없음).
// · 조각 순서(order — 빈 곳 메우기 1차): 그 그룹의 조각 이름 **전부**를 새 순서로(순열 — 빠짐·없음·겹침은 각각 사유). 같은 이름의 조각이
//   여럿인 그룹은 이름으로 자리를 가릴 수 없어 거부한다. 지금 순서와 같으면 바뀐 것 없음. 실행은 화면의 조각 끌어 옮기기와 같은 자료(같은
//   조각 객체를 새 순서로)가 되게 editPieceLibrary 안에서 배열을 한 번 새로 대입.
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
import { PIECE_GROUP_MAX_LENGTH, PIECE_NAME_MAX_LENGTH, PIECE_WHEN_TO_CREATE } from './agentToolDefs';
import {
  ALL_OR_NOTHING_HEAD,
  executeWrite,
  itemArray,
  itemString,
  addOnlyRevisionProblem,
  PREVIEW_NOTE,
  readItemArgs,
  refusal,
  requireWriteSession,
  REVISION_MAX_LENGTH,
  sizedPreview,
  leanResult,
  styleReport,
  WRITE_EDITS_MAX,
  WRITE_TEXT_MAX_LENGTH,
  writerAvailable,
} from './agentWriteShared';
import type { AgentGlobalPieceStep, AgentPieceCopy, AgentPieceLabelOp, AgentPieceStep, Prepared, WriteProblem } from './agentWriteShared';
import type { PromptFieldEdit, PromptStyleCheckResult } from './promptStyleCheck';
import type { AgentPieceLibraryView, AgentReadDeps, AgentSessionView } from './agentReadTools';

export const PIECE_EDIT_OP_NAMES = ['add_group', 'add_piece', 'edit_piece', 'order', 'import_global', 'to_global'] as const;
export type PieceEditOpName = (typeof PIECE_EDIT_OP_NAMES)[number];

export type PieceEditOp =
  | { op: 'add_group'; group: string }
  | { op: 'add_piece'; group: string; name: string; text?: string; multi?: boolean; revision?: string }
  | { op: 'edit_piece'; group: string; name: string; text?: string; multi?: boolean; revision?: string }
  | { op: 'order'; group: string; names: string[]; revision?: string }
  /** 전역 그룹 group 을 이 프로젝트로 복사(받는 그룹 = new_name ?? group). revision = 같은 이름의 프로젝트 그룹에 더할 때 그 그룹의 번호 */
  | { op: 'import_global'; group: string; new_name?: string; revision?: string }
  /** 이 프로젝트의 그룹 group 을 전역으로 복사(받는 그룹 = new_name ?? group). revision = 보내는 프로젝트 그룹의 번호 */
  | { op: 'to_global'; group: string; new_name?: string; revision?: string };

/** order 의 names 개수 상한(그룹 하나의 조각 전부) */
export const PIECE_ORDER_MAX = 1000;

export interface PieceEditInput {
  libraryRevision: string | undefined;
  ops: PieceEditOp[];
}

type OpKey = 'name' | 'names' | 'text' | 'multi' | 'revision' | 'new_name';
const OP_KEYS: readonly OpKey[] = ['name', 'names', 'text', 'multi', 'revision', 'new_name'];
const OP_NEEDS: Readonly<Record<PieceEditOpName, readonly OpKey[]>> = {
  add_group: [],
  add_piece: ['name'],
  edit_piece: ['name'],
  order: ['names'],
  import_global: [],
  to_global: [],
};
const OP_OPTIONAL: Readonly<Record<PieceEditOpName, readonly OpKey[]>> = {
  add_group: [],
  add_piece: ['text', 'multi', 'revision'],
  edit_piece: ['text', 'multi', 'revision'],
  order: ['revision'],
  import_global: ['new_name', 'revision'],
  to_global: ['new_name', 'revision'],
};

/** 그룹 복사 op(import_global·to_global) */
const isCopyOp = (op: PieceEditOp): op is Extract<PieceEditOp, { op: 'import_global' | 'to_global' }> =>
  op.op === 'import_global' || op.op === 'to_global';

/** 그룹 복사의 받는 그룹 이름(new_name 은 화면의 이름 입력 창처럼 앞뒤 공백을 지운 값) */
const copyTargetOf = (op: { group: string; new_name?: string }): string => (op.new_name !== undefined ? op.new_name.trim() : op.group);

const ORDER_SHOW = 10;
const listedNames = (list: readonly string[]) => {
  const shown = list.slice(0, ORDER_SHOW).map((n) => `「${n}」`).join(', ');
  return list.length > ORDER_SHOW ? `${shown} 외 ${list.length - ORDER_SHOW}개` : shown;
};

/**
 * names 가 current 전부의 순열인가 — 아니면 겹친(두 번 넣은)·없는·빠진 이름을 각각 적은 한 줄, 맞으면 null.
 * piece_edit·preset_manage·preset_edit(기본 캐릭터 순서)의 order 가 함께 쓴다(character_preset_write 의 순서 검사와 같은 말투).
 */
export function orderListProblem(names: readonly string[], current: readonly string[]): string | null {
  const dup = Array.from(new Set(names.filter((n, i) => names.indexOf(n) !== i)));
  const unknown = names.filter((n) => !current.includes(n));
  const missing = current.filter((n) => !names.includes(n));
  if (dup.length === 0 && unknown.length === 0 && missing.length === 0) return null;
  return [
    ...(dup.length > 0 ? [`두 번 넣은 것: ${listedNames(dup)}`] : []),
    ...(unknown.length > 0 ? [`없는 것: ${listedNames(unknown)}`] : []),
    ...(missing.length > 0 ? [`빠진 것: ${listedNames(missing)}`] : []),
  ].join(' / ');
}

/** order 의 names 읽기(문자열 1~maxLength 자 배열, 1~max 개) */
export function readOrderNames(o: Record<string, unknown>, where: string, maxLength: number, max: number): string[] {
  const v = o.names;
  if (!Array.isArray(v) || v.length === 0) throw new ActionInputError(`${where}: names는 1개 이상의 이름 배열이어야 합니다.`);
  if (v.length > max) throw new ActionInputError(`${where}: names는 ${max}개까지입니다.`);
  return v.map((n, i) => {
    if (typeof n !== 'string' || n.length === 0 || n.length > maxLength) {
      throw new ActionInputError(`${where}: names[${i}]는 1~${maxLength}자의 이름이어야 합니다.`);
    }
    return n;
  });
}

const projectOf = (session: AgentSessionView) => ({ id: session.id, name: session.name });
const refOf = (group: string, name: string) => `<${group}.${name}>`;

// ── 1. 입력 검증 ──

export const NEED_LIBRARY_REVISION =
  "op 'add_group'이 있으면 library_revision(piece_list의 libraryRevision)이 필요합니다.";

export const TO_GLOBAL_ALONE =
  "op 'to_global'은 다른 종류의 op와 한 호출에 섞을 수 없습니다(되돌리기 기록이 전역과 이 프로젝트로 나뉨) — to_global만 따로 부르세요.";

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
      throw new ActionInputError(`${w}: op는 ${PIECE_EDIT_OP_NAMES.join('·')} 중 하나여야 합니다.`);
    }
    const n = op as PieceEditOpName;
    for (const k of OP_KEYS) {
      if (OP_NEEDS[n].includes(k) && o[k] === undefined) throw new ActionInputError(`${w}: op '${n}'에는 ${k}가 필요합니다.`);
      if (!OP_NEEDS[n].includes(k) && !OP_OPTIONAL[n].includes(k) && o[k] !== undefined) {
        throw new ActionInputError(`${w}: op '${n}'에는 ${k}를 쓰지 않습니다.`);
      }
    }
    const group = itemString(o, 'group', w, PIECE_GROUP_MAX_LENGTH, { required: true, nonEmpty: true }) as string;
    if (n === 'add_group') {
      if (libraryRevision === undefined) throw new ActionInputError(`${w}: ${NEED_LIBRARY_REVISION}`);
      created = created.concat([group.trim()]);
      return { op: n, group };
    }
    // key = 번호를 대조하는 프로젝트 그룹(보통 group, import_global 은 받는 그룹). required false = 있어야 하는지는 준비 단계가 정함
    const revisionOf = (rev: string | undefined, key: string = group, required = true) => {
      const fresh = created.includes(key);
      if (fresh && rev !== undefined) {
        throw new ActionInputError(`${w}: 「${key}」은 이 호출의 앞 연산(add_group 등)에서 만드는 그룹이라 revision을 쓰지 않습니다.`);
      }
      if (required && !fresh && rev === undefined) {
        throw new ActionInputError(`${w}: op '${n}'에는 그 그룹의 revision(piece_list의 groups[].revision)이 필요합니다.`);
      }
      if (rev !== undefined) {
        const seen = revisions.find(([g]) => g === key);
        if (seen && seen[1] !== rev) {
          throw new ActionInputError(`${w}: 같은 그룹 「${key}」을 건드리는 연산은 같은 revision을 씁니다(앞 연산과 다름).`);
        }
        if (!seen) revisions = revisions.concat([[key, rev]]);
      }
    };
    if (n === 'import_global' || n === 'to_global') {
      const newName = itemString(o, 'new_name', w, PIECE_GROUP_MAX_LENGTH, { nonEmpty: true });
      const revision = itemString(o, 'revision', w, REVISION_MAX_LENGTH, { nonEmpty: true });
      if (n === 'to_global') {
        // 보내는 프로젝트 그룹을 읽었는가 — 언제나 그 그룹의 번호(to_global 은 다른 op 와 섞이지 않아 같은 호출에서 만든 그룹이 없다)
        revisionOf(revision);
      } else {
        // 받는 프로젝트 그룹이 있으면 그 그룹의 번호, 없으면(새 그룹) library_revision — 있고 없음은 준비 단계가 지금 라이브러리로 정한다
        const target = copyTargetOf({ group, ...(newName !== undefined ? { new_name: newName } : {}) });
        revisionOf(revision, target, false);
        // new_name 의 그룹은 언제나 새로 만든다(이미 있으면 준비 단계가 거절) — 뒤 연산은 번호 없이
        if (newName !== undefined) created = created.concat([target]);
      }
      return {
        op: n,
        group,
        ...(newName !== undefined ? { new_name: newName } : {}),
        ...(revision !== undefined ? { revision } : {}),
      };
    }
    if (n === 'order') {
      const names = readOrderNames(o, w, PIECE_NAME_MAX_LENGTH, PIECE_ORDER_MAX);
      const revision = itemString(o, 'revision', w, REVISION_MAX_LENGTH, { nonEmpty: true });
      revisionOf(revision);
      return { op: n, group, names, ...(revision !== undefined ? { revision } : {}) };
    }
    const name = itemString(o, 'name', w, PIECE_NAME_MAX_LENGTH, { required: true, nonEmpty: true }) as string;
    const text = itemString(o, 'text', w, WRITE_TEXT_MAX_LENGTH);
    const multi = o.multi;
    if (multi !== undefined && typeof multi !== 'boolean') throw new ActionInputError(`${w}: multi는 true 또는 false여야 합니다.`);
    const revision = itemString(o, 'revision', w, REVISION_MAX_LENGTH, { nonEmpty: true });
    if (n === 'edit_piece' && text === undefined && multi === undefined) {
      throw new ActionInputError(`${w}: op 'edit_piece'에는 text 또는 multi 중 하나 이상이 필요합니다.`);
    }
    revisionOf(revision);
    return {
      op: n as 'add_piece' | 'edit_piece',
      group,
      name,
      ...(text !== undefined ? { text } : {}),
      ...(multi !== undefined ? { multi } : {}),
      ...(revision !== undefined ? { revision } : {}),
    };
  });
  // to_global 은 전역 스택, 나머지는 프로젝트 스택에 기록된다 — 한 호출 = 되돌리기 1항목을 지키려고 섞지 않는다
  if (ops.some((op) => op.op === 'to_global') && ops.some((op) => op.op !== 'to_global')) {
    throw new ActionInputError(TO_GLOBAL_ALONE);
  }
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
  /** order: 고친 뒤 그 그룹의 조각 이름 순서 */
  names?: string[];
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
  /** import_global·to_global: 받는 쪽 그룹 이름(import_global = 이 프로젝트, to_global = 전역) */
  into?: string;
  /** import_global·to_global: 받는 쪽에 새 그룹을 만듦(false = 같은 이름 그룹에 없던 조각만 더함) */
  newGroup?: boolean;
  /** import_global·to_global: 받는 쪽에 더한(더할) 조각 이름 */
  added?: string[];
  /** import_global·to_global: 받는 쪽에 같은 이름이 있어 건너뛴 조각 이름(받는 쪽 글은 그대로) */
  skipped?: string[];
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
  /** to_global 의 전역 단계(있으면 steps 는 비어 있다 — 섞지 않음) */
  globalSteps: AgentGlobalPieceStep[];
  /** to_global 이 건드린 전역 그룹(받는 쪽 — 결과의 전역 번호) */
  globalTouched: string[];
  views: PieceEditOpView[];
  /** 건드린 그룹(적힌 순서, 겹치지 않게) */
  touched: string[];
  /** 끝난 뒤 그룹 이름 순서(미리보기) */
  finalGroups: string[];
  notes: string[];
  changed: boolean;
}

export const GLOBAL_GROUP_REASON = (group: string) =>
  `「${group}」은 이 프로젝트에 없는 전역 조각 그룹입니다 — 이 도구는 이 프로젝트의 조각만 편집합니다(전역 그룹을 이 프로젝트로 가져오려면 op import_global). 전역 조각(모든 프로젝트 공용)은 SDStudio 화면의 프롬프트조각 편집 창(「전역」)에서 편집해 달라고 사용자에게 알려 주세요.`;

export const GLOBAL_PIECE_REASON = (group: string, name: string) =>
  `${refOf(group, name)}는 이 프로젝트가 아니라 전역 조각입니다(이 프로젝트의 「${group}」 그룹에는 「${name}」 조각이 없음) — 이 도구는 이 프로젝트의 조각만 편집합니다. 전역 조각은 SDStudio 화면의 프롬프트조각 편집 창(「전역」)에서 편집해 달라고 사용자에게 알려 주세요.`;

function groupNotFound(session: AgentSessionView, group: string): string {
  return `「${group}」 조각 그룹이 이 프로젝트(${session.name})에 (그 연산 직전에) 없습니다. piece_list(scope project)로 그룹 이름을 확인하거나, 먼저 add_group으로 만드세요.`;
}

function pieceNotFound(group: string, name: string): string {
  return `「${group}」 그룹에 「${name}」 조각이 (그 연산 직전에) 없습니다. piece_list로 조각 이름을 확인하세요(새로 만들려면 add_piece).`;
}

export const SHADOW_GLOBAL_NOTE = (refs: readonly string[]) =>
  `${refs.join(', ')}: 같은 <그룹.이름> 의 전역 조각이 있어, 이제 프롬프트에서는 이 프로젝트의 조각이 먼저 쓰입니다 — 그 전역 조각을 쓰던 이 프로젝트의 씬은 새 조각의 글로 바뀝니다.`;

export const ALSO_IN_GLOBAL_NOTE = (refs: readonly string[]) =>
  `${refs.join(', ')}: 같은 <그룹.이름> 이 전역에도 있지만 프롬프트에서는 이 프로젝트의 것이 먼저 쓰입니다(편집한 글이 쓰임 — 전역 조각은 그대로).`;

export const PIECE_ORDER_DUPLICATE_NAMES = (group: string, dup: readonly string[]) =>
  `「${group}」 그룹에 같은 이름의 조각이 여럿 있어(${listedNames(dup)}) 이름으로 순서를 정할 수 없습니다. SDStudio의 프롬프트조각 편집 창에서 이름을 다르게 바꾼 뒤 다시 읽고 시도하세요.`;

export const PIECE_ORDER_PROBLEM = (group: string, detail: string) =>
  `order의 names는 「${group}」 그룹의 조각 이름 전부를 한 번씩 넣은 새 순서여야 합니다(그 연산 직전 기준) — ${detail}. piece_list의 순서를 편집해서 넣으세요.`;

export const GLOBAL_PIECES_UNREADABLE =
  '전역 조각 파일을 읽지 못한 상태라(SDStudio가 전역 조각 쓰기를 막음) 전역과의 그룹 복사를 하지 않았습니다. 사용자에게 전역 조각 파일 상태를 확인해 달라고 알려 주세요.';

export const GLOBAL_COPY_UNAVAILABLE = '이 SDStudio에서는 조각 그룹을 전역으로 복사할 수 없습니다.';

export const GLOBAL_SOURCE_MISSING = (group: string) =>
  `전역에 「${group}」 조각 그룹이 (그 연산 직전에) 없습니다. piece_list(scope global)로 그룹 이름을 확인하세요.`;

export const COPY_NEED_GROUP_REVISION = (group: string) =>
  `이 프로젝트에 같은 이름의 「${group}」 그룹이 있어 그 그룹에 없는 조각만 더합니다 — 그 그룹의 revision(piece_list의 groups[].revision)이 필요합니다.`;

export const COPY_NEED_LIBRARY_REVISION = (group: string) =>
  `이 프로젝트에 「${group}」 그룹이 없어 새 그룹으로 복사합니다 — revision 대신 최상위 library_revision(piece_list의 libraryRevision)이 필요합니다.`;

/** import_global 뒤의 알림 — 불러온 사본이 먼저 쓰이고 전역을 고쳐도 반영되지 않음(가려짐 알림과 같은 말투) */
export const IMPORT_GLOBAL_NOTE = (groups: readonly string[]) =>
  `${groups.map((g) => `「${g}」`).join(', ')}: 불러온 조각은 이 프로젝트의 사본입니다 — 프롬프트에서는 같은 <그룹.이름> 의 전역 조각보다 이 프로젝트의 것이 먼저 쓰이고, 앞으로 전역 조각을 편집해도 이 프로젝트에는 반영되지 않습니다.`;

/** to_global 뒤의 알림 */
export const TO_GLOBAL_NOTE = (groups: readonly string[]) =>
  `전역 ${groups.map((g) => `「${g}」`).join(', ')}: 이제 모든 프로젝트가 이 전역 그룹의 조각을 <그룹.이름> 으로 쓸 수 있습니다(같은 <그룹.이름> 의 프로젝트 조각이 있는 프로젝트에서는 그 프로젝트의 것이 먼저 쓰임). 이 프로젝트의 그룹은 그대로입니다.`;

/** 복사로 옮기는 조각의 값 — multi 는 원본 값 그대로(없으면 없음 — 화면 복사의 toJSON 사본과 같은 저장 모양) */
function rawPieceCopy(p: { name: string; prompt?: string; multi?: boolean }): AgentPieceCopy {
  return { name: p.name, prompt: p.prompt ?? '', ...(p.multi !== undefined ? { multi: p.multi } : {}) };
}

/**
 * 받는 쪽 조각(to)에 없는 이름의 조각만 from 에서 골라 사본으로(적힌 순서). 이름이 겹치면 건너뛴다 — from 안에서 같은 이름이 여럿이면
 * 앞의 것만(화면 「병합(겹치는 조각 건너뛰기)」가 앞에서부터 하나씩 붙이며 보는 것과 같은 결과). 받는 쪽 조각은 읽기만.
 */
export function piecesToAdd(
  from: readonly { name: string; prompt?: string; multi?: boolean }[],
  to: readonly { name: string }[],
): { added: AgentPieceCopy[]; skipped: string[] } {
  let names = to.map((p) => p.name);
  let added: AgentPieceCopy[] = [];
  let skipped: string[] = [];
  for (const p of from) {
    if (names.includes(p.name)) {
      skipped = skipped.concat([p.name]);
      continue;
    }
    names = names.concat([p.name]);
    added = added.concat([rawPieceCopy(p)]);
  }
  return { added, skipped };
}

export const PIECE_TEXT_NOTE =
  '조각의 글을 편집하면 그 조각을 쓰는 모든 씬의 프롬프트가 함께 바뀝니다(씬의 revision은 그대로입니다 — 결과는 scene_read의 preview로 확인할 수 있음).';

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
    // library_revision 은 새 그룹을 만들 때만 쓰인다(add_group·새 그룹이 되는 import_global) — 개요의 createRevision 도 받는다
    const bad = addOnlyRevisionProblem(input.libraryRevision, libraryRevision, true);
    if (bad) problems = problems.concat([{ item: '조각 라이브러리(그룹 목록)', reason: bad }]);
  }
  let checked: string[] = [];
  // 그 이름의 그룹을 이 호출의 앞 연산이 새로 만드는가(add_group·새 그룹이 되는 import_global — 그 그룹에는 번호 없이)
  const createdBefore = (at: number, name: string) =>
    input.ops
      .slice(0, at)
      .some((o) => (o.op === 'add_group' && o.group.trim() === name) || (o.op === 'import_global' && copyTargetOf(o) === name && !live.has(name)));
  input.ops.forEach((op, at) => {
    if (op.op === 'add_group') return;
    // import_global 의 번호: 받는 프로젝트 그룹이 있으면 그 그룹의 revision, 없으면(새 그룹) library_revision — 있고 없음은 지금 라이브러리로
    if (op.op === 'import_global') {
      const target = copyTargetOf(op);
      if (!live.has(target)) {
        if (op.revision !== undefined || (input.libraryRevision === undefined && !createdBefore(at, target))) {
          problems = problems.concat([{ item: `ops[${at}] 「${target}」 그룹`, reason: COPY_NEED_LIBRARY_REVISION(target) }]);
        }
        return;
      }
      // new_name 이 이미 있는 이름이면 아래 이름 검사가 사유로 거절한다(번호와 무관)
      if (op.new_name !== undefined) return;
      if (op.revision === undefined) {
        problems = problems.concat([{ item: `ops[${at}] 「${target}」 그룹`, reason: COPY_NEED_GROUP_REVISION(target) }]);
        return;
      }
    }
    if (op.revision === undefined) return;
    const key = op.op === 'import_global' ? copyTargetOf(op) : op.group;
    if (checked.includes(key)) return;
    checked = checked.concat([key]);
    const lib = live.get(key);
    if (!lib) {
      problems = problems.concat([
        { item: `「${key}」 그룹`, reason: op.op !== 'to_global' && globalHas(global, key) ? GLOBAL_GROUP_REASON(key) : groupNotFound(session, key) },
      ]);
      return;
    }
    // 있던 그룹에 더하기만 하는 호출(그 그룹의 연산이 전부 add_piece·import_global)은 그룹을 읽지 않아도 된다 — 개요의 createRevision
    const addOnly = input.ops.every((o) => {
      if (o.op === 'add_group') return true;
      const k = o.op === 'import_global' ? copyTargetOf(o) : o.group;
      return k !== key || o.op === 'add_piece' || o.op === 'import_global';
    });
    const bad = addOnlyRevisionProblem(op.revision, pieceGroupRevision(project, 'project', key, lib), addOnly);
    if (bad) problems = problems.concat([{ item: `「${key}」 그룹`, reason: bad }]);
  });
  if (problems.length > 0) return { ok: false, result: refusal(ALL_OR_NOTHING_HEAD, problems) };

  // 사본(일반 객체) — multi 는 undefined 와 false 를 같게(생성 규칙·개정 번호와 같은 뜻)
  let groups: GroupCopy[] = Array.from(live.entries()).map(([name, lib]) => ({
    name,
    pieces: (lib?.pieces ?? []).map((p) => ({ name: p.name, prompt: p.prompt ?? '', multi: !!p.multi })),
  }));
  // 전역 사본(to_global 이 차례로 더하는 것을 뒤 연산이 보게)
  let globalGroups: GroupCopy[] = Array.from(global.entries()).map(([name, lib]) => ({
    name,
    pieces: (lib?.pieces ?? []).map((p) => ({ name: p.name, prompt: p.prompt ?? '', multi: !!p.multi })),
  }));
  let steps: AgentPieceStep[] = [];
  let globalSteps: AgentGlobalPieceStep[] = [];
  let views: PieceEditOpView[] = [];
  let edits: PromptFieldEdit[] = [];
  let touched: string[] = [];
  let globalTouched: string[] = [];
  const touch = (g: string) => {
    if (!touched.includes(g)) touched = touched.concat([g]);
  };
  // 전역을 읽지 못한 상태 — 조회가 없으면 확인할 수 없는 것으로 본다(성공한 것처럼 답하지 않는 쪽)
  const globalUnreadable = () => {
    try {
      return deps.globalPieceLoadFailed ? deps.globalPieceLoadFailed() === true : true;
    } catch {
      return true;
    }
  };
  // 사본(groups·globalGroups) 안의 조각 모양 — multi 는 undefined 와 false 를 같게
  const copyOf = (p: { name: string; prompt?: string; multi?: boolean }): PieceCopy => ({ name: p.name, prompt: p.prompt ?? '', multi: !!p.multi });
  const fail = (at: number, op: PieceEditOp, reason: string): Prepared<PieceEditPlan> => ({
    ok: false,
    result: refusal(ALL_OR_NOTHING_HEAD, [{ item: `ops[${at}](${at + 1}번째 연산) ${op.op}`, reason }]),
  });
  const groupMissing = (g: string) => (globalHas(global, g) ? GLOBAL_GROUP_REASON(g) : groupNotFound(session, g));

  for (let at = 0; at < input.ops.length; at++) {
    const op = input.ops[at];
    if (op.op === 'import_global' || op.op === 'to_global') {
      if (globalUnreadable()) return fail(at, op, GLOBAL_PIECES_UNREADABLE);
      if (op.op === 'to_global' && deps.writer && !deps.writer.sendPiecesToGlobal) return fail(at, op, GLOBAL_COPY_UNAVAILABLE);
      const toGlobal = op.op === 'to_global';
      // 보내는 쪽·받는 쪽(사본) — import_global = 전역 → 이 프로젝트, to_global = 이 프로젝트 → 전역
      const from = toGlobal ? groups.find((g) => g.name === op.group) : globalGroups.find((g) => g.name === op.group);
      if (!from) return fail(at, op, toGlobal ? groupNotFound(session, op.group) : GLOBAL_SOURCE_MISSING(op.group));
      // 옮기는 값은 보내는 쪽 원본에서 그대로(multi 가 없으면 없음 — 화면의 toJSON 사본과 같게). 한 호출 안에서 보내는 쪽은 바뀌지 않는다
      // (to_global 은 다른 op 와 섞이지 않아 이 프로젝트를 고치지 않고, import_global 은 전역을 고치지 않음)
      const sourcePieces: AgentPieceCopy[] = ((toGlobal ? live : global).get(op.group)?.pieces ?? []).map(rawPieceCopy);
      const receiving = toGlobal ? globalGroups : groups;
      const target = copyTargetOf(op);
      if (op.new_name !== undefined) {
        // 새 이름 = 받는 쪽에 새 그룹(이미 있으면 화면의 이름 입력 창과 같은 「같은 이름」 사유로 거절) + 참조 문법
        const problem =
          validateName(target, pieceGroupNameRules((n) => receiving.some((g) => g.name === n))) ?? pieceReferenceNameProblem(target, 'group');
        if (problem) return fail(at, op, problem);
      }
      const ri = receiving.findIndex((g) => g.name === target);
      let next: GroupCopy[];
      let view: PieceEditOpView;
      if (ri < 0) {
        // 받는 쪽에 그 이름이 없음 = 통째로 새 그룹(맨 끝 — 화면의 통째로 복사와 같음, 조각은 깊은 사본)
        const pieces = sourcePieces;
        const how = op.new_name !== undefined ? '새 이름' : '새로';
        next = receiving.concat([{ name: target, pieces: pieces.map(copyOf) }]);
        if (toGlobal) globalSteps = globalSteps.concat([{ kind: 'new_group', group: target, pieces, how }]);
        else steps = steps.concat([{ kind: 'import_group', group: target, pieces, how }]);
        view = { at, op: op.op, group: op.group, into: target, newGroup: true, added: pieces.map((p) => p.name), skipped: [], index: next.length - 1, changed: true };
      } else {
        // 같은 이름의 그룹이 있음 = 그 그룹에 없는 조각만 뒤에(겹치는 조각은 건너뜀 — 받는 쪽 글은 그대로)
        const cur = receiving[ri];
        const { added, skipped } = piecesToAdd(sourcePieces, cur.pieces);
        next = added.length > 0 ? receiving.map((g, i) => (i === ri ? { name: g.name, pieces: g.pieces.concat(added.map(copyOf)) } : g)) : receiving;
        if (added.length > 0) {
          if (toGlobal) globalSteps = globalSteps.concat([{ kind: 'append', group: target, pieces: added }]);
          else steps = steps.concat([{ kind: 'import_pieces', group: target, pieces: added }]);
        }
        view = { at, op: op.op, group: op.group, into: target, newGroup: false, added: added.map((p) => p.name), skipped, changed: added.length > 0 };
      }
      if (toGlobal) {
        globalGroups = next;
        // 보내는 프로젝트 그룹(번호를 대조한 그룹 — 결과에 지금 번호를 다시 싣는다)
        touch(op.group);
        if (view.changed && !globalTouched.includes(target)) globalTouched = globalTouched.concat([target]);
      } else {
        groups = next;
        if (view.changed) touch(target);
      }
      views = views.concat([view]);
      continue;
    }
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
    if (op.op === 'order') {
      const now = cur.pieces.map((p) => p.name);
      const dup = Array.from(new Set(now.filter((x, i) => now.indexOf(x) !== i)));
      if (dup.length > 0) return fail(at, op, PIECE_ORDER_DUPLICATE_NAMES(cur.name, dup));
      const bad = orderListProblem(op.names, now);
      if (bad) return fail(at, op, PIECE_ORDER_PROBLEM(cur.name, bad));
      const changed = op.names.some((x, i) => x !== now[i]);
      if (changed) {
        const next = { name: cur.name, pieces: op.names.map((x) => cur.pieces.find((p) => p.name === x) as PieceCopy) };
        groups = groups.map((g, i) => (i === gi ? next : g));
        steps = steps.concat([{ kind: 'order', group: cur.name, names: op.names.slice() }]);
        touch(cur.name);
      }
      views = views.concat([{ at, op: 'order', group: cur.name, names: op.names.slice(), changed }]);
      continue;
    }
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
  const imported = Array.from(new Set(changedViews.filter((v) => v.op === 'import_global').map((v) => v.into as string)));
  const sent = Array.from(new Set(changedViews.filter((v) => v.op === 'to_global').map((v) => v.into as string)));
  const notes = ([] as string[])
    .concat(shadowRefs.length > 0 ? [SHADOW_GLOBAL_NOTE(shadowRefs)] : [])
    .concat(alsoRefs.length > 0 ? [ALSO_IN_GLOBAL_NOTE(alsoRefs)] : [])
    .concat(changedViews.some((v) => v.op === 'edit_piece' && v.before !== v.after) ? [PIECE_TEXT_NOTE] : [])
    .concat(imported.length > 0 ? [IMPORT_GLOBAL_NOTE(imported)] : [])
    .concat(sent.length > 0 ? [TO_GLOBAL_NOTE(sent)] : []);
  // 지문 = 라이브러리 번호 + 건드린(있던) 그룹의 번호 + 단계(+ 전역 단계·받는 전역 그룹의 번호) — 작성 방식 검사 동안 사람이 고쳤으면
  // 두 번째 준비에서 달라진다(import_global 의 단계에는 전역에서 떠 온 값이 들어 있어 전역이 바뀌어도 달라진다)
  const liveRevisions = touched.map((g) => {
    const lib = live.get(g);
    return lib ? pieceGroupRevision(project, 'project', g, lib) : null;
  });
  const globalRevisions = globalTouched.map((g) => {
    const lib = global.get(g);
    return lib ? pieceGroupRevision(project, 'global', g, lib) : null;
  });
  return {
    ok: true,
    plan: {
      session,
      libraryRevision,
      steps,
      globalSteps,
      globalTouched,
      views,
      touched,
      finalGroups: groups.map((g) => g.name),
      notes,
      changed: changedViews.length > 0,
    },
    edits,
    fingerprint: JSON.stringify([libraryRevision, touched, liveRevisions, steps, globalTouched, globalRevisions, globalSteps]),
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
      if (v.op === 'order') return { op: 'order', group: v.group };
      if (v.op === 'import_global' || v.op === 'to_global') {
        // 화면 이름표의 방식 — 새 그룹(받는 이름이 보낸 이름과 같으면 「새로」, 다르면 「새 이름」) / 같은 이름 그룹에 더함 = 「병합」
        const into = v.into ?? v.group;
        return { op: v.op, group: into, how: v.newGroup ? (into === v.group ? '새로' : '새 이름') : '병합' };
      }
      return { op: 'edit_piece', group: v.group, name: v.name ?? '', textChanged: v.before !== v.after };
    });
}

function labelOf(deps: AgentReadDeps, plan: PieceEditPlan): string {
  return deps.writer ? deps.writer.undoLabels.pieceEdit(labelOpsOf(plan)) : '';
}

function applyPieceEditPlan(deps: AgentReadDeps, plan: PieceEditPlan): void {
  const writer = deps.writer;
  if (!writer) return;
  // to_global(전역 스택 1항목 — 앱 쪽 창)과 나머지(프로젝트 스택 1항목)는 한 호출에 섞이지 않는다(parse 가 거절)
  if (plan.globalSteps.length > 0) {
    if (!writer.sendPiecesToGlobal) throw new Error(GLOBAL_COPY_UNAVAILABLE);
    writer.sendPiecesToGlobal(plan.session, plan.globalSteps, labelOf(deps, plan));
    return;
  }
  writer.editPieces(plan.session, plan.steps, labelOf(deps, plan));
}

/** to_global 이 받은 전역 그룹의 지금 번호(piece_list scope global 의 revision 과 같은 값) */
function globalGroupRevisionsOf(deps: AgentReadDeps, plan: PieceEditPlan): { group: string; revision: string | null }[] {
  let global: ReadonlyMap<string, AgentPieceLibraryView> = new Map();
  try {
    global = deps.globalPieceLibrary() ?? new Map();
  } catch {
    /* 읽지 못하면 null */
  }
  return plan.globalTouched.map((g) => {
    const lib = global.get(g);
    return { group: g, revision: lib ? pieceGroupRevision(projectOf(plan.session), 'global', g, lib) : null };
  });
}

/** 건드린 그룹의 지금 번호(없는 그룹 = 미리보기에서 아직 안 만든 것 → null) */
function groupRevisionsOf(plan: PieceEditPlan): { group: string; revision: string | null }[] {
  const live = plan.session.library ?? new Map<string, AgentPieceLibraryView>();
  return plan.touched.map((g) => {
    const lib = live.get(g);
    return { group: g, revision: lib ? pieceGroupRevision(projectOf(plan.session), 'project', g, lib) : null };
  });
}

function previewPieceEdit(deps: AgentReadDeps, plan: PieceEditPlan, style: PromptStyleCheckResult): AgentToolResult {
  return sizedPreview({
    ok: true,
    preview: true,
    note: PREVIEW_NOTE,
    project: plan.session.name,
    changedCount: changedCountOf(plan),
    ops: plan.views,
    groupsAfter: plan.finalGroups,
    groups: groupRevisionsOf(plan),
    ...(plan.globalTouched.length > 0 ? { globalGroups: globalGroupRevisionsOf(deps, plan) } : {}),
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
    // to_global — 받은 전역 그룹의 새 번호(전역 쪽 번호는 요구하지 않지만 이어서 읽을 때 쓸 수 있게)
    ...(plan.globalTouched.length > 0 ? { globalGroups: globalGroupRevisionsOf(deps, plan) } : {}),
    libraryRevision: pieceLibraryRevision(projectOf(plan.session), Array.from((plan.session.library ?? new Map()).keys())),
    ...(plan.notes.length > 0 ? { notes: plan.notes } : {}),
    undo:
      plan.changed && deps.writer
        ? { label: labelOf(deps, plan) }
        : { label: null, note: '바뀐 것이 없어 되돌리기 기록도 없습니다.' },
    styleCheck: styleReport(style),
    ...(extra.savedNow ? { savedNow: true } : {}),
  };
  // 상한을 넘으면 글(전/후·새 글)을 뺀 모양으로
  const slim = (v: PieceEditOpView): PieceEditOpView => {
    const { text: _t, before: _b, after: _a, ...rest } = v;
    return rest;
  };
  return leanResult({ ...base, ops: plan.views }, () => ({ ...base, ops: plan.views.map(slim) }));
}

function steps(ctx: ActionContext<AgentReadDeps>, input: PieceEditInput) {
  const session = requireWriteSession(ctx.deps);
  return {
    session,
    prepare: () => preparePieceEdit(session, ctx.deps, input),
    preview: (plan: PieceEditPlan, style: PromptStyleCheckResult) => previewPieceEdit(ctx.deps, plan, style),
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
      targets: plan.views.filter((v) => v.changed).map((v) => v.reference ?? v.into ?? v.group),
    }),
  };
}

// ── 4. 행동 정의 ──

export const PIECE_EDIT_DESCRIPTION =
  '이 프로젝트의 프롬프트 조각 편집(ops를 순서대로 적용). 있던 그룹은 op마다 revision(piece_list의 groups[].revision), 방금 만든 그룹은 생략.\nadd_group(group): 최상위 library_revision(piece_list의 libraryRevision) 필요\nadd_piece(group, name, text?, multi?)\nedit_piece(group, name, text·multi): text = 새 글 전체. 글을 바꾸면 그 조각을 쓰는 모든 씬이 바뀜\norder(group, names): 그 그룹 조각 이름 전부를 새 순서로\nimport_global·to_global(group, new_name?): 전역에서·전역으로 그룹 복사, 같은 이름 그룹에는 없는 조각만 더함. to_global은 혼자만, import_global로 새 그룹이 생기면 library_revision\n' +
  PIECE_WHEN_TO_CREATE +
  ' 이름 변경·전역 조각 편집은 불가, 삭제는 delete.';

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
        description: 'project_overview의 createRevision도 됨.',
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
              enum: [...PIECE_EDIT_OP_NAMES],
            },
            group: {
              type: 'string',
              minLength: 1,
              maxLength: PIECE_GROUP_MAX_LENGTH,
            },
            name: {
              type: 'string',
              minLength: 1,
              maxLength: PIECE_NAME_MAX_LENGTH,
            },
            names: {
              type: 'array',
              minItems: 1,
              maxItems: PIECE_ORDER_MAX,
              items: { type: 'string', minLength: 1, maxLength: PIECE_NAME_MAX_LENGTH },
            },
            text: {
              type: 'string',
              maxLength: WRITE_TEXT_MAX_LENGTH,
            },
            multi: {
              type: 'boolean',
            },
            revision: {
              type: 'string',
              minLength: 1,
              maxLength: REVISION_MAX_LENGTH,
              description: '그 그룹에 add_piece·import_global만 하면 createRevision도 됨.',
            },
            new_name: {
              type: 'string',
              minLength: 1,
              maxLength: PIECE_GROUP_MAX_LENGTH,
              description: 'import_global·to_global: 받는 쪽에 이 이름의 새 그룹으로 복사(이미 있으면 거절)',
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
