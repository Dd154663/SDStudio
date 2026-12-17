/**
 * @jest-environment node
 */
// 앱 안 대화 — 대화에 붙인 이미지의 원본 보관(main). 경로는 검증된 대화 id 와 번호로만 만들고, 형식은 바이트로 본다.
import path from 'path';
import os from 'os';
import { promises as fs } from 'fs';
import { AGENT_CHAT_ATTACHMENT_BYTES_MAX, isAgentChatAttachmentIndex } from '../../shared/agentChat';
import { AgentChatAttachmentStore, agentChatAttachmentFormatOf } from '../agentChat/attachmentStore';
import { agentChatAttachmentIo } from '../agentChat/index';

jest.mock('electron', () => ({ app: { getPath: () => '' }, net: {}, safeStorage: {} }));
jest.mock('electron-log', () => ({ warn: () => {} }));

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9, 9, 9]);
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
const WEBP = Buffer.from([0x52, 0x49, 0x46, 0x46, 4, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 1, 2]);
const b64 = (b: Buffer) => b.toString('base64');

let dir: string;
let store: AgentChatAttachmentStore;
const warn = jest.fn();

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'agent-chat-att-'));
  warn.mockClear();
  store = new AgentChatAttachmentStore({ dir: () => dir, join: path.join, io: agentChatAttachmentIo, log: { warn } });
});
afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true });
});

const files = async (id: string) => (await fs.readdir(path.join(dir, id)).catch(() => [])).sort();

test('형식은 바이트 시그니처로 본다(PNG·JPEG·WebP 만)', () => {
  expect(agentChatAttachmentFormatOf(new Uint8Array(PNG))).toBe('png');
  expect(agentChatAttachmentFormatOf(new Uint8Array(JPEG))).toBe('jpeg');
  expect(agentChatAttachmentFormatOf(new Uint8Array(WEBP))).toBe('webp');
  expect(agentChatAttachmentFormatOf(new Uint8Array(Buffer.from('GIF89a....')))).toBeNull();
  expect(agentChatAttachmentFormatOf(new Uint8Array(0))).toBeNull();
  expect(isAgentChatAttachmentIndex(1)).toBe(true);
  expect(isAgentChatAttachmentIndex(9999)).toBe(true);
  for (const bad of [0, -1, 1.5, 10000, '1', null, NaN]) expect(isAgentChatAttachmentIndex(bad)).toBe(false);
});

test('보관하고 읽는다. 파일은 <대화 id>/<번호>.<확장자>이고 임시 파일이 남지 않는다', async () => {
  expect(await store.save({ conversationId: 'conv-0001', index: 1, data: b64(PNG) })).toBe(true);
  expect(await store.save({ conversationId: 'conv-0001', index: 2, data: b64(JPEG) })).toBe(true);
  expect(await store.save({ conversationId: 'conv-0001', index: 3, data: b64(WEBP) })).toBe(true);
  expect(await files('conv-0001')).toEqual(['1.png', '2.jpg', '3.webp']);
  expect(await store.load({ conversationId: 'conv-0001', index: 2 })).toEqual({ mimeType: 'image/jpeg', data: b64(JPEG) });
  expect(await store.load({ conversationId: 'conv-0001', index: 3 })).toEqual({ mimeType: 'image/webp', data: b64(WEBP) });
  expect(await store.load({ conversationId: 'conv-0001', index: 4 })).toBeNull();
  expect(await store.load({ conversationId: 'conv-0002', index: 1 })).toBeNull();
});

test('같은 번호를 다른 형식으로 다시 보관하면 옛 파일을 치운다', async () => {
  await store.save({ conversationId: 'conv-0001', index: 1, data: b64(PNG) });
  await store.save({ conversationId: 'conv-0001', index: 1, data: b64(JPEG) });
  expect(await files('conv-0001')).toEqual(['1.jpg']);
  expect((await store.load({ conversationId: 'conv-0001', index: 1 }))!.mimeType).toBe('image/jpeg');
});

