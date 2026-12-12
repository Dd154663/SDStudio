// 묶음 4 파트 4 — 에이전트 예약 도구(queue_edit)·읽기 칸이 큐를 만지는 유일한 자리. 에이전트 폴더(agent/agentQueueEdit.ts)는
// 이 파일의 agentQueuePort 를 deps.queueOps 로만 받는다(그 폴더는 서비스를 직접 부르지 않는다 — agentGuard 소스 검사).
//
// 사람 예약과 같은 사슬을 탄다:
//  · 생성 씬 = queueWorkflow(session, { 지금 고른 작업 종류, 쓸 사전 세팅 }, scene, count, 스냅숏, 'agent')
//    (사람의 queueScene 이 session.selectedWorkflow 로 부르는 바로 그 함수 — 사전 세팅만 고를 수 있게 직접 부른다)
//  · 변형 씬(I2I·인페인트) = queueScene(session, scene, count, 스냅숏, undefined, 'agent') — 미러는 queueScene 이 'agent' 면 던진다.
//  · 여러 씬은 withProgressBatch 하나로, 생성 설정 스냅숏은 한 번만(사람의 「모두 예약」과 같음).
//  · 사람의 「없는 조각 → 빈 조각 만들기」 확인 창(addSceneToQueue·addScenesToQueue)은 타지 않는다 — 에이전트는 조각을 만들지 않고
//    그 씬을 사유와 함께 뺀다(판정은 에이전트 폴더의 judgeSceneForQueue).
//
// 비용 추정은 비용 판정 모듈(generationCost)에 예약 사슬이 쓰는 것과 같은 값을 넘긴다(bundle4 API 문서의 「아직 예약하지 않은 씬에서
// 사실 만들기」). 부스트(복제) 배수는 TaskQueueService.boostSharesFor 와 같은 판정(isBoostTargetJob → 참여 계정 수 → replicateFactor)을
// 공개된 조각으로 되풀이한다 — 그 함수는 private 이라 큐 파일(파트 3 이 고치는 중)을 건드리지 않으려고. 실제로 들어간 장 수는 예약 뒤
// agentTasks() 의 새 작업 total 로 센다(추정과 다르면 실제 값이 결과에 간다).
//
// 새 NovelAI 요청: 부스트 참여 계정 조회(getParticipants)는 실제로 넣을 때만 — 사람 예약도 addTask 안에서 같은 조회를 하고(5분 캐시),
// 여기서 먼저 부르면 뒤따르는 addTask 는 캐시를 쓴다. 미리보기·비용 읽기·계정 칸은 새 요청을 하지 않는다.

import { imageService, opusUsageService, taskQueueService } from '.';
import { queueScene } from './sceneQueueActions';
import { queueWorkflow } from './TaskQueueService';
import type { GenericScene, Session } from './types';
import type { GenerationSettingsSnapshot } from '../backends/imageGen';
import { classifyGenerationCost, focusSpecForRequest, generationCostFacts, toBoostJobFacts } from './generationCost';
import type { GenerationCostFacts } from './generationCost';
import { isBoostTargetJob, replicateFactor } from './boostMode';
import type { BoostSettings } from './boostMode';
import { RESERVATION_PARTICIPANT_MAX_AGE_MS } from './boostPlanner';
import { resolveVariantSampling } from './variantSampling';
import { focusSpecFromPreset } from './focusedInpaint';
import { lastAnlasBalance } from './anlasBalanceCache';
import { agentQueueHold } from './agentQueueHoldApp';
import type {
  AgentQueueEstimator,
  AgentQueuePort,
  AgentQueueSceneEstimate,
  QueueFilter,
} from './agent/agentQueueEdit';
import type { AgentSceneView, AgentSessionView } from './agent/agentReadTools';

const asSession = (s: AgentSessionView) => s as unknown as Session;
const asScene = (s: AgentSceneView) => s as unknown as GenericScene;

