// 앱 안 대화 — 시스템 프롬프트. MCP 접속점의 안내문(단일 출처)에 앱 안 대화용 한 단락을 덧붙인다.

import { AGENT_SERVER_INSTRUCTIONS } from '../../../main/agent/mcpProtocol';

/** 앱 안 대화용 덧붙임(400자 이내 — 테스트가 지킨다). */
export const IN_APP_CHAT_ADDENDUM =
  'In-app chat: you are running inside SDStudio\'s own chat window, and the tools act on the project open in this window. ' +
  'In 「편집 허용」 mode, deletion is not refused: SDStudio asks the user to confirm it instead. ' +
  'If the user declines, do not try it again. Reply in the user\'s language.';

export function buildInAppSystemPrompt(): string {
  return `${AGENT_SERVER_INSTRUCTIONS}\n\n${IN_APP_CHAT_ADDENDUM}`;
}
