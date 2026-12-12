// AI 에이전트 덩어리 1 파트 1-3 — delete(씬을 씬 휴지통으로 — 2026-12-06 까지의 이름은 scene_delete, 프로젝트 대상이 붙으며 바꿈. 옛 이름 별칭 없음). 종류 delete·사람 확인 있음·되살릴 길 trash. 순수 TypeScript — 앱은 deps(실행기)로만.
//
// · 한 호출 = 한 종류(생성 씬 또는 변형 씬)의 씬 여러 개(이름). 씬 목록 번호(scene_list 의 listRevision)를 대조한다.
// · 준비 단계(동기)에서 **전부** 검사하고 하나라도 걸리면 아무것도 시작하지 않고 사유를 모두 답한다(scene_rename 과 같은 모양):
//     없는 씬 / 같은 씬을 두 번 / 목록 번호가 바뀜 / 대기 중이거나 진행 중인 예약(scene_rename 과 같은 조회 queueRemainOf — 예약이 남은 채로
//     지우면 그 예약이 옛 이미지 폴더를 다시 만들어 휴지통에서 되살리지 못할 수 있다, 조사 A 3절). 조회를 못 하면 거부.
//   편집 창에 열린 씬·입력 중인 씬은 기존 충돌 장치(targetScenes → 관문·checkBeforeApply)가 거부한다. 미러·다른 창 잠금·자원 바쁨은 관문.
// · 계획 모드(미리보기)는 같은 검사를 하고 아무것도 바꾸지 않은 채 「휴지통으로 갈 씬(이미지 수)」과 「거부될 씬(사유)」을 함께 답한다.
//   이미지 수는 씬 카드 숫자와 같은 조회(deps.getOutputs — 이미 만든 목록 읽기, 목록을 다시 세우지 않음).
// · 실행 = executeAsyncWrite + applyEachInOrder: 실행기의 휴지통 보내기 묶음(openSceneBin — 화면 삭제와 같은 기록기 beginSceneDelete,
//   에이전트 출처) 하나에 대상을 차례로 넣는다. **대상마다 서비스 호출 직전(동기)에 같은 씬인지·예약·충돌을 다시 확인**한다(둘째부터는 앞의 기다림 뒤).
//   중간에 실패하면 뒤 대상은 건너뛴다. 끝나면(기다림 뒤 동기로) 묶음을 commit — 지운 씬 전부가 되돌리기 1항목.
// · 전부 아니면 전무가 아니다 — 대상별 「휴지통으로 감 / 실패(사유) / 건너뜀」, 지운 씬마다 휴지통 안 이름과 그 기록의 번호(trash_restore 입력).
// · 씬 목록을 직접 건드리거나 휴지통 서비스를 부르지 않는다 — 휴지통 이동이 확인된 뒤에만 씬을 목록에서 빼는 일은 기록기 안의 서비스가 한다.
// · 휴지통이 있는 삭제 1단계(2026-12-06): target: 'project' 갈래 — 프로젝트(숨김 씬 템플릿 포함)를 프로젝트 휴지통으로(agentProjectBin.ts).
//   target 생략 = 'scene' = 위의 씬 동작 그대로(옛 모양의 호출이 그대로 통한다). 범위는 입력으로 정한다(scope 함수 — 씬 project, 프로젝트 workspace).
// · 조각 휴지통(2026-12-08): target: 'piece' 갈래 — 이 프로젝트의 조각·그룹을 조각 휴지통으로(agentPieceBin.ts, 범위 project, names 생략 = 그룹 통째).
// · 사전 세팅·캐릭터 프리셋 휴지통(2026-12-12): target: 'preset'·'character_preset' 갈래(agentPresetBin.ts, 범위 project). 이미지처럼 먼저 가른다.
// · 묶음 5 파트 2(2026-12-08): target: 'image' 갈래 — 생성 이미지를 이미지 휴지통으로(agentImageBin.ts, 범위 project). 이 갈래만 따로 읽어
//   다른 갈래의 입력 검사·오류 글은 종전 그대로다(list_revision 은 스키마에서 필수가 아니고 갈래마다 parse 가 지킨다).

