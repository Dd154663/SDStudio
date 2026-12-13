// 앱 안 대화: 대화 되돌리기와 새 대화로 갈라내기(2026-12-13 사용자 요청). 자르는 곳은 사용자 글의 앞뿐이고, 프로젝트에 한 편집은 건드리지 않는다.
import {
  AgentChatSession,
  AGENT_CHAT_CUT_NOTE,
  AGENT_CHAT_TEXT,
  agentChatBranchTitle,
  decodeSavedAgentChat,
  fillUserCutPoints,
} from '../agentChat/chatSession';
import type { AgentChatConversationStore, AgentChatSessionDeps, ChatAppliedEvent, SavedEntry } from '../agentChat/chatSession';
import { userTextMessage } from '../agentChat/providers';
import { AGENT_CHAT_DEFAULT_OPTIONS } from '../../../shared/agentChat';
import type {
  AgentChatConversationMeta,
  AgentChatConversationSave,
  AgentChatConversationSaveResult,
  AgentChatProfile,
} from '../../../shared/agentChat';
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

function fakeStore() {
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
  };
  return { store, files, saves };
}

/** 글마다 「답N」으로 답하는 대화. edits = 그 번째(1부터) 턴에서 도구가 프로젝트를 고친다. */
function make(over: Partial<AgentChatSessionDeps> = {}, edits: number[] = []) {
  const calls: RunChatTurnOptions[] = [];
  let turn = 0;
  let ids = 0;
  let listener: ((e: ChatAppliedEvent) => void) | null = null;
  const session = new AgentChatSession({
    activeProfile: async () => PROFILE,
    transport: async () => ({ ok: false, reason: 'unavailable', message: '' }),
    cancelTransport: () => {},
    runTool: async () => {
      listener?.({ scope: 'workspace' });
      return { content: [] };
    },
    tools: () => [],
    system: () => 'sys',
    newId: () => `c${(ids += 1)}`,
    now: () => 5000 + ids,
    undo: {
      subscribe: (fn: (e: ChatAppliedEvent) => void) => {
        listener = fn;
        return () => {
          listener = null;
        };
      },
    } as any,
    runTurn: (async (opts: RunChatTurnOptions) => {
      calls.push({ ...opts, messages: [...opts.messages] });
      turn += 1;
      const text = `답${turn}`;
      if (edits.includes(turn)) {
        opts.onEvent?.({ type: 'tool_call', id: `t${turn}`, name: 'scene_write', args: {} });
        opts.messages.push({ role: 'assistant', content: [{ type: 'tool_use', id: `t${turn}`, name: 'scene_write', input: {} }] });
        const result = await opts.runTool('scene_write', {}, opts.signal);
        opts.messages.push({ role: 'user', content: [{ type: 'tool_result', tool_use_id: `t${turn}`, content: [] }] });
        opts.onEvent?.({ type: 'tool_result', id: `t${turn}`, name: 'scene_write', isError: false, result });
      }
      opts.messages.push({ role: 'assistant', content: [{ type: 'text', text }] });
      opts.onEvent?.({ type: 'assistant_text', text });
      return { status: 'done', text, usage: USAGE, modelCalls: 1 } as ChatTurnResult;
    }) as any,
    ...over,
  });
  return { session, calls };
}

const kinds = (s: AgentChatSession) => s.entries.map((e) => (e.kind === 'user' || e.kind === 'assistant' ? `${e.kind}:${e.text}` : e.kind));
const entryOf = (s: AgentChatSession, kind: 'user' | 'assistant', text: string) =>
  s.entries.find((e) => e.kind === kind && e.text === text)!;
const lastSent = (calls: RunChatTurnOptions[]) => {
  const m = calls[calls.length - 1].messages;
  return m[m.length - 1] as any;
};

