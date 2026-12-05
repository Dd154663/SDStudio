// AI 에이전트 묶음 3 파트 3-5a — project_create(프로젝트 만들기와 source 인자의 이미지 미포함 복제 — 옛 project_duplicate)를 실제 앱에 잇는 곳
// (models/agent 의 순수 파일은 서비스 이름을 모른다). 부르는 쪽은 agentWriteRuntime.ts 의 실행기 하나.
//
// 사람 흐름과 같은 서비스 함수만 쓴다:
//   · 만들기(projectCreateFlow.createProjectFlow 와 같은 갈래) — 템플릿 지정 = createSessionFromProjectTemplate(inherited false),
//     폴더 기본 템플릿 = 같은 함수(inherited true), 없으면 sessionService.add(빈 프로젝트). 그 뒤 폴더면 moveToFolder.
//   · 복제(BackupService 「복제 → 이미지 미포함」과 같은 함수) — cloneSessionShallow(원본 Session, 새 이름) → 원본 폴더로 moveToFolder.
// 사람 흐름과 다른 점: 만든 프로젝트를 열지 않는다(curSession 대입·최근 목록 없음), 이름 입력·고르기 창·진행 창·토스트 없음,
// 폴더 이동 실패를 무시하지 않고 결과에 싣는다, 원본을 evict 하지 않는다(사람 경로도 하지 않음).
//
// 만들기 직전 순서(최종 방어선): ① 목록 재스캔(sessionService.update — await) → ② **같은 동기 구간에서** 같은 이름(대소문자 무시)이
// 목록에 있는지 · 그 이름의 물리 폴더가 등록부(physicalDirOf)에 있는지 · 바쁨·폴더·템플릿을 다시 보고 → ③ 서비스 함수 시작.
// ②와 ③ 사이에 await 가 없다. 서비스 함수 안의 남은 틈(첫 등록 전 await)은 서비스를 고치지 않고 그대로 둔다.
// 동시에 둘은 하지 않는다(진행 중 표시 하나 — 두 번째 호출은 in-progress).
// 묶음 3 파트 3-6: 이미지 포함 복제(models/agentProjectDeepCopyApp.ts)가 같은 진행 중 표시와 검사 함수를 쓴다(아래 「함께 쓰는 것」) —
// 복사가 끝날 때까지 표시를 쥐어 그동안 만들기·복제 호출이 in-progress 로 거절되게.
import { appState } from './AppService';
import { backend, projectTemplateService, sessionService, templateService } from '.';
import { physicalDirOf } from './storageLayout';
import { suggestFolderCopyName } from './copyName';
import { agentProjectNameProblem, sameProjectName } from './agent/agentProjectCreate';
import type {
  AgentProjectCreateRequest,
  AgentProjectDuplicateRequest,
  AgentProjectMakeOutcome,
  AgentProjectMakeRefusal,
  AgentProjectTemplateInfo,
} from './agent/agentProjectCreate';
import type { Session } from './types';

export const errText = (e: unknown): string => (e instanceof Error && e.message ? e.message : String(e));

export const refuse = (refusal: AgentProjectMakeRefusal, detail?: string): AgentProjectMakeOutcome => ({
  ok: false,
  changed: false,
  refusal,
  ...(detail !== undefined ? { detail } : {}),
});

let making = false;

/** 테스트용 — 진행 중 표시를 비운다 */
export function resetAgentProjectCreateForTest(): void {
  making = false;
}

// ── 함께 쓰는 것(이미지 포함 복제 — models/agentProjectDeepCopyApp.ts) ──

/** 진행 중 표시를 세운다 — 이미 서 있으면 false(세우지 않음). 세운 쪽이 endAgentProjectMaking 으로 내린다. */
export function beginAgentProjectMaking(): boolean {
  if (making) return false;
  making = true;
  return true;
}

export function endAgentProjectMaking(): void {
  making = false;
}

/** 진행 중 표시가 서 있는가(테스트·진단용) */
export function agentProjectMakingNow(): boolean {
  return making;
}

/** 진행 중 표시 하나로 감싼다(두 번째 호출은 바로 거부) */
async function exclusive(run: () => Promise<AgentProjectMakeOutcome>): Promise<AgentProjectMakeOutcome> {
  if (making) return refuse('in-progress');
  making = true;
  try {
    return await run();
  } catch (e) {
    return refuse('create-failed', errText(e));
  } finally {
    making = false;
  }
}

/** 리소스 상태가 ready 가 아닌가 — 실행기의 resourceBusyOf 와 같은 조회(엔트리가 없으면 바쁘지 않음). 씬 템플릿 만들기(agentSceneTemplateApp)도 쓴다. */
export const resourceBusy = (name: string): boolean => {
  const entries = (sessionService as unknown as { entries?: { get(n: string): { state?: string } | undefined } }).entries;
  const state = entries?.get(name)?.state;
  return state !== undefined && state !== 'ready';
};