/** 변형 씬의 작업 종류 → 비용 판정의 kind. 미러·모르는 종류는 undefined(예약하지 않는 쪽 — 판정에서 먼저 걸린다). */
function variantKindOf(workflowType: unknown): 'i2i' | 'inpaint' | undefined {
  if (workflowType === 'SDI2I') return 'i2i';
  if (workflowType === 'SDInpaint') return 'inpaint';
  return undefined;
}

/** 씬 하나의 비용 사실 — 예약 사슬이 실행 때 쓰는 값과 같은 자리에서 읽는다. 판정할 수 없으면 던진다. */
function factsOf(
  snapshot: GenerationSettingsSnapshot,
  session: Session,
  scene: GenericScene,
  presetName: string | undefined,
): GenerationCostFacts {
  if (scene.type === 'scene') {
    const flow = session.selectedWorkflow;
    if (!flow) throw new Error('선택한 작업 종류가 없습니다');
    const [, preset, shared] = session.getCommonSetup({ workflowType: flow.workflowType, presetName });
    if (!preset) throw new Error('사전 세팅을 찾지 못했습니다');
    return generationCostFacts({
      kind: 'gen',
      modelVersion: snapshot.modelVersion,
      resolution: (scene as any).resolution,
      resolutionWidth: (scene as any).resolutionWidth,
      resolutionHeight: (scene as any).resolutionHeight,
      steps: preset.steps,
      characterReferences: shared?.characterReferences,
    });
  }
  const workflowType = (scene as any).workflowType;
  const kind = variantKindOf(workflowType);
  if (!kind) throw new Error('예약하지 않는 작업 종류입니다');
  const preset = (scene as any).preset ?? {};
  return generationCostFacts({
    kind,
    modelVersion: snapshot.modelVersion,
    // 변형 씬은 사전 세팅의 덮어쓰기 해상도가 비어 있지 않으면 그것(기본값 '' — SDWorkFlow 의 변형 잡 조립과 같음)
    resolution: preset.overrideResolution ? preset.overrideResolution : (scene as any).resolution,
    resolutionWidth: (scene as any).resolutionWidth,
    resolutionHeight: (scene as any).resolutionHeight,
    // 스텝은 메인 사전 세팅 값(변형 핸들러가 resolveVariantSampling 으로 덮는 값 — 씬 프리셋 값이 아님)
    steps: resolveVariantSampling(session, preset).steps,
    characterReferences: preset.characterReferences,
    ...(kind === 'inpaint'
      ? { focus: focusSpecForRequest({ jobType: 'sd_inpaint', focus: focusSpecFromPreset(preset), workflowType }) }
      : {}),
  });
}

