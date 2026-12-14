import { v4 } from 'uuid';
import {
  CharacterReference,
  convertResolution,
  ImageAugmentInput,
  ImageGenInput,
  Model,
  ModelVersion,
  NoiseSchedule,
  Resolution,
  Sampling,
} from '../backends/imageGen';
import { CircularQueue } from '../circularQueue';
import {
  backend,
  imageService,
  isMobile,
  localAIService,
  loginService,
  opusUsageService,
  promptService,
  sessionService,
  taskQueueService,
  workFlowService,
} from '.';
import {
  effectiveNaiSteps,
  isOpusFreeEligible,
  isV5ModelVersion,
  naiCapabilitiesOf,
  normalizeModelVersion,
} from '../backends/genVendors/naiModelCapabilities';
import { referencesForModel } from '../backends/genVendors/naiReference';
import { appState } from './AppService';
import {
  AbstractJob,
  AugmentJob,
  UpscaleJob,
  GenericScene,
  InpaintScene,
  Job,
  PromptNode,
  Scene,
  SDAbstractJob,
  SDI2IJob,
  SDInpaintJob,
  SelectedWorkflow,
  Session,
} from './types';
import { sleep } from './util';
import { weightSpacingSendOption } from './promptWeightSpacingFlow';
import { platform } from './platform';
import { pngPathToWebp, PNG_IMAGE_EXT } from './imageFormats';
import { expandPieces, lowerPromptNode, toPARR } from './PromptService';
import { dataUriToBase64 } from './ImageService';
import { prepareMirrorCanvas } from './workflows/SDWorkFlow';
import { getImageDimensions } from '../componenets/BrushTool';
import {
  FocusedInpaintSpec,
  focusedRequestSize,
  remapCharacterCenter,
} from './focusedInpaint';
import {
  focusSpecForRequest,
  generationCostFacts,
  GenerationCostFacts,
  toBoostJobFacts,
} from './generationCost';
import {
  composeFocusedResult,
  FocusedRequest,
  prepareFocusedRequest,
} from './focusedInpaintCanvas';
import {
  normalizeTokenRotateBalance,
  normalizeTokenRotateTarget,
  normalizeTokenRotateWarning,
} from './tokenAutoRotation';
import {
  allowPurchasedRotationFallback,
  canBalanceRotate,
  describeOpusUsage,
  freePercentOf,
  isOpusUsageQuiet,
  needsUrgentRotation,
  OPUS_USAGE_TEXT,
} from './opusUsageRules';
import {
  TaskTimeEstimator,
  TASK_DEFAULT_ESTIMATE,
  FAST_TASK_DEFAULT_ESTIMATE,
  FAST_TASK_TIME_ESTIMATOR_SAMPLE_COUNT,
  TASK_TIME_ESTIMATOR_SAMPLE_COUNT,
  lowerResolution,
  handleNAIDelay,
} from './TaskQueueService';
import { advanceSeedCursor, seedForImageIndex } from './seedSchedule';
import { nextOutputPngPath } from './outputFileName';
import {
  createWorkerDeclinedError,
  createWorkerDropError,
  isWorkerDeclinedError,
  WORKER_POOL_TEXT,
} from './queueWorkerPool';
import {
  BOOST_TEXT,
  BoostJobFacts,
  boostCostClass,
  boostUsageSummary,
  BoostWorkerPolicy,
  canBoostAccountGenerate,
  imageAccountKey,
  isBoostTargetJob,
  needsBoostQuotaCheck,
  recordImageAccount,
  shouldSkipAutoRotation,
} from './boostMode';
import { customNaiApiBaseOf } from '../../shared/naiEndpoints';
import {
  AGENT_RUN_SCOPE_STOP_ERROR,
  agentScopeAllowsQuota,
  agentScopeStopDetail,
} from './agentRunScope';
import type {
  TaskHandler,
  TaskQueueRun,
  TaskAttemptContext,
  CostItem,
  ImageTaskType,
  Task,
  TaskParam,
  TaskInfo,
} from './TaskQueueService';
import {
  isRequestTimeoutError,
  NAI_MAX_TRIES,
  NaiRequestOptions,
  RequestDelaySettings,
  TASK_FAILURE_TEXT,
  throwIfAborted,
} from './requestTiming';

// 큐 시도 문맥 → backend 요청 옵션(호출별 타임아웃·취소 신호). 문맥이 없으면(구 호출부·테스트)
// 옵션을 넘기지 않아 backend 기본값(120초)을 쓴다.
function requestOptions(ctx?: TaskAttemptContext): NaiRequestOptions | undefined {
  return ctx ? { timeoutMs: ctx.requestTimeoutMs, signal: ctx.signal } : undefined;
}

// 사용자 입력 대기는 큐 바깥 타임아웃 측정에서 뺀다(확인이 끝난 뒤부터 다시 잰다).
function waitForUser<T>(ctx: TaskAttemptContext | undefined, fn: () => Promise<T>): Promise<T> {
  return ctx ? ctx.pauseTimeoutWhile(fn) : fn();
}

// 폐기된 시도(바깥 타임아웃)가 backend 저장 직후에 끝난 경우: 방금 쓴 파일을 지우고 결과를
// 버린다(재시도와 겹친 늦은 결과가 씬에 중복 추가되지 않게).
async function discardIfStale(ctx: TaskAttemptContext | undefined, writtenPath: string) {
  if (!ctx?.signal.aborted) return;
  await backend.deleteFile(writtenPath).catch(() => {});
  throwIfAborted(ctx.signal);
}

// Focused inpainting(SPEC §7) 을 이 작업에 적용할지 — 인페인트 잡에 사각형이 있고 미러 씬이 아닐 때만.
// 미러(SDMirror)는 좌우 합성 캔버스 전체가 요청 단위라 영역 개념이 없다(프리셋 키도 없지만 이중으로 막는다).
// 판정 본체는 비용 판정 순수 모듈(generationCost.focusSpecForRequest — 예약 전 씬과 같은 함수), 여기는 작업에서 값을 집어 넘긴다.
export function activeFocusSpec(task: Task): FocusedInpaintSpec | undefined {
  const job = task.params.job as SDInpaintJob;
  return focusSpecForRequest({
    jobType: job?.type,
    focus: job?.focus,
    workflowType: (task.params.scene as InpaintScene | undefined)?.workflowType,
  });
}

export const FOCUSED_COMPOSE_FAILED_TEXT =
  'Focused 합성 실패. 서버 결과 원본을 저장했습니다';

