// 앱 안 대화 — 실제 앱에 붙인 대화 한 개와 두 화면(대화형 탭·위젯형 창)의 상태(창 하나에 하나).
// 두 화면은 같은 대화를 본다. 위젯형 창은 대화상자 스택(appState.dialogs)에 올리지 않는다 —
// 올리면 에이전트의 확인 창이 늘 「다른 창이 떠 있음」으로 막힌다.

import { makeAutoObservable, reaction, runInAction } from 'mobx';
import { backend, backgroundKeepAliveService, gameService, isMobile, taskQueueService } from '..';
import { recoveryReview, recoverySnapshot, type AutomationRecovery } from './recovery';
import { agentJobsPort } from '../agentJobsApp';
import { AUTOMATION_NOTE, createAutomation, withAutomationTools } from './automation';
import { watchAutomation } from './automationEvents';
import { appState } from '../AppService';
import { onAgentApplied } from '../agentActivityApp';
import { readChatAttachmentForAgent } from '../agentImageAttachApp';
import { flushSceneFieldEdit } from '../sceneFieldUndo';
import type { Session } from '../types';
import { undoService } from '../undoService';
import { withAttachmentReader } from '../agent/agentChatAttachment';
import type { AgentToolImageContent, AgentToolResult } from '../agent/agentEndpoint';
import { agentRuntimeDeps } from '../agent/agentRuntime';
import type { AgentChatProfile, AgentChatState } from '../../../shared/agentChat';
import { isAgentFullPermissionMode } from '../../../shared/agentSettings';
import type { AgentPermissionMode, AgentSettings } from '../../../shared/agentSettings';
import { AgentChatSession } from './chatSession';
import { buildTurnRequest, parseTurnResponse, userTextMessage } from './providers';
import { buildInAppSystemPrompt } from './systemPrompt';
import { createInAppToolRunner, inAppToolDefs, InAppToolRunner } from './toolRunner';

export function activeAgentChatProfile(state: AgentChatState | null): AgentChatProfile | null {
  if (!state || !state.activeId) return null;
  return state.profiles.find((p) => p.id === state.activeId) ?? null;
}

let runner: InAppToolRunner | null = null;
// 저장본의 누적 장수를 구분할 표식. 자동화 권한과 무관하며 앱을 다시 열면 달라진다.
const usageOrigin = Date.now().toString(36);

// 대화가 먼저 끝나도 생성은 계속된다. 모델이나 프로젝트 객체를 붙잡지 않고 원래 작업의 기록만 갱신한다.
function followGeneration(id: number, saved: AutomationRecovery, publish: (state: AutomationRecovery) => void) {
  const { jobId, usageKey } = saved;
  if (!jobId || !usageKey) return;
  const project = { name: saved.project, id: saved.projectId };
  const job = () => agentJobsPort.get(jobId);
  if (job()?.generation?.().project !== project.name) return;
  let state = saved;
  const refresh = () => {
    const usage = taskQueueService.automationUsageSnapshot(id, usageKey);
    const next = recoverySnapshot(agentJobsPort, project, usage, jobId);
    if (next.used < state.used) {
      next.used = state.used;
      next.usageParts = state.usageParts;
    }
    state = next;
    return state;
  };
  const pending = job()?.status === 'running';
  if (pending) {
    let last = Date.now();
    const update = () => {
      const record = job();
      const done = record?.status !== 'running';
      if (done) taskQueueService.removeEventListener('progress', update);
      if (!record || (!done && Date.now() - last < 30000 && record.generation?.().phase === 'running')) return;
      last = Date.now();
      const previous = state;
      if (JSON.stringify(refresh()) !== JSON.stringify(previous)) publish(state);
    };
    taskQueueService.addEventListener('progress', update);
  }
  return { state: refresh(), pending };
}

/** 도구 줄에 담는 작은 미리보기의 긴 변(px) */
const TOOL_THUMB_PX = 160;

