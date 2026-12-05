// AI 에이전트 묶음 3 파트 3-6 — 이미지 포함 복제(project_create 의 source + includeImages: true — 옛 project_duplicate 의 includeImages, 긴 작업).
//   · 앱 쪽(models/agentProjectDeepCopyApp.ts): 세기(읽기만 — 서비스 복사와 같은 범위), 시작 전 거절(진행 중 작업·진행 중 표시·
//     사람이 일하는 중·원본·다른 창·예약·재스캔 뒤 같은 이름), 「재스캔 → 같은 동기 구간 → 서비스 호출」 사이에 await 없음(소스 검사 +
//     순서), 기다리지 않고 답함, 진행 창(우리 것일 때만 고치고 닫음·중단 단추 → 중단 표시), 끝맺음 세 갈래(성공·중단·실패)에서
//     진행 창·진행 중 표시·작업 기록이 정리되는지, 알림, 호출의 취소 신호와 무관하게 이어짐
//   · 정의(순수 agent/agentProjectCreate.ts 의 deep 단계): 가짜 실행기로 거절 사유(실행기 없음·세기 실패·여유 공간·예약·진행 중 작업),
//     계획 모드 미리보기, 시작 답(기록·알림 없음), includeImages false 는 종전 그대로
//   · 알림 갈래(agentActivity.ts reportNotice): 한 건씩·「N건 고쳤습니다」에서 빠짐·단추 없음

import * as fs from 'fs';
import * as path from 'path';

const mockLog: string[] = [];
const mockState: any = {};
const mockFs: Record<string, { files: Record<string, number | undefined>; dirs: string[] }> = {};

const mockSession: any = {
  list: jest.fn(() => mockState.names),
  update: jest.fn(async () => {
    mockLog.push('update');
    if (mockState.updateThrows) throw new Error('scan fail');
    if (mockState.afterScan) mockState.afterScan();
  }),
  get: jest.fn(async (name: string) => {
    mockLog.push(`get:${name}`);
    return { name, loaded: true };
  }),
  getFolderOf: jest.fn((name: string) => mockState.folderMap[name] ?? null),
  getOrderedFolders: jest.fn(() => mockState.folders),
  moveToFolder: jest.fn(async (name: string, folder: string) => {
    mockLog.push(`move:${name}:${folder}`);
    mockState.folderMap[name] = folder;
  }),
  duplicateSessionDeep: jest.fn((src: any, name: string, hooks: any) => {
    mockLog.push(`deep:${src.name}:${name}`);
    mockState.hooks = hooks;
    mockState.deepSource = src;
    return new Promise<void>((resolve, reject) => {
      mockState.finishCopy = (err?: unknown) => {
        if (err) reject(err);
        else {
          mockState.names = [...mockState.names, name];
          mockState.folderMap[name] = mockState.folderMap[src.name] ?? null;
          resolve();
        }
      };
    });
  }),
  evict: jest.fn(),
  entries: new Map<string, { state: string }>(),
};
const mockBackend: any = {
  queryProjectLock: jest.fn(async (name: string) => {
    mockLog.push(`query:${name}`);
    return (mockState.locks ?? {})[name] ?? { locked: false, mine: false };
  }),
  listFiles: jest.fn(async (p: string) => {
    const d = mockFs[p];
    if (!d) throw new Error(`없음: ${p}`);
    return [...Object.keys(d.files), ...d.dirs];
  }),
  listFilesWithStats: jest.fn(async (p: string) => {
    const d = mockFs[p];
    if (!d) throw new Error(`없음: ${p}`);
    return Object.entries(d.files).map(([name, size]) => ({ name, size, mtime: 0 }));
  }),
  getFreeSpace: jest.fn(async () => mockState.free ?? null),
  // 부르면 안 되는 것(세기는 읽기만)
  writeFile: jest.fn(),
  writeDataFile: jest.fn(),
  copyFile: jest.fn(),
  deleteDir: jest.fn(),
};
const mockTemplates: any = {
  isSceneTemplate: jest.fn((n: string) => (mockState.sceneTemplates ?? []).includes(n)),
  isHiddenProject: jest.fn((n: string) => (mockState.hidden ?? []).includes(n)),
};
const mockQueue: any = {
  projectQueueSnapshot: jest.fn(() => mockState.queue ?? { remains: {}, running: null }),
};
const mockDirs = new Map<string, string>();

