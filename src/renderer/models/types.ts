import {
  AugmentMethod,
  ImageSize,
  NoiseSchedule,
  Resolution,
  Sampling,
} from '../backends/imageGen';
import type { ModelVersion } from '../backends/imageGen';
import {
  types,
  Instance,
  cast,
  SnapshotIn,
  SnapshotOut,
} from 'mobx-state-tree';
import { action, observable, makeObservable } from 'mobx';
import { Serealizable } from './ResourceSyncService';
import { workFlowService } from '.';
import type {
  SDStudioImageMetadataV1,
  SDStudioPromptSourceV1,
} from '../../shared/sdstudioImageMetadata';
import { WFWorkFlow, WorkFlowDef } from './workflows/WorkFlow';
import type { FocusedInpaintSpec } from './focusedInpaint';
import { normalizeComboMode } from './comboMode';
import { normalizeImageAccounts } from './boostMode';
import type { ComboMode } from './comboMode';
import { cleanAttachedName } from './attachedImageName';
import { holdEntry, weaveHeld } from './heldEntries';
import type { HeldEntry } from './heldEntries';
import { parsePieceTrash, pieceTrashToJSON } from './pieceTrashFormat';
import type { PieceTrashItem } from './pieceTrashFormat';
import { parsePresetTrash, presetTrashToJSON } from './presetTrashFormat';
import type { PresetTrashItem } from './presetTrashFormat';

export type PARR = string[];

export interface IVibeItem {
  path: string;
  info: number;
  strength: number;
  fromPreset?: string;
  /** 붙일 때 적어 둔 원래 이름(attachedImageName — 선택 값, 없으면 키를 내지 않는다) */
  srcName?: string;
}

export class VibeItem implements IVibeItem {
  @observable accessor path: string = '';
  @observable accessor info: number = 0;
  @observable accessor strength: number = 0;
  @observable accessor fromPreset: string | undefined = undefined;
  @observable accessor srcName: string | undefined = undefined;

  static fromJSON(json: IVibeItem): VibeItem {
    const item = new VibeItem();
    Object.assign(item, json);
    item.srcName = cleanAttachedName(item.srcName);
    return item;
  }

  toJSON(): IVibeItem {
    const json: IVibeItem = {
      path: this.path,
      info: this.info,
      strength: this.strength,
      fromPreset: this.fromPreset,
    };
    // 새 선택 필드는 값이 있을 때만 키를 낸다(값이 없으면 종전 JSON 과 완전히 같게).
    const srcName = cleanAttachedName(this.srcName);
    if (srcName) json.srcName = srcName;
    return json;
  }
}

export interface ModelBackend {
  type: 'NAI' | 'SD';
  model?: string;
}

export interface AbstractJob {}

export interface SDAbstractJob<T> extends AbstractJob {
  cfgRescale: number;
  steps: number;
  promptGuidance: number;
  sampling: string;
  prompt: T;
  uc: string;
  characterPrompts: CharacterPrompt<T>[];
  useCoords: boolean;
  legacyPromptConditioning: boolean;
  normalizeStrength: boolean;
  varietyPlus: boolean;
  deliberateEulerAncestralBug?: boolean;
  characterReferences: IReferenceItem[];
  noiseSchedule: string;
  backend: ModelBackend;
  vibes: IVibeItem[];
  overrideResolution?: Resolution | ImageSize;
  seed?: number;
  sdstudioPromptSource?: SDStudioPromptSourceV1;
}

export interface ImportableMetadata extends SDAbstractJob<string> {
  vibeImageData?: string[];
  referenceImageData?: string[];
  resolution?: { width: number; height: number };
  naiDiagnostics?: {
    model: string;
    /** `Source` 모델 해시로 판정한 모델(알려진 해시만, 2026-11-06 — V5 Medium 구분용). */
    modelVersion?: ModelVersion;
    modelHash?: string;
    source?: string;
    paramsVersion?: number;
    metadataVersion?: number;
    requestType?: string;
    qualityHint?: number;
    ucHint?: number;
    transparentBackground: boolean;
    straightAlpha?: boolean;
    noiseSchedule?: string;
  };
  sdstudioMetadata?: SDStudioImageMetadataV1;
}

export interface SDJob extends SDAbstractJob<PromptNode> {
  type: 'sd';
}

export interface SDInpaintJob extends SDAbstractJob<PromptNode> {
  type: 'sd_inpaint';
  mask: string;
  image: string;
  strength: number;
  noise: number;
  originalImage?: boolean;
  /** Focused inpainting 영역(원본 픽셀)·context — 켜진 인페인트 프리셋만(SPEC §7). */
  focus?: FocusedInpaintSpec;
}

export interface SDI2IJob extends SDAbstractJob<PromptNode> {
  type: 'sd_i2i';
  image: string;
  strength: number;
  noise: number;
}

export interface AugmentJob extends AbstractJob {
  type: 'augment';
  image: string;
  method: AugmentMethod;
  prompt?: PromptNode;
  weaken?: number;
  emotion?: string;
  width: number;
  height: number;
  backend: ModelBackend;
}

export interface UpscaleJob extends AbstractJob {
  type: 'upscale';
  backend: ModelBackend;
  image: string;
  /** 대량 예약은 base64 대신 경로를 보관하고 실행 직전에 원본을 읽는다. */
  imagePath?: string;
  resolution: string;
  width: number;
  height: number;
}

export type Job = SDJob | SDInpaintJob | AugmentJob | UpscaleJob | SDI2IJob;

export interface IPiece {
  name: string;
  prompt: string;
  multi?: boolean;
}

export class Piece implements IPiece {
  @observable accessor name: string = '';
  @observable accessor prompt: string = '';
  @observable accessor multi: boolean | undefined = undefined;

  static fromJSON(json: IPiece): Piece {
    const piece = new Piece();
    Object.assign(piece, json);
    return piece;
  }

  toJSON(): IPiece {
    return {
      name: this.name,
      prompt: this.prompt,
      multi: this.multi,
    };
  }
}

export interface IPieceLibrary {
  version: number;
  name: string;
  pieces: IPiece[];
}

export class PieceLibrary implements IPieceLibrary {
  @observable accessor version: number = 1;
  @observable accessor name: string = '';
  @observable accessor pieces: Piece[] = [];

  static fromJSON(json: IPieceLibrary): PieceLibrary {
    const library = new PieceLibrary();
    library.version = json.version;
    library.name = json.name;
    library.pieces = json.pieces.map((piece) => Piece.fromJSON(piece));
    return library;
  }

