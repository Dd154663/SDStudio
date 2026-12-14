// NovelAI 엔드포인트 단일 출처 + 개발자용 API 주소 전환(2026-11-01, 부스트 모드 디버그 — 플랜 §11)
//
// 평소에는 아래 두 상수(실제 NovelAI 주소)를 그대로 쓴다. 개발자가 PC 에서 환경 변수
// `SDSTUDIO_NAI_API_BASE`(예 `http://127.0.0.1:18080`)를 주고 앱을 실행하면 main 이 부팅 때 그 값을
// 읽어 IPC(`DEV_NAI_API_BASE_CHANNEL`)로 렌더러에 1회 넘기고, nai.ts 의 api/image 주소가 모두 그 주소로
// 바뀐다(로컬 가짜 서버 `dev/mock-nai/server.cjs` 용). UI·config 키는 없다. Android 는 범위 밖(종전 그대로).
//
// 안전: 토큰이 엉뚱한 곳으로 가지 않도록 **이 PC 안(루프백) 주소만** 받는다 — localhost·127.x.x.x·[::1].
// 그 밖의 값·형식 오류는 무시하고 실제 주소를 쓴다(main 이 경고 로그).
// 순수 함수만 둔다(jest naiEndpoints.test.ts).

/** 실제 NovelAI 계정·로그인 API(잔존 경로 전용 — SPEC §7). */
export const NAI_API_ENDPOINT = 'https://api.novelai.net';
/** 실제 NovelAI 이미지·사용자 정보 API(모든 신규 호출 — SPEC §7). */
export const NAI_IMAGE_ENDPOINT = 'https://image.novelai.net';

/** 개발자용 주소 전환 환경 변수 이름(PC main 프로세스가 읽는다). */
export const DEV_NAI_API_BASE_ENV = 'SDSTUDIO_NAI_API_BASE';
/** main → 렌더러 전달 IPC 채널(preload Channels 에 등록). 응답 = 정규화된 주소 또는 null. */
export const DEV_NAI_API_BASE_CHANNEL = 'get-dev-nai-api-base';
/** 전환 중일 때 콘솔 경고 문구(main·렌더러 각 1회). */
export const DEV_NAI_API_BASE_WARNING = '개발용 가짜 서버로 연결 중';

export interface NaiEndpoints {
  /** nai.ts `apiEndpoint`(api.novelai.net 자리) */
  api: string;
  /** nai.ts `apiEndpoint2`(image.novelai.net 자리) */
  image: string;
  /** 개발자용 주소로 바뀌었는가 */
  overridden: boolean;
  /** 사용자가 고급 설정에서 바꾼 주소(중계 서버)인가. 이때는 계정 정보(검증, 잔량, 할당량)를 알 수 없다. */
  custom?: boolean;
}

// ─── 사용자 지정 API 주소(고급, 안전하지 않음. 2026-12-14 사용자 결정) ───
// 환경설정 → 로그인 → 「고급(안전하지 않음)」에서 넣는 주소. config 의 `naiCustomApiBase` 한 칸이 전부다.
// 켜져 있으면 nai.ts 의 생성 계열 요청(generate-image, upscale, augment-image, encode-vibe)이 모두 이 주소로 간다.
// 계정 조회(`/user/data`)와 이메일 로그인은 **보내지 않는다**: 중계 서버는 보통 생성만 넘겨주고, 비밀번호에서
// 만든 키를 제3자에게 보낼 이유가 없다. 그래서 토큰 검증은 건너뛰고(알 수 없음), 잔량과 할당량도 알 수 없음이다.
// 설정 내보내기에는 싣지 않는다(configSync 제외 목록): 받은 설정 파일이 토큰이 가는 곳을 바꾸면 안 된다.
// 개발자용 환경 변수 전환이 켜져 있으면 그쪽이 우선한다(가짜 서버 시험이 설정값에 흔들리지 않게).

/** config 키 이름(main/config.ts 의 Config 와 1:1). */
export const NAI_CUSTOM_API_BASE_KEY = 'naiCustomApiBase';
const NAI_CUSTOM_API_BASE_MAX = 300;

/**
 * 사용자 지정 주소를 검사해 `프로토콜://호스트[:포트][/경로]` 형태(끝 `/` 없음)로 돌려준다.
 * https 만 받는다(이 PC 안 주소는 http 도 됨). 계정 정보가 든 주소, 쿼리, 해시가 있으면 undefined.
 */
export function normalizeCustomNaiApiBase(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const text = raw.trim();
  if (!text || text.length > NAI_CUSTOM_API_BASE_MAX) return undefined;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return undefined;
  }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && isLoopbackHost(url.hostname))) {
    return undefined;
  }
  if (!url.hostname || url.username || url.password || url.search || url.hash) return undefined;
  const path = url.pathname.replace(/\/+$/, '');
  return `${url.protocol}//${url.host}${path}`;
}

/** config 에서 사용자 지정 주소를 읽는다. 없거나 형식이 틀리면 undefined(= 공식 주소). */
export function customNaiApiBaseOf(config: unknown): string | undefined {
  if (!config || typeof config !== 'object') return undefined;
  return normalizeCustomNaiApiBase((config as Record<string, unknown>)[NAI_CUSTOM_API_BASE_KEY]);
}

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

function isLoopbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (LOOPBACK_HOSTS.has(host)) return true;
  return /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host);
}

/**
 * 환경 변수 값을 검사해 `프로토콜://호스트[:포트]` 형태(끝 `/`·경로 없음)로 돌려준다.
 * 비었거나·URL 이 아니거나·http(s) 가 아니거나·루프백이 아니거나·경로/쿼리가 있으면 undefined(= 전환 안 함).
 */
export function normalizeDevNaiApiBase(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const text = raw.trim();
  if (!text) return undefined;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return undefined;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined;
  if (url.username || url.password) return undefined;
  if (!isLoopbackHost(url.hostname)) return undefined;
  if ((url.pathname && url.pathname !== '/') || url.search || url.hash) return undefined;
  return `${url.protocol}//${url.host}`;
}

/**
 * nai.ts 가 쓸 주소 두 개. base 가 없거나 무효면 실제 NovelAI 상수 그대로(`overridden:false`).
 * 유효하면 api·image 모두 그 주소(가짜 서버 하나가 두 역할을 한다).
 * base 가 없고 customBase(사용자 지정 주소)가 유효하면 api·image 모두 그 주소(`custom:true`).
 */
export function resolveNaiEndpoints(base?: string | null, customBase?: string | null): NaiEndpoints {
  const normalized = normalizeDevNaiApiBase(base);
  if (normalized) return { api: normalized, image: normalized, overridden: true };
  const custom = normalizeCustomNaiApiBase(customBase);
  if (custom) return { api: custom, image: custom, overridden: false, custom: true };
  return { api: NAI_API_ENDPOINT, image: NAI_IMAGE_ENDPOINT, overridden: false };
}
