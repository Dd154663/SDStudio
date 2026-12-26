import { EmptyState } from './EmptyState';
import { KBD_CHIP_RESERVE_PX } from './MobileKeyboardChip';
import { PromptAutoExpandContext } from './PromptAutoExpand';
import {
  createRef,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import Tooltip from './Tooltip';
import {
  CustomScrollbars,
  DropdownSelect,
  TabComponent,
  TextAreaWithUndo,
} from './UtilComponents';
import {
  FaImages,
  FaPlay,
  FaPlus,
  FaPuzzlePiece,
  FaSearch,
  FaStar,
  FaStop,
  FaTrash,
  FaUser,
  FaToggleOn,
  FaToggleOff,
  FaQuestionCircle,
  FaArrowUp,
  FaArrowDown,
  FaGripVertical,
  FaLock,
  FaChevronRight,
} from 'react-icons/fa';
import { ActionIcon } from './ActionIcon';
import Denque from 'denque';
import { writeFileSync } from 'original-fs';
import { windowsStore } from 'process';
import Scrollbars from 'react-custom-scrollbars-2';
import PromptEditTextArea, { PromptIconHostContext } from './PromptEditTextArea';
import PreSetEditor, { EditorField, UnionPreSetEditor, V5MediumNegativeNotice } from './PreSetEdtior';
import { useModelFamilySwitch } from './ModelFamilySwitch';
import { TaskProgressBar } from './TaskQueueControl';
import { Resolution, resolutionMap } from '../backends/imageGen';
import { FloatView } from './FloatView';
import ModalOverlay from './ModalOverlay';
import { CharacterPositionOverlay } from './CharacterPositionOverlay';
import { isValidNaiSeed, MAX_NAI_SEED, SEED_INPUT_TEXT } from '../models/sceneSeedGroups';
import { PositionBackground, resolvePositionBackground } from '../models/characterPositionBackground';
import { isV2 } from '../models/mobileV2';
import { SCENE_ROLES_LEFT_COL_PX, sceneRolesPcLayout } from '../models/sceneRolesLayout';
import HelpIcon from './HelpIcon';
import { v4 as uuidv4 } from 'uuid';
import { useDrag, useDrop } from 'react-dnd';
import { getEmptyImage } from 'react-dnd-html5-backend';
import {
  imageService,
  taskQueueService,
  isMobile,
  sessionService,
  backend,
  workFlowService,
} from '../models';
import { getMainImagePath } from '../models/ImageService';
import { setImageFavorites } from '../models/imageStateUndo';
import {
  highlightPrompt,
  lowerPromptNode,
  combinationCount,
  enumerateCombinations,
} from '../models/PromptService';
import {
  CombinationList,
  sceneCharColors,
  pieceLabel,
} from './CombinationList';
import { renameScene, mergeScene } from '../models/SessionService';
import { recordSceneRename, sceneInSession } from '../models/sceneStructureUndo';
import { beginSceneDelete } from '../models/deleteUndo';
import {
  dragSceneFields,
  editBaseCharacterOrder,
  editSceneFields,
  flushSceneFieldEdit,
  setSceneField,
  touchSceneFieldEdit,
} from '../models/sceneFieldUndo';
import { registerEditingScene } from '../models/sceneEditingRegistry';
import { UNDO_TEXT } from '../models/undoService';
import {
  addPieceCharacterSlot,
  addSlotColumn,
  addSlotPiece,
  duplicateSlotPiece,
  generationFirstSlots,
  isFirstSlotPiece,
  moveSlotPiece as moveSlotPieceAt,
  normalizeSlotPieceName,
  removePieceCharacterSlot,
  removeSlotPiece,
  slotPiecePosition,
  slotPiecePositionById,
} from '../models/comboSlotOps';
import type { SlotPieceInit } from '../models/comboSlotOps';
import { isSceneEditorFocusTarget } from '../models/sceneEditorFocus';
import {
  Scene,
  PromptPiece,
  PromptPieceSlot,
  PromptNode,
  CharacterPreset,
  CharacterPrompt,
} from '../models/types';
import type { GenericScene } from '../models/types';

// 조합 편집기는 { slots } 만 받는다 — 되돌리기 기록(U2b)은 실제 씬(세션에 등록된 객체)일 때만 남는다(sceneFieldUndo 가 판정).
type SlotsHolder = { slots: PromptPieceSlot[] };
const slotsScene = (s: SlotsHolder) => s as unknown as GenericScene;
const slotsSceneName = (s: SlotsHolder) => (s as { name?: string }).name ?? '';
/** 조합(slots) 통째 1항목 — 열·행 추가, 셀 삭제·이동·활성·이름, 조각 캐릭터 추가·삭제 */
function editSlots(scene: SlotsHolder, label: string, mutate: () => void) {
  editSceneFields(appState.curSession, slotsScene(scene), ['slots'], label, mutate);
}
/** 조합 칸의 글자 편집 — 첫 변경 직전에 부르고, 편집기를 떠날 때 1항목(D13) */
function touchSlots(scene: SlotsHolder, label: string) {
  touchSceneFieldEdit(appState.curSession, slotsScene(scene), ['slots'], label);
}
/** 조합 조각 만들기 — 처음 값은 models/comboSlotOps(조합 구조 계산의 단일 출처), 여기서는 id·클래스만 */
const makeSlotPiece = (init: SlotPieceInit) => PromptPiece.fromJSON({ ...init, id: uuidv4() });
import { appState } from '../models/AppService';
import { validateName } from '../models/nameInput';
import {
  DELETE_RESULT_TEXT,
  deleteConfirmText,
  runTrashDelete,
} from '../models/deleteFlowRules';
import { SCENE_RETENTION_DAYS } from '../models/TrashService';
import { promptCustomResolution } from '../models/customResolutionPrompt';
import { observer } from 'mobx-react-lite';
import { PromptDelegateButton } from './AgentDelegateFlow';
import {
  analyzePieceCharacterPrompts,
  buildComboCharacterPreviews,
  characterTargetSourceText,
  ComboCharacterPreview,
  getOrderedBaseCharacterPrompts,
  getSceneCharacterPromptMode,
  PIECE_CHARACTER_TEXT,
  PieceCharacterContext,
  reorderBaseCharacterPrompts,
  reorderSceneCharacterPrompts,
  sceneCharacterContext,
  SceneCharacterPromptMode,
  setSceneCharacterPromptMode,
} from '../models/sceneCharacterPrompts';

interface Props {
  scene: Scene;
  onClosed: () => void;
  onDeleted?: () => void;
  initialTab?: number;
}
interface PromptHighlighterProps {
  text: string;
  className?: string;
}

export const PromptHighlighter = observer(
  ({ className, text }: PromptHighlighterProps) => {
    const { curSession } = appState;
    return (
      <div
        className={
          'max-w-full break-words bg-[var(--c-input-bg)] ' +
          (className ?? '')
        }
        dangerouslySetInnerHTML={{ __html: highlightPrompt(curSession!, text) }}
      ></div>
    );
  },
);

// 모바일 씬 편집 창의 접이식 구역(2026-09-26): 기본 캐릭터 프롬프트·공통 네거티브. 기본 접힘, 기기에 기억.
const SCENE_EDITOR_FOLD_KEY = 'sdstudio-scene-editor-fold';
type SceneEditorFoldKey = 'base' | 'coord' | 'neg';
function loadSceneEditorFold(key: SceneEditorFoldKey, def: boolean): boolean {
  try {
    const m = JSON.parse(localStorage.getItem(SCENE_EDITOR_FOLD_KEY) || '{}') || {};
    return typeof m[key] === 'boolean' ? m[key] : def;
  } catch (e) {
    return def;
  }
}
function saveSceneEditorFold(key: SceneEditorFoldKey, folded: boolean) {
  try {
    const m = JSON.parse(localStorage.getItem(SCENE_EDITOR_FOLD_KEY) || '{}') || {};
    m[key] = folded;
    localStorage.setItem(SCENE_EDITOR_FOLD_KEY, JSON.stringify(m));
  } catch (e) {}
}
/**
 * 씬 전용 시드 입력(2026-09-26). 비우면 미설정(→ 그룹 시드 → 사전 세팅 시드 → 랜덤, 안내 문구는 변형 씬과 공용 SEED_INPUT_TEXT). blur/Enter 에 저장, 범위 밖이면
 * 알림 뒤 이전 값으로 되돌린다(시드 그룹 배지 입력과 같은 규칙). 값은 Scene.sceneSeed(직렬화 포함).
 */
const SceneSeedInput = ({
  value,
  onChange,
  disabled,
}: {
  value: number | undefined;
  onChange: (seed: number | undefined) => void;
  disabled?: boolean;
}) => {
  const [text, setText] = useState(value === undefined ? '' : String(value));
  useEffect(() => {
    setText(value === undefined ? '' : String(value));
  }, [value]);
  const commit = () => {
    const trimmed = text.trim();
    if (trimmed === '') {
      if (value !== undefined) onChange(undefined);
      return;
    }
    const seed = Number(trimmed);
    if (!isValidNaiSeed(seed)) {
      appState.pushMessage(`시드는 0~${MAX_NAI_SEED} 사이의 정수여야 합니다.`);
      setText(value === undefined ? '' : String(value));
      return;
    }
    if (seed !== value) onChange(seed);
  };
  return (
    <input
      type="text"
      inputMode="numeric"
      data-scene-seed-input=""
      className="gray-input flex-1 min-w-0 h-8 text-sm"
      disabled={disabled}
      value={text}
      placeholder={SEED_INPUT_TEXT.placeholder}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
      }}
    />
  );
};

/** 모바일 접이식 구역 머리줄(▶/▼ + 제목). PC 에서는 쓰지 않는다. */
const FoldHead = ({ open, label, onToggle }: { open: boolean; label: string; onToggle: () => void }) => (
  <button
    type="button"
    className="w-full flex items-center gap-1.5 py-2 text-sm text-sub text-left border-t line-color"
    aria-expanded={open}
    onClick={onToggle}
  >
    <FaChevronRight size={10} className={'flex-none text-faint transition-transform' + (open ? ' rotate-90' : '')} />
    <span className="truncate">{label}</span>
  </button>
);

interface SlotEditorProps {
  scene: { slots: PromptPieceSlot[] };
  big?: boolean;
  /** 조각 캐릭터란이 붙는 기준 캐릭터(부모가 계산 — 이미지생성 씬 sceneCharacterContext·변형 씬 variantCharacterContext) */
  characterContext?: PieceCharacterContext;
}

interface BigPromptEditorProps {
  type?: string;
  shared?: any;
  preset?: any;
  meta?: any;
  general: boolean;
  getMiddlePrompt: () => string;
  setMiddlePrompt: (txt: string) => void;
  getCharacterMiddlePrompt: (index: number) => string;
  setCharacterMiddlePrompt: (index: number, txt: string) => void;
  queuePrompt: (middle: string, callback: (path: string) => void) => void;
  setMainImage?: (path: string) => void;
  initialImagePath?: string;
  // 단순 씬 에디터 모드: 프리셋 폼 대신 중간 프롬프트 + 씬 전용 네거티브 두 입력만 노출
  simplified?: boolean;
  getSceneUC?: () => string;
  setSceneUC?: (txt: string) => void;
  /** 모바일 집중 모드(키보드가 떠 편집 중): 이미지·즐겨찾기·진행 막대 영역을 숨기고 편집기가 높이를 전부 쓴다(2026-09-26). */
  keyboardCompact?: boolean;
  /** 씬 전용 시드(단순 씬 에디터 전용, 2026-09-26). onSceneSeedChange 가 있을 때만 줄을 그린다. */
  sceneSeed?: number;
  onSceneSeedChange?: (seed: number | undefined) => void;
}

