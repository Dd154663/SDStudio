// AI 에이전트 — 사전 세팅·로컬 캐릭터 프리셋 휴지통 갈래(2026-12-12 사용자 결정). 순수 TypeScript — 앱은 deps(presetBin·presetBinPlan)와
// 실행기(binPresets·binCharacterPresets·bringBackPresets)로만.
//
// · delete 의 target: 'preset' — 한 작업 종류(workflow 생략 = 지금 고른 것, preset_read 과 같은 resolvePresetTarget)의 사전 세팅 이름들을 휴지통으로.
//   대조 번호 = preset_read 의 listRevision(presetListRevisionOf — preset_manage 와 같음, list_revision 칸). 그 작업 종류의 마지막 하나는 지우지
//   못한다. 지금 고른 것도 지울 수 있다 — 선택은 기록 함수가 남은 첫 사전 세팅으로 옮기고 결과의 selected 로 알린다.
//   그림체 카드 화면 종류(presetPanelOf 'cards' — 동결 등급)는 거절하고 그 화면 이름은 거절 사유에만 쓴다.
// · delete 의 target: 'character_preset' — 이 프로젝트의 캐릭터 프리셋 이름들을 휴지통으로. 대조 번호 = preset_read(characterPresets: true)의
//   revision(characterPresetRevisionOf — character_preset_write 와 같음, list_revision 칸). 적용 중이어도 지우고, 모든 작업 종류에서 푼 적용을
//   결과의 released 로 알린다. 캐릭터 프리셋 관리 창이 열려 있거나 순차 생성 중이면 거절(character_preset_write 와 같은 판정).
//   두 갈래 모두 준비 단계에서 전부 검사하고 하나라도 걸리면 아무것도 지우지 않는다(미리보기는 refused 로 함께). 한 호출 = 실행기 한 번 = 되돌리기 1항목.
// · trash_restore 의 target: 'preset'·'character_preset' — 휴지통 항목 id 로 되살린다(revision 없음 — id 는 한 번만 되살아남). 같은 이름이 있으면
//   기본은 거절 + 고를 수 있는 on_conflict(rename = 번호 붙인 새 이름, skip = 휴지통에 남김), 덮어쓰기는 없다. 되돌리기 기록이 없다(다시 지우려면 delete).
//   캐릭터 프리셋은 적용이 풀린 채로 돌아온다(결과 알림에 character_preset_write 의 apply 안내).
// · preset_read 의 trash: true — 사전 세팅 휴지통(workflow 로 좁힘), characterPresets: true 와 함께면 캐릭터 프리셋 휴지통. 쪽 나누기·크기 상한은
//   다른 읽기 도구와 같다. 영구 삭제·비우기는 열지 않는다.

import { presetPanelOf } from '../presetArrange';
import { ActionInputError, optInt, readArgs } from './agentActions';
import type { ActionContext } from './agentActions';
import type { AgentToolResult } from './agentEndpoint';
import { toolError } from './agentEndpoint';
import { okResult, pageTooLarge } from './agentReadShared';
import { parsePresetDetail, presetDetail, presetListRevisionOf, resolvePresetTarget } from './agentPromptTools';
import { noPanelReason, selectedView } from './agentPresetArrange';
import { CHARACTER_PRESET_CYCLING, CHARACTER_PRESET_MANAGER_OPEN, characterPresetRevisionOf } from './agentCharacterPresetWrite';
import {
  AGENT_RESULT_MAX_BYTES,
  PRESET_NAME_MAX_LENGTH,
  SCENE_DELETE_MAX,
  TRASH_LIST_DEFAULT_LIMIT,
  TRASH_LIST_MAX_LIMIT,
  WORKFLOW_TYPE_MAX_LENGTH,
} from './agentToolDefs';
import {
  executeAsyncWrite,
  itemArray,
  itemString,
  listRevisionProblem,
  NO_WRITER,
  PREVIEW_NOTE,
  readItemArgs,
  refusal,
  requireWriteSession,
  REVISION_MAX_LENGTH,
  revisionProblem,
  sizedPreview,
  sizedResult,
} from './agentWriteShared';
import type { AgentPieceConflictPolicy, AgentPresetBinMoved, AgentPresetBringBackOutcome, AsyncWriteOutcome, Prepared, WriteProblem } from './agentWriteShared';
import { PIECE_ID_MAX_LENGTH, PROJECT_TRASH_KEEP_NOTE, parseOnConflict } from './agentPieceBin';
import type { AgentPresetBinEntry, AgentReadDeps, AgentSessionView } from './agentReadTools';

/** delete·trash_restore 의 target 값 — 사전 세팅·캐릭터 프리셋 */
export type PresetBinTarget = 'preset' | 'character_preset';

/** 이 갈래의 입력인가(받는 칸이 달라 다른 갈래보다 먼저 가른다 — 다른 갈래의 「알 수 없는 입력」 글은 종전 그대로) */
export function isPresetTarget(args: unknown): boolean {
  if (!args || typeof args !== 'object' || Array.isArray(args)) return false;
  const t = (args as Record<string, unknown>).target;
  return t === 'preset' || t === 'character_preset';
}

