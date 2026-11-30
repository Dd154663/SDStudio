// AI 에이전트 A2 파트 4 — batch_insert(여러 씬에 일괄 삽입). 순수 TypeScript — 앱은 deps(실행기)로만 고친다.
//
// · 규칙은 batchInsert.ts 그대로(실행기가 그 함수들을 넘긴다): 대상 종류 insertTargetKind, 바뀔 수 countBatchInsert,
//   문구 batchInsertSummary, 적용 applyBatchInsertRecorded. 계산 규칙을 여기서 다시 쓰지 않는다.
// · 「새 열」은 기존 일괄 삽입 기능이 하는 일이라 그대로 둔다(조각을 새로 만드는 유일한 길).
// · 되돌리기: applyBatchInsertRecorded 의 묶음(1항목)을 실행기가 바깥 묶음 하나로 감싸 이름표를 「에이전트: 일괄 삽입 …」으로.

import { ActionInputError, readArgs } from './agentActions';
import type { ActionContext, ActionDef, AgentSceneRef } from './agentActions';
import type { AgentToolResult } from './agentEndpoint';
import { revisionOfScene } from './agentRevision';
import { SCENE_NAME_MAX_LENGTH } from './agentToolDefs';
import {
  ALL_OR_NOTHING_HEAD,
  BATCH_SCENES_MAX,
  BATCH_TEXT_MAX_LENGTH,
  executeWrite,
  findScene,
  itemArray,
  itemInt,
  itemSceneType,
  itemString,
  PREVIEW_NOTE,
  readItemArgs,
  refusal,
  requireWriteSession,
  REVISION_MAX_LENGTH,
  revisionProblem,
  sceneKeyOf,
  sceneKindWord,
  sizedPreview,
  sizedResult,
  SLOT_INDEX_MAX,
  styleReport,
  UNDO_HINT,
  WRITE_TOOL_COMMON_NOTE,
  writerAvailable,
} from './agentWriteShared';
import type { AgentBatchInsertCounts, AgentBatchInsertOptions, Prepared, WriteProblem } from './agentWriteShared';
import type { PromptStyleCheckResult } from './promptStyleCheck';
import type { AgentReadDeps, AgentSceneView, AgentSessionView } from './agentReadTools';

export interface BatchInsertInput {
  scenes: { type: 'scene' | 'inpaint'; name: string; revision: string }[];
  text: string;
  position: 'prepend' | 'append';
  slot: 'all' | 'column' | 'new-column';
  column?: number;
}

// ── 1. 입력 검증 ──

export function parseBatchInsert(args: unknown): BatchInsertInput {
  const obj = readArgs(args, ['scenes', 'text', 'position', 'slot', 'column']);
  const list = itemArray(obj, 'scenes', BATCH_SCENES_MAX);
  const seen: Record<string, number> = Object.create(null);
  const scenes = list.map((raw, at) => {
    const where = `scenes[${at}]`;
    const o = readItemArgs(raw, where, ['type', 'name', 'revision']);
    const type = itemSceneType(o, where);
    const name = itemString(o, 'name', where, SCENE_NAME_MAX_LENGTH, { required: true, nonEmpty: true }) as string;
    const revision = itemString(o, 'revision', where, REVISION_MAX_LENGTH, { required: true, nonEmpty: true }) as string;
    const key = sceneKeyOf(type, name);
    if (key in seen) throw new ActionInputError(`${where}: scenes[${seen[key]}] 와 같은 씬입니다.`);
    seen[key] = at;
    return { type, name, revision };
  });
  const text = itemString(obj, 'text', '입력', BATCH_TEXT_MAX_LENGTH, { required: true }) as string;
  if (!text.trim()) throw new ActionInputError('text(넣을 말)가 비었습니다.');
  const position = obj.position === undefined ? 'append' : obj.position;
  if (position !== 'prepend' && position !== 'append') {
    throw new ActionInputError("position 은 'prepend'(앞) 또는 'append'(뒤)여야 합니다.");
  }
  const slot = obj.slot === undefined ? 'all' : obj.slot;
  if (slot !== 'all' && slot !== 'column' && slot !== 'new-column') {
    throw new ActionInputError("slot 은 'all'·'column'·'new-column' 중 하나여야 합니다.");
  }
  const column = itemInt(obj, 'column', '입력', SLOT_INDEX_MAX, slot === 'column');
  if (slot !== 'column' && column !== undefined) throw new ActionInputError("column 은 slot 'column' 일 때만 씁니다.");
  return { scenes, text, position, slot, column };
}

