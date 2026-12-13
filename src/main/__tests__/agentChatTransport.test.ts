/**
 * @jest-environment node
 */
// 앱 안 대화 — 전송 다리(주소·헤더·리다이렉트·크기·취소·시간 초과·문구 가림·모델 목록·스트리밍).
import { AGENT_CHAT_RESPONSE_MAX, AGENT_CHAT_TIMEOUT_MAX_MS, AGENT_CHAT_TIMEOUT_MS } from '../../shared/agentChat';
import {
  AGENT_CHAT_MODELS_TIMEOUT_MS,
  AGENT_CHAT_TEXT,
  AgentChatTransport,
  clampAgentChatTimeout,
  parseRetryAfter,
} from '../agentChat/transport';

const KEY = 'sk-ant-api03-SECRETSECRETSECRET-abc';

type Profile = { provider: 'anthropic' | 'openai-compatible'; baseUrl: string };

function setup(
  fetchImpl: (url: string, init: RequestInit) => Promise<Response>,
  profiles: Record<string, Profile> = { p: { provider: 'anthropic', baseUrl: 'https://api.anthropic.com/v1' } },
  keys: Record<string, string> = { p: KEY },
) {
  const calls: { url: string; init: RequestInit }[] = [];
  const warns: string[] = [];
  const t = new AgentChatTransport({
    fetch: (url, init) => {
      calls.push({ url, init });
      return fetchImpl(url, init);
    },
    getProfile: (id) => profiles[id] ?? null,
    getKey: (id) => keys[id],
    log: { warn: (...a: any[]) => warns.push(a.join(' ')) },
    now: () => Date.parse('2026-12-12T00:00:00Z'),
  });
  return { t, calls, warns };
}

const okFetch = (body = '{"ok":1}', init: ResponseInit = { status: 200 }) => async () => new Response(body, init);

/** signal 이 abort 되면 거절하는 fetch(응답이 오지 않음) */
const hangingFetch = async (_url: string, init: RequestInit) =>
  new Promise<Response>((_resolve, reject) => {
    init.signal!.addEventListener('abort', () => reject(new DOMException('The operation was aborted.', 'AbortError')));
  });

describe('주소와 헤더', () => {
  test('주소는 프로필의 것으로만, 렌더러가 넣은 헤더는 허용 목록만', async () => {
    const { t, calls } = setup(okFetch());
    const res = await t.request({
      requestId: 'r1',
      profileId: 'p',
      body: '{}',
      url: 'https://evil.example/steal',
      headers: {
        'anthropic-version': '2023-06-01',
        Authorization: 'Bearer renderer',
        'X-Api-Key': 'renderer',
        host: 'evil.example',
        'content-type': 'text/plain',
      },
    } as any);
    expect(res).toEqual({ ok: true, status: 200, body: '{"ok":1}' });
    expect(calls[0].url).toBe('https://api.anthropic.com/v1/messages');
    expect(calls[0].init.method).toBe('POST');
    expect(calls[0].init.redirect).toBe('error');
    expect(calls[0].init.headers).toEqual({
      'anthropic-version': '2023-06-01',
      'content-type': 'application/json',
      'x-api-key': KEY,
    });
  });

  test('OpenAI 호환은 Bearer, 키 없는 프로필은 인증 헤더 없음', async () => {
    const { t, calls } = setup(
      okFetch(),
      {
        o: { provider: 'openai-compatible', baseUrl: 'http://127.0.0.1:1234/v1' },
        n: { provider: 'openai-compatible', baseUrl: 'http://127.0.0.1:1234/v1/chat/completions' },
      },
      { o: 'local-key-123456' },
    );
    await t.request({ requestId: 'a', profileId: 'o', body: '{}' });
    await t.request({ requestId: 'b', profileId: 'n', body: '{}' });
    expect(calls[0].url).toBe('http://127.0.0.1:1234/v1/chat/completions');
    expect(calls[0].init.headers).toEqual({ 'content-type': 'application/json', authorization: 'Bearer local-key-123456' });
    expect(calls[1].url).toBe('http://127.0.0.1:1234/v1/chat/completions');
    expect(calls[1].init.headers).toEqual({ 'content-type': 'application/json' });
  });
});

