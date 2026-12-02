// AI 에이전트 A4 파트 3 — scene_rename(씬 이름 바꾸기). 기다림이 끼는 행동(executeAsyncWrite)의 첫 도구. 순수 TypeScript — 앱은 deps(실행기)로만.
//
// · 한 호출 = 한 종류(생성 씬 또는 변형 씬)의 씬 여러 개. 준비 단계(동기)에서 **전부** 검사하고 하나라도 걸리면 아무것도 시작하지 않고
//   사유를 모두 답한다:
//     없는 씬 / 같은 씬을 두 번 / 그 씬의 revision 이 읽은 뒤 바뀜 / 목록 번호(listRevision)가 바뀜
//     이름 규칙 — 생성 씬 = nameRules.validateName(kind 'scene'·pathSafe — 화면 SceneEditor.commitRename 과 같은 함수),
//                 변형 씬 = sceneArrange.checkInpaintSceneRename(화면 InPaintEditor.commitName 과 같은 함수). 끝 공백만 지운다(화면과 같음).
//     지금 이름과 같음 / 같은 종류에 그 이름이 이미 있음(**씬 합치기가 되므로 거부** — 화면은 병합을 제안하지만 이 도구는 그 갈래를 타지 않는다)
//     대소문자·끝의 점/공백만 다른 이름(같은 이미지 폴더가 됨 — 화면에는 없는 방어, 자기 자신의 대소문자만 바꾸는 것도 거부)
//     같은 호출 안의 다른 항목이 만들 이름과 겹침 / 다른 항목의 지금 이름으로 바꾸기(서로 맞바꾸기 포함 — 「이미 있음」으로 걸림)
//     그 씬에 대기 중이거나 진행 중인 예약(deps.sceneQueueRemain — 씬 카드 예약 배지와 같은 조회, 읽기만)
//   편집 창에 열린 씬·입력 중인 씬은 기존 충돌 장치(targets → 관문·checkBeforeApply)가 거부한다.
// · 준비를 통과하면 대상을 차례로(applyEachInOrder, 실패 뒤는 건너뜀) 실행기 renameOneScene 에 넘긴다(생성 씬 = renameScene, 변형 씬 =
//   renameInpaintScene, 끝나면 화면과 같은 recordSceneRename — 이름 변경마다 되돌리기 1항목). 생성 씬의 renameScene 은 같은 이름을 스스로
//   검사하지 않으므로 **각 대상의 서비스 호출 직전(동기)에 같은 이름·예약·충돌을 다시 확인**한다(둘째부터는 앞의 기다림 뒤라서).
// · 전부 아니면 전무가 아니다 — 대상별 「바뀜 / 실패(사유) / 건너뜀」을 답한다. 둘 이상 바뀌면 고친 뒤 알림에 되돌리기 단추를 달지 않는다
//   (단추 한 번은 맨 위 하나만 되돌리므로 — linkUndo false).
// · 폴더 이동 실패의 감지는 넣지 않았다: ImageService.onRenameScene 이 폴더 이동 오류를 삼키고, 이미지 목록(gameService.getOutputs)은
//   씬 이름 키라 이름을 바꾼 직전에는 새로고침(목록 다시 세우기 — 이 폴더에서 금지) 없이는 믿을 만한 값이 아니다.

import { validateName } from '../nameRules';
import { checkInpaintSceneRename, sameSceneFolderName } from '../sceneArrange';
import { ActionInputError, readArgs } from './agentActions';
import type { ActionContext, ActionDef, AgentSceneRef } from './agentActions';
import type { AgentToolResult } from './agentEndpoint';
import { okResult } from './agentReadShared';
import { revisionOfScene, sceneListRevisionOfSession } from './agentRevision';
import { SCENE_NAME_MAX_LENGTH } from './agentToolDefs';
import {
  applyEachInOrder,
  executeAsyncWrite,
  findScene,
  humanConflictReason,
  itemArray,
  itemString,
  listRevisionProblem,
  PARTIAL_CHANGE_NOTE,
  PREVIEW_NOTE,
  readItemArgs,
  refusal,
  requireWriteSession,
  REVISION_MAX_LENGTH,
  REVISION_OTHER_PROJECT,
  revisionProblem,
  sceneKindWord,
  sizedPreview,
  WRITE_EACH_TARGET_NOTE,
  WRITE_TOOL_COMMON_NOTE,
  writerAvailable,
} from './agentWriteShared';
import type { AsyncWriteOutcome, EachTargetResult, Prepared, WriteProblem } from './agentWriteShared';
import { WRITE_REASON_BUSY, WRITE_REASON_MIRROR } from './agentGate';
import type { AgentReadDeps, AgentSceneView, AgentSessionView } from './agentReadTools';

