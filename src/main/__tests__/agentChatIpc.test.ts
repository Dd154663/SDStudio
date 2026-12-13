/**
 * @jest-environment node
 */
// 앱 안 대화 — IPC 등록(handle 채널 열다섯뿐, 스위치 없으면 「없음」, 키가 렌더러로 돌아가지 않음, 창 닫힘 취소).
import path from 'path';
import { readFileSync } from 'fs';
import { AGENT_CHAT_CHANNEL } from '../../shared/agentChat';
import { AGENT_PREVIEW_ENV } from '../../shared/agentPreview';
import { registerAgentChatIpc } from '../agentChat/ipc';
import type { SafeStorageLike } from '../agentChat/keyVault';

const KEY = 'sk-ant-api03-IPCSECRET-0123456789';

const safe: SafeStorageLike = {
  isEncryptionAvailable: () => true,
  encryptString: (p) => Buffer.from(`E:${Buffer.from(p, 'utf-8').toString('hex')}`, 'utf-8'),
  decryptString: (c) => Buffer.from(c.toString('utf-8').slice(2), 'hex').toString('utf-8'),
};

function setup(env: Record<string, string>, fetchImpl?: (url: string, init: RequestInit) => Promise<Response>) {
  const handlers = new Map<string, (...a: any[]) => any>();
  const files = new Map<string, string>();
  let reads = 0;
  let convCalls = 0;
  const conv = new Map<string, string>();
  let attCalls = 0;
  const att = new Map<string, Uint8Array>();
  const norm = (p: string) => p.replace(/\\/g, '/');
  const handle = registerAgentChatIpc({
    ipcMain: { handle: (ch: string, fn: any) => handlers.set(ch, fn) } as any,
    env,
    filePath: () => 'agent-chat.json',
    safeStorage: safe,
    platform: 'win32',
    fetch: fetchImpl ?? (async () => new Response('{}', { status: 200 })),
    io: {
      read: async (p) => {
        reads++;
        return files.get(p) ?? null;
      },
      write: async (p, t) => {
        files.set(p, t);
      },
    },
    log: { warn: () => {} },
    conversationDir: () => 'conv',
    conversationIo: {
      readDir: async () => {
        convCalls++;
        return Array.from(conv.keys()).map((p) => p.slice('conv/'.length));
      },
      readHead: async (p, n) => {
        convCalls++;
        return conv.get(p.replace(/\\/g, '/'))?.slice(0, n) ?? null;
      },
      read: async (p) => {
        convCalls++;
        return conv.get(p.replace(/\\/g, '/')) ?? null;
      },
      write: async (p, t) => {
        convCalls++;
        conv.set(p.replace(/\\/g, '/'), t);
      },
      remove: async (p) => {
        convCalls++;
        conv.delete(p.replace(/\\/g, '/'));
      },
    },
    attachmentDir: () => 'att',
    attachmentIo: {
      readDir: async (dir) => {
        attCalls++;
        const head = norm(dir) + '/';
        return Array.from(att.keys()).filter((p) => p.startsWith(head)).map((p) => p.slice(head.length));
      },
      read: async (p) => {
        attCalls++;
        return att.get(norm(p)) ?? null;
      },
      write: async (p, bytes) => {
        attCalls++;
        att.set(norm(p), bytes);
      },
      copy: async (from, to) => {
        attCalls++;
        att.set(norm(to), att.get(norm(from))!);
      },
      remove: async (p) => {
        attCalls++;
        att.delete(norm(p));
      },
      removeDir: async (dir) => {
        attCalls++;
        const head = norm(dir) + '/';
        for (const p of Array.from(att.keys())) if (p.startsWith(head)) att.delete(p);
      },
    },
  });
  const call = (ch: string, event: any = { sender: { id: 1 } }, ...args: any[]) => handlers.get(ch)!(event, ...args);
  return { handlers, files, handle, call, reads: () => reads, convCalls: () => convCalls, conv, att, attCalls: () => attCalls };
}