// 생성 완료 처리 (W6 P3). 위임 태스크(호스트에서 실행 중)면 완료를 원 창에 브리지하고
// 호스트 자기 세션은 건드리지 않는다(imageMap 미갱신 → dirty/저장 없음). 로컬 태스크
// (단일 창 포함)는 종전과 동일하게 onComplete + imageMap 갱신을 수행한다.
// accountName(부스트 B2, D8) = 다중 계정 실행에서 이 장을 만든 계정의 프로필 이름 — 앱 내부 씬 데이터(`imageAccounts`)
// 에만 남긴다(이미지 메타·내보내기 파일에는 넣지 않음). 위임이면 원 창이 자기 씬에 남긴다. 토큰은 오지 않는다.
function finishOrBridgeImage(
  task: Task,
  outputFilePath: string,
  replacedPath?: string,
  accountName?: string,
) {
  if (task.params.delegation) {
    backend
      .delegateComplete({
        ...task.params.delegation,
        status: 'ok',
        path: outputFilePath,
        replacedPath,
        ...(accountName ? { accountName } : {}),
      })
      .catch(() => {});
    return;
  }
  if (accountName && task.params.scene) {
    // onAddImage 가 찾는 씬 객체(세션 Map 의 것)에 남긴다 — 씬 저장(ResourceSync)이 함께 저장한다(새 쓰기 경로 없음).
    const scene =
      (task.params.scene.type === 'inpaint'
        ? task.params.session.inpaints?.get(task.params.scene.name)
        : task.params.session.scenes?.get(task.params.scene.name)) ?? task.params.scene;
    scene.imageAccounts = recordImageAccount(
      scene.imageAccounts,
      imageAccountKey(outputFilePath),
      accountName,
    );
  }
  if (replacedPath && task.params.scene) {
    imageService.removeImageReference(
      task.params.session,
      task.params.scene,
      replacedPath,
    );
  }
  if (task.params.onComplete) task.params.onComplete(outputFilePath);
  if (task.params.scene != null) {
    if (task.params.scene.type === 'inpaint') {
      imageService.onAddInPaint(
        task.params.session,
        task.params.scene.name,
        outputFilePath,
      );
    } else {
      imageService.onAddImage(
        task.params.session,
        task.params.scene.name,
        outputFilePath,
      );
    }
  }
}

// Focused 결과 합성: backend 가 저장한 서버 결과를 읽어 원본에 섞고 같은 경로에 덮어쓴다(원자적 쓰기).
// 실패하면 서버 결과 원본을 그대로 두고 알린다. 폐기된 시도면 쓰지 않고 파일을 지운다(discardIfStale).
async function composeFocusedOutput(
  focused: FocusedRequest,
  originalBase64: string,
  outputFilePath: string,
  ctx?: TaskAttemptContext,
) {
  let composed: string | undefined;
  try {
    const raw = dataUriToBase64(await backend.readDataFile(outputFilePath));
    composed = await composeFocusedResult({
      originalBase64,
      resultPngBase64: raw,
      rect: focused.rect,
      rectMask: focused.rectMask,
    });
  } catch (e: any) {
    if (!ctx?.signal.aborted) {
      console.error('Focused 합성 실패(서버 결과 유지):', e?.message || e);
      appState.pushMessage(FOCUSED_COMPOSE_FAILED_TEXT);
    }
  }
  await discardIfStale(ctx, outputFilePath);
  if (!composed) return;
  try {
    await backend.writeDataFile(outputFilePath, composed);
  } catch (e: any) {
    console.error('Focused 합성 저장 실패(서버 결과 유지):', e?.message || e);
    appState.pushMessage(FOCUSED_COMPOSE_FAILED_TEXT);
  }
}

class GenerateImageTaskHandler implements TaskHandler {
  type: ImageTaskType;
  fast: boolean;
  constructor(fast: boolean, type: ImageTaskType) {
    this.fast = fast;
    this.type = type;
  }

  createTimeEstimator() {
    if (this.fast)
      return new TaskTimeEstimator(
        FAST_TASK_TIME_ESTIMATOR_SAMPLE_COUNT,
        FAST_TASK_DEFAULT_ESTIMATE,
      );
    else
      return new TaskTimeEstimator(
        TASK_TIME_ESTIMATOR_SAMPLE_COUNT,
        TASK_DEFAULT_ESTIMATE,
      );
  }

  async handleDelay(
    task: Task,
    numTry: number,
    delay: RequestDelaySettings,
    pendingCount: number,
    shouldStop: () => boolean,
  ): Promise<void> {
    // 편집기 즉시 생성(fast)도 같은 식, 급등만 없음(2026-10-03 T3). 정지하면 대기를 바로 끝낸다(T4).
    await handleNAIDelay(numTry, this.fast, delay, pendingCount, shouldStop);
  }

  // 다른 계정 워커(부스트)가 처리할 수 있는가 — 일반 큐 생성만(빠른 생성은 기본 계정). policy(B2 설정 부스트)가 있으면
  // 대상 판정(boostMode.isBoostTargetJob: 인페인트·I2I·미러는 변형 작업 토글, Anlas 작업은 'anlas' 범위만)까지.
  // A 배수 대상 판정(예약 시점)도 이 함수다. policy 가 없으면(개발 플래그) B1 그대로.
  supportsWorkerAccount(task: Task, policy?: BoostWorkerPolicy): boolean {
    if (this.fast) return false;
    if (!policy) return true;
    return isBoostTargetJob(this.boostFacts(task, policy.fallbackModelVersion), policy);
  }

  // 예약 값으로 계산한 작업 사실(비용 갈래 판정용) — handleTask 의 요청 조립과 같은 해석(해상도·Focused 영역·스텝·
  // 캐릭터 레퍼런스·모델). 실제 요청 직전에는 조립된 값으로 다시 판정한다.
  // 해석 본체는 비용 판정 순수 모듈(generationCost.generationCostFacts — 예약 전 씬도 같은 함수를 지난다). 여기는 작업에서
  // 값을 집어 넘기는 얇은 부분만 남긴다. 씬 해상도는 이 순간의 씬 객체 값(실행 때 다시 읽히는 살아 있는 값)이다.
  costFacts(task: Task, fallbackModelVersion?: unknown): GenerationCostFacts | undefined {
    const job = task.params.job as SDAbstractJob<PromptNode>;
    const scene = task.params.scene;
    if (!job || !scene) return undefined;
    return generationCostFacts({
      kind: this.type,
      fast: this.fast,
      modelVersion: task.params.generationSnapshot?.modelVersion ?? fallbackModelVersion,
      resolution: job.overrideResolution ? job.overrideResolution : (scene.resolution as Resolution),
      resolutionWidth: scene.resolutionWidth,
      resolutionHeight: scene.resolutionHeight,
      focus: this.type === 'inpaint' ? activeFocusSpec(task) : undefined,
      steps: job.steps,
      // 실제로 보낼 레퍼런스(모델 능력·켜짐·경로·보낼 종류) — handleTask·calculateCost 와 같은 함수(referencesForModel)로 센다.
      characterReferences: job.characterReferences,
    });
  }

