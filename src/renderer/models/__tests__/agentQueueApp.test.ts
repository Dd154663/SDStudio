// 묶음 4 파트 4 — 예약 창(models/agentQueueApp.ts)의 배선. 큐·서비스는 가짜(jest.mock) — 실제 큐·NovelAI 없음.
//   · 비용 사실을 예약 사슬과 같은 자리에서 읽는다(생성 씬 = 고른 사전 세팅의 스텝·공용 레퍼런스, 변형 씬 = 덮어쓰기 해상도·메인 스텝)
//   · 부스트 복제 배수(참여 조회는 실제 넣기만) · 넣은 장 수 = 새 에이전트 작업 total 합
//   · 빼기에 빈 목록을 주면 큐를 건드리지 않는다(큐 쪽은 빈 인자를 「전부」로 읽음) · 계정 칸
//   · 시작 도구 묶음 파트 4: 미승인 에이전트 몫(total − done)·보류함 넘기기·승인 대기 조회

const mockReservations = new WeakMap<object, (task: any) => void>();
const mockUnconfirmed: { total: number; done: number }[] = [];
const mockHold = { hold: jest.fn(() => ({ status: 'held', id: 'h9', createdAt: 1 })), current: jest.fn(() => null as any) };
const mockQueueWorkflow = jest.fn();
const mockQueueScene = jest.fn();
const mockPlanner = {
  getSettings: jest.fn(async () => ({ mode: 'off', scope: 'free', variantTasks: false })),
  getParticipants: jest.fn(async () => ({ participants: [{ id: 'x' }] })),
};

jest.mock('..', () => ({
  taskQueueService: {
    isGenerationHost: true,
    isRunning: () => false,
    statsAllTasks: () => ({ done: 2, total: 9 }),
    agentRemainingImageCount: () => 3,
    agentRemainingFromScene: () => 1,
    agentReservations: mockReservations,
    taskSet: {},
    addEventListener: jest.fn(),
    removeEventListener: jest.fn(),
    captureGenerationSnapshot: async () => ({ modelVersion: '5-full' }),
    withProgressBatch: async (cb: () => Promise<unknown>) => cb(),
    removeAgentTasks: jest.fn(() => ({ tasks: 1, images: 4 })),
    boostPlanner: mockPlanner,
    unconfirmedAgentTaskList: () => mockUnconfirmed.slice(),
  },
  imageService: { getOutputs: (_s: any, sc: any) => sc.__outputs ?? [] },
  opusUsageService: { status: undefined, fetchedAt: 0 },
}));
jest.mock('../sceneQueueActions', () => ({ queueScene: (...a: any[]) => mockQueueScene(...a) }));
jest.mock('../TaskQueueService', () => ({ queueWorkflow: (...a: any[]) => mockQueueWorkflow(...a) }));
jest.mock('../agentQueueHoldApp', () => ({ agentQueueHold: mockHold }));

import { agentQueuePort } from '../agentQueueApp';
import { forgetAnlasBalance, rememberAnlasBalance } from '../anlasBalanceCache';

const index = jest.requireMock('..');

function sessionWith(mainSteps: number, sharedRefs: unknown[] = []) {
  const presets: Record<string, any> = { 기본: { name: '기본', steps: mainSteps }, 긴스텝: { name: '긴스텝', steps: 40 } };
  return {
    name: 'P',
    scenes: new Map(),
    inpaints: new Map(),
    selectedWorkflow: { workflowType: 'SDImageGen', presetName: '기본' },
    getCommonSetup: (flow: any) => ['SDImageGen', presets[flow.presetName], { characterReferences: sharedRefs }, {}],
  } as any;
}

beforeEach(() => {
  mockQueueWorkflow.mockReset();
  mockQueueScene.mockReset();
  mockPlanner.getSettings.mockClear();
  mockPlanner.getParticipants.mockClear();
  index.taskQueueService.removeAgentTasks.mockClear();
});

