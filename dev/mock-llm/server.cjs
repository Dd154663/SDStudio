#!/usr/bin/env node
/*
 * SDStudio 「앱 안 대화」 확인용 로컬 가짜 LLM 제공자 서버
 *
 * - Node 내장 모듈만 쓴다(http). npm 설치 불필요. 이 PC 안(127.0.0.1)에서만 연다. 실제 제공자와 통신하지 않는다.
 * - 세 형식을 흉내 낸다. 본문에 stream: true 가 있으면 조각(text/event-stream)으로, 없으면 한 번에:
 *     POST /v1/messages          → Anthropic Messages 형식
 *     POST /v1/chat/completions  → OpenAI Chat Completions 형식
 *     POST /v1/responses         → OpenAI Responses 형식(input 항목 배열, 출력은 추론 항목 뒤에 메시지 또는 function_call)
 *     GET  /v1/models            → 모델 목록(x-api-key·anthropic-version 헤더가 있으면 Anthropic 모양, 없으면 OpenAI 모양)
 *   Gemini 형식은 본문의 stream 대신 경로로 가른다:
 *     POST /v1beta/models/{model}:generateContent             → 한 번에
 *     POST /v1beta/models/{model}:streamGenerateContent?alt=sse → 조각(data: 줄만, event: 줄·[DONE] 없음)
 *     GET  /v1beta/models        → Gemini 모양 모델 목록(pageSize 무시)
 *     요청 기록의 model 차례에 functionCall 이 있는데 첫 호출 부분에 thoughtSignature 가 없으면 400(기록을 그대로 되돌려 보내는지 확인)
 *   OpenRouter 모양(OpenAI Chat Completions 에 추론 기록·비용이 붙은 형식):
 *     POST /api/v1/chat/completions → 답에 reasoning·reasoning_details(가짜 서명 sig-N), usage.cost. reasoning.effort 를 로그에 찍는다
 *     GET  /api/v1/models            → 가격·supported_parameters 가 있는 모델 셋
 *     요청 기록의 assistant 메시지에 tool_calls 가 있는데 reasoning_details 가 없거나 모양이 다르면 400(받은 기록을 그대로 되돌려 보내는지 확인)
 *     조각 답은 「: OPENROUTER PROCESSING」 주석 줄, 두 조각으로 나뉜 추론 글 뒤 서명만 든 조각, 글 또는 도구 호출, 끝 사유, usage 만 든 조각, [DONE]
 *   관리용: GET /__mock/state → 받은 요청 수
 * - 키는 없어도 되고, 있으면 `mock-` 으로 시작해야 한다(실제 키를 실수로 넣는 것을 막는다 — 401). Gemini 는 x-goog-api-key 헤더.
 * - 사용자 메시지의 첫 낱말로 각본을 고른다:
 *     /tool <도구이름> [JSON 인자]  그 도구를 한 번 부르고, 결과를 받으면 받은 글의 앞부분을 답으로 돌려준다
 *     /two <도구1> <도구2>          한 응답에 도구 둘을 부른다
 *     /loop [도구이름]              결과를 받아도 계속 같은 도구를 부른다(반복 상한 확인, 기본 project_overview)
 *     /err <상태코드> [횟수]        그 상태 코드를 [횟수]번(기본 1) 돌려준 뒤 정상 답(재시도 확인)
 *     /refuse                       거절로 끝낸다(stop_reason refusal / finish_reason content_filter / incomplete content_filter / Gemini SAFETY)
 *     /block                        Gemini 는 candidates 없이 promptFeedback.blockReason, 다른 형식은 /refuse 와 같다
 *     /long                         길이 제한으로 끝낸다(max_tokens / length / incomplete max_output_tokens)
 *     /slow <초>                    그만큼 기다렸다 답한다(중지·시간 초과 확인)
 *     /cut                          (스트리밍일 때) 답을 절반쯤 보내다 한 번 끊는다 — 다시 시도하면 정상(끊김 뒤 재시도 확인)
 *     /story                        긴 글을 답한다(스트리밍으로 글이 흘러나오는지 확인)
 *     /err200 [횟수] [키]           (OpenRouter 경로만) 상태 200 에 error 본문을 [횟수]번 돌려준 뒤 정상 답. 다른 경로에서는 보통 글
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

/** Responses 형식의 도구 결과 output(글 또는 파트 배열)을 글로: input_text 를 잇고, 그림이 있으면 [N image(s)] 를 붙인다 */
function textOfResponsesOutput(output) {
  if (typeof output === 'string') return output;
  if (!Array.isArray(output)) return '';
  const text = output.map((p) => (p && p.type === 'input_text' && typeof p.text === 'string' ? p.text : '')).join('');
  const images = output.filter((p) => p && p.type === 'input_image').length;
  return images ? `${text} [${images} image(s)]` : text;
}

/** Responses 형식(input 항목 배열)의 대화 읽기: 사용자 글은 role user 항목, 도구 결과는 function_call_output 항목 */
function readResponsesConversation(body) {
  const items = typeof body.input === 'string' ? [{ role: 'user', content: body.input }] : Array.isArray(body.input) ? body.input : [];
  let lastUserText = '';
  let firstUserText = '';
  let resultsAfter = [];
  for (const it of items) {
    if (!it || typeof it !== 'object') continue;
    if (it.type === 'function_call_output') {
      resultsAfter.push(textOfResponsesOutput(it.output));
    } else if (it.role === 'user') {
      lastUserText = textOfContent(it.content);
      if (!firstUserText) firstUserText = lastUserText;
      resultsAfter = [];
    }
  }
  return { lastUserText: lastUserText.trim(), firstUserText: firstUserText.trim(), resultsAfter };
}

/** Gemini functionResponse 를 글로: response.result 가 글이면 그것, 아니면 response 를 JSON 으로. 그림(inlineData)이 있으면 [N image(s)] */
function textOfGeminiFunctionResponse(fr) {
  const r = fr && fr.response;
  const text = r && typeof r.result === 'string' ? r.result : JSON.stringify(r === undefined ? null : r);
  const images = Array.isArray(fr && fr.parts) ? fr.parts.filter((p) => p && p.inlineData).length : 0;
  return images ? `${text} [${images} image(s)]` : text;
}

/** Gemini 형식(contents 배열)의 대화 읽기: 사용자 글은 role user 의 text 부분, 도구 결과는 functionResponse 부분 */
function readGeminiConversation(body) {
  const contents = Array.isArray(body.contents) ? body.contents : [];
  let lastUserText = '';
  let firstUserText = '';
  let resultsAfter = [];
  for (const c of contents) {
    if (!c || typeof c !== 'object' || c.role !== 'user') continue;
    const parts = Array.isArray(c.parts) ? c.parts : [];
    const responses = parts.filter((p) => p && p.functionResponse);
    if (responses.length) {
      for (const p of responses) resultsAfter.push(textOfGeminiFunctionResponse(p.functionResponse));
      continue;
    }
    if (!parts.some((p) => p && typeof p.text === 'string')) continue;
    lastUserText = textOfContent(parts);
    if (!firstUserText) firstUserText = lastUserText;
    resultsAfter = [];
  }
  return { lastUserText: lastUserText.trim(), firstUserText: firstUserText.trim(), resultsAfter };
}

