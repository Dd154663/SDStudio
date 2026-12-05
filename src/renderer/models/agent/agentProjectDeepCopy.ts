// AI 에이전트 덩어리 1 묶음 3 파트 3-6 — 이미지 포함 프로젝트 복제(project_create 의 source + includeImages: true — 옛 project_duplicate 의
// includeImages)의 모양·문구. 순수 TypeScript.
//
// · 단계(준비·다시 확인·미리보기·시작·결과)는 agentProjectCreate.ts 의 project_create 정의 안에 있다(만들기·미포함 복제와 같은 정의 —
//   이 파일은 그 정의가 쓰는 모양·여유 공간 판정·문구만 맡는다. agentProjectCreate.ts 를 불러오지 않는다 — 순환을 만들지 않게).
// · 실제 복사 = 실행기(AgentWriteOps)의 duplicateProjectDeep 한 번 — 앱 쪽 models/agentProjectDeepCopyApp.ts 가 「검사 → 진행 창 →
//   서비스의 이미지 포함 복제 시작」을 같은 동기 구간에서 하고, 기다리지 않고 작업 번호를 돌려준다(복사는 뒤에서 이어진다 — 긴 작업).
// · 끝났는지·결과는 job_status(agentJobs.ts)로 읽는다. 작업 기록의 종류(kind) = 시작한 도구 이름 'project_create'
//   (2026-12-04 통폐합 1군 전에는 옛 도구 이름이었다 — 작업 기록은 앱을 켜 둔 동안만 남아 옛 값이 남지 않는다).

/** 긴 작업 등록부의 종류 이름(job_status 의 job.kind) */
export const DEEP_DUPLICATE_JOB_KIND = 'project_create';

/** 시작 전에 센 원본의 이미지(서비스가 복사할 범위와 같은 범위 — 점으로 시작하는 항목 포함) */
export interface AgentDeepCopyInspection {
  /** 복사할 파일 수(진행률의 전체 수) */
  files: number;
  /** 그 파일들의 바이트 합 — 크기를 모르는 파일이 있으면 null(그때는 여유 공간 확인을 건너뜀) */
  bytes: number | null;
  /** 저장소 볼륨의 여유 공간(바이트) — 알 수 없으면 null(그때는 여유 공간 확인을 건너뜀) */
  freeBytes: number | null;
}

/**
 * 필요한 여유 공간 = 센 바이트 + 고정 여유 + 비율 여유.
 *   · 고정 256MiB: 사본의 project.json·meta.json·사이드카와, 복사하는 동안 다른 프로젝트의 예약 생성·저장이 쓰는 몫.
 *   · 비율 5%: 파일 시스템의 블록 단위 낭비(작은 썸네일·마스크가 많으면 실제 차지가 바이트 합보다 큼).
 * 다 채우고 실패하면 서비스가 되감기는 하지만, 그 사이 다른 저장(사람 쪽 프로젝트 저장)이 공간 부족으로 실패할 수 있어 미리 거절한다.
 */
export const DEEP_COPY_SPACE_MARGIN_BYTES = 256 * 1024 * 1024;
export const DEEP_COPY_SPACE_MARGIN_RATIO = 0.05;

/** 필요한 바이트(센 바이트를 모르면 null) */
export function deepCopyNeededBytes(bytes: number | null): number | null {
  if (bytes === null) return null;
  return bytes + DEEP_COPY_SPACE_MARGIN_BYTES + Math.ceil(bytes * DEEP_COPY_SPACE_MARGIN_RATIO);
}

/** 여유 공간이 모자라는가 — 둘 중 하나라도 모르면 false(확인을 건너뜀) */
export function deepCopySpaceShort(ins: AgentDeepCopyInspection): boolean {
  const need = deepCopyNeededBytes(ins.bytes);
  if (need === null || ins.freeBytes === null) return false;
  return ins.freeBytes < need;
}

