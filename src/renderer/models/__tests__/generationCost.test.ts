/**
 * 생성 비용 판정 순수 모듈(generationCost, 2026-12-06 묶음 4 파트 2).
 * - 분류: V5 무료 대상·스텝 29·1MP 초과·레퍼런스·V4.5·V5 Medium 실제 스텝·레퍼런스를 받지 않는 모델
 * - 기존 판정(boostCostClass·referenceAnlasPerImage·isOpusFreeEligible)과 같은 입력에서 같은 답(표 대조)
 * - 합계 함수
 * - 꺼내기 전후 TaskHandlers.boostFacts·calculateCost 의 답이 같다(옮기기 전 코드를 이 파일에 그대로 두고 대조)
 */
const getConfig = jest.fn(async (): Promise<any> => ({}));

jest.mock('..', () => ({
  backend: {
    getConfig,
    generateImage: jest.fn(async () => {}),
    getOpusUsageStatusForToken: jest.fn(async () => ({})),
    deleteFile: jest.fn(async () => {}),
    delegateComplete: jest.fn(async () => {}),
    delegateQueueSnapshot: jest.fn(async () => {}),
  },
  imageService: {},
  isMobile: false,
  localAIService: {},
  loginService: {},
  opusUsageService: {},
  promptService: {},
  sessionService: {},
  taskQueueService: {},
  workFlowService: {},
}));

jest.mock('../AppService', () => ({
  appState: { pushMessage: jest.fn(), pushDialog: jest.fn(), confirmAsync: jest.fn() },
}));

jest.mock('../PersistenceService', () => ({
  persistService: { write: jest.fn(async () => {}) },
}));

jest.mock('../PromptService', () => ({
  expandPieces: jest.fn((uc: string) => uc),
  lowerPromptNode: jest.fn((node: any) => node?.text ?? ''),
  toPARR: jest.fn(),
}));

jest.mock('../ImageService', () => ({
  dataUriToBase64: jest.fn((data: string) => data.split(',')[1]),
}));

jest.mock('../workflows/SDWorkFlow', () => ({
  prepareMirrorCanvas: jest.fn(),
}));

jest.mock('../../componenets/BrushTool', () => ({
  getImageDimensions: jest.fn(),
}));

jest.mock('../focusedInpaintCanvas', () => ({
  prepareFocusedRequest: jest.fn(),
  composeFocusedResult: jest.fn(),
}));

import { ModelVersion, Resolution } from '../../backends/imageGen';
import {
  effectiveNaiSteps,
  isOpusFreeEligible,
  isV5ModelVersion,
  normalizeModelVersion,
} from '../../backends/genVendors/naiModelCapabilities';
import {
  referenceAnlasPerImage,
  referencesForModel,
} from '../../backends/genVendors/naiReference';
import { boostCostClass, BoostJobFacts } from '../boostMode';
import { focusedRequestSize, isFocusRectInput } from '../focusedInpaint';
import {
  classifyGenerationCost,
  focusSpecForRequest,
  generationCostFacts,
  GenerationRequestValues,
  requestSizeOf,
  summarizeGenerationCost,
  toBoostJobFacts,
} from '../generationCost';
import { activeFocusSpec, generationCostFactsOfTask, taskHandlers } from '../TaskHandlers';
import { lowerResolution } from '../TaskQueueService';

const ref = (over: any = {}) => ({ path: 'ref.png', enabled: true, referenceType: 'character', ...over });

const values = (over: Partial<GenerationRequestValues> = {}): GenerationRequestValues => ({
  kind: 'gen',
  modelVersion: ModelVersion.V5,
  resolution: Resolution.Custom,
  resolutionWidth: 832,
  resolutionHeight: 1216,
  steps: 28,
  characterReferences: [],
  ...over,
});

const classify = (over: Partial<GenerationRequestValues> = {}) =>
  classifyGenerationCost(generationCostFacts(values(over)));