jest.mock('..', () => ({
  get backend() {
    return mockBackend;
  },
  get sessionService() {
    return mockSession;
  },
  get templateService() {
    return mockTemplates;
  },
  get taskQueueService() {
    return mockQueue;
  },
  projectTemplateService: {},
}));
jest.mock('../AppService', () => {
  const state: any = {
    curSession: undefined,
    dialogs: [],
    progressDialog: undefined,
    pushMessage: jest.fn(),
  };
  // 실제 칸은 MobX 의 깊은 관찰 칸이라 넣은 객체를 다른 객체(관찰 객체)로 바꿔 담는다 — 여기서도 사본을 담아 같은 성질을 흉내 낸다
  // (넣은 객체와 읽은 객체를 견주는 코드는 이 흉내에서 진행이 멈추고 창이 닫히지 않아 테스트가 깨진다).
  state.setProgressDialog = jest.fn((d: any) => {
    state.progressDialog = d ? { ...d } : d;
  });
  return { appState: state };
});
jest.mock('../storageLayout', () => ({
  ...jest.requireActual('../storageLayout'),
  physicalDirOf: (name: string) => mockDirs.get(name),
}));
jest.mock('../agentProjectOpenApp', () => ({
  projectOpenBlocker: jest.fn(() => mockState.blocker ?? null),
}));
jest.mock('../agentActivityApp', () => ({
  recordAgentWorkspaceActivity: jest.fn((rec: any) => mockLog.push(`activity:${rec.createdProject}`)),
  notifyAgentWorkspaceNotice: jest.fn((text: string) => mockLog.push(`notice:${text}`)),
}));
jest.mock('../agentProjectListApp', () => ({
  readAgentProjectList: () => ({
    listState: 'ready',
    names: mockState.names,
    folderOf: {},
    folders: [],
    favorites: [],
    sceneTemplates: [],
    hidden: [],
    templatesUnavailable: false,
    recent: [],
    current: null,
    projectTemplates: [],
    projectTemplatesLoaded: true,
  }),
}));

import { appState } from '../AppService';
import { recordAgentWorkspaceActivity, notifyAgentWorkspaceNotice } from '../agentActivityApp';
import { inspectDeepCopyForAgent, startDeepDuplicateForAgent } from '../agentProjectDeepCopyApp';
import { agentProjectMakingNow, resetAgentProjectCreateForTest } from '../agentProjectCreateApp';
import { getAgentJob, requestAgentJobCancel, resetAgentJobsForTest, startAgentJob } from '../agentJobsApp';
import { DeepCopyCancelledError } from '../deepCopyHooks';
import { AGENT_ACTIVITY_TEXT, createAgentActivityNotifier } from '../agentActivity';
import { PROJECT_CREATE_DEF } from '../agent/agentProjectCreate';
import type { AgentProjectDeepStartOutcome, AgentProjectMakeOutcome } from '../agent/agentProjectCreate';
import {
  DEEP_COPY_SPACE_MARGIN_BYTES,
  DEEP_DUPLICATE_JOB_KIND,
  deepCopyNeededBytes,
  deepCopySpaceShort,
  projectDeepDuplicateLabel,
} from '../agent/agentProjectDeepCopy';
import type { AgentDeepCopyInspection } from '../agent/agentProjectDeepCopy';
import { createActionRegistry } from '../agent/agentActions';
import type { ActionContext, AgentWriteReadiness } from '../agent/agentActions';
import { callEndpointAction } from '../agent/agentEndpoint';
import type { AgentProjectListSnapshot, AgentReadDeps } from '../agent/agentReadTools';
import type { AgentWorkspaceAppliedActivity, AgentWriteOps } from '../agent/agentWriteShared';
import { agentJobsPort } from '../agentJobsApp';
import type { ToastAction } from '../toastKind';

const flush = async () => {
  for (let i = 0; i < 10; i += 1) await Promise.resolve();
};

function seedFs() {
  for (const k of Object.keys(mockFs)) delete mockFs[k];
  mockFs['outs/A'] = { files: { 'a.png': 100, 'b.png': 200 }, dirs: ['S1'] };
  mockFs['outs/A/S1'] = { files: { 'c.png': 300, '.thumb': 4 }, dirs: [] };
  mockFs['vibes/A'] = { files: { 'v.png': 50 }, dirs: [] };
}

