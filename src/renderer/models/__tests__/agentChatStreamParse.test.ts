// 앱 안 대화 — 스트리밍(SSE) 해석: 두 형식의 글·도구 호출·thinking 서명 보존·usage·stop,
// 조각 경계(줄·JSON·글자 중간), 오류 이벤트, 끝 표시 없는 끊김, 비스트리밍 해석과의 대조.
import { parseTurnResponse, ProviderHttpError } from '../agentChat/providers';
import { isRetryableError, TransportError } from '../agentChat/retry';
import { createTurnStreamParser } from '../agentChat/streamParse';

function sse(events: unknown[], crlf = false): string {
  const nl = crlf ? '\r\n' : '\n';
  return events
    .map((e: any) => (e === '[DONE]' ? `data: [DONE]${nl}${nl}` : `event: ${e.type ?? 'message'}${nl}data: ${JSON.stringify(e)}${nl}${nl}`))
    .join('');
}

function oaiSse(chunks: unknown[], done = true, crlf = false): string {
  const nl = crlf ? '\r\n' : '\n';
  return chunks.map((c) => `data: ${JSON.stringify(c)}${nl}${nl}`).join('') + (done ? `data: [DONE]${nl}${nl}` : '');
}

/** 글을 n 글자씩 잘라 먹인다 */
function feedSplit(parser: { feed(t: string): void }, text: string, size: number) {
  for (let i = 0; i < text.length; i += size) parser.feed(text.slice(i, i + size));
}

const ANTHROPIC_EVENTS = [
  {
    type: 'message_start',
    message: {
      id: 'msg_1',
      type: 'message',
      role: 'assistant',
      content: [],
      stop_reason: null,
      usage: {
        input_tokens: 12,
        output_tokens: 1,
        cache_read_input_tokens: 100,
        cache_creation_input_tokens: 40,
        cache_creation: { ephemeral_5m_input_tokens: 10, ephemeral_1h_input_tokens: 30 },
      },
    },
  },
  { type: 'ping' },
  { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } },
  { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'hmm ' } },
  { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'ok' } },
  { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'SIG123' } },
  { type: 'content_block_stop', index: 0 },
  { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } },
  { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: '안녕하세요 ' } },
  { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: '😀 보겠습니다.' } },
  { type: 'content_block_stop', index: 1 },
  { type: 'content_block_start', index: 2, content_block: { type: 'tool_use', id: 'toolu_1', name: 'scene_read', input: {} } },
  { type: 'content_block_delta', index: 2, delta: { type: 'input_json_delta', partial_json: '{"na' } },
  { type: 'content_block_delta', index: 2, delta: { type: 'input_json_delta', partial_json: 'me":"씬' } },
  { type: 'content_block_delta', index: 2, delta: { type: 'input_json_delta', partial_json: '1"}' } },
  { type: 'content_block_stop', index: 2 },
  { type: 'content_block_start', index: 3, content_block: { type: 'tool_use', id: 'toolu_2', name: 'project_list', input: {} } },
  { type: 'content_block_delta', index: 3, delta: { type: 'input_json_delta', partial_json: '' } },
  { type: 'content_block_stop', index: 3 },
  { type: 'content_block_start', index: 4, content_block: { type: 'redacted_thinking', data: 'ENC' } },
  { type: 'content_block_stop', index: 4 },
  { type: 'message_delta', delta: { stop_reason: 'tool_use', stop_sequence: null }, usage: { output_tokens: 55 } },
  { type: 'message_stop' },
];

