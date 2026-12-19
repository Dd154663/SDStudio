// 앱 안 대화 — 턴 반복(가짜 전송 각본): 도구 호출→결과→답, 상한, 취소, length·refusal, 도구 예외, 재시도, usage 합계,
// 그리고 끝난 뒤 대화 기록이 제공자 형식으로 정합한지(도구 호출마다 결과가 있음).
import type { AgentChatProviderKind, AgentChatRequest, AgentChatResponse } from '../../../shared/agentChat';
import { runChatTurn } from '../agentChat/turnLoop';
import { createAutomation } from '../agentChat/automation';
import { agentJobsPort, startAgentJob } from '../agentJobsApp';
import type { ChatTurnEvent, RunChatTurnOptions } from '../agentChat/turnLoop';
import type { AgentToolResult } from '../agent/agentEndpoint';

type Call = { id: string; name: string; input?: unknown };

test('자동화는 직접 연 프로젝트만 따라가며 사용자가 바꾼 프로젝트에는 예약하지 않는다', async () => {
  const signal = new AbortController().signal;
  let project = { name: 'A' };
  const run = jest.fn(async (name: string) => {
    if (name === 'project_open') project = { name: 'B' };
    return { content: [], structuredContent: { opened: project.name, alreadyOpen: false } };
  });
  const turn = createAutomation({
    signal, active: async () => true, progress: () => {}, jobs: agentJobsPort, run,
    project: () => project, projectName: () => project.name, generationIssue: () => undefined,
  });
  await turn.runTool('project_open', { name: 'B' }, signal);
  await turn.runTool('scene_read', {}, signal);
  project = { name: 'A' };
  await turn.runTool('automation_generate', { scenes: ['s'], count: 1 }, signal);
  expect(run.mock.calls.map(([name]) => name)).toEqual(['project_open', 'scene_read']);
  expect(await turn.check()).toBeTruthy();
});

test('자동화 대기는 완료와 타이머가 겹쳐도 한 번만 재개하고 취소 뒤에는 호출하지 않는다', async () => {
  jest.useFakeTimers();
  try {
    for (const cancel of [false, true]) {
      const entry = startAgentJob('test');
      if (!entry.ok) throw Error();
      const { job } = entry;
      const abort = new AbortController();
      let ready!: () => void;
      const sleeping = new Promise<void>(resolve => { ready = resolve; });
      const turn = createAutomation({
        signal: abort.signal, active: async () => true, progress: ready, jobs: agentJobsPort,
        project: () => 'p', projectName: () => 'p', generationIssue: () => undefined,
        run: async () => okResult(agentJobsPort.get(job.jobId)!.status),
      });
      const { opts, requests, messages } = baseOpts('anthropic', [
        { calls: [{ id: 'w', name: 'automation_wait', input: { jobId: job.jobId, seconds: 4800 } }] },
        { text: '완료' },
      ], { signal: abort.signal, runTool: turn.runTool, automationCheck: turn.check, maxModelCalls: 1 });
      const running = runChatTurn(opts);
      await sleeping;
      jest.setSystemTime(Date.now() + 4800000);
      expect(requests).toHaveLength(1);
      if (cancel) abort.abort();
      job.finish('done');
      expect((await running).status).toBe(cancel ? 'aborted' : 'done');
      expect(requests).toHaveLength(cancel ? 1 : 2);
      assertConsistent('anthropic', messages);
    }
  } finally {
    jest.useRealTimers();
  }
});
type Step =
  | { text?: string; calls?: Call[]; stop?: string; usage?: [number, number] }
  | { http: number; body?: string; retryAfterMs?: number }
  | { fail: 'network' | 'timeout' | 'aborted' | 'no-profile' }
  | { hang: true };

function anthropicBody(s: { text?: string; calls?: Call[]; stop?: string; usage?: [number, number] }): string {
  const content: unknown[] = [];
  if (s.text) content.push({ type: 'text', text: s.text });
  for (const c of s.calls ?? []) content.push({ type: 'tool_use', id: c.id, name: c.name, input: c.input ?? {} });
  return JSON.stringify({
    content,
    stop_reason: s.stop ?? (s.calls?.length ? 'tool_use' : 'end_turn'),
    usage: { input_tokens: s.usage?.[0] ?? 1, output_tokens: s.usage?.[1] ?? 1 },
  });
}