/** 파싱된 입력이 이 갈래인가(delete·trash_restore 의 run·preview·describe 가 갈래를 고를 때 — 형식 좁히기) */
export function isPresetBinInput<T extends { target?: unknown }>(input: T | PresetBinInput | PresetBringBackInput): input is PresetBinInput | PresetBringBackInput {
  return input.target === 'preset' || input.target === 'character_preset';
}

const kindOf = (target: PresetBinTarget) => (target === 'preset' ? ('preset' as const) : ('characterPreset' as const));
const word = (target: PresetBinTarget) => (target === 'preset' ? '사전 세팅' : '캐릭터 프리셋');

// ── 공용 문구 ──

export const PRESET_BIN_UNAVAILABLE =
  '이 창에서 사전 세팅·캐릭터 프리셋 휴지통을 쓸 수 없어 실행하지 않았습니다. SDStudio의 문제일 수 있으니 사용자에게 알려 주세요.';

export function presetBinReadFailed(e: unknown): string {
  const msg = e instanceof Error && e.message ? e.message : String(e);
  return `사전 세팅·캐릭터 프리셋 휴지통을 읽지 못해 실행하지 않았습니다(${msg}). 잠시 뒤 다시 시도하고, 계속 같으면 사용자에게 알려 주세요.`;
}

/** 그림체 카드 화면(동결 등급)의 작업 종류 — 지우기·되살리기를 하지 않는다(사유 글에서만 화면 이름을 꺼낸다) */
export const PRESET_BIN_CARDS_REASON = (title: string) =>
  `「${title}」(이지 모드 화면)의 그림체는 이 도구로 지우거나 되살리지 않습니다 — 사용자가 SDStudio 화면에서 합니다.`;

export const PRESET_BIN_LAST_REASON = (title: string) =>
  `지우면 「${title}」의 사전 세팅이 하나도 남지 않습니다 — 그 작업 종류의 마지막 하나는 지울 수 없습니다(필요하면 preset_manage의 add로 하나를 만든 뒤 지우세요).`;

export const PRESET_BIN_UNDO_NOTE = '이 호출 하나가 SDStudio의 되돌리기 한 번입니다(선택·적용까지 함께 돌아옴).';

export const PRESET_BIN_EFFECT_NOTE = (target: PresetBinTarget) =>
  `되살리려면 trash_restore에 target: '${target}'와 items: [{ id: 결과의 trash.id }]를 넣으세요.`;

export const CHARACTER_PRESET_RELEASED_NOTE =
  '지운 캐릭터 프리셋이 적용돼 있던 작업 종류에서 그 적용(캐릭터 프롬프트·바이브·레퍼런스)을 뺐습니다 — released가 작업 종류별 개수입니다.';

export const CHARACTER_PRESET_RESTORED_NOTE =
  '되살린 캐릭터 프리셋은 적용이 풀린 상태입니다 — 다시 적용하려면 character_preset_write의 apply에 그 이름(as)을 넣으세요.';

export const PRESET_BRING_BACK_NO_UNDO =
  '사전 세팅·캐릭터 프리셋 되살리기에는 되돌리기 기록이 없습니다 — 다시 지우려면 delete로 휴지통에 보내세요.';

// ── 1. delete 의 target: 'preset'·'character_preset' ──

export interface PresetBinInput {
  target: PresetBinTarget;
  /** 사전 세팅만 — 생략 = 지금 고른 작업 종류 */
  workflow?: string;
  /** 사전 세팅 = preset_read 의 listRevision, 캐릭터 프리셋 = preset_read(characterPresets: true)의 revision */
  listRevision: string;
  names: string[];
}

export const PRESET_BIN_WORKFLOW_PRESET_ONLY = "workflow는 사전 세팅을 지울 때만 씁니다(target: 'preset').";

/** delete 의 parse — 이 갈래(target: preset·character_preset) */
export function parsePresetBinRequest(args: unknown): PresetBinInput {
  const obj = readArgs(args, ['target', 'workflow', 'list_revision', 'names']);
  const target = obj.target as PresetBinTarget;
  const listRevision = itemString(obj, 'list_revision', '입력', REVISION_MAX_LENGTH, { required: true, nonEmpty: true }) as string;
  const names = itemArray(obj, 'names', SCENE_DELETE_MAX).map((raw, at) => {
    if (typeof raw !== 'string' || raw.length === 0 || raw.length > PRESET_NAME_MAX_LENGTH) {
      throw new ActionInputError(`names[${at}]는 1~${PRESET_NAME_MAX_LENGTH}자의 ${word(target)} 이름이어야 합니다.`);
    }
    return raw;
  });
  if (target === 'character_preset') {
    if (obj.workflow !== undefined) throw new ActionInputError(PRESET_BIN_WORKFLOW_PRESET_ONLY);
    return { target, listRevision, names };
  }
  const workflow = itemString(obj, 'workflow', '입력', WORKFLOW_TYPE_MAX_LENGTH, { nonEmpty: true });
  return { target, ...(workflow !== undefined ? { workflow } : {}), listRevision, names };
}

export const PRESET_BIN_PREPARE_HEAD =
  '조건에 맞지 않는 항목이 있어 아무것도 지우지 않았습니다(휴지통으로 보낸 것 없음). 항목별 사유:';
