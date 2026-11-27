/**
 * @jest-environment node
 */
// AI 에이전트 A0 — 숨김 스위치·접속 상태 파일·도구 호출 전달(대상 창·시간 초과)·main 배선.
import os from 'os';
import path from 'path';
import { promises as fs } from 'fs';
import http from 'http';
import { setupAgentPreview } from '../agent';
import {
  decodeConnectionRecord,
  generateAgentToken,
  isValidAgentToken,
  readConnectionRecord,
  writeConnectionRecord,
} from '../agent/connectionStore';
import { AgentToolRelay, NO_WINDOW_MESSAGE, pickAgentTarget } from '../agent/toolRelay';
import {
  AGENT_CHANNEL,
  AGENT_MCP_PORT,
  AGENT_PREVIEW_ENV,
  AGENT_UNAVAILABLE_STATUS,
  agentMcpUrl,
  claudeCodeAddCommand,
  isAgentPreviewEnabled,
} from '../../shared/agentPreview';

let dir: string;
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sdstudio-agent-test-'));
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

function fakeApp() {
  const listeners = new Map<string, ((...a: any[]) => void)[]>();
  return {
    listeners,
    app: {
      on: (ev: string, fn: any) => {
        listeners.set(ev, [...(listeners.get(ev) ?? []), fn]);
      },
    } as any,
    emit: (ev: string, ...args: any[]) => (listeners.get(ev) ?? []).forEach((f) => f(...args)),
  };
}

interface FakeWin {
  win: any;
  sent: { channel: string; payload: any }[];
  wc: any;
}

function fakeWindow(id: number): FakeWin {
  const sent: FakeWin['sent'] = [];
  const destroyedCbs: (() => void)[] = [];
  let destroyed = false;
  const wc = {
    id,
    isDestroyed: () => destroyed,
    send: (channel: string, payload: any) => sent.push({ channel, payload }),
    once: (ev: string, cb: () => void) => {
      if (ev === 'destroyed') destroyedCbs.push(cb);
    },
    destroy: () => {
      destroyed = true;
      destroyedCbs.forEach((c) => c());
    },
  };
  const win = { webContents: wc, isDestroyed: () => destroyed };
  return { win, sent, wc };
}

describe('숨김 스위치', () => {
  test('정확히 1 일 때만', () => {
    expect(isAgentPreviewEnabled({ [AGENT_PREVIEW_ENV]: '1' })).toBe(true);
    expect(isAgentPreviewEnabled({ [AGENT_PREVIEW_ENV]: ' 1 ' })).toBe(true);
    expect(isAgentPreviewEnabled({ [AGENT_PREVIEW_ENV]: 'true' })).toBe(false);
    expect(isAgentPreviewEnabled({ [AGENT_PREVIEW_ENV]: '0' })).toBe(false);
    expect(isAgentPreviewEnabled({})).toBe(false);
    expect(isAgentPreviewEnabled(undefined)).toBe(false);
  });

  test('스위치 없음 — 서버를 열지 않고·파일을 만들지 않고·리스너를 걸지 않고 IPC 는 「없음」만', async () => {
    // 저장된 상태가 「켜짐」이어도 열지 않는다
    const file = path.join(dir, 'agent-connection.json');
    await writeConnectionRecord(file, { version: 1, enabled: true, token: generateAgentToken() });
    const before = await fs.readFile(file, 'utf-8');
    const ipc = fakeIpc();
    const app = fakeApp();
    const createServer = jest.spyOn(http, 'createServer');
    const handle = setupAgentPreview({
      ipcMain: ipc.ipcMain,
      app: app.app,
      BrowserWindow: { getAllWindows: () => [], getFocusedWindow: () => null },
      log: quietLog,
      env: {},
      appVersion: '1',
      stateFilePath: file,
      port: 0,
    });
    await handle.ready;
    expect(handle.available).toBe(false);
    expect(createServer).not.toHaveBeenCalled();
    createServer.mockRestore();
    expect(app.listeners.size).toBe(0);
    expect(await ipc.call(AGENT_CHANNEL.status)).toEqual(AGENT_UNAVAILABLE_STATUS);
    expect(await ipc.call(AGENT_CHANNEL.setEnabled, {}, true)).toEqual(AGENT_UNAVAILABLE_STATUS);
    expect(await ipc.call(AGENT_CHANNEL.regenerateToken)).toEqual(AGENT_UNAVAILABLE_STATUS);
    expect(await ipc.call(AGENT_CHANNEL.connectionInfo)).toBeNull();
    expect(await ipc.call(AGENT_CHANNEL.bridgeReady, { sender: { id: 1 } })).toBe(false);
    expect(await fs.readFile(file, 'utf-8')).toBe(before);
    // 스위치 없음 + 파일 없음 → 파일을 만들지 않는다
    const other = path.join(dir, 'none.json');
    setupAgentPreview({
      ipcMain: fakeIpc().ipcMain,
      app: fakeApp().app,
      BrowserWindow: { getAllWindows: () => [], getFocusedWindow: () => null },
      log: quietLog,
      env: { [AGENT_PREVIEW_ENV]: '0' },
      appVersion: '1',
      stateFilePath: other,
    });
    await expect(fs.stat(other)).rejects.toMatchObject({ code: 'ENOENT' });
  });
});

