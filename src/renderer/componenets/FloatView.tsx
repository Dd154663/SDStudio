import React, {
  createContext,
  useContext,
  useState,
  memo,
  useEffect,
  ReactNode,
  useRef,
} from 'react';
import { createPortal, flushSync } from 'react-dom';
import { observer } from 'mobx-react-lite';
import { FaTimes } from 'react-icons/fa';
import { isMobile } from '../models';
import { appState } from '../models/AppService';
import { backStackService, BackStackHandle } from '../models/BackStackService';
import { GuardedCloseState, runGuardedClose } from '../models/escapeGate';
import { confirmDiscardChanges } from './backdropClose';
import { UndoCornerSlot } from './UndoBarSlot';

// 창 배치 'cover'(기본)일 때 오버레이를 포털로 옮겨 붙일 앵커의 DOM id.
// App.tsx 도크 행의 "넓은 앵커"(프로젝트/프리셋/중앙을 감싸는 래퍼)가 이 id 를
// 갖는다 — 도크 DOM 은 옮기지 않고(재마운트 방지 계약) 오버레이만 앵커를 바꿔
// 좌우 패널 위까지 넓게 덮는다. 히스토리 도크는 앵커 밖이라 뷰어 옆에 남는다.
export const FLOAT_VIEW_WIDE_ANCHOR_ID = 'float-view-wide-anchor';

interface FloatView {
  id: number;
  component: ReactNode;
  priority: number;
  showToolbar?: boolean;
  // 이 오버레이가 자체 실행/중지 컨트롤을 갖고 있음(인페인트 편집기 등).
  // PC 하단바는 오버레이에 덮이지 않으므로, 이 플래그가 켜진 뷰가 떠 있는 동안
  // BottomBar 가 실행 컨트롤을 숨겨 버튼 중복 노출을 막는다(showToolbar 와 대칭 계약).
  ownsGenControl?: boolean;
  // 이 창이 열려 있어도 전역 되돌리기/다시 실행 단축키(Ctrl+Z/Y)를 허용(2026-11-01 U1, D9 — 씬 편집 창·이미지
  // 그리드/상세만). 열린 창이 모두 허용일 때만 통과한다 — 인페인트 편집 창(붓 Ctrl+Z 전용) 등은 붙이지 않는다.
  allowUndo?: boolean;
  // 되돌리기 버튼 바 구석 자리(2026-11-04 설계 E) — 참이면 머리줄 오른쪽 빈 곳에 UndoCornerSlot 을 두어, 이 창이 보이는 동안
  // 바가 하단 대신 그 구석에 임시로 놓인다. 하단에 여유가 없는 클래식 모바일 프롬프트 편집 창만 켠다.
  undoCorner?: boolean;
  // 머리줄 내용 자리(2026-11-22 이미지 상세 보기 개편) — 참이면 ✕ 오른쪽 머리줄 전체에 빈 자리를 두고, 이 창의 내용이
  // useFloatViewHeaderSlot() 으로 그 요소를 받아 포털로 그려 넣는다(제목·이전/다음 등). 자리는 absolute 라 머리줄의 높이·
  // ✕ 위치는 그대로이고, 자리를 쓰지 않는 창(거짓)은 마크업이 예전과 같다. undoCorner 와 함께 켜지 않는다(같은 오른쪽 끝).
  headerSlot?: boolean;
  onEscape?: () => void;
  // 미저장 가드(2026-10-03 E2-3) — 참이면 ✕·Esc·뒤로 가기로 닫을 때 「버리고 닫을까요?」를 묻는다
  dirty?: () => boolean;
}

interface FloatViewContextProps {
  registerView: (view: FloatView) => void;
  unregisterView: (id: number) => void;
  /** 등록 뒤 children/onEscape 등이 바뀌면 갱신(2026-09-26). 부모 상태가 오버레이 내용을 바꾸는 경우를 위해. */
  updateView: (id: number, patch: Partial<Omit<FloatView, 'id'>>) => void;
}

const FloatViewContext = createContext<FloatViewContextProps | undefined>(
  undefined,
);

// 머리줄 내용 자리(headerSlot) 요소 — 그 창의 내용 안에서만 값이 있다(자리를 켜지 않은 창·마운트 직전은 null).
const FloatViewHeaderSlotContext = createContext<HTMLElement | null>(null);
export const useFloatViewHeaderSlot = (): HTMLElement | null =>
  useContext(FloatViewHeaderSlotContext);