export const PRESET_BIN_TWICE_REASON = '같은 이름을 한 호출에 두 번 넣었습니다.';
export const PRESET_BIN_MISSING = (title: string, name: string) =>
  `「${title}」에 「${name}」 사전 세팅이 없습니다. preset_read의 presetNames로 이름을 확인하세요.`;
export const PRESET_BIN_DUPLICATE_NAME = (title: string, name: string) =>
  `「${title}」에 「${name}」 이름의 사전 세팅이 여럿 있어 이름으로 가릴 수 없습니다. 먼저 preset_manage의 rename으로 이름을 다르게 바꾼 뒤 다시 읽고 시도하세요.`;
export const CHARACTER_PRESET_BIN_MISSING = (name: string) =>
  `「${name}」 캐릭터 프리셋이 이 프로젝트에 없습니다. preset_read의 characterPresets: true로 이름을 확인하세요.`;
export const PRESET_BIN_NOT_MOVED_REASON = '그사이 없어져 휴지통으로 보내지 않았습니다. 다시 읽으세요.';

interface PresetBinPlan {
  session: AgentSessionView;
  target: PresetBinTarget;
  /** 사전 세팅만 */
  workflow?: string;
  title: string;
  listRevision: string;
  names: string[];
  /** 미리보기에서만 — 실제 실행은 이것이 하나라도 있으면 시작하지 않는다 */
  refused: { name: string; reason: string }[];
}

/** 캐릭터 프리셋의 사람 충돌(관리 창·순차 생성) — character_preset_write 와 같은 판정. 실행기가 없으면 null(쓰기 불가) */
function characterBlockProblems(deps: AgentReadDeps): WriteProblem[] | null {
  const blockNow = deps.writer?.characterPresetBlockNow;
  if (!blockNow) return null;
  const block = blockNow();
  return ([] as WriteProblem[])
    .concat(block.managerOpen ? [{ item: '캐릭터 프리셋 관리 창', reason: CHARACTER_PRESET_MANAGER_OPEN }] : [])
    .concat(block.cycling ? [{ item: '순차 생성', reason: CHARACTER_PRESET_CYCLING }] : []);
}

const characterNamesOf = (session: AgentSessionView) => Array.from(session.characterPresets?.keys() ?? []);

export function preparePresetBin(
  session: AgentSessionView,
  deps: AgentReadDeps,
  input: PresetBinInput,
  previewOnly: boolean,
): Prepared<PresetBinPlan> {
  let problems: WriteProblem[] = [];
  let refused: { name: string; reason: string }[] = [];
  let names: string[] = [];
  let seen: string[] = [];
  const each = (check: (name: string) => string | null) =>
    input.names.forEach((name, at) => {
      const reason = seen.includes(name) ? PRESET_BIN_TWICE_REASON : check(name);
      seen = seen.concat([name]);
      if (reason) {
        problems = problems.concat([{ item: `names[${at}] 「${name}」`, reason }]);
        refused = refused.concat([{ name, reason }]);
      } else names = names.concat([name]);
    });

  if (input.target === 'character_preset') {
    const blocked = characterBlockProblems(deps);
    if (!blocked) return { ok: false, result: refusal(NO_WRITER, []) };
    const current = characterPresetRevisionOf(session);
    const bad = revisionProblem(input.listRevision, current, 'list');
    if (bad) return { ok: false, result: refusal(PRESET_BIN_PREPARE_HEAD, [{ item: '캐릭터 프리셋 목록', reason: bad }]) };
    if (blocked.length > 0) return { ok: false, result: refusal(PRESET_BIN_PREPARE_HEAD, blocked) };
    const live = characterNamesOf(session);
    each((name) => (live.includes(name) ? null : CHARACTER_PRESET_BIN_MISSING(name)));
    if (problems.length > 0 && !previewOnly) return { ok: false, result: refusal(PRESET_BIN_PREPARE_HEAD, problems) };
    return {
      ok: true,
      plan: { session, target: input.target, title: '캐릭터 프리셋', listRevision: current, names, refused },
      edits: [],
      fingerprint: JSON.stringify([current, names]),
    };
  }

  // 작업 종류 고르기 = preset_read·preset_manage 와 같은 함수(생략 = 지금 고른 것, 모르는 종류·변형 종류 거부 문구도 같음)
  const resolved = resolvePresetTarget(session, deps, { workflow: input.workflow, name: undefined });
  if (!resolved.ok) return { ok: false, result: resolved.error };
  const type = resolved.target.type;
  const title = resolved.target.def.title;
  const listItem = `「${title}」 사전 세팅 목록`;
  const current = presetListRevisionOf(session);
  const bad = listRevisionProblem(input.listRevision, current);
  if (bad) return { ok: false, result: refusal(PRESET_BIN_PREPARE_HEAD, [{ item: listItem, reason: bad }]) };
  const panel = presetPanelOf(resolved.target.def.editor);
  if (panel === 'cards') return { ok: false, result: refusal(PRESET_BIN_PREPARE_HEAD, [{ item: listItem, reason: PRESET_BIN_CARDS_REASON(title) }]) };
  if (!panel) return { ok: false, result: refusal(PRESET_BIN_PREPARE_HEAD, [{ item: listItem, reason: noPanelReason(title) }]) };
  const live = (session.presets?.get(type) ?? []).map((p) => String(p?.name ?? ''));
  each((name) => {
    const count = live.filter((n) => n === name).length;
    if (count === 0) return PRESET_BIN_MISSING(title, name);
    if (count > 1) return PRESET_BIN_DUPLICATE_NAME(title, name);
    return null;
  });
  if (names.length > 0 && live.length - names.length < 1) {
    const reason = PRESET_BIN_LAST_REASON(title);
    problems = problems.concat([{ item: listItem, reason }]);
    refused = refused.concat(names.map((name) => ({ name, reason })));
    names = [];
  }
  if (problems.length > 0 && !previewOnly) return { ok: false, result: refusal(PRESET_BIN_PREPARE_HEAD, problems) };
  return {
    ok: true,
    plan: { session, target: input.target, workflow: type, title, listRevision: current, names, refused },
    edits: [],
    fingerprint: JSON.stringify([current, type, names]),
  };
}

