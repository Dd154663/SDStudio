// AI 에이전트 A0 — 읽기 도구에 실제 앱 상태를 잇는 곳(부팅 때 bootstrap 이 startAgentRuntime 를 한 번 부른다).
//
// 넣는 것은 부작용 없는 조회뿐: appState.curSession(지금 창에 열린 프로젝트 — 열지 않은 프로젝트를 열지 않는다),
// gameService.getOutputs(이미 만든 목록을 읽기만 — refreshList 를 부르지 않는다), taskQueueService 의 통계 조회,
// backend.getConfig(설정 읽기)·searchTags·lookupTag, workFlowService.getDef(정의 표 읽기).
// 쓰기·저장·삭제·세션 열기 계열은 여기서도 부르지 않는다(agentReadTools.test.ts 의 소스 검사가 이 폴더 전체를 본다).

import { backend, gameService, isMobile, taskQueueService, workFlowService } from '..';
import { appState } from '../AppService';
import { MODEL_VERSION_LABELS } from '../imageDetailInfo';
import { isV5ModelVersion } from '../../backends/genVendors/naiModelCapabilities';
import type { ModelVersion } from '../../backends/imageGen';
import { startAgentBridge } from './agentBridge';
import type { AgentReadDeps, AgentSessionView } from './agentReadTools';

function realDeps(): AgentReadDeps {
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
  };
}

/** 스위치가 있을 때만 다리를 건다(없으면 상태 조회 한 번으로 끝 — Android 는 그것도 안 함). */
export function startAgentRuntime(): Promise<boolean> {
  return startAgentBridge({ backend, isMobile, getDeps: realDeps });
}
