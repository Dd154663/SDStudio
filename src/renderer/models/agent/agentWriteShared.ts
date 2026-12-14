// AI 에이전트 A2 파트 4 — 쓰기 도구 셋(scene_prompt_edit·preset_edit·prompt_insert)의 공용 조각. 순수 TypeScript.
//
// · 실제 앱을 고치는 함수는 AgentWriteOps(실행기)로만 받는다 — 채우는 곳은 agentWriteRuntime.ts 한 곳뿐이고,
//   이 폴더의 다른 파일은 묶음 편집 함수·저장·잠금 조회를 직접 부르지 않는다(agentGuard.test.ts 의 소스 검사).
// · 실행 순서(executeWrite): 대상 찾기·개정 번호 대조·바뀔 내용 계산(prepare, 동기) → 작성 방식 검사(비동기)
//   → prepare 를 동기로 한 번 더(개정 번호·바뀔 내용이 그대로인지) → 실행기의 묶음 편집 함수 한 번(그 안에서 대입)
//   → 실행기의 recordApplied(「에이전트가 한 일」 기록·알림 — 대입 뒤, A3 파트 4) → 새 개정 번호·요약·검사 결과.
//   **마지막 대조와 대입 사이에 await 가 없다**(사람의 편집이 끼지 않게). 그 동기 구간에서 호출의 취소(ctx.signal — main 이
//   그 호출을 포기함, A3 파트 5)도 한 번 더 본다 — 취소됐으면 고치지 않는다.
// · 전부 아니면 전무: prepare 가 문제를 하나라도 찾으면 아무것도 바꾸지 않고 항목별 사유를 모두 답한다.
// · 작성 방식 검사의 조회는 한글 끝 이름 제안을 덧붙인 조회(koreanAwareLookup)로 감싼다 — 검사 함수는 그대로.
// · A4 파트 1: 알맹이가 비동기인 행동(씬 이름 변경 등)의 실행 순서 executeAsyncWrite(아래 「기다림이 끼는 행동」 절) — 동기 확인은
//   executeWrite 와 같은 함수(checkBeforeApply)이고, 그 확인이 끝난 같은 동기 흐름에서 서비스 호출을 시작한다. 목록 단위 번호의
//   대조 문구는 listRevisionProblem.
// · 묶음 3 파트 3-2: 작업 공간 범위(scope 'workspace' — 세션 없음)의 실행 순서 executeWorkspaceWrite(맨 아래 절). executeWrite·
//   executeAsyncWrite 는 그대로 — 세션 비교 대신 「준비 → 대상 다시 확인(호출부가 넘긴 함수) → 실행 → 결과 기록」.

import { ActionInputError } from './agentActions';
import type { ActionContext, AgentSceneRef, AgentWriteReadiness } from './agentActions';
import type { AgentToolResult } from './agentEndpoint';
import { CONFIRM_CANCELLED } from './agentConfirm';
import { editingSceneReason, WRITE_REASON_BUSY, WRITE_REASON_MIRROR } from './agentGate';
import { NO_PROJECT, okResult } from './agentReadShared';
import { compareRevision, isCreateRevision, parseRevision } from './agentRevision';
import { AGENT_RESULT_MAX_BYTES } from './agentToolDefs';
import {
  checkPromptStyle,
  DEFAULT_PROMPT_STYLE_MODE,
  normalizePromptStyleMode,
  summarizePromptStyleCheck,
} from './promptStyleCheck';
import type {
  PromptFieldEdit,
  PromptStyleCheckResult,
  PromptStyleLookupTag,
  PromptStyleTagRow,
} from './promptStyleCheck';
import type { AgentReadDeps, AgentSceneView, AgentSessionView } from './agentReadTools';
import type { ComboFirstPieceRule, ComboSlotOp } from '../comboSlotOps';
import type { SceneCharacterModeName, SceneContentField, SceneContentSpec, VariantContentSpec } from '../sceneContentWrite';
import type {
  AgentProjectCreateRequest,
  AgentProjectDeepDuplicateRequest,
  AgentProjectDeepStartOutcome,
  AgentProjectDuplicateRequest,
  AgentProjectMakeOutcome,
  AgentProjectTemplateInfo,
} from './agentProjectCreate';
import type { AgentDeepCopyInspection } from './agentProjectDeepCopy';
import type { AgentFolderRunOutcome, AgentFolderRunRequest, AgentFolderSidecarState } from './agentProjectFolder';
import type { AgentBatchAxisInfo, AgentBatchCreateOutcome, AgentBatchCreateRequest } from './agentProjectBatch';
import type {
  AgentProjectBinOutcome,
  AgentProjectBinRequest,
  AgentProjectBringBackOutcome,
  AgentProjectBringBackRequest,
} from './agentProjectBin';

// ── 입력 상한 ──

/** 한 호출의 편집 항목 수 상한(scene_prompt_edit·preset_edit) */
export const WRITE_EDITS_MAX = 50;
/** 편집 항목 하나의 글자 수 상한 */
export const WRITE_TEXT_MAX_LENGTH = 8000;
/** prompt_insert 의 씬 수 상한 */
export const BATCH_SCENES_MAX = 100;
/** prompt_insert 의 넣을 말 글자 수 상한 */
export const BATCH_TEXT_MAX_LENGTH = 1000;
/** 개정 번호 글자 수 상한(r1.<프로젝트>.<값>) */
export const REVISION_MAX_LENGTH = 64;
/** 조합 열·행 번호 상한 */
export const SLOT_INDEX_MAX = 999;
/** 캐릭터 번호 상한 */
export const CHARACTER_INDEX_MAX = 19;

// ── 실행기(실제 앱 쪽 — agentWriteRuntime.ts) ──

export interface AgentVariantKeys {
  scene?: readonly string[];
  preset?: readonly string[];
}

export interface AgentBatchInsertOptions {
  text: string;
  position: 'prepend' | 'append';
  slotTarget: 'all' | 'new-column' | number;
}

export interface AgentBatchInsertCounts {
  slots: number;
  newColumns: number;
  singlePrompt: number;
}

export type AgentInsertTargetKind = 'scene' | 'comboVariant' | 'singleVariant';

export interface AgentScenePromptEdit {
  /** 생성 씬과 그 씬들에서 담을 필드(SceneFieldKey) */
  scenes: readonly AgentSceneView[];
  sceneKeys: readonly string[];
  applyScenes: () => void;
  /** 변형 씬과 담을 키(씬 필드 + 그 씬 프리셋 키) */
  variants: readonly AgentSceneView[];
  variantKeys: AgentVariantKeys;
  applyVariants: () => void;
}

export type AgentWorkflowTarget = readonly ['preset' | 'shared' | 'session', string];

/**
 * 사람이 입력 중인 곳(열린 편집 세션의 주인). none = 입력 중 아님 / scene = 그 씬(생성·변형, 변형 씬 프리셋 칸 포함) /
 * workflow = 프로젝트 사전 세팅(그림체·공용 설정·추가 프롬프트) / piece = 조각 라이브러리 / unknown = 가릴 수 없음(전부 거부).
 */
export type AgentHumanEdit =
  | { kind: 'none' }
  | { kind: 'scene'; type: 'scene' | 'inpaint'; name: string }
  | { kind: 'workflow' }
  | { kind: 'piece' }
  | { kind: 'unknown' };

/** 쓰기 한 번이 건드리는 곳(입력 중·편집 창 충돌 판정용) */
export interface AgentWriteTargets {
  scenes: readonly AgentSceneRef[];
  /** 프로젝트 사전 세팅을 고치는가(preset_edit) */
  workflow: boolean;
  /** 프로젝트 조각 라이브러리를 고치는가(A4 파트 5 piece_edit). 없으면 false. */
  pieces?: boolean;
}