  toJSON(): IPieceLibrary {
    return {
      name: this.name,
      version: this.version,
      pieces: this.pieces.map((piece) => piece.toJSON()),
    };
  }
}

export interface IPromptPiece {
  prompt: string;
  characterPrompts: string[];
  id: string;
  enabled?: boolean;
  // 조각(셀) 표시용 이름. 옵셔널 = 하위호환(구버전은 무시, 미설정 시 UI가 "열-행" 기본값 표시).
  // 표시 전용 — 생성 프롬프트 조합에는 영향 없음.
  name?: string;
}

export class PromptPiece implements IPromptPiece {
  @observable accessor prompt: string = '';
  @observable accessor characterPrompts: string[] = [];
  @observable accessor id: string = '';
  @observable accessor enabled: boolean | undefined = undefined;
  @observable accessor name: string | undefined = undefined;

  static fromJSON(json: IPromptPiece): PromptPiece {
    const promptPiece = new PromptPiece();
    Object.assign(promptPiece, json);
    // Ensure characterPrompts is always an array
    if (!Array.isArray(promptPiece.characterPrompts)) {
      promptPiece.characterPrompts = [];
    }
    return promptPiece;
  }

  toJSON(): IPromptPiece {
    return {
      prompt: this.prompt,
      characterPrompts: [...(this.characterPrompts || [])],
      id: this.id,
      enabled: this.enabled,
      // 이름은 값이 있을 때만 직렬화 — 기존 저장 파일 오염 방지(하위호환).
      ...(this.name ? { name: this.name } : {}),
    };
  }
}

export type IPromptPieceSlot = IPromptPiece[];
export type PromptPieceSlot = PromptPiece[];

export interface Player {
  rank: number;
  path: string;
}

export type Game = Player[];

export interface Round {
  players: string[];
  winMask: boolean[];
  curPlayer: number;
}

export interface IAbstractScene {
  name: string;
  resolution: string;
  resolutionWidth?: number;
  resolutionHeight?: number;
  game?: Game;
  round?: Round;
  imageMap: string[];
  mains: string[];
  // 부스트 다중 계정 실행에서 그 이미지를 만든 계정의 프로필 이름(파일명 → 이름, 2026-11-01 B2 D8). 앱 내부 표식 전용 —
  // 이미지 메타·공유용 내보내기에는 넣지 않는다. 없으면 키 생략(구버전은 모르는 키라 무시 = 롤백 안전).
  imageAccounts?: Record<string, string>;
}

export class AbstractScene implements IAbstractScene {
  @observable accessor name: string = '';
  @observable accessor resolution: string = '';
  @observable accessor resolutionWidth: number | undefined = undefined;
  @observable accessor resolutionHeight: number | undefined = undefined;
  @observable.shallow accessor game: Game | undefined = undefined;
  @observable.ref accessor round: Round | undefined = undefined;
  @observable.shallow accessor imageMap: string[] = [];
  @observable accessor mains: string[] = [];
  // 부스트 내부 표식(D8, boostMode.recordImageAccount 로 통째 교체 — 손상 값은 normalizeImageAccounts 가 버림).
  @observable.ref accessor imageAccounts: Record<string, string> | undefined = undefined;

  // 반환 타입에 null 포함: InpaintScene.fromJSON 이 역직렬화 실패 시 null 을
  // 반환하므로 서브클래스 정적 시그니처와의 호환을 위해 필요.
  static fromJSON(json: IAbstractScene): AbstractScene | null {
    const scene = new AbstractScene();
    scene.name = json.name;
    scene.resolution = json.resolution;
    scene.game = json.game;
    scene.round = json.round;
    scene.imageMap = json.imageMap;
    scene.mains = json.mains;
    scene.resolutionWidth = json.resolutionWidth;
    scene.resolutionHeight = json.resolutionHeight;
    scene.imageAccounts = normalizeImageAccounts(json.imageAccounts);
    return scene;
  }

  toJSON(): IAbstractScene {
    const accounts = this.imageAccounts;
    return {
      name: this.name,
      resolution: this.resolution,
      game: this.game,
      round: this.round,
      imageMap: this.imageMap,
      mains: this.mains,
      resolutionHeight: this.resolutionHeight,
      resolutionWidth: this.resolutionWidth,
      ...(accounts && Object.keys(accounts).length > 0 ? { imageAccounts: accounts } : {}),
    };
  }
}

export interface IScene extends IAbstractScene {
  type: 'scene';
  slots: IPromptPieceSlot[];
  meta: Record<string, any>;
  sceneCharacterPrompts?: CharacterPrompt[]; // 씬 전용 캐릭터 프롬프트
  useSceneCharacterPrompts?: boolean; // 씬 전용 캐릭터 프롬프트 사용 여부
  sceneCharacterPromptMode?: 'base' | 'mix' | 'scene'; // 기본/역할 혼합/씬 전용
  sceneCharacterUC?: string; // 씬 전용 캐릭터 네거티브 프롬프트
  sceneUC?: string; // 씬 전용 네거티브 프롬프트 (생성 시 네거티브 뒤에 붙임)
  sceneSeed?: number; // 씬 전용 시드(2026-09-26) — 있으면 그룹 시드·프롬프트 시드보다 우선. 없으면 키 자체를 생략
}

export class Scene extends AbstractScene implements IScene {
  @observable accessor type: 'scene' = 'scene';
  @observable accessor slots: PromptPieceSlot[] = [];
  @observable accessor meta: Map<string, any> = new Map();
  @observable accessor sceneCharacterPrompts: CharacterPrompt[] = []; // 씬 전용 캐릭터 프롬프트
  @observable accessor useSceneCharacterPrompts: boolean = false; // 씬 전용 캐릭터 프롬프트 사용 여부
  @observable accessor sceneCharacterPromptMode: 'base' | 'mix' | 'scene' | undefined = undefined;
  @observable accessor sceneCharacterUC: string = ''; // 씬 전용 캐릭터 네거티브 프롬프트
  @observable accessor sceneUC: string = ''; // 씬 전용 네거티브 프롬프트 (생성 시 네거티브 뒤에 붙임)
  @observable accessor sceneSeed: number | undefined = undefined; // 씬 전용 시드(2026-09-26)

