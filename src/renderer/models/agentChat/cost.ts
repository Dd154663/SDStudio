// 앱 안 대화 — 예상 비용 계산(달러). 가격은 $ / 100만 토큰.
// 내장 표는 각 회사 문서의 정가다(Claude, OpenAI 는 2026-12 문서 기준). Haiku 5.5 의 10만 토큰 초과 구간·배치 할인·
// 데이터 보관 위치 가산은 반영하지 않는다 — 어디까지나 「예상」이다.

import type { AgentChatPriceOverride } from '../../../shared/agentChat';
import type { TurnUsage } from './providers';

export interface AgentChatPrice {
  input: number;
  output: number;
  cacheRead: number;
  /** 5분 보관 캐시 쓰기 */
  cacheWrite5m: number;
  /** 1시간 보관 캐시 쓰기 */
  cacheWrite1h: number;
  /**
   * 긴 문맥 구간 — 한 번의 호출에서 입력(새 입력 + 캐시 읽기 + 캐시 쓰기)이 above 를 넘으면 그 호출 전체에 이 값을 쓴다.
   * 입력·출력 값이 둘 다 내장 표에서 왔을 때만 있다(직접 입력·목록 가격에는 구간이 없다).
   */
  long?: { above: number; input: number; output: number; cacheRead: number; cacheWrite5m: number; cacheWrite1h: number };
}

/** 목록(모델 목록 응답)이 준 가격 — 입력·출력만 */
export interface AgentChatListedPrice {
  input: number;
  output: number;
}

/** 캐시 읽기 값을 모를 때 입력 값에 곱하는 배수 */
const CACHE_READ_RATIO = 0.1;
/** 캐시 쓰기 배수(5분 = 1.25배, 1시간 = 2배) */
const CACHE_WRITE_5M_RATIO = 1.25;
const CACHE_WRITE_1H_RATIO = 2;

interface BuiltinPrice {
  input: number;
  output: number;
  cacheRead?: number;
  /** 긴 문맥 구간(입력이 above 토큰을 넘는 호출 전체에 적용) */
  long?: { above: number; input: number; output: number; cacheRead: number };
}

/** 내장 가격표. cacheRead 가 없으면 입력의 0.1배. 쓰기는 늘 배수로 계산한다. */
const BUILTIN: Record<string, BuiltinPrice> = {
  'claude-opus-5-5': { input: 4, output: 20, cacheRead: 0.2 },
  'claude-sonnet-5-5': { input: 2, output: 10, cacheRead: 0.1 },
  'claude-fable-5-2': { input: 8, output: 40, cacheRead: 0.2 },
  // 10만 토큰 이하 구간의 값(초과 구간 0.50 / 2.50 은 반영하지 않는다)
  'claude-haiku-5-5': { input: 0.1, output: 0.5 },
  // OpenAI(2026-12 가격 문서). 캐시 쓰기는 입력의 1.25배(30분 보관)라 위 배수와 같다.
  'gpt-6.3-astra': {
    input: 8,
    output: 40,
    cacheRead: 0.4,
    long: { above: 272_000, input: 16, output: 60, cacheRead: 0.8 },
  },
  'gpt-6.2-sol': { input: 2, output: 10, cacheRead: 0.1 },
  'gpt-6.1-terra': { input: 1, output: 5, cacheRead: 0.05 },
  'gpt-6-luna': { input: 0.1, output: 0.5, cacheRead: 0.01 },
  'gpt-5.5': { input: 5, output: 30, cacheRead: 0.5 },
  'gpt-5.4': { input: 2.5, output: 15, cacheRead: 0.25 },
  'gpt-5.4-mini': { input: 0.75, output: 4.5, cacheRead: 0.075 },
  // Gemini(2026-12 가격 문서). 캐시는 자동이고 쓰는 값이 따로 없다(사용량에 캐시 쓰기가 오지 않는다).
  'gemini-4-carbon': { input: 4, output: 20, cacheRead: 0.2 },
  'gemini-4-neon': { input: 3, output: 15, cacheRead: 0.15 },
  'gemini-4-hydrogen': { input: 1.5, output: 7.5, cacheRead: 0.075 },
  // 2027-01-01 부터 두 배로 오른다고 적혀 있다 — 그때 고친다
  'gemini-3.8-flash': { input: 0.75, output: 3.75, cacheRead: 0.075 },
};

/** 긴 이름부터 본다(`gpt-5.4-mini` 가 `gpt-5.4` 에 먼저 걸리지 않게) */
const BUILTIN_KEYS: readonly string[] = Object.keys(BUILTIN).sort((a, b) => b.length - a.length);

