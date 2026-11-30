// AI 에이전트 A0 — 도구 호출 전달(main → 대상 창의 렌더러 → main). 호출 id 로 짝을 맞추고 시간 초과를 건다.
//
// 대상 창 규칙(pickAgentTarget): 도구 다리를 등록한 창(bridgeReady)만 후보 — 초점 창 → 마지막으로 초점이 있던 창 →
// 후보 중 첫 창. 파괴된 창은 뺀다. SDStudio 의 BrowserWindow 는 모두 createWindow(주 창·보조 창)에서만 만들어지고
// 편집기·내장 브라우저 같은 보조 BrowserWindow 는 없다(main.ts 확인, 2026-11-27). 다리 등록 조건 자체가 그 밖의 창을 거른다.

import { randomBytes } from 'crypto';
import {
  AGENT_TOOL_CALL_TIMEOUT_MS,
  AgentToolCallContext,
  AgentToolCallRequest,
  AgentToolCallResponse,
} from '../../shared/agentPreview';
import type { RelayOutcome } from './mcpProtocol';

export interface RelayWindow {
  /** webContents.id */
  id: number;
  isDestroyed(): boolean;
  send(channel: string, payload: AgentToolCallRequest): void;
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

export function timeoutMessage(ms: number): string {
  return `SDStudio 창이 ${Math.round(ms / 1000)}초 안에 답하지 않았습니다. (The SDStudio window did not respond in time.)`;
}

interface Pending {
  windowId: number;
  resolve: (o: RelayOutcome) => void;
  timer: ReturnType<typeof setTimeout>;
}

export class AgentToolRelay {
  private pending = new Map<string, Pending>();

  constructor(
    private readonly opts: {
      channel: string;
      pickTarget: () => RelayWindow | undefined;
      timeoutMs?: number;
      /**
       * 보낼 때의 에이전트 설정(권한 모드·작성 방식, A3 파트 1). 요청마다 부른다 — 설정 화면에서 바꾼 값이 다음 호출부터 실린다.
       * 없으면 요청에 context 칸을 싣지 않는다.
       */
      getContext?: () => AgentToolCallContext;
    },
  ) {}

  get pendingCount(): number {
    return this.pending.size;
  }

  call(method: 'tools/list' | 'tools/call', params: any): Promise<RelayOutcome> {
    const target = this.opts.pickTarget();
    if (!target) return Promise.resolve({ ok: false, unavailable: NO_WINDOW_MESSAGE });
    const id = randomBytes(12).toString('hex');
    const ms = this.opts.timeoutMs ?? AGENT_TOOL_CALL_TIMEOUT_MS;
    return new Promise<RelayOutcome>((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        resolve({ ok: false, unavailable: timeoutMessage(ms) });
      }, ms);
      this.pending.set(id, { windowId: target.id, resolve, timer });
      try {
        const context = this.opts.getContext?.();
        target.send(this.opts.channel, context ? { id, method, params, context: { ...context } } : { id, method, params });
      } catch {
        clearTimeout(timer);
        this.pending.delete(id);
        resolve({ ok: false, unavailable: NO_WINDOW_MESSAGE });
      }
    });
  }

  /** 렌더러의 응답. 보낸 창이 아니면 무시(다른 창이 남의 호출에 답할 수 없게). */
  handleResult(senderId: number, response: unknown): boolean {
    if (!response || typeof response !== 'object') return false;
    const r = response as AgentToolCallResponse;
    if (typeof r.id !== 'string') return false;
    const p = this.pending.get(r.id);
    if (!p || p.windowId !== senderId) return false;
    this.pending.delete(r.id);
    clearTimeout(p.timer);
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

  /** 창이 닫혔거나 접속점을 닫을 때 기다리는 호출을 끝낸다. windowId 를 주면 그 창 것만. */
  abort(message: string, windowId?: number): void {
    for (const [id, p] of Array.from(this.pending.entries())) {
      if (windowId !== undefined && p.windowId !== windowId) continue;
      this.pending.delete(id);
      clearTimeout(p.timer);
      p.resolve({ ok: false, unavailable: message });
    }
  }
}
