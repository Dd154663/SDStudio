// AI 에이전트 묶음 3 파트 3-7 — project_batch_create(여러 개 만들기).
//   · 앱 쪽(models/agentProjectBatchApp.ts): 서비스 모킹으로 쓰기 가능 확인이 폴더 만들기보다 먼저, 조용한 판정에서 막히면 사람 화면 안내 없이 거부,
//     새 폴더 준비 순서(폴더 → 사본 → 방금 만든 사본에만 덮기 → 지정)와 중간 실패(프로젝트 0개·남은 것 기록·정리 없음), 이미 있는 폴더 거부,
//     항목 동기 구간에 await 없음(소스 대조), `_n` 이 대소문자 무시·등록된 물리 폴더·이번 호출의 이름으로, 취소·시간 여유 = notStarted,
//     진행 중 표시는 어느 길로 끝나도 내려감, 한 항목 실패해도 다음 항목 계속
//   · 정의(순수 agent/agentProjectBatch.ts): 입력 오류, 20개 상한, 하위 폴더·이름 규칙 거부(힌트), 모르는 축·템플릿은 목록과 함께 거부,
//     계획 모드 = 미리보기(실행기 부르지 않음), 결과 모양, 기록(라벨·createdBatch)
//   · 알림: 여러 개 만들기 = 알림 한 건(createdMany), 프로젝트 없이 폴더·사본만 = createdFoldersOnly, 「N건 고쳤습니다」에 세지 않음

import * as fs from 'fs';
import * as path from 'path';

const mockLog: string[] = [];
const mockState: any = {};

