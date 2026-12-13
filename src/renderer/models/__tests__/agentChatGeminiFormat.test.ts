// 앱 안 대화 — Gemini 전용 형식: 요청 본문, 응답 해석, 도구 결과(그림 포함), 스트리밍(서명 보존·사용량 덮기), 사용량,
// 턴 반복이 받은 부분을 그대로 기록에 붙이는지, 모델 목록, 가격.
import type { AgentChatRequest, AgentChatResponse } from '../../../shared/agentChat';
import { estimateAgentChatCost, resolveAgentChatPrice } from '../agentChat/cost';
import { parseAgentChatModelList } from '../agentChat/modelList';
import {
  buildTurnRequest,
  extractErrorText,
  geminiUsage,
  parseTurnResponse,
  ProviderHttpError,
  toolResultMessages,
  userTextMessage,
} from '../agentChat/providers';
import type { ToolDef } from '../agentChat/providers';
import { isRetryableError, TransportError } from '../agentChat/retry';
import { createTurnStreamParser } from '../agentChat/streamParse';
import { runChatTurn } from '../agentChat/turnLoop';

const KIND = 'gemini' as const;
// 우리 도구 스키마에 실제로 있는 모양들: 정수 enum, null 이 섞인 enum, 배열 type
const SCHEMA = {
  type: 'object',
  properties: {
    name: { type: 'string' },
    size: { type: 'integer', enum: [1, 2, 4] },
    mode: { enum: ['a', null] },
    value: { type: ['string', 'null'] },
  },
  additionalProperties: false,
};
const TOOLS: ToolDef[] = [{ name: 'scene_read', description: 'Read a scene', parameters: SCHEMA }];

const textPart = (text: string, sig?: string) => ({ text, ...(sig ? { thoughtSignature: sig } : {}) });
const callPart = (name: string, args: unknown, extra: Record<string, unknown> = {}) => ({ functionCall: { name, args }, ...extra });
const response = (parts: unknown[], extra: Record<string, unknown> = {}, cand: Record<string, unknown> = {}) => ({
  candidates: [{ content: { role: 'model', parts }, finishReason: 'STOP', index: 0, ...cand }],
  usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 10, totalTokenCount: 110 },
  ...extra,
});

describe('요청 본문', () => {
  test('안내문은 systemInstruction, 기록은 contents, 도구는 parametersJsonSchema 로 고치지 않고. 모델·stream 은 본문에 없다', () => {
    const { headers, body } = buildTurnRequest(KIND, {
      model: 'gemini-4-hydrogen',
      system: ['A', 'B'],
      messages: [userTextMessage(KIND, 'hi')],
      tools: TOOLS,
      stream: true,
    });
    expect(headers).toEqual({});
    expect(JSON.parse(body)).toEqual({
      systemInstruction: { parts: [{ text: 'A\n\nB' }] },
      contents: [{ role: 'user', parts: [{ text: 'hi' }] }],
      tools: [{ functionDeclarations: [{ name: 'scene_read', description: 'Read a scene', parametersJsonSchema: SCHEMA }] }],
    });
  });

  test('상세 설정은 generationConfig 로: 출력 상한, 온도, Top-P, 추론 강도(thinkingLevel 만, xhigh·max 는 HIGH)', () => {
    const build = (tuning: any) =>
      JSON.parse(buildTurnRequest(KIND, { model: 'm', system: '', messages: [], tools: [], tuning }).body);
    expect(build({ effort: 'medium', maxTokens: 2048, temperature: 0.5, topP: 0.9, frequencyPenalty: 1 })).toEqual({
      contents: [],
      generationConfig: { maxOutputTokens: 2048, temperature: 0.5, topP: 0.9, thinkingConfig: { thinkingLevel: 'MEDIUM' } },
    });
    expect(build({ effort: 'low' }).generationConfig.thinkingConfig).toEqual({ thinkingLevel: 'LOW' });
    expect(build({ effort: 'xhigh' }).generationConfig.thinkingConfig).toEqual({ thinkingLevel: 'HIGH' });
    expect(build({ effort: 'max' }).generationConfig.thinkingConfig).toEqual({ thinkingLevel: 'HIGH' });
    // 기본값이면 아무것도 싣지 않는다(온도를 비우면 생략)
    expect(build({ effort: 'default', temperature: null })).toEqual({ contents: [] });
    expect(JSON.stringify(build({ effort: 'high' }))).not.toContain('thinkingBudget');
  });

  test('추가 본문: contents·systemInstruction·tools 는 덮지 못하고, generationConfig 는 칸 단위로 합친다', () => {
    const b = JSON.parse(
      buildTurnRequest(KIND, {
        model: 'm',
        system: 'S',
        messages: [userTextMessage(KIND, 'x')],
        tools: TOOLS,
        tuning: {
          maxTokens: 100,
          effort: 'high',
          extraBody:
            '{"contents":"evil","systemInstruction":"evil","tools":[],"generationConfig":{"topK":40,"maxOutputTokens":7},"cachedContent":"c/1"}',
        },
      }).body,
    );
    expect(b.contents).toEqual([{ role: 'user', parts: [{ text: 'x' }] }]);
    expect(b.systemInstruction).toEqual({ parts: [{ text: 'S' }] });
    expect(b.tools[0].functionDeclarations).toHaveLength(1);
    expect(b.generationConfig).toEqual({ maxOutputTokens: 7, thinkingConfig: { thinkingLevel: 'HIGH' }, topK: 40 });
    expect(b.cachedContent).toBe('c/1');
  });
});

