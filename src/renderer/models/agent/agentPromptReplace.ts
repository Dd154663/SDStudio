// AI 에이전트 A4 파트 7 — prompt_replace(모두 바꾸기). 「이 말을 저 말로」를 앱 안에서 찾아 한 번에 바꾼다(씬을 하나씩 읽을 필요 없음).
// 순수 TypeScript — 앱은 deps(실행기)로만 고친다.
//
// · 찾는 규칙·범위 = prompt_search 와 한 벌: 같은 함수(agentPromptSearch.collectPromptHits·matcherOf·tagQueryOf)로 같은 칸을 같은 일치
//   방식으로 찾는다. 그중 쓰기 도구가 고칠 수 있는 칸(결과의 tool 이 있는 것)만 바꾼다 — 씬(생성·변형) 프롬프트 칸, 프로젝트 사전 세팅의
//   프롬프트 칸, 이 프로젝트의 가려지지 않은 조각, 이 프로젝트 캐릭터 프리셋의 세 글 칸(빈 곳 메우기 1차). 전역 조각·가려진 조각은 세기만 하고
//   바꾸지 않는다(notReplaced). 글로벌 프리셋·글로벌 캐릭터 프리셋·씬 이름·프로젝트 이름은 찾는 범위에도 없다(화면의 「모두 변환」보다 좁음 —
//   그래서 사람 확인 창 없이 scene_prompt_edit 여러 건과 같은 위험).
// · 캐릭터 프리셋: 화면의 「모두 변환」과 같이 프리셋의 글 칸만 바꾸고 적용된 사본(공용 설정)은 건드리지 않는다(다시 적용은 character_preset_write
//   의 apply). 바꿀 곳이 캐릭터 프리셋에 있을 때만 character_preset_write 와 같은 차단(관리 창 열림·순차 생성 중 — characterPresetBlockNow,
//   같은 사유 글)을 건다 — 실제 호출이면 거부, 미리보기면 conflicts 로 알림. 실행은 같은 바깥 묶음 안의 앱 쪽 editCharacterPresets 하위 칸.
// · 바꾸는 규칙:
//     text = promptFind.findPromptMatches(화면의 「이 칸에서 찾기」와 같은 함수 — 대소문자 무시, 주석 안 포함)의 일치를 replacement 로
//     tag  = 구획(쉼표·줄바꿈)의 장식(가중치·괄호·앞뒤 공백·artist: 접두)은 두고 알맹이만. 구획 나누기는 작성 방식 검사(promptCheckTerms)와
//            같은 뜻 — 주석은 같은 길이의 공백으로 가린 글에서, {a|b} 무작위 묶음 안의 쉼표는 나누지 않는다. 무작위 묶음이 든 구획은 대안마다
//            같은 규칙으로 다시 바꾼다. 건수는 찾기가 세는 방식(구획마다 promptCheckTerms 의 일치 수)으로 센다.
//            조각 참조(<그룹.이름>)는 찾기와 같이 주석을 걷은 글의 쉼표·줄바꿈 구획에서.
//   깔끔하게 바꿀 수 없는 모양(태그 알맹이 안의 주석, 무작위 묶음의 경계를 넘는 일치 — 예 {smi|gr}le)은 거부 사유로 답한다.
//   A4 파트 8(2026-11-30): tag 방식의 칸 단위 계산(구획·알맹이 자리·치환·거부 모양)은 화면의 「정확 일치」와 같은 순수 모듈
//   models/promptTagMatch.ts(replacePromptTagIn)로 옮겼다(뜻은 그대로). 선택 입력 comments = 화면의 「주석도 검색」과 같은 스위치.
//   칸마다 바꾼 수가 찾기의 수와 다르면 그 칸도 거부(건수가 어긋나지 않게 — 안전장치).
// · 고치는 길은 기존 쓰기 도구와 같은 함수: 씬 = agentSceneEdit.sceneChangeAt(scene_prompt_edit 의 준비 — 변형 씬 첫 조각과 preset.prompt 이중 보관 등),
//   사전 세팅 = agentPresetEdit.presetChangeOf(preset_edit 의 준비), 조각 = piece_edit 의 edit_piece 단계. 실행기 replaceAcross 한 번 = 바깥 묶음
//   하나 = 되돌리기 1항목(프로젝트 스택).
// · 두 단계: dry_run → 고치지 않고 몇 곳·표본 / 실제 호출은 expected_matches(바꿀 곳 수)가 지금 센 수와 같을 때만(개정 번호 대조를 대신함).
//   실행 순서는 executeWrite(마지막 대조와 대입 사이에 await 없음 — 건수 대조도 그 동기 구간의 두 번째 준비에서 한 번 더).
// · 배열·Map 변경 메서드를 쓰지 않는다(소스 검사) — concat·filter·map 으로만.

