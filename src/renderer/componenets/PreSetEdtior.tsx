import { guideInteractiveState } from '../models/guideInteractive';
import * as React from 'react';
import { useContext, useEffect, useRef, useState } from 'react';
import * as mobx from 'mobx';
import {
  TextAreaWithUndo,
  NumberSelect,
  Collapsible,
  FileUploadBase64,
  DropdownSelect,
} from './UtilComponents';
import { NoiseSchedule, Resolution, Sampling } from '../backends/imageGen';
import PromptEditTextArea, { PromptAccessorySlotContext } from './PromptEditTextArea';
import { PresetCompactContext, PresetFocusContext, WFI_KEY_ATTR } from './MobilePromptSheet';
import { V2_SHEET_HALF_KEYS } from '../models/mobileV2';
import {
  FaPlus,
  FaTrash,
  FaTimes,
  FaUserAlt,
  FaSlidersH,
  FaToggleOn,
  FaToggleOff,
  FaChevronRight,
  FaArrowUp,
  FaArrowDown,
  FaLock,
  FaCheck,
  FaChevronDown,
} from 'react-icons/fa';
import { FloatView } from './FloatView';
import { CharacterPositionOverlay, PositionMarker } from './CharacterPositionOverlay';
import { PositionBackground, resolvePositionBackground } from '../models/characterPositionBackground';
import { useDrag, useDrop } from 'react-dnd';
import { v4 } from 'uuid';
import { BigPromptEditor, SlotPiece } from './SceneEditor';
import { useContextMenu } from 'react-contexify';
import {
  CharacterPrompt,
  CharacterPosition,
  ContextMenuType,
  PromptNode,
  PromptPiece,
  ReferenceItem,
  Scene,
  VibeItem,
} from '../models/types';
import {
  sessionService,
  imageService,
  backend,
  promptService,
  taskQueueService,
  workFlowService,
  isMobile,
} from '../models';
import { toPARR } from '../models/PromptService';
import { appState } from '../models/AppService';
import { promptName, validateName } from '../models/nameInput';
// 추가·복제·이름 규칙의 계산(2026-11-30 A4 파트 4 — 에이전트 preset_manage 와 같은 함수)
import { duplicatePresetOf, newPresetNamed, presetCopyName, presetNameRules } from '../models/presetArrange';
import { confirmPresetDelete } from '../models/presetDeleteConfirm';
import { deletePresetsRecorded } from '../models/presetTrashUndo';
import { PresetTrashButton } from './PresetTrashView';
import { observer } from 'mobx-react-lite';
import { PromptDelegateButton } from './AgentDelegateFlow';
import {
  WFAbstractVar,
  WFIElement,
  WFIExtraPromptInput,
  WFIGroup,
  WFIIfIn,
  WFIInlineInput,
  WFIMainSamplingNotice,
  WFICustomSlot,
  WFIMiddlePlaceholderInput,
  WFIPush,
  WFISceneOnly,
  WFIShowImage,
  WFIStack,
  WFVar,
  WorkFlowDef,
  wfiElementKey,
} from '../models/workflows/WorkFlow';
import {
  presetLayoutSlotKey,
  resolveStackInputs,
  presetRowLabel,
} from '../models/presetLayout';
import { resolveCompanionButtons } from '../models/companionSlots';
import { presetSelectAriaLabel, presetSelectPieceLabeled } from '../models/presetSelectRow';
import { mainSamplingSummary, readMainSampling } from '../models/variantSampling';
import { SEED_INPUT_TEXT } from '../models/sceneSeedGroups';
import { renderCompanionButtons } from './PortableToolbarButtons';
import { CompanionHostRow } from './CompanionDnd';
import {
  DraggablePresetRow,
  resetPresetOrder,
  isPresetAnchorKey,
} from './PresetLayoutDnd';
import { StackFixed, StackGrow, VerticalStack } from './LayoutComponents';
import {
  PromptBoxResizeContext,
  PromptBoxResizeStore,
  ResizablePromptBody,
} from './PromptBoxResize';
import Tooltip from './Tooltip';
import ModalOverlay, { DIALOG_DANGER_BTN, DIALOG_SECONDARY_BTN } from './ModalOverlay';
import { ActionIcon } from './ActionIcon';
import {
  getOrderedBaseCharacterPrompts,
  reorderBaseCharacterPrompts,
} from '../models/sceneCharacterPrompts';
import {
  GenerationQualityPreset,
  ModelVersion,
} from '../backends/imageGen';
import {
  QUALITY_PRESET_LABELS,
  QUALITY_PRESET_OPTIONS,
  UcPresetKey,
  effectiveUcPreset,
  qualityPresetTextFor,
  ucPresetOptionsFor,
  ucPresetTextFor,
} from '../backends/genVendors/naiQualityPresets';
import { resolveQualityPreset } from '../backends/generationSettings';
import {
  isV5ModelVersion,
  naiFixedSettings,
  normalizeModelVersion,
  V5_SAMPLERS,
} from '../backends/genVendors/naiModelCapabilities';
import { EditableSliderValue, VibeEditor, VibeButton, VibeImage } from './VibeEditor';
import {
  CharacterReferenceEditor,
  CharacterReferenceButton,
} from './CharacterReferenceEditor';
import { WFElementContext, PresetIconRowContext } from './wfElementContext';
import {
  PresetIconRowLabelContext,
  StackedLabel,
  labelModeOf,
  stackedButtonClass,
} from './PresetPanelLabel';
import { PRESET_ACTION_LABELS, presetIconRowLabelOf } from '../models/presetPanelLabels';
import { measureShareButtons, useProjectBarStage } from './useProjectBarStage';
import { PresetReleaseButton } from './PresetReleaseButton';
import { SHARE_BUTTONS_HYSTERESIS_PX } from '../models/projectBarStage';
import { ResolutionPicker, resolutionValueToSize } from './ResolutionPicker';
import HelpIcon from './HelpIcon';
import { PromptSyntaxHelpButton } from './PromptSyntaxHelp';
import { SettingField, SettingGroup, SettingSwitch, SettingSwitchRow } from './SettingControls';
import {
  activatePresetSamplingFamily,
  samplingFamilyForModel,
  switchSessionSamplingFamily,
  V5_MEDIUM_TEXT,
} from '../models/modelSamplingProfiles';
import { uploadVariantImageRecorded, variantSceneOfPreset } from '../models/variantSceneUndo';
import {
  beginWorkflowSlide,
  commitOnPointerRelease,
  editPresetList,
  editWorkflowFields,
  isProjectPreset,
  renamePresetRecorded,
  selectWorkflowRecorded,
  setExtraPromptRecorded,
  setNewSceneResolutionRecorded,
  setWorkflowField,
  workflowFieldLabel,
  workflowOwnerName,
  WorkflowFieldMode,
} from '../models/presetUndo';
import { editBaseCharacterOrder, editScenesFields } from '../models/sceneFieldUndo';
import { UNDO_TEXT } from '../models/undoService';

// 프롬프트 문법 도움말 (2026-07-18) — 상위 프롬프트 라벨 옆 (?) 버튼. 문법은 상위/하위/네거티브 공통이라 첫 프롬프트에만 1회.
// 2026-11-19 UI 정돈 시범 ①: 한 덩어리 툴팁 문자열 → 누르면 열려 떠 있는 패널(PromptSyntaxHelp.tsx,
// 내용 데이터 models/promptSyntaxHelp.ts — 문법 근거 주석도 그쪽으로 옮김).

const TRANSPARENT_BACKGROUND_HELP =
  '프롬프트 앞에 transparent background를 추가하고 투명 PNG를 요청합니다.';

const ImageSelect = observer(({ input }: { input: WFIInlineInput }) => {
  const { curSession } = appState;
  const { type, preset, shared, meta, editVibe, onImageUploaded } =
    useContext(WFElementContext)!;
  const getField = () => {
    if (input.fieldType === 'preset') return preset[input.field];
    if (input.fieldType === 'shared') return shared[input.field];
    return meta![input.field];
  };
  const setField = (val: any) => {
    if (input.fieldType === 'preset') preset[input.field] = val;
    else if (input.fieldType === 'shared') shared[input.field] = val;
    else meta![input.field] = val;
  };
  return (
    <div className="inline-flex md:flex gap-3 items-center flex-none text-eplsis overflow-hidden gap-3 mb-1 mt-2 md:mt-3">
      <span className="gray-label">{input.label}: </span>
      <div className="w-24 md:w-48">
        <FileUploadBase64
          onFileSelect={async (file: string) => {
            // 변형 씬의 이미지 칸(U5): 칸이 비었든 차 있든 새 파일에 저장하고 경로를 바꾼다 — 되돌리기 1항목(경로 + 해상도
            // 맞춤), 옛 파일은 남김. 저장하는 사이 프로젝트가 바뀌었으면 대입하지 않는다. 미등록 초안은 아래 기존 갈래.
            const variant =
              input.fieldType === 'preset' && input.field === 'image'
                ? variantSceneOfPreset(curSession, preset)
                : undefined;
            if (variant) {
              await uploadVariantImageRecorded(
                curSession,
                variant,
                {
                  store: () => imageService.storeVibeImage(curSession!, file),
                  alive: () => appState.curSession === curSession,
                },
                () => onImageUploaded?.(input.field, file),
              );
              return;
            }
            if (!getField()) {
              const path = await imageService.storeVibeImage(curSession!, file);
              setField(path);
            } else {
              await imageService.writeVibeImage(curSession!, getField(), file);
            }
            // 씬 문맥은 모른다 — 편집 창(InPaintEditor)이 받아 씬 해상도를 맞춘다(R-res ⓑ).
            onImageUploaded?.(input.field, file);
          }}
        ></FileUploadBase64>
      </div>
      {!isMobile && (
        <button
          className={`round-button back-sky`}
          onClick={async () => {
            if (!getField()) return;
            const path = imageService.getVibeImagePath(curSession!, getField());
            // 열기 실패는 알림 한 줄, 감시는 시작하지 않는다(2026-11-22 — 사용자 지정 편집기 검사 실패 등)
            try {
              await backend.openImageEditor(path);
            } catch (e: any) {
              appState.pushMessage(e?.message || '이미지 편집기를 열지 못했습니다.', 'error');
              return;
            }
            backend.watchImage(path);
          }}
        >
          {input.label} 편집
        </button>
      )}
    </div>
  );
});

// ─── 프롬프트 영역 접기 상태 (2026-07-18) ───
// 세션/프리셋과 무관한 전역 UI 상태라 localStorage 에 둔다(설정 파일 비오염).
// 키 = 프롬프트 필드명(frontPrompt/backPrompt/uc/extraPrompt 등, 워크플로우 공용).
// 기본값은 호출부의 defaultFolded (추가 프롬프트만 접힘, 나머지 펼침).
const PROMPT_FOLD_LS_KEY = 'sdstudio-prompt-fold';
function loadPromptFold(): Record<string, boolean> {
  try {
    return JSON.parse(localStorage.getItem(PROMPT_FOLD_LS_KEY) || '{}') || {};
  } catch (e) {
    return {};
  }
}
function getPromptFold(key: string, def: boolean): boolean {
  const m = loadPromptFold();
  return typeof m[key] === 'boolean' ? m[key] : def;
}
function setPromptFold(key: string, folded: boolean) {
  const m = loadPromptFold();
  m[key] = folded;
  try {
    localStorage.setItem(PROMPT_FOLD_LS_KEY, JSON.stringify(m));
  } catch (e) {}
}

export const EditorField = ({
  label,
  full,
  children,
  bold,
  hint,
  help,
  foldKey,
  defaultFolded,
  foldedBadge,
  folded: foldedProp,
  onFoldedChange,
  headerEnd,
  foldLocked,
  guideTarget,
}: {
  label: string;
  children: React.ReactNode;
  full: boolean;
  bold?: boolean;
  // (?) 도움말 아이콘 문구 — 라벨 오른쪽에 표시 (프롬프트 문법 안내 등)
  hint?: string;
  // (?) 자리에 둘 요소(hint 대신) — 프롬프트 문법 설명 패널 버튼(2026-11-19)
  help?: React.ReactNode;
  // 접기 지원: foldKey 지정 시 라벨 클릭으로 접기/펼치기 (localStorage 영속)
  foldKey?: string;
  defaultFolded?: boolean;
  // 접힘 상태에서 내용이 있을 때 라벨 옆에 표시할 배지 (보이지 않는 프롬프트 방지)
  foldedBadge?: string;
  // 제어형 접기(2026-11-03 조합 계열 전역 네거티브) — onFoldedChange 가 있으면 접힘 상태를 호출부가 갖는다(저장 안 함).
  // foldKey(localStorage 영속)와 함께 쓰지 않는다.
  folded?: boolean;
  onFoldedChange?: (folded: boolean) => void;
  // 머리 줄 오른쪽 끝 요소(모드 표시·버튼·토글) — 좁으면 다음 줄 오른쪽으로 넘어간다
  headerEnd?: React.ReactNode;
  // 접힘 고정(2026-11-06 V5M 네거티브 칸) — true 면 접힌 채로 그리고 머리 줄 클릭으로 열리지 않는다(라벨 흐리게).
  // 기억된 접힘 상태(foldKey·제어형 값)는 건드리지 않으므로 false 로 돌아오면 원래 접힘 상태로 그린다.
  foldLocked?: boolean;
  guideTarget?: string;
}) => {
  const controlled = !!onFoldedChange;
  const [foldedState, setFolded] = useState(() =>
    foldKey ? getPromptFold(foldKey, !!defaultFolded) : false,
  );
  const folded = foldLocked ? true : controlled ? !!foldedProp : foldedState;
  const foldable = controlled || !!foldKey || !!foldLocked;
  // 편집기 부속 버튼(작가 라이브러리 열기) 자리 — 라벨 줄 오른쪽 끝. 편집기 안 우상단에 두면 첫 줄 프롬프트를
  // 가려 수정을 방해한다(2026-09-26 사용자 실기기 지적). PromptEditTextArea 가 컨텍스트로 노드를 보낸다.
  const [accessory, setAccessory] = useState<React.ReactNode>(null);
  // PC 메인 패널 칸 높이 비율(2026-11-23) — 공급자가 있을 때(메인 패널·PC)만, 자라는 칸(full)·접힘 키가 있는 칸만.
  // 키는 접힘 키(필드명)를 같이 쓴다. 공급자 없는 곳(inner 편집기·모바일)은 아래 종전 본문 마크업 그대로.
  const promptResize = useContext(PromptBoxResizeContext);
  const resizeKey = promptResize && full && foldKey ? foldKey : undefined;
  const toggle = () => {
    if (foldLocked) return;
    if (controlled) {
      onFoldedChange!(!folded);
      return;
    }
    if (!foldKey) return;
    setPromptFold(foldKey, !folded);
    setFolded(!folded);
  };
  return (
    <>
      <div
        data-guide-target={guideTarget}
        className={
          'pt-2 md:pt-3 pb-1 gray-label flex items-center min-w-0' +
          (headerEnd ? ' flex-wrap gap-y-1' : '')
        }
      >
        <span
          className={
            foldLocked
              ? 'cursor-not-allowed select-none opacity-50'
              : foldable
                ? 'cursor-pointer select-none'
                : undefined
          }
          onClick={foldable && !foldLocked ? toggle : undefined}
          data-editor-field-fold-locked={foldLocked ? '' : undefined}
          aria-disabled={foldLocked ? true : undefined}
        >
          {foldable && (
            <span className="inline-block mr-1 text-faint align-middle">
              <FaChevronRight
                size={9}
                className={'transition-transform' + (folded ? '' : ' rotate-90')}
              />
            </span>
          )}
          {bold ? <b>{label}</b> : label}
        </span>
        {hint && (
          <span className="ml-1.5">
            <HelpIcon content={hint} />
          </span>
        )}
        {help && (
          <span className="ml-1.5 inline-flex items-center"
            data-guide-target={guideTarget === 'preset-upper-prompt' ? 'prompt-syntax' : undefined}>
            {help}
          </span>
        )}
        {folded && foldedBadge && (
          <span className="ml-1.5 text-xs text-sky-500 dark:text-sky-400">
            {foldedBadge}
          </span>
        )}
        {accessory && (
          <span data-editor-field-accessory className="ml-auto pl-2 flex-none flex items-center">
            {accessory}
          </span>
        )}
        {headerEnd && (
          <span
            data-editor-field-header-end=""
            className={`${accessory ? '' : 'ml-auto '}pl-2 flex-none flex flex-wrap items-center justify-end gap-2`}
          >
            {headerEnd}
          </span>
        )}
      </div>
      {!folded &&
        (resizeKey ? (
          <ResizablePromptBody store={promptResize!} boxKey={resizeKey}>
            <div className="contents" data-guide-complete-target={guideTarget}>
              <PromptAccessorySlotContext.Provider value={setAccessory}>
                {children}
              </PromptAccessorySlotContext.Provider>
            </div>
          </ResizablePromptBody>
        ) : (
          <div
            className={full ? 'flex-1 min-h-0' : 'flex-none mt-3'}
            data-guide-complete-target={guideTarget}
          >
            <PromptAccessorySlotContext.Provider value={setAccessory}>
              {children}
            </PromptAccessorySlotContext.Provider>
          </div>
        ))}
    </>
  );
};

