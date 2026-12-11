// AI 에이전트 — 읽기 도구 공용 조각(결과 만들기·크기 세기·이미지/이진 값 빼기·Map 꼴 판정). 순수 TypeScript.
//
// agentReadTools.ts(A0 의 넷)·agentPromptTools.ts(A2 파트 2 의 셋)·agentRevision.ts(개정 번호)가 함께 쓴다.
// 예전에는 agentReadTools.ts 안에 있었다 — 바깥 이름(sanitizeForAgent·utf8ByteLength)은 그 파일이 다시 내보낸다.

import { ActionInputError } from './agentActions';
import { toolError } from './agentEndpoint';
import type { AgentToolResult } from './agentEndpoint';
import { AGENT_RESULT_MAX_BYTES } from './agentToolDefs';
import { cleanAttachedName } from '../attachedImageName';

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
/** 참조 이미지 목록 칸 — 내용 대신 개수만(캐릭터 레퍼런스는 개수 + 항목별 값 — referenceViewsOf). */
export const REFERENCE_LIST_KEYS: ReadonlySet<string> = new Set(['vibes', 'characterReferences']);
/** 캐릭터 레퍼런스 목록 칸(공용 설정·변형 씬 프리셋·캐릭터 프리셋 — 칸 이름이 모두 이것) */
export const CHARACTER_REFERENCE_LIST_KEY = 'characterReferences';

/** 항목에 적힌 원래 이름(srcName) → 읽기의 source 칸. 저장 파일 경로는 여전히 내보내지 않는다 */
function sourceOf(o: Record<string, unknown>): { source?: string } {
  const name = cleanAttachedName(o.srcName);
  return name ? { source: name } : {};
}

/** 캐릭터 레퍼런스 항목 하나의 읽기 모양 — 경로·이미지·info·fidelity·같은 옷은 내보내지 않는다 */
export interface AgentReferenceView {
  /** 목록 안 번호(0부터) — image_attach 의 edit_references.index */
  index: number;
  referenceType: string;
  strength: number;
  enabled: boolean;
  /** 캐릭터 프리셋 적용으로 실린 항목이면 그 프리셋 이름(공용 설정 — 화면에서 켬끔이 잠김) */
  fromPreset?: string;
  /** 붙일 때 적어 둔 원래 이름(「씬 이름/파일 이름」 또는 PC 파일 이름 — 2026-12-11 부터 붙인 것만, 없으면 칸이 없다) */
  source?: string;
}

/**
 * 레퍼런스 목록 → 항목별 읽기 모양. 읽기(sanitizeForAgent·preset_detail 의 characterPresets)와 개정 번호 재료(agentRevision 의
 * canonicalString·characterPresetListRevision)가 같은 함수 — 사람이 읽기 뒤에 세기·종류·켬끔을 바꾸면 번호가 달라진다.
 * 값이 없거나 꼴이 틀리면 ReferenceItem.fromJSON 의 기본값(character·0.6·켜짐). 원본은 읽기만 한다.
 */
export function referenceViewsOf(list: readonly unknown[]): AgentReferenceView[] {
  return Array.from(list).map((r, index) => {
    const o = (r && typeof r === 'object' ? r : {}) as Record<string, unknown>;
    const type = o.referenceType;
    const strength = o.strength;
    const from = o.fromPreset;
    return {
      index,
      referenceType: typeof type === 'string' && type.length > 0 ? type : 'character',
      strength: typeof strength === 'number' && Number.isFinite(strength) ? strength : 0.6,
      enabled: o.enabled !== false,
      ...(typeof from === 'string' && from.length > 0 ? { fromPreset: from } : {}),
      ...sourceOf(o),
    };
  });
}
/** 바이브 목록 칸(공용 설정·변형 씬 프리셋·캐릭터 프리셋 — 칸 이름이 모두 이것) */
export const VIBE_LIST_KEY = 'vibes';

/** 바이브 항목 하나의 읽기 모양(2026-12-10 — image_attach 의 edit_vibes 가 고칠 지금 값). 경로·이미지는 내보내지 않는다 */
export interface AgentVibeView {
  /** 목록 안 번호(0부터) — image_attach 의 edit_vibes.index */
  index: number;
  /** 정보 추출 */
  info: number;
  strength: number;
  /** 캐릭터 프리셋 적용으로 실린 항목이면 그 프리셋 이름(공용 설정) */
  fromPreset?: string;
  /** 붙일 때 적어 둔 원래 이름(레퍼런스의 source 와 같음) */
  source?: string;
}

/**
 * 바이브 목록 → 항목별 읽기 모양(referenceViewsOf 의 바이브 판). 읽기(sanitizeForAgent·preset_detail 의 characterPresets)와 개정 번호
 * 재료가 같은 함수. 값이 없거나 꼴이 틀리면 VibeItem 의 처음 값(0). 원본은 읽기만 한다.
 */
export function vibeViewsOf(list: readonly unknown[]): AgentVibeView[] {
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  return Array.from(list).map((r, index) => {
    const o = (r && typeof r === 'object' ? r : {}) as Record<string, unknown>;
    const from = o.fromPreset;
    return {
      index,
      info: num(o.info),
      strength: num(o.strength),
      ...(typeof from === 'string' && from.length > 0 ? { fromPreset: from } : {}),
      ...sourceOf(o),
    };
  });
}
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

/**
 * 큰 이진 값·이미지 경로·참조 이미지 목록을 빼고 개수·있음 여부만 남긴다(캐릭터 레퍼런스는 개수 + items — 항목별 종류·세기·켬끔·
 * fromPreset). 원본은 건드리지 않는다(새 값을 만든다).
 */
export function sanitizeForAgent(value: unknown, key = '', depth = 0): unknown {
  if (IMAGE_VALUE_KEYS.has(key)) {
    return { omitted: 'image', present: typeof value === 'string' ? value.length > 0 : value != null };
  }
  if (REFERENCE_LIST_KEYS.has(key) && Array.isArray(value)) {
    // 캐릭터 레퍼런스는 항목별 종류·세기·켬끔도(image_attach 의 edit_references 가 고칠 지금 값) — 경로·이미지는 여전히 빼고
    if (key === CHARACTER_REFERENCE_LIST_KEY) return { omitted: 'references', count: value.length, items: referenceViewsOf(value) };
    // 바이브도 항목별 정보 추출·세기(image_attach 의 edit_vibes, 2026-12-10)
    if (key === VIBE_LIST_KEY) return { omitted: 'references', count: value.length, items: vibeViewsOf(value) };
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
