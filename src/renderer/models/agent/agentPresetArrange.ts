// AI 에이전트 A4 파트 4 — preset_arrange(사전 세팅 목록 하나의 구성 편집: 그림체 프리셋 추가·복제·이름 바꾸기·고르기).
// 순수 TypeScript — 앱은 deps(실행기)로만 고친다.
//
// · 한 호출 = 한 작업 종류(workflow — 생략하면 지금 고른 것, preset_detail 과 같은 규칙 resolvePresetTarget)의 프리셋 목록.
//   ops 를 적힌 순서대로, 뒤 연산은 앞 연산이 끝난 뒤의 목록을 본다. 준비 단계에서 이름 목록의 사본에 돌려 보고 하나라도 안 되면
//   아무것도 바꾸지 않는다(전부 아니면 전무 — 첫 실패 연산과 사유).
// · 규칙은 화면과 같은 함수(규칙 한 벌 — models/presetArrange.ts):
//     새 프리셋의 처음 값 = newPresetNamed(workFlowService.buildPreset) + Session.addPreset(맨 끝) — 화면 「새 사전 세팅」·「새 그림체 추가」
//     복제 = duplicatePresetOf(presetFromJSON(toJSON)) + 이름 presetCopyName(「X 복사본」→「X 복사본 (2)」) + addPreset(맨 끝) — 화면 「그림체 복제」
//     이름 검사 = nameRules.validateName(presetNameRules — 칸 모양별 종류 라벨, 이름 변경은 자기 자신 제외) — 화면의 이름 입력 창·인라인 이름 변경
//     이름 변경 = renamePresetRecorded(고른 프리셋이면 선택 이름도 따라감), 고르기 = selectWorkflowRecorded(화면에서 프리셋을 누르는 것과 같은 함수)
// · **추가·복제는 선택을 바꾸지 않는다**(화면 「새 사전 세팅」은 추가와 함께 고른다 — 에이전트가 만들 때마다 사람이 생성에 쓰는 선택이
//   말없이 바뀌지 않게). 고르기는 select 연산으로만, 그리고 **지금 고른 작업 종류 안에서만**(다른 작업 종류를 고르면 작업 종류(작업모드)가
//   바뀐다 — 화면에서도 레거시 작업모드 선택의 일이라 범위 밖).
// · 작업 종류별: 변형 작업 종류는 resolvePresetTarget 이 거부(사전 세팅이 씬마다 있음). 칸 모양 = 정의의 편집 칸 트리
//   (presetPanelOf — 드롭다운 = 「사전 세팅」 라벨, 그림체 카드(이지 모드) = 「그림체」 라벨). 그림체 카드 화면에는 복제가 없어 duplicate 를
//   거부한다(화면이 그 종류에서 하는 일만). 프리셋 목록이 아직 없는(비어 있는) 작업 종류도 거부.
// · 개정 번호: 사전 세팅 목록 번호(preset_detail 의 listRevision — 작업 종류별 이름 순서 + 지금 고른 것)만 대조한다.
// · 충돌 대상(targets) = workflow: true — 사람이 사전 세팅 칸에서 입력 중이면 거부(preset_edit 와 같은 방식). 씬은 건드리지 않는다.
// · 프리셋 이름은 프롬프트가 아니라 작성 방식 검사 대상이 아니다(edits 빈 목록).
// · 되돌리기: 실행기 arrangePresets 한 번 = 바깥 묶음 하나 = 1항목.
// · 배열 변경 메서드를 쓰지 않는다(소스 검사) — 사본은 concat·filter·map 으로만.

