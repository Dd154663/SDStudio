import * as React from 'react';
import { useCallback, useEffect, useState } from 'react';
import { DropdownSelect, Option } from './UtilComponents';
import {
  FaChevronUp, FaEllipsisH, FaUserAlt, FaTimes, FaBars, FaChevronDown, FaEye } from 'react-icons/fa';
import { pushRecentProject } from './ProjectBrowser';
import Tooltip from './Tooltip';
import ModalOverlay from './ModalOverlay';
import { sessionService, backend, zipService, trashService, isMobile, templateService } from '../models';
import { appState } from '../models/AppService';
import { useBackLayer } from '../models/BackStackService';
import { isV2, loadV2ShelfOpen, saveV2ShelfOpen } from '../models/mobileV2';
import { observer } from 'mobx-react-lite';
import { reaction } from 'mobx';
import {
  TOOLBAR_VIEW_MAIN,
  MOBILE_PROJECT_TOPROW_IDS,
  resolveToolbarView,
} from '../models/uiLayout';
import { HScrollHintArrow, useHScrollHint } from './HScrollHint';
import { companionAssignedIds } from '../models/companionSlots';
import ToolbarOverflowMenu from './ToolbarOverflowMenu';
import ModelFamilySwitch from './ModelFamilySwitch';
import {
  DraggableToolbarButton,
  ToolbarHideZone,
  ToolbarMenuDropTarget,
  toolbarDndType,
  toolbarRowHighlightClass,
  useToolbarDragState,
  useToolbarRowDrop,
} from './ToolbarDnd';
import { portableToolbarButtons } from './PortableToolbarButtons';
import { useProjectBarStage } from './useProjectBarStage';
import {
  EMPTY_TRASH_EXTRA,
  useTrashListPanel,
  TrashNameBadge,
  formatTrashDate,
  reportEmptyResult,
  trashNoticeText,
} from './TrashViews';
import { deleteConfirmText, projectRestoreResultText } from '../models/deleteFlowRules';
import { restoreProjectRecorded } from '../models/projectDeleteUndo';
import {
  planProjectRestore,
  projectTrashDaysLeftText,
  sortTrashNewestFirst,
  trashDaysLeftFor,
  trashDuplicateOrdinals,
  trashDuplicateSuffix,
} from '../models/trashList';
import { PROJECT_RETENTION_DAYS } from '../models/TrashService';
import { projectNameRules, promptName } from '../models/nameInput';

