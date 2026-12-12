// AI 에이전트 묶음 3 파트 3-5a — project_create(프로젝트 만들기)·이미지 미포함 복제(project_create 의 source 인자 — 2026-12-04 통폐합 1군 전의 project_duplicate).
//   · 앱 쪽(models/agentProjectCreateApp.ts): 서비스 모킹으로 재스캔 → 동기 검사 → 서비스 시작 순서, 같은 이름·대소문자만 다른 이름·
//     등록된 물리 폴더면 서비스를 부르지 않음, 폴더 이동 실패를 결과에, 자동으로 열지 않음, evict 없음, 동시 두 번, 서비스가 던지면 실패 결과
//     (따로 정리하지 않음), 복제의 다른 창·바쁨·내부·숨김 씬 템플릿 거부, 열린 프로젝트는 그 객체 그대로
//   · 정의(순수 agent/agentProjectCreate.ts): 이름 규칙, 없는 폴더·템플릿 거부, 계획 모드 = 미리보기(실행기 부르지 않음),
//     편집 자동·자동 = 실행, 기록·알림(되돌리기 단추 없음·새 문구), 접속점 annotations(create 의 값)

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
  createSessionFromProjectTemplate: jest.fn((id: string, name: string, opts: any) => {
    mockLog.push(`fromTemplate:${id}:${name}:${opts?.inherited}`);
    if (mockState.createThrows) return Promise.reject(new Error('template fail'));
    mockState.names = [...mockState.names, name];
    return Promise.resolve();
  }),
  cloneSessionShallow: jest.fn((source: any, name: string) => {
    mockLog.push(`clone:${source.name}:${name}`);
    mockState.cloneSource = source;
    if (mockState.createThrows) return Promise.reject(new Error('copy fail'));
    mockState.names = [...mockState.names, name];
    return Promise.resolve();
  }),
  moveToFolder: jest.fn(async (name: string, folder: string) => {
    mockLog.push(`move:${name}:${folder}`);
    if (mockState.moveThrows) throw new Error('대상 폴더가 없습니다.');
    if (mockState.moveSilent) return;
    mockState.folderMap[name] = folder;
  }),
  getFolderOf: jest.fn((name: string) => mockState.folderMap[name] ?? null),
  getOrderedFolders: jest.fn(() => mockState.folders),
  get: jest.fn(async (name: string) => {
    mockLog.push(`get:${name}`);
    return mockState.getResult === undefined ? { name, loaded: true } : mockState.getResult;
  }),
  // 부르면 안 되는 것
  evict: jest.fn(),
  entries: new Map<string, { state: string }>(),
};
const mockBackend: any = {
  lookupTag: async () => undefined,
  getConfig: async () => ({}),
  searchTags: async () => [],
  queryProjectLock: jest.fn(async (name: string) => {
    mockLog.push(`query:${name}`);
    if (mockState.lockThrows) throw new Error('ipc');
    return (mockState.locks ?? {})[name] ?? { locked: false, mine: false };
  }),
};
const mockTemplates: any = {
  isSceneTemplate: jest.fn((n: string) => (mockState.sceneTemplates ?? []).includes(n)),
  isHiddenProject: jest.fn((n: string) => (mockState.hidden ?? []).includes(n)),
  resolveFolderTemplate: jest.fn(async (folder: string) => mockState.folderTemplate?.(folder)),
};
const mockProjectTemplates: any = {
  loaded: true,
  ensureLoaded: jest.fn(async () => {}),
  listGlobal: jest.fn(() => mockState.templates.filter((t: any) => !t.folderLocal)),
  get: jest.fn((id: string) => mockState.templates.find((t: any) => t.id === id)),
};
const mockDirs = new Map<string, string>();

jest.mock('..', () => ({
  isMobile: false,
  get backend() {
    return mockBackend;
  },
  gameService: { getOutputs: () => [] },
  taskQueueService: { isRunning: () => false, isEmpty: () => true },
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
}));
jest.mock('../AppService', () => ({
  appState: { curSession: undefined, dialogs: [], pushMessage: jest.fn() },
}));
jest.mock('../storageLayout', () => ({
  ...jest.requireActual('../storageLayout'),
  physicalDirOf: (name: string) => mockDirs.get(name),
}));

