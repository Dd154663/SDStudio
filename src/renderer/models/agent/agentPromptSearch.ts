// AI 에이전트 A4 파트 6 — prompt_search(프롬프트 찾기, 읽기 전용). 「어떤 말이 프로젝트의 어디에 쓰였는지」를 한 번에 찾는다.
//
// · 찾는 범위 = 에이전트의 쓰기 도구가 고칠 수 있는 프롬프트 칸과 같은 집합(규칙 한 벌 — 범위 표를 따로 적지 않는다):
//     씬(생성·변형) = scene_prompt_edit 의 target 마다 후보 자리를 만들고, 그 자리를 scene_prompt_edit 와 같은 함수(sceneEditTextAt —
//       generationChange·variantChange)로 해석해 「고칠 수 있는 글」이 나오는 자리만 본다. 후보는 SCENE_EDIT_TARGETS 를 빠짐없이
//       나누는 switch(새 target 이 생기면 컴파일이 멈춘다).
//     프로젝트 사전 세팅 = preset_read·preset_edit 와 같은 대상 고르기(resolvePresetTarget)·같은 칸 판정(promptFieldsOf).
//     조각 = piece_list 와 같은 목록·가려짐 판정(pieceItems). 전역 조각은 읽기만(편집 도구 없음 — editable false).
//     캐릭터 프리셋(빈 곳 메우기 1차 — scope 'character_presets', 'all' 에도 포함: 사람 화면의 찾기·바꾸기 전체 범위가 포함하므로) = 이 프로젝트
//       캐릭터 프리셋의 characterPrompt·characterUC·backgroundPrompt(화면 FindReplaceDialog 와 같은 세 칸). 쓰기 도구 = character_preset_write,
//       번호 = 그 도구의 목록 번호(characterPresetRevisionOf). 글로벌 캐릭터 프리셋은 범위 밖.
// · 결과의 자리(where)는 그 쓰기 도구의 입력과 같은 말 + 그 대상의 개정 번호(revision). 번호는 이번 쪽에 나온 대상만,
//   대상마다 한 번 계산한다(같은 씬의 여러 결과는 한 번).
// · 일치 방식: text = 화면의 「이 칸에서 찾기」와 같은 함수(promptFind.findPromptMatches — 대소문자 무시, 주석 안 포함) /
//   tag = 작성 방식 검사와 같은 구획 단어(promptTagMatch.promptCheckTerms — 주석 제외·장식 벗김·밑줄=공백·소문자)가 통째로 같은 것.
//   조각 참조(<그룹.이름>)를 tag 로 찾으면 장식을 벗긴 구획이 그 참조와 글자 그대로 같은 것.
//   A4 파트 8(2026-11-30): tag 의 셈·첫 곳·찾는 말 읽기는 화면의 「정확 일치」와 같은 순수 모듈(models/promptTagMatch.ts)로 옮겼다(뜻은 그대로).
//   선택 입력 comments = 화면의 「주석도 검색」과 같은 스위치(생략 = text 포함·tag 제외 — 종전 그대로).
// · 읽기 전용: 세션·씬·프리셋·조각 객체에서 읽기만, deps 는 조회 함수만(workflowDef·commonSetup·globalPieceLibrary).
//   변형 씬의 사전 세팅은 읽기 도구와 같은 길(plainOfWorkflowObject — toJSON 사본)로 읽고, 씬은 쓰기를 막은 보기(Proxy)로 넘긴다.
//   배열·Map 변경 메서드를 쓰지 않는다(소스 검사).

import { promptCommentRanges } from '../promptCommentSyntax';
import { findPromptMatches } from '../promptFind';
import { parsePromptTagQuery, promptTagHit } from '../promptTagMatch';
import type { PromptTagQuery } from '../promptTagMatch';
import { ActionInputError, optInt, optString, readArgs } from './agentActions';
import type { ActionDef } from './agentActions';
import type { AgentToolResult } from './agentEndpoint';
import { NO_PROJECT, okResult, pageTooLarge, plainOfWorkflowObject } from './agentReadShared';
import { pieceGroupRevision, revisionOfScene } from './agentRevision';
import { characterPresetRevisionOf } from './agentCharacterPresetWrite';
import { pieceItems, presetRevisionOfTarget, promptFieldsOf, resolvePresetTarget, workflowsOf } from './agentPromptTools';
import type { PresetTarget } from './agentPromptTools';
import { SCENE_EDIT_TARGETS, sceneEditTextAt } from './agentSceneEdit';
import type { SceneEditSpot, SceneEditTarget } from './agentSceneEdit';
import { AGENT_RESULT_MAX_BYTES } from './agentToolDefs';
import type { AgentPieceLibraryView, AgentReadDeps, AgentSceneView, AgentSessionView } from './agentReadTools';

