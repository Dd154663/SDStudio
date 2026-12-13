// 앱 안 대화 — 제공자 어댑터(요청 본문·응답 해석·도구 결과 메시지)와 재시도 판정·대기.
import { AGENT_CHAT_DEFAULT_OPTIONS } from '../../../shared/agentChat';
import {
  anthropicUsage,
  buildTurnRequest,
  openaiUsage,
  parseTurnResponse,
  ProviderHttpError,
  toolDefsFromEndpoint,
  toolResultMessages,
  userTextMessage,
  withHistoryCacheMark,
} from '../agentChat/providers';
import type { ToolDef } from '../agentChat/providers';
import {
  ChatAbortedError,
  isRetryableError,
  retryDelayMs,
  sleepAbortable,
  TransportError,
  withRetry,
} from '../agentChat/retry';

const TOOLS: ToolDef[] = [
  { name: 'a', description: 'A', parameters: { type: 'object', properties: {} } },
  { name: 'b', description: 'B', parameters: { type: 'object', properties: { x: { type: 'string' } } } },
];

describe('buildTurnRequest — anthropic', () => {
  test('헤더·system 블록·마지막 도구의 캐시 표시·max_tokens 기본', () => {
    const { headers, body } = buildTurnRequest('anthropic', {
      model: 'claude-opus-5-5',
      system: 'SYS',
      messages: [userTextMessage('anthropic', 'hi')],
      tools: TOOLS,
      tuning: { temperature: 0.5 },
    });
    expect(headers).toEqual({ 'anthropic-version': '2023-06-01' });
    const j = JSON.parse(body);
    expect(j.model).toBe('claude-opus-5-5');
    expect(j.max_tokens).toBe(16000);
    expect(j.system).toEqual([{ type: 'text', text: 'SYS', cache_control: { type: 'ephemeral' } }]);
    expect(j.tools).toHaveLength(2);
    expect(j.tools[0]).toEqual({ name: 'a', description: 'A', input_schema: TOOLS[0].parameters });
    expect(j.tools[1].cache_control).toEqual({ type: 'ephemeral' });
    expect(j.tools[1].input_schema).toEqual(TOOLS[1].parameters);
    // 지금 Claude 모델은 기본값이 아닌 temperature 를 거절한다 — 싣지 않는다
    expect(j.temperature).toBeUndefined();
    expect(j.thinking).toBeUndefined();
    // 대화 기록 캐시: 마지막 메시지의 글이 블록으로 바뀌어 5분 표시
    expect(j.messages).toEqual([{ role: 'user', content: [{ type: 'text', text: 'hi', cache_control: { type: 'ephemeral' } }] }]);
    expect(j.stream).toBeUndefined();
    expect(j.output_config).toBeUndefined();
  });

  test('system 여러 블록은 마지막에만 캐시 표시', () => {
    const j = JSON.parse(buildTurnRequest('anthropic', { model: 'm', system: ['x', 'y'], messages: [], tools: [] }).body);
    expect(j.system[0].cache_control).toBeUndefined();
    expect(j.system[1].cache_control).toEqual({ type: 'ephemeral' });
    expect(j.tools).toBeUndefined();
  });

  test('adaptive thinking — 옛 budget 형식 없음, temperature 빠짐, max_tokens 16000', () => {
    const j = JSON.parse(
      buildTurnRequest('anthropic', {
        model: 'm',
        system: 's',
        messages: [],
        tools: TOOLS,
        tuning: { thinking: 'adaptive', temperature: 1 },
      }).body,
    );
    expect(j.thinking).toEqual({ type: 'adaptive' });
    expect(j.temperature).toBeUndefined();
    expect(j.max_tokens).toBe(16000);
    expect(JSON.stringify(j)).not.toContain('budget_tokens');
  });

  test('maxTokens 지정', () => {
    const j = JSON.parse(buildTurnRequest('anthropic', { model: 'm', system: 's', messages: [], tools: [], tuning: { maxTokens: 1000 } }).body);
    expect(j.max_tokens).toBe(1000);
  });
});

