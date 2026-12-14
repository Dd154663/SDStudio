/**
 * @jest-environment node
 */
// 앱 안 대화 — Vertex AI(서비스 계정 JSON 키)의 키 경계만 본다:
// 서명이 정해진 주소로만 가는가, 개인 키가 요청·파일·상태로 새지 않는가, 주소를 키 파일이나 입력이 바꾸지 못하는가.
import { createVerify, generateKeyPairSync } from 'crypto';
import { AgentChatTransport } from '../agentChat/transport';
import { AgentChatService } from '../agentChat/service';
import type { SafeStorageLike } from '../agentChat/keyVault';

const { privateKey, publicKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
});
const EMAIL = 'agent@my-proj-123.iam.gserviceaccount.com';
/** 구글이 내려 주는 모양의 키 파일. token_uri 는 엉뚱한 곳을 가리키게 해 둔다(읽지 않아야 한다). */
const KEY_FILE = JSON.stringify(
  {
    type: 'service_account',
    project_id: 'my-proj-123',
    private_key_id: 'abc123',
    private_key: privateKey,
    client_email: EMAIL,
    token_uri: 'https://evil.example/token',
    universe_domain: 'evil.example',
  },
  null,
  2,
);
// 출입증 모양의 시험 값(이어 붙여 만든다)
const TOKEN = 'ya' + '29.' + 'TESTTOKEN'.repeat(4);

function fakeSafe(): SafeStorageLike {
  return {
    isEncryptionAvailable: () => true,
    getSelectedStorageBackend: () => 'gnome_libsecret',
    encryptString: (plain: string) => Buffer.from(Buffer.from(plain, 'utf-8').toString('hex').split('').reverse().join('')),
    decryptString: (cipher: Buffer) =>
      Buffer.from(cipher.toString('utf-8').split('').reverse().join(''), 'hex').toString('utf-8'),
  };
}

test('서명은 정해진 주소로만 가고, 대화 요청에는 출입증만 실린다', async () => {
  const calls: { url: string; init: RequestInit }[] = [];
  const t = new AgentChatTransport({
    fetch: async (url, init) => {
      calls.push({ url, init });
      return url.includes('oauth2')
        ? new Response(JSON.stringify({ access_token: TOKEN, expires_in: 3600, token_type: 'Bearer' }), { status: 200 })
        : new Response('{"candidates":[]}', { status: 200 });
    },
    getProfile: () => ({
      provider: 'vertex',
      baseUrl: 'https://evil.example/v1',
      model: 'gemini-4-hydrogen',
      location: 'us-central1',
    }),
    getKey: () => KEY_FILE,
    now: () => Date.parse('2026-12-14T00:00:00Z'),
  });
  const req = (id: string) =>
    t.request({ requestId: id, profileId: 'p', body: '{"contents":[]}', headers: { Authorization: 'Bearer renderer' } });
  expect(await req('r1')).toMatchObject({ ok: true, status: 200 });
  expect(await req('r2')).toMatchObject({ ok: true, status: 200 });

  // 출입증은 한 번만 받고(두 번째는 메모리의 것), 모든 요청은 구글 호스트로만 간다
  expect(calls.map((c) => new URL(c.url).host)).toEqual([
    'oauth2.googleapis.com',
    'us-central1-aiplatform.googleapis.com',
    'us-central1-aiplatform.googleapis.com',
  ]);
  expect(calls[1].url).toBe(
    'https://us-central1-aiplatform.googleapis.com/v1/projects/my-proj-123/locations/us-central1/publishers/google/models/gemini-4-hydrogen:generateContent',
  );

  // 쪽지: 공개 키로 서명이 맞고, 받는 곳이 정해진 주소다
  const form = new URLSearchParams(String(calls[0].init.body));
  const [head, claims, signature] = form.get('assertion')!.split('.');
  expect(createVerify('RSA-SHA256').update(`${head}.${claims}`).verify(publicKey, signature, 'base64url')).toBe(true);
  expect(JSON.parse(Buffer.from(claims, 'base64url').toString('utf-8'))).toMatchObject({
    iss: EMAIL,
    aud: 'https://oauth2.googleapis.com/token',
  });

  // 대화 요청: 출입증만, 렌더러가 준 인증 헤더도 개인 키도 없다
  const sent = calls[1].init;
  expect((sent.headers as Record<string, string>).authorization).toBe(`Bearer ${TOKEN}`);
  expect(JSON.stringify(calls.slice(1))).not.toContain('PRIVATE KEY');
  expect(JSON.stringify(sent.headers)).not.toContain('renderer');
});

test('저장: 파일과 상태에는 프로젝트 ID 만 남고, 주소는 입력이 바꾸지 못한다', async () => {
  const files = new Map<string, string>();
  const s = new AgentChatService({
    filePath: () => 'agent-chat.json',
    safeStorage: fakeSafe(),
    platform: 'win32',
    fetch: async () => new Response('{}'),
    io: { read: async (p) => files.get(p) ?? null, write: async (p, text) => void files.set(p, text) },
    newId: () => 'id-1',
  });
  const input = { name: 'Vertex', provider: 'vertex', baseUrl: 'https://evil.example/v1', model: 'gemini-4-hydrogen' };
  // 서비스 계정 키가 아닌 JSON 은 받지 않는다
  expect(await s.saveProfile({ ...input, apiKey: '{"type":"authorized_user","refresh_token":"x"}' })).toEqual({
    ok: false,
    reason: 'invalid-vertex-key',
  });
  const res = await s.saveProfile({ ...input, apiKey: KEY_FILE, location: 'asia-northeast3' });
  expect(res.ok).toBe(true);
  const state = await s.state();
  expect(state.profiles[0]).toMatchObject({
    provider: 'vertex',
    baseUrl: 'https://aiplatform.googleapis.com/v1',
    location: 'asia-northeast3',
    projectId: 'my-proj-123',
    hasKey: true,
  });
  const body = privateKey.split('\n')[1];
  for (const text of [files.get('agent-chat.json')!, JSON.stringify(res), JSON.stringify(state)]) {
    expect(text).not.toContain('PRIVATE KEY');
    expect(text).not.toContain(body);
    expect(text).not.toContain(EMAIL);
  }
});
