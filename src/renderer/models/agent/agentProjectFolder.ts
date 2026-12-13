// AI 에이전트 덩어리 1 묶음 3 — 프로젝트 폴더 정리(project_manage). 순수 TypeScript.
//
// · 조작 = 폴더 만들기(create)·프로젝트를 폴더로(move)·폴더 색(color)·폴더 순서(order)·즐겨찾기(favorite).
//   묶음 6(2026-12-12 사용자 결정): 이름 바꾸기(rename — 프로젝트·숨김 씬 템플릿·폴더의 마지막 마디)와 폴더 복제(duplicate — 이미지 없이,
//   되돌리기 기록이 없어 호출에 혼자만, 되살릴 길 trash). 폴더 옮기기(부모 바꾸기)·폴더 기본 템플릿 지정은 하지 않는다.
//   2026-12-12 사용자 결정: 빈 폴더 삭제(delete — 안에 프로젝트(숨김 포함)·하위 폴더·폴더 기본 템플릿 지정이 하나도 없을 때만, 사람 화면
//   「폴더 삭제」와 같은 기록 함수 deleteFolderRecorded — 묶음 안, 되돌리면 같은 순서·색으로 다시 생김). 템플릿이 지정된 폴더를 지우면 폴더 전용
//   템플릿이 휴지통 없이 지워지므로 거절. 앞 op 의 move 로 비운 폴더는 된다(가상 상태로 판정).
// · 실제 조작 = 실행기(AgentWriteOps)의 applyProjectFolder 한 번 — 앱 쪽 models/agentProjectFolderApp.ts 가 사람 화면과 같은 기록 래퍼
//   (projectFolderUndo 의 …Recorded)를 groupProjectFolderOps 하나로 감싸 부른다(한 호출 = 전역 되돌리기 한 항목). 조작마다 서비스 호출
//   직전(동기)에 전제를 다시 보고, 옮기기는 프로젝트마다 다른 창 잠금을 먼저 조회한다(원본 서비스는 잠금이면 소유 창에 포커스를 넘기고
//   말없이 돌아오므로). 이 파일은 입력 검증·준비(스냅숏 위의 가상 적용)·문구·결과 모양만 맡는다.
// · 종류 edit·범위 workspace·사람 확인 없음·되살릴 길 undo(duplicate 가 든 호출만 trash — 입력으로 정함). 대조 = project_list 의 listRevision(다르면 전부 거절).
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
import {
  folderScopeMissing,
  PROJECT_SCOPE_NO_CREATE,
  projectScopeFrom,
  projectScopeMissing,
  scopeAllowsCreating,
  scopeAllowsFolder,
  scopeAllowsProject,
} from './agentProjectScope';
import type { ProjectScope } from './agentProjectScope';
import { agentProjectNameProblem, sameProjectName } from './agentProjectCreate';
import { DEEP_DUPLICATE_JOB_KIND } from './agentProjectDeepCopy';
import { suggestFolderCopyName } from '../copyName';
import {
  executeWorkspaceWrite,
  itemArray,
  itemString,
  PREVIEW_NOTE,
  readItemArgs,
  refusal,
  REVISION_LIST_UNREAD,
  REVISION_MAX_LENGTH,
  sizedPreview,
  writerAvailable,
} from './agentWriteShared';
import type { AgentWriteOps, WorkspacePrepared, WriteProblem } from './agentWriteShared';
import type { AgentProjectListSnapshot, AgentReadDeps } from './agentReadTools';
import { NAME_INPUT_TEXT, validateName } from '../nameRules';

// ── 입력 ──

export const PROJECT_FOLDER_OP_NAMES = ['create', 'move', 'color', 'order', 'favorite', 'rename', 'duplicate', 'delete'] as const;

export type AgentFolderOp =
  | { op: 'create'; path: string }
  /** folder '' = 최상위 */
  | { op: 'move'; projects: string[]; folder: string }
  /** color null = 지정 해제 */
  | { op: 'color'; folder: string; color: string | null }
  | { op: 'order'; folders: string[] }
  | { op: 'favorite'; project: string; on: boolean }
  /** 입력 {project, name} 또는 {folder, name}. 폴더는 name = 새 마지막 마디('/' 없음 — 부모는 그대로) */
  | { op: 'rename'; target: 'project' | 'folder'; from: string; name: string }
  /** 같은 부모 아래에 이미지 없이. name = 새 마지막 마디(입력에서 빼면 준비가 화면과 같은 규칙으로 제안해 채운다) */
  | { op: 'duplicate'; folder: string; name?: string }
  /** 빈 폴더 지우기(2026-12-12) — 프로젝트(숨김 포함)·하위 폴더·폴더 기본 템플릿 지정이 없을 때만 */
  | { op: 'delete'; folder: string };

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
  rename: ['op', 'project', 'folder', 'name'],
  duplicate: ['op', 'folder', 'name'],
  delete: ['op', 'folder'],
};

/** 폴더의 마지막 마디 이름 검사(입력 단계) — '/' 가 들어 있으면 폴더 옮기기라 열지 않는다 */
function leafName(o: Record<string, unknown>, w: string, required: boolean): string | undefined {
  const name = itemString(o, 'name', w, PROJECT_FOLDER_MAX_LENGTH, { required, nonEmpty: true });
  if (typeof name === 'string' && name.includes('/')) {
    throw new ActionInputError(`${w}: 폴더의 name은 새 마지막 마디만 넣습니다('/' 없이 — 폴더를 다른 부모로 옮기는 일은 하지 않습니다).`);
  }
  return name;
}

function stringList(obj: Record<string, unknown>, key: string, where: string, max: number, maxLength: number, allowEmpty: boolean): string[] {
  const v = obj[key];
  if (!Array.isArray(v) || v.length === 0) throw new ActionInputError(`${where}: ${key}는 1개 이상의 배열이어야 합니다.`);
  if (v.length > max) throw new ActionInputError(`${where}: ${key}는 한 번에 ${max}개까지입니다. 나눠서 부르세요.`);
  return v.map((x, i) => {
    if (typeof x !== 'string' || x.length > maxLength || (!allowEmpty && x.length === 0)) {
      throw new ActionInputError(`${where}: ${key}[${i}]는 ${allowEmpty ? 0 : 1}~${maxLength}자의 문자열이어야 합니다.`);
    }
    return x;
  });
}

