// AI 에이전트 A0 — main 에서 온 도구 호출을 받아 등록부의 도구(읽기·A3 파트 3 부터 쓰기)로 돌리고 답을 돌려보내는 다리.
//
// 등록 조건: PC(isMobile 아님) + main 이 「있음」(끄는 스위치 SDSTUDIO_AGENT_PREVIEW=0 으로 끄지 않았을 때)일 때만 리스너를 건다.
// 스위치가 없으면 상태 조회 한 번(main 이 「없음」을 답함) 말고는 아무것도 하지 않는다. Android·웹은 상태 조회도 하지 않는다.

import type {
  AgentStatus,
  AgentToolCallCancel,
  AgentToolCallRequest,
  AgentToolCallResponse,
} from '../../../shared/agentPreview';
import type { ActionRegistry, AgentPlatform } from './agentActions';
import {
  callEndpointAction,
  endpointToolList,
  findEndpointAction,
  unknownToolMessage,
} from './agentEndpoint';
import {
  normalizeAgentConnectionKind,
  normalizeAgentGenerationContext,
  runtimeAgentPermissionMode,
} from '../../../shared/agentSettings';
import { normalizeAgentProjectScope } from '../../../shared/agentSettings';
import type { AgentConnectionKind, AgentGenerationContext, AgentProjectScope } from '../../../shared/agentSettings';
import { humanIgnoringContext } from './agentHumanIgnore';
import { projectScopedDeps } from './agentProjectScope';
import type { AgentPermissionMode } from './agentPermission';
import { AGENT_ACTIONS } from './agentReadTools';
import type { AgentReadDeps } from './agentReadTools';
import { normalizePromptStyleMode } from './promptStyleCheck';
import type { PromptStyleMode } from './promptStyleCheck';

export interface AgentBridgeBackend {
  agentStatus(): Promise<AgentStatus>;
  agentBridgeReady(): Promise<void>;
  onAgentToolCall(callback: (request: AgentToolCallRequest) => void): () => void;
  agentSendToolResult(response: AgentToolCallResponse): Promise<void>;
  /** main 이 포기한 호출의 취소(A3 파트 5). 없으면(옛 배선·테스트) 취소를 받지 않는다. */
  onAgentToolCancel?(callback: (cancel: AgentToolCallCancel) => void): () => void;
}

/**
 * 요청의 context(main 이 사람이 고른 설정을 싣는 칸 — A3 파트 1)에서 권한 모드·작성 방식을 꺼낸다.
 * 없거나 객체가 아니거나 값이 이상하면 처음 값(정규화).
 * context 는 main 이 채운다: 접속점(MCP)에서 들어온 요청의 내용은 params.name·arguments 로만 옮겨지고 이 칸에 닿지 않는다.
 */
export function contextSettingsOf(request: Pick<AgentToolCallRequest, 'context'>): {
  mode: AgentPermissionMode;
  promptStyle: PromptStyleMode;
  /** 연결 종류(덩어리 1 파트 1-3) — main 이 실은 값이 'mcp'·'in-app' 일 때만, 아니면 없음(판정표 그대로) */
  connection?: AgentConnectionKind;
  /** 생성 맡기기(시작 도구 묶음 2026-12-06) — main 이 실은 칸이 객체일 때만(칸마다 정규화), 아니면 없음(= 스위치 꺼짐) */
  generation?: AgentGenerationContext;
  /** 프로젝트 열람 범위(2026-12-13). 칸이 없거나 모르는 값이면 전체 */
  projectScope: AgentProjectScope;
} {
  const raw: unknown = request.context;
  const c = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const connection = normalizeAgentConnectionKind(c.connection);
  const generation = normalizeAgentGenerationContext(c.generation);
  return {
    mode: runtimeAgentPermissionMode(c.permissionMode),
    promptStyle: normalizePromptStyleMode(c.promptStyle),
    ...(connection ? { connection } : {}),
    ...(generation ? { generation } : {}),
    projectScope: normalizeAgentProjectScope(c.projectScope),
  };
}

/**
 * 요청 하나 처리(테스트에서 직접 부른다). registry 는 테스트 전용 등록부를 넣을 때만 — 기본은 실제 등록부.
 * 노출 규칙(AGENT_ENDPOINT_KINDS)에 들지 않는 행동은 목록에 없고, 부르면 모르는 도구(-32602)와 같은 답.
 * 플랫폼: MCP 다리는 PC 에서만 걸리므로 처음 값 desktop. 앱 안 대화(models/agentChat/toolRunner)는 지금 플랫폼을 넘긴다.
 * 권한 모드·작성 방식은 요청의 context(contextSettingsOf).
 * signal(선택, A3 파트 5) = 그 호출의 취소 신호(main 의 취소 채널). 확인 실행기는 deps.confirm(실제 앱 = models/agentConfirmApp).
 */