export const PROMPT_SEARCH_QUERY_MAX_LENGTH = 200;
export const PROMPT_SEARCH_DEFAULT_LIMIT = 30;
export const PROMPT_SEARCH_MAX_LIMIT = 100;
/** 문맥: 찾은 곳 앞뒤로 이만큼(글자) */
export const PROMPT_SEARCH_CONTEXT_CHARS = 30;

export type PromptSearchMatch = 'text' | 'tag';
export type PromptSearchScope = 'all' | 'scenes' | 'presets' | 'pieces' | 'character_presets';
const MATCHES: readonly PromptSearchMatch[] = ['text', 'tag'];
export const PROMPT_SEARCH_SCOPES: readonly PromptSearchScope[] = ['all', 'scenes', 'presets', 'pieces', 'character_presets'];
const SCOPES = PROMPT_SEARCH_SCOPES;

export interface PromptSearchInput {
  query: string;
  match: PromptSearchMatch;
  scope: PromptSearchScope;
  type: 'scene' | 'inpaint' | undefined;
  offset: number;
  limit: number;
  /** 주석(##…##) 안도 볼지(A4 파트 8). 생략 = 처음 값(text 는 포함, tag 는 제외 — 종전 그대로). */
  comments?: boolean;
  /** 찾은 칸을 싣지 않고 개수만(2026-12-14 골라 읽기) */
  countOnly?: boolean;
}

// ── 1. 일치 규칙 ──

/** 칸 하나에서 찾은 것: 횟수와 첫 곳(원문 위치). 주석 안 횟수는 text 방식만. */
export interface FieldHit {
  count: number;
  start: number;
  end: number;
  commentCount: number;
}

/** 칸 하나의 글에서 찾은 것(없으면 undefined). prompt_replace(A4 파트 7)도 같은 규칙으로 바꿀 곳을 센다. */
export interface Matcher {
  hitIn(text: string): FieldHit | undefined;
}

/**
 * text 방식 — 화면의 「이 칸에서 찾기」와 같은 함수(대소문자 무시). 주석 안의 글자도 찾고(comments 참 — 처음 값) 그 수를 따로 센다.
 * comments 거짓이면 화면의 「주석도 검색」 끔과 같이 주석 안의 일치를 뺀다.
 */
function textMatcher(query: string, comments: boolean): Matcher {
  return {
    hitIn(text) {
      const found = findPromptMatches(text, query, false, { includeComments: comments });
      if (found.length === 0) return undefined;
      const ranges = promptCommentRanges(text);
      const commentCount = found.filter((m) => ranges.some((r) => m.start >= r.start && m.end <= r.end)).length;
      return { count: found.length, start: found[0].start, end: found[0].end, commentCount };
    },
  };
}

/**
 * tag 방식 — 쉼표·줄바꿈 구획이 통째로 같은 것(태그 하나 또는 조각 참조 하나). 셈·첫 곳은 화면의 「정확 일치」와 같은 모듈
 * (promptTagMatch.promptTagHit — 작성 방식 검사와 같은 구획 단어). comments 거짓(처음 값)이면 주석 안은 보지 않는다.
 */
function tagMatcher(q: TagQuery, comments: boolean): Matcher {
  return {
    hitIn(text) {
      const hit = promptTagHit(text, q, comments);
      return hit ? { ...hit, commentCount: 0 } : undefined;
    },
  };
}

export const TAG_QUERY_ONE_SEGMENT =
  "match 'tag'의 query는 구획 하나(태그 하나 또는 <그룹.이름> 조각 참조 하나)여야 합니다 — 쉼표·줄바꿈을 넣지 마세요. 글 일부를 찾으려면 match 'text'.";
export const TAG_QUERY_NOT_TAG =
  "query를 태그 하나로 읽을 수 없습니다(비었거나 {a|b} 같은 무작위·| 가 든 말). 글자 그대로 찾으려면 match 'text'를 쓰세요.";

/**
 * tag 방식의 찾는 말(A4 파트 7 — prompt_search 와 prompt_replace 가 함께 쓴다): 구획 단어 하나(같은 단어 판정 same) 또는
 * 조각 참조 하나(참조 구획 판정 isRef). 구획 하나·태그로 읽히지 않으면 입력 오류.
 */
