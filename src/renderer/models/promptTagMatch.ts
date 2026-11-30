/**
 * 태그 통째 일치·알맹이 치환의 순수 규칙(2026-11-30 A4 파트 8). 화면의 찾기(「이 칸에서 찾기」 검색 줄·「찾기 및 변환」 창의
 * 「정확 일치」)와 AI 에이전트의 prompt_search·prompt_replace(match 'tag')가 같은 함수를 쓴다.
 *
 *  · 구획 = 쉼표·줄바꿈으로 나눈 한 칸. {a|b} 무작위 묶음 안의 쉼표는 나누지 않고, 대안마다 다시 본다(PromptService.expandInlineRandom 과 같은 규칙).
 *  · 비교 = 장식(앞뒤 공백·가중치 `N::…::`·강조 괄호 `{ }` `[ ]`·`artist:` 접두)을 벗긴 알맹이를 밑줄 = 공백·연속 공백 하나로 다듬어 비교.
 *    대소문자는 caseSensitive 가 거짓이면 무시(에이전트·작성 방식 검사의 열쇠와 같음).
 *    `artist:이름` 으로 찾으면 접두가 있는 구획만, 이름만 쓰면 접두와 무관. 조각 참조(<그룹.이름>)는 알맹이가 글자 그대로 같은 구획.
 *  · 주석(##…##): includeComments 가 거짓이면 주석 안은 보지 않는다(주석 전체를 같은 길이의 공백으로 가린 글에서 구획을 나눔 — 종전 그대로).
 *    참이면 주석 기호(##)만 빼고 그 안의 글도 같은 규칙으로 본다(주석 기호 자체는 태그가 아니고, 주석의 시작·끝은 구획 경계 —
 *    기호를 같은 길이의 쉼표로 바꾼 글에서 나눔). 두 경우 모두 원문 오프셋이 그대로다.
 *  · 치환 = 알맹이만 바꾸고 장식은 그대로(`{{smile}}` → `{{grin}}`). 자리에 `artist:` 접두가 있으면 접두는 원문 그대로 두고 이름만.
 *
 * 작성 방식 검사의 구획 단어(promptCheckTerms)도 여기로 옮겼다(agent/promptStyleCheck 가 다시 내보냄 — 화면 모듈이 에이전트 폴더를
 * 불러오지 않게). 이 모듈은 artistTags·promptCommentSyntax 만 불러온다(순수 — agentGuard 의 순수 모듈 목록).
 */

import {
  hasArtistPrefix,
  parsePromptSegment,
  splitPromptSegments,
  stripArtistPrefix,
} from './artistTags';
import { promptCommentRanges, stripPromptComments } from './promptCommentSyntax';
import type { PromptCommentRange } from './promptCommentSyntax';

// ── 1. 인라인 무작위 {a|b} 펼치기(작성 방식 검사에서 옮김 — 뜻은 그대로) ──
// 규칙은 PromptService.expandInlineRandom 과 같다: 맨 위 깊이에 | 가 있는 {…} 만 무작위, 없으면 강조 괄호(안쪽은 다시 본다),
// 닫히지 않은 { 부터는 글자 그대로, 고른 대안은 trim. PromptService 는 backend 를 끌어오므로 import 하지 않고 같은 규칙으로 읽는다.

/** 한 구획 안 인라인 무작위의 조합을 전부 펼치는 상한. 넘으면 대안마다 한 번씩만 나오게 펼친다. */
const INLINE_RANDOM_FULL_LIMIT = 64;

interface InlineChoice {
  alts: InlineNode[][];
}
type InlineNode = string | InlineChoice;

