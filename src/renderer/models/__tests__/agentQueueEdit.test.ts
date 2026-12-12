// 묶음 4 파트 4 — queue_edit(생성 예약 넣기·빼기)와 읽기 칸(scene_read 의 queued·cost, project_overview 의 agentRemaining·account).
// 큐는 가짜 창(AgentQueuePort)을 끼워 본다 — 실제 서비스·NovelAI 없음.
//   · 입력 오류(사유를 모두) · 씬마다 거르기(없는 조각·조합 0·미러·원본 없음·도는 중 Anlas)
//   · 300장 보류(미승인 에이전트 몫 + 이번 합계 > 300 — 부스트 배수 포함·딱 300 은 넣음·승인된 몫은 세지 않음·계획 모드는 표시만)
//   · 계획 모드 미리보기 · 넣기 결과의 숫자와 두 안내 갈래 · 빼기(자기 몫만·바뀐 것 없음) · 보조 창 거부 · 권한 표 · 생성 도구 없음
//   · 읽기 칸(0 이면 생략·비용 미리보기가 넣기와 같은 판정·계정 칸 null)

import { AGENT_ACTIONS, AgentReadDeps, AgentSceneView, AgentSessionView, runAgentTool } from '../agent/agentReadTools';
import { callEndpointAction } from '../agent/agentEndpoint';
import { agentModeDecision, permissionKindOf, AGENT_MODE_TABLE } from '../agent/agentPermission';
import type { AgentWriteReadiness } from '../agent/agentActions';
import type { AgentWriteOps } from '../agent/agentWriteShared';
import type { AgentPermissionMode } from '../agent/agentPermission';
import { editingSceneReason } from '../agent/agentGate';
import {
  AgentQueueCostView,
  AgentQueuePort,
  QUEUE_ANLAS_RUNNING,
  QUEUE_HELD_NOTE,
  QUEUE_HOLD_BUSY,
  QUEUE_HOLD_OVER,
  QUEUE_WOULD_HOLD_NOTE,
  QUEUE_EDIT_DEF,
  QUEUE_EDIT_DESCRIPTION,
  QUEUE_INPUT_HEAD,
  QUEUE_LOCKS_NOTE,
  QUEUE_MIRROR,
  QUEUE_NO_COMBINATION,
  QUEUE_NO_SOURCE,
  QUEUE_NOT_HOST,
  QUEUE_NOTHING_CHANGED,
  QUEUE_REMOVE_RUNNING_NOTE,
  QUEUE_STOPPED_NOTE,
  judgeSceneForQueue,
  queueAddedNotice,
  queueAfterNote,
  queueHeldNotice,
  queueMissingPiecesReason,
  queueWithdrawnNotice,
} from '../agent/agentQueueEdit';

const okWrite: AgentWriteReadiness = { projectOpen: true, readOnlyMirror: false, lockMine: true, resourceBusy: false, editingScenes: [] };
const data = (r: any) => r.structuredContent as any;
const text = (r: any) => r.content?.[0]?.text as string;

function scene(name: string, extra: Partial<AgentSceneView> = {}): AgentSceneView {
  return { type: 'scene', name, resolution: 'portrait', mains: [], slots: [[{ id: 'p', prompt: '1girl' }]], meta: new Map(), ...extra };
}
function variant(name: string, workflowType: string, extra: Partial<AgentSceneView> = {}): AgentSceneView {
  return {
    type: 'inpaint',
    name,
    resolution: 'portrait',
    mains: [],
    workflowType,
    preset: { image: 'src.png' } as any,
    meta: new Map(),
    ...extra,
  };
}
/** 조합 열 n 개(열마다 켜진 조각 k 개) */
function slotsOf(k: number, n = 1) {
  return Array.from({ length: n }, (_, c) => Array.from({ length: k }, (_, i) => ({ id: `p${c}-${i}`, prompt: `t${i}` })));
}

function sessionOf(scenes: AgentSceneView[], inpaints: AgentSceneView[] = []): AgentSessionView {
  return {
    name: '프로젝트',
    scenes: new Map(scenes.map((s) => [s.name, s])),
    inpaints: new Map(inpaints.map((s) => [s.name, s])),
    selectedWorkflow: { workflowType: 'SDImageGen', presetName: '기본' },
    presets: new Map([['SDImageGen', [{ name: '기본' }, { name: '다른' }]]]),
  } as AgentSessionView;
}

const combos = (sc: AgentSceneView) => (sc.slots ?? []).reduce((n, slot) => n * slot.filter((p) => p.enabled !== false).length, 1);