export type TagQuery = PromptTagQuery;

/** 읽기는 화면의 「정확 일치」와 같은 함수(promptTagMatch.parsePromptTagQuery — 대소문자 무시), 읽지 못하면 입력 오류. */
export function tagQueryOf(query: string): TagQuery {
  const r = parsePromptTagQuery(query);
  if (!r.ok) throw new ActionInputError(r.reason === 'segments' ? TAG_QUERY_ONE_SEGMENT : TAG_QUERY_NOT_TAG);
  return r.query;
}

/** 주석 포함 여부의 처음 값 — text 는 포함, tag 는 제외(A4 파트 8 의 comments 입력을 주지 않을 때 = 종전 그대로) */
export function defaultCommentsOf(match: PromptSearchMatch): boolean {
  return match === 'text';
}

/** 입력의 query·match(·comments)로 일치 규칙을 만든다(tag 방식의 입력 검사 포함 — parse 에서 부른다). */
export function matcherOf(query: string, match: PromptSearchMatch, comments?: boolean): Matcher {
  const withComments = comments ?? defaultCommentsOf(match);
  if (match === 'text') return textMatcher(query, withComments);
  return tagMatcher(tagQueryOf(query), withComments);
}

// ── 2. 입력 검증 ──

export function parsePromptSearch(args: unknown): PromptSearchInput {
  const obj = readArgs(args, ['query', 'match', 'scope', 'type', 'offset', 'limit', 'comments', 'count_only']);
  const query = optString(obj, 'query', PROMPT_SEARCH_QUERY_MAX_LENGTH);
  if (query === undefined || !query.trim()) {
    throw new ActionInputError(`query(찾을 말)는 1~${PROMPT_SEARCH_QUERY_MAX_LENGTH}자여야 합니다(공백만은 안 됨).`);
  }
  const match = obj.match === undefined ? 'text' : obj.match;
  if (!(MATCHES as readonly unknown[]).includes(match)) throw new ActionInputError("match는 'text' 또는 'tag'여야 합니다.");
  const scope = obj.scope === undefined ? 'all' : obj.scope;
  if (!(SCOPES as readonly unknown[]).includes(scope)) {
    throw new ActionInputError(`scope는 ${SCOPES.map((x) => `'${x}'`).join('·')} 중 하나여야 합니다.`);
  }
  const type = obj.type;
  if (type !== undefined && type !== 'scene' && type !== 'inpaint') {
    throw new ActionInputError("type은 'scene' 또는 'inpaint'여야 합니다.");
  }
  if (type !== undefined && scope !== 'all' && scope !== 'scenes') {
    throw new ActionInputError("type은 씬을 찾을 때(scope 'all'·'scenes')만 씁니다.");
  }
  const comments = obj.comments;
  if (comments !== undefined && typeof comments !== 'boolean') throw new ActionInputError('comments는 true 또는 false여야 합니다.');
  const countOnly = obj.count_only;
  if (countOnly !== undefined && typeof countOnly !== 'boolean') throw new ActionInputError('count_only는 true 또는 false여야 합니다.');
  if (countOnly === true && (obj.offset !== undefined || obj.limit !== undefined)) {
    throw new ActionInputError('count_only와 offset·limit은 함께 쓸 수 없습니다(개수만 답합니다).');
  }
  // tag 방식의 query 검사(구획 하나·태그로 읽힘)는 여기서 — 실행 전에 입력 오류로
  matcherOf(query, match as PromptSearchMatch, comments);
  return {
    query,
    match: match as PromptSearchMatch,
    scope: scope as PromptSearchScope,
    type: type as 'scene' | 'inpaint' | undefined,
    offset: optInt(obj, 'offset', 0, 0, Number.MAX_SAFE_INTEGER),
    limit: optInt(obj, 'limit', PROMPT_SEARCH_DEFAULT_LIMIT, 1, PROMPT_SEARCH_MAX_LIMIT),
    ...(comments !== undefined ? { comments } : {}),
    ...(countOnly === true ? { countOnly: true } : {}),
  };
}

// ── 3. 모으기 ──

/** 처음 부를 때 한 번만 계산(대상마다 개정 번호 한 번 — Map 변경 메서드 없이 닫힘으로). */
function lazy(fn: () => string): () => string {
  let value: string | undefined;
  return () => {
    if (value === undefined) value = fn();
    return value;
  };
}

