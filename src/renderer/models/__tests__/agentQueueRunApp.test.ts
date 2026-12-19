// 시작 도구 묶음(2026-12-06) — queue_run 의 앱 쪽 창(models/agentQueueRunApp.ts)과 큐가 스스로 멈춘 알림의 「최근 한 일」 기록
// (models/agentRunNotice.ts). 큐·계정·순환 생성은 가짜 — 실제 서비스·NovelAI 없음.
//   · 미승인 에이전트 예약의 Anlas 판정(usesAnlas·유료 목록·사실 없음 = Anlas, 캐릭터 레퍼런스만 = 사유 아님)
//   · 사람이 넣은(승인한) 예약은 humanAnlas 로만 · 장 수 · 구독 조회 한 번 · 순환 생성 상태 · 큐 메서드에 그대로 넘김

jest.mock('..', () => ({ taskQueueService: {}, opusUsageService: {}, cyclingSessionService: {}, backend: {} }));
jest.mock('../AppService', () => ({ appState: {} }));
jest.mock('../agentActivityApp', () => ({ recordAgentActivity: jest.fn() }));
jest.mock('../TaskHandlers', () => ({ generationCostFactsOfTask: jest.fn() }));

import { AGENT_QUEUE_RUN_TEXT, createAgentQueueRunPort } from '../agentQueueRunApp';
import type { AgentQueueRunDeps, AgentQueueRunQueue } from '../agentQueueRunApp';
import { agentRunNoticeLabel, agentRunNoticeText, reportAgentRunNotice } from '../agentRunNotice';
import type { GenerationCostFacts } from '../generationCost';
import type { CostItem, Task } from '../TaskQueueService';

type Facts = GenerationCostFacts | 'throw' | undefined;

/** 크기·스텝·레퍼런스로 만든 사실(판정 함수는 진짜 classifyGenerationCost) */
function facts(o: { w?: number; h?: number; steps?: number; refs?: number } = {}): GenerationCostFacts {
  const refs = o.refs ?? 0;
  return {
    kind: 'gen',
    fast: false,
    isV5: true,
    width: o.w ?? 832,
    height: o.h ?? 1216,
    steps: o.steps ?? 23,
    hasCharacterReference: refs > 0,
    referenceCount: refs,
    modelVersion: '5-full',
  } as unknown as GenerationCostFacts;
}

let seq = 0;
function task(o: { scene?: string; origin?: 'agent'; confirmed?: boolean; total?: number; done?: number; facts?: Facts; cost?: CostItem[] }): Task {
  seq += 1;
  return {
    id: `t${seq}`,
    cls: 0,
    params: { scene: { name: o.scene ?? 's' }, ...(o.origin ? { origin: o.origin } : {}), __facts: o.facts, __cost: o.cost ?? [] } as any,
    done: o.done ?? 0,
    total: o.total ?? 2,
    ...(o.confirmed ? { agentConfirmed: true } : {}),
  } as unknown as Task;
}

function setup(tasks: Task[], over: Partial<AgentQueueRunDeps> = {}, qOver: Partial<AgentQueueRunQueue> = {}) {
  const startByAgent = jest.fn(() => ({ ok: true as const }));
  const stopByAgent = jest.fn(() => ({ ok: true as const, remaining: 1 }));
  const q: AgentQueueRunQueue = {
    isGenerationHost: true,
    queue: tasks,
    handlers: [{ calculateCost: (t: Task) => (t.params as any).__cost }],
    isRunning: () => false,
    pendingImageCount: () => tasks.reduce((n, t) => n + t.total - t.done, 0),
    isAgentStartPending: () => false,
    agentRunState: () => ({ running: false, byAgent: false, used: 3 }),
    unconfirmedAgentTaskList: () => tasks.filter((t) => t.params.origin === 'agent' && !t.agentConfirmed),
    startByAgent,
    stopByAgent,
    ...qOver,
  };
  const refreshOpus = jest.fn(async () => ({ opusSubscribed: true }) as { opusSubscribed?: boolean } | undefined);
  const record = jest.fn();
  const deps: AgentQueueRunDeps = {
    queue: () => q,
    cyclingState: () => 'idle',
    refreshOpus,
    fallbackModelVersion: async () => '5-full',
    factsOf: (t) => {
      const f = (t.params as any).__facts as Facts;
      if (f === 'throw') throw new Error('표에 없는 해상도');
      return f;
    },
    record,
    ...over,
  };
  return { port: createAgentQueueRunPort(deps), q, refreshOpus, record, startByAgent, stopByAgent };
}

