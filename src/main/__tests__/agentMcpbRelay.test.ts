/**
 * @jest-environment node
 */
// AI 에이전트 연결 실험 — Claude 데스크톱 확장의 중계기(assets/agent/mcpb-relay.js)를 실제 Node 자식 프로세스로 띄워
// stdio 로 말을 걸고, 위쪽은 실제 createMcpHttpServer(가짜 렌더러 중계)에 잇는다. 임시 폴더만 쓴다.
import os from 'os';
import path from 'path';
import net from 'net';
import { promises as fs } from 'fs';
import { spawn, ChildProcessWithoutNullStreams } from 'child_process';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { createMcpHttpServer, McpHttpServer } from '../agent/mcpHttpServer';
import { AGENT_SERVER_INSTRUCTIONS, RelayOutcome } from '../agent/mcpProtocol';
import { buildDesktopExtensionConfig } from '../agent/desktopExtension';

const RELAY_SOURCE = path.join(__dirname, '..', '..', '..', 'assets', 'agent', 'mcpb-relay.js');
const TOKEN_A = 'a1'.repeat(32);
const TOKEN_B = 'b2'.repeat(32);
const SNAPSHOT = [{ name: 'snap_tool', description: 'from snapshot', inputSchema: { type: 'object' } }];
const LIVE = [{ name: 'live_tool', description: 'live', inputSchema: { type: 'object' } }];

let dir: string;
let stateFile: string;
let server: McpHttpServer | null = null;
let serverToken: string | null = TOKEN_A;
const children: ChildProcessWithoutNullStreams[] = [];

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sdstudio-mcpb-relay-'));
  stateFile = path.join(dir, 'agent-connection.json');
  serverToken = TOKEN_A;
  relayDep.mockClear();
});

afterEach(async () => {
  for (const c of children.splice(0)) {
    if (c.exitCode === null && c.signalCode === null) {
      const gone = new Promise((r) => c.once('exit', r));
      c.kill();
      await gone;
    }
  }
  if (server) await server.close();
  server = null;
  await fs.rm(dir, { recursive: true, force: true });
});

async function writeState(enabled: boolean, token: string | null) {
  await fs.writeFile(stateFile, JSON.stringify({ version: 1, enabled, token }));
}

const relayDep: jest.Mock<Promise<RelayOutcome>, [string, any]> = jest.fn(async (method: string, params: any): Promise<RelayOutcome> => {
  if (method === 'tools/list') return { ok: true, result: { tools: LIVE } };
  return {
    ok: true,
    result: { content: [{ type: 'text', text: `called ${params?.name}` }], structuredContent: { n: 1 } },
  };
});

async function startUpstream(): Promise<string> {
  server = createMcpHttpServer({
    port: 0,
    getToken: () => serverToken,
    serverInfo: { name: 'sdstudio', title: 'SDStudio', version: '0.0.0-test' },
    instructions: AGENT_SERVER_INSTRUCTIONS,
    relay: relayDep as any,
  });
  await server.start();
  return `http://127.0.0.1:${server.port}/mcp`;
}

/** 아무도 듣지 않는 루프백 포트. */
async function deadUrl(): Promise<string> {
  const s = net.createServer();
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', () => r()));
  const port = (s.address() as net.AddressInfo).port;
  await new Promise<void>((r) => s.close(() => r()));
  return `http://127.0.0.1:${port}/mcp`;
}

async function installRelay(url: string, extra: Record<string, unknown> = {}): Promise<string> {
  const ext = path.join(dir, 'ext', 'server');
  await fs.mkdir(ext, { recursive: true });
  await fs.copyFile(RELAY_SOURCE, path.join(ext, 'index.js'));
  const config = {
    ...buildDesktopExtensionConfig({
      url,
      stateFile,
      version: '0.0.0-test',
      instructions: 'test instructions',
      tools: SNAPSHOT,
    }),
    timeoutMs: 5000,
    ...extra,
  };
  await fs.writeFile(path.join(ext, 'config.json'), JSON.stringify(config));
  return path.join(ext, 'index.js');
}

interface Relay {
  child: ChildProcessWithoutNullStreams;
  lines: string[];
  stderr: () => string;
  sendRaw(text: string): void;
  request(msg: any): Promise<any>;
  exit: Promise<number | null>;
}

