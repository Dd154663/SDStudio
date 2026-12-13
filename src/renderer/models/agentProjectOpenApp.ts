// AI 에이전트 묶음 3 — project_open(이 창의 프로젝트 바꾸기)을 실제 앱에 잇는 곳(models/agent 의 순수 파일은 서비스 이름을 모른다).
//
// 부르는 쪽은 agentRuntime.ts 의 deps.openProject 하나. 기능을 꺼 두면(끄는 스위치) 접속점이 없어 부르는 길이 없다.
// 흐름(사람의 전환 경로 — SessionSelect·ProjectDrawer·ProjectBrowser 의 get → 대입 → 최근 목록 — 에 앞뒤 확인을 더함):
//   ① 동시에 두 번이면 두 번째 거부 ② 이름이 목록(메모리 list — 재스캔 없음)에 없으면 거부 ③ 이미 이 창의 프로젝트면 아무것도 안 함
//   ④ 내부 프로젝트(숨김인데 씬 템플릿이 아님) 거부·「사람이 일하는 중」(projectOpenBlocker — 동기)·대상과 이 창 프로젝트의 리소스 바쁨 ⑤ 다른 창 잠금 조회 ⑥ 잠금 선점(이 뒤로 포기하면 해제 — 사람이 그 사이 직접 열었으면 두고)
//   ⑦ get(evict 하지 않음 — 사람 경로와 같게. 큐 작업·되돌리기 스택·사이클이 쥔 Session 객체가 둘로 갈리지 않게)
//   ⑧ 대입 직전 동기 재확인(일하는 중·바쁨 다시·시작 때의 curSession 그대로·취소) → 같은 동기 흐름에서 대입·최근 목록(숨김 이름은 빼고) → 알림 토스트
//   ⑨ 이미지 목록 새로 읽기(App 의 effect 와 합쳐짐 — 실패해도 전환은 성공).
// 이전 프로젝트의 잠금 해제·미러 정리는 bootstrap 의 curSession reaction 이 종전대로 한다(이 파일에서 풀지 않는다 —
// 새 프로젝트 잠금은 같은 창의 재확보라 멱등 통과). 소유 창 포커스(focusProjectLockOwner)·미러 선택 창은 쓰지 않는다.
import { runInAction } from 'mobx';
import { backend, cyclingSessionService, imageService, sessionService, templateService } from '.';
import { appState } from './AppService';
import { isTextEntryFocused } from './keyTargetGuard';
import { pushRecentProject } from './recentProjects';
import { editingScenesNow } from './sceneEditingRegistry';
import { flushSceneFieldEdit, openSceneFieldEditOwner } from './sceneFieldUndo';
import type { AgentProjectOpenOptions, AgentProjectOpenOutcome, AgentProjectOpenRefusal } from './agent/agentReadTools';

/** 전환 알림(기존 토스트 그대로) */
export function agentProjectOpenedMessage(name: string): string {
  return `에이전트가 프로젝트 「${name}」을 열었습니다`;
}

const errText = (e: unknown): string => (e instanceof Error && e.message ? e.message : String(e));

/**
 * 사람이 일하는 중인가(동기 — 대입 직전에도 같은 함수로 다시 본다). 걸리면 사유, 아니면 null.
 * 큐(예약 생성)는 보지 않는다(사용자 결정 — 전환해도 예약은 원래 프로젝트로 간다). 창 초점(document.hasFocus)도 보지 않는다.
 */
/**
 * 에이전트 대화 화면(탭·위젯) 안의 글 칸에 커서가 있는가. 그 칸(대화 입력 상자 등)은 프로젝트를 편집하는 칸이 아니고, 글을 보낸 뒤에도
 * 커서가 남는다 — 「입력 중」으로 보면 앱 안 대화에서는 프로젝트 전환이 늘 거부된다(2026-12-13).
 */
export function focusInAgentChat(): boolean {
  if (typeof document === 'undefined') return false;
  const el = document.activeElement as Element | null;
  return !!el && typeof el.closest === 'function' && !!el.closest('[data-agent-chat-tab],[data-agent-chat-window]');
}

