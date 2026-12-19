/**
 * 에이전트가 시작한 생성 실행(시작 도구 묶음, 2026-12-06) — 큐 진입점·실행 표식·한도·범위.
 * - startByAgent 거절 다섯 가지와 정상 시작(사람 확인 창 없음·agentConfirmed 불변)
 * - 사람 예약·에이전트 예약이 넣은 순서대로 함께 돎, agentScope 는 조건이 맞는 작업에만
 * - 한도: 단일 워커 정확히 limit 장, 누적·limit-used·다시 세기·한도 0·사람 실행은 세지 않음, 부스트에서 넘치지 않음
 * - stopByAgent, 표식이 다음(사람) 실행에 남지 않음, agentRunState
 * - 범위 밖 정지(stopAgentRunForScope)·알림 문구·설치
 * - 생성 핸들러의 할당량 확인 갈래(ctx.agentScope 가 있을 때만 새 갈래, 없으면 종전)
 */
const getConfig = jest.fn(async (): Promise<any> => ({}));
const generateImage = jest.fn(async (_arg: any, _opt?: any) => {});
const refresh = jest.fn(async (): Promise<any> => undefined);
const needsPaidConfirm = jest.fn((_u: any, _q: any) => false);
const approvePaidRisk = jest.fn();
const mockStopAgentRunForScope = jest.fn();
const mockQueueStop = jest.fn();
const mockSetAgentRunNotice = jest.fn();

jest.mock('..', () => ({
  backend: {
    getConfig,
    generateImage,
    getOpusUsageStatusForToken: jest.fn(async () => ({})),
    deleteFile: jest.fn(async () => {}),
    delegateComplete: jest.fn(async () => {}),
    delegateQueueSnapshot: jest.fn(async () => {}),
    delegateRun: jest.fn(async () => {}),
    delegateStop: jest.fn(async () => {}),
  },
  imageService: {
    onAddImage: jest.fn(),
    onAddInPaint: jest.fn(),
    removeImageReference: jest.fn(),
    checkEncodedVibeImage: jest.fn(async () => true),
    encodeVibeImage: jest.fn(async () => {}),
    fetchEncodedVibeImage: jest.fn(async () => 'data:x;base64,ENC'),
  },
  isMobile: false,
  localAIService: {},
  loginService: { tryAutoRotateToken: jest.fn(), tryAutoBalanceToken: jest.fn() },
  opusUsageService: {
    refresh,
    takeLowWarning: jest.fn(() => false),
    takePurchasedNotice: jest.fn(() => false),
    needsPaidConfirm,
    approvePaidRisk,
    adoptKnownStatus: jest.fn(),
  },
  promptService: {},
  sessionService: {},
  taskQueueService: {
    stopAgentRunForScope: mockStopAgentRunForScope,
    stop: mockQueueStop,
    setAgentRunNotice: mockSetAgentRunNotice,
  },
  workFlowService: {},
}));

jest.mock('../AppService', () => ({
  appState: { pushMessage: jest.fn(), pushDialog: jest.fn(), confirmAsync: jest.fn() },
}));

jest.mock('../PersistenceService', () => ({
  persistService: { write: jest.fn(async () => {}) },
}));

jest.mock('../PromptService', () => ({
  expandPieces: jest.fn((uc: string) => uc),
  lowerPromptNode: jest.fn((node: any) => node?.text ?? ''),
  toPARR: jest.fn(),
}));

jest.mock('../ImageService', () => ({
  dataUriToBase64: jest.fn((data: string) => data.split(',')[1]),
}));

jest.mock('../workflows/SDWorkFlow', () => ({
  prepareMirrorCanvas: jest.fn(),
}));

jest.mock('../../componenets/BrushTool', () => ({
  getImageDimensions: jest.fn(),
}));

jest.mock('../focusedInpaintCanvas', () => ({
  prepareFocusedRequest: jest.fn(),
  composeFocusedResult: jest.fn(),
}));

import { ModelVersion, Resolution } from '../../backends/imageGen';
import {
  AgentRunNoticeEvent,
  TaskAttemptContext,
  TaskHandler,
  TaskQueueRun,
  TaskQueueService,
  TaskTimeEstimator,
} from '../TaskQueueService';
import { taskHandlers } from '../TaskHandlers';
import { AGENT_RUN_SCOPE_STOP_ERROR } from '../agentRunScope';
import {
  AGENT_RUN_NOTICE_TEXT,
  agentRunNoticeText,
  installAgentRunNotice,
} from '../agentRunNotice';
import { appState } from '../AppService';