const InlineEditorField = ({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) => {
  return (
    <div className="field-row pt-2 md:pt-3 flex gap-2 items-center">
      <span className={'flex-none gray-label'}>{label}:</span>
      {children}
    </div>
  );
};

interface InnerEditorProps {
  type: string;
  shared: any;
  preset: any;
}

const InnerEditor: React.FC<InnerEditorProps> = ({ type, shared, preset }) => {
  const { curSession } = appState;
  const prompt = React.useRef<string>('');
  const presets = curSession!.presets.get(type)!;
  const getPrompt = () => prompt.current;
  const setPrompt = (txt: string) => {
    prompt.current = txt;
  };
  const [name, setName] = useState(preset.name);
  const queueprompt = async (
    middle: string,
    callback: (path: string) => void,
  ) => {
    let scene = curSession!.getScene('scene', 'style_test') as
      | Scene
      | undefined;
    if (!scene) {
      scene = new Scene();
      scene.name = 'style_test';
      curSession!.addScene(scene);
    }
    scene.resolution = 'portrait';
    scene.slots = [
      [
        PromptPiece.fromJSON({
          enabled: true,
          prompt: middle,
          characterPrompts: [],
          id: v4(),
        }),
      ],
    ];
    const dummyShared = workFlowService.buildShared(type);
    const prompts = await workFlowService.createPrompts(
      type,
      curSession!,
      scene,
      preset,
      dummyShared,
    );
    const characterPrompts = await workFlowService.createCharacterPrompts(
      type,
      curSession!,
      scene,
      preset,
      dummyShared,
    );
    await workFlowService.pushJob(
      type,
      curSession!,
      scene,
      prompts[0],
      characterPrompts[0],
      preset,
      dummyShared,
      1,
      undefined,
      callback,
      true,
    );
    taskQueueService.run();
  };
  const setMainImage = async (path: string) => {
    const newPath = imageService.getVibesDir(curSession!) + '/' + v4() + '.png';
    await backend.copyFile(path, newPath);
    // 되돌리기 = 이전 대표 이미지 경로로(복사한 새 파일은 남는다 — 무해, U3b)
    setWorkflowField(appState.curSession, { preset }, 'preset', 'profile', newPath.split('/').pop()!, {
      label: UNDO_TEXT.presetMainImage(preset.name),
      mode: 'discrete',
    });
  };
  return (
    <div className="flex flex-col h-full">
      <div className="grow-0 pt-1 px-2 flex gap-2 items-center text-nowrap flex-wrap mb-1 md:mb-0">
        <div className="flex items-center gap-2">
          <label className="gray-label">그림체 이름:</label>
          <input
            className="gray-input"
            type="text"
            value={name}
            onChange={(e) => {
              setName(e.target.value);
            }}
          />
        </div>
        <button
          className={`round-button back-sky`}
          onClick={async () => {
            // 앞뒤 공백 제거·빈 값 거부·같은 이름이면 아무것도 하지 않음·다른 그림체와 겹치면 거부(D2 인라인 규칙)
            const trimmed = name.trim();
            if (trimmed === preset.name) {
              setName(trimmed);
              return;
            }
            const problem = validateName(trimmed, presetNameRules('style', presets, preset));
            if (problem) {
              appState.pushMessage(problem, 'error');
              return;
            }
            setName(trimmed);
            // 선택 중이면 선택 이름도 함께 — 되돌리기 1항목(U3b)
            renamePresetRecorded(curSession, preset, trimmed);
          }}
        >
          이름변경
        </button>
      </div>
      <div className="flex-1 overflow-hidden p-2">
        <BigPromptEditor
          key="bigprompt"
          general={false}
          type={type}
          preset={preset}
          shared={shared}
          getMiddlePrompt={getPrompt}
          setMiddlePrompt={setPrompt}
          getCharacterMiddlePrompt={() => ''}
          setCharacterMiddlePrompt={() => {}}
          queuePrompt={queueprompt}
          setMainImage={setMainImage}
          initialImagePath={undefined}
        />
      </div>
    </div>
  );
};

// 드래그 가능한 프리셋 카드
const DraggablePresetCard = observer(({
  presetItem,
  index,
  isSelected,
  type,
  curSession,
  onSelect,
  onContextMenu,
}: {
  presetItem: any;
  index: number;
  isSelected: boolean;
  type: string;
  curSession: any;
  onSelect: () => void;
  onContextMenu: (e: React.MouseEvent) => void;
}) => {
  const ref = React.useRef<HTMLDivElement>(null);

  const [{ isDragging }, drag] = useDrag(() => ({
    type: 'preset-card',
    item: { index },
    collect: (monitor) => ({
      isDragging: monitor.isDragging(),
    }),
  }), [index]);

  const [{ isOver }, drop] = useDrop(() => ({
    accept: 'preset-card',
    drop: (item: { index: number }) => {
      if (item.index !== index) {
        const moved = curSession.presets.get(type)?.[item.index];
        editPresetList(curSession, UNDO_TEXT.presetMove(moved?.name ?? ''), () =>
          curSession.movePreset(type, item.index, index),
        );
        item.index = index;
      }
    },
    collect: (monitor) => ({
      isOver: monitor.isOver(),
    }),
  }), [index, type, curSession]);

  drag(drop(ref));

  return (
    <div
      ref={ref}
      className={
        'h-full relative flex-none hover:brightness-95 active:brightness-90 cursor-pointer transition-opacity ' +
        // 선택 = 테두리 자리 2px 실선 + 체크 표식, 놓을 자리 = 점선(UI 정돈 그룹 2-b)
        'border-2 line-color' +
        (isSelected ? ' card-selected' : '') +
        (isDragging ? ' opacity-30' : '') +
        (isOver ? ' card-drop-target' : '')
      }
      onContextMenu={onContextMenu}
      onClick={onSelect}
    >
      {presetItem.profile && (
        <VibeImage
          path={
            imageService.getVibesDir(curSession) +
            '/' +
            presetItem.profile.split('/').pop()!
          }
          className="w-auto h-full"
        />
      )}
      {!presetItem.profile && <div className="w-40 h-full"></div>}
      <div
        className="absolute bottom-0 right-0 bg-gray-700 opacity-80 text-sm text-white p-1 rounded-xl m-2 truncate select-none"
        style={{ maxWidth: '90%' }}
      >
        {presetItem.name}
      </div>
    </div>
  );
});

const measureSideColumn = (row: HTMLElement) => measureShareButtons(row, 'height');

const ProfilePreSetSelect = observer(({}) => {
  const { curSession } = appState;
  const { preset, type, shared, middlePromptMode } =
    useContext(WFElementContext)!;
  const presets = curSession!.presets.get(type)!;
  const [selected, setSelected] = useState<any | undefined>(undefined);
  const { show, hideAll } = useContextMenu({
    id: ContextMenuType.Style,
  });
  const containerRef = React.useRef<HTMLDivElement>(null);
  const { rowRef: sideColRef, stage: sideStage } = useProjectBarStage(true, {
    measure: measureSideColumn,
    hysteresis: SHARE_BUTTONS_HYSTERESIS_PX,
  });
  const sideLabels = labelModeOf(sideStage);
  const sideBtnClass =
    'relative flex-1 flex m-4 items-center justify-center rounded-xl clickable back-lllgray ' +
    // 글자 단계는 min-h-0 — 칸이 글자 높이 밑으로 줄 수 있어야 「모자람」을 잴 수 있다(아이콘만은 종전 그대로).
    (sideLabels === 'show' ? 'w-16 flex-col min-h-0 overflow-hidden' : 'w-10 overflow-hidden');
  useEffect(() => {
    const onStyleEdit = (e: any) => {
      if (e.detail.container !== containerRef.current) return;
      setSelected(e.detail.preset);
    };
    sessionService.addEventListener('style-edit', onStyleEdit);
    return () => {
      sessionService.removeEventListener('style-edit', onStyleEdit);
    };
  });

  return (
    <div
      ref={containerRef}
      className={
        'mt-2 md:mt-3 overflow-hidden min-h-0 ' + (middlePromptMode ? 'h-1/5' : 'h-1/3')
      }
    >
      {selected && (
        <FloatView
          priority={1}
          onEscape={() => {
            setSelected(undefined);
          }}
        >
          <InnerEditor type={type} shared={shared} preset={selected} />
        </FloatView>
      )}
      <div className="h-full w-full flex overflow-auto gap-2">
        {presets.map((x, i) => (
          <DraggablePresetCard
            key={x.name}
            presetItem={x}
            index={i}
            isSelected={x === preset}
            type={type}
            curSession={curSession!}
            onSelect={() => {
              selectWorkflowRecorded(
                curSession,
                { workflowType: type, presetName: x.name },
                UNDO_TEXT.presetSelect(x.name),
              );
            }}
            onContextMenu={(e) => {
              show({
                event: e,
                props: {
                  ctx: {
                    type: 'style',
                    preset: x,
                    session: curSession!,
                    container: containerRef.current!,
                  },
                },
              });
            }}
          />
        ))}
        {/* 묶음 2(2026-11-10): 세로 버튼마다 아이콘 위·짧은 글자 아래(presetPanelLabels). 칸 높이가 모자라면
            (measureShareButtons 'height') 전체가 아이콘만 — 종전 w-10 모습. 글자 단계만 폭 w-16. */}
        <div
          ref={sideColRef as React.RefObject<HTMLDivElement>}
          className="h-full relative flex-none flex flex-col gap-2"
        >
          <Tooltip content="새 그림체 추가">
          <div
            data-pb-share=""
            className={sideBtnClass}
            onClick={async () => {
              const name = await promptName({
                title: '그림체 이름을 입력하세요',
                ...presetNameRules('style', presets),
              });
              if (!name) return;
              const newPreset = newPresetNamed(() => workFlowService.buildPreset(type), name);
              // addPreset 경유(이름 중복 처리 단일 지점 — 조사 F4. 선택은 바꾸지 않는 기존 동작 유지)
              editPresetList(curSession, UNDO_TEXT.presetAdd(name), () => curSession!.addPreset(newPreset));
            }}
          >
            <span data-pb-top="" className="inline-flex"><FaPlus /></span>
            <StackedLabel text={PRESET_ACTION_LABELS.newStyle} mode={sideLabels} />
          </div>
          </Tooltip>
          <Tooltip content="여러 그림체 파일 불러오기">
          <div
            data-pb-share=""
            className={sideBtnClass}
            onClick={async () => {
              await appState.importMultiplePresets();
            }}
          >
            <span data-pb-top="" className="inline-flex"><ActionIcon id="import" /></span>
            <StackedLabel text={PRESET_ACTION_LABELS.importFiles} mode={sideLabels} />
          </div>
          </Tooltip>
          <Tooltip content="글로벌 프리셋을 프로젝트로 복사">
          <div
            data-pb-share=""
            className={sideBtnClass}
            onClick={() => {
              appState.openGlobalPresetPicker('SDImageGenEasy');
            }}
          >
            <span data-pb-top="" className="inline-flex"><ActionIcon id="copy-to-project" /></span>
            <StackedLabel text={PRESET_ACTION_LABELS.copyFromGlobal} mode={sideLabels} />
          </div>
          </Tooltip>
        </div>
      </div>
    </div>
  );
});

const IntSliderInput = ({
  label,
  value,
  onChange,
  onSlideStart,
  disabled,
  step,
  min,
  max,
}: {
  label: string;
  value: number;
  onChange: (val: number) => void;
  /** 누르기 시작(되돌리기: 누름~뗌 1항목) */
  onSlideStart?: () => void;
  disabled: boolean;
  step: number;
  min: number;
  max: number;
}) => {
  return (
    <div className="flex w-full items-center md:flex-row flex-col mt-2 md:mt-3 gap-2">
      <div className={'whitespace-nowrap flex-none mr-auto md:mr-0 gray-label'}>
        {label}:
      </div>
      <div className="flex flex-1 md:w-auto w-full gap-1">
        <input
          className="flex-1"
          type="range"
          step={step}
          min={min}
          max={max}
          value={value}
          onPointerDown={onSlideStart}
          onChange={(e) => {
            onChange(parseFloat(e.target.value));
          }}
          disabled={disabled}
        />
        <div className="w-11 flex-none text-lg text-center back-lllgray">
          {value}
        </div>
      </div>
    </div>
  );
};

const PreSetBulkManageModal = observer(
  ({
    workflowType,
    onClose,
  }: {
    workflowType: string;
    onClose: () => void;
  }) => {
    const curSession = appState.curSession!;
    const presets = curSession.presets.get(workflowType)!;
    const [selected, setSelected] = useState<Set<string>>(new Set());
    const [filter, setFilter] = useState('');

    const filtered = React.useMemo(() => {
      if (!filter.trim()) return presets;
      const q = filter.toLowerCase();
      return presets.filter((p) => p.name.toLowerCase().includes(q));
    }, [presets, filter, presets.length]);

    const toggle = (name: string) => {
      setSelected((prev) => {
        const next = new Set(prev);
        if (next.has(name)) next.delete(name);
        else next.add(name);
        return next;
      });
    };

    const allSelected =
      filtered.length > 0 && filtered.every((p) => selected.has(p.name));

    const toggleAll = () => {
      setSelected((prev) => {
        const next = new Set(prev);
        if (allSelected) filtered.forEach((p) => next.delete(p.name));
        else filtered.forEach((p) => next.add(p.name));
        return next;
      });
    };

    const doDelete = () => {
      if (selected.size === 0) return;
      if (selected.size >= presets.length) {
        appState.pushMessage('최소 1개의 사전 세팅은 남겨야 합니다');
        return;
      }
      // 사전 세팅 휴지통으로 이동(2026-12-12) — 파일을 지우지 않고, 되돌리기(Ctrl+Z)도 종전과 같다(presetTrashUndo).
      // 「이번 세션에서 다시 묻지 않음」은 이미지 삭제처럼 개수와 무관하게 적용(2026-11-22)
      confirmPresetDelete({ kind: 'preset', count: selected.size, outcome: 'trash' }, () => {
        const names = Array.from(selected);
        // 삭제 + 선택 재설정(지금 고른 것을 지우면 남은 첫 항목) = 1항목 — 선택 재설정은 휴지통 규칙(movePresetsToTrash)이 한다
        const r = deletePresetsRecorded(curSession, workflowType, names);
        if (r.refused) appState.pushMessage(r.refused);
        setSelected(new Set());
      });
    };

    // 바닥줄(2026-11-14 오버레이 묶음 B): footerStart = 「N개 선택됨」, footer = [선택 삭제][닫기]
    // (규약 ⑦ — 위험 확정 버튼은 단독으로 두지 않고 [닫기] 와 함께, [확정][닫기] 순서). s·m 창이라 양 플랫폼 공통.
    const footerStart = (
      <span className="text-sm text-gray-700 dark:text-gray-300" data-preset-bulk-count>
        <span className="text-red-500 font-bold">{selected.size}</span>개
        선택됨
      </span>
    );
    const footer = (
      <>
        <button
          onClick={doDelete}
          disabled={selected.size === 0}
          className={DIALOG_DANGER_BTN}
        >
          선택 삭제
        </button>
        <button
          onClick={onClose}
          className={DIALOG_SECONDARY_BTN}
        >
          닫기
        </button>
      </>
    );

    return (
      <ModalOverlay
        isOpen={true}
        onClose={onClose}
        title="사전 세팅 일괄 삭제"
        size="m"
        footer={footer}
        footerStart={footerStart}
      >
        <div className="flex flex-col gap-3">
          <input
            type="text"
            placeholder="이름으로 검색..."
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            className="w-full px-3 py-1.5 rounded border line-color bg-[var(--c-input-bg)] text-default text-sm focus:outline-none focus:ring-2 focus:ring-[color:var(--c-focus-ring)]"
          />
          <div className="flex items-center justify-between">
            <button
              onClick={toggleAll}
              className="text-xs btn-link"
            >
              {allSelected ? '전체 해제' : '전체 선택'}
              {filter.trim() && ` (${filtered.length}개)`}
            </button>
            <span className="flex items-center gap-2">
              <span className="text-xs text-muted">
                전체 {presets.length}개
              </span>
              {/* 사전 세팅 휴지통(2026-12-12) — 이 작업 종류의 항목만 */}
              <PresetTrashButton
                session={curSession}
                filter={{ kind: 'preset', workflowType }}
                iconSize={11}
                className="round-button back-gray flex-none flex items-center gap-1.5 whitespace-nowrap"
              />
            </span>
          </div>
          {/* 목록은 창 본문이 스크롤한다(안쪽 max-h 스크롤 없음 — 스크롤 안 스크롤 방지) */}
          <div className="border line-color rounded-lg p-2 space-y-0.5" data-preset-bulk-list>
            {filtered.map((p) => (
              <label
                key={p.name}
                className="flex items-center gap-2 cursor-pointer hover-row rounded px-1 py-0.5"
              >
                <input
                  type="checkbox"
                  checked={selected.has(p.name)}
                  onChange={() => toggle(p.name)}
                  className="setting-check"
                />
                <span className="text-sm text-gray-700 dark:text-gray-300 truncate">
                  {p.name}
                  {curSession.selectedWorkflow?.presetName === p.name && (
                    <span className="ml-2 text-xs text-sky-500">(현재 선택)</span>
                  )}
                </span>
              </label>
            ))}
            {filtered.length === 0 && (
              <div className="text-xs text-faint py-1">
                일치하는 사전 세팅이 없습니다
              </div>
            )}
          </div>
        </div>
      </ModalOverlay>
    );
  },
);

// 사전세팅선택 목록 행 버튼(SPEC_GUIDE §6 「사전세팅선택」): 무배경 .icon-button(--c-icon-text 중립)·
// 시각 모바일 28·PC 24px·hover/active 옅은 배경. touch-hit 는 positioned 필요 → relative.
const PRESET_ROW_BTN =
  'relative touch-hit icon-button icon-only flex-none inline-flex items-center justify-center ' +
  'w-7 h-7 md:w-6 md:h-6 transition-colors hover:bg-[var(--c-hover)] active:bg-black/10 ' +
  'dark:active:bg-white/20';
const PRESET_ROW_ICON = 'w-4 h-4 md:w-3.5 md:h-3.5';

const PreSetSelect = observer(({ workflowType }: { workflowType: string }) => {
  const curSession = appState.curSession!;
  const [isOpen, setIsOpen] = useState(false);
  const [bulkOpen, setBulkOpen] = useState(false);
  const containerRef = React.useRef<HTMLDivElement | null>(null);
  const presets = curSession.presets.get(workflowType)!;
  const { preset } = useContext(WFElementContext)!;
  useEffect(() => {
    if (!isOpen) return;
    const close = (e: PointerEvent) => {
      if (!containerRef.current?.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    window.addEventListener('pointerdown', close);
    return () => {
      window.removeEventListener('pointerdown', close);
    };
  }, [isOpen]);
  // 목록을 열 때마다 현재 선택 항목을 목록 가운데로 맞춘다(목록이 길면 맨 위부터 내려 찾기 힘듦).
  // scrollIntoView 는 조상(페이지·시트)까지 스크롤하므로 쓰지 않고 목록(ul) 자신의 scrollTop 만 바꾼다.
  // ul 이 absolute 라 li.offsetTop 은 ul 기준. 선택 항목이 없으면 새로 마운트된 ul 이라 맨 위 그대로.
  // 포커스는 건드리지 않는다.
  const listRef = React.useRef<HTMLUListElement>(null);
  React.useLayoutEffect(() => {
    if (!isOpen) return;
    const list = listRef.current;
    if (!list) return;
    const selected = list.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!selected) return;
    list.scrollTop = Math.max(
      0,
      selected.offsetTop - (list.clientHeight - selected.offsetHeight) / 2,
    );
  }, [isOpen]);

  const selectPreset = (presetName: string) => {
    // 메뉴 닫기를 전역 click 버블링에 맡기지 않고 선택 시점에 확정한다.
    // 같은 프리셋을 다시 눌러도 메뉴는 즉시 닫혀 클릭 반응을 분명히 보여준다.
    setIsOpen(false);
    if (curSession.selectedWorkflow?.presetName === presetName) return;
    selectWorkflowRecorded(
      curSession,
      { workflowType, presetName },
      UNDO_TEXT.presetSelect(presetName),
    );
  };
  // 동반 슬롯 (④ 호스트 확대): 사전세팅선택 행 옆에 portable 버튼을 붙인다.
  // 빈 배열이면 슬롯 없음 = 현행 렌더 100% 동일. 드롭다운은 이미 flex-1 min-w-0
  // truncate 라 아이콘 버튼 자리를 자연스럽게 내준다. 편집모드 밖은
  // CompanionHostRow 가 fragment 라 렌더 무변화.
  const companionIds = resolveCompanionButtons(
    'preset-select',
    appState.companionSlotsView,
  );
  // PC 행 폭(2026-11-22) — 프롬프트조각을 아이콘+이름으로 보일 자리가 있는지(models/presetSelectRow.ts).
  // 편집 모드 전환 때 CompanionHostRow 가 감싸기를 바꿔 행 div 가 새로 붙으므로 콜백 ref 로 요소를 따라간다.
  const [rowEl, setRowEl] = useState<HTMLDivElement | null>(null);
  const bindRow = React.useCallback((el: HTMLDivElement | null) => {
    containerRef.current = el;
    setRowEl(el);
  }, []);
  const [rowWidth, setRowWidth] = useState<number | null>(null);
  React.useLayoutEffect(() => {
    if (isMobile || !rowEl) return;
    setRowWidth(rowEl.clientWidth);
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => setRowWidth(rowEl.clientWidth));
    ro.observe(rowEl);
    return () => ro.disconnect();
  }, [rowEl]);
  const pieceLabeled =
    !isMobile &&
    companionIds.includes('piece-editor') &&
    presetSelectPieceLabeled(rowWidth, companionIds.length - 1);
  // variant 'project': 이 행의 이웃 버튼(+·글로벌 복사·🗑)이 무배경 icon-button 이라 동반 버튼도
  // 무배경으로 적응(배경형 companion 스타일은 이 행에서 이질적 — 실기 보정).
  // 프롬프트조각은 PC 에서 자리가 되면 아이콘+이름 글자 버튼(맨 아래 툴바에서 보던 모습, 행 높이 32px), 좁으면 아이콘+툴팁.
  const companions =
    companionIds.length > 0
      ? renderCompanionButtons(companionIds, 'preset-select', 'project', {
          labeled: pieceLabeled,
        })
      : [];
  return (
    <CompanionHostRow hostKey="preset-select">
    {/* 묶음 2(2026-11-10) 초안의 「두 줄 + 글자 라벨」은 실기에서 기각(사용자: 드롭다운에 붙은 한 줄이 대칭을 맞춰 줌)
        → 종전 한 줄 유지. 바뀐 것은 ＋ 의 툴팁뿐. 라벨은 하단 아이콘 행·해제 버튼에만. */}
    <div
      ref={bindRow}
      className="field-row flex gap-2 mt-2 md:mt-3 items-center relative"
      data-preset-select-row=""
    >
      {/* 모바일: 동반 버튼이 붙으면 라벨을 숨겨 자리를 내준다(실기 보정).
          PC(2026-11-22 사용자 결정): 라벨 없음 — 선택 칸이 드롭다운 모양이라 글자 없이 뜻이 통하고 그만큼 칸이 넓어진다. */}
      {isMobile && companions.length === 0 && (
        <div className="flex-none gray-label">사전세팅선택:</div>
      )}
      {/* flex-1 min-w-0 + truncate: 이름이 길어도 행 폭을 밀어내지 않고 말줄임 —
          우측 +·글로벌 복사·🗑 버튼이 밖으로 밀려 못 누르게 되던 문제 방지.
          min-w-0 필수: .round-button 의 min-width 를 덮는다(2026-10-04 B1 부터 .round-button 은
          @layer components 라 유틸이 이긴다 — 예전의 ! 우회 불필요).
          span 쪽 min-w-0 도 필수(플렉스 아이템 기본 min-width:auto 로는 truncate 미발동).
          PC(2026-11-22): 알약 대신 둥근 사각 드롭다운 칸 — 앱 선택 칸(.app-select)과 같은 계열(입력 바탕 --c-input-bg·
          1px --c-line-strong 테두리·6px 모서리·마우스 올림 때 테두리 --c-text-faint), 이름 왼쪽 정렬·말줄임, 오른쪽 끝 ▾. */}
      {isMobile ? (
        <button
          type="button"
          data-guide-target="preset-select"
          aria-haspopup="listbox"
          aria-expanded={isOpen}
          className="round-button back-gray h-8 flex-1 min-w-0 overflow-hidden"
          onClick={() => setIsOpen((open) => !open)}
        >
          <span className="min-w-0 truncate">
            {curSession.selectedWorkflow?.presetName}
          </span>
        </button>
      ) : (
        <button
          type="button"
          data-guide-target="preset-select"
          aria-haspopup="listbox"
          aria-expanded={isOpen}
          aria-label={presetSelectAriaLabel(curSession.selectedWorkflow?.presetName)}
          data-preset-select-box=""
          className="preset-select-box flex-1 min-w-0 h-8 flex items-center gap-2 pl-2.5 pr-2 rounded-md border border-[color:var(--c-line-strong)] bg-[var(--c-input-bg)] text-[var(--c-input-text)] text-sm cursor-pointer select-none"
          onClick={() => setIsOpen((open) => !open)}
        >
          <span className="flex-1 min-w-0 truncate text-left">
            {curSession.selectedWorkflow?.presetName}
          </span>
          <FaChevronDown
            size={12}
            className="flex-none text-faint"
            aria-hidden="true"
            data-preset-select-chevron=""
          />
        </button>
      )}
      <Tooltip content="새 사전 세팅">
      <button
        data-guide-target="new-preset"
        className={`icon-button flex-none md:h-8`}
        onClick={async () => {
          const name = await promptName({
            title: '사전 세팅 이름을 입력하세요',
            ...presetNameRules('preset', presets),
          });
          if (!name) return;
          const newPreset = newPresetNamed(() => workFlowService.buildPreset(workflowType), name);
          // 추가 + 선택 = 1항목(U3b)
          editPresetList(curSession, UNDO_TEXT.presetAdd(name), () => {
            curSession.addPreset(newPreset);
            curSession.selectedWorkflow = {
              workflowType: workflowType,
              presetName: name,
            };
          });
        }}
      >
        <FaPlus />
      </button>
      </Tooltip>
      {workflowType === 'SDImageGen' && (
        <Tooltip content="글로벌 프리셋을 프로젝트로 복사">
          <button
            className={`icon-button flex-none md:h-8`}
            onClick={() => {
              appState.openGlobalPresetPicker('SDImageGen');
            }}
          >
            <ActionIcon id="copy-to-project" />
          </button>
        </Tooltip>
      )}
      <Tooltip content="사전 세팅 일괄 삭제">
        <button
          className={`icon-button flex-none md:h-8`}
          onClick={() => setBulkOpen(true)}
        >
          <ActionIcon id="delete" />
        </button>
      </Tooltip>
      {companions}
      {bulkOpen && (
        <PreSetBulkManageModal
          workflowType={workflowType}
          onClose={() => setBulkOpen(false)}
        />
      )}
      {isOpen && (
        <ul
          ref={listRef}
          role="listbox"
          className="left-0 top-10 absolute max-h-60 z-20 w-full mt-1 bg-white border-2 line-color rounded-md r-popover shadow-lg overflow-auto dark:bg-slate-700"
        >
          {presets.map((option) => (
            <li
              key={option.name}
              role="option"
              aria-selected={
                curSession.selectedWorkflow?.presetName === option.name
              }
              tabIndex={0}
              onClick={() => selectPreset(option.name)}
              onKeyDown={(e) => {
                if (e.target !== e.currentTarget) return;
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  selectPreset(option.name);
                }
              }}
              className={
                'text-default flex items-center justify-between gap-2 px-2 py-1 clickable ' +
                (curSession.selectedWorkflow?.presetName === option.name
                  ? 'bg-[var(--c-input-bg)]'
                  : 'bg-[var(--c-surface)]')
              }
            >
              <span className="flex flex-1 min-w-0 items-center gap-1.5 text-left">
                {curSession.selectedWorkflow?.presetName === option.name && (
                  <FaCheck className="flex-none text-sky-500" aria-hidden />
                )}
                {/* flex-1 min-w-0 truncate: 긴 이름이 우측 수정/삭제 아이콘을 밀어내지 않게 */}
                <span className="flex-1 min-w-0 truncate">
                {option.name}
                </span>
              </span>
              {/* 행 버튼(2026-10-04 피드백 — 두껍고 알록달록): 무배경 중립 아이콘, 시각 PC 24·모바일 28px,
                  모바일은 touch-hit 로 판정 확장(간격 8px — SPEC §2 이웃 판정 겹침 회피), 삭제만 빨간 아이콘. */}
              <div className="flex flex-none items-center gap-2 md:gap-1">
                <Tooltip content="이름 변경">
                <button
                  onClick={async (e) => {
                    e.stopPropagation();
                    // 현재 이름을 채워 연다 — 바꾸지 않고 확인하면 아무것도 하지 않는다(D2)
                    const newName = await promptName({
                      title: '새 사전 세팅 이름을 입력하세요',
                      ...presetNameRules('preset', presets, option),
                    });
                    if (!newName) return;
                    // 선택 중이면 선택 이름도 함께 — 되돌리기 1항목(U3b)
                    renamePresetRecorded(curSession, option, newName);
                  }}
                  className={PRESET_ROW_BTN}
                  aria-label="이름 변경"
                >
                  <ActionIcon id="rename" className={PRESET_ROW_ICON} />
                </button>
                </Tooltip>
                <Tooltip content="그림체 복제">
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    // 복제 이름 단일 규칙(2026-11-14 M2 C6) — 「X 복사본」→「X 복사본 (2)」(종전 「X copy 1」)
                    const newName = presetCopyName(option.name, presets);
                    const newPreset = duplicatePresetOf(option, newName, (json) =>
                      workFlowService.presetFromJSON(json),
                    );
                    editPresetList(curSession, UNDO_TEXT.presetDuplicate(newName), () =>
                      curSession!.addPreset(newPreset),
                    );
                  }}
                  className={PRESET_ROW_BTN}
                >
                  <ActionIcon id="duplicate" className={PRESET_ROW_ICON} />
                </button>
                </Tooltip>
                <Tooltip content="그림체 내보내기">
                <button
                  onClick={async (e) => {
                    e.stopPropagation();
                    await appState.exportPreset(curSession, option);
                  }}
                  className={PRESET_ROW_BTN}
                >
                  <ActionIcon id="export" className={PRESET_ROW_ICON} />
                </button>
                </Tooltip>
                {(workflowType === 'SDImageGen' ||
                  workflowType === 'SDImageGenEasy') && (
                  <Tooltip content="글로벌로 복사">
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        appState.exportPresetToGlobal(curSession, option);
                      }}
                      className={PRESET_ROW_BTN}
                    >
                      <ActionIcon id="copy-to-global" className={PRESET_ROW_ICON} />
                    </button>
                  </Tooltip>
                )}
                <Tooltip content="그림체 삭제">
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    if (presets.length === 1) {
                      appState.pushMessage(
                        '마지막 사전 세팅은 삭제할 수 없습니다',
                      );
                      return;
                    }
                    // 사전 세팅 휴지통으로 이동(2026-12-12) — 버튼 툴팁(「그림체 삭제」)과 같은 라벨. 되돌리기(Ctrl+Z)는 종전과 같다
                    // (presetTrashUndo). 「이번 세션에서 다시 묻지 않음」(2026-11-22)
                    confirmPresetDelete({ kind: 'style', name: option.name, outcome: 'trash' }, () => {
                      const r = deletePresetsRecorded(curSession, workflowType, [option.name], {
                        afterMove: () => {
                          curSession!.selectedWorkflow = {
                            workflowType: workflowType,
                            presetName: undefined,
                          };
                        },
                      });
                      if (r.refused) appState.pushMessage(r.refused);
                    });
                  }}
                  className={PRESET_ROW_BTN}
                >
                  <ActionIcon
                    id="delete"
                    className={`${PRESET_ROW_ICON} text-red-500 dark:text-red-400`}
                  />
                </button>
                </Tooltip>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
    </CompanionHostRow>
  );
});