import { parsePromptSegment, splitPromptSegments } from '../artistTags';
import { stripPromptComments } from '../promptCommentSyntax';
import { findPromptMatches } from '../promptFind';
import { replacePromptTagIn } from '../promptTagMatch';
import type { PromptTagReplaceProblem } from '../promptTagMatch';
import { ActionInputError, readArgs } from './agentActions';
import type { ActionContext, ActionDef, AgentSceneRef } from './agentActions';
import type { AgentToolResult } from './agentEndpoint';
import { editingSceneReason } from './agentGate';
import { presetChangeOf } from './agentPresetEdit';
import type { PresetChange } from './agentPresetEdit';
import {
  collectPromptHits,
  COMMENTS_INPUT_SCHEMA,
  contextOf,
  defaultCommentsOf,
  matcherOf,
  parsePromptSearch,
  PROMPT_SEARCH_QUERY_MAX_LENGTH,
  PROMPT_SEARCH_SCOPES,
  tagQueryOf,
} from './agentPromptSearch';
import type { PromptHit, PromptHitWhere, PromptSearchMatch, PromptSearchScope, TagQuery } from './agentPromptSearch';
import { presetRevisionOfTarget, resolvePresetTarget } from './agentPromptTools';
import type { PresetTarget } from './agentPromptTools';
import { pieceGroupRevision, revisionOfScene } from './agentRevision';
import { sceneChangeAt, scenePromptEditOf } from './agentSceneEdit';
import type { SceneChange, SceneEditSpot } from './agentSceneEdit';
import { SCENE_NAME_MAX_LENGTH } from './agentToolDefs';
import {
  ALL_OR_NOTHING_HEAD,
  executeWrite,
  findScene,
  HUMAN_TYPING,
  HUMAN_TYPING_PIECE,
  HUMAN_TYPING_PRESET,
  humanTypingSceneReason,
  PREVIEW_NOTE,
  refusal,
  requireWriteSession,
  sceneKindWord,
  sizedPreview,
  sizedResult,
  styleReport,
  UNDO_HINT,
  writerAvailable,
} from './agentWriteShared';
import type {
  AgentCharacterPresetReplace,
  AgentPieceStep,
  AgentWorkflowReplace,
  Prepared,
  WriteProblem,
} from './agentWriteShared';
import { CHARACTER_PRESET_CYCLING, CHARACTER_PRESET_MANAGER_OPEN, characterPresetRevisionOf } from './agentCharacterPresetWrite';
import { promptCheckTerms } from './promptStyleCheck';
import type { PromptFieldEdit, PromptStyleCheckResult } from './promptStyleCheck';
import type { AgentReadDeps, AgentSessionView } from './agentReadTools';

// ── 상한 ──

/** replacement 글자 수 상한(찾는 말과 같은 값) */
export const PROMPT_REPLACE_TEXT_MAX_LENGTH = PROMPT_SEARCH_QUERY_MAX_LENGTH;
/** 한 호출이 바꾸는 칸 수 상한 — 넘으면 범위를 좁히라는 거부 */
export const PROMPT_REPLACE_FIELDS_MAX = 2000;
/** scenes(씬 이름 좁히기) 개수 상한 */
export const PROMPT_REPLACE_SCENES_MAX = 200;
/** 결과·미리보기에 싣는 표본 수 */
export const PROMPT_REPLACE_SAMPLES_MAX = 8;
/** 결과에 싣는 새 씬 개정 번호 수(넘으면 개수만) */
export const PROMPT_REPLACE_REVISIONS_MAX = 50;
/** 결과에 싣는 겹친 태그 알림 수 */
export const PROMPT_REPLACE_DUPLICATES_MAX = 20;
/** 거부 사유로 싣는 문제 수(넘으면 개수만) */
const PROBLEMS_MAX = 30;

// ── 1. 입력 ──

export interface PromptReplaceInput {
  query: string;
  replacement: string;
  match: PromptSearchMatch;
  scope: PromptSearchScope;
  type: 'scene' | 'inpaint' | undefined;
  /** 있으면 이 이름의 씬만(scope 'scenes') */
  scenes: string[] | undefined;
  dryRun: boolean;
  expectedMatches: number | undefined;
  /** 주석(##…##) 안도 볼지(A4 파트 8 — prompt_search 와 같은 입력). 생략 = 처음 값(text 포함·tag 제외). */
  comments?: boolean;
}

export const NEED_EXPECTED_MATCHES =
  "실제로 바꾸려면 expected_matches(바꿀 곳의 수)가 필요합니다. 먼저 dry_run: true 로 불러 결과의 matches 를 확인한 뒤 그 수를 expected_matches 에 넣어 다시 부르세요.";

export const TAG_REPLACEMENT_ONE_TAG =
  "match 'tag' 의 replacement 는 태그 하나 또는 <그룹.이름> 조각 참조 하나여야 합니다 — 쉼표·줄바꿈·가중치(1.2::)·괄호({ } [ ])·##주석##·| 없이 이름만 쓰세요(장식은 바꾸는 자리의 것을 그대로 둡니다). 글자 그대로 바꾸려면 match 'text'.";

/** tag 방식의 replacement 검사 — 태그 하나(장식 없는 이름) 또는 조각 참조 하나. 통과면 null. */
function tagReplacementProblem(rep: string): string | null {
  const t = rep.trim();
  if (/[,\n\r|]/.test(t) || t.includes('##') || t.includes('::')) return TAG_REPLACEMENT_ONE_TAG;
  if (/^<[^<>]+>$/.test(t)) return null;
  if (/[{}[\]<>]/.test(t)) return TAG_REPLACEMENT_ONE_TAG;
  if (parsePromptSegment(t).core !== t) return TAG_REPLACEMENT_ONE_TAG;
  return promptCheckTerms(t).length === 1 ? null : TAG_REPLACEMENT_ONE_TAG;
}

