import { canStartSelectionBox, mainSceneDragSurface, isOnNativeScrollbar } from '../models/dragSelection';
import { isSceneSelected, selectedCountForType } from '../models/sceneSelection';
import SceneQueueMenu from './SceneQueueMenu';
import {
  Fragment,
  ReactNode,
  forwardRef,
  memo,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useCallback,
} from 'react';
import {
  FaCheck,
  FaChevronDown,
  FaPen,
  FaSearch,
  FaStar,
  FaTimes,
  FaToggleOn,
} from 'react-icons/fa';
import { ActionIcon } from './ActionIcon';
import { createPortal } from 'react-dom';
import { useDrag, useDrop } from 'react-dnd';
import { getEmptyImage } from 'react-dnd-html5-backend';
import { useContextMenu } from 'react-contexify';
import { v4 } from 'uuid';
import { observer } from 'mobx-react-lite';
import { reaction, runInAction } from 'mobx';
import { FloatView } from './FloatView';
import { SceneModeHeaderPortal } from './SceneModeHeader';
import {
  planCloseEditor,
  planShowImages,
  type SceneScreenState,
} from '../models/sceneModeSwitch';
import ModalOverlay from './ModalOverlay';
import SceneEditor from './SceneEditor';
import Tournament from './Tournament';
import ResultViewer from './ResultViewer';
import InPaintEditor from './InPaintEditor';
import ImageReview from './ImageReview';
import ShortcutCheatsheet from './ShortcutCheatsheet';
import SceneQuickPromptModal from './SceneQuickPromptModal';
import { base64ToDataUri } from './BrushTool';
import SceneSelector from './SceneSelector';
import Tooltip from './Tooltip';
import { ButtonNameSlot, useButtonNameStage } from './ToolbarButtonName';
import SceneTotalsBadge from './SceneTotalsBadge';
import SizeSlider from './SizeSlider';
import {
  SCENE_CARD_FIXED_HEIGHT_VAR,
  SIZE_SLIDER_TEXT,
  effectiveSceneCardPercent,
  sceneCardFixedHeightPx,
  sceneCardMinWidthPx,
} from '../models/sizeSlider';
import { BUTTON_NAME_GAP_ICON_PX, BUTTON_NAME_GAP_LABEL_PX } from '../models/buttonNameStage';
import { HScrollHintArrow, useHScrollHint } from './HScrollHint';
import { ImageOptimizeMethod } from '../backend';
import {
  isMobile,
  gameService,
  sessionService,
  imageService,
  taskQueueService,
  backend,
  localAIService,
  zipService,
  workFlowService,
  trashService,
  promptService,
} from '../models';
import {
  getMainImage,
  dataUriToBase64,
} from '../models/ImageService';
import { copyImageToOriginalRecorded } from '../models/deleteUndo';
import { setImageFavorites, toggleImageFavorite } from '../models/imageStateUndo';
import { queueWorkflow } from '../models/TaskQueueService';
import {
  addSceneToQueue,
  addScenesToQueue,
  queueArtistBreakdown,
  applyArtistPrefixBatch,
  queueScene,
} from '../models/sceneQueueActions';
import {
  GenericScene,
  ContextMenuType,
  Scene,
  InpaintScene,
  Session,
} from '../models/types';
import { extractPromptDataFromBase64 } from '../models/util';
import {
  applyImageResolution,
  inpaintSceneResolutionFields,
  paidResolutionNotice,
  resolutionFromImage,
  workflowUsesImageResolution,
} from '../models/inpaintResolution';
import { IMPORT_IMAGE_ACCEPT } from '../models/imageFormats';
import CaptureDialog from './CaptureDialog';
import { SceneImageView, SceneImageViewHandle, SceneViewModeControl } from './SceneImageView';
import {
  buildSceneViewModeMenu,
  normalizeSceneViewMode,
  registerSceneRevealer,
  sceneViewModeOf,
  setSceneViewMode,
  SCENE_VIEW_TEXT,
} from '../models/sceneImageView';
import {
  buildSceneCaptureContent,
  captureSceneHasContent,
  pickRandomSubset,
  captureAspectForCardStyle,
  captureFileStem,
  CaptureOptions,
  CapturePlan,
  CaptureSceneScope,
  CAPTURE_TEXT,
  defaultCaptureSceneScope,
  planCapture,
  rectsOverlap,
} from '../models/captureSheet';
import { captureSceneData, capturePixelLimit, runCaptureSheet } from '../models/captureSheetRun';
import { platform } from '../models/platform';
import {
  SCENE_TOOLBAR_MORE_LABEL,
  TOOLBAR_GROUP_OTHER,
  TOOLBAR_GROUP_OTHER_HINT,
  TOOLBAR_VIEW_MAIN,
  groupToolbarIds,
  resolveToolbarView,
  sceneToolbarLabelOf,
} from '../models/uiLayout';
import { companionAssignedIds } from '../models/companionSlots';
import ToolbarOverflowMenu from './ToolbarOverflowMenu';
import { V2MainRow, V2SlotDef, V2TierRows } from './MobileV2Bars';
import { useV2Slot } from './useV2Slot';
import { isV2, V2_TOP_PIECE_SLOT_ID, V2_TOP_SLOT_ID } from '../models/mobileV2';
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
import { appState, SceneSelectorItem } from '../models/AppService';
import { registerSceneSelectorHost } from '../models/sceneSelectorHost';
import { splitNameLines, validateNameLines } from '../models/nameInput';
import { newGenerationSceneJSON, newSceneResolutionFields } from '../models/sceneArrange';
import {
  createInpaintPreset,
  prepareMirrorCanvas,
} from '../models/workflows/SDWorkFlow';
import { oneTimeFlowMap, oneTimeFlows } from '../models/workflows/OneTimeFlows';
import {
  getSceneSeedGroupInfo,
  MAX_NAI_SEED,
  setSceneSeedGroupSeed,
} from '../models/sceneSeedGroups';
import type { SeedGroupScene } from '../models/sceneSeedGroups';
import {
  activeCombinationPieceKeys,
  allCombinationPieceKeys,
  applyCombinationPieceSelection,
  combinationCountForSelection,
  selectionHasEveryCombinationColumn,
} from '../models/combinationSelection';
import CompactCombinationPieces from './CompactCombinationPieces';
import { backStackService } from '../models/BackStackService';
import { recordSceneOrder } from '../models/sceneOrderUndo';
import { mirrorImageHooks, recordScenesCreated, sceneInSession, toggleSceneBookmarkRecorded } from '../models/sceneStructureUndo';
import { editVariantFields, VARIANT_RESOLUTION_KEYS } from '../models/variantSceneUndo';
import { currentImageMatches } from '../models/variantImageSame';
import { UNDO_TEXT } from '../models/undoService';
import { UNDO_BAR_HEIGHT_PX } from './UndoBarSlot';
import { editSceneFields, editSeedGroups } from '../models/sceneFieldUndo';
import { registerEditingScene } from '../models/sceneEditingRegistry';
import {
  askVariantPromptLayout,
  canChooseComboMode,
  chooseNewVariantCombo,
  COMBO_SOURCE_TEXT,
  emptyCombo,
  prepareComboContext,
} from '../models/comboSource';
import type { ComboContext } from '../models/comboSource';

// createMissingPiecesForSession / queueScene 는 models/sceneQueueActions.ts 로 이전
// (AppContextMenu 우클릭 메뉴와 공유 — 중복 제거)

// 드래그 중인 카드와 같은 종류(탭)의 선택만, 그 탭의 표시 순서로 돌려준다.
// 일반/변형 씬은 이름이 겹칠 수 있어 종류를 섞어 조회하지 않는다(sceneSelection.ts).
function getSelectedSceneNames(
  session: Session,
  type: 'scene' | 'inpaint',
): string[] {
  if (appState.selectedScenesType !== type) return [];
  return session
    .getScenes(type)
    .filter((s) => appState.selectedScenes.has(s.name))
    .map((s) => s.name);
}

interface SceneSeedGroupBadgeProps {
  session: Session;
  // 이미지생성 씬·변형 씬(2026-11-03) 공통 — 그룹·이름표는 씬 종류(탭)별
  scene: SeedGroupScene;
}

const SCENE_SEED_GROUP_COLOR_CLASSES = [
  'btn-solid-sky',
  'btn-solid-purple',
  'btn-solid-green',
  'btn-solid-orange',
  'btn-solid-indigo',
  'btn-solid-red',
  'btn-solid-yellow',
] as const;

const SceneSeedGroupBadge = observer(
  ({ session, scene }: SceneSeedGroupBadgeProps) => {
    const group = getSceneSeedGroupInfo(session, scene);
    const [open, setOpen] = useState(false);
    const [value, setValue] = useState('');
    const cancelSaveRef = useRef(false);

    useEffect(() => {
      if (!open) return;
      cancelSaveRef.current = false;
      setValue(group?.seed?.toString() ?? '');
    }, [open, group?.id, group?.seed]);

    if (!group) return null;
    const colorClass =
      SCENE_SEED_GROUP_COLOR_CLASSES[
        group.displayIndex % SCENE_SEED_GROUP_COLOR_CLASSES.length
      ];

    const save = () => {
      const trimmed = value.trim();
      const seed = trimmed === '' ? undefined : Number(trimmed);
      if (
        seed !== undefined &&
        (!Number.isInteger(seed) || seed < 0 || seed > MAX_NAI_SEED)
      ) {
        appState.pushMessage(
          `시드는 0~${MAX_NAI_SEED} 사이의 정수여야 합니다.`,
        );
        setValue(group.seed?.toString() ?? '');
        return;
      }
      // 그룹 모든 씬의 시드 = 한 번의 입력 1항목(U2b — 씬별 그룹 키만 보관·복원, 같은 값이면 기록 없음)
      const ok = editSeedGroups(
        session,
        UNDO_TEXT.seedGroupSeed(group.label),
        () => setSceneSeedGroupSeed(session, group.id, seed, scene.type),
        { type: scene.type },
      );
      if (ok) {
        sessionService.markDirty(session.name);
      }
    };

    return (
      <div
        className={`absolute ${isMobile ? 'right-10' : 'right-9'} top-1 z-30`}
        onClick={(event) => event.stopPropagation()}
        onContextMenu={(event) => event.stopPropagation()}
      >
        <button
          type="button"
          className={`relative touch-hit w-7 h-7 p-0 rounded-full btn ${colorClass} opacity-80 hover:opacity-100 text-xs font-bold shadow clickable flex items-center justify-center`}
          title={`시드 그룹 ${group.label}`}
          onClick={() => setOpen((current) => !current)}
        >
          {group.label}
        </button>
        {open && (
          <input
            autoFocus
            data-esc-cancel
            type="text"
            inputMode="numeric"
            value={value}
            placeholder="그룹 시드"
            className="absolute right-0 top-8 w-40 gray-input text-sm"
            onChange={(event) => setValue(event.target.value)}
            onBlur={() => {
              if (!cancelSaveRef.current) save();
              setOpen(false);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') event.currentTarget.blur();
              if (event.key === 'Escape') {
                cancelSaveRef.current = true;
                setOpen(false);
              }
            }}
          />
        )}
      </div>
    );
  },
);

interface CombinationQuickToggleProps {
  session: Session;
  scene: Scene;
  isHovered: boolean;
}

const CombinationQuickToggle = observer(
  ({ session, scene, isHovered }: CombinationQuickToggleProps) => {
    const [open, setOpen] = useState(false);
    const [selected, setSelected] = useState<Set<string>>(new Set());
    const [position, setPosition] = useState<{
      left: number;
      top: number;
    } | null>(null);
    const buttonRef = useRef<HTMLButtonElement>(null);
    const panelRef = useRef<HTMLDivElement>(null);
    const mouseDownOnBackdrop = useRef(false);

    const openPopover = () => {
      setSelected(activeCombinationPieceKeys(scene));
      setPosition(null);
      setOpen(true);
    };

    useLayoutEffect(() => {
      if (!open || !buttonRef.current || !panelRef.current) return;
      const anchor = buttonRef.current.getBoundingClientRect();
      const panel = panelRef.current.getBoundingClientRect();
      let left = anchor.right - panel.width;
      let top = anchor.bottom + 4;
      if (top + panel.height > window.innerHeight - 8) {
        top = anchor.top - panel.height - 4;
      }
      left = Math.max(8, Math.min(left, window.innerWidth - panel.width - 8));
      top = Math.max(8, Math.min(top, window.innerHeight - panel.height - 8));
      setPosition({ left, top });
    }, [open]);

    useEffect(() => {
      if (!open) return;
      const handleKeyDown = (event: KeyboardEvent) => {
        if (event.key === 'Escape') {
          event.stopPropagation();
          setOpen(false);
        }
      };
      window.addEventListener('keydown', handleKeyDown, true);
      return () => window.removeEventListener('keydown', handleKeyDown, true);
    }, [open]);

    useEffect(() => {
      if (!open) return;
      const handle = backStackService.push(() => setOpen(false));
      return () => handle.remove();
    }, [open]);

    // 열려 있는 동안 편집 창에 열린 씬으로 등록(확인이 열 때 고른 켬끔으로 덮으므로 — AI 에이전트가 이 씬을 고치지 않게)
    useEffect(() => (open ? registerEditingScene(scene) : undefined), [open, scene]);

    const togglePiece = (key: string) => {
      setSelected((current) => {
        const next = new Set(current);
        if (next.has(key)) next.delete(key);
        else next.add(key);
        return next;
      });
    };

    const valid = selectionHasEveryCombinationColumn(scene, selected);
    const combinationTotal = combinationCountForSelection(scene, selected);
    const portalHost =
      buttonRef.current?.closest<HTMLElement>('[data-app-theme-root]') ??
      document.body;

    const popover = open
      ? createPortal(
          <div
            className="fixed inset-0"
            style={{ zIndex: 'var(--z-modal)' }}
            onPointerDown={(event) => event.stopPropagation()}
            onMouseDown={(event) => {
              event.stopPropagation();
              mouseDownOnBackdrop.current = event.target === event.currentTarget;
            }}
            onClick={(event) => {
              event.stopPropagation();
              if (
                event.target === event.currentTarget &&
                mouseDownOnBackdrop.current
              ) {
                setOpen(false);
              }
              mouseDownOnBackdrop.current = false;
            }}
            onContextMenu={(event) => event.stopPropagation()}
          >
            <div
              ref={panelRef}
              className="fixed w-80 max-w-[calc(100vw-16px)] max-h-[60vh] rounded-lg r-popover border line-color bg-[var(--c-zone)] shadow-2xl flex flex-col overflow-hidden"
              style={{
                left: position?.left ?? 8,
                top: position?.top ?? 8,
                visibility: position ? 'visible' : 'hidden',
              }}
              onClick={(event) => event.stopPropagation()}
            >
              <div className="flex-none px-3 py-2 border-b line-color">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-bold text-default">
                    조합 퀵 토글
                  </span>
                  <span className="text-xs text-muted">
                    선택 결과 {combinationTotal}종
                  </span>
                </div>
                {!valid && (
                  <div className="mt-1 text-xs text-red-500 dark:text-red-400">
                    각 열에서 한 조각 이상 선택해 주세요.
                  </div>
                )}
              </div>
              <div className="flex-1 min-h-0 overflow-auto p-2 space-y-2">
                <CompactCombinationPieces scene={scene} selected={selected} onSelect={togglePiece} />
              </div>
              <div className="flex-none flex items-center justify-end gap-2 px-3 py-2 border-t line-color">
                <button
                  type="button"
                  className="btn rounded px-3 py-1.5 btn-neutral text-sm"
                  onClick={() => setSelected(allCombinationPieceKeys(scene))}
                >
                  초기화
                </button>
                <button
                  type="button"
                  className="btn rounded px-3 py-1.5 btn-solid-sky text-sm"
                  disabled={!valid}
                  onClick={() => {
                    // 확인 1회 = 조합 slots 통째 1항목(U2b). 실제로 켜기/끄기가 바뀐 조각이 없으면 기록하지 않는다
                    // (enabled 미설정 → true 정규화만 일어난 경우).
                    let changed = 0;
                    editSceneFields(session, scene, ['slots'], UNDO_TEXT.comboQuickToggle(scene.name), () => {
                      changed = applyCombinationPieceSelection(scene, selected);
                    }, { skipIf: () => changed === 0 });
                    if (changed > 0) sessionService.markDirty(session.name);
                    setOpen(false);
                  }}
                >
                  확인
                </button>
              </div>
            </div>
          </div>,
          portalHost,
        )
      : null;

    return (
      <>
        <div
          className={`absolute right-1 ${isMobile ? 'top-10' : 'top-9'} z-30`}
          onClick={(event) => event.stopPropagation()}
          onContextMenu={(event) => event.stopPropagation()}
        >
          <Tooltip content="조합 에디터 퀵 토글">
            <button
              ref={buttonRef}
              type="button"
              className={`relative touch-hit w-7 h-7 rounded-full bg-black/55 hover:bg-black/80 text-white clickable flex items-center justify-center transition-opacity duration-200${
                !isMobile && !isHovered && !open ? ' opacity-0' : ''
              }`}
              onClick={() => {
                if (open) setOpen(false);
                else openPopover();
              }}
            >
              <FaToggleOn size={13} />
            </button>
          </Tooltip>
        </div>
        {popover}
      </>
    );
  },
);

interface SceneCellProps {
  scene: GenericScene;
  sceneIndex?: number;
  isActive?: boolean;
  curSession: Session;
  // 「높이 고정」 카드의 이미지 칸 높이(px) — 끌기 미리 보기(App.tsx)처럼 씬 목록 그리드 밖에서 그릴 때만 준다.
  // 그리드 안에서는 그리드가 CSS 변수(SCENE_CARD_FIXED_HEIGHT_VAR)로 넘겨 크기 슬라이더를 끄는 동안 카드가 다시 그려지지 않는다(2026-11-23).
  fixedCardHeightPx?: number;
  getImage: (scene: GenericScene) => Promise<string | null>;
  setDisplayScene?: (scene: GenericScene) => void;
  setEditingScene?: (scene: GenericScene) => void;
  moveScene?: (scene: GenericScene, index: number) => void;
  moveScenes?: (scenes: GenericScene[], targetIndex: number) => void;
  style?: React.CSSProperties;
  isBookmarked?: boolean;
  onToggleBookmark?: () => void;
  disableHover?: boolean;
  isFocused?: boolean;
  // 프롬프트 퀵 수정(W2) — 일반 씬 전용, 이미지 우상단 오버레이 버튼.
  // anchor = 씬 카드 사각형 (모달을 카드 위에 띄우는 인라인 느낌용)
  onQuickPrompt?: (scene: GenericScene, anchor?: DOMRect) => void;
  onReview?: (scene: GenericScene) => void;
}