/** Gemini 기록 검사: 실제 API 처럼 서명·결과 모양·호출과 결과 수를 본다. 문제가 있으면 400 오류 글, 없으면 null */
function checkGeminiHistory(body) {
  const contents = Array.isArray(body.contents) ? body.contents : [];
  for (let i = 0; i < contents.length; i += 1) {
    const c = contents[i];
    if (!c || typeof c !== 'object') continue;
    const parts = Array.isArray(c.parts) ? c.parts : [];
    for (const p of parts) {
      if (p && p.functionResponse) {
        const r = p.functionResponse.response;
        if (!r || typeof r !== 'object' || Array.isArray(r)) return 'functionResponse.response must be an object.';
      }
    }
    if (c.role !== 'model') continue;
    const calls = parts.filter((p) => p && p.functionCall);
    if (!calls.length) continue;
    if (!calls[0].thoughtSignature) return 'Function call is missing a thought_signature in functionCall parts.';
    const next = contents[i + 1];
    const answered = next && next.role === 'user' && Array.isArray(next.parts) ? next.parts.filter((p) => p && p.functionResponse).length : 0;
    if (answered !== calls.length) {
      return `Please ensure that the number of function response parts (${answered}) is equal to the number of function call parts (${calls.length}) of the function call turn.`;
    }
  }
  return null;
}

