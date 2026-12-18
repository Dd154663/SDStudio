// Android 앱 안 대화 — 네이티브 플러그인 `AgentChat` 의 형식과, 그 위에서 PC main 의 프로필·대화·첨부·설정 규칙을 그대로 돌리는 서비스.
//
// 계약: guides/plans/2026-12-17-agent-android.md 「네이티브 플러그인 계약」(구현: android/…/AgentChat*.kt).
// - 키와 요청은 네이티브에만 있다. 이 파일은 주소를 만들지 않고(요청에 주소 칸이 없다), 키를 돌려받는 메서드도 없다.
//   키 평문이 건너가는 때는 프로필 저장의 setKeys 한 번뿐이고, 그 뒤 어느 칸에도 남기지 않는다. 키·본문·헤더를 기록하지 않는다.
// - 프로필의 나머지(이름·옵션·지시문)는 main/agentChat/profileStore 의 순수 함수로 계산하고, 그 결과 글(키 없음)을 saveState 의 data 로 맡긴다.
//   저장은 사본에 적용 → 네이티브 saveState 성공 → 갈아 끼움(실패면 옛 상태 그대로 던진다). 묶음(형식·주소·모델·위치) 목록은 늘 전부 보낸다.
//   hasKey 는 네이티브가 돌려준 keys 가 진실이다(복호화 실패로 버린 키·묶음이 바뀌어 버린 키가 그대로 보인다).
// - 대화·붙인 이미지·에이전트 설정은 플러그인 전용 폴더(files/ 아래 상대 경로)에 둔다. 백업·동기화·내보내기에 들지 않는다.
// - status().available 이 false(Android 6 미만)면 쓰지 않는다 — backend 가 「기능 없음」 기본값으로 답한다.

import { registerPlugin } from '@capacitor/core';
import type { PluginListenerHandle } from '@capacitor/core';
import { Buffer } from 'buffer';
import { v4 as uuidv4 } from 'uuid';
import type {
  AgentChatAttachmentLoaded,
  AgentChatAttachmentSave,
  AgentChatConversationMeta,
  AgentChatConversationLoaded,
  AgentChatConversationSave,
  AgentChatConversationSaveResult,
  AgentChatInstructionsInput,
  AgentChatModelsRequest,
  AgentChatProfileInput,
  AgentChatProviderKind,
  AgentChatRequest,
  AgentChatResponse,
  AgentChatSaveResult,
  AgentChatState,
  AgentChatStreamChunk,
} from '../../shared/agentChat';
import { AGENT_CHAT_ATTACHMENT_DIR, AGENT_CHAT_CONVERSATION_DIR } from '../../shared/agentChat';
import {
  AGENT_SETTINGS_FILE,
  AgentSettings,
  AgentSettingsPatch,
  DEFAULT_AGENT_SETTINGS,
  applyAgentSettingsPatch,
  decodeAgentSettings,
  encodeAgentSettings,
} from '../../shared/agentSettings';
import {
  AgentChatProfileRecord,
  AgentChatStoreData,
  EMPTY_AGENT_CHAT_DATA,
  applyDeleteProfile,
  applySaveInstructions,
  applySaveProfile,
  applySetActive,
  decodeAgentChatFile,
  encodeAgentChatFile,
  toAgentChatState,
} from '../../main/agentChat/profileStore';
import { AgentChatConversationIo, AgentChatConversationStore } from '../../main/agentChat/conversationStore';
import { AgentChatAttachmentIo, AgentChatAttachmentStore } from '../../main/agentChat/attachmentStore';

// ── 플러그인 형식(계약 그대로) ──

/** 네이티브가 지키는 키의 묶음 — 키는 등록할 때의 (형식, 주소)에 묶인다 */
export interface AgentChatProfileBinding {
  id: string;
  provider: AgentChatProviderKind;
  baseUrl: string;
  model: string;
  location?: string;
}