import { ActionInputError, readArgs } from './agentActions';
import type { ActionContext, ActionDef, AgentSceneRef } from './agentActions';
import type { AgentToolResult } from './agentEndpoint';
import { okResult } from './agentReadShared';
import { binnedSceneRevision, sceneListRevisionOfSession } from './agentRevision';
import { queueRemainOf } from './agentSceneRename';
import {
  PIECE_GROUP_MAX_LENGTH,
  PIECE_NAME_MAX_LENGTH,
  PRESET_NAME_MAX_LENGTH,
  SCENE_DELETE_DESCRIPTION,
  SCENE_DELETE_MAX,
  SCENE_NAME_MAX_LENGTH,
  WORKFLOW_TYPE_MAX_LENGTH,
} from './agentToolDefs';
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
  refusal,
  requireWriteSession,
  REVISION_MAX_LENGTH,
  REVISION_OTHER_PROJECT,
  sceneKindWord,
  sizedPreview,
  WRITE_EACH_TARGET_NOTE,
  writerAvailable,
} from './agentWriteShared';
import type { AsyncWriteOutcome, EachTargetResult, Prepared, WriteProblem } from './agentWriteShared';
import { WRITE_REASON_BUSY, WRITE_REASON_MIRROR } from './agentGate';
import type { AgentReadDeps, AgentSceneView, AgentSessionView } from './agentReadTools';
import { parseProjectBinFields, runProjectBin } from './agentProjectBin';
import type { ProjectBinInput } from './agentProjectBin';
import { parsePieceBinFields, runPieceBin } from './agentPieceBin';
import type { PieceBinInput } from './agentPieceBin';
import { IMAGE_BIN_NAMES_MAX, IMAGE_BIN_SCENES_MAX, isImageTarget, parseImageBinRequest, runImageBin } from './agentImageBin';
import type { ImageBinInput } from './agentImageBin';
import { isPresetBinInput, isPresetTarget, parsePresetBinRequest, runPresetBin } from './agentPresetBin';
import type { PresetBinInput } from './agentPresetBin';
import { IMAGE_NAME_MAX_LENGTH } from './agentImageView';

export interface SceneBinInput {
  /** 씬 갈래에는 칸이 없다(target 생략·'scene') — 프로젝트 갈래와 가르는 표시 */
  target?: undefined;
  type: 'scene' | 'inpaint';
  listRevision: string;
  names: string[];
}

/** delete 의 입력 — 씬 갈래(target 생략·'scene'), 프로젝트 갈래(target: 'project'), 조각 갈래(target: 'piece'), 이미지 갈래(target: 'image') */
export type SceneDeleteInput = SceneBinInput | ProjectBinInput | PieceBinInput | ImageBinInput | PresetBinInput;

// ── 1. 입력 검증 ──

export const SCENE_DELETE_TARGETS = ['scene', 'project', 'piece', 'image', 'preset', 'character_preset'] as const;

export const SCENE_DELETE_TARGET_BAD =
  "target 은 'scene'·'project'·'piece'·'image'·'preset'·'character_preset' 중 하나여야 합니다(생략 = 'scene').";
export const SCENE_DELETE_GROUP_PIECE_ONLY = "group 은 조각을 지울 때만 씁니다(target: 'piece').";