/** 결과 그림 하나를 작은 JPEG 미리보기(data URL)로 줄인다. 그리지 못하면 null(미리보기 없이 간다). */
async function toolImageThumb(image: AgentToolImageContent): Promise<string | null> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') return null;
  const img = new Image();
  img.src = `data:${image.mimeType};base64,${image.data}`;
  await img.decode();
  const longSide = Math.max(img.naturalWidth, img.naturalHeight);
  if (!longSide) return null;
  const scale = Math.min(1, TOOL_THUMB_PX / longSide);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.72);
}

export const agentChatSession = new AgentChatSession({
  activeProfile: async () => activeAgentChatProfile(await backend.agentChatState()),
  transport: (req, onChunk) => backend.agentChatRequest(req, onChunk),
  cancelTransport: (requestId) => backend.agentChatCancel(requestId),
  runTool: (name, args, signal): Promise<AgentToolResult> => {
    // 이 대화에 붙인 이미지를 도구가 읽을 수 있게 덧댄다(앱 안 대화에서만 — MCP 연결의 호출에는 없다)
    if (!runner) {
      runner = createInAppToolRunner({
        getDeps: () =>
          withAttachmentReader(agentRuntimeDeps(), (index, maxBytes) =>
            readChatAttachmentForAgent(() => agentChatSession.readAttachment(index), maxBytes),
          ),
      });
    }
    return runner(name, args, signal);
  },
  tools: () => inAppToolDefs(),
  review(saved) {
    const project = appState.curSession;
    return recoveryReview(saved, project, file => {
      const scene = project?.getScene(file.type, file.scene);
      return project && scene ? gameService.getOutputs(project, scene) : [];
    });
  },
  async automation(signal, progress, persist, onProjectChange) {
    const initial = appState.curSession;
    const settings = await backend.agentSettings();
    const id = settings?.automationId;
    if (!id || signal.aborted) return;
    if (initial !== appState.curSession) {
      onProjectChange();
      return;
    }
    const active = async () => (await backend.agentSettings())?.automationId === id;
    let savedAt = 0;
    let previous = '';
    const usageKey = `${usageOrigin}-${id}`;
    const snapshot = (jobId?: string) => recoverySnapshot(agentJobsPort, appState.curSession,
      taskQueueService.automationUsageSnapshot(id, usageKey), jobId);
    const turn = createAutomation({
      signal, progress, active, run: this.runTool, jobs: agentJobsPort, queueDeps: agentRuntimeDeps,
      checkpoint: async (jobId, periodic) => {
        if (periodic && Date.now() - savedAt < 30000) return true;
        savedAt = Date.now();
        const state = snapshot(jobId);
        const fingerprint = JSON.stringify(state);
        if (previous === fingerprint) return true;
        if (!(await persist(state))) return false;
        previous = fingerprint;
        return true;
      },
      generationIssue: () => {
        const state = taskQueueService.agentRunState(id);
        if (state.running && state.automationId !== id) return '다른 생성이 진행 중입니다.';
        if (settings.automationLimit && state.used >= settings.automationLimit) return '자동화 생성 한도를 모두 사용했습니다.';
        return undefined;
      },
      project: () => appState.curSession, projectName: () => appState.curSession?.name,
    });
    // 설정·쓰기 잠금 조회 도중의 전환도 실행 관문의 취소 신호로 전달한다.
    const unwatchProject = reaction(() => appState.curSession, () => {
      if (!turn.checkProject()) onProjectChange();
    });
    const onStop = () => {
      if (taskQueueService.pendingImageCount()) turn.blockGeneration();
    };
    let watching = true;
    const unwatch = watchAutomation(() => {
      void active().catch(() => false).then(ok => {
        if (!ok && !signal.aborted && watching) agentChatSession.stop();
      });
    });
    taskQueueService.addEventListener('stop', onStop);
    return {
      ...turn, note: AUTOMATION_NOTE, tools: withAutomationTools,
      snapshot,
      restore: saved => taskQueueService.restoreAutomationUsage(id, usageKey, saved),
      follow: (saved, publish) => followGeneration(id, saved, publish),
      dispose() {
        watching = false;
        unwatchProject();
        unwatch();
        taskQueueService.removeEventListener('stop', onStop);
      },
    };
  },
  // 지시문(추가 지시·고친 안내문)은 턴마다 지금 설정을 읽는다 — 읽지 못하면 기본 안내문
  system: async () => {
    let state: AgentChatState | null = null;
    try {
      state = await backend.agentChatState();
    } catch {
      state = null;
    }
    // 플랫폼은 도구 실행기(toolRunner currentAgentPlatform)와 같은 판정
    return buildInAppSystemPrompt(state?.instructions, isMobile ? 'android' : 'desktop');
  },
  store: {
    list: () => backend.agentChatConversationList(),
    load: (id) => backend.agentChatConversationLoad(id),
    save: (input) => backend.agentChatConversationSave(input),
    remove: (id) => backend.agentChatConversationDelete(id),
  },
  undo: {
    subscribe: (listener) => onAgentApplied(listener),
    reader: undoService,
    curSession: () => appState.curSession,
    flushEdit: () => {
      flushSceneFieldEdit();
    },
    undo: (session) => undoService.undo(session as Session | undefined),
    touch: () => undoService.version,
  },
  attachments: {
    save: (input) => backend.agentChatAttachmentSave(input),
    load: (conversationId, index) => backend.agentChatAttachmentLoad(conversationId, index),
    copy: (from, to) => backend.agentChatAttachmentCopy(from, to),
  },
  thumbnail: toolImageThumb,
  // 모바일: 턴 동안 백그라운드 동결을 막는다(무음 오디오 유지 — PC 에서는 아무것도 하지 않는다)
  keepAwake: {
    acquire: () => backgroundKeepAliveService.acquireHold(),
    release: () => backgroundKeepAliveService.releaseHold(),
  },
});