describe('buildTurnRequest — openai-compatible', () => {
  test('system 맨 앞·function 도구·max_tokens 는 있을 때만·싣지 않는 칸', () => {
    const { headers, body } = buildTurnRequest('openai-compatible', {
      model: 'gpt',
      system: 'SYS',
      messages: [{ role: 'user', content: 'hi' }],
      tools: TOOLS,
    });
    expect(headers).toEqual({});
    const j = JSON.parse(body);
    expect(j.messages[0]).toEqual({ role: 'system', content: 'SYS' });
    expect(j.messages[1]).toEqual({ role: 'user', content: 'hi' });
    expect(j.tools[0]).toEqual({ type: 'function', function: { name: 'a', description: 'A', parameters: TOOLS[0].parameters } });
    expect(j.max_tokens).toBeUndefined();
    for (const k of ['service_tier', 'tool_choice', 'reasoning_effort', 'frequency_penalty', 'presence_penalty', 'thinking']) {
      expect(j[k]).toBeUndefined();
    }
    expect(JSON.stringify(j)).not.toContain('cache_control');
    const j2 = JSON.parse(buildTurnRequest('openai-compatible', { model: 'g', system: 's', messages: [], tools: [], tuning: { maxTokens: 50 } }).body);
    expect(j2.max_tokens).toBe(50);
    expect(j2.tools).toBeUndefined();
  });
});

describe('parseTurnResponse — anthropic', () => {
  test('글·도구 호출·usage·thinking 블록 보존', () => {
    const content = [
      { type: 'thinking', thinking: '', signature: 'sig' },
      { type: 'text', text: 'Let me look.' },
      { type: 'tool_use', id: 'toolu_1', name: 'scene_read', input: { name: 'x' } },
    ];
    const r = parseTurnResponse(
      'anthropic',
      200,
      JSON.stringify({
        content,
        stop_reason: 'tool_use',
        usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 100, cache_creation_input_tokens: 7 },
      }),
    );
    expect(r.text).toBe('Let me look.');
    expect(r.toolCalls).toEqual([{ id: 'toolu_1', name: 'scene_read', args: { name: 'x' } }]);
    expect(r.stop).toBe('tool');
    expect(r.finishReason).toBe('tool_use');
    expect(r.usage).toEqual({ inputTokens: 10, outputTokens: 5, totalTokens: 122, cacheReadTokens: 100, cacheWriteTokens: 7 });
    expect(r.rawAssistantMessage).toEqual({ role: 'assistant', content });
  });

  test.each([
    ['end_turn', 'end'],
    ['tool_use', 'tool'],
    ['max_tokens', 'length'],
    ['model_context_window_exceeded', 'length'],
    ['refusal', 'refusal'],
    ['pause_turn', 'other'],
    ['stop_sequence', 'other'],
  ])('stop %s → %s', (reason, stop) => {
    const r = parseTurnResponse('anthropic', 200, JSON.stringify({ content: [{ type: 'text', text: 'x' }], stop_reason: reason }));
    expect(r.stop).toBe(stop);
  });

  test('도구 호출이 있는데 end 로 오면 tool', () => {
    const r = parseTurnResponse(
      'anthropic',
      200,
      JSON.stringify({ content: [{ type: 'tool_use', id: 't', name: 'n', input: {} }], stop_reason: 'end_turn' }),
    );
    expect(r.stop).toBe('tool');
  });

  test('인자가 글이면 JSON 해석, 실패하면 해석 실패 표시', () => {
    const r = parseTurnResponse(
      'anthropic',
      200,
      JSON.stringify({
        content: [
          { type: 'tool_use', id: 't1', name: 'n', input: '{"a":1}' },
          { type: 'tool_use', id: 't2', name: 'n', input: '{bad' },
          { type: 'tool_use', id: 't3', name: 'n', input: '[1]' },
        ],
        stop_reason: 'tool_use',
      }),
    );
    expect(r.toolCalls[0]).toEqual({ id: 't1', name: 'n', args: { a: 1 } });
    expect(r.toolCalls[1].argsError).toBeTruthy();
    expect(r.toolCalls[2].argsError).toBeTruthy();
  });

  test('2xx 아님 → ProviderHttpError(오류 문구 뽑기·500자 이내·키 가림)', () => {
    const body = JSON.stringify({ type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } });
    try {
      parseTurnResponse('anthropic', 529, body, 2000);
      throw new Error('no');
    } catch (e: any) {
      expect(e).toBeInstanceOf(ProviderHttpError);
      expect(e.status).toBe(529);
      expect(e.retryAfterMs).toBe(2000);
      expect(e.message).toContain('Overloaded');
    }
    try {
      parseTurnResponse('anthropic', 401, `bad key sk-ant-abcdefgh1234567890XYZ ${'x'.repeat(900)}`);
    } catch (e: any) {
      expect(e.message.length).toBeLessThanOrEqual(501);
      expect(e.message).not.toContain('1234567890XYZ');
    }
  });

  test('JSON 아님·메시지 없음 → 일반 Error', () => {
    expect(() => parseTurnResponse('anthropic', 200, 'not json')).toThrow(Error);
    expect(() => parseTurnResponse('anthropic', 200, '{}')).toThrow(/비어/);
    expect(() => parseTurnResponse('anthropic', 200, 'x')).not.toThrow(ProviderHttpError);
  });
});

