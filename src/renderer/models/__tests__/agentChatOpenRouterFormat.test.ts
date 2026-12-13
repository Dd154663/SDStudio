// 앱 안 대화 — OpenRouter 보정(Chat Completions 형식에 깃발을 켠 것): 추론 기록 보관, reasoning: { effort },
// Claude 모델의 캐시 표시, usage.cost, 상태 200 으로 오는 오류, 모델 목록의 가격·도구 지원. 그리고 깃발이 없는
// 「OpenAI 호환」은 전과 똑같은지.
import { AGENT_CHAT_DEFAULT_OPTIONS } from '../../../shared/agentChat';
import type { AgentChatProfile, AgentChatRequest, AgentChatResponse } from '../../../shared/agentChat';
import { AgentChatSession } from '../agentChat/chatSession';
import { parseAgentChatModelList } from '../agentChat/modelList';
import { buildTurnRequest, parseTurnResponse, ProviderHttpError, toolResultMessages, userTextMessage } from '../agentChat/providers';
import type { ToolDef } from '../agentChat/providers';
import { isRetryableError } from '../agentChat/retry';
import { createTurnStreamParser } from '../agentChat/streamParse';
import { runChatTurn } from '../agentChat/turnLoop';
import type { RunChatTurnOptions } from '../agentChat/turnLoop';

const KIND = 'openrouter' as const;
const PLAIN = 'openai-compatible' as const;
const TOOLS: ToolDef[] = [{ name: 'scene_read', description: 'Read', parameters: { type: 'object', properties: {} } }];

const details = (n: number) => [
  { type: 'reasoning.text', text: `mock reasoning ${n}`, signature: `sig-${n}`, id: `rd-${n}`, format: 'anthropic-claude-v1', index: 0 },
];
const toolCall = (id: string, name: string, args: unknown, extra: Record<string, unknown> = {}) => ({
  id,
  type: 'function',
  function: { name, arguments: JSON.stringify(args) },
  ...extra,
});
const completion = (message: Record<string, unknown>, finish: string, usage: Record<string, unknown> = {}) => ({
  id: 'gen-1',
  choices: [{ index: 0, finish_reason: finish, message: { role: 'assistant', ...message } }],
  usage: { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110, ...usage },
});