class AgentChatWindowState {
  /** 위젯형 창이 열려 있다(「에이전트」 탭이 보이는 동안에는 열려 있어도 그리지 않는다) */
  open = false;
  minimized = false;
  /** 「에이전트」 탭이 지금 보인다 */
  tabActive = false;
  /** 「에이전트」 탭을 여는 함수 — 탭이 있을 때만 App 이 넣는다(없으면 위젯의 「탭으로」를 내지 않는다) */
  private tabOpener: (() => void) | null = null;

  constructor() {
    makeAutoObservable(this);
  }

  get canOpenTab(): boolean {
    return this.tabOpener !== null;
  }

  setTabActive(value: boolean): void {
    this.tabActive = value;
  }

  setTabOpener(opener: (() => void) | null): void {
    this.tabOpener = opener;
  }

  /** 위젯을 닫고 「에이전트」 탭에서 이어 간다 */
  toTab(): void {
    const opener = this.tabOpener;
    if (!opener) return;
    this.open = false;
    opener();
  }

  show(): void {
    this.open = true;
    this.minimized = false;
    // 저장된 대화 목록을 읽어 둔다(저장 기능이 없으면 null 로 남아 「목록」 버튼이 보이지 않는다)
    void agentChatSession.refreshConversations();
  }

  close(): void {
    this.open = false;
  }

  setMinimized(value: boolean): void {
    this.minimized = value;
  }
}

export const agentChatWindow = new AgentChatWindowState();

/**
 * 입력 칸 아래 줄이 보이는 것 — 프로필 목록·지금 쓰는 프로필과 에이전트 설정(권한 모드, 「생성 맡기기」).
 * 값의 주인은 main 이다(환경설정 「에이전트」 탭과 같은 저장을 탄다). 여기서는 읽어 온 사본만 들고,
 * 바꾸기는 프로필 고르기와 권한 모드까지만 한다 — 「생성 맡기기」는 경고 확인이 있는 환경설정에서만 바꾼다.
 */