  static fromJSON(json: IScene): Scene {
    const scene = new Scene();
    Object.assign(scene, json);
    scene.type = 'scene';
    scene.slots = json.slots.map((slot) =>
      slot.map((piece) => PromptPiece.fromJSON(piece)),
    );
    scene.meta = new Map(Object.entries(json.meta ?? {}));
    scene.sceneCharacterPrompts = (json.sceneCharacterPrompts || []).map((cp) => ({
      ...cp,
      enabled: cp.enabled !== false,
    }));
    scene.useSceneCharacterPrompts = json.useSceneCharacterPrompts || false;
    scene.sceneCharacterPromptMode = ['base', 'mix', 'scene'].includes(
      json.sceneCharacterPromptMode || '',
    )
      ? json.sceneCharacterPromptMode
      : undefined;
    scene.sceneCharacterUC = json.sceneCharacterUC || '';
    scene.sceneUC = json.sceneUC || '';
    // 부스트 내부 표식(D8) — Object.assign 으로 들어온 원본을 정리(손상 값·빈 맵은 없음으로)
    scene.imageAccounts = normalizeImageAccounts(json.imageAccounts);
    // 씬 전용 시드: 0~2^32-1 정수만 인정, 그 외(문자열·음수·소수·없음)는 미설정으로(구 데이터·손상 JSON 자가치유)
    const seed = (json as any).sceneSeed;
    scene.sceneSeed =
      typeof seed === 'number' && Number.isInteger(seed) && seed >= 0 && seed <= 0xffffffff
        ? seed
        : undefined;
    return scene;
  }

  toJSON(): IScene {
    return {
      ...super.toJSON(),
      type: this.type,
      slots: this.slots.map((slot) => slot.map((piece) => piece.toJSON())),
      meta: Object.fromEntries(this.meta.entries()),
      sceneCharacterPrompts: this.sceneCharacterPrompts,
      useSceneCharacterPrompts: this.useSceneCharacterPrompts,
      sceneCharacterPromptMode: this.sceneCharacterPromptMode,
      sceneCharacterUC: this.sceneCharacterUC,
      sceneUC: this.sceneUC,
      ...(this.sceneSeed !== undefined ? { sceneSeed: this.sceneSeed } : {}),
    };
  }
}

export interface IInpaintScene extends IAbstractScene {
  type: 'inpaint';
  workflowType: string;
  preset?: any;
  sceneRef?: string;
  sourceImage?: string;
  slots?: IPromptPieceSlot[];
  mirrorCropX?: number;
  // I2I 조합 모드(2026-10-04 B4, comboMode.ts·SPEC §7-4) — 없으면 조합 모드 아님(5.4.0 은 무시).
  comboMode?: ComboMode;
  // 씬 메타(2026-11-03 — 현재는 시드 그룹 키 `__sdstudioSceneSeedGroupV1` 만, sceneSeedGroups.ts). 비어 있으면 키 생략,
  // 5.5.2 이하는 모르는 키라 무시(롤백 시 그 버전이 저장하면 그룹만 소실).
  meta?: Record<string, any>;
}

export class InpaintScene extends AbstractScene implements IInpaintScene {
  @observable accessor type: 'inpaint' = 'inpaint';
  @observable accessor workflowType: string = '';
  @observable accessor preset: any | undefined = undefined;
  @observable accessor sceneRef: string | undefined = undefined;
  @observable accessor sourceImage: string | undefined = undefined;
  @observable accessor slots: PromptPieceSlot[] = [];
  @observable accessor mirrorCropX: number | undefined = undefined;
  @observable accessor comboMode: ComboMode | undefined = undefined;
  // 씬 메타(2026-11-03, Scene.meta 와 같은 Map — 변형 씬 시드 그룹). 직렬화는 비어 있지 않을 때만 `meta` 키.
  @observable accessor meta: Map<string, any> = new Map();

  static fromJSON(json: IInpaintScene): InpaintScene | null {
    const scene = new InpaintScene();
    Object.assign(scene, json);
    scene.type = 'inpaint';
    try {
      scene.preset = json.preset && workFlowService.presetFromJSON(json.preset);
      if (json.preset && !scene.preset) return null;
    } catch (e) {
      console.warn(`Failed to deserialize inpaint scene: ${json.name}`, e);
      return null;
    }
    scene.slots = (json.slots || []).map((slot) =>
      slot.map((piece) => PromptPiece.fromJSON(piece)),
    );
    // 알 수 없는 값·손상값은 조합 모드 아님(단일 프롬프트로 동작)
    scene.comboMode = normalizeComboMode(json.comboMode);
    // 씬 메타: 평범한 객체만 인정 — 키 없음(구 JSON)·손상값(배열·문자열 등)은 빈 Map(Object.assign 으로 들어온 원본 대체)
    const rawMeta = (json as any).meta;
    scene.meta =
      rawMeta && typeof rawMeta === 'object' && !Array.isArray(rawMeta)
        ? new Map(Object.entries(rawMeta))
        : new Map();
    // 부스트 내부 표식(D8)
    scene.imageAccounts = normalizeImageAccounts(json.imageAccounts);
    return scene;
  }

  toJSON(): IInpaintScene {
    return {
      ...super.toJSON(),
      type: this.type,
      workflowType: this.workflowType,
      preset: this.preset?.toJSON(),
      sceneRef: this.sceneRef,
      sourceImage: this.sourceImage,
      ...(this.slots.length > 0 && {
        slots: this.slots.map((slot) => slot.map((piece) => piece.toJSON())),
      }),
      ...(this.mirrorCropX != null && { mirrorCropX: this.mirrorCropX }),
      ...(this.comboMode && { comboMode: this.comboMode }),
      ...(this.meta.size > 0 && { meta: Object.fromEntries(this.meta.entries()) }),
    };
  }
}

export function genericSceneFromJSON(json: IGenericScene): GenericScene | null {
  if (json.type === 'scene') {
    return Scene.fromJSON(json);
  }
  return InpaintScene.fromJSON(json);
}

export type IGenericScene = IScene | IInpaintScene;
export type GenericScene = Scene | InpaintScene;

export interface SelectedWorkflow {
  workflowType: string;
  presetName?: string;
}

