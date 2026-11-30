// AI 에이전트 — 프롬프트 작성 방식 검사(A2 파트 3, 2026-11-28). 순수 함수 — 어디에도 연결하지 않았다(쓰기 도구가 파트 4 에서 부른다).
//  · 작성 방식 셋(사용자 확정): natural 자연어 서술 / guided 태그 가이드 서술(기본) / strict 엄격한 태그 서술. 이름·설명의 단일 출처.
//  · 검사 대상 = 고친 뒤 글에서 새로 생긴 구획만(필드마다, 같은 구획의 개수 차이까지 — 원래 있던 개수만큼은 면제).
//  · 절차 = 주석 제거(promptCommentSyntax) → {a|b} 인라인 무작위를 대안별로 펼침(PromptService.expandInlineRandom 과 같은 규칙)
//    → splitPromptSegments(쉼표·줄바꿈) → parsePromptSegment 로 장식(괄호·N::·::) 벗김 → 조각 참조·| 포함·빈 구획 건너뜀
//    → 소문자·밑줄/공백 후보(artistTags.makeArtistLookup 과 같은 순서) → 주입받은 lookupTag. artist: 는 작가 분류(1)만 인정.
//  · 문장 판정은 하지 않는다(오탐) — 사전에 있느냐 없느냐로만 본다.
//  · 문법 알림(SD 식 (tag:1.2)·괄호 짝)은 방식과 무관, 거부 사유가 아니다.
//  · backend 를 import 하지 않는다. 이 폴더의 소스 검사(agentReadTools.test.ts)에 걸리지 않게 Map·배열 변경 메서드를 쓰지 않는다.

import {
  ARTIST_CATEGORY,
  hasArtistPrefix,
  parsePromptSegment,
  splitPromptSegments,
  stripArtistPrefix,
} from '../artistTags';
import { stripPromptComments } from '../promptCommentSyntax';

// ── 작성 방식 ──

// 값 목록·처음 값·정규화의 단일 출처는 shared/agentSettings.ts(main 의 설정 저장과 함께 쓴다 — A3 파트 1). 여기서는 다시 내보낸다.
import type { PromptStyleMode } from '../../../shared/agentSettings';
export {
  DEFAULT_PROMPT_STYLE_MODE,
  isPromptStyleMode,
  normalizePromptStyleMode,
} from '../../../shared/agentSettings';
export type { PromptStyleMode } from '../../../shared/agentSettings';

export interface PromptStyleModeInfo {
  mode: PromptStyleMode;
  /** 화면에 보일 한국어 이름. */
  label: string;
  /** 한 줄 설명. */
  description: string;
}

/** 작성 방식 이름·설명의 단일 출처(화면은 나중). 순서 = 느슨함 → 엄격함. */
export const PROMPT_STYLE_MODES: readonly PromptStyleModeInfo[] = [
  {
    mode: 'natural',
    label: '자연어 서술',
    description: '문장으로 자유롭게 씁니다. 태그 사전과 대조하지 않습니다.',
  },
  {
    mode: 'guided',
    label: '태그 가이드 서술',
    description: '태그 위주로 쓰되, 사전에 없는 말과 별칭은 알려 주고 쓰기는 허용합니다.',
  },
  {
    mode: 'strict',
    label: '엄격한 태그 서술',
    description: '사전에 있는 대표 태그만 씁니다. 없는 말이나 별칭이 있으면 쓰지 않습니다.',
  },
];

export function promptStyleModeInfo(mode: PromptStyleMode): PromptStyleModeInfo {
  return PROMPT_STYLE_MODES.find((m) => m.mode === mode) ?? PROMPT_STYLE_MODES[1];
}

// ── 입력·결과 모양 ──

/** backend.lookupTag 반환(WordTag)에서 이 검사가 보는 칸만. 없으면 undefined/null. */
export interface PromptStyleTagRow {
  word?: string;
  category?: number;
  /** 별칭이면 대표 태그. 사전 파일의 빈 값은 문자열 'null'. */
  redirect?: string | null;
}

export type PromptStyleLookupTag = (
  word: string,
) => Promise<PromptStyleTagRow | undefined | null>;

export interface PromptFieldEdit {
  /** 호출자가 정하는 필드 이름(결과에 그대로 실림). */
  field: string;
  before: string;
  after: string;
}

export interface PromptStyleFinding {
  field: string;
  /** 장식을 벗긴 구획 알맹이(쓴 그대로의 대소문자, artist: 는 붙인 채). */
  text: string;
}

export interface PromptStyleAlias extends PromptStyleFinding {
  /** 대표 태그(artist: 구획이면 artist: 를 붙여 돌려준다). */
  canonical: string;
}

export type PromptSyntaxNoteKind = 'sd-weight' | 'unbalanced-bracket';

