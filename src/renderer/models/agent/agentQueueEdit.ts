// 묶음 4 파트 4 — queue_edit(생성 예약 넣기·빼기). 순수 TypeScript — 큐는 deps.queueOps(앱 쪽 models/agentQueueApp.ts)로만 만진다.
//
// · 생성은 시작하지 않는다. 예약을 넣고(사람 예약과 같은 사슬 — 출처 'agent'), 이 도구로 넣은 몫만 뺀다(사람이 넣은 예약은 그대로 —
//   사용자가 모르는 새 사라지면 안 되므로). 시작·멈춤은 사람이 SDStudio 에서 한다(시작 도구는 다음 묶음).
// · 넣기 순서: 입력 오류(없는 씬·scenes 와 all 을 함께/둘 다 없음·없는 사전 세팅·보조 창·열린 프로젝트 없음)는 하나라도 있으면
//   아무것도 넣지 않고 사유를 모두 답한다. 씬마다 넣을 수 없는 사정(없는 조각·조합 0·미러 씬·원본 이미지 없는 변형 씬·비용 판정 불가·
//   큐가 도는 중의 Anlas 예약)은 그 씬만 사유와 함께 빼고 나머지를 넣는다.
// · 300장 보류(시작 도구 묶음 파트 4): 「에이전트가 넣었고 사람이 승인하지 않은 채 큐에 남은 장 + 이번 합계」가 300 을 넘으면 실제로
//   넣을 자리(계획 모드 미리보기 뒤 — applyAsync)에서 큐에 넣지 않고 보류함(앱 쪽 models/agentQueueHoldApp.ts, deps.queueOps.hold)에
//   맡긴다. 보류는 한 번에 한 건 — 같은 요청(준비 지문이 같음)은 같은 보류로, 다른 초과 요청은 사유로 거절. 사람이 SDStudio 에서
//   「예약에 넣기」를 누르면 그때 상태로 다시 준비해 넣는다(applyHeldQueueAdd — 사라진 씬만 빼고). 계획 모드는 미리보기에 표시만.
// · 「Anlas 가 드는 예약」의 정의는 비용 판정 모듈(generationCost.classifyGenerationCost)의 usesAnlas 하나 — 앱 쪽 추정기가 그것을
//   돌려준다. scene_read 의 cost 미리보기도 같은 판정 함수(judgeSceneForQueue)를 지난다. 캐릭터 레퍼런스의 소모는 usesAnlas 에
//   들지 않는다(사용자 결정 — 경고·거절 사유로 삼지 않고 cost 칸의 referenceAnlasPerImage 로 알리기만 한다).
// · 되돌리기 기록을 남기지 않는다(예약은 씬·파일을 바꾸지 않고, 사람은 예약 취소로 뺀다). 알림은 문구 그대로 단추 없이(notice).
// · 큐가 도는 중의 넣기는 받는다(앞선 예약 뒤에 이어서 — FIFO). 다만 Anlas 가 드는 씬은 멈춘 뒤에만(2026-12-06 사용자 결정).

import { isComboVariant } from '../comboMode';
import { SAMPLE_COUNT_MAX, SAMPLE_COUNT_MIN } from '../sampleCount';
import { ActionInputError, readArgs } from './agentActions';
import type { ActionContext, ActionDef, AgentSceneRef } from './agentActions';
import type { AgentToolResult } from './agentEndpoint';
import { okResult } from './agentReadShared';
import { PRESET_NAME_MAX_LENGTH, SCENE_NAME_MAX_LENGTH } from './agentToolDefs';
import {
  applyEachInOrder,
  BATCH_SCENES_MAX,
  executeAsyncWrite,
  findScene,
  humanConflictReason,
  PREVIEW_NOTE,
  refusal,
  requireWriteSession,
  sceneKindWord,
  sizedPreview,
  writerAvailable,
} from './agentWriteShared';
import type { AsyncWriteOutcome, EachTargetResult, Prepared, WriteProblem } from './agentWriteShared';
import { WRITE_REASON_BUSY, WRITE_REASON_MIRROR } from './agentGate';
import type { AgentReadDeps, AgentSceneView, AgentSessionView } from './agentReadTools';

// ── 큐 창(앱 쪽이 넣는다 — 테스트는 가짜를 낀다) ──

/** 비용 판정 결과(generationCost.GenerationCostClassification 과 같은 모양). */
export interface AgentQueueCostView {
  costClass: 'quota' | 'opus' | 'anlas';
  referenceAnlasPerImage: number;
  usesAnlas: boolean;
}

/** 씬 하나의 비용·부스트 추정(앱 쪽 — 예약 사슬과 같은 값을 읽는다). */
export interface AgentQueueSceneEstimate {
  /** 비용 판정. 판정하지 못했으면(해상도 값을 알 수 없음 등) 없고 costError 에 사유. */
  cost?: AgentQueueCostView;
  costError?: string;
  /** 부스트(복제) 배수 — 대상이 아니거나 꺼져 있으면 1. */
  boost: number;
  /** 복제 모드인데 참여 계정을 조회하지 않아(미리보기·비용 읽기) 배수를 모름 — boost 는 1 로 둔다. */
  boostUnknown?: boolean;
}

/** 한 번의 넣기(또는 비용 읽기)가 공유하는 추정기 — 전역 생성 설정 스냅숏을 한 번 잡아 추정과 넣기에 같이 쓴다. */
export interface AgentQueueEstimator {
  /** 씬 하나의 추정(동기). presetName = 생성 씬이 쓸 사전 세팅(변형 씬은 무시). */
  estimate(session: AgentSessionView, scene: AgentSceneView, presetName: string | undefined): AgentQueueSceneEstimate;
  /**
   * 씬 하나를 예약한다(출처 'agent'). 반환 = 실제로 들어간 장 수(부스트 배수 포함). 첫 await 전에 예약 함수 호출을 시작한다.
   * 실패하면 던진다(보조 창·미러 씬 등 — 큐 쪽 마지막 방어선).
   */
  reserve(session: AgentSessionView, scene: AgentSceneView, presetName: string | undefined, count: number): Promise<number>;
  /** 여러 씬 예약을 진행 표시 묶음 하나로(TaskQueueService.withProgressBatch). run 은 이 동기 흐름에서 바로 불린다. */
  batch<T>(run: () => Promise<T>): Promise<T>;
  readonly jobId?: string;
}

/** 마지막으로 받아 둔 계정 값(표시용 — 새 NovelAI 요청 없음). */
export interface AgentQueueAccountView {
  v5Quota: {
    opusSubscribed?: boolean;
    percent: number;
    purchasedPercent?: number;
    isNegative: boolean;
    fetchedAt: number;
  } | null;
  anlas: { value: number; at: number } | null;
}