export interface AgentWriteOps {
  /** 쓰기 가능 판정의 재료(관문이 본다) — 쓰기 종류를 부를 때만 모은다(잠금 조회가 비동기). */
  readiness(): Promise<AgentWriteReadiness>;
  /** 사람이 지금 어디에 입력 중인가(열린 편집 세션의 주인). 동기. */
  humanEditOwner(): AgentHumanEdit;
  /**
   * 열린 편집 세션을 그 자리에서 확정한다(선택 — 「권한 무시」 모드가 입력 중을 넘어갈 때 부른다, agentHumanIgnore.ts).
   * 사람이 입력하던 글은 이미 모델에 있다 — 되돌리기 항목을 닫을 뿐이다. 동기.
   */
  settleHumanEdit?(): void;
  /** 지금 편집 창에 열린 씬(등록소 — readiness 의 editingScenes 와 같은 출처). 동기(대입 직전 재확인용). */
  editingScenesNow(): readonly AgentSceneRef[];
  /** 이 프로젝트가 지금 다른 작업(이름 변경·이동·삭제)으로 바쁜가. 동기. */
  resourceBusyNow(session: AgentSessionView): boolean;
  /** 이 프로젝트가 지금 읽기 전용 미러인가. 동기(대입 직전 재확인용 — 잠금 조회는 비동기라 관문에서만). */
  mirrorNow(session: AgentSessionView): boolean;
  /** 씬 프롬프트 편집 = 되돌리기 1항목(생성 씬 = editScenesFields, 변형 씬 = editVariantScenesFields, 섞이면 바깥 묶음 하나). */
  editScenePrompts(session: AgentSessionView, edit: AgentScenePromptEdit, label: string): void;
  /** 사전 세팅 프롬프트 칸 편집 = editWorkflowFields 1항목(프로젝트 스택). */
  editWorkflow(
    session: AgentSessionView,
    holders: { preset?: unknown; shared?: unknown },
    targets: readonly AgentWorkflowTarget[],
    label: string,
    mutate: () => void,
  ): void;
  /** 새 캐릭터 항목 id(화면 「캐릭터 추가」와 같은 uuid) — preset_edit 의 characters 가 editWorkflow 안에서 부른다. 없으면 새 항목을 거부 */
  newCharacterId?(): string;
  /** 일괄 삽입 = applyBatchInsertRecorded(바깥 묶음 하나로 감싸 이름표를 「에이전트: …」로). */
  batchInsert(
    session: AgentSessionView,
    scenes: readonly AgentSceneView[],
    opts: AgentBatchInsertOptions,
    label: string,
  ): AgentBatchInsertCounts;
  /**
   * 조합 구조 편집(A4 파트 2 scene_slots_edit) = editScenesFields(session, [scene], ['slots'], …) 1항목. 그 안에서 진짜 scene.slots 에
   * comboSlotOps.applyComboSlotOps(미리 계산과 같은 함수)를 돌린다. 생성 씬·조합 변형 공용(화면의 조합 에디터와 같은 길 — slots 만).
   */
  editComboSlots(
    session: AgentSessionView,
    scene: AgentSceneView,
    ops: readonly ComboSlotOp[],
    rule: ComboFirstPieceRule,
    label: string,
  ): void;
  /**
   * 씬 구성 편집(A4 파트 3 scene_manage) — 한 종류의 씬 목록에 steps 를 적힌 순서대로 적용한다. 화면과 같은 길:
   * 새 씬 = sceneArrange.newGenerationSceneJSON + Scene.fromJSON + Session.addScene(맨 끝), 복제 = toJSON 재역직렬화 + 이름 + addScene,
   * 이동 = Session.moveScene, 이름순 = sceneArrange.nameSortMoves 의 이동을 moveScene 으로. 되돌리기 1항목(바깥 묶음 하나 안에
   * recordSceneOrder 와 recordScenesCreated — 되돌림 = 새 씬은 휴지통으로, 순서는 처음으로). 돌려줌 = 새로 생긴 씬(적힌 순서).
   */
  arrangeScenes(
    session: AgentSessionView,
    type: 'scene' | 'inpaint',
    steps: readonly AgentArrangeStep[],
    label: string,
  ): readonly AgentSceneView[];
  /**
   * 생성 씬 내용 통째로 쓰기(scene_write) = editScenesFields(session, 바뀌는 씬들, keys, label, …) 한 번 = 1항목. 그 안에서 씬마다
   * sceneContentWrite.applySceneContent(준비 단계와 같은 모듈)를 돌린다 — 새 조각 = PromptPiece.fromJSON + uuid, 새 씬 캐릭터 id = uuid,
   * 캐릭터 방식 = sceneCharacterPrompts.setSceneCharacterPromptMode(방식과 useSceneCharacterPrompts 를 함께). keys = 바뀌는 칸의 합집합(SceneFieldKey).
   */
  applySceneContents(
    session: AgentSessionView,
    items: readonly AgentSceneContentWrite[],
    keys: readonly string[],
    label: string,
  ): void;
  /** 씬의 지금 유효한 캐릭터 방식(sceneCharacterPrompts.getSceneCharacterPromptMode — 방식이 없으면 useSceneCharacterPrompts 로 base/scene). 읽기만. */
  sceneCharacterPromptModeOf(scene: AgentSceneView): SceneCharacterModeName;
  /**
   * 변형 씬 내용 통째로 쓰기(scene_write 의 type 'inpaint' — 빈 곳 메우기 1차) = editVariantScenesFields(session, 바뀌는 씬들, keys, …) 한 번 = 1항목.
   * 그 안에서 씬마다 sceneContentWrite.applyVariantContent(준비 단계와 같은 모듈) — 새 조각 = PromptPiece.fromJSON + uuid, 새 캐릭터 id = uuid,
   * 강도·노이즈 = 화면 일괄 편집과 같은 variantBatch.applyStrengthBatch. keys = 바뀌는 칸의 합집합(씬 필드 + 프리셋 키).
   */
  applyVariantContents?(
    session: AgentSessionView,
    items: readonly AgentVariantContentWrite[],
    keys: AgentVariantKeys,
    label: string,
  ): void;
  /**
   * 변형 씬의 강도·노이즈 칸이 있는가 — 화면 일괄 편집과 같은 판정(variantBatch.splitStrengthTargets — I2I·인페인트·미러, 노이즈는
   * i2iBatch.workflowHasNoise — I2I 만). 읽기만.
   */
  variantStrengthKinds?(scene: AgentSceneView): { strength: boolean; noise: boolean };
  /** 0~1 값 하나(화면 일괄 편집과 같은 i2iBatch.parseUnitInterval — 0.01 단위 반올림). 범위 밖·수가 아니면 undefined. */
  unitValue?(raw: number): number | undefined;
  /**
   * 사용자 지정 해상도 가로·세로 하나 — 화면의 직접 입력과 같은 deleteFlowRules.parseCustomResolution(양의 정수, 64 배수로 올림 보정).
   * 받지 못하는 값이면 ok false 와 화면과 같은 안내 글. scene_write·preset_edit 의 해상도가 함께 쓴다. 읽기만.
   */
  customResolution?(
    width: number,
    height: number,
  ): { ok: true; width: number; height: number; adjusted: boolean } | { ok: false; message: string };
  /**
   * 씬 북마크를 절대값으로(scene_manage 의 bookmark — 앱 쪽 models/agentSceneMarkApp.ts 의 sceneStructureUndo.setSceneBookmarkRecorded).
   * value 없음 = 풂. **첫 await 전에 저장이 시작된다.** 저장이 끝난 뒤 기록된다(되돌리기 1항목). 지금 값과 같으면 아무것도 하지 않는다
   * (changed false, label null). 저장 실패는 던진다.
   */
  setSceneBookmark?(
    session: AgentSessionView,
    value: { name: string; type: 'scene' | 'inpaint' } | undefined,
  ): Promise<{ changed: boolean; label: string | null }>;
  /**
   * 캐릭터 프리셋 쓰기(character_preset_write)의 사람 충돌 재료 — 캐릭터 프리셋 관리 창이 열려 있음·순차 생성이 도는 중(일시정지 포함).
   * 동기, 읽기만(앱 쪽 models/agentCharacterPresetApp.ts). 준비 단계가 두 번(관문 뒤 첫 준비·대입 직전) 본다.
   */
  characterPresetBlockNow?(): AgentCharacterPresetBlock;
  /**
   * 캐릭터 프리셋 쓰기(character_preset_write) = editCharacterPresets(session, label, …) 한 번 = 되돌리기 1항목(앱 쪽
   * models/agentCharacterPresetApp.ts — 삭제 함수를 두지 않는다). steps 를 적힌 순서대로 실행하고, 같은 기록 안에서 **있던 프리셋 객체가
   * 하나도 줄지 않았는지** 확인해 줄었으면 통째로 되돌리고(snapCharacterState/restoreCharacterState) 실패로 답한다. 실패면 아무것도 바뀌지 않는다.
   */
  applyCharacterPresetWrite?(
    session: AgentSessionView,
    steps: readonly AgentCharacterPresetStep[],
    label: string,
  ): AgentCharacterPresetRunOutcome;
  /**
   * 글로벌 캐릭터 프리셋 목록(character_preset_write 의 import_global — 앱 쪽 models/agentCharacterPresetApp.ts). 아직 안 읽혔으면 읽는다
   * (project_batch_create 의 축 읽기와 같은 방식). 아무것도 쓰지 않는다. loaded false = 읽기 실패.
   */
  characterPresetGlobals?(): Promise<AgentGlobalCharacterPresetList>;
  /**
   * 글로벌 캐릭터 프리셋을 프로젝트로 복사 — 화면 「프로젝트로 복사」와 같은 instantiateGlobalCharacterPresetsRecorded(되돌리기 1항목, 이미지 복사).
   * 첫 복사는 이 호출의 동기 흐름에서 시작된다. 둘째부터는 시작 전에 recheck(동기)를 보고, 문제가 있으면 그 항목은 실패로 담는다. 던지지 않는다.
   */
  instantiateGlobalCharacterPresets?(
    session: AgentSessionView,
    ids: readonly string[],
    recheck: () => string | null,
  ): Promise<AgentGlobalImportOutcome>;
  /**
   * 글로벌 사전 세팅(그림체 프리셋) 목록(preset_manage 의 import_global — 앱 쪽 models/agentPresetImportApp.ts). 아직 안 읽혔으면 읽는다.
   * 아무것도 쓰지 않는다. loaded false = 읽기 실패. targetTypes = 서비스가 받는 작업 종류, frozenTypes = 새 기능을 넣지 않는 작업 종류.
   */
  stylePresetGlobals?(): Promise<AgentGlobalStylePresetList>;
  /** 이미 메모리에 읽혀 있는 글로벌 사전 세팅(id·이름) — 읽지 않았거나 읽기 실패면 undefined(읽기를 부르지 않음, 동기). 실패 사유 안내용. */
  stylePresetGlobalsNow?(): readonly { id: string; name: string }[] | undefined;
  /**
   * 글로벌 사전 세팅을 프로젝트로 복사 — 화면의 여러 개 「프로젝트로 복사」와 같은 beginPresetListRecord → id 마다
   * instantiateIntoSession(session, id, workflowType) → commit(되돌리기 1항목, 대표 이미지 복사). 고른 사전 세팅은 바꾸지 않는다.
   * 첫 복사는 이 호출의 동기 흐름에서 시작된다. 둘째부터는 시작 전에 recheck(동기)를 보고, 문제가 있으면 그 항목은 실패로 담는다. 던지지 않는다.
   */
  instantiateGlobalStylePresets?(
    session: AgentSessionView,
    ids: readonly string[],
    workflowType: string,
    recheck: () => string | null,
  ): Promise<AgentStylePresetImportOutcome>;
  // ── image_attach(바깥 이미지 파일 붙이기 — 2026-12-05 사용자 결정: 이미지 파일 한정·복사만). 실제 호출은 앱 쪽 models/agentImageAttachApp.ts ──
  /**
   * 레퍼런스 모델 사정 — 전역 생성 모델(config.modelVersion 을 화면의 편집기와 같이 정규화)과 그 모델이 캐릭터 레퍼런스를 받는가
   * (referenceEditorSpec — 공용 설정의 레퍼런스 버튼을 잠그는 것과 같은 판정). 읽기만. 설정을 못 읽으면 화면과 같이 기본 모델.
   */
  imageAttachModel?(): Promise<AgentReferenceModel>;
  /**
   * 바깥 이미지 파일 하나 읽기·검사 — backend.readExternalImage(절대 경로·네트워크 경로 아님·확장자·보통 파일·크기를 먼저 봄) →
   * 바이트 시그니처(PNG·JPEG·WebP) → <img> 디코드·가로세로 1 이상. 원본은 건드리지 않고 아무것도 쓰지 않는다. 던지지 않는다.
   * **첫 await 전에 읽기를 시작한다.**
   */
  imageAttachRead?(path: string, maxBytes: number): Promise<AgentImageReadOutcome>;
  /**
   * 생성 이미지 한 장 읽기·검사(2026-12-10 — 출처 { scene, name, type }). 경로는 경로 관문(projectPath — 그 씬의 결과 폴더 + 파일 이름),
   * 읽기는 프로젝트 데이터 읽기(backend.readDataFile — 이미지 목록 캐시·썸네일 파일을 만들지 않음). 그 뒤 검사(크기 상한·시그니처·디코드·
   * 가로세로)는 바깥 파일과 같다. 원본은 건드리지 않고 아무것도 쓰지 않는다. 던지지 않는다. **첫 await 전에 읽기를 시작한다.**
   */
  imageAttachReadOutput?(session: AgentSessionView, scene: AgentSceneView, name: string, maxBytes: number): Promise<AgentImageReadOutcome>;
  /**
   * 대화에 붙인 이미지 한 장 읽기·검사(2026-12-13 — 출처 { attachment: 번호 }). **앱 안 대화의 입구에서만 있다**(그 대화의 도구 실행기가
   * 끼워 넣는다 — agent/agentChatAttachment.ts). MCP 연결에는 붙인 이미지가 없어 이 기능이 없고, 도구는 그 사유로 거부한다.
   * 검사(크기 상한·시그니처·디코드·가로세로)는 바깥 파일과 같다. 아무것도 쓰지 않는다. 던지지 않는다. **첫 await 전에 읽기를 시작한다.**
   */
  imageAttachReadAttachment?(index: number, maxBytes: number): Promise<AgentImageReadOutcome>;
  /**
   * 읽은 이미지를 프로젝트에 저장 — 사람 화면과 같은 함수: 대표 이미지·바이브 = storeVibeImage(session, base64, false, true)(vibes 폴더,
   * 바이트 그대로 — 바이브 편집기·캐릭터 프리셋 편집기와 같음), 레퍼런스 = storeReferenceImageWithSize(session, base64)(references 폴더,
   * 원본 크기). 프로젝트 상태는 바꾸지 않는다(새 파일만). 실패는 던진다. 돌려줌 = 파일 이름과 원본 크기(레퍼런스가 크기를 못 재면 0).
   */
  imageAttachStore?(
    session: AgentSessionView,
    kind: 'representative' | 'reference' | 'vibe',
    base64: string,
  ): Promise<{ path: string; srcWidth: number; srcHeight: number }>;
  /**
   * 저장한 파일을 대입 — 동기, 되돌리기 1항목. 캐릭터 프리셋 = editCharacterPresets 한 번(대표 이미지 대입·레퍼런스 뒤에 추가 — 있던
   * 프리셋 객체·그 프리셋의 있던 레퍼런스 항목이 하나도 빠지지 않았는지 확인, 아니면 통째로 되돌리고 실패), 공용 설정 = 사람 화면과 같은
   * editWorkflowFields(['shared', 칸]) 한 번(목록 뒤에 추가). 새 레퍼런스 항목의 값은 사람 화면과 같은 기본값. 던지지 않는다.
   */
  imageAttachAssign?(session: AgentSessionView, assign: AgentImageAttachAssign, label: string): AgentImageAttachRunOutcome;
  // ── inpaint_image(변형 씬의 원본 이미지·마스크·Focused 영역). 실제 호출은 앱 쪽 models/agentImageAttachVariantApp.ts ──
  /**
   * 변형 씬 하나의 지금 사정 — next(새 이미지)가 있으면 지금 원본과 같은 내용인가(variantImageSame)와 기존 마스크 판정(화면 「일괄 이미지
   * 첨부」와 같은 attachMaskDecision — 마스크 파일 크기를 새 이미지 크기와 비교), needSize 면 지금 원본 이미지의 픽셀 크기(못 읽으면 없음).
   * 아무것도 쓰지 않는다. 던지지 않는다. **첫 await 전에 읽기를 시작한다.**
   */
  variantAttachInspect?(
    session: AgentSessionView,
    scene: AgentSceneView,
    next: { base64: string; width: number; height: number } | undefined,
    needSize: boolean,
  ): Promise<AgentVariantAttachInspect>;
  /** 새 원본 이미지를 첨부 파일로 저장 — 화면 「일괄 이미지 첨부」와 같은 storeVibeImage(session, base64, true)(씬마다 새 파일). 실패는 던진다. */
  variantAttachStoreImage?(session: AgentSessionView, base64: string): Promise<string>;
  /** 마스크 사각형(원본 픽셀)을 화면 편집기와 같은 모양의 PNG(검은 바탕 + 흰 칸)로 새 파일에 저장 — storeVibeImage(session, png, true). 실패는 던진다. */
  variantAttachStoreMask?(session: AgentSessionView, width: number, height: number, rects: readonly AgentPixelRect[]): Promise<string>;
  /**
   * 저장한 파일과 영역 값을 변형 씬들에 대입 — 동기, editVariantScenesFields 한 번 = 되돌리기 1항목(이름표 label). 이미지는 화면 「일괄 이미지
   * 첨부」와 같은 i2iBatchFlow.assignAttachedImageToScene(경로·해상도·크기가 다른 마스크 참조 비우기·Focused 맞춤, 강도·노이즈는 건드리지
   * 않음). 하나라도 씬·워크플로우·프리셋이 달라졌으면 아무것도 대입하지 않는다. 던지지 않는다.
   */
  variantAttachAssign?(session: AgentSessionView, items: readonly AgentVariantAttachAssign[], label: string): AgentVariantAttachOutcome;
  /**
   * 씬 하나의 이름 변경(A4 파트 3 scene_rename) — 생성 씬 renameScene, 변형 씬 renameInpaintScene(화면과 같은 서비스, 각자 다른 창 잠금·
   * withLock·폴더 이동). **첫 await 전에 서비스 호출을 시작한다.** 끝나면(기다림 뒤, 동기로) 화면과 같은 recordSceneRename 을 이름표
   * 「에이전트: …」의 묶음 하나로 감싸 1항목. 이름이 실제로 바뀌었으면 true, 다른 창 잠금으로 조용히 돌아왔으면 false, 서비스 오류는 던진다.
   */
  renameOneScene(session: AgentSessionView, scene: AgentSceneView, newName: string, label: string): Promise<boolean>;
  /**
   * 사전 세팅 구성 편집(A4 파트 4 preset_manage) — 한 작업 종류의 그림체 프리셋 목록에 steps 를 적힌 순서대로 적용한다. 화면과 같은 길:
   * 새 프리셋 = presetArrange.newPresetNamed(workFlowService.buildPreset) + Session.addPreset(맨 끝)을 editPresetList 로, 복제 =
   * presetArrange.duplicatePresetOf(workFlowService.presetFromJSON) + addPreset 을 editPresetList 로, 이름 = renamePresetRecorded(고른 것이면
   * 선택 이름도), 고르기 = selectWorkflowRecorded. **추가·복제는 선택을 바꾸지 않는다**(화면의 「새 사전 세팅」과 다름 — 고르기는 select 단계).
   * 되돌리기 1항목(바깥 묶음 하나 — 묶음을 열기 전에 열린 편집 세션 확정). 돌려줌 = 새로 생긴 프리셋(적힌 순서).
   */
  arrangePresets(
    session: AgentSessionView,
    workflowType: string,
    steps: readonly AgentPresetStep[],
    label: string,
  ): readonly { name: string }[];
  /**
   * 프로젝트 조각 편집(A4 파트 5 piece_edit) — 이 프로젝트의 조각 라이브러리(session.library)에 steps 를 적힌 순서대로 적용한다. 화면과 같은 길:
   * 그룹 추가 = pieceLibraryOps.newPieceGroupJSON + PieceLibrary.fromJSON + addPieceGroupTo(맨 끝)를 editPieceGroups 로, 조각 추가 =
   * newPieceJSON(+ 글·multi) + Piece.fromJSON + appendPieceTo(그룹 맨 끝)를 editPieceLibrary 로, 글·multi 고침 = editPieceLibrary.
   * 되돌리기 1항목(바깥 묶음 하나 — 묶음을 열기 전에 열린 편집 세션 확정), **프로젝트 스택만**(대상이 session.library 라 pieceUndo 가
   * 프로젝트 스택을 고른다 — 전역 조각은 고치지 않는다). 그룹·조각을 더했으면 끝난 뒤 화면과 같은 자동완성 사전 갱신을 부른다.
   */
  editPieces(session: AgentSessionView, steps: readonly AgentPieceStep[], label: string): void;
  /**
   * piece_edit 의 to_global(이 프로젝트의 조각 그룹을 전역으로 복사 — 더하기만) — 실제 호출은 앱 쪽 models/agentPieceGlobalApp.ts.
   * 사람의 「로컬 → 전역 복사」와 같은 기록(editPieceGroups(…, 전역 조각 Map, …))·같은 저장 길(새 그룹 = 서비스의 addLibrary, 더하기 =
   * 그 그룹 끝에 붙인 뒤 저장 예약)을 탄다. 호출 전체가 **전역 되돌리기 1항목**(바깥 묶음 이름표 label) — 프로젝트 스택은 건드리지 않는다.
   * 전역 조각을 읽지 못한 상태면 아무것도 하지 않고 던진다(준비 단계가 먼저 거르므로 정상 흐름에서는 오지 않음).
   */
  sendPiecesToGlobal?(session: AgentSessionView, steps: readonly AgentGlobalPieceStep[], label: string): void;
  /**
   * 모두 바꾸기(A4 파트 7 prompt_replace) — 씬·프로젝트 사전 세팅·프로젝트 조각에 걸친 고침을 되돌리기 1항목으로. 바깥 묶음 하나(묶음을 열기
   * 전에 열린 편집 세션 확정) 안에서 기존 길을 그대로 부른다: 씬 = editScenePrompts 와 같은 길(생성 editScenesFields·변형
   * editVariantScenesFields), 사전 세팅 = 대상마다 editWorkflowFields, 조각 = editPieces 와 같은 단계 처리(editPieceLibrary). 전부 프로젝트 스택.
   */
  replaceAcross(session: AgentSessionView, parts: AgentReplaceParts, label: string): void;
  /**
   * 씬 휴지통 보내기 묶음(덩어리 1 파트 1-3 delete) — 화면의 씬 삭제와 같은 기록기(deleteUndo.beginSceneDelete)를 에이전트 출처
   * (휴지통 표시 — 이름표)로 하나 연다. put 을 대상마다 차례로 부르고, 끝나면 commit 한 번(지운 씬 전부 = 되돌리기 1항목).
   */
  openSceneBin(session: AgentSessionView): AgentSceneBinBatch;
  /**
   * 씬 휴지통에서 되살리기 하나(덩어리 1 파트 1-3 trash_restore) — 화면 「복원」과 같은 deleteUndo.restoreSceneFromTrashRecorded(되돌리기
   * 1항목 — 이름표는 화면과 같음). **첫 await 전에 서비스 호출을 시작한다.** 되살린 씬(이름 = 휴지통 안 이름, 자리 = 그 종류 목록 맨 끝),
   * 다른 창 잠금으로 조용히 돌아왔으면 undefined, 실패(같은 이름 씬·폴더 등)는 던진다.
   */
  bringBackScene(session: AgentSessionView, slot: string): Promise<AgentSceneView | undefined>;
  /**
   * 이 프로젝트의 조각 하나(piece 이름) 또는 그룹 통째(piece 생략)를 조각 휴지통으로(delete 의 target: piece — 2026-12-08). 실제 호출은 앱 쪽
   * models/agentPieceTrashApp.ts — 화면 조각 편집 창의 삭제와 같은 기록 함수(휴지통 이동 + 되돌리기 1항목)를 바깥 묶음(이름표 label) 하나로
   * 감싼다(묶음을 열기 전에 열린 편집 세션 확정). 옮겼으면 휴지통 항목 id, 그룹·조각이 없어 옮기지 않았으면 undefined. 끝난 뒤 자동완성 갱신.
   */
  binPiece?(session: AgentSessionView, group: string, piece: string | undefined, label: string): { id: string } | undefined;
  /**
   * 조각 휴지통에서 되살리기(trash_restore 의 target: piece — 2026-12-08). 화면 조각 휴지통 「복원」과 같은 함수(기록 없음 — 되돌리기 없음).
   * 정책은 rename·skip 만(덮어쓰기는 열지 않음). 되살린 것이 있으면 끝난 뒤 자동완성 갱신.
   */
  bringBackPieces?(session: AgentSessionView, ids: readonly string[], policy: AgentPieceConflictPolicy | undefined): AgentPieceBringBackOutcome;
  /**
   * 사전 세팅(그 작업 종류의 이름들)을 휴지통으로(delete 의 target: preset — 2026-12-12). 실제 호출은 앱 쪽 models/agentPresetTrashApp.ts —
   * 화면 사전 세팅 편집기의 삭제와 같은 기록 함수(휴지통 이동 + 되돌리기 1항목, 에이전트 출처 표시)를 바깥 묶음(이름표 label) 하나로 감싼다.
   * 지운 것이 지금 고른 것이면 선택은 남은 첫 사전 세팅으로(기록 함수가 옮김). 마지막 하나 규칙에 걸리면 아무것도 하지 않고 refused.
   */
  binPresets?(session: AgentSessionView, workflowType: string, names: readonly string[], label: string): AgentPresetBinMoved;
  /**
   * 로컬 캐릭터 프리셋을 휴지통으로(delete 의 target: character_preset — 2026-12-12). 같은 앱 쪽 파일 — 화면 캐릭터 프리셋 창의 삭제와 같은
   * 기록 함수(모든 작업 종류의 적용 해제 + 휴지통 이동 + 되돌리기 1항목). released = 함께 푼 적용 항목 수(작업 종류별).
   */
  binCharacterPresets?(session: AgentSessionView, names: readonly string[], label: string): AgentPresetBinMoved & { released: { byWorkflow: Record<string, number>; total: number } };
  /**
   * 사전 세팅·캐릭터 프리셋 휴지통에서 되살리기(trash_restore 의 target: preset·character_preset — 2026-12-12). 화면 휴지통 「복원」과 같은 함수
   * (기록 없음 — 되돌리기 없음). 정책은 rename·skip 만(덮어쓰기 없음). 캐릭터 프리셋은 적용이 풀린 채로 돌아온다.
   */
  bringBackPresets?(session: AgentSessionView, ids: readonly string[], policy: AgentPieceConflictPolicy | undefined): AgentPresetBringBackOutcome;
  // ── 묶음 5 파트 2 — 이미지 표시·휴지통. 실제 호출은 앱 쪽 models/agentImageTrashApp.ts ──
  /** 이미지 북마크 파일(bookmarks.json)의 저장이 막혀 있는가(부팅 읽기 실패 — true = 막힘). 알 수 없으면 null. 동기, 읽기만. */
  imageBookmarkBlocked?(): boolean | null;
  /**
   * 즐겨찾기·이미지 북마크를 절대값으로(image_mark) — imageStateUndo.markImagesRecorded 한 번 = 되돌리기 1항목(묶음 이름표 label, 바뀐 것만).
   * 동기로 바꾸고 기록한다. 북마크 저장은 saved 로 기다린다(저장 실패 = 거부 — 메모리 값과 기록은 이미 바뀜).
   */
  markImages?(session: AgentSessionView, plans: readonly AgentImageMarkPlan[], label: string): AgentImageMarkOutcome;
  /**
   * 이미지 휴지통 보내기 묶음(delete 의 target: image) — 화면 이미지 삭제와 같은 기록기(deleteUndo.beginImageDelete)를 에이전트 출처로 하나 연다.
   * put 을 씬마다 차례로 부르고, 끝나면 commit 한 번(지운 이미지 전부 = 되돌리기 1항목).
   */
  openImageBin?(session: AgentSessionView): AgentImageBinBatch;
  /**
   * 한 씬의 이미지 휴지통에서 되살리기(trash_restore 의 target: image) — 화면 「복원」과 같은 deleteUndo.restoreTrashImagesRecorded(씬마다
   * 되돌리기 1항목, 같은 이름 파일이 있으면 덮지 않고 failed). **첫 await 전에 서비스 호출을 시작한다.** 실패(예외)는 던진다.
   */
  bringBackImages?(session: AgentSessionView, scene: AgentSceneView, files: readonly string[]): Promise<AgentImageBringBackOutcome>;
  // ── image_derive — 생성 이미지로 새것 만들기. 실제 호출은 앱 쪽 models/agentImageUseApp.ts ──
  /**
   * 이미지 복제·다른 씬으로 복사(op copy) — 화면 「복제」·「다른 씬으로 복사」와 같은 deleteUndo.copyImagesRecorded(새 이름, 덮어쓰기 없음,
   * 되돌리기 1항목 — 이름표는 화면과 같음). **첫 await 전에 서비스 호출을 시작한다.** created = 새 파일 이름, failed = 복사 못 한 수.
   */
  makeImageCopies?(
    session: AgentSessionView,
    source: AgentSceneView,
    target: AgentSceneView,
    names: readonly string[],
    kind: 'duplicate' | 'copy',
  ): Promise<{ created: readonly string[]; failed: number }>;
  /**
   * 새 변형 씬 하나의 읽기(op new_variant) — 원본 이미지 읽기·크기·메타데이터 프리셋·프롬프트 구성(화면 3택과 같은 함수, 창 없음).
   * 프로젝트 상태는 바꾸지 않는다. draft 는 저장·대입에 그대로 넘기는 값(이 폴더는 열어 보지 않음).
   */
  variantRead?(
    session: AgentSessionView,
    source: AgentSceneView,
    imageName: string,
    workflow: 'i2i' | 'inpaint',
    layout: AgentVariantLayout,
  ): Promise<AgentVariantReadOutcome>;
  /**
   * 새 변형 씬 하나의 읽기 — 프로젝트 바깥의 이미지(PC 파일·대화에 붙인 이미지)에서. 원본 씬이 없으므로 구성은 single, 해상도는 이미지 크기.
   * base64 는 imageAttachRead·imageAttachReadAttachment 가 읽어 검사한 것.
   */
  variantReadImage?(base64: string, workflow: 'i2i' | 'inpaint'): Promise<AgentVariantReadOutcome>;
  /** 읽은 원본 이미지(와 마스크 사각형 — 원본 픽셀)를 새 첨부 파일로 저장한다(화면과 같은 storeVibeImage, 새 파일만). 저장한 파일 이름들. */
  variantStore?(
    session: AgentSessionView,
    draft: unknown,
    mask: readonly AgentPixelRect[] | undefined,
  ): Promise<readonly string[]>;
  /** 저장한 draft 들로 새 변형 씬을 만들어 등록한다(동기, recordScenesCreated 한 번 = 되돌리기 1항목, 이름표 label). 하나라도 못 만들면 아무것도 등록하지 않음. */
  variantAssign?(
    session: AgentSessionView,
    items: readonly { draft: unknown; name: string }[],
    label: string,
  ): { ok: true } | { ok: false; reason: string };
  /** batchInsert.ts 의 순수 함수(미리보기·검증 — 적용과 같은 규칙) */
  countBatchInsert(scenes: readonly AgentSceneView[], opts: AgentBatchInsertOptions): AgentBatchInsertCounts;
  batchInsertSummary(
    counts: AgentBatchInsertCounts,
    target: AgentBatchInsertOptions['slotTarget'],
    position: AgentBatchInsertOptions['position'],
    mode: 'preview' | 'done',
  ): string;
  insertTargetKind(scene: AgentSceneView): AgentInsertTargetKind | undefined;
  /** 되돌리기 이름표(UNDO_TEXT 의 「에이전트: …」) */
  undoLabels: {
    sceneEdit(names: readonly string[]): string;
    presetEdit(owner: string): string;
    batchInsert(count: number): string;
    comboEdit(name: string): string;
    /** 씬 내용 통째로 쓰기 — 「에이전트: 씬 내용 쓰기: A」·「에이전트: 씬 내용 쓰기 3개 씬」 */
    sceneWrite(names: readonly string[]): string;
    /** 캐릭터 프리셋 쓰기 — 「에이전트: 캐릭터 프리셋 쓰기: A」·「… 3개」, 순서만이면 「에이전트: 캐릭터 프리셋 순서 바꾸기」 */
    characterPresetWrite?(names: readonly string[]): string;
    /** 글로벌 캐릭터 프리셋 불러오기 — 「에이전트: 글로벌 캐릭터 프리셋을 프로젝트로 복사: A」·「… N개를 프로젝트로 복사」 */
    characterPresetFromGlobal?(names: readonly string[]): string;
    /** 글로벌 사전 세팅 불러오기 — 「에이전트: 글로벌 사전 세팅을 프로젝트로 복사: A」·「… N개를 프로젝트로 복사」 */
    stylePresetFromGlobal?(names: readonly string[]): string;
    /**
     * 이미지 붙이기 — 캐릭터 프리셋 = 「에이전트: 캐릭터 프리셋 이미지 붙이기: A」, 공용 설정(preset null) = 「에이전트: 레퍼런스 추가 N장」,
     * 붙이는 것 없이 고치기만(editCount > 0 — 붙이는 것이 있으면 부르는 쪽이 0 을 줌) = 「에이전트: 캐릭터 프리셋 레퍼런스 고치기: A」·
     * 「에이전트: 레퍼런스 값 변경 N개」. 바이브(2026-12-10): vibeCount = 더한 바이브 장 수, vibeEditCount = 고치기만일 때 고친 바이브 수
     * (붙이는 것이 있으면 0) — 바이브만이면 「바이브 추가 N장」·「바이브 값 변경 N개」, 레퍼런스와 함께면 둘을 묶은 이름표.
     * 빼기(2026-12-12): removeCount·vibeRemoveCount = 붙이는 것 없이 뺄 때의 뺀 레퍼런스·바이브 수(붙이는 것이 있으면 0) — 고치기보다 앞선다.
     * 대표 이미지 비우기(같은 날): clearRepresentative = 붙이는 것 없이 비울 때 true(붙이는 것이 있으면 false) — 빼기와 같은 자리, 함께면 빼기 이름표에 섞음.
     */
    imageAttach?(
      preset: string | null,
      referenceCount: number,
      editCount?: number,
      vibeCount?: number,
      vibeEditCount?: number,
      removeCount?: number,
      vibeRemoveCount?: number,
      clearRepresentative?: boolean,
    ): string;
    /** 실제로 바뀐 연산(changed)이 하나면 그 연산의 이름표, 둘 이상이면 「… N건」(A4 파트 5 다듬기) */
    sceneArrange(kindWord: string, changed: readonly AgentArrangeLabelOp[]): string;
    sceneRename(from: string, to: string): string;
    sceneRenameMany(count: number): string;
    presetArrange(workflowTitle: string, changed: readonly AgentPresetLabelOp[]): string;
    pieceEdit(changed: readonly AgentPieceLabelOp[]): string;
    /** 모두 바꾸기(A4 파트 7) — 「에이전트: 모두 바꾸기: smile → grin (44곳)」 */
    promptReplace(query: string, replacement: string, count: number): string;
    /** 씬 휴지통 보내기(덩어리 1 파트 1-3) — 「에이전트: 씬 삭제: A」·「에이전트: 씬 3개 삭제」 */
    sceneBin(names: readonly string[]): string;
    /** 씬 되살리기의 「에이전트가 한 일」 이름표 — 되돌리기 항목은 화면과 같은 이름표(「휴지통 복원: 씬 …」) */
    sceneBringBack(names: readonly string[]): string;
    /** 프로젝트를 프로젝트 휴지통으로(휴지통이 있는 삭제 1단계 — 한 호출 = 전역 되돌리기 1항목의 이름표). 모두 씬 템플릿이면 「씬 템플릿」 */
    projectBin?(names: readonly string[], allSceneTemplates: boolean): string;
    /** 프로젝트 휴지통에서 되살리기(한 호출 = 전역 되돌리기 1항목의 이름표) */
    projectBringBack?(names: readonly string[]): string;
    /** 프로젝트 조각(piece 이름) 또는 그룹 통째(piece 생략)를 조각 휴지통으로 — 항목 하나 = 되돌리기 1항목의 이름표(2026-12-08) */
    pieceBin?(group: string, piece?: string): string;
    /** 사전 세팅을 휴지통으로(delete 의 target: preset — 한 호출 = 되돌리기 1항목의 이름표, 2026-12-12) */
    presetBin?(names: readonly string[]): string;
    /** 로컬 캐릭터 프리셋을 휴지통으로(delete 의 target: character_preset — 한 호출 = 되돌리기 1항목의 이름표, 2026-12-12) */
    characterPresetBin?(names: readonly string[]): string;
    /** 이미지 즐겨찾기·북마크 절대값(image_mark) — 「에이전트: 이미지 즐겨찾기·북마크: A」·「… N개 씬」 */
    imageMark?(sceneNames: readonly string[]): string;
    /** 이미지를 이미지 휴지통으로(delete 의 target: image — 한 호출 = 1항목) — 「에이전트: 이미지 N장 삭제: A」·「…(N개 씬)」 */
    imageBin?(count: number, sceneNames: readonly string[]): string;
    /** 이미지 되살리기의 「에이전트가 한 일」 이름표(되돌리기 항목은 화면과 같은 이름표 — 씬마다 1항목) */
    imageBringBack?(count: number, sceneNames: readonly string[]): string;
    /** 이미지 복제·복사(image_derive copy — 한 호출 = 1항목) — 「에이전트: 이미지 복제 N장: A」·「에이전트: 이미지 N장 복사: A」 */
    imageCopy?(kind: 'duplicate' | 'copy', count: number, targetScene: string): string;
    /** 새 변형 씬(image_derive new_variant — 한 호출 = 1항목) — 「에이전트: 변형 씬 생성: A」·「… N개」 */
    variantCreate?(names: readonly string[]): string;
    /** 변형 씬의 원본 이미지·마스크·Focused 영역(inpaint_image — 한 호출 = 1항목) — 「에이전트: 변형 씬 이미지·영역: A」·「… N개」 */
    variantAttach?(names: readonly string[]): string;
  };
  /** 창이 숨겨져 있는가(document.hidden — 저장 루프가 건너뛰는 조건) */
  isWindowHidden(): boolean;
  /** 창을 숨길 때 부르는 바로 그 즉시 저장(새 저장 경로 아님) */
  flushHiddenWindow(): Promise<void>;
  /**
   * 실제로 고친 뒤(apply 가 불린 경우만) — 「에이전트가 한 일」 기록 한 건과 고친 직후 알림(A3 파트 4). 동기, 던지지 않아야 한다
   * (executeWrite 가 한 번 더 감싼다). 글 자체(전/후)는 넘기지 않는다 — 이름표·바뀐 항목 수·대상 이름만.
   */
  recordApplied(rec: AgentAppliedRecord): void;
  /**
   * 작업 공간 범위의 쓰기가 실제로 한 뒤(세션 없음 — 묶음 3 파트 3-2) — 기록 한 건과 알림. 동기, 던지지 않아야 한다
   * (executeWorkspaceWrite 가 한 번 더 감싼다). 되돌리기 단추는 넘긴 전역 되돌리기 항목 id 가 있을 때만.
   */
  recordWorkspaceApplied(rec: AgentWorkspaceAppliedActivity): void;
  // ── 묶음 3 파트 3-5a — 프로젝트 만들기·이미지 미포함 복제(작업 공간 범위). 실제 호출은 앱 쪽 models/agentProjectCreateApp.ts ──
  /** 그 이름의 프로젝트가 지금 이름 변경·이동·삭제·불러오기 중인가(리소스 상태 — 열린 프로젝트가 아니어도). 동기. */
  projectBusyByName?(name: string): boolean;
  /** project_create 의 준비 재료 — 템플릿 목록(사람의 고르기 창과 같은 것)과 그 폴더(조상 포함)의 폴더 기본 템플릿(사람 흐름과 같은 조회) */
  projectTemplatesFor?(folder: string): Promise<AgentProjectTemplateInfo>;
  /**
   * 프로젝트 만들기 — 목록 재스캔 → **같은 동기 구간에서** 같은 이름(대소문자 무시)·등록된 물리 폴더 확인 → 서비스의 만들기 시작 →
   * 폴더로 옮기기(실패는 결과에). 열지 않는다. 던지지 않고 결과로 답한다. 동시에 둘은 하지 않는다(두 번째 = in-progress).
   */
  createProject?(req: AgentProjectCreateRequest, signal?: AbortSignal): Promise<AgentProjectMakeOutcome>;
  /** 이미지 미포함 복제 — 사람의 「복제 → 이미지 미포함」과 같은 서비스 함수. 순서·결과는 createProject 와 같은 틀. */
  duplicateProjectShallow?(req: AgentProjectDuplicateRequest, signal?: AbortSignal): Promise<AgentProjectMakeOutcome>;
  // ── 묶음 3 파트 3-6 — 이미지 포함 복제(긴 작업). 실제 호출은 앱 쪽 models/agentProjectDeepCopyApp.ts ──
  /**
   * 원본의 이미지 수·용량(서비스가 복사할 범위와 같은 범위)과 저장소 여유 공간 — 목록 읽기만(아무것도 쓰지 않음). signal 이 abort 되면
   * 세기를 그만두고 던진다. 원본을 읽지 못하면 던진다.
   */
  inspectDeepCopy?(source: string, signal?: AbortSignal): Promise<AgentDeepCopyInspection>;
  /**
   * 이미지 포함 복제 시작 — 「사람이 일하는 중」·원본·예약·다른 창 잠금 확인 → 원본 Session 확보 → 목록 재스캔 → **같은 동기 구간에서**
   * 다시 확인·이름 정하기·작업 기록·진행 창·서비스의 복사 시작 → 기다리지 않고 작업 번호로 답한다(changed false). 끝맺음(폴더 배치·
   * 기록·알림·작업 기록의 결과)은 복사가 끝난 뒤 앱 쪽이 한다. 던지지 않는다. 만들기·복제와 같은 진행 중 표시를 복사가 끝날 때까지 쥔다.
   */
  duplicateProjectDeep?(req: AgentProjectDeepDuplicateRequest, signal?: AbortSignal): Promise<AgentProjectDeepStartOutcome>;
  // ── 묶음 3 — 프로젝트 폴더 정리(project_manage). 실제 호출은 앱 쪽 models/agentProjectFolderApp.ts ──
  /** 즐겨찾기·폴더 색·폴더 순서 파일의 저장이 막혀 있는가(true = 막힘). 알 수 없으면 null. 동기, 읽기만. */
  projectFolderSidecar?(): AgentFolderSidecarState | null;
  /**
   * 폴더 정리 — 조작을 적힌 순서대로, 사람 화면과 같은 기록 래퍼로(전체를 묶음 하나로 감싸 전역 되돌리기 1항목). 조작마다 직전에 동기로
   * 다시 보고, 옮기기는 프로젝트마다 다른 창 잠금을 먼저 조회한다. 실패한 조작 뒤는 skipped. **첫 await 전에 첫 조작을 시작한다.**
   * 동시에 둘은 하지 않는다(두 번째 = in-progress).
   */
  applyProjectFolder?(req: AgentFolderRunRequest, signal?: AbortSignal): Promise<AgentFolderRunOutcome>;
  /**
   * 그 폴더(그 경로 키 하나)에 폴더 기본 템플릿 지정이 있는가 — 빈 폴더 지우기(project_manage 의 delete)의 준비. 사람 흐름과 같은 조회
   * (지정 저장소 지연 로드 뒤). 읽기만. 못 읽으면 던지거나 false(지정 저장소가 막혔으면 서비스의 지우기도 지정을 건드리지 않음).
   */
  folderHasTemplate?(folder: string): Promise<boolean>;
  // ── 묶음 3 파트 3-7 — 여러 개 만들기(project_batch_create). 실제 호출은 앱 쪽 models/agentProjectBatchApp.ts ──
  /**
   * 준비 재료 — 사람의 일괄 생성 탭이 열 때 하는 것과 같은 읽기(전역 캐릭터 프리셋은 읽혀 있지 않으면 읽고, 템플릿 지정·프로젝트 템플릿은
   * 지연 로드) 뒤의 축 목록·프로젝트 템플릿·그 폴더 자신의 기본 템플릿·조용한 쓰기 가능 판정. 아무것도 쓰지 않는다.
   */
  projectBatchAxes?(folder: string | undefined): Promise<AgentBatchAxisInfo>;
  /**
   * 여러 개 만들기 — 쓰기 가능 확인(조용한 판정 → 사람 흐름과 같은 확인) → 목록 재스캔 → (새 폴더면) 폴더·폴더 전용 사본·덮기·지정을
   * 「방금 만든 사본에만 덮는」 한 함수로 → 항목마다 **같은 동기 구간에서** 이름 정하기·검사·서비스의 만들기 시작 → 폴더로 옮기기.
   * 한 항목이 실패해도 다음으로, 취소·시간 여유를 넘기면 항목 사이에서 멈춘다. 열지 않는다. 던지지 않고 결과로 답한다.
   * 만들기·복제와 같은 진행 중 표시를 쥔다(두 번째 = in-progress).
   */
  batchCreateProjects?(req: AgentBatchCreateRequest, signal?: AbortSignal): Promise<AgentBatchCreateOutcome>;
  // ── 묶음 3 파트 3-8 — 씬 템플릿 만들기(project_create 의 sceneTemplate)·씬 가져오기(scene_manage 의 add_from). 실제 호출은 앱 쪽
  //    models/agentSceneTemplateApp.ts ──
  /**
   * 씬 템플릿 만들기 — 조용한 쓰기 가능 판정 → 사람과 같은 쓰기 가능 확인(마지막 방어선) → (원본이면 원본 확인·잠금·Session 확보·얕은 내보내기)
   * → 목록 재스캔 → **같은 동기 구간에서** 이름 확인 → 서비스의 만들기 시작 → 숨김 씬 템플릿 지정. 열지 않는다. 던지지 않고 결과로 답한다.
   * 만들기·복제와 같은 진행 중 표시를 쥔다(두 번째 = in-progress).
   */
  makeSceneTemplate?(req: AgentSceneTemplateMakeRequest, signal?: AbortSignal): Promise<AgentProjectMakeOutcome>;
  /**
   * scene_manage 의 add_from(묶음 6 갈래 B) — 원본 프로젝트(숨김 씬 템플릿 또는 보이는 일반 프로젝트)의 그 종류 씬(원본 순서)과 사본 만들기.
   * 확인: 열린 프로젝트 자신·없는 이름·앱 내부용 숨김·씬 템플릿의 변형 씬·다른 창에 열림을 거부. 불러오기는 사람과 같은 sessionService.get.
   * 아무것도 쓰지 않는다(불러오기의 부수 효과는 사람 경로와 같음) — 변형 씬의 첨부 파일 복사는 돌려준 copyAttachments 를 부를 때만. 던지지 않는다.
   */
  sceneImportScenes?(project: string, type: 'scene' | 'inpaint', current: AgentSessionView): Promise<AgentSceneImportScenes>;
  // ── 휴지통이 있는 삭제 1단계 — 프로젝트(숨김 씬 템플릿 포함)를 프로젝트 휴지통으로·되살리기. 실제 호출은 앱 쪽 models/agentProjectTrashApp.ts ──
  /** 저장소 배치 — workspace = 저장소 v2(물리 폴더별 휴지통), legacy = 구 배치(이름 하나에 휴지통 하나). 동기, 읽기만. */
  projectStorageLayout?(): 'workspace' | 'legacy';
  /**
   * 구 배치에서 그 이름의 프로젝트 휴지통 파일(사람의 휴지통 화면에 보이지 않는 옛 파일 포함)이 있는가 — 구 배치의 삭제는 그 파일을 확인 없이
   * 영구 삭제하므로 있으면 거부한다. 읽기만, 확인하지 못하면 던진다. 신 배치는 false.
   */
  legacyProjectBinned?(name: string): Promise<boolean>;
  /** 프로젝트 이름으로 쓸 수 없는 사유(projectPaths.invalidProjectName 과 같은 판정). 쓸 수 있으면 null. 동기. */
  projectNameInvalid?(name: string): string | null;
  /**
   * 프로젝트를 프로젝트 휴지통으로 — 대상마다 차례로: 직전 동기 재확인(req.recheck) → 다른 창 잠금 조회 → (구 배치면 같은 이름 휴지통 파일 조회)
   * → 다시 동기 재확인 → 사람 화면과 같은 기록 함수(deleteProjectRecorded). 호출 전체가 전역 되돌리기 1항목. 실패한 대상 뒤는 skipped.
   * 열지 않는다. 던지지 않고 결과로 답한다. 동시에 둘은 하지 않는다(두 번째 = in-progress).
   */
  binProjects?(req: AgentProjectBinRequest, signal?: AbortSignal): Promise<AgentProjectBinOutcome>;
  /**
   * 프로젝트 휴지통에서 되살리기 — 대상마다 차례로: 휴지통 다시 읽기 → 동기 재확인(req.recheck) → 사람 화면과 같은 기록 함수
   * (restoreProjectRecorded). 되살린 프로젝트는 열지 않는다. 호출 전체가 전역 되돌리기 1항목. 던지지 않고 결과로 답한다.
   */
  bringBackProjects?(req: AgentProjectBringBackRequest, signal?: AbortSignal): Promise<AgentProjectBringBackOutcome>;
}

