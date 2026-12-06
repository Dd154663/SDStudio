// AI 에이전트 A2 — 관문: 열림/닫힘 계산과 judge(순수 함수). 실행기는 판정을 따르기만 한다.
//
// 판정 순서(금지가 권한보다 먼저):
//   ① 닫힘(정의의 고정 속성 + 플랫폼, 입력에 따라 갈리는 recovery 는 그 입력으로 계산)
//   ② available(ctx) 이 사유를 돌려줌
//   ③ (read 가 아니면) 쓰기 가능 — ctx.write 의 값만 본다: 프로젝트 열림 → 미러 아님 → 잠금 내 것 → busy 아님 → 편집 중인 씬 아님
//   ④ 권한 모드 판정표(agentPermission.ts) — 연결 종류 ctx.connection 이 MCP 면 표의 「묻기」를 거부로(덩어리 1 파트 1-3)
// read 는 ①② 만 거치고 allow. 입력 검증(parse)은 judge 앞에서 실행기가 한다.
// 대상 범위(묶음 3 파트 3-2): ③ 은 정의의 scope 로 갈린다 — project(기본) = 위 순서 그대로, workspace = 「상태 모름 → busy」만
// (blockedForWorkspaceWrite 의 주석). 권한 종류가 없는(null) 종류가 read 말고 있으면 허용으로 흘리지 않고 금지(CLOSED_REASON_BAD_KIND).
// 구조 계획: guides/plans/2026-11-24-ai-agent-structure.md 4장 1·2절.

import {
  ACTION_EXCEPTION_LABELS,
  actionScopeOf,
  ActionContext,
  ActionDef,
  ActionKind,
  ActionRecovery,
  AgentPlatform,
  AgentWriteReadiness,
  RECOVERY_NONE_NEEDED_KINDS,
} from './agentActions';
import {
  AgentPermissionKind,
  AgentPermissionMode,
  agentModeDecision,
  agentModeDenyReason,
  permissionKindOf,
} from './agentPermission';

// ── 닫힘 사유(사람이 읽을 한 문장) ──

export const CLOSED_REASON_RECOVERY_NONE =
  '이 작업은 되살릴 방법이 없어 에이전트가 할 수 없습니다. 사용자가 SDStudio 에서 직접 해야 합니다.';
export const CLOSED_REASON_CONFIRM_UNDO =
  '이 작업은 사람이 할 때도 확인 창이 뜨는데 되살릴 방법(되돌리기)이 앱을 끄면 사라져 에이전트가 할 수 없습니다. 사용자가 SDStudio 에서 직접 해야 합니다.';
export const CLOSED_REASON_ANDROID_OS_TRASH =
  '이 기기(Android)에서는 이 작업을 되살릴 방법이 없어 에이전트가 할 수 없습니다. 사용자가 직접 해야 합니다.';
export const CLOSED_REASON_BAD_RECOVERY =
  '이 작업의 정의가 잘못돼(되살릴 방법 표시 오류) 실행하지 않았습니다. SDStudio 의 문제이니 사용자에게 알려 주세요.';
/** read 가 아닌데 권한 종류가 없는 행동 종류(permissionKindOf 가 null) — 허용으로 흘리지 않는다(묶음 3 파트 3-2). */
export const CLOSED_REASON_BAD_KIND =
  '이 작업의 정의가 잘못돼(종류 표시 오류) 실행하지 않았습니다. SDStudio 의 문제이니 사용자에게 알려 주세요.';

export function closedReasonException(exception: keyof typeof ACTION_EXCEPTION_LABELS): string {
  return `이 작업은 예외 영역(${ACTION_EXCEPTION_LABELS[exception]})이라 에이전트가 할 수 없습니다. 사용자가 SDStudio 에서 직접 해야 합니다.`;
}

// ── 쓰기 불가 사유 ──

export const WRITE_REASON_UNKNOWN = '지금 프로젝트를 고쳐도 되는지 확인하지 못해 실행하지 않았습니다. 잠시 뒤 다시 시도하세요.';
export const WRITE_REASON_NO_PROJECT =
  '열린 프로젝트가 없어 실행하지 않았습니다. SDStudio 창에서 프로젝트를 먼저 열어 달라고 사용자에게 알려 주세요.';
