// AI 에이전트 A0 — 읽기 도구에 실제 앱 상태를 잇는 곳(부팅 때 bootstrap 이 startAgentRuntime 를 한 번 부른다).
//
// 넣는 것은 부작용 없는 조회뿐: appState.curSession(지금 창에 열린 프로젝트 — 열지 않은 프로젝트를 열지 않는다),
// gameService.getOutputs(이미 만든 목록을 읽기만 — refreshList 를 부르지 않는다), taskQueueService 의 통계 조회,
// backend.getConfig(설정 읽기)·searchTags·lookupTag, workFlowService.getDef(정의 표 읽기).
// 쓰기·저장·삭제·세션 열기 계열은 여기서 직접 부르지 않는다(프로젝트 전환은 폴더 밖 models/agentProjectOpenApp.ts 의 함수 하나로만. agentGuard.test.ts 의 소스 검사가 이 폴더 전체를 본다 — 이 파일은 「실제 앱에 잇는 파일」이라 불러오는 모듈 목록도 고정).
//
// A2 파트 2 에서 더한 조회(모두 읽기만 — 근거는 각 함수의 본문):
//   Session.getCommonSetup(프리셋 목록에서 찾기·공용 값 Map 읽기·getDef), PromptService 의 combinationCount·
//   enumerateCombinations(순수)·findMissingPieces(라이브러리 읽기)·lowerPromptNode·expandPieces(새 글을 만들 뿐),
//   globalPieceService.library(이미 메모리에 있는 Map — load·save 를 부르지 않는다),
//   workFlowService.createPrompts·createCharacterPrompts(씬 편집 창 미리보기와 같은 함수),
//   buildSDImageGenJob(새 잡 객체를 만들 뿐 — 이미지생성 핸들러를 쓰는 작업 종류만).
// A4 파트 3: taskQueueService.statsTasksFromScene(씬 카드 예약 배지와 같은 조회 — 씬 통계 표를 읽기만)으로 씬 하나의 남은 예약.
// 덩어리 1 파트 1-3: trashService.getDeletedScenes(화면 씬 휴지통 목록과 같은 조회 — 메모리에 읽어 둔 trash.json 기록을 읽기만)로 씬 휴지통.
// 묶음 3: 작업 공간 스냅숏·다른 창 잠금 조회(project_list) — 서비스를 만지는 일은 이 폴더 밖(models/agentProjectListApp.ts)에만 있다.
// 묶음 3: 이 창의 프로젝트 바꾸기(project_open) — 함수 이름만 들인다(실제 전환은 models/agentProjectOpenApp.ts).
// 묶음 3 파트 3-6: 긴 작업 등록부의 창(job_status·job_cancel — models/agentJobsApp.ts 의 agentJobsPort, 메모리 기록 읽기·중단 표시만).
// 묶음 4: 생성 예약 창(queue_edit·읽기의 에이전트 몫·비용·계정 칸 — models/agentQueueApp.ts 의 agentQueuePort). 큐를 만지는 일은 그 파일에만.
// 시작 도구 묶음: 생성 큐 시작·멈춤 창(queue_run — models/agentQueueRunApp.ts 의 agentQueueRunPort). 큐의 에이전트 시작·정지는 그 파일에만.
// 조각 그룹 복사(piece_edit 의 import_global·to_global): 전역 조각 파일을 읽지 못한 상태인가의 조회(models/agentPieceGlobalApp.ts — 읽기만).
// 조각 휴지통(2026-12-08): 목록·복원 계획 읽기(models/agentPieceTrashApp.ts — 메모리 값만).
// 사전 세팅·캐릭터 프리셋 휴지통(2026-12-12): 목록·복원 때 겹칠 이름 읽기(models/agentPresetTrashApp.ts — 메모리 값만).
// 묶음 5 파트 1: 생성 이미지 보기(models/agentImageViewApp.ts — 폴더 경로·이미지 북마크·순위 읽기, 원본 직접 읽기 + 캔버스 축소, 파일·캐시 쓰기 없음).
// 묶음 5 파트 2: 이미지 휴지통 목록(models/agentImageTrashApp.ts — 화면 휴지통 탭과 같은 getTrashImages, 읽기만).

