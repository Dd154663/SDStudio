// 「AI에게 맡기기」 실행기의 안전 경계만: 허용하지 않은 도구와 다른 씬을 가리킨 쓰기는 관문에 닿지 않는다, 계획 모드는 미리보기로 끝난다.
import { FIELD_JOB } from '../agentDelegate/fieldJob';
import type { FieldTarget } from '../agentDelegate/fieldJob';
import { createDelegateRunner } from '../agentDelegate/delegateRunner';
import type { DelegateRunnerDeps } from '../agentDelegate/delegateRunner';
import type { AgentToolResult } from '../agent/agentEndpoint';
import type { ChatTurnResult, RunChatTurnOptions } from '../agentChat/turnLoop';
import { AGENT_CHAT_DEFAULT_OPTIONS } from '../../../shared/agentChat';
import type { AgentChatState } from '../../../shared/agentChat';

const SESSION = {};
const STATE: AgentChatState = {
  profiles: [
    { id: 'p1', name: 'P', provider: 'anthropic', preset: 'claude', baseUrl: 'https://api.example.com/v1', model: 'm', hasKey: true, options: AGENT_CHAT_DEFAULT_OPTIONS },
  ],
  activeId: 'p1',
  keyStorage: 'encrypted',
  instructions: { extra: '', custom: null, customBase: '' },
} as AgentChatState;

const ok = (structuredContent: Record<string, unknown> = {}): AgentToolResult => ({
  content: [{ type: 'text', text: JSON.stringify(structuredContent) }],
  structuredContent,
});

/** 모델 대신 정해진 도구 호출을 차례로 부르는 턴 */
function scriptedTurn(calls: { name: string; args: Record<string, unknown> }[], seen: AgentToolResult[]) {
  return async (opts: RunChatTurnOptions): Promise<ChatTurnResult> => {
    for (const c of calls) seen.push(await opts.runTool(c.name, c.args, opts.signal));
    return { status: 'done', text: '', usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }, modelCalls: 1 };
  };
}

function setup(inner: (name: string, args: Record<string, unknown>) => AgentToolResult, runTurn: DelegateRunnerDeps['runTurn']) {
  const executed: string[] = [];
  const deps: DelegateRunnerDeps = {
    chatState: async () => STATE,
    readSettings: async () => null,
    transport: async () => {
      throw new Error('no network in tests');
    },
    runTool: async (name, args) => {
      executed.push(name);
      return inner(name, args);
    },
    toolDefs: () => [],
    chatRunning: () => false,
    curSession: () => SESSION,
    subscribeApplied: () => () => {},
    undo: { reader: { entries: () => ({ past: [], future: [] }) }, curSession: () => SESSION, flushEdit: () => {}, undo: () => false },
    runTurn,
  };
  return { runner: createDelegateRunner(deps), executed };
}

const target = { kind: 'scene' as const, sceneType: 'scene' as const, name: 'cake' };

test('허용 목록 밖의 도구와 다른 씬을 가리킨 쓰기는 실행하지 않는다', async () => {
  const seen: AgentToolResult[] = [];
  const { runner, executed } = setup(
    () => ok(),
    scriptedTurn(
      [
        { name: 'delete', args: { names: ['cake'] } },
        { name: 'scene_prompt_edit', args: { edits: [{ type: 'scene', name: 'other', revision: 'last_read', target: 'scene_negative', text: 'x' }] } },
        { name: 'scene_prompt_edit', args: { edits: [{ type: 'inpaint', name: 'cake', revision: 'last_read', target: 'preset_field', field: 'prompt', text: 'x' }] } },
        { name: 'scene_slots_edit', args: { type: 'scene', name: 'other', revision: 'last_read', ops: [{ op: 'create_first_piece' }] } },
      ],
      seen,
    ),
  );
  const result = await runner.run(target, 'eating cake');
  expect(executed.every((n) => n === 'scene_read')).toBe(true);
  expect(seen.every((r) => r.isError)).toBe(true);
  expect(result.status).toBe('failed');
});

test('계획 모드의 미리보기는 preview 로 끝나고 되돌릴 것이 없다', async () => {
  const preview = ok({
    preview: true,
    changes: [{ type: 'scene', name: 'cake', target: 'piece_prompt', column: 0, row: 0, changed: true, before: '1girl', after: '1girl, eating cake' }],
  });
  const { runner, executed } = setup(
    (name) => (name === 'scene_prompt_edit' ? preview : ok()),
    scriptedTurn(
      [{ name: 'scene_prompt_edit', args: { edits: [{ type: 'scene', name: 'cake', revision: 'last_read', target: 'piece_prompt', column: 0, row: 0, text: '1girl, eating cake' }] } }],
      [],
    ),
  );
  const result = await runner.run(target, 'eating cake');
  expect(executed).toContain('scene_prompt_edit');
  expect(result.status).toBe('preview');
  expect(result.canUndo).toBe(false);
  expect(result.changes).toEqual([expect.objectContaining({ before: '1girl', after: '1girl, eating cake' })]);
});

test('한 칸 맡기기는 다른 대상·허용하지 않은 네거티브를 섞은 호출을 통째로 거절한다', async () => {
  const write = jest.fn(() => ({ name: 'preset_edit', args: {} }));
  const { runner } = setup(() => ok({ preview: true }), scriptedTurn([
    { name: 'preset_edit', args: { name: 'other' } },
    { name: 'edit_prompt', args: { prompt: 'a', uc: 'b' } },
    { name: 'edit_prompt', args: { prompt: 'c' } },
  ], []));
  const field: FieldTarget = {
    kind: 'fields', input: 'workflow', session: SESSION, name: 'A', guide: '', selected: ['prompt'],
    fields: [{ key: 'prompt', label: '본문', before: 'old' }, { key: 'uc', label: '네거티브', before: 'private-negative', negative: true }],
    current: () => true, refresh: () => undefined, request: write,
  };
  expect(FIELD_JOB.firstMessage(field, 'change', [])).toContain('private-negative');
  expect(FIELD_JOB.firstMessage({ ...field, reference: false }, 'change', [])).not.toContain('private-negative');
  expect(FIELD_JOB.checkWrite('edit_prompt', { prompt: 'x' }, { ...field, selected: ['uc'] })).not.toBeNull();
  const result = await runner.run(field, 'change');
  expect(write.mock.calls).toEqual([[{ prompt: 'c' }]]);
  expect(result.status).toBe('preview');
  expect(result.changes[0]).toMatchObject({ before: 'old', after: 'c' });
});

test('취소하면 던지지 않고 cancelled', async () => {
  const abort = new AbortController();
  const { runner } = setup(
    () => ok(),
    async (opts) => {
      abort.abort();
      return { status: opts.signal.aborted ? 'aborted' : 'done', text: '', usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 }, modelCalls: 0 };
    },
  );
  await expect(runner.run(target, 'eating cake', abort.signal)).resolves.toEqual(expect.objectContaining({ status: 'cancelled' }));
});
