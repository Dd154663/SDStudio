// AI 에이전트 — 앱 안 대화의 Vertex AI(Google Cloud) 형식: 서비스 계정 JSON 키, 위치, 주소.
//
// 다른 형식과 다른 점:
// - 키가 한 줄 글자가 아니라 JSON 파일(서비스 계정 키)이다. 요청마다 그대로 싣지 않고, 다리(main)가 개인 키로
//   서명한 쪽지를 구글에 보내 1시간짜리 출입증(access token)을 받아 Bearer 로 싣는다(main/agentChat/vertexAuth.ts).
// - 주소에 프로젝트 ID(키 안의 값)·위치(프로필의 값)·모델이 들어간다. 호스트는 늘 구글 것으로 다리가 계산한다.
// 지킬 것(바꾸지 않는다):
// - 출입증을 받는 주소는 아래 상수 하나다. 키 파일 안의 `token_uri` 는 읽지 않는다(조작된 파일이 서명을 다른 곳으로 보내게 한다).
// - 개인 키와 출입증은 main 안에서만 쓴다. 렌더러로 돌아가는 것은 「등록됨 / 없음」과 프로젝트 ID 뿐이다.
// 순수 값·함수만 둔다(main·렌더러 공용).

import { AGENT_CHAT_DEFAULT_BASE_URL, agentChatModelPathName } from './agentChat';

/** 프로필에 적히는 주소(고정 — 실제 호스트는 위치로 계산한다) */
export const AGENT_CHAT_VERTEX_BASE_URL = AGENT_CHAT_DEFAULT_BASE_URL.vertex;
/** 출입증을 받는 주소(고정) */
export const AGENT_CHAT_VERTEX_TOKEN_URL = 'https://oauth2.googleapis.com/token';
export const AGENT_CHAT_VERTEX_SCOPE = 'https://www.googleapis.com/auth/cloud-platform';
export const AGENT_CHAT_VERTEX_DEFAULT_LOCATION = 'global';
/** 위치 고르기 목록(직접 입력도 받는다). 2026-12 문서 기준. */
export const AGENT_CHAT_VERTEX_LOCATIONS: readonly string[] = [
  'global',
  'us',
  'eu',
  'us-central1',
  'europe-west4',
  'asia-northeast1',
  'asia-northeast3',
  'asia-southeast1',
];
/** 붙여 넣거나 고른 JSON 키 글의 길이 상한(보통 2.4KB 안팎) */
export const AGENT_CHAT_VERTEX_KEY_MAX = 16 * 1024;

/** 위치 — 빈 값은 기본값, 소문자·숫자·붙임표만(호스트 이름과 경로에 들어간다). 맞지 않으면 null. */
export function normalizeAgentChatVertexLocation(raw: unknown): string | null {
  if (raw === undefined || raw === null) return AGENT_CHAT_VERTEX_DEFAULT_LOCATION;
  if (typeof raw !== 'string') return null;
  const v = raw.trim().toLowerCase();
  if (!v) return AGENT_CHAT_VERTEX_DEFAULT_LOCATION;
  return /^[a-z][a-z0-9-]{0,39}$/.test(v) && !v.endsWith('-') ? v : null;
}

/** 위치 → 호스트. global 은 공용, us·eu 는 다지역, 그 밖은 지역 호스트. */
function vertexHost(location: string): string {
  if (location === 'global') return 'aiplatform.googleapis.com';
  if (location === 'us' || location === 'eu') return `aiplatform.${location}.rep.googleapis.com`;
  return `${location}-aiplatform.googleapis.com`;
}

/** 서비스 계정 키에서 쓰는 칸만(나머지는 버린다) */
export interface AgentChatVertexKey {
  projectId: string;
  clientEmail: string;
  privateKey: string;
  /** 없을 수 있다('') */
  privateKeyId: string;
}

function isProjectId(v: unknown): v is string {
  // 주소 경로에 들어간다 — `/`·`?`·`#`·`%`·`..` 로 다른 경로를 가리키지 못하게
  return typeof v === 'string' && /^[a-z0-9][a-z0-9.:-]{2,61}[a-z0-9]$/.test(v) && !v.includes('..');
}

/**
 * 서비스 계정 JSON 키 글 → 쓰는 칸. 서비스 계정 키가 아니면(다른 종류의 인증 파일·칸 빠짐·모양 틀림) null.
 * `token_uri`·`universe_domain` 등 나머지 칸은 읽지 않는다.
 */
export function parseAgentChatVertexKey(text: unknown): AgentChatVertexKey | null {
  if (typeof text !== 'string' || !text.trim() || text.length > AGENT_CHAT_VERTEX_KEY_MAX) return null;
  let json: any;
  try {
    json = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    return null;
  }
  if (!json || typeof json !== 'object' || Array.isArray(json)) return null;
  if (json.type !== 'service_account') return null;
  const { project_id: projectId, client_email: clientEmail, private_key: privateKey } = json;
  if (!isProjectId(projectId)) return null;
  if (typeof clientEmail !== 'string' || !/^[^\s@"<>]{1,200}@[a-z0-9.-]{1,200}$/.test(clientEmail)) return null;
  if (
    typeof privateKey !== 'string' ||
    privateKey.length > 8192 ||
    !/-----BEGIN (RSA )?PRIVATE KEY-----[\s\S]+-----END (RSA )?PRIVATE KEY-----/.test(privateKey)
  ) {
    return null;
  }
  const rawId = json.private_key_id;
  const privateKeyId = typeof rawId === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(rawId) ? rawId : '';
  return { projectId, clientEmail, privateKey, privateKeyId };
}

/** 금고에 넣을 글 — 쓰는 칸만 담은 한 줄 JSON(parseAgentChatVertexKey 로 다시 읽는다). */
export function encodeAgentChatVertexKey(key: AgentChatVertexKey): string {
  return JSON.stringify({
    type: 'service_account',
    project_id: key.projectId,
    private_key_id: key.privateKeyId,
    private_key: key.privateKey,
    client_email: key.clientEmail,
  });
}

/** 대화를 보낼 주소. 프로젝트 ID·위치·모델 가운데 하나라도 주소에 쓸 수 없으면 null. */
export function agentChatVertexEndpoint(target: {
  projectId: unknown;
  location: unknown;
  model: unknown;
  stream?: boolean;
}): string | null {
  const location = normalizeAgentChatVertexLocation(target.location);
  const model = agentChatModelPathName(target.model);
  if (!isProjectId(target.projectId) || !location || !model) return null;
  const method = target.stream ? 'streamGenerateContent?alt=sse' : 'generateContent';
  return `https://${vertexHost(location)}/v1/projects/${target.projectId}/locations/${location}/publishers/google/models/${model}:${method}`;
}
