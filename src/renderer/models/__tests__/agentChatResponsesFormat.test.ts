// 앱 안 대화 — OpenAI Responses 형식: 요청 본문, 응답 해석, 도구 결과(그림 포함), 스트리밍, 사용량,
// 그리고 턴 반복이 출력 항목 여럿을 대화 기록에 차례대로 붙이는지.
import type { AgentChatRequest, AgentChatResponse } from '../../../shared/agentChat';
import {
  buildTurnRequest,
  parseTurnResponse,
  ProviderHttpError,
  responsesUsage,
  toolResultMessages,
  userTextMessage,
} from '../agentChat/providers';
import type { ToolDef } from '../agentChat/providers';
import { isRetryableError, TransportError } from '../agentChat/retry';
import { createTurnStreamParser } from '../agentChat/streamParse';
import { runChatTurn } from '../agentChat/turnLoop';

const KIND = 'openai-responses' as const;
const TOOLS: ToolDef[] = [
  { name: 'scene_read', description: 'Read a scene', parameters: { type: 'object', properties: { name: { type: 'string' } } } },
];

const reasoning = (n: number) => ({ type: 'reasoning', id: `rs_${n}`, summary: [], encrypted_content: `enc-${n}` });
const message = (n: number, text: string) => ({
  type: 'message',
  id: `msg_${n}`,
  role: 'assistant',
  status: 'completed',
  content: [{ type: 'output_text', text, annotations: [] }],
});
const call = (n: number, name: string, args: unknown) => ({
  type: 'function_call',
  id: `fc_${n}`,
  call_id: `call_${n}`,
  name,
  arguments: typeof args === 'string' ? args : JSON.stringify(args),
  status: 'completed',
});
const response = (output: unknown[], extra: Record<string, unknown> = {}) => ({
  id: 'resp_1',
  status: 'completed',
  output,
  usage: { input_tokens: 100, input_tokens_details: { cached_tokens: 0 }, output_tokens: 10, total_tokens: 110 },
  ...extra,
});

describe('요청 본문', () => {
  test('안내문은 instructions, 기록은 input, 도구는 납작한 모양에 strict: false, 서버 저장 끔 + 추론 암호문 요청', () => {
    const { headers, body } = buildTurnRequest(KIND, {
      model: 'gpt-6.3-astra',
      system: ['A', 'B'],
      messages: [userTextMessage(KIND, 'hi')],
      tools: TOOLS,
      stream: true,
    });
    expect(headers).toEqual({});
    expect(JSON.parse(body)).toEqual({
      model: 'gpt-6.3-astra',
      instructions: 'A\n\nB',
      input: [{ role: 'user', content: 'hi' }],
      tools: [{ type: 'function', name: 'scene_read', description: 'Read a scene', parameters: TOOLS[0].parameters, strict: false }],
      store: false,
      include: ['reasoning.encrypted_content'],
      stream: true,
    });
  });

  test('상세 설정: 추론 강도는 reasoning.effort(xhigh·max 도), 출력 상한은 max_output_tokens, 벌점 값은 싣지 않는다', () => {
    const b = JSON.parse(
      buildTurnRequest(KIND, {
        model: 'm',
        system: '',
        messages: [],
        tools: [],
        tuning: { effort: 'xhigh', maxTokens: 2048, temperature: 0.5, topP: 0.9, frequencyPenalty: 1, presencePenalty: 1 },
      }).body,
    );
    expect(b.reasoning).toEqual({ effort: 'xhigh' });
    expect(b.max_output_tokens).toBe(2048);
    expect(b.temperature).toBe(0.5);
    expect(b.top_p).toBe(0.9);
    expect(b).not.toHaveProperty('frequency_penalty');
    expect(b).not.toHaveProperty('presence_penalty');
    expect(b).not.toHaveProperty('max_tokens');
    expect(b).not.toHaveProperty('instructions');
    expect(b).not.toHaveProperty('tools');
    expect(b).not.toHaveProperty('stream');
  });

  test('추가 본문은 얕게 합치되 input·instructions 는 덮지 못한다(store·include 는 바꿀 수 있다)', () => {
    const b = JSON.parse(
      buildTurnRequest(KIND, {
        model: 'm',
        system: 'S',
        messages: [{ role: 'user', content: 'x' }],
        tools: [],
        tuning: { extraBody: '{"input":"evil","instructions":"evil","include":[],"service_tier":"flex"}' },
      }).body,
    );
    expect(b.input).toEqual([{ role: 'user', content: 'x' }]);
    expect(b.instructions).toBe('S');
    expect(b.include).toEqual([]);
    expect(b.service_tier).toBe('flex');
  });
});

