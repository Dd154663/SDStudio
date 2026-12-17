// AI 에이전트 A2 파트 4 — 쓰기 도구의 실행기(AgentWriteOps)를 실제 앱에 잇는 **유일한** 곳.
//
// 이 폴더의 소스 검사(agentGuard.test.ts)는 금지 이름을 폴더 전체에 그대로 적용하고, 이 파일에서만 아래 호출식을
// 「정확한 호출식」 예외 표로 연다. 표에 없는 금지 이름이 이 파일에 나오면 검사가 실패한다.
//
// 넣는 것(모두 기존 함수 — 새 저장 경로·새 기록 방식 없음):
//   · 되돌리기 1항목이 되는 묶음 편집 함수(조사 요약 Q1): 생성 씬 editScenesFields, 변형 씬 editVariantScenesFields,
//     사전 세팅 editWorkflowFields, 일괄 삽입 applyBatchInsertRecorded. 1초 병합되는 setSceneField·setWorkflowField 는 쓰지 않는다.
//     생성 씬과 변형 씬이 한 호출에 섞이면 바깥 묶음(beginGroup) 하나로 감싼다 — 안쪽 두 묶음이 그 묶음의 하위 항목이 되어
//     되돌리기 1항목(deleteUndo.copyImageToOriginalRecorded 가 기록 함수 둘을 묶는 것과 같은 길). 일괄 삽입도 바깥 묶음 하나로
//     감싸 이름표를 「에이전트: …」로 바꾼다. 바깥 묶음을 열기 **전에** 열린 편집 세션을 확정한다(flushSceneFieldEdit — 묶음 안에서
//     확정되면 사람의 편집이 묶음에 섞이므로). 모든 기록은 프로젝트 스택(Session) — 전역 스택을 건드리는 함수는 넣지 않는다.
//   · 쓰기 가능 판정 재료: curSession · sessionService.isMirror · backend.queryProjectLock 의 mine(과 locked — 아무 창도 잡지 않음) · 리소스 상태(busy).
//     리소스 상태는 공개 조회가 없어 sessionService 의 entries 를 읽기만 한다(값을 바꾸지 않음).
//   · 사람이 입력 중: openSceneFieldEditOwner(열린 편집 세션의 주인 — 세션을 여는 쪽이 붙인 꼬리표. 입력 칸에 초점이 있는 동안
//     열리고, 창 전환으로는 닫히지 않는다). 주인을 가릴 수 없으면 unknown → 전부 거부.
//   · 편집 창에 열린 씬: sceneEditingRegistry 의 editingScenesNow(편집기 컴포넌트가 마운트 때 등록·언마운트 때 해제).
//     readiness 의 editingScenes(관문)와 대입 직전 재확인(editingScenesNow)이 같은 출처.
//   · 창이 숨겨져 있을 때: 창을 숨길 때 ResourceSyncService 가 부르는 바로 그 즉시 저장(flushAllNow)을 한 번.
//     그 함수는 잠금(withLock)을 잡지 않고, 리소스마다 writeResource(직렬화 → guardResourceWrite → 상태 재확인 → persist 큐)를
//     거친다 — 저장 가드·persist 순서는 그대로이고, 주기 저장·가시성 저장과 겹쳐도 persist 큐가 순서·최신본 병합을 맡는다.
//   · 조합 구조 편집(A4 파트 2 scene_slots_edit): editScenesFields(session, [scene], ['slots'], …) 한 번 = 1항목(화면의 조합 에디터
//     editSlots 와 같은 길 — 생성 씬·조합 변형 모두 slots 만). 그 안에서 comboSlotOps.applyComboSlotOps(미리 계산과 같은 함수)를
//     진짜 scene.slots 에 돌리고, 새 조각은 화면과 같이 PromptPiece.fromJSON + uuid 로 만든다.
//   · 씬 구성 편집(A4 파트 3 scene_manage): 바깥 묶음 하나 안에 recordSceneOrder(모든 단계를 감쌈)·recordScenesCreated — 화면의
//     씬 추가(sceneArrange.newGenerationSceneJSON + Scene.fromJSON)·복제(toJSON 재역직렬화)·맨 앞/뒤(Session.moveScene)·이름순
//     (sceneArrange.nameSortMoves)과 같은 함수. 추가·복제한 씬의 되돌림 = 휴지통행(기존 기록 그대로).
//   · 씬 이름 변경(A4 파트 3 scene_rename): models/index 의 sceneStructureOps(되돌리기 기록과 같은 배선 = SessionService.renameScene·
//     renameInpaintScene — 다른 창 잠금·withLock·폴더 이동은 서비스가 지킨다)를 첫 await 전에 부르고, 끝나면 화면과 같은
//     recordSceneRename 을 「에이전트: …」 묶음 하나로(기다림 뒤 동기로 — 묶음을 기다림 너머로 열어 두지 않는다).
//   · 사전 세팅 구성 편집(A4 파트 4 preset_manage): 바깥 묶음 하나 안에 화면과 같은 기록 함수 — 추가·복제 = editPresetList(+ Session.addPreset,
//     새 프리셋·복제본은 presetArrange 의 newPresetNamed·duplicatePresetOf 에 workFlowService.buildPreset·presetFromJSON 을 넘겨),
//     이름 = renamePresetRecorded, 고르기 = selectWorkflowRecorded. 추가·복제는 선택을 바꾸지 않는다(화면 「새 사전 세팅」과 다른 점).
//   · 프로젝트 조각 편집(A4 파트 5 piece_edit): 바깥 묶음 하나 안에 화면과 같은 기록 함수 — 그룹 추가 = editPieceGroups(session.library),
//     조각 추가·글·multi = editPieceLibrary(그 그룹). 처음 값·자리는 pieceLibraryOps(화면 PieceEditor 와 같은 함수). 대상이 프로젝트의 Map 이라
//     프로젝트 스택에만 기록된다(전역 조각은 건드리지 않음). 더한 것이 있으면 화면과 같은 자동완성 사전 갱신(reloadPieceLibraryDB).
//   · 모두 바꾸기(A4 파트 7 prompt_replace): 바깥 묶음 하나 안에 위의 길을 그대로 — 씬 = editScenePromptsNow, 사전 세팅 = 대상마다
//     editWorkflowFields, 조각 = piece_edit 와 같은 단계 처리(applyPieceSteps — edit_piece 만). 한 호출 = 1항목, 프로젝트 스택.
//   · 씬 휴지통 보내기(덩어리 1 파트 1-3 delete): 화면의 씬 삭제와 같은 기록기 deleteUndo.beginSceneDelete 를 에이전트 출처
//     (origin — 휴지통 표시가 실려 14일 무확인 자동 정리에서 빠진다)로 하나 열고, 대상마다 그 기록기의 휴지통 이동(TrashService.moveSceneToTrash
//     — 이동이 확인된 뒤에만 씬을 목록에서 뺀다)을 차례로. 다 끝나면(기다림 뒤 동기로) 열린 편집 세션 확정 → 바깥 묶음(「에이전트: 씬 삭제 …」)
//     → 기록기 commit — 지운 씬 전부가 되돌리기 1항목. 씬 목록·휴지통 서비스를 직접 건드리지 않는다.
//   · 씬 되살리기(덩어리 1 파트 1-3 trash_restore): 화면 「복원」과 같은 deleteUndo.restoreSceneFromTrashRecorded(되돌리기 1항목, 이름표도 화면과 같음).
//   · 고친 뒤 기록·알림(A3 파트 4): 묶음 편집 함수를 부르기 전·후의 프로젝트 스택 맨 위(UndoEntry.id — 공개 조회 entries)를 견줘
//     그 호출이 쌓은 항목을 잡아 두고, recordApplied 가 그 id 와 함께 models/agentActivityApp 의 recordAgentActivity 에 넘긴다
//     (알림의 「되돌리기」 단추가 「맨 위가 그 항목인가」를 볼 때 쓴다). 잡아 둔 값은 이 실행기 객체(호출 하나) 안에만 있다.
//   · 작업 공간 범위의 기록(묶음 3 파트 3-2 — 세션 없음): recordWorkspaceApplied 가 넘겨받은 것(전역 되돌리기 항목 id 포함)을 그대로
//     models/agentActivityApp 의 recordAgentWorkspaceActivity 에 넘긴다. 이 실행기가 잡아 둔 프로젝트 스택 항목(lastEntry)은 쓰지 않는다.
//   · 프로젝트 만들기·이미지 미포함 복제(묶음 3 파트 3-5a project_create — 복제는 source 인자): 실제 호출은 models/agentProjectCreateApp.ts
//     (재스캔 → 같은 동기 구간의 이름·물리 폴더 확인 → 서비스 시작). 여기서는 넘기기만 한다. 바쁨 조회는 위 resourceBusyOf 그대로.
//   · 이미지 포함 복제(묶음 3 파트 3-6 project_create 의 source + includeImages): 세기(읽기만)·시작(검사 → 진행 창 → 서비스의 복사 시작, 기다리지 않음)·
//     끝맺음은 models/agentProjectDeepCopyApp.ts. 여기서는 넘기기만 한다.
//   · 프로젝트 폴더 정리(묶음 3 project_manage): 실제 호출은 models/agentProjectFolderApp.ts(사람 화면과 같은 기록 래퍼를 묶음 하나로).
//   · 프로젝트 휴지통 보내기·되살리기(휴지통이 있는 삭제 1단계 — delete·trash_restore 의 target: project): 실제 호출은
//     models/agentProjectTrashApp.ts(사람 화면과 같은 deleteProjectRecorded·restoreProjectRecorded 를 전역 되돌리기 묶음 하나로).
//     여기서는 넘기기만 한다.
//   · 씬 템플릿 만들기·씬 가져오기(묶음 3 파트 3-8 — project_create 의 sceneTemplate, scene_manage 의 add_from — 묶음 6 갈래 B 에서 일반 프로젝트·변형 씬까지): 실제 호출은
//     models/agentSceneTemplateApp.ts. 불러온 씬을 넣는 일은 위 scene_manage 와 같은 묶음 안의 import 단계(앱 쪽이 준 사본 만들기 make →
//     Session.addScene 맨 끝 — 화면 「프로젝트로 복사」와 같은 사본, 이름은 준비 단계가 정함). 되돌림 = 휴지통행(recordScenesCreated 그대로).
//   · 씬 순서 통째(scene_manage 의 order): 같은 묶음의 recordSceneOrder 안에서 Session.reorderScenes 한 번(순서 변경의 단일 지점 — moveScene 도 이것을 부름).
//   · 생성 씬 내용 통째로 쓰기(scene_write): editScenesFields(바뀌는 씬들, 바뀌는 칸의 합집합) 한 번 = 1항목. 그 안에서 준비 단계와 같은
//     sceneContentWrite.applySceneContent — 새 조각은 PromptPiece.fromJSON + uuid, 새 씬 캐릭터 id 는 uuid, 캐릭터 방식은
//     sceneCharacterPrompts.setSceneCharacterPromptMode(방식과 useSceneCharacterPrompts 를 함께 — 단일 출처). 새 기록 함수·저장 경로 없음.
//   · 프로젝트 캐릭터 프리셋 쓰기(character_preset_write): 실제 호출(기록 함수·줄어듦 확인·통째 되돌림)은 models/agentCharacterPresetApp.ts.
//     여기서는 넘기기만 한다(되돌리기 1항목을 잡는 marked 로 감쌈).
//   · 이미지 붙이기(image_attach): 실제 호출(바깥 이미지 읽기·저장·기록 함수·줄어듦 확인)은 models/agentImageAttachApp.ts.
//     여기서는 넘기기만 한다(대입만 marked 로 감쌈 — 읽기·저장은 프로젝트 상태를 바꾸지 않음). 변형 씬 대상(variant — 원본 이미지·마스크·
//     Focused 영역)은 models/agentImageAttachVariantApp.ts 에 같은 방식으로 넘긴다.
//   · 순서 연산(빈 곳 메우기 1차): 조각 order = 같은 묶음의 editPieceLibrary 안에서 같은 조각 객체를 새 순서로 한 번 대입(화면 끌어 옮기기와 같은 자료),
//     사전 세팅 order = editPresetList 안에서 화면 카드 끌어 옮기기와 같은 Session.movePreset 을 자리마다. 모두 바꾸기의 캐릭터 프리셋 칸 = 같은 바깥
//     묶음 안에서 models/agentCharacterPresetApp.ts 의 replaceCharacterPresetTextsForAgent(editCharacterPresets 하위 칸 — 넘기기만).
//   · 조각 그룹 복사(piece_edit 의 import_global·to_global — 더하기만): import_global 은 위 조각 편집 묶음 안의 단계(새 그룹 = editPieceGroups(session.library,
//     화면 「전역 → 로컬 복사」 이름표), 더하기 = 같은 함수로 그 그룹 끝에 사본) — 프로젝트 스택. to_global 은 전역 조각 Map 을 만지므로 폴더 밖
//     models/agentPieceGlobalApp.ts(사람의 「로컬 → 전역 복사」와 같은 기록 함수·저장 길, 전역 되돌리기 1항목)에 넘기기만 하고, 그 전역 항목 id 를
//     recordApplied 가 작업 공간 범위 기록(전역 단추)으로 넘긴다.