function startRelay(script: string, extraArgs: string[] = []): Relay {
  const child = spawn(process.execPath, [script, ...extraArgs], { stdio: 'pipe' });
  children.push(child);
  const lines: string[] = [];
  let err = '';
  let buf = '';
  const waiters = new Map<unknown, (m: any) => void>();
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk: string) => {
    buf += chunk;
    let at = buf.indexOf('\n');
    while (at !== -1) {
      const line = buf.slice(0, at);
      buf = buf.slice(at + 1);
      lines.push(line);
      const msg = JSON.parse(line);
      const w = waiters.get(msg.id);
      if (w) {
        waiters.delete(msg.id);
        w(msg);
      }
      at = buf.indexOf('\n');
    }
  });
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (c: string) => {
    err += c;
  });
  const exit = new Promise<number | null>((r) => child.once('exit', (code) => r(code)));
  return {
    child,
    lines,
    stderr: () => err,
    exit,
    sendRaw: (text) => child.stdin.write(text),
    request: (msg) =>
      new Promise((resolve) => {
        waiters.set(msg.id, resolve);
        child.stdin.write(`${JSON.stringify(msg)}\n`);
      }),
  };
}

const call = (id: number, name = 'scene_list') => ({
  jsonrpc: '2.0',
  id,
  method: 'tools/call',
  params: { name, arguments: {} },
});

function expectNoToken(r: Relay) {
  for (const t of [TOKEN_A, TOKEN_B]) {
    expect(r.lines.join('\n')).not.toContain(t);
    expect(r.stderr()).not.toContain(t);
  }
  expect(r.stderr()).not.toMatch(/Bearer/);
}

test('SDStudio 가 꺼져 있어도: initialize·ping 은 로컬, tools/list 는 저장된 목록, tools/call 은 「실행 중이 아님」', async () => {
  await writeState(true, TOKEN_A);
  const r = startRelay(await installRelay(await deadUrl()));
  const init = await r.request({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } },
  });
  expect(init.result).toEqual({
    protocolVersion: '2025-06-18',
    capabilities: { tools: { listChanged: false } },
    serverInfo: { name: 'sdstudio', title: 'SDStudio', version: '0.0.0-test' },
    instructions: 'test instructions',
  });
  const unknownVer = await r.request({ jsonrpc: '2.0', id: 9, method: 'initialize', params: { protocolVersion: '1999-01-01' } });
  expect(unknownVer.result.protocolVersion).toBe('2025-11-25');
  expect((await r.request({ jsonrpc: '2.0', id: 2, method: 'ping' })).result).toEqual({});
  expect((await r.request({ jsonrpc: '2.0', id: 3, method: 'tools/list' })).result).toEqual({ tools: SNAPSHOT });
  const c = await r.request(call(4));
  expect(c.result.isError).toBe(true);
  expect(c.result.content[0].text).toContain('실행 중이 아니거나');
  expectNoToken(r);
});

test('상태 파일이 꺼짐·없음·토큰 형식 틀림 → 「꺼져 있습니다」', async () => {
  const url = await startUpstream();
  const r = startRelay(await installRelay(url));
  await writeState(false, TOKEN_A);
  expect((await r.request(call(1))).result.content[0].text).toContain('꺼져 있습니다');
  await writeState(true, 'xyz');
  expect((await r.request(call(2))).result.content[0].text).toContain('꺼져 있습니다');
  await fs.rm(stateFile);
  expect((await r.request(call(3))).result.content[0].text).toContain('꺼져 있습니다');
  expect((await r.request({ jsonrpc: '2.0', id: 4, method: 'tools/list' })).result).toEqual({ tools: SNAPSHOT });
  expect(relayDep).not.toHaveBeenCalled();
  expectNoToken(r);
});