function resetApp() {
  mockLog.length = 0;
  Object.keys(mockState).forEach((k) => delete mockState[k]);
  Object.assign(mockState, {
    names: ['A', 'B'],
    folders: ['폴더'],
    folderMap: { A: '폴더' } as Record<string, string | null>,
  });
  mockSession.entries = new Map();
  mockDirs.clear();
  seedFs();
  (appState as any).curSession = undefined;
  (appState as any).progressDialog = undefined;
  resetAgentProjectCreateForTest();
  resetAgentJobsForTest();
  jest.clearAllMocks();
}

const req = (over: Partial<{ name: string }> = {}) => ({ source: 'A', ...over, images: { files: 5, bytes: 654 } });

const started = (o: AgentProjectDeepStartOutcome) => {
  if (!o.ok) throw new Error(`시작 안 됨: ${o.refusal} ${o.detail ?? ''}`);
  return o;
};

describe('앱 쪽 — 세기(inspectDeepCopyForAgent)', () => {
  beforeEach(resetApp);

  test('서비스 복사와 같은 범위(뿌리 6종 중 있는 것·하위 폴더·점 파일)를 읽기만 해서 센다', async () => {
    mockState.free = 10_000_000_000;
    expect(await inspectDeepCopyForAgent('A')).toEqual({ files: 5, bytes: 654, freeBytes: 10_000_000_000 });
    for (const fn of ['writeFile', 'writeDataFile', 'copyFile', 'deleteDir']) expect(mockBackend[fn]).not.toHaveBeenCalled();
  });

  test('크기를 모르는 파일이 있으면 bytes null, 여유 공간 조회가 null·던짐이면 freeBytes null', async () => {
    mockFs['vibes/A'].files['w.png'] = undefined;
    mockBackend.getFreeSpace.mockImplementationOnce(async () => {
      throw new Error('ipc');
    });
    expect(await inspectDeepCopyForAgent('A')).toEqual({ files: 6, bytes: null, freeBytes: null });
  });

  test('하위 폴더를 읽지 못하면 던진다(복사도 같은 곳에서 실패), 취소 신호면 그만둔다', async () => {
    mockFs['outs/A'].dirs = ['S1', 'gone'];
    await expect(inspectDeepCopyForAgent('A')).rejects.toThrow('없음');
    seedFs();
    const ctl = new AbortController();
    ctl.abort();
    await expect(inspectDeepCopyForAgent('A', ctl.signal)).rejects.toThrow('취소');
  });
});

