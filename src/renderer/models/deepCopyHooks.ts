// 이미지 포함 복제(SessionService.duplicateSessionDeep)의 선택 인자 — 진행 알림과 중단(묶음 3 파트 3-6, 에이전트의 긴 작업).
//
// 사람 쪽 호출부(BackupService.duplicateProject)는 이 인자를 넘기지 않으므로 동작이 종전과 같다.
// 이 파일은 서비스 밖에 둔다 — 부르는 쪽(models/agentProjectDeepCopyApp.ts)과 테스트가 SessionService 를 불러오지 않고도
// 중단 오류를 가릴 수 있게(SessionService 는 무거운 모듈이라 테스트마다 통째로 모킹한다).

export interface DeepCopyHooks {
  /** 파일 하나를 복사할 때마다 — 이번 복제에서 지금까지 복사한 파일 수(누적) */
  onProgress?: (copiedFiles: number) => void;
  /** 파일과 파일 사이에서 묻는다 — true 면 중단(던져서 서비스의 기존 되감기로 간다) */
  shouldCancel?: () => boolean;
}

/**
 * 중단 요청으로 복사를 그만둘 때 던지는 오류. 서비스의 되감기(catch)는 이 오류도 다른 실패와 똑같이 처리한다 —
 * 부르는 쪽은 이 표식으로 「중단」과 「실패」를 가른다.
 */
export class DeepCopyCancelledError extends Error {
  readonly deepCopyCancelled = true;
  constructor() {
    super('복제를 중단했습니다');
    this.name = 'DeepCopyCancelledError';
  }
}

/** 중단 오류인가(클래스가 둘로 갈려도 — 모듈이 두 번 불렸을 때 — 표식으로 가린다) */
export function isDeepCopyCancelled(e: unknown): boolean {
  return (
    e instanceof DeepCopyCancelledError ||
    (typeof e === 'object' && e !== null && (e as { deepCopyCancelled?: unknown }).deepCopyCancelled === true)
  );
}