function parseOp(raw: unknown, at: number): AgentFolderOp {
  const w = `ops[${at}]`;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new ActionInputError(`${w}는 객체여야 합니다.`);
  const op = (raw as Record<string, unknown>).op;
  if (typeof op !== 'string' || !(PROJECT_FOLDER_OP_NAMES as readonly string[]).includes(op)) {
    throw new ActionInputError(`${w}: op는 ${PROJECT_FOLDER_OP_NAMES.join('·')} 중 하나여야 합니다.`);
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
      if (!('color' in o)) throw new ActionInputError(`${w}: color가 필요합니다('#rrggbb' 또는 지정 해제 null).`);
      const c = o.color;
      if (c !== null && (typeof c !== 'string' || c.length > 32)) {
        throw new ActionInputError(`${w}: color는 '#rrggbb' 문자열 또는 null이어야 합니다.`);
      }
      return { op: 'color', folder, color: c as string | null };
    }
    case 'order':
      return { op: 'order', folders: stringList(o, 'folders', w, PROJECT_FOLDER_ORDER_MAX, PROJECT_FOLDER_MAX_LENGTH, false) };
    case 'rename': {
      const hasProject = o.project !== undefined;
      const hasFolder = o.folder !== undefined;
      if (hasProject === hasFolder) throw new ActionInputError(`${w}: rename은 project와 folder 중 정확히 하나를 넣습니다(바꿀 대상).`);
      if (hasProject) {
        const from = itemString(o, 'project', w, PROJECT_NAME_MAX_LENGTH, { required: true, nonEmpty: true }) as string;
        const name = itemString(o, 'name', w, PROJECT_NAME_MAX_LENGTH, { required: true, nonEmpty: true }) as string;
        return { op: 'rename', target: 'project', from, name };
      }
      const from = itemString(o, 'folder', w, PROJECT_FOLDER_MAX_LENGTH, { required: true, nonEmpty: true }) as string;
      return { op: 'rename', target: 'folder', from, name: leafName(o, w, true) as string };
    }
    case 'duplicate': {
      const folder = itemString(o, 'folder', w, PROJECT_FOLDER_MAX_LENGTH, { required: true, nonEmpty: true }) as string;
      const name = leafName(o, w, false);
      return name === undefined ? { op: 'duplicate', folder } : { op: 'duplicate', folder, name };
    }
    case 'delete':
      return { op: 'delete', folder: itemString(o, 'folder', w, PROJECT_FOLDER_MAX_LENGTH, { required: true, nonEmpty: true }) as string };
    default: {
      const project = itemString(o, 'project', w, PROJECT_NAME_MAX_LENGTH, { required: true, nonEmpty: true }) as string;
      if (typeof o.on !== 'boolean') throw new ActionInputError(`${w}: on은 true 또는 false여야 합니다.`);
      return { op: 'favorite', project, on: o.on };
    }
  }
}

export function parseProjectFolder(args: unknown): ProjectFolderInput {
  const obj = readArgs(args, ['revision', 'ops']);
  const revision = obj.revision;
  if (typeof revision !== 'string' || revision.length === 0 || revision.length > REVISION_MAX_LENGTH) {
    throw new ActionInputError(`revision이 필요합니다 — project_list가 준 listRevision을 그대로 넣으세요(1~${REVISION_MAX_LENGTH}자).`);
  }
  const ops = itemArray(obj, 'ops', PROJECT_FOLDER_OPS_MAX).map((raw, at) => parseOp(raw, at));
  if (ops.length > 1 && ops.some((o) => o.op === 'duplicate')) {
    throw new ActionInputError('duplicate는 되돌리기 기록이 없어 다른 조작과 한 호출에 섞지 않습니다 — duplicate 하나만 넣어 따로 부르세요.');
  }
  return { revision, ops };
}

/** 이 호출에 폴더 복제가 있는가(있으면 혼자 — parseProjectFolder) */
export const hasFolderDuplicate = (input: ProjectFolderInput): boolean => input.ops.some((o) => o.op === 'duplicate');

// ── 규칙(앱 쪽도 실행 직전에 같은 함수로 다시 본다) ──

/** 사람 화면이 저장하는 폴더 색 형식 — 팔레트(folderColors.ts)·<input type="color">·모바일 색 고르기 모두 소문자 #rrggbb */
export const FOLDER_COLOR_PATTERN = /^#[0-9a-f]{6}$/;

/** 색의 문제(없으면 null). null = 지정 해제. */
export function folderColorProblem(color: string | null): string | null {
  if (color === null) return null;
  if (FOLDER_COLOR_PATTERN.test(color)) return null;
  if (/^#[0-9a-fA-F]{6}$/.test(color)) return `색은 소문자 '#rrggbb'로 넣으세요(SDStudio가 저장하는 형식 — 예: ${color.toLowerCase()}).`;
  return "색은 '#rrggbb'(소문자 16진수 6자리, 예: #0ea5e9) 또는 지정 해제 null이어야 합니다.";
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
    if (seg !== seg.trim()) return no(`폴더 이름 「${seg}」의 앞이나 끝에 공백이 있습니다(잘라 내지 않습니다 — 공백 없이 다시 넣으세요).`);
    if (seg.endsWith('.')) return no(`폴더 이름 「${seg}」이(가) 점(.)으로 끝납니다(파일 이름으로 쓸 수 없어 거부합니다).`);
  }
  const human = validateName(path, { kind: 'folder', pathSafe: true, allowSlash: true, existing: folders });
  if (human) return no(human);
  const prefixes = segs.map((_s, i) => segs.slice(0, i + 1).join('/'));
  const created = prefixes.filter((p) => !folders.includes(p));
  for (const p of created) {
    const similar = folders.find((f) => sameProjectName(f, p));
    if (similar !== undefined) return no(`대소문자만 다른 폴더 「${similar}」가 이미 있습니다(같은 폴더로 봅니다) — 그 경로를 그대로 쓰세요.`);
  }
  for (const p of created) {
    const leaf = p.slice(p.lastIndexOf('/') + 1);
    const hit = projects.find((n) => sameProjectName(n, leaf));
    if (hit !== undefined) return no(`같은 이름(대소문자만 다른 이름 포함)의 프로젝트 「${hit}」가 있어 폴더 「${leaf}」를 만들 수 없습니다.`);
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
  return `folders는 지금 폴더 전부(같은 호출에서 앞서 만든 폴더 포함)를 한 번씩 넣은 순서여야 합니다 — ${parts.join(' / ')}.`;
}

// ── 이름 바꾸기·복제의 규칙(묶음 6 — 앱 쪽도 실행 직전에 같은 함수로 다시 본다) ──

/** 폴더 경로의 부모('' = 최상위)와 마지막 마디 */
export const folderParentOf = (path: string): string => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');
export const folderLeafOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1);
/** 같은 부모 아래에서 마지막 마디만 바꾼 경로 */
export const siblingFolderPath = (path: string, leaf: string): string => {
  const parent = folderParentOf(path);
  return parent ? `${parent}/${leaf}` : leaf;
};

/** 폴더 안(하위 폴더 포함)의 프로젝트 — folderOf 의 '' = 최상위 */
export function projectsUnder(folder: string, folderOf: Readonly<Record<string, string | null | undefined>>, names: readonly string[]): string[] {
  return names.filter((n) => {
    const f = folderOf[n];
    return typeof f === 'string' && (f === folder || f.startsWith(folder + '/'));
  });
}

/**
 * 프로젝트 새 이름의 문제(없으면 null) — 사람 규칙(agentProjectNameProblem: 앞뒤 공백·끝 점·대소문자만 다른 이름 포함) + 대소문자만 바꾸기
 * 거부 + 같은 이름(대소문자 무시)의 폴더 마디 거부. 같은 이름(그대로)은 호출하는 쪽이 「변화 없음」으로 먼저 거른다.
 */
