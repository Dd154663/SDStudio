// AI 에이전트 앱 안 대화 — 키 금고(safeStorage 감싸개).
//
// - 디스크에 둘 수 있는 조건: safeStorage.isEncryptionAvailable() 이 true 이고, Linux 에서는 저장소 백엔드가
//   'basic_text' 가 아님(그 값이면 사실상 평문). 아니면 memory-only — 키는 이 실행의 메모리에만 둔다.
// - 복호화 실패(다른 PC·다른 사용자로 옮긴 파일)면 그 키만 버린다. 던지지 않는다.
// - 이번 실행에서 암호화를 쓸 수 없어 읽지 못한 암호문은 버리지 않고 파일에 그대로 둔다(hasKey 는 false).
// - 복호화한 키는 이 모듈과 전송 모듈 안에서만 쓴다. 키·암호문을 꺼내는 메서드를 IPC 에 연결하지 않는다.

import type { AgentChatKeyStorage } from '../../shared/agentChat';

export interface SafeStorageLike {
  isEncryptionAvailable(): boolean;
  encryptString(plain: string): Buffer;
  decryptString(cipher: Buffer): string;
  getSelectedStorageBackend?: () => string;
}

/** 키를 디스크에 암호화해 둘 수 있는가. 확인 중 오류도 「못 둠」. */
export function canPersistAgentChatKeys(safe: SafeStorageLike, platform: string): boolean {
  try {
    if (!safe.isEncryptionAvailable()) return false;
    if (platform === 'linux') {
      const backend = safe.getSelectedStorageBackend?.();
      if (!backend || backend === 'basic_text') return false;
    }
    return true;
  } catch {
    return false;
  }
}

interface VaultEntry {
  /** 복호화한 키. null = 이번 실행에서 읽지 못해 암호문만 보존. */
  plain: string | null;
  /** 파일에 쓸 암호문 base64(memory-only 에서 새로 넣은 키는 null). */
  cipher: string | null;
}

export class AgentChatKeyVault {
  readonly keyStorage: AgentChatKeyStorage;
  private readonly entries: Map<string, VaultEntry>;

  constructor(
    private readonly safe: SafeStorageLike,
    keyStorage: AgentChatKeyStorage,
    entries?: Map<string, VaultEntry>,
  ) {
    this.keyStorage = keyStorage;
    this.entries = entries ?? new Map();
  }

  static create(safe: SafeStorageLike, platform: string): AgentChatKeyVault {
    return new AgentChatKeyVault(safe, canPersistAgentChatKeys(safe, platform) ? 'encrypted' : 'memory-only');
  }

  /** 바꿔 보고 저장에 성공했을 때만 갈아 끼우기 위한 사본. */
  clone(): AgentChatKeyVault {
    const copy = new Map<string, VaultEntry>();
    this.entries.forEach((v, k) => copy.set(k, { ...v }));
    return new AgentChatKeyVault(this.safe, this.keyStorage, copy);
  }

  /** 파일에서 읽은 암호문들을 넣는다. 복호화 실패한 것은 버리고 그 id 목록을 돌려준다. */
  loadEncrypted(keys: Record<string, string>): { dropped: string[] } {
    const dropped: string[] = [];
    for (const [id, cipher] of Object.entries(keys)) {
      if (this.keyStorage !== 'encrypted') {
        // 이번 실행에서는 열 수 없다 — 지우지 않고 보존만(다음 실행에서 열릴 수 있다).
        this.entries.set(id, { plain: null, cipher });
        continue;
      }
      try {
        const plain = this.safe.decryptString(Buffer.from(cipher, 'base64'));
        if (typeof plain !== 'string' || !plain) throw new Error('empty');
        this.entries.set(id, { plain, cipher });
      } catch {
        dropped.push(id);
      }
    }
    return { dropped };
  }

  /** 쓸 수 있는 키가 있는가(렌더러에 보이는 hasKey). */
  has(id: string): boolean {
    return !!this.entries.get(id)?.plain;
  }

  /** 전송 모듈 전용 — IPC 에 연결하지 않는다. */
  get(id: string): string | undefined {
    return this.entries.get(id)?.plain ?? undefined;
  }

  /** 키 등록·교체. 암호화에 실패하면 던진다(저장 실패로 처리). */
  set(id: string, plain: string): void {
    const cipher = this.keyStorage === 'encrypted' ? this.safe.encryptString(plain).toString('base64') : null;
    this.entries.set(id, { plain, cipher });
  }

  delete(id: string): void {
    this.entries.delete(id);
  }

  /** 남은 프로필만 남긴다. */
  retain(ids: Iterable<string>): void {
    const keep = new Set(ids);
    Array.from(this.entries.keys()).forEach((id) => {
      if (!keep.has(id)) this.entries.delete(id);
    });
  }

  /** 파일에 쓸 암호문들(평문은 들어가지 않는다). */
  ciphers(): Record<string, string> {
    const out: Record<string, string> = {};
    this.entries.forEach((v, id) => {
      if (v.cipher) out[id] = v.cipher;
    });
    return out;
  }
}
