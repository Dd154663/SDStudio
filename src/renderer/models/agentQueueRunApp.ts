// 시작 도구 묶음(2026-12-06) — 에이전트 도구 queue_run 이 큐·계정·순환 생성을 만지는 유일한 자리. 에이전트 폴더(agent/agentQueueRun.ts)는
// 이 파일의 agentQueueRunPort 를 deps.queueRunOps 로만 받는다(그 폴더는 서비스를 직접 부르지 않는다 — agentGuard 소스 검사).
//
// · 시작은 큐의 에이전트 시작(taskQueueService.startByAgent — 사람의 시작 길·시작 확인 창을 거치지 않고, agentConfirmed 를 건드리지 않음),
//   정지는 taskQueueService.stopByAgent(에이전트가 시작한 실행만). 사람만 쓰는 흐름(run·stop·하단 단추)은 건드리지 않는다.
// · 「Anlas 가 드는 예약」의 판정(사람이 승인하지 않은 에이전트 예약에만 거절 근거로 쓴다):
//   - 생성·I2I·인페인트 작업 = generationCostFactsOfTask → classifyGenerationCost().usesAnlas(크기·스텝 — 캐릭터 레퍼런스 제외).
//     사실을 얻지 못하거나 던지면 Anlas 로 본다(시작 확인 창의 UNKNOWN_COST 와 같은 원칙).
//   - 하단 시작 단추와 뜻을 맞추려고 그 작업의 핸들러 calculateCost(유료 세팅 목록 — 레퍼런스는 이미 세지 않음)가 비지 않은 것도 더한다.
//   - 사람이 넣었거나 승인한 예약은 막지 않는다. 같은 판정(사실을 못 얻은 작업은 세지 않음)으로 남은 장 수만 결과·알림에 싣는다.
// · Opus 구독 확인은 opusUsageService.refresh(true) 한 번(계정 조회 — 생성 요청이 아님). 범위가 anlas 가 아니고 미승인 에이전트 예약이 있을 때만.
// · 시작·정지 알림과 「최근 한 일」은 에이전트 활동 길(recordAgentActivity — 되돌리기가 없어 단추 없는 문구 그대로).
// · 이 파일은 agent/agentRuntime 을 불러오지 않는다(새 import 순환을 만들지 않게).

import { backend, cyclingSessionService, opusUsageService, taskQueueService } from '.';
import { appState } from './AppService';
import { recordAgentActivity } from './agentActivityApp';
import { classifyGenerationCost } from './generationCost';
import type { GenerationCostFacts } from './generationCost';
import { generationCostFactsOfTask } from './TaskHandlers';
import { remainingImageCount } from './queueWorkerPool';
import type { AgentRunOptions, AgentRunStartRefusal, AgentRunStopRefusal, CostItem, Task } from './TaskQueueService';
import type { AgentQueueRunPort, QueueRunAnlasBlock, QueueRunState } from './agent/agentQueueRun';

export const AGENT_QUEUE_RUN_TEXT = {
  unknownCost: '비용을 판정하지 못함',
  anlasCost: '크기·스텝 때문에 Anlas가 듦',
} as const;

/** 큐 서비스에서 이 창이 쓰는 부분(테스트는 가짜) */
export interface AgentQueueRunQueue {
  readonly isGenerationHost: boolean;
  queue: Iterable<Task | undefined>;
  handlers: readonly { calculateCost(task: Task): CostItem[] }[];
  isRunning(): boolean;
  pendingImageCount(): number;
  isAgentStartPending(): boolean;
  agentRunState(automationId?: number): QueueRunState;
  unconfirmedAgentTaskList(): Task[];
  startByAgent(opts: AgentRunOptions): { ok: true } | { ok: false; reason: AgentRunStartRefusal };
  stopByAgent(): { ok: true; remaining: number } | { ok: false; reason: AgentRunStopRefusal };
}

export interface AgentQueueRunDeps {
  queue(): AgentQueueRunQueue;
  /** 순환 생성 상태('idle' | 'running' | 'paused' | 'completed') */
  cyclingState(): string;
  /** 계정 조회 한 번(새로 읽음). 실패하면 undefined */
  refreshOpus(): Promise<{ opusSubscribed?: boolean } | undefined>;
  /** 예약 스냅숏이 없는 옛 작업에 쓸 지금 config 모델 */
  fallbackModelVersion(): Promise<unknown>;
  factsOf(task: Task, fallback?: unknown): GenerationCostFacts | undefined;
  record(rec: { label: string; notice: string }): void;
}

const isUnconfirmedAgent = (task: Task) => task.params.origin === 'agent' && !task.agentConfirmed;

function sceneNameOf(task: Task): string {
  const name = (task.params as { scene?: { name?: unknown } }).scene?.name;
  return typeof name === 'string' && name ? name : '(이름 없음)';
}