describe('앱 쪽 — 시작(startDeepDuplicateForAgent)', () => {
  beforeEach(resetApp);

  test('순서: 일하는 중·원본 → 잠금 → 예약 → get → 재스캔 → (동기) 작업 기록·진행 창·서비스 호출 → 기다리지 않고 답함', async () => {
    const out = started(await startDeepDuplicateForAgent(req()));
    expect(out).toMatchObject({ ok: true, changed: false, name: 'A 복사본', folder: '폴더', images: { files: 5, bytes: 654 } });
    expect(mockLog).toEqual(['query:A', 'get:A', 'update', 'deep:A:A 복사본']);
    // 아직 복사 중 — 작업 기록 running, 진행 창 우리 것, 진행 중 표시 서 있음
    expect(getAgentJob(out.jobId)).toMatchObject({ kind: DEEP_DUPLICATE_JOB_KIND, status: 'running', progress: { done: 0, total: 5, unit: 'files' } });
    expect((appState as any).progressDialog).toMatchObject({ text: AGENT_ACTIVITY_TEXT.duplicateProgress('A'), done: 0, total: 5 });
    expect(typeof (appState as any).progressDialog.onCancel).toBe('function');
    expect(agentProjectMakingNow()).toBe(true);
    // 시작만 한 답에는 기록·알림 없음, 자동으로 열지 않음, evict 없음
    expect(recordAgentWorkspaceActivity).not.toHaveBeenCalled();
    expect(appState.curSession).toBeUndefined();
    expect(mockSession.evict).not.toHaveBeenCalled();
    mockState.finishCopy();
    await flush();
  });

  test('소스 검사: 「재스캔 뒤 같은 동기 구간」 표시와 서비스 호출 사이에 await 가 없다', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'agentProjectDeepCopyApp.ts'), 'utf8');
    const start = src.indexOf('// ── 재스캔 뒤 같은 동기 구간');
    const end = src.indexOf('// ── 동기 구간 끝 ──');
    expect(start).toBeGreaterThan(0);
    expect(end).toBeGreaterThan(start);
    const section = src.slice(start, end);
    expect(section).toContain('sessionService.duplicateSessionDeep(live, name, {');
    expect(section).toContain('nameBlockedNow(name, list)');
    expect(section).toContain('projectOpenBlocker()');
    expect(section).toContain('queueBlocked(source)');
    // 주석 줄(표시 문구에 「await 없음」이 들어 있음)은 빼고 코드만 본다
    const code = section
      .split(/\r?\n/)
      .filter((l) => !l.trim().startsWith('//'))
      .join('\n');
    expect(code).not.toMatch(/\bawait\b/);
    expect(code).not.toMatch(/\.then\(/);
    // 재스캔(await)은 그 바로 앞
    expect(src.slice(0, start)).toMatch(/await sessionService\.update\(\);\s*\} catch/);
  });

  test('열린 프로젝트가 원본이면 그 객체 그대로(get 하지 않음)', async () => {
    const live = { name: 'A', live: true };
    (appState as any).curSession = live;
    started(await startDeepDuplicateForAgent(req({ name: 'C' })));
    expect(mockSession.get).not.toHaveBeenCalled();
    expect(mockState.deepSource).toBe(live);
    mockState.finishCopy();
    await flush();
  });

  test('거절: 진행 중 작업(번호)·진행 중 표시·사람이 일하는 중·원본 없음·다른 창·예약 남음·진행 중 예약 — 서비스를 부르지 않고 진행 중 표시를 내린다', async () => {
    const other = startAgentJob(DEEP_DUPLICATE_JOB_KIND);
    if (!other.ok) throw new Error();
    expect(await startDeepDuplicateForAgent(req())).toEqual({ ok: false, changed: false, refusal: 'job-running', detail: other.job.jobId });
    other.job.finish('done');

    mockState.blocker = 'dialog';
    expect(await startDeepDuplicateForAgent(req())).toMatchObject({ refusal: 'human-busy', detail: 'dialog' });
    mockState.blocker = null;

    expect(await startDeepDuplicateForAgent({ ...req(), source: 'Z' })).toMatchObject({ refusal: 'not-found' });
    mockState.locks = { A: { locked: true, mine: false } };
    expect(await startDeepDuplicateForAgent(req())).toMatchObject({ refusal: 'other-window' });
    mockState.locks = {};
    mockState.queue = { remains: { A: 3 }, running: null };
    expect(await startDeepDuplicateForAgent(req())).toMatchObject({ refusal: 'queue-pending', detail: '남은 3장' });
    mockState.queue = { remains: {}, running: 'A' };
    expect(await startDeepDuplicateForAgent(req())).toMatchObject({ refusal: 'queue-pending', detail: '진행 중' });
    expect(mockSession.duplicateSessionDeep).not.toHaveBeenCalled();
    expect(agentProjectMakingNow()).toBe(false);
    expect((appState as any).progressDialog).toBeUndefined();
  });

  test('재스캔 뒤 같은 이름(대소문자만 다름)·등록된 물리 폴더·그 사이 사람이 일을 시작함·예약이 생김 → 거절(작업 기록·진행 창 없음)', async () => {
    mockState.afterScan = () => (mockState.names = [...mockState.names, 'c']);
    expect(await startDeepDuplicateForAgent(req({ name: 'C' }))).toMatchObject({ refusal: 'exists', detail: 'c' });
    mockState.afterScan = () => mockDirs.set('D', 'D__x');
    expect(await startDeepDuplicateForAgent(req({ name: 'D' }))).toMatchObject({ refusal: 'registered' });
    mockState.afterScan = () => (mockState.blocker = 'typing');
    expect(await startDeepDuplicateForAgent(req({ name: 'E' }))).toMatchObject({ refusal: 'human-busy', detail: 'typing' });
    mockState.blocker = null;
    mockState.afterScan = () => (mockState.queue = { remains: { A: 1 }, running: null });
    expect(await startDeepDuplicateForAgent(req({ name: 'F' }))).toMatchObject({ refusal: 'queue-pending' });
    expect(mockSession.duplicateSessionDeep).not.toHaveBeenCalled();
    expect((appState as any).progressDialog).toBeUndefined();
    expect(agentProjectMakingNow()).toBe(false);
  });

  test('진행 중이면 다른 만들기·복제 호출은 in-progress 로, 다른 이미지 포함 복제는 job-running 으로 거절된다', async () => {
    const out = started(await startDeepDuplicateForAgent(req()));
    expect(await startDeepDuplicateForAgent(req({ name: 'X' }))).toMatchObject({ refusal: 'job-running', detail: out.jobId });
    const { duplicateProjectForAgent } = jest.requireActual('../agentProjectCreateApp');
    expect(await duplicateProjectForAgent({ source: 'A' })).toMatchObject({ refusal: 'in-progress' });
    mockState.finishCopy();
    await flush();
  });

  test('끝맺음 — 성공: 폴더 배치 확인 → 진행 창 닫기·진행 중 표시 내리기 → 작업 done(결과) → 기록 한 줄 + 알림, 자동으로 열지 않음', async () => {
    const out = started(await startDeepDuplicateForAgent(req()));
    mockState.hooks.onProgress(2);
    expect(getAgentJob(out.jobId)!.progress).toEqual({ done: 2, total: 5, unit: 'files' });
    mockState.finishCopy();
    await flush();
    expect((appState as any).progressDialog).toBeUndefined();
    expect(agentProjectMakingNow()).toBe(false);
    const rec = getAgentJob(out.jobId)!;
    expect(rec.status).toBe('done');
    expect(rec.result).toMatchObject({
      created: { name: 'A 복사본', folder: '폴더' },
      source: 'A',
      images: { files: 5, bytes: 654 },
      folderMoveFailed: false,
    });
    expect(typeof rec.result!.listRevision).toBe('string');
    expect(recordAgentWorkspaceActivity).toHaveBeenCalledWith({
      tool: 'project_create',
      label: projectDeepDuplicateLabel('A', 'A 복사본'),
      changedCount: 1,
      targets: ['A 복사본'],
      project: 'A 복사본',
      createdProject: 'A 복사본',
    });
    expect(notifyAgentWorkspaceNotice).not.toHaveBeenCalled();
    expect(appState.curSession).toBeUndefined();
  });

  test('끝맺음 — 중단: 진행 창 「중단」 = 중단 표시(단추 숨김), 서비스가 중단 오류로 끝나면 cancelled + 중단 알림, 정리', async () => {
    const out = started(await startDeepDuplicateForAgent(req()));
    expect(mockState.hooks.shouldCancel()).toBe(false);
    (appState as any).progressDialog.onCancel();
    expect(getAgentJob(out.jobId)!.cancelRequested).toBe(true);
    expect((appState as any).progressDialog).toMatchObject({ text: AGENT_ACTIVITY_TEXT.duplicateStopping('A') });
    expect((appState as any).progressDialog.onCancel).toBeUndefined();
    expect(mockState.hooks.shouldCancel()).toBe(true);
    mockState.finishCopy(new DeepCopyCancelledError());
    await flush();
    expect(getAgentJob(out.jobId)).toMatchObject({ status: 'cancelled' });
    expect((appState as any).progressDialog).toBeUndefined();
    expect(agentProjectMakingNow()).toBe(false);
    expect(mockLog).toContain(`notice:${AGENT_ACTIVITY_TEXT.duplicateCancelled('A')}`);
    expect(recordAgentWorkspaceActivity).not.toHaveBeenCalled();
    // 사본은 서비스의 되감기가 지운다 — 앱 쪽은 따로 지우지 않음
    expect(mockBackend.deleteDir).not.toHaveBeenCalled();
  });

  test('끝맺음 — job_cancel 로 온 중단도 진행 창에 보인다(다음 파일 사이에서)', async () => {
    const out = started(await startDeepDuplicateForAgent(req()));
    requestAgentJobCancel(out.jobId);
    expect(mockState.hooks.shouldCancel()).toBe(true);
    expect((appState as any).progressDialog.onCancel).toBeUndefined();
    mockState.finishCopy(new DeepCopyCancelledError());
    await flush();
    expect(getAgentJob(out.jobId)!.status).toBe('cancelled');
  });

  test('끝맺음 — 실패: failed + 사유, 실패 알림, 정리', async () => {
    const out = started(await startDeepDuplicateForAgent(req()));
    mockState.finishCopy(new Error('disk full'));
    await flush();
    expect(getAgentJob(out.jobId)).toMatchObject({ status: 'failed', error: 'disk full', result: { source: 'A', name: 'A 복사본' } });
    expect((appState as any).progressDialog).toBeUndefined();
    expect(agentProjectMakingNow()).toBe(false);
    expect(mockLog).toContain(`notice:${AGENT_ACTIVITY_TEXT.duplicateFailed('A', 'disk full')}`);
  });

  test('진행 창은 우리 것일 때만 고치고 닫는다(그 사이 다른 진행 창이 떴으면 그대로 둔다)', async () => {
    started(await startDeepDuplicateForAgent(req()));
    const others = { text: '다른 작업', done: 0, total: 1 };
    (appState as any).progressDialog = others;
    mockState.hooks.onProgress(5);
    expect((appState as any).progressDialog).toBe(others);
    mockState.finishCopy();
    await flush();
    expect((appState as any).progressDialog).toBe(others);
    expect(agentProjectMakingNow()).toBe(false);
  });

  test('시작한 호출의 취소 신호가 뒤늦게 abort 돼도 복사는 이어진다(작업이 ctx.signal 에 묶이지 않음)', async () => {
    const ctl = new AbortController();
    const out = started(await startDeepDuplicateForAgent(req(), ctl.signal));
    ctl.abort();
    expect(mockState.hooks.shouldCancel()).toBe(false);
    expect(getAgentJob(out.jobId)!.status).toBe('running');
    mockState.finishCopy();
    await flush();
    expect(getAgentJob(out.jobId)!.status).toBe('done');
  });
});

