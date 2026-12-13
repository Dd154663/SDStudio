// AI 에이전트 A3 파트 4 — 「에이전트가 한 일」 기록·알림을 실제 앱에 잇는 곳(agentActivity.ts 는 주입받은 것만 쓴다).
//
// 부르는 쪽은 쓰기 실행기(models/agent/agentWriteRuntime.ts 의 recordApplied) 하나 — 기능을 꺼 두면(끄는 스위치) 접속점이 없어
// 이 함수를 부르는 길이 없다(기록·알림 없음). 모바일(Android)은 MCP 길이 없어 마찬가지.
//   · 알림 = appState.pushMessage(문구, 'info', 단추) — 기존 토스트에 선택 단추 하나
//   · 창을 보고 있는가 = 창이 보이고(document.hidden 아님) 초점이 있음(document.hasFocus) — 사용자가 Claude 창에 있으면 아니오
//   · 다시 보게 될 때 = window 'focus' 와 document 'visibilitychange'(보이게 됨) — 둘 다 위 조건을 다시 확인한 뒤 띄운다
//   · 되돌리기 = undoService.undo(그 프로젝트) — Ctrl+Z·하단 단추 바와 같은 길(D16 확인 창·실패 안내 그대로),
//     판정 전 편집 세션 확정 = flushSceneFieldEdit(undo 가 실행 직전에 하는 확정과 같은 세션)
// 기록과 알림은 각각 try/catch — 실패해도 도구 결과에 번지지 않는다(executeWrite 도 한 번 더 감싼다).
import { appState } from './AppService';
import { agentActivityLog, createAgentActivityNotifier, workspaceActivityFields } from './agentActivity';
import type { AgentActivityNotifier, AgentActivityRecord, AgentWorkspaceActivityRecord } from './agentActivity';
import { flushSceneFieldEdit } from './sceneFieldUndo';
import { undoService } from './undoService';
import type { Session } from './types';

function windowAttended(): boolean {
  if (typeof document === 'undefined') return false;
  if (document.hidden) return false;
  return typeof document.hasFocus === 'function' ? document.hasFocus() : true;
}

function onWindowAttend(listener: () => void): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return () => {};
  const onFocus = () => listener();
  const onVisibility = () => {
    if (!document.hidden) listener();
  };
  window.addEventListener('focus', onFocus);
  document.addEventListener('visibilitychange', onVisibility);
  return () => {
    window.removeEventListener('focus', onFocus);
    document.removeEventListener('visibilitychange', onVisibility);
  };
}

let notifier: AgentActivityNotifier | undefined;

/**
 * 쓰기 도구가 실제로 고친 일 하나(앱 안 대화의 「이 답변의 편집 되돌리기」가 듣는다 — models/agentChat/turnUndo).
 * undoEntryId 가 없으면 되돌리기 기록이 없는 일(만들기·예약 등).
 */
export interface AgentAppliedEvent {
  scope: 'project' | 'workspace';
  /** scope 가 project 일 때 고친 프로젝트(Session) */
  session?: object;
  undoEntryId?: number;
  label: string;
}

const appliedListeners = new Set<(event: AgentAppliedEvent) => void>();

/** 고친 일을 듣는다. 돌려받은 함수를 부르면 그만 듣는다. 듣는 쪽이 던져도 기록·알림에는 번지지 않는다. */
export function onAgentApplied(listener: (event: AgentAppliedEvent) => void): () => void {
  appliedListeners.add(listener);
  return () => {
    appliedListeners.delete(listener);
  };
}

function emitApplied(event: AgentAppliedEvent): void {
  for (const listener of [...appliedListeners]) {
    try {
      listener(event);
    } catch {
      /* 듣는 쪽 오류는 도구 결과와 무관 */
    }
  }
}

function appNotifier(): AgentActivityNotifier {
  if (!notifier) {
    notifier = createAgentActivityNotifier({
      attended: windowAttended,
      onAttend: onWindowAttend,
      notify: (text, action) => {
        try {
          appState.pushMessage(text, 'info', action);
        } catch {
          /* 부팅 전 등 — 안내 생략 */
        }
      },
      curSession: () => appState.curSession,
      service: undoService,
      flushEdit: () => {
        flushSceneFieldEdit();
      },
      // 작업 공간 기록(전역 항목)은 열린 프로젝트가 없으면 undefined — undo 의 기본값(curSession)과 같은 뜻
      undo: (session) => undoService.undo(session as Session | undefined),
    });
  }
  return notifier;
}

/** 쓰기 도구가 실제로 고친 뒤 — 기록 한 건 + 알림. 던지지 않는다. */
export function recordAgentActivity(rec: AgentActivityRecord): void {
  try {
    agentActivityLog.add(rec);
  } catch {
    /* 기록 실패는 도구 결과와 무관 */
  }
  emitApplied({
    scope: 'project',
    session: rec.session,
    label: rec.label,
    ...(typeof rec.undoEntryId === 'number' ? { undoEntryId: rec.undoEntryId } : {}),
  });
  try {
    appNotifier().report(rec);
  } catch {
    /* 알림 실패는 도구 결과와 무관 */
  }
}

/**
 * 작업 공간 범위의 쓰기가 실제로 한 뒤(세션 없음 — 묶음 3 파트 3-2) — 기록 한 건 + 알림(모양은 recordAgentActivity 와 같음,
 * 단추는 전역 되돌리기 항목 id 가 있을 때만). 던지지 않는다.
 */
export function recordAgentWorkspaceActivity(rec: AgentWorkspaceActivityRecord): void {
  try {
    agentActivityLog.add(workspaceActivityFields(rec));
  } catch {
    /* 기록 실패는 도구 결과와 무관 */
  }
  emitApplied({
    scope: 'workspace',
    label: rec.label,
    ...(typeof rec.undoEntryId === 'number' ? { undoEntryId: rec.undoEntryId } : {}),
  });
  try {
    appNotifier().reportWorkspace(rec);
  } catch {
    /* 알림 실패는 도구 결과와 무관 */
  }
}

/**
 * 긴 작업의 끝 안내(묶음 3 파트 3-6 — 이미지 포함 복제의 중단·실패) — 알림 한 건만(기록 줄 없음, 단추 없음). 창을 보고 있지 않으면
 * 다른 알림과 같이 미룬다. 던지지 않는다.
 */
export function notifyAgentWorkspaceNotice(text: string): void {
  try {
    appNotifier().reportNotice(text);
  } catch {
    /* 알림 실패는 작업 결과와 무관 */
  }
}
