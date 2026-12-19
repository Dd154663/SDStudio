// AI 에이전트 덩어리 1 묶음 3 파트 3-6 — 긴 작업(한 번의 도구 호출 시간을 넘는 일) 읽기·중단 도구 둘: job_status·job_cancel. 순수 TypeScript.
//
// · 이미지 포함 복제와 생성 예약은 작업 번호를 답한다. job_status는 둘 다 조회하고 job_cancel은 복제만 중단한다.
// · 등록부(작업 기록·중단 표시·기다리기)는 상태를 가지므로 이 폴더 밖 models/agentJobsApp.ts 에 있다. 이 파일은 deps.jobs(AgentJobsPort)로만
//   읽고, 입력 검증·결과 모양·문구만 맡는다. 앱을 끄면 기록이 사라진다(파일에 쓰지 않음).
// · 둘 다 종류 read + 범위 workspace — 관문이 권한 모드와 무관하게 통과시킨다(계획 모드 포함). 멈추는 쪽은 조심스러운 쪽이라
//   job_cancel 도 모든 모드에서 연다. job_cancel 은 작업을 멈추게 하는 부수효과가 있어 MCP 표시는 읽기 전용만 끈다(project_open 과 같은 방식).
// · 기다림 상한 30초: 옛 데스크톱 확장의 중계기는 한 호출을 40초에 끊는다(assets/agent/mcpb-relay.js) — 그 안쪽에 10초 여유. 새 중계기 55초·
//   main 전달 50초(src/shared/agentPreview.ts)보다도 짧다. 상한을 늘리면 옛 확장에서 기다리는 도중 호출이 끊긴다.

import { ActionInputError, readArgs } from './agentActions';
import type { ActionContext, ActionDef } from './agentActions';
import type { AgentToolResult } from './agentEndpoint';
import { toolError } from './agentEndpoint';
import { okResult } from './agentReadShared';
import {
  JOB_CANCEL_DESCRIPTION,
  JOB_ID_MAX_LENGTH,
  JOB_STATUS_DESCRIPTION,
  JOB_WAIT_MAX_SECONDS,
} from './agentToolDefs';
import type { AgentReadDeps } from './agentReadTools';
import { DEEP_DUPLICATE_JOB_KIND, deepDuplicateJobNote } from './agentProjectDeepCopy';
import { generationProjectFilter } from './agentProjectScope';
import { AGENT_JOBS_FINISHED_MAX, GENERATION_JOB_PREFIX } from '../../../shared/agentPreview';

// ── 등록부와 주고받는 모양(앱 쪽 models/agentJobsApp.ts 가 채운다) ──

export type AgentJobStatus = 'running' | 'done' | 'failed' | 'cancelled';

export interface AgentJobProgress {
  done: number;
  total: number;
  /** 세는 단위(예: 'files') */
  unit: string;
}

/** 작업 기록 하나(등록부가 돌려주는 사본 — 고쳐도 등록부에 번지지 않는다) */
export interface AgentJobRecord {
  /** 파일 목록은 상세 조회에서만 필요한 쪽을 읽는다. */
  generation?: (offset?: number) => {
    project: string;
    phase: 'queued' | 'running' | 'paused' | 'finished';
    pauseReason?: 'stopped' | 'limit' | 'scope' | 'failure';
    remaining: number;
    failed: number;
    skipped: number;
    cancelled: number;
    etaSeconds: number | null;
    files?: { scene: string; type: string; name: string }[];
    nextOffset?: number;
  };
  jobId: string;
  /** 작업 종류(시작한 도구 이름 — 예: project_create) */
  kind: string;
  status: AgentJobStatus;
  /** 시작 시각(ms) */
  startedAt: number;
  /** 끝난 시각(ms) — 진행 중이면 없음 */
  finishedAt?: number;
  progress?: AgentJobProgress;
  /** 끝난 뒤의 결과(종류마다 모양이 다름 — 사용자 데이터인 이름이 들어 있을 수 있음) */
  result?: Record<string, unknown>;
  /** 실패·중단의 사유 */
  error?: string;
  /** 중단이 요청됐는가(진행 중일 때만 뜻이 있음) */
  cancelRequested: boolean;
}

