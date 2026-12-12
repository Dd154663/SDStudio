// 휴지통이 있는 삭제 1단계 — 프로젝트(숨김 씬 템플릿 포함)를 프로젝트 휴지통으로 보내기·되살리기를 실제 앱에 잇는 곳
// (models/agent 의 순수 파일은 서비스 이름을 모른다). 부르는 쪽은 agentWriteRuntime.ts 의 실행기와 agentRuntime.ts 의 deps(projectBin).
//
// · 삭제는 사람 화면(드로어·툴바·씬 템플릿 관리자)과 같은 기록 함수 deleteProjectRecorded 만 쓴다 — 그 안이 프로젝트 삭제 공용 흐름
//   (projectDeleteFlow.runProjectTrashDelete → sessionService.delete)이다. 복원은 사람의 프로젝트 휴지통 화면과 같은 restoreProjectRecorded 만.
//   다른 삭제 길(sessionService.delete 직접 호출 등)은 쓰지 않는다. 되살린 프로젝트는 열지 않는다.
// · 호출 전체를 전역 되돌리기 묶음 하나(undoService.group(GLOBAL_UNDO_SCOPE, …) — project_manage 와 같은 방식)로 감싸 한 호출 = 1항목.
// · 대상마다(적힌 순서): 직전에 동기로 다시 보고(req.recheck — 순수 쪽 판정) → 삭제는 다른 창 잠금을 **먼저** 조회(서비스는 잠금이면 소유 창에
//   포커스를 넘기고 말없이 돌아온다 — 그 부작용을 피하려고) → 구 배치면 같은 이름 휴지통 파일 조회(있으면 거부 — 구 배치 삭제가 그것을 영구
//   삭제한다) → 다시 동기 확인 → 기록 함수(사이에 await 없음) → 목록으로 판정(화면과 같음). 실패하면 그 뒤는 skipped.
// · 복원은 대상마다 휴지통을 다시 읽고(구 배치의 휴지통 목록은 같은 이름 활성 파일이 있는 항목을 숨긴다 — 그 경우 기록이 없어 거부된다)
//   동기 재확인 뒤 기록 함수. 구 배치에서 같은 이름 활성이 있으면 휴지통 쪽 파일을 지우는 서비스 분기는 순수 쪽 준비·재확인이 막는다.
// · 프로젝트 휴지통에는 에이전트 표식을 넣지 않는다(원래 자동 정리가 없고 30일 뒤 사람에게 묻는다 — ExpiredProjectsDialog).
// · 동시에 둘은 하지 않는다(두 번째 호출은 in-progress). 던지지 않고 결과로 답한다.
import { backend, sessionService, trashService } from '.';
import { deleteProjectRecorded, restoreProjectRecorded } from './projectDeleteUndo';
import type { ProjectDeleteUndoOps } from './projectDeleteUndo';
import { GLOBAL_UNDO_SCOPE, undoService } from './undoService';
import type { UndoService } from './undoService';
import { newTopUndoEntryId, topUndoEntryId } from './agentActivity';
import { isWorkspaceLayout, physicalDirOf } from './storageLayout';
import { invalidProjectName } from './projectPaths';
import {
  PROJECT_BIN_LEGACY_SAME_NAME,
  PROJECT_BIN_LEGACY_UNKNOWN,
  PROJECT_BIN_LOCK_UNKNOWN,
  PROJECT_BIN_NOT_REMOVED,
  PROJECT_BIN_OTHER_WINDOW,
  PROJECT_BIN_STOPPED,
} from './agent/agentProjectBin';
import type {
  AgentProjectBinOutcome,
  AgentProjectBinRequest,
  AgentProjectBinRow,
  AgentProjectBringBackOutcome,
  AgentProjectBringBackRequest,
  AgentProjectBringBackRow,
} from './agent/agentProjectBin';
import { projectBinReadFailed } from './agent/agentProjectList';
import type { AgentBinnedProjectView } from './agent/agentReadTools';

const errText = (e: unknown): string => (e instanceof Error && e.message ? e.message : String(e));

