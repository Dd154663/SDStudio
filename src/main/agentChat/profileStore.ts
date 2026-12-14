// AI 에이전트 앱 안 대화 — 프로필 저장소의 순수 로직(검증·상태 전이·파일 형식). electron 없이 테스트한다.
//
// 파일: userData/agent-chat.json(데이터 루트 밖 — 백업·동기화·내보내기에 걸리지 않는다).
//   { version: 1, activeId, profiles: [{ id, name, provider, preset, baseUrl, model, options, key?: <암호문 base64> }] }
//   options 는 나중에 더한 칸(평문, 비밀 아님) — 없는 옛 파일은 기본값으로 읽는다.
//   preset(고른 종류)도 나중에 더한 칸 — 없거나 형식·주소와 맞지 않으면 형식·주소로 추정한다(version 은 1 그대로).
//   instructions(지시문, 전역)도 나중에 더한 칸 — 없는 옛 파일은 기본값으로 읽는다(version 은 1 그대로).
//   location·projectId 는 Vertex AI 프로필에만 있는 칸(평문 — 프로젝트 ID 는 비밀이 아니다. 개인 키는 금고에만).
// 키 평문은 이 파일에도 렌더러 상태에도 들어가지 않는다. 키 자체는 keyVault 가 쥔다.

import {
  AGENT_CHAT_KEY_MAX,
  AGENT_CHAT_MAX_PROFILES,
  AGENT_CHAT_MODEL_MAX,
  AGENT_CHAT_NAME_MAX,
  AgentChatInstructions,
  AgentChatKeyStorage,
  AgentChatProfileOptions,
  AgentChatProviderKind,
  AgentChatSaveFailure,
  AgentChatState,
  agentChatKeyBindingChanged,
  applyAgentChatInstructionsInput,
  isAgentChatProviderKind,
  normalizeAgentChatBaseUrl,
  normalizeAgentChatInstructions,
  normalizeAgentChatOptions,
} from '../../shared/agentChat';
import { AgentChatPresetId, resolveAgentChatPreset } from '../../shared/agentChatPresets';
import {
  AGENT_CHAT_VERTEX_BASE_URL,
  AGENT_CHAT_VERTEX_DEFAULT_LOCATION,
  encodeAgentChatVertexKey,
  normalizeAgentChatVertexLocation,
  parseAgentChatVertexKey,
} from '../../shared/agentChatVertex';

export const AGENT_CHAT_FILE = 'agent-chat.json';
export const AGENT_CHAT_FILE_VERSION = 1;
const ID_MAX = 100;

/** 저장소가 쥐는 프로필(키 없음). */
export interface AgentChatProfileRecord {
  id: string;
  name: string;
  provider: AgentChatProviderKind;
  /** 고른 종류(늘 형식·주소와 맞는 값) */
  preset: AgentChatPresetId;
  baseUrl: string;
  model: string;
  /** 호출 상세 설정(늘 정규화된 값) */
  options: AgentChatProfileOptions;
  /** Vertex AI 만 — 위치 */
  location?: string;
  /** Vertex AI 만 — 등록한 키의 프로젝트 ID(표시용. 주소는 금고의 키에서 읽는다) */
  projectId?: string;
}

export interface AgentChatStoreData {
  activeId: string | null;
  profiles: AgentChatProfileRecord[];
  /** 지시문(전역 — 늘 정규화된 값) */
  instructions: AgentChatInstructions;
}

export const EMPTY_AGENT_CHAT_DATA: AgentChatStoreData = Object.freeze({
  activeId: null,
  profiles: [],
  instructions: normalizeAgentChatInstructions(undefined),
}) as AgentChatStoreData;

/** 저장 한 번이 키에 하는 일. */
export type AgentChatKeyAction = { kind: 'keep' } | { kind: 'set'; apiKey: string } | { kind: 'clear' };

function cleanName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const v = raw.trim();
  return v.length >= 1 && v.length <= AGENT_CHAT_NAME_MAX ? v : null;
}

function cleanModel(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const v = raw.trim();
  return v.length >= 1 && v.length <= AGENT_CHAT_MODEL_MAX ? v : null;
}

