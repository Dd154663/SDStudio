// AI 에이전트 A0 — 읽기 전용 MCP 실험의 main 쪽 배선(2026-11-27, 플랜 2026-11-27-agent-a0-readonly-mcp).
//
// main.ts 는 setupAgentPreview(...) 한 줄만 부른다. 끄는 스위치(SDSTUDIO_AGENT_PREVIEW=0)로 꺼 두면:
//   접속점을 절대 열지 않고, 상태 파일을 읽지도 쓰지도 않으며, 앱 수명 주기 리스너를 걸지 않는다.
//   IPC 는 「없음」 상태(AGENT_UNAVAILABLE_STATUS / null)만 답한다.
// 끄지 않았으면(기본): 저장된 상태가 「켜짐」일 때 부팅 중 접속점을 연다. 종료·모든 창 닫힘 때 닫고, (macOS 에서) 창이 다시
//   생기면 다시 연다. 포트가 사용 중이면 다른 포트로 바꾸지 않고 상태에 사유를 싣는다.

import path from 'path';
import type { App, BrowserWindow as BrowserWindowType, IpcMain } from 'electron';
import {
  AGENT_CHANNEL,
  AGENT_MCP_PORT,
  AGENT_UNAVAILABLE_STATUS,
  AgentConnectionInfo,
  AgentDesktopExtensionResult,
  AgentStatus,
  AgentStdioConfigsResult,
  AgentToolCallContext,
  agentMcpUrl,
  isAgentPreviewEnabled,
} from '../../shared/agentPreview';
import {
  AgentConnectionRecord,
  DEFAULT_CONNECTION_RECORD,
  generateAgentToken,
  readConnectionRecord,
  writeConnectionRecord,
} from './connectionStore';
import {
  AGENT_SETTINGS_FILE,
  AgentSettings,
  DEFAULT_AGENT_SETTINGS,
  agentGenerationContextOf,
  effectiveAgentPermission,
  applyAgentSettingsPatch,
} from '../../shared/agentSettings';
import { readAgentSettings, writeAgentSettings } from './settingsStore';
import { createDesktopExtension } from './desktopExtension';
import { createMcpHttpServer, McpHttpServer } from './mcpHttpServer';
import { AGENT_SERVER_INSTRUCTIONS } from './mcpProtocol';
import { AgentToolRelay, pickAgentTarget, RelayWindow } from './toolRelay';
import { createAgentAttention } from './attention';
import type { AttentionWindow } from './attention';
import { prepareStdioConfigs, STDIO_BRIDGE_TEXT } from './stdioBridge';

interface Logger {
  info: (...a: any[]) => void;
  warn: (...a: any[]) => void;
}

export interface AgentPreviewDeps {
  generationHost?: () => BrowserWindowType | undefined;
  ipcMain: Pick<IpcMain, 'handle'>;
  app: Pick<App, 'on'>;
  /** BrowserWindow 정적 API(getAllWindows·getFocusedWindow). */
  BrowserWindow: {
    getAllWindows(): BrowserWindowType[];
    getFocusedWindow(): BrowserWindowType | null;
  };
  log: Logger;
  env: Record<string, string | undefined>;
  appVersion: string;
  stateFilePath: string;
  /**
   * 에이전트 설정 파일(권한 모드·작성 방식, A3 파트 1). 없으면 상태 파일과 같은 폴더의 agent-settings.json.
   * 토큰 파일과 다른 파일이다(중계기는 이 파일을 읽지 않는다).
   */
  settingsFilePath?: string;
  /** 테스트용 — 기본 AGENT_MCP_PORT. */
  port?: number;
  timeoutMs?: number;
  /**
   * Claude 데스크톱 확장 만들기(연결 실험)에 쓰는 경로·셸. 함수로 받는다 — main.ts 에서 getAssetPath 가 이 호출보다
   * 아래에 정의돼 있어(TDZ) 누를 때 꺼내 쓴다. 없으면 「쓸 수 없음」으로 답한다.
   */
  desktopExtension?: {
    outputDir: () => string;
    fallbackDir: () => string;
    relaySourcePath: () => string;
    iconPath?: () => string;
    openPath: (file: string) => Promise<string>;
    showItemInFolder: (file: string) => void;
  };
  /**
   * 다른 도구(Codex·mcpServers 형식)용 stdio 설정 문안 — 실행 파일·중계기·설정 폴더 경로. 위와 같은 이유로 함수로 받는다.
   * 없으면 「쓸 수 없음」으로 답한다.
   */
  stdioBridge?: {
    execPath: () => string;
    relayScriptPath: () => string;
    configDir: () => string;
  };
}

export const DESKTOP_EXTENSION_UNAVAILABLE =
  '이 실행에서는 에이전트 기능을 꺼 두어 Claude 데스크톱 확장을 만들 수 없습니다.';