function openaiBody(s: { text?: string; calls?: Call[]; stop?: string; usage?: [number, number] }): string {
  const stopMap: Record<string, string> = { end_turn: 'stop', tool_use: 'tool_calls', max_tokens: 'length', refusal: 'content_filter' };
  const stop = s.stop ? (stopMap[s.stop] ?? s.stop) : s.calls?.length ? 'tool_calls' : 'stop';
  return JSON.stringify({
    choices: [
      {
        finish_reason: stop,
        message: {
          role: 'assistant',
          content: s.text ?? null,
          ...(s.calls?.length
            ? {
                tool_calls: s.calls.map((c) => ({
                  id: c.id,
                  type: 'function',
                  function: { name: c.name, arguments: typeof c.input === 'string' ? c.input : JSON.stringify(c.input ?? {}) },
                })),
              }
            : {}),
        },
      },
    ],
    usage: { prompt_tokens: s.usage?.[0] ?? 1, completion_tokens: s.usage?.[1] ?? 1 },
  });
}

function scriptTransport(provider: AgentChatProviderKind, steps: Step[]) {
  const requests: AgentChatRequest[] = [];
  const bodies: any[] = [];
  let i = 0;
  const transport = jest.fn(async (req: AgentChatRequest): Promise<AgentChatResponse> => {
    requests.push(req);
    bodies.push(JSON.parse(req.body));
    const s = steps[i++];
    if (!s) throw new Error('script exhausted');
    if ('hang' in s) return new Promise<AgentChatResponse>(() => {});
    if ('fail' in s) return { ok: false, reason: s.fail, message: s.fail };
    if ('http' in s) return { ok: true, status: s.http, body: s.body ?? '{}', ...(s.retryAfterMs !== undefined ? { retryAfterMs: s.retryAfterMs } : {}) };
    return { ok: true, status: 200, body: provider === 'anthropic' ? anthropicBody(s) : openaiBody(s) };
  });
  return { transport, requests, bodies };
}

const okResult = (text: string): AgentToolResult => ({ content: [{ type: 'text', text }] });

function baseOpts(provider: AgentChatProviderKind, steps: Step[], extra: Partial<RunChatTurnOptions> = {}) {
  const t = scriptTransport(provider, steps);
  const events: ChatTurnEvent[] = [];
  const messages: unknown[] = [{ role: 'user', content: 'go' }];
  const runTool = jest.fn(async (name: string, _args: Record<string, unknown>, _signal: AbortSignal) => okResult(`ran ${name}`));
  const cancelTransport = jest.fn();
  const opts: RunChatTurnOptions = {
    provider,
    profileId: 'p1',
    model: 'm',
    system: 'SYS',
    messages,
    tools: [{ name: 'scene_read', description: 'd', parameters: { type: 'object' } }],
    transport: t.transport,
    cancelTransport,
    runTool,
    signal: new AbortController().signal,
    onEvent: (e) => events.push(e),
    sleep: async () => {},
    ...extra,
  };
  return { opts, events, messages, runTool, cancelTransport, ...t };
}

/** 대화 기록 정합: 도구 호출이 있는 assistant 메시지 바로 뒤에 그 호출 id 모두의 결과가 있다. */
function assertConsistent(provider: AgentChatProviderKind, messages: any[]) {
  for (let k = 0; k < messages.length; k++) {
    const m = messages[k];
    if (m.role !== 'assistant') continue;
    if (provider === 'anthropic') {
      const ids = (m.content as any[]).filter((b) => b.type === 'tool_use').map((b) => b.id);
      if (!ids.length) continue;
      const next = messages[k + 1];
      expect(next?.role).toBe('user');
      const got = (next.content as any[]).filter((b) => b.type === 'tool_result').map((b) => b.tool_use_id);
      expect(got).toEqual(ids);
    } else {
      const ids = (m.tool_calls ?? []).map((c: any) => c.id);
      if (!ids.length) continue;
      const got = messages.slice(k + 1, k + 1 + ids.length).map((x: any) => (x.role === 'tool' ? x.tool_call_id : null));
      expect(got).toEqual(ids);
    }
  }
}

