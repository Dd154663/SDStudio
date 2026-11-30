// SDStudio — stdio 중계기 단일 출처(연결 실험, 2026-11-28). 두 가지로 쓰인다.
//   1) Claude 데스크톱 확장(.mcpb)의 server/index.js — 이 파일이 바이트 그대로 복사된다(src/main/agent/desktopExtension.ts).
//      인자 없이 실행되며 옆의 config.json 을 읽는다.
//   2) 다른 도구(Codex·mcpServers 형식)의 stdio 서버 — SDStudio 실행 파일을 ELECTRON_RUN_AS_NODE=1 로 띄워 이 파일을
//      그대로 실행하고, 첫 인자로 config.json 경로(userData/agent-relay/config.json)를 준다(src/main/agent/stdioBridge.ts).
// 하는 일: stdio(줄 단위 JSON-RPC) ↔ SDStudio 로컬 접속점(HTTP POST, Bearer 토큰) 중계.
//   - initialize·ping 은 여기서 답한다. initialize 의 지침(instructions)은 접속점에 짧게(INIT_TIMEOUT_MS) 물어 닿으면 SDStudio 의
//     지금 지침을, 안 닿으면 만들 때 찍어 둔 사본(config.instructions)을 쓴다 — 지침이 바뀌어도 확장을 다시 만들 필요가 없게.
//     tools/list 는 접속점이 안 되면 만들 때 찍어 둔 목록으로 답한다.
//   - 토큰은 확장 파일에 넣지 않는다. 요청마다 SDStudio 의 상태 파일(config.stateFile)을 다시 읽는다.
//   - stdout 에는 JSON-RPC 메시지 한 줄씩만 쓴다. 진단은 stderr 로, 토큰·Authorization 은 어디에도 쓰지 않는다.
// 의존성 금지: Node 내장 모듈(http·fs·path·string_decoder)만, Node 16 이상에서 돌아야 한다(CommonJS).
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const { StringDecoder } = require('string_decoder');

const MAX_BODY_BYTES = 8 * 1024 * 1024;
/** initialize 때 접속점의 지침을 기다리는 시간 — 짧게(닿지 않으면 사본으로 바로 답한다). */
const INIT_TIMEOUT_MS = 3000;
const MAX_INSTRUCTIONS_LENGTH = 16000;
const TOKEN_RE = /^[0-9a-f]{64}$/;

function logErr(message) {
  process.stderr.write(`[sdstudio-relay] ${message}\n`);
}

function loadConfig() {
  // 첫 인자 = 설정 파일 경로(다른 도구용), 없으면 이 파일 옆의 config.json(확장).
  const arg = process.argv[2];
  const file = typeof arg === 'string' && arg ? path.resolve(arg) : path.join(__dirname, 'config.json');
  const config = JSON.parse(fs.readFileSync(file, 'utf8'));
  const url = new URL(config.url);
  if (url.protocol !== 'http:' || (url.hostname !== '127.0.0.1' && url.hostname !== 'localhost')) {
    throw new Error('config.url must be http://127.0.0.1 or http://localhost');
  }
  if (typeof config.stateFile !== 'string' || !config.stateFile) {
    throw new Error('config.stateFile is missing');
  }
  return { config, url };
}

let loaded;
try {
  loaded = loadConfig();
} catch (e) {
  logErr(`설정을 읽지 못해 시작하지 않습니다 (cannot start): ${e && e.message}`);
  process.exit(1);
}
const config = loaded.config;
const target = loaded.url;
const versions = Array.isArray(config.protocolVersions) && config.protocolVersions.length
  ? config.protocolVersions
  : ['2025-11-25', '2025-06-18', '2025-03-26'];
const timeoutMs = Number(config.timeoutMs) > 0 ? Number(config.timeoutMs) : 40000;
let negotiatedVersion = versions[0];

const REASON = {
  off:
    'SDStudio 의 「에이전트 연결」이 꺼져 있습니다. SDStudio 환경설정 > 에이전트 > 연결에서 켜 주세요. ' +
    '(The SDStudio agent connection is turned off. Turn it on in SDStudio settings.)',
  unreachable:
    'SDStudio 에 연결하지 못했습니다. SDStudio 가 실행 중이 아니거나, 미리 보기 스위치(SDSTUDIO_AGENT_PREVIEW=1) 없이 실행됐거나, 에이전트 연결이 꺼져 있습니다. ' +
    '(Could not reach SDStudio. It is not running, was started without the preview switch, or the agent connection is off.)',
  unauthorized:
    '접속 토큰이 맞지 않습니다. SDStudio 를 껐다가 다시 켜 보세요. (The access token did not match. Try restarting SDStudio.)',
  timeout: () =>
    `SDStudio 가 ${Math.round(timeoutMs / 1000)}초 안에 답하지 않았습니다. (SDStudio did not respond in time.)`,
  bad: (detail) =>
    `SDStudio 의 응답을 이해하지 못했습니다(${detail}). (Unexpected response from SDStudio.)`,
  cancelled: '호출이 취소되었습니다. (Cancelled.)',
};