/** 키 입력 — undefined·빈 문자열 = 건드리지 않음(''), 틀리면 null. 줄바꿈·제어 문자는 헤더에 실을 수 없어 거절. */
function cleanKey(raw: unknown): string | null {
  if (raw === undefined || raw === null) return '';
  if (typeof raw !== 'string') return null;
  const v = raw.trim();
  if (v.length > AGENT_CHAT_KEY_MAX) return null;
  if (/[\x00-\x1f\x7f]/.test(v)) return null;
  return v;
}

export type AgentChatSaveApplyResult =
  | {
      ok: true;
      data: AgentChatStoreData;
      profileId: string;
      keyAction: AgentChatKeyAction;
      keyCleared: boolean;
    }
  | { ok: false; reason: AgentChatSaveFailure };

/**
 * 프로필 저장을 적용한 다음 상태를 계산한다(입력 data 는 바꾸지 않는다).
 * hasKey: 그 프로필에 지금 키가 등록돼 있는가(keyCleared 판정용).
 */
export function applySaveProfile(
  data: AgentChatStoreData,
  input: unknown,
  opts: { hasKey: (id: string) => boolean; newId: () => string },
): AgentChatSaveApplyResult {
  const src = (input && typeof input === 'object' && !Array.isArray(input) ? input : {}) as Record<string, unknown>;
  const name = cleanName(src.name);
  if (name === null) return { ok: false, reason: 'invalid-name' };
  if (!isAgentChatProviderKind(src.provider)) return { ok: false, reason: 'invalid-provider' };
  const provider = src.provider;
  const vertex = provider === 'vertex';
  // Vertex AI 는 주소를 받지 않는다(고정 값 — 호스트는 다리가 위치로 계산한다)
  const baseUrl = vertex ? AGENT_CHAT_VERTEX_BASE_URL : normalizeAgentChatBaseUrl(src.baseUrl);
  if (baseUrl === null) return { ok: false, reason: 'invalid-url' };
  const model = cleanModel(src.model);
  if (model === null) return { ok: false, reason: 'invalid-model' };
  let apiKey: string | null;
  /** 새로 등록하는 Vertex 키의 프로젝트 ID */
  let newProjectId = '';
  if (vertex) {
    // JSON 키는 읽어서 쓰는 칸만 남긴 한 줄 글로 금고에 넣는다
    if (src.apiKey === undefined || src.apiKey === null || src.apiKey === '') {
      apiKey = '';
    } else {
      const parsed = parseAgentChatVertexKey(src.apiKey);
      if (!parsed) return { ok: false, reason: 'invalid-vertex-key' };
      apiKey = encodeAgentChatVertexKey(parsed);
      newProjectId = parsed.projectId;
    }
  } else {
    apiKey = cleanKey(src.apiKey);
    if (apiKey === null) return { ok: false, reason: 'invalid-key' };
  }
  const location = vertex && src.location !== undefined ? normalizeAgentChatVertexLocation(src.location) : undefined;
  if (location === null) return { ok: false, reason: 'invalid-location' };
  const clearKey = src.clearKey === true;
  const preset = resolveAgentChatPreset(src.preset, provider, baseUrl);

  const hasId = src.id !== undefined && src.id !== null && src.id !== '';
  if (hasId) {
    const id = src.id;
    const index = typeof id === 'string' ? data.profiles.findIndex((p) => p.id === id) : -1;
    if (index < 0) return { ok: false, reason: 'not-found' };
    const before = data.profiles[index];
    // options 생략 = 그대로, 주면 정규화해서 통째로 바꾼다.
    const options = src.options === undefined ? before.options : normalizeAgentChatOptions(src.options);
    const after: AgentChatProfileRecord = { id: before.id, name, provider, preset, baseUrl, model, options };
    let keyAction: AgentChatKeyAction = { kind: 'keep' };
    let keyCleared = false;
    if (apiKey) {
      keyAction = { kind: 'set', apiKey };
    } else if (agentChatKeyBindingChanged(before, after)) {
      // 키는 종류·주소와 한 묶음 — 묶인 것이 바뀌었는데 새 키가 없으면 지운다.
      keyAction = { kind: 'clear' };
      keyCleared = opts.hasKey(before.id);
    } else if (clearKey) {
      keyAction = { kind: 'clear' };
    }
    if (vertex) {
      // 위치: 준 값, 없으면 그대로. 프로젝트 ID: 새 키의 것, 키를 그대로 두면 그대로, 지우면 빈 글.
      after.location = location ?? before.location ?? AGENT_CHAT_VERTEX_DEFAULT_LOCATION;
      after.projectId = keyAction.kind === 'set' ? newProjectId : keyAction.kind === 'keep' ? (before.projectId ?? '') : '';
    }
    const profiles = data.profiles.slice();
    profiles[index] = after;
    return { ok: true, data: { ...data, profiles }, profileId: before.id, keyAction, keyCleared };
  }

  if (data.profiles.length >= AGENT_CHAT_MAX_PROFILES) return { ok: false, reason: 'limit' };
  const id = opts.newId();
  const created: AgentChatProfileRecord = {
    id,
    name,
    provider,
    preset,
    baseUrl,
    model,
    options: normalizeAgentChatOptions(src.options),
    ...(vertex ? { location: location ?? AGENT_CHAT_VERTEX_DEFAULT_LOCATION, projectId: newProjectId } : {}),
  };
  return {
    ok: true,
    data: { ...data, activeId: data.activeId ?? id, profiles: [...data.profiles, created] },
    profileId: id,
    keyAction: apiKey ? { kind: 'set', apiKey } : { kind: 'keep' },
    keyCleared: false,
  };
}