  boostFacts(task: Task, fallbackModelVersion?: unknown): BoostJobFacts | undefined {
    const facts = this.costFacts(task, fallbackModelVersion);
    return facts ? toBoostJobFacts(facts) : undefined;
  }

  checkTask(task: Task): boolean {
    if (task.params.job.type === 'sd' && this.type === 'gen') {
      return !!task.params.nodelay == !!this.fast;
    }
    if (task.params.job.type === 'sd_inpaint' && this.type === 'inpaint') {
      return !!task.params.nodelay == !!this.fast;
    }
    if (task.params.job.type === 'sd_i2i' && this.type === 'i2i') {
      return !!task.params.nodelay == !!this.fast;
    }
    return false;
  }

  async handleTask(task: Task, run: TaskQueueRun, ctx?: TaskAttemptContext) {
    const job: SDAbstractJob<PromptNode> = task.params
      .job as SDAbstractJob<PromptNode>;
    const config =
      task.params.generationSnapshot ?? (await backend.getConfig());
    let prompt = lowerPromptNode(job.prompt!);
    console.log('lowered prompt: ' + prompt);
    // 같은 ms 의 다른 요청과 이름이 겹치지 않는 단조 증가 타임스탬프(outputFileName, B0).
    const outputFilePath = nextOutputPngPath(task.params.outputPath);
    if (prompt === '') {
      prompt = '1girl';
    }
    if (config.furryMode) {
      prompt = 'fur dataset, ' + prompt;
    }

    // 이 시도를 맡은 워커(부스트 B1). 기본 워커·문맥 없음 = 종전 경로(활성 계정·TOKEN.txt·과금 확인·순회).
    // 다른 계정 워커는 그 토큰으로 생성만 보낸다 — 토큰은 이 지역 변수로만 흐르고 arg·로그·메타에 넣지 않는다.
    const worker = ctx?.worker;
    const accountToken = worker && !worker.isDefault ? worker.token ?? '' : undefined;
    const onDefaultAccount = accountToken === undefined;
    // 이 작업의 모델과 그 능력(바이브·레퍼런스 판정은 능력표 — naiModelCapabilities).
    const curModelVersion = normalizeModelVersion(config.modelVersion);
    const modelCaps = naiCapabilitiesOf(curModelVersion);
    // 바이브를 받지 않는 모델(V5 계열)은 계정과 무관하게 인코딩·불러오기 자체를 건너뛴다(헛 인코딩·활성 계정 토큰 사용 방지).
    const skipVibes = !modelCaps.supportsVibeTransfer;

    // 세션이 변경되면 캐시 초기화
    const currentSessionName = task.params.session.name;
    if (run.lastSessionName !== currentSessionName) {
      run.cachedVibes = new Map();
      run.cachedReferences = new Map();
      run.lastSessionName = currentSessionName;
    }

    // 캐시 초기화 (없는 경우)
    if (!run.cachedVibes) run.cachedVibes = new Map();
    if (!run.cachedReferences) run.cachedReferences = new Map();

    // 바이브 이미지 처리 - 캐싱 적용
    const allVibes = await Promise.all(
      (skipVibes ? [] : job.vibes).map(async (vibe) => {
        const cacheKey = `${vibe.path}:${vibe.info}`;

        // 캐시에서 먼저 확인
        if (run.cachedVibes!.has(cacheKey)) {
          const cached = run.cachedVibes!.get(cacheKey)!;
          return {
            image: cached.image,
            info: vibe.info,
            strength: vibe.strength,
          };
        }

        try {
          // 캐시에 없으면 로딩
          const isEncoded = await imageService.checkEncodedVibeImage(
            task.params.session,
            vibe.path,
            vibe.info,
          );
          if (!isEncoded) {
            // 바이브 인코딩은 활성 계정 토큰을 쓰므로 기본 워커만 한다 — 다른 계정 워커는 이 작업을 기본 계정에 넘긴다.
            if (!onDefaultAccount) throw createWorkerDeclinedError(WORKER_POOL_TEXT.declined);
            await imageService.encodeVibeImage(
              task.params.session,
              vibe.path,
              vibe.info,
              requestOptions(ctx),
            );
          }
          let encoded =
            (await imageService.fetchEncodedVibeImage(
              task.params.session,
              vibe.path,
              vibe.info,
            )) || '';
          encoded = dataUriToBase64(encoded);

          if (!encoded) {
            console.warn(`바이브 이미지 인코딩 실패 (파일 손상 가능): ${vibe.path}`);
            appState.pushMessage(`바이브 이미지를 불러올 수 없습니다 (${vibe.path}). 이미지를 다시 첨부해주세요.`);
            return null;
          }

          // 캐시에 저장
          run.cachedVibes!.set(cacheKey, {
            image: encoded,
            info: vibe.info,
            strength: vibe.strength,
          });

          return {
            image: encoded,
            info: vibe.info,
            strength: vibe.strength,
          };
        } catch (e: any) {
          // 기본 계정에 넘기는 신호는 그대로 큐까지 올린다(손상 바이브로 보고 빼지 않는다).
          if (isWorkerDeclinedError(e)) throw e;
          // 폐기된 시도면 안내 없이 그대로 끝낸다(새 시도가 다시 인코딩한다).
          throwIfAborted(ctx?.signal);
          console.warn(`바이브 이미지 처리 오류 (${vibe.path}):`, e);
          appState.pushMessage(`바이브 이미지 처리 실패 (${vibe.path}). 이미지를 다시 첨부해주세요.`);
          return null;
        }
      }),
    );
    // 손상된 바이브 제외하고 정상 바이브만 사용
    const vibes = allVibes.filter(
      (v): v is { image: string; info: number; strength: number } =>
        v !== null && !!v.image && v.image.length > 0,
    );

    // 캐릭터 레퍼런스 이미지 처리 - 캐싱 적용
    // 이 모델로 실제 보낼 것만 읽고 손질한다(지원하지 않는 모델이면 파일을 읽지도 않음). 손질 방식은 능력표 —
    // 'letterbox'(V4.5: 저장된 검정 여백 그대로 JPEG 재인코딩) / 'bucket'(V5: 여백을 잘라 V5 크기 표에 맞춤).
    let references: CharacterReference[] = [];
    const sendReferences = referencesForModel(job.characterReferences, curModelVersion);
    if (sendReferences.length) {
      const preprocess = modelCaps.referencePreprocess;
      const toRequest = (ref: (typeof sendReferences)[number], image: string): CharacterReference => ({
        image,
        info: ref.info,
        strength: ref.strength ?? 0.6,
        fidelity: ref.fidelity ?? 1.0,
        referenceType: ref.referenceType || 'character',
        description: ref.referenceType || 'character',
        ...(typeof ref.preferSameOutfit === 'boolean'
          ? { preferSameOutfit: ref.preferSameOutfit }
          : {}),
      });
      const allReferences = await Promise.all(
        sendReferences.map(async (ref): Promise<CharacterReference | null> => {
          // 한 실행 안에서 모델이 다른 작업이 섞일 수 있어 손질 방식까지 키에 넣는다.
          const cacheKey = `${ref.path}|${preprocess}`;

          // 캐시에서 먼저 확인
          if (run.cachedReferences!.has(cacheKey)) {
            const cached = run.cachedReferences!.get(cacheKey)!;
            return toRequest(ref, cached.image);
          }

          try {
            const imageData = await imageService.fetchReferenceImage(
              task.params.session,
              ref.path,
            );
            if (!imageData) {
              console.warn(`Failed to fetch reference image: ${ref.path}`);
              return null;
            }
            // fetchReferenceImage returns base64 data, but it may have data URI prefix
            const rawBase64 = imageData.includes(',')
              ? dataUriToBase64(imageData)
              : imageData;

            // NAI Precise Reference 스펙: 3채널 RGB(JPEG) 필요.
            // 이미 저장 시점에 JPEG로 저장된 경우 재인코딩해도 사실상 무손실에 가깝고,
            // 기존에 RGBA PNG로 저장된 레거시 레퍼런스도 이 단계에서 변환되어 호환됨.
            // 참고: sunanakgo/NAIS2 processCharacterImage, DNT-LAB/NAIA _letterbox
            const base64Image = await imageService.prepareReferenceForApi(rawBase64, {
              preprocess,
              srcWidth: ref.srcWidth,
              srcHeight: ref.srcHeight,
            });

            const built = toRequest(ref, base64Image);
            // 캐시에 저장
            run.cachedReferences!.set(cacheKey, {
              image: built.image,
              info: built.info,
              strength: built.strength,
              fidelity: built.fidelity,
              referenceType: built.referenceType,
              description: built.description,
            });
            return built;
          } catch (e) {
            console.warn(`Error fetching reference image ${ref.path}:`, e);
            return null;
          }
        }),
      );
      // Filter out references with empty or invalid image data to prevent 500 errors
      references = allReferences.filter(
        (ref): ref is CharacterReference =>
          ref !== null && !!ref.image && ref.image.length > 0,
      );
    }
    const resol = job.overrideResolution
      ? job.overrideResolution
      : (task.params.scene!.resolution as Resolution);

    // 모델 버전에 따른 바이브/캐릭터 레퍼런스 필터링(능력표 기준, 저장값은 보존하고 요청에서만 제거)
    const isV4_5 = curModelVersion === ModelVersion.V4_5 || curModelVersion === ModelVersion.V4_5Curated;
    const isV5 = isV5ModelVersion(curModelVersion);

    // 레퍼런스를 받지 않는 모델(V4·V4 Curated·V5 Medium)은 위 referencesForModel 이 이미 비웠다.
    const finalReferences = modelCaps.supportsCharacterReference ? references : [];
    // v4.5: 캐릭터 레퍼런스가 있으면 바이브 비활성화
    // 바이브를 받지 않는 모델(V5 계열)은 요청에서만 제거
    const finalVibes =
      !modelCaps.supportsVibeTransfer || (isV4_5 && finalReferences.length > 0) ? [] : vibes;

    const arg: ImageGenInput = {
      prompt: prompt,
      uc: expandPieces(job.uc, task.params.session, task.params.scene),
      model: Model.Anime,
      originalImage: true,
      resolution: lowerResolution(
        resol,
        task.params.scene!.resolutionWidth,
        task.params.scene!.resolutionHeight,
      ),
      sampling: job.sampling as Sampling,
      vibes: finalVibes,
      // V5 Medium 은 14 고정(요청 조립 nai.ts 도 같은 값) — 무료 판정·부스트 비용 갈래가 실제 요청과 같게
      steps: effectiveNaiSteps(curModelVersion, job.steps),
      cfgRescale: job.cfgRescale,
      noiseSchedule: job.noiseSchedule as NoiseSchedule,
      promptGuidance: job.promptGuidance,
      characterPrompts: [],
      characterUCs: [],
      characterPositions: [],
      useCoords: job.useCoords,
      legacyPromptConditioning: job.legacyPromptConditioning,
      normalizeStrength: job.normalizeStrength,
      varietyPlus: job.varietyPlus,
      deliberateEulerAncestralBug: job.deliberateEulerAncestralBug,
      characterReferences: finalReferences,
      outputFilePath: outputFilePath,
      // 고정 시드 연쇄의 이 장 시드(seedSchedule) — job.seed 는 예약 때 정한 시작 시드 그대로 두고, 큐가 꺼낼 때
      // 정한 장 번호(ctx.imageIndex, B1 — 재시도는 같은 번호)로 계산한다. 큐 밖 직접 호출은 시드 커서(B0) 폴백.
      seed: seedForImageIndex(job.seed, ctx?.imageIndex ?? task.seedCursor ?? 0),
      generationSettings: task.params.generationSnapshot,
      ...(job.sdstudioPromptSource
        ? {
            sdstudioMetadata: {
              schemaVersion: 1 as const,
              promptSource: job.sdstudioPromptSource,
              ...(task.params.generationSnapshot
                ? {
                    generationSettings: {
                      schemaVersion: 1 as const,
                      modelVersion: task.params.generationSnapshot.modelVersion,
                      furryMode: task.params.generationSnapshot.furryMode,
                      disableQuality:
                        task.params.generationSnapshot.disableQuality,
                      qualityPreset:
                        task.params.generationSnapshot.qualityPreset,
                      ucPreset: task.params.generationSnapshot.ucPreset,
                      transparentBackground:
                        task.params.generationSnapshot.transparentBackground,
                    },
                  }
                : {}),
            },
          }
        : {}),
    };
    if (job.characterPrompts?.length) {
      for (const character of job.characterPrompts) {
        arg.characterPrompts?.push(lowerPromptNode(character.prompt));
        arg.characterUCs?.push(
          expandPieces(
            character.uc,
            task.params.session,
            task.params.scene,
          ),
        );
        arg.characterPositions?.push(character.position);
      }
    }
    let focused: FocusedRequest | undefined;
    if (this.type === 'inpaint') {
      const inpaintJob = job as SDInpaintJob;
      arg.model = Model.Inpaint;
      arg.image = inpaintJob.image;
      arg.mask = inpaintJob.mask;
      arg.originalImage = inpaintJob.originalImage;
      arg.imageStrength = inpaintJob.strength;
      arg.noise = inpaintJob.noise;
      const focus = activeFocusSpec(task);
      if (focus) {
        // Focused: 사각형을 잘라 ≈1MP 로 키운 이미지·마스크와 그 해상도로 요청한다. 서버는 크롭 맥락까지
        // 다시 그리므로 add_original_image 는 끄고 합성은 아래에서 클라이언트가 한다.
        try {
          focused = await prepareFocusedRequest({
            imageBase64: inpaintJob.image,
            maskBase64: inpaintJob.mask,
            rect: focus,
            context: focus.context,
          });
        } catch (e: any) {
          throwIfAborted(ctx?.signal);
          const err: any = new Error(`Focused 영역 준비 실패: ${e?.message || e}`);
          err.retryable = false; // 같은 입력이면 다시 해도 같은 결과
          throw err;
        }
        const prepared = focused;
        arg.image = prepared.imageBase64;
        arg.mask = prepared.maskBase64;
        arg.resolution = { width: prepared.width, height: prepared.height };
        arg.addOriginalImage = false;
        arg.characterPositions = arg.characterPositions?.map((p) =>
          p
            ? remapCharacterCenter(p, prepared.rect, prepared.imageWidth, prepared.imageHeight)
            : p,
        );
      }
    }
    if (this.type === 'i2i') {
      const i2iJob = job as SDI2IJob;
      arg.model = Model.I2I;
      arg.image = i2iJob.image;
      arg.noise = i2iJob.noise;
      arg.originalImage = true;
      arg.imageStrength = i2iJob.strength;
    }
    // 할당량 확인·자동 순회·저잔량 경고·Anlas 확인은 활성 계정(기본 워커) 경로에서만 종전대로.
    // 다른 계정 워커 + 설정 부스트(B2): 조립된 실제 요청으로 대상을 다시 판정하고(대상 아님 = 기본 계정에 넘김),
    // 할당량을 쓰는 V5 요청이면 그 계정의 할당량을 다시 확인한다(토큰 키 `/user/data` 캐시) — 참여 조건(D1)을 잃었으면
    // 그 워커만 탈락. Anlas 확인 창은 띄우지 않는다('anlas' 범위는 설정이 곧 동의, 그 밖은 탈락).
    let boostQuotaRefresh = false;
    if (!onDefaultAccount && ctx?.boost) {
      const facts: BoostJobFacts = {
        kind: this.type,
        fast: this.fast,
        isV5,
        width: arg.resolution.width,
        height: arg.resolution.height,
        steps: Math.min(arg.steps, 50),
        hasCharacterReference: finalReferences.length > 0,
      };
      if (!isBoostTargetJob(facts, ctx.boost)) {
        throw createWorkerDeclinedError(WORKER_POOL_TEXT.declined);
      }
      const cost = boostCostClass(facts);
      if (needsBoostQuotaCheck(ctx.boost.scope, cost)) {
        let usage;
        try {
          usage = await backend.getOpusUsageStatusForToken(accountToken!);
        } catch (e: any) {
          throwIfAborted(ctx.signal);
          // 조회 실패는 재시도 대상(네트워크 등) — 확인하지 못한 채 보내지 않는다.
          throw new Error(`${BOOST_TEXT.quotaCheckFailed(worker!.name)}: ${e?.message ?? e}`);
        }
        if (!canBoostAccountGenerate(ctx.boost.scope, usage, cost)) {
          throw createWorkerDropError(
            BOOST_TEXT.quotaDropped(worker!.name, ctx.boost.scope, boostUsageSummary(usage)),
          );
        }
        boostQuotaRefresh = true;
      }
    }
    const opusFreeEligible =
      onDefaultAccount &&
      isOpusFreeEligible({
        version: curModelVersion,
        width: arg.resolution.width,
        height: arg.resolution.height,
        steps: Math.min(arg.steps, 50),
        hasCharacterReference: finalReferences.length > 0,
      });
    // 사용자 지정 API 주소(고급 설정, shared/naiEndpoints.ts): 계정 정보를 알 수 없어 할당량 확인, 자동 순회,
    // 저잔량 경고, Anlas 확인 창을 모두 건너뛰고 바로 보낸다(사용자가 설정 때 동의한 동작).
    // 에이전트가 시작한 실행만 예외로, 'anlas' 범위가 아니면 범위를 지킬 길이 없으므로 멈춘다.
    const customApiBaseActive =
      opusFreeEligible && !!customNaiApiBaseOf(await backend.getConfig());
    if (customApiBaseActive) {
      const agentScope = ctx?.agentScope;
      if (agentScope && agentScope !== 'anlas') {
        throwIfAborted(ctx?.signal);
        taskQueueService.stopAgentRunForScope(run, agentScopeStopDetail(undefined));
        throw new Error(AGENT_RUN_SCOPE_STOP_ERROR);
      }
    } else if (opusFreeEligible) {
      let usage = await opusUsageService.refresh(true);
      const runtimeConfig = await backend.getConfig();
      const rotateWarning = normalizeTokenRotateWarning(
        runtimeConfig.multiTokenRotateWarningPercent,
      );
      const rotateTarget = normalizeTokenRotateTarget(
        runtimeConfig.multiTokenRotateTargetPercent,
        rotateWarning,
      );
      const rotateBalance = normalizeTokenRotateBalance(
        runtimeConfig.multiTokenRotateBalancePercent,
      );
      // 「할당량 경고 하지 않음」 — 저잔량 경고·추가 충전 전환 안내·Anlas 확인을 생략(순회는 그대로).
      const quiet = isOpusUsageQuiet(runtimeConfig);
      // 부스트가 켜져 있으면 순회(TOKEN.txt 교체)를 건너뛴다(D12 상호 배타 — 다른 계정 워커와 같은 계정 동시 요청 방지).
      if (
        runtimeConfig.multiTokenAutoRotate === true &&
        usage &&
        !shouldSkipAutoRotation(runtimeConfig)
      ) {
        // 순회 규칙(opusUsageRules, 2026-10-25): 임계 판정·여유 비교는 무료분 기준, 임계 시 무료분 계정 우선 →
        // 없으면(현재 계정도 추가 충전분까지 부족할 때만) 추가 충전분 계정.
        const urgent = needsUrgentRotation(usage, rotateWarning);
        const balance =
          !urgent &&
          runtimeConfig.multiTokenBalanceRotate === true &&
          canBalanceRotate(usage);
        const rotation = urgent
          ? await loginService.tryAutoRotateToken(rotateTarget, {
              allowPurchased: allowPurchasedRotationFallback(usage, rotateWarning),
            })
          : balance
            ? await loginService.tryAutoBalanceToken(
                rotateBalance,
                freePercentOf(usage),
              )
            : undefined;
        if (rotation?.switched) {
          const reason = urgent ? '저할당량 자동 순회' : '여유 할당량 균형 순회';
          usage = rotation.usage;
          opusUsageService.adoptKnownStatus(rotation.usage);
          appState.pushMessage(
            `${reason}: ${rotation.from.name}에서 ${rotation.to.name}(으)로 전환했습니다. ` +
              `새 토큰의 V5 할당량은 ${describeOpusUsage(rotation.usage)}입니다.`,
          );
          if (!rotation.stateSaved) {
            appState.pushMessage(
              '토큰 전환은 완료됐지만 활성 토큰 상태를 저장하지 못했습니다.',
            );
          }
        } else if (rotation?.reason === 'switch-failed') {
          appState.pushMessage(
            '자동 토큰 전환에 실패해 현재 토큰으로 계속합니다.',
          );
        }
      }
      // 저잔량 경고는 무료+추가 충전 합산 기준(세션 1회).
      if (opusUsageService.takeLowWarning(usage, rotateWarning, quiet)) {
        appState.pushMessage(OPUS_USAGE_TEXT.lowWarning(usage), 'info');
      }
      // 무료분을 다 써서 추가 충전분으로 넘어가는 순간 — 세션당 최초 1회 안내만, 생성은 막지 않는다.
      if (opusUsageService.takePurchasedNotice(usage, quiet)) {
        appState.pushMessage(OPUS_USAGE_TEXT.purchasedNotice(usage), 'info');
      }
      // 에이전트가 시작한 실행의, 사람이 승인하지 않은 에이전트 예약(ctx.agentScope — 시작 도구 묶음). 없으면 종전 그대로.
      //  · free·purchased: 할당량이 범위를 벗어나면 창 없이 알리고 실행을 멈춘 뒤 이 시도를 끝낸다(아래 「확인 거부」와 같은 길).
      //  · anlas: 설정이 곧 동의 — 과금 위험 확인 창을 띄우지 않는다(앱 실행 동안의 승인도 남기지 않는다).
      const agentScope = ctx?.agentScope;
      if (agentScope && agentScope !== 'anlas' && !agentScopeAllowsQuota(agentScope, usage)) {
        throwIfAborted(ctx?.signal);
        taskQueueService.stopAgentRunForScope(run, agentScopeStopDetail(usage));
        throw new Error(AGENT_RUN_SCOPE_STOP_ERROR);
      }
      // Anlas 확인 = 과금 위험(미확인·미구독·isNegative)일 때만. 추가 충전분이 남아 있으면 묻지 않는다.
      if (agentScope !== 'anlas' && opusUsageService.needsPaidConfirm(usage, quiet)) {
        const detail = usage?.opusSubscribed === false
          ? '현재 계정은 Opus 무료 할당량 대상이 아닙니다.'
          : usage
          ? `현재 Opus 할당량(무료·추가 충전)이 모두 소진됐습니다. (${describeOpusUsage(usage)})`
          : '현재 무료 할당량을 확인하지 못했습니다.';
        // 폐기된 시도가 확인 창을 띄우지 않게 먼저 확인한다.
        throwIfAborted(ctx?.signal);
        // 확인 창 대기는 타임아웃 측정에서 뺀다(확인이 끝난 뒤부터 다시 잰다).
        const ok = await waitForUser(ctx, () =>
          appState.confirmAsync(
            `${detail}\n이후 생성은 Anlas를 소비할 수 있습니다. ` +
              '서버 상태는 조회 직후에도 달라질 수 있습니다.\n' +
              '계속하면 계정 전환을 포함해 앱을 다시 실행할 때까지 이 확인을 생략합니다.',
            'Anlas 소비 가능성을 이해하고 계속',
            // 생성 도중 비동기로 뜨는 과금 확인 — 다른 칸에서 치던 Enter 로 승인되지 않게 버튼 클릭 필수
            { requireClick: true },
          ),
        );
        if (!ok) {
          taskQueueService.stop();
          throw new Error('Opus 할당량 확인에서 생성을 중단했습니다.');
        }
        opusUsageService.approvePaidRisk();
      }
    }

    // 주 요청 직전: 폐기된 시도면 보내지 않고, 바깥 타임아웃은 여기서부터 다시 잰다
    // (바이브 인코딩·할당량 조회 시간을 빼고 안쪽 요청 타임아웃과 같은 기준에 맞춘다).
    throwIfAborted(ctx?.signal);
    ctx?.restartTimeout();
    const request = requestOptions(ctx);
    if (request) arg.request = request;
    // 가중치 숫자 태그 공백 보정(N1) — 기능 켬·「이번 세션에는 보정 안 함」 아님일 때만 전송 문자열에 공백(nai.ts).
    // 큐에서 꺼낼 때의 현재 설정을 따른다(예약 때 스냅숏이 아니라 — 끈 뒤 남은 예약도 입력 그대로).
    arg.padWeightDigitTags = weightSpacingSendOption(await backend.getConfig(), appState);

    // IP 확인 최적화 - 세션당 한 번만 확인
    try {
      if (onDefaultAccount) await backend.generateImage(arg);
      else await backend.generateImage(arg, { token: accountToken });
    } catch (e: any) {
      if (onDefaultAccount && e?.kind === 'quota') {
        // 할당량 오류 뒤에는 `/user/data` 캐시를 건너뛰고 새로 읽는다.
        opusUsageService.refresh(true, { fresh: true }).catch(() => {});
      }
      throw e;
    }
    // 폐기된 시도의 늦은 결과 — 저장된 파일을 지우고 씬에 추가하지 않는다.
    await discardIfStale(ctx, outputFilePath);
    if (focused) {
      await composeFocusedOutput(focused, (job as SDInpaintJob).image, outputFilePath, ctx);
    }
    // 생성 직후 잔량은 캐시를 건너뛰고 새로 읽는다(다음 생성 직전 확인은 이 결과를 재사용). 활성 계정은 서비스,
    // 다른 계정 워커(B2)는 그 토큰의 `/user/data` 캐시를 force 로 갱신한다(토큰은 backend 인자로만).
    if (isV5 && onDefaultAccount) opusUsageService.refresh(true, { fresh: true }).catch(() => {});
    if (boostQuotaRefresh) {
      backend.getOpusUsageStatusForToken(accountToken!, { force: true }).catch(() => {});
    }

    // 큐 밖 직접 호출(장 번호 없음)만 시드 커서를 한 장 소비 — 예전 `job.seed = stepSeed(job.seed)` 와 같은
    // 자리·같은 조건(연쇄하는 시드만). 큐 실행은 장 번호를 큐가 관리한다(B1 — 성공 = 그 번호 소비).
    // 생성 실패·위의 폐기 검사에서 끝난 시도는 여기까지 오지 않아 다음 시도가 같은 시드를 쓴다.
    if (ctx?.imageIndex === undefined) {
      task.seedCursor = advanceSeedCursor(job.seed, task.seedCursor);
    }

    // 자동 WebP 변환(옵트인, 데스크톱+모바일): 저장된 PNG 를 곧바로 WebP 로 재인코딩.
    // 리사이즈 없는 변환이라 NAI stealth 워터마크(알파)도 보존된다. 변환 성공 시에만
    // 원본 PNG 를 삭제하고, 실패하면 PNG 를 그대로 결과로 쓴다(생성물 유실 없음).
    let finalPath = outputFilePath;
    let replacedPath: string | undefined;
    if (config.autoConvertWebp && platform.supportsAutoWebpConvert) {
      const webpPath = pngPathToWebp(outputFilePath);
      // 완성 전 WebP가 listFiles에 노출되지 않도록 이미지 확장자가 아닌 임시명에
      // 인코딩·메타데이터 후처리를 모두 마친 뒤 최종명으로 공개한다.
      const tempWebpPath = webpPath + '.' + v4() + '.tmp';
      let webpPublished = false;
      try {
        await backend.convertToWebp(
          outputFilePath,
          tempWebpPath,
          config.autoConvertWebpQuality ?? 80,
        );
        await backend.renameFile(tempWebpPath, webpPath);
        webpPublished = true;
        try {
          await backend.deleteFile(outputFilePath);
          finalPath = webpPath;
          replacedPath = outputFilePath;
        } catch (e) {
          // PNG 삭제 실패 → 같은 이미지가 2장 보이지 않게 WebP 쪽을 정리하고 PNG 유지
          await backend.deleteFile(webpPath).catch(() => {});
        }
      } catch (e: any) {
        await backend.deleteFile(tempWebpPath).catch(() => {});
        if (webpPublished) await backend.deleteFile(webpPath).catch(() => {});
        console.error('자동 WebP 변환 실패(PNG 유지):', e?.message || e);
      }
    }

    await discardIfStale(ctx, finalPath);
    finishOrBridgeImage(task, finalPath, replacedPath, ctx?.worker?.markName);

    return true;
  }