/** delete 의 parse — target 으로 갈래를 고른다(값을 더하기 쉽게 갈래마다 따로 읽음) */
export function parseBinRequest(args: unknown): SceneDeleteInput {
  // 이미지 갈래는 받는 칸이 달라 먼저 가른다(다른 갈래의 「알 수 없는 입력」 글은 종전 그대로)
  if (isImageTarget(args)) return parseImageBinRequest(args);
  // 사전 세팅·캐릭터 프리셋 갈래도 받는 칸(workflow)이 달라 먼저 가른다
  if (isPresetTarget(args)) return parsePresetBinRequest(args);
  const obj = readArgs(args, ['target', 'type', 'list_revision', 'names', 'group']);
  const target = obj.target;
  if (target !== undefined && target !== 'scene' && target !== 'project' && target !== 'piece') {
    throw new ActionInputError(SCENE_DELETE_TARGET_BAD);
  }
  if (target === 'piece') return parsePieceBinFields(obj);
  if (obj.group !== undefined) throw new ActionInputError(SCENE_DELETE_GROUP_PIECE_ONLY);
  if (target === 'project') return parseProjectBinFields(obj, SCENE_DELETE_MAX);
  return sceneBinFields(obj);
}

/** 씬 갈래만(옛 모양) — target 칸을 받지 않는다 */
export function parseSceneBin(args: unknown): SceneBinInput {
  return sceneBinFields(readArgs(args, ['type', 'list_revision', 'names']));
}

function sceneBinFields(obj: Record<string, unknown>): SceneBinInput {
  const typeRaw = obj.type;
  if (typeRaw !== undefined && typeRaw !== 'scene' && typeRaw !== 'inpaint') {
    throw new ActionInputError("type 은 'scene' 또는 'inpaint' 여야 합니다.");
  }
  const type = (typeRaw ?? 'scene') as 'scene' | 'inpaint';
  const listRevision = itemString(obj, 'list_revision', '입력', REVISION_MAX_LENGTH, { required: true, nonEmpty: true }) as string;
  const names = itemArray(obj, 'names', SCENE_DELETE_MAX).map((raw, at) => {
    if (typeof raw !== 'string' || raw.length === 0 || raw.length > SCENE_NAME_MAX_LENGTH) {
      throw new ActionInputError(`names[${at}] 는 1~${SCENE_NAME_MAX_LENGTH}자의 씬 이름이어야 합니다.`);
    }
    return raw;
  });
  return { type, listRevision, names };
}

// ── 2. 문구 ──

export const SCENE_BIN_PREPARE_HEAD =
  '조건에 맞지 않는 씬이 있어 아무것도 지우지 않았습니다(휴지통으로 보낸 씬 없음). 씬별 사유:';
export const SCENE_BIN_TWICE_REASON = '같은 씬을 한 호출에 두 번 넣었습니다.';
export const SCENE_BIN_QUEUE_UNKNOWN_REASON =
  '이 창에서 예약 상태를 확인할 수 없어 지우지 않았습니다. SDStudio 의 문제일 수 있으니 사용자에게 알려 주세요.';
export const SCENE_BIN_BLOCKED_REASON =
  '다른 SDStudio 창이 이 프로젝트를 쓰고 있어(다른 창 잠금) 지우지 못했습니다. 그 창을 닫거나 그 창에서 지우게 하세요.';
export const SCENE_BIN_GONE_REASON = '그사이 그 씬이 없어지거나 이름이 바뀌어 지우지 않았습니다. 다시 읽고 정하세요.';
export const SCENE_BIN_SKIPPED_REASON = '앞 씬이 실패해 시작하지 않았습니다(그대로 있음).';
export const SCENE_BIN_RESTORE_HINT =
  '되살리려면 trash_restore 도구(결과의 trash 의 name·revision 그대로) 또는 SDStudio 의 되돌리기(Ctrl+Z 또는 되돌리기 단추 — 이 호출이 지운 씬 전부가 한 번에 돌아옵니다)를 쓰세요.';
