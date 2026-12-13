// 프로젝트 열람 범위(agentProjectScope.ts, 2026-12-13 사용자 결정): 판정 함수와, 두 입구가 지나는 다리에서 실제 도구가 범위를 지키는지.
import { handleAgentToolCall } from '../agent/agentBridge';
import {
  pathInsideRoot,
  projectScopedDeps,
  projectScopeOf,
  scopeAllowsFolder,
  scopeAllowsProject,
  scopeAllowsSource,
  scopedSnapshot,
} from '../agent/agentProjectScope';
import type { AgentProjectListSnapshot, AgentReadDeps } from '../agent/agentReadTools';

const snapOf = (current: string | null): AgentProjectListSnapshot => ({
  listState: 'ready',
  names: ['a1', 'a2', 'b1', 'loose', 'other', 'tpl', 'quick'],
  folderOf: { a1: '작업', a2: '작업/하위', b1: '비밀', other: '', loose: '', tpl: '비밀', quick: '작업' },
  folders: [{ path: '작업' }, { path: '작업/하위' }, { path: '비밀' }, { path: '작업실' }] as any,
  favorites: ['a2', 'b1'],
  sceneTemplates: ['tpl'],
  hidden: ['tpl', 'quick'],
  templatesUnavailable: false,
  recent: ['b1', 'a1'],
  current,
});

describe('프로젝트 열람 범위의 판정', () => {
  test('폴더: 최상위 폴더 묶음(하위 폴더 포함)만, 이름이 비슷한 다른 폴더와 숨김 프로젝트는 아님', () => {
    const snap = snapOf('a2');
    const scope = projectScopeOf('folder', snap)!;
    expect(scope.root).toBe('작업');
    expect(['a1', 'a2', 'b1', 'loose', 'quick', '없는이름'].map((n) => scopeAllowsProject(scope, snap, n))).toEqual([true, true, false, false, false, false]);
    expect(['작업', '작업/하위', '작업실', '비밀', ''].map((p) => scopeAllowsFolder(scope, p))).toEqual([true, true, false, false, false]);
    // 씬 템플릿은 재료로만
    expect(scopeAllowsProject(scope, snap, 'tpl')).toBe(false);
    expect(scopeAllowsSource(scope, snap, 'tpl')).toBe(true);
    expect(scopeAllowsSource(scope, snap, 'b1')).toBe(false);
  });

  test('폴더에 없는 프로젝트, 프로젝트 단계, 열린 프로젝트 없음', () => {
    const loose = snapOf('loose');
    const unfiled = projectScopeOf('folder', loose)!;
    // 최상위에 함께 놓인 다른 프로젝트도 범위 밖이다
    expect(['loose', 'other', 'a1'].map((n) => scopeAllowsProject(unfiled, loose, n))).toEqual([true, false, false]);
    const one = projectScopeOf('project', snapOf('a1'))!;
    expect(['a1', 'a2'].map((n) => scopeAllowsProject(one, snapOf('a1'), n))).toEqual([true, false]);
    expect(scopeAllowsFolder(one, '작업')).toBe(false);
    const none = projectScopeOf('folder', snapOf(null))!;
    expect(snapOf(null).names.some((n) => scopeAllowsProject(none, snapOf(null), n))).toBe(false);
    expect(projectScopeOf('all', snapOf('a1'))).toBeNull();
    expect(projectScopeOf(undefined, snapOf('a1'))).toBeNull();
  });

  test('보이는 목록에 범위 밖 이름과 폴더 이름이 남지 않는다', () => {
    const snap = snapOf('a1');
    const text = JSON.stringify(scopedSnapshot(snap, projectScopeOf('folder', snap)!));
    for (const hidden of ['b1', 'loose', 'other', '비밀', '작업실', 'quick']) expect(text).not.toContain(hidden);
    for (const shown of ['a1', 'a2', '작업/하위', 'tpl']) expect(text).toContain(shown);
  });

  test('저장 폴더 안쪽 경로 판정', () => {
    const root = 'C:\\Data\\SDStudio';
    expect(pathInsideRoot('c:/data/sdstudio/projects/x/outs/a.png', root)).toBe(true);
    expect(pathInsideRoot('C:\\Data\\SDStudio\\..\\SDStudio\\a.png', root)).toBe(true);
    expect(pathInsideRoot('C:\\Data\\SDStudio2\\a.png', root)).toBe(false);
    expect(pathInsideRoot('D:\\Pictures\\a.png', root)).toBe(false);
    // 저장 폴더를 모르면 막는다
    expect(pathInsideRoot('D:\\Pictures\\a.png', '')).toBe(true);
  });
});

