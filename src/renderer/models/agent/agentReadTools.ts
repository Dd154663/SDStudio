// AI 에이전트 A0 — 읽기 도구 넷의 처리기(입력 검증·결과 만들기). 앱 상태는 deps 로만 받는다(agentRuntime.ts 가 실제 값을 넣음).
//
// 읽기 전용 보장: 이 파일은 deps 의 조회 함수만 부른다 — 세션 열기(sessionService.get: 로드·마이그레이션),
// 목록 다시 세우기(gameService.refreshList), 캐시 파일 쓰기(fetchImageSmall), 저장·persist·삭제, appState 변경 메서드를
// 부르지 않는다. 씬 객체에서도 읽기만 한다(toJSON 같은 직렬화도 쓰지 않고 필요한 칸만 직접 골라 담는다).
// 테스트: agentReadTools.test.ts(변경 함수 미호출 + 소스 검사).

import type { WordTag } from '../Tags';
import { autocompleteTagCategory, trimAutocompleteWord } from '../promptAutocomplete';
import { resolutionMap } from '../../backends/imageGen';
import {
  AGENT_RESULT_MAX_BYTES,
  AGENT_TOOL_DEFS,
  AgentToolName,
  SCENE_LIST_DEFAULT_LIMIT,
  SCENE_LIST_MAX_LIMIT,
  SCENE_NAME_MAX_LENGTH,
  TAG_CATEGORY_BY_NAME,
  TAG_QUERY_MAX_LENGTH,
  TAG_SEARCH_DEFAULT_LIMIT,
  TAG_SEARCH_MAX_LIMIT,
  TagCategoryName,
} from './agentToolDefs';

// ── 앱 상태를 보는 창(구조형 — 실제 클래스를 불러오지 않는다) ──

export interface AgentPieceView {
  id?: string;
  name?: string;
  prompt: string;
  characterPrompts?: readonly string[];
  enabled?: boolean;
}

export interface AgentSceneView {
  type: 'scene' | 'inpaint';
  name: string;
  resolution: string;
  resolutionWidth?: number;
  resolutionHeight?: number;
  mains: readonly string[];
  slots?: readonly (readonly AgentPieceView[])[];
  meta?: ReadonlyMap<string, unknown>;
  // 생성 씬
  sceneUC?: string;
  sceneCharacterPrompts?: readonly any[];
  useSceneCharacterPrompts?: boolean;
  sceneCharacterPromptMode?: string;
  sceneCharacterUC?: string;
  sceneSeed?: number;
  // 변형 씬
  workflowType?: string;
  preset?: { toJSON?: () => unknown } | null;
  sceneRef?: string;
  sourceImage?: string;
  mirrorCropX?: number;
  comboMode?: unknown;
}

export interface AgentSessionView {
  name: string;
  scenes: ReadonlyMap<string, AgentSceneView>;
  inpaints: ReadonlyMap<string, AgentSceneView>;
}

export interface AgentQueueView {
  running: boolean;
  done: number;
  total: number;
  /** 프로젝트(세션 이름)별 남은 장 수 */
  projectRemains: Readonly<Record<string, number>>;
  runningProject: string | null;
}

export interface AgentReadDeps {
  getSession(): AgentSessionView | undefined;
  /** 씬 카드 숫자와 같은 출처(gameService.getOutputs — 휴지통 제외). */
  getOutputs(session: AgentSessionView, scene: AgentSceneView): readonly string[];
  queue(): AgentQueueView;
  /** config.modelVersion(읽기만). 모르면 undefined. */
  modelVersion(): Promise<string | undefined>;
  modelLabel(version: string): string | undefined;
  isV5Model(version: string | undefined): boolean;
  workflowTitle(type: string): string | undefined;
  searchTags(word: string, category?: number): Promise<WordTag[]>;
  lookupTag(word: string): Promise<WordTag | undefined>;
}

// ── 결과 모양 ──

export interface AgentToolResult {
  content: { type: 'text'; text: string }[];
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
}

export function toolError(message: string): AgentToolResult {
  return { content: [{ type: 'text', text: message }], isError: true };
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

function okResult(data: Record<string, unknown>): { result: AgentToolResult; bytes: number } {
  const text = JSON.stringify(data);
  return {
    result: { content: [{ type: 'text', text }], structuredContent: data },
    bytes: utf8ByteLength(text),
  };
}

// ── 입력 검증(스키마 검증 라이브러리 없이 직접) ──

class InputError extends Error {}

function readArgs(args: unknown, allowed: readonly string[]): Record<string, unknown> {
  if (args === undefined || args === null) return {};
  if (typeof args !== 'object' || Array.isArray(args)) throw new InputError('입력은 객체여야 합니다.');
  const obj = args as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    if (!allowed.includes(key)) {
      throw new InputError(`알 수 없는 입력 「${key}」 — 받는 입력: ${allowed.join(', ') || '없음'}`);
    }
  }
  return obj;
}