export interface AgentJobWaitResult {
  /** 기다린 뒤의 기록(없는 번호면 undefined) */
  record: AgentJobRecord | undefined;
  /** 실제로 기다린 시간(ms) */
  waitedMs: number;
  /** 정한 시간이 지나서 돌아왔는가(끝나서·취소돼서 돌아왔으면 false) */
  timedOut: boolean;
}

export type AgentJobCancelAnswer =
  | { found: false }
  | { found: true; cancelRequested: boolean; record: AgentJobRecord };

export interface AgentJobsPort {
  /** 기록 하나(없으면 undefined) */
  get(jobId: string): AgentJobRecord | undefined;
  /** 기록 목록 — 진행 중 먼저, 그다음 최근에 시작한 순 */
  list(): readonly AgentJobRecord[];
  /** 그 작업이 끝나거나 timeoutMs 가 지나거나 signal 이 abort 될 때까지 기다린다(이미 끝났으면 바로) */
  wait(jobId: string, timeoutMs: number, signal?: AbortSignal): Promise<AgentJobWaitResult>;
  /** 중단 요청 — 진행 중이면 등록부의 중단 표시만 세운다(작업 쪽이 파일과 파일 사이에서 읽는다). 이미 끝났으면 아무것도 하지 않는다. */
  requestCancel(jobId: string): AgentJobCancelAnswer;
}

// ── 문구 ──

export const JOBS_UNAVAILABLE =
  '이 창에서는 긴 작업을 읽을 수 없어 실행하지 않았습니다. SDStudio의 문제일 수 있으니 사용자에게 알려 주세요.';

const JOB_HISTORY_NOTE = `창을 닫거나 앱을 다시 켜면 기록이 사라지며 창마다 완료 기록은 최근 ${AGENT_JOBS_FINISHED_MAX}건만 남습니다.`;

export function jobUnknownText(jobId: string): string {
  const hint = jobId.startsWith(GENERATION_JOB_PREFIX)
    ? '열람 범위 변경이나 기록 만료일 수 있습니다. 재예약하지 말고 job_status 목록과 생성 큐·저장 결과를 확인하세요.'
    : '번호를 확인하고 작업을 시작한 창에서 job_status 목록을 확인하세요.';
  return `작업 번호 「${jobId}」를 찾지 못했습니다. ${hint} ${JOB_HISTORY_NOTE}`;
}

export const JOB_CANCEL_REQUESTED_NOTE =
  '중단을 요청했습니다. 작업은 파일과 파일 사이에서 멈추고, 이번에 만든 것을 되감습니다. 실제로 멈췄는지는 job_status로 확인하세요(status가 cancelled가 될 때까지, 중단 직전에 끝났으면 done).';
export const JOB_CANCEL_ALREADY_NOTE = '이미 끝난 작업이라 아무것도 하지 않았습니다. 아래 기록이 그 결과입니다.';
export const JOB_LIST_NOTE = `이 창에서 시작한 긴 작업입니다(진행 중 먼저, 그다음 최근 순). ${JOB_HISTORY_NOTE}`;
export const JOB_RUNNING_NOTE =
  '아직 진행 중입니다. 잠시 뒤 job_status를 다시 부르세요(waitSeconds 최대 30초로 기다릴 수 있음).';

/** 속도 표본이 아직 없을 때 권장 재조회 초(1분 30초) */
export const JOB_CHECK_INITIAL_SECONDS = 90;
/** 중간 확인(60%) 없이 완료 시점으로 바로 안내하는 남은 시간 상한(초) */
export const JOB_CHECK_DIRECT_MAX_SECONDS = 120;

/**
 * 진행 중 생성 작업의 다음 확인 권장 시간(초).
 * 초기 표본 없음 = 90초, 2분 이하 = 완료 시점 직행, 2분 초과 = 진행률 55% 미만이면 약 60% 지점·55% 이상이면 100% 완료 시점.
 */
export function recommendedNextCheckSeconds(
  etaSeconds: number | null,
  remaining: number,
  total: number | undefined,
): number {
  if (etaSeconds === null || !Number.isFinite(etaSeconds)) return JOB_CHECK_INITIAL_SECONDS;
  const eta = Math.max(0, Math.round(etaSeconds));
  if (eta <= JOB_CHECK_DIRECT_MAX_SECONDS) return Math.max(10, eta);
  const ratio = total && total > 0 ? Math.max(0, Math.min(1, (total - remaining) / total)) : 0;
  if (ratio < 0.55) {
    const fraction = (0.6 - ratio) / (1 - ratio);
    return Math.max(30, Math.round(eta * fraction));
  }
  return Math.max(30, eta);
}

