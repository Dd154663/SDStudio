// AI 에이전트 — 프로젝트 조각 휴지통 갈래(2026-12-08 사용자 결정). 순수 TypeScript — 앱은 deps(pieceBin·pieceBinPlan)와 실행기(binPiece·bringBackPieces)로만.
//
// · delete 의 target: 'piece' — 이 프로젝트의 조각(names) 또는 그룹 통째(names 생략)를 조각 휴지통으로. 한 호출 = 한 그룹.
//   대조 번호 = 그 그룹의 revision(piece_list 의 groups[].revision — 목록 단위 번호라 list_revision 칸, "last_read" 는 기존 규칙).
//   준비 단계에서 전부 검사하고 하나라도 걸리면 아무것도 지우지 않는다(없는 그룹·조각 / 전역 조각 / 같은 이름 조각이 여럿 / 한 호출에 두 번 / 번호).
//   실행은 항목마다 차례로(조각 하나·그룹 하나 = 실행기 binPiece 한 번 = 되돌리기 1항목), 대상별 결과 — 전부 아니면 전무가 아니다.
//   결과에 휴지통 항목 id, 조각마다 <그룹.이름> 을 쓰는 곳의 수(uses — prompt_search 와 같은 범위: 씬·사전 세팅·조각·캐릭터 프리셋)와
//   같은 이름의 전역 조각이 있는가(globalFallback — 전역을 읽지 못하면 null)를 싣는다. 사람이 조각 편집 창에서 입력 중이면 거부(piece_edit 와 같은 판정).
//   전역 조각은 지우지 않는다(거부 사유로 알림).
// · trash_restore 의 target: 'piece' — 휴지통 항목 id 로 되살린다(id 는 바뀌지 않아 revision 이 없다). 덮어쓰기는 열지 않는다.
//   글이 든 같은 이름 조각과 부딪치면 기본은 거부(부딪친 <그룹.이름> 과 고를 수 있는 on_conflict), on_conflict: 'rename' = 「이름 (2)」 로,
//   'skip' = 그 조각은 휴지통에 남김. 같은 이름의 빈 조각은 묻지 않고 채운다(결과 how: filled). 되돌리기 기록이 없다(다시 지우려면 delete).
// · piece_list 의 trash: true — 조각 휴지통 목록(id·종류·그룹·이름·담긴 조각의 이름과 글·넣은 시각). 쪽 나누기·크기 상한은 다른 읽기 도구와 같다.

import { ActionInputError, optInt, readArgs } from './agentActions';
import type { ActionContext } from './agentActions';
import type { AgentToolResult } from './agentEndpoint';
import { toolError } from './agentEndpoint';
import { okResult, pageTooLarge } from './agentReadShared';
import { pieceGroupRevision, pieceLibraryRevision } from './agentRevision';
import { collectPromptHits } from './agentPromptSearch';
import type { Matcher } from './agentPromptSearch';
import { parsePieceList, pieceList, pieceRefsIn, REFERENCED_PIECE_TEXT_MAX } from './agentPromptTools';
import type { PieceListInput } from './agentPromptTools';
import {
  AGENT_RESULT_MAX_BYTES,
  PIECE_GROUP_MAX_LENGTH,
  PIECE_LIST_DEFAULT_LIMIT,
  PIECE_LIST_MAX_LIMIT,
  PIECE_NAME_MAX_LENGTH,
  SCENE_DELETE_MAX,
  TRASH_RESTORE_MAX,
} from './agentToolDefs';
import {
  executeAsyncWrite,
  itemArray,
  itemString,
  listRevisionProblem,
  PARTIAL_CHANGE_NOTE,
  PREVIEW_NOTE,
  readItemArgs,
  refusal,
  requireWriteSession,
  REVISION_MAX_LENGTH,
  sizedPreview,
  sizedResult,
  WRITE_EACH_TARGET_NOTE,
} from './agentWriteShared';
import type { AgentPieceBringBackOutcome, AgentPieceConflictPolicy, AsyncWriteOutcome, Prepared, WriteProblem } from './agentWriteShared';
import type { AgentPieceBinEntry, AgentPieceLibraryView, AgentReadDeps, AgentSessionView } from './agentReadTools';

const projectOf = (session: AgentSessionView) => ({ id: session.id, name: session.name });
const refOf = (group: string, name: string) => `<${group}.${name}>`;

// ── 공용 문구 ──

export const PIECE_BIN_UNAVAILABLE =
  '이 창에서 조각 휴지통을 쓸 수 없어 실행하지 않았습니다. SDStudio의 문제일 수 있으니 사용자에게 알려 주세요.';

export function pieceBinReadFailed(e: unknown): string {
  const msg = e instanceof Error && e.message ? e.message : String(e);
  return `조각 휴지통을 읽지 못해 실행하지 않았습니다(${msg}). 잠시 뒤 다시 시도하고, 계속 같으면 사용자에게 알려 주세요.`;
}

/** 지운 조각을 쓰는 곳이 어떻게 되는가 + 되살리는 길(delete 결과·미리보기) */
export const PIECE_BIN_EFFECT_NOTE =
  '지운 동안 그 <그룹.이름> 을 쓰는 곳은 같은 이름의 전역 조각이 있으면(globalFallback: true) 그 글로 펼쳐지고, 없으면 그 씬의 생성이 실패합니다. uses = 그 참조를 쓰는 씬·사전 세팅·조각·캐릭터 프리셋 수(globalFallback null = 전역 조각을 읽지 못해 모름). 되살리려면 trash_restore에 target: piece와 items: [{ id: 결과의 trash.id }]를 넣으세요.';