describe('분류', () => {
  test('V5 무료 대상(1MP 이하·28스텝 이하·레퍼런스 없음) = quota, Anlas 아님', () => {
    expect(classify()).toEqual({ costClass: 'quota', referenceAnlasPerImage: 0, usesAnlas: false });
    expect(classify({ resolutionWidth: 1024, resolutionHeight: 1024 }).costClass).toBe('quota');
  });

  test('스텝 29 = anlas', () => {
    expect(classify({ steps: 29 })).toEqual({ costClass: 'anlas', referenceAnlasPerImage: 0, usesAnlas: true });
  });

  test('1MP 초과(사용자 지정·큰 해상도 표) = anlas', () => {
    expect(classify({ resolutionWidth: 1024, resolutionHeight: 1088 }).costClass).toBe('anlas');
    expect(classify({ resolution: Resolution.LargePortrait }).costClass).toBe('anlas');
    expect(classify({ resolution: Resolution.WallpaperLandscape }).usesAnlas).toBe(true);
    // 크기를 모르는 Custom = NaN → 무료로 보지 않는다(boostCostClass 그대로)
    expect(classify({ resolutionWidth: undefined, resolutionHeight: undefined }).costClass).toBe('anlas');
  });

  // 레퍼런스는 경고·확인·거절의 근거(usesAnlas)에 넣지 않는다(사용자 결정 2026-11-25·2026-12-06) — 장당 숫자로만 알린다
  test('레퍼런스 n개 = 장당 5n, usesAnlas 에는 들지 않음', () => {
    const one = classify({ characterReferences: [ref()] });
    expect(one).toEqual({ costClass: 'anlas', referenceAnlasPerImage: 5, usesAnlas: false });
    // 크기·스텝 때문이면 레퍼런스가 있어도 usesAnlas
    expect(classify({ steps: 29, characterReferences: [ref()] })).toEqual({ costClass: 'anlas', referenceAnlasPerImage: 5, usesAnlas: true });
    const three = classify({ characterReferences: [ref(), ref({ path: 'b' }), ref({ path: 'c' })] });
    expect(three.referenceAnlasPerImage).toBe(15);
    // 꺼진 것·경로 없는 것은 보내지 않으므로 세지 않는다
    expect(classify({ characterReferences: [ref({ enabled: false }), ref({ path: '' })] })).toEqual({
      costClass: 'quota',
      referenceAnlasPerImage: 0,
      usesAnlas: false,
    });
  });

  test('V4.5 일반 크기 = opus(구독 무료 추정, Anlas 아님), 큰 크기 = anlas', () => {
    expect(classify({ modelVersion: ModelVersion.V4_5 })).toEqual({
      costClass: 'opus',
      referenceAnlasPerImage: 0,
      usesAnlas: false,
    });
    expect(classify({ modelVersion: ModelVersion.V4_5, steps: 40 }).costClass).toBe('anlas');
  });

  test('V5 Medium 은 실제 스텝(14 고정)으로 판정, 레퍼런스를 받지 않으므로 0', () => {
    const facts = generationCostFacts(values({ modelVersion: ModelVersion.V5Medium, steps: 40, characterReferences: [ref()] }));
    expect(facts.steps).toBe(14);
    expect(facts.referenceCount).toBe(0);
    expect(classifyGenerationCost(facts)).toEqual({ costClass: 'quota', referenceAnlasPerImage: 0, usesAnlas: false });
  });

  test('레퍼런스를 받지 않는 모델(V4) = 0', () => {
    expect(classify({ modelVersion: ModelVersion.V4, characterReferences: [ref()] })).toEqual({
      costClass: 'opus',
      referenceAnlasPerImage: 0,
      usesAnlas: false,
    });
  });

  test('Focused 인페인트는 영역 요청 크기, 생성·I2I 는 focus 를 보지 않는다', () => {
    const focus = { x: 0, y: 0, w: 512, h: 512, context: 48 };
    const big = { resolutionWidth: 2048, resolutionHeight: 2048 };
    expect(classify({ kind: 'inpaint', ...big, focus }).costClass).toBe('quota');
    expect(classify({ kind: 'inpaint', ...big }).costClass).toBe('anlas');
    expect(classify({ kind: 'i2i', ...big, focus }).costClass).toBe('anlas');
  });

  test('focusSpecForRequest — 인페인트 잡·사각형 있음·미러 아님일 때만', () => {
    const focus = { x: 0, y: 0, w: 64, h: 64, context: 48 };
    expect(focusSpecForRequest({ jobType: 'sd_inpaint', focus })).toBe(focus);
    expect(focusSpecForRequest({ jobType: 'sd_i2i', focus })).toBeUndefined();
    expect(focusSpecForRequest({ jobType: 'sd_inpaint', focus, workflowType: 'SDMirror' })).toBeUndefined();
    expect(focusSpecForRequest({ jobType: 'sd_inpaint', focus: { x: 0, y: 0, w: 0, h: 10 } })).toBeUndefined();
    expect(focusSpecForRequest({ jobType: 'sd_inpaint' })).toBeUndefined();
  });

  test('requestSizeOf 는 TaskQueueService.lowerResolution 과 같은 답', () => {
    const cases: [any, number | undefined, number | undefined][] = [
      [Resolution.Custom, 832, 1216],
      [Resolution.Custom, undefined, undefined],
      [{ width: 640, height: 640 }, 1, 1],
      ...Object.values(Resolution)
        .filter((r) => r !== Resolution.Custom)
        .map((r): [any, number, number] => [r, 100, 100]),
    ];
    for (const [r, w, h] of cases) expect(requestSizeOf(r, w, h)).toEqual(lowerResolution(r, w, h));
  });
});

