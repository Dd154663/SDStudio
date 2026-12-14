// AI 에이전트 A2 — 접속점(MCP tools/list·tools/call)에 등록부의 행동을 내놓는 규칙과 실행기.
//
// 노출 규칙: AGENT_ENDPOINT_KINDS 에 든 종류이고 닫히지 않은 행동만 목록에 나오고 부를 수 있다.
// A3 파트 3(2026-11-29): read·edit 를 연다(읽기 일곱 뒤에 쓰기 셋). 덩어리 1 파트 1-3(2026-12-02): delete 를 연다
// (파괴적 표시 destructiveHint). 시작 도구 묶음(2026-12-06): generate 를 연다(queue_run — 스위치·권한 모드로 거른다).
//
// 실행 순서: 찾기(노출·열림) → parse(입력 검증) → judge → run(판정 preview 면 정의의 preview, 없으면 오류).
// ask(확인 모드, A3 파트 5): 정의의 preview → 거부면 묻지 않고 그 거부 → 통과면 ctx.confirm(확인 창) → 「허용」이면 run.
//   확인 실행기(ctx.confirm)나 preview 가 없으면 실행하지 않는다(CONFIRM_UNAVAILABLE) — 확인 없이 실행되는 길은 없다.
// 취소(ctx.signal): 시작 때·확인 뒤에 보고, 쓰기 도구는 executeWrite 의 동기 구간에서 한 번 더 본다.

import {
  ActionAnnotationKey,
  ActionContext,
  ActionInputError,
  ActionKind,
  ActionRegistry,
  AgentPlatform,
  AnyActionDef,
} from './agentActions';
import {
  buildAgentConfirmText,
  CONFIRM_BUSY,
  CONFIRM_CANCELLED,
  CONFIRM_DENIED,
  CONFIRM_UNAVAILABLE,
  confirmTimeoutText,
} from './agentConfirm';
import { isActionOpen, judge } from './agentGate';
import type { AgentPermissionMode } from './agentPermission';
import { rememberIssuedRevisions } from './agentRevision';

/**
 * 접속점에 여는 행동 종류. delete 는 덩어리 1 파트 1-3(씬 삭제 — 휴지통행)에서 열었다. create(만들기)는 묶음 3 파트 3-2 에서 열었다
 * (그 종류의 도구는 뒤 파트에서 등록). reserve(생성 예약 넣기·빼기 — queue_edit)는 묶음 4 에서 열었다. generate(생성 시작·멈춤 —
 * queue_run)는 시작 도구 묶음(2026-12-06)에서 열었다 — 늘 목록에 있고, 사용자의 「생성 맡기기」 스위치(정의의 available)와 권한 모드
 * (표의 anlas 줄 — 자동에서만)가 거른다.
 */
export const AGENT_ENDPOINT_KINDS: readonly ActionKind[] = ['read', 'edit', 'delete', 'create', 'reserve', 'generate'];

/** 결과의 글 블록 */
export interface AgentToolTextContent {
  type: 'text';
  text: string;
}

/**
 * 결과의 그림 블록(MCP ImageContent — 묶음 5 파트 1 image_view). data = 접두사 없는 base64.
 * 그림 데이터는 structuredContent·글 블록·「최근 한 일」 기록에 넣지 않는다(개정 번호 기억도 글 블록만 읽는다).
 */
export interface AgentToolImageContent {
  type: 'image';
  data: string;
  mimeType: string;
  /** 그림 블록에는 글이 없다(content[i].text 를 읽는 곳은 undefined 를 받는다 — 글 블록인지 type 으로 가린 뒤 쓴다) */
  text?: never;
}

export interface AgentToolResult {
  content: (AgentToolTextContent | AgentToolImageContent)[];
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
  /**
   * 화면 전용 상세(2026-12-14 토큰 줄이기) — 편집 결과의 전/후 글이 든 원래 결과 글. 모델에게 가는 것은 content 뿐이고
   * (전/후 글을 뺀 모양), 이 칸은 앱 안 대화의 편집 카드만 읽는다. 바깥 호스트(MCP)로는 보내지 않는다(agentBridge 가 뗀다).
   */
  detail?: string;
}