export const PIECE_BIN_UNDO_NOTE = '휴지통으로 보낸 항목(조각 하나·그룹 하나)마다 SDStudio의 되돌리기 한 번씩입니다.';

export const PIECE_BRING_BACK_NO_UNDO =
  '조각 되살리기에는 되돌리기 기록이 없습니다 — 다시 지우려면 delete에 target: piece로 휴지통에 보내세요.';

export const PIECE_RENAMED_NOTE =
  '새 이름으로 되살린 조각(how: renamed — as가 실제 이름)은 씬의 <그룹.이름> 참조와 이어지지 않습니다(그 참조는 같은 이름의 있던 조각을 가리킴).';

export const PIECE_FILLED_NOTE = '같은 이름의 빈 조각이 있던 자리는 그 조각에 글을 채웠습니다(how: filled).';

// ── 1. delete 의 target: 'piece' ──

export interface PieceBinInput {
  target: 'piece';
  group: string;
  /** 그 그룹의 revision(piece_list 의 groups[].revision) */
  listRevision: string;
  /** 생략 = 그룹 통째 */
  names?: string[];
}

export const PIECE_BIN_TYPE_SCENE_ONLY = "type은 씬을 지울 때만 씁니다(target: 'piece'에는 없음).";

/** delete 의 parse 가 readArgs 로 읽은 입력(obj)에서 조각 갈래의 칸을 읽는다 */
export function parsePieceBinFields(obj: Record<string, unknown>): PieceBinInput {
  if (obj.type !== undefined) throw new ActionInputError(PIECE_BIN_TYPE_SCENE_ONLY);
  const group = itemString(obj, 'group', '입력', PIECE_GROUP_MAX_LENGTH, { required: true, nonEmpty: true }) as string;
  const listRevision = itemString(obj, 'list_revision', '입력', REVISION_MAX_LENGTH, { required: true, nonEmpty: true }) as string;
  if (obj.names === undefined) return { target: 'piece', group, listRevision };
  const names = itemArray(obj, 'names', SCENE_DELETE_MAX).map((raw, at) => {
    if (typeof raw !== 'string' || raw.length === 0 || raw.length > PIECE_NAME_MAX_LENGTH) {
      throw new ActionInputError(`names[${at}]는 1~${PIECE_NAME_MAX_LENGTH}자의 조각 이름이어야 합니다.`);
    }
    return raw;
  });
  return { target: 'piece', group, listRevision, names };
}

export const PIECE_BIN_PREPARE_HEAD =
  '조건에 맞지 않는 항목이 있어 아무것도 지우지 않았습니다(휴지통으로 보낸 조각 없음). 항목별 사유:';
export const PIECE_BIN_TWICE_REASON = '같은 조각을 한 호출에 두 번 넣었습니다.';
export const PIECE_BIN_SKIPPED_REASON = '앞 항목이 실패해 시작하지 않았습니다(그대로 있음).';
export const PIECE_BIN_NOT_MOVED_REASON = '그 조각·그룹이 그사이 없어져 휴지통으로 보내지 않았습니다. piece_list로 다시 읽으세요.';

export const PIECE_BIN_GLOBAL_GROUP_REASON = (group: string) =>
  `「${group}」은 이 프로젝트에 없는 전역 조각 그룹입니다 — 전역 조각(모든 프로젝트 공용)은 지울 수 없습니다(이 도구는 이 프로젝트의 조각만 휴지통으로 보냄). 지워야 하면 사용자에게 SDStudio 화면에서 지워 달라고 하세요.`;
export const PIECE_BIN_GLOBAL_PIECE_REASON = (group: string, name: string) =>
  `${refOf(group, name)}는 이 프로젝트가 아니라 전역 조각입니다(이 프로젝트의 「${group}」 그룹에는 「${name}」 조각이 없음) — 전역 조각은 지울 수 없습니다. 지워야 하면 사용자에게 SDStudio 화면에서 지워 달라고 하세요.`;
export const PIECE_BIN_GROUP_MISSING = (session: AgentSessionView, group: string) =>
  `「${group}」 조각 그룹이 이 프로젝트(${session.name})에 없습니다. piece_list(scope project)로 그룹 이름을 확인하세요.`;
export const PIECE_BIN_PIECE_MISSING = (group: string, name: string) =>
  `「${group}」 그룹에 「${name}」 조각이 없습니다. piece_list로 조각 이름을 확인하세요.`;
export const PIECE_BIN_DUPLICATE_NAME = (group: string, name: string) =>
  `「${group}」 그룹에 「${name}」 이름의 조각이 여럿 있어 이름으로 가릴 수 없습니다. SDStudio의 프롬프트조각 편집 창에서 이름을 다르게 바꾼 뒤 다시 읽고 시도하세요.`;

interface PieceBinTarget {
  kind: 'piece' | 'group';
  /** 조각 이름(그룹 통째면 undefined) */
  name?: string;
  /** 지울 조각 이름들(그룹 통째면 그 그룹의 조각 이름 전부 — 같은 이름은 한 번) */
  pieces: string[];
}

interface PieceBinPlan {
  session: AgentSessionView;
  group: string;
  listRevision: string;
  targets: PieceBinTarget[];
  /** 미리보기에서만 — 실제 실행은 이것이 하나라도 있으면 시작하지 않는다 */
  refused: { name: string; reason: string }[];
}

/** 전역 조각 Map 을 읽을 수 있으면 그것, 못 읽으면 null(globalPieceLoadFailed 가 참이거나 던짐) */
function readableGlobal(deps: AgentReadDeps): ReadonlyMap<string, AgentPieceLibraryView> | null {
  try {
    if (deps.globalPieceLoadFailed?.() === true) return null;
    return deps.globalPieceLibrary() ?? new Map();
  } catch {
    return null;
  }
}

