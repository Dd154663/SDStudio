/**
 * @jest-environment node
 */
// 앱 안 대화 — 프로필 저장소(순수 로직)와 키 금고.
import {
  AGENT_CHAT_CUSTOM_PROMPT_MAX,
  AGENT_CHAT_DEFAULT_INSTRUCTIONS,
  AGENT_CHAT_DEFAULT_OPTIONS,
  AGENT_CHAT_EXTRA_INSTRUCTIONS_MAX,
  AGENT_CHAT_KEY_MAX,
  AGENT_CHAT_MAX_PROFILES,
  AGENT_CHAT_MODEL_MAX,
  AGENT_CHAT_NAME_MAX,
} from '../../shared/agentChat';
import {
  AgentChatStoreData,
  EMPTY_AGENT_CHAT_DATA,
  applyDeleteProfile,
  applySaveInstructions,
  applySaveProfile,
  applySetActive,
  decodeAgentChatFile,
  encodeAgentChatFile,
  toAgentChatState,
} from '../agentChat/profileStore';
import { AgentChatKeyVault, canPersistAgentChatKeys, SafeStorageLike } from '../agentChat/keyVault';
import { AgentChatService } from '../agentChat/service';

const KEY = 'sk-ant-test-0123456789abcdefXYZ';

/** 가짜 safeStorage — 바이트를 뒤집고 비틀어 평문이 그대로 남지 않게 한다. tag 가 다르면 복호화 실패(다른 PC). */
function fakeSafe(opts: { available?: boolean; backend?: string; tag?: number } = {}): SafeStorageLike {
  const tag = opts.tag ?? 7;
  return {
    isEncryptionAvailable: () => opts.available ?? true,
    getSelectedStorageBackend: () => opts.backend ?? 'gnome_libsecret',
    encryptString: (plain: string) =>
      Buffer.from(`${tag}:${Buffer.from(plain, 'utf-8').toString('hex').split('').reverse().join('')}`, 'utf-8'),
    decryptString: (cipher: Buffer) => {
      const text = cipher.toString('utf-8');
      if (!text.startsWith(`${tag}:`)) throw new Error('decrypt failed');
      const hex = text.slice(`${tag}:`.length).split('').reverse().join('');
      return Buffer.from(hex, 'hex').toString('utf-8');
    },
  };
}

let seq = 0;
const newId = () => `id-${++seq}`;
const base = { name: '내 Claude', provider: 'anthropic', baseUrl: 'https://api.anthropic.com/v1', model: 'claude-opus-5-5' };

function create(data: AgentChatStoreData, input: any, hasKey: (id: string) => boolean = () => false) {
  return applySaveProfile(data, input, { hasKey, newId });
}

beforeEach(() => {
  seq = 0;
});