export function toolError(message: string): AgentToolResult {
  return { content: [{ type: 'text', text: message }], isError: true };
}

export function unknownToolMessage(name: unknown): string {
  return `Unknown tool: ${String(name)}`;
}

export const NOT_YET_PREVIEWABLE = '이 작업의 미리보기(계획 모드)는 아직 지원하지 않습니다.';

/**
 * MCP annotations — 종류에서 계산(read 는 A0 와 같은 값·같은 순서).
 * edit: 읽기 전용 아님 / 파괴적 아님(고친 것은 되돌리기 한 번으로 돌아간다 — recovery 'undo') /
 *   멱등(같은 입력으로 다시 부르면 첫 호출이 바꾼 개정 번호와 맞지 않아 거부되고, 바뀔 것이 없던 호출은 다시 불러도 바뀔 것이 없다 —
 *   같은 입력의 반복이 더 바꾸는 것이 없다). 이 표시는 「edit 종류는 모두 revision 을 받아 대조한다」는 계약에 기댄다
 *   (agentGate.test.ts 가 등록부의 edit 정의마다 revision 필수를 확인한다 — 종류 'edit' 만 거른다).
 * create(묶음 3 파트 3-2): 읽기 전용 아님 / 파괴적 아님(아무것도 지우거나 덮지 않음) / 멱등 아님(같은 호출을 다시 보내면 두 번째는
 *   이름 충돌로 거절되겠지만, 만들기는 개정 번호 대조가 없어 MCP 뜻의 멱등이라고 적지 않는다). revision 필수 계약은 create 에 걸지 않는다.
 * reserve(묶음 4): 읽기 전용 아님 / 파괴적 아님(씬·파일을 바꾸지 않고, 빼기도 자기가 넣은 예약만) / 멱등 아님(같은 넣기를 다시 보내면
 *   예약이 한 번 더 들어간다) / 닫힌 세계(생성을 시작하지 않으므로 바깥 서비스에 닿지 않는다). revision 필수 계약은 걸지 않는다.
 * generate(시작 도구 묶음 — queue_run): 따로 갈래를 두지 않고 기본값 — 읽기 전용 아님 / 파괴적 아님 / 멱등 아님 / 열린 세계(바깥 서비스
 *   NovelAI 에 생성 요청이 나간다).
 */