function globalHas(global: ReadonlyMap<string, AgentPieceLibraryView> | null, group: string, name?: string): boolean {
  const lib = global?.get(group);
  if (!lib) return false;
  return name === undefined ? true : lib.pieces.some((p) => p.name === name);
}

const uniq = (list: readonly string[]) => list.filter((x, i) => list.indexOf(x) === i);

export function preparePieceBin(
  session: AgentSessionView,
  deps: AgentReadDeps,
  input: PieceBinInput,
  previewOnly: boolean,
): Prepared<PieceBinPlan> {
  const global = readableGlobal(deps);
  const lib = session.library?.get(input.group);
  if (!lib) {
    const reason = globalHas(global, input.group) ? PIECE_BIN_GLOBAL_GROUP_REASON(input.group) : PIECE_BIN_GROUP_MISSING(session, input.group);
    return { ok: false, result: refusal(PIECE_BIN_PREPARE_HEAD, [{ item: `「${input.group}」 그룹`, reason }]) };
  }
  const current = pieceGroupRevision(projectOf(session), 'project', input.group, lib);
  const bad = listRevisionProblem(input.listRevision, current);
  if (bad) return { ok: false, result: refusal(PIECE_BIN_PREPARE_HEAD, [{ item: `「${input.group}」 그룹`, reason: bad }]) };
  const allNames = lib.pieces.map((p) => p.name);
  let problems: WriteProblem[] = [];
  let refused: { name: string; reason: string }[] = [];
  let targets: PieceBinTarget[] = [];
  if (input.names === undefined) {
    targets = [{ kind: 'group', pieces: uniq(allNames) }];
  } else {
    let seen: string[] = [];
    input.names.forEach((name, at) => {
      const add = (reason: string) => {
        problems = problems.concat([{ item: `names[${at}] 「${name}」`, reason }]);
        refused = refused.concat([{ name, reason }]);
      };
      if (seen.includes(name)) return add(PIECE_BIN_TWICE_REASON);
      seen = seen.concat([name]);
      const count = allNames.filter((n) => n === name).length;
      if (count === 0) {
        return add(globalHas(global, input.group, name) ? PIECE_BIN_GLOBAL_PIECE_REASON(input.group, name) : PIECE_BIN_PIECE_MISSING(input.group, name));
      }
      if (count > 1) return add(PIECE_BIN_DUPLICATE_NAME(input.group, name));
      targets = targets.concat([{ kind: 'piece', name, pieces: [name] }]);
    });
  }
  if (problems.length > 0 && !previewOnly) return { ok: false, result: refusal(PIECE_BIN_PREPARE_HEAD, problems) };
  return {
    ok: true,
    plan: { session, group: input.group, listRevision: current, targets, refused },
    // 조각 이름·삭제는 프롬프트 글이 아니다 — 작성 방식 검사 대상 없음
    edits: [],
    fingerprint: JSON.stringify([current, targets.map((t) => [t.kind, t.name ?? null])]),
  };
}

// ── 쓰는 곳 세기·전역 대체 ──

export interface PieceUses {
  scenes: number;
  presets: number;
  pieces: number;
  characterPresets: number;
}

const USE_KEYS = { scenes: 'scenes', presets: 'presets', pieces: 'pieces', character_presets: 'characterPresets' } as const;

/**
 * 그 그룹의 조각들(names)의 <그룹.이름> 을 쓰는 곳의 수 — prompt_search(scope all)와 같은 범위·같은 칸(씬·사전 세팅·조각·캐릭터 프리셋),
 * 참조 찾기는 piece_list·scene_read 의 referencedPieces 와 같은 pieceRefsIn. 지워지는 이 프로젝트의 조각 자신(같은 그룹의 지울 조각)은 세지 않는다.
 * 세지 못하면(조회가 던짐) null.
 */
export function pieceUsesOf(
  session: AgentSessionView,
  deps: AgentReadDeps,
  group: string,
  names: readonly string[],
  removing: readonly string[],
): Record<string, PieceUses> | null {
  const wanted = new Set(names.map((n) => refOf(group, n)));
  const refsIn = (text: string) => pieceRefsIn(text).filter((r) => wanted.has(r.reference));
  const matcher: Matcher = {
    hitIn: (text) => (refsIn(text).length > 0 ? { count: 1, start: 0, end: 0, commentCount: 0 } : undefined),
  };
  try {
    const hits = collectPromptHits(session, deps, { scope: 'all', type: undefined }, matcher);
    const owners: Record<string, Record<keyof PieceUses, Set<string>>> = Object.create(null);
    for (const n of names) owners[refOf(group, n)] = { scenes: new Set(), presets: new Set(), pieces: new Set(), characterPresets: new Set() };
    for (const h of hits) {
      const w = h.where;
      if (w.kind === 'piece' && w.scope === 'project' && w.group === group && removing.includes(w.name)) continue;
      const key = USE_KEYS[h.group];
      for (const r of refsIn(h.text)) owners[r.reference]?.[key].add(h.owner);
    }
    const out: Record<string, PieceUses> = Object.create(null);
    for (const n of names) {
      const o = owners[refOf(group, n)];
      out[n] = { scenes: o.scenes.size, presets: o.presets.size, pieces: o.pieces.size, characterPresets: o.characterPresets.size };
    }
    return out;
  } catch {
    return null;
  }
}

/** 조각마다 쓰는 곳·전역 대체(결과·미리보기 공용) */
function pieceRows(deps: AgentReadDeps, plan: PieceBinPlan, t: PieceBinTarget) {
  const global = readableGlobal(deps);
  const removing = plan.targets.flatMap((x) => x.pieces);
  const uses = pieceUsesOf(plan.session, deps, plan.group, t.pieces, removing);
  return t.pieces.map((name) => ({
    name,
    reference: refOf(plan.group, name),
    uses: uses ? uses[name] : null,
    globalFallback: global === null ? null : globalHas(global, plan.group, name),
  }));
}