export interface ISession {
  version: number;
  name: string;
  id?: string; // 세션 전역 유일 식별자(uuid v4). 트랙1 (b) 물리 통합 — 로드 시 지연 발급. 구버전은 미지 필드로 무시(데이터 호환 안전)
  selectedWorkflow?: SelectedWorkflow;
  presets: Record<string, any[]>;
  inpaints: Record<string, IInpaintScene>;
  scenes: Record<string, IScene>;
  library: Record<string, IPieceLibrary>;
  presetShareds: Record<string, any>;
  characterPresets?: Record<string, ICharacterPreset>; // 캐릭터 프리셋
  mirrorImage?: string; // 세션 레벨 미러 원본 이미지 (vibe storage 경로)
  mirrorMode?: 'blank' | 'duplicate'; // 미러 캔버스 모드 (blank=우측 빈 캔버스, duplicate=우측 이미지 복제)
  sceneCardStyle?: { scene?: string; inpaint?: string }; // 탭별 씬 카드 종횡비
  // 새 씬 기본 해상도 (프리셋 패널 하단 컨트롤) — [씬 추가] 시에만 적용, 기존 씬 무영향.
  // 구버전은 미지 필드로 무시(데이터 호환 안전)
  newSceneResolution?: { resolution: string; width?: number; height?: number };
  // 추가 프롬프트 (2026-07-18) — 세션 레벨 필드로만 저장(프리셋/글로벌 프리셋 구조
  // 비대상, 사용자 확정). 구버전은 미지 필드로 무시(데이터 호환 안전)
  extraPrompt?: string;
  // 프로젝트 조각 휴지통(2026-12-08, pieceTrashFormat.ts) — 비면 칸을 쓰지 않는다. 구버전은 미지 필드로 무시
  // (구버전이 저장하면 사라짐 — 받아들인 한계). 복제·JSON 파일 내보내기에는 싣지 않는다.
  pieceTrash?: PieceTrashItem[];
  // 사전 세팅·로컬 캐릭터 프리셋 휴지통(2026-12-12, presetTrashFormat.ts) — 비면 칸을 쓰지 않는다. 구버전은 미지 필드로 무시
  // (구버전이 저장하면 사라짐 — 받아들인 한계). 복제·JSON 파일 내보내기에는 싣지 않는다.
  presetTrash?: PresetTrashItem[];
}

export class Session implements Serealizable {
  @observable accessor version: number = 1;
  @observable accessor name: string = '';
  // 세션 전역 유일 식별자(uuid v4). 트랙1 (b) 물리 통합의 폴더명(정제이름__짧은id)·
  // meta.json 근거. 로드 경로(SessionService.migrate)에서 없으면 지연 발급된다.
  @observable accessor id: string | undefined = undefined;
  @observable accessor selectedWorkflow: SelectedWorkflow | undefined =
    undefined;
  @observable accessor presets: Map<string, any[]> = new Map();
  @observable accessor inpaints: Map<string, InpaintScene> = new Map();
  @observable accessor scenes: Map<string, Scene> = new Map();
  @observable accessor library: Map<string, PieceLibrary> = new Map();
  @observable accessor presetShareds: Map<string, any> = new Map();
  @observable accessor characterPresets: Map<string, CharacterPreset> = new Map(); // 캐릭터 프리셋
  @observable accessor mirrorImage: string | undefined = undefined;
  @observable accessor mirrorMode: 'blank' | 'duplicate' = 'blank';
  @observable accessor sceneCardStyle: { scene?: string; inpaint?: string } = {};
  @observable accessor newSceneResolution:
    | { resolution: string; width?: number; height?: number }
    | undefined = undefined;
  // 추가 프롬프트 (2026-07-18) — 상위와 중위(씬 전용) 사이에 끼는 스크래치 프롬프트.
  // **세션(프로젝트) 귀속 필드**로만 저장한다: 프리셋·글로벌 프리셋 등 기존 프롬프트
  // 저장 구조에는 의도적으로 넣지 않는다(프리셋 전환/글로벌화와 무관하게 유지, 사용자
  // 확정 2026-07-18). 조합 반영은 PromptService.createSDPrompts 단일 지점.
  @observable accessor extraPrompt: string = '';
  // 프로젝트 조각 휴지통(2026-12-08) — 항목은 평범한 객체(깊은 사본)이고 바꿀 때는 배열을 통째로 갈아 끼운다
  // (observable.ref — 바꾸는 곳은 pieceTrash.ts 한 곳). 자동 저장은 toJSON 반응(RS.watch)이 그대로 맡는다.
  @observable.ref accessor pieceTrash: readonly PieceTrashItem[] = [];
  // 사전 세팅·로컬 캐릭터 프리셋 휴지통(2026-12-12) — 조각 휴지통과 같은 방식(평범한 객체·배열 통째 교체, 바꾸는 곳은
  // presetTrash.ts 한 곳). 자동 저장은 toJSON 반응(RS.watch)이 그대로 맡는다.
  @observable.ref accessor presetTrash: readonly PresetTrashItem[] = [];
  // 이 버전이 모르는 워크플로 종류의 사전 세팅(2026-11-18 경로 14) — presets 키별 원본 JSON 과 원래 자리.
  // 화면·편집 대상이 아니고(관찰 대상 아님), toJSON 이 같은 키의 원래 자리로 되돌려 쓴다(heldEntries.ts). 파일 형식 불변.
  heldUnknownPresets: Map<string, HeldEntry[]> = new Map();

  constructor() {
    makeObservable(this);
  }

  hasScene(type: 'scene' | 'inpaint', name: string): boolean {
    if (type === 'scene') {
      return this.scenes.has(name);
    }
    return this.inpaints.has(name);
  }

  @action
  addScene(scene: GenericScene): void {
    if (scene.type === 'scene') {
      this.scenes.set(scene.name, scene);
    } else {
      this.inpaints.set(scene.name, scene);
    }
  }

  getScene(type: 'scene' | 'inpaint', name: string): GenericScene | undefined {
    if (type === 'scene') {
      return this.scenes.get(name);
    }
    return this.inpaints.get(name);
  }

  @action
  removeScene(type: 'scene' | 'inpaint', name: string): void {
    if (type === 'scene') {
      this.scenes.delete(name);
    } else {
      this.inpaints.delete(name);
    }
  }

  // 씬 하나를 index 자리로(드래그·맨 앞/뒤·정렬). 순서 바꾸기는 reorderScenes 한 곳으로 모은다(되돌리기 계약).
  @action
  moveScene(targetScene: GenericScene, index: number) {
    const scenes = this.getScenes(targetScene.type);
    const reorderedScenes = scenes.filter((scene) => scene !== targetScene);
    reorderedScenes.splice(index, 0, targetScene);
    this.reorderScenes(targetScene.type, reorderedScenes);
  }

