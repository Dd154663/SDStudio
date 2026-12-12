// AI 에이전트 묶음 3 — project_manage(프로젝트 폴더 정리)를 실제 앱에 잇는 곳(models/agent 의 순수 파일은 서비스 이름을 모른다).
// 부르는 쪽은 agentWriteRuntime.ts 의 실행기 하나.
//
// 사람 화면과 같은 기록 래퍼(projectFolderUndo 의 …Recorded)만 쓴다 — 폴더 만들기 createFolderRecorded(folderFlow 와 같음)·옮기기
// moveToFolderRecorded(드로어·브라우저 드래그와 같음)·색 setFolderColorRecorded·순서 setFolderOrderRecorded·즐겨찾기 toggleFavoriteRecorded.
// 호출 전체를 groupProjectFolderOps 하나로 감싸 전역 되돌리기 1항목(이름표 = 요청의 label). 폴더 이동(부모 바꾸기)·기본 템플릿 지정은 부르지 않는다.
// 묶음 6(2026-12-12): 이름 바꾸기 — 프로젝트·숨김 씬 템플릿 = renameProjectRecorded(화면 드로어·씬 템플릿 관리 창과 같은 래퍼), 폴더 =
// renameFolderRecorded(마지막 마디만). 폴더 복제 = sessionService 의 cloneFolder(이미지 없이 — 화면 folderFlow.duplicateFolderFlow 「설정만 복사」와
// 같은 함수). 복제는 되돌리기 기록이 없어 호출에 혼자만 오고 묶음 없이 하며, 만들기 작업과 같은 진행 중 표시(agentProjectCreateApp)를 쥔다.
// 서비스가 프로젝트 하나의 실패를 삼키므로 복제 전후 목록을 견주어 만든 사본·빠진 원본을 결과에 적는다.
// 2026-12-12: 빈 폴더 지우기 — 사람 화면 「폴더 삭제」와 같은 기록 함수 deleteFolderRecorded(projectDeleteUndo — 묶음 안, 되돌리면 폴더·색·순서가
// 돌아옴). 직전에 동기로 비었는가(프로젝트 — 숨김 포함 getProjectsInFolder·하위 폴더)를 보고, 폴더 기본 템플릿 지정(지연 로드라 비동기 —
// folderTemplateAssigned)을 본 뒤 동기로 한 번 더 보고 부른다. 지정된 폴더는 부르지 않는다(지우면 폴더 전용 템플릿이 휴지통 없이 사라짐).
//
// 조작마다(적힌 순서): 직전에 동기로 지금 값을 다시 보고(없음·숨김·바쁨·사이드카 저장 막힘·이름 규칙·색·순열) → 이미 그 값이면 unchanged →
// 래퍼 호출 → 실제 값으로 판정(조용히 돌아온 것은 failed). 옮기기는 프로젝트마다 다른 창 잠금을 **먼저** 조회하고(서비스는 잠금이면
// 소유 창에 포커스를 넘기고 말없이 돌아온다 — 그 부작용을 피하려고), 조회 뒤 동기로 다시 본 다음 래퍼를 부른다.
// 하나라도 failed 면 그 뒤 조작은 skipped(이미 바뀐 앞 조작은 그대로 — 묶음 하나라 되돌리기 한 번으로 함께 돌아간다).
// 동시에 둘은 하지 않는다(두 번째 호출은 in-progress).
import { backend, sessionService, taskQueueService, templateService } from '.';
import {
  createFolderRecorded,
  folderTemplateAssigned,
  groupProjectFolderOps,
  moveToFolderRecorded,
  renameFolderRecorded,
  renameProjectRecorded,
  setFolderColorRecorded,
  setFolderOrderRecorded,
  toggleFavoriteRecorded,
} from './projectFolderUndo';
import { physicalDirOf } from './storageLayout';
import { deleteFolderRecorded } from './projectDeleteUndo';
import type { ProjectDeleteUndoOps } from './projectDeleteUndo';
import { beginAgentProjectMaking, endAgentProjectMaking } from './agentProjectCreateApp';
import { runningAgentJob } from './agentJobsApp';
import { DEEP_DUPLICATE_JOB_KIND } from './agent/agentProjectDeepCopy';
import type { ProjectFolderOps } from './projectFolderUndo';
import { GLOBAL_UNDO_SCOPE, undoService } from './undoService';
import type { UndoService } from './undoService';
import { newTopUndoEntryId, topUndoEntryId } from './agentActivity';
import {
  agentFolderEmptyProblem,
  agentFolderPathProblem,
  agentFolderRenameProblem,
  agentProjectRenameProblem,
  folderColorProblem,
  folderOrderProblem,
  folderTemplateReason,
  folderTemplateUnknownReason,
  matchClonedProjects,
  renameDeepCopyReason,
  renameQueueReason,
  sidecarBlockedReason,
  sidecarOf,
  siblingFolderPath,
  suggestFolderDuplicateName,
} from './agent/agentProjectFolder';
import type {
  AgentFolderOp,
  AgentFolderOpResult,
  AgentFolderProjectResult,
  AgentFolderRunOutcome,
  AgentFolderRunRequest,
  AgentFolderSidecarState,
} from './agent/agentProjectFolder';

