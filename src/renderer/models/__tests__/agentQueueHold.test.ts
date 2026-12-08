// 시작 도구 묶음 파트 4 — 300장 초과 에이전트 예약의 보류함(models/agentQueueHoldApp.ts). 큐·서비스는 가짜 — 실제 큐·NovelAI 없음.
//   · 한 번에 한 건: 같은 요청 = 같은 보류(duplicate), 다른 요청 = busy · queue_edit 과 이어 붙였을 때 같은 판정
//   · 창 글(무료·Anlas 숫자 — usesAnlas 기준)·고르기(넣기/버리기/닫기 = 그대로)
//   · 넣기: 정상(넣은 작업을 바로 승인 표시·기록과 알림·보류 비움) / 씬 하나가 사라짐 = 나머지만 / 다른 프로젝트 = 넣지 않고 보류 유지
//   · 버리기: 보류 비움·기록 한 줄(알림 없음)

jest.mock('..', () => ({ taskQueueService: {} }));
jest.mock('../AppService', () => ({ appState: {} }));
jest.mock('../agent/agentRuntime', () => ({ agentRuntimeDeps: () => ({}) }));
jest.mock('../agentActivityApp', () => ({ recordAgentActivity: jest.fn() }));

import { AGENT_QUEUE_HOLD_TEXT, createAgentQueueHold } from '../agentQueueHoldApp';
import type { AgentQueueHoldDeps } from '../agentQueueHoldApp';
import { AGENT_ACTIONS } from '../agent/agentReadTools';
import type { AgentReadDeps, AgentSceneView, AgentSessionView } from '../agent/agentReadTools';
import { callEndpointAction } from '../agent/agentEndpoint';
import type { AgentWriteReadiness } from '../agent/agentActions';
import type { AgentWriteOps } from '../agent/agentWriteShared';
import { QUEUE_HOLD_BUSY } from '../agent/agentQueueEdit';
import type { AgentQueueCostView, AgentQueueHoldRequest, AgentQueuePort } from '../agent/agentQueueEdit';

const okWrite: AgentWriteReadiness = { projectOpen: true, readOnlyMirror: false, lockMine: true, resourceBusy: false, editingScenes: [] };

function scene(name: string, k = 1): AgentSceneView {
  return {
    type: 'scene',
    name,
    resolution: 'portrait',
    mains: [],
    slots: [Array.from({ length: k }, (_, i) => ({ id: `${name}-${i}`, prompt: `t${i}` }))],
    meta: new Map(),
  };
}
function sessionOf(name: string, scenes: AgentSceneView[]): AgentSessionView {
  return {
    name,
    scenes: new Map(scenes.map((s) => [s.name, s])),
    inpaints: new Map(),
    selectedWorkflow: { workflowType: 'SDImageGen', presetName: '기본' },
    presets: new Map([['SDImageGen', [{ name: '기본' }]]]),
  } as AgentSessionView;
}
const combos = (sc: AgentSceneView) => (sc.slots ?? []).reduce((n, slot) => n * slot.length, 1);

/** 가짜 큐 — reserve 하면 그 씬의 에이전트 작업이 생긴다 */
function fakeQueue(o: { cost?: Record<string, Partial<AgentQueueCostView>>; unconfirmed?: number } = {}) {
  const tasks: { id: string; scene: AgentSceneView; total: number }[] = [];
  const reserved: string[] = [];
  let holdFn: AgentQueuePort['hold'] = () => ({ status: 'held', id: 'x', createdAt: 0 });
  let n = 0;
  const port: AgentQueuePort = {
    isHost: () => true,
    isRunning: () => false,
    remainingTotal: () => tasks.reduce((a, t) => a + t.total, 0),
    agentRemaining: () => tasks.reduce((a, t) => a + t.total, 0),
    agentRemainingOf: () => 0,
    matchesFilter: () => true,
    begin: async () => ({
      estimate: (_s, sc) => ({ cost: { costClass: 'quota', referenceAnlasPerImage: 0, usesAnlas: false, ...(o.cost?.[sc.name] ?? {}) }, boost: 1 }),
      reserve: async (_s, sc, preset, count) => {
        reserved.push(`${sc.name}:${preset ?? '-'}:${count}`);
        await Promise.resolve();
        n += 1;
        tasks.push({ id: `t${n}`, scene: sc, total: combos(sc) * count });
        return combos(sc) * count;
      },
      batch: (run) => run(),
    }),
    withdrawAgent: () => ({ tasks: 0, images: 0 }),
    account: () => ({ v5Quota: null, anlas: null }),
    unconfirmedAgentRemaining: () => o.unconfirmed ?? 0,
    hold: (req) => holdFn(req),
    pendingApproval: () => null,
  };
  return { port, tasks, reserved, setHold: (fn: AgentQueuePort['hold']) => (holdFn = fn) };
}