/** 씬 휴지통의 보존 일수(models/trash/trashTypes.SCENE_RETENTION_DAYS 와 같은 값 — 테스트가 대조) */
export const SCENE_BIN_RETENTION_DAYS = 14;
// 2026-12-12 — 에이전트가 넣은 것도 사람이 넣은 것과 같이 자동 정리된다(확인 창 없음).
export const SCENE_BIN_RETENTION_NOTE = `씬 휴지통의 씬은 넣은 지 ${SCENE_BIN_RETENTION_DAYS}일이 지나면 SDStudio 가 이미지와 함께 자동으로 영구 삭제합니다(사람이 넣은 것과 같음). 그 전에는 trash_restore 로 되살릴 수 있습니다.`;
export const SCENE_BIN_PARTIAL_NOTE =
  '앞에서 휴지통으로 보낸 씬은 그대로 휴지통에 있습니다(되돌리기 한 번이나 trash_restore 로 되살릴 수 있음).';
export const SCENE_BIN_PREVIEW_REFUSED_NOTE =
  '실제로 부르면 거부될 씬(refused)이 하나라도 있을 때는 아무것도 지우지 않습니다 — 그 씬을 빼고 부르거나 사유를 해결한 뒤 부르세요.';

export function sceneBinQueueReason(count: number): string {
  return `이 씬에 대기 중이거나 진행 중인 예약이 ${count}장 있어 지우지 않았습니다 — 예약이 끝나거나 취소된 뒤 다시 시도하세요(예약이 남은 채로 지우면 그 예약이 옛 이미지 폴더를 다시 만들어 휴지통에서 되살리지 못할 수 있습니다).`;
}

function notFoundReason(session: AgentSessionView, type: 'scene' | 'inpaint'): string {
  return `이 프로젝트(${session.name})의 ${sceneKindWord(type)} 씬 목록에 없습니다. scene_list 로 이름을 확인하세요.`;
}

// ── 3. 준비(전부 검사) ──

interface BinTarget {
  at: number;
  scene: AgentSceneView;
  name: string;
  /** 지우기 전 이미지 수(미리보기용 — 씬 카드 숫자와 같은 조회) */
  images: number;
}

interface BinPlan {
  session: AgentSessionView;
  type: 'scene' | 'inpaint';
  listRevision: string;
  targets: BinTarget[];
  /** 미리보기에서만 쓴다 — 실제 실행은 이것이 하나라도 있으면 시작하지 않는다 */
  refused: { name: string; reason: string }[];
}

function imageCountOf(deps: AgentReadDeps, session: AgentSessionView, scene: AgentSceneView): number {
  try {
    return deps.getOutputs(session, scene).length;
  } catch {
    return 0;
  }
}

/** 그 씬을 지금 휴지통으로 보낼 수 없는 사유(예약). 통과면 null. 준비·대상 직전 재확인 공용. */
function queueBlock(deps: AgentReadDeps, session: AgentSessionView, scene: AgentSceneView): string | null {
  const remain = queueRemainOf(deps, session, scene);
  if (remain === undefined) return SCENE_BIN_QUEUE_UNKNOWN_REASON;
  return remain > 0 ? sceneBinQueueReason(remain) : null;
}

/** previewOnly = 계획 모드 — 씬별 문제를 refused 로 담아 계획을 돌려준다(목록 번호가 어긋나면 그대로 거부). */
export function prepareSceneBin(
  session: AgentSessionView,
  deps: AgentReadDeps,
  input: SceneBinInput,
  previewOnly: boolean,
): Prepared<BinPlan> {
  const type = input.type;
  const current = sceneListRevisionOfSession(session, type);
  const listBad = listRevisionProblem(input.listRevision, current);
  if (listBad) return { ok: false, result: refusal(SCENE_BIN_PREPARE_HEAD, [{ item: `${sceneKindWord(type)} 씬 목록`, reason: listBad }]) };
  let problems: WriteProblem[] = [];
  let refused: { name: string; reason: string }[] = [];
  let targets: BinTarget[] = [];
  let seen: string[] = [];
  input.names.forEach((name, at) => {
    const label = `names[${at}] 「${name}」`;
    const add = (reason: string) => {
      problems = problems.concat([{ item: label, reason }]);
      refused = refused.concat([{ name, reason }]);
    };
    const scene = findScene(session, type, name);
    if (!scene) return add(notFoundReason(session, type));
    if (seen.includes(name)) return add(SCENE_BIN_TWICE_REASON);
    seen = seen.concat([name]);
    const blocked = queueBlock(deps, session, scene);
    if (blocked) return add(blocked);
    targets = targets.concat([{ at, scene, name, images: imageCountOf(deps, session, scene) }]);
  });
  if (problems.length > 0 && !previewOnly) return { ok: false, result: refusal(SCENE_BIN_PREPARE_HEAD, problems) };
  return {
    ok: true,
    plan: { session, type, listRevision: current, targets, refused },
    // 씬 이름은 프롬프트가 아니다 — 작성 방식 검사 대상 없음
    edits: [],
    fingerprint: JSON.stringify([current, targets.map((t) => t.name)]),
  };
}

