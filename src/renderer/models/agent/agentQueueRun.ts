// 시작 도구 묶음(2026-12-06) — queue_run(생성 큐 시작·멈춤). 순수 TypeScript — 큐·계정·순환 생성은 deps.queueRunOps(앱 쪽
// models/agentQueueRunApp.ts)로만 만진다(이 폴더는 서비스를 직접 부르지 않는다 — agentGuard 소스 검사).
//
// · 종류 generate(권한 종류 anlas — 표: 계획 = 거부, 편집 자동 = 묻기(MCP 에서는 거부), 자동 = 허용), 범위 workspace(큐 전체 — 열린
//   프로젝트와 무관), 복구 none-needed(씬·파일을 바꾸지 않음), revision 없음, 되돌리기 기록 없음. 늘 목록에 있고, 사용자의 「생성 맡기기」
//   스위치(ctx.generation.start — main 이 사람의 설정에서 채우는 칸)가 꺼져 있으면 available 에서 사유로 거절한다.
// · 원칙(사용자 결정): 에이전트가 스스로 Anlas 를 쓰게 되는 길만 막고, 사람이 고른 것은 사람이 시작했을 때와 똑같이 돈다.
//   - start 순서(하나라도 걸리면 시작하지 않고 사유를 답한다): 보조 창 / 이미 돎 / 큐 빔 / 사람의 시작 확인 창 대기 중 / 순환 생성 진행·멈춤 /
//     한도를 다 씀 → (범위가 anlas 가 아니고 사람이 승인하지 않은 에이전트 예약이 있으면) 그 가운데 Anlas 가 드는 것 목록 → Opus 구독 확인
//     (계정 조회 한 번 — 생성 요청이 아님) → 큐의 에이전트 시작. 사람이 넣은(또는 승인한) Anlas 예약은 막지 않고 결과·알림에 장 수만 싣는다.
//   - 「Anlas 가 드는가」는 앱 쪽이 generationCost.classifyGenerationCost().usesAnlas(크기·스텝)와 하단 시작 단추의 유료 목록으로 판정한다.
//     캐릭터 레퍼런스의 소모는 어떤 거절 사유에도 넣지 않는다(사용자 결정).
//   - stop 은 이 도구(에이전트)가 시작한 실행만 멈춘다. 이미 요청을 보낸 장은 끝까지 생성된다.
// · 알림·「최근 한 일」은 앱 쪽 창의 record 로(되돌리기가 없어 단추 없는 문구 그대로).

import { ActionInputError, readArgs } from './agentActions';
import type { ActionContext, ActionDef } from './agentActions';
import type { AgentToolResult } from './agentEndpoint';
import { okResult } from './agentReadShared';
import { refusal } from './agentWriteShared';
import type { WriteProblem } from './agentWriteShared';
import type { AgentReadDeps } from './agentReadTools';
import { generationProjectFilter } from './agentProjectScope';
import { AGENT_GENERATION_LIMIT_DEFAULT } from '../../../shared/agentSettings';
import type { AgentGenerationScope } from '../../../shared/agentSettings';

// ── 앱 쪽 창(테스트는 가짜) ──

/** 사람이 승인하지 않은 에이전트 예약 가운데 Anlas 가 드는(또는 판정하지 못한) 씬 하나 */
export interface QueueRunAnlasBlock {
  scene: string;
  reasons: string[];
}

/** 지금 큐에 남은 장(사람 + 에이전트) */
export interface QueueRunImages {
  jobIds?: string[];
  total: number;
  /** 에이전트(queue_edit)가 넣은 몫 */
  agent: number;
  /** 사람이 넣은 몫(total − agent) */
  human: number;
  /** 사람이 넣었거나 승인한 예약 가운데 Anlas 가 드는 남은 장(막지 않고 알리기만 — 사용자 결정 9) */
  humanAnlas: number;
}

/** 큐의 에이전트 실행 상태(TaskQueueService.agentRunState 와 같은 모양) */
export interface QueueRunState {
  running: boolean;
  byAgent: boolean;
  /** 앱을 켠 동안 에이전트가 시작한 실행에서 나간 장의 누적 */
  used: number;
  scope?: AgentGenerationScope;
  limit?: number;
}