describe('요청 본문', () => {
  const build = (kind: typeof KIND | typeof PLAIN, input: Partial<Parameters<typeof buildTurnRequest>[1]>) =>
    JSON.parse(buildTurnRequest(kind, { model: 'openai/gpt-x', system: 'S', messages: [], tools: [], ...input }).body);

  test('추론 강도는 reasoning: { effort } 로(xhigh 까지, max 는 xhigh). 「OpenAI 호환」은 전처럼 reasoning_effort(high 까지)', () => {
    expect(build(KIND, { tuning: { effort: 'medium' } }).reasoning).toEqual({ effort: 'medium' });
    expect(build(KIND, { tuning: { effort: 'xhigh' } }).reasoning).toEqual({ effort: 'xhigh' });
    expect(build(KIND, { tuning: { effort: 'max' } }).reasoning).toEqual({ effort: 'xhigh' });
    expect(build(KIND, { tuning: { effort: 'high' } })).not.toHaveProperty('reasoning_effort');
    expect(build(KIND, { tuning: { effort: 'default' } })).not.toHaveProperty('reasoning');

    expect(build(PLAIN, { tuning: { effort: 'high' } }).reasoning_effort).toBe('high');
    expect(build(PLAIN, { tuning: { effort: 'xhigh' } })).not.toHaveProperty('reasoning_effort');
    expect(build(PLAIN, { tuning: { effort: 'high' } })).not.toHaveProperty('reasoning');
  });

  test('Claude 모델이면 시스템 지시와 글이 든 마지막 사용자 메시지에 캐시 표시(사본에만). 다른 모델·「OpenAI 호환」은 글 그대로', () => {
    const messages = [
      { role: 'user', content: '첫 글' },
      { role: 'assistant', content: null, tool_calls: [toolCall('c1', 'scene_read', {})] },
      { role: 'tool', tool_call_id: 'c1', content: 'ok' },
      { role: 'user', content: [{ type: 'image_url', image_url: { url: 'data:image/png;base64,QUJD' } }] },
    ];
    const snapshot = JSON.parse(JSON.stringify(messages));
    const b = build(KIND, { model: 'anthropic/claude-opus-5.5', messages });
    const mark = { type: 'ephemeral' };
    expect(b.messages[0]).toEqual({ role: 'system', content: [{ type: 'text', text: 'S', cache_control: mark }] });
    // 그림만 든 마지막 사용자 메시지가 아니라, 글이 든 사용자 메시지에 붙는다
    expect(b.messages[1]).toEqual({ role: 'user', content: [{ type: 'text', text: '첫 글', cache_control: mark }] });
    expect(b.messages.slice(2)).toEqual(snapshot.slice(1));
    expect(messages).toEqual(snapshot);

    // 부분 배열인 사용자 메시지는 마지막 글 부분에만
    const parts = [
      { type: 'text', text: 'a' },
      { type: 'image_url', image_url: { url: 'x' } },
      { type: 'text', text: 'b' },
    ];
    const b2 = build(KIND, { model: 'anthropic/claude-x', messages: [{ role: 'user', content: parts }] });
    expect(b2.messages[1].content).toEqual([parts[0], parts[1], { ...parts[2], cache_control: mark }]);

    const other = build(KIND, { model: 'openai/gpt-x', messages: [{ role: 'user', content: 'hi' }] });
    expect(other.messages).toEqual([
      { role: 'system', content: 'S' },
      { role: 'user', content: 'hi' },
    ]);
    const plain = build(PLAIN, { model: 'anthropic/claude-opus-5.5', messages: [{ role: 'user', content: 'hi' }] });
    expect(plain.messages).toEqual([
      { role: 'system', content: 'S' },
      { role: 'user', content: 'hi' },
    ]);
  });
});

