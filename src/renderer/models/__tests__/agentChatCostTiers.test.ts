// 앱 안 대화 — 예상 비용: OpenAI 모델의 내장 가격, 긴 이름 먼저 찾기, 긴 문맥 구간(호출 단위).
import { estimateAgentChatCost, resolveAgentChatPrice } from '../agentChat/cost';

describe('OpenAI 내장 가격', () => {
  test('gpt-6.3-astra: 입력 8, 출력 40, 캐시 읽기 0.4, 캐시 쓰기 10(입력의 1.25배)', () => {
    const p = resolveAgentChatPrice('gpt-6.3-astra')!;
    expect(p).toMatchObject({ input: 8, output: 40, cacheRead: 0.4, cacheWrite5m: 10 });
    expect(p.long).toEqual({ above: 272_000, input: 16, output: 60, cacheRead: 0.8, cacheWrite5m: 20, cacheWrite1h: 32 });
  });

  test('긴 이름부터 찾는다 — gpt-5.4-mini 가 gpt-5.4 의 값에 걸리지 않는다', () => {
    expect(resolveAgentChatPrice('gpt-5.4-mini')).toMatchObject({ input: 0.75, output: 4.5 });
    expect(resolveAgentChatPrice('gpt-5.4')).toMatchObject({ input: 2.5, output: 15 });
    expect(resolveAgentChatPrice('gpt-5.4-2026-03-01')).toMatchObject({ input: 2.5, output: 15 });
    expect(resolveAgentChatPrice('openai/gpt-6.2-sol')).toMatchObject({ input: 2, output: 10, cacheRead: 0.1 });
    expect(resolveAgentChatPrice('gpt-unknown')).toBeNull();
  });

  test('가격을 직접 입력했거나 목록이 준 가격이면 긴 문맥 구간을 쓰지 않는다', () => {
    expect(resolveAgentChatPrice('gpt-6.3-astra', { input: 1, output: null, cacheRead: null, cacheWrite: null })!.long).toBeUndefined();
    expect(resolveAgentChatPrice('gpt-6.3-astra', null, { input: 3, output: 9 })!.long).toBeUndefined();
    // 캐시 값만 직접 입력하면 구간은 살아 있고, 그 값을 구간에서도 쓴다
    const p = resolveAgentChatPrice('gpt-6.3-astra', { input: null, output: null, cacheRead: 0.5, cacheWrite: 7 })!;
    expect(p.long).toMatchObject({ input: 16, output: 60, cacheRead: 0.5, cacheWrite5m: 7, cacheWrite1h: 7 });
  });
});

describe('긴 문맥 구간', () => {
  const price = resolveAgentChatPrice('gpt-6.3-astra')!;

  test('한 호출의 입력 합(새 입력 + 캐시 읽기 + 캐시 쓰기)이 기준을 넘으면 그 호출 전체에 구간 가격', () => {
    const below = estimateAgentChatCost({ inputTokens: 200_000, outputTokens: 1_000_000, totalTokens: 0, cacheReadTokens: 72_000 }, price);
    // 딱 기준(272,000)은 넘지 않은 것
    expect(below.input).toBeCloseTo(1.6);
    expect(below.cacheRead).toBeCloseTo(0.0288);
    expect(below.output).toBeCloseTo(40);

    const above = estimateAgentChatCost({ inputTokens: 200_000, outputTokens: 1_000_000, totalTokens: 0, cacheReadTokens: 72_001 }, price);
    expect(above.input).toBeCloseTo(3.2);
    expect(above.cacheRead).toBeCloseTo(0.0576008);
    expect(above.output).toBeCloseTo(60);
    expect(above.total).toBeCloseTo(above.input + above.cacheRead + above.cacheWrite + above.output);
  });

  test('구간이 없는 가격은 그대로', () => {
    const claude = resolveAgentChatPrice('claude-opus-5-5')!;
    expect(claude.long).toBeUndefined();
    const c = estimateAgentChatCost({ inputTokens: 1_000_000, outputTokens: 0, totalTokens: 0 }, claude);
    expect(c.input).toBeCloseTo(4);
  });
});
