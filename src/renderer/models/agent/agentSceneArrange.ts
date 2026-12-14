// AI 에이전트 A4 파트 3 — scene_manage(씬 목록 하나의 구성 편집: 빈 씬 추가·복제·순서·이름순 정렬). 순수 TypeScript — 앱은 deps(실행기)로만 고친다.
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
// · 개정 번호: 목록 번호(scene_read 의 listRevision)만 대조한다. 복제할 씬의 항목 번호는 요구하지 않는다(읽기만 하므로).
// · 충돌 대상(targets)은 비어 있다 — 추가·복제·순서는 열린 편집 창의 씬 객체·내용을 바꾸지 않는다(복제 원본은 읽기만,
//   Session.reorderScenes 는 Map 순서만 다시 세우고 씬 객체는 그대로). 사람이 입력 중인 곳을 가릴 수 없으면(unknown)은 그대로 거부된다.
// · 새 씬 이름은 프롬프트가 아니라 작성 방식 검사 대상이 아니다. 검사 대상은 add 의 처음 내용(columns)뿐이다(아래).
// · add 의 처음 내용(묶음 3 파트 3-9): columns = 열마다 조각 글 목록. 주면 그 열·조각으로 시작하고(조각의 처음 값은 조합 에디터의
//   열 추가·조각 추가와 같다 — sceneArrange.newGenerationSceneJSONWithColumns), 없으면 화면 「씬 추가」와 같은 빈 조각 하나.
//   빈 글이 아닌 조각 글은 다른 쓰기 도구와 같은 작성 방식 검사를 거친다(edits). 씬 네거티브·캐릭터 프롬프트·조각 이름·켬끔은
//   받지 않는다 — 결과의 created[].revision 으로 scene_prompt_edit·scene_slots_edit 를 이어 부른다. 해상도는 이 도구가 정하지 않는다.
// · 되돌리기: 실행기 arrangeScenes 한 번 = 바깥 묶음 하나(recordSceneOrder + recordScenesCreated) = 1항목. 추가·복제한 씬의 되돌림 = 휴지통행.
// · 배열 변경 메서드를 쓰지 않는다(소스 검사) — 사본은 concat·filter·slice 로만.
// · add_from(묶음 3 파트 3-8 의 씬 템플릿 불러오기를 묶음 6 갈래 B 에서 넓히고 op 이름을 바꿈 — 옛 이름의 별칭 없음) = 다른 프로젝트의 씬을
//   이 프로젝트 그 종류 목록 끝에. 원본 = 숨김 씬 템플릿(생성 씬만) 또는 보이는 일반 프로젝트(생성 씬·변형 씬). names = 가져올 씬(생략 = 그 종류
//   전부, 하나라도 원본에 없으면 전부 거부). 씬 복사는 사람의 씬 템플릿 「프로젝트로 복사」(TemplateService.importSceneTemplate)와 같고(결과 이미지 제외),
//   번호 규칙도 같다(sceneArrange.numberedSceneName — 「이름_1」부터). 원본 순서로 맨 끝에, 덮어쓰기 없음(on_conflict = number | skip).
//   원본 불러오기(비동기, 앱 쪽 실행기 sceneImportScenes)는 executeWrite **앞에서** 끝내고, 넣기는 같은 호출의 다른 연산과 함께
//   동기 구간에서(되돌리기 1항목 — 넣은 씬의 되돌림 = 휴지통행). 변형 씬의 첨부 파일(원본 이미지·마스크·바이브·레퍼런스)은 실행할 때만, 준비가
//   통과한 뒤 넣을 씬 몫을 executeWrite 앞에서 복사한다(사람의 「다른 프로젝트로 씬 복사」와 같은 copySceneAttachments — 같은 이름은 건너뜀,
//   되돌려도 남음). 같은 이름 판정은 화면(정확히 같은 이름)보다 엄격하게 대소문자·끝의 점/공백만 다른 이름도 겹침으로 본다(sameSceneFolderName).
//   원본 하나의 씬 수에는 따로 상한이 없다 — 결과는 공용 크기 상한(sizedResult·sizedPreview)을 따른다.
// · order = 그 종류 씬 이름 전부를 새 순서로(정확히 한 번씩 — 앞 연산 뒤의 목록 기준, 앞에서 add 한 씬 포함). 빠짐·모름·겹침이 하나라도 있으면
//   전부 거부(project_manage 의 order 와 같은 규칙·말투 — sceneOrderProblem). 지금 순서와 같으면 바뀐 것 없음. 실행기는 같은 묶음의
//   recordSceneOrder 안에서 Session.reorderScenes 한 번.
// · seed_set·seed_clear = name 씬이 든 시드 그룹의 그룹 시드 정하기·비우기(화면 그룹 시드 입력과 같은 setSceneSeedGroupSeed — 그룹의 모든 씬,
//   기록은 다른 시드 연산과 같은 editSeedGroups 묶음). 그룹은 그 연산 직전의 사본 기준(앞 op 의 seed_group 이 묶은 그룹도). 같은 값이면 바뀐 것 없음.
//   그룹 시드는 씬 meta 라 씬 개정 번호의 재료가 아니다(지문에 지금 그룹을 함께 넣는다).

import { suggestFolderCopyName } from '../copyName';
import { validateName } from '../nameRules';
import { movedOrder, nameSortMoves, numberedSceneName, sameSceneFolderName } from '../sceneArrange';
import { ActionInputError, readArgs } from './agentActions';
import type { ActionContext, ActionDef, AgentSceneRef } from './agentActions';
import type { AgentToolResult } from './agentEndpoint';
import { revisionOfScene, sceneListRevisionOfSession } from './agentRevision';
import { parseNewSceneContent } from './agentSceneWrite';
import { ADD_COLUMN_PIECES_MAX, ADD_COLUMNS_MAX, GROUP_SEED_MAX } from './agentToolDefs';
import { SCENE_CONTENT_FIELDS, sceneContentTextEdits } from '../sceneContentWrite';
import type { SceneContentSpec } from '../sceneContentWrite';
import { PROJECT_NAME_MAX_LENGTH, SCENE_NAME_MAX_LENGTH } from './agentToolDefs';
import {
  ALL_OR_NOTHING_HEAD,
  executeAsyncWrite,
  executeWrite,
  itemArray,
  itemString,
  addOnlyRevisionProblem,
  listRevisionProblem,
  PARTIAL_CHANGE_NOTE,
  PREVIEW_NOTE,
  readItemArgs,
  refusal,
  requireWriteSession,
  REVISION_MAX_LENGTH,
  sceneKindWord,
  sizedPreview,
  sizedResult,
  styleReport,
  WRITE_EDITS_MAX,
  WRITE_TEXT_MAX_LENGTH,
  writerAvailable,
} from './agentWriteShared';
import type { AgentArrangeLabelOp, AgentArrangeStep, AgentSceneAttachmentCopy, AgentSceneImportScenes, Prepared } from './agentWriteShared';
import type {
  AgentProjectListSnapshot,
  AgentReadDeps,
  AgentSceneBookmarkView,
  AgentSceneView,
  AgentSeedGroupView,
  AgentSessionView,
} from './agentReadTools';
import { projectScopeFrom, projectScopeMissing, scopeAllowsSource } from './agentProjectScope';
import type { PromptFieldEdit, PromptStyleCheckResult } from './promptStyleCheck';