/** 한 호출의 이름 변경 수 상한 */
export const SCENE_RENAME_MAX = 20;

export interface SceneRenameItem {
  name: string;
  newName: string;
  revision: string;
}

export interface SceneRenameInput {
  type: 'scene' | 'inpaint';
  listRevision: string;
  items: SceneRenameItem[];
}

// ── 1. 입력 검증 ──

export function parseSceneRename(args: unknown): SceneRenameInput {
  const obj = readArgs(args, ['type', 'list_revision', 'items']);
  const typeRaw = obj.type;
  if (typeRaw !== undefined && typeRaw !== 'scene' && typeRaw !== 'inpaint') {
    throw new ActionInputError("type 은 'scene' 또는 'inpaint' 여야 합니다.");
  }
  const type = (typeRaw ?? 'scene') as 'scene' | 'inpaint';
  const listRevision = itemString(obj, 'list_revision', '입력', REVISION_MAX_LENGTH, { required: true, nonEmpty: true }) as string;
  const list = itemArray(obj, 'items', SCENE_RENAME_MAX);
  const items = list.map((raw, at): SceneRenameItem => {
    const w = `items[${at}]`;
    const o = readItemArgs(raw, w, ['name', 'new_name', 'revision']);
    return {
      name: itemString(o, 'name', w, SCENE_NAME_MAX_LENGTH, { required: true, nonEmpty: true }) as string,
      newName: itemString(o, 'new_name', w, SCENE_NAME_MAX_LENGTH, { required: true, nonEmpty: true }) as string,
      revision: itemString(o, 'revision', w, REVISION_MAX_LENGTH, { required: true, nonEmpty: true }) as string,
    };
  });
  return { type, listRevision, items };
}

// ── 2. 준비(전부 검사) ──

interface RenameTarget {
  at: number;
  scene: AgentSceneView;
  name: string;
  newName: string;
  revision: string;
}

interface RenamePlan {
  session: AgentSessionView;
  type: 'scene' | 'inpaint';
  listRevision: string;
  targets: RenameTarget[];
}

export const RENAME_PREPARE_HEAD =
  '조건에 맞지 않는 항목이 있어 아무것도 시작하지 않았습니다(이름을 바꾼 씬 없음). 항목별 사유:';
export const RENAME_SAME_NAME_REASON = '새 이름이 지금 이름과 같습니다.';
export const RENAME_TWICE_REASON = '같은 씬을 한 호출에서 두 번 바꿀 수 없습니다.';
export const RENAME_QUEUE_UNKNOWN_REASON =
  '이 창에서 예약 상태를 확인할 수 없어 바꾸지 않았습니다. SDStudio 의 문제일 수 있으니 사용자에게 알려 주세요.';
export const RENAME_CASE_ONLY_REASON =
  '대소문자·끝의 점/공백만 바꾸는 이름 변경은 하지 않습니다 — Windows·공용 저장소는 같은 이미지 폴더로 보아 폴더 이동이 플랫폼마다 다르게 됩니다. SDStudio 화면에서 바꾸게 하세요.';
export const RENAME_BLOCKED_REASON =
  '다른 SDStudio 창이 이 프로젝트를 쓰고 있어(다른 창 잠금) 이름을 바꾸지 못했습니다. 그 창을 닫거나 그 창에서 바꾸게 하세요.';
export const RENAME_SKIPPED_REASON = '앞 대상이 실패해 시작하지 않았습니다(이름 그대로).';
export const RENAME_GONE_REASON = '그사이 그 씬이 없어지거나 이름이 바뀌어 바꾸지 않았습니다. 다시 읽고 정하세요.';

export function renameTakenReason(type: 'scene' | 'inpaint', newName: string): string {
  return `같은 이름의 ${sceneKindWord(type)} 씬 「${newName}」이(가) 이미 있습니다 — 그 이름으로 바꾸면 두 씬이 합쳐지므로(씬 합치기) 이 도구는 하지 않습니다. 다른 이름을 쓰세요.`;
}