  getInfo(task: Task) {
    const title = task.params.scene ? task.params.scene.name : '(none)';
    const emojis = {
      gen: '🎨',
      inpaint: '🖌️',
      i2i: '🔄',
    };
    return {
      name: title,
      emoji: emojis[this.type],
    };
  }

  // 최대 시도 횟수는 requestTiming 단일 출처(T4 — 40 → 10).
  getNumTries(task: Task) {
    return NAI_MAX_TRIES;
  }

  calculateCost(task: Task): CostItem[] {
    const res: CostItem[] = [];
    const job: SDAbstractJob<PromptNode> = task.params
      .job as SDAbstractJob<PromptNode>;
    const name = task.params.scene.name;
    const costVersion = task.params.generationSnapshot?.modelVersion;
    if (effectiveNaiSteps(costVersion ? normalizeModelVersion(costVersion) : undefined, job.steps) > 28) {
      res.push({
        scene: name,
        text: '스탭 수 28개 초과',
      });
    }
    // 캐릭터 레퍼런스는 여기서 「유료 세팅」으로 세지 않는다(2026-11-25 사용자 결정 — 레퍼런스에는 원래 시작 확인이
    // 없었고, v5.8.0 에서 넣은 것은 경험 회귀). 장당 소모는 상단 Anlas 배지의 「-n」으로만 알린다(naiReference.referenceAnlasPerImage).
    const resolution = job.overrideResolution
      ? job.overrideResolution
      : task.params.scene.resolution;
    const focus = activeFocusSpec(task);
    if (focus) {
      // Focused 는 실제 요청 해상도(≈1MP 이하)로 판단한다 — 씬 해상도 = 첨부 이미지 크기
      // (R-res 로 보장: 씬 생성·이미지 교체 때 맞춤, 기존 불일치 씬은 편집 창 안내 — SPEC §7-3).
      const image = lowerResolution(
        resolution as Resolution,
        task.params.scene.resolutionWidth,
        task.params.scene.resolutionHeight,
      );
      // 크기를 모르는 씬(Custom 값 없음)은 이미지 경계 없이 사각형만으로 계산한다.
      const size = focusedRequestSize(
        focus,
        image.width || Infinity,
        image.height || Infinity,
      );
      if (size && size.width * size.height > 1024 * 1024) {
        res.push({ scene: name, text: '씬 해상도가 큼' });
      }
      return res;
    }
    if (
      resolution === Resolution.WallpaperLandscape ||
      resolution === Resolution.LargeLandscape ||
      resolution === Resolution.LargePortrait ||
      resolution === Resolution.LargeSquare ||
      resolution === Resolution.WallpaperPortrait
    ) {
      res.push({
        scene: name,
        text: '씬 해상도가 큼',
      });
    } else if (
      resolution === Resolution.Custom ||
      typeof resolution === 'object'
    ) {
      const totalPixels =
        typeof resolution === 'object'
          ? resolution.width * resolution.height
          : (task.params.scene.resolutionWidth ?? 0) *
            (task.params.scene.resolutionHeight ?? 0);
      if (totalPixels > 1024 * 1024) {
        res.push({
          scene: name,
          text: '씬 해상도가 큼',
        });
      }
    }
    return res;
  }
}

