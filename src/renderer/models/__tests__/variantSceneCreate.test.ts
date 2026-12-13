// 생성 결과 이미지로 새 변형 씬 만들기(variantSceneCreate — 화면 「인페인팅 씬 생성」·「이미지 변형 씬 생성」에서 옮긴 본체)의 동작이
// 종전과 같은가: 순서(읽기 → 이름 → 메타데이터 프리셋 → 해상도·저장 → 조합 적용 → 등록 → 안내 → 기록), 미러 갈래, 1MP 안내, 이름 규칙.

const mockLog: string[] = [];
jest.mock('..', () => ({
  imageService: {
    fetchImage: jest.fn(async (p: string) => {
      mockLog.push(`fetch:${p}`);
      return 'data:image/png;base64,SRC';
    }),
    storeVibeImage: jest.fn(async (_s: unknown, data: string) => {
      mockLog.push(`store:${data}`);
      return `${data}.png`;
    }),
  },
  workFlowService: {
    createPreset: jest.fn((type: string, job: unknown) => ({ type, fromJob: job, image: '', mask: '' })),
    buildPreset: jest.fn((type: string) => ({ type, image: '', mask: '' })),
    presetFromJSON: (p: unknown) => p,
  },
}));
jest.mock('../ImageService', () => ({ dataUriToBase64: (d: string) => d.split(',')[1] }));
jest.mock('../util', () => ({
  extractPromptDataFromBase64: jest.fn(async () => {
    mockLog.push('extract');
    return mockMeta.job;
  }),
}));
jest.mock('../../componenets/BrushTool', () => ({
  getImageDimensions: async () => ({ width: mockMeta.width, height: mockMeta.height }),
}));
jest.mock('../workflows/SDWorkFlow', () => ({
  prepareMirrorCanvas: jest.fn(async () => {
    mockLog.push('mirrorCanvas');
    return { canvas: 'CANVAS', mask: 'MASK', width: 1600, height: 1024, cropX: 12 };
  }),
}));
jest.mock('../appStateRef', () => ({ getAppState: () => ({ pushMessage: (m: string) => mockLog.push(`toast:${m}`) }) }));
jest.mock('../sceneStructureUndo', () => ({
  recordScenesCreated: jest.fn((_s: unknown, scenes: { name: string }[], label: string, opts?: Record<string, unknown>) => {
    mockLog.push(`record:${scenes.map((x) => x.name).join(',')}:${label}:${opts ? Object.keys(opts).join('+') : ''}`);
    return true;
  }),
  mirrorImageHooks: jest.fn(() => ({ afterUndo: () => {}, afterRedo: () => {} })),
}));

const mockMeta = { job: { prompt: 'x' } as unknown, width: 1000, height: 1500 };

import { InpaintScene, Scene, Session } from '../types';
import { UNDO_TEXT } from '../undoService';
import { COMBO_SOURCE_TEXT } from '../comboSource';
import { IMAGE_RESOLUTION_TEXT } from '../inpaintResolution';
import { createVariantSceneFromResult, nextVariantSceneName, variantSceneOf } from '../variantSceneCreate';

function session() {
  const s = new Session();
  s.name = 'p';
  const sc = new Scene();
  sc.name = 'A';
  sc.resolution = 'portrait';
  s.addScene(sc);
  const log: string[] = [];
  const add = s.addScene.bind(s);
  s.addScene = ((x: any) => {
    mockLog.push(`add:${x.name}`);
    return add(x);
  }) as any;
  return { s, sc, log };
}

beforeEach(() => {
  mockLog.length = 0;
  mockMeta.job = { prompt: 'x' };
  mockMeta.width = 1000;
  mockMeta.height = 1500;
});

test('이름 = 원본 씬 이름 + 첫 빈 번호(reserved 도 피함)', () => {
  const { s } = session();
  expect(nextVariantSceneName(s, 'A')).toBe('A0');
  const v = new InpaintScene();
  v.name = 'A0';
  s.addScene(v);
  expect(nextVariantSceneName(s, 'A')).toBe('A1');
  expect(nextVariantSceneName(s, 'A', ['A1'])).toBe('A2');
});