/** 씬 템플릿 만들기 요청 — source 없음 = 빈 씬 템플릿(name 필수), 있음 = 그 프로젝트의 이미지 없는 사본(name 없으면 「원본 이름 복사본」) */
export interface AgentSceneTemplateMakeRequest {
  source?: string;
  name?: string;
}

/** image_derive new_variant 의 프롬프트 구성(화면 3택과 같은 값 — comboSource.VariantPromptLayout) */
export type AgentVariantLayout = 'single' | 'shared' | 'snapshot';

/** 마스크 사각형(원본 이미지 픽셀 — 왼쪽 위 기준, 너비·높이 > 0) */
export interface AgentPixelRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** inpaint_image — 변형 씬 하나의 지금 사정(variantAttachInspect) */
export interface AgentVariantAttachInspect {
  /** 지금 원본 이미지의 픽셀 크기(needSize 일 때만 — 원본이 없거나 못 읽으면 없음) */
  current?: { width: number; height: number };
  /** 새 이미지가 지금 원본 파일과 같은 내용인가(못 읽으면 false) */
  sameImage: boolean;
  /** 새 이미지로 바꿀 때 기존 마스크 판정(화면 「일괄 이미지 첨부」와 같음 — 인페인트가 아니거나 새 이미지가 없으면 'none') */
  mask: 'none' | 'keep' | 'reset';
  /** 판정한 마스크 경로(대입 때 그대로인지 본다) */
  maskPath: string;
}