  /**
   * 씬 순서를 order 대로 다시 세운다(2026-11-01 되돌리기 U1 — 순서 변경의 단일 지점).
   * - order 안에서 지금 이 프로젝트에 없는 씬(지워졌거나 다른 객체로 바뀐 것)은 건너뛴다.
   * - order 에 없는 씬(그사이 새로 생긴 씬 등)은 지금 상대 순서대로 뒤에 남긴다 — 되돌림이 새 씬을 지우지 않는다.
   * - 씬 객체·이미지 필드는 건드리지 않고 Map 의 순서만 바꾼다(키 = 씬 이름).
   */
  @action
  reorderScenes(type: 'scene' | 'inpaint', order: readonly GenericScene[]): void {
    const current = this.getScenes(type);
    const present = new Set<GenericScene>(current);
    const placed = new Set<GenericScene>();
    const next: GenericScene[] = [];
    for (const scene of order) {
      if (!present.has(scene) || placed.has(scene)) continue;
      placed.add(scene);
      next.push(scene);
    }
    for (const scene of current) {
      if (!placed.has(scene)) next.push(scene);
    }
    const final = next.reduce((acc, scene) => {
      acc.set(scene.name, scene);
      return acc;
    }, new Map()) as any;
    if (type === 'scene') {
      this.scenes = final;
    } else {
      this.inpaints = final;
    }
  }

  @action
  movePreset(type: string, fromIndex: number, toIndex: number) {
    const presetList = this.presets.get(type);
    if (!presetList) return;
    if (fromIndex < 0 || fromIndex >= presetList.length) return;
    if (toIndex < 0 || toIndex >= presetList.length) return;
    if (fromIndex === toIndex) return;
    const [moved] = presetList.splice(fromIndex, 1);
    presetList.splice(toIndex, 0, moved);
    // MobX 반응성 트리거를 위해 새 배열로 교체
    this.presets.set(type, [...presetList]);
  }

  hasPreset(type: string, name: string): boolean {
    return (
      this.presets.get(type)?.some((preset) => preset.name === name) ?? false
    );
  }

  getPreset(type: string, name: string): any | undefined {
    return this.presets.get(type)?.find((preset) => preset.name === name);
  }

  /**
   * addPreset 이 실제로 쓸 이름 — 같은 작업 종류 안에서 겹치면 공백 없이 숫자(「X1」·「X2」…). 휴지통 복원의 새 이름
   * (presetTrash.ts)도 이 규칙을 쓴다. uniqueCharacterPresetName 과 같은 모양.
   */
  uniquePresetName(type: string, name: string): string {
    const presets = this.presets.get(type) || [];
    if (!presets.some((p) => p.name === name)) return name;
    let i = 1;
    while (presets.some((p) => p.name === name + i.toString())) {
      i++;
    }
    return name + i.toString();
  }

  @action
  addPreset(preset: any): void {
    const presets = this.presets.get(preset.type) || [];
    preset.name = this.uniquePresetName(preset.type, preset.name);
    presets.push(preset);
    this.presets.set(preset.type, presets);
  }

  @action
  removePreset(type: string, name: string): void {
    const presets = this.presets.get(type) || [];
    this.presets.set(
      type,
      presets.filter((preset) => preset.name !== name),
    );
  }

  getScenes(type: 'scene' | 'inpaint'): GenericScene[] {
    if (type === 'scene') {
      return Array.from(this.scenes.values());
    }
    return Array.from(this.inpaints.values());
  }

  getCommonSetup(flow: SelectedWorkflow): [string, any, any, WorkFlowDef] {
    const type = flow.workflowType;
    const preset = flow.presetName && this.getPreset(type, flow.presetName);
    const shared = this.presetShareds.get(type);
    const def = workFlowService.getDef(type)!;
    return [type, preset, shared, def];
  }

  // 캐릭터 프리셋 관리 메서드
  hasCharacterPreset(name: string): boolean {
    return this.characterPresets.has(name);
  }

  getCharacterPreset(name: string): CharacterPreset | undefined {
    return this.characterPresets.get(name);
  }

  getCharacterPresets(): CharacterPreset[] {
    return Array.from(this.characterPresets.values());
  }

  /**
   * addCharacterPreset 이 실제로 쓸 이름 — 겹치면 공백 없이 숫자(「X1」·「X2」…). 호출부가 되돌리기 라벨·토스트를
   * 실제 이름과 맞추려고 먼저 계산할 때 쓴다(2026-11-12 정비 M1 U1·U2). 규칙은 addCharacterPreset 과 한 곳.
   */
  uniqueCharacterPresetName(name: string): string {
    if (!this.characterPresets.has(name)) return name;
    let i = 1;
    while (this.characterPresets.has(name + i.toString())) {
      i++;
    }
    return name + i.toString();
  }

  @action
  addCharacterPreset(preset: CharacterPreset): void {
    // 이름 중복 처리
    preset.name = this.uniqueCharacterPresetName(preset.name);
    this.characterPresets.set(preset.name, preset);
  }

  @action
  updateCharacterPreset(oldName: string, preset: CharacterPreset): void {
    if (oldName !== preset.name) {
      this.characterPresets.delete(oldName);
      // 이름이 바뀌면 적용 중인 항목의 출처 태그도 새 이름으로(2026-11-02 조사 F2) — 안 하면 다음 로드 때
      // cleanupOrphanedPresetApplication 이 「없는 프리셋」 항목으로 보고 적용된 캐릭터 프롬프트·바이브·레퍼런스를 지운다.
      this.renameAppliedCharacterPresetTags(oldName, preset.name);
    }
    this.characterPresets.set(preset.name, preset);
  }

  /** 공용 설정(presetShareds)의 캐릭터 프리셋 출처 태그(fromPreset·_appliedPresetName)를 from → to 로 바꾼다 */
  @action
  renameAppliedCharacterPresetTags(from: string, to: string): void {
    if (!from || from === to) return;
    for (const shared of this.presetShareds.values()) {
      if (!shared) continue;
      for (const key of ['vibes', 'characterReferences'] as const) {
        const items = shared[key];
        if (!Array.isArray(items) || !items.some((x: any) => x?.fromPreset === from)) continue;
        for (const item of items) if (item?.fromPreset === from) item.fromPreset = to;
        shared[key] = [...items];
      }
      const cps = shared.characterPrompts;
      if (Array.isArray(cps) && cps.some((cp: any) => cp?.fromPreset === from)) {
        shared.characterPrompts = cps.map((cp: any) => (cp?.fromPreset === from ? { ...cp, fromPreset: to } : cp));
      }
      if (shared._appliedPresetName === from) shared._appliedPresetName = to;
    }
  }

  @action
  removeCharacterPreset(name: string): void {
    this.characterPresets.delete(name);
  }