// ── 4. 실행·결과 ──

interface BinOutcome extends AsyncWriteOutcome {
  results: EachTargetResult<BinTarget, string>[];
}

/** 휴지통으로 보내기를 시작하지 않고 멈춘 사유(대상 직전의 동기 재확인) */
class BinStop extends Error {}

/**
 * 대상 하나의 서비스 호출 직전(동기) 재확인 — 첫 대상은 방금 checkBeforeApply 가 본 것과 같고, 둘째부터는 앞 대상의 기다림 뒤라
 * 그사이 사람이 그 씬의 이름을 바꿨거나 예약을 걸었거나 편집 창을 열었을 수 있다. 통과면 null.
 */
function recheckBeforeBin(deps: AgentReadDeps, plan: BinPlan, t: BinTarget): string | null {
  const writer = deps.writer;
  const session = plan.session;
  if (!writer) return null;
  if (deps.getSession() !== session) return REVISION_OTHER_PROJECT;
  if (writer.mirrorNow(session)) return WRITE_REASON_MIRROR;
  if (writer.resourceBusyNow(session)) return WRITE_REASON_BUSY;
  if (findScene(session, plan.type, t.name) !== t.scene || t.scene.name !== t.name) return SCENE_BIN_GONE_REASON;
  const blocked = queueBlock(deps, session, t.scene);
  if (blocked) return blocked;
  return humanConflictReason(writer.humanEditOwner(), writer.editingScenesNow(), {
    scenes: [{ type: plan.type, name: t.name }],
    workflow: false,
  });
}

function applySceneBin(ctx: ActionContext<AgentReadDeps>, plan: BinPlan): Promise<BinOutcome> {
  const deps = ctx.deps;
  const writer = deps.writer;
  if (!writer) return Promise.reject(new BinStop('쓰기 실행기가 없습니다.'));
  const batch = writer.openSceneBin(plan.session);
  const labelOf = (names: readonly string[]) => writer.undoLabels.sceneBin(names);
  // applyEachInOrder 의 첫 run 은 이 동기 흐름 안에서 시작된다 — 재확인(동기) → batch.put(첫 await 전에 서비스 호출)
  const pending = applyEachInOrder(plan.targets, async (t): Promise<string> => {
    const why = recheckBeforeBin(deps, plan, t);
    if (why) throw new BinStop(why);
    const slot = await batch.put(t.scene);
    if (!slot) throw new BinStop(SCENE_BIN_BLOCKED_REASON);
    return slot;
  });
  // 끝나면(기다림 뒤 동기로) 옮긴 씬 전부를 되돌리기 1항목으로 — 던졌을 때도 이미 옮긴 씬은 기록에 남긴다
  return pending.then(
    (results) => {
      batch.commit(labelOf);
      return { changed: results.some((r) => r.status === 'done'), results };
    },
    (error) => {
      batch.commit(labelOf);
      throw error;
    },
  );
}

const errorText = (e: unknown): string =>
  e instanceof Error ? e.message || '휴지통으로 보내지 못했습니다.' : typeof e === 'string' && e ? e : '휴지통으로 보내지 못했습니다.';