class RemoveBgTaskHandler implements TaskHandler {
  createTimeEstimator() {
    return new TaskTimeEstimator(
      TASK_TIME_ESTIMATOR_SAMPLE_COUNT,
      TASK_DEFAULT_ESTIMATE,
    );
  }

  async handleDelay(
    task: Task,
    numTry: number,
    delay: RequestDelaySettings,
    pendingCount: number,
    shouldStop: () => boolean,
  ): Promise<void> {
    return;
  }

  async handleTask(task: Task, run: TaskQueueRun) {
    const outputFilePath = nextOutputPngPath(task.params.outputPath);
    const job = task.params.job as AugmentJob;
    await localAIService.removeBg(job.image!, outputFilePath);
    finishOrBridgeImage(task, outputFilePath);
    return true;
  }

  checkTask(task: Task): boolean {
    return (
      task.params.job.type === 'augment' &&
      task.params.job.backend.type === 'SD' &&
      task.params.job.method === 'bg-removal'
    );
  }

  getNumTries(task: Task) {
    return 1;
  }

  getInfo(task: Task) {
    const title = task.params.scene ? task.params.scene.name : '(none)';
    return {
      name: title,
      emoji: '🔪',
    };
  }

  calculateCost(task: Task): CostItem[] {
    return [];
  }
}

