// AI 에이전트 A3 파트 5 — 확인 모드(ask)의 확인 창을 실제 앱에 잇는 곳(models/agent 의 순수 파일은 확인 창을 모른다).
//
// 부르는 쪽은 에이전트 접속점의 실행기(agentEndpoint 의 confirmThenRun) 하나 — agentRuntime.ts 가 deps.confirm 으로 넣는다.
// 기능을 꺼 두면(끄는 스위치) 접속점이 없어 부르는 길이 없다. 모바일(Android)은 MCP 길이 없어 마찬가지.
//   · 창 = appState.confirmAsync(기존 확인 창) — 단추 「허용」/「거부」, requireClick(Enter 로 눌리지 않음), danger 없음
//     (되돌릴 수 있는 편집 — 기존 확인 창의 중립 색). 글은 글자로만 그려진다(ConfirmWindow 의 text).
//   · 닫기 = confirmAsync 의 closeSignal — 기다리는 시간(AGENT_CONFIRM_TIMEOUT_MS)이 지나거나 호출이 취소되면(요청의 signal) 창을 빼고 거부로.
//   · 겹치지 않기 = 다른 확인 창·진행 창이 떠 있거나(사람이 다른 것을 결정하는 중) 에이전트 확인이 이미 대기 중이면 묻지 않고 busy.
//   · 깜박임 = backend.agentRequestAttention(true/false) — main 이 창에 초점이 없을 때만 켠다. 창을 앞으로 가져오지 않는다.
import { backend } from '.';
import { appState } from './AppService';
import type { ConfirmAsyncOptions } from './AppService';
import { AGENT_CONFIRM_TIMEOUT_MS } from '../../shared/agentPreview';
import { CONFIRM_TEXT } from './agent/agentConfirm';
import type { AgentConfirmAnswer, AgentConfirmRequest, AgentConfirmRunner } from './agent/agentActions';

export interface AgentConfirmAppDeps {
  /** 지금 떠 있는 대화상자 수(확인 창 스택) */
  dialogCount(): number;
  /** 진행 창이 떠 있는가 */
  progressOpen(): boolean;
  confirm(opts: ConfirmAsyncOptions): Promise<boolean>;
  /** 작업 표시줄 깜박임 켜기/끄기 — 던지거나 거부돼도 확인은 그대로 */
  attention(on: boolean): Promise<void> | void;
  timeoutMs?: number;
}

/** 확인 실행기를 만든다(테스트는 deps 를 넣는다). 한 실행기 안에서는 한 번에 하나만 묻는다. */
export function createAgentConfirmRunner(deps: AgentConfirmAppDeps): AgentConfirmRunner {
  let waiting = false;
  const attention = (on: boolean) => {
    try {
      void Promise.resolve(deps.attention(on)).catch(() => {});
    } catch {
      /* 깜박임 실패는 확인과 무관 */
    }
  };
  return async (request: AgentConfirmRequest): Promise<AgentConfirmAnswer> => {
    if (request.signal?.aborted) return 'cancelled';
    // 한 번에 하나(줄 세우지 않음) · 사람이 다른 창에서 결정하는 중이면 그 위에 올리지 않는다
    if (waiting) return 'busy';
    if (deps.dialogCount() > 0 || deps.progressOpen()) return 'busy';
    waiting = true;
    const close = new AbortController();
    let timedOut = false;
    let cancelled = false;
    const timer = setTimeout(() => {
      timedOut = true;
      close.abort();
    }, deps.timeoutMs ?? AGENT_CONFIRM_TIMEOUT_MS);
    const onCancel = () => {
      cancelled = true;
      close.abort();
    };
    request.signal?.addEventListener('abort', onCancel, { once: true });
    try {
      attention(true);
      const ok = await deps.confirm({
        text: request.text,
        confirmText: CONFIRM_TEXT.allow,
        cancelText: CONFIRM_TEXT.deny,
        requireClick: true,
        closeSignal: close.signal,
      });
      // 겹치면 안전한 쪽(실행하지 않는 쪽)이 이긴다: 취소 → 시간 초과 → 사람의 답
      if (cancelled || request.signal?.aborted) return 'cancelled';
      if (timedOut) return 'timeout';
      return ok ? 'allow' : 'deny';
    } catch {
      return 'deny';
    } finally {
      clearTimeout(timer);
      request.signal?.removeEventListener('abort', onCancel);
      attention(false);
      waiting = false;
    }
  };
}

let appRunner: AgentConfirmRunner | undefined;

/** 실제 앱의 확인 실행기(appState 의 확인 창·진행 창, backend 의 깜박임). */
export const requestAgentConfirm: AgentConfirmRunner = (request) => {
  if (!appRunner) {
    appRunner = createAgentConfirmRunner({
      dialogCount: () => appState.dialogs.length,
      progressOpen: () => appState.progressDialog !== undefined,
      confirm: (opts) => appState.confirmAsync(opts),
      attention: (on) => backend.agentRequestAttention(on),
    });
  }
  return appRunner(request);
};
