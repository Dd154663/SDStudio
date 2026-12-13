/**
 * @jest-environment node
 */
// AI 에이전트 A3 파트 5 — main 쪽: 시간 초과 사슬, 도구 전달의 취소(자기 시간 초과·HTTP 끊김·창/접속점 닫힘 → 취소 채널),
// 작업 표시줄 깜박임(초점이 없을 때만, focus·show 를 부르지 않음).
import os from 'os';
import path from 'path';
import http from 'http';
import { promises as fs } from 'fs';
import { setupAgentPreview } from '../agent';
import { AgentToolRelay, CALLER_GONE_MESSAGE } from '../agent/toolRelay';
import { createMcpHttpServer, McpHttpServer } from '../agent/mcpHttpServer';
import { AGENT_SERVER_INSTRUCTIONS, RelayOutcome } from '../agent/mcpProtocol';
import { buildDesktopExtensionConfig, DESKTOP_EXTENSION_TIMEOUT_MS } from '../agent/desktopExtension';
import { createAgentAttention } from '../agent/attention';
import {
  AGENT_CHANNEL,
  AGENT_CODEX_TOOL_TIMEOUT_SEC,
  AGENT_CONFIRM_TIMEOUT_MS,
  AGENT_HOST_TOOL_TIMEOUT_MS,
  AGENT_PREVIEW_ENV,
  AGENT_RELAY_TIMEOUT_MS,
  AGENT_TOOL_CALL_TIMEOUT_MS,
} from '../../shared/agentPreview';

const quietLog = { info: () => {}, warn: () => {} };
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(cond: () => boolean, ms = 2000) {
  for (let t = 0; t < ms && !cond(); t += 10) await wait(10);
}

describe('시간 초과 사슬', () => {
  test('확인 대기(45) < main 전달(50) < 중계기 config(55) < 호스트(60), Codex 조각은 60 그대로', () => {
    expect(AGENT_CONFIRM_TIMEOUT_MS).toBe(45_000);
    expect(AGENT_TOOL_CALL_TIMEOUT_MS).toBe(50_000);
    expect(AGENT_RELAY_TIMEOUT_MS).toBe(55_000);
    expect(AGENT_CONFIRM_TIMEOUT_MS).toBeLessThan(AGENT_TOOL_CALL_TIMEOUT_MS);
    expect(AGENT_TOOL_CALL_TIMEOUT_MS).toBeLessThan(AGENT_RELAY_TIMEOUT_MS);
    expect(AGENT_RELAY_TIMEOUT_MS).toBeLessThan(AGENT_HOST_TOOL_TIMEOUT_MS);
    expect(AGENT_HOST_TOOL_TIMEOUT_MS).toBe(60_000);
    expect(AGENT_CODEX_TOOL_TIMEOUT_SEC).toBe(60);
    expect(AGENT_CODEX_TOOL_TIMEOUT_SEC * 1000).toBeGreaterThan(AGENT_RELAY_TIMEOUT_MS);
    // 새로 만드는 확장·다른 도구용 설정의 config.json 에 박히는 값
    expect(DESKTOP_EXTENSION_TIMEOUT_MS).toBe(AGENT_RELAY_TIMEOUT_MS);
    const config = buildDesktopExtensionConfig({
      url: 'http://127.0.0.1:1/mcp',
      stateFile: 's',
      version: '1',
      instructions: AGENT_SERVER_INSTRUCTIONS,
      tools: [],
    });
    expect(config.timeoutMs).toBe(55_000);
  });
});