describe('검증', () => {
  test.each([
    [null, 'invalid-request'],
    [{ requestId: '', profileId: 'p', body: '' }, 'invalid-request'],
    [{ requestId: 'x'.repeat(101), profileId: 'p', body: '' }, 'invalid-request'],
    [{ requestId: 'r', profileId: 'p', body: 3 }, 'invalid-request'],
    [{ requestId: 'r', profileId: 'missing', body: '{}' }, 'no-profile'],
  ])('%#', async (req, reason) => {
    const { t, calls } = setup(okFetch());
    expect(await t.request(req)).toMatchObject({ ok: false, reason });
    expect(calls).toHaveLength(0);
  });

  test('본문 상한 초과 = too-large', async () => {
    const { t } = setup(okFetch());
    const big = 'x'.repeat(48 * 1024 * 1024 + 1);
    expect(await t.request({ requestId: 'r', profileId: 'p', body: big })).toMatchObject({ ok: false, reason: 'too-large' });
  });

  test('시간 제한 자르기', () => {
    expect(clampAgentChatTimeout(undefined)).toBe(AGENT_CHAT_TIMEOUT_MS);
    expect(clampAgentChatTimeout(5)).toBe(1000);
    expect(clampAgentChatTimeout(1e9)).toBe(AGENT_CHAT_TIMEOUT_MAX_MS);
  });

  test('같은 requestId 가 진행 중이면 invalid-request', async () => {
    const { t } = setup(hangingFetch);
    const first = t.request({ requestId: 'dup', profileId: 'p', body: '{}' });
    expect(await t.request({ requestId: 'dup', profileId: 'p', body: '{}' })).toMatchObject({
      ok: false,
      reason: 'invalid-request',
    });
    t.cancel('dup');
    expect(await first).toMatchObject({ ok: false, reason: 'aborted' });
    expect(t.pendingCount).toBe(0);
  });
});