describe('접속 상태 파일', () => {
  test('없으면 기본 꺼짐·토큰 없음', async () => {
    const r = await readConnectionRecord(path.join(dir, 'x.json'));
    expect(r.record).toEqual({ version: 1, enabled: false, token: null });
    expect(r.corrupted).toBe(false);
  });

  test('토큰 = 32바이트 hex, 매번 다름', () => {
    const a = generateAgentToken();
    const b = generateAgentToken();
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(isValidAgentToken(a)).toBe(true);
    expect(a).not.toBe(b);
  });

  test('쓰고 읽기 왕복', async () => {
    const file = path.join(dir, 'sub', 'agent.json');
    const token = generateAgentToken();
    await writeConnectionRecord(file, { version: 1, enabled: true, token });
    expect((await readConnectionRecord(file)).record).toEqual({ version: 1, enabled: true, token });
    const left = await fs.readdir(path.dirname(file));
    expect(left).toEqual(['agent.json']); // tmp 가 남지 않음
  });

  test('손상된 파일 → 꺼짐 + corrupted', async () => {
    expect(decodeConnectionRecord('{oops').corrupted).toBe(true);
    expect(decodeConnectionRecord('[]').record.enabled).toBe(false);
    const badToken = decodeConnectionRecord(JSON.stringify({ version: 1, enabled: true, token: 'short' }));
    expect(badToken.record).toEqual({ version: 1, enabled: false, token: null });
    expect(badToken.corrupted).toBe(true);
    const file = path.join(dir, 'broken.json');
    await fs.writeFile(file, 'garbage');
    expect((await readConnectionRecord(file)).record.enabled).toBe(false);
  });
});

describe('대상 창 규칙', () => {
  const w = (id: number, destroyed = false) => ({ id, isDestroyed: () => destroyed, send: () => {} });
  test('초점 창 → 마지막 초점 창 → 첫 창, 다리 없는 창·파괴된 창 제외', () => {
    const wins = [w(1), w(2), w(3, true), w(4)];
    const ready = new Set([1, 2, 3]);
    expect(pickAgentTarget({ windows: wins, readyIds: ready, focusedId: 2, lastFocusedId: 1 })?.id).toBe(2);
    expect(pickAgentTarget({ windows: wins, readyIds: ready, focusedId: 4, lastFocusedId: 1 })?.id).toBe(1);
    expect(pickAgentTarget({ windows: wins, readyIds: ready, focusedId: 3, lastFocusedId: 3 })?.id).toBe(1);
    expect(pickAgentTarget({ windows: wins, readyIds: new Set([4]), focusedId: null })?.id).toBe(4);
    expect(pickAgentTarget({ windows: wins, readyIds: new Set(), focusedId: 1 })).toBeUndefined();
  });
});