import { runInAction } from 'mobx';
import { v4 as uuidv4 } from 'uuid';
import { backend, sceneStructureOps, sessionService, workFlowService } from '..';
import { appState } from '../AppService';
import { applyBatchInsertRecorded, batchInsertSummary, countBatchInsert, insertTargetKind } from '../batchInsert';
import { editScenesFields, flushSceneFieldEdit, openSceneFieldEditOwner } from '../sceneFieldUndo';
import { editingScenesNow } from '../sceneEditingRegistry';
import type { SceneFieldKey } from '../sceneFieldUndo';
import { editWorkflowFields } from '../presetUndo';
import { editPresetList, renamePresetRecorded, selectWorkflowRecorded } from '../presetUndo';
import type { WorkflowFieldType } from '../presetUndo';
import { duplicatePresetOf, newPresetNamed } from '../presetArrange';
import { editVariantScenesFields } from '../variantSceneUndo';
import type { VariantFieldKeys } from '../variantSceneUndo';
import { undoService, UNDO_TEXT } from '../undoService';
import type { UndoService } from '../undoService';
import { genericSceneFromJSON, Piece, PieceLibrary, PromptPiece, Scene } from '../types';
import { editPieceGroups, editPieceLibrary } from '../pieceUndo';
import { addPieceGroupTo, appendPieceTo, newPieceGroupJSON, newPieceJSON } from '../pieceLibraryOps';
import type { GenericScene, InpaintScene, Session } from '../types';
import { applyComboSlotOps } from '../comboSlotOps';
import type { ComboFirstPieceRule, ComboSlotOp, SlotPieceInit } from '../comboSlotOps';
import { nameSortMoves, newGenerationSceneJSON, newGenerationSceneJSONWithColumns, newSceneResolutionFields } from '../sceneArrange';
import { recordSceneOrder } from '../sceneOrderUndo';
import { recordSceneRename, recordScenesCreated } from '../sceneStructureUndo';
import type { SceneStructureOps } from '../sceneStructureUndo';
import { beginSceneDelete, restoreSceneFromTrashRecorded } from '../deleteUndo';
import { applySceneContent, applyVariantContent, sceneContentChanges } from '../sceneContentWrite';
import type { SceneContentHolder, VariantContentHolder } from '../sceneContentWrite';
import { applyStrengthBatch, splitStrengthTargets } from '../variantBatch';
import { parseUnitInterval, workflowHasNoise } from '../i2iBatch';
import { parseCustomResolution } from '../deleteFlowRules';
import { getSceneCharacterPromptMode, setSceneCharacterPromptMode } from '../sceneCharacterPrompts';
import type { AgentWriteReadiness } from './agentActions';
import type {
  AgentArrangeStep,
  AgentBatchInsertCounts,
  AgentBatchInsertOptions,
  AgentPieceStep,
  AgentPresetStep,
  AgentReplaceParts,
  AgentSceneBinBatch,
  AgentSceneContentWrite,
  AgentScenePromptEdit,
  AgentVariantContentWrite,
  AgentWriteOps,
} from './agentWriteShared';
import { newTopUndoEntryId, topUndoEntryId } from '../agentActivity';
import type { AgentActivityRecord, AgentWorkspaceActivityRecord } from '../agentActivity';
import { recordAgentActivity, recordAgentWorkspaceActivity } from '../agentActivityApp';
import { agentProjectTemplatesFor, createProjectForAgent, duplicateProjectForAgent } from '../agentProjectCreateApp';
import { loadSceneImportForAgent, makeSceneTemplateForAgent } from '../agentSceneTemplateApp';
import { applyProjectFolderForAgent, folderTemplateAssignedForAgent, projectFolderSidecarForAgent } from '../agentProjectFolderApp';
import {
  binProjectsForAgent,
  bringBackProjectsForAgent,
  legacyProjectBinnedForAgent,
  projectNameInvalidForAgent,
  projectStorageLayoutForAgent,
} from '../agentProjectTrashApp';
import { inspectDeepCopyForAgent, startDeepDuplicateForAgent } from '../agentProjectDeepCopyApp';
import { batchCreateProjectsForAgent, projectBatchAxesForAgent } from '../agentProjectBatchApp';
import {
  applyCharacterPresetWriteForAgent,
  characterPresetBlockForAgent,
  characterPresetGlobalsForAgent,
  instantiateGlobalCharacterPresetsForAgent,
  replaceCharacterPresetTextsForAgent,
} from '../agentCharacterPresetApp';
import { instantiateGlobalStylePresetsForAgent, stylePresetGlobalsForAgent, stylePresetGlobalsNowForAgent } from '../agentPresetImportApp';
import { sendPieceGroupsToGlobalForAgent } from '../agentPieceGlobalApp';
import { binPieceForAgent, bringBackPiecesForAgent } from '../agentPieceTrashApp';
import { binCharacterPresetsForAgent, binPresetsForAgent, bringBackPresetsForAgent } from '../agentPresetTrashApp';
import { applySeedGroupStepForAgent, recordSeedGroupsForAgent, setSceneBookmarkForAgent } from '../agentSceneMarkApp';
import { beginImageBinForAgent, bringBackImagesForAgent, imageBookmarkBlockedForAgent, markImagesForAgent } from '../agentImageTrashApp';
import {
  assignAttachedImagesForAgent,
  readImageFileForAgent,
  readOutputImageForAgent,
  referenceModelForAgent,
  storeImageForAgent,
} from '../agentImageAttachApp';
import {
  assignVariantsForAgent,
  imageCopiesForAgent,
  readVariantForAgent,
  readVariantImageForAgent,
  storeVariantForAgent,
} from '../agentImageUseApp';
import {
  assignVariantAttachForAgent,
  inspectVariantForAgent,
  storeVariantImageForAgent,
  storeVariantMaskForAgent,
} from '../agentImageAttachVariantApp';

export interface AgentWriteRuntimeOptions {
  /** 되돌리기 서비스(테스트용 — 기본은 앱의 것) */
  service?: UndoService;
  /** 고친 뒤 기록·알림(테스트용 — 기본은 앱의 recordAgentActivity) */
  activity?: (rec: AgentActivityRecord) => void;
  /** 작업 공간 범위의 기록·알림(테스트용 — 기본은 앱의 recordAgentWorkspaceActivity) */
  workspaceActivity?: (rec: AgentWorkspaceActivityRecord) => void;
  /**
   * 씬 구조 서비스(테스트용 — 기본은 models/index 의 sceneStructureOps: 휴지통 이동·복원·renameScene·renameInpaintScene, 되돌리기
   * 기록 sceneStructureUndo 가 쓰는 것과 같은 배선). 주면 이름 변경과 되돌리기 기록 모두 이것을 쓴다.
   */
  structureOps?: SceneStructureOps;
}

const NOT_OPEN: AgentWriteReadiness = {
  projectOpen: false,
  readOnlyMirror: false,
  lockMine: false,
  resourceBusy: false,
  editingScenes: [],
};

/** 에이전트가 씬을 휴지통에 넣을 때의 출처(휴지통 표시 — models/agentTrashMark.ts) */
// 휴지통 표식에 적히는 값(읽을 때 견주는 곳은 없다 — 2026-12-06 전에 적힌 표식은 옛 이름 'scene_delete' 그대로 남는다)
const AGENT_SCENE_BIN_ORIGIN = { by: 'agent', tool: 'delete' } as const;

