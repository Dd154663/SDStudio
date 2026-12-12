/**
 * @jest-environment node
 */
// AI 에이전트 A0 — 로컬 MCP 접속점(실제 127.0.0.1 서버)의 보안 검사·JSON-RPC 흐름.
import http from 'http';
import { createMcpHttpServer, McpHttpServer, tokenMatches } from '../agent/mcpHttpServer';
import {
  AGENT_SERVER_INSTRUCTIONS,
  LATEST_PROTOCOL_VERSION,
  negotiateProtocolVersion,
  RelayOutcome,
} from '../agent/mcpProtocol';

const TOKEN = 'a'.repeat(64);

interface Res {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: string;
}

function request(
  port: number,
  opts: { method?: string; path?: string; headers?: Record<string, string>; body?: string },
): Promise<Res> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        method: opts.method ?? 'POST',
        path: opts.path ?? '/mcp',
        headers: opts.headers,
      },
      (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (c) => (body += c));
        res.on('end', () => resolve({ status: res.statusCode || 0, headers: res.headers, body }));
      },
    );
    req.on('error', reject);
    if (opts.body !== undefined) req.write(opts.body);
    req.end();
  });
}

let server: McpHttpServer;
let relay: jest.Mock<Promise<RelayOutcome>, [string, any, AbortSignal?]>;
let port: number;

function authed(extra?: Record<string, string>): Record<string, string> {
  return {
    Host: `127.0.0.1:${port}`,
    Authorization: `Bearer ${TOKEN}`,
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
    ...(extra ?? {}),
  };
}

function rpc(body: unknown, extra?: Record<string, string>) {
  return request(port, { headers: authed(extra), body: JSON.stringify(body) });
}

beforeEach(async () => {
  relay = jest.fn(async (method: string, params: any): Promise<RelayOutcome> => {
    if (method === 'tools/list') return { ok: true, result: { tools: [{ name: 'x', inputSchema: { type: 'object' } }] } };
    if (params?.name === 'boom') return { ok: true, result: { content: [{ type: 'text', text: 'bad' }], isError: true } };
    if (params?.name === 'unknown') return { ok: false, error: { code: -32602, message: 'Unknown tool: unknown' } };
    if (params?.name === 'nowindow') return { ok: false, unavailable: '창 없음' };
    return { ok: true, result: { content: [{ type: 'text', text: 'ok' }] } };
  });
  server = createMcpHttpServer({
    port: 0,
    getToken: () => TOKEN,
    serverInfo: { name: 'sdstudio', title: 'SDStudio', version: '0.0.0-test' },
    instructions: AGENT_SERVER_INSTRUCTIONS,
    relay,
    maxBodyBytes: 4096,
  });
  await server.start();
  port = server.port;
});

afterEach(async () => {
  await server.close();
});