/** 대화를 형식과 무관한 모양으로: 마지막 사용자 글, 그 뒤에 온 도구 결과 글들, 첫 사용자 글 */
function readConversation(kind, body) {
  if (kind === 'responses') return readResponsesConversation(body);
  if (kind === 'gemini') return readGeminiConversation(body);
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
function decide(conv, kind) {
  const text = conv.lastUserText;
  const [head, ...rest] = text.split(/\s+/);
  const got = conv.resultsAfter;
  const summary = () => `도구 결과 ${got.length}건을 받았습니다. 첫 결과 앞부분: ${String(got[0] || '').slice(0, 160)}`;
  // OpenRouter 경로만: 상태 200 으로 오는 오류. 다른 경로에서는 아래 「그 밖」으로 보통 글
  if (head === '/err200' && kind === 'openrouter') {
    const times = Number(rest[0]) || 1;
    const key = `err200:${conv.firstUserText}`;
    const left = errLeft.has(key) ? errLeft.get(key) : times;
    if (left > 0) {
      errLeft.set(key, left - 1);
      return { err200: true, text: '공급자 쪽 오류로 이 답은 중간에 멈춥니다.' };
    }
    return { text: '상태 200 오류 뒤에 정상으로 답했습니다.' };
  }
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
  // Gemini 만 따로(입력 차단), 다른 형식에는 /refuse 와 같은 거절
  if (head === '/block') return { text: '', stop: 'refusal', block: true };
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

/** OpenRouter 추론 기록: 글 답·도구 호출 답 모두 같은 모양 */
function openrouterReasoning(n) {
  const text = `mock reasoning ${n}`;
  return { text, details: [{ type: 'reasoning.text', text, signature: `sig-${n}`, id: `rd-${n}`, format: 'anthropic-claude-v1', index: 0 }] };
}

/** OpenRouter 사용량: prompt_tokens 는 캐시 몫을 포함한 합. 첫 요청은 캐시 쓰기 9000, 두 번째부터 캐시 읽기 9000. cost 는 늘 숫자 */
function openrouterUsage(n) {
  const cached = n > 1 ? 9000 : 0;
  const write = n > 1 ? 100 : 9000;
  return {
    prompt_tokens: 9120,
    completion_tokens: 30,
    total_tokens: 9150,
    cost: n > 1 ? 0.0123 : 0.0345,
    prompt_tokens_details: { cached_tokens: cached, cache_write_tokens: write },
    completion_tokens_details: { reasoning_tokens: 10 },
  };
}

/** OpenRouter 응답 본문: OpenAI Chat Completions 본문에 추론 기록과 비용이 든 사용량을 더한다 */
function openrouterBody(d, n, model) {
  const base = openaiBody(d, n);
  const r = openrouterReasoning(n);
  const choice = base.choices[0];
  return {
    ...base,
    id: `gen-mock-${n}`,
    model: model || 'mock',
    provider: 'MockProvider',
    choices: [{ ...choice, message: { ...choice.message, reasoning: r.text, reasoning_details: r.details } }],
    usage: openrouterUsage(n),
  };
}

/** OpenRouter 의 상태 200 오류 본문(choices 없음) */
function openrouterError200Body() {
  return { error: { code: 502, message: 'Provider returned error', metadata: { provider_name: 'MockProvider' } } };
}

/** OpenRouter 기록 검사: tool_calls 가 있는 assistant 메시지는 받은 reasoning_details 를 그대로 실어야 한다. 문제가 있으면 오류 글, 없으면 null */
function checkOpenRouterHistory(body) {
  const messages = Array.isArray(body.messages) ? body.messages : [];
  for (const m of messages) {
    if (!m || typeof m !== 'object' || m.role !== 'assistant') continue;
    if (!Array.isArray(m.tool_calls) || !m.tool_calls.length) continue;
    const rd = m.reasoning_details;
    const first = Array.isArray(rd) ? rd[0] : null;
    const good =
      first &&
      typeof first.signature === 'string' &&
      first.signature.startsWith('sig-') &&
      typeof first.text === 'string' &&
      first.text.startsWith('mock reasoning ');
    if (!good) return 'Assistant message with tool_calls is missing reasoning_details.';
  }
  return null;
}

/** OpenRouter 조각 답: 주석 줄, 추론 두 조각 + 서명 조각, 글 또는 도구 호출, 끝 사유, usage 만 든 조각, [DONE] */
async function streamOpenRouter(res, d, n, body, textParts, cutAt, isClosed) {
  const full = openrouterBody(d, n, body.model);
  const meta = { id: full.id, object: 'chat.completion.chunk', created: 1790000000 + n, model: full.model, provider: 'MockProvider' };
  const write = (obj) => res.write(`data: ${JSON.stringify({ ...meta, ...obj })}\n\n`);
  const chunk = (delta, finish) => write({ choices: [{ index: 0, delta, finish_reason: finish || null }] });
  const comment = () => res.write(': OPENROUTER PROCESSING\n\n');
  comment();
  await sleep(10);
  const r = full.choices[0].message.reasoning_details[0];
  const split = 8;
  for (const part of [r.text.slice(0, split), r.text.slice(split)]) {
    if (isClosed()) return;
    chunk({ role: 'assistant', content: '', reasoning: part, reasoning_details: [{ type: r.type, text: part, index: 0 }] });
    await sleep(10);
  }
  chunk({ role: 'assistant', content: '', reasoning_details: [{ type: r.type, signature: r.signature, id: r.id, format: r.format, index: 0 }] });
  comment();
  if (d.err200) {
    for (const part of textParts.slice(0, 2)) {
      if (isClosed()) return;
      chunk({ content: part });
      await sleep(25);
    }
    write({ error: { code: 502, message: 'Provider returned error' }, choices: [{ index: 0, delta: { content: '' }, finish_reason: 'error' }] });
    res.write('data: [DONE]\n\n');
    return res.end();
  }
  for (let i = 0; i < textParts.length; i += 1) {
    if (isClosed()) return;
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
  write({ choices: [], usage: full.usage });
  res.write('data: [DONE]\n\n');
  return res.end();
}

function openrouterModelsBody() {
  return {
    data: [
      {
        id: 'anthropic/claude-mock',
        name: 'Anthropic: Claude Mock',
        created: 1790000000,
        context_length: 1000000,
        pricing: { prompt: '0.000003', completion: '0.000015', input_cache_read: '0.0000003', input_cache_write: '0.00000375' },
        supported_parameters: ['tools', 'tool_choice', 'reasoning', 'max_tokens', 'temperature'],
      },
      {
        id: 'openai/gpt-mock',
        name: 'OpenAI: GPT Mock',
        created: 1780000000,
        context_length: 400000,
        pricing: { prompt: '0.000002', completion: '0.00001', input_cache_read: '0.0000002' },
        supported_parameters: ['tools', 'reasoning', 'max_tokens'],
      },
      {
        id: 'vendor/no-tools-mock',
        name: 'Vendor: No Tools Mock',
        created: 1770000000,
        context_length: 32000,
        pricing: { prompt: '0.0000001', completion: '0.0000002' },
        supported_parameters: ['max_tokens', 'temperature'],
      },
    ],
  };
}

const REFUSAL_TEXT = '가짜 제공자가 이 요청을 거절했습니다.';

/** OpenAI Responses 형식의 응답 본문. 출력 항목은 추론(암호화) 하나 뒤에 메시지 또는 도구 호출 */
function responsesBody(d, n, model) {
  const output = [{ type: 'reasoning', id: `rs_mock_${n}`, summary: [], encrypted_content: `mock-encrypted-${n}` }];
  if (d.stop === 'refusal') {
    output.push({ type: 'message', id: `msg_mock_${n}`, role: 'assistant', status: 'incomplete', content: [{ type: 'refusal', refusal: REFUSAL_TEXT }] });
  } else if (d.text) {
    output.push({
      type: 'message',
      id: `msg_mock_${n}`,
      role: 'assistant',
      status: d.stop ? 'incomplete' : 'completed',
      content: [{ type: 'output_text', text: d.text, annotations: [] }],
    });
  }
  (d.calls || []).forEach((c, i) =>
    output.push({ type: 'function_call', id: `fc_mock_${n}_${i}`, call_id: `call_mock_${n}_${i}`, name: c.name, arguments: JSON.stringify(c.args), status: 'completed' }),
  );
  // 사용량은 Anthropic 쪽과 같은 수(두 번째 요청부터 캐시 9000)
  const cached = n > 1 ? 9000 : 0;
  const input = 9120;
  const out = 30;
  return {
    id: `resp_mock_${n}`,
    object: 'response',
    status: d.stop ? 'incomplete' : 'completed',
    model: model || 'mock',
    output,
    usage: {
      input_tokens: input,
      input_tokens_details: { cached_tokens: cached },
      output_tokens: out,
      output_tokens_details: { reasoning_tokens: 0 },
      total_tokens: input + out,
    },
    incomplete_details: d.stop === 'refusal' ? { reason: 'content_filter' } : d.stop === 'length' ? { reason: 'max_output_tokens' } : null,
    error: null,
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
  if (kind === 'responses') return streamResponses(res, d, n, body, textParts, cutAt, () => closed);
  if (kind === 'gemini') return streamGemini(res, d, n, body.model, textParts, cutAt, () => closed);
  if (kind === 'openrouter') return streamOpenRouter(res, d, n, body, textParts, cutAt, () => closed);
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

/** Responses 형식의 조각 답(이벤트마다 type 과 늘어나는 sequence_number). [DONE] 줄은 없다 */
async function streamResponses(res, d, n, body, textParts, cutAt, isClosed) {
  const full = responsesBody(d, n, body.model);
  let seq = 0;
  const ev = (name, data) => res.write(`event: ${name}\ndata: ${JSON.stringify({ type: name, sequence_number: seq++, ...data })}\n\n`);
  ev('response.created', { response: { ...full, status: 'in_progress', output: [], usage: null, incomplete_details: null } });
  for (let i = 0; i < full.output.length; i += 1) {
    const item = full.output[i];
    if (item.type === 'reasoning') {
      ev('response.output_item.added', { output_index: i, item: { type: 'reasoning', id: item.id, summary: [] } });
      ev('response.output_item.done', { output_index: i, item });
      continue;
    }
    if (item.type === 'message') {
      const part = item.content[0];
      ev('response.output_item.added', { output_index: i, item: { ...item, status: 'in_progress', content: [] } });
      if (part.type === 'refusal') {
        ev('response.content_part.added', { item_id: item.id, output_index: i, content_index: 0, part: { type: 'refusal', refusal: '' } });
        ev('response.refusal.delta', { item_id: item.id, output_index: i, content_index: 0, delta: part.refusal });
        ev('response.refusal.done', { item_id: item.id, output_index: i, content_index: 0, refusal: part.refusal });
      } else {
        ev('response.content_part.added', { item_id: item.id, output_index: i, content_index: 0, part: { type: 'output_text', text: '', annotations: [] } });
        for (let k = 0; k < textParts.length; k += 1) {
          if (isClosed()) return;
          if (k === cutAt) return res.destroy();
          ev('response.output_text.delta', { item_id: item.id, output_index: i, content_index: 0, delta: textParts[k] });
          await sleep(25);
        }
        ev('response.output_text.done', { item_id: item.id, output_index: i, content_index: 0, text: part.text });
      }
      ev('response.content_part.done', { item_id: item.id, output_index: i, content_index: 0, part });
      ev('response.output_item.done', { output_index: i, item });
      continue;
    }
    // function_call
    ev('response.output_item.added', { output_index: i, item: { ...item, arguments: '', status: 'in_progress' } });
    const args = item.arguments;
    const half = Math.ceil(args.length / 2);
    for (const delta of [args.slice(0, half), args.slice(half)]) {
      if (delta) ev('response.function_call_arguments.delta', { item_id: item.id, output_index: i, delta });
    }
    ev('response.function_call_arguments.done', { item_id: item.id, output_index: i, arguments: args });
    ev('response.output_item.done', { output_index: i, item });
  }
  ev(full.status === 'incomplete' ? 'response.incomplete' : 'response.completed', { response: full });
  return res.end();
}

/** Gemini 사용량: promptTokenCount 는 캐시 몫을 포함한 합, 생각 토큰은 따로, total = prompt + candidates + thoughts. 캐시가 0 이면 칸을 뺀다(실제 API 처럼) */
function geminiUsage(n, candidates, thoughts) {
  const prompt = 9120;
  const cached = n > 1 ? 9000 : 0;
  const u = { promptTokenCount: prompt };
  if (cached) u.cachedContentTokenCount = cached;
  u.candidatesTokenCount = candidates;
  u.thoughtsTokenCount = thoughts;
  u.totalTokenCount = prompt + candidates + thoughts;
  return u;
}

/** Gemini 의 각본 결과 → 부분(parts)과 끝 사유. 서명은 글이면 글 부분에, 도구면 첫 호출 부분에만 */
function geminiParts(d, n) {
  const sig = `sig-${n}`;
  if (d.calls) {
    const parts = d.calls.map((c, i) => ({ functionCall: { id: `fc-${n}-${i}`, name: c.name, args: c.args } }));
    parts[0].thoughtSignature = sig;
    return { parts, finish: 'STOP' };
  }
  return { parts: [{ text: d.text, thoughtSignature: sig }], finish: d.stop === 'length' ? 'MAX_TOKENS' : 'STOP' };
}

/** Gemini generateContent 응답 본문 */
function geminiBody(d, n, model) {
  const base = { usageMetadata: geminiUsage(n, 20, 10), modelVersion: model || 'mock', responseId: `mock-${n}` };
  if (d.block) return { promptFeedback: { blockReason: 'PROHIBITED_CONTENT' }, ...base, usageMetadata: geminiUsage(n, 0, 0) };
  if (d.stop === 'refusal') return { candidates: [{ finishReason: 'SAFETY', index: 0 }], ...base, usageMetadata: geminiUsage(n, 0, 0) };
  const { parts, finish } = geminiParts(d, n);
  return { candidates: [{ content: { role: 'model', parts }, finishReason: finish, index: 0 }], ...base };
}

/** Gemini streamGenerateContent?alt=sse 조각 답: data: 줄만. 글은 여러 조각 뒤 빈 글 + 서명 부분, 도구 호출은 쪼개지 않는다. 중간 조각의 usageMetadata 는 작은 값 */
async function streamGemini(res, d, n, model, textParts, cutAt, isClosed) {
  const meta = { modelVersion: model || 'mock', responseId: `mock-${n}` };
  const chunk = (obj) => res.write(`data: ${JSON.stringify({ ...obj, ...meta })}\n\n`);
  const cand = (parts, finish) => {
    const c = { content: { role: 'model', parts }, index: 0 };
    if (finish) c.finishReason = finish;
    return c;
  };
  if (d.block || d.stop === 'refusal') {
    chunk(geminiBody(d, n, model));
    return res.end();
  }
  const { parts, finish } = geminiParts(d, n);
  if (d.calls) {
    for (let i = 0; i < parts.length; i += 1) {
      if (isClosed()) return;
      const lastOne = i === parts.length - 1;
      chunk({ candidates: [cand([parts[i]], lastOne ? finish : undefined)], usageMetadata: lastOne ? geminiUsage(n, 20, 10) : geminiUsage(n, 5, 10) });
      await sleep(25);
    }
    return res.end();
  }
  for (let k = 0; k < textParts.length; k += 1) {
    if (isClosed()) return;
    if (k === cutAt) return res.destroy();
    chunk({ candidates: [cand([{ text: textParts[k] }])], usageMetadata: geminiUsage(n, Math.min(k + 1, 19), 10) });
    await sleep(25);
  }
  chunk({ candidates: [cand([{ text: '', thoughtSignature: parts[0].thoughtSignature }], finish)], usageMetadata: geminiUsage(n, 20, 10) });
  return res.end();
}

function geminiModelsBody() {
  const gen = ['generateContent', 'countTokens'];
  return {
    models: [
      { name: 'models/gemini-mock-pro', displayName: 'Gemini Mock Pro', supportedGenerationMethods: gen, inputTokenLimit: 1000000, outputTokenLimit: 64000 },
      { name: 'models/gemini-mock-flash', displayName: 'Gemini Mock Flash', supportedGenerationMethods: gen, inputTokenLimit: 1000000, outputTokenLimit: 64000 },
      { name: 'models/embedding-mock', displayName: 'Embedding Mock', supportedGenerationMethods: ['embedContent'] },
    ],
  };
}

const GOOGLE_STATUS = { 400: 'INVALID_ARGUMENT', 401: 'UNAUTHENTICATED', 403: 'PERMISSION_DENIED', 404: 'NOT_FOUND', 429: 'RESOURCE_EXHAUSTED', 500: 'INTERNAL', 503: 'UNAVAILABLE' };

function geminiErrorBody(status, message) {
  return { error: { code: status, message: message || `가짜 오류 ${status}`, status: GOOGLE_STATUS[status] || 'UNKNOWN' } };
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
  if (kind === 'gemini') return geminiErrorBody(status);
  const message = `가짜 오류 ${status}`;
  if (kind === 'openrouter') return { error: { code: status, message } };
  return kind === 'anthropic'
    ? { type: 'error', error: { type: status === 429 ? 'rate_limit_error' : 'api_error', message } }
    : { error: { message, type: 'mock_error', code: String(status) } };
}

function keyOf(req) {
  const x = req.headers['x-api-key'];
  if (typeof x === 'string' && x) return x;
  const g = req.headers['x-goog-api-key'];
  if (typeof g === 'string' && g) return g;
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
  if (req.method === 'GET' && url === '/v1beta/models') {
    const k = keyOf(req);
    if (k && !k.startsWith('mock-')) return send(res, 401, geminiErrorBody(401));
    console.log(`[${stamp()}] GET /v1beta/models → 200 (Gemini 모양)`);
    return send(res, 200, geminiModelsBody());
  }
  if (req.method === 'GET' && url === '/api/v1/models') {
    const k = keyOf(req);
    if (k && !k.startsWith('mock-')) return send(res, 401, errorBody('openrouter', 401));
    console.log(`[${stamp()}] GET /api/v1/models → 200 (OpenRouter 모양)`);
    return send(res, 200, openrouterModelsBody());
  }
  // Gemini: /v1beta/models/{model}:generateContent 또는 :streamGenerateContent (콜론이 %3A 로 올 수도 있다)
  let decoded = url;
  try {
    decoded = decodeURIComponent(url);
  } catch {
    /* 그대로 */
  }
  const gm = /^\/v1beta\/models\/([^/:]+):(generateContent|streamGenerateContent)$/.exec(decoded);
  const geminiModel = gm ? gm[1] : '';
  const geminiStream = !!gm && gm[2] === 'streamGenerateContent';
  const kind = gm
    ? 'gemini'
    : url === '/v1/messages'
      ? 'anthropic'
      : url === '/v1/chat/completions'
        ? 'openai'
        : url === '/v1/responses'
          ? 'responses'
          : url === '/api/v1/chat/completions'
            ? 'openrouter'
            : null;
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
    if (!body || typeof body !== 'object') body = {};
    const conv = readConversation(kind, body);
    const tools = Array.isArray(body.tools) ? body.tools : [];
    const toolCount =
      kind === 'gemini' ? tools.reduce((s, t) => s + (t && Array.isArray(t.functionDeclarations) ? t.functionDeclarations.length : 0), 0) : tools.length;
    const streaming = kind === 'gemini' ? geminiStream : body.stream === true;
    const historyError = kind === 'gemini' ? checkGeminiHistory(body) : kind === 'openrouter' ? checkOpenRouterHistory(body) : null;
    if (historyError) {
      console.log(`[${stamp()}] #${n} ${url} 도구 ${toolCount}개, 본문 ${size}바이트 → 400 (기록 검사: ${historyError})`);
      return send(res, 400, kind === 'gemini' ? geminiErrorBody(400, historyError) : { error: { code: 400, message: historyError } });
    }
    const d = decide(conv, kind);
    const what = d.status
      ? `${d.status}`
      : d.err200
        ? '200 오류'
        : d.calls
          ? `도구 ${d.calls.map((c) => c.name).join(', ')}`
          : d.block
            ? '끝(block)'
            : d.stop
              ? `끝(${d.stop})`
              : '답';
    const effort = kind === 'openrouter' && body.reasoning && typeof body.reasoning === 'object' && body.reasoning.effort ? `, 추론 ${body.reasoning.effort}` : '';
    console.log(
      `[${stamp()}] #${n} ${url} 도구 ${toolCount}개, 본문 ${size}바이트${streaming ? ', 스트리밍' : ''}${effort}, 「${conv.lastUserText.slice(0, 40)}」 → ${what}`,
    );
    const reply = () => {
      if (d.status) return send(res, d.status, errorBody(kind, d.status), d.status === 429 ? { 'retry-after': '1' } : undefined);
      if (streaming) return void streamReply(res, kind, d, n, kind === 'gemini' ? { model: geminiModel } : body).catch(() => res.destroy());
      if (kind === 'openrouter') return send(res, 200, d.err200 ? openrouterError200Body() : openrouterBody(d, n, body.model));
      if (kind === 'gemini') return send(res, 200, geminiBody(d, n, geminiModel));
      if (kind === 'responses') return send(res, 200, responsesBody(d, n, body.model));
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
  // OpenAI Responses: 글 답, 도구 호출 → 결과(글과 그림) → 답, 길이 제한, 오류, 스트리밍
  const rk = { authorization: 'Bearer mock-r' };
  const rq = (extra) => ({ model: 'mock', instructions: 's', store: false, include: ['reasoning.encrypted_content'], tools: [], ...extra });
  const p1 = await post(port, '/v1/responses', rq({ input: [{ role: 'user', content: '안녕' }] }), rk);
  const p1msg = p1.json.output.find((it) => it.type === 'message');
  ok(
    p1.status === 200 && p1.json.object === 'response' && p1.json.status === 'completed' && p1.json.output[0].type === 'reasoning' && p1msg.content[0].text === '가짜 제공자: 안녕',
    'Responses 글 답',
  );
  ok(p1.json.usage.input_tokens_details.cached_tokens < p1.json.usage.input_tokens, 'Responses 사용량(캐시 < 입력)');
  const t1 = await post(port, '/v1/responses', rq({ input: [{ role: 'user', content: [{ type: 'input_text', text: '/tool scene_read {"names":["A"]}' }] }] }), rk);
  const fc = t1.json.output.find((it) => it.type === 'function_call');
  ok(fc && fc.name === 'scene_read' && JSON.parse(fc.arguments).names[0] === 'A' && t1.json.status === 'completed', 'Responses 도구 호출과 인자');
  const t2 = await post(
    port,
    '/v1/responses',
    rq({
      input: [
        { role: 'user', content: '/tool scene_read {"names":["A"]}' },
        ...t1.json.output,
        { type: 'function_call_output', call_id: fc.call_id, output: [{ type: 'input_text', text: '{"ok":true}' }, { type: 'input_image', image_url: 'data:image/png;base64,AAAA' }] },
      ],
    }),
    rk,
  );
  const t2msg = t2.json.output.find((it) => it.type === 'message');
  ok(t2msg && /도구 결과 1건/.test(t2msg.content[0].text) && /\[1 image\(s\)\]/.test(t2msg.content[0].text), 'Responses 결과(글과 그림) 뒤 답');
  const l1 = await post(port, '/v1/responses', rq({ input: [{ role: 'user', content: '/long' }] }), rk);
  ok(l1.json.status === 'incomplete' && l1.json.incomplete_details.reason === 'max_output_tokens', 'Responses 길이 제한(incomplete)');
  const f1 = await post(port, '/v1/responses', rq({ input: [{ role: 'user', content: '/refuse' }] }), rk);
  ok(f1.json.status === 'incomplete' && f1.json.incomplete_details.reason === 'content_filter', 'Responses 거절(incomplete)');
  const r1 = await post(port, '/v1/responses', rq({ input: [{ role: 'user', content: '/err 429 1 responses' }] }), rk);
  const r2 = await post(port, '/v1/responses', rq({ input: [{ role: 'user', content: '/err 429 1 responses' }] }), rk);
  ok(r1.status === 429 && r1.json.error.code === '429' && r2.status === 200, 'Responses 오류 한 번 뒤 정상');
  const events = (text) =>
    text
      .split('\n\n')
      .filter((b) => b.trim())
      .map((b) => {
        const name = (/^event: (.+)$/m.exec(b) || [])[1];
        const data = JSON.parse((/^data: (.+)$/m.exec(b) || [])[1]);
        return { name, data };
      });
  const rs = await raw('/v1/responses', rq({ stream: true, input: [{ role: 'user', content: '/story' }] }));
  const evs = events(rs.text);
  const last = evs[evs.length - 1];
  const deltas = evs.filter((e) => e.name === 'response.output_text.delta').map((e) => e.data.delta).join('');
  const fullText = last.data.response.output.find((it) => it.type === 'message').content[0].text;
  ok(
    /event-stream/.test(rs.type) &&
      !/\[DONE\]/.test(rs.text) &&
      evs[0].name === 'response.created' &&
      last.name === 'response.completed' &&
      evs.every((e, i) => e.data.type === e.name && e.data.sequence_number === i) &&
      deltas === fullText &&
      fullText.length > 100,
    'Responses 스트리밍(글 조각 = 완성 글)',
  );
  const rst = await raw('/v1/responses', rq({ stream: true, input: [{ role: 'user', content: '/two a b' }] }));
  const evt = events(rst.text);
  const argDone = evt.filter((e) => e.name === 'response.function_call_arguments.done');
  ok(argDone.length === 2 && evt[evt.length - 1].data.response.output.filter((it) => it.type === 'function_call').length === 2, 'Responses 스트리밍(도구 둘)');
  const rsl = await raw('/v1/responses', rq({ stream: true, input: [{ role: 'user', content: '/long' }] }));
  ok(events(rsl.text).pop().name === 'response.incomplete', 'Responses 스트리밍(길이 제한은 response.incomplete)');
  // 끊김 횟수는 첫 사용자 글을 열쇠로 세므로 앞의 /cut 과 다른 글로
  const rc1 = await raw('/v1/responses', rq({ stream: true, input: [{ role: 'user', content: '/cut responses' }] }));
  const rc2 = await raw('/v1/responses', rq({ stream: true, input: [{ role: 'user', content: '/cut responses' }] }));
  ok(/output_text\.delta/.test(rc1.text) && !/response\.completed/.test(rc1.text) && /response\.completed/.test(rc2.text), 'Responses 스트리밍 끊김 뒤 정상');
  // Gemini: 글 답, 도구 호출 → 결과(글과 그림) → 답, 서명 검사, 끝 사유, 오류, 스트리밍, 모델 목록
  const gk = { 'x-goog-api-key': 'mock-g' };
  const gPath = '/v1beta/models/gemini-mock-pro:generateContent';
  const gsPath = '/v1beta/models/gemini-mock-pro:streamGenerateContent?alt=sse';
  const gq = (contents) => ({
    systemInstruction: { parts: [{ text: 's' }] },
    contents,
    tools: [{ functionDeclarations: [{ name: 'scene_read', description: 'd', parametersJsonSchema: { type: 'object' } }] }],
    generationConfig: { maxOutputTokens: 4096, thinkingConfig: { thinkingLevel: 'HIGH' } },
  });
  const gu = (text) => ({ role: 'user', parts: [{ text }] });
  const g1 = await post(port, gPath, gq([gu('안녕')]), gk);
  const g1c = g1.json.candidates[0];
  ok(
    g1.status === 200 && g1c.finishReason === 'STOP' && g1c.content.parts[0].text === '가짜 제공자: 안녕' && /^sig-/.test(g1c.content.parts[0].thoughtSignature) && g1.json.modelVersion === 'gemini-mock-pro',
    'Gemini 글 답',
  );
  const gm1 = g1.json.usageMetadata;
  ok(
    (gm1.cachedContentTokenCount || 0) < gm1.promptTokenCount && gm1.totalTokenCount === gm1.promptTokenCount + gm1.candidatesTokenCount + gm1.thoughtsTokenCount,
    'Gemini 사용량(캐시 < prompt, total = prompt + candidates + thoughts)',
  );
  const gt1 = await post(port, gPath, gq([gu('/tool scene_read {"names":["A"]}')]), gk);
  const gtc = gt1.json.candidates[0].content;
  const gfc = gtc.parts[0].functionCall;
  ok(gt1.json.candidates[0].finishReason === 'STOP' && gfc.name === 'scene_read' && gfc.args.names[0] === 'A' && gtc.parts[0].thoughtSignature, 'Gemini 도구 호출과 인자');
  const gResult = {
    role: 'user',
    parts: [
      {
        functionResponse: {
          id: gfc.id,
          name: gfc.name,
          response: { result: '{"ok":true}' },
          parts: [{ inlineData: { mimeType: 'image/png', data: 'AAAA', displayName: 'image_1.png' } }],
        },
      },
    ],
  };
  const gt2 = await post(port, gPath, gq([gu('/tool scene_read {"names":["A"]}'), gtc, gResult]), gk);
  const gt2text = gt2.json.candidates[0].content.parts[0].text;
  ok(gt2.status === 200 && /도구 결과 1건/.test(gt2text) && /\{"ok":true\} \[1 image\(s\)\]/.test(gt2text), 'Gemini 결과(글과 그림) 뒤 답');
  const unsigned = { role: 'model', parts: gtc.parts.map(({ thoughtSignature, ...rest }) => rest) };
  const gt3 = await post(port, gPath, gq([gu('/tool scene_read {"names":["A"]}'), unsigned, gResult]), gk);
  ok(gt3.status === 400 && gt3.json.error.status === 'INVALID_ARGUMENT' && /thought_signature/.test(gt3.json.error.message), 'Gemini 서명을 뗀 기록은 400');
  const badResp = { role: 'user', parts: [{ functionResponse: { id: gfc.id, name: gfc.name, response: '글' } }] };
  const gt4 = await post(port, gPath, gq([gu('/tool scene_read {"names":["A"]}'), gtc, badResp]), gk);
  const gt5 = await post(port, gPath, gq([gu('/tool scene_read {"names":["A"]}'), gtc, gu('결과 없이 다음 글')]), gk);
  ok(gt4.status === 400 && gt5.status === 400, 'Gemini 결과가 객체가 아니거나 호출과 결과 수가 다르면 400');
  const gl = await post(port, gPath, gq([gu('/long')]), gk);
  ok(gl.json.candidates[0].finishReason === 'MAX_TOKENS' && gl.json.candidates[0].content.parts[0].text, 'Gemini 길이 제한(MAX_TOKENS)');
  const gf = await post(port, gPath, gq([gu('/refuse')]), gk);
  ok(gf.json.candidates[0].finishReason === 'SAFETY' && !gf.json.candidates[0].content, 'Gemini 거절(SAFETY, content 없음)');
  const gb = await post(port, gPath, gq([gu('/block')]), gk);
  ok(!gb.json.candidates && gb.json.promptFeedback.blockReason === 'PROHIBITED_CONTENT' && gb.json.usageMetadata, 'Gemini 입력 차단(/block)');
  const ob = await post(port, '/v1/chat/completions', { messages: [{ role: 'user', content: '/block' }] });
  ok(ob.json.choices[0].finish_reason === 'content_filter', '다른 형식의 /block 은 /refuse 와 같음');
  const ge1 = await post(port, gPath, gq([gu('/err 429 1 gemini')]), gk);
  const ge2 = await post(port, gPath, gq([gu('/err 429 1 gemini')]), gk);
  ok(ge1.status === 429 && ge1.json.error.code === 429 && ge1.json.error.status === 'RESOURCE_EXHAUSTED' && ge2.status === 200, 'Gemini 오류 한 번 뒤 정상');
  const gkey = await post(port, gPath, gq([gu('x')]), { 'x-goog-api-key': 'AIza-not-mock' });
  ok(gkey.status === 401 && gkey.json.error.status === 'UNAUTHENTICATED', 'Gemini mock- 이 아닌 키 거절');
  const dataChunks = (text) =>
    text
      .split('\n\n')
      .filter((b) => b.trim())
      .map((b) => {
        if (/^event:/m.test(b)) throw new Error('Gemini 조각에 event: 줄이 있음');
        return JSON.parse(/^data: (.+)$/m.exec(b)[1]);
      });
  const gs = await raw(gsPath, gq([gu('/story')]));
  const gsc = dataChunks(gs.text);
  const gsLast = gsc[gsc.length - 1];
  const gsText = gsc.map((c) => c.candidates[0].content.parts.map((p) => p.text || '').join('')).join('');
  const gsSig = gsLast.candidates[0].content.parts[0];
  ok(
    /event-stream/.test(gs.type) &&
      !/\[DONE\]/.test(gs.text) &&
      gsc.length > 3 &&
      gsc.slice(0, -1).every((c) => !c.candidates[0].finishReason && c.usageMetadata.candidatesTokenCount < gsLast.usageMetadata.candidatesTokenCount) &&
      gsLast.candidates[0].finishReason === 'STOP' &&
      gsLast.usageMetadata.totalTokenCount > 0 &&
      gsSig.text === '' &&
      /^sig-/.test(gsSig.thoughtSignature) &&
      gsText.length > 100 &&
      gsText === (await post(port, gPath, gq([gu('/story')]), gk)).json.candidates[0].content.parts[0].text,
    'Gemini 스트리밍 글(조각 합 = 완성 글, 마지막에 빈 글 서명 부분)',
  );
  const gst = await raw(gsPath, gq([gu('/two a b')]));
  const gstc = dataChunks(gst.text);
  const gcalls = gstc.flatMap((c) => c.candidates[0].content.parts.filter((p) => p.functionCall));
  ok(
    gcalls.length === 2 &&
      gcalls[0].thoughtSignature &&
      !gcalls[1].thoughtSignature &&
      gcalls[0].functionCall.name === 'a' &&
      gcalls[1].functionCall.name === 'b' &&
      gstc[gstc.length - 1].candidates[0].finishReason === 'STOP',
    'Gemini 스트리밍 도구 둘(서명은 첫 호출에만)',
  );
  const gc1 = await raw(gsPath, gq([gu('/cut gemini')]));
  const gc2 = await raw(gsPath, gq([gu('/cut gemini')]));
  ok(/"text"/.test(gc1.text) && !/finishReason/.test(gc1.text) && /"finishReason":"STOP"/.test(gc2.text), 'Gemini 스트리밍 끊김 뒤 정상');
  const gModels = await new Promise((resolve, reject) => {
    http
      .get({ host: HOST, port, path: '/v1beta/models?pageSize=1000', headers: gk }, (res) => {
        const parts = [];
        res.on('data', (c) => parts.push(c));
        res.on('end', () => resolve(JSON.parse(Buffer.concat(parts).toString('utf8'))));
      })
      .on('error', reject);
  });
  ok(
    gModels.models.length === 3 && gModels.models[0].name === 'models/gemini-mock-pro' && gModels.models[2].supportedGenerationMethods[0] === 'embedContent',
    'Gemini 모델 목록',
  );
  await selftestOpenRouter(port, ok, raw);
  console.log('자체 점검 통과');
}

/** OpenRouter 경로 점검: 추론 기록·비용, 기록 검사, 상태 200 오류, 스트리밍 조각 합치기, 모델 목록, 기존 경로 불변 */
async function selftestOpenRouter(port, ok, raw) {
  const orPath = '/api/v1/chat/completions';
  const ork = { authorization: 'Bearer mock-or' };
  const oq = (messages, extra) => ({ model: 'anthropic/claude-mock', messages, reasoning: { effort: 'high' }, tools: [{ type: 'function', function: { name: 'scene_read' } }], ...extra });
  const ou = (content) => ({ role: 'user', content });
  const isReasoning = (rd) =>
    Array.isArray(rd) && rd[0].type === 'reasoning.text' && /^mock reasoning \d+$/.test(rd[0].text) && /^sig-/.test(rd[0].signature) && rd[0].format === 'anthropic-claude-v1';
  const q1 = await post(port, orPath, oq([ou('안녕')]), ork);
  const q1m = q1.json.choices[0].message;
  ok(
    q1.status === 200 &&
      q1m.content === '가짜 제공자: 안녕' &&
      isReasoning(q1m.reasoning_details) &&
      q1m.reasoning === q1m.reasoning_details[0].text &&
      typeof q1.json.usage.cost === 'number' &&
      q1.json.usage.prompt_tokens_details.cached_tokens < q1.json.usage.prompt_tokens &&
      q1.json.usage.completion_tokens_details.reasoning_tokens === 10,
    'OpenRouter 글 답(reasoning_details, usage.cost)',
  );
  const t1 = await post(port, orPath, oq([ou('/tool scene_read {"names":["A"]}')]), ork);
  const t1m = t1.json.choices[0].message;
  const t1call = t1m.tool_calls[0];
  ok(t1.json.choices[0].finish_reason === 'tool_calls' && JSON.parse(t1call.function.arguments).names[0] === 'A' && isReasoning(t1m.reasoning_details), 'OpenRouter 도구 호출(추론 기록 포함)');
  const toolResult = { role: 'tool', tool_call_id: t1call.id, content: '{"ok":true}' };
  const t2 = await post(port, orPath, oq([ou('/tool scene_read {"names":["A"]}'), t1m, toolResult]), ork);
  ok(t2.status === 200 && /도구 결과 1건/.test(t2.json.choices[0].message.content), 'OpenRouter 추론 기록을 되돌려 보내면 답');
  const { reasoning_details: _dropped, ...stripped } = t1m;
  const t3 = await post(port, orPath, oq([ou('/tool scene_read {"names":["A"]}'), stripped, toolResult]), ork);
  const t4 = await post(port, orPath, oq([ou('/tool scene_read {"names":["A"]}'), { ...t1m, reasoning_details: [{ ...t1m.reasoning_details[0], signature: 'other' }] }, toolResult]), ork);
  ok(
    t3.status === 400 && t3.json.error.code === 400 && /missing reasoning_details/.test(t3.json.error.message) && t4.status === 400,
    'OpenRouter reasoning_details 를 떼거나 바꾼 기록은 400',
  );
  const e1 = await post(port, orPath, oq([ou('/err200 1 once')]), ork);
  const e2 = await post(port, orPath, oq([ou('/err200 1 once')]), ork);
  ok(
    e1.status === 200 && !e1.json.choices && e1.json.error.code === 502 && e1.json.error.metadata.provider_name === 'MockProvider' && e2.status === 200 && e2.json.choices[0].finish_reason === 'stop',
    'OpenRouter 상태 200 오류 한 번 뒤 정상(한 번에)',
  );
  const e3 = await post(port, orPath, oq([ou('/err 429 1 openrouter')]), ork);
  const e4 = await post(port, orPath, oq([ou('/err 429 1 openrouter')]), ork);
  ok(e3.status === 429 && e3.json.error.code === 429 && e4.status === 200, 'OpenRouter /err 429 한 번 뒤 정상');
  // 조각 원문 읽기: 주석 줄과 [DONE] 을 따로 세고, 나머지는 JSON
  const parse = (text) => {
    const blocks = text.split('\n\n').filter((b) => b.trim());
    return {
      comments: blocks.filter((b) => b.startsWith(':')).length,
      done: blocks[blocks.length - 1] === 'data: [DONE]',
      chunks: blocks.filter((b) => b.startsWith('data: {')).map((b) => JSON.parse(b.slice(6))),
    };
  };
  const mergeReasoning = (chunks) => {
    const merged = {};
    for (const c of chunks) {
      for (const p of (c.choices[0] && c.choices[0].delta.reasoning_details) || []) {
        const m = merged[p.index] || (merged[p.index] = { type: p.type, text: '', index: p.index });
        if (p.text) m.text += p.text;
        for (const k of ['signature', 'id', 'format']) if (p[k]) m[k] = p[k];
      }
    }
    return Object.values(merged);
  };
  const es1 = parse((await raw(orPath, oq([ou('/err200 1 stream')], { stream: true }))).text);
  const es2 = parse((await raw(orPath, oq([ou('/err200 1 stream')], { stream: true }))).text);
  const esErr = es1.chunks[es1.chunks.length - 1];
  ok(
    es1.done &&
      esErr.error.code === 502 &&
      esErr.choices[0].finish_reason === 'error' &&
      es1.chunks.some((c) => c.choices[0] && c.choices[0].delta.content) &&
      es2.done &&
      es2.chunks.some((c) => c.choices[0] && c.choices[0].finish_reason === 'stop'),
    'OpenRouter 상태 200 오류 한 번 뒤 정상(스트리밍)',
  );
  const ss = await raw(orPath, oq([ou('/story')], { stream: true, stream_options: { include_usage: true } }));
  const sp = parse(ss.text);
  const reasoningChunks = sp.chunks.filter((c) => c.choices[0] && c.choices[0].delta.reasoning_details);
  const lastR = reasoningChunks[reasoningChunks.length - 1].choices[0].delta.reasoning_details[0];
  const rMerged = mergeReasoning(sp.chunks);
  const rText = reasoningChunks.map((c) => c.choices[0].delta.reasoning || '').join('');
  const sText = sp.chunks.map((c) => (c.choices[0] && c.choices[0].delta.content) || '').join('');
  const usageChunk = sp.chunks[sp.chunks.length - 1];
  ok(
    /event-stream/.test(ss.type) &&
      sp.comments >= 2 &&
      sp.done &&
      reasoningChunks.length === 3 &&
      reasoningChunks.slice(0, -1).every((c) => !c.choices[0].delta.reasoning_details[0].signature && c.choices[0].delta.reasoning_details[0].text) &&
      !lastR.text &&
      /^sig-/.test(lastR.signature) &&
      lastR.id &&
      lastR.format &&
      rMerged.length === 1 &&
      isReasoning(rMerged) &&
      rText === rMerged[0].text &&
      sText.length > 100 &&
      sText === (await post(port, orPath, oq([ou('/story')]), ork)).json.choices[0].message.content &&
      usageChunk.choices.length === 0 &&
      typeof usageChunk.usage.cost === 'number',
    'OpenRouter 스트리밍 글(추론 조각 합 = 완성 글, 서명은 마지막 추론 조각, usage 만 든 조각)',
  );
  const st = parse((await raw(orPath, oq([ou('/two a b')], { stream: true }))).text);
  const callsMerged = [];
  for (const c of st.chunks) {
    for (const tc of (c.choices[0] && c.choices[0].delta.tool_calls) || []) {
      const m = callsMerged[tc.index] || (callsMerged[tc.index] = { id: tc.id, type: 'function', function: { name: '', arguments: '' } });
      if (tc.function.name) m.function.name = tc.function.name;
      m.function.arguments += tc.function.arguments || '';
    }
  }
  ok(
    callsMerged.length === 2 &&
      callsMerged[0].function.name === 'a' &&
      callsMerged[1].function.name === 'b' &&
      st.chunks.some((c) => c.choices[0] && c.choices[0].finish_reason === 'tool_calls'),
    'OpenRouter 스트리밍 도구 호출 둘',
  );
  const back = { role: 'assistant', content: null, tool_calls: callsMerged, reasoning_details: mergeReasoning(st.chunks) };
  const results = callsMerged.map((c) => ({ role: 'tool', tool_call_id: c.id, content: '{}' }));
  const st2 = await post(port, orPath, oq([ou('/two a b'), back, ...results]), ork);
  ok(st2.status === 200 && /도구 결과 2건/.test(st2.json.choices[0].message.content), 'OpenRouter 스트리밍 조각을 합친 추론 기록으로 되돌려 보내면 답');
  const models = await new Promise((resolve, reject) => {
    http
      .get({ host: HOST, port, path: '/api/v1/models', headers: ork }, (res) => {
        const parts = [];
        res.on('data', (c) => parts.push(c));
        res.on('end', () => resolve(JSON.parse(Buffer.concat(parts).toString('utf8'))));
      })
      .on('error', reject);
  });
  ok(
    models.data.length === 3 &&
      models.data[0].id === 'anthropic/claude-mock' &&
      models.data[0].pricing.input_cache_write === '0.00000375' &&
      models.data[0].supported_parameters.includes('tools') &&
      !models.data[2].supported_parameters.includes('tools'),
    'OpenRouter 모델 목록(가격, supported_parameters)',
  );
  const plain = await post(port, '/v1/chat/completions', { messages: [ou('/err200 1 plain')] }, { authorization: 'Bearer mock-o' });
  const plainTool = await post(port, '/v1/chat/completions', { messages: [ou('/tool scene_read')] }, { authorization: 'Bearer mock-o' });
  ok(
    plain.status === 200 &&
      plain.json.choices[0].message.content === '가짜 제공자: /err200 1 plain' &&
      !('reasoning_details' in plain.json.choices[0].message) &&
      !('reasoning_details' in plainTool.json.choices[0].message) &&
      !('cost' in plain.json.usage),
    '기존 /v1/chat/completions 에는 reasoning_details 가 없고 /err200 은 보통 글',
  );
}

function main() {
  const selftestMode = process.argv.includes('--selftest');
  const port = selftestMode ? 0 : Number(argOf('--port') || process.env.MOCK_LLM_PORT || DEFAULT_PORT);
  const server = http.createServer(handle);
  server.listen(port, HOST, () => {
    if (!selftestMode) {
      console.log(`가짜 LLM 제공자: http://${HOST}:${server.address().port}/v1  (끝내려면 Ctrl+C)`);
      console.log(`  OpenRouter 모양: http://${HOST}:${server.address().port}/api/v1`);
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