export interface PromptSyntaxNote {
  field: string;
  kind: PromptSyntaxNoteKind;
  /** 걸린 글자(SD 식은 `(tag:1.2)` 그대로, 괄호는 그 괄호가 든 구획). */
  text: string;
}

export interface PromptStyleCheckResult {
  mode: PromptStyleMode;
  /** strict 에서 사전에 없는 구획·별칭이 하나라도 있으면 false. natural·guided 는 늘 true. */
  ok: boolean;
  /** 사전과 대조한 새 구획 수(natural 은 0). */
  checked: number;
  unknown: PromptStyleFinding[];
  aliases: PromptStyleAlias[];
  syntaxNotes: PromptSyntaxNote[];
  /** 목록 상한을 넘어 싣지 않은 개수. */
  omitted: { unknown: number; aliases: number; syntaxNotes: number };
}

export interface PromptStyleCheckOptions {
  /** 목록마다 싣는 최대 개수(기본 50). */
  listLimit?: number;
}

export const PROMPT_STYLE_LIST_LIMIT = 50;
/** 한 구획 안 인라인 무작위의 조합을 전부 펼치는 상한. 넘으면 대안마다 한 번씩만 나오게 펼친다. */
const INLINE_RANDOM_FULL_LIMIT = 64;

// ── 인라인 무작위 {a|b} 펼치기 ──
// 규칙은 PromptService.expandInlineRandom 과 같다: 맨 위 깊이에 | 가 있는 {…} 만 무작위, 없으면 강조 괄호(안쪽은 다시 본다),
// 닫히지 않은 { 부터는 글자 그대로, 고른 대안은 trim. PromptService 는 backend 를 끌어오므로 import 하지 않고 같은 규칙으로 읽는다.

interface InlineGroup {
  alts: InlineNode[][];
}
type InlineNode = string | InlineGroup;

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
  const groups = nodes.filter((n): n is InlineGroup => typeof n !== 'string');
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

// ── 구획 → 검사 단어 ──

