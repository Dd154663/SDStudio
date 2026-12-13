// 앱 안 대화: 글에 이미지 붙이기(2026-12-13 사용자 요청). 모델에게는 줄인 그림을 글에 싣고, 원본은 번호를 매겨 보관소에 둔다(도구가 번호로 읽는다).
import {
  AgentChatSession,
  AGENT_CHAT_ATTACH_DROPPED_NOTE,
  AGENT_CHAT_ATTACH_NOTE,
  AGENT_CHAT_TEXT,
  decodeSavedAgentChat,
} from '../agentChat/chatSession';
import type {
  AgentChatAttachmentDeps,
  AgentChatConversationStore,
  AgentChatSessionDeps,
  ChatAttachmentInput,
} from '../agentChat/chatSession';
import { userTextMessage } from '../agentChat/providers';
import { AGENT_CHAT_DEFAULT_OPTIONS } from '../../../shared/agentChat';
import type {
  AgentChatConversationMeta,
  AgentChatConversationSave,
  AgentChatConversationSaveResult,
  AgentChatProfile,
  AgentChatProviderKind,
} from '../../../shared/agentChat';
import type { ChatTurnResult, RunChatTurnOptions } from '../agentChat/turnLoop';

const profileOf = (provider: AgentChatProviderKind): AgentChatProfile => ({
  id: 'p1',
  name: 'P',
  provider,
  preset: 'claude',
  baseUrl: 'https://api.example.com/v1',
  model: 'm',
  hasKey: true,
  options: AGENT_CHAT_DEFAULT_OPTIONS,
});
const USAGE = { inputTokens: 10, outputTokens: 5, totalTokens: 15 };

const image = (tag: string): ChatAttachmentInput => ({
  name: `${tag}.png`,
  original: { mimeType: 'image/png', data: `ORIG_${tag}` },
  model: { mimeType: 'image/jpeg', data: `MODEL_${tag}` },
  thumb: `data:image/jpeg;base64,THUMB_${tag}`,
});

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
        meta: { id: input.id, title: input.title, createdAt: input.createdAt, updatedAt: clock, provider: input.provider, model: input.model, profileName: input.profileName, bytes: input.payload.length },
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

function fakeAttachments(fail = false) {
  const kept = new Map<string, string>();
  const copies: [string, string][] = [];
  const attachments: AgentChatAttachmentDeps = {
    save: async ({ conversationId, index, data }) => {
      if (fail) return false;
      kept.set(`${conversationId}/${index}`, data);
      return true;
    },
    load: async (conversationId, index) => {
      const data = kept.get(`${conversationId}/${index}`);
      return data ? { mimeType: 'image/png', data } : null;
    },
    copy: async (from, to) => {
      copies.push([from, to]);
      for (const [key, data] of Array.from(kept.entries())) if (key.startsWith(`${from}/`)) kept.set(`${to}/${key.slice(from.length + 1)}`, data);
      return true;
    },
  };
  return { attachments, kept, copies };
}

function make(over: Partial<AgentChatSessionDeps> = {}, provider: AgentChatProviderKind = 'anthropic', script?: (turn: number) => ChatTurnResult | null) {
  const calls: RunChatTurnOptions[] = [];
  let turn = 0;
  let ids = 0;
  const session = new AgentChatSession({
    activeProfile: async () => profileOf(provider),
    transport: async () => ({ ok: false, reason: 'unavailable', message: '' }),
    cancelTransport: () => {},
    runTool: async () => ({ content: [] }),
    tools: () => [],
    system: () => 'sys',
    newId: () => `conv-000${(ids += 1)}`,
    now: () => 5000 + ids,
    runTurn: (async (opts: RunChatTurnOptions) => {
      calls.push({ ...opts, messages: [...opts.messages] });
      turn += 1;
      const scripted = script?.(turn);
      if (scripted) return scripted;
      opts.messages.push({ role: 'assistant', content: [{ type: 'text', text: `답${turn}` }] });
      opts.onEvent?.({ type: 'assistant_text', text: `답${turn}` });
      return { status: 'done', text: `답${turn}`, usage: USAGE, modelCalls: 1 } as ChatTurnResult;
    }) as any,
    ...over,
  });
  return { session, calls };
}

const lastSent = (calls: RunChatTurnOptions[]) => {
  const m = calls[calls.length - 1].messages;
  return m[m.length - 1] as any;
};
const userEntries = (s: AgentChatSession) => s.entries.filter((e) => e.kind === 'user') as any[];

