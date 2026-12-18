// 에이전트가 시작한 생성이 큐 쪽 사정(한도·범위)으로 멈췄을 때의 토스트 — 시작 도구 묶음(2026-12-06).
// 큐(TaskQueueService)는 화면을 알지 않고 주입된 알림 함수만 부른다(setAgentRunNotice). 문구는 상수로 내보내
// 테스트와 에이전트 도구 쪽 결과 문구가 같은 글을 쓰게 한다.

import { appState } from './AppService';
import { agentActivityLog } from './agentActivity';
import { taskQueueService } from '.';
import { BOOST_SCOPE_LABEL } from './boostMode';
import type { AgentRunNoticeEvent } from './TaskQueueService';
import type { AgentRunScope } from './agentRunScope';

export const AGENT_RUN_NOTICE_TEXT = {
  limit: (limit: number) =>
    `에이전트가 시작한 생성이 한도(${limit}장)에 닿아 멈췄습니다. 남은 예약은 그대로 있습니다. ` +
    '설정 → 에이전트 → 권한의 「누적 초기화」로 다시 맡길 수 있습니다.',
  scope: (scope: AgentRunScope, detail: string) =>
    `에이전트가 시작한 생성이 범위(${BOOST_SCOPE_LABEL[scope]})를 벗어나 멈췄습니다(${detail}). ` +
    '남은 예약은 그대로 있습니다.',
};

/** 알림 한 건의 글. detail 이 없으면 「할당량을 확인하지 못함」. */
export function agentRunNoticeText(e: AgentRunNoticeEvent): string {
  if (e.kind === 'limit' && e.automation) return `자동화 생성 한도(${e.limit}장)에 닿아 멈췄습니다. 남은 예약은 그대로 있습니다.`;
  if (e.kind === 'limit') return AGENT_RUN_NOTICE_TEXT.limit(e.limit);
  return AGENT_RUN_NOTICE_TEXT.scope(e.scope, e.detail ?? '할당량을 확인하지 못함');
}

/** 「최근 한 일」에 남길 한 줄(알림 문구와 별개로 짧게). */
export function agentRunNoticeLabel(e: AgentRunNoticeEvent): string {
  return e.kind === 'limit'
    ? `에이전트: 생성이 한도(${e.limit}장)에 닿아 멈춤`
    : `에이전트: 생성이 범위(${BOOST_SCOPE_LABEL[e.scope]})를 벗어나 멈춤`;
}

/** 알림 한 건 + 「최근 한 일」 한 줄(queue_run 의 시작·정지 기록과 같은 자리). 둘 다 던지지 않는다. */
export function reportAgentRunNotice(
  e: AgentRunNoticeEvent,
  out: {
    notify: (text: string) => void;
    log: (rec: { project: string; tool: 'queue_run'; label: string; changedCount: number; targets: readonly string[] }) => void;
  },
): void {
  try {
    out.notify(agentRunNoticeText(e));
  } catch {
    /* 알림 실패는 큐와 무관 */
  }
  try {
    out.log({ project: '', tool: 'queue_run', label: agentRunNoticeLabel(e), changedCount: 0, targets: [] });
  } catch {
    /* 기록 실패는 큐와 무관 */
  }
}

/** 앱이 뜰 때 한 번(bootstrap) — 큐의 에이전트 실행 알림을 토스트로 걸고 「최근 한 일」에도 남긴다. */
export function installAgentRunNotice(): void {
  taskQueueService.setAgentRunNotice((e) =>
    reportAgentRunNotice(e, {
      notify: (text) => appState.pushMessage(text, 'info'),
      log: (rec) => agentActivityLog.add(rec),
    }),
  );
}
