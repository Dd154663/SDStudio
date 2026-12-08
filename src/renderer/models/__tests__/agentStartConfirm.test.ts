/**
 * 사람이 생성을 시작할 때의 에이전트 예약 확인(묶음 4 파트 3).
 *  - 에이전트 예약이 없으면 종전과 같은 틱·같은 순서로 시작하고 확인 함수는 불리지 않는다.
 *  - 확인하지 않은 에이전트 예약이 있으면 확인 함수가 한 번 불리고 with / without / cancel 대로 한다.
 *  - 보조 창의 calculateCost 는 호스트 미러의 유료 목록을 돌려준다(하단 「생성 시작」 유료 확인 누락 고치기).
 */
const getConfig = jest.fn(async (): Promise<any> => ({}));
const delegateRun = jest.fn(async () => {});
const delegateComplete = jest.fn(async (_p: any) => {});

jest.mock('..', () => ({
  backend: { getConfig, delegateRun, delegateComplete },
  imageService: {},
  isMobile: false,
  localAIService: {},
  promptService: {},
  sessionService: {},
  taskQueueService: { setAgentStartConfirm: jest.fn() },
  workFlowService: {},
}));

jest.mock('../AppService', () => ({
  appState: { pushMessage: jest.fn(), pushDialog: jest.fn(), pushDialogAsync: jest.fn() },
}));

jest.mock('../PersistenceService', () => ({
  persistService: { write: jest.fn(async () => {}) },
}));