interface FakeOpts {
  host?: boolean;
  running?: boolean;
  remaining?: number;
  agentOf?: Record<string, number>;
  cost?: Record<string, Partial<AgentQueueCostView> | 'error'>;
  boost?: number;
  outputs?: Record<string, number>;
  account?: ReturnType<AgentQueuePort['account']>;
  /** 이 씬을 넣을 때 던짐 */
  failOn?: string;
  /** 에이전트가 넣고 사람이 승인하지 않은 남은 장(300 기준의 앞 몫) */
  unconfirmed?: number;
  /** 보류함의 답(없으면 늘 새 보류) */
  holdReply?: ReturnType<AgentQueuePort['hold']>;
  pending?: { images: number; scenes: number } | null;
}

function fakePort(o: FakeOpts = {}) {
  const calls = { reserve: [] as string[], withdraw: [] as string[][], begin: [] as boolean[], hold: [] as Parameters<AgentQueuePort['hold']>[0][] };
  const port: AgentQueuePort = {
    isHost: () => o.host ?? true,
    isRunning: () => o.running ?? false,
    remainingTotal: () => o.remaining ?? 0,
    agentRemaining: () => Object.values(o.agentOf ?? {}).reduce((a, b) => a + b, 0),
    agentRemainingOf: (_s, sc) => o.agentOf?.[sc.name] ?? 0,
    matchesFilter: (_s, sc, f) => (f === 'empty' ? !o.outputs?.[sc.name] : sc.mains.length === 0),
    begin: async ({ boost }) => {
      calls.begin.push(boost);
      return {
        estimate: (_s, sc) => {
          const c = o.cost?.[sc.name];
          if (c === 'error') return { boost: 1, costError: '해상도 값을 알 수 없음' };
          const cost: AgentQueueCostView = { costClass: 'quota', referenceAnlasPerImage: 0, usesAnlas: false, ...(c ?? {}) };
          if (o.boost && !boost) return { cost, boost: 1, boostUnknown: true };
          return { cost, boost: boost ? o.boost ?? 1 : 1 };
        },
        reserve: async (_s, sc, preset, count) => {
          calls.reserve.push(`${sc.name}:${preset ?? '-'}:${count}`);
          await Promise.resolve();
          if (o.failOn === sc.name) throw new Error('큐가 받지 않음(시험)');
          return combos(sc) * count * (o.boost ?? 1);
        },
        batch: (run) => run(),
      };
    },
    withdrawAgent: (_s, scenes) => {
      calls.withdraw.push(scenes.map((s) => s.name));
      return { tasks: scenes.length, images: scenes.reduce((n, s) => n + (o.agentOf?.[s.name] ?? 0), 0) };
    },
    account: () => o.account ?? { v5Quota: null, anlas: null },
    unconfirmedAgentRemaining: () => o.unconfirmed ?? 0,
    hold: (req) => {
      calls.hold.push(req);
      return o.holdReply ?? { status: 'held', id: 'h1', createdAt: 0 };
    },
    pendingApproval: () => o.pending ?? null,
  };
  return { port, calls };
}

function fakeWriter() {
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
  return { writer, recorded };
}

function makeDeps(session: AgentSessionView | undefined, port?: AgentQueuePort, over: Partial<AgentReadDeps> = {}) {
  const { writer, recorded } = fakeWriter();
  const deps: AgentReadDeps = {
    getSession: () => session,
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
    ...(port ? { queueOps: port } : {}),
    ...over,
  };
  return { deps, recorded };
}

function call(deps: AgentReadDeps, args: unknown, mode: AgentPermissionMode = 'edit-auto', write: AgentWriteReadiness = okWrite) {
  return callEndpointAction(AGENT_ACTIONS, 'queue_edit', args, { platform: 'desktop', deps, write, connection: 'mcp' }, mode);
}

// ── 정의·권한 ──