describe.each(['anthropic', 'openai-compatible'] as AgentChatProviderKind[])('runChatTurn (%s)', (provider) => {
  test('도구 호출 → 결과 → 답, usage 합계, 이벤트, 요청 형식', async () => {
    const { opts, events, messages, runTool, requests, bodies } = baseOpts(provider, [
      { text: 'checking', calls: [{ id: 'c1', name: 'scene_read', input: { a: 1 } }, { id: 'c2', name: 'scene_read' }], usage: [10, 2] },
      { text: 'Done.', usage: [20, 3] },
    ]);
    const r = await runChatTurn(opts);
    expect(r.status).toBe('done');
    expect(r.text).toBe('Done.');
    expect(r.modelCalls).toBe(2);
    expect(r.usage.inputTokens).toBe(30);
    expect(r.usage.outputTokens).toBe(5);
    expect(runTool).toHaveBeenCalledTimes(2);
    expect((runTool.mock.calls[0] as unknown[])[1]).toEqual({ a: 1 });
    expect(requests[0].profileId).toBe('p1');
    expect(requests[0].requestId).not.toBe(requests[1].requestId);
    if (provider === 'anthropic') expect(requests[0].headers).toEqual({ 'anthropic-version': '2023-06-01' });
    // 두 번째 요청에는 도구 결과가 실려 있다
    expect(JSON.stringify(bodies[1])).toContain('ran scene_read');
    expect(events.map((e) => e.type)).toEqual([
      'model_call', 'usage', 'assistant_text', 'tool_call', 'tool_result', 'tool_call', 'tool_result',
      'model_call', 'usage', 'assistant_text',
    ]);
    assertConsistent(provider, messages as any[]);
  });

  test('반복 상한 → limit, 기록 정합', async () => {
    const step = { calls: [{ id: 'x', name: 'scene_read' }] };
    const { opts, messages, transport } = baseOpts(provider, [
      { calls: [{ id: 'a1', name: 'scene_read' }] },
      { calls: [{ id: 'a2', name: 'scene_read' }] },
      step,
    ], { maxModelCalls: 2 });
    const r = await runChatTurn(opts);
    expect(r.status).toBe('limit');
    expect(r.modelCalls).toBe(2);
    expect(transport).toHaveBeenCalledTimes(2);
    assertConsistent(provider, messages as any[]);
  });

  test.each([['max_tokens'], ['refusal']])('stop %s → 도구 미실행·stopped·채운 오류 결과', async (stop) => {
    const { opts, messages, runTool } = baseOpts(provider, [{ text: 'partial', calls: [{ id: 'c1', name: 'scene_read' }], stop }]);
    const r = await runChatTurn(opts);
    expect(r.status).toBe('stopped');
    expect(runTool).not.toHaveBeenCalled();
    assertConsistent(provider, messages as any[]);
    expect(JSON.stringify(messages[messages.length - 1])).toContain('Not executed');
  });

  test('도구 예외·인자 해석 실패 → 오류 결과로 계속', async () => {
    const { opts, messages, runTool } = baseOpts(provider, [
      { calls: [{ id: 'c1', name: 'scene_read' }, { id: 'c2', name: 'scene_read', input: '{broken' }] },
      { text: 'ok' },
    ]);
    runTool.mockImplementationOnce(async () => {
      throw new Error('boom');
    });
    const r = await runChatTurn(opts);
    expect(r.status).toBe('done');
    expect(runTool).toHaveBeenCalledTimes(1);
    const all = JSON.stringify(messages);
    expect(all).toContain('Tool failed: boom');
    expect(all).toMatch(/not valid JSON/);
    assertConsistent(provider, messages as any[]);
  });

  test('재시도 이벤트(429 retryAfter·network) 뒤 성공', async () => {
    const sleeps: number[] = [];
    const { opts, events } = baseOpts(
      provider,
      [{ http: 429, body: JSON.stringify({ error: { message: 'slow down' } }), retryAfterMs: 1234 }, { fail: 'network' }, { text: 'hi' }],
      { sleep: async (ms) => void sleeps.push(ms) },
    );
    const r = await runChatTurn(opts);
    expect(r.status).toBe('done');
    expect(r.modelCalls).toBe(1);
    expect(sleeps).toEqual([1234, 6000]);
    expect(events.filter((e) => e.type === 'retry')).toEqual([
      { type: 'retry', attempt: 1, delayMs: 1234, reason: 'HTTP 429' },
      { type: 'retry', attempt: 2, delayMs: 6000, reason: 'network' },
    ]);
  });

  test('재시도하지 않는 오류 → error(키 가림)', async () => {
    const { opts, transport } = baseOpts(provider, [
      { http: 401, body: JSON.stringify({ error: { message: 'invalid key sk-abcdefgh12345678901234' } }) },
    ]);
    const r = await runChatTurn(opts);
    expect(r.status).toBe('error');
    expect(transport).toHaveBeenCalledTimes(1);
    expect(r.error).toContain('401');
    expect(r.error).not.toContain('12345678901234');
  });

  test('모델 호출 중 취소 → 전송 취소·aborted', async () => {
    const ac = new AbortController();
    const { opts, cancelTransport, requests } = baseOpts(provider, [{ hang: true }], { signal: ac.signal });
    const p = runChatTurn(opts);
    await new Promise((r) => setTimeout(r, 0));
    ac.abort();
    const r = await p;
    expect(r.status).toBe('aborted');
    expect(cancelTransport).toHaveBeenCalledWith(requests[0].requestId);
  });

  test('도구 실행 중 취소 → 남은 호출은 실행하지 않음, 기록 정합', async () => {
    const ac = new AbortController();
    const { opts, messages, runTool } = baseOpts(
      provider,
      [{ calls: [{ id: 'c1', name: 'scene_read' }, { id: 'c2', name: 'scene_read' }] }, { text: 'never' }],
      { signal: ac.signal },
    );
    runTool.mockImplementationOnce(async (_n: string) => {
      ac.abort();
      return okResult('first');
    });
    const r = await runChatTurn(opts);
    expect(r.status).toBe('aborted');
    expect(runTool).toHaveBeenCalledTimes(1);
    assertConsistent(provider, messages as any[]);
    const last = JSON.stringify(messages.slice(-2));
    expect(last).toContain('first');
    expect(last).toContain('Not executed');
  });

  test('전송이 aborted 로 답하면 재시도하지 않고 aborted', async () => {
    const { opts, transport } = baseOpts(provider, [{ fail: 'aborted' }]);
    const r = await runChatTurn(opts);
    expect(r.status).toBe('aborted');
    expect(transport).toHaveBeenCalledTimes(1);
  });

  test('시작 전에 취소돼 있으면 모델을 부르지 않음', async () => {
    const ac = new AbortController();
    ac.abort();
    const { opts, transport } = baseOpts(provider, [{ text: 'x' }], { signal: ac.signal });
    const r = await runChatTurn(opts);
    expect(r.status).toBe('aborted');
    expect(transport).not.toHaveBeenCalled();
  });
});