export interface PromptCheckTerm {
  /** 비교·캐시 열쇠: 소문자, 밑줄→공백, 연속 공백 하나, artist: 는 'artist:' 접두. */
  key: string;
  /** 장식을 벗긴 알맹이(쓴 그대로). */
  text: string;
  /** 사전에 물을 이름(artist: 를 뗀 것). */
  name: string;
  artist: boolean;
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
 * 글 하나의 검사 단어(나온 순서, 중복 포함). 무작위 묶음은 대안 각각의 단어를 담되,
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

/** 고친 뒤에 새로 생긴 단어 — 고치기 전에 같은 열쇠가 있던 개수만큼은 면제(개수 차이만 새것). */
export function newPromptCheckTerms(before: string, after: string): PromptCheckTerm[] {
  const remaining: Record<string, number> = Object.create(null);
  for (const t of promptCheckTerms(before)) remaining[t.key] = (remaining[t.key] ?? 0) + 1;
  return promptCheckTerms(after).filter((t) => {
    if ((remaining[t.key] ?? 0) > 0) {
      remaining[t.key] -= 1;
      return false;
    }
    return true;
  });
}

// ── 문법 알림 ──

const SD_WEIGHT_RE = /\([^()]*:\s*-?(?:\d+(?:\.\d*)?|\.\d+)\s*\)/g;
const BRACKET_PAIRS: Record<string, string> = { ')': '(', ']': '[', '}': '{' };

/** 짝이 맞지 않는 괄호가 든 구획들(주석은 걷은 글 기준, () [] {} 만 — <> 는 조각 참조·이모티콘과 겹쳐 보지 않는다). */
function unbalancedBracketSegments(text: string): string[] {
  // 글자·숫자가 하나도 없는 구획은 이모티콘 태그(`:)`·`>:(`·`;(` 등)로 보고 괄호 검사에서 뺀다
  // (PromptService.parenCheck 의 표정 면제와 같은 뜻 — 길이를 지켜 공백으로 가린다).
  const masked = text
    .split(/([,\n])/)
    .map((part) => (/[0-9A-Za-z]|[^\x00-\x7F]/.test(part) ? part : part.replace(/[^,\n]/g, ' ')))
    .join('');
  let stack: { ch: string; at: number }[] = [];
  let bad: number[] = [];
  for (let i = 0; i < masked.length; i++) {
    const c = masked[i];
    if (c === '(' || c === '[' || c === '{') {
      stack = stack.concat([{ ch: c, at: i }]);
    } else if (c in BRACKET_PAIRS) {
      const want = BRACKET_PAIRS[c];
      let k = stack.length - 1;
      while (k >= 0 && stack[k].ch !== want) k--;
      if (k < 0) {
        bad = bad.concat([i]);
      } else {
        bad = bad.concat(stack.slice(k + 1).map((s) => s.at));
        stack = stack.slice(0, k);
      }
    }
  }
  bad = bad.concat(stack.map((s) => s.at));
  const segmentAt = (pos: number) => {
    let start = pos;
    while (start > 0 && !',\n'.includes(text[start - 1])) start -= 1;
    let end = pos;
    while (end < text.length && !',\n'.includes(text[end])) end += 1;
    return text.slice(start, end).trim();
  };
  return bad.sort((a, b) => a - b).map(segmentAt);
}

function syntaxFindings(text: string): { kind: PromptSyntaxNoteKind; text: string }[] {
  const plain = stripPromptComments(text);
  const sd: { kind: PromptSyntaxNoteKind; text: string }[] = (plain.match(SD_WEIGHT_RE) ?? []).map(
    (m) => ({ kind: 'sd-weight', text: m }),
  );
  return sd.concat(
    unbalancedBracketSegments(plain).map((s) => ({ kind: 'unbalanced-bracket', text: s })),
  );
}

/** 고친 뒤에 새로 생긴 문법 알림(종류+글자 기준 개수 차이). */
function newSyntaxNotes(edit: PromptFieldEdit): PromptSyntaxNote[] {
  const remaining: Record<string, number> = Object.create(null);
  for (const f of syntaxFindings(edit.before)) {
    const k = f.kind + '\u0000' + f.text;
    remaining[k] = (remaining[k] ?? 0) + 1;
  }
  return syntaxFindings(edit.after)
    .filter((f) => {
      const k = f.kind + '\u0000' + f.text;
      if ((remaining[k] ?? 0) > 0) {
        remaining[k] -= 1;
        return false;
      }
      return true;
    })
    .map((f) => ({ field: edit.field, kind: f.kind, text: f.text }));
}

// ── 사전 대조 ──

type TermVerdict = { kind: 'known' } | { kind: 'alias'; canonical: string } | { kind: 'unknown' };

function redirectOfRow(row: PromptStyleTagRow): string | undefined {
  const r = typeof row.redirect === 'string' ? row.redirect.trim() : '';
  return r && r !== 'null' ? r : undefined;
}

/** 원문 → 밑줄 → 공백 순(artistTags.makeArtistLookup 과 같은 후보 순서) + 연속 공백 정리. */
function lookupCandidates(name: string): string[] {
  const key = name.trim().toLowerCase();
  return Array.from(
    new Set([key, key.replace(/\s+/g, '_'), key.replace(/_/g, ' '), key.replace(/_/g, ' ').replace(/\s+/g, ' ')]),
  ).filter(Boolean);
}

async function judgeTerm(term: PromptCheckTerm, lookupTag: PromptStyleLookupTag): Promise<TermVerdict> {
  for (const c of lookupCandidates(term.name)) {
    let row: PromptStyleTagRow | undefined | null;
    try {
      // eslint-disable-next-line no-await-in-loop
      row = await lookupTag(c);
    } catch {
      row = undefined; // 조회 실패는 그 후보가 없는 것으로(makeArtistLookup 과 같음)
    }
    if (!row) continue;
    if (term.artist && row.category !== ARTIST_CATEGORY) continue;
    const redirect = redirectOfRow(row);
    if (redirect) return { kind: 'alias', canonical: term.artist ? `artist:${redirect}` : redirect };
    return { kind: 'known' };
  }
  return { kind: 'unknown' };
}

function capList<T>(list: T[], limit: number): { list: T[]; omitted: number } {
  return { list: list.slice(0, limit), omitted: Math.max(0, list.length - limit) };
}

/**
 * 작성 방식 검사. 필드마다 고치기 전·뒤 글을 받아 새로 생긴 구획만 사전과 대조한다.
 * lookupTag 는 backend.lookupTag 같은 정확 일치 조회(키 = 소문자·공백 구분)를 주입한다.
 */
export async function checkPromptStyle(
  edits: PromptFieldEdit[],
  mode: PromptStyleMode,
  lookupTag: PromptStyleLookupTag,
  options: PromptStyleCheckOptions = {},
): Promise<PromptStyleCheckResult> {
  const limit = Math.max(0, Math.floor(options.listLimit ?? PROMPT_STYLE_LIST_LIMIT));
  const notes = edits.flatMap(newSyntaxNotes);

  let unknown: PromptStyleFinding[] = [];
  let aliases: PromptStyleAlias[] = [];
  let checked = 0;
  if (mode !== 'natural') {
    const cache: Record<string, TermVerdict> = Object.create(null);
    for (const edit of edits) {
      const reported: Record<string, true> = Object.create(null);
      for (const term of newPromptCheckTerms(edit.before, edit.after)) {
        checked += 1;
        // eslint-disable-next-line no-await-in-loop
        const verdict = cache[term.key] ?? (cache[term.key] = await judgeTerm(term, lookupTag));
        if (verdict.kind === 'known' || reported[term.key]) continue;
        reported[term.key] = true;
        if (verdict.kind === 'alias') {
          aliases = aliases.concat([{ field: edit.field, text: term.text, canonical: verdict.canonical }]);
        } else {
          unknown = unknown.concat([{ field: edit.field, text: term.text }]);
        }
      }
    }
  }

  const u = capList(unknown, limit);
  const a = capList(aliases, limit);
  const s = capList(notes, limit);
  return {
    mode,
    ok: mode !== 'strict' || (unknown.length === 0 && aliases.length === 0),
    checked,
    unknown: u.list,
    aliases: a.list,
    syntaxNotes: s.list,
    omitted: { unknown: u.omitted, aliases: a.omitted, syntaxNotes: s.omitted },
  };
}

// ── 에이전트에게 돌려줄 한국어 요약 ──

function withMore(items: string[], omitted: number): string {
  return items.join(', ') + (omitted > 0 ? ` (그 밖 ${omitted}개)` : '');
}

/**
 * 결과 → 에이전트에게 돌려줄 한국어 요약(여러 줄). 필드가 둘 이상 섞이면 항목 앞에 [필드].
 * tense = 'preview' 는 계획 모드 미리보기용(아직 쓰지 않음 — 「쓸」·「쓰면」). 생략 = 종전 문구 그대로.
 */
export function summarizePromptStyleCheck(
  result: PromptStyleCheckResult,
  tense: 'done' | 'preview' = 'done',
): string {
  const preview = tense === 'preview';
  const fields = new Set(
    [...result.unknown, ...result.aliases, ...result.syntaxNotes].map((f) => f.field),
  );
  const tag = (f: { field: string }) => (fields.size > 1 ? `[${f.field}] ` : '');
  const info = promptStyleModeInfo(result.mode);
  const unknownCount = result.unknown.length + result.omitted.unknown;
  const aliasCount = result.aliases.length + result.omitted.aliases;
  const sdNotes = result.syntaxNotes.filter((n) => n.kind === 'sd-weight');
  const brNotes = result.syntaxNotes.filter((n) => n.kind === 'unbalanced-bracket');

  let lines: string[] = [];
  const add = (line: string) => {
    lines = lines.concat([line]);
  };
  if (result.mode === 'natural') {
    add(`작성 방식: ${info.label} — 태그 사전과 대조하지 않았습니다.`);
  } else if (!result.ok) {
    add(
      `작성 방식: ${info.label} — 사전에 없는 말이나 별칭이 있어 쓰지 않았습니다. 대표 태그로 바꾸거나 tag_search 로 찾은 뒤 다시 시도하세요.`,
    );
  } else if (unknownCount === 0 && aliasCount === 0) {
    add(
      result.checked === 0
        ? `작성 방식: ${info.label} — 새로 ${preview ? '쓸' : '쓴'} 태그가 없습니다.`
        : `작성 방식: ${info.label} — 새로 ${preview ? '쓸' : '쓴'} 구획 ${result.checked}개가 모두 사전에 있습니다.`,
    );
  } else {
    add(
      preview
        ? `작성 방식: ${info.label} — 이대로 쓸 수 있습니다(계획 모드라 아직 쓰지 않았습니다). 아래는 알림입니다(사전 대조 ${result.checked}개).`
        : `작성 방식: ${info.label} — 썼습니다. 아래는 알림입니다(사전 대조 ${result.checked}개).`,
    );
  }
  if (unknownCount > 0) {
    add(
      `사전에 없는 태그 ${unknownCount}개: ${withMore(
        result.unknown.map((f) => tag(f) + f.text),
        result.omitted.unknown,
      )}`,
    );
  }
  if (aliasCount > 0) {
    add(
      `별칭 ${aliasCount}개(대표 태그를 쓰세요): ${withMore(
        result.aliases.map((f) => `${tag(f)}${f.text} → ${f.canonical}`),
        result.omitted.aliases,
      )}`,
    );
  }
  if (sdNotes.length > 0) {
    add(
      `다른 생성기의 가중치 문법 ${sdNotes.length}개 — NovelAI 는 (tag:1.2) 를 가중치로 읽지 않습니다. 1.2::tag:: 를 쓰세요: ${sdNotes
        .map((n) => tag(n) + n.text)
        .join(', ')}`,
    );
  }
  if (brNotes.length > 0) {
    add(`괄호 짝이 맞지 않는 곳 ${brNotes.length}개: ${brNotes.map((n) => tag(n) + n.text).join(', ')}`);
  }
  if (result.omitted.syntaxNotes > 0) add(`문법 알림 그 밖 ${result.omitted.syntaxNotes}개.`);
  return lines.join('\n');
}