export type QueueRunStartRefusal = 'not-host' | 'running' | 'confirm-pending' | 'empty' | 'limit-used';
export type QueueRunStopRefusal = 'not-host' | 'not-running' | 'not-agent-run';

/** 생성 큐 창 — 실제 값은 models/agentQueueRunApp.ts 만 만든다. */
export interface AgentQueueRunPort {
  isHost(): boolean;
  isRunning(): boolean;
  /** 큐에 남은 장 수(0 이면 빈 큐) */
  remainingTotal(): number;
  /** 사람이 생성 시작을 눌러 「에이전트 예약 함께 생성」 확인 창이 떠 있는가 */
  startConfirmPending(): boolean;
  /** 순환 생성이 진행 중이거나 멈춰 있는가 */
  cyclingActive(): boolean;
  state(automationId?: number): QueueRunState;
  automationActive?(id: number): Promise<boolean>;
  /** 사람이 승인하지 않은 에이전트 예약이 있는가 */
  hasUnconfirmedAgent(): boolean;
  /** 그 가운데 Anlas 가 드는(또는 판정하지 못한) 것 — 씬마다 사유(레퍼런스는 사유가 아님) */
  unconfirmedAnlas(projectFilter: () => (project: string) => boolean): Promise<QueueRunAnlasBlock[]>;
  /** Opus 구독 확인 — 계정 조회 한 번. true = 구독 확인됨, false = 구독 아님, undefined = 확인하지 못함 */
  opusSubscribed(): Promise<boolean | undefined>;
  images(): Promise<QueueRunImages>;
  start(opts: { scope: AgentGenerationScope; limit: number; automationId?: number }): { ok: true } | { ok: false; reason: QueueRunStartRefusal };
  stop(): { ok: true; remaining: number } | { ok: false; reason: QueueRunStopRefusal };
  /** 알림 한 건 + 「최근 한 일」 한 줄(던지지 않는다) */
  record(rec: { label: string; notice: string }): void;
}

// ── 문구 ──

export const QUEUE_RUN_SCOPE_LABEL: Readonly<Record<AgentGenerationScope, string>> = {
  free: '무료 할당만',
  purchased: '추가 충전 할당까지',
  anlas: 'Anlas까지',
};

export const QUEUE_RUN_NO_PORT =
  '이 창에서는 생성을 시작·정지할 수 없습니다(생성 창이 연결되지 않음). SDStudio의 문제일 수 있으니 사용자에게 알려 주세요.';
export const QUEUE_RUN_SWITCH_OFF =
  '생성 시작이 꺼져 있습니다. 사용자가 SDStudio 설정 → 에이전트 → 권한의 「생성 맡기기」에서 켜야 합니다.';
export const QUEUE_RUN_NOT_HOST =
  '이 창은 생성 창이 아닙니다(보조 창) — 여기서는 생성을 시작·정지하지 않습니다. 사용자에게 SDStudio 메인 창에 연결해 달라고 하세요.';
export const QUEUE_RUN_RUNNING = '이미 생성이 돌고 있어 시작하지 않았습니다. 진행은 project_overview의 queue로 확인하세요.';
export const QUEUE_RUN_EMPTY = '큐에 예약이 없어 시작하지 않았습니다. queue_edit으로 예약을 넣은 뒤 다시 부르세요.';
export const QUEUE_RUN_CONFIRM_PENDING =
  '사용자의 생성 시작 확인 창이 SDStudio에 떠 있어 시작하지 않았습니다. 사용자가 그 창에서 선택한 뒤 다시 부르세요.';
export const QUEUE_RUN_CYCLING =
  '순환 생성이 진행 중이거나 멈춰 있어 시작하지 않았습니다. 사용자가 SDStudio에서 순환 생성을 재개하거나 끝내야 합니다.';
