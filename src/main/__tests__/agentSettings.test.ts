/**
 * @jest-environment node
 */
// AI 에이전트 A3 파트 1 — 에이전트 설정 파일(권한 모드·작성 방식), 조회·변경 IPC, 도구 전달 요청의 context 칸,
// 접속점에 설정을 바꾸는 길이 없음.
import os from 'os';
import path from 'path';
import { promises as fs } from 'fs';
import { setupAgentPreview } from '../agent';
import { generateAgentToken, readConnectionRecord, writeConnectionRecord } from '../agent/connectionStore';
import { decodeAgentSettings, readAgentSettings, writeAgentSettings } from '../agent/settingsStore';
import { AgentToolRelay } from '../agent/toolRelay';
import { handleMcpMessage, JSONRPC_ERROR } from '../agent/mcpProtocol';
import { AGENT_CHANNEL, AGENT_PREVIEW_ENV } from '../../shared/agentPreview';
import {
  AGENT_SETTINGS_FILE,
  DEFAULT_AGENT_SETTINGS,
  applyAgentSettingsPatch,
  normalizeAgentSettings,
} from '../../shared/agentSettings';
import {
  DEFAULT_AGENT_PERMISSION_MODE,
  normalizeAgentPermissionMode,
} from '../../renderer/models/agent/agentPermission';
import { DEFAULT_PROMPT_STYLE_MODE, normalizePromptStyleMode } from '../../renderer/models/agent/promptStyleCheck';

let dir: string;
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sdstudio-agent-settings-test-'));
});
afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true });
});

const quietLog = { info: () => {}, warn: () => {} };

function fakeIpc() {
  const handlers = new Map<string, (...a: any[]) => any>();
  return {
    handlers,
    ipcMain: { handle: (ch: string, fn: any) => handlers.set(ch, fn) } as any,
    call: (ch: string, event: any = {}, ...args: any[]) => handlers.get(ch)!(event, ...args),
  };
}
const fakeApp = () => ({ on: () => {} }) as any;

function setup(stateFilePath: string, env: Record<string, string> = { [AGENT_PREVIEW_ENV]: '1' }) {
  const ipc = fakeIpc();
  const handle = setupAgentPreview({
    ipcMain: ipc.ipcMain,
    app: fakeApp(),
    BrowserWindow: { getAllWindows: () => [], getFocusedWindow: () => null },
    log: quietLog,
    env,
    appVersion: '1',
    stateFilePath,
    port: 0,
  });
  return { ipc, handle };
}

describe('값 정의의 단일 출처', () => {
  test('렌더러 두 파일은 shared 의 값을 다시 내보낸다(동작 불변)', () => {
    expect(DEFAULT_AGENT_PERMISSION_MODE).toBe('edit-auto');
    expect(DEFAULT_PROMPT_STYLE_MODE).toBe('guided');
    expect(DEFAULT_AGENT_SETTINGS).toEqual({ permissionMode: 'edit-auto', promptStyle: 'guided' });
    // 덩어리 1 파트 1-3 — 「자동」을 고를 수 있게 열었다(저장값 그대로), 예전 「확인」은 계획
    expect(normalizeAgentPermissionMode('auto')).toBe('auto');
    expect(normalizeAgentPermissionMode('confirm')).toBe('plan');
    expect(normalizeAgentPermissionMode('god')).toBe('edit-auto');
    expect(normalizeAgentPermissionMode('plan')).toBe('plan');
    expect(normalizePromptStyleMode('strict')).toBe('strict');
    expect(normalizePromptStyleMode('x')).toBe('guided');
  });

  test('정규화·변경 검사', () => {
    expect(normalizeAgentSettings(null)).toEqual(DEFAULT_AGENT_SETTINGS);
    expect(normalizeAgentSettings({ permissionMode: 'auto', promptStyle: 'strict' })).toEqual({
      permissionMode: 'auto',
      promptStyle: 'strict',
    });
    expect(normalizeAgentSettings({ permissionMode: 'nope', promptStyle: 'strict' })).toEqual({
      permissionMode: 'edit-auto',
      promptStyle: 'strict',
    });
    const cur = { ...DEFAULT_AGENT_SETTINGS };
    expect(applyAgentSettingsPatch(cur, { permissionMode: 'plan' })).toEqual({ ...cur, permissionMode: 'plan' });
    expect(applyAgentSettingsPatch(cur, { promptStyle: 'natural' })).toEqual({ ...cur, promptStyle: 'natural' });
    expect(applyAgentSettingsPatch(cur, { permissionMode: 'auto' })).toEqual({ ...cur, permissionMode: 'auto' });
    // 「확인」은 꺼 둔 모드 — 고를 수 없다
    expect(applyAgentSettingsPatch(cur, { permissionMode: 'confirm' })).toBeNull();
    expect(applyAgentSettingsPatch(cur, { permissionMode: 'nope' })).toBeNull();
    expect(applyAgentSettingsPatch(cur, { promptStyle: 1 })).toBeNull();
    expect(applyAgentSettingsPatch(cur, { token: 'x' })).toBeNull();
    expect(applyAgentSettingsPatch(cur, {})).toBeNull();
    expect(applyAgentSettingsPatch(cur, null)).toBeNull();
  });
});