export function renameFolderClashReason(newName: string, other: string): string {
  return `같은 종류에 「${other}」 씬이 있습니다 — 「${newName}」와(과) 대소문자·끝의 점/공백만 달라 같은 이미지 폴더가 되므로(Windows·공용 저장소) 쓰지 않습니다. 다른 이름을 쓰세요.`;
}

export function renameInCallClashReason(newName: string, otherAt: number): string {
  return `같은 호출의 items[${otherAt}] 도 「${newName}」(또는 대소문자·끝의 점/공백만 다른 이름)으로 바꾸려 합니다 — 한 이름에 두 씬을 바꿀 수 없습니다.`;
}

/**
 * 생성 씬의 이름 변경은 그 이름의 이미지 폴더를 두 곳(outs·inpaints) 모두 옮긴다(ImageService.onRenameScene — 폴더 뿌리가 종류별로
 * 나뉘지 않음). 그래서 **같은 옛 이름의 변형 씬**이 있으면 그 변형 씬의 이미지 폴더가 새 이름으로 딸려 가고, **같은 새 이름의 변형 씬**이
 * 있으면 그 폴더와 부딪힌다(이동 오류는 삼켜진다). 화면에도 있는 동작이지만 에이전트는 여러 개를 한꺼번에 바꾸므로 이 경우를 거부한다
 * (2026-11-30 A4 파트 3 검토 — 서비스는 고치지 않고 도구가 피한다). 변형 씬의 이름 변경은 inpaints 쪽만 옮기므로 해당 없음.
 */
export function renameVariantFolderReason(variant: string, which: 'old' | 'new'): string {
  return which === 'old'
    ? `같은 이름의 변형 씬 「${variant}」이(가) 있습니다 — 생성 씬의 이름을 바꾸면 그 변형 씬의 이미지 폴더까지 새 이름으로 딸려 가므로 바꾸지 않았습니다. 사용자에게 알리고, 필요하면 SDStudio 에서 변형 씬의 이름을 먼저 바꿔 달라고 하세요.`
    : `새 이름과 같은 이름의 변형 씬 「${variant}」이(가) 있습니다 — 이미지 폴더가 부딪히므로 바꾸지 않았습니다. 다른 이름을 쓰세요.`;
}

/** 생성 씬 이름 변경이 건드리게 될 변형 씬(옛 이름 또는 새 이름과 폴더 이름이 같은 것). 변형 씬 이름 변경이면 없음. */
function variantFolderClashOf(
  session: AgentSessionView,
  type: 'scene' | 'inpaint',
  oldName: string,
  newName: string,
): { variant: string; which: 'old' | 'new' } | undefined {
  if (type !== 'scene') return undefined;
  const names = Array.from(session.inpaints.keys());
  const old = names.find((n) => sameSceneFolderName(n, oldName));
  if (old !== undefined) return { variant: old, which: 'old' };
  const next = names.find((n) => sameSceneFolderName(n, newName));
  return next !== undefined ? { variant: next, which: 'new' } : undefined;
}

export function renameQueueReason(count: number): string {
  return `이 씬에 대기 중이거나 진행 중인 예약이 ${count}장 있어 바꾸지 않았습니다 — 예약이 끝나거나 취소된 뒤 다시 시도하세요(예약은 씬 이름의 이미지 폴더에 저장합니다).`;
}

/** 그 씬의 남은 예약 수. 조회가 없거나 실패하면 undefined(= 확인 불가 → 거부). scene_delete 도 같은 판정을 쓴다(덩어리 1 파트 1-3). */
export function queueRemainOf(deps: AgentReadDeps, session: AgentSessionView, scene: AgentSceneView): number | undefined {
  if (!deps.sceneQueueRemain) return undefined;
  try {
    const n = deps.sceneQueueRemain(session, scene);
    return typeof n === 'number' && Number.isFinite(n) ? n : undefined;
  } catch {
    return undefined;
  }
}