export const BigPromptEditor = observer(
  ({
    general,
    type,
    shared,
    preset,
    meta,
    getMiddlePrompt,
    setMiddlePrompt,
    getCharacterMiddlePrompt,
    setCharacterMiddlePrompt,
    initialImagePath,
    queuePrompt,
    setMainImage,
    simplified,
    getSceneUC,
    setSceneUC,
    keyboardCompact,
    sceneSeed,
    onSceneSeedChange,
  }: BigPromptEditorProps) => {
    const [image, setImage] = useState<string | undefined>(undefined);
    const [path, setPath] = useState<string | undefined>(initialImagePath);
    const [_, rerender] = useState<{}>({});
    useEffect(() => {
      setImage(undefined);
      (async () => {
        if (path) {
          const dataUri = await imageService.fetchImage(path);
          setImage(dataUri!);
        }
      })();
    }, [path]);
    useEffect(() => {
      const handleProgress = () => {
        rerender({});
      };
      taskQueueService.addEventListener('start', handleProgress);
      taskQueueService.addEventListener('stop', handleProgress);
      taskQueueService.addEventListener('progress', handleProgress);
      return () => {
        taskQueueService.removeEventListener('start', handleProgress);
        taskQueueService.removeEventListener('stop', handleProgress);
        taskQueueService.removeEventListener('progress', handleProgress);
      };
    });

    const [promptOpen, setPromptOpen] = useState(false);
    const [editDisabled, setEditDisabled] = useState(true);
    // V5 Medium(2026-11-06 추가 보정): 단순 씬 에디터의 씬 전용 네거티브는 접힘 고정(EditorField foldLocked) + 안내.
    // 값(scene.sceneUC)은 그대로 — 다른 계열로 돌아가면 원래 입력 칸.
    const { family: modelFamily } = useModelFamilySwitch();
    const v5mSceneUcLocked = !!simplified && modelFamily === 'v5m';

    useEffect(() => {
      const timer = setTimeout(() => {
        setEditDisabled(false);
      }, 100);
      return () => {
        clearTimeout(timer);
      };
    }, []);

    return (
      <div className="flex h-full flex-col md:flex-row">
        {!simplified && promptOpen && (
          <FloatView
            key="float"
            priority={0}
            onEscape={() => {
              setPromptOpen(false);
            }}
          >
            <UnionPreSetEditor
              general={general}
              type={type}
              preset={preset}
              meta={meta}
              shared={shared}
              middlePromptMode={true}
              getMiddlePrompt={getMiddlePrompt}
              onMiddlePromptChange={setMiddlePrompt}
              getCharacterMiddlePrompt={getCharacterMiddlePrompt}
              onCharacterMiddlePromptChange={setCharacterMiddlePrompt}
            />
          </FloatView>
        )}
        {simplified ? (
          <div
            className={keyboardCompact ? 'overflow-auto flex-1 min-h-0 md:h-auto md:w-1/3 md:h-full' : 'overflow-auto flex-none h-1/3 md:h-auto md:w-1/3 md:h-full'}
            // 집중 모드에서는 키보드 위 칩이 마지막 줄을 가리지 않게 아래를 비워 둔다(2026-09-27)
            style={keyboardCompact ? { paddingBottom: KBD_CHIP_RESERVE_PX } : undefined}
            data-scene-prompt-column={keyboardCompact ? 'compact' : undefined}
          >
            <div className="h-full flex flex-col p-2 gap-2 overflow-hidden">
              <div
                data-guide-target="scene-editor-middle-prompt"
                className="flex-none font-bold text-sub"
              >
                중간 프롬프트 (이 씬에만 적용됨)
              </div>
              <div
                className="flex-[2] min-h-0 overflow-hidden"
                data-guide-complete-target="scene-editor-middle-prompt"
              >
                <PromptEditTextArea
                  disabled={editDisabled}
                  onChange={setMiddlePrompt}
                  value={getMiddlePrompt()}
                />
              </div>
              {v5mSceneUcLocked ? (
                <div className="flex-none" data-scene-uc-v5m-locked="">
                  <EditorField
                    label="씬 전용 네거티브 프롬프트 (이 씬에만 적용됨)"
                    full={false}
                    bold
                    foldLocked
                    foldedBadge={getSceneUC && getSceneUC().trim() ? '작성됨' : undefined}
                  >
                    {null}
                  </EditorField>
                  <V5MediumNegativeNotice under />
                </div>
              ) : (
                <>
                  <div className="flex-none font-bold text-sub">
                    씬 전용 네거티브 프롬프트 (이 씬에만 적용됨)
                  </div>
                  <div className="flex-1 min-h-0 overflow-hidden">
                    <PromptEditTextArea
                      disabled={editDisabled}
                      onChange={(t) => setSceneUC && setSceneUC(t)}
                      value={getSceneUC ? getSceneUC() : ''}
                    />
                  </div>
                </>
              )}
              {onSceneSeedChange && (
                // 씬 전용 시드(2026-09-26): 우선순위 씬 전용 → 그룹 → 프롬프트 → 랜덤(resolveSceneSeed)
                <div className="flex-none flex items-center gap-2" data-scene-seed-row="">
                  <span className="font-bold text-sub text-sm flex-none">씬 전용 시드</span>
                  <SceneSeedInput value={sceneSeed} onChange={onSceneSeedChange} disabled={editDisabled} />
                </div>
              )}
            </div>
          </div>
        ) : (
          <div
            className={
              'overflow-auto flex-none h-1/3 md:h-auto md:w-1/3 md:h-full'
            }
          >
            <div className={'hidden md:block h-full '}>
              <UnionPreSetEditor
                general={general}
                type={type}
                preset={preset}
                meta={meta}
                shared={shared}
                middlePromptMode={true}
                getMiddlePrompt={getMiddlePrompt}
                onMiddlePromptChange={setMiddlePrompt}
                getCharacterMiddlePrompt={getCharacterMiddlePrompt}
                onCharacterMiddlePromptChange={setCharacterMiddlePrompt}
              />
            </div>
            <div className="h-full flex flex-col p-2 overflow-hidden block md:hidden">
              <div className="flex-none font-bold text-sub">
                중위 프롬프트 (이 씬에만 적용됨):
              </div>
              <div className="flex-1 p-2 overflow-hidden">
                <PromptEditTextArea
                  disabled={editDisabled}
                  onChange={setMiddlePrompt}
                  value={getMiddlePrompt()}
                />
              </div>
              <div className="flex-none">
                <button
                  className={`round-button back-sky`}
                  onClick={() => setPromptOpen(true)}
                >
                  상세설정
                </button>
              </div>
            </div>
          </div>
        )}
        <div className={keyboardCompact ? 'hidden md:block flex-none h-2/3 md:h-auto md:w-2/3 overflow-hidden' : 'flex-none h-2/3 md:h-auto md:w-2/3 overflow-hidden'}>
          <div className="flex flex-col h-full">
            <div className="flex-1 overflow-hidden">
              {image && (
                <img
                  className="w-full h-full object-contain"
                  src={image}
                  draggable={false}
                />
              )}
            </div>
            <div className="ml-auto flex-none flex gap-4 pt-2 mb-2 md:mb-0">
              {path && (
                <Tooltip content={general && isMobile ? '즐겨찾기 지정' : ''}>
                  <button
                    className={`round-button back-orange h-8 md:w-36 flex items-center justify-center`}
                    onClick={() => {
                      setMainImage && setMainImage(path);
                    }}
                  >
                    {general ? (
                      !isMobile ? (
                        '즐겨찾기 지정'
                      ) : (
                        <FaStar />
                      )
                    ) : (
                      '프로필 지정'
                    )}
                  </button>
                </Tooltip>
              )}
              <TaskProgressBar fast />
              {!taskQueueService.isRunning() ? (
                <Tooltip content="생성">
                <button
                  className={`round-button back-green h-8 w-16 md:w-36 flex items-center justify-center`}
                  onClick={() => {
                    queuePrompt(getMiddlePrompt(), (path: string) => {
                      setPath(path);
                    });
                  }}
                >
                  <FaPlay size={15} />
                </button>
                </Tooltip>
              ) : (
                <Tooltip content="중지">
                <button
                  className={`round-button back-red h-8 w-16 md:w-36 flex items-center justify-center`}
                  onClick={() => {
                    taskQueueService.removeAllTasks();
                    taskQueueService.stop();
                  }}
                >
                  <FaStop size={15} />
                </button>
                </Tooltip>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  },
);

interface SlotPieceProps {
  scene: { slots: PromptPieceSlot[] };
  piece: PromptPiece;
  removePiece?: (piece: PromptPiece) => void;
  moveSlotPiece?: (from: string, to: string) => void;
  style?: React.CSSProperties;
  /** 모바일 열 단위 보기: 카드가 열 폭을 채우고 편집기 h-16, 이름·활성화·캐릭터·삭제는 한 줄(2026-09-26) */
  wide?: boolean;
  /** 조각 캐릭터란 ↔ 기준 캐릭터 대응(없으면 대응 판정 없이 개수만 — 드래그 미리보기 등) */
  characterContext?: PieceCharacterContext;
}

interface CharacterPromptsEditorProps {
  /** 조각이 든 씬 — 되돌리기 기록(slots 통째) 대상 */
  scene: SlotsHolder;
  piece: PromptPiece;
  onClose: () => void;
  characterContext?: PieceCharacterContext;
}

/** 캐릭터 번호 원 — 씬 역할 탭·조각 캐릭터 편집기·최종 프롬프트 미리보기 공용(색 = sceneCharColors 순환). */
const CharacterNumberDot = ({ index, small }: { index: number; small?: boolean }) => (
  <div
    className={
      (small ? 'w-5 h-5 text-[10px]' : 'w-6 h-6 text-xs') +
      ' rounded-full flex-none flex items-center justify-center font-bold text-white'
    }
    style={{ backgroundColor: sceneCharColors[index % sceneCharColors.length] }}
  >
    {index + 1}
  </div>
);

/** 적용된 캐릭터 프리셋 이름 줄 — 씬 역할 탭 기본 캐릭터 행과 조각 캐릭터 편집기 공용. */
const CharacterPresetLine = ({ name }: { name?: string }) =>
  name ? (
    <div className="text-[11px] text-muted truncate">프리셋: {name}</div>
  ) : null;

const CharacterPromptsEditor = observer(
  ({ scene, piece, onClose, characterContext }: CharacterPromptsEditorProps) => {
    // 되돌리기(U2b): 추가·삭제 = 한 동작 1항목, 칸 글자 = 편집기를 떠날 때 1항목 — 모두 씬 slots 통째
    const label = UNDO_TEXT.comboPieceCharacter(slotsSceneName(scene));
    const addCharacterPrompt = () => {
      editSlots(scene, label, () => {
        addPieceCharacterSlot(piece);
      });
    };

    const updatePrompt = (index: number, value: string) => {
      if (piece.characterPrompts[index] === value) return;
      touchSlots(scene, label);
      piece.characterPrompts[index] = value;
    };

    const removePrompt = (index: number) => {
      editSlots(scene, label, () => {
        removePieceCharacterSlot(piece, index);
      });
    };

    // 칸 j ↔ 기준 캐릭터 j 대응·미반영 판정(단일 출처 analyzePieceCharacterPrompts — 배지·최종 미리보기와 같음)
    const analysis = analyzePieceCharacterPrompts(
      piece.characterPrompts,
      characterContext?.targets,
    );
    const targetCount = characterContext?.targets.length ?? 0;

    return (
      <div className="w-full h-full overflow-hidden flex flex-col p-3">
        {/* 안내 머리 — 씬 역할 탭처럼 기준을 먼저 밝힌다 */}
        <div className="flex-none mb-1">
          <div className="text-base font-medium text-default flex items-center gap-2">
            <FaUser className="flex-none" />
            조각 캐릭터 프롬프트
          </div>
          <div className="text-xs text-muted mt-1">
            이 조각이 뽑힌 조합에서 각 칸의 내용이 같은 번호 캐릭터의 프롬프트 뒤에 덧붙습니다.
          </div>
          {characterContext && (
            <div className="text-xs text-muted mt-0.5" data-piece-char-basis="">
              기준: {characterContext.basis} · 캐릭터 {targetCount}명
            </div>
          )}
        </div>
        <div className="flex-1 overflow-hidden">
          <div className="h-full overflow-auto">
            {piece.characterPrompts.length > 0 &&
              piece.characterPrompts.map((prompt, index) => {
                const slot = analysis.slots[index];
                const target = slot?.target;
                return (
                  <div
                    key={index}
                    className="border line-color rounded-md mt-3 p-3"
                    data-piece-char-slot={index + 1}
                  >
                    <div className="flex justify-between items-start gap-2 mb-2">
                      <div className="flex items-start gap-2 min-w-0">
                        <CharacterNumberDot index={index} />
                        <div className="min-w-0">
                          <div className="text-sm font-medium text-default">
                            캐릭터 {index + 1} 프롬프트 뒤에 덧붙임
                          </div>
                          {target && (
                            <>
                              <div className="text-xs text-body truncate">
                                {target.character.prompt || '(비어 있음)'}
                              </div>
                              <div className="text-[11px] text-muted truncate">
                                {characterTargetSourceText(target)}
                              </div>
                              <CharacterPresetLine name={target.character.fromPreset} />
                            </>
                          )}
                          {slot?.problem && (
                            <div
                              className="text-xs text-red-500 dark:text-red-400 mt-0.5"
                              data-piece-char-warn={slot.problem}
                            >
                              {PIECE_CHARACTER_TEXT.problem[slot.problem]}
                            </div>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 flex-none">
                        <Tooltip content="캐릭터 프롬프트 삭제">
                        <button
                          className="icon-button back-red"
                          onClick={() => removePrompt(index)}
                        >
                          <FaTrash />
                        </button>
                        </Tooltip>
                      </div>
                    </div>
                    <div className="mb-2">
                      <PromptEditTextArea
                        value={prompt}
                        onChange={(value) => updatePrompt(index, value)}
                      />
                    </div>
                  </div>
                );
              })}
          </div>
        </div>
        <div className="flex-none mt-auto pt-2 flex gap-2 items-center">
          <button
            className="round-button back-green h-8"
            onClick={addCharacterPrompt}
          >
            캐릭터 추가
          </button>
          <button
            className="round-button back-gray h-8 w-full"
            onClick={onClose}
          >
            캐릭터 프롬프트 닫기
          </button>
        </div>
      </div>
    );
  },
);

export const SlotPiece = observer(
  ({ scene, piece, removePiece, moveSlotPiece, style, wide, characterContext }: SlotPieceProps) => {
    const [showCharacterPrompts, setShowCharacterPrompts] = useState(false);
    // FaUser 배지 — 내용 있는 칸 수, 미반영 칸(넘침·기준 0명·꺼진 캐릭터)이 있으면 「!」(단일 출처 판정)
    const characterBadge = analyzePieceCharacterPrompts(
      piece.characterPrompts,
      characterContext?.targets,
    ).badge;
    // 셀 이름 인라인 편집 상태. 편집 확정 시 빈 값은 undefined 로 정규화(직렬화 오염 방지).
    const [editingName, setEditingName] = useState(false);
    const [nameDraft, setNameDraft] = useState('');
    // 표시용 열/행 인덱스(기본명 "열-행" 계산).
    const colIndex = scene.slots.findIndex((slot) => slot.includes(piece));
    const rowIndex = colIndex >= 0 ? scene.slots[colIndex].indexOf(piece) : 0;
    const commitName = () => {
      const next = normalizeSlotPieceName(nameDraft);
      // Enter 뒤 blur 로 두 번 불려도 값이 같으면 기록 없음(U2b)
      if (piece.name !== next) {
        editSlots(scene, UNDO_TEXT.comboRenamePiece(slotsSceneName(scene)), () => {
          piece.name = next;
        });
      }
      setEditingName(false);
    };
    // 조각 복제 — 같은 열 바로 다음 자리, 새 id·같은 내용, 이름 있으면 「X 복사본」(comboSlotOps.duplicateSlotPiece). 되돌리기 1항목.
    const duplicatePiece = () => {
      const at = slotPiecePosition(scene.slots, piece);
      if (!at) return;
      editSlots(scene, UNDO_TEXT.comboDuplicatePiece(slotsSceneName(scene)), () => {
        duplicateSlotPiece(scene.slots, at, makeSlotPiece);
      });
    };
    const [{ isDragging }, drag, preview] = useDrag(
      () => ({
        type: 'slot',
        item: { scene, piece, characterContext },
        collect: (monitor) => {
          return {
            isDragging: monitor.isDragging(),
          };
        },
      }),
      [scene, piece, characterContext],
    );

    const [{ isOver }, drop] = useDrop(
      () => ({
        accept: 'slot',
        canDrop: () => true,
        collect: (monitor) => {
          if (monitor.isOver()) {
            return {
              isOver: true,
            };
          }
          return { isOver: false };
        },
        drop: async (item: any, monitor) => {
          if (!moveSlotPiece) return;
          moveSlotPiece(item.piece.id, piece.id!);
        },
      }),
      [scene, piece],
    );

    useEffect(() => {
      preview(getEmptyImage(), { captureDraggingState: true });
    }, [preview]);

    // 글 칸 아이콘이 올 자리(이름 줄 오른쪽 끝) — 요소가 붙으면 다시 그려 편집기에 넘긴다
    const [promptIconHost, setPromptIconHost] = useState<HTMLElement | null>(null);

    const pieceControls = (
      <div className={wide ? 'ml-auto flex-none flex items-center gap-3 select-none' : 'flex gap-2 select-none'}>
        <label className="gray-label">활성화</label>
        {/* 체크 모양만 .setting-check(2026-11-20 그룹 1-c). 체크 표시가 ::after 를 쓰므로 판정 확장(touch-hit ::after)은
            체크 상자를 감싼 label 로 옮겼다 — label 을 눌러도 같은 체크가 토글되어 누르는 영역은 그대로. */}
        <label className={wide ? 'relative touch-hit inline-flex items-center' : 'inline-flex items-center'}>
          <input
            type="checkbox"
            className="setting-check"
            checked={piece.enabled == undefined || piece.enabled}
            onChange={(e) => {
              if (!moveSlotPiece) return;
              const checked = e.currentTarget.checked;
              editSlots(scene, UNDO_TEXT.comboTogglePiece(slotsSceneName(scene)), () => {
                piece.enabled = checked;
              });
            }}
          />
        </label>
        <Tooltip
          content={
            characterBadge?.warn
              ? `${PIECE_CHARACTER_TEXT.editTooltip}\n${characterBadge.label}`
              : PIECE_CHARACTER_TEXT.editTooltip
          }
        >
        {/* 배지(absolute)의 기준이 되도록 항상 relative — 전에는 모바일 열 보기(wide)에서만 붙어
            PC 에서 배지가 상위 컨테이너 우상단으로 튀었다(호버 때는 filter 가 포함 블록을 만들어 정상처럼 보임, 2026-10-07). */}
        <button
          className={'relative active:brightness-90 hover:brightness-95 text-blue-600 dark:text-blue-400' + (wide ? ' touch-hit' : '')}
          onClick={() => {
            if (!moveSlotPiece) return;
            setShowCharacterPrompts(true);
          }}
        >
          <FaUser size={20} />
          {/* 배지 색 bg-red-600(다크 red-500) 은 SPEC §1 의도적 예외(상태 강조 원색 text-white, 2026-11-16 묶음 4 로 라이트 600) — back-red 는 다크에서 반투명이라 아이콘 위 배지가 흐려진다 */}
          {characterBadge && (
            <span
              className="absolute top-0 right-0 transform translate-x-1/2 -translate-y-1/3 bg-red-600 text-white dark:bg-red-500 count-badge"
              data-piece-char-badge={characterBadge.warn ? 'warn' : 'count'}
              aria-hidden
            >
              {characterBadge.text}
            </span>
          )}
        </button>
        </Tooltip>
        {/* 조각 복제(2026-11-22) — 같은 열 바로 다음 자리에 사본. 색 = 중립(--c-icon-text), 위험색은 삭제만. */}
        <Tooltip content="조각 복제">
        <button
          className={'active:brightness-90 hover:brightness-95 text-[var(--c-icon-text)]' + (wide ? ' relative touch-hit' : '')}
          aria-label="조각 복제"
          data-slot-piece-duplicate=""
          onClick={() => {
            if (!moveSlotPiece) return;
            duplicatePiece();
          }}
        >
          <ActionIcon id="duplicate" size={20} />
        </button>
        </Tooltip>
        <Tooltip content="셀 삭제">
        <button
          className={'active:brightness-90 hover:brightness-95 ml-auto text-red-500 dark:text-red-400' + (wide ? ' relative touch-hit' : '')}
          aria-label="셀 삭제"
          onClick={() => {
            if (!moveSlotPiece) return;
            removePiece && removePiece(piece);
          }}
        >
          <FaTrash size={20} />
        </button>
        </Tooltip>
      </div>
    );

    return (
      <div
        key={piece.id!}
        ref={(node) => drag(drop(node))}
        style={style}
        className={
          (wide ? 'px-2.5 py-2 mx-2 mb-2 ' : 'p-3 m-2 ') +
          'bg-gray-200 dark:bg-slate-600 rounded-xl ' +
          (isDragging ? 'opacity-0' : '') +
          (isOver ? ' outline outline-sky-500' : '')
        }
        data-slot-piece={wide ? 'wide' : undefined}
      >
        {showCharacterPrompts && (
          <FloatView
            priority={0}
            onEscape={() => setShowCharacterPrompts(false)}
          >
            <CharacterPromptsEditor
              scene={scene}
              piece={piece}
              characterContext={characterContext}
              onClose={() => setShowCharacterPrompts(false)}
            />
          </FloatView>
        )}

        {/* 셀 이름(표시/편집) — 조합 미리보기 라벨과 연동. 클릭 시 인라인 입력. */}
        <div className={wide ? 'mb-1.5 flex items-center gap-2 select-none' : 'mb-1 flex items-center gap-1 select-none'}>
          {editingName ? (
            <input
              autoFocus
              data-esc-cancel
              className="gray-input text-xs px-1 py-0.5 w-full min-w-0"
              value={nameDraft}
              placeholder={pieceLabel(piece, colIndex, rowIndex)}
              onChange={(e) => setNameDraft(e.currentTarget.value)}
              onBlur={commitName}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitName();
                if (e.key === 'Escape') setEditingName(false);
              }}
            />
          ) : (
            <button
              className="btn-ghost flex items-center gap-1 px-1 py-0.5 rounded text-xs text-muted max-w-full min-w-0"
              title="셀 이름 편집"
              onClick={() => {
                if (!moveSlotPiece) return;
                setNameDraft(piece.name ?? '');
                setEditingName(true);
              }}
            >
              <span className="truncate">
                {pieceLabel(piece, colIndex, rowIndex)}
              </span>
              <ActionIcon id="rename" size={11} className="flex-none text-faint" />
            </button>
          )}
          {wide && pieceControls}
          {/* 글 칸의 아이콘([크게 편집][돋보기][작가])이 올 자리 — 좁은 셀에서 칸 안 오른쪽 띠가 폭을 많이 차지해
              이름 줄 오른쪽 끝으로 뺐다(2026-12-12 사용자 결정, PC 만 — 모바일은 칸 안 그대로라 빈 자리). */}
          {!wide && (
            <span ref={setPromptIconHost} data-slot-icon-host className="ml-auto flex-none flex items-center" />
          )}
        </div>
        <div className={wide ? 'h-16 w-full' : 'mb-3 h-12 w-28 md:h-24 md:w-48'}>
          <PromptIconHostContext.Provider value={wide ? null : promptIconHost}>
            <PromptEditTextArea
              whiteBg
              disabled={!moveSlotPiece}
              value={piece.prompt}
              onChange={(s) => {
                if (!moveSlotPiece) return;
                if (piece.prompt === s) return;
                // 편집기를 떠날 때 1항목(D13) — 조합 slots 통째
                touchSlots(scene, UNDO_TEXT.comboPiecePrompt(slotsSceneName(scene)));
                piece.prompt = s;
              }}
            />
          </PromptIconHostContext.Provider>
        </div>
        {!wide && pieceControls}
      </div>
    );
  },
);

// 씬별 캐릭터 프롬프트 에디터 (씬 전용 캐릭터 프롬프트 직접 입력)
interface SceneCharacterPromptEditorProps {
  scene: Scene;
  preset: any;
  shared: any;
}

// sceneCharColors 는 CombinationList.tsx 로 이동(단일 출처) — 여기서는 import.

const SceneCharacterPromptEditor = observer(({
  scene,
  preset,
  shared,
}: SceneCharacterPromptEditorProps) => {
  // 캐릭터 위치 지정 오버레이(2026-09-26): 인라인 좌표평면 대신 전체 화면 모달(ModalOverlay fullscreen — PC 프리셋 도크는 FloatViewProvider 밖). 배경=이 씬의 최근 생성작.
  const [posOverlay, setPosOverlay] = useState<{ selectedId?: string; bg: PositionBackground } | null>(null);
  const openPositionOverlay = (selectedId?: string) =>
    setPosOverlay({ selectedId, bg: resolvePositionBackground(appState.curSession, scene) });
  const closePositionOverlay = () => {
    endPositionDrag(); // 누른 채 닫혀도 그때까지의 이동을 확정(U2b)
    setPosOverlay(null);
  };
  // 모바일 접이식 구역(2026-09-26): 기본 캐릭터·공통 네거티브는 기본 접힘, 기기에 기억.
  const [foldBase, setFoldBase] = useState(() => loadSceneEditorFold('base', true));
  const [foldNeg, setFoldNeg] = useState(() => loadSceneEditorFold('neg', true));
  const toggleFold = (key: 'base' | 'neg') => {
    if (key === 'base') { saveSceneEditorFold('base', !foldBase); setFoldBase(!foldBase); }
    else { saveSceneEditorFold('neg', !foldNeg); setFoldNeg(!foldNeg); }
  };
  const [draggingBaseIndex, setDraggingBaseIndex] = useState<number | null>(null);
  const [draggingRoleIndex, setDraggingRoleIndex] = useState<number | null>(null);

  // PC 배치 판정용 탭 뿌리 폭(2026-11-22 두 열 개편) — 창 폭이 아니라 이 탭 영역 폭. 0(숨은 탭·테스트 환경)은 무시.
  const pcRootRef = useRef<HTMLDivElement>(null);
  const [pcRootWidth, setPcRootWidth] = useState<number | null>(null);
  useLayoutEffect(() => {
    if (isMobile) return undefined;
    const el = pcRootRef.current;
    if (!el) return undefined;
    const measure = () => {
      const w = el.getBoundingClientRect().width;
      if (w > 0) setPcRootWidth(Math.round(w));
    };
    measure();
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    ro?.observe(el);
    return () => ro?.disconnect();
  }, []);

  // 되돌리기(U2b): 역할 배열(sceneCharacterPrompts) 통째 — 추가·삭제·켜기·순서 = 한 동작 1항목, 글자 = 편집기를 떠날 때 1항목,
  // 위치 = 위치 지정 창에서 누름~뗌 1항목. 세션은 동작 시점의 curSession.
  const editRoles = (label: string, mutate: () => void) =>
    editSceneFields(appState.curSession, scene, ['sceneCharacterPrompts'], label, mutate);

  const addCharacter = () => {
    const newCharacter: CharacterPrompt = {
      id: uuidv4(),
      prompt: '',
      uc: '',
      position: { x: 0.5, y: 0.5 },
      enabled: true,
    };
    editRoles(UNDO_TEXT.sceneCharacterRoles(scene.name), () => {
      scene.sceneCharacterPrompts = [...(scene.sceneCharacterPrompts || []), newCharacter];
    });
  };

  const removeCharacter = (id: string) => {
    editRoles(UNDO_TEXT.sceneCharacterRoles(scene.name), () => {
      scene.sceneCharacterPrompts = (scene.sceneCharacterPrompts || []).filter(c => c.id !== id);
    });
  };

  const updateCharacter = (id: string, updates: Partial<CharacterPrompt>) => {
    scene.sceneCharacterPrompts = (scene.sceneCharacterPrompts || []).map(c =>
      c.id === id ? { ...c, ...updates } : c
    );
  };

  // 역할 프롬프트·네거티브 글자 — 값이 바뀔 때만 편집 세션을 연다(편집기를 떠날 때 1항목, D13)
  const updateCharacterText = (id: string, field: 'prompt' | 'uc', value: string) => {
    const cur = (scene.sceneCharacterPrompts || []).find(c => c.id === id);
    if (!cur || cur[field] === value) return;
    touchSceneFieldEdit(
      appState.curSession,
      scene,
      ['sceneCharacterPrompts'],
      UNDO_TEXT.sceneCharacterRoleText(scene.name),
    );
    updateCharacter(id, { [field]: value });
  };

  const toggleCharacter = (id: string) => {
    editRoles(UNDO_TEXT.sceneCharacterRoles(scene.name), () => {
      scene.sceneCharacterPrompts = (scene.sceneCharacterPrompts || []).map(c =>
        c.id === id ? { ...c, enabled: c.enabled === false ? true : false } : c
      );
    });
  };

  // 위치 지정 창 드래그 — 누를 때 보관, 뗄 때 확정(변화 없으면 기록 없음)
  const positionDragRef = useRef<{ commit(): boolean } | null>(null);
  const beginPositionDrag = () => {
    positionDragRef.current?.commit();
    positionDragRef.current = dragSceneFields(
      appState.curSession,
      scene,
      ['sceneCharacterPrompts'],
      UNDO_TEXT.sceneCharacterPosition(scene.name),
    );
  };
  const endPositionDrag = () => {
    positionDragRef.current?.commit();
    positionDragRef.current = null;
  };

  const characters = scene.sceneCharacterPrompts || [];
  const baseCharacters = getOrderedBaseCharacterPrompts(preset, shared);
  const mode = getSceneCharacterPromptMode(scene);
  const enabledCount = characters.filter(c => c.enabled !== false).length;

  const moveBase = (from: number, to: number) => {
    // 기본 캐릭터 순서는 사전 세팅·공유 쪽 order 값만 보관·복원(내용은 건드리지 않음)
    editBaseCharacterOrder(appState.curSession, preset, shared, UNDO_TEXT.baseCharacterOrder, () =>
      reorderBaseCharacterPrompts(preset, shared, from, to),
    );
  };

  const moveRole = (from: number, to: number) => {
    editRoles(UNDO_TEXT.sceneCharacterRoleOrder(scene.name), () => {
      reorderSceneCharacterPrompts(scene, from, to);
    });
  };

  const setMode = (value: SceneCharacterPromptMode) => {
    editSceneFields(
      appState.curSession,
      scene,
      ['sceneCharacterPromptMode', 'useSceneCharacterPrompts'],
      UNDO_TEXT.sceneCharacterMode(scene.name),
      () => setSceneCharacterPromptMode(scene, value),
    );
  };

  const setCharacterUC = (value: string) => {
    if ((scene.sceneCharacterUC || '') === value) return;
    touchSceneFieldEdit(
      appState.curSession,
      scene,
      ['sceneCharacterUC'],
      UNDO_TEXT.sceneCharacterNegative(scene.name),
    );
    scene.sceneCharacterUC = value;
  };

  const modeButton = (
    value: SceneCharacterPromptMode,
    label: string,
  ) => (
    <button
      type="button"
      className={'seg-item text-sm' + (mode === value ? ' seg-on' : '')}
      onClick={() => setMode(value)}
    >
      {label}
    </button>
  );

  const modeDesc =
    mode === 'base'
      ? '메인 패널의 기본 캐릭터 프롬프트만 사용합니다.'
      : mode === 'mix'
        ? '같은 번호의 기본 캐릭터에 씬 역할의 동작·네거티브·좌표를 자동으로 합칩니다.'
        : '메인 직접입력 캐릭터를 씬 전용 캐릭터로 대체합니다. 적용된 캐릭터 프리셋은 유지됩니다.';
  // ── 공용 조각(PC·모바일이 같은 DOM 을 쓰는 것) ──

  // 기본 캐릭터 한 행(읽기 전용, 순서만 변경 — 끌기 손잡이는 PC 만)
  const baseRow = (character: CharacterPrompt, index: number) => (
    <div
      key={character.id}
      onDragOver={(event) => event.preventDefault()}
      onDrop={() => {
        if (draggingBaseIndex !== null) moveBase(draggingBaseIndex, index);
        setDraggingBaseIndex(null);
      }}
      className="flex items-center gap-2 rounded border line-color bg-[var(--c-surface)] px-2 py-1.5"
    >
      {!isMobile && (
        <span
          draggable
          onDragStart={() => setDraggingBaseIndex(index)}
          onDragEnd={() => setDraggingBaseIndex(null)}
          className="text-faint flex-none cursor-grab"
        >
          <FaGripVertical />
        </span>
      )}
      <CharacterNumberDot index={index} />
      <div className="min-w-0 flex-1">
        <div className="text-xs text-default truncate">
          {character.prompt || '(비어 있음)'}
        </div>
        <CharacterPresetLine name={character.fromPreset} />
      </div>
      <Tooltip content="위로">
        <button
          type="button"
          className="icon-button back-gray w-7 h-7"
          disabled={index === 0}
          onClick={() => moveBase(index, index - 1)}
        >
          <FaArrowUp size={14} />
        </button>
      </Tooltip>
      <Tooltip content="아래로">
        <button
          type="button"
          className="icon-button back-gray w-7 h-7"
          disabled={index === baseCharacters.length - 1}
          onClick={() => moveBase(index, index + 1)}
        >
          <FaArrowDown size={14} />
        </button>
      </Tooltip>
    </div>
  );

  // 역할 켜기/끄기 — 라벨은 두 상태가 같다(SPEC 켜짐·꺼짐 토글 규칙, 2026-11-22): 상태는 색·아이콘 + aria-pressed.
  // 종전 「활성화」↔「비활성화」로 글자 폭이 바뀌어 줄이 밀렸다.
  const roleToggle = (character: CharacterPrompt) => {
    const on = character.enabled !== false;
    return (
      <button
        type="button"
        className={`round-button h-7 px-3 text-sm flex-none ${on ? 'back-sky' : 'back-gray'}`}
        aria-pressed={on}
        data-scene-role-toggle=""
        onClick={() => toggleCharacter(character.id)}
      >
        {on ? <FaToggleOn className="mr-1" /> : <FaToggleOff className="mr-1" />}
        활성화
      </button>
    );
  };

  // 역할 카드 오른쪽 위 [↑][↓][삭제] — 삭제는 확인 없이 즉시(되돌리기로 복구). 모양은 템플릿 관리 캐릭터 카드와 같은 icon-button back-red.
  const roleOrderButtons = (character: CharacterPrompt, index: number) => (
    <div className="flex items-center gap-1">
      <Tooltip content="위로">
        <button
          type="button"
          className="icon-button back-gray w-7 h-7"
          disabled={index === 0}
          onClick={() => moveRole(index, index - 1)}
        >
          <FaArrowUp size={14} />
        </button>
      </Tooltip>
      <Tooltip content="아래로">
        <button
          type="button"
          className="icon-button back-gray w-7 h-7"
          disabled={index === characters.length - 1}
          onClick={() => moveRole(index, index + 1)}
        >
          <FaArrowDown size={14} />
        </button>
      </Tooltip>
      <Tooltip content="캐릭터 삭제">
        <button
          className="icon-button back-red"
          aria-label="캐릭터 삭제"
          onClick={() => removeCharacter(character.id)}
        >
          <FaTrash />
        </button>
      </Tooltip>
    </div>
  );

  const roleMixLine = (index: number) =>
    baseCharacters[index] ? `기본 캐릭터 ${index + 1}에 자동 혼합` : '대기 중 · 대응 기본 캐릭터 없음';

  // 위치 줄 — 누르면 그 캐릭터가 선택된 상태로 위치 지정 창이 열린다(2026-09-26, PC·모바일 공통).
  // PC 는 카드 머리 줄에 짧게(2026-11-22 R-8), 모바일은 카드 맨 아래 종전 문구 그대로.
  const rolePositionButton = (character: CharacterPrompt, index: number, label: string) => (
    <button
      type="button"
      className="btn-link flex items-center gap-2 text-xs relative touch-hit"
      onClick={() => openPositionOverlay(character.id)}
    >
      <div className="w-3 h-3 rounded-full border" style={{ backgroundColor: sceneCharColors[index % sceneCharColors.length] }} />
      {label}
    </button>
  );
  const positionText = (character: CharacterPrompt) =>
    `(${(character.position?.x ?? 0.5).toFixed(2)}, ${(character.position?.y ?? 0.5).toFixed(2)})`;

  // 역할 카드 한 장. 카드 틀(테두리·켜짐 색·끌어 놓기)은 PC·모바일 공통, 안쪽 배치만 갈린다.
  const roleCard = (character: CharacterPrompt, index: number, sideBySide: boolean) => (
    <div
      key={character.id}
      onDragOver={(event) => event.preventDefault()}
      onDrop={() => {
        if (draggingRoleIndex !== null) moveRole(draggingRoleIndex, index);
        setDraggingRoleIndex(null);
      }}
      className={`border rounded-lg ${isMobile ? 'p-3' : 'p-4'} transition-[border-color,background-color,opacity] ${
        character.enabled !== false
          ? 'border-sky-500 bg-sky-50 dark:bg-sky-900/20'
          : 'line-color opacity-60'
      }`}
      data-scene-role={index + 1}
    >
      {isMobile ? (
        <>
          <div className="flex items-center justify-between mb-2">
            <div className="flex items-center gap-2">
              <CharacterNumberDot index={index} small />
              <div className="min-w-0">
                <div className="font-medium text-default">씬 캐릭터 역할 {index + 1}</div>
                {mode === 'mix' && (
                  <div className="text-xs text-muted">{roleMixLine(index)}</div>
                )}
              </div>
              {roleToggle(character)}
            </div>
            {roleOrderButtons(character, index)}
          </div>

          <div className="mb-2">
            <label className="block text-sm font-medium mb-1 gray-label">
              역할 프롬프트
            </label>
            <div className="h-16">
              <PromptEditTextArea
                value={character.prompt}
                onChange={(value) => updateCharacterText(character.id, 'prompt', value)}
                delegate={<PromptDelegateButton owner={scene} field="prompt" character={{ id: character.id, number: index + 1 }} />}
              />
            </div>
          </div>

          <div className="mb-2">
            <label className="block text-sm font-medium mb-1 gray-label">
              역할 네거티브 프롬프트
            </label>
            <div className="h-16">
              <PromptEditTextArea
                value={character.uc}
                onChange={(value) => updateCharacterText(character.id, 'uc', value)}
                delegate={<PromptDelegateButton owner={scene} field="uc" character={{ id: character.id, number: index + 1 }} />}
              />
            </div>
          </div>

          {rolePositionButton(character, index, `위치: ${positionText(character)} · 위치 지정 창에서 조정`)}
        </>
      ) : (
        <>
          {/* PC 머리 줄(2026-11-22): 끌기·번호·이름·켜기·(혼합 보조 줄)·위치 / 오른쪽 끝 ↑↓삭제. 좁으면 줄바꿈. */}
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 mb-2" data-scene-role-head="">
            <span
              draggable
              onDragStart={() => setDraggingRoleIndex(index)}
              onDragEnd={() => setDraggingRoleIndex(null)}
              className="text-faint cursor-grab flex-none"
            >
              <FaGripVertical />
            </span>
            <CharacterNumberDot index={index} small />
            <span className="font-medium text-default flex-none">역할 {index + 1}</span>
            {roleToggle(character)}
            {mode === 'mix' && (
              <span className="text-xs text-muted">{roleMixLine(index)}</span>
            )}
            <Tooltip content="위치 지정 창에서 조정">
              {rolePositionButton(character, index, `위치 ${positionText(character)}`)}
            </Tooltip>
            <div className="ml-auto">{roleOrderButtons(character, index)}</div>
          </div>

          {/* 프롬프트(넓게)·네거티브(좁게) 나란히 3:2 — 카드가 좁으면 위아래(R-2). 두 칸 모두 프롬프트 칸 표준
              (비어도 3줄 min-h-20, 약 6줄 max-h-40 까지 자란 뒤 칸 안 스크롤 — 캐릭터 프리셋·템플릿 편집기와 같은 감싸기). */}
          <div
            className={sideBySide ? 'grid grid-cols-[minmax(0,3fr)_minmax(0,2fr)] gap-3' : 'flex flex-col gap-2'}
            data-scene-role-fields={sideBySide ? 'row' : 'stack'}
          >
            <div className="min-w-0">
              <label className="block text-sm font-medium mb-1 gray-label">
                역할 프롬프트
              </label>
              <div className="flex flex-col min-h-20 max-h-40" data-scene-role-box="prompt">
                <PromptEditTextArea
                  className="flex-1 min-h-0"
                  value={character.prompt}
                  onChange={(value) => updateCharacterText(character.id, 'prompt', value)}
                  delegate={<PromptDelegateButton owner={scene} field="prompt" character={{ id: character.id, number: index + 1 }} />}
                />
              </div>
            </div>
            <div className="min-w-0">
              <label className="block text-sm font-medium mb-1 gray-label">
                역할 네거티브 프롬프트
              </label>
              <div className="flex flex-col min-h-20 max-h-40" data-scene-role-box="uc">
                <PromptEditTextArea
                  className="flex-1 min-h-0"
                  value={character.uc}
                  onChange={(value) => updateCharacterText(character.id, 'uc', value)}
                  delegate={<PromptDelegateButton owner={scene} field="uc" character={{ id: character.id, number: index + 1 }} />}
                />
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );

  // 캐릭터 추가 = 역할 목록 끝 점선 칸(.add-slot). PC·모바일 같은 요소(2026-11-22 R-3 — PC 바닥 전 폭 초록 버튼 대체).
  const addRoleSlot = (
    // 캐릭터 추가 = 목록 끝 점선 카드(새 씬 카드와 같은 언어)
    <button
      type="button"
      data-scene-role-add=""
      className="add-slot mt-3 w-full h-11 text-sm flex items-center justify-center gap-1"
      onClick={addCharacter}
    >
      <FaPlus size={11} /> 캐릭터 추가
    </button>
  );

  const positionOverlay = posOverlay && (
    <ModalOverlay isOpen onClose={closePositionOverlay} title="캐릭터 위치 지정" size="full">
      <CharacterPositionOverlay
        markers={characters.map((c, i) => ({
          id: c.id,
          label: c.prompt,
          color: sceneCharColors[i % sceneCharColors.length],
          position: c.position ?? { x: 0.5, y: 0.5 },
          enabled: c.enabled !== false,
        }))}
        onMove={(id, position) => updateCharacter(id, { position })}
        onMoveStart={beginPositionDrag}
        onMoveEnd={endPositionDrag}
        onDone={closePositionOverlay}
        initialSelectedId={posOverlay.selectedId}
        backgroundPath={posOverlay.bg.path}
        fallbackAspect={posOverlay.bg.aspect}
        caption={posOverlay.bg.caption}
      />
    </ModalOverlay>
  );

  const coordsOffNotice = '메인 패널의 「캐릭터 위치 지정 모드」가 꺼져 있어 좌표는 전송되지 않습니다';

  if (isMobile) {
    // 모바일 배치(2026-09-26, SPEC §6-5) — 2026-11-22 PC 개편에서 바꾸지 않음(토글 라벨 고정만 공통 적용).
    return (
      <div className="flex flex-col h-full px-3 py-2 overflow-hidden">
        {/* 모바일 압축 머리(2026-09-26): 제목 없음(탭이 제목), 모드 세그먼트 한 줄 + ? 도움말 + 활성 수 */}
        <div className="flex-none flex items-center gap-2 mb-2" data-scene-roles-head="">
          {/* 택일 묶음 .seg-group(UI 정돈 그룹 2-c) — 칸이 줄 폭을 나눠 채움(.seg-fill), 모바일 칸 높이 36px */}
          <div className="seg-group seg-fill flex flex-1 min-w-0">
            {(
              [
                ['base', '기본만'],
                ['mix', '혼합'],
                ['scene', '씬 전용'],
              ] as [SceneCharacterPromptMode, string][]
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                className={'seg-item text-sm whitespace-nowrap' + (mode === value ? ' seg-on' : '')}
                aria-pressed={mode === value}
                onClick={() => setMode(value)}
              >
                {label}
              </button>
            ))}
          </div>
          <Tooltip content={modeDesc}>
            <span className="text-yellow-500 dark:text-yellow-400 cursor-help flex-none">
              <FaQuestionCircle size={15} />
            </span>
          </Tooltip>
          {characters.length > 0 && (
            <span className="flex-none text-xs text-green-600 dark:text-green-300">
              {enabledCount}/{characters.length} 활성
            </span>
          )}
        </div>

        <FoldHead open={!foldBase} label="기본 캐릭터 프롬프트 (읽기 전용 · 순서 변경)" onToggle={() => toggleFold('base')} />
        {!foldBase && (
          <div className="flex-none mb-3 rounded-lg r-card border line-color bg-[var(--c-surface-2)] p-3">
            <div className="flex items-center justify-between gap-2 mb-2">
              <div className="text-sm font-bold text-default flex items-center gap-1.5">
                <FaLock className="text-muted" />
                기본 캐릭터 프롬프트
              </div>
              <span className="text-xs text-muted">내용 읽기 전용 · 순서 변경 가능</span>
            </div>
            <div className="text-xs text-muted mb-2">
              기본 순서를 바꾸면 역할 혼합을 사용하는 모든 씬의 대응 순서가 변경됩니다.
            </div>
            {baseCharacters.length === 0 ? (
              <EmptyState className="py-2">
                기본 캐릭터 프롬프트가 없습니다
              </EmptyState>
            ) : (
              <div className="space-y-1.5 max-h-48 overflow-auto">
                {baseCharacters.map(baseRow)}
              </div>
            )}
          </div>
        )}

        {/* 캐릭터 위치 지정 창(2026-09-26): 카드의 위치 줄에서도 열 수 있다. */}
        {characters.length > 0 && (
          <div className="flex-none mb-2 flex items-center gap-2">
            <button
              type="button"
              className="round-button back-sky h-8 text-sm"
              data-char-pos-open=""
              onClick={() => openPositionOverlay()}
            >
              위치 지정 창 열기
            </button>
            {!preset?.useCoords && (
              <span className="text-xs text-faint min-w-0 truncate">{coordsOffNotice}</span>
            )}
          </div>
        )}
        {positionOverlay}

        <div className="flex-1 overflow-auto">
          {characters.length === 0 ? (
            <div className="text-center text-muted py-8">
              <FaUser className="text-4xl mx-auto mb-2 opacity-50" />
              <div>캐릭터 프롬프트가 없습니다</div>
              <div className="text-sm mt-1">아래 버튼을 눌러 캐릭터를 추가하세요</div>
            </div>
          ) : (
            <div className="space-y-4">
              {characters.map((character, index) => roleCard(character, index, false))}
            </div>
          )}
          {addRoleSlot}
        </div>

        <div className="flex-none">
          <FoldHead open={!foldNeg} label="씬 전용 캐릭터 공통 네거티브 프롬프트" onToggle={() => toggleFold('neg')} />
          {!foldNeg && (
            <div className="h-16 mb-2">
              <PromptEditTextArea
                value={scene.sceneCharacterUC || ''}
                onChange={setCharacterUC}
              />
            </div>
          )}
        </div>
      </div>
    );
  }

  // ── PC 배치(2026-11-22 공간 개편 「안 가」 — 두 열) ──
  // 왼쪽 좁은 열(고정 폭) = 가끔 보는 것: 방식 택일·설명·활성 수·공통 네거티브·기본 캐릭터 목록·위치 지정 창 열기.
  // 오른쪽 넓은 열 = 역할 카드 목록 + 끝 점선 추가 칸 — 이 열만 세로 스크롤. 기본 캐릭터 목록은 왼쪽 열의 남는 높이를 받고 안에서 스크롤.
  // 탭 영역 폭이 좁으면(sceneRolesPcLayout) 왼쪽 열 내용을 위에 쌓는 한 열 — 위 묶음은 높이 상한(45%) 안에서 통째로 스크롤.
  const pcLayout = sceneRolesPcLayout(pcRootWidth);
  const { twoCol } = pcLayout;
  return (
    <div
      ref={pcRootRef}
      className={twoCol ? 'flex flex-row gap-4 h-full p-4 overflow-hidden' : 'flex flex-col gap-3 h-full p-4 overflow-hidden'}
      data-scene-roles-layout={twoCol ? 'two-col' : 'one-col'}
    >
      <div
        className={twoCol ? 'flex-none flex flex-col gap-3 min-h-0 overflow-y-auto' : 'flex-none flex flex-col gap-3 max-h-[45%] overflow-y-auto'}
        style={twoCol ? { width: SCENE_ROLES_LEFT_COL_PX } : undefined}
        data-scene-roles-col="side"
      >
        {/* 방식 택일(큰 제목 「씬 전용 캐릭터 프롬프트」는 탭 이름과 겹쳐 제거, R-5) */}
        <div className="flex-none" data-scene-roles-mode="">
          {/* 택일 묶음 .seg-group(UI 정돈 그룹 2-c — 종전 떨어진 솔리드/중립 버튼 셋) */}
          <div className="seg-group inline-flex">
            {modeButton('base', '기본만')}
            {modeButton('mix', '역할 혼합')}
            {modeButton('scene', '씬 전용')}
          </div>
          <div className="mt-1.5 text-xs text-muted">{modeDesc}</div>
          {characters.length > 0 && (
            <div className="mt-1 text-xs text-green-600 dark:text-green-300">
              {enabledCount}/{characters.length} 활성
            </div>
          )}
        </div>

        {/* 공통 네거티브(생성 때 메인 네거티브 뒤에 붙음) — 칸 높이는 프롬프트 칸 표준 */}
        <div className="flex-none rounded-lg r-card border line-color bg-[var(--c-surface-2)] p-3" data-scene-roles-common-neg="">
          <label className="block text-sm font-bold text-default mb-2">
            공통 네거티브 프롬프트
          </label>
          <div className="flex flex-col min-h-20 max-h-40" data-scene-role-box="common-uc">
            <PromptEditTextArea
              className="flex-1 min-h-0"
              value={scene.sceneCharacterUC || ''}
              onChange={setCharacterUC}
            />
          </div>
        </div>

        {/* 기본 캐릭터(읽기 전용, 순서 변경 ↑↓·끌기) — 두 열이면 남는 높이를 받고 넘치면 카드 안 스크롤(R-4) */}
        <div
          className={
            (twoCol && baseCharacters.length > 0 ? 'flex-1 min-h-[120px] flex flex-col' : 'flex-none') +
            ' rounded-lg r-card border line-color bg-[var(--c-surface-2)] p-3'
          }
          data-scene-roles-base=""
        >
          <div className="flex-none flex items-center justify-between gap-2 mb-2">
            <div className="text-sm font-bold text-default flex items-center gap-1.5">
              <FaLock className="text-muted" />
              기본 캐릭터
              <HelpIcon
                size={13}
                content="메인 패널의 기본 캐릭터 프롬프트입니다. 내용은 여기서 고칠 수 없고 순서만 바꿀 수 있습니다. 기본 순서를 바꾸면 역할 혼합을 사용하는 모든 씬의 대응 순서가 변경됩니다."
              />
            </div>
            <span className="text-xs text-muted">읽기 전용 · 순서 변경</span>
          </div>
          {baseCharacters.length === 0 ? (
            <div className="text-xs text-muted">기본 캐릭터 프롬프트가 없습니다</div>
          ) : (
            <div
              className={twoCol ? 'space-y-1.5 flex-1 min-h-0 overflow-auto' : 'space-y-1.5'}
              data-scene-roles-base-list=""
            >
              {baseCharacters.map(baseRow)}
            </div>
          )}
        </div>

        {/* 캐릭터 위치 지정 창(2026-09-26): 카드 머리 줄의 「위치 (x, y)」에서도 열 수 있다. */}
        {characters.length > 0 && (
          <div className="flex-none flex flex-col items-start gap-1">
            <button
              type="button"
              className="round-button back-sky h-8 text-sm"
              data-char-pos-open=""
              onClick={() => openPositionOverlay()}
            >
              위치 지정 창 열기
            </button>
            {!preset?.useCoords && (
              <span className="text-xs text-faint">{coordsOffNotice}</span>
            )}
          </div>
        )}
      </div>
      {positionOverlay}

      <div className="flex-1 min-w-0 min-h-0 overflow-y-auto pr-1" data-scene-roles-col="list">
        {characters.length === 0 ? (
          <div className="text-sm text-muted">씬 캐릭터 역할이 없습니다. 아래 칸을 눌러 추가하세요.</div>
        ) : (
          <div className="space-y-3">
            {characters.map((character, index) => roleCard(character, index, pcLayout.sideBySide))}
          </div>
        )}
        {addRoleSlot}
      </div>
    </div>
  );
});

export const SlotEditor = observer(({ scene, big, characterContext }: SlotEditorProps) => {
  useEffect(() => {
    for (const slot of scene.slots) {
      for (const piece of slot) {
        if (!piece.id) {
          piece.id = uuidv4();
        }
      }
    }
  }, [scene]);

  const removePiece = (slot: PromptPieceSlot, pieceIndex: number) => {
    // 1열 1행 슬롯은 프롬프트 에디터와 연동되므로 삭제 불가
    const slotIndex = scene.slots.indexOf(slot);
    if (isFirstSlotPiece(slotIndex, pieceIndex)) {
      appState.pushMessage('첫 번째 슬롯(1열 1행)은 프롬프트 에디터와 연동되어 삭제할 수 없습니다');
      return;
    }
    editSlots(scene, UNDO_TEXT.comboRemovePiece(slotsSceneName(scene)), () => {
      removeSlotPiece(scene.slots, { column: slotIndex, row: pieceIndex });
    });
  };

  const moveSlotPiece = (from: string, to: string) => {
    if (from === to) return;
    editSlots(scene, UNDO_TEXT.comboMovePiece(slotsSceneName(scene)), () => movePieceById(from, to));
  };
  const movePieceById = (from: string, to: string) => {
    const fromAt = slotPiecePositionById(scene.slots, from);
    const toAt = slotPiecePositionById(scene.slots, to);
    if (!fromAt || !toAt) return;
    moveSlotPieceAt(scene.slots, fromAt, toAt);
  };

  // 간략/자세히 토글 — 데스크톱 패널·모바일 오버레이 각각 자체 상태(지속 저장 불필요).
  const [detailed, setDetailed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [mobileDetailed, setMobileDetailed] = useState(false);
  // 모바일 열 단위 보기(2026-09-26): 한 번에 한 열, 가로 스크롤(스냅)·열 세그먼트·표식으로 열 이동. 열 수 변화에 맞춰 클램프.
  const [mobileCol, setMobileCol] = useState(0);
  const pagesRef = useRef<HTMLDivElement | null>(null);
  const colCount = scene.slots.length;
  const curCol = Math.min(mobileCol, Math.max(0, colCount - 1));
  const goCol = (i: number) => {
    const next = Math.max(0, Math.min(colCount - 1, i));
    setMobileCol(next);
    const el = pagesRef.current;
    if (el) el.scrollTo({ left: next * el.clientWidth, behavior: 'smooth' });
  };
  // 조합 미리보기 패널 본문(헤더 토글 + 리스트) — 데스크톱 우측·모바일 오버레이 공유.
  const previewPanel = (
    isDetailed: boolean,
    setIsDetailed: (v: boolean) => void,
    title: string,
  ) => (
    <div className="flex flex-col h-full min-h-0">
      <div className="flex-none flex items-center gap-2 px-2 py-1.5 border-b line-color">
        <span className="text-sm font-bold text-body flex-none">{title}</span>
        <div className="ml-auto flex gap-1">
          <button
            className={
              'round-button btn-sm ' + (isDetailed ? 'back-gray' : 'back-sky')
            }
            onClick={() => setIsDetailed(false)}
          >
            간략
          </button>
          <button
            className={
              'round-button btn-sm ' + (isDetailed ? 'back-sky' : 'back-gray')
            }
            onClick={() => setIsDetailed(true)}
          >
            자세히
          </button>
        </div>
      </div>
      <div className="flex-1 min-h-0 overflow-y-auto">
        <CombinationList scene={scene} detailed={isDetailed} />
      </div>
    </div>
  );

  // 열/행 그리드 본체(조각 카드 + 추가 버튼) — 좌측 래퍼에 배치.
  const gridContent = (
    <>
      <div className="flex items-center gap-1 px-2 pt-1 pb-0.5">
        <Tooltip content={"각 열의 프롬프트를 조합하여 열×행의 모든 경우의 수만큼 이미지를 생성합니다.\n열 추가: 오른쪽 + 버튼 | 행 추가: 열 하단 + 버튼"}>
          <span className="text-yellow-500 dark:text-yellow-400 cursor-help" onMouseDown={(e) => e.stopPropagation()}>
            <FaQuestionCircle size={15} />
          </span>
        </Tooltip>
      </div>
      <div className="flex">
        {scene.slots.map((slot, slotIndex) => (
          <div key={slotIndex}>
            {slot.map((piece, pieceIndex) => (
              <SlotPiece
                key={piece.id!}
                scene={scene}
                piece={piece}
                characterContext={characterContext}
                removePiece={(piece: PromptPiece) =>
                  removePiece(slot, slot.indexOf(piece)!)
                }
                moveSlotPiece={moveSlotPiece}
              />
            ))}
            <Tooltip content="행 추가">
            <button
              className="p-2 m-2 w-14 back-lllgray clickable rounded-xl flex justify-center"
              aria-label="행 추가"
              onClick={() => {
                editSlots(scene, UNDO_TEXT.comboAddRow(slotsSceneName(scene)), () => {
                  addSlotPiece(slot, makeSlotPiece);
                });
              }}
            >
              <FaPlus />
            </button>
            </Tooltip>
          </div>
        ))}
        <Tooltip content="열 추가">
        <button
          className="p-2 m-2 h-14 flex items-center back-lllgray clickable rounded-xl"
          aria-label="열 추가"
          onClick={() => {
            editSlots(scene, UNDO_TEXT.comboAddColumn(slotsSceneName(scene)), () => {
              addSlotColumn(scene.slots, makeSlotPiece);
            });
          }}
        >
          <FaPlus />
        </button>
        </Tooltip>
      </div>
    </>
  );

  return (
    <div className="flex flex-row w-full h-full min-h-0">
      {/* 모바일 오버레이 — 셀과 미리보기 동시 배치 대신 FloatView 로 분리 */}
      {isMobile && mobileOpen && (
        <FloatView priority={0} onEscape={() => setMobileOpen(false)}>
          <div className="w-full h-full flex flex-col">
            <div className="flex-1 min-h-0">
              {previewPanel(mobileDetailed, setMobileDetailed, '조합 미리보기')}
            </div>
            <div className="flex-none p-2">
              <button
                className="round-button back-gray w-full"
                onClick={() => setMobileOpen(false)}
              >
                닫기
              </button>
            </div>
          </div>
        </FloatView>
      )}

      {/* 좌측: 열/행 그리드(자체 스크롤). 모바일은 열 단위 보기(2026-09-26). */}
      <div className="flex-1 min-w-0 flex flex-col min-h-0">
        {isMobile ? (
          <>
            <div className="flex-none flex items-center gap-2 px-2 pt-1 pb-1" data-slot-colseg="">
              <div className="flex-1 min-w-0 flex items-center gap-1 overflow-x-auto no-scrollbar">
                {scene.slots.map((_, i) => (
                  <button
                    key={i}
                    className={`round-button btn-sm flex-none ${i === curCol ? 'back-sky' : 'back-llgray'}`}
                    aria-pressed={i === curCol}
                    onClick={() => goCol(i)}
                  >
                    {i + 1}열
                  </button>
                ))}
                <button
                  className="round-button btn-sm flex-none back-lllgray"
                  aria-label="열 추가"
                  onClick={() => {
                    editSlots(scene, UNDO_TEXT.comboAddColumn(slotsSceneName(scene)), () => {
                      addSlotColumn(scene.slots, makeSlotPiece);
                    });
                    setTimeout(() => goCol(scene.slots.length - 1), 80);
                  }}
                >
                  <FaPlus className="mr-1" size={10} />열
                </button>
                <Tooltip content={"각 열의 프롬프트를 조합하여 열×행의 모든 경우의 수만큼 이미지를 생성합니다.\n열 추가: ＋열 · 행 추가: 열 끝의 조각 추가"}>
                  <span className="text-yellow-500 dark:text-yellow-400 cursor-help flex-none" onMouseDown={(e) => e.stopPropagation()}>
                    <FaQuestionCircle size={15} />
                  </span>
                </Tooltip>
              </div>
              <button
                className="round-button btn-sm back-sky flex-none"
                onClick={() => setMobileOpen(true)}
              >
                미리보기 {combinationCount(scene as unknown as Scene)}종
              </button>
            </div>
            <div
              ref={pagesRef}
              data-slot-pages=""
              data-edge-swipe-ignore=""
              className="flex-1 min-h-0 flex overflow-x-auto overflow-y-hidden snap-x snap-mandatory always-show-scroll"
              onScroll={(e) => {
                const el = e.currentTarget;
                const i = Math.round(el.scrollLeft / Math.max(1, el.clientWidth));
                if (i !== mobileCol) setMobileCol(i);
              }}
            >
              {scene.slots.map((slot, slotIndex) => (
                <div
                  key={slotIndex}
                  data-slot-page={slotIndex + 1}
                  className="flex-none w-full snap-start overflow-y-auto pt-1 pb-2"
                >
                  {slot.map((piece) => (
                    <SlotPiece
                      key={piece.id!}
                      scene={scene}
                      piece={piece}
                      characterContext={characterContext}
                      wide
                      removePiece={(p: PromptPiece) => removePiece(slot, slot.indexOf(p)!)}
                      moveSlotPiece={moveSlotPiece}
                    />
                  ))}
                  <button
                    className="add-slot mx-2 mb-2 h-10 text-sm flex items-center justify-center gap-1"
                    style={{ width: 'calc(100% - 1rem)' }}
                    onClick={() =>
                      editSlots(scene, UNDO_TEXT.comboAddRow(slotsSceneName(scene)), () => {
                        addSlotPiece(slot, makeSlotPiece);
                      })
                    }
                  >
                    <FaPlus size={11} /> 조각 추가
                  </button>
                </div>
              ))}
            </div>
            <div className="flex-none flex items-center justify-center gap-1.5 py-1 text-[11px] text-faint" data-slot-dots="">
              {scene.slots.map((_, i) => (
                <span
                  key={i}
                  className={`inline-block h-1.5 rounded-full ${i === curCol ? 'w-4 bg-sky-500' : 'w-1.5 bg-[var(--c-line)]'}`}
                />
              ))}
              <span className="ml-2">{curCol + 1}/{colCount}열 · 옆으로 밀어 이동</span>
            </div>
          </>
        ) : (
          <div className="flex-1 min-h-0 overflow-auto">{gridContent}</div>
        )}
      </div>

      {/* 우측 패널: 데스크톱 전용 상시 배치 */}
      {!isMobile && (
        <div className="w-64 flex-none border-l line-color flex flex-col min-h-0">
          {previewPanel(detailed, setDetailed, detailed ? '조합 목록' : '조합 미리보기')}
        </div>
      )}
    </div>
  );
});

// 모바일 씬 편집 창 집중 모드(2026-09-26): 키보드가 떠(같은 폭에서 본 최대 높이보다 SCENE_EDITOR_KBD_SHRINK_PX 넘게 줄면)
// 편집기에 포커스가 있으면 머리 줄을 [씬 이름 … 완료]로, 탭 줄·이미지/진행 막대 영역을 숨겨 편집기가 남는 높이를 쓴다.
// V2 프롬프트 시트의 kbdOpen 판정(MobilePromptSheet)과 같은 규칙. 클래식·V2 공통(사용자 요청).
const SCENE_EDITOR_KBD_SHRINK_PX = 120;
// 머리 줄(씬 이름 등) 안의 입력은 집중 모드를 켜지 않는다 — 켜면 머리 줄이 바뀌며 그 입력이 사라진다(2026-10-02 B1).
const isEditableTarget = isSceneEditorFocusTarget;

const SceneEditor = observer(({ scene, onClosed, onDeleted, initialTab }: Props) => {
  const { curSession } = appState;
  const [_, rerender] = useState<{}>({});
  const [curName, setCurName] = useState('');
  const [type, preset, shared, def] = curSession!.getCommonSetup(
    curSession!.selectedWorkflow!,
  );

  if (type && !scene.meta.has(type)) {
    scene.meta.set(type, workFlowService.buildMeta(type));
    rerender({});
  }

  const curNameRef = useRef('');
  // scene.name 도 의존 — 되돌리기·다시 실행(U2a)으로 이 창이 열린 채 이름이 바뀌면 입력 칸·닫을 때 자동 적용 기준을 맞춘다
  // (안 맞추면 닫을 때 입력 칸의 옛 이름으로 다시 바꿔 버린다)
  useEffect(() => {
    setCurName(scene.name);
    curNameRef.current = scene.name;
  }, [scene, scene.name]);

  // 씬 이름 변경 ref 동기화
  useEffect(() => {
    curNameRef.current = curName;
  }, [curName]);

  // 컴포넌트 언마운트(편집 창 닫기) 시 이름이 바뀌었으면 자동 적용
  useEffect(() => {
    return () => {
      // 열린 프롬프트 편집 세션(D13)은 창이 닫힐 때 확정 — 편집기가 사라지며 blur 가 오지 않을 수 있다(U2b)
      flushSceneFieldEdit();
      const trimmedName = curNameRef.current.trimEnd();
      // 그사이 씬이 프로젝트에서 빠졌으면(되돌리기로 휴지통행 등) 이름을 바꾸지 않는다
      if (!sceneInSession(curSession!, scene)) return;
      if (trimmedName && trimmedName !== scene.name) {
        // 새 이름의 경로 안전 검사(금지 글자·점 시작 — 씬 이름은 이미지 폴더 이름, D2). 기존 이름은 건드리지 않는다.
        const problem = validateName(trimmedName, { kind: 'scene', pathSafe: true });
        if (problem) {
          appState.pushMessage(problem + ' 이름 변경이 취소되었습니다.', 'error');
          return;
        }
        if (curSession!.hasScene(scene.type, trimmedName)) {
          appState.pushMessage(
            '같은 이름의 씬이 이미 있어 이름 변경이 취소되었습니다. (병합하려면 "이름 변경" 버튼을 사용하세요)',
          );
          return;
        }
        const session = curSession!;
        const oldName = scene.name;
        // 이름 변경이 끝난 뒤 되돌리기 기록(U2a) — 다른 창 잠금으로 안 바뀌었으면 기록하지 않음
        void renameScene(session, oldName, trimmedName).then(() =>
          recordSceneRename(session, scene, oldName),
        );
      }
    };
  }, [scene]);

  // 편집 창에 열린 씬 등록(AI 에이전트가 이 씬을 고치지 않게 — sceneEditingRegistry). 단순·클래식 공용.
  useEffect(() => registerEditingScene(scene), [scene]);

  const getMiddlePrompt = () => {
    if (scene.slots.length === 0 || scene.slots[0].length === 0) {
      return '';
    }
    return scene.slots[0][0].prompt;
  };

  // 중간 프롬프트·캐릭터 중간 프롬프트·씬 네거티브 — 값이 바뀔 때만 편집 세션을 연다(편집기를 떠날 때 1항목, D13 — U2b).
  // 편집기 자체 이력(편집 중 Ctrl+Z)은 그대로 — 편집 중에는 전역 단축키가 억제되어 이중 기록이 없다.
  const onMiddlePromptChange = (txt: string) => {
    if (scene.slots.length === 0 || scene.slots[0].length === 0) {
      return;
    }
    if (scene.slots[0][0].prompt === txt) return;
    touchSceneFieldEdit(appState.curSession, scene, ['slots'], UNDO_TEXT.sceneMiddlePrompt(scene.name));
    scene.slots[0][0].prompt = txt;
  };

  const getCharacterMiddlePrompt = (index: number) => {
    if (scene.slots.length === 0 || scene.slots[0].length === 0) {
      return '';
    }
    return scene.slots[0][0].characterPrompts[index] || '';
  };

  const onCharacterMiddlePromptChange = (index: number, txt: string) => {
    if (scene.slots.length === 0 || scene.slots[0].length === 0) {
      return;
    }
    if ((scene.slots[0][0].characterPrompts[index] || '') === txt) return;
    touchSceneFieldEdit(appState.curSession, scene, ['slots'], UNDO_TEXT.sceneCharacterMiddlePrompt(scene.name));
    scene.slots[0][0].characterPrompts[index] = txt;
  };

  const legacyScene = appState.legacySceneEditor;

  // 씬 전용 네거티브 프롬프트 (단순 씬 에디터 전용) — 생성 시 네거티브 뒤에 붙는다
  const getSceneUC = () => scene.sceneUC ?? '';
  const setSceneUC = (txt: string) => {
    if ((scene.sceneUC ?? '') === txt) return;
    touchSceneFieldEdit(appState.curSession, scene, ['sceneUC'], UNDO_TEXT.sceneNegative(scene.name));
    scene.sceneUC = txt;
  };

  // 단순 씬 에디터에선 slots 가 비어 있으면 중간 프롬프트 입력이 불가하므로 첫 조각을 보장한다.
  useEffect(() => {
    if (
      !legacyScene &&
      (scene.slots.length === 0 || scene.slots[0].length === 0)
    ) {
      scene.slots = generationFirstSlots(makeSlotPiece);
    }
  }, [scene, legacyScene]);

  const queuePrompt = async (
    middle: string,
    callback: (path: string) => void,
  ) => {
    try {
      const prompts = await workFlowService.createPrompts(
        type,
        curSession!,
        scene,
        preset,
        shared,
      );
      const characterPrompts = await workFlowService.createCharacterPrompts(
        type,
        curSession!,
        scene,
        preset,
        shared,
      );
      await workFlowService.pushJob(
        type,
        curSession!,
        scene,
        prompts[0],
        characterPrompts[0],
        preset,
        shared,
        1,
        scene.meta.get(type),
        callback,
        true,
      );
      taskQueueService.run();
    } catch (e: any) {
      appState.pushMessage(e.message);
      return;
    }
  };

  const setMainImage = (path: string) => {
    const filename = path.split('/').pop()!;
    // 기존 `filename in scene.mains`(배열에 in 연산 = 인덱스 검사) 오검사 버그를
    // setImageMain(절대값 on)으로 치환 — 중복 방지 + 창 간 위임(읽기 전용 미러). 되돌리기 기록(U3a, 이미 지정이면 없음)
    setImageFavorites(curSession!, scene, [filename], true);
  };

  // 모바일 집중 모드 판정: 루트 높이(키보드) + 편집 포커스
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [kbdOpen, setKbdOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    if (!isMobile) return undefined;
    const el = rootRef.current;
    if (!el) return undefined;
    let maxH = 0;
    let width = window.innerWidth;
    const measure = () => {
      const h = el.clientHeight;
      if (window.innerWidth !== width) {
        width = window.innerWidth;
        maxH = 0;
      }
      maxH = Math.max(maxH, h);
      setKbdOpen(maxH - h > SCENE_EDITOR_KBD_SHRINK_PX);
    };
    measure();
    window.addEventListener('resize', measure);
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    ro?.observe(el);
    return () => {
      window.removeEventListener('resize', measure);
      ro?.disconnect();
    };
  }, []);
  const focusMode = isMobile && kbdOpen && editing;
  const finishEditing = () => {
    const active = document.activeElement as HTMLElement | null;
    if (active && typeof active.blur === 'function') active.blur();
  };

  const [previews, setPreviews] = useState<PromptNode[]>([]);
  // 조합마다 캐릭터 프롬프트 구획(긍정만) — previews 와 같은 순서(2026-10-07)
  const [previewChars, setPreviewChars] = useState<ComboCharacterPreview[]>([]);
  const [previewError, setPreviewError] = useState<string | null>(null);
  // 캐릭터 구획(캐릭터가 생기거나 미반영 경고가 있는 조합)이 하나도 없으면 예전 표시 그대로 — 조합마다 한 덩이를 전부 나열(상한 없음).
  const hasPreviewChars = previewChars.some(
    (c) => c.characters.length > 0 || c.unreflected.length > 0,
  );
  const unreflectedLine = (chars: ComboCharacterPreview) =>
    chars.unreflected
      .map(({ columnIndex, piece, slot }) => {
        const row = scene.slots[columnIndex]?.indexOf(piece as PromptPiece) ?? 0;
        return `「${pieceLabel(piece as PromptPiece, columnIndex, Math.max(0, row))}」 ${slot.index + 1}번 칸`;
      })
      .join(', ');
  const PromptPreview = previewError ? (
    <div className="bg-red-500 p-2 m-2">{previewError}</div>
  ) : !hasPreviewChars ? (
    <div>
      {previews.map((preview, index) => (
        <PromptHighlighter
          className="inline-block word-breaks p-2 m-2"
          key={index}
          text={lowerPromptNode(preview)}
        />
      ))}
    </div>
  ) : (
    <div>
      {previews.map((preview, index) => {
        const chars = previewChars[index];
        return (
          <div key={index} className="m-2" data-preview-combo={index + 1}>
            <PromptHighlighter
              className="inline-block word-breaks p-2"
              text={lowerPromptNode(preview)}
            />
            {chars && chars.characters.length > 0 && (
              <div className="mt-1 ml-3 pl-2 border-l-2 line-color flex flex-col gap-1" data-preview-chars="">
                <div className="text-xs gray-label">캐릭터 프롬프트</div>
                {chars.characters.map(({ target, text }) => (
                  <div key={target.index} className="flex items-start gap-2 min-w-0">
                    <span className="mt-1">
                      <CharacterNumberDot index={target.index} small />
                    </span>
                    <PromptHighlighter
                      className="inline-block word-breaks px-2 py-1 min-w-0"
                      text={text}
                    />
                  </div>
                ))}
              </div>
            )}
            {chars && chars.unreflected.length > 0 && (
              <div
                className="mt-1 ml-3 text-xs text-red-500 dark:text-red-400 break-words"
                data-preview-char-warn=""
              >
                캐릭터 프롬프트 미반영: {unreflectedLine(chars)}. 대응하는 캐릭터가 없거나 꺼져 있어 생성에 반영되지 않습니다
              </div>
            )}
          </div>
        );
      })}
    </div>
  );

  // 조각 캐릭터란이 붙는 기준 캐릭터(생성과 같은 해석 — resolveSceneCharacterPrompts). 조각 편집기·배지·미리보기 공용.
  const pieceCharacterContext = sceneCharacterContext(preset, shared, scene);
  const SmallSlotEditor = (
    <SlotEditor
      scene={scene}
      big={false}
      characterContext={pieceCharacterContext}
    />
  );

  const BigEditor = (
    <BigPromptEditor
      general={true}
      meta={type && scene.meta.get(type)}
      getMiddlePrompt={getMiddlePrompt}
      setMiddlePrompt={onMiddlePromptChange}
      getCharacterMiddlePrompt={getCharacterMiddlePrompt}
      setCharacterMiddlePrompt={onCharacterMiddlePromptChange}
      queuePrompt={queuePrompt}
      setMainImage={setMainImage}
      initialImagePath={getMainImagePath(curSession!, scene)}
      simplified={!legacyScene}
      getSceneUC={getSceneUC}
      setSceneUC={setSceneUC}
      keyboardCompact={focusMode}
      sceneSeed={scene.sceneSeed}
      onSceneSeedChange={(seed) => {
        // 입력 칸 blur/Enter 확정 1회 = 1항목(같은 칸 1초 안 연속은 합침, D12 — U2b)
        setSceneField(appState.curSession, scene, 'sceneSeed', seed, UNDO_TEXT.sceneSeed(scene.name));
      }}
    />
  );

  // 조합 에디터·씬 캐릭터 프롬프트·미리보기 — 레거시 탭과 단순 모드 고급 편집 오버레이가 공유
  const runPreview = () => {
    (async () => {
      try {
        const prompts = await workFlowService.createPrompts(
          type,
          curSession!,
          scene,
          preset,
          shared,
        );
        // 캐릭터 프롬프트 — 생성과 같은 함수(createCharacterPrompts = createSDCharacterPrompts), 같은 번호 조합끼리 짝.
        // 새 전개 경로를 쓰지 않는다(SPEC §11-4). 캐릭터 함수가 없는 워크플로우는 구획 없음.
        const characterNodes: PromptNode[][] = workFlowService.getDef(type)
          ?.createCharacterPrompts
          ? await workFlowService.createCharacterPrompts(
              type,
              curSession!,
              scene,
              preset,
              shared,
            )
          : [];
        // 조합 i 에 뽑힌 조각 — enumerateCombinations 는 생성 DFS 와 같은 순서(combinationEnumerate.test)
        const combos = enumerateCombinations(scene);
        const context = sceneCharacterContext(preset, shared, scene);
        setPreviewChars(
          buildComboCharacterPreviews(
            context.targets,
            prompts.map((_, i) =>
              (characterNodes[i] || []).map((node) => lowerPromptNode(node)),
            ),
            prompts.map((_, i) => combos[i]),
          ),
        );
        setPreviews(prompts);
        setPreviewError(null);
      } catch (e: any) {
        setPreviewError(e.message);
      }
    })();
  };
  const advancedTabs = [
    {
      label: '조합 에디터',
      guideTarget: 'scene-editor-combo',
      shortLabel: '조합',
      content: SmallSlotEditor,
      emoji: <FaPuzzlePiece />,
    },
    {
      label: '씬 캐릭터 역할',
      shortLabel: '역할',
      content: (
        <SceneCharacterPromptEditor
          scene={scene}
          preset={preset}
          shared={shared}
        />
      ),
      emoji: <FaUser />,
    },
    {
      label: '최종 프롬프트 미리보기',
      shortLabel: '미리보기',
      content: PromptPreview,
      emoji: <FaSearch />,
      onClick: runPreview,
      guideTarget: 'scene-editor-preview',
    },
  ];

  const resolutionOptions = Object.entries(resolutionMap)
    .map(([key, value]) => {
      const resolVal =
        (scene.resolutionWidth ?? '') + 'x' + (scene.resolutionHeight ?? '');
      if (key === 'custom')
        return { label: '커스텀 (' + resolVal + ')', value: key };
      return { label: `${value.width}x${value.height}`, value: key };
    })
    .filter((x) => !x.value.startsWith('small'));

  // 해상도 선택·이름 변경·삭제 동작(PC 머리 버튼과 모바일 한 줄 머리가 공유)
  const onSelectResolution = async (opt: { value: string }) => {
                  if (
                    opt.value.startsWith('large') ||
                    opt.value.startsWith('wallpaper')
                  ) {
                    appState.pushDialog({
                      type: 'confirm',
                      text: '해당 해상도는 Anlas를 소모합니다 (유료임) 계속하시겠습니까?',
                      callback: () => {
                        editResolution(() => {
                          scene.resolution = opt.value as Resolution;
                        });
                      },
                    });
                  } else if (opt.value === 'custom') {
                    // 숫자 검증·64px 보정은 공용 흐름(빈칸·문자 거부 — 예전에는 0x0 저장, X15c)
                    const size = await promptCustomResolution({
                      width: scene.resolutionWidth,
                      height: scene.resolutionHeight,
                    });
                    if (!size) return;
                    editResolution(() => {
                      scene.resolution = opt.value as Resolution;
                      scene.resolutionWidth = size.width;
                      scene.resolutionHeight = size.height;
                    });
                  } else {
                    editResolution(() => {
                      scene.resolution = opt.value as Resolution;
                    });
                  }
  };
  // 해상도 3필드 = 한 번의 선택 1항목(U2b)
  const editResolution = (mutate: () => void) =>
    editSceneFields(
      appState.curSession,
      scene,
      ['resolution', 'resolutionWidth', 'resolutionHeight'],
      UNDO_TEXT.sceneResolution(scene.name),
      mutate,
    );
  const commitRename = async () => {
              const trimmedName = curName.trimEnd();
              if (!trimmedName) return;
              if (trimmedName === scene.name) return;
              // 새 이름의 경로 안전 검사(씬 이름은 이미지 폴더 이름 — D2). 입력은 그대로 둔다.
              const nameProblem = validateName(trimmedName, { kind: 'scene', pathSafe: true });
              if (nameProblem) {
                appState.pushMessage(nameProblem, 'error');
                return;
              }
              // 중복 이름 검사 (scenes는 Map이므로 hasScene으로 검사해야 함)
              if (curSession!.hasScene(scene.type, trimmedName)) {
                // 중복 시 병합/취소 선택. 확인을 누르면 병합한다.
                appState.pushDialog({
                  type: 'confirm',
                  // 되돌릴 수 없는 병합(편집 중 씬의 프롬프트 소멸) — Enter 로 확정하지 않는다
                  danger: 'permanent',
                  confirmText: '병합',
                  text:
                    `"${trimmedName}" 씬이 이미 존재합니다.\n두 씬을 병합할까요?\n\n` +
                    `• 이미지: 두 씬의 이미지가 "${trimmedName}" 씬으로 합쳐집니다\n` +
                    `• 프롬프트/설정: 기존 "${trimmedName}" 씬의 것을 유지하고,\n  지금 편집 중인 씬의 프롬프트는 사라집니다\n\n` +
                    `이 작업은 되돌릴 수 없습니다.`,
                  callback: async () => {
                    try {
                      await mergeScene(curSession!, scene.name, trimmedName);
                      // 병합 후 편집 중인(사라진) 씬의 에디터를 닫는다.
                      // 언마운트 시 자동 이름 변경이 다시 트리거되지 않도록 ref를 원상태로 둔다.
                      curNameRef.current = scene.name;
                      appState.pushMessage(`"${trimmedName}" 씬으로 병합했습니다`);
                      onClosed();
                      if (onDeleted) onDeleted();
                    } catch (e: any) {
                      appState.pushMessage(
                        '씬 병합 중 오류가 발생했습니다: ' + (e?.message ?? e),
                      );
                    }
                  },
                });
                return;
              }
              const oldName = scene.name;
              await renameScene(curSession!, oldName, trimmedName);
              // 이름 변경이 끝난 뒤 되돌리기 기록(U2a) — 다른 창 잠금으로 안 바뀌었으면 기록하지 않음
              recordSceneRename(curSession!, scene, oldName);
  };
  const confirmDelete = () => {
              appState.pushDialog({
                type: 'confirm',
                ...deleteConfirmText({
                  kind: 'scene',
                  name: scene.name,
                  outcome: { trashDays: SCENE_RETENTION_DAYS },
                }),
                callback: async () => {
                  // 휴지통 이동 실패면 씬이 그대로 남는다(2026-10-02 S1) — 알리고 편집 창은 닫지 않는다.
                  // 다른 창 잠금으로 조용히 돌아와 씬이 남아 있어도 실패로 센다(SPEC §8, X4).
                  // 실제로 휴지통으로 간 경우만 되돌리기 기록(U4 — moveSceneToTrash 는 recorder 가 그대로 부른다)
                  const rec = beginSceneDelete(curSession!);
                  const outcome = await runTrashDelete({
                    remove: () => rec.trash(scene),
                    stillExists: () => curSession!.hasScene(scene.type, scene.name),
                  });
                  rec.commit();
                  if (outcome.kind === 'error') {
                    appState.pushMessage(outcome.message || '씬을 휴지통으로 옮기지 못했습니다.');
                    return;
                  }
                  if (outcome.kind === 'still-present') {
                    appState.pushMessage(DELETE_RESULT_TEXT.sceneStillPresent);
                    return;
                  }
                  // 지운 씬에 닫힐 때 자동 이름 변경이 다시 걸리지 않게 ref 를 원상태로 둔다(병합 경로와 같음)
                  curNameRef.current = scene.name;
                  onClosed();
                  if (onDeleted) {
                    onDeleted();
                  }
                },
              });
  };
  const resolutionSelect = (
    <DropdownSelect
      options={resolutionOptions}
      menuPlacement="bottom"
      selectedOption={scene.resolution}
      onSelect={onSelectResolution}
    />
  );
  // 씬 편집 창은 키보드 집중 모드(모바일 공통)가 있어 편집기 「탭=확장 창」을 끈다(2026-09-27 클래식 복원의 예외, 사용자 결정).
  return (
    <PromptAutoExpandContext.Provider value={false}>
    <div
      ref={rootRef}
      className="w-full h-full overflow-hidden"
      data-guide-modal="scene-editor"
      data-guide-scene={scene.type === 'scene' ? scene.name : undefined}
      data-scene-editor-focus={focusMode ? '' : undefined}
      onFocusCapture={(e) => {
        if (isMobile && isEditableTarget(e.target as Element)) setEditing(true);
      }}
      onBlurCapture={() => {
        if (!isMobile) return;
        window.setTimeout(() => {
          const a = document.activeElement;
          setEditing(!!(a && rootRef.current?.contains(a) && isEditableTarget(a)));
        }, 0);
      }}
    >
      <div className="flex flex-col overflow-hidden h-full w-full">
        {focusMode ? (
          // 집중 모드 머리줄(V2 시트와 같은 언어): 씬 이름 + 완료(blur → 키보드 내림 → 원래 배치로)
          <div className="grow-0 px-3 py-1.5 flex items-center gap-2" data-scene-editor-focus-head="">
            <span className="flex-1 min-w-0 truncate text-sm font-semibold gray-label">{curName || scene.name}</span>
            <button
              type="button"
              className="round-button back-sky text-sm px-3 py-0.5 min-w-0 min-h-0"
              onClick={finishEditing}
            >
              완료
            </button>
          </div>
        ) : isMobile ? (
          // 모바일 한 줄 머리(2026-09-26, 클래식·V2 공통): [씬 이름(blur/Enter 자동 저장)][해상도][삭제]. 「이름 변경」 버튼 없음.
          <div className="grow-0 pt-1.5 px-3 pb-1 flex gap-2 items-center" data-scene-editor-head="">
            <input
              className="gray-input flex-1 min-w-0 h-9"
              type="text"
              aria-label="씬 이름 (수정하면 자동 저장)"
              value={curName}
              onChange={(e) => {
                setCurName(e.currentTarget.value);
              }}
              onBlur={() => void commitRename()}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  (e.currentTarget as HTMLInputElement).blur();
                }
              }}
            />
            <div className="flex-none w-[8.5rem]">{resolutionSelect}</div>
            <Tooltip content="씬 삭제">
              <button
                type="button"
                className="round-button back-red flex-none min-w-0 w-9 h-9 px-0"
                aria-label="씬 삭제"
                onClick={confirmDelete}
              >
                <FaTrash size={14} />
              </button>
            </Tooltip>
          </div>
        ) : (
        <div className="grow-0 pt-2 px-3 flex gap-3 items-center text-nowrap flex-wrap mb-2 md:mb-0">
          <div className="flex items-center gap-2">
            <label className="gray-label">씬 이름:</label>
            <input
              className="gray-input"
              type="text"
              value={curName}
              onChange={(e) => {
                setCurName(e.currentTarget.value);
              }}
            />
          </div>
          <div className="flex items-center gap-2 ">
            <label className="gray-label">해상도:</label>
            <div className="md:w-36">{resolutionSelect}</div>
          </div>
          <button
            className={`round-button back-sky`}
            onClick={commitRename}
          >
            이름 변경
          </button>
          <button
            className={`round-button back-red`}
            onClick={confirmDelete}
          >
            삭제
          </button>
        </div>
        )}
        <div className="flex-1 overflow-hidden">
          <TabComponent
            defaultActiveTab={initialTab}
            // 모바일(2026-09-26): 클래식=위 한 줄 전체 폭 등분, V2=하단 탭 바(메인 줄 언어). 그 외 개선은 공통.
            mobileTabs={isMobile ? (isV2('main') ? 'bottom' : 'wide') : undefined}
            mobileTabsHidden={focusMode}
            tabs={[
              {
                label: '프롬프트 에디터',
                shortLabel: '프롬프트',
                content: BigEditor,
                emoji: <FaImages />,
              },
              ...advancedTabs,
            ]}
          />
        </div>
      </div>
    </div>
    </PromptAutoExpandContext.Provider>
  );
});

export default SceneEditor;