/** 지우면 풀릴 적용 항목(작업 종류별 개수 — 미리보기용 어림, 실제 값은 실행기의 released) */
function appliedCountsOf(session: AgentSessionView, names: readonly string[]): Record<string, number> {
  const set = new Set(names);
  const out: Record<string, number> = {};
  for (const [type, shared] of Array.from(session.presetShareds?.entries() ?? [])) {
    if (!shared || typeof shared !== 'object') continue;
    let n = 0;
    for (const key of ['vibes', 'characterReferences', 'characterPrompts']) {
      const items = (shared as Record<string, unknown>)[key];
      if (Array.isArray(items)) n += items.filter((x) => !!x && typeof x === 'object' && set.has((x as { fromPreset?: string }).fromPreset ?? '')).length;
    }
    if (n > 0) out[type] = n;
  }
  return out;
}

type PresetBinRun = AsyncWriteOutcome & { moved: AgentPresetBinMoved & { released?: { byWorkflow: Record<string, number>; total: number } }; label: string };

const errorText = (e: unknown, fallback: string): string =>
  e instanceof Error ? e.message || fallback : typeof e === 'string' && e ? e : fallback;

function binLabelOf(deps: AgentReadDeps, plan: PresetBinPlan): string {
  const labels = deps.writer?.undoLabels;
  const f = plan.target === 'preset' ? labels?.presetBin : labels?.characterPresetBin;
  if (f) return f(plan.names);
  return `에이전트: ${word(plan.target)} 삭제: ${plan.names.join(', ')}`;
}

function applyPresetBin(ctx: ActionContext<AgentReadDeps>, plan: PresetBinPlan): Promise<PresetBinRun> {
  const writer = ctx.deps.writer;
  const label = binLabelOf(ctx.deps, plan);
  if (plan.target === 'preset') {
    if (!writer?.binPresets) return Promise.reject(new Error(PRESET_BIN_UNAVAILABLE));
    const moved = writer.binPresets(plan.session, plan.workflow as string, plan.names, label);
    return Promise.resolve({ changed: moved.items.length > 0, moved, label });
  }
  if (!writer?.binCharacterPresets) return Promise.reject(new Error(PRESET_BIN_UNAVAILABLE));
  const moved = writer.binCharacterPresets(plan.session, plan.names, label);
  return Promise.resolve({ changed: moved.items.length > 0, moved, label });
}

function reportPresetBin(plan: PresetBinPlan, run: PresetBinRun | null, savedNow: boolean): AgentToolResult {
  const moved = run?.moved;
  const rows = plan.names.map((name) => {
    const item = moved?.items.find((i) => i.name === name);
    if (item) return { name, status: 'trashed' as const, trash: { id: item.id } };
    return { name, status: 'failed' as const, reason: moved?.refused ?? PRESET_BIN_NOT_MOVED_REASON };
  });
  const trashed = rows.filter((r) => r.status === 'trashed').length;
  const failed = rows.length - trashed;
  const released = moved?.released;
  const notes = ([] as string[])
    .concat(trashed > 0 ? [PRESET_BIN_EFFECT_NOTE(plan.target)] : [])
    .concat(released && released.total > 0 ? [CHARACTER_PRESET_RELEASED_NOTE] : []);
  const data = {
    ok: failed === 0,
    project: plan.session.name,
    target: plan.target,
    ...(plan.target === 'preset' ? { workflow: plan.workflow } : {}),
    trashedCount: trashed,
    results: rows,
    ...(plan.target === 'preset'
      ? { selected: selectedView(plan.session), listRevision: presetListRevisionOf(plan.session) }
      : { released: released ?? { byWorkflow: {}, total: 0 }, revision: characterPresetRevisionOf(plan.session) }),
    ...(notes.length > 0 ? { notes } : {}),
    undo: trashed > 0 && run ? { label: run.label, note: PRESET_BIN_UNDO_NOTE } : { label: null, note: '지운 것이 없어 되돌리기 기록도 없습니다.' },
    ...(savedNow ? { savedNow: true } : {}),
  };
  const r = sizedResult(data, () => data);
  return trashed === 0 ? { ...r, isError: true } : r;
}

