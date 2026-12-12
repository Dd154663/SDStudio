// 시작 도구 묶음(2026-12-06) — queue_run(생성 큐 시작·멈춤)의 정의·관문·실행 순서·결과 모양과 project_overview 의 queue.agentRun.
// 큐는 가짜 창(AgentQueueRunPort)을 끼워 본다 — 실제 서비스·NovelAI 없음.

import { AGENT_ACTIONS, AgentReadDeps, AgentSessionView, runAgentTool } from '../agent/agentReadTools';
import { callEndpointAction } from '../agent/agentEndpoint';
import { handleAgentToolCall } from '../agent/agentBridge';
import type { ActionContext, AgentWriteReadiness } from '../agent/agentActions';
import type { AgentPermissionMode } from '../agent/agentPermission';
import { validateActionDef } from '../agent/agentActions';
import {
  AgentQueueRunPort,
  QUEUE_RUN_ANLAS_LIST_MAX,
  QUEUE_RUN_ANLAS_TAIL,
  QUEUE_RUN_CONFIRM_PENDING,
  QUEUE_RUN_CYCLING,
  QUEUE_RUN_DEF,
  QUEUE_RUN_DESCRIPTION,
  QUEUE_RUN_EMPTY,
  QUEUE_RUN_IN_FLIGHT_NOTE,
  QUEUE_RUN_NO_PORT,
  QUEUE_RUN_NOT_AGENT_RUN,
  QUEUE_RUN_NOT_HOST,
  QUEUE_RUN_NOT_RUNNING,
  QUEUE_RUN_OPUS_NONE,
  QUEUE_RUN_OPUS_UNCONFIRMED,
  QUEUE_RUN_RUNNING,
  QUEUE_RUN_STOPPED_NOTICE,
  QUEUE_RUN_STOP_RULE_NOTE,
  QUEUE_RUN_SWITCH_OFF,
  QueueRunAnlasBlock,
  QueueRunImages,
  QueueRunState,
  queueRunAnlasHead,
  queueRunHumanAnlasNote,
  queueRunLimitUsedReason,
  queueRunStartedNotice,
} from '../agent/agentQueueRun';
import type { AgentGenerationScope } from '../../../shared/agentSettings';

const okWrite: AgentWriteReadiness = { projectOpen: false, readOnlyMirror: false, lockMine: false, resourceBusy: false, editingScenes: [] };
const data = (r: any) => r.structuredContent as any;
const text = (r: any) => r.content?.[0]?.text as string;

interface FakeOpts {
  host?: boolean;
  running?: boolean;
  remaining?: number;
  confirmPending?: boolean;
  cycling?: boolean;
  state?: QueueRunState;
  unconfirmed?: boolean;
  blocks?: QueueRunAnlasBlock[];
  opus?: boolean | undefined;
  images?: QueueRunImages;
  startReply?: ReturnType<AgentQueueRunPort['start']>;
  stopReply?: ReturnType<AgentQueueRunPort['stop']>;
}

function fakePort(o: FakeOpts = {}) {
  const calls = { anlas: 0, opus: 0, start: [] as unknown[], stop: 0, record: [] as { label: string; notice: string }[] };
  const port: AgentQueueRunPort = {
    isHost: () => o.host ?? true,
    isRunning: () => o.running ?? false,
    remainingTotal: () => o.remaining ?? 10,
    startConfirmPending: () => o.confirmPending ?? false,
    cyclingActive: () => o.cycling ?? false,
    state: () => o.state ?? { running: false, byAgent: false, used: 0 },
    hasUnconfirmedAgent: () => o.unconfirmed ?? false,
    unconfirmedAnlas: async () => {
      calls.anlas++;
      return o.blocks ?? [];
    },
    opusSubscribed: async () => {
      calls.opus++;
      return 'opus' in o ? o.opus : true;
    },
    images: async () => o.images ?? { total: 10, agent: 4, human: 6, humanAnlas: 0 },
    start: (opts) => {
      calls.start.push(opts);
      return o.startReply ?? { ok: true };
    },
    stop: () => {
      calls.stop++;
      return o.stopReply ?? { ok: true, remaining: 3 };
    },
    record: (rec) => {
      calls.record.push(rec);
    },
  };
  return { port, calls };
}