const errText = (e: unknown): string => (e instanceof Error && e.message ? e.message : String(e));

/** 실행 중 지금 값을 읽는 곳과 바깥 조회(테스트는 메모리 가짜로 바꾼다) */
export interface AgentFolderAppEnv {
  /** 지금 값 읽기(래퍼가 쓰는 공개 서비스 메서드와 같은 출처). 래퍼에 넘길 ops 이기도 하다(없으면 앱이 배선한 기본값). */
  read: Pick<
    ProjectFolderOps,
    'listProjects' | 'listFolders' | 'getOrderedFolders' | 'isFavorite' | 'getFolderColor' | 'getFolderOf' | 'getProjectsInFolder'
  >;
  /** 래퍼에 넘길 ops(테스트용 — 앱에서는 비워 models/index 의 배선을 쓴다) */
  ops?: ProjectFolderOps;
  /** 사람의 프로젝트 목록에서 숨긴 프로젝트(숨김 지정을 못 읽었으면 true — 모르면 안전한 쪽) */
  hidden(name: string): boolean;
  /** 리소스 상태가 ready 가 아님(이름 변경·이동·삭제·불러오기 중) */
  busy(name: string): boolean;
  /** 다른 SDStudio 창이 쥐었는가 — 조회가 던지면 그대로 던진다 */
  lockedElsewhere(name: string): Promise<boolean>;
  /** 사이드카 저장 막힘(알 수 없으면 null) */
  sidecar(): AgentFolderSidecarState | null;
  // ── 묶음 6 ──
  /** 숨김 씬 템플릿인가(숨김 지정을 못 읽었으면 false — 그때 hidden 이 true 라 거절된다) */
  sceneTemplate(name: string): boolean;
  /** 그 이름의 물리 폴더가 저장소 등록부에 있는가(신 배치 — 다른 창이 막 만든 것 포함) */
  nameRegistered(name: string): boolean;
  /** 그 프로젝트에 대기·진행 중인 예약 생성이 있으면 사유(없으면 null). 모르면 사유(안전한 쪽). */
  queueBlocked(name: string): string | null;
  /** 이미지 포함 복제 작업이 진행 중이면 그 번호 */
  deepCopyRunning(): string | undefined;
  /** 폴더 복제(이미지 없이) — 서비스 그대로(프로젝트 하나의 실패는 삼키고 계속, 다른 실패는 던짐) */
  cloneFolder(source: string, target: string): Promise<void>;
  /** 만들기 작업의 진행 중 표시(project_create 등과 공용) — 이미 서 있으면 false */
  beginMaking(): boolean;
  endMaking(): void;
  // ── 빈 폴더 지우기(2026-12-12) ──
  /** 폴더 지우기 기록 함수(deleteFolderRecorded)에 넘길 ops(테스트용 — 앱에서는 비워 models/index 의 배선을 쓴다) */
  deleteOps?: ProjectDeleteUndoOps;
  /** 템플릿 지정 저장소를 읽지 못한 상태인가(그때는 지정이 있는지 모른다 — 지우지 않음). 없으면 모르지 않는 것으로 본다(테스트). */
  templatesUnavailable?(): boolean;
}

export interface AgentFolderAppOptions {
  service?: UndoService;
  env?: AgentFolderAppEnv;
}

// ── 기본 배선 ──

/** 리소스 상태가 ready 가 아닌가 — 실행기의 resourceBusyOf 와 같은 조회(엔트리가 없으면 바쁘지 않음) */
const resourceBusy = (name: string): boolean => {
  const entries = (sessionService as unknown as { entries?: { get(n: string): { state?: string } | undefined } }).entries;
  const state = entries?.get(name)?.state;
  return state !== undefined && state !== 'ready';
};