test('I2I 단일 — 읽기 → 메타데이터 프리셋 → 저장 → 등록 → 기록, 해상도 = 이미지 크기, 1MP 초과 안내는 돌려줌(토스트는 화면)', async () => {
  const { s } = session();
  const out = await createVariantSceneFromResult(s, s.scenes.get('A')!, 'SDI2I', 'outs/p/A/a1.png', { kind: 'single' });
  expect(out?.scene.name).toBe('A0');
  expect(out?.scene.preset).toMatchObject({ type: 'SDI2I', fromJob: { prompt: 'x' }, image: 'SRC.png' });
  expect(out?.scene).toMatchObject({ resolution: 'custom', resolutionWidth: 1024, resolutionHeight: 1536, sceneRef: 'A', sourceImage: 'a1.png' });
  expect(out?.paidNotice).toBe(IMAGE_RESOLUTION_TEXT.paid(1024, 1536));
  expect(mockLog).toEqual(['fetch:outs/p/A/a1.png', 'extract', 'store:SRC', 'add:A0', `record:A0:${UNDO_TEXT.variantSceneCreate('A0')}:`]);
});

test('메타데이터 없음 = 처음 값 프리셋, 1MP 이하면 안내 없음', async () => {
  const { s } = session();
  mockMeta.job = undefined;
  mockMeta.width = 832;
  mockMeta.height = 1216;
  const out = await createVariantSceneFromResult(s, s.scenes.get('A')!, 'SDInpaint', 'outs/p/A/a1.png', { kind: 'single' });
  expect(out?.scene.preset).toMatchObject({ type: 'SDInpaint', image: 'SRC.png' });
  expect(out?.scene.preset.fromJob).toBeUndefined();
  expect(out?.paidNotice).toBeUndefined();
  expect(out?.scene.resolution).toBe('portrait');
});

test('조합(현재 프롬프트 → 중간) — 등록 전에 적용, 안내 토스트는 등록과 기록 사이', async () => {
  const { s } = session();
  const v = new InpaintScene();
  v.name = 'V';
  s.addScene(v);
  mockLog.length = 0;
  const apply = jest.fn((scene: InpaintScene) => {
    mockLog.push(`apply:${scene.name}`);
    return 'shared' as const;
  });
  const out = await createVariantSceneFromResult(s, v, 'SDI2I', 'inpaints/p/V/v1.png', { kind: 'combo', apply, mode: 'shared', fromCurrent: true });
  expect(out?.scene).toMatchObject({ name: 'V0', sceneRef: undefined, sourceImage: undefined });
  expect(mockLog.slice(-4)).toEqual(['apply:V0', 'add:V0', `toast:${COMBO_SOURCE_TEXT.currentNotice}`, `record:V0:${UNDO_TEXT.variantSceneCreate('V0')}:`]);
});

test('미러 — 세션 미러 원본·합성 캔버스·마스크 저장, 해상도 = 캔버스, 기록에 미러 원본 되돌림 훅', async () => {
  const { s } = session();
  s.mirrorImage = 'old.png';
  const out = await createVariantSceneFromResult(s, s.scenes.get('A')!, 'SDMirror', 'outs/p/A/a1.png', { kind: 'single' });
  expect(s.mirrorImage).toBe('SRC.png');
  expect(out?.scene).toMatchObject({ resolution: 'custom', resolutionWidth: 1600, resolutionHeight: 1024, mirrorCropX: 12 });
  expect(out?.scene.preset).toMatchObject({ image: 'CANVAS.png', mask: 'MASK.png' });
  expect(out?.paidNotice).toBeUndefined();
  expect(mockLog).toEqual([
    'fetch:outs/p/A/a1.png',
    'extract',
    'store:SRC',
    'mirrorCanvas',
    'store:CANVAS',
    'store:MASK',
    'add:A0',
    `record:A0:${UNDO_TEXT.variantSceneCreate('A0')}:afterUndo+afterRedo`,
  ]);
});

// 2026-12-13: 원본 씬이 없는 새 변형 씬(프로젝트 바깥의 이미지 — 에이전트 image_derive)
test('variantSceneOf: 원본 씬이 없으면 해상도는 이미지 크기만 쓰고 원본 연결은 비운다. 이미지 크기도 모르면 만들지 않는다', () => {
  const made = variantSceneOf({
    name: '이미지0',
    workflowType: 'SDInpaint',
    preset: { image: 'x.png' },
    source: undefined,
    sourceImage: undefined,
    fromImage: { resolution: 'custom', width: 832, height: 640 } as any,
  });
  expect(made).not.toBeNull();
  expect({ name: made!.name, type: made!.type, ref: (made as any).sceneRef, src: (made as any).sourceImage }).toEqual({
    name: '이미지0',
    type: 'inpaint',
    ref: undefined,
    src: undefined,
  });
  expect({ r: made!.resolution, w: made!.resolutionWidth, h: made!.resolutionHeight }).toEqual({ r: 'custom', w: 832, h: 640 });
  expect(
    variantSceneOf({ name: '이미지1', workflowType: 'SDInpaint', preset: {}, source: undefined, sourceImage: undefined, fromImage: undefined }),
  ).toBeNull();
});
