// 기능 안의 「AI에게 맡기기」 — 공용 실행기(의존성 주입, 앱 연결은 delegateApp.ts).
//
// · 보이는 대화와 따로 도는 짧은 턴 하나(runChatTurn 을 그대로 쓴다). 대화 목록에 남기지 않는다.
// · 모델에게는 그 일의 도구 몇 개만 보이고, 실행도 그 도구만 한다(아래 runTool 감싸기 — 도구 목록을 줄이는 것만으로는
//   실행기가 다른 등록 도구를 막지 않는다). 쓰기 도구는 일의 정의(checkWrite)가 대상만 가리키는지 먼저 본다.
//   막은 호출은 관문(handleAgentToolCall)에 닿지 않는다.
// · 권한 모드·작성 방식은 안쪽 실행기(createInAppToolRunner)가 호출마다 설정에서 읽는다(대화와 같다).
// · 고친 일은 전역 알림(onAgentApplied)에서 이 일의 도구가 도는 동안의 것만 모은다(대화 세션과 같은 방식).
// · 보이는 대화와 동시에 도구를 돌리지 않는다: 대화가 돌면 시작하지 않고, 도중에 대화가 시작되면 멈춘다.
//   열린 프로젝트가 바뀌어도 멈춘다.
// · run 은 던지지 않는다.

import { normalizeAgentSettings } from '../../../shared/agentSettings';
import type { AgentSettings } from '../../../shared/agentSettings';
import type { AgentChatProfile, AgentChatRequest, AgentChatResponse, AgentChatState } from '../../../shared/agentChat';
import { redactAgentChatMessage } from '../../../shared/agentChat';
import type { AgentToolResult } from '../agent/agentEndpoint';
import { estimateAgentChatCost, formatAgentChatCost, resolveAgentChatPrice } from '../agentChat/cost';
import { userTextMessage } from '../agentChat/providers';
import type { ToolDef, TurnUsage } from '../agentChat/providers';
import { runChatTurn } from '../agentChat/turnLoop';
import type { ChatTurnResult } from '../agentChat/turnLoop';
import { runTurnUndo, uniqueTurnUndoRefs } from '../agentChat/turnUndo';
import type { TurnUndoDeps, TurnUndoRef } from '../agentChat/turnUndo';
import type { DelegateChangeItem, DelegateJobDef } from './jobDef';
import { FIELD_JOB, fieldChanges, fieldTool, STALE } from './fieldJob';
import type { FieldTarget } from './fieldJob';
import { SCENE_JOB } from './sceneJob';
import type { DelegateAvailability, DelegateChange, DelegateResult, DelegateTarget } from './types';

/** 맡긴 일 하나의 모델 호출 상한(대화는 20) */
export const DELEGATE_MAX_MODEL_CALLS = 8;