// handle 로 등록하는 채널(streamChunk 는 main → 렌더러 송신 전용이라 빠진다)
const CONV = {
  id: 'conv-0001',
  title: '제목',
  createdAt: 1,
  provider: 'anthropic',
  model: 'claude-opus-5-5',
  profileName: '내 Claude',
  payload: '{"messages":[]}',
};

const PNG_B64 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]).toString('base64');

const ALL = Object.values(AGENT_CHAT_CHANNEL)
  .filter((ch) => ch !== AGENT_CHAT_CHANNEL.streamChunk)
  .sort();

test('스위치 없음: 열다섯 채널이 null·unavailable·false·무동작, 파일을 읽지 않음', async () => {
  const s = setup({ [AGENT_PREVIEW_ENV]: '0' });
  expect(Array.from(s.handlers.keys()).sort()).toEqual(ALL);
  expect(await s.call(AGENT_CHAT_CHANNEL.state)).toBeNull();
  expect(await s.call(AGENT_CHAT_CHANNEL.saveProfile, undefined, { name: 'a' })).toBeNull();
  expect(await s.call(AGENT_CHAT_CHANNEL.deleteProfile, undefined, 'a')).toBeNull();
  expect(await s.call(AGENT_CHAT_CHANNEL.setActive, undefined, 'a')).toBeNull();
  expect(await s.call(AGENT_CHAT_CHANNEL.request, undefined, { requestId: 'r', profileId: 'a', body: '' })).toMatchObject({
    ok: false,
    reason: 'unavailable',
  });
  expect(await s.call(AGENT_CHAT_CHANNEL.cancel, undefined, 'r')).toBeUndefined();
  expect(
    await s.call(AGENT_CHAT_CHANNEL.models, undefined, {
      requestId: 'm',
      provider: 'anthropic',
      baseUrl: 'https://api.anthropic.com/v1',
    }),
  ).toMatchObject({ ok: false, reason: 'unavailable' });
  expect(await s.call(AGENT_CHAT_CHANNEL.saveInstructions, undefined, { extra: 'a' })).toBeNull();
  expect(await s.call(AGENT_CHAT_CHANNEL.conversationList)).toBeNull();
  expect(await s.call(AGENT_CHAT_CHANNEL.conversationLoad, undefined, 'conv-0001')).toBeNull();
  expect(await s.call(AGENT_CHAT_CHANNEL.conversationSave, undefined, CONV)).toEqual({
    ok: false,
    reason: 'unavailable',
    message: expect.any(String),
  });
  expect(await s.call(AGENT_CHAT_CHANNEL.conversationDelete, undefined, 'conv-0001')).toBeNull();
  expect(await s.call(AGENT_CHAT_CHANNEL.attachmentSave, undefined, { conversationId: 'conv-0001', index: 1, data: PNG_B64 })).toBe(false);
  expect(await s.call(AGENT_CHAT_CHANNEL.attachmentLoad, undefined, { conversationId: 'conv-0001', index: 1 })).toBeNull();
  expect(await s.call(AGENT_CHAT_CHANNEL.attachmentCopy, undefined, { from: 'conv-0001', to: 'conv-0002' })).toBe(false);
  expect(s.attCalls()).toBe(0);
  expect(s.reads()).toBe(0);
  expect(s.files.size).toBe(0);
  expect(s.convCalls()).toBe(0);
  expect(s.conv.size).toBe(0);
  expect(s.handle).toEqual({ available: false, service: null, conversations: null, attachments: null });
});