// ── 정의(순수) ──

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
    projectTemplates: [],
    projectTemplatesLoaded: true,
    ...over,
  } as AgentProjectListSnapshot;
}

function pureHarness(opts: {
  inspection?: AgentDeepCopyInspection | Error;
  outcome?: AgentProjectDeepStartOutcome;
  queue?: { remains: Record<string, number>; running: string | null };
  noDeep?: boolean;
} = {}) {
  const calls: any[] = [];
  const recorded: AgentWorkspaceAppliedActivity[] = [];
  const writer = {
    resourceBusyNow: () => false,
    isWindowHidden: () => false,
    flushHiddenWindow: async () => {},
    recordApplied: () => {},
    recordWorkspaceApplied: (rec: AgentWorkspaceAppliedActivity) => recorded.push(rec),
    projectBusyByName: () => false,
    duplicateProjectShallow: jest.fn(async (r: any): Promise<AgentProjectMakeOutcome> => {
      calls.push(['shallow', r]);
      return { ok: true, changed: true, name: r.name ?? 'A 복사본', folder: '폴더' };
    }),
    ...(opts.noDeep
      ? {}
      : {
          inspectDeepCopy: jest.fn(async (source: string) => {
            calls.push(['inspect', source]);
            if (opts.inspection instanceof Error) throw opts.inspection;
            return opts.inspection ?? { files: 5, bytes: 654, freeBytes: null };
          }),
          duplicateProjectDeep: jest.fn(async (r: any) => {
            calls.push(['deep', r]);
            return (
              opts.outcome ?? {
                ok: true,
                changed: false,
                jobId: 'job_1',
                name: r.name ?? 'A 복사본',
                folder: '폴더',
                images: r.images,
              }
            );
          }),
        }),
  } as unknown as AgentWriteOps;
  const deps = {
    getSession: () => undefined,
    projectList: () => snapOf(),
    projectOpenElsewhere: async () => false,
    queue: () => ({
      running: false,
      done: 0,
      total: 0,
      projectRemains: opts.queue?.remains ?? {},
      runningProject: opts.queue?.running ?? null,
    }),
    jobs: agentJobsPort,
    writer,
  } as unknown as AgentReadDeps;
  const ctx: ActionContext<AgentReadDeps> = { platform: 'desktop', deps, write: okWrite, connection: 'mcp' };
  const reg = createActionRegistry<AgentReadDeps>([PROJECT_CREATE_DEF as any]);
  const call = (args: unknown, mode: 'plan' | 'edit-auto' | 'auto') => callEndpointAction(reg, 'project_create', args, ctx, mode);
  return { calls, recorded, call };
}