class RelayFailure extends Error {
  constructor(reason) {
    super(reason);
    this.reason = reason;
  }
}

function readToken() {
  let json;
  try {
    json = JSON.parse(fs.readFileSync(config.stateFile, 'utf8'));
  } catch (_) {
    throw new RelayFailure(REASON.off);
  }
  if (!json || typeof json !== 'object' || json.enabled !== true || !TOKEN_RE.test(String(json.token))) {
    throw new RelayFailure(REASON.off);
  }
  return json.token;
}

/**
 * 접속점에 메시지 하나를 보내고 JSON-RPC 응답 객체를 돌려준다. 실패는 RelayFailure. waitMs = 기다리는 시간(기본 timeoutMs).
 * onAbortable(선택) = 이 요청을 끊는 함수를 넘겨받는다(호스트의 취소 알림 — 끊으면 SDStudio 가 그 호출을 포기한다).
 */
function postUpstream(message, waitMs = timeoutMs, onAbortable) {
  return new Promise((resolve, reject) => {
    let token;
    try {
      token = readToken();
    } catch (e) {
      reject(e);
      return;
    }
    const body = Buffer.from(JSON.stringify(message), 'utf8');
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn(value);
    };
    const req = http.request(
      {
        hostname: target.hostname,
        port: target.port || 80,
        path: target.pathname + target.search,
        method: 'POST',
        agent: false,
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          Authorization: `Bearer ${token}`,
          'MCP-Protocol-Version': negotiatedVersion,
          'Content-Length': body.length,
        },
      },
      (res) => {
        const chunks = [];
        let size = 0;
        res.on('data', (chunk) => {
          size += chunk.length;
          if (size > MAX_BODY_BYTES) {
            req.destroy();
            finish(reject, new RelayFailure(REASON.bad('too large')));
            return;
          }
          chunks.push(chunk);
        });
        res.on('error', () => finish(reject, new RelayFailure(REASON.unreachable)));
        res.on('end', () => {
          if (res.statusCode === 401) {
            finish(reject, new RelayFailure(REASON.unauthorized));
            return;
          }
          if (res.statusCode !== 200) {
            finish(reject, new RelayFailure(REASON.bad(`HTTP ${res.statusCode}`)));
            return;
          }
          let parsed;
          try {
            parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          } catch (_) {
            finish(reject, new RelayFailure(REASON.bad('invalid body')));
            return;
          }
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || !('result' in parsed || 'error' in parsed)) {
            finish(reject, new RelayFailure(REASON.bad('invalid body')));
            return;
          }
          finish(resolve, parsed);
        });
      },
    );
    const timer = setTimeout(() => {
      finish(reject, new RelayFailure(REASON.timeout()));
      req.destroy();
    }, waitMs);
    if (onAbortable) {
      onAbortable(() => {
        finish(reject, new RelayFailure(REASON.cancelled));
        req.destroy();
      });
    }
    // ECONNREFUSED·ECONNRESET 등 전송 오류는 모두 「연결하지 못함」(시간 초과로 끊은 뒤의 오류는 finish 가 무시).
    req.on('error', () => finish(reject, new RelayFailure(REASON.unreachable)));
    req.end(body);
  });
}

