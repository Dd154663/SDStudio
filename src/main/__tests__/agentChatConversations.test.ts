/**
 * @jest-environment node
 */
// 앱 안 대화 — 대화 저장소(파일 형식·검증·상한 정리·한 줄 세우기). 디스크 대신 메모리 io.
import path from 'path';
import {
  AGENT_CHAT_CONVERSATION_BYTES_MAX,
  AGENT_CHAT_CONVERSATION_MAX,
  AGENT_CHAT_CONVERSATION_TITLE_MAX,
} from '../../shared/agentChat';
import {
  AGENT_CHAT_CONVERSATION_TEXT,
  AgentChatConversationIo,
  AgentChatConversationStore,
  cleanAgentChatConversationTitle,
  parseAgentChatConversationHeader,
} from '../agentChat/conversationStore';

const DIR = path.join('userData', 'agent-chat-conversations');
const fileOf = (id: string) => path.join(DIR, `${id}.json`);

/** 메모리 io — 호출 기록, 실패 주입, 쓰기 지연(겹침 확인용) */
function memIo() {
  const files = new Map<string, string>();
  const calls: string[] = [];
  const fail = { readDir: false, readHead: false, read: false, write: false, remove: new Set<string>() };
  let writeDelay = 0;
  let writing = 0;
  let overlapped = false;
  const io: AgentChatConversationIo = {
    readDir: async (dir) => {
      calls.push(`readDir ${dir}`);
      if (fail.readDir) throw Object.assign(new Error('x'), { code: 'EIO' });
      return Array.from(files.keys())
        .filter((p) => path.dirname(p) === dir)
        .map((p) => path.basename(p));
    },
    readHead: async (file, bytes) => {
      calls.push(`readHead ${file}`);
      if (fail.readHead) throw Object.assign(new Error('x'), { code: 'EIO' });
      const t = files.get(file);
      return t === undefined ? null : Buffer.from(t, 'utf8').subarray(0, bytes).toString('utf8');
    },
    read: async (file) => {
      calls.push(`read ${file}`);
      if (fail.read) throw Object.assign(new Error('x'), { code: 'EIO' });
      return files.get(file) ?? null;
    },
    write: async (file, text) => {
      calls.push(`write ${file}`);
      if (writing > 0) overlapped = true;
      writing++;
      try {
        if (writeDelay) await new Promise((r) => setTimeout(r, writeDelay));
        if (fail.write) throw Object.assign(new Error('x'), { code: 'ENOSPC' });
        files.set(file, text);
      } finally {
        writing--;
      }
    },
    remove: async (file) => {
      calls.push(`remove ${file}`);
      if (fail.remove.has(file)) throw Object.assign(new Error('x'), { code: 'EBUSY' });
      files.delete(file);
    },
  };
  return {
    files,
    calls,
    fail,
    io,
    setWriteDelay: (ms: number) => (writeDelay = ms),
    overlapped: () => overlapped,
  };
}

function setup() {
  const m = memIo();
  let clock = 1000;
  const warns: string[] = [];
  const store = new AgentChatConversationStore({
    dir: () => DIR,
    join: path.join,
    io: m.io,
    now: () => ++clock,
    log: { warn: (...a: any[]) => warns.push(a.join(' ')) },
  });
  return { ...m, store, warns, setClock: (t: number) => (clock = t) };
}

const input = (over: Record<string, unknown> = {}) => ({
  id: 'conv-0001',
  title: '첫 대화',
  createdAt: 500,
  provider: 'anthropic',
  model: 'claude-opus-5-5',
  profileName: '내 Claude',
  payload: '{"messages":[]}',
  ...over,
});

