// AI 에이전트 앱 안 대화 — 대화 저장소(main). electron 없이 테스트한다(io 를 주입받는다).
//
// 폴더: userData/agent-chat-conversations(데이터 루트 밖 — 백업·동기화·내보내기에 걸리지 않는다).
// 대화 하나 = 파일 하나 `<id>.json`:
//   첫 줄 = 머리 JSON 한 줄 { version: 1, id, title, createdAt, updatedAt, provider, model, profileName, bytes }
//   그 뒤 = 렌더러가 만든 본문 글 그대로(main 은 열어 보지도, 로그에 남기지도 않는다).
// 따로 색인 파일은 두지 않는다. 목록은 파일마다 앞부분만 읽어 머리를 본다.
// - 경로는 id 가 isAgentChatConversationId 를 통과한 뒤에만 join(dir, id + '.json') 으로 만든다.
//   join 은 주입받는다(PC = path.join, Android = '/' 잇기 — 화면 쪽 번들에는 path 가 없다). Buffer 는 'buffer' 에서(main = node 내장).
// - 읽을 수 없는 파일(머리가 깨짐·이름과 머리의 id 가 다름·tmp)은 목록에서 빼기만 하고 지우지 않는다.
// - 모든 동작은 한 줄로 세운다(저장과 정리, 저장 둘이 섞이지 않게).

import { Buffer } from 'buffer';
import {
  AGENT_CHAT_CONVERSATION_BYTES_MAX,
  AGENT_CHAT_CONVERSATION_MAX,
  AGENT_CHAT_CONVERSATION_TITLE_MAX,
  AGENT_CHAT_MODEL_MAX,
  AGENT_CHAT_NAME_MAX,
  AgentChatConversationLoaded,
  AgentChatConversationMeta,
  AgentChatConversationSaveResult,
  isAgentChatConversationId,
  isAgentChatProviderKind,
} from '../../shared/agentChat';

export const AGENT_CHAT_CONVERSATION_FILE_VERSION = 1;
/** 목록을 만들 때 파일마다 읽는 앞부분(바이트) — 머리 한 줄은 이보다 훨씬 짧다 */
export const AGENT_CHAT_CONVERSATION_HEAD_BYTES = 8192;
const EXT = '.json';

/** 사용자에게 보이는 실패 문구 */
export const AGENT_CHAT_CONVERSATION_TEXT = {
  unavailable: '이 실행에서는 대화를 저장할 수 없습니다.',
  invalid: '대화 내용이 올바르지 않아 저장하지 못했습니다.',
  tooLarge: '대화가 너무 커서 저장하지 못했습니다.',
  io: '대화를 저장하지 못했습니다.',
} as const;

/** 제목이 비었을 때 */
export const AGENT_CHAT_CONVERSATION_DEFAULT_TITLE = '대화';

export interface AgentChatConversationIo {
  /** 폴더 안 파일 이름들. 폴더가 없으면 [] */
  readDir(dir: string): Promise<string[]>;
  /** 앞 `bytes` 바이트를 UTF-8 글로. 파일이 없으면 null */
  readHead(file: string, bytes: number): Promise<string | null>;
  /** 파일 전체. 없으면 null */
  read(file: string): Promise<string | null>;
  /** 원자 쓰기(tmp → rename). 폴더가 없으면 만든다 */
  write(file: string, text: string): Promise<void>;
  /** 없는 파일은 오류가 아니다 */
  remove(file: string): Promise<void>;
}

export interface AgentChatConversationStoreDeps {
  dir: () => string;
  /** 폴더와 파일 이름 잇기(PC = path.join) */
  join: (dir: string, name: string) => string;
  io: AgentChatConversationIo;
  log?: { warn: (...a: any[]) => void };
  now?: () => number;
}

/** 제목 정리 — 줄바꿈·연속 공백을 한 칸으로, 앞뒤 공백 떼고, 상한에서 자른다. 비면 기본 제목. */
export function cleanAgentChatConversationTitle(raw: string): string {
  const text = Array.from(raw.replace(/\s+/g, ' ').trim())
    .slice(0, AGENT_CHAT_CONVERSATION_TITLE_MAX)
    .join('')
    .trim();
  return text || AGENT_CHAT_CONVERSATION_DEFAULT_TITLE;
}

function isTime(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v > 0;
}