describe('미승인 에이전트 예약의 Anlas 판정', () => {
  test('크기·스텝 = Anlas(유료 목록이 있으면 그 글), 사실 없음·던짐 = 판정 못 함, 무료 범위 = 사유 없음', async () => {
    const { port } = setup([
      task({ scene: 'big', origin: 'agent', facts: facts({ w: 1536, h: 1536 }) }),
      task({ scene: 'steps', origin: 'agent', facts: facts({ steps: 40 }), cost: [{ scene: 'steps', text: '스탭 수 28개 초과' }] }),
      task({ scene: 'unknown', origin: 'agent', facts: undefined }),
      task({ scene: 'threw', origin: 'agent', facts: 'throw' }),
      task({ scene: 'free', origin: 'agent', facts: facts() }),
    ]);
    expect(await port.unconfirmedAnlas(() => () => true)).toEqual([
      { scene: 'big', reasons: [AGENT_QUEUE_RUN_TEXT.anlasCost] },
      { scene: 'steps', reasons: ['스탭 수 28개 초과'] },
      { scene: 'unknown', reasons: [AGENT_QUEUE_RUN_TEXT.unknownCost] },
      { scene: 'threw', reasons: [AGENT_QUEUE_RUN_TEXT.unknownCost] },
    ]);
  });

  test('캐릭터 레퍼런스만 쓰는 예약은 거절 사유가 아니다(usesAnlas는 크기·스텝만, 유료 목록에도 레퍼런스 없음)', async () => {
    const { port } = setup([task({ scene: 'ref', origin: 'agent', facts: facts({ refs: 3 }) })]);
    expect(await port.unconfirmedAnlas(() => () => true)).toEqual([]);
  });

  test('사람이 승인한 에이전트 예약·사람 예약은 판정 대상이 아니다, 같은 씬의 사유는 한 줄로 합친다', async () => {
    const { port } = setup([
      task({ scene: 'x', origin: 'agent', confirmed: true, facts: facts({ steps: 40 }) }),
      task({ scene: 'y', facts: facts({ steps: 40 }) }),
      task({ scene: 'z', origin: 'agent', facts: facts({ steps: 40 }) }),
      task({ scene: 'z', origin: 'agent', facts: undefined }),
    ]);
    expect(await port.unconfirmedAnlas(() => () => true)).toEqual([{ scene: 'z', reasons: [AGENT_QUEUE_RUN_TEXT.anlasCost, AGENT_QUEUE_RUN_TEXT.unknownCost] }]);
  });
});

test('열람 범위 밖의 유료 예약도 시작을 막되 씬 이름과 비용 상세를 가린다', async () => {
  const { port } = setup([task({ origin: 'agent', scene: 'secret', cost: [{ scene: 'secret', text: 'secret' }] })]);
  const blocks = await port.unconfirmedAnlas(() => () => false);
  expect(blocks.length).toBeGreaterThan(0);
  expect(JSON.stringify(blocks)).not.toContain('secret');
});

describe('장 수와 사람 예약의 Anlas', () => {
  test('total·agent·human과 humanAnlas(사람이 넣었거나 승인한 예약 가운데 Anlas — 사실 없음·레퍼런스만은 세지 않음)', async () => {
    const { port } = setup([
      task({ total: 4, done: 1, facts: facts({ steps: 40 }) }), // 사람 Anlas 3
      task({ total: 2, facts: facts({ refs: 2 }) }), // 사람, 레퍼런스만 — 세지 않음
      task({ total: 5, facts: undefined }), // 사람, 사실 없음(업스케일 등) — 세지 않음
      task({ total: 2, facts: undefined, cost: [{ scene: 's', text: 'NAI 배경 제거 기능 사용' }] }), // 사람, 유료 목록 = 셈
      task({ total: 3, origin: 'agent', confirmed: true, facts: facts({ w: 1536, h: 1536 }) }), // 승인한 에이전트 Anlas 3
      task({ total: 6, origin: 'agent', facts: facts({ steps: 40 }) }), // 미승인 — humanAnlas 아님
      task({ total: 2, done: 2, facts: facts({ steps: 40 }) }), // 끝남
    ]);
    expect(await port.images()).toEqual({ total: 21, agent: 9, human: 12, humanAnlas: 8 });
  });
});