import { validateName } from '../nameRules';
import { PRESET_PANEL_NAME_KIND, presetCopyName, presetNameRules, presetPanelOf } from '../presetArrange';
import type { PresetNameKind, PresetPanel } from '../presetArrange';
import { ActionInputError, readArgs } from './agentActions';
import type { ActionContext, ActionDef, AgentSceneRef } from './agentActions';
import type { AgentToolResult } from './agentEndpoint';
import { presetListRevisionOf, presetRevisionOfTarget, resolvePresetTarget } from './agentPromptTools';
import { effectivePresetSelection } from './agentRevision';
import { PRESET_NAME_MAX_LENGTH, WORKFLOW_TYPE_MAX_LENGTH } from './agentToolDefs';
import {
  ALL_OR_NOTHING_HEAD,
  executeWrite,
  itemArray,
  itemString,
  listRevisionProblem,
  PREVIEW_NOTE,
  readItemArgs,
  refusal,
  requireWriteSession,
  REVISION_MAX_LENGTH,
  sizedPreview,
  sizedResult,
  UNDO_HINT,
  WRITE_EDITS_MAX,
  WRITE_TOOL_COMMON_NOTE,
  writerAvailable,
} from './agentWriteShared';
import type { AgentPresetLabelOp, AgentPresetStep, Prepared } from './agentWriteShared';
import type { AgentReadDeps, AgentSessionView } from './agentReadTools';

export const PRESET_ARRANGE_OP_NAMES = ['add', 'duplicate', 'rename', 'select'] as const;
export type PresetArrangeOpName = (typeof PRESET_ARRANGE_OP_NAMES)[number];

export type PresetArrangeOp =
  | { op: 'add'; name: string }
  | { op: 'duplicate'; name: string; newName?: string }
  | { op: 'rename'; name: string; newName: string }
  | { op: 'select'; name: string };

export interface PresetArrangeInput {
  workflow: string | undefined;
  listRevision: string;
  ops: PresetArrangeOp[];
}

type OpKey = 'name' | 'new_name';
const OP_KEYS: readonly OpKey[] = ['name', 'new_name'];
const OP_NEEDS: Readonly<Record<PresetArrangeOpName, readonly OpKey[]>> = {
  add: ['name'],
  duplicate: ['name'],
  rename: ['name', 'new_name'],
  select: ['name'],
};
const OP_OPTIONAL: Readonly<Partial<Record<PresetArrangeOpName, readonly OpKey[]>>> = {
  duplicate: ['new_name'],
};

// ── 1. 입력 검증 ──

export function parsePresetArrange(args: unknown): PresetArrangeInput {
  const obj = readArgs(args, ['workflow', 'list_revision', 'ops']);
  const where = '입력';
  const workflow = itemString(obj, 'workflow', where, WORKFLOW_TYPE_MAX_LENGTH, { nonEmpty: true });
  const listRevision = itemString(obj, 'list_revision', where, REVISION_MAX_LENGTH, { required: true, nonEmpty: true }) as string;
  const list = itemArray(obj, 'ops', WRITE_EDITS_MAX);
  const ops = list.map((raw, at): PresetArrangeOp => {
    const w = `ops[${at}]`;
    const o = readItemArgs(raw, w, ['op', ...OP_KEYS]);
    const op = o.op;
    if (typeof op !== 'string' || !(PRESET_ARRANGE_OP_NAMES as readonly string[]).includes(op)) {
      throw new ActionInputError(`${w}: op 는 ${PRESET_ARRANGE_OP_NAMES.join('·')} 중 하나여야 합니다.`);
    }
    const n = op as PresetArrangeOpName;
    const needs = OP_NEEDS[n];
    const optional = OP_OPTIONAL[n] ?? [];
    for (const k of OP_KEYS) {
      if (needs.includes(k) && o[k] === undefined) throw new ActionInputError(`${w}: op '${n}' 에는 ${k} 가 필요합니다.`);
      if (!needs.includes(k) && !optional.includes(k) && o[k] !== undefined) {
        throw new ActionInputError(`${w}: op '${n}' 에는 ${k} 를 쓰지 않습니다.`);
      }
    }
    const str = (k: OpKey) => itemString(o, k, w, PRESET_NAME_MAX_LENGTH, { nonEmpty: true });
    switch (n) {
      case 'add':
        return { op: n, name: str('name') as string };
      case 'duplicate': {
        const newName = str('new_name');
        return { op: n, name: str('name') as string, ...(newName !== undefined ? { newName } : {}) };
      }
      case 'rename':
        return { op: n, name: str('name') as string, newName: str('new_name') as string };
      default:
        return { op: n, name: str('name') as string };
    }
  });
  return { workflow, listRevision, ops };
}