const mockSession: any = {
  list: jest.fn(() => mockState.names),
  update: jest.fn(async () => {
    mockLog.push('update');
    if (mockState.updateThrows) throw new Error('scan fail');
    if (mockState.afterScan) mockState.afterScan();
  }),
  getOrderedFolders: jest.fn(() => mockState.folders),
  createFolder: jest.fn((folder: string) => {
    mockLog.push(`createFolder:${folder}`);
    if (mockState.createFolderThrows) return Promise.reject(new Error('folder fail'));
    if (mockState.createFolderSilent) return Promise.resolve();
    const segs = folder.split('/');
    for (let i = 1; i <= segs.length; i++) {
      const p = segs.slice(0, i).join('/');
      if (!mockState.folders.includes(p)) mockState.folders = [...mockState.folders, p];
    }
    return Promise.resolve();
  }),
  createSessionFromProjectTemplate: jest.fn((id: string, name: string, opts: any) => {
    mockLog.push(`fromTemplate:${id}:${name}:${opts?.inherited}:${opts?.batchAxes?.charPresetId ?? '-'}:${opts?.batchAxes?.sceneTemplateName ?? '-'}`);
    if (mockState.onFromTemplate) mockState.onFromTemplate(name);
    if ((mockState.failNames ?? []).includes(name)) return Promise.reject(new Error('template fail'));
    mockState.names = [...mockState.names, name];
    return Promise.resolve();
  }),
  moveToFolder: jest.fn(async (name: string, folder: string) => {
    mockLog.push(`move:${name}:${folder}`);
    mockState.folderMap[name] = folder;
  }),
  getFolderOf: jest.fn((name: string) => mockState.folderMap[name] ?? null),
  entries: new Map<string, { state: string }>(),
  // 부르면 안 되는 것
  batchCreateFromTemplate: jest.fn(),
  get: jest.fn(),
  evict: jest.fn(),
};
const mockBackend: any = {
  lookupTag: async () => undefined,
  getConfig: async () => ({}),
  searchTags: async () => [],
  queryProjectLock: jest.fn(async () => ({ locked: false, mine: false })),
};
const mockTemplates: any = {
  get loaded() {
    return mockState.templatesLoaded;
  },
  get loadFailed() {
    return mockState.templatesFailed;
  },
  ensureLoaded: jest.fn(async () => {
    mockLog.push('templates.ensureLoaded');
  }),
  confirmWritable: jest.fn(async () => {
    mockLog.push('confirmWritable');
    return mockState.confirmOk !== false;
  }),
  getFolderTemplate: jest.fn((f: string) => mockState.folderTemplates[f]),
  setFolderTemplate: jest.fn(async (f: string, id: string) => {
    mockLog.push(`setFolderTemplate:${f}:${id}`);
    if (mockState.assignThrows) throw new Error('assign fail');
    if (mockState.assignSilent) return;
    mockState.folderTemplates[f] = { templateId: id };
  }),
  listSceneTemplates: jest.fn(() => mockState.sceneTemplates),
  isSceneTemplate: jest.fn((n: string) => mockState.sceneTemplates.includes(n)),
  isHiddenProject: jest.fn(() => false),
};
const mockProjectTemplates: any = {
  get loaded() {
    return mockState.ptLoaded;
  },
  get loadFailed() {
    return mockState.ptFailed;
  },
  ensureLoaded: jest.fn(async () => {
    mockLog.push('projectTemplates.ensureLoaded');
  }),
  listGlobal: jest.fn(() => mockState.templates.filter((t: any) => !t.folderLocal)),
  get: jest.fn((id: string) => mockState.templates.find((t: any) => t.id === id)),
  create: jest.fn(async (name: string, opts: any) => {
    mockLog.push(`ptCreate:${name}:${opts?.folderLocal}`);
    if (mockState.copyThrows) throw new Error('copy fail');
    const entry = { id: 'copy1', name, folderLocal: true };
    mockState.templates = [...mockState.templates, entry];
    return entry;
  }),
  overwriteFromTemplate: jest.fn(async (target: string, source: string) => {
    mockLog.push(`overwrite:${target}<-${source}`);
    if (mockState.fillThrows) throw new Error('fill fail');
  }),
};
const mockChars: any = {
  get loaded() {
    return mockState.charLoaded;
  },
  get loadFailed() {
    return mockState.charFailed;
  },
  load: jest.fn(async () => {
    mockLog.push('chars.load');
    mockState.charLoaded = true;
  }),
  list: jest.fn(() => mockState.chars),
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
  get globalCharacterPresetService() {
    return mockChars;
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
  batchCreateProjectsForAgent,
  batchWriteBlockedNow,
  projectBatchAxesForAgent,
  setAgentBatchClockForTest,
  setUpNewBatchFolder,
} from '../agentProjectBatchApp';
import { agentProjectMakingNow, beginAgentProjectMaking, endAgentProjectMaking, resetAgentProjectCreateForTest } from '../agentProjectCreateApp';
import {
  PROJECT_BATCH_BASE_NOTE,
  PROJECT_BATCH_CREATE_DEF,
  PROJECT_BATCH_NAMES_NOTE,
  PROJECT_BATCH_NOT_OPENED_NOTE,
  PROJECT_BATCH_TIME_BUDGET_MS,
  projectBatchFolderTemplateName,
  projectBatchLabel,
  resolveAgentBatchName,
} from '../agent/agentProjectBatch';
import type { AgentBatchAxisInfo, AgentBatchCreateOutcome, AgentBatchCreateRequest } from '../agent/agentProjectBatch';
import { ActionInputError, createActionRegistry, validateActionDef } from '../agent/agentActions';
import type { ActionContext, AgentWriteReadiness } from '../agent/agentActions';
import { annotationsForDef, annotationsForKind, callEndpointAction } from '../agent/agentEndpoint';
import type { AgentProjectListSnapshot, AgentReadDeps } from '../agent/agentReadTools';
import type { AgentWorkspaceAppliedActivity, AgentWriteOps } from '../agent/agentWriteShared';
import { AGENT_ACTIVITY_TEXT, createAgentActivityNotifier } from '../agentActivity';
import type { ToastAction } from '../toastKind';

function resetApp() {
  mockLog.length = 0;
  Object.keys(mockState).forEach((k) => delete mockState[k]);
  Object.assign(mockState, {
    names: ['A', '씬1', '씬2'],
    folders: ['폴더'],
    folderMap: {} as Record<string, string | null>,
    folderTemplates: { 폴더: { templateId: 'f1' } } as Record<string, { templateId: string }>,
    templates: [
      { id: 't1', name: '틀 하나' },
      { id: 'f1', name: '폴더 기본 (폴더)', folderLocal: true },
    ],
    sceneTemplates: ['씬1', '씬2'],
    chars: [
      { id: 'c1', name: '갑', folder: '팀' },
      { id: 'c2', name: '을' },
    ],
    templatesLoaded: true,
    templatesFailed: false,
    ptLoaded: true,
    ptFailed: false,
    charLoaded: true,
    charFailed: false,
  });
  mockSession.entries = new Map();
  mockDirs.clear();
  (appState as any).curSession = undefined;
  resetAgentProjectCreateForTest();
  setAgentBatchClockForTest(() => 0);
  jest.clearAllMocks();
}

const existingReq = (items: AgentBatchCreateRequest['items'], over: Partial<AgentBatchCreateRequest> = {}): AgentBatchCreateRequest => ({
  target: { kind: 'existing', folder: '폴더', templateId: 'f1' },
  items,
  startedAt: 0,
  ...over,
});

const okOf = (o: AgentBatchCreateOutcome) => {
  if (!o.ok) throw new Error(`refused: ${o.refusal} ${o.detail ?? ''}`);
  return o;
};

describe('앱 쪽 — 여러 개 만들기(batchCreateProjectsForAgent)', () => {
  beforeEach(resetApp);
  afterAll(() => setAgentBatchClockForTest());

  test('이미 있는 폴더: 조용한 판정 → 쓰기 가능 확인 → 재스캔 → 항목마다 (하위 폴더) → 만들기(inherited + 축) → 옮기기, 열지 않음', async () => {
    const out = okOf(
      await batchCreateProjectsForAgent(
        existingReq([
          { baseName: '갑_씬1', charPresetId: 'c1', charPresetName: '갑', sceneTemplateName: '씬1', subfolder: '갑' },
          { baseName: '갑_씬2', charPresetId: 'c1', charPresetName: '갑', sceneTemplateName: '씬2', subfolder: '갑' },
        ]),
      ),
    );
    expect(mockLog).toEqual([
      'confirmWritable',
      'update',
      'createFolder:폴더/갑',
      'fromTemplate:f1:갑_씬1:true:c1:씬1',
      'move:갑_씬1:폴더/갑',
      'fromTemplate:f1:갑_씬2:true:c1:씬2',
      'move:갑_씬2:폴더/갑',
    ]);
    expect(out).toEqual({
      ok: true,
      changed: true,
      createdSubfolders: ['폴더/갑'],
      created: [
        { name: '갑_씬1', folder: '폴더/갑', characterPreset: '갑', sceneTemplate: '씬1' },
        { name: '갑_씬2', folder: '폴더/갑', characterPreset: '갑', sceneTemplate: '씬2' },
      ],
      failed: [],
      notStarted: [],
      cancelled: false,
      stoppedForTime: false,
    });
    expect(appState.curSession).toBeUndefined();
    expect(mockSession.get).not.toHaveBeenCalled();
    expect(mockSession.batchCreateFromTemplate).not.toHaveBeenCalled();
    expect((appState as any).pushMessage).not.toHaveBeenCalled();
    expect(mockTemplates.setFolderTemplate).not.toHaveBeenCalled();
    expect(mockProjectTemplates.overwriteFromTemplate).not.toHaveBeenCalled();
    expect(agentProjectMakingNow()).toBe(false);
  });

  test('조용한 판정에서 막히면(템플릿 목록 미로드·읽기 실패) 사람 화면 안내(confirmWritable) 없이 거부 — 폴더도 만들지 않음', async () => {
    for (const [key, value, store] of [
      ['templatesLoaded', false, 'templates'],
      ['templatesFailed', true, 'templates'],
      ['ptLoaded', false, 'project-templates'],
      ['ptFailed', true, 'project-templates'],
    ] as const) {
      resetApp();
      mockState[key] = value;
      expect(batchWriteBlockedNow()).toEqual([store]);
      const out = await batchCreateProjectsForAgent({ target: { kind: 'new', folder: '새', sourceTemplateId: 't1' }, items: [{ baseName: '씬1', sceneTemplateName: '씬1' }], startedAt: 0 });
      expect(out).toEqual({ ok: false, changed: false, refusal: 'not-writable', detail: store });
      expect(mockLog).toEqual([]);
      expect(agentProjectMakingNow()).toBe(false);
    }
  });

  test('쓰기 가능 확인이 거부하면 폴더·사본·프로젝트를 만들기 전에 멈춤(재스캔도 안 함)', async () => {
    mockState.confirmOk = false;
    const out = await batchCreateProjectsForAgent({ target: { kind: 'new', folder: '새', sourceTemplateId: 't1' }, items: [{ baseName: '씬1', sceneTemplateName: '씬1' }], startedAt: 0 });
    expect(out).toMatchObject({ ok: false, refusal: 'confirm-declined' });
    expect(mockLog).toEqual(['confirmWritable']);
    expect(mockSession.createFolder).not.toHaveBeenCalled();
  });

  test('새 폴더: 쓰기 가능 확인 → 재스캔 → 폴더 → 사본(폴더 기본 (경로), folderLocal) → 방금 만든 사본에만 덮기 → 지정 → 만들기', async () => {
    const out = okOf(
      await batchCreateProjectsForAgent({
        target: { kind: 'new', folder: '상위/새', sourceTemplateId: 't1' },
        items: [{ baseName: '씬1', sceneTemplateName: '씬1' }],
        startedAt: 0,
      }),
    );
    expect(mockLog).toEqual([
      'confirmWritable',
      'update',
      'createFolder:상위/새',
      'ptCreate:폴더 기본 (상위/새):true',
      'overwrite:copy1<-t1',
      'setFolderTemplate:상위/새:copy1',
      // 이름 「씬1」은 씬 템플릿 프로젝트와 겹치므로 _1
      'fromTemplate:copy1:씬1_1:true:-:씬1',
      'move:씬1_1:상위/새',
    ]);
    expect(out).toMatchObject({
      changed: true,
      createdFolder: '상위/새',
      createdParentFolders: ['상위'],
      createdFolderTemplate: { id: 'copy1', name: '폴더 기본 (상위/새)' },
      folderTemplateFilled: true,
      folderTemplateAssigned: true,
      created: [{ name: '씬1_1', folder: '상위/새', sceneTemplate: '씬1' }],
    });
    // 덮는 대상은 방금 만든 사본뿐
    expect(mockProjectTemplates.overwriteFromTemplate.mock.calls).toEqual([['copy1', 't1']]);
  });

  test('새 폴더 준비가 중간에 실패하면 그 단계에서 멈추고 프로젝트는 0개, 남은 것을 기록(정리하지 않음)', async () => {
    const cases: [string, string, object][] = [
      ['createFolderThrows', 'folder', { folderTemplateFilled: false }],
      ['copyThrows', 'template-copy', { createdFolder: '새', folderTemplateFilled: false }],
      ['fillThrows', 'template-fill', { createdFolder: '새', createdFolderTemplate: { id: 'copy1', name: '폴더 기본 (새)' }, folderTemplateFilled: false }],
      ['assignThrows', 'assign', { createdFolder: '새', createdFolderTemplate: { id: 'copy1', name: '폴더 기본 (새)' }, folderTemplateFilled: true }],
      ['assignSilent', 'assign', { createdFolder: '새', folderTemplateFilled: true }],
    ];
    for (const [flag, step, expected] of cases) {
      resetApp();
      mockState[flag] = true;
      const out = okOf(
        await batchCreateProjectsForAgent({ target: { kind: 'new', folder: '새', sourceTemplateId: 't1' }, items: [{ baseName: '씬1', sceneTemplateName: '씬1' }], startedAt: 0 }),
      );
      expect({ flag, step: out.setupFailed?.step }).toEqual({ flag, step });
      // 사본을 만들기 전에 멈췄으면 사본 칸이 없다
      if (step === 'folder' || step === 'template-copy') expect(out.createdFolderTemplate).toBeUndefined();
      expect(out).toMatchObject({ created: [], failed: [], notStarted: [{ sceneTemplate: '씬1' }], folderTemplateAssigned: false, ...expected });
      expect(mockSession.createSessionFromProjectTemplate).not.toHaveBeenCalled();
      expect(agentProjectMakingNow()).toBe(false);
    }
    expect(mockSession.createFolder).toHaveBeenCalled();
  });

  test('새 폴더가 재스캔 뒤 이미 있으면(대소문자만 다른 것 포함) 아무것도 만들지 않음', async () => {
    mockState.afterScan = () => (mockState.folders = [...mockState.folders, 'work']);
    const out = await batchCreateProjectsForAgent({ target: { kind: 'new', folder: 'Work', sourceTemplateId: 't1' }, items: [{ baseName: '씬1', sceneTemplateName: '씬1' }], startedAt: 0 });
    expect(out).toEqual({ ok: false, changed: false, refusal: 'folder-exists', detail: 'work' });
    expect(mockSession.createFolder).not.toHaveBeenCalled();
    expect(mockProjectTemplates.create).not.toHaveBeenCalled();
  });

  test('setUpNewBatchFolder: 원본이 폴더 전용 사본이거나 없으면 거부, 덮는 대상 id 를 인자로 받지 않는다', async () => {
    expect(await setUpNewBatchFolder('새', 'f1')).toEqual({ ok: false, refusal: 'template-missing', detail: 'f1' });
    expect(await setUpNewBatchFolder('새', 'gone')).toEqual({ ok: false, refusal: 'template-missing', detail: 'gone' });
    expect(setUpNewBatchFolder.length).toBe(2);
    expect(mockSession.createFolder).not.toHaveBeenCalled();
  });

  test('이미 있는 폴더: 폴더가 없어짐 / 기본 템플릿 지정이 바뀜 / 템플릿이 없어짐 = 거부', async () => {
    const items = [{ baseName: '씬1', sceneTemplateName: '씬1' }];
    mockState.afterScan = () => (mockState.folders = []);
    expect(await batchCreateProjectsForAgent(existingReq(items))).toMatchObject({ refusal: 'folder-missing' });
    resetApp();
    mockState.folderTemplates = { 폴더: { templateId: 't1' } };
    expect(await batchCreateProjectsForAgent(existingReq(items))).toMatchObject({ refusal: 'template-changed' });
    resetApp();
    mockState.templates = [];
    expect(await batchCreateProjectsForAgent(existingReq(items))).toMatchObject({ refusal: 'template-missing' });
    expect(mockSession.createSessionFromProjectTemplate).not.toHaveBeenCalled();
  });

  test('`_n` — 대소문자 무시·등록된 물리 폴더·이번 호출에서 정한 이름을 모두 피한다', async () => {
    mockState.names = ['a', '씬1', '씬2'];
    mockDirs.set('A_1', 'A_1__abcd');
    const out = okOf(
      await batchCreateProjectsForAgent(
        existingReq([
          { baseName: 'A', sceneTemplateName: '씬1' },
          { baseName: 'A', sceneTemplateName: '씬2' },
        ]),
      ),
    );
    expect(out.created.map((c) => c.name)).toEqual(['A_2', 'A_3']);
    expect(resolveAgentBatchName('x', () => false)).toBe('x');
    expect(resolveAgentBatchName('x', (n) => n === 'x' || n === 'x_1')).toBe('x_2');
  });

  test('한 항목이 실패해도 다음 항목은 계속, 실패한 이름은 다시 쓰지 않음(정리하지 않음)', async () => {
    mockState.failNames = ['씬1_1'];
    const out = okOf(
      await batchCreateProjectsForAgent(
        existingReq([
          { baseName: '씬1', sceneTemplateName: '씬1' },
          { baseName: '씬2', sceneTemplateName: '씬2' },
        ]),
      ),
    );
    expect(out.failed).toEqual([{ name: '씬1_1', error: 'template fail' }]);
    expect(out.created.map((c) => c.name)).toEqual(['씬2_1']);
    expect(out.changed).toBe(true);
  });

  test('취소·시간 여유 — 다음 항목을 시작하지 않고 notStarted 에 id·이름으로', async () => {
    const items = [
      { baseName: '갑_씬1', charPresetId: 'c1', charPresetName: '갑', sceneTemplateName: '씬1' },
      { baseName: '을_씬1', charPresetId: 'c2', charPresetName: '을', sceneTemplateName: '씬1' },
    ];
    const ac = new AbortController();
    mockState.onFromTemplate = () => ac.abort();
    const c = okOf(await batchCreateProjectsForAgent(existingReq(items), ac.signal));
    expect(c).toMatchObject({ cancelled: true, stoppedForTime: false, notStarted: [{ characterPreset: 'c2', sceneTemplate: '씬1' }] });
    expect(c.created).toHaveLength(1);

    resetApp();
    let now = 0;
    setAgentBatchClockForTest(() => now);
    mockState.onFromTemplate = () => (now = PROJECT_BATCH_TIME_BUDGET_MS);
    const t = okOf(await batchCreateProjectsForAgent(existingReq(items)));
    expect(t).toMatchObject({ cancelled: false, stoppedForTime: true, notStarted: [{ characterPreset: 'c2', sceneTemplate: '씬1' }] });
    expect(t.created).toHaveLength(1);

    resetApp();
    const pre = new AbortController();
    pre.abort();
    expect(await batchCreateProjectsForAgent(existingReq(items), pre.signal)).toMatchObject({ ok: false, refusal: 'cancelled' });
    expect(mockLog).toEqual([]);
  });

  test('진행 중 표시: 다른 만들기 중이면 거부, 끝나면(성공·거부·던짐) 항상 내려감', async () => {
    expect(beginAgentProjectMaking()).toBe(true);
    expect(await batchCreateProjectsForAgent(existingReq([{ baseName: '씬1', sceneTemplateName: '씬1' }]))).toMatchObject({ refusal: 'in-progress' });
    endAgentProjectMaking();
    mockState.updateThrows = true;
    expect(await batchCreateProjectsForAgent(existingReq([{ baseName: '씬1', sceneTemplateName: '씬1' }]))).toMatchObject({ refusal: 'rescan-failed' });
    expect(agentProjectMakingNow()).toBe(false);
    resetApp();
    mockTemplates.confirmWritable.mockImplementationOnce(async () => {
      throw new Error('boom');
    });
    expect(await batchCreateProjectsForAgent(existingReq([{ baseName: '씬1', sceneTemplateName: '씬1' }]))).toMatchObject({ refusal: 'not-writable' });
    expect(agentProjectMakingNow()).toBe(false);
    resetApp();
    mockSession.getOrderedFolders.mockImplementationOnce(() => {
      throw new Error('kaboom');
    });
    expect(await batchCreateProjectsForAgent(existingReq([{ baseName: '씬1', sceneTemplateName: '씬1' }]))).toMatchObject({ refusal: 'unexpected', detail: 'kaboom' });
    expect(agentProjectMakingNow()).toBe(false);
  });

  test('항목 동기 구간(이름 정하기 → 검사 → 서비스 시작)과 새 폴더 준비의 첫 동기 구간 사이에 await 가 없다(소스 대조)', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'agentProjectBatchApp.ts'), 'utf8');
    // 주석은 빼고 코드만 본다(설명 주석에 「await 없음」이라는 말이 있다)
    const between = (a: string, b: string) => {
      const s = src.indexOf(a);
      const e = src.indexOf(b, s + 1);
      expect(s).toBeGreaterThan(0);
      expect(e).toBeGreaterThan(s);
      return src
        .slice(s, e)
        .split(/\r?\n/)
        .map((l) => l.replace(/\/\/.*$/, ''))
        .join('\n');
    };
    const item = between('// ── 항목 동기 구간:', '// ── 항목 동기 구간 끝 ──');
    expect(item).toContain('resolveAgentBatchName(');
    expect(item).toContain('nameBlockedNow(');
    expect(item).toContain('createSessionFromProjectTemplate(');
    expect(item).not.toMatch(/\bawait\b/);
    const setup = between('// ── 재스캔 뒤 동기: 폴더가 지금도 없다', '// ── 동기 구간 끝 ──');
    expect(setup).toContain('sessionService.createFolder(folder)');
    expect(setup).not.toMatch(/\bawait\b/);
    // 서비스의 일괄 생성 함수를 통째로 부르지 않는다(겹침 판정이 대소문자 구분·시작 때 한 번)
    expect(src).not.toMatch(/batchCreateFromTemplate\(/);
  });

  test('projectBatchAxesForAgent — 사람 탭과 같은 읽기(캐릭터 프리셋은 읽혀 있지 않으면 load), 폴더 자신의 기본 템플릿만, 아무것도 쓰지 않음', async () => {
    mockState.charLoaded = false;
    const info: AgentBatchAxisInfo = await projectBatchAxesForAgent('폴더');
    expect(mockLog).toEqual(['chars.load', 'templates.ensureLoaded', 'projectTemplates.ensureLoaded']);
    expect(info).toEqual({
      characterPresets: { loaded: true, list: [{ id: 'c1', name: '갑', folder: '팀' }, { id: 'c2', name: '을' }] },
      sceneTemplates: { loaded: true, list: ['씬1', '씬2'] },
      projectTemplates: { loaded: true, list: [{ id: 't1', name: '틀 하나' }] },
      folderTemplate: { assigned: true, template: { id: 'f1', name: '폴더 기본 (폴더)' } },
      writeBlocked: [],
    });
    // 하위 폴더는 조상의 기본 템플릿을 보지 않는다
    expect((await projectBatchAxesForAgent('폴더/아래')).folderTemplate).toEqual({ assigned: false });
    mockState.charFailed = true;
    expect((await projectBatchAxesForAgent(undefined)).characterPresets).toEqual({ loaded: false, list: [] });
    for (const fn of [mockSession.createFolder, mockProjectTemplates.create, mockTemplates.setFolderTemplate, mockTemplates.confirmWritable]) {
      expect(fn).not.toHaveBeenCalled();
    }
  });
});