function depsOf(port?: AgentQueueRunPort): AgentReadDeps {
  return { getSession: () => undefined, ...(port ? { queueRunOps: port } : {}) } as unknown as AgentReadDeps;
}

type Gen = ActionContext<AgentReadDeps>['generation'];
const on = (scope: AgentGenerationScope = 'free', limit = 500): Gen => ({ start: true, scope, limit });

function call(port: AgentQueueRunPort | undefined, args: unknown, generation: Gen, mode: AgentPermissionMode = 'auto') {
  return callEndpointAction(
    AGENT_ACTIONS,
    'queue_run',
    args,
    { platform: 'desktop', deps: depsOf(port), write: okWrite, connection: 'mcp', ...(generation ? { generation } : {}) },
    mode,
  );
}

describe('정의', () => {
  test('이름·종류 generate·범위 workspace·복구 none-needed·사람 확인(조건부 → true)·revision 없음, 설명 600자 이하, 등록부 맨 뒤', () => {
    expect(() => validateActionDef(QUEUE_RUN_DEF as any)).not.toThrow();
    expect(QUEUE_RUN_DEF).toMatchObject({ name: 'queue_run', kind: 'generate', scope: 'workspace', recovery: 'none-needed', humanConfirm: true });
    expect(QUEUE_RUN_DEF.targetScenes).toBeUndefined();
    expect(QUEUE_RUN_DEF.preview).toBeUndefined();
    expect(Object.keys((QUEUE_RUN_DEF.inputSchema as any).properties)).toEqual(['op']);
    expect(QUEUE_RUN_DESCRIPTION.length).toBeLessThanOrEqual(600);
    for (const phrase of ['생성 맡기기', '「전체 허용」', '도구로는 켤 수 없음', '사람이 넣은 예약과 함께', 'Anlas', '한도', '이 도구로 시작한 생성만', 'project_overview 의 queue']) {
      expect(QUEUE_RUN_DESCRIPTION).toContain(phrase);
    }
    // 묶음 5 파트 1·2 — 그 뒤에 image_view·image_mark, 그 뒤 image_derive 가 붙어 세 칸 앞
    expect(AGENT_ACTIONS.defs[AGENT_ACTIONS.defs.length - 5].name).toBe('queue_run');
  });

  test('입력: op 는 start·stop 만, 다른 칸은 거절', async () => {
    const { port } = fakePort();
    expect(text(await call(port, {}, on()))).toContain("op 는 'start' 또는 'stop'");
    expect(text(await call(port, { op: 'go' }, on()))).toContain("op 는 'start' 또는 'stop'");
    expect(text(await call(port, { op: 'start', scope: 'anlas' }, on()))).toContain('알 수 없는 입력 「scope」');
  });
});

describe('관문 — 스위치·모드', () => {
  test('스위치가 꺼져 있거나 칸이 없으면 사유로 거절(시작·정지 모두, 창은 부르지 않음)', async () => {
    for (const gen of [undefined, { start: false, scope: 'anlas', limit: 0 } as Gen]) {
      for (const op of ['start', 'stop']) {
        const { port, calls } = fakePort();
        const r = await call(port, { op }, gen);
        expect(r.isError).toBe(true);
        expect(text(r)).toBe(QUEUE_RUN_SWITCH_OFF);
        expect(calls.start).toEqual([]);
        expect(calls.stop).toBe(0);
      }
    }
  });

  test('창이 없으면 그 사유', async () => {
    expect(text(await call(undefined, { op: 'start' }, on()))).toBe(QUEUE_RUN_NO_PORT);
  });

  test('모드 표: 계획·편집 자동(MCP) = 거부(창을 부르지 않음), 자동 = 실행', async () => {
    for (const mode of ['plan', 'edit-auto'] as const) {
      const { port, calls } = fakePort();
      const r = await call(port, { op: 'start' }, on(), mode);
      expect(r.isError).toBe(true);
      expect(text(r)).toContain('Anlas 소비');
      expect(calls.start).toEqual([]);
    }
    const { port, calls } = fakePort();
    const r = await call(port, { op: 'start' }, on(), 'auto');
    expect(r.isError).toBeFalsy();
    expect(calls.start).toEqual([{ scope: 'free', limit: 500 }]);
  });

  test('스위치 사유가 모드 사유보다 먼저(계획 모드 + 스위치 꺼짐 = 스위치 사유)', async () => {
    const { port } = fakePort();
    expect(text(await call(port, { op: 'start' }, undefined, 'plan'))).toBe(QUEUE_RUN_SWITCH_OFF);
  });

  test('열린 프로젝트가 없어도 판정된다(범위 workspace)', async () => {
    const { port } = fakePort();
    const r = await call(port, { op: 'start' }, on());
    expect(r.isError).toBeFalsy();
  });

  test('다리: context 의 generation 은 main 이 채운 칸만 — 인자로 넣은 스위치는 알 수 없는 입력', async () => {
    const { port, calls } = fakePort();
    const base = { id: '1', method: 'tools/call' as const };
    const off = await handleAgentToolCall({ ...base, params: { name: 'queue_run', arguments: { op: 'start' } }, context: { permissionMode: 'auto', connection: 'mcp' } } as any, depsOf(port));
    expect(off.ok && text((off as any).result)).toBe(QUEUE_RUN_SWITCH_OFF);
    const forged = await handleAgentToolCall(
      { ...base, params: { name: 'queue_run', arguments: { op: 'start', generation: { start: true } } }, context: { permissionMode: 'auto', connection: 'mcp' } } as any,
      depsOf(port),
    );
    expect(forged.ok && text((forged as any).result)).toContain('알 수 없는 입력');
    expect(calls.start).toEqual([]);
  });
});