export function projectOpenBlocker(opts?: AgentProjectOpenOptions): AgentProjectOpenRefusal | null {
  // 사이클 생성 — 「현재 프로젝트」 모드는 전환하면 취소된다(CyclingSessionService 의 curSession reaction)
  const cycling = cyclingSessionService?.state;
  if (cycling === 'running' || cycling === 'paused') return 'cycling';
  // 확인·선택 창(에이전트 확인 창도 appState.confirmAsync 로 이 배열에 들어간다)
  if ((appState.dialogs?.length ?? 0) > 0) return 'dialog';
  // 화면을 막는 진행 창·내보내기 진행 표시(끝난 뒤 잠깐 남는 완료 표시는 제외)
  if (appState.progressDialog !== undefined) return 'progress';
  const exp = appState.exportProgress;
  if (exp !== undefined && !exp.completed) return 'progress';
  // 씬 편집 창·인페인트 편집 창·빠른 프롬프트 편집·조합 퀵 토글(편집기가 마운트 동안 등록)
  if (editingScenesNow().length > 0) return 'scene-editor';
  // 프롬프트 「크게 편집」 창(PromptEditTextArea 의 전체 화면 칸 — .prompt-full)
  if (typeof document !== 'undefined' && document.querySelector('.prompt-full')) return 'large-editor';
  // 열린 입력 세션(입력 칸에 초점이 있는 동안 열림)·글 입력 칸 초점. 「권한 무시」 모드(ignoreTyping)는 이 둘만 넘어간다.
  if (opts?.ignoreTyping) return null;
  if (openSceneFieldEditOwner().kind !== 'none') return 'typing';
  // 에이전트 대화 화면 안의 글 칸은 입력 중으로 보지 않는다(focusInAgentChat)
  if (isTextEntryFocused() && !focusInAgentChat()) return 'typing';
  return null;
}

let opening = false;

/** 테스트용 — 진행 중 표시를 비운다 */
export function resetAgentProjectOpenForTest(): void {
  opening = false;
}

/** 이 창의 프로젝트를 name 으로 바꾼다. 던지지 않고 결과로 답한다(거부면 화면 그대로). */
export async function openProjectForAgent(
  name: string,
  signal?: AbortSignal,
  opts?: AgentProjectOpenOptions,
): Promise<AgentProjectOpenOutcome> {
  if (opening) return { ok: false, refusal: 'in-progress' };
  opening = true;
  try {
    return await openProjectNow(name, signal, opts);
  } finally {
    opening = false;
  }
}

const sceneTemplateOf = (name: string): { sceneTemplate?: boolean } => {
  try {
    const v = templateService?.isSceneTemplate?.(name);
    return typeof v === 'boolean' ? { sceneTemplate: v } : {};
  } catch {
    return {};
  }
};

/** 사람의 프로젝트 목록·선택 화면에서 걸러지는 이름인가(판정을 못 하면 보이는 것으로 본다) */
const hiddenFromLists = (name: string): boolean => {
  try {
    return templateService?.isHiddenProject?.(name) === true;
  } catch {
    return false;
  }
};

/** 사람의 프로젝트 화면에 없는 내부 프로젝트인가 — 숨김인데 씬 템플릿이 아닌 것(퀵 생성 전용). 씬 템플릿은 숨김이어도 연다. */
const internalOnly = (name: string): boolean => {
  try {
    return hiddenFromLists(name) && templateService?.isSceneTemplate?.(name) !== true;
  } catch {
    return false;
  }
};

/** 리소스 상태가 ready 가 아닌가(이름 변경·이동·삭제 중의 busy, 불러오는 중) — 쓰기 도구의 판정(agentWriteRuntime 의 resourceBusyOf)과 같은 조회. 엔트리가 없으면 바쁘지 않음. */
const resourceBusy = (name: string | null | undefined): boolean => {
  if (!name) return false;
  const entries = (sessionService as unknown as { entries?: { get(n: string): { state?: string } | undefined } }).entries;
  const state = entries?.get(name)?.state;
  return state !== undefined && state !== 'ready';
};

const listed = (name: string): boolean => {
  const list = sessionService.list();
  return Array.isArray(list) && list.includes(name);
};

