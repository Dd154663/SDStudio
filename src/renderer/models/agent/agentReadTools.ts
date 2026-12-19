// AI 에이전트 A0 — 읽기 도구 넷의 처리기(입력 검증·결과 만들기). 앱 상태는 deps 로만 받는다(agentRuntime.ts 가 실제 값을 넣음).
//
// 읽기 전용 보장: 이 파일은 deps 의 조회 함수만 부른다 — 세션 열기(sessionService.get: 로드·마이그레이션),
// 목록 다시 세우기(gameService.refreshList), 캐시 파일 쓰기(fetchImageSmall), 저장·persist·삭제, appState 변경 메서드를
// 부르지 않는다. 씬 객체에서도 읽기만 한다(toJSON 같은 직렬화도 쓰지 않고 필요한 칸만 직접 골라 담는다).
// 테스트: agentReadTools.test.ts(변경 함수 미호출), 소스 검사는 agentGuard.test.ts.
//
// A2 파트 1: 도구마다 parse(입력 검증)와 run(결과 만들기)으로 나눠 행동 정의(agentActions.ts)로 등록하고,
// 접속점 규칙·실행 순서(agentEndpoint.ts)와 관문(agentGate.ts)을 거친다. 바깥 동작(목록·결과·오류 문구)은 A0 와 같다.
//
// A2 파트 2: scene_read·옛 scene_detail 에 개정 번호(revision — agentRevision.ts)를, 씬 상세에 조합 정보·없는 조각을 더했고
// (기존 칸의 이름·뜻은 그대로), 새 읽기 셋(preset_read·piece_list·옛 prompt_preview)은 agentPromptTools.ts 에 있다.
// 2026-12-04 통폐합 1군: 씬 상세(names)·프롬프트 미리보기(names 하나 + preview)·씬 휴지통 목록(trash)은 scene_read 의 인자다.

import type { WordTag } from '../Tags';
import type { AgentProjectScope } from '../../../shared/agentSettings';
import { isComboVariant } from '../comboMode';
import { autocompleteTagCategory, trimAutocompleteWord } from '../promptAutocomplete';
import { resolutionMap } from '../../backends/imageGen';
import {
  ActionContext,
  ActionDef,
  ActionInputError,
  AgentPlatform,
  createActionRegistry,
  optInt,
  optString,
  readArgs,
} from './agentActions';
import {
  AgentToolResult,
  callEndpointAction,
  endpointToolList,
  findEndpointAction,
  toolError,
} from './agentEndpoint';
import { AgentPermissionMode, DEFAULT_AGENT_PERMISSION_MODE } from './agentPermission';
import {
  AGENT_RESULT_MAX_BYTES,
  AGENT_BATCH_MAX_BYTES,
  SCENE_INCLUDE_KEYS,
  SceneIncludeKey,
  AGENT_TOOL_DEFS,
  AgentToolName,
  PROMPT_PREVIEW_DEFAULT_LIMIT,
  PROMPT_PREVIEW_MAX_LIMIT,
  PRESET_NAME_MAX_LENGTH,
  SCENE_LIST_DEFAULT_LIMIT,
  SCENE_DETAIL_NAMES_MAX,
  SCENE_LIST_MAX_LIMIT,
  SCENE_NAME_MAX_LENGTH,
  TAG_CATEGORY_BY_NAME,
  TAG_QUERY_MAX_LENGTH,
  TAG_QUERIES_MAX,
  TAG_QUERIES_SIMILAR_DEFAULT,
  TAG_SEARCH_DEFAULT_LIMIT,
  TAG_SEARCH_MAX_LIMIT,
  TagCategoryName,
} from './agentToolDefs';
import {
  NO_PROJECT,
  okResult,
  pageTooLarge,
  sanitizeForAgent,
  sceneTypeOf,
  utf8ByteLength,
} from './agentReadShared';
import { createRevisionOf, revisionOfScene as sharedRevisionOfScene, sceneListRevisionOfSession } from './agentRevision';
import {
  globalPiecesOrEmpty,
  overviewCatalogFields,
  parsePresetDetail,
  presetDetail,
  promptPreview,
  REFERENCED_PIECES_OMITTED,
  referencedPiecesOf,
  stringsIn,
} from './agentPromptTools';
import type { PromptPreviewInput } from './agentPromptTools';
import type { AgentWriteOps } from './agentWriteShared';
import type { AgentConfirmRunner } from './agentActions';
import { AGENT_WRITE_ACTIONS } from './agentWriteTools';
import { PROMPT_SEARCH_DEF } from './agentPromptSearch';
import { PROMPT_REPLACE_DEF } from './agentPromptReplace';
import { SCENE_DELETE_DEF } from './agentSceneDelete';
import { parsePieceListRequest, pieceListRun } from './agentPieceBin';
import { parsePresetDetailRequest, presetDetailRun } from './agentPresetBin';
import { binListRead, parseBinListFields, TRASH_RESTORE_DEF } from './agentSceneTrash';
import type { BinListInput } from './agentSceneTrash';
import { PROJECT_LIST_DEF } from './agentProjectList';
import { PROJECT_OPEN_DEF } from './agentProjectOpen';
import { PROJECT_CREATE_DEF } from './agentProjectCreate';
import { PROJECT_FOLDER_DEF } from './agentProjectFolder';
import { JOB_CANCEL_DEF, JOB_STATUS_DEF } from './agentJobs';
import { PROJECT_BATCH_CREATE_DEF } from './agentProjectBatch';
import { SCENE_WRITE_DEF } from './agentSceneWrite';
import { CHARACTER_PRESET_WRITE_DEF } from './agentCharacterPresetWrite';
import { IMAGE_ATTACH_DEF, INPAINT_IMAGE_DEF } from './agentImageAttach';
import {
  accountFields,
  agentRemainingOfQueue,
  costPresetFor,
  pendingApprovalOfQueue,
  QUEUE_BLOCK_LEGEND,
  QUEUE_COST_NOTE,
  QUEUE_EDIT_DEF,
  QUEUE_NO_PORT,
  sceneCostFields,
  sceneQueueFields,
} from './agentQueueEdit';
import type { AgentQueuePort } from './agentQueueEdit';
import { agentRunOfQueue, QUEUE_RUN_DEF } from './agentQueueRun';
import type { AgentQueueRunPort } from './agentQueueRun';
import type { AgentJobsPort } from './agentJobs';
import { IMAGE_VIEW_DEF, parseSceneImageListFields, sceneImageList } from './agentImageView';
import type { AgentImageViewPort, SceneImageListInput } from './agentImageView';
import { IMAGE_MARK_DEF } from './agentImageMark';
import { IMAGE_USE_DEF } from './agentImageUse';
import { imageBinListRead, parseImageBinListFields } from './agentImageBin';
import type { ImageBinListInput } from './agentImageBin';

// ── 앱 상태를 보는 창(구조형 — 실제 클래스를 불러오지 않는다) ──

export interface AgentPieceView {
  id?: string;
  name?: string;
  prompt: string;
  characterPrompts?: readonly string[];
  enabled?: boolean;
}

export interface AgentSceneView {
  type: 'scene' | 'inpaint';
  name: string;
  resolution: string;
  resolutionWidth?: number;
  resolutionHeight?: number;
  mains: readonly string[];
  /** 씬의 이미지 순서(Scene.imageMap — 읽기만). 묶음 5 파트 2 delete 의 target: image 「즐겨찾기 빼고 전부」가 화면 우클릭과 같은 규칙(imageMap − mains)으로 쓴다 */
  imageMap?: readonly string[];
  slots?: readonly (readonly AgentPieceView[])[];
  meta?: ReadonlyMap<string, unknown>;
  // 생성 씬
  sceneUC?: string;
  sceneCharacterPrompts?: readonly any[];
  useSceneCharacterPrompts?: boolean;
  sceneCharacterPromptMode?: string;
  sceneCharacterUC?: string;
  sceneSeed?: number;
  // 변형 씬
  workflowType?: string;
  preset?: { toJSON?: () => unknown } | null;
  sceneRef?: string;
  sourceImage?: string;
  mirrorCropX?: number;
  comboMode?: unknown;
}

/** 프롬프트 조각 그룹(PieceLibrary) — 조각 하나 = 이름·글·multi(줄 하나 무작위). */
export interface AgentPieceLibraryView {
  name?: string;
  pieces: readonly { name: string; prompt: string; multi?: boolean }[];
}

export interface AgentSelectedWorkflowView {
  workflowType: string;
  presetName?: string;
}

export interface AgentSessionView {
  name: string;
  /** Session.id — 읽기만(발급은 SessionService 의 로드·등록 경로). */
  id?: string;
  scenes: ReadonlyMap<string, AgentSceneView>;
  inpaints: ReadonlyMap<string, AgentSceneView>;
  selectedWorkflow?: AgentSelectedWorkflowView;
  /** 작업 종류 → 그 종류의 그림체 프리셋 목록 */
  presets?: ReadonlyMap<string, readonly any[]>;
  /** 작업 종류 → 공용 값 */
  presetShareds?: ReadonlyMap<string, any>;
  extraPrompt?: string;
  /** 새 씬 기본 해상도(Session.newSceneResolution — 없으면 portrait). 쓰기는 preset_edit 의 new_scene_resolution(실행기 editWorkflow 안에서만) */
  newSceneResolution?: { resolution: string; width?: number; height?: number };
  /** 프로젝트 조각: 그룹 이름 → 그룹 */
  library?: ReadonlyMap<string, AgentPieceLibraryView>;
  /** 이 프로젝트의 캐릭터 프리셋: 이름 → 프리셋(Map 순서 = 화면 순서). 읽기만 — 쓰기는 실행기 applyCharacterPresetWrite 로만. */
  characterPresets?: ReadonlyMap<string, AgentCharacterPresetView>;
}

/** 프로젝트 캐릭터 프리셋(CharacterPreset)에서 읽는 칸. 바이브·레퍼런스·대표 이미지는 개수·있음만 쓴다. */
export interface AgentCharacterPresetView {
  name: string;
  characterPrompt: string;
  characterUC: string;
  backgroundPrompt: string;
  filenamePrefix?: string;
  filenameSuffix?: string;
  vibes?: readonly unknown[];
  characterReferences?: readonly unknown[];
  representativeImage?: string;
  fromGlobalId?: string;
  /** 불러온 글로벌의 바뀐 시각(같은 글로벌 사본이 그대로인지 — character_preset_write 의 import_global 미리보기만) */
  fromGlobalRev?: number;
}

