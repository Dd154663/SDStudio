// AI 에이전트 앱 안 대화 — 전송 다리(AgentChatRequest·AgentChatModelsRequest → AgentChatResponse).
//
// - 주소는 종류·주소로만 계산한다(agentChatEndpoint·agentChatModelsEndpoint). 렌더러는 주소를 주지 않는다.
//   Gemini 는 주소에 모델 이름이 들어간다 — 그것도 저장된 프로필의 모델에서만 얻는다(이름 검사는 agentChatModelPathName).
// - 헤더 = content-type + 허용 목록 헤더 + 다리가 붙이는 인증 헤더(키가 없으면 붙이지 않음).
// - 모델 목록의 등록된 키는 그 프로필의 종류·주소와 요청의 것이 같을 때만 싣는다(다른 주소로 새지 않게).
// - 스트리밍(stream: true + 2xx + text/event-stream)은 받는 대로 emit 으로 넘기고 body 는 빈 글.
// - 리다이렉트를 따라가지 않는다(redirect: 'error' — 인증 헤더가 다른 호스트로 넘어가지 않게). 3xx 는 실패.
// - 응답은 스트림으로 읽고 상한을 넘으면 끊는다. 2xx 가 아니어도 본문과 함께 ok: true.
// - 로그에는 실패 종류·상태 코드만 남긴다(키·헤더·본문 없음).
// - Vertex AI: 키(서비스 계정 JSON)를 그대로 싣지 않는다. 출입증을 받아(vertexAuth) Bearer 로 싣고, 주소는
//   키의 프로젝트 ID·프로필의 위치·모델로 계산한다(agentChatVertexEndpoint — 호스트는 늘 구글 것).

import {
  AGENT_CHAT_ANTHROPIC_VERSION,
  AGENT_CHAT_BODY_MAX,
  AGENT_CHAT_KEY_MAX,
  AGENT_CHAT_RESPONSE_MAX,
  AGENT_CHAT_TIMEOUT_MAX_MS,
  AGENT_CHAT_TIMEOUT_MS,
  AgentChatProviderKind,
  AgentChatRequestFailure,
  AgentChatResponse,
  AgentChatStreamChunk,
  agentChatAuthHeader,
  agentChatEndpoint,
  agentChatModelsEndpoint,
  filterAgentChatHeaders,
  isAgentChatProviderKind,
  normalizeAgentChatBaseUrl,
  redactAgentChatMessage,
} from '../../shared/agentChat';
import { agentChatVertexEndpoint, parseAgentChatVertexKey } from '../../shared/agentChatVertex';
import { VertexAuth } from './vertexAuth';

const REQUEST_ID_MAX = 100;
const TIMEOUT_MIN_MS = 1_000;
const RETRY_AFTER_MAX_MS = 5 * 60_000;
/** 모델 목록 요청의 시간 제한(고정). */
export const AGENT_CHAT_MODELS_TIMEOUT_MS = 30_000;

export const AGENT_CHAT_TEXT = {
  unavailable: '이 실행에서는 앱 안 대화를 쓸 수 없습니다.',
  invalidRequest: '요청 형식이 올바르지 않습니다.',
  duplicate: '같은 요청 번호가 이미 진행 중입니다.',
  tooLargeRequest: '보낼 내용이 너무 큽니다.',
  tooLargeResponse: '받은 응답이 너무 커서 끊었습니다.',
  noProfile: '선택한 연결 프로필을 찾을 수 없습니다.',
  aborted: '요청을 취소했습니다.',
  timeout: '응답이 제한 시간 안에 오지 않았습니다.',
  redirect: '주소가 다른 곳으로 넘깁니다. 프로필의 주소를 확인해 주세요(다른 주소로는 따라가지 않습니다).',
  network: '제공자에 연결하지 못했습니다.',
  invalidModel: '모델 이름을 주소에 쓸 수 없습니다. 프로필의 모델 이름을 확인해 주세요(영문, 숫자, 마침표, 밑줄, 하이픈만).',
  vertexNoKey: 'Vertex AI는 서비스 계정 JSON 키가 있어야 합니다. 프로필에서 JSON 키를 등록해 주세요.',
  vertexNoModels: 'Vertex AI는 모델 목록을 받지 않습니다. 모델 이름을 직접 입력해 주세요.',
  vertexAuthFailed: (detail: string) => `구글 인증에 실패했습니다. 서비스 계정과 JSON 키가 유효한지 확인해 주세요(${detail}).`,
} as const;

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