function parseInline(value: string): InlineNode[] {
  let out: InlineNode[] = [];
  let buf = '';
  const flush = () => {
    if (buf) out = out.concat([buf]);
    buf = '';
  };
  for (let index = 0; index < value.length; index++) {
    if (value[index] !== '{') {
      buf += value[index];
      continue;
    }
    let depth = 1;
    let closeIndex = -1;
    let separators: number[] = [];
    for (let cursor = index + 1; cursor < value.length; cursor++) {
      const char = value[cursor];
      if (char === '{') depth++;
      else if (char === '}') {
        depth--;
        if (depth === 0) {
          closeIndex = cursor;
          break;
        }
      } else if (char === '|' && depth === 1) {
        separators = separators.concat([cursor]);
      }
    }
    if (closeIndex < 0) {
      buf += value.slice(index);
      break;
    }
    const inner = value.slice(index + 1, closeIndex);
    if (separators.length === 0) {
      buf += '{';
      flush();
      out = out.concat(parseInline(inner));
      buf = '}';
    } else {
      flush();
      const bounds = [index].concat(separators, [closeIndex]);
      const alts = bounds
        .slice(0, -1)
        .map((b, i) => parseInline(value.slice(b + 1, bounds[i + 1]).trim()));
      out = out.concat([{ alts }]);
    }
    index = closeIndex;
  }
  flush();
  return out;
}

/** 노드 목록을 쉼표·줄바꿈(무작위 묶음 바깥의 것만)에서 나눈다. */
function splitInlineSegments(nodes: InlineNode[]): InlineNode[][] {
  let segments: InlineNode[][] = [[]];
  for (const node of nodes) {
    if (typeof node !== 'string') {
      segments = segments.slice(0, -1).concat([segments[segments.length - 1].concat([node])]);
      continue;
    }
    const pieces = node.split(/[,\n]/);
    pieces.forEach((piece, i) => {
      if (i > 0) segments = segments.concat([[]]);
      if (piece) {
        segments = segments.slice(0, -1).concat([segments[segments.length - 1].concat([piece])]);
      }
    });
  }
  return segments;
}

/** 무작위 묶음을 모두 풀어 낸 글의 후보들. 조합이 상한을 넘으면 대안마다 한 번씩(나머지는 첫 대안). */
function inlineVariants(nodes: InlineNode[]): string[] {
  const groups = nodes.filter((n): n is InlineChoice => typeof n !== 'string');
  if (groups.length === 0) return [nodes.join('')];
  const options = groups.map((g) =>
    Array.from(new Set(g.alts.flatMap((a) => inlineVariants(a)))),
  );
  const total = options.reduce((acc, o) => acc * Math.max(1, o.length), 1);
  let picks: string[][];
  if (total <= INLINE_RANDOM_FULL_LIMIT) {
    picks = options.reduce<string[][]>(
      (acc, opts) => acc.flatMap((p) => opts.map((o) => p.concat([o]))),
      [[]],
    );
  } else {
    const base = options.map((o) => o[0] ?? '');
    picks = [base].concat(
      options.flatMap((opts, gi) =>
        opts.slice(1).map((o) => base.map((b, i) => (i === gi ? o : b))),
      ),
    );
  }
  return Array.from(
    new Set(
      picks.map((pick) => {
        let gi = 0;
        return nodes
          .map((n) => {
            if (typeof n === 'string') return n;
            const v = pick[gi];
            gi += 1;
            return v;
          })
          .join('');
      }),
    ),
  );
}

// ── 2. 구획 → 검사 단어(작성 방식 검사에서 옮김 — 뜻은 그대로) ──

export interface PromptCheckTerm {
  /** 비교·캐시 열쇠: 소문자, 밑줄→공백, 연속 공백 하나, artist: 는 'artist:' 접두. */
  key: string;
  /** 장식을 벗긴 알맹이(쓴 그대로). */
  text: string;
  /** 사전에 물을 이름(artist: 를 뗀 것). */
  name: string;
  artist: boolean;
}

/** 밑줄 = 공백·연속 공백 하나(대소문자는 그대로) */
function spaceTagName(name: string): string {
  return name.trim().replace(/_/g, ' ').replace(/\s+/g, ' ');
}