// ── 2. 이름 목록 사본에 돌려 보기 ──

/** 결과·미리보기·확인 창에 싣는 연산 한 줄 */
export interface PresetArrangeOpView {
  at: number;
  op: PresetArrangeOpName;
  /** add = 새 프리셋 이름, duplicate·rename = 원본, select = 고를 프리셋 */
  name: string;
  /** duplicate·rename 의 새 이름 */
  new_name?: string;
  /** select: 그 연산 직전에 고른 프리셋 */
  current?: string;
  /** add·duplicate: 연산 뒤 그 프리셋의 자리(0부터) */
  index?: number;
  changed: boolean;
}

interface PresetArrangePlan {
  session: AgentSessionView;
  workflow: string;
  workflowTitle: string;
  panel: PresetPanel;
  listRevision: string;
  steps: AgentPresetStep[];
  views: PresetArrangeOpView[];
  /** 새로 생길 프리셋 이름(적힌 순서) — 미리보기 */
  createdNames: string[];
  finalNames: string[];
  /** 끝난 뒤 고른 것(편집기가 보여 줄 모양 — effectivePresetSelection) */
  finalSelected: string | null;
  changed: boolean;
}

export const DUPLICATE_CARDS_REASON =
  '이 작업 종류는 SDStudio 화면이 그림체 카드 줄(이지 모드)로 보여 주는데, 그 화면에는 그림체 복제가 없어 이 도구로도 복제하지 않습니다. add 로 새로 만든 뒤 preset_edit 로 프롬프트 칸을 채우세요.';

export function selectOtherWorkflowReason(selected: string | undefined, target: string): string {
  return selected
    ? `지금 고른 작업 종류는 「${selected}」 입니다 — 다른 작업 종류(「${target}」)의 프리셋을 고르면 작업 종류(작업모드)가 바뀌어 이 도구로는 하지 않습니다. 지금 고른 작업 종류의 프리셋만 고를 수 있습니다.`
    : '지금 고른 작업 종류가 없어 고르지 않았습니다 — SDStudio 에서 사전 세팅 편집기를 한 번 열면 작업 종류가 정해집니다.';
}

export function noPresetListReason(title: string): string {
  return `「${title}」 은 이 프로젝트에 프리셋 목록이 아직 없습니다 — SDStudio 에서 그 작업 종류의 사전 세팅 편집기를 열면 처음 프리셋이 생깁니다. 그 뒤에 다시 읽고(preset_detail) 고치세요.`;
}

export function noPanelReason(title: string): string {
  return `「${title}」 은 SDStudio 화면에 사전 세팅 목록 칸이 없는 작업 종류라 이 도구로 고치지 않습니다.`;
}

function notFound(session: AgentSessionView, title: string, name: string): string {
  return `「${title}」 에 「${name}」 프리셋이 (그 연산 직전의) 목록에 없습니다(프로젝트 ${session.name}). preset_detail 의 presetNames 로 이름을 확인하세요.`;
}

/** 새 이름 검사 — 화면과 같은 validateName(presetNameRules). 통과면 null. */
export function presetNameProblem(
  name: string,
  kind: PresetNameKind,
  list: readonly { name: string }[],
  self?: { name: string },
): string | null {
  if (name.length > PRESET_NAME_MAX_LENGTH) return `이름은 ${PRESET_NAME_MAX_LENGTH}자 이하여야 합니다.`;
  return validateName(name, presetNameRules(kind, list, self));
}

/** 편집기가 보여 줄 「고른 것」 — 고른 이름이 목록에 없거나 없으면 목록의 첫 이름(렌더 중 보정과 같은 모양) */
function effectiveSelected(type: string, names: readonly string[], raw: string | undefined): string | null {
  return effectivePresetSelection({ lists: [[type, names]], selected: { workflowType: type, presetName: raw } }).selected
    ?.presetName ?? null;
}