describe('응답 해석', () => {
  test('추론 기록(reasoning_details)과 도구 호출에 덧붙은 칸을 받은 그대로 기록에 싣는다. 「OpenAI 호환」은 싣지 않는다', () => {
    const call = toolCall('c1', 'scene_read', { a: 1 }, { extra_content: { google: { thought_signature: 'ts' } } });
    const body = JSON.stringify(completion({ content: null, reasoning: 'mock reasoning 1', reasoning_details: details(1), tool_calls: [call] }, 'tool_calls'));
    const r = parseTurnResponse(KIND, 200, body);
    expect(r.stop).toBe('tool');
    expect(r.toolCalls).toEqual([{ id: 'c1', name: 'scene_read', args: { a: 1 } }]);
    expect(r.rawAssistantMessage).toEqual({ role: 'assistant', content: null, reasoning_details: details(1), tool_calls: [call] });

    const plain = parseTurnResponse(PLAIN, 200, body);
    expect(plain.rawAssistantMessage).toEqual({
      role: 'assistant',
      content: null,
      tool_calls: [{ id: 'c1', type: 'function', function: { name: 'scene_read', arguments: '{"a":1}' } }],
    });
  });

  test('사용량: usage.cost 를 실제 비용으로, 캐시에 쓴 몫도 입력에서 뺀다. 「OpenAI 호환」은 cost 를 담지 않는다', () => {
    const usage = { prompt_tokens: 9120, completion_tokens: 30, total_tokens: 9150, cost: 0.0123, prompt_tokens_details: { cached_tokens: 9000, cache_write_tokens: 100 } };
    const body = JSON.stringify(completion({ content: 'hi' }, 'stop', usage));
    expect(parseTurnResponse(KIND, 200, body).usage).toEqual({
      inputTokens: 20,
      outputTokens: 30,
      totalTokens: 9150,
      cacheReadTokens: 9000,
      cacheWriteTokens: 100,
      reportedCost: 0.0123,
    });
    expect(parseTurnResponse(PLAIN, 200, body).usage).not.toHaveProperty('reportedCost');
    // 비용이 숫자가 아니면 담지 않는다
    const odd = JSON.stringify(completion({ content: 'hi' }, 'stop', { cost: '0.01' }));
    expect(parseTurnResponse(KIND, 200, odd).usage).not.toHaveProperty('reportedCost');
  });

  test('상태 200 으로 온 오류 본문은 오류로 읽는다 — code 가 502·429 면 재시도 대상(두 형식 모두)', () => {
    for (const kind of [KIND, PLAIN] as const) {
      let caught: unknown;
      try {
        parseTurnResponse(kind, 200, '{"error":{"code":502,"message":"Provider returned error","metadata":{"provider_name":"X"}}}');
      } catch (e) {
        caught = e;
      }
      expect(caught).toBeInstanceOf(ProviderHttpError);
      expect((caught as Error).message).toBe('API 오류(502): Provider returned error');
      expect(isRetryableError(caught)).toBe(true);
    }
    let bad: unknown;
    try {
      parseTurnResponse(KIND, 200, '{"error":{"code":400,"message":"bad sk-or-v1-abcdefgh12345678"}}');
    } catch (e) {
      bad = e;
    }
    expect((bad as Error).message).toBe('API 오류(400): bad sk-or-v1-ab[REDACTED]');
    expect(isRetryableError(bad)).toBe(false);
    expect(() => parseTurnResponse(KIND, 200, '{}')).toThrow('API 응답에 메시지가 비어 있습니다.');
  });
});

function sse(lines: (Record<string, unknown> | string)[]): string {
  return lines.map((l) => (typeof l === 'string' ? `${l}\n\n` : `data: ${JSON.stringify(l)}\n\n`)).join('');
}
const delta = (d: Record<string, unknown>, finish: string | null = null) => ({ id: 'gen-1', choices: [{ index: 0, delta: d, finish_reason: finish }] });