import { appState } from '../AppService';
import {
  agentProjectTemplatesFor,
  createProjectForAgent,
  duplicateProjectForAgent,
  resetAgentProjectCreateForTest,
} from '../agentProjectCreateApp';
import {
  agentProjectNameProblem,
  PROJECT_CREATE_DEF,
  PROJECT_MAKE_NOT_OPENED_NOTE,
  PROJECT_MAKE_PARTIAL_NOTE,
  PROJECT_DUPLICATE_PARTIAL_NOTE,
  projectCreateLabel,
  projectDuplicateLabel,
  sameProjectName,
  suggestDuplicateName,
} from '../agent/agentProjectCreate';
import type { AgentProjectMakeOutcome, AgentProjectTemplateInfo } from '../agent/agentProjectCreate';
import { createActionRegistry, validateActionDef } from '../agent/agentActions';
import type { ActionContext, AgentWriteReadiness } from '../agent/agentActions';
import { annotationsForDef, annotationsForKind, callEndpointAction, endpointToolList } from '../agent/agentEndpoint';
import { AGENT_ACTIONS } from '../agent/agentReadTools';
import type { AgentProjectListSnapshot, AgentReadDeps } from '../agent/agentReadTools';
import type { AgentWorkspaceAppliedActivity, AgentWriteOps } from '../agent/agentWriteShared';
import { AGENT_ACTIVITY_TEXT, createAgentActivityNotifier } from '../agentActivity';
import type { ToastAction } from '../toastKind';

function resetApp() {
  mockLog.length = 0;
  Object.keys(mockState).forEach((k) => delete mockState[k]);
  Object.assign(mockState, {
    names: ['A', 'B'],
    folders: ['폴더', '폴더/아래'],
    folderMap: { A: '폴더' } as Record<string, string | null>,
    templates: [
      { id: 't1', name: '틀 하나' },
      { id: 't2', name: '폴더 사본', folderLocal: true },
    ],
  });
  mockSession.entries = new Map();
  mockDirs.clear();
  mockProjectTemplates.loaded = true;
  (appState as any).curSession = undefined;
  resetAgentProjectCreateForTest();
  jest.clearAllMocks();
}

const blank = { source: 'blank' as const };