export function parsePromptReplace(args: unknown): PromptReplaceInput {
  const obj = readArgs(args, ['query', 'replacement', 'match', 'scope', 'type', 'scenes', 'dry_run', 'expected_matches', 'comments']);
  // 씬 이름으로 좁히면 씬만 바꾼다(scope 생략 = 'scenes'). 다른 scope 와 함께 쓰면 입력 오류.
  const scenesRaw = obj.scenes;
  if (scenesRaw !== undefined && obj.scope !== undefined && obj.scope !== 'scenes') {
    throw new ActionInputError("scenes(씬 이름 좁히기)를 쓰면 씬만 바꿉니다 — scope 를 생략하거나 'scenes' 로 쓰세요.");
  }
  // 찾는 말·일치 방식·범위 검사는 prompt_search 와 같은 함수(규칙 한 벌)
  const found = parsePromptSearch({
    query: obj.query,
    ...(obj.match !== undefined ? { match: obj.match } : {}),
    ...(obj.scope !== undefined ? { scope: obj.scope } : scenesRaw !== undefined ? { scope: 'scenes' } : {}),
    ...(obj.type !== undefined ? { type: obj.type } : {}),
    ...(obj.comments !== undefined ? { comments: obj.comments } : {}),
  });
  const replacement = obj.replacement;
  if (typeof replacement !== 'string' || replacement.length > PROMPT_REPLACE_TEXT_MAX_LENGTH) {
    throw new ActionInputError(`replacement(바꿀 말)는 1~${PROMPT_REPLACE_TEXT_MAX_LENGTH}자의 문자열이어야 합니다.`);
  }
  if (!replacement.trim()) {
    throw new ActionInputError('replacement 는 비울 수 없습니다 — 지우기는 이 도구의 일이 아닙니다(쉼표 구조가 바뀜). 지우려면 scene_prompt_edit 등으로 칸의 새 글을 쓰세요.');
  }
  if (found.match === 'tag') {
    const problem = tagReplacementProblem(replacement);
    if (problem) throw new ActionInputError(problem);
  }
  if (replacement === found.query) throw new ActionInputError('replacement 가 query 와 같습니다 — 바뀌는 것이 없습니다.');
  let scenes: string[] | undefined;
  if (scenesRaw !== undefined) {
    if (!Array.isArray(scenesRaw) || scenesRaw.length === 0) throw new ActionInputError('scenes 는 1개 이상의 씬 이름 배열이어야 합니다.');
    if (scenesRaw.length > PROMPT_REPLACE_SCENES_MAX) {
      throw new ActionInputError(`scenes 는 한 번에 ${PROMPT_REPLACE_SCENES_MAX}개까지입니다.`);
    }
    for (const n of scenesRaw) {
      if (typeof n !== 'string' || n.length === 0 || n.length > SCENE_NAME_MAX_LENGTH) {
        throw new ActionInputError(`scenes 의 항목은 1~${SCENE_NAME_MAX_LENGTH}자의 씬 이름이어야 합니다.`);
      }
    }
    scenes = (scenesRaw as string[]).filter((n, i, all) => all.indexOf(n) === i);
  }
  const dryRun = obj.dry_run;
  if (dryRun !== undefined && typeof dryRun !== 'boolean') throw new ActionInputError('dry_run 은 true 또는 false 여야 합니다.');
  const expected = obj.expected_matches;
  if (expected !== undefined && (typeof expected !== 'number' || !Number.isInteger(expected) || expected < 0 || expected > 1_000_000)) {
    throw new ActionInputError('expected_matches 는 0 이상의 정수여야 합니다.');
  }
  if (dryRun !== true && expected === undefined) throw new ActionInputError(NEED_EXPECTED_MATCHES);
  return {
    query: found.query,
    replacement,
    match: found.match,
    scope: found.scope,
    type: found.type,
    scenes,
    dryRun: dryRun === true,
    expectedMatches: expected as number | undefined,
    ...(found.comments !== undefined ? { comments: found.comments } : {}),
  };
}

// ── 2. 칸 하나의 글 바꾸기 ──

/** 칸 하나를 바꾼 결과. first = 첫 바꾼 곳(원문 위치 → 새 글 위치, 표본 문맥용). problem = 깔끔하게 바꿀 수 없는 모양. */
export interface FieldReplaceResult {
  text: string;
  count: number;
  first?: { start: number; end: number; newStart: number; newEnd: number };
  problem?: string;
}

export const COMMENT_INSIDE_TAG = (seg: string) =>
  `「${seg.trim()}」: 태그 안에 ##주석## 이 끼어 있어 태그만 깔끔하게 바꿀 수 없습니다.`;
export const COMMENT_IN_RANDOM = (seg: string) =>
  `「${seg.trim()}」: 무작위 묶음({a|b})과 ##주석## 이 한 구획에 함께 있어 깔끔하게 바꿀 수 없습니다.`;
export const ACROSS_RANDOM = (seg: string) =>
  `「${seg.trim()}」: 일치가 무작위 묶음({a|b})의 안팎에 걸쳐 있어(예: {smi|gr}le) 깔끔하게 바꿀 수 없습니다.`;

/** 깔끔하게 바꿀 수 없는 모양 → 거부 사유 문구 */
function problemText(p: PromptTagReplaceProblem): string {
  if (p.kind === 'comment-inside-tag') return COMMENT_INSIDE_TAG(p.segment);
  if (p.kind === 'comment-in-random') return COMMENT_IN_RANDOM(p.segment);
  return ACROSS_RANDOM(p.segment);
}

/**
 * text 방식 — 화면의 「이 칸에서 찾기」와 같은 일치(대소문자 무시, 주석 안 포함 — comments 거짓이면 주석 안 제외)를 replacement 로
 * (뒤에서부터 — 원문 위치 그대로).
 */
function replaceTextIn(text: string, query: string, rep: string, comments: boolean): FieldReplaceResult {
  const matches = findPromptMatches(text, query, false, { includeComments: comments });
  if (matches.length === 0) return { text, count: 0 };
  const out = matches.reduceRight((acc, m) => acc.slice(0, m.start) + rep + acc.slice(m.end), text);
  const m0 = matches[0];
  return { text: out, count: matches.length, first: { start: m0.start, end: m0.end, newStart: m0.start, newEnd: m0.start + rep.length } };
}

/**
 * 입력의 찾는 말·방식(·comments)으로 칸 하나를 바꾸는 함수(테스트용으로도 내보냄). tag 방식의 계산은 화면의 「정확 일치」와 같은
 * 순수 모듈(promptTagMatch.replacePromptTagIn — 장식은 그대로 알맹이만, {a|b} 대안마다, 깔끔하게 바꿀 수 없는 모양은 거부 사유).
 */
