// AI 에이전트 앱 안 대화 — main.ts 가 부르는 한 줄짜리 진입점. electron 실물(safeStorage·net.fetch·userData)을 붙인다.
// 키 보관 파일은 userData/agent-chat.json(데이터 루트 밖). 숨김 스위치가 없으면 파일을 건드리지 않는다.

import path from 'path';
import { promises as fs } from 'fs';
import { app, net, safeStorage } from 'electron';
import type { IpcMain } from 'electron';
import log from 'electron-log';
import { writeAgentFileAtomic } from '../agent/connectionStore';
import { AGENT_CHAT_FILE } from './profileStore';
import { registerAgentChatIpc, AgentChatHandle } from './ipc';
import type { FetchLike } from './transport';

function pickFetch(): FetchLike {
  const netFetch = (net as any)?.fetch;
  if (typeof netFetch === 'function') return netFetch.bind(net) as FetchLike;
  return globalThis.fetch.bind(globalThis) as FetchLike;
}

export function setupAgentChat(opts: {
  ipcMain: Pick<IpcMain, 'handle'>;
  env: Record<string, string | undefined>;
}): AgentChatHandle {
  return registerAgentChatIpc({
    ipcMain: opts.ipcMain,
    env: opts.env,
    filePath: () => path.join(app.getPath('userData'), AGENT_CHAT_FILE),
    safeStorage,
    platform: process.platform,
    // 앱 준비 뒤(첫 요청 때) 고른다.
    fetch: (url, init) => pickFetch()(url, init),
    io: {
      read: async (file) => {
        try {
          return await fs.readFile(file, 'utf-8');
        } catch (e: any) {
          if (e?.code === 'ENOENT') return null;
          throw e;
        }
      },
      write: (file, text) => writeAgentFileAtomic(file, text),
    },
    log,
  });
}
