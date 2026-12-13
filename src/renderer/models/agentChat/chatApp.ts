// 앱 안 대화 — 실제 앱에 붙인 대화 한 개와 임시 대화 창의 열림 상태(창 하나에 하나).
// 대화 창은 임시 자리다(숨김 스위치 뒤). 대화상자 스택(appState.dialogs)에 올리지 않는다 —
// 올리면 에이전트의 확인 창이 늘 「다른 창이 떠 있음」으로 막힌다.

import { makeAutoObservable } from 'mobx';
import { backend } from '..';
import { appState } from '../AppService';
import { onAgentApplied } from '../agentActivityApp';
import { flushSceneFieldEdit } from '../sceneFieldUndo';
import type { Session } from '../types';
import { undoService } from '../undoService';
import type { AgentToolResult } from '../agent/agentEndpoint';
import type { AgentChatProfile, AgentChatState } from '../../../shared/agentChat';
import { AgentChatSession } from './chatSession';
import { buildTurnRequest, parseTurnResponse, userTextMessage } from './providers';
import { buildInAppSystemPrompt } from './systemPrompt';
import { createInAppToolRunner, inAppToolDefs, InAppToolRunner } from './toolRunner';

export function activeAgentChatProfile(state: AgentChatState | null): AgentChatProfile | null {
  if (!state || !state.activeId) return null;
  return state.profiles.find((p) => p.id === state.activeId) ?? null;
}

let runner: InAppToolRunner | null = null;

export const agentChatSession = new AgentChatSession({
  activeProfile: async () => activeAgentChatProfile(await backend.agentChatState()),
  transport: (req, onChunk) => backend.agentChatRequest(req, onChunk),
  cancelTransport: (requestId) => backend.agentChatCancel(requestId),
  runTool: (name, args, signal): Promise<AgentToolResult> => {
    if (!runner) runner = createInAppToolRunner();
    return runner(name, args, signal);
  },
  tools: () => inAppToolDefs(),
  // 지시문(추가 지시·고친 안내문)은 턴마다 지금 설정을 읽는다 — 읽지 못하면 기본 안내문
  system: async () => {
    let state: AgentChatState | null = null;
    try {
      state = await backend.agentChatState();
    } catch {
      state = null;
    }
    return buildInAppSystemPrompt(state?.instructions);
  },
  store: {
    list: () => backend.agentChatConversationList(),
    load: (id) => backend.agentChatConversationLoad(id),
    save: (input) => backend.agentChatConversationSave(input),
    remove: (id) => backend.agentChatConversationDelete(id),
  },
  undo: {
    subscribe: (listener) => onAgentApplied(listener),
    reader: undoService,
    curSession: () => appState.curSession,
    flushEdit: () => {
      flushSceneFieldEdit();
    },
    undo: (session) => undoService.undo(session as Session | undefined),
    touch: () => undoService.version,
  },
});

class AgentChatWindowState {
  open = false;
  minimized = false;

  constructor() {
    makeAutoObservable(this);
  }

  show(): void {
    this.open = true;
    this.minimized = false;
    // 저장된 대화 목록을 읽어 둔다(저장 기능이 없으면 null 로 남아 「목록」 버튼이 보이지 않는다)
    void agentChatSession.refreshConversations();
  }

  close(): void {
    this.open = false;
  }

  setMinimized(value: boolean): void {
    this.minimized = value;
  }
}

export const agentChatWindow = new AgentChatWindowState();

export type AgentChatPingResult = { ok: true; text: string } | { ok: false; message: string };

/**
 * 연결 확인 — 도구 없이 짧은 글 하나를 보내 답이 오는지 본다(토큰을 조금 쓴다).
 * 키·주소는 다리가 붙이므로 여기서는 프로필 id 만 넘긴다.
 */
export async function pingAgentChatProfile(profile: AgentChatProfile): Promise<AgentChatPingResult> {
  const { headers, body } = buildTurnRequest(profile.provider, {
    model: profile.model,
    system: '',
    messages: [userTextMessage(profile.provider, 'Reply with the single word: ok')],
    tools: [],
    // 추론이 기본으로 켜진 모델은 추론에 토큰을 먼저 쓴다 — 답 한 낱말이 나올 만큼은 준다
    tuning: { maxTokens: 512 },
  });
  const res = await backend.agentChatRequest({
    requestId: `ping-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    profileId: profile.id,
    headers,
    body,
    timeoutMs: 60_000,
  });
  if (!res.ok) return { ok: false, message: res.message };
  try {
    const parsed = parseTurnResponse(profile.provider, res.status, res.body);
    return { ok: true, text: parsed.text.trim().slice(0, 80) };
  } catch (e: any) {
    return { ok: false, message: e?.message || String(e) };
  }
}