const hiddenNow = (name: string): boolean => {
  try {
    if (templateService?.loadFailed) return true;
    return templateService?.isHiddenProject?.(name) === true;
  } catch {
    return true;
  }
};

/**
 * 사이드카 저장 막힘 — SessionService 의 부팅 읽기 실패 표시(metaLoadFailed, 공개 조회 없음)를 읽기만 한다. 모양이 예상과 다르면
 * null(알 수 없음 — 결과 note 에 한 줄). 서비스는 고치지 않는다.
 */
export function projectFolderSidecarForAgent(): AgentFolderSidecarState | null {
  try {
    const failed = (sessionService as unknown as { metaLoadFailed?: unknown }).metaLoadFailed;
    if (!(failed instanceof Set)) return null;
    return {
      favorites: failed.has('favorites.json'),
      folderColors: failed.has('folderColors.json'),
      folderOrder: failed.has('folderOrder.json'),
    };
  } catch {
    return null;
  }
}

function defaultEnv(): AgentFolderAppEnv {
  return {
    read: {
      listProjects: () => sessionService.list(),
      listFolders: () => sessionService.listFolders(),
      getOrderedFolders: () => sessionService.getOrderedFolders(),
      isFavorite: (name) => sessionService.isFavorite(name),
      getFolderColor: (folder) => sessionService.getFolderColor(folder),
      getFolderOf: (name) => sessionService.getFolderOf(name),
      getProjectsInFolder: (folder) => sessionService.getProjectsInFolder(folder),
    },
    hidden: hiddenNow,
    busy: resourceBusy,
    lockedElsewhere: async (name) => {
      const q = await backend.queryProjectLock(name);
      return !!q && q.locked === true && q.mine !== true;
    },
    sidecar: projectFolderSidecarForAgent,
    sceneTemplate: (name) => {
      try {
        return !templateService?.loadFailed && templateService?.isSceneTemplate?.(name) === true;
      } catch {
        return false;
      }
    },
    nameRegistered: (name) => physicalDirOf(name) !== undefined,
    queueBlocked,
    deepCopyRunning: () => runningAgentJob(DEEP_DUPLICATE_JOB_KIND)?.jobId,
    cloneFolder: (source, target) => sessionService.cloneFolder(source, target, false),
    beginMaking: beginAgentProjectMaking,
    endMaking: endAgentProjectMaking,
    templatesUnavailable: () => {
      try {
        return !!templateService?.loadFailed;
      } catch {
        return true;
      }
    },
  };
}

/** 폴더 기본 템플릿 지정이 있는가(project_manage 의 delete 준비 — 사람 흐름과 같은 조회, 읽기만). 지정 저장소를 못 읽었으면 던진다(모름). */
export async function folderTemplateAssignedForAgent(folder: string): Promise<boolean> {
  if (templateService?.loadFailed) throw new Error('템플릿 지정 목록을 읽지 못했습니다');
  const assigned = await folderTemplateAssigned(folder);
  if (templateService?.loadFailed) throw new Error('템플릿 지정 목록을 읽지 못했습니다');
  return assigned;
}

/** 예약 생성(대기 중 + 진행 중)이 남았으면 사유 — 이미지 포함 복제(agentProjectDeepCopyApp)와 같은 조회. 조회가 던지면 모름 → 사유(안전한 쪽). */
function queueBlocked(name: string): string | null {
  let snap: { remains: { [name: string]: number }; running: string | null };
  try {
    snap = taskQueueService.projectQueueSnapshot();
  } catch (e) {
    return `예약 상태를 확인하지 못함: ${errText(e)}`;
  }
  const remain = snap?.remains?.[name];
  if (typeof remain === 'number' && remain > 0) return `남은 ${remain}장`;
  if (snap?.running === name) return '진행 중';
  return null;
}

// ── 실행 ──

let running = false;

/** 테스트용 — 진행 중 표시를 비운다 */
export function resetAgentProjectFolderForTest(): void {
  running = false;
}

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
const sameList = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

type Step = { status: 'applied' | 'unchanged' } & Partial<AgentFolderOpResult>;
class StepFailed extends Error {}
const failStep = (reason: string): never => {
  throw new StepFailed(reason);
};