describe('응답 해석', () => {
  test('글 답: 받은 content 를 그대로 기록 항목 하나로(서명 포함). 추론 요약 부분은 답 글이 아니다', () => {
    const parts = [{ text: '생각', thought: true }, textPart('안녕', 'sig-1')];
    const r = parseTurnResponse(KIND, 200, JSON.stringify(response(parts)));
    expect(r.text).toBe('안녕');
    expect(r.stop).toBe('end');
    expect(r.finishReason).toBe('STOP');
    expect(r.toolCalls).toEqual([]);
    expect(r.rawAssistantItems).toEqual([{ role: 'model', parts }]);
  });

  test('도구 호출: finishReason 이 STOP 이어도 tool. id 가 오면 그것, 없으면 붙인 id. 인자는 객체 그대로', () => {
    const parts = [callPart('scene_read', { name: 'a' }, { thoughtSignature: 'sig-1' }), { functionCall: { id: 'fc-9', name: 'x' } }];
    const r = parseTurnResponse(KIND, 200, JSON.stringify(response(parts)));
    expect(r.stop).toBe('tool');
    expect(r.toolCalls[0]).toMatchObject({ name: 'scene_read', args: { name: 'a' } });
    expect(r.toolCalls[0].id).toMatch(/^gemini_local_/);
    expect(r.toolCalls[1]).toEqual({ id: 'fc-9', name: 'x', args: {} });
    // 기록은 받은 그대로(붙인 id 를 넣지 않는다)
    expect(r.rawAssistantItems).toEqual([{ role: 'model', parts }]);
  });

  test.each([
    ['MAX_TOKENS', 'length'],
    ['SAFETY', 'refusal'],
    ['RECITATION', 'refusal'],
    ['PROHIBITED_CONTENT', 'refusal'],
  ])('finishReason %s → %s — 도구 호출이 있어도 tool 로 바꾸지 않는다', (finish, stop) => {
    const body = response([callPart('scene_read', {}, { thoughtSignature: 's' })], {}, { finishReason: finish });
    const r = parseTurnResponse(KIND, 200, JSON.stringify(body));
    expect(r.stop).toBe(stop);
    expect(r.finishReason).toBe(finish);
  });

  test('내용 없이 온 답(SAFETY·MAX_TOKENS)은 기록에 붙일 것이 없다', () => {
    const r = parseTurnResponse(KIND, 200, JSON.stringify({ candidates: [{ finishReason: 'SAFETY', index: 0 }] }));
    expect(r.stop).toBe('refusal');
    expect(r.text).toBe('');
    expect(r.rawAssistantItems).toEqual([]);
    const cut = parseTurnResponse(
      KIND,
      200,
      JSON.stringify({ candidates: [{ content: { role: 'model' }, finishReason: 'MAX_TOKENS' }], usageMetadata: { promptTokenCount: 5, thoughtsTokenCount: 512 } }),
    );
    expect(cut.stop).toBe('length');
    expect(cut.rawAssistantItems).toEqual([]);
    expect(cut.usage).toEqual({ inputTokens: 5, outputTokens: 512, totalTokens: 517 });
  });

  test('입력이 막혀 candidates 없이 온 응답은 거절', () => {
    const r = parseTurnResponse(KIND, 200, JSON.stringify({ promptFeedback: { blockReason: 'PROHIBITED_CONTENT' } }));
    expect(r.stop).toBe('refusal');
    expect(r.finishReason).toBe('blocked:PROHIBITED_CONTENT');
    expect(r.rawAssistantItems).toEqual([]);
  });

  test('도구 호출을 잘못 낸 답(MALFORMED_FUNCTION_CALL)과 빈 응답은 오류', () => {
    const bad = { candidates: [{ content: { role: 'model', parts: [] }, finishReason: 'MALFORMED_FUNCTION_CALL' }] };
    expect(() => parseTurnResponse(KIND, 200, JSON.stringify(bad))).toThrow('MALFORMED_FUNCTION_CALL');
    expect(() => parseTurnResponse(KIND, 200, '{}')).toThrow('API 응답에 메시지가 비어 있습니다.');
  });

  test('2xx 가 아닌 응답: Google 모양 오류 문구를 뽑고 키 모양은 가린다. 배열로 감싼 본문도 읽는다', () => {
    const body = '{"error":{"code":400,"message":"API key not valid: AIzaSyA1234567890abcdefghijklmnopqrstuv","status":"INVALID_ARGUMENT"}}';
    let caught: unknown;
    try {
      parseTurnResponse(KIND, 400, body);
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(ProviderHttpError);
    expect((caught as Error).message).toBe('API 오류(400): API key not valid: AIzaSyA1[REDACTED]');
    expect(isRetryableError(caught)).toBe(false);
    expect(extractErrorText('[{"error":{"code":429,"message":"quota","status":"RESOURCE_EXHAUSTED"}}]')).toBe('quota');
  });

  test('사용량: prompt 에서 캐시 몫을 빼 새 입력으로, 추론 토큰은 출력에 더한다', () => {
    expect(
      geminiUsage({ promptTokenCount: 9120, cachedContentTokenCount: 9000, candidatesTokenCount: 20, thoughtsTokenCount: 10, totalTokenCount: 9150 }),
    ).toEqual({ inputTokens: 120, outputTokens: 30, totalTokens: 9150, cacheReadTokens: 9000 });
    expect(geminiUsage({ promptTokenCount: 10, candidatesTokenCount: 2 })).toEqual({ inputTokens: 10, outputTokens: 2, totalTokens: 12 });
    expect(geminiUsage(undefined)).toEqual({ inputTokens: 0, outputTokens: 0, totalTokens: 0 });
  });
});

describe('도구 결과', () => {
  const c = (id: string, name = 'image_view') => ({ id, name, args: {} });
  test('한 응답의 결과를 user content 하나에. response 는 객체, 그림은 parts 의 inlineData + 이름 가리키기, id 는 받은 것만 돌려준다', () => {
    const items = toolResultMessages(KIND, [
      { call: c('fc-1', 'scene_read'), result: { content: [{ type: 'text', text: 'ok' }] } },
      {
        call: c('gemini_local_abc_1'),
        result: {
          content: [
            { type: 'text', text: 'see' },
            { type: 'image', data: 'QUJD', mimeType: 'image/png' },
            { type: 'image', data: 'REVG', mimeType: 'image/webp' },
          ] as any,
        },
      },
      { call: c('fc-3'), result: { content: [{ type: 'text', text: 'bad' }], isError: true } },
      { call: c('fc-4'), result: { content: [{ type: 'image', data: 'R0hJ', mimeType: 'image/jpeg' }] as any } },
    ]);
    expect(items).toEqual([
      {
        role: 'user',
        parts: [
          { functionResponse: { id: 'fc-1', name: 'scene_read', response: { result: 'ok' } } },
          {
            functionResponse: {
              name: 'image_view',
              response: { result: 'see', image_1: { $ref: 'image_1.png' }, image_2: { $ref: 'image_2.webp' } },
              parts: [
                { inlineData: { mimeType: 'image/png', data: 'QUJD', displayName: 'image_1.png' } },
                { inlineData: { mimeType: 'image/webp', data: 'REVG', displayName: 'image_2.webp' } },
              ],
            },
          },
          { functionResponse: { id: 'fc-3', name: 'image_view', response: { error: 'bad' } } },
          {
            functionResponse: {
              id: 'fc-4',
              name: 'image_view',
              response: { result: '(empty result)', image_3: { $ref: 'image_3.jpg' } },
              parts: [{ inlineData: { mimeType: 'image/jpeg', data: 'R0hJ', displayName: 'image_3.jpg' } }],
            },
          },
        ],
      },
    ]);
  });
});

function sse(chunks: Record<string, unknown>[]): string {
  return chunks.map((c) => `data: ${JSON.stringify(c)}\r\n\r\n`).join('');
}
const chunk = (parts: unknown[], cand: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => ({
  candidates: [{ content: { role: 'model', parts }, index: 0, ...cand }],
  ...extra,
});

describe('스트리밍', () => {
  test('글 조각은 잇고, 글이 빈 서명 부분은 받은 그대로 따로 둔다. 사용량은 더하지 않고 마지막 값(조각이 어디서 잘려 와도)', () => {
    const text = sse([
      chunk([{ text: 'Hello ' }], {}, { usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 1, totalTokenCount: 101 } }),
      chunk([{ text: '세계' }], {}, { usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 2, totalTokenCount: 102 } }),
      chunk(
        [{ text: '', thoughtSignature: 'sig-1' }],
        { finishReason: 'STOP' },
        { usageMetadata: { promptTokenCount: 100, cachedContentTokenCount: 60, candidatesTokenCount: 3, thoughtsTokenCount: 7, totalTokenCount: 110 } },
      ),
    ]);
    for (const size of [1, 7, text.length]) {
      const deltas: string[] = [];
      const p = createTurnStreamParser(KIND, (d) => deltas.push(d));
      for (let i = 0; i < text.length; i += size) p.feed(text.slice(i, i + size));
      const r = p.finish();
      expect(deltas.join('')).toBe('Hello 세계');
      expect(r.text).toBe('Hello 세계');
      expect(r.stop).toBe('end');
      expect(r.usage).toEqual({ inputTokens: 40, outputTokens: 10, totalTokens: 110, cacheReadTokens: 60 });
      expect(r.rawAssistantItems).toEqual([{ role: 'model', parts: [{ text: 'Hello 세계' }, { text: '', thoughtSignature: 'sig-1' }] }]);
    }
  });

  test('서명이 붙은 글 부분에는 뒤 조각을 잇지 않는다. 추론 요약과 답 글도 섞지 않는다', () => {
    const p = createTurnStreamParser(KIND);
    p.feed(
      sse([
        chunk([{ text: '생각1', thought: true }]),
        chunk([{ text: '생각2', thought: true }]),
        chunk([{ text: 'A', thoughtSignature: 's1' }]),
        chunk([{ text: 'B' }]),
        chunk([{ text: 'C' }], { finishReason: 'STOP' }),
      ]),
    );
    const r = p.finish();
    expect(r.text).toBe('ABC');
    expect(r.rawAssistantItems).toEqual([
      { role: 'model', parts: [{ text: '생각1생각2', thought: true }, { text: 'A', thoughtSignature: 's1' }, { text: 'BC' }] },
    ]);
  });

  test('도구 호출 둘: 부분을 그대로(서명은 첫 호출에만), 끝은 tool', () => {
    const first = callPart('a', { x: 1 }, { thoughtSignature: 'sig-1' });
    const second = { functionCall: { id: 'fc-2', name: 'b', args: {} } };
    const p = createTurnStreamParser(KIND);
    p.feed(sse([chunk([first]), chunk([second], { finishReason: 'STOP' })]));
    const r = p.finish();
    expect(r.stop).toBe('tool');
    expect(r.toolCalls.map((c) => [c.name, c.args])).toEqual([
      ['a', { x: 1 }],
      ['b', {}],
    ]);
    expect(r.toolCalls[1].id).toBe('fc-2');
    expect(r.rawAssistantItems).toEqual([{ role: 'model', parts: [first, second] }]);
  });

  test('끝 표시 없이 끊기면 재시도 대상 전송 실패. 막힌 입력은 거절. 오류 조각은 오류(한도·과부하는 재시도 대상)', () => {
    const cut = createTurnStreamParser(KIND);
    cut.feed(sse([chunk([{ text: 'half' }])]));
    let caught: unknown;
    try {
      cut.finish();
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(TransportError);
    expect(isRetryableError(caught)).toBe(true);

    const blocked = createTurnStreamParser(KIND);
    blocked.feed(sse([{ promptFeedback: { blockReason: 'SAFETY' }, usageMetadata: { promptTokenCount: 3 } }]));
    expect(blocked.finish()).toMatchObject({ stop: 'refusal', finishReason: 'blocked:SAFETY', rawAssistantItems: [] });

    const busy = createTurnStreamParser(KIND);
    busy.feed(sse([chunk([{ text: 'x' }]), { error: { code: 503, message: 'overloaded', status: 'UNAVAILABLE' } }]));
    let busyError: unknown;
    try {
      busy.finish();
    } catch (e) {
      busyError = e;
    }
    expect((busyError as Error).message).toBe('API 오류(UNAVAILABLE): overloaded');
    expect(isRetryableError(busyError)).toBe(true);

    const bad = createTurnStreamParser(KIND);
    bad.feed(sse([{ error: { code: 400, message: 'bad request', status: 'INVALID_ARGUMENT' } }]));
    let badError: unknown;
    try {
      bad.finish();
    } catch (e) {
      badError = e;
    }
    expect((badError as Error).message).toBe('API 오류(INVALID_ARGUMENT): bad request');
    expect(isRetryableError(badError)).toBe(false);
  });
});

describe('턴 반복', () => {
  test('도구 호출 → 결과 → 답: 받은 content 와 결과 content 가 차례대로 쌓여 다음 요청의 contents 로 나간다', async () => {
    const first = [callPart('scene_read', { name: 'a' }, { thoughtSignature: 'sig-1' })];
    const second = [textPart('끝', 'sig-2')];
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
      model: 'gemini-4-hydrogen',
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
    const user = { role: 'user', parts: [{ text: '읽어 줘' }] };
    const toolOutput = { role: 'user', parts: [{ functionResponse: { name: 'scene_read', response: { result: 'scene a' } } }] };
    expect(bodies[1].contents).toEqual([user, { role: 'model', parts: first }, toolOutput]);
    expect(messages).toEqual([user, { role: 'model', parts: first }, toolOutput, { role: 'model', parts: second }]);
  });
});

describe('모델 목록과 가격', () => {
  test('models[] 의 name 에서 models/ 를 떼고, 대화를 못 하는 모델은 뺀다', () => {
    const r = parseAgentChatModelList(
      KIND,
      200,
      JSON.stringify({
        models: [
          { name: 'models/gemini-4-hydrogen', displayName: 'Gemini 4 Hydrogen', supportedGenerationMethods: ['generateContent', 'countTokens'] },
          { name: 'models/text-embedding-9', displayName: 'Embedding', supportedGenerationMethods: ['embedContent'] },
          { name: 'models/gemini-4-neon', displayName: 'gemini-4-neon' },
        ],
      }),
    );
    expect(r).toEqual({
      ok: true,
      models: [{ id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen' }, { id: 'gemini-4-neon' }],
    });
  });

  test('다른 형식의 목록은 그대로 읽는다(name 은 표시 이름)', () => {
    const r = parseAgentChatModelList('openai-compatible', 200, JSON.stringify({ data: [{ id: 'vendor/model-a', name: 'Model A' }] }));
    expect(r).toEqual({ ok: true, models: [{ id: 'vendor/model-a', label: 'Model A' }] });
  });

  test('내장 가격: 캐시 읽기는 표의 값, 추론 토큰은 출력 값으로 계산된다', () => {
    expect(resolveAgentChatPrice('gemini-4-hydrogen')).toMatchObject({ input: 1.5, output: 7.5, cacheRead: 0.075 });
    expect(resolveAgentChatPrice('models/gemini-4-carbon')).toMatchObject({ input: 4, output: 20, cacheRead: 0.2 });
    expect(resolveAgentChatPrice('gemini-4-neon-preview')).toMatchObject({ input: 3, output: 15 });
    const usage = geminiUsage({ promptTokenCount: 1_000_000, cachedContentTokenCount: 600_000, candidatesTokenCount: 100_000, thoughtsTokenCount: 100_000 });
    const c = estimateAgentChatCost(usage, resolveAgentChatPrice('gemini-4-hydrogen')!);
    expect(c.input).toBeCloseTo(0.6);
    expect(c.cacheRead).toBeCloseTo(0.045);
    expect(c.output).toBeCloseTo(1.5);
  });
});