const pushMessage = appState.pushMessage as jest.Mock;
const pushDialog = appState.pushDialog as jest.Mock;
const confirmAsync = appState.confirmAsync as jest.Mock;

const tick = () => new Promise<void>((r) => setTimeout(r, 1));

interface Call {
  project: string;
  origin?: string;
  agentScope?: string;
  worker?: string;
}

function recHandler(
  onTask?: (task: any, run: TaskQueueRun, ctx: TaskAttemptContext) => Promise<void> | void,
) {
  const calls: Call[] = [];
  const handler: TaskHandler = {
    createTimeEstimator: () => new TaskTimeEstimator(16, 1000),
    checkTask: () => true,
    supportsWorkerAccount: () => true,
    getNumTries: () => 1,
    handleDelay: jest.fn(async () => {}),
    getInfo: () => ({ name: 'test', emoji: 'T' }),
    calculateCost: () => [],
    handleTask: jest.fn(async (task: any, run: TaskQueueRun, ctx?: TaskAttemptContext) => {
      await tick();
      if (onTask) await onTask(task, run, ctx!);
      calls.push({
        project: task.params.session.name,
        origin: task.params.origin,
        agentScope: ctx?.agentScope,
        worker: ctx?.worker?.id,
      });
      return true;
    }),
  };
  return { handler, calls };
}

function param(project: string, origin?: 'agent') {
  return {
    session: { name: project },
    scene: { name: 'scene', type: 'scene' },
    job: { type: 'sd' },
    outputPath: `outs/${project}/scene`,
    ...(origin ? { origin } : {}),
  } as any;
}

function makeService(handler: TaskHandler, accounts?: any[]) {
  const service = new TaskQueueService([handler]);
  if (accounts) service.setDevWorkerAccounts(accounts);
  service.retryWait = jest.fn(async () => true);
  service.longBreakWait = jest.fn(async () => true);
  const notices: AgentRunNoticeEvent[] = [];
  service.setAgentRunNotice((e) => notices.push(e));
  return { service, notices };
}

// 실행 루프가 모두 끝날 때까지(정지 뒤 진행 중 요청 마무리 포함).
async function settle(service: TaskQueueService) {
  for (let i = 0; i < 2000; i++) {
    await tick();
    if (!service.isRunning() && (service as any).activeRunLoops === 0) return;
  }
  throw new Error('실행이 끝나지 않음');
}

function cleanup(service: TaskQueueService) {
  const s = service as any;
  if (s.logsSaveTimer) clearTimeout(s.logsSaveTimer);
  s.logsSaveTimer = null;
}

