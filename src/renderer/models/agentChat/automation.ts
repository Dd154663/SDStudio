import { toolError as problem, type AgentToolResult } from '../agent/agentEndpoint';
import type { AgentJobsPort } from '../agent/agentJobs';
import type { AgentReadDeps } from '../agent/agentReadTools';
import type { ToolDef } from './formats/types';
import { automationTools, runBatchTool } from './automationBatch';

type Args = Record<string, unknown>;
export type RunTool = (name: string, args: Args, signal: AbortSignal) => Promise<AgentToolResult>;

export interface AutomationDeps {
  active: () => Promise<boolean>;
  project: () => unknown;
  projectName: () => string | undefined;
  jobs: AgentJobsPort;
  queueDeps?: () => AgentReadDeps;
  generationIssue: () => string | undefined;
  progress: (text: string) => void;
  signal: AbortSignal;
  run: RunTool;
  checkpoint?: (jobId?: string, periodic?: boolean) => Promise<boolean>;
}

export const AUTOMATION_NOTE = '자동화 중입니다. 사용자가 맡긴 목표만 수행하세요. 생성까지 요청받으면 automation_generate로 예약·시작·완료 대기를 한 번에 처리하세요. 이미 시작한 작업은 automation_wait으로 기다리세요. 중지·한도·일부 실패 시 다시 시작하거나 같은 예약을 넣지 말고 결과를 보고하세요. 이미지 검수는 다음 묶음이 있으면 automation_next로 이어가세요. 완료하면 최종 답으로 마치세요.';

export function withAutomationTools(tools: ToolDef[]): ToolDef[] {
  return [...automationTools(tools), {
    name: 'automation_wait',
    description: '모델 호출 없이 jobId 완료 또는 seconds초 경과 중 먼저 오는 때까지 대기. 작업만 지정하면 완료까지. 시간만 지정하면 잠시 쉬기.',
    parameters: { type: 'object', properties: {
      jobId: { type: 'string', minLength: 1 },
      seconds: { type: 'integer', minimum: 1, maximum: 86400 },
    }, additionalProperties: false },
  }];
}

// 시간 만료·작업 종료·절전 복귀는 한 대기만 깨운다. 재호출 여부는 깨어난 뒤 실제 상태로 정한다.
async function sleep(deps: AutomationDeps, jobId: string | undefined, ms: number) {
  const wake = new AbortController();
  const interrupt = () => wake.abort();
  deps.signal.addEventListener('abort', interrupt);
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', interrupt);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    if (jobId) await deps.jobs.wait(jobId, ms, wake.signal);
    else await new Promise<void>(resolve => {
      timer = setTimeout(resolve, ms);
      wake.signal.addEventListener('abort', () => resolve(), { once: true });
    });
  } finally {
    clearTimeout(timer);
    deps.signal.removeEventListener('abort', interrupt);
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', interrupt);
  }
}

