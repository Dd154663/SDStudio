// 앱 안 대화 — 도구 호출 한 줄의 요약(toolDisplay)과, 대화 세션이 그 요약을 기록 줄에 담고 저장·복원하는지.
import { AgentChatSession, decodeSavedAgentChat } from '../agentChat/chatSession';
import type { AgentChatConversationStore, AgentChatSessionDeps, ChatAppliedEvent, ChatEntry } from '../agentChat/chatSession';
import {
  AGENT_TOOL_DETAIL_MAX,
  AGENT_TOOL_LABELS,
  AGENT_TOOL_THUMB_MAX,
  agentToolArgsText,
  agentToolLabel,
  agentToolTarget,
  summarizeAgentToolResult,
} from '../agentChat/toolDisplay';
import type { ChatTurnResult, RunChatTurnOptions } from '../agentChat/turnLoop';
import { AGENT_ACTIONS } from '../agent/agentReadTools';
import { AGENT_CHAT_DEFAULT_OPTIONS } from '../../../shared/agentChat';
import type { AgentChatConversationMeta, AgentChatProfile } from '../../../shared/agentChat';

jest.mock('../index', () => ({ backend: {}, isMobile: false }));
jest.mock('../agent/agentRuntime', () => ({ agentRuntimeDeps: () => ({}) }));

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
const THUMB = 'data:image/jpeg;base64,QUJD';

type ToolEntry = Extract<ChatEntry, { kind: 'tool' }>;
const toolsOf = (s: AgentChatSession) => s.entries.filter((e): e is ToolEntry => e.kind === 'tool');

