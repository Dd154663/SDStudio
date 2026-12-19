// AI 에이전트 묶음 3 파트 3-6 — 긴 작업 등록부(models/agentJobsApp.ts)와 도구 둘(agent/agentJobs.ts: job_status·job_cancel).
//   · 등록부: 기록의 수명(시작 → 진행 → 끝맺음 한 번), 사본을 돌려줌, 기다리기(끝남·시간 초과·abort — 리스너 정리), 중단 표시,
//     끝난 기록 20건 상한(진행 중은 남김), 같은 종류 동시 하나, 목록 순서
//   · 정의: 입력 오류(waitSeconds 범위·jobId 없이 waitSeconds·모르는 칸), 모르는 번호(다시 켜면 사라진다는 안내), 모든 권한 모드에서 실행,
//     종류 read·범위 workspace·job_cancel 만 읽기 전용 표시 끔

import {
  AGENT_JOBS_FINISHED_MAX,
  agentJobsPort,
  getAgentJob,
  listAgentJobs,
  requestAgentJobCancel,
  resetAgentJobsForTest,
  runningAgentJob,
  startAgentJob,
  waitAgentJob,
} from '../agentJobsApp';
import type { AgentJobHandle } from '../agentJobsApp';
import {
  JOB_CANCEL_ALREADY_NOTE,
  JOB_CANCEL_DEF,
  JOB_CANCEL_REQUESTED_NOTE,
  JOB_CHECK_INITIAL_SECONDS,
  JOB_STATUS_DEF,
  JOBS_UNAVAILABLE,
  parseJobCancel,
  parseJobStatus,
  recommendedNextCheckSeconds,
} from '../agent/agentJobs';
import { ActionInputError, createActionRegistry, validateActionDef } from '../agent/agentActions';
import type { ActionContext } from '../agent/agentActions';
import { annotationsForDef, annotationsForKind, callEndpointAction } from '../agent/agentEndpoint';
import type { AgentReadDeps } from '../agent/agentReadTools';
import { AgentToolRelay, type RelayWindow } from '../../../main/agent/toolRelay';
import { handleAgentToolCall } from '../agent/agentBridge';
import { DEFAULT_AGENT_SETTINGS } from '../../../shared/agentSettings';

let clock = 1_000_000;
beforeEach(() => {
  clock = 1_000_000;
  resetAgentJobsForTest(() => clock);
});
afterAll(() => resetAgentJobsForTest());

const startOk = (kind = 'project_create', exclusive?: boolean): AgentJobHandle => {
  const s = startAgentJob(kind, exclusive === undefined ? {} : { exclusive });
  if (!s.ok) throw new Error('시작 실패');
  return s.job;
};