function previewPresetBin(plan: PresetBinPlan): AgentToolResult {
  const sel = plan.session.selectedWorkflow;
  const movesSelection =
    plan.target === 'preset' && sel?.workflowType === plan.workflow && sel?.presetName !== undefined && plan.names.includes(sel.presetName);
  const rest = plan.target === 'preset' ? (plan.session.presets?.get(plan.workflow as string) ?? []).map((p) => String(p?.name ?? '')).filter((n) => !plan.names.includes(n)) : [];
  return sizedPreview({
    ok: true,
    preview: true,
    note: PREVIEW_NOTE,
    project: plan.session.name,
    target: plan.target,
    ...(plan.target === 'preset' ? { workflow: plan.workflow } : {}),
    toTrash: plan.names,
    refused: plan.refused,
    ...(plan.target === 'preset' ? { listRevision: plan.listRevision } : { revision: plan.listRevision }),
    ...(movesSelection ? { selectionAfter: rest[0] ?? null } : {}),
    ...(plan.target === 'character_preset' ? { appliedIn: appliedCountsOf(plan.session, plan.names) } : {}),
    notes: [PRESET_BIN_EFFECT_NOTE(plan.target)].concat(
      plan.refused.length > 0 ? ['실제로 부르면 거부될 항목(refused)이 하나라도 있을 때는 아무것도 지우지 않습니다 — 빼고 부르거나 사유를 해결한 뒤 부르세요.'] : [],
    ),
  });
}

/** delete 의 target: 'preset'·'character_preset' 실행(previewOnly = 계획 모드) */
export function runPresetBin(input: PresetBinInput, ctx: ActionContext<AgentReadDeps>, previewOnly: boolean): Promise<AgentToolResult> {
  const session = requireWriteSession(ctx.deps);
  return executeAsyncWrite(
    ctx,
    {
      session,
      prepare: () => preparePresetBin(session, ctx.deps, input, previewOnly),
      preview: (plan: PresetBinPlan) => previewPresetBin(plan),
      hasChanges: (plan: PresetBinPlan) => plan.names.length > 0,
      // 사전 세팅 목록·선택, 캐릭터 프리셋의 적용 해제는 공용 설정을 고친다 — 사람이 사전 세팅·공용 설정 칸에서 입력 중이면 거부
      targets: () => ({ scenes: [], workflow: true }),
      applyAsync: (plan: PresetBinPlan) => applyPresetBin(ctx, plan),
      report: (plan: PresetBinPlan, _style: unknown, extra: { savedNow: boolean; outcome: PresetBinRun | null }) =>
        reportPresetBin(plan, extra.outcome, extra.savedNow),
      reportFailure: (plan: PresetBinPlan, error: unknown) =>
        refusal(`휴지통으로 보내는 중 오류가 났습니다: ${errorText(error, '휴지통으로 보내지 못했습니다.')}`, [], { project: plan.session.name }),
      mayHaveChangedOnFailure: () => false,
      activity: (plan: PresetBinPlan, run: PresetBinRun) => ({
        tool: 'delete' as const,
        label: run.label,
        changedCount: run.moved.items.length,
        targets: run.moved.items.map((i) => i.name),
        linkUndo: true,
      }),
    },
    previewOnly,
  );
}

// ── 2. trash_restore 의 target: 'preset'·'character_preset' ──

export interface PresetBringBackInput {
  target: PresetBinTarget;
  ids: string[];
  onConflict?: AgentPieceConflictPolicy;
}

/** trash_restore 의 parse — 이 갈래(items 는 {id} 만, on_conflict 는 조각 갈래와 같은 rename·skip) */
export function parsePresetBringBackRequest(args: unknown, max: number): PresetBringBackInput {
  const obj = readArgs(args, ['target', 'items', 'on_conflict']);
  const target = obj.target as PresetBinTarget;
  const ids = itemArray(obj, 'items', max).map((raw, at) => {
    const w = `items[${at}]`;
    const o = readItemArgs(raw, w, ['id']);
    return itemString(o, 'id', w, PIECE_ID_MAX_LENGTH, { required: true, nonEmpty: true }) as string;
  });
  const onConflict = parseOnConflict(obj.on_conflict);
  return { target, ids, ...(onConflict ? { onConflict } : {}) };
}

export const PRESET_BRING_BACK_PREPARE_HEAD =
  '조건에 맞지 않는 항목이 있어 아무것도 되살리지 않았습니다. 항목별 사유:';
export const PRESET_BRING_BACK_TWICE_REASON = '같은 휴지통 항목을 한 호출에 두 번 넣었습니다.';
export const PRESET_BRING_BACK_GONE_REASON =
  '지금 휴지통에 그 id가 없습니다(이미 되살렸거나 사용자가 영구 삭제·비우기를 했을 수 있음). preset_read의 trash: true로 다시 읽으세요.';
export const PRESET_BRING_BACK_KIND_REASON = (actual: PresetBinTarget) =>
  `그 id는 ${word(actual)} 휴지통 항목입니다 — target: '${actual}'로 부르세요.`;
export const PRESET_BRING_BACK_UNKNOWN_WORKFLOW = (type: string) =>
  `그 사전 세팅의 작업 종류 「${type}」를 이 앱이 모릅니다 — 되살리지 않습니다. 사용자에게 알려 주세요.`;
export const PRESET_SKIPPED_REASON = "같은 이름이 있어 휴지통에 남겼습니다(on_conflict: 'skip').";