export const listNow = (): string[] => {
  const list = sessionService.list();
  return Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string') : [];
};

const hiddenFromLists = (name: string): boolean => {
  try {
    return templateService?.isHiddenProject?.(name) === true;
  } catch {
    return false;
  }
};

const isSceneTemplate = (name: string): boolean => {
  try {
    return templateService?.isSceneTemplate?.(name) === true;
  } catch {
    return false;
  }
};

const folderExists = (folder: string): boolean => {
  if (folder === '') return true;
  const all = sessionService.getOrderedFolders();
  return Array.isArray(all) && all.includes(folder);
};

/** 다른 창 잠금 — 다른 창이 쥐었으면 true. 조회가 던지면 그대로 던진다. */
export async function lockedElsewhere(name: string): Promise<boolean> {
  const q = await backend.queryProjectLock(name);
  return !!q && q.locked === true && q.mine !== true;
}

/** 같은 동기 구간의 이름 검사 — 목록(대소문자 무시)·등록된 물리 폴더·바쁨 */
export function nameBlockedNow(name: string, list: readonly string[]): AgentProjectMakeOutcome | null {
  const hit = list.find((n) => sameProjectName(n, name));
  if (hit !== undefined) return refuse('exists', hit);
  if (physicalDirOf(name) !== undefined) return refuse('registered');
  if (resourceBusy(name)) return refuse('busy');
  return null;
}

/** 만든 뒤 폴더로 옮기기 — 실패는 던지지 않고 사유로 */
export async function moveIntoFolder(name: string, folder: string): Promise<{ folder: string; moveError?: string }> {
  const now = (): string => sessionService.getFolderOf(name) ?? '';
  if (folder === '') return { folder: now() };
  try {
    if (await lockedElsewhere(name)) {
      return { folder: now(), moveError: '그 프로젝트가 다른 SDStudio 창에 열려 있어 옮기지 않았습니다' };
    }
  } catch (e) {
    return { folder: now(), moveError: `다른 창 잠금을 확인하지 못해 옮기지 않았습니다: ${errText(e)}` };
  }
  try {
    await sessionService.moveToFolder(name, folder);
  } catch (e) {
    return { folder: now(), moveError: errText(e) };
  }
  // 서비스가 조용히 그만두는 길(다른 창 잠금)도 있어 결과로 확인한다
  const after = now();
  return after === folder ? { folder: after } : { folder: after, moveError: '폴더 이동이 반영되지 않았습니다' };
}

// ── 준비 재료(템플릿) ──

/**
 * 템플릿 목록(사람의 고르기 창과 같은 listGlobal — 고르기 창처럼 ensureLoaded 뒤)과 그 폴더(조상 포함)의 폴더 기본 템플릿
 * (사람 흐름과 같은 resolveFolderTemplate — 최상위는 조회하지 않음).
 */
export async function agentProjectTemplatesFor(folder: string): Promise<AgentProjectTemplateInfo> {
  try {
    await projectTemplateService.ensureLoaded();
  } catch {
    /* 아래 loaded 로 판단 */
  }
  const loaded = projectTemplateService.loaded === true;
  const templates = loaded
    ? projectTemplateService.listGlobal().map((t) => ({ id: t.id, name: t.name }))
    : [];
  let folderDefault: AgentProjectTemplateInfo['folderDefault'];
  if (folder !== '') {
    const ft = await templateService.resolveFolderTemplate(folder);
    const entry = ft ? projectTemplateService.get(ft.templateId) : undefined;
    if (ft && entry) folderDefault = { id: entry.id, name: entry.name, folder: ft.folder };
  }
  return { loaded, templates, ...(folderDefault ? { folderDefault } : {}) };
}

// ── 만들기 ──

/** 프로젝트 만들기(열지 않음). 던지지 않고 결과로 답한다. */
export function createProjectForAgent(req: AgentProjectCreateRequest, signal?: AbortSignal): Promise<AgentProjectMakeOutcome> {
  return exclusive(() => createNow(req, signal));
}

