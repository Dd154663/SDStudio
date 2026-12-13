/**
 * @jest-environment node
 */
// 앱 안 대화 — 제공자 프리셋(종류)과 요청 형식: 프리셋 추정, 프로필 파일의 preset 칸(옛 파일 호환),
// 형식별 주소·인증 헤더, 전송 다리의 Responses 경로, 키 모양 가리기, 추가 본문의 예약 칸.
import {
  AGENT_CHAT_EXTRA_BODY_RESERVED,
  AGENT_CHAT_PROVIDER_KINDS,
  agentChatAuthHeader,
  agentChatEndpoint,
  agentChatModelPathName,
  agentChatModelsEndpoint,
  isAgentChatProviderKind,
  normalizeAgentChatBaseUrl,
  parseAgentChatExtraBody,
  redactAgentChatMessage,
} from '../../shared/agentChat';
import {
  AGENT_CHAT_COMPAT_SERVICES,
  AGENT_CHAT_PRESETS,
  agentChatPreset,
  agentChatPresetDefaultModel,
  isAgentChatPresetId,
  resolveAgentChatPreset,
} from '../../shared/agentChatPresets';
import { applySaveProfile, decodeAgentChatFile, EMPTY_AGENT_CHAT_DATA, encodeAgentChatFile } from '../agentChat/profileStore';
import { AgentChatTransport } from '../agentChat/transport';

const CLAUDE_URL = 'https://api.anthropic.com/v1';
const OPENAI_URL = 'https://api.openai.com/v1';
const GEMINI_URL = 'https://generativelanguage.googleapis.com/v1beta';
const OPENROUTER_URL = 'https://openrouter.ai/api/v1';

