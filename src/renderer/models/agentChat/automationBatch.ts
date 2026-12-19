import type { AutomationDeps } from './automation';
import type { ToolDef } from './formats/types';
import { toolError, type AgentToolResult } from '../agent/agentEndpoint';
import { okResult } from '../agent/agentReadShared';
import { readArgs } from '../agent/agentActions';
import { parseSceneEdit } from '../agent/agentSceneEdit';
import { BATCH_SCENES_MAX, WRITE_EDITS_MAX } from '../agent/agentWriteShared';
import { IMAGE_VIEW_SCENES_MAX } from '../agent/agentImageView';
import { parseQueueEdit, prepareQueueAdd } from '../agent/agentQueueEdit';
import { SAMPLE_COUNT_MAX } from '../sampleCount';
import { AGENT_GENERATION_LIMIT_MAX } from '../../../shared/agentSettings';

type Args = Record<string, unknown>;
type Context = AutomationDeps & { wait(args: Args): Promise<AgentToolResult> };
const MAX_ITEMS = 1000;

export function automationTools(tools: ToolDef[]): ToolDef[] {
  const result = tools.map(tool => {
    const key = tool.name === 'scene_prompt_edit' ? 'edits' : tool.name === 'image_view' ? 'scenes' : '';
    if (!key) return tool;
    const props = tool.parameters.properties as Record<string, Args>;
    return { ...tool, parameters: { ...tool.parameters, properties: {
      ...props, [key]: { ...props[key], maxItems: MAX_ITEMS },
    } }, description: tool.description + (key === 'edits'
      ? ' 자동화는 여러 씬을 묶음별로 저장. 실패 전 묶음은 유지됨.'
      : ' 자동화에서 여러 씬의 sheet는 automation_next로 다음 쪽 검수.') };
  });
  result.push({
    name: 'automation_next', description: '직전 image_view 시트의 다음 쪽을 확인. 새 image_view 요청은 이전 위치를 지웁니다.',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
  });
  const queue = tools.find(t => t.name === 'queue_edit');
  if (queue && tools.some(t => t.name === 'queue_run')) {
    const { scenes, type, preset } = queue.parameters.properties as Record<string, Args>;
    result.push({
      name: 'automation_generate',
      description: '사용자가 생성을 요청했을 때만 사용. 지정한 씬마다 count회 예약·전체 큐 시작·완료 대기. 조합·부스트로 장수가 늘 수 있음. 이미 예약한 작업에는 사용 금지.',
      parameters: { type: 'object', properties: {
        scenes: { ...scenes, maxItems: MAX_ITEMS }, type, preset,
        count: { type: 'integer', minimum: 1, maximum: AGENT_GENERATION_LIMIT_MAX },
      }, required: ['scenes', 'count'], additionalProperties: false },
    });
  }
  return result;
}

function chunks<T>(items: T[], size: number) {
  const groups: T[][] = [];
  for (let i = 0; i < items.length; i += size) groups.push(items.slice(i, i + size));
  return groups;
}

async function generate(args: Args, ctx: Context) {
  const { scenes, count, ...base } = readArgs(args, ['scenes', 'count', 'type', 'preset']);
  if (!Array.isArray(scenes) || !scenes.length || scenes.length > MAX_ITEMS || typeof count !== 'number' ||
      !Number.isInteger(count) || count < 1 || count > AGENT_GENERATION_LIMIT_MAX) return toolError('씬 목록과 씬당 생성 횟수를 확인하세요.');
  const unique = [...new Set(scenes)];
  const groups = chunks(unique, BATCH_SCENES_MAX);
  const project = ctx.project();
  // 첫 예약 전에 뒤 묶음까지 검사한다. 실제 삽입 시에는 queue_edit이 최신 상태와 부스트를 다시 확인한다.
  const deps = ctx.queueDeps?.();
  const session = deps?.getSession();
  if (!deps?.queueOps || !session || project !== session) return toolError('예약할 프로젝트를 확인하지 못했습니다.');
  const estimator = await deps.queueOps.begin({ boost: false });
  for (const group of groups) {
    if (ctx.signal.aborted || ctx.project() !== project) return toolError('예약 검사를 중단했습니다.');
    const input = parseQueueEdit({ ...base, op: 'add', scenes: group, count: Math.min(count, SAMPLE_COUNT_MAX) });
    if (input.op !== 'add') return toolError('생성 예약을 확인하세요.');
    const prepared = prepareQueueAdd(deps, deps.queueOps, estimator, session, input);
    if (!prepared.ok) return prepared.result;
    const skipped = prepared.plan.skipped;
    if (skipped.length) return toolError('예약할 수 없는 씬이 있어 이번 요청은 한 장도 넣지 않았습니다.\n' +
      skipped.map(s => `${s.name}: ${s.reason}`).join('\n'));
  }
  let completed = 0;
  let images = 0;
  let unattempted = unique.length * count;
  let last: Args | undefined;
  const stop = (r: AgentToolResult): AgentToolResult => ({
    ...r, isError: true, content: [{ type: 'text', text: `완료한 묶음 ${completed}개, ${images}장. 남은 작업은 다시 예약하지 말고 보고하세요.` }, ...r.content],
  });
  for (const group of groups) {
    for (let left = count; left > 0; left -= SAMPLE_COUNT_MAX) {
      if (ctx.project() !== project) return stop(toolError('프로젝트가 바뀌었습니다.'));
      ctx.progress(`생성 예약 중 · ${images}장 완료`);
      const add = await ctx.run('queue_edit', { ...base, op: 'add', scenes: group, count: Math.min(left, SAMPLE_COUNT_MAX) }, ctx.signal);
      const data = add.structuredContent;
      unattempted -= group.length * Math.min(left, SAMPLE_COUNT_MAX);
      const jobId = (data?.job as { id?: string })?.id;
      if (add.isError || !jobId || !data?.ok || data.skipped || data.held) {
        if (!Array.isArray(data?.queued) || !data.queued.length) return stop(add);
        const queued = data.queued.reduce((n, row) => n + row.images, 0);
        const failed = group.length - data.queued.length;
        const note = `이번 묶음에서 ${data.queued.length}개 씬 ${queued}장 예약, ${failed}개 씬 미예약. 이후 미시도 ${unattempted}회(조합·부스트 적용 전). 이미 넣은 예약은 취소되지 않으므로 생성 큐를 확인하세요.`;
        return stop({ ...add, content: [{ type: 'text', text: note }, ...add.content] });
      }
      if (ctx.project() !== project) return stop(toolError(`프로젝트가 바뀌었습니다. 예약 번호 ${jobId}`));
      if (!(data.queue as { running?: boolean })?.running) {
        const start = await ctx.run('queue_run', { op: 'start' }, ctx.signal);
        if (start.isError || !start.structuredContent?.started) return stop({
          ...start, content: [{ type: 'text', text: `이미 예약됨: ${jobId}` }, ...start.content],
        });
      }
      const result = await ctx.wait({ jobId });
      const job = result.structuredContent?.job as { status: string; progress?: { done: number } } | undefined;
      if (result.isError || job?.status !== 'done') return stop(result);
      last = result.structuredContent;
      images += job.progress?.done ?? 0;
      completed++;
    }
  }
  return okResult({ ...last, completed, images, sceneCount: unique.length, note: '생성 완료. job은 마지막 묶음이며 전체 검수는 image_view를 사용하세요.' }).result;
}