describe('앱 쪽 — 프로젝트 만들기(createProjectForAgent)', () => {
  beforeEach(resetApp);

  test('재스캔 → 동기 검사 → 서비스 시작 순서, 빈 프로젝트는 add, 열지 않음', async () => {
    const out = await createProjectForAgent({ name: 'C', folder: '', template: blank });
    expect(out).toEqual({ ok: true, changed: true, name: 'C', folder: '' });
    expect(mockLog).toEqual(['update', 'add:C']);
    expect(appState.curSession).toBeUndefined();
    expect(mockSession.get).not.toHaveBeenCalled();
    expect(mockSession.evict).not.toHaveBeenCalled();
    expect((appState as any).pushMessage).not.toHaveBeenCalled();
  });

  test('재스캔에서 같은 이름이 생기면(대소문자만 다른 이름 포함) 서비스를 부르지 않는다', async () => {
    mockState.afterScan = () => (mockState.names = [...mockState.names, 'c']);
    const out = await createProjectForAgent({ name: 'C', folder: '', template: blank });
    expect(out).toMatchObject({ ok: false, refusal: 'exists', detail: 'c' });
    expect(mockSession.add).not.toHaveBeenCalled();
    expect(mockSession.createSessionFromProjectTemplate).not.toHaveBeenCalled();
  });

  test('목록에는 없지만 그 이름의 물리 폴더가 등록돼 있으면 거부', async () => {
    mockState.afterScan = () => mockDirs.set('C', 'C__abcd');
    const out = await createProjectForAgent({ name: 'C', folder: '', template: blank });
    expect(out).toMatchObject({ ok: false, refusal: 'registered' });
    expect(mockSession.add).not.toHaveBeenCalled();
  });

  test('재스캔 실패면 만들지 않는다', async () => {
    mockState.updateThrows = true;
    expect(await createProjectForAgent({ name: 'C', folder: '', template: blank })).toMatchObject({ ok: false, refusal: 'rescan-failed' });
    expect(mockSession.add).not.toHaveBeenCalled();
  });

  test('이름 규칙(사람 규칙 + 끝 점) — 서비스를 부르지 않음', async () => {
    expect(await createProjectForAgent({ name: 'C.', folder: '', template: blank })).toMatchObject({ ok: false, refusal: 'bad-name' });
    expect(mockSession.add).not.toHaveBeenCalled();
  });

  test('폴더·템플릿: 지정 템플릿 = inherited false, 폴더 기본 = inherited true, 그 뒤 폴더로 옮김', async () => {
    const a = await createProjectForAgent({ name: 'C', folder: '폴더', template: { source: 'given', id: 't1', name: '틀 하나' } });
    expect(a).toEqual({ ok: true, changed: true, name: 'C', folder: '폴더' });
    const b = await createProjectForAgent({
      name: 'D',
      folder: '폴더/아래',
      template: { source: 'folder-default', id: 't2', name: '폴더 사본', folder: '폴더' },
    });
    expect(b).toEqual({ ok: true, changed: true, name: 'D', folder: '폴더/아래' });
    expect(mockLog).toEqual([
      'update',
      'fromTemplate:t1:C:false',
      'query:C',
      'move:C:폴더',
      'update',
      'fromTemplate:t2:D:true',
      'query:D',
      'move:D:폴더/아래',
    ]);
  });

  test('지정 템플릿이 폴더 전용 사본이거나 없어졌거나 목록을 읽지 않았으면 거부', async () => {
    for (const id of ['t2', 'gone']) {
      expect(await createProjectForAgent({ name: 'C', folder: '', template: { source: 'given', id, name: 'x' } })).toMatchObject({
        ok: false,
        refusal: 'template-missing',
      });
    }
    mockProjectTemplates.loaded = false;
    expect(await createProjectForAgent({ name: 'C', folder: '', template: { source: 'given', id: 't1', name: 'x' } })).toMatchObject({
      refusal: 'template-missing',
    });
    expect(mockSession.createSessionFromProjectTemplate).not.toHaveBeenCalled();
  });

  test('폴더가 없어졌으면 거부', async () => {
    expect(await createProjectForAgent({ name: 'C', folder: '없음', template: blank })).toMatchObject({ refusal: 'folder-missing' });
    expect(mockSession.add).not.toHaveBeenCalled();
  });

  test('폴더 이동 실패(던짐·조용히 그만둠·다른 창 잠금)는 만든 결과에 사유로 — 프로젝트는 최상위', async () => {
    mockState.moveThrows = true;
    expect(await createProjectForAgent({ name: 'C', folder: '폴더', template: blank })).toEqual({
      ok: true,
      changed: true,
      name: 'C',
      folder: '',
      moveError: '대상 폴더가 없습니다.',
    });
    mockState.moveThrows = false;
    mockState.moveSilent = true;
    expect(await createProjectForAgent({ name: 'D', folder: '폴더', template: blank })).toMatchObject({
      ok: true,
      folder: '',
      moveError: '폴더 이동이 반영되지 않았습니다',
    });
    mockState.moveSilent = false;
    mockState.locks = { E: { locked: true, mine: false } };
    const e = await createProjectForAgent({ name: 'E', folder: '폴더', template: blank });
    expect(e).toMatchObject({ ok: true, folder: '' });
    expect((e as any).moveError).toContain('다른 SDStudio 창');
    expect(mockLog).not.toContain('move:E:폴더');
  });

  test('서비스가 던지면 실패 결과 — 따로 정리하지 않는다', async () => {
    mockState.createThrows = true;
    expect(await createProjectForAgent({ name: 'C', folder: '폴더', template: blank })).toEqual({
      ok: false,
      changed: false,
      refusal: 'create-failed',
      detail: 'disk full',
    });
    expect(mockSession.moveToFolder).not.toHaveBeenCalled();
    expect(mockSession.evict).not.toHaveBeenCalled();
  });

  test('동시에 두 번이면 두 번째는 바로 거부(첫 번째는 그대로 끝남)', async () => {
    const first = createProjectForAgent({ name: 'C', folder: '', template: blank });
    const second = await createProjectForAgent({ name: 'D', folder: '', template: blank });
    expect(second).toMatchObject({ ok: false, refusal: 'in-progress' });
    expect(await first).toMatchObject({ ok: true, name: 'C' });
    expect(mockSession.add).toHaveBeenCalledTimes(1);
    // 끝난 뒤에는 다시 된다
    expect(await createProjectForAgent({ name: 'D', folder: '', template: blank })).toMatchObject({ ok: true });
  });

  test('취소 신호면 시작하지 않는다', async () => {
    const c = new AbortController();
    c.abort();
    expect(await createProjectForAgent({ name: 'C', folder: '', template: blank }, c.signal)).toMatchObject({ refusal: 'cancelled' });
    expect(mockSession.update).not.toHaveBeenCalled();
  });

  test('템플릿 재료: 고르기 창과 같은 목록(폴더 전용 제외)과 폴더 기본 템플릿(최상위는 조회하지 않음)', async () => {
    mockState.folderTemplate = (f: string) => (f === '폴더/아래' ? { templateId: 't2', folder: '폴더' } : undefined);
    expect(await agentProjectTemplatesFor('')).toEqual({ loaded: true, templates: [{ id: 't1', name: '틀 하나' }] });
    expect(mockTemplates.resolveFolderTemplate).not.toHaveBeenCalled();
    expect(await agentProjectTemplatesFor('폴더/아래')).toEqual({
      loaded: true,
      templates: [{ id: 't1', name: '틀 하나' }],
      folderDefault: { id: 't2', name: '폴더 사본', folder: '폴더' },
    });
  });
});