/** 프로젝트 하나의 지금 상태(동기) — 문제(없으면 null) */
function projectNowProblem(env: AgentFolderAppEnv, name: string): string | null {
  if (!strings(env.read.listProjects()).includes(name)) return `프로젝트 「${name}」 가 이제 목록에 없습니다.`;
  if (env.hidden(name)) return `「${name}」 는 숨김 프로젝트이거나 숨김 지정을 확인할 수 없어 하지 않았습니다.`;
  if (env.busy(name)) return `프로젝트 「${name}」 가 이름 변경·이동·삭제·불러오기 중입니다.`;
  return null;
}

function sidecarNowProblem(env: AgentFolderAppEnv, op: AgentFolderOp['op']): string | null {
  const key = sidecarOf(op);
  if (!key) return null;
  const s = env.sidecar();
  return s && s[key] ? sidecarBlockedReason(key) : null;
}

const folderNow = (env: AgentFolderAppEnv, name: string): string => env.read.getFolderOf(name) ?? '';

async function runCreate(env: AgentFolderAppEnv, o: Extract<AgentFolderOp, { op: 'create' }>, wrap: WrapOpts): Promise<Step> {
  const before = strings(env.read.listFolders());
  const r = agentFolderPathProblem(o.path, before, strings(env.read.listProjects()));
  if (!r.ok) return failStep(r.problem);
  await createFolderRecorded(o.path, wrap);
  const after = strings(env.read.listFolders());
  const created = after.filter((f) => !before.includes(f));
  if (!after.includes(o.path) || created.length === 0) return failStep('폴더가 만들어지지 않았습니다.');
  return { status: 'applied', createdFolders: created };
}

async function runMove(
  env: AgentFolderAppEnv,
  o: Extract<AgentFolderOp, { op: 'move' }>,
  wrap: WrapOpts,
  signal: AbortSignal | undefined,
  onPartial: (extra: Partial<AgentFolderOpResult>) => void,
): Promise<Step> {
  const onProjects = (projects: AgentFolderProjectResult[]) => onPartial({ projects });
  const target = o.folder;
  const targetExists = () => target === '' || strings(env.read.listFolders()).includes(target);
  let rows: AgentFolderProjectResult[] = [];
  const publish = () => onProjects(rows);
  const stop = (name: string, reason: string): never => {
    rows = rows.concat([{ name, status: 'failed', reason }]);
    const rest = o.projects.slice(o.projects.indexOf(name) + 1);
    rows = rows.concat(rest.map((n) => ({ name: n, status: 'skipped' as const, reason: '앞 프로젝트가 실패해 하지 않았습니다.' })));
    publish();
    return failStep(`프로젝트 「${name}」: ${reason}`);
  };
  if (!targetExists()) return failStep(`폴더 「${target}」 가 이제 없습니다.`);
  for (const name of o.projects) {
    if (signal?.aborted) stop(name, '중단되었습니다.');
    const p0 = projectNowProblem(env, name);
    if (p0) stop(name, p0);
    if (folderNow(env, name) === target) {
      rows = rows.concat([{ name, status: 'unchanged' }]);
      continue;
    }
    // 다른 창 잠금을 먼저(서비스는 잠금이면 소유 창에 포커스를 넘기고 말없이 돌아온다)
    let locked: boolean;
    try {
      locked = await env.lockedElsewhere(name);
    } catch (e) {
      return stop(name, `다른 SDStudio 창에 열려 있는지 확인하지 못했습니다(${errText(e)}).`);
    }
    if (locked) stop(name, '다른 SDStudio 창에 열려 있어 옮기지 않았습니다 — 사용자에게 그 창을 닫아 달라고 알려 주세요.');
    // 조회 뒤 동기로 다시 → 래퍼(사이에 await 없음)
    const p1 = projectNowProblem(env, name);
    if (p1) stop(name, p1);
    if (!targetExists()) stop(name, `폴더 「${target}」 가 이제 없습니다.`);
    if (folderNow(env, name) === target) {
      rows = rows.concat([{ name, status: 'unchanged' }]);
      continue;
    }
    try {
      await moveToFolderRecorded(name, target === '' ? null : target, wrap);
    } catch (e) {
      return stop(name, errText(e));
    }
    if (folderNow(env, name) !== target) stop(name, '폴더 이동이 반영되지 않았습니다(다른 창에 열렸을 수 있음).');
    rows = rows.concat([{ name, status: 'applied' }]);
  }
  publish();
  return { status: rows.some((r) => r.status === 'applied') ? 'applied' : 'unchanged', projects: rows };
}