export function presetConflictReason(target: PresetBinTarget, name: string): string {
  return `같은 이름의 ${word(target)} 「${name}」이 있어 되살리지 않았습니다(덮어쓰지 않음) — on_conflict: 'rename'(번호를 붙인 새 이름으로) 또는 'skip'(휴지통에 남김)을 선택해 다시 부르세요.`;
}

interface PresetBringBackPlan {
  session: AgentSessionView;
  target: PresetBinTarget;
  ids: string[];
  entries: AgentPresetBinEntry[];
  onConflict?: AgentPieceConflictPolicy;
  conflicts: readonly { itemId: string; name: string }[];
}

type PresetBinRead = { ok: true; items: readonly AgentPresetBinEntry[] } | { ok: false; reason: string };

function readPresetBin(deps: AgentReadDeps, session: AgentSessionView): PresetBinRead {
  if (!deps.presetBin) return { ok: false, reason: PRESET_BIN_UNAVAILABLE };
  try {
    return { ok: true, items: deps.presetBin(session) };
  } catch (e) {
    return { ok: false, reason: presetBinReadFailed(e) };
  }
}

const targetOfKind = (kind: AgentPresetBinEntry['kind']): PresetBinTarget => (kind === 'preset' ? 'preset' : 'character_preset');

export function preparePresetBringBack(
  session: AgentSessionView,
  deps: AgentReadDeps,
  input: PresetBringBackInput,
): Prepared<PresetBringBackPlan> {
  const read = readPresetBin(deps, session);
  if (!read.ok) return { ok: false, result: refusal(read.reason, []) };
  if (!deps.presetBinPlan) return { ok: false, result: refusal(PRESET_BIN_UNAVAILABLE, []) };
  let problems: WriteProblem[] = [];
  if (input.target === 'character_preset') {
    const blocked = characterBlockProblems(deps);
    if (!blocked) return { ok: false, result: refusal(NO_WRITER, []) };
    problems = problems.concat(blocked);
  }
  let entries: AgentPresetBinEntry[] = [];
  let seen: string[] = [];
  input.ids.forEach((id, at) => {
    const add = (reason: string) => {
      problems = problems.concat([{ item: `items[${at}] 「${id}」`, reason }]);
    };
    if (seen.includes(id)) return add(PRESET_BRING_BACK_TWICE_REASON);
    seen = seen.concat([id]);
    const entry = read.items.find((x) => x.id === id);
    if (!entry) return add(PRESET_BRING_BACK_GONE_REASON);
    if (entry.kind !== kindOf(input.target)) return add(PRESET_BRING_BACK_KIND_REASON(targetOfKind(entry.kind)));
    if (entry.kind === 'preset') {
      const def = deps.workflowDef(entry.workflowType ?? '');
      if (!def) return add(PRESET_BRING_BACK_UNKNOWN_WORKFLOW(entry.workflowType ?? ''));
      const panel = presetPanelOf(def.editor);
      if (panel === 'cards') return add(PRESET_BIN_CARDS_REASON(def.title));
      if (!panel) return add(noPanelReason(def.title));
    }
    entries = entries.concat([entry]);
  });
  if (problems.length > 0) return { ok: false, result: refusal(PRESET_BRING_BACK_PREPARE_HEAD, problems) };
  let conflicts;
  try {
    conflicts = deps.presetBinPlan(session, input.ids);
  } catch (e) {
    return { ok: false, result: refusal(presetBinReadFailed(e), []) };
  }
  if (conflicts.length > 0 && !input.onConflict) {
    const at = (id: string) => input.ids.indexOf(id);
    return {
      ok: false,
      result: refusal(
        PRESET_BRING_BACK_PREPARE_HEAD,
        conflicts.map((c) => ({ item: `items[${at(c.itemId)}] 「${c.itemId}」`, reason: presetConflictReason(input.target, c.name) })),
        { conflicts: conflicts.map((c) => ({ id: c.itemId, name: c.name })), onConflict: ['rename', 'skip'] },
      ),
    };
  }
  return {
    ok: true,
    plan: {
      session,
      target: input.target,
      ids: input.ids,
      entries,
      ...(input.onConflict ? { onConflict: input.onConflict } : {}),
      conflicts: conflicts.map((c) => ({ itemId: c.itemId, name: c.name })),
    },
    edits: [],
    fingerprint: JSON.stringify([
      entries.map((e) => [e.id, e.name, e.workflowType ?? null]),
      conflicts.map((c) => [c.itemId, c.name]),
      input.target === 'preset' ? presetListRevisionOf(session) : characterPresetRevisionOf(session),
    ]),
  };
}

interface PresetBringBackRun extends AsyncWriteOutcome {
  result: AgentPresetBringBackOutcome;
}

function applyPresetBringBack(ctx: ActionContext<AgentReadDeps>, plan: PresetBringBackPlan): Promise<PresetBringBackRun> {
  const writer = ctx.deps.writer;
  if (!writer?.bringBackPresets) return Promise.reject(new Error(PRESET_BIN_UNAVAILABLE));
  const result = writer.bringBackPresets(plan.session, plan.ids, plan.onConflict);
  const changed = result.entries.some((e) => e.status === 'restored' || e.status === 'renamed');
  return Promise.resolve({ changed, result });
}

