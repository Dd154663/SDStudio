// 앱 안 대화 — 대화 상태(chatSession)의 2026-12-13 결정 반영 묶음:
// 대화 저장·다시 열기·지우기, 안내문·도구가 바뀐 대화(추론 블록 빼기), 「이 답변의 편집 되돌리기」.
import {
  AgentChatSession,
  AGENT_CHAT_TEXT,
  AGENT_CHAT_UNDO_NOTE,
  decodeSavedAgentChat,
} from '../agentChat/chatSession';
import type { AgentChatConversationStore, AgentChatSessionDeps, ChatAppliedEvent } from '../agentChat/chatSession';
import { AGENT_CHAT_DEFAULT_OPTIONS } from '../../../shared/agentChat';
import type {
  AgentChatConversationMeta,
  AgentChatConversationSave,
  AgentChatConversationSaveResult,
  AgentChatProfile,
} from '../../../shared/agentChat';
import type { ChatTurnResult, RunChatTurnOptions } from '../agentChat/turnLoop';
import { GLOBAL_UNDO_SCOPE } from '../undoService';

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
      // 보낸 그때의 기록을 본다(뒤에 붙는 줄이 섞이지 않게)
      calls.push({ ...opts, messages: [...opts.messages] });
      return script(opts);
    }) as any,
    ...over,
  });
  return { session, calls };
}

function fakeStore(over: Partial<AgentChatConversationStore> = {}) {
  const files = new Map<string, { meta: AgentChatConversationMeta; payload: string }>();
  let clock = 1000;
  const list = () => [...files.values()].map((f) => f.meta).sort((a, b) => b.updatedAt - a.updatedAt);
  const saves: AgentChatConversationSave[] = [];
  const store: AgentChatConversationStore = {
    list: async () => list(),
    load: async (id) => files.get(id) ?? null,
    save: async (input): Promise<AgentChatConversationSaveResult> => {
      saves.push(input);
      clock += 1;
      files.set(input.id, {
        meta: {
          id: input.id,
          title: input.title,
          createdAt: input.createdAt,
          updatedAt: clock,
          provider: input.provider,
          model: input.model,
          profileName: input.profileName,
          bytes: input.payload.length,
        },
        payload: input.payload,
      });
      return { ok: true, list: list(), removed: [] };
    },
    remove: async (id) => {
      files.delete(id);
      return list();
    },
    ...over,
  };
  return { store, files, saves };
}

const DONE = (text = '끝') => (): ChatTurnResult => ({ status: 'done', text, usage: USAGE, modelCalls: 1 });
const THINK = () => ({
  role: 'assistant',
  content: [
    { type: 'thinking', thinking: 't', signature: 's' },
    { type: 'text', text: '답' },
  ],
});
const withThinking = (opts: RunChatTurnOptions): ChatTurnResult => {
  opts.messages.push(THINK());
  return { status: 'done', text: '답', usage: USAGE, modelCalls: 1 };
};

