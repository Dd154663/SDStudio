/**
 * 에이전트가 시작한 실행의 Anlas 범위 판정(시작 도구 묶음, 2026-12-06) — 순수 표 테스트.
 * free = 구독·음수 아님·무료분 > 0 / purchased = 과금 위험 아님 / anlas = 늘 허용 / 조회 실패 = anlas 밖에서 불허.
 * 부스트의 생성 직전 재확인(canBoostAccountGenerate 'quota')과 같은 답이어야 한다.
 */
import type { OpusUsageStatus } from '../../backends/imageGen';
import {
  agentScopeAllowsQuota,
  agentScopeStopDetail,
  type AgentRunScope,
} from '../agentRunScope';
import { canBoostAccountGenerate } from '../boostMode';

const usage = (over: Partial<OpusUsageStatus> = {}): OpusUsageStatus => ({
  opusSubscribed: true,
  percent: 50,
  purchasedPercent: 0,
  isNegative: false,
  timeUntilNextPercent: 0,
  ...over,
});

const CASES: Array<[string, OpusUsageStatus | undefined, Record<AgentRunScope, boolean>]> = [
  ['무료분 남음', usage({ percent: 30 }), { free: true, purchased: true, anlas: true }],
  ['무료분 0·추가 충전 남음', usage({ percent: 0, purchasedPercent: 40 }), { free: false, purchased: true, anlas: true }],
  ['둘 다 0', usage({ percent: 0, purchasedPercent: 0 }), { free: false, purchased: false, anlas: true }],
  ['음수', usage({ percent: 20, isNegative: true }), { free: false, purchased: false, anlas: true }],
  ['미구독', usage({ opusSubscribed: false, percent: 50 }), { free: false, purchased: false, anlas: true }],
  ['조회 실패', undefined, { free: false, purchased: false, anlas: true }],
];

describe('agentScopeAllowsQuota', () => {
  test.each(CASES)('%s', (_name, u, expected) => {
    for (const scope of ['free', 'purchased', 'anlas'] as AgentRunScope[]) {
      expect(agentScopeAllowsQuota(scope, u)).toBe(expected[scope]);
      // 부스트 헬퍼를 그대로 쓴다(뜻이 갈라지지 않게)
      expect(agentScopeAllowsQuota(scope, u)).toBe(canBoostAccountGenerate(scope, u, 'quota'));
    }
  });
});

describe('agentScopeStopDetail', () => {
  test('조회 실패·미구독·할당량 요약', () => {
    expect(agentScopeStopDetail(undefined)).toBe('할당량을 확인하지 못함');
    expect(agentScopeStopDetail(usage({ opusSubscribed: false }))).toBe('Opus 무료 할당량 대상 아님');
    expect(agentScopeStopDetail(usage({ percent: 0, purchasedPercent: 0 }))).toBe('V5 할당량 0%');
    expect(agentScopeStopDetail(usage({ percent: 0, purchasedPercent: 30 }))).toBe('V5 할당량 무료 0% + 추가 충전 30%');
  });
});
