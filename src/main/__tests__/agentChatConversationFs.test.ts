// 앱 안 대화 — 대화 저장소를 실제 파일로 확인(임시 폴더). index.ts 의 io(fs)와 conversationStore 를 그대로 잇는다.
// 머리 한 줄 + 본문, 목록(앞부분만 읽기), 한글·큰 본문, 상한 20개 자동 정리, 지우기.
import os from 'os';
import path from 'path';
import { promises as fs } from 'fs';

jest.mock('electron', () => ({ app: { getPath: () => '' }, net: {}, safeStorage: {} }));
jest.mock('electron-log', () => ({ __esModule: true, default: { warn: jest.fn(), info: jest.fn(), error: jest.fn() } }));

import { agentChatConversationIo } from '../agentChat/index';
import { AgentChatConversationStore } from '../agentChat/conversationStore';
import { AGENT_CHAT_CONVERSATION_MAX } from '../../shared/agentChat';

let dir: string;
let clock: number;
let store: AgentChatConversationStore;

const input = (id: string, payload: string, title = '제목') => ({
  id,
  title,
  createdAt: 5,
  provider: 'anthropic' as const,
  model: 'claude-opus-5-5',
  profileName: 'Claude',
  payload,
});

beforeEach(async () => {
  dir = path.join(await fs.mkdtemp(path.join(os.tmpdir(), 'sdstudio-chat-')), 'agent-chat-conversations');
  clock = 1000;
  store = new AgentChatConversationStore({ dir: () => dir, join: path.join, io: agentChatConversationIo, now: () => (clock += 1) });
});

afterEach(async () => {
  await fs.rm(path.dirname(dir), { recursive: true, force: true });
});

test('폴더가 없어도 목록은 빈 배열이고, 저장하면 폴더와 파일이 생긴다(머리 한 줄 + 본문 그대로)', async () => {
  expect(await store.list()).toEqual([]);
  const payload = JSON.stringify({ v: 1, text: '한글 본문 😀\n둘째 줄' });
  const res = await store.save(input('c-fs-00001', payload, '  여러\n줄   제목 '));
  expect(res.ok).toBe(true);
  const raw = await fs.readFile(path.join(dir, 'c-fs-00001.json'), 'utf-8');
  const nl = raw.indexOf('\n');
  expect(JSON.parse(raw.slice(0, nl))).toMatchObject({ version: 1, id: 'c-fs-00001', title: '여러 줄 제목', createdAt: 5 });
  expect(raw.slice(nl + 1)).toBe(payload);
  // 임시 파일이 남지 않는다
  expect(await fs.readdir(dir)).toEqual(['c-fs-00001.json']);

  const list = await store.list();
  expect(list).toHaveLength(1);
  expect(list[0].bytes).toBe(Buffer.byteLength(payload, 'utf8'));
  const loaded = await store.load('c-fs-00001');
  expect(loaded!.payload).toBe(payload);
  expect(loaded!.meta).toEqual(list[0]);
});

test('본문이 커도(머리 읽기 범위를 넘어도) 목록과 열기가 맞는다. 다시 저장하면 만든 때는 남고 고친 때만 바뀐다', async () => {
  const big = JSON.stringify({ v: 1, text: '가'.repeat(200_000) });
  await store.save(input('c-fs-00002', big));
  const first = (await store.list())[0];
  await store.save({ ...input('c-fs-00002', big + ' '), createdAt: 999 });
  const second = (await store.list())[0];
  expect(second.createdAt).toBe(first.createdAt);
  expect(second.updatedAt).toBeGreaterThan(first.updatedAt);
  expect((await store.load('c-fs-00002'))!.payload).toBe(big + ' ');
});

test(`${AGENT_CHAT_CONVERSATION_MAX}개를 넘으면 가장 오래 쓰지 않은 대화 파일부터 지운다`, async () => {
  for (let i = 0; i < AGENT_CHAT_CONVERSATION_MAX; i += 1) {
    await store.save(input(`c-fs-1${String(i).padStart(4, '0')}`, '{"v":1}'));
  }
  // 가장 오래된 것을 다시 써서 최근으로 올린다
  await store.save(input('c-fs-10000', '{"v":1,"again":true}'));
  const res = await store.save(input('c-fs-19999', '{"v":1}'));
  expect(res.ok && res.removed).toEqual(['c-fs-10001']);
  const names = (await fs.readdir(dir)).sort();
  expect(names).toHaveLength(AGENT_CHAT_CONVERSATION_MAX);
  expect(names).toContain('c-fs-10000.json');
  expect(names).not.toContain('c-fs-10001.json');
});

test('지우면 파일이 사라지고, 없는 대화를 지워도 목록을 돌려준다. 깨진 파일·다른 파일은 목록에서 빠지기만 한다', async () => {
  await store.save(input('c-fs-00003', '{"v":1}'));
  await fs.writeFile(path.join(dir, 'c-fs-broken.json'), 'not a header', 'utf-8');
  await fs.writeFile(path.join(dir, 'note.txt'), 'x', 'utf-8');
  expect((await store.list()).map((m) => m.id)).toEqual(['c-fs-00003']);
  expect(await store.load('c-fs-broken')).toBeNull();
  expect(await store.delete('c-fs-none1')).toHaveLength(1);
  expect(await store.delete('c-fs-00003')).toEqual([]);
  expect((await fs.readdir(dir)).sort()).toEqual(['c-fs-broken.json', 'note.txt']);
  // 경로를 벗어나는 id 는 받지 않는다
  expect(await store.load('../agent-chat')).toBeNull();
  expect(await store.delete('..\\x')).toBeNull();
});
