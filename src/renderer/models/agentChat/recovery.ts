import type { AgentJobsPort } from '../agent/agentJobs';

type SavedFile = { scene: string; type: 'scene' | 'inpaint'; name: string };

// 대화 본문의 선택 필드. 실행 권한·자동화 번호·재실행할 도구 인자는 저장하지 않는다.
export interface AutomationRecovery {
  project: string;
  projectId?: string;
  used: number;
  usageKey?: string;
  jobId?: string;
  status: string;
  files: SavedFile[];
}

function validFile(value: any): value is SavedFile {
  return value && (value.type === 'scene' || value.type === 'inpaint') &&
    typeof value.scene === 'string' && typeof value.name === 'string';
}

export function readRecovery(value: any): AutomationRecovery | undefined {
  if (!value || typeof value.project !== 'string' || !Number.isSafeInteger(value.used) || value.used < 0 ||
      typeof value.status !== 'string' || !Array.isArray(value.files)) return;
  return {
    project: value.project,
    projectId: typeof value.projectId === 'string' ? value.projectId : undefined,
    used: value.used,
    usageKey: typeof value.usageKey === 'string' ? value.usageKey : undefined,
    jobId: typeof value.jobId === 'string' ? value.jobId : undefined,
    status: value.status,
    files: value.files.filter(validFile).slice(-20),
  };
}

export function recoverySnapshot(jobs: AgentJobsPort, project: { name: string; id?: string } | undefined,
  used: number, jobId?: string): AutomationRecovery {
  const job = jobId ? jobs.get(jobId) : undefined;
  const done = job?.progress?.done ?? 0;
  const generation = job?.generation?.(Math.max(0, done - 20));
  const matched = generation?.project === project?.name && !!generation;
  return {
    project: project?.name ?? '', projectId: project?.id, used, jobId,
    status: matched ? `${done}장 완료 · ${generation.remaining}장 남음 · 실패 ${generation.failed} · 건너뜀 ${generation.skipped} · 취소 ${generation.cancelled}`
      : '작업 결과 미확인',
    files: matched ? (generation.files ?? []).filter(validFile) : [],
  };
}

export function recoveryReview(saved: AutomationRecovery, project: { name: string; id?: string } | undefined,
  outputs: (file: SavedFile) => readonly string[]) {
  if (saved.project !== (project?.name ?? '') || (saved.projectId && saved.projectId !== project?.id)) return;
  const found = saved.files.filter(file => outputs(file).includes(file.name));
  return {
    summary: `마지막 기록 기준 누적 ${saved.used}장 · 최근 파일 ${saved.files.length}개 중 ${found.length}개 확인`,
    prompt: '중단된 요청의 저장 결과만 검수하고 보고하세요. 생성·예약·편집은 재실행하지 마세요. 확인되지 않은 작업은 미확인으로 표시하세요.\n' +
      JSON.stringify({ project: saved.project, status: saved.status, used: saved.used, jobId: saved.jobId, found }),
  };
}