interface NullIntInputProps {
  label: string;
  value: number | null;
  disabled: boolean;
  onChange: (val: number | undefined) => void;
  placeholder?: string;
}

const NullIntInput = ({
  label,
  value,
  onChange,
  disabled,
  placeholder,
}: NullIntInputProps) => {
  return (
    <input
      className={`w-full gray-input`}
      disabled={disabled}
      placeholder={placeholder}
      value={value ? value.toString() : ''}
      onChange={(e) => {
        try {
          const num = parseInt(e.target.value);
          if (e.target.value === '') throw new Error('No seed');
          if (isNaN(num)) throw new Error('Invalid seed');
          if (!Number.isInteger(num))
            throw new Error('Seed must be an integer');
          if (num <= 0) throw new Error('Seed must be positive');
          onChange(num);
        } catch (e) {
          onChange(undefined);
        }
      }}
    />
  );
};

interface WFElementProps {
  element: WFIElement;
}


interface IWFGroupContext {
  curGroup?: string;
}

const WFGroupContext = React.createContext<IWFGroupContext | null>(null);

const WFRenderElement = observer(({ element }: WFElementProps) => {
  switch (element.type) {
    case 'stack':
      return <WFRStack element={element} />;
    case 'inline':
      return <WFRInline element={element} />;
    case 'group':
      return <WFRGroup element={element} />;
    case 'presetSelect':
      return <WFRPresetSelect element={element} />;
    case 'profilePresetSelect':
      return <WFRProfilePresetSelect element={element} />;
    case 'push':
      return <WFRPush element={element} />;
    case 'middlePlaceholder':
      return <WFRMiddlePlaceholder element={element} />;
    case 'extraPrompt':
      return <WFRExtraPrompt element={element} />;
    case 'showImage':
      return <WFRShowImage element={element} />;
    case 'mainSamplingNotice':
      return <WFRMainSamplingNotice element={element} />;
    case 'customSlot':
      return <WFRCustomSlot element={element} />;
    case 'ifIn':
      return <WFRIfIn element={element} />;
    case 'sceneOnly':
      return <WFRSceneOnly element={element} />;
  }
});