export function createAgentQueueRunPort(deps: AgentQueueRunDeps): AgentQueueRunPort {
  async function fallback(): Promise<unknown> {
    try {
      return await deps.fallbackModelVersion();
    } catch {
      return undefined;
    }
  }

  /** 작업 하나의 Anlas 사유 — 빈 배열 = Anlas 가 들지 않음. unknownIsAnlas = 사실을 못 얻으면 사유로(미승인 에이전트 예약만). */
  function anlasReasons(q: AgentQueueRunQueue, task: Task, model: unknown, unknownIsAnlas: boolean): string[] {
    const out: string[] = [];
    let facts: GenerationCostFacts | undefined;
    let threw = false;
    try {
      facts = deps.factsOf(task, model);
    } catch {
      threw = true;
    }
    if (!facts) {
      if (unknownIsAnlas || threw) out.push(AGENT_QUEUE_RUN_TEXT.unknownCost);
    } else if (classifyGenerationCost(facts).usesAnlas) {
      out.push(AGENT_QUEUE_RUN_TEXT.anlasCost);
    }
    let items: CostItem[] = [];
    try {
      items = q.handlers[task.cls]?.calculateCost(task) ?? [];
    } catch {
      items = [];
    }
    // 유료 목록의 글(「스탭 수 28개 초과」 등)이 있으면 그것을 사유로 — 겹치는 일반 사유는 뺀다
    if (items.length > 0) return items.map((c) => c.text).filter((t, i, all) => all.indexOf(t) === i);
    return out;
  }

  const port: AgentQueueRunPort = {
    isHost: () => deps.queue().isGenerationHost,
    isRunning: () => deps.queue().isRunning(),
    remainingTotal: () => deps.queue().pendingImageCount(),
    startConfirmPending: () => deps.queue().isAgentStartPending(),
    cyclingActive: () => {
      const s = deps.cyclingState();
      return s === 'running' || s === 'paused';
    },
    state: id => deps.queue().agentRunState(id),
    automationActive: async id => (await backend.agentSettings())?.automationId === id,
    hasUnconfirmedAgent: () => deps.queue().unconfirmedAgentTaskList().length > 0,
    async unconfirmedAnlas(projectFilter): Promise<QueueRunAnlasBlock[]> {
      const model = await fallback();
      const visible = projectFilter();
      let hidden = false;
      const q = deps.queue();
      const byScene: QueueRunAnlasBlock[] = [];
      for (const task of q.unconfirmedAgentTaskList()) {
        const reasons = anlasReasons(q, task, model, true);
        if (reasons.length === 0) continue;
        if (!visible(task.params.session?.name)) {
          hidden = true;
          continue;
        }
        const scene = sceneNameOf(task);
        const hit = byScene.find((b) => b.scene === scene);
        if (hit) hit.reasons = hit.reasons.concat(reasons.filter((r) => !hit.reasons.includes(r)));
        else byScene.push({ scene, reasons });
      }
      if (hidden) byScene.push({ scene: '(비공개)', reasons: ['Anlas 소비 여부 확인 필요'] });
      return byScene;
    },
    async opusSubscribed(): Promise<boolean | undefined> {
      let st: { opusSubscribed?: boolean } | undefined;
      try {
        st = await deps.refreshOpus();
      } catch {
        st = undefined;
      }
      if (!st || typeof st.opusSubscribed !== 'boolean') return undefined;
      return st.opusSubscribed;
    },
    async images() {
      const model = await fallback();
      const q = deps.queue();
      let total = 0;
      let agent = 0;
      let humanAnlas = 0;
      const jobIds = new Set<string>();
      for (const task of q.queue) {
        if (!task) continue;
        const left = remainingImageCount(task);
        if (left <= 0) continue;
        total += left;
        if (task.agentJobId) jobIds.add(task.agentJobId);
        if (task.params.origin === 'agent') agent += left;
        // 사람이 넣었거나 승인한 예약 — 막지 않고 Anlas 가 드는 장만 센다(사실을 못 얻은 작업은 세지 않음)
        if (!isUnconfirmedAgent(task) && anlasReasons(q, task, model, false).length > 0) humanAnlas += left;
      }
      return { total, agent, human: total - agent, humanAnlas, ...(jobIds.size ? { jobIds: [...jobIds] } : {}) };
    },
    start: (opts) => deps.queue().startByAgent(opts),
    stop: () => deps.queue().stopByAgent(),
    record: (rec) => {
      try {
        deps.record(rec);
      } catch {
        /* 기록·알림 실패는 도구 결과와 무관 */
      }
    },
  };
  return port;
}

/** 실제 앱의 생성 큐 창(부를 때마다 같은 함수 묶음 — 상태 없음). */
export const agentQueueRunPort: AgentQueueRunPort = createAgentQueueRunPort({
  queue: () => taskQueueService as unknown as AgentQueueRunQueue,
  cyclingState: () => cyclingSessionService.state,
  refreshOpus: () => opusUsageService.refresh(true),
  fallbackModelVersion: async () => (await backend.getConfig())?.modelVersion,
  factsOf: (task, fb) => generationCostFactsOfTask(task, fb),
  record: (rec) => {
    const session = appState.curSession;
    recordAgentActivity({
      session: session ?? {},
      project: session?.name ?? '',
      tool: 'queue_run',
      label: rec.label,
      changedCount: 0,
      targets: [],
      notice: rec.notice,
    });
  },
});
