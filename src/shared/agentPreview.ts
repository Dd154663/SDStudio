// AI 에이전트 A0 — MCP 연결의 끄는 스위치·상수·IPC 계약 단일 출처(2026-11-27, 플랜 2026-11-27-agent-a0-readonly-mcp).
//
// 스위치(2026-12-13 사용자 결정: 에이전트를 일반 사용자에게 연다): PC 에서는 기능이 처음부터 「있다」. 환경 변수
// `SDSTUDIO_AGENT_PREVIEW=0` 을 주고 앱을 띄우면 끈다(문제가 생겼을 때 통째로 끄는 길. 그 전에는 `=1` 일 때만 켜지는 숨김 스위치였다).
// 기능이 「있다」고 해서 접속점이 열리는 것은 아니다. 접속점은 사용자가 설정 화면에서 「연결 켜기」를 켰을 때만 연다.
// 꺼 두면 main 은 접속점을 열지 않고 아래 IPC 는 「없음」 상태만 답하며, 렌더러는 도구 호출 리스너를 등록하지 않고
// 환경설정 구역도 그리지 않는다.
// webpack EnvironmentPlugin 목록에 넣지 않는다(실행 시점 process.env 를 main 이 읽어야 한다).
// 순수 값·함수만 둔다(main·렌더러 공용, jest agentPreview 계열 테스트).

import type { AgentConnectionKind, AgentGenerationContext, AgentProjectScope, AgentSettings } from './agentSettings';

/** 끄는 스위치의 환경 변수 이름(PC main 프로세스가 부팅 때 읽는다). */
export const AGENT_PREVIEW_ENV = 'SDSTUDIO_AGENT_PREVIEW';

/** 기능이 있는가. 값이 정확히 `0`(앞뒤 공백 허용)일 때만 꺼짐, 그 밖(값 없음 포함)은 켜짐. */
export function isAgentPreviewEnabled(env: Record<string, string | undefined> | undefined): boolean {
  const raw = env?.[AGENT_PREVIEW_ENV];
  return !(typeof raw === 'string' && raw.trim() === '0');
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

// ─── 시간 초과 사슬(A3 파트 5 — 확인 창) ───
// 확인 대기 < main 의 도구 전달 < 중계기(확장·다른 도구용 설정) < 호스트의 도구 호출 한도(흔히 60초).
// 안쪽이 먼저 끝나야 사람이 답하지 않은 경우의 답(「N초 안에 답하지 않아 실행하지 않음」)이 호스트까지 간다.
// 대소 관계는 테스트(src/main/__tests__/agentConfirmCancel.test.ts)가 고정한다.

/** 확인 모드에서 SDStudio 창의 확인 창이 사람의 답을 기다리는 시간(ms). 지나면 닫고 거부로 답한다. */
export const AGENT_CONFIRM_TIMEOUT_MS = 45_000;

/** 대상 창이 도구 호출에 답해야 하는 시간(ms). 넘으면 MCP 오류 결과(그 호출의 취소를 창에 알린다). */
export const AGENT_TOOL_CALL_TIMEOUT_MS = 50_000;

/** 새로 만드는 확장·다른 도구용 설정의 중계기가 SDStudio 응답을 기다리는 시간(ms) — config.json 의 timeoutMs. */
export const AGENT_RELAY_TIMEOUT_MS = 55_000;

/** 호스트(Claude 데스크톱 등)의 도구 호출 한도로 흔히 쓰이는 값(ms) — 사슬의 바깥 기준(비교용, 앱이 정하는 값 아님). */
export const AGENT_HOST_TOOL_TIMEOUT_MS = 60_000;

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
  /**
   * main → 렌더러: 도구 호출 취소(AgentToolCallCancel, A3 파트 5). main 이 그 호출을 포기했을 때(자기 시간 초과·
   * HTTP 요청을 보낸 쪽이 끊음·접속점 닫힘) 보낸다 — 창은 열린 확인 창을 닫고 그 호출로는 고치지 않는다.
   */
  toolCancel: 'agent-tool-cancel',
  /**
   * 렌더러 → main: 작업 표시줄 깜박임 켜기/끄기(인자 boolean, A3 파트 5 확인 창). 창에 초점이 없을 때만 켠다.
   * 창을 앞으로 가져오거나 초점을 옮기지 않는다(flashFrame 만).
   */
  attention: 'agent-attention',
  /** 렌더러 → main: Claude 데스크톱 확장(.mcpb) 파일을 만들어 연다 → AgentDesktopExtensionResult */
  createDesktopExtension: 'agent-create-desktop-extension',
  /** 렌더러 → main: 다른 도구(Codex·mcpServers 형식)용 stdio 설정 문안 → AgentStdioConfigsResult */
  stdioConfigs: 'agent-stdio-configs',
  /** 렌더러 → main: 에이전트 설정(권한 모드·작성 방식) 조회 → AgentSettings | null(스위치 없음) */
  settings: 'agent-settings',
  /**
   * 렌더러 → main: 에이전트 설정 변경(인자 AgentSettingsPatch) → 저장된 AgentSettings | null(스위치 없음).
   * **설정 화면만 부른다** — MCP 도구·접속점·중계기에는 이 길이 없다(테스트 고정).
   */
  setSettings: 'agent-set-settings',
} as const;