describe('등록부 — 수명', () => {
  test('시작 → 진행 → 끝맺음(처음 한 번만), 돌려주는 기록은 사본', () => {
    const job = startOk();
    expect(getAgentJob(job.jobId)).toMatchObject({ kind: 'project_create', status: 'running', startedAt: clock, cancelRequested: false });
    job.progress(3, 10, 'files');
    const view = getAgentJob(job.jobId)!;
    expect(view.progress).toEqual({ done: 3, total: 10, unit: 'files' });
    view.progress!.done = 999;
    expect(getAgentJob(job.jobId)!.progress!.done).toBe(3);
    clock += 5000;
    expect(job.finish('done', { result: { created: { name: 'X' } } })).toBe(true);
    expect(job.finish('failed', { error: '늦음' })).toBe(false);
    expect(getAgentJob(job.jobId)).toMatchObject({ status: 'done', finishedAt: clock, result: { created: { name: 'X' } } });
    expect(getAgentJob(job.jobId)!.error).toBeUndefined();
    // 끝난 뒤의 진행 갱신은 무시
    job.progress(10, 10, 'files');
    expect(getAgentJob(job.jobId)!.progress!.done).toBe(3);
    expect(job.finished()).toBe(true);
  });

  test('같은 종류는 동시에 하나(진행 중 번호를 돌려줌), 다른 종류·exclusive false는 시작된다, 끝나면 다시 시작 가능', () => {
    const a = startOk();
    expect(startAgentJob('project_create')).toEqual({ ok: false, runningJobId: a.jobId });
    expect(runningAgentJob('project_create')?.jobId).toBe(a.jobId);
    expect(startAgentJob('other').ok).toBe(true);
    expect(startAgentJob('project_create', { exclusive: false }).ok).toBe(true);
    a.finish('cancelled');
    // exclusive false 로 시작한 것이 아직 진행 중이라 여전히 거절
    expect(startAgentJob('project_create').ok).toBe(false);
  });

  test('같은 시각에 시작한 작업 번호는 겹치지 않는다', () => {
    const a = startOk('k1');
    const b = startOk('k2');
    expect(a.jobId).not.toBe(b.jobId);
  });

  test('끝난 기록은 최근 20건만 — 진행 중인 기록은 지우지 않는다', () => {
    const keep = startOk('long');
    const ids: string[] = [];
    for (let i = 0; i < AGENT_JOBS_FINISHED_MAX + 5; i += 1) {
      clock += 1;
      const j = startOk('short');
      ids.push(j.jobId);
      j.finish('done');
    }
    expect(getAgentJob(ids[4])).toBeUndefined();
    expect(getAgentJob(ids[5])).toBeDefined();
    expect(getAgentJob(keep.jobId)?.status).toBe('running');
    expect(listAgentJobs()).toHaveLength(AGENT_JOBS_FINISHED_MAX + 1);
  });

  test('목록 = 진행 중 먼저, 그다음 최근에 시작한 순', () => {
    const a = startOk('a');
    clock += 1;
    const b = startOk('b');
    clock += 1;
    const c = startOk('c');
    a.finish('done');
    c.finish('failed', { error: 'x' });
    expect(listAgentJobs().map((r) => r.jobId)).toEqual([b.jobId, c.jobId, a.jobId]);
  });

  test('중단 요청 — 진행 중이면 표시를 세움(작업이 shouldCancel로 읽음), 끝났으면 아무것도 안 함, 모르는 번호', () => {
    const job = startOk();
    expect(job.shouldCancel()).toBe(false);
    const r = requestAgentJobCancel(job.jobId);
    expect(r).toMatchObject({ found: true, cancelRequested: true, record: { status: 'running', cancelRequested: true } });
    expect(job.shouldCancel()).toBe(true);
    // 중단 표시만 — 상태는 작업이 끝맺을 때까지 running
    expect(getAgentJob(job.jobId)!.status).toBe('running');
    job.finish('cancelled', { error: '중단' });
    expect(requestAgentJobCancel(job.jobId)).toMatchObject({ found: true, cancelRequested: false, record: { status: 'cancelled' } });
    expect(requestAgentJobCancel('job_none')).toEqual({ found: false });
  });
});

describe('등록부 — 기다리기', () => {
  test('끝나면 바로 돌아온다(timedOut false), 리스너를 뗀다', async () => {
    const job = startOk();
    const w = waitAgentJob(job.jobId, 5000);
    setTimeout(() => job.finish('done'), 5);
    const r = await w;
    expect(r.timedOut).toBe(false);
    expect(r.record?.status).toBe('done');
  });

  test('시간이 지나면 진행 중 기록과 timedOut true', async () => {
    const job = startOk();
    const r = await waitAgentJob(job.jobId, 20);
    expect(r).toMatchObject({ timedOut: true, record: { status: 'running' } });
  });

  test('신호가 abort 되면 그만 기다린다(timedOut false), 이미 abort면 바로', async () => {
    const job = startOk();
    const ctl = new AbortController();
    const w = waitAgentJob(job.jobId, 5000, ctl.signal);
    setTimeout(() => ctl.abort(), 5);
    const r = await w;
    expect(r).toMatchObject({ timedOut: false, record: { status: 'running' } });
    expect(await waitAgentJob(job.jobId, 5000, ctl.signal)).toMatchObject({ waitedMs: 0, timedOut: false });
  });

  test('타이머·리스너는 어느 길로 끝나도 정리된다(끝맺음 뒤 다시 부르지 않음·신호 리스너 제거)', async () => {
    jest.useFakeTimers();
    try {
      const job = startOk();
      const ctl = new AbortController();
      const remove = jest.spyOn(ctl.signal, 'removeEventListener');
      const w = waitAgentJob(job.jobId, 10_000, ctl.signal);
      job.finish('done');
      await w;
      expect(remove).toHaveBeenCalledWith('abort', expect.any(Function));
      expect(jest.getTimerCount()).toBe(0);
    } finally {
      jest.useRealTimers();
    }
  });

  test('모르는 번호·이미 끝난 작업은 기다리지 않는다', async () => {
    expect(await waitAgentJob('job_none', 5000)).toEqual({ record: undefined, waitedMs: 0, timedOut: false });
    const job = startOk();
    job.finish('failed', { error: 'x' });
    expect(await waitAgentJob(job.jobId, 5000)).toMatchObject({ waitedMs: 0, timedOut: false, record: { status: 'failed' } });
  });
});

