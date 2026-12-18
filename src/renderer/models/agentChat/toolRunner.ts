// 앱 안 대화 — 모델이 요청한 도구를 앱 안에서 실행한다(MCP 다리와 같은 handleAgentToolCall·같은 관문).
// context 는 렌더러가 설정에서 채운다(MCP 와 달리 main 을 거치지 않음): 권한 모드·작성 방식·생성 맡기기 + connection 'in-app'.
// 모델이 보낸 내용은 도구 이름·인자로만 옮겨지고 context 에 닿지 않는다.

import { backend, isMobile } from '..';
import type { AgentSettings } from '../../../shared/agentSettings';
import { agentGenerationContextOf, effectiveAgentPermission, normalizeAgentSettings } from '../../../shared/agentSettings';
import type { AgentToolCallContext, AgentToolCallRequest } from '../../../shared/agentPreview';
import type { ActionRegistry, AgentPlatform } from '../agent/agentActions';
import { handleAgentToolCall } from '../agent/agentBridge';
import { endpointToolList } from '../agent/agentEndpoint';
import type { AgentToolResult } from '../agent/agentEndpoint';
import { AGENT_ACTIONS } from '../agent/agentReadTools';
import type { AgentReadDeps } from '../agent/agentReadTools';
import { agentRuntimeDeps } from '../agent/agentRuntime';
import { toolDefsFromEndpoint } from './providers';
import type { ToolDef } from './providers';

export type InAppToolRunner = (name: string, args: Record<string, unknown>, signal: AbortSignal) => Promise<AgentToolResult>;

export interface InAppToolRunnerDeps {
  /** 에이전트 설정 읽기 — null = 기능 없음(처음 값으로 읽는다) */
  readSettings: () => Promise<AgentSettings | null>;
  getDeps: () => AgentReadDeps;
  registry: ActionRegistry<AgentReadDeps>;
  platform: AgentPlatform;
  handle: typeof handleAgentToolCall;
  newCallId: () => string;
}

export function currentAgentPlatform(): AgentPlatform {
  return isMobile ? 'android' : 'desktop';
}

function defaultDeps(): InAppToolRunnerDeps {
  let seq = 0;
  return {
    readSettings: () => backend.agentSettings(),
    getDeps: agentRuntimeDeps,
    registry: AGENT_ACTIONS,
    platform: currentAgentPlatform(),
    handle: handleAgentToolCall,
    newCallId: () => `in-app-${Date.now().toString(36)}-${(seq += 1)}`,
  };
}

function errorResult(text: string): AgentToolResult {
  return { content: [{ type: 'text', text }], isError: true };
}

function isToolResult(v: unknown): v is AgentToolResult {
  return !!v && typeof v === 'object' && Array.isArray((v as AgentToolResult).content);
}

/** 설정에서 요청의 context 를 만든다(설정 null = 처음 값). */
export function inAppContextOf(settings: AgentSettings | null): AgentToolCallContext {
  const s = normalizeAgentSettings(settings);
  if (settings?.automationId) s.automationId = settings.automationId;
  return {
    permissionMode: effectiveAgentPermission(s),
    promptStyle: s.promptStyle,
    connection: 'in-app',
    generation: agentGenerationContextOf(s),
    projectScope: s.projectScope,
  };
}

export function createInAppToolRunner(overrides: Partial<InAppToolRunnerDeps> = {}): InAppToolRunner {
  const d: InAppToolRunnerDeps = { ...defaultDeps(), ...overrides };
  return async (name, args, signal) => {
    // 호출마다 지금의 설정을 읽는다(대화 중에 사람이 모드를 바꿀 수 있다).
    // 읽기에 실패하면 처음 값으로 풀지 않고 실행하지 않는다(사람이 고른 모드보다 느슨해지지 않게).
    let settings: AgentSettings | null;
    try {
      settings = await d.readSettings();
    } catch (e: any) {
      return errorResult(`Could not read SDStudio agent settings: ${e?.message || String(e)}`);
    }
    const request: AgentToolCallRequest = {
      id: d.newCallId(),
      method: 'tools/call',
      params: { name, arguments: args },
      context: inAppContextOf(settings),
    };
    const res = await d.handle(request, d.getDeps(), d.registry, signal, d.platform);
    if (!res.ok) return errorResult(res.error.message);
    return isToolResult(res.result) ? res.result : errorResult('The tool returned no result.');
  };
}

/** 지금 플랫폼에서 모델에게 줄 도구 목록. */
export function inAppToolDefs(
  registry: ActionRegistry<AgentReadDeps> = AGENT_ACTIONS,
  platform: AgentPlatform = currentAgentPlatform(),
): ToolDef[] {
  return toolDefsFromEndpoint(endpointToolList(registry, platform).tools);
}
