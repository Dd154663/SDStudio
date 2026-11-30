// AI 에이전트 A2 파트 4 — preset_edit(프로젝트 사전 세팅의 프롬프트 칸 편집). 순수 TypeScript — 앱은 deps(실행기)로만 고친다.
//
// · 대상 고르기·개정 번호·고칠 수 있는 칸은 preset_detail 과 같은 함수(agentPromptTools.ts 의 resolvePresetTarget·
//   presetRevisionOfTarget·promptFieldsOf) — 칸 판정을 따로 두지 않는다. 변형 작업 종류는 거기서 거부되고 scene_edit 로 안내.
// · 되돌리기: 실행기 editWorkflow(= presetUndo.editWorkflowFields) 한 번 = 프로젝트 스택 1항목. 'session' 대상(추가 프롬프트)은
//   화면의 setExtraPromptRecorded 와 같은 상태 짝(fieldsAdapter, holder = session, keys ['extraPrompt'])·같은 스택이다.
//   글로벌 라이브러리(그림체·캐릭터 프리셋)는 범위 밖 — 손대지 않는다.

import { ActionInputError, readArgs } from './agentActions';
import type { ActionContext, ActionDef } from './agentActions';
import type { AgentToolResult } from './agentEndpoint';
import { promptFieldsOf, presetRevisionOfTarget, resolvePresetTarget } from './agentPromptTools';
import type { PresetTarget } from './agentPromptTools';
import { PRESET_NAME_MAX_LENGTH, WORKFLOW_TYPE_MAX_LENGTH } from './agentToolDefs';
import {
  ALL_OR_NOTHING_HEAD,
  CHARACTER_INDEX_MAX,
  executeWrite,
  itemArray,
  itemInt,
  itemString,
  PREVIEW_NOTE,
  readItemArgs,
  refusal,
  requireWriteSession,
  REVISION_MAX_LENGTH,
  revisionProblem,
  sizedPreview,
  sizedResult,
  styleReport,
  textOf,
  UNDO_HINT,
  withCharacterPart,
  WRITE_EDITS_MAX,
  WRITE_TEXT_MAX_LENGTH,
  WRITE_TOOL_COMMON_NOTE,
  writerAvailable,
} from './agentWriteShared';
import type { AgentWorkflowTarget, Prepared, WriteProblem } from './agentWriteShared';
import type { PromptFieldEdit, PromptStyleCheckResult } from './promptStyleCheck';
import type { AgentReadDeps, AgentSessionView } from './agentReadTools';

type Source = 'preset' | 'shared' | 'session';
const SOURCES: readonly Source[] = ['preset', 'shared', 'session'];
const FIELD_NAME_MAX_LENGTH = 100;

export interface PresetEditItem {
  at: number;
  source: Source;
  field: string;
  index?: number;
  part?: 'prompt' | 'uc';
  text: string;
}

export interface PresetEditInput {
  workflow: string | undefined;
  name: string | undefined;
  revision: string;
  edits: PresetEditItem[];
}

// ── 1. 입력 검증 ──

export function parsePresetEdit(args: unknown): PresetEditInput {
  const obj = readArgs(args, ['workflow', 'name', 'revision', 'edits']);
  const top = '입력';
  const workflow = itemString(obj, 'workflow', top, WORKFLOW_TYPE_MAX_LENGTH, { nonEmpty: true });
  const name = itemString(obj, 'name', top, PRESET_NAME_MAX_LENGTH, { nonEmpty: true });
  const revision = itemString(obj, 'revision', top, REVISION_MAX_LENGTH, { required: true, nonEmpty: true }) as string;
  const list = itemArray(obj, 'edits', WRITE_EDITS_MAX);
  const spots: Record<string, number> = Object.create(null);
  const edits = list.map((raw, at): PresetEditItem => {
    const where = `edits[${at}]`;
    const o = readItemArgs(raw, where, ['source', 'field', 'index', 'part', 'text']);
    const source = o.source;
    if (typeof source !== 'string' || !(SOURCES as readonly string[]).includes(source)) {
      throw new ActionInputError(`${where}: source 는 'preset'·'shared'·'session' 중 하나여야 합니다(preset_detail 의 prompts[].source).`);
    }
    const field = itemString(o, 'field', where, FIELD_NAME_MAX_LENGTH, { required: true, nonEmpty: true }) as string;
    const index = itemInt(o, 'index', where, CHARACTER_INDEX_MAX, false);
    const part = o.part;
    if (part !== undefined && part !== 'prompt' && part !== 'uc') {
      throw new ActionInputError(`${where}: part 는 'prompt' 또는 'uc' 여야 합니다.`);
    }
    if (part !== undefined && index === undefined) throw new ActionInputError(`${where}: part 는 index 와 함께 씁니다.`);
    const text = itemString(o, 'text', where, WRITE_TEXT_MAX_LENGTH, { required: true }) as string;
    const spot = [source, field, index, index === undefined ? '' : part ?? 'prompt'].join('|');
    if (spot in spots) {
      throw new ActionInputError(`${where}: edits[${spots[spot]}] 와 같은 칸을 고칩니다 — 한 항목으로 합치세요.`);
    }
    spots[spot] = at;
    return { at, source: source as Source, field, index, part: part as PresetEditItem['part'], text };
  });
  return { workflow, name, revision, edits };
}