async function openEstimator(opts: { boost: boolean }): Promise<AgentQueueEstimator> {
  const snapshot = await taskQueueService.captureGenerationSnapshot();
  const planner = taskQueueService.boostPlanner;
  let settings: (BoostSettings & { modelVersion?: unknown }) | undefined;
  let participants = 0;
  if (planner) {
    try {
      settings = await planner.getSettings();
      if (opts.boost && settings.mode === 'replicate') {
        const plan = await planner.getParticipants(settings.scope, RESERVATION_PARTICIPANT_MAX_AGE_MS);
        participants = plan.participants.length;
      }
    } catch {
      // 큐도 판정 실패면 배수 없이 예약한다(boostSharesFor 와 같음)
      settings = undefined;
    }
  }
  return {
    estimate(session, scene, presetName): AgentQueueSceneEstimate {
      let facts: GenerationCostFacts;
      try {
        facts = factsOf(snapshot, asSession(session), asScene(scene), presetName);
      } catch (e: any) {
        return { boost: 1, costError: typeof e?.message === 'string' && e.message ? e.message : undefined };
      }
      const cost = classifyGenerationCost(facts);
      let boost = 1;
      let boostUnknown = false;
      if (settings && settings.mode === 'replicate') {
        const target = isBoostTargetJob(toBoostJobFacts(facts), { scope: settings.scope, variantTasks: settings.variantTasks });
        if (target && !opts.boost) boostUnknown = true;
        else boost = replicateFactor(settings, 1 + participants, target);
      }
      return {
        cost: { costClass: cost.costClass, referenceAnlasPerImage: cost.referenceAnlasPerImage, usesAnlas: cost.usesAnlas },
        boost,
        ...(boostUnknown ? { boostUnknown: true } : {}),
      };
    },
    reserve(session, scene, presetName, count): Promise<number> {
      const s = asSession(session);
      const sc = asScene(scene);
      const before = new Set(taskQueueService.agentTasks().map((t) => t.id));
      // 첫 await 전에 예약 함수 호출을 시작한다(호출부의 동기 확인과 사이에 틈이 없게)
      const pending =
        sc.type === 'scene'
          ? queueWorkflow(s, { workflowType: s.selectedWorkflow!.workflowType, presetName }, sc, count, snapshot, 'agent')
          : queueScene(s, sc, count, snapshot, undefined, 'agent');
      return Promise.resolve(pending).then(() =>
        taskQueueService
          .agentTasks()
          .filter((t) => !before.has(t.id) && t.params.scene === sc)
          .reduce((n, t) => n + t.total, 0),
      );
    },
    batch: (run) => taskQueueService.withProgressBatch(run),
  };
}

/** 실제 앱의 큐 창(부를 때마다 같은 함수 묶음 — 상태 없음). */
export const agentQueuePort: AgentQueuePort = {
  isHost: () => taskQueueService.isGenerationHost,
  isRunning: () => taskQueueService.isRunning(),
  remainingTotal: () => {
    const st = taskQueueService.statsAllTasks();
    return Math.max(0, st.total - st.done);
  },
  agentRemaining: () => taskQueueService.agentRemainingImageCount(),
  agentRemainingOf: (session, scene) => taskQueueService.agentRemainingFromScene(asSession(session), asScene(scene)),
  // 사람의 「모두 예약」 거르기(sceneQueueActions.addScenesToQueue)와 같은 식
  matchesFilter: (session, scene, filter: QueueFilter) =>
    filter === 'empty'
      ? imageService.getOutputs(asSession(session), asScene(scene)).length === 0
      : asScene(scene).mains.length === 0,
  begin: openEstimator,
  withdrawAgent: (_session, scenes) => {
    // 빈 목록으로 부르면 큐 쪽은 「에이전트 몫 전부」로 읽으므로 여기서 막는다
    if (scenes.length === 0) return { tasks: 0, images: 0 };
    return taskQueueService.removeAgentTasks(new Set(scenes.map(asScene)));
  },
  account: () => {
    const st = opusUsageService.status;
    return {
      v5Quota: st
        ? {
            ...(st.opusSubscribed !== undefined ? { opusSubscribed: st.opusSubscribed } : {}),
            percent: st.percent,
            ...(st.purchasedPercent !== undefined ? { purchasedPercent: st.purchasedPercent } : {}),
            isNegative: st.isNegative,
            fetchedAt: opusUsageService.fetchedAt,
          }
        : null,
      anlas: lastAnlasBalance(),
    };
  },
  // 시작 도구 묶음 파트 4 — 300장 보류 기준의 앞 몫: 에이전트가 넣었고 사람이 승인하지 않은 작업의 남은 장(total − done)
  unconfirmedAgentRemaining: () =>
    taskQueueService.unconfirmedAgentTaskList().reduce((n, t) => n + Math.max(0, t.total - t.done), 0),
  // 보류함(메모리 전용, 한 번에 한 건 — models/agentQueueHoldApp.ts). 큐는 건드리지 않는다
  hold: (req) => agentQueueHold.hold(req),
  pendingApproval: () => {
    const cur = agentQueueHold.current();
    return cur ? { images: cur.images, scenes: cur.scenes } : null;
  },
};