describe('스트리밍', () => {
  const reasoningChunks = [
    ': OPENROUTER PROCESSING',
    delta({ role: 'assistant', content: '', reasoning: 'mock rea', reasoning_details: [{ type: 'reasoning.text', text: 'mock rea', index: 0 }] }),
    delta({ role: 'assistant', content: '', reasoning: 'soning 1', reasoning_details: [{ type: 'reasoning.text', text: 'soning 1', index: 0 }] }),
    delta({ role: 'assistant', content: '', reasoning_details: [{ type: 'reasoning.text', signature: 'sig-1', id: 'rd-1', format: 'anthropic-claude-v1', index: 0 }] }),
    ': OPENROUTER PROCESSING',
  ];
  const usageChunk = { id: 'gen-1', choices: [], usage: { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110, cost: 0.02 } };

  test('추론 기록 조각을 index 로 합친다(글은 잇고 서명은 마지막 값). 주석 줄은 건너뛴다. 조각이 어디서 잘려 와도', () => {
    const text = sse([...reasoningChunks, delta({ content: 'Hel' }), delta({ content: 'lo' }), delta({}, 'stop'), usageChunk, 'data: [DONE]']);
    for (const size of [1, 9, text.length]) {
      const deltas: string[] = [];
      const p = createTurnStreamParser(KIND, (d) => deltas.push(d));
      for (let i = 0; i < text.length; i += size) p.feed(text.slice(i, i + size));
      const r = p.finish();
      expect(deltas.join('')).toBe('Hello');
      expect(r.text).toBe('Hello');
      expect(r.usage).toEqual({ inputTokens: 100, outputTokens: 10, totalTokens: 110, reportedCost: 0.02 });
      expect(r.rawAssistantMessage).toEqual({ role: 'assistant', content: 'Hello', reasoning_details: details(1) });
    }
  });

  test('도구 호출 조각과 함께여도 추론 기록이 메시지에 실린다. 「OpenAI 호환」은 추론 조각을 버린다', () => {
    const chunks = [
      ...reasoningChunks,
      delta({ tool_calls: [{ index: 0, id: 'c1', type: 'function', function: { name: 'scene_read', arguments: '{"a"' } }] }),
      delta({ tool_calls: [{ index: 0, function: { arguments: ':1}' } }] }),
      delta({}, 'tool_calls'),
      usageChunk,
      'data: [DONE]',
    ];
    const p = createTurnStreamParser(KIND);
    p.feed(sse(chunks));
    const r = p.finish();
    expect(r.stop).toBe('tool');
    expect(r.rawAssistantMessage).toEqual({
      role: 'assistant',
      content: null,
      reasoning_details: details(1),
      tool_calls: [{ id: 'c1', type: 'function', function: { name: 'scene_read', arguments: '{"a":1}' } }],
    });

    const plain = createTurnStreamParser(PLAIN);
    plain.feed(sse(chunks));
    expect(plain.finish().rawAssistantMessage).not.toHaveProperty('reasoning_details');
  });

  test('index 가 다른 추론 항목은 따로, index 가 없는 항목은 합치지 않는다', () => {
    const p = createTurnStreamParser(KIND);
    p.feed(
      sse([
        delta({ reasoning_details: [{ type: 'reasoning.summary', summary: 'a', index: 0 }] }),
        delta({ reasoning_details: [{ type: 'reasoning.summary', summary: 'b', index: 0 }, { type: 'reasoning.encrypted', data: 'x', index: 1 }] }),
        delta({ reasoning_details: [{ type: 'reasoning.encrypted', data: 'y', index: 1 }, { type: 'reasoning.text', text: 'loose' }] }),
        delta({ content: 'ok' }, 'stop'),
        'data: [DONE]',
      ]),
    );
    expect((p.finish().rawAssistantMessage as any).reasoning_details).toEqual([
      { type: 'reasoning.summary', summary: 'ab', index: 0 },
      { type: 'reasoning.encrypted', data: 'xy', index: 1 },
      { type: 'reasoning.text', text: 'loose' },
    ]);
  });

  test('도중에 온 오류 조각(finish_reason: error)은 오류 — 502 는 재시도 대상', () => {
    const p = createTurnStreamParser(KIND);
    p.feed(
      sse([
        delta({ content: '공급자 ' }),
        { id: 'gen-1', error: { code: 502, message: 'Provider returned error' }, choices: [{ index: 0, delta: { content: '' }, finish_reason: 'error' }] },
        'data: [DONE]',
      ]),
    );
    let caught: unknown;
    try {
      p.finish();
    } catch (e) {
      caught = e;
    }
    expect((caught as Error).message).toBe('API 오류(502): Provider returned error');
    expect(isRetryableError(caught)).toBe(true);
  });
});