/** 스트리밍 조각을 요청을 보낸 창에 넘기는 길(ipc 가 webContents.send 로 잇는다). */
export type AgentChatEmit = (chunk: AgentChatStreamChunk) => void;

export interface AgentChatTransportDeps {
  fetch: FetchLike;
  getProfile(id: string): { provider: AgentChatProviderKind; baseUrl: string; model?: string; location?: string } | null;
  /** 복호화한 키(없으면 undefined). 이 모듈 안에서만 쓴다. */
  getKey(id: string): string | undefined;
  log?: { warn: (...a: any[]) => void };
  now?: () => number;
}

/** Retry-After(초 또는 HTTP 날짜) → ms. 상한 5분, 해석 못 하면 undefined. */
export function parseRetryAfter(value: string | null | undefined, now: number = Date.now()): number | undefined {
  if (typeof value !== 'string') return undefined;
  const v = value.trim();
  if (!v) return undefined;
  let ms: number;
  if (/^\d+$/.test(v)) {
    ms = Number(v) * 1000;
  } else {
    const at = Date.parse(v);
    if (Number.isNaN(at)) return undefined;
    ms = Math.max(0, at - now);
  }
  if (!Number.isFinite(ms)) return undefined;
  return Math.min(ms, RETRY_AFTER_MAX_MS);
}

export function clampAgentChatTimeout(raw: unknown): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return AGENT_CHAT_TIMEOUT_MS;
  return Math.min(AGENT_CHAT_TIMEOUT_MAX_MS, Math.max(TIMEOUT_MIN_MS, Math.round(raw)));
}

function isRedirectError(e: any): boolean {
  const texts = [e?.message, e?.cause?.message, e?.cause?.code, e?.code];
  return texts.some((t) => typeof t === 'string' && /redirect/i.test(t));
}

interface InFlight {
  controller: AbortController;
  owner: number | null;
  cancelled: boolean;
}

/** 실제로 보낼 것(검증·키 고르기를 마친 뒤). */
interface SendPlan {
  requestId: string;
  owner: number | null;
  url: string;
  init: { method: 'GET' | 'POST'; headers: Record<string, string>; body?: string };
  timeoutMs: number;
  /** 오류 문구에서 가릴 키 */
  key: string;
  /** 있으면 2xx + text/event-stream 응답을 조각으로 넘긴다. */
  emit?: AgentChatEmit;
  /**
   * 보내기 직전에 인증을 마련한다(Vertex AI 의 출입증) — 시간 제한·취소의 범위 안에서 돈다.
   * 헤더와 가릴 값을 돌려주거나, 그대로 끝낼 응답을 돌려준다.
   */
  authorize?: (signal: AbortSignal) => Promise<{ headers: Record<string, string>; secret: string } | AgentChatResponse>;
  /** 응답 상태를 받았을 때(출입증 무효화용) */
  onStatus?: (status: number) => void;
}

function fail(reason: AgentChatRequestFailure, message: string): AgentChatResponse {
  return { ok: false, reason, message };
}

function isEventStream(res: Response): boolean {
  const type = res.headers?.get?.('content-type');
  return typeof type === 'string' && type.trim().toLowerCase().startsWith('text/event-stream');
}

/** 모델 목록 요청의 키 입력 — 없음·빈 글 = '', 틀리면 null(프로필 저장과 같은 규칙). */
function cleanModelsKey(raw: unknown): string | null {
  if (raw === undefined || raw === null) return '';
  if (typeof raw !== 'string') return null;
  const v = raw.trim();
  if (v.length > AGENT_CHAT_KEY_MAX) return null;
  if (/[\x00-\x1f\x7f]/.test(v)) return null;
  return v;
}

function validRequestId(v: unknown): v is string {
  return typeof v === 'string' && v.length > 0 && v.length <= REQUEST_ID_MAX;
}

export class AgentChatTransport {
  private readonly inflight = new Map<string, InFlight>();
  private readonly vertexAuth: VertexAuth;