describe('start — 거절 가지', () => {
  const cases: [string, FakeOpts, string][] = [
    ['보조 창', { host: false }, QUEUE_RUN_NOT_HOST],
    ['이미 돎', { running: true }, QUEUE_RUN_RUNNING],
    ['큐 빔', { remaining: 0 }, QUEUE_RUN_EMPTY],
    ['사람의 시작 확인 창', { confirmPending: true }, QUEUE_RUN_CONFIRM_PENDING],
    ['순환 생성 진행·멈춤', { cycling: true }, QUEUE_RUN_CYCLING],
    ['한도를 다 씀', { state: { running: false, byAgent: false, used: 500 } }, queueRunLimitUsedReason(500, 500)],
  ];
  test.each(cases)('%s = 시작하지 않고 사유', async (_n, o, reason) => {
    const { port, calls } = fakePort(o);
    const r = await call(port, { op: 'start' }, on());
    expect(r.isError).toBe(true);
    expect(text(r)).toBe(reason);
    expect(data(r).changed).toBe(false);
    expect(calls.start).toEqual([]);
    expect(calls.record).toEqual([]);
  });

  test('한도 0 = 한도 없음(쓴 장수가 많아도 시작)', async () => {
    const { port, calls } = fakePort({ state: { running: false, byAgent: false, used: 9999 } });
    const r = await call(port, { op: 'start' }, on('free', 0));
    expect(r.isError).toBeFalsy();
    expect(calls.start).toEqual([{ scope: 'free', limit: 0 }]);
    expect(data(r).limit).toEqual({ limit: 0, used: 9999, remaining: null });
  });

  test('큐 쪽 거절 코드는 사유 문장으로(사이에 사정이 바뀐 경우)', async () => {
    for (const [reason, expected] of [
      ['running', QUEUE_RUN_RUNNING],
      ['confirm-pending', QUEUE_RUN_CONFIRM_PENDING],
      ['empty', QUEUE_RUN_EMPTY],
      ['not-host', QUEUE_RUN_NOT_HOST],
      ['limit-used', queueRunLimitUsedReason(0, 500)],
    ] as const) {
      const { port, calls } = fakePort({ startReply: { ok: false, reason } });
      const r = await call(port, { op: 'start' }, on());
      expect(text(r)).toBe(expected);
      expect(calls.record).toEqual([]);
    }
  });
});