describe('정의와 권한', () => {
  test('종류 reserve·복원 불필요·확인 없음, 설명 600자 이하에 교차 규칙(넣기·빼기·자기 몫만·300·시작 안 함)', () => {
    expect(QUEUE_EDIT_DEF.kind).toBe('reserve');
    expect(QUEUE_EDIT_DEF.recovery).toBe('none-needed');
    expect(QUEUE_EDIT_DEF.humanConfirm).toBe(false);
    expect(QUEUE_EDIT_DESCRIPTION.length).toBeLessThanOrEqual(600);
    for (const p of [
      'op add',
      'op remove',
      '이 도구로 넣은 예약만',
      `${QUEUE_HOLD_OVER}장을 넘으면 넣지 않고 보류`,
      '사용자가 SDStudio 에서 승인해야 들어갑니다',
      '다시 부르지 말고 사용자에게 알리세요',
      '생성은 시작하지 않습니다',
    ]) {
      expect(QUEUE_EDIT_DESCRIPTION).toContain(p);
    }
    // confirm_large 는 스키마·설명 어디에도 없다
    expect(QUEUE_EDIT_DESCRIPTION).not.toContain('confirm_large');
    expect(JSON.stringify(QUEUE_EDIT_DEF.inputSchema)).not.toContain('confirm_large');
    expect(JSON.stringify(QUEUE_EDIT_DEF.inputSchema)).not.toMatch(/\$ref|oneOf|anyOf|allOf|nullable/);
  });

  test('권한 표 — 계획 = 미리보기, 편집 자동·자동 = 바로, 확인 = 묻기(MCP 에서는 거부). Anlas(생성 시작)는 그대로', () => {
    expect(permissionKindOf('reserve')).toBe('reserve');
    expect(agentModeDecision('plan', 'reserve')).toBe('preview');
    expect(agentModeDecision('edit-auto', 'reserve', 'mcp')).toBe('allow');
    expect(agentModeDecision('auto', 'reserve', 'mcp')).toBe('allow');
    expect(agentModeDecision('confirm', 'reserve')).toBe('ask');
    expect(agentModeDecision('confirm', 'reserve', 'mcp')).toBe('deny');
    expect(AGENT_MODE_TABLE['edit-auto'].anlas).toBe('ask');
    expect(AGENT_MODE_TABLE.plan.anlas).toBe('deny');
  });

  test('생성(generate) 종류의 도구는 queue_run 하나뿐(시작 도구 묶음) — queue_edit 은 reserve 그대로', () => {
    expect(AGENT_ACTIONS.defs.filter((d) => d.kind === 'generate').map((d) => d.name)).toEqual(['queue_run']);
    expect(AGENT_ACTIONS.find('queue_edit')?.kind).toBe('reserve');
  });
});

// ── 입력 ──

describe('입력 오류 — 아무것도 넣지 않고 사유를 모두', () => {
  test('모양 오류는 한 번에 모아 답한다', async () => {
    const { port, calls } = fakePort();
    const { deps } = makeDeps(sessionOf([scene('a')]), port);
    const r = await call(deps, { op: 'add', scenes: ['a'], all: true, count: 0, filter: 'odd' });
    expect(r.isError).toBe(true);
    const t = text(r);
    expect(t).toContain(QUEUE_INPUT_HEAD);
    expect(t).toContain('scenes 와 all 은 함께 쓸 수 없습니다');
    expect(t).toContain('count 는 1~99');
    expect(t).toContain("filter 는 'empty' 또는 'no-favorites'");
    expect(calls.reserve).toEqual([]);
  });

  test('둘 다 없음·count 없음·변형 씬의 preset·빼기에 넣기 전용 칸', async () => {
    const { port } = fakePort();
    const { deps } = makeDeps(sessionOf([scene('a')]), port);
    const t1 = text(await call(deps, { op: 'add' }));
    expect(t1).toContain('scenes(씬 이름 목록) 또는 all: true 중 하나가 필요합니다');
    expect(t1).toContain('count(씬마다 넣을 장 수');
    expect(text(await call(deps, { op: 'add', type: 'inpaint', all: true, count: 1, preset: '기본' }))).toContain(
      'preset 은 생성 씬(type scene)에만',
    );
    expect(text(await call(deps, { op: 'remove', all: true, count: 2 }))).toContain("count 는 op 'add' 에서만");
    // 없앤 confirm_large 는 모르는 인자로 거절된다
    expect((await call(deps, { op: 'add', all: true, count: 1, confirm_large: true })).isError).toBe(true);
    expect(text(await call(deps, { op: 'add', all: true, count: 1.5 }))).toContain('count 는 1~99');
  });

  test('없는 씬·없는 사전 세팅·보조 창을 모두 적고 넣지 않는다', async () => {
    const { port, calls } = fakePort({ host: false });
    const { deps } = makeDeps(sessionOf([scene('a')]), port);
    const r = await call(deps, { op: 'add', scenes: ['a', '없음'], count: 1, preset: '없는세팅' });
    expect(r.isError).toBe(true);
    const t = text(r);
    expect(t).toContain(QUEUE_NOT_HOST);
    expect(t).toContain('「없음」');
    expect(t).toContain('사전 세팅 「없는세팅」');
    expect(calls.reserve).toEqual([]);
  });

  test('열린 프로젝트 없음은 관문이 막는다', async () => {
    const { port } = fakePort();
    const { deps } = makeDeps(undefined, port);
    const r = await call(deps, { op: 'add', all: true, count: 1 }, 'edit-auto', { ...okWrite, projectOpen: false });
    expect(r.isError).toBe(true);
  });

  test('보조 창이면 빼기도 거부', async () => {
    const { port, calls } = fakePort({ host: false, agentOf: { a: 2 } });
    const { deps } = makeDeps(sessionOf([scene('a')]), port);
    const r = await call(deps, { op: 'remove', all: true });
    expect(r.isError).toBe(true);
    expect(text(r)).toContain(QUEUE_NOT_HOST);
    expect(calls.withdraw).toEqual([]);
  });
});