function optInt(obj: Record<string, unknown>, key: string, def: number, min: number, max: number): number {
  const v = obj[key];
  if (v === undefined) return def;
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) {
    throw new InputError(`${key} 는 ${min}~${max} 사이의 정수여야 합니다.`);
  }
  return v;
}

function optString(obj: Record<string, unknown>, key: string, maxLength: number): string | undefined {
  const v = obj[key];
  if (v === undefined) return undefined;
  if (typeof v !== 'string' || v.length > maxLength) {
    throw new InputError(`${key} 는 ${maxLength}자 이하의 문자열이어야 합니다.`);
  }
  return v;
}

function sceneTypeOf(obj: Record<string, unknown>): 'scene' | 'inpaint' {
  const v = obj.type;
  if (v === undefined) return 'scene';
  if (v !== 'scene' && v !== 'inpaint') throw new InputError("type 은 'scene' 또는 'inpaint' 여야 합니다.");
  return v;
}

// ── 공용 조각 ──

const NO_PROJECT =
  '열린 프로젝트가 없습니다. SDStudio 창에서 프로젝트를 먼저 열어 달라고 사용자에게 알려 주세요. (No project is open in the SDStudio window.)';

function requireSession(deps: AgentReadDeps): AgentSessionView {
  const s = deps.getSession();
  if (!s) throw new InputError(NO_PROJECT);
  return s;
}

function scenesOf(session: AgentSessionView, type: 'scene' | 'inpaint'): AgentSceneView[] {
  return Array.from((type === 'scene' ? session.scenes : session.inpaints).values());
}

function resolutionOf(scene: AgentSceneView) {
  const preset = scene.resolution;
  const known = (resolutionMap as Record<string, { width: number; height: number }>)[preset];
  const width = scene.resolutionWidth ?? (known && known.width > 0 ? known.width : undefined);
  const height = scene.resolutionHeight ?? (known && known.height > 0 ? known.height : undefined);
  return { preset, ...(width ? { width } : {}), ...(height ? { height } : {}) };
}

function countsOf(deps: AgentReadDeps, session: AgentSessionView, scene: AgentSceneView) {
  return { images: deps.getOutputs(session, scene).length, favorites: scene.mains.length };
}

// ── 1. 프로젝트 개요 ──

async function projectOverview(args: unknown, deps: AgentReadDeps): Promise<AgentToolResult> {
  readArgs(args, []);
  const session = requireSession(deps);
  const sum = (type: 'scene' | 'inpaint') => {
    let images = 0;
    let favorites = 0;
    const list = scenesOf(session, type);
    for (const sc of list) {
      const c = countsOf(deps, session, sc);
      images += c.images;
      favorites += c.favorites;
    }
    return { count: list.length, images, favorites };
  };
  const q = deps.queue();
  let model: Record<string, unknown> | null = null;
  try {
    const v = await deps.modelVersion();
    if (v) model = { id: v, label: deps.modelLabel(v) ?? v };
  } catch {
    model = null;
  }
  return okResult({
    project: session.name,
    scenes: sum('scene'),
    inpaints: sum('inpaint'),
    queue: {
      running: q.running,
      remainingTotal: Math.max(0, q.total - q.done),
      remainingThisProject: q.projectRemains[session.name] ?? 0,
      runningProject: q.runningProject,
    },
    model,
  }).result;
}

// ── 2. 씬 목록 ──

function sceneSummary(deps: AgentReadDeps, session: AgentSessionView, scene: AgentSceneView) {
  const base: Record<string, unknown> = {
    name: scene.name,
    type: scene.type,
    resolution: resolutionOf(scene),
    ...countsOf(deps, session, scene),
  };
  if (scene.type === 'inpaint') {
    base.workflowType = scene.workflowType ?? '';
    const title = scene.workflowType ? deps.workflowTitle(scene.workflowType) : undefined;
    if (title) base.workflowTitle = title;
  } else {
    base.slotCount = scene.slots?.length ?? 0;
  }
  return base;
}