/** 찾은 칸의 자리(쓰기 도구의 입력과 같은 말) — prompt_replace 도 이 자리로 고친다. */
export type PromptHitWhere = Where;
/** 찾은 칸 하나(범위·도구·자리·번호·글·찾은 것) — prompt_replace 가 같은 목록을 받아 바꾼다. */
export type PromptHit = Hit;

type Where =
  | ({ kind: 'scene' } & SceneEditSpot)
  | {
      kind: 'preset';
      workflow: string;
      presetName: string | null;
      source: 'preset' | 'shared' | 'session';
      field: string;
      index?: number;
      part?: 'prompt' | 'uc';
    }
  | { kind: 'piece'; scope: 'project' | 'global'; group: string; name: string; reference: string }
  | { kind: 'character_preset'; name: string; field: CharacterPresetSearchField };

/** 찾고 바꾸는 캐릭터 프리셋 칸(화면의 찾기·바꾸기와 같은 세 칸) */
export type CharacterPresetSearchField = 'characterPrompt' | 'characterUC' | 'backgroundPrompt';
export const CHARACTER_PRESET_SEARCH_FIELDS: readonly CharacterPresetSearchField[] = ['characterPrompt', 'characterUC', 'backgroundPrompt'];
const CHARACTER_PRESET_FIELD_LABEL: Readonly<Record<CharacterPresetSearchField, string>> = {
  characterPrompt: '캐릭터 프롬프트',
  characterUC: '캐릭터 네거티브',
  backgroundPrompt: '배경 프롬프트',
};

interface Hit {
  group: 'scenes' | 'presets' | 'pieces' | 'character_presets';
  /** 범위별 「몇 개에서」를 세는 대상 열쇠 */
  owner: string;
  tool: 'scene_prompt_edit' | 'preset_edit' | 'piece_edit' | 'character_preset_write' | null;
  where: Where;
  revision: () => string;
  text: string;
  hit: FieldHit;
  extra?: Record<string, unknown>;
}

/** 씬 보기 — 쓰기를 막고, 변형 씬의 사전 세팅은 읽기 도구와 같은 toJSON 사본으로 보인다. */
function readOnlySceneView(scene: AgentSceneView): AgentSceneView {
  let plain: unknown;
  let loaded = false;
  const presetPlain = () => {
    if (!loaded) {
      loaded = true;
      plain = scene.preset ? plainOfWorkflowObject(scene.preset) : scene.preset;
    }
    return plain;
  };
  const deny = () => {
    throw new Error('찾기용 씬 보기는 읽기 전용입니다.');
  };
  return new Proxy(scene, {
    get: (target, key) => (key === 'preset' && scene.type === 'inpaint' ? presetPlain() : Reflect.get(target, key, target)),
    set: deny,
    deleteProperty: deny,
    defineProperty: deny,
  });
}

type SpotPart = Omit<SceneEditSpot, 'type' | 'name' | 'target'>;

const indexesOf = (list: unknown): number[] => (Array.isArray(list) ? list.map((_, i) => i) : []);

/** scene_prompt_edit target 하나의 후보 자리(넉넉하게 — 고칠 수 있는지는 sceneEditTextAt 이 scene_prompt_edit 와 같은 판정으로 거른다). */
function spotsFor(target: SceneEditTarget, scene: AgentSceneView, deps: AgentReadDeps): SpotPart[] {
  const slots = scene.slots ?? [];
  const pieces = slots.reduce<{ column: number; row: number }[]>(
    (acc, slot, column) => acc.concat(slot.map((_, row) => ({ column, row }))),
    [],
  );
  switch (target) {
    case 'piece_prompt':
      // 조각이 없는 조합 — 변형 씬은 preset.prompt 한 조각(열 0·행 0)으로 본다(scene_prompt_edit 와 같음, 생성 씬은 거기서 거부)
      return slots.length === 0 ? [{ column: 0, row: 0 }] : pieces;
    case 'piece_enabled':
      return []; // 켬끔 — 글이 아님
    case 'piece_character':
      return pieces.reduce<SpotPart[]>(
        (acc, p) => acc.concat(indexesOf(slots[p.column][p.row]?.characterPrompts).map((index) => ({ ...p, index }))),
        [],
      );
    case 'scene_negative':
    case 'scene_character_negative':
      return [{}];
    case 'character_prompt':
    case 'character_negative': {
      const list = scene.type === 'scene' ? scene.sceneCharacterPrompts : (scene.preset as any)?.characterPrompts;
      return indexesOf(list).map((index) => ({ index }));
    }
    case 'preset_field': {
      if (scene.type !== 'inpaint') return [];
      const def = deps.workflowDef(scene.workflowType ?? '');
      return (def?.presetVars ?? []).map((v) => ({ field: v.name }));
    }
    default: {
      const never: never = target;
      return never;
    }
  }
}

