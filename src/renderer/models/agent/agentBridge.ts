// AI 에이전트 A0 — main 에서 온 도구 호출을 받아 읽기 도구로 돌리고 답을 돌려보내는 다리.
//
// 등록 조건: PC(isMobile 아님) + main 이 「있음」(숨김 스위치 SDSTUDIO_AGENT_PREVIEW=1)일 때만 리스너를 건다.
// 스위치가 없으면 상태 조회 한 번(main 이 「없음」을 답함) 말고는 아무것도 하지 않는다. Android·웹은 상태 조회도 하지 않는다.

import type {
  AgentStatus,
  AgentToolCallRequest,
  AgentToolCallResponse,
} from '../../../shared/agentPreview';
import { isAgentToolName, listAgentTools, runAgentTool } from './agentReadTools';
import type { AgentReadDeps } from './agentReadTools';

export interface AgentBridgeBackend {
  agentStatus(): Promise<AgentStatus>;
  agentBridgeReady(): Promise<void>;
  onAgentToolCall(callback: (request: AgentToolCallRequest) => void): () => void;
  agentSendToolResult(response: AgentToolCallResponse): Promise<void>;
}

/** 요청 하나 처리(테스트에서 직접 부른다). */
export async function handleAgentToolCall(
  request: AgentToolCallRequest,
  deps: AgentReadDeps,
): Promise<AgentToolCallResponse> {
  const id = request.id;
  if (request.method === 'tools/list') return { id, ok: true, result: listAgentTools() };
  if (request.method === 'tools/call') {
    const name = request.params?.name;
    if (!isAgentToolName(name)) {
      return { id, ok: false, error: { code: -32602, message: `Unknown tool: ${String(name)}` } };
    }
    return { id, ok: true, result: await runAgentTool(name, request.params?.arguments, deps) };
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
  const off = opts.backend.onAgentToolCall((request) => {
    if (!request || typeof request.id !== 'string') return;
    void (async () => {
      let response: AgentToolCallResponse;
      try {
        response = await handleAgentToolCall(request, opts.getDeps());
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
      await opts.backend.agentSendToolResult(response).catch(() => {});
    })();
  });
  stopCurrent = off;
  await opts.backend.agentBridgeReady().catch(() => {});
  return true;
}

/** 테스트용 — 다리를 내린다. */
export function stopAgentBridgeForTest(): void {
  stopCurrent?.();
  stopCurrent = null;
}