// ── 2. 대상 찾기·바뀔 내용 계산 ──

interface PresetChange {
  item: PresetEditItem;
  label: string;
  before: string;
  after: string;
  apply(): void;
}

interface PresetPlan {
  session: AgentSessionView;
  target: PresetTarget;
  changes: PresetChange[];
}

function holderOf(session: AgentSessionView, t: PresetTarget, source: Source): any {
  if (source === 'session') return session;
  return source === 'preset' ? t.preset : t.shared;
}

function fieldNameOf(item: PresetEditItem, label: string): string {
  const head = `${item.source}:${label}`;
  return item.index === undefined ? head : `${head} 캐릭터 ${item.index}${item.part === 'uc' ? ' 네거티브' : ''}`;
}

export function preparePresetEdit(
  session: AgentSessionView,
  deps: AgentReadDeps,
  input: PresetEditInput,
): Prepared<PresetPlan> {
  const resolved = resolvePresetTarget(session, deps, { workflow: input.workflow, name: input.name });
  if (!resolved.ok) return { ok: false, result: resolved.error };
  const t = resolved.target;
  const current = presetRevisionOfTarget(session, t);
  const bad = revisionProblem(input.revision, current);
  if (bad) return { ok: false, result: refusal(ALL_OR_NOTHING_HEAD, [{ item: `사전 세팅 「${t.presetName ?? t.def.title}」`, reason: bad }]) };
  const { prompts } = promptFieldsOf(t.def, t.presetPlain, t.sharedPlain, session.extraPrompt);
  let problems: WriteProblem[] = [];
  let changes: PresetChange[] = [];
  for (const it of input.edits) {
    const where = `edits[${it.at}] ${it.source}.${it.field}`;
    const entry = prompts.find((p) => p.source === it.source && p.field === it.field) as
      | { label?: string; kind?: string }
      | undefined;
    if (!entry) {
      const names = prompts.map((p) => `${String(p.source)}.${String(p.field)}`).join(', ') || '없음';
      problems = problems.concat([
        { item: where, reason: `이 사전 세팅에서 고칠 수 있는 프롬프트 칸이 아닙니다(고칠 수 있는 칸: ${names} — preset_detail 의 prompts).` },
      ]);
      continue;
    }
    const holder = holderOf(session, t, it.source);
    const label = String(entry.label ?? it.field);
    if (entry.kind === 'characters') {
      if (it.index === undefined) {
        problems = problems.concat([{ item: where, reason: '캐릭터 프롬프트 칸은 index(캐릭터 번호, 0부터)가 필요합니다.' }]);
        continue;
      }
      const list: any[] = Array.isArray(holder?.[it.field]) ? holder[it.field] : [];
      const index = it.index;
      if (index >= list.length) {
        problems = problems.concat([{ item: where, reason: `캐릭터 ${index} 가 없습니다(캐릭터 프롬프트 ${list.length}개, 0부터).` }]);
        continue;
      }
      const part = it.part ?? 'prompt';
      changes = changes.concat([
        {
          item: it,
          label,
          before: textOf(list[index]?.[part]),
          after: it.text,
          apply: () => {
            holder[it.field] = withCharacterPart(holder[it.field] ?? [], index, part, it.text);
          },
        },
      ]);
      continue;
    }
    if (it.index !== undefined) {
      problems = problems.concat([{ item: where, reason: '글 한 칸이라 index·part 를 쓰지 않습니다.' }]);
      continue;
    }
    changes = changes.concat([
      {
        item: it,
        label,
        before: textOf(holder?.[it.field]),
        after: it.text,
        apply: () => {
          holder[it.field] = it.text;
        },
      },
    ]);
  }
  if (problems.length > 0) return { ok: false, result: refusal(ALL_OR_NOTHING_HEAD, problems) };
  const edits: PromptFieldEdit[] = changes.map((c) => ({ field: fieldNameOf(c.item, c.label), before: c.before, after: c.after }));
  return {
    ok: true,
    plan: { session, target: t, changes },
    edits,
    fingerprint: JSON.stringify([current, changes.map((c) => [c.item.at, c.before, c.after])]),
  };
}