export function fieldReplacerOf(
  query: string,
  match: PromptSearchMatch,
  replacement: string,
  comments?: boolean,
): (text: string) => FieldReplaceResult {
  const withComments = comments ?? defaultCommentsOf(match);
  if (match === 'text') return (text) => replaceTextIn(text, query, replacement, withComments);
  const q = tagQueryOf(query);
  const repTerm = promptCheckTerms(replacement.trim())[0];
  const repMatches = q.kind === 'term' && !!repTerm && q.same(repTerm);
  return (text) => {
    const r = replacePromptTagIn(text, q, replacement, repMatches, withComments);
    return r.problem ? { text: r.text, count: 0, problem: problemText(r.problem) } : { text: r.text, count: r.count, ...(r.first ? { first: r.first } : {}) };
  };
}

/** 같은 태그가 한 칸에 둘 이상인지 세는 함수(replacement 가 태그 하나로 읽힐 때만 — 아니면 undefined) */
function duplicateCounterOf(replacement: string): ((text: string) => number) | undefined {
  let q: TagQuery;
  try {
    q = tagQueryOf(replacement);
  } catch {
    return undefined;
  }
  if (q.kind === 'ref') {
    const isRef = q.isRef;
    return (text) => splitPromptSegments(stripPromptComments(text)).filter(isRef).length;
  }
  const same = q.same;
  return (text) => promptCheckTerms(text).filter(same).length;
}

// ── 3. 준비(바꿀 곳·바뀔 내용) ──

/** 자리를 사람이 읽을 이름으로(작성 방식 검사의 필드 이름·문제 항목) */
function whereLabel(w: PromptHitWhere): string {
  if (w.kind === 'scene') {
    const pos = w.column !== undefined ? `(${w.column},${w.row})` : '';
    const idx = w.index !== undefined ? ` ${w.index}` : '';
    const fld = w.field !== undefined ? ` ${w.field}` : '';
    return `${sceneKindWord(w.type)} 씬 「${w.name}」 ${w.target}${pos}${idx}${fld}`;
  }
  if (w.kind === 'preset') {
    const idx = w.index !== undefined ? ` 캐릭터 ${w.index}${w.part === 'uc' ? ' 네거티브' : ''}` : '';
    return `사전 세팅 ${w.workflow}${w.presetName ? `/${w.presetName}` : ''} ${w.source}.${w.field}${idx}`;
  }
  if (w.kind === 'character_preset') return `캐릭터 프리셋 「${w.name}」 ${w.field}`;
  return `조각 ${w.reference}`;
}

function whereKey(w: PromptHitWhere): string {
  return JSON.stringify(w);
}

interface FieldPlan {
  hit: PromptHit;
  label: string;
  before: string;
  after: string;
  count: number;
  first?: FieldReplaceResult['first'];
}

interface WorkflowGroup {
  key: string;
  /** 고를 때 쓴 프리셋 이름(공용 값·추가 프롬프트 = undefined — 지금 고른 것·첫 프리셋, 찾기와 같은 대상) */
  name: string | undefined;
  target: PresetTarget;
  changes: PresetChange[];
}

interface ReplacePlan {
  session: AgentSessionView;
  input: PromptReplaceInput;
  fields: FieldPlan[];
  /** 바꾸는 곳의 수(찾기가 세는 방식) */
  count: number;
  sceneChanges: SceneChange[];
  workflows: WorkflowGroup[];
  pieceSteps: AgentPieceStep[];
  /** 캐릭터 프리셋 글 칸 고침(빈 곳 메우기 1차) */
  characterPresets: AgentCharacterPresetReplace[];
  /** 고치는 씬(적힌 순서, 겹치지 않게) */
  sceneRefs: AgentSceneRef[];
  /** 찾았지만 고칠 도구가 없어 그대로 두는 것(전역 조각·가려진 조각) */
  skipped: { places: number; fields: number };
  /** 사람과 겹치는 것(편집 창·입력 중) — 실제 호출이면 거부 사유, 미리보기면 알림 */
  conflicts: string[];
}

export const CHARACTER_PRESET_NO_WRITER =
  '이 SDStudio 에서는 캐릭터 프리셋을 바꿀 수 없습니다 — scope 를 좁혀(캐릭터 프리셋 제외) 다시 부르세요.';

export const NOT_FOUND_SCENES = (names: readonly string[], type: string | undefined) =>
  `이 프로젝트에 없는 씬: ${names.map((n) => `「${n}」`).join(', ')}${type ? `(${type === 'scene' ? '생성' : '변형'} 씬에서 찾음)` : ''}. scene_read 로 이름을 확인하세요.`;
export const TOO_MANY_FIELDS = (n: number) =>
  `바꿀 칸이 ${n}개로 한 호출의 상한(${PROMPT_REPLACE_FIELDS_MAX}칸)을 넘습니다 — scope·type·scenes 로 범위를 좁혀 나눠 부르세요. 아무것도 바꾸지 않았습니다.`;
export const EXPECTED_MISMATCH_HEAD =
  '바꿀 곳의 수가 expected_matches 와 달라 아무것도 바꾸지 않았습니다(미리 본 뒤 사용자가 고쳤거나 범위가 달라졌을 수 있음).';
export const SHAPE_REFUSED_HEAD = '깔끔하게 바꿀 수 없는 곳이 있어 아무것도 바꾸지 않았습니다(전부 아니면 전무).';
export const CHARACTER_PRESET_REAPPLY_NOTE =
  '캐릭터 프리셋의 글을 바꿨습니다 — 지금 적용 중인 프리셋은 character_preset_write 의 apply 로 다시 적용해야 생성에 반영됩니다(적용된 사본은 그대로).';

export const CONFLICT_HEAD =
  '사용자가 SDStudio 에서 편집 중인 대상이 있어 아무것도 바꾸지 않았습니다(전부 아니면 전무). 아래를 사용자에게 알리고, 닫거나 입력을 마친 뒤 다시 시도하세요.';

function capProblems(problems: readonly WriteProblem[]): WriteProblem[] {
  if (problems.length <= PROBLEMS_MAX) return [...problems];
  return problems.slice(0, PROBLEMS_MAX).concat([{ item: '그 밖', reason: `${problems.length - PROBLEMS_MAX}곳 더` }]);
}

