// 프로젝트 파일(project.json) 안 휴지통의 보관 기한 — 단일 출처(2026-12-12 사용자 결정).
// 대상: 프로젝트 조각 휴지통(pieceTrash.ts)과 사전 세팅·로컬 캐릭터 프리셋 휴지통(presetTrash.ts).
// 순수 모듈 — 아무것도 불러오지 않는다(화면·규칙 모듈·테스트가 함께 쓴다, __tests__/projectJsonTrashRetention.test.ts).
//
// 규칙:
//   · 넣은 지 PROJECT_JSON_TRASH_RETENTION_DAYS(14일) 뒤 자동으로 영구 삭제 — 사람이 넣은 것과 에이전트가 넣은 것이 같다.
//   · 정리 시점 = 그 프로젝트를 쓰기 가능한 상태로 열 때(projectJsonTrashExpiry.ts). 열지 않은 프로젝트는 훑지 않는다.
//   · 시각을 모르는 항목(deletedAt 0·숫자 아님)은 「지금」으로 본다 — 덜 지우는 쪽(정리 때 지금 시각을 적어 넣어 한 주기 유예).
//   · 미래 시각도 만료로 보지 않는다(정리 때 지금 시각으로 당겨 적는다 — 시계가 앞서 있던 항목이 영영 남지 않게).
//   · 영구 삭제는 휴지통 항목(프로젝트 JSON 안의 글·참조)만 뺀다. 이미지 파일은 지우지 않는다.

const DAY_MS = 24 * 60 * 60 * 1000;

/** 보관 기한(일) — 안내 문구·남은 일수·자동 정리가 모두 이 상수를 쓴다 */
export const PROJECT_JSON_TRASH_RETENTION_DAYS = 14;
/** 보관 기한(ms) */
export const PROJECT_JSON_TRASH_RETENTION_MS = PROJECT_JSON_TRASH_RETENTION_DAYS * DAY_MS;

/** 보관 기한 정리 결과(pieceTrash.expirePieceTrash·presetTrash.expirePresetTrash 공용) */
export interface ProjectJsonTrashExpireResult {
  /** 기한이 지나 영구 삭제한 항목 수 */
  removed: number;
  /** 시각을 몰라(0·숫자 아님) 또는 미래 시각이라 지금 시각을 적어 넣은 항목 수 */
  stamped: number;
}

/** 쓸 수 있는 넣은 시각인가(0 보다 큰 유한한 숫자) */
export function isKnownTrashTime(deletedAt: unknown): deletedAt is number {
  return typeof deletedAt === 'number' && Number.isFinite(deletedAt) && deletedAt > 0;
}

/**
 * 기한이 지났는가. 시각을 모르면(0·숫자 아님) 지나지 않은 것으로 본다(덜 지우는 쪽).
 * 경계: 넣은 지 정확히 14일이 된 순간부터 만료(globalLibraryTrash.isTrashExpired 와 같은 >=).
 */
export function isProjectJsonTrashExpired(deletedAt: number, now: number): boolean {
  if (!isKnownTrashTime(deletedAt)) return false;
  return now - deletedAt >= PROJECT_JSON_TRASH_RETENTION_MS;
}

/**
 * 남은 보관 일수(올림, 0 이상) — 화면 표시용(globalLibraryTrash.trashDaysLeft 와 같은 식).
 * 시각을 모르면 「지금 넣은 것」으로 보고 14를 돌려준다. 미래 시각이면 14를 넘지 않는다.
 */
export function projectJsonTrashDaysLeft(deletedAt: number, now: number): number {
  const at = isKnownTrashTime(deletedAt) ? Math.min(deletedAt, now) : now;
  const left = PROJECT_JSON_TRASH_RETENTION_MS - (now - at);
  return left <= 0 ? 0 : Math.ceil(left / DAY_MS);
}