/** 큐 창 — 실제 값은 models/agentQueueApp.ts 만 만든다. */
export interface AgentQueuePort {
  /** 이 창이 생성 호스트 창인가(보조 창이면 예약 결과가 돌아올 길이 없어 받지 않는다). */
  isHost(): boolean;
  isRunning(): boolean;
  /** 큐 전체의 남은 장 수(사람 + 에이전트). */
  remainingTotal(): number;
  /** 에이전트가 넣은 몫의 남은 장 수(큐 전체). */
  agentRemaining(): number;
  /** 그 씬에 남은 에이전트 몫. */
  agentRemainingOf(session: AgentSessionView, scene: AgentSceneView): number;
  /** 사람의 「모두 예약」 거르기와 같은 판정(empty = 이미지 없음, no-favorites = 즐겨찾기 없음). */
  matchesFilter(session: AgentSessionView, scene: AgentSceneView, filter: QueueFilter): boolean;
  /** 추정기를 연다. boost = 부스트 참여 계정을 조회해 배수를 낼까(실제 넣기만 true — 사람 예약도 그때 조회한다). */
  begin(opts: { boost: boolean }): Promise<AgentQueueEstimator>;
  /** 이 씬들의 에이전트 몫만 뺀다(사람 예약은 그대로). 반환 = 뺀 작업 수·장 수. */
  withdrawAgent(session: AgentSessionView, scenes: readonly AgentSceneView[]): { tasks: number; images: number };
  /** 마지막으로 받아 둔 계정 값(새 요청 없음). */
  account(): AgentQueueAccountView;
  /** 에이전트가 넣었고 사람이 승인하지 않은 채 큐에 남은 장 수(300장 기준의 앞 몫 — 승인된 몫은 세지 않는다). */
  unconfirmedAgentRemaining(): number;
  /** 300장을 넘는 넣기를 보류함에 맡긴다(한 번에 한 건 — 앱 쪽 models/agentQueueHoldApp.ts). 큐는 건드리지 않는다. */
  hold(req: AgentQueueHoldRequest): AgentQueueHoldReply;
  /** 지금 사용자의 승인을 기다리는 보류(없으면 null). */
  pendingApproval(): { images: number; scenes: number } | null;
}

/** 보류함에 맡기는 것 — 입력 인자(씬 이름은 보류 때 풀어 둔 목록)와 보일 숫자만. 준비된 계획·씬 객체는 쥐지 않는다. */
export interface AgentQueueHoldRequest {
  /** 준비 지문(프로젝트·type·사전 세팅·count·대상·장 수) — 같은 요청 판정 */
  fingerprint: string;
  project: string;
  type: 'scene' | 'inpaint';
  scenes: readonly string[];
  count: number;
  /** 생성 씬이 쓸 사전 세팅 이름(변형 씬은 없음) */
  preset?: string;
  images: number;
  freeImages: number;
  anlasImages: number;
}

/** held = 새로 보류함 / duplicate = 같은 요청이 이미 보류 중 / busy = 다른 보류가 승인 대기 중(넣지도 보류하지도 않음) */
export type AgentQueueHoldReply = { status: 'held' | 'duplicate'; id: string; createdAt: number } | { status: 'busy' };

// ── 상수·문구 ──

/** 승인 없이 큐에 둘 수 있는 에이전트 미승인 예약 장 수(부스트 배수 포함 실제 합계). 딱 이만큼은 넣는다. */
export const QUEUE_HOLD_OVER = 300;

export type QueueFilter = 'empty' | 'no-favorites';
const FILTERS: readonly QueueFilter[] = ['empty', 'no-favorites'];

export const QUEUE_NOT_HOST =
  '이 창은 생성 창이 아닙니다(보조 창) — 여기서 넣은 예약은 결과가 돌아올 길이 없어 받지 않습니다. 사용자에게 SDStudio 메인 창에 연결해 달라고 하세요.';
export const QUEUE_NO_PORT = '이 창에서는 생성 예약을 다룰 수 없습니다(예약 창이 연결되지 않음). SDStudio의 문제일 수 있으니 사용자에게 알려 주세요.';
export const QUEUE_INPUT_HEAD = '입력에 맞지 않는 것이 있어 아무것도 넣지 않았습니다(예약 없음). 사유:';
export const QUEUE_REMOVE_INPUT_HEAD = '입력에 맞지 않는 것이 있어 아무것도 빼지 않았습니다. 사유:';
export const QUEUE_ANLAS_RUNNING =
  '큐가 돌고 있을 때는 Anlas가 드는 예약을 받지 않습니다. 큐가 멈춘 뒤 다시 넣으세요.';
export const QUEUE_MIRROR = '미러 씬은 예약하지 않습니다(씬 값과 파일을 바꾸는 예약이라 — 사용자가 SDStudio에서 넣게 하세요).';
export const QUEUE_NO_SOURCE = '변형 씬에 원본 이미지가 없어 예약하지 않았습니다.';
export const QUEUE_NO_COMBINATION = '조합이 0개라(켜진 조각이 없는 조합 열이 있음) 예약할 장이 없습니다.';
export const QUEUE_STOPPED_NOTE = '생성은 아직 시작되지 않았습니다 — 시작은 사용자가 SDStudio에서, 또는 사용자가 켜 둔 경우 queue_run으로.';
export const QUEUE_LOCKS_NOTE = '예약이 걸린 씬은 이름 변경과 삭제가 막힙니다.';
export const QUEUE_REMOVE_RUNNING_NOTE = '이미 요청을 보낸 장은 멈추지 않습니다.';
export const QUEUE_NOTHING_CHANGED = '바뀐 것 없음';
export const QUEUE_BOOST_UNKNOWN_NOTE =
  '부스트(복제) 배수는 실제로 넣을 때 정해집니다 — 여기 장 수는 배수 1 기준이라 실제로는 더 늘 수 있습니다.';
export const QUEUE_ACCOUNT_NOTE = '표시용, 과금 허가 근거가 아님';
export const QUEUE_COST_NOTE =
  "cost: 'quota' = V5 할당량 안(무료 범위), 'opus' = Opus 무료 범위, 객체 = Anlas가 듦(class 'anlas' = 크기·스텝 때문, referenceAnlasPerImage = 캐릭터 레퍼런스로 장마다 드는 Anlas, 예약을 막지 않음).";

export function queueMissingPiecesReason(pieces: readonly string[]): string {
  return `없는 프롬프트 조각이 있어 예약하지 않았습니다: ${pieces.join(', ')} — 조각을 만들거나 참조를 편집한 뒤 다시 넣으세요(이 도구는 조각을 만들지 않습니다).`;
}
export function queueCostUnknownReason(detail?: string): string {
  return `이 씬의 비용을 판정하지 못해 예약하지 않았습니다${detail ? `(${detail})` : ''}.`;
}
export const QUEUE_HELD_NOTE =
  `승인 없이 큐에 둘 수 있는 ${QUEUE_HOLD_OVER}장을 넘어 큐에 넣지 않고 보류했습니다 — 사용자가 SDStudio 하단의 「승인 대기」에서 넣거나 버립니다. 다시 부르지 말고 사용자에게 알리세요. 보류는 앱을 끄면 사라집니다.`;
export const QUEUE_WOULD_HOLD_NOTE = `실제로 부르면 ${QUEUE_HOLD_OVER}장을 넘어 큐에 넣지 않고 보류됩니다(사용자 승인 필요).`;
export const QUEUE_HOLD_BUSY =
  '승인 대기 중인 예약이 있습니다 — 사용자가 SDStudio에서 넣거나 버린 뒤 다시 요청하세요.';
export const QUEUE_HOLD_GONE_REASON = '그사이 씬이 없어지거나 이름이 바뀌었습니다.';
/** 보류가 생긴 순간의 알림(기존 에이전트 알림 길 — 초점이 없으면 미룬다) */
export function queueHeldNotice(images: number): string {
  return `에이전트가 예약 ${images}장을 요청했습니다. 하단의 「승인 대기」에서 넣거나 버릴 수 있습니다.`;
}
export function queueHoldOtherProjectText(project: string): string {
  return `프로젝트 「${project}」을(를) 연 뒤 다시 눌러 주세요.`;
}
export function queueAfterNote(ahead: number): string {
  return `앞선 ${ahead}장 뒤에 이어서 생성됩니다.`;
}
export function queueAddedNotice(images: number): string {
  return `에이전트가 예약 ${images}장을 넣었습니다`;
}
export function queueWithdrawnNotice(images: number): string {
  return `에이전트가 자기가 넣은 예약 ${images}장을 뺐습니다`;
}

