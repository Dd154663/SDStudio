// AI 에이전트 앱 안 대화 — IPC 등록. handle 채널은 AGENT_CHAT_CHANNEL 의 일곱 개뿐이다(키를 돌려주는 채널은 없다).
// streamChunk 는 main → 렌더러 송신 전용(요청을 보낸 창의 webContents 에만, 파괴됐으면 보내지 않음).
//
// 숨김 스위치가 없으면: 파일을 읽지도 쓰지도 않고, state·saveProfile·deleteProfile·setActive 는 null,
// request·models 는 unavailable, cancel 은 아무것도 하지 않는다.

import type { IpcMain } from 'electron';
import { AGENT_CHAT_CHANNEL, AgentChatResponse } from '../../shared/agentChat';
import { isAgentPreviewEnabled } from '../../shared/agentPreview';
import { AgentChatService, AgentChatServiceDeps } from './service';
import { AGENT_CHAT_TEXT, AgentChatEmit } from './transport';

export interface AgentChatIpcDeps extends AgentChatServiceDeps {
  ipcMain: Pick<IpcMain, 'handle'>;
  env: Record<string, string | undefined>;
}

export interface AgentChatHandle {
  available: boolean;
  service: AgentChatService | null;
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
    return { available: false, service: null };
  }

  const service = new AgentChatService(deps);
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
  return { available: true, service };
}