test('켜져 있으면 tools/list·tools/call 을 그대로 전달, 토큰을 다시 만들어도 재시작 없이 동작, 틀린 토큰은 401 사유', async () => {
  relayDep.mockClear();
  const url = await startUpstream();
  await writeState(true, TOKEN_A);
  const r = startRelay(await installRelay(url));
  await r.request({ jsonrpc: '2.0', id: 'i', method: 'initialize', params: { protocolVersion: '2025-11-25' } });
  const list = await r.request({ jsonrpc: '2.0', id: 'L', method: 'tools/list' });
  expect(list).toEqual({ jsonrpc: '2.0', id: 'L', result: { tools: LIVE } });
  const c1 = await r.request(call(7, 'project_overview'));
  expect(c1).toEqual({
    jsonrpc: '2.0',
    id: 7,
    result: { content: [{ type: 'text', text: 'called project_overview' }], structuredContent: { n: 1 } },
  });

  // 토큰 재생성(파일·서버 동시) → 같은 중계기로 계속
  serverToken = TOKEN_B;
  await writeState(true, TOKEN_B);
  expect((await r.request(call(8))).result.content[0].text).toBe('called scene_list');

  // 파일의 토큰이 서버와 다름 → 401 사유
  await writeState(true, TOKEN_A);
  const bad = await r.request(call(9));
  expect(bad.result.isError).toBe(true);
  expect(bad.result.content[0].text).toContain('토큰이 맞지 않습니다');
  // tools/list 는 저장된 목록으로
  expect((await r.request({ jsonrpc: '2.0', id: 10, method: 'tools/list' })).result).toEqual({ tools: SNAPSHOT });

  // 위쪽 JSON-RPC 오류는 그대로 전달
  await writeState(true, TOKEN_B);
  relayDep.mockImplementationOnce(async () => ({ ok: false, error: { code: -32602, message: 'Unknown tool: nope' } }));
  const unknown = await r.request(call(11, 'nope'));
  expect(unknown).toEqual({ jsonrpc: '2.0', id: 11, error: { code: -32602, message: 'Unknown tool: nope' } });
  expectNoToken(r);
});

test('A3 파트 3: initialize 의 지침 — 접속점에 닿으면 접속점의 지침, 꺼짐·틀린 토큰이면 만들 때의 사본', async () => {
  const url = await startUpstream();
  await writeState(true, TOKEN_A);
  const r = startRelay(await installRelay(url));
  const init = (id: number) => r.request({ jsonrpc: '2.0', id, method: 'initialize', params: { protocolVersion: '2025-06-18' } });
  const live = await init(1);
  expect(live.result.instructions).toBe(AGENT_SERVER_INSTRUCTIONS);
  // 나머지 칸은 종전과 같다(협상한 판·도구 목록 바뀜 알림 없음·서버 정보는 사본)
  expect(live.result).toMatchObject({
    protocolVersion: '2025-06-18',
    capabilities: { tools: { listChanged: false } },
    serverInfo: { name: 'sdstudio', title: 'SDStudio', version: '0.0.0-test' },
  });
  // 렌더러로는 넘기지 않는다(main 이 initialize 를 스스로 답함)
  expect(relayDep).not.toHaveBeenCalled();
  // 꺼짐 → 사본
  await writeState(false, TOKEN_A);
  expect((await init(2)).result.instructions).toBe('test instructions');
  // 틀린 토큰(401) → 사본
  await writeState(true, TOKEN_B);
  expect((await init(3)).result.instructions).toBe('test instructions');
  // 다시 맞으면 접속점의 것
  await writeState(true, TOKEN_A);
  expect((await init(4)).result.instructions).toBe(AGENT_SERVER_INSTRUCTIONS);
  expectNoToken(r);
});

