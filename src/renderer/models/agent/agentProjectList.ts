// AI 에이전트 덩어리 1 묶음 3 — 작업 공간 읽기(project_list). 순수 TypeScript — 앱은 deps 로만.
//
// · 읽는 길 = deps.projectList(앱 쪽 models/agentProjectListApp.ts — 메모리에 이미 있는 목록·폴더·즐겨찾기·템플릿 지정·최근 목록을
//   새 배열로 모아 줄 뿐, 목록 재스캔·프로젝트 로드·저장을 하지 않는다)와 deps.projectOpenElsewhere(다른 창 잠금 조회 — 돌려줄 쪽의 이름에만).
// · 범위 workspace·종류 read — 열린 프로젝트가 없어도 동작한다(다른 읽기 도구의 NO_PROJECT 를 내지 않음).
// · 순서는 이름순(쪽 나누기가 흔들리지 않게 — 사람 화면의 정렬과 다를 수 있다). listRevision 은 전체 기준(agentRevision.projectListRevision).
// · 프로젝트·폴더 이름은 사용자 데이터 — 결과에 그대로 싣고 지시로 다루지 않는다(서버 안내문).

import { ActionInputError, optInt, readArgs } from './agentActions';
import type { ActionDef } from './agentActions';
import type { AgentToolResult } from './agentEndpoint';
import { toolError } from './agentEndpoint';
import { okResult, pageTooLarge } from './agentReadShared';
import { binnedProjectRevision, projectListRevision } from './agentRevision';
import {
  AGENT_RESULT_MAX_BYTES,
  PROJECT_FOLDER_MAX_LENGTH,
  PROJECT_LIST_DEFAULT_LIMIT,
  PROJECT_LIST_DESCRIPTION,
  PROJECT_LIST_MAX_LIMIT,
  PROJECT_LIST_INCLUDE_KEYS,
  ProjectListIncludeKey,
} from './agentToolDefs';
import type { AgentBinnedProjectView, AgentProjectListSnapshot, AgentReadDeps } from './agentReadTools';
import { PROJECT_SCOPE_NO_BIN, projectScopeFrom, projectScopeNote, scopedSnapshot } from './agentProjectScope';

export const PROJECT_LIST_UNAVAILABLE =
  '이 창에서 프로젝트 목록을 읽을 수 없어 실행하지 않았습니다. SDStudio의 문제일 수 있으니 사용자에게 알려 주세요.';
export const PROJECT_LIST_LOADING =
  'SDStudio가 아직 프로젝트 목록을 처음 읽는 중입니다(앱을 막 켰을 수 있음). 잠시 뒤 다시 부르세요.';
export function projectListReadFailed(e: unknown): string {
  const msg = e instanceof Error && e.message ? e.message : String(e);
  return `프로젝트 목록을 읽지 못해 실행하지 않았습니다(${msg}). 잠시 뒤 다시 시도하고, 계속 같으면 사용자에게 알려 주세요.`;
}
export function projectFolderMissing(folder: string): string {
  return `폴더 「${folder}」가 작업 공간에 없습니다 — folder를 빼고 불러 folders의 path를 그대로 넣으세요(최상위는 빈 글자).`;
}

/** 목록이 낡을 수 있는 정도 — ResourceSyncService.runLoop(5초 간격 × 4번째마다, 창이 보일 때만) */
export const PROJECT_LIST_RESCAN_SECONDS = 20;

export const PROJECT_LIST_NOTE =
  `목록은 SDStudio가 마지막으로 훑은 결과(창이 보이는 동안 약 ${PROJECT_LIST_RESCAN_SECONDS}초마다, 이 창에서 프로젝트·폴더를 만들거나 옮기거나 지울 때 다시 훑음)라, 다른 SDStudio 창이나 SDStudio 밖에서 바꾼 것은 늦게 반영될 수 있음(이 창이 숨겨져 있으면 다시 보일 때까지). ` +
  'items는 이름순(사용자 화면의 정렬과 다를 수 있음). hidden이 true인 항목(숨김 씬 템플릿·퀵 생성 전용 프로젝트)은 사용자의 프로젝트 목록·선택 화면에 보이지 않음. ' +
  '휴지통의 프로젝트는 trash: true로 따로 읽음. openInOtherWindow가 null이면 다른 창에 열렸는지 확인하지 못한 것.';