describe('프리셋 표', () => {
  test('프리셋의 형식은 모두 아는 형식이고, 주소가 정해진 프리셋은 형식이 하나다', () => {
    for (const p of AGENT_CHAT_PRESETS) {
      expect(p.providers).toContain(p.provider);
      for (const k of p.providers) expect(isAgentChatProviderKind(k)).toBe(true);
      if (p.fixedUrl) {
        expect(p.providers).toHaveLength(1);
        expect(p.baseUrl).toMatch(/^https:\/\//);
      }
    }
    // 「커스텀」은 서비스 전용 보정(openrouter)을 뺀 모든 형식을 고를 수 있다
    expect([...agentChatPreset('custom').providers].sort()).toEqual(
      AGENT_CHAT_PROVIDER_KINDS.filter((k) => k !== 'openrouter').sort(),
    );
  });

  test('「외부 프로바이더」 묶음: OpenRouter 는 주소가 정해져 있고 추천 모델 없이 목록에서 고른다', () => {
    expect(agentChatPreset('openrouter')).toMatchObject({
      provider: 'openrouter',
      baseUrl: OPENROUTER_URL,
      fixedUrl: true,
      models: [],
      group: 'external',
    });
    expect(AGENT_CHAT_PRESETS.filter((p) => p.group === 'external').map((p) => p.id)).toEqual(['openrouter']);
    expect(agentChatEndpoint('openrouter', OPENROUTER_URL)).toBe(`${OPENROUTER_URL}/chat/completions`);
    expect(agentChatModelsEndpoint('openrouter', OPENROUTER_URL)).toBe(`${OPENROUTER_URL}/models`);
    expect(agentChatAuthHeader('openrouter', 'k')).toEqual(['authorization', 'Bearer k']);
  });

  test('「OpenAI 호환」의 빠른 채우기 주소는 모두 그대로 저장할 수 있는 주소다(겹치는 것 없음)', () => {
    const urls = AGENT_CHAT_COMPAT_SERVICES.map((s) => s.baseUrl);
    for (const url of urls) expect(normalizeAgentChatBaseUrl(url)).toBe(url);
    expect(new Set(urls).size).toBe(urls.length);
    expect(new Set(AGENT_CHAT_COMPAT_SERVICES.map((s) => s.id)).size).toBe(urls.length);
    // 주소가 정해진 프리셋의 것은 넣지 않는다
    for (const p of AGENT_CHAT_PRESETS) if (p.fixedUrl) expect(urls).not.toContain(p.baseUrl);
  });

  test('기본 모델: Claude 는 그대로, OpenAI 는 gpt-6.3-astra(2026-12-13 사용자 결정), 직접 입력 프리셋은 비어 있다', () => {
    expect(agentChatPresetDefaultModel('claude')).toBe('claude-opus-5-5');
    expect(agentChatPresetDefaultModel('openai')).toBe('gpt-6.3-astra');
    expect(agentChatPresetDefaultModel('gemini')).toBe('gemini-4-hydrogen');
    expect(agentChatPreset('gemini')).toMatchObject({ provider: 'gemini', baseUrl: GEMINI_URL, fixedUrl: true });
    expect(agentChatPresetDefaultModel('openai-compatible')).toBe('');
    expect(agentChatPresetDefaultModel('custom')).toBe('');
    expect(agentChatPreset('openai')).toMatchObject({ provider: 'openai-responses', baseUrl: OPENAI_URL, fixedUrl: true });
    expect(isAgentChatPresetId('openai')).toBe(true);
    expect(isAgentChatPresetId('gemini')).toBe(true);
    expect(isAgentChatPresetId('cohere')).toBe(false);
  });
});

describe('프리셋 추정(resolveAgentChatPreset)', () => {
  test.each([
    // [준 값, 형식, 주소, 결과]
    [undefined, 'anthropic', CLAUDE_URL, 'claude'],
    [undefined, 'anthropic', 'https://proxy.example/v1', 'custom'],
    [undefined, 'openai-responses', OPENAI_URL, 'openai'],
    [undefined, 'openai-responses', 'https://gw.example/v1', 'custom'],
    [undefined, 'gemini', GEMINI_URL, 'gemini'],
    [undefined, 'openrouter', OPENROUTER_URL, 'openrouter'],
    // 옛 프로필: Chat Completions 형식에 OpenRouter 주소 — 형식을 자동으로 바꾸지 않는다
    [undefined, 'openai-compatible', OPENROUTER_URL, 'openai-compatible'],
    ['openrouter', 'openai-compatible', OPENROUTER_URL, 'openai-compatible'],
    [undefined, 'gemini', 'https://gw.example/v1beta', 'custom'],
    ['gemini', 'openai-compatible', GEMINI_URL, 'openai-compatible'],
    // 옛 프로필: Chat Completions 형식에 OpenAI 주소 — 형식을 자동으로 바꾸지 않는다
    [undefined, 'openai-compatible', OPENAI_URL, 'openai-compatible'],
    [undefined, 'openai-compatible', 'http://127.0.0.1:11434/v1', 'openai-compatible'],
    // 맞는 값은 그대로
    ['custom', 'anthropic', CLAUDE_URL, 'custom'],
    ['custom', 'openai-compatible', 'http://127.0.0.1:1234/v1', 'custom'],
    ['claude', 'anthropic', CLAUDE_URL, 'claude'],
    // 맞지 않는 값은 추정으로
    ['claude', 'anthropic', 'https://proxy.example/v1', 'custom'],
    ['claude', 'openai-compatible', CLAUDE_URL, 'openai-compatible'],
    ['openai', 'openai-compatible', OPENAI_URL, 'openai-compatible'],
    ['nope', 'openai-responses', OPENAI_URL, 'openai'],
    [42, 'anthropic', CLAUDE_URL, 'claude'],
  ])('%j + %s + %s → %s', (raw, provider, baseUrl, expected) => {
    expect(resolveAgentChatPreset(raw, provider as any, baseUrl)).toBe(expected);
  });
});

describe('프로필 저장소의 preset 칸', () => {
  const save = (input: unknown) => applySaveProfile(EMPTY_AGENT_CHAT_DATA, input, { hasKey: () => false, newId: () => 'id-1' });

  test('저장: 준 preset 이 형식·주소와 맞으면 그대로, 없거나 맞지 않으면 추정', () => {
    const openai = save({ name: 'o', provider: 'openai-responses', preset: 'openai', baseUrl: OPENAI_URL, model: 'gpt-6.3-astra' });
    expect(openai.ok && openai.data.profiles[0]).toMatchObject({ provider: 'openai-responses', preset: 'openai' });
    const custom = save({ name: 'c', provider: 'openai-responses', preset: 'custom', baseUrl: OPENAI_URL, model: 'm' });
    expect(custom.ok && custom.data.profiles[0].preset).toBe('custom');
    const none = save({ name: 'n', provider: 'anthropic', baseUrl: CLAUDE_URL, model: 'm' });
    expect(none.ok && none.data.profiles[0].preset).toBe('claude');
    const wrong = save({ name: 'w', provider: 'anthropic', preset: 'openai', baseUrl: 'https://proxy.example', model: 'm' });
    expect(wrong.ok && wrong.data.profiles[0].preset).toBe('custom');
  });

  test('모르는 형식은 저장하지 않는다', () => {
    expect(save({ name: 'g', provider: 'cohere', baseUrl: 'https://x.example', model: 'm' })).toEqual({
      ok: false,
      reason: 'invalid-provider',
    });
  });

  test('preset 이 없는 옛 파일도 읽는다(추정해서 채운다) — 다시 쓰면 preset 이 실린다', () => {
    const old = JSON.stringify({
      version: 1,
      activeId: 'a',
      profiles: [
        { id: 'a', name: 'Claude', provider: 'anthropic', baseUrl: CLAUDE_URL, model: 'claude-opus-5-5', key: 'QUJD' },
        { id: 'b', name: 'Old OpenAI', provider: 'openai-compatible', baseUrl: OPENAI_URL, model: 'gpt-x' },
        { id: 'c', name: 'Bad preset', provider: 'anthropic', preset: 'openai', baseUrl: 'https://proxy.example', model: 'm' },
      ],
    });
    const decoded = decodeAgentChatFile(old);
    expect(decoded.corrupted).toBe(false);
    expect(decoded.data.profiles.map((p) => [p.id, p.provider, p.preset])).toEqual([
      ['a', 'anthropic', 'claude'],
      ['b', 'openai-compatible', 'openai-compatible'],
      ['c', 'anthropic', 'custom'],
    ]);
    expect(decoded.keys).toEqual({ a: 'QUJD' });
    const again = JSON.parse(encodeAgentChatFile(decoded.data, decoded.keys));
    expect(again.version).toBe(1);
    expect(again.profiles.map((p: any) => p.preset)).toEqual(['claude', 'openai-compatible', 'custom']);
    expect(again.profiles[0].key).toBe('QUJD');
  });

  test('Responses 형식 프로필을 쓰고 다시 읽는다', () => {
    const r = save({ name: 'o', provider: 'openai-responses', preset: 'openai', baseUrl: OPENAI_URL, model: 'gpt-6.3-astra' });
    if (!r.ok) throw new Error('save failed');
    const back = decodeAgentChatFile(encodeAgentChatFile(r.data, {}));
    expect(back.corrupted).toBe(false);
    expect(back.data.profiles[0]).toMatchObject({ provider: 'openai-responses', preset: 'openai', model: 'gpt-6.3-astra' });
  });
});

describe('형식별 주소와 인증', () => {
  test('대화 주소: Responses 는 /responses(이미 그 경로로 끝나면 그대로)', () => {
    expect(agentChatEndpoint('openai-responses', OPENAI_URL)).toBe(`${OPENAI_URL}/responses`);
    expect(agentChatEndpoint('openai-responses', `${OPENAI_URL}/responses/`)).toBe(`${OPENAI_URL}/responses`);
    expect(agentChatEndpoint('openai-compatible', OPENAI_URL)).toBe(`${OPENAI_URL}/chat/completions`);
    expect(agentChatEndpoint('anthropic', CLAUDE_URL)).toBe(`${CLAUDE_URL}/messages`);
  });

  test('모델 목록 주소와 인증 헤더', () => {
    expect(agentChatModelsEndpoint('openai-responses', OPENAI_URL)).toBe(`${OPENAI_URL}/models`);
    expect(agentChatModelsEndpoint('openai-responses', `${OPENAI_URL}/responses`)).toBe(`${OPENAI_URL}/models`);
    expect(agentChatAuthHeader('openai-responses', 'k')).toEqual(['authorization', 'Bearer k']);
    expect(agentChatAuthHeader('openai-responses', '')).toBeNull();
  });

  test('전송 다리: Responses 프로필의 요청은 프로필 주소의 /responses 로, Bearer 인증으로 나간다', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const t = new AgentChatTransport({
      fetch: async (url, init) => {
        calls.push({ url, init });
        return new Response('{"ok":1}', { status: 200 });
      },
      getProfile: (id) => (id === 'p' ? { provider: 'openai-responses', baseUrl: OPENAI_URL } : null),
      getKey: () => 'mock-key-123456',
    });
    const res = await t.request({ requestId: 'r1', profileId: 'p', body: '{}', headers: { 'anthropic-version': 'x', 'x-evil': '1' } });
    expect(res).toMatchObject({ ok: true, status: 200 });
    expect(calls[0].url).toBe(`${OPENAI_URL}/responses`);
    const headers = calls[0].init.headers as Record<string, string>;
    expect(headers.authorization).toBe('Bearer mock-key-123456');
    expect(headers).not.toHaveProperty('x-api-key');
    expect(headers).not.toHaveProperty('x-evil');

    const models = await t.models({ requestId: 'r2', provider: 'openai-responses', baseUrl: OPENAI_URL, profileId: 'p' });
    expect(models).toMatchObject({ ok: true });
    expect(calls[1].url).toBe(`${OPENAI_URL}/models`);
    expect((calls[1].init.headers as Record<string, string>).authorization).toBe('Bearer mock-key-123456');
  });
});