export function preparePresetArrange(
  session: AgentSessionView,
  deps: AgentReadDeps,
  input: PresetArrangeInput,
): Prepared<PresetArrangePlan> {
  // 작업 종류 고르기 = preset_detail 과 같은 함수(생략 = 지금 고른 것, 모르는 종류·변형 종류 거부 문구도 같음)
  const resolved = resolvePresetTarget(session, deps, { workflow: input.workflow, name: undefined });
  if (!resolved.ok) return { ok: false, result: resolved.error };
  const type = resolved.target.type;
  const title = resolved.target.def.title;
  const current = presetListRevisionOf(session);
  const bad = listRevisionProblem(input.listRevision, current);
  if (bad) return { ok: false, result: refusal(ALL_OR_NOTHING_HEAD, [{ item: `「${title}」 사전 세팅 목록`, reason: bad }]) };
  const listItem = `「${title}」 사전 세팅 목록`;
  const live = session.presets?.get(type) ?? [];
  if (live.length === 0) return { ok: false, result: refusal(ALL_OR_NOTHING_HEAD, [{ item: listItem, reason: noPresetListReason(title) }]) };
  const panel = presetPanelOf(resolved.target.def.editor);
  if (!panel) return { ok: false, result: refusal(ALL_OR_NOTHING_HEAD, [{ item: listItem, reason: noPanelReason(title) }]) };
  const kind = PRESET_PANEL_NAME_KIND[panel];
  const sel = session.selectedWorkflow;
  const selIsType = !!sel && sel.workflowType === type;

  // 사본: 이름만 든 객체(이름 변경은 새 객체로 갈아 끼움 — 자기 자신 판정은 객체로)
  let list: { name: string }[] = live.map((p) => ({ name: String(p?.name ?? '') }));
  let selName: string | undefined = selIsType ? sel!.presetName : undefined;
  let steps: AgentPresetStep[] = [];
  let views: PresetArrangeOpView[] = [];
  let createdNames: string[] = [];
  const names = () => list.map((x) => x.name);
  const fail = (at: number, op: PresetArrangeOp, reason: string): Prepared<PresetArrangePlan> => ({
    ok: false,
    result: refusal(ALL_OR_NOTHING_HEAD, [{ item: `ops[${at}](${at + 1}번째 연산) ${op.op}`, reason }]),
  });
  for (let at = 0; at < input.ops.length; at++) {
    const op = input.ops[at];
    if (op.op === 'add') {
      // 화면의 이름 입력 창(promptName)과 같이 앞뒤 공백을 지운 이름
      const name = op.name.trim();
      const problem = presetNameProblem(name, kind, list);
      if (problem) return fail(at, op, problem);
      list = list.concat([{ name }]);
      steps = steps.concat([{ kind: 'add', name }]);
      createdNames = createdNames.concat([name]);
      views = views.concat([{ at, op: 'add', name, index: list.length - 1, changed: true }]);
    } else if (op.op === 'duplicate') {
      if (panel === 'cards') return fail(at, op, DUPLICATE_CARDS_REASON);
      if (!names().includes(op.name)) return fail(at, op, notFound(session, title, op.name));
      const name = op.newName !== undefined ? op.newName.trim() : presetCopyName(op.name, list);
      const problem = presetNameProblem(name, kind, list);
      if (problem) {
        return fail(at, op, op.newName !== undefined ? problem : `자동으로 정한 새 이름 「${name}」: ${problem} new_name 으로 이름을 정해 주세요.`);
      }
      list = list.concat([{ name }]);
      steps = steps.concat([{ kind: 'duplicate', from: op.name, name }]);
      createdNames = createdNames.concat([name]);
      views = views.concat([{ at, op: 'duplicate', name: op.name, new_name: name, index: list.length - 1, changed: true }]);
    } else if (op.op === 'rename') {
      const self = list.find((x) => x.name === op.name);
      if (!self) return fail(at, op, notFound(session, title, op.name));
      const name = op.newName.trim();
      // 화면과 같이 지금 이름과 같으면 아무것도 하지 않는다(validateName 의 current 와 같은 뜻)
      if (name === op.name) {
        views = views.concat([{ at, op: 'rename', name: op.name, new_name: name, changed: false }]);
        continue;
      }
      const problem = presetNameProblem(name, kind, list, self);
      if (problem) return fail(at, op, problem);
      list = list.map((x) => (x === self ? { name } : x));
      // renamePresetRecorded 와 같은 판정 — 고른 것(같은 작업 종류·같은 이름)이면 선택 이름도
      if (selIsType && selName === op.name) selName = name;
      steps = steps.concat([{ kind: 'rename', from: op.name, name }]);
      views = views.concat([{ at, op: 'rename', name: op.name, new_name: name, changed: true }]);
    } else {
      if (!selIsType) return fail(at, op, selectOtherWorkflowReason(sel?.workflowType, type));
      if (!names().includes(op.name)) return fail(at, op, notFound(session, title, op.name));
      const before = effectiveSelected(type, names(), selName);
      // 편집기가 보여 주는 고른 것과 같으면 바뀌는 것이 없다(되돌리기 항목도 만들지 않음)
      const changed = before !== op.name;
      if (changed) {
        selName = op.name;
        steps = steps.concat([{ kind: 'select', name: op.name }]);
      }
      views = views.concat([{ at, op: 'select', name: op.name, ...(before !== null ? { current: before } : {}), changed }]);
    }
  }
  const changed = views.some((v) => v.changed);
  const finalNames = names();
  const finalSelected = selIsType ? effectiveSelected(type, finalNames, selName) : null;
  return {
    ok: true,
    plan: {
      session,
      workflow: type,
      workflowTitle: title,
      panel,
      listRevision: current,
      steps,
      views,
      createdNames,
      finalNames,
      finalSelected,
      changed,
    },
    // 프리셋 이름은 프롬프트가 아니다 — 작성 방식 검사 대상 없음
    edits: [],
    fingerprint: JSON.stringify([current, type, steps, finalNames, selName ?? null]),
  };
}