const WFRSceneOnly = observer(({ element }: WFElementProps) => {
  const { type, shared, preset, meta, editVibe, showGroup } =
    useContext(WFElementContext)!;
  const { curGroup } = useContext(WFGroupContext)!;
  const input = element as WFISceneOnly;
  if (editVibe != undefined || curGroup !== showGroup) {
    return <></>;
  }
  if (!meta) {
    return <></>;
  }
  return <WFRenderElement element={input.element} />;
});

const WFRIfIn = observer(({ element }: WFElementProps) => {
  const { type, shared, preset, meta, showGroup, editVibe } =
    useContext(WFElementContext)!;
  const { curGroup } = useContext(WFGroupContext)!;
  const input = element as WFIIfIn;
  const getField = () => {
    if (input.fieldType === 'preset') return preset[input.field];
    if (input.fieldType === 'shared') return shared[input.field];
    return meta![input.field];
  };
  if (editVibe != undefined || curGroup !== showGroup) {
    return <></>;
  }
  if (!input.values.includes(getField())) {
    return <></>;
  }
  return <WFRenderElement element={input.element} />;
});

const WFRShowImage = observer(({ element }: WFElementProps) => {
  const curSession = appState.curSession;
  const { type, meta, preset, shared, editVibe, showGroup } =
    useContext(WFElementContext)!;
  const { curGroup } = useContext(WFGroupContext)!;
  const input = element as WFIShowImage;
  const getField = () => {
    if (input.fieldType === 'preset') return preset[input.field];
    if (input.fieldType === 'shared') return shared[input.field];
    return meta![input.field];
  };
  if (editVibe != undefined || curGroup !== showGroup) {
    return <></>;
  }
  return (
    <div className="mt-2 md:mt-3">
      {getField() && (
        <VibeImage
          path={imageService.getVibeImagePath(curSession!, getField())}
          className="flex-none w-40 h-40 object-cover"
        />
      )}
    </div>
  );
});

// V5 Medium 네거티브 안내 줄(2026-11-06) — 네거티브 칸 위(사전 세팅·씬 전용·이지 태그 밴 리스트·조합 전역 네거티브·변형 씬 안내).
// under = 접힌 네거티브 칸 머리 줄 바로 아래(2026-11-06 추가 보정 — 칸 접기·비활성과 함께 쓴다).
export const V5MediumNegativeNotice = ({ under }: { under?: boolean } = {}) => (
  <div
    className={
      'text-xs text-amber-600 dark:text-amber-400 ' + (under ? 'flex-none pb-1' : 'mt-2 md:mt-3')
    }
    data-v5m-negative-notice=""
  >
    {V5_MEDIUM_TEXT.negativeNotice}
  </div>
);

// 변형 씬 편집 칸의 「샘플링·모델 설정은 메인 사전 세팅을 따릅니다」 안내 줄(2026-10-11, SPEC §7-5).
// 생성은 메인 사전 세팅 값을 쓰므로(variantSampling) 이 칸에는 입력을 두지 않고, 현재 메인 값 요약만 읽기 전용으로 보인다.
// observer — 메인 사전 세팅(선택 사전 세팅·값)이 바뀌면 바로 갱신. 메인을 못 읽으면 요약은 생략한다.
const WFRMainSamplingNotice = observer(({ element }: WFElementProps) => {
  const { editVibe, showGroup, modelVersion } = useContext(WFElementContext)!;
  const input = element as WFIMainSamplingNotice;
  if (showGroup || editVibe) {
    return <></>;
  }
  const read = readMainSampling(appState.curSession);
  // V5 Medium: 스텝·샘플러는 고정값이라 메인 값 대신 고정값과 가이던스만 보인다.
  const v5m = !!naiFixedSettings(modelVersion);
  const summary = read.ok
    ? v5m
      ? V5_MEDIUM_TEXT.variantSummary(
          typeof read.main.preset?.promptGuidance === 'number'
            ? String(Math.round(read.main.preset.promptGuidance * 100) / 100)
            : '-',
        )
      : mainSamplingSummary(read.main.preset)
    : undefined;
  return (
    <div className="flex-none mt-2 md:mt-3" data-main-sampling-notice="">
      <div className="gray-label text-sm">{input.label}</div>
      {summary && (
        <div className="text-xs text-sub mt-0.5" data-main-sampling-summary="">
          {summary}
        </div>
      )}
      {v5m && <V5MediumNegativeNotice />}
    </div>
  );
});

// 호출부가 그려 넣는 칸(2026-11-03, SPEC §7-4) — 조합 계열 변형 씬 편집 창의 중간 프롬프트·상위/하위·전역 네거티브.
// 렌더 함수는 이 observer 안에서 불리므로 읽은 값이 바뀌면 이 칸만 다시 그린다. 그룹 오버레이·바이브 편집 중엔 숨김.
const WFRCustomSlot = observer(({ element }: WFElementProps) => {
  const { editVibe, showGroup, customSlots } = useContext(WFElementContext)!;
  const input = element as WFICustomSlot;
  if (showGroup || editVibe) {
    return <></>;
  }
  const render = input.id ? customSlots?.[input.id] : undefined;
  if (!render) return <></>;
  return <>{render()}</>;
});

const WFRMiddlePlaceholder = observer(({ element }: WFElementProps) => {
  const { editVibe, showGroup, getMiddlePrompt, onMiddlePromptChange } =
    useContext(WFElementContext)!;
  const input = element as WFIMiddlePlaceholderInput;
  if (!getMiddlePrompt || !onMiddlePromptChange) {
    return <></>;
  }
  if (showGroup || editVibe) {
    return <></>;
  }
  return (
    <EditorField label={input.label} full={true} bold>
      <PromptEditTextArea
        value={getMiddlePrompt!()}
        disabled={false}
        onChange={onMiddlePromptChange!}
      ></PromptEditTextArea>
    </EditorField>
  );
});

// 추가 프롬프트 (2026-07-18) — 상위/중위 사이의 스크래치 프롬프트.
// Session.extraPrompt 에 바인딩: 프로젝트(세션 JSON)에 귀속되어 유지되지만,
// 프리셋·글로벌 프리셋 저장 구조에는 들어가지 않는다. 기본 접힘 + 내용 배지.
const WFRExtraPrompt = observer(({ element }: WFElementProps) => {
  const { editVibe, showGroup, preset, type, modelVersion } = useContext(WFElementContext)!;
  const { curSession } = appState;
  const input = element as WFIExtraPromptInput;
  if (!curSession) return <></>;
  if (showGroup || editVibe) {
    return <></>;
  }
  return (
    <EditorField
      label={input.label}
      full={true}
      foldKey="extraPrompt"
      defaultFolded
      foldedBadge={curSession.extraPrompt.trim() ? '작성됨' : undefined}
      hint={
        '상위와 중간(씬 전용) 프롬프트 사이에 삽입되는 추가 프롬프트입니다.\n' +
        '프리셋에는 저장되지 않고, 현재 프로젝트에 귀속되어 유지됩니다.'
      }
    >
      <PromptEditTextArea
        value={curSession.extraPrompt}
        delegate={type === 'SDImageGen' && isProjectPreset(curSession, preset) &&
          <PromptDelegateButton field="extraPrompt" owner={preset} lockNegative={!!naiFixedSettings(modelVersion)} />}
        disabled={false}
        onChange={(v: string) => {
          // 편집 세션(D13) — 입력 칸을 떠날 때 1항목(U3b)
          setExtraPromptRecorded(curSession, v);
        }}
      ></PromptEditTextArea>
    </EditorField>
  );
});

const WFRProfilePresetSelect = observer(({ element }: WFElementProps) => {
  const { type } = useContext(WFElementContext)!;
  return <ProfilePreSetSelect />;
});

const WFRPresetSelect = observer(({ element }: WFElementProps) => {
  const { type } = useContext(WFElementContext)!;
  return <PreSetSelect workflowType={type} />;
});

const GlobalModelSettings = observer(() => {
  const [modelVersion, setModelVersion] = useState<ModelVersion>(ModelVersion.V4_5);
  const [switchingModel, setSwitchingModel] = useState(false);
  const [furryMode, setFurryMode] = useState(false);
  const [disableQuality, setDisableQuality] = useState(false);
  const [qualityPreset, setQualityPreset] =
    useState<GenerationQualityPreset>('standard');
  const [ucPreset, setUcPreset] = useState<UcPresetKey>('none');
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    const load = async () => {
      const config = await backend.getConfig();
      setModelVersion(normalizeModelVersion(config.modelVersion));
      setFurryMode(config.furryMode ?? false);
      setDisableQuality(config.disableQuality ?? false);
      setQualityPreset(resolveQualityPreset(config));
      setUcPreset((config.ucPreset as UcPresetKey) ?? 'none');
      setLoaded(true);
    };
    void load();
    sessionService.addEventListener('config-changed', load);
    return () => sessionService.removeEventListener('config-changed', load);
  }, []);

  const saveConfig = async (updates: Record<string, any>) => {
    const config = await backend.getConfig();
    await backend.setConfig({ ...config, ...updates });
    sessionService.configChanged();
  };

  const changeModelVersion = async (next: ModelVersion) => {
    if (switchingModel || next === modelVersion) return;
    const previous = modelVersion;
    const previousFamily = samplingFamilyForModel(previous);
    const family = samplingFamilyForModel(next);
    setSwitchingModel(true);
    try {
      if (family) switchSessionSamplingFamily(appState.curSession, family);
      setModelVersion(next);
      await saveConfig({ modelVersion: next });
    } catch (e) {
      if (previousFamily) {
        switchSessionSamplingFamily(appState.curSession, previousFamily);
      }
      setModelVersion(previous);
      appState.pushMessage('모델 전환에 실패했습니다. 다시 시도해주세요.');
    } finally {
      setSwitchingModel(false);
    }
  };

  if (!loaded) return null;
  const fixedSettings = naiFixedSettings(modelVersion);
  const shownUcPreset: UcPresetKey = fixedSettings
    ? fixedSettings.ucPreset
    : effectiveUcPreset(modelVersion, ucPreset);

  return (
    // 묶음 상자(2026-11-20 UI 정돈 그룹 1-c) — 같은 항목·순서, 켬/끔 2개는 즉시 저장이라 스위치 줄.
    // 그리는 곳 = 그룹 편집 창(ModalOverlay size m) 한 곳뿐 — 사전 세팅 패널 자체가 아니라 폭 여유가 있다.
    <SettingGroup title="모델 설정 (전역)" className="mt-4">
        <SettingField>
          <label className="text-sm gray-label mb-1 block">NAI 모델 버전</label>
          <DropdownSelect
            selectedOption={modelVersion}
            menuPlacement="auto"
            options={[
              { label: 'V5 Full', value: ModelVersion.V5 },
              { label: 'V5 Full Medium (V5M)', value: ModelVersion.V5Medium },
              { label: 'V5 Curated', value: ModelVersion.V5Curated },
              { label: 'V4.5 Full', value: ModelVersion.V4_5 },
              { label: 'V4.5 Curated', value: ModelVersion.V4_5Curated },
              { label: 'V4 Full', value: ModelVersion.V4 },
              { label: 'V4 Curated', value: ModelVersion.V4Curated },
            ]}
            onSelect={(opt) => {
              void changeModelVersion(opt.value as ModelVersion);
            }}
            disabled={switchingModel}
          />
          {isV5ModelVersion(modelVersion) && (
            <div className="text-xs text-faint mt-1">
              V5에서는 Karras가 고정되며 Vibe·Variety+·DDIM은
              생성 요청에서 안전하게 제외됩니다.
            </div>
          )}
          {modelVersion === ModelVersion.V5Medium && (
            <div className="text-xs text-sub mt-1" data-v5m-model-notice="">
              {V5_MEDIUM_TEXT.modelNotice}
            </div>
          )}
          {modelVersion === ModelVersion.V5Curated && (
            <div className="text-xs text-amber-600 dark:text-amber-400 mt-1">
              V5 Curated 인페인트는 현재 NAI 공식 동작에 따라 V4.5 Curated
              인페인트 모델로 처리됩니다.
            </div>
          )}
        </SettingField>
        <SettingSwitchRow
          id="globalFurryMode"
          checked={furryMode}
          onChange={(checked) => {
            setFurryMode(checked);
            saveConfig({ furryMode: checked });
          }}
          label="퍼리 모드 켜기"
        />
        {isV5ModelVersion(modelVersion) ? (
          <SettingField>
            <label className="text-sm gray-label mb-1 block">품질 태그</label>
            <DropdownSelect
              selectedOption={qualityPreset}
              menuPlacement="auto"
              options={QUALITY_PRESET_OPTIONS.map((value) => ({
                value,
                label: QUALITY_PRESET_LABELS[value],
              }))}
              onSelect={(opt) => {
                const value = opt.value as GenerationQualityPreset;
                setQualityPreset(value);
                setDisableQuality(value === 'none');
                saveConfig({
                  qualityPreset: value,
                  disableQuality: value === 'none',
                });
              }}
            />
            {qualityPreset !== 'none' && (
              <div className="text-xs text-faint mt-1 break-all">
                프롬프트 끝에 추가: {' '}
                {qualityPresetTextFor(modelVersion, qualityPreset)}
              </div>
            )}
          </SettingField>
        ) : (
          <SettingSwitchRow
            id="globalAddQuality"
            checked={!disableQuality}
            onChange={(checked) => {
              setDisableQuality(!checked);
              saveConfig({ disableQuality: !checked });
            }}
            label="퀄리티 태그 추가 (Add Quality Tags)"
            description={
              !disableQuality ? (
                <span className="break-all">
                  프롬프트 끝에 추가: {' '}
                  {qualityPresetTextFor(modelVersion, 'standard')}
                </span>
              ) : undefined
            }
          />
        )}
        {/* NAI 웹 패리티: Undesired Content Preset — 생성 시 네거티브 프롬프트
            앞에 모델별 프리셋 텍스트가 병합된다. 기본 '없음' = 기존 결과 무변화. */}
        <SettingField>
          <label className="text-sm gray-label mb-1 block">
            네거티브 프리셋 (Undesired Content Preset)
          </label>
          {/* V5 Medium: Heavy 고정 표시 + 비활성(저장값 ucPreset 은 지우지 않음 — 다른 모델로 돌아가면 그대로) */}
          <DropdownSelect
            selectedOption={shownUcPreset}
            menuPlacement="auto"
            options={ucPresetOptionsFor(modelVersion)}
            onSelect={(opt) => {
              setUcPreset(opt.value as UcPresetKey);
              saveConfig({ ucPreset: opt.value });
            }}
            disabled={!!fixedSettings}
          />
          {fixedSettings && (
            <div className="text-xs text-sub mt-1" data-v5m-fixed="ucPreset">
              {V5_MEDIUM_TEXT.ucPresetFixed}
            </div>
          )}
          {shownUcPreset !== 'none' && (
            <div className="text-xs text-faint mt-1 break-all">
              네거티브 앞에 추가:{' '}
              {ucPresetTextFor(modelVersion, shownUcPreset)}
            </div>
          )}
        </SettingField>
    </SettingGroup>
  );
});

const TransparentBackgroundMainRow = observer(
  ({ modelVersion }: { modelVersion: ModelVersion }) => {
    const [enabled, setEnabled] = useState(false);
    const [loaded, setLoaded] = useState(false);

    useEffect(() => {
      let mounted = true;
      const load = async () => {
        const config = await backend.getConfig();
        if (!mounted) return;
        setEnabled(config.transparentBackground ?? false);
        setLoaded(true);
      };
      void load();
      sessionService.addEventListener('config-changed', load);
      return () => {
        mounted = false;
        sessionService.removeEventListener('config-changed', load);
      };
    }, []);

    if (!loaded || !isV5ModelVersion(modelVersion)) return null;

    return (
      // 즉시 저장 켬/끔이 한 줄을 혼자 차지 → 글자·(?) 왼쪽, 스위치 오른쪽 끝(2026-11-20 그룹 1-c, field-row 줄 구조 유지)
      <div className="field-row pt-2 md:pt-3 flex gap-2 items-center">
        <label
          htmlFor="mainTransparentBackground"
          className="flex-none gray-label cursor-pointer"
        >
          투명 배경
        </label>
        <HelpIcon content={TRANSPARENT_BACKGROUND_HELP} />
        <span className="ml-auto flex">
          <SettingSwitch
            id="mainTransparentBackground"
            checked={enabled}
            onChange={async (checked) => {
              setEnabled(checked);
              const config = await backend.getConfig();
              await backend.setConfig({
                ...config,
                transparentBackground: checked,
              });
              sessionService.configChanged();
            }}
          />
        </span>
      </div>
    );
  },
);