  @action
  moveCharacterPreset(fromIndex: number, toIndex: number): void {
    const entries = Array.from(this.characterPresets.entries());
    if (fromIndex < 0 || fromIndex >= entries.length) return;
    if (toIndex < 0 || toIndex >= entries.length) return;
    if (fromIndex === toIndex) return;
    const [moved] = entries.splice(fromIndex, 1);
    entries.splice(toIndex, 0, moved);
    this.characterPresets = new Map(entries);
  }

  static fromJSON(json: ISession): Session {
    const session = new Session();
    session.name = json.name;
    session.version = json.version;
    session.id = json.id; // 있으면 유지(없으면 undefined → 로드 시 지연 발급)
    session.selectedWorkflow = json.selectedWorkflow;
    // 모르는 종류(presetFromJSON → null)는 버리지 않고 원본 그대로 보존 — 저장 때 같은 키·같은 자리로 되돌려 쓴다(경로 14)
    session.presets = new Map(
      Object.entries(json.presets).map(([key, value]) => {
        const known: any[] = [];
        const held: HeldEntry[] = [];
        value.forEach((raw, i) => {
          const preset = workFlowService.presetFromJSON(raw);
          if (preset) known.push(preset);
          else if (raw && typeof raw === 'object') held.push(holdEntry(i, raw));
        });
        if (held.length > 0) session.heldUnknownPresets.set(key, held);
        return [key, known];
      }),
    );
    session.inpaints = new Map(
      Object.entries(json.inpaints)
        .map(([key, value]) => [key, InpaintScene.fromJSON(value)] as const)
        .filter(([_, scene]) => scene !== null) as [string, InpaintScene][],
    );
    session.scenes = new Map(
      Object.entries(json.scenes).map(([key, value]) => [
        key,
        Scene.fromJSON(value),
      ]),
    );
    session.library = new Map(
      Object.entries(json.library).map(([key, value]) => [
        key,
        PieceLibrary.fromJSON(value),
      ]),
    );
    session.presetShareds = new Map(
      Object.entries(json.presetShareds).map(([key, value]) => [
        key,
        workFlowService.sharedFromJSON(value),
      ]),
    );
    // 캐릭터 프리셋 로드
    session.characterPresets = new Map(
      Object.entries(json.characterPresets || {}).map(([key, value]) => [
        key,
        CharacterPreset.fromJSON(value),
      ]),
    );
    session.mirrorImage = json.mirrorImage;
    session.mirrorMode = json.mirrorMode || 'blank';
    session.sceneCardStyle = json.sceneCardStyle || {};
    session.newSceneResolution = json.newSceneResolution;
    session.extraPrompt = json.extraPrompt || '';
    // 깨진 항목은 버리고 나머지만(프로젝트 열기를 막지 않음)
    session.pieceTrash = parsePieceTrash(json.pieceTrash);
    session.presetTrash = parsePresetTrash(json.presetTrash);
    return session;
  }

  fromJSON(json: ISession): Session {
    return Session.fromJSON(json);
  }

  /** presets 직렬화 — 아는 사전 세팅 사이에 보존한 모르는 종류(heldUnknownPresets)를 원래 자리로 끼운다 */
  private presetsToJSON(): Record<string, any[]> {
    const out: Record<string, any[]> = {};
    for (const [key, value] of this.presets.entries()) {
      out[key] = weaveHeld(
        value.map((preset) => preset.toJSON()),
        this.heldUnknownPresets.get(key),
      );
    }
    // 키 자체가 presets 에서 빠졌어도 보존분은 잃지 않는다(지금 코드에는 키를 지우는 경로가 없다 — 방어)
    for (const [key, held] of this.heldUnknownPresets.entries()) {
      if (!Object.prototype.hasOwnProperty.call(out, key)) out[key] = weaveHeld([], held);
    }
    return out;
  }

  toJSON(): ISession {
    return {
      name: this.name,
      version: this.version,
      id: this.id,
      selectedWorkflow: this.selectedWorkflow,
      presets: this.presetsToJSON(),
      inpaints: Object.fromEntries(
        Array.from(this.inpaints.entries()).map(([key, value]) => [
          key,
          value.toJSON(),
        ]),
      ),
      scenes: Object.fromEntries(
        Array.from(this.scenes.entries()).map(([key, value]) => [
          key,
          value.toJSON(),
        ]),
      ),
      library: Object.fromEntries(
        Array.from(this.library.entries()).map(([key, value]) => [
          key,
          value.toJSON(),
        ]),
      ),
      presetShareds: Object.fromEntries(
        Array.from(this.presetShareds.entries()).map(([key, value]) => [
          key,
          value.toJSON(),
        ]),
      ),
      // 캐릭터 프리셋 저장
      characterPresets: Object.fromEntries(
        Array.from(this.characterPresets.entries()).map(([key, value]) => [
          key,
          value.toJSON(),
        ]),
      ),
      mirrorImage: this.mirrorImage,
      mirrorMode: this.mirrorMode,
      sceneCardStyle: this.sceneCardStyle,
      newSceneResolution: this.newSceneResolution,
      // 빈 값은 필드 생략 — 미사용 프로젝트의 JSON 을 오염시키지 않는다
      extraPrompt: this.extraPrompt || undefined,
      // 조각 휴지통 — 비면 칸 생략(조각을 지운 적 없는 프로젝트의 JSON 은 종전과 같음)
      pieceTrash: pieceTrashToJSON(this.pieceTrash),
      // 사전 세팅·캐릭터 프리셋 휴지통 — 비면 칸 생략
      presetTrash: presetTrashToJSON(this.presetTrash),
    };
  }
}

export interface PromptGroupNode {
  type: 'group';
  children: PromptNode[];
  /** 생성 중에만 전달되며 프로젝트 JSON에는 저장되지 않는 프롬프트 구획 정보. */
  sdstudioPromptSource?: SDStudioPromptSourceV1;
}

export interface PromptTextNode {
  type: 'text';
  text: string;
}

export interface PromptRandomNode {
  type: 'random';
  options: PromptNode[];
}

export type PromptNode = PromptGroupNode | PromptTextNode | PromptRandomNode;

export enum ContextMenuType {
  GallaryImage = 'gallary_image',
  Image = 'image',
  Scene = 'scene',
  Style = 'style',
  HistoryImage = 'history_image',
}

export interface ImageContextAlt {
  type: 'image';
  path: string;
  scene?: GenericScene;
  starable?: boolean;
}

export interface GallaryImageContextAlt {
  type: 'gallary_image';
  path: string[];
  scene?: GenericScene;
  starable?: boolean;
  /** 씬 목록 이미지 뷰에서 연 메뉴에만 — 「이미지 그리드에서 보기」(그 씬의 그리드를 그 이미지 위치로, 2026-11-26) */
  openGrid?: () => void;
}