describe('대화 되돌리기', () => {
  it('그 글을 보내기 전으로 자르고 글을 입력 상자로 돌려놓는다. 같은 대화(같은 id)로 저장하고, 다음 글은 잘린 기록 뒤에 붙는다', async () => {
    const { store, saves } = fakeStore();
    const { session, calls } = make({ store });
    await session.refreshConversations();
    await session.send('하나');
    await session.send('둘');
    await session.send('셋');
    await session.whenSaved();
    const id = session.conversationId;
    const stamp = session.draftStamp;

    expect(session.rewindConversation(entryOf(session, 'user', '둘').key)).toBe(true);
    expect(kinds(session)).toEqual(['user:하나', 'assistant:답1', 'notice']);
    expect((session.entries[2] as any).text).toBe(AGENT_CHAT_TEXT.rewound(false));
    expect(session.draft).toBe('둘');
    expect(session.draftStamp).toBe(stamp + 1);
    expect(session.conversationId).toBe(id);
    await session.whenSaved();
    const saved = decodeSavedAgentChat(saves[saves.length - 1].payload)!;
    expect(saves[saves.length - 1].id).toBe(id);
    expect(saved.messages).toHaveLength(2);
    // 알림 줄은 저장하지 않는다
    expect(saved.entries).toEqual([
      { kind: 'user', text: '하나', at: 0 },
      { kind: 'assistant', text: '답1' },
    ]);

    await session.send('둘 다시');
    expect(calls[calls.length - 1].messages).toHaveLength(3);
    // 편집이 없었으므로 모델에게 알리는 줄은 붙지 않는다
    expect(lastSent(calls)).toEqual(userTextMessage('anthropic', '둘 다시'));
    expect((entryOf(session, 'user', '둘 다시') as any).at).toBe(2);
  });

  it('잘려 나간 부분에 편집이 있었으면 화면과 모델 양쪽에 알린다(편집은 되돌리지 않는다). 편집 묶음 줄도 함께 사라진다', async () => {
    const { session, calls } = make({}, [2]);
    await session.send('하나');
    await session.send('고쳐 줘');
    expect(kinds(session)).toEqual(['user:하나', 'assistant:답1', 'user:고쳐 줘', 'tool', 'assistant:답2', 'turnUndo']);
    // 턴 중간이 아닌 마지막 답만 자르는 곳이다(저장 기능이 없으니 답에는 버튼이 없다)
    expect(session.rewindConversation(entryOf(session, 'assistant', '답2').key)).toBe(false);

    expect(session.rewindConversation(entryOf(session, 'user', '고쳐 줘').key)).toBe(true);
    expect(kinds(session)).toEqual(['user:하나', 'assistant:답1', 'notice']);
    expect((session.entries[2] as any).text).toBe(AGENT_CHAT_TEXT.rewound(true));
    expect(AGENT_CHAT_TEXT.rewound(true)).toContain('프로젝트에 한 편집은 그대로 남아 있습니다');
    await session.send('다시');
    expect(lastSent(calls)).toEqual(userTextMessage('anthropic', `${AGENT_CHAT_CUT_NOTE}\n\n다시`));
    // 한 번만 알린다
    await session.send('또');
    expect(lastSent(calls)).toEqual(userTextMessage('anthropic', '또'));
  });

  it('도는 중에는 버튼이 없고 되돌리지 않는다', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    let first = true;
    const { session } = make({
      runTurn: (async (opts: RunChatTurnOptions) => {
        if (!first) await gate;
        first = false;
        opts.messages.push({ role: 'assistant', content: [{ type: 'text', text: '답' }] });
        opts.onEvent?.({ type: 'assistant_text', text: '답' });
        return { status: 'done', text: '답', usage: USAGE, modelCalls: 1 } as ChatTurnResult;
      }) as any,
    });
    await session.send('하나');
    const key = entryOf(session, 'user', '하나').key;
    const running = session.send('둘');
    await Promise.resolve();
    await Promise.resolve();
    expect(session.running).toBe(true);
    expect(session.conversationCutOf(key)).toBeNull();
    expect(session.rewindConversation(key)).toBe(false);
    release();
    await running;
    expect(session.conversationCutOf(key)).not.toBeNull();
  });
});