/** 같은 응답의 비스트리밍 본문 */
const ANTHROPIC_FULL = {
  content: [
    { type: 'thinking', thinking: 'hmm ok', signature: 'SIG123' },
    { type: 'text', text: '안녕하세요 😀 보겠습니다.' },
    { type: 'tool_use', id: 'toolu_1', name: 'scene_read', input: { name: '씬1' } },
    { type: 'tool_use', id: 'toolu_2', name: 'project_list', input: {} },
    { type: 'redacted_thinking', data: 'ENC' },
  ],
  stop_reason: 'tool_use',
  usage: {
    input_tokens: 12,
    output_tokens: 55,
    cache_read_input_tokens: 100,
    cache_creation_input_tokens: 40,
    cache_creation: { ephemeral_5m_input_tokens: 10, ephemeral_1h_input_tokens: 30 },
  },
};

describe('streamParse — anthropic', () => {
  test('글·도구 여러 개·thinking 서명 보존·usage·stop, 비스트리밍과 같은 결과', () => {
    const deltas: string[] = [];
    const p = createTurnStreamParser('anthropic', (t) => deltas.push(t));
    p.feed(sse(ANTHROPIC_EVENTS));
    const r = p.finish();
    const full = parseTurnResponse('anthropic', 200, JSON.stringify(ANTHROPIC_FULL));
    expect(r).toEqual(full);
    expect(deltas.join('')).toBe('안녕하세요 😀 보겠습니다.');
    expect(r.toolCalls).toEqual([
      { id: 'toolu_1', name: 'scene_read', args: { name: '씬1' } },
      { id: 'toolu_2', name: 'project_list', args: {} },
    ]);
    expect((r.rawAssistantMessage as any).content[0]).toEqual({ type: 'thinking', thinking: 'hmm ok', signature: 'SIG123' });
    expect(r.usage).toEqual({ inputTokens: 12, outputTokens: 55, totalTokens: 207, cacheReadTokens: 100, cacheWriteTokens: 40, cacheWrite1hTokens: 30 });
    expect(r.stop).toBe('tool');
  });

  test.each([1, 2, 3, 7, 13])('조각 경계가 줄·JSON·글자 사이에 걸려도 같은 결과(%i 글자씩, CRLF 포함)', (size) => {
    const expected = parseTurnResponse('anthropic', 200, JSON.stringify(ANTHROPIC_FULL));
    for (const crlf of [false, true]) {
      const deltas: string[] = [];
      const p = createTurnStreamParser('anthropic', (t) => deltas.push(t));
      feedSplit(p, sse(ANTHROPIC_EVENTS, crlf), size);
      expect(p.finish()).toEqual(expected);
      expect(deltas.join('')).toBe('안녕하세요 😀 보겠습니다.');
    }
  });

  test('글 블록이 둘이면 조각 사이에 줄바꿈(결과 글과 같게)', () => {
    const deltas: string[] = [];
    const p = createTurnStreamParser('anthropic', (t) => deltas.push(t));
    p.feed(
      sse([
        { type: 'message_start', message: { usage: { input_tokens: 1, output_tokens: 0 } } },
        { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
        { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'A' } },
        { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } },
        { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'B' } },
        { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 2 } },
      ]),
    );
    const r = p.finish();
    expect(r.text).toBe('A\nB');
    expect(deltas.join('')).toBe(r.text);
    expect(r.stop).toBe('end');
  });

  test.each([
    ['end_turn', 'end'],
    ['max_tokens', 'length'],
    ['refusal', 'refusal'],
    ['pause_turn', 'other'],
  ])('stop %s → %s', (reason, stop) => {
    const p = createTurnStreamParser('anthropic');
    p.feed(
      sse([
        { type: 'message_start', message: { usage: { input_tokens: 1 } } },
        { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
        { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'x' } },
        { type: 'message_delta', delta: { stop_reason: reason }, usage: { output_tokens: 1 } },
      ]),
    );
    expect(p.finish().stop).toBe(stop);
  });

  test('깨진 인자 JSON(끊김) → 해석 실패 표시, raw 에는 빈 객체', () => {
    const p = createTurnStreamParser('anthropic');
    p.feed(
      sse([
        { type: 'message_start', message: { usage: { input_tokens: 1 } } },
        { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 't', name: 'n', input: {} } },
        { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: '{"a":' } },
        { type: 'message_delta', delta: { stop_reason: 'max_tokens' }, usage: { output_tokens: 1 } },
        { type: 'message_stop' },
      ]),
    );
    const r = p.finish();
    expect(r.stop).toBe('length');
    expect(r.toolCalls[0].argsError).toBeTruthy();
    expect((r.rawAssistantMessage as any).content[0].input).toEqual({});
  });

  test('error 이벤트: overloaded_error 는 재시도 대상, 그 밖은 일반 오류', () => {
    const p = createTurnStreamParser('anthropic');
    p.feed(sse([{ type: 'message_start', message: { usage: {} } }, { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }]));
    let err: any;
    try {
      p.finish();
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(ProviderHttpError);
    expect(isRetryableError(err)).toBe(true);
    expect(err.message).toContain('Overloaded');

    const q = createTurnStreamParser('anthropic');
    q.feed(sse([{ type: 'error', error: { type: 'invalid_request_error', message: 'bad sk-abcdefgh12345678901234' } }]));
    let err2: any;
    try {
      q.finish();
    } catch (e) {
      err2 = e;
    }
    expect(err2).toBeInstanceOf(Error);
    expect(isRetryableError(err2)).toBe(false);
    expect(err2.message).not.toContain('12345678901234');
  });

  test('끝 표시 없이 끊김 → 재시도 대상 전송 실패', () => {
    const p = createTurnStreamParser('anthropic');
    const cut = sse(ANTHROPIC_EVENTS.slice(0, 12));
    p.feed(cut.slice(0, cut.length - 5));
    let err: any;
    try {
      p.finish();
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(TransportError);
    expect(err.reason).toBe('network');
    expect(isRetryableError(err)).toBe(true);
  });

  test('마지막 빈 줄 없이 끝나도 마지막 이벤트를 읽는다', () => {
    const p = createTurnStreamParser('anthropic');
    const text = sse([
      { type: 'message_start', message: { usage: { input_tokens: 1 } } },
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'hi' } },
      { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 1 } },
    ]).trimEnd();
    p.feed(text);
    expect(p.finish().text).toBe('hi');
  });
});

