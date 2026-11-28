// AI 에이전트 연결 실험 — 다른 도구(Codex·mcpServers 형식)용 stdio 설정 문안 만들기(2026-11-28).
//
// 다른 도구가 SDStudio 실행 파일 자체를 ELECTRON_RUN_AS_NODE=1 로 띄워 중계기(assets/agent/mcpb-relay.js)를 돌린다 —
// 사용자가 Node 를 따로 깔 필요가 없다. 중계기는 첫 인자로 받은 config.json(userData/agent-relay/config.json)을 읽는다.
// **접속 토큰은 config.json·문안·로그·오류 어디에도 넣지 않는다** — 중계기가 요청마다 상태 파일을 읽는다.
// 앱은 다른 도구의 설정 파일을 고치지 않는다(사용자가 문안을 복사해 붙여 넣는다).

import path from 'path';
import { promises as fs } from 'fs';
import { randomBytes } from 'crypto';
import {
  AgentStdioConfigsResult,
  AgentStdioLaunch,
  buildCodexConfigToml,
  buildMcpServersJson,
} from '../../shared/agentPreview';
import { buildDesktopExtensionConfig, pickToolSnapshot } from './desktopExtension';
import type { RelayOutcome } from './mcpProtocol';

/** userData 아래 중계기 설정 폴더 이름. */
export const AGENT_STDIO_RELAY_DIR = 'agent-relay';
export const AGENT_STDIO_CONFIG_FILE = 'config.json';

export const STDIO_BRIDGE_TEXT = {
  unavailable: '이 실행에서는 다른 도구용 설정을 만들 수 없습니다(SDSTUDIO_AGENT_PREVIEW=1 로 실행한 PC 앱에서만).',
  noTools:
    'SDStudio 창에서 도구 목록을 받지 못해 설정을 만들지 못했습니다. 창이 부팅을 마쳤는지 확인하고 다시 시도하세요.',
  noRelay: '중계 프로그램(assets/agent/mcpb-relay.js)을 찾지 못했습니다.',
  writeFailed: '중계 설정 파일을 저장하지 못했습니다.',
} as const;

export interface StdioBridgeDeps {
  /** 대상 창의 tools/list(기존 렌더러 중계). */
  listTools: () => Promise<RelayOutcome>;
  version: string;
  url: string;
  stateFile: string;
  instructions: string;
  /** SDStudio 실행 파일(process.execPath). */
  execPath: string;
  /** 중계기 스크립트 경로(getAssetPath('agent','mcpb-relay.js')). */
  relayScriptPath: string;
  /** config.json 을 둘 폴더(userData/agent-relay). */
  configDir: string;
  log?: { info: (...a: any[]) => void; warn: (...a: any[]) => void };
}

async function exists(file: string): Promise<boolean> {
  try {
    await fs.access(file);
    return true;
  } catch {
    return false;
  }
}

async function writeAtomic(file: string, text: string): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${randomBytes(6).toString('hex')}.tmp`;
  await fs.writeFile(tmp, text, 'utf8');
  try {
    await fs.rename(tmp, file);
  } catch (e) {
    await fs.rm(tmp, { force: true }).catch(() => {});
    throw e;
  }
}

/** 실행 기술 — 명령 = SDStudio 실행 파일, 인자 = [중계기, config.json], 환경 = ELECTRON_RUN_AS_NODE=1. */
export function buildStdioLaunch(execPath: string, relayScriptPath: string, configPath: string): AgentStdioLaunch {
  return { command: execPath, args: [relayScriptPath, configPath], env: { ELECTRON_RUN_AS_NODE: '1' } };
}

export async function prepareStdioConfigs(deps: StdioBridgeDeps): Promise<AgentStdioConfigsResult> {
  if (!(await exists(deps.relayScriptPath))) return { ok: false, error: STDIO_BRIDGE_TEXT.noRelay };
  const configPath = path.join(deps.configDir, AGENT_STDIO_CONFIG_FILE);

  let outcome: RelayOutcome | null = null;
  try {
    outcome = await deps.listTools();
  } catch {
    outcome = null;
  }
  const tools = outcome?.ok ? pickToolSnapshot(outcome.result) : null;

  if (tools && tools.length > 0) {
    const config = buildDesktopExtensionConfig({
      url: deps.url,
      stateFile: deps.stateFile,
      version: deps.version,
      instructions: deps.instructions,
      tools,
    });
    try {
      await writeAtomic(configPath, JSON.stringify(config, null, 2));
    } catch (e: any) {
      deps.log?.warn(`[agent] 중계 설정 파일 저장 실패(${e?.code || 'unknown'})`);
      // 예전 파일이 있으면 그것으로 계속(도구 목록이 조금 옛것일 뿐 — 중계기는 살아 있는 목록을 먼저 묻는다).
      if (!(await exists(configPath))) {
        return { ok: false, error: `${STDIO_BRIDGE_TEXT.writeFailed} (${e?.code || 'unknown'})` };
      }
    }
  } else if (!(await exists(configPath))) {
    const reason = outcome && !outcome.ok && 'unavailable' in outcome ? ` (${outcome.unavailable})` : '';
    return { ok: false, error: STDIO_BRIDGE_TEXT.noTools + reason };
  } else {
    deps.log?.warn('[agent] 도구 목록을 받지 못해 예전 중계 설정 파일을 그대로 씁니다');
  }

  const launch = buildStdioLaunch(deps.execPath, deps.relayScriptPath, configPath);
  return { ok: true, codexToml: buildCodexConfigToml(launch), mcpServersJson: buildMcpServersJson(launch) };
}