describe('기존 판정과 같은 답(표 대조)', () => {
  const models = [
    ModelVersion.V5,
    ModelVersion.V5Medium,
    ModelVersion.V5Curated,
    ModelVersion.V4_5,
    ModelVersion.V4_5Curated,
    ModelVersion.V4,
    ModelVersion.V4Curated,
    'unknown-model',
  ];
  const sizes: [number, number][] = [
    [832, 1216],
    [1024, 1024],
    [1024, 1088],
    [1536, 1536],
  ];
  const stepsList = [1, 28, 29, 50, 80];
  const refsList = [[], [ref()], [ref(), ref({ path: 'b' })], [ref({ referenceType: 'costume' })], [ref({ enabled: false })]];

  test('costClass = boostCostClass, referenceAnlasPerImage = naiReference, quota ⇔ isOpusFreeEligible', () => {
    let n = 0;
    for (const m of models)
      for (const [w, h] of sizes)
        for (const s of stepsList)
          for (const refs of refsList) {
            const v = values({ modelVersion: m, resolutionWidth: w, resolutionHeight: h, steps: s, characterReferences: refs });
            const facts = generationCostFacts(v);
            const got = classifyGenerationCost(facts);
            const version = normalizeModelVersion(m);
            const steps = effectiveNaiSteps(version, Math.min(s, 50));
            const hasRef = referencesForModel(refs, version).length > 0;
            const expected = boostCostClass({ isV5: isV5ModelVersion(version), width: w, height: h, steps, hasCharacterReference: hasRef });
            const refAnlas = referenceAnlasPerImage(refs, version);
            expect({ m, w, h, s, refs: refs.length, got }).toEqual({
              m,
              w,
              h,
              s,
              refs: refs.length,
              got: {
                costClass: expected,
                referenceAnlasPerImage: refAnlas,
                // 레퍼런스를 빼고 다시 본 등급(크기·스텝만)
                usesAnlas: boostCostClass({ isV5: isV5ModelVersion(version), width: w, height: h, steps, hasCharacterReference: false }) === 'anlas',
              },
            });
            const free = isOpusFreeEligible({ version, width: w, height: h, steps, hasCharacterReference: hasRef });
            expect({ m, w, h, s, quota: got.costClass === 'quota' }).toEqual({ m, w, h, s, quota: free });
            n++;
          }
    expect(n).toBe(models.length * sizes.length * stepsList.length * refsList.length);
  });
});

describe('합계', () => {
  test('전체·무료·Anlas·등급별·레퍼런스 장 수와 장당 범위', () => {
    const quota = classify();
    const opus = classify({ modelVersion: ModelVersion.V4_5 });
    const big = classify({ steps: 40 });
    const ref1 = classify({ characterReferences: [ref()] });
    const ref2Facts = generationCostFacts(values({ characterReferences: [ref(), ref({ path: 'b' })] }));
    expect(
      summarizeGenerationCost([
        { cost: quota, images: 10 },
        { cost: opus, images: 3 },
        { cost: big, images: 2 },
        { cost: ref1, images: 4 },
        { facts: ref2Facts, images: 1 },
        { cost: big, images: 0 },
        { cost: big, images: -3 },
        { cost: big, images: NaN },
        { cost: quota, images: 2.7 },
      ]),
    ).toEqual({
      images: 22,
      // 레퍼런스만 쓰는 5장은 경고 대상이 아니다(등급별 칸은 부스트 등급 그대로 anlas 7)
      freeImages: 20,
      anlasImages: 2,
      byClass: { quota: 12, opus: 3, anlas: 7 },
      referenceImages: 5,
      referenceAnlasPerImage: { min: 5, max: 10 },
    });
  });

  test('빈 목록·레퍼런스 없음 = 범위 null', () => {
    expect(summarizeGenerationCost([])).toEqual({
      images: 0,
      freeImages: 0,
      anlasImages: 0,
      byClass: { quota: 0, opus: 0, anlas: 0 },
      referenceImages: 0,
      referenceAnlasPerImage: null,
    });
    expect(summarizeGenerationCost([{ cost: classify(), images: 5 }]).referenceAnlasPerImage).toBeNull();
  });
});

