// AI 에이전트 덩어리 1 파트 1-3 — 씬 휴지통 읽기(scene_list 의 trash: true — 옛 trash_list)와 되살리기(trash_restore). 순수 TypeScript — 앱은 deps 로만.
//
// · 읽는 길 = deps.sceneBin(화면의 씬 휴지통 목록과 같은 조회 — 메모리에 읽어 둔 trash.json 기록을 읽기만, 폴더를 훑거나 파일을 쓰지 않는다).
//   이미지 휴지통은 이번에 다루지 않는다(이미지 도구는 뒤 묶음).
// · 휴지통 목록(읽기 — 2026-12-04 통폐합 1군에 scene_list 의 인자로 옮김, 처리기는 이 파일의 binListRead 그대로): 휴지통 안 이름(슬롯 — 되살리면 이 이름)·원래 이름·종류·넣은 실제 시각·에이전트 표시·기록 번호. 최근 것 먼저, 쪽 나누기·크기 상한은
//   다른 읽기 도구와 같다(조용히 자르지 않음). 목록 번호(listRevision)도 싣는다(쪽을 넘기는 사이 바뀌었는지 볼 때).
// · trash_restore(종류 edit·사람 확인 없음·되돌리기): 화면 「복원」과 같은 함수(실행기 bringBackScene → restoreSceneFromTrashRecorded).
//   **대조 기준 = 기록 하나의 번호**(agentRevision.binnedSceneRevision — 슬롯·종류·원래 이름·넣은 시각·표시). 목록 번호로 대조하면 사람이 다른 씬을
//   지우기만 해도 거부되고, 슬롯 이름만 보면 되살린 뒤 같은 이름을 다시 지운 「다른 씬」을 되살릴 수 있다 — 기록 번호는 둘 다 피한다.
//   준비 단계에서 전부 검사하고(없음·번호 다름·같은 이름 씬 있음·두 번) 하나라도 걸리면 아무것도 시작하지 않는다. 통과하면 차례로(applyEachInOrder),
//   **대상마다 서비스 호출 직전(동기)에 같은 기록이 아직 휴지통에 있는지·이름이 비었는지 다시 확인**한다. 전부 아니면 전무가 아니다.
//   되살린 씬의 이름 = 휴지통 안 이름, 자리 = 그 종류 목록 맨 끝(서비스 동작 그대로 — 원래 이름·자리로 되돌리지 않음).
// · 휴지통이 있는 삭제 1단계(2026-12-06): trash_restore 의 target: 'project' 갈래 — 프로젝트 휴지통에서 되살리기(agentProjectBin.ts, 열지 않음).
//   target 생략 = 'scene' = 위의 씬 동작 그대로. 범위는 입력으로 정한다(scope 함수 — 씬 project, 프로젝트 workspace).
// · 조각 휴지통(2026-12-08): trash_restore 의 target: 'piece' 갈래 — 항목 id 로 되살리기, 겹침은 on_conflict(rename·skip, 덮어쓰기 없음).
// · 사전 세팅·캐릭터 프리셋 휴지통(2026-12-12): target: 'preset'·'character_preset' 갈래(agentPresetBin.ts) — 조각 갈래와 같은 items: [{ id }]·on_conflict.
//   처리는 agentPieceBin.ts(되돌리기 기록 없음 — 다시 지우려면 delete 의 target: piece).
// · 묶음 5 파트 2(2026-12-08): trash_restore 의 target: 'image' 갈래 — 이미지 휴지통에서 되살리기(agentImageBin.ts — items 마다 scene·name·trashedAt,
//   씬마다 되돌리기 1항목, 같은 이름 파일이 있으면 되살리지 않음). 이 갈래만 따로 읽어 다른 갈래의 입력 검사·오류 글은 종전 그대로다.