test('스위치 있음: 지시문·대화 채널이 서비스와 대화 저장소에 닿는다', async () => {
  const s = setup({ [AGENT_PREVIEW_ENV]: '1' });
  const st = await s.call(AGENT_CHAT_CHANNEL.saveInstructions, undefined, { extra: '추가 지시' });
  expect(st.instructions).toEqual({ extra: '추가 지시', custom: null, customBase: '' });
  expect(JSON.parse(s.files.get('agent-chat.json')!).instructions.extra).toBe('추가 지시');
  expect(await s.call(AGENT_CHAT_CHANNEL.saveInstructions, undefined, { extra: 3 })).toBeNull();
  expect(await s.call(AGENT_CHAT_CHANNEL.conversationList)).toEqual([]);
  const saved = await s.call(AGENT_CHAT_CHANNEL.conversationSave, undefined, CONV);
  expect(saved).toMatchObject({ ok: true, removed: [], list: [{ id: 'conv-0001', title: '제목' }] });
  expect((await s.call(AGENT_CHAT_CHANNEL.conversationLoad, undefined, 'conv-0001')).payload).toBe(CONV.payload);
  expect(await s.call(AGENT_CHAT_CHANNEL.conversationList)).toHaveLength(1);
  expect(await s.call(AGENT_CHAT_CHANNEL.conversationSave, undefined, { ...CONV, id: '../x' })).toMatchObject({
    ok: false,
    reason: 'invalid',
  });
  expect(await s.call(AGENT_CHAT_CHANNEL.conversationDelete, undefined, 'conv-0001')).toEqual([]);
  expect(s.conv.size).toBe(0);
});

test('스위치 있음: 핸들러는 AGENT_CHAT_CHANNEL 의 열다섯 개뿐', () => {
  const s = setup({ [AGENT_PREVIEW_ENV]: '1' });
  expect(Array.from(s.handlers.keys()).sort()).toEqual(ALL);
});