  constructor(private readonly deps: AgentChatTransportDeps) {
    this.vertexAuth = new VertexAuth(deps.fetch, deps.now);
  }

  /** 진행 중 요청 수(테스트·점검용). */
  get pendingCount(): number {
    return this.inflight.size;
  }

  /** 취소 — 보낸 창(owner)이 같을 때만. 없으면 아무것도 하지 않는다. */
  cancel(requestId: unknown, owner: number | null = null): void {
    if (typeof requestId !== 'string') return;
    const entry = this.inflight.get(requestId);
    if (!entry || entry.owner !== owner) return;
    entry.cancelled = true;
    entry.controller.abort();
  }

  /** 창이 닫히면 그 창의 진행 중 요청을 모두 취소한다. */
  cancelOwner(owner: number): void {
    this.inflight.forEach((entry) => {
      if (entry.owner === owner) {
        entry.cancelled = true;
        entry.controller.abort();
      }
    });
  }

  /** 대화 요청. emit 은 stream: true 일 때만 쓴다. */
  async request(raw: unknown, owner: number | null = null, emit?: AgentChatEmit): Promise<AgentChatResponse> {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return fail('invalid-request', AGENT_CHAT_TEXT.invalidRequest);
    const req = raw as Record<string, unknown>;
    const { requestId, profileId, body } = req;
    if (!validRequestId(requestId)) return fail('invalid-request', AGENT_CHAT_TEXT.invalidRequest);
    if (typeof profileId !== 'string' || typeof body !== 'string') {
      return fail('invalid-request', AGENT_CHAT_TEXT.invalidRequest);
    }
    if (body.length > AGENT_CHAT_BODY_MAX) return fail('too-large', AGENT_CHAT_TEXT.tooLargeRequest);
    const profile = this.deps.getProfile(profileId);
    if (!profile) return fail('no-profile', AGENT_CHAT_TEXT.noProfile);

    const key = this.deps.getKey(profileId) ?? '';
    if (profile.provider === 'vertex') {
      return this.requestVertex({
        requestId,
        owner,
        body,
        keyJson: key,
        profile,
        timeoutMs: clampAgentChatTimeout(req.timeoutMs),
        emit: req.stream === true ? emit : undefined,
      });
    }
    const headers: Record<string, string> = {
      ...filterAgentChatHeaders(req.headers),
      'content-type': 'application/json',
    };
    const auth = agentChatAuthHeader(profile.provider, key);
    if (auth) headers[auth[0]] = auth[1];
    const streamEmit = req.stream === true ? emit : undefined;
    const url = agentChatEndpoint(profile.provider, profile.baseUrl, { model: profile.model, stream: !!streamEmit });
    if (url === null) return fail('invalid-request', AGENT_CHAT_TEXT.invalidModel);
    return this.send({
      requestId,
      owner,
      url,
      init: { method: 'POST', headers, body },
      timeoutMs: clampAgentChatTimeout(req.timeoutMs),
      key,
      emit: streamEmit,
    });
  }

  /**
   * Vertex AI 요청. 키(JSON)는 싣지 않는다 — 출입증을 받아 Bearer 로 싣는다. 렌더러가 준 헤더는 쓰지 않는다.
   * 출입증을 받지 못하면 구글이 준 상태 코드와 까닭을 제공자 오류 모양으로 돌려준다(렌더러의 형식 코드가 그대로 보인다).
   */
  private requestVertex(args: {
    requestId: string;
    owner: number | null;
    body: string;
    keyJson: string;
    profile: { model?: string; location?: string };
    timeoutMs: number;
    emit?: AgentChatEmit;
  }): Promise<AgentChatResponse> | AgentChatResponse {
    const { keyJson } = args;
    const creds = parseAgentChatVertexKey(keyJson);
    if (!creds) return fail('invalid-request', AGENT_CHAT_TEXT.vertexNoKey);
    const url = agentChatVertexEndpoint({
      projectId: creds.projectId,
      location: args.profile.location,
      model: args.profile.model,
      stream: !!args.emit,
    });
    if (url === null) return fail('invalid-request', AGENT_CHAT_TEXT.invalidModel);
    return this.send({
      requestId: args.requestId,
      owner: args.owner,
      url,
      init: { method: 'POST', headers: { 'content-type': 'application/json' }, body: args.body },
      timeoutMs: args.timeoutMs,
      key: '',
      emit: args.emit,
      authorize: async (signal) => {
        const got = await this.vertexAuth.token(keyJson, signal);
        if (!got.ok) {
          return {
            ok: true,
            status: got.status,
            body: JSON.stringify({
              error: { code: got.status, message: AGENT_CHAT_TEXT.vertexAuthFailed(got.message), status: 'UNAUTHENTICATED' },
            }),
          };
        }
        return { headers: { authorization: `Bearer ${got.token}` }, secret: got.token };
      },
      // 출입증이 거절되면 버린다(다음 요청에서 새로 받는다)
      onStatus: (status) => {
        if (status === 401) this.vertexAuth.invalidate(keyJson);
      },
    });
  }

