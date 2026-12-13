/**
 * @jest-environment node
 */
// AI 에이전트 연결 실험 — 다른 도구(Codex·mcpServers 형식)용 stdio 설정 문안: 문안 모양·TOML 이스케이프·
// 중계 설정 파일 쓰기(원자적)·도구 목록 없을 때의 대체·스위치 꺼짐·토큰 미포함. 임시 폴더만 쓴다.
import os from 'os';
import path from 'path';
import { promises as fs } from 'fs';
import {
  AGENT_CHANNEL,
  AGENT_PREVIEW_ENV,
  buildCodexConfigToml,
  buildMcpServersJson,
  tomlBasicString,
} from '../../shared/agentPreview';
import {
  AGENT_STDIO_CONFIG_FILE,
  buildStdioLaunch,
  prepareStdioConfigs,
  STDIO_BRIDGE_TEXT,
  StdioBridgeDeps,
} from '../agent/stdioBridge';
import { setupAgentPreview } from '../agent';
import { AGENT_SERVER_INSTRUCTIONS } from '../agent/mcpProtocol';

const ROOT = path.join(__dirname, '..', '..', '..');
const RELAY = path.join(ROOT, 'assets', 'agent', 'mcpb-relay.js');
const TOKEN = '7c'.repeat(32);
const TOOLS = [{ name: 'scene_read', description: 'List', inputSchema: { type: 'object' } }];
const WIN_EXE = 'C:\\Program Files\\SD 스튜디오\\SDStudio.exe';
const WIN_RELAY = 'C:\\Program Files\\SD 스튜디오\\resources\\assets\\agent\\mcpb-relay.js';
const WIN_CFG = 'C:\\Users\\홍 길동\\AppData\\Roaming\\SDStudio\\agent-relay\\config.json';

let dir: string;
let stateFile: string;
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sdstudio-stdio-bridge-'));
  stateFile = path.join(dir, 'agent-connection.json');
  await fs.writeFile(stateFile, JSON.stringify({ version: 1, enabled: true, token: TOKEN }));
});
afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true });
});

describe('문안 만들기(순수 함수)', () => {
  const launch = buildStdioLaunch(WIN_EXE, WIN_RELAY, WIN_CFG);

  test('실행 기술 = 실행 파일 + [중계기, 설정] + ELECTRON_RUN_AS_NODE=1', () => {
    expect(launch).toEqual({ command: WIN_EXE, args: [WIN_RELAY, WIN_CFG], env: { ELECTRON_RUN_AS_NODE: '1' } });
  });

  test('Codex TOML — 정확한 모양, 역슬래시 이스케이프, 한글·공백 그대로', () => {
    expect(buildCodexConfigToml(launch)).toBe(
      [
        '[mcp_servers.sdstudio]',
        'command = "C:\\\\Program Files\\\\SD 스튜디오\\\\SDStudio.exe"',
        'args = ["C:\\\\Program Files\\\\SD 스튜디오\\\\resources\\\\assets\\\\agent\\\\mcpb-relay.js", "C:\\\\Users\\\\홍 길동\\\\AppData\\\\Roaming\\\\SDStudio\\\\agent-relay\\\\config.json"]',
        'env = { ELECTRON_RUN_AS_NODE = "1" }',
        'startup_timeout_sec = 20',
        'tool_timeout_sec = 60',
      ].join('\n'),
    );
  });

  test('TOML 기본 문자열 이스케이프 — 따옴표·제어 문자, 되읽으면 원래 값(JSON 이스케이프와 같은 부분집합)', () => {
    const tricky = 'a"b\\c\td\ne\rf\u0001g\u007fh 한글';
    const lit = tomlBasicString(tricky);
    expect(lit).toBe('"a\\"b\\\\c\\td\\ne\\rf\\u0001g\\u007Fh 한글"');
    expect(JSON.parse(lit)).toBe(tricky);
    expect(JSON.parse(tomlBasicString(WIN_EXE))).toBe(WIN_EXE);
  });

  test('mcpServers JSON — 정확한 모양(들여쓰기 2칸)', () => {
    const text = buildMcpServersJson(launch);
    expect(JSON.parse(text)).toEqual({
      mcpServers: { sdstudio: { command: WIN_EXE, args: [WIN_RELAY, WIN_CFG], env: { ELECTRON_RUN_AS_NODE: '1' } } },
    });
    expect(text).toBe(
      JSON.stringify(
        { mcpServers: { sdstudio: { command: WIN_EXE, args: [WIN_RELAY, WIN_CFG], env: { ELECTRON_RUN_AS_NODE: '1' } } } },
        null,
        2,
      ),
    );
    expect(text.split('\n')[1]).toBe('  "mcpServers": {');
  });
});