describe('그 밖의 창 메서드', () => {
  test('구독 조회는 부를 때마다 한 번, 값이 없거나 실패면 undefined', async () => {
    const a = setup([]);
    expect(await a.port.opusSubscribed()).toBe(true);
    expect(a.refreshOpus).toHaveBeenCalledTimes(1);
    expect(await setup([], { refreshOpus: async () => ({ opusSubscribed: false }) }).port.opusSubscribed()).toBe(false);
    expect(await setup([], { refreshOpus: async () => undefined }).port.opusSubscribed()).toBeUndefined();
    expect(await setup([], { refreshOpus: async () => ({}) }).port.opusSubscribed()).toBeUndefined();
    expect(await setup([], { refreshOpus: () => Promise.reject(new Error('x')) }).port.opusSubscribed()).toBeUndefined();
  });

  test('순환 생성 = running·paused면 진행 중', () => {
    for (const [st, active] of [['idle', false], ['completed', false], ['running', true], ['paused', true]] as const) {
      expect(setup([], { cyclingState: () => st }).port.cyclingActive()).toBe(active);
    }
  });

  test('시작·정지·상태·호스트·확인 창은 큐 메서드에 그대로, 기록 실패는 삼킨다', () => {
    const s = setup([task({ total: 3 })], { record: () => { throw new Error('x'); } }, { isAgentStartPending: () => true });
    expect(s.port.start({ scope: 'purchased', limit: 10 })).toEqual({ ok: true });
    expect(s.startByAgent).toHaveBeenCalledWith({ scope: 'purchased', limit: 10 });
    expect(s.port.stop()).toEqual({ ok: true, remaining: 1 });
    expect(s.port.state()).toEqual({ running: false, byAgent: false, used: 3 });
    expect(s.port.isHost()).toBe(true);
    expect(s.port.remainingTotal()).toBe(3);
    expect(s.port.startConfirmPending()).toBe(true);
    expect(s.port.hasUnconfirmedAgent()).toBe(false);
    expect(() => s.port.record({ label: 'a', notice: 'b' })).not.toThrow();
  });
});

describe('큐가 스스로 멈춘 알림 — 토스트 + 「최근 한 일」', () => {
  test('한도·범위 모두 알림 한 건과 기록 한 줄(tool queue_run)', () => {
    for (const e of [
      { kind: 'limit' as const, used: 500, limit: 500, scope: 'free' as const },
      { kind: 'scope' as const, used: 3, limit: 500, scope: 'purchased' as const, detail: 'V5 할당량 0%' },
    ]) {
      const notify = jest.fn();
      const log = jest.fn();
      reportAgentRunNotice(e, { notify, log });
      expect(notify).toHaveBeenCalledWith(agentRunNoticeText(e));
      expect(log).toHaveBeenCalledWith({ project: '', tool: 'queue_run', label: agentRunNoticeLabel(e), changedCount: 0, targets: [] });
    }
    expect(agentRunNoticeLabel({ kind: 'limit', used: 1, limit: 300, scope: 'free' })).toBe('에이전트: 생성이 한도(300장)에 닿아 멈춤');
    expect(agentRunNoticeLabel({ kind: 'scope', used: 1, limit: 300, scope: 'free' })).toBe('에이전트: 생성이 범위(무료 할당만)를 벗어나 멈춤');
  });

  test('알림이 던져도 기록은 남는다(둘 다 던지지 않음)', () => {
    const log = jest.fn();
    expect(() =>
      reportAgentRunNotice({ kind: 'limit', used: 1, limit: 1, scope: 'free' }, { notify: () => { throw new Error('x'); }, log }),
    ).not.toThrow();
    expect(log).toHaveBeenCalledTimes(1);
  });
});