// 뷰 판 하나(덮개 안 absolute 판). 머리줄 자리 요소를 상태로 들고 내용에 컨텍스트로 건넨다 — 마크업은 headerSlot 이
// 거짓이면 예전 그대로(Provider 는 DOM 을 만들지 않는다).
const FloatViewPane = ({
  view,
  onClose,
}: {
  view: FloatView;
  onClose: () => void;
}) => {
  const [headerSlotEl, setHeaderSlotEl] = useState<HTMLElement | null>(null);
  return (
    <div
      className="bg-[var(--c-surface)] h-full w-full"
      style={{ position: 'absolute', zIndex: view.id }}
    >
      <div className="flex flex-col h-full w-full">
        {/* relative: 되돌리기 버튼 바 구석 자리(undoCorner)·머리줄 내용 자리(headerSlot)의 기준 */}
        <div className="relative flex-none border-b line-color">
          {/* 전체 화면 보기의 닫기 = 좌상단 「뒤로」 ✕ 하나(모달은 우상단 — SPEC §5 닫기 규칙, 2026-10-03 E2-1) */}
          <button
            // 위치·크기(.button 패딩·마진 5px)는 그대로, hover 덮개·키보드 포커스 링만(UI 정돈 그룹 2-a)
            className="text-default button rounded hover:bg-[var(--c-hover)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[color:var(--c-focus-ring)]"
            aria-label="뒤로"
            data-guide-back=""
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onClose();
            }}
          >
            <FaTimes size={20} />
          </button>
          {view.undoCorner && <UndoCornerSlot />}
          {/* ✕(마진 포함 40px) 오른쪽부터 끝까지 — 높이는 머리줄 그대로 */}
          {view.headerSlot && (
            <div
              ref={setHeaderSlotEl}
              data-float-view-header-slot=""
              className="absolute inset-y-0 left-11 right-0 flex items-center min-w-0"
            />
          )}
        </div>
        <div className="flex-1 overflow-hidden">
          <FloatViewHeaderSlotContext.Provider value={view.headerSlot ? headerSlotEl : null}>
            {view.component}
          </FloatViewHeaderSlotContext.Provider>
        </div>
      </div>
    </div>
  );
};

export const useFloatView = (): FloatViewContextProps => {
  const context = useContext(FloatViewContext);
  if (!context) {
    throw new Error('useFloatView must be used within a FloatViewProvider');
  }
  return context;
};

interface FloatViewProviderProps {
  closeViewsRef?: React.Ref<() => Promise<boolean>>;
  children: ReactNode;
}

