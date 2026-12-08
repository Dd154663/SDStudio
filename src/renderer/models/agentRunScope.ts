// 에이전트가 시작한 실행의 Anlas 범위 판정(순수) — 시작 도구 묶음(2026-12-06). 서비스·backend 를 import 하지 않는다.
//
// 범위 3택(부스트 「참여 범위」와 같은 이름·같은 뜻): 'free' 무료 할당만 / 'purchased' 추가 충전 할당까지 / 'anlas' Anlas 까지.
// 적용 대상은 출처가 에이전트이고 사람이 승인하지 않은 예약뿐이다(큐가 시도 문맥 agentScope 로 알린다).
// 할당량 판정은 부스트의 생성 직전 재확인(boostMode.canBoostAccountGenerate)을 그대로 쓴다 — percent 를 직접 비교하지 않는다.

import type { OpusUsageStatus } from '../backends/imageGen';
import { canBoostAccountGenerate, type BoostAccountScope } from './boostMode';
import { describeOpusUsage } from './opusUsageRules';

export type AgentRunScope = BoostAccountScope;

/** 범위 밖이라 멈춘 시도를 끝내는 오류 문구(로그·진행 바에 남는다 — 사람의 「확인 거부」 문구와 같은 자리). */
export const AGENT_RUN_SCOPE_STOP_ERROR = '에이전트 생성 범위를 벗어나 생성을 멈췄습니다.';

/** 범위 밖으로 멈출 때 알림에 붙이는 할당량 요약. */
export function agentScopeStopDetail(usage: OpusUsageStatus | undefined): string {
  if (!usage) return '할당량을 확인하지 못함';
  if (usage.opusSubscribed === false) return 'Opus 무료 할당량 대상 아님';
  return `V5 할당량 ${describeOpusUsage(usage)}`;
}

/**
 * 기본 계정의 V5 무료 대상(할당량을 쓰는) 요청을 이 범위에서 계속 보내도 되는가.
 *  - 'free'      = Opus 구독 미확인 아님·음수 아님·무료분 > 0
 *  - 'purchased' = 과금 위험 아님(무료분 또는 추가 충전분이 남음)
 *  - 'anlas'     = 늘 허용
 * usage 가 없으면(조회 실패) 'anlas' 밖에서는 허용하지 않는다.
 */
export function agentScopeAllowsQuota(
  scope: AgentRunScope,
  usage: OpusUsageStatus | undefined,
): boolean {
  return canBoostAccountGenerate(scope, usage, 'quota');
}