async function runColor(env: AgentFolderAppEnv, o: Extract<AgentFolderOp, { op: 'color' }>, wrap: WrapOpts): Promise<Step> {
  if (!strings(env.read.listFolders()).includes(o.folder)) return failStep(`폴더 「${o.folder}」 가 이제 없습니다.`);
  const cp = folderColorProblem(o.color);
  if (cp) return failStep(cp);
  const now = () => env.read.getFolderColor(o.folder) || null;
  if (now() === o.color) return { status: 'unchanged' };
  await setFolderColorRecorded(o.folder, o.color, wrap);
  if (now() !== o.color) return failStep('폴더 색이 바뀌지 않았습니다.');
  return { status: 'applied' };
}

async function runOrder(env: AgentFolderAppEnv, o: Extract<AgentFolderOp, { op: 'order' }>, wrap: WrapOpts): Promise<Step> {
  const op = folderOrderProblem(o.folders, strings(env.read.listFolders()));
  if (op) return failStep(op);
  if (sameList(strings(env.read.getOrderedFolders()), o.folders)) return { status: 'unchanged' };
  await setFolderOrderRecorded(o.folders.slice(), wrap);
  if (!sameList(strings(env.read.getOrderedFolders()), o.folders)) return failStep('폴더 순서가 그대로 반영되지 않았습니다.');
  return { status: 'applied' };
}

async function runFavorite(env: AgentFolderAppEnv, o: Extract<AgentFolderOp, { op: 'favorite' }>, wrap: WrapOpts): Promise<Step> {
  const p = projectNowProblem(env, o.project);
  if (p) return failStep(p);
  // 래퍼는 뒤집기라 바로 앞에서 지금 값을 본다(이미 그 값이면 부르지 않음)
  if (env.read.isFavorite(o.project) === o.on) return { status: 'unchanged' };
  await toggleFavoriteRecorded(o.project, wrap);
  if (env.read.isFavorite(o.project) !== o.on) return failStep('즐겨찾기가 바뀌지 않았습니다.');
  return { status: 'applied' };
}

type WrapOpts = { service: UndoService; ops?: ProjectFolderOps };

// ── 묶음 6 — 이름 바꾸기·폴더 복제 ──

/** 이름을 바꿀 프로젝트의 지금 상태(동기) — 숨김 씬 템플릿은 되고 내부용 숨김 프로젝트는 안 됨 */
function renameSourceProblem(env: AgentFolderAppEnv, name: string): string | null {
  if (!strings(env.read.listProjects()).includes(name)) return `프로젝트 「${name}」 가 이제 목록에 없습니다.`;
  if (env.hidden(name) && !env.sceneTemplate(name)) {
    return `「${name}」 는 SDStudio 가 내부에서 쓰는 프로젝트이거나 숨김 지정을 확인할 수 없어 이름을 바꾸지 않았습니다.`;
  }
  if (env.busy(name)) return `프로젝트 「${name}」 가 이름 변경·이동·삭제·불러오기 중입니다.`;
  return null;
}

/** 새 이름의 지금 상태(동기) — 이름 규칙·같은 이름 프로젝트·폴더 마디·등록된 물리 폴더·바쁨 */
function renameTargetProblem(env: AgentFolderAppEnv, from: string, name: string): string | null {
  const p = agentProjectRenameProblem(from, name, strings(env.read.listProjects()), strings(env.read.listFolders()));
  if (p) return p;
  if (env.nameRegistered(name)) return `그 이름의 프로젝트 폴더가 이미 저장소에 있습니다(다른 SDStudio 창이 막 만들었을 수 있음) — 다른 이름을 고르세요.`;
  if (env.busy(name)) return `그 이름의 프로젝트가 이름 변경·이동·삭제·불러오기 중입니다.`;
  return null;
}