/** 실행 중 지금 값을 읽는 곳과 바깥 조회(테스트는 메모리 가짜로 바꾼다) */
export interface AgentProjectTrashAppEnv {
  /** 지금 프로젝트 목록(sessionService.list — 삭제 판정·화면과 같은 출처) */
  listProjects(): string[];
  /** 신 배치 물리 폴더(삭제 뒤 휴지통 기록을 짝짓는 데만). 구 배치는 undefined */
  physicalDirOf(name: string): string | undefined;
  /** 저장소 v2(신 배치)인가 */
  workspace(): boolean;
  /** 다른 SDStudio 창이 쥐었는가 — 조회가 던지면 그대로 던진다 */
  lockedElsewhere(name: string): Promise<boolean>;
  /** 구 배치에서 그 이름의 휴지통 파일이 있는가 — 확인 못 하면 던진다 */
  legacyBinned(name: string): Promise<boolean>;
  /** 프로젝트 휴지통 기록 — 읽지 못하면 던진다 */
  readBin(): Promise<AgentBinnedProjectView[]>;
  /** 기록 함수에 넘길 ops(테스트용 — 앱에서는 비워 models/index 의 배선을 쓴다) */
  undoOps?: ProjectDeleteUndoOps;
}

export interface AgentProjectTrashAppOptions {
  service?: UndoService;
  env?: AgentProjectTrashAppEnv;
}

// ── 읽기(deps·실행기의 조회) ──

/** 그 휴지통 항목이 씬 템플릿이었는가(기록의 템플릿 몫 — 값싸게 알 수 있을 때만, 모르면 false) */
function wasSceneTemplate(name: string, dir: string | undefined): boolean {
  try {
    return trashService.peekProjectSidecar(name, dir)?.template?.sceneTemplate === true;
  } catch {
    return false;
  }
}

/** 프로젝트 휴지통 기록(사람의 프로젝트 휴지통 화면과 같은 getDeletedProjects — 읽기만). 읽지 못하면 던진다. */
export async function readProjectBinForAgent(): Promise<AgentBinnedProjectView[]> {
  const list = await trashService.getDeletedProjects();
  return (Array.isArray(list) ? list : [])
    .filter((e) => e && typeof e.name === 'string' && e.name.trim().length > 0)
    .map((e) => ({
      name: e.name,
      deletedAt: typeof e.deletedAt === 'number' && Number.isFinite(e.deletedAt) ? e.deletedAt : 0,
      ...(typeof e.dir === 'string' && e.dir ? { dir: e.dir } : {}),
      ...(wasSceneTemplate(e.name, e.dir) ? { sceneTemplate: true as const } : {}),
    }));
}

export function projectStorageLayoutForAgent(): 'workspace' | 'legacy' {
  return isWorkspaceLayout() ? 'workspace' : 'legacy';
}

/** 구 배치에서 그 이름의 휴지통 파일(활성 동명 옆의 고아 포함)이 있는가. 신 배치는 false. 확인 못 하면 던진다. */
export async function legacyProjectBinnedForAgent(name: string): Promise<boolean> {
  if (isWorkspaceLayout()) return false;
  return trashService.hasLegacyDeletedProjectFile(name);
}

export function projectNameInvalidForAgent(name: string): string | null {
  return invalidProjectName(name);
}

function defaultEnv(): AgentProjectTrashAppEnv {
  return {
    listProjects: () => sessionService.list(),
    physicalDirOf: (name) => physicalDirOf(name),
    workspace: () => isWorkspaceLayout(),
    lockedElsewhere: async (name) => {
      const q = await backend.queryProjectLock(name);
      return !!q && q.locked === true && q.mine !== true;
    },
    legacyBinned: (name) => legacyProjectBinnedForAgent(name),
    readBin: () => readProjectBinForAgent(),
  };
}

// ── 실행 ──

let running = false;

/** 테스트용 — 진행 중 표시를 비운다 */
export function resetAgentProjectTrashForTest(): void {
  running = false;
}

class StepFailed extends Error {}
const failStep = (reason: string): never => {
  throw new StepFailed(reason);
};
const reasonOf = (e: unknown): string => (e instanceof StepFailed ? e.message : `오류: ${errText(e)}`);