const OAI_CHUNKS = [
  { id: 'c', choices: [{ index: 0, delta: { role: 'assistant', content: '' } }] },
  { id: 'c', choices: [{ index: 0, delta: { content: '찾아 ' } }] },
  { id: 'c', choices: [{ index: 0, delta: { content: '볼게요 😀' } }] },
  {
    id: 'c',
    choices: [
      {
        index: 0,
        delta: {
          tool_calls: [
            { index: 0, id: 'call_a', type: 'function', function: { name: 'scene_read', arguments: '' } },
          ],
        },
      },
    ],
  },
  { id: 'c', choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: '{"name":' } }] } }] },
  { id: 'c', choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: '"씬1"}' } }] } }] },
  {
    id: 'c',
    choices: [{ index: 0, delta: { tool_calls: [{ index: 1, id: 'call_b', type: 'function', function: { name: 'project_list', arguments: '' } }] } }],
  },
  { id: 'c', choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }] },
  { id: 'c', choices: [], usage: { prompt_tokens: 100, completion_tokens: 9, total_tokens: 109, prompt_tokens_details: { cached_tokens: 60 } } },
];

const OAI_FULL = {
  choices: [
    {
      finish_reason: 'tool_calls',
      message: {
        role: 'assistant',
        content: '찾아 볼게요 😀',
        tool_calls: [
          { id: 'call_a', type: 'function', function: { name: 'scene_read', arguments: '{"name":"씬1"}' } },
          { id: 'call_b', type: 'function', function: { name: 'project_list', arguments: '' } },
        ],
      },
    },
  ],
  usage: { prompt_tokens: 100, completion_tokens: 9, total_tokens: 109, prompt_tokens_details: { cached_tokens: 60 } },
};