// ── 씬마다 거르기 ──

describe('씬마다 거르기 — 그 씬만 사유와 함께 빼고 나머지는 넣는다', () => {
  test('없는 조각·조합 0·도는 중 Anlas(생성 씬)', async () => {
    const s = sessionOf([
      scene('ok'),
      scene('조각없음'),
      scene('조합0', { slots: [[{ id: 'x', prompt: 'a', enabled: false }]] }),
      scene('비쌈'),
    ]);
    const { port, calls } = fakePort({ running: true, remaining: 12, cost: { 비쌈: { costClass: 'anlas', usesAnlas: true } } });
    const { deps } = makeDeps(s, port, {
      findMissingPieces: (_s, sc) => (sc.name === '조각없음' ? [{ library: 'lib', piece: 'p' }] : []),
    });
    const r = await call(deps, { op: 'add', all: true, count: 2 });
    expect(r.isError).toBeFalsy();
    const d = data(r);
    expect(d.queued).toEqual([{ name: 'ok', images: 2, cost: 'quota' }]);
    expect(d.skipped).toEqual([
      { name: '조각없음', reason: queueMissingPiecesReason(['<lib.p>']) },
      { name: '조합0', reason: QUEUE_NO_COMBINATION },
      { name: '비쌈', reason: QUEUE_ANLAS_RUNNING },
    ]);
    expect(calls.reserve).toEqual(['ok:기본:2']);
  });

  // 캐릭터 레퍼런스는 경고·거절 사유가 아니다(사용자 결정 2026-11-25·2026-12-06) — 큐가 돌아도 받고, 장당 숫자만 알린다
  test('레퍼런스만 쓰는 씬은 큐가 돌아도 넣는다 — cost 칸에 장당 Anlas 만', async () => {
    const s = sessionOf([scene('레퍼런스')]);
    const { port, calls } = fakePort({
      running: true,
      remaining: 3,
      cost: { 레퍼런스: { costClass: 'anlas', referenceAnlasPerImage: 5, usesAnlas: false } },
    });
    const { deps } = makeDeps(s, port);
    const d = data(await call(deps, { op: 'add', all: true, count: 2 }));
    expect(d.skipped ?? []).toEqual([]);
    expect(d.queued).toEqual([{ name: '레퍼런스', images: 2, cost: { referenceAnlasPerImage: 5 } }]);
    expect(d.totals).toEqual({ images: 2, freeImages: 2, anlasImages: 0 });
    expect(calls.reserve).toEqual(['레퍼런스:기본:2']);
  });

  test('변형 씬 — 미러·원본 없음은 빼고, 큐가 멈춰 있으면 Anlas 씬도 넣는다', async () => {
    const s = sessionOf(
      [],
      [variant('미러', 'SDMirror'), variant('원본없음', 'SDI2I', { preset: {} as any }), variant('i2i', 'SDI2I'), variant('비쌈', 'SDInpaint')],
    );
    const { port, calls } = fakePort({ cost: { 비쌈: { costClass: 'anlas', referenceAnlasPerImage: 5, usesAnlas: true } } });
    const { deps } = makeDeps(s, port);
    const d = data(await call(deps, { op: 'add', type: 'inpaint', all: true, count: 1 }));
    expect(d.skipped).toEqual([
      { name: '미러', reason: QUEUE_MIRROR },
      { name: '원본없음', reason: QUEUE_NO_SOURCE },
    ]);
    expect(d.queued).toEqual([
      { name: 'i2i', images: 1, cost: 'quota' },
      { name: '비쌈', images: 1, cost: { class: 'anlas', referenceAnlasPerImage: 5 } },
    ]);
    expect(d.totals).toEqual({ images: 2, freeImages: 1, anlasImages: 1 });
    // 변형 씬은 사전 세팅 이름을 넘기지 않는다
    expect(calls.reserve).toEqual(['i2i:-:1', '비쌈:-:1']);
  });

  test('filter — 사람의 「모두 예약」 거르기와 같은 판정, 빠진 수만 센다', async () => {
    const s = sessionOf([scene('빈'), scene('있음'), scene('즐겨찾기', { mains: ['1.png'] })]);
    const { port, calls } = fakePort({ outputs: { 있음: 3, 즐겨찾기: 1 } });
    const { deps } = makeDeps(s, port);
    const d = data(await call(deps, { op: 'add', all: true, count: 1, filter: 'empty' }));
    expect(d.queued.map((x: any) => x.name)).toEqual(['빈']);
    expect(d.filterExcluded).toBe(2);
    const d2 = data(await call(deps, { op: 'add', all: true, count: 1, filter: 'no-favorites' }));
    expect(d2.queued.map((x: any) => x.name)).toEqual(['빈', '있음']);
    expect(calls.reserve).toEqual(['빈:기본:1', '빈:기본:1', '있음:기본:1']);
  });
});