// ── 실행 ──

type BinItemResult =
  | { target: PieceBinTarget; status: 'done'; id: string; label: string }
  | { target: PieceBinTarget; status: 'failed'; reason: string }
  | { target: PieceBinTarget; status: 'skipped' };

interface PieceBinOutcome extends AsyncWriteOutcome {
  results: BinItemResult[];
}

const errorText = (e: unknown, fallback: string): string =>
  e instanceof Error ? e.message || fallback : typeof e === 'string' && e ? e : fallback;

function labelOf(deps: AgentReadDeps, group: string, t: PieceBinTarget): string {
  const f = deps.writer?.undoLabels.pieceBin;
  if (f) return f(group, t.kind === 'piece' ? t.name : undefined);
  return t.kind === 'piece' ? `에이전트: 조각 삭제: ${group}.${t.name}` : `에이전트: 조각그룹 삭제: ${group}`;
}

/** 항목마다 차례로(동기) — 실행기 binPiece 한 번 = 되돌리기 1항목. 실패하면 뒤 항목은 건너뛴다. */
function applyPieceBin(ctx: ActionContext<AgentReadDeps>, plan: PieceBinPlan): Promise<PieceBinOutcome> {
  const writer = ctx.deps.writer;
  if (!writer?.binPiece) return Promise.reject(new Error(PIECE_BIN_UNAVAILABLE));
  let failed = false;
  const results = plan.targets.map((t): BinItemResult => {
    if (failed) return { target: t, status: 'skipped' };
    const label = labelOf(ctx.deps, plan.group, t);
    try {
      const moved = writer.binPiece!(plan.session, plan.group, t.kind === 'piece' ? t.name : undefined, label);
      if (moved) return { target: t, status: 'done', id: moved.id, label };
      failed = true;
      return { target: t, status: 'failed', reason: PIECE_BIN_NOT_MOVED_REASON };
    } catch (e) {
      failed = true;
      return { target: t, status: 'failed', reason: errorText(e, '휴지통으로 보내지 못했습니다.') };
    }
  });
  return Promise.resolve({ changed: results.some((r) => r.status === 'done'), results });
}

function groupRevisionNow(session: AgentSessionView, group: string): string | null {
  const lib = session.library?.get(group);
  return lib ? pieceGroupRevision(projectOf(session), 'project', group, lib) : null;
}

function libraryRevisionNow(session: AgentSessionView): string {
  return pieceLibraryRevision(projectOf(session), Array.from((session.library ?? new Map()).keys()));
}

function reportPieceBin(ctx: ActionContext<AgentReadDeps>, plan: PieceBinPlan, outcome: PieceBinOutcome | null): AgentToolResult {
  const results = outcome?.results ?? [];
  const rows = results.map((r) => {
    const head = r.target.kind === 'piece' ? { kind: 'piece' as const, name: r.target.name as string } : { kind: 'group' as const };
    if (r.status === 'done') {
      const pieces = pieceRows(ctx.deps, plan, r.target);
      return r.target.kind === 'piece'
        ? { ...head, status: 'trashed' as const, trash: { id: r.id }, reference: pieces[0]?.reference, uses: pieces[0]?.uses ?? null, globalFallback: pieces[0]?.globalFallback ?? null }
        : { ...head, status: 'trashed' as const, trash: { id: r.id }, pieces };
    }
    if (r.status === 'failed') return { ...head, status: 'failed' as const, reason: r.reason };
    return { ...head, status: 'skipped' as const, reason: PIECE_BIN_SKIPPED_REASON };
  });
  const trashed = rows.filter((r) => r.status === 'trashed').length;
  const failed = rows.filter((r) => r.status === 'failed').length;
  const labels = results.flatMap((r) => (r.status === 'done' ? [r.label] : []));
  const data = {
    ok: failed === 0,
    project: plan.session.name,
    target: 'piece',
    group: plan.group,
    trashedCount: trashed,
    results: rows,
    // 그룹을 통째로 지웠으면 null(그룹이 없음)
    groupRevision: groupRevisionNow(plan.session, plan.group),
    libraryRevision: libraryRevisionNow(plan.session),
    ...(trashed > 0
      ? { note: PIECE_BIN_EFFECT_NOTE, undo: { labels, note: PIECE_BIN_UNDO_NOTE } }
      : { undo: { labels: [], note: '지운 것이 없어 되돌리기 기록도 없습니다.' } }),
    ...(failed > 0 ? { partial: WRITE_EACH_TARGET_NOTE } : {}),
  };
  const r = sizedResult(data, () => ({
    ...data,
    // 상한을 넘으면 그룹 항목의 조각별 칸을 줄인다(이미 지운 뒤라 거부할 수 없어서)
    results: rows.map((x) => {
      const pieces = (x as { pieces?: { name: string; globalFallback: boolean | null }[] }).pieces;
      return pieces ? { ...x, pieces: pieces.map((p) => ({ name: p.name, globalFallback: p.globalFallback })) } : x;
    }),
  }));
  if (failed > 0) {
    const lines = [`${rows.length}개 중 ${trashed}개를 휴지통으로 보냈고 ${failed}개는 실패했습니다(대상별 결과 — 전부 아니면 전무가 아님).`].concat(
      rows.filter((x) => x.status !== 'trashed').map((x) => `- ${'name' in x ? `「${x.name}」` : `「${plan.group}」 그룹`}: ${(x as { reason?: string }).reason ?? ''}`),
    );
    return { ...r, content: [{ type: 'text', text: lines.join('\n') + '\n\n' + JSON.stringify(r.structuredContent ?? data) }], ...(trashed === 0 ? { isError: true } : {}) };
  }
  return r;
}