function presetTargetName(w: Extract<PromptHitWhere, { kind: 'preset' }>): string | undefined {
  return w.source === 'preset' ? w.presetName ?? undefined : undefined;
}

/** 사람과 겹치는 것(편집 창에 열린 씬·입력 중) — 대상 전부를 본다(관문은 하나만 답하므로 여기서 모두 모은다). */
function conflictsOf(deps: AgentReadDeps, refs: readonly AgentSceneRef[], workflow: boolean, pieces: boolean): string[] {
  const writer = deps.writer;
  if (!writer) return [];
  const editing = writer.editingScenesNow();
  const same = (a: AgentSceneRef, b: AgentSceneRef) => a.type === b.type && a.name === b.name;
  const open = refs.filter((r) => editing.some((e) => same(r, e))).map((r) => editingSceneReason(r.name));
  const human = writer.humanEditOwner();
  const typing =
    human.kind === 'unknown'
      ? [HUMAN_TYPING]
      : human.kind === 'scene' && refs.some((r) => same(r, human))
        ? [humanTypingSceneReason(human.name)]
        : human.kind === 'workflow' && workflow
          ? [HUMAN_TYPING_PRESET]
          : human.kind === 'piece' && pieces
            ? [HUMAN_TYPING_PIECE]
            : [];
  return typing.concat(open);
}

export function preparePromptReplace(
  session: AgentSessionView,
  deps: AgentReadDeps,
  input: PromptReplaceInput,
  previewOnly: boolean,
): Prepared<ReplacePlan> {
  const no = (head: string, problems: readonly WriteProblem[], extra: Record<string, unknown> = {}): Prepared<ReplacePlan> => ({
    ok: false,
    result: refusal(head, capProblems(problems), extra),
  });
  // 씬 이름 좁히기 — 없는 이름은 입력 실수(조용히 0곳으로 두지 않는다)
  if (input.scenes) {
    const types: readonly ('scene' | 'inpaint')[] = input.type ? [input.type] : ['scene', 'inpaint'];
    const missing = input.scenes.filter((n) => !types.some((t) => !!findScene(session, t, n)));
    if (missing.length > 0) return no(ALL_OR_NOTHING_HEAD, [{ item: 'scenes', reason: NOT_FOUND_SCENES(missing, input.type) }]);
  }
  const m = matcherOf(input.query, input.match, input.comments);
  const hits = collectPromptHits(session, deps, { scope: input.scope, type: input.type, sceneNames: input.scenes }, m);
  const editable = hits.filter((h) => h.tool !== null);
  const skippedHits = hits.filter((h) => h.tool === null);
  if (editable.length > PROMPT_REPLACE_FIELDS_MAX) return no(TOO_MANY_FIELDS(editable.length), [], { fields: editable.length });

  // 칸마다 새 글 — 건수가 찾기와 어긋나거나 바꿀 수 없는 모양이면 거부 사유
  const replace = fieldReplacerOf(input.query, input.match, input.replacement, input.comments);
  let problems: WriteProblem[] = [];
  let fields: FieldPlan[] = [];
  for (const h of editable) {
    const r = replace(h.text);
    const label = whereLabel(h.where);
    if (r.problem) problems = problems.concat([{ item: label, reason: r.problem }]);
    else if (r.count !== h.hit.count) {
      problems = problems.concat([
        { item: label, reason: `찾기는 ${h.hit.count}곳으로 세는데 바꿀 수 있는 곳은 ${r.count}곳이라 깔끔하게 바꿀 수 없습니다.` },
      ]);
    } else fields = fields.concat([{ hit: h, label, before: h.text, after: r.text, count: r.count, ...(r.first ? { first: r.first } : {}) }]);
  }
  if (problems.length > 0) return no(SHAPE_REFUSED_HEAD, problems);
  const count = fields.reduce((n, f) => n + f.count, 0);
  if (input.expectedMatches !== undefined && input.expectedMatches !== count) {
    return no(
      EXPECTED_MISMATCH_HEAD,
      [
        {
          item: 'expected_matches',
          reason: `지금 바꿀 곳은 ${count}곳입니다(받은 값 ${input.expectedMatches}). dry_run: true 로 다시 확인한 뒤 그 수로 부르세요.`,
        },
      ],
      { currentMatches: count },
    );
  }

  // 고치는 길 — 기존 쓰기 도구의 준비 함수(규칙 한 벌)
  let sceneChanges: SceneChange[] = [];
  let sceneRefs: AgentSceneRef[] = [];
  let workflows: WorkflowGroup[] = [];
  let pieceSteps: AgentPieceStep[] = [];
  let characterPresets: AgentCharacterPresetReplace[] = [];
  for (const f of fields) {
    const w = f.hit.where;
    if (w.kind === 'scene') {
      const { kind: _kind, ...spot } = w;
      const scene = findScene(session, w.type, w.name);
      const c = scene ? sceneChangeAt(scene, spot as SceneEditSpot, f.after, deps) : `「${w.name}」 씬을 찾지 못했습니다.`;
      if (typeof c === 'string') {
        problems = problems.concat([{ item: f.label, reason: c }]);
        continue;
      }
      sceneChanges = sceneChanges.concat([c]);
      if (!sceneRefs.some((r) => r.type === w.type && r.name === w.name)) sceneRefs = sceneRefs.concat([{ type: w.type, name: w.name }]);
    } else if (w.kind === 'preset') {
      const name = presetTargetName(w);
      const key = `${w.workflow}\u0000${name ?? ''}`;
      let group = workflows.find((g) => g.key === key);
      if (!group) {
        const resolved = resolvePresetTarget(session, deps, { workflow: w.workflow, name });
        if (!resolved.ok) {
          problems = problems.concat([{ item: f.label, reason: '이 사전 세팅을 다시 찾지 못했습니다.' }]);
          continue;
        }
        group = { key, name, target: resolved.target, changes: [] };
        workflows = workflows.concat([group]);
      }
      const c = presetChangeOf(session, group.target, {
        at: 0,
        source: w.source,
        field: w.field,
        ...(w.index !== undefined ? { index: w.index, part: w.part ?? 'prompt' } : {}),
        text: f.after,
      });
      if (typeof c === 'string') {
        problems = problems.concat([{ item: f.label, reason: c }]);
        continue;
      }
      const g = group;
      workflows = workflows.map((x) => (x === g ? { ...x, changes: x.changes.concat([c]) } : x));
    } else if (w.kind === 'character_preset') {
      characterPresets = characterPresets.concat([{ name: w.name, field: w.field, text: f.after }]);
    } else {
      pieceSteps = pieceSteps.concat([{ kind: 'edit_piece', group: w.group, name: w.name, prompt: f.after }]);
    }
  }
  if (problems.length > 0) return no(ALL_OR_NOTHING_HEAD, problems);
  // 캐릭터 프리셋에 바꿀 곳이 있을 때만 — character_preset_write 와 같은 차단(관리 창·순차 생성), 같은 사유 글
  let blocked: WriteProblem[] = [];
  if (characterPresets.length > 0) {
    const blockNow = deps.writer?.characterPresetBlockNow;
    if (!blockNow) return no(ALL_OR_NOTHING_HEAD, [{ item: '캐릭터 프리셋', reason: CHARACTER_PRESET_NO_WRITER }]);
    const block = blockNow();
    blocked = ([] as WriteProblem[])
      .concat(block.managerOpen ? [{ item: '캐릭터 프리셋 관리 창', reason: CHARACTER_PRESET_MANAGER_OPEN }] : [])
      .concat(block.cycling ? [{ item: '순차 생성', reason: CHARACTER_PRESET_CYCLING }] : []);
    if (!previewOnly && blocked.length > 0) return no(ALL_OR_NOTHING_HEAD, blocked);
  }
  const conflicts = conflictsOf(deps, sceneRefs, workflows.length > 0, pieceSteps.length > 0);
  if (!previewOnly && conflicts.length > 0) return no(CONFLICT_HEAD, conflicts.map((reason) => ({ item: '편집 중', reason })));

  const edits: PromptFieldEdit[] = fields.map((f) => ({ field: f.label, before: f.before, after: f.after }));
  return {
    ok: true,
    plan: {
      session,
      input,
      fields,
      count,
      sceneChanges,
      workflows,
      pieceSteps,
      characterPresets,
      sceneRefs,
      skipped: { places: skippedHits.reduce((n, h) => n + h.hit.count, 0), fields: skippedHits.length },
      conflicts: conflicts.concat(blocked.map((b) => b.reason)),
    },
    edits,
    fingerprint: JSON.stringify([count, fields.map((f) => [whereKey(f.hit.where), f.before, f.after])]),
  };
}