// ── 3. 실행·결과 ──

const changed = (c: PresetChange) => c.before !== c.after;

function ownerOf(plan: PresetPlan): string {
  const live = plan.changes.filter(changed);
  if (live.some((c) => c.item.source === 'preset')) return plan.target.presetName ?? plan.target.def.title;
  if (live.some((c) => c.item.source === 'shared')) return '공용 설정';
  return '추가 프롬프트';
}

function applyPresetPlan(deps: AgentReadDeps, plan: PresetPlan): void {
  const writer = deps.writer;
  if (!writer) return;
  const live = plan.changes.filter(changed);
  const targets = live
    .map((c): AgentWorkflowTarget => [c.item.source, c.item.field])
    .filter((x, i, all) => all.findIndex((y) => y[0] === x[0] && y[1] === x[1]) === i);
  writer.editWorkflow(
    plan.session,
    { preset: plan.target.preset, shared: plan.target.shared },
    targets,
    writer.undoLabels.presetEdit(ownerOf(plan)),
    () => live.forEach((c) => c.apply()),
  );
}

function changeView(c: PresetChange, withText: boolean) {
  return {
    edit: c.item.at,
    source: c.item.source,
    field: c.item.field,
    label: c.label,
    ...(c.item.index !== undefined ? { index: c.item.index, part: c.item.part ?? 'prompt' } : {}),
    changed: changed(c),
    ...(withText ? { before: c.before, after: c.after } : {}),
  };
}

function targetView(plan: PresetPlan, revision: string) {
  return {
    workflow: plan.target.type,
    workflowTitle: plan.target.def.title,
    presetName: plan.target.presetPlain ? plan.target.presetName ?? null : null,
    revision,
  };
}

function previewPresetEdit(plan: PresetPlan, style: PromptStyleCheckResult): AgentToolResult {
  return sizedPreview({
    ok: true,
    preview: true,
    note: PREVIEW_NOTE,
    project: plan.session.name,
    preset: targetView(plan, presetRevisionOfTarget(plan.session, plan.target)),
    changes: plan.changes.map((c) => changeView(c, true)),
    styleCheck: styleReport(style, 'preview'),
  });
}

function reportPresetEdit(
  deps: AgentReadDeps,
  input: PresetEditInput,
  plan: PresetPlan,
  style: PromptStyleCheckResult,
  extra: { savedNow: boolean },
): AgentToolResult {
  // 고친 뒤 값으로 다시 골라 새 번호(preset_detail 의 revision 과 같은 값)
  const again = resolvePresetTarget(plan.session, deps, { workflow: input.workflow, name: input.name });
  const revision = presetRevisionOfTarget(plan.session, again.ok ? again.target : plan.target);
  const live = plan.changes.filter(changed);
  const base = {
    ok: true,
    project: plan.session.name,
    preset: targetView(plan, revision),
    changedCount: live.length,
    unchangedCount: plan.changes.length - live.length,
    undo:
      live.length > 0 && deps.writer
        ? { label: deps.writer.undoLabels.presetEdit(ownerOf(plan)), note: UNDO_HINT }
        : { label: null, note: '바뀐 값이 없어 되돌리기 기록도 없습니다.' },
    styleCheck: styleReport(style),
    ...(extra.savedNow ? { savedNow: true } : {}),
  };
  return sizedResult(
    { ...base, changes: plan.changes.map((c) => changeView(c, true)) },
    () => ({ ...base, changes: plan.changes.map((c) => changeView(c, false)) }),
  );
}