function write(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

function errorReply(id, code, message) {
  return { jsonrpc: '2.0', id, error: { code, message } };
}

function resultReply(id, result) {
  return { jsonrpc: '2.0', id, result };
}

/** 접속점의 지금 지침(initialize 결과의 instructions). 닿지 않거나 모양이 다르면 null — 사본을 쓴다. 토큰은 남기지 않는다. */
async function liveInstructions() {
  try {
    const up = await postUpstream(
      {
        jsonrpc: '2.0',
        id: 'sdstudio-relay-initialize',
        method: 'initialize',
        params: { protocolVersion: negotiatedVersion, capabilities: {}, clientInfo: { name: 'sdstudio-relay', version: '1' } },
      },
      INIT_TIMEOUT_MS,
    );
    const text = up && up.result && typeof up.result === 'object' ? up.result.instructions : undefined;
    return typeof text === 'string' && text && text.length <= MAX_INSTRUCTIONS_LENGTH ? text : null;
  } catch (e) {
    logErr(`initialize: 저장된 지침으로 답합니다 (using snapshot instructions): ${(e && e.reason) || 'error'}`);
    return null;
  }
}

function isValidId(id) {
  return typeof id === 'string' || (typeof id === 'number' && Number.isFinite(id));
}

/**
 * 진행 중인 tools/call(요청 id → 끊는 함수). 호스트가 notifications/cancelled 를 보내면(자기 시간 초과·사용자 중단) 접속점으로 가는
 * 요청을 끊는다 — SDStudio 는 끊김을 보고 그 호출을 포기한다(확인 창을 닫고, 그 뒤에는 고치지 않는다). A3 파트 5.
 */
const pendingCalls = new Map();

function cancelCall(requestId) {
  const abort = pendingCalls.get(requestId);
  if (abort) abort();
}

async function handle(message) {
  if (Array.isArray(message)) return errorReply(null, -32600, 'Batch requests are not supported');
  if (!message || typeof message !== 'object' || message.jsonrpc !== '2.0') {
    return errorReply(null, -32600, 'Invalid JSON-RPC message');
  }
  const hasMethod = typeof message.method === 'string';
  const hasId = 'id' in message && message.id !== undefined;
  if (hasMethod && !hasId) {
    // 알림 — 취소 알림만 처리한다(나머지는 출력 없이 무시)
    if (message.method === 'notifications/cancelled' && message.params && typeof message.params === 'object') {
      cancelCall(message.params.requestId);
    }
    return null;
  }
  if (!hasMethod && hasId && ('result' in message || 'error' in message)) return null; // 클라이언트의 응답
  if (!hasMethod || !isValidId(message.id)) {
    return errorReply(isValidId(message.id) ? message.id : null, -32600, 'Invalid JSON-RPC request');
  }
  const id = message.id;
  switch (message.method) {
    case 'initialize': {
      const p = message.params;
      const requested = p && typeof p === 'object' ? p.protocolVersion : undefined;
      negotiatedVersion = versions.includes(requested) ? requested : versions[0];
      const live = await liveInstructions();
      return resultReply(id, {
        protocolVersion: negotiatedVersion,
        capabilities: { tools: { listChanged: false } },
        serverInfo: config.serverInfo,
        instructions: live !== null ? live : typeof config.instructions === 'string' ? config.instructions : '',
      });
    }
    case 'ping':
      return resultReply(id, {});
    case 'tools/list': {
      try {
        const up = await postUpstream({ jsonrpc: '2.0', id, method: 'tools/list', params: message.params || {} });
        if ('result' in up) return resultReply(id, up.result);
        logErr('tools/list: SDStudio 가 오류로 답해 저장된 목록으로 답합니다 (using snapshot)');
      } catch (e) {
        logErr(`tools/list: 저장된 목록으로 답합니다 (using snapshot): ${e.reason || 'error'}`);
      }
      return resultReply(id, { tools: Array.isArray(config.tools) ? config.tools : [] });
    }
    case 'tools/call': {
      let cancelled = false;
      try {
        const up = await postUpstream({ jsonrpc: '2.0', id, method: 'tools/call', params: message.params }, timeoutMs, (abort) => {
          pendingCalls.set(id, () => {
            cancelled = true;
            abort();
          });
        });
        return 'result' in up ? resultReply(id, up.result) : { jsonrpc: '2.0', id, error: up.error };
      } catch (e) {
        // 호스트가 취소한 요청에는 답하지 않는다(MCP — 취소된 요청의 응답은 보내지 않음)
        if (cancelled) return null;
        const reason = e && e.reason ? e.reason : REASON.unreachable;
        logErr(`tools/call 실패 (failed): ${reason}`);
        return resultReply(id, { content: [{ type: 'text', text: reason }], isError: true });
      } finally {
        pendingCalls.delete(id);
      }
    }
    default:
      return errorReply(id, -32601, `Method not found: ${message.method}`);
  }
}

let inFlight = 0;
let ended = false;

function maybeExit() {
  if (ended && inFlight === 0) process.stdout.write('', () => process.exit(0));
}

function onLine(rawLine) {
  const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
  if (!line.trim()) return;
  let message;
  try {
    message = JSON.parse(line);
  } catch (_) {
    write(errorReply(null, -32700, 'Parse error'));
    return;
  }
  inFlight += 1;
  handle(message)
    .then((reply) => {
      if (reply) write(reply);
    })
    .catch((e) => {
      logErr(`처리 실패 (internal error): ${e && e.message}`);
      if (message && isValidId(message.id)) write(errorReply(message.id, -32603, 'Internal error'));
    })
    .finally(() => {
      inFlight -= 1;
      maybeExit();
    });
}

const decoder = new StringDecoder('utf8');
let buffer = '';
process.stdin.on('data', (chunk) => {
  buffer += decoder.write(chunk);
  let at = buffer.indexOf('\n');
  while (at !== -1) {
    onLine(buffer.slice(0, at));
    buffer = buffer.slice(at + 1);
    at = buffer.indexOf('\n');
  }
});
process.stdin.on('end', () => {
  buffer += decoder.end();
  if (buffer) onLine(buffer);
  buffer = '';
  ended = true;
  maybeExit();
});