// ── 3. 실행·결과 ──

function changedCountOf(plan: PresetArrangePlan): number {
  return plan.views.filter((v) => v.changed).length;
}

/** 이름표에 쓰는 「실제로 바뀐 연산」(하나면 그 연산이 이름표에 — A4 파트 5 다듬기) */
function labelOpsOf(plan: PresetArrangePlan): AgentPresetLabelOp[] {
  return plan.views
    .filter((v) => v.changed)
    .map((v): AgentPresetLabelOp => {
      switch (v.op) {
        case 'add':
          return { op: 'add', name: v.name };
        case 'duplicate':
          return { op: 'duplicate', name: v.name, newName: v.new_name ?? '' };
        case 'rename':
          return { op: 'rename', name: v.name, newName: v.new_name ?? '' };
        default:
          return { op: 'select', name: v.name };
      }
    });
}

function labelOf(deps: AgentReadDeps, plan: PresetArrangePlan): string {
  return deps.writer ? deps.writer.undoLabels.presetArrange(plan.workflowTitle, labelOpsOf(plan)) : '';
}

function applyPresetArrangePlan(deps: AgentReadDeps, plan: PresetArrangePlan): void {
  const writer = deps.writer;
  if (!writer) return;
  writer.arrangePresets(plan.session, plan.workflow, plan.steps, labelOf(deps, plan));
}

function selectedView(session: AgentSessionView): { workflow: string | null; presetName: string | null } {
  const sel = session.selectedWorkflow;
  if (!sel) return { workflow: null, presetName: null };
  const names = (session.presets?.get(sel.workflowType) ?? []).map((p) => String(p?.name ?? ''));
  return { workflow: sel.workflowType, presetName: effectiveSelected(sel.workflowType, names, sel.presetName) };
}

function previewPresetArrange(plan: PresetArrangePlan): AgentToolResult {
  const sel = selectedView(plan.session);
  return sizedPreview({
    ok: true,
    preview: true,
    note: PREVIEW_NOTE,
    project: plan.session.name,
    workflow: plan.workflow,
    workflowTitle: plan.workflowTitle,
    changedCount: changedCountOf(plan),
    ops: plan.views,
    created: plan.createdNames,
    presetNames: plan.finalNames,
    selected: sel,
    selectedAfter: sel.workflow === plan.workflow ? { workflow: plan.workflow, presetName: plan.finalSelected } : sel,
    listRevision: plan.listRevision,
  });
}

