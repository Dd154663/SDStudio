// Android 앱 안 대화 다리 — 가짜 플러그인으로 키 경계·묶음 목록·저장 실패·대화 지우기의 첨부 정리만 본다.

import { Buffer } from 'buffer';
import { AndroidAgentChat, AgentChatPluginType } from '../androidAgentChat';

const SECRET = 'sk-test-secret-0001';

function fakePlugin() {
  let data: string | null = null;
  let keys: Record<string, boolean> = {};
  const files = new Map<string, string>();
  const saves: any[] = [];
  let failSave = false;
  const plugin: AgentChatPluginType = {
    status: async () => ({ available: true }),
    loadState: async () => ({ data, keys: { ...keys } }),
    saveState: async (o) => {
      saves.push(JSON.parse(JSON.stringify(o)));
      if (failSave) throw new Error('write failed');
      const next: Record<string, boolean> = {};
      for (const p of o.profiles) if (keys[p.id] || o.setKeys?.[p.id]) next[p.id] = true;
      for (const id of o.clearKeys ?? []) delete next[id];
      data = o.data;
      keys = next;
      return { keys: { ...next } };
    },
    request: async () => ({ ok: true, status: 200, body: '{}' }),
    models: async () => ({ ok: true, status: 200, body: '{}' }),
    cancel: async () => undefined,
    fileList: async ({ dir }) => {
      const names = new Set<string>();
      for (const k of files.keys()) if (k.startsWith(`${dir}/`)) names.add(k.slice(dir.length + 1).split('/')[0]);
      return { names: [...names] };
    },
    fileReadText: async ({ path, maxBytes }) => {
      const t = files.get(path);
      if (t === undefined) return { text: null };
      return { text: maxBytes ? Buffer.from(t, 'utf8').subarray(0, maxBytes).toString('utf8') : t };
    },
    fileWriteText: async ({ path, text }) => void files.set(path, text),
    fileReadBase64: async ({ path }) => {
      const t = files.get(path);
      return { data: t === undefined ? null : Buffer.from(t, 'latin1').toString('base64') };
    },
    fileWriteBase64: async ({ path, data: b64 }) => void files.set(path, Buffer.from(b64, 'base64').toString('latin1')),
    fileCopy: async ({ from, to }) => void files.set(to, files.get(from)!),
    fileRemove: async ({ path }) => void files.delete(path),
    fileRemoveDir: async ({ dir }) => {
      for (const k of [...files.keys()]) if (k.startsWith(`${dir}/`)) files.delete(k);
    },
    addListener: async () => ({ remove: async () => undefined }),
  };
  return { plugin, files, saves, setFailSave: (v: boolean) => (failSave = v) };
}

let seq = 0;
const make = (plugin: AgentChatPluginType) => new AndroidAgentChat(plugin, { newId: () => `profile-${(seq += 1)}` });

test('키는 setKeys 로만 네이티브에 건너가고, 돌려받는 상태와 맡기는 글에는 없다. 묶음 목록은 늘 전부', async () => {
  const f = fakePlugin();
  const chat = make(f.plugin);
  const a = await chat.saveProfile({ name: 'A', provider: 'openai-compatible', baseUrl: 'https://api.openai.com/v1', model: 'm1' });
  const b = await chat.saveProfile({
    name: 'B',
    provider: 'anthropic',
    baseUrl: 'https://api.anthropic.com/v1',
    model: 'm2',
    apiKey: SECRET,
  });
  expect(a.ok && b.ok).toBe(true);
  if (!b.ok || !a.ok) return;
  // 이름만 바꾸기(키 그대로) — 그래도 묶음 둘을 모두 보낸다
  const renamed = await chat.saveProfile({ id: a.profileId, name: 'A2', provider: 'openai-compatible', baseUrl: 'https://api.openai.com/v1', model: 'm1' });

  expect(f.saves.map((s) => s.profiles.length)).toEqual([1, 2, 2]);
  expect(f.saves.filter((s) => s.setKeys)).toEqual([expect.objectContaining({ setKeys: { [b.profileId]: SECRET } })]);
  for (const s of f.saves) expect(s.data).not.toContain(SECRET);
  const state = await chat.state();
  for (const r of [a, b, renamed, { state }]) expect(JSON.stringify(r)).not.toContain(SECRET);
  expect(state.profiles.find((p) => p.id === b.profileId)?.hasKey).toBe(true);
  expect(state.keyStorage).toBe('encrypted');

  // 묶음(주소)이 바뀌고 새 키가 없으면 지운다 — keyCleared 와 hasKey 가 네이티브 결과와 맞는다
  const moved = await chat.saveProfile({ id: b.profileId, name: 'B', provider: 'anthropic', baseUrl: 'https://example.com/v1', model: 'm2' });
  expect(moved).toMatchObject({ ok: true, keyCleared: true });
  expect(f.saves[f.saves.length - 1].clearKeys).toEqual([b.profileId]);
  expect((await chat.state()).profiles.find((p) => p.id === b.profileId)?.hasKey).toBe(false);

  // 다시 열어도(새 서비스) 맡긴 글에서 같은 프로필을 읽는다
  const again = make(f.plugin);
  expect((await again.state()).profiles.map((p) => p.name)).toEqual(['A2', 'B']);
});

test('네이티브 저장이 실패하면 상태는 그대로', async () => {
  const f = fakePlugin();
  const chat = make(f.plugin);
  await chat.saveProfile({ name: 'A', provider: 'openai-compatible', baseUrl: 'https://api.openai.com/v1', model: 'm1' });
  const before = await chat.state();
  f.setFailSave(true);
  await expect(
    chat.saveProfile({ name: 'B', provider: 'openai-compatible', baseUrl: 'https://api.openai.com/v1', model: 'm2', apiKey: SECRET }),
  ).rejects.toThrow();
  expect(await chat.setActive('missing')).toEqual(before);
  expect(await chat.saveInstructions({ extra: '존댓말로' })).toBeNull();
  expect(await chat.state()).toEqual(before);
});

test('대화를 지우면 그 대화에 붙인 이미지 폴더도 지운다', async () => {
  const f = fakePlugin();
  const chat = make(f.plugin);
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]).toString('base64');
  const save = await chat.conversationSave({
    id: 'conv-0001',
    title: '첫 대화',
    createdAt: 1,
    provider: 'openai-compatible',
    model: 'm1',
    profileName: 'A',
    payload: '{"v":1}',
  });
  expect(save.ok).toBe(true);
  expect(await chat.attachmentSave({ conversationId: 'conv-0001', index: 1, data: png })).toBe(true);
  expect(await chat.attachmentLoad('conv-0001', 1)).toEqual({ mimeType: 'image/png', data: png });
  expect((await chat.conversationList()).map((m) => m.id)).toEqual(['conv-0001']);

  expect(await chat.conversationDelete('conv-0001')).toEqual([]);
  expect([...f.files.keys()]).toEqual([]);
});