// ===== ProjectTrashView 컴포넌트 (씬 휴지통 SceneTrashView 패턴 재사용) =====
// 전역 오버레이 — App.tsx 가 appState.projectTrashOpen 일 때만 마운트하고, 창(ModalOverlay size m·toolbar)은
// 이 컴포넌트가 직접 그린다(2026-11-14 오버레이 묶음 B — 머리 줄은 useTrashListPanel 의 toolbar 슬롯).
export function ProjectTrashView({ onClose }: { onClose: () => void }) {
  // dir = 신 배치 휴지통 폴더(동명 구분용 내부 식별자 — 화면에 내지 않는다, S2)
  const [deletedProjects, setDeletedProjects] = useState<
    { name: string; deletedAt: number; dir?: string }[]
  >([]);
  const [loading, setLoading] = useState(false);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const items = await trashService.getDeletedProjects();
      setDeletedProjects(sortTrashNewestFirst(items));
    } catch (e) {
      appState.pushMessage(
        '휴지통 목록을 불러오지 못했습니다 (파일 접근 오류). 잠시 후 다시 시도해주세요.',
      );
      setDeletedProjects([]);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  // 목록 행 키: 신 배치는 폴더, 구 배치는 이름(구 배치는 같은 이름이 하나뿐).
  const rowKey = (item: { name: string; dir?: string }) => item.dir ?? item.name;
  // 같은 이름 휴지통 항목끼리 오래된 순 (2)(3)… 표시 번호
  const ordinals = trashDuplicateOrdinals(
    deletedProjects.map((p) => ({ key: rowKey(p), name: p.name, deletedAt: p.deletedAt })),
  );
  const displayName = (item: { name: string; dir?: string }) =>
    item.name + trashDuplicateSuffix(ordinals.get(rowKey(item)));
  const findItem = (key: string) => deletedProjects.find((p) => rowKey(p) === key);

  const handleRestore = async (key: string) => {
    const item = findItem(key);
    if (!item) return;
    try {
      // 같은 이름의 활성 프로젝트가 있으면(신 배치 동명 공존) 새 이름을 묻는다.
      const active = sessionService.list();
      const plan = planProjectRestore(item.name, active);
      let newName: string | undefined;
      if (plan.needsNewName && item.dir) {
        // 이름 규칙·중복은 입력 창 안에서 검사(실패해도 창 유지 — D2)
        const typed = await promptName({
          title: `같은 이름의 프로젝트 "${item.name}"이(가) 이미 있습니다.\n복원할 프로젝트의 새 이름을 입력해 주세요.`,
          initial: plan.defaultName,
          ...projectNameRules(sessionService),
        });
        if (!typed) return;
        newName = typed;
      }
      // 복원 관문(2026-11-03): 즐겨찾기·북마크·썸네일 재적용과 목록 재스캔까지 한다. 되돌리기 기록(2차 P1-b — 되돌림 = 다시 휴지통으로)
      const result = await restoreProjectRecorded(item.name, {
        dir: item.dir,
        newName,
      });
      appState.pushMessage(
        projectRestoreResultText(displayName(item), newName, result.sidecarFailed),
      );
      await refresh();
    } catch (e: any) {
      appState.pushMessage(e.message || '프로젝트 복원에 실패했습니다.');
    }
  };

  const handlePermanentDelete = (key: string) => {
    const item = findItem(key);
    if (!item) return;
    const shown = displayName(item);
    appState.pushDialog({
      type: 'confirm',
      ...deleteConfirmText({ kind: 'project', name: shown, outcome: 'permanent' }),
      callback: async () => {
        // 일괄 작업 잠금(2026-07-18): 프로젝트 폴더 삭제는 무거워(수천 파일 가능)
        // 진행 중 다른 조작이 겹치면 렉/오류 여지 — 전체화면 잠금으로 차단.
        appState.setProgressDialog({
          text: '프로젝트 영구 삭제 중...',
          done: 0,
          total: 1,
        });
        try {
          await trashService.permanentlyDeleteProject(item.name, item.dir);
          appState.pushMessage(`프로젝트 "${shown}"이(가) 영구 삭제되었습니다.`);
        } catch (e: any) {
          appState.pushMessage(e?.message || '프로젝트 영구 삭제에 실패했습니다.');
        } finally {
          appState.setProgressDialog(undefined);
        }
        await refresh();
      },
    });
  };

  const handleEmptyAll = () => {
    appState.pushDialog({
      type: 'confirm',
      ...deleteConfirmText({
        kind: 'project',
        count: deletedProjects.length,
        outcome: 'permanent',
        extra: EMPTY_TRASH_EXTRA,
      }),
      callback: async () => {
        // 일괄 작업 잠금(2026-07-18): 저사양(특히 모바일) 보호 — finally 해제 보장
        const lockText = '프로젝트 휴지통 비우는 중...';
        const targets = deletedProjects.slice();
        const total = targets.length;
        let done = 0;
        const thrown = new Set<string>();
        appState.setProgressDialog({ text: lockText, done, total });
        try {
          for (const p of targets) {
            try {
              await trashService.permanentlyDeleteProject(p.name, p.dir);
            } catch (e) {
              console.error('프로젝트 영구 삭제 실패:', p.name, e);
              thrown.add(rowKey(p));
            }
            appState.setProgressDialog({ text: lockText, done: ++done, total });
          }
        } finally {
          appState.setProgressDialog(undefined);
        }
        // 개별 실패를 세어 결과를 알린다 — 예외 또는 비운 뒤에도 휴지통에 남은 항목(활성 폴더 보호 등, X13)
        let left: Set<string> | undefined;
        try {
          left = new Set((await trashService.getDeletedProjects()).map(rowKey));
        } catch (e) {
          left = undefined;
        }
        const failedNames = targets
          .filter((p) => thrown.has(rowKey(p)) || left?.has(rowKey(p)))
          .map((p) => displayName(p));
        reportEmptyResult('프로젝트 휴지통', total, failedNames);
        await refresh();
      },
    });
  };

  // 목록 표시는 씬 휴지통과 같은 공용 패널(2026-10-02 T1 — 개수 제한 없음·개수/모두 비우기 머리 줄 고정,
  // 2026-11-14 묶음 B — 머리 줄은 도구줄 슬롯).
  const { toolbar, body } = useTrashListPanel({
    loading,
    notice: trashNoticeText('project'),
    rows: deletedProjects.map((item) => ({
      key: rowKey(item),
      // 같은 이름이 여럿이면 강조 색 (2)(3) 접미사로 구분(내부 폴더 id 는 숨김, S2)
      title: (
        <>
          📁 {item.name}
          <TrashNameBadge
            text={trashDuplicateSuffix(ordinals.get(rowKey(item))).trim()}
            tone="orange"
          />
        </>
      ),
      // 남은 기한(2026-12-12 휴지통 표시 통일) — 프로젝트는 지우지 않고 앱을 켤 때 묻는다. 시각을 모르면 적지 않는다.
      subtitle:
        `삭제일 · ${formatTrashDate(item.deletedAt)}` +
        ((left) => (left ? ` · ${left}` : ''))(
          projectTrashDaysLeftText(trashDaysLeftFor(item.deletedAt, Date.now(), PROJECT_RETENTION_DAYS)),
        ),
    })),
    onRestore: handleRestore,
    onPermanentDelete: handlePermanentDelete,
    onEmptyAll: handleEmptyAll,
  });
  return (
    <ModalOverlay isOpen onClose={onClose} title="🗑️ 프로젝트 휴지통" size="m" toolbar={toolbar}>
      {body}
    </ModalOverlay>
  );
}