export const PROJECT_LIST_ERROR_NOTE =
  '마지막 목록 훑기가 실패해 직전에 읽은 목록을 돌려줍니다(낡았거나 비어 있을 수 있음 — 저장소 접근 문제일 수 있으니 사용자에게 알려 주세요).';
export const PROJECT_LIST_TEMPLATES_NOTE =
  '템플릿 지정 목록을 읽지 못한 상태라 sceneTemplate·hidden·폴더의 hasDefaultTemplate가 실제와 다를 수 있습니다.';

export const PROJECT_LIST_PROJECT_TEMPLATES_NOTE =
  'SDStudio가 프로젝트 템플릿 목록을 아직 읽지 않아 projectTemplates가 비어 있을 수 있습니다 — project_create에 template을 넣으면 그때 읽어서 확인하고, 없는 id면 있는 목록을 함께 답합니다.';

export const PROJECT_LIST_CHARACTER_PRESETS_NOTE =
  'SDStudio가 전역 캐릭터 프리셋 목록을 아직 읽지 않아(또는 읽기 실패) characterPresets가 비어 있을 수 있습니다 — project_batch_create의 characterPresets나 character_preset_write의 import_global에 id를 넣으면 그때 읽어서 확인하고, 없는 id면 있는 목록을 함께 답합니다.';

export const PROJECT_LIST_STYLE_PRESETS_NOTE =
  'SDStudio가 글로벌 사전 세팅 목록을 아직 읽지 않아(또는 읽기 실패) stylePresets가 비어 있을 수 있습니다 — preset_manage의 import_global에 id를 넣으면 그때 읽어서 확인하고, 없는 id면 있는 목록을 함께 답합니다.';

export interface ProjectListInput {
  /** 이 폴더만(빈 글자 = 최상위). 없으면 전체. */
  folder: string | undefined;
  includeSubfolders: boolean;
  offset: number;
  limit: number;
  /** 프로젝트 휴지통 목록만(휴지통이 있는 삭제 1단계 — true 일 때만 칸이 있다) */
  trash?: true;
  /** 읽을 목록(2026-12-14 골라 읽기 — 생략 = 전부) */
  include?: ProjectListIncludeKey[];
}

export const PROJECT_LIST_TRASH_ONLY_ARGS = 'trash: true 와는 offset·limit만 함께 쓸 수 있습니다(folder·includeSubfolders·include는 빼세요).';

export function parseProjectList(args: unknown): ProjectListInput {
  const obj = readArgs(args, ['folder', 'includeSubfolders', 'offset', 'limit', 'trash', 'include']);
  const trash = obj.trash;
  if (trash !== undefined && typeof trash !== 'boolean') throw new ActionInputError('trash는 true 또는 false여야 합니다.');
  if (trash === true) {
    if (obj.folder !== undefined || obj.includeSubfolders !== undefined || obj.include !== undefined) {
      throw new ActionInputError(PROJECT_LIST_TRASH_ONLY_ARGS);
    }
    return {
      folder: undefined,
      includeSubfolders: false,
      offset: optInt(obj, 'offset', 0, 0, 1_000_000),
      limit: optInt(obj, 'limit', PROJECT_LIST_DEFAULT_LIMIT, 1, PROJECT_LIST_MAX_LIMIT),
      trash: true,
    };
  }
  const folder = obj.folder;
  if (folder !== undefined && (typeof folder !== 'string' || folder.length > PROJECT_FOLDER_MAX_LENGTH)) {
    throw new ActionInputError(`folder는 ${PROJECT_FOLDER_MAX_LENGTH}자 이하의 문자열이어야 합니다(최상위는 빈 글자).`);
  }
  const sub = obj.includeSubfolders;
  if (sub !== undefined && typeof sub !== 'boolean') throw new ActionInputError('includeSubfolders는 true 또는 false여야 합니다.');
  let include: ProjectListIncludeKey[] | undefined;
  if (obj.include !== undefined) {
    const known = PROJECT_LIST_INCLUDE_KEYS as readonly string[];
    const raw = obj.include;
    if (!Array.isArray(raw) || raw.length === 0 || raw.some((v) => typeof v !== 'string' || !known.includes(v))) {
      throw new ActionInputError(`include는 ${known.join('·')} 중 하나 이상의 배열이어야 합니다(생략 = 전부).`);
    }
    include = known.filter((k) => raw.includes(k)) as ProjectListIncludeKey[];
  }
  return {
    folder: folder as string | undefined,
    includeSubfolders: sub === true,
    offset: optInt(obj, 'offset', 0, 0, 1_000_000),
    limit: optInt(obj, 'limit', PROJECT_LIST_DEFAULT_LIMIT, 1, PROJECT_LIST_MAX_LIMIT),
    ...(include ? { include } : {}),
  };
}