class AugmentTaskHandler implements TaskHandler {
  createTimeEstimator() {
    return new TaskTimeEstimator(
      TASK_TIME_ESTIMATOR_SAMPLE_COUNT,
      TASK_DEFAULT_ESTIMATE,
    );
  }

  async handleDelay(
    task: Task,
    numTry: number,
    delay: RequestDelaySettings,
    pendingCount: number,
    shouldStop: () => boolean,
  ): Promise<void> {
    await handleNAIDelay(numTry, false, delay, pendingCount, shouldStop);
  }

  async handleTask(task: Task, run: TaskQueueRun, ctx?: TaskAttemptContext) {
    const outputFilePath = nextOutputPngPath(task.params.outputPath);
    const job = task.params.job as AugmentJob;
    let prompt = lowerPromptNode(job.prompt!);
    const params: ImageAugmentInput = {
      method: job.method,
      outputFilePath: outputFilePath,
      prompt: prompt,
      emotion: job.emotion,
      weaken: job.weaken,
      image: job.image,
    };
    throwIfAborted(ctx?.signal);
    ctx?.restartTimeout();
    const request = requestOptions(ctx);
    if (request) params.request = request;
    await backend.augmentImage(params);
    await discardIfStale(ctx, outputFilePath);
    finishOrBridgeImage(task, outputFilePath);
    return true;
  }