describe('설정 파일', () => {
  test('없음·깨짐·모르는 값 → 처음 값, auto 는 그대로, 예전 confirm 은 계획', async () => {
    const missing = await readAgentSettings(path.join(dir, 'none.json'));
    expect(missing).toEqual({ settings: DEFAULT_AGENT_SETTINGS, corrupted: false });
    const broken = path.join(dir, 'broken.json');
    await fs.writeFile(broken, '{oops');
    expect(await readAgentSettings(broken)).toEqual({ settings: DEFAULT_AGENT_SETTINGS, corrupted: true });
    expect(decodeAgentSettings('[]').settings).toEqual(DEFAULT_AGENT_SETTINGS);
    expect(decodeAgentSettings('"plan"').settings).toEqual(DEFAULT_AGENT_SETTINGS);
    expect(decodeAgentSettings(JSON.stringify({ permissionMode: 'god', promptStyle: 'loose' })).settings).toEqual(
      DEFAULT_AGENT_SETTINGS,
    );
    const auto = decodeAgentSettings(JSON.stringify({ version: 1, permissionMode: 'auto', promptStyle: 'strict' }));
    expect(auto).toEqual({ settings: { permissionMode: 'auto', promptStyle: 'strict' }, corrupted: false });
    const confirm = decodeAgentSettings(JSON.stringify({ version: 1, permissionMode: 'confirm', promptStyle: 'strict' }));
    expect(confirm.settings).toEqual({ permissionMode: 'plan', promptStyle: 'strict' });
    expect(confirm.corrupted).toBe(true);
    expect(decodeAgentSettings(JSON.stringify({ version: 1, permissionMode: 'plan', promptStyle: 'natural' }))).toEqual({
      settings: { permissionMode: 'plan', promptStyle: 'natural' },
      corrupted: false,
    });
  });

  test('쓰고 다시 읽기, tmp 가 남지 않음, 모양', async () => {
    const file = path.join(dir, 'sub', AGENT_SETTINGS_FILE);
    await writeAgentSettings(file, { permissionMode: 'plan', promptStyle: 'strict' });
    expect((await readAgentSettings(file)).settings).toEqual({ permissionMode: 'plan', promptStyle: 'strict' });
    expect(JSON.parse(await fs.readFile(file, 'utf-8'))).toEqual({
      version: 1,
      permissionMode: 'plan',
      promptStyle: 'strict',
    });
    expect(await fs.readdir(path.dirname(file))).toEqual([AGENT_SETTINGS_FILE]);
  });
});