// ── 스트리밍 경로 ──
type StreamStep =
  | { chunks: string[]; then?: 'ok' | 'network' | 'hang' }
  | { full: string };

function anthropicSse(text: string, calls: Call[] = [], stop?: string): string {
  const ev: unknown[] = [{ type: 'message_start', message: { usage: { input_tokens: 3, output_tokens: 0 } } }];
  let i = 0;
  if (text) {
    ev.push({ type: 'content_block_start', index: i, content_block: { type: 'text', text: '' } });
    for (const part of [text.slice(0, 2), text.slice(2)]) if (part) ev.push({ type: 'content_block_delta', index: i, delta: { type: 'text_delta', text: part } });
    i++;
  }
  for (const c of calls) {
    ev.push({ type: 'content_block_start', index: i, content_block: { type: 'tool_use', id: c.id, name: c.name, input: {} } });
    ev.push({ type: 'content_block_delta', index: i, delta: { type: 'input_json_delta', partial_json: JSON.stringify(c.input ?? {}) } });
    i++;
  }
  ev.push({ type: 'message_delta', delta: { stop_reason: stop ?? (calls.length ? 'tool_use' : 'end_turn') }, usage: { output_tokens: 2 } });
  ev.push({ type: 'message_stop' });
  return ev.map((e: any) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join('');
}

function openaiSse(text: string, calls: Call[] = []): string {
  const out: unknown[] = [];
  if (text) for (const part of [text.slice(0, 2), text.slice(2)]) if (part) out.push({ choices: [{ delta: { content: part } }] });
  calls.forEach((c, index) =>
    out.push({ choices: [{ delta: { tool_calls: [{ index, id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.input ?? {}) } }] } }] }),
  );
  out.push({ choices: [{ delta: {}, finish_reason: calls.length ? 'tool_calls' : 'stop' }] });
  out.push({ choices: [], usage: { prompt_tokens: 3, completion_tokens: 2, total_tokens: 5 } });
  return out.map((c) => `data: ${JSON.stringify(c)}\n\n`).join('') + 'data: [DONE]\n\n';
}

