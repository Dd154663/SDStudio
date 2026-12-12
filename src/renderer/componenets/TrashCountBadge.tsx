// 휴지통 진입 단추의 개수 배지·이름과 프로젝트 파일 안 휴지통 창의 보관 안내(2026-12-12 사용자 결정 — 휴지통 표시 통일).
//  · 배지 = 아이콘 오른쪽 위에 겹친 작은 숫자(.count-badge + .count-badge-muted — 강조색이 아닌 차분한 중립색 하나,
//    「한 자리에 주 동작 하나만 색」 규칙). 0개면 그리지 않는다. 99 를 넘으면 「99+」.
//  · 배지는 absolute 라 단추 높이·줄 간격을 바꾸지 않는다. 글자가 옆에 붙는 단추(「휴지통」)는 reserveClass 로 아이콘 오른쪽에
//    배지가 넘어가는 만큼만 비워 글자를 덮지 않게 한다(아이콘만 있는 단추는 비우지 않음 — 아이콘이 가운데에 남는다).
//  · 개수는 그림(배지)에만 있고 낭독용 이름은 단추의 aria-label·툴팁(TRASH_ENTRY_TEXT.named — 「휴지통, 3개」)이 맡는다.
import * as React from 'react';
import type { ReactNode } from 'react';
import { GLOBAL_TRASH_TEXT } from '../models/globalLibraryTrash';
import {
  PROJECT_JSON_TRASH_RETENTION_DAYS,
  projectJsonTrashDaysLeft,
} from '../models/projectJsonTrashRetention';

/** 배지에 숫자로 보이는 가장 큰 값 — 넘으면 「99+」 */
export const TRASH_BADGE_MAX = 99;

/** 배지 글자 — 99 초과는 「99+」 */
export function trashBadgeText(count: number): string {
  return count > TRASH_BADGE_MAX ? `${TRASH_BADGE_MAX}+` : String(count);
}

/** 화면 문구 단일 출처(휴지통 진입 단추·프로젝트 파일 안 휴지통 창의 안내) */
export const TRASH_ENTRY_TEXT = {
  /** 글자 단추의 글자(개수는 배지로 — 괄호 숫자 없음) */
  label: '휴지통',
  /** 단추 이름(aria-label·툴팁) — 비면 이름만, 있으면 「이름, N개」(배지가 99+ 여도 실제 개수) */
  named: (name: string, count: number) => (count > 0 ? `${name}, ${count}개` : name),
  /** 프로젝트 조각·사전 세팅·로컬 캐릭터 프리셋 휴지통 창의 보관 안내(글로벌 휴지통 창 안내와 같은 틀, 일수만 다름) */
  projectJsonNotice: `휴지통의 항목은 ${PROJECT_JSON_TRASH_RETENTION_DAYS}일이 지나면 자동으로 영구 삭제됩니다.`,
  /** 줄의 남은 보관 일수(글로벌 휴지통 창과 같은 표기 — 0일이면 「곧 영구 삭제」) */
  projectJsonDaysLeft: (deletedAt: number, now: number) =>
    GLOBAL_TRASH_TEXT.daysLeft(projectJsonTrashDaysLeft(deletedAt, now)),
} as const;

/** 아이콘 오른쪽 위 개수 배지 — 0개(또는 숫자 아님)면 그리지 않는다 */
export function TrashCountBadge({ count, className }: { count: number; className?: string }) {
  if (!(count > 0)) return null;
  return (
    <span
      className={
        'count-badge count-badge-muted absolute -top-2 -right-2 pointer-events-none' +
        (className ? ` ${className}` : '')
      }
      aria-hidden="true"
      data-trash-count-badge=""
    >
      {trashBadgeText(count)}
    </span>
  );
}

/**
 * 휴지통 아이콘 + 배지. reserveClass = 배지가 있을 때만 감싼 칸에 붙일 여백(글자가 옆에 붙는 단추 — 예 'mr-1',
 * 좁은 폭에서 글자를 숨기는 줄이면 'md:mr-1'). 아이콘만 있는 단추는 비워 둔다.
 */
export function TrashBadgeIcon({
  icon,
  count,
  reserveClass,
  badgeClass,
}: {
  icon: ReactNode;
  count: number;
  reserveClass?: string;
  /** 배지에 덧붙일 클래스(예: 글자가 보이는 폭에서는 숨김 'md:hidden') */
  badgeClass?: string;
}) {
  const shown = count > 0;
  return (
    <span className={'relative inline-flex flex-none items-center' + (shown && reserveClass ? ` ${reserveClass}` : '')}>
      {icon}
      <TrashCountBadge count={count} className={badgeClass} />
    </span>
  );
}

/**
 * 글자 단추용 배지(2026-12-12 사용자 실기 — 글자가 함께 나오는 단추는 아이콘 위 배지가 작은 아이콘을 가리고 글자 사이에 낌).
 * 「[아이콘] 휴지통 ①」처럼 글자 오른쪽 끝에 나란히 둔다 — 아이콘·글자를 가리지 않고 단추 밖으로 나가지 않는다
 * (이미지 그리드의 「휴지통」 탭 배지와 같은 모양). 간격은 단추의 gap 이 맡는다. 0개면 그리지 않는다.
 * 글자가 좁은 폭에서 숨는 단추는 className 으로 그 폭에서만 보이게 한다(예 'hidden md:inline-flex').
 */
export function TrashCountInline({ count, className }: { count: number; className?: string }) {
  if (!(count > 0)) return null;
  return (
    <span
      className={'count-badge count-badge-muted flex-none' + (className ? ` ${className}` : '')}
      aria-hidden="true"
      data-trash-count-badge=""
      data-trash-count-inline=""
    >
      {trashBadgeText(count)}
    </span>
  );
}
