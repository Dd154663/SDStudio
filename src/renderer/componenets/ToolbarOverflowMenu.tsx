import { ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useDrag, useDragLayer, useDrop } from 'react-dnd';
import { getEmptyImage } from 'react-dnd-html5-backend';
import { observer } from 'mobx-react-lite';
import ModalOverlay from './ModalOverlay';
import { backStackService } from '../models/BackStackService';
import { isMobile } from '../models';
import { appState } from '../models/AppService';
import {
  LONG_PRESS_MS,
  ToolbarDragItem,
  ToolbarGroup,
  applyToolbarMove,
  applyToolbarMoveFromCompanion,
  armToolbarDrag,
  disarmToolbarDrag,
  isMenuDragArmed,
  metaOf,
} from './ToolbarDnd';

// 툴바 ⋯(더보기) 메뉴. 행은 "기존 버튼 노드 그대로 + 레지스트리 이름 라벨" —
// 버튼의 onClick 을 한 줄도 재배선하지 않고, 아이콘 전용 버튼도 메뉴에선
// 이름이 보여 발견성이 좋아진다.
// 모바일=ModalOverlay(시트형) / 데스크톱=앵커 팝오버. 팝오버는 부모가
// position:relative 인 래퍼(⋯ 버튼과 같은 컨테이너) 안에서 렌더해야 한다.
// dndType 을 주면 행을 롱프레스/드래그로 잡아 밖(툴바)으로 빼내거나, 메뉴 안에서
// 위/아래로 끌어 순서를 재배열할 수 있다. 드래그 커서가 행 목록 위면 메뉴 유지
// (재배열), 밖으로 나가면 "시각적으로만" 숨겨 툴바 드롭 타깃을 노출한다
// (언마운트하면 드래그가 끊기므로 시각 숨김만 사용).

export interface OverflowMenuItem {
  id: string;
  name: string;
  node: ReactNode;
  // 행 툴팁(title) — PC 씬 툴바에서 그룹 없는 버튼에 「꺼내면 기타 칸」 안내(uiLayout TOOLBAR_GROUP_OTHER_HINT).
  hint?: string;
}

interface ToolbarOverflowMenuProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  items: OverflowMenuItem[];
  // 데스크톱 팝오버를 앵커 위로 펼침 — 화면 하단 툴바(프로젝트 바 등)에서
  // 아래로 열면 뷰포트 밖으로 잘리므로 그 경우 true 로.
  dropUp?: boolean;
  // 데스크톱 팝오버의 가로 정렬('left'=앵커 왼끝 맞춤·오른쪽으로 펼침).
  // 우측 사이드 바처럼 오른쪽 가장자리에 앵커가 붙으면 'right' 로 왼쪽으로 펼친다.
  // 생략하면 자동(2026-11-15 PC UX 결함 T1) — 기본 'left', 열 때 오른쪽이 잘리는 영역(뷰포트 또는 가장 가까운
  // overflow 조상, 예 .zone-card)을 넘치면 'right'. 명시한 값은 그대로 우선한다.
  align?: 'left' | 'right';
  // 행 드래그 아웃용 react-dnd 아이템 타입 (미지정 = 드래그 비활성, 클래식 등)
  dndType?: string;
  // 이 메뉴가 속한 툴바 영역 — 타입이 View 공유('toolbar-btn/main')가 되면서
  // dndType 에서 그룹을 역산할 수 없어 명시로 받는다. 드래그 item.area(표시 영역)와
  // 모바일 롱프레스 잡힘(armToolbarDrag)에 사용. dndType 지정 시 함께 지정할 것.
  group?: ToolbarGroup;
}

