// AI 에이전트 묶음 3 — project_list(작업 공간의 프로젝트·폴더 목록 읽기).
//   · 도구(순수): 열린 프로젝트 없이 동작 / 쪽 나누기·nextOffset / folder·includeSubfolders / listRevision 재료 / 잠금 조회는 쪽의 이름에만·던지면 null /
//     크기 상한 / deps 없음 / 모르는 입력 / 숨김·씬 템플릿 표시 / 목록 상태(loading·error)
//   · 앱 쪽(models/agentProjectListApp.ts): 서비스 모킹으로 「재스캔·로드·지연 로드·쓰기를 부르지 않음」과 값의 출처, 실제 배선(agentRuntimeDeps)

const mockSession: any = {
  list: jest.fn(() => mockState.names),
  get folderMap() {
    return mockState.folderMap;
  },
  getOrderedFolders: jest.fn(() => mockState.folders),
  getFolderColor: jest.fn((f: string) => mockState.colors[f]),
  get favorites() {
    return new Set(mockState.favorites);
  },
  get listState() {
    return mockState.listState;
  },
  // 부르면 안 되는 것(재스캔·로드·저장·변경)
  update: jest.fn(async () => {}),
  get: jest.fn(async () => undefined),
  refreshList: jest.fn(),
  saveFavorites: jest.fn(async () => {}),
  saveFolderOrder: jest.fn(async () => {}),
  setFavorite: jest.fn(async () => {}),
  setFolderOrder: jest.fn(async () => {}),
  flushAllNow: jest.fn(async () => {}),
  isMirror: jest.fn(() => false),
  entries: new Map(),
};
const mockTemplates: any = {
  get sceneNames() {
    return mockState.sceneTemplates;
  },
  get hiddenNames() {
    return mockState.hidden;
  },
  get loadFailed() {
    return mockState.templatesFailed;
  },
  getFolderTemplate: jest.fn((f: string) => mockState.folderTemplates[f]),
  ensureLoaded: jest.fn(async () => {}),
  reloadIfFailed: jest.fn(async () => {}),
  save: jest.fn(async () => {}),
};
const mockProjectTemplates: any = {
  get: jest.fn((id: string) => (id === 'tpl-1' ? { id, name: '기본 틀' } : undefined)),
  ensureLoaded: jest.fn(async () => {}),
};
// 묶음 3 파트 3-7 — 전역 캐릭터 프리셋(읽혀 있을 때만 싣는다 — load 를 부르면 안 된다)
const mockCharPresets: any = {
  get loaded() {
    return mockState.charLoaded;
  },
  get loadFailed() {
    return mockState.charFailed;
  },
  list: jest.fn(() => mockState.charList),
  load: jest.fn(async () => {}),
};
// 글로벌 사전 세팅(preset_arrange 의 import_global — 읽혀 있을 때만 싣는다, load 를 부르면 안 된다)
const mockStylePresets: any = {
  get loaded() {
    return mockState.styleLoaded;
  },
  get loadFailed() {
    return mockState.styleFailed;
  },
  list: jest.fn(() => mockState.styleList),
  load: jest.fn(async () => {}),
};
const mockLock = jest.fn(async (_name: string) => ({ locked: false, mine: false }));
const mockState: any = {};

jest.mock('..', () => ({
  isMobile: false,
  backend: {
    lookupTag: async () => undefined,
    getConfig: async () => ({}),
    searchTags: async () => [],
    get queryProjectLock() {
      return mockLock;
    },
  },
  gameService: { getOutputs: () => [] },
  taskQueueService: {},
  trashService: { getDeletedScenes: () => [] },
  promptService: {},
  globalPieceService: { library: new Map() },
  workFlowService: {},
  get sessionService() {
    return mockSession;
  },
  get templateService() {
    return mockTemplates;
  },
  get projectTemplateService() {
    return mockProjectTemplates;
  },
  get globalCharacterPresetService() {
    return mockCharPresets;
  },
  get globalPresetService() {
    return mockStylePresets;
  },
}));
jest.mock('../AppService', () => ({ appState: { curSession: undefined, pushMessage: jest.fn() } }));
jest.mock('../appStateRef', () => ({ getAppState: () => ({ pushMessage: () => {} }) }));