const WFRGroup = observer(({ element }: WFElementProps) => {
  const grp = element as WFIGroup;
  const { editVibe, setShowGroupOverlay } =
    useContext(WFElementContext)!;
  const iconRow = useContext(PresetIconRowContext);
  const iconRowLabel = useContext(PresetIconRowLabelContext);
  if (editVibe != undefined) {
    return <></>;
  }
  // 동반 슬롯 (E2): 그룹 행(hostKey = wfiElementKey = 그룹 id 'sampling-group') 옆에
  // 붙일 portable 버튼. 빈 배열이면 슬롯 없음 = 현행 렌더 100% 동일(회귀 기준).
  // hostKey 를 renderCompanionButtons/CompanionHostRow 에 넘겨 편집모드(PC) 드래그(E4)를
  // 붙인다 — 편집모드 밖은 CompanionHostRow 가 fragment 라 렌더 무변화.
  const hostKey = wfiElementKey(element) ?? grp.label;
  const companionIds = resolveCompanionButtons(hostKey, appState.companionSlotsView);
  const companions = renderCompanionButtons(companionIds, hostKey);
  const hasCompanions = companions.length > 0;
  // 하단 아이콘 행(uiPresetIconRow) 안 — 아이콘 압축 형태. 동반 버튼은 그대로 이웃.
  // 묶음 2(2026-11-10): 아이콘 위·짧은 그룹 이름 아래(presetIconRowLabelOf), 좁으면 아이콘만.
  if (iconRow) {
    return (
      <CompanionHostRow hostKey={hostKey}>
        <Tooltip content={grp.label}>
          <button
            data-pb-share=""
            className={'round-button back-gray flex-1 min-w-0' + stackedButtonClass(iconRowLabel)}
            onClick={() => {
              setShowGroupOverlay(grp.label);
            }}
          >
            <span data-pb-top="" className="inline-flex items-center">
              <FaSlidersH size={14} className="inline-block" />
            </span>
            <StackedLabel text={presetIconRowLabelOf(hostKey, grp.label)} mode={iconRowLabel} />
          </button>
        </Tooltip>
        {companions}
      </CompanionHostRow>
    );
  }
  // 슬롯 없음 = 현행 렌더 100% 동일(회귀 기준). 동반 버튼이 있으면 그룹 버튼을 flex-1 로
  // 축소하고 옆에 아이콘 버튼을 붙이는 flex 행으로 감싼다.
  return (
    <CompanionHostRow hostKey={hostKey}>
      {!hasCompanions ? (
        <button
          className={`round-button back-gray h-8 w-full mt-2 md:mt-3`}
          onClick={() => {
            setShowGroupOverlay(grp.label);
          }}
        >
          {grp.label}
        </button>
      ) : (
        <div className="w-full mt-2 md:mt-3 flex gap-1 items-stretch">
          <button
            className={`round-button back-gray h-8 flex-1`}
            onClick={() => {
              setShowGroupOverlay(grp.label);
            }}
          >
            {grp.label}
          </button>
          {companions}
        </div>
      )}
    </CompanionHostRow>
  );
});

const WFRStack = observer(({ element }: WFElementProps) => {
  const stk = element as WFIStack;
  return (
    <VerticalStack>
      {stk.inputs.map((x) => (
        <WFRenderElement element={x} />
      ))}
    </VerticalStack>
  );
});

// 편집모드 래퍼가 세로 성장(flex-1)을 보존해야 하는 요소인지(L1-4).
// EditorField(프롬프트 flex-1)·middlePlaceholder(항상 full)만 flex-1 콘텐츠를 낸다 —
// 이 경우 래퍼도 flex-1 로 감싸야 프롬프트가 편집모드에서 접히지 않는다. 그 외는 flex-none.
// ifIn/sceneOnly 래퍼는 내부 요소로 폴백(wfiElementKey 와 동일 계약).
function presetRowGrows(el: WFIElement): boolean {
  let cur: WFIElement = el;
  while (cur.type === 'ifIn' || cur.type === 'sceneOnly') {
    cur = (cur as WFIIfIn | WFISceneOnly).element;
  }
  if (cur.type === 'middlePlaceholder') return true;
  if (cur.type === 'extraPrompt') return true;
  if (cur.type === 'customSlot') return !!(cur as WFICustomSlot).grow;
  if (cur.type === 'inline') return (cur as WFIInlineInput).flex === 'flex-1';
  return false;
}

// 편집모드 래퍼가 따를 칸 높이 비율 키(2026-11-23) — EditorField 의 접힘 키와 같은 값(인라인 프롬프트 = 필드명,
// 추가 프롬프트 = 'extraPrompt'). 그 밖(중간 자리표시는 접힘 키가 없어 비율 대상 아님)은 undefined.
function presetRowWeightKey(el: WFIElement): string | undefined {
  let cur: WFIElement = el;
  while (cur.type === 'ifIn' || cur.type === 'sceneOnly') {
    cur = (cur as WFIIfIn | WFISceneOnly).element;
  }
  if (cur.type === 'extraPrompt') return 'extraPrompt';
  if (cur.type === 'inline' && (cur as WFIInlineInput).flex === 'flex-1') {
    return (cur as WFIInlineInput).field;
  }
  return undefined;
}

// 새 씬 기본 해상도 행 (2026-07-18) — 프리셋 패널 워크플로우 스택 바로 아래(시드 아래) 고정.
// 여기서 고른 해상도는 세션(newSceneResolution)에 저장되어 [씬 추가]로 새로 만드는
// 씬에만 적용된다(기존 씬 무영향). 우측 버튼 = 씬 탭의 모든 씬에 현재 해상도 일괄 적용.
const NewSceneResolutionRow = observer(() => {
  const curSession = appState.curSession;
  if (!curSession) return <></>;
  const value = curSession.newSceneResolution;
  const size = resolutionValueToSize(value);
  const applyAll = () => {
    const scenes = Array.from(curSession.scenes.values());
    if (scenes.length === 0) {
      appState.pushMessage('적용할 씬이 없습니다');
      return;
    }
    appState.pushDialog({
      type: 'confirm',
      danger: true,
      text: `씬 탭의 모든 씬 ${scenes.length}개에 ${size.width}x${size.height} 해상도를 적용하시겠습니까?`,
      callback: () => {
        const v = value ?? { resolution: 'portrait' };
        // 씬마다 해상도 3필드 — 바뀐 씬만 묶음 1항목(U3b)
        editScenesFields(
          curSession,
          scenes,
          ['resolution', 'resolutionWidth', 'resolutionHeight'],
          UNDO_TEXT.newSceneResolutionApplyAll(scenes.length),
          () => {
            for (const scene of scenes) {
              scene.resolution = v.resolution;
              if (v.resolution === 'custom') {
                scene.resolutionWidth = v.width;
                scene.resolutionHeight = v.height;
              }
            }
          },
        );
        appState.pushMessage(`${scenes.length}개 씬에 해상도를 적용했습니다`);
      },
    });
  };
  return (
    // PC: 위 여백 12px·컨트롤 32px(2026-11-19 PC 마감 — 패널의 다른 행과 같게, 종전 8px·34/28px)
    <div className="flex-none mt-2 md:mt-3 flex items-center gap-2">
      <span className="flex-none gray-label">새 씬 해상도:</span>
      {/* 남는 폭을 피커가 채운다 — 값은 왼쪽, 화살표는 오른쪽 끝 */}
      <ResolutionPicker
        className="flex-1 min-w-0"
        triggerClassName="w-full justify-between py-1.5 md:h-8"
        value={value}
        onApply={(v) => {
          setNewSceneResolutionRecorded(curSession, v);
        }}
      />
      <Tooltip content="씬 탭의 모든 씬에 이 해상도를 일괄 적용합니다 (인페인트 씬 제외)">
        <button
          className="round-button back-gray text-sm flex-none px-2.5 py-1 min-w-0 md:h-8"
          onClick={applyAll}
        >
          일괄 적용
        </button>
      </Tooltip>
    </div>
  );
});

// 하단 아이콘 행(uiPresetIconRow) 대상 요소의 안정 키 목록(wfiElementKey 계약,
// 배포 후 불변) — 프리셋 패널의 넓은 버튼 4종. COMPANION_HOSTS 의 행 호스트 키에서
// preset-select 를 제외한 집합과 동일. 워크플로우 스택에 존재하는 것만 하단 행으로
// 이동한다(워크플로우별 구성 상이 — 예: 인페인트엔 레퍼런스 없음).
const PRESET_ICON_ROW_KEYS: readonly string[] = [
  'characterPrompts',
  'sampling-group',
  'vibes',
  'characterReferences',
];

// 하단 아이콘 행(uiPresetIconRow) 줄(2026-11-10 묶음 2): 칸마다 아이콘 위·짧은 이름 아래(세로형 라벨).
// 버튼은 flex-1 칸 나눔이라 measureShareButtons(폭 — 칸 안쪽 폭 ≥ 이름·윗줄 폭)로 재고, 가장 빠듯한 칸이
// 모자라면 전체가 아이콘만(종전 모습)으로. PC·모바일 공통(모바일 V2 시트·클래식 편집 창 모두 같은 부품).
const measureIconRow = (row: HTMLElement) => measureShareButtons(row, 'width');
const PresetIconRowBar = ({ elements }: { elements: WFIElement[] }) => {
  const { rowRef, stage } = useProjectBarStage(true, {
    measure: measureIconRow,
    hysteresis: SHARE_BUTTONS_HYSTERESIS_PX,
  });
  return (
    <PresetIconRowContext.Provider value={true}>
      <PresetIconRowLabelContext.Provider value={labelModeOf(stage)}>
        <div
          ref={rowRef as React.RefObject<HTMLDivElement>}
          className="flex-none flex gap-1 items-stretch mt-2 md:mt-3"
        >
          {elements.map((x) => (
            <WFRenderElement key={wfiElementKey(x)} element={x} />
          ))}
        </div>
      </PresetIconRowLabelContext.Provider>
    </PresetIconRowContext.Provider>
  );
};

// 루트 스택 렌더의 단일 관문(L1-4). 편집모드 꺼짐(또는 모바일·비스택·키 없음)이면
// 기존 경로(<WFRenderElement element/>)를 100% 그대로 태운다 = L1-3 회귀 기준 유지.
// 편집모드 활성(PC) && 최상위 전 요소가 유효 키일 때만 각 요소를 세로 드래그 래퍼로 감싼다.
// 앵커 키(PRESET_LAYOUT_ANCHOR_KEYS)는 래퍼 없이 그대로 렌더 = 최상단 고정·드래그 불가.
// iconRow(uiPresetIconRow, ② B): 대상 키 요소를 본문에서 빼 하단 flex-none 아이콘 행으로
// 보낸다. 요소는 원본 그대로 재렌더(래퍼·상태·핸들러 보존)하고, 압축 시각만
// PresetIconRowContext 로 전환한다. 비활성(기본) = bottomEls 빈 배열 = 현행 렌더 100% 동일.
const PresetRootRender = observer(
  ({
    element,
    slotKey,
    iconRow,
    belowBody,
  }: {
    element: WFIElement;
    slotKey?: string;
    iconRow?: boolean;
    // 본문(워크플로우 스택) 아래·하단 아이콘 행 위에 끼우는 고정 행
    // (새 씬 해상도 행). 프리셋 패널(general)에서만 전달된다.
    belowBody?: React.ReactNode;
  }) => {
    // 모바일 V2 하단 시트의 "반" 상태(빠른 수정): 상위·추가 프롬프트와 시드만 그린다.
    // 해당 키가 하나도 없는 워크플로우면 평소 렌더로 폴백한다. 요소는 원본 그대로라 접힘 상태·값이 전체 보기와 공유된다.
    const compact = useContext(PresetCompactContext);
    // 모바일 V2 시트의 집중 모드(MobilePromptSheet.PresetFocusContext). 공급자가 있을 때만 요소마다
    // data-wfi-key 래퍼(display:contents — 레이아웃 불변)를 두고, 집중 키가 있으면 그 요소만 보이게 한다.
    // 래퍼는 모드와 무관하게 항상 있어야 한다(진입·해제가 트리를 바꾸면 포커스된 칸이 재마운트되어 포커스를 잃음).
    const focus = useContext(PresetFocusContext);
    const focusKey = focus?.key ?? null;
    // 칸 높이 비율(메인 패널·PC만 공급) — 편집모드 래퍼에서만 읽는다(평소 경로는 읽지 않아 다시 그리기 없음)
    const promptResize = useContext(PromptBoxResizeContext);
    const renderEl = (x: WFIElement) => {
      const k = wfiElementKey(x) ?? '';
      if (!focus) return <WFRenderElement key={k} element={x} />;
      const hidden = focusKey != null && k !== focusKey;
      return (
        <div key={k} {...{ [WFI_KEY_ATTR]: k }} style={{ display: hidden ? 'none' : 'contents' }}>
          <WFRenderElement element={x} />
        </div>
      );
    };
    // 집중 모드 머리줄: 편집 중인 칸 이름 + 완료(포커스 해제 → 키보드 내림). 어느 칸을 고치는지 알 수 있게.
    const focusHead = (inputs: WFIElement[]) => {
      if (!focus || focusKey == null) return null;
      const target = inputs.find((x) => (wfiElementKey(x) ?? '') === focusKey);
      if (!target) return null;
      const label = (target as { label?: string }).label ?? '';
      return (
        <div key="__v2-focus-head" className="flex-none flex items-center gap-2 pb-1">
          <span className="flex-1 min-w-0 truncate text-sm font-semibold gray-label">
            {label || '편집 중'}
          </span>
          <button
            type="button"
            className="round-button back-sky text-sm px-3 py-0.5 min-w-0 min-h-0"
            onClick={focus.done}
          >
            완료
          </button>
        </div>
      );
    };
    if (compact && element.type === 'stack') {
      const keep = (element as WFIStack).inputs.filter((x) =>
        V2_SHEET_HALF_KEYS.includes(wfiElementKey(x) ?? ''),
      );
      if (keep.length > 0) {
        return (
          <VerticalStack>
            {focusHead(keep)}
            {keep.map(renderEl)}
          </VerticalStack>
        );
      }
    }
    // 하단 행 분리(활성 시에만). 순서 오버라이드(resolveStackInputs)가 이미 적용된
    // 스택을 받으므로, 본문 순서·하단 행 순서 모두 사용자 순서를 따른다.
    let bodyInputs: WFIElement[] | undefined;
    let bottomEls: WFIElement[] = [];
    if (iconRow && element.type === 'stack') {
      const stk = element as WFIStack;
      bottomEls = stk.inputs.filter((x) =>
        PRESET_ICON_ROW_KEYS.includes(wfiElementKey(x) ?? ''),
      );
      if (bottomEls.length > 0) {
        bodyInputs = stk.inputs.filter((x) => !bottomEls.includes(x));
      }
    }
    const bottomRow =
      bottomEls.length > 0 ? (
        <PresetIconRowBar elements={bottomEls} />
      ) : null;

    const editing =
      appState.editMode &&
      !isMobile &&
      element.type === 'stack' &&
      !!slotKey;
    if (!editing) {
      if (!bodyInputs) {
        if (!belowBody || element.type !== 'stack') {
          // 평상시 마크업/클래스 무변경 — 원래 렌더 경로 그대로.
          return <WFRenderElement element={element} />;
        }
        // belowBody 만 있는 경우 — 스택이 h-full 이라 형제로는 못 붙이므로
        // WFRStack 과 동일한 VerticalStack 골격에 본문+행을 렌더한다.
        return (
          <VerticalStack>
            {focusHead((element as WFIStack).inputs)}
            {(element as WFIStack).inputs.map((x) =>
              focus ? renderEl(x) : <WFRenderElement element={x} />,
            )}
            {focusKey == null && belowBody}
          </VerticalStack>
        );
      }
      // 아이콘 행 활성: WFRStack 과 동일한 VerticalStack 골격에 본문만 렌더하고
      // 최하단에 아이콘 행을 붙인다. 집중 모드에서는 해상도 행·아이콘 행도 숨긴다.
      return (
        <VerticalStack>
          {focusHead(bodyInputs)}
          {bodyInputs.map(renderEl)}
          {focusKey == null && belowBody}
          {focusKey == null && bottomRow}
        </VerticalStack>
      );
    }
    const stk = element as WFIStack;
    // 편집모드 드래그 대상 = 본문 요소만(하단 행 요소는 워크플로우 정의 순서 고정).
    // 저장되는 순서 배열이 하단 행 키를 안 담아도 resolvePresetOrder 가 누락 키를
    // 정의 위치에 삽입하므로(순열 계약) 옵션 해제 시에도 안전하다.
    const rows = bodyInputs ?? stk.inputs;
    const keys = rows.map((x) => wfiElementKey(x));
    // 키 없는 최상위 요소 방어 — 하나라도 있으면 편집 비활성(정의 순서 그대로 폴백).
    const allKeyed = keys.every(
      (k): k is string => typeof k === 'string' && k.length > 0,
    );
    if (!allKeyed) {
      return <WFRenderElement element={element} />;
    }
    const order = keys as string[]; // 현재 렌더된 전체 키 순서(앵커 포함)
    const hasOverride = !!appState.uiPresetLayout[slotKey!];

    // WFRStack 과 동일한 VerticalStack 골격 — 자식만 편집 래퍼로 감싼다.
    return (
      <VerticalStack>
        {hasOverride && (
          <div className="flex-none flex justify-end mb-1">
            <button
              className="round-button back-gray text-sm px-2 py-0.5 min-w-0 min-h-0"
              onClick={() => resetPresetOrder(slotKey!)}
              title="이 화면의 요소 순서를 기본값으로 되돌립니다"
            >
              순서 초기화
            </button>
          </div>
        )}
        {rows.map((x, i) => {
          const key = order[i];
          // 앵커 = 최상단 고정 — 드래그/드롭 대상 아님(그대로 렌더).
          if (isPresetAnchorKey(key)) {
            return <WFRenderElement key={key} element={x} />;
          }
          return (
            <DraggablePresetRow
              key={key}
              slotKey={slotKey!}
              elementKey={key}
              order={order}
              grow={presetRowGrows(x)}
              // 칸 높이 비율 유지 — 펼친 프롬프트 칸이면 래퍼(flex-1)의 grow 를 그 칸 가중치로(메인 패널만, 그 밖 undefined = 종전)
              growWeight={promptResize?.expandedWeightOf(presetRowWeightKey(x))}
              label={presetRowLabel(x)}
            >
              <WFRenderElement element={x} />
            </DraggablePresetRow>
          );
        })}
        {belowBody}
        {bottomRow}
      </VerticalStack>
    );
  },
);