export interface SceneContextAlt {
  type: 'scene';
  scene: GenericScene;
}

export interface StyleContextAlt {
  type: 'style';
  preset: any;
  container: any;
  session: Session;
}

export interface HistoryImageContextAlt {
  type: 'history_image';
  entry: import('./ImageHistoryService').GenerationHistoryEntry;
}

export type ContextAlt = ImageContextAlt | SceneContextAlt | StyleContextAlt;

export const encodeContextAlt = (x: ContextAlt) => JSON.stringify(x)!;
export const decodeContextAlt = JSON.parse as (x: string) => ContextAlt;

export const isValidSession = (session: any) => {
  return (
    typeof session.name === 'string' &&
    typeof session.presets === 'object' &&
    typeof session.inpaints === 'object' &&
    typeof session.scenes === 'object' &&
    typeof session.library === 'object'
  );
};

export const isValidPieceLibrary = (library: any) => {
  return (
    (typeof library.name === 'string' ||
      typeof library.description === 'string') &&
    library.pieces
  );
};

export const isValidNAISPreset = (data: any) => {
  return (
    typeof data.name === 'string' &&
    Array.isArray(data.scenes) &&
    data.scenes.length > 0 &&
    typeof data.scenes[0].scenePrompt === 'string'
  );
};

export function extractNAISPieceNames(scenes: any[]): string[] {
  const names = new Set<string>();
  for (const scene of scenes) {
    const prompt = scene.scenePrompt || '';
    const matches = prompt.matchAll(/<([^.<>]+)>/g);
    for (const m of matches) {
      names.add(m[1]);
    }
  }
  return Array.from(names);
}

export function convertNAISToSession(naisData: any, libraryName?: string): ISession {
  const scenes: Record<string, IScene> = {};
  for (const naisScene of naisData.scenes) {
    let prompt = naisScene.scenePrompt || '';
    if (libraryName) {
      prompt = prompt.replace(/<([^.<>]+)>/g, `<${libraryName}.$1>`);
    }
    scenes[naisScene.name] = {
      name: naisScene.name,
      resolution: 'portrait' as Resolution,
      imageMap: [],
      mains: [],
      type: 'scene',
      slots: [
        [
          {
            prompt,
            characterPrompts: [],
            id: crypto.randomUUID(),
            enabled: true,
          },
        ],
      ],
      meta: {
        SDImageGen: { type: 'SDImageGen' },
        SDImageGenEasy: { type: 'SDImageGenEasy' },
        mirrorMode: true,
      },
      sceneCharacterPrompts: [],
      useSceneCharacterPrompts: false,
      sceneCharacterUC: '',
    } as any;
  }

  return {
    name: naisData.name,
    version: 1,
    selectedWorkflow: {
      workflowType: 'SDImageGen',
      presetName: 'default',
    },
    presets: {
      SDImageGenEasy: [
        {
          type: 'SDImageGenEasy',
          cfgRescale: 0,
          steps: 28,
          promptGuidance: 5,
          sampling: 'k_euler_ancestral',
          frontPrompt: '',
          backPrompt: '{best quality, amazing quality, very aesthetic, highres, incredibly absurdres}',
          uc: 'worst quality, bad quality, displeasing, very displeasing, lowres, bad anatomy, bad hands, bad feet, extra digits, fewer digits, missing fingers',
          noiseSchedule: 'karras',
          useCoords: false,
          legacyPromptConditioning: false,
          varietyPlus: false,
          deliberateEulerAncestralBug: false,
          name: 'default',
          profile: '',
          backend: { type: 'NAI' },
        },
      ],
      AugmentGen: [
        {
          type: 'AugmentGen',
          frontPrompt: '',
          backPrompt: '',
          name: 'default',
          profile: '',
          backend: { type: 'NAI' },
        },
      ],
      SDImageGen: [
        {
          type: 'SDImageGen',
          cfgRescale: 0,
          steps: 28,
          promptGuidance: 5,
          sampling: 'k_euler_ancestral',
          frontPrompt: '',
          backPrompt: '{best quality, amazing quality, very aesthetic, highres, incredibly absurdres}',
          uc: 'worst quality, bad quality, displeasing, very displeasing, lowres, bad anatomy, bad hands, bad feet, extra digits, fewer digits, missing fingers',
          noiseSchedule: 'karras',
          characterPrompts: [],
          useCoords: false,
          legacyPromptConditioning: false,
          varietyPlus: false,
          deliberateEulerAncestralBug: false,
          name: 'default',
          profile: '',
          backend: { type: 'NAI' },
        },
      ],
    },
    inpaints: {},
    scenes,
    library: {},
    presetShareds: {
      SDImageGenEasy: {
        type: 'SDImageGenEasy',
        vibes: [],
        normalizeStrength: true,
        seed: null,
        characterReferences: [],
        characterPrompt: '',
        backgroundPrompt: '',
        uc: '',
        characterPrompts: [],
      },
      AugmentGen: {
        type: 'AugmentGen',
        image: '',
        weaken: 5,
        method: 'emotion',
      },
      SDImageGen: {
        type: 'SDImageGen',
        vibes: [],
        normalizeStrength: true,
        characterReferences: [],
      },
    },
    characterPresets: {},
    mirrorImage: '',
    mirrorMode: 'blank',
  } as any;
}

export interface CharacterPrompt<T = string> {
  id: string;
  prompt: T;
  uc: string;
  position: CharacterPosition;
  enabled?: boolean;
  fromPreset?: string;
  /** 직접입력·적용 프리셋 배열을 건드리지 않고 최종 캐릭터 순서만 정한다. */
  order?: number;
}

export interface CharacterPosition {
  x: number;
  y: number;
}

export interface IReferenceItem {
  path: string;
  info: number;
  strength: number;
  fidelity: number;
  /** 'costume'(의상) = V5 전용(2026-11-25). 의상을 지원하지 않는 모델에는 보내지 않는다. */
  referenceType: 'character' | 'style' | 'character&style' | 'costume';
  enabled?: boolean;
  fromPreset?: string;
  /** 「같은 의상 선호」 명시 값(V5). 없음 = 그 종류의 기본(캐릭터 꺼짐·캐릭터+스타일 켜짐). */
  preferSameOutfit?: boolean;
  /** 레퍼런스로 넣은 원본 그림 크기(저장 파일은 검정 여백이 붙은 규격 캔버스) — V5 로 보낼 때 여백을 정확히 자르는 데 쓴다. */
  srcWidth?: number;
  srcHeight?: number;
  /** 붙일 때 적어 둔 원래 이름(attachedImageName — 선택 값, 없으면 키를 내지 않는다) */
  srcName?: string;
}