test('틀린 입력은 받지 않고 아무것도 쓰지 않는다(경로 글자, 번호, 이미지가 아님, base64 가 아님, 상한 넘음)', async () => {
  const bad: unknown[] = [
    null,
    'x',
    { conversationId: '../conv-0001', index: 1, data: b64(PNG) },
    { conversationId: 'conv-0001/..', index: 1, data: b64(PNG) },
    { conversationId: 'conv-0001', index: 0, data: b64(PNG) },
    { conversationId: 'conv-0001', index: '1', data: b64(PNG) },
    { conversationId: 'conv-0001', index: 1.5, data: b64(PNG) },
    { conversationId: 'conv-0001', index: 1, data: b64(Buffer.from('not an image at all')) },
    { conversationId: 'conv-0001', index: 1, data: '$$$$' },
    { conversationId: 'conv-0001', index: 1, data: '' },
    { conversationId: 'conv-0001', index: 1 },
  ];
  for (const input of bad) expect(await store.save(input)).toBe(false);
  const big = Buffer.alloc(AGENT_CHAT_ATTACHMENT_BYTES_MAX + 1);
  big.set(new Uint8Array(PNG));
  expect(await store.save({ conversationId: 'conv-0001', index: 1, data: b64(big) })).toBe(false);
  expect(await fs.readdir(dir)).toEqual([]);
  for (const input of [null, { conversationId: '../x', index: 1 }, { conversationId: 'conv-0001', index: 0 }]) {
    expect(await store.load(input)).toBeNull();
  }
});

test('읽을 때도 이미지가 아닌 파일은 돌려주지 않는다(누가 폴더에 넣어 둔 다른 파일)', async () => {
  await fs.mkdir(path.join(dir, 'conv-0001'), { recursive: true });
  await fs.writeFile(path.join(dir, 'conv-0001', '1.png'), 'plain text');
  await fs.writeFile(path.join(dir, 'conv-0001', 'note.txt'), 'x');
  expect(await store.load({ conversationId: 'conv-0001', index: 1 })).toBeNull();
});

test('갈라낼 때 복사: 원래 것은 그대로, 이미지 파일만, 같은 id 나 틀린 id 는 받지 않는다', async () => {
  await store.save({ conversationId: 'conv-0001', index: 1, data: b64(PNG) });
  await store.save({ conversationId: 'conv-0001', index: 2, data: b64(JPEG) });
  await fs.writeFile(path.join(dir, 'conv-0001', 'note.txt'), 'x');
  expect(await store.copy({ from: 'conv-0001', to: 'conv-0002' })).toBe(true);
  expect(await files('conv-0002')).toEqual(['1.png', '2.jpg']);
  expect(await files('conv-0001')).toEqual(['1.png', '2.jpg', 'note.txt']);
  expect(await store.copy({ from: 'conv-0001', to: 'conv-0001' })).toBe(false);
  expect(await store.copy({ from: '../x', to: 'conv-0003' })).toBe(false);
  expect(await store.copy({ from: 'conv-0001', to: '..' })).toBe(false);
  // 원본이 없는 대화를 갈라내도 실패가 아니다
  expect(await store.copy({ from: 'conv-0009', to: 'conv-0010' })).toBe(true);
  expect(await files('conv-0010')).toEqual([]);
});

test('대화가 지워지면 그 대화의 폴더만 통째로 지운다. 틀린 id 는 아무것도 하지 않는다', async () => {
  await store.save({ conversationId: 'conv-0001', index: 1, data: b64(PNG) });
  await store.save({ conversationId: 'conv-0002', index: 1, data: b64(PNG) });
  await store.removeConversation('conv-0001');
  expect((await fs.readdir(dir)).sort()).toEqual(['conv-0002']);
  await store.removeConversation('..');
  await store.removeConversation('');
  await store.removeConversation(undefined);
  await store.removeConversation('conv-0001');
  expect((await fs.readdir(dir)).sort()).toEqual(['conv-0002']);
  expect(warn).not.toHaveBeenCalled();
});
