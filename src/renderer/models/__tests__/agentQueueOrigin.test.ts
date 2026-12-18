/**
 * 생성 큐의 예약 출처(TaskParam.origin, 묶음 4 기반) — 사람 예약은 종전 그대로(출처 키 없음), 에이전트 예약은
 * 출처가 남고(부스트 A 배수 포함) 집계·조회에 잡히며, 에이전트 몫만 뺄 수 있다. 사람의 빼기는 에이전트 몫도 지운다.
 * 보조 창에서는 에이전트 예약을 받지 않는다(위임 payload 에 출처 칸이 없어 출처가 사라지므로).
 */
const getConfig = jest.fn(async (): Promise<any> => ({}));
const delegateTask = jest.fn(async (_p: any) => {});
const delegateCancel = jest.fn(async (_p: any) => {});
const delegateComplete = jest.fn(async (_p: any) => {});
const captureGenerationSnapshot = jest.fn();

jest.mock('..', () => ({
  backend: { getConfig, delegateTask, delegateCancel, delegateComplete },
  imageService: {},
  isMobile: false,
  localAIService: {},
  promptService: {},
  sessionService: {},
  taskQueueService: { captureGenerationSnapshot },
  workFlowService: { getDef: jest.fn() },
  templateService: {},
  artistLibraryService: {},
}));

jest.mock('../AppService', () => ({
  appState: { pushMessage: jest.fn(), pushDialog: jest.fn() },
}));

jest.mock('../PersistenceService', () => ({
  persistService: { write: jest.fn(async () => {}) },
}));