function isPositiveSize(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v > 0;
}

export class ReferenceItem implements IReferenceItem {
  @observable accessor path: string = '';
  @observable accessor info: number = 1.0;
  @observable accessor strength: number = 0.6;
  @observable accessor fidelity: number = 1.0;
  @observable accessor referenceType: 'character' | 'style' | 'character&style' | 'costume' = 'character';
  @observable accessor enabled: boolean = true;
  @observable accessor fromPreset: string | undefined = undefined;
  @observable accessor preferSameOutfit: boolean | undefined = undefined;
  @observable accessor srcWidth: number | undefined = undefined;
  @observable accessor srcHeight: number | undefined = undefined;
  @observable accessor srcName: string | undefined = undefined;

  static fromJSON(json: IReferenceItem): ReferenceItem {
    const item = new ReferenceItem();
    if (json) {
      item.path = json.path || '';
      item.info = json.info ?? 1.0;
      item.strength = json.strength ?? 0.6;
      item.fidelity = json.fidelity ?? 1.0;
      item.referenceType = json.referenceType || 'character';
      item.enabled = json.enabled ?? true;
      item.fromPreset = json.fromPreset;
      if (typeof json.preferSameOutfit === 'boolean') item.preferSameOutfit = json.preferSameOutfit;
      if (isPositiveSize(json.srcWidth) && isPositiveSize(json.srcHeight)) {
        item.srcWidth = json.srcWidth;
        item.srcHeight = json.srcHeight;
      }
      item.srcName = cleanAttachedName(json.srcName);
    }
    return item;
  }

  toJSON(): IReferenceItem {
    const json: IReferenceItem = {
      path: this.path,
      info: this.info,
      strength: this.strength,
      fidelity: this.fidelity,
      referenceType: this.referenceType,
      enabled: this.enabled,
      fromPreset: this.fromPreset,
    };
    // 새 선택 필드는 값이 있을 때만 키를 낸다(값이 없으면 종전 JSON 과 완전히 같게).
    if (typeof this.preferSameOutfit === 'boolean') json.preferSameOutfit = this.preferSameOutfit;
    if (isPositiveSize(this.srcWidth) && isPositiveSize(this.srcHeight)) {
      json.srcWidth = this.srcWidth;
      json.srcHeight = this.srcHeight;
    }
    const srcName = cleanAttachedName(this.srcName);
    if (srcName) json.srcName = srcName;
    return json;
  }
}

// 캐릭터 프리셋 인터페이스 - 캐릭터 프롬프트 + 배경 프롬프트 + 바이브 트랜스퍼/캐릭터 레퍼런스를 하나로 묶음
export interface ICharacterPreset {
  name: string;
  characterPrompt: string;  // 캐릭터 프롬프트
  characterUC: string;      // 캐릭터 네거티브 프롬프트
  backgroundPrompt: string; // 배경 프롬프트
  vibes: IVibeItem[];       // 바이브 트랜스퍼
  characterReferences: IReferenceItem[]; // 캐릭터 레퍼런스
  // 파일명 옵션 (옵셔널 - 하위 호환성 유지)
  filenamePrefix?: string;  // 다운로드 시 파일명 접두사
  filenameSuffix?: string;  // 다운로드 시 파일명 접미사
  // 대표 이미지 (옵셔널 - vibes 디렉토리 내 파일명)
  representativeImage?: string;
  // 글로벌 프리셋 유래 추적 (옵셔널 - 하위 호환): instantiateIntoSession 이 기록.
  // 같은 글로벌을 반복 적용해도 로컬 사본을 재사용/갱신해 증식을 막는다.
  fromGlobalId?: string;   // 유래 글로벌 엔트리 id
  fromGlobalRev?: number;  // 불러온 시점의 글로벌 updatedAt (무변경이면 재복사 생략)
}

export class CharacterPreset implements ICharacterPreset {
  @observable accessor name: string = '';
  @observable accessor characterPrompt: string = '';
  @observable accessor characterUC: string = '';
  @observable accessor backgroundPrompt: string = '';
  @observable accessor vibes: VibeItem[] = [];
  @observable accessor characterReferences: ReferenceItem[] = [];
  // 파일명 옵션 (옵셔널 - 하위 호환성 유지)
  @observable accessor filenamePrefix: string = '';
  @observable accessor filenameSuffix: string = '';
  // 대표 이미지 (옵셔널 - vibes 디렉토리 내 파일명)
  @observable accessor representativeImage: string = '';
  // 글로벌 프리셋 유래 추적 (증식 방지 — ICharacterPreset 주석 참조)
  @observable accessor fromGlobalId: string = '';
  @observable accessor fromGlobalRev: number = 0;

  static fromJSON(json: ICharacterPreset): CharacterPreset {
    const preset = new CharacterPreset();
    preset.name = json.name;
    preset.characterPrompt = json.characterPrompt;
    preset.characterUC = json.characterUC || '';
    preset.backgroundPrompt = json.backgroundPrompt;
    preset.vibes = (json.vibes || []).map((v) => VibeItem.fromJSON(v));
    preset.characterReferences = (json.characterReferences || []).map((r) => ReferenceItem.fromJSON(r) as ReferenceItem);
    // 파일명 옵션 로드 (하위 호환성: 없으면 빈 문자열)
    preset.filenamePrefix = json.filenamePrefix || '';
    preset.filenameSuffix = json.filenameSuffix || '';
    preset.representativeImage = json.representativeImage || '';
    preset.fromGlobalId = json.fromGlobalId || '';
    preset.fromGlobalRev = json.fromGlobalRev || 0;
    return preset;
  }

  toJSON(): ICharacterPreset {
    return {
      name: this.name,
      characterPrompt: this.characterPrompt,
      characterUC: this.characterUC,
      backgroundPrompt: this.backgroundPrompt,
      vibes: this.vibes.map((v) => v.toJSON()),
      characterReferences: this.characterReferences.map((r) => r.toJSON()),
      // 파일명 옵션 저장 (빈 문자열이면 undefined로 저장하여 JSON 크기 최소화)
      filenamePrefix: this.filenamePrefix || undefined,
      filenameSuffix: this.filenameSuffix || undefined,
      representativeImage: this.representativeImage || undefined,
      fromGlobalId: this.fromGlobalId || undefined,
      fromGlobalRev: this.fromGlobalRev || undefined,
    };
  }
}