describe('Gemini 의 주소(모델 이름이 경로에 들어간다)', () => {
  test('대화 주소: 한 번에는 :generateContent, 스트리밍은 :streamGenerateContent?alt=sse', () => {
    expect(agentChatEndpoint('gemini', GEMINI_URL, { model: 'gemini-4-hydrogen' })).toBe(
      `${GEMINI_URL}/models/gemini-4-hydrogen:generateContent`,
    );
    expect(agentChatEndpoint('gemini', `${GEMINI_URL}/`, { model: 'models/gemini-4-neon', stream: true })).toBe(
      `${GEMINI_URL}/models/gemini-4-neon:streamGenerateContent?alt=sse`,
    );
    expect(agentChatModelsEndpoint('gemini', GEMINI_URL)).toBe(`${GEMINI_URL}/models?pageSize=1000`);
    expect(agentChatAuthHeader('gemini', 'k')).toEqual(['x-goog-api-key', 'k']);
    expect(agentChatAuthHeader('gemini', '')).toBeNull();
  });

  test.each([
    ['gemini-4-hydrogen', 'gemini-4-hydrogen'],
    ['  models/gemini-3.8-flash  ', 'gemini-3.8-flash'],
    ['gemini_exp-1206', 'gemini_exp-1206'],
    // 앞의 models/ 는 한 번만 뗀다
    ['models/models/x', null],
    ['../other', null],
    ['..', null],
    ['a/b', null],
    ['a:generateContent', null],
    ['a?alt=sse', null],
    ['a#b', null],
    ['a%2Fb', null],
    ['a b', null],
    ['', null],
    [undefined, null],
    [42, null],
  ])('모델 이름 %j → %j', (raw, expected) => {
    expect(agentChatModelPathName(raw)).toBe(expected);
    expect(agentChatEndpoint('gemini', GEMINI_URL, { model: raw }) === null).toBe(expected === null);
  });

  function geminiTransport(model: string | undefined) {
    const calls: { url: string; init: RequestInit }[] = [];
    const t = new AgentChatTransport({
      fetch: async (url, init) => {
        calls.push({ url, init });
        return new Response('data: {}\n\n', { status: 200, headers: { 'content-type': 'text/event-stream' } });
      },
      getProfile: (id) => (id === 'p' ? { provider: 'gemini', baseUrl: GEMINI_URL, model } : null),
      getKey: () => 'mock-key-123456',
    });
    return { t, calls };
  }

  test('전송 다리: 주소의 모델은 저장된 프로필의 것, 인증은 x-goog-api-key, 스트리밍 주소는 조각을 받을 창이 있을 때만', async () => {
    const { t, calls } = geminiTransport('gemini-4-hydrogen');
    const once = await t.request({ requestId: 'r1', profileId: 'p', body: '{"contents":[]}', headers: { authorization: 'x' } });
    expect(once).toMatchObject({ ok: true, status: 200 });
    expect(calls[0].url).toBe(`${GEMINI_URL}/models/gemini-4-hydrogen:generateContent`);
    const headers = calls[0].init.headers as Record<string, string>;
    expect(headers['x-goog-api-key']).toBe('mock-key-123456');
    expect(headers).not.toHaveProperty('authorization');
    expect(headers).not.toHaveProperty('x-api-key');
    // 키는 주소에 싣지 않는다
    expect(calls[0].url).not.toContain('mock-key');

    const chunks: string[] = [];
    const streamed = await t.request({ requestId: 'r2', profileId: 'p', body: '{}', stream: true }, null, (c) => chunks.push(c.text));
    expect(streamed).toMatchObject({ ok: true, streamed: true });
    expect(calls[1].url).toBe(`${GEMINI_URL}/models/gemini-4-hydrogen:streamGenerateContent?alt=sse`);
    expect(chunks.join('')).toBe('data: {}\n\n');

    // 조각을 받을 길이 없으면 스트리밍 주소로 보내지 않는다
    await t.request({ requestId: 'r3', profileId: 'p', body: '{}', stream: true });
    expect(calls[2].url).toBe(`${GEMINI_URL}/models/gemini-4-hydrogen:generateContent`);
  });

  test.each([['../../v1/other'], ['a:streamGenerateContent'], [''], [undefined]])(
    '전송 다리: 주소에 쓸 수 없는 모델 이름(%j)이면 보내지 않는다',
    async (model) => {
      const { t, calls } = geminiTransport(model);
      const res = await t.request({ requestId: 'r1', profileId: 'p', body: '{}' });
      expect(res).toMatchObject({ ok: false, reason: 'invalid-request' });
      expect(calls).toHaveLength(0);
    },
  );
});