export function createAutomation(deps: AutomationDeps) {
  let stopped = '';
  let target = deps.project();
  let opening: string | undefined;
  const checkProject = () => {
    if (target === deps.project() || (opening && opening === deps.projectName())) return true;
    stopped = '프로젝트가 바뀌어 자동화를 멈췄습니다.';
    return false;
  };
  let generationBlocked = false;
  let lastJob: string | undefined;
  let lastGeneration = '';
  const save = async (periodic = false) => {
    if (deps.checkpoint && !(await deps.checkpoint(lastJob, periodic))) {
      stopped = '자동화 진행 상황을 저장하지 못해 후속 작업을 멈췄습니다. 생성 큐를 확인하세요.';
    }
  };
  const batches = runBatchTool();
  const check = async () => {
    checkProject();
    if (!stopped && !deps.signal.aborted && !(await deps.active())) stopped = '자동화 모드가 바뀌어 진행을 멈췄습니다.';
    checkProject();
    return stopped;
  };
  const run: RunTool = async (name, args, signal) => {
    if (!checkProject() || stopped || signal.aborted) return problem(stopped || '중단했습니다.');
    if (name === 'queue_run' && args.op === 'start') await save();
    if (await check() || signal.aborted) return problem(stopped || '중단했습니다.');
    if ((name === 'queue_run' && args.op === 'start') || (name === 'queue_edit' && args.op === 'add')) {
      if (generationBlocked) return problem('중단된 생성을 다시 시작하지 마세요. 남은 작업을 보고하세요.');
      const issue = deps.generationIssue();
      if (issue) return problem(issue);
    }
    // project_open은 화면을 전환한 뒤 이미지 목록 갱신까지 기다린다. 성공 응답과 실제 대상이 일치할 때만 인계한다.
    if (name === 'project_open' && typeof args.name === 'string') opening = args.name;
    let result: AgentToolResult;
    try {
      result = await deps.run(name, args, signal);
      if (opening && !signal.aborted && !result.isError && result.structuredContent?.opened === opening &&
          result.structuredContent.alreadyOpen === false && deps.projectName() === opening) {
        target = deps.project();
        lastJob = undefined;
        lastGeneration = '';
        opening = undefined;
        await save();
      }
    } finally {
      opening = undefined;
    }
    if (!checkProject()) return problem(stopped);
    const data = result.structuredContent;
    const job = data?.job as { id?: string; status?: string; generation?: { phase: string } } | undefined;
    if (name === 'queue_edit' && job?.id) {
      lastJob = job.id;
      await save();
    } else if (name === 'job_status' && job?.id === lastJob && lastJob) await save();
    if (signal.aborted) return problem('중단했습니다.');
    if ((job?.generation && (job.generation.phase === 'paused' || job.status === 'cancelled' || job.status === 'failed')) ||
        (name === 'queue_run' && (args.op === 'stop' || result.isError)) || data?.held) generationBlocked = true;
    return result;
  };
  const wait = async ({ jobId, seconds, ...extra }: Args): Promise<AgentToolResult> => {
    if (Object.keys(extra).length || (jobId === undefined && seconds === undefined) ||
        (jobId !== undefined && (typeof jobId !== 'string' || !jobId.trim())) ||
        (seconds !== undefined && (typeof seconds !== 'number' || !Number.isInteger(seconds) || seconds < 1 || seconds > 86400))) {
      return problem('jobId 또는 seconds(1~86400초)를 지정하세요.');
    }
    if (!checkProject() || stopped || deps.signal.aborted) return problem(stopped || '중단했습니다.');
    if (typeof jobId === 'string' && deps.projectName() && deps.jobs.get(jobId)?.generation?.().project === deps.projectName()) {
      lastJob = jobId;
      await save();
    }
    const until = typeof seconds === 'number' ? Date.now() + seconds * 1000 : Infinity;
    for (;;) {
      if (await check() || deps.signal.aborted) return problem(stopped || '대기를 취소했습니다.');
      const left = until - Date.now();
      if (typeof jobId === 'string') {
        const job = deps.jobs.get(jobId);
        const gen = job?.generation?.();
        if (!job || job.status !== 'running' || (gen && (gen.project !== deps.projectName() || gen.phase !== 'running')) || left <= 0) {
          return run('job_status', { jobId }, deps.signal);
        }
        deps.progress(job.progress ? `작업 완료 대기 중 · ${job.progress.done} / ${job.progress.total}` : '작업 완료 대기 중');
      } else {
        if (left <= 0) return { content: [{ type: 'text', text: '지정한 시간이 지났습니다.' }] };
        deps.progress(`자동화 대기 중 · ${Math.ceil(left / 1000)}초 남음`);
      }
      await sleep(deps, typeof jobId === 'string' ? jobId : undefined, Math.min(left, 5000));
      if (!deps.signal.aborted && checkProject()) await save(true);
    }
  };
  const runTool: RunTool = async (name, args, signal) => {
    if (!checkProject() || stopped || signal.aborted) return problem(stopped || '중단했습니다.');
    if (name === 'automation_wait') return wait(args);
    if (name !== 'automation_generate') {
      const result = await batches(name, args, { ...deps, run, wait });
      if (!result.isError && name.endsWith('_edit')) lastGeneration = '';
      return result;
    }
    const key = JSON.stringify([args.type ?? 'scene', args.scenes, args.preset, args.count]);
    if (key === lastGeneration) return problem('이미 처리한 생성 요청입니다. 결과를 검수하거나 보고하세요.');
    lastGeneration = key;
    // 중간에 응답이 사라져도 이미 접수한 생성은 재시도하지 않는다.
    let completed = false;
    try {
      const result = await batches(name, args, { ...deps, run, wait });
      completed = !result.isError;
      return result;
    } finally {
      if (!completed) generationBlocked = true;
    }
  };
  return { check, checkProject, runTool, blockGeneration: () => { generationBlocked = true; } };
}