/** 사람이 읽을 크기(1024 단위) */
export function bytesText(bytes: number | null): string {
  if (bytes === null) return '알 수 없음';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let v = bytes;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i += 1;
  }
  return i === 0 ? `${bytes} B` : `${v.toFixed(1)} ${units[i]}`;
}

/** 「사람이 일하는 중」 사유(앱 쪽 projectOpenBlocker 의 값) → 문구 */
const HUMAN_BUSY_TEXT: Readonly<Record<string, string>> = {
  cycling: '사이클(순차) 생성이 진행 중이거나 일시정지돼 있음',
  dialog: '확인 창(또는 선택 창)이 떠 있음',
  progress: '다른 진행 창(백업·내보내기·복구 등)이 떠 있음',
  'scene-editor': '씬 편집 창(또는 인페인트 편집 창)이 열려 있음',
  'large-editor': '프롬프트 「크게 편집」 창이 열려 있음',
  typing: '글 입력 칸에 커서가 있음',
};

export function humanBusyText(reason: string | undefined): string {
  return (reason && HUMAN_BUSY_TEXT[reason]) || '사용자가 SDStudio 에서 작업 중';
}

// ── 문구 ──

export const DEEP_DUPLICATE_SCOPE_NOTE =
  '이미지 포함 복제입니다 — 씬·변형 씬·사전 세팅·조각·첨부 파일과 생성된 이미지(프로젝트 안 휴지통의 이미지 포함)를 모두 복사합니다(사람의 「복제 → 이미지 포함」과 같음).';

export const DEEP_DUPLICATE_BLOCKS_SCREEN_NOTE =
  '복사하는 동안 SDStudio 화면은 진행 창으로 막힙니다(사용자는 진행 창의 「중단」으로 멈출 수 있음). 그동안 project_open 과 사용자 확인이 필요한 호출은 거절됩니다.';

export const DEEP_DUPLICATE_STARTED_NOTE =
  '복사를 시작했습니다(아직 끝나지 않았습니다). 끝났는지는 job_status 에 job.id 를 넣어 확인하세요(waitSeconds 로 최대 30초씩 기다릴 수 있음 — 끝날 때까지 되풀이). ' +
  DEEP_DUPLICATE_BLOCKS_SCREEN_NOTE +
  ' 그만두려면 job_cancel 을 부르세요. 끝나도 사본을 자동으로 열지 않습니다.';

export const DEEP_DUPLICATE_SUGGESTED_NAME_NOTE =
  '사본 이름을 주지 않았으니 실행할 때의 목록으로 정합니다(「원본 이름 복사본」, 겹치면 번호 — 여기 보인 이름과 달라질 수 있음).';

/** 끝난 작업의 안내(job_status 가 job.kind 로 고른다) */
export function deepDuplicateJobNote(status: 'running' | 'done' | 'failed' | 'cancelled'): string {
  switch (status) {
    case 'running':
      return '아직 복사 중입니다 — 잠시 뒤 job_status 를 다시 부르세요(waitSeconds 최대 30). 그동안 SDStudio 화면은 진행 창으로 막혀 있습니다.';
    case 'done':
      return '이미지 포함 사본을 만들었습니다(자동으로 열지 않음 — 고치려면 project_open). 되돌리기 기록이 없습니다 — 지우려면 사용자가 SDStudio 에서 프로젝트를 삭제합니다(휴지통에 30일).';
    case 'cancelled':
      return '중단했습니다 — SDStudio 가 이번에 복사한 사본을 되감기로 지웠습니다(남긴 것 없음). project_list 로 확인하세요.';
    default:
      return '실패했습니다 — SDStudio 가 이번에 복사한 사본을 되감기로 지웠습니다(남긴 것 없음). 원본은 그대로입니다. project_list 로 확인하세요.';
  }
}

export function projectDeepDuplicateLabel(source: string, name: string): string {
  return `에이전트: 프로젝트 복제(이미지 포함) 「${source}」 → 「${name}」`;
}