describe('응답', () => {
  test('2xx 가 아니어도 ok:true, Retry-After 초·날짜', async () => {
    const { t } = setup(okFetch('{"error":"rate"}', { status: 429, headers: { 'retry-after': '12' } }));
    expect(await t.request({ requestId: 'r', profileId: 'p', body: '{}' })).toEqual({
      ok: true,
      status: 429,
      body: '{"error":"rate"}',
      retryAfterMs: 12000,
    });
    const now = Date.parse('2026-12-12T00:00:00Z');
    expect(parseRetryAfter('Sat, 12 Dec 2026 00:00:30 GMT', now)).toBe(30000);
    expect(parseRetryAfter('99999', now)).toBe(300000);
    expect(parseRetryAfter('soon', now)).toBeUndefined();
    expect(parseRetryAfter(null, now)).toBeUndefined();
  });

  test('리다이렉트: fetch 가 거절(Electron redirect:error)해도, 3xx 응답이 와도 실패', async () => {
    const rejecting = setup(async () => {
      throw new Error("Attempted to redirect, but redirect policy was 'error'");
    });
    expect(await rejecting.t.request({ requestId: 'r', profileId: 'p', body: '{}' })).toEqual({
      ok: false,
      reason: 'network',
      message: AGENT_CHAT_TEXT.redirect,
    });
    const undici = setup(async () => {
      throw Object.assign(new TypeError('fetch failed'), { cause: new Error('unexpected redirect') });
    });
    expect(await undici.t.request({ requestId: 'r', profileId: 'p', body: '{}' })).toMatchObject({
      message: AGENT_CHAT_TEXT.redirect,
    });
    const r302 = setup(okFetch('', { status: 302, headers: { location: 'https://evil.example' } }));
    expect(await r302.t.request({ requestId: 'r', profileId: 'p', body: '{}' })).toEqual({
      ok: false,
      reason: 'network',
      message: AGENT_CHAT_TEXT.redirect,
    });
  });

  test('응답 상한 초과 = too-large(스트림을 끊음)', async () => {
    let pulled = 0;
    const chunk = new Uint8Array(1024 * 1024);
    const { t } = setup(async () => {
      const stream = new ReadableStream<Uint8Array>({
        pull(controller) {
          pulled++;
          if (pulled > 100) controller.close();
          else controller.enqueue(chunk);
        },
      });
      return new Response(stream, { status: 200 });
    });
    expect(await t.request({ requestId: 'r', profileId: 'p', body: '{}' })).toMatchObject({
      ok: false,
      reason: 'too-large',
    });
    expect(pulled).toBeLessThanOrEqual(AGENT_CHAT_RESPONSE_MAX / chunk.byteLength + 3);
  });

  test('취소 = aborted, 다른 창의 취소는 무시, 창 닫힘은 그 창 것만 취소', async () => {
    const { t } = setup(hangingFetch);
    const mine = t.request({ requestId: 'a', profileId: 'p', body: '{}' }, 1);
    const other = t.request({ requestId: 'b', profileId: 'p', body: '{}' }, 2);
    t.cancel('a', 2); // 다른 창 — 무시
    expect(t.pendingCount).toBe(2);
    t.cancelOwner(1);
    expect(await mine).toMatchObject({ ok: false, reason: 'aborted' });
    expect(t.pendingCount).toBe(1);
    t.cancel('b', 2);
    expect(await other).toMatchObject({ ok: false, reason: 'aborted' });
  });

  test('시간 초과 = timeout', async () => {
    const { t } = setup(hangingFetch);
    const started = Date.now();
    expect(await t.request({ requestId: 'r', profileId: 'p', body: '{}', timeoutMs: 1 })).toMatchObject({
      ok: false,
      reason: 'timeout',
    });
    expect(Date.now() - started).toBeGreaterThanOrEqual(900);
  });

  test('오류 문구·로그에 키가 없다', async () => {
    const { t, warns } = setup(async () => {
      throw new Error(`connect failed for key ${KEY}`);
    });
    const res = await t.request({ requestId: 'r', profileId: 'p', body: '{"secret-body":1}' });
    expect(res).toMatchObject({ ok: false, reason: 'network' });
    expect(JSON.stringify(res)).not.toContain(KEY);
    expect(JSON.stringify(res)).toContain('[REDACTED]');
    expect(warns.join('\n')).not.toContain(KEY);
    expect(warns.join('\n')).not.toContain('secret-body');
  });
});

