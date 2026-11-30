// AI 에이전트 A0 — 로컬 MCP 접속점(Streamable HTTP 의 최소 부분, Node http 위 직접 구현 — 새 의존성 없음).
//
// 요청마다 application/json 한 덩어리로 답한다(SSE·GET 스트림·세션 ID 없음). 검사 순서(전부 필수):
//   ① 127.0.0.1 에만 listen  ② 경로는 /mcp 만(아니면 404)  ③ Host 가 127.0.0.1:포트·localhost:포트 가 아니면 403
//   (DNS rebinding)  ④ Origin 헤더가 붙었거나 OPTIONS 면 403(브라우저 차단 — CORS 허용 헤더는 절대 보내지 않음)
//   ⑤ Authorization: Bearer <토큰> 을 시간 일정 비교, 틀리면 401  ⑥ POST 가 아니면 405 + Allow  ⑦ 본문 1MB 상한(413)
//   ⑧ JSON 이 아니면 400 + -32700.
// 토큰은 매 요청 getToken() 으로 읽는다 — 다시 만들면 즉시 옛 토큰이 401.

import http from 'http';
import type { AddressInfo } from 'net';
import { createHash, timingSafeEqual } from 'crypto';
import { AGENT_MCP_HOST, AGENT_MCP_PATH } from '../../shared/agentPreview';
import {
  handleMcpMessage,
  McpProtocolDeps,
  parseErrorBody,
  transportErrorBody,
} from './mcpProtocol';

export const MAX_MCP_BODY_BYTES = 1024 * 1024;

export interface McpHttpServerOptions extends McpProtocolDeps {
  /** 0 이면 임의 포트(테스트용). */
  port: number;
  getToken: () => string | null;
  maxBodyBytes?: number;
}

export interface McpHttpServer {
  /** 실제로 열린 포트(열기 전 = 요청 포트). */
  readonly port: number;
  start(): Promise<void>;
  close(): Promise<void>;
  isListening(): boolean;
}

/** 시간 일정 비교 — 길이가 달라도 같은 시간(sha256 으로 길이를 맞춘다). */
export function tokenMatches(given: string | undefined, expected: string | null): boolean {
  if (!given || !expected) return false;
  const a = new Uint8Array(createHash('sha256').update(given, 'utf8').digest());
  const b = new Uint8Array(createHash('sha256').update(expected, 'utf8').digest());
  return timingSafeEqual(a, b) && given.length === expected.length;
}

function bearerOf(header: string | string[] | undefined): string | undefined {
  if (typeof header !== 'string') return undefined;
  const m = /^Bearer[ \t]+(\S+)[ \t]*$/i.exec(header);
  return m ? m[1] : undefined;
}