/** 씬 하나의 「scene_prompt_edit 가 고칠 수 있는 글」 — 자리와 글(SCENE_EDIT_TARGETS 순서, 그 안에서 열·행·번호 순서). */
export function sceneSearchFields(scene: AgentSceneView, deps: AgentReadDeps): { spot: SceneEditSpot; text: string }[] {
  const view = readOnlySceneView(scene);
  return SCENE_EDIT_TARGETS.reduce<{ spot: SceneEditSpot; text: string }[]>((acc, target) => {
    const found = spotsFor(target, view, deps)
      .map((part) => ({ type: scene.type, name: scene.name, target, ...part }) as SceneEditSpot)
      .map((spot) => ({ spot, text: sceneEditTextAt(view, spot, deps) }))
      .filter((x): x is { spot: SceneEditSpot; text: string } => x.text !== undefined);
    return acc.concat(found);
  }, []);
}

function sceneHits(session: AgentSessionView, deps: AgentReadDeps, input: PromptHitRange, m: Matcher): Hit[] {
  const types: readonly ('scene' | 'inpaint')[] = input.type ? [input.type] : ['scene', 'inpaint'];
  const names = input.sceneNames;
  return types.reduce<Hit[]>((acc, type) => {
    const all = Array.from((type === 'scene' ? session.scenes : session.inpaints).values());
    const list = names ? all.filter((s) => names.includes(s.name)) : all;
    return list.reduce<Hit[]>((inner, scene) => {
      const revision = lazy(() => revisionOfScene(session, scene));
      const hits = sceneSearchFields(scene, deps)
        .map(({ spot, text }) => ({ spot, text, hit: m.hitIn(text) }))
        .filter((x): x is { spot: SceneEditSpot; text: string; hit: FieldHit } => x.hit !== undefined)
        .map(
          (x): Hit => ({
            group: 'scenes',
            owner: `${type}\u0000${scene.name}`,
            tool: 'scene_prompt_edit',
            where: { kind: 'scene', ...x.spot },
            revision,
            text: x.text,
            hit: x.hit,
          }),
        );
      return inner.concat(hits);
    }, acc);
  }, []);
}

/** preset_read 의 prompts 한 칸 → (자리 꼬리, 글) 목록. 캐릭터 목록은 캐릭터마다 prompt·uc 두 칸. */
function presetEntryTexts(entry: Record<string, any>): { index?: number; part?: 'prompt' | 'uc'; text: string }[] {
  if (entry.kind === 'characters') {
    const chars: any[] = Array.isArray(entry.characters) ? entry.characters : [];
    return chars.reduce<{ index?: number; part?: 'prompt' | 'uc'; text: string }[]>(
      (acc, c) =>
        acc.concat([
          { index: c.index, part: 'prompt', text: String(c.prompt ?? '') },
          { index: c.index, part: 'uc', text: String(c.uc ?? '') },
        ]),
      [],
    );
  }
  return [{ text: String(entry.value ?? '') }];
}

