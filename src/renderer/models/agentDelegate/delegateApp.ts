// 기능 안의 「AI에게 맡기기」 — 앱에 하나 있는 실행기. 화면은 이 객체만 부른다(형식은 types.ts).
// 실행기 본체는 delegateRunner.ts(의존성 주입). 여기서는 앱 안 대화와 같은 전송·같은 관문·같은 되돌리기에 붙인다.

import { makeObservable, observable, runInAction } from 'mobx';
import { backend, backgroundKeepAliveService } from '..';
import { appState } from '../AppService';
import { onAgentApplied } from '../agentActivityApp';
import { flushSceneFieldEdit } from '../sceneFieldUndo';
import type { Session } from '../types';
import { undoService } from '../undoService';
import { agentChatSession } from '../agentChat/chatApp';
import { createInAppToolRunner, inAppToolDefs } from '../agentChat/toolRunner';
import type { InAppToolRunner } from '../agentChat/toolRunner';
import { agentRuntimeDeps } from '../agent/agentRuntime';
import type { AgentSceneRef } from '../agent/agentActions';
import { draftRegistry } from './draftRegistry';
import type { FieldTarget } from './fieldJob';
import { createDelegateRunner } from './delegateRunner';
import type { DelegateRunner } from './delegateRunner';
import type { AgentDelegateApi, DelegateAvailability, DelegateResult, DelegateTarget } from './types';

let toolRunner: InAppToolRunner | null = null;
let runner: DelegateRunner | null = null;

// 이 호출만 편집 창과 입력을 인계한다. 다른 도구와 대화의 권한 모드는 건드리지 않는다.
function fieldDeps(field: FieldTarget, signal: AbortSignal) {
  const deps = agentRuntimeDeps();
  const writer = deps.writer;
  if (!writer) return deps;
  const other = (s: AgentSceneRef) => s.type !== field.scene?.type || s.name !== field.scene?.name;
  const active = () => !signal.aborted && appState.curSession === field.session && !agentChatSession.running && field.current();
  return {
    ...deps,
    getSession: () => active() ? deps.getSession() : undefined,
    writer: {
      ...writer,
      readiness: async () => {
        const ready = await writer.readiness();
        return { ...ready, editingScenes: ready.editingScenes.filter(other) };
      },
      editingScenesNow: () => writer.editingScenesNow().filter(other),
      humanEditOwner: () => {
        const owner = writer.humanEditOwner();
        if ((owner.kind === field.input && owner.kind !== 'scene') || (owner.kind === 'scene' && !other(owner))) {
          writer.settleHumanEdit?.();
          return { kind: 'none' as const };
        }
        return owner;
      },
    },
  };
}

function appRunner(): DelegateRunner {
  if (!runner) {
    runner = createDelegateRunner({
      chatState: () => backend.agentChatState(),
      readSettings: () => backend.agentSettings(),
      transport: (req, onChunk) => backend.agentChatRequest(req, onChunk),
      cancelTransport: (requestId) => backend.agentChatCancel(requestId),
      // 대화와 같은 관문(handleAgentToolCall). 첨부 이미지는 없다(맡기기는 글만).
      runTool: (name, args, signal, field) => {
        if (field) {
          const run = createInAppToolRunner({
            getDeps: () => fieldDeps(field, signal),
            ...(field.draft ? { registry: draftRegistry(field) } : {}),
          });
          return run(name, args, signal);
        }
        if (!toolRunner) toolRunner = createInAppToolRunner();
        return toolRunner(name, args, signal);
      },
      toolDefs: () => inAppToolDefs(),
      chatRunning: () => agentChatSession.running,
      curSession: () => appState.curSession,
      subscribeApplied: (listener) => onAgentApplied(listener),
      undo: {
        reader: undoService,
        curSession: () => appState.curSession,
        flushEdit: () => {
          flushSceneFieldEdit();
        },
        undo: (session) => undoService.undo(session as Session | undefined),
      },
      // 모바일: 도는 동안 백그라운드 동결을 막는다(대화와 같은 장치 — PC 에서는 아무것도 하지 않는다)
      keepAwake: {
        acquire: () => backgroundKeepAliveService.acquireHold(),
        release: () => backgroundKeepAliveService.releaseHold(),
      },
    });
  }
  return runner;
}

class AgentDelegateApp implements AgentDelegateApi {
  supported = false;

  constructor() {
    makeObservable(this, { supported: observable });
  }

  // 화면이 함수만 떼어 넘겨도 되게 화살표 칸으로 둔다
  refresh = async (): Promise<void> => {
    let ok = false;
    try {
      ok = (await backend.agentChatState()) !== null;
    } catch {
      ok = false;
    }
    runInAction(() => {
      this.supported = ok;
    });
  };

  availability = (): Promise<DelegateAvailability> => appRunner().availability();

  run = (target: DelegateTarget, instruction: string, signal?: AbortSignal): Promise<DelegateResult> =>
    appRunner().run(target, instruction, signal);

  undo = (result: DelegateResult): Promise<{ ok: boolean; message: string }> => appRunner().undo(result);
}

export const agentDelegate: AgentDelegateApi = new AgentDelegateApp();