type GenerationView = ReturnType<NonNullable<AgentJobRecord['generation']>> & { nextCheckSeconds?: number };

/** 종류별 안내(모르는 종류는 일반 문구) */
function kindNote(rec: Pick<AgentJobRecord, 'kind' | 'status'>, generation: GenerationView | undefined, ctx: ActionContext<AgentReadDeps>): string {
  if (generation) {
    const openHint = ctx.hostGeneration
      ? ' 생성 창에서 조회했습니다. 이미지 검수는 해당 프로젝트가 열린 창에서 진행하세요.'
      : ctx.deps.getSession()?.name !== generation.project
        ? ` 현재 열린 프로젝트가 아니므로 이미지 검수 전에 project_open으로 「${generation.project}」을 여세요.`
        : '';
    if (rec.status !== 'running') {
      return `생성 추적 종료. 저장된 파일은 files, 다음 쪽은 nextOffset을 offset에 넣어 확인하세요.${openHint}`;
    }
    if (generation.phase === 'paused') {
      return `생성이 멈췄으며 예약은 남아 있습니다. 자동으로 다시 시작하지 마세요.${openHint}`;
    }
    if (generation.phase === 'queued') {
      return `예약 대기 중입니다. 생성은 아직 시작되지 않았습니다.${openHint}`;
    }
    const next = generation.nextCheckSeconds;
    if (generation.etaSeconds !== null && generation.etaSeconds <= JOB_WAIT_MAX_SECONDS) {
      return `생성 중입니다. 잠시 기다리거나(waitSeconds 최대 ${JOB_WAIT_MAX_SECONDS}초) 약 ${next ?? generation.etaSeconds}초 뒤 다시 확인하세요.${openHint}`;
    }
    const waitGuide =
      next !== undefined ? `약 ${next}초(nextCheckSeconds) 뒤 다시 조회하세요.` : '잠시 뒤 다시 조회하세요.';
    return `생성 중입니다. waitSeconds로 반복 대기하지 말고 호스트의 예약이나 대기 기능으로 ${waitGuide} 예약 기능이 없으면 사용자에게 작업 번호와 예상 시간을 알리고 마치세요.${openHint}`;
  }
  if (rec.kind === DEEP_DUPLICATE_JOB_KIND) return deepDuplicateJobNote(rec.status);
  if (rec.status === 'running') return JOB_RUNNING_NOTE;
  if (rec.status === 'done') return '끝났습니다.';
  if (rec.status === 'cancelled') return '중단했습니다.';
  return '실패했습니다.';
}

/** 결과에 싣는 기록 모양(시각은 ISO 글자, 진행 중이면 지난 초) */
export function jobView(rec: AgentJobRecord, now: number = Date.now(), offset?: number) {
  const rawGen = rec.generation?.(offset);
  const generation: GenerationView | undefined =
    rawGen && offset !== undefined && rawGen.phase === 'running'
      ? {
          ...rawGen,
          nextCheckSeconds: recommendedNextCheckSeconds(rawGen.etaSeconds, rawGen.remaining, rec.progress?.total),
        }
      : rawGen;
  return {
    id: rec.jobId,
    kind: rec.kind,
    status: rec.status,
    startedAt: new Date(rec.startedAt).toISOString(),
    ...(rec.finishedAt !== undefined ? { finishedAt: new Date(rec.finishedAt).toISOString() } : {}),
    elapsedSeconds: Math.max(0, Math.round(((rec.finishedAt ?? now) - rec.startedAt) / 1000)),
    ...(rec.progress ? { progress: { ...rec.progress } } : {}),
    ...(generation ? { generation } : {}),
    ...(rec.status === 'running' ? { cancelRequested: rec.cancelRequested } : {}),
    ...(rec.result !== undefined ? { result: rec.result } : {}),
    ...(rec.error !== undefined ? { error: rec.error } : {}),
  };
}

// ── job_status ──