async function sceneList(args: unknown, deps: AgentReadDeps): Promise<AgentToolResult> {
  const obj = readArgs(args, ['type', 'offset', 'limit', 'query']);
  const type = sceneTypeOf(obj);
  const offset = optInt(obj, 'offset', 0, 0, Number.MAX_SAFE_INTEGER);
  const limit = optInt(obj, 'limit', SCENE_LIST_DEFAULT_LIMIT, 1, SCENE_LIST_MAX_LIMIT);
  const query = optString(obj, 'query', SCENE_NAME_MAX_LENGTH)?.trim().toLowerCase();
  const session = requireSession(deps);
  let list = scenesOf(session, type);
  if (query) list = list.filter((s) => s.name.toLowerCase().includes(query));
  const page = list.slice(offset, offset + limit);
  const nextOffset = offset + page.length < list.length ? offset + page.length : null;
  const { result, bytes } = okResult({
    project: session.name,
    type,
    total: list.length,
    offset,
    nextOffset,
    items: page.map((s) => sceneSummary(deps, session, s)),
  });
  if (bytes > AGENT_RESULT_MAX_BYTES) {
    const suggested = Math.max(1, Math.floor((limit * AGENT_RESULT_MAX_BYTES) / bytes) - 1);
    return toolError(
      `결과가 약 ${Math.ceil(bytes / 1000)}KB 로 상한(${AGENT_RESULT_MAX_BYTES / 1000}KB)을 넘어 보내지 않았습니다. limit 을 ${suggested} 이하로 줄여 같은 offset(${offset})부터 다시 부르세요. (Result too large — call again with a smaller limit.)`,
    );
  }
  return result;
}

// ── 3. 씬 상세 ──

const IMAGE_VALUE_KEYS = new Set(['image', 'mask', 'sourceImage', 'mirrorImage']);
const REFERENCE_LIST_KEYS = new Set(['vibes', 'characterReferences']);
const MAX_PLAIN_STRING = 20_000;
const MAX_DEPTH = 8;

function looksLikeBinary(text: string): boolean {
  if (text.startsWith('data:')) return true;
  return text.length > 2_000 && /^[A-Za-z0-9+/=\r\n]+$/.test(text);
}