// ── 정의(순수) ──

const okWrite: AgentWriteReadiness = { projectOpen: false, readOnlyMirror: false, lockMine: false, resourceBusy: false, editingScenes: [] };

function snapOf(over: Partial<AgentProjectListSnapshot> = {}): AgentProjectListSnapshot {
  return {
    listState: 'ready',
    names: ['A', '씬1', '씬2'],
    folderOf: { A: '폴더', 씬1: '', 씬2: '' },
    folders: [{ path: '폴더' }, { path: 'Work' }],
    favorites: [],
    sceneTemplates: ['씬1', '씬2'],
    hidden: [],
    templatesUnavailable: false,
    recent: [],
    current: null,
    ...over,
  };
}

const infoOf = (over: Partial<AgentBatchAxisInfo> = {}): AgentBatchAxisInfo => ({
  characterPresets: {
    loaded: true,
    list: [
      { id: 'c1', name: '갑', folder: '팀' },
      { id: 'c2', name: '을' },
      { id: 'c3', name: '병' },
      { id: 'c4', name: '정' },
      { id: 'c5', name: '무' },
      { id: 'cs', name: '가/나' },
      { id: 'cA', name: 'A' },
    ],
  },
  sceneTemplates: { loaded: true, list: ['씬1', '씬2', '씬3', '씬4', '씬5'] },
  projectTemplates: { loaded: true, list: [{ id: 't1', name: '틀 하나' }] },
  folderTemplate: { assigned: true, template: { id: 'f1', name: '폴더 틀' } },
  writeBlocked: [],
  ...over,
});