// ── 300장 보류 ──

describe(`${QUEUE_HOLD_OVER}장 보류 — 미승인 에이전트 몫 + 이번 합계`, () => {
  test.each([
    [0, 300, false],
    [0, 301, true],
    [200, 101, true],
    [200, 100, false],
  ])('미승인 %i + 이번 %i → 보류 %s', async (unconfirmed, images, held) => {
    const s = sessionOf([scene('큰', { slots: slotsOf(images) })]);
    const { port, calls } = fakePort({ unconfirmed });
    const { deps, recorded } = makeDeps(s, port);
    const r = await call(deps, { op: 'add', scenes: ['큰'], count: 1 });
    expect(r.isError).toBeFalsy();
    const d = data(r);
    if (held) {
      expect(d.held).toBe(true);
      expect(d.holdId).toBe('h1');
      expect(d.totalImages).toBe(images);
      expect(d.unconfirmedAgentRemaining).toBe(unconfirmed);
      expect(d.note).toBe(QUEUE_HELD_NOTE);
      expect(d.preview).toBeUndefined();
      expect(calls.reserve).toEqual([]);
      expect(calls.hold).toEqual([
        expect.objectContaining({ project: '프로젝트', type: 'scene', scenes: ['큰'], count: 1, preset: '기본', images, freeImages: images, anlasImages: 0 }),
      ]);
      // 새 보류는 기록 한 건 + 「승인 대기」 알림(단추 없음)
      expect(recorded).toHaveLength(1);
      expect(recorded[0]).toMatchObject({ tool: 'queue_edit', linkUndo: false, notice: queueHeldNotice(images) });
    } else {
      expect(d.held).toBeUndefined();
      expect(d.totals.images).toBe(images);
      expect(calls.reserve).toEqual(['큰:기본:1']);
      expect(calls.hold).toEqual([]);
    }
  });

  test('승인된(agentConfirmed) 몫은 세지 않는다 — 창이 돌려준 미승인 몫만 더한다', async () => {
    const s = sessionOf([scene('a', { slots: slotsOf(250) })]);
    // 에이전트 몫 전체는 400장이지만 미승인 몫은 50장
    const { port, calls } = fakePort({ agentOf: { 다른: 400 }, unconfirmed: 50 });
    const { deps } = makeDeps(s, port);
    const d = data(await call(deps, { op: 'add', scenes: ['a'], count: 1 }));
    expect(d.held).toBeUndefined();
    expect(calls.reserve).toEqual(['a:기본:1']);
  });

  test('부스트 배수를 넣은 실제 합계로 센다(151 × 2 = 302)', async () => {
    const s = sessionOf([scene('부스트', { slots: slotsOf(151) })]);
    const { port, calls } = fakePort({ boost: 2 });
    const { deps } = makeDeps(s, port);
    const d = data(await call(deps, { op: 'add', scenes: ['부스트'], count: 1 }));
    expect(d.held).toBe(true);
    expect(d.totalImages).toBe(302);
    // 실제 넣기에서만 참여 계정을 조회한다
    expect(calls.begin).toEqual([true]);
  });

  test('같은 요청이 이미 보류 중이면 같은 보류(duplicate, 기록·알림 없음)', async () => {
    const s = sessionOf([scene('큰', { slots: slotsOf(310) })]);
    const { port } = fakePort({ holdReply: { status: 'duplicate', id: 'h0', createdAt: 0 } });
    const { deps, recorded } = makeDeps(s, port);
    const d = data(await call(deps, { op: 'add', scenes: ['큰'], count: 1 }));
    expect(d).toMatchObject({ held: true, holdId: 'h0', duplicate: true });
    expect(recorded).toEqual([]);
  });

  test('다른 보류가 승인 대기 중이면 넣지도 보류하지도 않고 사유', async () => {
    const s = sessionOf([scene('큰', { slots: slotsOf(310) })]);
    const { port, calls } = fakePort({ holdReply: { status: 'busy' } });
    const { deps, recorded } = makeDeps(s, port);
    const r = await call(deps, { op: 'add', scenes: ['큰'], count: 1 });
    expect(r.isError).toBe(true);
    expect(text(r)).toContain(QUEUE_HOLD_BUSY);
    expect(calls.reserve).toEqual([]);
    expect(recorded).toEqual([]);
  });

  test('300 이하 요청은 보류가 있어도 종전대로 넣는다(보류함을 부르지 않음)', async () => {
    const s = sessionOf([scene('작은', { slots: slotsOf(5) })]);
    const { port, calls } = fakePort({ pending: { images: 310, scenes: 1 }, holdReply: { status: 'busy' } });
    const { deps } = makeDeps(s, port);
    const d = data(await call(deps, { op: 'add', scenes: ['작은'], count: 1 }));
    expect(d.totals.images).toBe(5);
    expect(calls.hold).toEqual([]);
  });

  test('계획 모드 — 미리보기에 「보류됨」 표시만, 보류함·큐 변화 없음', async () => {
    const s = sessionOf([scene('큰', { slots: slotsOf(301) })]);
    const { port, calls } = fakePort();
    const { deps, recorded } = makeDeps(s, port);
    const d = data(await call(deps, { op: 'add', scenes: ['큰'], count: 1 }, 'plan'));
    expect(d.preview).toBe(true);
    expect(d.wouldHold).toBe(true);
    expect(d.notes).toContain(QUEUE_WOULD_HOLD_NOTE);
    expect(d.wouldQueue).toEqual([{ name: '큰', images: 301, cost: 'quota' }]);
    expect(calls.hold).toEqual([]);
    expect(calls.reserve).toEqual([]);
    expect(recorded).toEqual([]);
  });
});