describe('parseTurnResponse — openai-compatible', () => {
  test('글·도구 호출·usage·cached_tokens', () => {
    const r = parseTurnResponse(
      'openai-compatible',
      200,
      JSON.stringify({
        choices: [
          {
            finish_reason: 'tool_calls',
            message: {
              role: 'assistant',
              content: 'ok',
              tool_calls: [{ id: 'c1', type: 'function', function: { name: 'scene_read', arguments: '{"a":2}' } }],
            },
          },
        ],
        usage: { prompt_tokens: 3, completion_tokens: 4, total_tokens: 7, prompt_tokens_details: { cached_tokens: 2 } },
      }),
    );
    expect(r.text).toBe('ok');
    expect(r.toolCalls).toEqual([{ id: 'c1', name: 'scene_read', args: { a: 2 } }]);
    expect(r.stop).toBe('tool');
    // prompt_tokens(3) 는 캐시 몫(2)을 포함 — 새 입력은 1
    expect(r.usage).toEqual({ inputTokens: 1, outputTokens: 4, totalTokens: 7, cacheReadTokens: 2 });
    expect(r.rawAssistantMessage).toEqual({
      role: 'assistant',
      content: 'ok',
      tool_calls: [{ id: 'c1', type: 'function', function: { name: 'scene_read', arguments: '{"a":2}' } }],
    });
  });

  test.each([
    ['stop', 'end'],
    ['tool_calls', 'tool'],
    ['length', 'length'],
    ['content_filter', 'refusal'],
    ['weird', 'other'],
  ])('stop %s → %s', (reason, stop) => {
    const r = parseTurnResponse('openai-compatible', 200, JSON.stringify({ choices: [{ finish_reason: reason, message: { content: 'x' } }] }));
    expect(r.stop).toBe(stop);
  });

  test('호환 서버: 도구 호출이 있는데 stop → tool, id 없으면 채워서 raw 와 맞춤, 깨진 인자 표시', () => {
    const r = parseTurnResponse(
      'openai-compatible',
      200,
      JSON.stringify({
        choices: [{ finish_reason: 'stop', message: { content: null, tool_calls: [{ function: { name: 'n', arguments: '{x' } }] } }],
      }),
    );
    expect(r.stop).toBe('tool');
    expect(r.toolCalls[0].id).toMatch(/^call_local_/);
    expect(r.toolCalls[0].argsError).toBeTruthy();
    expect((r.rawAssistantMessage as any).tool_calls[0].id).toBe(r.toolCalls[0].id);
    expect((r.rawAssistantMessage as any).content).toBeNull();
  });

  test('빈 인자 글은 빈 객체', () => {
    const r = parseTurnResponse(
      'openai-compatible',
      200,
      JSON.stringify({ choices: [{ finish_reason: 'tool_calls', message: { tool_calls: [{ id: 'c', function: { name: 'n', arguments: '' } }] } }] }),
    );
    expect(r.toolCalls[0]).toEqual({ id: 'c', name: 'n', args: {} });
  });

  test('오류 본문·메시지 없음', () => {
    expect(() => parseTurnResponse('openai-compatible', 429, JSON.stringify({ error: { message: 'Rate limit' } }))).toThrow(/Rate limit/);
    expect(() => parseTurnResponse('openai-compatible', 200, JSON.stringify({ choices: [] }))).toThrow(/비어/);
  });
});