function reportPresetArrange(deps: AgentReadDeps, plan: PresetArrangePlan, extra: { savedNow: boolean }): AgentToolResult {
  const count = plan.changed ? changedCountOf(plan) : 0;
  // 새 프리셋의 사전 세팅 번호(preset_detail 의 revision 과 같은 값 — preset_edit 로 이어서 고칠 수 있게)
  const created = plan.createdNames.map((name) => {
    const t = resolvePresetTarget(plan.session, deps, { workflow: plan.workflow, name });
    return { name, revision: t.ok ? presetRevisionOfTarget(plan.session, t.target) : null };
  });
  const presetNames = (plan.session.presets?.get(plan.workflow) ?? []).map((p) => String(p?.name ?? ''));
  const base = {
    ok: true,
    project: plan.session.name,
    workflow: plan.workflow,
    workflowTitle: plan.workflowTitle,
    changedCount: count,
    created,
    presetNames,
    selected: selectedView(plan.session),
    listRevision: presetListRevisionOf(plan.session),
    undo:
      plan.changed && deps.writer
        ? { label: labelOf(deps, plan), note: UNDO_HINT }
        : { label: null, note: '바뀐 것이 없어 되돌리기 기록도 없습니다.' },
    ...(extra.savedNow ? { savedNow: true } : {}),
  };
  return sizedResult({ ...base, ops: plan.views }, () => ({ ...base, ops: plan.views.map(({ at, op, changed }) => ({ at, op, changed })) }));
}

function steps(ctx: ActionContext<AgentReadDeps>, input: PresetArrangeInput) {
  const session = requireWriteSession(ctx.deps);
  return {
    session,
    prepare: () => preparePresetArrange(session, ctx.deps, input),
    preview: (plan: PresetArrangePlan) => previewPresetArrange(plan),
    apply: (plan: PresetArrangePlan) => applyPresetArrangePlan(ctx.deps, plan),
    report: (plan: PresetArrangePlan, _style: unknown, extra: { savedNow: boolean }) => reportPresetArrange(ctx.deps, plan, extra),
    hasChanges: (plan: PresetArrangePlan) => plan.changed,
    // 프로젝트 사전 세팅만(씬은 건드리지 않음) — preset_edit 와 같이 사람이 사전 세팅 칸에서 입력 중일 때만 거부
    targets: () => ({ scenes: [] as AgentSceneRef[], workflow: true }),
    activity: (plan: PresetArrangePlan) => ({
      tool: 'preset_arrange' as const,
      label: labelOf(ctx.deps, plan),
      changedCount: changedCountOf(plan),
      targets: plan.views.filter((v) => v.changed).map((v) => v.new_name ?? v.name),
    }),
  };
}

// ── 4. 행동 정의 ──

const NAME_PROP = (description: string) => ({ type: 'string', minLength: 1, maxLength: PRESET_NAME_MAX_LENGTH, description });