// ── 1. 입력 ──

interface QueueAddInput {
  op: 'add';
  type: 'scene' | 'inpaint';
  scenes?: string[];
  all: boolean;
  count: number;
  filter?: QueueFilter;
  preset?: string;
}

interface QueueRemoveInput {
  op: 'remove';
  type: 'scene' | 'inpaint';
  scenes?: string[];
  all: boolean;
}

export type QueueEditInput = QueueAddInput | QueueRemoveInput;

const ADD_ONLY = ['count', 'filter', 'preset'] as const;

/** 입력 모양 검사 — 걸리는 것을 모두 모아 한 번에 답한다(아무것도 넣지 않음). */
export function parseQueueEdit(args: unknown): QueueEditInput {
  const obj = readArgs(args, ['op', 'type', 'scenes', 'all', 'count', 'filter', 'preset']);
  let problems: string[] = [];
  const bad = (p: string) => {
    problems = problems.concat([p]);
  };
  const op = obj.op;
  if (op !== 'add' && op !== 'remove') bad("op는 'add' 또는 'remove'여야 합니다.");
  const typeRaw = obj.type;
  if (typeRaw !== undefined && typeRaw !== 'scene' && typeRaw !== 'inpaint') bad("type은 'scene' 또는 'inpaint'여야 합니다.");
  const type = (typeRaw === 'inpaint' ? 'inpaint' : 'scene') as 'scene' | 'inpaint';
  const all = obj.all;
  if (all !== undefined && all !== true) bad('all은 true만 받습니다(빼려면 적지 마세요).');
  let scenes: string[] | undefined;
  if (obj.scenes !== undefined) {
    const list = obj.scenes;
    if (!Array.isArray(list) || list.length === 0) bad('scenes는 1개 이상의 씬 이름 배열이어야 합니다.');
    else if (list.length > BATCH_SCENES_MAX) bad(`scenes는 한 번에 ${BATCH_SCENES_MAX}개까지입니다. 나눠서 부르세요.`);
    else if (list.some((n) => typeof n !== 'string' || n.length === 0 || n.length > SCENE_NAME_MAX_LENGTH)) {
      bad(`scenes의 항목은 1~${SCENE_NAME_MAX_LENGTH}자의 씬 이름이어야 합니다.`);
    } else scenes = (list as string[]).filter((n, i, xs) => xs.indexOf(n) === i);
  }
  if (obj.scenes !== undefined && all === true) bad('scenes와 all은 함께 쓸 수 없습니다 — 하나만 주세요.');
  if (obj.scenes === undefined && all === undefined) bad('scenes(씬 이름 목록) 또는 all: true 중 하나가 필요합니다.');
  if (op === 'remove') {
    const extra = ADD_ONLY.filter((k) => obj[k] !== undefined);
    if (extra.length > 0) bad(`${extra.join(', ')}는 op 'add'에서만 씁니다.`);
    if (problems.length > 0) throw new ActionInputError([QUEUE_REMOVE_INPUT_HEAD].concat(problems.map((p) => `- ${p}`)).join('\n'));
    return { op: 'remove', type, scenes, all: all === true };
  }
  const countRaw = obj.count;
  if (countRaw === undefined) bad(`count(씬마다 넣을 장 수, ${SAMPLE_COUNT_MIN}~${SAMPLE_COUNT_MAX})가 필요합니다.`);
  else if (typeof countRaw !== 'number' || !Number.isInteger(countRaw) || countRaw < SAMPLE_COUNT_MIN || countRaw > SAMPLE_COUNT_MAX) {
    bad(`count는 ${SAMPLE_COUNT_MIN}~${SAMPLE_COUNT_MAX} 사이의 정수여야 합니다.`);
  }
  const filterRaw = obj.filter;
  if (filterRaw !== undefined && !FILTERS.includes(filterRaw as QueueFilter)) bad("filter는 'empty' 또는 'no-favorites'여야 합니다.");
  const presetRaw = obj.preset;
  if (presetRaw !== undefined) {
    if (typeof presetRaw !== 'string' || presetRaw.length === 0 || presetRaw.length > PRESET_NAME_MAX_LENGTH) {
      bad(`preset은 1~${PRESET_NAME_MAX_LENGTH}자의 사전 세팅 이름이어야 합니다.`);
    } else if (type === 'inpaint') {
      bad('preset은 생성 씬(type scene)에만 씁니다 — 변형 씬은 지금 선택한 사전 세팅의 샘플링 값으로 예약됩니다.');
    }
  }
  if (problems.length > 0) throw new ActionInputError([QUEUE_INPUT_HEAD].concat(problems.map((p) => `- ${p}`)).join('\n'));
  return {
    op: 'add',
    type,
    scenes,
    all: all === true,
    count: countRaw as number,
    ...(filterRaw !== undefined ? { filter: filterRaw as QueueFilter } : {}),
    ...(typeof presetRaw === 'string' ? { preset: presetRaw } : {}),
  };
}

// ── 2. 씬 하나의 판정(넣기·scene_read 의 cost 가 같은 함수) ──

export type QueueBlockCode = 'missing-pieces' | 'no-combination' | 'mirror' | 'no-source-image' | 'cost-unknown' | 'anlas-while-running';

export interface QueueSceneJudgement {
  block?: { code: QueueBlockCode; reason: string };
  combinations: number;
  /** 조합 수 × count × 부스트 배수(막힌 씬은 0) */
  images: number;
  boost: number;
  boostUnknown: boolean;
  cost?: AgentQueueCostView;
}

const MIRROR_WORKFLOW = 'SDMirror';

/** 예약에 들어갈 조합 수 — 생성 씬과 조합 모드 변형 씬은 PromptService.combinationCount, 단일 프롬프트 변형 씬은 1. */
function combinationsOf(deps: AgentReadDeps, scene: AgentSceneView): number {
  if (scene.type === 'inpaint' && !isComboVariant(scene)) return 1;
  return deps.combinationCount(scene);
}

/**
 * 씬 하나를 예약해도 되는가와 장 수·비용. running = 지금 큐가 도는가(Anlas 판정에만 — 비용 읽기는 false 로 부른다).
 * 막는 순서: 미러 → 원본 없음 → 없는 조각 → 조합 0 → 비용 판정 불가 → 도는 중의 Anlas.
 */
