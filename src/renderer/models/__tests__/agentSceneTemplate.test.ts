// AI 에이전트 묶음 3 파트 3-8 — 씬 템플릿 만들기(project_create 의 sceneTemplate: true)와 앱 쪽 씬 가져오기(scene_manage 의 add_from 재료).
//   · 앱 쪽(models/agentSceneTemplateApp.ts): 서비스 모킹으로 쓰기 가능 확인 → (원본 확인·잠금·얕은 내보내기) → 재스캔 → 동기 검사 → 서비스 시작
//     → 화면 없는 지정 순서, 쓰기 불가·이름 충돌(대소문자)·원본 거부 때 서비스를 부르지 않음, 지정 실패를 결과에, 열지 않음
//   · 가져오기(loadSceneImportForAgent): 씬 템플릿·보이는 일반 프로젝트, 없는 이름·내부용 숨김·씬 템플릿의 변형 씬·열린 프로젝트 자신 거부·목록 못 읽음·
//     불러오기 실패·씬 없음·읽지 못한 씬 수, 변형 씬 첨부 복사(사람의 씬 복사와 같은 copySceneAttachments — 이 프로젝트에 있는 파일은 그대로)
//   · 정의(순수 agent/agentProjectCreate.ts): 인자 조합, 원본이 씬 템플릿일 때의 규칙, 미리보기 = 실행기 부르지 않음, 지정 실패 = 성공 결과에 사실대로

const mockLog: string[] = [];
const mockState: any = {};

const mockSession: any = {
  list: jest.fn(() => mockState.names),
  update: jest.fn(async () => {
    mockLog.push('update');
    if (mockState.updateThrows) throw new Error('scan fail');
    if (mockState.afterScan) mockState.afterScan();
  }),
  add: jest.fn((name: string) => {
    mockLog.push(`add:${name}`);
    if (mockState.createThrows) return Promise.reject(new Error('disk full'));
    mockState.names = [...mockState.names, name];
    return Promise.resolve();
  }),
  exportSessionShallow: jest.fn(async (s: any) => {
    mockLog.push(`export:${s.name}`);
    mockState.exportSource = s;
    return { name: s.name, shallow: true };
  }),
  importSessionShallow: jest.fn((json: any, name: string) => {
    mockLog.push(`import:${json.name}:${name}`);
    if (mockState.createThrows) return Promise.reject(new Error('copy fail'));
    mockState.names = [...mockState.names, name];
    return Promise.resolve();
  }),
  getFolderOf: jest.fn((name: string) => mockState.folderMap[name] ?? null),
  getOrderedFolders: jest.fn(() => []),
  get: jest.fn(async (name: string) => {
    mockLog.push(`get:${name}`);
    if (mockState.getResult !== undefined) return mockState.getResult;
    return mockState.sessions?.[name] ?? { name };
  }),
  evict: jest.fn(),
  entries: new Map<string, { state: string }>(),
};
const mockBackend: any = {
  lookupTag: async () => undefined,
  getConfig: async () => ({}),
  searchTags: async () => [],
  existFile: jest.fn(async (p: string) => (mockState.files ?? []).includes(p)),
  copyFile: jest.fn(async (src: string, dst: string) => {
    mockLog.push(`copy:${src}->${dst}`);
    mockState.files = [...(mockState.files ?? []), dst];
  }),
  queryProjectLock: jest.fn(async (name: string) => {
    mockLog.push(`query:${name}`);
    if (mockState.lockThrows) throw new Error('ipc');
    return (mockState.locks ?? {})[name] ?? { locked: false, mine: false };
  }),
};
const mockTemplates: any = {
  loaded: true,
  loadFailed: false,
  ensureLoaded: jest.fn(async () => {}),
  isSceneTemplate: jest.fn((n: string) => (mockState.sceneTemplates ?? []).includes(n)),
  isHiddenProject: jest.fn((n: string) => (mockState.hidden ?? []).includes(n)),
  listSceneTemplates: jest.fn(() => mockState.sceneTemplates ?? []),
  confirmWritable: jest.fn(async () => {
    mockLog.push('confirmWritable');
    return mockState.writable !== false;
  }),
  designateSceneTemplate: jest.fn(async (name: string) => {
    mockLog.push(`designate:${name}`);
    if (mockState.designateThrows) throw new Error('save fail');
    return mockState.designateResult !== false;
  }),
};
const mockProjectTemplates: any = { loaded: true, loadFailed: false, ensureLoaded: jest.fn(async () => {}) };
const mockDirs = new Map<string, string>();