export function queueRunLimitUsedReason(used: number, limit: number, automationId?: number): string {
  if (automationId) return `자동화 생성 한도를 모두 사용했습니다(${used} / ${limit}). 남은 예약은 그대로 있습니다.`;
  return `에이전트가 시작한 생성이 한도에 닿아 시작하지 않았습니다(쓴 장수 ${used} / 한도 ${limit}). 사용자가 SDStudio 설정 → 에이전트 → 권한의 「누적 초기화」를 눌러야 다시 시작할 수 있습니다.`;
}
export function queueRunAnlasHead(scope: AgentGenerationScope): string {
  return `사용자가 승인하지 않은 에이전트 예약에 Anlas가 드는 것이 있어 시작하지 않았습니다(범위 「${QUEUE_RUN_SCOPE_LABEL[scope]}」).`;
}
export const QUEUE_RUN_ANLAS_TAIL = '범위를 「Anlas 까지」로 바꾸거나, 사용자가 SDStudio에서 직접 시작해야 합니다.';
/** 거절 목록에 싣는 씬 수 상한(넘으면 「외 n개」) */
export const QUEUE_RUN_ANLAS_LIST_MAX = 20;
export const QUEUE_RUN_OPUS_UNCONFIRMED =
  'Opus 구독을 확인하지 못해 시작하지 않았습니다 — 범위가 「무료 할당만」·「추가 충전 할당까지」이면 구독이 확인돼야 합니다. 사용자가 SDStudio에서 계정을 확인하거나 직접 시작해야 합니다.';
export const QUEUE_RUN_OPUS_NONE =
  'Opus 구독이 아니어서 시작하지 않았습니다 — 범위가 「무료 할당만」·「추가 충전 할당까지」이면 무료 생성이 되지 않습니다. 사용자가 SDStudio에서 직접 시작해야 합니다.';
export const QUEUE_RUN_NOT_RUNNING = '돌고 있는 생성이 없습니다.';
export const QUEUE_RUN_NOT_AGENT_RUN = '사용자가 시작한 생성은 멈출 수 없습니다.';
export const QUEUE_RUN_IN_FLIGHT_NOTE = '이미 요청을 보낸 장은 끝까지 생성됩니다.';
export const QUEUE_RUN_STOP_RULE_NOTE = '한도에 닿거나 범위를 벗어나면 멈추고, 남은 예약은 큐에 남습니다.';
export const QUEUE_RUN_PROGRESS_NOTE = '전체 큐는 project_overview, 예약별 진행과 결과는 images.jobIds의 번호로 job_status에서 확인하세요.';
export function queueRunHumanAnlasNote(images: number): string {
  return `사용자가 넣은 Anlas가 드는 예약 ${images}장도 함께 생성됩니다.`;
}
export function queueRunStartedNotice(images: number, humanAnlas: number): string {
  return `에이전트가 생성을 시작했습니다(예약 ${images}장).` + (humanAnlas > 0 ? ` Anlas가 드는 예약 ${humanAnlas}장 포함.` : '');
}
export const QUEUE_RUN_STOPPED_NOTICE = '에이전트가 생성을 멈췄습니다.';

const START_REFUSAL_TEXT: Readonly<Record<QueueRunStartRefusal, string>> = {
  'not-host': QUEUE_RUN_NOT_HOST,
  running: QUEUE_RUN_RUNNING,
  'confirm-pending': QUEUE_RUN_CONFIRM_PENDING,
  empty: QUEUE_RUN_EMPTY,
  // 한도는 숫자를 붙여 따로(아래 startRefusalText)
  'limit-used': '',
};
const STOP_REFUSAL_TEXT: Readonly<Record<QueueRunStopRefusal, string>> = {
  'not-host': QUEUE_RUN_NOT_HOST,
  'not-running': QUEUE_RUN_NOT_RUNNING,
  'not-agent-run': QUEUE_RUN_NOT_AGENT_RUN,
};

// ── 입력 ──

export interface QueueRunInput {
  op: 'start' | 'stop';
}

export function parseQueueRun(args: unknown): QueueRunInput {
  const obj = readArgs(args, ['op']);
  if (obj.op !== 'start' && obj.op !== 'stop') throw new ActionInputError("op는 'start' 또는 'stop'이어야 합니다.");
  return { op: obj.op };
}

// ── 실행 ──

type Ctx = ActionContext<AgentReadDeps>;

function portOf(ctx: Ctx): AgentQueueRunPort {
  const port = ctx.deps.queueRunOps;
  if (!port) throw new ActionInputError(QUEUE_RUN_NO_PORT);
  return port;
}

function fail(text: string, extra: Record<string, unknown> = {}, problems: readonly WriteProblem[] = []): AgentToolResult {
  return refusal(text, problems, extra);
}

