// 앱 안 대화 — 대화 상태(chatSession): 한 턴의 흐름, 「계속」·「다시 시도」, 제공자 종류·모델이 바뀌면 새 대화,
// 스트리밍 줄(조각 → 확정·버림), 예상 비용 누적.
import { AgentChatSession, AGENT_CHAT_TEXT } from '../agentChat/chatSession';
import type { AgentChatSessionDeps } from '../agentChat/chatSession';
import { AGENT_CHAT_DEFAULT_OPTIONS } from '../../../shared/agentChat';
import type { AgentChatProfile } from '../../../shared/agentChat';
import type { ChatTurnResult, RunChatTurnOptions } from '../agentChat/turnLoop';

const PROFILE: AgentChatProfile = {
  id: 'p1',
  name: 'Claude',
  provider: 'anthropic',
  preset: 'claude',
  baseUrl: 'https://api.anthropic.com/v1',
  model: 'claude-opus-5-5',
  hasKey: true,
  options: AGENT_CHAT_DEFAULT_OPTIONS,
};

const USAGE = { inputTokens: 10, outputTokens: 5, totalTokens: 15 };

function make(
  script: (opts: RunChatTurnOptions) => Promise<ChatTurnResult> | ChatTurnResult,
  over: Partial<AgentChatSessionDeps> = {},
) {
  const calls: RunChatTurnOptions[] = [];
  const session = new AgentChatSession({
    activeProfile: async () => PROFILE,
    transport: async () => ({ ok: false, reason: 'unavailable', message: '' }),
    cancelTransport: () => {},
    runTool: async () => ({ content: [] }),
    tools: () => [],
    system: () => 'sys',
    runTurn: (async (opts: RunChatTurnOptions) => {
      calls.push(opts);
      return script(opts);
    }) as any,
    ...over,
  });
  return { session, calls };
}

