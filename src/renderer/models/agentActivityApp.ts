// AI 에이전트 A3 파트 4 — 「에이전트가 한 일」 기록·알림을 실제 앱에 잇는 곳(agentActivity.ts 는 주입받은 것만 쓴다).
//
// 부르는 쪽은 쓰기 실행기(models/agent/agentWriteRuntime.ts 의 recordApplied) 하나 — 숨김 스위치가 없으면 접속점이 없어
// 이 함수를 부르는 길이 없다(기록·알림 없음). 모바일(Android)은 MCP 길이 없어 마찬가지.
//   · 알림 = appState.pushMessage(문구, 'info', 단추) — 기존 토스트에 선택 단추 하나
//   · 창을 보고 있는가 = 창이 보이고(document.hidden 아님) 초점이 있음(document.hasFocus) — 사용자가 Claude 창에 있으면 아니오
//   · 다시 보게 될 때 = window 'focus' 와 document 'visibilitychange'(보이게 됨) — 둘 다 위 조건을 다시 확인한 뒤 띄운다
//   · 되돌리기 = undoService.undo(그 프로젝트) — Ctrl+Z·하단 단추 바와 같은 길(D16 확인 창·실패 안내 그대로),
//     판정 전 편집 세션 확정 = flushSceneFieldEdit(undo 가 실행 직전에 하는 확정과 같은 세션)
// 기록과 알림은 각각 try/catch — 실패해도 도구 결과에 번지지 않는다(executeWrite 도 한 번 더 감싼다).
import { appState } from './AppService';
import { agentActivityLog, createAgentActivityNotifier } from './agentActivity';
import type { AgentActivityNotifier, AgentActivityRecord } from './agentActivity';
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
      undo: (session) => undoService.undo(session as Session),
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
  try {
    appNotifier().report(rec);
  } catch {
    /* 알림 실패는 도구 결과와 무관 */
  }
}