describe('앱 쪽 — 이미지 미포함 복제(duplicateProjectForAgent)', () => {
  beforeEach(resetApp);

  test('열리지 않은 원본은 get(evict 없음) → 재스캔 → cloneSessionShallow → 원본 폴더로, 열지 않음', async () => {
    const out = await duplicateProjectForAgent({ source: 'A' });
    expect(out).toEqual({ ok: true, changed: true, name: 'A 복사본', folder: '폴더' });
    expect(mockLog).toEqual(['query:A', 'get:A', 'update', 'clone:A:A 복사본', 'query:A 복사본', 'move:A 복사본:폴더']);
    expect(mockSession.evict).not.toHaveBeenCalled();
    expect(appState.curSession).toBeUndefined();
  });

  test('원본이 이 창에 열린 프로젝트면 그 객체 그대로(get 하지 않음)', async () => {
    const open = { name: 'B', unsaved: true };
    (appState as any).curSession = open;
    const out = await duplicateProjectForAgent({ source: 'B', name: 'B2' });
    expect(out).toEqual({ ok: true, changed: true, name: 'B2', folder: '' });
    expect(mockSession.get).not.toHaveBeenCalled();
    expect(mockState.cloneSource).toBe(open);
    expect(appState.curSession).toBe(open);
  });

  test('다른 창에 열림·잠금 확인 실패·바쁨·내부·숨김 씬 템플릿·목록에 없음은 거부(복제를 부르지 않음)', async () => {
    mockState.locks = { A: { locked: true, mine: false } };
    expect(await duplicateProjectForAgent({ source: 'A' })).toMatchObject({ refusal: 'other-window' });
    mockState.locks = {};
    mockState.lockThrows = true;
    expect(await duplicateProjectForAgent({ source: 'A' })).toMatchObject({ refusal: 'lock-unknown' });
    mockState.lockThrows = false;
    mockSession.entries.set('A', { state: 'busy' });
    expect(await duplicateProjectForAgent({ source: 'A' })).toMatchObject({ refusal: 'busy' });
    mockSession.entries = new Map();
    mockState.names = ['A', 'B', 'quick', 'tpl'];
    mockState.hidden = ['quick', 'tpl'];
    mockState.sceneTemplates = ['tpl'];
    expect(await duplicateProjectForAgent({ source: 'quick' })).toMatchObject({ refusal: 'internal' });
    expect(await duplicateProjectForAgent({ source: 'tpl' })).toMatchObject({ refusal: 'hidden-template' });
    expect(await duplicateProjectForAgent({ source: 'none' })).toMatchObject({ refusal: 'not-found' });
    expect(mockSession.cloneSessionShallow).not.toHaveBeenCalled();
  });

  test('제안 이름은 재스캔 뒤 다시 정한다 — 그 사이 생긴 이름(대소문자만 달라도)·등록된 물리 폴더를 피함', async () => {
    mockState.afterScan = () => {
      mockState.names = [...mockState.names, 'a 복사본'];
      mockDirs.set('A 복사본 (2)', 'x');
    };
    expect(await duplicateProjectForAgent({ source: 'A' })).toMatchObject({ ok: true, name: 'A 복사본 (3)' });
  });

  test('지정 이름이 재스캔에서 생기면 거부', async () => {
    mockState.afterScan = () => (mockState.names = [...mockState.names, 'b2']);
    expect(await duplicateProjectForAgent({ source: 'B', name: 'B2' })).toMatchObject({ refusal: 'exists' });
    expect(mockSession.cloneSessionShallow).not.toHaveBeenCalled();
  });

  test('복제가 던지면 실패 결과 — 정리하지 않음', async () => {
    mockState.createThrows = true;
    expect(await duplicateProjectForAgent({ source: 'A' })).toEqual({ ok: false, changed: false, refusal: 'create-failed', detail: 'copy fail' });
    expect(mockSession.moveToFolder).not.toHaveBeenCalled();
  });

  test('원본을 불러오지 못하면 거부', async () => {
    mockState.getResult = null;
    expect(await duplicateProjectForAgent({ source: 'A' })).toMatchObject({ refusal: 'load-failed' });
  });
});