export interface JobStatusInput {
  offset?: number;
  jobId: string | undefined;
  /** 기다릴 초(0 = 바로 답함) */
  waitSeconds: number;
}

function parseJobId(obj: Record<string, unknown>, required: boolean): string | undefined {
  const v = obj.jobId;
  if (v === undefined) {
    if (required) throw new ActionInputError('jobId가 필요합니다(작업을 시작한 도구의 결과에 있는 job.id 그대로).');
    return undefined;
  }
  if (typeof v !== 'string' || v.length === 0 || v.length > JOB_ID_MAX_LENGTH) {
    throw new ActionInputError(`jobId는 1~${JOB_ID_MAX_LENGTH}자의 문자열이어야 합니다(작업을 시작한 도구의 결과에 있는 job.id 그대로).`);
  }
  return v;
}

export function parseJobStatus(args: unknown): JobStatusInput {
  const obj = readArgs(args, ['jobId', 'waitSeconds', 'offset']);
  const jobId = parseJobId(obj, false);
  const w = obj.waitSeconds;
  if (w !== undefined) {
    if (jobId === undefined) {
      throw new ActionInputError('waitSeconds는 jobId와 함께만 씁니다(목록은 기다리지 않고 바로 답합니다).');
    }
    if (typeof w !== 'number' || !Number.isInteger(w) || w < 0 || w > JOB_WAIT_MAX_SECONDS) {
      throw new ActionInputError(`waitSeconds는 0~${JOB_WAIT_MAX_SECONDS} 사이의 정수여야 합니다.`);
    }
  }
  const offset = obj.offset;
  if (offset !== undefined && (!jobId || typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 0)) {
    throw new ActionInputError('offset은 jobId와 함께 0 이상의 정수로 지정하세요.');
  }
  return { jobId, waitSeconds: typeof w === 'number' ? w : 0, ...(typeof offset === 'number' ? { offset } : {}) };
}

async function jobStatusRun(input: JobStatusInput, ctx: ActionContext<AgentReadDeps>): Promise<AgentToolResult> {
  const jobs = ctx.deps.jobs;
  if (!jobs) return toolError(JOBS_UNAVAILABLE);
  const visible = generationProjectFilter(ctx.deps);
  const remote = ctx.hostGeneration;
  if (remote) {
    const latest = await ctx.deps.readProjectScope?.().catch(() => undefined);
    const allowed = latest ? generationProjectFilter(ctx.deps, latest) : () => false;
    const hostJobs = (remote.jobs as ReturnType<typeof jobView>[]).filter(j =>
      j.generation && visible(j.generation.project) && allowed(j.generation.project));
    if (input.jobId !== undefined) {
      const job = hostJobs.find(j => j.id === input.jobId);
      if (!job) return toolError(jobUnknownText(input.jobId));
      return okResult({
        job, waited: remote.waited, timedOut: remote.timedOut,
        note: kindNote(job, job.generation, ctx),
      }).result;
    }
    const local = jobs.list().filter(r => !r.generation).map(r => jobView(r));
    const combined = local.concat(hostJobs).sort((a, b) =>
      Number(b.status === 'running') - Number(a.status === 'running') || b.startedAt.localeCompare(a.startedAt));
    return okResult({ jobs: combined, note: `이 창의 복제 작업과 생성 창의 예약입니다. ${JOB_HISTORY_NOTE}` }).result;
  }
  if (input.jobId === undefined) {
    const list = jobs.list().filter(r => !r.generation || visible(r.generation().project));
    return okResult({ jobs: list.map((r) => jobView(r)), note: JOB_LIST_NOTE }).result;
  }
  const first = jobs.get(input.jobId);
  if (!first || (first.generation && !visible(first.generation().project))) return toolError(jobUnknownText(input.jobId));
  let record: AgentJobRecord | undefined = first;
  let waitedMs = 0;
  let timedOut = false;
  if (first.status === 'running' && input.waitSeconds > 0 && (!first.generation || first.generation().phase === 'running')) {
    // 기다림은 이 호출 안의 일이라 호출의 취소(ctx.signal — 호출한 쪽이 포기함)로 끊는다
    const w = await jobs.wait(input.jobId, input.waitSeconds * 1000, ctx.signal);
    record = w.record;
    if (!record) return toolError(jobUnknownText(input.jobId));
    if (record.generation) {
      const { deps } = ctx;
      const latest = await deps.readProjectScope?.().catch(() => undefined);
      const project = record.generation().project;
      // 요청 당시 범위와 현재 범위를 모두 만족해야 한다. 폴더·열린 프로젝트도 다시 읽는다.
      if (!generationProjectFilter(deps)(project) ||
          (deps.readProjectScope && (!latest || !generationProjectFilter(deps, latest)(project)))) {
        return toolError(jobUnknownText(input.jobId));
      }
    }
    waitedMs = w.waitedMs;
    timedOut = w.timedOut;
  }
  const view = jobView(record, Date.now(), input.offset ?? 0);
  return okResult({
    job: view,
    waited: Math.round(waitedMs / 100) / 10,
    timedOut,
    note: kindNote(record, view.generation, ctx),
  }).result;
}

