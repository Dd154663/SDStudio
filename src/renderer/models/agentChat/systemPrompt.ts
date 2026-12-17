// 앱 안 대화 — 시스템 프롬프트. MCP 접속점의 안내문(단일 출처)에 앱 안 대화용 한 단락을 덧붙인다.
//
// 지시문 편집(2026-12-13 사용자 결정):
// · 기본 = 「추가 지시」(extra) — 안내문은 그대로 두고 그 뒤에 붙인다.
// · 고급 = 안내문 전체를 고친 글(custom) — 있으면 기본 안내문 대신 쓴다. 「기본값으로 초기화」 = custom 을 비운다.
// 권한 판정은 코드가 한다(agentPermission) — 안내문을 어떻게 고쳐도 권한 모드가 풀리지 않는다.
// 안내문이나 도구가 대화 도중에 바뀌면 Claude 의 추론 블록이 무효가 된다 — 그 판정에 쓰는 지문이 agentChatPromptMark 다(chatSession).

import { AGENT_SERVER_INSTRUCTIONS } from '../../../main/agent/mcpProtocol';
import type { AgentChatInstructions } from '../../../shared/agentChat';
import type { AgentPlatform } from '../agent/agentActions';
import type { ToolDef } from './providers';

/** 앱 안 대화용 덧붙임(400자 이내 — 테스트가 지킨다). */
export const IN_APP_CHAT_ADDENDUM =
  'In-app chat: you are running inside SDStudio\'s own chat window, and the tools act on the project open in this window. ' +
  'In 「편집 허용」 mode, deletion is not refused: SDStudio asks the user to confirm it instead. ' +
  'If the user declines, do not try it again. Reply in the user\'s language.';

/** 추가 지시 앞에 붙는 머리(모델이 사용자가 쓴 지시임을 알게) */
export const IN_APP_EXTRA_INSTRUCTIONS_HEAD = 'Additional instructions from the user:';

/**
 * Android 에서 사실이 아닌 두 구절만 바꾼다(앱 안 대화 전용 — MCP 안내문은 PC 에만 나가므로 그대로).
 * 「데스크톱 앱」, image_attach 의 「PC 파일」(Android 는 바깥 파일 경로를 읽지 못한다 — readExternalImage = unsupported).
 * 원문이 바뀌어 구절을 못 찾으면 그 구절은 그대로 둔다. 바꾼 글은 원문보다 길지 않게(안내문 4,000자 상한).
 */
const ANDROID_PHRASES: ReadonlyArray<readonly [string, string]> = [
  ['SDStudio: desktop NovelAI image generation app.', 'SDStudio: Android NovelAI image generation app.'],
  ['image_attach (PC or generated images:', 'image_attach (generated images:'],
];

/** 플랫폼에 맞춘 공통 안내문 */
export function inAppServerInstructions(platform: AgentPlatform = 'desktop'): string {
  if (platform !== 'android') return AGENT_SERVER_INSTRUCTIONS;
  return ANDROID_PHRASES.reduce((text, [from, to]) => text.replace(from, to), AGENT_SERVER_INSTRUCTIONS);
}

/** 기본 안내문(고급 편집의 처음 값·「기본값으로 초기화」가 돌아가는 글). platform 은 지금 플랫폼(toolRunner currentAgentPlatform)을 넘긴다. */
export function defaultInAppSystemPrompt(platform: AgentPlatform = 'desktop'): string {
  return `${inAppServerInstructions(platform)}\n\n${IN_APP_CHAT_ADDENDUM}`;
}

export function buildInAppSystemPrompt(
  instructions?: Pick<AgentChatInstructions, 'extra' | 'custom'> | null,
  platform: AgentPlatform = 'desktop',
): string {
  const custom = typeof instructions?.custom === 'string' && instructions.custom.trim() ? instructions.custom : null;
  const base = custom ?? defaultInAppSystemPrompt(platform);
  const extra = typeof instructions?.extra === 'string' ? instructions.extra.trim() : '';
  return extra ? `${base}\n\n${IN_APP_EXTRA_INSTRUCTIONS_HEAD}\n${extra}` : base;
}

/** 글의 짧은 지문(FNV-1a 32비트 두 개 — 보안용이 아니라 「같은 글인가」만 본다). */
export function agentChatTextMark(text: string): string {
  let a = 0x811c9dc5;
  let b = 0x01000193;
  for (let i = 0; i < text.length; i += 1) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193) >>> 0;
    b = Math.imul(b ^ (c + i), 0x85ebca6b) >>> 0;
  }
  return `${a.toString(16).padStart(8, '0')}${b.toString(16).padStart(8, '0')}:${text.length}`;
}

/** 기본 안내문의 지문 — 고친 안내문을 저장할 때 함께 적어 두고, 앱 업데이트로 기본이 바뀌었는지 견준다. */
export function defaultInAppSystemPromptMark(platform: AgentPlatform = 'desktop'): string {
  return agentChatTextMark(defaultInAppSystemPrompt(platform));
}

/** 대화가 묶이는 「안내문 + 도구 정의」의 지문. 이 값이 달라지면 Claude 의 앞선 추론 블록은 쓸 수 없다. */
export function agentChatPromptMark(system: string, tools: readonly ToolDef[]): string {
  return agentChatTextMark(`${system}\u0000${JSON.stringify(tools)}`);
}
