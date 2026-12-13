// 「권한 무시」 모드의 적용(agentHumanIgnore.ts — 2026-12-13 사용자 결정). 순수 모듈과, 두 입구가 지나는 다리(handleAgentToolCall)에서의 배선.
import { ActionDef, ActionInputError, createActionRegistry, readArgs } from '../agent/agentActions';
import type { AgentWriteReadiness } from '../agent/agentActions';
import { handleAgentToolCall } from '../agent/agentBridge';
import { editingSceneReason } from '../agent/agentGate';
import { humanIgnoringContext, ignoresHumanFor } from '../agent/agentHumanIgnore';
import { AGENT_MODE_INFO, AGENT_MODE_TABLE, agentModeDenyReason, modesAllowing } from '../agent/agentPermission';
import type { AgentReadDeps } from '../agent/agentReadTools';
import { humanConflictReason, humanTypingSceneReason } from '../agent/agentWriteShared';

const okWrite: AgentWriteReadiness = { projectOpen: true, readOnlyMirror: false, lockMine: true, resourceBusy: false, editingScenes: [] };

/** 사람이 「a」 씬에 입력 중이고 그 씬의 편집 창과 캐릭터 프리셋 관리 창이 열려 있으며 순차 생성이 도는 앱 */
function busyDeps() {
  const settle = jest.fn();
  const open = jest.fn(async (..._args: unknown[]) => ({ ok: true }) as any);
  const writer = {
    readiness: async () => ({ ...okWrite, editingScenes: [{ type: 'scene' as const, name: 'a' }] }),
    humanEditOwner: () => ({ kind: 'scene' as const, type: 'scene' as const, name: 'a' }),
    editingScenesNow: () => [{ type: 'scene' as const, name: 'a' }],
    settleHumanEdit: settle,
    characterPresetBlockNow: () => ({ managerOpen: true, cycling: true }),
    sessionBusy: () => false,
  };
  const deps = { writer, openProject: open, marker: 'kept' } as unknown as AgentReadDeps;
  return { deps, writer, settle, open };
}

type Seen = { owner: unknown; editing: unknown; preset: unknown; conflict: string | null; busy: unknown; gateEditing: unknown };

function editDef(kind: 'edit' | 'delete', seen: Seen[]): ActionDef<{ scenes: string[] }, any, AgentReadDeps> {
  return {
    name: kind === 'edit' ? 'fake_edit' : 'fake_delete',
    title: '가짜',
    description: '테스트 전용',
    kind,
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    parse: (args) => {
      const obj = readArgs(args, ['scenes']);
      if (obj.scenes !== undefined && !Array.isArray(obj.scenes)) throw new ActionInputError('scenes는 배열이어야 합니다.');
      return { scenes: (obj.scenes as string[]) ?? ['a'] };
    },
    humanConfirm: kind === 'delete',
    recovery: kind === 'delete' ? 'trash' : 'undo',
    available: () => true,
    describe: () => '가짜',
    targetScenes: (input) => input.scenes.map((name) => ({ type: 'scene' as const, name })),
    run: async (input, ctx) => {
      const w = ctx.deps.writer as any;
      const owner = w.humanEditOwner();
      const editing = w.editingScenesNow();
      seen.push({
        owner,
        editing,
        preset: w.characterPresetBlockNow(),
        conflict: humanConflictReason(owner, editing, { scenes: input.scenes.map((name) => ({ type: 'scene' as const, name })), workflow: false }),
        busy: w.sessionBusy(),
        gateEditing: ctx.write?.editingScenes,
      });
      return { content: [{ type: 'text', text: 'done' }] };
    },
  } as ActionDef<{ scenes: string[] }, any, AgentReadDeps>;
}

const call = (name: string, mode: string, deps: AgentReadDeps, reg: any) =>
  handleAgentToolCall(
    { id: '1', method: 'tools/call', params: { name, arguments: {} }, context: { permissionMode: mode, promptStyle: 'guided', connection: 'in-app' } } as any,
    deps,
    reg,
  );