describe('도구 전달의 취소(toolRelay)', () => {
  function win(id: number) {
    const sent: { channel: string; payload: any }[] = [];
    let destroyed = false;
    return {
      sent,
      destroy: () => {
        destroyed = true;
      },
      w: { id, isDestroyed: () => destroyed, send: (channel: string, payload: any) => sent.push({ channel, payload }) },
    };
  }

  test('자기 시간 초과 → 그 호출 id의 취소를 보낸 창에 보낸다', async () => {
    jest.useFakeTimers();
    try {
      const a = win(1);
      const relay = new AgentToolRelay({ channel: 'call', cancelChannel: 'cancel', timeoutMs: 1000, pickTarget: () => a.w });
      const p = relay.call('tools/call', { name: 'scene_prompt_edit' });
      const id = a.sent[0].payload.id;
      jest.advanceTimersByTime(1000);
      expect((await p as any).unavailable).toMatch(/1초 안에 답하지/);
      expect(a.sent[1]).toEqual({ channel: 'cancel', payload: { id } });
      // 늦은 응답은 무시
      expect(relay.handleResult(1, { id, ok: true, result: {} })).toBe(false);
    } finally {
      jest.useRealTimers();
    }
  });

  test('요청을 보낸 쪽이 끊으면(signal abort) 기다리지 않고 끝내고 취소를 보낸다 / 이미 끊긴 요청은 보내지 않는다', async () => {
    const a = win(2);
    const relay = new AgentToolRelay({ channel: 'call', cancelChannel: 'cancel', timeoutMs: 60_000, pickTarget: () => a.w });
    const caller = new AbortController();
    const p = relay.call('tools/call', { name: 'x' }, caller.signal);
    const id = a.sent[0].payload.id;
    caller.abort();
    await expect(p).resolves.toEqual({ ok: false, unavailable: CALLER_GONE_MESSAGE });
    expect(a.sent.map((s) => s.channel)).toEqual(['call', 'cancel']);
    expect(a.sent[1].payload).toEqual({ id });
    expect(relay.pendingCount).toBe(0);
    await expect(relay.call('tools/call', { name: 'x' }, caller.signal)).resolves.toEqual({ ok: false, unavailable: CALLER_GONE_MESSAGE });
    expect(a.sent).toHaveLength(2);
  });

  test('답이 온 호출에는 취소를 보내지 않는다(그 뒤 signal이 abort 돼도), abort()는 살아 있는 창에만 취소', async () => {
    const a = win(3);
    const b = win(4);
    let target = a.w;
    const relay = new AgentToolRelay({ channel: 'call', cancelChannel: 'cancel', timeoutMs: 60_000, pickTarget: () => target });
    const caller = new AbortController();
    const p = relay.call('tools/call', {}, caller.signal);
    relay.handleResult(3, { id: a.sent[0].payload.id, ok: true, result: { ok: 1 } });
    await expect(p).resolves.toEqual({ ok: true, result: { ok: 1 } });
    caller.abort();
    expect(a.sent).toHaveLength(1);

    const pa = relay.call('tools/call', {});
    target = b.w;
    const pb = relay.call('tools/call', {});
    b.destroy();
    relay.abort('꺼짐');
    await expect(pa).resolves.toEqual({ ok: false, unavailable: '꺼짐' });
    await expect(pb).resolves.toEqual({ ok: false, unavailable: '꺼짐' });
    expect(a.sent.map((s) => s.channel)).toEqual(['call', 'call', 'cancel']);
    expect(b.sent.map((s) => s.channel)).toEqual(['call']); // 파괴된 창에는 보내지 않음
  });

  test('cancelChannel이 없으면 취소를 보내지 않는다(옛 배선)', async () => {
    jest.useFakeTimers();
    try {
      const a = win(5);
      const relay = new AgentToolRelay({ channel: 'call', timeoutMs: 10, pickTarget: () => a.w });
      const p = relay.call('tools/list', {});
      jest.advanceTimersByTime(10);
      await p;
      expect(a.sent).toHaveLength(1);
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('HTTP 접속점 — 요청을 보낸 쪽의 끊김 감지', () => {
  let server: McpHttpServer;
  let signals: (AbortSignal | undefined)[];
  let release: (() => void) | undefined;
  const TOKEN = 'b'.repeat(64);

  beforeEach(async () => {
    signals = [];
    release = undefined;
    server = createMcpHttpServer({
      port: 0,
      getToken: () => TOKEN,
      serverInfo: { name: 'sdstudio', version: '1' },
      instructions: 'x',
      relay: (_m, _p, signal) => {
        signals.push(signal);
        return new Promise<RelayOutcome>((resolve) => {
          release = () => resolve({ ok: true, result: { content: [] } });
          signal?.addEventListener('abort', () => resolve({ ok: false, unavailable: 'gone' }));
        });
      },
    });
    await server.start();
  });
  afterEach(async () => {
    await server.close();
  });

  function post(body: unknown) {
    const text = JSON.stringify(body);
    const req = http.request({
      host: '127.0.0.1',
      port: server.port,
      path: '/mcp',
      method: 'POST',
      agent: false,
      headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(text) },
    });
    const done = new Promise<{ status?: number; body: string }>((resolve, reject) => {
      req.on('response', (res) => {
        let b = '';
        res.on('data', (c) => (b += c));
        res.on('end', () => resolve({ status: res.statusCode, body: b }));
      });
      req.on('error', reject);
    });
    req.end(text);
    return { req, done };
  }

  test('답하기 전에 클라이언트가 끊으면 relay의 signal이 abort 된다', async () => {
    const { req, done } = post({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'scene_prompt_edit' } });
    done.catch(() => {});
    await until(() => signals.length === 1);
    expect(signals[0]).toBeDefined();
    expect(signals[0]!.aborted).toBe(false);
    req.destroy(); // 옛 확장의 중계기가 40초에 하는 일
    await until(() => signals[0]!.aborted);
    expect(signals[0]!.aborted).toBe(true);
  });

  test('정상으로 답하면 signal은 abort 되지 않는다', async () => {
    const { done } = post({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'scene_read' } });
    await until(() => signals.length === 1 && !!release);
    release!();
    const res = await done;
    expect(res.status).toBe(200);
    expect(JSON.parse(res.body).result).toEqual({ content: [] });
    await wait(30);
    expect(signals[0]!.aborted).toBe(false);
  });
});

describe('main 배선 — 끊김이 창에 취소 채널로 나간다 · 깜박임 IPC', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sdstudio-agent-confirm-'));
  });
  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });

  function fakeIpc() {
    const handlers = new Map<string, (...a: any[]) => any>();
    return {
      ipcMain: { handle: (ch: string, fn: any) => handlers.set(ch, fn) } as any,
      call: (ch: string, event: any = {}, ...args: any[]) => handlers.get(ch)!(event, ...args),
    };
  }
  function fakeWindow(id: number, focused = false) {
    const sent: { channel: string; payload: any }[] = [];
    const listeners: Record<string, (() => void)[]> = {};
    const wc = {
      id,
      isDestroyed: () => false,
      send: (channel: string, payload: any) => sent.push({ channel, payload }),
      once: () => {},
    };
    const win = {
      webContents: wc,
      isDestroyed: () => false,
      isFocused: jest.fn(() => focused),
      flashFrame: jest.fn(),
      focus: jest.fn(),
      show: jest.fn(),
      restore: jest.fn(),
      moveTop: jest.fn(),
      once: jest.fn((ev: string, l: () => void) => (listeners[ev] = [...(listeners[ev] ?? []), l])),
      removeListener: jest.fn((ev: string, l: () => void) => (listeners[ev] = (listeners[ev] ?? []).filter((x) => x !== l))),
      emit: (ev: string) => {
        const ls = listeners[ev] ?? [];
        listeners[ev] = [];
        ls.forEach((l) => l());
      },
    };
    return { win, wc, sent };
  }
  function setup(wins: any[], env: Record<string, string> = { [AGENT_PREVIEW_ENV]: '1' }) {
    const ipc = fakeIpc();
    const handle = setupAgentPreview({
      ipcMain: ipc.ipcMain,
      app: { on: () => {} } as any,
      BrowserWindow: { getAllWindows: () => wins, getFocusedWindow: () => wins[0] ?? null },
      log: quietLog,
      env,
      appVersion: '1',
      stateFilePath: path.join(dir, 'agent-connection.json'),
      port: 0,
    });
    return { ipc, handle };
  }

  test('HTTP 요청이 끊기면 그 호출 id의 취소가 창에 간다', async () => {
    const a = fakeWindow(31);
    const { ipc, handle } = setup([a.win]);
    await handle.ready;
    const s = await ipc.call(AGENT_CHANNEL.setEnabled, {}, true);
    const { token } = await ipc.call(AGENT_CHANNEL.connectionInfo);
    await ipc.call(AGENT_CHANNEL.bridgeReady, { sender: a.wc });
    const text = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'scene_prompt_edit', arguments: {} } });
    const req = http.request({
      host: '127.0.0.1',
      port: s.port,
      path: '/mcp',
      method: 'POST',
      agent: false,
      headers: { Authorization: `Bearer ${token}`, 'Content-Length': Buffer.byteLength(text) },
    });
    req.on('error', () => {});
    req.end(text);
    await until(() => a.sent.length === 1);
    expect(a.sent[0].channel).toBe(AGENT_CHANNEL.toolCall);
    const id = a.sent[0].payload.id;
    req.destroy();
    await until(() => a.sent.length === 2);
    expect(a.sent[1]).toEqual({ channel: AGENT_CHANNEL.toolCancel, payload: { id } });
    // 창이 늦게 답해도 무시된다
    expect(await ipc.call(AGENT_CHANNEL.toolResult, { sender: a.wc }, { id, ok: true, result: {} })).toBe(false);
    await handle.shutdown();
  });

  test('접속점을 끄면 기다리던 호출의 취소가 창에 간다', async () => {
    const a = fakeWindow(32);
    const { ipc, handle } = setup([a.win]);
    await handle.ready;
    const s = await ipc.call(AGENT_CHANNEL.setEnabled, {}, true);
    const { token } = await ipc.call(AGENT_CHANNEL.connectionInfo);
    await ipc.call(AGENT_CHANNEL.bridgeReady, { sender: a.wc });
    const res = fetch(`http://127.0.0.1:${s.port}/mcp`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'scene_prompt_edit' } }),
    }).catch(() => undefined);
    await until(() => a.sent.length === 1);
    await ipc.call(AGENT_CHANNEL.setEnabled, {}, false);
    expect(a.sent.map((x) => x.channel)).toEqual([AGENT_CHANNEL.toolCall, AGENT_CHANNEL.toolCancel]);
    await res;
    await handle.shutdown();
  });

  test('깜박임 IPC: 초점이 없을 때만 켜고, 끄기·초점을 받으면 끈다. focus·show·restore·moveTop은 부르지 않는다', async () => {
    const away = fakeWindow(41, false);
    const here = fakeWindow(42, true);
    const { ipc, handle } = setup([away.win, here.win]);
    await handle.ready;
    expect(await ipc.call(AGENT_CHANNEL.attention, { sender: here.wc }, true)).toBe(false);
    expect(here.win.flashFrame).not.toHaveBeenCalled();
    expect(await ipc.call(AGENT_CHANNEL.attention, { sender: away.wc }, true)).toBe(true);
    expect(away.win.flashFrame).toHaveBeenLastCalledWith(true);
    expect(await ipc.call(AGENT_CHANNEL.attention, { sender: away.wc }, false)).toBe(false);
    expect(away.win.flashFrame).toHaveBeenLastCalledWith(false);
    // 다시 켠 뒤 사용자가 창을 누르면(focus) 스스로 끈다
    await ipc.call(AGENT_CHANNEL.attention, { sender: away.wc }, true);
    away.win.emit('focus');
    expect(away.win.flashFrame).toHaveBeenLastCalledWith(false);
    // 끄기를 또 보내도 flashFrame(false) 를 더 부르지 않는다(이미 꺼짐)
    const n = away.win.flashFrame.mock.calls.length;
    await ipc.call(AGENT_CHANNEL.attention, { sender: away.wc }, false);
    expect(away.win.flashFrame.mock.calls.length).toBe(n);
    // 모르는 창·이상한 보낸 쪽
    expect(await ipc.call(AGENT_CHANNEL.attention, { sender: { id: 999 } }, true)).toBe(false);
    expect(await ipc.call(AGENT_CHANNEL.attention, {}, true)).toBe(false);
    for (const w of [away.win, here.win]) {
      expect(w.focus).not.toHaveBeenCalled();
      expect(w.show).not.toHaveBeenCalled();
      expect(w.restore).not.toHaveBeenCalled();
      expect(w.moveTop).not.toHaveBeenCalled();
    }
    await handle.shutdown();
  });

  test('스위치가 없으면 깜박임 채널은 아무 일도 하지 않는다', async () => {
    const away = fakeWindow(51, false);
    const { ipc } = setup([away.win], { [AGENT_PREVIEW_ENV]: '0' });
    expect(await ipc.call(AGENT_CHANNEL.attention, { sender: away.wc }, true)).toBe(false);
    expect(away.win.flashFrame).not.toHaveBeenCalled();
  });

  test('createAgentAttention: 창이 없거나 파괴됐으면 아무 일도 하지 않음, 같은 창에 두 번 켜도 리스너 하나', () => {
    const att = createAgentAttention();
    expect(att.set(undefined, true)).toBe(false);
    const w = fakeWindow(61, false).win;
    expect(att.set(w as any, true)).toBe(true);
    expect(att.set(w as any, true)).toBe(true);
    expect(w.once).toHaveBeenCalledTimes(1);
    expect(w.flashFrame).toHaveBeenCalledTimes(1);
    const dead = { ...fakeWindow(62, false).win, isDestroyed: () => true };
    expect(att.set(dead as any, true)).toBe(false);
    expect(dead.flashFrame).not.toHaveBeenCalled();
  });
});