  /** 모델 목록. 주소는 (종류, 주소)로 계산하고, 등록된 키는 그 프로필의 종류·주소가 같을 때만 싣는다. */
  async models(raw: unknown, owner: number | null = null): Promise<AgentChatResponse> {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return fail('invalid-request', AGENT_CHAT_TEXT.invalidRequest);
    const req = raw as Record<string, unknown>;
    const { requestId, provider, profileId } = req;
    if (!validRequestId(requestId)) return fail('invalid-request', AGENT_CHAT_TEXT.invalidRequest);
    if (!isAgentChatProviderKind(provider)) return fail('invalid-request', AGENT_CHAT_TEXT.invalidRequest);
    // Vertex AI 는 모델 목록을 받는 주소가 없다(키도 한 줄 글이 아니다) — 보내지 않는다
    if (provider === 'vertex') return fail('invalid-request', AGENT_CHAT_TEXT.vertexNoModels);
    const baseUrl = normalizeAgentChatBaseUrl(req.baseUrl);
    if (baseUrl === null) return fail('invalid-request', AGENT_CHAT_TEXT.invalidRequest);
    const given = cleanModelsKey(req.apiKey);
    if (given === null) return fail('invalid-request', AGENT_CHAT_TEXT.invalidRequest);
    if (profileId !== undefined && profileId !== null && typeof profileId !== 'string') {
      return fail('invalid-request', AGENT_CHAT_TEXT.invalidRequest);
    }

    let key = given;
    if (!key && typeof profileId === 'string' && profileId) {
      const profile = this.deps.getProfile(profileId);
      // 키는 종류·주소와 한 묶음 — 같은 곳으로 갈 때만 등록된 키를 싣는다.
      if (profile && profile.provider === provider && profile.baseUrl === baseUrl) {
        key = this.deps.getKey(profileId) ?? '';
      }
    }
    const headers: Record<string, string> = {};
    if (provider === 'anthropic') headers['anthropic-version'] = AGENT_CHAT_ANTHROPIC_VERSION;
    const auth = agentChatAuthHeader(provider, key);
    if (auth) headers[auth[0]] = auth[1];
    return this.send({
      requestId,
      owner,
      url: agentChatModelsEndpoint(provider, baseUrl),
      init: { method: 'GET', headers },
      timeoutMs: AGENT_CHAT_MODELS_TIMEOUT_MS,
      key,
    });
  }

