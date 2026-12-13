// AI 에이전트 앱 안 대화 — 프로필 파일·키 금고·전송을 묶는 main 쪽 서비스. electron 은 주입받는다.
//
// - 처음 부를 때 파일을 읽는다(앱 준비 뒤 — safeStorage 판정이 앱 준비를 요구하는 플랫폼이 있다).
// - 바꾸기는 한 줄로 세운다. 사본에 적용 → 파일 쓰기 → 성공하면 갈아 끼움(쓰기 실패면 옛 상태 그대로 두고 던진다).
// - 상태·저장 결과에는 키도 암호문도 싣지 않는다.

import { randomUUID } from 'crypto';
import type { AgentChatSaveResult, AgentChatState, AgentChatResponse } from '../../shared/agentChat';
import {
  AgentChatStoreData,
  EMPTY_AGENT_CHAT_DATA,
  applyDeleteProfile,
  applySaveInstructions,
  applySaveProfile,
  applySetActive,
  decodeAgentChatFile,
  encodeAgentChatFile,
  toAgentChatState,
} from './profileStore';
import { AgentChatKeyVault, SafeStorageLike } from './keyVault';
import { AgentChatEmit, AgentChatTransport, FetchLike } from './transport';

export interface AgentChatFileIo {
  /** 없으면 null. */
  read(filePath: string): Promise<string | null>;
  /** 원자 쓰기(tmp → rename). */
  write(filePath: string, text: string): Promise<void>;
}

export interface AgentChatServiceDeps {
  filePath: () => string;
  safeStorage: SafeStorageLike;
  platform: string;
  fetch: FetchLike;
  io: AgentChatFileIo;
  log?: { warn: (...a: any[]) => void };
  newId?: () => string;
  now?: () => number;
}

export const AGENT_CHAT_SAVE_ERROR = '앱 안 대화 설정을 저장하지 못했습니다.';

export class AgentChatService {
  private data: AgentChatStoreData = EMPTY_AGENT_CHAT_DATA;
  private vault: AgentChatKeyVault | null = null;
  private loading: Promise<void> | null = null;
  private chain: Promise<unknown> = Promise.resolve();
  readonly transport: AgentChatTransport;

  constructor(private readonly deps: AgentChatServiceDeps) {
    this.transport = new AgentChatTransport({
      fetch: deps.fetch,
      getProfile: (id) => this.data.profiles.find((p) => p.id === id) ?? null,
      getKey: (id) => this.vault?.get(id),
      log: deps.log,
      now: deps.now,
    });
  }

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.chain.then(fn, fn);
    this.chain = next.catch(() => undefined);
    return next;
  }

  private load(): Promise<void> {
    if (!this.loading) {
      this.loading = (async () => {
        const vault = AgentChatKeyVault.create(this.deps.safeStorage, this.deps.platform);
        let text: string | null = null;
        try {
          text = await this.deps.io.read(this.deps.filePath());
        } catch (e: any) {
          this.deps.log?.warn('[agentChat] 프로필 파일 읽기 실패', e?.code || 'unknown');
        }
        if (text !== null) {
          const decoded = decodeAgentChatFile(text);
          if (decoded.corrupted) this.deps.log?.warn('[agentChat] 프로필 파일 일부를 읽지 못했습니다');
          const { dropped } = vault.loadEncrypted(decoded.keys);
          if (dropped.length) this.deps.log?.warn(`[agentChat] 복호화하지 못한 키 ${dropped.length}개를 버립니다`);
          this.data = decoded.data;
        }
        this.vault = vault;
      })();
    }
    return this.loading;
  }

  private currentState(): AgentChatState {
    const vault = this.vault!;
    return toAgentChatState(this.data, (id) => vault.has(id), vault.keyStorage);
  }

  private async commit(data: AgentChatStoreData, vault: AgentChatKeyVault): Promise<void> {
    vault.retain(data.profiles.map((p) => p.id));
    try {
      await this.deps.io.write(this.deps.filePath(), encodeAgentChatFile(data, vault.ciphers()));
    } catch (e: any) {
      this.deps.log?.warn('[agentChat] 프로필 파일 저장 실패', e?.code || 'unknown');
      throw new Error(AGENT_CHAT_SAVE_ERROR);
    }
    this.data = data;
    this.vault = vault;
  }

  /** 렌더러 상태 */
  async state(): Promise<AgentChatState> {
    await this.load();
    return this.currentState();
  }

  saveProfile(input: unknown): Promise<AgentChatSaveResult> {
    return this.serial(async () => {
      await this.load();
      const res = applySaveProfile(this.data, input, {
        hasKey: (id) => this.vault!.has(id),
        newId: this.deps.newId ?? randomUUID,
      });
      if (!res.ok) return { ok: false, reason: res.reason };
      const vault = this.vault!.clone();
      if (res.keyAction.kind === 'set') {
        try {
          vault.set(res.profileId, res.keyAction.apiKey);
        } catch {
          this.deps.log?.warn('[agentChat] 키 암호화 실패');
          throw new Error(AGENT_CHAT_SAVE_ERROR);
        }
      } else if (res.keyAction.kind === 'clear') {
        vault.delete(res.profileId);
      }
      await this.commit(res.data, vault);
      return { ok: true, state: this.currentState(), profileId: res.profileId, keyCleared: res.keyCleared };
    });
  }

  deleteProfile(id: unknown): Promise<AgentChatState> {
    return this.serial(async () => {
      await this.load();
      const res = applyDeleteProfile(this.data, id);
      if (res.removed) {
        const vault = this.vault!.clone();
        vault.delete(id as string);
        await this.commit(res.data, vault);
      }
      return this.currentState();
    });
  }

  setActive(id: unknown): Promise<AgentChatState> {
    return this.serial(async () => {
      await this.load();
      const next = applySetActive(this.data, id);
      if (next && next.activeId !== this.data.activeId) await this.commit(next, this.vault!.clone());
      return this.currentState();
    });
  }

  /** 지시문 저장 — 받을 수 없는 입력·쓰기 실패면 null(쓰기 실패여도 옛 상태 그대로). */
  saveInstructions(input: unknown): Promise<AgentChatState | null> {
    return this.serial(async () => {
      await this.load();
      const next = applySaveInstructions(this.data, input);
      if (!next) return null;
      try {
        await this.commit(next, this.vault!.clone());
      } catch {
        return null;
      }
      return this.currentState();
    });
  }

  /** emit = 스트리밍 조각을 보낸 창에 넘기는 길(stream: true 일 때만 쓰인다). */
  async request(req: unknown, owner: number | null, emit?: AgentChatEmit): Promise<AgentChatResponse> {
    await this.load();
    return this.transport.request(req, owner, emit);
  }

  /** 모델 목록 — 등록된 키는 그 프로필의 종류·주소가 같을 때만 쓴다(transport 가 판정). */
  async models(req: unknown, owner: number | null): Promise<AgentChatResponse> {
    await this.load();
    return this.transport.models(req, owner);
  }

  cancel(requestId: unknown, owner: number | null): void {
    this.transport.cancel(requestId, owner);
  }

  cancelOwner(owner: number): void {
    this.transport.cancelOwner(owner);
  }
}