describe('모델 목록', () => {
  const profiles: Record<string, Profile> = {
    p: { provider: 'anthropic', baseUrl: 'https://api.anthropic.com/v1' },
    o: { provider: 'openai-compatible', baseUrl: 'http://127.0.0.1:1234/v1' },
  };
  const keys = { p: KEY, o: 'local-key-123456' };

  test('주소 계산(두 종류, 대화 경로로 끝나는 주소 포함)·GET·헤더·본문 없음', async () => {
    const { t, calls } = setup(okFetch('{"data":[]}'), profiles, keys);
    expect(
      await t.models({ requestId: 'm1', provider: 'anthropic', baseUrl: 'https://api.anthropic.com/v1/', apiKey: KEY }),
    ).toEqual({ ok: true, status: 200, body: '{"data":[]}' });
    await t.models({ requestId: 'm2', provider: 'anthropic', baseUrl: 'https://proxy.example/v1/messages' });
    await t.models({ requestId: 'm3', provider: 'openai-compatible', baseUrl: 'http://127.0.0.1:1234/v1', apiKey: 'k-123456' });
    await t.models({ requestId: 'm4', provider: 'openai-compatible', baseUrl: 'http://127.0.0.1:1234/v1/chat/completions' });
    expect(calls.map((c) => c.url)).toEqual([
      'https://api.anthropic.com/v1/models?limit=1000',
      'https://proxy.example/v1/models?limit=1000',
      'http://127.0.0.1:1234/v1/models',
      'http://127.0.0.1:1234/v1/models',
    ]);
    for (const c of calls) {
      expect(c.init.method).toBe('GET');
      expect(c.init.body).toBeUndefined();
      expect(c.init.redirect).toBe('error');
    }
    expect(calls[0].init.headers).toEqual({ 'anthropic-version': '2023-06-01', 'x-api-key': KEY });
    expect(calls[1].init.headers).toEqual({ 'anthropic-version': '2023-06-01' });
    expect(calls[2].init.headers).toEqual({ authorization: 'Bearer k-123456' });
    expect(calls[3].init.headers).toEqual({});
  });

  test('키 고르기 네 경우 — 등록된 키는 종류·주소가 같을 때만', async () => {
    const { t, calls } = setup(okFetch('{}'), profiles, keys);
    // 1) apiKey 를 주면 그것(프로필 키보다 우선)
    await t.models({ requestId: 'a', provider: 'anthropic', baseUrl: 'https://api.anthropic.com/v1', profileId: 'p', apiKey: ' given-key-1 ' });
    // 2) profileId + 같은 종류·주소(끝의 / 는 정규화) → 등록된 키
    await t.models({ requestId: 'b', provider: 'anthropic', baseUrl: 'https://api.anthropic.com/v1/', profileId: 'p' });
    // 3) profileId + 다른 주소 → 키 없음
    await t.models({ requestId: 'c', provider: 'anthropic', baseUrl: 'https://evil.example/v1', profileId: 'p' });
    // 4) profileId + 다른 종류(같은 주소) → 키 없음
    await t.models({ requestId: 'd', provider: 'openai-compatible', baseUrl: 'https://api.anthropic.com/v1', profileId: 'p' });
    // 없는 프로필 → 키 없음, 빈 apiKey 는 「없음」
    await t.models({ requestId: 'e', provider: 'anthropic', baseUrl: 'https://api.anthropic.com/v1', profileId: 'zz', apiKey: '  ' });
    const h = calls.map((c) => c.init.headers as Record<string, string>);
    expect(h[0]['x-api-key']).toBe('given-key-1');
    expect(h[1]['x-api-key']).toBe(KEY);
    expect(h[2]).toEqual({ 'anthropic-version': '2023-06-01' });
    expect(h[3]).toEqual({});
    expect(h[4]).toEqual({ 'anthropic-version': '2023-06-01' });
    expect(calls[2].url).toBe('https://evil.example/v1/models?limit=1000');
    for (const i of [2, 3, 4]) expect(JSON.stringify(calls[i].init)).not.toContain(KEY);
  });

  test.each([
    [null],
    [{ requestId: '', provider: 'anthropic', baseUrl: 'https://a.example' }],
    [{ requestId: 'x'.repeat(101), provider: 'anthropic', baseUrl: 'https://a.example' }],
    [{ requestId: 'r', provider: 'gemini', baseUrl: 'https://a.example' }],
    [{ requestId: 'r', provider: 'anthropic', baseUrl: 'ftp://a.example' }],
    [{ requestId: 'r', provider: 'anthropic', baseUrl: 'https://a.example/v1?x=1' }],
    [{ requestId: 'r', provider: 'anthropic' }],
    [{ requestId: 'r', provider: 'anthropic', baseUrl: 'https://a.example', apiKey: 'a\nb' }],
    [{ requestId: 'r', provider: 'anthropic', baseUrl: 'https://a.example', apiKey: 'k'.repeat(8193) }],
    [{ requestId: 'r', provider: 'anthropic', baseUrl: 'https://a.example', apiKey: 5 }],
  ])('입력 검증 %#', async (req) => {
    const { t, calls } = setup(okFetch(), profiles, keys);
    expect(await t.models(req)).toMatchObject({ ok: false, reason: 'invalid-request' });
    expect(calls).toHaveLength(0);
  });

  test('리다이렉트·크기·취소·오류 문구 가림, 2xx 가 아니어도 본문과 함께', async () => {
    const req = { requestId: 'r', provider: 'anthropic', baseUrl: 'https://api.anthropic.com/v1', profileId: 'p' } as const;
    const r302 = setup(okFetch('', { status: 302, headers: { location: 'https://evil.example' } }), profiles, keys);
    expect(await r302.t.models(req)).toEqual({ ok: false, reason: 'network', message: AGENT_CHAT_TEXT.redirect });
    const e401 = setup(okFetch('{"error":"auth"}', { status: 401 }), profiles, keys);
    expect(await e401.t.models(req)).toEqual({ ok: true, status: 401, body: '{"error":"auth"}' });
    const big = setup(
      async () =>
        new Response(
          new ReadableStream<Uint8Array>({
            pull(c) {
              c.enqueue(new Uint8Array(1024 * 1024));
            },
          }),
          { status: 200 },
        ),
      profiles,
      keys,
    );
    expect(await big.t.models(req)).toMatchObject({ ok: false, reason: 'too-large' });
    const hang = setup(hangingFetch, profiles, keys);
    const pending = hang.t.models(req, 3);
    hang.t.cancel('r', 4); // 다른 창 — 무시
    expect(hang.t.pendingCount).toBe(1);
    hang.t.cancel('r', 3);
    expect(await pending).toMatchObject({ ok: false, reason: 'aborted' });
    const leaky = setup(
      async () => {
        throw new Error(`bad key ${KEY}`);
      },
      profiles,
      keys,
    );
    const res = await leaky.t.models(req);
    expect(res).toMatchObject({ ok: false, reason: 'network' });
    expect(JSON.stringify(res)).not.toContain(KEY);
    expect(leaky.warns.join('\n')).not.toContain(KEY);
    const given = await leaky.t.models({ ...req, profileId: undefined, apiKey: 'typed-secret-key-999' });
    expect(JSON.stringify(given)).not.toContain('typed-secret-key-999');
  });

  test('시간 제한은 30초 고정', async () => {
    jest.useFakeTimers();
    try {
      const { t } = setup(hangingFetch, profiles, keys);
      let settled: any;
      const p = t.models({ requestId: 'r', provider: 'anthropic', baseUrl: 'https://api.anthropic.com/v1' }).then((r) => {
        settled = r;
        return r;
      });
      await jest.advanceTimersByTimeAsync(AGENT_CHAT_MODELS_TIMEOUT_MS - 10);
      expect(settled).toBeUndefined();
      await jest.advanceTimersByTimeAsync(20);
      expect(await p).toMatchObject({ ok: false, reason: 'timeout' });
      expect(AGENT_CHAT_MODELS_TIMEOUT_MS).toBe(30_000);
    } finally {
      jest.useRealTimers();
    }
  });

  test('대화 요청과 같은 진행 중 표(같은 requestId 는 겹치지 못함)', async () => {
    const { t } = setup(hangingFetch, profiles, keys);
    const chat = t.request({ requestId: 'same', profileId: 'p', body: '{}' });
    expect(await t.models({ requestId: 'same', provider: 'anthropic', baseUrl: 'https://a.example' })).toMatchObject({
      ok: false,
      reason: 'invalid-request',
      message: AGENT_CHAT_TEXT.duplicate,
    });
    t.cancel('same');
    await chat;
  });
});