describe('새 대화로 갈라내기', () => {
  it('답에서 가르면 그 답까지가 새 대화(새 id, 사용량은 다시 셈)가 되고, 원래 대화는 그대로 저장돼 목록에 남는다', async () => {
    const { store, files } = fakeStore();
    const { session, calls } = make({ store });
    await session.refreshConversations();
    await session.send('하나');
    await session.send('둘');
    await session.whenSaved();
    const original = session.conversationId!;
    expect(session.usage.totalTokens).toBe(30);

    expect(await session.branchConversation(entryOf(session, 'assistant', '답1').key)).toBe(true);
    await session.whenSaved();
    expect(session.conversationId).not.toBe(original);
    expect(kinds(session)).toEqual(['user:하나', 'assistant:답1', 'notice']);
    expect((session.entries[2] as any).text).toBe(AGENT_CHAT_TEXT.branched(false));
    expect(session.usage.totalTokens).toBe(0);
    expect(session.busy).toBe(false);
    // 답에서 가르면 입력 상자는 건드리지 않는다
    expect(session.draftStamp).toBe(0);

    // 원래 대화는 온전히 남아 있다
    const kept = decodeSavedAgentChat(files.get(original)!.payload)!;
    expect(kept.messages).toHaveLength(4);
    expect(kept.entries.map((e) => e.kind)).toEqual(['user', 'assistant', 'user', 'assistant']);
    // 새 대화는 자른 곳까지, 제목에 표시
    const branch = files.get(session.conversationId!)!;
    expect(branch.meta.title).toBe('하나(갈래)');
    expect(decodeSavedAgentChat(branch.payload)!.messages).toHaveLength(2);
    expect(session.conversations!.map((c) => c.id).sort()).toEqual([original, session.conversationId].sort());

    // 이어 가면 새 대화에만 붙는다
    await session.send('다른 길');
    await session.whenSaved();
    expect(calls[calls.length - 1].messages).toHaveLength(3);
    expect(decodeSavedAgentChat(files.get(original)!.payload)!.messages).toHaveLength(4);
    expect(decodeSavedAgentChat(files.get(session.conversationId!)!.payload)!.messages).toHaveLength(4);
  });

});

describe('저장된 대화의 자르는 곳', () => {
  it('다시 열어도 자리를 알고, 자리 없이 저장된 옛 대화는 기록에서 같은 글을 차례로 찾아 채운다', async () => {
    const { store, files } = fakeStore();
    const { session } = make({ store });
    await session.refreshConversations();
    await session.send('같은 글');
    await session.send('같은 글');
    await session.whenSaved();
    const id = session.conversationId!;

    // 옛 파일처럼 자리를 지운다
    const file = files.get(id)!;
    const raw = JSON.parse(file.payload);
    for (const e of raw.entries) delete e.at;
    file.payload = JSON.stringify(raw);

    session.reset();
    expect(await session.openConversation(id)).toBe(true);
    expect(session.entries.filter((e) => e.kind === 'user').map((e: any) => e.at)).toEqual([0, 2]);
    const second = session.entries.filter((e) => e.kind === 'user')[1];
    expect(session.rewindConversation(second.key)).toBe(true);
    expect(session.entries.filter((e) => e.kind === 'user' || e.kind === 'assistant')).toHaveLength(2);
  });

  it('fillUserCutPoints: 맞는 값은 그대로, 어긋난 값은 다시 찾고, 못 찾은 줄에는 두지 않는다', () => {
    const messages = [
      userTextMessage('anthropic', '가'),
      { role: 'assistant', content: [{ type: 'text', text: '1' }] },
      userTextMessage('anthropic', '[note]\n\n나'),
      { role: 'assistant', content: [{ type: 'text', text: '2' }] },
      userTextMessage('anthropic', '다'),
    ];
    const entries: SavedEntry[] = [
      { kind: 'user', text: '가', at: 0 },
      { kind: 'assistant', text: '1' },
      { kind: 'user', text: '나' },
      { kind: 'assistant', text: '2' },
      { kind: 'user', text: '다', at: 99 },
    ];
    fillUserCutPoints(entries, messages, 'anthropic');
    expect(entries.filter((e) => e.kind === 'user')).toEqual([
      { kind: 'user', text: '가', at: 0 },
      { kind: 'user', text: '나' },
      { kind: 'user', text: '다', at: 4 },
    ]);
    // 순서가 뒤집힌 값은 믿지 않는다
    const flipped: SavedEntry[] = [
      { kind: 'user', text: '가', at: 4 },
      { kind: 'user', text: '다', at: 0 },
    ];
    fillUserCutPoints(flipped, messages, 'anthropic');
    expect(flipped).toEqual([
      { kind: 'user', text: '가', at: 4 },
      { kind: 'user', text: '다' },
    ]);
  });
});
