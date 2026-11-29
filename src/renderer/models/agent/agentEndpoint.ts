// AI 에이전트 A2 — 접속점(MCP tools/list·tools/call)에 등록부의 행동을 내놓는 규칙과 실행기.
//
// 노출 규칙: AGENT_ENDPOINT_KINDS 에 든 종류이고 닫히지 않은 행동만 목록에 나오고 부를 수 있다.
// 지금은 read 만 — 쓰기 종류가 등록부에 있어도 목록에 없고, 부르면 모르는 도구와 같은 답이다.
// A3 에서 이 상수만 고쳐 쓰기를 연다(그때 ask·preview 처리도 함께 — 지금은 실행하지 않고 오류로 답한다).
//
// 실행 순서: 찾기(노출·열림) → parse(입력 검증) → judge → run(판정 preview 면 정의의 preview, 없으면 오류).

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
export const AGENT_ENDPOINT_KINDS: readonly ActionKind[] = ['read'];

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

export const NOT_YET_CONFIRMABLE =
  '이 작업은 사람의 확인이 필요한데 아직 확인 창이 없어 실행하지 않았습니다. 사용자가 SDStudio 에서 직접 해야 합니다.';
export const NOT_YET_PREVIEWABLE = '이 작업의 미리보기(계획 모드)는 아직 지원하지 않습니다.';

/** MCP annotations — 종류에서 계산(read 는 A0 와 같은 값·같은 순서). */
export function annotationsForKind(kind: ActionKind) {
  switch (kind) {
    case 'read':
      return { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
    case 'edit':
      return { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };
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
    // 계획 모드: 정의에 미리보기가 있으면 그것(고치지 않고 바뀔 내용만), 없으면 종전 오류. ask 는 A3(확인 창)까지 오류 그대로.
    if (v.verdict === 'preview') {
      return def.preview ? ((await def.preview(input, ctx)) as AgentToolResult) : toolError(NOT_YET_PREVIEWABLE);
    }
    return (await def.run(input, ctx)) as AgentToolResult;
  } catch (e: any) {
    return failure(e);
  }
}