function limitView(limit: number, used: number) {
  return { limit, used, remaining: limit > 0 ? Math.max(0, limit - used) : null };
}

/** 거절 목록(씬 이름·사유 — 많으면 앞 QUEUE_RUN_ANLAS_LIST_MAX 개 + 「외 n개」) */
export function anlasBlockProblems(blocks: readonly QueueRunAnlasBlock[]): WriteProblem[] {
  const shown = blocks.slice(0, QUEUE_RUN_ANLAS_LIST_MAX).map((b) => ({
    item: `씬 「${b.scene}」`,
    reason: b.reasons.length > 0 ? b.reasons.join(', ') : 'Anlas가 듦',
  }));
  const rest = blocks.length - shown.length;
  return rest > 0 ? shown.concat([{ item: '그 밖', reason: `외 ${rest}개` }]) : shown;
}

async function runStart(ctx: Ctx): Promise<AgentToolResult> {
  const port = portOf(ctx);
  const gen = ctx.generation;
  // available 이 이미 막지만, 실행 직전에 한 번 더(관문을 거치지 않는 호출에 대비)
  if (!gen || !gen.start) return fail(QUEUE_RUN_SWITCH_OFF);
  const scope = gen.scope;
  const limit = gen.limit;
  // 1. 지금 시작할 수 있는가
  if (!port.isHost()) return fail(QUEUE_RUN_NOT_HOST);
  if (port.isRunning()) return fail(QUEUE_RUN_RUNNING);
  if (port.remainingTotal() <= 0) return fail(QUEUE_RUN_EMPTY);
  if (port.startConfirmPending()) return fail(QUEUE_RUN_CONFIRM_PENDING);
  if (port.cyclingActive()) return fail(QUEUE_RUN_CYCLING);
  const before = port.state(gen.automationId);
  if (limit > 0 && before.used >= limit) {
    return fail(queueRunLimitUsedReason(before.used, limit, gen.automationId), { limit: limitView(limit, before.used) });
  }
  // 2. 범위가 anlas 가 아니면: 사람이 승인하지 않은 에이전트 예약의 Anlas → 구독 확인
  if (scope !== 'anlas' && port.hasUnconfirmedAgent()) {
    const blocks = await port.unconfirmedAnlas(() => generationProjectFilter(ctx.deps));
    if (blocks.length > 0) {
      return fail(`${queueRunAnlasHead(scope)} ${QUEUE_RUN_ANLAS_TAIL}`, { scope, blocked: blocks.length }, anlasBlockProblems(blocks));
    }
    const subscribed = await port.opusSubscribed();
    if (subscribed === undefined) return fail(QUEUE_RUN_OPUS_UNCONFIRMED, { scope });
    if (subscribed === false) return fail(QUEUE_RUN_OPUS_NONE, { scope });
  }
  // 위의 기다림 사이 사정이 바뀌었을 수 있다 — 장 수는 시작 직전에 읽고, 큐가 다시 판정한다
  const { jobIds, ...images } = await port.images();
  if (gen.automationId && !(await port.automationActive?.(gen.automationId))) {
    return fail('자동화 모드가 바뀌어 생성을 시작하지 않았습니다.');
  }
  if (ctx.signal?.aborted) return fail('요청이 취소되어 생성을 시작하지 않았습니다.');
  // 전체 큐를 시작하되, 번호는 job_status와 같은 등록부·프로젝트 기준으로만 반환한다.
  const visible = generationProjectFilter(ctx.deps);
  const ids = jobIds?.filter(id => {
    const job = ctx.deps.jobs?.get(id);
    return job?.generation && visible(job.generation().project);
  });
  const r = port.start({ scope, limit, ...(gen.automationId ? { automationId: gen.automationId } : {}) });
  if (!r.ok) {
    const st = port.state(gen.automationId);
    const text = r.reason === 'limit-used' ? queueRunLimitUsedReason(st.used, limit, gen.automationId) : START_REFUSAL_TEXT[r.reason];
    return fail(text);
  }
  const used = port.state(gen.automationId).used;
  port.record({
    label: `에이전트: 생성 시작(예약 ${images.total}장)`,
    notice: queueRunStartedNotice(images.total, images.humanAnlas),
  });
  return okResult({
    ok: true,
    started: true,
    images: ids?.length ? { ...images, jobIds: ids } : images,
    scope,
    limit: limitView(limit, used),
    notes: [QUEUE_RUN_IN_FLIGHT_NOTE, QUEUE_RUN_STOP_RULE_NOTE, QUEUE_RUN_PROGRESS_NOTE].concat(
      images.humanAnlas > 0 ? [queueRunHumanAnlasNote(images.humanAnlas)] : [],
    ),
  }).result;
}