/** 지운 씬의 휴지통 기록(이름·번호) — 읽지 못하면 이름만(scene_list 의 trash 로 다시 읽으면 됨) */
function binEntryOf(deps: AgentReadDeps, session: AgentSessionView, slot: string): { name: string; revision?: string } {
  try {
    const item = deps.sceneBin?.(session).find((x) => x.name === slot);
    return item ? { name: slot, revision: binnedSceneRevision(session, item) } : { name: slot };
  } catch {
    return { name: slot };
  }
}

function resultRows(ctx: ActionContext<AgentReadDeps>, plan: BinPlan, outcome: BinOutcome) {
  return outcome.results.map((r) => {
    if (r.status === 'done') {
      return { name: r.target.name, status: 'trashed' as const, trash: binEntryOf(ctx.deps, plan.session, r.value) };
    }
    if (r.status === 'failed') return { name: r.target.name, status: 'failed' as const, reason: errorText(r.error) };
    return { name: r.target.name, status: 'skipped' as const, reason: SCENE_BIN_SKIPPED_REASON };
  });
}

function binnedOf(outcome: BinOutcome | null): BinTarget[] {
  return (outcome?.results ?? []).filter((r) => r.status === 'done').map((r) => r.target);
}

function reportSceneBin(
  ctx: ActionContext<AgentReadDeps>,
  plan: BinPlan,
  extra: { savedNow: boolean; outcome: BinOutcome | null },
): AgentToolResult {
  const outcome = extra.outcome ?? { changed: false, results: [] };
  const rows = resultRows(ctx, plan, outcome);
  const trashed = rows.filter((r) => r.status === 'trashed').length;
  const failed = rows.filter((r) => r.status === 'failed').length;
  const writer = ctx.deps.writer;
  const done = binnedOf(outcome);
  const data = {
    ok: failed === 0,
    project: plan.session.name,
    type: plan.type,
    trashedCount: trashed,
    results: rows,
    listRevision: sceneListRevisionOfSession(plan.session, plan.type),
    ...(trashed > 0
      ? {
          restore: SCENE_BIN_RESTORE_HINT,
          retention: SCENE_BIN_RETENTION_NOTE,
          undo: { label: writer ? writer.undoLabels.sceneBin(done.map((t) => t.name)) : '', note: '되돌리기 한 번으로 이 호출이 지운 씬 전부가 돌아옵니다.' },
        }
      : { undo: { label: '', note: '지운 씬이 없어 되돌리기 기록도 없습니다.' } }),
    ...(failed > 0 ? { note: `${WRITE_EACH_TARGET_NOTE} ${SCENE_BIN_PARTIAL_NOTE}` } : {}),
    ...(extra.savedNow ? { savedNow: true } : {}),
  };
  const r = okResult(data).result;
  if (failed > 0) {
    const lines = [`${rows.length}개 중 ${trashed}개를 휴지통으로 보냈고 ${failed}개는 실패했습니다(대상별 결과 — 전부 아니면 전무가 아님).`]
      .concat(rows.filter((x) => x.status !== 'trashed').map((x) => `- 「${x.name}」: ${(x as { reason?: string }).reason ?? ''}`))
      .concat(trashed > 0 ? [SCENE_BIN_PARTIAL_NOTE] : []);
    return { ...r, content: [{ type: 'text', text: lines.join('\n') + '\n\n' + JSON.stringify(data) }], ...(trashed === 0 ? { isError: true } : {}) };
  }
  return r;
}

function previewSceneBin(plan: BinPlan): AgentToolResult {
  return sizedPreview({
    ok: true,
    preview: true,
    note: PREVIEW_NOTE,
    project: plan.session.name,
    type: plan.type,
    toTrash: plan.targets.map((t) => ({ name: t.name, images: t.images })),
    refused: plan.refused,
    listRevision: plan.listRevision,
    notes: [
      '휴지통으로 가는 씬은 그 이미지와 함께 옮겨지고, 휴지통에서 되살릴 수 있습니다.',
      SCENE_BIN_RETENTION_NOTE,
      WRITE_EACH_TARGET_NOTE,
    ].concat(plan.refused.length > 0 ? [SCENE_BIN_PREVIEW_REFUSED_NOTE] : []),
  });
}

