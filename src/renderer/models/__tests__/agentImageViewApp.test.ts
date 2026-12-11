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

import { agentImageViewPort, outputImagePath, variantFilePath } from '../agentImageViewApp';
import { AGENT_SOURCE_OVERLAY, sourceLineWidth } from '../agentImageSheetRender';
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

describe('원본 보기(mode source) — 첨부 파일을 직접 읽어 겹쳐 그림', () => {
  /** 그리기 기록이 남는 가짜 캔버스(마스크 캔버스의 getImageData 는 칠한 칸 목록대로) */
  const ops: string[] = [];
  let painted: [number, number][] = [];
  let sizes: [number, number][] = [];

  function recCanvas() {
    const canvas: any = { width: 0, height: 0 };
    const ctx: any = {
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      globalAlpha: 1,
      imageSmoothingEnabled: false,
      fillRect: () => undefined,
      clearRect: () => undefined,
      save: () => ops.push('save'),
      restore: () => ops.push('restore'),
      setLineDash: (d: number[]) => ops.push(`dash ${d.join(',')}`),
      strokeRect: (x: number, y: number, w: number, h: number) => ops.push(`stroke ${ctx.strokeStyle} ${ctx.lineWidth} ${x},${y},${w},${h}`),
      drawImage: (img: any, ...a: number[]) => ops.push(`draw ${img instanceof FakeBitmap ? 'bitmap' : 'canvas'} alpha ${ctx.globalAlpha} ${a.join(',')}`),
      getImageData: (_x: number, _y: number, w: number, h: number) => {
        const data = new Uint8ClampedArray(w * h * 4);
        for (const [px, py] of painted) {
          const i = (py * w + px) * 4;
          data[i] = 255;
          data[i + 1] = 255;
          data[i + 2] = 255;
          data[i + 3] = 255;
        }
        return { data };
      },
      putImageData: (d: any) => ops.push(`put ${Array.from(d.data.slice(0, 4)).join(',')}`),
    };
    canvas.getContext = () => ctx;
    canvas.toDataURL = (type?: string) => `data:${type};base64,U1JD`;
    return canvas;
  }

  const putVibe = (name: string) => {
    mockFiles[`${variantFilePath(session, name)}`] = 'data:image/png;base64,QUJD';
  };

  beforeEach(() => {
    ops.length = 0;
    painted = [];
    sizes = [];
    (global as any).createImageBitmap = jest.fn(async () => {
      const [w, h] = sizes.shift() ?? [8, 4];
      return new FakeBitmap(w, h);
    });
    jest.spyOn(document, 'createElement').mockImplementation(((tag: string) => (tag === 'canvas' ? recCanvas() : realCreateElement(tag))) as any);
  });

  test('경로는 vibes 폴더의 파일 이름(경로 관문)', () => {
    expect(variantFilePath(session, 'dir/a.png')).toBe(variantFilePath(session, 'a.png'));
    expect(variantFilePath(session, 'a.png')).toContain('vibes');
  });

  test('원본 → 마스크(편집기와 같은 파랑, 50%) → Focused 실선·점선, 마스크 범위·비율, 그림마다 놓기', async () => {
    putVibe('img.png');
    putVibe('mask.png');
    sizes = [
      [8, 4],
      [8, 4],
    ];
    painted = [
      [0, 0],
      [3, 1],
    ];
    const res = await agentImageViewPort.renderSource(
      session,
      { imagePath: 'img.png', maskPath: 'mask.png', focus: { rect: { x: 0, y: 0, w: 8, h: 4 }, redraw: { x: 2, y: 1, w: 4, h: 2 } } },
      512,
    );
    expect(res).toEqual({
      data: 'U1JD',
      width: 8,
      height: 4,
      source: { width: 8, height: 4 },
      mask: { state: 'overlaid', box: { x: 0, y: 0, w: 4, h: 2 }, ratio: 0.063 },
    });
    // 칠한 픽셀은 편집기 색(불투명 파랑)으로 바꾼 층을 50% 로
    expect(ops).toContain(`put ${AGENT_SOURCE_OVERLAY.maskRgb.join(',')},255`);
    const order = ops.filter((o) => o.startsWith('draw') || o.startsWith('stroke'));
    expect(order[0]).toMatch(/^draw bitmap alpha 1/);
    expect(order[1]).toBe('draw bitmap alpha 1 0,0'); // 마스크를 마스크 캔버스에 1:1 로
    expect(order[2]).toMatch(new RegExp(`^draw canvas alpha ${AGENT_SOURCE_OVERLAY.maskAlpha} `));
    expect(order[3]).toContain(`stroke ${AGENT_SOURCE_OVERLAY.focusOuter} 2`);
    expect(order[4]).toContain(`stroke ${AGENT_SOURCE_OVERLAY.focusInner} 2`);
    expect(ops).toContain('dash 6,4');
    expect(FakeBitmap.closed).toBe(2);
  });

  test('마스크 크기가 원본과 다르면 겹치지 않고 크기를 알림, 마스크를 못 읽으면 unreadable, 원본을 못 읽으면 undefined', async () => {
    putVibe('img.png');
    putVibe('small.png');
    sizes = [
      [8, 4],
      [4, 4],
    ];
    const diff = await agentImageViewPort.renderSource(session, { imagePath: 'img.png', maskPath: 'small.png' }, 512);
    expect(diff?.mask).toEqual({ state: 'size_mismatch', width: 4, height: 4 });
    expect(ops.some((o) => o.startsWith('draw canvas'))).toBe(false);
    expect(FakeBitmap.closed).toBe(2);

    const gone = await agentImageViewPort.renderSource(session, { imagePath: 'img.png', maskPath: 'nothing.png' }, 512);
    expect(gone?.mask).toEqual({ state: 'unreadable' });
    expect(await agentImageViewPort.renderSource(session, { imagePath: 'nothing.png' }, 512)).toBeUndefined();
  });

  test('줄인 그림에서 선 굵기는 출력 크기 기준, 사각형은 줄인 비율대로', async () => {
    putVibe('img.png');
    sizes = [[1024, 1024]];
    const res = await agentImageViewPort.renderSource(
      session,
      { imagePath: 'img.png', focus: { rect: { x: 0, y: 0, w: 512, h: 512 }, redraw: { x: 48, y: 48, w: 416, h: 416 } } },
      768,
    );
    expect(res).toMatchObject({ width: 768, height: 768, source: { width: 1024, height: 1024 } });
    expect(res?.mask).toBeUndefined();
    const line = sourceLineWidth(768, 768);
    expect(line).toBe(3);
    // 바깥 상자 = 0,0,384,384 를 반 굵기 들여서
    expect(ops).toContain(`stroke ${AGENT_SOURCE_OVERLAY.focusOuter} 3 1.5,1.5,381,381`);
  });
});