export const SceneCell = observer(
  ({
    scene,
    sceneIndex,
    isActive = true,
    getImage,
    setDisplayScene,
    moveScene,
    moveScenes,
    setEditingScene,
    curSession,
    fixedCardHeightPx,
    style,
    isBookmarked,
    onToggleBookmark,
    disableHover,
    isFocused,
    onQuickPrompt,
    onReview,
  }: SceneCellProps) => {
    const { show, hideAll } = useContextMenu({
      id: ContextMenuType.Scene,
    });
    const [image, setImage] = useState<string | undefined>(undefined);
    const [previewIndex, setPreviewIndex] = useState(-1);
    const [previewImage, setPreviewImage] = useState<string | null>(null);
    const [isHovered, setIsHovered] = useState(false);
    const activeRef = useRef(isActive);
    activeRef.current = isActive;
    const getImageRef = useRef(getImage);
    getImageRef.current = getImage;
    let emoji = '';
    if (scene.type === 'inpaint') {
      const def = workFlowService.getDef(scene.workflowType);
      if (def) {
        emoji = def.emoji ?? '';
      }
    }

    const isClassic = appState.classicSceneCard;
    const tabType = scene.type === 'inpaint' ? 'inpaint' : 'scene';
    const cardStyle = curSession.sceneCardStyle?.[tabType] ?? 'portrait';
    const aspectMap: Record<string, string> = {
      portrait: 'aspect-[3/4]',
      square: 'aspect-square',
      landscape: 'aspect-[4/3]',
    };
    const aspectClass = aspectMap[cardStyle];
    // 모바일: 반응형 그리드(QueueControl 의 gridTemplateColumns)가 열 폭을 정하므로 카드는
    // 셀을 채우는 정사각형이다(과거 w-36 h-36 고정 → 오른쪽 빈 띠·폭 불변 문제, 2026-09-20).
    // PC 「높이 고정」 = 크기 슬라이더의 연속 높이(2026-11-23, 종전 h-48·h-64·h-96 세 단계 — models/sizeSlider.ts).
    // 높이는 씬 목록 그리드가 CSS 변수로 넘기고, 그리드 밖(끌기 미리 보기)은 fixedCardHeightPx 로 카드 자신에 둔다.
    const imageCellClass = isMobile
      ? 'w-full aspect-square'
      : aspectClass
        ? `w-full ${aspectClass}`
        : // Tailwind 가 소스 글자로 클래스를 찾으므로 변수 이름을 그대로 적는다(= SCENE_CARD_FIXED_HEIGHT_VAR, 검사 sizeSlider)
          'w-full h-[var(--scene-card-fixed-h)]';
    const ownFixedHeightStyle =
      fixedCardHeightPx != null
        ? ({ [SCENE_CARD_FIXED_HEIGHT_VAR]: `${fixedCardHeightPx}px` } as React.CSSProperties)
        : undefined;

    const outputs = gameService.getOutputs(curSession!, scene);
    const totalImages = outputs.length;
    const currentPreviewIsFavorite =
      previewIndex >= 0 && previewIndex < totalImages
        ? scene.mains.includes(outputs[previewIndex])
        : scene.mains.length > 0;

    const isInputFocusedLocal = useCallback(() => {
      const el = document.activeElement;
      if (!el) return false;
      const tag = el.tagName.toLowerCase();
      if (tag === 'input' || tag === 'textarea') return true;
      if ((el as HTMLElement).isContentEditable) return true;
      return false;
    }, []);

    useEffect(() => {
      if (!isActive) return;
      let cancelled = false;
      if (previewIndex >= 0 && previewIndex < totalImages) {
        const filename = outputs[previewIndex];
        const dir = imageService.getOutputDir(curSession!, scene);
        imageService
          .fetchImageSmall(`${dir}/${filename}`, platform.sceneThumbSize)
          .then((image) => {
            if (!cancelled && activeRef.current) setPreviewImage(image);
          })
          .catch(() => {
            if (!cancelled && activeRef.current) setPreviewImage(null);
          });
      } else {
        setPreviewImage(null);
      }
      return () => { cancelled = true; };
    }, [isActive, previewIndex, totalImages, outputs, curSession, scene]);

    useEffect(() => {
      if (!isActive || !isHovered) return;
      const handler = (e: KeyboardEvent) => {
        if (isInputFocusedLocal()) return;
        if (e.ctrlKey || e.metaKey || e.altKey) return;

        if (e.key === 'a' || e.key === 'A' || e.key === ',') {
          e.preventDefault();
          e.stopPropagation();
          if (totalImages === 0) return;
          setPreviewIndex((prev) => {
            if (prev <= 0) return totalImages - 1;
            return prev - 1;
          });
        } else if (e.key === 'd' || e.key === 'D' || e.key === '.') {
          e.preventDefault();
          e.stopPropagation();
          if (totalImages === 0) return;
          setPreviewIndex((prev) => {
            if (prev < 0 || prev >= totalImages - 1) return 0;
            return prev + 1;
          });
        } else if (e.key === 'f' || e.key === 'F') {
          e.preventDefault();
          e.stopPropagation();
          if (previewIndex < 0 || previewIndex >= totalImages) return;
          const filename = outputs[previewIndex];
          toggleImageFavorite(curSession!, scene, filename);
        }
      };
      window.addEventListener('keydown', handler, true);
      return () => window.removeEventListener('keydown', handler, true);
    }, [
      isActive,
      isHovered,
      previewIndex,
      totalImages,
      outputs,
      scene,
      isInputFocusedLocal,
    ]);

    // 키보드 포커스된 씬의 이미지 넘기기/즐겨찾기.
    // 부모(SceneQueueControl)가 A/D/F 를 이 이벤트로 디스패치한다. 마우스 호버 셀은
    // 위의 capture 핸들러가 stopPropagation 으로 선점하므로, 호버가 항상 우선된다.
    useEffect(() => {
      if (!isActive) return;
      const handler = (e: Event) => {
        const detail = (e as CustomEvent).detail;
        if (!detail) return;
        if (detail.sceneName !== scene.name || detail.sceneType !== scene.type)
          return;
        if (detail.action === 'prev') {
          if (totalImages === 0) return;
          setPreviewIndex((prev) => (prev <= 0 ? totalImages - 1 : prev - 1));
        } else if (detail.action === 'next') {
          if (totalImages === 0) return;
          setPreviewIndex((prev) =>
            prev < 0 || prev >= totalImages - 1 ? 0 : prev + 1,
          );
        } else if (detail.action === 'fav') {
          if (previewIndex < 0 || previewIndex >= totalImages) return;
          const filename = outputs[previewIndex];
          toggleImageFavorite(curSession!, scene, filename);
        }
      };
      window.addEventListener('scene-image-nav', handler);
      return () => window.removeEventListener('scene-image-nav', handler);
    }, [isActive, scene, totalImages, outputs, previewIndex]);

    // 키보드 포커스가 떠나고 호버도 아니면 미리보기를 초기화한다.
    // (포커스가 다른 씬으로 이동했을 때 이전 미리보기 잔상이 남지 않도록)
    useEffect(() => {
      if (isActive && !isFocused && !isHovered) setPreviewIndex(-1);
    }, [isActive, isFocused, isHovered]);

    useEffect(() => {
      if (!isActive) setIsHovered(false);
    }, [isActive]);

    // 검색으로 걸러진 표시 순서 대신 원래 씬 순서를 DnD에 전달한다.
    const curIndex = sceneIndex ?? curSession.getScenes(scene.type).indexOf(scene);
    const cardElRef = useRef<HTMLDivElement | null>(null);
    const [{ isDragging }, drag, preview] = useDrag(
      () => ({
        type: 'scene',
        item: () => {
          const cardWidth = cardElRef.current?.offsetWidth;
          // 「높이 고정」 높이 — 끌기 시작 때 그리드가 넘긴 값을 읽어 미리 보기 카드에 그대로 준다
          const fixedHeightRaw = cardElRef.current
            ? parseFloat(
                getComputedStyle(cardElRef.current).getPropertyValue(SCENE_CARD_FIXED_HEIGHT_VAR),
              )
            : NaN;
          const fixedCardHeightPx = Number.isFinite(fixedHeightRaw) ? fixedHeightRaw : undefined;
          const isSelected = isSceneSelected(
            { names: appState.selectedScenes, type: appState.selectedScenesType },
            scene,
          );
          const selectedSceneNames = isSelected
            ? getSelectedSceneNames(curSession, scene.type)
            : [];
          return {
            scene,
            curIndex,
            getImage,
            curSession,
            fixedCardHeightPx,
            cardWidth,
            selectedSceneNames,
          };
        },
        collect: (monitor) => {
          const diff = monitor.getDifferenceFromInitialOffset();
          if (diff) {
            const dist = Math.sqrt(diff.x ** 2 + diff.y ** 2);
            if (dist > 20) {
              hideAll();
            }
          }
          return {
            isDragging: monitor.isDragging(),
          };
        },
        end: (item, monitor) => {
          // if (!isMobile) return;
          const { scene: droppedScene, curIndex: droppedIndex } = item;
          const didDrop = monitor.didDrop();
          if (!didDrop) {
            moveScene!(droppedScene, droppedIndex);
          }
        },
      }),
      [curIndex, scene],
    );

    useEffect(() => {
      preview(getEmptyImage(), { captureDraggingState: true });
    }, [preview]);

    const [{ isOver }, drop] = useDrop<any, any, any>(
      () => ({
        accept: 'scene',
        canDrop: () => true,
        collect: (monitor) => {
          if (monitor.isOver()) {
            return {
              isOver: true,
            };
          }
          return { isOver: false };
        },
        hover({
          scene: draggedScene,
          curIndex: draggedIndex,
        }: {
          scene: GenericScene;
          curIndex: number;
        }) {},
        drop: (item: any, monitor) => {
          if (!isMobile || true) {
            const overIndex = curSession.getScenes(scene.type).indexOf(scene);
            if (
              item.selectedSceneNames &&
              item.selectedSceneNames.length > 1 &&
              moveScenes
            ) {
              const selectedScenes: GenericScene[] = [];
              for (const name of item.selectedSceneNames) {
                // 드롭 대상과 같은 종류에서만 조회 — 이름이 같은 다른 탭 씬을 옮기지 않는다
                const s = curSession.getScene(scene.type, name);
                if (s) selectedScenes.push(s);
              }
              if (selectedScenes.length > 0) {
                moveScenes(selectedScenes, overIndex);
                return;
              }
            }
            const { scene: droppedScene } = item;
            moveScene!(droppedScene, overIndex);
          }
        },
      }),
      [moveScene],
    );

    // 씬 하나 예약 추가(누락 조각 확인 포함) — 이미지 뷰 첫 칸의 같은 버튼과 공용(models/sceneQueueActions)
    const addToQueue = (scene: GenericScene) => addSceneToQueue(curSession, scene);

    const [_, rerender] = useState<{}>({});

    const removeFromQueue = (scene: GenericScene) => {
      taskQueueService.removeTasksFromScene(scene);
    };

    const getSceneQueueCount = (scene: GenericScene) => {
      const stats = taskQueueService.statsTasksFromScene(curSession!, scene);
      // 표시 방어: 통계가 일시적으로 어긋나도 음수 배지는 만들지 않는다.
      return Math.max(0, stats.total - stats.done);
    };

    useEffect(() => {
      if (!isActive) return;
      let cancelled = false;
      let request = 0;
      const onUpdate = () => {
        if (activeRef.current) rerender({});
      };
      const refreshImage = async () => {
        if (!activeRef.current) return;
        const currentRequest = ++request;
        try {
          const base64 = await getImageRef.current(scene);
          if (cancelled || !activeRef.current || currentRequest !== request) return;
          setImage(base64 ?? undefined);
        } catch (e: any) {
          if (cancelled || !activeRef.current || currentRequest !== request) return;
          setImage(undefined);
        }
        rerender({});
      };
      refreshImage();
      gameService.addEventListener('updated', refreshImage);
      taskQueueService.addEventListener('progress', onUpdate);
      imageService.addEventListener('image-cache-invalidated', refreshImage);
      const dispose = reaction(
        () => scene.mains.join(''),
        () => {
          refreshImage();
        },
      );
      const dispose2 = reaction(
        () => scene.type === 'inpaint' && scene.preset?.image,
        () => {
          refreshImage();
        },
      );
      return () => {
        cancelled = true;
        gameService.removeEventListener('updated', refreshImage);
        taskQueueService.removeEventListener('progress', onUpdate);
        imageService.removeEventListener(
          'image-cache-invalidated',
          refreshImage,
        );
        dispose();
        dispose2();
      };
    }, [isActive, scene, curSession]);

    const cardRef = (node: any) => {
      cardElRef.current = node;
      drag(drop(appState.sceneSelectionMode ? null : node));
    };
    const onContext = (e: any) => {
      // 메뉴 라벨의 "선택한 씬(N)" 수는 우클릭한 씬과 같은 종류의 선택만 센다
      appState.contextSceneType = scene.type;
      show({ event: e, props: { ctx: { type: 'scene', scene } } });
    };
    const onClickCard = (event: any) => {
      if (isDragging) return;
      // 선택 모드에서는 데스크톱/모바일 모두 카드 클릭으로 선택을 토글한다.
      if (event.ctrlKey || appState.sceneSelectionMode) {
        appState.toggleSceneSelection(scene.name, scene.type);
        return;
      }
      appState.clearSceneSelection();
      setDisplayScene?.(scene);
    };

    // 공통 버튼 렌더
    const renderButtons = (overlay?: boolean) => {
      const btnClass = overlay
        ? 'round-button scene-btn'
        : 'round-button scene-btn';
      // overlay(PC 호버, 이미지 위) 네 버튼의 색은 종전 그대로 둔다 — 2026-11-21 「한 자리에 주 동작 하나만 색」 정돈을
      // 여기에도 적용했다가 같은 날 되돌림(사용자: 매우 자주 보던 버튼이라 바뀌면 혼란). 다른 카드의 .card-overlay-btn 규칙을
      // 이 네 버튼에 다시 적용하지 않는다.
      const green = overlay ? 'bg-green-500 text-white' : 'back-green';
      const gray = overlay ? 'bg-gray-500 text-white' : 'back-gray';
      const orange = overlay ? 'bg-orange-500 text-white' : 'back-orange';
      return (
        <>
          <Tooltip content="예약 추가">
            <button
              className={`${btnClass} ${green}`}
              onClick={(e) => {
                e.stopPropagation();
                addToQueue(scene);
              }}
            >
              <ActionIcon id="queue-add" />
            </button>
          </Tooltip>
          <Tooltip content="예약 제거">
            <button
              className={`${btnClass} ${gray}`}
              onClick={(e) => {
                e.stopPropagation();
                removeFromQueue(scene);
              }}
            >
              <ActionIcon id="queue-remove" />
            </button>
          </Tooltip>
          <Tooltip content="씬 편집">
            <button
              className={`${btnClass} ${orange}`}
              onClick={(e) => {
                e.stopPropagation();
                setEditingScene?.(scene);
              }}
            >
              <ActionIcon id="edit" />
            </button>
          </Tooltip>
          <Tooltip content="씬 북마크">
            <button
              className={`${btnClass} ${isBookmarked ? orange + ' scene-btn-on' : gray}`}
              onClick={(e) => {
                e.stopPropagation();
                onToggleBookmark?.();
              }}
            >
              <ActionIcon id="bookmark" />
            </button>
          </Tooltip>
        </>
      );
    };

    const focusRing = isFocused
      ? ' outline outline-4 outline-sky-400 outline-offset-2'
      : '';
    const isSelected = isSceneSelected(
      { names: appState.selectedScenes, type: appState.selectedScenesType },
      scene,
    );
    // 시드 그룹 배지 — 이미지생성 씬·변형 씬 공통(2026-11-03). 변형 카드는 연필·조합 토글이 없고 R 만 right-1 top-1 이라
    // 배지(right-9/right-10 top-1)와 8px 간격이 그대로 유지된다.
    const seedGroupBadge = (
      <SceneSeedGroupBadge session={curSession} scene={scene} />
    );
    const combinationQuickToggle =
      scene.type === 'scene' ? (
        <CombinationQuickToggle
          session={curSession}
          scene={scene}
          isHovered={isHovered}
        />
      ) : null;

    // 프롬프트 퀵 수정 버튼(W2) — 이미지 우상단 오버레이(클래식/신규 공용).
    // 하단 버튼 행은 4개가 상한(스몰 뷰·모바일 그리드 보전)이라 행에 넣지 않는다.
    // 모바일 오버레이 버튼(시드 배지·연필·조합 토글·R)은 28px 외형 유지+touch-hit 로 판정 36px,
    // 판정이 겹치지 않도록 서로 8px 간격(top-1/top-10/top-[4.75rem], 배지 right-10)을 둔다.
    const quickPromptButton =
      onQuickPrompt && scene.type === 'scene' ? (
        <Tooltip content="중간 프롬프트 퀵 수정">
          <button
            className={`touch-hit absolute right-1 top-1 z-20 w-7 h-7 rounded-full bg-black/55 hover:bg-black/80 text-white clickable flex items-center justify-center transition-opacity duration-200${
              !isMobile && !isHovered ? ' opacity-0' : ''
            }`}
            onClick={(e) => {
              e.stopPropagation();
              onQuickPrompt(
                scene,
                cardElRef.current?.getBoundingClientRect() ?? undefined,
              );
            }}
          >
            <FaPen size={11} />
          </button>
        </Tooltip>
      ) : null;
    const reviewButton = onReview ? (
      <Tooltip content="이 씬부터 이미지 검수">
        <button
          className={`touch-hit absolute right-1 ${scene.type === 'scene' ? (isMobile ? 'top-[4.75rem]' : 'top-[4.25rem]') : 'top-1'} z-20 flex h-7 w-7 items-center justify-center rounded-full bg-black/55 hover:bg-black/80 text-white clickable text-xs font-bold transition-opacity duration-200${
            !isMobile && !isHovered ? ' opacity-0' : ''
          }`}
          onClick={(event) => {
            event.stopPropagation();
            onReview(scene);
          }}
        >
          R
        </button>
      </Tooltip>
    ) : null;

    // 모바일: 오버레이 버튼(연필·조합 토글·R)을 살짝 빗나간 탭이 카드 탭(이미지 그리드 열기)으로
    // 떨어지지 않도록 버튼 열 주변에 무반응 영역을 둔다. 크기는 버튼 터치 판정(36px) 열과
    // 그 사이 8px 틈만 덮는 36×108px — 더 넓히면 카드 중앙 오른쪽 탭까지 먹혀 실기기에서 기각됨. 클릭만 삼키므로 길게 누르기 메뉴·드래그
    // 정렬은 그대로이고, 선택 모드에서는 카드 어디를 눌러도 선택되도록 통과시킨다.
    const overlayDeadZone = isMobile ? (
      <div
        aria-hidden="true"
        className={`absolute right-0 top-0 z-10 w-9 ${
          scene.type === 'scene'
            ? 'h-[6.75rem]'
            : onReview
              ? 'h-9'
              : 'hidden'
        }`}
        onClick={(event) => {
          if (appState.sceneSelectionMode) return;
          event.stopPropagation();
        }}
      />
    ) : null;

    if (isClassic) {
      // ===== 클래식 디자인 =====
      return (
        <div
          id={`scene-cell-${scene.type}-${scene.name}`}
          className={`relative z-0 ${isMobile ? 'm-[5px]' : 'm-[10.5px]'} p-1 bg-[var(--c-surface-2)] border line-color ${
            isDragging ? 'opacity-0 no-touch ' : ''
          }${isOver ? ' card-drop-target' : ''}${
            isSelected
              ? ' card-selected card-check-none bg-sky-50 dark:bg-sky-900/20'
              : ''
          }${focusRing}`}
          style={ownFixedHeightStyle ? { ...ownFixedHeightStyle, ...style } : style}
          ref={cardRef}
          onContextMenu={onContext}
          onMouseEnter={() => {
            if (!isMobile) setIsHovered(true);
          }}
          onMouseLeave={() => {
            setIsHovered(false);
            setPreviewIndex(-1);
          }}
        >
          {getSceneQueueCount(scene) > 0 && (
            <span className="absolute right-0 bg-yellow-400 dark:bg-indigo-400 inline-block mr-3 px-2 py-1 text-center align-middle rounded-md font-bold text-white">
              {getSceneQueueCount(scene)}
            </span>
          )}
          <div
            className="-z-10 clickable bg-[var(--c-surface-2)]"
            onClick={onClickCard}
          >
            <div
              className="p-2 flex text-lg text-default"
            >
              <div className="truncate flex-1">
                {isBookmarked && (
                  <ActionIcon
                    id="bookmark"
                    className="inline-block text-orange-500 mr-0.5 align-[-0.125em]"
                    aria-label="북마크됨"
                  />
                )}
                {emoji}
                {scene.name}
              </div>
              <div className="flex-none text-faint">
                {previewIndex >= 0
                  ? `${previewIndex + 1}/${totalImages}`
                  : totalImages}{' '}
              </div>
            </div>
            <div className="relative">
              {seedGroupBadge}
              {combinationQuickToggle}
              <div
                className={`relative image-cell overflow-hidden ${imageCellClass}`}
              >
                {(previewImage || image) && (
                  <div className="relative w-full h-full">
                    <img
                      src={previewImage || image}
                      draggable={false}
                      className={`w-full h-full object-contain z-0${
                        currentPreviewIsFavorite
                          ? ' border-2 border-yellow-400'
                          : ''
                      }`}
                    />
                    {currentPreviewIsFavorite && (
                      <div className="absolute left-1 top-1 z-10 text-yellow-400 text-sm drop-shadow flex items-center gap-1">
                        <FaStar />
                        {scene.mains.length > 1 && (
                          <span className="bg-black/70 text-white count-badge">
                            {scene.mains.length}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                )}
                {overlayDeadZone}
                {quickPromptButton}
                {reviewButton}
              </div>
            </div>
          </div>
          <div className="scene-btn-row w-full flex mt-auto justify-center items-center gap-1 md:gap-2 p-1 md:p-2">
            {renderButtons(false)}
          </div>
        </div>
      );
    }

    // ===== 신규 디자인 =====
    return (
      <div
        id={`scene-cell-${scene.type}-${scene.name}`}
        className={`${disableHover ? '' : 'group '}relative z-0 ${isMobile ? 'm-[5px]' : 'm-[8.5px]'} p-1 rounded-lg bg-[var(--c-surface-2)] border-2 ${
          // 즐겨찾기 노랑 테두리가 앞선다(종전 그대로). 선택 = 테두리 바깥 2px 실선(선택 덮개가 이미 있어 체크 표식 없음),
          // 놓을 자리 = 점선(UI 정돈 그룹 2-b — 종전 둘 다 하늘 링)
          currentPreviewIsFavorite ? 'border-yellow-400 ' : 'line-color '
        }${isDragging ? 'opacity-0 no-touch ' : ''}${
          isOver ? ' card-drop-target' : ''
        }${isSelected ? ' card-selected card-selected-outside card-check-none' : ''}${focusRing}`}
        style={ownFixedHeightStyle ? { ...ownFixedHeightStyle, ...style } : style}
        ref={cardRef}
        onContextMenu={onContext}
        onMouseEnter={() => {
          if (!isMobile) setIsHovered(true);
        }}
        onMouseLeave={() => {
          setIsHovered(false);
          setPreviewIndex(-1);
        }}
      >
        {/* 선택 모드: 파란 오버레이 */}
        {isSelected && (
          <div className="absolute inset-0 rounded-lg bg-sky-500/25 z-10 pointer-events-none" />
        )}
        {getSceneQueueCount(scene) > 0 && (
          <span className="absolute left-2 top-2 z-20 bg-yellow-400 dark:bg-indigo-400 px-2 py-0.5 rounded-full text-sm font-bold text-white shadow">
            {getSceneQueueCount(scene)}
          </span>
        )}
        <div
          className="clickable bg-[var(--c-surface-2)]"
          onClick={onClickCard}
        >
          <div className="relative">
            {seedGroupBadge}
            {combinationQuickToggle}
            <div
              className={`relative image-cell overflow-hidden rounded-md ${imageCellClass}`}
            >
              {(previewImage || image) && (
                <div className="relative w-full h-full">
                  <img
                    src={previewImage || image}
                    draggable={false}
                    className="w-full h-full object-cover z-0"
                  />
                  {currentPreviewIsFavorite && (
                    <div className="absolute left-1 top-1 z-10 text-yellow-400 text-sm drop-shadow flex items-center gap-1">
                      <FaStar />
                      {scene.mains.length > 1 && (
                        <span className="bg-black/70 text-white count-badge">
                          {scene.mains.length}
                        </span>
                      )}
                    </div>
                  )}
                </div>
              )}
              {/* 씬 이름 + 이미지 카운트 오버레이 */}
              <div className="absolute bottom-0 left-0 right-0 z-[5] bg-gradient-to-t from-black/70 to-transparent px-2 pt-4 pb-1.5">
                <div className="flex items-center text-sm text-white">
                  <div className="truncate flex-1 font-medium drop-shadow">
                    {isBookmarked && (
                      <ActionIcon
                        id="bookmark"
                        className="inline-block text-orange-500 mr-0.5 align-[-0.125em]"
                        aria-label="북마크됨"
                      />
                    )}
                    {emoji}
                    {scene.name}
                  </div>
                  <div className="flex-none ml-1 text-white/80 drop-shadow">
                    {previewIndex >= 0
                      ? `${previewIndex + 1}/${totalImages}`
                      : totalImages}
                  </div>
                </div>
              </div>
              {overlayDeadZone}
              {quickPromptButton}
              {reviewButton}
            </div>
          </div>
        </div>
        {/* PC 전용: 호버 시 버튼 */}
        {!isMobile && (
          <div className="absolute bottom-0 left-0 right-0 flex justify-center items-center gap-1.5 z-20 py-2 opacity-0 group-hover:opacity-100 transition-opacity duration-200">
            {renderButtons(true)}
          </div>
        )}
        {/* 모바일 전용: 하단 버튼 */}
        <div
          className={`scene-btn-row w-full flex mt-auto justify-center items-center gap-1 p-1 ${isMobile ? '' : 'md:hidden'}`}
        >
          {renderButtons(false)}
        </div>
      </div>
    );
  },
);

// 씬 휴지통 목록은 componenets/TrashViews.tsx 의 SceneTrashView 로 이전(2026-10-02 T1).

// 씬 카드 크기 슬라이더(2026-11-23) — PC 씬 도구줄 보기 설정 묶음의 카드 모양 칸 오른쪽. 이미지생성·이미지변형 탭 공용 값.
const SceneCardSizeControl = observer(() => (
  <SizeSlider
    label={SIZE_SLIDER_TEXT.sceneCard}
    value={appState.sceneCardSizePercent}
    onChange={(v) => appState.setSceneCardSizePercent(v)}
  />
));

// 씬 목록 그리드 상자(2026-11-23) — 크기 슬라이더 값을 여기서만 읽는다(observer). 끄는 동안 이 상자의 style 만 바뀌고
// children(카드 목록)은 부모가 만든 같은 요소라 다시 그려지지 않는다.
// · 열 최소 폭 = sceneCardMinWidthPx, 「높이 고정」 카드 높이 = CSS 변수(SCENE_CARD_FIXED_HEIGHT_VAR)로 카드에 넘김.
// · 패널 없는 목록(이미지 그리드 안 「인페인트 씬」 탭)은 75% 이상(종전 늘 라지뷰) — effectiveSceneCardPercent.
// · 모바일은 반응형 그리드 그대로(최소 트랙 min(9rem, 50%), 크기 조절 없음).
const SceneCardGrid = observer(
  forwardRef<HTMLDivElement, { hasPanel: boolean; children: ReactNode }>(({ hasPanel, children }, ref) => {
    const percent = effectiveSceneCardPercent(appState.sceneCardSizePercent, hasPanel);
    // 모바일도 CSS grid(2026-09-20): 최소 트랙이 min(9rem, 50%) 라 아무리 좁아도 2열이
    // 확보되고, 넓으면 열이 늘며, 1fr 로 폭을 채워 좌우 대칭이 된다.
    const gridMinTrack = isMobile ? 'min(9rem, 50%)' : `${sceneCardMinWidthPx(percent)}px`;
    return (
      <div
        ref={ref}
        className="overflow-auto w-full content-start relative"
        style={{
          display: 'grid',
          gridTemplateColumns: `repeat(auto-fill, minmax(${gridMinTrack}, 1fr))`,
          alignItems: 'start',
          alignContent: 'start',
          ...(isMobile
            ? // 모바일은 스크롤바(8px)가 레이아웃 폭을 차지해 오른쪽 여백만 커진다 →
              // 양쪽에 같은 자리를 잡아 카드 열을 화면 중앙에 맞춘다.
              { scrollbarGutter: 'stable both-edges' }
            : ({ [SCENE_CARD_FIXED_HEIGHT_VAR]: `${sceneCardFixedHeightPx(percent)}px` } as React.CSSProperties)),
          // 되돌리기 버튼 바(UndoRedoBar)가 하단 막대 위로 바 높이만큼 격자 아래 끝을 덮는다 → 스크롤 바닥에
          // 같은 높이의 여백을 두어 끝까지 내리면 마지막 줄 카드가 바 위로 올라오게(PC·모바일 공통, 상시).
          // 패딩은 스크롤 영역 안 끝에만 붙으므로 선택 상자 좌표(toGridContentXY = 위·왼쪽 기준+스크롤)는 불변.
          paddingBottom: UNDO_BAR_HEIGHT_PX,
        }}
      >
        {children}
      </div>
    );
  }),
);

interface QueueControlProps {
  type: 'scene' | 'inpaint';
  isActive?: boolean;
  filterFunc?: (scene: GenericScene) => boolean;
  onClose?: (x: number) => void;
  showPannel?: boolean;
  className?: string;
}

// 씬 편집 창(일반 씬·변형 씬) 머리줄의 씬 화면 머리(2026-11-25) — observer 라 편집 중 이름이 바뀌면 머리 이름도 따라간다.
// 종류 아이콘은 그리드 제목과 같은 규칙(일반 씬 🖼️ / 변형 씬 = 워크플로 이모지).
const EditorSceneModeHeader = observer(
  ({ scene, onImages }: { scene: GenericScene; onImages: () => void }) => (
    <SceneModeHeaderPortal
      kindIcon={
        scene.type === 'inpaint'
          ? (workFlowService.getDef(scene.workflowType)?.emoji ?? '')
          : '🖼️'
      }
      name={scene.name}
      mode="edit"
      onMode={(m) => {
        if (m === 'images') onImages();
      }}
    />
  ),
);

const QueueControl = observer(
  ({ type, isActive = true, className, showPannel, filterFunc, onClose }: QueueControlProps) => {
    const curSession = appState.curSession!;
    const mainDragSurface = type === 'scene' && !!showPannel;
    const selectionSurfaceRef = useRef<HTMLElement | null>(null);
    const [_, rerender] = useState<{}>({});
    const [editingScene, _setEditingScene] = useState<GenericScene | undefined>(
      undefined,
    );
    const [editingSceneTab, setEditingSceneTab] = useState<number | undefined>(
      undefined,
    );
    const setEditingScene = (
      scene: GenericScene | undefined,
      tabIndex?: number,
    ) => {
      _setEditingScene(scene);
      setEditingSceneTab(tabIndex);
    };
    const [inpaintEditScene, setInpaintEditScene] = useState<
      InpaintScene | undefined
    >(undefined);
    const [displayScene, setDisplayScene] = useState<GenericScene | undefined>(
      undefined,
    );
    // 씬 화면 모드 전환(2026-11-25): 판정은 models/sceneModeSwitch, 여기는 그 결과를 state 에 옮긴다.
    // 편집 창 FloatView 의 onEscape·머리 콜백은 panel useMemo 안에서 만들어지므로(deps 에 displayScene 없음) 지금 값을 ref 로 읽는다 —
    // 그래야 「아래에 같은 씬의 그리드가 있는가」가 낡은 값으로 판정되지 않는다.
    const sceneScreenRef = useRef<SceneScreenState<GenericScene>>({
      gridScene: undefined,
      editScene: undefined,
    });
    sceneScreenRef.current = { gridScene: displayScene, editScene: editingScene };
    const [imageReview, setImageReview] = useState<
      { startScene?: GenericScene } | undefined
    >(undefined);
    // 프롬프트 퀵 수정(W2) 대상 씬 (+카드 앵커 사각형 — 카드 위에 모달 배치)
    const [quickPromptScene, setQuickPromptScene] = useState<
      { scene: Scene; anchor?: DOMRect } | undefined
    >(undefined);
    // 히스토리에서 "이 이미지가 있는 그리드 열기" 요청 시 포커스할 파일명
    const [displayFocus, setDisplayFocus] = useState<string | undefined>(
      undefined,
    );
    // 이미지 뷰의 이미지 칸에서 연 「상세 보기로 바로 열기」(2026-11-26) — 열린 뷰어의 씬·초점이 이것과 같을 때만 뷰어에 넘긴다.
    // 그래서 다른 진입점(씬 카드·더보기·히스토리·단축키)이 씬이나 초점을 바꾸면 저절로 효력이 없고, 뷰어가 닫히면 아래 효과가 비운다.
    const [displayDirect, setDisplayDirect] = useState<
      { scene: GenericScene; filename: string } | undefined
    >(undefined);
    useEffect(() => {
      if (displayDirect && displayDirect.scene !== displayScene) setDisplayDirect(undefined);
    }, [displayScene, displayDirect]);
    // 열린 편집 창(씬 편집 창·변형 씬 편집 창·결과에서 바로 연 인페인트 편집 창)·이미지 그리드의 씬이 프로젝트에서 빠지면
    // 그 창을 닫는다(2026-11-01 되돌리기 U2a) — 그 씬의 생성을 되돌리면 휴지통으로 간 씬 객체를 계속 편집하게 된다.
    // 인페인트 편집 창도 본다(2026-12-03 사용자 실기 보고): 그 창 안의 Ctrl+Z 는 붓 전용이지만 하단 되돌리기 단추는 눌리고,
    // 남겨 두면 프로젝트에 없는 씬에 예약이 걸려 붙을 씬 없는 이미지 폴더가 생긴다.
    // 이름이 아니라 객체로 확인한다(이름 변경 도중 잠깐 키와 이름이 어긋나도 닫지 않게). 반응은 값이 바뀔 때만 도므로
    // 아직 등록되지 않은 씬의 창은 닫지 않는다(「있음 → 없음」으로 바뀔 때만).
    useEffect(() => {
      if (!editingScene && !inpaintEditScene && !displayScene) return;
      const gone = (s: GenericScene | undefined) => !!s && !curSession.getScenes(s.type).includes(s);
      return reaction(
        () => [gone(editingScene), gone(displayScene), gone(inpaintEditScene)],
        ([editGone, displayGone, inpaintEditGone]) => {
          if (editGone) setEditingScene(undefined);
          if (displayGone) {
            setDisplayScene(undefined);
            setDisplayFocus(undefined);
          }
          if (inpaintEditGone) setInpaintEditScene(undefined);
        },
        { equals: (a, b) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2] },
      );
    }, [type, editingScene, inpaintEditScene, displayScene, curSession]);
    const [focusedSceneIndex, setFocusedSceneIndex] = useState<number | null>(
      null,
    );
    const gridContainerRef = useRef<HTMLDivElement>(null);
    // 이미지 뷰 모드(2026-11-26, models/sceneImageView): 메인 씬 목록(패널 있음·파생 목록 아님)만 보기 방식을 따른다.
    // cards 가 아니면 씬 카드 격자 대신 SceneImageView — 씬 선택·끌어 선택·씬 포커스 단축키는 끈다. 핸들러는 ref 로 지금 값을 읽는다.
    const sceneViewMode = !!showPannel && !filterFunc ? sceneViewModeOf(type) : 'cards';
    const imageViewOn = sceneViewMode !== 'cards';
    const imageViewOnRef = useRef(imageViewOn);
    imageViewOnRef.current = imageViewOn;
    const imageViewRef = useRef<SceneImageViewHandle>(null);
    const [sceneSearchQuery, setSceneSearchQuery] = useState('');
    // 「캡처」 창(2026-11-25) — 열린 동안 = 연 순간 계산해 고정한 「보이는 씬」 이름(탭 순서)
    const [captureOpen, setCaptureOpen] = useState<{ visible: string[] } | undefined>(undefined);
    const [showSceneSearch, setShowSceneSearch] = useState(false);
    // 모바일 V2(선택형 배치): 씬 툴바 줄 대신 하단 메인 줄, 검색·프롬프트조각은 상단 슬롯, 프롬프트 도구는 시트 슬롯으로 보낸다.
    // 메인 탭의 씬 목록에만 적용한다(이미지 상세 안의 파생 목록=filterFunc 는 클래식 그대로). models/mobileV2.ts
    const v2Layout = isV2('main') && !!showPannel && !filterFunc;
    const v2TopSlot = useV2Slot(V2_TOP_SLOT_ID, v2Layout && isActive);
    // 프롬프트조각은 어느 탭에서든 같은 자리에 있어야 하므로, 활성 여부와 무관하게 이미지생성 탭의 목록이 맡는다.
    const v2PieceSlot = useV2Slot(V2_TOP_PIECE_SLOT_ID, v2Layout && type === 'scene');
    const [v2Menu, setV2Menu] = useState<'find' | null>(null);
    // 더보기 둘째 줄(2계층, 2026-09-24) 펼침 — 선택 모드에 들어가면 접힌다(선택 중 줄로 바뀌므로)
    const [v2Tier, setV2Tier] = useState(false);
    const closeV2Tier = useCallback(() => setV2Tier(false), []);
    useEffect(() => {
      if (appState.sceneSelectionMode) setV2Tier(false);
    }, [appState.sceneSelectionMode]);
    // 씬 선택 모드 중 Android 뒤로 가기·PC Esc = 선택 모드 종료(닫기 관문, 2026-10-03 U1·X6 — 예전엔 앱 최소화).
    // 보이는 메인 목록 하나만 등록한다(파생 목록 filterFunc·비활성 탭 제외).
    const sceneSelectBackOn = !!appState.sceneSelectionMode && isActive && !filterFunc;
    useEffect(() => {
      if (!sceneSelectBackOn) return undefined;
      const handle = backStackService.push(() => {
        appState.sceneSelectionMode = false;
        appState.clearSceneSelection();
      });
      return () => handle.remove();
    }, [sceneSelectBackOn]);
    // 이미지 뷰에서는 여러 씬 선택이 없다 — 보이는 탭이 이미지 뷰인 동안 선택 모드가 켜져 있으면 끄고 선택을 비운다.
    // 씬 포커스(방향키)도 카드 보기 전용이라 비운다.
    const imageViewSelecting = imageViewOn && isActive && !!appState.sceneSelectionMode;
    useEffect(() => {
      if (!imageViewSelecting) return;
      appState.sceneSelectionMode = false;
      appState.clearSceneSelection();
    }, [imageViewSelecting]);
    useEffect(() => {
      if (imageViewOn) setFocusedSceneIndex(null);
    }, [imageViewOn]);
    // 「씬으로 이동」 등록소(models/sceneImageView) — 히스토리 navigateTo 가 이미지 뷰일 때 카드 DOM 대신 이 길을 탄다.
    useEffect(() => {
      if (!showPannel || filterFunc) return undefined;
      return registerSceneRevealer(type, {
        isImageView: () => imageViewOnRef.current,
        isReady: () => !!imageViewRef.current?.isReady(),
        reveal: (name) => !!imageViewRef.current?.scrollToScene(name),
      });
    }, [type, showPannel, filterFunc]);
    const { show: showSceneContextMenu } = useContextMenu({
      id: ContextMenuType.Scene,
    });
    const showCheatsheet = appState.showSceneCheatsheet;
    const sceneSearchRef = useRef<HTMLInputElement>(null);
    type SceneDragBox = {
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      deselect: boolean;
      removeQueue: boolean;
    };
    const [dragBox, setDragBox] = useState<SceneDragBox | null>(null);
    // 드래그 중 window 리스너가 최신 좌표를 읽도록 ref 로도 동기화
    const dragBoxRef = useRef<SceneDragBox | null>(null);
    const dragStartClientRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
    const [isSelecting, setIsSelecting] = useState(false);
    const isDraggingRef = useRef(false);
    const wasDraggingRef = useRef(false);

    useEffect(() => {
      if (!isActive) return;
      const onProgressUpdated = () => {
        rerender({});
      };
      taskQueueService.addEventListener('progress', onProgressUpdated);
      onProgressUpdated();
      return () => {
        taskQueueService.removeEventListener('progress', onProgressUpdated);
      };
    }, [isActive]);
    // 씬 우클릭 메뉴의 "씬 편집기로/조합 에디터로" → 해당 타입 탭에서 에디터 열기
    useEffect(() => {
      const handleOpenEditor = (e: Event) => {
        const { scene: reqScene, tabIndex } =
          (e as CustomEvent).detail || {};
        if (reqScene && reqScene.type === type) {
          if (
            gridContainerRef.current &&
            gridContainerRef.current.offsetParent !== null
          ) {
            setEditingScene(reqScene, tabIndex);
          }
        }
      };
      sessionService.addEventListener('open-scene-editor', handleOpenEditor);
      return () => {
        sessionService.removeEventListener(
          'open-scene-editor',
          handleOpenEditor,
        );
      };
    }, [type]);

    // 히스토리 사이드바 → 해당 씬 이미지 그리드 열기 (+특정 이미지 포커스)
    useEffect(() => {
      const handleOpenViewer = (e: Event) => {
        const { sceneType, sceneName, filename } =
          (e as CustomEvent).detail || {};
        if (sceneType !== type) return;
        // 보이는 탭 인스턴스만 반응 (open-scene-editor와 동일한 가드)
        if (
          !gridContainerRef.current ||
          gridContainerRef.current.offsetParent === null
        )
          return;
        const scene =
          type === 'scene'
            ? curSession!.scenes.get(sceneName)
            : curSession!.inpaints.get(sceneName);
        if (!scene) return;
        // 히스토리 「이미지 그리드에서 보기」는 늘 그리드 — 이미지 뷰에서 바로 연 상세 보기 표시를 푼다(같은 씬·같은 이미지여도)
        setDisplayDirect(undefined);
        setDisplayFocus(filename);
        setDisplayScene(scene);
      };
      sessionService.addEventListener('open-result-viewer', handleOpenViewer);
      return () => {
        sessionService.removeEventListener(
          'open-result-viewer',
          handleOpenViewer,
        );
      };
    }, [type, curSession]);

    // 히스토리 "해당 씬으로 이동" 등에서 열린 그리드를 외부에서 닫는 이벤트
    // (숨은 탭 인스턴스 포함 — 가드 없이 모두 닫는다)
    useEffect(() => {
      const handleCloseViewer = () => {
        setDisplayScene(undefined);
        setDisplayFocus(undefined);
      };
      sessionService.addEventListener('close-result-viewer', handleCloseViewer);
      return () => {
        sessionService.removeEventListener(
          'close-result-viewer',
          handleCloseViewer,
        );
      };
    }, []);

    const addAllToQueue = () => addScenesToQueue(curSession, type, false);
    // 이 탭(종류)과 일치하는 선택 수. 다른 탭의 선택은 여기서 0 으로 취급한다.
    const selectedCount = selectedCountForType(
      { names: appState.selectedScenes, type: appState.selectedScenesType },
      type,
    );

    // 단축키에서 모든 씬 예약 이벤트 수신
    useEffect(() => {
      const handler = (e: Event) => {
        const action = (e as CustomEvent).detail?.action;
        if (action === 'queue-all-scenes') {
          if (selectedCount > 0) {
            addSelectedToQueue();
          } else {
            addAllToQueue();
          }
        }
      };
      window.addEventListener('shortcut-action', handler);
      return () => window.removeEventListener('shortcut-action', handler);
    }, [curSession, type]);

    const addSelectedToQueue = () => addScenesToQueue(curSession, type, true);

    // --- 씬 카드 키보드 네비게이션 ---
    const getFilteredScenes = useCallback(() => {
      return curSession
        .getScenes(type)
        .filter((x) => !filterFunc || filterFunc(x))
        .filter(
          (x) =>
            !sceneSearchQuery ||
            x.name.toLowerCase().includes(sceneSearchQuery.toLowerCase()),
        );
    }, [curSession, type, filterFunc, sceneSearchQuery]);

    const findScene = async () => {
      const input = await appState.pushDialogAsync({
        type: 'input-confirm',
        text: '찾을 씬 이름을 입력하세요',
      });
      if (input === undefined || !input.trim()) return;
      const query = input.trim().toLowerCase();
      const scenes = curSession.getScenes(type);
      const found =
        scenes.find((scene) => scene.name.toLowerCase() === query) ||
        scenes.find((scene) => scene.name.toLowerCase().includes(query));
      if (!found) {
        appState.pushMessage(`일치하는 씬을 찾지 못했습니다: ${input.trim()}`);
        return;
      }
      setSceneSearchQuery('');
      setShowSceneSearch(false);
      window.setTimeout(() => {
        if (imageViewOnRef.current) {
          if (!imageViewRef.current?.scrollToScene(found.name)) {
            appState.pushMessage(SCENE_VIEW_TEXT.noImageToReveal(found.name));
          }
          return;
        }
        const element = document.getElementById(
          `scene-cell-${found.type}-${found.name}`,
        );
        if (!element) {
          appState.pushMessage(`씬을 표시하지 못했습니다: ${found.name}`);
          return;
        }
        element.scrollIntoView({
          behavior: 'smooth',
          block: 'center',
          inline: 'center',
        });
        element.animate(
          [
            { boxShadow: '0 0 0 4px var(--c-sky-bg)' },
            { boxShadow: '0 0 0 0 transparent' },
          ],
          { duration: 1400, easing: 'ease-out' },
        );
      }, 80);
    };

    // clientX/Y → 그리드 콘텐츠 좌표(스크롤 포함). 뷰포트 범위로 클램프해서
    // 그리드를 벗어나도 박스가 가장자리에 머물고 드래그가 유지되게 한다.
    const toGridContentXY = (clientX: number, clientY: number) => {
      const el = gridContainerRef.current!;
      const r = el.getBoundingClientRect();
      if (mainDragSurface && selectionSurfaceRef.current) {
        const surface = selectionSurfaceRef.current.getBoundingClientRect();
        return {
          x: Math.max(surface.left, Math.min(clientX, surface.right)) - r.left + el.scrollLeft,
          y: Math.max(surface.top, Math.min(clientY, surface.bottom)) - r.top + el.scrollTop,
        };
      }
      const vx = Math.max(0, Math.min(clientX - r.left, el.clientWidth));
      const vy = Math.max(0, Math.min(clientY - r.top, el.clientHeight));
      return { x: vx + el.scrollLeft, y: vy + el.scrollTop };
    };

    const handleGridMouseDown = (e: React.MouseEvent | MouseEvent) => {
      if (imageViewOnRef.current) return; // 이미지 뷰 = 끌어 선택 없음
      if (
        e.button !== 0 ||
        !gridContainerRef.current ||
        dragBoxRef.current
      ) {
        return;
      }
      if (!canStartSelectionBox(e.target, appState.sceneSelectionMode, '[id^="scene-cell-"]')) return;

      const grid = gridContainerRef.current;
      if (mainDragSurface) {
        if (!isActive || grid.offsetParent === null || appState.floatViewCount > 0 || appState.dialogs.length > 0 || appState.projectBrowserOpen) return;
        const surface = mainSceneDragSurface(e.target);
        if (!surface || isOnNativeScrollbar(e.target as Element, e.clientX, e.clientY)) return;
        selectionSurfaceRef.current = surface;
      }
      const bounds = grid.getBoundingClientRect();
      const insideGrid =
        e.clientX >= bounds.left &&
        e.clientX <= bounds.right &&
        e.clientY >= bounds.top &&
        e.clientY <= bounds.bottom;
      if (
        insideGrid &&
        (e.clientX > bounds.left + grid.clientWidth ||
          e.clientY > bounds.top + grid.clientHeight)
      ) {
        return;
      }
      // 위쪽 툴바 아래 빈 공간은 허용하되 그리드 좌우 바깥은 시작점에서 제외한다.
      if (
        !mainDragSurface && !insideGrid &&
        (e.clientX < bounds.left ||
          e.clientX > bounds.right ||
          e.clientY > bounds.bottom)
      ) {
        return;
      }

      e.preventDefault();
      e.stopPropagation();
      const { x, y } = toGridContentXY(e.clientX, e.clientY);
      const start: SceneDragBox = {
        x1: x,
        y1: y,
        x2: x,
        y2: y,
        deselect: e.shiftKey || e.ctrlKey,
        removeQueue: e.altKey,
      };
      dragBoxRef.current = start;
      dragStartClientRef.current = { x: e.clientX, y: e.clientY };
      setDragBox(start);
      isDraggingRef.current = false;
      wasDraggingRef.current = false;
      // 추적을 window 로 넘긴다(아래 useEffect): 그리드를 벗어나(프롬프트/스플리터/
      // 스크롤 영역에 닿아도) 드래그가 끊기지 않고 실제 mouseup 에서만 끝난다.
      setIsSelecting(true);
    };

    // 씬 박스 선택 진행: window 레벨 추적으로 영역 충돌 시 중도 취소 방지
    useEffect(() => {
      if (!isSelecting) return;

      let animationFrame = 0;
      let pointer: { x: number; y: number } | undefined;

      const updateAutoScroll = () => {
        if (!pointer || !dragBoxRef.current || !gridContainerRef.current)
          return;
        const grid = gridContainerRef.current;
        const bounds = grid.getBoundingClientRect();
        if (mainDragSurface && (pointer.x < bounds.left || pointer.x > bounds.right || pointer.y < bounds.top || pointer.y > bounds.bottom)) return;
        const edgeSize = 64;
        const maxSpeed = 24;
        const leftRatio = (pointer.x - bounds.left) / edgeSize;
        const rightRatio = (bounds.right - pointer.x) / edgeSize;
        const topRatio = (pointer.y - bounds.top) / edgeSize;
        const bottomRatio = (bounds.bottom - pointer.y) / edgeSize;
        let dx = 0;
        let dy = 0;
        if (leftRatio < 1)
          dx = -Math.ceil(maxSpeed * Math.min(1, 1 - leftRatio));
        else if (rightRatio < 1)
          dx = Math.ceil(maxSpeed * Math.min(1, 1 - rightRatio));
        if (topRatio < 1)
          dy = -Math.ceil(maxSpeed * Math.min(1, 1 - topRatio));
        else if (bottomRatio < 1)
          dy = Math.ceil(maxSpeed * Math.min(1, 1 - bottomRatio));

        const previousLeft = grid.scrollLeft;
        const previousTop = grid.scrollTop;
        if (dx || dy) {
          grid.scrollLeft = Math.max(0, previousLeft + dx);
          grid.scrollTop = Math.max(0, previousTop + dy);
        }
        if (
          grid.scrollLeft !== previousLeft ||
          grid.scrollTop !== previousTop
        ) {
          const { x, y } = toGridContentXY(pointer.x, pointer.y);
          const next = { ...dragBoxRef.current, x2: x, y2: y };
          dragBoxRef.current = next;
          setDragBox(next);
        }
      };

      const animate = () => {
        updateAutoScroll();
        animationFrame = window.requestAnimationFrame(animate);
      };

      const onMove = (e: MouseEvent) => {
        const start = dragBoxRef.current;
        if (!start || !gridContainerRef.current) return;
        pointer = { x: e.clientX, y: e.clientY };
        const dx = Math.abs(e.clientX - dragStartClientRef.current.x);
        const dy = Math.abs(e.clientY - dragStartClientRef.current.y);
        if (dx > 3 || dy > 3) isDraggingRef.current = true;
        if (!isDraggingRef.current) return;
        if (animationFrame === 0) {
          animationFrame = window.requestAnimationFrame(animate);
        }
        const { x, y } = toGridContentXY(e.clientX, e.clientY);
        const next: SceneDragBox = { ...start, x2: x, y2: y };
        dragBoxRef.current = next;
        setDragBox(next);
      };

      const onUp = () => {
        wasDraggingRef.current = isDraggingRef.current;
        const box = dragBoxRef.current;
        const mainSurfaceAvailable = !mainDragSurface || (
          isActive && gridContainerRef.current?.offsetParent !== null &&
          appState.floatViewCount === 0 && appState.dialogs.length === 0 &&
          !appState.projectBrowserOpen
        );
        if (isDraggingRef.current && box && mainSurfaceAvailable) {
          const left = Math.min(box.x1, box.x2);
          const right = Math.max(box.x1, box.x2);
          const top = Math.min(box.y1, box.y2);
          const bottom = Math.max(box.y1, box.y2);
          const selected: string[] = [];
          const selectedScenes: GenericScene[] = [];
          const scenes = getFilteredScenes();
          const el = gridContainerRef.current;
          if (el) {
            const cr = el.getBoundingClientRect();
            const sl = el.scrollLeft;
            const st = el.scrollTop;
            for (const scene of scenes) {
              const cell = document.getElementById(
                `scene-cell-${scene.type}-${scene.name}`,
              );
              if (!cell) continue;
              const cc = cell.getBoundingClientRect();
              const cx = cc.left - cr.left + sl;
              const cy = cc.top - cr.top + st;
              const cw = cc.width;
              const ch = cc.height;
              if (left < cx + cw && right > cx && top < cy + ch && bottom > cy) {
                selected.push(scene.name);
                selectedScenes.push(scene);
              }
            }
          }
          if (selected.length > 0) {
            if (box.removeQueue) {
              taskQueueService.removeTasksFromScenes(
                new Set(selectedScenes),
                curSession,
              );
            } else if (box.deselect) {
              appState.removeScenesFromSelection(selected, type);
            } else {
              appState.sceneSelectionMode = true;
              appState.addScenesToSelection(selected, type);
            }
          }
        }
        dragBoxRef.current = null;
        pointer = undefined;
        if (animationFrame) {
          window.cancelAnimationFrame(animationFrame);
          animationFrame = 0;
        }
        setDragBox(null);
        isDraggingRef.current = false;
        setIsSelecting(false);
      };

      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
      return () => {
        if (animationFrame) window.cancelAnimationFrame(animationFrame);
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
      };
    }, [isSelecting, getFilteredScenes]);

    const handleGridClick = (e: React.MouseEvent | MouseEvent) => {
      // 드래그 직후 발생하는 click은 무시 (mouseup에서 이미 선택 처리됨)
      if (wasDraggingRef.current) {
        wasDraggingRef.current = false;
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      if (
        !appState.sceneSelectionMode &&
        e.target === gridContainerRef.current
      ) {
        appState.clearSceneSelection();
      }
    };

    useEffect(() => {
      if (!mainDragSurface || !isActive) return;
      const click = (event: MouseEvent) => {
        if (wasDraggingRef.current) handleGridClick(event);
      };
      document.addEventListener('mousedown', handleGridMouseDown, true);
      document.addEventListener('click', click, true);
      return () => {
        document.removeEventListener('mousedown', handleGridMouseDown, true);
        document.removeEventListener('click', click, true);
      };
    });

    const getGridColumnCount = useCallback((): number => {
      if (!gridContainerRef.current) return 1;
      const style = window.getComputedStyle(gridContainerRef.current);
      const cols = style.gridTemplateColumns;
      if (!cols || cols === 'none') return 1;
      return cols.split(' ').length;
    }, []);

    useEffect(() => {
      if (isMobile) return;
      const sceneNavHandler = (e: Event) => {
        const action = (e as CustomEvent).detail?.action;
        if (!action || typeof action !== 'string') return;
        if (
          !action.startsWith('scene-') &&
          action !== 'queue-run' &&
          action !== 'queue-clear'
        )
          return;
        // 비활성 탭의 QueueControl은 무시 (display:none이면 offsetParent가 null)
        if (
          !gridContainerRef.current ||
          gridContainerRef.current.offsetParent === null
        )
          return;
        // 이미지 뷰: 포커스된 씬·선택에 기대는 씬 단축키는 아무 일도 하지 않는다(예약 실행·비우기만 그대로)
        if (imageViewOnRef.current && action !== 'queue-run' && action !== 'queue-clear') return;
        const scenes = getFilteredScenes();
        if (scenes.length === 0) return;

        if (
          action === 'scene-left' ||
          action === 'scene-right' ||
          action === 'scene-up' ||
          action === 'scene-down'
        ) {
          const idx = focusedSceneIndex ?? -1;
          if (idx < 0 || idx >= scenes.length) {
            setFocusedSceneIndex(0);
            return;
          }
          const cols = getGridColumnCount();
          let next = idx;
          if (action === 'scene-left') next = Math.max(0, idx - 1);
          else if (action === 'scene-right')
            next = Math.min(scenes.length - 1, idx + 1);
          else if (action === 'scene-up') next = Math.max(0, idx - cols);
          else if (action === 'scene-down')
            next = Math.min(scenes.length - 1, idx + cols);
          setFocusedSceneIndex(next);
        } else if (action === 'scene-open-images') {
          if (focusedSceneIndex != null && focusedSceneIndex < scenes.length) {
            setDisplayScene(scenes[focusedSceneIndex]);
          }
        } else if (action === 'scene-open-editor') {
          if (focusedSceneIndex != null && focusedSceneIndex < scenes.length) {
            setEditingScene(scenes[focusedSceneIndex]);
          }
        } else if (action === 'scene-queue-add') {
          // 다중 선택 상태면 선택된 씬 전체를, 아니면 포커스된 씬만 예약
          if (selectedCount > 0) {
            addSelectedToQueue();
          } else if (
            focusedSceneIndex != null &&
            focusedSceneIndex < scenes.length
          ) {
            const scene = scenes[focusedSceneIndex];
            queueScene(curSession, scene, appState.samples).catch((e: any) => {
              appState.pushMessage(`프롬프트 에러: ${e.message}`);
            });
          }
        } else if (action === 'scene-toggle-select') {
          // 선택 모드 진입 + 포커스된 씬을 다중 선택에 토글.
          // 모드 진입 후엔 수정자 없는 S 키만으로 토글이 이어진다(아래 keydown 핸들러).
          if (focusedSceneIndex != null && focusedSceneIndex < scenes.length) {
            appState.sceneSelectionMode = true;
            appState.toggleSceneSelection(scenes[focusedSceneIndex].name, type);
          }
        } else if (action === 'scene-clear-select') {
          // 선택 모드 취소(전체 선택 해제 + 모드 종료)
          appState.clearSceneSelection();
          appState.sceneSelectionMode = false;
        } else if (action === 'scene-toggle-bookmark') {
          if (focusedSceneIndex != null && focusedSceneIndex < scenes.length) {
            const scene = scenes[focusedSceneIndex];
            // 절대값 + 되돌리기 기록(U2a)
            void toggleSceneBookmarkRecorded(curSession, scene);
          }
        } else if (action === 'queue-run') {
          taskQueueService.run();
        } else if (action === 'queue-clear') {
          taskQueueService.removeAllTasks();
        }
      };
      window.addEventListener('shortcut-action', sceneNavHandler);
      return () =>
        window.removeEventListener('shortcut-action', sceneNavHandler);
    }, [
      focusedSceneIndex,
      getFilteredScenes,
      getGridColumnCount,
      setDisplayScene,
      setEditingScene,
    ]);

    const isInputFocused = useCallback(() => {
      const el = document.activeElement;
      if (!el) return false;
      const tag = el.tagName.toLowerCase();
      if (tag === 'input' || tag === 'textarea') return true;
      if ((el as HTMLElement).isContentEditable) return true;
      return false;
    }, []);

    useEffect(() => {
      const handler = (e: KeyboardEvent) => {
        if (isInputFocused()) return;

        // 비활성 탭(display:none)의 QueueControl 인스턴스는 무시.
        // scene·inpaint 탭이 동시 마운트되므로 가드가 없으면 H 토글이 두 번
        // 일어나 상쇄(열기/닫기 불능)된다. offsetParent는 display:none이면 null.
        if (
          !gridContainerRef.current ||
          gridContainerRef.current.offsetParent === null
        )
          return;

        if (
          (e.key === 'h' || e.key === 'H') &&
          !e.ctrlKey &&
          !e.metaKey &&
          !e.altKey &&
          !e.shiftKey
        ) {
          // 이미지 그리드 등 플로팅 뷰가 열려 있으면 그쪽 도움말(ResultViewer)이 담당
          if (appState.floatViewCount > 0) return;
          e.preventDefault();
          appState.showSceneCheatsheet = !appState.showSceneCheatsheet;
          return;
        }

        if (appState.floatViewCount > 0) return;
        if (appState.dialogs.length > 0) return;
        if (appState.configScreenOpen) return;
        // 이미지 뷰: S(선택)·A/D/F(포커스 씬 넘겨 보기·즐겨찾기)는 카드 보기 전용
        if (imageViewOnRef.current) return;
        if (appState.pieceEditorOpen) return;
        if (appState.findReplaceOpen) return;
        if (appState.batchInsertOpen) return;

        if (e.ctrlKey || e.metaKey || e.altKey) return;

        const scenes = getFilteredScenes();
        if (scenes.length === 0) return;

        // A/D(,/.)=현재 이미지 이전/다음, F=즐겨찾기 토글.
        // 씬 포커스 이동은 방향키(scene-left/right/up/down) 전담이다.
        // 키보드 포커스된 씬에 대해서만 동작하며, 마우스 호버 셀이 있으면 그 셀의
        // capture 핸들러가 이 이벤트를 선점하므로 호버가 우선된다.
        const hasFocus =
          focusedSceneIndex != null &&
          focusedSceneIndex >= 0 &&
          focusedSceneIndex < scenes.length;
        const dispatchImageNav = (action: 'prev' | 'next' | 'fav') => {
          const s = scenes[focusedSceneIndex!];
          window.dispatchEvent(
            new CustomEvent('scene-image-nav', {
              detail: { sceneType: s.type, sceneName: s.name, action },
            }),
          );
        };
        if (e.key === 's' || e.key === 'S') {
          // 선택 모드(Ctrl+S로 진입)에서는 수정자 없는 S만으로 포커스 씬 선택 토글.
          // 모드 밖에서는 실수 선택을 막기 위해 무시한다.
          if (!appState.sceneSelectionMode || !hasFocus) return;
          e.preventDefault();
          appState.toggleSceneSelection(scenes[focusedSceneIndex!].name, type);
          return;
        }
        if (e.key === 'a' || e.key === 'A' || e.key === ',') {
          if (!hasFocus) return;
          e.preventDefault();
          dispatchImageNav('prev');
        } else if (e.key === 'd' || e.key === 'D' || e.key === '.') {
          if (!hasFocus) return;
          e.preventDefault();
          dispatchImageNav('next');
        } else if (e.key === 'f' || e.key === 'F') {
          if (!hasFocus) return;
          e.preventDefault();
          dispatchImageNav('fav');
        }
      };
      window.addEventListener('keydown', handler);
      return () => window.removeEventListener('keydown', handler);
    }, [focusedSceneIndex, getFilteredScenes, isInputFocused]);

    // 포커스된 씬 자동 스크롤
    useEffect(() => {
      if (focusedSceneIndex == null || imageViewOnRef.current) return;
      const scenes = getFilteredScenes();
      const scene = scenes[focusedSceneIndex];
      if (!scene) return;
      const el = document.getElementById(
        `scene-cell-${scene.type}-${scene.name}`,
      );
      if (el) el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }, [focusedSceneIndex, getFilteredScenes]);

    const addScene = () => {
      // 줄마다 이름 규칙(경로 안전·같은 종류 씬 중복·입력 안 중복)을 창 안에서 검사 — 실패해도 창 유지(D2)
      const checkLines = (value: string) =>
        validateNameLines(value, {
          kind: 'scene',
          pathSafe: true,
          existing: (n) => curSession.hasScene(type, n),
        });
      appState.pushDialog({
        type: 'textarea-confirm',
        text: '신규 씬 이름을 입력해주세요\n(줄바꿈으로 여러 씬을 동시에 추가할 수 있습니다)',
        inputValue: '씬 이름 (한 줄에 하나씩)',
        validate: checkLines,
        callback: async (inputValue) => {
          if (!inputValue) return;
          const names = splitNameLines(inputValue);
          if (names.length === 0) return;
          // 창이 닫힌 뒤 다시 확인(그사이 같은 이름 씬이 생겼으면 추가하지 않는다)
          const problem = checkLines(inputValue);
          if (problem) {
            appState.pushMessage(problem, 'error');
            return;
          }

          // 새 씬 기본 해상도 (프리셋 패널 하단 컨트롤, 세션 저장값) — 미지정 시 portrait
          // 처음 값의 계산은 models/sceneArrange(에이전트 scene_arrange 와 같은 함수)
          const defResFields = newSceneResolutionFields(curSession.newSceneResolution);
          // 되돌리기(U2a): 이번에 등록한 씬들 = 1항목(되돌림 = 휴지통행, 다시 실행 = 휴지통 복원)
          const created: GenericScene[] = [];
          if (type === 'scene') {
            for (const name of names) {
              const scene = Scene.fromJSON(newGenerationSceneJSON(name, defResFields, v4()));
              curSession.addScene(scene);
              created.push(scene);
            }
          } else {
            const menu = await appState.pushDialogAsync({
              type: 'select',
              text: '이미지 변형 방법을 선택해주세요',
              items: workFlowService.i2iFlows.map((x) => ({
                text: (x.def.emoji ?? '') + x.def.title,
                value: x.getType(),
              })),
            });
            if (!menu) return;
            // 프롬프트 구성 3택(2026-11-03, SPEC §7-4) — I2I·인페인트만, 여러 줄 이름이면 한 번만 묻고 전부 같은 선택.
            // 조합이면 빈 조합(중간 프롬프트 ''·1×1 빈 칸, 고정이면 메인 사전 세팅 고정값). 취소 = 아무것도 만들지 않음.
            let comboCtx: ComboContext | undefined;
            let comboLayout: 'shared' | 'snapshot' | undefined;
            if (canChooseComboMode(menu)) {
              const layout = await askVariantPromptLayout();
              if (!layout) return;
              if (layout !== 'single') {
                comboCtx = await prepareComboContext(curSession, layout);
                if (!comboCtx) {
                  appState.pushMessage(COMBO_SOURCE_TEXT.noSetup, 'error');
                  return;
                }
                comboLayout = layout;
              }
            }
            for (const name of names) {
              const combo =
                comboLayout && comboCtx ? emptyCombo(menu, comboLayout, comboCtx) : undefined;
              // 방금 buildPreset 으로 만든 프리셋이라 역직렬화 실패(null)가 불가능
              const scene = InpaintScene.fromJSON({
                type: 'inpaint',
                name,
                ...defResFields,
                workflowType: menu,
                preset: (combo ? combo.preset : workFlowService.buildPreset(menu)).toJSON(),
                ...(combo && { slots: combo.slots, comboMode: combo.comboMode }),
                mains: [],
                imageMap: [],
                round: undefined,
                game: undefined,
              })!;
              curSession.addScene(scene);
              created.push(scene);
            }
          }
          recordScenesCreated(curSession, created, UNDO_TEXT.sceneAdd(created.map((x) => x.name)));
        },
      });
    };

    const getImage = async (scene: GenericScene) => {
      if (scene.type === 'scene') {
        // 모바일에서 500 은 원본 로드로 우회되므로 platform 상수 사용 (씬 전체가 마운트되는 그리드)
        const image = await getMainImage(
          curSession!,
          scene as Scene,
          platform.sceneThumbSize,
        );
        if (!image) throw new Error('No image available');
        return image;
      }
      const imgPath =
        scene.preset?.image ||
        (scene.workflowType === 'SDMirror'
          ? curSession?.mirrorImage
          : undefined);
      if (!imgPath) throw new Error('No image available');
      return await imageService.fetchVibeImage(curSession!, imgPath);
    };

    // id = 이미지 상세 PC 버튼 줄의 묶음·색 판정용(2026-11-22) — 라벨·className 은 모바일 V2·좁은 폭이 그대로 쓴다
    const favButton = {
      id: 'favorite',
      isOn: (path: string) => isMainImage(path),
      text: (path: string) => {
        return isMainImage(path) ? '즐겨찾기 해제' : '즐겨찾기 지정';
      },
      className: 'back-orange',
      onClick: async (scene: Scene, path: string, close: () => void) => {
        const filename = path.split('/').pop()!;
        // 절대값 설정 + 창 간 위임(읽기 전용 미러) + 되돌리기 기록(U3a)
        setImageFavorites(curSession!, scene, [filename], !isMainImage(path));
      },
    };

    const createInpaintScene = async (
      scene: GenericScene,
      workflowType: string,
      path: string,
      close: () => void,
    ) => {
      // 프롬프트 구성(2026-11-03, SPEC §7-4) — 이미지를 저장하기 전에 정한다(취소 = 아무것도 만들지 않음).
      // I2I·인페인트만 대상: 원본이 조합 모드 변형 씬이면 묻지 않고 승계, 그 밖은 3택(단일 = 기존 동작 그대로).
      const comboChoice = await chooseNewVariantCombo(curSession!, scene, workflowType);
      if (!comboChoice) return;
      const sourceImage = path.split('/').pop();
      let image = await imageService.fetchImage(path);
      image = dataUriToBase64(image!);
      let cnt = 0;
      const newName = () => scene.name + cnt.toString();
      while (curSession!.inpaints.has(newName())) {
        cnt++;
      }
      const name = newName();
      const job = await extractPromptDataFromBase64(image);
      const preset = job
        ? workFlowService.createPreset(workflowType, job)
        : workFlowService.buildPreset(workflowType);

      if (workflowType === 'SDMirror') {
        // 미러: 세션 레벨 이미지 저장 + 합성 캔버스 생성
        const storedPath = await imageService.storeVibeImage(
          curSession!,
          image,
        );
        const prevMirrorImage = curSession!.mirrorImage;
        curSession!.mirrorImage = storedPath;
        const result = await prepareMirrorCanvas(
          image,
          curSession!.mirrorMode || 'blank',
        );
        preset.image = await imageService.storeVibeImage(
          curSession!,
          result.canvas,
        );
        preset.mask = await imageService.storeVibeImage(
          curSession!,
          result.mask,
        );
        const newScene = InpaintScene.fromJSON({
          type: 'inpaint',
          name,
          workflowType,
          preset,
          resolution: 'custom',
          resolutionWidth: result.width,
          resolutionHeight: result.height,
          mirrorCropX: result.cropX,
          sceneRef: scene.type === 'scene' ? scene.name : undefined,
          sourceImage: scene.type === 'scene' ? sourceImage : undefined,
          imageMap: [],
          mains: [],
          round: undefined,
          game: undefined,
        });
        if (newScene) {
          curSession!.addScene(newScene);
          // 되돌리기(U2a): 씬은 휴지통행, 세션 미러 원본은 이번 값 그대로일 때만 이전 값으로(새 이미지 파일은 남김)
          recordScenesCreated(curSession, [newScene], UNDO_TEXT.variantSceneCreate(newScene.name), {
            ...mirrorImageHooks(curSession!, prevMirrorImage, storedPath),
          });
          close();
          setInpaintEditScene(newScene);
        }
      } else {
        // 해상도 = 첨부 이미지 크기(R-res, SPEC §7-3). 이미 받은 이미지로 생성 전에 정해 씬 등록 1회로 끝낸다.
        // 크기를 모르거나 대상 아닌 워크플로우면 원본 씬 해상도(커스텀 너비·높이 포함 — 예전엔 enum 만 복사).
        const fromImage = workflowUsesImageResolution(workflowType)
          ? await resolutionFromImage(image)
          : undefined;
        preset.image = await imageService.storeVibeImage(curSession!, image);
        const newScene = InpaintScene.fromJSON({
          type: 'inpaint',
          name,
          workflowType,
          preset,
          ...inpaintSceneResolutionFields(workflowType, scene, fromImage),
          sceneRef: scene.type === 'scene' ? scene.name : undefined,
          sourceImage: scene.type === 'scene' ? sourceImage : undefined,
          imageMap: [],
          mains: [],
          round: undefined,
          game: undefined,
        });
        // 조합 선택이면 프롬프트 계열 칸·slots·comboMode 만 바꾼다(이미지·해상도·강도·마스크는 위 기존 규칙 그대로) — 등록 전
        if (newScene && comboChoice.kind === 'combo') comboChoice.apply(newScene);
        if (newScene) {
          curSession!.addScene(newScene);
          if (comboChoice.kind === 'combo' && comboChoice.fromCurrent) {
            appState.pushMessage(COMBO_SOURCE_TEXT.currentNotice, 'info');
          }
          // 되돌리기(U2a): 씬은 휴지통행(저장한 첨부 이미지 파일은 남김)
          recordScenesCreated(curSession, [newScene], UNDO_TEXT.variantSceneCreate(newScene.name));
          close();
          setInpaintEditScene(newScene);
          const notice = fromImage && paidResolutionNotice(fromImage);
          if (notice) appState.pushMessage(notice, 'info');
        }
      }
    };

    // 기존 변형 씬의 이미지를 결과 이미지로 바꾸고 씬 해상도를 그 크기로 맞춘다(R-res ⓒ·ⓓ).
    // 미러·이미지 수정 등 대상 아닌 워크플로우는 이미지만 바꾼다(기존 동작).
    // 결과는 새 파일로 저장하고 경로·해상도를 되돌리기 1항목으로 담는다(옛 파일은 남김 — 되돌림 = 옛 경로·옛 해상도).
    // 저장하는 사이 프로젝트가 바뀌었거나 씬이 지워졌으면 대입·기록하지 않는다(새 파일은 남음). 반환 = 바꿨는가.
    const replaceInpaintSceneImage = async (scene: InpaintScene, path: string): Promise<boolean> => {
      const session = curSession;
      let image = await imageService.fetchImage(path);
      image = dataUriToBase64(image!);
      const fromImage = workflowUsesImageResolution(scene.workflowType)
        ? await resolutionFromImage(image)
        : undefined;
      // 그 그림이 이미 이 씬의 원본이면 새 파일을 만들지 않는다(같은 결과로 편집기를 다시 열 때마다 파일이 늘지 않게) —
      // 해상도 맞춤은 그대로 하고, 바뀐 것이 없으면 기록도 생기지 않는다.
      const prev = scene.preset?.image;
      const same =
        !!prev && (await currentImageMatches(() => imageService.fetchVibeImage(session, prev), image));
      const stored = same ? undefined : await imageService.storeVibeImage(session, image);
      if (appState.curSession !== session || !sceneInSession(session, scene) || !scene.preset) return false;
      editVariantFields(
        session,
        scene,
        { scene: VARIANT_RESOLUTION_KEYS, preset: ['image'] },
        UNDO_TEXT.variantImageFromResult(scene.name),
        () => {
          if (stored !== undefined) {
            runInAction(() => {
              scene.preset.image = stored;
            });
          }
          if (fromImage) applyImageResolution(scene, fromImage);
        },
      );
      if (fromImage) {
        const notice = paidResolutionNotice(fromImage);
        if (notice) appState.pushMessage(notice, 'info');
      }
      return true;
    };

    const buttons: any =
      type === 'scene'
        ? [
            favButton,
            {
              id: 'inpaint',
              text: '인페인팅 씬 생성',
              className: 'back-green',
              onClick: async (
                scene: Scene,
                path: string,
                close: () => void,
              ) => {
                await createInpaintScene(scene, 'SDInpaint', path, close);
              },
            },
          ]
        : [
            favButton,
            {
              id: 'inpaint',
              text: '해당 이미지로 인페인트',
              className: 'back-orange',
              onClick: async (
                scene: InpaintScene,
                path: string,
                close: () => void,
              ) => {
                const replaced = await replaceInpaintSceneImage(scene, path);
                close();
                if (replaced) setInpaintEditScene(scene as InpaintScene);
              },
            },
            {
              id: 'copy-to-original',
              text: '원본 씬으로 이미지 복사',
              className: 'back-green',
              onClick: async (
                scene: InpaintScene,
                path: string,
                close: () => void,
              ) => {
                if (!scene.sceneRef) {
                  appState.pushMessage('원본 씬이 없습니다.');
                  return;
                }
                const orgScene = curSession!.scenes.get(scene.sceneRef);
                if (!orgScene) {
                  appState.pushMessage('원본 씬이 삭제되었거나 이동했습니다.');
                  return;
                }
                const session = curSession!;
                // 되돌리기(2차 묶음 5): 복사 + 원본 이미지 휴지통 = 1항목(deleteUndo.copyImageToOriginalRecorded — 되돌림 = 원본 복원 →
                // 복사본 휴지통, 다시 실행 = 역순). 복사는 원본 형식 유지·겹치지 않는 이름(E9 — webp 가 .png 로 복사되던 결함도 함께 해소)
                const { copied } = await copyImageToOriginalRecorded(session, orgScene, path, async (created) => {
                  let sourcePath = scene.sourceImage
                    ? `${imageService.getImageDir(session, orgScene)}/${scene.sourceImage}`
                    : undefined;
                  if (!sourcePath && scene.preset?.image) {
                    try {
                      const sourceData = dataUriToBase64(
                        (await imageService.fetchVibeImage(session, scene.preset.image))!,
                      );
                      for (const filename of imageService.getOutputs(session, orgScene)) {
                        // 방금 만든 복사본은 후보가 아니다(복사가 목록을 다시 읽어 이제 목록에 있다)
                        if (created.includes(filename)) continue;
                        const candidate = `${imageService.getImageDir(session, orgScene)}/${filename}`;
                        const candidateData = dataUriToBase64(
                          (await imageService.fetchImage(candidate))!,
                        );
                        if (candidateData === sourceData) {
                          sourcePath = candidate;
                          break;
                        }
                      }
                    } catch (e) {
                      console.warn('원본 인페인트 이미지 확인 실패:', e);
                    }
                  }
                  return sourcePath && (await backend.existFile(sourcePath)) ? sourcePath : undefined;
                });
                if (!copied) {
                  appState.pushMessage('이미지를 원본 씬으로 복사하지 못했습니다.', 'error');
                  return;
                }
                setDisplayScene(undefined);
                if (onClose) onClose(0);
                close();
              },
            },
          ];
    buttons.push({
      id: 'variant',
      text: '이미지 변형',
      className: 'back-gray',
      // @ts-ignore
      onClick: async (scene: Scene, path: string, close: () => void) => {
        const menu = await appState.pushDialogAsync({
          type: 'select',
          text: '이미지 변형 방법을 선택해주세요',
          items: [
            {
              text: '이미지 변형 씬 생성',
              value: 'create',
            },
          ].concat(
            oneTimeFlows.map((x) => ({
              text: x.text,
              value: x.text,
            })),
          ),
        });
        if (!menu) return;
        if (menu === 'create') {
          const flows = workFlowService.i2iFlows;
          const items = flows.map((x) => ({
            text: (x.def.emoji ?? '') + x.def.title,
            value: x.getType(),
          }));
          const method = await appState.pushDialogAsync({
            type: 'select',
            text: '변형 씬에서 사용할 방법을 선택해주세요',
            items,
          });
          if (!method) return;
          await createInpaintScene(scene, method, path, close);
        } else {
          let image = await imageService.fetchImage(path);
          image = dataUriToBase64(image!);
          const job = await extractPromptDataFromBase64(image);
          const menuItem = oneTimeFlowMap.get(menu)!;
          const input = menuItem.getInput
            ? await menuItem.getInput(curSession!)
            : undefined;
          menuItem.handler(curSession!, scene, image, undefined, job, input);
        }
      },
    });

    // 아래 세 함수는 panel useMemo(렌더 중 바로 실행됨)가 값으로 읽으므로 **그보다 먼저** 선언한다 —
    // 뒤에 두면 편집 창을 여는 순간 「Cannot access before initialization」(2026-11-25 실기에서 발견).
    // 그리드 닫기(✕·Esc·뒤로, 편집 창 닫기가 함께 닫을 때) — 종전 그리드 onEscape 와 같은 정리
    const closeGridOf = (scene: GenericScene) => {
      gameService.refreshList(curSession!, scene);
      setDisplayScene(undefined);
      setDisplayFocus(undefined);
    };
    // 편집 창 ✕·Esc·뒤로 — 아래 같은 씬의 그리드도 닫을지는 planCloseEditor(EDITOR_CLOSE_CLOSES_GRID) 한 곳이 정한다
    const closeSceneEditor = () => {
      const st = sceneScreenRef.current;
      const { closesGrid } = planCloseEditor(st);
      setEditingScene(undefined);
      if (closesGrid && st.gridScene) closeGridOf(st.gridScene);
    };
    // 편집 창 [이미지] — 아래에 같은 씬의 그리드가 있으면 편집 창만 닫고, 없으면 같은 틱에 그 씬의 그리드를 연다(쌓임 2단 이하)
    const showSceneImages = () => {
      const st = sceneScreenRef.current;
      const { next, gridReplaced } = planShowImages(st);
      if (gridReplaced) {
        if (st.gridScene) gameService.refreshList(curSession!, st.gridScene);
        setDisplayFocus(undefined);
        setDisplayScene(next.gridScene);
      }
      setEditingScene(undefined);
    };

    const [adding, setAdding] = useState<boolean>(false);
    const panel = useMemo(() => {
      if (type === 'scene') {
        return (
          <>
            {inpaintEditScene && (
              <FloatView
                priority={3}
                ownsGenControl
                onEscape={() => setInpaintEditScene(undefined)}
              >
                <InPaintEditor
                  editingScene={inpaintEditScene}
                  onConfirm={() => {
                    if (resultViewerRef.current)
                      resultViewerRef.current.setInpaintTab();
                    setInpaintEditScene(undefined);
                  }}
                  onDelete={() => {}}
                />
              </FloatView>
            )}
            {editingScene && (
              // 씬 편집 창 — 전역 되돌리기 단축키 허용(D9). 인페인트 편집 창은 붓 Ctrl+Z 전용이라 붙이지 않는다(D10)
              // 머리줄 = 씬 화면 머리(headerSlot, 2026-11-25) — ✕·Esc·뒤로는 closeSceneEditor(아래 같은 씬 그리드도 함께)
              <FloatView
                priority={2}
                allowUndo
                headerSlot
                onEscape={closeSceneEditor}
              >
                <EditorSceneModeHeader
                  scene={editingScene}
                  onImages={showSceneImages}
                />
                <SceneEditor
                  scene={editingScene as Scene}
                  initialTab={editingSceneTab}
                  onClosed={() => {
                    setEditingScene(undefined);
                  }}
                  onDeleted={() => {
                    if (showPannel) {
                      setDisplayScene(undefined);
                    }
                  }}
                />
              </FloatView>
            )}
          </>
        );
      }
      return (
        <>
          {inpaintEditScene && (
            <FloatView
              priority={3}
              ownsGenControl
              onEscape={() => setInpaintEditScene(undefined)}
            >
              <InPaintEditor
                editingScene={inpaintEditScene}
                onConfirm={() => {
                  setInpaintEditScene(undefined);
                }}
                onDelete={() => {}}
              />
            </FloatView>
          )}
          {(editingScene || adding) && (
            // 변형 씬 편집 창도 같은 머리(모드 행동 동등성) — 새 변형 씬 추가(adding)는 그리드가 없는 경로라 머리 내용 없음
            <FloatView
              priority={2}
              ownsGenControl
              headerSlot
              onEscape={() => {
                closeSceneEditor();
                setAdding(false);
              }}
            >
              {editingScene && !adding && (
                <EditorSceneModeHeader
                  scene={editingScene}
                  onImages={showSceneImages}
                />
              )}
              <InPaintEditor
                editingScene={editingScene as InpaintScene}
                onConfirm={() => {
                  setEditingScene(undefined);
                  setAdding(false);
                }}
                onDelete={() => {
                  setDisplayScene(undefined);
                }}
              />
            </FloatView>
          )}
        </>
      );
    }, [editingScene, inpaintEditScene, adding]);

    const onEdit = async (scene: GenericScene) => {
      setEditingScene(scene);
    };

    const isMainImage = (path: string) => {
      const filename = path.split('/').pop()!;
      return !!(displayScene && displayScene.mains.includes(filename));
    };

    const onFilenameChange = (src: string, dst: string) => {
      if (type === 'scene') {
        const scene = displayScene as Scene;
        src = src.split('/').pop()!;
        dst = dst.split('/').pop()!;
        if (scene.mains.includes(src) && !scene.mains.includes(dst)) {
          scene.mains = scene.mains.map((x) => (x === src ? dst : x));
        } else if (!scene.mains.includes(src) && scene.mains.includes(dst)) {
          scene.mains = scene.mains.map((x) => (x === dst ? src : x));
        }
      }
    };

    const resultViewerRef = useRef<any>(null);
    const resultViewer = useMemo(() => {
      if (displayScene) {
        // 씬 탭 이동(W1): 그리드 표시 순서(검색/필터 반영)대로 이전/다음 씬 계산.
        // 뷰어가 열려 있는 동안엔 검색어/필터를 바꿀 수 없으므로 메모 시점 목록으로 충분.
        const navScenes = getFilteredScenes();
        const navIdx = navScenes.findIndex((s) => s.name === displayScene.name);
        const goScene = (delta: number) => {
          const next = navIdx >= 0 ? navScenes[navIdx + delta] : undefined;
          if (!next) return;
          gameService.refreshList(curSession!, displayScene);
          setDisplayFocus(undefined);
          setDisplayScene(next);
        };
        // 「상세 보기로 바로 열기」 — 지금 뷰어의 씬·초점이 이미지 뷰 칸에서 연 그것일 때만(닫으면 뷰어 전체를 닫고 표시를 푼다)
        const direct =
          !!displayDirect && displayDirect.scene === displayScene && displayDirect.filename === displayFocus;
        return (
          <FloatView
            // 씬 고유 key: 열린 채 다른 씬으로 바뀔 때 리마운트시켜 마운트 refresh·탭 상태를 초기화
            key={displayScene.type + '-' + displayScene.name}
            priority={2}
            showToolbar
            // 이미지 그리드(그 안의 이미지 상세도 허용 창) — 전역 되돌리기 단축키 허용(D9)
            allowUndo
            // 머리줄 = 씬 화면 머리(씬 이름 · [이미지 | 편집] · 이전/다음 씬 — ResultViewer 가 포털로 그림, 2026-11-25)
            headerSlot
            onEscape={() => closeGridOf(displayScene)}
          >
            <ResultViewer
              ref={resultViewerRef}
              scene={displayScene}
              focusFilename={displayFocus}
              sceneNav={{
                hasPrev: navIdx > 0,
                hasNext: navIdx >= 0 && navIdx < navScenes.length - 1,
                go: goScene,
              }}
              // 위에 씬 편집 창이 쌓여 있는 동안 그리드 단축키를 끈다(2026-11-25)
              coveredByEditor={!!editingScene}
              onDirectDetailClose={
                direct
                  ? () => {
                      setDisplayDirect(undefined);
                      closeGridOf(displayScene);
                    }
                  : undefined
              }
              isMainImage={isMainImage}
              onFilenameChange={onFilenameChange}
              onEdit={onEdit}
              buttons={buttons}
              onSampleExtract={
                type === 'scene'
                  ? (seeds: number[]) => {
                      const sourceScene = displayScene;
                      gameService.refreshList(curSession!, sourceScene);
                      setDisplayScene(undefined);
                      const allScenes = curSession!.getScenes('scene');
                      const targetScenes = allScenes.filter(
                        (s) => s.name !== sourceScene.name,
                      );
                      if (targetScenes.length === 0) {
                        appState.pushMessage('대상 씬이 없습니다.');
                        return;
                      }
                      setSceneSelector({
                        type: 'scene',
                        text: `🎲 샘플 뽑기 (${seeds.length}개 시드)`,
                        scenes: targetScenes,
                        callback: (selected) => {
                          setSceneSelector(undefined);
                          if (selected.length === 0) return;
                          appState.pushDialog({
                            type: 'confirm',
                            text: `${selected.length}개 씬에 ${seeds.length}개 시드로 각각 이미지를 생성하시겠습니까?\n(총 ${selected.length * seeds.length}장)`,
                            callback: async () => {
                              const workflow = curSession!.selectedWorkflow;
                              if (!workflow) {
                                appState.pushMessage(
                                  '워크플로우가 선택되지 않았습니다.',
                                );
                                return;
                              }
                              const [wfType, , shared] =
                                curSession!.getCommonSetup(workflow);
                              const originalSeed = shared?.seed;
                              try {
                                for (const targetScene of selected) {
                                  for (const seed of seeds) {
                                    if (shared) shared.seed = seed;
                                    await queueWorkflow(
                                      curSession!,
                                      workflow,
                                      targetScene,
                                      1,
                                    );
                                  }
                                }
                                appState.pushMessage(
                                  `${selected.length * seeds.length}개 이미지 생성이 예약되었습니다.`,
                                );
                              } catch (e: any) {
                                appState.pushMessage(
                                  `샘플 뽑기 오류: ${e.message}`,
                                );
                              } finally {
                                if (shared) shared.seed = originalSeed;
                              }
                            },
                          });
                        },
                      });
                    }
                  : undefined
              }
            />
          </FloatView>
        );
      }
      return <></>;
    }, [displayScene, displayFocus, getFilteredScenes, editingScene, displayDirect]);

    const [sceneSelector, setSceneSelector] = useState<
      SceneSelectorItem | undefined
    >(undefined);
    // 컨텍스트 메뉴 「선택 작업」의 변형 씬 일괄 작업이 이 탭의 씬 선택 창을 빌려 쓴다(2026-10-04 P2~P4, sceneSelectorHost).
    useEffect(() => {
      if (!isActive) return;
      return registerSceneSelectorHost(type, setSceneSelector);
    }, [type, isActive]);

    // 씬 휴지통·아티스트 태깅은 전역 승격(appState.sceneTrashOpen/artistTagOpen,
    // 퀵 메뉴 P2) — 모달 호스트는 App.tsx 전역 오버레이, 버튼은 portable 공유 JSX.
    // 툴바 ⋯(더보기) 오버플로 메뉴
    const [showToolbarMenu, setShowToolbarMenu] = useState(false);
    // 툴바 버튼 드래그 재배치 (클래식 툴바에선 비활성)
    const toolbarDrag = useToolbarDragState('scene');
    const toolbarDragActive = toolbarDrag.active;
    const { drop: toolbarRowDrop, isOver: toolbarRowOver } =
      useToolbarRowDrop('scene', 'scene');
    const {
      ref: toolbarScrollRef,
      hint: toolbarScrollHint,
      onScroll: updateToolbarScrollHint,
    } = useHScrollHint<HTMLDivElement>();
    // 드롭 타깃 커넥터와 스크롤 힌트 ref 를 한 요소에 함께 건다.
    const toolbarRowRef = useCallback(
      (el: HTMLDivElement | null) => {
        (toolbarRowDrop as any)(el);
        toolbarScrollRef.current = el;
      },
      [toolbarRowDrop, toolbarScrollRef],
    );
    // PC 씬 툴바 버튼 이름(2026-11-18, 아이콘 아래 작은 이름 — 환경설정 「버튼 이름 표시」, 기본 켬).
    // PC 그룹 툴바의 아이콘 모드만(모바일·클래식 툴바·레거시 글자 설정은 종전 그대로). 이미지생성·이미지변형 탭 공용.
    // 한 줄에 다 들어가면 이름 보임('show'), 아니면 이름 숨김('measure' — 지금 모습 + 측정용 숨은 이름).
    const buttonNamesEnabled =
      !isMobile &&
      !appState.uiToolbar.classic &&
      !appState.sceneToolbarLegacyText &&
      appState.uiToolbarButtonNames &&
      !!showPannel &&
      !v2Layout;
    const { rowRef: toolbarOuterRef, mode: buttonNameMode } =
      useButtonNameStage(buttonNamesEnabled);

    const [bmRev, setBmRev] = useState(0);
    useEffect(() => {
      const onBookmarkUpdated = () => setBmRev((r) => r + 1);
      sessionService.addEventListener('bookmark-updated', onBookmarkUpdated);
      return () =>
        sessionService.removeEventListener(
          'bookmark-updated',
          onBookmarkUpdated,
        );
    }, []);
    const sceneBookmark = sessionService.getSceneBookmark(curSession.name);

    const toggleSceneSearch = useCallback(() => {
      setShowSceneSearch((prev) => {
        if (prev) {
          setSceneSearchQuery('');
        } else {
          setTimeout(() => sceneSearchRef.current?.focus(), 50);
        }
        return !prev;
      });
    }, []);

    // 씬 카드 드래그의 순서 변경(단일 드롭·드롭 없이 끝난 원위치 복귀) — 되돌리기 계측(U1).
    // react-dnd 는 hover 중 순서를 바꾸지 않아 드롭 1회 = 변경 1회. 원위치 복귀처럼 순서가 그대로면 기록하지 않는다(A13).
    const moveScene = (draggingScene: GenericScene, targetIndex: number) => {
      if (!curSession) return;
      recordSceneOrder(curSession, draggingScene.type, UNDO_TEXT.sceneOrderDrag, () =>
        curSession.moveScene(draggingScene, targetIndex),
      );
    };

    const moveScenes = (
      selectedScenes: GenericScene[],
      targetIndex: number,
    ) => {
      if (!curSession || selectedScenes.length === 0) return;
      const stype = selectedScenes[0].type;
      const allScenes = curSession.getScenes(stype);
      const selectedSet = new Set(selectedScenes.map((s) => s.name));

      // 선택된 씬들을 제외한 나머지 목록
      const remaining = allScenes.filter((s) => !selectedSet.has(s.name));

      // targetIndex에서 선택된 씬들 중 앞에 있던 것들을 보정
      let offset = 0;
      for (let i = 0; i < targetIndex && i < allScenes.length; i++) {
        if (selectedSet.has(allScenes[i].name)) offset++;
      }
      const insertAt = targetIndex - offset;

      // 선택된 씬들을 현재 순서대로 유지하면서 삽입
      const sorted = selectedScenes.sort(
        (a, b) => allScenes.indexOf(a) - allScenes.indexOf(b),
      );
      for (let i = 0; i < sorted.length; i++) {
        remaining.splice(insertAt + i, 0, sorted[i]);
      }

      // 맵 재구성 — 순서 변경 단일 지점(Session.reorderScenes). 다중 드롭 1회 = 되돌리기 1항목(U1)
      recordSceneOrder(curSession, stype, UNDO_TEXT.sceneOrderDrag, () =>
        curSession.reorderScenes(stype, remaining),
      );
    };

    // ── 씬 툴바 버튼 바인딩: 레지스트리 id → 실제 버튼 노드 ──
    // 구성·순서는 TOOLBAR_VIEW_MAIN 의 'scene' 영역(models/uiLayout.ts)이 결정한다.
    // 모바일은 텍스트 대신 아이콘으로 폭을 줄인다(줄 밀림 방지). 단 클래식 툴바
    // 토글이 켜지면 예전처럼 텍스트로 표시(mobileIcon=false).
    // mobileIcon = 모바일 행 레이아웃(가로 스크롤·sticky ⋯)까지 좌우하므로 별도 유지.
    const pickImportImage = () => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = IMPORT_IMAGE_ACCEPT;
      input.onchange = (e: any) => {
        const file = e.target.files?.[0];
        if (file) {
          appState.handleFile(file);
        }
      };
      input.click();
    };
    const mobileIcon = isMobile && !appState.uiToolbar.classic;
    // 버튼 내용의 아이콘화 여부 — PC 도 기본 아이콘. 텍스트 복원은 개인 설정
    // "씬 툴바 텍스트 버튼(레거시)" 또는 클래식 툴바 토글이 담당.
    const iconMode =
      mobileIcon ||
      (!isMobile &&
        !appState.uiToolbar.classic &&
        !appState.sceneToolbarLegacyText);
    // PC 아이콘 모드만(모바일 제외) — 모바일 글자 버튼을 그대로 두면서 PC 만 아이콘으로 바꿀 때 쓴다.
    const pcIconMode = !isMobile && iconMode;
    // PC 씬 툴바 그룹(2026-10-04 T5, 2-D 그룹 캡션) — 모바일·클래식 툴바는 그룹 없이 종전 그대로.
    // 레거시 글자 설정(sceneToolbarLegacyText)은 버튼만 글자로 바꾸고 그룹·캡션은 유지한다.
    const groupedToolbar = !isMobile && !appState.uiToolbar.classic;
    // 「캡처」(2026-11-25) — 아래 toolbarButtons 맵(렌더 중 바로 만들어짐)이 값으로 읽으므로 **그보다 먼저** 선언한다.
    // 「보이는 씬」은 버튼을 누른 순간 격자 스크롤 상자에 조금이라도 걸친 카드 — 창을 열 때 한 번 계산해 고정한다.
    const openCapture = () => {
      const grid = gridContainerRef.current;
      const visible: string[] = [];
      if (imageViewOnRef.current) {
        // 이미지 뷰 = 화면에 칸이 하나라도 보이는 씬(가상 격자의 보이는 범위)
        visible.push(...(imageViewRef.current?.visibleSceneNames() ?? []));
      } else if (grid) {
        const g = grid.getBoundingClientRect();
        const box = { x: g.left, y: g.top, w: g.width, h: g.height };
        for (const s of getFilteredScenes()) {
          const el = document.getElementById(`scene-cell-${type}-${s.name}`);
          if (!el) continue;
          const r = el.getBoundingClientRect();
          if (rectsOverlap(box, { x: r.left, y: r.top, w: r.width, h: r.height })) visible.push(s.name);
        }
      }
      setCaptureOpen({ visible });
    };
    // 범위 → 씬 목록. 지금 목록 = 검색으로 걸러진 목록(getFilteredScenes), 선택한 씬 = 이 탭의 선택(탭 순서),
    // 보이는 씬 = 연 순간 고정한 이름들(목록 순서). 데이터는 읽기만 한다.
    const captureScenesFor = (scope: string): GenericScene[] => {
      if (scope === 'selected') {
        if (appState.selectedScenesType !== type) return [];
        return curSession
          .getScenes(type)
          .filter((x) => !filterFunc || filterFunc(x))
          .filter((s) => appState.selectedScenes.has(s.name));
      }
      if (scope === 'visible') {
        const names = new Set(captureOpen?.visible ?? []);
        return getFilteredScenes().filter((s) => names.has(s.name));
      }
      return getFilteredScenes();
    };
    const capturePlanFor = (scope: string, opts: CaptureOptions) => {
      let data = captureScenesFor(scope).map((s) => captureSceneData(curSession, s));
      if (scope === 'random') {
        // 랜덤 씬 = 지금 목록에서 무작위로 고름(빈 씬 포함이 꺼져 있으면 담을 이미지가 있는 씬만 후보)
        const pool = opts.includeEmpty ? data : data.filter((s) => captureSceneHasContent(s, opts.perScene));
        data = pickRandomSubset(pool, opts.randomCount);
      }
      return planCapture(
        buildSceneCaptureContent(data, opts),
        opts,
        captureAspectForCardStyle(curSession.sceneCardStyle?.[type]),
        capturePixelLimit(),
      );
    };
    const runCapture = (scope: string, opts: CaptureOptions, plan: CapturePlan) => {
      setCaptureOpen(undefined);
      // 랜덤 씬은 실행하는 순간 다시 뽑는다(요약의 장수·줄 수는 같은 규칙이라 그대로)
      const finalPlan = scope === 'random' ? capturePlanFor(scope, opts) : plan;
      void runCaptureSheet(curSession, finalPlan, opts, captureFileStem(curSession.name, new Date()));
    };
    const captureCounts: Record<CaptureSceneScope, number> | undefined = captureOpen
      ? {
          list: captureScenesFor('list').length,
          selected: captureScenesFor('selected').length,
          visible: captureScenesFor('visible').length,
          // 랜덤 씬의 후보 수(지금 목록) — 창이 고를 씬 수와 비교해 칸 글자를 만든다
          random: captureScenesFor('list').length,
        }
      : undefined;
    // 「보기 방식」(2026-11-26 이미지 뷰) — 툴바 ⋯·모바일 더보기에서 고른다(PC 보기 설정 묶음에는 드롭다운).
    // 아래 toolbarButtons 맵이 값으로 읽으므로 그보다 먼저 선언한다.
    const openSceneViewModeMenu = async () => {
      const menu = buildSceneViewModeMenu(sceneViewModeOf(type));
      const choice = await appState.pushDialogAsync({
        type: 'select',
        text: menu.text,
        items: menu.items,
      });
      if (!choice) return;
      setSceneViewMode(type, normalizeSceneViewMode(choice));
    };
    // 이미지 뷰 칸의 동작 — 이미지 = 그 씬의 이미지 상세 보기를 그 이미지로 바로(2026-11-26, 닫으면 씬 목록으로),
    // 이미지 메뉴 「이미지 그리드에서 보기」 = 그 씬의 이미지 그리드를 그 이미지 위치로(종전 칸 누름), 씬 = 씬 카드 우클릭과 같은 씬 메뉴
    const openImageFromView = (scene: GenericScene, filename: string) => {
      setDisplayDirect({ scene, filename });
      setDisplayFocus(filename);
      setDisplayScene(scene);
    };
    const openGridFromView = (scene: GenericScene, filename: string) => {
      setDisplayDirect(undefined);
      setDisplayFocus(filename);
      setDisplayScene(scene);
    };
    // 칸 왼쪽 위 별 — 그리드·상세 보기의 별과 같은 되돌리기 기록 길(models/imageStateUndo)
    const toggleFavoriteFromView = (scene: GenericScene, filename: string) =>
      toggleImageFavorite(curSession!, scene, filename);
    const openSceneFromView = (scene: GenericScene) => {
      setDisplayFocus(undefined);
      setDisplayScene(scene);
    };
    const openSceneMenuFromView = (scene: GenericScene, e: React.MouseEvent) => {
      appState.contextSceneType = scene.type;
      showSceneContextMenu({ event: e, props: { ctx: { type: 'scene', scene } } });
    };
    // 「씬 별로」 첫 칸의 호버 버튼 넷(PC) — 씬 카드의 네 버튼과 같은 동작
    const queueAddFromView = (scene: GenericScene) => void addSceneToQueue(curSession, scene);
    const queueRemoveFromView = (scene: GenericScene) => taskQueueService.removeTasksFromScene(scene);
    const editSceneFromView = (scene: GenericScene) => setEditingScene(scene);
    const toggleBookmarkFromView = (scene: GenericScene) =>
      // 절대값 + 되돌리기 기록(U2a) — 씬 카드와 같은 길
      void toggleSceneBookmarkRecorded(curSession, scene);
    const toolbarButtons: Record<string, ReactNode> = {
      'add-scene': (
        <Tooltip content="씬 추가">
          <button className={`round-button${iconMode ? ' icon-only' : ''} back-sky`} onClick={addScene}>
            {iconMode ? <ActionIcon id="add-scene" size={18} /> : '씬 추가'}
          </button>
        </Tooltip>
      ),
      'queue-add': (
        <SceneQueueMenu session={curSession} type={type} selectedOnly={selectedCount > 0}>
          <Tooltip
            content={
              selectedCount > 0
                ? `선택한 씬 예약 추가 (${selectedCount})`
                : '모든 씬 예약 추가'
            }
          >
          <button
            className={`round-button${iconMode && selectedCount === 0 ? ' icon-only' : ''} back-sky`}
            aria-label={
              selectedCount > 0
                ? `선택한 씬 예약 추가 (${selectedCount})`
                : '모든 씬 예약 추가'
            }
            onClick={
              selectedCount > 0
                ? addSelectedToQueue
                : addAllToQueue
            }
          >
            {iconMode ? (
              // 예약제거(달력✕, 씬 카드)와 짝을 이루는 달력+ 아이콘(사전 queue-add). 선택 중엔 수 병기
              <>
                <ActionIcon id="queue-add" size={18} />
                {selectedCount > 0 && (
                  <span className="ml-1 text-xs">
                    {selectedCount}
                  </span>
                )}
              </>
            ) : selectedCount > 0 ? (
              `선택 씬 예약추가 (${selectedCount})`
            ) : (
              '모두 예약추가'
            )}
          </button>
          </Tooltip>
        </SceneQueueMenu>
      ),
      'export-images': (
        <Tooltip content="이미지 내보내기">
          <button
            className={`round-button${iconMode ? ' icon-only' : ''} back-gray`}
            onClick={() => appState.exportPackage(type)}
          >
            {iconMode ? (
              <ActionIcon id="export-images" size={18} />
            ) : (
              <>
                {isMobile ? '' : '이미지 '}
                내보내기
              </>
            )}
          </button>
        </Tooltip>
      ),
      'quick-export': (
        <Tooltip content="기본 프리셋으로 한 번에 내보내기">
          <button
            className="round-button back-sky"
            onClick={() => appState.quickExportPackage(type)}
          >
            {/* 아이콘 모드 = 번개+내보내기 아이콘 조합(2026-07-18 사용자). ⚡ 글자 → 사전 아이콘(2026-10-04 I1) */}
            {iconMode ? (
              <>
                <ActionIcon id="quick-export" size={18} />
                <ActionIcon id="export-images" size={18} className="ml-0.5" />
              </>
            ) : (
              <>
                <ActionIcon id="quick-export" size={18} />
                {isMobile ? '' : ' 빠른 내보내기'}
              </>
            )}
          </button>
        </Tooltip>
      ),
      'batch-process': (
        <Tooltip content="대량 작업">
          <button
            className={`round-button${iconMode ? ' icon-only' : ''} back-gray`}
            onClick={() => {
              appState.openBatchProcessMenu(type, setSceneSelector);
            }}
          >
            {/* PC 도 아이콘 모드면 아이콘(2026-10-04 T5 그룹 툴바 — 이전엔 PC 글자 유지). 글자는 레거시 글자 설정·클래식 툴바 */}
            {iconMode ? <ActionIcon id="batch-process" size={18} /> : '대량 작업'}
          </button>
        </Tooltip>
      ),
      'multi-select': (
        <Tooltip content="다중 선택">
          <button
            className={`round-button${iconMode && selectedCount === 0 ? ' icon-only' : ''} ${
              appState.sceneSelectionMode ? 'back-sky toggle-on' : 'back-gray'
            }`}
            aria-pressed={appState.sceneSelectionMode}
            data-toolbar-toggle="multi-select"
            // 이미지 뷰에서는 여러 씬 선택이 없다(씬 카드 보기 전용)
            disabled={imageViewOn}
            title={imageViewOn ? SCENE_VIEW_TEXT.selectDisabled : undefined}
            onClick={() => {
              if (appState.sceneSelectionMode) {
                appState.sceneSelectionMode = false;
                appState.clearSceneSelection();
              } else {
                appState.sceneSelectionMode = true;
              }
            }}
          >
            {iconMode ? (
              <>
                <ActionIcon id="multi-select" size={18} />
                {selectedCount > 0 && (
                  <span className="ml-1 text-xs">
                    {selectedCount}
                  </span>
                )}
              </>
            ) : appState.sceneSelectionMode ? (
              `선택중 ${selectedCount}`
            ) : (
              '선택 모드'
            )}
          </button>
        </Tooltip>
      ),
      // 해상도 변경: PC 아이콘 모드는 아이콘+툴팁(2026-10-04 T5 그룹 툴바). 모바일은 글자·툴팁 없음 그대로(2026-07-18 사용자)
      'change-resolution': isMobile ? (
        <button
          className="round-button back-gray"
          onClick={() => {
            appState.openChangeResolutionMenu(type, setSceneSelector);
          }}
        >
          해상도
        </button>
      ) : (
        <Tooltip content="해상도 변경">
          <button
            className={`round-button${pcIconMode ? ' icon-only' : ''} back-gray`}
            onClick={() => {
              appState.openChangeResolutionMenu(type, setSceneSelector);
            }}
          >
            {pcIconMode ? <ActionIcon id="change-resolution" size={18} /> : '해상도 변경'}
          </button>
        </Tooltip>
      ),
      'webp-convert': (
        <Tooltip content="선택 씬의 PNG를 WebP로 변환(용량 절감, 메타데이터 보존)">
          <button
            className="round-button back-gray"
            onClick={() => {
              appState.openConvertToWebpMenu(type, setSceneSelector);
            }}
          >
            {/* 아이콘 모드 = 'WebP' 단축 표기(2026-07-18 사용자), 모바일도 단축 */}
            {isMobile || iconMode ? 'WebP' : 'WebP 변환'}
          </button>
        </Tooltip>
      ),
      'import-image': (
        <Tooltip content="이미지 프롬프트 추출">
          <button
            className="round-button icon-only back-gray"
            onClick={pickImportImage}
          >
            <ActionIcon id="import-image" size={18} />
          </button>
        </Tooltip>
      ),
      'scene-view-mode': (
        <Tooltip content={SCENE_VIEW_TEXT.label}>
          <button
            className={`round-button${iconMode ? ' icon-only' : ''} back-gray`}
            aria-label={SCENE_VIEW_TEXT.label}
            onClick={() => void openSceneViewModeMenu()}
          >
            {iconMode ? <ActionIcon id="scene-view-mode" size={18} /> : SCENE_VIEW_TEXT.label}
          </button>
        </Tooltip>
      ),
      'scene-capture': (
        <Tooltip content={CAPTURE_TEXT.tooltip}>
          <button
            className={`round-button${iconMode ? ' icon-only' : ''} back-gray`}
            onClick={openCapture}
          >
            {iconMode ? <ActionIcon id="scene-capture" size={18} /> : CAPTURE_TEXT.button}
          </button>
        </Tooltip>
      ),
      // 'artist-tag'·'scene-trash' 는 portable 공유 JSX(PortableToolbarButtons)로
      // 이관(B군 승격) — buttonNode 의 shared 폴백이 렌더한다.
      'scene-search': (
        <Tooltip content="씬 검색">
          <button
            className={`round-button icon-only ${showSceneSearch ? 'back-sky toggle-on' : 'back-gray'}`}
            aria-pressed={showSceneSearch}
            data-toolbar-toggle="scene-search"
            onClick={toggleSceneSearch}
          >
            <ActionIcon id="scene-search" size={18} />
          </button>
        </Tooltip>
      ),
      'image-review': (
        <Tooltip content="이미지를 크게 넘겨보며 검수">
          <button
            className={`round-button${iconMode ? ' icon-only' : ''} back-gray`}
            onClick={() => setImageReview({})}
          >
            <ActionIcon id="image-review" size={18} />
            {!iconMode && <span className="ml-1">이미지 검수</span>}
          </button>
        </Tooltip>
      ),
      'scene-find': (
        <Tooltip content="목록을 좁히지 않고 씬 위치로 이동">
          <button className={`round-button${iconMode ? ' icon-only' : ''} back-gray`} onClick={findScene}>
            <ActionIcon id="scene-find" size={18} />
            {!iconMode && <span className="ml-1">씬 위치로 이동</span>}
          </button>
        </Tooltip>
      ),
      'artist-breakdown': (
        <Tooltip content="좌측 프롬프트의 작가 태그를 하나씩 분리해 default 씬에 예약">
          <button
            className={`round-button${iconMode ? ' icon-only' : ''} back-gray`}
            onClick={() => queueArtistBreakdown(curSession)}
          >
            <ActionIcon id="artist-breakdown" size={18} />
            {!iconMode && <span className="ml-1">작가 분해</span>}
          </button>
        </Tooltip>
      ),
      // 작가 태그 artist: 접두 전환(2026-09-26): 긍정 프롬프트 칸 전체, 구획마다 있으면 떼고 없는 작가(태그 DB)엔 붙임. 확인창 뒤 적용.
      'artist-prefix-toggle': (
        <Tooltip content="긍정 프롬프트의 작가 태그 artist: 접두 전환 — 있으면 제거, 없으면 추가(태그 DB 기준)">
          <button
            className={`round-button${iconMode ? ' icon-only' : ''} back-gray`}
            onClick={() => applyArtistPrefixBatch(curSession)}
          >
            <ActionIcon id="artist-prefix-toggle" size={18} />
            {!iconMode && <span className="ml-1">작가 접두 전환</span>}
          </button>
        </Tooltip>
      ),
      'bookmark-jump': (
        <Tooltip content="북마크된 씬으로 이동">
          <button
            className={`round-button icon-only ${sceneBookmark ? 'back-orange toggle-on' : 'back-gray'}`}
            data-toolbar-toggle="bookmark-jump"
            onClick={() => {
              if (!sceneBookmark) {
                appState.pushMessage('북마크된 씬이 없습니다.');
                return;
              }
              if (sceneBookmark.type !== type) {
                appState.pushMessage(
                  `북마크된 씬은 ${
                    sceneBookmark.type === 'scene' ? '일반' : '인페인트'
                  } 탭에 있습니다.`,
                );
                return;
              }
              if (imageViewOn) {
                if (!imageViewRef.current?.scrollToScene(sceneBookmark.name)) {
                  appState.pushMessage(SCENE_VIEW_TEXT.noImageToReveal(sceneBookmark.name));
                }
                return;
              }
              const el = document.getElementById(
                `scene-cell-${type}-${sceneBookmark.name}`,
              );
              if (el) {
                el.scrollIntoView({
                  behavior: 'smooth',
                  block: 'center',
                });
              } else {
                appState.pushMessage('북마크된 씬을 찾을 수 없습니다.');
              }
            }}
          >
            <ActionIcon id="bookmark-jump" size={18} />
          </button>
        </Tooltip>
      ),
      // 'scene-template' 은 프로젝트 바 레지스트리로 이동(씬 템플릿 개편 2026-07-18)
      // — 공유 JSX(PortableToolbarButtons)가 렌더한다.
      'shortcut-help': !isMobile && (
        <Tooltip content="단축키 도움말">
          <button
            className="round-button back-gray"
            onClick={() => {
              appState.showSceneCheatsheet = !appState.showSceneCheatsheet;
            }}
          >
            <ActionIcon id="shortcut-help" size={18} />
            <span className="ml-1 text-xs hidden lg:inline">H</span>
          </button>
        </Tooltip>
      ),
    };
    // portable 공유 버튼(find-replace·empty-image-trash 등) — 크로스 영역 렌더용.
    // variant='scene': 타 영역발 버튼도 씬 툴바 표준 스타일(배경형)로 적응 렌더.
    // iconOnly=iconMode: 텍스트 포함 버튼(piece-editor)도 아이콘 모드에선 아이콘+툴팁.
    const shared = portableToolbarButtons({
      mobileIcon: iconMode,
      variant: 'scene',
      iconOnly: iconMode,
    });
    const buttonNode = (id: string): ReactNode =>
      toolbarButtons[id] ?? shared[id];

    // 사용자 설정(appState.uiToolbar, observable)에 따라 인라인/⋯메뉴 배치 결정.
    // 편집 모드 v2: resolveToolbarView 가 전 영역을 해석 → 이 컴포넌트의 'scene' 영역만 사용.
    // 동반 슬롯에 배정된 버튼은 파생 숨김(이동 의미론) — 툴바 표면에서 사라진다
    // (uiToolbar 데이터는 불변, 제외 집합 필터).
    const sceneView = resolveToolbarView(
      TOOLBAR_VIEW_MAIN,
      appState.uiToolbar,
      isMobile,
      companionAssignedIds(appState.companionSlotsView),
    );
    const sceneArea = sceneView.find((a) => a.area === 'scene');
    const toolbarLayout = {
      inline: sceneArea?.inline ?? [],
      menu: sceneArea?.menu ?? [],
    };
    // 커스터마이징 이름(레지스트리 라벨) 조회용 — 크로스 영역 id(portable)의
    // 이름도 표시해야 하므로 View 전체 레지스트리에서 찾는다.
    const sceneName = (id: string) => {
      for (const { registry } of TOOLBAR_VIEW_MAIN) {
        const found = registry.find((b) => b.id === id);
        if (found) return found.name;
      }
      return id;
    };
    // 모바일 V2 더보기 둘째 줄의 칸 라벨 — 레지스트리 v2Label(짧은 이름) 우선, 없으면 name.
    const sceneV2Label = (id: string) => {
      for (const { registry } of TOOLBAR_VIEW_MAIN) {
        const found = registry.find((b) => b.id === id);
        if (found) return found.v2Label ?? found.name;
      }
      return id;
    };
    // 인라인 버튼(드래그 재배치 래퍼 포함) — 그룹 칸이든 종전 한 줄이든 같은 노드를 쓴다.
    // index 는 해석된 inline 배열상의 위치(그룹 렌더 순서와 다를 수 있음 — 삽입은 앵커 id 기준).
    const inlineToolbarButton = (id: string) => (
      <DraggableToolbarButton
        key={id}
        group="scene"
        id={id}
        name={sceneName(id)}
        area="scene"
        index={toolbarLayout.inline.indexOf(id)}
        disabled={!!appState.uiToolbar.classic}
      >
        <ButtonNameSlot name={sceneToolbarLabelOf(id)} mode={buttonNameMode}>
          {buttonNode(id)}
        </ButtonNameSlot>
      </DraggableToolbarButton>
    );
    const toolbarSegments = groupedToolbar
      ? groupToolbarIds(toolbarLayout.inline)
      : [];
    // ⋯ 더보기(PC 그룹 툴바)에서 그룹 없는 버튼 행에 「꺼내면 툴바 끝 기타 칸」 안내 툴팁.
    const otherMenuIds = new Set(
      groupedToolbar
        ? groupToolbarIds(toolbarLayout.menu).find((s) => s.group === TOOLBAR_GROUP_OTHER)
            ?.ids ?? []
        : [],
    );

    return (
      <div
        className={`flex flex-col h-full ${className ?? ''}`}
        onMouseDownCapture={mainDragSurface ? undefined : handleGridMouseDown}
        onClickCapture={mainDragSurface ? undefined : handleGridClick}
      >
        {mainDragSurface && dragBox && isDraggingRef.current && gridContainerRef.current && createPortal(
          <div
            className="fixed bg-sky-500/30 border-2 border-sky-500 rounded pointer-events-none z-[var(--z-dnd-hint)]"
            style={{
              left: Math.min(dragBox.x1, dragBox.x2) + gridContainerRef.current.getBoundingClientRect().left - gridContainerRef.current.scrollLeft,
              top: Math.min(dragBox.y1, dragBox.y2) + gridContainerRef.current.getBoundingClientRect().top - gridContainerRef.current.scrollTop,
              width: Math.abs(dragBox.x2 - dragBox.x1),
              height: Math.abs(dragBox.y2 - dragBox.y1),
            }}
          />, document.body,
        )}
        {sceneSelector && (
          <FloatView priority={0} onEscape={() => setSceneSelector(undefined)}>
            <SceneSelector
              text={sceneSelector.text}
              scenes={sceneSelector.scenes ?? curSession!.getScenes(type)}
              onConfirm={sceneSelector.callback}
              getImage={getImage}
            />
          </FloatView>
        )}
        {captureOpen && captureCounts && (
          <CaptureDialog
            title={CAPTURE_TEXT.sceneTitle}
            variant="scenes"
            scopes={(['list', 'selected', 'visible', 'random'] as const).map((k) => ({
              key: k,
              label: CAPTURE_TEXT.sceneScope[k],
              count: captureCounts[k],
              randomPool: k === 'random',
            }))}
            initialScope={defaultCaptureSceneScope(captureCounts)}
            plan={capturePlanFor}
            onRun={runCapture}
            onClose={() => setCaptureOpen(undefined)}
          />
        )}
        {resultViewer}
        {imageReview && (
          <ImageReview
            session={curSession}
            type={type}
            startScene={imageReview.startScene}
            onClose={() => setImageReview(undefined)}
            onInpaint={async (scene, path) => {
              if (scene.type === 'scene') {
                await createInpaintScene(scene, 'SDInpaint', path, () =>
                  setImageReview(undefined),
                );
                return;
              }
              const replaced = await replaceInpaintSceneImage(scene, path);
              setImageReview(undefined);
              if (replaced) setInpaintEditScene(scene);
            }}
          />
        )}
        {quickPromptScene && (
          <SceneQuickPromptModal
            scene={quickPromptScene.scene}
            anchor={quickPromptScene.anchor}
            onClose={() => setQuickPromptScene(undefined)}
          />
        )}
        {/* 씬 휴지통·아티스트 태깅 모달은 App.tsx 전역 오버레이로 이관(B군 승격) */}
        {panel}
        {!!showPannel && !v2Layout && (
          <div
            ref={toolbarOuterRef as React.RefObject<HTMLDivElement>}
            // 이름 보임 단계면 바깥 줄에도 scene-toolbar-named — 오른쪽 보기 설정 묶음(tb-name-offset)이
            // 툴바 버튼 줄 높이에 맞도록 같은 보정 규칙(App.css .scene-toolbar-named .tb-name-offset)을 받는다.
            className={`flex flex-none pb-1.5 flex-wrap${groupedToolbar ? ' items-end' : ''}${
              buttonNameMode === 'show' ? ' scene-toolbar-named' : ''
            }`}
          >
            {/* 모바일(비클래식): 줄바꿈 대신 가로 스크롤 — 어떤 기기 폭에서도 1줄 보장.
                행 전체가 드롭 타깃(놓으면 인라인 고정) */}
            {/* 모바일: 스크롤바를 숨긴 행이라 가려진 버튼이 있을 때 양 끝에 옅은 화살표 힌트를 띄운다
                (환경설정 탭 바와 같은 HScrollHint). PC 는 줄바꿈이라 래퍼를 contents 로 무력화 */}
            <div className={mobileIcon ? 'relative min-w-0 max-w-full' : 'contents'}>
            <div
              ref={toolbarRowRef}
              data-bn-row=""
              onScroll={mobileIcon ? updateToolbarScrollHint : undefined}
              className={`scene-toolbar-row flex ${
                groupedToolbar
                  ? 'scene-toolbar-grouped flex-wrap'
                  : `gap-1 md:gap-2 items-center ${
                      mobileIcon
                        ? 'flex-nowrap overflow-x-auto no-scrollbars min-w-0 max-w-full [&>*]:flex-none'
                        : 'flex-wrap'
                    }`
              }${buttonNameMode === 'show' ? ' scene-toolbar-named' : ''}${toolbarRowHighlightClass(toolbarDrag, toolbarRowOver)}`}
            >
              {appState.sceneSelectionMode && (
                <Tooltip content="현재 표시된 씬 모두 선택">
                  <button
                    // 그룹 툴바는 행 gap 이 없어(칸 간격은 구분선 칸이 맡음) 첫 칸과 12px 띄운다
                    // 이름 보임 단계에서는 이름 몫만큼 띄워 버튼 줄 높이에 맞춘다(tb-name-offset — 이 버튼은 「전체」 글자가 있어 이름 없음)
                    className={`round-button back-sky${groupedToolbar ? ' mr-3 tb-name-offset' : ''}`}
                    onClick={() =>
                      appState.addScenesToSelection(
                        getFilteredScenes().map((scene) => scene.name),
                        type,
                      )
                    }
                  >
                    {iconMode ? (
                      <>
                        <ActionIcon id="select-all" size={18} />
                        <span className="ml-1 text-xs">전체</span>
                      </>
                    ) : (
                      '모두 선택'
                    )}
                  </button>
                </Tooltip>
              )}
              {groupedToolbar
                ? // PC 그룹 칸: 그룹 순서 고정·그룹 안은 사용자 순서·그룹 없는 버튼은 맨 끝 「기타」 칸(비면 없음).
                  // 칸 사이 구분선은 다음 칸의 ::before(.toolbar-group-sep) — 줄 끝에 선만 남지 않는다.
                  toolbarSegments.map((seg, si) => (
                    <div
                      key={seg.group}
                      role="group"
                      aria-label={seg.caption}
                      data-toolbar-group={seg.group}
                      className={`toolbar-group${si > 0 ? ' toolbar-group-sep' : ''}`}
                    >
                      <div className="toolbar-group-caption text-muted" aria-hidden="true" data-bn-caption="">
                        {seg.caption}
                      </div>
                      <div
                        className="toolbar-group-buttons"
                        data-bn-items=""
                        data-bn-gap-icon={BUTTON_NAME_GAP_ICON_PX}
                        data-bn-gap-label={BUTTON_NAME_GAP_LABEL_PX}
                      >
                        {seg.ids.map(inlineToolbarButton)}
                      </div>
                    </div>
                  ))
                : toolbarLayout.inline.map(inlineToolbarButton)}
              {(toolbarLayout.menu.length > 0 || toolbarDragActive) && (
                // 모바일 가로 스크롤에서도 ⋯ 는 우측에 항상 노출(sticky) —
                // 끝까지 스크롤하면 제자리에 자연 합류. PC 는 팝오버 앵커용 relative.
                // 메뉴가 비어도 드래그 중엔 반투명 유령 ⋯(드롭 타깃)로 나타난다.
                <div
                  className={
                    mobileIcon
                      ? 'sticky right-0 bg-[var(--c-surface)] pl-1'
                      : groupedToolbar && toolbarSegments.length > 0
                        ? 'relative toolbar-group-sep'
                        : 'relative'
                  }
                >
                  {mobileIcon && toolbarScrollHint.right && (
                    <HScrollHintArrow
                      side="right"
                      surface="var(--c-surface)"
                      positionClass="right-full"
                    />
                  )}
                  <ButtonNameSlot name={SCENE_TOOLBAR_MORE_LABEL} mode={groupedToolbar ? buttonNameMode : undefined}>
                  <ToolbarMenuDropTarget group="scene" area="scene">
                    <Tooltip content="더보기">
                      <button
                        className={`round-button icon-only ${showToolbarMenu ? 'back-sky toggle-on' : 'back-gray'}${toolbarLayout.menu.length === 0 ? ' opacity-40' : ''}`}
                        aria-pressed={showToolbarMenu}
                        data-toolbar-toggle="more"
                        onClick={() => {
                          if (toolbarLayout.menu.length > 0)
                            setShowToolbarMenu(!showToolbarMenu);
                        }}
                      >
                        <ActionIcon id="more" size={18} />
                      </button>
                    </Tooltip>
                  </ToolbarMenuDropTarget>
                  </ButtonNameSlot>
                  {/* PC 팝오버는 relative 앵커 안에서 렌더. 모바일 메뉴(ModalOverlay)는
                      sticky 가 만드는 스태킹 컨텍스트에 갇히면 씬 그리드에 덮이므로 바깥에서 렌더 */}
                  {!isMobile && (
                    <ToolbarOverflowMenu
                      isOpen={showToolbarMenu}
                      onClose={() => setShowToolbarMenu(false)}
                      title="더보기"
                      group="scene"
                      dndType={
                        appState.uiToolbar.classic
                          ? undefined
                          : toolbarDndType('scene')
                      }
                      items={toolbarLayout.menu.map((id) => ({
                        id,
                        name: sceneName(id),
                        // 노드를 캐시하지 않고 매 렌더 참조 — 상태 의존 라벨
                        // ("선택 씬 예약추가 (N)" 등)이 메뉴가 열린 채로도 갱신되도록
                        node: buttonNode(id),
                        hint: otherMenuIds.has(id) ? TOOLBAR_GROUP_OTHER_HINT : undefined,
                      }))}
                    />
                  )}
                </div>
              )}
            </div>
              {mobileIcon && toolbarScrollHint.left && (
                <HScrollHintArrow side="left" surface="var(--c-surface)" />
              )}
              {mobileIcon &&
                toolbarScrollHint.right &&
                !(toolbarLayout.menu.length > 0 || toolbarDragActive) && (
                  <HScrollHintArrow side="right" surface="var(--c-surface)" />
                )}
            </div>
            {isMobile && toolbarLayout.menu.length > 0 && (
              <ToolbarOverflowMenu
                isOpen={showToolbarMenu}
                onClose={() => setShowToolbarMenu(false)}
                title="더보기"
                group="scene"
                dndType={
                  appState.uiToolbar.classic
                    ? undefined
                    : toolbarDndType('scene')
                }
                items={toolbarLayout.menu.map((id) => ({
                  id,
                  name: sceneName(id),
                  node: buttonNode(id),
                }))}
              />
            )}
            <ToolbarHideZone group="scene" />
            {/* relative + data-scene-totals-anchor = 합계 표시(SceneTotalsBadge)가 이 묶음 왼쪽 바깥에 absolute 로 뜨는 기준.
                합계 표시는 flex 항목이 아니라 묶음 폭·버튼 이름 판정·줄바꿈에 들어가지 않는다(2026-11-23). */}
            <div
              className="relative ml-auto mr-2 hidden md:flex items-center gap-2 tb-name-offset"
              data-scene-totals-anchor=""
            >
              {!isMobile && <SceneTotalsBadge session={curSession} type={type} />}
              {/* 보기 방식(2026-11-26 이미지 뷰) — 메인 목록만. 「씬 별로」면 옆에 씬당 장수 */}
              {!filterFunc && <SceneViewModeControl type={type} />}
              {!appState.classicSceneCard && (
                <select
                  className="app-select app-select-tight text-sm h-8"
                  value={curSession.sceneCardStyle?.[type] ?? 'portrait'}
                  onChange={(e) => {
                    curSession.sceneCardStyle = {
                      ...curSession.sceneCardStyle,
                      [type]: e.target.value,
                    };
                    sessionService.markDirty(curSession.name);
                  }}
                >
                  <option value="portrait">세로 3:4</option>
                  <option value="square">정사각형</option>
                  <option value="landscape">가로 4:3</option>
                  <option value="fixedHeight">높이 고정</option>
                </select>
              )}
              {/* 씬 카드 크기 슬라이더(2026-11-23 — 종전 「스몰뷰/미디엄뷰/라지뷰」 순환 버튼 자리). 값을 읽는 곳을 이 작은
                  observer 로 가둬 끄는 동안 QueueControl 전체가 다시 그려지지 않게 한다. */}
              <SceneCardSizeControl />
            </div>
          </div>
        )}
        {showSceneSearch && !v2Layout && (
          <div className="flex flex-none items-center gap-2 pb-2 px-1">
            <FaSearch className="text-faint flex-none" />
            <input
              ref={sceneSearchRef}
              data-esc-cancel
              type="text"
              className="flex-1 px-2 py-1 border line-color rounded bg-[var(--c-input-bg)] text-default outline-none focus:border-sky-500"
              placeholder="씬 이름 검색..."
              value={sceneSearchQuery}
              onChange={(e) => setSceneSearchQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  setSceneSearchQuery('');
                  setShowSceneSearch(false);
                }
              }}
            />
            <button
              className="round-button icon-only back-gray"
              aria-label="씬 검색 닫기"
              onClick={() => {
                setSceneSearchQuery('');
                setShowSceneSearch(false);
              }}
            >
              <FaTimes />
            </button>
          </div>
        )}
        <div className="flex flex-1 overflow-hidden">
          {imageViewOn ? (
            // 이미지 뷰(씬 별로·최근 순) — 바깥 상자에 gridContainerRef 를 붙여 「보이는 탭」 판정이 그대로 산다
            <SceneImageView
              ref={imageViewRef}
              type={type}
              mode={sceneViewMode as 'byScene' | 'rows' | 'recent'}
              session={curSession}
              scenes={getFilteredScenes()}
              isActive={isActive}
              containerRef={gridContainerRef}
              searching={!!sceneSearchQuery.trim()}
              onOpenImage={openImageFromView}
              onOpenGrid={openGridFromView}
              onToggleFavorite={toggleFavoriteFromView}
              onOpenScene={openSceneFromView}
              onSceneMenu={openSceneMenuFromView}
              bookmarkedScene={sceneBookmark?.name}
              onQueueAdd={queueAddFromView}
              onQueueRemove={queueRemoveFromView}
              onEditScene={editSceneFromView}
              onToggleBookmark={toggleBookmarkFromView}
            />
          ) : (() => {
            // 열 최소 폭·「높이 고정」 높이 = 씬 카드 크기 슬라이더(appState.sceneCardSizePercent) — SceneCardGrid 가 읽는다.
            // 그 값을 여기(QueueControl)서 읽지 않아 끄는 동안 이 컴포넌트와 카드 목록이 다시 그려지지 않는다.
            const renderedScenes = getFilteredScenes();
            const sceneIndices = new Map(
              curSession.getScenes(type).map((scene, index) => [scene, index]),
            );
            return (
              <SceneCardGrid ref={gridContainerRef} hasPanel={!!showPannel}>
                {dragBox && isDraggingRef.current && !mainDragSurface && (
                  <div
                    className="absolute bg-sky-500/30 border-2 border-sky-500 rounded pointer-events-none z-50"
                    style={{
                      left: Math.min(dragBox.x1, dragBox.x2),
                      top: Math.min(dragBox.y1, dragBox.y2),
                      width: Math.abs(dragBox.x2 - dragBox.x1),
                      height: Math.abs(dragBox.y2 - dragBox.y1),
                    }}
                  />
                )}
                {renderedScenes.map((scene, sceneIdx) => (
                  <SceneCell
                    key={scene.name}
                    scene={scene}
                    sceneIndex={sceneIndices.get(scene)}
                    isActive={isActive}
                    getImage={getImage}
                    setDisplayScene={setDisplayScene}
                    setEditingScene={setEditingScene}
                    onQuickPrompt={(s, anchor) => {
                      if (s.type === 'scene')
                        setQuickPromptScene({ scene: s as Scene, anchor });
                    }}
                    onReview={(scene) =>
                      setImageReview({ startScene: scene })
                    }
                    moveScene={moveScene}
                    moveScenes={moveScenes}
                    curSession={curSession}
                    isBookmarked={sessionService.isSceneBookmarked(
                      curSession.name,
                      scene.name,
                    )}
                    onToggleBookmark={() =>
                      // 절대값 + 되돌리기 기록(U2a)
                      void toggleSceneBookmarkRecorded(curSession, scene)}
                    disableHover={!!(editingScene || displayScene)}
                    isFocused={focusedSceneIndex === sceneIdx}
                  />
                ))}
                {/* 그리드 끝의 점선 「새 씬」 카드(2026-09-21, PC·모바일 공통) — 툴바 [씬 추가]와 같은 addScene.
                    검색 중·선택 모드·파생 목록(filterFunc)에서는 숨긴다. 씬 카드가 아니므로 scene-cell- id 를 쓰지 않는다. */}
                {!sceneSearchQuery.trim() &&
                  !appState.sceneSelectionMode &&
                  !filterFunc && (
                    <button
                      type="button"
                      data-add-scene-card=""
                      className={`add-slot ${isMobile ? 'm-[5px]' : appState.classicSceneCard ? 'm-[10.5px]' : 'm-[8.5px]'} ${
                        appState.classicSceneCard ? 'rounded-none ' : ''
                      }flex flex-col items-center justify-center gap-1.5 cursor-pointer select-none`}
                      // 폭·높이 모두 칸에 맞춘다(같은 줄 씬 카드와 같은 높이). 혼자 줄에 놓이면 aspectRatio 가 높이를 정한다.
                      style={{ alignSelf: 'stretch', justifySelf: 'stretch', aspectRatio: '1 / 1.15' }}
                      onClick={addScene}
                    >
                      <ActionIcon id="add-scene" size={22} />
                      <span className="text-sm">새 씬</span>
                    </button>
                  )}
                {/* 빈 목록 안내 — 「새 씬」 카드 뒤에 두어 카드가 첫 칸(실제 씬이 생길 자리)에 놓이게 한다(2026-11-03, 사용자 지적:
                    안내가 첫 줄을 차지해 카드가 둘째 줄로 밀렸음). 카드가 숨는 경우(검색·파생 목록)는 안내만 남는다. */}
                {renderedScenes.length === 0 && (
                  <div className="w-full col-span-full py-8 flex flex-col items-center justify-center gap-1 text-faint text-sm select-none">
                    {sceneSearchQuery.trim() ? (
                      <span>검색 결과가 없습니다</span>
                    ) : (
                      <>
                        <span>아직 씬이 없습니다</span>
                        <span>{filterFunc ? '상단 툴바의 [씬 추가] 버튼으로 첫 씬을 만들어 보세요' : '위 [새 씬] 카드나 툴바의 [씬 추가] 버튼으로 첫 씬을 만들어 보세요'}</span>
                      </>
                    )}
                  </div>
                )}
              </SceneCardGrid>
            );
          })()}
        </div>
        {v2Layout &&
          (() => {
            const selecting = appState.sceneSelectionMode;
            // 메인 줄·상단 슬롯·하단 바에 이미 집이 있는 버튼은 더보기에서 뺀다(찾기 및 변환·작가 분해는 더보기가 집). 나머지 툴바 버튼은 전부 더보기로
            // (V2 에서 기능이 사라지지 않게). 해상도·WebP 는 대량 작업 메뉴에 있다.
            const homed = new Set([
              'multi-select', 'export-images', 'quick-export', 'batch-process', 'import-image',
              'scene-search', 'scene-find', 'bookmark-jump', 'add-scene',
              'piece-editor', 'change-resolution', 'webp-convert',
            ]);
            // 일괄 예약은 하단 바의 예약 버튼이 맡는다(보고 있는 탭의 종류를 따르고, 선택이 있으면 선택분만) → 더보기에서 뺀다.
            homed.add('queue-add');
            const moreIds = [...toolbarLayout.inline, ...toolbarLayout.menu].filter(
              (id) => !homed.has(id) && !!buttonNode(id),
            );
            const selectedNames = getSelectedSceneNames(curSession, type);
            const selectedScenesNow = () => {
              const names = new Set(getSelectedSceneNames(curSession, type));
              return curSession.getScenes(type).filter((x) => names.has(x.name));
            };
            const mainSlots: V2SlotDef[] = [
              {
                key: 'multi-select',
                name: '다중 선택',
                icon: <ActionIcon id="multi-select" size={17} />,
                // 이미지 뷰에서는 여러 씬 선택이 없다(씬 카드 보기 전용)
                disabled: imageViewOn,
                onTap: () => {
                  appState.sceneSelectionMode = true;
                },
              },
              {
                key: 'export',
                name: '내보내기',
                icon: <ActionIcon id="export-images" size={17} />,
                onTap: () => appState.exportPackage(type),
                swipeUp: {
                  name: '빠른 내보내기',
                  run: () => appState.quickExportPackage(type),
                },
              },
              {
                key: 'batch-process',
                name: '대량 작업',
                icon: <ActionIcon id="batch-process" size={17} />,
                onTap: () => appState.openBatchProcessMenu(type, setSceneSelector),
              },
              {
                key: 'import-image',
                name: '프롬프트 추출',
                icon: <ActionIcon id="import-image" size={17} />,
                onTap: pickImportImage,
              },
              {
                // 둘째 줄(2계층)로 펼친다. 열린 동안은 백드롭이 재탭을 흡수해 접히므로 여기서는 열기만.
                key: 'more',
                name: '더보기',
                icon: <ActionIcon id="more" size={17} />,
                onTap: () => setV2Tier(true),
                disabled: moreIds.length === 0,
                expanded: v2Tier,
              },
            ];
            // 순서는 메인 줄과 같은 자리에 같은 성격을 둔다(2026-09-21 사용자 결정): 다중 선택↔전체, 내보내기↔내보내기(위로 밀기도 같은 자리),
            // 대량 작업↔선택 작업, 그 뒤에 예약 추가, 맨 끝은 완료.
            const selectSlots: V2SlotDef[] = [
              {
                key: 'select-all',
                name: '전체',
                icon: <ActionIcon id="select-all" size={17} />,
                onTap: () =>
                  appState.addScenesToSelection(
                    getFilteredScenes().map((scene) => scene.name),
                    type,
                  ),
              },
              {
                // 고른 씬만 내보낸다(내보내기 함수가 대상 목록을 받는다 — 대량 작업과 같은 경로). 위로 밀면 빠른 내보내기.
                key: 'export-selected',
                name: '내보내기',
                icon: <ActionIcon id="export-images" size={17} />,
                disabled: selectedNames.length === 0,
                onTap: () => appState.exportPackage(type, selectedScenesNow()),
                swipeUp: {
                  name: '빠른 내보내기',
                  run: () => {
                    const picked = selectedScenesNow();
                    if (picked.length > 0) appState.quickExportPackage(type, picked);
                  },
                },
              },
              {
                key: 'selection-actions',
                name: '선택 작업',
                icon: <ActionIcon id="batch-process" size={17} />,
                disabled: selectedNames.length === 0,
                // 선택을 대상으로 동작하는 기능(해상도 변경·이미지 삭제·씬 삭제·복사·시드 그룹 등)은 기존 컨텍스트 메뉴에 있다 → 그대로 연다
                onTap: (e) => {
                  const first = curSession
                    .getScenes(type)
                    .find((x) => x.name === selectedNames[0]);
                  if (first) {
                    // 메뉴 라벨의 선택 수·변형 탭 전용 항목은 이 값(씬 종류)을 본다 — 우클릭(onContext)과 같게 맞춘다
                    appState.contextSceneType = first.type;
                    showSceneContextMenu({
                      event: e,
                      props: { ctx: { type: 'scene', scene: first } },
                    });
                  }
                },
              },
              {
                key: 'queue-selected',
                name: '예약 추가',
                icon: <ActionIcon id="queue-add" size={17} />,
                disabled: selectedNames.length === 0,
                onTap: () => void addScenesToQueue(curSession, type, true),
              },
              {
                key: 'select-end',
                name: '완료',
                icon: <FaCheck size={17} />,
                tone: 'accent',
                badge:
                  selectedNames.length > 0 ? (
                    <span className="ml-0.5">{selectedNames.length}</span>
                  ) : undefined,
                onTap: () => {
                  appState.sceneSelectionMode = false;
                  appState.clearSceneSelection();
                },
              },

            ];
            return (
              <>
                {/* 메인 줄 래퍼(relative): 더보기 둘째 줄이 bottom-full 로 이 위에 덮어 올라온다 */}
                <div className="relative flex-none" data-v2-bottom="">
                  <V2TierRows
                    open={v2Tier && !selecting}
                    onClose={closeV2Tier}
                    perRow={mainSlots.length}
                    items={moreIds.map((id) => ({
                      id,
                      label: sceneV2Label(id),
                      node: buttonNode(id),
                    }))}
                  />
                  <V2MainRow slots={selecting ? selectSlots : mainSlots} selecting={selecting} />
                </div>
                <ToolbarOverflowMenu
                  isOpen={v2Menu === 'find'}
                  onClose={() => setV2Menu(null)}
                  title="위치·북마크 이동"
                  group="scene"
                  items={['scene-find', 'bookmark-jump']
                    .filter((id) => !!buttonNode(id))
                    .map((id) => ({ id, name: sceneName(id), node: buttonNode(id) }))}
                />
                {v2PieceSlot && createPortal(buttonNode('piece-editor'), v2PieceSlot)}
                {v2TopSlot &&
                  createPortal(
                    <>
                      <label className="flex-1 min-w-0 h-10 flex items-center gap-1 pl-2 pr-1 rounded-[10px] border line-color bg-[var(--c-input-bg)]">
                        <input
                          ref={sceneSearchRef}
                          type="text"
                          aria-label="씬 검색"
                          className="flex-1 min-w-0 w-0 bg-transparent border-0 outline-none text-[13px] text-default"
                          placeholder="씬 검색"
                          value={sceneSearchQuery}
                          onChange={(e) => setSceneSearchQuery(e.target.value)}
                        />
                        {sceneSearchQuery ? (
                          <button
                            type="button"
                            aria-label="검색어 지우기"
                            className="flex-none w-6 h-[30px] flex items-center justify-center rounded-md clickable text-muted"
                            onClick={() => setSceneSearchQuery('')}
                          >
                            <FaTimes size={14} />
                          </button>
                        ) : (
                          <Tooltip content="씬 위치·북마크 이동">
                            <button
                              type="button"
                              aria-label="씬 위치·북마크 이동"
                              className="flex-none w-6 h-[30px] flex items-center justify-center rounded-md clickable text-muted"
                              onClick={() => setV2Menu('find')}
                            >
                              <FaChevronDown size={14} />
                            </button>
                          </Tooltip>
                        )}
                      </label>
                    </>,
                    v2TopSlot,
                  )}
              </>
            );
          })()}
        {!isMobile && showCheatsheet && appState.floatViewCount === 0 && (
          <ShortcutCheatsheet
            scope="scene"
            onClose={() => {
              appState.showSceneCheatsheet = false;
            }}
          />
        )}
      </div>
    );
  },
);

export default QueueControl;