describe('start — 범위와 미승인 에이전트 예약', () => {
  test('free: 미승인 에이전트 예약에 Anlas 가 들면 거절 — 씬·사유 목록, 구독 조회 없음', async () => {
    const blocks = [
      { scene: 'a', reasons: ['스탭 수 28개 초과'] },
      { scene: 'b', reasons: ['비용을 판정하지 못함'] },
    ];
    const { port, calls } = fakePort({ unconfirmed: true, blocks });
    const r = await call(port, { op: 'start' }, on('free'));
    expect(r.isError).toBe(true);
    expect(text(r)).toBe(`${queueRunAnlasHead('free')} ${QUEUE_RUN_ANLAS_TAIL}\n- 씬 「a」: 스탭 수 28개 초과\n- 씬 「b」: 비용을 판정하지 못함`);
    expect(data(r)).toMatchObject({ scope: 'free', blocked: 2 });
    expect(calls.opus).toBe(0);
    expect(calls.start).toEqual([]);
  });

  test('목록이 많으면 앞 20개 + 「외 n개」', async () => {
    const blocks = Array.from({ length: 25 }, (_, i) => ({ scene: `s${i}`, reasons: ['크기·스텝 때문에 Anlas 가 듦'] }));
    const { port } = fakePort({ unconfirmed: true, blocks });
    const r = await call(port, { op: 'start' }, on('purchased'));
    expect(data(r).problems).toHaveLength(QUEUE_RUN_ANLAS_LIST_MAX + 1);
    expect(data(r).problems[QUEUE_RUN_ANLAS_LIST_MAX]).toEqual({ item: '그 밖', reason: '외 5개' });
    expect(text(r)).toContain('「추가 충전 할당까지」');
  });

  test('free·purchased: Anlas 가 없으면 구독 조회 한 번 — 확인 못 함·구독 아님은 거절, 구독이면 시작', async () => {
    for (const scope of ['free', 'purchased'] as const) {
      for (const [opus, reason] of [
        [undefined, QUEUE_RUN_OPUS_UNCONFIRMED],
        [false, QUEUE_RUN_OPUS_NONE],
      ] as const) {
        const { port, calls } = fakePort({ unconfirmed: true, opus });
        const r = await call(port, { op: 'start' }, on(scope));
        expect(text(r)).toBe(reason);
        expect(calls.opus).toBe(1);
        expect(calls.start).toEqual([]);
      }
      const { port, calls } = fakePort({ unconfirmed: true, opus: true });
      const r = await call(port, { op: 'start' }, on(scope));
      expect(r.isError).toBeFalsy();
      expect(calls.opus).toBe(1);
      expect(calls.start).toEqual([{ scope, limit: 500 }]);
    }
  });

  test('anlas: 구독 조회·Anlas 판정 없이 시작', async () => {
    const { port, calls } = fakePort({ unconfirmed: true, blocks: [{ scene: 'a', reasons: ['x'] }], opus: false });
    const r = await call(port, { op: 'start' }, on('anlas'));
    expect(r.isError).toBeFalsy();
    expect(calls.anlas).toBe(0);
    expect(calls.opus).toBe(0);
    expect(calls.start).toEqual([{ scope: 'anlas', limit: 500 }]);
  });

  test('미승인 에이전트 예약이 없으면 Anlas 판정·구독 조회 없이 시작', async () => {
    const { port, calls } = fakePort({ unconfirmed: false, opus: false });
    const r = await call(port, { op: 'start' }, on('free'));
    expect(r.isError).toBeFalsy();
    expect(calls.anlas).toBe(0);
    expect(calls.opus).toBe(0);
  });

  test('사람의 Anlas 예약은 막지 않고 humanAnlas·안내·알림에 싣는다', async () => {
    const images = { total: 12, agent: 2, human: 10, humanAnlas: 5 };
    const { port, calls } = fakePort({ images });
    const r = await call(port, { op: 'start' }, on('free'));
    expect(r.isError).toBeFalsy();
    expect(data(r).images).toEqual(images);
    expect(data(r).notes).toContain(queueRunHumanAnlasNote(5));
    expect(calls.record).toEqual([{ label: '에이전트: 생성 시작(예약 12장)', notice: queueRunStartedNotice(12, 5) }]);
    expect(queueRunStartedNotice(12, 5)).toBe('에이전트가 생성을 시작했습니다(예약 12장). Anlas 가 드는 예약 5장 포함.');
    expect(queueRunStartedNotice(3, 0)).toBe('에이전트가 생성을 시작했습니다(예약 3장).');
  });

  test('결과 모양', async () => {
    const { port } = fakePort({ state: { running: false, byAgent: false, used: 120 } });
    const r = await call(port, { op: 'start' }, on('purchased', 500));
    expect(data(r)).toEqual({
      ok: true,
      started: true,
      images: { total: 10, agent: 4, human: 6, humanAnlas: 0 },
      scope: 'purchased',
      limit: { limit: 500, used: 120, remaining: 380 },
      notes: [QUEUE_RUN_IN_FLIGHT_NOTE, QUEUE_RUN_STOP_RULE_NOTE, '진행은 project_overview 의 queue 로 확인하세요.'],
    });
  });
});