export function agentProjectRenameProblem(
  from: string,
  name: string,
  projects: readonly string[],
  folders: readonly string[],
): string | null {
  if (sameProjectName(from, name)) return '대소문자만 바꾸는 이름 변경은 하지 않습니다(같은 이름으로 봅니다 — 다른 이름을 선택하세요).';
  const p = agentProjectNameProblem(name, projects);
  if (p) return p;
  const leaf = folders.map(folderLeafOf).find((l) => sameProjectName(l, name));
  if (leaf !== undefined) return `같은 이름(대소문자만 다른 이름 포함)의 폴더 「${leaf}」가 있어 그 이름으로 바꿀 수 없습니다.`;
  return null;
}

/** 폴더 새 경로(같은 부모·마지막 마디만 바뀜)의 문제(없으면 null) — 대소문자만 바꾸기 거부 + 폴더 만들기와 같은 경로 규칙 */
export function agentFolderRenameProblem(
  from: string,
  target: string,
  folders: readonly string[],
  projects: readonly string[],
): string | null {
  if (sameProjectName(from, target)) return '대소문자만 바꾸는 이름 변경은 하지 않습니다(같은 폴더로 봅니다 — 다른 이름을 선택하세요).';
  const r = agentFolderPathProblem(target, folders, projects);
  return r.ok ? null : r.problem;
}

/** 폴더 복제의 이름 제안(화면 「폴더 복제」와 같은 「… 복사본」 규칙 — 같은 부모의 폴더·같은 이름 프로젝트와 대소문자 무시로 겹치지 않게) */
export function suggestFolderDuplicateName(folder: string, folders: readonly string[], projects: readonly string[]): string {
  return suggestFolderCopyName(folderLeafOf(folder), (leaf) => {
    const p = siblingFolderPath(folder, leaf);
    return folders.some((f) => sameProjectName(f, p)) || projects.some((n) => sameProjectName(n, leaf));
  });
}

/**
 * 빈 폴더 지우기(delete)의 문제(없으면 null) — 폴더가 있고, 안(하위 폴더 포함)에 프로젝트가 없고(숨김 프로젝트·씬 템플릿도 센다 —
 * inside 는 부르는 쪽이 숨김까지 넣은 목록), 하위 폴더가 없어야. 폴더 기본 템플릿 지정은 부르는 쪽이 따로 본다(지연 로드라 비동기).
 */
export function agentFolderEmptyProblem(
  folder: string,
  folders: readonly string[],
  inside: readonly string[],
  hidden: readonly string[],
): string | null {
  if (!folders.includes(folder)) {
    return `폴더 「${folder}」가 없습니다 — project_list의 folders의 path를 그대로 넣으세요.`;
  }
  const shown = inside.filter((n) => !hidden.includes(n));
  const hid = inside.filter((n) => hidden.includes(n));
  if (shown.length > 0) {
    return `폴더 「${folder}」에 프로젝트 ${shown.map((n) => `「${n}」`).join(', ')}가 들어 있습니다 — 먼저 move로 다른 폴더로 옮기세요(같은 호출의 앞 op로 옮겨도 됩니다). 빈 폴더만 지웁니다.`;
  }
  if (hid.length > 0) {
    return `폴더 「${folder}」에 숨김 프로젝트(씬 템플릿 등) ${hid.map((n) => `「${n}」`).join(', ')}가 들어 있어 지우지 않습니다(이 도구로 옮기지 못함 — 사용자에게 알려 주세요).`;
  }
  const subs = folders.filter((f) => f.startsWith(folder + '/'));
  if (subs.length > 0) {
    return `폴더 「${folder}」에 하위 폴더 ${subs.map((f) => `「${f}」`).join(', ')}가 있습니다 — 하위 폴더를 먼저 delete로 지우세요(같은 호출에서 깊은 것부터). 빈 폴더만 지웁니다.`;
  }
  return null;
}

export const folderTemplateReason = (folder: string): string =>
  `폴더 「${folder}」에 폴더 기본 템플릿이 지정되어 있어 지우지 않습니다(지우면 폴더 전용 템플릿이 휴지통 없이 사라짐) — 사용자에게 알려 주세요.`;
export const folderTemplateUnknownReason = (folder: string): string =>
  `폴더 「${folder}」에 폴더 기본 템플릿이 지정되어 있는지 확인하지 못해 지우지 않습니다 — 잠시 뒤 다시 시도하거나 사용자에게 알려 주세요.`;

/**
 * 복제 전후 목록의 차이(created)를 원본 프로젝트와 잇는다 — 서비스는 이름이 겹치면 「이름 (2)」 처럼 붙인다. 원본 차례대로 같은 이름 또는
 * 「이름 (숫자)」 인 첫 사본을 잇고, 이어지지 않은 원본 = 빠진 것.
 */
export function matchClonedProjects(
  sources: readonly string[],
  created: readonly string[],
): { pairs: { source: string; name: string }[]; missing: string[]; unmatched: string[] } {
  let left = created.slice();
  let pairs: { source: string; name: string }[] = [];
  let missing: string[] = [];
  for (const s of sources) {
    const hit = left.find((c) => c === s || (c.startsWith(`${s} (`) && /^\d+\)$/.test(c.slice(s.length + 2))));
    if (hit === undefined) {
      missing = missing.concat([s]);
      continue;
    }
    pairs = pairs.concat([{ source: s, name: hit }]);
    left = left.filter((c) => c !== hit);
  }
  return { pairs, missing, unmatched: left };
}

/** 사이드카 저장 상태(true = 부팅 때 읽기 실패로 저장이 막혀 있음 — 서비스가 메모리만 바꾸고 저장을 건너뜀) */
export interface AgentFolderSidecarState {
  favorites: boolean;
  folderColors: boolean;
  folderOrder: boolean;
}

/**
 * 조작이 기대는 사이드카(옮기기는 없음 — 프로젝트 meta·파일 위치). 폴더 만들기·빈 폴더 지우기는 신 배치에서 folderOrder.json 을 쓴다
 * (빈 폴더가 남는 단일 출처 — 저장이 막혔으면 지운 폴더가 다시 켤 때 돌아온다).
 */
export function sidecarOf(op: AgentFolderOp['op']): keyof AgentFolderSidecarState | null {
  if (op === 'create' || op === 'order' || op === 'delete') return 'folderOrder';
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
  return `SDStudio가 켜질 때 ${SIDECAR_FILE[key]}를 읽지 못해 이 값의 저장을 막아 둔 상태입니다(기존 파일 보호) — 바꿔도 저장되지 않으므로 하지 않았습니다. 사용자에게 알려 주세요(앱을 다시 켜면 풀릴 수 있음).`;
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
  /** rename — 바뀐 뒤의 이름(폴더는 경로) */
  renamedTo?: string;
  /** duplicate — 만든 폴더 경로(실패해도 만들어졌으면 적음) */
  createdFolder?: string;
  /** duplicate — 만든 사본(원본 → 사본 이름) */
  createdProjects?: { source: string; name: string }[];
  /** duplicate — 사본이 만들어지지 않은 원본(서비스가 프로젝트 하나의 실패를 삼키고 계속한다) */
  missingProjects?: string[];
}