// ── 4. 결과 ──

function summaryOf(plan: ReplacePlan) {
  const { scope } = plan.input;
  const of = (group: PromptHit['group']) => plan.fields.filter((f) => f.hit.group === group);
  const places = (list: readonly FieldPlan[]) => list.reduce((n, f) => n + f.count, 0);
  const owners = (list: readonly FieldPlan[]) => list.map((f) => f.hit.owner).filter((x, i, all) => all.indexOf(x) === i).length;
  const scenes = of('scenes');
  const sceneOwners = (type: 'scene' | 'inpaint') =>
    owners(scenes.filter((f) => f.hit.where.kind === 'scene' && f.hit.where.type === type));
  return {
    ...(scope === 'all' || scope === 'scenes'
      ? { scenes: { places: places(scenes), generation: sceneOwners('scene'), variant: sceneOwners('inpaint') } }
      : {}),
    ...(scope === 'all' || scope === 'presets' ? { presets: { places: places(of('presets')), presets: owners(of('presets')) } } : {}),
    ...(scope === 'all' || scope === 'pieces' ? { pieces: { places: places(of('pieces')), pieces: owners(of('pieces')) } } : {}),
    ...(scope === 'all' || scope === 'character_presets'
      ? { characterPresets: { places: places(of('character_presets')), presets: owners(of('character_presets')) } }
      : {}),
  };
}

const ctxText = (c: { before: string; match: string; after: string }) => c.before + c.match + c.after;

function samplesOf(plan: ReplacePlan, max: number) {
  return plan.fields.slice(0, max).map((f) => {
    const first = f.first ?? { start: 0, end: 0, newStart: 0, newEnd: 0 };
    return {
      where: f.hit.where,
      ...(f.hit.extra && typeof f.hit.extra.label === 'string' ? { label: f.hit.extra.label } : {}),
      count: f.count,
      before: ctxText(contextOf(f.before, first.start, first.end)),
      after: ctxText(contextOf(f.after, first.newStart, first.newEnd)),
    };
  });
}

/** 바꾼 뒤 같은 태그가 한 칸에 둘 이상이 된 곳(알리기만 — 지우지 않는다) */
function duplicatesOf(plan: ReplacePlan) {
  const counter = duplicateCounterOf(plan.input.replacement);
  if (!counter) return [];
  return plan.fields
    .map((f) => ({ f, before: counter(f.before), after: counter(f.after) }))
    .filter((x) => x.after >= 2 && x.after > x.before)
    .map((x) => ({ where: x.f.hit.where, tag: plan.input.replacement.trim(), count: x.after }));
}

function duplicatesView(plan: ReplacePlan, max: number) {
  const all = duplicatesOf(plan);
  if (all.length === 0) return {};
  return {
    duplicates: all.slice(0, max),
    ...(all.length > max ? { duplicatesMore: all.length - max } : {}),
    duplicatesNote: '바꾼 뒤 같은 태그가 한 칸에 둘 이상 있습니다(자동으로 지우지 않았습니다). 하나만 남기려면 그 칸을 scene_prompt_edit 등으로 고치세요.',
  };
}