/** 머리 한 줄 해석 — 칸 하나라도 틀리면 null. */
export function parseAgentChatConversationHeader(line: string): AgentChatConversationMeta | null {
  let json: any;
  try {
    json = JSON.parse(line);
  } catch {
    return null;
  }
  if (!json || typeof json !== 'object' || Array.isArray(json)) return null;
  if (json.version !== AGENT_CHAT_CONVERSATION_FILE_VERSION) return null;
  const { id, title, createdAt, updatedAt, provider, model, profileName, bytes } = json;
  if (!isAgentChatConversationId(id)) return null;
  if (typeof title !== 'string' || !title || Array.from(title).length > AGENT_CHAT_CONVERSATION_TITLE_MAX) return null;
  if (!isTime(createdAt) || !isTime(updatedAt)) return null;
  if (!isAgentChatProviderKind(provider)) return null;
  if (typeof model !== 'string' || !model || model.length > AGENT_CHAT_MODEL_MAX) return null;
  if (typeof profileName !== 'string' || profileName.length > AGENT_CHAT_NAME_MAX) return null;
  if (typeof bytes !== 'number' || !Number.isInteger(bytes) || bytes < 1 || bytes > AGENT_CHAT_CONVERSATION_BYTES_MAX) {
    return null;
  }
  return { id, title, createdAt, updatedAt, provider, model, profileName, bytes };
}

function encodeHeader(meta: AgentChatConversationMeta): string {
  return JSON.stringify({
    version: AGENT_CHAT_CONVERSATION_FILE_VERSION,
    id: meta.id,
    title: meta.title,
    createdAt: meta.createdAt,
    updatedAt: meta.updatedAt,
    provider: meta.provider,
    model: meta.model,
    profileName: meta.profileName,
    bytes: meta.bytes,
  });
}

