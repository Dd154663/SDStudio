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
//     다만 캐릭터 레퍼런스(characterReferences)는 개수 + 항목별 종류·세기·켬끔·fromPreset(2026-12-05 — image_attach 의
//     edit_references 가 고치는 값이라 읽은 뒤 사람이 바꾸면 번호가 달라져야 함). 재료 글 = `["<references:N>",[항목...]]`,
//     항목 = agentReadShared.referenceViewsOf 의 { index, referenceType, strength, enabled, fromPreset? }(읽기의 items 와 같은 값).
//     경로·info·fidelity·같은 옷은 넣지 않는다. 바이브(vibes)는 2026-12-10(image_attach 의 edit_vibes)부터 개수 + 항목별
//     정보 추출·세기·fromPreset(agentReadShared.vibeViewsOf — 읽기의 items 와 같은 값) — 재료 글 = `["<references:N>",[항목...]]`.

import {
  CHARACTER_REFERENCE_LIST_KEY,
  IMAGE_VALUE_KEYS,
  REFERENCE_LIST_KEYS,
  isMapLike,
  isSetLike,
  looksLikeBinary,
  plainOfWorkflowObject,
  referenceViewsOf,
  VIBE_LIST_KEY,
  vibeViewsOf,
} from './agentReadShared';
import { lastIssuedProjectPart, noteIssuedRevisions, wasRevisionIssued } from './agentRevisionMemory';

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
  if (REFERENCE_LIST_KEYS.has(key) && Array.isArray(value)) {
    if (key === VIBE_LIST_KEY) return `["<references:${value.length}>",${canonicalString(vibeViewsOf(value), '', depth + 1)}]`;
    if (key !== CHARACTER_REFERENCE_LIST_KEY) return `"<references:${value.length}>"`;
    return `["<references:${value.length}>",${canonicalString(referenceViewsOf(value), '', depth + 1)}]`;
  }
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
 * 읽기 도구(scene_read — 목록·names 의 상세)와 쓰기 도구가 함께 쓰는 씬 개정 번호 — 변형 씬은 사전 세팅을 읽을 모양으로 바꿔 넣는다.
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

/**
 * 읽지 않고 새로 만들 때 번호 자리에 넣는 표식(2026-12-14 사용자 결정 — 토큰 줄이기). 모양은 번호와 같고(`r1.<프로젝트>.<값>`) 값이
 * 고정이다. 프로젝트 부분은 진짜 번호와 같은 지문(id 우선)이라 「다른 프로젝트」 판정은 그대로 된다. 값은 12자라 해시(11자 이하)와
 * 겹치지 않는다. project_overview 가 createRevision 으로 내주고, 더하기만 하는 호출만 받는다(agentWriteShared.addOnlyRevisionProblem).
 */
export const CREATE_REVISION_VALUE = 'newitemsonly';

export function createRevisionOf(project: RevisionProject): string {
  return `${REVISION_PREFIX}.${projectPart({ id: project.id, name: project.name })}.${CREATE_REVISION_VALUE}`;
}

export function isCreateRevision(given: unknown): boolean {
  return parseRevision(given)?.value === CREATE_REVISION_VALUE;
}

/**
 * 긴 번호 대신 넣는 고정 값(2026-12-08 사용자 결정 — 에이전트가 긴 번호를 옮겨 적다 틀리는 일을 없앤다).
 * 번호를 받는 모든 칸(revision·list_revision·조각 그룹 revision·library_revision 등)에서 받는다 — 판정은 compareRevision 한 곳.
 */
export const LAST_READ_REVISION = 'last_read';

/**
 * 받은 번호와 지금 번호의 대조 — same / other-project(프로젝트 부분이 다름) / changed(값 부분이 다름) /
 * unread("last_read" 인데 지금 번호를 에이전트에게 내준 적이 없음 — 읽지 않았거나 읽은 뒤 바뀜) / malformed.
 */
