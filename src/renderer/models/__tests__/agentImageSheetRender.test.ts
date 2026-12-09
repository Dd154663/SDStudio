// AI 에이전트 묶음 5 파트 1 — image_view 그리기(가짜 캔버스): 한 장씩 읽고 놓기, 못 읽은 칸, 표시 순서, 씬 이름 띠, 캔버스 돌려주기.
import { renderAgentImageSheet, renderAgentSingleImage, singleImageSize, AGENT_SHEET_COLORS } from '../agentImageSheetRender';
import type { AgentImageCanvas, AgentImageDrawable } from '../agentImageSheetRender';
import { IMAGE_SHEET, sheetGrid } from '../agent/agentImageView';
import type { AgentSheetDrawCell } from '../agent/agentImageView';

function fakeCanvas(log: string[]) {
  const ctx: any = {
    fillStyle: '',
    font: '',
    textBaseline: '',
    textAlign: '',
    imageSmoothingEnabled: false,
    fillRect: (x: number, y: number, w: number, h: number) => log.push(`rect ${ctx.fillStyle} ${x},${y},${w},${h}`),
    fillText: (t: string) => log.push(`text ${t}`),
    measureText: (t: string) => ({ width: t.length * 6 }),
    drawImage: (img: { id: string }) => log.push(`draw ${img.id}`),
  };
  const canvas: AgentImageCanvas = {
    width: 0,
    height: 0,
    getContext: () => ctx,
    toDataURL: (type?: string) => `data:${type};base64,SkVQRw==`,
  };
  return canvas;
}

const cell = (name: string, extra: Partial<AgentSheetDrawCell> = {}): AgentSheetDrawCell => ({
  source: { kind: 'output', scene: { name: 's' } as any, name },
  tag: name,
  favorite: false,
  bookmark: false,
  ...extra,
});

test('시트: 한 장씩 읽고 바로 놓음, 못 읽은 칸은 회색, 표시는 그림 뒤', async () => {
  const log: string[] = [];
  let canvas!: AgentImageCanvas;
  const loaded: string[] = [];
  const released: string[] = [];
  const order: string[] = [];
  const layout = sheetGrid(3, 1, IMAGE_SHEET, true);
  const res = await renderAgentImageSheet(layout, [cell('1', { favorite: true, bookmark: true }), cell('2'), cell('3', { sceneLabel: 'a very long scene name' })], {
    createCanvas: (w, h) => {
      canvas = fakeCanvas(log);
      canvas.width = w;
      canvas.height = h;
      return canvas;
    },
    loadImage: async (src: any, fitWidth) => {
      expect(fitWidth).toBe(layout.cellW);
      loaded.push(src.name);
      order.push(`load ${src.name}`);
      if (src.name === '2') throw new Error('broken');
      return { width: 100, height: 100, id: src.name } as AgentImageDrawable;
    },
    releaseImage: (img: any) => {
      released.push(img.id);
      order.push(`release ${img.id}`);
    },
  });
  expect(res).toEqual({ data: 'SkVQRw==', unreadable: [1] });
  // 앞 그림을 놓은 뒤에 다음 그림을 읽는다(한 번에 한 장)
  expect(order).toEqual(['load 1', 'release 1', 'load 2', 'load 3', 'release 3']);
  expect(released).toEqual(['1', '3']);
  const firstText = log.findIndex((l) => l.startsWith('text'));
  const lastDraw = log.map((l) => l.startsWith('draw')).lastIndexOf(true);
  expect(lastDraw).toBeLessThan(firstText);
  expect(log.some((l) => l.startsWith(`rect ${AGENT_SHEET_COLORS.empty}`))).toBe(true);
  expect(log.filter((l) => l.startsWith('text'))).toEqual(['text 1', 'text BM', 'text FAV', 'text 2', 'text 3', expect.stringMatching(/^text a /)]);
  // 씬 이름 띠는 그림 아래(그림 밖)에 — 셋째 칸의 그림 자리 바로 밑, 높이 labelH
  expect(layout.labelH).toBeGreaterThan(0);
  expect(log.some((l) => l.startsWith(`rect ${AGENT_SHEET_COLORS.sceneBack}`))).toBe(true);
  // 캔버스 메모리를 돌려줌
  expect([canvas.width, canvas.height]).toEqual([0, 0]);
});

test('시트: REF 칸은 붉은 바탕, 취소되면 오류', async () => {
  const log: string[] = [];
  const layout = sheetGrid(2, 1);
  const deps = {
    createCanvas: () => fakeCanvas(log),
    loadImage: async () => ({ width: 10, height: 10, id: 'x' }) as AgentImageDrawable,
  };
  await renderAgentImageSheet(layout, [cell('ref', { tag: 'REF' }), cell('1')], deps);
  expect(log.some((l) => l.startsWith(`rect ${AGENT_SHEET_COLORS.refBack}`))).toBe(true);
  await expect(renderAgentImageSheet(layout, [cell('1')], { ...deps, isCancelled: () => true })).rejects.toThrow();
});

test('한 장: 긴 변까지 줄이고 키우지 않음, 못 읽으면 undefined', async () => {
  expect(singleImageSize(832, 1216, 512)).toEqual({ width: 350, height: 512 });
  expect(singleImageSize(300, 200, 768)).toEqual({ width: 300, height: 200 });
  const log: string[] = [];
  const released: string[] = [];
  const r = await renderAgentSingleImage({ kind: 'output', scene: { name: 's' } as any, name: 'a' }, 512, {
    createCanvas: () => fakeCanvas(log),
    loadImage: async () => ({ width: 832, height: 1216, id: 'a' }) as AgentImageDrawable,
    releaseImage: (img: any) => released.push(img.id),
  });
  expect(r).toEqual({ data: 'SkVQRw==', width: 350, height: 512 });
  expect(released).toEqual(['a']);
  expect(log[0]).toBe(`rect ${AGENT_SHEET_COLORS.background} 0,0,350,512`);
  const none = await renderAgentSingleImage({ kind: 'output', scene: { name: 's' } as any, name: 'b' }, 512, {
    createCanvas: () => fakeCanvas(log),
    loadImage: async () => undefined,
  });
  expect(none).toBeUndefined();
});