/** 워크플로 정의(WorkFlowDef)에서 읽는 칸만. 변수 종류 'prompt' = addPromptVar 로 만든 프롬프트 칸. */
export interface AgentWorkflowDefView {
  title: string;
  i2i?: boolean;
  presetVars: readonly { name: string; type: string }[];
  sharedVars: readonly { name: string; type: string }[];
  /** 편집 칸 트리(WFIElement) — 화면 이름(label)을 여기서 읽는다 */
  editor?: unknown;
  innerEditor?: unknown;
  createPrompt?: unknown;
  createCharacterPrompts?: unknown;
}

export interface AgentCombinationSegmentView {
  columnIndex: number;
  piece: AgentPieceView;
}

/** 이미지생성 잡 조립(buildSDImageGenJob)의 결과 중 미리보기가 읽는 칸 */
export interface AgentImageGenJobView {
  uc: string;
  characterPrompts: readonly { prompt: unknown; uc?: string }[];
}

/** 씬 휴지통 기록 하나(trashService.getDeletedScenes 의 항목 모양) */
export interface AgentBinnedSceneView {
  /** 휴지통 안 이름(슬롯) — 되살리면 이 이름이 된다 */
  name: string;
  type: 'scene' | 'inpaint';
  /** 넣은 실제 시각(ms) */
  deletedAt: number;
  /** 지울 때의 이름(슬롯과 다를 때만 — 휴지통에 같은 이름이 이미 있었음) */
  originalName?: string;
  /** 에이전트가 넣었음(휴지통 표시) */
  byAgent?: true;
}

/**
 * 프로젝트 조각 휴지통 항목 하나(앱 쪽 models/agentPieceTrashApp.ts 가 화면 조각 휴지통과 같은 목록으로 읽어 준다 — 2026-12-08).
 * kind piece = 조각 하나(name = 조각 이름), group = 그룹 통째(name = 그룹 이름). pieces = 담긴 조각의 사본.
 */
export interface AgentPieceBinEntry {
  id: string;
  kind: 'piece' | 'group';
  /** 원래 그룹 이름 */
  group: string;
  name: string;
  /** 넣은 시각(ms) */
  deletedAt: number;
  pieces: readonly { name: string; prompt: string; multi?: boolean }[];
}

/** 조각 휴지통 복원 계획(앱 쪽 planPieceTrashRestore — 아무것도 바꾸지 않음) */
export interface AgentPieceBinPlan {
  /** 휴지통에 없는 id */
  missing: readonly string[];
  /** 같은 이름의 글이 든 조각과 부딪치는 조각(정책이 필요) */
  conflicts: readonly { itemId: string; group: string; piece: string }[];
  /** 같은 이름의 빈 조각이라 묻지 않고 채울 조각 */
  fills: readonly { itemId: string; group: string; piece: string }[];
  /** 없어서 다시 만들 그룹 */
  recreateGroups: readonly string[];
}

/**
 * 사전 세팅·로컬 캐릭터 프리셋 휴지통 항목 하나(앱 쪽 models/agentPresetTrashApp.ts 가 화면 휴지통과 같은 목록으로 읽어 준다 — 2026-12-12).
 * kind preset = 사전 세팅(workflowType 있음), characterPreset = 캐릭터 프리셋.
 */
export interface AgentPresetBinEntry {
  id: string;
  kind: 'preset' | 'characterPreset';
  name: string;
  workflowType?: string;
  /** 넣은 시각(ms) */
  deletedAt: number;
  /** 에이전트가 넣었는가 */
  byAgent: boolean;
}

/** 사전 세팅·캐릭터 프리셋 휴지통 복원 때 이름이 겹칠 항목(앱 쪽 planPresetTrashRestore — 아무것도 바꾸지 않음) */
export interface AgentPresetBinConflict {
  itemId: string;
  kind: 'preset' | 'characterPreset';
  workflowType?: string;
  name: string;
}

/**
 * 프로젝트 휴지통 기록 하나(앱 쪽 models/agentProjectTrashApp.ts 가 trashService.getDeletedProjects 로 읽어 준다 — 휴지통이 있는 삭제 1단계).
 * dir 은 신 배치 물리 폴더(같은 이름 공존을 가르는 내부 값 — 결과에 내지 않고 기록 번호의 재료로만), 구 배치는 없음.
 */
export interface AgentBinnedProjectView {
  name: string;
  /** 넣은 시각(ms — 기록이 없으면 0) */
  deletedAt: number;
  dir?: string;
  /** 씬 템플릿이었음(휴지통 기록의 템플릿 몫에서 값싸게 알 수 있을 때만) */
  sceneTemplate?: true;
}

/** 작업 공간의 폴더 하나(project_list — 사람 화면과 같은 순서로 온다) */
export interface AgentWorkspaceFolderView {
  path: string;
  /** 폴더 색(사람이 고른 것만 — 기본 색이면 없음) */
  color?: string;
  /** 폴더 기본 템플릿 지정 — 있으면 지정됨, name 은 템플릿을 찾았을 때만 */
  defaultTemplate?: { name?: string };
}

/**
 * 작업 공간 스냅숏(project_list — 앱 쪽 models/agentProjectListApp.ts 가 메모리에 이미 있는 값만 모아 새 배열로 준다).
 * 목록 재스캔·프로젝트 로드·저장은 하지 않는다.
 */
export interface AgentProjectListSnapshot {
  /** 프로젝트 목록 상태 — loading = 아직 한 번도 훑지 않음, error = 마지막 훑기 실패(직전 목록 유지) */
  listState: 'loading' | 'ready' | 'error';
  /** 프로젝트 이름(숨김 씬 템플릿 포함, 휴지통 제외) */
  names: readonly string[];
  /** 이름 → 폴더 경로(최상위면 없음 또는 빈 글자) */
  folderOf: Readonly<Record<string, string | null | undefined>>;
  /** 폴더(빈 폴더 포함, 사람 화면과 같은 순서) */
  folders: readonly AgentWorkspaceFolderView[];
  favorites: readonly string[];
  /** 씬 템플릿으로 지정된 이름 */
  sceneTemplates: readonly string[];
  /** 숨김 이름(사람의 프로젝트 목록·선택 화면에서 빠짐 — 숨김 씬 템플릿과 퀵 생성 전용 프로젝트) */
  hidden: readonly string[];
  /** 템플릿 지정 목록을 읽지 못한 상태(씬 템플릿·숨김·폴더 기본 템플릿 표시를 믿을 수 없음) */
  templatesUnavailable: boolean;
  /** 최근 연 프로젝트(최근 것 먼저) */
  recent: readonly string[];
  /** 이 창에 열린 프로젝트 이름 */
  current: string | null;
  /**
   * 프로젝트 템플릿(묶음 3 파트 3-5a — project_create 의 template 입력) — 사람의 템플릿 고르기 창과 같은 목록·순서(폴더 전용 사본 제외).
   * 메모리에 읽어 둔 것만(지연 로드를 부르지 않음). 없으면 빈 목록.
   */
  projectTemplates?: readonly { id: string; name: string }[];
  /** 프로젝트 템플릿 목록이 메모리에 있는가(false = 아직 읽지 않음 — projectTemplates 가 비어 있을 수 있음) */
  projectTemplatesLoaded?: boolean;
  /**
   * 전역 캐릭터 프리셋(묶음 3 파트 3-7 — project_batch_create 의 캐릭터 축) — 사람의 일괄 생성 탭과 같은 목록·순서, id·이름·프리셋 폴더만
   * (내용은 싣지 않음). 메모리에 읽어 둔 것만(읽기를 부르지 않음). listRevision 재료 아님. 없으면 빈 목록.
   */
  characterPresets?: readonly { id: string; name: string; folder?: string }[];
  /** 전역 캐릭터 프리셋 목록이 메모리에 있는가(false = 아직 읽지 않았거나 읽기 실패 — characterPresets 가 비어 있을 수 있음) */
  characterPresetsLoaded?: boolean;
  /** 글로벌 사전 세팅(preset_manage 의 import_global 입력) — id·이름만. 메모리에 읽어 둔 것만(읽기를 부르지 않음). listRevision 재료 아님 */
  stylePresets?: readonly { id: string; name: string }[];
  /** 글로벌 사전 세팅 목록이 메모리에 있는가(false = 아직 읽지 않았거나 읽기 실패 — stylePresets 가 비어 있을 수 있음) */
  stylePresetsLoaded?: boolean;
}

/**
 * project_open 이 거부한 사유(앱 쪽 models/agentProjectOpenApp.ts 가 돌려주고, 문구는 agentProjectOpen.ts 가 고른다).
 * 어느 사유든 화면(이 창에 열린 프로젝트)은 그대로다.
 */
export type AgentProjectOpenRefusal =
  /** 다른 project_open 이 아직 진행 중 */
  | 'in-progress'
  /** 프로젝트 목록(메모리)에 그 이름이 없음 */
  | 'not-found'
  /** 사람의 프로젝트 목록에 없는 내부 프로젝트(숨김인데 씬 템플릿이 아님 — 퀵 생성 전용) */
  | 'internal'
  /** 대상이나 이 창의 프로젝트가 이름 변경·이동·삭제·불러오기 중 */
  | 'busy'
  /** 확인·선택 창(에이전트 확인 창 포함)이 떠 있음 */
  | 'dialog'
  /** 화면을 막는 진행 창·내보내기 진행 표시가 떠 있음 */
  | 'progress'
  /** 씬 편집 창·인페인트 편집 창 등 씬 편집기가 열려 있음 */
  | 'scene-editor'
  /** 프롬프트 「크게 편집」 창이 열려 있음 */
  | 'large-editor'
  /** 글 입력 칸에 초점이 있음(열린 입력 세션 포함) */
  | 'typing'
  /** 사이클(순차) 생성이 실행·일시정지 중 */
  | 'cycling'
  /** 다른 SDStudio 창에 열려 있음(잠금) */
  | 'other-window'
  /** 잠금을 얻지 못함 */
  | 'lock-failed'
  /** 프로젝트를 불러오지 못함 */
  | 'load-failed'
  /** 기다리는 사이 사람이 이 창의 프로젝트를 바꿈 */
  | 'switched'
  /** 호출이 취소됨 */
  | 'cancelled';