describe('저장 → 목록 → 열기', () => {
  test('뒤늦은 자동화 기록은 새로 쓴 대화를 덮거나 삭제한 대화를 되살리지 않는다', async () => {
    const { store } = setup();
    await store.save(input());
    const first = (await store.load(input().id))!;
    const late = input({ expectedUpdatedAt: first.meta.updatedAt, payload: 'late' });
    await store.save(input({ payload: 'new' }));
    await store.save(late);
    expect((await store.load(input().id))?.payload).toBe('new');
    await store.delete(input().id);
    await store.save(late);
    expect(await store.load(input().id)).toBeNull();
  });
  test('본문은 바이트까지 그대로(줄바꿈·한글·이모지 포함), 파일은 머리 한 줄 + 본문', async () => {
    const s = setup();
    const payload = '{"a":"첫 줄\\n둘째"}\n진짜 줄바꿈\r\n그리고 😀 끝\n';
    const res = await s.store.save(input({ payload }));
    expect(res).toMatchObject({ ok: true, removed: [] });
    const text = s.files.get(fileOf('conv-0001'))!;
    const nl = text.indexOf('\n');
    const header = JSON.parse(text.slice(0, nl));
    expect(header).toEqual({
      version: 1,
      id: 'conv-0001',
      title: '첫 대화',
      createdAt: 500,
      updatedAt: 1001,
      provider: 'anthropic',
      model: 'claude-opus-5-5',
      profileName: '내 Claude',
      bytes: Buffer.byteLength(payload, 'utf8'),
    });
    expect(text.slice(nl + 1)).toBe(payload);
    const list = await s.store.list();
    expect(list).toEqual([header].map(({ version, ...m }) => m));
    expect(res.ok && res.list).toEqual(list);
    const loaded = await s.store.load('conv-0001');
    expect(loaded!.payload).toBe(payload);
    expect(Buffer.from(loaded!.payload, 'utf8').toString('hex')).toBe(Buffer.from(payload, 'utf8').toString('hex'));
    expect(loaded!.meta).toEqual(list[0]);
  });

  test('다시 저장하면 createdAt 은 지키고 updatedAt 은 움직인다', async () => {
    const s = setup();
    await s.store.save(input());
    const r = await s.store.save(input({ createdAt: 99999, title: '바뀐 제목', payload: '{"b":1}' }));
    expect(r.ok && r.list[0]).toMatchObject({ createdAt: 500, updatedAt: 1002, title: '바뀐 제목' });
    expect((await s.store.load('conv-0001'))!.payload).toBe('{"b":1}');
  });

  test('새 대화의 createdAt 이 잘못됐으면 지금 시각', async () => {
    for (const createdAt of [0, -5, NaN, Infinity, '1', undefined]) {
      const s = setup();
      const r = await s.store.save(input({ createdAt }));
      expect(r.ok && r.list[0].createdAt).toBe(1001);
    }
  });

  test('목록은 최근에 쓴 것부터', async () => {
    const s = setup();
    await s.store.save(input({ id: 'conv-aaaa' }));
    await s.store.save(input({ id: 'conv-bbbb' }));
    await s.store.save(input({ id: 'conv-aaaa', payload: '{}' }));
    expect((await s.store.list()).map((m) => m.id)).toEqual(['conv-aaaa', 'conv-bbbb']);
  });
});

describe('제목·입력 검증', () => {
  test('제목: 줄바꿈·공백을 한 칸으로, 상한에서 자르고, 비면 「대화」', () => {
    expect(cleanAgentChatConversationTitle('  가\n\n나\t 다  ')).toBe('가 나 다');
    expect(cleanAgentChatConversationTitle(' \n ')).toBe('대화');
    expect(cleanAgentChatConversationTitle('가'.repeat(200))).toBe('가'.repeat(AGENT_CHAT_CONVERSATION_TITLE_MAX));
  });

  test.each([
    ['../x'],
    ['CONV-0001'],
    ['short'],
    ['conv/0001-abcd'],
    ['conv\\0001-abcd'],
    ['conv.0001-abcd'],
    ['-conv-0001'],
    [''],
    [42],
  ])('틀린 id %p: 저장·열기·지우기 모두 io 를 건드리지 않는다', async (id) => {
    const s = setup();
    expect(await s.store.save(input({ id }))).toEqual({
      ok: false,
      reason: 'invalid',
      message: AGENT_CHAT_CONVERSATION_TEXT.invalid,
    });
    expect(await s.store.load(id)).toBeNull();
    expect(await s.store.delete(id)).toBeNull();
    expect(s.calls).toEqual([]);
  });

  test.each([
    [{ provider: 'cohere' }],
    [{ model: '' }],
    [{ model: '   ' }],
    [{ model: 'm'.repeat(201) }],
    [{ model: 3 }],
    [{ profileName: 'p'.repeat(61) }],
    [{ profileName: null }],
    [{ title: 3 }],
    [{ payload: '' }],
    [{ payload: { a: 1 } }],
  ])('틀린 칸 %j → invalid, io 없음', async (over) => {
    const s = setup();
    expect(await s.store.save(input(over))).toMatchObject({ ok: false, reason: 'invalid' });
    expect(s.calls).toEqual([]);
  });

  test('입력이 객체가 아니면 invalid', async () => {
    const s = setup();
    for (const bad of [null, undefined, 'x', []]) {
      expect(await s.store.save(bad)).toMatchObject({ ok: false, reason: 'invalid' });
    }
  });

  test('본문이 상한(UTF-8 바이트)을 넘으면 too-large, io 없음', async () => {
    const s = setup();
    // 한글 한 글자 = 3바이트 — 글자 수로는 상한 아래지만 바이트로는 넘는다
    const payload = '가'.repeat(Math.floor(AGENT_CHAT_CONVERSATION_BYTES_MAX / 3) + 1);
    expect(payload.length).toBeLessThan(AGENT_CHAT_CONVERSATION_BYTES_MAX);
    expect(await s.store.save(input({ payload }))).toEqual({
      ok: false,
      reason: 'too-large',
      message: AGENT_CHAT_CONVERSATION_TEXT.tooLarge,
    });
    expect(s.calls).toEqual([]);
  });
});