function presetHits(session: AgentSessionView, deps: AgentReadDeps, m: Matcher): Hit[] {
  const workflows = workflowsOf(session, deps).filter((w) => {
    const def = deps.workflowDef(w.type);
    return !!def && !def.i2i; // 변형 작업 종류는 사전 세팅이 씬마다(scene_prompt_edit 쪽에서 찾음)
  });
  const sel = session.selectedWorkflow;
  // 추가 프롬프트(session)는 프로젝트에 하나 — 지금 고른 작업 종류에 그 칸이 있으면 거기, 없으면 칸이 있는 첫 작업 종류에 한 번만
  const hasExtra = (type: string) => {
    const r = resolvePresetTarget(session, deps, { workflow: type, name: undefined });
    return r.ok && promptFieldsOf(r.target.def, r.target.presetPlain, r.target.sharedPlain, session.extraPrompt).prompts.some((p) => p.source === 'session');
  };
  const extraOwner =
    sel && workflows.some((w) => w.type === sel.workflowType) && hasExtra(sel.workflowType)
      ? sel.workflowType
      : workflows.map((w) => w.type).find(hasExtra);

  const hitsOf = (t: PresetTarget, sources: readonly ('preset' | 'shared' | 'session')[]): Hit[] => {
    const revision = lazy(() => presetRevisionOfTarget(session, t));
    const presetName = t.presetPlain ? t.presetName ?? null : null;
    const { prompts } = promptFieldsOf(t.def, t.presetPlain, t.sharedPlain, session.extraPrompt);
    return prompts
      .filter((p) => sources.includes(p.source as 'preset'))
      .reduce<Hit[]>((acc, p) => {
        const source = p.source as 'preset' | 'shared' | 'session';
        const field = String(p.field);
        const hits = presetEntryTexts(p as Record<string, any>)
          .map((x) => ({ ...x, hit: m.hitIn(x.text) }))
          .filter((x) => x.hit !== undefined)
          .map(
            (x): Hit => ({
              group: 'presets',
              // 공용 값·추가 프롬프트는 프리셋 하나에 속하지 않는다 — 「몇 개에서」는 그 칸의 주인으로 센다
              owner: source === 'preset' ? `${t.type}\u0000${presetName ?? ''}` : source === 'shared' ? `${t.type}\u0000(shared)` : '(session)',
              tool: 'preset_edit',
              where: {
                kind: 'preset',
                workflow: t.type,
                presetName,
                source,
                field,
                ...(x.index !== undefined ? { index: x.index, part: x.part } : {}),
              },
              revision,
              text: x.text,
              hit: x.hit as FieldHit,
              extra: { label: String(p.label ?? field) },
            }),
          );
        return acc.concat(hits);
      }, []);
  };

  return workflows.reduce<Hit[]>((acc, w) => {
    const first = resolvePresetTarget(session, deps, { workflow: w.type, name: undefined });
    if (!first.ok) return acc;
    const base = first.target;
    // 프리셋 값은 프리셋마다, 공용 값·추가 프롬프트는 그 작업 종류의 기본 대상(이름 생략 = 지금 고른 것·첫 프리셋)에 한 번
    const perPreset = base.names.reduce<Hit[]>((inner, name) => {
      const r = name === base.presetName ? first : resolvePresetTarget(session, deps, { workflow: w.type, name });
      return r.ok ? inner.concat(hitsOf(r.target, ['preset'])) : inner;
    }, []);
    const noPresets = base.names.length === 0 ? hitsOf(base, ['preset']) : [];
    const common = hitsOf(base, w.type === extraOwner ? ['shared', 'session'] : ['shared']);
    return acc.concat(perPreset, noPresets, common);
  }, []);
}

function pieceHits(session: AgentSessionView, deps: AgentReadDeps, m: Matcher): Hit[] {
  const local = session.library;
  const global = deps.globalPieceLibrary();
  const project = { id: session.id, name: session.name };
  const entries = (map: ReadonlyMap<string, AgentPieceLibraryView> | undefined): [string, AgentPieceLibraryView][] =>
    map ? Array.from(map.entries()) : [];
  const items = pieceItems('project', entries(local), local, global).concat(pieceItems('global', entries(global), local, global));
  const revisions: Record<string, () => string> = Object.create(null);
  const revisionOf = (scope: 'project' | 'global', group: string) => {
    const key = `${scope}\u0000${group}`;
    if (!revisions[key]) {
      revisions[key] = lazy(() => pieceGroupRevision(project, scope, group, scope === 'project' ? local?.get(group) : global.get(group)));
    }
    return revisions[key];
  };
  return items
    .map((p, at) => ({ p, at, hit: m.hitIn(p.prompt) }))
    .filter((x) => x.hit !== undefined)
    .map(({ p, at, hit }): Hit => {
      // piece_edit 는 이 프로젝트의 조각만, 같은 이름이면 그룹의 앞 것만 고친다(뒤의 같은 이름 조각 = 가려짐)
      const editable = p.scope === 'project' && !p.shadowed;
      return {
        group: 'pieces',
        // 같은 그룹에 같은 이름의 조각이 여럿일 수 있어 「몇 개에서」는 목록 자리로 센다
        owner: `piece\u0000${at}`,
        tool: editable ? 'piece_edit' : null,
        where: { kind: 'piece', scope: p.scope, group: p.group, name: p.name, reference: p.reference },
        revision: revisionOf(p.scope, p.group),
        text: p.prompt,
        hit: hit as FieldHit,
        extra: {
          editable,
          ...(p.shadowed ? { shadowed: true } : {}),
          ...(p.multi ? { multi: true } : {}),
        },
      };
    });
}