/** project_open 의 앱 쪽 결과 */
/** 프로젝트 전환의 선택 사항 — ignoreTyping: 「입력 중」(열린 편집 세션·글 칸의 커서)만 넘어간다(「권한 무시」 모드, agentHumanIgnore.ts) */
export interface AgentProjectOpenOptions {
  ignoreTyping?: boolean;
}

export type AgentProjectOpenOutcome =
  | {
      ok: true;
      opened: string;
      /** 이전에 이 창에 열려 있던 프로젝트(없으면 null) */
      previous: string | null;
      /** 이미 이 창의 프로젝트였음(아무것도 하지 않음) */
      alreadyOpen: boolean;
      /** 씬 템플릿인지(알 수 없으면 없음) */
      sceneTemplate?: boolean;
      /** 연 뒤 이미지 목록 새로 읽기가 실패한 사유(전환은 성공) */
      refreshError?: string;
    }
  | { ok: false; refusal: AgentProjectOpenRefusal; detail?: string };

/** 시드 그룹 하나(한 종류 — 이름표 A·B… 는 탭마다, names = 그 그룹의 씬 이름(목록 순서)). id 는 내부 값(결과에 싣지 않음). */
export interface AgentSeedGroupView {
  id: string;
  label: string;
  names: readonly string[];
  hasSeed: boolean;
  /** 그룹 시드 값(있을 때만 — 화면 그룹 시드 입력의 값) */
  seed?: number;
}

/** 이 프로젝트의 씬 북마크(프로젝트당 하나) */
export interface AgentSceneBookmarkView {
  name: string;
  type: 'scene' | 'inpaint';
}

export interface AgentQueueView {
  running: boolean;
  done: number;
  total: number;
  /** 프로젝트(세션 이름)별 남은 장 수 */
  projectRemains: Readonly<Record<string, number>>;
  runningProject: string | null;
}

export interface AgentReadDeps {
  getSession(): AgentSessionView | undefined;
  /** 씬 카드 숫자와 같은 출처(gameService.getOutputs — 휴지통 제외). */
  getOutputs(session: AgentSessionView, scene: AgentSceneView): readonly string[];
  queue(): AgentQueueView;
  /**
   * A4 파트 3 — 그 씬에 남은 예약 장 수(대기 중 + 진행 중, taskQueueService.statsTasksFromScene 의 total − done — 씬 카드의 예약 배지와
   * 같은 출처, 읽기만). scene_rename 이 「예약이 걸린 씬」을 거부할 때 쓴다. 없으면 scene_rename 은 실행하지 않는다.
   */
  sceneQueueRemain?(session: AgentSessionView, scene: AgentSceneView): number;
  /**
   * 덩어리 1 파트 1-3 — 이 프로젝트의 씬 휴지통 기록(trashService.getDeletedScenes(프로젝트 이름) 그대로 — 메모리에 읽어 둔 trash.json 기록을
   * 읽기만, 폴더를 훑거나 파일을 쓰지 않는다. 시각은 실제 넣은 시각). 휴지통을 읽지 못했으면 던진다. 없으면 scene_read 의 trash·trash_restore 는
   * 실행하지 않는다.
   */
  sceneBin?(session: AgentSessionView): readonly AgentBinnedSceneView[];
  /**
   * 묶음 3 — 작업 공간의 프로젝트·폴더 스냅숏(읽기만 — 목록 재스캔·프로젝트 로드·저장 없음). 읽지 못했으면 던진다.
   * 없으면 project_list 는 실행하지 않는다.
   */
  projectList?(): AgentProjectListSnapshot;
  /** 그 호출의 프로젝트 열람 범위 단계(다리가 끼운다. 없으면 전체). 판정은 agentProjectScope.ts */
  projectScopeLevel?(): AgentProjectScope;
  /** 긴 조회가 끝날 때 설정에서 다시 읽는다. 읽지 못하면 결과를 숨긴다. */
  readProjectScope?(): Promise<AgentProjectScope | undefined>;
  /** 지금 실행의 저장 폴더 절대 경로(열람 범위가 제한된 동안 그 안쪽 경로의 이미지 읽기를 막는 데만 쓴다) */
  dataRoot?(): Promise<string>;
  /**
   * 묶음 3 — 그 프로젝트가 다른 SDStudio 창에 열려 있는가(잠금 조회 locked && !mine — 읽기만). project_list 가 돌려줄 쪽의
   * 이름에만 부른다. 던지면 그 항목은 「모름」(null). 없으면 모두 null.
   */
  projectOpenElsewhere?(name: string): Promise<boolean>;
  /**
   * 휴지통이 있는 삭제 1단계 — 프로젝트 휴지통 기록(앱 쪽 models/agentProjectTrashApp.ts — 사람의 프로젝트 휴지통 화면과 같은 조회, 읽기만).
   * 읽지 못했으면 던진다. 없으면 project_list 의 trash·delete/trash_restore 의 target: project 는 실행하지 않는다.
   */
  projectBin?(): Promise<readonly AgentBinnedProjectView[]>;
  /**
   * 이 프로젝트의 조각 휴지통(앱 쪽 models/agentPieceTrashApp.ts — 화면 조각 휴지통과 같은 목록, 최근 삭제 순, 읽기만). 2026-12-08.
   * 없으면 piece_list 의 trash·trash_restore 의 target: piece 는 실행하지 않는다.
   */
  pieceBin?(session: AgentSessionView): readonly AgentPieceBinEntry[];
  /** 조각 휴지통 복원 계획(같은 앱 쪽 파일 — 아무것도 바꾸지 않음). 없으면 trash_restore 의 target: piece 는 실행하지 않는다. */
  pieceBinPlan?(session: AgentSessionView, ids: readonly string[]): AgentPieceBinPlan;
  /**
   * 이 프로젝트의 사전 세팅·캐릭터 프리셋 휴지통(앱 쪽 models/agentPresetTrashApp.ts — 화면 휴지통과 같은 목록, 최근 삭제 순, 읽기만). 2026-12-12.
   * 없으면 preset_read 의 trash·trash_restore 의 target: preset·character_preset 은 실행하지 않는다.
   */
  presetBin?(session: AgentSessionView): readonly AgentPresetBinEntry[];
  /** 복원 때 이름이 겹칠 항목(같은 앱 쪽 파일 — 아무것도 바꾸지 않음, ids 순서대로 앞 항목이 차지할 이름도 셈) */
  presetBinPlan?(session: AgentSessionView, ids: readonly string[]): readonly AgentPresetBinConflict[];
  /**
   * 묶음 3 — 이 창에 열린 프로젝트를 그 이름의 프로젝트로 바꾼다(앱 쪽 models/agentProjectOpenApp.ts — 사람이 일하는 중·다른 창 잠금이면
   * 거부하고 화면을 그대로 둔다). 던지지 않고 결과로 답한다. 없으면 project_open 은 실행하지 않는다.
   */
  openProject?(name: string, signal?: AbortSignal, opts?: AgentProjectOpenOptions): Promise<AgentProjectOpenOutcome>;
  /**
   * 빈 곳 메우기 1차 — 그 종류의 시드 그룹(앱 쪽 models/agentSceneMarkApp.ts — 화면 메뉴와 같은 listSceneSeedGroups, 읽기만).
   * 없으면 scene_read 요약에 seedGroup 을 싣지 않고 scene_manage 의 seed_group·seed_ungroup 은 실행하지 않는다.
   */
  sceneSeedGroups?(session: AgentSessionView, type: 'scene' | 'inpaint'): readonly AgentSeedGroupView[];
  /**
   * 빈 곳 메우기 1차 — 이 프로젝트의 씬 북마크(전역 bookmarks.json — 앱 쪽 models/agentSceneMarkApp.ts, 읽기만). 없으면 undefined.
   * 없으면 project_overview 의 sceneBookmark 는 null, scene_manage 의 bookmark 는 실행하지 않는다.
   */
  sceneBookmark?(session: AgentSessionView): AgentSceneBookmarkView | undefined;
  /** config.modelVersion(읽기만). 모르면 undefined. */
  modelVersion(): Promise<string | undefined>;
  modelLabel(version: string): string | undefined;
  isV5Model(version: string | undefined): boolean;
  workflowTitle(type: string): string | undefined;
  searchTags(word: string, category?: number): Promise<WordTag[]>;
  lookupTag(word: string): Promise<WordTag | undefined>;
  // ── A2 파트 2(모두 조회 전용 — agentRuntime.ts 가 실제 함수를 넣는다) ──
  /** workFlowService.getDef — 정의 표 읽기. 모르는 종류면 undefined. */
  workflowDef(type: string): AgentWorkflowDefView | undefined;
  /** Session.getCommonSetup(flow) 의 [type, preset, shared] — 프리셋 찾기·공용 값 읽기만. */
  commonSetup(session: AgentSessionView, flow: AgentSelectedWorkflowView): { type: string; preset: any; shared: any };
  /** PromptService.combinationCount — 켜진 조각 수의 곱(빈 slots = 1, 켜진 것이 없는 열 = 0). */
  combinationCount(scene: AgentSceneView): number;
  /** PromptService.enumerateCombinations(scene, limit) — 생성 DFS 와 같은 순서, limit 개에서 멈춘다. */
  enumerateCombinations(scene: AgentSceneView, limit: number): readonly (readonly AgentCombinationSegmentView[])[];
  /** promptService.findMissingPieces — 씬이 참조하는데 없는 조각(부작용 없음). */
  findMissingPieces(session: AgentSessionView, scene: AgentSceneView): readonly { library: string; piece: string }[];
  /** globalPieceService.library — 이미 메모리에 있는 전역 조각(로드·저장 안 함). */
  globalPieceLibrary(): ReadonlyMap<string, AgentPieceLibraryView>;
  /**
   * 전역 조각 파일을 읽지 못해 쓰기가 막힌 상태인가(조회만 — 앱 쪽 models/agentPieceGlobalApp.ts). piece_edit 의 import_global·to_global 이
   * 거절 사유로 쓴다. 없으면(배선 전·가짜 deps) 확인할 수 없는 것으로 보고 두 op 를 거절한다.
   */
  globalPieceLoadFailed?(): boolean;
  /** workFlowService.createPrompts — 씬 편집 창 미리보기와 같은 함수(조합마다 PromptNode). */
  createPrompts(type: string, session: AgentSessionView, scene: AgentSceneView, preset: any, shared: any): Promise<readonly unknown[]>;
  /** workFlowService.createCharacterPrompts — 조합마다 캐릭터별 PromptNode. */
  createCharacterPrompts(
    type: string,
    session: AgentSessionView,
    scene: AgentSceneView,
    preset: any,
    shared: any,
  ): Promise<readonly (readonly unknown[])[]>;
  /** PromptService.lowerPromptNode — 노드를 최종 글자로(무작위 요소는 이때 고른다). */
  lowerPromptNode(node: unknown): string;
  /** PromptService.expandPieces — 네거티브처럼 노드를 거치지 않는 글의 조각 펼치기. */
  expandPieces(text: string, session: AgentSessionView, scene: AgentSceneView): string;
  /**
   * 이 작업 종류가 이미지생성 잡 조립(buildSDImageGenJob)을 쓰면 그 결과, 아니면 undefined.
   * 새 잡 객체를 만들 뿐 씬·프리셋·공용 값은 바꾸지 않는다(SDWorkFlow.ts).
   */
  buildImageGenJob(
    type: string,
    scene: AgentSceneView,
    prompt: unknown,
    characterPrompts: readonly unknown[],
    preset: any,
    shared: any,
  ): AgentImageGenJobView | undefined;
  /**
   * A2 파트 4 — 쓰기 도구의 실행기(묶음 편집 함수·쓰기 가능 판정 재료). 읽기 도구는 쓰지 않는다.
   * 실제 값은 agentWriteRuntime.ts 만 만든다. 없으면 쓰기 도구는 available 에서 멈춘다.
   */
  writer?: AgentWriteOps;
  /**
   * A3 파트 5 — 확인 모드(ask)의 확인 실행기(SDStudio 창에 확인 창을 띄움). 실제 값은 agentRuntime.ts 가 models/agentConfirmApp 에서
   * 넣는다. 없으면 확인 모드의 쓰기는 실행하지 않는다. 다리가 ctx.confirm 으로 옮긴다.
   */
  confirm?: AgentConfirmRunner;
  /**
   * 묶음 3 파트 3-6 — 긴 작업 등록부의 창(기록 읽기·기다리기·중단 요청 — models/agentJobsApp.ts). 실제 값은 agentRuntime.ts 가 넣는다.
   * 없으면 job_status·job_cancel 은 실행하지 않는다.
   */
  jobs?: AgentJobsPort;
  /**
   * 묶음 4 — 생성 예약 창(넣기·빼기·에이전트 몫 조회·비용 추정·마지막 계정 값 — models/agentQueueApp.ts). 실제 값은 agentRuntime.ts 가 넣는다.
   * 없으면 queue_edit 은 실행하지 않고, scene_read 의 cost 는 거부, 읽기의 에이전트 몫은 0·계정 칸은 null.
   */
  queueOps?: AgentQueuePort;
  /**
   * 시작 도구 묶음 — 생성 큐 시작·멈춤 창(models/agentQueueRunApp.ts). 실제 값은 agentRuntime.ts 가 넣는다.
   * 없으면 queue_run 은 실행하지 않고, project_overview 의 queue.agentRun 은 null.
   */
  queueRunOps?: AgentQueueRunPort;
  /**
   * 묶음 5 파트 1 — 생성 이미지 보기 창(이미지 폴더 경로·이미지 북마크·순위 읽기, 원본을 직접 읽어 캔버스로 줄인 JPEG·생성 정보 —
   * models/agentImageViewApp.ts, 파일·캐시를 쓰지 않음). 없으면 image_view 는 실행하지 않고, scene_read 의 images 는 폴더·북마크·순위 없이.
   */
  imageView?: AgentImageViewPort;
  /**
   * 묶음 5 파트 2 — 그 씬의 이미지 휴지통(앱 쪽 models/agentImageTrashApp.ts — 화면 휴지통 탭과 같은 getTrashImages, 읽기만. 시각은 실제 넣은 시각).
   * 읽지 못했으면 던진다. 없으면 scene_read 의 trash + names·trash_restore 의 target: image 는 실행하지 않는다.
   */
  imageBin?(session: AgentSessionView, scene: AgentSceneView): Promise<readonly AgentBinnedImageView[]>;
}

