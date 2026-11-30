// AI 에이전트 연결 실험 — Claude 데스크톱 확장(.mcpb) 파일 만들기(2026-11-28).
//
// 터미널 없이 Claude 데스크톱을 SDStudio 접속점에 잇는다: zip(manifest.json + server/index.js + server/config.json
// [+ icon.png])을 만들어 내려받기 폴더에 저장하고 연다 → Claude 데스크톱이 설치 창을 띄운다.
// 형식: MCPB manifest 0.3(github.com/modelcontextprotocol/mcpb MANIFEST.md, 2025-12-02 판). 스키마가 strictObject 라
//   문서에 있는 칸만 쓴다(모르는 칸이 있으면 설치가 거부된다).
// server/index.js 는 assets/agent/mcpb-relay.js 를 바이트 그대로 복사한다(stdio ↔ HTTP 중계, 의존성 없음).
// **접속 토큰은 확장의 어떤 파일에도 넣지 않는다** — 중계기가 요청마다 상태 파일(userData/agent-connection.json)을 읽는다.
//   그래서 토큰을 다시 만들어도 재설치가 필요 없다. 로그에도 토큰을 남기지 않는다.

import path from 'path';
import { promises as fs } from 'fs';
import { randomBytes } from 'crypto';
import JSZip from 'jszip';
import { AGENT_RELAY_TIMEOUT_MS } from '../../shared/agentPreview';
import type { AgentDesktopExtensionResult } from '../../shared/agentPreview';
import { SUPPORTED_PROTOCOL_VERSIONS, type RelayOutcome } from './mcpProtocol';

export const DESKTOP_EXTENSION_NAME = 'sdstudio-desktop';
export const DESKTOP_EXTENSION_DISPLAY_NAME = 'SDStudio';
export const DESKTOP_EXTENSION_FILE_NAME = 'SDStudio-Claude-Desktop.mcpb';
export const DESKTOP_EXTENSION_MANIFEST_VERSION = '0.3';
/**
 * 중계기가 SDStudio 응답을 기다리는 시간 — 접속점 쪽 창 응답 한도(AGENT_TOOL_CALL_TIMEOUT_MS)보다 길고 호스트 한도(흔히 60초)보다
 * 짧게(A3 파트 5 — 40초에서 55초로). 다른 도구용 설정(stdioBridge)도 이 config 를 같이 쓴다.
 * 이 값은 만들 때 config.json 에 박힌다 — 옛 확장(40초)은 다시 만들기 전까지 40초에 끊고, 그때는 main 이 끊김을 보고 그 호출을 취소한다.
 */
export const DESKTOP_EXTENSION_TIMEOUT_MS = AGENT_RELAY_TIMEOUT_MS;

/** 확장 설명(설치 창에 보임). A3 파트 3 — 쓰기 공개에 맞게(읽기 전용 실험이 아님). */
export const DESKTOP_EXTENSION_DESCRIPTION =
  'Experimental: lets Claude read the project that is open in SDStudio on this computer and, depending on the permission mode chosen in SDStudio, edit its prompt text (each edit can be undone in SDStudio). SDStudio must be running with its agent connection turned on.';

const REPO_URL = 'https://github.com/Dd154663/SDStudio';

export interface ToolSnapshot {
  name: string;
  description?: string;
  [key: string]: unknown;
}

/** 렌더러가 답한 tools/list 결과에서 도구 정의만 고른다(이름이 문자열인 것만). */
export function pickToolSnapshot(result: unknown): ToolSnapshot[] | null {
  const tools = (result as any)?.tools;
  if (!Array.isArray(tools)) return null;
  return tools.filter(
    (t): t is ToolSnapshot => !!t && typeof t === 'object' && typeof t.name === 'string' && !!t.name,
  );
}

export function buildDesktopExtensionManifest(input: {
  version: string;
  tools: readonly ToolSnapshot[];
  hasIcon?: boolean;
}) {
  return {
    manifest_version: DESKTOP_EXTENSION_MANIFEST_VERSION,
    name: DESKTOP_EXTENSION_NAME,
    display_name: DESKTOP_EXTENSION_DISPLAY_NAME,
    version: input.version,
    description: DESKTOP_EXTENSION_DESCRIPTION,
    author: { name: 'Dd154663', url: 'https://github.com/Dd154663' },
    homepage: REPO_URL,
    repository: { type: 'git', url: REPO_URL },
    license: 'MIT',
    ...(input.hasIcon ? { icon: 'icon.png' } : {}),
    server: {
      type: 'node',
      entry_point: 'server/index.js',
      mcp_config: {
        command: 'node',
        args: ['${__dirname}/server/index.js'],
      },
    },
    tools: input.tools.map((t) =>
      typeof t.description === 'string' && t.description
        ? { name: t.name, description: t.description }
        : { name: t.name },
    ),
    compatibility: {
      platforms: ['win32', 'darwin', 'linux'],
      runtimes: { node: '>=16.0.0' },
    },
  };
}

/** server/config.json — 토큰은 싣지 않는다(stateFile 경로만). */
export function buildDesktopExtensionConfig(input: {
  url: string;
  stateFile: string;
  version: string;
  instructions: string;
  tools: readonly ToolSnapshot[];
}) {
  return {
    url: input.url,
    stateFile: input.stateFile,
    serverInfo: { name: 'sdstudio', title: 'SDStudio', version: input.version },
    instructions: input.instructions,
    tools: input.tools,
    protocolVersions: [...SUPPORTED_PROTOCOL_VERSIONS],
    timeoutMs: DESKTOP_EXTENSION_TIMEOUT_MS,
  };
}

