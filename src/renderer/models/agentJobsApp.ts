// AI 에이전트 덩어리 1 묶음 3 파트 3-6 — 긴 작업 등록부(메모리만). job_status·job_cancel(models/agent/agentJobs.ts)이 deps.jobs 로 읽고,
// 긴 작업을 시작하는 앱 파일(지금은 models/agentProjectDeepCopyApp.ts)이 기록을 만들고 진행·끝맺음을 적는다.
//
// · 기록은 앱을 끄면 사라진다(파일에 쓰지 않음). 끝난 기록은 최근 AGENT_JOBS_FINISHED_MAX 건만 남기고, 진행 중인 기록은 지우지 않는다.
// · 중단 요청은 등록부의 표시만 세운다 — 작업 쪽이 shouldCancel 로 읽어 스스로 멈춘다(작업을 강제로 끊는 길은 없다).
// · 이 등록부는 도구 호출의 취소 신호(ctx.signal)에 기대지 않는다: 시작한 호출은 작업 번호를 답하자마자 끝나고, 그 뒤에는 그 신호가
//   abort 되지 않는다(agentBridge — 응답 뒤에는 취소를 보내지 않음). 그래서 연결을 끄거나 권한 모드를 내려도 시작된 작업은 이어진다.
//   기다리기(waitAgentJob)만 그 호출의 신호로 끊는다 — 기다림은 job_status 호출 안의 일이라서.
// · 기다리기는 확인 창 대기(agentConfirmApp)와 같은 「타이머 + 취소 신호 + 끝남」 경주 — 어느 쪽으로 끝나든 finally 에서 타이머·리스너를 뗀다.
import { AGENT_JOBS_FINISHED_MAX, GENERATION_JOB_PREFIX } from '../../shared/agentPreview';
import type {
  AgentJobCancelAnswer,
  AgentJobProgress,
  AgentJobRecord,
  AgentJobStatus,
  AgentJobsPort,
  AgentJobWaitResult,
} from './agent/agentJobs';

export { AGENT_JOBS_FINISHED_MAX };

interface JobEntry {
  rec: AgentJobRecord;
  /** 끝나면 부를 함수(기다리는 호출들) */
  listeners: Set<() => void>;
}

const jobs = new Map<string, JobEntry>();
/** 끝난 순서(오래된 것 먼저) — 상한을 넘으면 앞에서 지운다 */
let finishedOrder: string[] = [];
let seq = 0;
let now: () => number = () => Date.now();

const copyRecord = (rec: AgentJobRecord): AgentJobRecord => ({
  ...rec,
  ...(rec.progress ? { progress: { ...rec.progress } } : {}),
  ...(rec.result ? { result: { ...rec.result } } : {}),
});

/** 작업 하나를 다루는 손잡이(시작한 쪽만 쥔다) */
export interface AgentJobHandle {
  readonly jobId: string;
  /** 진행 갱신(끝난 뒤에는 무시) */
  progress(done: number, total: number, unit: string): void;
  /** 중단이 요청됐는가(진행 창의 「중단」과 job_cancel 이 같은 표시를 세운다) */
  shouldCancel(): boolean;
  /** 끝맺음 — 처음 한 번만 적힌다(두 번째부터는 false) */
  finish(status: Exclude<AgentJobStatus, 'running'>, payload?: { result?: Record<string, unknown>; error?: string }): boolean;
  /** 이미 끝났는가 */
  finished(): boolean;
}

export type AgentJobStart = { ok: true; job: AgentJobHandle } | { ok: false; runningJobId: string };

/** 같은 종류의 진행 중 작업(없으면 undefined) */
export function runningAgentJob(kind: string): AgentJobRecord | undefined {
  for (const e of jobs.values()) {
    if (e.rec.kind === kind && e.rec.status === 'running') return copyRecord(e.rec);
  }
  return undefined;
}

/**
 * 작업 기록을 만든다. exclusive(기본 true) = 같은 종류가 진행 중이면 만들지 않고 그 번호를 돌려준다(파일 복사 작업은 동시에 하나).
 * 동기 — 시작하는 쪽은 검사와 같은 동기 구간에서 부른다.
 */