/** 모델 id 로 내장 가격을 찾는다 — 날짜 접미사(`claude-opus-5-5-2026…`)·앞의 경로(`anthropic/…`)를 견딘다. */
function builtinPrice(model: string): BuiltinPrice | null {
  const id = model.trim().toLowerCase().split('/').pop() ?? '';
  if (!id) return null;
  for (const key of BUILTIN_KEYS) {
    if (id === key || id.startsWith(`${key}-`) || id.startsWith(`${key}@`)) return BUILTIN[key];
  }
  return null;
}

function valid(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0;
}

/**
 * 쓸 가격 — 칸마다 직접 입력 > 목록이 준 가격 > 내장 표. 입력·출력 둘 다 알아야 계산한다(아니면 null).
 * 캐시 읽기: 직접 입력 > (입력 값이 내장 표에서 왔으면) 내장 값 > 입력의 0.1배.
 * 캐시 쓰기: 직접 입력이 있으면 그 값(5분·1시간 같게), 없으면 입력의 1.25배·2배.
 */
export function resolveAgentChatPrice(
  model: string,
  override?: Partial<AgentChatPriceOverride> | null,
  listed?: AgentChatListedPrice | null,
): AgentChatPrice | null {
  const o = override ?? {};
  const builtin = builtinPrice(model || '');
  let input: number | undefined;
  let inputFromBuiltin = false;
  if (valid(o.input)) input = o.input;
  else if (listed && valid(listed.input)) input = listed.input;
  else if (builtin) {
    input = builtin.input;
    inputFromBuiltin = true;
  }
  const outputFromBuiltin = !valid(o.output) && !(listed && valid(listed.output)) && !!builtin;
  const output = valid(o.output) ? o.output : listed && valid(listed.output) ? listed.output : builtin?.output;
  if (input === undefined || output === undefined) return null;
  const cacheRead = valid(o.cacheRead)
    ? o.cacheRead
    : inputFromBuiltin && builtin?.cacheRead !== undefined
      ? builtin.cacheRead
      : input * CACHE_READ_RATIO;
  const write = valid(o.cacheWrite) ? o.cacheWrite : null;
  // 긴 문맥 구간은 입력·출력이 둘 다 내장 표의 값일 때만(캐시 값을 직접 입력했으면 그 값을 구간에서도 쓴다)
  const tier = inputFromBuiltin && outputFromBuiltin ? builtin?.long : undefined;
  return {
    input,
    output,
    cacheRead,
    cacheWrite5m: write ?? input * CACHE_WRITE_5M_RATIO,
    cacheWrite1h: write ?? input * CACHE_WRITE_1H_RATIO,
    ...(tier
      ? {
          long: {
            above: tier.above,
            input: tier.input,
            output: tier.output,
            cacheRead: valid(o.cacheRead) ? o.cacheRead : tier.cacheRead,
            cacheWrite5m: write ?? tier.input * CACHE_WRITE_5M_RATIO,
            cacheWrite1h: write ?? tier.input * CACHE_WRITE_1H_RATIO,
          },
        }
      : {}),
  };
}

export interface AgentChatCost {
  total: number;
  /** 새 입력(캐시 몫 제외) */
  input: number;
  cacheRead: number;
  /** 캐시 쓰기(5분 + 1시간) */
  cacheWrite: number;
  output: number;
}

/**
 * 사용량 × 가격(달러). TurnUsage 의 inputTokens 는 모든 형식에서 「캐시 몫을 뺀 새 입력」이다.
 * 호출 한 번의 사용량을 넣는다 — 긴 문맥 구간(price.long)은 그 호출의 입력 합으로 가린다.
 */
export function estimateAgentChatCost(usage: TurnUsage, price: AgentChatPrice): AgentChatCost {
  const n = (v: number | undefined) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);
  const per = 1_000_000;
  const write = n(usage.cacheWriteTokens);
  const write1h = Math.min(write, n(usage.cacheWrite1hTokens));
  const callInput = n(usage.inputTokens) + n(usage.cacheReadTokens) + write;
  const p = price.long && callInput > price.long.above ? price.long : price;
  const input = (n(usage.inputTokens) * p.input) / per;
  const cacheRead = (n(usage.cacheReadTokens) * p.cacheRead) / per;
  const cacheWrite = ((write - write1h) * p.cacheWrite5m + write1h * p.cacheWrite1h) / per;
  const output = (n(usage.outputTokens) * p.output) / per;
  return { total: input + cacheRead + cacheWrite + output, input, cacheRead, cacheWrite, output };
}

/**
 * 표기: 0 → `$0.00`, 0.0001 미만(0 초과) → `<$0.0001`, 1 미만 → 넷째 자리(`$0.0123`), 1 이상 → 둘째 자리(`$1.23`).
 * 음수·숫자 아님은 `$0.00`.
 */
export function formatAgentChatCost(dollars: number): string {
  if (!Number.isFinite(dollars) || dollars <= 0) return '$0.00';
  if (dollars < 0.0001) return '<$0.0001';
  if (dollars < 1) return `$${dollars.toFixed(4)}`;
  return `$${dollars.toFixed(2)}`;
}