describe('프로필 검증', () => {
  test.each([
    [{ ...base, name: '   ' }, 'invalid-name'],
    [{ ...base, name: 'x'.repeat(AGENT_CHAT_NAME_MAX + 1) }, 'invalid-name'],
    [{ ...base, name: 3 }, 'invalid-name'],
    [{ ...base, provider: 'cohere' }, 'invalid-provider'],
    [{ ...base, baseUrl: 'ftp://x.example' }, 'invalid-url'],
    [{ ...base, baseUrl: 'https://u:p@x.example' }, 'invalid-url'],
    [{ ...base, baseUrl: 'https://x.example/v1?a=1' }, 'invalid-url'],
    [{ ...base, model: '  ' }, 'invalid-model'],
    [{ ...base, model: 'm'.repeat(AGENT_CHAT_MODEL_MAX + 1) }, 'invalid-model'],
    [{ ...base, apiKey: 'a\nb' }, 'invalid-key'],
    [{ ...base, apiKey: 'k'.repeat(AGENT_CHAT_KEY_MAX + 1) }, 'invalid-key'],
    [{ ...base, apiKey: 123 }, 'invalid-key'],
    [{ ...base, id: 'nope' }, 'not-found'],
    [null, 'invalid-name'],
  ])('%#: %j → %s', (input, reason) => {
    expect(create(EMPTY_AGENT_CHAT_DATA, input)).toEqual({ ok: false, reason });
  });

  test('앞뒤 공백을 떼고 주소 끝의 / 를 뗀다', () => {
    const r = create(EMPTY_AGENT_CHAT_DATA, { ...base, name: '  a  ', model: ' m ', baseUrl: 'https://x.example/v1/ ' });
    expect(r.ok && r.data.profiles[0]).toEqual({
      id: 'id-1',
      name: 'a',
      provider: 'anthropic',
      // 주소가 Claude 의 것이 아니므로 「커스텀」으로 읽는다
      preset: 'custom',
      baseUrl: 'https://x.example/v1',
      model: 'm',
      options: AGENT_CHAT_DEFAULT_OPTIONS,
    });
  });

  test(`${AGENT_CHAT_MAX_PROFILES}개까지(limit)`, () => {
    let data = EMPTY_AGENT_CHAT_DATA;
    for (let i = 0; i < AGENT_CHAT_MAX_PROFILES; i++) {
      const r = create(data, base);
      if (!r.ok) throw new Error('fail');
      data = r.data;
    }
    expect(create(data, base)).toEqual({ ok: false, reason: 'limit' });
    // 수정은 한도와 무관
    expect(create(data, { ...base, id: 'id-1', name: 'b' }).ok).toBe(true);
  });
});

describe('저장·삭제·active 규칙', () => {
  test('첫 프로필이 active, 둘째는 active 를 바꾸지 않음, 키 동작', () => {
    const a = create(EMPTY_AGENT_CHAT_DATA, { ...base, apiKey: `  ${KEY}  ` });
    expect(a.ok && a.data.activeId).toBe('id-1');
    expect(a.ok && a.keyAction).toEqual({ kind: 'set', apiKey: KEY });
    if (!a.ok) return;
    const b = create(a.data, { ...base, name: 'b' });
    expect(b.ok && b.data.activeId).toBe('id-1');
    expect(b.ok && b.keyAction).toEqual({ kind: 'keep' });
  });

  test('수정: 주소·종류가 그대로면 키 유지, 빈 apiKey 도 유지', () => {
    const a = create(EMPTY_AGENT_CHAT_DATA, base);
    if (!a.ok) throw new Error();
    const r = create(a.data, { ...base, id: 'id-1', name: '새 이름', model: 'claude-sonnet-5-5', apiKey: '' }, () => true);
    expect(r.ok && r.keyAction).toEqual({ kind: 'keep' });
    expect(r.ok && r.keyCleared).toBe(false);
  });

  test('수정: 주소나 종류가 바뀌었는데 새 키가 없으면 키를 지우고 keyCleared', () => {
    const a = create(EMPTY_AGENT_CHAT_DATA, base);
    if (!a.ok) throw new Error();
    const url = create(a.data, { ...base, id: 'id-1', baseUrl: 'https://proxy.example/v1' }, () => true);
    expect(url.ok && url.keyAction).toEqual({ kind: 'clear' });
    expect(url.ok && url.keyCleared).toBe(true);
    const kind = create(a.data, { ...base, id: 'id-1', provider: 'openai-compatible' }, () => true);
    expect(kind.ok && kind.keyCleared).toBe(true);
    // 키가 원래 없었으면 keyCleared 는 false
    const none = create(a.data, { ...base, id: 'id-1', baseUrl: 'https://proxy.example/v1' }, () => false);
    expect(none.ok && none.keyCleared).toBe(false);
    // 새 키를 함께 주면 교체
    const withKey = create(a.data, { ...base, id: 'id-1', baseUrl: 'https://proxy.example/v1', apiKey: 'new-key-123' }, () => true);
    expect(withKey.ok && withKey.keyAction).toEqual({ kind: 'set', apiKey: 'new-key-123' });
    expect(withKey.ok && withKey.keyCleared).toBe(false);
  });

  test('clearKey: 키 삭제, apiKey 가 있으면 apiKey 우선', () => {
    const a = create(EMPTY_AGENT_CHAT_DATA, base);
    if (!a.ok) throw new Error();
    expect(create(a.data, { ...base, id: 'id-1', clearKey: true }, () => true)).toMatchObject({
      ok: true,
      keyAction: { kind: 'clear' },
      keyCleared: false,
    });
    expect(create(a.data, { ...base, id: 'id-1', clearKey: true, apiKey: 'k-123456' })).toMatchObject({
      keyAction: { kind: 'set', apiKey: 'k-123456' },
    });
  });

  test('삭제: active 였으면 남은 첫 프로필, 마지막이면 null, 없는 id 는 그대로', () => {
    let data: AgentChatStoreData = EMPTY_AGENT_CHAT_DATA;
    for (const name of ['a', 'b', 'c']) {
      const r = create(data, { ...base, name });
      if (!r.ok) throw new Error();
      data = r.data;
    }
    data = applySetActive(data, 'id-2')!;
    expect(data.activeId).toBe('id-2');
    let d = applyDeleteProfile(data, 'id-3');
    expect(d.data.activeId).toBe('id-2');
    d = applyDeleteProfile(d.data, 'id-2');
    expect(d.data.activeId).toBe('id-1');
    expect(applyDeleteProfile(d.data, 'zzz').removed).toBe(false);
    d = applyDeleteProfile(d.data, 'id-1');
    expect(d.data).toEqual({ activeId: null, profiles: [], instructions: AGENT_CHAT_DEFAULT_INSTRUCTIONS });
    expect(applySetActive(d.data, 'id-1')).toBeNull();
  });
});

