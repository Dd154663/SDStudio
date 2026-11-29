// AI 에이전트 A2 파트 2 — 개정 번호(읽은 뒤 사람이 고쳤는지 대조할 값). 순수 TypeScript, 의존성 없음.
//
// 저장하지 않는다 — 읽을 때마다 지금 값에서 계산한다(파일 형식 불변). 모양: `r1.<프로젝트 부분>.<값 부분>`.
//   프로젝트 부분 = Session.id(없으면 프로젝트 이름)의 짧은 해시 — 읽을 때와 쓸 때 대상 창이 달라져도 다른 프로젝트를 구분.
//     Session.id 는 읽기만 한다(발급은 SessionService 의 로드·등록 경로 — 읽기 도구는 그 길을 타지 않는다).
//   값 부분 = 편집 가능한 값을 키 정렬 정규화 직렬화한 글의 해시(cyrb53 → base36). 보안용이 아니라 변경 감지용.
//
// 지문에 넣지 않는 것(사람이 열어 보기만 해도, 또는 생성 중에 바뀌는 값):
//   · 이미지 필드(imageMap·mains·game·round·imageAccounts)와 이미지 수 — 생성 중 계속 바뀐다.
//   · 씬 meta — 씬 편집 창이 렌더 중 `scene.meta.set(type, buildMeta(type))` 로 채운다(SceneEditor).
//   · 조각 id — SlotEditor 가 마운트 때 빈 id 를 채운다. 조각 순서는 그대로 들어가므로 자리 정보는 남는다.
//   · 빈 조합의 모양 차이 — 씬 편집 창(단순 모드)이 slots `[]`·`[[]]` 를 빈 조각 하나로, 변형 씬 편집 창 「조합 에디터」 탭이
//     `[]` 를 프리셋 프롬프트를 담은 조각 하나로 채운다 → 같은 지문이 되게 정규화한다.
//   · 사전 세팅의 samplingProfiles·samplingProfileFamily — 사전 세팅 편집기가 마운트 때 activatePresetSamplingFamily 로 채운다.
//   · 이미지·마스크·참조 이미지의 내용 — 있음 여부·개수만(sanitizeForAgent 와 같은 칸 기준), 이진처럼 보이는 글은 길이만.

import {
  IMAGE_VALUE_KEYS,
  REFERENCE_LIST_KEYS,
  isMapLike,
  isSetLike,
  looksLikeBinary,
  plainOfWorkflowObject,
} from './agentReadShared';

export const REVISION_PREFIX = 'r1';

/** cyrb53(53비트 해시). 출처: 공개 도메인 알고리즘(bryc). */
export function cyrb53(str: string, seed = 0): number {
  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507);
  h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507);
  h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}

const MAX_CANON_DEPTH = 32;

/** 지문에서 빼는 칸(어느 깊이든) */
const FINGERPRINT_SKIP_KEYS: ReadonlySet<string> = new Set(['samplingProfiles', 'samplingProfileFamily']);

/**
 * 키 정렬 정규화 직렬화. Map 꼴(Map·ObservableMap)은 같은 항목의 일반 객체와, Set 꼴은 배열과 같은 글이 된다.
 * 객체의 undefined·함수 값은 없는 칸으로 본다. 원본은 읽기만 한다.
 */
