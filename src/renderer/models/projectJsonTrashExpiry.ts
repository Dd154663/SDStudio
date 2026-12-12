// 프로젝트 파일 안 두 휴지통(조각 pieceTrash · 사전 세팅·로컬 캐릭터 프리셋 presetTrash)의 보관 기한 정리를 「프로젝트를 쓰기
// 가능하게 열 때」 한 번 부르는 자리(2026-12-12 사용자 결정 — 기한은 projectJsonTrashRetention.ts).
//
// · 부르는 곳: bootstrap.ts 의 프로젝트 잠금 reaction — 이 창이 그 프로젝트의 잠금을 얻은 직후(acquireProjectLock 성공).
//   데스크톱은 다른 창이 잠근 프로젝트면 여기 오지 않고(소유 창으로 이동·미러), Android·단일 창은 잠금이 늘 성공이라 열 때마다 온다.
// · 읽기 전용 미러(sessionService.isMirror)면 하지 않는다 — 미러의 편집은 저장되지 않고(P0 가드), 미러 편집 경고만 띄우게 된다.
// · 열지 않은 프로젝트의 파일은 훑지 않는다(앱 시작 때 전체 정리 없음).
// · 바뀐 것(뺀 항목·시각을 적어 넣은 항목)이 있을 때만 배열을 갈아 끼운다 → 기존 자동 저장(RS.watch → persist)이 한 번 저장.
//   바뀐 것이 없으면 아무 대입도 없어 프로젝트 파일을 건드리지 않는다. 잠금·파일 쓰기 없음, 되돌리기 기록 없음.
// · 이미지 파일은 지우지 않는다(휴지통 항목 = 프로젝트 JSON 안의 글·참조뿐).
import type { Session } from './types';
import { expirePieceTrash } from './pieceTrash';
import { expirePresetTrash } from './presetTrash';
import type { ProjectJsonTrashExpireResult } from './projectJsonTrashRetention';

export interface ProjectJsonTrashExpiryDeps {
  /** 이 창에서 읽기 전용 미러로 연 프로젝트인가(sessionService.isMirror) */
  isMirror: (name: string) => boolean;
  /** 지금 시각(ms, 기본 Date.now()) */
  now?: number;
}

export interface ProjectJsonTrashExpiryResult {
  piece: ProjectJsonTrashExpireResult;
  preset: ProjectJsonTrashExpireResult;
}

/**
 * 쓰기 가능하게 연 프로젝트의 두 휴지통에서 기한 지난 항목을 뺀다. 세션이 없거나 미러면 아무것도 하지 않고 undefined.
 * 한 휴지통의 실패가 다른 휴지통 정리를 막지 않는다(실패는 콘솔에만 — 프로젝트 열기를 막지 않음).
 */
export function expireProjectJsonTrashOnOpen(
  session: Session | undefined,
  deps: ProjectJsonTrashExpiryDeps,
): ProjectJsonTrashExpiryResult | undefined {
  if (!session || !session.name || deps.isMirror(session.name)) return undefined;
  const now = deps.now ?? Date.now();
  const none: ProjectJsonTrashExpireResult = { removed: 0, stamped: 0 };
  let piece = none;
  let preset = none;
  try {
    piece = expirePieceTrash(session, now);
  } catch (e) {
    console.error('조각 휴지통 기한 정리 실패(건너뜀):', e);
  }
  try {
    preset = expirePresetTrash(session, now);
  } catch (e) {
    console.error('사전 세팅·캐릭터 프리셋 휴지통 기한 정리 실패(건너뜀):', e);
  }
  return { piece, preset };
}
