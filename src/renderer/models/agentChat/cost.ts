// 앱 안 대화 — 예상 비용 계산(달러). 가격은 $ / 100만 토큰.
// 내장 표는 Claude 문서의 정가다. 프롬프트 10만 토큰 초과 구간의 다른 가격(Haiku 5.5 등)·배치 할인·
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

/** 내장 가격표. cacheRead 가 없으면 입력의 0.1배. 쓰기는 늘 배수로 계산한다. */
const BUILTIN: Record<string, { input: number; output: number; cacheRead?: number }> = {
  'claude-opus-5-5': { input: 4, output: 20, cacheRead: 0.2 },
  'claude-sonnet-5-5': { input: 2, output: 10, cacheRead: 0.1 },
  'claude-fable-5-2': { input: 8, output: 40, cacheRead: 0.2 },
  // 10만 토큰 이하 구간의 값(초과 구간 0.50 / 2.50 은 반영하지 않는다)
  'claude-haiku-5-5': { input: 0.1, output: 0.5 },
};

/** 모델 id 로 내장 가격을 찾는다 — 날짜 접미사(`claude-opus-5-5-2026…`)·앞의 경로(`anthropic/…`)를 견딘다. */
function builtinPrice(model: string): { input: number; output: number; cacheRead?: number } | null {
  const id = model.trim().toLowerCase().split('/').pop() ?? '';
  if (!id) return null;
  for (const [key, price] of Object.entries(BUILTIN)) {
    if (id === key || id.startsWith(`${key}-`) || id.startsWith(`${key}@`)) return price;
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
  const output = valid(o.output) ? o.output : listed && valid(listed.output) ? listed.output : builtin?.output;
  if (input === undefined || output === undefined) return null;
  const cacheRead = valid(o.cacheRead)
    ? o.cacheRead
    : inputFromBuiltin && builtin?.cacheRead !== undefined
      ? builtin.cacheRead
      : input * CACHE_READ_RATIO;
  const write = valid(o.cacheWrite) ? o.cacheWrite : null;
  return {
    input,
    output,
    cacheRead,
    cacheWrite5m: write ?? input * CACHE_WRITE_5M_RATIO,
    cacheWrite1h: write ?? input * CACHE_WRITE_1H_RATIO,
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

/** 사용량 × 가격(달러). TurnUsage 의 inputTokens 는 두 형식 모두 「캐시 몫을 뺀 새 입력」이다. */
export function estimateAgentChatCost(usage: TurnUsage, price: AgentChatPrice): AgentChatCost {
  const n = (v: number | undefined) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);
  const per = 1_000_000;
  const write = n(usage.cacheWriteTokens);
  const write1h = Math.min(write, n(usage.cacheWrite1hTokens));
  const input = (n(usage.inputTokens) * price.input) / per;
  const cacheRead = (n(usage.cacheReadTokens) * price.cacheRead) / per;
  const cacheWrite = ((write - write1h) * price.cacheWrite5m + write1h * price.cacheWrite1h) / per;
  const output = (n(usage.outputTokens) * price.output) / per;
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