export function startAgentJob(
  kind: string,
  opts: { exclusive?: boolean; progress?: AgentJobProgress; generation?: AgentJobRecord['generation'] } = {},
): AgentJobStart {
  if (opts.exclusive !== false) {
    const running = runningAgentJob(kind);
    if (running) return { ok: false, runningJobId: running.jobId };
  }
  seq += 1;
  // 앱을 다시 켜면 seq 가 처음부터 다시 세어진다 — 옛 번호와 겹쳐 엉뚱한 기록을 읽지 않게 시각을 섞는다
  const jobId = `${opts.generation ? GENERATION_JOB_PREFIX : 'job_'}${now().toString(36)}_${seq}`;
  const entry: JobEntry = {
    rec: {
      jobId,
      kind,
      status: 'running',
      startedAt: now(),
      ...(opts.progress ? { progress: { ...opts.progress } } : {}),
      cancelRequested: false,
      ...(opts.generation ? { generation: opts.generation } : {}),
    },
    listeners: new Set(),
  };
  jobs.set(jobId, entry);
  const handle: AgentJobHandle = {
    jobId,
    progress(done, total, unit) {
      if (entry.rec.status !== 'running') return;
      entry.rec = { ...entry.rec, progress: { done, total, unit } };
    },
    shouldCancel: () => entry.rec.cancelRequested,
    finish(status, payload = {}) {
      if (entry.rec.status !== 'running') return false;
      entry.rec = {
        ...entry.rec,
        status,
        finishedAt: now(),
        ...(payload.result !== undefined ? { result: payload.result } : {}),
        ...(payload.error !== undefined ? { error: payload.error } : {}),
      };
      finishedOrder = finishedOrder.concat([jobId]);
      pruneFinished();
      const waiting = [...entry.listeners];
      entry.listeners.clear();
      for (const fn of waiting) {
        try {
          fn();
        } catch {
          /* 기다리는 쪽의 실패는 끝맺음과 무관 */
        }
      }
      return true;
    },
    finished: () => entry.rec.status !== 'running',
  };
  return { ok: true, job: handle };
}

function pruneFinished(): void {
  while (finishedOrder.length > AGENT_JOBS_FINISHED_MAX) {
    const oldest = finishedOrder[0];
    finishedOrder = finishedOrder.slice(1);
    jobs.delete(oldest);
  }
}

/** 기록 하나(사본) */
export function getAgentJob(jobId: string): AgentJobRecord | undefined {
  const e = jobs.get(jobId);
  return e ? copyRecord(e.rec) : undefined;
}

/** 기록 목록(사본) — 진행 중 먼저, 그다음 최근에 시작한 순 */
export function listAgentJobs(): AgentJobRecord[] {
  const all = [...jobs.values()].map((e) => e.rec);
  const byRecent = (a: AgentJobRecord, b: AgentJobRecord) => b.startedAt - a.startedAt || (a.jobId < b.jobId ? 1 : -1);
  const running = all.filter((r) => r.status === 'running').sort(byRecent);
  const done = all.filter((r) => r.status !== 'running').sort(byRecent);
  return [...running, ...done].map(copyRecord);
}

/** 중단 요청 — 진행 중이면 표시를 세운다(작업 쪽이 shouldCancel 로 읽음). 이미 끝났으면 아무것도 하지 않는다. */
export function requestAgentJobCancel(jobId: string): AgentJobCancelAnswer {
  const e = jobs.get(jobId);
  if (!e) return { found: false };
  if (e.rec.status !== 'running') return { found: true, cancelRequested: false, record: copyRecord(e.rec) };
  if (!e.rec.cancelRequested) e.rec = { ...e.rec, cancelRequested: true };
  return { found: true, cancelRequested: true, record: copyRecord(e.rec) };
}

/** 끝나거나 timeoutMs 가 지나거나 signal 이 abort 될 때까지 기다린다. 없는 번호·이미 끝난 작업은 바로 돌아온다. */
export async function waitAgentJob(jobId: string, timeoutMs: number, signal?: AbortSignal): Promise<AgentJobWaitResult> {
  const e = jobs.get(jobId);
  if (!e) return { record: undefined, waitedMs: 0, timedOut: false };
  if (e.rec.status !== 'running' || signal?.aborted || timeoutMs <= 0) {
    return { record: copyRecord(e.rec), waitedMs: 0, timedOut: e.rec.status === 'running' && !signal?.aborted && timeoutMs <= 0 };
  }
  const started = now();
  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let release: (() => void) | undefined;
  let onAbort: (() => void) | undefined;
  try {
    await new Promise<void>((resolve) => {
      release = resolve;
      e.listeners.add(resolve);
      timer = setTimeout(() => {
        timedOut = true;
        resolve();
      }, timeoutMs);
      onAbort = () => resolve();
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    if (release) e.listeners.delete(release);
    if (onAbort) signal?.removeEventListener('abort', onAbort);
  }
  // 겹치면 끝남이 이긴다(끝난 기록을 보여 주는 쪽이 정확) — 시간 초과는 「아직 진행 중」일 때만
  const after = jobs.get(jobId)?.rec ?? e.rec;
  return {
    record: copyRecord(after),
    waitedMs: Math.max(0, now() - started),
    timedOut: timedOut && after.status === 'running',
  };
}

/** job_status·job_cancel 이 읽는 창(agentRuntime.ts 가 deps.jobs 로 넣는다) */
export const agentJobsPort: AgentJobsPort = {
  get: getAgentJob,
  list: listAgentJobs,
  wait: waitAgentJob,
  requestCancel: requestAgentJobCancel,
};

/** 테스트용 — 등록부를 비우고 시계를 바꾼다(기다리는 호출이 있으면 풀어 준다) */
export function resetAgentJobsForTest(clock?: () => number): void {
  for (const e of jobs.values()) {
    for (const fn of e.listeners) fn();
    e.listeners.clear();
  }
  jobs.clear();
  finishedOrder = [];
  seq = 0;
  now = clock ?? (() => Date.now());
}