function previewPieceBin(ctx: ActionContext<AgentReadDeps>, plan: PieceBinPlan): AgentToolResult {
  return sizedPreview({
    ok: true,
    preview: true,
    note: PREVIEW_NOTE,
    project: plan.session.name,
    target: 'piece',
    group: plan.group,
    toTrash: plan.targets.map((t) =>
      t.kind === 'piece' ? { kind: 'piece', ...pieceRows(ctx.deps, plan, t)[0] } : { kind: 'group', group: plan.group, pieces: pieceRows(ctx.deps, plan, t) },
    ),
    refused: plan.refused,
    listRevision: plan.listRevision,
    notes: [PIECE_BIN_EFFECT_NOTE, WRITE_EACH_TARGET_NOTE].concat(
      plan.refused.length > 0 ? ['실제로 부르면 거부될 항목(refused)이 하나라도 있을 때는 아무것도 지우지 않습니다 — 빼고 부르거나 사유를 해결한 뒤 부르세요.'] : [],
    ),
  });
}

/** delete 의 target: 'piece' 실행(previewOnly = 계획 모드) */
export function runPieceBin(input: PieceBinInput, ctx: ActionContext<AgentReadDeps>, previewOnly: boolean): Promise<AgentToolResult> {
  const session = requireWriteSession(ctx.deps);
  return executeAsyncWrite(
    ctx,
    {
      session,
      prepare: () => preparePieceBin(session, ctx.deps, input, previewOnly),
      preview: (plan: PieceBinPlan) => previewPieceBin(ctx, plan),
      hasChanges: (plan: PieceBinPlan) => plan.targets.length > 0,
      // 프로젝트 조각 라이브러리만 — 사람이 조각 편집 창에서 입력 중이면 거부(piece_edit 와 같은 판정)
      targets: () => ({ scenes: [], workflow: false, pieces: true }),
      applyAsync: (plan: PieceBinPlan) => applyPieceBin(ctx, plan),
      report: (plan: PieceBinPlan, _style: unknown, extra: { savedNow: boolean; outcome: PieceBinOutcome | null }) => {
        const r = reportPieceBin(ctx, plan, extra.outcome);
        return extra.savedNow && r.structuredContent ? { ...r, structuredContent: { ...r.structuredContent, savedNow: true } } : r;
      },
      reportFailure: (plan: PieceBinPlan, error: unknown) =>
        refusal(`휴지통으로 보내는 중 오류가 났습니다: ${errorText(error, '휴지통으로 보내지 못했습니다.')} ${PARTIAL_CHANGE_NOTE}`, [], {
          project: plan.session.name,
        }),
      mayHaveChangedOnFailure: () => false,
      activity: (plan: PieceBinPlan, outcome: PieceBinOutcome) => {
        const done = outcome.results.filter((r): r is Extract<BinItemResult, { status: 'done' }> => r.status === 'done');
        return {
          tool: 'delete' as const,
          label: done.length === 1 ? done[0].label : `${done[0]?.label ?? ''} 외 ${Math.max(0, done.length - 1)}건`,
          changedCount: done.length,
          targets: done.map((r) => (r.target.kind === 'piece' ? refOf(plan.group, r.target.name as string) : plan.group)),
          // 항목마다 되돌리기 1항목 — 둘 이상이면 알림의 단추 한 번이 일부만 되돌리지 않게 단추를 달지 않는다
          linkUndo: done.length === 1,
        };
      },
    },
    previewOnly,
  );
}

// ── 2. trash_restore 의 target: 'piece' ──

export interface PieceBringBackInput {
  target: 'piece';
  ids: string[];
  onConflict?: AgentPieceConflictPolicy;
}

export const PIECE_ID_MAX_LENGTH = 100;
export const PIECE_ON_CONFLICT_OVERWRITE =
  "on_conflict의 덮어쓰기(overwrite)는 열려 있지 않습니다 — 'rename'(새 이름으로 되살림) 또는 'skip'(그 조각은 휴지통에 남김)만 씁니다.";
export const PIECE_ON_CONFLICT_BAD = "on_conflict는 'rename' 또는 'skip'이어야 합니다.";
export const PIECE_ON_CONFLICT_PIECE_ONLY = "on_conflict는 조각을 되살릴 때만 씁니다(target: 'piece').";

/** on_conflict 칸(조각 갈래만) */
export function parseOnConflict(v: unknown): AgentPieceConflictPolicy | undefined {
  if (v === undefined) return undefined;
  if (v === 'overwrite') throw new ActionInputError(PIECE_ON_CONFLICT_OVERWRITE);
  if (v !== 'rename' && v !== 'skip') throw new ActionInputError(PIECE_ON_CONFLICT_BAD);
  return v;
}

/** trash_restore 의 items(조각 갈래 — {id} 만) */
export function parsePieceBringBackItems(raws: readonly unknown[]): string[] {
  return raws.map((raw, at) => {
    const w = `items[${at}]`;
    const o = readItemArgs(raw, w, ['id']);
    return itemString(o, 'id', w, PIECE_ID_MAX_LENGTH, { required: true, nonEmpty: true }) as string;
  });
}

export const PIECE_BRING_BACK_PREPARE_HEAD =
  '조건에 맞지 않는 항목이 있어 아무것도 되살리지 않았습니다(되살린 조각 없음). 항목별 사유:';