jest.mock('..', () => ({
  isMobile: false,
  get backend() {
    return mockBackend;
  },
  gameService: { getOutputs: () => [] },
  imageService: {
    getVibeImagePath: (s: any, n: string) => `${s.name}/vibes/${n}`,
    getEncodedVibeImagePath: (s: any, n: string, info: number) => `${s.name}/vibes/encoded/${n}&${info}`,
    getReferenceImagePath: (s: any, n: string) => `${s.name}/references/${n}`,
  },
  taskQueueService: { isRunning: () => false, isEmpty: () => true },
  trashService: { getDeletedScenes: () => [] },
  promptService: {},
  globalPieceService: { library: new Map() },
  globalCharacterPresetService: { loaded: true },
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
}));
jest.mock('../AppService', () => ({
  appState: { curSession: undefined, dialogs: [], pushMessage: jest.fn() },
}));
jest.mock('../storageLayout', () => ({
  ...jest.requireActual('../storageLayout'),
  physicalDirOf: (name: string) => mockDirs.get(name),
}));
// 씬 하나 복사 — 이름이 bad 로 시작하면 역직렬화 실패(사람 경로도 건너뜀)로 흉내
jest.mock('../sceneTemplateCopy', () => ({
  sceneCopyForTemplateImport: jest.fn((src: any) => (String(src.name).startsWith('bad') ? undefined : { ...src, copied: true })),
}));

import { appState } from '../AppService';
import { resetAgentProjectCreateForTest } from '../agentProjectCreateApp';
import { loadSceneImportForAgent, makeSceneTemplateForAgent } from '../agentSceneTemplateApp';
import { PROJECT_CREATE_DEF, PROJECT_CREATE_DESCRIPTION, sceneTemplateCreateLabel } from '../agent/agentProjectCreate';
import type { AgentProjectMakeOutcome } from '../agent/agentProjectCreate';
import { sourceRefusalText } from '../agent/agentSceneArrange';
import { createActionRegistry } from '../agent/agentActions';
import type { ActionContext, AgentWriteReadiness } from '../agent/agentActions';
import { callEndpointAction } from '../agent/agentEndpoint';
import type { AgentProjectListSnapshot, AgentReadDeps, AgentSessionView } from '../agent/agentReadTools';
import type { AgentWorkspaceAppliedActivity, AgentWriteOps } from '../agent/agentWriteShared';

function resetApp() {
  mockLog.length = 0;
  Object.keys(mockState).forEach((k) => delete mockState[k]);
  Object.assign(mockState, { names: ['A', 'B'], folderMap: { A: '폴더' } as Record<string, string | null> });
  mockSession.entries = new Map();
  mockDirs.clear();
  mockTemplates.loaded = true;
  mockTemplates.loadFailed = false;
  (appState as any).curSession = undefined;
  resetAgentProjectCreateForTest();
  jest.clearAllMocks();
}