async function runRenameProject(
  env: AgentFolderAppEnv,
  o: Extract<AgentFolderOp, { op: 'rename' }>,
  wrap: WrapOpts,
): Promise<Step> {
  const { from, name } = o;
  const check = (): string | null => {
    const s0 = renameSourceProblem(env, from);
    if (s0) return s0;
    if (name === from) return null;
    const t0 = renameTargetProblem(env, from, name);
    if (t0) return t0;
    const q = env.queueBlocked(from);
    if (q) return renameQueueReason(q);
    const job = env.deepCopyRunning();
    return job !== undefined ? renameDeepCopyReason(job) : null;
  };
  const p0 = check();
  if (p0) return failStep(p0);
  if (name === from) return { status: 'unchanged' };
  // 다른 창 잠금을 먼저(구 배치의 서비스는 잠금이면 이미지 폴더만 옮기고 말없이 돌아올 수 있다)
  let locked: boolean;
  try {
    locked = await env.lockedElsewhere(from);
  } catch (e) {
    return failStep(`다른 SDStudio 창에 열려 있는지 확인하지 못했습니다(${errText(e)}).`);
  }
  if (locked) return failStep(`프로젝트 「${from}」 가 다른 SDStudio 창에 열려 있어 이름을 바꾸지 않았습니다 — 사용자에게 그 창을 닫아 달라고 알려 주세요.`);
  // 조회 뒤 동기로 다시 → 래퍼(래퍼 안에서 불러오기 → 이름 변경)
  const p1 = check();
  if (p1) return failStep(p1);
  const sceneTemplate = env.sceneTemplate(from);
  const renamed = await renameProjectRecorded(from, name, { ...wrap, sceneTemplate });
  if (!renamed) return failStep('이름 변경이 반영되지 않았습니다(다른 SDStudio 창에 열렸을 수 있음).');
  return { status: 'applied', renamedTo: name };
}

async function runRenameFolder(
  env: AgentFolderAppEnv,
  o: Extract<AgentFolderOp, { op: 'rename' }>,
  wrap: WrapOpts,
  signal: AbortSignal | undefined,
): Promise<Step> {
  const { from } = o;
  const target = siblingFolderPath(from, o.name);
  const check = (): string | null => {
    const folders = strings(env.read.listFolders());
    if (!folders.includes(from)) return `폴더 「${from}」 가 이제 없습니다.`;
    if (target === from) return null;
    const fp = agentFolderRenameProblem(from, target, folders, strings(env.read.listProjects()));
    if (fp) return fp;
    const busy = strings(env.read.getProjectsInFolder(from)).filter((n) => env.busy(n));
    return busy.length > 0 ? `폴더 안의 프로젝트 ${busy.map((n) => `「${n}」`).join(', ')} 가 이름 변경·이동·삭제·불러오기 중입니다.` : null;
  };
  const p0 = check();
  if (p0) return failStep(p0);
  if (target === from) return { status: 'unchanged' };
  // 폴더 안의 프로젝트마다 다른 창 잠금을 먼저(서비스는 폴더 이름 변경에서 다른 창 잠금을 보지 않는다)
  for (const name of strings(env.read.getProjectsInFolder(from))) {
    if (signal?.aborted) return failStep('중단되었습니다.');
    let locked: boolean;
    try {
      locked = await env.lockedElsewhere(name);
    } catch (e) {
      return failStep(`프로젝트 「${name}」 가 다른 SDStudio 창에 열려 있는지 확인하지 못했습니다(${errText(e)}).`);
    }
    if (locked) return failStep(`폴더 안의 프로젝트 「${name}」 가 다른 SDStudio 창에 열려 있어 폴더 이름을 바꾸지 않았습니다 — 사용자에게 그 창을 닫아 달라고 알려 주세요.`);
  }
  // 조회 뒤 동기로 다시 → 래퍼(사이에 await 없음)
  const p1 = check();
  if (p1) return failStep(p1);
  await renameFolderRecorded(from, target, wrap);
  const after = strings(env.read.listFolders());
  if (!after.includes(target) || after.includes(from)) return failStep('폴더 이름 변경이 반영되지 않았습니다.');
  return { status: 'applied', renamedTo: target };
}

