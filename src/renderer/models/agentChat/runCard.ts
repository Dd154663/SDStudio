// 앱 안 대화 — 생성 진행 카드의 상태. 에이전트가 시작한 생성(queue_run)이 도는 동안 대화 안에 진행과 「정지」를 보인다.
// 큐는 이 파일이 직접 만지지 않는다: 앱이 뜰 때 한 번 붙이는 창(port — models/agentChatRunApp.ts)으로만 읽고 멈춘다.
// 카드는 보기 전용의 화면 상태다(대화 기록에 저장하지 않는다). 수치는 하단 진행 바와 같은 것(큐 전체의 끝난 장/전체 장)을 쓴다.
import { makeAutoObservable } from 'mobx';

export interface AgentChatRunSnapshot {
  /** 큐가 돌고 있는가 */
  running: boolean;
  /** 지금 실행이 에이전트가 시작한 것인가 */
  byAgent: boolean;
  /** 하단 진행 바와 같은 수 */
  done: number;
  total: number;
  /** 앱을 켠 동안 에이전트가 시작한 실행에서 나간 장의 누적 */
  used: number;
  /** 이 실행의 한도(0 = 없음) */
  limit?: number;
  /** 지금 만드는 씬·프로젝트(큐 맨 앞) */
  scene?: string;
  project?: string;
}

export interface AgentChatRunPort {
  /** 장마다 불리므로 가벼운 값만 담는다 */
  snapshot(): AgentChatRunSnapshot;
  /** 큐에 남은 장(큐를 한 번 훑는다 — 실행이 끝났을 때만 부른다) */
  remaining(): number;
  /** 사람의 「정지」(하단 정지 버튼과 같은 길) */
  stop(): void;
  /** 큐의 시작·진행·정지·끝 알림. 돌려주는 함수로 뗀다. */
  subscribe(fn: () => void): () => void;
}

export type AgentChatRunPhase = 'idle' | 'running' | 'ended';

export class AgentChatRunCardState {
  phase: AgentChatRunPhase = 'idle';
  done = 0;
  total = 0;
  scene = '';
  project = '';
  /** 에이전트 한도(0 = 없음)와 그 누적 */
  limit = 0;
  used = 0;
  /** 이 실행에서 나간 장 */
  made = 0;
  /** 끝났을 때 큐에 남아 있던 장 */
  remaining = 0;

  private port: AgentChatRunPort | null = null;
  private detach: (() => void) | null = null;
  private startUsed = 0;

  constructor() {
    makeAutoObservable<this, 'port' | 'detach' | 'startUsed'>(this, { port: false, detach: false, startUsed: false });
  }

  /** 큐 창을 붙인다(앱이 뜰 때 한 번). null 이면 뗀다. */
  attach(port: AgentChatRunPort | null): void {
    this.detach?.();
    this.detach = null;
    this.port = port;
    if (!port) {
      this.phase = 'idle';
      return;
    }
    this.detach = port.subscribe(() => this.refresh());
    this.refresh();
  }

  refresh(): void {
    if (!this.port) return;
    let snap: AgentChatRunSnapshot;
    try {
      snap = this.port.snapshot();
    } catch {
      return;
    }
    if (snap.running && snap.byAgent) {
      if (this.phase !== 'running') {
        this.phase = 'running';
        this.startUsed = snap.used;
      }
      this.done = snap.done;
      this.total = snap.total;
      this.scene = snap.scene ?? '';
      this.project = snap.project ?? '';
      this.limit = snap.limit ?? 0;
      this.used = snap.used;
    } else if (this.phase === 'running') {
      this.phase = 'ended';
      this.used = snap.used;
      try {
        this.remaining = Math.max(0, this.port.remaining());
      } catch {
        this.remaining = 0;
      }
    } else if (this.phase === 'ended') {
      // 정지 뒤에 끝난 요청도 나간 장으로 센다
      this.used = snap.used;
    }
    // 사람이 누적을 초기화하면 음수가 되지 않게
    this.made = Math.max(0, this.used - this.startUsed);
  }

  /** 사람이 카드의 「정지」를 눌렀다. 에이전트가 시작한 실행이 도는 동안에만 통한다. */
  stop(): void {
    if (this.phase !== 'running') return;
    try {
      this.port?.stop();
    } catch {
      /* 큐가 이미 멈춤 */
    }
  }

  /** 끝난 카드를 치운다(도는 중에는 치우지 않는다). */
  dismiss(): void {
    if (this.phase === 'ended') this.phase = 'idle';
  }
}

export const agentChatRunCard = new AgentChatRunCardState();