describe('파일 형식', () => {
  test('왕복, 깨진 파일은 빈 상태', () => {
    const r = create(EMPTY_AGENT_CHAT_DATA, base);
    if (!r.ok) throw new Error();
    const text = encodeAgentChatFile(r.data, { 'id-1': 'QUJD' });
    expect(decodeAgentChatFile(text)).toEqual({ data: r.data, keys: { 'id-1': 'QUJD' }, corrupted: false });
    for (const bad of ['', '{', '[]', '{"version":2,"profiles":[]}', '{"version":1}']) {
      expect(decodeAgentChatFile(bad)).toMatchObject({ data: { activeId: null, profiles: [] }, corrupted: true });
    }
  });

  test('틀린 프로필만 버리고 active 를 고친다', () => {
    const text = JSON.stringify({
      version: 1,
      activeId: 'gone',
      profiles: [
        { id: 'x', name: '', provider: 'anthropic', baseUrl: 'https://a.example', model: 'm' },
        { id: 'y', name: 'ok', provider: 'anthropic', baseUrl: 'https://a.example', model: 'm', key: 'not base64!' },
      ],
    });
    const d = decodeAgentChatFile(text);
    expect(d.data.profiles.map((p) => p.id)).toEqual(['y']);
    expect(d.data.activeId).toBe('y');
    expect(d.keys).toEqual({});
    expect(d.corrupted).toBe(true);
  });
});