function optionsOf(input: BatchInsertInput): AgentBatchInsertOptions {
  return {
    text: input.text,
    position: input.position,
    slotTarget: input.slot === 'column' ? (input.column as number) : input.slot,
  };
}

const totalOf = (c: AgentBatchInsertCounts) => c.slots + c.newColumns + c.singlePrompt;

// ── 2. 대상 찾기·바뀔 내용 계산 ──

interface BatchPlan {
  session: AgentSessionView;
  scenes: AgentSceneView[];
  opts: AgentBatchInsertOptions;
  counts: AgentBatchInsertCounts;
}

export function prepareBatchInsert(
  session: AgentSessionView,
  deps: AgentReadDeps,
  input: BatchInsertInput,
): Prepared<BatchPlan> {
  const writer = deps.writer;
  if (!writer) return { ok: false, result: refusal('쓰기 실행기가 없습니다.', []) };
  let problems: WriteProblem[] = [];
  let scenes: AgentSceneView[] = [];
  let revisions: string[] = [];
  for (const it of input.scenes) {
    const label = `「${it.name}」(${sceneKindWord(it.type)} 씬)`;
    const scene = findScene(session, it.type, it.name);
    if (!scene) {
      problems = problems.concat([{ item: label, reason: `이 프로젝트(${session.name})에 없습니다. scene_list 로 이름을 확인하세요.` }]);
      continue;
    }
    const current = revisionOfScene(session, scene);
    const bad = revisionProblem(it.revision, current);
    if (bad) {
      problems = problems.concat([{ item: label, reason: bad }]);
      continue;
    }
    if (!writer.insertTargetKind(scene)) {
      problems = problems.concat([{ item: label, reason: '프롬프트 칸이 없는 변형 씬(이미지 수정 등)이라 일괄 삽입 대상이 아닙니다.' }]);
      continue;
    }
    scenes = scenes.concat([scene]);
    revisions = revisions.concat([current]);
  }
  if (problems.length > 0) return { ok: false, result: refusal(ALL_OR_NOTHING_HEAD, problems) };
  const opts = optionsOf(input);
  const counts = writer.countBatchInsert(scenes, opts);
  if (totalOf(counts) === 0) {
    return {
      ok: false,
      result: refusal('넣을 곳이 하나도 없어 아무것도 바꾸지 않았습니다.', [
        {
          item: '대상',
          reason:
            input.slot === 'column'
              ? `열 ${input.column} 이 있는 씬이 없습니다(scene_detail 의 slots 로 열 수를 확인하세요).`
              : '고른 씬에 조각이 없습니다 — slot \'new-column\' 으로 새 열을 만들 수 있습니다.',
        },
      ]),
    };
  }
  return {
    ok: true,
    plan: { session, scenes, opts, counts },
    edits: [{ field: '넣을 말', before: '', after: input.text.trim() }],
    fingerprint: JSON.stringify([revisions, counts]),
  };
}

// ── 3. 실행·결과 ──

function sceneRefs(session: AgentSessionView, scenes: readonly AgentSceneView[]) {
  return scenes.map((s) => ({ type: s.type, name: s.name, revision: revisionOfScene(session, s) }));
}

function insertView(input: BatchInsertInput) {
  return {
    text: input.text.trim(),
    position: input.position,
    slot: input.slot,
    ...(input.column !== undefined ? { column: input.column } : {}),
  };
}

function steps(ctx: ActionContext<AgentReadDeps>, input: BatchInsertInput) {
  const session = requireWriteSession(ctx.deps);
  const deps = ctx.deps;
  let applied: AgentBatchInsertCounts | undefined;
  return {
    session,
    prepare: () => prepareBatchInsert(session, deps, input),
    preview: (plan: BatchPlan, style: PromptStyleCheckResult): AgentToolResult =>
      sizedPreview({
        ok: true,
        preview: true,
        note: PREVIEW_NOTE,
        project: session.name,
        insert: insertView(input),
        counts: plan.counts,
        summary: deps.writer ? deps.writer.batchInsertSummary(plan.counts, plan.opts.slotTarget, plan.opts.position, 'preview') : '',
        scenes: sceneRefs(session, plan.scenes),
        styleCheck: styleReport(style, 'preview'),
      }),
    apply: (plan: BatchPlan) => {
      const writer = deps.writer;
      if (!writer) return;
      applied = writer.batchInsert(session, plan.scenes, plan.opts, writer.undoLabels.batchInsert(plan.scenes.length));
    },
    report: (plan: BatchPlan, style: PromptStyleCheckResult, extra: { savedNow: boolean }): AgentToolResult => {
      const counts = applied ?? plan.counts;
      const writer = deps.writer;
      const base = {
        ok: true,
        project: session.name,
        insert: insertView(input),
        counts,
        summary: writer ? writer.batchInsertSummary(counts, plan.opts.slotTarget, plan.opts.position, 'done') : '',
        undo: writer ? { label: writer.undoLabels.batchInsert(plan.scenes.length), note: UNDO_HINT } : { label: null },
        scenes: sceneRefs(session, plan.scenes),
        styleCheck: styleReport(style),
        ...(extra.savedNow ? { savedNow: true } : {}),
      };
      return sizedResult(base, () => ({ ...base, scenes: plan.scenes.length }));
    },
    hasChanges: (plan: BatchPlan) => totalOf(plan.counts) > 0,
    targets: (plan: BatchPlan) => ({
      scenes: plan.scenes.map((s) => ({ type: s.type, name: s.name })),
      workflow: false,
    }),
    activity: (plan: BatchPlan) => ({
      tool: 'batch_insert' as const,
      label: deps.writer ? deps.writer.undoLabels.batchInsert(plan.scenes.length) : '',
      changedCount: totalOf(applied ?? plan.counts),
      targets: plan.scenes.map((s) => s.name),
    }),
  };
}