function steps(ctx: ActionContext<AgentReadDeps>, input: SceneBinInput, previewOnly: boolean) {
  const session = requireWriteSession(ctx.deps);
  return {
    session,
    prepare: () => prepareSceneBin(session, ctx.deps, input, previewOnly),
    preview: (plan: BinPlan) => previewSceneBin(plan),
    hasChanges: (plan: BinPlan) => plan.targets.length > 0,
    targets: (plan: BinPlan) => ({
      scenes: plan.targets.map((t): AgentSceneRef => ({ type: plan.type, name: t.name })),
      workflow: false,
    }),
    applyAsync: (plan: BinPlan) => applySceneBin(ctx, plan),
    report: (plan: BinPlan, _style: unknown, extra: { savedNow: boolean; outcome: BinOutcome | null }) =>
      reportSceneBin(ctx, plan, extra),
    reportFailure: (plan: BinPlan, error: unknown) =>
      refusal(`휴지통으로 보내는 중 오류가 났습니다: ${errorText(error)} ${PARTIAL_CHANGE_NOTE} ${SCENE_BIN_PARTIAL_NOTE}`, [], {
        project: plan.session.name,
        listRevision: sceneListRevisionOfSession(plan.session, plan.type),
      }),
    // applyEachInOrder 는 대상별 실패를 담아 던지지 않는다 — 그래도 던졌다면 일부가 옮겨졌을 수 있다
    mayHaveChangedOnFailure: () => true,
    activity: (_plan: BinPlan, outcome: BinOutcome) => {
      const done = binnedOf(outcome).map((t) => t.name);
      return {
        tool: 'delete' as const,
        label: ctx.deps.writer ? ctx.deps.writer.undoLabels.sceneBin(done) : '',
        changedCount: done.length,
        targets: done,
        // 지운 씬 전부가 되돌리기 1항목 — 알림의 단추 한 번이 전부를 되돌린다
        linkUndo: true,
      };
    },
  };
}

// ── 5. 행동 정의 ──