class AgentChatControlsState {
  profiles: AgentChatProfile[] = [];
  activeId: string | null = null;
  /** null = 아직 읽지 못했거나 설정 기능 없음(권한 모드 고르기를 내지 않는다) */
  settings: AgentSettings | null = null;
  busy = false;

  constructor() {
    makeAutoObservable(this);
  }

  /** 「생성 맡기기」가 실제로 통하는 상태인가(스위치가 켜져 있고 권한 모드가 「전체 허용」) */
  get generationOn(): boolean {
    return !!this.settings && this.settings.generationStart === true && isAgentFullPermissionMode(this.settings.permissionMode);
  }

  /** 지금 값을 다시 읽는다(환경설정에서 바꾼 것이 보이게). 읽지 못한 쪽은 전 값을 둔다. */
  async refresh(): Promise<void> {
    const [state, settings] = await Promise.all([
      Promise.resolve()
        .then(() => backend.agentChatState())
        .catch(() => undefined),
      Promise.resolve()
        .then(() => backend.agentSettings())
        .catch(() => undefined),
    ]);
    runInAction(() => {
      if (state) {
        this.profiles = state.profiles;
        this.activeId = state.activeId;
      }
      if (settings !== undefined) this.settings = settings ?? null;
    });
  }

  /** 쓸 프로필을 바꾼다. 실패하면 false(값은 그대로). */
  async setActiveProfile(id: string): Promise<boolean> {
    if (this.busy || id === this.activeId) return false;
    this.busy = true;
    try {
      const next = await backend.agentChatSetActive(id);
      if (!next) return false;
      runInAction(() => {
        this.profiles = next.profiles;
        this.activeId = next.activeId;
      });
      return next.activeId === id;
    } catch {
      return false;
    } finally {
      runInAction(() => {
        this.busy = false;
      });
    }
  }

  /** 권한 모드를 바꾼다. 실패하면 false(값은 그대로). */
  async setPermissionMode(mode: AgentPermissionMode): Promise<boolean> {
    if (this.busy || !this.settings || mode === this.settings.permissionMode) return false;
    this.busy = true;
    try {
      const saved = await backend.agentSetSettings({ permissionMode: mode });
      if (!saved) return false;
      runInAction(() => {
        this.settings = saved;
      });
      return true;
    } catch {
      return false;
    } finally {
      runInAction(() => {
        this.busy = false;
      });
    }
  }
}

export const agentChatControls = new AgentChatControlsState();

export type AgentChatPingResult = { ok: true; text: string } | { ok: false; message: string };

/**
 * 연결 확인 — 도구 없이 짧은 글 하나를 보내 답이 오는지 본다(토큰을 조금 쓴다).
 * 키·주소는 다리가 붙이므로 여기서는 프로필 id 만 넘긴다.
 */
export async function pingAgentChatProfile(profile: AgentChatProfile): Promise<AgentChatPingResult> {
  const { headers, body } = buildTurnRequest(profile.provider, {
    model: profile.model,
    system: '',
    messages: [userTextMessage(profile.provider, 'Reply with the single word: ok')],
    tools: [],
    // 추론이 기본으로 켜진 모델은 추론에 토큰을 먼저 쓴다 — 답 한 낱말이 나올 만큼은 준다
    tuning: { maxTokens: 512 },
  });
  const res = await backend.agentChatRequest({
    requestId: `ping-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    profileId: profile.id,
    headers,
    body,
    timeoutMs: 60_000,
  });
  if (!res.ok) return { ok: false, message: res.message };
  try {
    const parsed = parseTurnResponse(profile.provider, res.status, res.body);
    return { ok: true, text: parsed.text.trim().slice(0, 80) };
  } catch (e: any) {
    return { ok: false, message: e?.message || String(e) };
  }
}