export interface AgentChatPluginType {
  status(): Promise<{ available: boolean }>;
  loadState(): Promise<{ data: string | null; keys: Record<string, boolean> }>;
  saveState(options: {
    data: string;
    profiles: AgentChatProfileBinding[];
    setKeys?: Record<string, string>;
    clearKeys?: string[];
  }): Promise<{ keys: Record<string, boolean> }>;
  request(options: {
    requestId: string;
    profileId: string;
    body: string;
    headers?: Record<string, string>;
    timeoutMs?: number;
    stream?: boolean;
  }): Promise<AgentChatResponse>;
  models(options: {
    requestId: string;
    provider: AgentChatProviderKind;
    baseUrl: string;
    profileId?: string;
    apiKey?: string;
  }): Promise<AgentChatResponse>;
  cancel(options: { requestId: string }): Promise<void>;
  fileList(options: { dir: string }): Promise<{ names: string[] }>;
  fileReadText(options: { path: string; maxBytes?: number }): Promise<{ text: string | null }>;
  fileWriteText(options: { path: string; text: string }): Promise<void>;
  fileReadBase64(options: { path: string }): Promise<{ data: string | null }>;
  fileWriteBase64(options: { path: string; data: string }): Promise<void>;
  fileCopy(options: { from: string; to: string }): Promise<void>;
  fileRemove(options: { path: string }): Promise<void>;
  fileRemoveDir(options: { dir: string }): Promise<void>;
  addListener(eventName: 'streamChunk', listener: (chunk: AgentChatStreamChunk) => void): Promise<PluginListenerHandle>;
}

/** PC main 의 저장 실패 문구와 같은 글 */
export const ANDROID_AGENT_CHAT_SAVE_ERROR = '앱 안 대화 설정을 저장하지 못했습니다.';
const SETTINGS_INVALID = '잘못된 에이전트 설정 값입니다.';
const TRANSPORT_FAILED = '이 환경에서는 앱 안 대화를 쓸 수 없습니다.';

/** 플러그인 파일 경로는 files/ 아래의 상대 경로, 마디는 '/' 로 잇는다 */
const joinPluginPath = (dir: string, name: string): string => `${dir}/${name}`;

function defaultNewId(): string {
  const c: any = typeof globalThis !== 'undefined' ? (globalThis as any).crypto : undefined;
  return c && typeof c.randomUUID === 'function' ? c.randomUUID() : uuidv4();
}

function bindingOf(p: AgentChatProfileRecord): AgentChatProfileBinding {
  return {
    id: p.id,
    provider: p.provider,
    baseUrl: p.baseUrl,
    model: p.model,
    ...(p.provider === 'vertex' && p.location ? { location: p.location } : {}),
  };
}

/** 네이티브 keys 를 지금 프로필의 것만, true 인 것만 남긴다 */
function cleanKeys(raw: unknown, data: AgentChatStoreData): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const p of data.profiles) if ((raw as Record<string, unknown>)[p.id] === true) out[p.id] = true;
  return out;
}

export function androidConversationIo(plugin: AgentChatPluginType): AgentChatConversationIo {
  return {
    readDir: async (dir) => (await plugin.fileList({ dir }))?.names ?? [],
    readHead: async (file, bytes) => (await plugin.fileReadText({ path: file, maxBytes: bytes }))?.text ?? null,
    read: async (file) => (await plugin.fileReadText({ path: file }))?.text ?? null,
    write: (file, text) => plugin.fileWriteText({ path: file, text }),
    remove: (file) => plugin.fileRemove({ path: file }),
  };
}

export function androidAttachmentIo(plugin: AgentChatPluginType): AgentChatAttachmentIo {
  return {
    readDir: async (dir) => (await plugin.fileList({ dir }))?.names ?? [],
    read: async (file) => {
      const data = (await plugin.fileReadBase64({ path: file }))?.data;
      if (typeof data !== 'string') return null;
      const buf = Buffer.from(data, 'base64');
      return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    },
    write: (file, bytes) =>
      plugin.fileWriteBase64({
        path: file,
        data: Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64'),
      }),
    copy: (from, to) => plugin.fileCopy({ from, to }),
    remove: (file) => plugin.fileRemove({ path: file }),
    removeDir: (dir) => plugin.fileRemoveDir({ dir }),
  };
}

export interface AndroidAgentChatDeps {
  newId?: () => string;
  log?: { warn: (...a: any[]) => void };
}