/** 리소스 상태 — 'ready' 가 아니면(이름 변경·이동·삭제 중의 busy, 로드 중) 바쁨. 엔트리가 없으면 모름 → 바쁘지 않음. */
function resourceBusyOf(name: string): boolean {
  const entries = (sessionService as unknown as { entries?: { get(n: string): { state?: string } | undefined } }).entries;
  const state = entries?.get(name)?.state;
  return state !== undefined && state !== 'ready';
}

/** 실제 앱의 실행기. 부를 때마다 새 객체(상태는 방금 쌓은 되돌리기 항목 id 하나뿐 — recordApplied 가 꺼내 비운다). */
export function agentWriteOps(options: AgentWriteRuntimeOptions = {}): AgentWriteOps {
  const service = options.service ?? undoService;
  const activity = options.activity ?? recordAgentActivity;
  const workspaceActivity = options.workspaceActivity ?? recordAgentWorkspaceActivity;
  let lastEntry: { session: object; id: number } | undefined;
  /** piece_edit 의 to_global 이 쌓은 **전역** 스택 항목(UndoEntry.id) — 있으면 recordApplied 가 작업 공간 범위 기록(전역 단추)으로 넘긴다 */
  let lastGlobalEntry: number | undefined;

  /** 씬 프롬프트 편집(생성 씬 editScenesFields, 변형 씬 editVariantScenesFields, 섞이면 바깥 묶음 하나) */
  const editScenePromptsNow = (s: Session, edit: AgentScenePromptEdit, label: string): void => {
    const gen = edit.scenes as unknown as GenericScene[];
    const vars = edit.variants as unknown as InpaintScene[];
    const runGen = () =>
      editScenesFields(s, gen, edit.sceneKeys as SceneFieldKey[], label, () => runInAction(edit.applyScenes), { service });
    const runVar = () =>
      editVariantScenesFields(
        s,
        vars,
        edit.variantKeys as VariantFieldKeys,
        () => label,
        () => runInAction(edit.applyVariants),
        { service },
      );
    if (gen.length > 0 && vars.length > 0) {
      flushSceneFieldEdit();
      const group = service.beginGroup(s, label);
      try {
        runGen();
        runVar();
      } finally {
        group.commit();
      }
      return;
    }
    if (gen.length > 0) runGen();
    else if (vars.length > 0) runVar();
  };

  /** 일괄 삽입(바깥 묶음 하나로 감싸 이름표를 「에이전트: …」로) */
  const batchInsertNow = (
    s: Session,
    scenes: readonly unknown[],
    opts: AgentBatchInsertOptions,
    label: string,
  ): AgentBatchInsertCounts => {
    flushSceneFieldEdit();
    const group = service.beginGroup(s, label);
    try {
      const out = runInAction(() => applyBatchInsertRecorded(s, scenes as unknown as GenericScene[], opts, { service }));
      return { slots: out.slots, newColumns: out.newColumns, singlePrompt: out.singlePrompt };
    } finally {
      group.commit();
    }
  };
  /** 조합 구조 편집(editScenesFields 1항목 — 화면의 editSlots 와 같은 필드) */
  const editComboSlotsNow = (
    s: Session,
    scene: GenericScene,
    ops: readonly ComboSlotOp[],
    rule: ComboFirstPieceRule,
    label: string,
  ): void => {
    const makePiece = (init: SlotPieceInit) => PromptPiece.fromJSON({ ...init, id: uuidv4() });
    editScenesFields(
      s,
      [scene],
      ['slots'],
      label,
      () =>
        runInAction(() => {
          const out = applyComboSlotOps(scene, ops, rule, makePiece);
          // 미리 계산(사본)에서 전부 된다고 확인한 연산이라 여기서 안 될 수 없다 — 그래도 안 되면 조용히 넘기지 않는다
          if (!out.ok) throw new Error(`조합 편집 ${out.at + 1}번째 연산을 적용하지 못했습니다(${out.problem.code}).`);
        }),
      { service },
    );
  };
  /**
   * 생성 씬 내용 통째로 쓰기(scene_write) — editScenesFields(바뀌는 씬들, keys) 한 번 = 1항목. 그 안에서 준비 단계와 같은
   * sceneContentWrite.applySceneContent 를 씬마다(새 조각·새 캐릭터 id·캐릭터 방식 대입은 화면과 같은 함수를 넘김).
   */
  const applySceneContentsNow = (
    s: Session,
    items: readonly AgentSceneContentWrite[],
    keys: readonly string[],
    label: string,
  ): void => {
    const makePiece = (init: SlotPieceInit) => PromptPiece.fromJSON({ ...init, id: uuidv4() });
    const makers = {
      makePiece,
      newId: () => uuidv4(),
      setMode: (scene: SceneContentHolder, mode: 'base' | 'mix' | 'scene') => setSceneCharacterPromptMode(scene as unknown as Scene, mode),
    };
    editScenesFields(
      s,
      items.map((it) => it.scene as unknown as GenericScene),
      keys as SceneFieldKey[],
      label,
      () =>
        runInAction(() => {
          for (const it of items) applySceneContent(it.scene as unknown as SceneContentHolder, it.spec, it.fields, makers);
        }),
      { service },
    );
  };
  /**
   * 변형 씬 내용 통째로 쓰기(scene_write type 'inpaint' — 빈 곳 메우기 1차) — editVariantScenesFields(바뀌는 씬들, keys) 한 번 = 1항목.
   * 그 안에서 준비 단계와 같은 sceneContentWrite.applyVariantContent 를 씬마다. 강도·노이즈 = 화면 일괄 편집과 같은 applyStrengthBatch
   * (강도를 주지 않고 노이즈만 줬으면 지금 강도 값을 그대로 넘긴다).
   */
  const applyVariantContentsNow = (
    s: Session,
    items: readonly AgentVariantContentWrite[],
    keys: VariantFieldKeys,
    label: string,
  ): void => {
    const makers = {
      makePiece: (init: SlotPieceInit) => PromptPiece.fromJSON({ ...init, id: uuidv4() }),
      newId: () => uuidv4(),
      setStrengthNoise: (holder: VariantContentHolder, strength: number | undefined, noise: number | undefined) => {
        const sc = holder as unknown as InpaintScene;
        const cur = sc.preset?.strength;
        const st = strength ?? (typeof cur === 'number' ? cur : undefined);
        if (st === undefined) throw new Error(`변형 씬 「${sc.name}」의 강도 값을 읽지 못해 노이즈를 쓰지 않았습니다.`);
        applyStrengthBatch([sc], { strength: st, ...(noise !== undefined ? { noise } : {}) });
      },
    };
    editVariantScenesFields(
      s,
      items.map((it) => it.scene as unknown as InpaintScene),
      keys,
      () => label,
      () =>
        runInAction(() => {
          for (const it of items) applyVariantContent(it.scene as unknown as VariantContentHolder, it.spec, it.fields, makers);
        }),
      { service },
    );
  };
  /** 되돌리기 기록에 넘길 씬 구조 서비스(테스트가 줬을 때만 — 없으면 sceneStructureUndo 의 배선 그대로) */
  const structureOpt = options.structureOps ? { ops: options.structureOps } : {};
  /** 같은 것을 deleteUndo 의 이름(sceneOps)으로(테스트가 줬을 때만 — 없으면 models/index 의 configureDeleteUndo 배선) */
  const sceneOpsOpt = options.structureOps ? { sceneOps: options.structureOps } : {};
  /**
   * 씬 구성 편집(A4 파트 3 scene_manage) — 바깥 묶음 하나(이름표 label) 안에 순서 기록(recordSceneOrder — 모든 단계를 감쌈)과
   * 새 씬 기록(recordScenesCreated — 화면의 씬 추가·복제와 같은 기록, 되돌림 = 휴지통행). 묶음을 열기 전에 열린 편집 세션을 확정한다.
   * 단계는 화면과 같은 함수로: 새 씬 = newGenerationSceneJSON(SceneQueueControl.addScene 과 같은 처음 값) + Scene.fromJSON,
   * 복제 = AppContextMenu.duplicateScene 과 같은 toJSON 재역직렬화(이름은 준비 단계가 suggestFolderCopyName 으로 정함),
   * 이동 = Session.moveScene(맨 앞 0·맨 뒤 = 그 종류 목록 끝), 이름순 = BatchProcessService 와 같은 nameSortMoves 를 moveScene 으로.
   */
  const arrangeNow = (
    s: Session,
    type: 'scene' | 'inpaint',
    steps: readonly AgentArrangeStep[],
    label: string,
  ): GenericScene[] => {
    let created: GenericScene[] = [];
    const sceneOf = (name: string): GenericScene => {
      const sc = s.getScene(type, name);
      // 준비 단계(같은 동기 흐름에서 다시 확인함)가 있다고 본 씬이라 없을 수 없다 — 그래도 없으면 조용히 넘기지 않는다
      if (!sc) throw new Error(`씬 구성 편집: 씬 「${name}」을(를) 찾지 못했습니다.`);
      return sc;
    };
    flushSceneFieldEdit();
    // 시드 그룹 단계(빈 곳 메우기 1차)가 있으면 단계 전체를 화면과 같은 editSeedGroups 기록으로 한 번 더 감싼다(같은 바깥 묶음 = 1항목)
    const hasSeedStep = steps.some(
      (st) => st.kind === 'seed_new' || st.kind === 'seed_join' || st.kind === 'seed_leave' || st.kind === 'seed_value',
    );
    const withSeedRecord = (run: () => void) =>
      hasSeedStep ? recordSeedGroupsForAgent(s, type, label, run, { service }) : run();
    const group = service.beginGroup(s, label);
    try {
      recordSceneOrder(
        s,
        type,
        label,
        () =>
          withSeedRecord(() =>
          runInAction(() => {
            for (const step of steps) {
              if (step.kind === 'add') {
                if (type !== 'scene') throw new Error('씬 구성 편집: 빈 씬 추가는 생성 씬만 됩니다.');
                const res = newSceneResolutionFields(s.newSceneResolution);
                // 처음 내용(columns — 묶음 3 파트 3-9)이 있으면 그 조각들로, 없으면 화면 「씬 추가」와 같은 빈 조각 하나
                const scene = Scene.fromJSON(
                  step.columns
                    ? newGenerationSceneJSONWithColumns(step.name, res, step.columns, uuidv4)
                    : newGenerationSceneJSON(step.name, res, uuidv4()),
                );
                // 함께 쓸 칸(scene — 네거티브·캐릭터 프롬프트·시드)은 목록에 넣기 전에 scene_write 와 같은 함수로 대입한다
                if (step.content) {
                  const holder = scene as unknown as SceneContentHolder;
                  const fields = sceneContentChanges(holder, step.content, (sc) => getSceneCharacterPromptMode(sc as unknown as Scene));
                  applySceneContent(holder, step.content, fields, {
                    makePiece: (init: SlotPieceInit) => PromptPiece.fromJSON({ ...init, id: uuidv4() }),
                    newId: () => uuidv4(),
                    setMode: (sc: SceneContentHolder, mode: 'base' | 'mix' | 'scene') => setSceneCharacterPromptMode(sc as unknown as Scene, mode),
                  });
                }
                s.addScene(scene);
                created = created.concat([scene]);
              } else if (step.kind === 'duplicate') {
                // 살아있는 씬의 toJSON() 재역직렬화라 null(프리셋 역직렬화 실패)이 나올 수 없다(화면 duplicateScene 과 같은 식)
                const scene = genericSceneFromJSON(sceneOf(step.from).toJSON())!;
                scene.name = step.name;
                s.addScene(scene);
                created = created.concat([scene]);
              } else if (step.kind === 'import') {
                const scene = step.make() as unknown as GenericScene | undefined;
                // 불러올 때 한 번 시험해 만들어진 씬만 실려 오므로 없을 수 없다 — 그래도 없으면 조용히 넘기지 않는다
                if (!scene) throw new Error(`씬 구성 편집: 「${step.project}」의 씬 「${step.from}」을(를) 복사하지 못했습니다.`);
                scene.name = step.name;
                s.addScene(scene);
                created = created.concat([scene]);
              } else if (step.kind === 'move') {
                s.moveScene(sceneOf(step.name), step.index);
              } else if (step.kind === 'order') {
                // 그 종류 씬 이름 전부의 순열(준비 단계가 거름) — 순서 변경의 단일 지점 한 번
                s.reorderScenes(type, step.names.map(sceneOf));
              } else if (step.kind === 'seed_new' || step.kind === 'seed_join' || step.kind === 'seed_leave' || step.kind === 'seed_value') {
                // 화면 우클릭 메뉴와 같은 시드 그룹 함수(폴더 밖 agentSceneMarkApp). 준비 단계가 사본에서 된다고 본 단계 — 안 되면 던진다
                applySeedGroupStepForAgent(s, type, step);
              } else {
                const list = s.getScenes(type);
                for (const m of nameSortMoves(list, list)) s.moveScene(m.scene, m.index);
              }
            }
          }),
          ),
        service,
      );
      recordScenesCreated(s, created, label, { service, ...structureOpt });
    } finally {
      group.commit();
    }
    return created;
  };
  /**
   * 사전 세팅 구성 편집(A4 파트 4 preset_manage) — 바깥 묶음 하나(이름표 label) 안에서 단계마다 화면과 같은 기록 함수를 부른다:
   * 추가 = presetArrange.newPresetNamed(workFlowService.buildPreset — 화면 「새 사전 세팅」·「새 그림체 추가」와 같은 처음 값) +
   * Session.addPreset(맨 끝)을 editPresetList 로 / 복제 = presetArrange.duplicatePresetOf(workFlowService.presetFromJSON — 화면 「그림체 복제」와
   * 같은 toJSON 재역직렬화, 대표 이미지 파일 이름은 원본과 같음) + addPreset 을 editPresetList 로 / 이름 = renamePresetRecorded(고른 것이면
   * 선택 이름도) / 고르기 = selectWorkflowRecorded. **추가·복제는 선택을 바꾸지 않는다**(화면 「새 사전 세팅」은 추가와 함께 고르지만,
   * 에이전트가 만들 때마다 사람이 쓰는 선택이 말없이 바뀌지 않게 — 고르기는 select 단계로만). 묶음 안의 고르기는 묶음의 하위 항목이라
   * selectWorkflowRecorded 의 1초 병합이 묶음 밖(사람의 직전·직후 고르기)과 합쳐지지 않는다(undoService 의 병합 대상 = 열린 묶음의 맨 끝 하위 항목).
   */
  const arrangePresetsNow = (
    s: Session,
    type: string,
    steps: readonly AgentPresetStep[],
    label: string,
  ): { name: string }[] => {
    let created: { name: string }[] = [];
    const presetOf = (name: string): any => {
      const p = s.getPreset(type, name);
      // 준비 단계(같은 동기 흐름에서 다시 확인함)가 있다고 본 프리셋이라 없을 수 없다 — 그래도 없으면 조용히 넘기지 않는다
      if (!p) throw new Error(`사전 세팅 구성 편집: 프리셋 「${name}」을(를) 찾지 못했습니다.`);
      return p;
    };
    flushSceneFieldEdit();
    const group = service.beginGroup(s, label);
    try {
      for (const step of steps) {
        if (step.kind === 'add') {
          const preset = newPresetNamed(() => workFlowService.buildPreset(type), step.name);
          editPresetList(s, UNDO_TEXT.presetAdd(step.name), () => s.addPreset(preset), { service });
          created = created.concat([preset]);
        } else if (step.kind === 'duplicate') {
          // 살아있는 프리셋의 toJSON() 재역직렬화라 null(모르는 작업 종류)이 나올 수 없다(화면 「그림체 복제」와 같은 식)
          const preset = duplicatePresetOf(presetOf(step.from), step.name, (json) => workFlowService.presetFromJSON(json));
          editPresetList(s, UNDO_TEXT.presetDuplicate(step.name), () => s.addPreset(preset), { service });
          created = created.concat([preset]);
        } else if (step.kind === 'rename') {
          renamePresetRecorded(s, presetOf(step.from), step.name, { service });
        } else if (step.kind === 'order') {
          // 화면의 카드 끌어 옮기기와 같은 Session.movePreset(새 배열로 갈아 끼움 — 같은 프리셋 객체·고른 이름 그대로)을 자리마다
          editPresetList(
            s,
            label,
            () => {
              step.names.forEach((name, to) => {
                const from = (s.presets.get(type) ?? []).findIndex((p) => p?.name === name);
                if (from < 0) throw new Error(`사전 세팅 구성 편집: 프리셋 「${name}」을(를) 찾지 못했습니다.`);
                if (from !== to) s.movePreset(type, from, to);
              });
            },
            { service },
          );
        } else {
          selectWorkflowRecorded(s, { workflowType: type, presetName: step.name }, UNDO_TEXT.presetSelect(step.name), {
            service,
          });
        }
      }
    } finally {
      group.commit();
    }
    return created;
  };
  /**
   * 프로젝트 조각 편집(A4 파트 5 piece_edit) — 바깥 묶음 하나(이름표 label) 안에서 단계마다 화면과 같은 기록 함수를 부른다:
   * 그룹 추가 = pieceLibraryOps.newPieceGroupJSON + PieceLibrary.fromJSON + addPieceGroupTo(맨 끝)를 editPieceGroups 로(화면 「조각그룹 추가」의
   * 로컬 분기와 같은 대상 Map = session.library) / 조각 추가 = newPieceJSON(+ 글·multi) + Piece.fromJSON + appendPieceTo(그룹 맨 끝)를
   * editPieceLibrary 로(화면 「조각 추가」) / 글·multi 고침 = editPieceLibrary(화면은 글을 편집 세션 touchPieceEdit 로, multi 를 editPieceLibrary
   * 로 기록 — 에이전트는 편집 세션을 쓰지 않는다). 대상이 언제나 session.library 와 그 안의 그룹이라 pieceUndo 가 **프로젝트 스택**을 고른다
   * (전역 조각 Map 은 건드리지 않는다). 저장은 화면과 같다 — session.toJSON 에 library 가 들어 있어 ResourceSyncService.watch 의 reaction 이
   * 잡는다(화면도 프로젝트 조각에는 따로 저장 표시를 세우지 않음). 그룹·조각을 더했으면 끝난 뒤 화면의 reloadDB 와 같은 자동완성 사전 갱신
   * (sessionService.reloadPieceLibraryDB — 화면도 기다리지 않는다). 글·multi 만 바꾼 경우 화면은 갱신하지 않는다(사전은 이름만 담음).
   */
  /** 조각 단계들을 차례로(열린 묶음 안에서 부른다 — 묶음·편집 세션 확정은 부르는 쪽). 그룹·조각을 더했으면 true. */
  const applyPieceSteps = (s: Session, steps: readonly AgentPieceStep[]): boolean => {
    const groupOf = (name: string): PieceLibrary => {
      const lib = s.library.get(name);
      // 준비 단계(같은 동기 흐름에서 다시 확인함)가 있다고 본 그룹이라 없을 수 없다 — 그래도 없으면 조용히 넘기지 않는다
      if (!lib) throw new Error(`조각 편집: 그룹 「${name}」을(를) 찾지 못했습니다.`);
      return lib;
    };
    let added = false;
    for (const step of steps) {
      if (step.kind === 'add_group') {
        const lib = PieceLibrary.fromJSON(newPieceGroupJSON(step.group));
        editPieceGroups(
          s,
          s.library,
          [step.group],
          UNDO_TEXT.pieceGroupAdd(step.group),
          () => runInAction(() => addPieceGroupTo(s.library, step.group, lib)),
          { service },
        );
        added = true;
      } else if (step.kind === 'add_piece') {
        const lib = groupOf(step.group);
        const piece = Piece.fromJSON({ ...newPieceJSON(step.name), prompt: step.prompt, multi: step.multi });
        editPieceLibrary(s, lib, (g) => UNDO_TEXT.pieceAdd(g, step.name), () => runInAction(() => appendPieceTo(lib, piece)), {
          service,
        });
        added = true;
      } else if (step.kind === 'import_group') {
        // import_global 의 새 그룹 — 화면 「전역 → 로컬 복사」의 통째로 복사(doFullCopy 의 로컬 쪽 = library 에 넣기)와 같은 대상 Map·같은 이름표.
        // 사본은 준비 단계가 떠 온 값에서 새로 만든다(전역 객체를 공유하지 않음)
        const lib = PieceLibrary.fromJSON({ ...newPieceGroupJSON(step.group), pieces: step.pieces.map((p) => ({ ...p })) });
        editPieceGroups(
          s,
          s.library,
          [step.group],
          UNDO_TEXT.pieceGroupFromGlobal(step.group, step.how),
          () => runInAction(() => addPieceGroupTo(s.library, step.group, lib)),
          { service },
        );
        added = true;
      } else if (step.kind === 'import_pieces') {
        // import_global 의 더하기 — 같은 이름의 프로젝트 그룹 끝에 그 그룹에 없던 조각 사본만(화면 「병합(겹치는 조각 건너뛰기)」와 같은 결과)
        const lib = groupOf(step.group);
        editPieceGroups(
          s,
          s.library,
          [step.group],
          UNDO_TEXT.pieceGroupFromGlobal(step.group, '병합'),
          () =>
            runInAction(() => {
              for (const p of step.pieces) appendPieceTo(lib, Piece.fromJSON({ ...p }));
            }),
          { service },
        );
        added = true;
      } else if (step.kind === 'order') {
        // 화면의 조각 끌어 옮기기(movePieceInLibrary)와 같은 자료 — 같은 조각 객체를 새 순서로(준비 단계가 이름이 겹치지 않는 순열만 넘김)
        const lib = groupOf(step.group);
        const next = step.names.map((name) => lib.pieces.find((p) => p.name === name));
        if (next.length !== lib.pieces.length || next.some((p) => !p)) {
          throw new Error(`조각 편집: 그룹 「${step.group}」의 조각 순서를 맞추지 못했습니다.`);
        }
        editPieceLibrary(
          s,
          lib,
          (g) => UNDO_TEXT.pieceMove(g),
          () =>
            runInAction(() => {
              lib.pieces = next as Piece[];
            }),
          { service },
        );
      } else {
        const lib = groupOf(step.group);
        const piece = lib.pieces.find((p) => p.name === step.name);
        if (!piece) throw new Error(`조각 편집: 조각 <${step.group}.${step.name}> 을(를) 찾지 못했습니다.`);
        const inner = step.prompt !== undefined ? UNDO_TEXT.piecePrompt : UNDO_TEXT.pieceMulti;
        editPieceLibrary(
          s,
          lib,
          (g) => inner(g, step.name),
          () =>
            runInAction(() => {
              if (step.prompt !== undefined) piece.prompt = step.prompt;
              if (step.multi !== undefined) piece.multi = step.multi;
            }),
          { service },
        );
      }
    }
    return added;
  };
  const editPiecesNow = (s: Session, steps: readonly AgentPieceStep[], label: string): void => {
    let added = false;
    flushSceneFieldEdit();
    const group = service.beginGroup(s, label);
    try {
      added = applyPieceSteps(s, steps);
    } finally {
      group.commit();
    }
    if (added) {
      try {
        void sessionService.reloadPieceLibraryDB(s).catch(() => undefined);
      } catch {
        /* 자동완성 갱신 실패는 편집 결과와 무관 */
      }
    }
  };
  /**
   * 모두 바꾸기(A4 파트 7 prompt_replace) — 바깥 묶음 하나(이름표 label) 안에서 기존 길을 그대로: 씬 = editScenePromptsNow(생성 editScenesFields·
   * 변형 editVariantScenesFields — 둘 다면 그 안에서 묶음 하나 더, 하위 항목이 됨), 사전 세팅 = 대상마다 editWorkflowFields(preset_edit 와 같은
   * 재료), 조각 = applyPieceSteps(edit_piece 만 — 더하는 것이 없어 자동완성 갱신 없음). 묶음을 열기 전에 열린 편집 세션을 확정한다. 전부 프로젝트 스택.
   */
  const replaceAcrossNow = (s: Session, parts: AgentReplaceParts, label: string): void => {
    flushSceneFieldEdit();
    const group = service.beginGroup(s, label);
    try {
      if (parts.scenes) editScenePromptsNow(s, parts.scenes, label);
      for (const w of parts.workflows) {
        editWorkflowFields(
          s,
          w.holders,
          w.targets as unknown as [WorkflowFieldType | 'session', string][],
          label,
          () => runInAction(w.mutate),
          { service },
        );
      }
      if (parts.pieces.length > 0) applyPieceSteps(s, parts.pieces);
      // 캐릭터 프리셋 글 칸(빈 곳 메우기 1차) — 앱 쪽 editCharacterPresets 하위 칸(적용된 사본은 그대로 — 화면의 「모두 변환」과 같음)
      if (parts.characterPresets && parts.characterPresets.length > 0) {
        replaceCharacterPresetTextsForAgent(s, parts.characterPresets, label, { service });
      }
    } finally {
      group.commit();
    }
  };
  /** 묶음 편집 하나를 부르고, 그것이 쌓은 맨 위 항목(이름표가 같은 새 항목)을 잡아 둔다 */
  const marked = <R>(session: Session, label: string, run: () => R): R => {
    lastEntry = undefined;
    lastGlobalEntry = undefined;
    let before: number | undefined;
    let known = true;
    try {
      before = topUndoEntryId(service, session);
    } catch {
      known = false;
    }
    const out = run();
    // 조회 실패는 편집 결과와 무관 — 단추 없이 안내만 뜨게 비워 둔다
    try {
      const id = known ? newTopUndoEntryId(service, session, before, label) : undefined;
      if (id !== undefined) lastEntry = { session, id };
    } catch {
      lastEntry = undefined;
    }
    return out;
  };
  return {
    async readiness(): Promise<AgentWriteReadiness> {
      const session = appState.curSession;
      if (!session) return NOT_OPEN;
      const name = session.name;
      // 잠금이 없는 플랫폼(창이 하나뿐인 Android) — 열린 프로젝트는 늘 이 창의 것이다. 값이 없으면(옛 backend·테스트 대역) 조회한다.
      if (backend.hasProjectLocks === false) {
        return {
          projectOpen: true,
          readOnlyMirror: sessionService.isMirror(name),
          lockMine: true,
          resourceBusy: resourceBusyOf(name),
          editingScenes: editingScenesNow(),
        };
      }
      let lockMine = false;
      // 잠금을 아무 창도 잡지 않음(연 직후 잡기 전) — 조회가 locked 를 분명히 false 로 답할 때만. 실패하면 채우지 않는다.
      let lockFree: boolean | undefined;
      try {
        const q = await backend.queryProjectLock(name);
        lockMine = !!q?.mine;
        if (q && typeof q.locked === 'boolean') lockFree = q.locked === false;
      } catch {
        lockMine = false;
      }
      return {
        projectOpen: true,
        readOnlyMirror: sessionService.isMirror(name),
        lockMine,
        ...(lockFree !== undefined ? { lockFree } : {}),
        resourceBusy: resourceBusyOf(name),
        // 잠금 조회(await) 뒤의 값 — 낡을 수 있어 실행기가 대입 직전에 editingScenesNow 로 다시 본다
        editingScenes: editingScenesNow(),
      };
    },
    humanEditOwner: () => openSceneFieldEditOwner(),
    settleHumanEdit: () => {
      flushSceneFieldEdit();
    },
    editingScenesNow: () => editingScenesNow(),
    resourceBusyNow: (session) => resourceBusyOf(session.name),
    mirrorNow: (session) => sessionService.isMirror(session.name),
    editScenePrompts(session, edit, label) {
      const s = session as unknown as Session;
      marked(s, label, () => editScenePromptsNow(s, edit, label));
    },
    editWorkflow(session, holders, targets, label, mutate) {
      const s = session as unknown as Session;
      marked(s, label, () =>
        editWorkflowFields(
          s,
          holders,
          targets as unknown as [WorkflowFieldType | 'session', string][],
          label,
          () => runInAction(mutate),
          { service },
        ),
      );
    },
    newCharacterId: () => uuidv4(),
    applySceneContents(session, items, keys, label) {
      const s = session as unknown as Session;
      marked(s, label, () => applySceneContentsNow(s, items, keys, label));
    },
    applyVariantContents(session, items, keys, label) {
      const s = session as unknown as Session;
      marked(s, label, () => applyVariantContentsNow(s, items, keys as VariantFieldKeys, label));
    },
    variantStrengthKinds: (scene) => {
      const sc = scene as unknown as InpaintScene;
      return { strength: splitStrengthTargets([sc]).targets.length > 0, noise: workflowHasNoise(sc.workflowType) && !!sc.preset };
    },
    unitValue: (raw) => parseUnitInterval(String(raw)),
    // 해상도 직접 입력 — 화면(ResolutionPicker·customResolutionPrompt)과 같은 검사·64 배수 올림 보정(읽기만)
    customResolution: (width, height) => parseCustomResolution(width, height),
    characterPresetBlockNow: () => characterPresetBlockForAgent(),
    applyCharacterPresetWrite(session, steps, label) {
      const s = session as unknown as Session;
      return marked(s, label, () => applyCharacterPresetWriteForAgent(s, steps, label, { service }));
    },
    // character_preset_write 의 import_global — 폴더 밖 앱 파일(화면 「프로젝트로 복사」와 같은 기록 함수·서비스)
    characterPresetGlobals: () => characterPresetGlobalsForAgent(),
    async instantiateGlobalCharacterPresets(session, ids, recheck) {
      const s = session as unknown as Session;
      lastEntry = undefined;
      let before: number | undefined;
      let known = true;
      try {
        before = topUndoEntryId(service, s);
      } catch {
        known = false;
      }
      // 첫 await 전에 첫 복사가 시작된다(executeAsyncWrite 규칙 1). 기록은 그 함수가 끝에 한 번 한다
      const out = await instantiateGlobalCharacterPresetsForAgent(s, ids, recheck, { service });
      if (out.changed) {
        const names = out.items.flatMap((it) => (it.ok ? [it.name] : []));
        try {
          const id = known ? newTopUndoEntryId(service, s, before, UNDO_TEXT.agentCharacterPresetFromGlobal(names)) : undefined;
          if (id !== undefined) lastEntry = { session: s, id };
        } catch {
          lastEntry = undefined;
        }
      }
      return out;
    },
    // preset_manage 의 import_global — 폴더 밖 앱 파일(화면의 여러 개 「프로젝트로 복사」와 같은 기록 함수·서비스)
    stylePresetGlobals: () => stylePresetGlobalsForAgent(),
    stylePresetGlobalsNow: () => stylePresetGlobalsNowForAgent(),
    async instantiateGlobalStylePresets(session, ids, workflowType, recheck) {
      const s = session as unknown as Session;
      lastEntry = undefined;
      let before: number | undefined;
      let known = true;
      try {
        before = topUndoEntryId(service, s);
      } catch {
        known = false;
      }
      // 첫 await 전에 첫 복사가 시작된다(executeAsyncWrite 규칙 1). 기록은 그 함수가 끝에 한 번 한다
      const out = await instantiateGlobalStylePresetsForAgent(s, ids, workflowType, recheck, { service });
      if (out.changed) {
        const names = out.items.flatMap((it) => (it.ok ? [it.name] : []));
        try {
          const id = known ? newTopUndoEntryId(service, s, before, UNDO_TEXT.agentStylePresetFromGlobal(names)) : undefined;
          if (id !== undefined) lastEntry = { session: s, id };
        } catch {
          lastEntry = undefined;
        }
      }
      return out;
    },
    imageAttachModel: () => referenceModelForAgent(),
    imageAttachRead: (path, maxBytes) => readImageFileForAgent(path, maxBytes),
    imageAttachReadOutput: (session, scene, name, maxBytes) => readOutputImageForAgent(session, scene, name, maxBytes),
    imageAttachStore: (session, kind, base64) => storeImageForAgent(session as unknown as Session, kind, base64),
    imageAttachAssign(session, assign, label) {
      const s = session as unknown as Session;
      return marked(s, label, () => assignAttachedImagesForAgent(s, assign, label, { service }));
    },
    // inpaint_image — 살피기·저장은 프로젝트 값을 바꾸지 않는다(새 첨부 파일만). 대입은 동기 한 번(editVariantScenesFields — 1항목)
    variantAttachInspect: (session, scene, next, needSize) =>
      inspectVariantForAgent(session as unknown as Session, scene as unknown as InpaintScene, next, needSize),
    variantAttachStoreImage: (session, base64) => storeVariantImageForAgent(session as unknown as Session, base64),
    variantAttachStoreMask: (session, width, height, rects) => storeVariantMaskForAgent(session as unknown as Session, width, height, rects),
    variantAttachAssign(session, items, label) {
      const s = session as unknown as Session;
      return marked(s, label, () => assignVariantAttachForAgent(s, items, label, { service }));
    },
    sceneCharacterPromptModeOf: (scene) => getSceneCharacterPromptMode(scene as unknown as Scene),
    editComboSlots(session, scene, ops, rule, label) {
      const s = session as unknown as Session;
      marked(s, label, () => editComboSlotsNow(s, scene as unknown as GenericScene, ops, rule, label));
    },
    batchInsert(session, scenes, opts, label) {
      const s = session as unknown as Session;
      return marked(s, label, () => batchInsertNow(s, scenes, opts, label));
    },
    arrangeScenes(session, type, steps, label) {
      const s = session as unknown as Session;
      return marked(s, label, () => arrangeNow(s, type, steps, label)) as unknown as ReturnType<
        AgentWriteOps['arrangeScenes']
      >;
    },
    arrangePresets(session, workflowType, steps, label) {
      const s = session as unknown as Session;
      return marked(s, label, () => arrangePresetsNow(s, workflowType, steps, label));
    },
    editPieces(session, steps, label) {
      const s = session as unknown as Session;
      marked(s, label, () => editPiecesNow(s, steps, label));
    },
    // piece_edit 의 to_global — 폴더 밖 앱 파일(사람의 「로컬 → 전역 복사」와 같은 기록 함수·저장 길, 전역 되돌리기 1항목). 넘기기만
    sendPiecesToGlobal(session, steps, label) {
      const s = session as unknown as Session;
      lastEntry = undefined;
      lastGlobalEntry = undefined;
      lastGlobalEntry = sendPieceGroupsToGlobalForAgent(s, steps, label, { service });
      // 전역 그룹도 자동완성 사전에 들어간다 — 화면 reloadDB 와 같은 갱신(기다리지 않음)
      try {
        void sessionService.reloadPieceLibraryDB(s).catch(() => undefined);
      } catch {
        /* 자동완성 갱신 실패는 편집 결과와 무관 */
      }
    },
    replaceAcross(session, parts, label) {
      const s = session as unknown as Session;
      marked(s, label, () => replaceAcrossNow(s, parts, label));
    },
    async renameOneScene(session, scene, newName, label) {
      const s = session as unknown as Session;
      const sc = scene as unknown as GenericScene;
      const structure = options.structureOps ?? sceneStructureOps;
      const oldName = sc.name;
      // 첫 await 전에 서비스 호출을 시작한다(확인과 시작 사이에 틈 없음 — executeAsyncWrite 규칙 1). 각 서비스가 다른 창 잠금·withLock 을 지킨다.
      const pending =
        sc.type === 'scene'
          ? structure.renameScene(s, oldName, newName)
          : structure.renameInpaintScene(s, oldName, newName);
      await pending;
      // renameScene 은 다른 창 잠금이면 조용히 돌아온다 — 결과(이름)로 판정(화면의 recordSceneRename 과 같은 판정)
      if (sc.name === oldName || s.getScene(sc.type, sc.name) !== sc) return false;
      // 기록은 기다림 뒤 동기로(묶음을 기다림 너머로 열어 두지 않음 — SPEC 「되돌리기 계약」). 화면과 같은 recordSceneRename 을
      // 이름표 「에이전트: …」 묶음 하나로 감싼다(묶음을 열기 전에 열린 편집 세션 확정).
      marked(s, label, () => {
        flushSceneFieldEdit();
        const group = service.beginGroup(s, label);
        try {
          recordSceneRename(s, sc, oldName, { service, ...structureOpt });
        } finally {
          group.commit();
        }
      });
      return true;
    },
    openSceneBin(session): AgentSceneBinBatch {
      const s = session as unknown as Session;
      // 화면의 씬 삭제와 같은 기록기 — 출처를 넘겨 휴지통 기록에 에이전트 표시가 실린다(「다시 실행」도 같은 표시로)
      const rec = beginSceneDelete(s, { service, origin: AGENT_SCENE_BIN_ORIGIN, ...sceneOpsOpt });
      let binned: string[] = [];
      let committed = false;
      return {
        put: async (scene) => {
          const sc = scene as unknown as GenericScene;
          const name = sc.name;
          // 첫 await 전에 서비스 호출이 시작된다(기록기의 trash 가 바로 moveSceneToTrash 를 부름 — executeAsyncWrite 규칙 1)
          const slot = await rec.trash(sc);
          // 다른 창 잠금으로 조용히 돌아왔으면(씬이 남아 있음) 옮기지 않은 것 — 기록기도 같은 판정으로 모으지 않는다
          if (!slot || s.getScene(sc.type, name) === sc) return undefined;
          binned = binned.concat([name]);
          return slot;
        },
        commit: (labelOf) => {
          if (committed) return false;
          committed = true;
          if (binned.length === 0) return false;
          const label = labelOf(binned);
          let recorded = false;
          // 기다림 뒤 동기로 — 열린 편집 세션 확정 → 바깥 묶음(에이전트 이름표) → 기록기 commit(씬이 여럿이면 그 안의 묶음이 하위 항목)
          marked(s, label, () => {
            flushSceneFieldEdit();
            const group = service.beginGroup(s, label);
            try {
              recorded = rec.commit();
            } finally {
              group.commit();
            }
          });
          return recorded;
        },
      };
    },
    async bringBackScene(session, slot) {
      const s = session as unknown as Session;
      lastEntry = undefined;
      let before: number | undefined;
      let known = true;
      try {
        before = topUndoEntryId(service, s);
      } catch {
        known = false;
      }
      // 첫 await 전에 서비스 호출이 시작된다(restoreSceneFromTrashRecorded 의 몸이 바로 restoreScene 을 부름). 기록은 그 함수가 한다
      const restored = await restoreSceneFromTrashRecorded(s, slot, { service, ...sceneOpsOpt });
      if (!restored || s.getScene(restored.type, restored.name) !== restored) return undefined;
      // 그 기록(화면과 같은 이름표)을 알림의 되돌리기 단추에 잇는다 — 잡지 못하면 단추 없이
      try {
        const id = known ? newTopUndoEntryId(service, s, before, UNDO_TEXT.sceneTrashRestore(restored.name)) : undefined;
        if (id !== undefined) lastEntry = { session: s, id };
      } catch {
        lastEntry = undefined;
      }
      return restored as unknown as Awaited<ReturnType<AgentWriteOps['bringBackScene']>>;
    },
    // delete 의 target: piece(2026-12-08) — 폴더 밖 앱 파일(화면 조각 편집 창의 삭제와 같은 기록 함수). 항목 하나 = 바깥 묶음 하나(이름표 label)
    // = 되돌리기 1항목, 그 항목을 알림의 되돌리기 단추에 잇는다(marked). 옮겼으면 화면과 같은 자동완성 사전 갱신(기다리지 않음)
    binPiece(session, group, piece, label) {
      const s = session as unknown as Session;
      const moved = marked(s, label, () => {
        flushSceneFieldEdit();
        const outer = service.beginGroup(s, label);
        try {
          return binPieceForAgent(s, group, piece, { service });
        } finally {
          outer.commit();
        }
      });
      if (moved) {
        try {
          void sessionService.reloadPieceLibraryDB(s).catch(() => undefined);
        } catch {
          /* 자동완성 갱신 실패는 결과와 무관 */
        }
      }
      return moved;
    },
    // trash_restore 의 target: piece(2026-12-08) — 화면 조각 휴지통 「복원」과 같은 함수(기록 없음 — 알림에 잇는 되돌리기 항목도 없음). 넘기기만
    bringBackPieces(session, ids, policy) {
      const s = session as unknown as Session;
      lastEntry = undefined;
      lastGlobalEntry = undefined;
      const out = bringBackPiecesForAgent(s, ids, policy);
      if (out.restored.length > 0) {
        try {
          void sessionService.reloadPieceLibraryDB(s).catch(() => undefined);
        } catch {
          /* 자동완성 갱신 실패는 결과와 무관 */
        }
      }
      return out;
    },
    // delete 의 target: preset·character_preset(2026-12-12) — 폴더 밖 앱 파일(화면 사전 세팅 편집기·캐릭터 프리셋 창의 삭제와 같은 기록 함수,
    // 에이전트 출처). 한 호출 = 바깥 묶음 하나(이름표 label) = 되돌리기 1항목, 그 항목을 알림의 되돌리기 단추에 잇는다(marked)
    binPresets(session, workflowType, names, label) {
      const s = session as unknown as Session;
      return marked(s, label, () => {
        flushSceneFieldEdit();
        const outer = service.beginGroup(s, label);
        try {
          return binPresetsForAgent(s, workflowType, names, { service, label });
        } finally {
          outer.commit();
        }
      });
    },
    binCharacterPresets(session, names, label) {
      const s = session as unknown as Session;
      return marked(s, label, () => {
        flushSceneFieldEdit();
        const outer = service.beginGroup(s, label);
        try {
          return binCharacterPresetsForAgent(s, names, { service, label });
        } finally {
          outer.commit();
        }
      });
    },
    // trash_restore 의 target: preset·character_preset(2026-12-12) — 화면 휴지통 「복원」과 같은 함수(기록 없음 — 알림에 잇는 되돌리기 항목도 없음)
    bringBackPresets(session, ids, policy) {
      const s = session as unknown as Session;
      lastEntry = undefined;
      lastGlobalEntry = undefined;
      return bringBackPresetsForAgent(s, ids, policy);
    },
    // ── 묶음 5 파트 2 — 이미지 표시·이미지 휴지통(폴더 밖 앱 파일 agentImageTrashApp — 넘기기만) ──
    imageBookmarkBlocked: () => imageBookmarkBlockedForAgent(),
    // image_mark — 절대값 기록 함수 한 번(묶음 이름표 label = 되돌리기 1항목)을 알림의 되돌리기 단추에 잇는다(marked). 북마크 저장은 부르는 쪽이 saved 로 기다림
    markImages(session, plans, label) {
      const s = session as unknown as Session;
      return marked(s, label, () =>
        markImagesForAgent(
          s,
          plans.map((p) => ({ ...p, scene: p.scene as unknown as GenericScene })),
          label,
          { service },
        ),
      );
    },
    // delete 의 target: image — 화면 이미지 삭제와 같은 기록기(에이전트 출처). 다 끝나면(기다림 뒤 동기로) 열린 편집 세션 확정 → 바깥 묶음
    // (「에이전트: 이미지 N장 삭제 …」) → 기록기 commit — 지운 이미지 전부가 되돌리기 1항목(openSceneBin 과 같은 모양)
    openImageBin(session) {
      const s = session as unknown as Session;
      const rec = beginImageBinForAgent(s, { service, origin: AGENT_SCENE_BIN_ORIGIN });
      let moved: { scene: string; count: number }[] = [];
      let committed = false;
      return {
        put: async (scene, files) => {
          const sc = scene as unknown as GenericScene;
          // 첫 await 전에 서비스 호출이 시작된다(기록기의 delete 가 바로 deleteImageFiles 를 부름 — executeAsyncWrite 규칙 1)
          const out = await rec.put(sc, files);
          if (out.moved.length > 0) moved = moved.concat([{ scene: sc.name, count: out.moved.length }]);
          return out;
        },
        commit: (labelOf) => {
          if (committed) return false;
          committed = true;
          if (moved.length === 0) return false;
          const names = moved.map((m) => m.scene).filter((n, i, all) => all.indexOf(n) === i);
          const label = labelOf(
            moved.reduce((n, m) => n + m.count, 0),
            names,
          );
          let recorded = false;
          marked(s, label, () => {
            flushSceneFieldEdit();
            const group = service.beginGroup(s, label);
            try {
              recorded = rec.commit();
            } finally {
              group.commit();
            }
          });
          return recorded;
        },
      };
    },
    // trash_restore 의 target: image — 화면 「복원」과 같은 함수(씬마다 되돌리기 1항목, 이름표도 화면과 같음). 한 씬만 되살린 호출이면 그 항목을 알림 단추에
    async bringBackImages(session, scene, files) {
      const s = session as unknown as Session;
      const sc = scene as unknown as GenericScene;
      lastEntry = undefined;
      let before: number | undefined;
      let known = true;
      try {
        before = topUndoEntryId(service, s);
      } catch {
        known = false;
      }
      // 첫 await 전에 서비스 호출이 시작된다(기록 함수의 몸이 바로 restoreImages 를 부름). 기록은 그 함수가 한다
      const out = await bringBackImagesForAgent(s, sc, files, { service });
      if (out.restored.length > 0) {
        try {
          const id = known ? newTopUndoEntryId(service, s, before, UNDO_TEXT.imageTrashRestore(out.restored.length, sc.name)) : undefined;
          lastEntry = id !== undefined ? { session: s, id } : undefined;
        } catch {
          lastEntry = undefined;
        }
      }
      return out;
    },
    // image_derive copy — 화면 「복제」·「다른 씬으로 복사」와 같은 기록 함수(앱 쪽 파일). 기록은 그 함수가 하고 이름표만 「에이전트: 」 머리로 넘긴다
    async makeImageCopies(session, source, target, names, kind) {
      const s = session as unknown as Session;
      const dst = target as unknown as GenericScene;
      lastEntry = undefined;
      let before: number | undefined;
      let known = true;
      try {
        before = topUndoEntryId(service, s);
      } catch {
        known = false;
      }
      // 첫 await 전에 서비스 호출이 시작된다(기록 함수의 몸이 바로 파일 복사를 부름)
      const out = await imageCopiesForAgent(s, source as unknown as GenericScene, dst, names, kind, {
        service,
        copyLabel: (count, sceneName) => UNDO_TEXT.agentImageCopy(kind, count, sceneName),
      });
      if (out.created.length > 0) {
        try {
          const label = UNDO_TEXT.agentImageCopy(kind, out.created.length, dst.name);
          const id = known ? newTopUndoEntryId(service, s, before, label) : undefined;
          lastEntry = id !== undefined ? { session: s, id } : undefined;
        } catch {
          lastEntry = undefined;
        }
      }
      return out;
    },
    // image_derive new_variant — 읽기·저장은 프로젝트 값을 바꾸지 않는다(새 첨부 파일만). 등록은 동기 한 번(recordScenesCreated — 1항목)
    variantRead: (session, source, imageName, workflow, layout) =>
      readVariantForAgent(session as unknown as Session, source as unknown as GenericScene, imageName, workflow, layout),
    variantReadImage: (base64, workflow) => readVariantImageForAgent(base64, workflow),
    variantStore: (session, draft, mask) => storeVariantForAgent(session as unknown as Session, draft, mask),
    variantAssign(session, items, label) {
      const s = session as unknown as Session;
      return marked(s, label, () => assignVariantsForAgent(s, items, label, { service }));
    },
    async setSceneBookmark(session, value) {
      const s = session as unknown as Session;
      lastEntry = undefined;
      let before: number | undefined;
      let known = true;
      try {
        before = topUndoEntryId(service, s);
      } catch {
        known = false;
      }
      // 첫 await 전에 저장이 시작된다(setSceneBookmarkRecorded 의 service.run 이 apply 를 바로 부름). 기록은 저장이 끝난 뒤 그 함수가 한다
      const label = await setSceneBookmarkForAgent(s, value, { service, ...structureOpt });
      if (label === undefined) return { changed: false, label: null };
      try {
        const id = known ? newTopUndoEntryId(service, s, before, label) : undefined;
        if (id !== undefined) lastEntry = { session: s, id };
      } catch {
        lastEntry = undefined;
      }
      return { changed: true, label };
    },
    countBatchInsert: (scenes, opts) => countBatchInsert(scenes as unknown as GenericScene[], opts),
    batchInsertSummary: (counts, target, position, mode) => batchInsertSummary(counts, target, position, mode),
    insertTargetKind: (scene) => insertTargetKind(scene as unknown as GenericScene),
    undoLabels: {
      sceneEdit: (names) => UNDO_TEXT.agentSceneEdit(names),
      presetEdit: (owner) => UNDO_TEXT.agentPresetEdit(owner),
      batchInsert: (count) => UNDO_TEXT.agentBatchInsert(count),
      comboEdit: (name) => UNDO_TEXT.agentComboEdit(name),
      sceneWrite: (names) => UNDO_TEXT.agentSceneWrite(names),
      characterPresetWrite: (names) => UNDO_TEXT.agentCharacterPresetWrite(names),
      characterPresetFromGlobal: (names) => UNDO_TEXT.agentCharacterPresetFromGlobal(names),
      stylePresetFromGlobal: (names) => UNDO_TEXT.agentStylePresetFromGlobal(names),
      imageAttach: (preset, count, editCount = 0, vibeCount = 0, vibeEditCount = 0, removeCount = 0, vibeRemoveCount = 0, clearRepresentative = false) => {
        // 대표 이미지 비우기(붙이는 것이 있으면 부르는 쪽이 false 를 줌) — 빼기와 같은 자리, 빼기와 함께면 빼기 이름표에 「대표 이미지」를 섞음
        if (clearRepresentative && preset !== null) {
          if (removeCount + vibeRemoveCount === 0) return UNDO_TEXT.agentRepresentativeClear(preset);
          const parts = ['대표 이미지'].concat(removeCount > 0 ? ['레퍼런스'] : [], vibeRemoveCount > 0 ? ['바이브'] : []);
          return UNDO_TEXT.agentImageRemovePreset(parts.join('·'), preset);
        }
        // 빼기(붙이는 것이 있으면 부르는 쪽이 0 을 줌) — 고치기와 함께여도 빼기 이름표
        if (removeCount + vibeRemoveCount > 0) {
          const what = vibeRemoveCount === 0 ? '레퍼런스' : removeCount === 0 ? '바이브' : '레퍼런스·바이브';
          return preset !== null ? UNDO_TEXT.agentImageRemovePreset(what, preset) : UNDO_TEXT.agentImageRemove(what, removeCount + vibeRemoveCount);
        }
        // 고치기만(붙이는 것이 있으면 부르는 쪽이 고친 수를 0 으로 줌) — 레퍼런스만·바이브만·둘 다
        if (editCount + vibeEditCount > 0) {
          if (preset !== null) {
            if (vibeEditCount === 0) return UNDO_TEXT.agentReferenceEditPreset(preset);
            return editCount === 0 ? UNDO_TEXT.agentVibeEditPreset(preset) : UNDO_TEXT.agentImageEditPreset(preset);
          }
          if (vibeEditCount === 0) return UNDO_TEXT.agentReferenceEdit(editCount);
          return editCount === 0 ? UNDO_TEXT.agentVibeEdit(vibeEditCount) : UNDO_TEXT.agentImageValueEdit(editCount + vibeEditCount);
        }
        if (preset !== null) return UNDO_TEXT.agentImageAttachPreset(preset);
        if (vibeCount === 0) return UNDO_TEXT.agentReferenceAdd(count);
        return count === 0 ? UNDO_TEXT.agentVibeAdd(vibeCount) : UNDO_TEXT.agentImageAddShared(count, vibeCount);
      },
      // 실제로 바뀐 연산이 하나면 그 연산의 이름표, 둘 이상이면 「… N건」(A4 파트 5 다듬기 — 문구는 UNDO_TEXT 한 곳)
      sceneArrange: (kindWord, changed) => {
        const one = changed.length === 1 ? changed[0] : undefined;
        if (!one) return UNDO_TEXT.agentSceneArrange(kindWord, changed.length);
        if (one.op === 'add') return UNDO_TEXT.agentSceneAdd(one.name);
        if (one.op === 'duplicate') return UNDO_TEXT.agentSceneDuplicate(one.name, one.newName);
        if (one.op === 'move') return UNDO_TEXT.agentSceneMove(one.name);
        if (one.op === 'order') return UNDO_TEXT.agentSceneOrder(kindWord);
        if (one.op === 'add_from') {
          return one.fromTemplate ? UNDO_TEXT.agentSceneTemplateImport(one.project, one.count) : UNDO_TEXT.agentSceneImport(one.project, one.count);
        }
        if (one.op === 'seed_group') return UNDO_TEXT.agentSeedGroupSet(one.count);
        if (one.op === 'seed_ungroup') return UNDO_TEXT.agentSeedGroupRemove(one.count);
        if (one.op === 'seed_set' || one.op === 'seed_clear') return UNDO_TEXT.agentSeedGroupSeed(one.label);
        return UNDO_TEXT.agentSceneSort(kindWord);
      },
      sceneRename: (from, to) => UNDO_TEXT.agentSceneRename(from, to),
      sceneRenameMany: (count) => UNDO_TEXT.agentSceneRenameMany(count),
      presetArrange: (title, changed) => {
        const one = changed.length === 1 ? changed[0] : undefined;
        if (!one) return UNDO_TEXT.agentPresetArrange(title, changed.length);
        if (one.op === 'add') return UNDO_TEXT.agentPresetAdd(one.name);
        if (one.op === 'duplicate') return UNDO_TEXT.agentPresetDuplicate(one.name, one.newName);
        if (one.op === 'rename') return UNDO_TEXT.agentPresetRename(one.name, one.newName);
        if (one.op === 'order') return UNDO_TEXT.agentPresetOrder(title);
        return UNDO_TEXT.agentPresetSelect(one.name);
      },
      pieceEdit: (changed) => {
        // to_global 만 있는 호출(다른 op 와 섞이지 않음 — 전역 스택 1항목) = 화면 「로컬 → 전역 복사」 이름표에 머리 「에이전트: 」(여럿이면 이름·방식을 이어서)
        if (changed.length > 0 && changed.every((c) => c.op === 'to_global')) {
          const list = changed as readonly { group: string; how: string }[];
          const hows = Array.from(new Set(list.map((c) => c.how)));
          return `에이전트: ${UNDO_TEXT.pieceGroupToGlobal(list.map((c) => c.group).join(', '), hows.join('·'))}`;
        }
        const one = changed.length === 1 ? changed[0] : undefined;
        if (!one) return UNDO_TEXT.agentPieceEdit(changed.length);
        if (one.op === 'import_global') return `에이전트: ${UNDO_TEXT.pieceGroupFromGlobal(one.group, one.how)}`;
        if (one.op === 'to_global') return `에이전트: ${UNDO_TEXT.pieceGroupToGlobal(one.group, one.how)}`;
        if (one.op === 'add_group') return UNDO_TEXT.agentPieceGroupAdd(one.group);
        if (one.op === 'order') return UNDO_TEXT.agentPieceOrder(one.group);
        const ref = `<${one.group}.${one.name}>`;
        if (one.op === 'add_piece') return UNDO_TEXT.agentPieceAdd(ref);
        return one.textChanged ? UNDO_TEXT.agentPieceText(ref) : UNDO_TEXT.agentPieceMulti(ref);
      },
      promptReplace: (query, replacement, count) => UNDO_TEXT.agentPromptReplace(query, replacement, count),
      sceneBin: (names) => UNDO_TEXT.agentSceneBinned(names),
      sceneBringBack: (names) => UNDO_TEXT.agentSceneBroughtBack(names),
      projectBin: (names, allSceneTemplates) => UNDO_TEXT.agentProjectBinned(names, allSceneTemplates),
      projectBringBack: (names) => UNDO_TEXT.agentProjectBroughtBack(names),
      // 화면 조각 삭제의 이름표에 머리 「에이전트: 」(조각 하나·그룹 통째 — 항목 하나 = 되돌리기 1항목)
      pieceBin: (group, piece) => `에이전트: ${piece === undefined ? UNDO_TEXT.pieceGroupRemove(group) : UNDO_TEXT.pieceRemove(group, piece)}`,
      // 화면 사전 세팅·캐릭터 프리셋 삭제의 이름표에 머리 「에이전트: 」(한 호출 = 되돌리기 1항목)
      presetBin: (names) => `에이전트: ${UNDO_TEXT.presetRemove(names)}`,
      characterPresetBin: (names) => `에이전트: ${UNDO_TEXT.characterPresetRemove(names)}`,
      imageMark: (sceneNames) => UNDO_TEXT.agentImageMark(sceneNames),
      imageBin: (count, sceneNames) => UNDO_TEXT.agentImageBinned(count, sceneNames),
      imageBringBack: (count, sceneNames) => UNDO_TEXT.agentImageBroughtBack(count, sceneNames),
      // 복제·복사는 화면과 같은 기록 함수가 화면과 같은 이름표로 쌓는다 — 그 이름표로 알림의 되돌리기 단추를 잇는다
      imageCopy: (kind, count, targetScene) => UNDO_TEXT.agentImageCopy(kind, count, targetScene),
      variantCreate: (names) => UNDO_TEXT.agentVariantSceneCreate(names),
      variantAttach: (names) => UNDO_TEXT.agentVariantImageAttach(names),
    },
    isWindowHidden: () => typeof document !== 'undefined' && document.hidden === true,
    flushHiddenWindow: () => sessionService.flushAllNow(),
    recordApplied(rec) {
      const entry = lastEntry;
      lastEntry = undefined;
      const globalEntry = lastGlobalEntry;
      lastGlobalEntry = undefined;
      // 전역 스택에 쌓은 호출(piece_edit 의 to_global) — 알림의 되돌리기 단추가 전역 항목을 보게 작업 공간 범위 기록으로(프로젝트 칸은 이 프로젝트)
      if (globalEntry !== undefined) {
        try {
          workspaceActivity({
            tool: rec.tool,
            label: rec.label,
            changedCount: rec.changedCount,
            targets: rec.targets,
            project: rec.project,
            undoEntryId: globalEntry,
          });
        } catch {
          /* 기록·알림 실패는 도구 결과와 무관 */
        }
        return;
      }
      // linkUndo false(한 호출이 되돌리기 항목을 여럿 쌓음 — scene_rename 이 둘 이상)면 단추 없는 알림
      const undoEntryId =
        rec.linkUndo !== false && entry && entry.session === (rec.session as unknown) ? entry.id : undefined;
      try {
        activity({
          session: rec.session,
          project: rec.project,
          tool: rec.tool,
          label: rec.label,
          changedCount: rec.changedCount,
          targets: rec.targets,
          ...(undoEntryId !== undefined ? { undoEntryId } : {}),
          // 예약 넣기·빼기(queue_edit)는 되돌리기가 없어 알림 문구를 그대로 넘긴다
          ...(typeof rec.notice === 'string' ? { notice: rec.notice } : {}),
        });
      } catch {
        /* 기록·알림 실패는 도구 결과와 무관 */
      }
    },
    recordWorkspaceApplied(rec) {
      try {
        workspaceActivity({
          tool: rec.tool,
          label: rec.label,
          ...(typeof rec.changedCount === 'number' ? { changedCount: rec.changedCount } : {}),
          ...(rec.targets ? { targets: rec.targets } : {}),
          ...(typeof rec.project === 'string' ? { project: rec.project } : {}),
          ...(typeof rec.undoEntryId === 'number' ? { undoEntryId: rec.undoEntryId } : {}),
          ...(typeof rec.createdProject === 'string' ? { createdProject: rec.createdProject } : {}),
          ...(rec.createdBatch ? { createdBatch: rec.createdBatch } : {}),
        });
      } catch {
        /* 기록·알림 실패는 도구 결과와 무관 */
      }
    },
    projectBusyByName: (name) => resourceBusyOf(name),
    projectTemplatesFor: (folder) => agentProjectTemplatesFor(folder),
    createProject: (req, signal) => createProjectForAgent(req, signal),
    duplicateProjectShallow: (req, signal) => duplicateProjectForAgent(req, signal),
    inspectDeepCopy: (source, signal) => inspectDeepCopyForAgent(source, signal),
    duplicateProjectDeep: (req, signal) => startDeepDuplicateForAgent(req, signal),
    projectFolderSidecar: () => projectFolderSidecarForAgent(),
    applyProjectFolder: (req, signal) => applyProjectFolderForAgent(req, signal),
    folderHasTemplate: (folder) => folderTemplateAssignedForAgent(folder),
    projectBatchAxes: (folder) => projectBatchAxesForAgent(folder),
    batchCreateProjects: (req, signal) => batchCreateProjectsForAgent(req, signal),
    makeSceneTemplate: (req, signal) => makeSceneTemplateForAgent(req, signal),
    sceneImportScenes: (project, type, current) => loadSceneImportForAgent(project, type, current),
    projectStorageLayout: () => projectStorageLayoutForAgent(),
    legacyProjectBinned: (name) => legacyProjectBinnedForAgent(name),
    projectNameInvalid: (name) => projectNameInvalidForAgent(name),
    binProjects: (req, signal) => binProjectsForAgent(req, signal),
    bringBackProjects: (req, signal) => bringBackProjectsForAgent(req, signal),
  };
}