import { backend, gameService, globalPieceService, isMobile, promptService, taskQueueService, trashService, workFlowService } from '..';
import { appState } from '../AppService';
import { MODEL_VERSION_LABELS } from '../imageDetailInfo';
import {
  combinationCount,
  enumerateCombinations,
  expandPieces,
  lowerPromptNode,
} from '../PromptService';
import type { GenericScene, PromptNode, Session } from '../types';
import { buildSDImageGenJob, SDImageGenDef } from '../workflows/SDWorkFlow';
import { isV5ModelVersion } from '../../backends/genVendors/naiModelCapabilities';
import type { ModelVersion } from '../../backends/imageGen';
import { startAgentBridge } from './agentBridge';
import { agentWriteOps } from './agentWriteRuntime';
import { requestAgentConfirm } from '../agentConfirmApp';
import { projectOpenInOtherWindow, readAgentProjectList } from '../agentProjectListApp';
import { openProjectForAgent } from '../agentProjectOpenApp';
import { readProjectBinForAgent } from '../agentProjectTrashApp';
import { agentJobsPort } from '../agentJobsApp';
import { sceneBookmarkForAgent, sceneSeedGroupsForAgent } from '../agentSceneMarkApp';
import { agentQueuePort } from '../agentQueueApp';
import { agentQueueRunPort } from '../agentQueueRunApp';
import { globalPiecesUnreadableForAgent } from '../agentPieceGlobalApp';
import { pieceBinForAgent, pieceBinPlanForAgent } from '../agentPieceTrashApp';
import { presetBinForAgent, presetBinPlanForAgent } from '../agentPresetTrashApp';
import { agentImageViewPort } from '../agentImageViewApp';
import { readImageBinForAgent } from '../agentImageTrashApp';
import type { AgentReadDeps, AgentSessionView, AgentWorkflowDefView } from './agentReadTools';