describe('조회·변경 IPC', () => {
  test('스위치 없음 → 설정 파일을 읽지도 만들지도 않고 null 만', async () => {
    const state = path.join(dir, 'agent-connection.json');
    const settingsFile = path.join(dir, AGENT_SETTINGS_FILE);
    const { ipc, handle } = setup(state, {});
    await handle.ready;
    expect(await ipc.call(AGENT_CHANNEL.settings)).toBeNull();
    expect(await ipc.call(AGENT_CHANNEL.setSettings, {}, { permissionMode: 'plan' })).toBeNull();
    await expect(fs.stat(settingsFile)).rejects.toMatchObject({ code: 'ENOENT' });
    // 파일이 있어도 읽지 않는다(값이 바뀌지 않음)
    await fs.writeFile(settingsFile, JSON.stringify({ version: 1, permissionMode: 'plan', promptStyle: 'strict' }));
    const before = await fs.readFile(settingsFile, 'utf-8');
    const again = setup(state, { [AGENT_PREVIEW_ENV]: '0' });
    await again.handle.ready;
    expect(await again.ipc.call(AGENT_CHANNEL.settings)).toBeNull();
    expect(await again.ipc.call(AGENT_CHANNEL.setSettings, {}, { permissionMode: 'confirm' })).toBeNull();
    expect(await fs.readFile(settingsFile, 'utf-8')).toBe(before);
  });

  test('스위치 있음 → 처음 값, 변경 저장, 다시 띄우면 그 값, 토큰 파일은 그대로', async () => {
    const state = path.join(dir, 'agent-connection.json');
    const token = generateAgentToken();
    await writeConnectionRecord(state, { version: 1, enabled: false, token });
    const tokenBefore = await fs.readFile(state, 'utf-8');
    const settingsFile = path.join(dir, AGENT_SETTINGS_FILE);

    const a = setup(state);
    await a.handle.ready;
    expect(await a.ipc.call(AGENT_CHANNEL.settings)).toEqual(DEFAULT_AGENT_SETTINGS);
    // 조회만으로는 파일을 만들지 않는다
    await expect(fs.stat(settingsFile)).rejects.toMatchObject({ code: 'ENOENT' });

    expect(await a.ipc.call(AGENT_CHANNEL.setSettings, {}, { permissionMode: 'plan' })).toEqual({
      permissionMode: 'plan',
      promptStyle: 'guided',
    });
    expect(await a.ipc.call(AGENT_CHANNEL.setSettings, {}, { promptStyle: 'strict' })).toEqual({
      permissionMode: 'plan',
      promptStyle: 'strict',
    });
    // 잘못된 값은 던지고 아무것도 바꾸지 않는다
    await expect(a.ipc.call(AGENT_CHANNEL.setSettings, {}, { permissionMode: 'confirm' })).rejects.toThrow();
    await expect(a.ipc.call(AGENT_CHANNEL.setSettings, {}, { token: 'x' })).rejects.toThrow();
    expect(await a.ipc.call(AGENT_CHANNEL.settings)).toEqual({ permissionMode: 'plan', promptStyle: 'strict' });

    const saved = await fs.readFile(settingsFile, 'utf-8');
    expect(JSON.parse(saved)).toEqual({ version: 1, permissionMode: 'plan', promptStyle: 'strict' });
    expect(saved).not.toContain(token);
    // 토큰 파일은 글자 그대로
    expect(await fs.readFile(state, 'utf-8')).toBe(tokenBefore);
    expect((await readConnectionRecord(state)).record.token).toBe(token);
    await a.handle.shutdown();

    const b = setup(state);
    await b.handle.ready;
    expect(await b.ipc.call(AGENT_CHANNEL.settings)).toEqual({ permissionMode: 'plan', promptStyle: 'strict' });
    await b.handle.shutdown();
  });

  test('저장된 auto 는 그대로(덩어리 1 파트 1-3), 예전 confirm 은 계획으로 읽는다', async () => {
    const state = path.join(dir, 'agent-connection.json');
    await fs.writeFile(
      path.join(dir, AGENT_SETTINGS_FILE),
      JSON.stringify({ version: 1, permissionMode: 'auto', promptStyle: 'natural' }),
    );
    const { ipc, handle } = setup(state);
    await handle.ready;
    expect(await ipc.call(AGENT_CHANNEL.settings)).toEqual({ permissionMode: 'auto', promptStyle: 'natural' });
    await handle.shutdown();
    await fs.writeFile(
      path.join(dir, AGENT_SETTINGS_FILE),
      JSON.stringify({ version: 1, permissionMode: 'confirm', promptStyle: 'natural' }),
    );
    const again = setup(state);
    await again.handle.ready;
    expect(await again.ipc.call(AGENT_CHANNEL.settings)).toEqual({ permissionMode: 'plan', promptStyle: 'natural' });
    await again.handle.shutdown();
  });

  test('쓰기에 실패하면 던지고 메모리 값도 그대로', async () => {
    // 설정 파일 자리에 폴더가 있으면 rename 이 실패한다
    const state = path.join(dir, 'agent-connection.json');
    await fs.mkdir(path.join(dir, AGENT_SETTINGS_FILE));
    const { ipc, handle } = setup(state);
    await handle.ready;
    await expect(ipc.call(AGENT_CHANNEL.setSettings, {}, { permissionMode: 'plan' })).rejects.toBeTruthy();
    expect(await ipc.call(AGENT_CHANNEL.settings)).toEqual(DEFAULT_AGENT_SETTINGS);
    await handle.shutdown();
  });
});