function sseFor(provider: AgentChatProviderKind, text: string, calls: Call[] = []): string {
  return provider === 'anthropic' ? anthropicSse(text, calls) : openaiSse(text, calls);
}

/** 글을 작은 조각으로(줄 중간에서 잘리게) */
function chunked(text: string, size = 17): string[] {
  const out: string[] = [];
  for (let i = 0; i < text.length; i += size) out.push(text.slice(i, i + size));
  return out;
}

function streamTransport(steps: StreamStep[]) {
  const requests: AgentChatRequest[] = [];
  const bodies: any[] = [];
  let i = 0;
  const transport = jest.fn(async (req: AgentChatRequest, onChunk?: (t: string) => void): Promise<AgentChatResponse> => {
    requests.push(req);
    bodies.push(JSON.parse(req.body));
    const s = steps[i++];
    if (!s) throw new Error('script exhausted');
    if ('full' in s) return { ok: true, status: 200, body: s.full };
    for (const c of s.chunks) {
      onChunk?.(c);
      await Promise.resolve();
    }
    if (s.then === 'network') return { ok: false, reason: 'network', message: 'reset' };
    if (s.then === 'hang') return new Promise<AgentChatResponse>(() => {});
    return { ok: true, status: 200, body: '', streamed: true };
  });
  return { transport, requests, bodies };
}

function streamOpts(provider: AgentChatProviderKind, steps: StreamStep[], extra: Partial<RunChatTurnOptions> = {}) {
  const t = streamTransport(steps);
  const events: ChatTurnEvent[] = [];
  const messages: unknown[] = [{ role: 'user', content: 'go' }];
  const runTool = jest.fn(async (name: string) => okResult(`ran ${name}`));
  const opts: RunChatTurnOptions = {
    provider,
    profileId: 'p1',
    model: 'm',
    system: 'SYS',
    messages,
    tools: [{ name: 'scene_read', description: 'd', parameters: { type: 'object' } }],
    transport: t.transport,
    cancelTransport: jest.fn(),
    runTool,
    signal: new AbortController().signal,
    onEvent: (e) => events.push(e),
    sleep: async () => {},
    stream: true,
    ...extra,
  };
  return { opts, events, messages, runTool, ...t };
}