export const SCENE_DELETE_DEF: ActionDef<SceneDeleteInput, AgentToolResult, AgentReadDeps> = {
  name: 'delete',
  title: '씬 삭제(휴지통으로)',
  description: SCENE_DELETE_DESCRIPTION,
  kind: 'delete',
  // 씬 = 열린 프로젝트 안(열림·미러·잠금·편집 중인 씬까지 관문이 봄), 프로젝트 = 작업 공간(열린 프로젝트가 없어도 됨)
  scope: (input) => (input.target === 'project' ? 'workspace' : 'project'),
  inputSchema: {
    type: 'object',
    properties: {
      target: { type: 'string', enum: [...SCENE_DELETE_TARGETS] },
      type: {
        type: 'string',
        enum: ['scene', 'inpaint'],
      },
      list_revision: {
        type: 'string',
        minLength: 1,
        maxLength: REVISION_MAX_LENGTH,
      },
      names: {
        type: 'array',
        minItems: 1,
        // 씬·프로젝트·조각은 SCENE_DELETE_MAX, 이미지(한 씬의 파일)는 IMAGE_BIN_NAMES_MAX — 갈래마다 parse 가 지킨다
        maxItems: Math.max(SCENE_DELETE_MAX, IMAGE_BIN_NAMES_MAX),
        items: { type: 'string', minLength: 1, maxLength: Math.max(SCENE_NAME_MAX_LENGTH, PIECE_NAME_MAX_LENGTH, IMAGE_NAME_MAX_LENGTH, PRESET_NAME_MAX_LENGTH) },
      },
      group: { type: 'string', minLength: 1, maxLength: PIECE_GROUP_MAX_LENGTH },
      // 이미지 갈래(묶음 5 파트 2) — scene + names 또는 scenes(즐겨찾기 빼고 전부)
      scene: { type: 'string', minLength: 1, maxLength: SCENE_NAME_MAX_LENGTH },
      scenes: {
        type: 'array',
        minItems: 1,
        maxItems: IMAGE_BIN_SCENES_MAX,
        items: { type: 'string', minLength: 1, maxLength: SCENE_NAME_MAX_LENGTH },
      },
      include_favorites: { type: 'boolean' },
      // 사전 세팅 갈래(2026-12-12) — 작업 종류(생략 = 지금 고른 것)
      workflow: { type: 'string', minLength: 1, maxLength: WORKFLOW_TYPE_MAX_LENGTH },
    },
    // list_revision 은 씬·프로젝트·조각 갈래에 필요하고 names 는 씬·프로젝트 갈래에 필요(parse 가 갈래마다 확인 — 조각 갈래는 생략 = 그룹 통째,
    // 이미지 갈래는 번호 없이 지금 목록으로 대조). 스키마의 required 는 두지 않는다
    additionalProperties: false,
  },
  parse: parseBinRequest,
  // 사람이 지울 때는 확인 창이 뜬다(씬은 조건부 — 뜨는 쪽, 프로젝트·씬 템플릿·조각은 늘). 되살릴 길 = 씬·프로젝트·조각 휴지통(표 A5·A1·A4·C6a·C6b)
  humanConfirm: true,
  recovery: 'trash',
  // 이미지 갈래는 씬 칸을 고치지 않는다(편집 창에 열린 씬이어도 사람 화면의 이미지 삭제처럼 막지 않음)
  targetScenes: (input): readonly AgentSceneRef[] =>
    input.target === undefined ? input.names.map((name) => ({ type: input.type, name })) : [],
  available: writerAvailable,
  describe: (input) => {
    if (isPresetBinInput(input)) {
      const what = input.target === 'preset' ? '사전 세팅' : '캐릭터 프리셋';
      return input.names.length === 1 ? `「${input.names[0]}」 ${what}을 휴지통으로` : `${what} ${input.names.length}개를 휴지통으로`;
    }
    if (input.target === 'image') {
      return input.scenes === undefined
        ? `「${input.scene}」 씬의 이미지 ${input.names.length}장을 휴지통으로`
        : `씬 ${input.scenes.length}개의 즐겨찾기 아닌 이미지를 휴지통으로`;
    }
    if (input.target === 'piece') {
      if (!input.names) return `「${input.group}」 조각 그룹을 휴지통으로`;
      return input.names.length === 1
        ? `조각 <${input.group}.${input.names[0]}> 를 휴지통으로`
        : `「${input.group}」 그룹의 조각 ${input.names.length}개를 휴지통으로`;
    }
    if (input.target === 'project') {
      return input.names.length === 1 ? `「${input.names[0]}」 프로젝트를 휴지통으로` : `프로젝트 ${input.names.length}개를 휴지통으로`;
    }
    return input.names.length === 1
      ? `「${input.names[0]}」 씬을 휴지통으로`
      : `${sceneKindWord(input.type)} 씬 ${input.names.length}개를 휴지통으로`;
  },
  run: (input, ctx) =>
    isPresetBinInput(input)
      ? runPresetBin(input, ctx, false)
      : input.target === 'image'
      ? runImageBin(input, ctx, false)
      : input.target === 'project'
      ? runProjectBin(input, ctx, false)
      : input.target === 'piece'
        ? runPieceBin(input, ctx, false)
        : executeAsyncWrite(ctx, steps(ctx, input, false), false),
  preview: (input, ctx) =>
    isPresetBinInput(input)
      ? runPresetBin(input, ctx, true)
      : input.target === 'image'
      ? runImageBin(input, ctx, true)
      : input.target === 'project'
      ? runProjectBin(input, ctx, true)
      : input.target === 'piece'
        ? runPieceBin(input, ctx, true)
        : executeAsyncWrite(ctx, steps(ctx, input, true), true),
};