/** 접속점 상태(토큰 값은 싣지 않는다). */
export type AgentServerState = 'off' | 'on' | 'error';

export interface AgentStatus {
  /** 기능이 존재하는가(끄는 스위치로 끄지 않았는가). false 면 나머지 값은 의미 없음. */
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

/** 생성 예약 번호는 창마다 따로 보관하는 복제 작업 번호와 구분한다. */
export const GENERATION_JOB_PREFIX = 'job_gen_';
export const AGENT_JOBS_FINISHED_MAX = 20;

/** main이 생성 호스트의 job_status 응답에서 골라낸 생성 기록. 외부 도구 인자로 받지 않는다. */
export interface HostGenerationStatus {
  jobs: unknown[];
  waited?: number;
  timedOut?: boolean;
}

/** main → 렌더러 도구 호출. method 는 MCP 메서드 이름 그대로. */
export interface AgentToolCallRequest {
  hostGeneration?: HostGenerationStatus;
  id: string;
  method: 'tools/list' | 'tools/call';
  params?: { name?: unknown; arguments?: unknown };
  /**
   * 요청을 보낼 때의 에이전트 설정(A3 파트 1 — main 이 저장값을 싣는다). 렌더러 다리(agentBridge.contextSettingsOf)가
   * 정규화해 판정·작성 방식 검사에 쓴다(A3 파트 3). 받는 쪽은 없으면 처음 값으로 다룬다(옛 요청과 호환).
   * main 만 채운다 — 접속점으로 들어온 MCP 요청의 내용은 params 로만 옮겨진다.
   */
  context?: AgentToolCallContext;
}

/** main → 렌더러 도구 호출 취소(A3 파트 5). id = 취소할 AgentToolCallRequest.id. 이미 답한 호출이면 무시된다. */
export interface AgentToolCallCancel {
  id: string;
}

/**
 * 도구 호출 요청에 실리는 설정 — 사람이 설정 화면에서 고른 값(에이전트가 바꿀 수 없음).
 * connection(덩어리 1 파트 1-3) = 그 호출이 들어온 연결 종류. main 의 MCP 접속점 배선이 'mcp' 를 싣는다(요청 내용과 무관한 고정값).
 * 없으면(옛 요청) 렌더러는 연결 종류가 없던 때와 같이 판정한다.
 * generation(시작 도구 묶음 2026-12-06) = 생성 맡기기(스위치·범위·한도). 없으면 꺼짐으로 읽는다.
 */
export type AgentToolCallContext = Pick<AgentSettings, 'permissionMode' | 'promptStyle'> & {
  connection?: AgentConnectionKind;
  generation?: AgentGenerationContext;
  /** 프로젝트 열람 범위(2026-12-13). 없으면(옛 요청) 전체로 읽는다. */
  projectScope?: AgentProjectScope;
};

/** 렌더러 → main 응답. ok=false 는 프로토콜 오류(JSON-RPC error 로 바뀐다 — 모르는 도구 등). */
export type AgentToolCallResponse =
  | { id: string; ok: true; result: unknown }
  | { id: string; ok: false; error: { code: number; message: string } };

/** Claude 데스크톱 확장(.mcpb) 만들기 결과(연결 실험). opened=false 면 파일 탐색기에서 파일을 보여 줬다. */
export type AgentDesktopExtensionResult =
  | { ok: true; filePath: string; opened: boolean }
  | { ok: false; error: string };

// ─── 다른 도구용 stdio 설정 문안(2026-11-28) ───
// SDStudio 실행 파일을 ELECTRON_RUN_AS_NODE=1 로 띄우면 평범한 Node 로 돈다 — 사용자가 Node 를 따로 깔 필요가 없다.
// 중계기(assets/agent/mcpb-relay.js)는 첫 인자로 받은 config.json 을 읽고, 토큰은 요청마다 상태 파일에서 읽는다.
// 그래서 아래 문안에는 토큰이 들어가지 않는다(토큰을 다시 만들어도 다시 붙여 넣을 필요 없음).

/** 문안에 쓰는 서버 이름(Codex 표 이름·mcpServers 키). */
export const AGENT_STDIO_SERVER_NAME = 'sdstudio';
/** Codex 시작 대기(초) — 기본 10초. 디스크·백신 검사로 Electron 첫 실행이 느릴 수 있어 넉넉히. */
export const AGENT_CODEX_STARTUP_TIMEOUT_SEC = 20;
/** Codex 도구 호출 대기(초) — 중계기 한도(AGENT_RELAY_TIMEOUT_MS 55초)보다 길게. Codex 기본값과 같다. */
export const AGENT_CODEX_TOOL_TIMEOUT_SEC = 60;

/** stdio 실행 기술(명령·인자·환경 변수). */
export interface AgentStdioLaunch {
  command: string;
  args: string[];
  env: Record<string, string>;
}

export type AgentStdioConfigsResult =
  | { ok: true; codexToml: string; mcpServersJson: string }
  | { ok: false; error: string };

/** TOML 기본 문자열("...") — 역슬래시·따옴표·제어 문자를 이스케이프한다(한글 등 비 ASCII 는 그대로, TOML 은 UTF-8). */
export function tomlBasicString(value: string): string {
  let out = '"';
  for (const ch of value) {
    const code = ch.codePointAt(0)!;
    if (ch === '\\') out += '\\\\';
    else if (ch === '"') out += '\\"';
    else if (ch === '\b') out += '\\b';
    else if (ch === '\t') out += '\\t';
    else if (ch === '\n') out += '\\n';
    else if (ch === '\f') out += '\\f';
    else if (ch === '\r') out += '\\r';
    else if (code < 0x20 || code === 0x7f) out += '\\u' + code.toString(16).toUpperCase().padStart(4, '0');
    else out += ch;
  }
  return out + '"';
}

/** TOML 키 — 맨 키(A-Za-z0-9_-)는 그대로, 그 밖에는 따옴표 키. */
function tomlKey(key: string): string {
  return /^[A-Za-z0-9_-]+$/.test(key) ? key : tomlBasicString(key);
}

/**
 * Codex(~/.codex/config.toml) 문안. 형식 근거: Codex 공식 문서 MCP·설정 참조
 * (`[mcp_servers.<id>]` · command string · args array<string> · env map<string,string> ·
 * startup_timeout_sec / tool_timeout_sec number, 기본 10초/60초).
 */
export function buildCodexConfigToml(launch: AgentStdioLaunch): string {
  const env = Object.entries(launch.env)
    .map(([k, v]) => `${tomlKey(k)} = ${tomlBasicString(v)}`)
    .join(', ');
  return [
    `[mcp_servers.${AGENT_STDIO_SERVER_NAME}]`,
    `command = ${tomlBasicString(launch.command)}`,
    `args = [${launch.args.map(tomlBasicString).join(', ')}]`,
    `env = { ${env} }`,
    `startup_timeout_sec = ${AGENT_CODEX_STARTUP_TIMEOUT_SEC}`,
    `tool_timeout_sec = ${AGENT_CODEX_TOOL_TIMEOUT_SEC}`,
  ].join('\n');
}

/** `mcpServers` 형식(JSON) 문안 — 들여쓰기 2칸. */
export function buildMcpServersJson(launch: AgentStdioLaunch): string {
  return JSON.stringify(
    {
      mcpServers: {
        [AGENT_STDIO_SERVER_NAME]: { command: launch.command, args: [...launch.args], env: { ...launch.env } },
      },
    },
    null,
    2,
  );
}