describe('키 금고', () => {
  test('암호화 가능 여부 — Linux basic_text 는 못 둠', () => {
    expect(canPersistAgentChatKeys(fakeSafe(), 'win32')).toBe(true);
    expect(canPersistAgentChatKeys(fakeSafe({ available: false }), 'win32')).toBe(false);
    expect(canPersistAgentChatKeys(fakeSafe({ backend: 'basic_text' }), 'linux')).toBe(false);
    expect(canPersistAgentChatKeys(fakeSafe({ backend: 'gnome_libsecret' }), 'linux')).toBe(true);
    expect(canPersistAgentChatKeys(fakeSafe({ backend: 'basic_text' }), 'darwin')).toBe(true);
    const throwing = { ...fakeSafe(), isEncryptionAvailable: () => { throw new Error('x'); } };
    expect(canPersistAgentChatKeys(throwing, 'win32')).toBe(false);
  });

  test('복호화 실패한 키만 버린다', () => {
    const other = AgentChatKeyVault.create(fakeSafe({ tag: 9 }), 'win32');
    other.set('a', KEY);
    const mine = AgentChatKeyVault.create(fakeSafe(), 'win32');
    mine.set('b', 'my-own-key-123');
    const { dropped } = mine.loadEncrypted({ a: other.ciphers().a });
    expect(dropped).toEqual(['a']);
    expect(mine.has('a')).toBe(false);
    expect(mine.has('b')).toBe(true);
  });

  test('memory-only 는 암호문을 만들지 않고, 열 수 없는 기존 암호문은 보존', () => {
    const v = AgentChatKeyVault.create(fakeSafe({ available: false }), 'win32');
    expect(v.keyStorage).toBe('memory-only');
    v.set('a', KEY);
    expect(v.has('a')).toBe(true);
    expect(v.ciphers()).toEqual({});
    v.loadEncrypted({ b: 'QUJD' });
    expect(v.has('b')).toBe(false);
    expect(v.ciphers()).toEqual({ b: 'QUJD' });
  });
});

/** 메모리 파일 IO */
function memIo() {
  const files = new Map<string, string>();
  return {
    files,
    io: {
      read: async (p: string) => files.get(p) ?? null,
      write: async (p: string, t: string) => {
        files.set(p, t);
      },
    },
  };
}

function service(io: ReturnType<typeof memIo>, safe = fakeSafe(), platform = 'win32') {
  return new AgentChatService({
    filePath: () => 'agent-chat.json',
    safeStorage: safe,
    platform,
    fetch: async () => {
      throw new Error('no network in tests');
    },
    io: io.io,
    newId,
  });
}

describe('서비스 — 파일·상태에 키가 없다', () => {
  test('encrypted: 파일에 암호문만, 다시 켜도 hasKey', async () => {
    const io = memIo();
    const s = service(io);
    const res = await s.saveProfile({ ...base, apiKey: KEY });
    expect(res).toMatchObject({ ok: true, profileId: 'id-1', keyCleared: false });
    const file = io.files.get('agent-chat.json')!;
    expect(file).not.toContain(KEY);
    expect(JSON.parse(file).profiles[0].key).toEqual(expect.any(String));
    // 상태·저장 결과에는 키도 암호문도 없다
    const cipher = JSON.parse(file).profiles[0].key;
    for (const json of [JSON.stringify(res), JSON.stringify(await s.state())]) {
      expect(json).not.toContain(KEY);
      expect(json).not.toContain(cipher);
    }
    const again = service(io);
    expect((await again.state()).profiles[0].hasKey).toBe(true);
    expect((await again.state()).keyStorage).toBe('encrypted');
    expect(again.transport).toBeDefined();
  });

  test('memory-only(Linux basic_text): 파일에 key 를 쓰지 않고 프로필은 저장', async () => {
    const io = memIo();
    const s = service(io, fakeSafe({ backend: 'basic_text' }), 'linux');
    await s.saveProfile({ ...base, apiKey: KEY });
    const st = await s.state();
    expect(st.keyStorage).toBe('memory-only');
    expect(st.profiles[0].hasKey).toBe(true);
    const file = JSON.parse(io.files.get('agent-chat.json')!);
    expect(file.profiles[0]).not.toHaveProperty('key');
    expect(io.files.get('agent-chat.json')).not.toContain(KEY);
    // 다시 켜면 키가 없다
    expect((await service(io, fakeSafe({ backend: 'basic_text' }), 'linux').state()).profiles[0].hasKey).toBe(false);
  });

  test('다른 PC 의 파일: 프로필은 남고 hasKey false', async () => {
    const io = memIo();
    await service(io, fakeSafe({ tag: 3 })).saveProfile({ ...base, apiKey: KEY });
    const st = await service(io).state();
    expect(st.profiles).toHaveLength(1);
    expect(st.profiles[0].hasKey).toBe(false);
  });

  test('주소를 바꾸면 키가 지워지고 파일에서도 사라짐, 삭제·active', async () => {
    const io = memIo();
    const s = service(io);
    await s.saveProfile({ ...base, apiKey: KEY });
    await s.saveProfile({ ...base, name: 'b', apiKey: 'second-key-xyz' });
    const r = await s.saveProfile({ ...base, id: 'id-1', baseUrl: 'https://other.example/v1' });
    expect(r).toMatchObject({ ok: true, keyCleared: true });
    expect(r.ok && r.state.profiles[0].hasKey).toBe(false);
    expect(JSON.parse(io.files.get('agent-chat.json')!).profiles[0]).not.toHaveProperty('key');
    expect((await s.setActive('id-2')).activeId).toBe('id-2');
    expect((await s.setActive('nope')).activeId).toBe('id-2');
    const st = await s.deleteProfile('id-2');
    expect(st.activeId).toBe('id-1');
    expect(io.files.get('agent-chat.json')).not.toContain('id-2');
  });

  test('깨진 파일이면 빈 상태로 시작', async () => {
    const io = memIo();
    io.files.set('agent-chat.json', '{{{');
    expect(await service(io).state()).toEqual({
      profiles: [],
      activeId: null,
      keyStorage: 'encrypted',
      instructions: AGENT_CHAT_DEFAULT_INSTRUCTIONS,
    });
  });

  test('쓰기 실패면 던지고 옛 상태 유지', async () => {
    const io = memIo();
    const s = service(io);
    await s.saveProfile(base);
    io.io.write = async () => {
      throw Object.assign(new Error('disk'), { code: 'EIO' });
    };
    await expect(s.saveProfile({ ...base, id: 'id-1', name: '바뀜', apiKey: KEY })).rejects.toThrow();
    const st = await s.state();
    expect(st.profiles[0].name).toBe(base.name);
    expect(st.profiles[0].hasKey).toBe(false);
  });
});

