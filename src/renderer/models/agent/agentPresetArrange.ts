// AI 에이전트 A4 파트 4 — preset_manage(사전 세팅 목록 하나의 구성 편집: 그림체 프리셋 추가·복제·이름 바꾸기·고르기).
// 순수 TypeScript — 앱은 deps(실행기)로만 고친다.
//
// · 한 호출 = 한 작업 종류(workflow — 생략하면 지금 고른 것, preset_read 과 같은 규칙 resolvePresetTarget)의 프리셋 목록.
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
// · 개정 번호: 사전 세팅 목록 번호(preset_read 의 listRevision — 작업 종류별 이름 순서 + 지금 고른 것)만 대조한다.
// · 충돌 대상(targets) = workflow: true — 사람이 사전 세팅 칸에서 입력 중이면 거부(preset_edit 와 같은 방식). 씬은 건드리지 않는다.
// · 프리셋 이름은 프롬프트가 아니라 작성 방식 검사 대상이 아니다(edits 빈 목록).
// · 순서(order — 빈 곳 메우기 1차): 그 작업 종류 프리셋 이름 **전부**를 새 순서로(순열 — 빠짐·없음·겹침은 각각 사유, 앞 연산이 만든·이름 바꾼
//   프리셋도 그 뒤 이름으로). 지금 순서와 같으면 바뀐 것 없음. 실행은 화면의 그림체 카드 끌어 옮기기와 같은 Session.movePreset 을 자리마다
//   (editPresetList 안 — 같은 프리셋 객체·새 배열, 고른 프리셋은 이름으로 고르므로 그대로). 사람 화면에서 순서를 바꾸는 곳은 그림체 카드 줄뿐이지만
//   배열 순서는 드롭다운에도 그대로 보인다.
// · 되돌리기: 실행기 arrangePresets 한 번 = 바깥 묶음 하나 = 1항목.
// · 배열 변경 메서드를 쓰지 않는다(소스 검사) — 사본은 concat·filter·map 으로만.
// · 글로벌 불러오기(import_global — 2026-12-06, character_preset_write 의 import_global 의 짝): 아래 3b. 혼자만 쓰는 칸(ops 와 함께면 거부).
//   화면의 여러 개 「프로젝트로 복사」와 같은 길(실행기 instantiateGlobalStylePresets — 앱 쪽 beginPresetListRecord + instantiateIntoSession +
//   commit, 되돌리기 1항목). 불러온 것은 고르지 않는다. 들어갈 작업 종류 = 이 호출의 작업 종류(resolvePresetTarget).

import { validateName } from '../nameRules';
import { PRESET_PANEL_NAME_KIND, presetCopyName, presetNameRules, presetPanelOf } from '../presetArrange';
import type { PresetNameKind, PresetPanel } from '../presetArrange';
import { ActionInputError, readArgs } from './agentActions';
import { orderListProblem, readOrderNames } from './agentPieceEdit';
import type { ActionContext, ActionDef, AgentSceneRef } from './agentActions';
import type { AgentToolResult } from './agentEndpoint';
import { presetListRevisionOf, presetRevisionOfTarget, resolvePresetTarget } from './agentPromptTools';
import { effectivePresetSelection } from './agentRevision';
import { PRESET_NAME_MAX_LENGTH, WORKFLOW_TYPE_MAX_LENGTH } from './agentToolDefs';
import { WRITE_REASON_BUSY, WRITE_REASON_MIRROR } from './agentGate';
import {
  ALL_OR_NOTHING_HEAD,
  executeAsyncWrite,
  executeWrite,
  humanConflictReason,
  itemArray,
  itemString,
  addOnlyRevisionProblem,
  NO_WRITER,
  PARTIAL_CHANGE_NOTE,
  PREVIEW_NOTE,
  readItemArgs,
  refusal,
  requireWriteSession,
  REVISION_MAX_LENGTH,
  REVISION_OTHER_PROJECT,
  sizedPreview,
  sizedResult,
  WRITE_EDITS_MAX,
  writerAvailable,
} from './agentWriteShared';
import type {
  AgentGlobalStylePresetList,
  AgentPresetLabelOp,
  AgentPresetStep,
  AgentStylePresetImportOutcome,
  Prepared,
  WriteProblem,
} from './agentWriteShared';
import type { PromptStyleCheckResult } from './promptStyleCheck';
import type { AgentReadDeps, AgentSessionView } from './agentReadTools';