describe('응답 해석', () => {
  test('글 답: 출력 항목을 그대로 기록 항목으로 돌려준다(추론 암호문 포함)', () => {
    const out = [reasoning(1), message(1, '안녕')];
    const r = parseTurnResponse(KIND, 200, JSON.stringify(response(out)));
    expect(r.text).toBe('안녕');
    expect(r.stop).toBe('end');
    expect(r.finishReason).toBe('completed');
    expect(r.toolCalls).toEqual([]);
    expect(r.rawAssistantItems).toEqual(out);
  });

  test('도구 호출: call_id 가 호출 id, 인자는 JSON 으로 풀고, 끝난 까닭은 tool', () => {
    const out = [reasoning(1), call(1, 'scene_read', { name: 'a' }), call(2, 'scene_read', 'not json')];
    const r = parseTurnResponse(KIND, 200, JSON.stringify(response(out)));
    expect(r.stop).toBe('tool');
    expect(r.toolCalls).toEqual([
      { id: 'call_1', name: 'scene_read', args: { name: 'a' } },
      { id: 'call_2', name: 'scene_read', args: {}, argsError: 'Tool arguments are not valid JSON.' },
    ]);
    expect(r.rawAssistantItems).toEqual(out);
  });

  test('call_id 없이 온 호출에는 붙인 id 를 기록 항목에도 채운다', () => {
    const raw = { type: 'function_call', name: 'scene_read', arguments: '{}' };
    const r = parseTurnResponse(KIND, 200, JSON.stringify(response([raw])));
    expect(r.toolCalls[0].id).toMatch(/^call_local_/);
    expect((r.rawAssistantItems![0] as any).call_id).toBe(r.toolCalls[0].id);
  });

  test('암호문 없이 온 추론 항목은 빼고, 남은 항목의 id 도 뗀다', () => {
    const out = [{ type: 'reasoning', id: 'rs_1', summary: [] }, call(1, 'scene_read', {})];
    const r = parseTurnResponse(KIND, 200, JSON.stringify(response(out)));
    expect(r.rawAssistantItems).toEqual([
      { type: 'function_call', call_id: 'call_1', name: 'scene_read', arguments: '{}', status: 'completed' },
    ]);
  });

  test.each([
    ['max_output_tokens', 'length'],
    ['content_filter', 'refusal'],
  ])('incomplete(%s) → %s — 도구 호출이 있어도 tool 로 바꾸지 않는다', (reason, stop) => {
    const body = response([call(1, 'scene_read', {})], { status: 'incomplete', incomplete_details: { reason } });
    const r = parseTurnResponse(KIND, 200, JSON.stringify(body));
    expect(r.stop).toBe(stop);
    expect(r.finishReason).toBe(`incomplete:${reason}`);
  });

  test('거절 부분만 있는 답은 refusal', () => {
    const out = [{ type: 'message', role: 'assistant', content: [{ type: 'refusal', refusal: 'no' }] }];
    expect(parseTurnResponse(KIND, 200, JSON.stringify(response(out))).stop).toBe('refusal');
  });

  test('status: failed 는 오류(키 모양은 가린다), output 이 없으면 오류', () => {
    const failed = { status: 'failed', error: { code: 'server_error', message: 'boom sk-proj-abcdefgh12345678XYZ' }, output: [] };
    expect(() => parseTurnResponse(KIND, 200, JSON.stringify(failed))).toThrow('API 오류(server_error): boom sk-proj-abc[REDACTED]');
    expect(() => parseTurnResponse(KIND, 200, '{"status":"completed"}')).toThrow('API 응답에 메시지가 비어 있습니다.');
  });

  test('2xx 가 아니면 ProviderHttpError — 잔액·결제 한도 종류는 429 여도 재시도하지 않는다', () => {
    const grab = (status: number, body: string) => {
      try {
        parseTurnResponse(KIND, status, body);
      } catch (e) {
        return e;
      }
      return null;
    };
    const rate = grab(429, '{"error":{"message":"slow down","code":"rate_limit_exceeded"}}');
    expect(rate).toBeInstanceOf(ProviderHttpError);
    expect(isRetryableError(rate)).toBe(true);
    const quota = grab(429, '{"error":{"message":"You exceeded your current quota","code":"insufficient_quota"}}');
    expect(quota).toBeInstanceOf(ProviderHttpError);
    expect((quota as ProviderHttpError).message).toBe('API 오류(429): You exceeded your current quota');
    expect(isRetryableError(quota)).toBe(false);
  });

  test('사용량: 입력에서 캐시 읽기·쓰기 몫을 빼 새 입력으로 담는다', () => {
    expect(
      responsesUsage({
        input_tokens: 1000,
        input_tokens_details: { cached_tokens: 600, cache_write_tokens: 300 },
        output_tokens: 50,
        total_tokens: 1050,
      }),
    ).toEqual({ inputTokens: 100, outputTokens: 50, totalTokens: 1050, cacheReadTokens: 600, cacheWriteTokens: 300 });
    expect(responsesUsage({ input_tokens: 10, output_tokens: 2 })).toEqual({ inputTokens: 10, outputTokens: 2, totalTokens: 12 });
    expect(responsesUsage(null)).toEqual({ inputTokens: 0, outputTokens: 0, totalTokens: 0 });
  });
});