async function openProjectNow(
  name: string,
  signal?: AbortSignal,
  opts?: AgentProjectOpenOptions,
): Promise<AgentProjectOpenOutcome> {
  if (signal?.aborted) return { ok: false, refusal: 'cancelled' };
  if (!listed(name)) return { ok: false, refusal: 'not-found' };
  const start = appState.curSession;
  const previous = start?.name ?? null;
  if (previous === name) {
    return { ok: true, opened: name, previous, alreadyOpen: true, ...sceneTemplateOf(name) };
  }
  if (internalOnly(name)) return { ok: false, refusal: 'internal' };
  const blocked = projectOpenBlocker(opts);
  if (blocked) return { ok: false, refusal: blocked };
  if (resourceBusy(name) || resourceBusy(previous)) return { ok: false, refusal: 'busy' };

  // 다른 창 잠금 — 조회 실패는 넘어가고 선점(원자적)이 가른다
  try {
    const q = await backend.queryProjectLock(name);
    if (q && q.locked === true && q.mine !== true) return { ok: false, refusal: 'other-window' };
  } catch {
    /* 아래 선점이 최종 판정 */
  }
  if (signal?.aborted) return { ok: false, refusal: 'cancelled' };

  let acquired: boolean;
  try {
    acquired = (await backend.acquireProjectLock(name)) === true;
  } catch (e) {
    giveUpLock(name);
    return { ok: false, refusal: 'lock-failed', detail: errText(e) };
  }
  if (!acquired) return { ok: false, refusal: 'other-window' };

  // 이 뒤로 포기하는 모든 길에서 선점한 잠금을 푼다
  const giveUp = (outcome: AgentProjectOpenOutcome): AgentProjectOpenOutcome => {
    giveUpLock(name);
    return outcome;
  };

  let session: Awaited<ReturnType<typeof sessionService.get>>;
  try {
    session = await sessionService.get(name);
  } catch (e) {
    return giveUp({ ok: false, refusal: 'load-failed', detail: errText(e) });
  }
  if (!session) return giveUp({ ok: false, refusal: 'load-failed' });

  // ── 대입 직전 동기 재확인 → 같은 동기 흐름에서 대입(사이에 await 없음) ──
  if (signal?.aborted) return giveUp({ ok: false, refusal: 'cancelled' });
  if (appState.curSession !== start) return giveUp({ ok: false, refusal: 'switched' });
  const blockedNow = projectOpenBlocker(opts);
  if (blockedNow) return giveUp({ ok: false, refusal: blockedNow });
  if (!listed(name)) return giveUp({ ok: false, refusal: 'not-found' });
  if (resourceBusy(name) || resourceBusy(previous)) return giveUp({ ok: false, refusal: 'busy' });
  const target = session;
  // 입력 중을 넘어가는 전환이면 열린 편집 세션을 먼저 확정한다(글은 이미 모델에 있다 — 되돌리기 항목을 닫을 뿐, 동기)
  if (opts?.ignoreTyping) {
    try {
      flushSceneFieldEdit();
    } catch {
      /* 확정 실패는 전환을 막지 않는다 */
    }
  }
  // 최근 목록 — 사람의 프로젝트 목록에 보이는 것만(숨김 씬 템플릿은 사람이 열 때도 넣지 않는다 — 다섯 칸을 밀어내지 않게)
  const recentToo = !hiddenFromLists(name);
  runInAction(() => {
    appState.curSession = target;
    if (recentToo) pushRecentProject(name);
  });
  try {
    appState.pushMessage(agentProjectOpenedMessage(name));
  } catch {
    /* 알림 실패는 전환과 무관 */
  }

  let refreshError: string | undefined;
  try {
    await imageService.refreshBatch(target);
  } catch (e) {
    refreshError = errText(e);
  }
  return {
    ok: true,
    opened: name,
    previous,
    alreadyOpen: false,
    ...sceneTemplateOf(name),
    ...(refreshError !== undefined ? { refreshError } : {}),
  };
}

/** 선점한 잠금 풀기 — 지금 이 창에 그 프로젝트가 열려 있으면(사람이 그 사이 직접 열었음) 풀지 않는다 */
function giveUpLock(name: string): void {
  if (appState.curSession?.name === name) return;
  try {
    void Promise.resolve(backend.releaseProjectLock(name)).catch(() => {});
  } catch {
    /* 해제 실패는 무시(창이 닫히면 main 이 푼다) */
  }
}