export class AndroidAgentChat {
  private data: AgentChatStoreData = EMPTY_AGENT_CHAT_DATA;
  private keys: Record<string, boolean> = {};
  private loading: Promise<void> | null = null;
  private chain: Promise<unknown> = Promise.resolve();
  readonly conversations: AgentChatConversationStore;
  readonly attachments: AgentChatAttachmentStore;

  // 에이전트 설정(PC main 의 메모리 값과 같은 역할 — 「권한 무시」는 파일에 auto 로 적고 메모리에만 든다)
  private settingsValue: AgentSettings = { ...DEFAULT_AGENT_SETTINGS };
  private settingsLoading: Promise<void> | null = null;
  private settingsChain: Promise<unknown> = Promise.resolve();

  // 스트리밍 조각: 구독 하나 + requestId → 콜백 표(요청이 끝나면 표에서 빼고, 표가 비면 구독을 푼다 — electronBackend 와 같은 수명)
  private chunkHandlers = new Map<string, (text: string) => void>();
  private chunkListener: Promise<PluginListenerHandle | null> | null = null;
  private chunkToken: object | null = null;

  constructor(
    private readonly plugin: AgentChatPluginType,
    private readonly deps: AndroidAgentChatDeps = {},
  ) {
    this.conversations = new AgentChatConversationStore({
      dir: () => AGENT_CHAT_CONVERSATION_DIR,
      join: joinPluginPath,
      io: androidConversationIo(plugin),
      log: deps.log,
    });
    this.attachments = new AgentChatAttachmentStore({
      dir: () => AGENT_CHAT_ATTACHMENT_DIR,
      join: joinPluginPath,
      io: androidAttachmentIo(plugin),
      log: deps.log,
    });
  }

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.chain.then(fn, fn);
    this.chain = next.catch(() => undefined);
    return next;
  }

  /** 처음 부를 때 네이티브에서 읽는다. 읽기에 실패하면 다음에 다시 읽는다(빈 상태로 덮어쓰지 않게 — 그러면 네이티브가 키를 모두 버린다). */
  private load(): Promise<void> {
    if (!this.loading) {
      const loading = (async () => {
        const res = await this.plugin.loadState();
        const text = typeof res?.data === 'string' ? res.data : null;
        let data: AgentChatStoreData = EMPTY_AGENT_CHAT_DATA;
        if (text !== null) {
          // 맡긴 글에는 키가 없다 — decode 의 keys 는 쓰지 않는다
          const decoded = decodeAgentChatFile(text);
          if (decoded.corrupted) this.deps.log?.warn('[agentChat] 프로필 글 일부를 읽지 못했습니다');
          data = decoded.data;
        }
        this.data = data;
        this.keys = cleanKeys(res?.keys, data);
      })();
      this.loading = loading;
      loading.catch(() => {
        if (this.loading === loading) this.loading = null;
      });
    }
    return this.loading;
  }

  private currentState(): AgentChatState {
    const keys = this.keys;
    return toAgentChatState(this.data, (id) => keys[id] === true, 'encrypted');
  }

  /** 네이티브에 맡기고 성공하면 갈아 끼운다. 실패하면 옛 상태 그대로 던진다. */
  private async commit(
    data: AgentChatStoreData,
    keyChange: { setKeys?: Record<string, string>; clearKeys?: string[] } = {},
  ): Promise<void> {
    let res: { keys: Record<string, boolean> } | undefined;
    try {
      res = await this.plugin.saveState({
        data: encodeAgentChatFile(data, {}),
        profiles: data.profiles.map(bindingOf),
        ...(keyChange.setKeys ? { setKeys: keyChange.setKeys } : {}),
        ...(keyChange.clearKeys?.length ? { clearKeys: keyChange.clearKeys } : {}),
      });
    } catch {
      this.deps.log?.warn('[agentChat] 프로필 저장 실패');
      throw new Error(ANDROID_AGENT_CHAT_SAVE_ERROR);
    }
    this.data = data;
    this.keys = cleanKeys(res?.keys, data);
  }

  async state(): Promise<AgentChatState> {
    await this.load();
    return this.currentState();
  }

  saveProfile(input: AgentChatProfileInput): Promise<AgentChatSaveResult> {
    return this.serial(async () => {
      await this.load();
      const res = applySaveProfile(this.data, input, {
        hasKey: (id) => this.keys[id] === true,
        newId: this.deps.newId ?? defaultNewId,
      });
      if (!res.ok) return { ok: false, reason: res.reason };
      const { keyAction, profileId } = res;
      // 키 평문은 이 호출의 인자로만 건너간다(어느 칸에도 남기지 않는다)
      await this.commit(
        res.data,
        keyAction.kind === 'set'
          ? { setKeys: { [profileId]: keyAction.apiKey } }
          : keyAction.kind === 'clear'
            ? { clearKeys: [profileId] }
            : {},
      );
      return { ok: true, state: this.currentState(), profileId, keyCleared: res.keyCleared };
    });
  }

  deleteProfile(id: string): Promise<AgentChatState> {
    return this.serial(async () => {
      await this.load();
      const res = applyDeleteProfile(this.data, id);
      if (res.removed) await this.commit(res.data, { clearKeys: [id] });
      return this.currentState();
    });
  }

  setActive(id: string): Promise<AgentChatState> {
    return this.serial(async () => {
      await this.load();
      const next = applySetActive(this.data, id);
      if (next && next.activeId !== this.data.activeId) await this.commit(next);
      return this.currentState();
    });
  }

  /** 지시문 저장 — 받을 수 없는 입력·쓰기 실패면 null(쓰기 실패여도 옛 상태 그대로). */
  saveInstructions(input: AgentChatInstructionsInput): Promise<AgentChatState | null> {
    return this.serial(async () => {
      await this.load();
      const next = applySaveInstructions(this.data, input);
      if (!next) return null;
      try {
        await this.commit(next);
      } catch {
        return null;
      }
      return this.currentState();
    });
  }

  private async watchChunks(requestId: string, onChunk: (text: string) => void): Promise<() => void> {
    this.chunkHandlers.set(requestId, onChunk);
    if (!this.chunkListener) {
      // 옛 구독이 늦게 풀리는 동안 조각이 두 번 가지 않게, 지금 구독만 넘긴다
      const token = {};
      this.chunkToken = token;
      this.chunkListener = this.plugin
        .addListener('streamChunk', (chunk) => {
          if (this.chunkToken !== token) return;
          if (!chunk || typeof chunk.requestId !== 'string' || typeof chunk.text !== 'string') return;
          this.chunkHandlers.get(chunk.requestId)?.(chunk.text);
        })
        .catch(() => null);
    }
    // 요청을 보내기 전에 구독이 서 있어야 첫 조각을 놓치지 않는다
    await this.chunkListener;
    return () => {
      if (this.chunkHandlers.get(requestId) === onChunk) this.chunkHandlers.delete(requestId);
      if (this.chunkHandlers.size === 0 && this.chunkListener) {
        const listener = this.chunkListener;
        this.chunkListener = null;
        this.chunkToken = null;
        listener.then((h) => h?.remove()).catch(() => undefined);
      }
    };
  }

  /** 주소는 없다 — 네이티브가 저장된 묶음으로만 계산한다. 실패도 결과로 답한다. */
  async request(req: AgentChatRequest, onChunk?: (text: string) => void): Promise<AgentChatResponse> {
    const stop = onChunk && req?.stream ? await this.watchChunks(req.requestId, onChunk) : null;
    try {
      return await this.plugin.request({
        requestId: req.requestId,
        profileId: req.profileId,
        body: req.body,
        ...(req.headers ? { headers: req.headers } : {}),
        ...(req.timeoutMs !== undefined ? { timeoutMs: req.timeoutMs } : {}),
        ...(req.stream !== undefined ? { stream: req.stream } : {}),
      });
    } catch {
      return { ok: false, reason: 'network', message: TRANSPORT_FAILED };
    } finally {
      stop?.();
    }
  }

  async models(req: AgentChatModelsRequest): Promise<AgentChatResponse> {
    try {
      return await this.plugin.models({
        requestId: req.requestId,
        provider: req.provider,
        baseUrl: req.baseUrl,
        ...(req.profileId !== undefined ? { profileId: req.profileId } : {}),
        ...(req.apiKey !== undefined ? { apiKey: req.apiKey } : {}),
      });
    } catch {
      return { ok: false, reason: 'network', message: TRANSPORT_FAILED };
    }
  }

  async cancel(requestId: string): Promise<void> {
    try {
      await this.plugin.cancel({ requestId });
    } catch {
      // 이미 끝난 요청 등 — 할 일 없음
    }
  }

  // ── 대화·붙인 이미지(PC ipc.ts 와 같은 규칙: 대화가 지워지면 그 대화의 원본 폴더도 지운다) ──

  conversationList(): Promise<AgentChatConversationMeta[]> {
    return this.conversations.list();
  }

  conversationLoad(id: string): Promise<AgentChatConversationLoaded | null> {
    return this.conversations.load(id);
  }

  async conversationSave(input: AgentChatConversationSave): Promise<AgentChatConversationSaveResult> {
    const res = await this.conversations.save(input);
    // 상한을 넘어 정리된 대화의 원본도 지운다
    if (res.ok) for (const id of res.removed) await this.attachments.removeConversation(id);
    return res;
  }

  async conversationDelete(id: string): Promise<AgentChatConversationMeta[] | null> {
    const list = await this.conversations.delete(id);
    if (list !== null) await this.attachments.removeConversation(id);
    return list;
  }

  attachmentSave(input: AgentChatAttachmentSave): Promise<boolean> {
    return this.attachments.save(input);
  }

  attachmentLoad(conversationId: string, index: number): Promise<AgentChatAttachmentLoaded | null> {
    return this.attachments.load({ conversationId, index });
  }

  attachmentCopy(from: string, to: string): Promise<boolean> {
    return this.attachments.copy({ from, to });
  }

  // ── 에이전트 설정(files/agent-settings.json — PC 와 같은 글, 같은 검사) ──

  private loadSettings(): Promise<void> {
    if (!this.settingsLoading) {
      this.settingsLoading = (async () => {
        let text: string | null = null;
        try {
          text = (await this.plugin.fileReadText({ path: AGENT_SETTINGS_FILE }))?.text ?? null;
        } catch {
          // 읽기 오류도 처음 값으로(PC 와 같이 앱을 막지 않음)
          this.deps.log?.warn('[agent] 에이전트 설정 파일을 읽지 못해 처음 값으로 씁니다');
          return;
        }
        if (text === null) return;
        const decoded = decodeAgentSettings(text);
        if (decoded.corrupted) this.deps.log?.warn('[agent] 에이전트 설정 파일의 값을 읽지 못해 처음 값으로 씁니다');
        this.settingsValue = decoded.settings;
      })();
    }
    return this.settingsLoading;
  }

  async settings(): Promise<AgentSettings> {
    await this.loadSettings();
    return { ...this.settingsValue };
  }

  /** 모르는 칸·고를 수 없는 값은 던진다. 파일에 쓴 뒤에만 메모리 값을 바꾼다(PC main 과 같음). */
  setSettings(patch: AgentSettingsPatch): Promise<AgentSettings> {
    const run = async (): Promise<AgentSettings> => {
      await this.loadSettings();
      const next = applyAgentSettingsPatch(this.settingsValue, patch);
      if (!next) throw new Error(SETTINGS_INVALID);
      if (!this.settingsValue.automationId || next.automationId) {
        await this.plugin.fileWriteText({ path: AGENT_SETTINGS_FILE, text: encodeAgentSettings(next) });
      }
      this.settingsValue = next;
      return { ...this.settingsValue };
    };
    const next = this.settingsChain.then(run, run);
    this.settingsChain = next.catch(() => undefined);
    return next;
  }
}

let instance: Promise<AndroidAgentChat | null> | null = null;

/** 이 기기에서 쓸 수 있으면 서비스, 아니면(Android 6 미만·플러그인 없음) null. 판정은 한 번만 한다. */
export function androidAgentChat(): Promise<AndroidAgentChat | null> {
  if (!instance) {
    instance = (async () => {
      const plugin = registerPlugin<AgentChatPluginType>('AgentChat');
      try {
        const status = await plugin.status();
        if (status?.available !== true) return null;
      } catch {
        return null;
      }
      return new AndroidAgentChat(plugin, { log: console });
    })();
  }
  return instance;
}