/** inpaint_image — 씬 하나에 대입할 것(variantAttachAssign) */
export interface AgentVariantAttachAssign {
  scene: string;
  /** 준비 때 본 워크플로우(대입 직전 같은지 본다) */
  workflowType: string;
  /** 새 원본 이미지(저장한 파일 이름·픽셀 크기·기존 마스크 판정 — 같은 항목에 새 마스크가 있으면 'none') */
  image?: { path: string; width: number; height: number; mask: 'none' | 'keep' | 'reset'; maskPath: string };
  /** 새 마스크 파일 이름(마스크 통째 교체) */
  mask?: string;
  /** Focused — rect 가 있으면 그 사각형(원본 픽셀, 규칙 통과한 값), enabled 는 켬끔 */
  focus?: { rect?: AgentPixelRect; enabled: boolean };
}

/** inpaint_image — 대입 결과 */
export type AgentVariantAttachOutcome =
  | {
      ok: true;
      scenes: readonly {
        name: string;
        /** 실제로 바뀐 칸이 있는가 */
        changed: boolean;
        /** 새 이미지와 크기가 달라 마스크 참조를 비웠는가 */
        maskCleared: boolean;
        /** 이미지로 맞춘 씬 해상도(요청 크기)와 1MP 초과 안내(화면과 같은 글) */
        resolution?: { width: number; height: number };
        paidNotice?: string;
        /** 대입 뒤 Focused 값(Focused 키가 있는 프리셋만) */
        focus?: { enabled: boolean; rect: AgentPixelRect | null };
      }[];
    }
  | { ok: false; reason: 'gone' | 'failed'; detail?: string };

/** 새 변형 씬 하나의 읽기 결과(variantRead) */
export type AgentVariantReadOutcome =
  | {
      ok: true;
      /** 저장·대입에 그대로 넘기는 값(열어 보지 않음) */
      draft: unknown;
      /** 원본 이미지 크기(픽셀) */
      width: number;
      height: number;
      /** 새 씬 해상도(이미지 크기 기준 — 64 배수 올림). 모르면 없음(원본 씬 해상도를 물려줌) */
      resolution?: { width: number; height: number };
      /** 1MP 초과 안내(사실만) */
      paidNotice?: string;
      /** 실제로 쓰인 구성. inherited = 원본이 조합 모드 변형 씬이라 그 조합을 물려받음(넘긴 값 무시), fromCurrent = 「현재 프롬프트 → 중간」 */
      layout: AgentVariantLayout;
      inherited: boolean;
      fromCurrent: boolean;
    }
  | { ok: false; reason: 'read-failed' | 'decode-failed' | 'no-setup'; detail?: string };

/** image_mark 의 씬 하나(imageStateUndo.SceneImageMarkPlan 과 같은 모양 — 씬은 읽기 모양) */
export interface AgentImageMarkPlan {
  scene: AgentSceneView;
  favoriteOn?: readonly string[];
  favoriteOff?: readonly string[];
  /** 파일 이름 = 그 파일로, null = 풂, 생략 = 그대로 */
  bookmark?: string | null;
}

export interface AgentImageMarkOutcome {
  favorites: number;
  bookmarks: number;
  saved: Promise<void>;
}

/** delete 의 target: image 휴지통 보내기 묶음(실행기 openImageBin) */
export interface AgentImageBinBatch {
  /**
   * 한 씬의 이미지 파일들(이름)을 이미지 휴지통으로(화면 삭제와 같은 기록기 — 휴지통 이동·캐시 무효화·목록 재로딩). **첫 await 전에 서비스
   * 호출을 시작한다.** 돌려줌 = 옮긴 파일·옮기지 못한 파일(이름). 예외는 던진다.
   */
  put(scene: AgentSceneView, files: readonly string[]): Promise<{ moved: string[]; failed: string[] }>;
  /** 옮긴 것 전부를 되돌리기 1항목으로(동기 — 열린 편집 세션 확정 → 바깥 묶음(labelOf) → 기록기 commit). 두 번째부터는 아무것도 하지 않는다. */
  commit(labelOf: (count: number, sceneNames: readonly string[]) => string): boolean;
}

/** trash_restore 의 target: image 한 씬의 결과(TrashService.restoreImages 와 같은 모양 — 파일 이름) */
export interface AgentImageBringBackOutcome {
  restored: string[];
  failed: string[];
  /** failed 중 휴지통에도 원래 자리에도 없던 것 */
  missing: string[];
}

/** delete 의 휴지통 보내기 묶음(실행기 openSceneBin) */
export interface AgentSceneBinBatch {
  /**
   * 씬 하나를 씬 휴지통으로(화면 삭제와 같은 기록기 — 휴지통 이동이 확인된 뒤에만 씬이 목록에서 빠진다). **첫 await 전에 서비스 호출을
   * 시작한다.** 돌려줌 = 휴지통 안 이름(슬롯), 다른 창 잠금으로 조용히 돌아왔으면 undefined, 이동 실패는 던진다(씬·기록 그대로).
   */
  put(scene: AgentSceneView): Promise<string | undefined>;
  /**
   * 옮긴 씬 전부를 되돌리기 1항목으로(동기 — 열린 편집 세션 확정 → 바깥 묶음(labelOf(옮긴 씬 이름들)) → 기록기 commit). 두 번째부터는
   * 아무것도 하지 않는다. 기록했으면 true.
   */
  commit(labelOf: (names: readonly string[]) => string): boolean;
}

/** prompt_replace 의 사전 세팅 고침 하나(대상 하나 = editWorkflowFields 한 번 — preset_edit 의 editWorkflow 와 같은 재료) */
export interface AgentWorkflowReplace {
  holders: { preset?: unknown; shared?: unknown };
  targets: readonly AgentWorkflowTarget[];
  mutate: () => void;
}

/** prompt_replace 가 한 묶음으로 고치는 것(없는 부분은 비움) */
export interface AgentReplaceParts {
  scenes: AgentScenePromptEdit | null;
  workflows: readonly AgentWorkflowReplace[];
  pieces: readonly AgentPieceStep[];
  /**
   * 프로젝트 캐릭터 프리셋의 글 칸 고침(빈 곳 메우기 1차 — 없으면 비움). 실행기는 같은 바깥 묶음 안에서 앱 쪽
   * models/agentCharacterPresetApp.ts 의 함수(editCharacterPresets 하위 칸)로 넘긴다. 적용된 사본(공용 설정)은 건드리지 않는다.
   */
  characterPresets?: readonly AgentCharacterPresetReplace[];
}

/** prompt_replace 의 캐릭터 프리셋 칸 하나의 새 글(이름 = 지금 목록의 이름) */
export interface AgentCharacterPresetReplace {
  name: string;
  field: 'characterPrompt' | 'characterUC' | 'backgroundPrompt';
  text: string;
}

/** scene_write 의 씬 하나(바뀌는 씬만 — fields = 그 씬에서 바뀌는 칸) */
export interface AgentSceneContentWrite {
  scene: AgentSceneView;
  spec: SceneContentSpec;
  fields: readonly SceneContentField[];
}

/** scene_write(type 'inpaint')의 변형 씬 하나(바뀌는 씬만 — fields = sceneContentWrite.variantContentChanges 의 결과) */
export interface AgentVariantContentWrite {
  scene: AgentSceneView;
  spec: VariantContentSpec;
  fields: readonly string[];
  /** 조합을 쓰는 변형 씬인가(comboMode.isComboVariant — 준비 단계에서 정함) */
  combo: boolean;
}

/** character_preset_write 가 받는 글 칸(바이브·레퍼런스·대표 이미지·글로벌 링크는 받지 않음) */
export type AgentCharacterPresetTextField =
  | 'characterPrompt'
  | 'characterUC'
  | 'backgroundPrompt'
  | 'filenamePrefix'
  | 'filenameSuffix';

/**
 * character_preset_write 의 실행 단계(준비 단계가 사본 위에서 끝까지 돌려 보고 정한 그대로 — 실행기·앱 쪽은 판단하지 않고 실행만).
 * 이름은 그 단계 직전의 목록 이름.
 */
export type AgentCharacterPresetStep =
  /** 있는 프리셋의 글 칸 고침(적은 칸만) + newName 이면 이름 변경(Session.updateCharacterPreset — 적용 태그도 따라감) */
  | { kind: 'edit'; name: string; newName?: string; fields: Readonly<Partial<Record<AgentCharacterPresetTextField, string>>> }
  /** 새로 만들기(맨 끝) — copyFrom 이면 화면 복제와 같은 사본(toJSON 재역직렬화·글로벌 링크 끊음) 뒤 적은 칸을 덮음. 이름은 준 그대로. */
  | { kind: 'create'; name: string; copyFrom?: string; fields: Readonly<Partial<Record<AgentCharacterPresetTextField, string>>> }
  /** 프리셋 이름 전부의 새 순서(Map 을 그 순서로 다시 세움) */
  | { kind: 'order'; names: readonly string[] }
  /** 지금 고른 작업 종류에 「캐릭터 프롬프트로 적용」(AppService.applyCharacterPresetToSession 코어 — 토스트·창 닫기 없음) */
  | { kind: 'apply'; name: string }
  /** 그 이름의 적용 항목만 제거(AppService.removeAppliedCharacterPresetsQuiet — 토스트 없는 해제 코어) */
  | { kind: 'unapply'; name: string };