describe('prepareStdioConfigs', () => {
  function deps(over: Partial<StdioBridgeDeps> = {}): StdioBridgeDeps {
    return {
      listTools: async () => ({ ok: true, result: { tools: TOOLS } }),
      version: '5.9.0',
      url: 'http://127.0.0.1:39217/mcp',
      stateFile,
      instructions: AGENT_SERVER_INSTRUCTIONS,
      execPath: path.join(dir, 'SD 스튜디오', 'SDStudio.exe'),
      relayScriptPath: RELAY,
      configDir: path.join(dir, 'userData', 'agent-relay'),
      log: { info: jest.fn(), warn: jest.fn() },
      ...over,
    };
  }
  const cfgPath = () => path.join(dir, 'userData', 'agent-relay', AGENT_STDIO_CONFIG_FILE);

  function expectNoTokenIn(...texts: string[]) {
    for (const t of texts) expect(t).not.toContain(TOKEN);
  }

  test('설정 파일을 쓰고(임시 파일 없음) 문안을 돌려준다, 토큰은 어디에도 없다', async () => {
    const d = deps();
    const res = await prepareStdioConfigs(d);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const launch = buildStdioLaunch(d.execPath, RELAY, cfgPath());
    expect(res.codexToml).toBe(buildCodexConfigToml(launch));
    expect(res.mcpServersJson).toBe(buildMcpServersJson(launch));
    expect(await fs.readdir(path.dirname(cfgPath()))).toEqual([AGENT_STDIO_CONFIG_FILE]);
    const raw = await fs.readFile(cfgPath(), 'utf8');
    expect(JSON.parse(raw)).toMatchObject({ url: 'http://127.0.0.1:39217/mcp', stateFile, tools: TOOLS });
    const logs = JSON.stringify([(d.log!.info as jest.Mock).mock.calls, (d.log!.warn as jest.Mock).mock.calls]);
    expectNoTokenIn(raw, res.codexToml, res.mcpServersJson, logs);
  });

  test('도구 목록을 못 받아도 예전 설정 파일이 있으면 그대로 두고 문안을 준다', async () => {
    await prepareStdioConfigs(deps());
    const before = await fs.readFile(cfgPath(), 'utf8');
    const res = await prepareStdioConfigs(deps({ listTools: async () => ({ ok: false, unavailable: '창 없음' }) }));
    expect(res.ok).toBe(true);
    expect(await fs.readFile(cfgPath(), 'utf8')).toBe(before);
    const thrown = await prepareStdioConfigs(
      deps({
        listTools: async () => {
          throw new Error('boom');
        },
      }),
    );
    expect(thrown.ok).toBe(true);
  });

  test('도구 목록도 예전 파일도 없으면 한국어 오류, 파일을 만들지 않는다', async () => {
    const res = await prepareStdioConfigs(deps({ listTools: async () => ({ ok: false, unavailable: '창 없음' }) }));
    expect(res).toEqual({ ok: false, error: `${STDIO_BRIDGE_TEXT.noTools} (창 없음)` });
    await expect(fs.stat(path.join(dir, 'userData'))).rejects.toMatchObject({ code: 'ENOENT' });
    const empty = await prepareStdioConfigs(deps({ listTools: async () => ({ ok: true, result: { tools: [] } }) }));
    expect(empty.ok).toBe(false);
    expectNoTokenIn(JSON.stringify(res), JSON.stringify(empty));
  });

  test('중계기 스크립트가 없으면 오류', async () => {
    const res = await prepareStdioConfigs(deps({ relayScriptPath: path.join(dir, 'none.js') }));
    expect(res).toEqual({ ok: false, error: STDIO_BRIDGE_TEXT.noRelay });
  });

  test('설정 폴더에 못 쓰면 — 예전 파일 없음 → 오류', async () => {
    const blocked = path.join(dir, 'blocked');
    await fs.writeFile(blocked, 'x'); // 폴더 자리에 파일
    const res = await prepareStdioConfigs(deps({ configDir: blocked }));
    expect(res.ok).toBe(false);
    expect((res as any).error).toContain(STDIO_BRIDGE_TEXT.writeFailed);
  });
});

