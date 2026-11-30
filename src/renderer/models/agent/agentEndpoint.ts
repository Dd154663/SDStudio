// AI 에이전트 A2 — 접속점(MCP tools/list·tools/call)에 등록부의 행동을 내놓는 규칙과 실행기.
//
// 노출 규칙: AGENT_ENDPOINT_KINDS 에 든 종류이고 닫히지 않은 행동만 목록에 나오고 부를 수 있다.
// A3 파트 3(2026-11-29): read·edit 를 연다(읽기 일곱 뒤에 쓰기 셋). delete·generate 는 닫혀 있다 — 목록에 없고,
// 부르면 모르는 도구와 같은 답이다.
//
// 실행 순서: 찾기(노출·열림) → parse(입력 검증) → judge → run(판정 preview 면 정의의 preview, 없으면 오류).
// ask(확인 모드)는 확인 창(파트 5)이 생길 때까지 실행하지 않고 NOT_YET_CONFIRMABLE 로 답한다.

import {
  ActionContext,
  ActionInputError,
  ActionKind,
  ActionRegistry,
  AgentPlatform,
  AnyActionDef,
} from './agentActions';
import { isActionOpen, judge } from './agentGate';
import type { AgentPermissionMode } from './agentPermission';

/** 접속점에 여는 행동 종류. */
export const AGENT_ENDPOINT_KINDS: readonly ActionKind[] = ['read', 'edit'];

export interface AgentToolResult {
  content: { type: 'text'; text: string }[];
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
}

export function toolError(message: string): AgentToolResult {
  return { content: [{ type: 'text', text: message }], isError: true };
}

export function unknownToolMessage(name: unknown): string {
  return `Unknown tool: ${String(name)}`;
}

/**
 * 확인 모드(ask)의 답 — 확인 창(A3 파트 5)이 생길 때까지만 쓰는 한 곳. 파트 5 에서 지운다.
 * 확인 없이 실행되면 안 되므로 그때까지 ask 는 실행하지 않는다.
 */
export const NOT_YET_CONFIRMABLE =
  '실행하지 않았습니다(아무것도 바뀌지 않음). 사용자가 SDStudio 의 권한 모드를 「확인」으로 두었는데, 확인 창은 아직 준비 중이라 실행할 수 없습니다. 사용자에게 SDStudio 의 환경설정 → 에이전트 → 권한에서 모드를 「편집 자동」이나 「계획」으로 바꿔 달라고 알려 주세요.';
export const NOT_YET_PREVIEWABLE = '이 작업의 미리보기(계획 모드)는 아직 지원하지 않습니다.';

/**
 * MCP annotations — 종류에서 계산(read 는 A0 와 같은 값·같은 순서).
 * edit: 읽기 전용 아님 / 파괴적 아님(고친 것은 되돌리기 한 번으로 돌아간다 — recovery 'undo') /
 *   멱등(같은 입력으로 다시 부르면 첫 호출이 바꾼 개정 번호와 맞지 않아 거부되고, 바뀔 것이 없던 호출은 다시 불러도 바뀔 것이 없다 —
 *   같은 입력의 반복이 더 바꾸는 것이 없다). 이 표시는 「edit 종류는 모두 revision 을 받아 대조한다」는 계약에 기댄다
 *   (agentGate.test.ts 가 등록부의 edit 정의마다 revision 필수를 확인한다).
 */
export function annotationsForKind(kind: ActionKind) {
  switch (kind) {
    case 'read':
      return { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
    case 'edit':
      return { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false };
    case 'delete':
      return { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false };
    default:
      return { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true };
  }
}

function exposed<D>(
  def: AnyActionDef<D>,
  platform: AgentPlatform,
  kinds: readonly ActionKind[],
): boolean {
  return kinds.includes(def.kind) && isActionOpen(def, platform);
}

/** tools/list 의 결과. 항목 모양·순서 = name·title·description·inputSchema·annotations(A0 와 같음). */
export function endpointToolList<D>(
  registry: ActionRegistry<D>,
  platform: AgentPlatform,
  kinds: readonly ActionKind[] = AGENT_ENDPOINT_KINDS,
) {
  return {
    tools: registry.defs
      .filter((d) => exposed(d, platform, kinds))
      .map((d) => ({
        name: d.name,
        title: d.title,
        description: d.description,
        inputSchema: d.inputSchema,
        annotations: { ...annotationsForKind(d.kind), title: d.title },
      })),
  };
}

/** 접속점에서 부를 수 있는 행동(노출 종류·열림). 없으면 undefined = 모르는 도구. */
export function findEndpointAction<D>(
  registry: ActionRegistry<D>,
  name: unknown,
  platform: AgentPlatform,
  kinds: readonly ActionKind[] = AGENT_ENDPOINT_KINDS,
): AnyActionDef<D> | undefined {
  const def = registry.find(name);
  return def && exposed(def, platform, kinds) ? def : undefined;
}

function failure(e: any): AgentToolResult {
  if (e instanceof ActionInputError) return toolError(e.message);
  return toolError(`도구를 실행하지 못했습니다: ${e?.message || String(e)}`);
}

/** tools/call 실행. 입력 오류·금지·처리 중 예외는 isError 결과(모델이 읽고 고칠 수 있게). */
export async function callEndpointAction<D>(
  registry: ActionRegistry<D>,
  name: unknown,
  args: unknown,
  ctx: ActionContext<D>,
  mode: AgentPermissionMode,
  kinds: readonly ActionKind[] = AGENT_ENDPOINT_KINDS,
): Promise<AgentToolResult> {
  const def = findEndpointAction(registry, name, ctx.platform, kinds);
  if (!def) return toolError(unknownToolMessage(name));
  try {
    const input = def.parse(args);
    const v = judge(def, input, ctx, mode);
    if (v.verdict === 'forbidden') return toolError(v.reason);
    if (v.verdict === 'ask') return toolError(NOT_YET_CONFIRMABLE);
    // 계획 모드: 정의에 미리보기가 있으면 그것(고치지 않고 바뀔 내용만), 없으면 종전 오류. ask 는 파트 5(확인 창)까지 오류 그대로.
    if (v.verdict === 'preview') {
      return def.preview ? ((await def.preview(input, ctx)) as AgentToolResult) : toolError(NOT_YET_PREVIEWABLE);
    }
    return (await def.run(input, ctx)) as AgentToolResult;
  } catch (e: any) {
    return failure(e);
  }
}