import { ActionInputError, optInt, readArgs } from './agentActions';
import type { ActionContext, ActionDef } from './agentActions';
import type { AgentToolResult } from './agentEndpoint';
import { toolError } from './agentEndpoint';
import { okResult, pageTooLarge } from './agentReadShared';
import { binnedSceneListRevision, binnedSceneRevision, revisionOfScene, sceneListRevisionOfSession } from './agentRevision';
import {
  AGENT_RESULT_MAX_BYTES,
  PROJECT_NAME_MAX_LENGTH,
  SCENE_NAME_MAX_LENGTH,
  TRASH_LIST_DEFAULT_LIMIT,
  TRASH_LIST_MAX_LIMIT,
  TRASH_RESTORE_DESCRIPTION,
  TRASH_RESTORE_MAX,
} from './agentToolDefs';
import {
  applyEachInOrder,
  executeAsyncWrite,
  findScene,
  humanConflictReason,
  itemArray,
  itemString,
  PARTIAL_CHANGE_NOTE,
  PREVIEW_NOTE,
  readItemArgs,
  refusal,
  requireWriteSession,
  REVISION_CHANGED,
  REVISION_MAX_LENGTH,
  REVISION_OTHER_PROJECT,
  revisionProblem,
  sceneKindWord,
  sizedPreview,
  WRITE_EACH_TARGET_NOTE,
  writerAvailable,
} from './agentWriteShared';
import type { AsyncWriteOutcome, EachTargetResult, Prepared, WriteProblem } from './agentWriteShared';
import { WRITE_REASON_BUSY, WRITE_REASON_MIRROR } from './agentGate';
import type { AgentBinnedSceneView, AgentReadDeps, AgentSceneView, AgentSessionView } from './agentReadTools';
import { SCENE_BIN_RETENTION_NOTE, SCENE_DELETE_TARGET_BAD, SCENE_DELETE_TARGETS } from './agentSceneDelete';
import { parseProjectBringBackItem, runProjectBringBack } from './agentProjectBin';
import type { ProjectBringBackInput } from './agentProjectBin';
import { parseOnConflict, parsePieceBringBackItems, PIECE_ID_MAX_LENGTH, PIECE_ON_CONFLICT_PIECE_ONLY, runPieceBringBack } from './agentPieceBin';
import type { PieceBringBackInput } from './agentPieceBin';
import { IMAGE_BRING_BACK_MAX, isImageTarget, parseImageBringBackRequest, runImageBringBack, TRASHED_AT_MAX_LENGTH } from './agentImageBin';
import type { ImageBringBackInput } from './agentImageBin';
import { isPresetBinInput, isPresetTarget, parsePresetBringBackRequest, runPresetBringBack } from './agentPresetBin';
import type { PresetBringBackInput } from './agentPresetBin';
import { IMAGE_NAME_MAX_LENGTH } from './agentImageView';

// ── 공용: 휴지통 읽기 ──

export const SCENE_BIN_UNAVAILABLE =
  '이 창에서 씬 휴지통을 읽을 수 없어 실행하지 않았습니다. SDStudio 의 문제일 수 있으니 사용자에게 알려 주세요.';
export function sceneBinReadFailed(e: unknown): string {
  const msg = e instanceof Error && e.message ? e.message : String(e);
  return `씬 휴지통을 읽지 못해 실행하지 않았습니다(${msg}). 잠시 뒤 다시 시도하고, 계속 같으면 사용자에게 알려 주세요.`;
}

type BinRead = { ok: true; items: readonly AgentBinnedSceneView[] } | { ok: false; reason: string };

/** 지금 프로젝트의 씬 휴지통 기록(읽기만). 조회가 없거나 던지면 사유. */
function readBin(deps: AgentReadDeps, session: AgentSessionView): BinRead {
  if (!deps.sceneBin) return { ok: false, reason: SCENE_BIN_UNAVAILABLE };
  try {
    return { ok: true, items: deps.sceneBin(session) };
  } catch (e) {
    return { ok: false, reason: sceneBinReadFailed(e) };
  }
}