const WFRPush = observer(({ element }: WFElementProps) => {
  const { showGroup, showGroupOverlay, editVibe } = useContext(WFElementContext)!;
  const { curGroup } = useContext(WFGroupContext)!;
  const push = element as WFIPush;
  const isInOverlay = curGroup !== undefined && curGroup === showGroupOverlay;
  if (!isInOverlay) {
    if (curGroup !== showGroup || editVibe != undefined) {
      return <></>;
    }
  }

  if (push.direction === 'top') {
    return <div className="mt-auto"></div>;
  } else if (push.direction === 'bottom') {
    return <div className="mb-auto"></div>;
  } else if (push.direction === 'left') {
    return <div className="ml-auto"></div>;
  } else if (push.direction === 'right') {
    return <div className="mr-auto"></div>;
  }
});

const CharacterPromptEditor = observer(
  ({ input }: { input: WFIInlineInput }) => {
    const {
      preset,
      shared,
      meta,
      type,
      editCharacters,
      setEditCharacters,
      middlePromptMode,
      modelVersion,
      getCharacterMiddlePrompt,
      onCharacterMiddlePromptChange,
    } = useContext(WFElementContext)!;

    const getField = () => {
      if (input.fieldType === 'preset') return preset[input.field] || [];
      if (input.fieldType === 'shared') return shared[input.field] || [];
      return meta![input.field] || [];
    };

    // 되돌리기(U3b): 그림체·공용 설정의 캐릭터 프롬프트 배열 교체를 setWorkflowField 로 — 추가·삭제·켜기는 매번 1항목,
    // 글자는 편집 세션, 위치는 누름~뗌(아래 overlay). 등록된 변형 씬 프리셋(InPaintEditor)도 같은 기록(U5), 초안은 대입만.
    const holders = { preset, shared, meta };
    const owner = workflowOwnerName(input.fieldType, holders, appState.curSession);
    const setField = (val: any, label: string, mode: WorkflowFieldMode = 'discrete') => {
      setWorkflowField(appState.curSession, holders, input.fieldType, input.field, val, { label, mode });
    };

    const addCharacter = () => {
      const sharedCount =
        input.fieldType === 'preset'
          ? (shared?.characterPrompts || []).length
          : 0;
      if (
        isV5ModelVersion(modelVersion) &&
        sharedCount + getField().length >= 32
      ) {
        appState.pushMessage('V5 캐릭터 프롬프트는 최대 32개까지 사용할 수 있습니다.');
        return;
      }
      const characters = [...getField()];
      characters.push({
        id: v4(),
        name: '',
        prompt: '',
        uc: '',
        position: { x: 0.5, y: 0.5 },
        enabled: true,
      });
      setField(characters, UNDO_TEXT.characterPromptAdd(owner));
    };

    const removeCharacter = (id: string) => {
      const characters = getField().filter((c: CharacterPrompt) => c.id !== id);
      setField(characters, UNDO_TEXT.characterPromptRemove(owner));
    };

    // 글자(prompt·uc)는 편집 세션 1항목, 위치는 누름~뗌 1항목(열린 슬라이드가 있으면 대입만)
    const updateCharacter = (
      id: string,
      updates: Partial<CharacterPrompt>,
      label: string = UNDO_TEXT.characterPromptText(owner),
      mode: WorkflowFieldMode = 'edit',
    ) => {
      const characters = getField().map((c: CharacterPrompt) =>
        c.id === id ? { ...c, ...updates } : c,
      );
      setField(characters, label, mode);
    };

    const toggleCharacter = (id: string) => {
      const characters = getField().map((c: CharacterPrompt) =>
        c.id === id ? { ...c, enabled: c.enabled === false ? true : false } : c,
      );
      setField(characters, UNDO_TEXT.characterPromptToggle(owner));
    };

    if (editCharacters !== input.field) {
      return null;
    }

    const sharedCPs = shared?.characterPrompts || [];
    // 캐릭터 위치 지정 오버레이(2026-09-26): 인라인 좌표평면 대신 전체 화면 모달(ModalOverlay fullscreen — PC 프리셋 도크는 FloatViewProvider 밖). 배경은 열 때 한 번 정한다.
    const [posOverlay, setPosOverlay] = useState<{ selectedId?: string; bg: PositionBackground } | null>(null);
    const openPositionOverlay = (selectedId?: string) =>
      setPosOverlay({ selectedId, bg: resolvePositionBackground(appState.curSession) });
    const closePositionOverlay = () => {
      endPositionSlide(); // 누른 채 닫혀도 그때까지의 이동을 확정(U3b)
      setPosOverlay(null);
    };
    const allChars =
      input.fieldType === 'preset'
        ? getOrderedBaseCharacterPrompts(preset, shared)
        : getField();
    const moveCharacter = (from: number, to: number) => {
      if (input.fieldType === 'preset') {
        // 그림체·공용 설정 캐릭터의 order 값만 보관·복원(씬 편집 창 「기본 캐릭터 순서」와 같은 헬퍼) — 프로젝트 그림체만 기록
        if (isProjectPreset(appState.curSession, preset)) {
          editBaseCharacterOrder(appState.curSession, preset, shared, UNDO_TEXT.characterPromptOrder(owner), () =>
            reorderBaseCharacterPrompts(preset, shared, from, to),
          );
        } else {
          // 등록된 변형 씬 프리셋이면 캐릭터 배열 1항목(U5), 그 밖(초안·글로벌 사본)은 헬퍼가 그대로 실행만 한다
          editWorkflowFields(
            appState.curSession,
            holders,
            [['preset', input.field]],
            UNDO_TEXT.characterPromptOrder(owner),
            () => reorderBaseCharacterPrompts(preset, shared, from, to),
          );
        }
        return;
      }
      const next = [...getField()];
      if (
        from < 0 ||
        to < 0 ||
        from >= next.length ||
        to >= next.length ||
        from === to
      ) return;
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      setField(
        next.map((item: CharacterPrompt, index: number) => ({
          ...item,
          order: index,
        })),
        UNDO_TEXT.characterPromptOrder(owner),
      );
    };
    const reachedV5CharacterLimit =
      isV5ModelVersion(modelVersion) &&
      allChars.length >= 32;
    const setCharPosition = (charId: string, position: CharacterPosition) => {
      // preset(워크플로우) 캐릭터 프롬프트에서 찾기
      const inField = getField().find((c: CharacterPrompt) => c.id === charId);
      if (inField) {
        updateCharacter(charId, { position }, UNDO_TEXT.characterPromptPosition(owner), 'merge');
        return;
      }
      // shared(캐릭터 프리셋) 캐릭터 프롬프트에서 찾기
      // in-place 변형은 자동 저장 reaction이 추적하지 못하므로 배열을 재할당한다.
      const inShared = sharedCPs.find((c: CharacterPrompt) => c.id === charId);
      if (inShared) {
        setWorkflowField(
          appState.curSession,
          holders,
          'shared',
          'characterPrompts',
          (shared.characterPrompts || []).map((c: CharacterPrompt) =>
            c.id === charId ? { ...c, position } : c,
          ),
          { label: UNDO_TEXT.characterPromptPosition(owner) },
        );
      }
    };
    // 위치 지정 창의 누름~뗌 = 1항목(그림체·공용 설정 캐릭터 배열을 함께 보관 — 적용 프리셋 캐릭터도 옮길 수 있음)
    const positionSlideRef = useRef<{ commit: () => boolean } | null>(null);
    const beginPositionSlide = () => {
      positionSlideRef.current?.commit();
      positionSlideRef.current = beginWorkflowSlide(
        appState.curSession,
        holders,
        [
          [input.fieldType, input.field],
          ['shared', 'characterPrompts'],
        ],
        UNDO_TEXT.characterPromptPosition(owner),
      );
    };
    const endPositionSlide = () => {
      positionSlideRef.current?.commit();
      positionSlideRef.current = null;
    };

    const charColors = ['#38bdf8', '#f472b6', '#a78bfa', '#fb923c', '#4ade80', '#facc15', '#f87171', '#94a3b8'];

    return (
      <div className="w-full h-full overflow-hidden flex flex-col">
        {/* 즉시 반영 켬/끔 한 줄 — 글자 왼쪽·스위치 오른쪽 끝(2026-11-20 그룹 1-c, 줄 여백 그대로) */}
        <div className="flex-none mx-3 mt-3 flex items-center gap-2">
          <label htmlFor="useCoords" className="text-sm gray-label cursor-pointer">캐릭터 위치 지정 모드</label>
          <span className="ml-auto flex">
            <SettingSwitch
              id="useCoords"
              checked={preset.useCoords ?? false}
              onChange={(checked) => {
                setWorkflowField(appState.curSession, holders, 'preset', 'useCoords', checked, {
                  label: UNDO_TEXT.characterCoordsMode(owner),
                });
              }}
            />
          </span>
        </div>
        {preset.useCoords && allChars.length > 0 && (
          <div className="flex-none mx-3 mt-2">
            <button
              type="button"
              className="round-button back-sky h-8 text-sm"
              data-char-pos-open=""
              onClick={() => openPositionOverlay()}
            >
              위치 지정 창 열기
            </button>
          </div>
        )}
        {posOverlay && (
          <ModalOverlay isOpen onClose={closePositionOverlay} title="캐릭터 위치 지정" size="full">
            <CharacterPositionOverlay
              markers={allChars.map(
                (c: CharacterPrompt, i: number): PositionMarker => ({
                  id: c.id,
                  label: c.fromPreset ? `프리셋: ${c.fromPreset}` : typeof c.prompt === 'string' ? c.prompt : '',
                  color: charColors[i % charColors.length],
                  position: c.position ?? { x: 0.5, y: 0.5 },
                  enabled: c.enabled !== false,
                }),
              )}
              onMove={setCharPosition}
              onMoveStart={beginPositionSlide}
              onMoveEnd={endPositionSlide}
              onDone={closePositionOverlay}
              initialSelectedId={posOverlay.selectedId}
              backgroundPath={posOverlay.bg.path}
              fallbackAspect={posOverlay.bg.aspect}
              caption={posOverlay.bg.caption}
            />
          </ModalOverlay>
        )}
        <div className="flex-1 overflow-hidden">
          <div className="h-full overflow-auto px-3">
            {allChars.map((character: CharacterPrompt, i: number) => {
              const locked =
                input.fieldType === 'preset' &&
                sharedCPs.some((cp: CharacterPrompt) => cp.id === character.id);
              const delegate = (field: string) => !locked && input.fieldType === 'preset' &&
                (type === 'SDImageGen' ? isProjectPreset(appState.curSession, preset) : workFlowService.getDef(type)?.i2i) &&
                <PromptDelegateButton owner={preset} field={field} character={{ id: character.id, number: i + 1 }} />;
              return (
              <div
                key={character.id}
                className={`border rounded-md r-card mt-3 p-3 ${
                  locked
                    ? 'border-green-300 dark:border-green-600 bg-green-50 dark:bg-green-900/20'
                    : character.enabled === false
                      ? 'opacity-60 line-color'
                      : 'border-sky-500 bg-[var(--c-surface-2)]'
                }`}
              >
                <div data-release-row="" className="flex justify-between items-center mb-2">
                  {/* 2026-09-26 사용자 지적: 미동작 끌기 손잡이와 자리만 차지하던 「캐릭터 프롬프트」 글자 제거(순서는 ↑↓) */}
                  {/* 묶음 2(2026-11-10): 왼쪽은 줄 수 있게(min-w-0·이름 말줄임) — 오른쪽 해제 글자 판정은 최소 5rem 으로 센다(data-pb-flex). */}
                  <div data-pb-flex="" className="flex items-center gap-2 gray-label min-w-[5rem]">
                    <div className="flex-none w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold text-white" style={{ backgroundColor: charColors[i % charColors.length] }}>{i + 1}</div>
                    {locked ? (
                      <span className="flex min-w-0 items-center gap-1 text-green-700 dark:text-green-400">
                        <FaLock size={11} className="flex-none" />
                        <span className="min-w-0 truncate">프리셋: {character.fromPreset}</span>
                      </span>
                    ) : null}
                  </div>
                  <div className="flex items-center gap-1">
                    <Tooltip content="위로">
                      <button
                        type="button"
                        className="icon-button back-gray w-7 h-7"
                        disabled={i === 0}
                        onClick={() => moveCharacter(i, i - 1)}
                      >
                        <FaArrowUp size={14} />
                      </button>
                    </Tooltip>
                    <Tooltip content="아래로">
                      <button
                        type="button"
                        className="icon-button back-gray w-7 h-7"
                        disabled={i === allChars.length - 1}
                        onClick={() => moveCharacter(i, i + 1)}
                      >
                        <FaArrowDown size={14} />
                      </button>
                    </Tooltip>
                    {locked ? (
                      <PresetReleaseButton presetName={character.fromPreset!} />
                    ) : (
                      <>
                    <Tooltip content={character.enabled !== false ? '비활성화' : '활성화'}>
                    <button
                      className={`round-button h-8 px-4 ${character.enabled !== false ? 'back-sky' : 'back-gray'}`}
                      onClick={() => toggleCharacter(character.id)}
                    >
                      {character.enabled !== false ? <FaToggleOn className="mr-1" /> : <FaToggleOff className="mr-1" />}
                      {character.enabled !== false ? '활성화됨' : '비활성화됨'}
                    </button>
                    </Tooltip>
                    <Tooltip content="캐릭터 삭제">
                    <button
                      className="icon-button back-red"
                      onClick={() => removeCharacter(character.id)}
                    >
                      <FaTrash />
                    </button>
                    </Tooltip>
                      </>
                    )}
                  </div>
                </div>
                {locked ? (
                  <>
                    <div className="text-xs text-muted mb-0.5">캐릭터 프롬프트:</div>
                    <div className="text-xs text-body bg-[var(--c-surface)] p-1.5 rounded font-mono whitespace-pre-wrap break-all mb-1">
                      {character.prompt || '(비어 있음)'}
                    </div>
                    {character.uc && (
                      <>
                        <div className="text-xs text-muted mb-0.5">네거티브 프롬프트:</div>
                        <div className="text-xs text-body bg-[var(--c-surface)] p-1.5 rounded font-mono whitespace-pre-wrap break-all">
                          {character.uc}
                        </div>
                      </>
                    )}
                  </>
                ) : (
                  <>
                <div className="mb-2">
                  <PromptEditTextArea
                    value={character.prompt}
                    delegate={delegate('prompt')}
                    onChange={(value) =>
                      updateCharacter(character.id, { prompt: value })
                    }
                  />
                </div>
                {middlePromptMode && (
                  <>
                    <div className="flex justify-between items-center mb-2">
                      <div className="flex items-center gap-2 gray-label">
                        중간 프롬프트 (이 씬에만 적용됨)
                      </div>
                    </div>
                    <div className="mb-2">
                      <PromptEditTextArea
                        value={getCharacterMiddlePrompt!(i)}
                        onChange={(value) =>
                          onCharacterMiddlePromptChange!(i, value)
                        }
                      />
                    </div>
                  </>
                )}
                <div className="flex justify-between items-center mb-2">
                  <div className="flex items-center gap-2 gray-label">
                    네거티브 프롬프트
                  </div>
                </div>
                <div className="mb-2">
                  <PromptEditTextArea
                    value={character.uc}
                    delegate={delegate('uc')}
                    onChange={(value) =>
                      updateCharacter(character.id, { uc: value })
                    }
                  />
                </div>
                {preset.useCoords && (
                  // 위치 줄을 누르면 그 캐릭터가 선택된 상태로 위치 지정 창이 열린다(2026-09-26)
                  <button
                    type="button"
                    className="btn-link flex items-center gap-2 text-xs mt-1 relative touch-hit"
                    onClick={() => openPositionOverlay(character.id)}
                  >
                    <div className="w-3 h-3 rounded-full border" style={{ backgroundColor: charColors[i % charColors.length] }} />
                    위치: ({(character.position?.x ?? 0.5).toFixed(2)}, {(character.position?.y ?? 0.5).toFixed(2)}) · 위치 지정 창에서 조정
                  </button>
                )}
                  </>
                )}
              </div>
            )})}
          </div>
        </div>
        <div className="flex-none mt-auto pt-2 flex gap-2 items-center">
          <button
            className="round-button back-green h-8"
            onClick={addCharacter}
            disabled={reachedV5CharacterLimit}
            title={reachedV5CharacterLimit ? 'V5 최대 32개' : undefined}
          >
            캐릭터 추가{reachedV5CharacterLimit ? ' (최대 32개)' : ''}
          </button>
          <button
            className="round-button back-gray h-8 w-full"
            onClick={() => {
              setEditCharacters(undefined);
            }}
          >
            캐릭터 프롬프트 닫기
          </button>
        </div>
      </div>
    );
  },
);