test('A3 파트 3: 접속점이 받기만 하고 답하지 않으면 initialize 는 짧게(약 3초) 기다린 뒤 사본으로 답한다', async () => {
  await writeState(true, TOKEN_A);
  const sockets: net.Socket[] = [];
  const silent = net.createServer((sock) => sockets.push(sock));
  await new Promise<void>((r) => silent.listen(0, '127.0.0.1', () => r()));
  try {
    const port = (silent.address() as net.AddressInfo).port;
    // 도구 호출 한도(timeoutMs)는 길게 — initialize 는 그것과 따로 짧은 한도를 쓴다
    const r = startRelay(await installRelay(`http://127.0.0.1:${port}/mcp`, { timeoutMs: 30000 }));
    const started = Date.now();
    const init = await r.request({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25' } });
    const took = Date.now() - started;
    expect(init.result.instructions).toBe('test instructions');
    expect(took).toBeLessThan(8000);
    expectNoToken(r);
  } finally {
    sockets.forEach((x) => x.destroy());
    await new Promise<void>((r) => silent.close(() => r()));
  }
}, 15000);

test('동시 요청을 따로 처리하고 짝을 맞춘다', async () => {
  const url = await startUpstream();
  await writeState(true, TOKEN_A);
  const r = startRelay(await installRelay(url));
  const replies = await Promise.all([1, 2, 3, 4, 5].map((i) => r.request(call(i, `t${i}`))));
  replies.forEach((m, i) => expect(m.result.content[0].text).toBe(`called t${i + 1}`));
});

test('시간 초과 → 시간 초과 사유', async () => {
  const url = await startUpstream();
  await writeState(true, TOKEN_A);
  relayDep.mockImplementationOnce(() => new Promise((res) => setTimeout(() => res({ ok: true, result: {} }), 1500)));
  const r = startRelay(await installRelay(url, { timeoutMs: 300 }));
  const c = await r.request(call(1));
  expect(c.result.isError).toBe(true);
  expect(c.result.content[0].text).toContain('안에 답하지 않았습니다');
  await new Promise((res) => setTimeout(res, 1300));
});

test('A3 파트 5: 호스트의 취소 알림(notifications/cancelled) → 접속점으로 가는 요청을 끊고(SDStudio 가 그 호출을 포기) 그 요청에는 답하지 않는다', async () => {
  const url = await startUpstream();
  await writeState(true, TOKEN_A);
  let aborted = false;
  relayDep.mockImplementationOnce(
    (_method: string, _params: unknown, signal?: AbortSignal) =>
      new Promise((res) => {
        signal?.addEventListener('abort', () => {
          aborted = true;
        });
        setTimeout(() => res({ ok: true, result: { content: [{ type: 'text', text: 'late' }] } }), 2500);
      }),
  );
  const r = startRelay(await installRelay(url, { timeoutMs: 30000 }));
  r.sendRaw(`${JSON.stringify(call(7))}\n`);
  await new Promise((res) => setTimeout(res, 400));
  expect(aborted).toBe(false);
  // 다른 id 의 취소는 영향 없음
  r.sendRaw(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 99 } })}\n`);
  await new Promise((res) => setTimeout(res, 200));
  expect(aborted).toBe(false);
  r.sendRaw(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 7, reason: 'timeout' } })}\n`);
  await new Promise((res) => setTimeout(res, 600));
  expect(aborted).toBe(true);
  // 중계기는 계속 살아 있고, 취소된 요청(id 7)의 답은 끝까지 나오지 않는다
  const ping = await r.request({ jsonrpc: '2.0', id: 8, method: 'ping' });
  expect(ping.result).toEqual({});
  await new Promise((res) => setTimeout(res, 2300));
  expect(r.lines.some((l) => JSON.parse(l).id === 7)).toBe(false);
  expectNoToken(r);
}, 15000);