describe('앱 쪽 — 씬 템플릿 만들기(makeSceneTemplateForAgent)', () => {
  beforeEach(resetApp);

  test('빈 씬 템플릿: 쓰기 가능 확인 → 재스캔 → add → 지정, 폴더 없음·열지 않음·안내 없음', async () => {
    const out = await makeSceneTemplateForAgent({ name: 'T1' });
    expect(out).toEqual({ ok: true, changed: true, name: 'T1', folder: '', designated: true });
    expect(mockLog).toEqual(['confirmWritable', 'update', 'add:T1', 'designate:T1']);
    expect(appState.curSession).toBeUndefined();
    expect(mockSession.evict).not.toHaveBeenCalled();
    expect((appState as any).pushMessage).not.toHaveBeenCalled();
  });

  test('원본 있음: 잠금 확인 → get(evict 없음) → 얕은 내보내기 → 재스캔 → 얕은 불러오기(제안 이름) → 지정. 원본 폴더로 옮기지 않음', async () => {
    const out = await makeSceneTemplateForAgent({ source: 'A' });
    expect(out).toEqual({ ok: true, changed: true, name: 'A 복사본', folder: '', designated: true });
    expect(mockLog).toEqual(['confirmWritable', 'query:A', 'get:A', 'export:A', 'update', 'import:A:A 복사본', 'designate:A 복사본']);
    expect(mockSession.evict).not.toHaveBeenCalled();
  });

  test('원본이 이 창에 열린 프로젝트면 그 객체 그대로 내보낸다(get 하지 않음), 지정 이름도 잠금 확인', async () => {
    const open = { name: 'B', unsaved: true };
    (appState as any).curSession = open;
    const out = await makeSceneTemplateForAgent({ source: 'B', name: 'BT' });
    expect(out).toMatchObject({ ok: true, name: 'BT', designated: true });
    expect(mockSession.get).not.toHaveBeenCalled();
    expect(mockState.exportSource).toBe(open);
    expect(mockLog).toContain('query:BT');
    expect(appState.curSession).toBe(open);
  });

  test('원본이 씬 템플릿이면 허용(관리 창 「복제」와 같음), 퀵 생성 숨김은 internal·없음·바쁨·다른 창·잠금 모름은 거부', async () => {
    mockState.names = ['A', 'tpl', 'quick'];
    mockState.hidden = ['tpl', 'quick'];
    mockState.sceneTemplates = ['tpl'];
    expect(await makeSceneTemplateForAgent({ source: 'tpl' })).toMatchObject({ ok: true, name: 'tpl 복사본' });
    mockLog.length = 0;
    expect(await makeSceneTemplateForAgent({ source: 'quick' })).toMatchObject({ refusal: 'internal' });
    expect(await makeSceneTemplateForAgent({ source: 'none' })).toMatchObject({ refusal: 'not-found' });
    mockSession.entries.set('A', { state: 'busy' });
    expect(await makeSceneTemplateForAgent({ source: 'A' })).toMatchObject({ refusal: 'busy' });
    mockSession.entries = new Map();
    mockState.locks = { A: { locked: true, mine: false } };
    expect(await makeSceneTemplateForAgent({ source: 'A' })).toMatchObject({ refusal: 'other-window' });
    mockState.locks = {};
    mockState.lockThrows = true;
    expect(await makeSceneTemplateForAgent({ source: 'A' })).toMatchObject({ refusal: 'lock-unknown' });
    expect(mockLog.filter((l) => l.startsWith('import') || l.startsWith('add') || l.startsWith('designate'))).toEqual([]);
  });

  test('씬 템플릿 목록이 안 읽힘(조용한 판정)·쓰기 가능 확인 실패면 만들지 않는다 — 조용한 판정에서 막히면 사람 쪽 확인도 부르지 않음', async () => {
    mockTemplates.loaded = false;
    expect(await makeSceneTemplateForAgent({ name: 'T1' })).toMatchObject({ ok: false, refusal: 'not-writable' });
    expect(mockTemplates.confirmWritable).not.toHaveBeenCalled();
    mockTemplates.loaded = true;
    mockTemplates.loadFailed = true;
    expect(await makeSceneTemplateForAgent({ name: 'T1' })).toMatchObject({ refusal: 'not-writable' });
    mockTemplates.loadFailed = false;
    mockState.writable = false;
    expect(await makeSceneTemplateForAgent({ name: 'T1' })).toMatchObject({ refusal: 'not-writable' });
    expect(mockSession.update).not.toHaveBeenCalled();
    expect(mockSession.add).not.toHaveBeenCalled();
  });

  test('재스캔에서 같은 이름(대소문자만 달라도)·등록된 물리 폴더가 생기면 서비스를 부르지 않는다, 제안 이름은 재스캔 뒤 다시 정함', async () => {
    mockState.afterScan = () => (mockState.names = [...mockState.names, 't1']);
    expect(await makeSceneTemplateForAgent({ name: 'T1' })).toMatchObject({ refusal: 'exists', detail: 't1' });
    resetApp();
    mockState.afterScan = () => mockDirs.set('T2', 'T2__x');
    expect(await makeSceneTemplateForAgent({ name: 'T2' })).toMatchObject({ refusal: 'registered' });
    resetApp();
    mockState.afterScan = () => (mockState.names = [...mockState.names, 'a 복사본']);
    expect(await makeSceneTemplateForAgent({ source: 'A' })).toMatchObject({ ok: true, name: 'A 복사본 (2)' });
    expect(mockSession.add).not.toHaveBeenCalled();
  });

  test('지정 실패(false·던짐)면 만든 것은 남기고 designated false로 사실대로', async () => {
    mockState.designateResult = false;
    expect(await makeSceneTemplateForAgent({ name: 'T1' })).toEqual({ ok: true, changed: true, name: 'T1', folder: '', designated: false });
    mockState.designateThrows = true;
    expect(await makeSceneTemplateForAgent({ name: 'T2' })).toEqual({
      ok: true,
      changed: true,
      name: 'T2',
      folder: '',
      designated: false,
      designateError: 'save fail',
    });
    expect(mockSession.evict).not.toHaveBeenCalled();
  });

  test('서비스가 던지면 실패 결과 — 지정하지 않음, 동시에 두 번이면 두 번째는 거부(만들기·복제와 공용 표시)', async () => {
    mockState.createThrows = true;
    expect(await makeSceneTemplateForAgent({ source: 'A' })).toEqual({ ok: false, changed: false, refusal: 'create-failed', detail: 'copy fail' });
    expect(mockTemplates.designateSceneTemplate).not.toHaveBeenCalled();
    mockState.createThrows = false;
    const first = makeSceneTemplateForAgent({ name: 'T1' });
    expect(await makeSceneTemplateForAgent({ name: 'T2' })).toMatchObject({ refusal: 'in-progress' });
    expect(await first).toMatchObject({ ok: true, name: 'T1' });
  });
});

