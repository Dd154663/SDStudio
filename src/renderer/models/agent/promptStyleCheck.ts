// AI 에이전트 — 프롬프트 작성 방식 검사(A2 파트 3, 2026-11-28). 순수 함수 — 어디에도 연결하지 않았다(쓰기 도구가 파트 4 에서 부른다).
//  · 작성 방식 셋(사용자 확정): natural 자연어 서술 / guided 태그 가이드 서술(기본) / strict 엄격한 태그 서술. 이름·설명의 단일 출처.
//  · 검사 대상 = 고친 뒤 글에서 새로 생긴 구획만(필드마다, 같은 구획의 개수 차이까지 — 원래 있던 개수만큼은 면제).
//  · 절차 = 주석 제거(promptCommentSyntax) → {a|b} 인라인 무작위를 대안별로 펼침(PromptService.expandInlineRandom 과 같은 규칙)
//    → splitPromptSegments(쉼표·줄바꿈) → parsePromptSegment 로 장식(괄호·N::·::) 벗김 → 조각 참조·| 포함·빈 구획 건너뜀
//    → 소문자·밑줄/공백 후보(artistTags.makeArtistLookup 과 같은 순서) → 주입받은 lookupTag. artist: 는 작가 분류(1)만 인정.
//  · 문장 판정은 하지 않는다(오탐) — 사전에 있느냐 없느냐로만 본다.
//  · 문법 알림(SD 식 (tag:1.2)·괄호 짝)은 방식과 무관, 거부 사유가 아니다.
//  · backend 를 import 하지 않는다. 이 폴더의 소스 검사(agentGuard.test.ts)에 걸리지 않게 Map·배열 변경 메서드를 쓰지 않는다.

import { ARTIST_CATEGORY } from '../artistTags';
import { stripPromptComments } from '../promptCommentSyntax';
import { promptCheckTerms } from '../promptTagMatch';
import type { PromptCheckTerm } from '../promptTagMatch';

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

// ── 구획 → 검사 단어 ──
// 인라인 무작위 {a|b} 펼치기·구획 단어(promptCheckTerms)는 2026-11-30 A4 파트 8 에서 models/promptTagMatch.ts 로 옮겼다(뜻은 그대로 —
// 화면의 찾기 「정확 일치」와 에이전트 tag 방식이 같은 함수를 쓰게). 여기서는 다시 내보낸다.
export { promptCheckTerms };
export type { PromptCheckTerm };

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

/**
 * 짝이 맞지 않는 괄호가 든 구획들(주석은 걷은 글 기준, () [] {} 만 — <> 는 조각 참조·이모티콘과 겹쳐 보지 않는다).
 *
 * 이모티콘 면제(PromptService.parenCheck 의 표정 면제와 같은 뜻 — 2026-11-30 A4 파트 7 에서 고침):
 *   글자·숫자가 하나도 없는 구획(`:)`·`>:(`·`:>`·`> <`·`^ ^` 등 이모티콘 태그)의 괄호는 오류로 잡지 않는다. 다만 NAI 강조 괄호 { } [ ] 는
 *   구획 경계를 넘어 짝을 이루므로(`{{{grin, :>}}}` — 닫는 괄호가 이모티콘 구획에 붙음) 통째로 지우면 짝이 깨진다. 그래서
 *     · 그 구획의 ( ) 는 빼고(SD 식 괄호는 NAI 강조가 아니라 이모티콘의 입 모양으로 본다)
 *     · 그 구획의 { } [ ] 는 「짝이 있으면 쓰이고 없으면 오류가 아닌」 괄호로 본다 — 여는 것은 쌓고(끝까지 안 닫혀도 오류 아님), 닫는 것은
 *       위에 쌓인 같은 종류와 짝을 맞추되(그 사이에 글자 구획의 여는 괄호가 끼면 쓰지 않음) 짝이 없으면 버린다.
 *   글자가 있는 구획의 괄호는 종전 그대로 엄격하게 본다(이모티콘 구획의 여는 괄호가 그 사이에 끼어 있으면 조용히 버린다). 글자 쪽 닫는 괄호가
 *   가까운 이모티콘 쪽 여는 괄호와 짝을 지었는데 그 앞의 글자 쪽 여는 괄호가 끝까지 안 닫혔으면, 그 닫는 괄호를 글자 쪽 여는 괄호의 짝으로 본다
 *   (이모티콘 쪽 괄호는 있어도 없어도 되는 것 — 그 괄호들을 빼고도 짝이 맞으면 오류가 아니다).
 */