describe('streamParse — openai-compatible', () => {
  test('글·도구 호출 여러 개(인자 조각)·usage·stop, 비스트리밍과 같은 결과', () => {
    const deltas: string[] = [];
    const p = createTurnStreamParser('openai-compatible', (t) => deltas.push(t));
    p.feed(oaiSse(OAI_CHUNKS));
    const r = p.finish();
    expect(r).toEqual(parseTurnResponse('openai-compatible', 200, JSON.stringify(OAI_FULL)));
    expect(deltas.join('')).toBe('찾아 볼게요 😀');
    expect(r.toolCalls).toEqual([
      { id: 'call_a', name: 'scene_read', args: { name: '씬1' } },
      { id: 'call_b', name: 'project_list', args: {} },
    ]);
    expect(r.usage).toEqual({ inputTokens: 40, outputTokens: 9, totalTokens: 109, cacheReadTokens: 60 });
    expect(r.stop).toBe('tool');
  });

  test.each([1, 2, 5, 11])('조각 경계(%i 글자씩, CRLF 포함)', (size) => {
    const expected = parseTurnResponse('openai-compatible', 200, JSON.stringify(OAI_FULL));
    for (const crlf of [false, true]) {
      const p = createTurnStreamParser('openai-compatible');
      feedSplit(p, oaiSse(OAI_CHUNKS, true, crlf), size);
      expect(p.finish()).toEqual(expected);
    }
  });

  test.each([
    ['stop', 'end'],
    ['length', 'length'],
    ['content_filter', 'refusal'],
  ])('stop %s → %s', (reason, stop) => {
    const p = createTurnStreamParser('openai-compatible');
    p.feed(oaiSse([{ choices: [{ delta: { content: 'x' } }] }, { choices: [{ delta: {}, finish_reason: reason }] }]));
    expect(p.finish().stop).toBe(stop);
  });

  test('id 없이 온 호출은 채워서 raw 와 맞춘다', () => {
    const p = createTurnStreamParser('openai-compatible');
    p.feed(oaiSse([{ choices: [{ delta: { tool_calls: [{ index: 0, function: { name: 'n', arguments: '{}' } }] }, finish_reason: 'stop' }] }]));
    const r = p.finish();
    expect(r.stop).toBe('tool');
    expect(r.toolCalls[0].id).toMatch(/^call_local_/);
    expect((r.rawAssistantMessage as any).tool_calls[0].id).toBe(r.toolCalls[0].id);
  });

  test('[DONE] 만 있고 finish_reason 이 없어도 끝으로 본다', () => {
    const p = createTurnStreamParser('openai-compatible');
    p.feed(oaiSse([{ choices: [{ delta: { content: 'hi' } }] }]));
    expect(p.finish().text).toBe('hi');
  });

  test('error 본문 → 오류', () => {
    const p = createTurnStreamParser('openai-compatible');
    p.feed(oaiSse([{ error: { message: 'Rate limit hit' } }], false));
    expect(() => p.finish()).toThrow(/Rate limit hit/);
  });

  test('끝 표시 없이 끊김 → 재시도 대상 전송 실패', () => {
    const p = createTurnStreamParser('openai-compatible');
    p.feed(oaiSse(OAI_CHUNKS.slice(0, 5), false));
    let err: any;
    try {
      p.finish();
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(TransportError);
    expect(isRetryableError(err)).toBe(true);
  });

  test('onDelta 가 던져도 해석은 계속', () => {
    const p = createTurnStreamParser('openai-compatible', () => {
      throw new Error('ui');
    });
    p.feed(oaiSse([{ choices: [{ delta: { content: 'a' } }] }, { choices: [{ delta: { content: 'b' }, finish_reason: 'stop' }] }]));
    expect(p.finish().text).toBe('ab');
  });
});
