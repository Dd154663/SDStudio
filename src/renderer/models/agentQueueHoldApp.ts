// 시작 도구 묶음 파트 4 — 300장 초과 에이전트 예약의 보류함(메모리 전용, 한 번에 한 건).
//
// · 맡기는 쪽: queue_edit(에이전트 폴더 agent/agentQueueEdit.ts)이 예약 창(models/agentQueueApp.ts 의 agentQueuePort.hold)을 거쳐서만.
//   보류는 입력 인자(씬 이름은 보류 때 풀어 둔 목록)와 보일 숫자만 쥔다 — 준비된 계획·씬 객체는 쥐지 않는다(낡으므로).
// · 같은 요청(준비 지문이 같음)은 같은 보류로(duplicate), 다른 요청은 busy(넣지도 보류하지도 않음).
// · 넣기·버리기는 화면(하단 작업 바의 「승인 대기」 — TaskQueueControl)에서만 부른다. 권한 모드는 다시 보지 않는다(사람의 「넣기」가 승인).
//   - 넣기: 그 순간 상태로 다시 준비해 queue_edit 과 같은 사슬로 넣고(agentQueueEdit.applyHeldQueueAdd — 사라진 씬만 빼고), 넣은 작업은
//     예약 직후 바로 「사람이 승인함」(taskQueueService.markAgentTasksConfirmed)으로 표시한다 — 300장 합계에 다시 세지 않고 사람 흐름으로 돈다.
//     열린 프로젝트가 보류 때와 다르면 넣지 않고 알리기만(보류는 남김).
//   - 버리기: 보류를 비우고 「최근 한 일」에 한 줄(알림 없음).
// · 앱을 끄면 사라진다(큐 자체가 메모리 전용).

import { observable, runInAction } from 'mobx';
import { taskQueueService } from '.';
import { appState } from './AppService';
import { agentRuntimeDeps } from './agent/agentRuntime';
import { agentActivityLog } from './agentActivity';
import type { AgentActivityRecord } from './agentActivity';
import { recordAgentActivity } from './agentActivityApp';
import { applyHeldQueueAdd } from './agent/agentQueueEdit';
import type { AgentQueueEstimator, AgentQueueHoldReply, AgentQueueHoldRequest, HeldQueueAddArgs } from './agent/agentQueueEdit';
import type { AgentReadDeps, AgentSceneView } from './agent/agentReadTools';

/** 화면·읽기 칸이 보는 보류(공통 계약 2-3) */
export interface AgentQueueHoldView {
  id: string;
  images: number;
  scenes: number;
  freeImages: number;
  anlasImages: number;
  project: string;
  createdAt: number;
}

interface HoldEntry {
  view: AgentQueueHoldView;
  fingerprint: string;
  args: HeldQueueAddArgs;
}

export const AGENT_QUEUE_HOLD_TEXT = {
  addLabel: '예약에 넣기',
  dropLabel: '버리기',
  badge: (images: number) => `승인 대기 ${images}장`,
  badgeAria: (images: number) => `에이전트 예약 승인 대기 ${images}장 — 눌러서 넣거나 버리기`,
  dialog: (v: AgentQueueHoldView) =>
    [
      `에이전트가 예약 ${v.images}장을 요청했습니다.`,
      `프로젝트 「${v.project}」, 씬 ${v.scenes}개`,
      // 숫자는 usesAnlas 기준(캐릭터 레퍼런스는 Anlas 소모로 세지 않는다)
      v.anlasImages > 0 ? `(무료 범위 ${v.freeImages}장, Anlas 소모 ${v.anlasImages}장)` : '(모두 무료 범위)',
    ].join('\n'),
  added: (images: number, notQueued: readonly string[]) =>
    `에이전트 예약 ${images}장을 넣었습니다.` + (notQueued.length > 0 ? ` 넣지 못한 씬 ${notQueued.length}개: ${notQueued.join(', ')}` : ''),
  addedLabel: (images: number) => `사용자가 승인한 에이전트 예약 ${images}장`,
  droppedLabel: (images: number) => `사용자가 버린 에이전트 예약 ${images}장`,
};

/** 보류함이 바깥에서 받는 것(테스트는 가짜) */
export interface AgentQueueHoldDeps {
  now(): number;
  /** 넣기에 쓸 에이전트 deps(실제 = agentRuntimeDeps — 예약 창·쓰기 실행기 포함) */
  readDeps(): AgentReadDeps;
  /** 그 씬에 지금 남은 에이전트 작업 id(예약 전후를 비교해 방금 넣은 작업을 찾는다) */
  agentTaskIdsOf(scene: AgentSceneView): string[];
  /** 사람이 승인한 에이전트 작업으로 표시(공통 계약 2-2 markAgentTasksConfirmed) */
  markConfirmed(ids: readonly string[]): number;
  /** 고르기 창(내장 취소·닫기 = undefined) */
  ask(text: string, items: { text: string; value: string }[]): Promise<string | undefined>;
  /** 알림 한 건(토스트) */
  notify(text: string): void;
  /** 「최근 한 일」 기록 + 알림(notice 문구 그대로) */
  record(rec: AgentActivityRecord): void;
  /** 「최근 한 일」 기록만(알림 없음) */
  log(rec: Pick<AgentActivityRecord, 'project' | 'tool' | 'label' | 'changedCount' | 'targets'>): void;
}

export interface AgentQueueHold {
  /** 지금 보류(MobX observable — 화면이 따라 바뀐다). 없으면 null. */
  current(): AgentQueueHoldView | null;
  /** 예약 창(agentQueuePort.hold)만 부른다 */
  hold(req: AgentQueueHoldRequest): AgentQueueHoldReply;
  /** 화면에서만: 창을 띄워 넣기·버리기·그대로 둠 */
  prompt(): Promise<void>;
  /** 화면에서만: 넣기 */
  add(): Promise<void>;
  /** 화면에서만: 버리기 */
  drop(): void;
}