export type RevisionMatch = 'same' | 'other-project' | 'changed' | 'unread' | 'malformed';

export function compareRevision(given: unknown, current: string): RevisionMatch {
  const c = parseRevision(current);
  // "last_read": 지금 번호가 읽기·쓰기 결과로 에이전트에게 나간 적이 있으면 같은 것으로 본다(agentRevisionMemory)
  if (given === LAST_READ_REVISION) {
    if (!c) return 'malformed';
    // 긴 번호의 「다른 프로젝트」 판정을 잃지 않게: 에이전트가 마지막으로 읽은 프로젝트와 지금 대상의 프로젝트가 다르면 통과시키지 않는다
    // (예전에 읽어 둔 같은 이름의 대상이 다른 프로젝트에 있어도 — 복제한 프로젝트 등). 작업 공간 번호(프로젝트 목록·휴지통)는 프로젝트와 무관.
    const last = lastIssuedProjectPart();
    if (c.project !== workspaceProjectPart() && last !== undefined && last !== c.project) return 'other-project';
    return wasRevisionIssued(current) ? 'same' : 'unread';
  }
  const g = parseRevision(given);
  if (!g || !c) return 'malformed';
  if (g.project !== c.project) return 'other-project';
  return g.value === c.value ? 'same' : 'changed';
}

/** 작업 공간 번호(프로젝트 목록·프로젝트 휴지통)의 프로젝트 부분 */
function workspaceProjectPart(): string {
  return projectPart(WORKSPACE_REVISION_PROJECT);
}

/**
 * 에이전트에게 나가는 결과의 번호를 기억한다(agentEndpoint 가 부르는 한 지점) — 모으기(issuedRevisionsIn) + 기억(agentRevisionMemory).
 * 작업 공간 번호는 「마지막으로 읽은 프로젝트」를 바꾸지 않는다.
 */
export function rememberIssuedRevisions(value: unknown): void {
  noteIssuedRevisions(issuedRevisionsIn(value), workspaceProjectPart());
}

/** 이름이 revision 으로 끝나는 칸(revision·listRevision·libraryRevision·newRevision·list_revision …, 대소문자 무관) */
const REVISION_KEY = /revision$/i;
/** 번호를 묶어 담는 칸(revisions·listRevisions) — 바로 아래의 글 값(예: { scene, inpaint })도 번호로 본다 */
const REVISION_GROUP_KEY = /revisions$/i;
const ISSUED_WALK_DEPTH_MAX = 32;

/**
 * 도구 결과(직렬화 전의 객체)에서 에이전트에게 나가는 개정 번호를 모은다 — "last_read" 의 기억 재료(agentRevisionMemory).
 * 이름이 revision 으로 끝나는 칸의 글 값과 revisions 로 끝나는 칸 바로 아래의 글 값 가운데 번호 모양(parseRevision)인 것만.
 * 배열·중첩 객체를 따라 내려가되, 다른 칸의 글(프롬프트·이름·메모)은 보지 않는다.
 */