/** image_attach 의 레퍼런스 모델 사정(앱 쪽이 정규화한 전역 모델 — 문구는 agentImageAttach.ts 가 고른다) */
export interface AgentReferenceModel {
  /** 정규화한 모델 버전(ModelVersion 값) */
  version: string;
  /** 이 모델이 캐릭터 레퍼런스를 받는가(referenceEditorSpec.supported) */
  supported: boolean;
  /** 받지 않는 사유(referenceEditorSpec.blockReason) */
  blockReason?: 'v4' | 'v5-medium';
  /** 「의상」 종류를 받는가(referenceEditorSpec.outfit — 화면이 종류 선택지에 「의상」을 보이는 조건) */
  outfit: boolean;
  /** 세기 상한(referenceEditorSpec.strengthMax — 화면 슬라이더의 상한) */
  strengthMax: number;
  /**
   * 바이브 사정(vibeEditorSpec — 공용 설정의 바이브 버튼 잠금과 같은 재료, 2026-12-10). supported = 바이브를 받는 모델,
   * exclusiveWithReferences = 보낼 캐릭터 레퍼런스가 있으면 바이브를 쓰지 않는 모델(V4.5 계열). 없으면 모름(공용 설정 바이브는 거부).
   */
  vibe?: { supported: boolean; exclusiveWithReferences: boolean };
}

/** 레퍼런스 종류(ReferenceItem.referenceType 과 같은 글자 — 결과에 나오는 값과 입력이 같다) */
export const AGENT_REFERENCE_TYPES = ['character', 'style', 'character&style', 'costume'] as const;
export type AgentReferenceType = (typeof AGENT_REFERENCE_TYPES)[number];

/**
 * image_attach 의 파일 하나 읽기 결과. ok false 의 reason = backend 의 거부 사유(not-absolute·network·extension·missing·not-file·too-large·
 * read-failed·unsupported) 또는 렌더러 검사(not-image = 바이트 시그니처가 PNG·JPEG·WebP 가 아님 / decode-failed = 이미지로 열리지 않음 /
 * empty-size = 가로나 세로가 0).
 */
export type AgentImageReadOutcome =
  | { ok: true; base64: string; bytes: number; width: number; height: number; format: 'png' | 'jpeg' | 'webp' }
  | {
      ok: false;
      reason:
        | 'not-absolute'
        | 'network'
        | 'extension'
        | 'missing'
        | 'not-file'
        | 'too-large'
        | 'read-failed'
        | 'unsupported'
        | 'not-image'
        | 'decode-failed'
        | 'empty-size'
        | 'scope';
      bytes?: number;
    };

/** image_attach 의 대입 요청(저장을 마친 파일 이름들 — 준비 단계가 정한 대상) */
export interface AgentImageAttachAssign {
  /**
   * preset = 그 이름의 캐릭터 프리셋, shared = 지금 고른 작업 종류의 공용 설정(field = 레퍼런스 칸 이름, vibeField = 바이브 칸 이름 —
   * 바이브를 더하거나 고칠 때만)
   */
  target: { kind: 'preset'; name: string } | { kind: 'shared'; workflowType: string; field: string; vibeField?: string };
  /** 새 대표 이미지 파일 이름(vibes 폴더) — 프리셋 대상만 */
  representativeImage?: string;
  /**
   * 대표 이미지 비우기(clear_representative_image, 2026-12-12) — 프리셋 대상만, representativeImage 와 함께 오지 않음. 참조만 비우고
   * 이미지 파일은 지우지 않는다(사람 화면 캐릭터 프리셋 편집 창의 대표 이미지 「삭제」와 같음). 같은 기록 안.
   */
  clearRepresentativeImage?: boolean;
  /** 뒤에 더할 레퍼런스(references 폴더 파일 이름·원본 크기 — 0 이면 적지 않음). referenceType·strength 가 없으면 새 레퍼런스 기본값 */
  references: readonly {
    path: string;
    srcWidth: number;
    srcHeight: number;
    referenceType?: AgentReferenceType;
    strength?: number;
    /** 원래 이름(attachedImageName — 생성 이미지 = 씬 이름/파일 이름, PC 파일 = 파일 이름) */
    srcName?: string;
  }[];
  /** 새 레퍼런스 기본값을 고를 모델(imageAttachModel 의 version) */
  modelVersion: string;
  /**
   * 이미 붙은 레퍼런스 고치기(edit_references — 준비 단계가 지금 값과 다른 칸만 남긴 것). index = 더하기 전 목록의 번호. referenceType 이
   * 있으면 preferSameOutfit 을 지운다(화면과 같음). 더하기와 같은 기록 안에서 먼저 고친다. 없거나 빈 배열 = 고치지 않음.
   */
  edits?: readonly AgentReferenceEdit[];
  /** 뒤에 더할 바이브(vibes 폴더 파일 이름). strength·info 가 없으면 새 바이브 기본값(vibeEditorSpec.VIBE_NEW_DEFAULTS) */
  vibes?: readonly { path: string; strength?: number; info?: number; srcName?: string }[];
  /** 이미 붙은 바이브 고치기(edit_vibes — 지금 값과 다른 칸만). index = 더하기 전 목록의 번호. 더하기와 같은 기록 안에서 먼저 고친다 */
  vibeEdits?: readonly AgentVibeEdit[];
  /**
   * 이미 붙은 레퍼런스·바이브 빼기(remove_references·remove_vibes, 2026-12-12) — 더하기 전 목록의 번호(고치기와 겹치지 않음). 목록의 항목만
   * 빼고 이미지 파일·인코딩 캐시 파일은 지우지 않는다(사람 화면의 삭제 버튼과 같음). 같은 기록 안에서 고치기 다음, 더하기 전에 뺀다.
   */
  removeReferences?: readonly number[];
  removeVibes?: readonly number[];
}

/** 바이브 하나 고치기(바뀌는 칸만 — 화면에서 고칠 수 있는 세기·정보 추출) */
export interface AgentVibeEdit {
  index: number;
  strength?: number;
  info?: number;
}

/** 레퍼런스 하나 고치기(바뀌는 칸만) */
export interface AgentReferenceEdit {
  index: number;
  referenceType?: AgentReferenceType;
  strength?: number;
  enabled?: boolean;
}

/**
 * image_attach 대입 결과. ok false 면 아무것도 바뀌지 않았다(되돌림 포함).
 *   gone = 대상(프리셋·공용 설정·레퍼런스 칸)이 없어짐 / not-current = 공용 설정 대상인데 지금 창의 프로젝트가 아님 /
 *   shrank = 있던 프리셋·레퍼런스 항목이 빠져 통째로 되돌림 / failed = 대입 중 오류로 되돌림(detail = 오류 글)
 */
export type AgentImageAttachRunOutcome =
  | {
      ok: true;
      /** 붙인 뒤 그 레퍼런스 목록의 총수 */
      referenceCount: number;
      /** 새로 더한 항목의 값(더한 순서) */
      added: readonly { referenceType: string; strength: number }[];
      /** 고친 항목의 고친 뒤 값(edits 순서) — edits 가 없으면 생략 */
      edited?: readonly { index: number; referenceType: string; strength: number; enabled: boolean }[];
      /** 바이브를 더하거나 고치거나 뺐을 때 — 붙인 뒤 그 바이브 목록의 총수, 더한 항목의 값, 고친 항목의 고친 뒤 값 */
      vibeCount?: number;
      addedVibes?: readonly { strength: number; info: number }[];
      editedVibes?: readonly { index: number; strength: number; info: number }[];
    }
  | { ok: false; reason: 'gone' | 'not-current' | 'shrank' | 'failed'; detail?: string };

/** 캐릭터 프리셋 쓰기의 사람 충돌 재료 */
export interface AgentCharacterPresetBlock {
  /** 캐릭터 프리셋 관리 창이 열려 있음(편집 폼이 사본을 들고 있다가 저장 때 덮음) */
  managerOpen: boolean;
  /** 순차 생성이 도는 중(running·paused) */
  cycling: boolean;
}

/**
 * 캐릭터 프리셋 쓰기 실행 결과. ok false 면 아무것도 바뀌지 않았다(되돌림 포함). changed = 기록 전후의 캐릭터 상태가 실제로 다름.
 *   not-current = 대상 프로젝트가 지금 창의 프로젝트가 아님 / no-workflow = 적용·해제인데 고른 작업 종류가 없음 /
 *   shrank = 있던 프리셋 객체가 줄어 통째로 되돌림 / failed = 단계 실행 중 오류로 통째로 되돌림(detail = 오류 글)
 */
export type AgentCharacterPresetRunOutcome =
  | { ok: true; changed: boolean }
  | { ok: false; reason: 'not-current' | 'no-workflow' | 'shrank' | 'failed'; detail?: string };

/** 글로벌 캐릭터 프리셋 목록(id·이름·글로벌의 바뀐 시각 — 프로젝트 사본의 fromGlobalRev 와 비교) */
export interface AgentGlobalCharacterPresetList {
  loaded: boolean;
  list: readonly { id: string; name: string; updatedAt: number }[];
}

/** 글로벌 불러오기 결과 — 항목별(준 순서). status = 실행 직전 판정(added 추가·updated 사본 갱신·unchanged 그대로). name = 프로젝트 안 이름 */
export interface AgentGlobalImportOutcome {
  items: readonly (
    | { id: string; ok: true; name: string; status: 'added' | 'updated' | 'unchanged' }
    | { id: string; ok: false; reason: string }
  )[];
  /** 기록 전후의 캐릭터 상태가 실제로 다름 */
  changed: boolean;
}

/** 글로벌 사전 세팅 목록(id·이름 — 내용은 싣지 않음)과 불러올 수 있는 작업 종류 */
export interface AgentGlobalStylePresetList {
  loaded: boolean;
  list: readonly { id: string; name: string }[];
  targetTypes: readonly string[];
  frozenTypes: readonly string[];
}

/** 글로벌 사전 세팅 불러오기 결과 — 항목별(준 순서). name = 프로젝트 안 이름(겹치면 뒤에 숫자가 붙은 이름) */
export interface AgentStylePresetImportOutcome {
  items: readonly ({ id: string; ok: true; name: string } | { id: string; ok: false; reason: string })[];
  /** 하나라도 들어갔음 */
  changed: boolean;
}

/** scene_manage 의 실행 단계(준비에서 정한 그대로 — 이름은 그 종류 목록의 이름) */
export type AgentArrangeStep =
  /** columns(묶음 3 파트 3-9) = 처음 내용 — 열마다 조각 글 목록. 없으면 화면 「씬 추가」와 같은 빈 조각 하나. */
  | { kind: 'add'; name: string; columns?: readonly (readonly string[])[]; content?: SceneContentSpec }
  | { kind: 'duplicate'; from: string; name: string }
  | { kind: 'move'; name: string; index: number }
  | { kind: 'sort' }
  /** 그 종류 씬 이름 전부를 새 순서로(준비 단계가 빠짐·모름·겹침을 거른 순열) — Session.reorderScenes 한 번 */
  | { kind: 'order'; names: readonly string[] }
  /**
   * 다른 프로젝트(씬 템플릿 포함)의 씬 하나를 맨 끝에(add_from — 묶음 3 파트 3-8, 묶음 6 갈래 B 에서 일반 프로젝트·변형 씬까지). project = 원본
   * 프로젝트, from = 원본 안 이름, name = 넣을 이름(번호가 붙었으면 바뀐 이름). make = 앱 쪽 불러오기(AgentSceneImportScenes)가 준 사본 만들기
   * (부를 때마다 새 사본 — 결과 이미지·월드컵 흔적을 뗀 것). 함수라 JSON 지문에 들지 않는다.
   */
  | { kind: 'import'; project: string; from: string; name: string; make: () => AgentSceneView | undefined }
  /** 빈 곳 메우기 1차 — names 를 새 시드 그룹으로(화면 메뉴 「새 그룹으로 묶기」와 같은 createSceneSeedGroup — 2개 이상) */
  | { kind: 'seed_new'; names: readonly string[] }
  /** names 를 anchor 씬이 든 그룹에(그룹은 실행 시점에 anchor 의 그룹으로 찾는다 — 앞 단계가 만든 그룹도) — assignScenesToSeedGroup */
  | { kind: 'seed_join'; anchor: string; names: readonly string[] }
  /** names 를 그룹에서 뺌(removeScenesFromSeedGroups) */
  | { kind: 'seed_leave'; names: readonly string[] }
  /** anchor 씬이 든 그룹의 그룹 시드(없음 = 비움) — 화면 그룹 시드 입력과 같은 setSceneSeedGroupSeed(그룹은 실행 시점에 anchor 로 찾는다) */
  | { kind: 'seed_value'; anchor: string; seed?: number };

/** add_from 원본의 씬 하나(앱 쪽 불러오기가 준 것 — 원본 순서) */
export interface AgentSceneImportScene {
  name: string;
  /** 사본 만들기(부를 때마다 새 사본). 불러올 때 한 번 시험해 만들어지는 씬만 싣는다. */
  make: () => AgentSceneView | undefined;
}

/** add_from 불러오기의 거부 사유(앱 쪽이 돌려주고 문구는 agentSceneArrange.ts 가 고른다) */
export type AgentSceneImportRefusal =
  /** 프로젝트 목록에 없는 이름 */
  | 'not-found'
  /** 앱 내부용 숨김 프로젝트(씬 템플릿이 아닌 숨김 — 사람 화면에 없음) */
  | 'internal'
  /** 씬 템플릿에서 변형 씬을 가져오려 함(씬 템플릿에는 변형 씬이 없다) */
  | 'template-inpaint'
  /** 지금 열린 프로젝트 자신 */
  | 'self'
  /** 씬 템플릿 지정 목록을 읽지 못한 상태(숨김 여부를 가릴 수 없음) */
  | 'unavailable'
  /** 원본이 다른 SDStudio 창에 열려 있음(불러오지 않음 — 디스크의 것이 낡았을 수 있다) */
  | 'other-window'
  /** 원본 프로젝트를 불러오지 못함 */
  | 'load-failed'
  /** 원본에 (읽을 수 있는) 그 종류 씬이 없음 */
  | 'empty';

/** 변형 씬 첨부 파일 복사 결과(sceneCopyFlow.copySceneAttachments 의 누적 — 인코딩 캐시는 세지 않음) */
export interface AgentSceneAttachmentCopy {
  copied: number;
  /** 이 프로젝트에 같은 이름이 이미 있어 건너뜀(덮어쓰지 않음) */
  skipped: number;
  /** 원본에 파일이 없거나 복사 실패(씬은 그대로 가져옴) */
  missing: number;
}

/**
 * add_from 불러오기 결과(앱 쪽 — 던지지 않는다). unreadable = 역직렬화가 안 돼 뺀 씬 수(사람 경로도 건너뜀). fromTemplate = 원본이 숨김 씬 템플릿.
 * copyAttachments = 변형 씬일 때만 — from(원본 안 이름)들의 첨부 파일(원본 이미지·마스크·바이브·레퍼런스·인코딩 캐시)을 이 프로젝트로 복사
 * (같은 이름이 있으면 건너뜀). 씬을 넣기 전에, 실행할 때만 부른다(계획 모드·거부 땐 부르지 않음).
 */
export type AgentSceneImportScenes =
  | {
      ok: true;
      project: string;
      fromTemplate: boolean;
      scenes: readonly AgentSceneImportScene[];
      unreadable: number;
      copyAttachments?: (from: readonly string[]) => Promise<AgentSceneAttachmentCopy>;
    }
  | { ok: false; refusal: AgentSceneImportRefusal; detail?: string };

/** preset_manage 의 실행 단계(준비에서 정한 그대로 — 이름은 그 작업 종류 목록의 이름) */
export type AgentPresetStep =
  | { kind: 'add'; name: string }
  | { kind: 'duplicate'; from: string; name: string }
  | { kind: 'rename'; from: string; name: string }
  | { kind: 'select'; name: string }
  /** 그 작업 종류 프리셋 이름 전부의 새 순서(준비 단계가 거른 순열) — 화면의 카드 끌어 옮기기와 같은 Session.movePreset 을 자리마다 */
  | { kind: 'order'; names: readonly string[] };

/** piece_edit 의 실행 단계(준비에서 정한 그대로 — 바뀌는 것만. group·name 은 이 프로젝트 라이브러리의 이름) */
export type AgentPieceStep =
  | { kind: 'add_group'; group: string }
  | { kind: 'add_piece'; group: string; name: string; prompt: string; multi: boolean }
  | { kind: 'edit_piece'; group: string; name: string; prompt?: string; multi?: boolean }
  /** 그 그룹 조각 이름 전부의 새 순서(준비 단계가 거른 순열 — 같은 조각 객체를 새 순서로) */
  | { kind: 'order'; group: string; names: readonly string[] }
  /**
   * import_global — 전역 그룹의 사본으로 이 프로젝트에 새 그룹(맨 끝). pieces = 준비 단계가 전역 그룹에서 떠 온 값(일반 객체 — 실행기가
   * Piece.fromJSON 으로 새 객체를 만든다). how = 화면 「전역 → 로컬 복사」 이름표의 방식(「새로」·「새 이름」)
   */
  | { kind: 'import_group'; group: string; pieces: readonly AgentPieceCopy[]; how: string }
  /** import_global — 같은 이름의 프로젝트 그룹 끝에 그 그룹에 없던 조각만 더함(있던 조각은 건드리지 않음) */
  | { kind: 'import_pieces'; group: string; pieces: readonly AgentPieceCopy[] };