export const PRESET_ARRANGE_OP_NAMES = ['add', 'duplicate', 'rename', 'select', 'order'] as const;
export type PresetArrangeOpName = (typeof PRESET_ARRANGE_OP_NAMES)[number];

export type PresetArrangeOp =
  | { op: 'add'; name: string }
  | { op: 'duplicate'; name: string; newName?: string }
  | { op: 'rename'; name: string; newName: string }
  | { op: 'select'; name: string }
  | { op: 'order'; names: string[] };

/** order 의 names 개수 상한(한 작업 종류의 프리셋 전부) */
export const PRESET_ORDER_MAX = 500;

export interface PresetArrangeInput {
  workflow: string | undefined;
  listRevision: string;
  ops: PresetArrangeOp[];
  /** import_global — 프로젝트로 불러올 글로벌 사전 세팅 id(project_list 의 stylePresets). 이 칸은 혼자 쓴다(ops 는 빈 목록) */
  globalIds?: string[];
}

/** import_global 의 id 수 상한 */
export const PRESET_IMPORT_MAX = 20;
/** import_global 의 id 글자 수 상한 */
export const PRESET_GLOBAL_ID_MAX_LENGTH = 200;
export const PRESET_IMPORT_ALONE =
  'import_global은 혼자 씁니다 — ops는 빼고, 불러온 뒤 결과의 imported[].name(프로젝트 안 이름)으로 다시 부르세요.';

type OpKey = 'name' | 'new_name' | 'names';
const OP_KEYS: readonly OpKey[] = ['name', 'new_name', 'names'];
const OP_NEEDS: Readonly<Record<PresetArrangeOpName, readonly OpKey[]>> = {
  add: ['name'],
  duplicate: ['name'],
  rename: ['name', 'new_name'],
  select: ['name'],
  order: ['names'],
};
const OP_OPTIONAL: Readonly<Partial<Record<PresetArrangeOpName, readonly OpKey[]>>> = {
  duplicate: ['new_name'],
};

// ── 1. 입력 검증 ──