/** 삭제 — 없는 id 면 removed=false 로 그대로. 지운 것이 active 였으면 남은 첫 프로필(없으면 null). */
export function applyDeleteProfile(
  data: AgentChatStoreData,
  id: unknown,
): { data: AgentChatStoreData; removed: boolean } {
  if (typeof id !== 'string' || !data.profiles.some((p) => p.id === id)) return { data, removed: false };
  const profiles = data.profiles.filter((p) => p.id !== id);
  const activeId = data.activeId === id ? (profiles[0]?.id ?? null) : data.activeId;
  return { data: { ...data, activeId, profiles }, removed: true };
}

/** 쓰는 프로필 고르기 — 없는 id 면 null(상태 그대로). */
export function applySetActive(data: AgentChatStoreData, id: unknown): AgentChatStoreData | null {
  if (typeof id !== 'string' || !data.profiles.some((p) => p.id === id)) return null;
  return { ...data, activeId: id };
}

/** 지시문 저장 — 받을 수 없는 입력이면 null(상태 그대로). */
export function applySaveInstructions(data: AgentChatStoreData, input: unknown): AgentChatStoreData | null {
  const next = applyAgentChatInstructionsInput(normalizeAgentChatInstructions(data.instructions), input);
  return next ? { ...data, instructions: next } : null;
}

/** Vertex AI 프로필의 덧붙는 칸(그 밖의 형식은 없음). 키가 없으면 프로젝트 ID 도 비운다. */
function vertexFields(p: AgentChatProfileRecord, hasKey: boolean): { location?: string; projectId?: string } {
  if (p.provider !== 'vertex') return {};
  return {
    location: normalizeAgentChatVertexLocation(p.location) ?? AGENT_CHAT_VERTEX_DEFAULT_LOCATION,
    projectId: hasKey && typeof p.projectId === 'string' ? p.projectId : '',
  };
}

/** 렌더러에 줄 상태 — 키 값·암호문 없이 hasKey 만(Vertex AI 는 프로젝트 ID 까지). */
export function toAgentChatState(
  data: AgentChatStoreData,
  hasKey: (id: string) => boolean,
  keyStorage: AgentChatKeyStorage,
): AgentChatState {
  return {
    profiles: data.profiles.map((p) => ({
      id: p.id,
      name: p.name,
      provider: p.provider,
      preset: resolveAgentChatPreset(p.preset, p.provider, p.baseUrl),
      baseUrl: p.baseUrl,
      model: p.model,
      hasKey: hasKey(p.id),
      options: normalizeAgentChatOptions(p.options),
      ...vertexFields(p, hasKey(p.id)),
    })),
    activeId: data.activeId,
    keyStorage,
    instructions: normalizeAgentChatInstructions(data.instructions),
  };
}

