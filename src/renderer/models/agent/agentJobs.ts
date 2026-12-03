// AI 에이전트 덩어리 1 묶음 3 파트 3-6 — 긴 작업(한 번의 도구 호출 시간을 넘는 일) 읽기·중단 도구 둘: job_status·job_cancel. 순수 TypeScript.
//
// · 긴 작업의 흐름: 시작하는 도구(지금은 project_duplicate 의 includeImages: true)가 바로 작업 번호를 답한다 → 호스트 모델이 job_status 를
//   끝날 때까지 되풀이해 부른다(waitSeconds 로 한 번에 최대 30초 기다림) → 필요하면 job_cancel.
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
  jobId: string;
  /** 작업 종류(시작한 도구 이름 — 예: project_duplicate) */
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
  '이 창에서는 긴 작업을 읽을 수 없어 실행하지 않았습니다. SDStudio 의 문제일 수 있으니 사용자에게 알려 주세요.';

export function jobUnknownText(jobId: string): string {
  return `작업 번호 「${jobId}」 를 찾지 못했습니다 — 번호를 그대로 넣었는지 확인하세요. SDStudio 를 다시 켜면 작업 기록이 사라지고(파일에 남기지 않음), 끝난 작업은 최근 20건만 남습니다. jobId 를 빼고 job_status 를 부르면 남아 있는 작업 목록을 봅니다.`;
}

export const JOB_CANCEL_REQUESTED_NOTE =
  '중단을 요청했습니다 — 작업은 파일과 파일 사이에서 멈추고, 이번에 만든 것을 되감습니다. 실제로 멈췄는지는 job_status 로 확인하세요(status 가 cancelled 가 될 때까지 — 중단 직전에 끝났으면 done).';
export const JOB_CANCEL_ALREADY_NOTE = '이미 끝난 작업이라 아무것도 하지 않았습니다. 아래 기록이 그 결과입니다.';
export const JOB_LIST_NOTE =
  '이 SDStudio 창에서 시작한 긴 작업 기록입니다(진행 중 먼저, 그다음 최근 순). 앱을 다시 켜면 사라지고, 끝난 작업은 최근 20건만 남습니다.';
export const JOB_RUNNING_NOTE =
  '아직 진행 중입니다 — 잠시 뒤 job_status 를 다시 부르세요(waitSeconds 최대 30초로 기다릴 수 있음).';

/** 종류별 안내(모르는 종류는 일반 문구) */
function kindNote(rec: AgentJobRecord): string {
  if (rec.kind === DEEP_DUPLICATE_JOB_KIND) return deepDuplicateJobNote(rec.status);
  if (rec.status === 'running') return JOB_RUNNING_NOTE;
  if (rec.status === 'done') return '끝났습니다.';
  if (rec.status === 'cancelled') return '중단했습니다.';
  return '실패했습니다.';
}

/** 결과에 싣는 기록 모양(시각은 ISO 글자, 진행 중이면 지난 초) */
export function jobView(rec: AgentJobRecord, now: number = Date.now()) {
  return {
    id: rec.jobId,
    kind: rec.kind,
    status: rec.status,
    startedAt: new Date(rec.startedAt).toISOString(),
    ...(rec.finishedAt !== undefined ? { finishedAt: new Date(rec.finishedAt).toISOString() } : {}),
    elapsedSeconds: Math.max(0, Math.round(((rec.finishedAt ?? now) - rec.startedAt) / 1000)),
    ...(rec.progress ? { progress: { ...rec.progress } } : {}),
    ...(rec.status === 'running' ? { cancelRequested: rec.cancelRequested } : {}),
    ...(rec.result !== undefined ? { result: rec.result } : {}),
    ...(rec.error !== undefined ? { error: rec.error } : {}),
  };
}

// ── job_status ──

export interface JobStatusInput {
  jobId: string | undefined;
  /** 기다릴 초(0 = 바로 답함) */
  waitSeconds: number;
}

function parseJobId(obj: Record<string, unknown>, required: boolean): string | undefined {
  const v = obj.jobId;
  if (v === undefined) {
    if (required) throw new ActionInputError('jobId 가 필요합니다(작업을 시작한 도구의 결과에 있는 job.id 그대로).');
    return undefined;
  }
  if (typeof v !== 'string' || v.length === 0 || v.length > JOB_ID_MAX_LENGTH) {
    throw new ActionInputError(`jobId 는 1~${JOB_ID_MAX_LENGTH}자의 문자열이어야 합니다(작업을 시작한 도구의 결과에 있는 job.id 그대로).`);
  }
  return v;
}

export function parseJobStatus(args: unknown): JobStatusInput {
  const obj = readArgs(args, ['jobId', 'waitSeconds']);
  const jobId = parseJobId(obj, false);
  const w = obj.waitSeconds;
  if (w !== undefined) {
    if (jobId === undefined) {
      throw new ActionInputError('waitSeconds 는 jobId 와 함께만 씁니다(목록은 기다리지 않고 바로 답합니다).');
    }
    if (typeof w !== 'number' || !Number.isInteger(w) || w < 0 || w > JOB_WAIT_MAX_SECONDS) {
      throw new ActionInputError(`waitSeconds 는 0~${JOB_WAIT_MAX_SECONDS} 사이의 정수여야 합니다.`);
    }
  }
  return { jobId, waitSeconds: typeof w === 'number' ? w : 0 };
}

async function jobStatusRun(input: JobStatusInput, ctx: ActionContext<AgentReadDeps>): Promise<AgentToolResult> {
  const jobs = ctx.deps.jobs;
  if (!jobs) return toolError(JOBS_UNAVAILABLE);
  if (input.jobId === undefined) {
    const list = jobs.list();
    return okResult({ jobs: list.map((r) => jobView(r)), note: JOB_LIST_NOTE }).result;
  }
  const first = jobs.get(input.jobId);
  if (!first) return toolError(jobUnknownText(input.jobId));
  let record: AgentJobRecord | undefined = first;
  let waitedMs = 0;
  let timedOut = false;
  if (first.status === 'running' && input.waitSeconds > 0) {
    // 기다림은 이 호출 안의 일이라 호출의 취소(ctx.signal — 호출한 쪽이 포기함)로 끊는다
    const w = await jobs.wait(input.jobId, input.waitSeconds * 1000, ctx.signal);
    record = w.record;
    waitedMs = w.waitedMs;
    timedOut = w.timedOut;
  }
  if (!record) return toolError(jobUnknownText(input.jobId));
  return okResult({
    job: jobView(record),
    waited: Math.round(waitedMs / 100) / 10,
    timedOut,
    note: kindNote(record),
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
        description: '작업 번호(작업을 시작한 도구의 결과에 있는 job.id 그대로). 빼면 최근 작업 목록.',
      },
      waitSeconds: {
        type: 'integer',
        minimum: 0,
        maximum: JOB_WAIT_MAX_SECONDS,
        description: `진행 중이면 끝날 때까지 최대 이만큼(초) 기다렸다가 답합니다. 기본 0(바로 답함), 최대 ${JOB_WAIT_MAX_SECONDS}. jobId 와 함께만.`,
      },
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
        description: '중단할 작업 번호(작업을 시작한 도구의 결과에 있는 job.id 그대로).',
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