export const PIECE_BRING_BACK_TWICE_REASON = '같은 휴지통 항목을 한 호출에 두 번 넣었습니다.';
export const PIECE_BRING_BACK_GONE_REASON =
  '지금 조각 휴지통에 그 id가 없습니다(이미 되살렸거나 사용자가 영구 삭제·비우기를 했을 수 있음). piece_list의 trash: true로 다시 읽으세요.';

export function pieceConflictReason(group: string, piece: string): string {
  return `${refOf(group, piece)}: 같은 이름의 조각에 글이 있어 되살리지 않았습니다(덮어쓰지 않음) — on_conflict: 'rename'(「${piece} (2)」 처럼 새 이름으로 — 씬의 ${refOf(group, piece)} 참조와는 이어지지 않음) 또는 'skip'(그 조각은 휴지통에 남김)을 선택해 다시 부르세요.`;
}

interface BringBackTarget {
  id: string;
  entry: AgentPieceBinEntry;
}

interface PieceBringBackPlan {
  session: AgentSessionView;
  ids: string[];
  targets: BringBackTarget[];
  onConflict?: AgentPieceConflictPolicy;
  conflicts: readonly { itemId: string; group: string; piece: string }[];
  fills: readonly { itemId: string; group: string; piece: string }[];
  recreateGroups: readonly string[];
}

type BinRead = { ok: true; items: readonly AgentPieceBinEntry[] } | { ok: false; reason: string };

function readPieceBin(deps: AgentReadDeps, session: AgentSessionView): BinRead {
  if (!deps.pieceBin) return { ok: false, reason: PIECE_BIN_UNAVAILABLE };
  try {
    return { ok: true, items: deps.pieceBin(session) };
  } catch (e) {
    return { ok: false, reason: pieceBinReadFailed(e) };
  }
}

export function preparePieceBringBack(
  session: AgentSessionView,
  deps: AgentReadDeps,
  input: PieceBringBackInput,
): Prepared<PieceBringBackPlan> {
  const read = readPieceBin(deps, session);
  if (!read.ok) return { ok: false, result: refusal(read.reason, []) };
  if (!deps.pieceBinPlan) return { ok: false, result: refusal(PIECE_BIN_UNAVAILABLE, []) };
  let problems: WriteProblem[] = [];
  let targets: BringBackTarget[] = [];
  let seen: string[] = [];
  input.ids.forEach((id, at) => {
    const add = (reason: string) => {
      problems = problems.concat([{ item: `items[${at}] 「${id}」`, reason }]);
    };
    if (seen.includes(id)) return add(PIECE_BRING_BACK_TWICE_REASON);
    seen = seen.concat([id]);
    const entry = read.items.find((x) => x.id === id);
    if (!entry) return add(PIECE_BRING_BACK_GONE_REASON);
    targets = targets.concat([{ id, entry }]);
  });
  if (problems.length > 0) return { ok: false, result: refusal(PIECE_BRING_BACK_PREPARE_HEAD, problems) };
  let plan;
  try {
    plan = deps.pieceBinPlan(session, input.ids);
  } catch (e) {
    return { ok: false, result: refusal(pieceBinReadFailed(e), []) };
  }
  if (plan.missing.length > 0) {
    return {
      ok: false,
      result: refusal(
        PIECE_BRING_BACK_PREPARE_HEAD,
        plan.missing.map((id) => ({ item: `「${id}」`, reason: PIECE_BRING_BACK_GONE_REASON })),
      ),
    };
  }
  if (plan.conflicts.length > 0 && !input.onConflict) {
    const at = (id: string) => input.ids.indexOf(id);
    return {
      ok: false,
      result: refusal(
        PIECE_BRING_BACK_PREPARE_HEAD,
        plan.conflicts.map((c) => ({ item: `items[${at(c.itemId)}] 「${c.itemId}」`, reason: pieceConflictReason(c.group, c.piece) })),
        { conflicts: plan.conflicts.map((c) => ({ id: c.itemId, reference: refOf(c.group, c.piece) })), onConflict: ['rename', 'skip'] },
      ),
    };
  }
  return {
    ok: true,
    plan: {
      session,
      ids: input.ids,
      targets,
      ...(input.onConflict ? { onConflict: input.onConflict } : {}),
      conflicts: plan.conflicts,
      fills: plan.fills,
      recreateGroups: plan.recreateGroups,
    },
    edits: [],
    fingerprint: JSON.stringify([
      targets.map((t) => [t.id, t.entry.group, t.entry.pieces.map((p) => [p.name, p.prompt, !!p.multi])]),
      plan.conflicts.map((c) => [c.itemId, c.piece]),
      plan.fills.map((c) => [c.itemId, c.piece]),
      plan.recreateGroups,
      Array.from(new Set(targets.map((t) => t.entry.group))).map((g) => groupRevisionNow(session, g)),
    ]),
  };
}

interface PieceBringBackRun extends AsyncWriteOutcome {
  result: AgentPieceBringBackOutcome;
}

function applyPieceBringBack(ctx: ActionContext<AgentReadDeps>, plan: PieceBringBackPlan): Promise<PieceBringBackRun> {
  const writer = ctx.deps.writer;
  if (!writer?.bringBackPieces) return Promise.reject(new Error(PIECE_BIN_UNAVAILABLE));
  const result = writer.bringBackPieces(plan.session, plan.ids, plan.onConflict);
  return Promise.resolve({ changed: result.restored.length > 0, result });
}

const isoOf = (ms: number): string | null => (Number.isFinite(ms) ? new Date(ms).toISOString() : null);