interface MapLike {
  entries(): Iterable<[unknown, unknown]>;
}
interface SetLike {
  values(): Iterable<unknown>;
}
function isMapLike(value: object): value is MapLike {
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
function isSetLike(value: object): value is SetLike {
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

function slotsOf(scene: AgentSceneView) {
  return (scene.slots ?? []).map((slot) =>
    slot.map((p) => ({
      ...(p.id ? { id: p.id } : {}),
      ...(p.name ? { name: p.name } : {}),
      prompt: p.prompt,
      ...(p.characterPrompts && p.characterPrompts.length > 0
        ? { characterPrompts: [...p.characterPrompts] }
        : {}),
      enabled: p.enabled !== false,
    })),
  );
}

function sceneDetailData(deps: AgentReadDeps, session: AgentSessionView, scene: AgentSceneView) {
  const meta = scene.meta && scene.meta.size > 0 ? sanitizeForAgent(scene.meta, 'meta') : undefined;
  const common: Record<string, unknown> = {
    project: session.name,
    name: scene.name,
    type: scene.type,
    resolution: resolutionOf(scene),
    counts: countsOf(deps, session, scene),
    slots: slotsOf(scene),
    ...(meta ? { meta } : {}),
  };
  if (scene.type === 'scene') {
    return {
      ...common,
      sceneUC: scene.sceneUC ?? '',
      sceneCharacterPromptMode: scene.sceneCharacterPromptMode ?? null,
      useSceneCharacterPrompts: !!scene.useSceneCharacterPrompts,
      sceneCharacterPrompts: sanitizeForAgent(scene.sceneCharacterPrompts ?? []),
      sceneCharacterUC: scene.sceneCharacterUC ?? '',
      ...(scene.sceneSeed !== undefined ? { sceneSeed: scene.sceneSeed } : {}),
    };
  }
  let preset: unknown = null;
  if (scene.preset && typeof scene.preset.toJSON === 'function') {
    preset = sanitizeForAgent(scene.preset.toJSON(), 'preset');
  }
  const title = scene.workflowType ? deps.workflowTitle(scene.workflowType) : undefined;
  return {
    ...common,
    workflowType: scene.workflowType ?? '',
    ...(title ? { workflowTitle: title } : {}),
    ...(scene.sceneRef ? { sceneRef: scene.sceneRef } : {}),
    hasSourceImage: !!scene.sourceImage,
    ...(scene.mirrorCropX != null ? { mirrorCropX: scene.mirrorCropX } : {}),
    ...(scene.comboMode ? { comboMode: sanitizeForAgent(scene.comboMode) } : {}),
    preset,
  };
}

async function sceneDetail(args: unknown, deps: AgentReadDeps): Promise<AgentToolResult> {
  const obj = readArgs(args, ['type', 'name']);
  const type = sceneTypeOf(obj);
  const name = optString(obj, 'name', SCENE_NAME_MAX_LENGTH);
  if (!name) throw new InputError('name(씬 이름)이 필요합니다.');
  const session = requireSession(deps);
  const scene = (type === 'scene' ? session.scenes : session.inpaints).get(name);
  if (!scene) {
    return toolError(
      `「${name}」 ${type === 'scene' ? '생성' : '변형'} 씬이 이 프로젝트(${session.name})에 없습니다. scene_list 로 이름을 확인하세요. (Scene not found.)`,
    );
  }
  const { result, bytes } = okResult(sceneDetailData(deps, session, scene));
  if (bytes > AGENT_RESULT_MAX_BYTES * 4) {
    return toolError(
      `이 씬의 값이 약 ${Math.ceil(bytes / 1000)}KB 로 너무 커서 보내지 않았습니다. (Scene detail too large.)`,
    );
  }
  return result;
}

// ── 4. 태그 찾기 ──

const CATEGORY_NAME_BY_NUMBER: Record<number, TagCategoryName> = Object.fromEntries(
  Object.entries(TAG_CATEGORY_BY_NAME).map(([k, v]) => [v, k as TagCategoryName]),
);

function redirectOf(tag: WordTag): string | undefined {
  const r = typeof tag.redirect === 'string' ? tag.redirect.trim() : '';
  return r && r !== 'null' ? r : undefined;
}

async function tagSearch(args: unknown, deps: AgentReadDeps): Promise<AgentToolResult> {
  const obj = readArgs(args, ['query', 'category', 'limit']);
  const raw = optString(obj, 'query', TAG_QUERY_MAX_LENGTH);
  if (!raw || !raw.trim()) throw new InputError(`query 는 1~${TAG_QUERY_MAX_LENGTH}자여야 합니다.`);
  const categoryName = obj.category;
  if (categoryName !== undefined && !(typeof categoryName === 'string' && categoryName in TAG_CATEGORY_BY_NAME)) {
    throw new InputError(`category 는 ${Object.keys(TAG_CATEGORY_BY_NAME).join('·')} 중 하나여야 합니다.`);
  }
  const limit = optInt(obj, 'limit', TAG_SEARCH_DEFAULT_LIMIT, 1, TAG_SEARCH_MAX_LIMIT);
  // 자동완성과 같은 규칙: 가중치·괄호·artist: 장식을 벗긴 말로 찾고, artist: 로 시작하면 작가 분류.
  const word = trimAutocompleteWord(raw);
  if (!word) throw new InputError('찾을 말이 비었습니다.');
  const category =
    categoryName !== undefined
      ? TAG_CATEGORY_BY_NAME[categoryName as TagCategoryName]
      : autocompleteTagCategory(raw);
  const found = ((await deps.searchTags(word, category)) ?? []).filter(
    (t) => category === undefined || t.category === category,
  );
  const results = [];
  for (const tag of found.slice(0, limit)) {
    const alias = redirectOf(tag);
    const item: Record<string, unknown> = {
      name: tag.word,
      category: CATEGORY_NAME_BY_NUMBER[tag.category] ?? String(tag.category),
      posts: tag.freq,
    };
    if (alias) {
      const canonical = await deps.lookupTag(alias).catch(() => undefined);
      item.aliasOf = alias;
      if (canonical) item.aliasPosts = canonical.freq;
    }
    results.push(item);
  }
  let version: string | undefined;
  try {
    version = await deps.modelVersion();
  } catch {
    version = undefined;
  }
  return okResult({
    query: word,
    ...(category !== undefined ? { category: CATEGORY_NAME_BY_NUMBER[category] } : {}),
    dictionary: deps.isV5Model(version) ? 'v5' : 'v4.5-and-earlier',
    results,
    note:
      results.length === 0
        ? '사전에서 찾지 못했습니다. 다른 표기(영문 밑줄 없이 띄어쓰기 등)로 다시 찾아보세요.'
        : '별칭(aliasOf)이면 대표 태그를 쓰세요. posts 는 게시물 수입니다.',
  }).result;
}

// ── 묶음 ──

const HANDLERS: Record<AgentToolName, (args: unknown, deps: AgentReadDeps) => Promise<AgentToolResult>> = {
  project_overview: projectOverview,
  scene_list: sceneList,
  scene_detail: sceneDetail,
  tag_search: tagSearch,
};

export function listAgentTools() {
  return { tools: AGENT_TOOL_DEFS.map((d) => ({ ...d })) };
}

export function isAgentToolName(name: unknown): name is AgentToolName {
  return typeof name === 'string' && Object.prototype.hasOwnProperty.call(HANDLERS, name);
}

/** 도구 실행. 입력 오류·없는 프로젝트·처리 중 예외는 isError 결과(모델이 읽고 고칠 수 있게). */
export async function runAgentTool(
  name: AgentToolName,
  args: unknown,
  deps: AgentReadDeps,
): Promise<AgentToolResult> {
  try {
    return await HANDLERS[name](args, deps);
  } catch (e: any) {
    if (e instanceof InputError) return toolError(e.message);
    return toolError(`도구를 실행하지 못했습니다: ${e?.message || String(e)}`);
  }
}