export function judgeSceneForQueue(
  deps: AgentReadDeps,
  est: AgentQueueEstimator,
  session: AgentSessionView,
  scene: AgentSceneView,
  presetName: string | undefined,
  count: number,
  running: boolean,
): QueueSceneJudgement {
  const blocked = (code: QueueBlockCode, reason: string, extra: Partial<QueueSceneJudgement> = {}): QueueSceneJudgement => ({
    combinations: 0,
    boost: 1,
    boostUnknown: false,
    ...extra,
    images: 0,
    block: { code, reason },
  });
  if (scene.type === 'inpaint' && scene.workflowType === MIRROR_WORKFLOW) return blocked('mirror', QUEUE_MIRROR);
  if (scene.type === 'inpaint' && !(scene.preset as { image?: unknown } | null | undefined)?.image) {
    return blocked('no-source-image', QUEUE_NO_SOURCE);
  }
  const missing = deps.findMissingPieces(session, scene);
  if (missing.length > 0) {
    return blocked('missing-pieces', queueMissingPiecesReason(missing.map((m) => `<${m.library}.${m.piece}>`)));
  }
  const combinations = combinationsOf(deps, scene);
  if (!(combinations > 0)) return blocked('no-combination', QUEUE_NO_COMBINATION);
  const e = est.estimate(session, scene, presetName);
  const boost = e.boost >= 2 ? Math.floor(e.boost) : 1;
  const boostUnknown = !!e.boostUnknown;
  if (!e.cost) return blocked('cost-unknown', queueCostUnknownReason(e.costError), { combinations, boost, boostUnknown });
  if (running && e.cost.usesAnlas) {
    return blocked('anlas-while-running', QUEUE_ANLAS_RUNNING, { combinations, boost, boostUnknown, cost: e.cost });
  }
  return { combinations, images: combinations * count * boost, boost, boostUnknown, cost: e.cost };
}

/**
 * 결과의 cost 칸 — 무료 범위면 등급 글자, Anlas 가 들면 객체.
 * class 는 크기·스텝 때문일 때만('anlas'), 레퍼런스만 쓰는 씬은 referenceAnlasPerImage 만 든 객체(알림용 — usesAnlas 가 아니라 막지 않는다).
 */
export function costView(cost: AgentQueueCostView): string | Record<string, unknown> {
  const reference = cost.referenceAnlasPerImage > 0;
  if (!cost.usesAnlas && !reference) return cost.costClass;
  return {
    ...(cost.usesAnlas ? { class: 'anlas' } : {}),
    ...(reference ? { referenceAnlasPerImage: cost.referenceAnlasPerImage } : {}),
  };
}

// ── 3. 대상 고르기(넣기·빼기 공용) ──

function scenesOfType(session: AgentSessionView, type: 'scene' | 'inpaint'): AgentSceneView[] {
  return Array.from((type === 'scene' ? session.scenes : session.inpaints).values());
}

function notFoundReason(session: AgentSessionView, type: 'scene' | 'inpaint'): string {
  return `이 프로젝트(${session.name})의 ${sceneKindWord(type)} 씬 목록에 없습니다. scene_read로 이름을 확인하세요.`;
}

/** 이름(또는 all)으로 씬을 고른다 — 없는 이름은 문제로. */
function pickScenes(
  session: AgentSessionView,
  input: { type: 'scene' | 'inpaint'; scenes?: string[]; all: boolean },
  add: (item: string, reason: string) => void,
): AgentSceneView[] {
  if (input.all) return scenesOfType(session, input.type);
  let out: AgentSceneView[] = [];
  for (const name of input.scenes ?? []) {
    const scene = findScene(session, input.type, name);
    if (!scene) add(`「${name}」`, notFoundReason(session, input.type));
    else out = out.concat([scene]);
  }
  return out;
}

/** 생성 씬이 쓸 사전 세팅 이름(지금 고른 작업 종류 안에서). 변형 씬이면 undefined(쓰지 않음). 없으면 { problem }. */
function presetFor(session: AgentSessionView, input: QueueAddInput): { name: string | undefined } | { problem: string } {
  if (input.type !== 'scene') return { name: undefined };
  const flow = session.selectedWorkflow;
  const list = (flow && session.presets?.get(flow.workflowType)) || [];
  const name = input.preset ?? flow?.presetName;
  if (name === undefined || name === '') return { problem: '지금 선택한 사전 세팅이 없습니다 — preset으로 이름을 주거나 사용자에게 사전 세팅을 선택해 달라고 하세요.' };
  if (!list.some((p: { name?: unknown }) => p?.name === name)) {
    return {
      problem:
        input.preset !== undefined
          ? `사전 세팅 「${name}」이(가) 지금 선택한 작업 종류에 없습니다. preset_read로 이름을 확인하세요.`
          : `지금 선택한 사전 세팅 「${name}」을(를) 찾지 못했습니다. preset으로 이름을 주세요.`,
    };
  }
  return { name };
}

/** 큐 상태(결과 공용) */
function queueStateOf(port: AgentQueuePort) {
  return { running: port.isRunning(), remainingTotal: port.remainingTotal(), agentRemaining: port.agentRemaining() };
}

// ── 4. 넣기 ──

interface AddTarget {
  scene: AgentSceneView;
  name: string;
  images: number;
  cost: AgentQueueCostView;
  boostUnknown: boolean;
}

interface AddPlan {
  op: 'add';
  session: AgentSessionView;
  type: 'scene' | 'inpaint';
  presetName: string | undefined;
  count: number;
  targets: AddTarget[];
  skipped: { name: string; reason: string }[];
  filterExcluded: number;
  totalImages: number;
  /** 준비 지문(executeAsyncWrite 의 대조와 보류의 같은 요청 판정에 같은 값) */
  fingerprint: string;
}

function addTotals(rows: readonly { images: number; cost: AgentQueueCostView }[]) {
  let images = 0;
  let anlas = 0;
  for (const r of rows) {
    images += r.images;
    if (r.cost.usesAnlas) anlas += r.images;
  }
  return { images, freeImages: images - anlas, anlasImages: anlas };
}

function plannedRows(plan: AddPlan) {
  return plan.targets.map((t) => ({ name: t.name, images: t.images, cost: costView(t.cost) }));
}

export function prepareQueueAdd(
  deps: AgentReadDeps,
  port: AgentQueuePort,
  est: AgentQueueEstimator,
  session: AgentSessionView,
  input: QueueAddInput,
): Prepared<AddPlan> {
  let problems: WriteProblem[] = [];
  const add = (item: string, reason: string) => {
    problems = problems.concat([{ item, reason }]);
  };
  if (!port.isHost()) add('창', QUEUE_NOT_HOST);
  const preset = presetFor(session, input);
  if ('problem' in preset) add('preset', preset.problem);
  const picked = pickScenes(session, input, add);
  if (problems.length > 0) return { ok: false, result: refusal(QUEUE_INPUT_HEAD, problems) };
  const presetName = 'name' in preset ? preset.name : undefined;
  const chosen = input.filter ? picked.filter((s) => port.matchesFilter(session, s, input.filter!)) : picked;
  const running = port.isRunning();
  let targets: AddTarget[] = [];
  let skipped: { name: string; reason: string }[] = [];
  for (const scene of chosen) {
    const j = judgeSceneForQueue(deps, est, session, scene, presetName, input.count, running);
    if (j.block || !j.cost) skipped = skipped.concat([{ name: scene.name, reason: j.block?.reason ?? queueCostUnknownReason() }]);
    else targets = targets.concat([{ scene, name: scene.name, images: j.images, cost: j.cost, boostUnknown: j.boostUnknown }]);
  }
  // 300장 판정은 여기서 하지 않는다 — 계획 모드 미리보기는 표시만, 실제로 넣을 자리(applyAsync)에서 보류로 갈린다
  const fingerprint = JSON.stringify([
    session.name,
    input.type,
    presetName ?? null,
    input.count,
    targets.map((t) => [t.name, t.images, t.cost.usesAnlas]),
    skipped.map((s) => s.name),
  ]);
  const plan: AddPlan = {
    op: 'add',
    session,
    type: input.type,
    presetName,
    count: input.count,
    targets,
    skipped,
    filterExcluded: picked.length - chosen.length,
    totalImages: targets.reduce((n, t) => n + t.images, 0),
    fingerprint,
  };
  // 예약은 프롬프트를 바꾸지 않는다 — 작성 방식 검사 대상 없음
  return { ok: true, plan, edits: [], fingerprint };
}