describe('IPC', () => {
  function fakeIpc() {
    const handlers = new Map<string, (...a: any[]) => any>();
    return {
      ipcMain: { handle: (ch: string, fn: any) => handlers.set(ch, fn) } as any,
      call: (ch: string, ...args: any[]) => handlers.get(ch)!({}, ...args),
      callFrom: (event: any, ch: string, ...args: any[]) => handlers.get(ch)!(event, ...args),
    };
  }

  test('스위치 꺼짐 → 「쓸 수 없음」만, 경로 함수를 부르지 않고 파일을 만들지 않는다', async () => {
    const ipc = fakeIpc();
    const bridge = {
      execPath: jest.fn(() => 'x'),
      relayScriptPath: jest.fn(() => RELAY),
      configDir: jest.fn(() => path.join(dir, 'userData', 'agent-relay')),
    };
    setupAgentPreview({
      ipcMain: ipc.ipcMain,
      app: { on: jest.fn() } as any,
      BrowserWindow: { getAllWindows: () => [], getFocusedWindow: () => null },
      log: { info: () => {}, warn: () => {} },
      env: { [AGENT_PREVIEW_ENV]: '0' },
      appVersion: '5.9.0',
      stateFilePath: stateFile,
      stdioBridge: bridge,
    });
    expect(await ipc.call(AGENT_CHANNEL.stdioConfigs)).toEqual({ ok: false, error: STDIO_BRIDGE_TEXT.unavailable });
    Object.values(bridge).forEach((f) => expect(f).not.toHaveBeenCalled());
    await expect(fs.stat(path.join(dir, 'userData'))).rejects.toMatchObject({ code: 'ENOENT' });
  });

  test('스위치 켜짐 + 다리 준비된 창 → 도구 목록을 받아 설정 파일·문안', async () => {
    const ipc = fakeIpc();
    const sent: any[] = [];
    const wc = { id: 5, isDestroyed: () => false, send: (_c: string, p: any) => sent.push(p), once: () => {} };
    const win = { webContents: wc, isDestroyed: () => false } as any;
    const exe = path.join(dir, 'SDStudio.exe');
    const handle = setupAgentPreview({
      ipcMain: ipc.ipcMain,
      app: { on: jest.fn() } as any,
      BrowserWindow: { getAllWindows: () => [win], getFocusedWindow: () => win },
      log: { info: () => {}, warn: () => {} },
      env: { [AGENT_PREVIEW_ENV]: '1' },
      appVersion: '5.9.0',
      stateFilePath: stateFile,
      port: 0,
      stdioBridge: {
        execPath: () => exe,
        relayScriptPath: () => RELAY,
        configDir: () => path.join(dir, 'userData', 'agent-relay'),
      },
    });
    await handle.ready;
    // A3 파트 3: 예전 앱이 써 둔 설정(읽기 전용 지침·옛 도구 목록)이 있으면 앱이 다시 쓸 때 새 지침·새 목록으로 바뀐다
    const cfgDir = path.join(dir, 'userData', 'agent-relay');
    await fs.mkdir(cfgDir, { recursive: true });
    await fs.writeFile(
      path.join(cfgDir, AGENT_STDIO_CONFIG_FILE),
      JSON.stringify({ url: 'http://127.0.0.1:39217/mcp', stateFile, instructions: 'This server is a read-only experiment.', tools: [{ name: 'old' }] }),
    );
    expect(await ipc.callFrom({ sender: wc }, AGENT_CHANNEL.bridgeReady)).toBe(true);
    const pending = ipc.call(AGENT_CHANNEL.stdioConfigs);
    for (let i = 0; i < 50 && sent.length === 0; i++) await new Promise((r) => setTimeout(r, 10));
    expect(sent[0]).toMatchObject({ method: 'tools/list' });
    await ipc.callFrom({ sender: wc }, AGENT_CHANNEL.toolResult, { id: sent[0].id, ok: true, result: { tools: TOOLS } });
    const res = await pending;
    expect(res.ok).toBe(true);
    const cfg = path.join(dir, 'userData', 'agent-relay', AGENT_STDIO_CONFIG_FILE);
    expect(JSON.parse(res.mcpServersJson).mcpServers.sdstudio).toEqual({
      command: exe,
      args: [RELAY, cfg],
      env: { ELECTRON_RUN_AS_NODE: '1' },
    });
    const raw = await fs.readFile(cfg, 'utf8');
    expect(JSON.parse(raw).stateFile).toBe(stateFile);
    expect(JSON.parse(raw).instructions).toBe(AGENT_SERVER_INSTRUCTIONS);
    expect(JSON.parse(raw).tools).toEqual(TOOLS);
    for (const t of [raw, res.codexToml, res.mcpServersJson]) expect(t).not.toContain(TOKEN);
    await handle.shutdown();
  });

  test('스위치 켜짐인데 경로 의존성이 없으면 「쓸 수 없음」', async () => {
    const ipc = fakeIpc();
    const handle = setupAgentPreview({
      ipcMain: ipc.ipcMain,
      app: { on: jest.fn() } as any,
      BrowserWindow: { getAllWindows: () => [], getFocusedWindow: () => null },
      log: { info: () => {}, warn: () => {} },
      env: { [AGENT_PREVIEW_ENV]: '1' },
      appVersion: '5.9.0',
      stateFilePath: path.join(dir, 'fresh.json'),
      port: 0,
    });
    await handle.ready;
    expect(await ipc.call(AGENT_CHANNEL.stdioConfigs)).toEqual({ ok: false, error: STDIO_BRIDGE_TEXT.unavailable });
    await handle.shutdown();
  });
});