describe('앱 쪽 — 씬 가져오기 재료(loadSceneImportForAgent)', () => {
  beforeEach(resetApp);
  const cur = (name: string) => ({ name }) as unknown as AgentSessionView;
  const tplSession = (scenes: { name: string }[]) => ({ name: 'tpl', getScenes: (t: string) => (t === 'scene' ? scenes : [{ name: 'V' }]) });

  test('지정된 씬 템플릿의 생성 씬(템플릿 순서)과 사본 만들기, 읽지 못한 씬은 빼고 수만, 생성 씬엔 첨부 복사 없음', async () => {
    mockState.sceneTemplates = ['tpl'];
    mockState.names = ['A', 'B', 'tpl'];
    mockState.hidden = ['tpl'];
    mockState.sessions = { tpl: tplSession([{ name: 'X' }, { name: 'bad1' }, { name: 'Y' }]) };
    const r = await loadSceneImportForAgent('tpl', 'scene', cur('P'));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect([r.project, r.fromTemplate, r.copyAttachments]).toEqual(['tpl', true, undefined]);
    expect(r.scenes.map((s) => s.name)).toEqual(['X', 'Y']);
    expect(r.unreadable).toBe(1);
    const a = r.scenes[0].make();
    const b = r.scenes[0].make();
    expect(a).toEqual({ name: 'X', copied: true });
    expect(a).not.toBe(b);
    expect(mockSession.evict).not.toHaveBeenCalled();
  });

  test('보이는 일반 프로젝트도 원본 — 생성 씬·변형 씬', async () => {
    mockState.sessions = { A: { name: 'A', getScenes: (t: string) => (t === 'scene' ? [{ name: 'G' }] : [{ name: 'V', type: 'inpaint', preset: {} }]) } };
    const g = await loadSceneImportForAgent('A', 'scene', cur('P'));
    expect(g).toMatchObject({ ok: true, project: 'A', fromTemplate: false, unreadable: 0 });
    if (g.ok) expect(g.scenes.map((s) => s.name)).toEqual(['G']);
    const v = await loadSceneImportForAgent('A', 'inpaint', cur('P'));
    expect(v).toMatchObject({ ok: true, project: 'A', fromTemplate: false });
    if (v.ok) {
      expect(v.scenes.map((s) => s.name)).toEqual(['V']);
      expect(typeof v.copyAttachments).toBe('function');
    }
  });

  test('거부 — 없는 이름·내부용 숨김·씬 템플릿의 변형 씬·열린 프로젝트 자신·목록 못 읽음·불러오기 실패·씬 없음(전부 읽지 못함 포함)', async () => {
    mockState.sceneTemplates = ['tpl', 'P'];
    mockState.names = ['A', 'B', 'tpl', 'P', 'quick'];
    mockState.hidden = ['tpl', 'P', 'quick'];
    expect(await loadSceneImportForAgent('nope', 'scene', cur('P'))).toEqual({ ok: false, refusal: 'not-found' });
    expect(await loadSceneImportForAgent('quick', 'scene', cur('P'))).toEqual({ ok: false, refusal: 'internal' });
    expect(await loadSceneImportForAgent('tpl', 'inpaint', cur('P'))).toEqual({ ok: false, refusal: 'template-inpaint' });
    expect(await loadSceneImportForAgent('P', 'scene', cur('P'))).toEqual({ ok: false, refusal: 'self' });
    mockState.getResult = null;
    expect(await loadSceneImportForAgent('tpl', 'scene', cur('P'))).toEqual({ ok: false, refusal: 'load-failed' });
    delete mockState.getResult;
    mockState.sessions = { tpl: tplSession([]), A: { name: 'A', getScenes: () => [] } };
    expect(await loadSceneImportForAgent('tpl', 'scene', cur('P'))).toEqual({ ok: false, refusal: 'empty' });
    expect(await loadSceneImportForAgent('A', 'inpaint', cur('P'))).toEqual({ ok: false, refusal: 'empty' });
    mockState.sessions = { tpl: tplSession([{ name: 'bad' }]) };
    expect(await loadSceneImportForAgent('tpl', 'scene', cur('P'))).toMatchObject({ ok: false, refusal: 'empty', detail: '읽지 못한 씬 1개' });
    mockTemplates.loadFailed = true;
    expect(await loadSceneImportForAgent('A', 'scene', cur('P'))).toEqual({ ok: false, refusal: 'unavailable' });
    expect(sourceRefusalText({ ok: false, refusal: 'internal' })).toContain('내부용');
    expect(sourceRefusalText({ ok: false, refusal: 'template-inpaint' })).toContain('변형 씬');
  });

  test('다른 창에 열린 원본(씬 템플릿·일반 프로젝트)은 불러오지 않는다(get을 부르지 않음), 잠금을 모르면 불러오기 실패로', async () => {
    mockState.sceneTemplates = ['tpl'];
    mockState.names = ['A', 'B', 'tpl'];
    mockState.sessions = { tpl: tplSession([{ name: 'X' }]) };
    mockState.locks = { tpl: { locked: true, mine: false }, A: { locked: true, mine: false } };
    mockSession.get.mockClear();
    expect(await loadSceneImportForAgent('tpl', 'scene', cur('P'))).toEqual({ ok: false, refusal: 'other-window' });
    expect(await loadSceneImportForAgent('A', 'scene', cur('P'))).toEqual({ ok: false, refusal: 'other-window' });
    expect(mockSession.get).not.toHaveBeenCalled();
    // 이 창이 쥔 잠금이면 불러온다
    mockState.locks = { tpl: { locked: true, mine: true } };
    expect((await loadSceneImportForAgent('tpl', 'scene', cur('P'))).ok).toBe(true);
    mockState.locks = {};
    mockState.lockThrows = true;
    expect(await loadSceneImportForAgent('tpl', 'scene', cur('P'))).toMatchObject({ ok: false, refusal: 'load-failed' });
    expect(sourceRefusalText({ ok: false, refusal: 'other-window' })).toContain('다른 SDStudio 창');
  });

  test('변형 씬 첨부 복사 — 사람의 씬 복사와 같은 함수: 원본 이미지·마스크·바이브·레퍼런스를 같은 이름으로, 이 프로젝트에 있는 파일은 그대로, 원본에 없는 파일은 missing', async () => {
    const preset = {
      image: 'img.png',
      mask: 'mask.png',
      vibes: [{ path: 'vibe.png', info: 0.5 }],
      characterReferences: [{ path: 'ref.png' }],
    };
    mockState.sessions = {
      A: { name: 'A', getScenes: (t: string) => (t === 'inpaint' ? [{ name: 'V', type: 'inpaint', preset }, { name: 'W', type: 'inpaint', preset: { image: 'w.png' } }] : []) },
    };
    // 원본에 있는 파일: img·mask·vibe·ref·인코딩 캐시, 이 프로젝트(P)에 이미 있는 파일: mask
    mockState.files = ['A/vibes/img.png', 'A/vibes/mask.png', 'A/vibes/vibe.png', 'A/references/ref.png', 'A/vibes/encoded/vibe.png&0.5', 'P/vibes/mask.png'];
    const r = await loadSceneImportForAgent('A', 'inpaint', cur('P'));
    expect(r.ok).toBe(true);
    if (!r.ok || !r.copyAttachments) return;
    // 불러오기만으로는 아무것도 복사하지 않음
    expect(mockLog.filter((l) => l.startsWith('copy:'))).toEqual([]);
    const stats = await r.copyAttachments(['V']);
    expect(stats).toEqual({ copied: 3, skipped: 1, missing: 0 });
    expect(mockLog.filter((l) => l.startsWith('copy:')).sort()).toEqual(
      [
        'copy:A/vibes/img.png->P/vibes/img.png',
        'copy:A/vibes/vibe.png->P/vibes/vibe.png',
        'copy:A/references/ref.png->P/references/ref.png',
        'copy:A/vibes/encoded/vibe.png&0.5->P/vibes/encoded/vibe.png&0.5',
      ].sort(),
    );
    // W 의 원본 이미지는 원본에 없음 → missing(씬은 그대로 가져옴 — 사람 경로와 같음)
    expect(await r.copyAttachments(['W'])).toEqual({ copied: 0, skipped: 0, missing: 1 });
  });
});