/** 이미지 휴지통 항목 하나(파일 이름·넣은 실제 시각·에이전트가 넣었는가) */
export interface AgentBinnedImageView {
  filename: string;
  deletedAt: number;
  byAgent?: boolean;
}

// ── 결과 모양(접속점 공용 — agentEndpoint.ts) ──

export type { AgentToolResult };
export { toolError, sanitizeForAgent, utf8ByteLength };

// ── 입력 검증(agentActions.ts 의 도우미) ──

const InputError = ActionInputError;


// ── 공용 조각 ──


function requireSession(deps: AgentReadDeps): AgentSessionView {
  const s = deps.getSession();
  if (!s) throw new InputError(NO_PROJECT);
  return s;
}

function scenesOf(session: AgentSessionView, type: 'scene' | 'inpaint'): AgentSceneView[] {
  return Array.from((type === 'scene' ? session.scenes : session.inpaints).values());
}

function resolutionOf(scene: AgentSceneView) {
  const preset = scene.resolution;
  const known = (resolutionMap as Record<string, { width: number; height: number }>)[preset];
  const width = scene.resolutionWidth ?? (known && known.width > 0 ? known.width : undefined);
  const height = scene.resolutionHeight ?? (known && known.height > 0 ? known.height : undefined);
  return { preset, ...(width ? { width } : {}), ...(height ? { height } : {}) };
}

/** 새 씬 기본 해상도 — 씬 해상도와 같은 모양({preset, width, height}) */
export function newSceneResolutionView(session: AgentSessionView) {
  const r = session.newSceneResolution;
  return resolutionOf({
    resolution: r?.resolution ?? 'portrait',
    ...(r?.resolution === 'custom' ? { resolutionWidth: r.width, resolutionHeight: r.height } : {}),
  } as AgentSceneView);
}

function countsOf(deps: AgentReadDeps, session: AgentSessionView, scene: AgentSceneView) {
  return { images: deps.getOutputs(session, scene).length, favorites: scene.mains.length };
}

// ── 1. 프로젝트 개요 ──

function parseProjectOverview(args: unknown): Record<string, never> {
  readArgs(args, []);
  return {};
}

async function projectOverview(
  _input: Record<string, never>,
  deps: AgentReadDeps,
  generation?: ActionContext<AgentReadDeps>['generation'],
): Promise<AgentToolResult> {
  const session = requireSession(deps);
  const sum = (type: 'scene' | 'inpaint') => {
    let images = 0;
    let favorites = 0;
    const list = scenesOf(session, type);
    for (const sc of list) {
      const c = countsOf(deps, session, sc);
      images += c.images;
      favorites += c.favorites;
    }
    return { count: list.length, images, favorites };
  };
  const q = deps.queue();
  let model: Record<string, unknown> | null = null;
  try {
    const v = await deps.modelVersion();
    if (v) model = { id: v, label: deps.modelLabel(v) ?? v };
  } catch {
    model = null;
  }
  // 씬 북마크(프로젝트당 하나 — 전역 파일) — 못 읽으면 null
  let sceneBookmark: AgentSceneBookmarkView | null = null;
  try {
    const b = deps.sceneBookmark?.(session);
    if (b) sceneBookmark = { name: b.name, type: b.type };
  } catch {
    sceneBookmark = null;
  }
  return okResult({
    project: session.name,
    // 읽지 않고 새로 만들 때 번호 자리에 넣는 표식(더하기만 하는 호출 — agentRevision.createRevisionOf)
    createRevision: createRevisionOf(session),
    sceneBookmark,
    scenes: sum('scene'),
    inpaints: sum('inpaint'),
    queue: {
      running: q.running,
      remainingTotal: Math.max(0, q.total - q.done),
      remainingThisProject: q.projectRemains[session.name] ?? 0,
      // 열람 범위가 제한된 동안에는 다른 프로젝트의 이름을 싣지 않는다(지금 프로젝트가 아니면 null)
      runningProject: deps.projectScopeLevel && q.runningProject !== session.name ? null : q.runningProject,
      // 묶음 4 — 큐 전체에서 에이전트(queue_edit)가 넣은 몫의 남은 장 수
      agentRemaining: agentRemainingOfQueue(deps),
      // 시작 도구 묶음 파트 4 — 300장을 넘어 사용자의 승인을 기다리는 보류(큐에 아직 없음). 없으면 null
      pendingApproval: pendingApprovalOfQueue(deps),
      // 시작 도구 묶음 — 생성 맡기기 스위치·지금 실행(누가 시작했나)·범위·한도·쓴 장수(queue_run). 창이 없으면 null
      agentRun: agentRunOfQueue(deps, generation),
    },
    model,
    // 새 씬 기본 해상도(씬 추가가 쓰는 값 — 없으면 portrait, sceneArrange.newSceneResolutionFields 와 같음). preset_edit 의 new_scene_resolution 으로 바꾼다
    newSceneResolution: newSceneResolutionView(session),
    // 묶음 4 — 마지막으로 받아 둔 V5 할당량·Anlas 잔액(새 NovelAI 요청 없음, 표시용 — 과금 허가 근거가 아님). 없으면 각각 null
    account: accountFields(deps),
    // 사전 세팅·캐릭터 프리셋·조각 그룹의 이름 목록과 읽는 도구(agentPromptTools.overviewCatalogFields — 메모리 값만)
    ...overviewCatalogFields(session, deps),
  }).result;
}

// ── 2. 씬 목록 ──

type SeedLabel = { label: string; seed?: number };

/** 목록 한 번의 씬 이름 → 시드 그룹 이름표·그룹 시드(그룹에 든 씬만 — 목록마다 한 번 계산). 못 읽으면 빈 표. */
function seedGroupLabelsOf(deps: AgentReadDeps, session: AgentSessionView, type: 'scene' | 'inpaint'): ReadonlyMap<string, SeedLabel> {
  try {
    const groups = deps.sceneSeedGroups?.(session, type) ?? [];
    return new Map(groups.flatMap((g) => g.names.map((n): [string, SeedLabel] => [n, { label: g.label, seed: g.seed }])));
  } catch {
    return new Map();
  }
}