describe('도구 전달 요청의 context', () => {
  test('getContext 값을 요청마다 싣는다(바뀐 값은 다음 요청부터)', async () => {
    const sent: any[] = [];
    let ctx = { permissionMode: 'plan' as const, promptStyle: 'strict' as const } as any;
    const relay = new AgentToolRelay({
      channel: 'c',
      timeoutMs: 1000,
      getContext: () => ctx,
      pickTarget: () => ({ id: 1, isDestroyed: () => false, send: (_c, p) => sent.push(p) }),
    });
    const p1 = relay.call('tools/call', { name: 'scene_list' });
    expect(sent[0]).toMatchObject({ method: 'tools/call', params: { name: 'scene_list' } });
    expect(sent[0].context).toEqual({ permissionMode: 'plan', promptStyle: 'strict' });
    relay.handleResult(1, { id: sent[0].id, ok: true, result: 1 });
    await p1;
    ctx = { permissionMode: 'confirm', promptStyle: 'natural' };
    const p2 = relay.call('tools/list', {});
    expect(sent[1].context).toEqual({ permissionMode: 'confirm', promptStyle: 'natural' });
    relay.handleResult(1, { id: sent[1].id, ok: true, result: 1 });
    await p2;
  });

  test('getContext 가 없으면 context 칸이 없다(옛 모양)', async () => {
    const sent: any[] = [];
    const relay = new AgentToolRelay({
      channel: 'c',
      timeoutMs: 1000,
      pickTarget: () => ({ id: 1, isDestroyed: () => false, send: (_c, p) => sent.push(p) }),
    });
    const p = relay.call('tools/list', {});
    expect('context' in sent[0]).toBe(false);
    relay.handleResult(1, { id: sent[0].id, ok: true, result: 1 });
    await p;
  });

  test('setupAgentPreview 배선: 창에 보내는 요청에 지금의 설정이 실린다', async () => {
    const state = path.join(dir, 'agent-connection.json');
    const sent: any[] = [];
    const wc = {
      id: 5,
      isDestroyed: () => false,
      send: (channel: string, payload: any) => sent.push({ channel, payload }),
      once: () => {},
    };
    const win = { webContents: wc, isDestroyed: () => false };
    const ipc = fakeIpc();
    const handle = setupAgentPreview({
      ipcMain: ipc.ipcMain,
      app: fakeApp(),
      BrowserWindow: { getAllWindows: () => [win as any], getFocusedWindow: () => win as any },
      log: quietLog,
      env: { [AGENT_PREVIEW_ENV]: '1' },
      appVersion: '1',
      stateFilePath: state,
      port: 0,
      timeoutMs: 2000,
    });
    await handle.ready;
    const s = await ipc.call(AGENT_CHANNEL.setEnabled, {}, true);
    const { token } = await ipc.call(AGENT_CHANNEL.connectionInfo);
    await ipc.call(AGENT_CHANNEL.bridgeReady, { sender: wc });
    await ipc.call(AGENT_CHANNEL.setSettings, {}, { permissionMode: 'plan', promptStyle: 'natural' });

    const pending = fetch(`http://127.0.0.1:${s.port}/mcp`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    }).then((r) => r.json());
    for (let i = 0; i < 50 && sent.length === 0; i++) await new Promise((r) => setTimeout(r, 10));
    expect(sent[0].channel).toBe(AGENT_CHANNEL.toolCall);
    // 연결 종류(덩어리 1 파트 1-3) — 이 중계기는 MCP 접속점의 호출만 넘긴다
    expect(sent[0].payload.context).toEqual({ permissionMode: 'plan', promptStyle: 'natural', connection: 'mcp' });
    expect(JSON.stringify(sent[0].payload)).not.toContain(token);
    await ipc.call(AGENT_CHANNEL.toolResult, { sender: wc }, { id: sent[0].payload.id, ok: true, result: { tools: [] } });
    await pending;
    await handle.shutdown();
  });
});

