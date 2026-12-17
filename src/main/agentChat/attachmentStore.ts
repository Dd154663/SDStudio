// AI 에이전트 앱 안 대화 — 대화에 붙인 이미지의 원본 보관(main). electron 없이 테스트한다(io 를 주입받는다).
//
// 폴더: userData/agent-chat-attachments/<대화 id>/<번호>.<확장자>(데이터 루트 밖 — 백업·동기화·내보내기에 걸리지 않는다. 대화 저장과 같은 규칙).
// - 경로는 대화 id 가 isAgentChatConversationId 를, 번호가 isAgentChatAttachmentIndex 를 통과한 뒤에만 만든다(렌더러가 경로를 주지 않는다).
// - 형식은 렌더러가 말한 것이 아니라 바이트 시그니처로 정한다(PNG·JPEG·WebP 만). 크기 상한 AGENT_CHAT_ATTACHMENT_BYTES_MAX.
// - 대화를 지우면(사용자가 지움·상한을 넘어 정리됨) 그 대화의 폴더를 통째로 지운다. 대화를 갈라내면 폴더를 복사한다.
// - 내용을 로그에 남기지 않는다.

import { Buffer } from 'buffer';
import {
  AGENT_CHAT_ATTACHMENT_BYTES_MAX,
  AgentChatAttachmentLoaded,
  isAgentChatAttachmentIndex,
  isAgentChatConversationId,
} from '../../shared/agentChat';

export type AgentChatAttachmentFormat = 'png' | 'jpeg' | 'webp';

const EXT: Record<AgentChatAttachmentFormat, string> = { png: 'png', jpeg: 'jpg', webp: 'webp' };
const MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' };
const FILE = /^([1-9][0-9]{0,3})\.(png|jpg|webp)$/;

export interface AgentChatAttachmentIo {
  /** 폴더 안 파일 이름들. 폴더가 없으면 [] */
  readDir(dir: string): Promise<string[]>;
  /** 파일 전체. 없으면 null */
  read(file: string): Promise<Uint8Array | null>;
  /** 원자 쓰기(tmp → rename). 폴더가 없으면 만든다 */
  write(file: string, bytes: Uint8Array): Promise<void>;
  /** 파일 복사. 대상 폴더가 없으면 만든다 */
  copy(from: string, to: string): Promise<void>;
  /** 없는 파일은 오류가 아니다 */
  remove(file: string): Promise<void>;
  /** 폴더를 통째로. 없는 폴더는 오류가 아니다 */
  removeDir(dir: string): Promise<void>;
}

export interface AgentChatAttachmentStoreDeps {
  dir: () => string;
  /** 폴더와 이름 잇기(PC = path.join, Android = '/' 잇기 — 화면 쪽 번들에는 path 가 없다) */
  join: (dir: string, name: string) => string;
  io: AgentChatAttachmentIo;
  log?: { warn: (...a: any[]) => void };
}

/** 바이트 시그니처로 형식을 본다 — PNG·JPEG·WebP 가 아니면 null. */
export function agentChatAttachmentFormatOf(bytes: Uint8Array): AgentChatAttachmentFormat | null {
  const b = bytes;
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) {
    return 'png';
  }
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpeg';
  if (
    b.length >= 12 &&
    b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 &&
    b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50
  ) {
    return 'webp';
  }
  return null;
}

/** base64 글 → 바이트. 글자가 맞지 않거나 상한을 넘으면 null(풀기 전에 길이로 먼저 거른다). */
function bytesOfBase64(data: unknown): Uint8Array | null {
  if (typeof data !== 'string' || !data) return null;
  if (data.length > Math.ceil(AGENT_CHAT_ATTACHMENT_BYTES_MAX / 3) * 4 + 4) return null;
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(data)) return null;
  const buf = Buffer.from(data, 'base64');
  if (!buf.length || buf.length > AGENT_CHAT_ATTACHMENT_BYTES_MAX) return null;
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
}

export class AgentChatAttachmentStore {
  private chain: Promise<unknown> = Promise.resolve();