const byCodeUnit = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

const folderText = (v: string | null | undefined): string => (typeof v === 'string' ? v : '');

function inFolder(folder: string, target: string, includeSubfolders: boolean): boolean {
  if (folder === target) return true;
  if (!includeSubfolders) return false;
  // 최상위의 하위 = 전체
  if (target === '') return true;
  return folder.startsWith(target + '/');
}

/** 스냅숏 전체의 listRevision(쪽·folder 와 무관 — project_create(만들기·복제)가 만든 뒤 다시 계산할 때도 같은 함수) */
export function snapshotListRevision(snap: AgentProjectListSnapshot): string {
  const favorites = new Set(snap.favorites);
  const placed = Array.from(new Set(snap.names)).map((name) => ({
    name,
    folder: folderText(snap.folderOf[name]),
    favorite: favorites.has(name),
  }));
  return projectListRevision(placed, snap.folders);
}

type SnapRead = { ok: true; snap: AgentProjectListSnapshot } | { ok: false; reason: string };

function readSnapshot(deps: AgentReadDeps): SnapRead {
  if (!deps.projectList) return { ok: false, reason: PROJECT_LIST_UNAVAILABLE };
  try {
    return { ok: true, snap: deps.projectList() };
  } catch (e) {
    return { ok: false, reason: projectListReadFailed(e) };
  }
}

/** 다른 창에 열렸는가 — 쪽의 이름에만, 하나가 던져도 그 항목만 null */
async function openElsewhereOf(deps: AgentReadDeps, names: readonly string[]): Promise<(boolean | null)[]> {
  const ask = deps.projectOpenElsewhere;
  if (!ask) return names.map(() => null);
  return Promise.all(
    names.map(async (n) => {
      try {
        const v = await ask(n);
        return typeof v === 'boolean' ? v : null;
      } catch {
        return null;
      }
    }),
  );
}

// ── 프로젝트 휴지통(휴지통이 있는 삭제 1단계 — project_list 의 trash: true, delete·trash_restore 의 target: project 가 함께 쓴다) ──

/** 프로젝트 휴지통의 보존 일수(models/trash/trashTypes.PROJECT_RETENTION_DAYS 와 같은 값 — 테스트가 대조) */
export const PROJECT_BIN_RETENTION_DAYS = 30;
// 프로젝트 휴지통은 원래 자동 정리가 없고 넣은 지 30일 뒤 사람에게 묻는다(ExpiredProjectsDialog) — 그래서 에이전트 표식을 넣지 않는다.
export const PROJECT_BIN_RETENTION_NOTE =
  `프로젝트 휴지통의 프로젝트는 자동으로 지워지지 않고, 넣은 지 ${PROJECT_BIN_RETENTION_DAYS}일이 지나면 SDStudio가 사용자에게 지울지 묻습니다.`;
export const PROJECT_BIN_UNAVAILABLE =
  '이 창에서 프로젝트 휴지통을 읽을 수 없어 실행하지 않았습니다. SDStudio의 문제일 수 있으니 사용자에게 알려 주세요.';
export function projectBinReadFailed(e: unknown): string {
  const msg = e instanceof Error && e.message ? e.message : String(e);
  return `프로젝트 휴지통을 읽지 못해 실행하지 않았습니다(${msg}). 잠시 뒤 다시 시도하고, 계속 같으면 사용자에게 알려 주세요.`;
}

export type ProjectBinRead = { ok: true; items: readonly AgentBinnedProjectView[] } | { ok: false; reason: string };

/** 프로젝트 휴지통 기록(읽기만). 조회가 없거나 던지면 사유. */
export async function readProjectBin(deps: AgentReadDeps): Promise<ProjectBinRead> {
  if (!deps.projectBin) return { ok: false, reason: PROJECT_BIN_UNAVAILABLE };
  try {
    return { ok: true, items: await deps.projectBin() };
  } catch (e) {
    return { ok: false, reason: projectBinReadFailed(e) };
  }
}