export const JOB_STATUS_DEF: ActionDef<JobStatusInput, AgentToolResult, AgentReadDeps> = {
  name: 'job_status',
  title: '긴 작업 상태',
  description: JOB_STATUS_DESCRIPTION,
  kind: 'read',
  scope: 'workspace',
  inputSchema: {
    type: 'object',
    properties: {
      jobId: {
        type: 'string',
        minLength: 1,
        maxLength: JOB_ID_MAX_LENGTH,
      },
      waitSeconds: {
        type: 'integer',
        minimum: 0,
        maximum: JOB_WAIT_MAX_SECONDS,
      },
      offset: { type: 'integer', minimum: 0 },
    },
    additionalProperties: false,
  },
  parse: parseJobStatus,
  humanConfirm: false,
  recovery: 'none-needed',
  available: () => true,
  describe: (input) => (input.jobId === undefined ? '긴 작업 목록 읽기' : `긴 작업 「${input.jobId}」 상태 읽기`),
  run: (input, ctx) => jobStatusRun(input, ctx),
};

// ── job_cancel ──

export interface JobCancelInput {
  jobId: string;
}

export function parseJobCancel(args: unknown): JobCancelInput {
  const obj = readArgs(args, ['jobId']);
  return { jobId: parseJobId(obj, true) as string };
}

async function jobCancelRun(input: JobCancelInput, ctx: ActionContext<AgentReadDeps>): Promise<AgentToolResult> {
  const jobs = ctx.deps.jobs;
  if (!jobs) return toolError(JOBS_UNAVAILABLE);
  // 생성은 조회 전용. read 권한인 job_cancel로 큐의 쓰기·정지 권한을 우회하지 않는다.
  const generation = jobs.get(input.jobId)?.generation;
  if (generation) {
    if (!generationProjectFilter(ctx.deps)(generation().project)) return toolError(jobUnknownText(input.jobId));
    return toolError('생성은 queue_run의 stop 또는 queue_edit의 remove를 사용하세요.');
  }
  const answer = jobs.requestCancel(input.jobId);
  if (!answer.found) return toolError(jobUnknownText(input.jobId));
  return okResult({
    cancelRequested: answer.cancelRequested,
    job: jobView(answer.record),
    note: answer.cancelRequested ? JOB_CANCEL_REQUESTED_NOTE : JOB_CANCEL_ALREADY_NOTE,
  }).result;
}

export const JOB_CANCEL_DEF: ActionDef<JobCancelInput, AgentToolResult, AgentReadDeps> = {
  name: 'job_cancel',
  title: '긴 작업 중단',
  description: JOB_CANCEL_DESCRIPTION,
  kind: 'read',
  scope: 'workspace',
  // 데이터를 고치지 않지만 진행 중인 작업을 멈추게 한다 — 읽기 전용 표시만 끈다(나머지는 read 의 값, project_open 과 같은 방식)
  annotations: { readOnlyHint: false },
  inputSchema: {
    type: 'object',
    properties: {
      jobId: {
        type: 'string',
        minLength: 1,
        maxLength: JOB_ID_MAX_LENGTH,
      },
    },
    required: ['jobId'],
    additionalProperties: false,
  },
  parse: parseJobCancel,
  humanConfirm: false,
  recovery: 'none-needed',
  available: () => true,
  describe: (input) => `긴 작업 「${input.jobId}」 중단 요청`,
  run: (input, ctx) => jobCancelRun(input, ctx),
};