/** 그룹 복사(import_global·to_global)로 옮기는 조각 하나의 값(일반 객체 — 원본 객체를 공유하지 않는다) */
export interface AgentPieceCopy {
  name: string;
  prompt: string;
  /** 원본 값 그대로(없으면 없음 — 화면의 toJSON 사본과 같은 저장 모양) */
  multi?: boolean;
}

/**
 * to_global 의 실행 단계(전역 조각 라이브러리 — 준비에서 정한 그대로). new_group = 전역에 새 그룹(맨 끝, how = 화면 「로컬 → 전역 복사」
 * 이름표의 방식), append = 같은 이름의 전역 그룹 끝에 그 그룹에 없던 조각만 더함(있던 조각은 건드리지 않음)
 */
export type AgentGlobalPieceStep =
  | { kind: 'new_group'; group: string; pieces: readonly AgentPieceCopy[]; how: string }
  | { kind: 'append'; group: string; pieces: readonly AgentPieceCopy[] };

/** 되돌리기 이름표를 고르는 데 쓰는 「실제로 바뀐 연산」(A4 파트 5 다듬기 — 하나면 그 연산을 이름표에) */
export type AgentArrangeLabelOp =
  | { op: 'add'; name: string }
  | { op: 'duplicate'; name: string; newName: string }
  | { op: 'move'; name: string }
  | { op: 'sort_by_name' }
  | { op: 'order' }
  /** add_from — project = 원본, fromTemplate = 원본이 씬 템플릿(이름표가 다름), count = 넣은 씬 수 */
  | { op: 'add_from'; project: string; fromTemplate: boolean; count: number }
  /** 시드 그룹에 넣음(새 그룹·있는 그룹) — count = 그룹이 바뀐 씬 수 */
  | { op: 'seed_group'; count: number }
  | { op: 'seed_ungroup'; count: number }
  /** 그룹 시드 정하기(seed 있음)·비우기 — label = 그 그룹의 이름표(새 그룹이면 null) */
  | { op: 'seed_set' | 'seed_clear'; label: string | null };

export type AgentPresetLabelOp =
  | { op: 'add'; name: string }
  | { op: 'duplicate'; name: string; newName: string }
  | { op: 'rename'; name: string; newName: string }
  | { op: 'select'; name: string }
  | { op: 'order' };

export type AgentPieceLabelOp =
  | { op: 'add_group'; group: string }
  | { op: 'add_piece'; group: string; name: string }
  | { op: 'edit_piece'; group: string; name: string; textChanged: boolean }
  | { op: 'order'; group: string }
  /** 그룹 복사 — group = 받는 쪽 그룹 이름, how = 화면 이름표의 방식(「새로」·「병합」·「새 이름」) */
  | { op: 'import_global'; group: string; how: string }
  | { op: 'to_global'; group: string; how: string };

/** 조각 휴지통 되살리기의 겹침 정책(trash_restore 의 on_conflict) — 덮어쓰기는 열지 않는다 */
export type AgentPieceConflictPolicy = 'rename' | 'skip';

/** 조각 휴지통 되살리기 결과(앱 쪽 restoreFromPieceTrash 의 결과에서 옮긴 값) */
export interface AgentPieceBringBackOutcome {
  /** false = 정책 없이 충돌이 있어 아무것도 바꾸지 않음 */
  applied: boolean;
  missing: readonly string[];
  conflicts: readonly { itemId: string; group: string; piece: string }[];
  /** how: added 새로 넣음 / filled 같은 이름 빈 조각에 채움 / renamed 새 이름으로 / overwritten(에이전트는 쓰지 않음) */
  restored: readonly { itemId: string; group: string; piece: string; as: string; how: 'added' | 'filled' | 'renamed' | 'overwritten' }[];
  skipped: readonly { itemId: string; group: string; piece: string }[];
  recreatedGroups: readonly string[];
  /** 휴지통에서 빠진 항목(전부 되살아남) */
  removedItemIds: readonly string[];
}

/** 사전 세팅·캐릭터 프리셋을 휴지통으로 옮긴 결과(앱 쪽 presetTrashUndo 의 결과에서 옮긴 값) */
export interface AgentPresetBinMoved {
  /** 만든 휴지통 항목(옮긴 순서) */
  items: readonly { id: string; name: string }[];
  /** 지금 목록에 없어 옮기지 못한 이름 */
  missing: readonly string[];
  /** 하나도 옮기지 않은 사유(사전 세팅 — 마지막 하나 규칙) */
  refused?: string;
}

/** 사전 세팅·캐릭터 프리셋 휴지통 되살리기 결과(앱 쪽 restoreFromPresetTrash 의 결과에서 옮긴 값) */
export interface AgentPresetBringBackOutcome {
  /** false = 정책 없이 이름이 겹쳐 아무것도 바꾸지 않음 */
  applied: boolean;
  conflicts: readonly { itemId: string; name: string }[];
  missing: readonly string[];
  /** 요청한 id 순서대로 항목마다 — restored 원래 이름 / renamed 번호 붙인 새 이름(as) / skipped 휴지통에 남김 / failed(reason) */
  entries: readonly {
    itemId: string;
    name: string;
    workflowType?: string;
    status: 'restored' | 'renamed' | 'skipped' | 'failed';
    as?: string;
    reason?: string;
  }[];
}

/** 고친 뒤 기록에 넘기는 것(WriteSteps.activity + 프로젝트) */
export interface AgentAppliedActivity {
  tool:
    | 'scene_prompt_edit'
    | 'preset_edit'
    | 'prompt_insert'
    | 'scene_slots_edit'
    | 'scene_manage'
    | 'scene_rename'
    | 'preset_manage'
    | 'piece_edit'
    | 'prompt_replace'
    | 'delete'
    | 'trash_restore'
    | 'project_create'
    | 'project_manage'
    | 'project_batch_create'
    | 'scene_write'
    | 'character_preset_write'
    | 'image_attach'
    | 'inpaint_image'
    | 'queue_edit'
    // 묶음 5 파트 2 — 이미지 즐겨찾기·북마크 절대값
    | 'image_mark'
    // 생성 이미지로 새것 만들기(복제·다른 씬으로 복사·새 변형 씬)
    | 'image_derive';
  /** 되돌리기 이름표 그대로 */
  label: string;
  changedCount: number;
  /** 씬 이름들 또는 사전 세팅 이름 */
  targets: readonly string[];
  /**
   * 알림의 「되돌리기」 단추를 그 호출이 쌓은 맨 위 항목에 이을까(기본 true). false = 단추 없는 알림 — 한 호출이 되돌리기 항목을
   * 여럿 쌓아(scene_rename 이 둘 이상 바꿈) 단추 한 번이 일부만 되돌리게 될 때.
   */
  linkUndo?: boolean;
  /**
   * 알림 문구를 그대로 쓸 때(묶음 4 queue_edit — 예약 넣기·빼기). 되돌리기 기록이 없는 일이라 「고쳤습니다 … 되돌리기 단추로」 문구를
   * 쓰면 틀린 안내가 되므로, 이 문구 한 건을 단추 없이 따로 띄운다(「N건 고쳤습니다」에 세지 않음). 없으면 종전 알림.
   */
  notice?: string;
}

/**
 * 작업 공간 범위의 쓰기가 한 뒤 기록에 넘기는 것(세션 없음 — 묶음 3 파트 3-2). tool 은 AgentAppliedActivity 와 같은 도구 이름 유니언
 * (새 도구는 그 파트에서 이 유니언과 models/agentActivity 의 AgentActivityTool 에 함께 더한다).
 */
export interface AgentWorkspaceAppliedActivity {
  tool: AgentAppliedActivity['tool'];
  /** 알림·「최근 한 일」에 보일 요약(되돌리기 이름표가 있으면 그것 그대로) */
  label: string;
  changedCount?: number;
  /** 대상 이름(만든 프로젝트 이름 등) */
  targets?: readonly string[];
  /** 「최근 한 일」의 프로젝트 칸(없으면 빈 칸) */
  project?: string;
  /** 그 호출이 쌓은 전역 되돌리기 스택(GLOBAL_UNDO_SCOPE)의 항목 id — 있을 때만 알림에 「되돌리기」 단추 */
  undoEntryId?: number;
  /** 만들기 종류의 기록이면 만든 프로젝트 이름 — 알림이 「에이전트가 만들었습니다: 프로젝트 「이름」」(되돌리기 단추 없음) */
  createdProject?: string;
  /**
   * 여러 개 만들기의 기록이면(묶음 3 파트 3-7) 만든 프로젝트 수·새 폴더·만든 폴더 전부·폴더 전용 템플릿 사본 이름 — 알림이 한 건
   * 「에이전트가 만들었습니다: 프로젝트 N개」(되돌리기 단추 없음). 프로젝트마다 알리지 않는다.
   */
  createdBatch?: AgentCreatedBatch;
}

/** 여러 개 만들기 알림의 재료(models/agentActivity 의 같은 이름 칸과 같은 모양) */
export interface AgentCreatedBatch {
  projects: number;
  newFolder?: string;
  folders: readonly string[];
  folderTemplate?: string;
}

export interface AgentAppliedRecord extends AgentAppliedActivity {
  session: AgentSessionView;
  project: string;
}

export const NO_WRITER =
  '이 창에는 쓰기 실행기가 연결돼 있지 않아 실행하지 않았습니다. SDStudio의 문제이니 사용자에게 알려 주세요.';

/** 입력 중인 곳을 가릴 수 없을 때(전부 거부) */
export const HUMAN_TYPING =
  '사용자가 지금 SDStudio의 프롬프트 입력 칸에서 입력 중이라(입력 칸에 초점이 있음) 편집하지 않았습니다. 입력을 마치고 입력 칸 밖을 한 번 누른 뒤 다시 시도해 달라고 알려 주세요.';

/** 고칠 씬의 입력 칸에서 입력 중일 때 */
export function humanTypingSceneReason(name: string): string {
  return `사용자가 지금 SDStudio에서 「${name}」 씬의 프롬프트 입력 칸에 입력 중이라(입력 칸에 초점이 있음) 편집하지 않았습니다. 입력을 마치고 입력 칸 밖을 한 번 누른 뒤 다시 시도해 달라고 알려 주세요.`;
}

/** 프로젝트 사전 세팅의 입력 칸에서 입력 중일 때(preset_edit) */
export const HUMAN_TYPING_PRESET =
  '사용자가 지금 SDStudio에서 사전 세팅(그림체·공용 설정·추가 프롬프트)의 프롬프트 입력 칸에 입력 중이라(입력 칸에 초점이 있음) 편집하지 않았습니다. 입력을 마치고 입력 칸 밖을 한 번 누른 뒤 다시 시도해 달라고 알려 주세요.';

/** 조각 편집 창의 입력 칸에서 입력 중일 때(piece_edit — A4 파트 5) */
export const HUMAN_TYPING_PIECE =
  '사용자가 지금 SDStudio의 프롬프트조각 편집 창에서 조각 글 입력 칸에 입력 중이라(입력 칸에 초점이 있음) 편집하지 않았습니다. 입력을 마치고 입력 칸 밖을 한 번 누른 뒤 다시 시도해 달라고 알려 주세요.';

const sameScene = (a: AgentSceneRef, b: AgentSceneRef) => a.type === b.type && a.name === b.name;

/**
 * 대입 직전(동기) 사람과의 충돌 판정 — 거부 사유 하나, 통과면 null. 입력 중이 편집 창보다 먼저(안내가 더 구체적이라 —
 * 둘이 겹쳐도 문구는 하나).
 *   · 입력 중인 곳을 가릴 수 없음 → 전부 거부(모르면 안전한 쪽)
 *   · 씬에서 입력 중 → 그 씬이 대상에 있을 때만 거부
 *   · 사전 세팅에서 입력 중 → 사전 세팅을 고칠 때(preset_edit)만 거부
 *   · 조각 라이브러리에서 입력 중 → 조각 라이브러리를 고칠 때(piece_edit — targets.pieces)만 거부, 그 밖의 도구는 통과(A4 파트 5).
 *     편집 세션의 주인 꼬리표는 조각 전체 단위라 프로젝트 조각·전역 조각의 입력을 가리지 않는다(어느 쪽이든 piece_edit 거부 — 안전한 쪽).
 *   · 편집 창에 열린 씬이 대상에 있음 → 거부(editingSceneReason — 관문과 같은 문구)
 */
export function humanConflictReason(
  human: AgentHumanEdit,
  editing: readonly AgentSceneRef[],
  targets: AgentWriteTargets,
): string | null {
  switch (human.kind) {
    case 'unknown':
      return HUMAN_TYPING;
    case 'scene':
      if (targets.scenes.some((t) => sameScene(t, human))) return humanTypingSceneReason(human.name);
      break;
    case 'workflow':
      if (targets.workflow) return HUMAN_TYPING_PRESET;
      break;
    case 'piece':
      if (targets.pieces) return HUMAN_TYPING_PIECE;
      break;
    default:
      break;
  }
  const hit = targets.scenes.find((t) => editing.some((e) => sameScene(t, e)));
  return hit ? editingSceneReason(hit.name) : null;
}

export function writerOf(deps: AgentReadDeps): AgentWriteOps | undefined {
  return deps.writer;
}

export function writerAvailable(ctx: ActionContext<AgentReadDeps>): true | string {
  return ctx.deps.writer ? true : NO_WRITER;
}

export function requireWriteSession(deps: AgentReadDeps): AgentSessionView {
  const s = deps.getSession();
  if (!s) throw new ActionInputError(NO_PROJECT);
  return s;
}

// ── 입력 도우미 ──

export function readItemArgs(item: unknown, where: string, allowed: readonly string[]): Record<string, unknown> {
  if (!item || typeof item !== 'object' || Array.isArray(item)) {
    throw new ActionInputError(`${where}는 객체여야 합니다.`);
  }
  const obj = item as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    if (!allowed.includes(key)) {
      throw new ActionInputError(`${where}: 알 수 없는 입력 「${key}」 — 받는 입력: ${allowed.join(', ')}`);
    }
  }
  return obj;
}

export function itemString(
  obj: Record<string, unknown>,
  key: string,
  where: string,
  maxLength: number,
  opts: { required?: boolean; nonEmpty?: boolean } = {},
): string | undefined {
  const v = obj[key];
  if (v === undefined) {
    if (opts.required) throw new ActionInputError(`${where}: ${key}가 필요합니다.`);
    return undefined;
  }
  if (typeof v !== 'string' || v.length > maxLength) {
    throw new ActionInputError(`${where}: ${key}는 ${maxLength}자 이하의 문자열이어야 합니다.`);
  }
  if (opts.nonEmpty && v.length === 0) throw new ActionInputError(`${where}: ${key}가 비었습니다.`);
  return v;
}

export function itemInt(
  obj: Record<string, unknown>,
  key: string,
  where: string,
  max: number,
  required: boolean,
): number | undefined {
  const v = obj[key];
  if (v === undefined) {
    if (required) throw new ActionInputError(`${where}: ${key}가 필요합니다.`);
    return undefined;
  }
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > max) {
    throw new ActionInputError(`${where}: ${key}는 0~${max} 사이의 정수여야 합니다.`);
  }
  return v;
}

export function itemSceneType(obj: Record<string, unknown>, where: string): 'scene' | 'inpaint' {
  const v = obj.type;
  if (v === undefined) return 'scene';
  if (v !== 'scene' && v !== 'inpaint') throw new ActionInputError(`${where}: type은 'scene' 또는 'inpaint'여야 합니다.`);
  return v;
}

export function itemArray(obj: Record<string, unknown>, key: string, max: number): unknown[] {
  const v = obj[key];
  if (!Array.isArray(v) || v.length === 0) throw new ActionInputError(`${key}는 1개 이상의 배열이어야 합니다.`);
  if (v.length > max) throw new ActionInputError(`${key}는 한 번에 ${max}개까지입니다. 나눠서 부르세요.`);
  return v;
}

export const textOf = (v: unknown): string => (typeof v === 'string' ? v : '');

/** 캐릭터 프롬프트 목록(CharacterPrompt[])의 index 번째 prompt/uc 를 바꾼 새 배열(배열 변경 메서드 없이 — 소스 검사). */
export function withCharacterPart(list: readonly any[], index: number, part: 'prompt' | 'uc', text: string): any[] {
  return list.map((c, k) => (k === index ? { ...c, [part]: text } : c));
}

export function sceneKeyOf(type: 'scene' | 'inpaint', name: string): string {
  return `${type}\u0000${name}`;
}

export function sceneKindWord(type: 'scene' | 'inpaint'): string {
  return type === 'scene' ? '생성' : '변형';
}

export function findScene(
  session: AgentSessionView,
  type: 'scene' | 'inpaint',
  name: string,
): AgentSceneView | undefined {
  return (type === 'scene' ? session.scenes : session.inpaints).get(name);
}

// ── 개정 번호 대조 ──

export const REVISION_OTHER_PROJECT =
  '다른 프로젝트가 열려 있습니다 — 지금 SDStudio 창에 열린 프로젝트에서 다시 읽은 뒤(scene_read·preset_read) 편집할 내용을 정하세요.';
export const REVISION_CHANGED =
  '읽은 뒤 바뀌었습니다(사용자가 편집했거나 다른 편집이 있었음) — 다시 읽고 새 revision으로 편집할 내용을 다시 정하세요.';