export const PRESET_ARRANGE_DESCRIPTION =
  '열린 프로젝트의 사전 세팅(그림체 프리셋) 목록 하나의 구성을 바꿉니다: 프리셋 추가, 복제, 이름 바꾸기, 고르기. workflow 를 생략하면 지금 고른 작업 종류(preset_detail 과 같은 규칙). SDStudio 화면의 사전 세팅 「새 사전 세팅」·「그림체 복제」·「이름 변경」·프리셋 고르기와 같은 규칙입니다. 먼저 preset_detail 로 읽어 listRevision 을 받고 list_revision 에 그대로 넣으세요. ' +
  'ops 는 적힌 순서대로 적용되고, 뒤 연산은 앞 연산이 끝난 뒤의 목록을 봅니다(예: 앞에서 추가한 프리셋을 뒤 연산에서 고르거나 이름을 바꿀 수 있음). 연산 하나라도 안 되면(없는 프리셋·이미 있는 이름·이름 규칙 위반 등) 아무것도 바꾸지 않고 몇 번째 연산이 왜 안 되는지 답합니다(전부 아니면 전무). ' +
  "연산: add = name 이름의 새 프리셋을 목록 맨 끝에(화면의 추가와 같은 처음 값) / duplicate = name 프리셋을 복제해 목록 맨 끝에(새 이름은 new_name, 없으면 화면과 같이 「name 복사본」·「name 복사본 (2)」… — 값을 모두 베끼고 대표 이미지는 원본과 같은 파일을 가리킴, 그림체 카드 화면(이지 모드)의 작업 종류는 화면에 복제가 없어 안 됨) / rename = name 을 new_name 으로(지금 고른 프리셋이면 고른 것도 새 이름을 따라감) / select = name 프리셋을 고름. " +
  'add·duplicate 는 고른 것을 바꾸지 않습니다(화면의 「새 사전 세팅」은 추가와 함께 고르지만 이 도구는 고르지 않음 — 고르려면 select 를 따로 적으세요). select 는 그 뒤의 이미지 생성이 쓰는 그림체를 바꿉니다 — 사용자가 바란 때만 쓰세요. select 는 지금 고른 작업 종류 안에서만 됩니다(작업 종류는 바꾸지 않음). ' +
  '같은 목록에 이미 있는 이름은 거부합니다. 프리셋의 프롬프트 칸 글자는 preset_edit 로 고치세요(새 프리셋은 결과의 created[].revision). 프리셋 지우기·순서 바꾸기, 샘플링·스텝 같은 프롬프트가 아닌 값, 캐릭터 프리셋, 글로벌 프리셋은 이 도구로 못 합니다. 변형 작업 종류는 사전 세팅이 씬마다 있어 받지 않습니다(scene_edit). 한 호출 = SDStudio 의 되돌리기 한 번. 결과에는 새 listRevision 과 고른 것(selected)도 옵니다. ' +
  WRITE_TOOL_COMMON_NOTE;

export const PRESET_ARRANGE_DEF: ActionDef<PresetArrangeInput, AgentToolResult, AgentReadDeps> = {
  name: 'preset_arrange',
  title: '사전 세팅 구성 편집',
  description: PRESET_ARRANGE_DESCRIPTION,
  kind: 'edit',
  inputSchema: {
    type: 'object',
    properties: {
      workflow: {
        type: 'string',
        minLength: 1,
        maxLength: WORKFLOW_TYPE_MAX_LENGTH,
        description: '작업 종류(preset_detail 의 workflow). 생략 = 지금 고른 것.',
      },
      list_revision: {
        type: 'string',
        minLength: 1,
        maxLength: REVISION_MAX_LENGTH,
        description: 'preset_detail 이 준 listRevision.',
      },
      ops: {
        type: 'array',
        minItems: 1,
        maxItems: WRITE_EDITS_MAX,
        description: `적용할 연산(적힌 순서대로, 최대 ${WRITE_EDITS_MAX}개). 연산마다 그 op 에 맞는 칸만 씁니다.`,
        items: {
          type: 'object',
          properties: {
            op: {
              type: 'string',
              enum: [...PRESET_ARRANGE_OP_NAMES],
              description: 'add(name) / duplicate(name, new_name 선택) / rename(name, new_name) / select(name).',
            },
            name: NAME_PROP('add: 새 프리셋 이름 / duplicate: 복제할 프리셋 / rename: 바꿀 프리셋 / select: 고를 프리셋(그 연산 직전 목록의 이름 그대로).'),
            new_name: NAME_PROP('duplicate: 복제본의 이름(없으면 「name 복사본」 규칙) / rename: 새 이름.'),
          },
          required: ['op', 'name'],
          additionalProperties: false,
        },
      },
    },
    required: ['list_revision', 'ops'],
    additionalProperties: false,
  },
  parse: parsePresetArrange,
  humanConfirm: false,
  recovery: 'undo',
  // 씬을 건드리지 않는다(머리 주석) — 대상 씬 없음
  targetScenes: (): readonly AgentSceneRef[] => [],
  available: writerAvailable,
  describe: (input) => `사전 세팅 목록 구성 편집 ${input.ops.length}개 연산`,
  run: (input, ctx) => executeWrite(ctx, steps(ctx, input), false),
  preview: (input, ctx) => executeWrite(ctx, steps(ctx, input), true),
};
