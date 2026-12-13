// 앱 안 대화 — 예상 비용: 가격 찾기 우선순위·접미사 붙은 모델 id·모르는 모델, 계산식, 표기.
import { estimateAgentChatCost, formatAgentChatCost, resolveAgentChatPrice } from '../agentChat/cost';

const NONE = { input: null, output: null, cacheRead: null, cacheWrite: null };

describe('resolveAgentChatPrice', () => {
  test('내장 표(문서 값), 캐시 쓰기는 1.25배·2배', () => {
    expect(resolveAgentChatPrice('claude-opus-5-5', NONE)).toEqual({ input: 4, output: 20, cacheRead: 0.2, cacheWrite5m: 5, cacheWrite1h: 8 });
    expect(resolveAgentChatPrice('claude-sonnet-5-5')).toEqual({ input: 2, output: 10, cacheRead: 0.1, cacheWrite5m: 2.5, cacheWrite1h: 4 });
    // Fable 5.2: 문서의 5분 쓰기 $10·1시간 $16 과 같다
    expect(resolveAgentChatPrice('claude-fable-5-2')).toEqual({ input: 8, output: 40, cacheRead: 0.2, cacheWrite5m: 10, cacheWrite1h: 16 });
    // Haiku 5.5: 캐시 읽기는 입력의 0.1배
    const h = resolveAgentChatPrice('claude-haiku-5-5')!;
    expect(h.input).toBe(0.1);
    expect(h.output).toBe(0.5);
    expect(h.cacheRead).toBeCloseTo(0.01);
  });

  test('날짜 접미사·앞 경로가 붙은 id, 대소문자', () => {
    expect(resolveAgentChatPrice('claude-opus-5-5-20261101')?.input).toBe(4);
    expect(resolveAgentChatPrice('anthropic/claude-sonnet-5-5')?.input).toBe(2);
    expect(resolveAgentChatPrice('Claude-Opus-5-5')?.input).toBe(4);
    // 앞부분만 같고 다른 모델은 아님
    expect(resolveAgentChatPrice('claude-opus-5-50')).toBeNull();
  });

  test('모르는 모델 → null, 입력·출력 둘 다 있어야 계산', () => {
    expect(resolveAgentChatPrice('gpt-9', NONE)).toBeNull();
    expect(resolveAgentChatPrice('', NONE)).toBeNull();
    expect(resolveAgentChatPrice('gpt-9', { ...NONE, input: 1 })).toBeNull();
    expect(resolveAgentChatPrice('gpt-9', { ...NONE, input: 1, output: 3 })).toEqual({
      input: 1,
      output: 3,
      cacheRead: 0.1,
      cacheWrite5m: 1.25,
      cacheWrite1h: 2,
    });
  });

  test('우선순위: 직접 입력 > 목록 > 내장 표(칸마다)', () => {
    const listed = { input: 3, output: 15 };
    // 목록이 내장보다 앞, 내장 캐시 읽기 값은 입력이 내장에서 왔을 때만
    const fromList = resolveAgentChatPrice('claude-opus-5-5', NONE, listed)!;
    expect(fromList).toMatchObject({ input: 3, output: 15 });
    expect(fromList.cacheRead).toBeCloseTo(0.3);
    // 직접 입력이 목록보다 앞(칸마다)
    expect(resolveAgentChatPrice('claude-opus-5-5', { ...NONE, output: 99 }, listed)).toMatchObject({ input: 3, output: 99 });
    expect(resolveAgentChatPrice('claude-opus-5-5', { ...NONE, output: 99 })).toMatchObject({ input: 4, output: 99, cacheRead: 0.2 });
    // 캐시 읽기·쓰기 직접 입력
    expect(resolveAgentChatPrice('claude-opus-5-5', { ...NONE, cacheRead: 0.5, cacheWrite: 7 })).toEqual({
      input: 4,
      output: 20,
      cacheRead: 0.5,
      cacheWrite5m: 7,
      cacheWrite1h: 7,
    });
    // 목록만으로도 계산
    const onlyList = resolveAgentChatPrice('vendor/model', NONE, { input: 0.5, output: 1 })!;
    expect(onlyList).toMatchObject({ input: 0.5, output: 1 });
    expect(onlyList.cacheRead).toBeCloseTo(0.05);
    // 0 은 유효한 값(무료 모델)
    expect(resolveAgentChatPrice('local', { ...NONE, input: 0, output: 0 })).toMatchObject({ input: 0, output: 0 });
  });
});

describe('estimateAgentChatCost', () => {
  test('새 입력·캐시 읽기·쓰기(5분/1시간)·출력', () => {
    const price = resolveAgentChatPrice('claude-opus-5-5')!;
    const c = estimateAgentChatCost(
      {
        inputTokens: 1_000_000,
        outputTokens: 500_000,
        totalTokens: 0,
        cacheReadTokens: 2_000_000,
        cacheWriteTokens: 300_000,
        cacheWrite1hTokens: 100_000,
      },
      price,
    );
    expect(c.input).toBeCloseTo(4);
    expect(c.output).toBeCloseTo(10);
    expect(c.cacheRead).toBeCloseTo(0.4);
    // 20만 × 5 + 10만 × 8
    expect(c.cacheWrite).toBeCloseTo(1 + 0.8);
    expect(c.total).toBeCloseTo(4 + 10 + 0.4 + 1.8);
  });

  test('나눔이 없으면 쓰기는 전부 5분, 빈 칸은 0', () => {
    const price = resolveAgentChatPrice('claude-sonnet-5-5')!;
    const c = estimateAgentChatCost({ inputTokens: 0, outputTokens: 0, totalTokens: 0, cacheWriteTokens: 1_000_000 }, price);
    expect(c).toEqual({ total: 2.5, input: 0, cacheRead: 0, cacheWrite: 2.5, output: 0 });
  });
});

describe('formatAgentChatCost', () => {
  test.each([
    [0, '$0.00'],
    [-1, '$0.00'],
    [NaN, '$0.00'],
    [0.00004, '<$0.0001'],
    [0.0001, '$0.0001'],
    [0.0123, '$0.0123'],
    [0.98766, '$0.9877'],
    [1, '$1.00'],
    [12.346, '$12.35'],
  ])('%p → %s', (v, s) => {
    expect(formatAgentChatCost(v)).toBe(s);
  });
});