/** 이 프로젝트 캐릭터 프리셋의 세 글 칸(목록 순서 → 칸 순서). 번호는 character_preset_write 의 목록 번호 하나. */
function characterPresetHits(session: AgentSessionView, m: Matcher): Hit[] {
  const entries = session.characterPresets ? Array.from(session.characterPresets.entries()) : [];
  const revision = lazy(() => characterPresetRevisionOf(session));
  return entries.reduce<Hit[]>((acc, [name, p]) => {
    const hits = CHARACTER_PRESET_SEARCH_FIELDS.map((field) => {
      const v = (p as unknown as Record<string, unknown> | undefined)?.[field];
      return { field, text: typeof v === 'string' ? v : '' };
    })
      .map((x) => ({ ...x, hit: m.hitIn(x.text) }))
      .filter((x) => x.hit !== undefined)
      .map(
        (x): Hit => ({
          group: 'character_presets',
          owner: `character\u0000${name}`,
          tool: 'character_preset_write',
          where: { kind: 'character_preset', name, field: x.field },
          revision,
          text: x.text,
          hit: x.hit as FieldHit,
          extra: { label: CHARACTER_PRESET_FIELD_LABEL[x.field] },
        }),
      );
    return acc.concat(hits);
  }, []);
}

// ── 4. 결과 ──

/** 찾은 곳 앞뒤 문맥(짧게 — 칸의 글 전체를 싣지 않는다). 잘린 쪽에는 … */
export function contextOf(text: string, start: number, end: number) {
  const from = Math.max(0, start - PROMPT_SEARCH_CONTEXT_CHARS);
  const to = Math.min(text.length, end + PROMPT_SEARCH_CONTEXT_CHARS);
  return {
    before: (from > 0 ? '…' : '') + text.slice(from, start),
    match: text.slice(start, end),
    after: text.slice(end, to) + (to < text.length ? '…' : ''),
  };
}

function itemOf(h: Hit) {
  return {
    tool: h.tool,
    where: h.where,
    revision: h.revision(),
    count: h.hit.count,
    context: contextOf(h.text, h.hit.start, h.hit.end),
    ...(h.hit.commentCount > 0 ? { inComment: h.hit.commentCount } : {}),
    ...(h.extra ?? {}),
  };
}

const distinct = (list: readonly string[]) => list.filter((x, i) => list.indexOf(x) === i).length;

export const PROMPT_SEARCH_NOTE =
  'where = tool에 적힌 쓰기 도구의 입력(scene_prompt_edit: edits 항목의 type·name·target·column·row·index·field / preset_edit: workflow·name(= presetName, null이면 생략)과 edits 항목의 source·field·index·part / piece_edit: edit_piece의 group·name / character_preset_write: presets 항목의 name과 그 칸). revision은 그대로 넣고 text에는 그 칸의 새 글 전체를 쓸 것. context는 찾은 곳 앞뒤 일부이니 칸 전체는 scene_read(names)·preset_read·piece_list로 읽을 것. count = 그 칸에서 찾은 횟수(context는 첫 곳). tool이 null이면 편집할 도구 없음(전역 조각·가려진 조각).';

/** 찾는 범위(prompt_search 의 scope·type + prompt_replace 의 씬 이름 좁히기) */
export interface PromptHitRange {
  scope: PromptSearchScope;
  type: 'scene' | 'inpaint' | undefined;
  /** 있으면 이 이름의 씬만(type 과 함께 — 사전 세팅·조각에는 영향 없음) */
  sceneNames?: readonly string[];
}

/**
 * 범위 안의 찾은 칸 전부(씬 → 사전 세팅 → 조각 순서, 결과 순서와 같음). prompt_search 와 prompt_replace(A4 파트 7)가 같은 함수를 쓴다 —
 * 찾는 범위·일치 규칙·순서가 한 벌.
 */
export function collectPromptHits(session: AgentSessionView, deps: AgentReadDeps, range: PromptHitRange, m: Matcher): PromptHit[] {
  const { scope } = range;
  return ([] as Hit[])
    .concat(scope === 'all' || scope === 'scenes' ? sceneHits(session, deps, range, m) : [])
    .concat(scope === 'all' || scope === 'presets' ? presetHits(session, deps, m) : [])
    .concat(scope === 'all' || scope === 'pieces' ? pieceHits(session, deps, m) : [])
    .concat(scope === 'all' || scope === 'character_presets' ? characterPresetHits(session, m) : []);
}