describe('stop', () => {
  test('에이전트가 시작한 실행 = 멈추고 남은 장수·안내·알림', async () => {
    const { port, calls } = fakePort({ stopReply: { ok: true, remaining: 7 } });
    const r = await call(port, { op: 'stop' }, on());
    expect(data(r)).toEqual({ ok: true, stopped: true, remaining: 7, notes: [QUEUE_RUN_IN_FLIGHT_NOTE] });
    expect(calls.record).toEqual([{ label: '에이전트: 생성 멈춤', notice: QUEUE_RUN_STOPPED_NOTICE }]);
    expect(QUEUE_RUN_STOPPED_NOTICE).toBe('에이전트가 생성을 멈췄습니다.');
  });

  test('사람이 시작한 실행·돌지 않음·보조 창 = 사유, 알림 없음', async () => {
    for (const [reason, expected] of [
      ['not-agent-run', QUEUE_RUN_NOT_AGENT_RUN],
      ['not-running', QUEUE_RUN_NOT_RUNNING],
      ['not-host', QUEUE_RUN_NOT_HOST],
    ] as const) {
      const { port, calls } = fakePort({ stopReply: { ok: false, reason } });
      const r = await call(port, { op: 'stop' }, on());
      expect(r.isError).toBe(true);
      expect(text(r)).toBe(expected);
      expect(calls.record).toEqual([]);
    }
    expect(QUEUE_RUN_NOT_AGENT_RUN).toBe('사용자가 시작한 생성은 멈출 수 없습니다.');
  });
});

describe('읽기 칸 — project_overview 의 queue.agentRun', () => {
  const session = { name: 'P', scenes: new Map(), inpaints: new Map() } as unknown as AgentSessionView;
  function overviewDeps(port?: AgentQueueRunPort): AgentReadDeps {
    return {
      getSession: () => session,
      getOutputs: () => [],
      queue: () => ({ running: false, done: 0, total: 0, projectRemains: {}, runningProject: null }),
      modelVersion: async () => undefined,
      modelLabel: () => undefined,
      ...(port ? { queueRunOps: port } : {}),
    } as unknown as AgentReadDeps;
  }
  const overview = (port: AgentQueueRunPort | undefined, generation: Gen) =>
    callEndpointAction(AGENT_ACTIONS, 'project_overview', {}, { platform: 'desktop', deps: overviewDeps(port), ...(generation ? { generation } : {}) }, 'plan');

  test('스위치·지금 실행·범위·한도·쓴 장수 — 에이전트 실행이 돌면 그 실행의 범위·한도', async () => {
    const idle = fakePort({ state: { running: false, byAgent: false, used: 40 } });
    expect(data(await overview(idle.port, on('purchased', 300))).queue.agentRun).toEqual({
      enabled: true,
      running: false,
      byAgent: false,
      scope: 'purchased',
      limit: 300,
      used: 40,
    });
    const run = fakePort({ state: { running: true, byAgent: true, used: 41, scope: 'free', limit: 500 } });
    expect(data(await overview(run.port, on('anlas', 0))).queue.agentRun).toEqual({
      enabled: true,
      running: true,
      byAgent: true,
      scope: 'free',
      limit: 500,
      used: 41,
    });
  });

  test('스위치 칸이 없으면 enabled false(기본 범위·한도), 창이 없으면 null', async () => {
    const { port } = fakePort();
    expect(data(await overview(port, undefined)).queue.agentRun).toEqual({ enabled: false, running: false, byAgent: false, scope: 'free', limit: 500, used: 0 });
    expect(data(await runAgentTool('project_overview', {}, overviewDeps())).queue.agentRun).toBeNull();
  });
});