describe('도구 결과', () => {
  const c = (id: string) => ({ id, name: 'image_view', args: {} });
  test('호출마다 function_call_output 하나 — 글만이면 글, 그림이 있으면 결과 안에 input_image 로', () => {
    const items = toolResultMessages(KIND, [
      { call: c('call_1'), result: { content: [{ type: 'text', text: 'ok' }] } },
      {
        call: c('call_2'),
        result: { content: [{ type: 'text', text: 'see' }, { type: 'image', data: 'QUJD', mimeType: 'image/png' }] as any },
      },
      { call: c('call_3'), result: { content: [{ type: 'text', text: 'bad' }], isError: true } },
      { call: c('call_4'), result: { content: [] } },
    ]);
    expect(items).toEqual([
      { type: 'function_call_output', call_id: 'call_1', output: 'ok' },
      {
        type: 'function_call_output',
        call_id: 'call_2',
        output: [
          { type: 'input_text', text: 'see' },
          { type: 'input_image', image_url: 'data:image/png;base64,QUJD' },
        ],
      },
      { type: 'function_call_output', call_id: 'call_3', output: 'Error: bad' },
      { type: 'function_call_output', call_id: 'call_4', output: '(empty result)' },
    ]);
  });
});

function sse(events: Record<string, unknown>[]): string {
  return events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join('');
}