export function createAgentQueueHold(deps: AgentQueueHoldDeps): AgentQueueHold {
  const box = observable.box<HoldEntry | null>(null, { deep: false });
  let seq = 0;
  let adding = false;
  let asking = false;

  /** 예약할 때마다 방금 넣은 작업을 바로 「사람이 승인함」으로 — 실행이 그 작업을 미승인 에이전트 예약으로 보지 않게 */
  function confirmingDeps(base: AgentReadDeps): AgentReadDeps {
    const port = base.queueOps;
    if (!port) return base;
    return {
      ...base,
      queueOps: {
        ...port,
        begin: async (opts) => {
          const est = await port.begin(opts);
          const wrapped: AgentQueueEstimator = {
            ...est,
            reserve: async (session, scene, presetName, count) => {
              const before = new Set(deps.agentTaskIdsOf(scene));
              const n = await est.reserve(session, scene, presetName, count);
              const fresh = deps.agentTaskIdsOf(scene).filter((id) => !before.has(id));
              if (fresh.length > 0) deps.markConfirmed(fresh);
              return n;
            },
          };
          return wrapped;
        },
      },
    };
  }

  const api: AgentQueueHold = {
    current: () => box.get()?.view ?? null,

    hold(req) {
      const cur = box.get();
      if (cur) {
        if (cur.fingerprint === req.fingerprint && cur.view.project === req.project) {
          return { status: 'duplicate', id: cur.view.id, createdAt: cur.view.createdAt };
        }
        return { status: 'busy' };
      }
      seq += 1;
      const createdAt = deps.now();
      const view: AgentQueueHoldView = {
        id: `hold-${createdAt}-${seq}`,
        images: req.images,
        scenes: req.scenes.length,
        freeImages: req.freeImages,
        anlasImages: req.anlasImages,
        project: req.project,
        createdAt,
      };
      const entry: HoldEntry = {
        view,
        fingerprint: req.fingerprint,
        args: {
          project: req.project,
          type: req.type,
          scenes: req.scenes.slice(),
          count: req.count,
          ...(req.preset !== undefined ? { preset: req.preset } : {}),
        },
      };
      runInAction(() => box.set(entry));
      return { status: 'held', id: view.id, createdAt };
    },

    async add() {
      const entry = box.get();
      if (!entry || adding) return;
      adding = true;
      try {
        const base = deps.readDeps();
        const session = base.getSession();
        if (!session || session.name !== entry.args.project) {
          deps.notify(`프로젝트 「${entry.args.project}」을(를) 연 뒤 다시 눌러 주세요.`);
          return;
        }
        const r = await applyHeldQueueAdd(confirmingDeps(base), entry.args);
        if (!r.ok) {
          // 보류는 남긴다 — 사람이 사정을 고친 뒤 다시 누를 수 있게
          deps.notify(r.reason);
          return;
        }
        if (box.get() === entry) runInAction(() => box.set(null));
        deps.record({
          session,
          project: entry.args.project,
          tool: 'queue_edit',
          label: AGENT_QUEUE_HOLD_TEXT.addedLabel(r.images),
          changedCount: r.scenes.length,
          targets: r.scenes,
          notice: AGENT_QUEUE_HOLD_TEXT.added(
            r.images,
            r.notQueued.map((n) => n.name),
          ),
        });
      } finally {
        adding = false;
      }
    },

    drop() {
      const entry = box.get();
      if (!entry || adding) return;
      runInAction(() => box.set(null));
      deps.log({
        project: entry.args.project,
        tool: 'queue_edit',
        label: AGENT_QUEUE_HOLD_TEXT.droppedLabel(entry.view.images),
        changedCount: 0,
        targets: [],
      });
    },

    async prompt() {
      const entry = box.get();
      if (!entry || asking || adding) return;
      asking = true;
      let value: string | undefined;
      try {
        value = await deps.ask(AGENT_QUEUE_HOLD_TEXT.dialog(entry.view), [
          { text: AGENT_QUEUE_HOLD_TEXT.addLabel, value: 'add' },
          { text: AGENT_QUEUE_HOLD_TEXT.dropLabel, value: 'drop' },
        ]);
      } finally {
        asking = false;
      }
      // 창이 떠 있는 사이 보류가 바뀌었으면(넣기·버리기가 다른 길로 끝남) 아무것도 하지 않는다
      if (box.get() !== entry) return;
      if (value === 'add') await api.add();
      else if (value === 'drop') api.drop();
      // 내장 취소·닫기 = 그대로 둠
    },
  };
  return api;
}

/** 실제 앱의 보류함(공통 계약 2-3 — 화면은 current()·prompt() 만, 예약 창은 hold() 만) */
export const agentQueueHold: AgentQueueHold = createAgentQueueHold({
  now: () => Date.now(),
  readDeps: () => agentRuntimeDeps(),
  agentTaskIdsOf: (scene) =>
    taskQueueService
      .agentTasks()
      .filter((t) => t.params.scene === (scene as unknown))
      .map((t) => t.id),
  markConfirmed: (ids) => taskQueueService.markAgentTasksConfirmed(ids),
  ask: (text, items) => appState.pushDialogAsync({ type: 'select', text, items } as any),
  notify: (text) => {
    try {
      appState.pushMessage(text);
    } catch {
      /* 부팅 전 등 — 안내 생략 */
    }
  },
  record: (rec) => recordAgentActivity(rec),
  log: (rec) => {
    try {
      agentActivityLog.add(rec);
    } catch {
      /* 기록 실패는 무관 */
    }
  },
});