export const SCENE_ARRANGE_OP_NAMES = [
  'add',
  'duplicate',
  'move',
  'sort_by_name',
  'add_from',
  'order',
  'seed_group',
  'seed_ungroup',
  'bookmark',
  'seed_set',
  'seed_clear',
] as const;
export type SceneArrangeOpName = (typeof SCENE_ARRANGE_OP_NAMES)[number];

export type SceneArrangeOp =
  | { op: 'add'; name: string; columns?: string[][]; content?: SceneContentSpec }
  | { op: 'duplicate'; name: string; newName?: string }
  | { op: 'move'; name: string; before?: string; to?: 'first' | 'last' }
  | { op: 'sort_by_name' }
  /** project = 원본(씬 템플릿 또는 다른 프로젝트), names = 가져올 씬(없음 = 그 종류 전부) */
  | { op: 'add_from'; project: string; names?: string[]; onConflict: 'number' | 'skip' }
  | { op: 'order'; names: string[] }
  /** names 를 새 시드 그룹으로(name 없음 — 2개 이상) 또는 name 씬이 든 그룹에 넣음 */
  | { op: 'seed_group'; names: string[]; name?: string }
  | { op: 'seed_ungroup'; names: string[] }
  /** 이 프로젝트의 씬 북마크를 name 씬으로(없음 = 풂) — 한 호출에 혼자만 */
  | { op: 'bookmark'; name?: string }
  /** name 씬이 든 시드 그룹의 그룹 시드를 정함(seed_set)·비움(seed_clear) — 그룹의 모든 씬 */
  | { op: 'seed_set'; name: string; seed: number }
  | { op: 'seed_clear'; name: string };

export interface SceneArrangeInput {
  type: 'scene' | 'inpaint';
  listRevision: string;
  ops: SceneArrangeOp[];
}

type OpKey = 'name' | 'new_name' | 'before' | 'to' | 'project' | 'on_conflict' | 'columns' | 'names' | 'seed' | 'scene';
const OP_KEYS: readonly OpKey[] = ['name', 'new_name', 'before', 'to', 'project', 'on_conflict', 'columns', 'names', 'seed', 'scene'];
const OP_NEEDS: Readonly<Record<SceneArrangeOpName, readonly OpKey[]>> = {
  add: ['name'],
  duplicate: ['name'],
  move: ['name'],
  sort_by_name: [],
  add_from: ['project'],
  order: ['names'],
  seed_group: ['names'],
  seed_ungroup: ['names'],
  bookmark: [],
  seed_set: ['name'],
  seed_clear: ['name'],
};
const OP_OPTIONAL: Readonly<Partial<Record<SceneArrangeOpName, readonly OpKey[]>>> = {
  add: ['columns', 'scene'],
  duplicate: ['new_name'],
  move: ['before', 'to'],
  add_from: ['names', 'on_conflict'],
  seed_group: ['name'],
  bookmark: ['name'],
  // seed 가 없을 때의 사유(비우려면 seed_clear)는 parse 가 따로 답한다
  seed_set: ['seed'],
};

export { ADD_COLUMN_PIECES_MAX, ADD_COLUMNS_MAX, GROUP_SEED_MAX };

export const BOOKMARK_ALONE_REASON =
  'bookmark는 한 호출에 혼자만 씁니다 — 북마크는 저장이 끝난 뒤 기록돼 다른 연산과 한 되돌리기 항목으로 묶을 수 없습니다. 다른 연산은 따로 부르세요.';
/** seed_group·seed_ungroup 의 names 상한 */
export const SEED_NAMES_MAX = 200;

export const FROM_TEMPLATE_INPAINT_REASON =
  "씬 템플릿에는 변형 씬이 없습니다 — 씬 템플릿에서는 생성 씬(type 'scene')만 가져옵니다. 변형 씬은 일반 프로젝트에서 가져오세요.";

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
    throw new ActionInputError(`${w}: columns는 ${shape}. 빈 씬을 만들려면 columns를 빼세요.`);
  }
  if (raw.length > ADD_COLUMNS_MAX) throw new ActionInputError(`${w}: columns는 열 ${ADD_COLUMNS_MAX}개까지입니다.`);
  return raw.map((column: unknown, c: number) => {
    if (!Array.isArray(column) || column.length === 0) {
      throw new ActionInputError(`${w}: columns[${c}]는 조각 글이 하나 이상 든 배열이어야 합니다(빈 열은 만들지 않습니다) — columns는 ${shape}.`);
    }
    if (column.length > ADD_COLUMN_PIECES_MAX) {
      throw new ActionInputError(`${w}: columns[${c}]는 조각 ${ADD_COLUMN_PIECES_MAX}개까지입니다.`);
    }
    return column.map((text: unknown, r: number) => {
      if (typeof text !== 'string' || text.length > WRITE_TEXT_MAX_LENGTH) {
        throw new ActionInputError(`${w}: columns[${c}][${r}]는 ${WRITE_TEXT_MAX_LENGTH}자 이하의 문자열이어야 합니다.`);
      }
      return text;
    });
  });
}

/** order 의 names — 이름 글 목록(1~ORDER_NAMES_MAX개). 빠짐·모름·겹침은 준비 단계가 그 연산 직전 목록과 대조한다. */
function parseOrderNames(raw: unknown, w: string): string[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new ActionInputError(`${w}: names는 그 종류 씬 이름 전부를 새 순서로 든 배열이어야 합니다(scene_read의 순서를 편집해서 넣으세요).`);
  }
  if (raw.length > ORDER_NAMES_MAX) throw new ActionInputError(`${w}: names는 ${ORDER_NAMES_MAX}개까지입니다.`);
  return raw.map((n: unknown, i: number) => {
    if (typeof n !== 'string' || n.length === 0 || n.length > SCENE_NAME_MAX_LENGTH) {
      throw new ActionInputError(`${w}: names[${i}]는 ${SCENE_NAME_MAX_LENGTH}자 이하의 비어 있지 않은 문자열이어야 합니다.`);
    }
    return n;
  });
}

/**
 * seed_group·seed_ungroup 의 names — 씬 이름 1~max개(기본 SEED_NAMES_MAX), 겹침 없음. 있는지는 준비 단계가 그 연산 직전 목록과 대조한다.
 * add_from 의 names(원본에서 가져올 씬)도 같은 모양(상한 ORDER_NAMES_MAX — 원본에 있는지는 준비 단계가 불러온 원본과 대조).
 */
function parseSeedNames(raw: unknown, w: string, max: number = SEED_NAMES_MAX): string[] {
  if (!Array.isArray(raw) || raw.length === 0) throw new ActionInputError(`${w}: names는 씬 이름 1개 이상의 배열이어야 합니다.`);
  if (raw.length > max) throw new ActionInputError(`${w}: names는 ${max}개까지입니다.`);
  const list = raw.map((n: unknown, i: number) => {
    if (typeof n !== 'string' || n.length === 0 || n.length > SCENE_NAME_MAX_LENGTH) {
      throw new ActionInputError(`${w}: names[${i}]는 ${SCENE_NAME_MAX_LENGTH}자 이하의 비어 있지 않은 문자열이어야 합니다.`);
    }
    return n;
  });
  const dup = list.find((n, i) => list.indexOf(n) !== i);
  if (dup !== undefined) throw new ActionInputError(`${w}: names에 「${dup}」가 두 번 있습니다.`);
  return list;
}