export interface AgentFolderRunOutcome {
  changed: boolean;
  results: AgentFolderOpResult[];
  /** 그 호출이 쌓은 전역 되돌리기 항목 id(잡지 못했으면 없음) */
  undoEntryId?: number;
  /** 시작하지 않은 사유(다른 project_manage 호출이 진행 중) */
  refused?: 'in-progress';
}

// ── 문구 ──

export const PROJECT_FOLDER_UNAVAILABLE =
  '이 창에서는 프로젝트 폴더를 정리할 수 없어 실행하지 않았습니다. SDStudio의 문제일 수 있으니 사용자에게 알려 주세요. 아무것도 바꾸지 않았습니다.';
export const PROJECT_FOLDER_NOTHING = '아무것도 바꾸지 않았습니다.';
export const PROJECT_FOLDER_PREPARE_HEAD = '조건에 맞지 않는 조작이 있어 아무것도 바꾸지 않았습니다(전부 아니면 전무). 조작별 사유:';
export const PROJECT_FOLDER_REVISION_CHANGED =
  '프로젝트 목록이 읽은 뒤 바뀌었습니다(사용자가 프로젝트·폴더를 만들거나 옮기거나 색·순서·즐겨찾기를 바꿨을 수 있음) — project_list로 다시 읽고 새 listRevision으로 조작을 다시 정하세요.';
export const PROJECT_FOLDER_REVISION_MALFORMED =
  'revision이 project_list가 준 listRevision이 아닙니다 — project_list를 불러 listRevision을 그대로 넣으세요.';
export const PROJECT_FOLDER_ALL_UNCHANGED = '모든 조작이 이미 그 값이라 실행하지 않았습니다(바뀐 것 없음, 되돌리기 기록 없음).';
export const PROJECT_FOLDER_UNDO_NOTE =
  'SDStudio의 되돌리기 한 번(Ctrl+Z 또는 알림의 되돌리기 버튼)으로 이 호출이 바꾼 것 전부가 함께 돌아갑니다.';
export const PROJECT_FOLDER_CREATE_UNDO_NOTE =
  '폴더 만들기의 되돌리기는 그 폴더가 비어 있고(프로젝트·다른 하위 폴더 없음) 폴더 기본 템플릿이 지정되지 않았을 때만 폴더를 지웁니다 — 그 사이 프로젝트를 넣었으면 폴더는 남습니다.';
export const PROJECT_FOLDER_PARTIAL_NOTE =
  '조작을 차례로 하던 중 하나가 실패해 그 앞의 조작만 바뀌었고 뒤의 조작은 하지 않았습니다(전부 아니면 전무가 아님) — project_list로 다시 읽어 지금 상태를 확인한 뒤 이어서 정하세요. 바뀐 부분은 되돌리기 한 번으로 함께 돌아갑니다.';
export const PROJECT_FOLDER_SKIPPED_REASON = '앞 조작이 실패해 하지 않았습니다.';
export const PROJECT_FOLDER_SIDECAR_UNKNOWN_NOTE =
  '즐겨찾기·폴더 색·폴더 순서 파일의 저장이 막혀 있는지 확인하지 못했습니다 — 바뀐 값이 앱을 다시 켜면 사라졌다면 사용자에게 알려 주세요.';
export const PROJECT_FOLDER_IN_PROGRESS =
  '다른 project_manage 호출이 아직 진행 중이라 실행하지 않았습니다. 그 호출이 끝난 뒤 다시 부르세요. 아무것도 바꾸지 않았습니다.';
export const PROJECT_FOLDER_DUPLICATE_NOTE =
  '폴더 복제는 되돌리기 기록이 없습니다 — 지우려면 delete 도구의 target: project로 사본 프로젝트를 휴지통에 보내세요(빈 폴더는 남음). 이미지는 복사하지 않았고(이미지까지는 project_create의 source·includeImages로 하나씩), 폴더 색·순서·폴더 기본 템플릿·빈 하위 폴더도 복사하지 않습니다. 같은 이름의 프로젝트가 있으면 사본 이름 뒤에 「 (2)」 같은 번호가 붙습니다.';
export const PROJECT_FOLDER_DUPLICATE_MISSING_NOTE =
  '일부 프로젝트는 사본이 만들어지지 않았습니다(missingProjects — SDStudio가 프로젝트 하나의 실패를 건너뛰고 계속함). 사용자에게 알리고 project_list로 확인하세요.';
export const PROJECT_FOLDER_DUPLICATE_PARTIAL_NOTE =
  '폴더 복제 도중 실패했습니다 — 만들어진 폴더·사본은 지우지 않고 남겼습니다(createdFolder·createdProjects, 되돌리기 없음). project_list로 다시 확인하세요.';
export const PROJECT_FOLDER_RENAME_TEMPLATE_NOTE =
  '숨김 씬 템플릿의 이름을 바꿔도 숨김 지정은 그대로 따라갑니다.';
export const PROJECT_FOLDER_DELETE_NOTE =
  '빈 폴더 지우기는 파일을 지우지 않고, 되돌리기로 폴더가 같은 순서·색으로 다시 생깁니다.';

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
    case 'rename':
      return o.target === 'project'
        ? `에이전트: 프로젝트 이름 변경: ${o.from} → ${o.name}`
        : `에이전트: 폴더 이름 변경: ${o.from} → ${siblingFolderPath(o.from, o.name)}`;
    case 'duplicate':
      return `에이전트: 폴더 복제(이미지 미포함): ${o.folder} → ${siblingFolderPath(o.folder, o.name ?? '')}`;
    case 'delete':
      return `에이전트: 빈 폴더 삭제: ${o.folder}`;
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
  /** 폴더 복제 호출인가(혼자 — 되돌리기 기록 없음) */
  duplicate: boolean;
  /** 이름을 바꿀 숨김 씬 템플릿이 있는가(결과 note 에 한 줄) */
  renamesTemplate: boolean;
  /** 빈 폴더 지우기가 있는가(결과 note 에 한 줄) */
  erasesFolder: boolean;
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
      result: toolError(`SDStudio가 아직 프로젝트 목록을 처음 읽는 중입니다. 잠시 뒤 다시 부르세요. ${PROJECT_FOLDER_NOTHING}`),
    };
  }
  return { ok: true, snap };
}

/** 받은 revision 과 지금 listRevision 의 대조 — 같으면 null */
function revisionReason(given: string, current: string): string | null {
  const m = compareRevision(given, current);
  if (m === 'same') return null;
  if (m === 'unread') return REVISION_LIST_UNREAD;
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
    case 'rename':
      return `ops[${i}] rename ${o.target === 'project' ? '프로젝트' : '폴더'} 「${o.from}」`;
    case 'duplicate':
      return `ops[${i}] duplicate 「${o.folder}」`;
    case 'delete':
      return `ops[${i}] delete 「${o.folder}」`;
    default:
      return `ops[${i}] favorite 「${o.project}」`;
  }
};