/** 한 대상의 삭제 — 성공이면 지우기 전 물리 폴더(신 배치 — 휴지통 기록 짝짓기용), 실패는 StepFailed */
async function binOne(
  env: AgentProjectTrashAppEnv,
  req: AgentProjectBinRequest,
  t: AgentProjectBinRequest['targets'][number],
  service: UndoService,
  signal: AbortSignal | undefined,
): Promise<string | undefined> {
  if (signal?.aborted) failStep(PROJECT_BIN_STOPPED);
  const p0 = req.recheck(t.name);
  if (p0) failStep(p0);
  // 다른 창 잠금을 먼저(서비스는 잠금이면 소유 창에 포커스를 넘기고 말없이 돌아온다)
  let locked = false;
  try {
    locked = await env.lockedElsewhere(t.name);
  } catch {
    failStep(PROJECT_BIN_LOCK_UNKNOWN);
  }
  if (locked) failStep(PROJECT_BIN_OTHER_WINDOW);
  // 구 배치: 같은 이름의 옛 휴지통 파일이 있으면 삭제가 그것을 영구 삭제한다 — 절대 그 길을 타지 않게 거부
  if (!env.workspace()) {
    let binned = true;
    try {
      binned = await env.legacyBinned(t.name);
    } catch {
      failStep(PROJECT_BIN_LEGACY_UNKNOWN);
    }
    if (binned) failStep(PROJECT_BIN_LEGACY_SAME_NAME);
  }
  if (signal?.aborted) failStep(PROJECT_BIN_STOPPED);
  // 조회 뒤 동기로 다시 → 기록 함수(사이에 await 없음 — 기록 함수는 첫 await 전에 삭제 흐름을 시작한다)
  const p1 = req.recheck(t.name);
  if (p1) failStep(p1);
  const dir = env.physicalDirOf(t.name);
  const outcome = await deleteProjectRecorded(t.name, {
    service,
    ...(env.undoOps ? { ops: env.undoOps } : {}),
    ...(t.sceneTemplate ? { sceneTemplate: true } : {}),
  });
  // 화면과 같은 판정 — 목록에서 실제로 사라졌는가
  if (env.listProjects().includes(t.name)) {
    failStep(outcome && outcome.kind === 'error' && outcome.message ? outcome.message : PROJECT_BIN_NOT_REMOVED);
  }
  return dir;
}

/** 지운 프로젝트의 휴지통 기록 — 같은 이름 가운데 지우기 전 물리 폴더가 같은 것(구 배치는 이름), 여럿이면 가장 최근 */
function binEntryFor(bin: readonly AgentBinnedProjectView[], name: string, dir: string | undefined): AgentBinnedProjectView | undefined {
  const same = bin.filter((e) => e.name === name && (dir === undefined || e.dir === dir));
  return same.reduce<AgentBinnedProjectView | undefined>((best, e) => (!best || e.deletedAt > best.deletedAt ? e : best), undefined);
}