export function annotationsForKind(kind: ActionKind): Record<ActionAnnotationKey, boolean> {
  switch (kind) {
    case 'read':
      return { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
    case 'edit':
      return { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false };
    case 'delete':
      return { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false };
    case 'create':
      return { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };
    case 'reserve':
      return { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };
    default:
      return { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true };
  }
}

/**
 * 정의 하나의 annotations — 종류의 값(annotationsForKind)에 정의의 annotations 칸을 덮는다(칸 순서는 종류의 값 그대로).
 * 칸이 없는 정의는 annotationsForKind 와 같다. 덮어쓰기는 조심스러운 쪽만 허용된다(등록 검사 validateActionDef).
 */
export function annotationsForDef(def: Pick<AnyActionDef<unknown>, 'kind' | 'annotations'>): Record<ActionAnnotationKey, boolean> {
  return def.annotations ? { ...annotationsForKind(def.kind), ...def.annotations } : annotationsForKind(def.kind);
}

function exposed<D>(
  def: AnyActionDef<D>,
  platform: AgentPlatform,
  kinds: readonly ActionKind[],
): boolean {
  return kinds.includes(def.kind) && isActionOpen(def, platform);
}

/**
 * tools/list 에 실을 때 어디서나 빼는 키워드 — 길이·범위(검사는 각 도구의 parse 가 하고, 어기면 사유를 답한다)와
 * additionalProperties(2026-12-14 — 상한 40,000 이 모자라 SPEC 이 미리 정해 둔 첫 순서대로 뺌. 모르는 칸은 readArgs 가
 * 사유와 함께 거절하므로 동작은 그대로다. 도구 정의의 원본 스키마에는 그대로 둔다).
 */
const SLIM_DROPPED_KEYWORDS: readonly string[] = ['minLength', 'maxLength', 'minimum', 'minItems', 'additionalProperties'];
/** maximum 을 남기는 속성 이름 — 모델이 호출을 나누거나 값을 고를 때 읽는 한계(쪽 크기·기다리는 초·자리 번호). */
const SLIM_KEEPS_MAXIMUM: readonly string[] = ['limit', 'waitSeconds', 'index'];

/**
 * tools/list 에 싣는 입력 스키마(2026-12-05 사용자 결정 — 상한 다시 보기).
 * 정의의 inputSchema 는 그대로 두고, 실을 때만 길이·범위 값을 골라 뺀다: minLength·maxLength·minimum·minItems 는 어디서나,
 * maximum 은 limit·waitSeconds·index 가 아닌 속성에서. maxItems(한 호출에 넣을 수 있는 개수 — 모델이 호출을 나누는 기준)와
 * 이름·형·enum·required·설명은 그대로다. properties 의 키는 속성 이름이라 키워드로 보지 않는다.
 * 뺀 값의 검사는 각 도구의 parse 에 그대로 있다(스키마는 실행 때 검사에 쓰이지 않는다).
 */
export function slimInputSchema(schema: unknown, propertyName?: string): unknown {
  if (!schema || typeof schema !== 'object' || Array.isArray(schema)) return schema;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(schema as Record<string, unknown>)) {
    if (SLIM_DROPPED_KEYWORDS.includes(key)) continue;
    if (key === 'maximum' && !(propertyName !== undefined && SLIM_KEEPS_MAXIMUM.includes(propertyName))) continue;
    if (key === 'properties' && value && typeof value === 'object' && !Array.isArray(value)) {
      const props: Record<string, unknown> = {};
      for (const [name, child] of Object.entries(value as Record<string, unknown>)) props[name] = slimInputSchema(child, name);
      out[key] = props;
    } else if (key === 'items') {
      out[key] = slimInputSchema(value);
    } else {
      out[key] = value;
    }
  }
  return out;
}

/**
 * tools/list 의 결과. 항목 모양·순서 = name·title·description·inputSchema·annotations(A0 와 같음).
 * inputSchema 는 slimInputSchema 를 거친 것(길이·범위 값을 골라 뺌)이다.
 */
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
        inputSchema: slimInputSchema(d.inputSchema) as Record<string, unknown>,
        annotations: { ...annotationsForDef(d), title: d.title },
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

/**
 * 확인 모드(ask) — 미리보기 → 확인 → 허용이면 run. 미리보기가 거부(isError)면 사람에게 묻지 않고 그대로 답한다.
 * 확인 실행기·미리보기가 없으면 실행하지 않는다.
 */
async function confirmThenRun<D>(
  def: AnyActionDef<D>,
  input: unknown,
  ctx: ActionContext<D>,
  summary: string,
): Promise<AgentToolResult> {
  if (!ctx.confirm || !def.preview) return toolError(CONFIRM_UNAVAILABLE);
  const preview = (await def.preview(input, ctx)) as AgentToolResult;
  if (!preview || preview.isError) return preview ?? toolError(CONFIRM_UNAVAILABLE);
  if (ctx.signal?.aborted) return toolError(CONFIRM_CANCELLED);
  const text = buildAgentConfirmText({ tool: def.name, summary, preview: preview.structuredContent });
  const answer = await ctx.confirm({
    tool: def.name,
    title: def.title,
    summary,
    text,
    ...(ctx.signal ? { signal: ctx.signal } : {}),
  });
  switch (answer) {
    case 'allow':
      // 허용과 취소가 겹치면 취소가 이긴다(쓰기 도구는 executeWrite 의 동기 구간에서 한 번 더 본다)
      if (ctx.signal?.aborted) return toolError(CONFIRM_CANCELLED);
      return (await def.run(input, ctx)) as AgentToolResult;
    case 'deny':
      return toolError(CONFIRM_DENIED);
    case 'timeout':
      return toolError(confirmTimeoutText());
    case 'busy':
      return toolError(CONFIRM_BUSY);
    case 'cancelled':
      return toolError(CONFIRM_CANCELLED);
    default:
      return toolError(CONFIRM_UNAVAILABLE);
  }
}

