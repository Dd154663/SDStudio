// 상단 막대(TobBar)가 마지막으로 받은 Anlas 잔액 — 값과 받은 시각만 메모리에 둔다(묶음 4 — 에이전트 project_overview 의 account 칸).
//
// 왜 따로 두나: 잔액은 TobBar 의 화면 상태(useState)에만 있어 다른 곳에서 읽을 길이 없다. 에이전트가 잔액을 보려고 NovelAI 에
// 새로 묻지 않도록(자동화 요청을 늘리지 않음) 화면이 이미 받은 값을 그대로 옮겨 둔다. 표시용이며 과금 허가의 근거가 아니다.
// 로그아웃·계정 전환이면 지운다(다른 계정의 값을 보여 주지 않게). 저장하지 않는다.

export interface AnlasBalanceSnapshot {
  value: number;
  /** 받은 시각(ms) */
  at: number;
}

let last: AnlasBalanceSnapshot | null = null;

/** 화면이 잔액을 받았을 때. 숫자가 아니면 무시한다. */
export function rememberAnlasBalance(value: unknown, now: number = Date.now()): void {
  if (typeof value !== 'number' || !Number.isFinite(value)) return;
  last = { value, at: now };
}

/** 로그아웃·계정 전환 때. */
export function forgetAnlasBalance(): void {
  last = null;
}

/** 마지막으로 받은 잔액(없으면 null). 새 객체를 돌려준다. */
export function lastAnlasBalance(): AnlasBalanceSnapshot | null {
  return last ? { value: last.value, at: last.at } : null;
}