// ── 미리보기·결과 ──

describe('계획 모드 미리보기', () => {
  test('넣지 않고 바뀔 내용만 — 부스트 참여 조회 없음(배수 모름 안내)', async () => {
    const s = sessionOf([scene('a', { slots: slotsOf(2) })]);
    const { port, calls } = fakePort({ boost: 3 });
    const { deps, recorded } = makeDeps(s, port);
    const r = await call(deps, { op: 'add', scenes: ['a'], count: 2 }, 'plan');
    const d = data(r);
    expect(d.preview).toBe(true);
    expect(d.wouldQueue).toEqual([{ name: 'a', images: 4, cost: 'quota' }]);
    expect(d.notes).toContain(QUEUE_STOPPED_NOTE);
    expect(d.notes.join(' ')).toContain('부스트(복제) 배수는 실제로 넣을 때');
    expect(calls.begin).toEqual([false]);
    expect(calls.reserve).toEqual([]);
    expect(recorded).toEqual([]);
  });

  test('빼기 미리보기도 빼지 않는다', async () => {
    const { port, calls } = fakePort({ agentOf: { a: 3 } });
    const { deps } = makeDeps(sessionOf([scene('a')]), port);
    const d = data(await call(deps, { op: 'remove', scenes: ['a'] }, 'plan'));
    expect(d.preview).toBe(true);
    expect(d.wouldRemove).toEqual([{ name: 'a', images: 3 }]);
    expect(calls.withdraw).toEqual([]);
  });
});