/** 새 이름의 규칙 검사(화면과 같은 함수) — 통과면 { name }(끝 공백을 지운 이름), 아니면 { problem }. */
function checkNewName(
  session: AgentSessionView,
  type: 'scene' | 'inpaint',
  oldName: string,
  typed: string,
): { name: string } | { problem: string } {
  const map = type === 'scene' ? session.scenes : session.inpaints;
  if (type === 'inpaint') {
    const c = checkInpaintSceneRename(oldName, typed, (n) => map.has(n));
    if (c.kind === 'unchanged') return { problem: RENAME_SAME_NAME_REASON };
    if (c.kind === 'duplicate') return { problem: renameTakenReason(type, typed.trimEnd()) };
    if (c.kind === 'invalid') return { problem: c.message };
    return { name: c.name };
  }
  // 생성 씬 — 화면 SceneEditor.commitRename 과 같이 끝 공백만 지우고 validateName(경로 안전), 같은 이름은 따로(합치기 거부)
  const name = typed.trimEnd();
  if (name === oldName) return { problem: RENAME_SAME_NAME_REASON };
  const p = validateName(name, { kind: 'scene', pathSafe: true });
  if (p) return { problem: p };
  if (map.has(name)) return { problem: renameTakenReason(type, name) };
  return { name };
}

/** 지금 목록에서 새 이름과 폴더 이름으로 같아지는 다른 씬(자기 자신 빼고) */
function folderClashOf(session: AgentSessionView, type: 'scene' | 'inpaint', self: string, newName: string): string | undefined {
  const map = type === 'scene' ? session.scenes : session.inpaints;
  return Array.from(map.keys()).find((n) => n !== self && sameSceneFolderName(n, newName));
}

export function prepareSceneRename(session: AgentSessionView, deps: AgentReadDeps, input: SceneRenameInput): Prepared<RenamePlan> {
  const type = input.type;
  const current = sceneListRevisionOfSession(session, type);
  let problems: WriteProblem[] = [];
  const add = (item: string, reason: string) => {
    problems = problems.concat([{ item, reason }]);
  };
  const listBad = listRevisionProblem(input.listRevision, current);
  if (listBad) add(`${sceneKindWord(type)} 씬 목록`, listBad);
  let targets: RenameTarget[] = [];
  let seen: string[] = [];
  input.items.forEach((it, at) => {
    const label = `items[${at}] 「${it.name}」`;
    const scene = findScene(session, type, it.name);
    if (!scene) {
      add(label, `이 프로젝트(${session.name})의 ${sceneKindWord(type)} 씬 목록에 없습니다. scene_list 로 이름을 확인하세요.`);
      return;
    }
    if (seen.includes(it.name)) {
      add(label, RENAME_TWICE_REASON);
      return;
    }
    seen = seen.concat([it.name]);
    const bad = revisionProblem(it.revision, revisionOfScene(session, scene));
    if (bad) {
      add(label, bad);
      return;
    }
    const checked = checkNewName(session, type, it.name, it.newName);
    if ('problem' in checked) {
      add(label, checked.problem);
      return;
    }
    const newName = checked.name;
    if (sameSceneFolderName(it.name, newName)) {
      add(label, RENAME_CASE_ONLY_REASON);
      return;
    }
    const clash = folderClashOf(session, type, it.name, newName);
    if (clash !== undefined) {
      add(label, clash === newName ? renameTakenReason(type, newName) : renameFolderClashReason(newName, clash));
      return;
    }
    const other = targets.find((t) => sameSceneFolderName(t.newName, newName));
    if (other) {
      add(label, renameInCallClashReason(newName, other.at));
      return;
    }
    const dragged = variantFolderClashOf(session, type, it.name, newName);
    if (dragged) {
      add(label, renameVariantFolderReason(dragged.variant, dragged.which));
      return;
    }
    const remain = queueRemainOf(deps, session, scene);
    if (remain === undefined) {
      add(label, RENAME_QUEUE_UNKNOWN_REASON);
      return;
    }
    if (remain > 0) {
      add(label, renameQueueReason(remain));
      return;
    }
    targets = targets.concat([{ at, scene, name: it.name, newName, revision: it.revision }]);
  });
  if (problems.length > 0) return { ok: false, result: refusal(RENAME_PREPARE_HEAD, problems) };
  return {
    ok: true,
    plan: { session, type, listRevision: current, targets },
    // 씬 이름은 프롬프트가 아니다 — 작성 방식 검사 대상 없음
    edits: [],
    fingerprint: JSON.stringify([current, targets.map((t) => [t.name, t.newName, revisionOfScene(session, t.scene)])]),
  };
}

// ── 3. 실행·결과 ──