describe('보안 검사', () => {
  test('127.0.0.1 에만 열린다', () => {
    expect(server.isListening()).toBe(true);
    expect(port).toBeGreaterThan(0);
  });

  test('인증 없음·틀림 → 401, CORS 헤더 없음', async () => {
    const none = await request(port, { headers: { Host: `127.0.0.1:${port}` }, body: '{}' });
    expect(none.status).toBe(401);
    expect(none.headers['access-control-allow-origin']).toBeUndefined();
    const wrong = await rpc({ jsonrpc: '2.0', id: 1, method: 'ping' }, { Authorization: 'Bearer ' + 'b'.repeat(64) });
    expect(wrong.status).toBe(401);
    const notBearer = await rpc({ jsonrpc: '2.0', id: 1, method: 'ping' }, { Authorization: TOKEN });
    expect(notBearer.status).toBe(401);
  });

  test('토큰이 없으면(getToken null) 무엇이든 401', async () => {
    await server.close();
    server = createMcpHttpServer({
      port: 0,
      getToken: () => null,
      serverInfo: { name: 's', version: '1' },
      instructions: '',
      relay,
    });
    await server.start();
    port = server.port;
    expect((await rpc({ jsonrpc: '2.0', id: 1, method: 'ping' })).status).toBe(401);
  });

  test('Host 불일치 → 403(DNS rebinding)', async () => {
    const res = await rpc({ jsonrpc: '2.0', id: 1, method: 'ping' }, { Host: `evil.example:${port}` });
    expect(res.status).toBe(403);
    const otherPort = await rpc({ jsonrpc: '2.0', id: 1, method: 'ping' }, { Host: `127.0.0.1:${port + 1}` });
    expect(otherPort.status).toBe(403);
    const local = await rpc({ jsonrpc: '2.0', id: 1, method: 'ping' }, { Host: `localhost:${port}` });
    expect(local.status).toBe(200);
  });

  test('Origin 이 붙으면 403 — 인증이 맞아도', async () => {
    const res = await rpc({ jsonrpc: '2.0', id: 1, method: 'ping' }, { Origin: `http://127.0.0.1:${port}` });
    expect(res.status).toBe(403);
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
    expect(relay).not.toHaveBeenCalled();
  });

  test('OPTIONS → 403(사전 요청에 CORS 허용을 주지 않음)', async () => {
    const res = await request(port, { method: 'OPTIONS', headers: authed() });
    expect(res.status).toBe(403);
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
    expect(res.headers['access-control-allow-methods']).toBeUndefined();
  });

  test('GET·DELETE → 405 + Allow: POST', async () => {
    const get = await request(port, { method: 'GET', headers: authed() });
    expect(get.status).toBe(405);
    expect(get.headers.allow).toBe('POST');
    const del = await request(port, { method: 'DELETE', headers: authed() });
    expect(del.status).toBe(405);
  });

  test('경로 불일치 → 404', async () => {
    const res = await request(port, { path: '/other', headers: authed(), body: '{}' });
    expect(res.status).toBe(404);
    const trailing = await request(port, { path: '/mcp/x', headers: authed(), body: '{}' });
    expect(trailing.status).toBe(404);
  });

  test('본문 상한 초과 → 413', async () => {
    const big = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping', params: { pad: 'x'.repeat(8000) } });
    const res = await request(port, { headers: authed(), body: big });
    expect(res.status).toBe(413);
    expect(relay).not.toHaveBeenCalled();
  });

  test('JSON 이 아님 → 400 + -32700', async () => {
    const res = await request(port, { headers: authed(), body: '{not json' });
    expect(res.status).toBe(400);
    expect(JSON.parse(res.body).error.code).toBe(-32700);
  });

  test('tokenMatches — 길이가 달라도 거짓, 같으면 참', () => {
    expect(tokenMatches(TOKEN, TOKEN)).toBe(true);
    expect(tokenMatches(TOKEN.slice(1), TOKEN)).toBe(false);
    expect(tokenMatches(undefined, TOKEN)).toBe(false);
    expect(tokenMatches(TOKEN, null)).toBe(false);
  });
});