export const REVISION_MALFORMED = 'revision 모양이 다릅니다 — "last_read"를 넣거나 읽기 도구가 준 revision을 그대로 넣으세요.';
/** "last_read" 인데 지금 번호를 내준 적이 없을 때(항목 번호 — agentRevision.compareRevision 의 unread) */
export const REVISION_UNREAD = '이 대상을 아직 읽지 않았거나 읽은 뒤 바뀌었습니다 — 다시 읽은 뒤 부르세요.';

/**
 * 목록 단위 번호(A4 파트 1 — 씬 목록 listRevision·사전 세팅 목록 listRevision·조각 그룹 revision·libraryRevision)가 읽은 뒤
 * 바뀌었을 때. 항목 번호의 문구(REVISION_CHANGED)와 구분된다.
 */
export const REVISION_LIST_CHANGED =
  '목록이 읽은 뒤 바뀌었습니다(사용자가 항목을 더하거나 지우거나 순서·이름·선택한 것을 바꿨을 수 있음) — 목록을 다시 읽고(scene_read·preset_read·piece_list) 새 listRevision(조각 그룹은 groups의 revision·libraryRevision)으로 편집할 내용을 다시 정하세요.';
export const REVISION_LIST_MALFORMED =
  '목록 번호의 모양이 다릅니다 — "last_read"를 넣거나 읽기 도구가 준 listRevision(조각 그룹은 groups의 revision·libraryRevision)을 그대로 넣으세요.';
/** "last_read" 인데 지금 목록 번호를 내준 적이 없을 때(목록 단위 번호 — compareRevision 의 unread) */
export const REVISION_LIST_UNREAD = '이 목록을 아직 읽지 않았거나 읽은 뒤 바뀌었습니다 — 목록을 다시 읽은 뒤 부르세요.';

/**
 * 받은 번호와 지금 번호가 같으면 null, 다르면 사유. scope 'list' = 목록 단위 번호(문구만 다름 — 대조 규칙은 같은 compareRevision).
 * 다른 프로젝트 문구는 둘이 같다.
 */
export function revisionProblem(given: string, current: string, scope: 'item' | 'list' = 'item'): string | null {
  // 새로 만들기 표식은 더하기만 하는 호출만 받는다(addOnlyRevisionProblem) — 여기까지 오면 고치는 호출에 넣은 것
  if (isCreateRevision(given)) return CREATE_REVISION_NOT_ADD_ONLY;
  switch (compareRevision(given, current)) {
    case 'same':
      return null;
    case 'other-project':
      return REVISION_OTHER_PROJECT;
    case 'changed':
      return scope === 'list' ? REVISION_LIST_CHANGED : REVISION_CHANGED;
    case 'unread':
      return scope === 'list' ? REVISION_LIST_UNREAD : REVISION_UNREAD;
    default:
      return scope === 'list' ? REVISION_LIST_MALFORMED : REVISION_MALFORMED;
  }
}

export const CREATE_REVISION_NOT_ADD_ONLY =
  'createRevision은 새로 만들기만 하는 호출에서만 씁니다 — 있던 것을 고치거나 순서를 바꾸려면 대상을 읽고 그 revision(또는 "last_read")을 넣으세요.';

/**
 * 더하기만 하는 호출의 번호 대조(2026-12-14 — 읽지 않고 새로 만들기). 받은 값이 새로 만들기 표식(project_overview 의 createRevision)이면
 * 프로젝트만 대조한다: addOnly(그 호출이 새 항목을 더하기만 하는가 — 부르는 쪽이 판정)가 아니면 사유, 다른 프로젝트면 사유.
 * 같은 이름은 각 도구의 준비 단계가 종전대로 거절한다. 표식이 아니면 종전 대조(revisionProblem) 그대로.
 */
export function addOnlyRevisionProblem(given: string, current: string, addOnly: boolean, scope: 'item' | 'list' = 'list'): string | null {
  if (!isCreateRevision(given)) return revisionProblem(given, current, scope);
  if (!addOnly) return CREATE_REVISION_NOT_ADD_ONLY;
  const g = parseRevision(given);
  const c = parseRevision(current);
  if (!g || !c) return scope === 'list' ? REVISION_LIST_MALFORMED : REVISION_MALFORMED;
  return g.project === c.project ? null : REVISION_OTHER_PROJECT;
}

/** 목록 단위 번호의 대조(revisionProblem(given, current, 'list') 의 줄임). */
export function listRevisionProblem(given: string, current: string): string | null {
  return revisionProblem(given, current, 'list');
}

// ── 결과 ──

export interface WriteProblem {
  /** 문제 항목(예: edits[2] 「S」) */
  item: string;
  reason: string;
}

export const ALL_OR_NOTHING_HEAD = '조건에 맞지 않는 항목이 있어 아무것도 바꾸지 않았습니다(전부 아니면 전무).';

/** 거부(아무것도 바꾸지 않음) — 항목별 사유를 모두. */
export function refusal(head: string, problems: readonly WriteProblem[], extra: Record<string, unknown> = {}): AgentToolResult {
  const lines = [head].concat(problems.map((p) => `- ${p.item}: ${p.reason}`));
  return {
    content: [{ type: 'text', text: lines.join('\n') }],
    structuredContent: { ok: false, changed: false, reason: head, problems: [...problems], ...extra },
    isError: true,
  };
}

/** 결과가 상한을 넘으면 slim(전/후 글을 뺀 모양)으로 다시 만든다 — 이미 고친 뒤라 거부할 수 없어서. */
export function sizedResult(data: Record<string, unknown>, slim: () => Record<string, unknown>): AgentToolResult {
  const full = okResult(data);
  if (full.bytes <= AGENT_RESULT_MAX_BYTES) return full.result;
  return okResult({ ...slim(), textsOmitted: true }).result;
}

/**
 * 실제 편집의 결과(2026-12-14 토큰 줄이기) — 모델에게는 늘 lean(전/후 글을 뺀 모양: 자리·바뀜 여부·새 번호·검사 결과·되돌리기)을 주고,
 * 전/후 글이 든 원래 결과는 화면 전용 칸(detail)에 둔다(앱 안 대화의 편집 카드). 원래 결과가 상한을 넘으면 detail 도 lean 이다.
 * 미리보기는 이 함수를 쓰지 않는다(바뀔 글을 보여 주는 것이 미리보기의 일).
 */
export function leanResult(data: Record<string, unknown>, lean: () => Record<string, unknown>): AgentToolResult {
  const full = okResult(data);
  const slim = okResult(lean());
  const first = full.bytes <= AGENT_RESULT_MAX_BYTES ? full.result.content[0] : undefined;
  return { ...slim.result, ...(first && first.type === 'text' ? { detail: first.text } : {}) };
}

/** 미리보기 결과가 상한을 넘으면 나눠 부르라는 오류(고치지 않았으므로 자르지 않는다). */
export function sizedPreview(data: Record<string, unknown>): AgentToolResult {
  const full = okResult(data);
  if (full.bytes <= AGENT_RESULT_MAX_BYTES) return full.result;
  return {
    content: [
      {
        type: 'text',
        text: `미리보기가 약 ${Math.ceil(full.bytes / 1000)}KB로 상한(${AGENT_RESULT_MAX_BYTES / 1000}KB)을 넘어 보내지 않았습니다. 편집 항목을 나눠 다시 부르세요. (Preview too large.)`,
      },
    ],
    isError: true,
  };
}

export const PREVIEW_NOTE = '권한 모드 「계획」 — 바꾸지 않았습니다. 아래는 바뀔 내용입니다.';

// ── 작성 방식 검사 ──

const HANGUL = /[ㄱ-ㆎ가-힣]/;

function normalizeName(text: string): string {
  return text.trim().toLowerCase().replace(/_/g, ' ').replace(/\s+/g, ' ');
}

function redirectOf(row: { redirect?: unknown }): string | undefined {
  const r = typeof row.redirect === 'string' ? row.redirect.trim() : '';
  return r && r !== 'null' ? r : undefined;
}

/**
 * 작성 방식 검사에 넣는 조회 — 정확 일치(lookupTag)를 먼저, 없고 한글이 든 말이면 로컬 사전 찾기(searchTags)에서
 * **분류 경로의 마지막 마디가 그 말과 같은 행**을 골라 그 행을 돌려준다(한글 별칭 행의 키는 `머리/길이/긴 머리` 처럼
 * 경로 전체라 끝 이름만으로는 정확 일치가 안 된다). 그 행의 redirect(대표 태그)가 별칭 제안으로 실린다.
 * 같은 끝 이름이 여럿이면 게시물 수가 가장 많은 행. 웹 조회는 하지 않는다. 한 번의 검사 안에서 말마다 캐시.
 */
export function koreanAwareLookup(deps: Pick<AgentReadDeps, 'lookupTag' | 'searchTags'>): PromptStyleLookupTag {
  const cache: Record<string, Promise<PromptStyleTagRow | undefined>> = Object.create(null);
  const find = async (word: string): Promise<PromptStyleTagRow | undefined> => {
    const exact = await deps.lookupTag(word).catch(() => undefined);
    if (exact) return exact;
    if (!HANGUL.test(word)) return undefined;
    const key = normalizeName(word);
    let rows: readonly { word?: unknown; category?: unknown; freq?: unknown; redirect?: unknown }[];
    try {
      rows = (await deps.searchTags(word)) ?? [];
    } catch {
      return undefined;
    }
    let best: { word: string; category: number; freq: number; redirect?: unknown } | undefined;
    for (const r of rows) {
      if (typeof r.word !== 'string' || !r.word.includes('/')) continue;
      const last = r.word.slice(r.word.lastIndexOf('/') + 1);
      if (normalizeName(last) !== key) continue;
      const freq = typeof r.freq === 'number' ? r.freq : 0;
      if (!best || freq > best.freq) {
        best = { word: r.word, category: typeof r.category === 'number' ? r.category : 0, freq, redirect: r.redirect };
      }
    }
    if (!best) return undefined;
    const redirect = redirectOf(best);
    return redirect ? { word: best.word, category: best.category, redirect } : { word: best.word, category: best.category };
  };
  return (word: string) => {
    if (!(word in cache)) cache[word] = find(word);
    return cache[word];
  };
}

/** 작성 방식 검사(①자연어 = 대조 없음, ②태그 가이드 = 알림만, ③엄격 = ok false 면 거부). 바뀌지 않은 칸은 넣지 않는다. */
export async function runStyleCheck(
  edits: readonly PromptFieldEdit[],
  ctx: ActionContext<AgentReadDeps>,
): Promise<PromptStyleCheckResult> {
  const mode = normalizePromptStyleMode(ctx.promptStyle ?? DEFAULT_PROMPT_STYLE_MODE);
  return checkPromptStyle(
    edits.filter((e) => e.before !== e.after),
    mode,
    koreanAwareLookup(ctx.deps),
  );
}

/** 결과에 싣는 작성 방식 검사 보고. 미리보기(계획 모드)는 tense 'preview' — 요약이 「썼습니다」가 아니라 「쓸」로. */
export function styleReport(r: PromptStyleCheckResult, tense: 'done' | 'preview' = 'done') {
  return {
    mode: r.mode,
    ok: r.ok,
    checked: r.checked,
    summary: summarizePromptStyleCheck(r, tense),
    unknown: r.unknown,
    aliases: r.aliases,
    syntaxNotes: r.syntaxNotes,
    omitted: r.omitted,
  };
}

export const STYLE_REFUSED_HEAD = '작성 방식 검사(엄격한 태그 서술)에 걸려 아무것도 바꾸지 않았습니다.';

// ── 실행 순서(공용) ──

export type Prepared<P> =
  | { ok: true; plan: P; edits: readonly PromptFieldEdit[]; fingerprint: string }
  | { ok: false; result: AgentToolResult };

export interface WriteSteps<P> {
  /** 대상 찾기·개정 번호 대조·바뀔 내용 계산(동기, 고치지 않음). 두 번 불린다. */
  prepare(): Prepared<P>;
  /** 계획 모드 미리보기 결과 */
  preview(plan: P, style: PromptStyleCheckResult): AgentToolResult;
  /** 실제로 고친다 — 동기, 실행기의 묶음 편집 함수를 한 번 부른다. */
  apply(plan: P): void;
  /** 고친 뒤 결과 */
  report(plan: P, style: PromptStyleCheckResult, extra: { savedNow: boolean }): AgentToolResult;
  /** 바뀌는 것이 하나도 없으면 apply 를 부르지 않는다(사람의 편집 세션을 확정시키지 않게). */
  hasChanges(plan: P): boolean;
  /** 이 계획이 건드리는 곳(사람이 입력 중인 곳·편집 창에 열린 씬과의 충돌 판정) */
  targets(plan: P): AgentWriteTargets;
  /** 고친 뒤 기록에 남길 것(이름표·바뀐 항목 수·대상 이름) — apply 를 부른 뒤에만 불린다(A3 파트 4) */
  activity(plan: P): AgentAppliedActivity;
  session: AgentSessionView;
}

/** 동기 구간의 확인(sync 길·async 길 공용)이 보는 단계 — WriteSteps·AsyncWriteSteps 의 공통 부분 */
type CheckedSteps<P> = Pick<WriteSteps<P>, 'prepare' | 'targets' | 'session'>;

type FirstPass<P> =
  | { ok: true; first: Extract<Prepared<P>, { ok: true }>; style: PromptStyleCheckResult }
  | { ok: false; result: AgentToolResult };

/** 준비(동기) → 작성 방식 검사(await). 두 길 공용 — 계획 모드 미리보기는 이 뒤에서 갈린다. */
async function firstPass<P>(ctx: ActionContext<AgentReadDeps>, steps: CheckedSteps<P>): Promise<FirstPass<P>> {
  const first = steps.prepare();
  if (!first.ok) return { ok: false, result: first.result };
  const style = await runStyleCheck(first.edits, ctx);
  if (!style.ok) {
    return {
      ok: false,
      result: refusal(STYLE_REFUSED_HEAD, [{ item: '작성 방식', reason: summarizePromptStyleCheck(style) }], {
        styleCheck: styleReport(style),
      }),
    };
  }
  return { ok: true, first, style };
}

/**
 * 대입(또는 서비스 호출 시작) 직전의 동기 확인 — 같은 세션·미러·busy·준비 다시(지문 대조)·사람 충돌·취소. **동기 함수**라
 * 이것과 대입·호출 시작 사이에 await 가 끼지 않는다(부르는 쪽이 같은 동기 흐름에서 이어 부른다). 통과면 두 번째 준비의 계획.
 */
function checkBeforeApply<P>(
  ctx: ActionContext<AgentReadDeps>,
  writer: AgentWriteOps,
  steps: CheckedSteps<P>,
  first: Extract<Prepared<P>, { ok: true }>,
): { ok: true; plan: P } | { ok: false; result: AgentToolResult } {
  const no = (result: AgentToolResult) => ({ ok: false as const, result });
  if (ctx.deps.getSession() !== steps.session) {
    return no(refusal(ALL_OR_NOTHING_HEAD, [{ item: '프로젝트', reason: REVISION_OTHER_PROJECT }]));
  }
  if (writer.mirrorNow(steps.session)) return no(refusal(WRITE_REASON_MIRROR, []));
  if (writer.resourceBusyNow(steps.session)) return no(refusal(WRITE_REASON_BUSY, []));
  const second = steps.prepare();
  if (!second.ok) return no(second.result);
  if (second.fingerprint !== first.fingerprint) {
    return no(refusal(ALL_OR_NOTHING_HEAD, [{ item: '대상', reason: REVISION_CHANGED }]));
  }
  // 사람이 입력 중인 곳·편집 창에 열린 씬(작성 방식 검사 도중 열렸을 수 있어 여기서 다시 — 관문의 readiness 는 낡았을 수 있다)
  const conflict = humanConflictReason(writer.humanEditOwner(), writer.editingScenesNow(), steps.targets(second.plan));
  if (conflict) return no(refusal(conflict, []));
  // 호출한 쪽이 이미 실패·시간 초과로 답을 받았으면(main 의 취소 — 작성 방식 검사 도중 왔을 수 있다) 고치지 않는다(A3 파트 5)
  if (ctx.signal?.aborted) return no(refusal(CONFIRM_CANCELLED, []));
  return { ok: true, plan: second.plan };
}

/** 고친 뒤 기록·알림(동기, 실패해도 결과는 그대로) */
function recordAppliedSafely(writer: AgentWriteOps, session: AgentSessionView, activity: () => AgentAppliedActivity): void {
  try {
    writer.recordApplied({ ...activity(), session, project: session.name });
  } catch {
    /* 기록·알림 실패는 도구 결과와 무관 */
  }
}

/** 창이 숨겨져 있으면 창을 숨길 때의 즉시 저장 한 번. 저장했으면 true. */
async function flushIfHidden(writer: AgentWriteOps): Promise<boolean> {
  if (!writer.isWindowHidden()) return false;
  try {
    await writer.flushHiddenWindow();
    return true;
  } catch {
    return false;
  }
}

/**
 * 쓰기 도구 공용 실행. previewOnly = 계획 모드(검증·대조·검사만, 고치지 않음).
 * 마지막 prepare(동기 대조)와 apply 사이에 await 가 없다.
 */