jest.mock('../PromptService', () => ({
  expandPieces: jest.fn(),
  lowerPromptNode: jest.fn(),
  toPARR: jest.fn(),
  createSDPrompts: jest.fn(),
  createSDCharacterPrompts: jest.fn(),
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

import {
  queueI2IWorkflow,
  queueWorkflow,
  TaskHandler,
  TaskQueueService,
  TaskTimeEstimator,
} from '../TaskQueueService';
import * as taskQueueModule from '../TaskQueueService';
import { queueScene } from '../sceneQueueActions';
import { workFlowService } from '..';
import type { BoostPlannerLike } from '../boostPlanner';
import { AgentGenerationJob } from '../agentGenerationJob';
import { getAgentJob, waitAgentJob } from '../agentJobsApp';

function makeHandler(): TaskHandler {
  return {
    createTimeEstimator: () => new TaskTimeEstimator(16, 1000),
    checkTask: () => true,
    supportsWorkerAccount: () => true,
    handleTask: jest.fn(async () => true),
    getNumTries: () => 1,
    handleDelay: jest.fn(async () => {}),
    getInfo: () => ({ name: 'test', emoji: 'T' }),
    calculateCost: () => [],
  };
}

const sessionP = { name: 'project' } as any;
const sessionQ = { name: 'other' } as any;
const sceneA = { name: 'a', type: 'scene' } as any;
const sceneB = { name: 'b', type: 'scene' } as any;
const sceneC = { name: 'c', type: 'scene' } as any;

function param(session: any, scene: any, origin?: 'agent') {
  return {
    session,
    scene,
    job: { type: 'sd' },
    outputPath: `outs/${session.name}/${scene.name}`,
    generationSnapshot: { schemaVersion: 1 } as any,
    ...(origin ? { origin } : {}),
  } as any;
}

function cleanup(service: TaskQueueService) {
  const s = service as any;
  if (s.logsSaveTimer) clearTimeout(s.logsSaveTimer);
  s.logsSaveTimer = null;
}

beforeEach(() => {
  getConfig.mockReset();
  getConfig.mockImplementation(async () => ({}));
  delegateTask.mockClear();
  delegateCancel.mockClear();
  delegateComplete.mockClear();
  captureGenerationSnapshot.mockReset();
  jest.spyOn(console, 'error').mockImplementation(() => {});
  jest.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(() => {
  jest.restoreAllMocks();
});

test('같은 씬의 사람 예약과 다른 작업을 섞어도 저장 결과와 제거된 장수를 작업별로 구분한다', async () => {
  const handler = makeHandler();
  handler.handleTask = async task => {
    task.params.onComplete?.('outs/project/a/saved.png');
    return true;
  };
  const service = new TaskQueueService([handler]);
  const reserve = async (scene: any, count: number) => {
    const item = param(sessionP, scene, 'agent');
    const job = new AgentGenerationJob(service);
    await job.batch(item.generationSnapshot, () => service.addTask(item, count));
    return job.jobId!;
  };
  try {
    await service.addTask(param(sessionP, sceneA), 1);
    const id = await reserve(sceneA, 1);
    const removed = await reserve(sceneB, 2);
    service.removeTasksFromScene(sceneB);
    expect(getAgentJob(removed)?.status).toBe('cancelled');
    expect(getAgentJob(removed)?.generation?.().cancelled).toBe(2);
    expect(getAgentJob(id)?.generation?.().phase).toBe('queued');
    const stopped = new Promise<void>(resolve => service.addEventListener('stop', () => resolve(), { once: true }));
    service.startByAgent({ scope: 'free', limit: 1 });
    await stopped;
    expect(getAgentJob(id)?.generation?.()).toMatchObject({ phase: 'paused', pauseReason: 'limit', remaining: 1 });
    service.startByAgent({ scope: 'free', limit: 10 });
    const { record } = await waitAgentJob(id, 2000);
    expect(record?.status).toBe('done');
    expect(record?.generation?.(0).files).toEqual([{ scene: 'a', type: 'scene', name: 'saved.png' }]);
  } finally {
    service.stop();
    cleanup(service);
  }
});

describe('출처 칸', () => {
  test('출처 없이 넣은 예약은 종전과 같은 작업(origin 키 없음), 에이전트 집계는 0', async () => {
    const service = new TaskQueueService([makeHandler()]);
    await service.addTask(param(sessionP, sceneA), 2);
    const task = service.queue.peek();
    expect(task.params).not.toHaveProperty('origin');
    expect(task.total).toBe(2);
    expect(service.agentRemainingImageCount()).toBe(0);
    expect(service.agentRemainingFromScene(sessionP, sceneA)).toBe(0);
    expect(service.agentTasks()).toEqual([]);
    expect(service.statsTasksFromScene(sessionP, sceneA)).toEqual({ done: 0, total: 2 });
    cleanup(service);
  });

  test('출처 agent로 넣은 예약은 작업에 출처가 남고 집계·조회에 잡힌다', async () => {
    const service = new TaskQueueService([makeHandler()]);
    await service.addTask(param(sessionP, sceneA), 2);
    await service.addTask(param(sessionP, sceneA, 'agent'), 3);
    await service.addTask(param(sessionP, sceneB, 'agent'), 4);
    expect([...service.queue].map((t) => t!.params.origin)).toEqual([undefined, 'agent', 'agent']);
    expect(service.agentRemainingImageCount()).toBe(7);
    expect(service.agentRemainingFromScene(sessionP, sceneA)).toBe(3);
    expect(service.agentRemainingFromScene(sessionP, sceneB)).toBe(4);
    // 기존 씬 통계는 출처를 가리지 않는다(모양 그대로)
    expect(service.statsTasksFromScene(sessionP, sceneA)).toEqual({ done: 0, total: 5 });
    const views = service.agentTasks();
    expect(views.map((v) => [v.sceneKey, v.projectKey, v.total, v.remaining])).toEqual([
      ['project/scene/a', 'project', 3, 3],
      ['project/scene/b', 'project', 4, 4],
    ]);
    expect(views[0].params.scene).toBe(sceneA);
    // 조회는 내부 작업 객체가 아니다
    expect(views[0]).not.toBe([...service.queue][1]);
    cleanup(service);
  });

  test('진행된 장은 남은 장에서 빠진다', async () => {
    const service = new TaskQueueService([makeHandler()]);
    await service.addTask(param(sessionP, sceneA, 'agent'), 3);
    service.queue.peek().done = 1;
    expect(service.agentRemainingImageCount()).toBe(2);
    expect(service.agentTasks()[0].remaining).toBe(2);
    cleanup(service);
  });

  test('부스트 A 배수로 늘어난 장도 같은 출처(같은 작업)로 센다', async () => {
    const planner = {
      getSettings: jest.fn(async () => ({ mode: 'replicate', scope: 'free', variantTasks: false, modelVersion: 'v5' })),
      getParticipants: jest.fn(async () => ({
        activeName: '메인',
        participants: [
          { id: 'b', name: 'B', token: 't-b' },
          { id: 'c', name: 'C', token: 't-c' },
        ],
      })),
    } as unknown as BoostPlannerLike;
    const service = new TaskQueueService([makeHandler()]);
    service.boostPlanner = planner;
    await service.addTask(param(sessionP, sceneA, 'agent'), 4);
    const task = service.queue.peek();
    expect(task.boostShares).toBe(3);
    expect(task.total).toBe(12);
    expect(task.params.origin).toBe('agent');
    expect(service.agentRemainingImageCount()).toBe(12);
    expect(service.removeAgentTasks()).toEqual({ tasks: 1, images: 12 });
    expect(service.statsAllTasks()).toEqual({ done: 0, total: 0 });
    cleanup(service);
  });
});

describe('removeAgentTasks', () => {
  async function mixed() {
    const service = new TaskQueueService([makeHandler()]);
    await service.addTask(param(sessionP, sceneA), 2); // 사람
    await service.addTask(param(sessionP, sceneA, 'agent'), 3);
    await service.addTask(param(sessionP, sceneB, 'agent'), 4);
    await service.addTask(param(sessionQ, sceneC, 'agent'), 5);
    await service.addTask(param(sessionQ, sceneC), 1); // 사람
    return service;
  }

  test('씬을 짚지 않으면 에이전트 몫 전부를 빼고 사람 예약은 남는다', async () => {
    const service = await mixed();
    expect(service.removeAgentTasks()).toEqual({ tasks: 3, images: 12 });
    expect([...service.queue].map((t) => t!.params.origin)).toEqual([undefined, undefined]);
    expect(service.statsAllTasks()).toEqual({ done: 0, total: 3 });
    expect(service.statsTasksFromScene(sessionP, sceneA)).toEqual({ done: 0, total: 2 });
    expect(service.statsTasksFromScene(sessionP, sceneB)).toEqual({ done: 0, total: 0 });
    expect(service.projectQueueSnapshot().remains).toEqual({ project: 2, other: 1 });
    expect(service.agentRemainingImageCount()).toBe(0);
    cleanup(service);
  });

  test('씬을 짚으면 그 씬의 에이전트 몫만 뺀다', async () => {
    const service = await mixed();
    const onProgress = jest.fn();
    service.addEventListener('progress', onProgress);
    expect(service.removeAgentTasks(new Set([sceneA, sceneC]))).toEqual({ tasks: 2, images: 8 });
    expect(onProgress).toHaveBeenCalledTimes(1);
    expect(service.statsTasksFromScene(sessionP, sceneA)).toEqual({ done: 0, total: 2 });
    expect(service.statsTasksFromScene(sessionP, sceneB)).toEqual({ done: 0, total: 4 });
    expect(service.statsTasksFromScene(sessionQ, sceneC)).toEqual({ done: 0, total: 1 });
    expect(service.projectQueueSnapshot().remains).toEqual({ project: 6, other: 1 });
    expect(service.statsAllTasks()).toEqual({ done: 0, total: 7 });
    expect(service.agentRemainingImageCount()).toBe(4);
    expect(service.agentRemainingFromScene(sessionP, sceneB)).toBe(4);
    // 큐 순서는 그대로
    expect([...service.queue].map((t) => [t!.params.scene.name, t!.params.origin])).toEqual([
      ['a', undefined],
      ['b', 'agent'],
      ['c', undefined],
    ]);
    cleanup(service);
  });

  test('뺄 것이 없으면 0 이고 큐를 다시 쌓지 않는다', async () => {
    const service = new TaskQueueService([makeHandler()]);
    await service.addTask(param(sessionP, sceneA), 2);
    const before = service.queue;
    const onProgress = jest.fn();
    service.addEventListener('progress', onProgress);
    expect(service.removeAgentTasks()).toEqual({ tasks: 0, images: 0 });
    expect(service.removeAgentTasks(new Set([sceneA]))).toEqual({ tasks: 0, images: 0 });
    expect(service.queue).toBe(before);
    expect(onProgress).not.toHaveBeenCalled();
    expect(service.statsAllTasks()).toEqual({ done: 0, total: 2 });
    cleanup(service);
  });

  test('보조 창에서는 예외', () => {
    const service = new TaskQueueService([makeHandler()]);
    service.isGenerationHost = false;
    expect(() => service.removeAgentTasks()).toThrow();
    expect(service.agentRemainingImageCount()).toBe(0);
    expect(service.agentTasks()).toEqual([]);
    expect(delegateCancel).not.toHaveBeenCalled();
  });
});

describe('사람의 빼기는 에이전트 몫도 지운다', () => {
  test('씬 단위 빼기 뒤 그 씬의 에이전트 집계는 0', async () => {
    const service = new TaskQueueService([makeHandler()]);
    await service.addTask(param(sessionP, sceneA), 2);
    await service.addTask(param(sessionP, sceneA, 'agent'), 3);
    await service.addTask(param(sessionP, sceneB, 'agent'), 4);
    service.removeTasksFromScene(sceneA, sessionP);
    expect(service.agentRemainingFromScene(sessionP, sceneA)).toBe(0);
    expect(service.agentRemainingImageCount()).toBe(4);
    expect(service.statsTasksFromScene(sessionP, sceneA)).toEqual({ done: 0, total: 0 });
    cleanup(service);
  });

  test('전체 빼기 뒤 에이전트 집계는 0', async () => {
    const service = new TaskQueueService([makeHandler()]);
    await service.addTask(param(sessionP, sceneA), 2);
    await service.addTask(param(sessionP, sceneB, 'agent'), 4);
    service.removeAllTasks();
    expect(service.agentRemainingImageCount()).toBe(0);
    expect(service.agentTasks()).toEqual([]);
    expect(service.statsAllTasks()).toEqual({ done: 0, total: 0 });
    cleanup(service);
  });
});

describe('보조 창', () => {
  test('출처 agent 예약은 거절하고 위임하지 않는다', async () => {
    const service = new TaskQueueService([makeHandler()]);
    service.isGenerationHost = false;
    await expect(service.addTask(param(sessionP, sceneA, 'agent'), 1)).rejects.toThrow();
    expect(delegateTask).not.toHaveBeenCalled();
  });

  test('사람 예약은 종전처럼 위임하고 payload에 출처 칸이 없다', async () => {
    const service = new TaskQueueService([makeHandler()]);
    service.isGenerationHost = false;
    await service.addTask(param(sessionP, sceneA), 2);
    expect(delegateTask).toHaveBeenCalledTimes(1);
    expect((delegateTask.mock.calls as any[][])[0][0]).not.toHaveProperty('origin');
  });
});

describe('예약 함수의 출처 전달', () => {
  const snapshot = { schemaVersion: 1 } as any;

  test('queueScene: 출처를 주면 queueWorkflow에 넘기고, 안 주면 인자 모양이 종전과 같다', async () => {
    const spy = jest.spyOn(taskQueueModule, 'queueWorkflow').mockResolvedValue(undefined);
    const session = { selectedWorkflow: { type: 'SDImageGen' } } as any;
    await queueScene(session, sceneA, 2, snapshot);
    await queueScene(session, sceneA, 2, snapshot, undefined, 'agent');
    expect(spy.mock.calls[0]).toEqual([session, session.selectedWorkflow, sceneA, 2, snapshot]);
    expect(spy.mock.calls[1]).toEqual([session, session.selectedWorkflow, sceneA, 2, snapshot, 'agent']);
  });

  test('queueScene: 변형 씬(I2I)은 queueI2IWorkflow에 출처를 넘긴다', async () => {
    const spy = jest.spyOn(taskQueueModule, 'queueI2IWorkflow').mockResolvedValue(1);
    const scene = { name: 'v', type: 'inpaint', workflowType: 'SDI2I', preset: {} } as any;
    await queueScene({} as any, scene, 1, snapshot, undefined, 'agent');
    expect(spy.mock.calls[0][7]).toBe('agent');
  });

  test('queueScene: 미러 씬의 에이전트 예약은 설정을 읽기 전에 거절한다', async () => {
    const mirrorSpy = jest.spyOn(taskQueueModule, 'queueMirrorWorkflow').mockResolvedValue(1);
    const scene = { name: 'm', type: 'inpaint', workflowType: 'SDMirror', preset: {} } as any;
    await expect(queueScene({} as any, scene, 1, undefined, undefined, 'agent')).rejects.toThrow();
    expect(captureGenerationSnapshot).not.toHaveBeenCalled();
    expect(mirrorSpy).not.toHaveBeenCalled();
  });

  test('queueWorkflow: 조합마다 핸들러 12번째 인자로 출처를 넘긴다(사람은 undefined)', async () => {
    const handler: jest.Mock<any, any> = jest.fn(async () => {});
    const scene = { name: 'scene', type: 'scene', meta: new Map() } as any;
    const session = {
      getCommonSetup: jest.fn(() => [
        'SDImageGen',
        {},
        {},
        {
          createPrompt: jest.fn(async () => [{ type: 'text', text: 'p1' }, { type: 'text', text: 'p2' }]),
          createCharacterPrompts: jest.fn(async () => [[], []]),
          handler,
        },
      ]),
    } as any;
    await queueWorkflow(session, {} as any, scene, 1, snapshot, 'agent');
    await queueWorkflow(session, {} as any, scene, 1, snapshot);
    expect(handler.mock.calls.map((c) => c[11])).toEqual(['agent', 'agent', undefined, undefined]);
  });

  test('queueI2IWorkflow: 단일 프롬프트 변형도 핸들러에 출처를 넘긴다', async () => {
    const handler: jest.Mock<any, any> = jest.fn(async () => {});
    (workFlowService.getDef as jest.Mock).mockReturnValue({ handler });
    const scene = { name: 'v', type: 'inpaint', workflowType: 'SDI2I' } as any;
    await queueI2IWorkflow({} as any, 'SDI2I', {}, scene, 1, undefined, snapshot, 'agent');
    expect(handler.mock.calls[0][11]).toBe('agent');
    expect(handler.mock.calls[0][10]).toBe(snapshot);
  });
});