describe('목록이 거르는 파일', () => {
  test('찌꺼기·tmp·이름과 머리 id 가 다른 것·깨진 머리는 빼고, 지우지도 않는다', async () => {
    const s = setup();
    await s.store.save(input());
    const good = s.files.get(fileOf('conv-0001'))!;
    const header = JSON.parse(good.slice(0, good.indexOf('\n')));
    const junk: Record<string, string> = {
      'notes.txt': 'hello',
      'conv-0001.json.abcdef.tmp': good,
      'CONV-UPPER.json': good,
      'conv-0002.json': `${JSON.stringify({ ...header, id: 'conv-9999' })}\n{}`,
      'conv-0003.json': '{not json\n{}',
      'conv-0004.json': JSON.stringify({ ...header, id: 'conv-0004' }), // 줄바꿈 없음
      'conv-0005.json': `${JSON.stringify({ ...header, id: 'conv-0005', version: 2 })}\n{}`,
      'conv-0006.json': `${JSON.stringify({ ...header, id: 'conv-0006', provider: 'x' })}\n{}`,
      'conv-0007.json': `${JSON.stringify({ ...header, id: 'conv-0007', updatedAt: 'now' })}\n{}`,
      'conv-0008.json': '',
    };
    for (const [name, text] of Object.entries(junk)) s.files.set(path.join(DIR, name), text);
    expect((await s.store.list()).map((m) => m.id)).toEqual(['conv-0001']);
    expect(s.files.size).toBe(Object.keys(junk).length + 1);
    // 이름과 머리 id 가 다른 파일은 열 수도 없다
    expect(await s.store.load('conv-0002')).toBeNull();
    expect(await s.store.load('conv-0003')).toBeNull();
    expect(await s.store.load('conv-0004')).toBeNull();
  });

  test('머리의 bytes 와 본문 크기가 다르면 열지 않는다(목록에는 보인다)', async () => {
    const s = setup();
    await s.store.save(input());
    const f = fileOf('conv-0001');
    s.files.set(f, `${s.files.get(f)!}잘림`);
    expect(await s.store.list()).toHaveLength(1);
    expect(await s.store.load('conv-0001')).toBeNull();
  });

  test('머리 파서는 모든 칸을 본다', () => {
    const ok = {
      version: 1,
      id: 'conv-0001',
      title: 't',
      createdAt: 1,
      updatedAt: 2,
      provider: 'openai-compatible',
      model: 'm',
      profileName: '',
      bytes: 3,
    };
    expect(parseAgentChatConversationHeader(JSON.stringify(ok))).toMatchObject({ id: 'conv-0001', profileName: '' });
    for (const over of [
      { title: '' },
      { title: 'x'.repeat(AGENT_CHAT_CONVERSATION_TITLE_MAX + 1) },
      { createdAt: 0 },
      { bytes: 0 },
      { bytes: 1.5 },
      { model: '' },
      { profileName: 5 },
      { id: '../x' },
    ]) {
      expect(parseAgentChatConversationHeader(JSON.stringify({ ...ok, ...over }))).toBeNull();
    }
    expect(parseAgentChatConversationHeader('[]')).toBeNull();
  });
});

