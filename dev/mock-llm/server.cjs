#!/usr/bin/env node
/*
 * SDStudio 「앱 안 대화」 확인용 로컬 가짜 LLM 제공자 서버
 *
 * - Node 내장 모듈만 쓴다(http). npm 설치 불필요. 이 PC 안(127.0.0.1)에서만 연다. 실제 제공자와 통신하지 않는다.
 * - 두 형식을 흉내 낸다. 본문에 stream: true 가 있으면 조각(text/event-stream)으로, 없으면 한 번에:
 *     POST /v1/messages          → Anthropic Messages 형식
 *     POST /v1/chat/completions  → OpenAI Chat Completions 형식
 *     GET  /v1/models            → 모델 목록(x-api-key·anthropic-version 헤더가 있으면 Anthropic 모양, 없으면 OpenAI 모양)
 *   관리용: GET /__mock/state → 받은 요청 수
 * - 키는 없어도 되고, 있으면 `mock-` 으로 시작해야 한다(실제 키를 실수로 넣는 것을 막는다 — 401).
 * - 사용자 메시지의 첫 낱말로 각본을 고른다:
 *     /tool <도구이름> [JSON 인자]  그 도구를 한 번 부르고, 결과를 받으면 받은 글의 앞부분을 답으로 돌려준다
 *     /two <도구1> <도구2>          한 응답에 도구 둘을 부른다
 *     /loop [도구이름]              결과를 받아도 계속 같은 도구를 부른다(반복 상한 확인, 기본 project_overview)
 *     /err <상태코드> [횟수]        그 상태 코드를 [횟수]번(기본 1) 돌려준 뒤 정상 답(재시도 확인)
 *     /refuse                       거절로 끝낸다(stop_reason refusal / finish_reason content_filter)
 *     /long                         길이 제한으로 끝낸다(max_tokens / length)
 *     /slow <초>                    그만큼 기다렸다 답한다(중지·시간 초과 확인)
 *     /cut                          (스트리밍일 때) 답을 절반쯤 보내다 한 번 끊는다 — 다시 시도하면 정상(끊김 뒤 재시도 확인)
 *     /story                        긴 글을 답한다(스트리밍으로 글이 흘러나오는지 확인)
 *     그 밖                         「가짜 제공자: <받은 글>」을 답한다
 *
 * 실행:  node dev/mock-llm/server.cjs [--port 18090] [--selftest]   (환경 변수 MOCK_LLM_PORT 도 받는다)
 */
'use strict';

const http = require('http');

const DEFAULT_PORT = 18090;
const HOST = '127.0.0.1';
const BODY_MAX = 64 * 1024 * 1024;

let requestCount = 0;
/** /err 각본의 남은 횟수 — 대화의 첫 사용자 글을 열쇠로 */
const errLeft = new Map();