describe('AgentChatSession', () => {
  it('글을 보내면 사용자 줄·도구 줄·답 줄이 차례로 쌓이고 사용량이 더해진다', async () => {
    const { session, calls } = make((opts) => {
      opts.onEvent?.({ type: 'model_call', index: 1 });
      opts.onEvent?.({ type: 'tool_call', id: 't1', name: 'project_overview', args: {} });
      opts.onEvent?.({ type: 'tool_result', id: 't1', name: 'project_overview', isError: false });
      opts.onEvent?.({ type: 'assistant_text', text: ' 끝났습니다. ' });
      return { status: 'done', text: '끝났습니다.', usage: USAGE, modelCalls: 2 };
    });
    await session.send('  안녕  ');
    expect(session.entries.map((e) => e.kind)).toEqual(['user', 'tool', 'assistant']);
    expect(session.entries[0]).toMatchObject({ kind: 'user', text: '안녕' });
    expect(session.entries[1]).toMatchObject({ kind: 'tool', name: 'project_overview', state: 'ok' });
    expect(session.entries[2]).toMatchObject({ kind: 'assistant', text: '끝났습니다.' });
    expect(session.running).toBe(false);
    expect(session.resume).toBeNull();
    expect(session.usage.totalTokens).toBe(15);
    expect(session.profileLabel).toBe('Claude · claude-opus-5-5');
    // 대화 기록에 사용자 글이 제공자 형식으로 들어갔다
    expect(calls[0].messages[0]).toEqual({ role: 'user', content: '안녕' });
    expect(calls[0].profileId).toBe('p1');
    // 호출 상세 설정은 프로필의 options 그대로 — 기본값이면 스트리밍 켬·추론은 모델 기본
    expect(calls[0].tuning).toBe(PROFILE.options);
    expect(calls[0].stream).toBe(true);
  });

  it('프로필의 options 가 턴에 그대로 실린다(스트리밍 끔·추론 강도·캐시 보관 시간)', async () => {
    const options = { ...AGENT_CHAT_DEFAULT_OPTIONS, stream: false, effort: 'low' as const, cacheTtl: '1h' as const };
    const { session, calls } = make(() => ({ status: 'done', text: 'x', usage: USAGE, modelCalls: 1 }), {
      activeProfile: async () => ({ ...PROFILE, options }),
    });
    await session.send('a');
    expect(calls[0].tuning).toBe(options);
    expect(calls[0].stream).toBe(false);
  });

  it('스트리밍 조각은 한 줄로 이어 붙고, 응답이 끝나면 전체 글로 확정된다', async () => {
    const seen: string[] = [];
    const { session } = make((opts) => {
      opts.onEvent?.({ type: 'assistant_delta', text: '안녕' });
      opts.onEvent?.({ type: 'assistant_delta', text: '하세' });
      seen.push(JSON.stringify(session.entries.map((e: any) => [e.kind, e.text, !!e.streaming])));
      opts.onEvent?.({ type: 'assistant_text', text: '안녕하세요. ' });
      return { status: 'done', text: '안녕하세요.', usage: USAGE, modelCalls: 1 };
    });
    await session.send('x');
    expect(seen[0]).toBe(JSON.stringify([['user', 'x', false], ['assistant', '안녕하세', true]]));
    expect(session.entries).toHaveLength(2);
    expect(session.entries[1]).toMatchObject({ kind: 'assistant', text: '안녕하세요.', streaming: false });
  });

  it('버려진 조각(재시도·오류·중지)은 줄을 남기지 않는다', async () => {
    const a = make((opts) => {
      opts.onEvent?.({ type: 'assistant_delta', text: '반쯤' });
      opts.onEvent?.({ type: 'assistant_reset' });
      opts.onEvent?.({ type: 'assistant_delta', text: '다시 ' });
      opts.onEvent?.({ type: 'assistant_text', text: '다시 답' });
      return { status: 'done', text: '다시 답', usage: USAGE, modelCalls: 1 };
    });
    await a.session.send('x');
    expect(a.session.entries.map((e: any) => [e.kind, e.text])).toEqual([['user', 'x'], ['assistant', '다시 답']]);
    // 버리라는 신호 없이 턴이 끝나도 받다 만 줄은 남지 않는다
    const b = make((opts) => {
      opts.onEvent?.({ type: 'assistant_delta', text: '끊긴 글' });
      return { status: 'aborted', text: '', usage: USAGE, modelCalls: 1 };
    });
    await b.session.send('x');
    expect(b.session.entries.map((e) => e.kind)).toEqual(['user', 'notice']);
  });

  it('예상 비용: 호출마다 온 사용량에 가격표를 곱해 더한다(턴 합계와 겹쳐 세지 않는다)', async () => {
    const call = { inputTokens: 1000, outputTokens: 500, totalTokens: 31_500, cacheReadTokens: 20_000, cacheWriteTokens: 10_000 };
    const { session } = make((opts) => {
      opts.onEvent?.({ type: 'usage', usage: call, total: call });
      opts.onEvent?.({ type: 'usage', usage: call, total: { ...call, totalTokens: 63_000 } });
      return { status: 'done', text: 'x', usage: { ...call, totalTokens: 63_000 }, modelCalls: 2 };
    });
    await session.send('x');
    expect(session.usage).toMatchObject({ inputTokens: 2000, outputTokens: 1000, cacheReadTokens: 40_000, cacheWriteTokens: 20_000 });
    // claude-opus-5-5: 입력 $4 · 출력 $20 · 캐시 읽기 $0.20 · 캐시 쓰기(5분) $5 — 100만 토큰당
    expect(session.cost.input).toBeCloseTo(0.008, 6);
    expect(session.cost.output).toBeCloseTo(0.02, 6);
    expect(session.cost.cacheRead).toBeCloseTo(0.008, 6);
    expect(session.cost.cacheWrite).toBeCloseTo(0.1, 6);
    expect(session.cost.total).toBeCloseTo(0.136, 6);
    expect(session.costUnknown).toBe(false);
  });

  it('가격을 모르는 모델은 비용을 세지 않고 표시만 남긴다. 직접 입력한 가격이 있으면 그것으로 센다', async () => {
    const a = make(() => ({ status: 'done', text: 'x', usage: USAGE, modelCalls: 1 }), {
      activeProfile: async () => ({ ...PROFILE, provider: 'openai-compatible', model: 'local-model' }),
    });
    await a.session.send('x');
    expect(a.session.cost.total).toBe(0);
    expect(a.session.costUnknown).toBe(true);
    expect(a.session.usage.totalTokens).toBe(15);
    const b = make(() => ({ status: 'done', text: 'x', usage: { inputTokens: 1_000_000, outputTokens: 0, totalTokens: 1_000_000 }, modelCalls: 1 }), {
      activeProfile: async () => ({
        ...PROFILE,
        provider: 'openai-compatible',
        model: 'local-model',
        options: { ...AGENT_CHAT_DEFAULT_OPTIONS, price: { input: 3, output: 6, cacheRead: null, cacheWrite: null } },
      }),
    });
    await b.session.send('x');
    expect(b.session.cost.total).toBeCloseTo(3, 6);
    expect(b.session.costUnknown).toBe(false);
  });

  it('빈 글·도는 중에는 보내지 않는다', async () => {
    let release: (r: ChatTurnResult) => void = () => {};
    const { session, calls } = make(() => new Promise<ChatTurnResult>((resolve) => (release = resolve)));
    await session.send('   ');
    expect(calls).toHaveLength(0);
    const first = session.send('하나');
    await Promise.resolve();
    await Promise.resolve();
    expect(session.running).toBe(true);
    await session.send('둘');
    release({ status: 'done', text: 'x', usage: USAGE, modelCalls: 1 });
    await first;
    expect(calls).toHaveLength(1);
    expect(session.entries.filter((e) => e.kind === 'user')).toHaveLength(1);
  });

  it('상한에 닿으면 「계속」이 뜨고, 계속은 새 글 없이 같은 기록으로 다시 돈다', async () => {
    let n = 0;
    const { session, calls } = make(() => {
      n += 1;
      return n === 1
        ? { status: 'limit', text: '', usage: USAGE, modelCalls: 20 }
        : { status: 'done', text: '끝', usage: USAGE, modelCalls: 1 };
    });
    await session.send('시작');
    expect(session.resume).toBe('continue');
    expect(session.entries[session.entries.length - 1]).toMatchObject({ kind: 'notice', text: AGENT_CHAT_TEXT.limit(20) });
    await session.resumeTurn();
    expect(session.resume).toBeNull();
    expect(calls).toHaveLength(2);
    expect(calls[1].messages).toBe(calls[0].messages);
    expect(session.entries.filter((e) => e.kind === 'user')).toHaveLength(1);
    expect(session.usage.totalTokens).toBe(30);
  });

  it('오류로 끝나면 「다시 시도」가 뜬다(던진 경우도)', async () => {
    const a = make(() => ({ status: 'error', text: '', usage: USAGE, modelCalls: 1, error: 'API 오류(401): bad key' }));
    await a.session.send('x');
    expect(a.session.resume).toBe('retry');
    expect(a.session.entries[a.session.entries.length - 1]).toMatchObject({ kind: 'notice', tone: 'error' });
    const b = make(() => {
      throw new Error('boom');
    });
    await b.session.send('x');
    expect(b.session.resume).toBe('retry');
    expect(b.session.running).toBe(false);
  });

  it('중지·거절·길이 제한은 알림만 남기고 다시 돌리기 버튼은 없다', async () => {
    const a = make(() => ({ status: 'aborted', text: '', usage: USAGE, modelCalls: 1 }));
    await a.session.send('x');
    expect(a.session.entries[1]).toMatchObject({ kind: 'notice', text: AGENT_CHAT_TEXT.aborted });
    expect(a.session.resume).toBeNull();
    const b = make(() => ({ status: 'stopped', text: '', usage: USAGE, modelCalls: 1, finishReason: 'refusal' }));
    await b.session.send('x');
    expect(b.session.entries[1]).toMatchObject({ kind: 'notice', text: AGENT_CHAT_TEXT.stoppedRefusal });
    const c = make(() => ({ status: 'stopped', text: '', usage: USAGE, modelCalls: 1, finishReason: 'max_tokens' }));
    await c.session.send('x');
    expect(c.session.entries[1]).toMatchObject({ kind: 'notice', text: AGENT_CHAT_TEXT.stoppedLength });
  });

  it('프로필이 없으면 알림만 남기고 모델을 부르지 않는다', async () => {
    const { session, calls } = make(() => ({ status: 'done', text: '', usage: USAGE, modelCalls: 1 }), {
      activeProfile: async () => null,
    });
    await session.send('x');
    expect(calls).toHaveLength(0);
    expect(session.entries).toHaveLength(1);
    expect(session.entries[0]).toMatchObject({ kind: 'notice', text: AGENT_CHAT_TEXT.noProfile });
  });

  it('제공자 종류가 다른 프로필로 바뀌면 새 대화로 시작한다', async () => {
    let profile: AgentChatProfile = PROFILE;
    const { session, calls } = make(() => ({ status: 'done', text: 'x', usage: USAGE, modelCalls: 1 }), {
      activeProfile: async () => profile,
    });
    await session.send('하나');
    profile = { ...PROFILE, id: 'p2', provider: 'openai-compatible', name: 'Local', model: 'm' };
    await session.send('둘');
    expect(session.entries[0]).toMatchObject({ kind: 'notice', text: AGENT_CHAT_TEXT.providerChanged });
    expect(session.entries.filter((e) => e.kind === 'user').map((e: any) => e.text)).toEqual(['둘']);
    expect(calls[1].messages).toEqual([{ role: 'user', content: '둘' }]);
    expect(session.usage.totalTokens).toBe(15);
  });

  it('Claude 는 모델이 바뀌어도 새 대화로 시작한다(OpenAI 호환은 이어 간다)', async () => {
    let profile: AgentChatProfile = PROFILE;
    const a = make(() => ({ status: 'done', text: 'x', usage: USAGE, modelCalls: 1 }), { activeProfile: async () => profile });
    await a.session.send('하나');
    profile = { ...PROFILE, model: 'claude-sonnet-5-5' };
    await a.session.send('둘');
    expect(a.session.entries[0]).toMatchObject({ kind: 'notice', text: AGENT_CHAT_TEXT.modelChanged });
    expect(a.calls[1].messages).toEqual([{ role: 'user', content: '둘' }]);
    expect(a.session.cost.total).toBeGreaterThan(0);
    expect(a.session.usage.totalTokens).toBe(15);

    let other: AgentChatProfile = { ...PROFILE, provider: 'openai-compatible', model: 'm1' };
    const b = make(() => ({ status: 'done', text: 'x', usage: USAGE, modelCalls: 1 }), { activeProfile: async () => other });
    await b.session.send('하나');
    other = { ...other, model: 'm2' };
    await b.session.send('둘');
    expect(b.session.entries.filter((e) => e.kind === 'user')).toHaveLength(2);
    expect(b.calls[1].messages).toBe(b.calls[0].messages);
  });

  it('새 대화는 줄·기록·사용량을 지우고, 도는 중이면 멈춘다', async () => {
    let started!: (signal: AbortSignal) => void;
    const running = new Promise<AbortSignal>(resolve => { started = resolve; });
    let release: (r: ChatTurnResult) => void = () => {};
    const { session } = make((opts) => {
      started(opts.signal);
      return new Promise<ChatTurnResult>((resolve) => (release = resolve));
    });
    const turn = session.send('x');
    const seen = await running;
    session.reset();
    expect(seen.aborted).toBe(true);
    expect(session.running).toBe(false);
    release({ status: 'aborted', text: '', usage: USAGE, modelCalls: 1 });
    await turn;
    // 지워진 대화의 턴이 뒤늦게 끝나도 새 대화에 줄을 남기지 않는다
    expect(session.entries).toHaveLength(0);
    expect(session.usage.totalTokens).toBe(0);
    expect(session.cost.total).toBe(0);
    expect(session.provider).toBeNull();
    expect(session.model).toBeNull();
  });
});