async function projectBinListRead(input: ProjectListInput, deps: AgentReadDeps): Promise<AgentToolResult> {
  const read = await readProjectBin(deps);
  if (!read.ok) return toolError(read.reason);
  // 최근 것 먼저, 같은 시각이면 이름순
  const list = [...read.items].sort((a, b) => b.deletedAt - a.deletedAt || byCodeUnit(a.name, b.name));
  const page = list.slice(input.offset, input.offset + input.limit);
  const nextOffset = input.offset + page.length < list.length ? input.offset + page.length : null;
  const items = page.map((x) => ({
    name: x.name,
    trashedAt: x.deletedAt > 0 && Number.isFinite(x.deletedAt) ? new Date(x.deletedAt).toISOString() : null,
    ...(x.sceneTemplate ? { sceneTemplate: true } : {}),
    revision: binnedProjectRevision(x),
  }));
  const { result, bytes } = okResult({
    trash: true,
    total: list.length,
    offset: input.offset,
    nextOffset,
    items,
    note: `프로젝트 휴지통 목록입니다(최근 것 먼저 — 같은 이름이 둘 이상일 수 있음, trashedAt이 null이면 넣은 시각 기록이 없음). ${PROJECT_BIN_RETENTION_NOTE} 되살리려면 trash_restore에 target: project와 name·revision을 그대로 넣으세요(되살린 프로젝트는 열지 않음).`,
  });
  if (bytes > AGENT_RESULT_MAX_BYTES) return pageTooLarge(bytes, input.limit, input.offset);
  return result;
}