describe('「권한 무시」 모드', () => {
  test('판정표는 「전체 허용」과 같고, 이름과 설명이 있으며, 거부 사유는 이 모드를 권하지 않는다', () => {
    expect(AGENT_MODE_TABLE.bypass).toEqual(AGENT_MODE_TABLE.auto);
    expect(AGENT_MODE_INFO.bypass.label).toBe('권한 무시');
    expect(AGENT_MODE_INFO.bypass.description).toContain('앱을 다시 켜면 「전체 허용」으로 돌아갑니다');
    expect(AGENT_MODE_INFO.bypass.description).toContain('캐릭터 프리셋 관리 창');
    expect(modesAllowing('delete')).toEqual(['auto']);
    expect(modesAllowing('edit')).toEqual(['edit-auto', 'auto']);
    expect(agentModeDenyReason('plan', 'delete')).not.toContain('권한 무시');
  });

  test('어느 호출에 적용되나: 이 모드이고 삭제 종류가 아닐 때만', () => {
    expect(ignoresHumanFor('edit', 'bypass')).toBe(true);
    expect(ignoresHumanFor('create', 'bypass')).toBe(true);
    expect(ignoresHumanFor('reserve', 'bypass')).toBe(true);
    expect(ignoresHumanFor('read', 'bypass')).toBe(true);
    expect(ignoresHumanFor('delete', 'bypass')).toBe(false);
    for (const mode of ['plan', 'confirm', 'edit-auto', 'auto'] as const) expect(ignoresHumanFor('edit', mode)).toBe(false);
  });

  test('바꿔 끼우는 것은 사람 쪽 재료 넷뿐이고, 원래 객체는 건드리지 않는다', async () => {
    const { deps, writer, settle, open } = busyDeps();
    const base = { platform: 'desktop' as const, deps, write: { ...okWrite, editingScenes: [{ type: 'scene' as const, name: 'a' }] } };
    expect(humanIgnoringContext('edit', 'auto', base)).toBe(base);
    expect(humanIgnoringContext('delete', 'bypass', base)).toBe(base);

    const ctx = humanIgnoringContext('edit', 'bypass', base);
    const w = ctx.deps.writer as any;
    expect(w).not.toBe(writer);
    // 입력 중 → 없음. 부를 때 열린 편집 세션을 확정한다
    expect(settle).not.toHaveBeenCalled();
    expect(w.humanEditOwner()).toEqual({ kind: 'none' });
    expect(settle).toHaveBeenCalledTimes(1);
    expect(w.editingScenesNow()).toEqual([]);
    expect(ctx.write?.editingScenes).toEqual([]);
    // 캐릭터 프리셋 관리 창은 넘어가고, 순차 생성(진행 중인 작업)은 그대로 막는다
    expect(w.characterPresetBlockNow()).toEqual({ managerOpen: false, cycling: true });
    // 그 밖의 기능은 그대로 보인다
    expect(w.sessionBusy()).toBe(false);
    expect(typeof w.readiness).toBe('function');
    expect((ctx.deps as any).marker).toBe('kept');
    // 프로젝트 전환은 「입력 중」만 넘어가는 선택 사항이 붙는다
    const signal = new AbortController().signal;
    await ctx.deps.openProject!('B', signal);
    expect(open).toHaveBeenCalledWith('B', signal, { ignoreTyping: true });
    // 원래 것은 그대로
    expect(writer.humanEditOwner()).toEqual({ kind: 'scene', type: 'scene', name: 'a' });
    expect(writer.characterPresetBlockNow()).toEqual({ managerOpen: true, cycling: true });
    expect(base.write.editingScenes).toHaveLength(1);
    expect(base.deps.writer).toBe(writer);
  });

  test('다리: 「전체 허용」에서는 편집 창이 열린 씬을 고치지 않고, 「권한 무시」에서는 고친다. 삭제는 「권한 무시」에서도 막는다', async () => {
    const seen: Seen[] = [];
    const reg = createActionRegistry<AgentReadDeps>([editDef('edit', seen) as any, editDef('delete', seen) as any]);
    const { deps, settle } = busyDeps();

    const auto = await call('fake_edit', 'auto', deps, reg);
    expect(auto).toEqual({ id: '1', ok: true, result: { content: [{ type: 'text', text: editingSceneReason('a') }], isError: true } });
    expect(seen).toEqual([]);

    const bypass = await call('fake_edit', 'bypass', deps, reg);
    expect(bypass).toEqual({ id: '1', ok: true, result: { content: [{ type: 'text', text: 'done' }] } });
    expect(seen).toEqual([
      { owner: { kind: 'none' }, editing: [], preset: { managerOpen: false, cycling: true }, conflict: null, busy: false, gateEditing: [] },
    ]);
    expect(settle).toHaveBeenCalledTimes(1);

    // 삭제 종류: 관문이 종전대로 막는다(편집 창이 열린 씬)
    const del = await call('fake_delete', 'bypass', deps, reg);
    expect(del).toEqual({ id: '1', ok: true, result: { content: [{ type: 'text', text: editingSceneReason('a') }], isError: true } });
    expect(seen).toHaveLength(1);
  });

  test('다리: 삭제가 관문을 지난 뒤에도 사람 쪽 재료는 원래 값이다(입력 중이면 도구가 종전대로 거부할 수 있다)', async () => {
    const seen: Seen[] = [];
    const reg = createActionRegistry<AgentReadDeps>([editDef('delete', seen) as any]);
    const { deps, writer, settle } = busyDeps();
    // 편집 창은 닫혀 있고 입력만 하는 중
    writer.readiness = async () => ({ ...okWrite, editingScenes: [] }) as any;
    writer.editingScenesNow = () => [];
    await call('fake_delete', 'bypass', deps, reg);
    expect(seen).toHaveLength(1);
    expect(seen[0].owner).toEqual({ kind: 'scene', type: 'scene', name: 'a' });
    expect(seen[0].conflict).toBe(humanTypingSceneReason('a'));
    expect(seen[0].preset).toEqual({ managerOpen: true, cycling: true });
    expect(settle).not.toHaveBeenCalled();
  });
});