  checkTask(task: Task): boolean {
    return (
      task.params.job.type === 'augment' &&
      task.params.job.backend.type === 'NAI'
    );
  }

  // 최대 시도 횟수는 requestTiming 단일 출처(T4 — 40 → 10).
  getNumTries(task: Task) {
    return NAI_MAX_TRIES;
  }

  getInfo(task: Task) {
    const title = task.params.scene ? task.params.scene.name : '(none)';
    return {
      name: title,
      emoji: '🪛',
    };
  }

  calculateCost(task: Task): CostItem[] {
    const res: CostItem[] = [];
    const name = task.params.scene.name;
    const job = task.params.job as AugmentJob;
    if (job.width > 1216 || job.height > 1216) {
      res.push({
        scene: name,
        text: '해상도가 큼',
      });
    }
    if (job.method === 'bg-removal') {
      res.push({
        scene: name,
        text: 'NAI 배경 제거 기능 사용',
      });
    }
    return res;
  }
}


class UpscaleTaskHandler implements TaskHandler {
  createTimeEstimator() {
    return new TaskTimeEstimator(TASK_TIME_ESTIMATOR_SAMPLE_COUNT, TASK_DEFAULT_ESTIMATE);
  }

  async handleDelay(
    task: Task,
    numTry: number,
    delay: RequestDelaySettings,
    pendingCount: number,
    shouldStop: () => boolean,
  ) {
    await handleNAIDelay(numTry, false, delay, pendingCount, shouldStop);
  }