export const WRITE_REASON_MIRROR = '이 프로젝트는 읽기 전용(미러)으로 열려 있어 고칠 수 없습니다.';
export const WRITE_REASON_LOCK =
  '이 프로젝트를 다른 SDStudio 창이 쓰고 있어(잠금) 이 창에서는 고칠 수 없습니다. 사용자에게 그 창을 닫거나 이 창에서 다시 열어 달라고 알려 주세요.';
/** 잠금을 아무 창도 잡지 않았을 때(프로젝트를 연 직후 잠금을 잡기 전의 잠깐) — readiness 의 lockFree 가 true 일 때만. */
export const WRITE_REASON_LOCK_PENDING =
  '이 창이 프로젝트 잠금을 아직 잡지 않아(프로젝트를 연 직후일 수 있음) 실행하지 않았습니다. 잠시 뒤 다시 시도하세요. 계속 같으면 사용자에게 SDStudio 에서 프로젝트를 다시 열어 달라고 알려 주세요.';
export const WRITE_REASON_BUSY = '프로젝트가 지금 다른 작업(저장·이동 등)으로 바빠 실행하지 않았습니다. 잠시 뒤 다시 시도하세요.';
export function editingSceneReason(name: string): string {
  return `SDStudio 에서 「${name}」 씬의 편집 창이 열려 있어 고치지 않았습니다. 사용자에게 그 창을 닫아 달라고 한 뒤 다시 시도하세요.`;
}

// ── 열림/닫힘 ──

type ClosureProps = Pick<ActionDef, 'kind' | 'humanConfirm' | 'exception'>;

/**
 * 닫힘 사유(열림이면 null). recovery 는 이미 정해진 값을 받는다.
 * 표: exception 있음 / recovery none / humanConfirm + undo / os-trash + Android → 닫힘.
 */
export function closedReasonFor(
  def: ClosureProps,
  recovery: ActionRecovery,
  platform: AgentPlatform,
): string | null {
  if (def.exception !== undefined) return closedReasonException(def.exception);
  if (recovery === 'none-needed' && !RECOVERY_NONE_NEEDED_KINDS.includes(def.kind)) return CLOSED_REASON_BAD_RECOVERY;
  if (recovery === 'none') return CLOSED_REASON_RECOVERY_NONE;
  if (def.humanConfirm && recovery === 'undo') return CLOSED_REASON_CONFIRM_UNDO;
  if (recovery === 'os-trash' && platform === 'android') return CLOSED_REASON_ANDROID_OS_TRASH;
  return null;
}

/**
 * 입력 없이 계산하는 닫힘(도구 목록에 내놓을지). recovery 가 입력에 따라 갈리는 함수면 recovery 줄은 건너뛰고
 * (호출 때 judge 가 그 입력으로 다시 계산) 예외 영역만 본다.
 */
export function staticClosedReason(def: ActionDef<any, any, any>, platform: AgentPlatform): string | null {
  if (typeof def.recovery === 'function') {
    return def.exception !== undefined ? closedReasonException(def.exception) : null;
  }
  return closedReasonFor(def, def.recovery, platform);
}

export function isActionOpen(def: ActionDef<any, any, any>, platform: AgentPlatform): boolean {
  return staticClosedReason(def, platform) === null;
}

export function resolveRecovery<I, D>(def: ActionDef<I, unknown, D>, input: I, ctx: ActionContext<D>): ActionRecovery {
  return typeof def.recovery === 'function' ? def.recovery(input, ctx) : def.recovery;
}

// ── judge ──

export type GateVerdict =
  | { verdict: 'forbidden'; reason: string }
  | { verdict: 'preview' }
  | { verdict: 'ask'; kind: AgentPermissionKind; summary: string }
  | { verdict: 'allow' };

function forbidden(reason: string): GateVerdict {
  return { verdict: 'forbidden', reason };
}