export const FloatViewProvider: React.FC<FloatViewProviderProps> = observer(({
  children, closeViewsRef,
}) => {
  const [views, setViews] = useState<FloatView[]>([]);
  // 뷰별 백스택 핸들 보관 (id → handle). 안드로이드 뒤로가기가 중앙 백스택을
  // 통해 최상단 뷰부터 닫도록 각 뷰를 push 하고, 닫힐 때 remove 한다.
  const backHandles = useRef<Map<number, BackStackHandle>>(new Map());

  // ownsGenControl 뷰 id 집합 — setViews 업데이터 밖에서 증감을 처리하기 위한 장부.
  const genControlOwnerIds = useRef<Set<number>>(new Set());
  // allowUndo 뷰 id 집합(같은 장부 방식 — 되돌리기 단축키 허용 판정)
  const undoAllowIds = useRef<Set<number>>(new Set());

  // 뷰별 미저장 가드 상태(확인 창이 떠 있는 동안 중복 요청 차단)
  const guardStates = useRef<Map<number, GuardedCloseState>>(new Map());

  // 닫기 요청 — 좌상단 ✕·Esc·뒤로 가기 공통(2026-10-03 E2-3). view 는 updateView 가 제자리에서
  // 갱신하므로 늦게 읽으면 최신 onEscape·dirty 를 쓴다. dirty 가 없으면 곧바로 onEscape(예전과 같음).
  const requestCloseView = (view: FloatView, sync = false) => {
    if (!view.onEscape) return false;
    let state = guardStates.current.get(view.id);
    if (!state) {
      state = { pending: false };
      guardStates.current.set(view.id, state);
    }
    return runGuardedClose(
      state,
      view.dirty,
      () => sync ? flushSync(() => view.onEscape?.()) : view.onEscape?.(),
      confirmDiscardChanges,
    );
  };

  // 안내 시작 시 기존 창만 위에서부터 닫는다. 상세를 닫으면서 목록도 사라질 수 있어
  // 각 닫기 후 React 정리까지 반영하고, 취소하거나 창이 남아 있으면 진행하지 않는다.
  React.useImperativeHandle(closeViewsRef, () => async () => {
    for (const view of views) {
      if (!backHandles.current.has(view.id)) continue;
      if (!(await requestCloseView(view, true)) || backHandles.current.has(view.id)) return false;
    }
    return backHandles.current.size === 0;
  });

  const registerView = (view: FloatView) => {
    setViews((prevViews) => [...prevViews, view].sort((a, b) => b.id - a.id));
    appState.incrementFloatView();
    if (view.ownsGenControl) {
      genControlOwnerIds.current.add(view.id);
      appState.incrementGenControlOverlay();
    }
    if (view.allowUndo) {
      undoAllowIds.current.add(view.id);
      appState.incrementUndoFloatView();
    }
    // view 객체는 updateView 가 제자리에서 갱신하므로 여기서 늦게 읽으면 최신 onEscape 가 불린다
    backHandles.current.set(
      view.id,
      backStackService.push(() => requestCloseView(view)),
    );
  };

  // 마운트 뒤 바뀐 children·onEscape 를 반영한다. 예전엔 등록 시점의 스냅샷만 그려서, 부모 상태로 내용이
  // 바뀌는 오버레이(모바일 조합 미리보기의 간략/자세히)가 갱신되지 않았다(2026-09-26 버그). 뒤로 가기 핸들은
  // view.onEscape 를 늦게 읽으므로 객체를 제자리에서 갱신해도 최신 닫기 동작을 부른다.
  const updateView = (id: number, patch: Partial<Omit<FloatView, 'id'>>) => {
    setViews((prevViews) => {
      const cur = prevViews.find((v) => v.id === id);
      if (!cur) return prevViews;
      Object.assign(cur, patch);
      return [...prevViews];
    });
  };

  const unregisterView = (id: number) => {
    setViews((prevViews) => prevViews.filter((view) => view.id !== id));
    appState.decrementFloatView();
    if (genControlOwnerIds.current.delete(id)) {
      appState.decrementGenControlOverlay();
    }
    if (undoAllowIds.current.delete(id)) {
      appState.decrementUndoFloatView();
    }
    const handle = backHandles.current.get(id);
    if (handle) {
      handle.remove();
      backHandles.current.delete(id);
    }
    guardStates.current.delete(id);
  };

  const closeTopView = () => {
    const topView = views[0];
    if (topView) requestCloseView(topView);
  };

  // Esc 는 닫기 관문(BackStackService)이 맨 위 항목만 처리한다 — 위 registerView 의 push 가 뒤로 가기와
  // Esc 공용이다. 예전 document 리스너는 위에 뜬 모달·확인 창과 함께 닫히는 원인이라 없앴다(2026-10-03 U1·X2).

  // 안드로이드 뒤로가기 리스너를 부팅 직후 한 번 등록해 둔다. 오버레이가
  // 하나도 없을 때 뒤로가기를 눌러도 앱이 종료되지 않고 최소화되도록.
  useEffect(() => {
    backStackService.init();
  }, []);

  // showToolbar(하단 바 높이만큼 비워두기)는 하단 바가 이 오버레이가 덮는 영역 안에
  // 있는 모바일에서만 유효하다. PC 는 하단 바가 중앙 블록/도크 행 밖(전폭)이라 항상
  // 접근 가능 — 높이를 줄이면 그만큼 빈 띠만 생기므로 전체 높이를 쓴다.
  const overlay = !!views.length && (
    <div
      className={
        'top-0 left-0 absolute w-full z-[var(--z-float-view)] float-view ' +
        (views[0].showToolbar && isMobile ? 'show-toolbar' : 'h-full')
      }
    >
      {views.map((view) => (
        <FloatViewPane key={view.id} view={view} onClose={closeTopView} />
      ))}
    </div>
  );

  // 창 배치(환경설정 → 레이아웃): 'cover'(기본)=넓은 앵커에 포털로 붙어 프로젝트/
  // 프리셋 패널 위로 넓게 펼침(히스토리 도크는 앵커 밖이라 옆에 남음, v4.14.0 동작) /
  // 'center'=기존처럼 중앙 콘텐츠 블록만 덮음(좌우 패널 병행 열람).
  // 모바일은 도크가 없어 항상 center 경로. 앵커 미존재 시 center 로 안전 폴백.
  const wideAnchor =
    !isMobile && appState.uiFloatViewMode !== 'center' && overlay
      ? document.getElementById(FLOAT_VIEW_WIDE_ANCHOR_ID)
      : null;

  return (
    <FloatViewContext.Provider value={{ registerView, unregisterView, updateView }}>
      {children}
      {wideAnchor ? createPortal(overlay, wideAnchor) : overlay}
    </FloatViewContext.Provider>
  );
});

interface FloatViewProps {
  children: ReactNode;
  priority: number;
  showToolbar?: boolean;
  ownsGenControl?: boolean;
  allowUndo?: boolean;
  undoCorner?: boolean;
  headerSlot?: boolean;
  onEscape?: () => void;
  dirty?: () => boolean;
}

let viewId = 0;

export const FloatView: React.FC<FloatViewProps> = memo(
  ({ children, priority, showToolbar, ownsGenControl, allowUndo, undoCorner, headerSlot, onEscape, dirty }) => {
    const { registerView, unregisterView, updateView } = useFloatView();
    const id = useRef(++viewId);
    const mounted = useRef(false);

    useEffect(() => {
      const view = {
        id: id.current,
        component: children,
        priority,
        onEscape,
        dirty,
        showToolbar,
        ownsGenControl,
        allowUndo,
        undoCorner,
        headerSlot,
      };
      registerView(view);
      mounted.current = true;
      return () => unregisterView(id.current);
    }, []);

    // 부모가 다시 그리면 오버레이 내용도 따라간다(children 은 렌더마다 새 요소라 매 렌더 갱신 — 제자리 갱신이라 가볍다)
    useEffect(() => {
      if (!mounted.current) return;
      updateView(id.current, { component: children, onEscape, dirty, showToolbar, undoCorner });
    }, [children, onEscape, dirty, showToolbar, undoCorner]);

    return null;
  },
);
