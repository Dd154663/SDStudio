import { useContext, useEffect, useRef, useState } from 'react';
import Tooltip from './Tooltip';
import BrushTool, {
  BrushToolRef,
  base64ToDataUri,
  getImageDimensions,
} from './BrushTool';
import { DropdownSelect, TabComponent } from './UtilComponents';
import { Resolution, resolutionMap } from '../backends/imageGen';
import {
  FaArrowLeft,
  FaArrowsAlt,
  FaPlay,
  FaStop,
  FaUndo,
  FaImages,
  FaPuzzlePiece,
} from 'react-icons/fa';
import { ActionIcon } from './ActionIcon';
import { TransformWrapper, TransformComponent } from 'react-zoom-pan-pinch';
import {
  isMobile,
  imageService,
  workFlowService,
  taskQueueService,
  sessionService,
} from '../models';
import { dataUriToBase64 } from '../models/ImageService';
import { InpaintScene, PromptPiece, Scene } from '../models/types';
import { COMBO_EDITOR_TEXT, COMBO_EMPTY_TEXT, variantComboMode } from '../models/comboMode';
import { canChooseComboMode, turnOnComboMode } from '../models/comboSource';
import {
  combinationMiddlePrompt,
  enumerateCombinations,
} from '../models/PromptService';
import { extractPromptDataFromBase64 } from '../models/util';
import { appState } from '../models/AppService';
import {
  checkInpaintSceneRename,
  DELETE_RESULT_TEXT,
  deleteConfirmText,
  runTrashDelete,
} from '../models/deleteFlowRules';
import { SCENE_RETENTION_DAYS } from '../models/TrashService';
import { promptCustomResolution } from '../models/customResolutionPrompt';
import { renameInpaintScene } from '../models/SessionService';
import { recordSceneRename } from '../models/sceneStructureUndo';
import { beginSceneDelete } from '../models/deleteUndo';
import { editSceneFields } from '../models/sceneFieldUndo';
import { registerEditingScene } from '../models/sceneEditingRegistry';
import { UNDO_TEXT } from '../models/undoService';
import { commitOnPointerRelease, setWorkflowField, workflowFieldLabel } from '../models/presetUndo';
import {
  beginVariantSlide,
  captureVariantFields,
  editVariantFields,
  MIRROR_CANVAS_KEYS,
  setVariantPresetField,
  touchVariantEdit,
  VARIANT_FOCUS_RECT_KEYS,
  VARIANT_RESOLUTION_KEYS,
} from '../models/variantSceneUndo';
import { sceneInSession } from '../models/sceneStructureUndo';
import { currentImageMatches } from '../models/variantImageSame';
import { mirrorCanvasMemoHit, MirrorCanvasMemo, planMirrorCanvasWrite } from '../models/mirrorCanvasRefresh';
import { observer } from 'mobx-react-lite';
import { InnerPreSetEditor } from './PreSetEdtior';
import { ComboPromptEditor } from './ComboPromptEditor';
import { reaction, runInAction } from 'mobx';
import { FloatView } from './FloatView';
import { TaskProgressBar } from './TaskQueueControl';
import {
  lowerResolution,
  queueI2IWorkflow,
  queueMirrorWorkflow,
} from '../models/TaskQueueService';
import {
  applyImageResolution,
  IMAGE_RESOLUTION_TEXT,
  ImageResolution,
  imageResolutionMismatch,
  paidResolutionNotice,
  resolutionFromImage,
  workflowUsesImageResolution,
} from '../models/inpaintResolution';
import {
  prepareMirrorCanvas,
  SDI2IComboUI,
  SDInpaintComboUI,
} from '../models/workflows/SDWorkFlow';
import { SlotEditor } from './SceneEditor';
import { variantFirstSlots } from '../models/comboSlotOps';
import { variantCharacterContext } from '../models/sceneCharacterPrompts';
import { v4 as uuidv4 } from 'uuid';
import FocusAreaOverlay from './FocusAreaOverlay';
import {
  FOCUS_CONTEXT_MAX,
  FOCUS_CONTEXT_MIN,
  FOCUS_GRID,
  normalizeFocusContext,
} from '../models/focusedInpaint';
import {
  FOCUS_EDITOR_TEXT,
  FocusDragResult,
  focusRectPresetPatch,
  focusRequestLabel,
  inpaintPointerTarget,
  presetFocusRect,
  presetSupportsFocus,
  reconcileFocusRect,
} from '../models/focusedInpaintEditor';
import {
  maskSaveDecision,
  maskSaveTargetAlive,
  trackPendingMaskSave,
  waitPendingMaskSave,
} from '../models/inpaintMaskSave';

interface Props {
  editingScene: InpaintScene;
  onConfirm: () => void;
  onDelete: () => void;
}

let brushSizeSaved = 10;