const SKIPPED_NOTE = '전역 조각·가려진 조각(같은 <그룹.이름> 의 앞 조각에 가려짐)은 이 도구가 고치지 않아 그대로 둡니다.';

function headOf(plan: ReplacePlan) {
  const { input } = plan;
  return {
    project: plan.session.name,
    query: input.query,
    replacement: input.replacement,
    match: input.match,
    scope: input.scope,
    ...(input.type ? { type: input.type } : {}),
    ...(input.scenes ? { scenes: input.scenes } : {}),
  };
}

function skippedView(plan: ReplacePlan) {
  return plan.skipped.fields > 0 ? { notReplaced: { ...plan.skipped, note: SKIPPED_NOTE } } : {};
}

export const DRY_RUN_NOTE = 'dry_run — 아무것도 바꾸지 않았습니다. 아래는 바뀔 곳입니다.';
export const NOTHING_TO_REPLACE = '바꿀 곳이 없습니다(이 범위에서 찾지 못함 — 아무것도 바뀌지 않음).';

function previewReplace(plan: ReplacePlan, style: PromptStyleCheckResult, dryRun: boolean): AgentToolResult {
  return sizedPreview({
    ok: true,
    preview: true,
    ...(dryRun ? { dryRun: true } : {}),
    note: plan.count === 0 ? NOTHING_TO_REPLACE : dryRun ? DRY_RUN_NOTE : PREVIEW_NOTE,
    ...headOf(plan),
    matches: plan.count,
    fields: plan.fields.length,
    summary: summaryOf(plan),
    ...skippedView(plan),
    samples: samplesOf(plan, PROMPT_REPLACE_SAMPLES_MAX),
    ...duplicatesView(plan, PROMPT_REPLACE_DUPLICATES_MAX),
    ...(plan.conflicts.length > 0 ? { conflicts: plan.conflicts } : {}),
    ...(plan.count > 0
      ? {
          next: `실제로 바꾸려면 같은 입력에 dry_run 없이 expected_matches: ${plan.count} 를 넣어 다시 부르세요.${
            plan.conflicts.length > 0 ? ' 지금은 conflicts 의 사유로 거부됩니다 — 먼저 사용자에게 알리세요.' : ''
          }`,
        }
      : {}),
    styleCheck: styleReport(style, 'preview'),
  });
}

/** 고친 뒤의 새 개정 번호(읽기 도구와 같은 함수) — 씬은 상한까지, 나머지는 개수만 */
function revisionsOf(deps: AgentReadDeps, plan: ReplacePlan, max: number) {
  const s = plan.session;
  const scenes = plan.sceneRefs
    .slice(0, max)
    .map((r) => {
      const scene = findScene(s, r.type, r.name);
      return scene ? { type: r.type, name: r.name, revision: revisionOfScene(s, scene) } : null;
    })
    .filter((x) => x !== null);
  const presets = plan.workflows
    .map((g) => {
      const again = resolvePresetTarget(s, deps, { workflow: g.target.type, name: g.name });
      const t = again.ok ? again.target : g.target;
      return { workflow: t.type, presetName: t.presetPlain ? t.presetName ?? null : null, revision: presetRevisionOfTarget(s, t) };
    })
    .filter((x, i, all) => all.findIndex((y) => y.workflow === x.workflow && y.presetName === x.presetName) === i);
  const groups = plan.pieceSteps
    .map((p) => p.group)
    .filter((g, i, all) => all.indexOf(g) === i)
    .map((g) => {
      const lib = s.library?.get(g);
      return { group: g, revision: lib ? pieceGroupRevision({ id: s.id, name: s.name }, 'project', g, lib) : null };
    });
  return {
    ...(scenes.length > 0 ? { scenes } : {}),
    ...(plan.sceneRefs.length > max ? { scenesMore: plan.sceneRefs.length - max } : {}),
    ...(presets.length > 0 ? { presets } : {}),
    ...(groups.length > 0 ? { pieceGroups: groups } : {}),
    ...(plan.characterPresets.length > 0 ? { characterPresets: characterPresetRevisionOf(s) } : {}),
  };
}

function labelOf(deps: AgentReadDeps, plan: ReplacePlan): string {
  return deps.writer ? deps.writer.undoLabels.promptReplace(plan.input.query, plan.input.replacement, plan.count) : '';
}

function reportReplace(deps: AgentReadDeps, plan: ReplacePlan, style: PromptStyleCheckResult, extra: { savedNow: boolean }): AgentToolResult {
  const changed = plan.count > 0;
  const base = {
    ok: true,
    ...headOf(plan),
    changedCount: plan.count,
    fields: plan.fields.length,
    summary: summaryOf(plan),
    ...skippedView(plan),
    ...(changed ? {} : { note: NOTHING_TO_REPLACE }),
    ...(changed && plan.characterPresets.length > 0 ? { characterPresetNote: CHARACTER_PRESET_REAPPLY_NOTE } : {}),
    undo:
      changed && deps.writer
        ? { label: labelOf(deps, plan), note: UNDO_HINT }
        : { label: null, note: '바뀐 것이 없어 되돌리기 기록도 없습니다.' },
    styleCheck: styleReport(style),
    ...(extra.savedNow ? { savedNow: true } : {}),
  };
  // 이미 고친 뒤라 거부할 수 없다 — 상한을 넘으면 표본·겹침 목록·번호 목록을 줄인 모양으로(sizedResult)
  return sizedResult(
    {
      ...base,
      revisions: revisionsOf(deps, plan, PROMPT_REPLACE_REVISIONS_MAX),
      samples: samplesOf(plan, PROMPT_REPLACE_SAMPLES_MAX),
      ...duplicatesView(plan, PROMPT_REPLACE_DUPLICATES_MAX),
    },
    () => ({ ...base, revisions: revisionsOf(deps, plan, 10), samples: samplesOf(plan, 2), ...duplicatesView(plan, 5) }),
  );
}

// ── 5. 실행 ──