/** 이번 넣기가 보류로 가는가 — 에이전트 미승인 남은 장 + 이번 합계가 300 초과(딱 300 은 넣는다). */
function holdNeeded(port: AgentQueuePort, plan: AddPlan): boolean {
  return plan.targets.length > 0 && port.unconfirmedAgentRemaining() + plan.totalImages > QUEUE_HOLD_OVER;
}

interface AddOutcome extends AsyncWriteOutcome {
  jobId?: string;
  results: EachTargetResult<AddTarget, number>[];
  /** 넣기 직전 큐에 남아 있던 장 수(사람 + 에이전트) */
  ahead: number;
  runningBefore: boolean;
  /** 300장을 넘어 큐 대신 보류함으로 갔을 때의 답(이때 results 는 빈 목록) */
  hold?: AgentQueueHoldReply;
  /** 보류 판정 때의 에이전트 미승인 남은 장 */
  unconfirmedBefore?: number;
}

class QueueStop extends Error {}

/**
 * 큐에 넣지 않고 보류함에 맡긴다(동기 — 큐를 건드리지 않음). changed = 새로 보류했을 때만(기록·「승인 대기」 알림 한 번 —
 * 같은 요청·거절은 기록하지 않는다).
 */
function holdQueueAdd(port: AgentQueuePort, plan: AddPlan): AddOutcome {
  const unconfirmedBefore = port.unconfirmedAgentRemaining();
  const totals = addTotals(plan.targets);
  const hold = port.hold({
    fingerprint: plan.fingerprint,
    project: plan.session.name,
    type: plan.type,
    scenes: plan.targets.map((t) => t.name),
    count: plan.count,
    ...(plan.presetName !== undefined ? { preset: plan.presetName } : {}),
    images: totals.images,
    freeImages: totals.freeImages,
    anlasImages: totals.anlasImages,
  });
  return {
    changed: hold.status === 'held',
    results: [],
    ahead: port.remainingTotal(),
    runningBefore: port.isRunning(),
    hold,
    unconfirmedBefore,
  };
}

/** 씬 하나를 넣기 직전(동기) 재확인 — 둘째부터는 앞 씬의 기다림 뒤라 사람이 큐를 시작했거나 씬을 지웠을 수 있다. */
function recheckBeforeReserve(deps: AgentReadDeps, port: AgentQueuePort, plan: AddPlan, t: AddTarget): string | null {
  const writer = deps.writer;
  if (deps.getSession() !== plan.session) return '다른 프로젝트가 열려 예약하지 않았습니다.';
  if (!port.isHost()) return QUEUE_NOT_HOST;
  if (findScene(plan.session, plan.type, t.name) !== t.scene) return '그사이 그 씬이 없어지거나 이름이 바뀌어 예약하지 않았습니다.';
  if (t.cost.usesAnlas && port.isRunning()) return QUEUE_ANLAS_RUNNING;
  if (writer) {
    if (writer.mirrorNow(plan.session)) return WRITE_REASON_MIRROR;
    if (writer.resourceBusyNow(plan.session)) return WRITE_REASON_BUSY;
    const conflict = humanConflictReason(writer.humanEditOwner(), writer.editingScenesNow(), {
      scenes: [{ type: plan.type, name: t.name }],
      workflow: false,
    });
    if (conflict) return conflict;
  }
  return null;
}

function applyQueueAdd(deps: AgentReadDeps, port: AgentQueuePort, est: AgentQueueEstimator, plan: AddPlan): Promise<AddOutcome> {
  const ahead = port.remainingTotal();
  const runningBefore = port.isRunning();
  // batch 의 run 과 applyEachInOrder 의 첫 run 은 이 동기 흐름에서 시작된다(확인과 첫 예약 호출 사이에 await 없음)
  return est
    .batch(() =>
      applyEachInOrder(
        plan.targets,
        async (t): Promise<number> => {
          const why = recheckBeforeReserve(deps, port, plan, t);
          if (why) throw new QueueStop(why);
          const n = await est.reserve(plan.session, t.scene, plan.presetName, plan.count);
          if (!(n > 0)) throw new QueueStop('예약이 들어가지 않았습니다(큐가 받지 않음).');
          return n;
        },
        // 씬 하나가 실패해도 나머지는 넣는다(씬마다 독립된 예약)
        { stopAfterFailure: false },
      ),
    )
    .then((results) => ({ changed: results.some((r) => r.status === 'done'), results, ahead, runningBefore, jobId: est.jobId }));
}

const errorText = (e: unknown, fallback: string): string =>
  e instanceof Error ? e.message || fallback : typeof e === 'string' && e ? e : fallback;

function doneRows(outcome: AddOutcome | null) {
  return (outcome?.results ?? [])
    .filter((r): r is Extract<EachTargetResult<AddTarget, number>, { status: 'done' }> => r.status === 'done')
    .map((r) => ({ name: r.target.name, images: r.value, cost: r.target.cost }));
}

/** 보류로 간 넣기의 답 — 오류가 아니다(held). 다른 보류가 승인 대기 중이면 넣지도 보류하지도 않았다는 거절. */
function reportQueueHold(port: AgentQueuePort, plan: AddPlan, outcome: AddOutcome, hold: AgentQueueHoldReply): AgentToolResult {
  const common = {
    project: plan.session.name,
    type: plan.type,
    totalImages: plan.totalImages,
    unconfirmedAgentRemaining: outcome.unconfirmedBefore ?? 0,
    limit: QUEUE_HOLD_OVER,
  };
  if (hold.status === 'busy') return refusal(QUEUE_HOLD_BUSY, [], { ...common, queue: queueStateOf(port) });
  return okResult({
    ok: true,
    op: 'add',
    held: true,
    holdId: hold.id,
    ...(hold.status === 'duplicate' ? { duplicate: true } : {}),
    ...common,
    scenes: plannedRows(plan),
    ...(plan.skipped.length > 0 ? { skipped: plan.skipped } : {}),
    ...(plan.filterExcluded > 0 ? { filterExcluded: plan.filterExcluded } : {}),
    totals: addTotals(plan.targets),
    queue: queueStateOf(port),
    note: QUEUE_HELD_NOTE,
    costNote: QUEUE_COST_NOTE,
  }).result;
}

function reportQueueAdd(port: AgentQueuePort, plan: AddPlan, outcome: AddOutcome | null): AgentToolResult {
  if (outcome?.hold) return reportQueueHold(port, plan, outcome, outcome.hold);
  const done = doneRows(outcome);
  const failed = (outcome?.results ?? [])
    .filter((r) => r.status === 'failed')
    .map((r) => ({ name: r.target.name, reason: errorText((r as { error: unknown }).error, '예약하지 못했습니다.') }));
  const totals = addTotals(done);
  const notes = !outcome
    ? [QUEUE_NOTHING_CHANGED]
    : [outcome.runningBefore ? queueAfterNote(outcome.ahead) : QUEUE_STOPPED_NOTE].concat(
        totals.images > 0 ? [QUEUE_LOCKS_NOTE] : [],
      );
  const data = {
    ok: failed.length === 0,
    op: 'add',
    project: plan.session.name,
    type: plan.type,
    queued: done.map((r) => ({ name: r.name, images: r.images, cost: costView(r.cost) })),
    ...(outcome?.jobId ? { job: { id: outcome.jobId } } : {}),
    ...(plan.skipped.length > 0 ? { skipped: plan.skipped } : {}),
    ...(failed.length > 0 ? { failed } : {}),
    ...(plan.filterExcluded > 0 ? { filterExcluded: plan.filterExcluded } : {}),
    totals,
    queue: queueStateOf(port),
    notes,
    ...(done.length > 0 ? { costNote: QUEUE_COST_NOTE } : {}),
  };
  const r = okResult(data).result;
  return done.length === 0 && failed.length > 0 ? { ...r, isError: true } : r;
}