function normalizeTagName(name: string): string {
  return name.trim().toLowerCase().replace(/_/g, ' ').replace(/\s+/g, ' ');
}

/** 구획 하나 → 검사 단어. 빈 구획·조각 참조(<…>)·| 가 든 구획(교차 기호·옛 무작위)은 undefined. */
function termOfSegment(segment: string): PromptCheckTerm | undefined {
  const core = parsePromptSegment(segment).core.trim();
  if (!core) return undefined;
  if (core.includes('|')) return undefined;
  if (core.startsWith('<')) return undefined;
  const artist = hasArtistPrefix(core);
  const name = (artist ? stripArtistPrefix(core) : core).trim();
  if (!name) return undefined;
  const key = (artist ? 'artist:' : '') + normalizeTagName(name);
  return { key, text: core, name, artist };
}

/**
 * 글 하나의 검사 단어(나온 순서, 중복 포함). 주석은 걷고 본다. 무작위 묶음은 대안 각각의 단어를 담되,
 * 같은 바깥 구획에서 대안 조합 때문에 겹친 단어는 한 번만 센다.
 */
export function promptCheckTerms(text: string): PromptCheckTerm[] {
  const segments = splitInlineSegments(parseInline(stripPromptComments(text)));
  return segments.flatMap((nodes) => {
    const seen = new Set<string>();
    return inlineVariants(nodes)
      .flatMap((v) => splitPromptSegments(v))
      .map(termOfSegment)
      .filter((t): t is PromptCheckTerm => {
        if (!t || seen.has(t.key)) return false;
        seen.add(t.key);
        return true;
      });
  });
}

// ── 3. 찾는 말(태그 하나 또는 조각 참조 하나) ──

/** 태그 통째 일치의 찾는 말: 구획 단어 하나(같은 단어 판정 same) 또는 조각 참조 하나(참조 구획 판정 isRef). */
export type PromptTagQuery =
  | { kind: 'term'; term: PromptCheckTerm; same: (t: PromptCheckTerm) => boolean }
  | { kind: 'ref'; ref: string; isRef: (seg: string) => boolean };

/** 찾는 말을 태그 하나로 읽지 못한 까닭 — segments = 쉼표·줄바꿈이 있음, not-tag = 비었거나 {a|b}·| 가 든 말 */
export type PromptTagQueryResult =
  | { ok: true; query: PromptTagQuery }
  | { ok: false; reason: 'segments' | 'not-tag' };

/** 같은 단어 판정에 쓰는 이름 — 대소문자를 가리지 않으면 열쇠(소문자), 가리면 밑줄·공백만 다듬은 이름 */
function termNameOf(t: PromptCheckTerm, caseSensitive: boolean): string {
  if (caseSensitive) return spaceTagName(t.name);
  return t.artist ? t.key.slice('artist:'.length) : t.key;
}

/** 같은 단어 판정 — artist: 로 찾으면 작가 접두가 있는 구획만, 아니면 접두와 무관하게 이름으로. */
function sameTermAs(term: PromptCheckTerm, caseSensitive: boolean): (t: PromptCheckTerm) => boolean {
  const name = termNameOf(term, caseSensitive);
  return (t: PromptCheckTerm) => termNameOf(t, caseSensitive) === name && (!term.artist || t.artist);
}

/** 조각 참조 판정 — 장식을 벗긴 알맹이가 그 참조와 글자 그대로 같은 구획 */
function isRefSegment(ref: string): (seg: string) => boolean {
  return (seg: string) => parsePromptSegment(seg).core.trim() === ref;
}