export function canonicalString(value: unknown, key = '', depth = 0): string {
  if (IMAGE_VALUE_KEYS.has(key)) {
    const present = typeof value === 'string' ? value.length > 0 : value != null;
    return present ? '"<image>"' : '"<no-image>"';
  }
  if (REFERENCE_LIST_KEYS.has(key) && Array.isArray(value)) return `"<references:${value.length}>"`;
  if (value === undefined || typeof value === 'function') return 'u';
  if (value === null) return 'null';
  if (typeof value === 'string') {
    return looksLikeBinary(value) ? `"<binary:${value.length}>"` : JSON.stringify(value);
  }
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : `"#${String(value)}"`;
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value !== 'object') return JSON.stringify(String(value));
  if (depth >= MAX_CANON_DEPTH) return '"<deep>"';
  if (Array.isArray(value)) return `[${value.map((v) => canonicalString(v, '', depth + 1)).join(',')}]`;
  let entries: [string, unknown][];
  if (isMapLike(value)) {
    entries = Array.from(value.entries()).map(([k, v]) => [String(k), v] as [string, unknown]);
  } else if (isSetLike(value)) {
    return `[${Array.from(value.values())
      .map((v) => canonicalString(v, '', depth + 1))
      .join(',')}]`;
  } else {
    entries = Object.entries(value as Record<string, unknown>);
  }
  const parts = entries
    .filter(([k, v]) => v !== undefined && typeof v !== 'function' && !FINGERPRINT_SKIP_KEYS.has(k))
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${JSON.stringify(k)}:${canonicalString(v, k, depth + 1)}`);
  return `{${parts.join(',')}}`;
}

export function hashOf(value: unknown): string {
  return cyrb53(canonicalString(value)).toString(36);
}

// ── 재료의 모양(구조형 — 실제 클래스를 불러오지 않는다) ──

export interface RevisionProject {
  id?: string;
  name: string;
}

export interface RevisionPiece {
  prompt: string;
  characterPrompts?: readonly string[];
  enabled?: boolean;
  name?: string;
}

export interface RevisionScene {
  type: 'scene' | 'inpaint';
  name: string;
  slots?: readonly (readonly RevisionPiece[])[];
  sceneCharacterPrompts?: readonly unknown[];
  useSceneCharacterPrompts?: boolean;
  sceneCharacterPromptMode?: string;
  sceneCharacterUC?: string;
  sceneUC?: string;
  sceneSeed?: number;
  resolution?: string;
  resolutionWidth?: number;
  resolutionHeight?: number;
  workflowType?: string;
  preset?: unknown;
  comboMode?: unknown;
}

export function projectPart(project: RevisionProject): string {
  const key = project.id ? `id:${project.id}` : `name:${project.name}`;
  return cyrb53(key).toString(36);
}

export function makeRevision(project: RevisionProject, value: unknown): string {
  return `${REVISION_PREFIX}.${projectPart(project)}.${hashOf(value)}`;
}

/** 조각 하나의 지문 재료 — id 는 넣지 않는다(위 머리 주석). 꺼짐은 enabled === false 만(생성 규칙과 같음). */
function pieceMaterial(p: RevisionPiece) {
  return {
    prompt: p.prompt ?? '',
    characterPrompts: Array.from(p.characterPrompts ?? []),
    enabled: p.enabled !== false,
    ...(p.name ? { name: p.name } : {}),
  };
}

function presetPromptOf(preset: unknown): string {
  const v = preset && typeof preset === 'object' ? (preset as any).prompt : undefined;
  return typeof v === 'string' ? v : '';
}

/** 빈 조합을 편집 창의 자동 보정 결과와 같은 모양으로 정규화한 slots. */
function slotsMaterial(scene: RevisionScene, presetValue: unknown) {
  const slots = scene.slots ?? [];
  if (scene.type === 'inpaint') {
    if (slots.length === 0) return [[pieceMaterial({ prompt: presetPromptOf(presetValue) })]];
  } else if (slots.length === 0 || (slots.length === 1 && slots[0].length === 0)) {
    return [[pieceMaterial({ prompt: '' })]];
  }
  return slots.map((slot) => slot.map(pieceMaterial));
}

/** 씬 지문의 재료 — 씬 종류·이름 + 편집 가능한 값(SceneFieldKey 에서 meta 를 뺀 것). */
export function sceneRevisionMaterial(scene: RevisionScene, presetValue: unknown) {
  return {
    kind: 'scene',
    type: scene.type,
    name: scene.name,
    slots: slotsMaterial(scene, presetValue),
    sceneCharacterPrompts: scene.sceneCharacterPrompts,
    useSceneCharacterPrompts: scene.useSceneCharacterPrompts,
    sceneCharacterPromptMode: scene.sceneCharacterPromptMode,
    sceneCharacterUC: scene.sceneCharacterUC,
    sceneUC: scene.sceneUC,
    sceneSeed: scene.sceneSeed,
    resolution: scene.resolution,
    resolutionWidth: scene.resolutionWidth,
    resolutionHeight: scene.resolutionHeight,
    workflowType: scene.workflowType,
    preset: presetValue,
    comboMode: scene.comboMode,
  };
}

/**
 * 씬 개정 번호. presetValue = 변형 씬 사전 세팅을 읽을 모양으로 바꾼 값(plainOfWorkflowObject) — 생성 씬은 undefined.
 */
export function sceneRevision(project: RevisionProject, scene: RevisionScene, presetValue?: unknown): string {
  return makeRevision(project, sceneRevisionMaterial(scene, presetValue));
}

/**
 * 읽기 도구(scene_list·scene_detail)와 쓰기 도구가 함께 쓰는 씬 개정 번호 — 변형 씬은 사전 세팅을 읽을 모양으로 바꿔 넣는다.
 * (A2 파트 4 에서 agentReadTools.ts 에서 옮김 — 읽기·쓰기가 같은 함수로 계산하도록. 계산은 그대로.)
 */
export function revisionOfScene(project: RevisionProject, scene: RevisionScene): string {
  const presetValue = scene.type === 'inpaint' && scene.preset ? plainOfWorkflowObject(scene.preset) : undefined;
  return sceneRevision({ id: project.id, name: project.name }, scene, presetValue);
}

export interface ParsedRevision {
  project: string;
  value: string;
}

/** `r1.<프로젝트>.<값>` 을 나눈다. 모양이 다르면 undefined. */
export function parseRevision(text: unknown): ParsedRevision | undefined {
  if (typeof text !== 'string') return undefined;
  const parts = text.split('.');
  if (parts.length !== 3 || parts[0] !== REVISION_PREFIX) return undefined;
  if (!/^[0-9a-z]+$/.test(parts[1]) || !/^[0-9a-z]+$/.test(parts[2])) return undefined;
  return { project: parts[1], value: parts[2] };
}

/** 받은 번호와 지금 번호의 대조 — same / other-project(프로젝트 부분이 다름) / changed(값 부분이 다름) / malformed. */
export type RevisionMatch = 'same' | 'other-project' | 'changed' | 'malformed';

export function compareRevision(given: unknown, current: string): RevisionMatch {
  const g = parseRevision(given);
  const c = parseRevision(current);
  if (!g || !c) return 'malformed';
  if (g.project !== c.project) return 'other-project';
  return g.value === c.value ? 'same' : 'changed';
}

export interface PresetRevisionInput {
  workflowType: string;
  presetName: string | undefined;
  /** 그 프리셋 값(읽을 모양) — 없으면 undefined */
  preset: unknown;
  /** 공용 값(presetShareds) */
  shared: unknown;
  extraPrompt: string | undefined;
}

/** 사전 세팅 개정 번호 — 작업 종류 + 프리셋 이름 + 그 프리셋 값 + 공용 값 + 추가 프롬프트. */
export function presetRevision(project: RevisionProject, input: PresetRevisionInput): string {
  return makeRevision(project, {
    kind: 'preset',
    workflowType: input.workflowType,
    presetName: input.presetName,
    preset: input.preset,
    shared: input.shared,
    extraPrompt: input.extraPrompt ?? '',
  });
}
