/**
 * 생성 한 장의 비용 판정 — 순수 단일 출처(2026-12-06 묶음 4 파트 2).
 *
 * 「이 생성 한 장이 무료 범위인가, Anlas 가 드는가」를 한 곳에서 판정한다. 예전에는 같은 해석이 생성 핸들러
 * (TaskHandlers.boostFacts)·부스트(boostMode)·V5 무료 판정(naiModelCapabilities)에 흩어져 있었다. 이제
 *  · 큐에 든 작업(TaskHandlers.boostFacts — 부스트 대상 판정, 시작 확인 창)과
 *  · 아직 예약하지 않은 씬(에이전트 예약 도구 — 씬 + 쓸 사전 세팅 + 전역 생성 설정 스냅숏)
 * 이 같은 함수 `generationCostFacts` 를 지나도록 입력을 「작업」이 아니라 「값들」로 받는다.
 *
 * 순수 모듈이다 — React·MobX·서비스·backend·appState 를 불러오지 않는다(에이전트 폴더에서도 불러올 수 있게).
 * 불러오는 것은 형식과 기존 순수 모듈(imageGen 의 해상도 표·naiModelCapabilities·naiReference·boostMode·focusedInpaint)뿐.
 *
 * 하지 않는 것
 *  · 금액 추정 — 일반 생성의 Anlas 가격표는 앱에 없다. 등급과 레퍼런스 장당 Anlas(공지된 고정값)만 다룬다.
 *  · 증강·업스케일·배경 제거 — 각 핸들러의 기존 판정 그대로(범위 밖).
 *  · 할당량 잔량 — 'quota'(V5 할당량 대상)는 할당량이 남아 있다고 보고 무료 범위로 센다. 다 써서 추가 충전 → Anlas 로
 *    넘어가는 경우는 생성 직전의 기존 확인(TaskHandlers.handleTask 의 isOpusFreeEligible + opusUsageService 확인 창)이
 *    맡는다. 여기서는 잔량을 읽지 않는다(네트워크·서비스 없음).
 *
 * 살아 있는 값에 대해: 씬 해상도(scene.resolution·resolutionWidth/Height)는 예약 뒤에도 실행 때 다시 읽힌다.
 * 이 모듈은 넘겨받은 값으로만 계산하고, 언제 읽은 값을 넘길지는 부르는 쪽이 정한다(예약 전 판정 = 지금 값,
 * 큐의 작업 = 판정하는 순간의 씬 객체 값). 그래서 해상도를 고치면 이미 넣은 예약의 등급도 바뀔 수 있다.
 */
import {
  convertResolution,
  ModelVersion,
  Resolution,
} from '../backends/imageGen';
import type { ImageSize } from '../backends/imageGen';
import {
  effectiveNaiSteps,
  isV5ModelVersion,
  normalizeModelVersion,
} from '../backends/genVendors/naiModelCapabilities';
import {
  NAI_REFERENCE_ANLAS_PER_IMAGE,
  referencesForModel,
} from '../backends/genVendors/naiReference';
import type { ReferenceLike } from '../backends/genVendors/naiReference';
import { boostCostClass } from './boostMode';
import type { BoostCostClass, BoostJobFacts, BoostJobKind } from './boostMode';
import { focusedRequestSize, isFocusRectInput } from './focusedInpaint';
import type { FocusedInpaintSpec } from './focusedInpaint';

// ─── 요청 크기·Focused ───

/**
 * 해상도 값 → 요청 크기. TaskQueueService.lowerResolution 과 같은 해석(객체 = 그 크기, Custom = 씬의 가로·세로,
 * 그 밖 = 해상도 표). 큐 모듈을 불러오면 순수성이 깨져 같은 식을 여기 둔다 — 두 함수가 같은 답임은 테스트가 본다.
 * 표에 없는 문자열은 lowerResolution 과 똑같이 예외를 던진다(답을 바꾸지 않으려고 감싸지 않는다).
 */
export function requestSizeOf(
  resolution: Resolution | ImageSize | string,
  width?: number,
  height?: number,
): { width: number; height: number } {
  if (typeof resolution === 'object') {
    return { width: resolution.width, height: resolution.height };
  }
  if (resolution === Resolution.Custom) {
    return { width: width!, height: height! };
  }
  return convertResolution(resolution as Resolution);
}

/**
 * 이 요청에 Focused 인페인트를 적용할 사양 — 인페인트 잡(`sd_inpaint`)에 쓸 수 있는 사각형이 있고 미러 씬이 아닐 때만.
 * TaskHandlers.activeFocusSpec 이 이 함수를 부른다(같은 판정 한 곳). 아직 예약하지 않은 인페인트 씬은
 * jobType 'sd_inpaint', focus = focusedInpaint.focusSpecFromPreset(변형 프리셋), workflowType = 씬 workflowType 을 넘긴다.
 */