/** 찾는 말을 태그 하나(또는 조각 참조 하나)로 읽는다. caseSensitive 가 참이면 대소문자를 가려 비교한다(기본 무시). */
export function parsePromptTagQuery(query: string, caseSensitive = false): PromptTagQueryResult {
  if (/[,\n]/.test(query)) return { ok: false, reason: 'segments' };
  const core = parsePromptSegment(query).core.trim();
  if (core.startsWith('<') && core.endsWith('>') && core.length > 2) {
    return { ok: true, query: { kind: 'ref', ref: core, isRef: isRefSegment(core) } };
  }
  const terms = promptCheckTerms(query);
  if (terms.length !== 1) return { ok: false, reason: 'not-tag' };
  return { ok: true, query: { kind: 'term', term: terms[0], same: sameTermAs(terms[0], caseSensitive) } };
}

// ── 4. 주석 가리기(오프셋 그대로) ──

/** 짝이 맞는 주석들의 기호(여는 ##·닫는 ##) 자리 */
function commentMarkerRanges(text: string): PromptCommentRange[] {
  return promptCommentRanges(text).reduce<PromptCommentRange[]>(
    (acc, r) => acc.concat([{ start: r.start, end: r.start + 2 }, { start: r.end - 2, end: r.end }]),
    [],
  );
}

/** 주어진 범위를 같은 길이의 fill 로 가린 글(오프셋 그대로 — 쉼표·괄호가 가린 자리에 있어도 구획·묶음을 나누지 않게). */
function maskRanges(text: string, ranges: readonly PromptCommentRange[], fill = ' '): string {
  const out = ranges.reduce(
    (acc, r) => ({ s: acc.s + text.slice(acc.prev, r.start) + fill.repeat(r.end - r.start), prev: r.end }),
    { s: '', prev: 0 },
  );
  return out.s + text.slice(out.prev);
}

/**
 * 일치를 볼 때 막는 자리 — 주석을 보지 않으면 주석 전체, 주석도 보면 주석 기호(##)만. 알맹이가 이 자리에 걸치면 그 구획은
 * 깔끔하게 바꿀 수 없다(찾기에서도 빼고, 에이전트 치환은 거부 사유).
 */
export function promptMatchBlockedRanges(text: string, includeComments: boolean): PromptCommentRange[] {
  return includeComments ? commentMarkerRanges(text) : promptCommentRanges(text);
}

/**
 * 주석 기호(##)를 같은 길이의 쉼표로 바꾼 글 — 주석 안의 글도 태그로 보되, 주석의 시작·끝을 구획 경계로 본다(오프셋 그대로).
 * 예: `smile ##메모##` 는 구획 `smile`·`메모` 로, `##smile, grin##` 은 `smile`·`grin` 으로 나뉜다(주석 기호 자체는 태그가 아님).
 */
export function unwrapPromptCommentMarkers(text: string): string {
  return maskRanges(text, commentMarkerRanges(text), ',');
}

/**
 * 일치를 보는 글(오프셋 그대로)과 막는 자리 — 주석을 보지 않으면 주석 전체를 공백으로(종전 그대로 — 구획을 나누지 않음),
 * 보면 주석 기호만 쉼표로(주석의 안팎이 서로 다른 구획).
 */
function matchView(text: string, includeComments: boolean): { masked: string; blocked: PromptCommentRange[] } {
  const blocked = promptMatchBlockedRanges(text, includeComments);
  return { masked: maskRanges(text, blocked, includeComments ? ',' : ' '), blocked };
}

/**
 * 글자(부분) 찾기에서 주석을 보지 않을 때 쓰는 글 — 주석 범위를 찾는 말에 들 수 없는 글자(\u0000)로 가린다(오프셋 그대로).
 * 주석에 걸치는 일치가 생기지 않는다.
 */
export function maskPromptCommentsForTextFind(text: string): string {
  return maskRanges(text, promptCommentRanges(text), '\u0000');
}

// ── 5. 구획·묶음 경계 ──

interface InlineGroup {
  /** 여는 { 위치 */
  start: number;
  /** 닫는 } 위치 */
  end: number;
  /** 맨 위 깊이의 | 위치 */
  seps: number[];
}

