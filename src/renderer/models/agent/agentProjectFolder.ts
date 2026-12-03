// AI 에이전트 덩어리 1 묶음 3 — 프로젝트 폴더 정리(project_folder). 순수 TypeScript.
//
// · 조작 = 폴더 만들기(create)·프로젝트를 폴더로(move)·폴더 색(color)·폴더 순서(order)·즐겨찾기(favorite). 폴더 이름 변경·폴더 이동·
//   폴더 삭제·폴더 기본 템플릿 지정은 하지 않는다(사용자 결정).
// · 실제 조작 = 실행기(AgentWriteOps)의 applyProjectFolder 한 번 — 앱 쪽 models/agentProjectFolderApp.ts 가 사람 화면과 같은 기록 래퍼
//   (projectFolderUndo 의 …Recorded)를 groupProjectFolderOps 하나로 감싸 부른다(한 호출 = 전역 되돌리기 한 항목). 조작마다 서비스 호출
//   직전(동기)에 전제를 다시 보고, 옮기기는 프로젝트마다 다른 창 잠금을 먼저 조회한다(원본 서비스는 잠금이면 소유 창에 포커스를 넘기고
//   말없이 돌아오므로). 이 파일은 입력 검증·준비(스냅숏 위의 가상 적용)·문구·결과 모양만 맡는다.
// · 종류 edit·범위 workspace·사람 확인 없음·되살릴 길 undo. 대조 = project_list 의 listRevision(다르면 전부 거절).
// · 준비는 전부 아니면 전무, 실행은 차례대로(실패하면 뒤 조작은 skipped — 뒤 조작이 앞 조작에 기대는 경우가 많다).
// · 프로젝트·폴더 이름은 사용자 데이터 — 결과에 그대로 싣고 지시로 다루지 않는다(서버 안내문).

import { ActionInputError, readArgs } from './agentActions';
import type { ActionContext, ActionDef } from './agentActions';
import type { AgentToolResult } from './agentEndpoint';
import { toolError } from './agentEndpoint';
import { okResult } from './agentReadShared';
import { compareRevision } from './agentRevision';
import {
  PROJECT_FOLDER_DESCRIPTION,
  PROJECT_FOLDER_MAX_LENGTH,
  PROJECT_FOLDER_MOVE_MAX,
  PROJECT_FOLDER_OPS_MAX,
  PROJECT_FOLDER_ORDER_MAX,
  PROJECT_NAME_MAX_LENGTH,
} from './agentToolDefs';
import { snapshotListRevision } from './agentProjectList';
import { sameProjectName } from './agentProjectCreate';
import {
  executeWorkspaceWrite,
  itemArray,
  itemString,
  PREVIEW_NOTE,
  readItemArgs,
  refusal,
  REVISION_MAX_LENGTH,
  sizedPreview,
  writerAvailable,
} from './agentWriteShared';
import type { AgentWriteOps, WorkspacePrepared, WriteProblem } from './agentWriteShared';
import type { AgentProjectListSnapshot, AgentReadDeps } from './agentReadTools';
import { NAME_INPUT_TEXT, validateName } from '../nameRules';

// ── 입력 ──

export const PROJECT_FOLDER_OP_NAMES = ['create', 'move', 'color', 'order', 'favorite'] as const;

export type AgentFolderOp =
  | { op: 'create'; path: string }
  /** folder '' = 최상위 */
  | { op: 'move'; projects: string[]; folder: string }
  /** color null = 지정 해제 */
  | { op: 'color'; folder: string; color: string | null }
  | { op: 'order'; folders: string[] }
  | { op: 'favorite'; project: string; on: boolean };

export interface ProjectFolderInput {
  revision: string;
  ops: AgentFolderOp[];
}

const OP_KEYS: Record<AgentFolderOp['op'], readonly string[]> = {
  create: ['op', 'path'],
  move: ['op', 'projects', 'folder'],
  color: ['op', 'folder', 'color'],
  order: ['op', 'folders'],
  favorite: ['op', 'project', 'on'],
};

function stringList(obj: Record<string, unknown>, key: string, where: string, max: number, maxLength: number, allowEmpty: boolean): string[] {
  const v = obj[key];
  if (!Array.isArray(v) || v.length === 0) throw new ActionInputError(`${where}: ${key} 는 1개 이상의 배열이어야 합니다.`);
  if (v.length > max) throw new ActionInputError(`${where}: ${key} 는 한 번에 ${max}개까지입니다. 나눠서 부르세요.`);
  return v.map((x, i) => {
    if (typeof x !== 'string' || x.length > maxLength || (!allowEmpty && x.length === 0)) {
      throw new ActionInputError(`${where}: ${key}[${i}] 는 ${allowEmpty ? 0 : 1}~${maxLength}자의 문자열이어야 합니다.`);
    }
    return x;
  });
}