export interface DecodedAgentChatFile {
  data: AgentChatStoreData;
  /** 프로필 id → 암호문 base64(복호화는 keyVault 가 한다). */
  keys: Record<string, string>;
  corrupted: boolean;
}

const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;

/** 파일 해석 — 깨졌으면 빈 상태(던지지 않는다). 틀린 프로필 하나는 그것만 버린다. */
export function decodeAgentChatFile(text: string): DecodedAgentChatFile {
  const empty = (): DecodedAgentChatFile => ({
    data: { activeId: null, profiles: [], instructions: normalizeAgentChatInstructions(undefined) },
    keys: {},
    corrupted: true,
  });
  let json: any;
  try {
    json = JSON.parse(text.replace(/^﻿/, ''));
  } catch {
    return empty();
  }
  if (!json || typeof json !== 'object' || Array.isArray(json) || json.version !== AGENT_CHAT_FILE_VERSION) {
    return empty();
  }
  if (!Array.isArray(json.profiles)) return empty();
  let corrupted = false;
  const profiles: AgentChatProfileRecord[] = [];
  const keys: Record<string, string> = {};
  const seen = new Set<string>();
  for (const raw of json.profiles) {
    if (profiles.length >= AGENT_CHAT_MAX_PROFILES) {
      corrupted = true;
      break;
    }
    const id = raw?.id;
    const name = cleanName(raw?.name);
    const model = cleanModel(raw?.model);
    const baseUrl = normalizeAgentChatBaseUrl(raw?.baseUrl);
    if (
      typeof id !== 'string' ||
      !id ||
      id.length > ID_MAX ||
      seen.has(id) ||
      name === null ||
      model === null ||
      baseUrl === null ||
      !isAgentChatProviderKind(raw?.provider)
    ) {
      corrupted = true;
      continue;
    }
    seen.add(id);
    profiles.push({
      id,
      name,
      provider: raw.provider,
      preset: resolveAgentChatPreset(raw.preset, raw.provider, baseUrl),
      baseUrl,
      model,
      options: normalizeAgentChatOptions(raw.options),
      ...(raw.provider === 'vertex'
        ? {
            location: normalizeAgentChatVertexLocation(raw.location) ?? AGENT_CHAT_VERTEX_DEFAULT_LOCATION,
            projectId: typeof raw.projectId === 'string' && raw.projectId.length <= 100 ? raw.projectId : '',
          }
        : {}),
    });
    if (raw.key !== undefined) {
      if (typeof raw.key === 'string' && raw.key && BASE64_RE.test(raw.key)) keys[id] = raw.key;
      else corrupted = true;
    }
  }
  let activeId: string | null = typeof json.activeId === 'string' ? json.activeId : null;
  if (activeId === null || !seen.has(activeId)) {
    if (json.activeId != null) corrupted = true;
    activeId = profiles[0]?.id ?? null;
  }
  return { data: { activeId, profiles, instructions: normalizeAgentChatInstructions(json.instructions) }, keys, corrupted };
}

/** 파일 글 — keys 에 든 암호문만 싣는다(없는 프로필의 것은 버린다). */
export function encodeAgentChatFile(data: AgentChatStoreData, keys: Record<string, string>): string {
  return JSON.stringify({
    version: AGENT_CHAT_FILE_VERSION,
    activeId: data.activeId,
    profiles: data.profiles.map((p) => ({
      id: p.id,
      name: p.name,
      provider: p.provider,
      preset: resolveAgentChatPreset(p.preset, p.provider, p.baseUrl),
      baseUrl: p.baseUrl,
      model: p.model,
      options: normalizeAgentChatOptions(p.options),
      ...(p.provider === 'vertex' ? { location: p.location, projectId: p.projectId ?? '' } : {}),
      ...(Object.prototype.hasOwnProperty.call(keys, p.id) ? { key: keys[p.id] } : {}),
    })),
    instructions: normalizeAgentChatInstructions(data.instructions),
  });
}