/** 미리보기의 조각마다 되살리는 방식(add·fill·rename·skip) */
function plannedHow(plan: PieceBringBackPlan, id: string, piece: string): 'add' | 'fill' | 'rename' | 'skip' {
  if (plan.conflicts.some((c) => c.itemId === id && c.piece === piece)) return plan.onConflict === 'rename' ? 'rename' : 'skip';
  if (plan.fills.some((c) => c.itemId === id && c.piece === piece)) return 'fill';
  return 'add';
}

function previewPieceBringBack(plan: PieceBringBackPlan): AgentToolResult {
  const notes = [WRITE_EACH_TARGET_NOTE, PIECE_BRING_BACK_NO_UNDO]
    .concat(plan.fills.length > 0 ? [PIECE_FILLED_NOTE] : [])
    .concat(plan.onConflict === 'rename' && plan.conflicts.length > 0 ? [PIECE_RENAMED_NOTE] : []);
  return sizedPreview({
    ok: true,
    preview: true,
    note: PREVIEW_NOTE,
    project: plan.session.name,
    target: 'piece',
    toRestore: plan.targets.map((t) => ({
      id: t.id,
      kind: t.entry.kind,
      group: t.entry.group,
      name: t.entry.name,
      pieces: t.entry.pieces.map((p) => ({ name: p.name, how: plannedHow(plan, t.id, p.name) })),
    })),
    ...(plan.recreateGroups.length > 0 ? { recreateGroups: plan.recreateGroups } : {}),
    notes,
  });
}

function reportPieceBringBack(plan: PieceBringBackPlan, run: PieceBringBackRun | null, savedNow: boolean): AgentToolResult {
  const out = run?.result;
  const rows = plan.targets.map((t) => {
    const restored = (out?.restored ?? []).filter((r) => r.itemId === t.id).map((r) => ({ name: r.piece, as: r.as, how: r.how }));
    const skipped = (out?.skipped ?? []).filter((r) => r.itemId === t.id).map((r) => r.piece);
    const base = { id: t.id, kind: t.entry.kind, group: t.entry.group, name: t.entry.name };
    if (!out || !out.applied) return { ...base, status: 'failed' as const, reason: out ? pieceConflictReason(t.entry.group, out.conflicts[0]?.piece ?? '') : PIECE_BIN_UNAVAILABLE };
    if ((out.missing ?? []).includes(t.id)) return { ...base, status: 'failed' as const, reason: PIECE_BRING_BACK_GONE_REASON };
    const status = restored.length === 0 ? ('skipped' as const) : skipped.length > 0 ? ('partial' as const) : ('restored' as const);
    return { ...base, status, pieces: restored, ...(skipped.length > 0 ? { skipped, stillInTrash: true } : {}) };
  });
  const restoredCount = (out?.restored ?? []).length;
  const groups = Array.from(new Set(plan.targets.map((t) => t.entry.group)));
  const hows = (out?.restored ?? []).map((r) => r.how);
  const notes = ([] as string[])
    .concat(hows.includes('filled') ? [PIECE_FILLED_NOTE] : [])
    .concat(hows.includes('renamed') ? [PIECE_RENAMED_NOTE] : [])
    .concat((out?.recreatedGroups ?? []).length > 0 ? [`그룹이 없어 다시 만들었습니다: ${(out?.recreatedGroups ?? []).map((g) => `「${g}」`).join(', ')}`] : []);
  const failed = rows.filter((r) => r.status === 'failed').length;
  const data = {
    ok: failed === 0,
    project: plan.session.name,
    target: 'piece',
    restoredCount,
    results: rows,
    groups: groups.map((g) => ({ group: g, revision: groupRevisionNow(plan.session, g) })),
    libraryRevision: libraryRevisionNow(plan.session),
    ...(notes.length > 0 ? { notes } : {}),
    undo: { label: null, note: PIECE_BRING_BACK_NO_UNDO },
    ...(savedNow ? { savedNow: true } : {}),
  };
  const r = okResult(data).result;
  return failed > 0 ? { ...r, ...(restoredCount === 0 ? { isError: true } : {}) } : r;
}

export function pieceBringBackNotice(count: number): string {
  return `에이전트가 조각 휴지통에서 조각 ${count}개를 되살렸습니다(되돌리기 없음)`;
}

/** trash_restore 의 target: 'piece' 실행(previewOnly = 계획 모드) */
export function runPieceBringBack(input: PieceBringBackInput, ctx: ActionContext<AgentReadDeps>, previewOnly: boolean): Promise<AgentToolResult> {
  const session = requireWriteSession(ctx.deps);
  return executeAsyncWrite(
    ctx,
    {
      session,
      prepare: () => preparePieceBringBack(session, ctx.deps, input),
      preview: (plan: PieceBringBackPlan) => previewPieceBringBack(plan),
      hasChanges: (plan: PieceBringBackPlan) => plan.targets.length > 0,
      targets: () => ({ scenes: [], workflow: false, pieces: true }),
      applyAsync: (plan: PieceBringBackPlan) => applyPieceBringBack(ctx, plan),
      report: (plan: PieceBringBackPlan, _style: unknown, extra: { savedNow: boolean; outcome: PieceBringBackRun | null }) =>
        reportPieceBringBack(plan, extra.outcome, extra.savedNow),
      reportFailure: (plan: PieceBringBackPlan, error: unknown) =>
        refusal(`되살리는 중 오류가 났습니다: ${errorText(error, '되살리지 못했습니다.')}`, [], { project: plan.session.name }),
      mayHaveChangedOnFailure: () => false,
      activity: (plan: PieceBringBackPlan, run: PieceBringBackRun) => {
        const restored = run.result.restored;
        return {
          tool: 'trash_restore' as const,
          label: pieceBringBackNotice(restored.length),
          changedCount: restored.length,
          targets: restored.map((r) => refOf(r.group, r.as)),
          // 되돌리기 기록이 없다 — 단추 없이 문구 그대로(queue_edit 와 같은 길)
          linkUndo: false,
          notice: pieceBringBackNotice(restored.length),
        };
      },
    },
    previewOnly,
  );
}