import { appState } from '../AppService';
import { projectOpenInOtherWindow, readAgentProjectList } from '../agentProjectListApp';
import { agentRuntimeDeps } from '../agent/agentRuntime';
import { runAgentTool } from '../agent/agentReadTools';
import type { AgentProjectListSnapshot, AgentReadDeps } from '../agent/agentReadTools';
import { PROJECT_LIST_DEF, PROJECT_LIST_LOADING, PROJECT_LIST_UNAVAILABLE } from '../agent/agentProjectList';
import { projectListRevision } from '../agent/agentRevision';
import { AGENT_RESULT_MAX_BYTES, PROJECT_LIST_DEFAULT_LIMIT } from '../agent/agentToolDefs';
import { createActionRegistry, validateActionDef } from '../agent/agentActions';
import { callEndpointAction } from '../agent/agentEndpoint';
import { judge } from '../agent/agentGate';

const RECENT_KEY = 'sdstudio-recent-projects';

function snapshot(over: Partial<AgentProjectListSnapshot> = {}): AgentProjectListSnapshot {
  return {
    listState: 'ready',
    names: ['b', 'a', 'c', 'tpl', 'quick'],
    folderOf: { a: '', b: '작업', c: '작업/하위', tpl: '', quick: null },
    folders: [
      { path: '작업', color: '#ff0000', defaultTemplate: { name: '기본 틀' } },
      { path: '작업/하위' },
      { path: '빈 폴더', defaultTemplate: {} },
    ],
    favorites: ['c'],
    sceneTemplates: ['tpl'],
    hidden: ['tpl', 'quick'],
    templatesUnavailable: false,
    recent: ['c', 'gone', 'a'],
    current: null,
    ...over,
  };
}

/** 도구가 쓰는 칸만 — 열린 프로젝트 없음(getSession 이 undefined) */
function depsOf(snap: AgentProjectListSnapshot | (() => AgentProjectListSnapshot), elsewhere?: (n: string) => Promise<boolean>): AgentReadDeps {
  return {
    getSession: () => undefined,
    projectList: typeof snap === 'function' ? snap : () => snap,
    ...(elsewhere ? { projectOpenElsewhere: elsewhere } : {}),
  } as unknown as AgentReadDeps;
}

const data = (r: any) => {
  expect(r.isError).toBeFalsy();
  return r.structuredContent as any;
};

describe('project_list — 정의와 관문', () => {
  test('read·workspace·확인 없음·none-needed — 등록 검사 통과, 관문은 쓰기 판정 재료 없이 허용', () => {
    expect({ kind: PROJECT_LIST_DEF.kind, scope: PROJECT_LIST_DEF.scope, humanConfirm: PROJECT_LIST_DEF.humanConfirm, recovery: PROJECT_LIST_DEF.recovery }).toEqual({
      kind: 'read',
      scope: 'workspace',
      humanConfirm: false,
      recovery: 'none-needed',
    });
    expect(() => validateActionDef(PROJECT_LIST_DEF as any)).not.toThrow();
    const input = PROJECT_LIST_DEF.parse({});
    for (const mode of ['plan', 'edit-auto', 'auto'] as const) {
      expect(judge(PROJECT_LIST_DEF as any, input, { platform: 'desktop', deps: {} }, mode)).toEqual({ verdict: 'allow' });
    }
  });
});