// ─── 꺼내기 전후 대조 ───

// 옮기기 전의 TaskHandlers.activeFocusSpec·boostFacts 를 그대로 둔 사본(2026-12-06 HEAD c28615e).
function legacyActiveFocusSpec(task: any) {
  const job = task.params.job;
  if (job?.type !== 'sd_inpaint' || !job.focus) return undefined;
  if (task.params.scene?.workflowType === 'SDMirror') return undefined;
  return isFocusRectInput(job.focus) ? job.focus : undefined;
}

function legacyBoostFacts(
  type: 'gen' | 'i2i' | 'inpaint',
  fast: boolean,
  task: any,
  fallbackModelVersion?: unknown,
): BoostJobFacts | undefined {
  const job = task.params.job;
  const scene = task.params.scene;
  if (!job || !scene) return undefined;
  const version = normalizeModelVersion(task.params.generationSnapshot?.modelVersion ?? fallbackModelVersion);
  const isV5 = isV5ModelVersion(version);
  const resol = job.overrideResolution ? job.overrideResolution : scene.resolution;
  let size = lowerResolution(resol as any, scene.resolutionWidth, scene.resolutionHeight);
  const focus = type === 'inpaint' ? legacyActiveFocusSpec(task) : undefined;
  if (focus) {
    const req = focusedRequestSize(focus, size.width || Infinity, size.height || Infinity);
    if (req) size = { width: req.width, height: req.height };
  }
  const hasCharacterReference = referencesForModel(job.characterReferences, version).length > 0;
  return {
    kind: type,
    fast,
    isV5,
    width: Number(size?.width),
    height: Number(size?.height),
    steps: effectiveNaiSteps(version, Math.min(Number(job.steps), 50)),
    hasCharacterReference,
  };
}

function task(opts: {
  type?: 'sd' | 'sd_i2i' | 'sd_inpaint';
  nodelay?: boolean;
  modelVersion?: ModelVersion | null;
  resolution?: any;
  width?: number;
  height?: number;
  overrideResolution?: any;
  steps?: number;
  refs?: any[];
  focus?: any;
  workflowType?: string;
} = {}): any {
  const scene: any = {
    name: 'scene',
    type: opts.type && opts.type !== 'sd' ? 'inpaint' : 'scene',
    resolution: opts.resolution ?? Resolution.Custom,
    resolutionWidth: opts.width ?? 832,
    resolutionHeight: opts.height ?? 1216,
    ...(opts.workflowType ? { workflowType: opts.workflowType } : {}),
  };
  return {
    id: 't',
    params: {
      session: { name: 'p' },
      scene,
      outputPath: 'outs/p/scene',
      nodelay: opts.nodelay ?? false,
      ...(opts.modelVersion === null
        ? {}
        : { generationSnapshot: { schemaVersion: 1, modelVersion: opts.modelVersion ?? ModelVersion.V5 } }),
      job: {
        type: opts.type ?? 'sd',
        steps: opts.steps ?? 28,
        characterReferences: opts.refs ?? [],
        ...(opts.overrideResolution !== undefined ? { overrideResolution: opts.overrideResolution } : {}),
        ...(opts.focus !== undefined ? { focus: opts.focus } : {}),
      },
    },
    done: 0,
    total: 1,
  };
}

// 옮기기 전 calculateCost 의 답(이 HEAD 에서 같은 작업으로 얻은 값을 손으로 적음 — 사람 시작 확인 창의 글자 목록)
const BIG = { scene: 'scene', text: '씬 해상도가 큼' };
const STEPS = { scene: 'scene', text: '스탭 수 28개 초과' };