describe('toolResultMessages', () => {
  const call = (id: string, name = 'image_view') => ({ id, name, args: {} });
  const img = { type: 'image' as const, data: 'AAAA', mimeType: 'image/webp' };

  test('anthropic: user 메시지 하나, 글+그림 블록, 오류 표시', () => {
    const msgs = toolResultMessages('anthropic', [
      { call: call('t1'), result: { content: [{ type: 'text', text: 'seen' }, img] } },
      { call: call('t2', 'x'), result: { content: [{ type: 'text', text: 'bad' }], isError: true } },
    ]);
    expect(msgs).toEqual([
      {
        role: 'user',
        content: [
          {
            type: 'tool_result',
            tool_use_id: 't1',
            content: [
              { type: 'text', text: 'seen' },
              { type: 'image', source: { type: 'base64', media_type: 'image/webp', data: 'AAAA' } },
            ],
          },
          { type: 'tool_result', tool_use_id: 't2', content: [{ type: 'text', text: 'bad' }], is_error: true },
        ],
      },
    ]);
  });

  test('openai: 호출마다 tool 메시지, 그림은 모든 tool 메시지 뒤 user 메시지 하나', () => {
    const msgs = toolResultMessages('openai-compatible', [
      { call: call('c1'), result: { content: [{ type: 'text', text: 'seen' }, img] } },
      { call: call('c2', 'x'), result: { content: [{ type: 'text', text: 'bad' }], isError: true } },
    ]) as any[];
    expect(msgs).toHaveLength(3);
    expect(msgs[0].role).toBe('tool');
    expect(msgs[0].tool_call_id).toBe('c1');
    expect(msgs[0].content).toContain('seen');
    expect(msgs[1]).toEqual({ role: 'tool', tool_call_id: 'c2', content: 'Error: bad' });
    expect(msgs[2].role).toBe('user');
    expect(msgs[2].content[0].type).toBe('text');
    expect(msgs[2].content[0].text).toContain('image_view');
    expect(msgs[2].content[1]).toEqual({ type: 'image_url', image_url: { url: 'data:image/webp;base64,AAAA' } });
  });

  test('openai: 그림이 없으면 user 메시지를 더하지 않음', () => {
    const msgs = toolResultMessages('openai-compatible', [{ call: call('c1'), result: { content: [{ type: 'text', text: 'a' }] } }]);
    expect(msgs).toEqual([{ role: 'tool', tool_call_id: 'c1', content: 'a' }]);
  });
});

test('toolDefsFromEndpoint', () => {
  expect(toolDefsFromEndpoint([{ name: 'n', description: 'd', inputSchema: { type: 'object' } }])).toEqual([
    { name: 'n', description: 'd', parameters: { type: 'object' } },
  ]);
});