/**
 * 맨 바깥의 무작위 묶음({a|b}) 위치 — parseInline(= PromptService.expandInlineRandom)과 같은 규칙: 맨 위 깊이에 | 가 있는
 * {…} 만 무작위, 없으면 강조 괄호(안쪽을 다시 봄), 닫히지 않은 { 부터는 글자 그대로. 묶음 안의 묶음은 대안을 다시 볼 때 본다.
 */
function inlineGroups(masked: string): InlineGroup[] {
  let out: InlineGroup[] = [];
  for (let i = 0; i < masked.length; i++) {
    if (masked[i] !== '{') continue;
    let depth = 1;
    let close = -1;
    let seps: number[] = [];
    for (let c = i + 1; c < masked.length; c++) {
      const ch = masked[c];
      if (ch === '{') depth++;
      else if (ch === '}') {
        depth--;
        if (depth === 0) {
          close = c;
          break;
        }
      } else if (ch === '|' && depth === 1) seps = seps.concat([c]);
    }
    if (close < 0) break;
    if (seps.length === 0) continue; // 강조 괄호 — 안쪽을 이어서 본다
    out = out.concat([{ start: i, end: close, seps }]);
    i = close;
  }
  return out;
}

/** 쉼표·줄바꿈 구획의 범위 [a, b) — skip(p) 가 참인 자리의 구분자는 나누지 않는다. */
function segmentBounds(masked: string, skip: (p: number) => boolean): [number, number][] {
  let out: [number, number][] = [];
  let a = 0;
  for (let i = 0; i < masked.length; i++) {
    if ((masked[i] === ',' || masked[i] === '\n') && !skip(i)) {
      out = out.concat([[a, i]]);
      a = i + 1;
    }
  }
  return out.concat([[a, masked.length]]);
}

/** 알맹이 자리(구획 안의 상대 위치) — 가린 구획으로 장식을 벗겨 잰다 */
function coreSpan(segMasked: string): [number, number] {
  const p = parsePromptSegment(segMasked);
  const cs = p.leading.length + p.weightPrefix.length + p.open.length;
  return [cs, cs + p.core.length];
}

const overlaps = (ranges: readonly PromptCommentRange[], s: number, e: number) =>
  ranges.some((r) => r.start < e && r.end > s);

// ── 6. 찾기(원문 오프셋 범위) — 화면의 「정확 일치」 ──

export interface PromptTagRange {
  start: number;
  end: number;
}

/**
 * 글에서 찾는 말과 통째로 같은 구획들의 **알맹이 범위**(원문 오프셋, 앞에서부터). 화면의 「정확 일치」가 강조 표시·캐럿 이동·바꾸기에 쓴다.
 *  · 무작위 묶음 {a|b} 은 대안마다 다시 본다(대안 하나가 통째로 같으면 그 대안의 알맹이). 묶음 안팎에 걸친 말(예: {red|blue} hair 의
 *    red hair)은 찾지 않는다 — 에이전트 치환이 「깔끔하게 바꿀 수 없음」으로 거부하는 모양과 같다.
 *  · 알맹이가 막힌 자리(주석을 보지 않으면 주석, 보면 주석 기호)에 걸치면 뺀다.
 *  · 조각 참조는 쉼표·줄바꿈 구획에서(묶음을 가리지 않음 — 에이전트 찾기와 같음).
 */