/** 글 결과가 JSON 객체 하나면 그 객체(structuredContent 가 없는 결과의 번호 모으기용), 아니면 undefined. 그림 블록은 읽지 않는다. */
function jsonObjectOf(text: unknown): unknown {
  if (typeof text !== 'string' || !text.startsWith('{')) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/**
 * 에이전트에게 나가는 결과의 개정 번호를 기억한다("last_read" 의 재료 — agentRevisionMemory). 직렬화 전의 structuredContent 에서
 * 모으고, 없으면 JSON 글 결과를 읽는다. 기록이 실패해도 도구 결과에는 영향이 없다.
 */
function noteIssuedRevisionsOf(result: AgentToolResult | undefined): void {
  try {
    if (!result) return;
    const sources = result.structuredContent
      ? [result.structuredContent]
      : (result.content ?? []).map((c) => (c?.type === 'text' ? jsonObjectOf(c.text) : undefined));
    for (const source of sources) rememberIssuedRevisions(source);
    // 화면 전용 상세에만 남은 번호도 기억한다(모델에게 준 것보다 많을 수는 있어도 적지는 않게)
    if (typeof result.detail === 'string') rememberIssuedRevisions(jsonObjectOf(result.detail));
  } catch {
    /* 기록 실패는 도구 결과와 무관 */
  }
}

/**
 * tools/call 실행. 입력 오류·금지·처리 중 예외는 isError 결과(모델이 읽고 고칠 수 있게).
 * 결과(읽기·쓰기·미리보기·거부 모두)가 나가기 전에 그 안의 개정 번호를 기억한다 — 결과가 에이전트에게 나가는 한 지점.
 */
export async function callEndpointAction<D>(
  registry: ActionRegistry<D>,
  name: unknown,
  args: unknown,
  ctx: ActionContext<D>,
  mode: AgentPermissionMode,
  kinds: readonly ActionKind[] = AGENT_ENDPOINT_KINDS,
): Promise<AgentToolResult> {
  const result = await runEndpointAction(registry, name, args, ctx, mode, kinds);
  noteIssuedRevisionsOf(result);
  return result;
}

async function runEndpointAction<D>(
  registry: ActionRegistry<D>,
  name: unknown,
  args: unknown,
  ctx: ActionContext<D>,
  mode: AgentPermissionMode,
  kinds: readonly ActionKind[],
): Promise<AgentToolResult> {
  const def = findEndpointAction(registry, name, ctx.platform, kinds);
  if (!def) return toolError(unknownToolMessage(name));
  // 호출한 쪽이 이미 포기한 호출(main 의 취소)은 시작하지 않는다
  if (ctx.signal?.aborted) return toolError(CONFIRM_CANCELLED);
  try {
    const input = def.parse(args);
    const v = judge(def, input, ctx, mode);
    if (v.verdict === 'forbidden') return toolError(v.reason);
    if (v.verdict === 'ask') return await confirmThenRun(def, input, ctx, v.summary);
    // 계획 모드: 정의에 미리보기가 있으면 그것(고치지 않고 바뀔 내용만), 없으면 종전 오류.
    if (v.verdict === 'preview') {
      return def.preview ? ((await def.preview(input, ctx)) as AgentToolResult) : toolError(NOT_YET_PREVIEWABLE);
    }
    return (await def.run(input, ctx)) as AgentToolResult;
  } catch (e: any) {
    return failure(e);
  }
}