// ── 정의 ──

const reg = createActionRegistry<AgentReadDeps>([JOB_STATUS_DEF as any, JOB_CANCEL_DEF as any]);
const ctxOf = (over: Partial<AgentReadDeps> = { jobs: agentJobsPort }, signal?: AbortSignal): ActionContext<AgentReadDeps> => ({
  platform: 'desktop',
  deps: { getSession: () => undefined, ...over } as unknown as AgentReadDeps,
  connection: 'mcp',
  ...(signal ? { signal } : {}),
});
const call = (name: string, args: unknown, mode: 'plan' | 'edit-auto' | 'auto' | 'confirm' = 'plan', ctx = ctxOf()) =>
  callEndpointAction(reg, name, args, ctx, mode);
const data = (r: any) => r.structuredContent ?? JSON.parse(r.content[0].text);

describe('job_status·job_cancel — 정의', () => {
  test('MCP 보조 창에서는 생성 창의 예약만 합치고 대기 전후에 보조 창의 범위도 지킨다', async () => {
    const started = startAgentJob('queue_edit', { generation: offset => ({
      project: 'A', phase: 'running', remaining: 1, failed: 0, skipped: 0, cancelled: 0, etaSeconds: null,
      files: offset === undefined ? undefined : [{ scene: 's', type: 'scene', name: 'output.png' }],
    }) });
    if (!started.ok) throw Error();
    const jobId = started.job.jobId;
    const copy = startOk('project_create');
    let scope: 'all' | 'project' = 'all';
    const wait = jest.fn(async () => {
      scope = 'project';
      return { record: agentJobsPort.get(jobId), waitedMs: 1, timedOut: true };
    });
    const windowFor = (id: number, deps: AgentReadDeps): RelayWindow => ({
      id, isDestroyed: () => false,
      send: (_, request) => {
        if ('method' in request) void handleAgentToolCall(request, deps, reg).then(r => relay.handleResult(id, r));
      },
    });
    const host = windowFor(1, ctxOf({ jobs: { ...agentJobsPort, wait }, readProjectScope: async () => scope,
      getSession: () => ({ name: 'A' } as any) }).deps);
    const other = windowFor(2, ctxOf({ jobs: { ...agentJobsPort, get: () => undefined, list: () => [] },
      readProjectScope: async () => scope, getSession: () => ({ name: 'B' } as any) }).deps);
    const relay = new AgentToolRelay({
      channel: 'call', pickTarget: () => other, generationHost: () => host,
      getContext: () => ({ ...DEFAULT_AGENT_SETTINGS, connection: 'mcp', projectScope: scope }),
    });
    const lookup = (args: object) => relay.call('tools/call', { name: 'job_status', arguments: args });
    expect(await lookup({ jobId })).toMatchObject({ result: { structuredContent: { job: { id: jobId } } } });
    const list = JSON.stringify(await lookup({}));
    expect(list).toContain(jobId);
    expect(list).not.toContain(copy.jobId);
    const hidden = await lookup({ jobId, waitSeconds: 1 });
    expect(hidden).toMatchObject({ result: { isError: true } });
    expect(JSON.stringify(hidden)).not.toContain('output.png');
    expect(await lookup({ jobId, waitSeconds: 1 })).toEqual(hidden);
    expect(wait).toHaveBeenCalledTimes(1);
  });

  test('등록 검사·종류 read·범위 workspace·확인 없음, job_cancel만 읽기 전용 표시 끔', () => {
    for (const d of [JOB_STATUS_DEF, JOB_CANCEL_DEF]) {
      expect(() => validateActionDef(d as any)).not.toThrow();
      expect({ kind: d.kind, scope: d.scope, humanConfirm: d.humanConfirm, recovery: d.recovery }).toEqual({
        kind: 'read',
        scope: 'workspace',
        humanConfirm: false,
        recovery: 'none-needed',
      });
    }
    expect(annotationsForDef(JOB_STATUS_DEF as any)).toEqual(annotationsForKind('read'));
    expect(annotationsForDef(JOB_CANCEL_DEF as any)).toEqual({ ...annotationsForKind('read'), readOnlyHint: false });
    expect((JOB_STATUS_DEF.inputSchema as any).properties.waitSeconds).toMatchObject({ type: 'integer', minimum: 0, maximum: 30 });
    expect((JOB_CANCEL_DEF.inputSchema as any).required).toEqual(['jobId']);
  });

  test('입력 오류: waitSeconds 범위·정수, jobId 없이 waitSeconds(0 이어도), 빈 jobId, 모르는 칸, job_cancel의 jobId 필수', () => {
    for (const bad of [{ jobId: 'j', waitSeconds: 31 }, { jobId: 'j', waitSeconds: -1 }, { jobId: 'j', waitSeconds: 1.5 }, { waitSeconds: 0 }, { jobId: '' }, { x: 1 }]) {
      expect(() => parseJobStatus(bad)).toThrow(ActionInputError);
    }
    expect(parseJobStatus({})).toEqual({ jobId: undefined, waitSeconds: 0 });
    expect(parseJobStatus({ jobId: 'j', waitSeconds: 30 })).toEqual({ jobId: 'j', waitSeconds: 30 });
    expect(() => parseJobCancel({})).toThrow(ActionInputError);
    expect(parseJobCancel({ jobId: 'j' })).toEqual({ jobId: 'j' });
  });

  test('모든 권한 모드에서 실행된다(계획 포함 — 미리보기가 아님)', async () => {
    const job = startOk();
    for (const mode of ['plan', 'confirm', 'edit-auto', 'auto'] as const) {
      const r = await call('job_status', { jobId: job.jobId }, mode);
      expect({ mode, err: r.isError ?? false }).toEqual({ mode, err: false });
      expect(data(r).job).toMatchObject({ id: job.jobId, status: 'running' });
      const c = await call('job_cancel', { jobId: 'job_none' }, mode);
      expect(c.content[0].text).toContain('찾지 못했습니다');
    }
  });

  test('job_status — 목록(jobId 없음)·하나·모르는 번호(다시 켜면 사라진다는 안내)·등록부가 없을 때', async () => {
    const job = startOk();
    job.progress(2, 5, 'files');
    const list = data(await call('job_status', {}));
    expect(list.jobs).toHaveLength(1);
    expect(list.jobs[0]).toMatchObject({ id: job.jobId, kind: 'project_create', status: 'running', progress: { done: 2, total: 5, unit: 'files' }, cancelRequested: false });
    const one = data(await call('job_status', { jobId: job.jobId }));
    expect(one).toMatchObject({ waited: 0, timedOut: false });
    expect(one.note).toContain('아직 복사 중');
    const unknown = await call('job_status', { jobId: 'job_gone' });
    expect(unknown.isError).toBe(true);
    const none = await call('job_status', {}, 'plan', ctxOf({}));
    expect(none.content[0].text).toBe(JOBS_UNAVAILABLE);
  });

  test('job_status — waitSeconds로 기다리다 끝나면 끝난 기록(timedOut false), 결과·사유를 싣는다', async () => {
    const job = startOk();
    setTimeout(() => job.finish('done', { result: { created: { name: 'A 복사본', folder: '' } } }), 5);
    const r = data(await call('job_status', { jobId: job.jobId, waitSeconds: 5 }));
    expect(r.timedOut).toBe(false);
    expect(r.job).toMatchObject({ status: 'done', result: { created: { name: 'A 복사본' } } });
    expect(r.job.finishedAt).toBeDefined();
    expect(r.note).toContain('사본을 만들었습니다');
    const f = startOk();
    f.finish('failed', { error: '디스크 가득' });
    const fr = data(await call('job_status', { jobId: f.jobId, waitSeconds: 5 }));
    expect(fr).toMatchObject({ waited: 0, job: { status: 'failed', error: '디스크 가득' } });
    expect(fr.note).toContain('남긴 것 없음');
  });

  test('job_status — 기다림은 그 호출의 취소 신호로 끊긴다', async () => {
    const job = startOk();
    const ctl = new AbortController();
    const p = call('job_status', { jobId: job.jobId, waitSeconds: 30 }, 'plan', ctxOf({ jobs: agentJobsPort }, ctl.signal));
    setTimeout(() => ctl.abort(), 5);
    const r = data(await p);
    expect(r).toMatchObject({ timedOut: false, job: { status: 'running' } });
  });

  test('job_cancel — 진행 중이면 중단 표시(cancelRequested true, job_status로 확인 안내), 끝났으면 false와 기록', async () => {
    const job = startOk();
    const r = data(await call('job_cancel', { jobId: job.jobId }, 'plan'));
    expect(r).toMatchObject({ cancelRequested: true, job: { status: 'running', cancelRequested: true } });
    expect(r.note).toBe(JOB_CANCEL_REQUESTED_NOTE);
    expect(job.shouldCancel()).toBe(true);
    job.finish('cancelled', { error: '중단 요청으로 그만두었습니다' });
    const again = data(await call('job_cancel', { jobId: job.jobId }, 'auto'));
    expect(again).toMatchObject({ cancelRequested: false, job: { status: 'cancelled', error: '중단 요청으로 그만두었습니다' } });
    expect(again.note).toBe(JOB_CANCEL_ALREADY_NOTE);
  });

  test('생성 작업 — nextCheckSeconds 경계(초기 90초·2분 이하 직행·60%·100%·비진행 상태 미포함)와 긴 생성 안내 분기', async () => {
    expect(recommendedNextCheckSeconds(null, 100, 100)).toBe(JOB_CHECK_INITIAL_SECONDS);
    expect(recommendedNextCheckSeconds(90, 5, 10)).toBe(90);
    expect(recommendedNextCheckSeconds(5, 1, 10)).toBe(10);
    // 80분 생성(100장): 초반 2% 완료(남은 4710초) → 60% 지점(약 46.5분), 60% 도달(남은 1920초) → 100% 완료(1920초)
    expect(recommendedNextCheckSeconds(4710, 98, 100)).toBe(2788);
    expect(recommendedNextCheckSeconds(1920, 40, 100)).toBe(1920);

    let phase: 'queued' | 'running' | 'paused' | 'finished' = 'running';
    let etaSeconds: number | null = null;
    let remaining = 100;
    const started = startAgentJob('queue_edit', {
      exclusive: false,
      generation: (offset) => ({
        project: 'P1',
        phase,
        remaining,
        failed: 0,
        skipped: 0,
        cancelled: 0,
        etaSeconds: offset === undefined ? null : etaSeconds,
        ...(offset === undefined ? {} : { files: [] }),
      }),
    });
    if (!started.ok) throw new Error('생성 작업 등록 실패');
    started.job.progress(0, 100, 'images');
    const ctx = ctxOf({ jobs: agentJobsPort, getSession: () => ({ name: 'P1' } as any) });

    // 목록 조회에는 nextCheckSeconds를 싣지 않는다
    const listed = data(await call('job_status', {}, 'plan', ctx));
    expect(listed.jobs[0].generation.nextCheckSeconds).toBeUndefined();

    // 표본 부족(긴 생성 취급): 90초 권장 + 반복 대기 금지 안내
    const initial = data(await call('job_status', { jobId: started.job.jobId }, 'plan', ctx));
    expect(initial.job.generation.nextCheckSeconds).toBe(JOB_CHECK_INITIAL_SECONDS);
    expect(initial.note).toContain('nextCheckSeconds');

    // 짧은 생성(30초 이하): 짧은 대기 안내
    etaSeconds = 20;
    remaining = 1;
    started.job.progress(99, 100, 'images');
    const shortRes = data(await call('job_status', { jobId: started.job.jobId }, 'plan', ctx));
    expect(shortRes.job.generation.nextCheckSeconds).toBe(20);
    expect(shortRes.note).toContain('waitSeconds 최대 30초');

    // queued·paused·finished 상태에는 nextCheckSeconds를 싣지 않는다
    for (const st of ['queued', 'paused'] as const) {
      phase = st;
      const r = data(await call('job_status', { jobId: started.job.jobId }, 'plan', ctx));
      expect(r.job.generation.nextCheckSeconds).toBeUndefined();
    }
    phase = 'finished';
    remaining = 0;
    started.job.finish('done');
    const doneRes = data(await call('job_status', { jobId: started.job.jobId }, 'plan', ctx));
    expect(doneRes.job.generation.nextCheckSeconds).toBeUndefined();
  });

  test('생성 작업 — 프로젝트 열람 범위(all·folder·project) 판정과 범위 밖 존재 비노출', async () => {
    const mkGen = (project: string) => {
      const s = startAgentJob('queue_edit', {
        exclusive: false,
        generation: () => ({
          project,
          phase: 'running',
          remaining: 5,
          failed: 0,
          skipped: 0,
          cancelled: 0,
          etaSeconds: 600,
        }),
      });
      if (!s.ok) throw new Error('등록 실패');
      s.job.progress(0, 5, 'images');
      return s.job.jobId;
    };
    const jobSameFolder = mkGen('P_same');
    const jobOtherFolder = mkGen('P_other');
    const snap = {
      current: 'P_open',
      names: ['P_open', 'P_same', 'P_other'],
      folderOf: { P_open: 'work/sub', P_same: 'work', P_other: 'secret' },
      folders: [{ path: 'work', color: null }, { path: 'work/sub', color: null }, { path: 'secret', color: null }],
      favorites: [],
      sceneTemplates: [],
      hidden: [],
      recent: [],
    };
    const scopedCtx = (level?: 'all' | 'folder' | 'project') =>
      ctxOf({
        jobs: agentJobsPort,
        getSession: () => ({ name: 'P_open' } as any),
        projectList: () => snap as any,
        ...(level ? { projectScopeLevel: () => level } : {}),
      });

    // all: 다른 프로젝트 작업도 조회 허용 + 검수 전 project_open 안내
    const allRes = data(await call('job_status', { jobId: jobOtherFolder }, 'plan', scopedCtx('all')));
    expect(allRes.job.generation.project).toBe('P_other');
    expect(allRes.note).toContain('project_open');
    expect(allRes.note).toContain('P_other');

    // folder: 같은 최상위 폴더 작업만 조회 허용, 다른 폴더 작업은 존재 비노출(job_status·job_cancel 공통)
    const folderAllowed = data(await call('job_status', { jobId: jobSameFolder }, 'plan', scopedCtx('folder')));
    expect(folderAllowed.job.generation.project).toBe('P_same');
    const folderHidden = await call('job_status', { jobId: jobOtherFolder }, 'plan', scopedCtx('folder'));
    expect(folderHidden.isError).toBe(true);
    expect(folderHidden.content[0].text).toContain('찾지 못했습니다');
    expect(folderHidden.content[0].text).not.toContain('P_other');
    const folderCancelHidden = await call('job_cancel', { jobId: jobOtherFolder }, 'plan', scopedCtx('folder'));
    expect(folderCancelHidden.content[0].text).toContain('찾지 못했습니다');
    const folderList = data(await call('job_status', {}, 'plan', scopedCtx('folder')));
    expect(folderList.jobs.map((j: any) => j.id)).toEqual([jobSameFolder]);

    // project: 열린 프로젝트 외 모든 생성 작업 존재 비노출
    const projHidden = await call('job_status', { jobId: jobSameFolder }, 'plan', scopedCtx('project'));
    expect(projHidden.isError).toBe(true);
    expect(projHidden.content[0].text).toContain('찾지 못했습니다');
    expect(projHidden.content[0].text).not.toContain('P_same');

    // 대기 중 전체에서 같은 폴더로 좁히면 이전에 보였던 작업도 숨긴다.
    const pending = scopedCtx('all');
    pending.deps.readProjectScope = async () => 'folder';
    pending.deps.jobs = {
      ...agentJobsPort,
      wait: async id => ({ record: agentJobsPort.get(id), waitedMs: 1, timedOut: true }),
    };
    const after = await call('job_status', { jobId: jobOtherFolder, waitSeconds: 1 }, 'plan', pending);
    expect(after).toEqual(folderHidden);
  });
});
