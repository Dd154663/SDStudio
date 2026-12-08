/**
 * 사람이 생성을 시작할 때의 에이전트 예약 확인 창(2026-12-06 묶음 4).
 *
 * 생성 큐(TaskQueueService.runLocal)는 아직 확인하지 않은 에이전트 예약이 있으면 주입된 확인 함수에 묻는다.
 * 큐 모듈이 화면·비용 판정을 직접 알지 않게, 창을 띄우고 숫자를 내는 일은 여기서 한다(bootstrap 이 한 번 등록).
 *
 * 숫자는 generationCost.summarizeGenerationCost 하나로 낸다(에이전트 도구 결과와 같은 숫자). 씬 해상도는 실행 때
 * 다시 읽히는 살아 있는 값이므로 창을 띄우는 그 순간의 값으로 판정한다. 확인하지 않은 작업의 「남은 장」만 센다.
 *
 * 에이전트 예약은 PC 의 MCP 길에서만 생기므로 모바일에서는 이 창이 뜰 일이 없다(등록은 양쪽 같음).
 */
import { appState } from './AppService';
import { backend, taskQueueService } from '.';
import { generationCostFactsOfTask } from './TaskHandlers';
import {
  GenerationCostClassification,
  GenerationCostFacts,
  GenerationCostItem,
  GenerationCostSummary,
  summarizeGenerationCost,
} from './generationCost';
import type {
  AgentStartChoice,
  AgentStartConfirmHandler,
  AgentStartConfirmRequest,
  Task,
} from './TaskQueueService';
import { QUEUE_EMPTY_NOTICE } from '../componenets/TaskQueueControl';

export const AGENT_START_TEXT = {
  head: '에이전트가 넣은 예약이 함께 생성됩니다.',
  withLabel: '함께 생성',
  withoutLabel: '에이전트 예약은 빼고 생성',
} as const;

// 사실을 얻지 못한 작업(표에 없는 해상도 등 — 에이전트는 생성·I2I·인페인트만 넣으므로 드물다)은 Anlas 가 드는 것으로 센다.
// 모르는 것을 「무료」로 보이면 확인 창이 비용을 숨기게 되기 때문이다.
const UNKNOWN_COST: GenerationCostClassification = {
  costClass: 'anlas',
  referenceAnlasPerImage: 0,
  usesAnlas: true,
};

/** 확인하지 않은 에이전트 작업들의 비용 합계(남은 장 기준). factsOf 는 테스트에서 바꿔 끼운다. */
export function summarizeAgentStartTasks(
  request: AgentStartConfirmRequest,
  fallbackModelVersion: unknown,
  factsOf: (task: Task, fallback?: unknown) => GenerationCostFacts | undefined = generationCostFactsOfTask,
): GenerationCostSummary {
  const items: GenerationCostItem[] = request.tasks.map(({ task, remaining }) => {
    let facts: GenerationCostFacts | undefined;
    try {
      facts = factsOf(task as Task, fallbackModelVersion);
    } catch {
      facts = undefined;
    }
    return facts ? { facts, images: remaining } : { cost: UNKNOWN_COST, images: remaining };
  });
  return summarizeGenerationCost(items);
}

/** 확인 창의 글(사용자가 본 초안 — 숫자만 바뀐다). */
export function agentStartConfirmText(summary: GenerationCostSummary): string {
  const lines: string[] = [AGENT_START_TEXT.head];
  const detail =
    summary.anlasImages > 0
      ? `(무료 범위 ${summary.freeImages}장, Anlas 소모 ${summary.anlasImages}장)`
      : '(모두 무료 범위)';
  lines.push(`에이전트 예약 ${summary.images}장 ${detail}`);
  // 캐릭터 레퍼런스의 소모는 이 창에 적지 않는다(사용자 결정 2026-11-25·2026-12-06 — 상단 Anlas 배지의 「-n」으로만 알린다).
  return lines.join('\n');
}

export interface AgentStartConfirmDeps {
  pushDialogAsync: (dialog: any) => Promise<string | undefined>;
  pushMessage: (message: string) => void;
  /** 예약 스냅숏이 없는 옛 작업에 쓸 지금 config 모델. 실패하면 undefined(판정 쪽 기본 해석). */
  getFallbackModelVersion: () => Promise<unknown>;
  emptyNotice: string;
}

export function createAgentStartConfirmHandler(deps: AgentStartConfirmDeps): AgentStartConfirmHandler {
  return {
    async confirm(request): Promise<AgentStartChoice> {
      let fallback: unknown;
      try {
        fallback = await deps.getFallbackModelVersion();
      } catch {
        fallback = undefined;
      }
      const summary = summarizeAgentStartTasks(request, fallback);
      const value = await deps.pushDialogAsync({
        type: 'select',
        text: agentStartConfirmText(summary),
        items: [
          { text: AGENT_START_TEXT.withLabel, value: 'with' },
          { text: AGENT_START_TEXT.withoutLabel, value: 'without' },
        ],
      });
      // 내장 「취소」·창 닫기 = undefined → 취소
      return value === 'with' || value === 'without' ? value : 'cancel';
    },
    queueEmpty() {
      deps.pushMessage(deps.emptyNotice);
    },
  };
}

/** 앱이 뜰 때 한 번(bootstrap). */
export function installAgentStartConfirm(): void {
  taskQueueService.setAgentStartConfirm(
    createAgentStartConfirmHandler({
      pushDialogAsync: (dialog) => appState.pushDialogAsync(dialog),
      pushMessage: (message) => appState.pushMessage(message),
      getFallbackModelVersion: async () => (await backend.getConfig())?.modelVersion,
      emptyNotice: QUEUE_EMPTY_NOTICE,
    }),
  );
}