// variant='bar'(기본): 하단/상단 바용 가로 툴바(레거시). 'sidebar': 프로젝트 사이드 바용
// 세로 아이콘 스택 — bar 와 동일하게 레지스트리+resolveToolbarView 가 배치를 결정하며
// (⋯메뉴·드래그 재배열 포함), 프로젝트 선택기만 빠진다(사이드 바 상단 존이 대체).
// side: 사이드 바의 도킹 방향 — ⋯ 팝오버가 화면 안쪽으로 펼쳐지게 정렬을 정한다.
// mobileLead(2026-09-20): 모바일 상단 바 2줄 배치용 슬롯. TobBar 가 환경설정 버튼과 계정 표기
// (Anlas/로그인필요)를 넘기면 1줄째 = [환경설정][계정 표기][프로젝트 선택], 2줄째 = 전체 폭
// [버튼 전부(상단 행 버튼 포함, 가로 스크롤+화살표 힌트)] 로 배치한다. 360px 폭에서 2줄째가
// 선택기 아래 좁은 구역에 갇혀 버튼이 잘리던 문제의 해결. 슬롯이 없으면 기존 배치 그대로.
const SessionSelect = observer(({ variant = 'bar', side = 'left', mobileLead }: { variant?: 'bar' | 'sidebar'; side?: 'left' | 'right'; mobileLead?: React.ReactNode }) => {
  const [shelfOpen, setShelfOpenState] = useState(loadV2ShelfOpen);
  const setShelfOpen = (open: boolean) => {
    setShelfOpenState(open);
    saveV2ShelfOpen(open);
  };
  const [sessionNames, setSessionNames] = useState<string[]>([]);
  // 프로젝트 바 ⋯(더보기) 오버플로 메뉴
  const [showProjectMenu, setShowProjectMenu] = useState(false);
  // 적용된 캐릭터 프리셋 칩의 팝오버(W4 다중 적용 — 목록·개별 해제)
  const [showPresetPopover, setShowPresetPopover] = useState(false);
  // Esc·Android 뒤로 가기로 팝오버만 닫기(닫기 관문, 2026-10-03 U1·X6)
  useBackLayer(showPresetPopover, () => setShowPresetPopover(false));
  // 팝오버 내 일괄 해제용 체크 선택 (팝오버를 열 때마다 초기화)
  const [presetClearSel, setPresetClearSel] = useState<Set<string>>(
    () => new Set(),
  );
  // 팝오버 적응 배치(W2 팝오버 패턴): 프로젝트 툴바가 상단(컴팩트)·하단·사이드
  // 어디에 있어도 화면 밖으로 나가지 않게 — 앵커(칩) 아래 우선, 여유 없으면 위,
  // 뷰포트 8px 클램프. 측정 전에는 visibility:hidden 으로 깜빡임 방지.
  const presetChipRef = React.useRef<HTMLDivElement | null>(null);
  const presetPopRef = React.useRef<HTMLDivElement | null>(null);
  const [presetPopPos, setPresetPopPos] = useState<{
    left: number;
    top: number;
  } | null>(null);
  React.useLayoutEffect(() => {
    if (!showPresetPopover) {
      if (presetPopPos) setPresetPopPos(null);
      return;
    }
    const anchor = presetChipRef.current?.getBoundingClientRect();
    const pop = presetPopRef.current?.getBoundingClientRect();
    if (!anchor || !pop) return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let top = anchor.bottom + 4;
    if (top + pop.height > vh - 8) top = anchor.top - pop.height - 4;
    top = Math.max(8, Math.min(top, vh - pop.height - 8));
    const left = Math.max(8, Math.min(anchor.left, vw - pop.width - 8));
    // 매 렌더 실행되는 훅이라 실제 변화가 있을 때만 set (무한 루프 방지)
    if (
      !presetPopPos ||
      Math.abs(presetPopPos.left - left) > 0.5 ||
      Math.abs(presetPopPos.top - top) > 0.5
    ) {
      setPresetPopPos({ left, top });
    }
  });
  // 툴바 버튼 드래그 재배치 (클래식 툴바에선 비활성)
  const toolbarDrag = useToolbarDragState('project');
  const toolbarDragActive = toolbarDrag.active;
  const { drop: toolbarRowDrop, isOver: toolbarRowOver } =
    useToolbarRowDrop('project', 'project');
  // PC 가로 바 반응형 3단계(2026-11-10 아이콘 직관화 묶음 1, SPEC_GUIDE §6 「프로젝트 바 라벨 병행」):
  // ① 글자+아이콘 → ② 아이콘만 → ③ 넘침(기존 줄바꿈·⋯ 규칙). 모바일(클래식·V2)과 사이드 바(w-12 세로)는
  // 측정하지 않고 ② 고정 — 글자가 물리적으로 들어갈 폭이 없다.
  const pcBar = variant === 'bar' && !isMobile;
  const { rowRef: projectBarRef, stage: projectBarStage } = useProjectBarStage(pcBar);
  const setProjectRowRef = useCallback(
    (el: HTMLDivElement | null) => {
      projectBarRef.current = el;
      (toolbarRowDrop as unknown as (node: HTMLDivElement | null) => void)(el);
    },
    [projectBarRef, toolbarRowDrop],
  );
  useEffect(() => {
    const onListUpdated = () => {
      // 숨김 씬 템플릿 제외 (씬 템플릿 개편 2026-07-18)
      setSessionNames(
        templateService.filterVisibleProjects(sessionService.list()),
      );
    };
    onListUpdated();
    sessionService.addEventListener('listupdated', onListUpdated);
    // 숨김 목록이 바뀌면(지정 목록 로드·다른 창 저장 재로드 — 2026-11-18 T4) 다시 거른다. listupdated 만 보면 낡은 목록을 든다
    const disposeHidden = reaction(() => templateService.hiddenNames, onListUpdated);
    return () => {
      sessionService.removeEventListener('listupdated', onListUpdated);
      disposeHidden();
    };
  }, []);
  const selectSession = (opt: Option<string>) => {
    (async () => {
      const session = await sessionService.get(opt.value);
      if (session) {
        appState.curSession = session;
        pushRecentProject(opt.value);
      }
    })();
  };

  // ── 프로젝트 바 버튼 바인딩: 레지스트리 id → 실제 버튼 노드 ──
  // 구성·배치는 TOOLBAR_VIEW_MAIN 의 'project' 영역 + resolveToolbarView 가 결정한다.
  // 프로젝트 버튼은 전부 portable(shared)로 승격됨 — 로컬 전용 노드는 없다.
  const toolbarButtons: Record<string, React.ReactNode> = {};
  // portable 공유 버튼(add-session·delete-session·project-trash·backup-import·backup-export·
  // character-presets·piece-editor) — 크로스 영역 렌더용.
  // 프로젝트 바는 모바일 아이콘 축약 개념이 없어 mobileIcon=false(현 렌더와 동일).
  // variant='project': 타 영역발 버튼도 프로젝트 바 표준(무배경 icon-button)으로 적응.
  // 사이드 바(w-12 세로 스택)는 텍스트 버튼이 안 들어가므로 아이콘 축약(iconOnly).
  // 인라인 버튼만 단계에 따라 글자(labels) — ⋯ 메뉴 행은 이름이 따로 붙으므로 종전 아이콘 노드(menuShared).
  const shared = portableToolbarButtons({
    mobileIcon: false,
    variant: 'project',
    iconOnly: variant === 'sidebar',
    labels: pcBar ? (projectBarStage === 'label' ? 'show' : 'measure') : undefined,
  });
  const menuShared = pcBar
    ? portableToolbarButtons({
        mobileIcon: false,
        variant: 'project',
      })
    : shared;
  const buttonNode = (id: string): React.ReactNode =>
    toolbarButtons[id] ?? shared[id];
  const menuButtonNode = (id: string): React.ReactNode =>
    toolbarButtons[id] ?? menuShared[id];

  // 사용자 설정(appState.uiToolbar, observable)에 따라 인라인/⋯메뉴 배치 결정.
  // 편집 모드 v2: resolveToolbarView 가 전 영역을 해석 → 이 컴포넌트의 'project' 영역만 사용.
  // 동반 슬롯에 배정된 버튼은 파생 숨김(이동 의미론) — 툴바 표면에서 사라지고 프리셋
  // 에디터 호스트 행 옆으로 이동한다(uiToolbar 데이터는 불변, 제외 집합 필터).
  const projectView = resolveToolbarView(
    TOOLBAR_VIEW_MAIN,
    appState.uiToolbar,
    isMobile,
    companionAssignedIds(appState.companionSlotsView),
  );
  const projectAreaResolved = projectView.find((a) => a.area === 'project');
  const toolbarLayout = {
    inline: projectAreaResolved?.inline ?? [],
    menu: projectAreaResolved?.menu ?? [],
  };
  // 커스터마이징 이름(레지스트리 라벨) 조회용 — 크로스 영역 id(portable)의
  // 이름도 표시해야 하므로 View 전체 레지스트리에서 찾는다.
  const projectName = (id: string) => {
    for (const { registry } of TOOLBAR_VIEW_MAIN) {
      const found = registry.find((b) => b.id === id);
      if (found) return found.name;
    }
    return id;
  };


  // ── 적용된 캐릭터 프리셋 칩의 팝오버 (bar/sidebar 공용) ──
  // 적응형 fixed 배치(위 useLayoutEffect)라 칩이 상단/하단/사이드 어디에 있어도 동작.
  const togglePresetPopover = () =>
    setShowPresetPopover((v) => {
      if (!v) setPresetClearSel(new Set());
      return !v;
    });
  const presetPopover = showPresetPopover && (
    <>
      {/* 바깥 클릭 닫기용 투명 백드롭 */}
      <div
        className="fixed inset-0"
        style={{ zIndex: 'var(--z-context-menu)' }}
        onClick={() => setShowPresetPopover(false)}
      />
      <div
        ref={presetPopRef}
        className="fixed w-56 bg-[var(--c-zone)] border line-color rounded-lg shadow-xl overflow-hidden"
        style={{
          zIndex: 'var(--z-context-menu)',
          left: presetPopPos?.left ?? 0,
          top: presetPopPos?.top ?? 0,
          visibility: presetPopPos ? 'visible' : 'hidden',
        }}
      >
        <div className="px-3 py-1.5 text-xs font-semibold text-muted border-b line-color">
          적용된 캐릭터 프리셋
        </div>
        {appState.appliedCharacterPresetNames.map((name) => (
          <div
            key={name}
            className="flex items-center gap-2 px-3 py-1.5 text-sm text-default hover:bg-gray-100 dark:hover:bg-slate-700 cursor-pointer"
            onClick={() => {
              // 행 클릭 = 일괄 해제용 체크 토글
              setPresetClearSel((prev) => {
                const next = new Set(prev);
                if (next.has(name)) next.delete(name);
                else next.add(name);
                return next;
              });
            }}
          >
            <input
              type="checkbox"
              checked={presetClearSel.has(name)}
              readOnly
              className="setting-check pointer-events-none"
            />
            <FaUserAlt
              className="flex-none text-green-600 dark:text-green-400"
              size={11}
            />
            <span className="flex-1 truncate">{name}</span>
            <Tooltip content="이 프리셋 해제 (연결 항목 함께 제거)">
              <button
                className="flex-none text-muted hover:text-red-500 dark:hover:text-red-400 p-0.5"
                onClick={(e) => {
                  e.stopPropagation();
                  appState.removeAppliedCharacterPreset(name);
                  setPresetClearSel((prev) => {
                    const next = new Set(prev);
                    next.delete(name);
                    return next;
                  });
                  if (appState.appliedCharacterPresetNames.length === 0) {
                    setShowPresetPopover(false);
                  }
                }}
              >
                <FaTimes size={14} />
              </button>
            </Tooltip>
          </div>
        ))}
        {presetClearSel.size > 0 && (
          <button
            className="w-full px-3 py-1.5 text-xs text-left font-medium text-red-500 dark:text-red-400 hover:bg-gray-100 dark:hover:bg-slate-700 border-t line-color"
            onClick={() => {
              appState.removeAppliedCharacterPresets(
                appState.appliedCharacterPresetNames.filter((n) =>
                  presetClearSel.has(n),
                ),
              );
              setPresetClearSel(new Set());
              if (appState.appliedCharacterPresetNames.length === 0) {
                setShowPresetPopover(false);
              }
            }}
          >
            선택 {presetClearSel.size}개 해제
          </button>
        )}
        {appState.appliedCharacterPresetNames.length > 1 && (
          <button
            className="w-full px-3 py-1.5 text-xs text-left text-muted hover:text-red-500 dark:hover:text-red-400 hover:bg-gray-100 dark:hover:bg-slate-700 border-t line-color"
            onClick={() => {
              appState.clearAppliedCharacterPreset();
              setShowPresetPopover(false);
            }}
          >
            모두 해제
          </button>
        )}
      </div>
    </>
  );

  // 읽기 전용 미러 배지(같은 프로젝트 중복 열기) — 현재 프로젝트가 이 창에서 미러로
  // 열려 있을 때만. 좁은 폭에서 레이아웃을 밀지 않게 flex-none+truncate. 앰버 계열
  // (양 테마 지정) — 색 하드코딩 없이 기존 칩 팔레트 클래스 사용.
  const isMirrorCur =
    !!appState.curSession && sessionService.isMirror(appState.curSession.name);
  const mirrorTooltip =
    '읽기 전용 미러: 열람·비교·생성 예약·이미지 즐겨찾기·삭제만 가능하고, 그 외 편집은 저장되지 않습니다.';

  // 프로젝트 사이드 바(세로 스택) — bar 와 동일한 레지스트리 해석 결과(toolbarLayout)를
  // 세로로 렌더한다: 인라인/⋯메뉴/숨김·순서 커스터마이징과 편집 모드 드래그 재배열까지
  // 전부 반영(프로젝트 툴바 버튼 최종 이관). 버튼 노드는 위 정의를 재사용.
  // (프로젝트 휴지통 모달은 전역 오버레이 App.tsx 로 이관됨)
  if (variant === 'sidebar') {
    return (
      <div
        ref={toolbarRowDrop as any}
        className={`w-full flex flex-col items-center gap-1.5${toolbarRowHighlightClass(toolbarDrag, toolbarRowOver)}`}
      >
        {/* 읽기 전용 미러 배지 (컴팩트: 아이콘) */}
        {isMirrorCur && (
          <Tooltip content={mirrorTooltip}>
            <div className="flex-none w-9 h-9 rounded-lg bg-amber-100 dark:bg-amber-900 flex items-center justify-center">
              <FaEye className="text-amber-700 dark:text-amber-300" size={14} />
            </div>
          </Tooltip>
        )}
        {/* 적용된 캐릭터 프리셋 칩 (컴팩트: 아이콘+개수 배지) — bar 와 같은 팝오버 공유 */}
        {appState.appliedCharacterPresetNames.length > 0 && (
          <div ref={presetChipRef} className="relative titlebar-no-drag">
            <Tooltip
              content={`적용된 캐릭터 프리셋: ${appState.appliedCharacterPresetNames.join(', ')}`}
            >
              <button
                className="relative w-9 h-9 rounded-lg bg-green-100 dark:bg-green-900 flex items-center justify-center clickable"
                onClick={togglePresetPopover}
              >
                <FaUserAlt
                  className="text-green-600 dark:text-green-400"
                  size={14}
                />
                {appState.appliedCharacterPresetNames.length > 1 && (
                  <span className="absolute -top-1 -right-1 bg-green-700 text-white count-badge">
                    {appState.appliedCharacterPresetNames.length}
                  </span>
                )}
              </button>
            </Tooltip>
            {presetPopover}
          </div>
        )}
        {toolbarLayout.inline.map((id, i) => (
          <DraggableToolbarButton
            key={id}
            group="project"
            id={id}
            name={projectName(id)}
            area="project"
            index={i}
            orientation="v"
            disabled={!!appState.uiToolbar.classic}
          >
            {buttonNode(id)}
          </DraggableToolbarButton>
        ))}
        {(toolbarLayout.menu.length > 0 || toolbarDragActive) && (
          <div className="relative">
            <ToolbarMenuDropTarget group="project" area="project">
              <Tooltip content="더보기">
                <button
                  data-project-toolbar-more=""
                  className={`icon-button touch-hit relative mx-1${toolbarLayout.menu.length === 0 ? ' opacity-40' : ''}`}
                  onClick={() => {
                    if (toolbarLayout.menu.length > 0)
                      setShowProjectMenu(!showProjectMenu);
                  }}
                >
                  <FaEllipsisH size={18} />
                </button>
              </Tooltip>
            </ToolbarMenuDropTarget>
            <ToolbarOverflowMenu
              isOpen={showProjectMenu}
              onClose={() => setShowProjectMenu(false)}
              title="프로젝트 메뉴"
              align={side === 'right' ? 'right' : 'left'}
              group="project"
              dndType={
                appState.uiToolbar.classic ? undefined : toolbarDndType('project')
              }
              items={toolbarLayout.menu.map((id) => ({
                id,
                name: projectName(id),
                node: menuButtonNode(id),
              }))}
            />
          </div>
        )}
        {/* 프로젝트 탐색은 레지스트리 편입(④) — toolbarLayout 인라인/⋯로 렌더 */}
        <ToolbarHideZone group="project" />
      </div>
    );
  }

  // 모바일 상단 행 분리(MOBILE_PROJECT_TOPROW_IDS 참조) — 프로젝트 선택기 옆 남는 폭에
  // 넣어 기본 배치가 2줄 안에 스크롤 없이 다 보이게 한다. 인라인 배치인 id 만 대상
  // (메뉴/숨김 이동 시 자연 소멸), classic 은 이전 배치 계약 유지를 위해 제외.
  const topRowIds =
    isMobile && !appState.uiToolbar.classic
      ? toolbarLayout.inline.filter((id) =>
          MOBILE_PROJECT_TOPROW_IDS.includes(id),
        )
      : [];
  const clusterIds = topRowIds.length
    ? toolbarLayout.inline.filter((id) => !topRowIds.includes(id))
    : toolbarLayout.inline;
  const mobileTwoRow = isMobile && !appState.uiToolbar.classic && !!mobileLead;
  // 모바일 V2: 2줄째(프로젝트 도구)는 접어 두고 ⋯ 로 제자리에서 펼치는 선반. 드문 조작이라 평소에는 한 줄만 쓴다.
  // 버튼 구성·순서·동작은 클래식 2줄째 그대로(새 화면 없음). 단 프롬프트조각은 탭 위 상단 줄에 자리가 있으므로 선반에서 뺀다.
  // 펼침 상태는 앱을 다시 켜도 기억한다(models/mobileV2.ts).
  const v2Shelf = mobileTwoRow && isV2('main');
  // 2줄 배치에서는 상단 행 버튼(그리드·휴지통)도 2줄째 맨 앞으로 내려 한 줄에 모은다.
  const row1TopIds = mobileTwoRow ? [] : topRowIds;
  const row2IdsAll = mobileTwoRow ? [...topRowIds, ...clusterIds] : clusterIds;
  const row2Ids = v2Shelf ? row2IdsAll.filter((id) => id !== 'piece-editor') : row2IdsAll;
  // PC 가로 바만 영역 바닥 선(2026-11-10 묶음 1-b, SPEC_GUIDE §6 「프로젝트 바 영역 바닥 선」). 모바일 2줄째는 가로 스크롤
  // (overflow-x-auto 가 세로도 잘라 버튼 밖 선이 잘리거나 세로 스크롤이 생김)이라, 사이드 바는 세로 스택이라 끈다.
  const {
    ref: clusterScrollRef,
    hint: clusterScrollHint,
    onScroll: updateClusterScrollHint,
  } = useHScrollHint<HTMLSpanElement>();

  return (
    // 행 전체가 드롭 타깃 — 메뉴에서 끌어다 놓으면 인라인 고정(pinned)
    <div
      ref={setProjectRowRef}
      data-project-bar-stage={pcBar ? projectBarStage : undefined}
      className={`flex gap-2 items-center w-full flex-wrap${toolbarRowHighlightClass(toolbarDrag, toolbarRowOver)}`}
    >
      {/* 현재 적용된 캐릭터 프리셋 — 통합 칩 1개 + 팝오버(W4 다중 적용, 개별 해제) */}
      {appState.appliedCharacterPresetNames.length > 0 && (
        <div
          ref={presetChipRef}
          className="relative titlebar-no-drag hidden md:block"
        >
          <Tooltip content={appState.appliedCharacterPresetNames.join(', ')}>
            <button
              className="flex items-center gap-1 px-2 py-1 bg-green-100 dark:bg-green-900 rounded-lg text-sm clickable"
              onClick={togglePresetPopover}
            >
              <FaUserAlt
                className="text-green-600 dark:text-green-400"
                size={12}
              />
              <span className="text-green-700 dark:text-green-300 max-w-24 truncate">
                {appState.appliedCharacterPresetNames.length === 1
                  ? appState.appliedCharacterPresetNames[0]
                  : `프리셋 ${appState.appliedCharacterPresetNames.length}개`}
              </span>
              <FaChevronDown
                className="text-green-600 dark:text-green-400"
                size={9}
              />
            </button>
          </Tooltip>
          {presetPopover}
        </div>
      )}

      {/* 프로젝트 선택 영역: 기본 = 버튼과 한 줄 공유(폭 변동은 truncate가 흡수, 최소폭 미달 시 버튼이 다음 줄로 래핑) / 클래식 = 모바일 1행 전체 */}
      {/* md:min-w-[13rem]: 좁은 창(W6 후속)에서 이 영역이 무한 축소(min-w-0)로 뭉개지는
          1순위였던 문제 수정 — 최소폭을 보장해 대신 뒤의 버튼들이 다음 줄로 래핑되게 한다. */}
      {/* data-pb-flex: 반응형 단계 측정에서 이 칸은 실제 폭 대신 최소 폭(13rem)으로 센다(flex-1 로 남는 폭을 채우므로) */}
      <div
        data-pb-flex=""
        className={`titlebar-no-drag flex items-center gap-1 ${
          appState.uiToolbar.classic
            ? 'w-full md:w-auto md:flex-1 md:min-w-[13rem] md:max-w-80 min-w-0'
            : 'flex-1 min-w-[9rem] md:min-w-[13rem] md:max-w-80'
        }`}
      >
        {mobileTwoRow && mobileLead}
        {appState.legacyProjectMode ? (
          <>
            <Tooltip content="프로젝트 목록(폴더)">
              <button
                className="icon-button flex-none bg-sky-100 dark:bg-sky-900/50 ring-1 ring-sky-300 dark:ring-sky-700"
                onClick={() => {
                  appState.projectDrawerOpen = true;
                }}
              >
                <FaBars size={16} />
              </button>
            </Tooltip>
            {/* 좁은 창(<lg) 다이어트 — 라벨 없어도 선택기 형태로 의미가 통한다 */}
            <span className="hidden lg:inline whitespace-nowrap text-sub">
              프로젝트:{' '}
            </span>
            <div className="flex-1 min-w-0">
              <DropdownSelect
                menuPlacement="top"
                selectedOption={appState.curSession?.name}
                options={
                  [...sessionNames]
                    .sort((a, b) => {
                      const aFav = sessionService.isFavorite(a);
                      const bFav = sessionService.isFavorite(b);
                      if (aFav !== bFav) return aFav ? -1 : 1;
                      return a.localeCompare(b);
                    })
                    .map((name) => ({
                      label: sessionService.isFavorite(name) ? '⭐ ' + name : name,
                      value: name,
                    }))
                }
                onSelect={selectSession}
              />
            </div>
          </>
        ) : (
          <>
            {/* PC: 라벨 14px·선택 버튼 32px(2026-11-19 PC 마감 — 종전 16px·34px) */}
            <span className="hidden lg:inline whitespace-nowrap text-sub md:text-sm">
              프로젝트:{' '}
            </span>
            <Tooltip content="프로젝트 목록 열기 (폴더 드로어)">
              <button
                className="flex-1 min-w-0 flex items-center gap-2 px-3 py-1.5 md:h-8 rounded-lg border border-sky-300 dark:border-sky-700 bg-sky-50 dark:bg-sky-900/40 text-default hover:bg-sky-100 dark:hover:bg-sky-900/70 transition-colors"
                onClick={() => {
                  appState.projectDrawerOpen = true;
                }}
              >
                <FaBars size={14} className="flex-none text-sky-500 dark:text-sky-300" />
                <span className="truncate flex-1 text-left text-sm">
                  {appState.curSession
                    ? (sessionService.isFavorite(appState.curSession.name) ? '⭐ ' : '') +
                      appState.curSession.name
                    : '프로젝트 선택'}
                </span>
                <FaChevronDown size={12} className="flex-none text-faint" />
              </button>
            </Tooltip>
          </>
        )}
        {/* 프로젝트 탐색은 레지스트리 편입(④) — 툴바 클러스터에서 렌더 */}
      </div>
      {/* 읽기 전용 미러 배지 — flex-none 으로 좁은 폭에서도 레이아웃을 밀지 않는다 */}
      {isMirrorCur && (
        <Tooltip content={mirrorTooltip}>
          <span className="flex-none titlebar-no-drag warn-badge max-w-[9rem]">
            <FaEye size={11} className="flex-none" />
            <span className="truncate">읽기 전용 미러</span>
          </span>
        </Tooltip>
      )}
      {/* 모바일 상단 행 버튼(topRowIds) — 선택기 옆 남는 폭에 고정 노출. flex-none 이라
          안 맞으면 통째로 다음 줄로 내려가며 사라지지 않는다. index 는 inline 원본
          순서를 유지해 드래그 드롭 앵커 계산이 어긋나지 않게 한다. */}
      {row1TopIds.length > 0 && (
        <span className="titlebar-no-drag flex items-center gap-2 flex-none">
          {row1TopIds.map((id) => (
            <DraggableToolbarButton
              key={id}
              group="project"
              id={id}
              name={projectName(id)}
              area="project"
              index={toolbarLayout.inline.indexOf(id)}
              disabled={!!appState.uiToolbar.classic}
            >
              {buttonNode(id)}
            </DraggableToolbarButton>
          ))}
        </span>
      )}
      {/* 툴바 버튼·⋯ 메뉴는 no-drag 그룹으로 묶는다 — 버튼은 조작되되, 이 그룹 밖의
          빈 공간(래퍼 여백·클러스터 사이)은 drag 로 남아 상단 바가 창 이동 핸들이 된다.
          모바일: 클러스터가 안 맞으면 바깥 flex-wrap 이 통째로 2줄째로 내리는
          기본 배치는 유지하고(flex-1/min-w-0 을 주면 1줄째 좁은 틈에 끼어 부자연 —
          2026-07-18 실기 피드백), 2줄째 전체 폭마저 초과하는 분량만 가로 스크롤
          (overflow-x-auto 는 flex 자동 최소폭을 0 으로 만들어 줄 폭에 맞게 수축됨). */}
      {/* 모바일 2줄 배치: 2줄째는 항상 전체 폭의 버튼 줄. 넘치면 가로 스크롤이고 가려진
          방향에 화살표 힌트(HScrollHint)를 띄운다. */}
      {/* 클래식 모바일: NAI 모델 퀵 전환 단일 토글(현재 계열 표시, 탭=다른 계열). V2 의 선반 손잡이와 같은 우상단 자리.
          세그먼트 대신 토글인 이유=프로젝트 선택 폭 보전(2026-09-26 사용자 결정). V2 는 시트 손잡이 줄에 세그먼트가 있어 여기 없음. */}
      {mobileTwoRow && !v2Shelf && (
        <Tooltip content="NAI 모델 전환 (탭하면 4.5 ↔ 5)">
          <ModelFamilySwitch variant="toggle" className="titlebar-no-drag flex-none" />
        </Tooltip>
      )}
      {v2Shelf && (
        <Tooltip content={shelfOpen ? '프로젝트 도구 접기' : '프로젝트 도구 펼치기'}>
          <button
            type="button"
            aria-label={shelfOpen ? '프로젝트 도구 접기' : '프로젝트 도구 펼치기'}
            aria-expanded={shelfOpen}
            data-guide-project-shelf=""
            className={`titlebar-no-drag icon-button touch-hit relative flex-none ${shelfOpen ? 'back-sky' : ''}`}
            onClick={() => setShelfOpen(!shelfOpen)}
          >
            {shelfOpen ? <FaChevronUp size={14} /> : <FaChevronDown size={14} />}
          </button>
        </Tooltip>
      )}
      <div
        className={mobileTwoRow ? 'w-full min-w-0 flex items-center' : 'contents'}
        style={v2Shelf && !shelfOpen ? { display: 'none' } : undefined}
      >
      <div className={isMobile ? 'relative min-w-0 max-w-full' : 'contents'}>
      <span
        ref={clusterScrollRef}
        onScroll={isMobile ? updateClusterScrollHint : undefined}
        // 2줄 배치는 버튼 8개가 360px 한 줄에 들어가도록 간격을 6px 로(터치 판정 36px 끼리는 겹치지 않음)
        // PC 바닥 선(2026-11-10 아이콘 직관화 묶음 1-b, 사용자 결정: 그룹·색 없이 버튼마다 개별 선) — App.css .pb-lines
        className={`titlebar-no-drag flex items-center ${mobileTwoRow ? 'gap-1.5' : 'gap-2'}${pcBar ? ' pb-lines' : ''}${
          isMobile
            ? ' flex-nowrap overflow-x-auto no-scrollbars max-w-full [&>*]:flex-none'
            : ''
        }`}
      >
      {row2Ids.map((id) => (
        <DraggableToolbarButton
          key={id}
          group="project"
          id={id}
          name={projectName(id)}
          area="project"
          index={toolbarLayout.inline.indexOf(id)}
          disabled={!!appState.uiToolbar.classic}
        >
          {buttonNode(id)}
        </DraggableToolbarButton>
      ))}
      {(toolbarLayout.menu.length > 0 || toolbarDragActive) && (
        // 메뉴가 비어도 드래그 중엔 반투명 유령 ⋯(드롭 타깃)로 나타난다
        <div className="relative">
          <ToolbarMenuDropTarget group="project" area="project">
            <Tooltip content="더보기">
              <button
                data-project-toolbar-more=""
                className={`icon-button touch-hit relative mx-1${toolbarLayout.menu.length === 0 ? ' opacity-40' : ''}`}
                onClick={() => {
                  if (toolbarLayout.menu.length > 0)
                    setShowProjectMenu(!showProjectMenu);
                }}
              >
                <FaEllipsisH size={18} />
              </button>
            </Tooltip>
          </ToolbarMenuDropTarget>
          <ToolbarOverflowMenu
            isOpen={showProjectMenu}
            onClose={() => setShowProjectMenu(false)}
            title="프로젝트 메뉴"
            dropUp
            group="project"
            dndType={
              appState.uiToolbar.classic ? undefined : toolbarDndType('project')
            }
            items={toolbarLayout.menu.map((id) => ({
              id,
              name: projectName(id),
              node: menuButtonNode(id),
            }))}
          />
        </div>
      )}
      </span>
      {isMobile && clusterScrollHint.left && (
        <HScrollHintArrow side="left" surface="var(--c-surface)" />
      )}
      {isMobile && clusterScrollHint.right && (
        <HScrollHintArrow side="right" surface="var(--c-surface)" />
      )}
      </div>
      </div>
      <ToolbarHideZone group="project" />
    </div>
  );
});

export default SessionSelect;
