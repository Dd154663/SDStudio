// AI 에이전트 A0 — 읽기 전용 MCP 실험의 숨김 스위치·상수·IPC 계약 단일 출처(2026-11-27, 플랜 2026-11-27-agent-a0-readonly-mcp).
//
// 숨김 스위치: PC 에서 환경 변수 `SDSTUDIO_AGENT_PREVIEW=1` 을 주고 앱을 띄웠을 때만 기능이 「있다」
// (선례 = naiEndpoints.ts 의 SDSTUDIO_NAI_API_BASE). 스위치가 없으면 main 은 접속점을 열지 않고 아래 IPC 는
// 「없음」 상태만 답하며, 렌더러는 도구 호출 리스너를 등록하지 않고 환경설정 구역도 그리지 않는다.
// webpack EnvironmentPlugin 목록에 넣지 않는다(실행 시점 process.env 를 main 이 읽어야 한다).
// 순수 값·함수만 둔다(main·렌더러 공용, jest agentPreview 계열 테스트).

/** 숨김 스위치 환경 변수 이름(PC main 프로세스가 부팅 때 읽는다). */
export const AGENT_PREVIEW_ENV = 'SDSTUDIO_AGENT_PREVIEW';

/** 스위치 판정 — 값이 정확히 `1`(앞뒤 공백 허용)일 때만 켜짐. */
export function isAgentPreviewEnabled(env: Record<string, string | undefined> | undefined): boolean {
  const raw = env?.[AGENT_PREVIEW_ENV];
  return typeof raw === 'string' && raw.trim() === '1';
}

/**
 * 접속점 고정 포트. 사용 중이면 다른 포트로 바꾸지 않고 「열지 못함」으로 알린다(클라이언트 설정이 주소를 기억하므로).
 * 39217: IANA 동적 범위(49152~, Windows·macOS 의 임시 포트 범위) 밖이라 OS 가 나가는 연결에 임의로 배정하지 않고,
 * BACnet(47808 부터 순서대로 쓰는 관례)·WinRM(47001) 등 흔히 쓰는 포트와 떨어져 있다.
 */
export const AGENT_MCP_PORT = 39217;
/** 접속점 경로(이 경로만 받는다). */
export const AGENT_MCP_PATH = '/mcp';
/** 루프백 주소 — 이 주소에만 listen 한다. */
export const AGENT_MCP_HOST = '127.0.0.1';

/** 접속 주소(클라이언트에 알려 줄 것). */
export function agentMcpUrl(port: number = AGENT_MCP_PORT): string {
  return `http://${AGENT_MCP_HOST}:${port}${AGENT_MCP_PATH}`;
}

/** Claude Code 연결 명령(code.claude.com/docs/en/mcp 의 `claude mcp add --transport http <name> <url> --header ...` 형식). */
export function claudeCodeAddCommand(url: string, token: string): string {
  return `claude mcp add --transport http sdstudio ${url} --header "Authorization: Bearer ${token}"`;
}

/** 대상 창이 도구 호출에 답해야 하는 시간(ms). 넘으면 MCP 오류 결과. */
export const AGENT_TOOL_CALL_TIMEOUT_MS = 30_000;

/** 렌더러 ↔ main IPC 채널(preload Channels 에 등록). */
export const AGENT_CHANNEL = {
  /** 렌더러 → main: 상태 조회 → AgentStatus */
  status: 'agent-status',
  /** 렌더러 → main: 켜기/끄기(인자 boolean) → AgentStatus */
  setEnabled: 'agent-set-enabled',
  /** 렌더러 → main: 토큰 다시 만들기 → AgentStatus */
  regenerateToken: 'agent-regenerate-token',
  /** 렌더러 → main: 연결 정보(주소 + 토큰) → AgentConnectionInfo | null */
  connectionInfo: 'agent-connection-info',
  /** 렌더러 → main: 이 창의 도구 다리가 준비됨(대상 창 후보로 등록) */
  bridgeReady: 'agent-bridge-ready',
  /** main → 렌더러: 도구 호출(AgentToolCallRequest) */
  toolCall: 'agent-tool-call',
  /** 렌더러 → main: 도구 호출 응답(AgentToolCallResponse) */
  toolResult: 'agent-tool-result',
  /** 렌더러 → main: Claude 데스크톱 확장(.mcpb) 파일을 만들어 연다 → AgentDesktopExtensionResult */
  createDesktopExtension: 'agent-create-desktop-extension',
} as const;

/** 접속점 상태(토큰 값은 싣지 않는다). */
export type AgentServerState = 'off' | 'on' | 'error';

export interface AgentStatus {
  /** 숨김 스위치가 켜져 기능이 존재하는가. false 면 나머지 값은 의미 없음. */
  available: boolean;
  /** 사용자가 켜 두었는가(저장된 값). */
  enabled: boolean;
  /** 실제 접속점 상태. */
  state: AgentServerState;
  /** 접속 주소(available 일 때). */
  url?: string;
  port?: number;
  /** 열지 못한 사유(state 'error'). */
  error?: string;
  /** 토큰이 만들어져 있는가(값은 connectionInfo 로만). */
  hasToken?: boolean;
}

export const AGENT_UNAVAILABLE_STATUS: AgentStatus = Object.freeze({
  available: false,
  enabled: false,
  state: 'off',
}) as AgentStatus;

export interface AgentConnectionInfo {
  url: string;
  token: string;
}

/** main → 렌더러 도구 호출. method 는 MCP 메서드 이름 그대로. */
export interface AgentToolCallRequest {
  id: string;
  method: 'tools/list' | 'tools/call';
  params?: { name?: unknown; arguments?: unknown };
}

/** 렌더러 → main 응답. ok=false 는 프로토콜 오류(JSON-RPC error 로 바뀐다 — 모르는 도구 등). */
export type AgentToolCallResponse =
  | { id: string; ok: true; result: unknown }
  | { id: string; ok: false; error: { code: number; message: string } };

/** Claude 데스크톱 확장(.mcpb) 만들기 결과(연결 실험). opened=false 면 파일 탐색기에서 파일을 보여 줬다. */
export type AgentDesktopExtensionResult =
  | { ok: true; filePath: string; opened: boolean }
  | { ok: false; error: string };
