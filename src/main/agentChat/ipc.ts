// AI 에이전트 앱 안 대화 — IPC 등록. handle 채널은 AGENT_CHAT_CHANNEL 의 열두 개뿐이다(키를 돌려주는 채널은 없다).
// streamChunk 는 main → 렌더러 송신 전용(요청을 보낸 창의 webContents 에만, 파괴됐으면 보내지 않음).
//
// 숨김 스위치가 없으면: 파일을 읽지도 쓰지도 않고, state·saveProfile·deleteProfile·setActive·saveInstructions·
// conversationList·conversationLoad·conversationDelete 는 null, request·models·conversationSave 는 unavailable,
// cancel 은 아무것도 하지 않는다.

import type { IpcMain } from 'electron';
import { AGENT_CHAT_CHANNEL, AgentChatConversationSaveResult, AgentChatResponse } from '../../shared/agentChat';
import { isAgentPreviewEnabled } from '../../shared/agentPreview';
import { AgentChatService, AgentChatServiceDeps } from './service';
import { AGENT_CHAT_CONVERSATION_TEXT, AgentChatConversationIo, AgentChatConversationStore } from './conversationStore';
import { AGENT_CHAT_TEXT, AgentChatEmit } from './transport';

export interface AgentChatIpcDeps extends AgentChatServiceDeps {
  ipcMain: Pick<IpcMain, 'handle'>;
  env: Record<string, string | undefined>;
  /** 대화 저장 폴더(userData/agent-chat-conversations) */
  conversationDir: () => string;
  conversationIo: AgentChatConversationIo;
}

export interface AgentChatHandle {
  available: boolean;
  service: AgentChatService | null;
  conversations: AgentChatConversationStore | null;
}

interface SenderLike {
  id: number;
  once?: (ev: string, fn: () => void) => void;
  send?: (channel: string, ...args: unknown[]) => void;
  isDestroyed?: () => boolean;
}

function senderOf(event: any): SenderLike | null {
  const wc = event?.sender;
  return wc && typeof wc.id === 'number' ? wc : null;
}

/** 스트리밍 조각을 그 창에만 보낸다. 창이 이미 파괴됐으면 보내지 않는다. */
function emitTo(wc: SenderLike | null): AgentChatEmit | undefined {
  if (!wc || typeof wc.send !== 'function') return undefined;
  return (chunk) => {
    if (wc.isDestroyed?.()) return;
    wc.send!(AGENT_CHAT_CHANNEL.streamChunk, chunk);
  };
}

const unavailable = async (): Promise<AgentChatResponse> => ({
  ok: false,
  reason: 'unavailable',
  message: AGENT_CHAT_TEXT.unavailable,
});

const conversationUnavailable = async (): Promise<AgentChatConversationSaveResult> => ({
  ok: false,
  reason: 'unavailable',
  message: AGENT_CHAT_CONVERSATION_TEXT.unavailable,
});

export function registerAgentChatIpc(deps: AgentChatIpcDeps): AgentChatHandle {
  const { ipcMain } = deps;

  if (!isAgentPreviewEnabled(deps.env)) {
    ipcMain.handle(AGENT_CHAT_CHANNEL.state, async () => null);
    ipcMain.handle(AGENT_CHAT_CHANNEL.saveProfile, async () => null);
    ipcMain.handle(AGENT_CHAT_CHANNEL.deleteProfile, async () => null);
    ipcMain.handle(AGENT_CHAT_CHANNEL.setActive, async () => null);
    ipcMain.handle(AGENT_CHAT_CHANNEL.request, unavailable);
    ipcMain.handle(AGENT_CHAT_CHANNEL.cancel, async () => undefined);
    ipcMain.handle(AGENT_CHAT_CHANNEL.models, unavailable);
    ipcMain.handle(AGENT_CHAT_CHANNEL.saveInstructions, async () => null);
    ipcMain.handle(AGENT_CHAT_CHANNEL.conversationList, async () => null);
    ipcMain.handle(AGENT_CHAT_CHANNEL.conversationLoad, async () => null);
    ipcMain.handle(AGENT_CHAT_CHANNEL.conversationSave, conversationUnavailable);
    ipcMain.handle(AGENT_CHAT_CHANNEL.conversationDelete, async () => null);
    return { available: false, service: null, conversations: null };
  }

  const service = new AgentChatService(deps);
  const conversations = new AgentChatConversationStore({
    dir: deps.conversationDir,
    io: deps.conversationIo,
    log: deps.log,
    now: deps.now,
  });
  // 창이 닫히면 그 창의 진행 중 요청을 취소한다(창마다 한 번만 건다).
  const watched = new Set<number>();
  const watch = (wc: SenderLike | null) => {
    if (!wc || watched.has(wc.id)) return;
    watched.add(wc.id);
    const id = wc.id;
    wc.once?.('destroyed', () => {
      watched.delete(id);
      service.cancelOwner(id);
    });
  };

  ipcMain.handle(AGENT_CHAT_CHANNEL.state, () => service.state());
  ipcMain.handle(AGENT_CHAT_CHANNEL.saveProfile, (_event: any, input: unknown) => service.saveProfile(input));
  ipcMain.handle(AGENT_CHAT_CHANNEL.deleteProfile, (_event: any, id: unknown) => service.deleteProfile(id));
  ipcMain.handle(AGENT_CHAT_CHANNEL.setActive, (_event: any, id: unknown) => service.setActive(id));
  ipcMain.handle(AGENT_CHAT_CHANNEL.request, (event: any, req: unknown) => {
    const wc = senderOf(event);
    watch(wc);
    return service.request(req, wc ? wc.id : null, emitTo(wc));
  });
  ipcMain.handle(AGENT_CHAT_CHANNEL.cancel, async (event: any, requestId: unknown) => {
    const wc = senderOf(event);
    service.cancel(requestId, wc ? wc.id : null);
  });
  ipcMain.handle(AGENT_CHAT_CHANNEL.models, (event: any, req: unknown) => {
    const wc = senderOf(event);
    watch(wc);
    return service.models(req, wc ? wc.id : null);
  });
  ipcMain.handle(AGENT_CHAT_CHANNEL.saveInstructions, (_event: any, input: unknown) => service.saveInstructions(input));
  ipcMain.handle(AGENT_CHAT_CHANNEL.conversationList, () => conversations.list());
  ipcMain.handle(AGENT_CHAT_CHANNEL.conversationLoad, (_event: any, id: unknown) => conversations.load(id));
  ipcMain.handle(AGENT_CHAT_CHANNEL.conversationSave, (_event: any, input: unknown) => conversations.save(input));
  ipcMain.handle(AGENT_CHAT_CHANNEL.conversationDelete, (_event: any, id: unknown) => conversations.delete(id));
  return { available: true, service, conversations };
}