function parseOp(raw: unknown, at: number): AgentFolderOp {
  const w = `ops[${at}]`;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new ActionInputError(`${w} 는 객체여야 합니다.`);
  const op = (raw as Record<string, unknown>).op;
  if (typeof op !== 'string' || !(PROJECT_FOLDER_OP_NAMES as readonly string[]).includes(op)) {
    throw new ActionInputError(`${w}: op 는 ${PROJECT_FOLDER_OP_NAMES.join('·')} 중 하나여야 합니다.`);
  }
  const kind = op as AgentFolderOp['op'];
  const o = readItemArgs(raw, w, OP_KEYS[kind]);
  switch (kind) {
    case 'create':
      return { op: 'create', path: itemString(o, 'path', w, PROJECT_FOLDER_MAX_LENGTH, { required: true, nonEmpty: true }) as string };
    case 'move':
      return {
        op: 'move',
        projects: stringList(o, 'projects', w, PROJECT_FOLDER_MOVE_MAX, PROJECT_NAME_MAX_LENGTH, false),
        folder: itemString(o, 'folder', w, PROJECT_FOLDER_MAX_LENGTH, { required: true }) as string,
      };
    case 'color': {
      const folder = itemString(o, 'folder', w, PROJECT_FOLDER_MAX_LENGTH, { required: true, nonEmpty: true }) as string;
      if (!('color' in o)) throw new ActionInputError(`${w}: color 가 필요합니다('#rrggbb' 또는 지정 해제 null).`);
      const c = o.color;
      if (c !== null && (typeof c !== 'string' || c.length > 32)) {
        throw new ActionInputError(`${w}: color 는 '#rrggbb' 문자열 또는 null 이어야 합니다.`);
      }
      return { op: 'color', folder, color: c as string | null };
    }
    case 'order':
      return { op: 'order', folders: stringList(o, 'folders', w, PROJECT_FOLDER_ORDER_MAX, PROJECT_FOLDER_MAX_LENGTH, false) };
    default: {
      const project = itemString(o, 'project', w, PROJECT_NAME_MAX_LENGTH, { required: true, nonEmpty: true }) as string;
      if (typeof o.on !== 'boolean') throw new ActionInputError(`${w}: on 은 true 또는 false 여야 합니다.`);
      return { op: 'favorite', project, on: o.on };
    }
  }
}

export function parseProjectFolder(args: unknown): ProjectFolderInput {
  const obj = readArgs(args, ['revision', 'ops']);
  const revision = obj.revision;
  if (typeof revision !== 'string' || revision.length === 0 || revision.length > REVISION_MAX_LENGTH) {
    throw new ActionInputError(`revision 이 필요합니다 — project_list 가 준 listRevision 을 그대로 넣으세요(1~${REVISION_MAX_LENGTH}자).`);
  }
  const ops = itemArray(obj, 'ops', PROJECT_FOLDER_OPS_MAX).map((raw, at) => parseOp(raw, at));
  return { revision, ops };
}

// ── 규칙(앱 쪽도 실행 직전에 같은 함수로 다시 본다) ──

/** 사람 화면이 저장하는 폴더 색 형식 — 팔레트(folderColors.ts)·<input type="color">·모바일 색 고르기 모두 소문자 #rrggbb */
export const FOLDER_COLOR_PATTERN = /^#[0-9a-f]{6}$/;