function steps(ctx: ActionContext<AgentReadDeps>, input: PresetEditInput) {
  const session = requireWriteSession(ctx.deps);
  return {
    session,
    prepare: () => preparePresetEdit(session, ctx.deps, input),
    preview: previewPresetEdit,
    apply: (plan: PresetPlan) => applyPresetPlan(ctx.deps, plan),
    report: (plan: PresetPlan, style: PromptStyleCheckResult, extra: { savedNow: boolean }) =>
      reportPresetEdit(ctx.deps, input, plan, style, extra),
    hasChanges: (plan: PresetPlan) => plan.changes.some(changed),
    // 프로젝트 사전 세팅만(씬은 건드리지 않음) — 칸이 늘 떠 있어 「열려 있음」은 보지 않고 입력 중일 때만 거부
    targets: () => ({ scenes: [], workflow: true }),
    activity: (plan: PresetPlan) => ({
      tool: 'preset_edit' as const,
      label: ctx.deps.writer ? ctx.deps.writer.undoLabels.presetEdit(ownerOf(plan)) : '',
      changedCount: plan.changes.filter(changed).length,
      targets: [ownerOf(plan)],
    }),
  };
}

// ── 4. 행동 정의 ──

export const PRESET_EDIT_DEF: ActionDef<PresetEditInput, AgentToolResult, AgentReadDeps> = {
  name: 'preset_edit',
  title: '사전 세팅 프롬프트 편집',
  description:
    '열린 프로젝트의 사전 세팅(그림체 프리셋·공용 값·추가 프롬프트)의 프롬프트 칸 글자만 고칩니다. 먼저 preset_detail 로 읽어 revision 과 고칠 칸을 확인하고, 받은 revision 을 그대로 넣으세요. 고칠 수 있는 칸은 preset_detail 의 prompts 와 같습니다(source·field 를 그대로, 캐릭터 프롬프트 목록은 index 와 part). workflow·name 을 생략하면 지금 고른 것. text 는 덧붙일 말이 아니라 그 칸의 새 글 전체입니다. 항목 하나라도 맞지 않으면 아무것도 바꾸지 않고 사유를 답합니다(전부 아니면 전무). 샘플링·스텝·시드 같은 프롬프트가 아닌 값과 글로벌 라이브러리는 고치지 않습니다. 변형 씬의 사전 세팅은 scene_edit 로 고칩니다. 한 호출 = SDStudio 되돌리기 한 번. ' +
    WRITE_TOOL_COMMON_NOTE,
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
      name: {
        type: 'string',
        minLength: 1,
        maxLength: PRESET_NAME_MAX_LENGTH,
        description: '프리셋 이름(preset_detail 의 presetName). 생략 = 지금 고른 것.',
      },
      revision: { type: 'string', minLength: 1, maxLength: REVISION_MAX_LENGTH, description: 'preset_detail 이 준 revision.' },
      edits: {
        type: 'array',
        minItems: 1,
        maxItems: WRITE_EDITS_MAX,
        description: `고칠 칸 목록(최대 ${WRITE_EDITS_MAX}개).`,
        items: {
          type: 'object',
          properties: {
            source: { type: 'string', enum: [...SOURCES], description: 'preset_detail 의 prompts[].source.' },
            field: { type: 'string', minLength: 1, maxLength: FIELD_NAME_MAX_LENGTH, description: 'preset_detail 의 prompts[].field.' },
            index: {
              type: 'integer',
              minimum: 0,
              maximum: CHARACTER_INDEX_MAX,
              description: '캐릭터 프롬프트 목록 칸이면 캐릭터 번호(prompts[].characters[].index).',
            },
            part: { type: 'string', enum: ['prompt', 'uc'], description: "캐릭터의 'prompt'(기본) 또는 'uc'(네거티브)." },
            text: { type: 'string', maxLength: WRITE_TEXT_MAX_LENGTH, description: '새 글 전체(빈 글 = 비우기).' },
          },
          required: ['source', 'field', 'text'],
          additionalProperties: false,
        },
      },
    },
    required: ['revision', 'edits'],
    additionalProperties: false,
  },
  parse: parsePresetEdit,
  humanConfirm: false,
  recovery: 'undo',
  available: writerAvailable,
  describe: (input) => `사전 세팅 프롬프트 ${input.edits.length}칸 편집`,
  run: (input, ctx) => executeWrite(ctx, steps(ctx, input), false),
  preview: (input, ctx) => executeWrite(ctx, steps(ctx, input), true),
};