describe('도구 호출 전달', () => {
  test('창 없음 → unavailable 사유', async () => {
    const relay = new AgentToolRelay({ channel: 'c', pickTarget: () => undefined });
    expect(await relay.call('tools/list', {})).toEqual({ ok: false, unavailable: NO_WINDOW_MESSAGE });
  });

  test('id 로 짝 맞춤·다른 창의 응답은 무시·시간 초과', async () => {
    jest.useFakeTimers();
    try {
      const sent: any[] = [];
      const relay = new AgentToolRelay({
        channel: 'c',
        timeoutMs: 1000,
        pickTarget: () => ({ id: 7, isDestroyed: () => false, send: (_c, p) => sent.push(p) }),
      });
      const p = relay.call('tools/call', { name: 'x' });
      expect(sent).toHaveLength(1);
      expect(relay.handleResult(8, { id: sent[0].id, ok: true, result: 1 })).toBe(false);
      expect(relay.handleResult(7, { id: sent[0].id, ok: true, result: { a: 1 } })).toBe(true);
      await expect(p).resolves.toEqual({ ok: true, result: { a: 1 } });

      const slow = relay.call('tools/list', {});
      jest.advanceTimersByTime(1000);
      const out: any = await slow;
      expect(out.ok).toBe(false);
      expect(out.unavailable).toMatch(/1초 안에 답하지/);
      expect(relay.pendingCount).toBe(0);
      // 늦게 온 응답은 무시
      expect(relay.handleResult(7, { id: sent[1].id, ok: true, result: 1 })).toBe(false);
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('스위치 있음 — 켜기·끄기·토큰·부팅 복원', () => {
  function setup(file: string, wins: FakeWin[] = [], focused: FakeWin | null = null, timeoutMs?: number) {
    const ipc = fakeIpc();
    const app = fakeApp();
    const handle = setupAgentPreview({
      ipcMain: ipc.ipcMain,
      app: app.app,
      BrowserWindow: {
        getAllWindows: () => wins.map((w) => w.win),
        getFocusedWindow: () => (focused ? focused.win : null),
      },
      log: quietLog,
      env: { [AGENT_PREVIEW_ENV]: '1' },
      appVersion: '9.9.9',
      stateFilePath: file,
      port: 0,
      timeoutMs,
    });
    return { ipc, app, handle };
  }

  test('기본 꺼짐 → 켜면 토큰 생성·저장·열림 → 끄면 닫힘', async () => {
    const file = path.join(dir, 'agent-connection.json');
    const { ipc, handle } = setup(file);
    await handle.ready;
    const s0 = await ipc.call(AGENT_CHANNEL.status);
    expect(s0).toMatchObject({ available: true, enabled: false, state: 'off', hasToken: false });
    expect(await ipc.call(AGENT_CHANNEL.connectionInfo)).toBeNull();

    const s1 = await ipc.call(AGENT_CHANNEL.setEnabled, {}, true);
    expect(s1).toMatchObject({ enabled: true, state: 'on', hasToken: true });
    expect(JSON.stringify(s1)).not.toMatch(/[0-9a-f]{64}/); // 상태에는 토큰 값이 없다
    const info = await ipc.call(AGENT_CHANNEL.connectionInfo);
    expect(isValidAgentToken(info.token)).toBe(true);
    expect(info.url).toBe(agentMcpUrl(s1.port));
    const saved = JSON.parse(await fs.readFile(file, 'utf-8'));
    expect(saved).toEqual({ version: 1, enabled: true, token: info.token });

    // 토큰 다시 만들기 → 저장값이 바뀌고 켜짐 유지
    const s2 = await ipc.call(AGENT_CHANNEL.regenerateToken);
    expect(s2.state).toBe('on');
    const info2 = await ipc.call(AGENT_CHANNEL.connectionInfo);
    expect(info2.token).not.toBe(info.token);

    const s3 = await ipc.call(AGENT_CHANNEL.setEnabled, {}, false);
    expect(s3).toMatchObject({ enabled: false, state: 'off' });
    expect(JSON.parse(await fs.readFile(file, 'utf-8')).enabled).toBe(false);
    await handle.shutdown();
  });

  test('저장된 상태가 켜짐이면 부팅 때 연다, will-quit 에 닫는다', async () => {
    const file = path.join(dir, 'agent-connection.json');
    await writeConnectionRecord(file, { version: 1, enabled: true, token: generateAgentToken() });
    const { ipc, app, handle } = setup(file);
    await handle.ready;
    expect((await ipc.call(AGENT_CHANNEL.status)).state).toBe('on');
    app.emit('will-quit');
    await handle.shutdown();
    expect(handle.status().state).toBe('off');
  });

  test('다리 등록한 창으로 도구 호출을 보내고 응답을 받는다, 창이 닫히면 후보에서 빠진다', async () => {
    const file = path.join(dir, 'agent-connection.json');
    const a = fakeWindow(11);
    const { ipc, handle } = setup(file, [a], a);
    await handle.ready;
    const s = await ipc.call(AGENT_CHANNEL.setEnabled, {}, true);
    const { token } = await ipc.call(AGENT_CHANNEL.connectionInfo);
    expect(await ipc.call(AGENT_CHANNEL.bridgeReady, { sender: a.wc })).toBe(true);

    const post = (body: unknown) =>
      fetch(`http://127.0.0.1:${s.port}/mcp`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }).then((r) => r.json());

    const pending = post({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
    for (let i = 0; i < 50 && a.sent.length === 0; i++) await new Promise((r) => setTimeout(r, 10));
    expect(a.sent[0].channel).toBe(AGENT_CHANNEL.toolCall);
    expect(a.sent[0].payload.method).toBe('tools/list');
    await ipc.call(AGENT_CHANNEL.toolResult, { sender: a.wc }, { id: a.sent[0].payload.id, ok: true, result: { tools: [] } });
    expect((await pending).result).toEqual({ tools: [] });

    a.wc.destroy();
    const after: any = await post({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'scene_list' } });
    expect(after.result.isError).toBe(true);
    expect(after.result.content[0].text).toBe(NO_WINDOW_MESSAGE);
    await handle.shutdown();
  });

  test('대상 창이 시간 안에 답하지 않으면 MCP 오류 결과', async () => {
    const file = path.join(dir, 'agent-connection.json');
    const a = fakeWindow(21);
    const { ipc, handle } = setup(file, [a], a, 50);
    await handle.ready;
    const s = await ipc.call(AGENT_CHANNEL.setEnabled, {}, true);
    const { token } = await ipc.call(AGENT_CHANNEL.connectionInfo);
    await ipc.call(AGENT_CHANNEL.bridgeReady, { sender: a.wc });
    const res: any = await fetch(`http://127.0.0.1:${s.port}/mcp`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'scene_list' } }),
    }).then((r) => r.json());
    expect(res.result.isError).toBe(true);
    expect(res.result.content[0].text).toMatch(/답하지 않았습니다/);
    await handle.shutdown();
  });

  test('포트가 사용 중이면 「열지 못함」+ 사유, 포트를 바꾸지 않음', async () => {
    const blocker = http.createServer();
    await new Promise<void>((r) => blocker.listen(0, '127.0.0.1', () => r()));
    const busyPort = (blocker.address() as any).port;
    const ipc = fakeIpc();
    const handle = setupAgentPreview({
      ipcMain: ipc.ipcMain,
      app: fakeApp().app,
      BrowserWindow: { getAllWindows: () => [], getFocusedWindow: () => null },
      log: quietLog,
      env: { [AGENT_PREVIEW_ENV]: '1' },
      appVersion: '1',
      stateFilePath: path.join(dir, 'a.json'),
      port: busyPort,
    });
    await handle.ready;
    const s = await ipc.call(AGENT_CHANNEL.setEnabled, {}, true);
    expect(s.state).toBe('error');
    expect(s.port).toBe(busyPort);
    expect(s.error).toMatch(/다른 프로그램/);
    await handle.shutdown();
    await new Promise<void>((r) => blocker.close(() => r()));
  });
});

describe('공용 상수', () => {
  test('기본 포트·주소·Claude Code 명령 형식', () => {
    expect(AGENT_MCP_PORT).toBe(39217);
    expect(agentMcpUrl()).toBe('http://127.0.0.1:39217/mcp');
    expect(claudeCodeAddCommand('http://127.0.0.1:39217/mcp', 'abc')).toBe(
      'claude mcp add --transport http sdstudio http://127.0.0.1:39217/mcp --header "Authorization: Bearer abc"',
    );
  });

  test('main.ts 는 배선 한 번만(스위치 판정은 agent 모듈 안)', async () => {
    const src = await fs.readFile(path.join(__dirname, '..', 'main.ts'), 'utf-8');
    const code = src.replace(/\/\/[^\n]*/g, '');
    expect(code.match(/setupAgentPreview\(/g)).toHaveLength(1);
    expect(code).not.toMatch(/SDSTUDIO_AGENT_PREVIEW|isAgentPreviewEnabled|AGENT_CHANNEL/);
  });
});