/** 최근에 쓴 것부터(같으면 id 순) */
function byRecent(a: AgentChatConversationMeta, b: AgentChatConversationMeta): number {
  return b.updatedAt - a.updatedAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

type ValidSave = {
  expectedUpdatedAt?: number;
  id: string;
  title: string;
  createdAt: number | null;
  provider: AgentChatConversationMeta['provider'];
  model: string;
  profileName: string;
  payload: string;
};

/** 저장 입력 검증 — 틀리면 실패 종류. 크기 판정은 다른 칸이 모두 맞을 때만. */
function validateSave(input: unknown): ValidSave | 'invalid' | 'too-large' {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return 'invalid';
  const o = input as Record<string, unknown>;
  if (!isAgentChatConversationId(o.id)) return 'invalid';
  if (o.expectedUpdatedAt !== undefined && !isTime(o.expectedUpdatedAt)) return 'invalid';
  if (!isAgentChatProviderKind(o.provider)) return 'invalid';
  if (typeof o.model !== 'string') return 'invalid';
  const model = o.model.trim();
  if (!model || model.length > AGENT_CHAT_MODEL_MAX) return 'invalid';
  if (typeof o.profileName !== 'string') return 'invalid';
  const profileName = o.profileName.trim();
  if (profileName.length > AGENT_CHAT_NAME_MAX) return 'invalid';
  if (typeof o.title !== 'string') return 'invalid';
  if (typeof o.payload !== 'string' || !o.payload) return 'invalid';
  if (Buffer.byteLength(o.payload, 'utf8') > AGENT_CHAT_CONVERSATION_BYTES_MAX) return 'too-large';
  return {
    id: o.id,
    expectedUpdatedAt: o.expectedUpdatedAt as number | undefined,
    title: cleanAgentChatConversationTitle(o.title),
    createdAt: isTime(o.createdAt) ? o.createdAt : null,
    provider: o.provider,
    model,
    profileName,
    payload: o.payload,
  };
}

export class AgentChatConversationStore {
  private chain: Promise<unknown> = Promise.resolve();

  constructor(private readonly deps: AgentChatConversationStoreDeps) {}

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.chain.then(fn, fn);
    this.chain = next.catch(() => undefined);
    return next;
  }

  private now(): number {
    return (this.deps.now ?? Date.now)();
  }

  /** id 가 검증된 뒤에만 부른다. */
  private fileOf(id: string): string {
    return this.deps.join(this.deps.dir(), id + EXT);
  }

  private warn(message: string, e?: any): void {
    this.deps.log?.warn(`[agentChat] ${message}`, e?.code || (e ? 'unknown' : ''));
  }

  /** 파일 하나의 머리 — 읽을 수 없거나 틀리면 null(읽기 오류는 던진다). */
  private async readMeta(id: string): Promise<AgentChatConversationMeta | null> {
    const head = await this.deps.io.readHead(this.fileOf(id), AGENT_CHAT_CONVERSATION_HEAD_BYTES);
    if (head === null) return null;
    const nl = head.indexOf('\n');
    if (nl < 0) return null;
    const meta = parseAgentChatConversationHeader(head.slice(0, nl));
    return meta && meta.id === id ? meta : null;
  }

  private async scan(): Promise<AgentChatConversationMeta[]> {
    let names: string[];
    try {
      names = await this.deps.io.readDir(this.deps.dir());
    } catch (e) {
      this.warn('대화 폴더 읽기 실패', e);
      return [];
    }
    const out: AgentChatConversationMeta[] = [];
    for (const name of names) {
      if (typeof name !== 'string' || !name.endsWith(EXT)) continue;
      const id = name.slice(0, -EXT.length);
      if (!isAgentChatConversationId(id)) continue;
      try {
        const meta = await this.readMeta(id);
        if (meta) out.push(meta);
      } catch (e) {
        this.warn('대화 파일 머리 읽기 실패', e);
      }
    }
    return out.sort(byRecent);
  }

  /** 저장된 대화 목록(최근에 쓴 것부터). 읽을 수 없는 파일은 빼기만 한다. */
  list(): Promise<AgentChatConversationMeta[]> {
    return this.serial(() => this.scan());
  }

  /** 대화 열기 — 틀린 id·없음·머리가 깨짐·크기가 맞지 않음·읽기 실패는 null. */
  load(id: unknown): Promise<AgentChatConversationLoaded | null> {
    if (!isAgentChatConversationId(id)) return Promise.resolve(null);
    return this.serial(async () => {
      let text: string | null;
      try {
        text = await this.deps.io.read(this.fileOf(id));
      } catch (e) {
        this.warn('대화 파일 읽기 실패', e);
        return null;
      }
      if (text === null) return null;
      const nl = text.indexOf('\n');
      if (nl < 0) return null;
      const meta = parseAgentChatConversationHeader(text.slice(0, nl));
      if (!meta || meta.id !== id) return null;
      const payload = text.slice(nl + 1);
      if (Buffer.byteLength(payload, 'utf8') !== meta.bytes) {
        this.warn('대화 파일의 본문 크기가 머리와 맞지 않습니다');
        return null;
      }
      return { meta, payload };
    });
  }

  /** 대화 저장 — 성공하면 상한을 넘은 만큼 오래 안 쓴 대화를 지운다(방금 저장한 것은 지우지 않는다). */
  save(input: unknown): Promise<AgentChatConversationSaveResult> {
    const valid = validateSave(input);
    if (valid === 'invalid') {
      return Promise.resolve({ ok: false, reason: 'invalid', message: AGENT_CHAT_CONVERSATION_TEXT.invalid });
    }
    if (valid === 'too-large') {
      return Promise.resolve({ ok: false, reason: 'too-large', message: AGENT_CHAT_CONVERSATION_TEXT.tooLarge });
    }
    return this.serial(async (): Promise<AgentChatConversationSaveResult> => {
      const ioFail = { ok: false, reason: 'io', message: AGENT_CHAT_CONVERSATION_TEXT.io } as const;
      let existing: AgentChatConversationMeta | null;
      try {
        existing = await this.readMeta(valid.id);
      } catch (e) {
        this.warn('기존 대화 파일 읽기 실패', e);
        return ioFail;
      }
      if (valid.expectedUpdatedAt !== undefined && existing?.updatedAt !== valid.expectedUpdatedAt) {
        return { ok: false, reason: 'invalid', message: AGENT_CHAT_CONVERSATION_TEXT.invalid };
      }
      const now = this.now();
      const meta: AgentChatConversationMeta = {
        id: valid.id,
        title: valid.title,
        createdAt: existing?.createdAt ?? valid.createdAt ?? now,
        updatedAt: existing ? Math.max(now, existing.updatedAt + 1) : now,
        provider: valid.provider,
        model: valid.model,
        profileName: valid.profileName,
        bytes: Buffer.byteLength(valid.payload, 'utf8'),
      };
      try {
        await this.deps.io.write(this.fileOf(valid.id), `${encodeHeader(meta)}\n${valid.payload}`);
      } catch (e) {
        this.warn('대화 파일 저장 실패', e);
        return ioFail;
      }
      let list = await this.scan();
      const removed: string[] = [];
      const excess = list.length - AGENT_CHAT_CONVERSATION_MAX;
      if (excess > 0) {
        // 오래 안 쓴 것부터 넘친 수만큼(지우지 못한 것은 건너뛰고, 대신 더 최근 것을 지우지는 않는다).
        const victims = list.filter((m) => m.id !== valid.id).slice(-excess).reverse();
        for (const victim of victims) {
          try {
            await this.deps.io.remove(this.fileOf(victim.id));
            removed.push(victim.id);
          } catch (e) {
            this.warn('오래된 대화 파일 정리 실패', e);
          }
        }
        list = list.filter((m) => !removed.includes(m.id));
      }
      return { ok: true, list, removed };
    });
  }

  /** 대화 지우기 — 틀린 id·지우기 실패는 null, 없는 파일은 그대로 목록. */
  delete(id: unknown): Promise<AgentChatConversationMeta[] | null> {
    if (!isAgentChatConversationId(id)) return Promise.resolve(null);
    return this.serial(async () => {
      try {
        await this.deps.io.remove(this.fileOf(id));
      } catch (e) {
        this.warn('대화 파일 지우기 실패', e);
        return null;
      }
      return this.scan();
    });
  }
}