export function issuedRevisionsIn(value: unknown): string[] {
  const found: string[] = [];
  const take = (v: unknown) => {
    if (typeof v === 'string' && parseRevision(v)) found[found.length] = v;
  };
  const walk = (v: unknown, depth: number) => {
    if (!v || typeof v !== 'object' || depth > ISSUED_WALK_DEPTH_MAX) return;
    if (Array.isArray(v)) {
      for (const x of v) walk(x, depth + 1);
      return;
    }
    for (const [key, child] of Object.entries(v as Record<string, unknown>)) {
      if (typeof child === 'string') {
        if (REVISION_KEY.test(key)) take(child);
        continue;
      }
      if (REVISION_GROUP_KEY.test(key) && child && typeof child === 'object') {
        for (const x of Array.isArray(child) ? child : Object.values(child)) take(x);
      }
      walk(child, depth + 1);
    }
  };
  walk(value, 0);
  return found;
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

// ── 목록 단위 개정 번호(A4 파트 1) ──
//
// 구조를 고치는 도구(씬 추가·순서·이름, 프리셋 추가·고르기, 조각 추가)가 「읽은 뒤 목록이 바뀌었는지」를 대조할 값.
// 모양은 항목 번호와 같은 `r1.<프로젝트 부분>.<값 부분>` — 재료의 kind 가 달라 항목 번호와 같은 값이 되지 않는다.
// 재료에 넣지 않는 것(사람이 열어 보기만 해도 바뀌는 값)은 아래 각 함수의 주석.

/**
 * 씬 목록 번호 — 종류(생성/변형)별 「씬 이름들의 순서」. 쪽 나누기·검색과 무관하게 그 종류의 전체 목록 기준.
 * 씬 Map 의 키 순서 = 화면의 씬 순서(Session.reorderScenes 가 Map 을 다시 세운다). 씬 내용·이미지는 넣지 않는다(항목 번호의 몫).
 */
export function sceneListRevision(project: RevisionProject, type: 'scene' | 'inpaint', names: readonly string[]): string {
  return makeRevision(project, { kind: 'sceneList', type, names: Array.from(names) });
}

/**
 * 세션의 지금 씬 목록 번호 — 그 종류 씬 Map 의 키 순서(get(name) 으로 찾는 키 = 화면 순서). 읽기(scene_read)와 구조를 고치는
 * 도구(A4 파트 3 scene_manage·scene_rename)가 같은 함수로 계산한다(agentReadTools.sceneListRevisionOf 가 이것을 부른다).
 */
export function sceneListRevisionOfSession(
  session: RevisionProject & { scenes: { keys(): Iterable<string> }; inpaints: { keys(): Iterable<string> } },
  type: 'scene' | 'inpaint',
): string {
  const map = type === 'scene' ? session.scenes : session.inpaints;
  return sceneListRevision({ id: session.id, name: session.name }, type, Array.from(map.keys()));
}

/** 프리셋이 하나도 없는 작업 종류를 사전 세팅 편집기가 그릴 때 만드는 프리셋 이름(PreSetEdtior — 렌더 중 보정) */
export const AUTO_PRESET_NAME = 'default';

export interface PresetListRevisionInput {
  /** 작업 종류 → 그 종류의 프리셋 이름(순서대로) */
  lists: readonly (readonly [string, readonly string[]])[];
  /** 지금 고른 것(Session.selectedWorkflow) */
  selected: { workflowType: string; presetName?: string } | undefined;
}

/**
 * 고른 것의 정규화 — 사전 세팅 편집기(PreSetEdtior)가 렌더 중에 고치는 모양으로 맞춘다:
 *   · 고른 작업 종류의 프리셋 목록이 없거나 비었으면 `default` 하나를 만들고 그것을 고른다.
 *   · 고른 프리셋 이름이 없거나 목록에 없으면 목록의 첫 이름을 고른다.
 * (고른 작업 종류 자체가 없을 때·레거시 작업모드가 꺼져 있는데 SDImageGen 이 아닐 때의 보정은 레거시 작업모드 설정에 달려
 *  이 함수가 알 수 없다 — 작업 종류는 그대로 넣는다. 알려진 한계.)
 */
export function effectivePresetSelection(input: PresetListRevisionInput): {
  lists: Record<string, string[]>;
  selected: { workflowType: string; presetName: string } | null;
} {
  const lists: Record<string, string[]> = {};
  for (const [type, names] of input.lists) lists[type] = Array.from(names);
  const sel = input.selected;
  if (!sel || typeof sel.workflowType !== 'string') return { lists, selected: null };
  const type = sel.workflowType;
  const names = lists[type] && lists[type].length > 0 ? lists[type] : [AUTO_PRESET_NAME];
  lists[type] = names;
  const presetName = sel.presetName && names.includes(sel.presetName) ? sel.presetName : names[0];
  return { lists, selected: { workflowType: type, presetName } };
}

/**
 * 사전 세팅 목록 번호 — 작업 종류별 「프리셋 이름들의 순서」 + 지금 고른 것(작업 종류·프리셋 이름, effectivePresetSelection 으로
 * 정규화). 프리셋의 값·공용 값·추가 프롬프트는 넣지 않는다(사전 세팅 번호 presetRevision 의 몫). 작업 종류의 나열 순서는 뜻이
 * 없어 키 정렬(canonicalString), 같은 종류 안의 프리셋 순서는 뜻이 있다(화면 순서).
 */
export function presetListRevision(project: RevisionProject, input: PresetListRevisionInput): string {
  const eff = effectivePresetSelection(input);
  return makeRevision(project, { kind: 'presetList', lists: eff.lists, selected: eff.selected });
}

/** 전역 조각 그룹 번호의 프로젝트 부분 — 전역 조각은 프로젝트에 속하지 않아 고정 키(Session.id 는 uuid 라 겹치지 않음). */
export const GLOBAL_PIECES_REVISION_PROJECT: RevisionProject = { id: 'sdstudio-global-pieces', name: '' };

export interface RevisionPieceGroup {
  pieces: readonly { name: string; prompt: string; multi?: boolean }[];
}

/**
 * 조각 그룹 하나의 번호 — 「조각들(이름·글·multi)의 순서」. 그룹 이름은 Map 의 키. PieceLibrary 의 version(형식 번호)·
 * name(키와 같은 값의 사본)은 넣지 않는다. 조각(Piece)에는 자동 부여 id 가 없다(씬 조합의 PromptPiece 와 다름).
 * multi 는 undefined 와 false 를 같게(생성 규칙 — 참일 때만 줄 하나 무작위).
 */
export function pieceGroupRevision(
  project: RevisionProject,
  scope: 'project' | 'global',
  group: string,
  lib: RevisionPieceGroup | undefined,
): string {
  const pieces = (lib?.pieces ?? []).map((p) => ({ name: p.name ?? '', prompt: p.prompt ?? '', multi: !!p.multi }));
  return makeRevision(scope === 'global' ? GLOBAL_PIECES_REVISION_PROJECT : project, {
    kind: 'pieceGroup',
    scope,
    group,
    pieces,
  });
}

/** 프로젝트 조각 라이브러리의 「그룹 이름 목록」 번호(Map 키 순서 = 화면 순서). 그룹 안의 조각은 그룹 번호의 몫. */
export function pieceLibraryRevision(project: RevisionProject, groups: readonly string[]): string {
  return makeRevision(project, { kind: 'pieceLibrary', scope: 'project', groups: Array.from(groups) });
}

// ── 프로젝트 캐릭터 프리셋(통째로 쓰기 묶음 — preset_read 의 characterPresets·character_preset_write) ──

/** 캐릭터 프리셋 하나에서 번호 재료로 쓰는 칸(CharacterPreset 의 모양 — 이미지 칸은 개수·있음만) */
export interface RevisionCharacterPreset {
  characterPrompt?: string;
  characterUC?: string;
  backgroundPrompt?: string;
  filenamePrefix?: string;
  filenameSuffix?: string;
  vibes?: readonly unknown[];
  characterReferences?: readonly unknown[];
  representativeImage?: string;
  fromGlobalId?: string;
}

/**
 * 캐릭터 프리셋 목록 번호 — 프리셋 전부(Map 순서 = 화면 순서: 이름·글 칸 다섯·바이브/레퍼런스 개수·대표 이미지 있음·글로벌 유래 여부)
 * + 지금 고른 작업 종류 + 적용 중인 이름 목록(그 작업 종류 공용 설정의 fromPreset 태그 — appliedCharacterPresetNamesOf). 읽기(preset_read
 * 의 characterPresets)와 쓰기(character_preset_write·image_attach)가 같은 함수. 바이브의 내용은 넣지 않는다.
 * image_attach(2026-12-05)부터 **대표 이미지 파일 이름과 레퍼런스 path 목록**도 재료에 넣는다 — 대표 이미지를 갈아 끼우거나 레퍼런스
 * 파일이 바뀌어도 번호가 바뀌게(읽기 결과에는 내보내지 않음 — 해시 재료로만).
 * edit_references(2026-12-05 빈 곳 메우기 1차)부터 **레퍼런스 항목별 종류·세기·켬끔**(references = referenceViewsOf — 읽기의 references 와
 * 같은 값)도 재료에 넣는다 — 읽은 뒤 사람이 세기를 바꾸면 번호가 달라져 낡은 편집이 거부되게.
 * add_vibes·edit_vibes(2026-12-10)부터 **바이브 파일 이름 목록과 항목별 정보 추출·세기**(vibeViewsOf)도 같은 까닭으로 넣는다.
 */
export function characterPresetListRevision(
  project: RevisionProject,
  presets: readonly (readonly [string, RevisionCharacterPreset])[],
  workflow: string | null,
  applied: readonly string[],
): string {
  const text = (v: unknown) => (typeof v === 'string' ? v : '');
  const rows = presets.map(([name, p]) => ({
    name,
    characterPrompt: text(p.characterPrompt),
    characterUC: text(p.characterUC),
    backgroundPrompt: text(p.backgroundPrompt),
    filenamePrefix: text(p.filenamePrefix),
    filenameSuffix: text(p.filenameSuffix),
    vibeCount: Array.isArray(p.vibes) ? p.vibes.length : 0,
    referenceCount: Array.isArray(p.characterReferences) ? p.characterReferences.length : 0,
    hasImage: text(p.representativeImage).length > 0,
    fromGlobal: text(p.fromGlobalId).length > 0,
    imageFile: text(p.representativeImage),
    referenceFiles: Array.isArray(p.characterReferences)
      ? p.characterReferences.map((r) => text((r as { path?: unknown } | null)?.path))
      : [],
    references: Array.isArray(p.characterReferences) ? referenceViewsOf(p.characterReferences) : [],
    // 바이브(2026-12-10 — image_attach 의 add_vibes·edit_vibes): 파일 이름 목록과 항목별 정보 추출·세기(읽기의 vibeItems 와 같은 값)
    vibeFiles: Array.isArray(p.vibes) ? p.vibes.map((v) => text((v as { path?: unknown } | null)?.path)) : [],
    vibeItems: Array.isArray(p.vibes) ? vibeViewsOf(p.vibes) : [],
  }));
  return makeRevision(project, { kind: 'characterPresets', rows, workflow, applied: Array.from(applied) });
}

// ── 씬 휴지통(덩어리 1 파트 1-3 — scene_read 의 trash·trash_restore) ──

/** 씬 휴지통 기록 하나에서 번호 재료로 쓰는 칸(trashService.getDeletedScenes 의 항목 — 시각은 실제 넣은 시각) */
export interface RevisionBinnedScene {
  /** 휴지통 안 이름(슬롯 — 복원 이름) */
  name: string;
  type: 'scene' | 'inpaint';
  deletedAt: number;
  originalName?: string;
  byAgent?: boolean;
}

/**
 * 씬 휴지통 기록 하나의 번호 — 슬롯·종류·원래 이름·넣은 시각·에이전트 표시. **같은 슬롯 이름이 다른 씬에 다시 쓰이면**(되살린 뒤 같은
 * 이름을 다시 지움) 넣은 시각이 달라 번호가 바뀐다 — trash_restore 가 「읽은 그 기록」만 되살리게 하는 대조 값. 휴지통의 다른 기록이
 * 늘거나 줄어도 이 번호는 그대로다(목록 번호와 다름).
 */
export function binnedSceneRevision(project: RevisionProject, item: RevisionBinnedScene): string {
  return makeRevision(project, {
    kind: 'sceneTrashItem',
    name: item.name,
    type: item.type,
    deletedAt: item.deletedAt,
    originalName: item.originalName ?? item.name,
    byAgent: !!item.byAgent,
  });
}

/** 프로젝트 휴지통 기록 하나의 재료(이름·신 배치 물리 폴더·넣은 시각 — 휴지통이 있는 삭제 1단계) */
export interface RevisionBinnedProject {
  name: string;
  /** 신 배치 물리 폴더(같은 이름 공존을 가른다 — 결과에 내지 않고 번호의 재료로만). 구 배치는 없음 */
  dir?: string;
  deletedAt: number;
}

/**
 * 프로젝트 휴지통 기록 하나의 번호 — 이름·물리 폴더·넣은 시각. 작업 공간은 프로젝트에 속하지 않아 프로젝트 부분은 작업 공간 고정 키.
 * 삭제 결과(delete 의 target: project)·읽기(project_list 의 trash: true)·되살리기 대조(trash_restore 의 target: project)가 모두 이 함수
 * 하나를 쓴다. 되살린 뒤 같은 이름을 다시 지우면 시각·폴더가 달라 번호가 바뀐다(읽은 그 기록만 되살리게).
 */
export function binnedProjectRevision(item: RevisionBinnedProject): string {
  return makeRevision(WORKSPACE_REVISION_PROJECT, {
    kind: 'projectTrashItem',
    name: item.name,
    dir: item.dir ?? '',
    deletedAt: item.deletedAt,
  });
}

/** 씬 휴지통 목록 번호 — 기록들(슬롯 이름 순으로 정렬한 슬롯·종류·시각). 쪽을 나눠 읽는 동안 목록이 바뀌었는지 보는 값. */
export function binnedSceneListRevision(project: RevisionProject, items: readonly RevisionBinnedScene[]): string {
  const rows = items
    .map((i) => [i.name, i.type, i.deletedAt] as const)
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  return makeRevision(project, { kind: 'sceneTrashList', rows });
}

// ── 작업 공간 목록(묶음 3 — project_list, 뒤 파트의 폴더 도구가 대조) ──

/** 작업 공간 번호의 프로젝트 부분 — 작업 공간은 프로젝트에 속하지 않아 고정 키(전역 조각과 같은 방식). */
export const WORKSPACE_REVISION_PROJECT: RevisionProject = { id: 'sdstudio-workspace', name: '' };

const byCodeUnit = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * 프로젝트 목록 번호 — 폴더 도구가 고치는 값 전부: 「프로젝트 이름·그 폴더(최상위 = 빈 글자)·즐겨찾기」(이름순) +
 * 「폴더 경로·색」(빈 폴더 포함, **넘겨받은 순서 그대로** — 사람 화면의 폴더 순서가 재료다).
 * 넣지 않는 것: 최근 연 순서·잠금(열림) 상태·이 창의 프로젝트 — 사람이 보기만 하거나 창을 열고 닫아도 바뀌는 값 — 과
 * 숨김·씬 템플릿 지정·폴더 기본 템플릿(폴더 도구가 고치지 않음). 쪽·folder 거르기와 무관하게 전체에서 계산한다.
 */
export function projectListRevision(
  projects: readonly { name: string; folder: string; favorite?: boolean }[],
  folders: readonly { path: string; color?: string }[],
): string {
  const rows = projects
    .map((p) => [p.name, p.folder, p.favorite ? 1 : 0] as const)
    .sort((a, b) => byCodeUnit(a[0], b[0]) || byCodeUnit(a[1], b[1]));
  // 같은 경로가 두 번 오면 처음 것만(순서 유지)
  const paths = folders
    .filter((f, i) => folders.findIndex((g) => g.path === f.path) === i)
    .map((f) => [f.path, typeof f.color === 'string' ? f.color : ''] as const);
  return makeRevision(WORKSPACE_REVISION_PROJECT, { kind: 'projectList', rows, folders: paths });
}