describe('키 모양 가리기와 예약 칸', () => {
  test('키 원문을 몰라도 알려진 키 모양은 가린다(OpenAI·Google·xAI)', () => {
    expect(redactAgentChatMessage('bad key sk-proj-abcdefgh12345678XYZ here')).toBe('bad key sk-proj-abc[REDACTED] here');
    expect(redactAgentChatMessage('API key not valid: AIzaSyA1234567890abcdefghijklmnopqrstuv.')).toBe(
      'API key not valid: AIzaSyA1[REDACTED].',
    );
    expect(redactAgentChatMessage('Incorrect API key provided: xai-ABCDEFGHIJKLMNOPQRSTUVWX')).toBe(
      'Incorrect API key provided: xai-ABCD[REDACTED]',
    );
    // 짧은 글은 키로 보지 않는다
    expect(redactAgentChatMessage('AIza short, xai-short')).toBe('AIza short, xai-short');
  });

  test('추가 본문은 모든 형식의 대화·안내문 칸을 덮지 못한다', () => {
    for (const k of ['model', 'messages', 'tools', 'system', 'stream', 'input', 'instructions', 'contents', 'systemInstruction']) {
      expect(AGENT_CHAT_EXTRA_BODY_RESERVED).toContain(k);
    }
    expect(
      parseAgentChatExtraBody('{"input":1,"instructions":2,"contents":3,"systemInstruction":4,"service_tier":"flex"}'),
    ).toEqual({ service_tier: 'flex' });
  });
});