export async function executeWrite<P>(
  ctx: ActionContext<AgentReadDeps>,
  steps: WriteSteps<P>,
  previewOnly: boolean,
): Promise<AgentToolResult> {
  const pass = await firstPass(ctx, steps);
  if (!pass.ok) return pass.result;
  const { first, style } = pass;
  if (previewOnly) return steps.preview(first.plan, style);
  const writer = ctx.deps.writer;
  if (!writer) return refusal(NO_WRITER, []);
  // ── 여기부터 apply 까지 동기 ──
  const checked = checkBeforeApply(ctx, writer, steps, first);
  if (!checked.ok) return checked.result;
  const plan = checked.plan;
  const applied = steps.hasChanges(plan);
  if (applied) steps.apply(plan);
  // ── 동기 구간 끝 ── 기록·알림은 대입 뒤(동기, 실패해도 결과는 그대로)
  if (applied) recordAppliedSafely(writer, steps.session, () => steps.activity(plan));
  const savedNow = applied ? await flushIfHidden(writer) : false;
  return steps.report(plan, style, { savedNow });
}

// ── 기다림이 끼는 행동의 실행 순서(A4 파트 1 — 쓰는 도구는 파트 3 부터) ──
//
// 알맹이가 비동기인 행동(씬 이름 변경 = 잠금·폴더 이동 등)은 「마지막 대조와 대입 사이에 await 가 없다」를 지킬 수 없다.
// 대신 다음 규칙을 지킨다(executeAsyncWrite):
//   1. 동기 구간의 확인(checkBeforeApply — executeWrite 와 같은 함수)을 모두 하고, **그 확인이 끝난 같은 동기 흐름에서**
//      applyAsync 를 불러 서비스 호출을 시작한다. 확인과 호출 시작 사이에 await 가 없다 — applyAsync 는 async 함수여도 되지만
//      첫 await 전에 서비스 호출을 시작해야 한다(async 함수의 몸은 첫 await 까지 동기로 돈다).
//   2. 그 뒤의 기다림은 서비스 안의 일이다. **서비스가 자기 안에서 다시 검사한다**(같은 이름·잠금·busy 등 — 예: 이름 변경의
//      guardCrossWindowLock·withLock)는 것을 전제로 한다. 에이전트 쪽 확인은 「시작해도 되는가」까지만 보증한다.
//   3. 취소 신호(ctx.signal)는 호출 시작 전에만 본다(checkBeforeApply). 시작한 뒤에는 서비스가 끝까지 간다(중간에 끊으면
//      폴더 이동 같은 일이 반쯤 남는다).
//   4. 서비스가 실패하면(던짐·거부) reportFailure 가 「고치지 않았다 / 일부가 바뀌었을 수 있다」를 구분해 답을 만든다.
//      기록·알림(recordApplied)은 성공해서 무엇인가 바뀌었을 때(outcome.changed)만.
//   5. 여러 대상을 차례로 처리하는 행동은 「전부 아니면 전무」를 지킬 수 없다 — 대상 하나씩의 결과를 모아 답한다
//      (applyEachInOrder). 그런 도구는 설명에 「하나씩 차례로」를 적고(2026-12-04 부터 짧게 — 뜻은 서버 안내문), 결과 note 에 WRITE_EACH_TARGET_NOTE 를 싣는다.

/** applyAsync 가 돌려주는 결과의 공통 칸 — changed = 무엇인가 실제로 바뀌었는가(기록·알림·숨김 창 저장의 조건). */
export interface AsyncWriteOutcome {
  changed: boolean;
}

/**
 * 기다림이 끼는 쓰기 행동의 단계. prepare·preview·hasChanges·targets·session 은 WriteSteps 와 같은 뜻(prepare 는 두 번 불린다).
 * apply 대신 applyAsync, 결과·기록은 outcome 을 받는다.
 */
export interface AsyncWriteSteps<P, R extends AsyncWriteOutcome> {
  prepare(): Prepared<P>;
  preview(plan: P, style: PromptStyleCheckResult): AgentToolResult;
  hasChanges(plan: P): boolean;
  targets(plan: P): AgentWriteTargets;
  session: AgentSessionView;
  /**
   * 서비스 호출. 동기 확인이 끝난 같은 동기 흐름에서 불린다 — **첫 await 전에 서비스 호출을 시작해야 한다**(확인과 시작 사이의 틈
   * 금지). 서비스는 자기 안에서 다시 검사한다고 전제한다. 실패는 던지거나(→ reportFailure) 대상별 결과로 담는다(applyEachInOrder).
   */
  applyAsync(plan: P): Promise<R>;
  /**
   * 끝난 뒤 결과(실패한 대상이 섞여 있을 수 있음 — outcome 이 담는다). outcome null = 바뀌는 것이 없어(hasChanges false)
   * 서비스를 부르지 않았음.
   */
  report(plan: P, style: PromptStyleCheckResult, extra: { savedNow: boolean; outcome: R | null }): AgentToolResult;
  /**
   * applyAsync 가 던졌을 때의 답. 「고치지 않았음」과 「일부가 바뀌었을 수 있음」(예: 폴더는 옮겼는데 이름표에서 실패)을
   * 이 단계가 구분해 적는다(PARTIAL_CHANGE_NOTE). 기록·알림은 하지 않는다.
   */
  reportFailure(plan: P, error: unknown, style: PromptStyleCheckResult): AgentToolResult;
  /** 던졌어도 일부가 바뀌었을 수 있는가(그렇다면 숨김 창 저장을 한 번 한다 — 바뀐 것이 저장 루프 밖에 남지 않게). 없으면 false. */
  mayHaveChangedOnFailure?(plan: P, error: unknown): boolean;
  /** 고친 뒤 기록에 남길 것 — outcome.changed 일 때만 불린다 */
  activity(plan: P, outcome: R): AgentAppliedActivity;
}

/** 서비스가 실패했는데 일부가 바뀌었을 수 있을 때 답에 붙이는 문장 */
export const PARTIAL_CHANGE_NOTE =
  '처리 도중 실패해 일부만 바뀌었을 수 있습니다 — 다시 읽어(scene_read 등) 지금 상태를 확인한 뒤 이어서 정하세요.';

/** 여러 대상을 차례로 처리하는 도구의 설명에 붙이는 문장(전부 아니면 전무가 아님) */
export const WRITE_EACH_TARGET_NOTE =
  '이 도구는 대상을 하나씩 차례로 처리합니다 — 중간에 하나가 실패하면 그 앞의 것은 이미 바뀌어 있고(전부 아니면 전무가 아님), 결과에 대상별 성공·실패가 옵니다.';

/** applyEachInOrder 의 대상 하나의 결과 */
export type EachTargetResult<T, V> =
  | { target: T; status: 'done'; value: V }
  | { target: T; status: 'failed'; error: unknown }
  | { target: T; status: 'skipped' };

/**
 * 대상을 차례로 처리한다(하나가 끝난 뒤 다음). **첫 대상의 run 은 이 함수를 부른 동기 흐름 안에서 시작된다**(async 함수의 몸은
 * 첫 await 까지 동기) — applyAsync 에서 바로 부르면 확인과 첫 호출 시작 사이에 틈이 없다. 둘째부터는 앞의 기다림 뒤라
 * 서비스의 재검사에 기댄다. stopAfterFailure(기본 true) = 실패한 뒤의 대상은 시작하지 않고 skipped.
 */
export async function applyEachInOrder<T, V>(
  targets: readonly T[],
  run: (target: T) => Promise<V>,
  opts: { stopAfterFailure?: boolean } = {},
): Promise<EachTargetResult<T, V>[]> {
  const stop = opts.stopAfterFailure !== false;
  let out: EachTargetResult<T, V>[] = [];
  let failed = false;
  for (const target of targets) {
    if (failed && stop) {
      out = out.concat([{ target, status: 'skipped' }]);
      continue;
    }
    try {
      const value = await run(target);
      out = out.concat([{ target, status: 'done', value }]);
    } catch (error) {
      failed = true;
      out = out.concat([{ target, status: 'failed', error }]);
    }
  }
  return out;
}

/**
 * 기다림이 끼는 쓰기 행동의 공용 실행(위 규칙 1~5). previewOnly = 계획 모드(검증·대조·검사만, 서비스를 부르지 않음).
 * 동기 확인(checkBeforeApply)과 applyAsync 호출 시작 사이에 await 가 없다.
 */
export async function executeAsyncWrite<P, R extends AsyncWriteOutcome>(
  ctx: ActionContext<AgentReadDeps>,
  steps: AsyncWriteSteps<P, R>,
  previewOnly: boolean,
): Promise<AgentToolResult> {
  const pass = await firstPass(ctx, steps);
  if (!pass.ok) return pass.result;
  const { first, style } = pass;
  if (previewOnly) return steps.preview(first.plan, style);
  const writer = ctx.deps.writer;
  if (!writer) return refusal(NO_WRITER, []);
  // ── 여기부터 서비스 호출 시작까지 동기 ──
  const checked = checkBeforeApply(ctx, writer, steps, first);
  if (!checked.ok) return checked.result;
  const plan = checked.plan;
  if (!steps.hasChanges(plan)) {
    return steps.report(plan, style, { savedNow: false, outcome: null });
  }
  let pending: Promise<R>;
  try {
    pending = steps.applyAsync(plan);
  } catch (error) {
    // applyAsync 가 async 가 아닌 함수로 바로 던진 경우도 같은 실패 길로
    pending = Promise.reject(error);
  }
  // ── 동기 구간 끝 ── 여기부터의 기다림은 서비스 안의 일(서비스가 다시 검사한다)
  let outcome: R;
  try {
    outcome = await pending;
  } catch (error) {
    let mayHaveChanged = false;
    try {
      mayHaveChanged = !!steps.mayHaveChangedOnFailure?.(plan, error);
    } catch {
      mayHaveChanged = true;
    }
    if (mayHaveChanged) await flushIfHidden(writer);
    return steps.reportFailure(plan, error, style);
  }
  if (outcome.changed) recordAppliedSafely(writer, steps.session, () => steps.activity(plan, outcome));
  const savedNow = outcome.changed ? await flushIfHidden(writer) : false;
  return steps.report(plan, style, { savedNow, outcome });
}

// ── 작업 공간 범위의 실행 순서(묶음 3 파트 3-2 — 쓰는 도구는 뒤 파트부터) ──
//
// 작업 공간 범위(scope 'workspace' — 프로젝트 만들기·사본·폴더 등)의 쓰기는 열린 프로젝트(세션)를 고치지 않으므로 executeWrite 의
// 「같은 세션인가」 비교를 쓸 수 없다. 대신 다음 순서를 지킨다(executeWorkspaceWrite):
//   1. 준비(prepare — 비동기여도 됨: 목록 다시 읽기 등). 계획 모드 미리보기와 실행이 **같은 준비**를 거친다.
//   2. 동기 구간: 대상 다시 확인(recheck — 호출부가 넘긴 동기 함수: 같은 이름·대상 잠금 등을 메모리 기준으로 다시) → 열린 프로젝트가
//      바쁘지 않은가(관문 blockedForWorkspaceWrite 와 같은 조건을 지금 값으로) → 취소 신호 → **같은 동기 흐름에서** apply 시작.
//      apply 는 async 여도 되지만 첫 await 전에 서비스 호출을 시작해야 한다(executeAsyncWrite 의 규칙 1 과 같음).
//   3. 그 뒤의 기다림은 서비스 안의 일(서비스가 자기 안에서 다시 검사한다고 전제). 실패하면 reportFailure.
//   4. 무엇인가 실제로 바뀌었을 때(outcome.changed)만 기록·알림(recordWorkspaceApplied — 세션 없음). 숨김 창 즉시 저장은 정의가
//      원할 때만(flushWhenHidden — 만들기는 서비스가 스스로 파일을 쓰므로 기본은 하지 않는다).
// 미리보기도 recheck 를 거친다(실행했다면 거절됐을 것을 미리보기에서도 거절 — 고치지 않으므로 해가 없다).

/** 작업 공간 범위의 준비 결과 */
export type WorkspacePrepared<P> = { ok: true; plan: P } | { ok: false; result: AgentToolResult };

/** 작업 공간 범위 쓰기 행동의 단계 */
export interface WorkspaceWriteSteps<P, R extends AsyncWriteOutcome> {
  /** 대상 찾기·검증·바뀔 내용 계산(고치지 않음). 미리보기와 실행이 같은 함수. 비동기여도 된다. */
  prepare(): WorkspacePrepared<P> | Promise<WorkspacePrepared<P>>;
  /**
   * 실행(또는 미리보기) 직전 대상 다시 확인 — **동기**. 문제가 있으면 거절 결과, 없으면 null. 이것과 apply 시작 사이에 await 가 없다.
   */
  recheck(plan: P): AgentToolResult | null;
  /** 계획 모드 미리보기(준비·다시 확인을 거친 계획) */
  preview(plan: P): AgentToolResult;
  /** 바뀌는 것이 하나도 없으면 apply 를 부르지 않는다. 없으면 늘 true. */
  hasChanges?(plan: P): boolean;
  /** 서비스 호출 — 첫 await 전에 서비스 호출을 시작해야 한다. */
  apply(plan: P): Promise<R>;
  /** 끝난 뒤 결과. outcome null = 바뀌는 것이 없어 apply 를 부르지 않았음. */
  report(plan: P, extra: { savedNow: boolean; outcome: R | null }): AgentToolResult;
  /** apply 가 던졌을 때의 답(「고치지 않았음」과 「일부가 바뀌었을 수 있음」을 구분해 적는다). 기록·알림은 하지 않는다. */
  reportFailure(plan: P, error: unknown): AgentToolResult;
  /** 던졌어도 일부가 바뀌었을 수 있는가(그렇고 flushWhenHidden 이면 숨김 창 저장 한 번). 없으면 false. */
  mayHaveChangedOnFailure?(plan: P, error: unknown): boolean;
  /** 바뀐 뒤 창이 숨겨져 있으면 즉시 저장을 한 번 할까(없으면 하지 않음) */
  flushWhenHidden?: boolean;
  /** 기록에 남길 것 — outcome.changed 일 때만 불린다 */
  activity(plan: P, outcome: R): AgentWorkspaceAppliedActivity;
}

/** 작업 공간 기록·알림(동기, 실패해도 결과는 그대로) */
function recordWorkspaceSafely(writer: AgentWriteOps, activity: () => AgentWorkspaceAppliedActivity): void {
  try {
    writer.recordWorkspaceApplied(activity());
  } catch {
    /* 기록·알림 실패는 도구 결과와 무관 */
  }
}

/**
 * 작업 공간 범위 쓰기의 공용 실행(위 규칙 1~4). previewOnly = 계획 모드(준비·다시 확인만, 서비스를 부르지 않음).
 * 다시 확인(recheck)과 apply 호출 시작 사이에 await 가 없다. 세션을 보지 않는다.
 */
export async function executeWorkspaceWrite<P, R extends AsyncWriteOutcome>(
  ctx: ActionContext<AgentReadDeps>,
  steps: WorkspaceWriteSteps<P, R>,
  previewOnly: boolean,
): Promise<AgentToolResult> {
  const prepared = await steps.prepare();
  if (!prepared.ok) return prepared.result;
  if (previewOnly) {
    const refused = steps.recheck(prepared.plan);
    return refused ?? steps.preview(prepared.plan);
  }
  const writer = ctx.deps.writer;
  if (!writer) return refusal(NO_WRITER, []);
  // ── 여기부터 서비스 호출 시작까지 동기 ──
  const plan = prepared.plan;
  const refused = steps.recheck(plan);
  if (refused) return refused;
  // 열린 프로젝트가 바쁨(관문 blockedForWorkspaceWrite 와 같은 조건 — 관문의 readiness 는 준비의 기다림 동안 낡았을 수 있다)
  const open = ctx.deps.getSession();
  if (open && writer.resourceBusyNow(open)) return refusal(WRITE_REASON_BUSY, []);
  // 호출한 쪽이 이미 포기했으면(main 의 취소 — 준비 도중 왔을 수 있다) 시작하지 않는다
  if (ctx.signal?.aborted) return refusal(CONFIRM_CANCELLED, []);
  if (steps.hasChanges && !steps.hasChanges(plan)) {
    return steps.report(plan, { savedNow: false, outcome: null });
  }
  let pending: Promise<R>;
  try {
    pending = steps.apply(plan);
  } catch (error) {
    pending = Promise.reject(error);
  }
  // ── 동기 구간 끝 ── 여기부터의 기다림은 서비스 안의 일(서비스가 다시 검사한다)
  let outcome: R;
  try {
    outcome = await pending;
  } catch (error) {
    let mayHaveChanged = false;
    try {
      mayHaveChanged = !!steps.mayHaveChangedOnFailure?.(plan, error);
    } catch {
      mayHaveChanged = true;
    }
    if (mayHaveChanged && steps.flushWhenHidden) await flushIfHidden(writer);
    return steps.reportFailure(plan, error);
  }
  if (outcome.changed) recordWorkspaceSafely(writer, () => steps.activity(plan, outcome));
  const savedNow = outcome.changed && steps.flushWhenHidden ? await flushIfHidden(writer) : false;
  return steps.report(plan, { savedNow, outcome });
}