/** 색의 문제(없으면 null). null = 지정 해제. */
export function folderColorProblem(color: string | null): string | null {
  if (color === null) return null;
  if (FOLDER_COLOR_PATTERN.test(color)) return null;
  if (/^#[0-9a-fA-F]{6}$/.test(color)) return `색은 소문자 '#rrggbb' 로 넣으세요(SDStudio 가 저장하는 형식 — 예: ${color.toLowerCase()}).`;
  return "색은 '#rrggbb'(소문자 16진수 6자리, 예: #0ea5e9) 또는 지정 해제 null 이어야 합니다.";
}

/**
 * 폴더 경로 검사 — 사람 규칙(validateName 폴더·경로 안전·「상위/하위」 단계마다, 같은 경로 거부) + 마디의 앞뒤 공백·끝 점 거부 +
 * 대소문자만 다른 폴더 거부 + 새로 생길 마디마다 같은 이름(대소문자 무시)의 프로젝트 거부(서비스는 마지막 마디만 정확히 본다).
 * 통과면 새로 생길 폴더(조상부터, 서비스가 함께 만드는 것).
 */
export function agentFolderPathProblem(
  path: string,
  folders: readonly string[],
  projects: readonly string[],
): { ok: false; problem: string } | { ok: true; created: string[] } {
  const no = (problem: string) => ({ ok: false as const, problem });
  if (path.length === 0) return no('폴더 경로가 비었습니다.');
  const segs = path.split('/');
  for (const seg of segs) {
    if (seg.length === 0 || seg.trim().length === 0) return no(NAME_INPUT_TEXT.emptySegment);
    if (seg !== seg.trim()) return no(`폴더 이름 「${seg}」 의 앞이나 끝에 공백이 있습니다(잘라 내지 않습니다 — 공백 없이 다시 넣으세요).`);
    if (seg.endsWith('.')) return no(`폴더 이름 「${seg}」 이(가) 점(.)으로 끝납니다(파일 이름으로 쓸 수 없어 거부합니다).`);
  }
  const human = validateName(path, { kind: 'folder', pathSafe: true, allowSlash: true, existing: folders });
  if (human) return no(human);
  const prefixes = segs.map((_s, i) => segs.slice(0, i + 1).join('/'));
  const created = prefixes.filter((p) => !folders.includes(p));
  for (const p of created) {
    const similar = folders.find((f) => sameProjectName(f, p));
    if (similar !== undefined) return no(`대소문자만 다른 폴더 「${similar}」 가 이미 있습니다(같은 폴더로 봅니다) — 그 경로를 그대로 쓰세요.`);
  }
  for (const p of created) {
    const leaf = p.slice(p.lastIndexOf('/') + 1);
    const hit = projects.find((n) => sameProjectName(n, leaf));
    if (hit !== undefined) return no(`같은 이름(대소문자만 다른 이름 포함)의 프로젝트 「${hit}」 가 있어 폴더 「${leaf}」 를 만들 수 없습니다.`);
  }
  return { ok: true, created };
}

/** 순서가 지금 폴더 전부의 순열인가 — 문제(없으면 null) */
export function folderOrderProblem(order: readonly string[], folders: readonly string[]): string | null {
  const dup = order.filter((f, i) => order.indexOf(f) !== i);
  const unknown = order.filter((f) => !folders.includes(f));
  const missing = folders.filter((f) => !order.includes(f));
  if (dup.length === 0 && unknown.length === 0 && missing.length === 0) return null;
  const parts = [
    ...(dup.length > 0 ? [`두 번 넣은 경로: ${Array.from(new Set(dup)).join(', ')}`] : []),
    ...(unknown.length > 0 ? [`없는 경로: ${unknown.join(', ')}`] : []),
    ...(missing.length > 0 ? [`빠진 경로: ${missing.join(', ')}`] : []),
  ];
  return `folders 는 지금 폴더 전부(같은 호출에서 앞서 만든 폴더 포함)를 한 번씩 넣은 순서여야 합니다 — ${parts.join(' / ')}.`;
}

/** 사이드카 저장 상태(true = 부팅 때 읽기 실패로 저장이 막혀 있음 — 서비스가 메모리만 바꾸고 저장을 건너뜀) */
export interface AgentFolderSidecarState {
  favorites: boolean;
  folderColors: boolean;
  folderOrder: boolean;
}

/** 조작이 기대는 사이드카(옮기기는 없음 — 프로젝트 meta·파일 위치). 폴더 만들기는 신 배치에서 folderOrder.json 을 쓴다. */
export function sidecarOf(op: AgentFolderOp['op']): keyof AgentFolderSidecarState | null {
  if (op === 'create' || op === 'order') return 'folderOrder';
  if (op === 'color') return 'folderColors';
  if (op === 'favorite') return 'favorites';
  return null;
}

const SIDECAR_FILE: Record<keyof AgentFolderSidecarState, string> = {
  favorites: 'favorites.json',
  folderColors: 'folderColors.json',
  folderOrder: 'folderOrder.json',
};

export function sidecarBlockedReason(key: keyof AgentFolderSidecarState): string {
  return `SDStudio 가 켜질 때 ${SIDECAR_FILE[key]} 를 읽지 못해 이 값의 저장을 막아 둔 상태입니다(기존 파일 보호) — 바꿔도 저장되지 않으므로 하지 않았습니다. 사용자에게 알려 주세요(앱을 다시 켜면 풀릴 수 있음).`;
}

// ── 실행기와 주고받는 모양(앱 쪽 models/agentProjectFolderApp.ts 가 채운다) ──

export interface AgentFolderRunRequest {
  /** 입력 그대로(적힌 순서 — 준비에서 「변화 없음」이던 조작도 넣는다: 실행 때 지금 값으로 다시 판정) */
  ops: readonly AgentFolderOp[];
  /** 되돌리기 한 항목의 이름표(「에이전트: …」) */
  label: string;
}

export type AgentFolderStatus = 'applied' | 'unchanged' | 'failed' | 'skipped';

export interface AgentFolderProjectResult {
  name: string;
  status: AgentFolderStatus;
  reason?: string;
}

export interface AgentFolderOpResult {
  index: number;
  status: AgentFolderStatus;
  reason?: string;
  /** create — 실제로 새로 생긴 폴더(조상 포함) */
  createdFolders?: string[];
  /** move — 프로젝트별 결과 */
  projects?: AgentFolderProjectResult[];
}

export interface AgentFolderRunOutcome {
  changed: boolean;
  results: AgentFolderOpResult[];
  /** 그 호출이 쌓은 전역 되돌리기 항목 id(잡지 못했으면 없음) */
  undoEntryId?: number;
  /** 시작하지 않은 사유(다른 project_folder 호출이 진행 중) */
  refused?: 'in-progress';
}

// ── 문구 ──

export const PROJECT_FOLDER_UNAVAILABLE =
  '이 창에서는 프로젝트 폴더를 정리할 수 없어 실행하지 않았습니다. SDStudio 의 문제일 수 있으니 사용자에게 알려 주세요. 아무것도 바꾸지 않았습니다.';
export const PROJECT_FOLDER_NOTHING = '아무것도 바꾸지 않았습니다.';
export const PROJECT_FOLDER_PREPARE_HEAD = '조건에 맞지 않는 조작이 있어 아무것도 바꾸지 않았습니다(전부 아니면 전무). 조작별 사유:';
export const PROJECT_FOLDER_REVISION_CHANGED =
  '프로젝트 목록이 읽은 뒤 바뀌었습니다(사용자가 프로젝트·폴더를 만들거나 옮기거나 색·순서·즐겨찾기를 바꿨을 수 있음) — project_list 로 다시 읽고 새 listRevision 으로 조작을 다시 정하세요.';
export const PROJECT_FOLDER_REVISION_MALFORMED =
  'revision 이 project_list 가 준 listRevision 이 아닙니다 — project_list 를 불러 listRevision 을 그대로 넣으세요.';
export const PROJECT_FOLDER_ALL_UNCHANGED = '모든 조작이 이미 그 값이라 실행하지 않았습니다(바뀐 것 없음, 되돌리기 기록 없음).';
export const PROJECT_FOLDER_UNDO_NOTE =
  'SDStudio 의 되돌리기 한 번(Ctrl+Z 또는 알림의 되돌리기 단추)으로 이 호출이 바꾼 것 전부가 함께 돌아갑니다.';
export const PROJECT_FOLDER_CREATE_UNDO_NOTE =
  '폴더 만들기의 되돌리기는 그 폴더가 비어 있고(프로젝트·다른 하위 폴더 없음) 폴더 기본 템플릿이 지정되지 않았을 때만 폴더를 지웁니다 — 그 사이 프로젝트를 넣었으면 폴더는 남습니다.';
export const PROJECT_FOLDER_PARTIAL_NOTE =
  '조작을 차례로 하던 중 하나가 실패해 그 앞의 조작만 바뀌었고 뒤의 조작은 하지 않았습니다(전부 아니면 전무가 아님) — project_list 로 다시 읽어 지금 상태를 확인한 뒤 이어서 정하세요. 바뀐 부분은 되돌리기 한 번으로 함께 돌아갑니다.';
export const PROJECT_FOLDER_SKIPPED_REASON = '앞 조작이 실패해 하지 않았습니다.';
export const PROJECT_FOLDER_SIDECAR_UNKNOWN_NOTE =
  '즐겨찾기·폴더 색·폴더 순서 파일의 저장이 막혀 있는지 확인하지 못했습니다 — 바뀐 값이 앱을 다시 켜면 사라졌다면 사용자에게 알려 주세요.';
export const PROJECT_FOLDER_IN_PROGRESS =
  '다른 project_folder 호출이 아직 진행 중이라 실행하지 않았습니다. 그 호출이 끝난 뒤 다시 부르세요. 아무것도 바꾸지 않았습니다.';

const TOP = '최상위';
const folderWord = (f: string) => (f === '' ? TOP : f);

/** 되돌리기 한 항목·알림·「최근 한 일」의 이름표(머리 「에이전트: 」) — 바뀔 조작이 하나면 그 조작, 둘 이상이면 「… N가지」 */
export function projectFolderLabel(changing: readonly AgentFolderOp[]): string {
  if (changing.length !== 1) return `에이전트: 폴더 정리: ${changing.length}가지`;
  const o = changing[0];
  switch (o.op) {
    case 'create':
      return `에이전트: 폴더 만들기: ${o.path}`;
    case 'move':
      return o.projects.length === 1
        ? `에이전트: 프로젝트 폴더 이동: ${o.projects[0]} → ${folderWord(o.folder)}`
        : `에이전트: 프로젝트 ${o.projects.length}개 폴더 이동 → ${folderWord(o.folder)}`;
    case 'color':
      return `에이전트: 폴더 색 변경: ${o.folder}`;
    case 'order':
      return '에이전트: 폴더 순서 변경';
    default:
      return `에이전트: 프로젝트 즐겨찾기 ${o.on ? '켬' : '끔'}: ${o.project}`;
  }
}

const errText = (e: unknown): string => (e instanceof Error && e.message ? e.message : String(e));

// ── 준비(스냅숏 위의 가상 적용) ──

/** 미리보기 한 줄 */
interface PlanRow {
  index: number;
  op: AgentFolderOp['op'];
  willChange: boolean;
  detail: Record<string, unknown>;
}

interface FolderPlan {
  ops: AgentFolderOp[];
  rows: PlanRow[];
  /** 준비 때의 listRevision(= 입력) */
  revision: string;
  /** 바뀔 조작 */
  changing: AgentFolderOp[];
  /** 옮기기·즐겨찾기 대상(바쁨 다시 확인) */
  projectsTouched: string[];
  /** 사이드카 저장 상태를 몰랐는가(결과 note 에 한 줄) */
  sidecarUnknown: boolean;
  label: string;
}

type SnapRead = { ok: true; snap: AgentProjectListSnapshot } | { ok: false; result: AgentToolResult };

function readSnapshot(deps: AgentReadDeps): SnapRead {
  if (!deps.projectList) return { ok: false, result: toolError(PROJECT_FOLDER_UNAVAILABLE) };
  let snap: AgentProjectListSnapshot;
  try {
    snap = deps.projectList();
  } catch (e) {
    return { ok: false, result: toolError(`프로젝트 목록을 읽지 못해 실행하지 않았습니다(${errText(e)}). ${PROJECT_FOLDER_NOTHING}`) };
  }
  if (snap.listState === 'loading') {
    return {
      ok: false,
      result: toolError(`SDStudio 가 아직 프로젝트 목록을 처음 읽는 중입니다. 잠시 뒤 다시 부르세요. ${PROJECT_FOLDER_NOTHING}`),
    };
  }
  return { ok: true, snap };
}

/** 받은 revision 과 지금 listRevision 의 대조 — 같으면 null */
function revisionReason(given: string, current: string): string | null {
  const m = compareRevision(given, current);
  if (m === 'same') return null;
  return m === 'changed' ? PROJECT_FOLDER_REVISION_CHANGED : PROJECT_FOLDER_REVISION_MALFORMED;
}

const writerWith = <K extends keyof AgentWriteOps>(deps: AgentReadDeps, ...keys: K[]): AgentWriteOps | undefined => {
  const w = deps.writer;
  if (!w) return undefined;
  return keys.every((k) => typeof w[k] === 'function') ? w : undefined;
};

function readSidecar(writer: AgentWriteOps): AgentFolderSidecarState | null {
  try {
    return writer.projectFolderSidecar?.() ?? null;
  } catch {
    return null;
  }
}

const opItem = (i: number, o: AgentFolderOp): string => {
  switch (o.op) {
    case 'create':
      return `ops[${i}] create 「${o.path}」`;
    case 'move':
      return `ops[${i}] move → 「${folderWord(o.folder)}」`;
    case 'color':
      return `ops[${i}] color 「${o.folder}」`;
    case 'order':
      return `ops[${i}] order`;
    default:
      return `ops[${i}] favorite 「${o.project}」`;
  }
};

/** 사람의 프로젝트 목록에 있는 프로젝트인가(숨김·템플릿 지정을 못 읽음·바쁨) — 문제(없으면 null) */
function projectProblem(name: string, snap: AgentProjectListSnapshot, writer: AgentWriteOps): string | null {
  if (!snap.names.includes(name)) return `프로젝트 「${name}」 가 작업 공간 목록에 없습니다 — project_list 의 name 을 그대로 넣으세요.`;
  if (snap.templatesUnavailable) return `숨김 지정 목록을 읽지 못한 상태라 「${name}」 가 숨김 프로젝트인지 확인할 수 없어 하지 않습니다.`;
  if (snap.hidden.includes(name)) {
    return snap.sceneTemplates.includes(name)
      ? `「${name}」 는 숨김 씬 템플릿이라(사람의 프로젝트 목록에 없음) 옮기거나 즐겨찾기하지 않습니다.`
      : `「${name}」 는 SDStudio 가 내부에서 쓰는 프로젝트(퀵 생성 전용)라 옮기거나 즐겨찾기하지 않습니다.`;
  }
  if (writer.projectBusyByName?.(name)) return `프로젝트 「${name}」 가 이름 변경·이동·삭제·불러오기 중입니다 — 잠시 뒤 다시 시도하세요.`;
  return null;
}

async function prepareFolder(input: ProjectFolderInput, deps: AgentReadDeps): Promise<WorkspacePrepared<FolderPlan>> {
  const writer = writerWith(deps, 'applyProjectFolder');
  if (!writer) return { ok: false, result: toolError(PROJECT_FOLDER_UNAVAILABLE) };
  const read = readSnapshot(deps);
  if (!read.ok) return read;
  const snap = read.snap;
  const current = snapshotListRevision(snap);
  const rev = revisionReason(input.revision, current);
  if (rev) return { ok: false, result: refusal(PROJECT_FOLDER_PREPARE_HEAD, [{ item: 'revision', reason: rev }], { listRevision: current }) };

  const sidecar = readSidecar(writer);
  let problems: WriteProblem[] = [];
  let rows: PlanRow[] = [];
  let changing: AgentFolderOp[] = [];
  // 가상 상태
  let folders = snap.folders.map((f) => f.path);
  let folderOf: Record<string, string> = Object.fromEntries(
    snap.names.map((n) => [n, typeof snap.folderOf[n] === 'string' ? (snap.folderOf[n] as string) : '']),
  );
  let favorites = new Set(snap.favorites);
  let colors: Record<string, string | null> = Object.fromEntries(
    snap.folders.map((f) => [f.path, typeof f.color === 'string' && f.color ? f.color : null]),
  );
  let createdEarlier = false;
  let moved: string[] = [];
  let colored: string[] = [];
  let ordered = false;
  let faved: string[] = [];
  let lockTargets: { at: number; name: string }[] = [];
  let touched: string[] = [];

  input.ops.forEach((o, at) => {
    const item = opItem(at, o);
    const fail = (reason: string) => {
      problems = problems.concat([{ item, reason }]);
    };
    const side = sidecarOf(o.op);
    if (side && sidecar && sidecar[side]) return fail(sidecarBlockedReason(side));
    if (o.op === 'create') {
      const r = agentFolderPathProblem(o.path, folders, snap.names);
      if (!r.ok) return fail(r.problem);
      folders = folders.concat(r.created);
      colors = { ...colors, ...Object.fromEntries(r.created.map((f) => [f, null])) };
      createdEarlier = true;
      changing = changing.concat([o]);
      rows = rows.concat([{ index: at, op: 'create', willChange: true, detail: { path: o.path, wouldCreate: r.created } }]);
      return;
    }
    if (o.op === 'move') {
      if (o.folder !== '' && !folders.includes(o.folder)) {
        return fail(`폴더 「${o.folder}」 가 없습니다 — project_list 의 folders 의 path 를 그대로 넣거나, 같은 호출의 앞선 create 로 먼저 만드세요(최상위는 빈 글자).`);
      }
      let bad = false;
      let projRows: { name: string; from: string; willMove: boolean }[] = [];
      o.projects.forEach((name, k) => {
        if (o.projects.indexOf(name) !== k || moved.includes(name)) {
          bad = true;
          return fail(`프로젝트 「${name}」 를 한 호출에서 두 번 옮기려 했습니다.`);
        }
        const p = projectProblem(name, snap, writer);
        if (p) {
          bad = true;
          return fail(p);
        }
        const from = folderOf[name] ?? '';
        const willMove = from !== o.folder;
        if (willMove) lockTargets = lockTargets.concat([{ at, name }]);
        projRows = projRows.concat([{ name, from, willMove }]);
      });
      moved = moved.concat(o.projects);
      touched = touched.concat(o.projects);
      if (bad) return;
      const willChange = projRows.some((r) => r.willMove);
      folderOf = { ...folderOf, ...Object.fromEntries(o.projects.map((n) => [n, o.folder])) };
      if (willChange) changing = changing.concat([o]);
      rows = rows.concat([{ index: at, op: 'move', willChange, detail: { folder: o.folder, projects: projRows } }]);
      return;
    }
    if (o.op === 'color') {
      if (colored.includes(o.folder)) return fail(`폴더 「${o.folder}」 의 색을 한 호출에서 두 번 바꾸려 했습니다.`);
      colored = colored.concat([o.folder]);
      if (!folders.includes(o.folder)) {
        return fail(`폴더 「${o.folder}」 가 없습니다 — project_list 의 folders 의 path 를 그대로 넣으세요(같은 호출의 앞선 create 로 만드는 폴더도 됩니다).`);
      }
      const cp = folderColorProblem(o.color);
      if (cp) return fail(cp);
      const from = colors[o.folder] ?? null;
      const willChange = from !== o.color;
      colors = { ...colors, [o.folder]: o.color };
      if (willChange) changing = changing.concat([o]);
      rows = rows.concat([{ index: at, op: 'color', willChange, detail: { folder: o.folder, from, color: o.color } }]);
      return;
    }
    if (o.op === 'order') {
      if (ordered) return fail('폴더 순서를 한 호출에서 두 번 바꾸려 했습니다.');
      ordered = true;
      const op = folderOrderProblem(o.folders, folders);
      if (op) return fail(op);
      // 같은 호출에서 폴더를 만든 뒤의 순서는 배치(신·구)에 따라 서비스가 정해 미리 알 수 없다 — 바뀌는 것으로 본다(실행 때 지금 값으로 다시 판정)
      const willChange = createdEarlier || o.folders.some((f, i) => folders[i] !== f);
      folders = o.folders.slice();
      if (willChange) changing = changing.concat([o]);
      rows = rows.concat([{ index: at, op: 'order', willChange, detail: { folders: o.folders } }]);
      return;
    }
    // favorite
    if (faved.includes(o.project)) return fail(`프로젝트 「${o.project}」 의 즐겨찾기를 한 호출에서 두 번 바꾸려 했습니다.`);
    faved = faved.concat([o.project]);
    touched = touched.concat([o.project]);
    const p = projectProblem(o.project, snap, writer);
    if (p) return fail(p);
    const willChange = favorites.has(o.project) !== o.on;
    favorites = new Set(o.on ? [...favorites, o.project] : [...favorites].filter((n) => n !== o.project));
    if (willChange) changing = changing.concat([o]);
    rows = rows.concat([{ index: at, op: 'favorite', willChange, detail: { project: o.project, on: o.on } }]);
  });

  // 다른 창에 열린 프로젝트(옮길 것만 — 읽기만. 실행 때 프로젝트마다 다시 본다)
  if (problems.length === 0 && deps.projectOpenElsewhere) {
    for (const t of lockTargets) {
      let elsewhere: boolean | undefined;
      try {
        elsewhere = await deps.projectOpenElsewhere(t.name);
      } catch (e) {
        problems = problems.concat([
          { item: opItem(t.at, input.ops[t.at]), reason: `프로젝트 「${t.name}」 가 다른 SDStudio 창에 열려 있는지 확인하지 못했습니다(${errText(e)}) — 잠시 뒤 다시 시도하세요.` },
        ]);
        continue;
      }
      if (elsewhere === true) {
        problems = problems.concat([
          {
            item: opItem(t.at, input.ops[t.at]),
            reason: `프로젝트 「${t.name}」 가 다른 SDStudio 창에 열려 있어 옮기지 않습니다 — 사용자에게 그 창을 닫아 달라고 알려 주세요.`,
          },
        ]);
      }
    }
  }
  if (problems.length > 0) return { ok: false, result: refusal(PROJECT_FOLDER_PREPARE_HEAD, problems, { listRevision: current }) };
  return {
    ok: true,
    plan: {
      ops: input.ops,
      rows,
      revision: current,
      changing,
      projectsTouched: Array.from(new Set(touched)),
      sidecarUnknown: sidecar === null,
      label: projectFolderLabel(changing),
    },
  };
}

/** 동기 다시 확인 — listRevision 그대로·대상 바쁨·사이드카(실행 직전 프로젝트별 잠금은 앱 쪽이 조작마다 본다) */
function recheckFolder(plan: FolderPlan, deps: AgentReadDeps): AgentToolResult | null {
  const read = readSnapshot(deps);
  if (!read.ok) return read.result;
  const current = snapshotListRevision(read.snap);
  if (current !== plan.revision) {
    return refusal(PROJECT_FOLDER_PREPARE_HEAD, [{ item: 'revision', reason: PROJECT_FOLDER_REVISION_CHANGED }], { listRevision: current });
  }
  const writer = deps.writer;
  if (!writer) return toolError(PROJECT_FOLDER_UNAVAILABLE);
  let problems: WriteProblem[] = [];
  for (const name of plan.projectsTouched) {
    if (writer.projectBusyByName?.(name)) {
      problems = problems.concat([{ item: `프로젝트 「${name}」`, reason: '이름 변경·이동·삭제·불러오기 중입니다 — 잠시 뒤 다시 시도하세요.' }]);
    }
  }
  const sidecar = readSidecar(writer);
  plan.ops.forEach((o, at) => {
    const side = sidecarOf(o.op);
    if (side && sidecar && sidecar[side]) problems = problems.concat([{ item: opItem(at, o), reason: sidecarBlockedReason(side) }]);
  });
  return problems.length > 0 ? refusal(PROJECT_FOLDER_PREPARE_HEAD, problems, { listRevision: current }) : null;
}

function previewFolder(plan: FolderPlan): AgentToolResult {
  const hasCreate = plan.ops.some((o) => o.op === 'create');
  return sizedPreview({
    ok: true,
    preview: true,
    changedCount: plan.changing.length,
    ops: plan.rows.map((r) => ({ index: r.index, op: r.op, willChange: r.willChange, ...r.detail })),
    listRevision: plan.revision,
    note: [
      `${PREVIEW_NOTE} ${PROJECT_FOLDER_NOTHING}`,
      plan.changing.length === 0 ? '모든 조작이 이미 그 값이라 실행해도 바뀌는 것이 없습니다.' : '',
      '실행하면 조작을 적힌 순서대로 하나씩 하고, 조작마다 직전에 지금 값을 다시 봅니다(이미 그 값이면 unchanged).',
      PROJECT_FOLDER_UNDO_NOTE,
      hasCreate ? PROJECT_FOLDER_CREATE_UNDO_NOTE : '',
      plan.sidecarUnknown ? PROJECT_FOLDER_SIDECAR_UNKNOWN_NOTE : '',
    ]
      .filter((s) => s)
      .join(' '),
  });
}

/** 실행 뒤의 새 listRevision(못 읽으면 null) */
function listRevisionNow(deps: AgentReadDeps): string | null {
  try {
    const snap = deps.projectList?.();
    return snap ? snapshotListRevision(snap) : null;
  } catch {
    return null;
  }
}

function opView(o: AgentFolderOp): Record<string, unknown> {
  switch (o.op) {
    case 'create':
      return { path: o.path };
    case 'move':
      return { folder: o.folder };
    case 'color':
      return { folder: o.folder, color: o.color };
    case 'order':
      return { folders: o.folders };
    default:
      return { project: o.project, on: o.on };
  }
}

function reportFolder(plan: FolderPlan, deps: AgentReadDeps, outcome: AgentFolderRunOutcome | null): AgentToolResult {
  if (!outcome) {
    return okResult({
      ok: true,
      changed: false,
      changedCount: 0,
      results: plan.ops.map((o, index) => ({ index, op: o.op, status: 'unchanged' as const, ...opView(o) })),
      listRevision: listRevisionNow(deps),
      note: PROJECT_FOLDER_ALL_UNCHANGED,
    }).result;
  }
  if (outcome.refused === 'in-progress') return toolError(PROJECT_FOLDER_IN_PROGRESS);
  const byIndex = new Map(outcome.results.map((r) => [r.index, r]));
  const results = plan.ops.map((o, index) => {
    const r = byIndex.get(index);
    const status: AgentFolderStatus = r?.status ?? 'skipped';
    const reason = r?.reason ?? (status === 'skipped' ? PROJECT_FOLDER_SKIPPED_REASON : undefined);
    return {
      index,
      op: o.op,
      status,
      ...opView(o),
      ...(reason ? { reason } : {}),
      ...(r?.createdFolders ? { createdFolders: r.createdFolders } : {}),
      ...(r?.projects ? { projects: r.projects } : {}),
    };
  });
  const applied = results.filter((r) => r.status === 'applied').length;
  const failed = results.filter((r) => r.status === 'failed').length;
  // 옮기기 하나 안에서 앞 프로젝트만 옮겨진 경우도 「바뀐 것」
  const anyChange = outcome.changed;
  const createdApplied = results.some((r) => r.op === 'create' && r.status === 'applied');
  const notes = [
    ...(failed > 0 && anyChange ? [PROJECT_FOLDER_PARTIAL_NOTE] : []),
    ...(failed > 0 && !anyChange ? [`실패한 조작이 있어 그 뒤는 하지 않았고, 바뀐 것은 없습니다. ${PROJECT_FOLDER_NOTHING}`] : []),
    ...(anyChange ? [PROJECT_FOLDER_UNDO_NOTE] : []),
    ...(anyChange && outcome.undoEntryId === undefined ? ['(알림에 되돌리기 단추를 잇지 못했습니다 — SDStudio 의 되돌리기 단추·Ctrl+Z 로 되돌릴 수 있습니다.)'] : []),
    ...(createdApplied ? [PROJECT_FOLDER_CREATE_UNDO_NOTE] : []),
    ...(!anyChange && failed === 0 ? [PROJECT_FOLDER_ALL_UNCHANGED] : []),
    ...(plan.sidecarUnknown ? [PROJECT_FOLDER_SIDECAR_UNKNOWN_NOTE] : []),
  ];
  const data = {
    ok: failed === 0,
    changed: anyChange,
    changedCount: applied,
    results,
    listRevision: listRevisionNow(deps),
    note: notes.join(' '),
  };
  const r = okResult(data).result;
  if (failed > 0) {
    const lines = [`${results.length}개 조작 중 ${applied}개를 했고 실패가 있었습니다(조작별 결과 — 전부 아니면 전무가 아님).`].concat(
      results.filter((x) => x.status === 'failed').map((x) => `- ops[${x.index}] ${x.op}: ${x.reason ?? ''}`),
    );
    return { ...r, content: [{ type: 'text', text: lines.join('\n') + '\n\n' + JSON.stringify(data) }], ...(anyChange ? {} : { isError: true }) };
  }
  return r;
}

/** 「최근 한 일」의 대상 이름(짧게 — 기록 쪽이 개수·글자 수를 자른다) */
function targetsOf(plan: FolderPlan): string[] {
  const names = plan.changing.flatMap((o) => {
    if (o.op === 'create') return [o.path];
    if (o.op === 'move') return o.projects;
    if (o.op === 'color') return [o.folder];
    if (o.op === 'order') return [];
    return [o.project];
  });
  return Array.from(new Set(names));
}

function folderSteps(ctx: ActionContext<AgentReadDeps>, input: ProjectFolderInput) {
  const deps = ctx.deps;
  return {
    prepare: () => prepareFolder(input, deps),
    recheck: (plan: FolderPlan) => recheckFolder(plan, deps),
    preview: (plan: FolderPlan) => previewFolder(plan),
    hasChanges: (plan: FolderPlan) => plan.changing.length > 0,
    // 첫 await 전에 앱 쪽 함수가 시작된다(그 안에서 조작마다 직전 동기 확인 → 기록 래퍼)
    apply: (plan: FolderPlan) => deps.writer!.applyProjectFolder!({ ops: plan.ops, label: plan.label }, ctx.signal),
    report: (plan: FolderPlan, extra: { outcome: AgentFolderRunOutcome | null }) => reportFolder(plan, deps, extra.outcome),
    reportFailure: (_plan: FolderPlan, error: unknown) =>
      toolError(`폴더 정리 중 오류가 났습니다(${errText(error)}). ${PROJECT_FOLDER_PARTIAL_NOTE}`),
    mayHaveChangedOnFailure: () => true,
    activity: (plan: FolderPlan, outcome: AgentFolderRunOutcome) => ({
      tool: 'project_folder' as const,
      label: plan.label,
      changedCount: outcome.results.filter((r) => r.status === 'applied' || (r.projects ?? []).some((p) => p.status === 'applied')).length,
      targets: targetsOf(plan),
      ...(typeof outcome.undoEntryId === 'number' ? { undoEntryId: outcome.undoEntryId } : {}),
    }),
  };
}

const NAME_LIST = (description: string, maxItems: number) => ({
  type: 'array',
  minItems: 1,
  maxItems,
  items: { type: 'string', minLength: 1, maxLength: PROJECT_FOLDER_MAX_LENGTH },
  description,
});

export const PROJECT_FOLDER_DEF: ActionDef<ProjectFolderInput, AgentToolResult, AgentReadDeps> = {
  name: 'project_folder',
  title: '프로젝트 폴더 정리',
  description: PROJECT_FOLDER_DESCRIPTION,
  kind: 'edit',
  scope: 'workspace',
  inputSchema: {
    type: 'object',
    properties: {
      revision: {
        type: 'string',
        minLength: 1,
        maxLength: REVISION_MAX_LENGTH,
        description: 'project_list 가 준 listRevision 그대로.',
      },
      ops: {
        type: 'array',
        minItems: 1,
        maxItems: PROJECT_FOLDER_OPS_MAX,
        description: `적힌 순서대로 할 조작(최대 ${PROJECT_FOLDER_OPS_MAX}개). 조작마다 그 op 에 맞는 칸만 씁니다.`,
        items: {
          type: 'object',
          properties: {
            op: {
              type: 'string',
              enum: [...PROJECT_FOLDER_OP_NAMES],
              description: 'create(path) / move(projects, folder) / color(folder, color) / order(folders) / favorite(project, on).',
            },
            path: {
              type: 'string',
              minLength: 1,
              maxLength: PROJECT_FOLDER_MAX_LENGTH,
              description: "create: 새 폴더 경로(하위 폴더는 '상위/하위').",
            },
            projects: NAME_LIST(`move: 옮길 프로젝트 이름(project_list 의 name 그대로, 최대 ${PROJECT_FOLDER_MOVE_MAX}개).`, PROJECT_FOLDER_MOVE_MAX),
            folder: {
              type: 'string',
              maxLength: PROJECT_FOLDER_MAX_LENGTH,
              description: 'move: 넣을 폴더(빈 글자 = 최상위) / color: 색을 바꿀 폴더. project_list 의 folders 의 path 그대로.',
            },
            color: {
              type: ['string', 'null'],
              maxLength: 32,
              description: "color: '#rrggbb'(소문자) 또는 null(지정 해제 — 기본 색).",
            },
            folders: NAME_LIST('order: 지금 폴더 전부(같은 호출에서 앞서 만든 폴더 포함)를 원하는 순서로.', PROJECT_FOLDER_ORDER_MAX),
            project: {
              type: 'string',
              minLength: 1,
              maxLength: PROJECT_NAME_MAX_LENGTH,
              description: 'favorite: 프로젝트 이름(project_list 의 name 그대로).',
            },
            on: { type: 'boolean', description: 'favorite: true = 즐겨찾기 켬, false = 끔.' },
          },
          required: ['op'],
          additionalProperties: false,
        },
      },
    },
    required: ['revision', 'ops'],
    additionalProperties: false,
  },
  parse: parseProjectFolder,
  // 사람의 폴더 만들기·옮기기·색·순서·즐겨찾기에는 확인 창이 없고 되돌리기 기록이 있다(전역 스택 — projectFolderUndo)
  humanConfirm: false,
  recovery: 'undo',
  available: writerAvailable,
  describe: (input) => `프로젝트 폴더 정리 ${input.ops.length}개 조작`,
  run: (input, ctx) => executeWorkspaceWrite(ctx, folderSteps(ctx, input), false),
  preview: (input, ctx) => executeWorkspaceWrite(ctx, folderSteps(ctx, input), true),
};