// 같은 씬은 개정 번호가 한 번만 바뀌도록 한 묶음에 둔다. 모든 입력 형식은 첫 쓰기 전에 검사한다.
async function edit(edits: unknown[], ctx: Context) {
  const groups = new Map<string, unknown[]>();
  for (const item of edits) {
    if (!item || typeof item !== 'object') return toolError('씬 편집 항목을 확인하세요.');
    const { type = 'scene', name } = item as Args;
    const key = JSON.stringify([type, name]);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(item);
  }
  const parts: unknown[][] = [[]];
  for (const group of groups.values()) {
    if (group.length > WRITE_EDITS_MAX) return toolError(`한 씬의 편집은 한 번에 ${WRITE_EDITS_MAX}곳까지입니다.`);
    if (parts[parts.length - 1].length + group.length > WRITE_EDITS_MAX) parts.push([]);
    parts[parts.length - 1].push(...group);
  }
  for (const part of parts) parseSceneEdit({ edits: part });
  const project = ctx.project();
  let done = 0;
  for (const part of parts) {
    ctx.progress(`프롬프트 편집 중 · ${done} / ${edits.length}`);
    const result = project === ctx.project() ? await ctx.run('scene_prompt_edit', { edits: part }, ctx.signal) : toolError('프로젝트가 바뀌었습니다.');
    if (result.isError || result.structuredContent?.ok !== true) {
      return { ...result, isError: true, content: [...result.content, { type: 'text' as const, text: `앞서 처리한 ${done}곳은 유지됩니다. 다시 읽고 확인하세요.` }] };
    }
    done += part.length;
  }
  return okResult({ ok: true, processed: done, scenes: groups.size }).result;
}

// 시트의 시간·용량 제한을 유지한다. 한 번에 한 쪽만 모델에 보내고 다음 위치는 이번 턴에만 둔다.
export function runBatchTool() {
  let review: { project: unknown; args: Args; groups: string[][] } | undefined;
  return async (name: string, args: Args, ctx: Context): Promise<AgentToolResult> => {
    if (name === 'automation_generate') return generate(args, ctx);
    if (name === 'scene_prompt_edit' && Array.isArray(args.edits) && args.edits.length > WRITE_EDITS_MAX && args.edits.length <= MAX_ITEMS) {
      readArgs(args, ['edits']);
      return edit(args.edits, ctx);
    }
    if (name === 'image_view') {
      review = undefined;
      if ((!args.mode || args.mode === 'sheet') && Array.isArray(args.scenes) && args.scenes.length &&
          args.scenes.length <= MAX_ITEMS && !args.names) {
        review = { project: ctx.project(), args, groups: chunks([...new Set(args.scenes)], IMAGE_VIEW_SCENES_MAX) };
      }
    } else if (name !== 'automation_next') return ctx.run(name, args, ctx.signal);
    if (!review) return name === 'image_view' ? ctx.run(name, args, ctx.signal) : toolError('이어서 볼 시트가 없습니다.');
    const { project, groups, args: current } = review;
    review = undefined;
    if (project !== ctx.project()) return toolError('프로젝트가 바뀌었습니다.');
    const r = await ctx.run('image_view', { ...current, scenes: groups[0] }, ctx.signal);
    const data = r.structuredContent;
    if (r.isError || !data) return r;
    const offset = data.nextOffset;
    if (typeof offset === 'number' && offset > Number(current.offset ?? 0)) {
      review = { project, groups, args: { ...current, offset } };
    } else if (offset == null && groups.length > 1) {
      review = { project, groups: groups.slice(1), args: { ...current, offset: 0 } };
    }
    if (!review) return r;
    return { ...r, content: [...r.content, { type: 'text', text: '다음 시트가 있습니다. automation_next를 호출하세요.' }] };
  };
}