const MenuRow = ({
  item,
  onClose,
  dndType,
  group,
}: {
  item: OverflowMenuItem;
  onClose: () => void;
  dndType?: string;
  group?: ToolbarGroup;
}) => {
  const rowRef = useRef<HTMLDivElement>(null);
  const [{ isDragging }, drag, preview] = useDrag(
    () => ({
      type: dndType ?? '__toolbar-menu-row-disabled__',
      item: {
        id: item.id,
        name: item.name,
        from: 'menu',
        // 표시 영역(이 메뉴의 영역) — DraggableToolbarButton 의 item.area 와 동일
        // 의미. 드롭 타깃의 canDrop(재배열=같은 area / 크로스=portable)이 판정한다.
        area: group,
        portable: metaOf(item.id)?.portable === true,
        node: item.node,
      } as ToolbarDragItem,
      canDrag: !!dndType,
      collect: (m) => ({ isDragging: m.isDragging() }),
      end: (_item, monitor) => {
        disarmToolbarDrag();
        // 밖으로 빼기/숨기기 성공 → 메뉴 닫기. 취소(빈 곳에 놓음)나
        // 메뉴 안 순서 재배열(reorder)이면 메뉴를 유지해 이어서 조작하게 한다.
        const res = monitor.getDropResult() as { reorder?: boolean } | null;
        if (monitor.didDrop() && !res?.reorder) onClose();
      },
    }),
    [dndType, group, item.id, item.name, onClose],
  );

  // 메뉴 안 순서 재배열 드롭 타깃 — 이 행의 세로 중점보다 위면 앞(before),
  // 아래면 뒤(after)에 앵커 삽입(DraggableToolbarButton 의 가로판 세로 버전).
  // 같은 area(재배열) 또는 portable(타 영역에서 이 메뉴의 이 위치로) 수락.
  const [{ isOverRow, insertAbove }, dropRow] = useDrop(
    () => ({
      accept: dndType ?? '__toolbar-menu-row-disabled__',
      canDrop: (it: ToolbarDragItem) =>
        !!group && (it.area === group || it.portable === true) && it.id !== item.id,
      drop: (it: ToolbarDragItem, monitor) => {
        if (!group) return undefined;
        const rect = rowRef.current?.getBoundingClientRect();
        const client = monitor.getClientOffset();
        const above =
          rect && client ? client.y < rect.top + rect.height / 2 : true;
        const move = {
          id: it.id,
          toArea: group,
          slot: 'menu' as const,
          anchor: { id: item.id, side: above ? ('before' as const) : ('after' as const) },
        };
        // 동반 슬롯 출처면 배치 이동 + removeCompanion 을 원자로(툴바 메뉴로 복귀).
        if (it.fromCompanion !== undefined) {
          applyToolbarMoveFromCompanion(move);
        } else {
          applyToolbarMove(move);
        }
        // 드래그 소스의 end 가 "메뉴 유지" 분기를 타도록 표식 반환.
        return { reorder: true };
      },
      collect: (m) => {
        const it = m.getItem() as ToolbarDragItem | null;
        const over = m.isOver({ shallow: true }) && m.canDrop() && !!it;
        const client = m.getClientOffset();
        const rect = rowRef.current?.getBoundingClientRect();
        const above =
          rect && client ? client.y < rect.top + rect.height / 2 : true;
        return { isOverRow: over, insertAbove: above };
      },
    }),
    [dndType, group, item.id],
  );

  useEffect(() => {
    preview(getEmptyImage(), { captureDraggingState: true });
  }, [preview]);
  drag(dropRow(rowRef));

  // 모바일 롱프레스 잡힘 — 전역 잡힘 상태를 세워 그 순간 모달 숨김·툴바 하이라이트·
  // 흔들림·숨김 존·햅틱이 전부 즉시 시작된다 (드래그 첫 이동을 기다리지 않음).
  // 그룹은 명시 prop(group) — 타입은 View 공유라 역산 불가.
  const armTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearArmTimer = () => {
    if (armTimer.current) {
      clearTimeout(armTimer.current);
      armTimer.current = null;
    }
  };
  const onTouchStart = () => {
    if (!dndType || !group || !isMobile) return;
    clearArmTimer();
    armTimer.current = setTimeout(() => {
      armTimer.current = null;
      armToolbarDrag(group, item.id, 'menu');
    }, LONG_PRESS_MS);
  };
  const onTouchEndOrCancel = () => {
    clearArmTimer();
    if (!isDragging) disarmToolbarDrag();
  };

  return (
    <div
      ref={rowRef}
      data-guide-toolbar-row=""
      title={item.hint}
      onTouchStart={onTouchStart}
      onTouchMove={clearArmTimer}
      onTouchEnd={onTouchEndOrCancel}
      onTouchCancel={onTouchEndOrCancel}
      className={
        'flex items-center gap-3 px-2 py-1.5 rounded-lg cursor-pointer hover:bg-[var(--c-hover)]' +
        (isDragging ? ' opacity-30' : '') +
        // 재배열 삽입 위치 표시 — 커서 쪽(위/아래) 한 변 강조(크기 불변 안쪽 선, App.css .drop-mark-*, 그룹 3-b).
        (isOverRow
          ? insertAbove
            ? ' drop-mark-top'
            : ' drop-mark-bottom'
          : '')
      }
      onClick={(e) => {
        // 편집 모드 중에는 행 클릭(버튼 위임→닫기)을 흡수 — 메뉴 항목의 기능
        // 오발 방지. 드래그·롱프레스로 밖으로 빼내는 경로는 그대로 동작한다.
        if (appState.editMode) {
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        const target = e.target as HTMLElement;
        if (!target.closest('button')) {
          // 라벨/여백 클릭 → 행 안의 실제 버튼으로 위임.
          // click() 이 버블로 이 핸들러에 다시 들어와 아래 분기에서 닫힌다.
          rowRef.current?.querySelector('button')?.click();
          return;
        }
        // 버튼 클릭: 버블 단계라 버튼 자신의 onClick 이 먼저 실행된 뒤 닫힘 확정
        onClose();
      }}
    >
      <div className="flex-none pointer-events-auto">{item.node}</div>
      <span className="text-sm text-body select-none">{item.name}</span>
    </div>
  );
};

// 자동 가로 정렬 판정(순수 함수 — 테스트 대상). 앵커(팝오버의 relative 부모) 가로 범위와 메뉴 폭, 잘리는 영역
// 가로 범위로 정한다. 왼쪽 정렬이 넘치지 않으면 'left'. 넘치면 오른쪽 정렬로 바꾸되, 그쪽이 왼쪽으로 더 많이
// 넘치면 'left' 를 유지한다(세로 dropUp 과 같은 「열 때 한 번 판정」).
export function resolveOverflowAlign(
  anchor: { left: number; right: number },
  menuWidth: number,
  clip: { left: number; right: number },
): 'left' | 'right' {
  const overRight = anchor.left + menuWidth - clip.right;
  if (overRight <= 0) return 'left';
  const overLeft = clip.left - (anchor.right - menuWidth);
  return overLeft < overRight ? 'right' : 'left';
}

// 팝오버를 잘라 내는 가로 경계 — 앵커 자신부터 올라가 처음 만나는 overflow-x 가 visible 이 아닌 요소와 뷰포트의 교집합.
function clipBoundsOf(el: HTMLElement): { left: number; right: number } {
  let left = 0;
  let right = window.innerWidth;
  for (let p: HTMLElement | null = el; p; p = p.parentElement) {
    const ox = window.getComputedStyle(p).overflowX;
    if (ox && ox !== 'visible') {
      const r = p.getBoundingClientRect();
      left = Math.max(left, r.left);
      right = Math.min(right, r.right);
      break;
    }
  }
  return { left, right };
}

const ToolbarOverflowMenu = observer(({
  isOpen,
  onClose,
  title,
  items,
  dropUp,
  align,
  dndType,
  group,
}: ToolbarOverflowMenuProps) => {
  const popRef = useRef<HTMLDivElement>(null);
  // align 생략 시 열 때마다 판정한 가로 정렬(T1). 첫 그림은 'left' — useLayoutEffect 가 페인트 전에 고친다.
  const [autoAlign, setAutoAlign] = useState<'left' | 'right'>('left');
  useLayoutEffect(() => {
    if (!isOpen || isMobile || align) return;
    const pop = popRef.current;
    const anchor = pop?.parentElement;
    if (!pop || !anchor) return;
    const a = anchor.getBoundingClientRect();
    setAutoAlign(
      resolveOverflowAlign({ left: a.left, right: a.right }, pop.offsetWidth, clipBoundsOf(anchor)),
    );
  }, [isOpen, align, items.length]);
  const effectiveAlign = align ?? autoAlign;
  // 행 목록 컨테이너 — 드래그 커서가 이 위에 있는 동안은 메뉴를 유지한다(재배열).
  const rowsRef = useRef<HTMLDivElement>(null);

  // 이 메뉴 타입의 드래그 상태 + 커서 좌표. 커서가 행 목록 위면 메뉴를 유지해
  // 메뉴 안 순서 재배열을 받고, 밖으로 나가면 시각 숨김해 드롭 타깃(툴바)을
  // 노출한다 — 재배열과 "밖으로 빼내기"가 공존하는 동적 숨김.
  const { dragging, dragClient } = useDragLayer((monitor) => ({
    dragging:
      !!dndType &&
      monitor.isDragging() &&
      monitor.getItemType() === dndType,
    dragClient: monitor.getClientOffset(),
  }));
  // 경계 플리커 완화용 여유(px) — 살짝 벗어난 정도는 아직 "안"으로 본다.
  const INSIDE_MARGIN = 24;
  let cursorInside = false;
  if (dragging && dragClient) {
    const r = rowsRef.current?.getBoundingClientRect();
    if (r) {
      cursorInside =
        dragClient.x >= r.left - INSIDE_MARGIN &&
        dragClient.x <= r.right + INSIDE_MARGIN &&
        dragClient.y >= r.top - INSIDE_MARGIN &&
        dragClient.y <= r.bottom + INSIDE_MARGIN;
    }
  }
  // 시각 숨김 = 드래그 중 && 커서가 메뉴 밖. (롱프레스 "잡힘"만으로는 숨기지
  // 않는다 — 잡은 손가락이 아직 행 위에 있으므로, 움직여 벗어나는 순간 숨겨진다.)
  const dragActive = dragging && !cursorInside;

  // 데스크톱 팝오버: 외부 클릭/Escape 로 닫기.
  // 경계는 팝오버의 부모(⋯ 버튼을 포함한 relative 래퍼) — ⋯ 재클릭 시
  // "외부클릭 닫힘 → onClick 재열림" 충돌을 피하기 위함.
  useEffect(() => {
    if (!isOpen || isMobile) return;
    const onDown = (e: MouseEvent) => {
      // 드래그/잡힘 중 외부클릭 판정으로 닫히지 않게
      if (dragging || isMenuDragArmed(dndType)) return;
      const root = popRef.current?.parentElement;
      if (root && !root.contains(e.target as Node)) onClose();
    };
    // Escape = 닫기 관문 항목(맨 위 한 겹만 — 이미지 그리드 등 아래 창이 함께 닫히지 않게, 2026-10-03 U1·X2)
    const handle = backStackService.push(onClose);
    document.addEventListener('mousedown', onDown);
    return () => {
      document.removeEventListener('mousedown', onDown);
      handle.remove();
    };
  }, [isOpen, onClose, dragging, dndType]);

  const rows = (
    <div ref={rowsRef} className="flex flex-col gap-1">
      {items.map((item) => (
        <MenuRow
          key={item.id}
          item={item}
          onClose={onClose}
          dndType={dndType}
          group={group}
        />
      ))}
    </div>
  );

  if (isMobile) {
    return (
      <ModalOverlay
        isOpen={isOpen}
        onClose={onClose}
        title={title}
        // s(480, 내용 높이 — 모바일 전용 창, 2026-11-15 묶음 C-4: 옛 width max-w-sm → size 등급)
        size="s"
        hidden={dragActive}
      >
        {rows}
      </ModalOverlay>
    );
  }

  if (!isOpen) return null;
  return (
    <div
      ref={popRef}
      className={`absolute ${dropUp ? 'bottom-full mb-1' : 'top-full mt-1'} ${effectiveAlign === 'right' ? 'right-0' : 'left-0'} z-50 min-w-[240px] max-w-[80vw] max-h-[60vh] overflow-auto rounded-xl r-popover border line-color bg-[var(--c-zone)] shadow-2xl p-2${dragActive ? ' opacity-0 pointer-events-none' : ''}`}
    >
      {rows}
    </div>
  );
});

export default ToolbarOverflowMenu;