describe('project_list — 도구', () => {
  beforeEach(() => mockLock.mockClear());

  test('열린 프로젝트가 없어도 동작, 이름순·표시·폴더', async () => {
    const r = data(await runAgentTool('project_list' as any, {}, depsOf(snapshot())));
    expect(r.current).toBeNull();
    expect(r.total).toBe(5);
    expect(r.offset).toBe(0);
    expect(r.nextOffset).toBeNull();
    expect(r.items.map((x: any) => x.name)).toEqual(['a', 'b', 'c', 'quick', 'tpl']);
    expect(r.items.find((x: any) => x.name === 'c')).toEqual({
      name: 'c',
      folder: '작업/하위',
      favorite: true,
      sceneTemplate: false,
      hidden: false,
      openHere: false,
      openInOtherWindow: null,
      recentRank: 0,
    });
    // 없는 이름(gone)은 순위에서 빠진다 — a 는 1
    expect(r.items.find((x: any) => x.name === 'a').recentRank).toBe(1);
    expect(r.items.find((x: any) => x.name === 'b').recentRank).toBeNull();
    // 숨김 씬 템플릿·퀵 생성(숨김만)
    expect(r.items.find((x: any) => x.name === 'tpl')).toMatchObject({ sceneTemplate: true, hidden: true, folder: '' });
    expect(r.items.find((x: any) => x.name === 'quick')).toMatchObject({ sceneTemplate: false, hidden: true, folder: '' });
    // 폴더는 받은 순서(사람 화면 순서) 그대로, 빈 폴더 포함
    expect(r.folders).toEqual([
      { path: '작업', hasDefaultTemplate: true, defaultTemplate: '기본 틀', color: '#ff0000' },
      { path: '작업/하위', hasDefaultTemplate: false },
      { path: '빈 폴더', hasDefaultTemplate: true },
    ]);
    expect(r.listRevision).toMatch(/^r1\.[0-9a-z]+\.[0-9a-z]+$/);
    expect(r.note).toContain('20초');
    expect(r.note).toContain('보이지 않습니다');
    expect(r.note).toContain('휴지통');
    expect(r.note).toContain('이름순');
  });

  test('이 창에 열린 프로젝트 = current·openHere', async () => {
    const r = data(await runAgentTool('project_list' as any, {}, depsOf(snapshot({ current: 'b' }))));
    expect(r.current).toBe('b');
    expect(r.items.filter((x: any) => x.openHere).map((x: any) => x.name)).toEqual(['b']);
  });

  test('쪽 나누기 — offset·limit·nextOffset, 기본 limit', async () => {
    const deps = depsOf(snapshot());
    const p1 = data(await runAgentTool('project_list' as any, { limit: 2 }, deps));
    expect(p1.items.map((x: any) => x.name)).toEqual(['a', 'b']);
    expect(p1.nextOffset).toBe(2);
    const p2 = data(await runAgentTool('project_list' as any, { limit: 2, offset: 2 }, deps));
    expect(p2.items.map((x: any) => x.name)).toEqual(['c', 'quick']);
    expect(p2.nextOffset).toBe(4);
    const p3 = data(await runAgentTool('project_list' as any, { limit: 2, offset: 4 }, deps));
    expect(p3.items.map((x: any) => x.name)).toEqual(['tpl']);
    expect(p3.nextOffset).toBeNull();
    // 쪽이 달라도 지문은 같다
    expect(new Set([p1.listRevision, p2.listRevision, p3.listRevision]).size).toBe(1);
    const many = Array.from({ length: PROJECT_LIST_DEFAULT_LIMIT + 5 }, (_, i) => `p${String(i).padStart(3, '0')}`);
    const big = data(await runAgentTool('project_list' as any, {}, depsOf(snapshot({ names: many, folderOf: {} }))));
    expect(big.items).toHaveLength(PROJECT_LIST_DEFAULT_LIMIT);
    expect(big.nextOffset).toBe(PROJECT_LIST_DEFAULT_LIMIT);
  });

  test('folder·includeSubfolders 거르기 — 빈 글자 = 최상위, 없는 폴더는 오류', async () => {
    const deps = depsOf(snapshot());
    const names = async (args: any) => data(await runAgentTool('project_list' as any, args, deps)).items.map((x: any) => x.name);
    expect(await names({ folder: '작업' })).toEqual(['b']);
    expect(await names({ folder: '작업', includeSubfolders: true })).toEqual(['b', 'c']);
    expect(await names({ folder: '' })).toEqual(['a', 'quick', 'tpl']);
    expect(await names({ folder: '', includeSubfolders: true })).toEqual(['a', 'b', 'c', 'quick', 'tpl']);
    expect(await names({ folder: '빈 폴더' })).toEqual([]);
    // 「작업」 의 접두만 같은 폴더(작업2)는 하위가 아니다
    const prefix = depsOf(
      snapshot({ names: ['x'], folderOf: { x: '작업2' }, folders: [{ path: '작업' }, { path: '작업2' }] }),
    );
    expect(data(await runAgentTool('project_list' as any, { folder: '작업', includeSubfolders: true }, prefix)).items).toEqual([]);
    const r = data(await runAgentTool('project_list' as any, { folder: '작업' }, deps));
    expect(r).toMatchObject({ folder: '작업', includeSubfolders: false, total: 1 });
    // 거르기와 무관하게 지문·폴더 목록은 전체
    const all = data(await runAgentTool('project_list' as any, {}, deps));
    expect(r.listRevision).toBe(all.listRevision);
    expect(r.folders).toEqual(all.folders);
    const missing = await runAgentTool('project_list' as any, { folder: '없는 폴더' }, deps);
    expect(missing.isError).toBe(true);
    expect(missing.content[0].text).toContain('없는 폴더');
  });

  test('listRevision — 이름·폴더 배치·즐겨찾기·폴더 목록·폴더 순서·폴더 색이 바뀌면 달라지고, 최근·숨김·잠금·이 창의 프로젝트는 그대로', async () => {
    const rev = async (snap: AgentProjectListSnapshot, elsewhere?: (n: string) => Promise<boolean>) =>
      data(await runAgentTool('project_list' as any, {}, depsOf(snap, elsewhere))).listRevision;
    const base = await rev(snapshot());
    // 바뀌어야 하는 것
    expect(await rev(snapshot({ names: ['b', 'a', 'c', 'tpl', 'quick', 'd'] }))).not.toBe(base);
    expect(await rev(snapshot({ names: ['b', 'a', 'c', 'tpl', 'quick2'] }))).not.toBe(base);
    expect(await rev(snapshot({ folderOf: { a: '작업', b: '작업', c: '작업/하위', tpl: '', quick: null } }))).not.toBe(base);
    expect(await rev(snapshot({ folders: [...snapshot().folders, { path: '새 폴더' }] }))).not.toBe(base);
    // 폴더 도구가 고치는 값(사람이 그 사이 바꾸면 대조에 걸려야 한다) — 즐겨찾기·폴더 순서·폴더 색
    expect(await rev(snapshot({ favorites: ['a', 'b'] }))).not.toBe(base);
    expect(await rev(snapshot({ folders: [...snapshot().folders].reverse() }))).not.toBe(base);
    expect(await rev(snapshot({ folders: snapshot().folders.map((f) => ({ path: f.path })) }))).not.toBe(base);
    // 그대로여야 하는 것
    expect(await rev(snapshot({ names: ['quick', 'tpl', 'c', 'b', 'a'] }))).toBe(base);
    expect(await rev(snapshot({ favorites: [...snapshot().favorites, '목록에 없는 이름'] }))).toBe(base);
    expect(await rev(snapshot({ recent: ['b'] }))).toBe(base);
    expect(await rev(snapshot({ hidden: [], sceneTemplates: [] }))).toBe(base);
    expect(await rev(snapshot({ current: 'a' }))).toBe(base);
    expect(await rev(snapshot(), async () => true)).toBe(base);
    // 지문 함수 자체 — 프로젝트는 정렬해서, 폴더는 넘겨받은 순서 그대로
    const fx = [{ path: 'x' }, { path: 'y' }];
    expect(projectListRevision([{ name: 'a', folder: '' }, { name: 'b', folder: 'x' }], fx)).toBe(
      projectListRevision([{ name: 'b', folder: 'x' }, { name: 'a', folder: '' }], fx),
    );
    expect(projectListRevision([{ name: 'a', folder: '' }], fx)).not.toBe(projectListRevision([{ name: 'a', folder: '' }], [...fx].reverse()));
    expect(projectListRevision([{ name: 'a', folder: '' }], fx)).not.toBe(
      projectListRevision([{ name: 'a', folder: '', favorite: true }], fx),
    );
  });

  test('잠금 조회는 돌려줄 쪽의 이름에만, 던지면 그 항목만 null 로 계속', async () => {
    const ask = jest.fn(async (n: string) => {
      if (n === 'b') throw new Error('IPC 실패');
      return n === 'a';
    });
    const r = data(await runAgentTool('project_list' as any, { limit: 3 }, depsOf(snapshot(), ask)));
    expect(ask.mock.calls.map((c) => c[0]).sort()).toEqual(['a', 'b', 'c']);
    expect(r.items.map((x: any) => [x.name, x.openInOtherWindow])).toEqual([
      ['a', true],
      ['b', null],
      ['c', false],
    ]);
    ask.mockClear();
    data(await runAgentTool('project_list' as any, { folder: '작업' }, depsOf(snapshot(), ask)));
    expect(ask.mock.calls.map((c) => c[0])).toEqual(['b']);
  });

  test('크기 상한을 넘으면 자르지 않고 limit 을 줄이라는 오류', async () => {
    const long = 'n'.repeat(250);
    const names = Array.from({ length: 300 }, (_, i) => `${long}${i}`);
    const r = await runAgentTool('project_list' as any, { limit: 300 }, depsOf(snapshot({ names, folderOf: {} })));
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain(`${AGENT_RESULT_MAX_BYTES / 1000}KB`);
    expect(r.content[0].text).toContain('limit');
  });

  test('deps 없음·스냅숏이 던짐·아직 처음 읽는 중은 오류, 마지막 훑기 실패·템플릿 못 읽음은 안내를 붙여 돌려줌', async () => {
    const none = await runAgentTool('project_list' as any, {}, { getSession: () => undefined } as unknown as AgentReadDeps);
    expect(none).toEqual({ content: [{ type: 'text', text: PROJECT_LIST_UNAVAILABLE }], isError: true });
    const thrown = await runAgentTool(
      'project_list' as any,
      {},
      depsOf(() => {
        throw new Error('not ready');
      }),
    );
    expect(thrown.isError).toBe(true);
    expect(thrown.content[0].text).toContain('not ready');
    const loading = await runAgentTool('project_list' as any, {}, depsOf(snapshot({ listState: 'loading' })));
    expect(loading).toEqual({ content: [{ type: 'text', text: PROJECT_LIST_LOADING }], isError: true });
    const err = data(await runAgentTool('project_list' as any, {}, depsOf(snapshot({ listState: 'error', templatesUnavailable: true }))));
    expect(err.note).toContain('마지막 목록 훑기가 실패');
    expect(err.note).toContain('템플릿 지정 목록을 읽지 못한');
  });

  test('입력 검증 — 모르는 칸·잘못된 형식은 거부', async () => {
    const deps = depsOf(snapshot());
    for (const args of [{ name: 'a' }, { folder: 3 }, { includeSubfolders: 'yes' }, { limit: 0 }, { limit: 301 }, { offset: -1 }]) {
      const r = await runAgentTool('project_list' as any, args, deps);
      expect({ args, isError: r.isError }).toEqual({ args, isError: true });
    }
    const unknown = await runAgentTool('project_list' as any, { name: 'a' }, deps);
    expect(unknown.content[0].text).toContain('알 수 없는 입력');
  });

  test('characterPresets — 스냅숏 그대로 싣고 listRevision 재료가 아니며, 미로드일 때만 안내', async () => {
    const without = data(await runAgentTool('project_list' as any, {}, depsOf(snapshot())));
    expect(without.characterPresets).toEqual([]);
    expect(without.characterPresetsLoaded).toBe(false);
    const loaded = data(
      await runAgentTool('project_list' as any, {}, depsOf(snapshot({ characterPresets: [{ id: 'c1', name: '갑', folder: '팀' }], characterPresetsLoaded: true }))),
    );
    expect(loaded.characterPresets).toEqual([{ id: 'c1', name: '갑', folder: '팀' }]);
    expect(loaded.characterPresetsLoaded).toBe(true);
    expect(loaded.listRevision).toBe(without.listRevision);
    expect(String(loaded.note ?? '')).not.toContain('캐릭터');
    const notLoaded = data(await runAgentTool('project_list' as any, {}, depsOf(snapshot({ characterPresets: [], characterPresetsLoaded: false }))));
    expect(notLoaded.note).toContain('캐릭터');
    expect(notLoaded.listRevision).toBe(without.listRevision);
  });

  test('stylePresets — 스냅숏 그대로(id·이름만) 싣고 listRevision 재료가 아니며, 미로드일 때만 안내. 휴지통 갈래에는 없다', async () => {
    const without = data(await runAgentTool('project_list' as any, {}, depsOf(snapshot())));
    expect(without.stylePresets).toEqual([]);
    expect(without.stylePresetsLoaded).toBe(false);
    const loaded = data(
      await runAgentTool('project_list' as any, {}, depsOf(snapshot({ stylePresets: [{ id: 's1', name: '수채화' }], stylePresetsLoaded: true }))),
    );
    expect(loaded.stylePresets).toEqual([{ id: 's1', name: '수채화' }]);
    expect(loaded.stylePresetsLoaded).toBe(true);
    expect(loaded.listRevision).toBe(without.listRevision);
    expect(String(loaded.note ?? '')).not.toContain('글로벌 사전 세팅');
    const notLoaded = data(await runAgentTool('project_list' as any, {}, depsOf(snapshot({ stylePresets: [], stylePresetsLoaded: false }))));
    expect(notLoaded.note).toContain('글로벌 사전 세팅');
    expect(notLoaded.note).toContain('import_global');
    const bin = data(
      await runAgentTool('project_list' as any, { trash: true }, { ...depsOf(snapshot({ stylePresetsLoaded: true })), projectBin: async () => [] } as any),
    );
    expect(bin.stylePresets).toBeUndefined();
  });

  test('계획 모드에서도 그대로 읽는다(읽기는 권한 모드와 무관)', async () => {
    const reg = createActionRegistry([PROJECT_LIST_DEF as any]);
    const r = await callEndpointAction(reg, 'project_list', {}, { platform: 'desktop', deps: depsOf(snapshot()) }, 'plan');
    expect(data(r).total).toBe(5);
  });
});