function applyReplace(deps: AgentReadDeps, plan: ReplacePlan): void {
  const writer = deps.writer;
  if (!writer) return;
  const workflows: AgentWorkflowReplace[] = plan.workflows
    .filter((g) => g.changes.length > 0)
    .map((g) => ({
      holders: { preset: g.target.preset, shared: g.target.shared },
      targets: g.changes
        .map((c) => [c.item.source, c.item.field] as const)
        .filter((x, i, all) => all.findIndex((y) => y[0] === x[0] && y[1] === x[1]) === i),
      mutate: () => g.changes.forEach((c) => c.apply()),
    }));
  writer.replaceAcross(
    plan.session,
    {
      scenes: plan.sceneChanges.length > 0 ? scenePromptEditOf(plan.sceneChanges) : null,
      workflows,
      pieces: plan.pieceSteps,
      ...(plan.characterPresets.length > 0 ? { characterPresets: plan.characterPresets } : {}),
    },
    labelOf(deps, plan),
  );
}

function presetOwnerName(g: WorkflowGroup): string {
  const sources = g.changes.map((c) => c.item.source);
  if (sources.includes('preset')) return g.target.presetName ?? g.target.def.title;
  if (sources.includes('shared')) return `${g.target.def.title} 공용 설정`;
  return '추가 프롬프트';
}

function steps(ctx: ActionContext<AgentReadDeps>, input: PromptReplaceInput, previewOnly: boolean) {
  const session = requireWriteSession(ctx.deps);
  return {
    session,
    prepare: () => preparePromptReplace(session, ctx.deps, input, previewOnly),
    preview: (plan: ReplacePlan, style: PromptStyleCheckResult) => previewReplace(plan, style, input.dryRun),
    apply: (plan: ReplacePlan) => applyReplace(ctx.deps, plan),
    report: (plan: ReplacePlan, style: PromptStyleCheckResult, extra: { savedNow: boolean }) => reportReplace(ctx.deps, plan, style, extra),
    hasChanges: (plan: ReplacePlan) => plan.count > 0,
    targets: (plan: ReplacePlan) => ({
      scenes: plan.sceneRefs,
      workflow: plan.workflows.length > 0,
      pieces: plan.pieceSteps.length > 0,
    }),
    activity: (plan: ReplacePlan) => ({
      tool: 'prompt_replace' as const,
      label: labelOf(ctx.deps, plan),
      changedCount: plan.count,
      targets: plan.sceneRefs
        .map((r) => r.name)
        .concat(plan.workflows.map(presetOwnerName))
        .concat(plan.pieceSteps.map((p) => (p.kind === 'add_piece' || p.kind === 'edit_piece' ? `<${p.group}.${p.name}>` : p.group)))
        .concat(plan.characterPresets.map((c) => c.name))
        .filter((x, i, all) => all.indexOf(x) === i),
    }),
  };
}

// ── 6. 행동 정의 ──

export const PROMPT_REPLACE_DESCRIPTION =
  '어떤 말을 다른 말로 모두 바꿉니다(씬·프로젝트 사전 세팅·조각·캐릭터 프리셋에서, 전역 조각·글로벌 프리셋 제외; 지우기는 못 함). match: text(기본) = 부분 일치, tag = 쉼표 구획이 통째로 같을 때 장식은 두고 이름만(replacement 는 태그 하나). 먼저 dry_run: true 로 matches 를 받아 expected_matches 에 넣어 부르세요. scenes = 그 씬들만.';

export const PROMPT_REPLACE_DEF: ActionDef<PromptReplaceInput, AgentToolResult, AgentReadDeps> = {
  name: 'prompt_replace',
  title: '프롬프트 모두 바꾸기',
  description: PROMPT_REPLACE_DESCRIPTION,
  kind: 'edit',
  inputSchema: {
    type: 'object',
    properties: {
      query: {
        type: 'string',
        minLength: 1,
        maxLength: PROMPT_SEARCH_QUERY_MAX_LENGTH,
      },
      replacement: {
        type: 'string',
        minLength: 1,
        maxLength: PROMPT_REPLACE_TEXT_MAX_LENGTH,
      },
      match: {
        type: 'string',
        enum: ['text', 'tag'],
      },
      scope: {
        type: 'string',
        enum: [...PROMPT_SEARCH_SCOPES],
      },
      type: {
        type: 'string',
        enum: ['scene', 'inpaint'],
      },
      scenes: {
        type: 'array',
        minItems: 1,
        maxItems: PROMPT_REPLACE_SCENES_MAX,
        items: { type: 'string', minLength: 1, maxLength: SCENE_NAME_MAX_LENGTH },
      },
      dry_run: {
        type: 'boolean',
      },
      expected_matches: {
        type: 'integer',
        minimum: 0,
      },
      comments: COMMENTS_INPUT_SCHEMA,
    },
    required: ['query', 'replacement'],
    additionalProperties: false,
  },
  parse: parsePromptReplace,
  // 화면의 「모두 변환」(글로벌 프리셋·씬 이름까지 — 위험 확인 창)과 달리 범위가 쓰기 도구가 고칠 수 있는 칸뿐이라 scene_prompt_edit 여러 건과 같은 위험
  humanConfirm: false,
  recovery: 'undo',
  // 편집 창에 열린 씬은 준비 단계에서 대상 전부를 보고 모두 답한다(관문은 하나만 답함) — 입력만으로는 대상 씬을 알 수 없다
  targetScenes: (): readonly AgentSceneRef[] => [],
  available: writerAvailable,
  describe: (input) =>
    `「${input.query}」 → 「${input.replacement}」 모두 바꾸기(${input.match === 'tag' ? '태그 통째' : '글자 그대로'})${input.dryRun ? ' — 미리 보기' : ''}`,
  run: (input, ctx) => executeWrite(ctx, steps(ctx, input, input.dryRun), input.dryRun),
  preview: (input, ctx) => executeWrite(ctx, steps(ctx, input, true), true),
};