describe('AgentChatSession: 대화 저장', () => {
  it('대화를 바꿔도 자동화 결과는 원래 대화에 저장하고 중간 기록 복구는 생성을 재실행하지 않는다', async () => {
    const { store, files } = fakeStore();
    const other = make(DONE(), { store, newId: () => 'c-other-0001' }).session;
    await other.send('다른 대화');
    await other.whenSaved();
    const state = { project: 'A', used: 8, usageKey: 'prior', jobId: 'job1', files: [], status: '대기' };
    const restore = jest.fn(() => true);
    const runTool = jest.fn(async () => ({ content: [] }));
    const deps: Partial<AgentChatSessionDeps> = {
      store, newId: () => 'c-auto-0001',
      review: () => ({ summary: '확인', prompt: '검수' }),
      automation: async () => ({
        snapshot: () => state, restore, runTool, tools: t => t, note: '', check: async () => '', dispose: () => {},
      }),
    };
    const { session } = make(async opts => {
      await session.openConversation('c-other-0001');
      opts.onEvent?.({ type: 'assistant_text', text: '원래 결과' });
      return DONE()();
    }, deps);
    const recovered = make(async opts => {
      const result = await opts.runTool('queue_run', { op: 'start' }, opts.signal);
      expect(result.isError).toBe(true);
      return DONE()();
    }, deps);
    const save = store.save;
    let interrupted = '';
    store.save = async input => {
      if (!interrupted) interrupted = input.payload;
      return save(input);
    };
    await session.send('자동화 목표');
    await session.whenSaved();
    expect(session.reading?.conversationId).toBe('c-other-0001');
    expect(files.get('c-other-0001')!.payload).not.toContain('원래 결과');
    const owner = files.get('c-auto-0001')!;
    expect(owner.payload).toContain('원래 결과');
    expect(decodeSavedAgentChat(owner.payload)?.recovery).toBeUndefined();
    owner.payload = interrupted;
    await recovered.session.openConversation(owner.meta.id);
    expect(restore).not.toHaveBeenCalled();
    await recovered.session.reviewRecovery();
    expect(restore).toHaveBeenCalledWith(expect.objectContaining({ used: 8, usageKey: 'prior' }));
    expect(recovered.calls).toHaveLength(1);
    expect(runTool).not.toHaveBeenCalled();
  });

  it('답변 뒤 끝난 생성은 다른 대화를 열어도 원래 대화의 복구 기록만 갱신한다', async () => {
    const { store, files } = fakeStore();
    const state = { project: 'A', used: 1, usageKey: 'a', jobId: 'job1', files: [], status: '대기' };
    let update!: (s: typeof state) => void;
    const { session } = make(DONE(), {
      store, newId: () => 'c-auto-0001',
      automation: async () => ({
        snapshot: () => state, restore: () => true, runTool: async () => ({ content: [] }),
        tools: t => t, note: '', check: async () => '', dispose: () => {},
        follow: (saved, publish) => { update = publish; return { state: saved, pending: true }; },
      }),
    });
    await session.send('생성');
    await session.whenSaved();
    const saved = () => decodeSavedAgentChat(files.get('c-auto-0001')!.payload)?.recovery;
    expect(saved()?.used).toBe(1);
    session.reset();
    update({ ...state, used: 10 });
    await session.whenSaved();
    expect(saved()?.used).toBe(10);
    expect(session.recovery).toBeUndefined();
  });

  it('턴이 끝나면 저장한다(id·제목은 첫 글에서, 본문에 기록과 줄). 같은 대화는 같은 id 로 덮는다', async () => {
    const { store, saves } = fakeStore();
    const { session } = make(
      (opts) => {
        opts.messages.push({ role: 'assistant', content: [{ type: 'text', text: '답' }] });
        opts.onEvent?.({ type: 'assistant_text', text: '답' });
        return { status: 'done', text: '답', usage: USAGE, modelCalls: 1 };
      },
      { store, newId: () => 'c-test-0001', now: () => 777 },
    );
    await session.refreshConversations();
    expect(session.conversations).toEqual([]);
    expect(session.canStore).toBe(true);
    await session.send('  첫 번째\n 글  ');
    await session.whenSaved();
    expect(saves).toHaveLength(1);
    expect(saves[0]).toMatchObject({
      id: 'c-test-0001',
      title: '첫 번째 글',
      createdAt: 777,
      provider: 'anthropic',
      model: 'claude-opus-5-5',
      profileName: 'Claude',
    });
    const body = decodeSavedAgentChat(saves[0].payload)!;
    expect(body.entries).toEqual([
      { kind: 'user', text: '첫 번째\n 글', at: 0 },
      { kind: 'assistant', text: '답' },
    ]);
    expect(body.messages).toHaveLength(2);
    expect(body.mark).not.toBe('');
    expect(session.conversations!.map((m) => m.id)).toEqual(['c-test-0001']);

    await session.send('둘째');
    await session.whenSaved();
    expect(saves).toHaveLength(2);
    expect(saves[1].id).toBe('c-test-0001');
    expect(saves[1].title).toBe('첫 번째 글');
  });

  it('저장에 실패해도 대화는 계속되고 알림은 대화마다 한 번만. 기능 없음(unavailable)은 알리지 않는다', async () => {
    const { store } = fakeStore({
      save: async () => ({ ok: false, reason: 'io', message: '대화를 저장하지 못했습니다.' }),
    });
    const { session } = make(DONE(), { store });
    await session.send('a');
    await session.whenSaved();
    await session.send('b');
    await session.whenSaved();
    const failed = session.entries.filter((e) => e.kind === 'notice' && e.tone === 'error');
    expect(failed).toHaveLength(1);
    expect((failed[0] as any).text).toBe(AGENT_CHAT_TEXT.saveFailed('대화를 저장하지 못했습니다.'));
    expect(session.entries.filter((e) => e.kind === 'user')).toHaveLength(2);

    const off = fakeStore({ save: async () => ({ ok: false, reason: 'unavailable', message: 'x' }) });
    const second = make(DONE(), { store: off.store });
    await second.session.send('a');
    await second.session.whenSaved();
    expect(second.session.entries.some((e) => e.kind === 'notice')).toBe(false);
  });

  it('상한을 넘어 오래된 대화가 지워지면 한 줄로 알린다(그 알림은 저장하지 않는다)', async () => {
    const base = fakeStore();
    const { store } = fakeStore({
      save: async (input) => {
        const res = await base.store.save(input);
        return res.ok ? { ...res, removed: ['c-old-000001'] } : res;
      },
    });
    const { session } = make(DONE(), { store });
    await session.send('a');
    await session.whenSaved();
    expect(session.entries.some((e) => e.kind === 'notice' && e.text === AGENT_CHAT_TEXT.pruned(1))).toBe(true);
    await session.send('b');
    await session.whenSaved();
    const last = decodeSavedAgentChat([...base.files.values()][0].payload)!;
    expect(last.entries.some((e) => e.kind === 'notice')).toBe(false);
  });

  it('저장된 대화를 열면 줄·기록·합계가 돌아오고, 이어 보낸 글은 같은 id 에 같은 기록 뒤로 붙는다', async () => {
    const { store, saves } = fakeStore();
    const first = make(
      (opts) => {
        opts.messages.push({ role: 'assistant', content: [{ type: 'text', text: '답1' }] });
        const u = { inputTokens: 900, outputTokens: 5, totalTokens: 905, cacheReadTokens: 300 };
        opts.onEvent?.({ type: 'usage', usage: u, total: u });
        opts.onEvent?.({ type: 'assistant_text', text: '답1' });
        return { status: 'done', text: '답1', usage: u, modelCalls: 1 };
      },
      { store, newId: () => 'c-keep-0001' },
    );
    await first.session.send('질문1');
    await first.session.whenSaved();

    const second = make(DONE('답2'), { store });
    await second.session.refreshConversations();
    expect(await second.session.openConversation('c-keep-0001')).toBe(true);
    expect(second.session.conversationId).toBe('c-keep-0001');
    expect(second.session.entries.map((e) => e.kind)).toEqual(['user', 'assistant', 'notice']);
    expect((second.session.entries[2] as any).text).toBe(AGENT_CHAT_TEXT.opened(1200));
    expect(second.session.usage.inputTokens).toBe(900);
    expect(second.session.profileLabel).toBe('Claude · claude-opus-5-5');
    await second.session.send('질문2');
    await second.session.whenSaved();
    expect(second.calls[0].messages).toEqual([
      { role: 'user', content: '질문1' },
      { role: 'assistant', content: [{ type: 'text', text: '답1' }] },
      { role: 'user', content: '질문2' },
    ]);
    expect(saves[saves.length - 1].id).toBe('c-keep-0001');
    // 「열었습니다」 알림은 저장되지 않는다
    const body = decodeSavedAgentChat(saves[saves.length - 1].payload)!;
    expect(body.entries.map((e) => e.kind)).toEqual(['user', 'assistant', 'user']);
  });

  it('없는 대화·깨진 본문은 열지 않고 지금 대화를 그대로 둔다', async () => {
    const { store, files } = fakeStore();
    const { session } = make(DONE(), { store, newId: () => 'c-live-0001' });
    await session.send('a');
    await session.whenSaved();
    expect(await session.openConversation('c-none-0001')).toBe(false);
    expect(session.storeMessage).toBe(AGENT_CHAT_TEXT.openFailed);
    files.set('c-bad-00001', { meta: { ...files.get('c-live-0001')!.meta, id: 'c-bad-00001' }, payload: '{"v":2}' });
    expect(await session.openConversation('c-bad-00001')).toBe(false);
    expect(session.storeMessage).toBe(AGENT_CHAT_TEXT.openBroken);
    expect(session.conversationId).toBe('c-live-0001');
    expect(session.entries.filter((e) => e.kind === 'user')).toHaveLength(1);
  });

  it('열려 있는 대화를 지우면 새 대화가 되고, 다른 대화를 지우면 지금 대화는 그대로다', async () => {
    const { store, files } = fakeStore();
    let n = 0;
    const { session } = make(DONE(), { store, newId: () => `c-del-000${(n += 1)}` });
    await session.send('a');
    await session.whenSaved();
    session.reset();
    await session.send('b');
    await session.whenSaved();
    expect([...files.keys()]).toEqual(['c-del-0001', 'c-del-0002']);
    expect(await session.deleteConversation('c-del-0001')).toBe(true);
    expect(session.conversationId).toBe('c-del-0002');
    expect(session.hasConversation).toBe(true);
    expect(await session.deleteConversation('c-del-0002')).toBe(true);
    expect(session.conversationId).toBeNull();
    expect(session.hasConversation).toBe(false);
    expect(session.conversations).toEqual([]);
  });

  it('제공자 종류가 바뀌어 새 대화가 되면 새 id 로 저장하고 옛 대화는 남는다', async () => {
    const { store, files } = fakeStore();
    let profile = PROFILE;
    let n = 0;
    const { session } = make(DONE(), { store, activeProfile: async () => profile, newId: () => `c-prov-000${(n += 1)}` });
    await session.send('a');
    await session.whenSaved();
    profile = { ...PROFILE, id: 'p2', provider: 'openai-compatible', model: 'gpt-x' };
    await session.send('b');
    await session.whenSaved();
    expect([...files.keys()]).toEqual(['c-prov-0001', 'c-prov-0002']);
    expect(files.get('c-prov-0002')!.meta.provider).toBe('openai-compatible');
  });
});