async function createNow(req: AgentProjectCreateRequest, signal?: AbortSignal): Promise<AgentProjectMakeOutcome> {
  if (signal?.aborted) return refuse('cancelled');
  const { name, folder, template } = req;
  try {
    await sessionService.update();
  } catch (e) {
    return refuse('rescan-failed', errText(e));
  }

  // ── 재스캔 뒤 같은 동기 구간: 검사 → 서비스 시작(사이에 await 없음) ──
  if (signal?.aborted) return refuse('cancelled');
  const list = listNow();
  const problem = agentProjectNameProblem(name, list);
  const blocked = nameBlockedNow(name, list);
  if (blocked) return blocked;
  if (problem) return refuse('bad-name', problem);
  if (!folderExists(folder)) return refuse('folder-missing', folder);
  let started: Promise<unknown>;
  if (template.source === 'blank') {
    started = sessionService.add(name);
  } else {
    // 템플릿이 메모리에 있어야 서비스 안의 ensureLoaded 가 실제 읽기 없이 지나간다(틈을 마이크로태스크 하나로)
    const entry = projectTemplateService.loaded === true ? projectTemplateService.get(template.id) : undefined;
    if (!entry || (template.source === 'given' && entry.folderLocal)) return refuse('template-missing', template.name);
    started = sessionService.createSessionFromProjectTemplate(template.id, name, {
      inherited: template.source === 'folder-default',
    });
  }
  try {
    await started;
  } catch (e) {
    // 서비스가 되감은 뒤 — 여기서 따로 정리하지 않는다
    return refuse('create-failed', errText(e));
  }
  const moved = await moveIntoFolder(name, folder);
  return { ok: true, changed: true, name, ...moved };
}

// ── 이미지 미포함 복제 ──

/** 이미지 미포함 복제(열지 않음, 원본을 evict 하지 않음). 던지지 않고 결과로 답한다. */
export function duplicateProjectForAgent(
  req: AgentProjectDuplicateRequest,
  signal?: AbortSignal,
): Promise<AgentProjectMakeOutcome> {
  return exclusive(() => duplicateNow(req, signal));
}

/** 원본 상태(목록·숨김·바쁨) — 동기 */
export function sourceBlocked(source: string): AgentProjectMakeOutcome | null {
  if (!listNow().includes(source)) return refuse('not-found', source);
  if (hiddenFromLists(source)) return refuse(isSceneTemplate(source) ? 'hidden-template' : 'internal');
  if (resourceBusy(source)) return refuse('busy', source);
  return null;
}

/** 사본 이름 제안 — 사람 경로와 같은 규칙, 겹침은 대소문자 무시·등록된 물리 폴더까지 */
export function suggestNow(source: string, list: readonly string[]): string {
  return suggestFolderCopyName(source, (n) => list.some((e) => sameProjectName(e, n)) || physicalDirOf(n) !== undefined);
}

async function duplicateNow(req: AgentProjectDuplicateRequest, signal?: AbortSignal): Promise<AgentProjectMakeOutcome> {
  if (signal?.aborted) return refuse('cancelled');
  const { source } = req;
  const first = sourceBlocked(source);
  if (first) return first;
  try {
    if (await lockedElsewhere(source)) return refuse('other-window', source);
    if (req.name !== undefined && (await lockedElsewhere(req.name))) return refuse('other-window', req.name);
  } catch (e) {
    return refuse('lock-unknown', errText(e));
  }
  if (signal?.aborted) return refuse('cancelled');

  // 원본 Session — 이 창에 열려 있으면 그 객체 그대로(저장 전 편집 포함), 아니면 get(evict 하지 않음)
  const openNow = appState.curSession;
  let fetched: Session | undefined;
  if (!openNow || openNow.name !== source) {
    try {
      fetched = (await sessionService.get(source)) as Session | undefined;
    } catch (e) {
      return refuse('load-failed', errText(e));
    }
    if (!fetched) return refuse('load-failed');
  }
  try {
    await sessionService.update();
  } catch (e) {
    return refuse('rescan-failed', errText(e));
  }

  // ── 재스캔 뒤 같은 동기 구간: 검사 → 서비스 시작(사이에 await 없음) ──
  if (signal?.aborted) return refuse('cancelled');
  const again = sourceBlocked(source);
  if (again) return again;
  const cur = appState.curSession;
  const live: Session | undefined = cur && cur.name === source ? cur : fetched;
  if (!live || live.name !== source) return refuse('load-failed');
  const list = listNow();
  const name = req.name ?? suggestNow(source, list);
  const blocked = nameBlockedNow(name, list);
  if (blocked) return blocked;
  const problem = agentProjectNameProblem(name, list);
  if (problem) return refuse('bad-name', problem);
  const folder = sessionService.getFolderOf(source) ?? '';
  const started = sessionService.cloneSessionShallow(live, name);
  try {
    await started;
  } catch (e) {
    // importSessionShallow 는 되감지 않는다 — 여기서도 정리하지 않는다(결과에 반쯤 남았을 수 있다고 알림)
    return refuse('create-failed', errText(e));
  }
  const moved = await moveIntoFolder(name, folder);
  return { ok: true, changed: true, name, ...moved };
}