  /** 공용 송신 — 진행 중 표·시간 제한·리다이렉트 판정·상한 읽기·스트리밍. */
  private async send(plan: SendPlan): Promise<AgentChatResponse> {
    const { requestId, owner } = plan;
    let key = plan.key;
    if (this.inflight.has(requestId)) return fail('invalid-request', AGENT_CHAT_TEXT.duplicate);
    const entry: InFlight = { controller: new AbortController(), owner, cancelled: false };
    this.inflight.set(requestId, entry);
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      entry.controller.abort();
    }, plan.timeoutMs);

    const failFromError = (e: any): AgentChatResponse => {
      if (entry.cancelled) return fail('aborted', AGENT_CHAT_TEXT.aborted);
      if (timedOut) return fail('timeout', AGENT_CHAT_TEXT.timeout);
      if (isRedirectError(e)) return fail('network', AGENT_CHAT_TEXT.redirect);
      const detail = typeof e?.message === 'string' && e.message ? ` (${e.message})` : '';
      return fail('network', redactAgentChatMessage(`${AGENT_CHAT_TEXT.network}${detail}`, key));
    };

    try {
      let init = plan.init;
      if (plan.authorize) {
        try {
          const auth = await plan.authorize(entry.controller.signal);
          if ('ok' in auth) return this.logged(auth);
          key = auth.secret;
          init = { ...init, headers: { ...init.headers, ...auth.headers } };
        } catch (e) {
          return this.logged(failFromError(e));
        }
      }
      let res: Response;
      try {
        res = await this.deps.fetch(plan.url, {
          ...init,
          redirect: 'error',
          signal: entry.controller.signal,
        });
      } catch (e) {
        return this.logged(failFromError(e));
      }
      plan.onStatus?.(res.status);
      if ((res.status >= 300 && res.status < 400) || res.type === 'opaqueredirect') {
        try {
          await res.body?.cancel();
        } catch {
          /* 무시 */
        }
        return this.logged(fail('network', AGENT_CHAT_TEXT.redirect));
      }
      const retryAfterMs = parseRetryAfter(res.headers?.get?.('retry-after'), (this.deps.now ?? Date.now)());
      const extra = retryAfterMs !== undefined ? { retryAfterMs } : {};
      const emit = plan.emit;
      if (emit && res.status >= 200 && res.status < 300 && isEventStream(res)) {
        try {
          const done = await this.readLimited(res, entry.controller, (text) => {
            // 창 쪽 오류가 전송을 깨지 않게
            try {
              emit({ requestId, text });
            } catch {
              /* 무시 */
            }
          });
          if (done === null) return this.logged(fail('too-large', AGENT_CHAT_TEXT.tooLargeResponse));
        } catch (e) {
          return this.logged(failFromError(e));
        }
        return { ok: true, status: res.status, body: '', streamed: true, ...extra };
      }
      let text: string;
      try {
        const read = await this.readLimited(res, entry.controller);
        if (read === null) return this.logged(fail('too-large', AGENT_CHAT_TEXT.tooLargeResponse));
        text = read;
      } catch (e) {
        return this.logged(failFromError(e));
      }
      if (res.status < 200 || res.status >= 300) this.deps.log?.warn(`[agentChat] 응답 상태 ${res.status}`);
      return { ok: true, status: res.status, body: text, ...extra };
    } finally {
      clearTimeout(timer);
      if (this.inflight.get(requestId) === entry) this.inflight.delete(requestId);
    }
  }

  private logged(res: AgentChatResponse): AgentChatResponse {
    if (!res.ok) this.deps.log?.warn(`[agentChat] 요청 실패: ${res.reason}`);
    return res;
  }

  /**
   * 상한(누적 바이트)까지 읽는다. 넘으면 끊고 null.
   * onText 가 있으면 조각마다 UTF-8 로 풀어(글자가 조각 경계에서 깨지지 않게) 넘기고 '' 를 돌려준다.
   */
  private async readLimited(
    res: Response,
    controller: AbortController,
    onText?: (text: string) => void,
  ): Promise<string | null> {
    const stream = res.body;
    if (!stream) return '';
    const reader = stream.getReader();
    const decoder = new TextDecoder('utf-8');
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      for (;;) {
        const r = await reader.read();
        if (r.done) break;
        const chunk = r.value;
        if (!chunk || chunk.byteLength === 0) continue;
        total += chunk.byteLength;
        if (total > AGENT_CHAT_RESPONSE_MAX) {
          try {
            await reader.cancel();
          } catch {
            /* 무시 */
          }
          controller.abort();
          return null;
        }
        if (onText) {
          const text = decoder.decode(chunk, { stream: true });
          if (text) onText(text);
        } else {
          chunks.push(chunk);
        }
      }
    } finally {
      try {
        reader.releaseLock();
      } catch {
        /* 이미 해제됨 */
      }
    }
    if (onText) {
      const tail = decoder.decode();
      if (tail) onText(tail);
      return '';
    }
    const all = new Uint8Array(total);
    let offset = 0;
    for (const c of chunks) {
      all.set(c, offset);
      offset += c.byteLength;
    }
    return decoder.decode(all);
  }
}