function argOf(name) {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

function textOfContent(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((p) => (p && typeof p.text === 'string' ? p.text : ''))
    .join('');
}

/** 대화를 형식과 무관한 모양으로: 마지막 사용자 글, 그 뒤에 온 도구 결과 글들, 첫 사용자 글 */
function readConversation(kind, body) {
  const messages = Array.isArray(body.messages) ? body.messages : [];
  let lastUserText = '';
  let firstUserText = '';
  let resultsAfter = [];
  for (const m of messages) {
    if (!m || typeof m !== 'object') continue;
    if (kind === 'anthropic') {
      if (m.role !== 'user') continue;
      const blocks = Array.isArray(m.content) ? m.content : null;
      const results = blocks ? blocks.filter((b) => b && b.type === 'tool_result') : [];
      if (results.length) {
        for (const r of results) resultsAfter.push(textOfContent(r.content));
      } else {
        lastUserText = textOfContent(m.content);
        if (!firstUserText) firstUserText = lastUserText;
        resultsAfter = [];
      }
    } else if (m.role === 'tool') {
      resultsAfter.push(textOfContent(m.content));
    } else if (m.role === 'user') {
      // 도구 결과 뒤에 붙는 「그림」 사용자 메시지(image_url 파트)는 새 지시로 보지 않는다
      const hasImage = Array.isArray(m.content) && m.content.some((p) => p && p.type === 'image_url');
      if (hasImage && resultsAfter.length) continue;
      lastUserText = textOfContent(m.content);
      if (!firstUserText) firstUserText = lastUserText;
      resultsAfter = [];
    }
  }
  return { lastUserText: lastUserText.trim(), firstUserText: firstUserText.trim(), resultsAfter };
}

/** 각본 → { status?, delayMs?, text?, calls?: [{name, args}], stop?: 'refusal' | 'length' } */
function decide(conv) {
  const text = conv.lastUserText;
  const [head, ...rest] = text.split(/\s+/);
  const got = conv.resultsAfter;
  const summary = () => `도구 결과 ${got.length}건을 받았습니다. 첫 결과 앞부분: ${String(got[0] || '').slice(0, 160)}`;
  if (head === '/tool') {
    if (got.length) return { text: summary() };
    const name = rest[0] || 'project_overview';
    let args = {};
    const raw = rest.slice(1).join(' ').trim();
    if (raw) {
      try {
        args = JSON.parse(raw);
      } catch {
        return { text: `인자를 JSON 으로 읽지 못했습니다: ${raw.slice(0, 80)}` };
      }
    }
    return { calls: [{ name, args }] };
  }
  if (head === '/two') {
    if (got.length) return { text: summary() };
    return { calls: [{ name: rest[0] || 'project_overview', args: {} }, { name: rest[1] || 'project_list', args: {} }] };
  }
  if (head === '/loop') return { calls: [{ name: rest[0] || 'project_overview', args: {} }] };
  if (head === '/err') {
    const status = Number(rest[0]) || 429;
    const times = Number(rest[1]) || 1;
    const key = conv.firstUserText;
    const left = errLeft.has(key) ? errLeft.get(key) : times;
    if (left > 0) {
      errLeft.set(key, left - 1);
      return { status };
    }
    return { text: `오류 ${status} 뒤에 정상으로 답했습니다.` };
  }
  if (head === '/refuse') return { text: '', stop: 'refusal' };
  if (head === '/long') return { text: '길이 제한에 걸려 여기서 끊', stop: 'length' };
  if (head === '/cut') {
    const key = `cut:${conv.firstUserText}`;
    const left = errLeft.has(key) ? errLeft.get(key) : 1;
    if (left > 0) {
      errLeft.set(key, left - 1);
      return { text: '이 글은 절반쯤에서 끊깁니다. 끊긴 뒤에는 다시 시도해야 합니다.', cut: true };
    }
    return { text: '끊긴 뒤 다시 시도해서 끝까지 답했습니다.' };
  }
  if (head === '/story') {
    const line = '가짜 제공자가 긴 글을 조각으로 흘려보내는 중입니다. ';
    return { text: Array.from({ length: 12 }, (_, i) => `${i + 1}. ${line}`).join('\n') };
  }
  if (head === '/slow') return { delayMs: Math.min(600, Number(rest[0]) || 5) * 1000, text: '기다렸다가 답했습니다.' };
  return { text: `가짜 제공자: ${text || '(빈 메시지)'}` };
}

function anthropicBody(d, n) {
  const content = [];
  if (d.text) content.push({ type: 'text', text: d.text });
  (d.calls || []).forEach((c, i) => content.push({ type: 'tool_use', id: `toolu_mock_${n}_${i}`, name: c.name, input: c.args }));
  const stop = d.stop === 'refusal' ? 'refusal' : d.stop === 'length' ? 'max_tokens' : d.calls ? 'tool_use' : 'end_turn';
  return {
    id: `msg_mock_${n}`,
    type: 'message',
    role: 'assistant',
    model: 'mock',
    content,
    stop_reason: stop,
    usage: { input_tokens: 120, output_tokens: 30, cache_read_input_tokens: n > 1 ? 9000 : 0, cache_creation_input_tokens: n > 1 ? 0 : 9000 },
  };
}

function openaiBody(d, n) {
  const message = { role: 'assistant', content: d.text || null };
  if (d.calls) {
    message.tool_calls = d.calls.map((c, i) => ({
      id: `call_mock_${n}_${i}`,
      type: 'function',
      function: { name: c.name, arguments: JSON.stringify(c.args) },
    }));
  }
  const finish = d.stop === 'refusal' ? 'content_filter' : d.stop === 'length' ? 'length' : d.calls ? 'tool_calls' : 'stop';
  return {
    id: `chatcmpl-mock-${n}`,
    object: 'chat.completion',
    model: 'mock',
    choices: [{ index: 0, message, finish_reason: finish }],
    usage: { prompt_tokens: 120, completion_tokens: 30, total_tokens: 150 },
  };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function pieces(text, size) {
  const out = [];
  const chars = Array.from(text);
  for (let i = 0; i < chars.length; i += size) out.push(chars.slice(i, i + size).join(''));
  return out;
}

/** 조각으로 답한다(Anthropic 이벤트 / OpenAI chunk). d.cut 이면 절반쯤에서 소켓을 끊는다. */
async function streamReply(res, kind, d, n, body) {
  res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache' });
  let closed = false;
  res.on('close', () => (closed = true));
  const textParts = d.text ? pieces(d.text, 7) : [];
  const cutAt = d.cut ? Math.max(1, Math.floor(textParts.length / 2)) : -1;
  if (kind === 'anthropic') {
    const ev = (name, data) => res.write(`event: ${name}\ndata: ${JSON.stringify({ type: name, ...data })}\n\n`);
    const full = anthropicBody(d, n);
    ev('message_start', {
      message: { ...full, content: [], stop_reason: null, usage: { ...full.usage, output_tokens: 1 } },
    });
    let index = 0;
    if (textParts.length) {
      ev('content_block_start', { index, content_block: { type: 'text', text: '' } });
      for (let i = 0; i < textParts.length; i += 1) {
        if (closed) return;
        if (i === cutAt) return res.destroy();
        ev('content_block_delta', { index, delta: { type: 'text_delta', text: textParts[i] } });
        if (i % 3 === 0) ev('ping', {});
        await sleep(25);
      }
      ev('content_block_stop', { index });
      index += 1;
    }
    for (const block of full.content.filter((b) => b.type === 'tool_use')) {
      ev('content_block_start', { index, content_block: { type: 'tool_use', id: block.id, name: block.name, input: {} } });
      const json = JSON.stringify(block.input);
      const half = Math.ceil(json.length / 2);
      for (const part of [json.slice(0, half), json.slice(half)]) {
        if (part) ev('content_block_delta', { index, delta: { type: 'input_json_delta', partial_json: part } });
      }
      ev('content_block_stop', { index });
      index += 1;
    }
    ev('message_delta', { delta: { stop_reason: full.stop_reason, stop_sequence: null }, usage: { output_tokens: full.usage.output_tokens } });
    ev('message_stop', {});
    return res.end();
  }
  const full = openaiBody(d, n);
  const chunk = (delta, finish) =>
    res.write(
      `data: ${JSON.stringify({ id: full.id, object: 'chat.completion.chunk', model: 'mock', choices: [{ index: 0, delta, finish_reason: finish || null }] })}\n\n`,
    );
  chunk({ role: 'assistant', content: '' });
  for (let i = 0; i < textParts.length; i += 1) {
    if (closed) return;
    if (i === cutAt) return res.destroy();
    chunk({ content: textParts[i] });
    await sleep(25);
  }
  const calls = full.choices[0].message.tool_calls || [];
  calls.forEach((c, i) => {
    const args = c.function.arguments;
    const half = Math.ceil(args.length / 2);
    chunk({ tool_calls: [{ index: i, id: c.id, type: 'function', function: { name: c.function.name, arguments: args.slice(0, half) } }] });
    if (args.slice(half)) chunk({ tool_calls: [{ index: i, function: { arguments: args.slice(half) } }] });
  });
  chunk({}, full.choices[0].finish_reason);
  if (body.stream_options && body.stream_options.include_usage) {
    res.write(`data: ${JSON.stringify({ id: full.id, object: 'chat.completion.chunk', model: 'mock', choices: [], usage: full.usage })}\n\n`);
  }
  res.write('data: [DONE]\n\n');
  return res.end();
}

function modelsBody(anthropicShape) {
  const day = 86400000;
  const now = Date.UTC(2026, 11, 1);
  const list = [
    { id: 'mock', name: 'Mock', at: now },
    { id: 'mock-fast', name: 'Mock Fast', at: now - 30 * day },
    { id: 'mock-old', name: 'Mock Old', at: now - 400 * day },
  ];
  if (anthropicShape) {
    return {
      data: list.map((m) => ({ type: 'model', id: m.id, display_name: m.name, created_at: new Date(m.at).toISOString() })),
      has_more: false,
      first_id: list[0].id,
      last_id: list[list.length - 1].id,
    };
  }
  // 일부러 옛것부터 준다(앱이 최신순으로 다시 세우는지 보려고)
  return { object: 'list', data: [...list].reverse().map((m) => ({ id: m.id, object: 'model', created: Math.floor(m.at / 1000), owned_by: 'mock' })) };
}

function errorBody(kind, status) {
  const message = `가짜 오류 ${status}`;
  return kind === 'anthropic'
    ? { type: 'error', error: { type: status === 429 ? 'rate_limit_error' : 'api_error', message } }
    : { error: { message, type: 'mock_error', code: String(status) } };
}

function keyOf(req) {
  const x = req.headers['x-api-key'];
  if (typeof x === 'string' && x) return x;
  const a = req.headers.authorization;
  if (typeof a === 'string' && /^Bearer\s+/i.test(a)) return a.replace(/^Bearer\s+/i, '');
  return '';
}

function send(res, status, obj, extra) {
  const text = JSON.stringify(obj);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', ...(extra || {}) });
  res.end(text);
}

function stamp() {
  return new Date().toTimeString().slice(0, 8);
}

function handle(req, res) {
  const url = (req.url || '').split('?')[0];
  if (req.method === 'GET' && url === '/__mock/state') return send(res, 200, { requests: requestCount });
  if (req.method === 'GET' && url === '/v1/models') {
    const k = keyOf(req);
    const anthropicShape = !!(req.headers['x-api-key'] || req.headers['anthropic-version']);
    if (k && !k.startsWith('mock-')) return send(res, 401, errorBody(anthropicShape ? 'anthropic' : 'openai', 401));
    console.log(`[${stamp()}] GET /v1/models → 200 (${anthropicShape ? 'Anthropic' : 'OpenAI'} 모양)`);
    return send(res, 200, modelsBody(anthropicShape));
  }
  const kind = url === '/v1/messages' ? 'anthropic' : url === '/v1/chat/completions' ? 'openai' : null;
  if (req.method !== 'POST' || !kind) return send(res, 404, { error: { message: 'not found' } });
  const key = keyOf(req);
  if (key && !key.startsWith('mock-')) {
    console.log(`[${stamp()}] ${url} → 401 (mock- 으로 시작하지 않는 키)`);
    return send(res, 401, errorBody(kind, 401));
  }
  const chunks = [];
  let size = 0;
  req.on('data', (c) => {
    size += c.length;
    if (size > BODY_MAX) req.destroy();
    else chunks.push(c);
  });
  req.on('end', () => {
    let body;
    try {
      body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
      return send(res, 400, errorBody(kind, 400));
    }
    const n = ++requestCount;
    const conv = readConversation(kind, body);
    const d = decide(conv);
    const toolCount = Array.isArray(body.tools) ? body.tools.length : 0;
    const what = d.status ? `${d.status}` : d.calls ? `도구 ${d.calls.map((c) => c.name).join(', ')}` : d.stop ? `끝(${d.stop})` : '답';
    const streaming = body.stream === true;
    console.log(
      `[${stamp()}] #${n} ${url} 도구 ${toolCount}개, 본문 ${size}바이트${streaming ? ', 스트리밍' : ''}, 「${conv.lastUserText.slice(0, 40)}」 → ${what}`,
    );
    const reply = () => {
      if (d.status) return send(res, d.status, errorBody(kind, d.status), d.status === 429 ? { 'retry-after': '1' } : undefined);
      if (streaming) return void streamReply(res, kind, d, n, body).catch(() => res.destroy());
      return send(res, 200, kind === 'anthropic' ? anthropicBody(d, n) : openaiBody(d, n));
    };
    if (d.delayMs) {
      const timer = setTimeout(reply, d.delayMs);
      res.on('close', () => clearTimeout(timer));
    } else reply();
  });
}

function post(port, path, body, headers) {
  return new Promise((resolve, reject) => {
    const data = Buffer.from(JSON.stringify(body));
    const req = http.request(
      { host: HOST, port, path, method: 'POST', headers: { 'content-type': 'application/json', 'content-length': data.length, ...(headers || {}) } },
      (res) => {
        const parts = [];
        res.on('data', (c) => parts.push(c));
        res.on('end', () => resolve({ status: res.statusCode, json: JSON.parse(Buffer.concat(parts).toString('utf8') || 'null') }));
      },
    );
    req.on('error', reject);
    req.end(data);
  });
}

async function selftest(server) {
  const port = server.address().port;
  const ok = (cond, label) => {
    if (!cond) throw new Error(`자체 점검 실패: ${label}`);
    console.log(`  통과: ${label}`);
  };
  // Anthropic: 도구 호출 → 결과 → 답
  const a1 = await post(port, '/v1/messages', { messages: [{ role: 'user', content: '/tool project_overview' }], tools: [{}] }, { 'x-api-key': 'mock-a' });
  ok(a1.status === 200 && a1.json.stop_reason === 'tool_use' && a1.json.content[0].name === 'project_overview', 'Anthropic 도구 호출');
  const a2 = await post(port, '/v1/messages', {
    messages: [
      { role: 'user', content: '/tool project_overview' },
      { role: 'assistant', content: a1.json.content },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: a1.json.content[0].id, content: [{ type: 'text', text: '{"ok":true}' }] }] },
    ],
  });
  ok(a2.json.stop_reason === 'end_turn' && /도구 결과 1건/.test(a2.json.content[0].text), 'Anthropic 결과 뒤 답');
  // OpenAI 호환: 도구 호출 → 결과 → 답
  const o1 = await post(port, '/v1/chat/completions', { messages: [{ role: 'system', content: 's' }, { role: 'user', content: '/tool scene_read {"names":["A"]}' }] }, { authorization: 'Bearer mock-o' });
  const call = o1.json.choices[0].message.tool_calls[0];
  ok(o1.json.choices[0].finish_reason === 'tool_calls' && JSON.parse(call.function.arguments).names[0] === 'A', 'OpenAI 호환 도구 호출과 인자');
  const o2 = await post(port, '/v1/chat/completions', {
    messages: [{ role: 'user', content: '/tool scene_read {"names":["A"]}' }, o1.json.choices[0].message, { role: 'tool', tool_call_id: call.id, content: '{"items":[]}' }],
  });
  ok(o2.json.choices[0].finish_reason === 'stop' && /도구 결과 1건/.test(o2.json.choices[0].message.content), 'OpenAI 호환 결과 뒤 답');
  // 오류 한 번 뒤 정상, 실제처럼 보이는 키 거절, 거절·길이
  const e1 = await post(port, '/v1/messages', { messages: [{ role: 'user', content: '/err 429' }] });
  const e2 = await post(port, '/v1/messages', { messages: [{ role: 'user', content: '/err 429' }] });
  ok(e1.status === 429 && e2.status === 200, '오류 한 번 뒤 정상');
  const k = await post(port, '/v1/messages', { messages: [{ role: 'user', content: 'x' }] }, { 'x-api-key': 'sk-not-mock' });
  ok(k.status === 401, 'mock- 이 아닌 키 거절');
  const r = await post(port, '/v1/chat/completions', { messages: [{ role: 'user', content: '/refuse' }] });
  ok(r.json.choices[0].finish_reason === 'content_filter', '거절로 끝남');
  // 모델 목록(두 모양)
  const get = (headers) =>
    new Promise((resolve, reject) => {
      http
        .get({ host: HOST, port, path: '/v1/models', headers }, (res) => {
          const parts = [];
          res.on('data', (c) => parts.push(c));
          res.on('end', () => resolve(JSON.parse(Buffer.concat(parts).toString('utf8'))));
        })
        .on('error', reject);
    });
  const ma = await get({ 'x-api-key': 'mock-a', 'anthropic-version': '2023-06-01' });
  const mo = await get({ authorization: 'Bearer mock-o' });
  ok(ma.data[0].display_name === 'Mock' && typeof ma.data[0].created_at === 'string', '모델 목록(Anthropic 모양)');
  ok(mo.object === 'list' && mo.data[0].id === 'mock-old' && typeof mo.data[0].created === 'number', '모델 목록(OpenAI 모양)');
  // 스트리밍(원문을 그대로 받아 끝 표시와 조각을 확인)
  const raw = (path, body) =>
    new Promise((resolve, reject) => {
      const data = Buffer.from(JSON.stringify(body));
      const req = http.request(
        { host: HOST, port, path, method: 'POST', headers: { 'content-type': 'application/json', 'content-length': data.length } },
        (res) => {
          const parts = [];
          res.on('data', (c) => parts.push(c));
          res.on('end', () => resolve({ type: res.headers['content-type'], text: Buffer.concat(parts).toString('utf8') }));
          res.on('error', () => resolve({ type: res.headers['content-type'], text: Buffer.concat(parts).toString('utf8'), cut: true }));
          res.on('aborted', () => resolve({ type: res.headers['content-type'], text: Buffer.concat(parts).toString('utf8'), cut: true }));
        },
      );
      req.on('error', reject);
      req.end(data);
    });
  const sa = await raw('/v1/messages', { stream: true, messages: [{ role: 'user', content: '/tool project_overview {"a":1}' }] });
  ok(/event-stream/.test(sa.type) && /event: message_stop/.test(sa.text) && /input_json_delta/.test(sa.text) && /"stop_reason":"tool_use"/.test(sa.text), 'Anthropic 스트리밍(도구 호출)');
  const so = await raw('/v1/chat/completions', { stream: true, stream_options: { include_usage: true }, messages: [{ role: 'user', content: '안녕' }] });
  ok(/data: \[DONE\]/.test(so.text) && /"finish_reason":"stop"/.test(so.text) && /"usage"/.test(so.text), 'OpenAI 호환 스트리밍(글·usage)');
  const sc = await raw('/v1/messages', { stream: true, messages: [{ role: 'user', content: '/cut' }] });
  ok(!/message_stop/.test(sc.text), '스트리밍 도중 끊김');
  console.log('자체 점검 통과');
}

function main() {
  const selftestMode = process.argv.includes('--selftest');
  const port = selftestMode ? 0 : Number(argOf('--port') || process.env.MOCK_LLM_PORT || DEFAULT_PORT);
  const server = http.createServer(handle);
  server.listen(port, HOST, () => {
    if (!selftestMode) {
      console.log(`가짜 LLM 제공자: http://${HOST}:${server.address().port}/v1  (끝내려면 Ctrl+C)`);
      return;
    }
    selftest(server)
      .then(() => server.close())
      .catch((e) => {
        console.error(e.message);
        server.close();
        process.exitCode = 1;
      });
  });
}

main();
