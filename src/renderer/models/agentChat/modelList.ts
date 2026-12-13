// 앱 안 대화 — 모델 목록 응답 해석(전송 다리의 agentChatModels 가 준 본문 그대로).
// 받는 모양: anthropic { data: [{ id, display_name, created_at }] } · OpenAI { data: [{ id, created }] } ·
// OpenRouter { data: [{ id, name, created, pricing: { prompt, completion } }] } · 최상위 배열 ·
// Gemini { models: [{ name: 'models/…', displayName, supportedGenerationMethods }] }.

import type { AgentChatProviderKind } from '../../../shared/agentChat';
import { redactAgentChatMessage } from '../../../shared/agentChat';
import { extractErrorText } from './providers';

export interface AgentChatModelEntry {
  id: string;
  label?: string;
  /** 만든 때(ms) */
  created?: number;
  /** $ / 100만 토큰(목록이 가격을 줄 때만). 캐시 값은 목록에 있을 때만. */
  price?: { input: number; output: number; cacheRead?: number; cacheWrite?: number };
  /** 도구 호출을 받는가 — 목록이 알려 줄 때만(OpenRouter 의 supported_parameters). false = 받지 않는다 */
  tools?: boolean;
}
/** 같은 것(화면 쪽에서 쓰는 이름) */
export type AgentChatModelItem = AgentChatModelEntry;

export type AgentChatModelListResult =
  | { ok: true; models: AgentChatModelEntry[] }
  | { ok: false; message: string };

/** 대화에 못 쓰는 것으로 보이는 모델 — 빼지 않고 목록 뒤로 보낸다(사용자가 골라도 된다). */
const NON_CHAT = /embed|whisper|tts|dall-e|moderation|image/i;

export function isLikelyNonChatModel(id: string): boolean {
  return NON_CHAT.test(id);
}

function createdMs(item: any): number | undefined {
  if (typeof item.created === 'number' && Number.isFinite(item.created) && item.created > 0) {
    // 초 단위가 보통 — 아주 큰 값은 이미 ms 로 본다
    return item.created > 1e12 ? item.created : item.created * 1000;
  }
  for (const v of [item.created_at, item.created]) {
    if (typeof v === 'string' && v) {
      const t = Date.parse(v);
      if (Number.isFinite(t)) return t;
    }
  }
  return undefined;
}

/** 토큰당 달러(글·숫자) → 100만 토큰당. 음수(가변 가격 표시)·숫자 아님은 없음. */
function perMillion(v: unknown): number | undefined {
  const n = typeof v === 'string' && v.trim() ? Number(v) : typeof v === 'number' ? v : NaN;
  if (!Number.isFinite(n) || n < 0) return undefined;
  return Math.round(n * 1_000_000 * 1e6) / 1e6;
}

function entryOf(item: unknown): AgentChatModelEntry | null {
  if (typeof item === 'string') return item.trim() ? { id: item.trim() } : null;
  if (!item || typeof item !== 'object') return null;
  const it = item as any;
  // Gemini 는 id 없이 name 이 `models/…` 다 — 앞을 떼어 id 로 쓴다. 대화(generateContent)를 못 하는 모델은 뺀다.
  const geminiName = typeof it.id !== 'string' && typeof it.name === 'string' && it.name.startsWith('models/');
  if (geminiName && Array.isArray(it.supportedGenerationMethods) && !it.supportedGenerationMethods.includes('generateContent')) {
    return null;
  }
  const id = typeof it.id === 'string' ? it.id.trim() : geminiName ? it.name.slice('models/'.length).trim() : '';
  if (!id) return null;
  const labelRaw =
    typeof it.display_name === 'string'
      ? it.display_name
      : typeof it.displayName === 'string'
        ? it.displayName
        : typeof it.name === 'string' && !geminiName
          ? it.name
          : '';
  const label = labelRaw.trim() && labelRaw.trim() !== id ? labelRaw.trim() : undefined;
  const created = createdMs(it);
  const input = perMillion(it.pricing?.prompt);
  const output = perMillion(it.pricing?.completion);
  const cacheRead = perMillion(it.pricing?.input_cache_read);
  const cacheWrite = perMillion(it.pricing?.input_cache_write);
  const tools = Array.isArray(it.supported_parameters) ? it.supported_parameters.includes('tools') : undefined;
  return {
    id,
    ...(label ? { label } : {}),
    ...(created !== undefined ? { created } : {}),
    ...(input !== undefined && output !== undefined
      ? {
          price: {
            input,
            output,
            ...(cacheRead !== undefined ? { cacheRead } : {}),
            ...(cacheWrite !== undefined ? { cacheWrite } : {}),
          },
        }
      : {}),
    ...(tools !== undefined ? { tools } : {}),
  };
}

/**
 * 최신 위주 정렬 — 대화용이 앞, 못 쓰는 것으로 보이는 것이 뒤. 각 묶음 안에서는 만든 때가 있는 것을
 * 내림차순으로 먼저, 없는 것은 받은 순서 그대로 그 뒤.
 */
function sortModels(models: AgentChatModelEntry[]): AgentChatModelEntry[] {
  const indexed = models.map((m, i) => ({ m, i }));
  indexed.sort((a, b) => {
    const na = isLikelyNonChatModel(a.m.id) ? 1 : 0;
    const nb = isLikelyNonChatModel(b.m.id) ? 1 : 0;
    if (na !== nb) return na - nb;
    const ca = a.m.created;
    const cb = b.m.created;
    if (ca !== undefined && cb !== undefined && ca !== cb) return cb - ca;
    if (ca !== undefined && cb === undefined) return -1;
    if (ca === undefined && cb !== undefined) return 1;
    return a.i - b.i;
  });
  return indexed.map((x) => x.m);
}

export function parseAgentChatModelList(
  _provider: AgentChatProviderKind,
  status: number,
  bodyText: string,
): AgentChatModelListResult {
  if (status < 200 || status >= 300) {
    const detail = extractErrorText(bodyText || '') || `HTTP ${status}`;
    return { ok: false, message: redactAgentChatMessage(`API 오류(${status}): ${detail}`) };
  }
  let json: any;
  try {
    json = JSON.parse(bodyText);
  } catch {
    return { ok: false, message: '모델 목록을 해석하지 못했습니다(JSON 아님).' };
  }
  const list: unknown[] | null = Array.isArray(json)
    ? json
    : json && typeof json === 'object' && Array.isArray(json.data)
      ? json.data
      : json && typeof json === 'object' && Array.isArray(json.models)
        ? json.models
        : null;
  if (!list) return { ok: false, message: '모델 목록의 모양을 알 수 없습니다.' };
  const seen = new Set<string>();
  const models: AgentChatModelEntry[] = [];
  for (const item of list) {
    const e = entryOf(item);
    if (!e || seen.has(e.id)) continue;
    seen.add(e.id);
    models.push(e);
  }
  return { ok: true, models: sortModels(models) };
}