function previewQueueAdd(port: AgentQueuePort, plan: AddPlan): AgentToolResult {
  const rows = plannedRows(plan);
  const totals = addTotals(plan.targets);
  // 보류 표시 — 부스트 배수를 모르면 배수 1 기준(실제로는 더 늘 수 있음 — 아래 안내)
  const wouldHold = holdNeeded(port, plan);
  const notes = [port.isRunning() ? queueAfterNote(port.remainingTotal()) : QUEUE_STOPPED_NOTE]
    .concat(plan.targets.length > 0 ? [QUEUE_LOCKS_NOTE] : [QUEUE_NOTHING_CHANGED])
    .concat(plan.targets.some((t) => t.boostUnknown) ? [QUEUE_BOOST_UNKNOWN_NOTE] : [])
    .concat(wouldHold ? [QUEUE_WOULD_HOLD_NOTE] : []);
  return sizedPreview({
    ok: true,
    preview: true,
    note: PREVIEW_NOTE,
    op: 'add',
    project: plan.session.name,
    type: plan.type,
    ...(wouldHold ? { wouldHold: true } : {}),
    wouldQueue: rows,
    ...(plan.skipped.length > 0 ? { skipped: plan.skipped } : {}),
    ...(plan.filterExcluded > 0 ? { filterExcluded: plan.filterExcluded } : {}),
    totals,
    queue: queueStateOf(port),
    notes,
    ...(rows.length > 0 ? { costNote: QUEUE_COST_NOTE } : {}),
  });
}

// ── 5. 빼기 ──

interface RemoveTarget {
  scene: AgentSceneView;
  name: string;
  images: number;
}

interface RemovePlan {
  op: 'remove';
  session: AgentSessionView;
  type: 'scene' | 'inpaint';
  targets: RemoveTarget[];
}

export function prepareQueueRemove(port: AgentQueuePort, session: AgentSessionView, input: QueueRemoveInput): Prepared<RemovePlan> {
  let problems: WriteProblem[] = [];
  const add = (item: string, reason: string) => {
    problems = problems.concat([{ item, reason }]);
  };
  if (!port.isHost()) add('창', QUEUE_NOT_HOST);
  const picked = pickScenes(session, input, add);
  if (problems.length > 0) return { ok: false, result: refusal(QUEUE_REMOVE_INPUT_HEAD, problems) };
  const targets = picked
    .map((scene) => ({ scene, name: scene.name, images: port.agentRemainingOf(session, scene) }))
    .filter((t) => t.images > 0);
  return {
    ok: true,
    plan: { op: 'remove', session, type: input.type, targets },
    edits: [],
    fingerprint: JSON.stringify([session.name, input.type, targets.map((t) => [t.name, t.images])]),
  };
}

interface RemoveOutcome extends AsyncWriteOutcome {
  tasks: number;
  images: number;
}

function applyQueueRemove(port: AgentQueuePort, plan: RemovePlan): Promise<RemoveOutcome> {
  // 큐 빼기는 동기 — 확인이 끝난 같은 흐름에서 바로
  const r = port.withdrawAgent(
    plan.session,
    plan.targets.map((t) => t.scene),
  );
  return Promise.resolve({ changed: r.images > 0 || r.tasks > 0, tasks: r.tasks, images: r.images });
}

function reportQueueRemove(port: AgentQueuePort, plan: RemovePlan, outcome: RemoveOutcome | null, preview: boolean): AgentToolResult {
  const state = queueStateOf(port);
  const nothing = preview ? plan.targets.length === 0 : !outcome || outcome.images === 0;
  const total = preview ? plan.targets.reduce((n, t) => n + t.images, 0) : outcome?.images ?? 0;
  const data = {
    ok: true,
    ...(preview ? { preview: true, note: PREVIEW_NOTE } : {}),
    op: 'remove',
    project: plan.session.name,
    type: plan.type,
    [preview ? 'wouldRemove' : 'removed']: nothing ? [] : plan.targets.map((t) => ({ name: t.name, images: t.images })),
    totalImages: nothing ? 0 : total,
    queue: state,
    notes: (nothing ? [QUEUE_NOTHING_CHANGED] : []).concat(state.running && !nothing ? [QUEUE_REMOVE_RUNNING_NOTE] : []),
  };
  return preview ? sizedPreview(data) : okResult(data).result;
}

// ── 6. 실행 순서 ──

function portOf(deps: AgentReadDeps): AgentQueuePort {
  if (!deps.queueOps) throw new ActionInputError(QUEUE_NO_PORT);
  return deps.queueOps;
}

function addSteps(ctx: ActionContext<AgentReadDeps>, input: QueueAddInput, est: AgentQueueEstimator) {
  const deps = ctx.deps;
  const port = portOf(deps);
  const session = requireWriteSession(deps);
  return {
    session,
    prepare: () => prepareQueueAdd(deps, port, est, session, input),
    preview: (plan: AddPlan) => previewQueueAdd(port, plan),
    hasChanges: (plan: AddPlan) => plan.targets.length > 0,
    targets: (plan: AddPlan) => ({
      scenes: plan.targets.map((t): AgentSceneRef => ({ type: plan.type, name: t.name })),
      workflow: false,
    }),
    // 300장 판정은 동기 확인(지문 대조)이 끝난 이 자리에서 — 넘으면 큐 대신 보류함(동기)
    applyAsync: (plan: AddPlan) =>
      holdNeeded(port, plan) ? Promise.resolve(holdQueueAdd(port, plan)) : applyQueueAdd(deps, port, est, plan),
    report: (plan: AddPlan, _style: unknown, extra: { savedNow: boolean; outcome: AddOutcome | null }) =>
      reportQueueAdd(port, plan, extra.outcome),
    reportFailure: (plan: AddPlan, error: unknown) =>
      refusal(`예약 처리 중 오류가 났습니다: ${errorText(error, '알 수 없는 오류')} 일부 씬은 이미 예약됐을 수 있습니다 — project_overview로 큐를 확인하세요.`, [], {
        project: plan.session.name,
        queue: queueStateOf(port),
      }),
    // 예약은 저장 대상이 아니다(큐는 메모리) — 숨김 창 저장이 필요 없다
    mayHaveChangedOnFailure: () => false,
    activity: (plan: AddPlan, outcome: AddOutcome) => {
      if (outcome.hold) {
        // 새로 보류했을 때만 불린다(changed) — 「승인 대기」 알림 한 번(단추 없음, 초점이 없으면 미룸)
        return {
          tool: 'queue_edit' as const,
          label: `에이전트: 예약 ${plan.totalImages}장 승인 대기`,
          changedCount: plan.targets.length,
          targets: plan.targets.map((t) => t.name),
          linkUndo: false,
          notice: queueHeldNotice(plan.totalImages),
        };
      }
      const done = doneRows(outcome);
      const images = done.reduce((n, r) => n + r.images, 0);
      return {
        tool: 'queue_edit' as const,
        label: `에이전트: 예약 ${images}장 넣기`,
        changedCount: done.length,
        targets: done.map((r) => r.name),
        // 되돌리기 기록이 없다 — 단추 없는 알림 문구 그대로
        linkUndo: false,
        notice: queueAddedNotice(images),
      };
    },
  };
}