function pureHarness(opts: { info?: AgentBatchAxisInfo; outcome?: (req: AgentBatchCreateRequest) => AgentBatchCreateOutcome } = {}) {
  const recorded: AgentWorkspaceAppliedActivity[] = [];
  const reqs: AgentBatchCreateRequest[] = [];
  const state = { snap: snapOf() };
  const writer = {
    resourceBusyNow: () => false,
    isWindowHidden: () => false,
    flushHiddenWindow: async () => {},
    recordApplied: () => {},
    recordWorkspaceApplied: (rec: AgentWorkspaceAppliedActivity) => recorded.push(rec),
    projectBusyByName: () => false,
    projectBatchAxes: jest.fn(async () => opts.info ?? infoOf()),
    batchCreateProjects: jest.fn(async (req: AgentBatchCreateRequest) => {
      reqs.push(req);
      return (
        opts.outcome?.(req) ?? {
          ok: true,
          changed: true,
          ...(req.target.kind === 'new' ? { createdFolder: req.target.folder, createdFolderTemplate: { id: 'copy1', name: `폴더 기본 (${req.target.folder})` } } : {}),
          createdSubfolders: [],
          created: req.items.map((i) => ({ name: i.baseName, folder: req.target.folder })),
          failed: [],
          notStarted: [],
          cancelled: false,
          stoppedForTime: false,
        }
      );
    }),
  } as unknown as AgentWriteOps;
  const deps = {
    getSession: () => undefined,
    projectList: () => state.snap,
    writer,
  } as unknown as AgentReadDeps;
  const ctx: ActionContext<AgentReadDeps> = { platform: 'desktop', deps, write: okWrite, connection: 'mcp' };
  const reg = createActionRegistry<AgentReadDeps>([PROJECT_BATCH_CREATE_DEF as any]);
  const call = (args: unknown, mode: 'plan' | 'edit-auto' | 'auto' = 'auto') => callEndpointAction(reg, 'project_batch_create', args, ctx, mode);
  return { recorded, reqs, state, writer, call };
}