// ── 정의(순수) ──

describe('이름 규칙', () => {
  test('앞뒤 공백·끝 점·금지 글자·같은 이름·대소문자만 다른 이름', () => {
    const existing = ['Alpha', 'B'];
    expect(agentProjectNameProblem('ok', existing)).toBeNull();
    expect(agentProjectNameProblem(' ok', existing)).toMatch(/공백/);
    expect(agentProjectNameProblem('ok ', existing)).toMatch(/공백/);
    expect(agentProjectNameProblem('ok.', existing)).toMatch(/점/);
    for (const bad of ['a/b', 'a:b', 'a?b', 'a*b', 'a<b', 'a|b', 'a"b', 'a\\b']) expect(agentProjectNameProblem(bad, existing)).not.toBeNull();
    expect(agentProjectNameProblem('B', existing)).not.toBeNull();
    expect(agentProjectNameProblem('alpha', existing)).toMatch(/대소문자/);
    expect(agentProjectNameProblem('', existing)).not.toBeNull();
    expect(sameProjectName('ÄB', 'äb')).toBe(true);
    expect(suggestDuplicateName('Alpha', ['Alpha', 'alpha 복사본'])).toBe('Alpha 복사본 (2)');
  });
});

const okWrite: AgentWriteReadiness = { projectOpen: false, readOnlyMirror: false, lockMine: false, resourceBusy: false, editingScenes: [] };

function snapOf(over: Partial<AgentProjectListSnapshot> = {}): AgentProjectListSnapshot {
  return {
    listState: 'ready',
    names: ['A', 'B'],
    folderOf: { A: '폴더', B: '' },
    folders: [{ path: '폴더' }],
    favorites: [],
    sceneTemplates: [],
    hidden: [],
    templatesUnavailable: false,
    recent: [],
    current: null,
    projectTemplates: [{ id: 't1', name: '틀 하나' }],
    projectTemplatesLoaded: true,
    ...over,
  };
}