export function promptTagMatchRanges(text: string, q: PromptTagQuery, includeComments: boolean): PromptTagRange[] {
  if (!text) return [];
  const { masked, blocked } = matchView(text, includeComments);
  let out: PromptTagRange[] = [];
  const take = (a: number, b: number) => {
    const [cs, ce] = coreSpan(masked.slice(a, b));
    if (ce <= cs || overlaps(blocked, a + cs, a + ce)) return;
    out = out.concat([{ start: a + cs, end: a + ce }]);
  };
  if (q.kind === 'ref') {
    for (const [a, b] of segmentBounds(masked, () => false)) {
      if (q.isRef(masked.slice(a, b))) take(a, b);
    }
    return out;
  }
  const walk = (lo: number, hi: number) => {
    const view = masked.slice(lo, hi);
    const groups = inlineGroups(view);
    const inGroup = (p: number) => groups.some((g) => p > g.start && p < g.end);
    for (const [a, b] of segmentBounds(view, inGroup)) {
      const mine = groups.filter((g) => g.start >= a && g.end < b);
      if (mine.length === 0) {
        if (promptCheckTerms(view.slice(a, b)).some(q.same)) take(lo + a, lo + b);
        continue;
      }
      for (const g of mine) {
        const cuts = [g.start].concat(g.seps, [g.end]);
        for (let k = 0; k < cuts.length - 1; k++) walk(lo + cuts[k] + 1, lo + cuts[k + 1]);
      }
    }
  };
  walk(0, masked.length);
  return out;
}

// ── 7. 셈과 첫 곳 — 에이전트 prompt_search 의 tag 방식 ──

/**
 * 원문에서 첫 일치 구획의 위치(문맥용). view(주석 처리를 마친 같은 길이의 글 또는 원문)를 쉼표·줄바꿈으로 나눈 구획마다
 * (주석 안에만 있는 구획은 건너뜀) 그 구획의 주석을 걷은 글로 found 를 물어, 처음 답이 나온 구획 안에서 그 글자의 위치를 찾는다.
 * 못 찾으면 글 전체에서 같은 글자, 그것도 없으면 맨 앞.
 */
function locateSegment(text: string, found: (segment: string) => string | undefined): { start: number; end: number } {
  const ranges = promptCommentRanges(text);
  const inComment = (a: number, b: number) => ranges.some((r) => a >= r.start && b <= r.end);
  let pos = 0;
  let fallback: string | undefined;
  for (const seg of splitPromptSegments(text)) {
    const at = pos;
    pos += seg.length + 1;
    if (!seg.trim() || inComment(at, at + seg.length)) continue;
    const written = found(stripPromptComments(seg));
    if (written === undefined) continue;
    fallback = fallback ?? written;
    const i = seg.indexOf(written);
    if (i >= 0) return { start: at + i, end: at + i + written.length };
  }
  if (fallback !== undefined) {
    const j = text.indexOf(fallback);
    if (j >= 0) return { start: j, end: j + fallback.length };
  }
  return { start: 0, end: 0 };
}

/**
 * 칸 하나에서 태그 통째 일치의 횟수와 첫 곳(에이전트 prompt_search 의 셈 — 작성 방식 검사와 같은 구획 단어로 센다:
 * 무작위 묶음의 대안 조합 때문에 한 구획에서 겹친 같은 단어는 한 번). includeComments 면 주석 기호만 빼고 주석 안의 글도 센다.
 */
export function promptTagHit(
  text: string,
  q: PromptTagQuery,
  includeComments = false,
): { count: number; start: number; end: number } | undefined {
  const view = includeComments ? unwrapPromptCommentMarkers(text) : text;
  if (q.kind === 'ref') {
    const count = splitPromptSegments(stripPromptComments(view)).filter(q.isRef).length;
    if (count === 0) return undefined;
    const loc = locateSegment(view, (seg) => (splitPromptSegments(seg).some(q.isRef) ? q.ref : undefined));
    return { count, ...loc };
  }
  const terms = promptCheckTerms(view).filter(q.same);
  if (terms.length === 0) return undefined;
  const loc = locateSegment(view, (seg) => promptCheckTerms(seg).find(q.same)?.text);
  return { count: terms.length, ...loc };
}

// ── 8. 알맹이 치환 ──