describe('비용 추정 — 예약 사슬과 같은 값', () => {
  test('생성 씬: 고른 사전 세팅의 스텝으로 판정(28 = 무료, 40 = Anlas)', async () => {
    const s = sessionWith(28);
    const sc = { type: 'scene', name: 'a', resolution: 'portrait', mains: [] } as any;
    const est = await agentQueuePort.begin({ boost: false });
    expect(est.estimate(s, sc, '기본').cost).toEqual({ costClass: 'quota', referenceAnlasPerImage: 0, usesAnlas: false });
    expect(est.estimate(s, sc, '긴스텝').cost).toMatchObject({ costClass: 'anlas', usesAnlas: true });
  });

  test('변형 씬: 덮어쓰기 해상도가 있으면 그것, 스텝은 메인 사전 세팅 값(씬 프리셋 값 아님)', async () => {
    const s = sessionWith(28);
    const big = { type: 'inpaint', name: 'v', resolution: 'portrait', mains: [], workflowType: 'SDI2I', preset: { image: 'x.png', steps: 50, overrideResolution: 'large_portrait' } } as any;
    const plain = { ...big, preset: { image: 'x.png', steps: 50, overrideResolution: '' } };
    const est = await agentQueuePort.begin({ boost: false });
    expect(est.estimate(s, big, undefined).cost?.usesAnlas).toBe(true);
    expect(est.estimate(s, plain, undefined).cost).toMatchObject({ costClass: 'quota', usesAnlas: false });
  });

  test('모르는 해상도는 비용 판정 불가(costError)', async () => {
    const s = sessionWith(28);
    const sc = { type: 'scene', name: 'a', resolution: '없는해상도', mains: [] } as any;
    const est = await agentQueuePort.begin({ boost: false });
    const e = est.estimate(s, sc, '기본');
    expect(e.cost).toBeUndefined();
  });

  test('복제 부스트 — 실제 넣기만 참여 조회(1 + 참여 1 = 배수 2), 미리보기는 배수 모름', async () => {
    mockPlanner.getSettings.mockResolvedValue({ mode: 'replicate', scope: 'free', variantTasks: false } as any);
    const s = sessionWith(28);
    const sc = { type: 'scene', name: 'a', resolution: 'portrait', mains: [] } as any;
    const real = await agentQueuePort.begin({ boost: true });
    expect(real.estimate(s, sc, '기본').boost).toBe(2);
    expect(mockPlanner.getParticipants).toHaveBeenCalledTimes(1);
    const peek = await agentQueuePort.begin({ boost: false });
    expect(peek.estimate(s, sc, '기본')).toMatchObject({ boost: 1, boostUnknown: true });
    expect(mockPlanner.getParticipants).toHaveBeenCalledTimes(1);
    mockPlanner.getSettings.mockResolvedValue({ mode: 'off', scope: 'free', variantTasks: false } as any);
  });
});