export async function promptSearch(input: PromptSearchInput, deps: AgentReadDeps): Promise<AgentToolResult> {
  const session = deps.getSession();
  if (!session) throw new ActionInputError(NO_PROJECT);
  const m = matcherOf(input.query, input.match, input.comments);
  const { scope } = input;
  const hits = collectPromptHits(session, deps, input, m);
  const summaryOf = (group: Hit['group'], unit: string) => {
    const list = hits.filter((h) => h.group === group);
    return { results: list.length, [unit]: distinct(list.map((h) => h.owner)) };
  };
  const summary = {
    ...(scope === 'all' || scope === 'scenes' ? { scenes: summaryOf('scenes', 'scenes') } : {}),
    ...(scope === 'all' || scope === 'presets' ? { presets: summaryOf('presets', 'presets') } : {}),
    ...(scope === 'all' || scope === 'pieces' ? { pieces: summaryOf('pieces', 'pieces') } : {}),
    ...(scope === 'all' || scope === 'character_presets' ? { characterPresets: summaryOf('character_presets', 'presets') } : {}),
  };
  if (input.countOnly) {
    return okResult({
      project: session.name,
      query: input.query,
      match: input.match,
      scope,
      ...(input.type ? { type: input.type } : {}),
      total: hits.length,
      matches: hits.reduce((n, h) => n + h.hit.count, 0),
      summary,
    }).result;
  }
  const page = hits.slice(input.offset, input.offset + input.limit);
  const nextOffset = input.offset + page.length < hits.length ? input.offset + page.length : null;
  const { result, bytes } = okResult({
    project: session.name,
    query: input.query,
    match: input.match,
    scope,
    ...(input.type ? { type: input.type } : {}),
    total: hits.length,
    matches: hits.reduce((n, h) => n + h.hit.count, 0),
    summary,
    offset: input.offset,
    nextOffset,
    items: page.map(itemOf),
    note: hits.length === 0 ? PROMPT_SEARCH_EMPTY_NOTE : PROMPT_SEARCH_NOTE,
  });
  if (bytes > AGENT_RESULT_MAX_BYTES) return pageTooLarge(bytes, input.limit, input.offset);
  return result;
}

export const PROMPT_SEARCH_EMPTY_NOTE =
  "찾지 못했습니다. match 'tag'는 구획 하나가 통째로 같아야 걸립니다 — 글 일부로 찾으려면 match 'text'. 태그 사전에서 태그를 찾는 것은 tag_search입니다.";

// ── 5. 행동 정의 ──

/** comments 입력 칸(두 도구 공용) */
export const COMMENTS_INPUT_SCHEMA = {
  type: 'boolean',
  description: "##주석## 안도 볼지. 생략 = 'text'는 봄·'tag'는 안 봄.",
} as const;

export const PROMPT_SEARCH_DESCRIPTION =
  '어떤 말이 쓰인 프롬프트 칸 찾기. scope 생략 = 전부(씬·프로젝트 사전 세팅·조각·캐릭터 프리셋), type 생략 = 생성·변형 씬 모두. match: text(기본) = 부분 일치, tag = 쉼표로 나눈 구획이 통째로 같음(가중치·괄호·밑줄 무시). 결과의 where·revision은 쓰기 도구 입력에 그대로 사용. count_only: true = 개수만. 모두 바꾸기는 prompt_replace, 태그 사전은 tag_search.';

export const PROMPT_SEARCH_DEF: ActionDef<PromptSearchInput, AgentToolResult, AgentReadDeps> = {
  name: 'prompt_search',
  title: '프롬프트 찾기',
  description: PROMPT_SEARCH_DESCRIPTION,
  kind: 'read',
  inputSchema: {
    type: 'object',
    properties: {
      query: {
        type: 'string',
        minLength: 1,
        maxLength: PROMPT_SEARCH_QUERY_MAX_LENGTH,
      },
      match: {
        type: 'string',
        enum: [...MATCHES],
      },
      scope: {
        type: 'string',
        enum: [...SCOPES],
      },
      type: {
        type: 'string',
        enum: ['scene', 'inpaint'],
      },
      offset: { type: 'integer', minimum: 0 },
      limit: {
        type: 'integer',
        minimum: 1,
        maximum: PROMPT_SEARCH_MAX_LIMIT,
      },
      comments: COMMENTS_INPUT_SCHEMA,
      count_only: { type: 'boolean' },
    },
    required: ['query'],
    additionalProperties: false,
  },
  parse: parsePromptSearch,
  humanConfirm: false,
  recovery: 'none-needed',
  available: () => true,
  describe: () => '프롬프트 찾기 읽기',
  run: (input, ctx) => promptSearch(input, ctx.deps),
};