describe('넣기 결과', () => {
  test('멈춘 큐 — 씬별 장 수·비용, 합계, 큐 상태, 안내, 단추 없는 알림', async () => {
    const s = sessionOf([scene('a', { slots: slotsOf(2) }), scene('b')]);
    const { port } = fakePort({ agentOf: {}, cost: { b: { costClass: 'anlas', usesAnlas: true } } });
    const { deps, recorded } = makeDeps(s, port);
    const r = await call(deps, { op: 'add', scenes: ['a', 'b'], count: 3, preset: '다른' });
    const d = data(r);
    expect(d.queued).toEqual([
      { name: 'a', images: 6, cost: 'quota' },
      { name: 'b', images: 3, cost: { class: 'anlas' } },
    ]);
    expect(d.totals).toEqual({ images: 9, freeImages: 6, anlasImages: 3 });
    expect(d.queue).toEqual({ running: false, remainingTotal: 0, agentRemaining: 0 });
    expect(d.notes).toEqual([QUEUE_STOPPED_NOTE, QUEUE_LOCKS_NOTE]);
    expect(recorded).toHaveLength(1);
    expect(recorded[0]).toMatchObject({ tool: 'queue_edit', linkUndo: false, notice: queueAddedNotice(9), targets: ['a', 'b'] });
  });

  test('도는 큐 — 「앞선 N장 뒤에」(N = 넣기 직전 남은 장)', async () => {
    const s = sessionOf([scene('a')]);
    const { port } = fakePort({ running: true, remaining: 40 });
    const { deps } = makeDeps(s, port);
    const d = data(await call(deps, { op: 'add', scenes: ['a'], count: 1 }));
    expect(d.notes).toEqual([queueAfterNote(40), QUEUE_LOCKS_NOTE]);
    expect(queueAfterNote(40)).toBe('앞선 40장 뒤에 이어서 생성됩니다.');
  });

  test('씬 하나가 큐에서 실패해도 나머지는 넣고 실패를 적는다', async () => {
    const s = sessionOf([scene('a'), scene('b')]);
    const { port, calls } = fakePort({ failOn: 'a' });
    const { deps } = makeDeps(s, port);
    const d = data(await call(deps, { op: 'add', all: true, count: 1 }));
    expect(d.failed).toEqual([{ name: 'a', reason: '큐가 받지 않음(시험)' }]);
    expect(d.queued.map((x: any) => x.name)).toEqual(['b']);
    expect(calls.reserve).toEqual(['a:기본:1', 'b:기본:1']);
  });

  test('편집 창에 열린 씬이면 관문이 막는다(사람 경로와 같음)', async () => {
    const { port, calls } = fakePort();
    const { deps } = makeDeps(sessionOf([scene('a')]), port);
    const r = await call(deps, { op: 'add', scenes: ['a'], count: 1 }, 'edit-auto', {
      ...okWrite,
      editingScenes: [{ type: 'scene', name: 'a' }],
    });
    expect(r.isError).toBe(true);
    expect(text(r)).toContain(editingSceneReason('a'));
    expect(calls.reserve).toEqual([]);
  });
});

// ── 빼기 ──

describe('빼기 — 자기 몫만', () => {
  test('에이전트 몫이 있는 씬만 넘기고 씬별 수·합계·안내', async () => {
    const { port, calls } = fakePort({ running: true, agentOf: { a: 4, c: 2 } });
    const { deps, recorded } = makeDeps(sessionOf([scene('a'), scene('b'), scene('c')]), port);
    const d = data(await call(deps, { op: 'remove', all: true }));
    expect(calls.withdraw).toEqual([['a', 'c']]);
    expect(d.removed).toEqual([
      { name: 'a', images: 4 },
      { name: 'c', images: 2 },
    ]);
    expect(d.totalImages).toBe(6);
    expect(d.notes).toEqual([QUEUE_REMOVE_RUNNING_NOTE]);
    expect(recorded[0]).toMatchObject({ tool: 'queue_edit', linkUndo: false, notice: queueWithdrawnNotice(6) });
  });

  test('뺄 것이 없으면 「바뀐 것 없음」, 큐를 건드리지 않는다', async () => {
    const { port, calls } = fakePort({ running: true });
    const { deps, recorded } = makeDeps(sessionOf([scene('a')]), port);
    const r = await call(deps, { op: 'remove', scenes: ['a'] });
    expect(r.isError).toBeFalsy();
    expect(data(r).notes).toEqual([QUEUE_NOTHING_CHANGED]);
    expect(data(r).totalImages).toBe(0);
    expect(calls.withdraw).toEqual([]);
    expect(recorded).toEqual([]);
  });
});

// ── 읽기 칸 ──