/** 실제 앱 상태를 보는 deps(테스트가 이 배선을 그대로 확인할 수 있게 내보낸다 — 부를 때마다 새 객체, 상태 없음). */
export function agentRuntimeDeps(): AgentReadDeps {
  return {
    getSession: () => appState.curSession as unknown as AgentSessionView | undefined,
    getOutputs: (session, scene) => gameService.getOutputs(session as any, scene as any) ?? [],
    queue: () => {
      const stats = taskQueueService.statsAllTasks();
      const snap = taskQueueService.projectQueueSnapshot();
      return {
        running: taskQueueService.isRunning(),
        done: stats.done,
        total: stats.total,
        projectRemains: snap.remains,
        runningProject: snap.running,
      };
    },
    // A4 파트 3 — 씬 하나의 남은 예약(씬 카드 예약 배지와 같은 조회, 읽기만)
    sceneQueueRemain: (session, scene) => {
      const st = taskQueueService.statsTasksFromScene(session as any, scene as any);
      return Math.max(0, (st?.total ?? 0) - (st?.done ?? 0));
    },
    // 덩어리 1 파트 1-3 — 씬 휴지통 기록(화면의 씬 휴지통 목록과 같은 조회 — 메모리의 trash.json 기록 읽기만, 폴더를 훑지 않음)
    sceneBin: (session) => trashService.getDeletedScenes(session.name),
    // 묶음 3 — 작업 공간 스냅숏(메모리 값만 — 목록 재스캔·프로젝트 로드·저장 없음)과 다른 창 잠금 조회(읽기만)
    projectList: readAgentProjectList,
    readProjectScope: async () => (await backend.agentSettings())?.projectScope,
    dataRoot: () => backend.getDataRoot(),
    projectOpenElsewhere: projectOpenInOtherWindow,
    // 휴지통이 있는 삭제 1단계 — 프로젝트 휴지통 기록(사람의 프로젝트 휴지통 화면과 같은 조회, 읽기만). 폴더 밖 models/agentProjectTrashApp.ts
    projectBin: readProjectBinForAgent,
    // 조각 휴지통(2026-12-08 — piece_list 의 trash·trash_restore 의 target: piece) — 화면 조각 휴지통과 같은 목록·복원 계획(읽기만).
    // 폴더 밖 models/agentPieceTrashApp.ts
    pieceBin: (session) => pieceBinForAgent(session as unknown as Session),
    pieceBinPlan: (session, ids) => pieceBinPlanForAgent(session as unknown as Session, ids),
    // 사전 세팅·캐릭터 프리셋 휴지통(2026-12-12) — 폴더 밖 models/agentPresetTrashApp.ts(메모리 값만 읽음)
    presetBin: (session) => presetBinForAgent(session as unknown as Session),
    presetBinPlan: (session, ids) => presetBinPlanForAgent(session as unknown as Session, ids),
    // 묶음 3 — 이 창의 프로젝트 바꾸기(project_open). 대입·잠금·「사람이 일하는 중」 판정은 이 폴더 밖(models/agentProjectOpenApp.ts)에만 있다.
    openProject: openProjectForAgent,
    // 빈 곳 메우기 1차 — 시드 그룹(화면 메뉴와 같은 listSceneSeedGroups)·씬 북마크(전역 bookmarks.json) 읽기. 폴더 밖 models/agentSceneMarkApp.ts
    sceneSeedGroups: (session, type) => sceneSeedGroupsForAgent(session as unknown as Session, type),
    sceneBookmark: (session) => sceneBookmarkForAgent(session as unknown as Session),
    modelVersion: async () => {
      const config = await backend.getConfig();
      const v = (config as any)?.modelVersion;
      return typeof v === 'string' ? v : undefined;
    },
    modelLabel: (v) => MODEL_VERSION_LABELS[v],
    isV5Model: (v) => isV5ModelVersion(v as ModelVersion | undefined),
    workflowTitle: (type) => {
      try {
        return workFlowService.getDef(type)?.title;
      } catch {
        return undefined;
      }
    },
    searchTags: async (word, category) => {
      const res = await backend.searchTags(word, category);
      return Array.isArray(res) ? res : [];
    },
    lookupTag: (word) => backend.lookupTag(word),
    workflowDef: (type) => {
      try {
        return workFlowService.getDef(type) as unknown as AgentWorkflowDefView | undefined;
      } catch {
        return undefined;
      }
    },
    commonSetup: (session, flow) => {
      const [type, preset, shared] = (session as unknown as Session).getCommonSetup(flow);
      return { type, preset, shared };
    },
    combinationCount: (scene) => combinationCount(scene as any),
    enumerateCombinations: (scene, limit) => enumerateCombinations(scene as any, limit),
    findMissingPieces: (session, scene) => promptService.findMissingPieces(session as any, scene as any),
    globalPieceLibrary: () => globalPieceService.library,
    // piece_edit 의 import_global·to_global — 전역 조각 파일을 읽지 못한 상태인가(조회만). 폴더 밖 models/agentPieceGlobalApp.ts
    globalPieceLoadFailed: () => globalPiecesUnreadableForAgent(),
    createPrompts: (type, session, scene, preset, shared) =>
      workFlowService.createPrompts(type, session as any, scene as any, preset, shared),
    createCharacterPrompts: (type, session, scene, preset, shared) =>
      workFlowService.createCharacterPrompts(type, session as any, scene as any, preset, shared),
    lowerPromptNode: (node) => lowerPromptNode(node as PromptNode),
    expandPieces: (text, session, scene) => expandPieces(text, session as any, scene as any),
    buildImageGenJob: (type, scene, prompt, characterPrompts, preset, shared) => {
      // 이미지생성 핸들러(SDImageGenHandler — 일반·이지 모드)를 쓰는 작업 종류만 그 잡 조립 규칙이 실제 전송 규칙이다.
      if (workFlowService.getDef(type)?.handler !== SDImageGenDef.handler) return undefined;
      const job = buildSDImageGenJob(
        scene as any,
        prompt as PromptNode,
        characterPrompts as PromptNode[],
        preset,
        shared,
      );
      return { uc: job.uc, characterPrompts: job.characterPrompts };
    },
    // A2 파트 4 — 쓰기 도구의 실행기. 실제 앱을 고치는 호출은 agentWriteRuntime.ts 에만 있다(소스 검사의 예외 표).
    // 접속점에 쓰기 종류가 열리기 전(A3)까지는 이 실행기를 부르는 길이 없다.
    writer: agentWriteOps(),
    // A3 파트 5 — 확인 모드의 확인 실행기(SDStudio 창의 확인 창). 확인 창을 띄우는 일은 이 폴더 밖(models/agentConfirmApp.ts)에만 있다.
    confirm: requestAgentConfirm,
    // 묶음 3 파트 3-6 — 긴 작업 등록부(기록 읽기·기다리기·중단 표시 — 메모리만). 등록부의 상태는 이 폴더 밖(models/agentJobsApp.ts)에만 있다.
    jobs: agentJobsPort,
    // 묶음 4 — 생성 예약 창(넣기·자기 몫 빼기·조회·비용 추정·마지막 계정 값). 큐를 만지는 일은 이 폴더 밖(models/agentQueueApp.ts)에만 있다.
    queueOps: agentQueuePort,
    // 시작 도구 묶음 — 생성 큐 시작·멈춤 창(queue_run·읽기의 agentRun 칸). 큐·계정·순환 생성을 만지는 일은 이 폴더 밖(models/agentQueueRunApp.ts)에만 있다.
    queueRunOps: agentQueueRunPort,
    // 묶음 5 파트 1 — 생성 이미지 보기 창(image_view·scene_read 의 images). 원본 읽기·디코드·캔버스는 이 폴더 밖(models/agentImageViewApp.ts)에만 있다.
    imageView: agentImageViewPort,
    // 묶음 5 파트 2 — 그 씬의 이미지 휴지통(scene_read 의 trash + names·trash_restore 의 target: image). 휴지통 서비스는 이 폴더 밖(models/agentImageTrashApp.ts)에만.
    imageBin: (session, scene) => readImageBinForAgent(session as unknown as Session, scene as unknown as GenericScene),
  };
}

/** 스위치가 있을 때만 다리를 건다(없으면 상태 조회 한 번으로 끝 — Android 는 그것도 안 함). */
export function startAgentRuntime(): Promise<boolean> {
  return startAgentBridge({ backend, isMobile, getDeps: agentRuntimeDeps });
}