describe('사용자 글에 그림 싣기(네 형식)', () => {
  const imgs = [
    { mimeType: 'image/jpeg', data: 'AAA' },
    { mimeType: 'image/jpeg', data: 'BBB' },
  ];
  it('그림이 없으면 종전 모양 그대로다', () => {
    expect(userTextMessage('anthropic', '글')).toEqual({ role: 'user', content: '글' });
    expect(userTextMessage('anthropic', '글', [])).toEqual({ role: 'user', content: '글' });
    expect(userTextMessage('openai-compatible', '글', [])).toEqual({ role: 'user', content: '글' });
    expect(userTextMessage('openai-responses', '글', [])).toEqual({ role: 'user', content: '글' });
    expect(userTextMessage('gemini', '글', [])).toEqual({ role: 'user', parts: [{ text: '글' }] });
  });

  it('Claude: 그림 블록 뒤에 글', () => {
    expect(userTextMessage('anthropic', '글', imgs)).toEqual({
      role: 'user',
      content: [
        { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'AAA' } },
        { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'BBB' } },
        { type: 'text', text: '글' },
      ],
    });
  });

  it('OpenAI 호환과 OpenRouter: 글 뒤에 image_url(data URL)', () => {
    const want = {
      role: 'user',
      content: [
        { type: 'text', text: '글' },
        { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,AAA' } },
        { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,BBB' } },
      ],
    };
    expect(userTextMessage('openai-compatible', '글', imgs)).toEqual(want);
    expect(userTextMessage('openrouter', '글', imgs)).toEqual(want);
  });

  it('OpenAI Responses: input_text 뒤에 input_image', () => {
    expect(userTextMessage('openai-responses', '글', imgs)).toEqual({
      role: 'user',
      content: [
        { type: 'input_text', text: '글' },
        { type: 'input_image', image_url: 'data:image/jpeg;base64,AAA' },
        { type: 'input_image', image_url: 'data:image/jpeg;base64,BBB' },
      ],
    });
  });

  it('Gemini: inlineData 뒤에 글', () => {
    expect(userTextMessage('gemini', '글', imgs)).toEqual({
      role: 'user',
      parts: [{ inlineData: { mimeType: 'image/jpeg', data: 'AAA' } }, { inlineData: { mimeType: 'image/jpeg', data: 'BBB' } }, { text: '글' }],
    });
  });
});

describe('이미지를 붙여 보내기', () => {
  it('번호를 매겨 줄인 그림을 글에 싣고, 원본은 보관소에 넣는다. 글 끝에 모델에게 번호를 알리는 줄이 붙는다', async () => {
    const { store, saves } = fakeStore();
    const { attachments, kept } = fakeAttachments();
    const { session, calls } = make({ store, attachments });
    await session.refreshConversations();
    await session.send('이 그림 봐 줘', [image('a'), image('b')]);
    await session.whenSaved();

    expect(lastSent([calls[0]])).toEqual(
      userTextMessage('anthropic', `이 그림 봐 줘\n\n${AGENT_CHAT_ATTACH_NOTE([1, 2])}`, [
        { mimeType: 'image/jpeg', data: 'MODEL_a' },
        { mimeType: 'image/jpeg', data: 'MODEL_b' },
      ]),
    );
    expect(AGENT_CHAT_ATTACH_NOTE([1, 2])).toContain('attachment 1, attachment 2');
    expect(userEntries(session)[0].images).toEqual([
      { n: 1, thumb: 'data:image/jpeg;base64,THUMB_a', name: 'a.png' },
      { n: 2, thumb: 'data:image/jpeg;base64,THUMB_b', name: 'b.png' },
    ]);
    // 원본은 보관소에(대화 id 아래 번호로), 대화 파일에는 원본이 들어가지 않는다
    expect(Array.from(kept.entries())).toEqual([
      ['conv-0001/1', 'ORIG_a'],
      ['conv-0001/2', 'ORIG_b'],
    ]);
    const payload = saves[saves.length - 1].payload;
    expect(payload).not.toContain('ORIG_a');
    expect(payload).toContain('MODEL_a');
    expect(decodeSavedAgentChat(payload)!.entries[0]).toEqual({
      kind: 'user',
      text: '이 그림 봐 줘',
      at: 0,
      images: [
        { n: 1, thumb: 'data:image/jpeg;base64,THUMB_a', name: 'a.png' },
        { n: 2, thumb: 'data:image/jpeg;base64,THUMB_b', name: 'b.png' },
      ],
    });
    // 도구가 번호로 읽는다
    expect(await session.readAttachment(2)).toEqual({ mimeType: 'image/png', data: 'ORIG_b' });
    expect(await session.readAttachment(3)).toBeNull();

    // 다음 글의 번호는 이어진다
    await session.send('하나 더', [image('c')]);
    expect(userEntries(session)[1].images.map((i: any) => i.n)).toEqual([3]);
    expect(kept.get('conv-0001/3')).toBe('ORIG_c');
  });

  it('대화를 되돌리면 사라진 글의 번호는 읽지 못하고, 다음에 붙이는 이미지가 그 번호를 다시 쓴다', async () => {
    const { attachments, kept } = fakeAttachments();
    const { store } = fakeStore();
    const { session } = make({ store, attachments });
    await session.refreshConversations();
    await session.send('하나', [image('a')]);
    await session.send('둘', [image('b')]);
    expect(await session.readAttachment(2)).not.toBeNull();
    expect(session.rewindConversation(userEntries(session)[1].key)).toBe(true);
    expect(await session.readAttachment(2)).toBeNull();
    expect(await session.readAttachment(1)).not.toBeNull();
    await session.send('둘 다시', [image('c')]);
    expect(userEntries(session)[1].images.map((i: any) => i.n)).toEqual([2]);
    expect(kept.get('conv-0001/2')).toBe('ORIG_c');
  });

  it('새 대화로 갈라내면 남는 글의 원본을 새 대화로 복사한다(남는 이미지가 없으면 복사하지 않는다)', async () => {
    const { attachments, kept, copies } = fakeAttachments();
    const { store } = fakeStore();
    const { session } = make({ store, attachments });
    await session.refreshConversations();
    await session.send('하나', [image('a')]);
    await session.send('둘');
    await session.whenSaved();
    const answers = session.entries.filter((e) => e.kind === 'assistant');
    expect(await session.branchConversation(answers[0].key)).toBe(true);
    expect(copies).toEqual([['conv-0001', 'conv-0002']]);
    expect(session.conversationId).toBe('conv-0002');
    expect(kept.get('conv-0002/1')).toBe('ORIG_a');
    expect(await session.readAttachment(1)).toEqual({ mimeType: 'image/png', data: 'ORIG_a' });

    const plain = make({ store: fakeStore().store, attachments });
    await plain.session.refreshConversations();
    await plain.session.send('글만');
    await plain.session.whenSaved();
    const before = copies.length;
    expect(await plain.session.branchConversation(plain.session.entries.find((e) => e.kind === 'assistant')!.key)).toBe(true);
    expect(copies).toHaveLength(before);
  });
});