test('IPC 등록 파일은 AGENT_CHAT_CHANNEL 밖의 채널을 등록하지 않는다', () => {
  const src = readFileSync(path.join(__dirname, '..', 'agentChat', 'ipc.ts'), 'utf-8');
  const registered = Array.from(src.matchAll(/ipcMain\.handle\(\s*([^,\s]+)/g)).map((m) => m[1]);
  for (const name of registered) {
    expect(name).toMatch(
      /^AGENT_CHAT_CHANNEL\.(state|saveProfile|deleteProfile|setActive|request|cancel|models|saveInstructions|conversationList|conversationLoad|conversationSave|conversationDelete|attachmentSave|attachmentLoad|attachmentCopy)$/,
    );
  }
  expect(src).not.toMatch(/\.on\(\s*['"]/); // 다른 수신 채널 없음
});

test('상태·저장 결과 JSON 에 키도 암호문도 없다, 요청에는 키가 실린다', async () => {
  const seen: RequestInit[] = [];
  const s = setup({ [AGENT_PREVIEW_ENV]: '1' }, async (_u, init) => {
    seen.push(init);
    return new Response('{"done":true}', { status: 200 });
  });
  const saved = await s.call(AGENT_CHAT_CHANNEL.saveProfile, undefined, {
    name: 'c',
    provider: 'anthropic',
    baseUrl: 'https://api.anthropic.com/v1',
    model: 'claude-opus-5-5',
    apiKey: KEY,
  });
  const cipher = JSON.parse(s.files.get('agent-chat.json')!).profiles[0].key as string;
  expect(cipher).toBeTruthy();
  const outputs = [
    saved,
    await s.call(AGENT_CHAT_CHANNEL.state),
    await s.call(AGENT_CHAT_CHANNEL.setActive, undefined, saved.profileId),
  ];
  for (const out of outputs) {
    const json = JSON.stringify(out);
    expect(json).not.toContain(KEY);
    expect(json).not.toContain(cipher);
  }
  expect(saved.state.profiles[0].hasKey).toBe(true);
  const res = await s.call(AGENT_CHAT_CHANNEL.request, { sender: { id: 1 } }, {
    requestId: 'r',
    profileId: saved.profileId,
    body: '{}',
  });
  expect(res).toEqual({ ok: true, status: 200, body: '{"done":true}' });
  expect(JSON.stringify(res)).not.toContain(KEY);
  expect((seen[0].headers as Record<string, string>)['x-api-key']).toBe(KEY);
  const deleted = await s.call(AGENT_CHAT_CHANNEL.deleteProfile, undefined, saved.profileId);
  expect(deleted).toEqual({
    profiles: [],
    activeId: null,
    keyStorage: 'encrypted',
    instructions: { extra: '', custom: null, customBase: '' },
  });
});

test('요청을 보낸 창이 닫히면 그 창의 진행 중 요청을 취소', async () => {
  const s = setup({ [AGENT_PREVIEW_ENV]: '1' }, (_u, init) =>
    new Promise((_r, reject) => init.signal!.addEventListener('abort', () => reject(new Error('aborted')))),
  );
  const saved = await s.call(AGENT_CHAT_CHANNEL.saveProfile, undefined, {
    name: 'c',
    provider: 'openai-compatible',
    baseUrl: 'http://127.0.0.1:1/v1',
    model: 'm',
  });
  let onDestroyed: (() => void) | undefined;
  const sender = { id: 7, once: (ev: string, fn: () => void) => { if (ev === 'destroyed') onDestroyed = fn; } };
  const pending = s.call(AGENT_CHAT_CHANNEL.request, { sender }, { requestId: 'r', profileId: saved.profileId, body: '{}' });
  await new Promise((r) => setTimeout(r, 0));
  expect(onDestroyed).toBeDefined();
  onDestroyed!();
  expect(await pending).toMatchObject({ ok: false, reason: 'aborted' });
  // 다른 창이 보낸 취소는 무시
  const p2 = s.call(AGENT_CHAT_CHANNEL.request, { sender: { id: 8 } }, { requestId: 'q', profileId: saved.profileId, body: '{}' });
  await new Promise((r) => setTimeout(r, 0));
  await s.call(AGENT_CHAT_CHANNEL.cancel, { sender: { id: 9 } }, 'q');
  expect(s.handle.service!.transport.pendingCount).toBe(1);
  await s.call(AGENT_CHAT_CHANNEL.cancel, { sender: { id: 8 } }, 'q');
  expect(await p2).toMatchObject({ ok: false, reason: 'aborted' });
});

test('모델 목록: 등록된 키는 같은 종류·주소일 때만, 결과에 키가 없다', async () => {
  const seen: { url: string; init: RequestInit }[] = [];
  const s = setup({ [AGENT_PREVIEW_ENV]: '1' }, async (url, init) => {
    seen.push({ url, init });
    return new Response('{"data":[{"id":"claude-opus-5-5"}]}', { status: 200 });
  });
  const saved = await s.call(AGENT_CHAT_CHANNEL.saveProfile, undefined, {
    name: 'c',
    provider: 'anthropic',
    baseUrl: 'https://api.anthropic.com/v1',
    model: 'claude-opus-5-5',
    apiKey: KEY,
  });
  const same = await s.call(AGENT_CHAT_CHANNEL.models, undefined, {
    requestId: 'm1',
    provider: 'anthropic',
    baseUrl: 'https://api.anthropic.com/v1',
    profileId: saved.profileId,
  });
  expect(same).toEqual({ ok: true, status: 200, body: '{"data":[{"id":"claude-opus-5-5"}]}' });
  expect(JSON.stringify(same)).not.toContain(KEY);
  expect((seen[0].init.headers as Record<string, string>)['x-api-key']).toBe(KEY);
  await s.call(AGENT_CHAT_CHANNEL.models, undefined, {
    requestId: 'm2',
    provider: 'anthropic',
    baseUrl: 'https://elsewhere.example/v1',
    profileId: saved.profileId,
  });
  expect(seen[1].url).toBe('https://elsewhere.example/v1/models?limit=1000');
  expect(JSON.stringify(seen[1].init)).not.toContain(KEY);
});

describe('스트리밍 조각 송신', () => {
  const sseFetch = async () =>
    new Response('data: 1\n\ndata: 2\n\n', { status: 200, headers: { 'content-type': 'text/event-stream' } });

  async function saved(s: ReturnType<typeof setup>) {
    return s.call(AGENT_CHAT_CHANNEL.saveProfile, undefined, {
      name: 'c',
      provider: 'openai-compatible',
      baseUrl: 'http://127.0.0.1:1/v1',
      model: 'm',
    });
  }

  function sender(id: number, destroyed = false) {
    const sent: [string, any][] = [];
    return {
      sent,
      wc: {
        id,
        once: () => {},
        isDestroyed: () => destroyed,
        send: (ch: string, payload: any) => sent.push([ch, payload]),
      },
    };
  }

  test('요청을 보낸 창에만 streamChunk 로 보낸다', async () => {
    const s = setup({ [AGENT_PREVIEW_ENV]: '1' }, sseFetch);
    const { profileId } = await saved(s);
    const mine = sender(1);
    const other = sender(2);
    // 다른 창도 (스트리밍 아닌) 요청을 보낸다 — 조각은 받지 않아야 한다
    await s.call(AGENT_CHAT_CHANNEL.request, { sender: other.wc }, { requestId: 'o', profileId, body: '{}' });
    const res = await s.call(AGENT_CHAT_CHANNEL.request, { sender: mine.wc }, { requestId: 'r', profileId, body: '{}', stream: true });
    expect(res).toEqual({ ok: true, status: 200, body: '', streamed: true });
    expect(mine.sent.length).toBeGreaterThan(0);
    expect(mine.sent.every(([ch, p]) => ch === AGENT_CHAT_CHANNEL.streamChunk && p.requestId === 'r')).toBe(true);
    expect(mine.sent.map(([, p]) => p.text).join('')).toBe('data: 1\n\ndata: 2\n\n');
    expect(other.sent).toHaveLength(0);
  });

  test('창이 이미 파괴됐으면 보내지 않는다', async () => {
    const s = setup({ [AGENT_PREVIEW_ENV]: '1' }, sseFetch);
    const { profileId } = await saved(s);
    const gone = sender(3, true);
    const res = await s.call(AGENT_CHAT_CHANNEL.request, { sender: gone.wc }, { requestId: 'r', profileId, body: '{}', stream: true });
    expect(res).toMatchObject({ ok: true, streamed: true });
    expect(gone.sent).toHaveLength(0);
  });
});

test('스위치 있음: 붙인 이미지의 원본은 대화를 따라간다(보관·읽기·갈라낼 때 복사, 대화를 지우면 같이 지움)', async () => {
  const s = setup({ [AGENT_PREVIEW_ENV]: '1' });
  await s.call(AGENT_CHAT_CHANNEL.conversationSave, undefined, CONV);
  expect(await s.call(AGENT_CHAT_CHANNEL.attachmentSave, undefined, { conversationId: 'conv-0001', index: 1, data: PNG_B64 })).toBe(true);
  expect(Array.from(s.att.keys())).toEqual(['att/conv-0001/1.png']);
  expect(await s.call(AGENT_CHAT_CHANNEL.attachmentLoad, undefined, { conversationId: 'conv-0001', index: 1 })).toEqual({
    mimeType: 'image/png',
    data: PNG_B64,
  });
  expect(await s.call(AGENT_CHAT_CHANNEL.attachmentCopy, undefined, { from: 'conv-0001', to: 'conv-0002' })).toBe(true);
  expect(Array.from(s.att.keys()).sort()).toEqual(['att/conv-0001/1.png', 'att/conv-0002/1.png']);
  // 대화를 지우면 그 대화의 원본만 지운다
  expect(await s.call(AGENT_CHAT_CHANNEL.conversationDelete, undefined, 'conv-0001')).toEqual([]);
  expect(Array.from(s.att.keys())).toEqual(['att/conv-0002/1.png']);
  // 틀린 id 로는 아무것도 지우지 않는다
  expect(await s.call(AGENT_CHAT_CHANNEL.conversationDelete, undefined, '../conv-0002')).toBeNull();
  expect(Array.from(s.att.keys())).toEqual(['att/conv-0002/1.png']);
});
