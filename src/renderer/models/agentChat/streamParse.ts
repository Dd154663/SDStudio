// 앱 안 대화 — 스트리밍(SSE) 응답 해석의 창구. 전송 다리가 받은 글 조각을 그대로 넘기면(feed) 형식별 해석기가
// 이벤트로 풀어 모으고, 끝나면(finish) 비스트리밍 parseTurnResponse 와 같은 모양의 결과를 돌려준다.
// 형식별 해석기는 formats/ 에 있다(결과를 만드는 마지막 단계는 비스트리밍과 같은 함수를 쓴다).

import type { AgentChatProviderKind } from '../../../shared/agentChat';
import { chatFormat } from './providers';
import type { TurnStreamParser } from './formats/types';

export type { TurnStreamParser } from './formats/types';

/**
 * 스트림 해석기. onDelta = 답 글 조각(화면에 흘려 보여 줄 용도 — thinking 은 넘기지 않는다).
 * onDelta 가 던져도 해석은 계속한다.
 */
export function createTurnStreamParser(
  provider: AgentChatProviderKind,
  onDelta?: (text: string) => void,
): TurnStreamParser {
  const safe = (t: string) => {
    try {
      onDelta?.(t);
    } catch {
      // 화면 쪽 오류가 해석을 멈추지 않게
    }
  };
  return chatFormat(provider).createStreamParser(safe);
}