describe('다리를 지나는 실제 도구', () => {
  const make = (current: string | null) => {
    const open = jest.fn(async (name: string) => ({ ok: true, opened: name, previous: current, alreadyOpen: false }) as any);
    const bin = jest.fn(async () => []);
    const read = jest.fn(async () => ({ ok: true, base64: '', bytes: 1, width: 1, height: 1, format: 'png' }) as any);
    const deps = {
      projectList: () => snapOf(current),
      openProject: open,
      projectBin: bin,
      dataRoot: async () => 'C:\\Data\\SDStudio',
      writer: { imageAttachRead: read },
    } as unknown as AgentReadDeps;
    return { deps, open, bin, read };
  };
  const call = async (deps: AgentReadDeps, name: string, args: unknown, projectScope: string, permissionMode = 'auto') => {
    const r: any = await handleAgentToolCall(
      { id: '1', method: 'tools/call', params: { name, arguments: args }, context: { permissionMode, promptStyle: 'guided', connection: 'mcp', projectScope } } as any,
      deps,
    );
    return { error: r.result?.isError === true, text: JSON.stringify(r.result?.content ?? r) };
  };

  test('범위 밖 프로젝트는 열리지 않고 목록에도 없다(「권한 무시」 모드에서도)', async () => {
    for (const mode of ['auto', 'bypass']) {
      const { deps, open, bin } = make('a1');
      const refused = await call(deps, 'project_open', { name: 'b1' }, 'folder', mode);
      expect(refused.error).toBe(true);
      expect(open).not.toHaveBeenCalled();
      // 없는 이름과 같은 글(있는지 없는지가 드러나지 않는다)
      const ghost = await call(deps, 'project_open', { name: 'zz' }, 'folder', mode);
      expect(ghost.text.replace(/zz/g, 'b1')).toBe(refused.text);

      expect((await call(deps, 'project_open', { name: 'a2' }, 'folder', mode)).error).toBe(false);
      expect(open).toHaveBeenCalledTimes(1);
      expect((await call(deps, 'project_open', { name: 'a2' }, 'project', mode)).error).toBe(true);

      const list = await call(deps, 'project_list', {}, 'folder', mode);
      expect(list.error).toBe(false);
      expect(list.text).toContain('a2');
      for (const hidden of ['b1', 'loose', '비밀']) expect(list.text).not.toContain(hidden);

      expect((await call(deps, 'project_list', { trash: true }, 'project', mode)).error).toBe(true);
      expect(bin).not.toHaveBeenCalled();
    }
  });

  test('전체(칸이 없는 옛 요청 포함)는 종전대로', async () => {
    const { deps, open } = make('a1');
    expect((await call(deps, 'project_open', { name: 'b1' }, 'all')).error).toBe(false);
    expect((await call(deps, 'project_open', { name: 'loose' }, undefined as any)).error).toBe(false);
    expect(open).toHaveBeenCalledTimes(2);
    expect((await call(deps, 'project_list', {}, 'all')).text).toContain('비밀');
  });

  test('제한 단계에서는 저장 폴더 안쪽의 이미지를 경로로 읽지 않는다', async () => {
    const { deps, read } = make('a1');
    const scoped = projectScopedDeps(deps, 'project');
    const inside = await scoped.writer!.imageAttachRead!('C:\\Data\\SDStudio\\projects\\b1\\outs\\x.png', 10);
    expect(inside).toEqual({ ok: false, reason: 'scope' });
    expect(read).not.toHaveBeenCalled();
    expect((await scoped.writer!.imageAttachRead!('D:\\Pictures\\x.png', 10)).ok).toBe(true);
    expect(projectScopedDeps(deps, 'all')).toBe(deps);
  });
});