/**
 * 작업 공간 범위(scope 'workspace')의 쓰기 가능 판정 — 상태 모름은 호출부(blockedForWrite)가 먼저 본다. 통과면 null.
 *   · 보지 않는 것: 프로젝트 열림·미러·잠금·편집 중인 씬 — 모두 「이 창에 열린 프로젝트」의 성질이고, 작업 공간 범위의 쓰기는 그
 *     프로젝트를 고치지 않는다. 대상 프로젝트별 확인(다른 창 잠금·같은 이름 등)은 정의의 준비 단계(executeWorkspaceWrite 의 prepare·recheck)가 한다.
 *     미러는 지금 코드에서 창 단위가 아니라 프로젝트 이름 단위(sessionService.mirrorSessions)다 — 미러로 연 프로젝트를 보는 창도
 *     사람은 다른 프로젝트를 만들고 열 수 있으므로 막지 않는다(「창 단위 미러」라는 상태는 없다).
 *   · 막는 것: 열린 프로젝트의 리소스가 바쁨(이름 변경·이동·삭제·로드 중 — readiness.resourceBusy). 그 작업이 작업 공간의 같은 재료
 *     (프로젝트 목록·폴더·물리 폴더 이름)를 움직이는 중일 수 있고, 잠깐이라 거절해도 다시 부르면 된다(안전한 쪽).
 */
export function blockedForWorkspaceWrite(w: AgentWriteReadiness): string | null {
  if (w.resourceBusy) return WRITE_REASON_BUSY;
  return null;
}

/**
 * 쓰기 가능 판정(③). 통과면 null. 대상 범위가 workspace 면 blockedForWorkspaceWrite.
 * 범위는 이 입력으로 정한다(정의의 scope 가 함수일 수 있음 — actionScopeOf). 범위가 workspace 로 정해진 호출은 targetScenes 를 보지 않는다.
 */
export function blockedForWrite<I, D>(def: ActionDef<I, unknown, D>, input: I, ctx: ActionContext<D>): string | null {
  const w = ctx.write;
  // 상태 모름(재료를 모으지 못함)은 두 범위 모두 막는다
  if (!w) return WRITE_REASON_UNKNOWN;
  if (actionScopeOf(def, input) === 'workspace') return blockedForWorkspaceWrite(w);
  if (!w.projectOpen) return WRITE_REASON_NO_PROJECT;
  if (w.readOnlyMirror) return WRITE_REASON_MIRROR;
  if (!w.lockMine) return w.lockFree === true ? WRITE_REASON_LOCK_PENDING : WRITE_REASON_LOCK;
  if (w.resourceBusy) return WRITE_REASON_BUSY;
  if (def.targetScenes && w.editingScenes.length > 0) {
    const targets = def.targetScenes(input, ctx);
    const hit = targets.find((t) => w.editingScenes.some((e) => e.type === t.type && e.name === t.name));
    if (hit) return editingSceneReason(hit.name);
  }
  return null;
}

/** 순수 판정. input 은 parse 를 통과한 값이어야 한다. */
export function judge<I, D>(
  def: ActionDef<I, unknown, D>,
  input: I,
  ctx: ActionContext<D>,
  mode: AgentPermissionMode,
): GateVerdict {
  // ① 닫힘
  const closed = closedReasonFor(def, resolveRecovery(def, input, ctx), ctx.platform);
  if (closed) return forbidden(closed);
  // ② 지금 할 수 있는가
  const available = def.available(ctx);
  if (available !== true) return forbidden(available);
  if (def.kind === 'read') return { verdict: 'allow' };
  const permKind = permissionKindOf(def.kind as ActionKind);
  // read 가 아닌데 권한 종류가 없으면(새 종류를 permissionKindOf 에 빠뜨림 등) 허용이 아니라 금지
  if (permKind === null) return forbidden(CLOSED_REASON_BAD_KIND);
  // ③ 쓰기 가능
  const blocked = blockedForWrite(def, input, ctx);
  if (blocked) return forbidden(blocked);
  // ④ 모드 — 연결 종류(ctx.connection)가 MCP 면 표의 「묻기」는 거부(덩어리 1 파트 1-3)
  switch (agentModeDecision(mode, permKind, ctx.connection)) {
    case 'allow':
      return { verdict: 'allow' };
    case 'preview':
      return { verdict: 'preview' };
    case 'ask':
      return { verdict: 'ask', kind: permKind, summary: def.describe(input, ctx) };
    default:
      return forbidden(agentModeDenyReason(mode, permKind, ctx.connection));
  }
}