/** 프로젝트를 프로젝트 휴지통으로 — 대상을 차례로, 묶음 하나(전역 되돌리기 1항목). 던지지 않고 결과로 답한다. */
export async function binProjectsForAgent(
  req: AgentProjectBinRequest,
  signal?: AbortSignal,
  opts: AgentProjectTrashAppOptions = {},
): Promise<AgentProjectBinOutcome> {
  if (running) return { changed: false, results: [], refused: 'in-progress' };
  running = true;
  try {
    const env = opts.env ?? defaultEnv();
    const service = opts.service ?? undoService;
    const results: AgentProjectBinRow[] = [];
    const dirs = new Map<string, string | undefined>();
    let changed = false;
    const before = topUndoEntryId(service, GLOBAL_UNDO_SCOPE);
    const runAll = async () => {
      let failed = false;
      for (const t of req.targets) {
        if (failed) {
          results.push({ name: t.name, status: 'skipped' });
          continue;
        }
        try {
          dirs.set(t.name, await binOne(env, req, t, service, signal));
          changed = true;
          results.push({ name: t.name, status: 'done' });
        } catch (e) {
          failed = true;
          results.push({ name: t.name, status: 'failed', reason: reasonOf(e) });
        }
      }
    };
    try {
      await service.group(GLOBAL_UNDO_SCOPE, req.label, runAll);
    } catch (e) {
      // runAll 은 던지지 않는다 — 묶음 자체가 던진 경우만(남은 대상은 failed·skipped 로 채운다)
      const start = results.length;
      req.targets.slice(start).forEach((t, i) => {
        results.push(i === 0 ? { name: t.name, status: 'failed', reason: `오류: ${errText(e)}` } : { name: t.name, status: 'skipped' });
      });
    }
    // 휴지통 기록(결과의 trash — 바로 trash_restore 에 넣을 번호의 재료). 읽지 못하면 이름만(순수 쪽이 안내).
    if (changed) {
      try {
        const bin = await env.readBin();
        for (const r of results) {
          if (r.status !== 'done') continue;
          const entry = binEntryFor(bin, r.name, dirs.get(r.name));
          if (entry) r.trash = entry;
        }
      } catch {
        /* 기록 번호 없이 답한다 */
      }
    }
    const undoEntryId = changed ? newTopUndoEntryId(service, GLOBAL_UNDO_SCOPE, before, req.label) : undefined;
    return { changed, results, ...(undoEntryId !== undefined ? { undoEntryId } : {}) };
  } finally {
    running = false;
  }
}

/** 프로젝트 휴지통에서 되살리기 — 대상을 차례로, 묶음 하나(전역 되돌리기 1항목). 열지 않는다. 던지지 않고 결과로 답한다. */
export async function bringBackProjectsForAgent(
  req: AgentProjectBringBackRequest,
  signal?: AbortSignal,
  opts: AgentProjectTrashAppOptions = {},
): Promise<AgentProjectBringBackOutcome> {
  if (running) return { changed: false, results: [], refused: 'in-progress' };
  running = true;
  try {
    const env = opts.env ?? defaultEnv();
    const service = opts.service ?? undoService;
    const results: AgentProjectBringBackRow[] = [];
    let changed = false;
    const before = topUndoEntryId(service, GLOBAL_UNDO_SCOPE);
    const runAll = async () => {
      let failed = false;
      for (const t of req.targets) {
        if (failed) {
          results.push({ name: t.name, status: 'skipped' });
          continue;
        }
        try {
          if (signal?.aborted) failStep(PROJECT_BIN_STOPPED);
          let bin: AgentBinnedProjectView[] = [];
          try {
            bin = await env.readBin();
          } catch (e) {
            failStep(projectBinReadFailed(e));
          }
          // 다시 읽은 휴지통 위에서 동기 재확인 → 기록 함수(사이에 await 없음)
          const p = req.recheck(t, bin);
          if (p) failStep(p);
          const r = await restoreProjectRecorded(
            t.name,
            { ...(t.dir ? { dir: t.dir } : {}), ...(t.newName !== undefined ? { newName: t.newName } : {}) },
            { service, ...(env.undoOps ? { ops: env.undoOps } : {}) },
          );
          changed = true;
          results.push({
            name: t.name,
            status: 'done',
            restoredAs: r.name,
            ...(r.sidecarFailed.length > 0 ? { sidecarFailed: [...r.sidecarFailed] } : {}),
          });
        } catch (e) {
          failed = true;
          results.push({ name: t.name, status: 'failed', reason: reasonOf(e) });
        }
      }
    };
    try {
      await service.group(GLOBAL_UNDO_SCOPE, req.label, runAll);
    } catch (e) {
      const start = results.length;
      req.targets.slice(start).forEach((t, i) => {
        results.push(i === 0 ? { name: t.name, status: 'failed', reason: `오류: ${errText(e)}` } : { name: t.name, status: 'skipped' });
      });
    }
    const undoEntryId = changed ? newTopUndoEntryId(service, GLOBAL_UNDO_SCOPE, before, req.label) : undefined;
    return { changed, results, ...(undoEntryId !== undefined ? { undoEntryId } : {}) };
  } finally {
    running = false;
  }
}