export const CharacterButton = observer(({ input }: { input: WFIInlineInput }) => {
  const { editCharacters, setEditCharacters, preset, shared, meta } =
    useContext(WFElementContext)!;
  const iconRow = useContext(PresetIconRowContext);
  const iconRowLabel = useContext(PresetIconRowLabelContext);

  const getField = () => {
    if (input.fieldType === 'preset') return preset[input.field] || [];
    if (input.fieldType === 'shared') return shared[input.field] || [];
    return meta![input.field] || [];
  };

  const onClick = () => {
    setEditCharacters(input.field);
  };

  const field = getField();
  const enabledCount = field.filter((c: CharacterPrompt) => c.enabled !== false).length;
  const totalCount = field.length;
  const sharedCPs = shared?.characterPrompts || [];
  const hasPresetApplied = input.fieldType === 'preset' && sharedCPs.length > 0;
  const anyCharacters = field.length > 0 || hasPresetApplied;

  // 동반 슬롯 (L3-2): 이 호스트 행(hostKey = wfiElementKey, 인라인은 id ?? field)에
  // 붙일 portable 버튼 목록. 빈 배열이면 슬롯 없음 = 현행 렌더 100% 동일(회귀 기준).
  // hostKey 를 renderCompanionButtons/CompanionHostRow 에 넘겨 편집모드(PC) 드래그(E4)를 붙인다.
  const hostKey = wfiElementKey(input) ?? input.field;
  const companionIds = resolveCompanionButtons(hostKey, appState.companionSlotsView);
  const companions =
    companionIds.length > 0 ? renderCompanionButtons(companionIds, hostKey) : [];
  const hasCompanions = companions.length > 0;
  // 동반 버튼이 있으면 호스트는 flex-1 로 축소해 아이콘 버튼 자리를 내준다.
  const hostWidth = hasCompanions ? 'flex-1' : 'w-full';

  // 하단 아이콘 행(uiPresetIconRow) 안 — 아이콘+활성 수 압축 형태(색 의미는 넓은
  // 버튼과 동일: 프리셋 적용=green / 캐릭터 있음=sky / 없음=gray).
  if (iconRow) {
    return (
      <CompanionHostRow hostKey={hostKey}>
        <Tooltip content="캐릭터 프롬프트 열기">
          <button
            data-guide-target="character-prompt"
            data-pb-share=""
            className={`round-button ${hasPresetApplied ? 'back-green' : anyCharacters ? 'back-sky' : 'back-gray'} flex-1 min-w-0${stackedButtonClass(iconRowLabel)}`}
            onClick={onClick}
          >
            <span data-pb-top="" className="inline-flex items-center">
              <FaUserAlt size={14} className="inline-block" />
              {totalCount > 0 && (
                <span className="ml-1 text-xs">
                  {enabledCount}/{totalCount}
                </span>
              )}
            </span>
            <StackedLabel text={presetIconRowLabelOf(hostKey)} mode={iconRowLabel} />
          </button>
        </Tooltip>
        {companions}
      </CompanionHostRow>
    );
  }

  return (
    <CompanionHostRow hostKey={hostKey}>
      {editCharacters === undefined &&
        !anyCharacters &&
        (hasCompanions ? (
          <div className="w-full mt-2 md:mt-3 flex gap-1 items-stretch">
            <button
              data-guide-target="character-prompt"
              className={`round-button back-gray h-8 flex-1 flex`}
              onClick={onClick}
            >
              <div className="flex-1">
                <FaUserAlt className="inline mr-2" />
                캐릭터 프롬프트 열기
              </div>
            </button>
            {companions}
          </div>
        ) : (
          <button
            data-guide-target="character-prompt"
            className={`round-button back-gray h-8 w-full flex mt-2 md:mt-3`}
            onClick={onClick}
          >
            <div className="flex-1">
              <FaUserAlt className="inline mr-2" />
              캐릭터 프롬프트 열기
            </div>
          </button>
        ))}
      {editCharacters === undefined && anyCharacters && (
        <div
          className={`w-full mt-2 md:mt-3${hasCompanions ? ' flex gap-1 items-stretch' : ''}`}
        >
          <button
            data-guide-target="character-prompt"
            className={`round-button ${hasPresetApplied ? 'back-green' : 'back-sky'} h-8 ${hostWidth} flex items-center`}
            onClick={onClick}
          >
            <div className="flex items-center">
              <FaUserAlt className="mr-2" />
              <span>캐릭터 프롬프트 열기</span>
            </div>
            <div className="flex flex-wrap gap-1">
              {hasPresetApplied && (
                <span className="px-2 py-0.5 text-xs rounded-full bg-white/30">
                  프리셋 적용 중
                </span>
              )}
              {totalCount > 0 && (
                <span className="px-2 py-0.5 text-xs rounded-full bg-gray-100 text-green-800">
                  {enabledCount}/{totalCount} 활성화
                </span>
              )}
            </div>
          </button>
          {hasCompanions && companions}
        </div>
      )}
    </CompanionHostRow>
  );
});

const WFRInline = observer(({ element }: WFElementProps) => {
  const { editVibe, editCharacters, type, showGroup, showGroupOverlay, preset, shared, meta, modelVersion, fieldHeaderEnds } =
    useContext(WFElementContext)!;
  const { curGroup } = useContext(WFGroupContext)!;
  const input = element as WFIInlineInput;
  const field = workFlowService.getVarDef(type, input.fieldType, input.field)!;
  const getField = () => {
    if (input.fieldType === 'preset') {
      return preset[input.field];
    } else if (input.fieldType === 'shared') {
      return shared[input.field];
    } else {
      return meta![input.field];
    }
  };
  // 그림체·공용 설정 필드의 단일 지점(되돌리기 U3b 집약) — 샘플링 필드는 프로필 동기화까지 함께 바꾸고 함께 보관한다.
  // 등록된 변형 씬 프리셋(InPaintEditor)도 기록(U5 — 씬 손잡이로 따라감), 미등록 초안·씬 메타는 대입만(기록 범위 밖).
  // 렌더·마운트 중 보정은 이 함수를 거치지 않는다.
  const fieldLabel = () =>
    workflowFieldLabel(input.fieldType, input.label, { preset, shared, meta }, appState.curSession);
  const setField = (val: any, mode: WorkflowFieldMode = 'merge') => {
    setWorkflowField(appState.curSession, { preset, shared, meta }, input.fieldType, input.field, val, {
      label: fieldLabel(),
      mode,
      family: samplingFamilyForModel(modelVersion),
    });
  };
  // 슬라이더 — 누름~뗌 1항목(D12)
  const startSlide = () =>
    commitOnPointerRelease(
      beginWorkflowSlide(appState.curSession, { preset, shared, meta }, [[input.fieldType, input.field]], fieldLabel()),
    );
  // 오버레이 내부에서는 curGroup이 설정됨 — showGroupOverlay와 비교
  // 일반 인라인에서는 기존대로 showGroup과 비교
  const isInOverlay = curGroup !== undefined && curGroup === showGroupOverlay;
  if (!isInOverlay) {
    if (
      curGroup !== showGroup ||
      editVibe != undefined
    ) {
      return <></>;
    }
  }
  const key = `${type}_${preset.name}_${input.field}`;
  const isV5 = isV5ModelVersion(modelVersion);
  // V5 Medium(2026-11-06): 스텝·샘플러·CFG 리스케일은 고정값 표시+비활성(저장값은 그대로 — 다른 계열로 돌아가면 그 프로필),
  // 네거티브 칸('uc' — 사전 세팅·씬 전용·이지 모드 태그 밴 리스트)은 접힘 고정(foldLocked — 머리 줄로 열리지 않음)
  // + 머리 줄 아래 「쓰이지 않음」 안내(추가 보정). 값은 지우지 않고, 다른 계열로 돌아가면 기억된 접힘 상태로 그린다.
  const fixedSettings = naiFixedSettings(modelVersion);
  const v5mNegativeLocked = !!fixedSettings && input.field === 'uc';
  if (
    isV5 &&
    [
      'noiseSchedule',
      'varietyPlus',
      'legacyPromptConditioning',
      'deliberateEulerAncestralBug',
      'normalizeStrength',
    ].includes(input.field)
  ) {
    return <></>;
  }
  const delegatePrompt = () => {
    if (input.fieldType !== 'preset' || v5mNegativeLocked) return;
    if (type === 'SDImageGen' && isProjectPreset(appState.curSession, preset) &&
        ['frontPrompt', 'backPrompt', 'uc'].includes(input.field)) {
      return <PromptDelegateButton field={input.field} owner={preset} lockNegative={!!fixedSettings} />;
    }
    if (fieldHeaderEnds?.prompt && (input.field === 'prompt' || input.field === 'uc')) {
      return <PromptDelegateButton field={input.field} owner={preset} layout="single" lockNegative={!!fixedSettings} />;
    }
    if (input.field === 'uc' && ['SDI2I', 'SDInpaint', 'SDMirror'].includes(type)) {
      return <PromptDelegateButton field="uc" owner={preset} layout="sceneNegative" />;
    }
  };
  switch (field.type) {
    case 'prompt':
      return (
        <>
        <EditorField
          label={input.label}
          foldLocked={v5mNegativeLocked}
          full={input.flex === 'flex-1'}
          guideTarget={input.field === 'frontPrompt' ? 'preset-upper-prompt' : undefined}
          // 문법 안내는 첫 프롬프트(상위)에만 1회 — 문법은 전 프롬프트 공통
          help={input.field === 'frontPrompt' ? <PromptSyntaxHelpButton mobile={isMobile} /> : undefined}
          // 접기 (2026-07-18): 필드명 키로 워크플로우 공용 영속, 기본 펼침.
          // 접힌 채 내용이 있으면 배지로 표시해 보이지 않는 프롬프트를 방지.
          foldKey={input.flex === 'flex-1' ? input.field : undefined}
          foldedBadge={
            typeof getField() === 'string' && getField().trim()
              ? '작성됨'
              : undefined
          }
          // 호출부가 넘긴 머리 줄 오른쪽 끝 요소(단일 I2I·인페인트 「조합 모드 켜기」) — 없으면 그대로
          headerEnd={fieldHeaderEnds?.[input.field]?.() ?? undefined}
        >
          <PromptEditTextArea
            key={key}
            value={getField()}
            delegate={delegatePrompt()}
            disabled={false}
            onChange={(v: string) => setField(v, 'edit')}
          ></PromptEditTextArea>
        </EditorField>
        {v5mNegativeLocked && <V5MediumNegativeNotice under />}
        </>
      );
    case 'select':
      return (
        <InlineEditorField label={input.label}>
          <DropdownSelect
            key={key}
            selectedOption={getField()}
            disabled={false}
            menuPlacement={input.menuPlacement}
            options={field.options.map((x) => ({
              label: x.label,
              value: x.value,
            }))}
            onSelect={(opt) => {
              setField(opt.value);
            }}
          />
        </InlineEditorField>
      );
    case 'characterPrompts':
      return <CharacterButton input={input} key={key} />;
    case 'nullInt': {
      // 변형 씬 프리셋의 시드 줄(2026-11-03 이슈 #9) — 메인 시드 줄(shared)과 같은 렌더러. 투명 배경 줄은 메인 쪽에만,
      // 변형 쪽은 비었을 때 폴백 순서 안내(placeholder)만 더한다(메인 줄 표시 불변).
      const variantSeed = input.field === 'seed' && input.fieldType === 'preset';
      return (
        <>
          {input.field === 'seed' && !variantSeed && (
            <TransparentBackgroundMainRow modelVersion={modelVersion} />
          )}
          <InlineEditorField label={input.label}>
            <NullIntInput
              label={input.label}
              value={getField()}
              disabled={false}
              onChange={(val) => setField(val, 'edit')}
              placeholder={variantSeed ? SEED_INPUT_TEXT.placeholder : undefined}
              key={key}
            />
          </InlineEditorField>
        </>
      );
    }
    case 'vibeSet':
      return <VibeButton input={input} key={key} />;
    case 'characterReferences':
      return <CharacterReferenceButton input={input} key={key} />;
    case 'bool':
      return (
        // 즉시 반영 켬/끔 — field-row(라벨: 값) 줄 구조 그대로, 스위치는 줄 오른쪽 끝(2026-11-20 그룹 1-c)
        <InlineEditorField label={input.label}>
          <span className="ml-auto flex">
            <SettingSwitch
              key={key}
              ariaLabel={input.label}
              checked={getField()}
              onChange={(checked) => setField(checked)}
            />
          </span>
        </InlineEditorField>
      );
    case 'int': {
      const fixedInt =
        fixedSettings && input.field === 'steps'
          ? { value: fixedSettings.steps, note: V5_MEDIUM_TEXT.fixedField(String(fixedSettings.steps)) }
          : fixedSettings && input.field === 'cfgRescale'
            ? { value: 0, note: V5_MEDIUM_TEXT.cfgRescaleUnsupported }
            : undefined;
      return (
        <>
          <IntSliderInput
            label={input.label}
            value={fixedInt ? fixedInt.value : getField()}
            onChange={(v) => setField(v)}
            onSlideStart={fixedInt ? undefined : startSlide}
            disabled={!!fixedInt}
            min={field.min}
            max={field.max}
            step={field.step}
            key={key}
          />
          {fixedInt && (
            <div className="text-xs text-sub" data-v5m-fixed={input.field}>
              {fixedInt.note}
            </div>
          )}
        </>
      );
    }
    case 'sampling':
      return (
        <InlineEditorField label={input.label}>
          <DropdownSelect
            key={key}
            selectedOption={fixedSettings ? fixedSettings.sampler : getField()}
            disabled={!!fixedSettings}
            menuPlacement="auto"
            options={(isV5 ? V5_SAMPLERS : Object.values(Sampling)).map((x) => ({
              label: x,
              value: x,
            }))}
            onSelect={(opt) => {
              setField(opt.value);
            }}
          />
        </InlineEditorField>
      );
    case 'noiseSchedule':
      return (
        <InlineEditorField label={input.label}>
          <DropdownSelect
            key={key}
            selectedOption={getField()}
            disabled={false}
            menuPlacement="auto"
            options={Object.values(NoiseSchedule).map((x) => ({
              label: x,
              value: x,
            }))}
            onSelect={(opt) => {
              setField(opt.value);
            }}
          />
        </InlineEditorField>
      );
    case 'image':
      return <ImageSelect input={input} key={key} />;
  }
  return <InlineEditorField label={input.label}>asdf</InlineEditorField>;
});

interface ImplProps {
  type: string;
  shared: any;
  preset: any;
  meta?: any;
  middlePromptMode: boolean;
  element: WFIElement;
  // 루트 스택 슬롯 키 계약(L1-3): innerEditor 렌더면 true → `${type}@inner`.
  // 미지정(false) = 일반 editor. 순서 오버라이드 슬롯 구분에만 쓰인다.
  inner?: boolean;
  // PC 메인 화면 왼쪽 패널만 true(2026-11-23) — 펼친 프롬프트 칸 사이 높이 비율 손잡이. 같은 PreSetEditor 를 쓰는
  // 씬 편집 창(general)·모바일 편집 창은 넘기지 않는다(종전 그대로). 모바일은 넘겨도 꺼진다.
  promptResize?: boolean;
  getMiddlePrompt?: () => string;
  onMiddlePromptChange?: (txt: string) => void;
  getCharacterMiddlePrompt?: (index: number) => string;
  onCharacterMiddlePromptChange?: (index: number, txt: string) => void;
  onImageUploaded?: (field: string, base64: string) => void | Promise<void>;
  customSlots?: Record<string, (() => React.ReactNode) | undefined>;
  fieldHeaderEnds?: Record<string, (() => React.ReactNode) | undefined>;
}