export function parseSceneArrange(args: unknown): SceneArrangeInput {
  const obj = readArgs(args, ['type', 'list_revision', 'ops']);
  const where = '입력';
  const typeRaw = obj.type;
  if (typeRaw !== undefined && typeRaw !== 'scene' && typeRaw !== 'inpaint') {
    throw new ActionInputError("type은 'scene' 또는 'inpaint'여야 합니다.");
  }
  const type = (typeRaw ?? 'scene') as 'scene' | 'inpaint';
  const listRevision = itemString(obj, 'list_revision', where, REVISION_MAX_LENGTH, { required: true, nonEmpty: true }) as string;
  const list = itemArray(obj, 'ops', WRITE_EDITS_MAX);
  const ops = list.map((raw, at): SceneArrangeOp => {
    const w = `ops[${at}]`;
    const o = readItemArgs(raw, w, ['op', ...OP_KEYS]);
    const op = o.op;
    if (typeof op !== 'string' || !(SCENE_ARRANGE_OP_NAMES as readonly string[]).includes(op)) {
      throw new ActionInputError(`${w}: op는 ${SCENE_ARRANGE_OP_NAMES.join('·')} 중 하나여야 합니다.`);
    }
    const n = op as SceneArrangeOpName;
    const needs = OP_NEEDS[n];
    const optional = OP_OPTIONAL[n] ?? [];
    for (const k of OP_KEYS) {
      if (needs.includes(k) && o[k] === undefined) throw new ActionInputError(`${w}: op '${n}'에는 ${k}가 필요합니다.`);
      if (!needs.includes(k) && !optional.includes(k) && o[k] !== undefined) {
        throw new ActionInputError(`${w}: op '${n}'에는 ${k}를 쓰지 않습니다.`);
      }
    }
    const str = (k: OpKey) => itemString(o, k, w, SCENE_NAME_MAX_LENGTH, { nonEmpty: true });
    switch (n) {
      case 'add': {
        const columns = o.columns !== undefined ? parseAddColumns(o.columns, w) : undefined;
        // scene = 새 씬에 함께 쓸 칸(네거티브·캐릭터 프롬프트·시드 — scene_write 와 같은 칸·같은 검사, 2026-12-14)
        const content = o.scene !== undefined ? parseNewSceneContent(o.scene, `${w}.scene`) : undefined;
        return {
          op: n,
          name: str('name') as string,
          ...(columns !== undefined ? { columns } : {}),
          ...(content !== undefined && Object.keys(content).length > 0 ? { content } : {}),
        };
      }
      case 'duplicate': {
        const newName = str('new_name');
        return { op: n, name: str('name') as string, ...(newName !== undefined ? { newName } : {}) };
      }
      case 'move': {
        const before = str('before');
        const to = o.to;
        if (to !== undefined && to !== 'first' && to !== 'last') {
          throw new ActionInputError(`${w}: to는 'first' 또는 'last'여야 합니다.`);
        }
        if ((before === undefined) === (to === undefined)) {
          throw new ActionInputError(`${w}: op 'move'에는 before(그 씬 바로 앞으로) 또는 to(first·last) 중 하나만 씁니다.`);
        }
        return { op: n, name: str('name') as string, ...(before !== undefined ? { before } : { to: to as 'first' | 'last' }) };
      }
      case 'add_from': {
        const project = itemString(o, 'project', w, PROJECT_NAME_MAX_LENGTH, { nonEmpty: true }) as string;
        const onConflict = o.on_conflict;
        if (onConflict !== undefined && onConflict !== 'number' && onConflict !== 'skip') {
          throw new ActionInputError(`${w}: on_conflict는 'number'(기본 — 「이름_1」처럼 번호를 붙임) 또는 'skip'(같은 이름은 넣지 않음)이어야 합니다.`);
        }
        const picked = o.names !== undefined ? parseSeedNames(o.names, w, ORDER_NAMES_MAX) : undefined;
        return { op: n, project, ...(picked !== undefined ? { names: picked } : {}), onConflict: (onConflict ?? 'number') as 'number' | 'skip' };
      }
      case 'order':
        return { op: n, names: parseOrderNames(o.names, w) };
      case 'seed_group': {
        const anchor = str('name');
        return { op: n, names: parseSeedNames(o.names, w), ...(anchor !== undefined ? { name: anchor } : {}) };
      }
      case 'seed_ungroup':
        return { op: n, names: parseSeedNames(o.names, w) };
      case 'bookmark': {
        const name = str('name');
        return { op: n, ...(name !== undefined ? { name } : {}) };
      }
      case 'seed_set': {
        const seed = o.seed;
        if (seed === undefined) throw new ActionInputError(`${w}: op 'seed_set'에는 seed가 필요합니다 — 그룹 시드를 비우려면 op 'seed_clear'를 쓰세요.`);
        if (typeof seed !== 'number' || !Number.isInteger(seed) || seed < 0 || seed > GROUP_SEED_MAX) {
          throw new ActionInputError(`${w}: seed는 0~${GROUP_SEED_MAX} 사이의 정수여야 합니다.`);
        }
        return { op: n, name: str('name') as string, seed };
      }
      case 'seed_clear':
        return { op: n, name: str('name') as string };
      default:
        return { op: 'sort_by_name' };
    }
  });
  if (ops.length > 1 && ops.some((op) => op.op === 'bookmark')) throw new ActionInputError(BOOKMARK_ALONE_REASON);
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
  /** add 에 scene 을 줬을 때: 함께 쓴 칸 이름 */
  content?: string[];
  /** add 에 처음 내용(columns)을 줬을 때: 조각 수(모든 열의 합) */
  pieces?: number;
  /** move: 옮기기 전 자리(0부터) */
  from_index?: number;
  /** 연산 뒤 그 씬의 자리(0부터 — add·duplicate·move) */
  index?: number;
  /** sort_by_name·order: 자리가 바뀐 씬 수 */
  moved?: number;
  /** add_from: 원본 프로젝트 이름 */
  project?: string;
  /** add_from: 원본이 숨김 씬 템플릿인가 */
  fromTemplate?: boolean;
  /** add_from: 넣은 씬(넣은 이름, 원본 순서) */
  added?: string[];
  /** add_from: 번호가 붙어 이름이 바뀐 씬(from = 원본 안 이름, to = 넣은 이름) */
  renamed?: { from: string; to: string }[];
  /** add_from: 같은 이름이 있어 넣지 않은 씬(on_conflict skip) */
  skipped?: string[];
  /** add_from: 원본 안에서 읽지 못해 뺀 씬 수(사람 경로도 건너뜀) — 0 이면 없음 */
  unreadable?: number;
  /** add_from 변형 씬: 첨부 파일 복사 결과(실행 때만 — copied = 새로 복사, skipped = 이 프로젝트에 이미 있어 그대로, missing = 원본에 없음·실패) */
  attachments?: AgentSceneAttachmentCopy;
  /** seed_group·seed_ungroup: 그룹이 실제로 바뀌는 씬(준 순서 — 이미 그 그룹이거나 그룹에 없던 씬은 빠짐) */
  names?: string[];
  /** seed_group: 새 그룹인가(false = name 씬의 그룹에 넣음) */
  newGroup?: boolean;
  /** seed_set: 정할 그룹 시드 */
  seed?: number;
  /** seed_set·seed_clear: 그 그룹의 이름표(같은 호출에서 새로 묶은 그룹이면 없음) */
  group?: string;
  changed: boolean;
}