// ── 정의(순수) ──

const okWrite: AgentWriteReadiness = { projectOpen: false, readOnlyMirror: false, lockMine: false, resourceBusy: false, editingScenes: [] };

function snapOf(over: Partial<AgentProjectListSnapshot> = {}): AgentProjectListSnapshot {
  return {
    listState: 'ready',
    names: ['A', 'B', 'tpl', 'quick'],
    folderOf: { A: '폴더', B: '', tpl: '', quick: '' },
    folders: [{ path: '폴더' }],
    favorites: [],
    sceneTemplates: ['tpl'],
    hidden: ['tpl', 'quick'],
    templatesUnavailable: false,
    recent: [],
    current: null,
    projectTemplates: [],
    projectTemplatesLoaded: true,
    ...over,
  };
}

function pureHarness(opts: { outcome?: AgentProjectMakeOutcome; elsewhere?: boolean } = {}) {
  const calls: any[] = [];
  const recorded: AgentWorkspaceAppliedActivity[] = [];
  const state = { snap: snapOf() };
  const writer = {
    resourceBusyNow: () => false,
    isWindowHidden: () => false,
    flushHiddenWindow: async () => {},
    recordApplied: () => {},
    recordWorkspaceApplied: (rec: AgentWorkspaceAppliedActivity) => recorded.push(rec),
    projectBusyByName: () => false,
    projectTemplatesFor: jest.fn(async () => ({ loaded: true, templates: [] })),
    createProject: jest.fn(async (req: any) => {
      calls.push(['create', req]);
      return { ok: true, changed: true, name: req.name, folder: req.folder };
    }),
    duplicateProjectShallow: jest.fn(async (req: any) => {
      calls.push(['duplicate', req]);
      return { ok: true, changed: true, name: req.name ?? `${req.source} 복사본`, folder: '' };
    }),
    makeSceneTemplate: jest.fn(async (req: any) => {
      calls.push(['sceneTemplate', req]);
      return opts.outcome ?? { ok: true, changed: true, name: req.name ?? `${req.source} 복사본`, folder: '', designated: true };
    }),
  } as unknown as AgentWriteOps;
  const deps = {
    getSession: () => undefined,
    projectList: () => state.snap,
    projectOpenElsewhere: async () => opts.elsewhere === true,
    writer,
  } as unknown as AgentReadDeps;
  const ctx: ActionContext<AgentReadDeps> = { platform: 'desktop', deps, write: okWrite, connection: 'mcp' };
  const reg = createActionRegistry<AgentReadDeps>([PROJECT_CREATE_DEF as any]);
  const call = (args: unknown, mode: 'plan' | 'edit-auto' | 'auto') => callEndpointAction(reg, 'project_create', args, ctx, mode);
  return { calls, recorded, state, call };
}