function previewPresetBringBack(plan: PresetBringBackPlan): AgentToolResult {
  const conflicted = (id: string) => plan.conflicts.some((c) => c.itemId === id);
  return sizedPreview({
    ok: true,
    preview: true,
    note: PREVIEW_NOTE,
    project: plan.session.name,
    target: plan.target,
    toRestore: plan.entries.map((e) => ({
      id: e.id,
      name: e.name,
      ...(e.workflowType !== undefined ? { workflow: e.workflowType } : {}),
      how: conflicted(e.id) ? (plan.onConflict === 'rename' ? 'rename' : 'skip') : 'restore',
    })),
    notes: [PRESET_BRING_BACK_NO_UNDO].concat(plan.target === 'character_preset' ? [CHARACTER_PRESET_RESTORED_NOTE] : []),
  });
}

function reportPresetBringBack(plan: PresetBringBackPlan, run: PresetBringBackRun | null, savedNow: boolean): AgentToolResult {
  const out = run?.result;
  const rows = plan.ids.map((id) => {
    const entry = plan.entries.find((e) => e.id === id);
    const base = { id, name: entry?.name ?? '', ...(entry?.workflowType !== undefined ? { workflow: entry.workflowType } : {}) };
    if (!out) return { ...base, status: 'failed' as const, reason: PRESET_BIN_UNAVAILABLE };
    if (!out.applied) return { ...base, status: 'failed' as const, reason: presetConflictReason(plan.target, entry?.name ?? '') };
    const e = out.entries.find((x) => x.itemId === id);
    if (!e) return { ...base, status: 'failed' as const, reason: PRESET_BRING_BACK_GONE_REASON };
    if (e.status === 'restored' || e.status === 'renamed') return { ...base, status: e.status, as: e.as ?? base.name };
    if (e.status === 'skipped') return { ...base, status: 'skipped' as const, reason: PRESET_SKIPPED_REASON };
    return { ...base, status: 'failed' as const, reason: (out.missing ?? []).includes(id) ? PRESET_BRING_BACK_GONE_REASON : e.reason ?? '되살리지 못했습니다.' };
  });
  const restoredCount = rows.filter((r) => r.status === 'restored' || r.status === 'renamed').length;
  const failed = rows.filter((r) => r.status === 'failed').length;
  const data = {
    ok: failed === 0,
    project: plan.session.name,
    target: plan.target,
    restoredCount,
    results: rows,
    ...(plan.target === 'preset' ? { listRevision: presetListRevisionOf(plan.session) } : { revision: characterPresetRevisionOf(plan.session) }),
    ...(plan.target === 'character_preset' && restoredCount > 0 ? { notes: [CHARACTER_PRESET_RESTORED_NOTE] } : {}),
    undo: { label: null, note: PRESET_BRING_BACK_NO_UNDO },
    ...(savedNow ? { savedNow: true } : {}),
  };
  const r = okResult(data).result;
  return failed > 0 && restoredCount === 0 ? { ...r, isError: true } : r;
}

export function presetBringBackNotice(target: PresetBinTarget, count: number): string {
  return `에이전트가 휴지통에서 ${word(target)} ${count}개를 되살렸습니다(되돌리기 없음)`;
}

/** trash_restore 의 target: 'preset'·'character_preset' 실행(previewOnly = 계획 모드) */
export function runPresetBringBack(input: PresetBringBackInput, ctx: ActionContext<AgentReadDeps>, previewOnly: boolean): Promise<AgentToolResult> {
  const session = requireWriteSession(ctx.deps);
  return executeAsyncWrite(
    ctx,
    {
      session,
      prepare: () => preparePresetBringBack(session, ctx.deps, input),
      preview: (plan: PresetBringBackPlan) => previewPresetBringBack(plan),
      hasChanges: (plan: PresetBringBackPlan) => plan.entries.length > 0,
      // 사전 세팅 목록에 넣는다 — 사람이 사전 세팅 칸에서 입력 중이면 거부. 캐릭터 프리셋은 공용 설정을 고치지 않는다(관리 창·순차 생성은 준비 단계)
      targets: () => ({ scenes: [], workflow: input.target === 'preset' }),
      applyAsync: (plan: PresetBringBackPlan) => applyPresetBringBack(ctx, plan),
      report: (plan: PresetBringBackPlan, _style: unknown, extra: { savedNow: boolean; outcome: PresetBringBackRun | null }) =>
        reportPresetBringBack(plan, extra.outcome, extra.savedNow),
      reportFailure: (plan: PresetBringBackPlan, error: unknown) =>
        refusal(`되살리는 중 오류가 났습니다: ${errorText(error, '되살리지 못했습니다.')}`, [], { project: plan.session.name }),
      mayHaveChangedOnFailure: () => false,
      activity: (plan: PresetBringBackPlan, run: PresetBringBackRun) => {
        const done = run.result.entries.filter((e) => e.status === 'restored' || e.status === 'renamed');
        return {
          tool: 'trash_restore' as const,
          label: presetBringBackNotice(plan.target, done.length),
          changedCount: done.length,
          targets: done.map((e) => e.as ?? e.name),
          // 되돌리기 기록이 없다 — 단추 없이 문구 그대로(조각 되살리기와 같은 길)
          linkUndo: false,
          notice: presetBringBackNotice(plan.target, done.length),
        };
      },
    },
    previewOnly,
  );
}

