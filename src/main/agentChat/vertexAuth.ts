// AI 에이전트 앱 안 대화 — Vertex AI 출입증(access token) 받기. shared/agentChatVertex.ts 의 원칙을 따른다.
//
// - 서비스 계정 키(금고의 글)로 쪽지(JWT, RS256)에 서명해 정해진 주소(AGENT_CHAT_VERTEX_TOKEN_URL)로 보내고,
//   받은 출입증을 만료 1분 전까지 메모리에만 둔다(디스크에 쓰지 않는다). 갱신 토큰은 없다 — 만료되면 다시 서명한다.
// - 리다이렉트를 따라가지 않는다(서명이 다른 호스트로 넘어가지 않게).
// - 개인 키·서명·출입증은 이 모듈과 전송 모듈 밖으로 나가지 않는다. 실패 글에는 구글이 준 오류 이름과 설명만 싣는다.

import { createHash, createSign } from 'crypto';
import {
  AGENT_CHAT_VERTEX_SCOPE,
  AGENT_CHAT_VERTEX_TOKEN_URL,
  parseAgentChatVertexKey,
} from '../../shared/agentChatVertex';
import { redactAgentChatMessage } from '../../shared/agentChat';

type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export type VertexTokenResult =
  | { ok: true; token: string }
  /** status = 구글이 준 HTTP 상태(키를 읽지 못했으면 400) */
  | { ok: false; status: number; message: string };

export const VERTEX_AUTH_TEXT = {
  badKey: '등록한 JSON 키를 읽지 못했습니다. 프로필에서 키를 다시 등록해 주세요.',
  badSign: 'JSON 키의 개인 키로 서명하지 못했습니다. 키 파일이 온전한지 확인해 주세요.',
  badResponse: '구글 인증 서버의 응답을 해석하지 못했습니다.',
} as const;

const ASSERTION_LIFETIME_S = 3600;
/** 만료 이만큼 전부터는 새로 받는다 */
const EXPIRY_MARGIN_MS = 60_000;
const RESPONSE_MAX = 64 * 1024;

function base64url(input: Buffer | string): string {
  return (typeof input === 'string' ? Buffer.from(input) : input).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export class VertexAuth {
  private readonly cache = new Map<string, { token: string; expiresAt: number }>();

  constructor(
    private readonly fetchFn: FetchLike,
    private readonly now: () => number = Date.now,
  ) {}

  private static cacheKey(keyJson: string): string {
    return createHash('sha256').update(keyJson).digest('hex');
  }

  /** 그 키의 출입증을 버린다(제공자가 401 을 줬을 때 — 다음 요청에서 새로 받는다). */
  invalidate(keyJson: string): void {
    this.cache.delete(VertexAuth.cacheKey(keyJson));
  }

  /** 출입증. 네트워크 오류·취소는 던진다(전송 모듈이 판정한다). */
  async token(keyJson: string, signal?: AbortSignal): Promise<VertexTokenResult> {
    const key = parseAgentChatVertexKey(keyJson);
    if (!key) return { ok: false, status: 400, message: VERTEX_AUTH_TEXT.badKey };
    const id = VertexAuth.cacheKey(keyJson);
    const cached = this.cache.get(id);
    if (cached && this.now() < cached.expiresAt - EXPIRY_MARGIN_MS) return { ok: true, token: cached.token };

    const issuedAt = Math.floor(this.now() / 1000);
    const header = { alg: 'RS256', typ: 'JWT', ...(key.privateKeyId ? { kid: key.privateKeyId } : {}) };
    const claims = {
      iss: key.clientEmail,
      scope: AGENT_CHAT_VERTEX_SCOPE,
      aud: AGENT_CHAT_VERTEX_TOKEN_URL,
      iat: issuedAt,
      exp: issuedAt + ASSERTION_LIFETIME_S,
    };
    const unsigned = `${base64url(JSON.stringify(header))}.${base64url(JSON.stringify(claims))}`;
    let assertion: string;
    try {
      assertion = `${unsigned}.${base64url(createSign('RSA-SHA256').update(unsigned).sign(key.privateKey))}`;
    } catch {
      return { ok: false, status: 400, message: VERTEX_AUTH_TEXT.badSign };
    }

    const res = await this.fetchFn(AGENT_CHAT_VERTEX_TOKEN_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion,
      }).toString(),
      redirect: 'error',
      signal,
    });
    const text = (await res.text()).slice(0, RESPONSE_MAX);
    let json: any = null;
    try {
      json = JSON.parse(text);
    } catch {
      /* 아래에서 처리 */
    }
    if (res.status < 200 || res.status >= 300) {
      const name = typeof json?.error === 'string' ? json.error : '';
      const detail = typeof json?.error_description === 'string' ? json.error_description : '';
      const message = [name, detail].filter(Boolean).join(': ') || `HTTP ${res.status}`;
      return { ok: false, status: res.status, message: redactAgentChatMessage(message, assertion).slice(0, 300) };
    }
    const token = json?.access_token;
    if (typeof token !== 'string' || !token) return { ok: false, status: 502, message: VERTEX_AUTH_TEXT.badResponse };
    const lifetime = typeof json.expires_in === 'number' && json.expires_in > 0 ? json.expires_in : ASSERTION_LIFETIME_S;
    this.cache.set(id, { token, expiresAt: this.now() + lifetime * 1000 });
    return { ok: true, token };
  }
}
