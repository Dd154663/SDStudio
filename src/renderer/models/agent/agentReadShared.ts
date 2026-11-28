// AI 에이전트 — 읽기 도구 공용 조각(결과 만들기·크기 세기·이미지/이진 값 빼기·Map 꼴 판정). 순수 TypeScript.
//
// agentReadTools.ts(A0 의 넷)·agentPromptTools.ts(A2 파트 2 의 셋)·agentRevision.ts(개정 번호)가 함께 쓴다.
// 예전에는 agentReadTools.ts 안에 있었다 — 바깥 이름(sanitizeForAgent·utf8ByteLength)은 그 파일이 다시 내보낸다.

import { ActionInputError } from './agentActions';
import { toolError } from './agentEndpoint';
import type { AgentToolResult } from './agentEndpoint';
import { AGENT_RESULT_MAX_BYTES } from './agentToolDefs';

export const NO_PROJECT =
  '열린 프로젝트가 없습니다. SDStudio 창에서 프로젝트를 먼저 열어 달라고 사용자에게 알려 주세요. (No project is open in the SDStudio window.)';

export function sceneTypeOf(obj: Record<string, unknown>): 'scene' | 'inpaint' {
  const v = obj.type;
  if (v === undefined) return 'scene';
  if (v !== 'scene' && v !== 'inpaint') throw new ActionInputError("type 은 'scene' 또는 'inpaint' 여야 합니다.");
  return v;
}

/** UTF-8 바이트 수(jsdom 에 TextEncoder 가 없을 수 있어 직접 센다). */
export function utf8ByteLength(text: string): number {
  let n = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff) {
      n += 4;
      i++;
    } else n += 3;
  }
  return n;
}

export function okResult(data: Record<string, unknown>): { result: AgentToolResult; bytes: number } {
  const text = JSON.stringify(data);
  return {
    result: { content: [{ type: 'text', text }], structuredContent: data },
    bytes: utf8ByteLength(text),
  };
}

/** 쪽 결과가 상한을 넘었을 때 — 자르지 않고 limit 을 줄여 같은 offset 부터 다시 부르라는 오류(scene_list 와 같은 문구). */
export function pageTooLarge(bytes: number, limit: number, offset: number): AgentToolResult {
  const suggested = Math.max(1, Math.floor((limit * AGENT_RESULT_MAX_BYTES) / bytes) - 1);
  return toolError(
    `결과가 약 ${Math.ceil(bytes / 1000)}KB 로 상한(${AGENT_RESULT_MAX_BYTES / 1000}KB)을 넘어 보내지 않았습니다. limit 을 ${suggested} 이하로 줄여 같은 offset(${offset})부터 다시 부르세요. (Result too large — call again with a smaller limit.)`,
  );
}

/** 이미지 값(경로·base64)이 드는 칸 — 내용 대신 있음 여부만. */
export const IMAGE_VALUE_KEYS: ReadonlySet<string> = new Set(['image', 'mask', 'sourceImage', 'mirrorImage']);
/** 참조 이미지 목록 칸 — 내용 대신 개수만. */
export const REFERENCE_LIST_KEYS: ReadonlySet<string> = new Set(['vibes', 'characterReferences']);
const MAX_PLAIN_STRING = 20_000;
const MAX_DEPTH = 8;

export function looksLikeBinary(text: string): boolean {
  if (text.startsWith('data:')) return true;
  return text.length > 2_000 && /^[A-Za-z0-9+/=\r\n]+$/.test(text);
}

export interface MapLike {
  entries(): Iterable<[unknown, unknown]>;
}
export interface SetLike {
  values(): Iterable<unknown>;
}
/** 진짜 Map 뿐 아니라 MobX 의 ObservableMap 도(instanceof Map 이 아님) — 모양으로 판정(mobx 를 들이지 않는다). */
export function isMapLike(value: object): value is MapLike {
  if (value instanceof Map) return true;
  const v = value as any;
  return (
    typeof v.entries === 'function' &&
    typeof v.get === 'function' &&
    typeof v.has === 'function' &&
    typeof v.forEach === 'function' &&
    typeof v.size === 'number'
  );
}
export function isSetLike(value: object): value is SetLike {
  if (value instanceof Set) return true;
  const v = value as any;
  return (
    typeof v.values === 'function' &&
    typeof v.has === 'function' &&
    typeof v.forEach === 'function' &&
    typeof v.size === 'number' &&
    typeof v.get !== 'function'
  );
}

/** 큰 이진 값·이미지 경로·참조 이미지 목록을 빼고 개수·있음 여부만 남긴다. 원본은 건드리지 않는다(새 값을 만든다). */
export function sanitizeForAgent(value: unknown, key = '', depth = 0): unknown {
  if (IMAGE_VALUE_KEYS.has(key)) {
    return { omitted: 'image', present: typeof value === 'string' ? value.length > 0 : value != null };
  }
  if (REFERENCE_LIST_KEYS.has(key) && Array.isArray(value)) {
    return { omitted: 'references', count: value.length };
  }
  if (typeof value === 'string') {
    if (looksLikeBinary(value) || value.length > MAX_PLAIN_STRING) {
      return { omitted: 'large', length: value.length };
    }
    return value;
  }
  if (value === null || typeof value !== 'object') {
    return typeof value === 'function' ? undefined : value;
  }
  if (depth >= MAX_DEPTH) return { omitted: 'nested' };
  if (Array.isArray(value)) return value.map((v) => sanitizeForAgent(v, '', depth + 1));
  // Map 꼴 — 진짜 Map 뿐 아니라 MobX 의 ObservableMap 도(instanceof Map 이 아니라서 그대로 두면 observers_·hasMap_ 같은
  // 내부 관리 칸이 펼쳐져 나온다 — 2026-11-27 실기 제보). 모양으로 판정해 항목만 꺼낸다(mobx 를 들이지 않는다).
  if (isMapLike(value)) {
    const plain: Record<string, unknown> = {};
    for (const [k, v] of Array.from(value.entries())) plain[String(k)] = v;
    return sanitizeForAgent(plain, key, depth);
  }
  // Set 꼴(진짜 Set·ObservableSet) — 값 목록으로
  if (isSetLike(value)) {
    return Array.from(value.values()).map((v) => sanitizeForAgent(v, '', depth + 1));
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    const s = sanitizeForAgent(v, k, depth + 1);
    if (s !== undefined) out[k] = s;
  }
  return out;
}

/** 사전 세팅·공용 값 객체를 읽을 모양으로(toJSON 이 있으면 그것 — 워크플로 객체의 toJSON 은 새 객체를 만들 뿐). */
export function plainOfWorkflowObject(obj: unknown): unknown {
  if (obj && typeof obj === 'object' && typeof (obj as any).toJSON === 'function') return (obj as any).toJSON();
  return obj;
}