/** 결과·미리보기의 시드 그룹 하나(label = 화면의 A·B… — 미리보기에서 새로 생길 그룹은 null). seed = 그룹 시드(있을 때만) */
export interface SeedGroupResultView {
  label: string | null;
  names: string[];
  hasSeed: boolean;
  seed?: number;
}

/** 불러 둔 add_from 원본(프로젝트 이름 → 앱 쪽 불러오기 결과 중 성공한 것) */
export type LoadedSceneSources = ReadonlyMap<string, Extract<AgentSceneImportScenes, { ok: true }>>;

/** 실행 때 미리 복사한 변형 씬 첨부 파일 결과(원본 프로젝트 이름 → 결과) — 준비 단계가 결과 줄에 싣는다 */
export type CopiedAttachments = ReadonlyMap<string, AgentSceneAttachmentCopy>;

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
  /** seed_group·seed_ungroup 이 있으면 연산 뒤 그 종류의 시드 그룹(사본에서 따라간 것 — 미리보기) */
  seedPreview?: SeedGroupResultView[];
}

export const SEED_GROUPS_UNREADABLE =
  '이 SDStudio에서는 시드 그룹을 읽을 수 없어 seed_group·seed_ungroup을 실행하지 않았습니다.';

/**
 * 시드 그룹 사본(준비 단계가 ops 를 따라가며 바꿔 보는 것). groupOf[씬 이름] = 그룹 열쇠('' = 그룹 없음), groups[열쇠] = 지금 이름표·시드 있음.
 * 있는 그룹의 열쇠 = 'g:'+id, 이번에 새로 만드는 그룹 = 'n:'+연산 번호. 배열·Map 변경 메서드를 쓰지 않는다(소스 검사).
 */
interface SeedSim {
  groupOf: Record<string, string>;
  groups: Record<string, { label: string | null; hasSeed: boolean; seed?: number }>;
  /** 열쇠가 생긴 순서(있는 그룹 = 이름표 순서, 새 그룹 = 연산 순서) */
  keys: string[];
}

function seedSimOf(groups: readonly AgentSeedGroupView[]): SeedSim {
  const sim: SeedSim = { groupOf: Object.create(null), groups: Object.create(null), keys: [] };
  for (const g of groups) {
    const key = `g:${g.id}`;
    sim.groups[key] = { label: g.label, hasSeed: g.hasSeed, ...(g.seed !== undefined ? { seed: g.seed } : {}) };
    sim.keys = sim.keys.concat([key]);
    for (const n of g.names) sim.groupOf[n] = key;
  }
  return sim;
}

/** 사본의 그룹 목록(빈 그룹은 뺌, 씬은 order 순서) */
function seedSimView(sim: SeedSim, order: readonly string[]): SeedGroupResultView[] {
  return sim.keys
    .map((key) => ({ ...sim.groups[key], names: order.filter((n) => sim.groupOf[n] === key) }))
    .filter((g) => g.names.length > 0)
    .map((g) => ({ label: g.label, names: g.names, hasSeed: g.hasSeed, ...(g.seed !== undefined ? { seed: g.seed } : {}) }));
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
  return `「${name}」 ${sceneKindWord(type)} 씬이 (그 연산 직전의) 목록에 없습니다(프로젝트 ${session.name}). scene_read로 이름을 확인하세요.`;
}

const sameOrder = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

const listed = (list: readonly string[]) => {
  const shown = list.slice(0, ORDER_PROBLEM_SHOW).map((n) => `「${n}」`).join(', ');
  return list.length > ORDER_PROBLEM_SHOW ? `${shown} 외 ${list.length - ORDER_PROBLEM_SHOW}개` : shown;
};

/**
 * order 의 names 가 그 종류 씬 이름 전부의 순열인가(project_manage 의 folderOrderProblem 과 같은 규칙·말투). 통과면 null.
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
  return `names는 ${kindWord} 씬 이름 전부(같은 호출에서 앞서 더한 씬 포함)를 한 번씩 넣은 순서여야 합니다 — ${parts.join(' / ')}. scene_read의 순서를 편집해서 넣으세요.`;
}

const isSeedOp = (op: SceneArrangeOp) =>
  op.op === 'seed_group' || op.op === 'seed_ungroup' || op.op === 'seed_set' || op.op === 'seed_clear';

/**
 * seedGroups = 지금 그 종류의 시드 그룹(deps.sceneSeedGroups — seed_group·seed_ungroup 이 있을 때만 쓴다). null = 읽을 수 없음
 * (seed 연산이 있으면 거부). 복제는 원본의 그룹을 따라간다(toJSON 재역직렬화가 meta 를 옮김), 추가·불러오기는 그룹 없음으로 본다.
 */