describe('읽기 칸', () => {
  test('scene_read — queued·queuedByAgent 는 0 이면 싣지 않는다', async () => {
    const { port } = fakePort({ agentOf: { a: 2 } });
    const { deps } = makeDeps(sessionOf([scene('a'), scene('b')]), port, {
      sceneQueueRemain: (_s, sc) => (sc.name === 'a' ? 5 : 0),
    });
    const items = data(await runAgentTool('scene_read', {}, deps)).items;
    expect(items[0]).toMatchObject({ name: 'a', queued: 5, queuedByAgent: 2 });
    expect(items[1].queued).toBeUndefined();
    expect(items[1].queuedByAgent).toBeUndefined();
  });

  test('scene_read cost — 넣기와 같은 판정(judgeSceneForQueue), 막힌 씬은 queueBlock', async () => {
    const s = sessionOf([scene('무료'), scene('비쌈'), scene('조각없음')]);
    const { port, calls } = fakePort({ cost: { 비쌈: { costClass: 'anlas', referenceAnlasPerImage: 10, usesAnlas: true } } });
    const { deps } = makeDeps(s, port, {
      findMissingPieces: (_s, sc) => (sc.name === '조각없음' ? [{ library: 'l', piece: 'q' }] : []),
    });
    const d = data(await runAgentTool('scene_read', { cost: true }, deps));
    expect(d.items.map((x: any) => [x.name, x.cost, x.queueBlock])).toEqual([
      ['무료', 'quota', undefined],
      ['비쌈', { class: 'anlas', referenceAnlasPerImage: 10 }, undefined],
      ['조각없음', undefined, 'missing-pieces'],
    ]);
    expect(d.costNote).toContain("'quota'");
    // 비용 읽기는 부스트 참여 조회를 하지 않는다
    expect(calls.begin).toEqual([false]);
    // 같은 판정 함수 — 넣기의 판정과 값이 같다
    const est = await port.begin({ boost: false });
    expect(judgeSceneForQueue(deps, est, s, s.scenes.get('비쌈')!, '기본', 1, false).cost).toEqual({
      costClass: 'anlas',
      referenceAnlasPerImage: 10,
      usesAnlas: true,
    });
    // cost 는 목록에서만, preset 은 cost 와 함께만, 없는 사전 세팅은 거부
    expect((await runAgentTool('scene_read', { names: ['무료'], cost: true }, deps)).isError).toBe(true);
    expect((await runAgentTool('scene_read', { preset: '기본' }, deps)).isError).toBe(true);
    expect((await runAgentTool('scene_read', { cost: true, preset: '없음' }, deps)).isError).toBe(true);
  });

  test('project_overview — agentRemaining, account(없으면 null·있으면 표시용 안내)', async () => {
    const s = sessionOf([scene('a')]);
    const { deps: noPort } = makeDeps(s);
    const d0 = data(await runAgentTool('project_overview', {}, noPort));
    expect(d0.queue.agentRemaining).toBe(0);
    expect(d0.account).toBeNull();
    expect(d0.queue.pendingApproval).toBeNull();
    const { port: held } = fakePort({ pending: { images: 320, scenes: 2 } });
    const { deps: heldDeps } = makeDeps(s, held);
    expect(data(await runAgentTool('project_overview', {}, heldDeps)).queue.pendingApproval).toEqual({
      images: 320,
      scenes: 2,
      note: '사용자의 승인을 기다리는 예약(큐에 아직 없음)',
    });
    const { port } = fakePort({ agentOf: { a: 7 } });
    const { deps: empty } = makeDeps(s, port);
    expect(data(await runAgentTool('project_overview', {}, empty)).account).toEqual({
      v5Quota: null,
      anlas: null,
      note: '표시용, 과금 허가 근거가 아님',
    });
    const { port: withAccount } = fakePort({
      agentOf: { a: 7 },
      account: { v5Quota: { opusSubscribed: true, percent: 40, isNegative: false, fetchedAt: 0 }, anlas: { value: 1234, at: 0 } },
    });
    const { deps } = makeDeps(s, withAccount);
    const d = data(await runAgentTool('project_overview', {}, deps));
    expect(d.queue.agentRemaining).toBe(7);
    expect(d.account.v5Quota).toEqual({ opusSubscribed: true, percent: 40, isNegative: false, fetchedAt: '1970-01-01T00:00:00.000Z' });
    expect(d.account.anlas).toEqual({ value: 1234, at: '1970-01-01T00:00:00.000Z' });
  });
});

// ── 알림 — 예약은 되돌리기가 없어 문구 그대로 단추 없이 ──

import { AGENT_ACTIVITY_TEXT, createAgentActivityNotifier } from '../agentActivity';

describe('알림(notice 칸)', () => {
  test('notice 가 있으면 「고쳤습니다 … 되돌리기」 대신 그 문구 한 건(단추 없음, 「N건 고쳤습니다」에 세지 않음)', () => {
    const notes: { text: string; action?: unknown }[] = [];
    const n = createAgentActivityNotifier({
      attended: () => true,
      onAttend: () => () => {},
      notify: (t, action) => notes.push(action ? { text: t, action } : { text: t }),
      curSession: () => undefined,
      service: { entries: () => ({ past: [], future: [] }) },
      flushEdit: () => {},
      undo: () => {},
    });
    const session = {};
    n.report({ session, project: 'P', tool: 'queue_edit', label: '에이전트: 예약 4장 넣기', changedCount: 1, targets: ['a'], notice: queueAddedNotice(4) });
    n.report({ session, project: 'P', tool: 'scene_prompt_edit', label: '에이전트: 씬 편집', changedCount: 1, targets: ['a'] });
    expect(notes).toEqual([{ text: '에이전트가 예약 4장을 넣었습니다' }, { text: AGENT_ACTIVITY_TEXT.singleNoButton('씬 편집') }]);
  });
});