const InPaintEditor = observer(
  ({ editingScene, onConfirm, onDelete }: Props) => {
    const [_, rerender] = useState({});
    const editingSceneRef = useRef(editingScene);
    editingSceneRef.current = editingScene;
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
    // 편집 창에 열린 씬 등록(AI 에이전트가 이 씬을 고치지 않게 — sceneEditingRegistry). 미등록 초안은 이름이 세션에 없어 걸리지 않는다.
    useEffect(() => registerEditingScene(editingScene), [editingScene]);
    const { curSession } = appState;
    // 해상도 3필드 = 한 번의 선택 1항목(U2b) — 세션에 등록된 변형 씬일 때만 기록(새 씬 초안은 기록 없음)
    const editResolution = (mutate: () => void) =>
      editSceneFields(
        appState.curSession,
        editingScene,
        ['resolution', 'resolutionWidth', 'resolutionHeight'],
        UNDO_TEXT.sceneResolution(editingScene.name),
        mutate,
      );
    const resolutionOptions = Object.entries(resolutionMap)
      .map(([key, value]) => {
        const resolVal =
          (editingScene.resolutionWidth ?? '') +
          'x' +
          (editingScene.resolutionHeight ?? '');
        if (key === 'custom')
          return { label: '커스텀 (' + resolVal + ')', value: key };
        return { label: `${value.width}x${value.height}`, value: key };
      })
      .filter((x) => !x.value.startsWith('small'));

    const [image, setImage] = useState('');
    const [width, setWidth] = useState(0);
    const [height, setHeight] = useState(0);
    // 크기를 잰 이미지(같은 이미지일 때만 해상도 불일치 안내 — 씬 전환 직후 옛 크기로 판단하지 않게)
    const [loadedDims, setLoadedDims] = useState<
      { image: string; width: number; height: number } | undefined
    >(undefined);
    const [mask, setMask] = useState<string | undefined>(undefined);
    // 마스크 저장(묶음 2 「덮기 전 보관」 조각 3, models/inpaintMaskSave): 제자리에 덮지 않고 새 파일 + 경로(preset.mask) 기록.
    // 변경 표시 = 저장하지 않은 마스크(붓질 끝·붓 되돌리기·「마스크 초기화」가 채움, 언마운트 때는 브러시 ref 가 없어 이것을 씀)
    const cachedMaskRef = useRef<string | null>(null);
    // 이 편집기가 마지막으로 저장한 마스크 — 그렸다가 붓 되돌리기로 원위치하면 다시 저장하지 않는다
    const lastSavedMaskRef = useRef<string | null>(null);
    // 자기 저장이 대입한 경로 — 대입 직전에 적고 preset.mask 반응이 한 번 맞으면 비운다(한 번 쓰고 비움: 값만 비교하면
    // 「저장 B → 되돌리기 A → 다시 실행 B」의 B 를 자기 저장으로 잘못 무시한다)
    const selfMaskPathRef = useRef<string | null>(null);
    // 밖의 변화(앱 되돌리기 등)로 마스크를 다시 읽을 때 올리는 번호 — 같은 내용이어도 캔버스를 다시 그린다(maskCanvasSync)
    const [maskReload, setMaskReload] = useState(0);
    // 저장이 끝난 뒤 경로를 대입해도 되는가 — 프로젝트 인스턴스가 메모리에 남아 있고 시작 때 등록된 씬이면 아직 그 안에 있음
    const maskTargetAlive = (session: NonNullable<typeof curSession>, scene: InpaintScene, wasLive: boolean) =>
      maskSaveTargetAlive({
        loaded: sessionService.getLoaded(session.name),
        session,
        wasLive,
        inSession: sceneInSession(session, scene),
      });
    // 이 편집기가 마지막으로 만든 미러 캔버스의 재료·결과 — 같으면 다음 갱신을 건너뛴다(mirrorCanvasRefresh)
    const mirrorMemoRef = useRef<MirrorCanvasMemo | null>(null);
    const [brushSize, setBrushSize] = useState(brushSizeSaved);
    const [eraserMode, setEraserMode] = useState(false);
    const [brushing, setBrushing] = useState(true);
    // Focused 영역 도구(2026-10-04 S2) — 브러시 모드의 하위 도구(지우개처럼). 이동 모드로 바꾸면 쉬고 돌아오면 다시 영역.
    const [focusTool, setFocusTool] = useState(false);
    const [open, setOpen] = useState(false);
    // PC 조합 탭(0=프롬프트 에디터, 1=조합 에디터) — 조합 에디터면 이미지 패널을 숨겨 왼쪽을 넓힌다(모바일 FloatView 무관)
    const [pcComboTab, setPcComboTab] = useState(0);
    const def =workFlowService.getDef(editingScene.workflowType)!;
    const isMirror = editingScene.workflowType === 'SDMirror';
    // 미러 프리셋에는 focus 키가 없다(영역 버튼·오버레이 숨김).
    const supportsFocus = !!def?.hasMask && !isMirror && presetSupportsFocus(editingScene.preset);
    const pointerTarget = inpaintPointerTarget({
      hasMask: !!def?.hasMask,
      brushing,
      focusTool: supportsFocus && focusTool,
    });
    const focusRect = supportsFocus ? presetFocusRect(editingScene.preset) : null;
    const focusEnabled = supportsFocus && editingScene.preset.focusEnabled === true;
    const focusContext = normalizeFocusContext(editingScene.preset.focusContext);
    // 사각형·켜짐 값은 프리셋에 바로 쓴다(다른 프리셋 토글과 같은 경로 — 씬 toJSON reaction → 저장 큐).
    // 사용자 동작(영역 드래그·켜기/끄기·맥락 슬라이더)만 되돌리기 기록(U5) — 이미지 크기 맞춤 보정(아래 [image] 효과)은 기록 안 함.
    const applyFocusRect = (rect: Parameters<typeof focusRectPresetPatch>[0]) => {
      editVariantFields(
        appState.curSession,
        editingScene,
        { preset: VARIANT_FOCUS_RECT_KEYS },
        UNDO_TEXT.variantFocusRect(editingScene.name),
        () => {
          runInAction(() => {
            Object.assign(editingScene.preset, focusRectPresetPatch(rect));
          });
        },
      );
    };
    const commitFocusDrag = (result: FocusDragResult) => {
      if (result.kind === 'set') applyFocusRect(result.rect);
      else if (result.kind === 'clear') applyFocusRect(null);
    };
    const setFocusEnabled = (on: boolean) =>
      setVariantPresetField(
        appState.curSession,
        editingScene,
        'focusEnabled',
        on,
        on ? UNDO_TEXT.variantFocusOn(editingScene.name) : UNDO_TEXT.variantFocusOff(editingScene.name),
      );
    const selectFocusTool = () => {
      if (focusTool && brushing) {
        // 켜진 영역 도구를 다시 누르면 Focused 끄기(사각형 값은 보존 — 다시 켜면 복원).
        setFocusTool(false);
        setFocusEnabled(false);
        return;
      }
      setFocusTool(true);
      setBrushing(true);
      setFocusEnabled(true);
    };
    // 맥락 여백 슬라이더 — 누름~뗌 1항목(D12), 키보드 조작은 1초 병합
    const startFocusContextSlide = () =>
      commitOnPointerRelease(
        beginVariantSlide(
          appState.curSession,
          editingScene,
          'focusContext',
          UNDO_TEXT.variantFocusContext(editingScene.name),
        ),
      );
    // 조합 에디터 탭(2026-10-04 B4, SPEC §7-4) — 미러('shared') 또는 조합 모드 I2I·인페인트('shared'·'snapshot', 인페인트는 P1).
    // 'shared' 는 상위/하위/전역 네거티브 칸이 현재 사전 세팅에 바로 쓰고(실시간 공유), 'snapshot' 은 씬 프리셋의 고정값.
    // 칸 배치(단일 계열 순서·상위/하위 레거시 전용·전역 네거티브 접힘+「사용」)는 ComboPromptEditor(2026-11-03).
    const comboMode = variantComboMode(editingScene);
    // 조합 모드를 끌 수 있는 씬(I2I·인페인트) — 미러는 항상 조합이라 끄기·모드 표시 없음
    const isComboOptional = !isMirror && !!comboMode;
    const globalPreset = comboMode === 'shared' && curSession?.selectedWorkflow
      ? curSession.getCommonSetup(curSession.selectedWorkflow)[1]
      : null;
    const showComboTabs = comboMode === 'snapshot' || (comboMode === 'shared' && !!globalPreset);
    // 조합 탭이 사라졌다 다시 생기면 TabComponent 는 0번 탭으로 새로 시작한다 — 상태도 맞춘다
    useEffect(() => {
      if (!showComboTabs) setPcComboTab(0);
    }, [showComboTabs]);
    // PC 조합 에디터 탭: 이미지 패널을 hidden(display:none)으로 숨긴다 — 언마운트하지 않아 마스크 캔버스·붓질 이력·
    // Focused 영역이 그대로 남고, 오버레이 크기는 다시 보일 때 ResizeObserver 가 재측정한다. md 미만(모바일)은 불변.
    const pcComboWide = showComboTabs && pcComboTab === 1;
    // 조합 모드 I2I·인페인트는 단일 「프롬프트」 칸 대신 조합 프롬프트 자리가 있는 편집 칸(내용 = ComboPromptEditor).
    // 인페인트의 마스크·Focused 영역 도구는 이미지 패널 그대로.
    const presetEditorElement = isComboOptional
      ? editingScene.workflowType === 'SDInpaint'
        ? SDInpaintComboUI
        : SDI2IComboUI
      : workFlowService.getI2IEditor(editingScene.workflowType);
    const getMiddlePrompt = () => {
      if (editingScene.slots.length > 0 && editingScene.slots[0].length > 0) {
        return editingScene.slots[0][0].prompt;
      }
      return editingScene.preset.prompt || '';
    };

    // 중간 프롬프트 = 프리셋 prompt + 첫 조각(조합 에디터 첫 칸)을 함께 — 입력 칸을 떠날 때 1항목(D13, U5)
    const setMiddlePrompt = (txt: string) => {
      if (txt !== getMiddlePrompt()) {
        touchVariantEdit(
          appState.curSession,
          editingScene,
          { scene: ['slots'], preset: ['prompt'] },
          UNDO_TEXT.sceneMiddlePrompt(editingScene.name),
        );
      }
      editingScene.preset.prompt = txt;
      if (editingScene.slots.length > 0 && editingScene.slots[0].length > 0) {
        editingScene.slots[0][0].prompt = txt;
      }
    };

    const ensureSlots = () => {
      if (editingScene.slots.length === 0) {
        // 첫 조각의 처음 값 = models/comboSlotOps(조합 구조 계산의 단일 출처 — 에이전트 scene_slots_edit 와 같은 함수)
        editingScene.slots = variantFirstSlots(editingScene.preset.prompt, (init) =>
          PromptPiece.fromJSON({ ...init, id: uuidv4() }),
        );
      }
    };

    // 「조합 모드 끄기」 — slots 는 남기고 comboMode 만 지운다. 단일 프롬프트 = 첫 조합의 중간 프롬프트.
    const turnOffComboMode = async () => {
      const first = enumerateCombinations(editingScene as unknown as Scene, 1)[0];
      const middle = first ? combinationMiddlePrompt(first) : getMiddlePrompt();
      const ok = await appState.confirmAsync({
        text: COMBO_EDITOR_TEXT.turnOffConfirm(middle),
        confirmText: COMBO_EDITOR_TEXT.turnOff,
      });
      if (!ok) return;
      // 되돌리기 = 조합 모드·단일 프롬프트를 함께 되살림(U5). 다시 켜기는 프롬프트 칸 머리 「조합 모드 켜기」(2026-11-03)
      editVariantFields(
        appState.curSession,
        editingScene,
        { scene: ['comboMode'], preset: ['prompt'] },
        UNDO_TEXT.variantComboOff(editingScene.name),
        () => {
          runInAction(() => {
            editingScene.preset.prompt = middle;
            editingScene.comboMode = undefined;
          });
        },
      );
    };

    // 「조합 모드 켜기」(2026-11-03, 끄기의 짝 — SPEC §7-4) — 단일 I2I·인페인트(미러·조합 모드 씬 제외).
    // 단일 계열 편집 칸(SDI2IUI·SDInpaintUI)의 「프롬프트」 칸 머리 줄 오른쪽 끝(끄기 = 중간 프롬프트 머리 줄과 같은 자리 감각).
    // 공유/고정·출처 선택·적용·되돌리기 기록은 comboSource.turnOnComboMode 단일 출처. 켜지면 조합 계열 창(comboTabs)으로 바뀐다.
    const canTurnOn = !isMirror && !comboMode && canChooseComboMode(editingScene.workflowType);
    const singleHeaderEnds = canTurnOn
      ? {
          prompt: () => (
            <button
              className="round-button back-gray btn-sm flex-none"
              data-combo-turn-on=""
              onClick={() => void turnOnComboMode(appState.curSession, editingScene)}
            >
              {COMBO_EDITOR_TEXT.turnOn}
            </button>
          ),
        }
      : undefined;

    // 「프롬프트 에디터」 탭의 글자 칸 — 'snapshot' 은 이 변형 씬 프리셋, 'shared' 는 현재 그림체(프로젝트 사전 세팅)에 쓴다.
    // 둘 다 사전 세팅 setField 집약(setWorkflowField)과 같은 편집 세션 기록(D13, U5).
    const setPromptRow = (target: any, field: string, rowLabel: string, v: string) =>
      setWorkflowField(appState.curSession, { preset: target }, 'preset', field, v, {
        label: workflowFieldLabel('preset', rowLabel, { preset: target }, appState.curSession),
        mode: 'edit',
      });

    const comboTabs = (pc: boolean) => [
      {
        label: '프롬프트 에디터',
        emoji: <FaImages />,
        onClick: pc ? () => setPcComboTab(0) : undefined,
        // 단일 계열과 같은 순서의 편집 칸(중간 프롬프트·[상위/하위]·전역 네거티브를 편집 칸 안 「프롬프트」 자리에 끼움,
        // 2026-11-03 정렬 — ComboPromptEditor). 모바일 FloatView·PC 오른쪽 패널 공용.
        content: (
          <ComboPromptEditor
            scene={editingScene}
            mode={comboMode!}
            globalPreset={globalPreset}
            element={presetEditorElement}
            canTurnOff={isComboOptional}
            pc={pc}
            getMiddlePrompt={getMiddlePrompt}
            setMiddlePrompt={setMiddlePrompt}
            setPromptRow={setPromptRow}
            onTurnOff={turnOffComboMode}
            onImageUploaded={onImageUploaded}
          />
        ),
      },
      {
        label: '조합 에디터',
        emoji: <FaPuzzlePiece />,
        onClick: pc
          ? () => {
              ensureSlots();
              setPcComboTab(1);
            }
          : ensureSlots,
        // 조각 캐릭터란 기준 = 이 씬 프리셋의 캐릭터 프롬프트(expandVariantCombos 와 같음 — 씬 캐릭터 역할 모드 없음)
        content: (
          <SlotEditor
            scene={editingScene}
            characterContext={variantCharacterContext(editingScene.preset)}
          />
        ),
      },
    ];

    const uploadMirrorImage = async () => {
      // 모드 선택 다이얼로그
      const selectedMode = await appState.pushDialogAsync({
        type: 'select',
        text: '미러 캔버스 모드를 선택해주세요',
        items: [
          { text: '빈 캔버스 (우측 빈 영역에 새로 생성)', value: 'blank' },
          { text: '이미지 복제 (우측에 원본 복제 후 변형)', value: 'duplicate' },
        ],
      });
      if (!selectedMode) return;
      curSession!.mirrorMode = selectedMode as 'blank' | 'duplicate';

      const input = document.createElement('input');
      input.type = 'file';
      input.accept = 'image/*';
      input.onchange = async () => {
        const file = input.files?.[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = async () => {
          const base64 = (reader.result as string).replace(
            /^data:image\/[^;]+;base64,/,
            '',
          );
          const storedPath = await imageService.storeVibeImage(
            curSession!,
            base64,
          );
          curSession!.mirrorImage = storedPath;
          // 모든 미러 씬의 캔버스/마스크 초기화 (새 이미지로 재생성되도록)
          for (const [, scene] of curSession!.inpaints) {
            if (scene.workflowType === 'SDMirror' && scene !== editingScene) {
              scene.preset.image = '';
              scene.preset.mask = '';
            }
          }
          await refreshMirrorCanvas();
        };
        reader.readAsDataURL(file);
      };
      input.click();
    };

    // 미러 캔버스 갱신(묶음 2 조각 4) — 재료가 같으면 건너뛰고, 다르면 새 파일 + 경로 기록(옛 파일은 지우지 않는다).
    // 두 겹: ① 이 편집기가 마지막으로 만든 것과 재료(씬·미러 원본·모드·두 경로)가 같으면 캔버스를 만들지도 않는다
    // ② 아니면 만들어서 지금 파일 내용과 비교하고, 칸마다 같으면 그대로 둔다. 빈 칸을 처음 채우는 것은 기록하지 않는다
    // (마운트·미러 이미지 올리기 직후의 자동 채움). 차 있던 칸의 경로가 바뀔 때만 1항목 — 「결과 이미지를 원본으로」로
    // 들어간 결과를 캔버스가 밀어내도 되돌리기로 꺼낼 수 있다. 저장(await) 뒤 생존·시작 값을 다시 확인하고 대입·기록은
    // 동기로 한다. 해상도·자르기 위치는 전처럼 매번 캔버스에 맞춘다.
    const applyMirrorSize = (scene: InpaintScene, r: { width: number; height: number; cropX: number }) => {
      scene.resolution = 'custom';
      scene.resolutionWidth = r.width;
      scene.resolutionHeight = r.height;
      scene.mirrorCropX = r.cropX;
    };
    const refreshMirrorCanvas = async () => {
      const session = curSession;
      const scene = editingScene;
      const source = session?.mirrorImage;
      if (!session || !source || !scene.preset) return;
      const mode = session.mirrorMode || 'blank';
      const prevImage: string | undefined = scene.preset.image;
      const prevMask: string | undefined = scene.preset.mask;
      const memo = mirrorMemoRef.current;
      if (memo && mirrorCanvasMemoHit(memo, { scene, source, mode, image: prevImage, mask: prevMask })) {
        runInAction(() => applyMirrorSize(scene, memo));
        return;
      }
      const wasLive = sceneInSession(session, scene);
      const srcData = await imageService.fetchVibeImage(session, source);
      if (!srcData) return;
      const result = await prepareMirrorCanvas(dataUriToBase64(srcData), mode);
      const [imageSame, maskSame] = await Promise.all([
        prevImage
          ? currentImageMatches(() => imageService.fetchVibeImage(session, prevImage), result.canvas)
          : false,
        prevMask ? currentImageMatches(() => imageService.fetchVibeImage(session, prevMask), result.mask) : false,
      ]);
      const plan = planMirrorCanvasWrite({ image: prevImage, mask: prevMask, imageSame, maskSame });
      const nextImage = plan.storeImage ? await imageService.storeVibeImage(session, result.canvas) : prevImage!;
      const nextMask = plan.storeMask ? await imageService.storeVibeImage(session, result.mask) : prevMask!;
      // 그사이 프로젝트·씬이 사라졌거나 경로·미러 원본·모드가 바뀌었으면 대입하지 않는다(쓴 파일은 남음)
      if (
        !maskTargetAlive(session, scene, wasLive) ||
        !scene.preset ||
        scene.preset.image !== prevImage ||
        scene.preset.mask !== prevMask ||
        session.mirrorImage !== source ||
        (session.mirrorMode || 'blank') !== mode
      )
        return;
      const assign = () => {
        runInAction(() => {
          if (nextImage !== prevImage) scene.preset.image = nextImage;
          if (nextMask !== prevMask) scene.preset.mask = nextMask;
          applyMirrorSize(scene, result);
        });
      };
      if (plan.record) {
        editVariantFields(session, scene, MIRROR_CANVAS_KEYS, UNDO_TEXT.mirrorCanvasRefresh(scene.name), assign);
      } else {
        assign();
      }
      mirrorMemoRef.current = {
        scene,
        source,
        mode,
        image: nextImage,
        mask: nextMask,
        width: result.width,
        height: result.height,
        cropX: result.cropX,
      };
      if (scene !== editingSceneRef.current) return;
      setImage(result.canvas);
      setWidth(result.width);
      setHeight(result.height);
    };

    useEffect(() => {
      setFocusTool(false);
      if (isMobile) {
        setBrushing(false);
      }
      if (!editingScene) {
        setImage('');
        setMask(undefined);
        return;
      }
      setImage('');
      setMask(undefined);
      cachedMaskRef.current = null;
      lastSavedMaskRef.current = null;
      selfMaskPathRef.current = null;
      let disposed = false;
      let maskSeq = 0;
      async function loadImage() {
        try {
          const data = await imageService.fetchVibeImage(
            curSession!,
            editingScene.preset.image,
          );
          setImage(dataUriToBase64(data!));
        } catch (e) {
          appState.pushMessage('인페인트 이미지를 불러오는데 실패했습니다.');
        }
      }
      async function loadMask() {
        // 앞서 닫힌 같은 씬 편집 창의 마스크 저장(언마운트 때 비동기)이 끝난 뒤 읽는다 — 옛 마스크·빈 마스크로 시작하지 않게(2026-11-25)
        const seq = ++maskSeq;
        await waitPendingMaskSave(editingScene);
        if (disposed || seq !== maskSeq) return;
        if (!editingScene.preset.mask) return;
        try {
          const data = await imageService.fetchVibeImage(
            curSession!,
            editingScene.preset.mask,
          );
          if (data && !disposed && seq === maskSeq) {
            // 불러온 마스크로 캔버스를 다시 그리므로, 그 전에 칠한 붓질의 변경 표시는 버린다(화면과 어긋난 마스크 저장 방지)
            cachedMaskRef.current = null;
            setMask(dataUriToBase64(data));
          }
        } catch (e) {}
      }
      // 밖의 변화로 preset.mask 가 바뀌었을 때 — 새 경로를 읽어(비었으면 빈 마스크) 번호를 올려 캔버스를 확실히 다시 그린다
      async function reloadMask() {
        const seq = ++maskSeq;
        await waitPendingMaskSave(editingScene);
        if (disposed || seq !== maskSeq) return;
        const path = editingScene.preset?.mask;
        let data: string | undefined;
        if (path) {
          try {
            const raw = await imageService.fetchVibeImage(curSession!, path);
            if (raw) data = dataUriToBase64(raw);
          } catch (e) {}
          if (disposed || seq !== maskSeq || !data) return;
        }
        cachedMaskRef.current = null;
        lastSavedMaskRef.current = null;
        setMask(data);
        setMaskReload((n) => n + 1);
      }
      const dispose = reaction(
        () => editingScene.preset.image,
        () => {
          loadImage();
        },
      );
      // preset.mask 반응(조각 3): 자기 저장은 한 번 무시, 그 밖(앱 되돌리기·다시 실행·다른 경로의 대입)은 저장 안 한 붓질을
      // 버리고(결정 B — 버리지 않으면 다음 생성이 되돌림을 다시 덮음) 바뀐 마스크를 보인다.
      const disposeMask = def?.hasMask
        ? reaction(
            () => editingScene.preset?.mask,
            (p) => {
              const self = selfMaskPathRef.current;
              selfMaskPathRef.current = null;
              if (self !== null && p === self) return;
              cachedMaskRef.current = null;
              lastSavedMaskRef.current = null;
              void reloadMask();
            },
          )
        : undefined;
      if (isMirror && !editingScene.preset.image && curSession?.mirrorImage) {
        refreshMirrorCanvas();
      } else {
        loadImage();
      }
      if (def?.hasMask) loadMask();
      else setBrushing(false);
      imageService.addEventListener('image-cache-invalidated', loadImage);
      return () => {
        disposed = true;
        imageService.removeEventListener('image-cache-invalidated', loadImage);
        dispose();
        disposeMask?.();
      };
    }, [editingScene]);
    useEffect(() => {
      // 영역 도구가 포인터를 받는 동안 마스크 캔버스는 칠하지 않는다(오버레이가 위에서 받음 — 이중 차단).
      if (pointerTarget === 'brush') {
        brushTool.current!.startBrushing();
      } else {
        brushTool.current!.stopBrushing();
        if (pointerTarget === 'focus') brushTool.current!.clearPreview();
      }
    }, [pointerTarget]);
    useEffect(() => {
      const scene = editingScene;
      getImageDimensions(image)
        .then(({ width, height }) => {
          setWidth(width);
          setHeight(height);
          if (image) setLoadedDims({ image, width, height });
          // 표시 이미지 크기에 저장된 Focused 사각형을 맞춘다(다른 이미지·작은 이미지 — 무효면 해제).
          // 그사이 다른 씬으로 바뀌었으면 손대지 않는다.
          if (!image || scene !== editingSceneRef.current) return;
          if (!presetSupportsFocus(scene.preset) || scene.workflowType === 'SDMirror') return;
          const r = reconcileFocusRect(presetFocusRect(scene.preset), width, height);
          if (r.kind === 'set') Object.assign(scene.preset, focusRectPresetPatch(r.rect));
          else if (r.kind === 'clear') Object.assign(scene.preset, focusRectPresetPatch(null));
        })
        .catch(() => {});
    }, [image]);

    // 씬 해상도 = 첨부 이미지 크기(R-res, SPEC §7-3) — 업로드·「이미지 크기로 맞추기」 공용.
    const applyResolution = (scene: InpaintScene, r: ImageResolution) => {
      applyImageResolution(scene, r);
      const notice = paidResolutionNotice(r);
      if (notice) appState.pushMessage(notice, 'info');
    };
    // 「이미지 크기로 맞추기」 버튼 = 해상도 3필드 1항목(U5)
    const fitResolution = (r: ImageResolution) =>
      editSceneFields(
        appState.curSession,
        editingScene,
        VARIANT_RESOLUTION_KEYS,
        UNDO_TEXT.variantFitResolution(editingScene.name),
        () => applyResolution(editingScene, r),
      );
    // 편집 창 이미지 입력칸에 새 이미지를 올리면(ⓑ) 저장 뒤 씬 해상도를 그 크기로 맞춘다.
    // 등록된 씬이면 칸이 비었든 차 있든 ImageSelect → uploadVariantImageRecorded 가 새 파일 경로 설정 + 이 해상도 맞춤을
    // 1항목으로 담는다.
    const onImageUploaded = async (field: string, base64: string) => {
      const scene = editingScene;
      if (field !== 'image' || !workflowUsesImageResolution(scene.workflowType)) return;
      const r = await resolutionFromImage(base64);
      if (r) applyResolution(scene, r);
    };
    // 기존 씬 불일치 안내(자동 변경 없음) — 표시 이미지 크기와 요청 해상도(lowerResolution)가 다를 때만.
    const sceneSize =
      editingScene.resolution in resolutionMap
        ? lowerResolution(
            editingScene.resolution as Resolution,
            editingScene.resolutionWidth,
            editingScene.resolutionHeight,
          )
        : { width: undefined, height: undefined };
    const fitTarget =
      image &&
      loadedDims?.image === image &&
      workflowUsesImageResolution(editingScene.workflowType)
        ? imageResolutionMismatch(sceneSize, loadedDims.width, loadedDims.height)
        : undefined;

    const deleteScene = () => {
      appState.pushDialog({
        type: 'confirm',
        ...deleteConfirmText({
          kind: 'inpaintScene',
          name: editingScene.name,
          outcome: { trashDays: SCENE_RETENTION_DAYS },
        }),
        callback: async () => {
          // 휴지통 이동 실패면 씬이 그대로 남는다(2026-10-02 S1) — 알리고 편집 창은 닫지 않는다.
          // 다른 창 잠금으로 조용히 돌아와 씬이 남아 있어도 실패로 센다(SPEC §8, X4).
          // 실제로 휴지통으로 간 경우만 되돌리기 기록(U4)
          const session = curSession!;
          const rec = beginSceneDelete(session);
          const outcome = await runTrashDelete({
            remove: () => rec.trash(editingScene!),
            stillExists: () => session.hasScene('inpaint', editingScene.name),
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
          // 지운 씬에 닫힐 때 이름 확정이 걸리지 않게 입력값을 원상태로 둔다
          nameDraftRef.current = editingScene.name;
          onConfirm();
          onDelete();
        },
      });
    };

    const brushTool = useRef<BrushToolRef | null>(null);

    // 붓질 끝·붓 되돌리기(BrushTool 이 부름)·「마스크 초기화」 — 변경 표시를 세운다
    const onDrawEnd = () => {
      if (brushTool.current) {
        cachedMaskRef.current = brushTool.current.getMaskBase64();
      }
    };

    // 「마스크 초기화」 — 이미지 크기를 모르면(캔버스 0) 아무것도 하지 않는다. 지운 뒤 변경 표시를 세워 Esc 로 닫아도 저장된다.
    const clearMask = () => {
      const tool = brushTool.current;
      if (!tool || width === 0 || height === 0) return;
      tool.clear();
      onDrawEnd();
    };

    // 마스크 저장(확인·생성 단추): 판정(maskSaveDecision) → 새 파일 → 프로젝트·씬 생존과 시작 경로 대조 → 동기 기록 1칸.
    // 기록이 await 를 건너지 않는다. 미등록 초안은 editVariantFields 가 대입만 한다. 옛 파일은 지우지 않는다.
    const saveMask = async () => {
      const tool = brushTool.current;
      const session = curSession;
      const scene = editingScene;
      if (!def?.hasMask || !tool || !session || !scene.preset) return;
      const prev = scene.preset.mask;
      const pending = cachedMaskRef.current;
      const decision = maskSaveDecision({
        pending,
        lastSaved: lastSavedMaskRef.current,
        hasPath: !!prev,
      });
      if (decision === 'skip') {
        cachedMaskRef.current = null;
        return;
      }
      // 화면의 캔버스 그대로 저장한다(첫 채움이면 빈 마스크)
      const data = tool.getMaskBase64();
      const wasLive = sceneInSession(session, scene);
      const stored = await imageService.storeVibeImage(session, data);
      if (!maskTargetAlive(session, scene, wasLive) || !scene.preset || scene.preset.mask !== prev) return;
      // 저장하는 사이 더 칠했으면 변경 표시를 남긴다
      if (cachedMaskRef.current === pending) cachedMaskRef.current = null;
      lastSavedMaskRef.current = data;
      const assign = () => {
        runInAction(() => {
          selfMaskPathRef.current = stored;
          scene.preset.mask = stored;
        });
      };
      if (decision === 'fill') {
        // 첫 채움 — 기록 없음(인페인트 요청에 빈 문자열 대신 검은 마스크가 가게)
        assign();
        return;
      }
      editVariantFields(session, scene, { preset: ['mask'] }, UNDO_TEXT.variantMaskSave(scene.name), assign);
    };

    // 「결과 이미지를 원본으로」(묶음 2 「덮기 전 보관」): 원본 파일을 덮어쓰지 않고 새 파일에 저장한 뒤 경로를 바꾼다 —
    // 이미지 경로 1항목, 되돌림 = 옛 경로(옛 파일은 지우지 않음). 화면의 그림이 지금 원본과 같으면(생성 전·적용 직후)
    // 파일도 기록도 만들지 않는다. 저장하는 사이 프로젝트·씬·원본 경로가 바뀌었으면 대입하지 않는다(쓴 파일은 남음).
    // 화면은 preset.image 반응이 다시 읽는다(같은 그림).
    const applyingResultRef = useRef(false);
    const applyResultAsSource = async () => {
      const session = curSession;
      const scene = editingScene;
      const prev = scene.preset?.image;
      if (!image || !prev || !session || applyingResultRef.current) return;
      applyingResultRef.current = true;
      const wasLive = sceneInSession(session, scene);
      try {
        if (await currentImageMatches(() => imageService.fetchVibeImage(session, prev), image)) return;
        const stored = await imageService.storeVibeImage(session, image);
        if (
          appState.curSession !== session ||
          (wasLive && !sceneInSession(session, scene)) ||
          !scene.preset ||
          scene.preset.image !== prev
        )
          return;
        editVariantFields(
          session,
          scene,
          { preset: ['image'] },
          UNDO_TEXT.variantResultToSource(scene.name),
          () => {
            runInAction(() => {
              scene.preset.image = stored;
            });
          },
        );
      } finally {
        applyingResultRef.current = false;
      }
    };

    // 닫을 때(언마운트·씬 전환) 저장 안 한 마스크 자동 저장(Esc 로 닫아도 유지) — 새 파일 + 경로 기록 1칸.
    // 판정과 기록 열기(닫히는 창의 글자 편집 확정 포함)는 정리 함수 시작에 동기로 — 기록을 저장 뒤에 열면 그때 다시 연 창의
    // 글자 편집을 도중에 확정해 버린다. 경로 대입과 기록 확정은 추적하는 작업 안에서 끝내 다시 여는 창의 loadMask 가 새 경로를
    // 읽게 한다. 대입 직전에 프로젝트·씬 생존과 경로가 시작 때 그대로인지 확인하고, 아니면 대입·기록하지 않는다(쓴 파일은 남음).
    useEffect(() => {
      return () => {
        const mask = cachedMaskRef.current;
        cachedMaskRef.current = null;
        const scene = editingScene;
        const session = curSession;
        if (!def?.hasMask || !session || !mask || !scene.preset) return;
        const prev = scene.preset.mask;
        const decision = maskSaveDecision({
          pending: mask,
          lastSaved: lastSavedMaskRef.current,
          hasPath: !!prev,
        });
        if (decision !== 'record') return;
        const wasLive = sceneInSession(session, scene);
        const record = captureVariantFields(
          session,
          scene,
          { preset: ['mask'] },
          UNDO_TEXT.variantMaskSave(scene.name),
        );
        // 다시 여는 창이 이 저장(대입까지)을 기다릴 수 있게 적어 둔다(models/inpaintMaskSave)
        trackPendingMaskSave(
          scene,
          imageService.storeVibeImage(session, mask).then(
            (stored) => {
              if (!maskTargetAlive(session, scene, wasLive) || !scene.preset || scene.preset.mask !== prev) {
                record.cancel();
                return;
              }
              runInAction(() => {
                scene.preset.mask = stored;
              });
              record.commit();
            },
            (e) => {
              record.cancel();
              throw e;
            },
          ),
        );
      };
    }, [editingScene, def?.hasMask, curSession]);

    // 씬 이름(2026-10-03 X15a): 예전에는 매 키 입력마다 scene.name 만 바꿔 Map 키·inpaints 폴더가
    // 옛 이름에 남았다. 입력은 초안으로만 두고 blur/Enter/닫을 때 확정 — 동명·잘못된 이름 거부,
    // 폴더 이동은 renameInpaintScene(다른 창 잠금·withLock·이동 실패 시 무변경) 관문을 거친다.
    const [nameDraft, setNameDraft] = useState(editingScene.name);
    const nameDraftRef = useRef(editingScene.name);
    const nameCommitRef = useRef<string | null>(null); // 진행 중인 확정 대상(중복 확정 방지)
    const mountedRef = useRef(true);
    useEffect(() => {
      mountedRef.current = true;
      return () => {
        mountedRef.current = false;
      };
    }, []);
    useEffect(() => {
      setNameDraft(editingScene.name);
      nameDraftRef.current = editingScene.name;
      nameCommitRef.current = null;
    }, [editingScene]);
    const sceneRef = useRef(editingScene);
    sceneRef.current = editingScene;
    // 확정이 끝났을 때 다른 씬으로 바뀌어 있으면 그 씬의 입력값을 덮지 않는다
    const updateNameDraft = (v: string, forScene = editingScene) => {
      if (sceneRef.current !== forScene) return;
      nameDraftRef.current = v;
      if (mountedRef.current) setNameDraft(v);
    };
    const commitName = async (typed: string) => {
      const session = curSession;
      if (!session) return;
      const scene = editingScene;
      const oldName = scene.name;
      const check = checkInpaintSceneRename(oldName, typed, (n) =>
        session.inpaints.has(n),
      );
      if (check.kind === 'unchanged') return;
      if (check.kind !== 'ok') {
        appState.pushMessage(check.message);
        updateNameDraft(oldName, scene);
        return;
      }
      if (nameCommitRef.current === check.name) return;
      nameCommitRef.current = check.name;
      try {
        if (session.inpaints.get(oldName) === scene) {
          const changed = await renameInpaintScene(session, oldName, check.name);
          if (!changed) {
            updateNameDraft(scene.name, scene);
            return;
          }
          // 이름 변경이 끝난 뒤(잠금이 풀린 뒤) 되돌리기 기록(U2a)
          recordSceneRename(session, scene, oldName);
        } else {
          // 아직 프로젝트에 등록되지 않은 씬(옮길 폴더 없음) — 이름만 바꾼다
          scene.name = check.name;
        }
        updateNameDraft(scene.name, scene);
      } catch (e: any) {
        appState.pushMessage(e?.message || '씬 이름을 바꾸지 못했습니다.');
        updateNameDraft(scene.name, scene);
      } finally {
        nameCommitRef.current = null;
      }
    };
    // 닫을 때(Esc·저장·바깥) 확정되지 않은 이름이 남아 있으면 확정한다(일반 씬 편집 창과 같음)
    useEffect(() => {
      return () => {
        const draft = nameDraftRef.current;
        if (draft.trimEnd() !== editingScene.name) void commitName(draft);
      };
    }, [editingScene]);

    const confirm = async () => {
      await saveMask();
      onConfirm();
    };
    return (
      <div
        className={`flex flex-col ${pcComboWide ? '' : 'md:flex-row'} py-3 h-full w-full overflow-hidden`}
      >
        <div
          className={`px-3 flex flex-col flex-none ${
            pcComboWide ? 'md:flex-1 md:min-h-0 md:w-full' : 'md:h-auto md:w-1/2 xl:w-1/3'
          } gap-2 overflow-hidden`}
        >
          <div className="flex flex-wrap gap-2">
            <div className="mb-1 flex items-center gap-3 flex-none">
              <label className="gray-label">씬 이름: </label>
              <input
                type="text"
                className="gray-input flex-1"
                value={nameDraft}
                onBlur={(e) => {
                  void commitName(e.target.value);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                    (e.target as HTMLInputElement).blur();
                  }
                }}
                onChange={(e) => {
                  updateNameDraft(e.target.value);
                }}
              />
              {editingScene && (
                <button
                  className={`round-button back-red`}
                  onClick={deleteScene}
                >
                  삭제
                </button>
              )}
              <button className={`round-button back-sky`} onClick={confirm}>
                저장
              </button>
            </div>
            <div className="flex-none inline-flex md:flex whitespace-nowrap gap-3 items-center">
              {!isMobile && <span className="gray-label">해상도:</span>}
              <div className="w-36">
                <DropdownSelect
                  options={resolutionOptions}
                  menuPlacement="bottom"
                  selectedOption={editingScene.resolution}
                  onSelect={async (opt) => {
                    if (
                      opt.value.startsWith('large') ||
                      opt.value.startsWith('wallpaper')
                    ) {
                      appState.pushDialog({
                        type: 'confirm',
                        text: '해당 해상도는 Anlas를 소모합니다 (유료임) 계속하시겠습니까?',
                        callback: () => {
                          editResolution(() => {
                            editingScene.resolution = opt.value as Resolution;
                          });
                        },
                      });
                    } else if (opt.value === 'custom') {
                      // 숫자 검증·64px 보정은 공용 흐름(빈칸·문자 거부 — 예전에는 0x0 저장, X15c)
                      const size = await promptCustomResolution({
                        width: editingScene.resolutionWidth,
                        height: editingScene.resolutionHeight,
                      });
                      if (!size) return;
                      editResolution(() => {
                        editingScene.resolution = opt.value as Resolution;
                        editingScene.resolutionWidth = size.width;
                        editingScene.resolutionHeight = size.height;
                      });
                    } else {
                      editResolution(() => {
                        editingScene.resolution = opt.value as Resolution;
                      });
                    }
                  }}
                />
              </div>
            </div>
            {fitTarget && loadedDims && (
              <div className="w-full flex flex-wrap items-center gap-2">
                <span className="gray-label text-xs">
                  {IMAGE_RESOLUTION_TEXT.mismatch(loadedDims, sceneSize)}
                </span>
                <button
                  className="round-button back-sky flex-none"
                  onClick={() => fitResolution(fitTarget)}
                >
                  {IMAGE_RESOLUTION_TEXT.fitButton}
                </button>
              </div>
            )}
          </div>
          {isMirror && (
            <div className="flex flex-wrap gap-2 mt-1">
              <button
                className="round-button back-sky flex-none"
                onClick={uploadMirrorImage}
              >
                <ActionIcon id="import" className="inline mr-1" />
                미러 이미지 {curSession?.mirrorImage ? '변경' : '업로드'}
              </button>
              {curSession?.mirrorImage && (
                <span className="gray-label text-xs self-center">
                  ✓ {curSession.mirrorMode === 'duplicate' ? '이미지 복제' : '빈 캔버스'} 모드
                </span>
              )}
            </div>
          )}
          {open && (
            <FloatView priority={1} onEscape={() => setOpen(false)}>
              {showComboTabs ? (
                <TabComponent tabs={comboTabs(false)} />
              ) : (
                <InnerPreSetEditor
                  type={editingScene.workflowType}
                  preset={editingScene.preset}
                  shared={undefined}
                  element={workFlowService.getI2IEditor(
                    editingScene.workflowType,
                  )}
                  middlePromptMode={false}
                  onImageUploaded={onImageUploaded}
                  fieldHeaderEnds={singleHeaderEnds}
                />
              )}
            </FloatView>
          )}
          <div className="flex-none md:hidden mb-2">
            <button
              className="round-button back-sky w-full"
              onClick={() => setOpen(true)}
            >
              씬 세팅 열기
            </button>
          </div>
          {showComboTabs ? (
            <div className="flex-1 hidden md:flex flex-col overflow-hidden">
              <TabComponent tabs={comboTabs(true)} />
            </div>
          ) : (
            <div className="flex-1 hidden md:block overflow-hidden">
              <InnerPreSetEditor
                nopad
                type={editingScene.workflowType}
                preset={editingScene.preset}
                shared={undefined}
                element={workFlowService.getI2IEditor(editingScene.workflowType)}
                middlePromptMode={false}
                onImageUploaded={onImageUploaded}
                fieldHeaderEnds={singleHeaderEnds}
              />
            </div>
          )}
          {def?.hasMask && (
            <div
              className={`flex items-center gap-2 md:gap-4 md:ml-auto pb-2 overflow-hidden w-full ${
                pcComboWide ? 'md:hidden' : ''
              }`}
            >
              {
                <Tooltip content={brushing ? '이동 모드로 전환' : '브러시 모드로 전환'}>
                  <button
                    className="round-button icon-only back-gray flex-none"
                    aria-label={brushing ? '이동 모드로 전환' : '브러시 모드로 전환'}
                    onClick={() => {
                      setBrushing(!brushing);
                    }}
                  >
                    {brushing ? <FaArrowsAlt /> : <ActionIcon id="brush" />}
                  </button>
                </Tooltip>
              }
              <div className="flex-none flex items-center gap-1">
                <button
                  className={`round-button ${eraserMode || focusTool ? 'back-gray' : 'back-sky'}`}
                  onClick={() => {
                    setEraserMode(false);
                    setFocusTool(false);
                    setBrushing(true);
                  }}
                >
                  브러시
                </button>
                <button
                  className={`round-button ${eraserMode && !focusTool ? 'back-red' : 'back-gray'}`}
                  onClick={() => {
                    setEraserMode(true);
                    setFocusTool(false);
                    setBrushing(true);
                  }}
                >
                  지우개
                </button>
                {supportsFocus && (
                  <Tooltip content={FOCUS_EDITOR_TEXT.toolTooltip}>
                    <button
                      className={`round-button icon-only ${focusTool ? 'back-sky toggle-on' : 'back-gray'}${
                        focusEnabled && !focusTool ? ' ring-2 ring-red-500' : ''
                      }`}
                      aria-label={FOCUS_EDITOR_TEXT.toolLabel}
                      aria-pressed={focusTool}
                      onClick={selectFocusTool}
                    >
                      <ActionIcon id="focus-area" />
                    </button>
                  </Tooltip>
                )}
              </div>
              {isMobile && (
                <Tooltip content="되돌리기">
                <button
                  className="round-button icon-only back-gray flex-none"
                  aria-label="되돌리기"
                  onClick={() => {
                    brushTool.current!.undo();
                  }}
                >
                  <FaUndo />
                </button>
                </Tooltip>
              )}
              {supportsFocus && focusTool ? (
                <>
                  {/* 영역 도구 = 브러시 크기 자리에 「맥락 여백」(공식 Minimum Context Area, 32~96 step 8) */}
                  <Tooltip content={FOCUS_EDITOR_TEXT.contextTooltip}>
                    <label className="flex-none gray-label" htmlFor="focusContext">
                      {isMobile ? '' : FOCUS_EDITOR_TEXT.contextLabel}{' '}
                      <span className="inline-block">{focusContext}px</span>
                    </label>
                  </Tooltip>
                  <input
                    id="focusContext"
                    type="range"
                    min={FOCUS_CONTEXT_MIN}
                    max={FOCUS_CONTEXT_MAX}
                    step={FOCUS_GRID}
                    value={focusContext}
                    className="inline-block flex-1 min-w-[80px] md:min-w-[180px] max-w-[360px]"
                    onPointerDown={startFocusContextSlide}
                    onChange={(e) => {
                      setVariantPresetField(
                        appState.curSession,
                        editingScene,
                        'focusContext',
                        normalizeFocusContext(Number(e.target.value)),
                        UNDO_TEXT.variantFocusContext(editingScene.name),
                      );
                    }}
                  />
                </>
              ) : (
                <>
                  <label className="flex-none gray-label" htmlFor="brushSize">
                    {isMobile
                      ? ''
                      : eraserMode
                        ? '지우개 크기:'
                        : '브러시 크기:'}{' '}
                    <span className="inline-block w-4">{brushSize}</span>
                  </label>
                  <input
                    id="brushSize"
                    type="range"
                    min="1"
                    max="100"
                    value={brushSize}
                    className="inline-block flex-1 min-w-[80px] md:min-w-[180px] max-w-[360px]"
                    onChange={(e: any) => {
                      setBrushSize(e.target.value);
                      brushSizeSaved = e.target.value;
                    }}
                  />
                </>
              )}
              <button
                className={`round-button back-sky flex-none`}
                onClick={clearMask}
              >
                {isMobile ? '' : '마스크'}초기화
              </button>
            </div>
          )}
          {supportsFocus && (focusTool || focusEnabled) && (
            // U4 마스크 규칙 미리보기 — 맥락 띠의 마스크는 요청 때 지워지고, 안쪽이 비면 안쪽 전체를 인페인트.
            <div
              className={`flex-none flex flex-wrap items-center gap-x-2 text-xs text-muted pb-2 ${
                pcComboWide ? 'md:hidden' : ''
              }`}
              data-focus-hint
            >
              <span className="font-bold">
                {!focusEnabled
                  ? 'Focused 꺼짐'
                  : focusRect
                    ? `영역 ${focusRect.w}×${focusRect.h} · ${focusRequestLabel(focusRect, width, height)}`
                    : 'Focused 켜짐'}
              </span>
              <span>{focusRect ? FOCUS_EDITOR_TEXT.maskRule : FOCUS_EDITOR_TEXT.noRect}</span>
              {focusEnabled && (
                <button
                  className="btn-link"
                  onClick={() => {
                    setFocusTool(false);
                    setFocusEnabled(false);
                  }}
                >
                  {FOCUS_EDITOR_TEXT.off}
                </button>
              )}
            </div>
          )}
        </div>
        <div
          className={`flex flex-col flex-1 ${pcComboWide ? 'md:flex-none' : ''} overflow-hidden`}
        >
          {/* PC 조합 에디터 탭: 이미지만 숨기고 아래 생성 바는 남긴다(언마운트 금지 — 마스크·Focused 보존) */}
          <div className={`flex-1 overflow-hidden ${pcComboWide ? 'md:hidden' : ''}`}>
            <TransformWrapper
              disabled={pointerTarget !== 'pan'}
              minScale={0.7}
              initialScale={0.7}
              centerOnInit={true}
            >
              <TransformComponent wrapperClass="wrapper flex-none items-center justify-center">
                <BrushTool
                  brushSize={brushSize}
                  eraserMode={eraserMode}
                  mask={mask ? base64ToDataUri(mask) : undefined}
                  // 씬이 바뀔 때만 캔버스를 mask 로 다시 그린다 — 생성 결과 표시(setImage)로는 붓질 유지
                  resetKey={editingScene}
                  // 밖의 변화로 마스크를 다시 읽을 때(앱 되돌리기 등) — 같은 내용이어도 다시 그린다
                  reloadKey={maskReload}
                  ref={brushTool}
                  image={base64ToDataUri(image)}
                  imageWidth={width}
                  imageHeight={height}
                  onDrawEnd={onDrawEnd}
                  overlay={
                    supportsFocus ? (
                      <FocusAreaOverlay
                        imageWidth={width}
                        imageHeight={height}
                        rect={focusRect}
                        context={focusContext}
                        visible={focusEnabled || focusTool}
                        interactive={pointerTarget === 'focus'}
                        onCommit={commitFocusDrag}
                      />
                    ) : undefined
                  }
                />
              </TransformComponent>
              {!isMobile && def.hasMask && (
                <div className="canvas-tooltip dark:text-white dark:bg-gray-600">
                  Ctrl+Z로 실행 취소 가능
                </div>
              )}
            </TransformWrapper>
          </div>
          <div className="flex-none flex ml-auto gap-2 items-center mr-2 mt-2">
            <Tooltip content="결과 이미지를 원본으로 적용">
            <button
              className={`round-button back-gray h-8 w-16 flex items-center justify-center`}
              aria-label="결과 이미지를 원본으로 적용"
              onClick={applyResultAsSource}
            >
              <FaArrowLeft size={20} />
            </button>
            </Tooltip>
            <TaskProgressBar fast />
            <Tooltip content="생성">
            <button
              className={`round-button back-green h-8 w-16 md:w-36 flex items-center justify-center`}
              aria-label="생성"
              onClick={async () => {
                if (isMirror) {
                  if (!curSession?.mirrorImage) {
                    appState.pushMessage('미러 이미지를 먼저 업로드해주세요.');
                    return;
                  }
                  await refreshMirrorCanvas();
                }
                await saveMask();
                const onGenComplete = (path: string) => {
                  (async () => {
                    const data = await imageService.fetchImage(path);
                    setImage(dataUriToBase64(data!));
                  })();
                };
                // 미러·조합 모드 I2I 는 조합 수만큼 예약(활성 조각이 없는 열이 있으면 0 — 생성 경로와 같은 규칙)
                const queued = isMirror
                  ? await queueMirrorWorkflow(
                      curSession!,
                      editingScene.workflowType,
                      editingScene.preset,
                      editingScene,
                      1,
                      onGenComplete,
                    )
                  : await queueI2IWorkflow(
                      curSession!,
                      editingScene.workflowType,
                      editingScene.preset,
                      editingScene,
                      1,
                      onGenComplete,
                    );
                if (queued === 0) {
                  appState.pushMessage(COMBO_EMPTY_TEXT);
                  return;
                }
                taskQueueService.run();
              }}
            >
              <FaPlay size={15} />
            </button>
            </Tooltip>
            {taskQueueService.isRunning() && (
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
    );
  },
);

export default InPaintEditor;
