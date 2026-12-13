// 앱 안 대화 — 생성 진행 카드(agentChat/runCard)에 실제 큐를 붙이는 자리. 앱이 뜰 때 한 번 부른다(bootstrap).
// 읽는 것: 큐의 에이전트 실행 상태(agentRunState)·전체 진행(statsAllTasks — 하단 진행 바와 같은 수)·남은 장·맨 앞 작업의 씬과 프로젝트.
// 하는 것: 사람이 카드의 「정지」를 누르면 하단 정지 버튼과 같은 stop(). 큐의 다른 것은 건드리지 않는다.
import { isMobile, taskQueueService } from '.';
import { agentChatRunCard } from './agentChat/runCard';
import type { AgentChatRunPort, AgentChatRunSnapshot } from './agentChat/runCard';

const EVENTS = ['start', 'progress', 'stop', 'complete'] as const;

export function createAgentChatRunPort(queue: typeof taskQueueService): AgentChatRunPort {
  return {
    snapshot(): AgentChatRunSnapshot {
      const run = queue.agentRunState();
      const stats = queue.statsAllTasks();
      let scene: string | undefined;
      let project: string | undefined;
      if (run.running && run.byAgent && !queue.queue.isEmpty()) {
        const task = queue.queue.peek();
        const name = (task?.params as { scene?: { name?: unknown } } | undefined)?.scene?.name;
        if (typeof name === 'string' && name) scene = name;
        project = task?.projectKey ?? task?.params?.session?.name;
      }
      return {
        running: run.running,
        byAgent: run.byAgent,
        done: stats.done,
        total: stats.total,
        used: run.used,
        limit: run.limit,
        scene,
        project,
      };
    },
    remaining: () => queue.pendingImageCount(),
    stop: () => queue.stop(),
    subscribe(fn) {
      for (const name of EVENTS) queue.addEventListener(name, fn);
      return () => {
        for (const name of EVENTS) queue.removeEventListener(name, fn);
      };
    },
  };
}

export function installAgentChatRunCard(): void {
  // 앱 안 대화는 PC 에만 있다 — 모바일에서는 큐에 아무것도 걸지 않는다
  if (isMobile) return;
  agentChatRunCard.attach(createAgentChatRunPort(taskQueueService));
}