function concatBytes(chunks: readonly Uint8Array[], total: number): Uint8Array {
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

function send(
  res: http.ServerResponse,
  status: number,
  body?: unknown,
  extraHeaders?: Record<string, string>,
) {
  const headers: Record<string, string> = { 'Cache-Control': 'no-store', ...(extraHeaders ?? {}) };
  if (body === undefined) {
    res.writeHead(status, headers);
    res.end();
    return;
  }
  const text = JSON.stringify(body);
  headers['Content-Type'] = 'application/json';
  headers['Content-Length'] = String(Buffer.byteLength(text));
  res.writeHead(status, headers);
  res.end(text);
}

export function createMcpHttpServer(opts: McpHttpServerOptions): McpHttpServer {
  const maxBody = opts.maxBodyBytes ?? MAX_MCP_BODY_BYTES;
  let boundPort = opts.port;
  let listening = false;

  const server = http.createServer((req, res) => {
    void handle(req, res).catch(() => {
      if (!res.headersSent) send(res, 500, transportErrorBody('Internal error'));
      else res.end();
    });
  });
  // 느린 연결이 자원을 붙잡지 않게.
  server.headersTimeout = 10_000;
  server.requestTimeout = 60_000;

  async function handle(req: http.IncomingMessage, res: http.ServerResponse) {
    // ② 경로
    const rawUrl = req.url ?? '';
    const pathname = rawUrl.split('?')[0];
    if (pathname !== AGENT_MCP_PATH) {
      req.resume();
      send(res, 404, transportErrorBody('Not found'));
      return;
    }
    // ③ Host
    const host = (req.headers.host ?? '').toLowerCase();
    if (host !== `127.0.0.1:${boundPort}` && host !== `localhost:${boundPort}`) {
      req.resume();
      send(res, 403, transportErrorBody('Forbidden host'));
      return;
    }
    // ④ Origin·OPTIONS — 브라우저에서 온 요청은 받지 않는다.
    if (req.headers.origin !== undefined || req.method === 'OPTIONS') {
      req.resume();
      send(res, 403, transportErrorBody('Browser requests are not allowed'));
      return;
    }
    // ⑤ 인증
    if (!tokenMatches(bearerOf(req.headers.authorization), opts.getToken())) {
      req.resume();
      send(res, 401, transportErrorBody('Unauthorized'));
      return;
    }
    // ⑥ 메서드 — GET 스트림·DELETE 세션 종료는 제공하지 않는다(transports: 405 허용).
    if (req.method !== 'POST') {
      req.resume();
      send(res, 405, transportErrorBody('Method not allowed'), { Allow: 'POST' });
      return;
    }
    // ⑦ 본문 크기
    const declared = Number(req.headers['content-length']);
    if (Number.isFinite(declared) && declared > maxBody) {
      req.resume();
      send(res, 413, transportErrorBody('Payload too large'), { Connection: 'close' });
      return;
    }
    const chunks: Uint8Array[] = [];
    let size = 0;
    let tooLarge = false;
    await new Promise<void>((resolve, reject) => {
      req.on('data', (chunk: Buffer) => {
        if (tooLarge) return;
        size += chunk.length;
        if (size > maxBody) {
          tooLarge = true;
          chunks.length = 0;
          return;
        }
        chunks.push(new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.length));
      });
      req.on('end', () => resolve());
      req.on('error', reject);
    });
    if (tooLarge) {
      send(res, 413, transportErrorBody('Payload too large'), { Connection: 'close' });
      return;
    }
    // ⑧ JSON
    let message: unknown;
    try {
      message = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(concatBytes(chunks, size)));
    } catch {
      send(res, 400, parseErrorBody());
      return;
    }
    // 요청을 보낸 쪽이 답을 받기 전에 끊으면(옛 확장의 중계기 40초 한도·호스트 취소 등) 기다리는 전달을 포기하고 창에 취소를
    // 알린다(A3 파트 5). 응답을 끝내기 전의 close = 끊김. 정상으로 끝난 뒤의 close 는 writableEnded 라 무시된다.
    const caller = new AbortController();
    const onClose = () => {
      if (!res.writableEnded) caller.abort();
    };
    res.on('close', onClose);
    if (req.socket?.destroyed) caller.abort();
    const versionHeader = req.headers['mcp-protocol-version'];
    let reply: Awaited<ReturnType<typeof handleMcpMessage>>;
    try {
      reply = await handleMcpMessage(
        message,
        typeof versionHeader === 'string' ? versionHeader : undefined,
        opts,
        caller.signal,
      );
    } finally {
      res.off('close', onClose);
    }
    if (caller.signal.aborted) return;
    if (reply.status === 202) send(res, 202);
    else send(res, reply.status, reply.body);
  }

  return {
    get port() {
      return boundPort;
    },
    isListening: () => listening,
    start: () =>
      new Promise<void>((resolve, reject) => {
        const onError = (e: any) => {
          server.off('listening', onListening);
          reject(e);
        };
        const onListening = () => {
          server.off('error', onError);
          boundPort = (server.address() as AddressInfo).port;
          listening = true;
          resolve();
        };
        server.once('error', onError);
        server.once('listening', onListening);
        // ① 루프백에만
        server.listen(opts.port, AGENT_MCP_HOST);
      }),
    close: () =>
      new Promise<void>((resolve) => {
        if (!listening) {
          resolve();
          return;
        }
        listening = false;
        server.close(() => resolve());
        // keep-alive 연결도 바로 끊는다(Node 18.2+).
        (server as any).closeAllConnections?.();
      }),
  };
}