function sceneSummary(deps: AgentReadDeps, session: AgentSessionView, scene: AgentSceneView, seedLabels?: ReadonlyMap<string, SeedLabel>) {
  // 목록 항목은 가볍게(2026-12-14): 종류는 답의 머리(type)에 한 번, 해상도는 이름만(직접 정한 크기일 때만 가로·세로)
  const full = resolutionOf(scene);
  const base: Record<string, unknown> = {
    name: scene.name,
    resolution: scene.resolution === 'custom' ? full : { preset: full.preset },
    ...countsOf(deps, session, scene),
  };
  if (scene.type === 'inpaint') {
    base.workflowType = scene.workflowType ?? '';
    const title = scene.workflowType ? deps.workflowTitle(scene.workflowType) : undefined;
    if (title) base.workflowTitle = title;
  } else {
    base.slotCount = scene.slots?.length ?? 0;
  }
  const seedGroup = seedLabels?.get(scene.name);
  if (seedGroup !== undefined) {
    base.seedGroup = seedGroup.label;
    // 그룹 시드 값(있을 때만 — scene_manage 의 seed_set·seed_clear 로 바꾼다)
    if (seedGroup.seed !== undefined) base.groupSeed = seedGroup.seed;
  }
  // 묶음 4 — 그 씬에 남은 예약(queued)과 그중 에이전트 몫(queuedByAgent). 0 이면 싣지 않는다
  for (const [k, v] of Object.entries(sceneQueueFields(deps, session, scene))) base[k] = v;
  base.revision = revisionOfScene(session, scene);
  return base;
}

/** 씬 개정 번호(agentRevision.ts — 저장하지 않고 지금 값에서 계산). 쓰기 도구도 같은 함수를 쓴다. */
export function revisionOfScene(session: AgentSessionView, scene: AgentSceneView): string {
  return sharedRevisionOfScene(session, scene);
}

/**
 * 씬 목록 번호(A4 파트 1 — agentRevision.sceneListRevision). 재료 = 그 종류 씬 Map 의 키 순서(get(name) 으로 찾는 키 = 화면 순서).
 * 구조를 고치는 도구가 같은 함수로 다시 계산해 대조한다.
 */
export function sceneListRevisionOf(session: AgentSessionView, type: 'scene' | 'inpaint'): string {
  return sceneListRevisionOfSession(session, type);
}

/** 조합 읽는 법 — 씬마다 되풀이하지 않고 답의 머리(slotsNote)에 한 번만 싣는다(2026-12-14 토큰 줄이기). */
const COMBINATION_NOTE =
  'slots의 바깥 배열 = 조합 열, 안쪽 배열 = 그 열의 대안 조각입니다. 조각에 enabled가 없으면 켜진 것입니다(꺼진 조각만 enabled: false). 열마다 켜진 조각을 하나씩 선택해 이은 조합 하나가 각각 한 장의 프롬프트가 됩니다(combination.total = 열마다 켜진 수의 곱, 켜진 조각이 없는 열이 있으면 0, 열이 없으면 1).';

/** 조합 정보 — 생성 씬과 조합을 쓰는 변형 씬(미러·조합 모드). 조합을 쓰지 않는 변형 씬은 null. */
function combinationOf(deps: AgentReadDeps, scene: AgentSceneView) {
  if (scene.type === 'inpaint' && !isComboVariant(scene)) return null;
  // 열마다의 조각 수·켜진 수는 slots 에서 셀 수 있어 싣지 않는다(2026-12-14). 읽는 법은 답의 머리(slotsNote)에 한 번
  return { total: deps.combinationCount(scene) };
}

interface SceneSummaryListInput {
  type: 'scene' | 'inpaint';
  offset: number;
  limit: number;
  query: string | undefined;
  /** 묶음 4 — 씬별 예약 비용(queue_edit 의 넣기와 같은 판정). preset = 생성 씬이 쓸 사전 세팅(생략 = 지금 고른 것) */
  cost?: boolean;
  preset?: string;
}

/**
 * scene_read 의 네 가지 부르는 법(2026-12-04 통폐합 1군) — 요약 목록 / names = 상세(옛 scene_detail) / names 하나 + preview = 프롬프트
 * 미리보기(옛 prompt_preview) / trash = 씬 휴지통 목록(옛 trash_list). 갈래마다 속 처리기는 종전 그대로다.
 */
type SceneListInput =
  | ({ mode: 'list' } & SceneSummaryListInput)
  | { mode: 'detail'; type: 'scene' | 'inpaint'; names: string[]; include?: SceneIncludeKey[] }
  | ({ mode: 'preview' } & PromptPreviewInput)
  | ({ mode: 'trash' } & BinListInput)
  | ({ mode: 'images' } & SceneImageListInput)
  | ({ mode: 'imageTrash' } & ImageBinListInput);

const notTogether = (a: string, b: string) => new InputError(`${a}와 ${b}는 함께 쓸 수 없습니다.`);

function optFlag(obj: Record<string, unknown>, key: string): boolean {
  const v = obj[key];
  if (v === undefined) return false;
  if (typeof v !== 'boolean') throw new InputError(`${key}는 true 또는 false여야 합니다.`);
  return v;
}

/** include(읽을 칸 묶음) — 생략 = 전부(undefined). 빈 배열·모르는 값은 거절한다. */
function sceneIncludeOf(raw: unknown): SceneIncludeKey[] | undefined {
  if (raw === undefined) return undefined;
  const known = SCENE_INCLUDE_KEYS as readonly string[];
  if (!Array.isArray(raw) || raw.length === 0 || raw.some((v) => typeof v !== 'string' || !known.includes(v))) {
    throw new InputError(`include는 ${known.join('·')} 중 하나 이상의 배열이어야 합니다(생략 = 전부).`);
  }
  return known.filter((k) => raw.includes(k)) as SceneIncludeKey[];
}

/** names(1~SCENE_DETAIL_NAMES_MAX 개의 씬 이름) — 같은 이름을 두 번 주면 한 번만(준 순서 그대로) */
function sceneNamesOf(list: unknown): string[] {
  if (!Array.isArray(list) || list.length === 0) throw new InputError('names는 1개 이상의 씬 이름 배열이어야 합니다.');
  if (list.length > SCENE_DETAIL_NAMES_MAX) {
    throw new InputError(`names는 한 번에 ${SCENE_DETAIL_NAMES_MAX}개까지입니다. 나눠서 부르세요.`);
  }
  for (const n of list) {
    if (typeof n !== 'string' || n.length === 0 || n.length > SCENE_NAME_MAX_LENGTH) {
      throw new InputError(`names의 항목은 1~${SCENE_NAME_MAX_LENGTH}자의 씬 이름이어야 합니다.`);
    }
  }
  return (list as string[]).filter((n, i, all) => all.indexOf(n) === i);
}

function parseSceneList(args: unknown): SceneListInput {
  const obj = readArgs(args, ['type', 'query', 'offset', 'limit', 'names', 'preview', 'trash', 'cost', 'preset', 'images', 'include']);
  const preview = optFlag(obj, 'preview');
  const trash = optFlag(obj, 'trash');
  // 묶음 5 파트 1 — images: true + names = 그 씬들의 이미지 파일 목록(agentImageView.sceneImageList)
  if (optFlag(obj, 'images')) {
    for (const k of ['trash', 'preview', 'cost', 'query', 'preset', 'include']) if (obj[k] !== undefined) throw notTogether('images', k);
    if (obj.names === undefined) throw new InputError('images는 names(씬 이름)와 함께 써야 합니다.');
    return { mode: 'images', ...parseSceneImageListFields(obj, sceneNamesOf(obj.names)) };
  }
  // 묶음 4 — cost(예약 비용)는 목록 방식에서만, preset 은 cost 와 함께만
  const cost = optFlag(obj, 'cost');
  if (cost && (trash || obj.names !== undefined || preview)) throw new InputError('cost는 목록(names·preview·trash 없이)에서만 씁니다.');
  if (obj.preset !== undefined && !cost) throw new InputError('preset은 cost: true와 함께만 씁니다.');
  const hasNames = obj.names !== undefined;
  if (trash) {
    if (obj.include !== undefined) throw notTogether('trash', 'include');
    if (obj.query !== undefined) throw notTogether('trash', 'query');
    if (preview) throw notTogether('trash', 'preview');
    // 묶음 5 파트 2 — trash + names = 그 씬들의 이미지 휴지통(agentImageBin.imageBinListRead)
    if (hasNames) return { mode: 'imageTrash', ...parseImageBinListFields(obj, sceneNamesOf(obj.names)) };
    return { mode: 'trash', ...parseBinListFields(obj) };
  }
  if (hasNames) {
    if (obj.query !== undefined) throw notTogether('names', 'query');
    if (obj.offset !== undefined) throw notTogether('names', 'offset');
    const type = sceneTypeOf(obj);
    const names = sceneNamesOf(obj.names);
    if (preview) {
      if (obj.include !== undefined) throw notTogether('preview', 'include');
      if (names.length > 1) throw new InputError('preview는 names에 씬 하나만 넣어 부르세요(씬 둘 이상은 함께 쓸 수 없습니다).');
      const limit = optInt(obj, 'limit', PROMPT_PREVIEW_DEFAULT_LIMIT, 1, PROMPT_PREVIEW_MAX_LIMIT);
      return { mode: 'preview', type, name: names[0], limit };
    }
    if (obj.limit !== undefined) throw new InputError('names와 limit은 함께 쓸 수 없습니다(limit은 목록·휴지통·preview에서만 씁니다).');
    const include = sceneIncludeOf(obj.include);
    return { mode: 'detail', type, names, ...(include ? { include } : {}) };
  }
  if (obj.include !== undefined) throw new InputError('include는 상세(names)에서만 씁니다.');
  if (preview) throw new InputError('preview는 names(씬 하나)와 함께 써야 합니다.');
  const type = sceneTypeOf(obj);
  const offset = optInt(obj, 'offset', 0, 0, Number.MAX_SAFE_INTEGER);
  const limit = optInt(obj, 'limit', SCENE_LIST_DEFAULT_LIMIT, 1, SCENE_LIST_MAX_LIMIT);
  const query = optString(obj, 'query', SCENE_NAME_MAX_LENGTH)?.trim().toLowerCase();
  const preset = optString(obj, 'preset', PRESET_NAME_MAX_LENGTH);
  if (preset !== undefined && preset.length === 0) throw new InputError('preset이 비었습니다.');
  return { mode: 'list', type, offset, limit, query, ...(cost ? { cost: true } : {}), ...(preset !== undefined ? { preset } : {}) };
}