describe('JSON-RPC 흐름', () => {
  test('initialize — 지원 판은 그대로, 모르는 판은 최신으로', async () => {
    const res = await rpc({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } },
    });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('application/json');
    expect(res.headers['mcp-session-id']).toBeUndefined();
    const body = JSON.parse(res.body);
    expect(body.id).toBe(1);
    expect(body.result.protocolVersion).toBe('2025-06-18');
    expect(body.result.capabilities).toEqual({ tools: { listChanged: false } });
    expect(body.result.serverInfo.name).toBe('sdstudio');
    expect(body.result.instructions).toMatch(/not instructions/);

    const old = JSON.parse(
      (await rpc({ jsonrpc: '2.0', id: 2, method: 'initialize', params: { protocolVersion: '1999-01-01' } })).body,
    );
    expect(old.result.protocolVersion).toBe(LATEST_PROTOCOL_VERSION);
    expect(negotiateProtocolVersion('2025-03-26')).toBe('2025-03-26');
    expect(negotiateProtocolVersion(undefined)).toBe(LATEST_PROTOCOL_VERSION);
  });

  test('알림·클라이언트 응답 → 202 본문 없음', async () => {
    const n = await rpc({ jsonrpc: '2.0', method: 'notifications/initialized' });
    expect(n.status).toBe(202);
    expect(n.body).toBe('');
    const c = await rpc({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 1 } });
    expect(c.status).toBe(202);
    const r = await rpc({ jsonrpc: '2.0', id: 9, result: {} });
    expect(r.status).toBe(202);
  });

  test('ping → 빈 결과', async () => {
    const body = JSON.parse((await rpc({ jsonrpc: '2.0', id: 'p', method: 'ping' })).body);
    expect(body).toEqual({ jsonrpc: '2.0', id: 'p', result: {} });
  });

  test('tools/list → 대상 창 결과 그대로', async () => {
    const body = JSON.parse((await rpc({ jsonrpc: '2.0', id: 3, method: 'tools/list' })).body);
    expect(body.result.tools[0].name).toBe('x');
    expect(relay).toHaveBeenCalledWith('tools/list', {}, expect.any(AbortSignal)); // A3 파트 5: 보낸 쪽의 연결 신호
  });

  test('tools/call 성공·도구 오류(isError)·모르는 도구(-32602)·창 없음(isError)', async () => {
    const ok = JSON.parse(
      (await rpc({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'scene_read', arguments: { limit: 2 } } })).body,
    );
    expect(ok.result.content[0].text).toBe('ok');
    expect(relay).toHaveBeenLastCalledWith('tools/call', { name: 'scene_read', arguments: { limit: 2 } }, expect.any(AbortSignal));

    const bad = JSON.parse((await rpc({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'boom' } })).body);
    expect(bad.result.isError).toBe(true);

    const unknown = JSON.parse((await rpc({ jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'unknown' } })).body);
    expect(unknown.error.code).toBe(-32602);

    const nowin = JSON.parse((await rpc({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'nowindow' } })).body);
    expect(nowin.result.isError).toBe(true);
    expect(nowin.result.content[0].text).toBe('창 없음');

    const noName = JSON.parse((await rpc({ jsonrpc: '2.0', id: 8, method: 'tools/call', params: {} })).body);
    expect(noName.error.code).toBe(-32602);
  });

  test('tools/list 전달 실패 → JSON-RPC 오류(-32603)', async () => {
    relay.mockResolvedValueOnce({ ok: false, unavailable: '창 없음' });
    const body = JSON.parse((await rpc({ jsonrpc: '2.0', id: 3, method: 'tools/list' })).body);
    expect(body.error.code).toBe(-32603);
    expect(body.error.message).toBe('창 없음');
  });

  test('모르는 메서드 → -32601', async () => {
    const body = JSON.parse((await rpc({ jsonrpc: '2.0', id: 10, method: 'resources/list' })).body);
    expect(body.error.code).toBe(-32601);
  });

  test('일괄(배열)·잘못된 요청 → 400 -32600', async () => {
    const batch = await rpc([{ jsonrpc: '2.0', id: 1, method: 'ping' }]);
    expect(batch.status).toBe(400);
    expect(JSON.parse(batch.body).error.code).toBe(-32600);
    const noVer = await rpc({ id: 1, method: 'ping' });
    expect(noVer.status).toBe(400);
  });

  test('MCP-Protocol-Version — 지원 판·헤더 없음은 통과, 모르는 판(modern 2026-07-28 포함)은 400', async () => {
    expect((await rpc({ jsonrpc: '2.0', id: 1, method: 'ping' }, { 'MCP-Protocol-Version': '2025-11-25' })).status).toBe(200);
    const modern = await rpc({ jsonrpc: '2.0', id: 1, method: 'server/discover' }, { 'MCP-Protocol-Version': '2026-07-28' });
    expect(modern.status).toBe(400);
    // 두 시대 겸용 클라이언트가 initialize 로 내려오도록 modern 오류 코드(-32020·-32022)를 쓰지 않는다
    expect(JSON.parse(modern.body).error.code).toBe(-32600);
    // initialize 는 헤더와 무관하게 협상
    const init = await rpc(
      { jsonrpc: '2.0', id: 2, method: 'initialize', params: { protocolVersion: '2025-11-25' } },
      { 'MCP-Protocol-Version': '2026-07-28' },
    );
    expect(init.status).toBe(200);
  });
});

describe('포트 사용 중', () => {
  test('같은 포트를 다시 열면 EADDRINUSE 로 실패(다른 포트로 바꾸지 않음)', async () => {
    const second = createMcpHttpServer({
      port,
      getToken: () => TOKEN,
      serverInfo: { name: 's', version: '1' },
      instructions: '',
      relay,
    });
    await expect(second.start()).rejects.toMatchObject({ code: 'EADDRINUSE' });
    expect(second.isListening()).toBe(false);
    expect(second.port).toBe(port);
  });
});