beforeEach(() => {
  jest.clearAllMocks();
  getConfig.mockImplementation(async () => ({}));
  needsPaidConfirm.mockImplementation(() => false);
  jest.spyOn(console, 'error').mockImplementation(() => {});
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('startByAgent — 거절과 시작', () => {
  test('보조 창 = not-host', () => {
    const { service } = makeService(recHandler().handler);
    service.addTaskLocal(param('p'), 1);
    service.isGenerationHost = false;
    expect(service.startByAgent({ scope: 'free', limit: 10 })).toEqual({ ok: false, reason: 'not-host' });
    expect(service.stopByAgent()).toEqual({ ok: false, reason: 'not-host' });
    cleanup(service);
  });

  test('이미 돎 = running, 큐 빔 = empty', () => {
    const { service } = makeService(recHandler().handler);
    expect(service.startByAgent({ scope: 'free', limit: 10 })).toEqual({ ok: false, reason: 'empty' });
    service.addTaskLocal(param('p'), 1);
    (service as any).currentRun = { stopped: false };
    expect(service.startByAgent({ scope: 'free', limit: 10 })).toEqual({ ok: false, reason: 'running' });
    (service as any).currentRun = undefined;
    cleanup(service);
  });

  test('사람의 시작 확인 창 대기 중 = confirm-pending(창은 하나 그대로)', async () => {
    const { service } = makeService(recHandler().handler);
    const confirm = jest.fn(() => new Promise<any>(() => {}));
    service.setAgentStartConfirm({ confirm });
    service.addTaskLocal(param('p', 'agent'), 1);
    service.run();
    expect(service.isAgentStartPending()).toBe(true);
    expect(service.startByAgent({ scope: 'free', limit: 10 })).toEqual({ ok: false, reason: 'confirm-pending' });
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(service.isRunning()).toBe(false);
    cleanup(service);
  });

  test('한도를 다 씀 = limit-used', () => {
    const { service } = makeService(recHandler().handler);
    service.addTaskLocal(param('p'), 1);
    (service as any).agentRunUsed = 5;
    expect(service.startByAgent({ scope: 'free', limit: 5 })).toEqual({ ok: false, reason: 'limit-used' });
    // 한도 0 = 없음
    expect(service.startByAgent({ scope: 'free', limit: 0 })).toEqual({ ok: true });
    service.stop();
    cleanup(service);
  });

  test('정상 시작: 확인 창을 띄우지 않고 agentConfirmed를 건드리지 않으며 사람·에이전트 예약이 넣은 순서대로 돈다', async () => {
    const { handler, calls } = recHandler();
    const { service } = makeService(handler);
    const confirm = jest.fn(async () => 'with' as const);
    service.setAgentStartConfirm({ confirm });
    service.addTaskLocal(param('a'), 2);
    service.addTaskLocal(param('b', 'agent'), 2);
    service.addTaskLocal(param('c'), 1);
    const confirmedTask = param('d', 'agent');
    service.addTaskLocal(confirmedTask, 1);
    const tasks = [...service.queue].map((t) => t!);
    tasks[3].agentConfirmed = true;
    const starts: string[] = [];
    service.addEventListener('start', () => starts.push('start'));
    expect(service.startByAgent({ scope: 'purchased', limit: 100 })).toEqual({ ok: true });
    expect(starts).toEqual(['start']);
    expect(service.agentRunState()).toEqual({ running: true, byAgent: true, used: 0, scope: 'purchased', limit: 100 });
    await settle(service);
    expect(confirm).not.toHaveBeenCalled();
    expect(tasks[1].agentConfirmed).toBeUndefined();
    expect(calls.map((c) => c.project)).toEqual(['a', 'a', 'b', 'b', 'c', 'd']);
    // agentScope 는 승인되지 않은 에이전트 예약에만
    expect(calls.map((c) => c.agentScope)).toEqual([undefined, undefined, 'purchased', 'purchased', undefined, undefined]);
    expect(service.agentRunState()).toEqual({ running: false, byAgent: false, used: 6 });
    cleanup(service);
  });

  test('틀린 한도·범위는 설정과 같은 정규화(한도 500·범위 free)', () => {
    const { service } = makeService(recHandler().handler);
    service.addTaskLocal(param('p'), 1);
    service.startByAgent({ scope: 'weird' as any, limit: -3 });
    expect(service.agentRunState()).toMatchObject({ byAgent: true, scope: 'free', limit: 500 });
    service.stop();
    cleanup(service);
  });
});

describe('한도', () => {
  test('자동화 한도는 같은 자동화에서 공유하고 일반 누적과 다음 자동화에서 분리한다', async () => {
    const { handler } = recHandler();
    const { service } = makeService(handler);
    service.addTaskLocal(param('p', 'agent'), 5);
    service.startByAgent({ scope: 'free', limit: 1 });
    await settle(service);
    const opts = { scope: 'free' as const, limit: 2, automationId: 1 };
    service.startByAgent(opts);
    await settle(service);
    expect(service.agentUsage()).toBe(1);
    expect(service.agentUsage(1)).toBe(2);
    expect(service.startByAgent(opts)).toEqual({ ok: false, reason: 'limit-used' });
    service.startByAgent({ ...opts, automationId: 2 });
    await settle(service);
    expect(service.pendingImageCount()).toBe(0);
    const previous = { used: 3, usageKey: 'A' };
    service.restoreAutomationUsage(2, 'B', previous);
    expect(service.agentUsage(2)).toBe(5);
    const combined = service.automationUsageSnapshot(2, 'B');
    service.restoreAutomationUsage(3, 'C', combined);
    service.restoreAutomationUsage(3, 'C', previous);
    expect(service.agentUsage(3)).toBe(5);
    expect(service.agentUsage()).toBe(1);
    cleanup(service);
  });

  test('단일 워커: 정확히 limit 장에서 멈추고 한 번 알림, 남은 예약은 큐에', async () => {
    const { handler, calls } = recHandler();
    const { service, notices } = makeService(handler);
    const stops: string[] = [];
    service.addEventListener('stop', () => stops.push('stop'));
    service.addTaskLocal(param('p', 'agent'), 5);
    service.startByAgent({ scope: 'free', limit: 3 });
    await settle(service);
    expect(calls).toHaveLength(3);
    expect(stops).toEqual(['stop']);
    expect(notices).toEqual([{ kind: 'limit', used: 3, limit: 3, scope: 'free' }]);
    expect(service.pendingImageCount()).toBe(2);
    expect(service.longBreakWait).not.toHaveBeenCalled();
    // 다 썼으면 다시 시작 거절, 다시 세기 뒤 남은 장 시작
    expect(service.startByAgent({ scope: 'free', limit: 3 })).toEqual({ ok: false, reason: 'limit-used' });
    service.resetAgentRunUsage();
    expect(service.agentRunState().used).toBe(0);
    expect(service.startByAgent({ scope: 'free', limit: 3 })).toEqual({ ok: true });
    await settle(service);
    expect(calls).toHaveLength(5);
    expect(service.agentRunState().used).toBe(2);
    expect(notices).toHaveLength(1);
    cleanup(service);
  });

  test('누적: 두 번째 시작은 남은 만큼만', async () => {
    const { handler, calls } = recHandler();
    const { service, notices } = makeService(handler);
    service.addTaskLocal(param('p'), 3);
    service.startByAgent({ scope: 'free', limit: 5 });
    await settle(service);
    expect(service.agentRunState().used).toBe(3);
    expect(notices).toEqual([]);
    service.addTaskLocal(param('q'), 4);
    service.startByAgent({ scope: 'free', limit: 5 });
    await settle(service);
    expect(calls).toHaveLength(5);
    expect(notices).toEqual([{ kind: 'limit', used: 5, limit: 5, scope: 'free' }]);
    expect(service.pendingImageCount()).toBe(2);
    cleanup(service);
  });

  test('한도 0 = 없음', async () => {
    const { handler, calls } = recHandler();
    const { service, notices } = makeService(handler);
    service.addTaskLocal(param('p'), 7);
    service.startByAgent({ scope: 'anlas', limit: 0 });
    await settle(service);
    expect(calls).toHaveLength(7);
    expect(notices).toEqual([]);
    expect(service.agentRunState().used).toBe(7);
    cleanup(service);
  });

  test('사람이 시작한 실행은 세지 않고 표식도 없다(에이전트 실행 뒤에도 남지 않음)', async () => {
    const { handler, calls } = recHandler();
    const { service } = makeService(handler);
    service.addTaskLocal(param('p', 'agent'), 2);
    service.startByAgent({ scope: 'free', limit: 10 });
    await settle(service);
    expect(service.agentRunState().used).toBe(2);
    // 사람 실행: 사람 예약 + 이미 승인된 에이전트 예약
    service.addTaskLocal(param('h'), 2);
    const agentTask = param('x', 'agent');
    service.addTaskLocal(agentTask, 1);
    [...service.queue].forEach((t) => {
      if (t!.params.origin === 'agent') t!.agentConfirmed = true;
    });
    service.run();
    expect(service.agentRunState()).toEqual({ running: true, byAgent: false, used: 2 });
    expect(service.stopByAgent()).toEqual({ ok: false, reason: 'not-agent-run' });
    await settle(service);
    expect(calls.slice(2).map((c) => c.agentScope)).toEqual([undefined, undefined, undefined]);
    expect(service.agentRunState().used).toBe(2);
    cleanup(service);
  });

  test('사람 실행에서는 승인되지 않은 에이전트 예약에도 agentScope가 없다', async () => {
    const { handler, calls } = recHandler();
    const { service } = makeService(handler);
    service.setAgentStartConfirm({ confirm: async () => 'with' });
    service.addTaskLocal(param('x', 'agent'), 1);
    service.run();
    await settle(service);
    expect(calls).toEqual([expect.objectContaining({ project: 'x', agentScope: undefined })]);
    cleanup(service);
  });

  test('부스트(워커 셋): 한도를 넘겨 요청하지 않는다', async () => {
    const { handler, calls } = recHandler();
    const { service, notices } = makeService(handler, [
      { id: 'b', name: '계정B', token: 'tok-b' },
      { id: 'c', name: '계정C', token: 'tok-c' },
    ]);
    service.addTaskLocal(param('p', 'agent'), 10);
    service.startByAgent({ scope: 'free', limit: 4 });
    await settle(service);
    expect(calls).toHaveLength(4);
    expect(new Set(calls.map((c) => c.worker)).size).toBeGreaterThan(1);
    expect(service.agentRunState().used).toBe(4);
    expect(notices).toEqual([{ kind: 'limit', used: 4, limit: 4, scope: 'free' }]);
    expect(service.pendingImageCount()).toBe(6);
    cleanup(service);
  });

  test('부스트(워커 셋)·한도가 워커 수보다 작아도 넘치지 않는다', async () => {
    const { handler, calls } = recHandler();
    const { service } = makeService(handler, [
      { id: 'b', name: '계정B', token: 'tok-b' },
      { id: 'c', name: '계정C', token: 'tok-c' },
    ]);
    service.addTaskLocal(param('p'), 10);
    service.startByAgent({ scope: 'free', limit: 2 });
    await settle(service);
    expect(calls).toHaveLength(2);
    expect(service.pendingImageCount()).toBe(8);
    cleanup(service);
  });
});

describe('stopByAgent', () => {
  test('안 돎 = not-running, 사람 실행 = not-agent-run', () => {
    const { service } = makeService(recHandler().handler);
    expect(service.stopByAgent()).toEqual({ ok: false, reason: 'not-running' });
    (service as any).currentRun = { stopped: false };
    expect(service.stopByAgent()).toEqual({ ok: false, reason: 'not-agent-run' });
    (service as any).currentRun = undefined;
    cleanup(service);
  });

  test('에이전트 예약은 중지 직후 재개해도 전송 중인 장을 한 번만 생성하고 집계한다', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const { handler, calls } = recHandler(async () => {
      await gate;
    });
    const { service, notices } = makeService(handler);
    const stops: string[] = [];
    service.addEventListener('stop', () => stops.push('stop'));
    service.addTaskLocal(param('p', 'agent'), 3);
    service.startByAgent({ scope: 'free', limit: 10 });
    for (let i = 0; i < 5; i++) await tick();
    expect(service.stopByAgent()).toEqual({ ok: true, remaining: 3 });
    expect(stops).toEqual(['stop']);
    expect(service.isRunning()).toBe(false);
    service.startByAgent({ scope: 'free', limit: 10 });
    for (let i = 0; i < 5; i++) await tick();
    expect(handler.handleTask).toHaveBeenCalledTimes(1);
    release();
    await settle(service);
    expect(calls).toHaveLength(3);
    expect(service.agentRunState().used).toBe(3);
    expect(service.pendingImageCount()).toBe(0);
    expect(notices).toEqual([]);
    cleanup(service);
  });
});

describe('범위 밖 정지(stopAgentRunForScope)', () => {
  test('핸들러가 부르면 창 없이 멈추고 scope 알림 한 번, 연속 실패로 세지 않음', async () => {
    let svc!: TaskQueueService;
    const { handler } = recHandler(async (task, run, ctx) => {
      if (ctx.agentScope) {
        svc.stopAgentRunForScope(run, 'V5 할당량 0%');
        throw new Error(AGENT_RUN_SCOPE_STOP_ERROR);
      }
    });
    const { service, notices } = makeService(handler);
    svc = service;
    service.addTaskLocal(param('h'), 1);
    service.addTaskLocal(param('a', 'agent'), 2);
    service.startByAgent({ scope: 'free', limit: 10 });
    await settle(service);
    expect(notices).toEqual([{ kind: 'scope', used: 1, limit: 10, scope: 'free', detail: 'V5 할당량 0%' }]);
    expect(service.pendingImageCount()).toBe(2);
    expect(service.consecutiveTaskFailures).toBe(0);
    expect(pushDialog).not.toHaveBeenCalled();
    cleanup(service);
  });

  test('이미 멈춘 실행·사람 실행에는 아무것도 하지 않는다', () => {
    const { service, notices } = makeService(recHandler().handler);
    const stopped: TaskQueueRun = { stopped: true, agent: { scope: 'free', limit: 1 } };
    service.stopAgentRunForScope(stopped, 'x');
    const human: TaskQueueRun = { stopped: false };
    (service as any).currentRun = human;
    service.stopAgentRunForScope(human, 'x');
    expect(human.stopped).toBe(false);
    expect(notices).toEqual([]);
    (service as any).currentRun = undefined;
    cleanup(service);
  });
});

describe('승인 대기 목록·승인 표시', () => {
  test('unconfirmedAgentTaskList / markAgentTasksConfirmed', () => {
    const { service } = makeService(recHandler().handler);
    service.addTaskLocal(param('h'), 1);
    service.addTaskLocal(param('a', 'agent'), 2);
    service.addTaskLocal(param('b', 'agent'), 1);
    const list = service.unconfirmedAgentTaskList();
    expect(list.map((t) => t.params.session.name)).toEqual(['a', 'b']);
    expect(service.markAgentTasksConfirmed([list[0].id!, 'none'])).toBe(1);
    expect(list[0].agentConfirmed).toBe(true);
    expect(service.unconfirmedAgentTaskList().map((t) => t.params.session.name)).toEqual(['b']);
    // 다시 표시해도 0, 사람 예약 id 는 바꾸지 않음
    const human = [...service.queue][0]!;
    expect(service.markAgentTasksConfirmed([list[0].id!, human.id!])).toBe(0);
    expect(human.agentConfirmed).toBeUndefined();
    service.isGenerationHost = false;
    expect(service.unconfirmedAgentTaskList()).toEqual([]);
    cleanup(service);
  });
});

describe('알림 문구·설치', () => {
  test('문구', () => {
    expect(agentRunNoticeText({ kind: 'limit', used: 500, limit: 500, scope: 'free' })).toBe(
      '에이전트가 시작한 생성이 한도(500장)에 닿아 멈췄습니다. 남은 예약은 그대로 있습니다. 설정 → 에이전트 → 권한의 「누적 초기화」로 다시 맡길 수 있습니다.',
    );
    expect(agentRunNoticeText({ kind: 'scope', used: 1, limit: 500, scope: 'purchased', detail: 'V5 할당량 0%' })).toBe(
      '에이전트가 시작한 생성이 범위(추가 충전 할당까지)를 벗어나 멈췄습니다(V5 할당량 0%). 남은 예약은 그대로 있습니다.',
    );
    expect(AGENT_RUN_NOTICE_TEXT.scope('free', 'x')).toContain('무료 할당만');
  });

  test('installAgentRunNotice가 큐 알림을 토스트로 건다', () => {
    installAgentRunNotice();
    expect(mockSetAgentRunNotice).toHaveBeenCalledTimes(1);
    const fn = mockSetAgentRunNotice.mock.calls[0][0];
    fn({ kind: 'limit', used: 3, limit: 3, scope: 'free' });
    expect(pushMessage).toHaveBeenCalledWith(AGENT_RUN_NOTICE_TEXT.limit(3), 'info');
  });
});

// ─── 생성 핸들러의 할당량 확인 갈래 ───

function genTask() {
  const scene: any = {
    name: 'scene',
    type: 'scene',
    resolution: Resolution.Custom,
    resolutionWidth: 832,
    resolutionHeight: 1216,
  };
  const session: any = { name: 'project', scenes: new Map([['scene', scene]]), inpaints: new Map() };
  return {
    id: 'g',
    params: {
      session,
      scene: { ...scene },
      outputPath: 'outs/project/scene',
      nodelay: false,
      generationSnapshot: {
        schemaVersion: 1,
        modelVersion: ModelVersion.V5,
        furryMode: false,
        disableQuality: true,
        ucPreset: 'none',
        autoConvertWebp: false,
        autoConvertWebpQuality: 80,
      },
      job: {
        type: 'sd',
        cfgRescale: 0,
        steps: 28,
        promptGuidance: 5,
        prompt: { type: 'text', text: 'girl' },
        sampling: 'k_euler_ancestral',
        uc: '',
        characterPrompts: [],
        useCoords: false,
        legacyPromptConditioning: false,
        normalizeStrength: true,
        varietyPlus: false,
        noiseSchedule: 'karras',
        characterReferences: [],
        backend: { type: 'NAI' },
        vibes: [],
        seed: 1,
      },
    },
    done: 0,
    total: 10,
  } as any;
}

const DEFAULT_WORKER = { id: 'default', name: '메인', isDefault: true };

function defaultCtx(agentScope?: 'free' | 'purchased' | 'anlas'): TaskAttemptContext {
  return {
    attempt: 1,
    signal: new AbortController().signal,
    requestTimeoutMs: 120000,
    pauseTimeoutWhile: (fn) => fn(),
    restartTimeout: jest.fn(),
    imageIndex: 0,
    worker: DEFAULT_WORKER,
    ...(agentScope ? { agentScope } : {}),
  };
}

const usage = (over: any = {}) => ({
  opusSubscribed: true,
  percent: 40,
  purchasedPercent: 0,
  isNegative: false,
  timeUntilNextPercent: 60,
  ...over,
});

const genHandler = (task: any): TaskHandler => taskHandlers.find((h) => h.checkTask(task))!;

describe('생성 핸들러 — 할당량 확인 갈래', () => {
  test('agentScope 없음(사람 예약·승인된 예약) = 종전 확인 창 그대로', async () => {
    refresh.mockImplementation(async () => usage({ percent: 0 }));
    needsPaidConfirm.mockImplementation(() => true);
    confirmAsync.mockImplementation(async () => true);
    const task = genTask();
    await genHandler(task).handleTask(task, { stopped: false }, defaultCtx());
    expect(confirmAsync).toHaveBeenCalledTimes(1);
    expect(approvePaidRisk).toHaveBeenCalledTimes(1);
    expect(generateImage).toHaveBeenCalledTimes(1);
    expect(mockStopAgentRunForScope).not.toHaveBeenCalled();
  });

  test('free: 무료분 0(추가 충전만) = 창 없이 정지 요청·생성하지 않음 / purchased면 생성', async () => {
    refresh.mockImplementation(async () => usage({ percent: 0, purchasedPercent: 30 }));
    const task = genTask();
    const run: TaskQueueRun = { stopped: false, agent: { scope: 'free', limit: 10 } };
    const err = await genHandler(task).handleTask(task, run, defaultCtx('free')).catch((e) => e);
    expect(err.message).toBe(AGENT_RUN_SCOPE_STOP_ERROR);
    expect(mockStopAgentRunForScope).toHaveBeenCalledWith(run, 'V5 할당량 무료 0% + 추가 충전 30%');
    expect(generateImage).not.toHaveBeenCalled();
    expect(confirmAsync).not.toHaveBeenCalled();
    await genHandler(task).handleTask(task, run, defaultCtx('purchased'));
    expect(generateImage).toHaveBeenCalledTimes(1);
    expect(mockStopAgentRunForScope).toHaveBeenCalledTimes(1);
  });

  test('purchased: 과금 위험(조회 실패) = 정지 요청, 확인 창 없음', async () => {
    refresh.mockImplementation(async () => undefined);
    needsPaidConfirm.mockImplementation(() => true);
    const task = genTask();
    const run: TaskQueueRun = { stopped: false, agent: { scope: 'purchased', limit: 10 } };
    const err = await genHandler(task).handleTask(task, run, defaultCtx('purchased')).catch((e) => e);
    expect(err.message).toBe(AGENT_RUN_SCOPE_STOP_ERROR);
    expect(mockStopAgentRunForScope).toHaveBeenCalledWith(run, '할당량을 확인하지 못함');
    expect(confirmAsync).not.toHaveBeenCalled();
    expect(generateImage).not.toHaveBeenCalled();
  });

  test('anlas: 과금 위험이어도 확인 창 없이 생성, 앱 실행 동안의 승인도 남기지 않음', async () => {
    refresh.mockImplementation(async () => usage({ opusSubscribed: false, percent: 0 }));
    needsPaidConfirm.mockImplementation(() => true);
    const task = genTask();
    await genHandler(task).handleTask(task, { stopped: false, agent: { scope: 'anlas', limit: 0 } }, defaultCtx('anlas'));
    expect(confirmAsync).not.toHaveBeenCalled();
    expect(approvePaidRisk).not.toHaveBeenCalled();
    expect(mockStopAgentRunForScope).not.toHaveBeenCalled();
    expect(generateImage).toHaveBeenCalledTimes(1);
  });
});