describe('이미지를 빼고 다시 시도', () => {
  const failFirst = (turn: number): ChatTurnResult | null =>
    turn === 1 ? { status: 'error', text: '', usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 }, modelCalls: 1, error: 'HTTP 400: image input is not supported' } : null;

  it('그림을 붙인 글이 실패하면 그 글을 글만 든 항목으로 바꿔 다시 돈다. 원본은 그대로라 도구는 쓸 수 있다', async () => {
    const { session, calls } = make({ attachments: fakeAttachments().attachments }, 'openai-compatible', failFirst);
    await session.send('이 그림으로', [image('a')]);
    expect(session.resume).toBe('retry');
    expect(session.canDropImages).toBe(true);

    await session.retryWithoutImages();
    expect(calls).toHaveLength(2);
    expect(calls[1].messages).toHaveLength(1);
    expect(calls[1].messages[0]).toEqual(userTextMessage('openai-compatible', `이 그림으로\n\n${AGENT_CHAT_ATTACH_DROPPED_NOTE([1])}`));
    expect(JSON.stringify(calls[1].messages)).not.toContain('MODEL_a');
    expect(session.canDropImages).toBe(false);
    expect(session.resume).toBeNull();
    // 화면의 글 줄과 원본은 그대로
    expect(userEntries(session)[0].images).toHaveLength(1);
    expect(await session.readAttachment(1)).toEqual({ mimeType: 'image/png', data: 'ORIG_a' });
  });

});

describe('저장된 줄의 붙인 이미지 검사', () => {
  it('번호가 틀린 것은 버리고, 미리보기가 그림 주소가 아니면 미리보기만 비운다', () => {
    const body = JSON.stringify({
      v: 1,
      provider: 'anthropic',
      model: 'm',
      entries: [
        {
          kind: 'user',
          text: '글',
          at: 0,
          images: [
            { n: 1, thumb: 'data:image/jpeg;base64,AAA', name: 'a.png' },
            { n: 0, thumb: 'data:image/jpeg;base64,BBB' },
            { n: 2, thumb: 'javascript:alert(1)', name: 5 },
            'x',
          ],
        },
        { kind: 'user', text: '둘', images: 'nope' },
      ],
      messages: [{ role: 'user', content: '글' }],
    });
    expect(decodeSavedAgentChat(body)!.entries).toEqual([
      { kind: 'user', text: '글', at: 0, images: [{ n: 1, thumb: 'data:image/jpeg;base64,AAA', name: 'a.png' }, { n: 2, thumb: '' }] },
      { kind: 'user', text: '둘' },
    ]);
  });
});