describe('스트리밍', () => {
  test('글 조각을 흘려보내고, 끝 이벤트의 전체 응답으로 결과를 만든다(조각이 어디서 잘려 와도)', () => {
    const out = [reasoning(1), message(1, 'Hello world')];
    const text = sse([
      { type: 'response.created', response: { status: 'in_progress', output: [] } },
      { type: 'response.output_item.added', output_index: 0, item: { type: 'reasoning', id: 'rs_1', summary: [] } },
      { type: 'response.output_item.done', output_index: 0, item: out[0] },
      { type: 'response.output_text.delta', output_index: 1, item_id: 'msg_1', content_index: 0, delta: 'Hello ' },
      { type: 'response.output_text.delta', output_index: 1, item_id: 'msg_1', content_index: 0, delta: 'world' },
      { type: 'response.output_item.done', output_index: 1, item: out[1] },
      { type: 'response.completed', response: response(out) },
    ]);
    for (const size of [1, 7, text.length]) {
      const deltas: string[] = [];
      const p = createTurnStreamParser(KIND, (d) => deltas.push(d));
      for (let i = 0; i < text.length; i += size) p.feed(text.slice(i, i + size));
      const r = p.finish();
      expect(deltas.join('')).toBe('Hello world');
      expect(r.text).toBe('Hello world');
      expect(r.stop).toBe('end');
      expect(r.usage).toEqual({ inputTokens: 100, outputTokens: 10, totalTokens: 110 });
      expect(r.rawAssistantItems).toEqual(out);
    }
  });

  test('도구 호출: 인자 조각은 모으지 않아도 끝 이벤트의 항목으로 온다. 끝 이벤트의 output 이 비면 항목마다 받은 것으로 채운다', () => {
    const fc = call(1, 'scene_read', { name: 'a' });
    const p = createTurnStreamParser(KIND);
    p.feed(
      sse([
        { type: 'response.function_call_arguments.delta', output_index: 1, delta: '{"na' },
        { type: 'response.output_item.done', output_index: 1, item: fc },
        { type: 'response.output_item.done', output_index: 0, item: reasoning(1) },
        { type: 'response.completed', response: response([]) },
      ]),
    );
    const r = p.finish();
    expect(r.stop).toBe('tool');
    expect(r.toolCalls).toEqual([{ id: 'call_1', name: 'scene_read', args: { name: 'a' } }]);
    expect(r.rawAssistantItems).toEqual([reasoning(1), fc]);
  });

  test('글 항목이 둘이면 조각 사이에 줄을 나눈다(결과 글과 같게)', () => {
    const out = [message(1, 'A'), message(2, 'B')];
    const deltas: string[] = [];
    const p = createTurnStreamParser(KIND, (d) => deltas.push(d));
    p.feed(
      sse([
        { type: 'response.output_text.delta', output_index: 0, delta: 'A' },
        { type: 'response.output_text.delta', output_index: 1, delta: 'B' },
        { type: 'response.completed', response: response(out) },
      ]),
    );
    expect(p.finish().text).toBe('A\nB');
    expect(deltas.join('')).toBe('A\nB');
  });

  test('response.incomplete 는 길이 제한으로 끝남', () => {
    const p = createTurnStreamParser(KIND);
    p.feed(
      sse([
        {
          type: 'response.incomplete',
          response: response([message(1, 'part')], { status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' } }),
        },
      ]),
    );
    const r = p.finish();
    expect(r.stop).toBe('length');
    expect(r.text).toBe('part');
  });

  test('끝 이벤트 없이 끊기면 재시도 대상 전송 실패, 오류 이벤트는 오류', () => {
    const cut = createTurnStreamParser(KIND);
    cut.feed(sse([{ type: 'response.output_text.delta', output_index: 0, delta: 'half' }]));
    let caught: unknown;
    try {
      cut.finish();
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(TransportError);
    expect(isRetryableError(caught)).toBe(true);

    const failed = createTurnStreamParser(KIND);
    failed.feed(sse([{ type: 'response.failed', response: { status: 'failed', error: { code: 'server_error', message: 'boom' } } }]));
    expect(() => failed.finish()).toThrow('API 오류(server_error): boom');

    const err = createTurnStreamParser(KIND);
    err.feed(sse([{ type: 'error', code: 'invalid_prompt', message: 'bad' }]));
    expect(() => err.finish()).toThrow('API 오류(invalid_prompt): bad');
  });
});

describe('턴 반복', () => {
  test('도구 호출 → 결과 → 답: 기록에 출력 항목과 function_call_output 이 차례대로 쌓이고 다음 요청의 input 으로 나간다', async () => {
    const first = [reasoning(1), call(1, 'scene_read', { name: 'a' })];
    const second = [reasoning(2), message(2, '끝')];
    const bodies: any[] = [];
    const steps = [response(first), response(second)];
    const transport = jest.fn(async (req: AgentChatRequest): Promise<AgentChatResponse> => {
      bodies.push(JSON.parse(req.body));
      return { ok: true, status: 200, body: JSON.stringify(steps[bodies.length - 1]) };
    });
    const messages: unknown[] = [userTextMessage(KIND, '읽어 줘')];
    const result = await runChatTurn({
      provider: KIND,
      profileId: 'p',
      model: 'gpt-6.3-astra',
      system: 'S',
      messages,
      tools: TOOLS,
      transport,
      runTool: async () => ({ content: [{ type: 'text', text: 'scene a' }] }),
      signal: new AbortController().signal,
    });
    expect(result.status).toBe('done');
    expect(result.text).toBe('끝');
    expect(result.usage).toEqual({ inputTokens: 200, outputTokens: 20, totalTokens: 220 });
    const toolOutput = { type: 'function_call_output', call_id: 'call_1', output: 'scene a' };
    expect(bodies[1].input).toEqual([{ role: 'user', content: '읽어 줘' }, ...first, toolOutput]);
    expect(messages).toEqual([{ role: 'user', content: '읽어 줘' }, ...first, toolOutput, ...second]);
  });
});