describe('AgentChatSession: 안내문·도구가 바뀐 대화', () => {
  const changed = (s: AgentChatSession) =>
    s.entries.filter((e) => e.kind === 'notice' && e.text === AGENT_CHAT_TEXT.promptChanged).length;

  it('Claude: 안내문이 대화 도중에 바뀌면 추론 블록을 모두 빼고 보내며 한 줄로 알린다', async () => {
    let system = 'sys A';
    const { session, calls } = make(withThinking, { system: () => system });
    await session.send('a');
    await session.send('b');
    // 바뀌지 않았으면 그대로 보낸다
    expect((calls[1].messages[1] as any).content).toHaveLength(2);
    expect(changed(session)).toBe(0);
    system = 'sys B';
    await session.send('c');
    expect(calls[2].system).toBe('sys B');
    const sent = calls[2].messages as any[];
    expect(sent[1].content).toEqual([{ type: 'text', text: '답' }]);
    expect(sent[3].content).toEqual([{ type: 'text', text: '답' }]);
    expect(changed(session)).toBe(1);
    // 한 번 맞춘 뒤에는 새로 생긴 추론 블록을 그대로 두고 다시 알리지 않는다
    await session.send('d');
    expect((calls[3].messages[5] as any).content).toHaveLength(2);
    expect(changed(session)).toBe(1);
  });

  it('도구 정의가 바뀌어도 같다. OpenAI 호환은 기록을 건드리지 않는다', async () => {
    let tools = [{ name: 'a', description: 'd', inputSchema: {} }] as any[];
    const { session, calls } = make(withThinking, { tools: () => tools });
    await session.send('a');
    tools = [...tools, { name: 'b', description: 'd', inputSchema: {} }];
    await session.send('b');
    expect((calls[1].messages[1] as any).content).toEqual([{ type: 'text', text: '답' }]);

    let system = 'A';
    const other = make(withThinking, {
      system: () => system,
      activeProfile: async () => ({ ...PROFILE, provider: 'openai-compatible' as const }),
    });
    await other.session.send('a');
    system = 'B';
    await other.session.send('b');
    expect((other.calls[1].messages[1] as any).content).toHaveLength(2);
    expect(changed(other.session)).toBe(0);
  });

  it('저장된 대화를 다른 안내문으로 이어 가도 추론 블록을 뺀다', async () => {
    const { store } = fakeStore();
    const first = make(withThinking, { store, system: () => 'old', newId: () => 'c-mark-0001' });
    await first.session.send('a');
    await first.session.whenSaved();
    const second = make(DONE(), { store, system: async () => 'new' });
    await second.session.openConversation('c-mark-0001');
    await second.session.send('b');
    expect((second.calls[0].messages[1] as any).content).toEqual([{ type: 'text', text: '답' }]);
    expect(changed(second.session)).toBe(1);
  });
});

