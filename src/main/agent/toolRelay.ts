// AI 에이전트 A0 — 도구 호출 전달(main → 대상 창의 렌더러 → main). 호출 id 로 짝을 맞추고 시간 초과를 건다.
//
// 대상 창 규칙(pickAgentTarget): 도구 다리를 등록한 창(bridgeReady)만 후보 — 초점 창 → 마지막으로 초점이 있던 창 →
// 후보 중 첫 창. 파괴된 창은 뺀다. SDStudio 의 BrowserWindow 는 모두 createWindow(주 창·보조 창)에서만 만들어지고
// 편집기·내장 브라우저 같은 보조 BrowserWindow 는 없다(main.ts 확인, 2026-11-27). 다리 등록 조건 자체가 그 밖의 창을 거른다.
//
// 취소(A3 파트 5): main 이 호출을 포기하면(자기 시간 초과 · signal = HTTP 요청을 보낸 쪽이 끊음 · abort = 창 닫힘·접속점 닫힘)
// 그 호출 id 의 취소를 보낸 창에 알린다(cancelChannel). 창은 열린 확인 창을 닫고 그 호출로는 고치지 않는다 —
// 호출한 쪽이 이미 실패를 받은 뒤에 고치는 일이 없게. 답이 이미 온 호출에는 보내지 않는다.

import { randomBytes } from 'crypto';
import {
  AGENT_TOOL_CALL_TIMEOUT_MS,
  GENERATION_JOB_PREFIX,
  type HostGenerationStatus,
  AgentToolCallCancel,
  AgentToolCallContext,
  AgentToolCallRequest,
  AgentToolCallResponse,
} from '../../shared/agentPreview';
import type { RelayOutcome } from './mcpProtocol';

export interface RelayWindow {
  /** webContents.id */
  id: number;
  isDestroyed(): boolean;
  send(channel: string, payload: AgentToolCallRequest | AgentToolCallCancel): void;
}

export function pickAgentTarget<W extends RelayWindow>(input: {
  windows: readonly W[];
  readyIds: ReadonlySet<number>;
  focusedId?: number | null;
  lastFocusedId?: number | null;
}): W | undefined {
  const candidates = input.windows.filter((w) => !w.isDestroyed() && input.readyIds.has(w.id));
  const byId = (id: number | null | undefined) =>
    id == null ? undefined : candidates.find((w) => w.id === id);
  return byId(input.focusedId) ?? byId(input.lastFocusedId) ?? candidates[0];
}

export const NO_WINDOW_MESSAGE =
  'SDStudio 창을 찾지 못했습니다. SDStudio 창이 열려 있고 부팅을 마쳤는지 확인하세요. (No SDStudio window is ready.)';

/** 요청을 보낸 쪽이 먼저 끊었을 때의 결과(받을 쪽이 없어 읽히지 않는다 — 형식만 맞춘다). */
export const CALLER_GONE_MESSAGE = '호출한 쪽이 연결을 끊어 실행하지 않았습니다. (The caller disconnected.)';

export function timeoutMessage(ms: number): string {
  return `SDStudio 창이 ${Math.round(ms / 1000)}초 안에 답하지 않았습니다. (The SDStudio window did not respond in time.)`;
}

interface Pending {
  window: RelayWindow;
  resolve: (o: RelayOutcome) => void;
  timer: ReturnType<typeof setTimeout>;
  /** signal 리스너 해제 */
  detach: () => void;
}

type JobRow = { kind?: string; generation?: { project?: string } };
type JobReply = {
  isError?: boolean;
  structuredContent?: { jobs?: JobRow[]; job?: JobRow; waited?: number; timedOut?: boolean };
};

export class AgentToolRelay {
  private pending = new Map<string, Pending>();

  constructor(
    private readonly opts: {
      channel: string;
      pickTarget: () => RelayWindow | undefined;
      generationHost?: () => RelayWindow | undefined;
      timeoutMs?: number;
      /**
       * 보낼 때의 에이전트 설정(권한 모드·작성 방식, A3 파트 1). 요청마다 부른다 — 설정 화면에서 바꾼 값이 다음 호출부터 실린다.
       * 없으면 요청에 context 칸을 싣지 않는다.
       */
      getContext?: () => AgentToolCallContext;
      /** 취소 채널(A3 파트 5). 없으면 취소를 보내지 않는다(옛 배선·테스트). */
      cancelChannel?: string;
    },
  ) {}

  get pendingCount(): number {
    return this.pending.size;
  }

  /**
   * signal(선택) = 요청을 보낸 쪽의 연결. 끊기면(abort) 기다리지 않고 끝내고 창에 취소를 알린다.
   */
  call(method: 'tools/list' | 'tools/call', params: any, signal?: AbortSignal): Promise<RelayOutcome> {
    if (signal?.aborted) return Promise.resolve({ ok: false, unavailable: CALLER_GONE_MESSAGE });
    const target = this.opts.pickTarget();
    if (!target) return Promise.resolve({ ok: false, unavailable: NO_WINDOW_MESSAGE });
    if (method === 'tools/call' && params?.name === 'job_status') {
      const jobId = params.arguments?.jobId;
      if (jobId === undefined || (typeof jobId === 'string' && jobId.startsWith(GENERATION_JOB_PREFIX))) {
        const host = this.opts.generationHost?.();
        if (host && host.id !== target.id) return this.generationStatus(host, target, params, signal);
      }
    }
    return this.send(target, method, params, signal);
  }