/** 알맹이를 바꾼 글. artist: 접두가 있던 자리는 그 접두를 그대로 두고 이름만(replacement 의 접두는 떼고). 조각 참조로 바꾸면 그대로. */
export function rewritePromptTagCore(core: string, rep: string): string {
  const r = rep.trim();
  if (r.startsWith('<')) return r;
  if (!hasArtistPrefix(core)) return r;
  // 접두 판정·떼기는 artistTags 의 단일 출처 — 자리의 접두 글자(대소문자·띄어쓰기)는 원문 그대로 둔다
  const c = core.trim();
  const prefix = c.slice(0, c.length - stripArtistPrefix(c).length);
  return prefix + (hasArtistPrefix(r) ? stripArtistPrefix(r) : r);
}

/** 깔끔하게 바꿀 수 없는 모양 — 알맹이 안의 주석 / 무작위 묶음과 주석이 한 구획 / 묶음 안팎에 걸친 일치 */
export type PromptTagReplaceProblem = {
  kind: 'comment-inside-tag' | 'comment-in-random' | 'across-random';
  segment: string;
};

/** 칸 하나를 바꾼 결과. first = 첫 바꾼 곳(원문 위치 → 새 글 위치, 표본 문맥용). problem 이면 text 는 원문, count 0. */
export interface PromptTagReplaceResult {
  text: string;
  count: number;
  first?: { start: number; end: number; newStart: number; newEnd: number };
  problem?: PromptTagReplaceProblem;
}

/** 구획들을 이어 붙이며 바꾼다(구분자는 원문 그대로). 문제가 생기면 그 자리에서 멈춘다. */
function joinSegments(
  text: string,
  bounds: readonly [number, number][],
  each: (a: number, b: number) => PromptTagReplaceResult,
): PromptTagReplaceResult {
  let out = '';
  let count = 0;
  let first: PromptTagReplaceResult['first'];
  for (let k = 0; k < bounds.length; k++) {
    const [a, b] = bounds[k];
    const r = each(a, b);
    if (r.problem) return { text, count: 0, problem: r.problem };
    if (r.first && !first) {
      first = { start: a + r.first.start, end: a + r.first.end, newStart: out.length + r.first.newStart, newEnd: out.length + r.first.newEnd };
    }
    out += r.text;
    count += r.count;
    if (k < bounds.length - 1) out += text[b];
  }
  return { text: out, count, ...(first ? { first } : {}) };
}

/**
 * 태그 하나 — 찾기의 셈(promptTagHit)과 같은 구획·같은 셈으로 알맹이를 바꾼다(에이전트 prompt_replace 의 tag 방식).
 * 무작위 묶음이 든 구획은 대안마다 같은 규칙으로 다시 바꾸고, 바꾼 뒤에도 일치가 남으면(묶음 안팎에 걸친 일치) 문제로 답한다
 * (repMatches = replacement 가 같은 태그라 남는 것이 당연할 때 — 그 검사를 건너뜀).
 */