async function sceneListRun(input: SceneListInput, deps: AgentReadDeps): Promise<AgentToolResult> {
  switch (input.mode) {
    case 'detail':
      return sceneDetailMany({ type: input.type, names: input.names, include: input.include }, deps, requireSession(deps));
    case 'preview':
      return promptPreview({ type: input.type, name: input.name, limit: input.limit }, deps);
    case 'trash':
      return binListRead({ type: input.type, offset: input.offset, limit: input.limit }, deps);
    case 'images':
      return sceneImageList(input, deps);
    case 'imageTrash':
      return imageBinListRead(input, deps);
    default:
      return sceneList(input, deps);
  }
}

async function sceneList(input: SceneSummaryListInput, deps: AgentReadDeps): Promise<AgentToolResult> {
  const { type, offset, limit, query } = input;
  const session = requireSession(deps);
  let list = scenesOf(session, type);
  // 목록 번호(A4 파트 1)는 검색·쪽 나누기 전의 그 종류 전체 목록 기준
  const listRevision = sceneListRevisionOf(session, type);
  if (query) list = list.filter((s) => s.name.toLowerCase().includes(query));
  const page = list.slice(offset, offset + limit);
  const nextOffset = offset + page.length < list.length ? offset + page.length : null;
  const seedLabels = seedGroupLabelsOf(deps, session, type);
  // 묶음 4 — cost: 씬마다 queue_edit 의 넣기와 같은 판정(judgeSceneForQueue)으로 등급·장당 레퍼런스 Anlas. 부스트 참여 조회 없음(새 요청 없음)
  let costOf: ((s: AgentSceneView) => Record<string, unknown>) | undefined;
  if (input.cost) {
    if (!deps.queueOps) throw new InputError(QUEUE_NO_PORT);
    const picked = costPresetFor(session, type, input.preset);
    if ('problem' in picked) throw new InputError(picked.problem);
    const est = await deps.queueOps.begin({ boost: false });
    costOf = (s) => sceneCostFields(deps, est, session, s, picked.name);
  }
  const { result, bytes } = okResult({
    project: session.name,
    type,
    total: list.length,
    offset,
    nextOffset,
    items: page.map((s) => (costOf ? { ...sceneSummary(deps, session, s, seedLabels), ...costOf(s) } : sceneSummary(deps, session, s, seedLabels))),
    listRevision,
    ...(costOf ? { costNote: `${QUEUE_COST_NOTE} ${QUEUE_BLOCK_LEGEND}` } : {}),
  });
  if (bytes > AGENT_RESULT_MAX_BYTES) return pageTooLarge(bytes, limit, offset);
  return result;
}

// ── 3. 씬 상세 ──

function slotsOf(scene: AgentSceneView) {
  return (scene.slots ?? []).map((slot) =>
    slot.map((p) => ({
      ...(p.id ? { id: p.id } : {}),
      ...(p.name ? { name: p.name } : {}),
      prompt: p.prompt,
      ...(p.characterPrompts && p.characterPrompts.length > 0
        ? { characterPrompts: [...p.characterPrompts] }
        : {}),
      // 켜진 조각에는 싣지 않는다(읽는 법은 답의 slotsNote — scene_write 도 없으면 켜짐으로 받는다)
      ...(p.enabled === false ? { enabled: false } : {}),
    })),
  );
}

/**
 * 씬 하나의 상세(답의 items 한 칸). 프로젝트·종류는 답의 머리에 한 번만 있다(항목마다 되풀이하지 않는다 — 2026-12-14).
 * include = 읽을 칸 묶음(생략 = 전부). 고른 묶음의 칸은 비어 있어도 싣는다(안 읽은 것과 빈 것을 가리게).
 * 이름·개정 번호와, 있을 때의 missingPieces 는 늘 싣는다.
 */
function sceneDetailData(
  deps: AgentReadDeps,
  session: AgentSessionView,
  scene: AgentSceneView,
  include?: readonly SceneIncludeKey[],
) {
  const has = (k: SceneIncludeKey) => !include || include.includes(k);
  const missing = deps.findMissingPieces(session, scene).map((m) => ({
    library: m.library,
    piece: m.piece,
    reference: `<${m.library}.${m.piece}>`,
  }));
  const out: Record<string, unknown> = { name: scene.name };
  if (has('settings')) out.resolution = resolutionOf(scene);
  if (has('stats')) out.counts = countsOf(deps, session, scene);
  if (has('slots')) out.slots = slotsOf(scene);
  if (has('settings')) {
    const meta = scene.meta && scene.meta.size > 0 ? sanitizeForAgent(scene.meta, 'meta') : undefined;
    if (meta) out.meta = meta;
  }
  out.revision = revisionOfScene(session, scene);
  if (has('stats')) out.combination = combinationOf(deps, scene);
  if (missing.length > 0) out.missingPieces = missing;
  if (scene.type === 'scene') {
    if (has('negative')) {
      out.sceneUC = scene.sceneUC ?? '';
      out.sceneCharacterUC = scene.sceneCharacterUC ?? '';
    }
    if (has('characters')) {
      out.sceneCharacterPromptMode = scene.sceneCharacterPromptMode ?? null;
      out.useSceneCharacterPrompts = !!scene.useSceneCharacterPrompts;
      out.sceneCharacterPrompts = sanitizeForAgent(scene.sceneCharacterPrompts ?? []);
    }
    if (has('settings') && scene.sceneSeed !== undefined) out.sceneSeed = scene.sceneSeed;
    return out;
  }
  if (has('settings')) {
    const title = scene.workflowType ? deps.workflowTitle(scene.workflowType) : undefined;
    out.workflowType = scene.workflowType ?? '';
    if (title) out.workflowTitle = title;
    if (scene.sceneRef) out.sceneRef = scene.sceneRef;
    out.hasSourceImage = !!scene.sourceImage;
    if (scene.mirrorCropX != null) out.mirrorCropX = scene.mirrorCropX;
    if (scene.comboMode) out.comboMode = sanitizeForAgent(scene.comboMode);
  }
  // 변형 씬의 프롬프트·네거티브·값은 사전 세팅 한 덩어리에 있다 — 글이나 설정을 고르면 함께 싣는다
  if (has('settings') || has('slots') || has('negative') || has('characters')) {
    out.preset = scene.preset && typeof scene.preset.toJSON === 'function' ? sanitizeForAgent(scene.preset.toJSON(), 'preset') : null;
  }
  return out;
}

/** 씬 상세에서 프롬프트 글이 드는 칸(참조 조각을 찾는 곳 — 조합 조각·네거티브·캐릭터 프롬프트, 변형 씬은 사전 세팅) */
const SCENE_TEXT_KEYS = ['slots', 'sceneUC', 'sceneCharacterPrompts', 'sceneCharacterUC', 'preset'] as const;

export const SCENE_DETAIL_NOT_INCLUDED_NOTE =
  '결과 크기 상한 때문에 notIncluded의 씬은 이번에 싣지 않았습니다 — 그 이름들로 scene_read(names)를 다시 부르세요.';

/**
 * 씬 상세(scene_read 의 names — 씬 하나여도 이 모양) — 준 순서대로 싣다가 크기 상한을 넘게 되면 멈추고 나머지 이름을 notIncluded 로
 * (조용히 자르지 않음).
 */
function sceneDetailMany(
  input: { type: 'scene' | 'inpaint'; names: string[]; include?: readonly SceneIncludeKey[] },
  deps: AgentReadDeps,
  session: AgentSessionView,
): AgentToolResult {
  const { type, names, include } = input;
  const map = type === 'scene' ? session.scenes : session.inpaints;
  // 하나짜리 상한은 그대로(큰 씬 하나도 읽힌다), 여러 개를 묶을 때는 낮은 상한(넘으면 notIncluded 로 이어 읽기)
  const singleLimit = AGENT_RESULT_MAX_BYTES * 4;
  const limitFor = (count: number) => (count > 1 ? AGENT_BATCH_MAX_BYTES : singleLimit);
  const wantPieces = !include || include.includes('pieces');
  const found = names.filter((n) => map.has(n));
  const notFound = names.filter((n) => !map.has(n));
  let items: Record<string, unknown>[] = [];
  let notIncluded: string[] = [];
  const global = globalPiecesOrEmpty(deps);
  // 참조는 답에 실은 글이 아니라 씬의 원본 글에서 찾는다(pieces 만 골라도 조각 글이 나오게)
  const textKeys = SCENE_TEXT_KEYS as readonly string[];
  const textsOf = (it: Record<string, unknown>) => {
    if (!include || !textKeys.some((k) => it[k] === undefined)) return it;
    return sceneDetailData(deps, session, map.get(it.name as string) as AgentSceneView);
  };
  const build = (list: Record<string, unknown>[], rest: string[]) => {
    const head = {
      project: session.name,
      type,
      // 조합 읽는 법은 slots 를 실을 때 한 번만
      ...(list.some((it) => it.slots !== undefined) ? { slotsNote: COMBINATION_NOTE } : {}),
      items: list,
      notFound,
      notIncluded: rest,
      ...(rest.length > 0 ? { note: SCENE_DETAIL_NOT_INCLUDED_NOTE } : {}),
    };
    if (!wantPieces) return okResult(head);
    // 실은 씬들의 글이 참조하는 조각의 실제 글(답 전체에서 한 번씩). 없는 조각은 각 씬의 missingPieces 가 알리므로 빼고
    const referenced = referencedPiecesOf(
      stringsIn(list.map((it) => SCENE_TEXT_KEYS.map((k) => textsOf(it)[k]))),
      session.library,
      global,
      new Set(list.flatMap((it) => ((it.missingPieces as { reference: string }[] | undefined) ?? []).map((m) => m.reference))),
    );
    if (!referenced) return okResult(head);
    const full = okResult({ ...head, referencedPieces: referenced });
    // 조각 글 때문에 상한을 넘으면 씬을 덜 싣는 대신 조각 글을 빼고 표시만
    return full.bytes <= limitFor(list.length) ? full : okResult({ ...head, referencedPieces: REFERENCED_PIECES_OMITTED });
  };
  for (let i = 0; i < found.length; i++) {
    const scene = map.get(found[i]) as AgentSceneView;
    const item = sceneDetailData(deps, session, scene, include);
    const next = items.concat([item]);
    // 첫 씬이 혼자 상한을 넘으면 오류(옛 단일 씬 상세와 같은 문구)
    if (items.length === 0) {
      const { bytes } = okResult(item);
      if (bytes > singleLimit) {
        return toolError(`이 씬의 값이 약 ${Math.ceil(bytes / 1000)}KB로 너무 커서 보내지 않았습니다. (Scene detail too large.)`);
      }
    } else if (build(next, found.slice(i + 1)).bytes > limitFor(next.length)) {
      // 남은 이름까지 notIncluded 로 실었을 때도 상한 안이어야 한다(그 목록도 결과의 일부)
      notIncluded = found.slice(i);
      break;
    }
    items = next;
  }
  return build(items, notIncluded).result;
}