/**
 * 열람 범위(agentProjectScope.ts)에서 그 조작을 할 수 없는 사유(되면 null). 조작에 적힌 프로젝트와 폴더가 모두 범위 안이어야 한다.
 * 최상위 폴더 자신의 복제는 사본이 범위 밖(최상위)에 놓이므로 하지 않는다.
 */
function scopeOpProblem(o: AgentFolderOp, scope: ProjectScope, snap: AgentProjectListSnapshot): string | null {
  const proj = (n: string) => (scopeAllowsProject(scope, snap, n) ? null : projectScopeMissing(n));
  const dir = (p: string) => (scopeAllowsFolder(scope, p) ? null : folderScopeMissing(p));
  const first = (list: (string | null)[]) => list.find((x) => x !== null) ?? null;
  switch (o.op) {
    case 'create':
      return scopeAllowsCreating(scope) ? dir(o.path) : PROJECT_SCOPE_NO_CREATE;
    case 'move':
      return first(o.projects.map(proj).concat([dir(o.folder)]));
    case 'color':
    case 'delete':
      return dir(o.folder);
    case 'order':
      return first(o.folders.map(dir));
    case 'favorite':
      return proj(o.project);
    case 'rename':
      return o.target === 'project' ? proj(o.from) : dir(o.from);
    case 'duplicate':
      if (o.folder === scope.root) return `폴더 「${o.folder}」의 사본은 최상위에 놓여 지금 열람 범위 밖이 되므로 만들지 않습니다.`;
      return dir(o.folder);
    default:
      return null;
  }
}

/** 사람의 프로젝트 목록에 있는 프로젝트인가(숨김·템플릿 지정을 못 읽음·바쁨) — 문제(없으면 null). names = 같은 호출의 앞 조작까지 반영한 목록 */
function projectProblem(name: string, snap: AgentProjectListSnapshot, writer: AgentWriteOps, names: readonly string[] = snap.names): string | null {
  if (!names.includes(name)) return `프로젝트 「${name}」가 작업 공간 목록에 없습니다 — project_list의 name을 그대로 넣으세요.`;
  if (snap.templatesUnavailable) return `숨김 지정 목록을 읽지 못한 상태라 「${name}」가 숨김 프로젝트인지 확인할 수 없어 하지 않습니다.`;
  if (snap.hidden.includes(name)) {
    return snap.sceneTemplates.includes(name)
      ? `「${name}」는 숨김 씬 템플릿이라(사용자의 프로젝트 목록에 없음) 옮기거나 즐겨찾기하지 않습니다.`
      : `「${name}」는 SDStudio가 내부에서 쓰는 프로젝트(퀵 생성 전용)라 옮기거나 즐겨찾기하지 않습니다.`;
  }
  if (writer.projectBusyByName?.(name)) return `프로젝트 「${name}」가 이름 변경·이동·삭제·불러오기 중입니다 — 잠시 뒤 다시 시도하세요.`;
  return null;
}

/** 그 프로젝트의 예약 생성(대기 중 + 진행 중)이 남았으면 사유(모르면 null — 앱 쪽이 실행 직전에 다시 본다) */
function queueReason(deps: AgentReadDeps, name: string): string | null {
  try {
    const q = deps.queue();
    const r = q.projectRemains?.[name];
    if (typeof r === 'number' && r > 0) return `남은 ${r}장`;
    return q.runningProject === name ? '진행 중' : null;
  } catch {
    return null;
  }
}

/** 이미지 포함 복제 작업이 진행 중이면 그 번호(등록부를 못 읽으면 앱 쪽에 맡김) */
function deepCopyJobRunning(deps: AgentReadDeps): string | undefined {
  try {
    return deps.jobs?.list().find((r) => r.kind === DEEP_DUPLICATE_JOB_KIND && r.status === 'running')?.jobId;
  } catch {
    return undefined;
  }
}

export const renameQueueReason = (remain: string): string =>
  `그 프로젝트에 대기 중이거나 진행 중인 예약 생성이 있어(${remain}) 이름을 바꾸지 않습니다 — 생성이 끝난 뒤 다시 부르세요.`;