  constructor(private readonly deps: AgentChatAttachmentStoreDeps) {}

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.chain.then(fn, fn);
    this.chain = next.catch(() => undefined);
    return next;
  }

  /** id 가 검증된 뒤에만 부른다. */
  private dirOf(conversationId: string): string {
    return this.deps.join(this.deps.dir(), conversationId);
  }

  private warn(message: string, e?: any): void {
    this.deps.log?.warn(`[agentChat] ${message}`, e?.code || (e ? 'unknown' : ''));
  }

  /** 그 번호의 파일 이름들(형식이 바뀌어 다시 저장되면 옛 확장자가 남을 수 있다) */
  private async namesOf(dir: string, index: number): Promise<string[]> {
    const names = await this.deps.io.readDir(dir);
    return names.filter((name) => {
      const m = typeof name === 'string' ? FILE.exec(name) : null;
      return !!m && Number(m[1]) === index;
    });
  }

  /** 원본 한 장 보관 — 같은 번호가 있으면 덮는다. 틀린 입력·이미지가 아님·상한 넘음·쓰기 실패는 false. */
  save(input: unknown): Promise<boolean> {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return Promise.resolve(false);
    const o = input as Record<string, unknown>;
    const { conversationId, index } = o;
    if (!isAgentChatConversationId(conversationId) || !isAgentChatAttachmentIndex(index)) return Promise.resolve(false);
    const bytes = bytesOfBase64(o.data);
    const format = bytes ? agentChatAttachmentFormatOf(bytes) : null;
    if (!bytes || !format) return Promise.resolve(false);
    return this.serial(async () => {
      const dir = this.dirOf(conversationId);
      const name = `${index}.${EXT[format]}`;
      try {
        const old = await this.namesOf(dir, index);
        await this.deps.io.write(this.deps.join(dir, name), bytes);
        for (const other of old) if (other !== name) await this.deps.io.remove(this.deps.join(dir, other));
        return true;
      } catch (e) {
        this.warn('붙인 이미지 저장 실패', e);
        return false;
      }
    });
  }

  /** 원본 한 장 읽기 — 틀린 입력·없음·이미지가 아님·읽기 실패는 null. */
  load(input: unknown): Promise<AgentChatAttachmentLoaded | null> {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return Promise.resolve(null);
    const { conversationId, index } = input as Record<string, unknown>;
    if (!isAgentChatConversationId(conversationId) || !isAgentChatAttachmentIndex(index)) return Promise.resolve(null);
    return this.serial(async () => {
      const dir = this.dirOf(conversationId);
      try {
        const [name] = await this.namesOf(dir, index);
        if (!name) return null;
        const bytes = await this.deps.io.read(this.deps.join(dir, name));
        if (!bytes || !bytes.length || bytes.length > AGENT_CHAT_ATTACHMENT_BYTES_MAX) return null;
        const format = agentChatAttachmentFormatOf(bytes);
        if (!format) return null;
        return { mimeType: MIME[EXT[format]], data: Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64') };
      } catch (e) {
        this.warn('붙인 이미지 읽기 실패', e);
        return null;
      }
    });
  }

  /** 대화를 갈라낼 때 — 원래 대화의 원본들을 새 대화로 복사한다(원래 것은 그대로). 틀린 입력·복사 실패는 false. */
  copy(input: unknown): Promise<boolean> {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return Promise.resolve(false);
    const { from, to } = input as Record<string, unknown>;
    if (!isAgentChatConversationId(from) || !isAgentChatConversationId(to) || from === to) return Promise.resolve(false);
    return this.serial(async () => {
      const src = this.dirOf(from);
      const dst = this.dirOf(to);
      try {
        const names = (await this.deps.io.readDir(src)).filter((name) => typeof name === 'string' && FILE.test(name));
        for (const name of names) await this.deps.io.copy(this.deps.join(src, name), this.deps.join(dst, name));
        return true;
      } catch (e) {
        this.warn('붙인 이미지 복사 실패', e);
        return false;
      }
    });
  }

  /** 대화가 지워졌다 — 그 대화의 원본을 모두 지운다. 틀린 id 는 아무것도 하지 않는다. 던지지 않는다. */
  removeConversation(conversationId: unknown): Promise<void> {
    if (!isAgentChatConversationId(conversationId)) return Promise.resolve();
    return this.serial(async () => {
      try {
        await this.deps.io.removeDir(this.dirOf(conversationId));
      } catch (e) {
        this.warn('붙인 이미지 폴더 지우기 실패', e);
      }
    });
  }
}