describe('넣기·빼기', () => {
  test('생성 씬은 고른 작업 종류 + 준 사전 세팅으로 queueWorkflow(출처 agent), 넣은 장 수 = 새 에이전트 작업 total', async () => {
    const s = sessionWith(28);
    const sc = { type: 'scene', name: 'a', resolution: 'portrait', mains: [] } as any;
    mockQueueWorkflow.mockImplementation(async (session, _flow, scene, _count, snapshot) => {
      const add = mockReservations.get(snapshot)!;
      for (const id of ['n1', 'n2']) add({ id, params: { session, scene }, done: 0, total: 4 });
    });
    const est = await agentQueuePort.begin({ boost: false });
    const pending = est.batch(() => est.reserve(s, sc, '긴스텝', 4));
    // 첫 await 전에 예약 함수 호출이 시작됐다
    expect(mockQueueWorkflow).toHaveBeenCalledTimes(1);
    expect(await pending).toBe(8);
    const args = mockQueueWorkflow.mock.calls[0];
    expect(args[1]).toEqual({ workflowType: 'SDImageGen', presetName: '긴스텝' });
    expect(args[5]).toBe('agent');
    expect(est.jobId).toBeDefined();
  });

  test('변형 씬은 queueScene(…, 스냅숏, undefined, agent)', async () => {
    const s = sessionWith(28);
    const v = { type: 'inpaint', name: 'v', resolution: 'portrait', mains: [], workflowType: 'SDInpaint', preset: { image: 'x.png' } } as any;
    mockQueueScene.mockResolvedValue(undefined);
    const est = await agentQueuePort.begin({ boost: false });
    expect(await est.reserve(s, v, undefined, 2)).toBe(0);
    expect(mockQueueScene.mock.calls[0].slice(2)).toEqual([2, { modelVersion: '5-full' }, undefined, 'agent']);
  });

  test('빼기 — 빈 목록이면 큐를 건드리지 않고, 있으면 그 씬들만(객체 집합)', () => {
    expect(agentQueuePort.withdrawAgent({} as any, [])).toEqual({ tasks: 0, images: 0 });
    expect(index.taskQueueService.removeAgentTasks).not.toHaveBeenCalled();
    const a = { name: 'a' } as any;
    expect(agentQueuePort.withdrawAgent({} as any, [a])).toEqual({ tasks: 1, images: 4 });
    const set = index.taskQueueService.removeAgentTasks.mock.calls[0][0] as Set<unknown>;
    expect(Array.from(set)).toEqual([a]);
  });

  test('큐 상태·거르기', () => {
    expect(agentQueuePort.remainingTotal()).toBe(7);
    expect(agentQueuePort.agentRemaining()).toBe(3);
    expect(agentQueuePort.matchesFilter({} as any, { mains: [], __outputs: [] } as any, 'empty')).toBe(true);
    expect(agentQueuePort.matchesFilter({} as any, { mains: ['1'], __outputs: ['x'] } as any, 'no-favorites')).toBe(false);
  });
});

describe('계정 칸 — 마지막으로 받아 둔 값만', () => {
  test('없으면 null, 잔액을 받아 두면 값과 시각, 로그아웃이면 지움', () => {
    forgetAnlasBalance();
    expect(agentQueuePort.account()).toEqual({ v5Quota: null, anlas: null });
    rememberAnlasBalance(321, 1000);
    rememberAnlasBalance('x');
    expect(agentQueuePort.account().anlas).toEqual({ value: 321, at: 1000 });
    index.opusUsageService.status = { opusSubscribed: true, percent: 12, purchasedPercent: 0, isNegative: false, timeUntilNextPercent: 0 };
    index.opusUsageService.fetchedAt = 5;
    expect(agentQueuePort.account().v5Quota).toEqual({ opusSubscribed: true, percent: 12, purchasedPercent: 0, isNegative: false, fetchedAt: 5 });
    forgetAnlasBalance();
    expect(agentQueuePort.account().anlas).toBeNull();
  });
});

describe('보류 기준·보류함 — 시작 도구 묶음 파트 4', () => {
  test('미승인 에이전트 몫 = 미승인 작업의 total − done 합(음수는 0)', () => {
    mockUnconfirmed.length = 0;
    expect(agentQueuePort.unconfirmedAgentRemaining()).toBe(0);
    mockUnconfirmed.push({ total: 100, done: 30 }, { total: 5, done: 9 }, { total: 50, done: 0 });
    expect(agentQueuePort.unconfirmedAgentRemaining()).toBe(120);
    mockUnconfirmed.length = 0;
  });

  test('보류는 보류함에 그대로 넘기고, 승인 대기는 장 수·씬 수만', () => {
    const req = { fingerprint: 'f', project: 'P', type: 'scene' as const, scenes: ['a'], count: 1, images: 310, freeImages: 310, anlasImages: 0 };
    expect(agentQueuePort.hold(req)).toEqual({ status: 'held', id: 'h9', createdAt: 1 });
    expect(mockHold.hold).toHaveBeenCalledWith(req);
    expect(agentQueuePort.pendingApproval()).toBeNull();
    mockHold.current.mockReturnValueOnce({ id: 'h9', images: 310, scenes: 1, freeImages: 310, anlasImages: 0, project: 'P', createdAt: 1 });
    expect(agentQueuePort.pendingApproval()).toEqual({ images: 310, scenes: 1 });
  });
});
