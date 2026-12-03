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
  JOB_STATUS_DEF,
  JOBS_UNAVAILABLE,
  parseJobCancel,
  parseJobStatus,
} from '../agent/agentJobs';
import { ActionInputError, createActionRegistry, validateActionDef } from '../agent/agentActions';
import type { ActionContext } from '../agent/agentActions';
import { annotationsForDef, annotationsForKind, callEndpointAction } from '../agent/agentEndpoint';
import { JOB_WAIT_MAX_SECONDS } from '../agent/agentToolDefs';
import type { AgentReadDeps } from '../agent/agentReadTools';

let clock = 1_000_000;
beforeEach(() => {
  clock = 1_000_000;
  resetAgentJobsForTest(() => clock);
});
afterAll(() => resetAgentJobsForTest());

const startOk = (kind = 'project_duplicate', exclusive?: boolean): AgentJobHandle => {
  const s = startAgentJob(kind, exclusive === undefined ? {} : { exclusive });
  if (!s.ok) throw new Error('시작 실패');
  return s.job;
};

describe('등록부 — 수명', () => {
  test('시작 → 진행 → 끝맺음(처음 한 번만), 돌려주는 기록은 사본', () => {
    const job = startOk();
    expect(getAgentJob(job.jobId)).toMatchObject({ kind: 'project_duplicate', status: 'running', startedAt: clock, cancelRequested: false });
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

  test('같은 종류는 동시에 하나(진행 중 번호를 돌려줌), 다른 종류·exclusive false 는 시작된다, 끝나면 다시 시작 가능', () => {
    const a = startOk();
    expect(startAgentJob('project_duplicate')).toEqual({ ok: false, runningJobId: a.jobId });
    expect(runningAgentJob('project_duplicate')?.jobId).toBe(a.jobId);
    expect(startAgentJob('other').ok).toBe(true);
    expect(startAgentJob('project_duplicate', { exclusive: false }).ok).toBe(true);
    a.finish('cancelled');
    // exclusive false 로 시작한 것이 아직 진행 중이라 여전히 거절
    expect(startAgentJob('project_duplicate').ok).toBe(false);
  });

  test('번호는 겹치지 않는다(시각을 섞음)', () => {
    const a = startOk('k1');
    const b = startOk('k2');
    expect(a.jobId).not.toBe(b.jobId);
    expect(a.jobId).toMatch(/^job_[0-9a-z]+_\d+$/);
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
    expect(AGENT_JOBS_FINISHED_MAX).toBe(20);
    expect(getAgentJob(ids[0])).toBeUndefined();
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

  test('중단 요청 — 진행 중이면 표시를 세움(작업이 shouldCancel 로 읽음), 끝났으면 아무것도 안 함, 모르는 번호', () => {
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

  test('신호가 abort 되면 그만 기다린다(timedOut false), 이미 abort 면 바로', async () => {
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
  test('등록 검사·종류 read·범위 workspace·확인 없음, job_cancel 만 읽기 전용 표시 끔', () => {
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
    expect(JOB_WAIT_MAX_SECONDS).toBe(30);
    expect((JOB_CANCEL_DEF.inputSchema as any).required).toEqual(['jobId']);
  });

  test('입력 오류: waitSeconds 범위·정수, jobId 없이 waitSeconds(0 이어도), 빈 jobId, 모르는 칸, job_cancel 의 jobId 필수', () => {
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
    expect(list.jobs[0]).toMatchObject({ id: job.jobId, kind: 'project_duplicate', status: 'running', progress: { done: 2, total: 5, unit: 'files' }, cancelRequested: false });
    const one = data(await call('job_status', { jobId: job.jobId }));
    expect(one).toMatchObject({ waited: 0, timedOut: false });
    expect(one.note).toContain('아직 복사 중');
    const unknown = await call('job_status', { jobId: 'job_gone' });
    expect(unknown.isError).toBe(true);
    expect(unknown.content[0].text).toContain('다시 켜면');
    const none = await call('job_status', {}, 'plan', ctxOf({}));
    expect(none.content[0].text).toBe(JOBS_UNAVAILABLE);
  });

  test('job_status — waitSeconds 로 기다리다 끝나면 끝난 기록(timedOut false), 결과·사유를 싣는다', async () => {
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

  test('job_cancel — 진행 중이면 중단 표시(cancelRequested true, job_status 로 확인 안내), 끝났으면 false 와 기록', async () => {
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
});