interface RenameOutcome extends AsyncWriteOutcome {
  results: EachTargetResult<RenameTarget, true>[];
}

/** 이름 변경을 시작하지 않고 멈춘 사유(대상 직전의 동기 재확인) */
class RenameStop extends Error {}

/**
 * 대상 하나의 서비스 호출 직전(동기) 재확인 — 첫 대상은 방금 checkBeforeApply 가 본 것과 같고, 둘째부터는 앞 대상의 기다림 뒤라
 * 그사이 사람이 같은 이름의 씬을 만들었거나 예약을 걸었거나 편집 창을 열었을 수 있다. 통과면 null.
 */
function recheckBeforeCall(deps: AgentReadDeps, plan: RenamePlan, t: RenameTarget): string | null {
  const writer = deps.writer;
  const session = plan.session;
  if (!writer) return null;
  if (deps.getSession() !== session) return REVISION_OTHER_PROJECT;
  if (writer.mirrorNow(session)) return WRITE_REASON_MIRROR;
  if (writer.resourceBusyNow(session)) return WRITE_REASON_BUSY;
  if (findScene(session, plan.type, t.name) !== t.scene || t.scene.name !== t.name) return RENAME_GONE_REASON;
  const map = plan.type === 'scene' ? session.scenes : session.inpaints;
  if (map.has(t.newName)) return renameTakenReason(plan.type, t.newName);
  const clash = folderClashOf(session, plan.type, t.name, t.newName);
  if (clash !== undefined) return renameFolderClashReason(t.newName, clash);
  const dragged = variantFolderClashOf(session, plan.type, t.name, t.newName);
  if (dragged) return renameVariantFolderReason(dragged.variant, dragged.which);
  const remain = queueRemainOf(deps, session, t.scene);
  if (remain === undefined) return RENAME_QUEUE_UNKNOWN_REASON;
  if (remain > 0) return renameQueueReason(remain);
  const conflict = humanConflictReason(writer.humanEditOwner(), writer.editingScenesNow(), {
    scenes: [{ type: plan.type, name: t.name }],
    workflow: false,
  });
  return conflict;
}

function applyRenames(ctx: ActionContext<AgentReadDeps>, plan: RenamePlan): Promise<RenameOutcome> {
  const deps = ctx.deps;
  const writer = deps.writer;
  // applyEachInOrder 의 첫 run 은 이 동기 흐름 안에서 시작된다 — 재확인(동기) → renameOneScene(첫 await 전에 서비스 호출)
  const pending = applyEachInOrder(plan.targets, async (t): Promise<true> => {
    if (!writer) throw new RenameStop('쓰기 실행기가 없습니다.');
    const why = recheckBeforeCall(deps, plan, t);
    if (why) throw new RenameStop(why);
    const changed = await writer.renameOneScene(plan.session, t.scene, t.newName, writer.undoLabels.sceneRename(t.name, t.newName));
    if (!changed) throw new RenameStop(RENAME_BLOCKED_REASON);
    return true;
  });
  return pending.then((results) => ({ changed: results.some((r) => r.status === 'done'), results }));
}

const errorText = (e: unknown): string =>
  e instanceof Error ? e.message || '이름을 바꾸지 못했습니다.' : typeof e === 'string' && e ? e : '이름을 바꾸지 못했습니다.';

function resultRows(plan: RenamePlan, outcome: RenameOutcome) {
  return outcome.results.map((r) => {
    const base = { name: r.target.name, new_name: r.target.newName };
    if (r.status === 'done') {
      return { ...base, status: 'renamed' as const, revision: revisionOfScene(plan.session, r.target.scene) };
    }
    if (r.status === 'failed') return { ...base, status: 'failed' as const, reason: errorText(r.error) };
    return { ...base, status: 'skipped' as const, reason: RENAME_SKIPPED_REASON };
  });
}

function renamedOf(outcome: RenameOutcome | null): RenameTarget[] {
  return (outcome?.results ?? []).filter((r) => r.status === 'done').map((r) => r.target);
}

export const RENAME_UNDO_NOTE =
  '이름 변경마다 SDStudio 의 되돌리기 한 번씩입니다(바꾼 수만큼 되돌리면 모두 원래 이름 — 폴더도 다시 옮겨집니다).';