function makeDeps(getSession: () => AgentSessionView | undefined, port: AgentQueuePort) {
  const recorded: any[] = [];
  const writer = {
    readiness: async () => okWrite,
    humanEditOwner: () => ({ kind: 'none' }),
    editingScenesNow: () => [],
    mirrorNow: () => false,
    resourceBusyNow: () => false,
    isWindowHidden: () => false,
    flushHiddenWindow: async () => {},
    recordApplied: (r: any) => recorded.push(r),
  } as unknown as AgentWriteOps;
  const deps: AgentReadDeps = {
    getSession,
    getOutputs: () => [],
    queue: () => ({ running: false, done: 0, total: 0, projectRemains: {}, runningProject: null }),
    modelVersion: async () => '5-full',
    modelLabel: () => undefined,
    isV5Model: () => true,
    workflowTitle: () => undefined,
    searchTags: async () => [],
    lookupTag: async () => undefined,
    workflowDef: () => undefined,
    commonSetup: () => ({ type: 'SDImageGen', preset: undefined, shared: undefined }),
    combinationCount: combos,
    enumerateCombinations: () => [],
    findMissingPieces: () => [],
    globalPieceLibrary: () => new Map(),
    createPrompts: async () => [],
    createCharacterPrompts: async () => [],
    lowerPromptNode: () => '',
    expandPieces: (t) => t,
    buildImageGenJob: () => undefined,
    writer,
    queueOps: port,
  };
  return { deps, recorded };
}

function holdWith(deps: AgentReadDeps, tasks: { id: string; scene: AgentSceneView }[], answer?: string) {
  const log = { notify: [] as string[], record: [] as any[], log: [] as any[], marked: [] as string[][], asked: [] as { text: string; items: any[] }[] };
  const hd: AgentQueueHoldDeps = {
    now: () => 1000,
    readDeps: () => deps,
    agentTaskIdsOf: (sc) => tasks.filter((t) => t.scene === sc).map((t) => t.id),
    markConfirmed: (ids) => {
      log.marked.push(ids.slice());
      return ids.length;
    },
    ask: async (text, items) => {
      log.asked.push({ text, items });
      return answer;
    },
    notify: (t) => log.notify.push(t),
    record: (r) => log.record.push(r),
    log: (r) => log.log.push(r),
  };
  return { hold: createAgentQueueHold(hd), log };
}

const req = (o: Partial<AgentQueueHoldRequest> = {}): AgentQueueHoldRequest => ({
  fingerprint: 'f1',
  project: 'P',
  type: 'scene',
  scenes: ['a', 'b'],
  count: 1,
  preset: '기본',
  images: 320,
  freeImages: 300,
  anlasImages: 20,
  ...o,
});

describe('보류함 — 한 번에 한 건', () => {
  test('새 보류 → current(), 같은 요청 = duplicate(같은 id), 다른 요청 = busy', () => {
    const { port, tasks } = fakeQueue();
    const { deps } = makeDeps(() => undefined, port);
    const { hold } = holdWith(deps, tasks);
    expect(hold.current()).toBeNull();
    const r = hold.hold(req());
    expect(r).toEqual({ status: 'held', id: 'hold-1000-1', createdAt: 1000 });
    expect(hold.current()).toEqual({ id: 'hold-1000-1', images: 320, scenes: 2, freeImages: 300, anlasImages: 20, project: 'P', createdAt: 1000 });
    expect(hold.hold(req())).toEqual({ status: 'duplicate', id: 'hold-1000-1', createdAt: 1000 });
    expect(hold.hold(req({ fingerprint: 'f2' }))).toEqual({ status: 'busy' });
    expect(hold.current()?.id).toBe('hold-1000-1');
  });

  test('queue_edit 과 이어 붙이면 — 같은 요청은 같은 보류, 다른 초과 요청은 거절, 300 이하는 통과', async () => {
    const s = sessionOf('P', [scene('큰', 310), scene('다른큰', 320), scene('작은', 3)]);
    const q = fakeQueue();
    const { deps, recorded } = makeDeps(() => s, q.port);
    const { hold } = holdWith(deps, q.tasks);
    q.setHold((r) => hold.hold(r));
    const call = (args: unknown) =>
      callEndpointAction(AGENT_ACTIONS, 'queue_edit', args, { platform: 'desktop', deps, write: okWrite, connection: 'mcp' }, 'edit-auto');
    const first = (await call({ op: 'add', scenes: ['큰'], count: 1 })).structuredContent as any;
    expect(first).toMatchObject({ held: true, totalImages: 310 });
    const again = (await call({ op: 'add', scenes: ['큰'], count: 1 })).structuredContent as any;
    expect(again).toMatchObject({ held: true, holdId: first.holdId, duplicate: true });
    const other = await call({ op: 'add', scenes: ['다른큰'], count: 1 });
    expect(other.isError).toBe(true);
    expect((other.content?.[0] as any).text).toContain(QUEUE_HOLD_BUSY);
    const small = (await call({ op: 'add', scenes: ['작은'], count: 1 })).structuredContent as any;
    expect(small.totals.images).toBe(3);
    expect(q.reserved).toEqual(['작은:기본:1']);
    // 기록·알림은 새 보류 한 번 + 300 이하 넣기 한 번
    expect(recorded.map((r) => r.label)).toEqual(['에이전트: 예약 310장 승인 대기', '에이전트: 예약 3장 넣기']);
    expect(hold.current()).toMatchObject({ images: 310, scenes: 1, project: 'P' });
  });
});