describe('AgentChatSession: 이 답변의 편집 되돌리기', () => {
  function fakeUndo() {
    const proj = { name: 'P' };
    const stacks = new Map<object, { past: any[]; future: any[] }>([
      [proj, { past: [], future: [] }],
      [GLOBAL_UNDO_SCOPE, { past: [], future: [] }],
    ]);
    let seq = 0;
    let listener: ((e: ChatAppliedEvent) => void) | null = null;
    let cur: object | undefined = proj;
    const push = (scope: object, id: number) => stacks.get(scope)!.past.push({ id, seq: (seq += 1) });
    const undoCalls: unknown[] = [];
    const deps = {
      subscribe: (fn: (e: ChatAppliedEvent) => void) => {
        listener = fn;
        return () => {
          listener = null;
        };
      },
      reader: { entries: (scope: any) => stacks.get(scope) ?? { past: [], future: [] } },
      curSession: () => cur,
      flushEdit: jest.fn(),
      undo: async (session: object | undefined) => {
        undoCalls.push(session);
        const a = session ? stacks.get(session)! : { past: [], future: [] };
        const g = stacks.get(GLOBAL_UNDO_SCOPE)!;
        const ta = a.past[a.past.length - 1];
        const tg = g.past[g.past.length - 1];
        const pick = !ta ? g : !tg ? a : ta.seq > tg.seq ? a : g;
        const e = pick.past.pop();
        if (!e) return false;
        e.seq = seq += 1;
        pick.future.push(e);
        return true;
      },
    };
    return {
      deps,
      proj,
      push,
      emit: (e: ChatAppliedEvent) => listener?.(e),
      listening: () => listener !== null,
      setCur: (s: object | undefined) => (cur = s),
      undoCalls,
    };
  }

  it('턴 동안 고친 일이 답 아래 한 줄로 모이고, 되돌리면 건수만큼 되돌린 뒤 다음 글 앞에 모델에게 알리는 줄이 붙는다', async () => {
    const u = fakeUndo();
    const { session, calls } = make(
      async (opts) => {
        // 도구가 도는 동안이 아닌 일(다른 접속의 편집)은 세지 않는다
        u.emit({ scope: 'workspace', undoEntryId: 5 });
        await opts.runTool('edit', {}, opts.signal);
        return { status: 'done', text: '끝', usage: USAGE, modelCalls: 1 };
      },
      {
        undo: u.deps,
        runTool: async () => {
          u.push(u.proj, 11);
          u.emit({ scope: 'project', session: u.proj, undoEntryId: 11 });
          u.push(GLOBAL_UNDO_SCOPE, 12);
          u.emit({ scope: 'workspace', undoEntryId: 12 });
          // 같은 항목으로 합쳐진 편집은 한 건
          u.emit({ scope: 'project', session: u.proj, undoEntryId: 11 });
          // 되돌리기 기록이 없는 일
          u.emit({ scope: 'workspace' });
          return { content: [] };
        },
      },
    );
    await session.send('고쳐 줘');
    expect(u.listening()).toBe(false);
    const entry = session.entries[session.entries.length - 1] as any;
    expect(entry).toMatchObject({ kind: 'turnUndo', count: 2, plain: 1 });
    expect(session.turnUndoPlanOf(entry)).toEqual({ state: 'ready', remaining: 2, undone: 0 });

    await session.undoTurn(entry.key);
    expect(u.deps.flushEdit).toHaveBeenCalled();
    expect(u.undoCalls).toHaveLength(2);
    expect(session.turnUndoPlanOf(entry)).toEqual({ state: 'done', remaining: 0, undone: 2 });
    expect((session.entries[session.entries.length - 1] as any).text).toBe(AGENT_CHAT_TEXT.undoDone(2));

    await session.send('다음');
    const sent = calls[1].messages[calls[1].messages.length - 1] as any;
    expect(sent.content).toBe(`${AGENT_CHAT_UNDO_NOTE(2)}\n\n다음`);
    // 화면 줄에는 사용자가 쓴 글만
    expect(session.entries.filter((e) => e.kind === 'user').pop()).toMatchObject({ text: '다음' });
  });

  it('그 뒤에 다른 편집이 있거나 프로젝트가 닫혀 있으면 되돌리지 않는다. 고친 일이 없는 턴에는 줄이 없다', async () => {
    const u = fakeUndo();
    const { session } = make(
      async (opts) => {
        await opts.runTool('edit', {}, opts.signal);
        return { status: 'done', text: '끝', usage: USAGE, modelCalls: 1 };
      },
      {
        undo: u.deps,
        runTool: async () => {
          u.push(u.proj, 21);
          u.emit({ scope: 'project', session: u.proj, undoEntryId: 21 });
          return { content: [] };
        },
      },
    );
    await session.send('a');
    const entry = session.entries[session.entries.length - 1] as any;
    u.push(u.proj, 99); // 사람의 편집
    expect(session.turnUndoPlanOf(entry)).toMatchObject({ state: 'blocked', reason: 'buried' });
    await session.undoTurn(entry.key);
    expect(u.undoCalls).toHaveLength(0);
    expect((session.entries[session.entries.length - 1] as any).text).toBe(AGENT_CHAT_TEXT.undoNone);
    u.setCur({ name: 'other' });
    expect(session.turnUndoPlanOf(entry)).toMatchObject({ state: 'blocked', reason: 'other-project' });

    const plain = make(DONE(), { undo: fakeUndo().deps });
    await plain.session.send('a');
    expect(plain.session.entries.some((e) => e.kind === 'turnUndo')).toBe(false);
  });

  it('편집 묶음 줄은 저장하지 않는다', async () => {
    const u = fakeUndo();
    const { store, saves } = fakeStore();
    const { session } = make(
      async (opts) => {
        await opts.runTool('edit', {}, opts.signal);
        return { status: 'done', text: '끝', usage: USAGE, modelCalls: 1 };
      },
      {
        undo: u.deps,
        store,
        runTool: async () => {
          u.push(u.proj, 31);
          u.emit({ scope: 'project', session: u.proj, undoEntryId: 31 });
          return { content: [] };
        },
      },
    );
    await session.send('a');
    await session.whenSaved();
    expect(session.entries.some((e) => e.kind === 'turnUndo')).toBe(true);
    expect(saves[0].payload).not.toContain('turnUndo');
  });
});