export function focusSpecForRequest(input: {
  jobType?: unknown;
  focus?: unknown;
  workflowType?: unknown;
}): FocusedInpaintSpec | undefined {
  if (input.jobType !== 'sd_inpaint' || !input.focus) return undefined;
  // 미러(SDMirror)는 좌우 합성 캔버스 전체가 요청 단위라 영역 개념이 없다.
  if (input.workflowType === 'SDMirror') return undefined;
  const focus = input.focus as FocusedInpaintSpec;
  return isFocusRectInput(focus) ? focus : undefined;
}

// ─── 사실 ───

/** 판정에 넘기는 값들 — 큐의 작업과 예약 전 씬이 같은 모양으로 넘긴다. */
export interface GenerationRequestValues {
  /** 'gen' 일반 생성 / 'i2i' / 'inpaint'(미러도 인페인트 핸들러 — 영역은 focus 에서 이미 빠짐). */
  kind: BoostJobKind;
  /** 빠른 생성(편집기 즉시 생성, nodelay). 없음 = false. 비용 등급에는 영향 없음(부스트 대상 판정용). */
  fast?: boolean;
  /** 모델 원값(예약 스냅숏 generationSnapshot.modelVersion 또는 config.modelVersion). 정규화는 여기서 한다. */
  modelVersion: unknown;
  /** 해상도 값 — 변형 잡의 overrideResolution 이 있으면 그것, 없으면 씬 resolution(문자열 또는 {width,height}). */
  resolution: Resolution | ImageSize | string;
  /** 씬 resolutionWidth/resolutionHeight(Custom 일 때 쓰인다). */
  resolutionWidth?: number;
  resolutionHeight?: number;
  /** 적용할 Focused 사양(focusSpecForRequest 의 답). kind 가 'inpaint' 일 때만 본다. */
  focus?: FocusedInpaintSpec;
  /** 사용자 스텝 값(잡·사전 세팅 steps). 50 으로 자르고 모델의 실제 송신 값(V5 Medium = 14 고정)으로 바꾼다. */
  steps: unknown;
  /** 캐릭터 레퍼런스 메타데이터 목록(잡 characterReferences, 예약 전이면 공용 설정·변형 프리셋의 목록). */
  characterReferences?: readonly ReferenceLike[] | null;
}

/** 판정에 드는 사실 — 부스트의 BoostJobFacts 에 모델과 실제로 보낼 레퍼런스 수를 더한 것. */
export interface GenerationCostFacts extends BoostJobFacts {
  /** 정규화한 모델. */
  modelVersion: ModelVersion;
  /** 이 모델로 실제 보낼 캐릭터 레퍼런스 수(naiReference.referencesForModel — 받지 않는 모델이면 0). */
  referenceCount: number;
}

/**
 * 값들 → 사실. 예전 TaskHandlers.boostFacts 의 해석을 그대로 옮긴 것(해상도 → 요청 크기, Focused 면 영역 요청 크기,
 * 실제로 보낼 레퍼런스, 모델, 실제 스텝). 실제 요청 직전에는 조립된 값으로 다시 판정하는 것이 따로 있다(handleTask).
 */
export function generationCostFacts(values: GenerationRequestValues): GenerationCostFacts {
  const version = normalizeModelVersion(values.modelVersion);
  const isV5 = isV5ModelVersion(version);
  let size = requestSizeOf(values.resolution, values.resolutionWidth, values.resolutionHeight);
  const focus = values.kind === 'inpaint' ? values.focus : undefined;
  if (focus) {
    // 크기를 모르는 씬(Custom 값 없음)은 이미지 경계 없이 사각형만으로 계산한다.
    const req = focusedRequestSize(focus, size.width || Infinity, size.height || Infinity);
    if (req) size = { width: req.width, height: req.height };
  }
  const referenceCount = referencesForModel(values.characterReferences, version).length;
  return {
    kind: values.kind,
    fast: values.fast === true,
    isV5,
    width: Number(size?.width),
    height: Number(size?.height),
    // V5 Medium 은 스텝 14 고정 — 사용자 값 대신 실제로 보낼 값으로 판정
    steps: effectiveNaiSteps(version, Math.min(Number(values.steps), 50)),
    hasCharacterReference: referenceCount > 0,
    modelVersion: version,
    referenceCount,
  };
}

/** 사실에서 부스트가 보는 칸만(TaskHandlers.boostFacts 의 반환 모양 그대로). */
export function toBoostJobFacts(facts: GenerationCostFacts): BoostJobFacts {
  return {
    kind: facts.kind,
    fast: facts.fast,
    isV5: facts.isV5,
    width: facts.width,
    height: facts.height,
    steps: facts.steps,
    hasCharacterReference: facts.hasCharacterReference,
  };
}

// ─── 분류 ───