const FOCUS = { x: 100, y: 100, w: 512, h: 512, context: 48 };
const CASES: { name: string; t: any; cost: any[] }[] = [
  { name: '생성 V5 기본', t: task(), cost: [] },
  { name: '생성 V5 스텝 29', t: task({ steps: 29 }), cost: [STEPS] },
  { name: '생성 V5 Medium 스텝 40', t: task({ modelVersion: ModelVersion.V5Medium, steps: 40 }), cost: [] },
  { name: '생성 큰 해상도 표', t: task({ resolution: Resolution.LargeLandscape }), cost: [BIG] },
  { name: '생성 1MP 초과 사용자 지정', t: task({ width: 1088, height: 1024 }), cost: [BIG] },
  { name: '생성 레퍼런스 있음', t: task({ refs: [ref()] }), cost: [] },
  { name: '생성 레퍼런스 꺼짐', t: task({ refs: [ref({ enabled: false })] }), cost: [] },
  { name: '생성 V4.5', t: task({ modelVersion: ModelVersion.V4_5 }), cost: [] },
  { name: '생성 V4.5 레퍼런스', t: task({ modelVersion: ModelVersion.V4_5, refs: [ref()] }), cost: [] },
  { name: '생성 V4 레퍼런스(안 보냄)', t: task({ modelVersion: ModelVersion.V4, refs: [ref()] }), cost: [] },
  { name: '빠른 생성', t: task({ nodelay: true }), cost: [] },
  { name: '스냅숏 없음(옛 작업)', t: task({ modelVersion: null, steps: 40 }), cost: [STEPS] },
  { name: 'I2I', t: task({ type: 'sd_i2i' }), cost: [] },
  { name: 'I2I 덮어쓰는 해상도', t: task({ type: 'sd_i2i', overrideResolution: Resolution.WallpaperPortrait }), cost: [BIG] },
  { name: 'I2I 빈 덮어쓰기 값', t: task({ type: 'sd_i2i', overrideResolution: '' }), cost: [] },
  { name: 'I2I 큰 크기 + focus(무시)', t: task({ type: 'sd_i2i', width: 2048, height: 2048, focus: FOCUS }), cost: [BIG] },
  { name: '인페인트', t: task({ type: 'sd_inpaint' }), cost: [] },
  { name: '인페인트 큰 크기', t: task({ type: 'sd_inpaint', width: 2048, height: 2048 }), cost: [BIG] },
  { name: 'Focused 인페인트 큰 원본', t: task({ type: 'sd_inpaint', width: 2048, height: 2048, focus: FOCUS }), cost: [] },
  { name: 'Focused 인페인트 크기 모름', t: task({ type: 'sd_inpaint', width: 0, height: 0, focus: FOCUS }), cost: [] },
  { name: 'Focused 무효 사각형', t: task({ type: 'sd_inpaint', width: 2048, height: 2048, focus: { x: 0, y: 0, w: 0, h: 0 } }), cost: [BIG] },
  { name: '미러(영역 없음)', t: task({ type: 'sd_inpaint', width: 2048, height: 2048, focus: FOCUS, workflowType: 'SDMirror' }), cost: [BIG] },
  { name: 'Focused + 레퍼런스 + 스텝 초과', t: task({ type: 'sd_inpaint', width: 2048, height: 2048, focus: FOCUS, refs: [ref()], steps: 30 }), cost: [STEPS] },
];

const handlerFor = (t: any) => taskHandlers.find((h) => h.checkTask(t))! as any;

describe('꺼내기 전후 TaskHandlers 의 답이 같다', () => {
  test.each(CASES)('$name — boostFacts·activeFocusSpec·calculateCost', ({ t, cost }) => {
    const h = handlerFor(t);
    for (const fallback of [undefined, ModelVersion.V4_5, ModelVersion.V5]) {
      expect(h.boostFacts(t, fallback)).toEqual(legacyBoostFacts(h.type, h.fast, t, fallback));
      // 사실 모양도 같다(남는 칸 없음)
      expect(Object.keys(h.boostFacts(t, fallback)).sort()).toEqual(
        Object.keys(legacyBoostFacts(h.type, h.fast, t, fallback)!).sort(),
      );
    }
    expect(activeFocusSpec(t)).toBe(legacyActiveFocusSpec(t));
    expect(h.calculateCost(t)).toEqual(cost);
  });

  test('작업 없는 씬·잡 없음 = undefined', () => {
    const t = task();
    const h = handlerFor(t);
    const noScene = { ...t, params: { ...t.params, scene: undefined } };
    expect(h.boostFacts(noScene)).toBeUndefined();
    expect(legacyBoostFacts('gen', false, noScene)).toBeUndefined();
  });

  test('generationCostFactsOfTask = 그 작업 핸들러의 사실(부스트 칸은 boostFacts 와 같음), 생성 작업이 아니면 undefined', () => {
    for (const { t } of CASES) {
      const facts = generationCostFactsOfTask(t, ModelVersion.V5)!;
      expect(toBoostJobFacts(facts)).toEqual(handlerFor(t).boostFacts(t, ModelVersion.V5));
      expect(facts.referenceCount).toBe(
        referencesForModel(t.params.job.characterReferences, normalizeModelVersion(t.params.generationSnapshot?.modelVersion ?? ModelVersion.V5)).length,
      );
    }
    expect(generationCostFactsOfTask({ params: { job: { type: 'augment' } } } as any)).toBeUndefined();
    expect(generationCostFactsOfTask({ params: { job: { type: 'upscale' } } } as any)).toBeUndefined();
  });
});
