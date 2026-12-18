import { ActionInputError, createActionRegistry } from '../agent/agentActions';
import type { ActionContext } from '../agent/agentActions';
import type { AgentReadDeps } from '../agent/agentReadTools';
import { toolError } from '../agent/agentEndpoint';
import {
  runStyleCheck, sizedPreview, styleReport, refusal, STYLE_REFUSED_HEAD, WRITE_TEXT_MAX_LENGTH,
} from '../agent/agentWriteShared';
import { FIELD_JOB, fieldChanges, fieldTool, STALE } from './fieldJob';
import type { FieldTarget } from './fieldJob';

// 이 편집 창의 호출에만 등록한다. 기존 권한·승인 관문은 거치되 저장본과 프로젝트 되돌리기에는 쓰지 않는다.
export function draftRegistry(target: FieldTarget) {
  async function edit(values: Record<string, string>, ctx: ActionContext<AgentReadDeps>, preview: boolean) {
    const writer = ctx.deps.writer;
    const session = ctx.deps.getSession();
    if (!writer || !session || session !== target.session || !target.draft) return toolError(STALE);
    const changes = fieldChanges(target, values);
    const style = await runStyleCheck(changes.map(c => ({ ...c, field: c.label })), ctx);
    if (!style.ok) return refusal(STYLE_REFUSED_HEAD, [], { styleCheck: styleReport(style) });
    if (ctx.signal?.aborted || ctx.deps.getSession() !== session || !target.current()) return toolError(STALE);
    if (writer.characterPresetBlockNow?.().cycling) return toolError('순환 생성을 종료한 뒤 맡겨 주세요.');
    if (writer.mirrorNow(session) || writer.resourceBusyNow(session)) return toolError('지금은 프로젝트를 편집할 수 없습니다.');
    const report = { ok: true, preview, changedCount: changes.length, styleCheck: styleReport(style, preview ? 'preview' : 'done') };
    if (preview) return sizedPreview({ ...report, changes });
    if (changes.length) target.draft.apply(values);
    return { content: [{ type: 'text' as const, text: JSON.stringify(report) }], structuredContent: report };
  }

  return createActionRegistry<AgentReadDeps>([{
    name: 'draft_prompt_edit', title: '캐릭터 프리셋 초안 편집', description: '현재 초안의 문구만 수정합니다.',
    kind: 'edit', recovery: 'undo', humanConfirm: false,
    inputSchema: fieldTool(target).parameters,
    parse(raw) {
      const values = raw as Record<string, string>;
      if (!values || FIELD_JOB.checkWrite('edit_prompt', values, target)) throw new ActionInputError(STALE);
      if (Object.values(values).some(v => v.length > WRITE_TEXT_MAX_LENGTH)) {
        throw new ActionInputError('프롬프트가 너무 깁니다.');
      }
      return values;
    },
    available: () => target.current() ? true : STALE,
    describe: () => target.name + ' · 저장 전 초안만 수정',
    preview: (values, ctx) => edit(values, ctx, true),
    run: (values, ctx) => edit(values, ctx, false),
  }]);
}
