// AI 에이전트 앱 안 대화 — main.ts 가 부르는 한 줄짜리 진입점. electron 실물(safeStorage·net.fetch·userData)을 붙인다.
// 키 보관 파일은 userData/agent-chat.json, 대화는 userData/agent-chat-conversations/<id>.json, 대화에 붙인 이미지의 원본은
// userData/agent-chat-attachments/<id>/(모두 데이터 루트 밖).
// 기능을 꺼 두면(끄는 스위치) 파일을 건드리지 않는다.

import path from 'path';
import { randomBytes } from 'crypto';
import { promises as fs } from 'fs';
import { app, net, safeStorage } from 'electron';
import type { IpcMain } from 'electron';
import log from 'electron-log';
import { writeAgentFileAtomic } from '../agent/connectionStore';
import { AGENT_CHAT_ATTACHMENT_DIR, AGENT_CHAT_CONVERSATION_DIR } from '../../shared/agentChat';
import { AGENT_CHAT_FILE } from './profileStore';
import type { AgentChatAttachmentIo } from './attachmentStore';
import type { AgentChatConversationIo } from './conversationStore';
import { registerAgentChatIpc, AgentChatHandle } from './ipc';
import type { FetchLike } from './transport';

function pickFetch(): FetchLike {
  const netFetch = (net as any)?.fetch;
  if (typeof netFetch === 'function') return netFetch.bind(net) as FetchLike;
  return globalThis.fetch.bind(globalThis) as FetchLike;
}

async function readOrNull(file: string): Promise<string | null> {
  try {
    return await fs.readFile(file, 'utf-8');
  } catch (e: any) {
    if (e?.code === 'ENOENT') return null;
    throw e;
  }
}

/** 대화 폴더 io — 쓰기는 writeAgentFileAtomic(폴더를 만들고 tmp → rename). */
export const agentChatConversationIo: AgentChatConversationIo = {
  readDir: async (dir) => {
    try {
      return await fs.readdir(dir);
    } catch (e: any) {
      if (e?.code === 'ENOENT') return [];
      throw e;
    }
  },
  readHead: async (file, bytes) => {
    let handle: Awaited<ReturnType<typeof fs.open>>;
    try {
      handle = await fs.open(file, 'r');
    } catch (e: any) {
      if (e?.code === 'ENOENT') return null;
      throw e;
    }
    try {
      const buf = new Uint8Array(bytes);
      const { bytesRead } = await handle.read(buf, 0, bytes, 0);
      return Buffer.from(buf.buffer, buf.byteOffset, bytesRead).toString('utf-8');
    } finally {
      await handle.close();
    }
  },
  read: readOrNull,
  write: (file, text) => writeAgentFileAtomic(file, text),
  remove: (file) => fs.rm(file, { force: true }),
};

/** 붙인 이미지 폴더 io — 쓰기는 폴더를 만들고 tmp → rename. */
export const agentChatAttachmentIo: AgentChatAttachmentIo = {
  readDir: agentChatConversationIo.readDir,
  read: async (file) => {
    try {
      const buf = await fs.readFile(file);
      return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    } catch (e: any) {
      if (e?.code === 'ENOENT') return null;
      throw e;
    }
  },
  write: async (file, bytes) => {
    const dir = path.dirname(file);
    await fs.mkdir(dir, { recursive: true });
    const tmp = path.join(dir, `${path.basename(file)}.${randomBytes(6).toString('hex')}.tmp`);
    await fs.writeFile(tmp, bytes, { mode: 0o600 });
    try {
      await fs.rename(tmp, file);
    } catch (e) {
      await fs.rm(tmp, { force: true }).catch(() => {});
      throw e;
    }
  },
  copy: async (from, to) => {
    await fs.mkdir(path.dirname(to), { recursive: true });
    await fs.copyFile(from, to);
  },
  remove: (file) => fs.rm(file, { force: true }),
  removeDir: (dir) => fs.rm(dir, { recursive: true, force: true }),
};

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
      read: readOrNull,
      write: (file, text) => writeAgentFileAtomic(file, text),
    },
    conversationDir: () => path.join(app.getPath('userData'), AGENT_CHAT_CONVERSATION_DIR),
    conversationIo: agentChatConversationIo,
    attachmentDir: () => path.join(app.getPath('userData'), AGENT_CHAT_ATTACHMENT_DIR),
    attachmentIo: agentChatAttachmentIo,
    log,
  });
}