const data = (r: any) => r.structuredContent ?? JSON.parse(r.content[0].text);

describe('project_create의 sceneTemplate — 정의', () => {
  test('설명 글자 수 ≤ 600(2026-12-12 — 씬 템플릿으로 새 프로젝트를 채우는 길을 적으면서 공통 상한으로), 스키마에 sceneTemplate(boolean)', () => {
    expect(PROJECT_CREATE_DESCRIPTION.length).toBeLessThanOrEqual(600);
    expect(PROJECT_CREATE_DESCRIPTION).toContain('scene_manage의 add_from');
    expect((PROJECT_CREATE_DEF.inputSchema as any).properties.sceneTemplate).toEqual({ type: 'boolean' });
  });

  test('인자 조합 — folder·template·includeImages: true 동시, 원본 없이 name 없음, 원본 없이 includeImages: false, 잘못된 형은 입력 오류', async () => {
    const h = pureHarness();
    const cases: [unknown, RegExp][] = [
      [{ sceneTemplate: true, name: 'T', folder: '폴더' }, /sceneTemplate과 folder/],
      [{ sceneTemplate: true, source: 'A', folder: '' }, /sceneTemplate과 folder/],
      [{ sceneTemplate: true, name: 'T', template: 't1' }, /sceneTemplate과 template/],
      [{ sceneTemplate: true, source: 'A', includeImages: true }, /includeImages: true/],
      [{ sceneTemplate: true, name: 'T', includeImages: false }, /includeImages는 source/],
      [{ sceneTemplate: true }, /빈 씬 템플릿은 name이 필요/],
      [{ sceneTemplate: 'yes', name: 'T' }, /sceneTemplate은 true 또는 false/],
      [{ sceneTemplate: true, source: '' }, /source는 1~300자/],
    ];
    for (const mode of ['plan', 'auto'] as const) {
      for (const [args, re] of cases) {
        const r = await h.call(args, mode);
        expect({ args, mode, error: r.isError ? r.content[0].text : '' }).toEqual({ args, mode, error: expect.stringMatching(re) });
      }
    }
    expect(h.calls).toEqual([]);
  });

  test('sceneTemplate: false는 없는 것과 같다(보통 만들기·복제 — 씬 템플릿 원본은 여전히 hidden-template 거부)', async () => {
    const h = pureHarness();
    await h.call({ sceneTemplate: false, name: 'C' }, 'auto');
    await h.call({ sceneTemplate: false, source: 'A', includeImages: false }, 'auto');
    expect(h.calls).toEqual([
      ['create', { name: 'C', folder: '', template: { source: 'blank' } }],
      ['duplicate', { source: 'A' }],
    ]);
    const r = await h.call({ sceneTemplate: false, source: 'tpl' }, 'auto');
    expect(r.content[0].text).toContain('숨김 씬 템플릿');
    expect(h.calls).toHaveLength(2);
  });

  test('계획 모드 = 미리보기(실행기 부르지 않음) — 빈 것은 지정 이름, 원본은 제안 이름', async () => {
    const h = pureHarness();
    const a = data(await h.call({ sceneTemplate: true, name: 'T1' }, 'plan'));
    expect(a).toMatchObject({ preview: true, wouldCreate: { name: 'T1', folder: '' }, sceneTemplate: true, nameSuggested: false });
    const b = data(await h.call({ sceneTemplate: true, source: 'A' }, 'plan'));
    expect(b).toMatchObject({ preview: true, wouldCreate: { name: 'A 복사본', folder: '' }, sceneTemplate: true, source: 'A', nameSuggested: true });
    expect(h.calls).toEqual([]);
    expect(h.recorded).toEqual([]);
  });

  test('실행 — 빈 것은 이름을 넘기고, 원본의 제안 이름은 앱 쪽에 맡긴다. 기록은 만든 이름(되돌리기 없음)', async () => {
    const h = pureHarness();
    const d1 = data(await h.call({ sceneTemplate: true, name: 'T1' }, 'edit-auto'));
    expect(d1).toMatchObject({ created: { name: 'T1', folder: '' }, sceneTemplate: true });
    expect(d1.sceneTemplateDesignated).toBeUndefined();
    await h.call({ sceneTemplate: true, source: 'A' }, 'auto');
    expect(h.calls).toEqual([
      ['sceneTemplate', { name: 'T1' }],
      ['sceneTemplate', { source: 'A' }],
    ]);
    expect(h.recorded.map((r) => [r.tool, r.label, r.createdProject])).toEqual([
      ['project_create', sceneTemplateCreateLabel('T1'), 'T1'],
      ['project_create', sceneTemplateCreateLabel('A 복사본', 'A'), 'A 복사본'],
    ]);
    expect(h.recorded.every((r) => r.undoEntryId === undefined)).toBe(true);
  });

  test('원본이 씬 템플릿이면 허용, 퀵 생성 숨김·목록에 없음·다른 창은 거부, 같은 이름(대소문자)·목록 못 읽음도 거부', async () => {
    const h = pureHarness();
    expect((await h.call({ sceneTemplate: true, source: 'tpl' }, 'auto')).isError).toBeFalsy();
    expect((await h.call({ sceneTemplate: true, source: 'quick' }, 'auto')).content[0].text).toContain('내부');
    expect((await h.call({ sceneTemplate: true, source: 'none' }, 'auto')).content[0].text).toContain('목록에 없어');
    expect((await h.call({ sceneTemplate: true, name: 'a' }, 'auto')).content[0].text).toMatch(/대소문자/);
    expect((await h.call({ sceneTemplate: true, name: 'A' }, 'auto')).isError).toBe(true);
    h.state.snap = snapOf({ templatesUnavailable: true });
    expect((await h.call({ sceneTemplate: true, name: 'T9' }, 'auto')).content[0].text).toContain('씬 템플릿 지정 목록을 읽지 못한');
    expect(h.calls).toEqual([['sceneTemplate', { source: 'tpl' }]]);
    const h2 = pureHarness({ elsewhere: true });
    expect((await h2.call({ sceneTemplate: true, source: 'A' }, 'auto')).content[0].text).toContain('다른 SDStudio 창');
    expect(h2.calls).toEqual([]);
  });

  test('지정 실패는 오류가 아닌 성공 결과에 사실대로(보통 프로젝트로 보임), 앱 쪽 거부는 오류', async () => {
    const h = pureHarness({ outcome: { ok: true, changed: true, name: 'T1', folder: '', designated: false, designateError: 'save fail' } });
    const r = await h.call({ sceneTemplate: true, name: 'T1' }, 'auto');
    expect(r.isError).toBeFalsy();
    const d = data(r);
    expect(d).toMatchObject({ created: { name: 'T1' }, sceneTemplate: false, sceneTemplateDesignated: false, designateError: 'save fail' });
    expect(d.note).toContain('일반 프로젝트로 보입니다');
    expect(h.recorded).toHaveLength(1);
    const h2 = pureHarness({ outcome: { ok: false, changed: false, refusal: 'not-writable' } });
    const r2 = await h2.call({ sceneTemplate: true, name: 'T1' }, 'auto');
    expect(r2.isError).toBe(true);
    expect(r2.content[0].text).toContain('다시 읽기');
    expect(h2.recorded).toEqual([]);
  });
});