const data = (r: any) => r.structuredContent ?? JSON.parse(r.content[0].text);
const textOf = (r: any) => r.content[0].text as string;

describe('project_create 의 source + includeImages — 정의', () => {
  beforeEach(() => resetAgentJobsForTest());

  test('입력: includeImages 는 불리언만, false·빼면 종전 그대로(이미지 미포함 실행기)', async () => {
    const h = pureHarness();
    expect(textOf(await h.call({ source: 'A', includeImages: 'yes' }, 'auto'))).toContain('includeImages');
    const d = data(await h.call({ source: 'A', includeImages: false }, 'auto'));
    expect(d).toMatchObject({ images: false, created: { name: 'A 복사본' } });
    expect(h.calls).toEqual([['shallow', { source: 'A' }]]);
    expect((PROJECT_CREATE_DEF.inputSchema as any).properties.includeImages).toMatchObject({ type: 'boolean' });
    // 정의는 하나(제목 = 프로젝트 만들기), 복제는 source 로 갈린다 — 설명 문구는 종전 복제 문구 그대로
    expect(PROJECT_CREATE_DEF.title).toBe('프로젝트 만들기');
    expect(PROJECT_CREATE_DEF.describe({ source: 'A', name: undefined, includeImages: true } as any, {} as any)).toBe('프로젝트 「A」 복제(이미지 포함)');
    expect(PROJECT_CREATE_DEF.describe({ source: 'A', name: undefined } as any, {} as any)).toBe('프로젝트 「A」 복제(이미지 미포함)');
    expect(PROJECT_CREATE_DEF.describe({ name: 'C', folder: '', template: undefined } as any, {} as any)).toBe('프로젝트 「C」 만들기');
  });

  test('계획 모드 = 미리보기(이름·폴더·이미지 수·용량·화면이 막힌다는 안내), 시작하지 않음', async () => {
    const h = pureHarness();
    const d = data(await h.call({ source: 'A', includeImages: true }, 'plan'));
    expect(d).toMatchObject({
      preview: true,
      wouldCreate: { name: 'A 복사본', folder: '폴더' },
      source: 'A',
      nameSuggested: true,
      includeImages: true,
      images: { files: 5, bytes: 654 },
    });
    expect(d.note).toContain('진행 창');
    expect(d.note).toContain('실행할 때의 목록으로 정합니다');
    expect(h.calls).toEqual([['inspect', 'A']]);
  });

  test('시작 — 작업 번호를 바로 답함(기록·알림 없음), 제안 이름은 앱 쪽에 맡김(이름을 넘기지 않음), 센 수를 넘김', async () => {
    for (const mode of ['edit-auto', 'auto'] as const) {
      const h = pureHarness();
      const r = await h.call({ source: 'A', includeImages: true }, mode);
      expect(r.isError).toBeFalsy();
      const d = data(r);
      expect(d).toMatchObject({
        started: true,
        job: { id: 'job_1', status: 'running' },
        wouldCreate: { name: 'A 복사본', folder: '폴더' },
        images: { files: 5, bytes: 654 },
      });
      expect(d.note).toContain('job_status');
      expect(h.calls[1]).toEqual(['deep', { source: 'A', images: { files: 5, bytes: 654 } }]);
      expect(h.recorded).toEqual([]);
    }
  });

  test('거절 사유: 실행기 없음·세기 실패·여유 공간 부족·예약 남음·진행 중 작업(번호) — 시작하지 않음', async () => {
    const noDeep = pureHarness({ noDeep: true });
    expect(textOf(await noDeep.call({ source: 'A', includeImages: true }, 'auto'))).toContain('만들 수 없어');

    const failed = pureHarness({ inspection: new Error('읽기 실패') });
    expect(textOf(await failed.call({ source: 'A', includeImages: true }, 'auto'))).toContain('세지 못해');

    const bytes = 1_000_000_000;
    const short = pureHarness({ inspection: { files: 10, bytes, freeBytes: bytes + 1000 } });
    const st = textOf(await short.call({ source: 'A', includeImages: true }, 'auto'));
    expect(st).toContain('여유 공간이 모자라');
    expect(short.calls.some((c) => c[0] === 'deep')).toBe(false);

    const queued = pureHarness({ queue: { remains: { A: 2 }, running: null } });
    expect(textOf(await queued.call({ source: 'A', includeImages: true }, 'auto'))).toContain('예약 생성');
    const running = pureHarness({ queue: { remains: {}, running: 'A' } });
    expect(textOf(await running.call({ source: 'A', includeImages: true }, 'plan'))).toContain('예약 생성');

    const job = startAgentJob(DEEP_DUPLICATE_JOB_KIND);
    if (!job.ok) throw new Error();
    const busy = pureHarness();
    expect(textOf(await busy.call({ source: 'A', includeImages: true }, 'auto'))).toContain(job.job.jobId);
    expect(busy.calls.some((c) => c[0] === 'deep')).toBe(false);
  });

  test('여유 공간을 모르면(bytes·freeBytes 중 하나라도 null) 확인을 건너뛰고, 넉넉하면 통과', async () => {
    expect(deepCopyNeededBytes(null)).toBeNull();
    expect(deepCopyNeededBytes(0)).toBe(DEEP_COPY_SPACE_MARGIN_BYTES);
    expect(deepCopySpaceShort({ files: 1, bytes: null, freeBytes: 1 })).toBe(false);
    expect(deepCopySpaceShort({ files: 1, bytes: 1, freeBytes: null })).toBe(false);
    expect(deepCopySpaceShort({ files: 1, bytes: 100, freeBytes: DEEP_COPY_SPACE_MARGIN_BYTES + 200 })).toBe(false);
    expect(deepCopySpaceShort({ files: 1, bytes: 100, freeBytes: DEEP_COPY_SPACE_MARGIN_BYTES })).toBe(true);
    const h = pureHarness({ inspection: { files: 1, bytes: null, freeBytes: 1 } });
    expect(data(await h.call({ source: 'A', includeImages: true }, 'auto'))).toMatchObject({ started: true });
  });

  test('앱 쪽 거절은 사유 문구 + 「아무것도 만들지 않았습니다」, 기록 없음', async () => {
    const cases: [AgentProjectDeepStartOutcome, string][] = [
      [{ ok: false, changed: false, refusal: 'human-busy', detail: 'scene-editor' }, '씬 편집 창'],
      [{ ok: false, changed: false, refusal: 'job-running', detail: 'job_9' }, 'job_9'],
      [{ ok: false, changed: false, refusal: 'queue-pending', detail: '남은 1장' }, '예약 생성'],
      [{ ok: false, changed: false, refusal: 'in-progress' }, '진행 중'],
    ];
    for (const [outcome, word] of cases) {
      const h = pureHarness({ outcome });
      const r = await h.call({ source: 'A', includeImages: true }, 'auto');
      expect(r.isError).toBe(true);
      expect(textOf(r)).toContain(word);
      expect(textOf(r)).toContain('아무것도 만들지 않았습니다');
      expect(h.recorded).toEqual([]);
    }
  });
});