const data = (r: any) => r.structuredContent ?? JSON.parse(r.content[0].text);

describe('project_batch_create — 정의', () => {
  test('등록 검사·종류 create·범위 workspace·확인 없음·trash, annotations 는 create 의 값', () => {
    expect(() => validateActionDef(PROJECT_BATCH_CREATE_DEF as any)).not.toThrow();
    const d = PROJECT_BATCH_CREATE_DEF;
    expect({ kind: d.kind, scope: d.scope, humanConfirm: d.humanConfirm, recovery: d.recovery }).toEqual({
      kind: 'create',
      scope: 'workspace',
      humanConfirm: false,
      recovery: 'trash',
    });
    expect(annotationsForDef(d as any)).toEqual(annotationsForKind('create'));
    expect(JSON.stringify(d.inputSchema)).not.toMatch(/\$ref|oneOf|anyOf|allOf|nullable/);
    expect(d.description).toContain('sceneTemplate');
  });

  test('입력 오류 — folder/newFolder 정확히 하나, folder + template 불가, newFolder 는 template 필수, 최상위 불가, 축 둘 다 비면 불가, 중복 불가', () => {
    const p = (args: unknown) => () => PROJECT_BATCH_CREATE_DEF.parse(args);
    const axes = { sceneTemplates: ['씬1'] };
    for (const bad of [
      { ...axes },
      { folder: '폴더', newFolder: '새', template: 't1', ...axes },
      { folder: '폴더', template: 't1', ...axes },
      { newFolder: '새', ...axes },
      { folder: '', ...axes },
      { newFolder: '', template: 't1', ...axes },
      { folder: '폴더' },
      { folder: '폴더', characterPresets: [], sceneTemplates: [] },
      { folder: '폴더', sceneTemplates: ['씬1', '씬1'] },
      { folder: '폴더', characterPresets: ['c1', 'c1'] },
      { folder: '폴더', sceneTemplates: [''] },
      { folder: '폴더', sceneTemplates: '씬1' },
      { folder: '폴더', subfolderByCharacter: 'yes', ...axes },
      { folder: '폴더', name: 'x', ...axes },
    ]) {
      expect(p(bad)).toThrow(ActionInputError);
    }
    expect(PROJECT_BATCH_CREATE_DEF.parse({ folder: '폴더', ...axes })).toEqual({ folder: '폴더', characterPresets: [], sceneTemplates: ['씬1'], subfolderByCharacter: true });
    expect(PROJECT_BATCH_CREATE_DEF.parse({ newFolder: '새', template: 't1', characterPresets: ['c1'], subfolderByCharacter: false })).toEqual({
      newFolder: '새',
      template: 't1',
      characterPresets: ['c1'],
      sceneTemplates: [],
      subfolderByCharacter: false,
    });
  });

  test('계획 모드 = 미리보기 — 만들 프로젝트·새 폴더·새 템플릿 사본·베이스, 이름이 달라질 수 있다는 안내, 실행기의 만들기는 부르지 않음', async () => {
    const h = pureHarness();
    const r = await h.call({ newFolder: '새', template: 't1', characterPresets: ['c1', 'c2'], sceneTemplates: ['씬1'] }, 'plan');
    expect(r.isError).toBeFalsy();
    const d = data(r);
    expect(d).toMatchObject({
      preview: true,
      count: 2,
      wouldCreate: [
        { name: '갑_씬1', folder: '새/갑', characterPreset: '갑', sceneTemplate: '씬1' },
        { name: '을_씬1', folder: '새/을', characterPreset: '을', sceneTemplate: '씬1' },
      ],
      newFolders: ['새', '새/갑', '새/을'],
      newFolderTemplate: { name: '폴더 기본 (새)', copiedFrom: '틀 하나' },
      baseTemplate: { source: 'new-folder-copy', from: { id: 't1', name: '틀 하나' }, name: '폴더 기본 (새)', folder: '새' },
    });
    expect(d.note).toContain(PROJECT_BATCH_NAMES_NOTE);
    expect(d.note).toContain(PROJECT_BATCH_BASE_NOTE);
    expect(h.writer.batchCreateProjects).not.toHaveBeenCalled();
    expect(h.recorded).toEqual([]);
    // 이미 있는 폴더 — 그 폴더 자신의 기본 템플릿이 베이스, 이름 겹침은 _1(지금 목록 기준)
    const e = data(await h.call({ folder: '폴더', sceneTemplates: ['씬1'] }, 'plan'));
    expect(e.wouldCreate).toEqual([{ name: '씬1_1', folder: '폴더', sceneTemplate: '씬1' }]);
    expect(e.baseTemplate).toEqual({ source: 'folder-default', id: 'f1', name: '폴더 틀', folder: '폴더' });
    expect(e.newFolderTemplate).toBeNull();
  });

  test('실행 — 실행기에 대상·항목·시작 시각을 넘기고, 결과 모양과 기록(라벨·createdBatch) 하나', async () => {
    const h = pureHarness();
    const r = await h.call({ newFolder: '새', template: 't1', characterPresets: ['c1'], sceneTemplates: ['씬1', '씬2'] });
    expect(r.isError).toBeFalsy();
    expect(h.reqs).toHaveLength(1);
    expect(h.reqs[0].target).toEqual({ kind: 'new', folder: '새', sourceTemplateId: 't1' });
    expect(h.reqs[0].items).toEqual([
      { baseName: '갑_씬1', charPresetId: 'c1', charPresetName: '갑', sceneTemplateName: '씬1', subfolder: '갑' },
      { baseName: '갑_씬2', charPresetId: 'c1', charPresetName: '갑', sceneTemplateName: '씬2', subfolder: '갑' },
    ]);
    expect(typeof h.reqs[0].startedAt).toBe('number');
    const d = data(r);
    for (const k of ['createdFolder', 'createdFolderTemplate', 'createdSubfolders', 'created', 'failed', 'notStarted', 'cancelled', 'stoppedForTime', 'listRevision']) {
      expect(d).toHaveProperty(k);
    }
    expect(d.count).toBe(2);
    expect(d.note).toContain(PROJECT_BATCH_NOT_OPENED_NOTE);
    expect(h.recorded).toHaveLength(1);
    expect(h.recorded[0]).toMatchObject({
      tool: 'project_batch_create',
      label: projectBatchLabel(2, '새'),
      targets: ['갑_씬1', '갑_씬2'],
      createdBatch: { projects: 2, newFolder: '새', folders: ['새'], folderTemplate: '폴더 기본 (새)' },
    });
    expect(projectBatchLabel(2, '새')).toBe('에이전트: 여러 개 만들기: 2개 · 폴더 「새」');
    expect(projectBatchFolderTemplateName('a/b')).toBe('폴더 기본 (a/b)');
  });

  test('조합이 20개를 넘으면 하나도 만들지 않음', async () => {
    const h = pureHarness();
    const r = await h.call({ folder: '폴더', characterPresets: ['c1', 'c2', 'c3', 'c4', 'c5'], sceneTemplates: ['씬1', '씬2', '씬3', '씬4', '씬5'] });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain('25개');
    expect(h.writer.batchCreateProjects).not.toHaveBeenCalled();
  });

  test('모르는 캐릭터 프리셋 id·씬 템플릿·템플릿 id 는 고를 수 있는 목록과 함께 거부', async () => {
    const h = pureHarness();
    const r = await h.call({ folder: '폴더', characterPresets: ['zz'], sceneTemplates: ['없음'] });
    expect(r.isError).toBe(true);
    expect(r.structuredContent).toMatchObject({
      ok: false,
      unknownCharacterPresets: ['zz'],
      unknownSceneTemplates: ['없음'],
      sceneTemplates: ['씬1', '씬2', '씬3', '씬4', '씬5'],
    });
    expect((r.structuredContent as any).characterPresets[0]).toEqual({ id: 'c1', name: '갑', folder: '팀' });
    const t = await h.call({ newFolder: '새', template: 'nope', sceneTemplates: ['씬1'] });
    expect(t.isError).toBe(true);
    expect(t.structuredContent).toMatchObject({ projectTemplates: [{ id: 't1', name: '틀 하나' }] });
    expect(h.writer.batchCreateProjects).not.toHaveBeenCalled();
  });

  test('대상 폴더 — 없는 폴더·자신의 기본 템플릿 없음·새 폴더가 이미 있음(대소문자만 다름)·저장 막힘·축 읽기 실패는 거부', async () => {
    expect((await pureHarness().call({ folder: '없음', sceneTemplates: ['씬1'] })).isError).toBe(true);
    const noOwn = await pureHarness({ info: infoOf({ folderTemplate: { assigned: false } }) }).call({ folder: '폴더', sceneTemplates: ['씬1'] });
    expect(noOwn.content[0].text).toContain('상위 폴더의 기본 템플릿은 쓰지 않습니다');
    const exists = await pureHarness().call({ newFolder: 'work', template: 't1', sceneTemplates: ['씬1'] });
    expect(exists.content[0].text).toContain('Work');
    const blocked = await pureHarness({ info: infoOf({ writeBlocked: ['templates'] }) }).call({ folder: '폴더', sceneTemplates: ['씬1'] });
    expect(blocked.content[0].text).toContain('저장할 수 없는');
    const noChars = await pureHarness({ info: infoOf({ characterPresets: { loaded: false, list: [] } }) }).call({ folder: '폴더', characterPresets: ['c1'] });
    expect(noChars.content[0].text).toContain('전역 캐릭터 프리셋 목록을 읽지 못해');
  });

  test('하위 폴더·이름 규칙 — 걸린 조합을 모두 나열하고 하나도 만들지 않음, 하위 폴더 문제면 subfolderByCharacter: false 힌트', async () => {
    const h = pureHarness();
    // 프리셋 이름에 / → 하위 폴더 불가
    const sub = await h.call({ folder: '폴더', characterPresets: ['cs'] });
    expect(sub.isError).toBe(true);
    expect(sub.content[0].text).toContain('가/나');
    expect(sub.content[0].text).toContain('subfolderByCharacter: false');
    // 프리셋 이름 = 기존 프로젝트 이름 → 하위 폴더 「폴더/A」 불가(같은 이름의 프로젝트)
    const clash = await h.call({ folder: '폴더', characterPresets: ['cA'], sceneTemplates: ['씬1'] });
    expect(clash.isError).toBe(true);
    expect(clash.content[0].text).toContain('subfolderByCharacter: false');
    // 하위 폴더 없이 — 이름 「가/나」 는 프로젝트 이름 규칙에 걸림(힌트는 조합 빼기)
    const name = await h.call({ folder: '폴더', characterPresets: ['cs'], subfolderByCharacter: false });
    expect(name.isError).toBe(true);
    expect(name.content[0].text).toContain('「가/나」');
    expect(name.content[0].text).not.toContain('subfolderByCharacter: false');
    expect(h.writer.batchCreateProjects).not.toHaveBeenCalled();
  });

  test('결과 — 일부만 만듦·시간 초과·취소·폴더 이동 실패 안내, 0개면 오류 표시(새 폴더 준비 실패는 남은 것 기록)', async () => {
    const partial = pureHarness({
      outcome: () => ({
        ok: true,
        changed: true,
        createdSubfolders: [],
        created: [{ name: '씬1_1', folder: '', sceneTemplate: '씬1', moveError: 'x' }],
        failed: [],
        notStarted: [{ sceneTemplate: '씬2' }],
        cancelled: false,
        stoppedForTime: true,
      }),
    });
    const r = await partial.call({ folder: '폴더', sceneTemplates: ['씬1', '씬2'] });
    expect(r.isError).toBeFalsy();
    const d = data(r);
    expect(d.stoppedForTime).toBe(true);
    expect(d.notStarted).toEqual([{ sceneTemplate: '씬2' }]);
    expect(d.note).toContain('2개 중 1개');
    expect(d.note).toContain('moveError');
    expect(partial.recorded[0].createdBatch).toEqual({ projects: 1, folders: [] });

    const setup = pureHarness({
      outcome: () => ({
        ok: true,
        changed: true,
        createdFolder: '새',
        createdFolderTemplate: { id: 'copy1', name: '폴더 기본 (새)' },
        folderTemplateFilled: false,
        folderTemplateAssigned: false,
        setupFailed: { step: 'template-fill', error: 'fill fail' },
        createdSubfolders: [],
        created: [],
        failed: [],
        notStarted: [{ sceneTemplate: '씬1' }],
        cancelled: false,
        stoppedForTime: false,
      }),
    });
    const s = await setup.call({ newFolder: '새', template: 't1', sceneTemplates: ['씬1'] });
    expect(s.isError).toBe(true);
    const sd = data(s);
    expect(sd.setupFailed).toEqual({ step: 'template-fill', error: 'fill fail' });
    expect(sd.note).toContain('빈 사본');
    // 프로젝트는 없어도 폴더·사본이 남았으면 기록 하나(알림은 createdFoldersOnly)
    expect(setup.recorded).toHaveLength(1);
    expect(setup.recorded[0].createdBatch).toEqual({ projects: 0, newFolder: '새', folders: ['새'], folderTemplate: '폴더 기본 (새)' });

    const refused = pureHarness({ outcome: () => ({ ok: false, changed: false, refusal: 'confirm-declined' }) });
    const f = await refused.call({ folder: '폴더', sceneTemplates: ['씬1'] });
    expect(f.isError).toBe(true);
    expect(refused.recorded).toEqual([]);
  });
});