export const PreSetEditorImpl = observer(
  ({
    type,
    shared,
    preset,
    element,
    meta,
    middlePromptMode,
    inner,
    promptResize,
    getMiddlePrompt,
    onMiddlePromptChange,
    getCharacterMiddlePrompt,
    onCharacterMiddlePromptChange,
    onImageUploaded,
    customSlots,
    fieldHeaderEnds,
  }: ImplProps) => {
    // 칸 높이 비율 저장소 — 메인 패널(일반 editor·PC)에서만 만든다. null 이면 공급자 없음 = 종전 렌더.
    const [promptResizeStore] = useState(() =>
      promptResize && !inner && !isMobile ? new PromptBoxResizeStore() : null,
    );
    const [editVibe, setEditVibe] = useState<WFIInlineInput | undefined>(
      undefined,
    );
    const [editCharacterReference, setEditCharacterReference] = useState<WFIInlineInput | undefined>(
      undefined,
    );
    const [editCharacters, setEditCharacters] = useState<string | undefined>(
      undefined,
    );
    // 위치 안내 시작 시에만 기본 패널로 복귀한다. 안내 중 사용자가 여는 창은 유지한다.
    const locating = guideInteractiveState.mode === 'locate';
    useEffect(() => {
      if (!locating || inner) return;
      setEditCharacters(undefined);
      setEditCharacterReference(undefined);
      setEditVibe(undefined);
    }, [locating, inner]);

    const [showGroup, setShowGroup] = useState<string | undefined>(undefined);
    const [showGroupOverlay, setShowGroupOverlay] = useState<string | undefined>(undefined);
    const [modelVersion, setModelVersion] = useState<ModelVersion>(ModelVersion.V4_5);

    useEffect(() => {
      const loadModel = async () => {
        const config = await backend.getConfig();
        const next = normalizeModelVersion(config.modelVersion);
        const family = samplingFamilyForModel(next);
        if (family) activatePresetSamplingFamily(preset, family);
        setModelVersion(next);
      };
      void loadModel();
      sessionService.addEventListener('config-changed', loadModel);
      return () => sessionService.removeEventListener('config-changed', loadModel);
    }, [preset]);

    // element 트리에서 group 요소 찾기
    const findGroupElement = (el: WFIElement): WFIGroup | undefined => {
      if (el.type === 'group') return el as WFIGroup;
      if (el.type === 'stack') {
        for (const child of (el as WFIStack).inputs) {
          const found = findGroupElement(child);
          if (found) return found;
        }
      }
      return undefined;
    };
    const groupElement = findGroupElement(element);

    useEffect(() => {
      setShowGroup(undefined);
      setShowGroupOverlay(undefined);
    }, [type]);

    // 단축키에서 샘플링/모델 설정 열기 이벤트 수신
    useEffect(() => {
      const handler = (e: Event) => {
        const action = (e as CustomEvent).detail?.action;
        if (action === 'open-sampling-settings' && groupElement) {
          setShowGroupOverlay('샘플링/모델 설정');
        }
      };
      window.addEventListener('shortcut-action', handler);
      return () => window.removeEventListener('shortcut-action', handler);
    }, [groupElement]);

    // 루트 스택 최상위 요소 순서 오버라이드 적용(L1-3, 읽기 배선).
    //   재배열 대상은 이 "루트 스택"의 최상위 요소뿐 — 중첩 스택/그룹 내부는 손대지 않는다.
    //   오버라이드 없음(현재 모든 사용자)이면 resolveStackInputs 가 원본 inputs 동일 참조를
    //   돌려주므로 rootElement === element 가 되어 현행 렌더 결과 100% 동일(회귀 기준).
    //   appState.uiPresetLayout 읽기는 observer 컴포넌트라 MobX 로 즉시 반응한다.
    let rootElement: WFIElement = element;
    let rootSlotKey: string | undefined;
    if (element.type === 'stack') {
      const stk = element as WFIStack;
      rootSlotKey = presetLayoutSlotKey(type, !!inner);
      const ordered = resolveStackInputs(stk, appState.uiPresetLayout[rootSlotKey]);
      if (ordered !== stk.inputs) {
        rootElement = { ...stk, inputs: ordered };
      }
    }

    return (
      <StackGrow>
        <WFElementContext.Provider
          value={{
            preset: preset,
            shared: shared,
            meta: meta,
            showGroup: showGroup,
            editVibe: editVibe,
            setEditVibe: setEditVibe,
            editCharacterReference: editCharacterReference,
            setEditCharacterReference: setEditCharacterReference,
            editCharacters: editCharacters,
            setEditCharacters: setEditCharacters,
            setShowGroup: setShowGroup,
            showGroupOverlay: showGroupOverlay,
            setShowGroupOverlay: setShowGroupOverlay,
            groupElement: groupElement,
            type: type,
            middlePromptMode,
            modelVersion,
            getMiddlePrompt,
            onMiddlePromptChange,
            getCharacterMiddlePrompt,
            onCharacterMiddlePromptChange,
            onImageUploaded,
            customSlots,
            fieldHeaderEnds,
          }}
        >
          <WFGroupContext.Provider value={{}}>
            <VibeEditor disabled={false} />
            <CharacterReferenceEditor disabled={false} />
            {editCharacters && (
              <CharacterPromptEditor
                input={
                  {
                    type: 'inline',
                    label: 'Characters',
                    field: editCharacters,
                    fieldType:
                      shared?.type === 'SDImageGenEasy' ? 'shared' : 'preset',
                    flex: 'flex-none',
                  } as WFIInlineInput
                }
              />
            )}
            {!editVibe && !editCharacters && !editCharacterReference && (
              // 칸 높이 비율 공급자는 본문(루트 스택)에만 — 샘플링 설정 창 등 다른 자리로 번지지 않게
              <PromptBoxResizeContext.Provider value={promptResizeStore}>
                <PresetRootRender
                  element={rootElement}
                  slotKey={rootSlotKey}
                  // 하단 아이콘 행은 프리셋 패널(general)만 — inner(씬 에디터 등 내장
                  // 편집기)는 오버레이 문맥이라 현행 세로 버튼 유지.
                  iconRow={!inner && appState.uiPresetIconRow}
                  // 새 씬 해상도 행도 프리셋 패널(general)만 — inner 는 개별 씬 편집
                  // 문맥이라 새 씬 기본값 컨트롤이 어울리지 않는다.
                  belowBody={!inner ? <NewSceneResolutionRow /> : undefined}
                />
              </PromptBoxResizeContext.Provider>
            )}
          </WFGroupContext.Provider>
          {/* 샘플링/모델 설정 오버레이 */}
          <ModalOverlay
            isOpen={!!showGroupOverlay && !!groupElement}
            onClose={() => setShowGroupOverlay(undefined)}
            title={showGroupOverlay || ''}
            size="m"
          >
            {showGroupOverlay && groupElement && (
              <WFGroupContext.Provider value={{ curGroup: showGroupOverlay }}>
                {groupElement.inputs.map((x, i) => (
                  <WFRenderElement key={i} element={x} />
                ))}
                <GlobalModelSettings />
              </WFGroupContext.Provider>
            )}
          </ModalOverlay>
        </WFElementContext.Provider>
      </StackGrow>
    );
  },
);

interface InnerProps {
  type: string;
  shared: any;
  preset: any;
  meta?: any;
  element: WFIElement;
  middlePromptMode: boolean;
  nopad?: boolean;
  getMiddlePrompt?: () => string;
  onMiddlePromptChange?: (txt: string) => void;
  getCharacterMiddlePrompt?: (index: number) => string;
  onCharacterMiddlePromptChange?: (index: number, txt: string) => void;
  /** 이미지 입력칸에 파일을 올린 뒤(저장 완료 후) 호출 — 필드명과 base64. */
  onImageUploaded?: (field: string, base64: string) => void | Promise<void>;
  /** `wfiCustomSlot` 칸의 렌더 함수(id → 함수) — 조합 계열 변형 씬 편집 창(SPEC §7-4). */
  customSlots?: Record<string, (() => React.ReactNode) | undefined>;
  /** 프롬프트 칸 머리 줄 오른쪽 끝(필드명 → 렌더 함수) — 단일 I2I·인페인트 「조합 모드 켜기」(SPEC §7-4). */
  fieldHeaderEnds?: Record<string, (() => React.ReactNode) | undefined>;
}

interface UnionProps {
  general: boolean;
  type?: string;
  shared?: any;
  meta?: any;
  preset?: any;
  middlePromptMode: boolean;
  getMiddlePrompt?: () => string;
  onMiddlePromptChange?: (txt: string) => void;
  getCharacterMiddlePrompt?: (index: number) => string;
  onCharacterMiddlePromptChange?: (index: number, txt: string) => void;
}

export const InnerPreSetEditor = observer(
  ({
    type,
    shared,
    preset,
    meta,
    element,
    middlePromptMode,
    getMiddlePrompt,
    onMiddlePromptChange,
    getCharacterMiddlePrompt,
    onCharacterMiddlePromptChange,
    nopad,
    onImageUploaded,
    customSlots,
    fieldHeaderEnds,
  }: InnerProps) => {
    return (
      <VerticalStack className={nopad ? '' : 'p-2 md:p-3'}>
        <PreSetEditorImpl
          type={type}
          shared={shared}
          preset={preset}
          meta={meta}
          element={element}
          inner={true}
          middlePromptMode={middlePromptMode}
          getMiddlePrompt={getMiddlePrompt}
          onMiddlePromptChange={onMiddlePromptChange}
          getCharacterMiddlePrompt={getCharacterMiddlePrompt}
          onCharacterMiddlePromptChange={onCharacterMiddlePromptChange}
          onImageUploaded={onImageUploaded}
          customSlots={customSlots}
          fieldHeaderEnds={fieldHeaderEnds}
        />
      </VerticalStack>
    );
  },
);

interface Props {
  meta?: any;
  middlePromptMode: boolean;
  // PC 메인 화면 왼쪽 패널(App)만 true — 프롬프트 칸 사이 높이 비율 손잡이(2026-11-23). 씬 편집 창·모바일 편집 창은 넘기지 않는다.
  promptResize?: boolean;
  getMiddlePrompt?: () => string;
  onMiddlePromptChange?: (txt: string) => void;
  getCharacterMiddlePrompt?: (index: number) => string;
  onCharacterMiddlePromptChange?: (index: number, txt: string) => void;
}

// 사전세팅선택 행 "위"의 독립 동반 행(② A, hostKey 'preset-top') — 프리셋 패널(general)
// 최상단. 다른 호스트와 달리 자체 콘텐츠(호스트 버튼)가 없어, 배정이 없으면 평상시엔
// 행 자체를 렌더하지 않는다(현행 무변화). PC 편집모드에선 빈 상태도 드롭 안내와 함께
// 노출해 드래그 배정 타깃을 제공한다.
const PresetTopCompanionRow = observer(() => {
  const ids = resolveCompanionButtons('preset-top', appState.companionSlotsView);
  // 모던 행 스타일(② A 실기 피드백 3·2차 1 + 재검증 2026-07-18): 무배경
  // icon-button('project' 적응)을 탭 세그먼트(tab-seg)풍 알약 컨테이너로 묶어
  // 중앙 배치 — 낱개로 떠 있으면 어색하다는 피드백, 탭 헤더와 같은 그룹 문법 사용.
  const companions =
    ids.length > 0 ? renderCompanionButtons(ids, 'preset-top', 'project') : [];
  const editing = appState.editMode && !isMobile;
  if (companions.length === 0 && !editing) return <></>;
  return (
    <StackFixed className="md:mt-3">
      <CompanionHostRow hostKey="preset-top">
        <div className="field-row flex items-center justify-center min-h-[2rem]">
          {companions.length === 0 && editing ? (
            <span className="text-xs text-faint">
              여기로 전역 버튼을 끌어다 놓을 수 있습니다
            </span>
          ) : (
            <div className="flex items-center gap-1.5 rounded-full bg-[var(--c-input-bg)] px-2.5 py-1">
              {companions}
            </div>
          )}
        </div>
      </CompanionHostRow>
    </StackFixed>
  );
});

const PreSetEditor = observer(
  ({
    middlePromptMode,
    getMiddlePrompt,
    onMiddlePromptChange,
    getCharacterMiddlePrompt,
    onCharacterMiddlePromptChange,
    meta,
    promptResize,
  }: Props) => {
    const [_, rerender] = useState<{}>({});
    const curSession = appState.curSession!;
    // 레거시 작업모드(W3): 기본(OFF)에선 작업모드를 SDImageGen 하나로 고정.
    // 세션 데이터는 비파괴 — 이지모드/수정 프리셋은 보존되고 포인터만 바뀐다.
    const legacyWf = appState.legacyWorkflowMode;
    const workflowType = curSession.selectedWorkflow?.workflowType;
    const shared = curSession.presetShareds?.get(workflowType!);
    const presets = curSession.presets?.get(workflowType!);
    if (!workflowType) {
      curSession.selectedWorkflow = {
        workflowType: legacyWf
          ? workFlowService.generalFlows[0].getType()
          : 'SDImageGen',
      };
      rerender({});
    } else if (!legacyWf && workflowType !== 'SDImageGen') {
      curSession.selectedWorkflow = { workflowType: 'SDImageGen' };
      rerender({});
    } else {
      if (!presets) {
        const preset = workFlowService.buildPreset(workflowType);
        preset.name = 'default';
        curSession.presets.set(workflowType, [preset]);
        rerender({});
      } else if (!shared) {
        curSession.presetShareds.set(
          workflowType,
          workFlowService.buildShared(workflowType),
        );
        rerender({});
      } else if (
        !curSession.selectedWorkflow!.presetName ||
        !presets.find((x) => x.name === curSession.selectedWorkflow!.presetName)
      ) {
        if (presets.length === 0) {
          const preset = workFlowService.buildPreset(workflowType);
          preset.name = 'default';
          curSession.presets.set(workflowType, [preset]);
          curSession.selectedWorkflow!.presetName = 'default';
        } else {
          curSession.selectedWorkflow!.presetName = presets[0].name;
        }
        rerender({});
      }
    }
    return (
      workflowType &&
      shared &&
      curSession.selectedWorkflow!.presetName && (
        // PC 위 여백(2026-11-19 PC 마감): 패널 위 안쪽 여백을 0 으로 두고 맨 위 행의 위 여백(12px)만 남긴다 — 종전 12+12=24px.
        // 맨 위에 올 수 있는 행(사전세팅선택·그 위 동반 행·레거시 작업모드)은 모두 md:mt-3 을 가진다.
        <VerticalStack className="p-2 md:p-3 md:pt-0">
          {/* 사전세팅선택 위 동반 행(② A) — 배정 없으면 평상시 미렌더(현행 무변화) */}
          <PresetTopCompanionRow />
          {/* 작업모드 선택 — 레거시 작업모드에서만 노출(기본은 SDImageGen 고정, 행 제거로 공간 확보) */}
          {legacyWf && (
            <StackFixed className="field-row flex gap-2 items-center md:mt-3">
              <span className={'flex-none gray-label'}>작업모드: </span>
              <DropdownSelect
                selectedOption={workflowType}
                menuPlacement="bottom"
                options={workFlowService.generalFlows.map((x) => ({
                  value: x.getType(),
                  label: x.getTitle(),
                }))}
                onSelect={(opt) => {
                  selectWorkflowRecorded(curSession, { workflowType: opt.value }, UNDO_TEXT.workflowMode);
                }}
              />
            </StackFixed>
          )}
          <PreSetEditorImpl
            type={workflowType}
            shared={shared}
            meta={meta}
            preset={
              presets!.find(
                (x) => x.name === curSession.selectedWorkflow!.presetName,
              )!
            }
            middlePromptMode={middlePromptMode}
            promptResize={promptResize}
            element={workFlowService.getGeneralEditor(workflowType)}
            getMiddlePrompt={getMiddlePrompt}
            onMiddlePromptChange={onMiddlePromptChange}
            getCharacterMiddlePrompt={getCharacterMiddlePrompt}
            onCharacterMiddlePromptChange={onCharacterMiddlePromptChange}
          />
        </VerticalStack>
      )
    );
  },
);

export const UnionPreSetEditor = observer(
  ({
    general,
    type,
    shared,
    meta,
    preset,
    middlePromptMode,
    getMiddlePrompt,
    onMiddlePromptChange,
    getCharacterMiddlePrompt,
    onCharacterMiddlePromptChange,
  }: UnionProps) => {
    return general ? (
      <PreSetEditor
        meta={meta}
        middlePromptMode={middlePromptMode}
        getMiddlePrompt={getMiddlePrompt}
        onMiddlePromptChange={onMiddlePromptChange}
        getCharacterMiddlePrompt={getCharacterMiddlePrompt}
        onCharacterMiddlePromptChange={onCharacterMiddlePromptChange}
      />
    ) : (
      <InnerPreSetEditor
        meta={meta}
        type={type!}
        shared={shared!}
        preset={preset!}
        element={workFlowService.getInnerEditor(type!)}
        middlePromptMode={middlePromptMode}
        getMiddlePrompt={getMiddlePrompt}
        onMiddlePromptChange={onMiddlePromptChange}
        getCharacterMiddlePrompt={getCharacterMiddlePrompt}
        onCharacterMiddlePromptChange={onCharacterMiddlePromptChange}
      />
    );
  },
);

export default PreSetEditor;