/** 폴더 복제(이미지 없이) — 기록 없음, 묶음 밖. 만든 것은 실패해도 결과에 적는다(onPartial). */
async function runDuplicate(
  env: AgentFolderAppEnv,
  o: Extract<AgentFolderOp, { op: 'duplicate' }>,
  signal: AbortSignal | undefined,
  onPartial: (extra: Partial<AgentFolderOpResult>) => void,
): Promise<Step> {
  if (!env.beginMaking()) {
    return failStep('다른 프로젝트 만들기·복제 작업(project_create·project_batch_create·이미지 포함 복제 등)이 진행 중이라 복제하지 않았습니다 — 끝난 뒤 다시 부르세요.');
  }
  try {
    const sourcesNow = () => strings(env.read.getProjectsInFolder(o.folder));
    const leaf = o.name ?? suggestFolderDuplicateName(o.folder, strings(env.read.listFolders()), strings(env.read.listProjects()));
    const target = siblingFolderPath(o.folder, leaf);
    const check = (): string | null => {
      const folders = strings(env.read.listFolders());
      if (!folders.includes(o.folder)) return `폴더 「${o.folder}」 가 이제 없습니다.`;
      const sources = sourcesNow();
      if (sources.length === 0) return `폴더 「${o.folder}」 에 복제할 프로젝트가 없습니다.`;
      const hid = sources.filter((n) => env.hidden(n));
      if (hid.length > 0) return `폴더 안에 숨김 프로젝트 ${hid.map((n) => `「${n}」`).join(', ')} 가 있거나 숨김 지정을 확인할 수 없어 복제하지 않았습니다.`;
      const busy = sources.filter((n) => env.busy(n));
      if (busy.length > 0) return `폴더 안의 프로젝트 ${busy.map((n) => `「${n}」`).join(', ')} 가 이름 변경·이동·삭제·불러오기 중입니다.`;
      const job = env.deepCopyRunning();
      if (job !== undefined) return `이미지 포함 복제 작업(작업 번호 ${job})이 진행 중입니다.`;
      const r = agentFolderPathProblem(target, folders, strings(env.read.listProjects()));
      return r.ok ? null : r.problem;
    };
    const p0 = check();
    if (p0) return failStep(p0);
    for (const name of sourcesNow()) {
      if (signal?.aborted) return failStep('중단되었습니다.');
      let locked: boolean;
      try {
        locked = await env.lockedElsewhere(name);
      } catch (e) {
        return failStep(`프로젝트 「${name}」 가 다른 SDStudio 창에 열려 있는지 확인하지 못했습니다(${errText(e)}).`);
      }
      if (locked) return failStep(`폴더 안의 프로젝트 「${name}」 가 다른 SDStudio 창에 열려 있어 복제하지 않았습니다 — 사용자에게 그 창을 닫아 달라고 알려 주세요.`);
    }
    // 조회 뒤 동기로 다시 → 서비스(사이에 await 없음)
    const p1 = check();
    if (p1) return failStep(p1);
    const sources = sourcesNow();
    const before = strings(env.read.listProjects());
    let error: unknown;
    try {
      await env.cloneFolder(o.folder, target);
    } catch (e) {
      error = e === undefined ? new Error('알 수 없는 오류') : e;
    }
    const created = strings(env.read.listProjects()).filter((n) => !before.includes(n));
    const folderMade = strings(env.read.listFolders()).includes(target);
    const m = matchClonedProjects(sources, created);
    const extra: Partial<AgentFolderOpResult> = {
      ...(folderMade ? { createdFolder: target } : {}),
      createdProjects: m.pairs.concat(m.unmatched.map((name) => ({ source: '', name }))),
      ...(m.missing.length > 0 ? { missingProjects: m.missing } : {}),
    };
    onPartial(extra);
    if (error !== undefined) {
      return failStep(`폴더 복제에 실패했습니다(${errText(error)})${folderMade || created.length > 0 ? ' — 그 전까지 만든 것은 남았습니다' : ''}.`);
    }
    if (!folderMade && created.length === 0) return failStep('폴더 복제가 반영되지 않았습니다.');
    return { ...extra, status: 'applied' };
  } finally {
    env.endMaking();
  }
}

/** 빈 폴더 지우기 — 사람 화면과 같은 기록 함수(묶음 안). 비었는가·템플릿 지정을 직전에 다시 본다. */
async function runFolderErase(env: AgentFolderAppEnv, o: Extract<AgentFolderOp, { op: 'delete' }>, wrap: WrapOpts): Promise<Step> {
  const check = (): string | null => {
    if (env.templatesUnavailable?.()) return folderTemplateUnknownReason(o.folder);
    // 안의 프로젝트 = 서비스의 getProjectsInFolder(숨김 프로젝트·씬 템플릿 포함 — 폴더 배치표 전체)
    const inside = strings(env.read.getProjectsInFolder(o.folder));
    return agentFolderEmptyProblem(o.folder, strings(env.read.listFolders()), inside, inside.filter((n) => env.hidden(n)));
  };
  const p0 = check();
  if (p0) return failStep(p0);
  let assigned: boolean;
  try {
    assigned = await folderTemplateAssigned(o.folder, wrap);
  } catch (e) {
    return failStep(`${folderTemplateUnknownReason(o.folder)}(${errText(e)})`);
  }
  if (assigned) return failStep(folderTemplateReason(o.folder));
  // 조회 뒤 동기로 다시 → 기록 함수(사이에 await 없음)
  const p1 = check();
  if (p1) return failStep(p1);
  await deleteFolderRecorded(o.folder, { service: wrap.service, ...(env.deleteOps ? { ops: env.deleteOps } : {}) });
  if (strings(env.read.listFolders()).includes(o.folder)) return failStep('폴더 삭제가 반영되지 않았습니다.');
  return { status: 'applied' };
}