describe.each(['anthropic', 'openai-compatible'] as AgentChatProviderKind[])('runChatTurn 스트리밍 (%s)', (provider) => {
  test('조각 → delta 이벤트 → 확정, 도구 반복도 돈다, 요청에 stream', async () => {
    const { opts, events, messages, runTool, requests, bodies } = streamOpts(provider, [
      { chunks: chunked(sseFor(provider, 'Looking', [{ id: 'c1', name: 'scene_read', input: { a: 1 } }])) },
      { chunks: chunked(sseFor(provider, 'Done!')) },
    ]);
    const r = await runChatTurn(opts);
    expect(r.status).toBe('done');
    expect(r.text).toBe('Done!');
    expect(r.modelCalls).toBe(2);
    expect(runTool).toHaveBeenCalledTimes(1);
    expect((runTool.mock.calls[0] as unknown[])[1]).toEqual({ a: 1 });
    expect(requests[0].stream).toBe(true);
    expect(bodies[0].stream).toBe(true);
    if (provider === 'openai-compatible') expect(bodies[0].stream_options).toEqual({ include_usage: true });
    expect(JSON.stringify(bodies[1])).toContain('ran scene_read');
    const types = events.map((e) => e.type);
    expect(types).toEqual([
      'model_call', 'assistant_delta', 'assistant_delta', 'usage', 'assistant_text', 'tool_call', 'tool_result',
      'model_call', 'assistant_delta', 'assistant_delta', 'usage', 'assistant_text',
    ]);
    const deltas = events.filter((e) => e.type === 'assistant_delta').map((e: any) => e.text).join('');
    expect(deltas).toBe('LookingDone!');
    expect(r.usage.outputTokens).toBe(4);
    assertConsistent(provider, messages as any[]);
  });

  test('서버가 통째로 준 경우(streamed 없음) 기존 해석으로 대체', async () => {
    const full = provider === 'anthropic' ? anthropicBody({ text: 'whole' }) : openaiBody({ text: 'whole' });
    const { opts, events } = streamOpts(provider, [{ full }]);
    const r = await runChatTurn(opts);
    expect(r.status).toBe('done');
    expect(r.text).toBe('whole');
    expect(events.map((e) => e.type)).toEqual(['model_call', 'usage', 'assistant_text']);
  });

  test('도중 실패 → reset → 재시도 → 확정', async () => {
    const good = sseFor(provider, 'Second');
    const { opts, events, transport } = streamOpts(provider, [
      { chunks: chunked(sseFor(provider, 'First try')), then: 'network' },
      { chunks: chunked(good) },
    ]);
    const r = await runChatTurn(opts);
    expect(r.status).toBe('done');
    expect(r.text).toBe('Second');
    expect(transport).toHaveBeenCalledTimes(2);
    const types = events.map((e) => e.type);
    const reset = types.indexOf('assistant_reset');
    expect(reset).toBeGreaterThan(types.indexOf('assistant_delta'));
    expect(types[reset + 1]).toBe('retry');
    expect(types.slice(reset + 2)).toEqual(['assistant_delta', 'assistant_delta', 'usage', 'assistant_text']);
  });

  test('끝 표시 없이 끊긴 스트림(streamed: true) → reset 뒤 재시도', async () => {
    const whole = sseFor(provider, 'Cut here');
    const { opts, events, transport } = streamOpts(provider, [
      // 글 조각까지는 오고 끝 표시(message_delta / finish_reason·[DONE]) 앞에서 끊김
      { chunks: [whole.slice(0, provider === 'anthropic' ? whole.indexOf('event: message_delta') : whole.lastIndexOf('data:', whole.indexOf('"finish_reason"')))] },
      { chunks: [sseFor(provider, 'OK')] },
    ]);
    const r = await runChatTurn(opts);
    expect(r.status).toBe('done');
    expect(r.text).toBe('OK');
    expect(transport).toHaveBeenCalledTimes(2);
    expect(events.filter((e) => e.type === 'retry')).toEqual([{ type: 'retry', attempt: 1, delayMs: 3000, reason: 'network' }]);
    expect(events.some((e) => e.type === 'assistant_reset')).toBe(true);
  });

  test('조각을 받는 중 취소 → reset·aborted, 늦게 온 조각은 버림', async () => {
    const ac = new AbortController();
    let late: ((t: string) => void) | undefined;
    const events: ChatTurnEvent[] = [];
    const transport = jest.fn(async (_req: AgentChatRequest, onChunk?: (t: string) => void) => {
      late = onChunk;
      onChunk?.(sseFor(provider, 'Partial answer'));
      return new Promise<AgentChatResponse>(() => {});
    });
    const { opts } = streamOpts(provider, [], { signal: ac.signal, transport, onEvent: (e) => events.push(e) });
    const p = runChatTurn(opts);
    await new Promise((r) => setTimeout(r, 0));
    expect(events.some((e) => e.type === 'assistant_delta')).toBe(true);
    ac.abort();
    const r = await p;
    expect(r.status).toBe('aborted');
    expect(events[events.length - 1]).toEqual({ type: 'assistant_reset' });
    const n = events.length;
    late?.(sseFor(provider, 'more text'));
    expect(events.length).toBe(n);
  });

  test('조각을 하나도 안 보냈으면 reset 을 내지 않음', async () => {
    const { opts, events } = streamOpts(provider, [{ chunks: [], then: 'network' }, { chunks: [sseFor(provider, 'Fine')] }]);
    const r = await runChatTurn(opts);
    expect(r.status).toBe('done');
    expect(events.some((e) => e.type === 'assistant_reset')).toBe(false);
  });

  test('stream 끄면 req.stream·본문 stream 없음, onChunk 넘기지 않음', async () => {
    const { opts, requests, bodies, transport } = streamOpts(provider, [{ full: provider === 'anthropic' ? anthropicBody({ text: 'x' }) : openaiBody({ text: 'x' }) }], { stream: false });
    await runChatTurn(opts);
    expect(requests[0].stream).toBeUndefined();
    expect(bodies[0].stream).toBeUndefined();
    expect(transport.mock.calls[0]).toHaveLength(1);
  });
});