  async handleTask(task: Task, run: TaskQueueRun, ctx?: TaskAttemptContext) {
    const job = task.params.job as UpscaleJob;
    const outputFilePath = task.params.outputPath + '/' + v4() + '.' + PNG_IMAGE_EXT;
    const image = job.imagePath
      ? dataUriToBase64(await backend.readDataFile(job.imagePath))
      : job.image;
    throwIfAborted(ctx?.signal);
    ctx?.restartTimeout();
    const request = requestOptions(ctx);
    await backend.upscaleImage({ image, outputFilePath, ...(request ? { request } : {}) });
    await discardIfStale(ctx, outputFilePath);
    finishOrBridgeImage(task, outputFilePath);
    return true;
  }

  checkTask(task: Task) {
    return task.params.job.type === 'upscale' && task.params.job.backend.type === 'NAI';
  }

  // 유료 요청의 응답 유실/저장 실패에 재호출하면 이중 과금될 수 있다.
  getNumTries() { return 1; }

  // 타임아웃이면 서버가 이미 처리해 Anlas 가 소비됐을 수 있다 — 다시 보내지 않는 이유와 확인
  // 방법을 알린다(T4). 그 밖의 실패는 오류 메시지 그대로.
  failureNotice(_task: Task, error: unknown): string | undefined {
    return isRequestTimeoutError(error) ? TASK_FAILURE_TEXT.upscaleTimeout : undefined;
  }

  getInfo(task: Task) {
    return { name: task.params.scene?.name ?? '(none)', emoji: '🔎' };
  }

  calculateCost(task: Task): CostItem[] {
    // 업스케일 진입점에서 비용을 표시한다. 큐 실행 시 같은 안내를 다시 띄우지 않는다.
    // 다른 생성 작업의 유료 설정 확인은 각 핸들러의 기존 정책을 유지한다.
    return [];
  }
}

/**
 * 큐에 든 작업 하나의 비용 판정 사실(생성·I2I·인페인트 작업만 — 증강·업스케일·배경 제거·알 수 없는 작업은 undefined).
 * 시작 확인 창처럼 큐를 훑는 쪽이 generationCost.classifyGenerationCost·summarizeGenerationCost 에 넘길 값을 얻는 길.
 * fallbackModelVersion = 예약 스냅숏이 없는 옛 작업에 쓸 지금 config 모델(부스트 정책과 같은 뜻). 씬 해상도는 부르는 순간의 값.
 */
export function generationCostFactsOfTask(
  task: Task,
  fallbackModelVersion?: unknown,
): GenerationCostFacts | undefined {
  for (const handler of taskHandlers) {
    if (handler instanceof GenerateImageTaskHandler && handler.checkTask(task)) {
      return handler.costFacts(task, fallbackModelVersion);
    }
  }
  return undefined;
}

export const taskHandlers = [
  new GenerateImageTaskHandler(false, 'gen'),
  new GenerateImageTaskHandler(true, 'gen'),
  new GenerateImageTaskHandler(false, 'i2i'),
  new GenerateImageTaskHandler(true, 'i2i'),
  new GenerateImageTaskHandler(false, 'inpaint'),
  new GenerateImageTaskHandler(true, 'inpaint'),
  new AugmentTaskHandler(),
  new RemoveBgTaskHandler(),
  new UpscaleTaskHandler(),
];