describe('앱 쪽 스냅숏(models/agentProjectListApp.ts)', () => {
  beforeEach(() => {
    Object.assign(mockState, {
      names: ['p1', 'p2', 'tpl'],
      folderMap: { p1: '폴더', p2: null, tpl: undefined, stale: '폴더' },
      folders: ['폴더', '빈 폴더'],
      colors: { 폴더: '#00ff00' },
      favorites: ['p2'],
      listState: 'ready',
      sceneTemplates: ['tpl'],
      hidden: ['tpl'],
      templatesFailed: false,
      folderTemplates: { 폴더: { templateId: 'tpl-1' }, '빈 폴더': { templateId: 'gone' } },
      charLoaded: false,
      charFailed: false,
      charList: [],
      styleLoaded: false,
      styleFailed: false,
      styleList: [],
    });
    (appState as any).curSession = { name: 'p1' };
    localStorage.setItem(RECENT_KEY, JSON.stringify(['p2', 'p1']));
    jest.clearAllMocks();
  });

  test('메모리 값만 모은 사본 — 재스캔·로드·지연 로드·저장·변경을 부르지 않는다', () => {
    const snap = readAgentProjectList();
    expect(snap).toEqual({
      listState: 'ready',
      names: ['p1', 'p2', 'tpl'],
      folderOf: { p1: '폴더', p2: '', tpl: '' },
      folders: [
        { path: '폴더', color: '#00ff00', defaultTemplate: { name: '기본 틀' } },
        { path: '빈 폴더', defaultTemplate: {} },
      ],
      favorites: ['p2'],
      sceneTemplates: ['tpl'],
      hidden: ['tpl'],
      templatesUnavailable: false,
      recent: ['p2', 'p1'],
      current: 'p1',
      // 프로젝트 템플릿은 이미 읽혀 있을 때만(여기서는 loaded 가 아님 — ensureLoaded 를 부르지 않는다)
      projectTemplates: [],
      projectTemplatesLoaded: false,
      // 전역 캐릭터 프리셋도 이미 읽혀 있을 때만(load 를 부르지 않는다)
      characterPresets: [],
      characterPresetsLoaded: false,
      // 글로벌 사전 세팅도 이미 읽혀 있을 때만(load 를 부르지 않는다)
      stylePresets: [],
      stylePresetsLoaded: false,
    });
    // 서비스의 배열을 그대로 넘기지 않는다
    expect(snap.names).not.toBe(mockState.names);
    for (const fn of [
      mockSession.update,
      mockSession.get,
      mockSession.refreshList,
      mockSession.saveFavorites,
      mockSession.saveFolderOrder,
      mockSession.setFavorite,
      mockSession.setFolderOrder,
      mockSession.flushAllNow,
      mockTemplates.ensureLoaded,
      mockTemplates.reloadIfFailed,
      mockTemplates.save,
      mockProjectTemplates.ensureLoaded,
      mockCharPresets.load,
      mockStylePresets.load,
      mockLock,
    ]) {
      expect(fn).not.toHaveBeenCalled();
    }
    expect(mockSession.list).toHaveBeenCalled();
    expect(mockSession.getOrderedFolders).toHaveBeenCalled();
  });

  test('전역 캐릭터 프리셋 — 읽혀 있을 때만 id·이름·폴더를 싣고, 읽기 실패·읽다 던짐은 빈 목록 + 미로드(load 는 부르지 않음)', () => {
    mockState.charLoaded = true;
    mockState.charList = [{ id: 'c1', name: '갑', folder: '팀' }, { id: 'c2', name: '을', folder: '', prompt: '비밀 내용' }, { id: 3, name: '깨짐' }];
    expect(readAgentProjectList()).toMatchObject({
      characterPresets: [{ id: 'c1', name: '갑', folder: '팀' }, { id: 'c2', name: '을' }],
      characterPresetsLoaded: true,
    });
    // 내용(prompt 등)은 싣지 않는다
    expect(JSON.stringify(readAgentProjectList().characterPresets)).not.toContain('비밀');
    mockState.charFailed = true;
    expect(readAgentProjectList()).toMatchObject({ characterPresets: [], characterPresetsLoaded: false });
    mockState.charFailed = false;
    mockCharPresets.list.mockImplementationOnce(() => {
      throw new Error('boom');
    });
    expect(readAgentProjectList()).toMatchObject({ characterPresets: [], characterPresetsLoaded: false });
    expect(mockCharPresets.load).not.toHaveBeenCalled();
  });

  test('글로벌 사전 세팅 — 읽혀 있을 때만 id·이름을 싣고(내용·원본 작업 종류는 싣지 않음), 읽기 실패·읽다 던짐은 빈 목록 + 미로드(load 는 부르지 않음)', () => {
    mockState.styleLoaded = true;
    mockState.styleList = [
      { id: 's1', name: '수채화', workflowType: 'SDImageGen', preset: { frontPrompt: '비밀 내용' } },
      { id: 2, name: '깨짐' },
    ];
    expect(readAgentProjectList()).toMatchObject({ stylePresets: [{ id: 's1', name: '수채화' }], stylePresetsLoaded: true });
    expect(JSON.stringify(readAgentProjectList().stylePresets)).not.toMatch(/비밀|SDImageGen/);
    mockState.styleFailed = true;
    expect(readAgentProjectList()).toMatchObject({ stylePresets: [], stylePresetsLoaded: false });
    mockState.styleFailed = false;
    mockStylePresets.list.mockImplementationOnce(() => {
      throw new Error('boom');
    });
    expect(readAgentProjectList()).toMatchObject({ stylePresets: [], stylePresetsLoaded: false });
    expect(mockStylePresets.load).not.toHaveBeenCalled();
  });

  test('목록 상태·템플릿 못 읽음·열린 프로젝트 없음', () => {
    mockState.listState = 'loading';
    mockState.templatesFailed = true;
    (appState as any).curSession = undefined;
    const snap = readAgentProjectList();
    expect(snap).toMatchObject({ listState: 'loading', templatesUnavailable: true, current: null });
    mockState.listState = 'error';
    expect(readAgentProjectList().listState).toBe('error');
  });

  test('다른 창 잠금 = locked && !mine, 조회 실패는 그대로 던진다(도구가 null 로)', async () => {
    mockLock.mockResolvedValueOnce({ locked: true, mine: false });
    expect(await projectOpenInOtherWindow('p1')).toBe(true);
    mockLock.mockResolvedValueOnce({ locked: true, mine: true });
    expect(await projectOpenInOtherWindow('p1')).toBe(false);
    mockLock.mockResolvedValueOnce({ locked: false, mine: false });
    expect(await projectOpenInOtherWindow('p1')).toBe(false);
    mockLock.mockRejectedValueOnce(new Error('ipc'));
    await expect(projectOpenInOtherWindow('p1')).rejects.toThrow('ipc');
  });

  test('실제 배선(agentRuntimeDeps) — 이 두 함수를 넣고, 도구까지 이어진다(잠금 조회는 쪽의 이름에만)', async () => {
    const deps = agentRuntimeDeps();
    expect(deps.projectList).toBe(readAgentProjectList);
    expect(deps.projectOpenElsewhere).toBe(projectOpenInOtherWindow);
    mockLock.mockImplementation(async (n: string) => ({ locked: n === 'p2', mine: false }));
    const r = data(await runAgentTool('project_list' as any, { limit: 2 }, deps));
    expect(r.current).toBe('p1');
    expect(r.items.map((x: any) => [x.name, x.folder, x.openHere, x.openInOtherWindow, x.recentRank])).toEqual([
      ['p1', '폴더', true, false, 1],
      ['p2', '', false, true, 0],
    ]);
    expect(mockLock.mock.calls.map((c) => c[0]).sort()).toEqual(['p1', 'p2']);
    expect(mockSession.update).not.toHaveBeenCalled();
    expect(mockSession.get).not.toHaveBeenCalled();
    mockLock.mockReset();
    mockLock.mockImplementation(async () => ({ locked: false, mine: false }));
  });
});