function pureHarness(opts: { info?: AgentProjectTemplateInfo; outcome?: AgentProjectMakeOutcome; elsewhere?: boolean } = {}) {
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
    projectTemplatesFor: jest.fn(async () => opts.info ?? { loaded: true, templates: [{ id: 't1', name: '틀 하나' }] }),
    createProject: jest.fn(async (req: any) => {
      calls.push(['create', req]);
      return opts.outcome ?? { ok: true, changed: true, name: req.name, folder: req.folder };
    }),
    duplicateProjectShallow: jest.fn(async (req: any) => {
      calls.push(['duplicate', req]);
      return opts.outcome ?? { ok: true, changed: true, name: req.name ?? `${req.source} 복사본`, folder: '폴더' };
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
  const call = (name: string, args: unknown, mode: 'plan' | 'edit-auto' | 'auto') => callEndpointAction(reg, name, args, ctx, mode);
  return { calls, recorded, state, writer, call };
}

const data = (r: any) => r.structuredContent ?? JSON.parse(r.content[0].text);

describe('project_create — 정의', () => {
  test('등록 검사·종류·범위·annotations(create 의 값)', () => {
    expect(() => validateActionDef(PROJECT_CREATE_DEF as any)).not.toThrow();
    for (const d of [PROJECT_CREATE_DEF]) {
      expect({ kind: d.kind, scope: d.scope, humanConfirm: d.humanConfirm, recovery: d.recovery }).toEqual({
        kind: 'create',
        scope: 'workspace',
        humanConfirm: false,
        recovery: 'trash',
      });
      expect(annotationsForDef(d as any)).toEqual(annotationsForKind('create'));
    }
    const tools = endpointToolList(AGENT_ACTIONS as any, 'desktop').tools.map((t: any) => t.name);
    // 그 뒤에 묶음 3 의 폴더 정리(복제는 source 인자 — 2026-12-04 통폐합 1군)
    // 그 뒤에 생성 씬 내용 통째로 쓰기(맨 뒤)
    // 묶음 4 — 맨 뒤에 queue_edit
    expect(tools.slice(-14)).toEqual(['project_create', 'project_manage', 'job_status', 'job_cancel', 'project_batch_create', 'scene_write', 'character_preset_write', 'image_attach', 'queue_edit', 'queue_run', 'image_view', 'image_mark', 'image_derive', 'inpaint_image']);
    // image_derive 를 더해 32
    expect(AGENT_ACTIONS.defs).toHaveLength(33);
    // 만들기·복제 모두 받는 평평한 스키마 — name 은 만들기에서만 필수라 required 에 두지 않는다(parse 가 본다)
    expect(Object.keys((PROJECT_CREATE_DEF.inputSchema as any).properties)).toEqual(['name', 'folder', 'template', 'source', 'includeImages', 'sceneTemplate']);
    expect((PROJECT_CREATE_DEF.inputSchema as any).required).toBeUndefined();
  });

  test('계획 모드 = 미리보기(실행기의 만들기를 부르지 않음, 이름·폴더·템플릿 출처·아무것도 만들지 않음)', async () => {
    const h = pureHarness();
    const r = await h.call('project_create', { name: 'C', folder: '폴더', template: 't1' }, 'plan');
    expect(r.isError).toBeFalsy();
    const d = data(r);
    expect(d).toMatchObject({ preview: true, wouldCreate: { name: 'C', folder: '폴더' }, template: { source: 'given', id: 't1', name: '틀 하나' } });
    expect(d.note).toContain('아무것도 만들지 않았습니다');
    expect(h.calls).toEqual([]);
    expect(h.recorded).toEqual([]);
  });

  test('편집 자동·자동 = 실행 — 결과·새 listRevision·열지 않음 안내, 기록(만든 이름·되돌리기 없음)', async () => {
    for (const mode of ['edit-auto', 'auto'] as const) {
      const h = pureHarness();
      const r = await h.call('project_create', { name: 'C' }, mode);
      expect(r.isError).toBeFalsy();
      const d = data(r);
      expect(d).toMatchObject({ created: { name: 'C', folder: '' }, template: { source: 'blank' }, folderMoveFailed: false });
      expect(typeof d.listRevision).toBe('string');
      expect(d.note).toContain(PROJECT_MAKE_NOT_OPENED_NOTE);
      expect(h.calls).toEqual([['create', { name: 'C', folder: '', template: { source: 'blank' } }]]);
      expect(h.recorded).toEqual([
        { tool: 'project_create', label: projectCreateLabel('C'), changedCount: 1, targets: ['C'], project: 'C', createdProject: 'C' },
      ]);
      expect(h.recorded[0].undoEntryId).toBeUndefined();
    }
  });

  test('폴더 기본 템플릿은 template 을 뺐을 때 자동으로(상속 표시)', async () => {
    const h = pureHarness({ info: { loaded: true, templates: [], folderDefault: { id: 'f1', name: '폴더 틀', folder: '폴더' } } });
    await h.call('project_create', { name: 'C', folder: '폴더' }, 'edit-auto');
    expect(h.calls[0][1].template).toEqual({ source: 'folder-default', id: 'f1', name: '폴더 틀', folder: '폴더' });
  });

  test('없는 폴더·없는 템플릿·같은 이름·대소문자만 다른 이름·끝 공백은 만들지 않는다(실행기 부르지 않음)', async () => {
    const h = pureHarness();
    const cases: [unknown, RegExp][] = [
      [{ name: 'C', folder: '없는 폴더' }, /폴더/],
      [{ name: 'C', template: 'nope' }, /템플릿 id/],
      [{ name: 'A' }, /./],
      [{ name: 'a' }, /대소문자/],
      [{ name: 'C ' }, /공백/],
      [{ name: 'C.' }, /점/],
    ];
    for (const [args, re] of cases) {
      const r = await h.call('project_create', args, 'auto');
      expect(r.isError).toBe(true);
      expect(r.content[0].text).toMatch(re);
    }
    const r = await h.call('project_create', { name: 'C', template: 'nope' }, 'auto');
    expect(data(r).projectTemplates).toEqual([{ id: 't1', name: '틀 하나' }]);
    expect(h.calls).toEqual([]);
  });

  test('폴더 이동 실패는 성공 결과에 folderMoveFailed 와 사유', async () => {
    const h = pureHarness({ outcome: { ok: true, changed: true, name: 'C', folder: '', moveError: '대상 폴더가 없습니다.' } });
    const d = data(await h.call('project_create', { name: 'C', folder: '폴더' }, 'auto'));
    expect(d).toMatchObject({ created: { name: 'C', folder: '' }, folderMoveFailed: true, folderMoveError: '대상 폴더가 없습니다.' });
    expect(d.note).toContain('폴더로 옮기지 못해');
  });

  test('앱 쪽 거부·실패는 오류 결과(만들기 실패는 반쯤 남았을 수 있다는 안내), 기록 없음', async () => {
    const h = pureHarness({ outcome: { ok: false, changed: false, refusal: 'create-failed', detail: 'disk full' } });
    const r = await h.call('project_create', { name: 'C' }, 'auto');
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain('disk full');
    expect(r.content[0].text).toContain(PROJECT_MAKE_PARTIAL_NOTE);
    expect(h.recorded).toEqual([]);
    const h2 = pureHarness({ outcome: { ok: false, changed: false, refusal: 'exists', detail: 'c' } });
    const r2 = await h2.call('project_create', { name: 'C' }, 'auto');
    expect(r2.content[0].text).toContain('아무것도 만들지 않았습니다');
  });
});

describe('project_create 의 인자 조합(2026-12-04 통폐합 1군)', () => {
  test('source 없이 name 없음·source 와 folder/template 동시·source 없이 includeImages 는 입력 오류(실행기 부르지 않음)', async () => {
    const h = pureHarness();
    const cases: [unknown, RegExp][] = [
      [{}, /name 은 1~300자/],
      [{ folder: '폴더' }, /name 은 1~300자/],
      [{ source: 'A', folder: '폴더' }, /source\(복제\)와 folder 는 함께 쓸 수 없습니다/],
      [{ source: 'A', folder: '' }, /source\(복제\)와 folder 는 함께 쓸 수 없습니다/],
      [{ source: 'A', template: 't1' }, /source\(복제\)와 template 은 함께 쓸 수 없습니다/],
      [{ name: 'C', includeImages: true }, /includeImages 는 source\(복제할 프로젝트\)와 함께만/],
      [{ name: 'C', includeImages: false }, /includeImages 는 source\(복제할 프로젝트\)와 함께만/],
      [{ source: 'A', includeImages: 'yes' }, /includeImages 는 true 또는 false/],
      [{ source: '' }, /source 는 1~300자/],
    ];
    for (const mode of ['plan', 'auto'] as const) {
      for (const [args, re] of cases) {
        const r = await h.call('project_create', args, mode);
        expect({ args, mode, error: r.isError ? r.content[0].text : '' }).toEqual({ args, mode, error: expect.stringMatching(re) });
      }
    }
    expect(h.calls).toEqual([]);
    expect(h.recorded).toEqual([]);
  });

  test('source 가 있으면 name 은 선택(빼면 「원본 이름 복사본」), 주면 그 이름으로', async () => {
    const h = pureHarness();
    expect(data(await h.call('project_create', { source: 'A' }, 'plan'))).toMatchObject({ wouldCreate: { name: 'A 복사본' }, nameSuggested: true });
    expect(data(await h.call('project_create', { source: 'A', name: '새 이름' }, 'plan'))).toMatchObject({ wouldCreate: { name: '새 이름' }, nameSuggested: false });
    expect(data(await h.call('project_create', { source: 'A', includeImages: false }, 'plan'))).toMatchObject({ images: false });
  });

  test('옛 이름 project_duplicate 는 모르는 도구(별칭 없음)', async () => {
    const h = pureHarness();
    expect(await h.call('project_duplicate', { source: 'A' }, 'auto')).toEqual({ content: [{ type: 'text', text: 'Unknown tool: project_duplicate' }], isError: true });
    expect(AGENT_ACTIONS.find('project_duplicate')).toBeUndefined();
  });
});

describe('project_create 의 source(복제 — 옛 project_duplicate) — 정의', () => {
  test('계획 모드 = 미리보기(이미지 미포함·제안 이름), 실행기 부르지 않음', async () => {
    const h = pureHarness();
    const d = data(await h.call('project_create', { source: 'A' }, 'plan'));
    expect(d).toMatchObject({ preview: true, wouldCreate: { name: 'A 복사본', folder: '폴더' }, source: 'A', nameSuggested: true, images: false });
    expect(d.note).toContain('이미지 미포함');
    expect(h.calls).toEqual([]);
  });

  test('실행 — 제안 이름은 앱 쪽에 맡긴다(이름을 넘기지 않음), 기록은 만든 이름', async () => {
    const h = pureHarness();
    const d = data(await h.call('project_create', { source: 'A' }, 'edit-auto'));
    expect(h.calls).toEqual([['duplicate', { source: 'A' }]]);
    expect(d).toMatchObject({ created: { name: 'A 복사본', folder: '폴더' }, source: 'A', images: false });
    // 기록의 tool 은 project_create 하나, 이름표는 종전 복제 이름표 그대로
    expect(h.recorded[0]).toMatchObject({ tool: 'project_create', label: projectDuplicateLabel('A', 'A 복사본'), createdProject: 'A 복사본', project: 'A 복사본' });
  });

  test('다른 창에 열림·숨김 씬 템플릿·내부·목록에 없음은 거부(실행기 부르지 않음)', async () => {
    const h = pureHarness({ elsewhere: true });
    expect((await h.call('project_create', { source: 'A' }, 'auto')).content[0].text).toContain('다른 SDStudio 창');
    const h2 = pureHarness();
    h2.state.snap = snapOf({ names: ['A', 'tpl', 'quick'], hidden: ['tpl', 'quick'], sceneTemplates: ['tpl'] });
    expect((await h2.call('project_create', { source: 'tpl' }, 'auto')).content[0].text).toContain('숨김 씬 템플릿');
    expect((await h2.call('project_create', { source: 'quick' }, 'auto')).content[0].text).toContain('내부');
    expect((await h2.call('project_create', { source: 'none' }, 'auto')).content[0].text).toContain('목록에 없어');
    expect(h.calls).toEqual([]);
    expect(h2.calls).toEqual([]);
  });

  test('복제 실패 안내', async () => {
    const h = pureHarness({ outcome: { ok: false, changed: false, refusal: 'create-failed', detail: 'copy fail' } });
    const r = await h.call('project_create', { source: 'A' }, 'auto');
    expect(r.content[0].text).toContain(PROJECT_DUPLICATE_PARTIAL_NOTE);
  });
});

describe('알림 — 만들기 기록은 새 문구, 되돌리기 단추 없음(기존 알림은 그대로)', () => {
  test('한 건짜리 만들기 = 「에이전트가 만들었습니다: 프로젝트 「이름」」, 단추 없음 / 만든 이름이 없는 작업 공간 기록은 종전 문구', () => {
    const notes: { text: string; action?: ToastAction }[] = [];
    const n = createAgentActivityNotifier({
      attended: () => true,
      onAttend: () => () => {},
      notify: (text, action) => notes.push(action ? { text, action } : { text }),
      curSession: () => undefined,
      service: { entries: () => ({ past: [], future: [] }) },
      flushEdit: () => {},
      undo: () => {},
    });
    n.reportWorkspace({ tool: 'project_create', label: projectCreateLabel('새 것'), createdProject: '새 것' });
    n.reportWorkspace({ tool: 'scene_manage', label: '에이전트: 프로젝트 만들기: A' });
    expect(notes).toEqual([
      { text: '에이전트가 만들었습니다: 프로젝트 「새 것」' },
      { text: AGENT_ACTIVITY_TEXT.singleNoButton('프로젝트 만들기: A') },
    ]);
    expect(AGENT_ACTIVITY_TEXT.created('X')).toBe('에이전트가 만들었습니다: 프로젝트 「X」');
  });

  test('자리를 비운 사이 쌓인 알림 — 만들기는 건마다 따로 알리고, 「N건 고쳤습니다(되돌리기 단추로 …)」에는 세지 않는다', () => {
    const notes: { text: string; action?: ToastAction }[] = [];
    let here = false;
    let wake: (() => void) | undefined;
    const n = createAgentActivityNotifier({
      attended: () => here,
      onAttend: (fn) => {
        wake = fn;
        return () => {};
      },
      notify: (text, action) => notes.push(action ? { text, action } : { text }),
      curSession: () => undefined,
      service: { entries: () => ({ past: [], future: [] }) },
      flushEdit: () => {},
      undo: () => {},
    });
    n.reportWorkspace({ tool: 'project_create', label: projectCreateLabel('가'), createdProject: '가' });
    n.reportWorkspace({ tool: 'scene_manage', label: '에이전트: 씬 추가: 1개' });
    n.reportWorkspace({ tool: 'project_create', label: projectDuplicateLabel('A', '나'), createdProject: '나' });
    n.reportWorkspace({ tool: 'scene_manage', label: '에이전트: 씬 추가: 2개' });
    expect(notes).toEqual([]);
    here = true;
    wake?.();
    expect(notes).toEqual([
      { text: AGENT_ACTIVITY_TEXT.created('가') },
      { text: AGENT_ACTIVITY_TEXT.created('나') },
      { text: AGENT_ACTIVITY_TEXT.many(2) },
    ]);
  });
});