function reportSceneRename(
  ctx: ActionContext<AgentReadDeps>,
  plan: RenamePlan,
  extra: { savedNow: boolean; outcome: RenameOutcome | null },
): AgentToolResult {
  const outcome = extra.outcome ?? { changed: false, results: [] };
  const rows = resultRows(plan, outcome);
  const renamed = rows.filter((r) => r.status === 'renamed').length;
  const failed = rows.filter((r) => r.status === 'failed').length;
  const writer = ctx.deps.writer;
  const data = {
    ok: failed === 0,
    project: plan.session.name,
    type: plan.type,
    renamedCount: renamed,
    results: rows,
    listRevision: sceneListRevisionOfSession(plan.session, plan.type),
    undo:
      renamed > 0 && writer
        ? { labels: renamedOf(outcome).map((t) => writer.undoLabels.sceneRename(t.name, t.newName)), note: RENAME_UNDO_NOTE }
        : { labels: [], note: '바뀐 것이 없어 되돌리기 기록도 없습니다.' },
    ...(failed > 0 ? { note: WRITE_EACH_TARGET_NOTE } : {}),
    ...(extra.savedNow ? { savedNow: true } : {}),
  };
  const r = okResult(data).result;
  if (failed > 0) {
    const lines = [`${rows.length}개 중 ${renamed}개를 바꿨고 ${failed}개는 실패했습니다(대상별 결과 — 전부 아니면 전무가 아님).`].concat(
      rows.filter((x) => x.status !== 'renamed').map((x) => `- 「${x.name}」 → 「${x.new_name}」: ${x.reason}`),
    );
    return { ...r, content: [{ type: 'text', text: lines.join('\n') + '\n\n' + JSON.stringify(data) }], ...(renamed === 0 ? { isError: true } : {}) };
  }
  return r;
}

function previewSceneRename(plan: RenamePlan): AgentToolResult {
  return sizedPreview({
    ok: true,
    preview: true,
    note: PREVIEW_NOTE,
    project: plan.session.name,
    type: plan.type,
    items: plan.targets.map((t) => ({ name: t.name, new_name: t.newName })),
    listRevision: plan.listRevision,
    notes: [WRITE_EACH_TARGET_NOTE, '이름을 바꾸면 그 씬의 이미지 폴더도 새 이름으로 옮겨집니다.'],
  });
}

function steps(ctx: ActionContext<AgentReadDeps>, input: SceneRenameInput) {
  const session = requireWriteSession(ctx.deps);
  return {
    session,
    prepare: () => prepareSceneRename(session, ctx.deps, input),
    preview: (plan: RenamePlan) => previewSceneRename(plan),
    hasChanges: (plan: RenamePlan) => plan.targets.length > 0,
    targets: (plan: RenamePlan) => ({
      scenes: plan.targets.map((t): AgentSceneRef => ({ type: plan.type, name: t.name })),
      workflow: false,
    }),
    applyAsync: (plan: RenamePlan) => applyRenames(ctx, plan),
    report: (plan: RenamePlan, _style: unknown, extra: { savedNow: boolean; outcome: RenameOutcome | null }) =>
      reportSceneRename(ctx, plan, extra),
    reportFailure: (plan: RenamePlan, error: unknown) =>
      refusal(`이름 변경 처리 중 오류가 났습니다: ${errorText(error)} ${PARTIAL_CHANGE_NOTE}`, [], {
        project: plan.session.name,
        listRevision: sceneListRevisionOfSession(plan.session, plan.type),
      }),
    // applyEachInOrder 는 대상별 실패를 담아 던지지 않는다 — 그래도 던졌다면 일부가 바뀌었을 수 있다
    mayHaveChangedOnFailure: () => true,
    activity: (_plan: RenamePlan, outcome: RenameOutcome) => {
      const done = renamedOf(outcome);
      const writer = ctx.deps.writer;
      const label = !writer
        ? ''
        : done.length === 1
          ? writer.undoLabels.sceneRename(done[0].name, done[0].newName)
          : writer.undoLabels.sceneRenameMany(done.length);
      return {
        tool: 'scene_rename' as const,
        label,
        changedCount: done.length,
        targets: done.map((t) => t.newName),
        // 둘 이상이면 되돌리기 항목도 여럿 — 알림의 단추 한 번이 일부만 되돌리지 않게 단추를 달지 않는다
        linkUndo: done.length === 1,
      };
    },
  };
}

// ── 4. 행동 정의 ──