export interface GenerationCostClassification {
  /** boostMode.boostCostClass 의 답 — 'quota' V5 할당량 대상 / 'opus' V4.x 일반 크기(구독 무료 추정) / 'anlas'. */
  costClass: BoostCostClass;
  /** 레퍼런스가 생성 이미지 1장마다 쓰는 Anlas(5 × 실제로 보낼 레퍼런스 수, naiReference.referenceAnlasPerImage 와 같은 값). */
  referenceAnlasPerImage: number;
  /**
   * 「Anlas 가 드는 생성」(경고·확인·거절의 근거)의 단일 정의 = 크기·스텝 때문에 'anlas' 등급이다.
   * **캐릭터 레퍼런스는 넣지 않는다**(사용자 결정 2026-11-25·2026-12-06 — 자주 쓰고 알고 쓰는 기능이라 경고·확인·거절의
   * 사유로 삼지 않는다. 장당 소모는 referenceAnlasPerImage 로 알리기만 한다 — 하단 시작 단추의 calculateCost 와 같은 기준).
   * costClass 는 부스트 판정 그대로라 레퍼런스가 있으면 'anlas' 지만, 이 값은 레퍼런스를 빼고 다시 판정한다.
   * 'quota' 는 할당량이 남아 있다고 보고 false(무료 범위). 할당량 소진 뒤의 넘어감은 생성 직전 기존 확인의 몫.
   * 'opus' 도 false — 앱이 구독을 확인하지 않는 추정이며 종전 시작 확인도 무료로 본다.
   */
  usesAnlas: boolean;
}

export function classifyGenerationCost(
  facts: Pick<
    GenerationCostFacts,
    'isV5' | 'width' | 'height' | 'steps' | 'hasCharacterReference' | 'referenceCount'
  >,
): GenerationCostClassification {
  const costClass = boostCostClass(facts);
  const count = Number.isFinite(facts.referenceCount) && facts.referenceCount > 0 ? facts.referenceCount : 0;
  const referenceAnlasPerImage = NAI_REFERENCE_ANLAS_PER_IMAGE * count;
  return {
    costClass,
    referenceAnlasPerImage,
    usesAnlas: boostCostClass({ ...facts, hasCharacterReference: false }) === 'anlas',
  };
}

// ─── 합계 ───

/** 합계 한 줄 — 분류 결과 또는 사실(그 자리에서 분류한다)과 장 수. */
export type GenerationCostItem =
  | { cost: GenerationCostClassification; images: number }
  | { facts: GenerationCostFacts; images: number };

export interface GenerationCostSummary {
  /** 전체 장 수. */
  images: number;
  /** 경고 대상이 아닌 장 수(usesAnlas false — 크기·스텝이 무료 범위. 레퍼런스만 쓰는 장도 여기). */
  freeImages: number;
  /** 크기·스텝 때문에 Anlas 가 드는 장 수(usesAnlas true). */
  anlasImages: number;
  /** 등급별 장 수(레퍼런스 유무와 무관하게 costClass 로만 센다). */
  byClass: Record<BoostCostClass, number>;
  /** 레퍼런스를 쓰는 장 수(referenceAnlasPerImage > 0). */
  referenceImages: number;
  /** 레퍼런스를 쓰는 장들의 장당 Anlas 범위(값이 하나면 min = max). 레퍼런스를 쓰는 장이 없으면 null. */
  referenceAnlasPerImage: { min: number; max: number } | null;
}

/** 장 수 정리 — 숫자가 아니거나 음수면 0, 소수는 버린다. */
function imageCountOf(raw: unknown): number {
  const n = Math.floor(Number(raw));
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/** 목록의 합계 — 시작 확인 창과 도구 결과가 같은 숫자를 쓰게 하는 단일 출처. 장 수 0 인 줄은 범위에도 넣지 않는다. */
export function summarizeGenerationCost(items: readonly GenerationCostItem[]): GenerationCostSummary {
  const summary: GenerationCostSummary = {
    images: 0,
    freeImages: 0,
    anlasImages: 0,
    byClass: { quota: 0, opus: 0, anlas: 0 },
    referenceImages: 0,
    referenceAnlasPerImage: null,
  };
  for (const item of items) {
    const images = imageCountOf(item.images);
    if (images === 0) continue;
    const cost = 'cost' in item ? item.cost : classifyGenerationCost(item.facts);
    summary.images += images;
    summary.byClass[cost.costClass] += images;
    if (cost.usesAnlas) summary.anlasImages += images;
    else summary.freeImages += images;
    if (cost.referenceAnlasPerImage > 0) {
      summary.referenceImages += images;
      const prev = summary.referenceAnlasPerImage;
      summary.referenceAnlasPerImage = prev
        ? {
            min: Math.min(prev.min, cost.referenceAnlasPerImage),
            max: Math.max(prev.max, cost.referenceAnlasPerImage),
          }
        : { min: cost.referenceAnlasPerImage, max: cost.referenceAnlasPerImage };
    }
  }
  return summary;
}