test('알림·응답은 출력 없음, 깨진 줄 -32700, 배치 -32600, 모르는 메서드 -32601, CRLF·조각난 입력, stdin 끝 → 종료 0', async () => {
  await writeState(true, TOKEN_A);
  const r = startRelay(await installRelay(await deadUrl()));
  r.sendRaw('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
  r.sendRaw('{"jsonrpc":"2.0","id":"x","result":{}}\n');
  r.sendRaw('not json\n');
  r.sendRaw('[{"jsonrpc":"2.0","id":1,"method":"ping"}]\r\n');
  // 한 메시지를 여러 조각으로(여러 바이트 문자 중간에서 끊기)
  const raw = Buffer.from('{"jsonrpc":"2.0","id":"한글","method":"resources/list"}\r\n', 'utf8');
  r.child.stdin.write(raw.subarray(0, 30));
  await new Promise((res) => setTimeout(res, 50));
  r.child.stdin.write(raw.subarray(30));
  const unknown = await r.request({ jsonrpc: '2.0', id: 'last', method: 'ping' });
  expect(unknown.result).toEqual({});
  r.child.stdin.end();
  expect(await r.exit).toBe(0);
  const msgs = r.lines.map((l) => JSON.parse(l));
  expect(msgs).toEqual([
    { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } },
    { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Batch requests are not supported' } },
    { jsonrpc: '2.0', id: '한글', error: { code: -32601, message: 'Method not found: resources/list' } },
    { jsonrpc: '2.0', id: 'last', result: {} },
  ]);
});

test('stdin 끝 → 진행 중인 답을 쓴 뒤 종료 0', async () => {
  const url = await startUpstream();
  await writeState(true, TOKEN_A);
  relayDep.mockImplementationOnce(
    () => new Promise((res) => setTimeout(() => res({ ok: true, result: { content: [] } }), 300)),
  );
  const r = startRelay(await installRelay(url));
  r.child.stdin.end(`${JSON.stringify(call(1))}\n`);
  expect(await r.exit).toBe(0);
  expect(r.lines.map((l) => JSON.parse(l))).toEqual([{ jsonrpc: '2.0', id: 1, result: { content: [] } }]);
});

test('설정 주소가 루프백이 아니면 시작하지 않는다(exit 1)', async () => {
  const r = startRelay(await installRelay('http://example.com:39217/mcp'));
  expect(await r.exit).toBe(1);
  expect(r.lines).toEqual([]);
  expect(r.stderr()).toContain('cannot start');
});

test('공식 SDK StdioClientTransport + Client 로 listTools·callTool', async () => {
  const url = await startUpstream();
  await writeState(true, TOKEN_A);
  const script = await installRelay(url);
  const transport = new StdioClientTransport({ command: process.execPath, args: [script], stderr: 'pipe' });
  const client = new Client({ name: 'sdk-stdio-test', version: '1.0.0' });
  await client.connect(transport);
  try {
    expect(client.getServerVersion()?.name).toBe('sdstudio');
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toEqual(['live_tool']);
    const res: any = await client.callTool({ name: 'live_tool', arguments: {} });
    expect(res.content[0].text).toBe('called live_tool');
  } finally {
    await client.close();
  }
});

test('첫 인자로 받은 설정 파일을 읽는다(다른 도구용 — 스크립트 옆에 config.json 이 없어도)', async () => {
  const url = await startUpstream();
  await writeState(true, TOKEN_A);
  // 한글·공백이 든 다른 폴더에 설정, 스크립트는 자산 원본 그대로(옆에 config.json 없음)
  const cfgDir = path.join(dir, 'agent relay 설정');
  await fs.mkdir(cfgDir, { recursive: true });
  const cfgPath = path.join(cfgDir, 'config.json');
  await fs.writeFile(
    cfgPath,
    JSON.stringify({
      ...buildDesktopExtensionConfig({ url, stateFile, version: '0.0.0-argv', instructions: 'argv', tools: SNAPSHOT }),
      timeoutMs: 5000,
    }),
  );
  await expect(fs.stat(path.join(path.dirname(RELAY_SOURCE), 'config.json'))).rejects.toMatchObject({ code: 'ENOENT' });
  const r = startRelay(RELAY_SOURCE, [cfgPath]);
  const init = await r.request({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25' } });
  expect(init.result.serverInfo.version).toBe('0.0.0-argv');
  // 접속점에 닿으면 지침은 접속점의 지금 값(A3 파트 3) — 사본 'argv' 가 아니라
  expect(init.result.instructions).toBe(AGENT_SERVER_INSTRUCTIONS);
  expect((await r.request(call(2, 'project_overview'))).result.content[0].text).toBe('called project_overview');
  expectNoToken(r);
});

test('인자가 없으면 스크립트 옆 config.json(확장과 같은 동작), 인자 파일이 없으면 시작하지 않는다', async () => {
  // 자산 원본 옆에는 config.json 이 없다 → 인자 없이 띄우면 exit 1
  const bare = startRelay(RELAY_SOURCE);
  expect(await bare.exit).toBe(1);
  expect(bare.stderr()).toContain('cannot start');
  const missing = startRelay(RELAY_SOURCE, [path.join(dir, 'none.json')]);
  expect(await missing.exit).toBe(1);
  expect(missing.lines).toEqual([]);
});