describe('알림 — 여러 개 만들기는 한 건, 되돌리기 단추 없음, 「N건 고쳤습니다」에 세지 않음', () => {
  const notifier = (attended: () => boolean, onWake?: (fn: () => void) => void) => {
    const notes: { text: string; action?: ToastAction }[] = [];
    const n = createAgentActivityNotifier({
      attended,
      onAttend: (fn) => {
        onWake?.(fn);
        return () => {};
      },
      notify: (text, action) => notes.push(action ? { text, action } : { text }),
      curSession: () => undefined,
      service: { entries: () => ({ past: [], future: [] }) },
      flushEdit: () => {},
      undo: () => {},
    });
    return { n, notes };
  };

  test('문구 — 프로젝트 N개(새 폴더면 뒤에 폴더), 프로젝트 없이 폴더·사본만', () => {
    const { n, notes } = notifier(() => true);
    n.reportWorkspace({ tool: 'project_batch_create', label: projectBatchLabel(3, '새'), createdBatch: { projects: 3, newFolder: '새', folders: ['새'] } });
    n.reportWorkspace({ tool: 'project_batch_create', label: projectBatchLabel(2), createdBatch: { projects: 2, folders: [] } });
    n.reportWorkspace({
      tool: 'project_batch_create',
      label: projectBatchLabel(0, '새'),
      createdBatch: { projects: 0, newFolder: '새', folders: ['새'], folderTemplate: '폴더 기본 (새)' },
    });
    expect(notes).toEqual([
      { text: '에이전트가 만들었습니다: 프로젝트 3개 · 폴더 「새」' },
      { text: '에이전트가 만들었습니다: 프로젝트 2개' },
      { text: '에이전트가 폴더 「새」와 폴더 전용 템플릿 사본 「폴더 기본 (새)」를 만들었지만 프로젝트는 하나도 만들지 못했습니다' },
    ]);
    expect(AGENT_ACTIVITY_TEXT.createdMany(1)).toBe('에이전트가 만들었습니다: 프로젝트 1개');
    expect(AGENT_ACTIVITY_TEXT.createdFoldersOnly(['a', 'b'])).toBe('에이전트가 폴더 「a」·「b」를 만들었지만 프로젝트는 하나도 만들지 못했습니다');
  });

  test('자리를 비운 사이 — 여러 개 만들기는 한 건으로 따로, 편집 건수에는 세지 않음', () => {
    let here = false;
    let wake: (() => void) | undefined;
    const { n, notes } = notifier(
      () => here,
      (fn) => (wake = fn),
    );
    n.reportWorkspace({ tool: 'project_batch_create', label: projectBatchLabel(5), createdBatch: { projects: 5, folders: [] } });
    n.reportWorkspace({ tool: 'scene_arrange', label: '에이전트: 씬 추가: 1개' });
    n.reportWorkspace({ tool: 'scene_arrange', label: '에이전트: 씬 추가: 2개' });
    expect(notes).toEqual([]);
    here = true;
    wake?.();
    expect(notes).toEqual([{ text: AGENT_ACTIVITY_TEXT.createdMany(5) }, { text: AGENT_ACTIVITY_TEXT.many(2) }]);
  });
});