describe('접속점으로 들어온 요청은 context 를 위조할 수 없다(A3 파트 3)', () => {
  test('MCP 요청의 params·본문에 context 를 넣어도 창에 가는 context 는 main 의 설정, params 는 name·arguments 만', async () => {
    const state = path.join(dir, 'agent-connection.json');
    const sent: any[] = [];
    const wc = {
      id: 7,
      isDestroyed: () => false,
      send: (channel: string, payload: any) => sent.push({ channel, payload }),
      once: () => {},
    };
    const win = { webContents: wc, isDestroyed: () => false };
    const ipc = fakeIpc();
    const handle = setupAgentPreview({
      ipcMain: ipc.ipcMain,
      app: fakeApp(),
      BrowserWindow: { getAllWindows: () => [win as any], getFocusedWindow: () => win as any },
      log: quietLog,
      env: { [AGENT_PREVIEW_ENV]: '1' },
      appVersion: '1',
      stateFilePath: state,
      port: 0,
      timeoutMs: 2000,
    });
    await handle.ready;
    const s = await ipc.call(AGENT_CHANNEL.setEnabled, {}, true);
    const { token } = await ipc.call(AGENT_CHANNEL.connectionInfo);
    await ipc.call(AGENT_CHANNEL.bridgeReady, { sender: wc });
    await ipc.call(AGENT_CHANNEL.setSettings, {}, { permissionMode: 'plan', promptStyle: 'strict' });

    const forged = { permissionMode: 'auto', promptStyle: 'natural', connection: 'in-app' };
    const post = (body: unknown) =>
      fetch(`http://127.0.0.1:${s.port}/mcp`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }).then((r) => r.json());
    const answer = async (i: number) => {
      for (let k = 0; k < 100 && sent.length <= i; k++) await new Promise((r) => setTimeout(r, 10));
      await ipc.call(AGENT_CHANNEL.toolResult, { sender: wc }, { id: sent[i].payload.id, ok: true, result: { content: [] } });
    };

    const p1 = post({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      context: forged,
      params: { name: 'scene_edit', arguments: { edits: [] }, context: forged, _meta: { context: forged } },
    });
    await answer(0);
    await p1;
    const p2 = post({ jsonrpc: '2.0', id: 2, method: 'tools/list', context: forged, params: { context: forged } });
    await answer(1);
    await p2;

    expect(sent).toHaveLength(2);
    for (const { payload } of sent) {
      expect(payload.context).toEqual({ permissionMode: 'plan', promptStyle: 'strict', connection: 'mcp' });
      expect(Object.keys(payload).sort()).toEqual(['context', 'id', 'method', 'params']);
    }
    // tools/call 은 name·arguments 만 옮긴다(arguments 안의 값은 도구의 입력 검사가 받는다 — 모드 칸이 아님)
    expect(sent[0].payload.params).toEqual({ name: 'scene_edit', arguments: { edits: [] } });
    expect(sent[1].payload.params).toEqual({});
    await handle.shutdown();
  });
});

describe('접속점에는 설정을 바꾸는 길이 없다', () => {
  test('설정 변경 같은 MCP 메서드는 「없는 메서드」, 창에 전달하지 않는다', async () => {
    const relay = jest.fn(async () => ({ ok: true as const, result: {} }));
    const deps = { serverInfo: { name: 'sdstudio', version: '1' }, instructions: '', relay };
    for (const method of [
      'agent/setSettings',
      'agent-set-settings',
      'settings/set',
      'permission/set',
      'setPermissionMode',
      'setPromptStyle',
    ]) {
      const r: any = await handleMcpMessage({ jsonrpc: '2.0', id: 1, method, params: { permissionMode: 'auto' } }, undefined, deps);
      expect(r.body.error.code).toBe(JSONRPC_ERROR.methodNotFound);
    }
    expect(relay).not.toHaveBeenCalled();
  });

  test('소스 검사 — 설정을 바꾸는 이름은 main 배선(index.ts)과 설정 저장 파일에만', async () => {
    const agentDir = path.join(__dirname, '..', 'agent');
    const files = (await fs.readdir(agentDir)).filter((f) => /\.ts$/.test(f));
    const SETTER = /setSettings|agent-set-settings|writeAgentSettings|applyAgentSettingsPatch/;
    for (const f of files) {
      const src = (await fs.readFile(path.join(agentDir, f), 'utf-8'))
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/(^|[^:])\/\/[^\n]*/g, '$1');
      const allowed = f === 'index.ts' || f === 'settingsStore.ts';
      expect({ file: f, hit: SETTER.test(src) }).toEqual({ file: f, hit: allowed ? SETTER.test(src) : false });
    }
    // 중계기(확장·다른 도구용)도 설정 파일을 모른다
    const relaySrc = await fs.readFile(path.join(__dirname, '..', '..', '..', 'assets', 'agent', 'mcpb-relay.js'), 'utf-8');
    expect(relaySrc).not.toMatch(/agent-settings|setSettings|permissionMode|promptStyle/);
  });
});