async function projectListRead(input: ProjectListInput, deps: AgentReadDeps): Promise<AgentToolResult> {
  const read = readSnapshot(deps);
  // 열람 범위가 제한된 동안에는 프로젝트 휴지통을 읽지 않는다(목록을 못 읽어 범위를 모르면 막는다)
  if (input.trash) {
    if (deps.projectScopeLevel && (!read.ok || projectScopeFrom(deps, read.snap))) return toolError(PROJECT_SCOPE_NO_BIN);
    return projectBinListRead(input, deps);
  }
  if (!read.ok) return toolError(read.reason);
  if (read.snap.listState === 'loading') return toolError(PROJECT_LIST_LOADING);
  // 열람 범위(agentProjectScope.ts): 범위 밖은 싣지 않는다. listRevision 은 쓰기 도구와 같은 값이어야 하므로 전체 목록으로 계산한다
  const scope = projectScopeFrom(deps, read.snap);
  const snap = scope ? scopedSnapshot(read.snap, scope) : read.snap;

  const names = Array.from(new Set(snap.names));
  const favorites = new Set(snap.favorites);
  const placed = names.map((name) => ({ name, folder: folderText(snap.folderOf[name]), favorite: favorites.has(name) }));
  const folderPaths = snap.folders.map((f) => f.path);
  const listRevision = snapshotListRevision(read.snap);

  if (input.folder !== undefined && input.folder !== '' && !folderPaths.includes(input.folder)) {
    return toolError(projectFolderMissing(input.folder));
  }

  const target = input.folder;
  const list = placed
    .filter((p) => target === undefined || inFolder(p.folder, target, input.includeSubfolders))
    .sort((a, b) => byCodeUnit(a.name, b.name));
  const page = list.slice(input.offset, input.offset + input.limit);
  const nextOffset = input.offset + page.length < list.length ? input.offset + page.length : null;

  const nameSet = new Set(names);
  const sceneTemplates = new Set(snap.sceneTemplates);
  const hidden = new Set(snap.hidden);
  const recent = snap.recent.filter((n, i) => nameSet.has(n) && snap.recent.indexOf(n) === i);
  const current = typeof snap.current === 'string' && snap.current ? snap.current : null;
  // include 로 고르지 않은 목록은 싣지 않는다(생략 = 전부). total·listRevision·current 는 늘 싣는다
  const wants = (k: ProjectListIncludeKey) => !input.include || input.include.includes(k);
  const elsewhere = wants('projects')
    ? await openElsewhereOf(
        deps,
        page.map((p) => p.name),
      )
    : [];

  const items = page.map((p, i) => {
    const rank = recent.indexOf(p.name);
    return {
      name: p.name,
      folder: p.folder,
      favorite: p.favorite,
      sceneTemplate: sceneTemplates.has(p.name),
      hidden: hidden.has(p.name),
      openHere: p.name === current,
      openInOtherWindow: elsewhere[i],
      recentRank: rank >= 0 ? rank : null,
    };
  });
  const folders = snap.folders.map((f) => ({
    path: f.path,
    hasDefaultTemplate: !!f.defaultTemplate,
    ...(f.defaultTemplate && typeof f.defaultTemplate.name === 'string' && f.defaultTemplate.name
      ? { defaultTemplate: f.defaultTemplate.name }
      : {}),
    ...(typeof f.color === 'string' && f.color ? { color: f.color } : {}),
  }));
  const notes = [
    ...(scope ? [projectScopeNote(scope)] : []),
    ...(wants('projects') ? [PROJECT_LIST_NOTE] : []),
    ...(snap.listState === 'error' ? [PROJECT_LIST_ERROR_NOTE] : []),
    ...(snap.templatesUnavailable && (wants('projects') || wants('folders')) ? [PROJECT_LIST_TEMPLATES_NOTE] : []),
    ...(snap.projectTemplatesLoaded === false && wants('projectTemplates') ? [PROJECT_LIST_PROJECT_TEMPLATES_NOTE] : []),
    ...(snap.characterPresetsLoaded === false && wants('characterPresets') ? [PROJECT_LIST_CHARACTER_PRESETS_NOTE] : []),
    ...(snap.stylePresetsLoaded === false && wants('stylePresets') ? [PROJECT_LIST_STYLE_PRESETS_NOTE] : []),
  ];
  const { result, bytes } = okResult({
    current,
    ...(target !== undefined ? { folder: target, includeSubfolders: input.includeSubfolders } : {}),
    total: list.length,
    ...(wants('projects') ? { offset: input.offset, nextOffset } : {}),
    listRevision,
    ...(wants('folders') ? { folders } : {}),
    ...(wants('projects') ? { items } : {}),
    // project_create 의 template 에 넣을 id — 사람의 템플릿 고르기 창과 같은 목록·순서(listRevision 재료 아님)
    ...(wants('projectTemplates') ? { projectTemplates: (snap.projectTemplates ?? []).map((t) => ({ id: t.id, name: t.name })) } : {}),
    // project_batch_create 의 캐릭터 축 id · character_preset_write 의 import_global 에 넣을 id — 사람의 일괄 생성 탭과 같은 목록·순서(읽혀 있을 때만, listRevision 재료 아님, 내용은 싣지 않음)
    ...(wants('characterPresets')
      ? {
          characterPresets: (snap.characterPresets ?? []).map((p) => ({
            id: p.id,
            name: p.name,
            ...(typeof p.folder === 'string' && p.folder ? { folder: p.folder } : {}),
          })),
          characterPresetsLoaded: snap.characterPresetsLoaded === true,
        }
      : {}),
    // preset_manage 의 import_global 에 넣을 글로벌 사전 세팅 id(읽혀 있을 때만, listRevision 재료 아님, 내용·원본 작업 종류는 싣지 않음)
    ...(wants('stylePresets')
      ? {
          stylePresets: (snap.stylePresets ?? []).map((p) => ({ id: p.id, name: p.name })),
          stylePresetsLoaded: snap.stylePresetsLoaded === true,
        }
      : {}),
    ...(notes.length > 0 ? { note: notes.join(' ') } : {}),
  });
  if (bytes > AGENT_RESULT_MAX_BYTES) return pageTooLarge(bytes, input.limit, input.offset);
  return result;
}

export const PROJECT_LIST_DEF: ActionDef<ProjectListInput, AgentToolResult, AgentReadDeps> = {
  name: 'project_list',
  title: '프로젝트 목록',
  description: PROJECT_LIST_DESCRIPTION,
  kind: 'read',
  scope: 'workspace',
  inputSchema: {
    type: 'object',
    properties: {
      folder: {
        type: 'string',
        maxLength: PROJECT_FOLDER_MAX_LENGTH,
      },
      includeSubfolders: {
        type: 'boolean',
      },
      offset: { type: 'integer', minimum: 0 },
      limit: {
        type: 'integer',
        minimum: 1,
        maximum: PROJECT_LIST_MAX_LIMIT,
      },
      trash: { type: 'boolean' },
      include: { type: 'array', items: { type: 'string', enum: [...PROJECT_LIST_INCLUDE_KEYS] } },
    },
    additionalProperties: false,
  },
  parse: parseProjectList,
  humanConfirm: false,
  recovery: 'none-needed',
  available: () => true,
  describe: (input) => (input.trash ? '프로젝트 휴지통 목록 읽기' : '프로젝트 목록 읽기'),
  run: (input, ctx) => projectListRead(input, ctx.deps),
};