describe('창', () => {
  test('글 — Anlas 소모가 있으면 숫자 둘, 없으면 「모두 무료 범위」', () => {
    const base = { id: 'h', images: 320, scenes: 2, freeImages: 300, anlasImages: 20, project: 'P', createdAt: 0 };
    expect(AGENT_QUEUE_HOLD_TEXT.dialog(base)).toBe('에이전트가 예약 320장을 요청했습니다.\n프로젝트 「P」, 씬 2개\n(무료 범위 300장, Anlas 소모 20장)');
    expect(AGENT_QUEUE_HOLD_TEXT.dialog({ ...base, freeImages: 320, anlasImages: 0 })).toContain('(모두 무료 범위)');
  });

  test('고르기 — 넣기·버리기 둘, 닫기(undefined)는 그대로 둔다', async () => {
    const { port, tasks } = fakeQueue();
    const { deps } = makeDeps(() => undefined, port);
    const { hold, log } = holdWith(deps, tasks, undefined);
    hold.hold(req());
    await hold.prompt();
    expect(log.asked[0].items).toEqual([
      { text: '예약에 넣기', value: 'add' },
      { text: '버리기', value: 'drop' },
    ]);
    expect(hold.current()).not.toBeNull();
    expect(log.log).toEqual([]);
  });
});

describe('넣기', () => {
  test('정상 — 그때 상태로 다시 준비해 넣고, 넣은 작업을 바로 승인 표시, 기록·알림, 보류 비움', async () => {
    const s = sessionOf('P', [scene('a', 200), scene('b', 120)]);
    const q = fakeQueue();
    const { deps } = makeDeps(() => s, q.port);
    const { hold, log } = holdWith(deps, q.tasks, 'add');
    hold.hold(req());
    await hold.prompt();
    expect(q.reserved).toEqual(['a:기본:1', 'b:기본:1']);
    expect(log.marked).toEqual([['t1'], ['t2']]);
    expect(hold.current()).toBeNull();
    expect(log.record).toHaveLength(1);
    expect(log.record[0]).toMatchObject({
      project: 'P',
      tool: 'queue_edit',
      label: '사용자가 승인한 에이전트 예약 320장',
      targets: ['a', 'b'],
      notice: '에이전트 예약 320장을 넣었습니다.',
    });
    expect(log.notify).toEqual([]);
  });

  test('씬 하나가 사라짐 — 그 씬만 빼고 나머지를 넣는다(입력 오류로 전체를 거절하지 않음)', async () => {
    const s = sessionOf('P', [scene('a', 200)]);
    const q = fakeQueue();
    const { deps } = makeDeps(() => s, q.port);
    const { hold, log } = holdWith(deps, q.tasks);
    hold.hold(req());
    await hold.add();
    expect(q.reserved).toEqual(['a:기본:1']);
    expect(hold.current()).toBeNull();
    expect(log.record[0].notice).toBe('에이전트 예약 200장을 넣었습니다. 넣지 못한 씬 1개: b');
  });

  test('다른 프로젝트가 열려 있으면 넣지 않고 알리기만 — 보류는 남는다', async () => {
    const s = sessionOf('Q', [scene('a', 200), scene('b', 120)]);
    const q = fakeQueue();
    const { deps } = makeDeps(() => s, q.port);
    const { hold, log } = holdWith(deps, q.tasks);
    hold.hold(req());
    await hold.add();
    expect(q.reserved).toEqual([]);
    expect(log.notify).toEqual(['프로젝트 「P」을(를) 연 뒤 다시 눌러 주세요.']);
    expect(hold.current()).not.toBeNull();
    expect(log.record).toEqual([]);
  });

  test('사람의 승인이라 300장 판정·보류를 다시 하지 않는다(미승인 몫이 많아도 넣는다)', async () => {
    const s = sessionOf('P', [scene('a', 200), scene('b', 120)]);
    const q = fakeQueue({ unconfirmed: 1000 });
    const { deps } = makeDeps(() => s, q.port);
    const holds: unknown[] = [];
    q.setHold((r) => {
      holds.push(r);
      return { status: 'busy' };
    });
    const { hold } = holdWith(deps, q.tasks);
    hold.hold(req());
    await hold.add();
    expect(q.reserved).toHaveLength(2);
    expect(holds).toEqual([]);
  });
});

describe('버리기', () => {
  test('보류를 비우고 「최근 한 일」에 한 줄(알림 없음)', async () => {
    const { port, tasks } = fakeQueue();
    const { deps } = makeDeps(() => undefined, port);
    const { hold, log } = holdWith(deps, tasks, 'drop');
    hold.hold(req());
    await hold.prompt();
    expect(hold.current()).toBeNull();
    expect(log.log).toEqual([{ project: 'P', tool: 'queue_edit', label: '사용자가 버린 에이전트 예약 320장', changedCount: 0, targets: [] }]);
    expect(log.record).toEqual([]);
    expect(log.notify).toEqual([]);
  });
});