export async function buildDesktopExtensionZip(input: {
  manifest: unknown;
  config: unknown;
  relaySource: Uint8Array;
  iconBytes?: Uint8Array;
}): Promise<Buffer> {
  const zip = new JSZip();
  const date = new Date('2026-01-01T00:00:00Z');
  zip.file('manifest.json', JSON.stringify(input.manifest, null, 2), { date });
  zip.file('server/index.js', input.relaySource, { date, binary: true });
  zip.file('server/config.json', JSON.stringify(input.config, null, 2), { date });
  if (input.iconBytes) zip.file('icon.png', input.iconBytes, { date, binary: true });
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 6 } });
}

async function writeAtomic(dir: string, bytes: Buffer): Promise<string> {
  await fs.mkdir(dir, { recursive: true });
  const filePath = path.join(dir, DESKTOP_EXTENSION_FILE_NAME);
  const tmp = path.join(dir, `${DESKTOP_EXTENSION_FILE_NAME}.${randomBytes(6).toString('hex')}.tmp`);
  await fs.writeFile(tmp, new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.length));
  try {
    await fs.rename(tmp, filePath);
  } catch (e) {
    await fs.rm(tmp, { force: true }).catch(() => {});
    throw e;
  }
  return filePath;
}

export interface CreateDesktopExtensionDeps {
  /** 대상 창의 tools/list(기존 렌더러 중계). */
  listTools: () => Promise<RelayOutcome>;
  version: string;
  url: string;
  stateFile: string;
  instructions: string;
  relaySourcePath: string;
  iconPath?: string;
  /** 저장할 폴더(내려받기) — 실패하면 fallbackDir. */
  outputDir: string;
  fallbackDir?: string;
  /** Electron shell.openPath — 성공 '' · 실패 = 오류 문자열. */
  openPath: (file: string) => Promise<string>;
  showItemInFolder: (file: string) => void;
  log?: { info: (...a: any[]) => void; warn: (...a: any[]) => void };
}

export const DESKTOP_EXTENSION_TEXT = {
  noTools:
    'SDStudio 창에서 도구 목록을 받지 못해 확장 파일을 만들지 않았습니다. 창이 부팅을 마쳤는지 확인하고 다시 시도하세요.',
  noRelay: '확장 파일에 넣을 중계 프로그램(assets/agent/mcpb-relay.js)을 찾지 못했습니다.',
  writeFailed: '확장 파일을 저장하지 못했습니다.',
} as const;

export async function createDesktopExtension(
  deps: CreateDesktopExtensionDeps,
): Promise<AgentDesktopExtensionResult> {
  let outcome: RelayOutcome;
  try {
    outcome = await deps.listTools();
  } catch {
    return { ok: false, error: DESKTOP_EXTENSION_TEXT.noTools };
  }
  const tools = outcome.ok ? pickToolSnapshot(outcome.result) : null;
  if (!tools || tools.length === 0) {
    const reason = !outcome.ok && 'unavailable' in outcome ? ` (${outcome.unavailable})` : '';
    return { ok: false, error: DESKTOP_EXTENSION_TEXT.noTools + reason };
  }

  let relaySource: Buffer;
  try {
    relaySource = await fs.readFile(deps.relaySourcePath);
  } catch {
    return { ok: false, error: DESKTOP_EXTENSION_TEXT.noRelay };
  }
  let iconBytes: Uint8Array | undefined;
  if (deps.iconPath) {
    try {
      iconBytes = new Uint8Array(await fs.readFile(deps.iconPath));
    } catch {
      iconBytes = undefined; // 아이콘은 없어도 된다.
    }
  }

  const manifest = buildDesktopExtensionManifest({ version: deps.version, tools, hasIcon: !!iconBytes });
  const config = buildDesktopExtensionConfig({
    url: deps.url,
    stateFile: deps.stateFile,
    version: deps.version,
    instructions: deps.instructions,
    tools,
  });
  const bytes = await buildDesktopExtensionZip({
    manifest,
    config,
    relaySource: new Uint8Array(relaySource.buffer, relaySource.byteOffset, relaySource.length),
    iconBytes,
  });

  let filePath: string | undefined;
  const dirs = [deps.outputDir, deps.fallbackDir].filter((d): d is string => !!d);
  let lastCode = 'unknown';
  for (const dir of dirs) {
    try {
      filePath = await writeAtomic(dir, bytes);
      break;
    } catch (e: any) {
      lastCode = e?.code || 'unknown';
      deps.log?.warn(`[agent] 확장 파일 저장 실패(${lastCode}) — 다음 폴더를 시도합니다`);
    }
  }
  if (!filePath) return { ok: false, error: `${DESKTOP_EXTENSION_TEXT.writeFailed} (${lastCode})` };
  deps.log?.info(`[agent] Claude 데스크톱 확장 파일 저장: ${filePath}`);

  let opened = false;
  try {
    opened = (await deps.openPath(filePath)) === '';
  } catch {
    opened = false;
  }
  if (!opened) {
    deps.log?.warn('[agent] 확장 파일을 열지 못해 파일 탐색기에서 보여 줍니다');
    try {
      deps.showItemInFolder(filePath);
    } catch {
      // 보여 주기도 실패하면 경로 안내만(렌더러 메시지).
    }
  }
  return { ok: true, filePath, opened };
}