// ── 3. preset_read 의 trash: true ──

type PresetDetailInput = ReturnType<typeof parsePresetDetail>;

export interface PresetBinListInput {
  kind: 'preset' | 'characterPreset';
  workflow: string | undefined;
  offset: number;
  limit: number;
}

export type PresetDetailRequest = ({ mode: 'detail' } & PresetDetailInput) | ({ mode: 'trash' } & PresetBinListInput);

export const PRESET_TRASH_NO_NAME = 'trash: true와 name은 함께 쓰지 않습니다(휴지통 목록은 이름 없이 읽음).';
export const PRESET_TRASH_CHARACTER_NO_WORKFLOW = 'characterPresets: true의 휴지통은 작업 종류가 없습니다 — workflow를 빼세요.';
export const PRESET_PAGE_TRASH_ONLY = 'offset·limit은 trash: true와 함께만 씁니다.';

/** preset_read 의 parse — trash: true 면 휴지통 갈래, 아니면 종전 상세(parsePresetDetail 그대로) */
export function parsePresetDetailRequest(args: unknown): PresetDetailRequest {
  const obj = readArgs(args, ['workflow', 'name', 'characterPresets', 'trash', 'offset', 'limit', 'include', 'character_names', 'names_only']);
  const trash = obj.trash;
  if (trash !== undefined && typeof trash !== 'boolean') throw new ActionInputError('trash는 true 또는 false여야 합니다.');
  if (trash === true) {
    const cp = obj.characterPresets;
    if (cp !== undefined && typeof cp !== 'boolean') throw new ActionInputError('characterPresets는 true 또는 false여야 합니다.');
    if (obj.name !== undefined) throw new ActionInputError(PRESET_TRASH_NO_NAME);
    for (const k of ['include', 'character_names', 'names_only']) {
      if (obj[k] !== undefined) throw new ActionInputError(`trash와 ${k}는 함께 쓸 수 없습니다.`);
    }
    if (cp === true && obj.workflow !== undefined) throw new ActionInputError(PRESET_TRASH_CHARACTER_NO_WORKFLOW);
    return {
      mode: 'trash',
      kind: cp === true ? 'characterPreset' : 'preset',
      workflow: itemString(obj, 'workflow', '입력', WORKFLOW_TYPE_MAX_LENGTH, { nonEmpty: true }),
      offset: optInt(obj, 'offset', 0, 0, Number.MAX_SAFE_INTEGER),
      limit: optInt(obj, 'limit', TRASH_LIST_DEFAULT_LIMIT, 1, TRASH_LIST_MAX_LIMIT),
    };
  }
  if (obj.offset !== undefined || obj.limit !== undefined) throw new ActionInputError(PRESET_PAGE_TRASH_ONLY);
  const { trash: _t, offset: _o, limit: _l, ...rest } = obj;
  return { mode: 'detail', ...parsePresetDetail(rest) };
}

export async function presetDetailRun(input: PresetDetailRequest, deps: AgentReadDeps): Promise<AgentToolResult> {
  if (input.mode === 'trash') return presetBinListRead(input, deps);
  const { mode: _m, ...rest } = input;
  return presetDetail(rest, deps);
}

const isoOf = (ms: number): string | null => (Number.isFinite(ms) ? new Date(ms).toISOString() : null);

export const PRESET_BIN_LIST_NOTE = (target: PresetBinTarget) =>
  `되살리려면 trash_restore에 target: '${target}'와 items: [{ id }]를 넣으세요. ${PROJECT_TRASH_KEEP_NOTE}`;

export async function presetBinListRead(input: PresetBinListInput, deps: AgentReadDeps): Promise<AgentToolResult> {
  const session = requireWriteSession(deps);
  if (input.workflow !== undefined && !deps.workflowDef(input.workflow)) {
    return toolError(`「${input.workflow}」은 알 수 없는 작업 종류입니다.`);
  }
  const read = readPresetBin(deps, session);
  if (!read.ok) return toolError(read.reason);
  const list = read.items.filter(
    (x) => x.kind === input.kind && (input.workflow === undefined || x.workflowType === input.workflow),
  );
  const page = list.slice(input.offset, input.offset + input.limit);
  const nextOffset = input.offset + page.length < list.length ? input.offset + page.length : null;
  const target: PresetBinTarget = input.kind === 'preset' ? 'preset' : 'character_preset';
  const items = page.map((x) => ({
    id: x.id,
    name: x.name,
    ...(x.workflowType !== undefined ? { workflow: x.workflowType } : {}),
    deletedAt: isoOf(x.deletedAt),
    byAgent: x.byAgent,
  }));
  const { result, bytes } = okResult({
    project: session.name,
    trash: true,
    target,
    ...(input.workflow !== undefined ? { workflow: input.workflow } : {}),
    total: list.length,
    offset: input.offset,
    nextOffset,
    items,
    note: PRESET_BIN_LIST_NOTE(target),
  });
  if (bytes > AGENT_RESULT_MAX_BYTES) return pageTooLarge(bytes, input.limit, input.offset);
  return result;
}