async function runOne(
  env: AgentFolderAppEnv,
  o: AgentFolderOp,
  wrap: WrapOpts,
  signal: AbortSignal | undefined,
  onPartial: (extra: Partial<AgentFolderOpResult>) => void,
): Promise<Step> {
  const side = sidecarNowProblem(env, o.op);
  if (side) return failStep(side);
  switch (o.op) {
    case 'create':
      return runCreate(env, o, wrap);
    case 'move':
      return runMove(env, o, wrap, signal, onPartial);
    case 'color':
      return runColor(env, o, wrap);
    case 'order':
      return runOrder(env, o, wrap);
    case 'rename':
      return o.target === 'project' ? runRenameProject(env, o, wrap) : runRenameFolder(env, o, wrap, signal);
    case 'duplicate':
      return runDuplicate(env, o, signal, onPartial);
    case 'delete':
      return runFolderErase(env, o, wrap);
    default:
      return runFavorite(env, o, wrap);
  }
}

/** 폴더 정리 — 조작을 차례로, 묶음 하나(전역 되돌리기 1항목). 던지지 않고 결과로 답한다. */
export async function applyProjectFolderForAgent(
  req: AgentFolderRunRequest,
  signal?: AbortSignal,
  opts: AgentFolderAppOptions = {},
): Promise<AgentFolderRunOutcome> {
  if (running) return { changed: false, results: [], refused: 'in-progress' };
  running = true;
  try {
    const env = opts.env ?? defaultEnv();
    const service = opts.service ?? undoService;
    const wrap: WrapOpts = { service, ...(env.ops ? { ops: env.ops } : {}) };
    const results: AgentFolderOpResult[] = [];
    let changed = false;
    const before = topUndoEntryId(service, GLOBAL_UNDO_SCOPE);
    const runAll = async () => {
      let failed = false;
      for (let index = 0; index < req.ops.length; index++) {
        const o = req.ops[index];
        if (failed) {
          results.push({ index, status: 'skipped' });
          continue;
        }
        let partial: Partial<AgentFolderOpResult> = {};
        try {
          if (signal?.aborted) failStep('중단되었습니다.');
          const step = await runOne(env, o, wrap, signal, (extra) => {
            partial = { ...partial, ...extra };
          });
          if (step.status === 'applied') changed = true;
          const { status: _s, reason: _r, index: _i, ...rest } = step;
          results.push({ ...partial, ...rest, index, status: step.status });
        } catch (e) {
          failed = true;
          if ((partial.projects ?? []).some((p) => p.status === 'applied')) changed = true;
          if (partial.createdFolder !== undefined || (partial.createdProjects ?? []).length > 0) changed = true;
          results.push({
            ...partial,
            index,
            status: 'failed',
            reason: e instanceof StepFailed ? e.message : `오류: ${errText(e)}`,
          });
        }
      }
    };
    // 폴더 복제는 되돌리기 기록이 없어(사람 쪽도 없음) 묶음 없이 — 혼자만 온다(정의의 parse 가 막음)
    const duplicateOnly = req.ops.length === 1 && req.ops[0].op === 'duplicate';
    try {
      if (duplicateOnly) await runAll();
      else await groupProjectFolderOps(req.label, runAll, { service });
    } catch (e) {
      // runAll 은 던지지 않는다 — 묶음 자체가 던진 경우만(남은 조작은 skipped 로 채운다)
      const start = results.length;
      for (let index = start; index < req.ops.length; index++) {
        results.push(index === start ? { index, status: 'failed', reason: `오류: ${errText(e)}` } : { index, status: 'skipped' });
      }
    }
    const undoEntryId = changed && !duplicateOnly ? newTopUndoEntryId(service, GLOBAL_UNDO_SCOPE, before, req.label) : undefined;
    return { changed, results, ...(undoEntryId !== undefined ? { undoEntryId } : {}) };
  } finally {
    running = false;
  }
}