test('toAgentChatState 는 키 칸이 없다', () => {
  const st = toAgentChatState(
    {
      activeId: 'a',
      profiles: [
        {
          id: 'a',
          name: 'n',
          provider: 'anthropic',
          preset: 'custom',
          baseUrl: 'https://x.example',
          model: 'm',
          options: AGENT_CHAT_DEFAULT_OPTIONS,
        },
      ],
      instructions: AGENT_CHAT_DEFAULT_INSTRUCTIONS,
    },
    () => true,
    'encrypted',
  );
  expect(Object.keys(st.profiles[0]).sort()).toEqual([
    'baseUrl',
    'hasKey',
    'id',
    'model',
    'name',
    'options',
    'preset',
    'provider',
  ]);
  expect(st.profiles[0].options).toEqual(AGENT_CHAT_DEFAULT_OPTIONS);
});

describe('호출 상세 설정(options)', () => {
  const custom = {
    cacheTtl: '1h',
    stream: false,
    effort: 'high',
    thinking: 'adaptive',
    maxTokens: 4096,
    temperature: 0.7,
    topP: 0.9,
    frequencyPenalty: 0.5,
    presencePenalty: -0.5,
    extraBody: '{"top_k":40}',
    price: { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 },
  };

  test('옛 파일(options 없음)은 기본값으로 읽고, 파일 version 은 1 그대로', () => {
    const text = JSON.stringify({
      version: 1,
      activeId: 'a',
      profiles: [{ id: 'a', name: 'n', provider: 'anthropic', baseUrl: 'https://x.example', model: 'm' }],
    });
    const d = decodeAgentChatFile(text);
    expect(d.corrupted).toBe(false);
    expect(d.data.profiles[0].options).toEqual(AGENT_CHAT_DEFAULT_OPTIONS);
    expect(JSON.parse(encodeAgentChatFile(d.data, {})).version).toBe(1);
  });

  test('파일의 잘못된 값은 정규화(프로필은 버리지 않음)', () => {
    const text = JSON.stringify({
      version: 1,
      activeId: 'a',
      profiles: [
        {
          id: 'a',
          name: 'n',
          provider: 'anthropic',
          baseUrl: 'https://x.example',
          model: 'm',
          options: { effort: 'ultra', maxTokens: 5, temperature: 'hot', stream: false, extraBody: '[1]' },
        },
      ],
    });
    const d = decodeAgentChatFile(text);
    expect(d.corrupted).toBe(false);
    expect(d.data.profiles[0].options).toEqual({ ...AGENT_CHAT_DEFAULT_OPTIONS, stream: false });
  });

  test('새 프로필: 생략 = 기본값, 주면 정규화', () => {
    const a = create(EMPTY_AGENT_CHAT_DATA, base);
    expect(a.ok && a.data.profiles[0].options).toEqual(AGENT_CHAT_DEFAULT_OPTIONS);
    const b = create(EMPTY_AGENT_CHAT_DATA, { ...base, options: { ...custom, topP: 7, cacheTtl: '1d' } });
    expect(b.ok && b.data.profiles[0].options).toEqual({ ...custom, topP: null, cacheTtl: '5m' });
    // 잘못된 options 로 저장이 실패하지는 않는다(검증 실패 종류를 늘리지 않음)
    expect(create(EMPTY_AGENT_CHAT_DATA, { ...base, options: 'nonsense' })).toMatchObject({
      ok: true,
      data: { profiles: [{ options: AGENT_CHAT_DEFAULT_OPTIONS }] },
    });
  });

  test('수정: 생략 = 그대로, 주면 통째로 바꿈', () => {
    const a = create(EMPTY_AGENT_CHAT_DATA, { ...base, options: custom });
    if (!a.ok) throw new Error();
    const kept = create(a.data, { ...base, id: 'id-1', name: '새 이름' });
    expect(kept.ok && kept.data.profiles[0].options).toEqual(custom);
    const replaced = create(a.data, { ...base, id: 'id-1', options: { effort: 'low' } });
    expect(replaced.ok && replaced.data.profiles[0].options).toEqual({ ...AGENT_CHAT_DEFAULT_OPTIONS, effort: 'low' });
  });

  test('서비스: 저장·다시 읽기 왕복, 상태에 포함, 키·암호문은 여전히 없음', async () => {
    const io = memIo();
    const s = service(io);
    const res = await s.saveProfile({ ...base, apiKey: KEY, options: custom });
    expect(res.ok && res.state.profiles[0].options).toEqual(custom);
    const file = io.files.get('agent-chat.json')!;
    expect(JSON.parse(file).profiles[0].options).toEqual(custom);
    const cipher = JSON.parse(file).profiles[0].key;
    const again = await service(io).state();
    expect(again.profiles[0].options).toEqual(custom);
    for (const json of [JSON.stringify(res), JSON.stringify(again)]) {
      expect(json).not.toContain(KEY);
      expect(json).not.toContain(cipher);
    }
    // 생략하고 저장하면 유지
    const r2 = await s.saveProfile({ ...base, id: 'id-1', name: 'b' });
    expect(r2.ok && r2.state.profiles[0].options).toEqual(custom);
  });
});