export function prepareSceneArrange(
  session: AgentSessionView,
  input: SceneArrangeInput,
  sources: LoadedSceneSources = new Map(),
  seedGroups: readonly AgentSeedGroupView[] | null = [],
  copied: CopiedAttachments = new Map(),
): Prepared<ArrangePlan> {
  const type = input.type;
  const map = type === 'scene' ? session.scenes : session.inpaints;
  const current = sceneListRevisionOfSession(session, type);
  // 끝에 더하기만 하는 호출(add·duplicate·add_from)은 목록을 읽지 않아도 된다 — 개요의 createRevision(같은 이름은 아래에서 거절)
  const addOnly = input.ops.every((o) => o.op === 'add' || o.op === 'duplicate' || o.op === 'add_from');
  const bad = addOnlyRevisionProblem(input.listRevision, current, addOnly);
  if (bad) {
    return { ok: false, result: refusal(ALL_OR_NOTHING_HEAD, [{ item: `${sceneKindWord(type)} 씬 목록`, reason: bad }]) };
  }
  const hasSeed = input.ops.some(isSeedOp);
  if (hasSeed && seedGroups === null) {
    return { ok: false, result: refusal(ALL_OR_NOTHING_HEAD, [{ item: '시드 그룹', reason: SEED_GROUPS_UNREADABLE }]) };
  }
  const sim = seedSimOf(seedGroups ?? []);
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
      const content = op.content;
      const contentFields = content ? SCENE_CONTENT_FIELDS.filter((f) => content[f] !== undefined) : [];
      steps = steps.concat([{ kind: 'add', name, ...(columns ? { columns } : {}), ...(content ? { content } : {}) }]);
      createdNames = createdNames.concat([name]);
      // 함께 쓰는 글(네거티브·캐릭터 프롬프트)도 작성 방식 검사 대상 — scene_write 와 같은 칸 이름
      if (content) edits = edits.concat(sceneContentTextEdits(name, {}, content, contentFields).filter((e) => e.after !== ''));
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
          ...(contentFields.length > 0 ? { content: contentFields } : {}),
          index: order.length - 1,
          changed: true,
        },
      ]);
    } else if (op.op === 'duplicate') {
      if (!order.includes(op.name)) return fail(at, op, notFound(session, type, op.name));
      // 새 이름: 주면 그 이름(앞뒤 공백 제거), 없으면 화면 「복제」와 같은 규칙(같은 종류 안 겹침)
      const name = op.newName !== undefined ? op.newName.trim() : suggestFolderCopyName(op.name, (n) => order.includes(n));
      const problem = newSceneNameProblem(name, order);
      if (problem) return fail(at, op, op.newName !== undefined ? problem : `자동으로 정한 새 이름 「${name}」: ${problem} new_name으로 이름을 정해 주세요.`);
      order = order.concat([name]);
      // 복제본은 원본의 시드 그룹을 따라간다(화면 복제와 같은 toJSON 재역직렬화가 meta 를 옮김)
      sim.groupOf[name] = sim.groupOf[op.name] ?? '';
      steps = steps.concat([{ kind: 'duplicate', from: op.name, name }]);
      createdNames = createdNames.concat([name]);
      views = views.concat([{ at, op: 'duplicate', name: op.name, new_name: name, index: order.length - 1, changed: true }]);
    } else if (op.op === 'move') {
      if (!order.includes(op.name)) return fail(at, op, notFound(session, type, op.name));
      const rest = order.filter((n) => n !== op.name);
      let index: number;
      if (op.before !== undefined) {
        if (op.before === op.name) return fail(at, op, '자기 자신의 앞으로는 옮길 수 없습니다 — before에는 다른 씬 이름을 쓰세요.');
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
    } else if (op.op === 'add_from') {
      if (op.project === session.name) return fail(at, op, sourceRefusalText({ ok: false, refusal: 'self' }));
      const src = sources.get(op.project);
      if (!src) return fail(at, op, sourceRefusalText({ ok: false, refusal: 'load-failed' }));
      if (src.fromTemplate && type !== 'scene') return fail(at, op, FROM_TEMPLATE_INPAINT_REASON);
      // names = 가져올 씬(원본 순서로 넣음). 하나라도 원본에 없으면(읽지 못한 씬 포함) 전부 거부
      const picked = op.names;
      if (picked !== undefined) {
        const unknown = picked.filter((n) => !src.scenes.some((sc) => sc.name === n));
        if (unknown.length > 0) {
          return fail(
            at,
            op,
            `「${op.project}」의 ${sceneKindWord(type)} 씬 목록에 없는(또는 읽지 못한) 이름: ${listed(unknown)}. 원본을 project_open으로 열어 scene_read로 확인하세요.`,
          );
        }
      }
      const chosen = picked === undefined ? src.scenes : src.scenes.filter((sc) => picked.includes(sc.name));
      // 같은 이름 = 정확히 같거나 대소문자·끝의 점/공백만 다름(화면보다 엄격 — 같은 이미지 폴더가 되므로)
      const taken = (n: string) => order.includes(n) || order.some((o) => sameSceneFolderName(o, n));
      let added: string[] = [];
      let renamed: { from: string; to: string }[] = [];
      let skipped: string[] = [];
      for (const sc of chosen) {
        const clash = taken(sc.name);
        if (clash && op.onConflict === 'skip') {
          skipped = skipped.concat([sc.name]);
          continue;
        }
        // 화면 「프로젝트로 복사」와 같은 번호 규칙(「이름_1」부터 빈 번호)
        const name = clash ? numberedSceneName(sc.name, taken) : sc.name;
        const problem = newSceneNameProblem(name, order);
        if (problem) return fail(at, op, `「${op.project}」의 씬 「${sc.name}」${name !== sc.name ? `(새 이름 「${name}」)` : ''}: ${problem}`);
        order = order.concat([name]);
        steps = steps.concat([{ kind: 'import', project: op.project, from: sc.name, name, make: sc.make }]);
        createdNames = createdNames.concat([name]);
        added = added.concat([name]);
        if (name !== sc.name) renamed = renamed.concat([{ from: sc.name, to: name }]);
      }
      views = views.concat([
        {
          at,
          op: 'add_from',
          project: op.project,
          fromTemplate: src.fromTemplate,
          added,
          renamed,
          skipped,
          ...(src.unreadable > 0 ? { unreadable: src.unreadable } : {}),
          ...(copied.has(op.project) ? { attachments: copied.get(op.project) } : {}),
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
    } else if (op.op === 'seed_group' || op.op === 'seed_ungroup') {
      const missing = op.names.find((n) => !order.includes(n));
      if (missing !== undefined) return fail(at, op, notFound(session, type, missing));
      if (op.op === 'seed_ungroup') {
        const leaving = op.names.filter((n) => (sim.groupOf[n] ?? '') !== '');
        for (const n of leaving) sim.groupOf[n] = '';
        if (leaving.length > 0) steps = steps.concat([{ kind: 'seed_leave', names: leaving }]);
        views = views.concat([{ at, op: 'seed_ungroup', names: leaving, changed: leaving.length > 0 }]);
      } else if (op.name === undefined) {
        // 새 그룹 — 화면 메뉴 「새 그룹으로 묶기」와 같이 2개 이상(다른 그룹에 있던 씬은 그 그룹에서 빠져 새 그룹으로)
        if (op.names.length < 2) {
          return fail(at, op, '새 시드 그룹은 씬 2개 이상으로 만듭니다 — 있는 그룹에 넣으려면 name에 그 그룹의 씬 하나를 주세요.');
        }
        const key = `n:${at}`;
        sim.groups[key] = { label: null, hasSeed: false };
        sim.keys = sim.keys.concat([key]);
        for (const n of op.names) sim.groupOf[n] = key;
        steps = steps.concat([{ kind: 'seed_new', names: op.names }]);
        views = views.concat([{ at, op: 'seed_group', names: op.names, newGroup: true, changed: true }]);
      } else {
        if (!order.includes(op.name)) return fail(at, op, notFound(session, type, op.name));
        const key = sim.groupOf[op.name] ?? '';
        if (key === '') {
          return fail(
            at,
            op,
            `「${op.name}」 씬은 시드 그룹에 없습니다(그 연산 직전 기준) — name에는 넣을 그룹에 이미 든 씬을 주세요. 새 그룹은 name 없이 names 2개 이상으로 만듭니다.`,
          );
        }
        const joining = op.names.filter((n) => (sim.groupOf[n] ?? '') !== key);
        for (const n of joining) sim.groupOf[n] = key;
        if (joining.length > 0) steps = steps.concat([{ kind: 'seed_join', anchor: op.name, names: joining }]);
        views = views.concat([{ at, op: 'seed_group', name: op.name, names: joining, newGroup: false, changed: joining.length > 0 }]);
      }
    } else if (op.op === 'seed_set' || op.op === 'seed_clear') {
      // 그룹 시드 값 — 화면 그룹 시드 입력과 같은 setSceneSeedGroupSeed(그룹의 모든 씬). 그룹은 그 연산 직전의 사본 기준(앞 op 가 묶은 그룹도)
      if (!order.includes(op.name)) return fail(at, op, notFound(session, type, op.name));
      const key = sim.groupOf[op.name] ?? '';
      if (key === '') {
        return fail(at, op, `「${op.name}」 씬은 시드 그룹에 없습니다(그 연산 직전 기준) — 먼저 seed_group으로 묶으세요(같은 호출의 앞 op로 묶어도 됩니다).`);
      }
      const g = sim.groups[key];
      const seed = op.op === 'seed_set' ? op.seed : undefined;
      // 비우기: 시드가 있었으면 바뀜 / 정하기: 값이 다르면 바뀜
      const changed = seed === undefined ? g.hasSeed : !(g.hasSeed && g.seed === seed);
      sim.groups[key] = { label: g.label, hasSeed: seed !== undefined, ...(seed !== undefined ? { seed } : {}) };
      if (changed) steps = steps.concat([{ kind: 'seed_value', anchor: op.name, ...(seed !== undefined ? { seed } : {}) }]);
      views = views.concat([
        {
          at,
          op: op.op,
          name: op.name,
          ...(seed !== undefined ? { seed } : {}),
          ...(g.label !== null ? { group: g.label } : {}),
          changed,
        },
      ]);
    } else if (op.op === 'bookmark') {
      // parse 가 혼자만 오게 하고, 실행은 bookmarkSteps(기다림이 끼는 길)가 맡는다 — 여기로 오지 않는다
      return fail(at, op, BOOKMARK_ALONE_REASON);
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
    plan: {
      session,
      type,
      listRevision: current,
      steps,
      views,
      createdNames,
      finalOrder: order,
      changed,
      hasText: edits.length > 0,
      ...(hasSeed ? { seedPreview: seedSimView(sim, order) } : {}),
    },
    // 새 씬 이름은 프롬프트가 아니다 — 작성 방식 검사 대상은 add 의 처음 내용(columns)뿐
    edits,
    // 시드 그룹은 목록 번호 재료가 아니라(씬 meta) 지금 그룹을 지문에 함께 — 검사 도중 사람이 그룹을 바꾸면 고치지 않는다
    fingerprint: JSON.stringify([current, steps, order, hasSeed ? seedGroups : null]),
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
        case 'add_from':
          return { op: 'add_from', project: v.project ?? '', fromTemplate: v.fromTemplate === true, count: (v.added ?? []).length };
        case 'order':
          return { op: 'order' };
        case 'seed_group':
        case 'seed_ungroup':
          return { op: v.op, count: (v.names ?? []).length };
        case 'seed_set':
        case 'seed_clear':
          return { op: v.op, label: v.group ?? null };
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
    ...(plan.seedPreview ? { seedGroups: plan.seedPreview } : {}),
    ...(plan.hasText ? { styleCheck: styleReport(style, 'preview') } : {}),
  });
}

/** 실행 뒤 그 종류의 시드 그룹(실제 값 — 이름표는 화면과 같음). 못 읽으면 null. */
function seedGroupsNow(deps: AgentReadDeps, plan: ArrangePlan): SeedGroupResultView[] | null {
  try {
    const groups = deps.sceneSeedGroups?.(plan.session, plan.type);
    return groups
      ? groups.map((g) => ({ label: g.label, names: Array.from(g.names), hasSeed: g.hasSeed, ...(g.seed !== undefined ? { seed: g.seed } : {}) }))
      : null;
  } catch {
    return null;
  }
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
        ? { label: labelOf(deps, plan), note: '추가·복제한 씬은 되돌리면 휴지통으로 갑니다.' }
        : { label: null, note: '바뀐 것이 없어 되돌리기 기록도 없습니다.' },
    ...(plan.seedPreview ? { seedGroups: seedGroupsNow(deps, plan) } : {}),
    ...(plan.hasText ? { styleCheck: styleReport(style) } : {}),
    ...(extra.savedNow ? { savedNow: true } : {}),
  };
  return sizedResult({ ...base, ops: plan.views }, () => ({
    ...base,
    ops: plan.views.map(({ at, op, changed, project, added, renamed, skipped, attachments }) => ({
      at,
      op,
      changed,
      ...(project !== undefined
        ? { project, addedCount: (added ?? []).length, renamedCount: (renamed ?? []).length, skippedCount: (skipped ?? []).length }
        : {}),
      ...(attachments !== undefined ? { attachments } : {}),
    })),
  }));
}

/** add_from 원본을 불러오지 못한 사유(아무것도 바꾸지 않음) */
export function sourceRefusalText(r: Extract<AgentSceneImportScenes, { ok: false }>): string {
  const d = r.detail ? `(${r.detail})` : '';
  switch (r.refusal) {
    case 'not-found':
      return '그 이름의 프로젝트가 없습니다 — project_list로 이름을 확인하세요(씬 템플릿은 sceneTemplates에).';
    case 'internal':
      return '앱 내부용 숨김 프로젝트라 가져올 수 없습니다.';
    case 'template-inpaint':
      return FROM_TEMPLATE_INPAINT_REASON;
    case 'self':
      return '지금 열린 프로젝트 자신에서는 가져올 수 없습니다(같은 프로젝트 안은 duplicate).';
    case 'other-window':
      return '그 프로젝트가 다른 SDStudio 창에 열려 있어 가져오지 않았습니다(디스크의 것이 낡았을 수 있음) — 그 창에서 닫은 뒤 다시 부르세요.';
    case 'unavailable':
      return `씬 템플릿 지정 목록을 읽지 못해 원본을 가릴 수 없습니다${d}.`;
    case 'empty':
      return `가져올 씬이 없습니다${d} — 원본에 그 종류(type)의 씬이 없습니다.`;
    default:
      return `원본 프로젝트를 불러오지 못했습니다${d}.`;
  }
}

type SourceLoad = { ok: true; sources: LoadedSceneSources } | { ok: false; result: AgentToolResult };

/**
 * add_from 의 원본을 executeWrite 앞에서 불러 둔다(비동기 — 넣기는 동기 구간에서). 아무것도 쓰지 않는다.
 * 하나라도 못 불러오면 전부 거부(사유를 원본마다).
 */
async function loadSources(ctx: ActionContext<AgentReadDeps>, input: SceneArrangeInput): Promise<SourceLoad> {
  let names: string[] = [];
  for (const op of input.ops) if (op.op === 'add_from' && !names.includes(op.project)) names = names.concat([op.project]);
  if (names.length === 0) return { ok: true, sources: new Map() };
  const session = requireWriteSession(ctx.deps);
  const writer = ctx.deps.writer;
  if (!writer?.sceneImportScenes) {
    return { ok: false, result: refusal(ALL_OR_NOTHING_HEAD, [{ item: 'add_from', reason: '이 SDStudio에서는 다른 프로젝트의 씬 가져오기를 쓸 수 없습니다.' }]) };
  }
  let problems: { item: string; reason: string }[] = [];
  let loaded: [string, Extract<AgentSceneImportScenes, { ok: true }>][] = [];
  // 열람 범위(agentProjectScope.ts): 범위 밖 프로젝트는 원본으로 읽지 않는다(씬 템플릿은 어느 단계에서나 재료). 목록을 못 읽으면 막는다
  let outside: string[] = [];
  if (ctx.deps.projectScopeLevel) {
    let snap: AgentProjectListSnapshot | undefined;
    try {
      snap = ctx.deps.projectList?.();
    } catch {
      snap = undefined;
    }
    const scope = snap ? projectScopeFrom(ctx.deps, snap) : null;
    outside = names.filter((n) => !snap || (scope !== null && n !== session.name && !scopeAllowsSource(scope, snap, n)));
  }
  for (const name of names) {
    if (outside.includes(name)) {
      problems = problems.concat([{ item: `원본 「${name}」`, reason: projectScopeMissing(name) }]);
      continue;
    }
    let r: AgentSceneImportScenes;
    try {
      r = await writer.sceneImportScenes(name, input.type, session);
    } catch (e) {
      r = { ok: false, refusal: 'load-failed', detail: e instanceof Error && e.message ? e.message : String(e) };
    }
    if (r.ok) loaded = loaded.concat([[name, r]]);
    else problems = problems.concat([{ item: `원본 「${name}」`, reason: sourceRefusalText(r) }]);
  }
  if (problems.length > 0) return { ok: false, result: refusal(ALL_OR_NOTHING_HEAD, problems) };
  return { ok: true, sources: new Map(loaded) };
}

/**
 * 변형 씬 첨부 파일을 미리 복사한다(실행 때만 — 계획 모드는 부르지 않음). 준비를 한 번 돌려 통과할 때만, 넣을 씬(건너뛸 씬 제외) 몫만.
 * 씬을 넣기 전에 복사해 새 씬이 없는 파일을 가리키는 순간을 만들지 않는다(사람의 씬 복사와 같은 순서). 복사한 뒤 실행이 거부되면 파일만 남는다
 * (uuid 이름 — 되돌린 뒤와 같은 상태). 복사 실패는 던지지 않고 missing 으로 센다.
 */
async function copyAttachmentsFirst(
  ctx: ActionContext<AgentReadDeps>,
  input: SceneArrangeInput,
  sources: LoadedSceneSources,
): Promise<CopiedAttachments> {
  if (!Array.from(sources.values()).some((s) => s.copyAttachments)) return new Map();
  const dry = steps(ctx, input, sources).prepare();
  if (!dry.ok) return new Map();
  let out: [string, AgentSceneAttachmentCopy][] = [];
  for (const [project, src] of Array.from(sources.entries())) {
    if (!src.copyAttachments) continue;
    const from = dry.plan.steps.flatMap((st) => (st.kind === 'import' && st.project === project ? [st.from] : []));
    if (from.length === 0) continue;
    let stats: AgentSceneAttachmentCopy;
    try {
      stats = await src.copyAttachments(from);
    } catch {
      stats = { copied: 0, skipped: 0, missing: from.length };
    }
    out = out.concat([[project, stats]]);
  }
  return new Map(out);
}

// ── 씬 북마크(bookmark — 기다림이 끼는 길, 한 호출에 혼자만) ──
//
// 프로젝트당 북마크 하나(전역 bookmarks.json). 목록 번호는 다른 연산과 같이 대조하고(북마크 자체는 번호 재료가 아님), 지금 북마크를
// 지문에 넣어 검사 도중 사람이 바꾸면 고치지 않는다. 저장은 실행기 setSceneBookmark(앱 쪽 sceneStructureUndo.setSceneBookmarkRecorded —
// 토글과 같은 service.run·이름표, 저장이 끝난 뒤 기록 = 되돌리기 1항목). 열린 편집 창의 씬을 바꾸지 않아 대상 씬은 없다.

export const BOOKMARK_UNREADABLE = '이 SDStudio에서는 씬 북마크를 읽거나 쓸 수 없어 bookmark를 실행하지 않았습니다.';

interface BookmarkPlan {
  session: AgentSessionView;
  type: 'scene' | 'inpaint';
  listRevision: string;
  before: AgentSceneBookmarkView | null;
  after: AgentSceneBookmarkView | null;
  changed: boolean;
}

const sameBookmark = (a: AgentSceneBookmarkView | null, b: AgentSceneBookmarkView | null) =>
  a?.name === b?.name && a?.type === b?.type;

export function prepareSceneBookmark(session: AgentSessionView, input: SceneArrangeInput, deps: AgentReadDeps): Prepared<BookmarkPlan> {
  const type = input.type;
  const op = input.ops[0] as Extract<SceneArrangeOp, { op: 'bookmark' }>;
  const current = sceneListRevisionOfSession(session, type);
  const bad = listRevisionProblem(input.listRevision, current);
  if (bad) return { ok: false, result: refusal(ALL_OR_NOTHING_HEAD, [{ item: `${sceneKindWord(type)} 씬 목록`, reason: bad }]) };
  const item = `ops[0](1번째 연산) bookmark`;
  if (!deps.sceneBookmark || !deps.writer?.setSceneBookmark) {
    return { ok: false, result: refusal(ALL_OR_NOTHING_HEAD, [{ item, reason: BOOKMARK_UNREADABLE }]) };
  }
  let before: AgentSceneBookmarkView | null;
  try {
    const b = deps.sceneBookmark(session);
    before = b ? { name: b.name, type: b.type } : null;
  } catch {
    return { ok: false, result: refusal(ALL_OR_NOTHING_HEAD, [{ item, reason: BOOKMARK_UNREADABLE }]) };
  }
  if (op.name !== undefined && !(type === 'scene' ? session.scenes : session.inpaints).has(op.name)) {
    return { ok: false, result: refusal(ALL_OR_NOTHING_HEAD, [{ item, reason: notFound(session, type, op.name) }]) };
  }
  const after: AgentSceneBookmarkView | null = op.name !== undefined ? { name: op.name, type } : null;
  return {
    ok: true,
    plan: { session, type, listRevision: current, before, after, changed: !sameBookmark(before, after) },
    edits: [],
    fingerprint: JSON.stringify([current, before, after]),
  };
}

function bookmarkOpView(plan: BookmarkPlan) {
  return { at: 0, op: 'bookmark' as const, ...(plan.after ? { name: plan.after.name } : {}), changed: plan.changed };
}

function bookmarkSteps(ctx: ActionContext<AgentReadDeps>, input: SceneArrangeInput) {
  const session = requireWriteSession(ctx.deps);
  const label = (plan: BookmarkPlan, done: string | null) =>
    done ?? (plan.after ? `씬 북마크: ${plan.after.name}` : `씬 북마크 해제: ${plan.before?.name ?? ''}`);
  return {
    session,
    prepare: () => prepareSceneBookmark(session, input, ctx.deps),
    preview: (plan: BookmarkPlan) =>
      sizedPreview({
        ok: true,
        preview: true,
        note: PREVIEW_NOTE,
        project: plan.session.name,
        type: plan.type,
        changedCount: plan.changed ? 1 : 0,
        ops: [bookmarkOpView(plan)],
        sceneBookmark: plan.after,
        listRevision: plan.listRevision,
      }),
    hasChanges: (plan: BookmarkPlan) => plan.changed,
    // 씬 객체·내용을 바꾸지 않는다(전역 파일의 프로젝트 칸 하나) — 대상 씬 없음
    targets: () => ({ scenes: [] as AgentSceneRef[], workflow: false }),
    // 첫 await 전에 실행기 호출이 시작된다(그 안의 service.run 이 저장을 바로 시작 — executeAsyncWrite 규칙 1)
    applyAsync: (plan: BookmarkPlan) => {
      const set = ctx.deps.writer?.setSceneBookmark;
      if (!set) return Promise.reject(new Error(BOOKMARK_UNREADABLE));
      return set(plan.session, plan.after ?? undefined);
    },
    report: (
      plan: BookmarkPlan,
      _style: PromptStyleCheckResult,
      extra: { savedNow: boolean; outcome: { changed: boolean; label: string | null } | null },
    ) => {
      const changed = !!extra.outcome?.changed;
      let now: AgentSceneBookmarkView | null = plan.before;
      try {
        const b = ctx.deps.sceneBookmark?.(plan.session);
        now = b ? { name: b.name, type: b.type } : null;
      } catch {
        now = changed ? plan.after : plan.before;
      }
      return sizedResult(
        {
          ok: true,
          project: plan.session.name,
          type: plan.type,
          changedCount: changed ? 1 : 0,
          ops: [{ ...bookmarkOpView(plan), changed }],
          sceneBookmark: now,
          listRevision: sceneListRevisionOfSession(plan.session, plan.type),
          undo: changed
            ? { label: label(plan, extra.outcome?.label ?? null) }
            : { label: null, note: '바뀐 것이 없어 되돌리기 기록도 없습니다.' },
          ...(extra.savedNow ? { savedNow: true } : {}),
        },
        () => ({ ok: true, project: plan.session.name, changedCount: changed ? 1 : 0, sceneBookmark: now }),
      );
    },
    reportFailure: (plan: BookmarkPlan, error: unknown) =>
      refusal(
        `씬 북마크를 저장하지 못했습니다: ${error instanceof Error && error.message ? error.message : String(error)} ${PARTIAL_CHANGE_NOTE}`,
        [],
        { project: plan.session.name },
      ),
    // 북마크 값은 메모리에서 먼저 바뀐 뒤 저장된다 — 저장이 실패해도 메모리 값은 바뀌었을 수 있다
    mayHaveChangedOnFailure: () => true,
    activity: (plan: BookmarkPlan, outcome: { changed: boolean; label: string | null }) => ({
      tool: 'scene_manage' as const,
      label: label(plan, outcome.label),
      changedCount: 1,
      targets: [plan.after?.name ?? plan.before?.name ?? ''].filter((n) => n !== ''),
    }),
  };
}

async function runSceneArrange(input: SceneArrangeInput, ctx: ActionContext<AgentReadDeps>, previewOnly: boolean): Promise<AgentToolResult> {
  if (input.ops[0]?.op === 'bookmark') return executeAsyncWrite(ctx, bookmarkSteps(ctx, input), previewOnly);
  const loaded = await loadSources(ctx, input);
  if (!loaded.ok) return loaded.result;
  const copied = previewOnly ? new Map() : await copyAttachmentsFirst(ctx, input, loaded.sources);
  return executeWrite(ctx, steps(ctx, input, loaded.sources, copied), previewOnly);
}

function steps(
  ctx: ActionContext<AgentReadDeps>,
  input: SceneArrangeInput,
  sources: LoadedSceneSources,
  copied: CopiedAttachments = new Map(),
) {
  const session = requireWriteSession(ctx.deps);
  const seedGroups = (): readonly AgentSeedGroupView[] | null => {
    if (!input.ops.some(isSeedOp)) return [];
    const read = ctx.deps.sceneSeedGroups;
    if (!read) return null;
    try {
      return read(session, input.type);
    } catch {
      return null;
    }
  };
  return {
    session,
    prepare: () => prepareSceneArrange(session, input, sources, seedGroups(), copied),
    preview: (plan: ArrangePlan, style: PromptStyleCheckResult) => previewSceneArrange(plan, style),
    apply: (plan: ArrangePlan) => applyArrangePlan(ctx.deps, plan),
    report: (plan: ArrangePlan, style: PromptStyleCheckResult, extra: { savedNow: boolean }) =>
      reportSceneArrange(ctx.deps, plan, style, extra),
    hasChanges: (plan: ArrangePlan) => plan.changed,
    // 추가·복제·순서는 열린 편집 창의 씬을 바꾸지 않는다(머리 주석) — 대상 씬 없음
    targets: () => ({ scenes: [] as AgentSceneRef[], workflow: false }),
    activity: (plan: ArrangePlan) => ({
      tool: 'scene_manage' as const,
      label: labelOf(ctx.deps, plan),
      changedCount: changedCountOf(plan),
      targets:
        plan.createdNames.length > 0
          ? plan.createdNames
          : plan.views.filter((v) => v.changed).flatMap((v) => (v.names && v.names.length > 0 ? v.names : v.name ? [v.name] : [])),
    }),
  };
}

// ── 4. 행동 정의 ──

const NAME_PROP = () => ({ type: 'string', minLength: 1, maxLength: SCENE_NAME_MAX_LENGTH });

export const SCENE_ARRANGE_DESCRIPTION =
  '씬 목록 편집(ops를 순서대로 적용). list_revision = scene_read의 listRevision.\nadd(name, columns?): 생성 씬을 끝에. columns = 처음 내용, 열마다 조각 글 [[글, …], …], 생략 = 빈 조각 하나\nduplicate(name, new_name?): 복제(이미지 제외)\nmove(name, before 또는 to 중 하나): before = 그 씬 앞\nsort_by_name\norder(names): 그 종류 씬 이름 전부를 새 순서로\nadd_from(project = 씬 템플릿·다른 프로젝트, names?, on_conflict?): 그 씬들을 끝에(이미지 제외). names 생략 = 전부\nseed_group(names, name?): 새 시드 그룹으로 묶음(2개 이상). name을 주면 그 씬이 든 그룹에 넣음\nseed_ungroup(names)\nseed_set(name, seed)·seed_clear(name): 그 씬 그룹의 시드\nbookmark(name?): 프로젝트의 씬 북마크 하나를 그 씬으로, 생략 = 풂. 이 op은 혼자만\n삭제는 delete, 이름 변경은 scene_rename.';

export const SCENE_ARRANGE_DEF: ActionDef<SceneArrangeInput, AgentToolResult, AgentReadDeps> = {
  name: 'scene_manage',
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
        description: 'add·duplicate·add_from만 하는 호출은 project_overview의 createRevision도 됨.',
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
            project: { type: 'string', minLength: 1, maxLength: PROJECT_NAME_MAX_LENGTH },
            on_conflict: { type: 'string', enum: ['number', 'skip'], description: '같은 이름이 있을 때: number(기본) = 「이름_1」로 넣음, skip = 넣지 않음.' },
            names: { type: 'array', minItems: 1, maxItems: ORDER_NAMES_MAX, items: NAME_PROP() },
            seed: { type: 'integer', minimum: 0, maximum: GROUP_SEED_MAX },
            scene: { type: 'object', description: 'add: 새 씬에 함께 쓸 scene_write의 칸(sceneUC·sceneCharacterPrompts·sceneCharacterPromptMode 등).' },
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