export interface AgentPreviewHandle {
  available: boolean;
  /** 테스트·종료용 */
  status(): AgentStatus;
  shutdown(): Promise<void>;
  ready: Promise<void>;
}

function describeListenError(e: any, port: number): string {
  if (e?.code === 'EADDRINUSE') return `포트 ${port}를 다른 프로그램이 쓰고 있어 열지 못했습니다.`;
  if (e?.code === 'EACCES') return `포트 ${port}를 열 권한이 없습니다.`;
  return `접속점을 열지 못했습니다(${e?.code || 'unknown'}).`;
}

export function setupAgentPreview(deps: AgentPreviewDeps): AgentPreviewHandle {
  const { ipcMain } = deps;

  if (!isAgentPreviewEnabled(deps.env)) {
    // 스위치 없음 — 「없음」만 답한다(렌더러는 status 를 보고 아무것도 등록하지 않는다).
    ipcMain.handle(AGENT_CHANNEL.status, async () => AGENT_UNAVAILABLE_STATUS);
    ipcMain.handle(AGENT_CHANNEL.setEnabled, async () => AGENT_UNAVAILABLE_STATUS);
    ipcMain.handle(AGENT_CHANNEL.regenerateToken, async () => AGENT_UNAVAILABLE_STATUS);
    ipcMain.handle(AGENT_CHANNEL.connectionInfo, async () => null);
    ipcMain.handle(AGENT_CHANNEL.bridgeReady, async () => false);
    ipcMain.handle(AGENT_CHANNEL.toolResult, async () => false);
    ipcMain.handle(
      AGENT_CHANNEL.createDesktopExtension,
      async (): Promise<AgentDesktopExtensionResult> => ({ ok: false, error: DESKTOP_EXTENSION_UNAVAILABLE }),
    );
    ipcMain.handle(
      AGENT_CHANNEL.stdioConfigs,
      async (): Promise<AgentStdioConfigsResult> => ({ ok: false, error: STDIO_BRIDGE_TEXT.unavailable }),
    );
    // 설정 파일은 읽지도 만들지도 않는다.
    ipcMain.handle(AGENT_CHANNEL.settings, async () => null);
    ipcMain.handle(AGENT_CHANNEL.setSettings, async () => null);
    // 확인 창 깜박임(A3 파트 5) — 스위치가 없으면 아무 일도 하지 않는다.
    ipcMain.handle(AGENT_CHANNEL.attention, async () => false);
    return {
      available: false,
      status: () => AGENT_UNAVAILABLE_STATUS,
      shutdown: async () => {},
      ready: Promise.resolve(),
    };
  }

  const port = deps.port ?? AGENT_MCP_PORT;
  let record: AgentConnectionRecord = { ...DEFAULT_CONNECTION_RECORD };
  const settingsFilePath =
    deps.settingsFilePath ?? path.join(path.dirname(deps.stateFilePath), AGENT_SETTINGS_FILE);
  let settings: AgentSettings = { ...DEFAULT_AGENT_SETTINGS };
  let server: McpHttpServer | null = null;
  let lastError: string | undefined;
  let lastFocusedId: number | null = null;
  const readyIds = new Set<number>();
  // 상태 바꾸기(켜기·끄기·토큰·열기·닫기)를 한 줄로 세운다 — 빠른 연속 누름에도 순서가 섞이지 않게.
  let chain: Promise<unknown> = Promise.resolve();
  const serial = <T>(fn: () => Promise<T>): Promise<T> => {
    const next = chain.then(fn, fn);
    chain = next.catch(() => undefined);
    return next;
  };

  const asRelayWindow = (w: BrowserWindowType): RelayWindow => ({
    id: w.webContents.id,
    isDestroyed: () => w.isDestroyed() || w.webContents.isDestroyed(),
    send: (channel, payload) => w.webContents.send(channel, payload),
  });

  const relay = new AgentToolRelay({
    channel: AGENT_CHANNEL.toolCall,
    generationHost: () => {
      const host = deps.generationHost?.();
      if (host && !host.isDestroyed() && readyIds.has(host.webContents.id)) return asRelayWindow(host);
      return undefined;
    },
    // 포기한 호출(시간 초과·HTTP 끊김·창 닫힘·접속점 닫힘)의 취소를 그 창에 알린다(A3 파트 5)
    cancelChannel: AGENT_CHANNEL.toolCancel,
    timeoutMs: deps.timeoutMs,
    // 요청마다 지금의 설정을 싣는다(바꾸는 길은 아래 setSettings IPC — 설정 화면만).
    // connection: 이 중계기는 MCP 접속점(HTTP 서버)의 호출만 넘긴다 — 요청 내용과 무관한 고정값(덩어리 1 파트 1-3).
    // generation: 생성 맡기기(스위치·범위·한도 — 시작 도구 묶음 2026-12-06). 사람이 설정 화면에서만 바꾼다.
    getContext: (): AgentToolCallContext => ({
      permissionMode: effectiveAgentPermission(settings),
      promptStyle: settings.promptStyle,
      connection: 'mcp' as const,
      generation: agentGenerationContextOf(settings),
      projectScope: settings.projectScope,
    }),
    pickTarget: () => {
      const focused = deps.BrowserWindow.getFocusedWindow();
      return pickAgentTarget({
        windows: deps.BrowserWindow.getAllWindows()
          .filter((w) => !w.isDestroyed())
          .map(asRelayWindow),
        readyIds,
        focusedId: focused && !focused.isDestroyed() ? focused.webContents.id : null,
        lastFocusedId,
      });
    },
  });

  const status = (): AgentStatus => ({
    available: true,
    enabled: record.enabled,
    state: server?.isListening() ? 'on' : lastError ? 'error' : 'off',
    url: agentMcpUrl(server?.isListening() ? server.port : port),
    port: server?.isListening() ? server.port : port,
    ...(lastError ? { error: lastError } : {}),
    hasToken: !!record.token,
  });

  async function openServer(): Promise<void> {
    if (server?.isListening()) return;
    lastError = undefined;
    const s = createMcpHttpServer({
      port,
      getToken: () => (record.enabled ? record.token : null),
      serverInfo: { name: 'sdstudio', title: 'SDStudio', version: deps.appVersion },
      instructions: AGENT_SERVER_INSTRUCTIONS,
      relay: (method, params, signal) => relay.call(method, params, signal),
    });
    try {
      await s.start();
      server = s;
      deps.log.info(`[agent] MCP 접속점 열림: ${agentMcpUrl(s.port)}`);
    } catch (e: any) {
      server = null;
      lastError = describeListenError(e, port);
      deps.log.warn(`[agent] MCP 접속점을 열지 못함: ${e?.code || 'unknown'}`);
    }
  }

  async function closeServer(): Promise<void> {
    relay.abort('SDStudio의 에이전트 연결이 꺼졌습니다. (The SDStudio agent connection was turned off.)');
    const s = server;
    server = null;
    if (s) {
      await s.close();
      deps.log.info('[agent] MCP 접속점 닫힘');
    }
  }

  async function save(): Promise<void> {
    await writeConnectionRecord(deps.stateFilePath, record);
  }

  const ready = serial(async () => {
    const { record: loaded, corrupted } = await readConnectionRecord(deps.stateFilePath);
    record = loaded;
    if (corrupted) deps.log.warn('[agent] 접속 상태 파일을 읽지 못해 꺼짐으로 시작합니다');
    const loadedSettings = await readAgentSettings(settingsFilePath);
    settings = loadedSettings.settings;
    if (loadedSettings.corrupted) deps.log.warn('[agent] 에이전트 설정 파일의 값을 읽지 못해 처음 값으로 씁니다');
    if (record.enabled) await openServer();
  });

  ipcMain.handle(AGENT_CHANNEL.status, async () => {
    await ready.catch(() => undefined);
    return status();
  });

  ipcMain.handle(AGENT_CHANNEL.setEnabled, (_event, enabled: unknown) =>
    serial(async () => {
      if (enabled === true) {
        if (!record.token) record = { ...record, token: generateAgentToken() };
        record = { ...record, enabled: true };
        await save();
        await openServer();
      } else {
        record = { ...record, enabled: false };
        lastError = undefined;
        await save();
        await closeServer();
      }
      return status();
    }),
  );

  ipcMain.handle(AGENT_CHANNEL.regenerateToken, () =>
    serial(async () => {
      record = { ...record, token: generateAgentToken() };
      await save();
      return status();
    }),
  );

  ipcMain.handle(AGENT_CHANNEL.connectionInfo, async (): Promise<AgentConnectionInfo | null> => {
    await ready.catch(() => undefined);
    if (!record.token) return null;
    return { url: status().url!, token: record.token };
  });

  ipcMain.handle(AGENT_CHANNEL.settings, async (): Promise<AgentSettings> => {
    await ready.catch(() => undefined);
    return { ...settings };
  });

  // 설정 화면만 부른다. 모르는 칸·고를 수 없는 값(auto 포함)은 던진다(화면이 오류 알림 후 되돌림).
  // 파일에 쓴 뒤에만 메모리 값을 바꾼다 — 쓰기에 실패하면 다음 도구 호출도 옛 값 그대로.
  ipcMain.handle(AGENT_CHANNEL.setSettings, (_event, patch: unknown) =>
    serial(async (): Promise<AgentSettings> => {
      await ready.catch(() => undefined);
      const next = applyAgentSettingsPatch(settings, patch);
      if (!next) throw new Error('잘못된 에이전트 설정 값입니다.');
      // 끄기는 메모리만 바꾼다. 디스크 쓰기 실패로 권한 무시가 유지되지 않게 한다.
      if (!settings.automationId || next.automationId) await writeAgentSettings(settingsFilePath, next);
      settings = next;
      return { ...settings };
    }),
  );

  ipcMain.handle(AGENT_CHANNEL.bridgeReady, async (event: any) => {
    const wc = event?.sender;
    if (!wc || typeof wc.id !== 'number') return false;
    const id = wc.id as number;
    if (!readyIds.has(id)) {
      readyIds.add(id);
      wc.once?.('destroyed', () => {
        readyIds.delete(id);
        if (lastFocusedId === id) lastFocusedId = null;
        relay.abort('SDStudio 창이 닫혔습니다. (The SDStudio window was closed.)', id);
      });
    }
    return true;
  });

  ipcMain.handle(AGENT_CHANNEL.toolResult, async (event: any, response: unknown) =>
    relay.handleResult(event?.sender?.id, response),
  );

  // 확인 창 깜박임(A3 파트 5): 보낸 창에 초점이 없을 때만 flashFrame(true), 끄기·초점을 받으면 끈다.
  // 창을 앞으로 가져오거나 초점을 옮기지 않는다(attention.ts).
  const attention = createAgentAttention();
  ipcMain.handle(AGENT_CHANNEL.attention, async (event: any, on: unknown) => {
    const senderId = event?.sender?.id;
    if (typeof senderId !== 'number') return false;
    const win = deps.BrowserWindow.getAllWindows().find(
      (w) => !w.isDestroyed() && w.webContents?.id === senderId,
    );
    return attention.set(win as unknown as AttentionWindow | undefined, on === true);
  });

  ipcMain.handle(AGENT_CHANNEL.createDesktopExtension, () =>
    serial(async (): Promise<AgentDesktopExtensionResult> => {
      const ext = deps.desktopExtension;
      if (!ext) return { ok: false, error: DESKTOP_EXTENSION_UNAVAILABLE };
      try {
        return await createDesktopExtension({
          listTools: () => relay.call('tools/list', {}),
          version: deps.appVersion,
          url: status().url!,
          stateFile: deps.stateFilePath,
          instructions: AGENT_SERVER_INSTRUCTIONS,
          relaySourcePath: ext.relaySourcePath(),
          iconPath: ext.iconPath?.(),
          outputDir: ext.outputDir(),
          fallbackDir: ext.fallbackDir(),
          openPath: ext.openPath,
          showItemInFolder: ext.showItemInFolder,
          log: deps.log,
        });
      } catch (e: any) {
        deps.log.warn(`[agent] 확장 파일을 만들지 못함: ${e?.code || 'unknown'}`);
        return { ok: false, error: `확장 파일을 만들지 못했습니다(${e?.code || 'unknown'}).` };
      }
    }),
  );

  ipcMain.handle(AGENT_CHANNEL.stdioConfigs, () =>
    serial(async (): Promise<AgentStdioConfigsResult> => {
      const bridge = deps.stdioBridge;
      if (!bridge) return { ok: false, error: STDIO_BRIDGE_TEXT.unavailable };
      try {
        return await prepareStdioConfigs({
          listTools: () => relay.call('tools/list', {}),
          version: deps.appVersion,
          url: status().url!,
          stateFile: deps.stateFilePath,
          instructions: AGENT_SERVER_INSTRUCTIONS,
          execPath: bridge.execPath(),
          relayScriptPath: bridge.relayScriptPath(),
          configDir: bridge.configDir(),
          log: deps.log,
        });
      } catch (e: any) {
        deps.log.warn(`[agent] 다른 도구용 설정을 만들지 못함: ${e?.code || 'unknown'}`);
        return { ok: false, error: `다른 도구용 설정을 만들지 못했습니다(${e?.code || 'unknown'}).` };
      }
    }),
  );

  deps.app.on('browser-window-focus', (_e: unknown, win: BrowserWindowType) => {
    if (win && !win.isDestroyed()) lastFocusedId = win.webContents.id;
  });
  deps.app.on('window-all-closed', () => {
    void serial(closeServer);
  });
  deps.app.on('browser-window-created', () => {
    void serial(async () => {
      if (record.enabled && !server) await openServer();
    });
  });
  deps.app.on('will-quit', () => {
    void serial(closeServer);
  });

  return {
    available: true,
    status,
    shutdown: () => serial(closeServer),
    ready,
  };
}