jest.mock('../PromptService', () => ({
  expandPieces: jest.fn(),
  lowerPromptNode: jest.fn(),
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

jest.mock('../TaskHandlers', () => ({
  generationCostFactsOfTask: jest.fn(),
}));

jest.mock('../../componenets/TaskQueueControl', () => ({
  QUEUE_EMPTY_NOTICE: '예약 없음 안내',
}));

import {
  AgentStartChoice,
  AgentStartConfirmHandler,
  AgentStartConfirmRequest,
  CostItem,
  MIRROR_COST_ITEM_LIMIT,
  TaskHandler,
  TaskQueueService,
  TaskTimeEstimator,
} from '../TaskQueueService';
import {
  agentStartConfirmText,
  createAgentStartConfirmHandler,
  summarizeAgentStartTasks,
} from '../agentStartConfirm';
import { summarizeGenerationCost } from '../generationCost';

function makeHandler(costs: (task: any) => CostItem[] = () => []): TaskHandler {
  return {
    createTimeEstimator: () => new TaskTimeEstimator(16, 1000),
    checkTask: () => true,
    handleTask: jest.fn(async () => true),
    getNumTries: () => 1,
    handleDelay: jest.fn(async () => {}),
    getInfo: () => ({ name: 'test', emoji: 'T' }),
    calculateCost: costs,
  };
}

const session = { name: 'project' } as any;
const sceneA = { name: 'a', type: 'scene' } as any;
const sceneB = { name: 'b', type: 'scene' } as any;

function param(scene: any, origin?: 'agent') {
  return {
    session,
    scene,
    job: { type: 'sd' },
    outputPath: `outs/${scene.name}`,
    generationSnapshot: { schemaVersion: 1 } as any,
    ...(origin ? { origin } : {}),
  } as any;
}

// 실행 루프는 돌리지 않는다 — 시작 여부·순서만 본다(끝나지 않는 약속이라 currentRun 이 남는다).
function service(handlers: TaskHandler[] = [makeHandler()]) {
  const s = new TaskQueueService(handlers);
  const runInternal = jest
    .spyOn(s, 'runInternal')
    .mockImplementation(() => new Promise<void>(() => {}));
  return { s, runInternal };
}

function cleanup(s: TaskQueueService) {
  const a = s as any;
  if (a.logsSaveTimer) clearTimeout(a.logsSaveTimer);
  a.logsSaveTimer = null;
  if (a.snapshotThrottle) clearTimeout(a.snapshotThrottle);
  a.snapshotThrottle = null;
  a.currentRun = undefined;
}

// 답을 밖에서 정하는 확인 함수
function deferredConfirm() {
  const calls: AgentStartConfirmRequest[] = [];
  let resolve: (c: AgentStartChoice) => void = () => {};
  const handler: AgentStartConfirmHandler = {
    confirm: jest.fn((req: AgentStartConfirmRequest) => {
      calls.push(req);
      return new Promise<AgentStartChoice>((r) => {
        resolve = r;
      });
    }),
    queueEmpty: jest.fn(),
  };
  return { handler, calls, answer: (c: AgentStartChoice) => resolve(c) };
}

const flush = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

beforeEach(() => {
  jest.spyOn(console, 'error').mockImplementation(() => {});
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  jest.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('에이전트 예약이 없을 때 — 종전과 같은 길', () => {
  test('사람 예약만 있으면 같은 틱에 시작하고 확인 함수는 불리지 않는다', () => {
    const { s, runInternal } = service();
    const { handler } = deferredConfirm();
    s.setAgentStartConfirm(handler);
    s.addTaskLocal(param(sceneA), 2);
    const order: string[] = [];
    s.addEventListener('start', () => order.push('start'));
    s.run();
    order.push('after-run');
    expect(runInternal).toHaveBeenCalledTimes(1);
    expect(order).toEqual(['start', 'after-run']);
    expect(s.isRunning()).toBe(true);
    expect(handler.confirm).not.toHaveBeenCalled();
    cleanup(s);
  });

  test('빈 큐도 종전처럼 바로 시작한다(확인 함수가 없어도)', () => {
    const { s, runInternal } = service();
    s.runLocal();
    expect(runInternal).toHaveBeenCalledTimes(1);
    expect(s.isRunning()).toBe(true);
    cleanup(s);
  });

  test('이미 돌고 있으면 아무것도 하지 않는다', () => {
    const { s, runInternal } = service();
    const { handler } = deferredConfirm();
    s.setAgentStartConfirm(handler);
    s.runLocal();
    s.addTaskLocal(param(sceneA, 'agent'), 1);
    s.runLocal();
    expect(runInternal).toHaveBeenCalledTimes(1);
    expect(handler.confirm).not.toHaveBeenCalled();
    cleanup(s);
  });
});

describe('확인하지 않은 에이전트 예약이 있을 때', () => {
  test('확인 함수가 한 번 불리고, 남은 장과 작업이 넘어간다 — 답 전에는 시작하지 않는다', async () => {
    const { s, runInternal } = service();
    const { handler, calls } = deferredConfirm();
    s.setAgentStartConfirm(handler);
    s.addTaskLocal(param(sceneA), 2);
    s.addTaskLocal(param(sceneB, 'agent'), 3);
    for (const t of s.queue) if (t && t.params.origin === 'agent') t.done = 1; // 앞서 1장 끝남 → 남은 장 2
    s.run();
    expect(runInternal).not.toHaveBeenCalled();
    expect(s.isRunning()).toBe(false);
    expect(s.isAgentStartPending()).toBe(true);
    expect(handler.confirm).toHaveBeenCalledTimes(1);
    expect(calls[0].tasks).toHaveLength(1);
    expect(calls[0].tasks[0].remaining).toBe(2);
    expect(calls[0].tasks[0].task.params.scene).toBe(sceneB);
    cleanup(s);
  });

  test('함께 생성: 에이전트 작업을 확인함으로 표시하고 한 번 시작한다', async () => {
    const { s, runInternal } = service();
    const { handler, answer } = deferredConfirm();
    s.setAgentStartConfirm(handler);
    s.addTaskLocal(param(sceneB, 'agent'), 3);
    s.run();
    answer('with');
    await flush();
    expect(runInternal).toHaveBeenCalledTimes(1);
    expect(s.queue.peek().agentConfirmed).toBe(true);
    expect(s.isAgentStartPending()).toBe(false);
    cleanup(s);
  });

  test('빼고 생성: 확인하지 않은 에이전트 작업만 빼고(확인한 것과 사람 예약은 남김) 시작한다', async () => {
    const { s, runInternal } = service();
    const { handler, answer } = deferredConfirm();
    s.setAgentStartConfirm(handler);
    s.addTaskLocal(param(sceneA), 1);
    s.addTaskLocal(param(sceneB, 'agent'), 2);
    // 이미 확인한 에이전트 작업 하나
    s.addTaskLocal(param(sceneA, 'agent'), 4);
    let confirmedTask: any;
    for (const t of s.queue) if (t && t.total === 4) confirmedTask = t;
    confirmedTask.agentConfirmed = true;
    s.run();
    answer('without');
    await flush();
    const left = [...s.queue].filter(Boolean).map((t: any) => [t.params.origin ?? 'human', t.total]);
    expect(left).toEqual([
      ['human', 1],
      ['agent', 4],
    ]);
    expect(s.statsAllTasks()).toEqual({ done: 0, total: 5 });
    expect(runInternal).toHaveBeenCalledTimes(1);
    cleanup(s);
  });

  test('빼고 생성 뒤 큐가 비면 시작하지 않고 예약 없음 안내를 부른다', async () => {
    const { s, runInternal } = service();
    const { handler, answer } = deferredConfirm();
    s.setAgentStartConfirm(handler);
    s.addTaskLocal(param(sceneB, 'agent'), 2);
    s.run();
    answer('without');
    await flush();
    expect(s.queue.isEmpty()).toBe(true);
    expect(runInternal).not.toHaveBeenCalled();
    expect(handler.queueEmpty).toHaveBeenCalledTimes(1);
    cleanup(s);
  });

  test('취소: 시작하지 않고 큐는 그대로', async () => {
    const { s, runInternal } = service();
    const { handler, answer } = deferredConfirm();
    s.setAgentStartConfirm(handler);
    s.addTaskLocal(param(sceneB, 'agent'), 2);
    s.run();
    answer('cancel');
    await flush();
    expect(runInternal).not.toHaveBeenCalled();
    expect(s.pendingImageCount()).toBe(2);
    expect(s.queue.peek().agentConfirmed).toBeUndefined();
    expect(s.isAgentStartPending()).toBe(false);
    cleanup(s);
  });

  test('확인 대기 중 run() 을 여러 번 불러도 창은 하나, 답이 오면 한 번만 시작', async () => {
    const { s, runInternal } = service();
    const { handler, answer } = deferredConfirm();
    s.setAgentStartConfirm(handler);
    s.addTaskLocal(param(sceneB, 'agent'), 2);
    s.run();
    s.run();
    s.runLocal();
    expect(handler.confirm).toHaveBeenCalledTimes(1);
    answer('with');
    await flush();
    s.run(); // 이미 돌고 있다
    expect(runInternal).toHaveBeenCalledTimes(1);
    cleanup(s);
  });

  test('확인한 작업은 멈췄다 다시 시작해도 묻지 않고, 그 뒤 새로 들어온 에이전트 작업은 다음 시작 때 묻는다', async () => {
    const { s, runInternal } = service();
    const { handler, answer, calls } = deferredConfirm();
    s.setAgentStartConfirm(handler);
    s.addTaskLocal(param(sceneB, 'agent'), 2);
    s.run();
    answer('with');
    await flush();
    // 도는 중에 들어온 에이전트 작업 — 묻지 않고 같은 큐에서 이어서 돈다
    s.addTaskLocal(param(sceneA, 'agent'), 1);
    expect(handler.confirm).toHaveBeenCalledTimes(1);
    s.stop();
    // 다시 시작 — 확인한 작업은 빼고, 새 작업만 묻는다
    s.run();
    expect(handler.confirm).toHaveBeenCalledTimes(2);
    expect(calls[1].tasks.map((t) => t.task.params.scene)).toEqual([sceneA]);
    answer('with');
    await flush();
    expect(runInternal).toHaveBeenCalledTimes(2);
    s.stop();
    s.run(); // 모두 확인함 — 같은 틱에 시작
    expect(runInternal).toHaveBeenCalledTimes(3);
    expect(handler.confirm).toHaveBeenCalledTimes(2);
    cleanup(s);
  });

  test('창이 떠 있는 동안 새로 들어온 에이전트 작업은 「함께 생성」 뒤 한 번 더 묻는다', async () => {
    const { s, runInternal } = service();
    const { handler, answer, calls } = deferredConfirm();
    s.setAgentStartConfirm(handler);
    s.addTaskLocal(param(sceneB, 'agent'), 2);
    s.run();
    s.addTaskLocal(param(sceneA, 'agent'), 5);
    answer('with');
    await flush();
    expect(runInternal).not.toHaveBeenCalled();
    expect(handler.confirm).toHaveBeenCalledTimes(2);
    expect(calls[1].tasks.map((t) => t.remaining)).toEqual([5]);
    answer('with');
    await flush();
    expect(runInternal).toHaveBeenCalledTimes(1);
    cleanup(s);
  });

  test('확인 함수가 없으면 시작하지 않는다(경고 한 줄)', async () => {
    const { s, runInternal } = service();
    s.addTaskLocal(param(sceneB, 'agent'), 2);
    s.run();
    await flush();
    expect(runInternal).not.toHaveBeenCalled();
    expect(console.warn).toHaveBeenCalledTimes(1);
    expect(s.isAgentStartPending()).toBe(false);
    cleanup(s);
  });

  test('확인 함수가 예외를 던지면 시작하지 않는다', async () => {
    const { s, runInternal } = service();
    s.setAgentStartConfirm({ confirm: jest.fn(async () => { throw new Error('x'); }) });
    s.addTaskLocal(param(sceneB, 'agent'), 2);
    s.run();
    await flush();
    expect(runInternal).not.toHaveBeenCalled();
    cleanup(s);
  });

  test('위임 시작(onDelegateRun → runLocal)도 같은 판정을 지난다', async () => {
    const { s, runInternal } = service();
    const { handler, answer } = deferredConfirm();
    s.setAgentStartConfirm(handler);
    let delegateRunCb: (() => void) | undefined;
    const backendMod = jest.requireMock('..').backend;
    Object.assign(backendMod, {
      isGenerationHost: jest.fn(async () => true),
      onGenerationHostChanged: jest.fn(),
      onGenerationPeerCount: jest.fn(),
      onDelegateTask: jest.fn(),
      onDelegateCancel: jest.fn(),
      onDelegateRun: jest.fn((cb: () => void) => {
        delegateRunCb = cb;
      }),
      onDelegateStop: jest.fn(),
      onDelegateComplete: jest.fn(),
      onDelegateQueueSnapshot: jest.fn(),
    });
    await s.initGenerationHostBridge();
    s.addTaskLocal(param(sceneB, 'agent'), 2);
    delegateRunCb!();
    expect(handler.confirm).toHaveBeenCalledTimes(1);
    expect(runInternal).not.toHaveBeenCalled();
    answer('with');
    await flush();
    expect(runInternal).toHaveBeenCalledTimes(1);
    cleanup(s);
  });

  test('보조 창의 run() 은 판정 없이 호스트에 위임한다(판정은 호스트에서)', () => {
    const { s, runInternal } = service();
    const { handler } = deferredConfirm();
    s.setAgentStartConfirm(handler);
    s.isGenerationHost = false;
    s.run();
    expect(delegateRun).toHaveBeenCalled();
    expect(handler.confirm).not.toHaveBeenCalled();
    expect(runInternal).not.toHaveBeenCalled();
    cleanup(s);
  });
});

describe('확인 창의 숫자와 글', () => {
  const facts = (over: any = {}) => ({
    kind: 'gen',
    fast: false,
    isV5: true,
    width: 832,
    height: 1216,
    steps: 28,
    hasCharacterReference: false,
    modelVersion: 'v5',
    referenceCount: 0,
    ...over,
  });

  // 캐릭터 레퍼런스는 이 창에서 Anlas 소모로 세지도, 따로 적지도 않는다(사용자 결정 2026-11-25·2026-12-06)
  test('남은 장만 세고, 레퍼런스만 쓰는 장은 Anlas 소모로 세지 않는다', () => {
    const tasks = [
      { task: { id: 'free' } as any, remaining: 100 },
      { task: { id: 'big' } as any, remaining: 10 },
      { task: { id: 'ref' } as any, remaining: 10 },
    ];
    const factsOf = (task: any) =>
      task.id === 'free'
        ? (facts() as any)
        : task.id === 'big'
          ? (facts({ width: 1536, height: 1536 }) as any)
          : (facts({ hasCharacterReference: true, referenceCount: 1 }) as any);
    const summary = summarizeAgentStartTasks({ tasks }, undefined, factsOf);
    expect(summary.images).toBe(120);
    expect(summary.freeImages).toBe(110);
    expect(summary.anlasImages).toBe(10);
    expect(summary.referenceImages).toBe(10);
    expect(agentStartConfirmText(summary)).toBe(
      '에이전트가 넣은 예약이 함께 생성됩니다.\n' + '에이전트 예약 120장 (무료 범위 110장, Anlas 소모 10장)',
    );
  });

  test('모두 무료면 「(모두 무료 범위)」, 레퍼런스 줄 없음', () => {
    const summary = summarizeGenerationCost([{ facts: facts() as any, images: 7 }]);
    expect(agentStartConfirmText(summary)).toBe(
      '에이전트가 넣은 예약이 함께 생성됩니다.\n에이전트 예약 7장 (모두 무료 범위)',
    );
  });

  test('레퍼런스만 쓰는 예약은 「(모두 무료 범위)」, 레퍼런스 줄 없음', () => {
    const summary = summarizeGenerationCost([
      { facts: facts({ hasCharacterReference: true, referenceCount: 1 }) as any, images: 2 },
      { facts: facts({ hasCharacterReference: true, referenceCount: 3 }) as any, images: 3 },
    ]);
    expect(agentStartConfirmText(summary)).toBe(
      '에이전트가 넣은 예약이 함께 생성됩니다.\n에이전트 예약 5장 (모두 무료 범위)',
    );
  });

  test('사실을 얻지 못한 작업은 Anlas 소모로 센다', () => {
    const summary = summarizeAgentStartTasks(
      { tasks: [{ task: {} as any, remaining: 4 }] },
      undefined,
      () => {
        throw new Error('unknown resolution');
      },
    );
    expect(summary.anlasImages).toBe(4);
  });

  test('확인 창: 고르기 둘(내장 취소 별도), 값 대응, 닫기는 취소', async () => {
    const pushDialogAsync = jest.fn(async (_d: any) => 'with' as string | undefined);
    const pushMessage = jest.fn();
    const handler = createAgentStartConfirmHandler({
      pushDialogAsync,
      pushMessage,
      getFallbackModelVersion: async () => 'v5',
      emptyNotice: '예약 없음 안내',
    });
    const { generationCostFactsOfTask } = jest.requireMock('../TaskHandlers');
    generationCostFactsOfTask.mockReturnValue(facts());
    const req = { tasks: [{ task: {} as any, remaining: 3 }] };
    expect(await handler.confirm(req)).toBe('with');
    const dialog = pushDialogAsync.mock.calls[0][0];
    expect(dialog.type).toBe('select');
    expect(dialog.items).toEqual([
      { text: '함께 생성', value: 'with' },
      { text: '에이전트 예약은 빼고 생성', value: 'without' },
    ]);
    expect(dialog.text).toContain('에이전트 예약 3장 (모두 무료 범위)');
    expect(generationCostFactsOfTask).toHaveBeenCalledWith(req.tasks[0].task, 'v5');
    pushDialogAsync.mockResolvedValueOnce('without');
    expect(await handler.confirm(req)).toBe('without');
    pushDialogAsync.mockResolvedValueOnce(undefined);
    expect(await handler.confirm(req)).toBe('cancel');
    handler.queueEmpty!();
    expect(pushMessage).toHaveBeenCalledWith('예약 없음 안내');
  });
});

describe('보조 창의 유료 목록(B)', () => {
  const paid = (task: any): CostItem[] =>
    task.params.scene.name.startsWith('p') ? [{ scene: task.params.scene.name, text: '씬 해상도가 큼' }] : [];

  test('호스트 창의 calculateCost 는 종전과 같은 값(전체 목록)', () => {
    const { s } = service([makeHandler(paid)]);
    for (let i = 0; i < 12; i++) s.addTaskLocal(param({ name: 'p' + i, type: 'scene' }), 1);
    s.addTaskLocal(param({ name: 'free', type: 'scene' }), 1);
    expect(s.calculateCost()).toHaveLength(12);
    cleanup(s);
  });

  test('미러에 앞 10줄을 싣고, 보조 창의 calculateCost 는 그 목록을 돌려준다', () => {
    const host = service([makeHandler(paid)]).s;
    host.addTaskLocal(param({ name: 'free', type: 'scene' }), 1);
    for (let i = 0; i < 12; i++) host.addTaskLocal(param({ name: 'p' + i, type: 'scene' }), 1);
    const mirror = (host as any).buildMirror();
    expect(mirror.costItems).toHaveLength(MIRROR_COST_ITEM_LIMIT);
    expect(mirror.costItems).toEqual(host.calculateCost().slice(0, MIRROR_COST_ITEM_LIMIT));

    const peer = service([makeHandler(paid)]).s;
    peer.isGenerationHost = false;
    expect(peer.calculateCost()).toEqual([]); // 미러 전
    (peer as any).receiveQueueMirror(mirror);
    expect(peer.calculateCost()).toEqual(mirror.costItems);
    expect(peer.isEmpty()).toBe(false);
    // 무료 큐면 빈 목록 → 확인 없이 시작(종전 호스트와 같은 판단)
    const freeHost = service([makeHandler(paid)]).s;
    freeHost.addTaskLocal(param({ name: 'free', type: 'scene' }), 1);
    (peer as any).receiveQueueMirror((freeHost as any).buildMirror());
    expect(peer.calculateCost()).toEqual([]);
    // 구 호스트 미러(costItems 없음)는 빈 목록
    const { costItems: _drop, ...old } = mirror;
    (peer as any).receiveQueueMirror(old);
    expect(peer.calculateCost()).toEqual([]);
    cleanup(host);
    cleanup(peer);
    cleanup(freeHost);
  });

  test('판정이 실패해도 미러는 만들어진다(목록만 그때까지)', () => {
    const throwing = makeHandler(() => {
      throw new Error('bad');
    });
    const { s } = service([throwing]);
    s.addTaskLocal(param(sceneA), 1);
    const mirror = (s as any).buildMirror();
    expect(mirror.costItems).toEqual([]);
    expect(mirror.total).toBe(1);
    cleanup(s);
  });
});