describe('스트리밍', () => {
  const enc = new TextEncoder();

  /** 조각들을 차례로 내보내는 응답. abort 되면 스트림이 오류로 끝난다. */
  function streamFetch(parts: Uint8Array[], init: ResponseInit, opts: { hangAfter?: boolean } = {}) {
    return async (_url: string, req: RequestInit) => {
      let i = 0;
      let ctrl!: ReadableStreamDefaultController<Uint8Array>;
      req.signal?.addEventListener('abort', () => {
        try {
          ctrl.error(new DOMException('The operation was aborted.', 'AbortError'));
        } catch {
          /* 이미 닫힘 */
        }
      });
      const stream = new ReadableStream<Uint8Array>({
        start(c) {
          ctrl = c;
        },
        pull(c) {
          if (i < parts.length) c.enqueue(parts[i++]);
          else if (!opts.hangAfter) c.close();
          else return new Promise<void>(() => {});
          return undefined;
        },
      });
      return new Response(stream, init);
    };
  }

  const SSE = { status: 200, headers: { 'content-type': 'text/event-stream; charset=utf-8' } };

  test('event-stream 이면 조각을 차례로 emit, streamed: true·body 빈 글, 한글이 경계에 걸려도 안 깨짐', async () => {
    const bytes = enc.encode('data: {"t":"안녕하세요"}\n\ndata: [DONE]\n\n');
    // 「안」(3바이트) 중간에서 자른다
    const cut = enc.encode('data: {"t":"').length + 1;
    const parts = [bytes.slice(0, cut), bytes.slice(cut, cut + 4), bytes.slice(cut + 4)];
    const { t } = setup(streamFetch(parts, { ...SSE, headers: { ...SSE.headers, 'retry-after': '3' } }));
    const got: { requestId: string; text: string }[] = [];
    const res = await t.request({ requestId: 's', profileId: 'p', body: '{}', stream: true }, 1, (c) => got.push(c));
    expect(res).toEqual({ ok: true, status: 200, body: '', streamed: true, retryAfterMs: 3000 });
    expect(got.length).toBeGreaterThanOrEqual(2);
    expect(got.every((c) => c.requestId === 's')).toBe(true);
    expect(got.map((c) => c.text).join('')).toBe('data: {"t":"안녕하세요"}\n\ndata: [DONE]\n\n');
    expect(got.some((c) => c.text.includes('\uFFFD'))).toBe(false);
    expect(t.pendingCount).toBe(0);
  });

  test('2xx 가 아니면·content-type 이 다르면·stream 이 아니면 본문으로 돌려주고 emit 없음', async () => {
    const body = enc.encode('{"error":"overloaded"}');
    const cases: [ResponseInit, any][] = [
      [{ status: 529, headers: { 'content-type': 'text/event-stream' } }, true],
      [{ status: 200, headers: { 'content-type': 'application/json' } }, true],
      [SSE, undefined],
      [SSE, false],
    ];
    for (const [init, stream] of cases) {
      const { t } = setup(streamFetch([body], init));
      const got: unknown[] = [];
      const res = await t.request({ requestId: 'r', profileId: 'p', body: '{}', stream }, 1, (c) => got.push(c));
      expect(res).toEqual({ ok: true, status: init.status, body: '{"error":"overloaded"}' });
      expect(got).toHaveLength(0);
    }
  });

  test('도중 취소 = aborted(이미 보낸 조각은 그대로), 다른 창의 취소는 무시', async () => {
    const { t } = setup(streamFetch([enc.encode('data: 1\n\n')], SSE, { hangAfter: true }));
    const got: unknown[] = [];
    const p = t.request({ requestId: 's', profileId: 'p', body: '{}', stream: true }, 1, (c) => got.push(c));
    for (let i = 0; i < 20 && got.length === 0; i++) await new Promise((r) => setTimeout(r, 5));
    expect(got).toHaveLength(1);
    t.cancel('s', 2);
    expect(t.pendingCount).toBe(1);
    t.cancel('s', 1);
    expect(await p).toMatchObject({ ok: false, reason: 'aborted' });
    expect(t.pendingCount).toBe(0);
  });

  test('도중 시간 초과 = timeout', async () => {
    const { t } = setup(streamFetch([enc.encode('data: 1\n\n')], SSE, { hangAfter: true }));
    const res = await t.request({ requestId: 's', profileId: 'p', body: '{}', stream: true, timeoutMs: 1 }, 1, () => {});
    expect(res).toMatchObject({ ok: false, reason: 'timeout' });
  });

  test('누적 크기 상한 초과 = too-large', async () => {
    const chunk = new Uint8Array(1024 * 1024).fill(0x61);
    const parts = Array.from({ length: AGENT_CHAT_RESPONSE_MAX / chunk.byteLength + 2 }, () => chunk);
    const { t } = setup(streamFetch(parts, SSE));
    let emitted = 0;
    const res = await t.request({ requestId: 's', profileId: 'p', body: '{}', stream: true }, 1, (c) => {
      emitted += c.text.length;
    });
    expect(res).toMatchObject({ ok: false, reason: 'too-large' });
    expect(emitted).toBeLessThanOrEqual(AGENT_CHAT_RESPONSE_MAX);
  });

  test('emit 이 던져도 전송은 끝까지', async () => {
    const { t } = setup(streamFetch([enc.encode('a'), enc.encode('b')], SSE));
    const res = await t.request({ requestId: 's', profileId: 'p', body: '{}', stream: true }, 1, () => {
      throw new Error('window gone');
    });
    expect(res).toMatchObject({ ok: true, streamed: true });
  });
});