function runStop(ctx: Ctx): AgentToolResult {
  const port = portOf(ctx);
  const r = port.stop();
  if (!r.ok) return fail(STOP_REFUSAL_TEXT[r.reason]);
  port.record({ label: '에이전트: 생성 멈춤', notice: QUEUE_RUN_STOPPED_NOTICE });
  return okResult({ ok: true, stopped: true, remaining: r.remaining, notes: [QUEUE_RUN_IN_FLIGHT_NOTE] }).result;
}

// ── 행동 정의 ──

export const QUEUE_RUN_DESCRIPTION =
  '생성 큐 시작(op start)·멈춤(op stop). 사용자가 SDStudio 설정 → 에이전트 → 권한의 「자동화 모드」를 켰거나 「전체 허용」·「권한 무시」에서 「생성 맡기기」를 켠 경우에만 동작. 꺼져 있으면 사용자가 켜야 함(도구로는 켤 수 없음). 시작하면 큐 전체가 사용자가 넣은 예약과 함께 넣은 순서대로 진행. 사용자가 승인하지 않은 에이전트 예약에 Anlas가 들면 범위 설정에 따라 시작을 거절. 일반은 앱 실행 중, 자동화는 모드를 켜 둔 동안 생성 한도를 공유하며 한도에 닿으면 멈춤. stop은 이 도구로 시작한 생성만 멈춤. 전체는 project_overview, 예약별로 job_status 조회.';

export const QUEUE_RUN_DEF: ActionDef<QueueRunInput, AgentToolResult, AgentReadDeps> = {
  name: 'queue_run',
  title: '생성 시작·멈춤',
  description: QUEUE_RUN_DESCRIPTION,
  kind: 'generate',
  // 큐 전체(다른 프로젝트 예약 포함)를 다룬다 — 열린 프로젝트와 무관
  scope: 'workspace',
  inputSchema: {
    type: 'object',
    properties: {
      op: { type: 'string', enum: ['start', 'stop'] },
    },
    required: ['op'],
    additionalProperties: false,
  },
  parse: parseQueueRun,
  // 사람의 하단 시작 단추는 유료 세팅이면 확인 창을 띄운다(조건부 → 뜨는 쪽)
  humanConfirm: true,
  recovery: 'none-needed',
  available: (ctx) => {
    if (!ctx.deps.queueRunOps) return QUEUE_RUN_NO_PORT;
    return ctx.generation?.start === true ? true : QUEUE_RUN_SWITCH_OFF;
  },
  describe: (input) => (input.op === 'start' ? '생성 시작' : '에이전트가 시작한 생성 멈추기'),
  run: (input, ctx) => (input.op === 'start' ? runStart(ctx) : Promise.resolve(runStop(ctx))),
};

// ── 읽기 칸(project_overview 의 queue.agentRun) ──

/** 스위치·지금 실행·범위·한도·쓴 장수. 창이 없으면 null. 범위·한도는 에이전트가 시작한 실행이 돌면 그 실행의 값, 아니면 설정. */
export function agentRunOfQueue(deps: AgentReadDeps, generation: ActionContext<AgentReadDeps>['generation']): Record<string, unknown> | null {
  const port = deps.queueRunOps;
  if (!port) return null;
  let st: QueueRunState;
  try {
    st = port.state(generation?.automationId);
  } catch {
    return null;
  }
  const running = st.running && st.byAgent;
  return {
    enabled: generation?.start === true,
    ...(generation?.automationId ? { automation: true } : {}),
    running: st.running,
    byAgent: st.byAgent,
    scope: running && st.scope ? st.scope : generation?.scope ?? 'free',
    limit: running && typeof st.limit === 'number' ? st.limit : generation?.limit ?? AGENT_GENERATION_LIMIT_DEFAULT,
    used: st.used,
  };
}