export const DELEGATE_TEXT = {
  unsupported: '이 환경에서는 AI에게 맡기기를 쓸 수 없습니다.',
  noProfile: '쓸 API 프로필이 없습니다. 환경설정 「에이전트」 탭의 API에서 먼저 등록해 주세요.',
  chatRunning: '대화가 답하는 중입니다. 답이 끝난 뒤에 맡겨 주세요.',
  jobRunning: '맡긴 일이 아직 진행 중입니다. 끝난 뒤에 다시 맡겨 주세요.',
  noProject: '열린 프로젝트가 없습니다.',
  emptyInstruction: '지시를 적어 주세요.',
  unknownKind: '이 대상은 아직 맡길 수 없습니다.',
  readFailed: (reason: string) => `씬을 읽지 못했습니다. ${reason}`,
  requestFailed: (reason: string) => `요청이 실패했습니다. ${reason}`,
  limit: '요청 횟수 상한에 닿아 멈췄습니다.',
  cutOff: '모델의 답이 중간에 끊겨 멈췄습니다.',
  refused: (reason: string) => `고치지 못했습니다. ${reason}`,
  toolNotAllowed: (name: string) => `이 일에서 쓸 수 없는 도구(${name})를 부르려 해서 막았습니다.`,
  projectChanged: '맡긴 뒤 열린 프로젝트가 바뀌어 멈췄습니다.',
  chatStarted: '대화가 시작되어 맡긴 일을 멈췄습니다.',
  cancelled: '취소했습니다.',
  stoppedAfterApply: '멈추기 전에 이미 고친 것이 있습니다. 아래에서 확인해 주세요.',
  applied: '고쳤습니다.',
  preview: '권한 모드가 「계획」이라 바뀔 내용만 보여 드립니다. 아무것도 바꾸지 않았습니다.',
  noChange: '바꾼 것이 없습니다.',
  failed: '맡긴 일을 마치지 못했습니다.',
  usage: (calls: number, cost: string) => `요청 ${calls}번` + (cost ? ` · ${cost}` : ''),
  costAbout: (cost: string, partial: boolean) => `약 ${cost}${partial ? ' 이상' : ''}`,
  noUndo: '되돌릴 편집이 없습니다.',
  undone: (count: number) => `편집 ${count}건을 되돌렸습니다.`,
  undoOtherProject: '고친 프로젝트가 지금 열려 있지 않아 되돌릴 수 없습니다. 그 프로젝트를 연 뒤 다시 눌러 주세요.',
  undoBuried: '그 뒤에 다른 편집이 있어 여기서는 되돌릴 수 없습니다. 앱의 되돌리기로 차례대로 되돌려 주세요.',
  undoGone: '되돌리기 기록이 남아 있지 않습니다.',
  undoPartial: (count: number) => `편집 ${count}건까지 되돌리고 멈췄습니다.`,
} as const;

/** 대상의 종류 → 일의 정의 */
const JOBS: Readonly<Record<DelegateTarget['kind'], DelegateJobDef<any>>> = {
  scene: SCENE_JOB,
  fields: FIELD_JOB,
};

export interface DelegateAppliedEvent {
  scope: 'project' | 'workspace';
  session?: object;
  undoEntryId?: number;
}

export interface DelegateRunnerDeps {
  /** 앱 안 대화 상태(프로필, 지시문). null = 이 실행에 기능 없음 */
  chatState: () => Promise<AgentChatState | null>;
  /** 에이전트 설정(작성 방식을 안내문에 적는 데만 — 권한 판정은 안쪽 실행기가 호출마다 따로 읽는다) */
  readSettings: () => Promise<AgentSettings | null>;
  transport: (req: AgentChatRequest, onChunk?: (text: string) => void) => Promise<AgentChatResponse>;
  cancelTransport?: (requestId: string) => void | Promise<void>;
  /** 안쪽 실행기(대화와 같은 관문 — createInAppToolRunner) */
  runTool: (name: string, args: Record<string, unknown>, signal: AbortSignal, field?: FieldTarget) => Promise<AgentToolResult>;
  /** 지금 플랫폼의 전체 도구 정의(여기서 그 일의 도구만 고른다) */
  toolDefs: () => ToolDef[];
  /** 보이는 대화가 턴을 돌고 있는가 */
  chatRunning: () => boolean;
  /** 열린 프로젝트(같은 객체인지로 견준다). 없으면 undefined */
  curSession: () => object | undefined;
  subscribeApplied: (listener: (event: DelegateAppliedEvent) => void) => () => void;
  undo: TurnUndoDeps;
  keepAwake?: { acquire: () => void; release: () => void };
  /** 테스트용 주입 */
  runTurn?: typeof runChatTurn;
}

export interface DelegateRunner {
  availability(): Promise<DelegateAvailability>;
  run(target: DelegateTarget, instruction: string, signal?: AbortSignal): Promise<DelegateResult>;
  undo(result: DelegateResult): Promise<{ ok: boolean; message: string }>;
  /** 지금 맡긴 일이 도는 중인가 */
  readonly busy: boolean;
}

function activeProfileOf(state: AgentChatState | null): AgentChatProfile | null {
  if (!state || !state.activeId) return null;
  return state.profiles.find((p) => p.id === state.activeId) ?? null;
}