export const renameDeepCopyReason = (jobId: string): string =>
  `이미지 포함 복제 작업(작업 번호 ${jobId})이 진행 중이라 프로젝트 이름을 바꾸지 않습니다(복사 중인 프로젝트를 가리키는 이름이 바뀌지 않게) — job_status로 끝난 것을 확인한 뒤 다시 부르세요.`;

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
  let lockTargets: { at: number; name: string; verb: string }[] = [];
  let touched: string[] = [];
  // 묶음 6 — 이름 바꾸기가 바꾸는 가상 목록(뒤 조작은 바뀐 이름을 본다)
  let names = snap.names.slice();
  let hidden = snap.hidden.slice();
  let sceneTemplates = snap.sceneTemplates.slice();
  const vsnap = (): AgentProjectListSnapshot => ({ ...snap, names, hidden, sceneTemplates });
  let renamedProjects: string[] = [];
  let renamedFolders: string[] = [];
  let renamesTemplate = false;
  let plannedOps: AgentFolderOp[] = input.ops.slice();
  // 빈 폴더 지우기 — 가상 폴더 경로 → 스냅숏의 원래 경로(같은 호출에서 만든 폴더는 null: 템플릿 지정이 있을 수 없음).
  // 앞 op 의 폴더 이름 변경을 지나도 템플릿 지정(원래 경로의 키 — 서비스가 이름 변경 때 함께 옮김)을 원래 경로로 묻는다.
  let originOf: Record<string, string | null> = Object.fromEntries(folders.map((f) => [f, f]));
  let erased: string[] = [];
  let templateTargets: { at: number; folder: string; origin: string }[] = [];
  const deepJob = input.ops.some((o) => o.op === 'rename' && o.target === 'project') ? deepCopyJobRunning(deps) : undefined;
  // 열람 범위(조작마다 대상이 범위 안인지 먼저 본다. 이름 겹침 판정은 아래에서 전체 목록으로 그대로 한다)
  const scope = projectScopeFrom(deps, snap);

  input.ops.forEach((o, at) => {
    const item = opItem(at, o);
    const fail = (reason: string) => {
      problems = problems.concat([{ item, reason }]);
    };
    if (scope) {
      const out = scopeOpProblem(o, scope, { ...vsnap(), folderOf });
      if (out) return fail(out);
    }
    const side = sidecarOf(o.op);
    if (side && sidecar && sidecar[side]) return fail(sidecarBlockedReason(side));
    if (o.op === 'create') {
      const r = agentFolderPathProblem(o.path, folders, names);
      if (!r.ok) return fail(r.problem);
      folders = folders.concat(r.created);
      colors = { ...colors, ...Object.fromEntries(r.created.map((f) => [f, null])) };
      originOf = { ...originOf, ...Object.fromEntries(r.created.map((f) => [f, null])) };
      createdEarlier = true;
      changing = changing.concat([o]);
      rows = rows.concat([{ index: at, op: 'create', willChange: true, detail: { path: o.path, wouldCreate: r.created } }]);
      return;
    }
    if (o.op === 'move') {
      if (o.folder !== '' && !folders.includes(o.folder)) {
        return fail(`폴더 「${o.folder}」가 없습니다 — project_list의 folders의 path를 그대로 넣거나, 같은 호출의 앞선 create로 먼저 만드세요(최상위는 빈 글자).`);
      }
      let bad = false;
      let projRows: { name: string; from: string; willMove: boolean }[] = [];
      o.projects.forEach((name, k) => {
        if (o.projects.indexOf(name) !== k || moved.includes(name)) {
          bad = true;
          return fail(`프로젝트 「${name}」를 한 호출에서 두 번 옮기려 했습니다.`);
        }
        const p = projectProblem(name, vsnap(), writer);
        if (p) {
          bad = true;
          return fail(p);
        }
        const from = folderOf[name] ?? '';
        const willMove = from !== o.folder;
        if (willMove) lockTargets = lockTargets.concat([{ at, name, verb: '옮기지' }]);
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
      if (colored.includes(o.folder)) return fail(`폴더 「${o.folder}」의 색을 한 호출에서 두 번 바꾸려 했습니다.`);
      colored = colored.concat([o.folder]);
      if (!folders.includes(o.folder)) {
        return fail(`폴더 「${o.folder}」가 없습니다 — project_list의 folders의 path를 그대로 넣으세요(같은 호출의 앞선 create로 만드는 폴더도 됩니다).`);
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
    if (o.op === 'rename' && o.target === 'project') {
      if (renamedProjects.includes(o.from)) return fail(`프로젝트 「${o.from}」의 이름을 한 호출에서 두 번 바꾸려 했습니다.`);
      const ns = vsnap();
      if (!names.includes(o.from)) return fail(`프로젝트 「${o.from}」가 작업 공간 목록에 없습니다 — project_list의 name을 그대로 넣으세요.`);
      if (snap.templatesUnavailable) return fail(`숨김 지정 목록을 읽지 못한 상태라 「${o.from}」가 SDStudio 내부용 프로젝트인지 확인할 수 없어 하지 않습니다.`);
      const isTemplate = ns.sceneTemplates.includes(o.from);
      if (ns.hidden.includes(o.from) && !isTemplate) {
        return fail(`「${o.from}」는 SDStudio가 내부에서 쓰는 프로젝트(퀵 생성 전용)라 이름을 바꾸지 않습니다.`);
      }
      if (writer.projectBusyByName?.(o.from)) return fail(`프로젝트 「${o.from}」가 이름 변경·이동·삭제·불러오기 중입니다 — 잠시 뒤 다시 시도하세요.`);
      touched = touched.concat([o.from]);
      if (o.name === o.from) {
        rows = rows.concat([{ index: at, op: 'rename', willChange: false, detail: { project: o.from, name: o.name } }]);
        return;
      }
      const np = agentProjectRenameProblem(o.from, o.name, names, folders);
      if (np) return fail(np);
      const q = queueReason(deps, o.from);
      if (q) return fail(renameQueueReason(q));
      if (deepJob !== undefined) return fail(renameDeepCopyReason(deepJob));
      lockTargets = lockTargets.concat([{ at, name: o.from, verb: '이름을 바꾸지' }]);
      renamedProjects = renamedProjects.concat([o.name]);
      const swap = (list: string[]) => list.map((n) => (n === o.from ? o.name : n));
      names = swap(names);
      hidden = swap(hidden);
      sceneTemplates = swap(sceneTemplates);
      folderOf = Object.fromEntries(Object.entries(folderOf).map(([n, f]) => [n === o.from ? o.name : n, f]));
      favorites = new Set(swap([...favorites]));
      if (isTemplate) renamesTemplate = true;
      changing = changing.concat([o]);
      rows = rows.concat([{ index: at, op: 'rename', willChange: true, detail: { project: o.from, name: o.name, ...(isTemplate ? { sceneTemplate: true } : {}) } }]);
      return;
    }
    if (o.op === 'rename') {
      if (renamedFolders.includes(o.from)) return fail(`폴더 「${o.from}」의 이름을 한 호출에서 두 번 바꾸려 했습니다.`);
      if (!folders.includes(o.from)) {
        return fail(`폴더 「${o.from}」가 없습니다 — project_list의 folders의 path를 그대로 넣으세요(같은 호출의 앞선 create로 만든 폴더도 됩니다).`);
      }
      const target = siblingFolderPath(o.from, o.name);
      const inside = projectsUnder(o.from, folderOf, names);
      if (target === o.from) {
        rows = rows.concat([{ index: at, op: 'rename', willChange: false, detail: { folder: o.from, name: o.name, to: target } }]);
        return;
      }
      const fp = agentFolderRenameProblem(o.from, target, folders, names);
      if (fp) return fail(fp);
      const busy = inside.filter((n) => writer.projectBusyByName?.(n));
      if (busy.length > 0) return fail(`폴더 안의 프로젝트 ${busy.map((n) => `「${n}」`).join(', ')}가 이름 변경·이동·삭제·불러오기 중입니다 — 잠시 뒤 다시 시도하세요.`);
      touched = touched.concat(inside);
      lockTargets = lockTargets.concat(inside.map((name) => ({ at, name, verb: '폴더 이름을 바꾸지' })));
      renamedFolders = renamedFolders.concat([target]);
      const mapPath = (f: string) => (f === o.from ? target : f.startsWith(o.from + '/') ? target + f.slice(o.from.length) : f);
      folders = folders.map(mapPath);
      colors = Object.fromEntries(Object.entries(colors).map(([f, c]) => [mapPath(f), c]));
      originOf = Object.fromEntries(Object.entries(originOf).map(([f, src]) => [mapPath(f), src]));
      folderOf = Object.fromEntries(Object.entries(folderOf).map(([n, f]) => [n, f === '' ? f : mapPath(f)]));
      changing = changing.concat([o]);
      rows = rows.concat([{ index: at, op: 'rename', willChange: true, detail: { folder: o.from, name: o.name, to: target, projects: inside.length } }]);
      return;
    }
    if (o.op === 'duplicate') {
      if (!folders.includes(o.folder)) return fail(`폴더 「${o.folder}」가 없습니다 — project_list의 folders의 path를 그대로 넣으세요.`);
      if (snap.templatesUnavailable) return fail('숨김 지정 목록을 읽지 못한 상태라 폴더 안에 숨김 프로젝트가 있는지 확인할 수 없어 하지 않습니다.');
      const inside = projectsUnder(o.folder, folderOf, names);
      if (inside.length === 0) return fail(`폴더 「${o.folder}」에 복제할 프로젝트가 없습니다(빈 폴더·빈 하위 폴더는 복제하지 않습니다).`);
      const hid = inside.filter((n) => hidden.includes(n));
      if (hid.length > 0) return fail(`폴더 안에 숨김 프로젝트 ${hid.map((n) => `「${n}」`).join(', ')}가 있어 복제하지 않습니다(사본은 보이는 프로젝트가 되므로).`);
      const busy = inside.filter((n) => writer.projectBusyByName?.(n));
      if (busy.length > 0) return fail(`폴더 안의 프로젝트 ${busy.map((n) => `「${n}」`).join(', ')}가 이름 변경·이동·삭제·불러오기 중입니다 — 잠시 뒤 다시 시도하세요.`);
      const job = deepCopyJobRunning(deps);
      if (job !== undefined) return fail(`이미지 포함 복제 작업(작업 번호 ${job})이 진행 중이라 복제하지 않습니다 — job_status로 끝난 것을 확인한 뒤 다시 부르세요.`);
      const nameGiven = o.name !== undefined;
      const leaf = o.name ?? suggestFolderDuplicateName(o.folder, folders, names);
      const target = siblingFolderPath(o.folder, leaf);
      const r = agentFolderPathProblem(target, folders, names);
      if (!r.ok) return fail(`${nameGiven ? '' : `제안한 이름 「${leaf}」 이 맞지 않습니다 — name 을 직접 넣으세요. `}${r.problem}`);
      touched = touched.concat(inside);
      lockTargets = lockTargets.concat(inside.map((name) => ({ at, name, verb: '복제하지' })));
      plannedOps = plannedOps.map((x, i) => (i === at ? { op: 'duplicate', folder: o.folder, name: leaf } : x));
      changing = changing.concat([{ op: 'duplicate', folder: o.folder, name: leaf }]);
      rows = rows.concat([
        {
          index: at,
          op: 'duplicate',
          willChange: true,
          detail: { folder: o.folder, name: leaf, nameSuggested: !nameGiven, wouldCreate: target, projects: inside, images: false },
        },
      ]);
      return;
    }
    if (o.op === 'delete') {
      if (erased.includes(o.folder)) return fail(`폴더 「${o.folder}」를 한 호출에서 두 번 지우려 했습니다.`);
      if (snap.templatesUnavailable) {
        return fail('템플릿 지정 목록을 읽지 못한 상태라 폴더 기본 템플릿 지정·숨김 프로젝트가 있는지 확인할 수 없어 지우지 않습니다.');
      }
      const ep = agentFolderEmptyProblem(o.folder, folders, projectsUnder(o.folder, folderOf, names), hidden);
      if (ep) return fail(ep);
      const origin = originOf[o.folder] ?? null;
      if (origin !== null) {
        if (snap.folders.some((f) => f.path === origin && f.defaultTemplate !== undefined)) return fail(folderTemplateReason(o.folder));
        templateTargets = templateTargets.concat([{ at, folder: o.folder, origin }]);
      }
      erased = erased.concat([o.folder]);
      folders = folders.filter((f) => f !== o.folder);
      colors = Object.fromEntries(Object.entries(colors).filter(([f]) => f !== o.folder));
      originOf = Object.fromEntries(Object.entries(originOf).filter(([f]) => f !== o.folder));
      changing = changing.concat([o]);
      rows = rows.concat([{ index: at, op: 'delete', willChange: true, detail: { folder: o.folder } }]);
      return;
    }
    // favorite
    if (faved.includes(o.project)) return fail(`프로젝트 「${o.project}」의 즐겨찾기를 한 호출에서 두 번 바꾸려 했습니다.`);
    faved = faved.concat([o.project]);
    touched = touched.concat([o.project]);
    const p = projectProblem(o.project, vsnap(), writer);
    if (p) return fail(p);
    const willChange = favorites.has(o.project) !== o.on;
    favorites = new Set(o.on ? [...favorites, o.project] : [...favorites].filter((n) => n !== o.project));
    if (willChange) changing = changing.concat([o]);
    rows = rows.concat([{ index: at, op: 'favorite', willChange, detail: { project: o.project, on: o.on } }]);
  });

  // 다른 창에 열린 프로젝트(옮길 것·이름을 바꿀 것·폴더 이름 변경과 복제는 그 폴더 안 전부 — 읽기만. 실행 때 다시 본다)
  if (problems.length === 0 && deps.projectOpenElsewhere) {
    for (const t of lockTargets) {
      let elsewhere: boolean | undefined;
      try {
        elsewhere = await deps.projectOpenElsewhere(t.name);
      } catch (e) {
        problems = problems.concat([
          { item: opItem(t.at, input.ops[t.at]), reason: `프로젝트 「${t.name}」가 다른 SDStudio 창에 열려 있는지 확인하지 못했습니다(${errText(e)}) — 잠시 뒤 다시 시도하세요.` },
        ]);
        continue;
      }
      if (elsewhere === true) {
        problems = problems.concat([
          {
            item: opItem(t.at, input.ops[t.at]),
            reason: `프로젝트 「${t.name}」가 다른 SDStudio 창에 열려 있어 ${t.verb} 않습니다 — 사용자에게 그 창을 닫아 달라고 알려 주세요.`,
          },
        ]);
      }
    }
  }
  // 빈 폴더 지우기의 폴더 기본 템플릿 지정(지정 저장소가 지연 로드라 비동기 — 읽기만. 실행 때 다시 본다). 조회가 없거나 던지면 모름 → 거절
  if (problems.length === 0) {
    for (const t of templateTargets) {
      let assigned: boolean | undefined;
      try {
        assigned = writer.folderHasTemplate ? await writer.folderHasTemplate(t.origin) : undefined;
      } catch {
        assigned = undefined;
      }
      if (assigned === false) continue;
      problems = problems.concat([
        { item: opItem(t.at, input.ops[t.at]), reason: assigned === true ? folderTemplateReason(t.folder) : folderTemplateUnknownReason(t.folder) },
      ]);
    }
  }
  if (problems.length > 0) return { ok: false, result: refusal(PROJECT_FOLDER_PREPARE_HEAD, problems, { listRevision: current }) };
  return {
    ok: true,
    plan: {
      ops: plannedOps,
      rows,
      revision: current,
      changing,
      projectsTouched: Array.from(new Set(touched)),
      sidecarUnknown: sidecar === null,
      label: projectFolderLabel(changing),
      duplicate: hasFolderDuplicate(input),
      renamesTemplate,
      erasesFolder: erased.length > 0,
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
      plan.duplicate ? PROJECT_FOLDER_DUPLICATE_NOTE : PROJECT_FOLDER_UNDO_NOTE,
      hasCreate ? PROJECT_FOLDER_CREATE_UNDO_NOTE : '',
      plan.renamesTemplate ? PROJECT_FOLDER_RENAME_TEMPLATE_NOTE : '',
      plan.erasesFolder ? PROJECT_FOLDER_DELETE_NOTE : '',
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
    case 'rename':
      return o.target === 'project' ? { project: o.from, name: o.name } : { folder: o.from, name: o.name };
    case 'duplicate':
      return { folder: o.folder, ...(o.name !== undefined ? { name: o.name } : {}) };
    case 'delete':
      return { folder: o.folder };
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
      ...(r?.renamedTo !== undefined ? { renamedTo: r.renamedTo } : {}),
      ...(r?.createdFolder !== undefined ? { createdFolder: r.createdFolder } : {}),
      ...(r?.createdProjects ? { createdProjects: r.createdProjects } : {}),
      ...(r?.missingProjects && r.missingProjects.length > 0 ? { missingProjects: r.missingProjects } : {}),
    };
  });
  const applied = results.filter((r) => r.status === 'applied').length;
  const failed = results.filter((r) => r.status === 'failed').length;
  // 옮기기 하나 안에서 앞 프로젝트만 옮겨진 경우도 「바뀐 것」
  const anyChange = outcome.changed;
  const createdApplied = results.some((r) => r.op === 'create' && r.status === 'applied');
  const dup = plan.duplicate;
  const missing = results.some((r) => 'missingProjects' in r);
  const templateRenamed = plan.renamesTemplate && results.some((r) => r.op === 'rename' && r.status === 'applied');
  const folderErased = results.some((r) => r.op === 'delete' && r.status === 'applied');
  const notes = [
    ...(failed > 0 && anyChange ? [dup ? PROJECT_FOLDER_DUPLICATE_PARTIAL_NOTE : PROJECT_FOLDER_PARTIAL_NOTE] : []),
    ...(failed > 0 && !anyChange ? [`실패한 조작이 있어 그 뒤는 하지 않았고, 바뀐 것은 없습니다. ${PROJECT_FOLDER_NOTHING}`] : []),
    ...(missing ? [PROJECT_FOLDER_DUPLICATE_MISSING_NOTE] : []),
    ...(anyChange ? [dup ? PROJECT_FOLDER_DUPLICATE_NOTE : PROJECT_FOLDER_UNDO_NOTE] : []),
    ...(anyChange && !dup && outcome.undoEntryId === undefined ? ['(알림에 되돌리기 버튼를 잇지 못했습니다 — SDStudio의 되돌리기 버튼·Ctrl+Z로 되돌릴 수 있습니다.)'] : []),
    ...(createdApplied ? [PROJECT_FOLDER_CREATE_UNDO_NOTE] : []),
    ...(templateRenamed ? [PROJECT_FOLDER_RENAME_TEMPLATE_NOTE] : []),
    ...(folderErased ? [PROJECT_FOLDER_DELETE_NOTE] : []),
    ...(!anyChange && failed === 0 ? [PROJECT_FOLDER_ALL_UNCHANGED] : []),
    ...(plan.sidecarUnknown ? [PROJECT_FOLDER_SIDECAR_UNKNOWN_NOTE] : []),
  ];
  const data = {
    ok: failed === 0 && !missing,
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
    if (o.op === 'rename') return [o.target === 'project' ? o.name : siblingFolderPath(o.from, o.name)];
    if (o.op === 'duplicate') return [siblingFolderPath(o.folder, o.name ?? '')];
    if (o.op === 'delete') return [o.folder];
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
    reportFailure: (plan: FolderPlan, error: unknown) =>
      toolError(`폴더 정리 중 오류가 났습니다(${errText(error)}). ${plan.duplicate ? PROJECT_FOLDER_DUPLICATE_PARTIAL_NOTE : PROJECT_FOLDER_PARTIAL_NOTE}`),
    mayHaveChangedOnFailure: () => true,
    activity: (plan: FolderPlan, outcome: AgentFolderRunOutcome) => ({
      tool: 'project_manage' as const,
      label: plan.label,
      changedCount: outcome.results.filter((r) => r.status === 'applied' || (r.projects ?? []).some((p) => p.status === 'applied')).length,
      targets: targetsOf(plan),
      ...(typeof outcome.undoEntryId === 'number' ? { undoEntryId: outcome.undoEntryId } : {}),
    }),
  };
}

const NAME_LIST = (maxItems: number) => ({
  type: 'array',
  minItems: 1,
  maxItems,
  items: { type: 'string', minLength: 1, maxLength: PROJECT_FOLDER_MAX_LENGTH },
});

export const PROJECT_FOLDER_DEF: ActionDef<ProjectFolderInput, AgentToolResult, AgentReadDeps> = {
  name: 'project_manage',
  title: '프로젝트·폴더 정리',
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
      },
      ops: {
        type: 'array',
        minItems: 1,
        maxItems: PROJECT_FOLDER_OPS_MAX,
        items: {
          type: 'object',
          properties: {
            op: {
              type: 'string',
              enum: [...PROJECT_FOLDER_OP_NAMES],
            },
            path: {
              type: 'string',
              minLength: 1,
              maxLength: PROJECT_FOLDER_MAX_LENGTH,
            },
            projects: NAME_LIST(PROJECT_FOLDER_MOVE_MAX),
            folder: {
              type: 'string',
              maxLength: PROJECT_FOLDER_MAX_LENGTH,
            },
            color: {
              type: ['string', 'null'],
              maxLength: 32,
            },
            folders: NAME_LIST(PROJECT_FOLDER_ORDER_MAX),
            project: {
              type: 'string',
              minLength: 1,
              maxLength: PROJECT_NAME_MAX_LENGTH,
            },
            on: { type: 'boolean' },
            name: {
              type: 'string',
              minLength: 1,
              maxLength: PROJECT_FOLDER_MAX_LENGTH,
            },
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
  // 사람의 폴더 만들기·옮기기·색·순서·즐겨찾기·이름 바꾸기에는 확인 창이 없고 되돌리기 기록이 있다(전역 스택 — projectFolderUndo).
  // 폴더 복제(duplicate — 호출에 혼자)는 사람 쪽에도 기록이 없다 — 되살릴 길 = 사본 프로젝트를 프로젝트 휴지통으로(project_create 와 같은 trash)
  // 빈 폴더 지우기(delete)는 사람 화면에 확인 창이 있지만, 잃는 것이 폴더 이름·색·순서뿐이고 같은 기록 함수(deleteFolderRecorded)로 되돌아와
  // 종류 edit·확인 없음으로 둔다(2026-12-12 사용자 결정 — 묶음 6 의 「붙인 것 빼기 = edit」과 같은 판단, 고정 표 C14a)
  humanConfirm: false,
  recovery: (input) => (hasFolderDuplicate(input) ? 'trash' : 'undo'),
  available: writerAvailable,
  describe: (input) =>
    hasFolderDuplicate(input) ? `폴더 「${(input.ops[0] as { folder: string }).folder}」 복제(이미지 미포함)` : `프로젝트 폴더 정리 ${input.ops.length}개 조작`,
  run: (input, ctx) => executeWorkspaceWrite(ctx, folderSteps(ctx, input), false),
  preview: (input, ctx) => executeWorkspaceWrite(ctx, folderSteps(ctx, input), true),
};