function unbalancedBracketSegments(text: string): string[] {
  let stack: { ch: string; at: number; soft: boolean }[] = [];
  let bad: number[] = [];
  /** 글자 쪽 닫는 괄호가 이모티콘 쪽 여는 괄호와 짝을 지은 자리(여는 괄호 종류·닫는 자리) */
  let softTaken: { ch: string; at: number }[] = [];
  let pos = 0;
  for (const part of text.split(/([,\n])/)) {
    const soft = !/[0-9A-Za-z]|[^\x00-\x7F]/.test(part);
    for (let j = 0; j < part.length; j++) {
      const c = part[j];
      const at = pos + j;
      if (soft && (c === '(' || c === ')')) continue;
      if (c === '(' || c === '[' || c === '{') {
        stack = stack.concat([{ ch: c, at, soft }]);
      } else if (c in BRACKET_PAIRS) {
        const want = BRACKET_PAIRS[c];
        let k = stack.length - 1;
        while (k >= 0 && stack[k].ch !== want) k--;
        if (soft) {
          // 위에 글자 구획의 여는 괄호가 끼어 있지 않을 때만 짝으로 쓴다(이모티콘 쪽 괄호가 글자 괄호를 오류로 만들지 않게)
          if (k >= 0 && stack.slice(k + 1).every((s) => s.soft)) stack = stack.slice(0, k);
        } else if (k < 0) {
          bad = bad.concat([at]);
        } else {
          bad = bad.concat(stack.slice(k + 1).filter((s) => !s.soft).map((s) => s.at));
          if (stack[k].soft) softTaken = softTaken.concat([{ ch: want, at }]);
          stack = stack.slice(0, k);
        }
      }
    }
    pos += part.length;
  }
  // 끝까지 안 닫힌 글자 쪽 여는 괄호는, 그 뒤의 글자 쪽 닫는 괄호가 이모티콘 쪽 여는 괄호와 짝을 지었던 경우 그 닫는 괄호의 짝으로 본다
  // (예: `{smile, :{, grin}` — `}` 가 가까운 `:{` 의 `{` 와 짝을 지었지만 `:{` 는 이모티콘이라 실제 짝은 `{smile` 쪽)
  let used: number[] = [];
  const unclosed = stack.filter((s) => !s.soft).filter((s) => {
    const i = softTaken.findIndex((t, n) => !used.includes(n) && t.ch === s.ch && t.at > s.at);
    if (i < 0) return true;
    used = used.concat([i]);
    return false;
  });
  bad = bad.concat(unclosed.map((s) => s.at));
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

/** 괄호 알림 한 건에 싣는 구획 수(넘으면 「외 N곳」) */
const BRACKET_NOTE_SEGMENTS_MAX = 3;

/**
 * 고친 뒤에 새로 생긴 문법 알림(A4 파트 7 에서 고침 — 한 칸의 같은 경고가 괄호 수만큼 되풀이되던 것과, 이미 있던 문제를 새것으로 세던 것):
 *   · SD 식 가중치: 종류+글자 기준 개수 차이(종전 그대로), 같은 글자는 한 번만.
 *   · 괄호 짝: 칸마다 **한 건**(걸린 구획을 모아 한 글로). 고치기 전 글에 이미 괄호 짝 문제가 있던 칸은 새 알림으로 치지 않는다
 *     (태그 하나를 바꿔 구획 글자가 달라져도 같은 문제를 새것으로 알리지 않게).
 */
function newSyntaxNotes(edit: PromptFieldEdit): PromptSyntaxNote[] {
  const before = syntaxFindings(edit.before);
  const after = syntaxFindings(edit.after);
  const remaining: Record<string, number> = Object.create(null);
  for (const f of before.filter((x) => x.kind === 'sd-weight')) remaining[f.text] = (remaining[f.text] ?? 0) + 1;
  const sd = after
    .filter((f) => f.kind === 'sd-weight')
    .filter((f) => {
      if ((remaining[f.text] ?? 0) > 0) {
        remaining[f.text] -= 1;
        return false;
      }
      return true;
    })
    .map((f) => f.text)
    .filter((t, i, all) => all.indexOf(t) === i)
    .map((t): PromptSyntaxNote => ({ field: edit.field, kind: 'sd-weight', text: t }));
  const hadBracket = before.some((f) => f.kind === 'unbalanced-bracket');
  const segs = after
    .filter((f) => f.kind === 'unbalanced-bracket')
    .map((f) => f.text)
    .filter((t, i, all) => all.indexOf(t) === i);
  if (hadBracket || segs.length === 0) return sd;
  const shown = segs.slice(0, BRACKET_NOTE_SEGMENTS_MAX).join(', ');
  const more = segs.length > BRACKET_NOTE_SEGMENTS_MAX ? ` 외 ${segs.length - BRACKET_NOTE_SEGMENTS_MAX}곳` : '';
  return sd.concat([{ field: edit.field, kind: 'unbalanced-bracket', text: shown + more }]);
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

/**
 * NovelAI 캐릭터 프롬프트의 머리말 — 태그 사전에는 없지만(`1girl`·`1boy` 만 있음) 캐릭터 프롬프트 맨 앞에 쓰는 정식 말이라 아는 말로 친다
 * (2026-12-05 실기: `girl` 이 사전에 없는 태그로 걸림 — 엄격 방식이면 캐릭터 프롬프트 쓰기가 막힘). 검사 입력에 칸 종류가 없어 칸을
 * 가리지 않는다(쓰기 도구마다 칸 종류를 넘기게 고치는 대신 — 일반 칸에 이 세 말이 그냥 지나가는 것은 받아들임).
 */
export const NAI_CHARACTER_HEAD_WORDS: readonly string[] = ['girl', 'boy', 'other'];

async function judgeTerm(term: PromptCheckTerm, lookupTag: PromptStyleLookupTag): Promise<TermVerdict> {
  if (!term.artist && NAI_CHARACTER_HEAD_WORDS.includes(term.name.trim().toLowerCase())) return { kind: 'known' };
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
    add(`괄호 짝이 맞지 않는 칸 ${brNotes.length}개: ${brNotes.map((n) => tag(n) + n.text).join(' / ')}`);
  }
  if (result.omitted.syntaxNotes > 0) add(`문법 알림 그 밖 ${result.omitted.syntaxNotes}개.`);
  return lines.join('\n');
}