  // 생성 기록만 호스트에서 가져온다. 외부에는 처음 선택한 창에서 범위를 다시 적용한 응답만 돌려준다.
  private async generationStatus(host: RelayWindow, target: RelayWindow,
    params: { arguments?: Record<string, unknown> }, signal?: AbortSignal): Promise<RelayOutcome> {
    const deadline = Date.now() + (this.opts.timeoutMs ?? AGENT_TOOL_CALL_TIMEOUT_MS);
    const context = this.opts.getContext?.();
    const args = params.arguments;
    const lookup = async (query: typeof params) => {
      const reply = await this.send(host, 'tools/call', query, signal, context, deadline);
      if (!reply.ok) return reply;
      const result = reply.result as JobReply;
      if (result?.isError) return reply;
      const data = result?.structuredContent;
      const rows = Array.isArray(data?.jobs) ? data.jobs : [data?.job];
      const hostGeneration: HostGenerationStatus = {
        jobs: rows.filter(row => row?.kind === 'queue_edit' && typeof row.generation?.project === 'string'),
        waited: data?.waited, timedOut: data?.timedOut,
      };
      return this.send(target, 'tools/call', query, signal, context, deadline, hostGeneration);
    };
    // 범위 밖 작업의 존재가 대기 시간으로 드러나지 않도록 두 창 모두 허용한 뒤에만 기다린다.
    if (args?.jobId && typeof args.waitSeconds === 'number' && args.waitSeconds > 0) {
      const first = await lookup({ ...params, arguments: { ...args, waitSeconds: 0 } });
      if (!first.ok || (first.result as JobReply)?.isError) return first;
    }
    return lookup(params);
  }

  private send(target: RelayWindow, method: AgentToolCallRequest['method'], params: any, signal?: AbortSignal,
    context = this.opts.getContext?.(), deadline?: number, hostGeneration?: HostGenerationStatus): Promise<RelayOutcome> {
    if (signal?.aborted) return Promise.resolve({ ok: false, unavailable: CALLER_GONE_MESSAGE });
    if (target.isDestroyed()) return Promise.resolve({ ok: false, unavailable: NO_WINDOW_MESSAGE });
    const id = randomBytes(12).toString('hex');
    const ms = deadline === undefined ? this.opts.timeoutMs ?? AGENT_TOOL_CALL_TIMEOUT_MS : deadline - Date.now();
    if (ms <= 0) return Promise.resolve({ ok: false, unavailable: timeoutMessage(this.opts.timeoutMs ?? AGENT_TOOL_CALL_TIMEOUT_MS) });
    return new Promise<RelayOutcome>((resolve) => {
      const timer = setTimeout(() => this.giveUp(id, timeoutMessage(ms)), ms);
      const onAbort = () => this.giveUp(id, CALLER_GONE_MESSAGE);
      signal?.addEventListener('abort', onAbort, { once: true });
      const detach = () => signal?.removeEventListener('abort', onAbort);
      this.pending.set(id, { window: target, resolve, timer, detach });
      try {
        target.send(this.opts.channel, {
          id, method, params, ...(context ? { context: { ...context } } : {}), ...(hostGeneration ? { hostGeneration } : {}),
        });
      } catch {
        clearTimeout(timer);
        detach();
        this.pending.delete(id);
        resolve({ ok: false, unavailable: NO_WINDOW_MESSAGE });
      }
    });
  }

  /** 기다리는 호출 하나를 포기한다 — 결과를 돌려주고 보낸 창에 취소를 알린다. */
  private giveUp(id: string, message: string): void {
    const p = this.pending.get(id);
    if (!p) return;
    this.pending.delete(id);
    clearTimeout(p.timer);
    p.detach();
    this.sendCancel(p.window, id);
    p.resolve({ ok: false, unavailable: message });
  }

  private sendCancel(window: RelayWindow, id: string): void {
    const channel = this.opts.cancelChannel;
    if (!channel) return;
    try {
      if (!window.isDestroyed()) window.send(channel, { id });
    } catch {
      /* 창이 사라지는 중 — 그 창의 호출은 어차피 끝났다 */
    }
  }

  /** 렌더러의 응답. 보낸 창이 아니면 무시(다른 창이 남의 호출에 답할 수 없게). */
  handleResult(senderId: number, response: unknown): boolean {
    if (!response || typeof response !== 'object') return false;
    const r = response as AgentToolCallResponse;
    if (typeof r.id !== 'string') return false;
    const p = this.pending.get(r.id);
    if (!p || p.window.id !== senderId) return false;
    this.pending.delete(r.id);
    clearTimeout(p.timer);
    p.detach();
    if (r.ok === true) {
      p.resolve({ ok: true, result: (r as any).result });
    } else if (
      r.ok === false &&
      r.error &&
      typeof r.error.code === 'number' &&
      typeof r.error.message === 'string'
    ) {
      p.resolve({ ok: false, error: { code: r.error.code, message: r.error.message } });
    } else {
      p.resolve({ ok: false, unavailable: 'SDStudio 창의 응답 형식이 올바르지 않습니다.' });
    }
    return true;
  }

  /** 창이 닫혔거나 접속점을 닫을 때 기다리는 호출을 끝낸다(살아 있는 창에는 취소를 알린다). windowId 를 주면 그 창 것만. */
  abort(message: string, windowId?: number): void {
    for (const [id, p] of Array.from(this.pending.entries())) {
      if (windowId !== undefined && p.window.id !== windowId) continue;
      this.giveUp(id, message);
    }
  }
}