function withdrawSteps(ctx: ActionContext<AgentReadDeps>, input: QueueRemoveInput) {
  const deps = ctx.deps;
  const port = portOf(deps);
  const session = requireWriteSession(deps);
  return {
    session,
    prepare: () => prepareQueueRemove(port, session, input),
    preview: (plan: RemovePlan) => reportQueueRemove(port, plan, null, true),
    hasChanges: (plan: RemovePlan) => plan.targets.length > 0,
    targets: (plan: RemovePlan) => ({
      scenes: plan.targets.map((t): AgentSceneRef => ({ type: plan.type, name: t.name })),
      workflow: false,
    }),
    applyAsync: (plan: RemovePlan) => applyQueueRemove(port, plan),
    report: (plan: RemovePlan, _style: unknown, extra: { savedNow: boolean; outcome: RemoveOutcome | null }) =>
      reportQueueRemove(port, plan, extra.outcome, false),
    reportFailure: (plan: RemovePlan, error: unknown) =>
      refusal(`예약 빼기 중 오류가 났습니다: ${errorText(error, '알 수 없는 오류')}`, [], {
        project: plan.session.name,
        queue: queueStateOf(port),
      }),
    mayHaveChangedOnFailure: () => false,
    activity: (plan: RemovePlan, outcome: RemoveOutcome) => ({
      tool: 'queue_edit' as const,
      label: `에이전트: 자기 예약 ${outcome.images}장 빼기`,
      changedCount: plan.targets.length,
      targets: plan.targets.map((t) => t.name),
      linkUndo: false,
      notice: queueWithdrawnNotice(outcome.images),
    }),
  };
}

async function runQueueEdit(input: QueueEditInput, ctx: ActionContext<AgentReadDeps>, previewOnly: boolean): Promise<AgentToolResult> {
  if (input.op === 'remove') return executeAsyncWrite(ctx, withdrawSteps(ctx, input), previewOnly);
  const port = portOf(ctx.deps);
  requireWriteSession(ctx.deps);
  // 전역 생성 설정 스냅숏을 한 번 잡는다(사람의 일괄 예약과 같음). 부스트 참여 계정 조회는 실제로 넣을 때만(사람 예약도 그때 조회).
  let est: AgentQueueEstimator;
  try {
    est = await port.begin({ boost: !previewOnly });
  } catch (e) {
    return refusal(`생성 설정을 읽지 못해 예약하지 않았습니다: ${errorText(e, '알 수 없는 오류')}`, []);
  }
  return executeAsyncWrite(ctx, addSteps(ctx, input, est), previewOnly);
}

// ── 7. 행동 정의 ──

export const QUEUE_EDIT_DESCRIPTION =
  `예약의 job.id로 job_status 조회. 시작은 queue_run 또는 사용자. op add: scenes 또는 all: true(그 type의 씬 전부) 중 하나와 count(씬마다 ${SAMPLE_COUNT_MIN}~${SAMPLE_COUNT_MAX}장). 장 수 = 조합 수 × count × 부스트 배수. 사용자가 승인하지 않은 에이전트 예약과 합쳐 ${QUEUE_HOLD_OVER}장을 넘으면 넣지 않고 보류하며, 사용자가 SDStudio에서 승인해야 들어감. 이때 다시 부르지 말고 사용자에게 알릴 것. 넣을 수 없는 씬은 결과에 사유와 함께 빠짐. op remove: 이 도구로 넣은 예약만 뺌(사용자가 넣은 예약은 그대로), scenes 또는 all: true(그 type의 전부).`;

export const QUEUE_EDIT_DEF: ActionDef<QueueEditInput, AgentToolResult, AgentReadDeps> = {
  name: 'queue_edit',
  title: '생성 예약 넣기·빼기',
  description: QUEUE_EDIT_DESCRIPTION,
  kind: 'reserve',
  inputSchema: {
    type: 'object',
    properties: {
      op: { type: 'string', enum: ['add', 'remove'] },
      type: { type: 'string', enum: ['scene', 'inpaint'] },
      scenes: {
        type: 'array',
        minItems: 1,
        maxItems: BATCH_SCENES_MAX,
        items: { type: 'string', minLength: 1, maxLength: SCENE_NAME_MAX_LENGTH },
      },
      all: { type: 'boolean' },
      count: { type: 'integer', minimum: SAMPLE_COUNT_MIN, maximum: SAMPLE_COUNT_MAX },
      filter: {
        type: 'string',
        enum: [...FILTERS],
        description: 'add만: empty = 이미지 없는 씬만, no-favorites = 즐겨찾기 없는 씬만',
      },
      preset: {
        type: 'string',
        minLength: 1,
        maxLength: PRESET_NAME_MAX_LENGTH,
        description: 'add·생성 씬만: 쓸 사전 세팅(생략 = 지금 선택한 것)',
      },
    },
    required: ['op'],
    additionalProperties: false,
  },
  parse: parseQueueEdit,
  humanConfirm: false,
  recovery: 'none-needed',
  // 편집 창에 열린 씬·입력 중인 씬은 관문이 막는다(사람 경로도 편집 창이 열려 있으면 예약 단추를 누를 수 없다)
  targetScenes: (input, ctx): readonly AgentSceneRef[] => {
    const session = ctx.deps.getSession();
    if (!session) return [];
    const names = input.all ? scenesOfType(session, input.type).map((s) => s.name) : input.scenes ?? [];
    return names.map((name) => ({ type: input.type, name }));
  },
  available: (ctx) => {
    const w = writerAvailable(ctx);
    if (w !== true) return w;
    return ctx.deps.queueOps ? true : QUEUE_NO_PORT;
  },
  describe: (input) =>
    input.op === 'add'
      ? `${sceneKindWord(input.type)} 씬 ${input.all ? '전부' : `${input.scenes?.length ?? 0}개`}에 예약 넣기(씬마다 ${input.count}장)`
      : `${sceneKindWord(input.type)} 씬 ${input.all ? '전부' : `${input.scenes?.length ?? 0}개`}에서 에이전트 예약 빼기`,
  run: (input, ctx) => runQueueEdit(input, ctx, false),
  preview: (input, ctx) => runQueueEdit(input, ctx, true),
};

// ── 8. 읽기 도구에 더하는 칸(agentReadTools 가 부른다) ──

/** scene_read 의 cost 미리보기 — 씬마다 같은 판정(judgeSceneForQueue, running false·count 1)으로 등급·장당 레퍼런스 Anlas. */
export function sceneCostFields(
  deps: AgentReadDeps,
  est: AgentQueueEstimator,
  session: AgentSessionView,
  scene: AgentSceneView,
  presetName: string | undefined,
): Record<string, unknown> {
  const j = judgeSceneForQueue(deps, est, session, scene, presetName, 1, false);
  if (j.block) return { queueBlock: j.block.code, ...(j.cost ? { cost: costView(j.cost) } : {}) };
  return { cost: costView(j.cost!), ...(j.boostUnknown ? { boostUnknown: true } : {}) };
}

export const QUEUE_BLOCK_LEGEND =
  "queueBlock: 예약할 수 없는 사유 — 'missing-pieces' 없는 조각, 'no-combination' 조합 0, 'mirror' 미러 씬, 'no-source-image' 원본 없음, 'cost-unknown' 비용 판정 불가.";