describe('retry', () => {
  test('재시도 대상·비대상', () => {
    for (const s of [408, 425, 429, 500, 502, 503, 504, 520, 522, 524]) {
      expect(isRetryableError(new ProviderHttpError(s, 'x'))).toBe(true);
    }
    for (const s of [400, 401, 403, 404, 413, 529]) {
      expect(isRetryableError(new ProviderHttpError(s, 'x'))).toBe(false);
    }
    expect(isRetryableError(new TransportError('network', 'x'))).toBe(true);
    expect(isRetryableError(new TransportError('timeout', 'x'))).toBe(true);
    for (const r of ['aborted', 'unavailable', 'no-profile', 'invalid-request', 'too-large'] as const) {
      expect(isRetryableError(new TransportError(r, 'x'))).toBe(false);
    }
    expect(isRetryableError(new TypeError('fetch failed'))).toBe(false);
  });

  test('대기 표·retryAfterMs(상한 60초)·표 끝', () => {
    expect(retryDelayMs(0, undefined)).toBe(3000);
    expect(retryDelayMs(5, undefined)).toBe(30000);
    expect(retryDelayMs(6, undefined)).toBeNull();
    expect(retryDelayMs(0, 1500)).toBe(1500);
    expect(retryDelayMs(0, 120_000)).toBe(60_000);
  });

  test('withRetry: 재시도 뒤 성공, onRetry 정보', async () => {
    const sleeps: number[] = [];
    const infos: any[] = [];
    let n = 0;
    const r = await withRetry(
      async () => {
        n += 1;
        if (n === 1) throw new ProviderHttpError(429, 'rate', 5000);
        if (n === 2) throw new TransportError('network', 'down');
        return 'ok';
      },
      { signal: new AbortController().signal, sleep: async (ms) => void sleeps.push(ms), onRetry: (i) => infos.push(i) },
    );
    expect(r).toBe('ok');
    expect(sleeps).toEqual([5000, 6000]);
    expect(infos).toEqual([
      { attempt: 1, delayMs: 5000, reason: 'HTTP 429' },
      { attempt: 2, delayMs: 6000, reason: 'network' },
    ]);
  });

  test('withRetry: 비대상은 바로 던짐, 표를 다 쓰면 마지막 오류', async () => {
    const signal = new AbortController().signal;
    const sleep = jest.fn(async () => {});
    await expect(withRetry(async () => { throw new ProviderHttpError(401, 'no'); }, { signal, sleep })).rejects.toThrow('no');
    expect(sleep).not.toHaveBeenCalled();
    let calls = 0;
    await expect(
      withRetry(async () => { calls += 1; throw new ProviderHttpError(503, 'busy'); }, { signal, sleep, delays: [1, 1] }),
    ).rejects.toThrow('busy');
    expect(calls).toBe(3);
  });

  test('취소로 대기가 끊김', async () => {
    jest.useFakeTimers();
    try {
      const ac = new AbortController();
      const p = sleepAbortable(30_000, ac.signal);
      ac.abort();
      await expect(p).rejects.toBeInstanceOf(ChatAbortedError);
      await expect(sleepAbortable(10, ac.signal)).rejects.toBeInstanceOf(ChatAbortedError);
      const ac2 = new AbortController();
      const run = withRetry(async () => { throw new TransportError('timeout', 't'); }, { signal: ac2.signal });
      const assertion = expect(run).rejects.toBeInstanceOf(ChatAbortedError);
      await Promise.resolve();
      await Promise.resolve();
      ac2.abort();
      await assertion;
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('buildTurnRequest — 프로필 옵션', () => {
  const base = { model: 'm', system: 'S', messages: [{ role: 'user', content: 'q' }], tools: TOOLS };

  test('anthropic: effort·max_tokens·stream, default 는 싣지 않음. temperature·top_p 는 늘 싣지 않음(추가 본문으로는 가능)', () => {
    const j = JSON.parse(
      buildTurnRequest('anthropic', {
        ...base,
        tuning: { effort: 'xhigh', maxTokens: 3000, temperature: 0.3, topP: 0.9, frequencyPenalty: 1, presencePenalty: 1 },
        stream: true,
      }).body,
    );
    expect(j.output_config).toEqual({ effort: 'xhigh' });
    expect(j.max_tokens).toBe(3000);
    expect(j.temperature).toBeUndefined();
    expect(j.top_p).toBeUndefined();
    expect(j.stream).toBe(true);
    const viaExtra = JSON.parse(buildTurnRequest('anthropic', { ...base, tuning: { extraBody: '{"temperature":0.3}' } }).body);
    expect(viaExtra.temperature).toBe(0.3);
    expect(j.thinking).toBeUndefined();
    // penalty 는 OpenAI 호환만
    expect(j.frequency_penalty).toBeUndefined();
    expect(j.presence_penalty).toBeUndefined();
    const d = JSON.parse(buildTurnRequest('anthropic', { ...base, tuning: { effort: 'default', thinking: 'default', temperature: null } }).body);
    expect(d.output_config).toBeUndefined();
    expect(d.thinking).toBeUndefined();
    expect(d.temperature).toBeUndefined();
    expect(d.stream).toBeUndefined();
  });

  test('anthropic: thinking adaptive 면 temperature·top_p 빠짐', () => {
    const j = JSON.parse(buildTurnRequest('anthropic', { ...base, tuning: { thinking: 'adaptive', temperature: 0.2, topP: 0.5 } }).body);
    expect(j.thinking).toEqual({ type: 'adaptive' });
    expect(j.temperature).toBeUndefined();
    expect(j.top_p).toBeUndefined();
  });

  test('anthropic: cacheTtl 1h 는 도구·system 표시에만, 대화는 늘 5분', () => {
    const j = JSON.parse(buildTurnRequest('anthropic', { ...base, tuning: { cacheTtl: '1h' } }).body);
    expect(j.tools[1].cache_control).toEqual({ type: 'ephemeral', ttl: '1h' });
    expect(j.system[0].cache_control).toEqual({ type: 'ephemeral', ttl: '1h' });
    expect(j.messages[0].content[0].cache_control).toEqual({ type: 'ephemeral' });
    const k = JSON.parse(buildTurnRequest('anthropic', { ...base, tuning: { cacheTtl: '5m' } }).body);
    expect(k.tools[1].cache_control).toEqual({ type: 'ephemeral' });
    expect(k.system[0].cache_control).toEqual({ type: 'ephemeral' });
    // 표시는 넷 이하
    expect((JSON.stringify(j).match(/cache_control/g) ?? []).length).toBe(3);
  });

  test('openai: 옵션은 값이 있을 때만, effort 는 low·medium·high 만 reasoning_effort, stream 이면 include_usage', () => {
    const j = JSON.parse(
      buildTurnRequest('openai-compatible', {
        ...base,
        tuning: { temperature: 0.7, topP: 0.8, maxTokens: 500, frequencyPenalty: 0.5, presencePenalty: -0.5, effort: 'high', thinking: 'adaptive', cacheTtl: '1h' },
        stream: true,
      }).body,
    );
    expect(j).toMatchObject({ temperature: 0.7, top_p: 0.8, max_tokens: 500, frequency_penalty: 0.5, presence_penalty: -0.5, reasoning_effort: 'high' });
    expect(j.stream).toBe(true);
    expect(j.stream_options).toEqual({ include_usage: true });
    expect(j.thinking).toBeUndefined();
    expect(JSON.stringify(j)).not.toContain('cache_control');
    for (const effort of ['xhigh', 'max', 'default'] as const) {
      const k = JSON.parse(buildTurnRequest('openai-compatible', { ...base, tuning: { effort } }).body);
      expect(k.reasoning_effort).toBeUndefined();
    }
    const n = JSON.parse(buildTurnRequest('openai-compatible', { ...base, tuning: { temperature: null, maxTokens: null } }).body);
    expect(n.temperature).toBeUndefined();
    expect(n.max_tokens).toBeUndefined();
    expect(n.stream).toBeUndefined();
    expect(n.stream_options).toBeUndefined();
  });

  test.each(['anthropic', 'openai-compatible'] as const)('%s: extraBody 는 맨 끝에 얕게 합침, 예약 칸은 못 덮음', (provider) => {
    const extra = JSON.stringify({ model: 'evil', messages: [], tools: [], system: 'x', stream: false, max_tokens: 77, foo: { a: 1 } });
    const j = JSON.parse(buildTurnRequest(provider, { ...base, tuning: { extraBody: extra, maxTokens: 300 }, stream: true }).body);
    expect(j.model).toBe('m');
    expect(j.stream).toBe(true);
    expect(j.max_tokens).toBe(77);
    expect(j.foo).toEqual({ a: 1 });
    expect(j.messages.length).toBeGreaterThan(0);
    expect(j.tools).toHaveLength(2);
    // 잘못된 글은 무시
    const k = JSON.parse(buildTurnRequest(provider, { ...base, tuning: { extraBody: '[1,2]' } }).body);
    expect(k.model).toBe('m');
  });

  test('프로필 옵션 통째(AgentChatProfileOptions)를 tuning 으로 넘길 수 있다', () => {
    const opts = { ...AGENT_CHAT_DEFAULT_OPTIONS, effort: 'low' as const };
    const j = JSON.parse(buildTurnRequest('anthropic', { ...base, tuning: opts }).body);
    expect(j.output_config).toEqual({ effort: 'low' });
    expect(j.max_tokens).toBe(16000);
    expect(j.price).toBeUndefined();
  });
});

describe('대화 기록 캐시 표시', () => {
  test('사본에만 붙고 원본 messages·메시지·블록은 그대로', () => {
    const block = { type: 'tool_result', tool_use_id: 't', content: [{ type: 'text', text: 'r' }] };
    const msgs: any[] = [
      { role: 'user', content: 'first' },
      { role: 'assistant', content: [{ type: 'tool_use', id: 't', name: 'n', input: {} }] },
      { role: 'user', content: [block] },
    ];
    const snapshot = JSON.parse(JSON.stringify(msgs));
    const j = JSON.parse(buildTurnRequest('anthropic', { model: 'm', system: 's', messages: msgs, tools: [] }).body);
    expect(j.messages[2].content[0].cache_control).toEqual({ type: 'ephemeral' });
    expect(j.messages[0].content).toBe('first');
    expect(msgs).toEqual(snapshot);
    expect((block as any).cache_control).toBeUndefined();
    // 다음 호출에서는 새 끝으로 옮겨간다
    msgs.push({ role: 'assistant', content: [{ type: 'text', text: 'done' }] });
    const k = JSON.parse(buildTurnRequest('anthropic', { model: 'm', system: 's', messages: msgs, tools: [] }).body);
    expect(k.messages[2].content[0].cache_control).toBeUndefined();
    expect(k.messages[3].content[0].cache_control).toEqual({ type: 'ephemeral' });
  });

  test('withHistoryCacheMark: thinking·redacted_thinking 건너뜀, 붙일 곳 없으면 원본, 빈 글·빈 배열', () => {
    const m1 = [{ role: 'assistant', content: [{ type: 'text', text: 'a' }, { type: 'thinking', thinking: '', signature: 's' }] }];
    const out1 = withHistoryCacheMark(m1) as any[];
    expect(out1[0].content[0].cache_control).toEqual({ type: 'ephemeral' });
    expect(out1[0].content[1].cache_control).toBeUndefined();
    const m2 = [{ role: 'assistant', content: [{ type: 'redacted_thinking', data: 'x' }] }];
    expect(withHistoryCacheMark(m2)).toBe(m2);
    const m3 = [{ role: 'user', content: '' }];
    expect(withHistoryCacheMark(m3)).toBe(m3);
    expect(withHistoryCacheMark([])).toEqual([]);
  });

  test('openai 에는 붙이지 않는다', () => {
    const j = JSON.parse(buildTurnRequest('openai-compatible', { model: 'm', system: 's', messages: [{ role: 'user', content: 'q' }], tools: [] }).body);
    expect(j.messages[1]).toEqual({ role: 'user', content: 'q' });
  });
});

describe('usage 해석', () => {
  test('anthropic: cache_creation 의 5분·1시간 나눔(cacheWriteTokens 는 전체 합)', () => {
    expect(
      anthropicUsage({
        input_tokens: 5,
        output_tokens: 2,
        cache_read_input_tokens: 10,
        cache_creation_input_tokens: 30,
        cache_creation: { ephemeral_5m_input_tokens: 10, ephemeral_1h_input_tokens: 20 },
      }),
    ).toEqual({ inputTokens: 5, outputTokens: 2, totalTokens: 47, cacheReadTokens: 10, cacheWriteTokens: 30, cacheWrite1hTokens: 20 });
    // 나눔이 없으면 전부 5분
    expect(anthropicUsage({ input_tokens: 1, output_tokens: 1, cache_creation_input_tokens: 4 })).toEqual({
      inputTokens: 1,
      outputTokens: 1,
      totalTokens: 6,
      cacheWriteTokens: 4,
    });
    expect(anthropicUsage(undefined)).toEqual({ inputTokens: 0, outputTokens: 0, totalTokens: 0 });
  });

  test('openai: prompt_tokens 에서 캐시 몫을 빼서 새 입력, total 은 그대로', () => {
    expect(openaiUsage({ prompt_tokens: 100, completion_tokens: 10, total_tokens: 110, prompt_tokens_details: { cached_tokens: 80 } })).toEqual({
      inputTokens: 20,
      outputTokens: 10,
      totalTokens: 110,
      cacheReadTokens: 80,
    });
    // 호환 서버의 prompt_cache_hit_tokens, total 없음
    expect(openaiUsage({ prompt_tokens: 50, completion_tokens: 5, prompt_cache_hit_tokens: 30 })).toEqual({
      inputTokens: 20,
      outputTokens: 5,
      totalTokens: 55,
      cacheReadTokens: 30,
    });
  });

  test('tool_use input 이 글이면 raw 에는 해석한 객체(실패면 빈 객체)로 싣는다', () => {
    const r = parseTurnResponse(
      'anthropic',
      200,
      JSON.stringify({
        content: [
          { type: 'tool_use', id: 't1', name: 'n', input: '{"a":1}' },
          { type: 'tool_use', id: 't2', name: 'n', input: '{bad' },
        ],
        stop_reason: 'tool_use',
      }),
    );
    expect((r.rawAssistantMessage as any).content.map((b: any) => b.input)).toEqual([{ a: 1 }, {}]);
  });
});