function replaceTermIn(
  text: string,
  q: Extract<PromptTagQuery, { kind: 'term' }>,
  rep: string,
  repMatches: boolean,
  includeComments: boolean,
): PromptTagReplaceResult {
  const { masked, blocked: ranges } = matchView(text, includeComments);
  const groups = inlineGroups(masked);
  const inGroup = (p: number) => groups.some((g) => p > g.start && p < g.end);
  const countStr = (s: string) => promptCheckTerms(stripPromptComments(s)).filter(q.same).length;
  // 주석을 보지 않으면 구획의 주석을 걷고(종전 그대로), 보면 주석 기호만 가린 구획으로 센다
  const countAt = (a: number, b: number) =>
    includeComments ? promptCheckTerms(masked.slice(a, b)).filter(q.same).length : countStr(text.slice(a, b));
  return joinSegments(text, segmentBounds(masked, inGroup), (a, b) => {
    const seg = text.slice(a, b);
    const expected = countAt(a, b);
    if (expected === 0) return { text: seg, count: 0 };
    const comments = ranges.filter((r) => r.start < b && r.end > a);
    const mine = groups.filter((g) => g.start >= a && g.end < b);
    if (mine.length === 0) {
      const [cs, ce] = coreSpan(masked.slice(a, b));
      if (comments.some((r) => r.start < a + ce && r.end > a + cs)) {
        return { text: seg, count: 0, problem: { kind: 'comment-inside-tag', segment: seg } };
      }
      const next = rewritePromptTagCore(seg.slice(cs, ce), rep);
      return {
        text: seg.slice(0, cs) + next + seg.slice(ce),
        count: expected,
        first: { start: cs, end: ce, newStart: cs, newEnd: cs + next.length },
      };
    }
    if (comments.length > 0) return { text: seg, count: 0, problem: { kind: 'comment-in-random', segment: seg } };
    // 무작위 묶음이 든 구획 — 대안마다 같은 규칙으로 다시(대안 안의 쉼표·묶음도 그 안에서)
    let built = '';
    let pos = a;
    for (const g of mine) {
      built += text.slice(pos, g.start + 1);
      const cuts = [g.start].concat(g.seps, [g.end]);
      for (let k = 0; k < cuts.length - 1; k++) {
        const sub = replaceTermIn(text.slice(cuts[k] + 1, cuts[k + 1]), q, rep, repMatches, includeComments);
        if (sub.problem) return { text: seg, count: 0, problem: sub.problem };
        built += sub.text + (k < cuts.length - 2 ? '|' : '');
      }
      built += '}';
      pos = g.end + 1;
    }
    built += text.slice(pos, b);
    // 바꾼 뒤에도 일치가 남으면(묶음 안팎에 걸친 일치) 깔끔하게 바꿀 수 없는 모양 — replacement 가 같은 태그(대소문자만 다름 등)면 이 검사는 건너뜀
    if (built === seg || (!repMatches && countStr(built) > 0)) {
      return { text: seg, count: 0, problem: { kind: 'across-random', segment: seg } };
    }
    return { text: built, count: expected, first: { start: 0, end: seg.length, newStart: 0, newEnd: built.length } };
  });
}

/** 조각 참조 하나 — 찾기와 같이 쉼표·줄바꿈 구획(무작위 묶음을 가리지 않음)에서 참조만 든 구획. */
function replaceRefIn(
  text: string,
  q: Extract<PromptTagQuery, { kind: 'ref' }>,
  rep: string,
  includeComments: boolean,
): PromptTagReplaceResult {
  const { masked, blocked: ranges } = matchView(text, includeComments);
  return joinSegments(text, segmentBounds(masked, () => false), (a, b) => {
    const seg = text.slice(a, b);
    const isRef = includeComments ? q.isRef(masked.slice(a, b)) : splitPromptSegments(stripPromptComments(seg)).some(q.isRef);
    if (!isRef) return { text: seg, count: 0 };
    const [cs, ce] = coreSpan(masked.slice(a, b));
    if (ranges.some((r) => r.start < a + ce && r.end > a + cs)) {
      return { text: seg, count: 0, problem: { kind: 'comment-inside-tag', segment: seg } };
    }
    const next = rep.trim();
    return { text: seg.slice(0, cs) + next + seg.slice(ce), count: 1, first: { start: cs, end: ce, newStart: cs, newEnd: cs + next.length } };
  });
}

/**
 * 칸 하나의 태그 통째 치환(에이전트 prompt_replace 의 tag 방식 — 셈이 찾기와 어긋나지 않게 거부 사유까지 답함).
 * repMatches = replacement 가 찾는 말과 같은 태그로 읽히는가(대소문자만 다른 바꾸기 등).
 */
export function replacePromptTagIn(
  text: string,
  q: PromptTagQuery,
  rep: string,
  repMatches: boolean,
  includeComments = false,
): PromptTagReplaceResult {
  return q.kind === 'ref' ? replaceRefIn(text, q, rep, includeComments) : replaceTermIn(text, q, rep, repMatches, includeComments);
}