/** scene_read 의 preset(생성 씬 비용 미리보기용) 확인 — 없으면 { problem }. */
export function costPresetFor(
  session: AgentSessionView,
  type: 'scene' | 'inpaint',
  preset: string | undefined,
): { name: string | undefined } | { problem: string } {
  return presetFor(session, { op: 'add', type, all: true, count: 1, ...(preset !== undefined ? { preset } : {}) });
}

/** project_overview 의 queue.pendingApproval — 사용자의 승인을 기다리는 보류(큐에 아직 없음). 없거나 창이 없으면 null. */
export function pendingApprovalOfQueue(deps: AgentReadDeps): { images: number; scenes: number; note: string } | null {
  try {
    const p = deps.queueOps?.pendingApproval() ?? null;
    return p ? { images: p.images, scenes: p.scenes, note: QUEUE_PENDING_APPROVAL_NOTE } : null;
  } catch {
    return null;
  }
}

export const QUEUE_PENDING_APPROVAL_NOTE = '사용자의 승인을 기다리는 예약(큐에 아직 없음)';

// ── 9. 보류한 넣기를 사람이 승인했을 때(앱 쪽 models/agentQueueHoldApp.ts 가 화면의 「예약에 넣기」에서 부른다) ──

/** 보류 때 들고 있던 입력(씬 이름은 보류 때 풀어 둔 목록) */
export interface HeldQueueAddArgs {
  project: string;
  type: 'scene' | 'inpaint';
  scenes: readonly string[];
  count: number;
  preset?: string;
}

/**
 * ok false = 아무것도 넣지 않음(보류는 남긴다 — reason 을 사람에게 알린다). ok true = 넣은 장 수·씬, 넣지 못한 씬과 사유
 * (그사이 사라진 씬·넣을 수 없게 된 씬·큐가 받지 않은 씬 — 그 씬만 빠지고 나머지는 들어감).
 */
export type HeldQueueAddOutcome =
  | { ok: false; reason: string }
  | { ok: true; images: number; scenes: string[]; notQueued: { name: string; reason: string }[] };

const resultText = (r: AgentToolResult): string => {
  const c = r.content?.[0] as { text?: unknown } | undefined;
  return typeof c?.text === 'string' && c.text ? c.text : '예약하지 못했습니다.';
};

/**
 * 그 순간 상태로 다시 준비해 넣는다(300장 판정·권한 모드는 다시 보지 않는다 — 사람의 「넣기」가 승인). 열린 프로젝트가 보류 때와
 * 다르면 넣지 않는다. 사라진 씬은 빼고 남은 이름으로 준비하므로 「없는 씬」 입력 오류로 전체가 거절되지 않는다. 넣기 사슬은
 * queue_edit 과 같다(applyQueueAdd — 씬마다 직전 재확인).
 */
export async function applyHeldQueueAdd(deps: AgentReadDeps, args: HeldQueueAddArgs): Promise<HeldQueueAddOutcome> {
  const port = deps.queueOps;
  if (!port) return { ok: false, reason: QUEUE_NO_PORT };
  const session = deps.getSession();
  if (!session || session.name !== args.project) return { ok: false, reason: queueHoldOtherProjectText(args.project) };
  if (!port.isHost()) return { ok: false, reason: QUEUE_NOT_HOST };
  let est: AgentQueueEstimator;
  try {
    // 부스트 참여 계정 조회는 실제 넣기와 같이(사람 예약도 그때 조회)
    est = await port.begin({ boost: true });
  } catch (e) {
    return { ok: false, reason: `생성 설정을 읽지 못해 예약하지 않았습니다: ${errorText(e, '알 수 없는 오류')}` };
  }
  if (deps.getSession() !== session) return { ok: false, reason: queueHoldOtherProjectText(args.project) };
  const present = args.scenes.filter((n) => !!findScene(session, args.type, n));
  const gone = args.scenes.filter((n) => !findScene(session, args.type, n)).map((name) => ({ name, reason: QUEUE_HOLD_GONE_REASON }));
  if (present.length === 0) return { ok: true, images: 0, scenes: [], notQueued: gone };
  const prepared = prepareQueueAdd(deps, port, est, session, {
    op: 'add',
    type: args.type,
    scenes: present,
    all: false,
    count: args.count,
    ...(args.type === 'scene' && args.preset !== undefined ? { preset: args.preset } : {}),
  });
  if (!prepared.ok) return { ok: false, reason: resultText(prepared.result) };
  const plan = prepared.plan;
  if (plan.targets.length === 0) return { ok: true, images: 0, scenes: [], notQueued: gone.concat(plan.skipped) };
  let outcome: AddOutcome;
  try {
    outcome = await applyQueueAdd(deps, port, est, plan);
  } catch (e) {
    return { ok: false, reason: `예약 처리 중 오류가 났습니다: ${errorText(e, '알 수 없는 오류')}` };
  }
  const done = doneRows(outcome);
  const failed = outcome.results
    .filter((r) => r.status === 'failed')
    .map((r) => ({ name: r.target.name, reason: errorText((r as { error: unknown }).error, '예약하지 못했습니다.') }));
  return {
    ok: true,
    images: done.reduce((n, r) => n + r.images, 0),
    scenes: done.map((r) => r.name),
    notQueued: gone.concat(plan.skipped, failed),
  };
}

/** project_overview 의 account 칸 — 마지막으로 받아 둔 값(새 요청 없음). 창이 없으면 null. */
export function accountFields(deps: AgentReadDeps): Record<string, unknown> | null {
  if (!deps.queueOps) return null;
  let a: AgentQueueAccountView;
  try {
    a = deps.queueOps.account();
  } catch {
    return null;
  }
  return {
    v5Quota: a.v5Quota
      ? {
          ...(a.v5Quota.opusSubscribed !== undefined ? { opusSubscribed: a.v5Quota.opusSubscribed } : {}),
          percent: a.v5Quota.percent,
          ...(a.v5Quota.purchasedPercent !== undefined ? { purchasedPercent: a.v5Quota.purchasedPercent } : {}),
          isNegative: a.v5Quota.isNegative,
          fetchedAt: new Date(a.v5Quota.fetchedAt).toISOString(),
        }
      : null,
    anlas: a.anlas ? { value: a.anlas.value, at: new Date(a.anlas.at).toISOString() } : null,
    note: QUEUE_ACCOUNT_NOTE,
  };
}

/** scene_read 요약의 예약 칸(0 이면 싣지 않음) — queued = 그 씬에 남은 예약 전체, queuedByAgent = 그중 에이전트 몫. */
export function sceneQueueFields(deps: AgentReadDeps, session: AgentSessionView, scene: AgentSceneView): Record<string, number> {
  let queued = 0;
  let mine = 0;
  try {
    queued = deps.sceneQueueRemain?.(session, scene) ?? 0;
  } catch {
    queued = 0;
  }
  try {
    mine = deps.queueOps?.agentRemainingOf(session, scene) ?? 0;
  } catch {
    mine = 0;
  }
  return {
    ...(queued > 0 ? { queued } : {}),
    ...(mine > 0 ? { queuedByAgent: mine } : {}),
  };
}

/** project_overview 의 queue.agentRemaining(창이 없으면 0). */
export function agentRemainingOfQueue(deps: AgentReadDeps): number {
  try {
    return deps.queueOps?.agentRemaining() ?? 0;
  } catch {
    return 0;
  }
}