export const SCENE_RENAME_DESCRIPTION =
  `열린 프로젝트의 씬 이름을 바꿉니다(한 호출 = 한 종류 type, 최대 ${SCENE_RENAME_MAX}개). 먼저 scene_list 로 그 종류의 목록을 읽어 listRevision 과 씬마다의 revision 을 받고 그대로 넣으세요. ` +
  '이름을 바꾸면 그 씬의 이미지 폴더도 새 이름으로 옮겨집니다(SDStudio 화면의 이름 변경과 같은 서비스). 새 이름은 끝의 공백만 지우고 화면과 같은 이름 규칙(쓸 수 없는 글자·점으로 시작 등)으로 검사합니다. ' +
  '같은 종류에 이미 있는 이름(대소문자·끝의 점/공백만 다른 이름 포함 — 그 이름으로 바꾸면 씬이 합쳐지므로), 같은 호출 안에서 겹치는 이름(서로 맞바꾸기 포함), 대소문자만 바꾸기, 대기 중이거나 진행 중인 예약이 있는 씬, 편집 창이 열렸거나 입력 중인 씬, 옛 이름이나 새 이름과 같은 이름의 변형 씬이 있는 생성 씬(그 변형 씬의 이미지 폴더가 딸려 가거나 부딪히므로)은 바꾸지 않습니다 — 준비 단계에서 하나라도 걸리면 아무것도 바꾸지 않고 사유를 모두 답합니다. 씬을 합치거나 지우는 일은 하지 않습니다. ' +
  `${WRITE_EACH_TARGET_NOTE} 결과의 results 에 대상별로 renamed(바뀜 — 새 revision)·failed(사유)·skipped(앞 대상 실패로 시작 안 함)가 오고, 새 listRevision 도 옵니다. ` +
  '되돌리기는 이름 변경마다 한 번씩입니다. ' +
  WRITE_TOOL_COMMON_NOTE;

export const SCENE_RENAME_DEF: ActionDef<SceneRenameInput, AgentToolResult, AgentReadDeps> = {
  name: 'scene_rename',
  title: '씬 이름 바꾸기',
  description: SCENE_RENAME_DESCRIPTION,
  kind: 'edit',
  inputSchema: {
    type: 'object',
    properties: {
      type: {
        type: 'string',
        enum: ['scene', 'inpaint'],
        description: "'scene' = 이미지생성 씬, 'inpaint' = 이미지변형 씬. 기본 'scene'. 한 호출의 items 는 모두 이 종류.",
      },
      list_revision: {
        type: 'string',
        minLength: 1,
        maxLength: REVISION_MAX_LENGTH,
        description: '그 종류의 씬 목록을 scene_list 로 읽을 때 받은 listRevision.',
      },
      items: {
        type: 'array',
        minItems: 1,
        maxItems: SCENE_RENAME_MAX,
        description: `바꿀 씬(적힌 순서대로 하나씩, 최대 ${SCENE_RENAME_MAX}개).`,
        items: {
          type: 'object',
          properties: {
            name: { type: 'string', minLength: 1, maxLength: SCENE_NAME_MAX_LENGTH, description: '지금 이름(scene_list 의 name 그대로).' },
            new_name: { type: 'string', minLength: 1, maxLength: SCENE_NAME_MAX_LENGTH, description: '새 이름.' },
            revision: { type: 'string', minLength: 1, maxLength: REVISION_MAX_LENGTH, description: '그 씬을 읽을 때 받은 revision.' },
          },
          required: ['name', 'new_name', 'revision'],
          additionalProperties: false,
        },
      },
    },
    required: ['list_revision', 'items'],
    additionalProperties: false,
  },
  parse: parseSceneRename,
  humanConfirm: false,
  recovery: 'undo',
  targetScenes: (input): readonly AgentSceneRef[] => input.items.map((it) => ({ type: input.type, name: it.name })),
  available: writerAvailable,
  describe: (input) =>
    input.items.length === 1
      ? `「${input.items[0].name}」 → 「${input.items[0].newName}」 씬 이름 변경`
      : `${sceneKindWord(input.type)} 씬 ${input.items.length}개 이름 변경`,
  run: (input, ctx) => executeAsyncWrite(ctx, steps(ctx, input), false),
  preview: (input, ctx) => executeAsyncWrite(ctx, steps(ctx, input), true),
};