describe('지시문(instructions)', () => {
  const custom = { extra: '짧게 답하세요.', custom: '고친 안내문\n둘째 줄', customBase: 'base-0123' };

  test('옛 파일(instructions 없음)은 기본값으로, 깨진 것으로 보지 않음', () => {
    const text = JSON.stringify({
      version: 1,
      activeId: 'a',
      profiles: [{ id: 'a', name: 'n', provider: 'anthropic', baseUrl: 'https://x.example', model: 'm' }],
    });
    const d = decodeAgentChatFile(text);
    expect(d.corrupted).toBe(false);
    expect(d.data.instructions).toEqual(AGENT_CHAT_DEFAULT_INSTRUCTIONS);
    expect(d.data.profiles.map((p) => p.id)).toEqual(['a']);
    expect(JSON.parse(encodeAgentChatFile(d.data, {})).version).toBe(1);
  });

  test('파일 왕복, 파일의 틀린 칸은 기본값', () => {
    const data: AgentChatStoreData = { ...EMPTY_AGENT_CHAT_DATA, instructions: custom };
    expect(decodeAgentChatFile(encodeAgentChatFile(data, {})).data.instructions).toEqual(custom);
    const bad = JSON.stringify({
      version: 1,
      activeId: null,
      profiles: [],
      instructions: { extra: 'x'.repeat(AGENT_CHAT_EXTRA_INSTRUCTIONS_MAX + 1), custom: 3, customBase: 'b' },
    });
    expect(decodeAgentChatFile(bad).data.instructions).toEqual(AGENT_CHAT_DEFAULT_INSTRUCTIONS);
  });

  test('applySaveInstructions: 준 칸만 바꾸고, 받을 수 없는 입력은 null', () => {
    const a = applySaveInstructions(EMPTY_AGENT_CHAT_DATA, { extra: '추가' })!;
    expect(a.instructions).toEqual({ extra: '추가', custom: null, customBase: '' });
    const b = applySaveInstructions(a, { custom: 'c', customBase: 'm' })!;
    expect(b.instructions).toEqual({ extra: '추가', custom: 'c', customBase: 'm' });
    expect(applySaveInstructions(b, { custom: null })!.instructions).toEqual({ extra: '추가', custom: null, customBase: '' });
    for (const bad of [
      null,
      'text',
      [],
      { extra: 3 },
      { extra: 'x'.repeat(AGENT_CHAT_EXTRA_INSTRUCTIONS_MAX + 1) },
      { custom: 'x'.repeat(AGENT_CHAT_CUSTOM_PROMPT_MAX + 1) },
      { customBase: 'm' },
      { other: 1 },
    ]) {
      expect(applySaveInstructions(b, bad)).toBeNull();
    }
    // 입력 data 는 바꾸지 않는다
    expect(EMPTY_AGENT_CHAT_DATA.instructions).toEqual(AGENT_CHAT_DEFAULT_INSTRUCTIONS);
  });

  test('서비스: 저장·다시 읽기, 상태에 포함, 프로필·키는 그대로, 키는 상태에 없음', async () => {
    const io = memIo();
    const s = service(io);
    await s.saveProfile({ ...base, apiKey: KEY });
    const st = await s.saveInstructions(custom);
    expect(st!.instructions).toEqual(custom);
    expect(st!.profiles[0].hasKey).toBe(true);
    const file = io.files.get('agent-chat.json')!;
    expect(JSON.parse(file).instructions).toEqual(custom);
    const cipher = JSON.parse(file).profiles[0].key;
    expect(cipher).toEqual(expect.any(String));
    const again = await service(io).state();
    expect(again.instructions).toEqual(custom);
    expect(again.profiles[0].hasKey).toBe(true);
    for (const json of [JSON.stringify(st), JSON.stringify(again)]) {
      expect(json).not.toContain(KEY);
      expect(json).not.toContain(cipher);
    }
    // 프로필 저장·active 바꾸기가 지시문을 지우지 않는다
    await s.saveProfile({ ...base, name: 'b' });
    await s.setActive('id-2');
    expect((await s.state()).instructions).toEqual(custom);
    expect(JSON.parse(io.files.get('agent-chat.json')!).instructions).toEqual(custom);
  });

  test('서비스: 받을 수 없는 입력은 null 이고 파일을 쓰지 않는다', async () => {
    const io = memIo();
    const s = service(io);
    expect(await s.saveInstructions({ extra: 3 })).toBeNull();
    expect(io.files.size).toBe(0);
  });

  test('서비스: 쓰기 실패면 null, 옛 상태 그대로', async () => {
    const io = memIo();
    const s = service(io);
    await s.saveInstructions({ extra: '처음' });
    io.io.write = async () => {
      throw Object.assign(new Error('disk'), { code: 'EIO' });
    };
    expect(await s.saveInstructions({ extra: '바뀜' })).toBeNull();
    expect((await s.state()).instructions.extra).toBe('처음');
  });
});