// ── 4. 태그 찾기 ──

const CATEGORY_NAME_BY_NUMBER: Record<number, TagCategoryName> = Object.fromEntries(
  Object.entries(TAG_CATEGORY_BY_NAME).map(([k, v]) => [v, k as TagCategoryName]),
);

function redirectOf(tag: WordTag): string | undefined {
  const r = typeof tag.redirect === 'string' ? tag.redirect.trim() : '';
  return r && r !== 'null' ? r : undefined;
}

interface TagSearchInput {
  word: string;
  category: number | undefined;
  limit: number;
  /** queries 로 부른 묶음(2026-12-14) — 있으면 낱말마다 정확히 맞는 것 + 비슷한 것 limit 개 */
  batch?: { raw: string; word: string; category: number | undefined }[];
}

function parseTagSearch(args: unknown): TagSearchInput {
  const obj = readArgs(args, ['query', 'queries', 'category', 'limit']);
  const categoryName = obj.category;
  if (categoryName !== undefined && !(typeof categoryName === 'string' && categoryName in TAG_CATEGORY_BY_NAME)) {
    throw new InputError(`category는 ${Object.keys(TAG_CATEGORY_BY_NAME).join('·')} 중 하나여야 합니다.`);
  }
  // 자동완성과 같은 규칙: 가중치·괄호·artist: 장식을 벗긴 말로 찾고, artist: 로 시작하면 작가 분류.
  const categoryOf = (raw: string) =>
    categoryName !== undefined ? TAG_CATEGORY_BY_NAME[categoryName as TagCategoryName] : autocompleteTagCategory(raw);
  if (obj.queries !== undefined) {
    if (obj.query !== undefined) throw new InputError('query와 queries는 함께 쓸 수 없습니다.');
    const list = obj.queries;
    if (!Array.isArray(list) || list.length < 1 || list.length > TAG_QUERIES_MAX) {
      throw new InputError(`queries는 낱말 1~${TAG_QUERIES_MAX}개의 배열이어야 합니다.`);
    }
    const seen = new Set<string>();
    let batch: NonNullable<TagSearchInput['batch']> = [];
    for (const item of list) {
      if (typeof item !== 'string' || !item.trim() || item.length > TAG_QUERY_MAX_LENGTH) {
        throw new InputError(`queries의 낱말은 1~${TAG_QUERY_MAX_LENGTH}자의 글이어야 합니다.`);
      }
      const word = trimAutocompleteWord(item);
      if (!word) throw new InputError(`queries의 '${item}'은 찾을 말이 비었습니다.`);
      const category = categoryOf(item);
      // 같은 낱말은 한 번만 찾는다
      const key = `${category ?? ''}:${word.toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      batch = batch.concat([{ raw: item, word, category }]);
    }
    const limit = optInt(obj, 'limit', TAG_QUERIES_SIMILAR_DEFAULT, 1, TAG_SEARCH_MAX_LIMIT);
    return { word: '', category: undefined, limit, batch };
  }
  const raw = optString(obj, 'query', TAG_QUERY_MAX_LENGTH);
  if (!raw || !raw.trim()) throw new InputError(`query(낱말 하나) 또는 queries(낱말 여러 개)가 필요합니다. query는 1~${TAG_QUERY_MAX_LENGTH}자.`);
  const limit = optInt(obj, 'limit', TAG_SEARCH_DEFAULT_LIMIT, 1, TAG_SEARCH_MAX_LIMIT);
  const word = trimAutocompleteWord(raw);
  if (!word) throw new InputError('찾을 말이 비었습니다.');
  return { word, category: categoryOf(raw), limit };
}

const sameTagName = (a: string, b: string) => a.toLowerCase().replace(/_/g, ' ') === b.toLowerCase().replace(/_/g, ' ');

/**
 * 묶음 찾기(queries) — 낱말마다 { query, exact(정확히 맞는 태그, 없으면 null), similar(비슷한 태그 이름·게시물 수) }.
 * 찾는 데 실패한 낱말은 failed: true(사전에 없는 것과 구분 — 그 낱말만 다시 부르면 된다).
 */
async function tagSearchBatch(input: TagSearchInput, deps: AgentReadDeps): Promise<Record<string, unknown>[]> {
  let out: Record<string, unknown>[] = [];
  for (const q of input.batch ?? []) {
    let found: WordTag[];
    try {
      // eslint-disable-next-line no-await-in-loop
      found = ((await deps.searchTags(q.word, q.category)) ?? []).filter(
        (t) => q.category === undefined || t.category === q.category,
      );
    } catch {
      out = out.concat([{ query: q.raw, failed: true }]);
      continue;
    }
    // 정확히 맞는 태그는 따로 조회한다(검색은 인기 순 앞쪽만 돌려줘 정확한 이름이 빠질 수 있다). 조회가 안 되면 검색 결과에서 찾는다
    let hit: WordTag | undefined;
    let lookupFailed = false;
    const lower = q.word.toLowerCase();
    for (const c of Array.from(new Set([q.word, lower, lower.replace(/_/g, ' '), lower.replace(/ /g, '_')]))) {
      try {
        // eslint-disable-next-line no-await-in-loop
        const row = await deps.lookupTag(c);
        if (row && (q.category === undefined || row.category === q.category)) {
          hit = row;
          break;
        }
      } catch {
        lookupFailed = true;
      }
    }
    hit = hit ?? found.find((t) => sameTagName(t.word, q.word));
    let exact: Record<string, unknown> | null = null;
    if (hit) {
      const alias = redirectOf(hit);
      exact = {
        name: hit.word,
        category: CATEGORY_NAME_BY_NUMBER[hit.category] ?? String(hit.category),
        posts: hit.freq,
        ...(alias ? { aliasOf: alias } : {}),
      };
    }
    out = out.concat([
      {
        query: q.raw,
        // 조회가 안 됐고 검색 결과에도 없으면 「없다」가 아니라 「확인 못 함」
        ...(!hit && lookupFailed ? { failed: true } : { exact }),
        similar: found
          .filter((t) => !hit || !sameTagName(t.word, hit.word))
          .slice(0, input.limit)
          .map((t) => ({ name: t.word, posts: t.freq })),
      },
    ]);
  }
  return out;
}

async function tagSearch(input: TagSearchInput, deps: AgentReadDeps): Promise<AgentToolResult> {
  if (input.batch) {
    const results = await tagSearchBatch(input, deps);
    let v: string | undefined;
    try {
      v = await deps.modelVersion();
    } catch {
      v = undefined;
    }
    return okResult({
      dictionary: deps.isV5Model(v) ? 'v5' : 'v4.5-and-earlier',
      results,
      note: 'exact가 null이면 사전에 그 이름이 없습니다(similar 참고). aliasOf가 있으면 그 대표 태그를 쓰세요. failed는 확인하지 못한 것입니다(없다는 뜻이 아님).',
    }).result;
  }
  const { word, category, limit } = input;
  const found = ((await deps.searchTags(word, category)) ?? []).filter(
    (t) => category === undefined || t.category === category,
  );
  const results = [];
  for (const tag of found.slice(0, limit)) {
    const alias = redirectOf(tag);
    const item: Record<string, unknown> = {
      name: tag.word,
      category: CATEGORY_NAME_BY_NUMBER[tag.category] ?? String(tag.category),
      posts: tag.freq,
    };
    if (alias) {
      const canonical = await deps.lookupTag(alias).catch(() => undefined);
      item.aliasOf = alias;
      if (canonical) item.aliasPosts = canonical.freq;
    }
    results.push(item);
  }
  let version: string | undefined;
  try {
    version = await deps.modelVersion();
  } catch {
    version = undefined;
  }
  return okResult({
    query: word,
    ...(category !== undefined ? { category: CATEGORY_NAME_BY_NUMBER[category] } : {}),
    dictionary: deps.isV5Model(version) ? 'v5' : 'v4.5-and-earlier',
    results,
    note:
      results.length === 0
        ? '사전에서 찾지 못했습니다. 다른 표기(영문 밑줄 없이 띄어쓰기 등)로 다시 찾아보세요.'
        : '별칭(aliasOf)이면 대표 태그를 쓰세요. posts는 게시물 수입니다.',
  }).result;
}

// ── 묶음: 행동 정의와 등록부 ──

type ReadActionDef<I> = ActionDef<I, AgentToolResult, AgentReadDeps>;

/** 읽기 행동 하나. 이름·제목·설명·스키마는 agentToolDefs.ts 의 표 그대로(설치된 확장의 도구 목록 사본과 같게). */
function readAction<I>(
  name: AgentToolName,
  parse: (args: unknown) => I,
  run: (input: I, deps: AgentReadDeps) => Promise<AgentToolResult>,
): ReadActionDef<I> {
  const meta = AGENT_TOOL_DEFS.find((d) => d.name === name);
  if (!meta) throw new Error(`agentToolDefs에 「${name}」이 없습니다.`);
  return {
    name: meta.name,
    title: meta.title,
    description: meta.description,
    inputSchema: meta.inputSchema,
    kind: 'read',
    humanConfirm: false,
    recovery: 'none-needed',
    parse,
    available: () => true,
    describe: () => `${meta.title} 읽기`,
    run: (input, ctx) => run(input, ctx.deps),
  };
}

/**
 * 실제 등록부: 아래 목록은 더한 순서대로 적혀 있고, 목록에 나가는 순서는 AGENT_TOOL_ORDER 가 정한다(2026-12-12).
 * (그 앞까지는: 읽기(AGENT_TOOL_NAMES 순서) 뒤에 쓰기 도구들(agentWriteTools.ts), 그 뒤에 나중에 더한 도구를 더한 순서대로.)
 * A4 파트 6 의 읽기 도구 prompt_search(agentPromptSearch.ts)는 쓰기 도구들 뒤에 둔다.
 * 2026-12-04 통폐합 1군 — 옛 scene_detail·prompt_preview·trash_list 는 scene_read 의 인자로, 옛 project_duplicate 는 project_create 의
 * 인자로 합쳐 등록부에서 뺐다(남은 도구의 상대 순서는 그대로, 옛 이름을 받는 별칭은 없다).
 */
/**
 * 도구가 목록에 나가는 순서 — 단일 출처(2026-12-12 도구 구조 정리 2).
 * 서버 안내문(mcpProtocol.ts)에서 도구 이름이 처음 나오는 차례와 같다: 읽기 → 프롬프트 글 → 구조 → 프로젝트 → 긴 작업 → 생성 →
 * 휴지통·표시. 처음에 이름만 싣는 호스트는 이 순서로 이름을 보여 준다.
 * 새 도구는 아래 등록 목록에 더하고 **이 표의 제 묶음 자리에도 적는다** — 한쪽에만 있으면 시작할 때 오류(orderedDefs).
 * 순서를 고정하는 테스트는 agentGate.test.ts 한 곳뿐이다(다른 테스트는 이름으로 찾는다).
 */
export const AGENT_TOOL_ORDER = [
  // 읽기
  'project_overview',
  'scene_read',
  'preset_read',
  'piece_list',
  'tag_search',
  'prompt_search',
  'project_list',
  'image_view',
  // 프롬프트 글
  'scene_prompt_edit',
  'preset_edit',
  'prompt_insert',
  'prompt_replace',
  // 구조
  'scene_slots_edit',
  'scene_write',
  'scene_manage',
  'scene_rename',
  'preset_manage',
  'character_preset_write',
  'image_attach',
  'inpaint_image',
  'image_derive',
  'piece_edit',
  // 프로젝트
  'project_open',
  'project_create',
  'project_batch_create',
  'project_manage',
  // 긴 작업
  'job_status',
  'job_cancel',
  // 생성
  'queue_edit',
  'queue_run',
  // 휴지통·표시
  'delete',
  'trash_restore',
  'image_mark',
] as const;

/** 등록 목록을 AGENT_TOOL_ORDER 의 차례로 놓는다. 표와 목록이 어긋나면(빠짐·남음) 시작할 때 오류. */
function orderedDefs<T extends { name: string }>(defs: readonly T[]): T[] {
  const order: readonly string[] = AGENT_TOOL_ORDER;
  const missing = order.filter((n) => !defs.some((d) => d.name === n));
  const extra = defs.filter((d) => !order.includes(d.name)).map((d) => d.name);
  if (missing.length > 0 || extra.length > 0) {
    throw new Error(`도구 순서 표(AGENT_TOOL_ORDER)와 등록 목록이 어긋납니다 — 표에만: ${missing.join(', ') || '없음'} / 목록에만: ${extra.join(', ') || '없음'}`);
  }
  return [...defs].sort((a, b) => order.indexOf(a.name) - order.indexOf(b.name));
}

export const AGENT_ACTIONS = createActionRegistry<AgentReadDeps>(orderedDefs([
  // 시작 도구 묶음 — queue.agentRun 의 스위치 칸(enabled)은 호출 문맥(ctx.generation — main 이 채움)에서
  { ...readAction('project_overview', parseProjectOverview, projectOverview), run: (input, ctx) => projectOverview(input, ctx.deps, ctx.generation) },
  readAction('scene_read', parseSceneList, sceneListRun),
  readAction('tag_search', parseTagSearch, tagSearch),
  readAction('preset_read', parsePresetDetailRequest, presetDetailRun),
  // 2026-12-08 — trash: true = 이 프로젝트의 조각 휴지통(agentPieceBin.ts), 아니면 종전 목록 그대로
  readAction('piece_list', parsePieceListRequest, pieceListRun),
  ...AGENT_WRITE_ACTIONS,
  // A4 파트 6 — 읽기 도구지만 맨 뒤(이미 나간 목록의 순서를 바꾸지 않는다 — 설치된 확장의 사본·고정 테스트)
  PROMPT_SEARCH_DEF,
  // A4 파트 7 — 모두 바꾸기(쓰기 도구, 종류 edit)도 맨 뒤에 붙인다(같은 이유)
  PROMPT_REPLACE_DEF,
  // 덩어리 1 파트 1-3 — 씬 삭제(종류 delete·휴지통행)·되살리기(edit), 맨 뒤에 이 순서로(같은 이유 — 휴지통 목록은 scene_read 의 trash)
  SCENE_DELETE_DEF,
  TRASH_RESTORE_DEF,
  // 묶음 3 — 작업 공간 읽기(프로젝트·폴더 목록), 맨 뒤(같은 이유)
  PROJECT_LIST_DEF,
  // 묶음 3 — 이 창의 프로젝트 바꾸기(종류 read·읽기 전용 표시만 끔), 맨 뒤(같은 이유)
  PROJECT_OPEN_DEF,
  // 묶음 3 파트 3-5a — 프로젝트 만들기·복제(source 인자 — 종류 create·범위 workspace), 맨 뒤에(같은 이유)
  PROJECT_CREATE_DEF,
  // 묶음 3 — 프로젝트 폴더 정리(종류 edit·범위 workspace), 맨 뒤에(같은 이유)
  PROJECT_FOLDER_DEF,
  // 묶음 3 파트 3-6 — 긴 작업 상태 읽기·중단 요청(종류 read·범위 workspace — 모든 권한 모드), 맨 뒤에 이 순서로(같은 이유)
  JOB_STATUS_DEF,
  JOB_CANCEL_DEF,
  // 묶음 3 파트 3-7 — 여러 개 만들기(종류 create·범위 workspace), 맨 뒤에(같은 이유)
  PROJECT_BATCH_CREATE_DEF,
  // 생성 씬 내용 통째로 쓰기(종류 edit), 맨 뒤에(같은 이유)
  SCENE_WRITE_DEF,
  // 프로젝트 캐릭터 프리셋 쓰기(종류 edit), 맨 뒤에(같은 이유)
  CHARACTER_PRESET_WRITE_DEF,
  // 이미지 붙이기(종류 edit — 캐릭터 프리셋 대표 이미지·레퍼런스, 공용 설정 레퍼런스), 맨 뒤에(같은 이유)
  IMAGE_ATTACH_DEF,
  // 묶음 4 — 생성 예약 넣기·빼기(종류 reserve — 생성은 시작하지 않음), 맨 뒤에(같은 이유)
  QUEUE_EDIT_DEF,
  // 시작 도구 묶음 — 생성 큐 시작·멈춤(종류 generate·범위 workspace — 스위치·자동 모드에서만), 맨 뒤에(같은 이유)
  QUEUE_RUN_DEF,
  // 묶음 5 파트 1 — 생성 이미지 보기(종류 read — 시트·한 장·정보만, 파일을 쓰지 않음), 맨 뒤에(같은 이유)
  IMAGE_VIEW_DEF,
  // 묶음 5 파트 2 — 이미지 즐겨찾기·이미지 북마크(종류 edit — 절대값, 되돌리기 1항목), 맨 뒤에(같은 이유)
  IMAGE_MARK_DEF,
  // 생성 이미지로 새것 만들기(종류 create — 복제·다른 씬으로 복사·새 변형 씬, 되돌리기 1항목), 맨 뒤에(같은 이유)
  IMAGE_USE_DEF,
  // 변형 씬의 원본 이미지·마스크·Focused 영역(종류 edit — image_attach 의 옛 variant 칸에서 분리, 2026-12-12), 맨 뒤에(같은 이유)
  INPAINT_IMAGE_DEF,
]));

/** 다리는 PC 에서만 걸린다(agentBridge.ts) — 접속점의 플랫폼은 desktop. */
const ENDPOINT_PLATFORM: AgentPlatform = 'desktop';

export interface AgentRunOptions {
  platform?: AgentPlatform;
  mode?: AgentPermissionMode;
  write?: ActionContext<AgentReadDeps>['write'];
  promptStyle?: ActionContext<AgentReadDeps>['promptStyle'];
  /** 연결 종류(덩어리 1 파트 1-3) — 없으면 판정표 그대로 */
  connection?: ActionContext<AgentReadDeps>['connection'];
}

export function listAgentTools() {
  return endpointToolList(AGENT_ACTIONS, ENDPOINT_PLATFORM);
}

/** 접속점에서 부를 수 있는 이름인가(노출 종류·열림 — agentEndpoint.ts). */
export function isAgentToolName(name: unknown): name is AgentToolName {
  return findEndpointAction(AGENT_ACTIONS, name, ENDPOINT_PLATFORM) !== undefined;
}

/** 도구 실행. 입력 오류·없는 프로젝트·처리 중 예외는 isError 결과(모델이 읽고 고칠 수 있게). */
export async function runAgentTool(
  name: AgentToolName,
  args: unknown,
  deps: AgentReadDeps,
  options: AgentRunOptions = {},
): Promise<AgentToolResult> {
  return callEndpointAction(
    AGENT_ACTIONS,
    name,
    args,
    {
      platform: options.platform ?? ENDPOINT_PLATFORM,
      deps,
      write: options.write,
      ...(options.promptStyle ? { promptStyle: options.promptStyle } : {}),
      ...(options.connection ? { connection: options.connection } : {}),
    },
    options.mode ?? DEFAULT_AGENT_PERMISSION_MODE,
  );
}