describe('턴 반복과 비용', () => {
  test('도구 호출 → 결과 → 답: 추론 기록이 든 assistant 메시지가 다음 요청에 그대로 나간다', async () => {
    const call = toolCall('c1', 'scene_read', {});
    const steps = [
      completion({ content: null, reasoning_details: details(1), tool_calls: [call] }, 'tool_calls', { cost: 0.01 }),
      completion({ content: '끝', reasoning_details: details(2) }, 'stop', { cost: 0.02 }),
    ];
    const bodies: any[] = [];
    const transport = jest.fn(async (req: AgentChatRequest): Promise<AgentChatResponse> => {
      bodies.push(JSON.parse(req.body));
      return { ok: true, status: 200, body: JSON.stringify(steps[bodies.length - 1]) };
    });
    const messages: unknown[] = [userTextMessage(KIND, '읽어 줘')];
    const result = await runChatTurn({
      provider: KIND,
      profileId: 'p',
      model: 'openai/gpt-x',
      system: 'S',
      messages,
      tools: TOOLS,
      transport,
      runTool: async () => ({ content: [{ type: 'text', text: 'scene a' }] }),
      signal: new AbortController().signal,
    });
    expect(result.status).toBe('done');
    expect(result.usage.reportedCost).toBeCloseTo(0.03);
    const assistant = { role: 'assistant', content: null, reasoning_details: details(1), tool_calls: [call] };
    expect(bodies[1].messages.slice(1)).toEqual([
      { role: 'user', content: '읽어 줘' },
      assistant,
      ...toolResultMessages(KIND, [{ call: { id: 'c1', name: 'scene_read', args: {} }, result: { content: [{ type: 'text', text: 'scene a' }] } }]),
    ]);
    expect(messages[3]).toEqual({ role: 'assistant', content: '끝', reasoning_details: details(2) });
  });

  test('대화의 예상 비용: 실제 비용이 오면 합계는 그 값(가격을 몰라도 「모름」이 아니다)', async () => {
    const profile: AgentChatProfile = {
      id: 'p1',
      name: 'OpenRouter',
      provider: KIND,
      preset: 'openrouter',
      baseUrl: 'https://openrouter.ai/api/v1',
      model: 'vendor/unknown-model',
      hasKey: true,
      options: AGENT_CHAT_DEFAULT_OPTIONS,
    };
    const session = new AgentChatSession({
      activeProfile: async () => profile,
      transport: async () => ({ ok: false, reason: 'unavailable', message: '' }),
      cancelTransport: () => {},
      runTool: async () => ({ content: [] }),
      tools: () => [],
      system: () => 'sys',
      runTurn: (async (opts: RunChatTurnOptions) => {
        const a = { inputTokens: 100, outputTokens: 10, totalTokens: 110, reportedCost: 0.01 };
        const b = { inputTokens: 200, outputTokens: 20, totalTokens: 220, reportedCost: 0.025 };
        opts.onEvent?.({ type: 'usage', usage: a, total: a });
        opts.onEvent?.({ type: 'usage', usage: b, total: b });
        opts.onEvent?.({ type: 'assistant_text', text: 'ok' });
        return { status: 'done', text: 'ok', usage: b, modelCalls: 2 };
      }) as any,
    });
    await session.send('hi');
    expect(session.cost.total).toBeCloseTo(0.035, 6);
    expect(session.costUnknown).toBe(false);
  });
});

describe('모델 목록', () => {
  test('가격(캐시 값 포함)과 도구 지원 여부를 읽는다', () => {
    const r = parseAgentChatModelList(
      KIND,
      200,
      JSON.stringify({
        data: [
          {
            id: 'anthropic/claude-mock',
            name: 'Anthropic: Claude Mock',
            created: 1790000000,
            pricing: { prompt: '0.000003', completion: '0.000015', input_cache_read: '0.0000003', input_cache_write: '0.00000375' },
            supported_parameters: ['tools', 'reasoning'],
          },
          { id: 'vendor/no-tools-mock', created: 1770000000, pricing: { prompt: '0.0000001', completion: '0.0000002' }, supported_parameters: ['max_tokens'] },
          { id: 'vendor/plain', created: 1760000000 },
        ],
      }),
    );
    expect(r).toEqual({
      ok: true,
      models: [
        {
          id: 'anthropic/claude-mock',
          label: 'Anthropic: Claude Mock',
          created: 1790000000000,
          price: { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 },
          tools: true,
        },
        { id: 'vendor/no-tools-mock', created: 1770000000000, price: { input: 0.1, output: 0.2 }, tools: false },
        { id: 'vendor/plain', created: 1760000000000 },
      ],
    });
  });
});
