// AI 에이전트 묶음 5 — 앱 쪽 파일 agentImageViewApp 의 읽기·디코드·놓기를 실제 경로로 지난다(2026-12-09 실기 버그의 회귀 테스트).
//   버그: 디코드한 ImageBitmap 의 close 를 「bitmap.close() 를 부르는 함수」로 덮어써 놓을 때 자기 자신을 끝없이 불렀다 —
//   시트는 「Maximum call stack size exceeded」, 한 장 보기는 전부 unreadable. 순수 정의·그리기 테스트는 가짜 그림을 써서 이 길을 지나지 않았다.
//   · WebP·PNG 모두 createImageBitmap 으로 읽고(MIME 은 확장자에서), 그린 뒤 close 는 그림마다 정확히 한 번
//   · 시트는 칸 너비로 줄여 읽기(resizeWidth), 한 장 보기는 원본 크기로 읽기
//   · 놓다가 오류가 나도 그린 결과는 그대로 돌려줌

const mockFiles: Record<string, string> = {};

jest.mock('..', () => ({
  backend: {
    existFile: jest.fn(async (p: string) => p in mockFiles),
    readDataFile: jest.fn(async (p: string) => mockFiles[p]),
    getDataRoot: jest.fn(async () => 'C:\\data'),
  },
  sessionService: { getImageBookmark: () => undefined },
}));
jest.mock('../util', () => ({ extractPromptDataFromBase64: jest.fn(async () => undefined) }));
jest.mock('../imageDetailInfo', () => ({ detailModelLabel: () => undefined, detailRankOf: () => undefined }));

import { agentImageViewPort, outputImagePath } from '../agentImageViewApp';
import { IMAGE_SHEET, sheetGrid } from '../agent/agentImageView';

const session = { name: 'p', scenes: new Map(), inpaints: new Map() } as any;
const scene = { name: 'angry', type: 'scene', mains: [] } as any;

/** 진짜 ImageBitmap 처럼 close 가 프로토타입에 있는 가짜 */
class FakeBitmap {
  static closed = 0;
  static throwOnClose = false;
  constructor(
    public width: number,
    public height: number,
  ) {}
  close() {
    if (FakeBitmap.throwOnClose) throw new Error('close failed');
    FakeBitmap.closed += 1;
  }
}

const bitmapCalls: { type: string; options: any }[] = [];
const drawn: unknown[] = [];

function fakeCanvas() {
  const ctx: any = {
    fillStyle: '',
    font: '',
    fillRect: () => undefined,
    fillText: () => undefined,
    measureText: (t: string) => ({ width: t.length * 6 }),
    drawImage: (img: unknown) => drawn.push(img),
  };
  return { width: 0, height: 0, getContext: () => ctx, toDataURL: (type?: string) => `data:${type};base64,SkVQRw==` };
}

const realCreateElement = document.createElement.bind(document);

beforeEach(() => {
  FakeBitmap.closed = 0;
  FakeBitmap.throwOnClose = false;
  bitmapCalls.length = 0;
  drawn.length = 0;
  for (const k of Object.keys(mockFiles)) delete mockFiles[k];
  (global as any).createImageBitmap = jest.fn(async (blob: Blob, options?: any) => {
    bitmapCalls.push({ type: blob.type, options });
    return new FakeBitmap(options?.resizeWidth ?? 832, options?.resizeWidth ? Math.round((options.resizeWidth * 1216) / 832) : 1216);
  });
  jest.spyOn(document, 'createElement').mockImplementation(((tag: string) => (tag === 'canvas' ? fakeCanvas() : realCreateElement(tag))) as any);
});

afterEach(() => {
  jest.restoreAllMocks();
  delete (global as any).createImageBitmap;
});

const put = (name: string, mime: string) => {
  mockFiles[outputImagePath(session, scene, name)] = `data:${mime};base64,QUJD`;
};

test('한 장 보기: WebP 를 읽어 그리고, 놓기는 한 번(자기 자신을 다시 부르지 않음)', async () => {
  put('1.webp', 'image/webp');
  const res = await agentImageViewPort.renderSingle(session, { kind: 'output', scene, name: '1.webp' }, 512);
  expect(res).toEqual({ data: 'SkVQRw==', width: 350, height: 512 });
  expect(bitmapCalls).toEqual([{ type: 'image/webp', options: undefined }]);
  expect(drawn).toHaveLength(1);
  expect(FakeBitmap.closed).toBe(1);
});

test('시트: 칸마다 칸 너비로 줄여 읽고 하나씩 놓음(WebP·PNG 섞임), 없는 파일만 unreadable', async () => {
  put('1.webp', 'image/webp');
  put('2.png', 'image/png');
  const layout = sheetGrid(3, 832 / 1216, IMAGE_SHEET);
  const cell = (name: string) => ({ source: { kind: 'output' as const, scene, name }, tag: name, favorite: false, bookmark: false });
  const res = await agentImageViewPort.renderSheet(session, layout, [cell('1.webp'), cell('2.png'), cell('gone.webp')]);
  expect(res.data).toBe('SkVQRw==');
  expect(res.unreadable).toEqual([2]);
  expect(bitmapCalls.map((c) => c.type)).toEqual(['image/webp', 'image/png']);
  expect(bitmapCalls.every((c) => c.options?.resizeWidth === layout.cellW)).toBe(true);
  expect(FakeBitmap.closed).toBe(2);
});

test('놓다가 오류가 나도 그린 결과는 돌려줌', async () => {
  put('1.webp', 'image/webp');
  FakeBitmap.throwOnClose = true;
  const res = await agentImageViewPort.renderSingle(session, { kind: 'output', scene, name: '1.webp' }, 512);
  expect(res?.data).toBe('SkVQRw==');
});