function memoryStore() {
  const files = new Map<string, { meta: AgentChatConversationMeta; payload: string }>();
  const list = () => [...files.values()].map((f) => f.meta);
  const store: AgentChatConversationStore = {
    list: async () => list(),
    load: async (id) => files.get(id) ?? null,
    save: async (input) => {
      files.set(input.id, {
        meta: {
          id: input.id,
          title: input.title,
          createdAt: input.createdAt,
          updatedAt: 1,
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
  return { store, files };
}

function make(script: (opts: RunChatTurnOptions) => Promise<ChatTurnResult> | ChatTurnResult, over: Partial<AgentChatSessionDeps> = {}) {
  return new AgentChatSession({
    activeProfile: async () => PROFILE,
    transport: async () => ({ ok: false, reason: 'unavailable', message: '' }),
    cancelTransport: () => {},
    runTool: async () => ({ content: [] }),
    tools: () => [],
    system: () => 'sys',
    runTurn: (async (opts: RunChatTurnOptions) => {
      opts.messages.push({ role: 'assistant', content: [{ type: 'text', text: '답' }] });
      return script(opts);
    }) as any,
    ...over,
  });
}

describe('도구 줄의 요약', () => {
  test('등록된 도구에는 모두 한국어 이름이 있다. 표에 없는 이름은 그대로 보인다', () => {
    const names = AGENT_ACTIONS.defs.map((a) => a.name);
    expect(names.length).toBeGreaterThan(20);
    expect(names.filter((n) => !AGENT_TOOL_LABELS[n])).toEqual([]);
    expect(Object.keys(AGENT_TOOL_LABELS).filter((n) => !names.includes(n))).toEqual([]);
    expect(agentToolLabel('scene_read')).toBe('씬 읽기');
    expect(agentToolLabel('brand_new_tool')).toBe('brand_new_tool');
  });

  test('대상: 이름 인자를 정해진 순서로 찾고, 여럿이면 「외 N개」, 없으면 여러 건 배열의 건수', () => {
    expect(agentToolTarget({ scene: 'angry', per_sheet: 4 })).toBe('angry');
    expect(agentToolTarget({ names: ['a', 'b', 'c'] })).toBe('a 외 2개');
    expect(agentToolTarget({ names: ['only'] })).toBe('only');
    expect(agentToolTarget({ scenes: [{ name: 'x', prompt: 'p' }, { name: 'y' }] })).toBe('x 외 1개');
    expect(agentToolTarget({ query: '  blue hair ' })).toBe('blue hair');
    expect(agentToolTarget({ ops: [{ kind: 'add' }, { kind: 'move' }] })).toBe('2건');
    expect(agentToolTarget({ ops: [{ name: 's1' }] })).toBe('s1');
    expect(agentToolTarget({})).toBe('');
    expect(agentToolTarget(undefined)).toBe('');
    expect(agentToolTarget({ last_read: 'r12', limit: 5 })).toBe('');
    expect(agentToolTarget({ name: 'x'.repeat(200) })).toHaveLength(81);
  });

  test('보낸 값은 JSON 글로, 결과는 글만 모아 길이를 자른다. 미리보기와 보류 표시, 그림 수', () => {
    expect(agentToolArgsText({})).toBe('');
    expect(agentToolArgsText({ scene: 'a' })).toBe('{\n "scene": "a"\n}');
    expect(agentToolArgsText({ text: 'x'.repeat(5000) })).toHaveLength(AGENT_TOOL_DETAIL_MAX + 1);

    expect(summarizeAgentToolResult(undefined)).toEqual({ text: '', imageCount: 0 });
    expect(
      summarizeAgentToolResult({
        content: [
          { type: 'text', text: '시트 1장' },
          { type: 'image', data: 'QUJD', mimeType: 'image/webp' },
          { type: 'image', data: 'QUJD', mimeType: 'image/webp' },
          { type: 'text', text: '끝' },
        ],
      }),
    ).toEqual({ text: '시트 1장\n끝', imageCount: 2 });
    expect(summarizeAgentToolResult({ content: [{ type: 'text', text: '{}' }], structuredContent: { preview: true } }).flag).toBe('preview');
    expect(summarizeAgentToolResult({ content: [{ type: 'text', text: '{}' }], structuredContent: { held: true } }).flag).toBe('held');
    // 실패한 결과에는 표시를 붙이지 않는다
    expect(
      summarizeAgentToolResult({ content: [{ type: 'text', text: 'x' }], structuredContent: { preview: true }, isError: true }).flag,
    ).toBeUndefined();
    expect(summarizeAgentToolResult({ content: [{ type: 'text', text: 'y'.repeat(5000) }] }).text).toHaveLength(AGENT_TOOL_DETAIL_MAX + 1);
  });
});

describe('AgentChatSession: 도구 줄의 상세', () => {
  test('호출의 대상·보낸 값, 결과 글·표시·그림 수가 줄에 담기고 그림 원본은 따로 꺼낸다', async () => {
    const image = { type: 'image' as const, data: 'QUJD', mimeType: 'image/webp' };
    const thumbnail = jest.fn(async () => THUMB);
    const session = make(
      (opts) => {
        opts.onEvent?.({ type: 'tool_call', id: 't1', name: 'image_view', args: { scene: 'angry', per_sheet: 4 } });
        opts.onEvent?.({
          type: 'tool_result',
          id: 't1',
          name: 'image_view',
          isError: false,
          result: { content: [{ type: 'text', text: '시트 1장(이미지 4장)' }, image] },
        });
        opts.onEvent?.({ type: 'tool_call', id: 't2', name: 'delete', args: { names: ['a', 'b'] } });
        opts.onEvent?.({
          type: 'tool_result',
          id: 't2',
          name: 'delete',
          isError: false,
          result: { content: [{ type: 'text', text: '{"preview":true}' }], structuredContent: { preview: true } },
        });
        opts.onEvent?.({ type: 'tool_call', id: 't3', name: 'scene_read', args: { names: ['angy'] } });
        opts.onEvent?.({
          type: 'tool_result',
          id: 't3',
          name: 'scene_read',
          isError: true,
          result: { content: [{ type: 'text', text: '씬을 찾을 수 없습니다.' }], isError: true },
        });
        // 결과 없이 온 옛 모양의 이벤트도 상태만 바뀐다
        opts.onEvent?.({ type: 'tool_call', id: 't4', name: 'project_overview', args: {} });
        opts.onEvent?.({ type: 'tool_result', id: 't4', name: 'project_overview', isError: false });
        return { status: 'done', text: '끝', usage: USAGE, modelCalls: 2 };
      },
      { thumbnail },
    );
    await session.send('봐 줘');
    await Promise.resolve();
    await Promise.resolve();
    const [view, del, read, overview] = toolsOf(session);
    expect(view).toMatchObject({
      name: 'image_view',
      state: 'ok',
      target: 'angry',
      args: '{\n "scene": "angry",\n "per_sheet": 4\n}',
      result: '시트 1장(이미지 4장)',
      imageCount: 1,
      thumbs: [THUMB],
    });
    expect(view.flag).toBeUndefined();
    expect(thumbnail).toHaveBeenCalledWith(image);
    expect(session.toolImagesOf('t1')).toEqual([image]);
    expect(session.toolImagesOf('t2')).toEqual([]);
    expect(del).toMatchObject({ state: 'ok', target: 'a 외 1개', flag: 'preview' });
    expect(read).toMatchObject({ state: 'error', target: 'angy', result: '씬을 찾을 수 없습니다.' });
    expect(read.flag).toBeUndefined();
    expect(overview).toMatchObject({ state: 'ok' });
    expect(overview.target).toBeUndefined();
    expect(overview.args).toBeUndefined();

    // 새 대화로 넘어가면 그림 원본을 놓는다
    session.reset();
    expect(session.toolImagesOf('t1')).toEqual([]);
  });

  test('도구가 도는 동안 편집이 적용되면 그 줄에 「편집」 표시가 붙는다(다른 줄에는 번지지 않는다)', async () => {
    let listener: ((e: ChatAppliedEvent) => void) | null = null;
    const proj = { name: 'P' };
    const undo: any = {
      subscribe: (fn: (e: ChatAppliedEvent) => void) => {
        listener = fn;
        return () => {
          listener = null;
        };
      },
      reader: { entries: () => ({ past: [], future: [] }) },
      curSession: () => proj,
      flushEdit: () => {},
      undo: async () => false,
    };
    const session = make(
      async (opts) => {
        opts.onEvent?.({ type: 'tool_call', id: 'e1', name: 'scene_prompt_edit', args: { scene: 'angry' } });
        const r1 = await opts.runTool('scene_prompt_edit', { scene: 'angry' }, opts.signal);
        opts.onEvent?.({ type: 'tool_result', id: 'e1', name: 'scene_prompt_edit', isError: false, result: r1 });
        opts.onEvent?.({ type: 'tool_call', id: 'e2', name: 'scene_read', args: { names: ['angry'] } });
        const r2 = await opts.runTool('scene_read', { names: ['angry'] }, opts.signal);
        opts.onEvent?.({ type: 'tool_result', id: 'e2', name: 'scene_read', isError: false, result: r2 });
        return { status: 'done', text: '끝', usage: USAGE, modelCalls: 2 };
      },
      {
        undo,
        runTool: async (name) => {
          if (name === 'scene_prompt_edit') listener?.({ scope: 'project', session: proj, undoEntryId: 1 });
          return { content: [{ type: 'text', text: 'ok' }] };
        },
      },
    );
    await session.send('고쳐 줘');
    const [edit, read] = toolsOf(session);
    expect(edit.flag).toBe('edit');
    expect(read.flag).toBeUndefined();
  });

  test('중지하면 끝나지 못한 줄은 「중지됨」, 오류로 끝나면 「실패」', async () => {
    const stopped = make(async (opts) => {
      opts.onEvent?.({ type: 'tool_call', id: 's1', name: 'image_view', args: { scene: 'a' } });
      await new Promise<void>((r) => opts.signal.addEventListener('abort', () => r()));
      return { status: 'aborted', text: '', usage: USAGE, modelCalls: 1 };
    });
    const sending = stopped.send('봐 줘');
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    stopped.stop();
    await sending;
    expect(toolsOf(stopped)[0].state).toBe('stopped');

    const failed = make((opts) => {
      opts.onEvent?.({ type: 'tool_call', id: 'f1', name: 'image_view', args: { scene: 'a' } });
      return { status: 'error', text: '', usage: USAGE, modelCalls: 1, error: '끊김' };
    });
    await failed.send('봐 줘');
    expect(toolsOf(failed)[0].state).toBe('error');
  });

  test('저장하고 다시 열면 상세와 작은 미리보기는 남고 그림 원본은 없다. 옛 모양의 줄도 그대로 열린다', async () => {
    const { store, files } = memoryStore();
    const session = make(
      (opts) => {
        opts.onEvent?.({ type: 'tool_call', id: 't1', name: 'image_view', args: { scene: 'angry' } });
        opts.onEvent?.({
          type: 'tool_result',
          id: 't1',
          name: 'image_view',
          isError: false,
          result: { content: [{ type: 'text', text: '시트 1장' }, { type: 'image', data: 'QUJD', mimeType: 'image/webp' }] },
        });
        return { status: 'done', text: '끝', usage: USAGE, modelCalls: 2 };
      },
      { store, thumbnail: async () => THUMB, newId: () => 'c-tool-0001' },
    );
    await session.send('봐 줘');
    await session.whenSaved();
    const saved = decodeSavedAgentChat(files.get('c-tool-0001')!.payload)!;
    expect(saved.entries.find((e) => e.kind === 'tool')).toEqual({
      kind: 'tool',
      callId: 't1',
      name: 'image_view',
      state: 'ok',
      target: 'angry',
      args: '{\n "scene": "angry"\n}',
      result: '시트 1장',
      imageCount: 1,
      thumbs: [THUMB],
    });
    // 그림 원본은 기록 줄에 저장하지 않는다
    expect(JSON.stringify(saved.entries)).not.toContain('image/webp');

    const again = make(() => ({ status: 'done', text: '', usage: USAGE, modelCalls: 1 }), { store });
    expect(await again.openConversation('c-tool-0001')).toBe(true);
    expect(toolsOf(again)[0]).toMatchObject({ state: 'ok', target: 'angry', result: '시트 1장', thumbs: [THUMB] });
    expect(again.toolImagesOf('t1')).toEqual([]);

    // 이 기능 전에 저장된 줄(이름과 상태만)과, 모양이 맞지 않는 칸
    const old = decodeSavedAgentChat(
      JSON.stringify({
        v: 1,
        provider: 'anthropic',
        model: 'm',
        entries: [
          { kind: 'tool', callId: 'a', name: 'scene_read', state: 'ok' },
          { kind: 'tool', callId: 'b', name: 'scene_read', state: 'stopped', target: 5, flag: 'weird', imageCount: -1 },
          {
            kind: 'tool',
            callId: 'c',
            name: 'image_view',
            state: 'running',
            thumbs: ['javascript:alert(1)', THUMB, ...Array(20).fill(THUMB)],
          },
        ],
        messages: [{ role: 'user', content: 'x' }],
      }),
    )!;
    expect(old.entries[0]).toEqual({ kind: 'tool', callId: 'a', name: 'scene_read', state: 'ok' });
    expect(old.entries[1]).toEqual({ kind: 'tool', callId: 'b', name: 'scene_read', state: 'stopped' });
    expect((old.entries[2] as any).state).toBe('error');
    expect((old.entries[2] as any).thumbs).toHaveLength(AGENT_TOOL_THUMB_MAX);
    expect((old.entries[2] as any).thumbs.every((t: string) => t === THUMB)).toBe(true);
  });
});

describe('AgentChatSession: 방금 대화의 캐시', () => {
  const call = (input: number, cacheRead = 0, cacheWrite = 0) => ({
    inputTokens: input,
    outputTokens: 10,
    totalTokens: input + cacheRead + cacheWrite + 10,
    ...(cacheRead ? { cacheReadTokens: cacheRead } : {}),
    ...(cacheWrite ? { cacheWriteTokens: cacheWrite } : {}),
  });

  test('글 한 번에 일어난 호출만 더해 캐시 성공 여부와 캐시율을 낸다. 다음 글에서 새로 센다', async () => {
    const script: ReturnType<typeof call>[][] = [
      [call(1000, 0, 500), call(200, 1300)],
      [call(900)],
      [call(999, 1)],
    ];
    let turn = 0;
    const session = make((opts) => {
      for (const u of script[turn]) opts.onEvent?.({ type: 'usage', usage: u, total: u });
      turn += 1;
      return { status: 'done', text: '끝', usage: USAGE, modelCalls: 2 };
    });
    expect(session.turnCache).toBeNull();

    // 첫 글: 입력 3,000(새 1,200 + 읽기 1,300 + 쓰기 500) 가운데 1,300 을 읽음
    await session.send('하나');
    expect(session.turnCache).toEqual({ hit: true, rate: 1300 / 3000, input: 3000, cacheRead: 1300 });
    // 마지막 요청은 글 전체의 합이 아니라 마지막 호출 하나(새 200 + 읽기 1,300)
    expect(session.lastCall).toMatchObject({ hit: true, input: 1500, newInput: 200, cacheRead: 1300 });
    // 둘째 글: 읽은 것이 없다. 앞 글의 수치가 섞이지 않는다
    await session.send('둘');
    expect(session.turnCache).toEqual({ hit: false, rate: 0, input: 900, cacheRead: 0 });
    // 대화 전체의 합계는 그대로 쌓인다
    expect(session.usage.cacheReadTokens).toBe(1300);
    await session.send('셋');
    expect(session.turnCache).toMatchObject({ hit: true, input: 1000, cacheRead: 1 });

    session.reset();
    expect(session.turnCache).toBeNull();
  });

  test('호출마다의 사용량을 못 받으면 턴 합계로 센다. 「계속」은 같은 글에 이어서 더하고, 저장된 대화를 열면 비운다', async () => {
    const { store } = memoryStore();
    let n = 0;
    const session = make(
      () => {
        n += 1;
        return n === 1
          ? { status: 'limit', text: '', usage: call(400, 600), modelCalls: 20 }
          : { status: 'done', text: '끝', usage: call(100, 900), modelCalls: 1 };
      },
      { store, newId: () => 'c-cache-0001' },
    );
    await session.send('길게');
    expect(session.turnCache).toMatchObject({ hit: true, input: 1000, cacheRead: 600 });
    expect(session.resume).toBe('continue');
    await session.resumeTurn();
    expect(session.turnCache).toEqual({ hit: true, rate: 0.75, input: 2000, cacheRead: 1500 });

    await session.whenSaved();
    session.reset();
    expect(await session.openConversation('c-cache-0001')).toBe(true);
    expect(session.usage.cacheReadTokens).toBe(1500);
    expect(session.turnCache).toBeNull();
  });
});