export function parsePresetArrange(args: unknown): PresetArrangeInput {
  const obj = readArgs(args, ['workflow', 'list_revision', 'ops', 'import_global']);
  const where = '입력';
  const workflow = itemString(obj, 'workflow', where, WORKFLOW_TYPE_MAX_LENGTH, { nonEmpty: true });
  const listRevision = itemString(obj, 'list_revision', where, REVISION_MAX_LENGTH, { required: true, nonEmpty: true }) as string;
  if (obj.import_global !== undefined) {
    const raw = obj.import_global;
    if (!Array.isArray(raw) || raw.length === 0) {
      throw new ActionInputError('import_global은 글로벌 사전 세팅 id 1개 이상의 배열이어야 합니다(project_list의 stylePresets의 id).');
    }
    if (raw.length > PRESET_IMPORT_MAX) throw new ActionInputError(`import_global은 한 번에 ${PRESET_IMPORT_MAX}개까지입니다. 나눠서 부르세요.`);
    const globalIds = raw.map((v: unknown, i: number) => {
      if (typeof v !== 'string' || v.length === 0 || v.length > PRESET_GLOBAL_ID_MAX_LENGTH) {
        throw new ActionInputError(`import_global[${i}]는 project_list의 stylePresets에 있는 id(1~${PRESET_GLOBAL_ID_MAX_LENGTH}자)여야 합니다.`);
      }
      return v;
    });
    const dup = globalIds.find((v, i) => globalIds.indexOf(v) !== i);
    if (dup !== undefined) throw new ActionInputError(`import_global에 「${dup}」를 두 번 넣었습니다.`);
    if (obj.ops !== undefined) throw new ActionInputError(PRESET_IMPORT_ALONE);
    return { workflow, listRevision, ops: [], globalIds };
  }
  if (obj.ops === undefined) throw new ActionInputError('ops를 넣으세요(글로벌 사전 세팅 불러오기는 import_global 하나만).');
  const list = itemArray(obj, 'ops', WRITE_EDITS_MAX);
  const ops = list.map((raw, at): PresetArrangeOp => {
    const w = `ops[${at}]`;
    const o = readItemArgs(raw, w, ['op', ...OP_KEYS]);
    const op = o.op;
    if (typeof op !== 'string' || !(PRESET_ARRANGE_OP_NAMES as readonly string[]).includes(op)) {
      throw new ActionInputError(`${w}: op는 ${PRESET_ARRANGE_OP_NAMES.join('·')} 중 하나여야 합니다.`);
    }
    const n = op as PresetArrangeOpName;
    const needs = OP_NEEDS[n];
    const optional = OP_OPTIONAL[n] ?? [];
    for (const k of OP_KEYS) {
      if (needs.includes(k) && o[k] === undefined) throw new ActionInputError(`${w}: op '${n}'에는 ${k}가 필요합니다.`);
      if (!needs.includes(k) && !optional.includes(k) && o[k] !== undefined) {
        throw new ActionInputError(`${w}: op '${n}'에는 ${k}를 쓰지 않습니다.`);
      }
    }
    const str = (k: OpKey) => itemString(o, k, w, PRESET_NAME_MAX_LENGTH, { nonEmpty: true });
    switch (n) {
      case 'order':
        return { op: n, names: readOrderNames(o, w, PRESET_NAME_MAX_LENGTH, PRESET_ORDER_MAX) };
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
  /** add = 새 프리셋 이름, duplicate·rename = 원본, select = 고를 프리셋(order 에는 없음) */
  name?: string;
  /** order: 고친 뒤 이름 순서 */
  names?: string[];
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
  '이 작업 종류는 SDStudio 화면이 그림체 카드 줄(이지 모드)로 보여 주는데, 그 화면에는 그림체 복제가 없어 이 도구로도 복제하지 않습니다. add로 새로 만든 뒤 preset_edit로 프롬프트 칸을 채우세요.';

export function selectOtherWorkflowReason(selected: string | undefined, target: string): string {
  return selected
    ? `지금 선택한 작업 종류는 「${selected}」입니다 — 다른 작업 종류(「${target}」)의 프리셋을 선택하면 작업 종류(작업모드)가 바뀌어 이 도구로는 하지 않습니다. 지금 선택한 작업 종류의 프리셋만 선택할 수 있습니다.`
    : '지금 선택한 작업 종류가 없어 선택하지 않았습니다 — SDStudio에서 사전 세팅 편집기를 한 번 열면 작업 종류가 정해집니다.';
}

export function noPresetListReason(title: string): string {
  return `「${title}」은 이 프로젝트에 프리셋 목록이 아직 없습니다 — SDStudio에서 그 작업 종류의 사전 세팅 편집기를 열면 처음 프리셋이 생깁니다. 그 뒤에 다시 읽고(preset_read) 편집하세요.`;
}

export function noPanelReason(title: string): string {
  return `「${title}」은 SDStudio 화면에 사전 세팅 목록 칸이 없는 작업 종류라 이 도구로 편집하지 않습니다.`;
}

export const PRESET_ORDER_PROBLEM = (title: string, detail: string) =>
  `order의 names는 「${title}」의 프리셋 이름 전부(앞 연산이 만들거나 바꾼 이름은 그 뒤 이름)를 한 번씩 넣은 새 순서여야 합니다 — ${detail}. preset_read의 presetNames를 편집해서 넣으세요.`;

type GlobalRef = { id: string; name: string };

function notFound(session: AgentSessionView, title: string, name: string, globals?: readonly GlobalRef[]): string {
  const base = `「${title}」에 「${name}」 프리셋이 (그 연산 직전의) 목록에 없습니다(프로젝트 ${session.name}).`;
  // 이미 읽혀 있는 글로벌 사전 세팅의 이름·id 와 맞으면 import_global 을 알린다(읽기를 부르지 않음)
  const g = globals?.find((x) => x.name === name || x.id === name);
  return g
    ? `${base} 글로벌 사전 세팅 「${g.name}」(id ${g.id})과 맞습니다 — 글로벌 사전 세팅은 import_global에 id를 넣어 먼저 프로젝트로 불러오세요.`
    : `${base} preset_read의 presetNames로 이름을 확인하세요.`;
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
  globals?: readonly GlobalRef[],
): Prepared<PresetArrangePlan> {
  // 작업 종류 고르기 = preset_read 과 같은 함수(생략 = 지금 고른 것, 모르는 종류·변형 종류 거부 문구도 같음)
  const resolved = resolvePresetTarget(session, deps, { workflow: input.workflow, name: undefined });
  if (!resolved.ok) return { ok: false, result: resolved.error };
  const type = resolved.target.type;
  const title = resolved.target.def.title;
  const current = presetListRevisionOf(session);
  // 끝에 더하기만 하는 호출(add·duplicate)은 목록을 읽지 않아도 된다 — 개요의 createRevision(같은 이름은 아래에서 거절)
  const addOnly = input.ops.every((o) => o.op === 'add' || o.op === 'duplicate');
  const bad = addOnlyRevisionProblem(input.listRevision, current, addOnly);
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
      if (!names().includes(op.name)) return fail(at, op, notFound(session, title, op.name, globals));
      const name = op.newName !== undefined ? op.newName.trim() : presetCopyName(op.name, list);
      const problem = presetNameProblem(name, kind, list);
      if (problem) {
        return fail(at, op, op.newName !== undefined ? problem : `자동으로 정한 새 이름 「${name}」: ${problem} new_name으로 이름을 정해 주세요.`);
      }
      list = list.concat([{ name }]);
      steps = steps.concat([{ kind: 'duplicate', from: op.name, name }]);
      createdNames = createdNames.concat([name]);
      views = views.concat([{ at, op: 'duplicate', name: op.name, new_name: name, index: list.length - 1, changed: true }]);
    } else if (op.op === 'rename') {
      const self = list.find((x) => x.name === op.name);
      if (!self) return fail(at, op, notFound(session, title, op.name, globals));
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
    } else if (op.op === 'order') {
      const now = names();
      const bad = orderListProblem(op.names, now);
      if (bad) return fail(at, op, PRESET_ORDER_PROBLEM(title, bad));
      const changed = op.names.some((x, i) => x !== now[i]);
      if (changed) {
        list = op.names.map((x) => list.find((p) => p.name === x) as { name: string });
        steps = steps.concat([{ kind: 'order', names: op.names.slice() }]);
      }
      views = views.concat([{ at, op: 'order', names: op.names.slice(), changed }]);
    } else {
      if (!selIsType) return fail(at, op, selectOtherWorkflowReason(sel?.workflowType, type));
      if (!names().includes(op.name)) return fail(at, op, notFound(session, title, op.name, globals));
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
      const name = v.name ?? '';
      switch (v.op) {
        case 'add':
          return { op: 'add', name };
        case 'duplicate':
          return { op: 'duplicate', name, newName: v.new_name ?? '' };
        case 'rename':
          return { op: 'rename', name, newName: v.new_name ?? '' };
        case 'order':
          return { op: 'order' };
        default:
          return { op: 'select', name };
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

export function selectedView(session: AgentSessionView): { workflow: string | null; presetName: string | null } {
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
  // 새 프리셋의 사전 세팅 번호(preset_read 의 revision 과 같은 값 — preset_edit 로 이어서 고칠 수 있게)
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
        ? { label: labelOf(deps, plan) }
        : { label: null, note: '바뀐 것이 없어 되돌리기 기록도 없습니다.' },
    ...(extra.savedNow ? { savedNow: true } : {}),
  };
  return sizedResult({ ...base, ops: plan.views }, () => ({ ...base, ops: plan.views.map(({ at, op, changed }) => ({ at, op, changed })) }));
}

function steps(ctx: ActionContext<AgentReadDeps>, input: PresetArrangeInput) {
  const session = requireWriteSession(ctx.deps);
  return {
    session,
    prepare: () => preparePresetArrange(session, ctx.deps, input, ctx.deps.writer?.stylePresetGlobalsNow?.()),
    preview: (plan: PresetArrangePlan) => previewPresetArrange(plan),
    apply: (plan: PresetArrangePlan) => applyPresetArrangePlan(ctx.deps, plan),
    report: (plan: PresetArrangePlan, _style: unknown, extra: { savedNow: boolean }) => reportPresetArrange(ctx.deps, plan, extra),
    hasChanges: (plan: PresetArrangePlan) => plan.changed,
    // 프로젝트 사전 세팅만(씬은 건드리지 않음) — preset_edit 와 같이 사람이 사전 세팅 칸에서 입력 중일 때만 거부
    targets: () => ({ scenes: [] as AgentSceneRef[], workflow: true }),
    activity: (plan: PresetArrangePlan) => ({
      tool: 'preset_manage' as const,
      label: labelOf(ctx.deps, plan),
      changedCount: changedCountOf(plan),
      targets: plan.views.filter((v) => v.changed).map((v) => v.new_name ?? v.name ?? plan.workflowTitle),
    }),
  };
}

// ── 3b. 글로벌 불러오기(import_global — 기다림이 끼는 길, 혼자만) ──
//
// 화면의 여러 개 「프로젝트로 복사」(GlobalPresetTab.handleBulkImportToSession)와 같은 길: 실행기 instantiateGlobalStylePresets(앱 쪽
// beginPresetListRecord + instantiateIntoSession + commit — 되돌리기 1항목). 뜻은 서비스 그대로(늘 새 사본 — 두 번 부르면 둘, 이름이 겹치면 뒤에
// 숫자, 지금 고른 사전 세팅의 캐릭터 프롬프트를 이어받음, 대표 이미지 복사 — 되돌려도 복사한 파일은 남음). 고른 사전 세팅은 바꾸지 않는다.
// 글로벌 목록은 executeAsyncWrite 앞에서 읽어 둔다(안 읽혔으면 load). 준비 단계는 ops 길과 같은 머리(작업 종류·목록 번호·빈 목록·칸 모양)와
// 받는 작업 종류·모르는 id 를 본다. 첫 복사는 확인이 끝난 동기 흐름에서 시작되고, 둘째부터는 시작 전에 같은 판정(지금 창의 프로젝트·미러·
// 바쁨·사전 세팅 칸 입력 중)을 다시 본다 — 문제면 그 항목부터 실패로 답한다(앞 항목은 이미 들어감 — 결과에 항목별로).

interface PresetImportItemPlan {
  id: string;
  globalName: string;
  /** 지금 목록에 넣으면 붙을 이름(Session.addPreset 과 같은 규칙 — 앞 항목을 넣은 뒤 기준). 미리보기용 */
  name: string;
}

interface PresetImportPlan {
  session: AgentSessionView;
  workflow: string;
  workflowTitle: string;
  listRevision: string;
  items: PresetImportItemPlan[];
}

type StyleGlobalsLoad = { ok: true; globals: AgentGlobalStylePresetList } | { ok: false; result: AgentToolResult };

export const PRESET_GLOBALS_UNREADABLE = '글로벌 사전 세팅 목록을 읽지 못해 불러오지 않았습니다(읽기 실패 — 사용자에게 알려 주세요).';

export function presetImportFrozenReason(title: string): string {
  return `「${title}」 작업 종류로는 글로벌 사전 세팅을 불러오지 않습니다 — workflow를 다른 작업 종류로 주세요.`;
}

export function presetImportUnsupportedReason(title: string): string {
  return `「${title}」은 글로벌 사전 세팅을 받지 않는 작업 종류라 불러오지 않습니다.`;
}

async function loadStyleGlobals(deps: AgentReadDeps): Promise<StyleGlobalsLoad> {
  const read = deps.writer?.stylePresetGlobals;
  if (!read || !deps.writer?.instantiateGlobalStylePresets) return { ok: false, result: refusal(NO_WRITER, []) };
  try {
    const r = await read();
    if (!r.loaded) return { ok: false, result: refusal(ALL_OR_NOTHING_HEAD, [{ item: 'import_global', reason: PRESET_GLOBALS_UNREADABLE }]) };
    return { ok: true, globals: r };
  } catch (e) {
    const d = e instanceof Error && e.message ? `(${e.message})` : '';
    return { ok: false, result: refusal(ALL_OR_NOTHING_HEAD, [{ item: 'import_global', reason: `${PRESET_GLOBALS_UNREADABLE}${d}` }]) };
  }
}

/** Session.addPreset 의 이름 규칙(겹치면 이름 뒤에 1·2… — 빈칸 없이)을 이름 목록 사본에 */
function addPresetNameOf(name: string, taken: readonly string[]): string {
  if (!taken.includes(name)) return name;
  let i = 1;
  while (taken.includes(name + i.toString())) i++;
  return name + i.toString();
}

export function preparePresetImport(
  session: AgentSessionView,
  deps: AgentReadDeps,
  input: PresetArrangeInput,
  globals: AgentGlobalStylePresetList,
): Prepared<PresetImportPlan> {
  if (!deps.writer?.instantiateGlobalStylePresets) return { ok: false, result: refusal(NO_WRITER, []) };
  const resolved = resolvePresetTarget(session, deps, { workflow: input.workflow, name: undefined });
  if (!resolved.ok) return { ok: false, result: resolved.error };
  const type = resolved.target.type;
  const title = resolved.target.def.title;
  const listItem = `「${title}」 사전 세팅 목록`;
  const current = presetListRevisionOf(session);
  // 글로벌에서 복사해 오기는 더하기만 한다 — 개요의 createRevision 도 받는다
  const bad = addOnlyRevisionProblem(input.listRevision, current, true);
  if (bad) return { ok: false, result: refusal(ALL_OR_NOTHING_HEAD, [{ item: listItem, reason: bad }]) };
  const live = session.presets?.get(type) ?? [];
  if (live.length === 0) return { ok: false, result: refusal(ALL_OR_NOTHING_HEAD, [{ item: listItem, reason: noPresetListReason(title) }]) };
  if (!presetPanelOf(resolved.target.def.editor)) {
    return { ok: false, result: refusal(ALL_OR_NOTHING_HEAD, [{ item: listItem, reason: noPanelReason(title) }]) };
  }
  let problems: WriteProblem[] = [];
  if (globals.frozenTypes.includes(type)) problems = problems.concat([{ item: 'workflow', reason: presetImportFrozenReason(title) }]);
  else if (!globals.targetTypes.includes(type)) problems = problems.concat([{ item: 'workflow', reason: presetImportUnsupportedReason(title) }]);
  const ids = input.globalIds ?? [];
  const unknown = ids.filter((id) => !globals.list.some((g) => g.id === id));
  if (unknown.length > 0) {
    problems = problems.concat([
      {
        item: 'import_global',
        reason: `모르는 글로벌 사전 세팅 id ${unknown.map((x) => `「${x}」`).join(', ')} — 아래 globalStylePresets의 id를 그대로 넣으세요`,
      },
    ]);
  }
  if (problems.length > 0) {
    return {
      ok: false,
      result: refusal(
        ALL_OR_NOTHING_HEAD,
        problems,
        unknown.length > 0 ? { unknownGlobalIds: unknown, globalStylePresets: globals.list.map((g) => ({ id: g.id, name: g.name })) } : {},
      ),
    };
  }
  let taken: string[] = live.map((p) => String(p?.name ?? ''));
  let items: PresetImportItemPlan[] = [];
  for (const id of ids) {
    const g = globals.list.find((x) => x.id === id)!;
    const name = addPresetNameOf(g.name, taken);
    taken = taken.concat([name]);
    items = items.concat([{ id, globalName: g.name, name }]);
  }
  return {
    ok: true,
    plan: { session, workflow: type, workflowTitle: title, listRevision: current, items },
    // 프리셋 이름·글로벌 내용은 이 도구가 쓰는 글이 아니다 — 작성 방식 검사 대상 없음
    edits: [],
    fingerprint: JSON.stringify([current, type, items]),
  };
}

function globalCopySteps(ctx: ActionContext<AgentReadDeps>, input: PresetArrangeInput, globals: AgentGlobalStylePresetList) {
  const session = requireWriteSession(ctx.deps);
  const deps = ctx.deps;
  const fromGlobalLabel = (names: readonly string[]) => deps.writer?.undoLabels.stylePresetFromGlobal?.(names) ?? '';
  const okNames = (o: AgentStylePresetImportOutcome) => o.items.flatMap((it) => (it.ok ? [it.name] : []));
  /** 둘째 복사부터 시작 전에 보는 같은 판정(동기) — 문제면 사유 */
  const recheck = (plan: PresetImportPlan) => (): string | null => {
    const w = deps.writer;
    if (!w) return NO_WRITER;
    if (deps.getSession() !== plan.session) return REVISION_OTHER_PROJECT;
    if (w.mirrorNow(plan.session)) return WRITE_REASON_MIRROR;
    if (w.resourceBusyNow(plan.session)) return WRITE_REASON_BUSY;
    return humanConflictReason(w.humanEditOwner(), [], { scenes: [], workflow: true });
  };
  const presetNamesNow = (plan: PresetImportPlan) => (plan.session.presets?.get(plan.workflow) ?? []).map((p) => String(p?.name ?? ''));
  const report = (plan: PresetImportPlan, outcome: AgentStylePresetImportOutcome | null, savedNow: boolean): AgentToolResult => {
    const imported = outcome ? outcome.items.flatMap((it) => (it.ok ? [{ id: it.id, name: it.name }] : [])) : [];
    const failed = outcome ? outcome.items.flatMap((it) => (it.ok ? [] : [{ id: it.id, reason: it.reason }])) : [];
    if (imported.length === 0) {
      return refusal(
        '글로벌 사전 세팅을 하나도 불러오지 못했습니다(사전 세팅 목록은 그대로입니다).',
        failed.map((f) => ({ item: `import_global 「${f.id}」`, reason: f.reason })),
        { project: plan.session.name, listRevision: presetListRevisionOf(plan.session) },
      );
    }
    const base = {
      ok: true,
      project: plan.session.name,
      workflow: plan.workflow,
      workflowTitle: plan.workflowTitle,
      imported,
      ...(failed.length > 0 ? { failed, note: '일부를 불러오지 못했습니다 — 앞의 항목은 이미 들어갔습니다(failed의 사유를 보고 다시 부르세요).' } : {}),
      selected: selectedView(plan.session),
      listRevision: presetListRevisionOf(plan.session),
      undo: { label: fromGlobalLabel(imported.map((x) => x.name)), note: '복사한 대표 이미지 파일은 되돌려도 남습니다.' },
      ...(savedNow ? { savedNow: true } : {}),
    };
    return sizedResult({ ...base, presetNames: presetNamesNow(plan) }, () => ({ ...base, failed: undefined, failedCount: failed.length }));
  };
  return {
    session,
    prepare: () => preparePresetImport(session, deps, input, globals),
    preview: (plan: PresetImportPlan) =>
      sizedPreview({
        ok: true,
        preview: true,
        note: `${PREVIEW_NOTE} name은 지금 목록 기준으로 붙을 이름입니다(겹치면 뒤에 숫자). 불러온 것은 선택하지 않습니다.`,
        project: plan.session.name,
        workflow: plan.workflow,
        workflowTitle: plan.workflowTitle,
        imported: plan.items.map((it) => ({ id: it.id, globalName: it.globalName, name: it.name })),
        selected: selectedView(plan.session),
        listRevision: plan.listRevision,
      }),
    // 늘 새 사본을 더한다 — 넣을 것이 있으면 바뀜
    hasChanges: (plan: PresetImportPlan) => plan.items.length > 0,
    // 사람이 사전 세팅 칸에서 입력 중이면 거부(ops 길과 같은 대상). 씬은 건드리지 않는다
    targets: () => ({ scenes: [] as AgentSceneRef[], workflow: true }),
    // 첫 await 전에 실행기 호출(그 안의 첫 복사)이 시작된다(executeAsyncWrite 규칙 1)
    applyAsync: (plan: PresetImportPlan) => {
      const run = deps.writer?.instantiateGlobalStylePresets;
      if (!run) return Promise.reject(new Error(NO_WRITER));
      return run(plan.session, plan.items.map((it) => it.id), plan.workflow, recheck(plan));
    },
    report: (plan: PresetImportPlan, _style: PromptStyleCheckResult, extra: { savedNow: boolean; outcome: AgentStylePresetImportOutcome | null }) =>
      report(plan, extra.outcome, extra.savedNow),
    reportFailure: (plan: PresetImportPlan, error: unknown) =>
      refusal(
        `글로벌 사전 세팅을 불러오지 못했습니다: ${error instanceof Error && error.message ? error.message : String(error)} ${PARTIAL_CHANGE_NOTE}`,
        [],
        { project: plan.session.name },
      ),
    mayHaveChangedOnFailure: () => true,
    activity: (_plan: PresetImportPlan, outcome: AgentStylePresetImportOutcome) => {
      const names = okNames(outcome);
      return { tool: 'preset_manage' as const, label: fromGlobalLabel(names), changedCount: names.length, targets: names };
    },
  };
}

async function runPresetArrange(input: PresetArrangeInput, ctx: ActionContext<AgentReadDeps>, previewOnly: boolean): Promise<AgentToolResult> {
  if (input.globalIds !== undefined) {
    const loaded = await loadStyleGlobals(ctx.deps);
    if (!loaded.ok) return loaded.result;
    return executeAsyncWrite(ctx, globalCopySteps(ctx, input, loaded.globals), previewOnly);
  }
  return executeWrite(ctx, steps(ctx, input), previewOnly);
}

// ── 4. 행동 정의 ──

const NAME_PROP = () => ({ type: 'string', minLength: 1, maxLength: PRESET_NAME_MAX_LENGTH });

export const PRESET_ARRANGE_DESCRIPTION =
  '사전 세팅(그림체 프리셋) 목록 편집(ops를 순서대로 적용). list_revision = preset_read의 listRevision.\nadd(name)\nduplicate(name, new_name?): 끝에, 선택은 그대로\nrename(name, new_name)\nselect(name): 생성 그림체가 바뀌니 사용자가 바랄 때만\norder(names): 사전 세팅 이름 전부를 새 순서로\nimport_global(ops 없이 혼자): 글로벌 사전 세팅을 이 프로젝트에 복사. project_list의 stylePresets id\n글 편집은 preset_edit, 삭제는 delete.';

export const PRESET_ARRANGE_DEF: ActionDef<PresetArrangeInput, AgentToolResult, AgentReadDeps> = {
  name: 'preset_manage',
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
      },
      list_revision: {
        type: 'string',
        minLength: 1,
        maxLength: REVISION_MAX_LENGTH,
        description: 'add·duplicate·import_global만 하는 호출은 project_overview의 createRevision도 됨.',
      },
      ops: {
        type: 'array',
        minItems: 1,
        maxItems: WRITE_EDITS_MAX,
        items: {
          type: 'object',
          properties: {
            op: {
              type: 'string',
              enum: [...PRESET_ARRANGE_OP_NAMES],
            },
            name: NAME_PROP(),
            new_name: NAME_PROP(),
            names: { type: 'array', minItems: 1, maxItems: PRESET_ORDER_MAX, items: NAME_PROP() },
          },
          required: ['op'],
          additionalProperties: false,
        },
      },
      import_global: {
        type: 'array',
        minItems: 1,
        maxItems: PRESET_IMPORT_MAX,
        items: { type: 'string', minLength: 1, maxLength: PRESET_GLOBAL_ID_MAX_LENGTH },
      },
    },
    required: ['list_revision'],
    additionalProperties: false,
  },
  parse: parsePresetArrange,
  humanConfirm: false,
  recovery: 'undo',
  // 씬을 건드리지 않는다(머리 주석) — 대상 씬 없음
  targetScenes: (): readonly AgentSceneRef[] => [],
  available: writerAvailable,
  describe: (input) =>
    input.globalIds ? `글로벌 사전 세팅 불러오기 ${input.globalIds.length}개` : `사전 세팅 목록 구성 편집 ${input.ops.length}개 연산`,
  run: (input, ctx) => runPresetArrange(input, ctx, false),
  preview: (input, ctx) => runPresetArrange(input, ctx, true),
};