export async function handleAgentToolCall(
  request: AgentToolCallRequest,
  deps: AgentReadDeps,
  registry: ActionRegistry<AgentReadDeps> = AGENT_ACTIONS,
  signal?: AbortSignal,
  platform: AgentPlatform = 'desktop',
): Promise<AgentToolCallResponse> {
  const id = request.id;
  if (request.method === 'tools/list') return { id, ok: true, result: endpointToolList(registry, platform) };
  if (request.method === 'tools/call') {
    const name = request.params?.name;
    const def = findEndpointAction(registry, name, platform);
    if (!def) {
      return { id, ok: false, error: { code: -32602, message: unknownToolMessage(name) } };
    }
    // 쓰기 종류만 쓰기 가능 판정 재료를 모은다(잠금 조회가 비동기 — 읽기 호출마다 하지 않는다).
    const write = def.kind !== 'read' && deps.writer ? await deps.writer.readiness().catch(() => undefined) : undefined;
    const { mode, promptStyle, connection, generation, projectScope } = contextSettingsOf(request);
    // 「권한 무시」 모드면 사람 쪽 재료를 「없음」으로 바꿔 끼운다(삭제 종류는 그대로 — agentHumanIgnore.ts). 두 입구가 모두 여기를 지난다.
    // 프로젝트 열람 범위는 권한 모드와 따로 끼운다(「권한 무시」도 넘지 못한다. agentProjectScope.ts)
    const ctx = humanIgnoringContext(def.kind, mode, {
      platform,
      deps: projectScopedDeps(deps, projectScope),
      ...(write ? { write } : {}),
      promptStyle,
      ...(connection ? { connection } : {}),
      ...(connection === 'mcp' && name === 'job_status' && request.hostGeneration
        ? { hostGeneration: request.hostGeneration } : {}),
      ...(generation ? { generation } : {}),
      ...(deps.confirm ? { confirm: deps.confirm } : {}),
      ...(signal ? { signal } : {}),
    });
    return {
      id,
      ok: true,
      result: await callEndpointAction(registry, name, request.params?.arguments, ctx, mode),
    };
  }
  return { id, ok: false, error: { code: -32601, message: 'Method not found' } };
}

let stopCurrent: (() => void) | null = null;

/**
 * 다리를 켠다. 등록했으면 true. 이미 켜져 있으면 다시 걸지 않는다.
 * getDeps 는 호출이 올 때마다 부른다(그 순간의 열린 프로젝트를 본다).
 */
export async function startAgentBridge(opts: {
  backend: AgentBridgeBackend;
  isMobile: boolean;
  getDeps: () => AgentReadDeps;
}): Promise<boolean> {
  if (opts.isMobile) return false;
  if (stopCurrent) return true;
  let status: AgentStatus | undefined;
  try {
    status = await opts.backend.agentStatus();
  } catch {
    return false;
  }
  if (!status?.available) return false;
  if (stopCurrent) return true;
  // 처리 중인 호출의 취소 신호(호출 id → 신호). 답을 보내면 지운다 — 늦게 온 취소는 찾을 것이 없어 아무 일도 하지 않는다.
  const active: Record<string, AbortController> = Object.create(null);
  const offCancel =
    opts.backend.onAgentToolCancel?.((cancel) => {
      const id = cancel && typeof cancel.id === 'string' ? cancel.id : undefined;
      if (id !== undefined && id in active) active[id].abort();
    }) ?? (() => {});
  const offCall = opts.backend.onAgentToolCall((request) => {
    if (!request || typeof request.id !== 'string') return;
    const id = request.id;
    const controller = new AbortController();
    active[id] = controller;
    void (async () => {
      let response: AgentToolCallResponse;
      try {
        response = await handleAgentToolCall(request, opts.getDeps(), AGENT_ACTIONS, controller.signal);
      } catch (e: any) {
        response = {
          id: request.id,
          ok: true,
          result: {
            content: [{ type: 'text', text: `도구를 실행하지 못했습니다: ${e?.message || String(e)}` }],
            isError: true,
          },
        };
      }
      if (active[id] === controller) delete active[id];
      // 화면 전용 상세(detail)는 바깥 호스트로 보내지 않는다 — 앱 안 대화만 읽는 칸
      const sent = response as { result?: { detail?: unknown } };
      if (sent.result && typeof sent.result === 'object' && 'detail' in sent.result) {
        const { detail: _d, ...rest } = sent.result;
        sent.result = rest;
      }
      await opts.backend.agentSendToolResult(response).catch(() => {});
    })();
  });
  stopCurrent = () => {
    offCall();
    offCancel();
  };
  await opts.backend.agentBridgeReady().catch(() => {});
  return true;
}

/** 테스트용 — 다리를 내린다. */
export function stopAgentBridgeForTest(): void {
  stopCurrent?.();
  stopCurrent = null;
}