describe('상한 정리', () => {
  async function fill(s: ReturnType<typeof setup>, n: number) {
    for (let i = 0; i < n; i++) {
      const r = await s.store.save(input({ id: `conv-${String(i).padStart(4, '0')}` }));
      expect(r.ok).toBe(true);
    }
  }

  test(`${AGENT_CHAT_CONVERSATION_MAX}개를 넘으면 오래 안 쓴 것부터 지우고 지운 id 를 알린다`, async () => {
    const s = setup();
    await fill(s, AGENT_CHAT_CONVERSATION_MAX);
    const r = await s.store.save(input({ id: 'conv-new1' }));
    expect(r).toMatchObject({ ok: true, removed: ['conv-0000'] });
    expect(r.ok && r.list).toHaveLength(AGENT_CHAT_CONVERSATION_MAX);
    expect(r.ok && r.list[0].id).toBe('conv-new1');
    expect(s.files.has(fileOf('conv-0000'))).toBe(false);
    expect(await s.store.list()).toHaveLength(AGENT_CHAT_CONVERSATION_MAX);
  });

  test('바깥에서 파일이 많아졌어도 한 번에 상한까지 줄이고, 방금 저장한 것은 지우지 않는다', async () => {
    const s = setup();
    await fill(s, AGENT_CHAT_CONVERSATION_MAX);
    // 방금 저장할 대화가 가장 오래된 시각으로 보이도록 시계를 되돌린다
    s.setClock(1);
    // 다른 경로로 생긴 파일 셋(최근 시각)
    const tpl = s.files.get(fileOf('conv-0000'))!;
    const header = JSON.parse(tpl.slice(0, tpl.indexOf('\n')));
    for (const id of ['conv-x001', 'conv-x002', 'conv-x003']) {
      s.files.set(fileOf(id), `${JSON.stringify({ ...header, id, updatedAt: 999999 })}\n${tpl.slice(tpl.indexOf('\n') + 1)}`);
    }
    const r = await s.store.save(input({ id: 'conv-old1' }));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.list).toHaveLength(AGENT_CHAT_CONVERSATION_MAX);
    expect(r.list.map((m) => m.id)).toContain('conv-old1');
    expect(r.removed).toEqual(['conv-0000', 'conv-0001', 'conv-0002', 'conv-0003']);
    expect(s.files.has(fileOf('conv-old1'))).toBe(true);
  });

  test('정리 중 지우기 실패는 저장을 실패로 만들지 않는다', async () => {
    const s = setup();
    await fill(s, AGENT_CHAT_CONVERSATION_MAX);
    s.fail.remove.add(fileOf('conv-0000'));
    const r = await s.store.save(input({ id: 'conv-new1' }));
    expect(r).toMatchObject({ ok: true, removed: [] });
    expect(r.ok && r.list).toHaveLength(AGENT_CHAT_CONVERSATION_MAX + 1);
    expect(s.files.has(fileOf('conv-new1'))).toBe(true);
    expect(s.warns.length).toBeGreaterThan(0);
  });
});

describe('지우기', () => {
  test('지운 뒤의 목록, 없는 id 도 목록', async () => {
    const s = setup();
    await s.store.save(input({ id: 'conv-aaaa' }));
    await s.store.save(input({ id: 'conv-bbbb' }));
    expect((await s.store.delete('conv-aaaa'))!.map((m) => m.id)).toEqual(['conv-bbbb']);
    expect((await s.store.delete('conv-zzzz'))!.map((m) => m.id)).toEqual(['conv-bbbb']);
  });

  test('지우기 실패는 null', async () => {
    const s = setup();
    await s.store.save(input());
    s.fail.remove.add(fileOf('conv-0001'));
    expect(await s.store.delete('conv-0001')).toBeNull();
    expect(await s.store.list()).toHaveLength(1);
  });
});

describe('io 실패', () => {
  test('쓰기 실패 → io, 파일 없음', async () => {
    const s = setup();
    s.fail.write = true;
    expect(await s.store.save(input())).toEqual({ ok: false, reason: 'io', message: AGENT_CHAT_CONVERSATION_TEXT.io });
    expect(s.files.size).toBe(0);
  });

  test('기존 머리 읽기 실패 → io, 쓰지 않음', async () => {
    const s = setup();
    s.fail.readHead = true;
    expect(await s.store.save(input())).toMatchObject({ ok: false, reason: 'io' });
    expect(s.calls.some((c) => c.startsWith('write'))).toBe(false);
  });

  test('열기 읽기 실패 → null, 폴더 읽기 실패 → 빈 목록', async () => {
    const s = setup();
    await s.store.save(input());
    s.fail.read = true;
    expect(await s.store.load('conv-0001')).toBeNull();
    s.fail.readDir = true;
    expect(await s.store.list()).toEqual([]);
  });

  test('로그에 본문이 남지 않는다', async () => {
    const s = setup();
    const secret = '{"text":"본문-비밀-SECRET"}';
    await s.store.save(input({ payload: secret }));
    s.fail.write = true;
    await s.store.save(input({ payload: secret }));
    s.fail.read = true;
    await s.store.load('conv-0001');
    expect(s.warns.length).toBeGreaterThan(0);
    expect(s.warns.join('\n')).not.toContain('SECRET');
  });
});

test('동시 저장은 한 줄로 선다(쓰기가 겹치지 않음)', async () => {
  const s = setup();
  s.setWriteDelay(5);
  const results = await Promise.all([
    s.store.save(input({ id: 'conv-aaaa', payload: '{"n":1}' })),
    s.store.save(input({ id: 'conv-aaaa', payload: '{"n":2}' })),
    s.store.save(input({ id: 'conv-bbbb' })),
    s.store.delete('conv-bbbb'),
    s.store.list(),
  ]);
  expect(s.overlapped()).toBe(false);
  expect(results.slice(0, 3).every((r: any) => r.ok)).toBe(true);
  expect((await s.store.load('conv-aaaa'))!.payload).toBe('{"n":2}');
  expect((await s.store.list()).map((m) => m.id)).toEqual(['conv-aaaa']);
  // 둘째 저장은 첫째가 만든 createdAt 을 지킨다
  expect((await s.store.load('conv-aaaa'))!.meta.createdAt).toBe(500);
});