function errorResult(text: string): AgentToolResult {
  return { content: [{ type: 'text', text }], isError: true };
}

/** 도구 결과의 글(사람에게 보일 까닭으로 — 길면 자른다) */
function resultText(result: AgentToolResult, max = 400): string {
  const text = (Array.isArray(result.content) ? result.content : [])
    .map((c) => (c && c.type === 'text' ? c.text : ''))
    .filter(Boolean)
    .join('\n')
    .trim();
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

function emptyResult(status: DelegateResult['status'], message: string): DelegateResult {
  return { status, message, changes: [], notes: [], usageText: '', canUndo: false };
}

/** 같은 자리를 여러 번 고쳤으면 첫 전 글과 마지막 후 글로 합친다. 돌고 돌아 같아진 자리는 뺀다. */
function mergeChanges(items: readonly DelegateChangeItem[]): DelegateChange[] {
  const out: DelegateChangeItem[] = [];
  for (const item of items) {
    const prev = item.mergeKey ? out.find((x) => x.mergeKey === item.mergeKey) : undefined;
    if (prev) prev.after = item.after;
    else out.push({ ...item });
  }
  return out
    .filter((x) => !(x.mergeKey && x.before === x.after))
    .map(({ label, before, after }) => ({ label, before, after }));
}

/** 작성 방식 검사 결과(styleCheck)에서 사람에게 보일 알림 — 모은 뒤 중복을 뺀다 */
class StyleNotes {
  private unknown = new Set<string>();
  private aliases = new Set<string>();
  private sdWeight = new Set<string>();
  private brackets = new Set<string>();

  add(styleCheck: unknown): void {
    const s = styleCheck as any;
    if (!s || typeof s !== 'object') return;
    for (const f of Array.isArray(s.unknown) ? s.unknown : []) if (typeof f?.text === 'string') this.unknown.add(f.text);
    for (const f of Array.isArray(s.aliases) ? s.aliases : []) {
      if (typeof f?.text === 'string' && typeof f?.canonical === 'string') this.aliases.add(`${f.text} → ${f.canonical}`);
    }
    for (const f of Array.isArray(s.syntaxNotes) ? s.syntaxNotes : []) {
      if (typeof f?.text !== 'string') continue;
      if (f.kind === 'sd-weight') this.sdWeight.add(f.text);
      else this.brackets.add(f.text);
    }
  }

  list(): string[] {
    const join = (set: Set<string>) => Array.from(set).join(', ');
    const out: string[] = [];
    if (this.unknown.size) out.push(`태그 사전에 없는 말: ${join(this.unknown)}`);
    if (this.aliases.size) out.push(`별칭(대표 태그): ${join(this.aliases)}`);
    if (this.sdWeight.size) out.push(`NovelAI에서 가중치로 읽히지 않는 표기: ${join(this.sdWeight)}`);
    if (this.brackets.size) out.push(`괄호 짝이 맞지 않는 곳: ${join(this.brackets)}`);
    return out;
  }
}

export function createDelegateRunner(deps: DelegateRunnerDeps): DelegateRunner {
  let busy = false;
  const draftUndo = new WeakMap<DelegateResult, () => boolean>();
  const refsByResult = new WeakMap<DelegateResult, TurnUndoRef[]>();

  /** 맡긴 일 하나가 도는 중인지는 빼고 본다(run 은 먼저 busy 를 세운 뒤 이것을 부른다) */
  async function baseAvailability(): Promise<{ ok: true; state: AgentChatState; profile: AgentChatProfile } | { ok: false; reason: string }> {
    let state: AgentChatState | null = null;
    try {
      state = await deps.chatState();
    } catch {
      state = null;
    }
    if (!state) return { ok: false, reason: DELEGATE_TEXT.unsupported };
    const profile = activeProfileOf(state);
    if (!profile) return { ok: false, reason: DELEGATE_TEXT.noProfile };
    if (deps.chatRunning()) return { ok: false, reason: DELEGATE_TEXT.chatRunning };
    if (!deps.curSession()) return { ok: false, reason: DELEGATE_TEXT.noProject };
    return { ok: true, state, profile };
  }

  async function availability(): Promise<DelegateAvailability> {
    if (busy) return { ok: false, reason: DELEGATE_TEXT.jobRunning };
    const a = await baseAvailability();
    return a.ok ? { ok: true } : { ok: false, reason: a.reason };
  }

  async function runJob(
    target: DelegateTarget,
    instruction: string,
    state: AgentChatState,
    profile: AgentChatProfile,
    outer?: AbortSignal,
  ): Promise<DelegateResult> {
    const job = JOBS[target.kind];
    if (!job) return emptyResult('failed', DELEGATE_TEXT.unknownKind);
    const startSession = deps.curSession();
    const field = target.kind === 'fields' ? target : undefined;
    if (field && (field.session !== startSession || !field.current())) return emptyResult('failed', STALE);
    const abort = new AbortController();
    let stopReason: 'project' | 'chat' | null = null;
    const stoppedStatus = (): [DelegateResult['status'], string] => {
      if (stopReason === 'project') return ['failed', DELEGATE_TEXT.projectChanged];
      if (stopReason === 'chat') return ['failed', DELEGATE_TEXT.chatStarted];
      return ['cancelled', DELEGATE_TEXT.cancelled];
    };
    const onOuterAbort = () => abort.abort();
    if (outer) {
      if (outer.aborted) return emptyResult('cancelled', DELEGATE_TEXT.cancelled);
      outer.addEventListener('abort', onOuterAbort, { once: true });
    }

    const refs: TurnUndoRef[] = [];
    const items: DelegateChangeItem[] = [];
    const notes = new StyleNotes();
    let applied = 0;
    let previews = 0;
    let refusals: string[] = [];
    let toolDepth = 0;

    const unsubscribe = deps.subscribeApplied((e) => {
      // 이 일의 도구가 도는 동안의 일만(같은 때 MCP 로 들어온 다른 편집을 섞지 않게 — 대화 세션과 같은 방식)
      if (toolDepth <= 0) return;
      if (typeof e.undoEntryId === 'number' && (e.scope === 'workspace' || e.session)) {
        refs.push({ scope: e.scope, ...(e.scope === 'project' ? { session: e.session } : {}), entryId: e.undoEntryId });
      }
    });
    let held = false;
    try {
      deps.keepAwake?.acquire();
      held = !!deps.keepAwake;
    } catch {
      held = false;
    }

    /** 실행 직전 검사 — 멈춰야 하면 모델에게 돌려줄 글 */
    const stopCheck = (): string | null => {
      if (deps.curSession() !== startSession) {
        stopReason = 'project';
        abort.abort();
        return 'Stopped by SDStudio: the open project changed.';
      }
      if (deps.chatRunning()) {
        stopReason = 'chat';
        abort.abort();
        return 'Stopped by SDStudio: the chat started a turn.';
      }
      return null;
    };

    const execute = async (name: string, args: Record<string, unknown>, signal: AbortSignal): Promise<AgentToolResult> => {
      toolDepth += 1;
      try {
        if (field && job.writeTools.includes(name)) {
          const request = field.request(args as Record<string, string>);
          return await deps.runTool(request.name, request.args, signal, field);
        }
        return await deps.runTool(name, args, signal);
      } finally {
        toolDepth -= 1;
      }
    };

    const runTool = async (name: string, args: Record<string, unknown>, signal: AbortSignal): Promise<AgentToolResult> => {
      const stop = stopCheck();
      if (stop) return errorResult(stop);
      const isWrite = job.writeTools.includes(name);
      if (!isWrite && !job.readTools.includes(name)) {
        refusals = refusals.concat([DELEGATE_TEXT.toolNotAllowed(name)]);
        return errorResult(
          `Refused by SDStudio: the tool ${JSON.stringify(name)} is not available in this job. Available: ${job.readTools.concat(job.writeTools).join(', ')}.`,
        );
      }
      if (isWrite) {
        if (field && (applied || previews || toolDepth)) return errorResult('Only one edit is allowed.');
        const refusal = job.checkWrite(name, args, target);
        if (refusal) {
          refusals = refusals.concat([refusal.human]);
          return errorResult(refusal.model);
        }
      }
      const result = await execute(name, args, signal);
      if (!isWrite) return result;
      if (result.isError) {
        refusals = refusals.concat([resultText(result) || DELEGATE_TEXT.failed]);
        return result;
      }
      const sc = (result.structuredContent ?? {}) as Record<string, unknown>;
      notes.add(sc.styleCheck);
      const changes = (done: boolean) => field ? fieldChanges(field, args as Record<string, string>) : job.changesOf(name, result, done);
      if (sc.preview === true) {
        previews += 1;
        items.push(...changes(false));
      } else if (Number(sc.changedCount) > 0) {
        applied += 1;
        items.push(...changes(true));
      }
      return result;
    };

    let calls = 0;
    let costTotal = 0;
    let costUnknown = false;
    const price = resolveAgentChatPrice(profile.model, profile.options?.price);
    const addUsage = (u: TurnUsage) => {
      calls += 1;
      if (u.reportedCost !== undefined) costTotal += u.reportedCost;
      else if (price) costTotal += estimateAgentChatCost(u, price).total;
      else if (u.totalTokens > 0) costUnknown = true;
    };

    const finish = (status: DelegateResult['status'], message: string): DelegateResult => {
      const unique = uniqueTurnUndoRefs(refs);
      const cost = costTotal > 0 ? DELEGATE_TEXT.costAbout(formatAgentChatCost(costTotal), costUnknown) : '';
      const result: DelegateResult = {
        status,
        message,
        changes: mergeChanges(items),
        notes: notes.list(),
        usageText: calls > 0 ? DELEGATE_TEXT.usage(calls, cost) : '',
        canUndo: field?.draft ? applied > 0 : unique.length > 0,
      };
      if (field?.draft && applied) draftUndo.set(result, field.draft.undo);
      else if (unique.length) refsByResult.set(result, unique);
      return result;
    };

    // 멈춤(취소, 프로젝트 바뀜, 대화 시작) — 그 전에 이미 고친 것이 있으면 숨기지 않고 고친 결과로 답한다(되돌리기를 쓸 수 있게)
    const finishStopped = (): DelegateResult => {
      const [status, message] = stoppedStatus();
      if (applied <= 0) return finish(status, message);
      return finish('applied', status === 'cancelled' ? DELEGATE_TEXT.stoppedAfterApply : `${message} ${DELEGATE_TEXT.stoppedAfterApply}`);
    };

    try {
      // 처음에 실을 내용 — 같은 실행기로 읽는다(개정 번호 기억이 채워지고, 글은 도구가 돌려주는 그대로)
      const context: { heading: string; text: string }[] = [];
      for (const call of job.contextCalls(target)) {
        const stop = stopCheck();
        if (stop) break;
        let res: AgentToolResult;
        try {
          res = await execute(call.name, call.args, abort.signal);
        } catch (e: any) {
          res = errorResult(redactAgentChatMessage(e?.message || String(e)));
        }
        if (res.isError) {
          if (call.required) return finish('failed', DELEGATE_TEXT.readFailed(resultText(res)));
          continue;
        }
        context.push({ heading: call.heading, text: resultText(res, Number.MAX_SAFE_INTEGER) });
      }
      if (abort.signal.aborted) return finishStopped();

      let settings: AgentSettings | null = null;
      try {
        settings = await deps.readSettings();
      } catch {
        settings = null;
      }
      const system = job.system({
        promptStyle: normalizeAgentSettings(settings).promptStyle,
        extra: typeof state.instructions?.extra === 'string' ? state.instructions.extra : '',
      });
      const messages: unknown[] = [userTextMessage(profile.provider, job.firstMessage(target, instruction, context))];
      const allowed = job.readTools.concat(job.writeTools);
      const tools = deps.toolDefs().filter((t) => allowed.includes(t.name));
      if (field) tools.push(fieldTool(field));

      let usageSeen = false;
      const turn: ChatTurnResult = await (deps.runTurn ?? runChatTurn)({
        provider: profile.provider,
        profileId: profile.id,
        model: profile.model,
        system,
        messages,
        tools,
        tuning: profile.options,
        stream: !!profile.options?.stream,
        transport: deps.transport,
        cancelTransport: deps.cancelTransport,
        runTool,
        signal: abort.signal,
        maxModelCalls: DELEGATE_MAX_MODEL_CALLS,
        onEvent: (e) => {
          if (e.type === 'usage') {
            usageSeen = true;
            addUsage(e.usage);
          }
        },
      });
      if (!usageSeen && turn.usage.totalTokens > 0) addUsage(turn.usage);

      if (turn.status === 'aborted' || abort.signal.aborted) return finishStopped();
      const said = turn.text.trim();
      const tail =
        turn.status === 'error'
          ? DELEGATE_TEXT.requestFailed(turn.error || '')
          : turn.status === 'limit'
            ? DELEGATE_TEXT.limit
            : turn.status === 'stopped'
              ? DELEGATE_TEXT.cutOff
              : '';
      if (applied > 0) return finish('applied', [said || DELEGATE_TEXT.applied, tail].filter(Boolean).join('\n'));
      if (previews > 0) return finish('preview', [said || DELEGATE_TEXT.preview, tail].filter(Boolean).join('\n'));
      if (tail) return finish('failed', tail);
      if (refusals.length) return finish('failed', DELEGATE_TEXT.refused(refusals[refusals.length - 1]));
      return finish('no-change', said || DELEGATE_TEXT.noChange);
    } finally {
      unsubscribe();
      if (outer) outer.removeEventListener('abort', onOuterAbort);
      if (held) {
        try {
          deps.keepAwake?.release();
        } catch {
          /* 놓기 실패는 결과와 무관 */
        }
      }
    }
  }

  async function run(target: DelegateTarget, instruction: string, signal?: AbortSignal): Promise<DelegateResult> {
    const text = typeof instruction === 'string' ? instruction.trim() : '';
    if (!text) return emptyResult('failed', DELEGATE_TEXT.emptyInstruction);
    if (busy) return emptyResult('failed', DELEGATE_TEXT.jobRunning);
    busy = true;
    try {
      const a = await baseAvailability();
      if (!a.ok) return emptyResult('failed', a.reason);
      return await runJob(target, text, a.state, a.profile, signal);
    } catch (e: any) {
      return emptyResult('failed', DELEGATE_TEXT.requestFailed(redactAgentChatMessage(e?.message || String(e))));
    } finally {
      busy = false;
    }
  }

  async function undo(result: DelegateResult): Promise<{ ok: boolean; message: string }> {
    const restore = draftUndo.get(result);
    if (restore) {
      draftUndo.delete(result);
      return restore() ? { ok: true, message: '초안을 되돌렸습니다.' } : { ok: false, message: STALE };
    }
    const refs = refsByResult.get(result);
    if (!refs || !refs.length) return { ok: false, message: DELEGATE_TEXT.noUndo };
    try {
      const { undone, plan } = await runTurnUndo(deps.undo, refs);
      if (plan.state === 'done') return { ok: true, message: DELEGATE_TEXT.undone(plan.undone) };
      const reason =
        plan.reason === 'other-project'
          ? DELEGATE_TEXT.undoOtherProject
          : plan.reason === 'buried'
            ? DELEGATE_TEXT.undoBuried
            : DELEGATE_TEXT.undoGone;
      return { ok: false, message: undone > 0 ? `${DELEGATE_TEXT.undoPartial(undone)} ${reason}` : reason };
    } catch (e: any) {
      return { ok: false, message: redactAgentChatMessage(e?.message || String(e)) };
    }
  }

  return {
    availability,
    run,
    undo,
    get busy() {
      return busy;
    },
  };
}