describe('알림 — 긴 작업의 끝 안내(reportNotice)', () => {
  test('한 건씩 그대로·단추 없음·「N건 고쳤습니다」 건수에서 빠짐, 자리를 비우면 미룸', () => {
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
    n.reportNotice(AGENT_ACTIVITY_TEXT.duplicateCancelled('A'));
    n.reportWorkspace({ tool: 'scene_arrange', label: '에이전트: 씬 추가: 1개' });
    n.reportNotice(AGENT_ACTIVITY_TEXT.duplicateFailed('B', 'disk full'));
    n.reportWorkspace({ tool: 'scene_arrange', label: '에이전트: 씬 추가: 2개' });
    expect(notes).toEqual([]);
    expect(n.pendingCount()).toBe(4);
    here = true;
    wake?.();
    expect(notes).toEqual([
      { text: '에이전트의 프로젝트 복제를 중단했습니다: 「A」' },
      { text: '에이전트의 프로젝트 복제가 실패했습니다: 「B」 (disk full)' },
      { text: AGENT_ACTIVITY_TEXT.many(2) },
    ]);
    notes.length = 0;
    n.reportNotice('하나');
    expect(notes).toEqual([{ text: '하나' }]);
    expect(AGENT_ACTIVITY_TEXT.duplicateProgress('A')).toBe('에이전트: 프로젝트 「A」 복제 중');
  });
});