// ── 4. 행동 정의 ──

export const BATCH_INSERT_DEF: ActionDef<BatchInsertInput, AgentToolResult, AgentReadDeps> = {
  name: 'batch_insert',
  title: '일괄 삽입',
  description:
    "여러 씬의 프롬프트에 같은 말을 한 번에 넣습니다(SDStudio 의 「일괄 삽입」 창과 같은 규칙 — 프롬프트 글자만 바뀝니다). 먼저 scene_list 나 scene_detail 로 읽어 씬마다 revision 을 받고 그대로 넣으세요. slot = 'all'(모든 조합 조각의 앞이나 뒤) / 'column'(column 번 열의 조각만) / 'new-column'(그 말을 담은 새 열을 맨 뒤에 추가). 단일 프롬프트 변형 씬은 프롬프트 앞이나 뒤에 넣습니다. 이미 있는 글과는 쉼표로 잇습니다. 씬 하나라도 맞지 않으면 아무것도 바꾸지 않고 사유를 답합니다(전부 아니면 전무). 한 호출 = SDStudio 되돌리기 한 번. " +
    WRITE_TOOL_COMMON_NOTE,
  kind: 'edit',
  inputSchema: {
    type: 'object',
    properties: {
      scenes: {
        type: 'array',
        minItems: 1,
        maxItems: BATCH_SCENES_MAX,
        description: `넣을 씬(최대 ${BATCH_SCENES_MAX}개).`,
        items: {
          type: 'object',
          properties: {
            type: {
              type: 'string',
              enum: ['scene', 'inpaint'],
              description: "'scene' = 이미지생성 씬, 'inpaint' = 이미지변형(I2I·인페인트·미러) 씬. 기본 'scene'.",
            },
            name: { type: 'string', minLength: 1, maxLength: SCENE_NAME_MAX_LENGTH, description: '씬 이름(scene_list 의 name 그대로).' },
            revision: { type: 'string', minLength: 1, maxLength: REVISION_MAX_LENGTH, description: '그 씬을 읽을 때 받은 revision.' },
          },
          required: ['name', 'revision'],
          additionalProperties: false,
        },
      },
      text: { type: 'string', minLength: 1, maxLength: BATCH_TEXT_MAX_LENGTH, description: '넣을 말(예: "smile, outdoors").' },
      position: { type: 'string', enum: ['prepend', 'append'], description: "'prepend' = 앞, 'append' = 뒤(기본)." },
      slot: {
        type: 'string',
        enum: ['all', 'column', 'new-column'],
        description: "'all' = 모든 조각(기본), 'column' = column 번 열의 조각만, 'new-column' = 새 열 추가.",
      },
      column: { type: 'integer', minimum: 0, maximum: SLOT_INDEX_MAX, description: "slot 'column' 일 때 열 번호(0부터)." },
    },
    required: ['scenes', 'text'],
    additionalProperties: false,
  },
  parse: parseBatchInsert,
  humanConfirm: false,
  recovery: 'undo',
  targetScenes: (input): readonly AgentSceneRef[] => input.scenes.map((s) => ({ type: s.type, name: s.name })),
  available: writerAvailable,
  describe: (input) => `씬 ${input.scenes.length}개에 「${input.text.trim()}」 일괄 삽입`,
  run: (input, ctx) => executeWrite(ctx, steps(ctx, input), false),
  preview: (input, ctx) => executeWrite(ctx, steps(ctx, input), true),
};