// ── 3. piece_list 의 trash: true ──

export interface PieceBinListInput {
  group: string | undefined;
  offset: number;
  limit: number;
}

export type PieceListRequest = ({ mode: 'list' } & PieceListInput) | ({ mode: 'trash' } & PieceBinListInput);

export const PIECE_TRASH_PROJECT_ONLY = "trash: true는 이 프로젝트의 조각 휴지통입니다 — scope는 생략하거나 'project'(전역 조각에는 휴지통이 없음).";
export const PIECE_TRASH_NO_QUERY = 'trash와 query는 함께 쓸 수 없습니다.';

/** piece_list 의 parse — trash: true 면 휴지통 갈래, 아니면 종전 목록(parsePieceList 그대로) */
export function parsePieceListRequest(args: unknown): PieceListRequest {
  const obj = readArgs(args, ['scope', 'group', 'query', 'offset', 'limit', 'trash', 'names_only']);
  const trash = obj.trash;
  if (trash !== undefined && typeof trash !== 'boolean') throw new ActionInputError('trash는 true 또는 false여야 합니다.');
  if (trash === true) {
    if (obj.scope !== undefined && obj.scope !== 'project') throw new ActionInputError(PIECE_TRASH_PROJECT_ONLY);
    if (obj.query !== undefined) throw new ActionInputError(PIECE_TRASH_NO_QUERY);
    if (obj.names_only !== undefined) throw new ActionInputError('trash와 names_only는 함께 쓸 수 없습니다.');
    return {
      mode: 'trash',
      group: itemString(obj, 'group', '입력', PIECE_GROUP_MAX_LENGTH, { nonEmpty: true }),
      offset: optInt(obj, 'offset', 0, 0, Number.MAX_SAFE_INTEGER),
      limit: optInt(obj, 'limit', PIECE_LIST_DEFAULT_LIMIT, 1, PIECE_LIST_MAX_LIMIT),
    };
  }
  const { trash: _t, ...rest } = obj;
  return { mode: 'list', ...parsePieceList(rest) };
}

export async function pieceListRun(input: PieceListRequest, deps: AgentReadDeps): Promise<AgentToolResult> {
  if (input.mode === 'trash') return pieceBinListRead(input, deps);
  const { mode: _m, ...rest } = input;
  return pieceList(rest, deps);
}

/** 읽기 도구와 같은 자르기(REFERENCED_PIECE_TEXT_MAX — 넘으면 truncated·length) */
function cutPrompt(prompt: string) {
  const cut = prompt.length > REFERENCED_PIECE_TEXT_MAX;
  return { prompt: cut ? prompt.slice(0, REFERENCED_PIECE_TEXT_MAX) : prompt, ...(cut ? { truncated: true, length: prompt.length } : {}) };
}

/**
 * 프로젝트 파일 안 휴지통(조각·사전 세팅·캐릭터 프리셋)의 보관 일수 — 앱의 단일 출처 projectJsonTrashRetention.PROJECT_JSON_TRASH_RETENTION_DAYS
 * 와 같은 값(이 폴더는 그 모듈을 불러오지 않는다 — 같은 값인지는 __tests__/projectJsonTrashRetention.test.ts 가 대조).
 */
export const PROJECT_TRASH_KEEP_DAYS = 14;

/** 휴지통 읽기 결과의 보관 기한 한 구절(조각·사전 세팅·캐릭터 프리셋 공용) */
export const PROJECT_TRASH_KEEP_NOTE = `휴지통 항목은 넣은 지(deletedAt) ${PROJECT_TRASH_KEEP_DAYS}일 뒤 자동으로 영구 삭제됩니다(그 프로젝트를 열 때 정리, 사용자·에이전트가 넣은 것 같음). 그 전에는 사용자가 비우거나 영구 삭제하기 전까지 남습니다(이 도구들은 비우거나 영구 삭제하지 않음).`;

export const PIECE_TRASH_LIST_NOTE = `되살리려면 trash_restore에 target: 'piece'와 items: [{ id }]를 넣으세요. ${PROJECT_TRASH_KEEP_NOTE}`;

export async function pieceBinListRead(input: PieceBinListInput, deps: AgentReadDeps): Promise<AgentToolResult> {
  const session = requireWriteSession(deps);
  const read = readPieceBin(deps, session);
  if (!read.ok) return toolError(read.reason);
  const list = input.group === undefined ? read.items : read.items.filter((x) => x.group === input.group);
  const page = list.slice(input.offset, input.offset + input.limit);
  const nextOffset = input.offset + page.length < list.length ? input.offset + page.length : null;
  const items = page.map((x) => ({
    id: x.id,
    kind: x.kind,
    group: x.group,
    name: x.name,
    deletedAt: isoOf(x.deletedAt),
    pieces: x.pieces.map((p) => ({ name: p.name, ...cutPrompt(p.prompt), ...(p.multi ? { multi: true } : {}) })),
  }));
  const { result, bytes } = okResult({
    project: session.name,
    trash: true,
    ...(input.group !== undefined ? { group: input.group } : {}),
    total: list.length,
    offset: input.offset,
    nextOffset,
    items,
    note: PIECE_TRASH_LIST_NOTE,
  });
  if (bytes > AGENT_RESULT_MAX_BYTES) return pageTooLarge(bytes, input.limit, input.offset);
  return result;
}

/** trash_restore 의 items 상한(조각 갈래도 같음) */
export const PIECE_BRING_BACK_MAX = TRASH_RESTORE_MAX;