/** 최근 것 먼저, 같은 시각이면 이름순(화면 씬 휴지통의 최신순과 같은 방향) */
function newestFirst(items: readonly AgentBinnedSceneView[]): AgentBinnedSceneView[] {
  return [...items].sort((a, b) => b.deletedAt - a.deletedAt || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

function isoOf(ms: number): string | null {
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

export const SCENE_BIN_KEEP_NOTE = SCENE_BIN_RETENTION_NOTE;

// ── 씬 휴지통 목록(scene_list 의 trash: true — 2026-12-04 통폐합 1군 전에는 따로 있던 trash_list 도구) ──

export interface BinListInput {
  type: 'scene' | 'inpaint' | undefined;
  offset: number;
  limit: number;
}

/** scene_list 의 trash: true 갈래의 칸(type·offset·limit) — obj 는 scene_list 의 parse 가 readArgs 로 이미 읽은 입력. */
export function parseBinListFields(obj: Record<string, unknown>): BinListInput {
  const t = obj.type;
  if (t !== undefined && t !== 'scene' && t !== 'inpaint') throw new ActionInputError("type 은 'scene' 또는 'inpaint' 여야 합니다.");
  return {
    type: t as 'scene' | 'inpaint' | undefined,
    offset: optInt(obj, 'offset', 0, 0, 1_000_000),
    limit: optInt(obj, 'limit', TRASH_LIST_DEFAULT_LIMIT, 1, TRASH_LIST_MAX_LIMIT),
  };
}

export async function binListRead(input: BinListInput, deps: AgentReadDeps): Promise<AgentToolResult> {
  const session = requireWriteSession(deps);
  const read = readBin(deps, session);
  if (!read.ok) return toolError(read.reason);
  const all = newestFirst(read.items);
  const list = input.type ? all.filter((x) => x.type === input.type) : all;
  const page = list.slice(input.offset, input.offset + input.limit);
  const nextOffset = input.offset + page.length < list.length ? input.offset + page.length : null;
  const items = page.map((x) => ({
    name: x.name,
    originalName: x.originalName ?? x.name,
    type: x.type,
    trashedAt: isoOf(x.deletedAt),
    byAgent: !!x.byAgent,
    revision: binnedSceneRevision(session, x),
  }));
  const { result, bytes } = okResult({
    project: session.name,
    ...(input.type ? { type: input.type } : {}),
    total: list.length,
    offset: input.offset,
    nextOffset,
    listRevision: binnedSceneListRevision(session, read.items),
    items,
    note: `name 은 휴지통 안 이름(되살리면 이 이름이 됩니다 — 지울 때 휴지통에 같은 이름이 있었으면 originalName 과 다름). ${SCENE_BIN_KEEP_NOTE} 되살리려면 trash_restore 에 name 과 revision 을 그대로 넣으세요.`,
  });
  if (bytes > AGENT_RESULT_MAX_BYTES) return pageTooLarge(bytes, input.limit, input.offset);
  return result;
}

// ── trash_restore ──

export interface BringBackItem {
  name: string;
  revision: string;
}

export interface BringBackInput {
  /** 씬 갈래에는 칸이 없다(target 생략·'scene') — 프로젝트 갈래와 가르는 표시 */
  target?: undefined;
  items: BringBackItem[];
}

/** trash_restore 의 입력 — 씬 갈래(target 생략·'scene'), 프로젝트 갈래(target: 'project'), 조각 갈래(target: 'piece') */
export type TrashRestoreInput = BringBackInput | ProjectBringBackInput | PieceBringBackInput | ImageBringBackInput | PresetBringBackInput;

export const BRING_BACK_NEW_NAME_PROJECT_ONLY = "newName 은 프로젝트를 되살릴 때만 씁니다(target: 'project').";

/** trash_restore 의 parse — target 으로 갈래를 고른다(값을 더하기 쉽게 갈래마다 따로 읽음) */
export function parseBringBackRequest(args: unknown): TrashRestoreInput {
  // 이미지 갈래는 받는 칸이 달라 먼저 가른다(다른 갈래의 「알 수 없는 입력」 글은 종전 그대로)
  if (isImageTarget(args)) return parseImageBringBackRequest(args);
  if (isPresetTarget(args)) return parsePresetBringBackRequest(args, TRASH_RESTORE_MAX);
  const obj = readArgs(args, ['target', 'items', 'on_conflict']);
  const target = obj.target;
  if (target !== undefined && target !== 'scene' && target !== 'project' && target !== 'piece') {
    throw new ActionInputError(SCENE_DELETE_TARGET_BAD);
  }
  const raws = itemArray(obj, 'items', TRASH_RESTORE_MAX);
  if (target === 'piece') {
    const onConflict = parseOnConflict(obj.on_conflict);
    return { target: 'piece', ids: parsePieceBringBackItems(raws), ...(onConflict ? { onConflict } : {}) };
  }
  if (obj.on_conflict !== undefined) throw new ActionInputError(PIECE_ON_CONFLICT_PIECE_ONLY);
  if (target === 'project') {
    const items = raws.map((raw, at) => parseProjectBringBackItem(readItemArgs(raw, `items[${at}]`, ['name', 'revision', 'newName']), `items[${at}]`));
    return { target: 'project', items };
  }
  return { items: raws.map((raw, at) => sceneBringBackItem(raw, at, true)) };
}

/** 씬 갈래만(옛 모양) — target·newName 칸을 받지 않는다 */
export function parseBringBack(args: unknown): BringBackInput {
  const obj = readArgs(args, ['items']);
  return { items: itemArray(obj, 'items', TRASH_RESTORE_MAX).map((raw, at) => sceneBringBackItem(raw, at, false)) };
}

function sceneBringBackItem(raw: unknown, at: number, knowsNewName: boolean): BringBackItem {
  const w = `items[${at}]`;
  const o = readItemArgs(raw, w, knowsNewName ? ['name', 'revision', 'newName'] : ['name', 'revision']);
  if (o.newName !== undefined) throw new ActionInputError(`${w}: ${BRING_BACK_NEW_NAME_PROJECT_ONLY}`);
  return {
    name: itemString(o, 'name', w, SCENE_NAME_MAX_LENGTH, { required: true, nonEmpty: true }) as string,
    revision: itemString(o, 'revision', w, REVISION_MAX_LENGTH, { required: true, nonEmpty: true }) as string,
  };
}

export const BRING_BACK_PREPARE_HEAD =
  '조건에 맞지 않는 항목이 있어 아무것도 시작하지 않았습니다(되살린 씬 없음). 항목별 사유:';
export const BRING_BACK_TWICE_REASON = '같은 휴지통 항목을 한 호출에 두 번 넣었습니다.';
export const BRING_BACK_GONE_REASON =
  '지금 씬 휴지통에 그 이름이 없습니다(이미 되살렸거나, 사용자가 영구 삭제·비우기를 했거나, 보존 기간이 지나 지워졌을 수 있음). scene_list 의 trash: true 로 다시 읽으세요.';
export const BRING_BACK_CHANGED_REASON =
  '휴지통의 그 이름이 읽은 뒤 다른 기록이 됐습니다(되살린 뒤 같은 이름의 씬을 다시 지웠을 수 있음) — scene_list 의 trash: true 로 다시 읽고 새 revision 으로 정하세요.';
export const BRING_BACK_BLOCKED_REASON =
  '다른 SDStudio 창이 이 프로젝트를 쓰고 있어(다른 창 잠금) 되살리지 못했습니다. 그 창을 닫거나 그 창에서 되살리게 하세요.';
export const BRING_BACK_SKIPPED_REASON = '앞 항목이 실패해 시작하지 않았습니다(휴지통에 그대로).';
export const BRING_BACK_UNDO_NOTE =
  '되살리기마다 SDStudio 의 되돌리기 한 번씩입니다(되돌리면 그 씬이 다시 휴지통으로 갑니다).';

export function bringBackTakenReason(type: 'scene' | 'inpaint', name: string): string {
  return `같은 이름의 ${sceneKindWord(type)} 씬 「${name}」이(가) 이미 있어 되살리지 않습니다(합치지 않음) — 사용자에게 그 씬의 이름을 먼저 바꿔 달라고 하거나 scene_rename 으로 바꾼 뒤 다시 시도하세요.`;
}

interface BringBackTarget {
  at: number;
  name: string;
  type: 'scene' | 'inpaint';
  originalName: string;
  revision: string;
}

interface BringBackPlan {
  session: AgentSessionView;
  targets: BringBackTarget[];
}

/** 받은 번호와 지금 휴지통 기록의 대조 — 같으면 null. 다른 프로젝트 문구는 쓰기 도구 공용, 값이 다르면 이 도구의 문구. */
function itemRevisionProblem(given: string, current: string): string | null {
  const p = revisionProblem(given, current);
  return p === REVISION_CHANGED ? BRING_BACK_CHANGED_REASON : p;
}

export function prepareBringBack(session: AgentSessionView, deps: AgentReadDeps, input: BringBackInput): Prepared<BringBackPlan> {
  const read = readBin(deps, session);
  if (!read.ok) return { ok: false, result: refusal(read.reason, []) };
  let problems: WriteProblem[] = [];
  let targets: BringBackTarget[] = [];
  let seen: string[] = [];
  input.items.forEach((it, at) => {
    const add = (reason: string) => {
      problems = problems.concat([{ item: `items[${at}] 「${it.name}」`, reason }]);
    };
    if (seen.includes(it.name)) return add(BRING_BACK_TWICE_REASON);
    seen = seen.concat([it.name]);
    const entry = read.items.find((x) => x.name === it.name);
    if (!entry) return add(BRING_BACK_GONE_REASON);
    const revision = binnedSceneRevision(session, entry);
    const bad = itemRevisionProblem(it.revision, revision);
    if (bad) return add(bad);
    if (findScene(session, entry.type, entry.name)) return add(bringBackTakenReason(entry.type, entry.name));
    targets = targets.concat([{ at, name: entry.name, type: entry.type, originalName: entry.originalName ?? entry.name, revision }]);
  });
  if (problems.length > 0) return { ok: false, result: refusal(BRING_BACK_PREPARE_HEAD, problems) };
  return {
    ok: true,
    plan: { session, targets },
    edits: [],
    fingerprint: JSON.stringify(targets.map((t) => [t.name, t.revision])),
  };
}

interface BringBackOutcome extends AsyncWriteOutcome {
  results: EachTargetResult<BringBackTarget, AgentSceneView>[];
}

class BringBackStop extends Error {}

/** 대상 하나의 서비스 호출 직전(동기) 재확인 — 같은 기록이 아직 휴지통에 있는지·이름이 비었는지·사람과의 충돌. 통과면 null. */
function recheckBeforeBringBack(deps: AgentReadDeps, plan: BringBackPlan, t: BringBackTarget): string | null {
  const writer = deps.writer;
  const session = plan.session;
  if (!writer) return null;
  if (deps.getSession() !== session) return REVISION_OTHER_PROJECT;
  if (writer.mirrorNow(session)) return WRITE_REASON_MIRROR;
  if (writer.resourceBusyNow(session)) return WRITE_REASON_BUSY;
  const read = readBin(deps, session);
  if (!read.ok) return read.reason;
  const entry = read.items.find((x) => x.name === t.name);
  if (!entry) return BRING_BACK_GONE_REASON;
  if (binnedSceneRevision(session, entry) !== t.revision) return BRING_BACK_CHANGED_REASON;
  if (findScene(session, t.type, t.name)) return bringBackTakenReason(t.type, t.name);
  return humanConflictReason(writer.humanEditOwner(), writer.editingScenesNow(), { scenes: [], workflow: false });
}

function applyBringBack(ctx: ActionContext<AgentReadDeps>, plan: BringBackPlan): Promise<BringBackOutcome> {
  const deps = ctx.deps;
  const writer = deps.writer;
  if (!writer) return Promise.reject(new BringBackStop('쓰기 실행기가 없습니다.'));
  // applyEachInOrder 의 첫 run 은 이 동기 흐름 안에서 시작된다 — 재확인(동기) → bringBackScene(첫 await 전에 서비스 호출)
  const pending = applyEachInOrder(plan.targets, async (t): Promise<AgentSceneView> => {
    const why = recheckBeforeBringBack(deps, plan, t);
    if (why) throw new BringBackStop(why);
    const scene = await writer.bringBackScene(plan.session, t.name);
    if (!scene) throw new BringBackStop(BRING_BACK_BLOCKED_REASON);
    return scene;
  });
  return pending.then((results) => ({ changed: results.some((r) => r.status === 'done'), results }));
}

const errorText = (e: unknown): string =>
  e instanceof Error ? e.message || '되살리지 못했습니다.' : typeof e === 'string' && e ? e : '되살리지 못했습니다.';

function doneOf(outcome: BringBackOutcome | null): { target: BringBackTarget; scene: AgentSceneView }[] {
  return (outcome?.results ?? []).flatMap((r) => (r.status === 'done' ? [{ target: r.target, scene: r.value }] : []));
}

/** 건드린 종류의 지금 씬 목록 번호 */
function listRevisionsOf(plan: BringBackPlan): { scene?: string; inpaint?: string } {
  const types = Array.from(new Set(plan.targets.map((t) => t.type)));
  return Object.fromEntries(types.map((ty) => [ty, sceneListRevisionOfSession(plan.session, ty)]));
}

function reportBringBack(
  ctx: ActionContext<AgentReadDeps>,
  plan: BringBackPlan,
  extra: { savedNow: boolean; outcome: BringBackOutcome | null },
): AgentToolResult {
  const outcome = extra.outcome ?? { changed: false, results: [] };
  const session = plan.session;
  const rows = outcome.results.map((r) => {
    const base = { name: r.target.name, type: r.target.type, originalName: r.target.originalName };
    if (r.status === 'done') {
      const list = Array.from((r.target.type === 'scene' ? session.scenes : session.inpaints).keys());
      return {
        ...base,
        status: 'restored' as const,
        restoredAs: r.value.name,
        // 서비스 동작 그대로 — 그 종류 목록의 맨 끝에 들어간다(원래 자리로 옮기지 않음)
        place: { at: 'end' as const, index: list.indexOf(r.value.name), count: list.length },
        revision: revisionOfScene(session, r.value),
      };
    }
    if (r.status === 'failed') return { ...base, status: 'failed' as const, reason: errorText(r.error) };
    return { ...base, status: 'skipped' as const, reason: BRING_BACK_SKIPPED_REASON };
  });
  const restored = rows.filter((r) => r.status === 'restored').length;
  const failed = rows.filter((r) => r.status === 'failed').length;
  const data = {
    ok: failed === 0,
    project: session.name,
    restoredCount: restored,
    results: rows,
    listRevisions: listRevisionsOf(plan),
    undo:
      restored > 0
        ? { note: BRING_BACK_UNDO_NOTE }
        : { note: '되살린 씬이 없어 되돌리기 기록도 없습니다.' },
    ...(failed > 0 ? { note: WRITE_EACH_TARGET_NOTE } : {}),
    ...(extra.savedNow ? { savedNow: true } : {}),
  };
  const r = okResult(data).result;
  if (failed > 0) {
    const lines = [`${rows.length}개 중 ${restored}개를 되살렸고 ${failed}개는 실패했습니다(대상별 결과 — 전부 아니면 전무가 아님).`].concat(
      rows.filter((x) => x.status !== 'restored').map((x) => `- 「${x.name}」: ${(x as { reason?: string }).reason ?? ''}`),
    );
    return { ...r, content: [{ type: 'text', text: lines.join('\n') + '\n\n' + JSON.stringify(data) }], ...(restored === 0 ? { isError: true } : {}) };
  }
  return r;
}

function previewBringBack(plan: BringBackPlan): AgentToolResult {
  return sizedPreview({
    ok: true,
    preview: true,
    note: PREVIEW_NOTE,
    project: plan.session.name,
    toRestore: plan.targets.map((t) => ({ name: t.name, type: t.type, originalName: t.originalName })),
    notes: [
      '되살린 씬은 휴지통 안 이름(name)으로, 그 종류 목록의 맨 끝에 들어가고 이미지도 함께 돌아옵니다.',
      WRITE_EACH_TARGET_NOTE,
    ],
  });
}

function bringBackSteps(ctx: ActionContext<AgentReadDeps>, input: BringBackInput) {
  const session = requireWriteSession(ctx.deps);
  return {
    session,
    prepare: () => prepareBringBack(session, ctx.deps, input),
    preview: (plan: BringBackPlan) => previewBringBack(plan),
    hasChanges: (plan: BringBackPlan) => plan.targets.length > 0,
    // 되살릴 씬은 아직 목록에 없다 — 입력 중인 곳을 가릴 수 없을 때만 걸린다(편집 창 등록은 있을 수 없음)
    targets: (_plan: BringBackPlan) => ({ scenes: [], workflow: false }),
    applyAsync: (plan: BringBackPlan) => applyBringBack(ctx, plan),
    report: (plan: BringBackPlan, _style: unknown, extra: { savedNow: boolean; outcome: BringBackOutcome | null }) =>
      reportBringBack(ctx, plan, extra),
    reportFailure: (plan: BringBackPlan, error: unknown) =>
      refusal(`되살리는 중 오류가 났습니다: ${errorText(error)} ${PARTIAL_CHANGE_NOTE}`, [], { project: plan.session.name }),
    mayHaveChangedOnFailure: () => true,
    activity: (_plan: BringBackPlan, outcome: BringBackOutcome) => {
      const done = doneOf(outcome).map((x) => x.scene.name);
      return {
        tool: 'trash_restore' as const,
        label: ctx.deps.writer ? ctx.deps.writer.undoLabels.sceneBringBack(done) : '',
        changedCount: done.length,
        targets: done,
        // 되살리기마다 되돌리기 1항목 — 둘 이상이면 알림의 단추 한 번이 일부만 되돌리지 않게 단추를 달지 않는다
        linkUndo: done.length === 1,
      };
    },
  };
}

export const TRASH_RESTORE_DEF: ActionDef<TrashRestoreInput, AgentToolResult, AgentReadDeps> = {
  name: 'trash_restore',
  title: '씬 휴지통에서 되살리기',
  description: TRASH_RESTORE_DESCRIPTION,
  kind: 'edit',
  // 씬 = 열린 프로젝트 안, 프로젝트 = 작업 공간(열린 프로젝트가 없어도 됨)
  scope: (input) => (input.target === 'project' ? 'workspace' : 'project'),
  inputSchema: {
    type: 'object',
    properties: {
      target: { type: 'string', enum: [...SCENE_DELETE_TARGETS] },
      // 이미지 갈래(묶음 5 파트 2)의 씬 종류
      type: { type: 'string', enum: ['scene', 'inpaint'] },
      items: {
        type: 'array',
        minItems: 1,
        // 씬·프로젝트·조각은 TRASH_RESTORE_MAX, 이미지는 IMAGE_BRING_BACK_MAX — 갈래마다 parse 가 지킨다
        maxItems: Math.max(TRASH_RESTORE_MAX, IMAGE_BRING_BACK_MAX),
        items: {
          type: 'object',
          properties: {
            name: { type: 'string', minLength: 1, maxLength: Math.max(SCENE_NAME_MAX_LENGTH, IMAGE_NAME_MAX_LENGTH) },
            revision: {
              type: 'string',
              minLength: 1,
              maxLength: REVISION_MAX_LENGTH,
            },
            newName: { type: 'string', minLength: 1, maxLength: PROJECT_NAME_MAX_LENGTH },
            id: { type: 'string', minLength: 1, maxLength: PIECE_ID_MAX_LENGTH },
            scene: { type: 'string', minLength: 1, maxLength: SCENE_NAME_MAX_LENGTH },
            trashedAt: { type: 'string', minLength: 1, maxLength: TRASHED_AT_MAX_LENGTH },
          },
          // 씬·프로젝트 = name·revision, 조각·사전 세팅·캐릭터 프리셋 = id, 이미지 = scene·name·trashedAt(parse 가 갈래마다 확인)
          additionalProperties: false,
        },
      },
      on_conflict: { type: 'string', enum: ['rename', 'skip'] },
    },
    required: ['items'],
    additionalProperties: false,
  },
  parse: parseBringBackRequest,
  // 사람의 복원에는 확인 창이 없다(되살리기는 안전한 쪽) — 편집으로 본다. 씬·프로젝트는 되돌리기 기록이 있다. 조각(2026-12-08)은 화면 조각
  // 휴지통 「복원」처럼 기록이 없지만 delete 의 target: piece 로 다시 휴지통에 보낼 수 있다 — 값은 종전 그대로 'undo'(보고에 적음)
  humanConfirm: false,
  recovery: 'undo',
  available: writerAvailable,
  describe: (input) => {
    if (isPresetBinInput(input)) {
      const what = input.target === 'preset' ? '사전 세팅' : '캐릭터 프리셋';
      return input.ids.length === 1 ? `휴지통에서 ${what} 항목 「${input.ids[0]}」 되살리기` : `휴지통에서 ${what} 항목 ${input.ids.length}개 되살리기`;
    }
    if (input.target === 'image') {
      return input.items.length === 1
        ? `이미지 휴지통에서 「${input.items[0].scene}」 씬의 「${input.items[0].name}」 되살리기`
        : `이미지 휴지통에서 이미지 ${input.items.length}장 되살리기`;
    }
    if (input.target === 'piece') {
      return input.ids.length === 1 ? `조각 휴지통에서 항목 「${input.ids[0]}」 되살리기` : `조각 휴지통에서 항목 ${input.ids.length}개 되살리기`;
    }
    const what = input.target === 'project' ? '프로젝트' : '씬';
    return input.items.length === 1
      ? `휴지통에서 「${input.items[0].name}」 ${what} 되살리기`
      : `휴지통에서 ${what} ${input.items.length}개 되살리기`;
  },
  run: (input, ctx) =>
    isPresetBinInput(input)
      ? runPresetBringBack(input, ctx, false)
      : input.target === 'image'
      ? runImageBringBack(input, ctx, false)
      : input.target === 'project'
      ? runProjectBringBack(input, ctx, false)
      : input.target === 'piece'
        ? runPieceBringBack(input, ctx, false)
        : executeAsyncWrite(ctx, bringBackSteps(ctx, input), false),
  preview: (input, ctx) =>
    isPresetBinInput(input)
      ? runPresetBringBack(input, ctx, true)
      : input.target === 'image'
      ? runImageBringBack(input, ctx, true)
      : input.target === 'project'
      ? runProjectBringBack(input, ctx, true)
      : input.target === 'piece'
        ? runPieceBringBack(input, ctx, true)
        : executeAsyncWrite(ctx, bringBackSteps(ctx, input), true),
};
