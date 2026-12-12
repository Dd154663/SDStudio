// AI 에이전트 묶음 5 파트 1 — image_view·scene_read 의 images(순수 계산 + 가짜 그리기 창).
// 고르기 세 규칙, 시트 고르게 나누기, 격자, 4장 넘김의 nextOffset, 4MB 멈춤, 여러 씬의 칸 씬 이름, info 의 base64 빼기, 없는 이름.
import {
  IMAGE_SHEET,
  IMAGE_VIEW_DATA_MAX_CHARS,
  imageInfoView,
  pickImages,
  planSheets,
  sheetGrid,
  absoluteDataPath,
  parseImageView,
  IMAGE_SOURCE_MAX,
  IMAGE_VIEW_TIME_BUDGET_MS,
  maskCoverage,
  sourcePlanOf,
  SOURCE_LEGEND,
  SOURCE_NO_IMAGE,
  SOURCE_NO_PRESET,
  SOURCE_UNREADABLE,
} from '../agent/agentImageView';
import type { AgentImageViewPort, AgentSheetDrawCell, AgentSourceViewRequest } from '../agent/agentImageView';
import { runAgentTool } from '../agent/agentReadTools';
import type { AgentReadDeps } from '../agent/agentReadTools';

const T = (n: number) => `${1_733_000_000_000 + n}.png`;

function scene(name: string, mains: string[] = [], type: 'scene' | 'inpaint' = 'scene') {
  return {
    type,
    name,
    resolution: 'portrait',
    mains,
    slots: [[{ id: 'p1', prompt: '1girl' }]],
    meta: new Map(),
    sceneUC: '',
    sceneCharacterPrompts: [],
  };
}

function makeDeps(outputs: Record<string, string[]>, mains: Record<string, string[]> = {}, port?: Partial<AgentImageViewPort>) {
  const session = {
    name: 'p',
    scenes: new Map(Object.keys(outputs).map((n) => [n, scene(n, mains[n] ?? [])])),
    inpaints: new Map(),
    characterPresets: new Map(),
  };
  const drawn: { cells: readonly AgentSheetDrawCell[]; cols: number; rows: number }[] = [];
  const fullPort: AgentImageViewPort = {
    folderOf: async (_s, sc) => `C:\\data\\outs\\p\\${sc.name}`,
    imageBookmark: () => undefined,
    rankOf: () => undefined,
    renderSheet: async (_s, layout, cells) => {
      drawn.push({ cells, cols: layout.cols, rows: layout.rows });
      return { data: 'QUJD', unreadable: [] };
    },
    renderSingle: async () => ({ data: 'QUJD', width: 512, height: 512 }),
    readInfo: async () => ({ meta: undefined }),
    renderSource: async () => ({ data: 'QUJD', width: 512, height: 512, source: { width: 1024, height: 1024 } }),
    ...port,
  };
  const deps = {
    getSession: () => session as any,
    getOutputs: (_s: unknown, sc: { name: string }) => outputs[sc.name] ?? [],
    imageView: fullPort,
  } as unknown as AgentReadDeps;
  return { deps, drawn, session };
}

const call = (args: unknown, deps: AgentReadDeps) => runAgentTool('image_view' as any, args, deps);

describe('고르기 세 규칙', () => {
  const outputs = [T(1), T(2), T(3), T(4), 'odd-name.png'];
  const mains = [T(2), T(4)];
  test('recent = 최근 생성순(생성 시각이 아닌 이름은 뒤), 즐겨찾기 섞음', () => {
    expect(pickImages(outputs, mains, 'recent', undefined)).toEqual([T(4), T(3), T(2), T(1), 'odd-name.png']);
    expect(pickImages(outputs, mains, 'recent', 2)).toEqual([T(4), T(3)]);
  });
  test('favorites = 즐겨찾기만, non_favorites = 나머지(최근순)', () => {
    expect(pickImages(outputs, mains, 'favorites', undefined)).toEqual([T(4), T(2)]);
    expect(pickImages(outputs, mains, 'non_favorites', undefined)).toEqual([T(3), T(1), 'odd-name.png']);
  });
  test('보이는 목록에 없는 즐겨찾기는 세지 않음', () => {
    expect(pickImages([T(1)], [T(9)], 'favorites', undefined)).toEqual([]);
  });
});

describe('시트 나누기', () => {
  test('4장 안이면 고르게(20장·12칸 → 10+10, 13장 → 7+6)', () => {
    expect(planSheets(20, 0, 12, false)).toEqual({ sizes: [10, 10], shown: 20, nextOffset: null });
    expect(planSheets(13, 0, 12, false).sizes).toEqual([7, 6]);
  });
  test('기준 이미지가 있으면 한 칸 뺀 수로', () => {
    expect(planSheets(22, 0, 12, true).sizes).toEqual([11, 11]);
    expect(planSheets(12, 0, 12, true).sizes).toEqual([6, 6]);
  });
  test('4장을 넘으면 가득 4장 + nextOffset, offset 부터 이어서', () => {
    expect(planSheets(100, 0, 12, false)).toEqual({ sizes: [12, 12, 12, 12], shown: 48, nextOffset: 48 });
    expect(planSheets(100, 90, 12, false)).toEqual({ sizes: [10], shown: 10, nextOffset: null });
    expect(planSheets(5, 5, 12, false)).toEqual({ sizes: [], shown: 0, nextOffset: null });
  });
});

describe('격자', () => {
  const within = (l: ReturnType<typeof sheetGrid>) => {
    expect(l.width).toBeLessThanOrEqual(IMAGE_SHEET.maxLongSide);
    expect(l.height).toBeLessThanOrEqual(IMAGE_SHEET.maxLongSide);
    expect(l.width * l.height).toBeLessThanOrEqual(IMAGE_SHEET.pixelBudget);
    expect(l.cellW).toBeLessThanOrEqual(IMAGE_SHEET.maxCellWidth);
  };
  test('정사각 9장 → 3×3', () => {
    const l = sheetGrid(9, 1);
    expect([l.cols, l.rows]).toEqual([3, 3]);
    expect(l.cells).toHaveLength(9);
    within(l);
  });
  test('씬 이름 띠는 그림 밖: 줄 높이에 띠가 더해지고 그림 자리는 겹치지 않음', () => {
    const plain = sheetGrid(12, 832 / 1216);
    expect(plain.labelH).toBe(0);
    const l = sheetGrid(12, 832 / 1216, IMAGE_SHEET, true);
    within(l);
    expect(l.labelH).toBeGreaterThan(0);
    // 아랫줄 그림은 윗줄 그림 + 띠 아래에서 시작
    const first = l.cells[0];
    const below = l.cells[l.cols];
    expect(below.y).toBeGreaterThanOrEqual(first.y + first.h + l.labelH);
    // 마지막 줄의 띠도 시트 안
    expect(Math.max(...l.cells.map((c) => c.y + c.h)) + l.labelH).toBeLessThanOrEqual(l.height);
  });
  test('한 장은 칸 너비 상한(400)', () => {
    const l = sheetGrid(1, 832 / 1216);
    expect(l.cellW).toBe(IMAGE_SHEET.maxCellWidth);
    within(l);
  });
  test('세로 24장·가로 12장도 한도 안, 칸끼리 겹치지 않음', () => {
    for (const [n, a] of [
      [24, 832 / 1216],
      [12, 1216 / 832],
      [7, 832 / 1216],
    ] as const) {
      const l = sheetGrid(n, a);
      within(l);
      expect(l.cols * l.rows).toBeGreaterThanOrEqual(n);
      const right = Math.max(...l.cells.map((c) => c.x + c.w));
      const bottom = Math.max(...l.cells.map((c) => c.y + c.h));
      expect(right).toBeLessThanOrEqual(l.width);
      expect(bottom).toBeLessThanOrEqual(l.height);
    }
  });
});

test('절대 경로는 루트의 구분자를 따른다', () => {
  expect(absoluteDataPath('C:\\Users\\x\\SDStudio\\', 'workspace/projects/p/outs/a')).toBe('C:\\Users\\x\\SDStudio\\workspace\\projects\\p\\outs\\a');
  expect(absoluteDataPath('/data/app/', 'outs/p/a')).toBe('/data/app/outs/p/a');
});

describe('image_view 시트', () => {
  test('4장을 넘으면 nextOffset·remaining, 칸 번호는 이 호출 안에서', async () => {
    const names = Array.from({ length: 60 }, (_, i) => T(i));
    const { deps, drawn } = makeDeps({ a: names });
    const res: any = await call({ scenes: ['a'], all: true }, deps);
    expect(res.isError).toBeFalsy();
    const s = res.structuredContent;
    expect([s.total, s.shown, s.remaining, s.nextOffset]).toEqual([60, 48, 12, 48]);
    expect(s.sheets).toHaveLength(4);
    expect(res.content.filter((c: any) => c.type === 'image')).toHaveLength(4);
    expect(drawn[1].cells[0].tag).toBe('13');
    const next: any = await call({ scenes: ['a'], all: true, offset: 48 }, deps);
    // 칸 번호는 호출마다 1부터(파일 이름으로 가리킨다)
    expect(next.structuredContent.sheets[0].cells[0]).toEqual({ n: 1, name: T(11) });
    expect(next.structuredContent.nextOffset).toBeNull();
  });

  test('4MB 에 닿기 전에 멈추고 나머지는 notIncluded', async () => {
    const big = 'A'.repeat(Math.floor(IMAGE_VIEW_DATA_MAX_CHARS / 2.5));
    const names = Array.from({ length: 48 }, (_, i) => T(i));
    const { deps } = makeDeps({ a: names }, {}, { renderSheet: async () => ({ data: big, unreadable: [] }) });
    const res: any = await call({ scenes: ['a'], all: true }, deps);
    const s = res.structuredContent;
    expect(s.stopped).toBe('size');
    expect(s.sheets).toHaveLength(2);
    expect(s.shown).toBe(24);
    expect(s.notIncluded).toHaveLength(24);
    expect(s.nextOffset).toBe(24);
    expect(res.content.filter((c: any) => c.type === 'image')).toHaveLength(2);
    expect(JSON.stringify(s)).not.toContain(big.slice(0, 100));
  });

  test('씬이 둘 이상이면 칸에 씬 이름, 요약 칸에 scene', async () => {
    const { deps, drawn } = makeDeps({ a: [T(1)], b: [T(2)] });
    const res: any = await call({ scenes: ['a', 'b', '없음'] }, deps);
    const s = res.structuredContent;
    expect(drawn[0].cells.map((c) => c.sceneLabel)).toEqual(['a', 'b']);
    expect(s.sheets[0].cells).toEqual([
      { n: 1, name: T(1), scene: 'a' },
      { n: 2, name: T(2), scene: 'b' },
    ]);
    expect(s.notFoundScenes).toEqual(['없음']);
    // 씬 하나면 씬 이름을 그리지 않음
    const one = makeDeps({ a: [T(1)] });
    await call({ scenes: ['a'] }, one.deps);
    expect(one.drawn[0].cells[0].sceneLabel).toBeUndefined();
  });

  test('없는 파일 이름은 notFound, 표시(즐겨찾기·북마크)', async () => {
    const { deps } = makeDeps({ a: [T(1), T(2)] }, { a: [T(2)] }, { imageBookmark: () => T(1) });
    const res: any = await call({ scenes: ['a'], names: [T(2), 'gone.png', T(1)] }, deps);
    const s = res.structuredContent;
    expect(s.notFound).toEqual(['gone.png']);
    expect(s.sheets[0].cells).toEqual([
      { n: 1, name: T(2), favorite: true },
      { n: 2, name: T(1), bookmark: true },
    ]);
  });

  test('reference 는 시트마다 첫 칸 REF, 없는 이미지는 오류', async () => {
    const { deps, drawn } = makeDeps({ a: Array.from({ length: 30 }, (_, i) => T(i)), r: [T(99)] });
    const res: any = await call({ scenes: ['a'], count: 22, reference: { scene: 'r', name: T(99) } }, deps);
    expect(res.structuredContent.sheets).toHaveLength(2);
    expect(drawn.map((d) => d.cells[0].tag)).toEqual(['REF', 'REF']);
    expect(drawn.map((d) => d.cells.length)).toEqual([12, 12]);
    const bad: any = await call({ scenes: ['a'], reference: { scene: 'r', name: 'x.png' } }, deps);
    expect(bad.isError).toBe(true);
  });

  test('reference attached: 공용 설정에 붙은 레퍼런스·바이브를 REF 로, 없으면 다음 할 일을 알리는 오류', async () => {
    const { deps, drawn, session } = makeDeps({ a: [T(1), T(2)] });
    (session as any).selectedWorkflow = { workflowType: 'gen', presetName: 'p1' };
    const shared = { characterReferences: [{ path: 'r0.png' }, { path: 'dir/r1.png' }], vibes: [] as unknown[] };
    Object.assign(deps as any, {
      workflowDef: () => ({ title: '이미지생성', i2i: false, presetVars: [], sharedVars: [{ name: 'vibes', type: 'vibeSet' }, { name: 'characterReferences', type: 'characterReferences' }] }),
      commonSetup: () => ({ type: 'gen', preset: {}, shared }),
    });
    const res: any = await call({ scenes: ['a'], reference: { attached: 'reference', index: 1 } }, deps);
    expect(res.isError).toBeFalsy();
    expect(res.structuredContent.reference).toEqual({ attached: 'reference', index: 1, of: 2 });
    expect(drawn[0].cells[0]).toMatchObject({ tag: 'REF', source: { kind: 'reference', ref: { kind: 'attached', list: 'reference', path: 'dir/r1.png' } } });
    // index 생략 = 0
    const first: any = await call({ scenes: ['a'], reference: { attached: 'reference' } }, deps);
    expect(first.structuredContent.reference).toEqual({ attached: 'reference', index: 0, of: 2 });
    // 번호가 목록 밖
    const out: any = await call({ scenes: ['a'], reference: { attached: 'reference', index: 2 } }, deps);
    expect(out.isError).toBe(true);
    expect(out.content[0].text).toContain('index 0~1');
    // 붙은 것이 없으면 생성 이미지에서 고르라고 알림
    const none: any = await call({ scenes: ['a'], reference: { attached: 'vibe' } }, deps);
    expect(none.isError).toBe(true);
    expect(none.content[0].text).toContain('default');
    // 변형 작업 종류는 공용 설정이 없음
    Object.assign(deps as any, { workflowDef: () => ({ title: '변형', i2i: true, presetVars: [], sharedVars: [] }) });
    const i2i: any = await call({ scenes: ['a'], reference: { attached: 'reference' } }, deps);
    expect(i2i.isError).toBe(true);
  });

  test('그리기 창이 없으면 오류 결과', async () => {
    const { deps } = makeDeps({ a: [T(1)] });
    (deps as any).imageView = undefined;
    const res: any = await call({ scenes: ['a'] }, deps);
    expect(res.isError).toBe(true);
  });
});

describe('image_view single·info', () => {
  test('single: 못 읽은 것은 unreadable, 그림 블록은 읽은 것만', async () => {
    const { deps } = makeDeps(
      { a: [T(1), T(2)] },
      {},
      { renderSingle: async (_s, src: any) => (src.name === T(1) ? { data: 'QUJD', width: 384, height: 560 } : undefined) },
    );
    const res: any = await call({ scenes: ['a'], mode: 'single', names: [T(1), T(2), 'gone.png'], size: 768 }, deps);
    const s = res.structuredContent;
    expect(s.items).toEqual([
      { n: 1, name: T(1), width: 384, height: 560 },
      { name: T(2), unreadable: true },
    ]);
    expect(s.notFound).toEqual(['gone.png']);
    expect(res.content.filter((c: any) => c.type === 'image')).toHaveLength(1);
  });

  test('info: base64 는 빼고 개수만, 정보 없음은 null(오류 아님)', async () => {
    const b64 = 'iVBORw0KGgo' + 'A'.repeat(3000);
    const meta = {
      prompt: '1girl, smile',
      uc: 'lowres',
      seed: 42,
      steps: 28,
      sampling: 'k_euler',
      promptGuidance: 5,
      resolution: { width: 832, height: 1216 },
      vibes: [{ path: '', image: b64 }],
      vibeImageData: b64,
      referenceImageData: b64,
      characterReferences: [{ path: '', image: b64 }],
      characterPrompts: [{ prompt: 'girl', uc: '' }],
    };
    expect(imageInfoView(meta, 'V4.5 Full')).toEqual({
      prompt: '1girl, smile',
      negative: 'lowres',
      seed: 42,
      steps: 28,
      sampler: 'k_euler',
      scale: 5,
      model: 'V4.5 Full',
      width: 832,
      height: 1216,
      characters: [{ prompt: 'girl' }],
      vibes: 1,
      characterReferences: 1,
    });
    expect(imageInfoView({ prompt: b64 })).toEqual({});
    expect(imageInfoView({ prompt: 'data:image/png;base64,AAAA' })).toEqual({});
    expect(imageInfoView(undefined)).toBeNull();

    const { deps } = makeDeps(
      { a: [T(1), T(2)] },
      {},
      { readInfo: async (_s, _sc, name) => (name === T(1) ? { meta, model: 'V4.5 Full' } : { meta: undefined }) },
    );
    const res: any = await call({ scenes: ['a'], mode: 'info', names: [T(1), T(2)] }, deps);
    expect(res.isError).toBeFalsy();
    expect(res.content.every((c: any) => c.type === 'text')).toBe(true);
    expect(JSON.stringify(res)).not.toContain('iVBORw0KGgo');
    expect(res.structuredContent.items[1]).toEqual({ name: T(2), info: null });
  });
});

describe('입력 검사', () => {
  test('names 는 씬 하나, 갈래 밖 인자는 거절', () => {
    expect(() => parseImageView({ scenes: ['a', 'b'], names: ['x'] })).toThrow();
    expect(() => parseImageView({ scenes: ['a'], mode: 'single' })).toThrow();
    expect(() => parseImageView({ scenes: ['a'], mode: 'info', names: ['x'], size: 512 })).toThrow();
    expect(() => parseImageView({ scenes: ['a'], count: 3, all: true })).toThrow();
    expect(() => parseImageView({ scenes: ['a'], per_sheet: 10 })).toThrow();
    expect(() => parseImageView({ scenes: ['a'], count: 25 })).toThrow();
    expect(() => parseImageView({ scenes: ['a'], mode: 'single', names: Array.from({ length: 9 }, (_, i) => `${i}`) })).toThrow();
    expect(() => parseImageView({ scenes: ['a'], reference: { scene: 'a' } })).toThrow();
    expect(() => parseImageView({ scenes: ['a'], reference: { scene: 'a', name: 'x', character_preset: 'c' } })).toThrow();
    expect(() => parseImageView({ scenes: ['a'], reference: { attached: 'reference', scene: 'a' } })).toThrow();
    expect(() => parseImageView({ scenes: ['a'], reference: { attached: 'other' } })).toThrow();
    expect(() => parseImageView({ scenes: ['a'], reference: { scene: 'a', name: 'x', index: 1 } })).toThrow();
    expect((parseImageView({ scenes: ['a'], reference: { attached: 'vibe' } }) as any).reference).toEqual({ attached: 'vibe', index: 0 });
    expect(parseImageView({ scenes: ['a'] })).toEqual({ mode: 'sheet', type: 'scene', scenes: ['a'], pick: 'recent', count: 12, cells: 12, offset: 0 });
  });
});

describe('scene_read images', () => {
  test('씬마다 파일·즐겨찾기·순위·북마크·폴더, 거짓 칸 생략, 씬마다 페이지', async () => {
    const { deps } = makeDeps(
      { a: [T(3), T(2), T(1)], b: [] },
      { a: [T(2)] },
      { imageBookmark: (_s, sc) => (sc.name === 'a' ? T(1) : undefined), rankOf: (_sc, n) => (n === T(3) ? 1 : undefined) },
    );
    const res: any = await runAgentTool('scene_read', { names: ['a', 'b', '없음'], images: true, limit: 2 }, deps);
    expect(res.isError).toBeFalsy();
    const s = res.structuredContent;
    expect(s.items[0]).toEqual({
      name: 'a',
      total: 3,
      favorites: 1,
      folder: 'C:\\data\\outs\\p\\a',
      offset: 0,
      nextOffset: 2,
      images: [{ name: T(3), rank: 1 }, { name: T(2), favorite: true }],
    });
    expect(s.items[1]).toMatchObject({ name: 'b', total: 0, images: [], nextOffset: null });
    expect(s.notFound).toEqual(['없음']);
    expect(s.folderNote).toMatch(/read/i);
    const page2: any = await runAgentTool('scene_read', { names: ['a'], images: true, limit: 2, offset: 2 }, deps);
    expect(page2.structuredContent.items[0].images).toEqual([{ name: T(1), bookmark: true }]);
  });

  test('images 는 names 가 필요하고 다른 갈래와 함께 쓰지 않음', async () => {
    const { deps } = makeDeps({ a: [T(1)] });
    expect(((await runAgentTool('scene_read', { images: true }, deps)) as any).isError).toBe(true);
    expect(((await runAgentTool('scene_read', { names: ['a'], images: true, preview: true }, deps)) as any).isError).toBe(true);
    expect(((await runAgentTool('scene_read', { names: ['a'], images: true, trash: true }, deps)) as any).isError).toBe(true);
  });
});

describe('image_view source(변형 씬 원본 + 마스크·Focused 겹침)', () => {
  const variant = (name: string, workflowType: string, preset: Record<string, unknown> | null) => ({
    ...scene(name, [], 'inpaint'),
    workflowType,
    preset,
  });
  const inpaintPreset = (extra: Record<string, unknown> = {}) => ({
    image: 'img-a.png',
    mask: 'mask-a.png',
    focusEnabled: false,
    focusX: 0,
    focusY: 0,
    focusW: 0,
    focusH: 0,
    focusContext: 48,
    ...extra,
  });

  function sourceDeps(variants: ReturnType<typeof variant>[], port: Partial<AgentImageViewPort> = {}) {
    const { deps, session } = makeDeps({ gen: [] }, {}, port);
    (session as any).inpaints = new Map(variants.map((v) => [v.name, v]));
    Object.assign(deps as any, {
      workflowDef: (t: string) => ({ SDInpaint: { title: '인페인트' }, SDI2I: { title: '이미지 변형' }, SDMirror: { title: '이미지 미러' } } as any)[t],
    });
    return deps;
  }

  test('입력: type 생략 = inpaint, scene 은 오류, 씬 8개까지, 다른 갈래 칸은 거절, size 는 single 과 같은 선택지', () => {
    expect(parseImageView({ scenes: ['a'], mode: 'source' })).toEqual({ mode: 'source', type: 'inpaint', scenes: ['a'], size: 512 });
    expect(parseImageView({ scenes: ['a'], mode: 'source', type: 'inpaint', size: 768 })).toMatchObject({ size: 768 });
    expect(() => parseImageView({ scenes: ['a'], mode: 'source', type: 'scene' })).toThrow('변형 씬');
    expect(() => parseImageView({ scenes: Array.from({ length: IMAGE_SOURCE_MAX + 1 }, (_, i) => `s${i}`), mode: 'source' })).toThrow();
    for (const k of ['pick', 'names', 'count', 'all', 'per_sheet', 'offset', 'reference']) {
      const v = k === 'names' ? ['x'] : k === 'all' ? true : k === 'pick' ? 'recent' : k === 'reference' ? { scene: 'a', name: 'x' } : 12;
      expect(() => parseImageView({ scenes: ['a'], mode: 'source', [k]: v })).toThrow(k);
    }
    expect(() => parseImageView({ scenes: ['a'], mode: 'source', size: 600 })).toThrow();
  });

  test('대상 판정: 인페인트 = 원본+마스크+켜진 Focused, I2I = 원본만, 미러 = 원본+마스크, 원본 없음·사전 세팅 없음·없는 씬은 사유', () => {
    const deps = sourceDeps([
      variant('inp', 'SDInpaint', inpaintPreset({ focusEnabled: true, focusX: 64, focusY: 128, focusW: 512, focusH: 384, focusContext: 48 })),
      variant('i2i', 'SDI2I', { image: 'img-b.png', mask: 'stale.png' }),
      variant('mir', 'SDMirror', { image: 'canvas.png', mask: 'mirror-mask.png' }),
      variant('empty', 'SDInpaint', inpaintPreset({ image: '' })),
      variant('nopreset', 'SDInpaint', null),
    ]);
    const session = (deps as any).getSession();
    const inp: any = sourcePlanOf(deps, session, 'inp');
    expect(inp.ok).toBe(true);
    expect(inp.workflow).toBe('인페인트(SDInpaint)');
    expect(inp.request).toEqual({
      imagePath: 'img-a.png',
      maskPath: 'mask-a.png',
      focus: { rect: { x: 64, y: 128, w: 512, h: 384 }, redraw: { x: 112, y: 176, w: 416, h: 288 } },
    });
    expect(inp.focus).toEqual({ enabled: true, rect: { x: 64, y: 128, w: 512, h: 384 }, redraw: { x: 112, y: 176, w: 416, h: 288 }, context: 48 });
    const i2i: any = sourcePlanOf(deps, session, 'i2i');
    expect(i2i.request).toEqual({ imagePath: 'img-b.png' });
    expect(i2i.maskApplies).toBe(false);
    expect(i2i.focus).toBeUndefined();
    const mir: any = sourcePlanOf(deps, session, 'mir');
    expect(mir.request).toEqual({ imagePath: 'canvas.png', maskPath: 'mirror-mask.png' });
    expect(sourcePlanOf(deps, session, 'empty')).toEqual({ ok: false, reason: SOURCE_NO_IMAGE });
    expect(sourcePlanOf(deps, session, 'nopreset')).toEqual({ ok: false, reason: SOURCE_NO_PRESET });
    expect((sourcePlanOf(deps, session, 'gen') as any).reason).toContain('생성 씬');
    expect((sourcePlanOf(deps, session, '없음') as any).reason).toContain('scene_read');
  });

  test('Focused 가 꺼져 있으면 요약에만(사각형은 그리지 않음), 사각형이 없으면 rect: null', () => {
    const deps = sourceDeps([
      variant('off', 'SDInpaint', inpaintPreset({ focusX: 0, focusY: 0, focusW: 256, focusH: 256 })),
      variant('none', 'SDInpaint', inpaintPreset({ focusEnabled: true })),
    ]);
    const session = (deps as any).getSession();
    const off: any = sourcePlanOf(deps, session, 'off');
    expect(off.request.focus).toBeUndefined();
    expect(off.focus).toMatchObject({ enabled: false, rect: { x: 0, y: 0, w: 256, h: 256 }, context: 48 });
    const none: any = sourcePlanOf(deps, session, 'none');
    expect(none.focus).toEqual({ enabled: true, rect: null });
    expect(none.request.focus).toBeUndefined();
  });

  test('요약: 씬마다 작업 종류·원본 크기·마스크 경계와 비율·Focused, 크기가 다른 마스크, 못 읽은 것은 notIncluded', async () => {
    const requests: AgentSourceViewRequest[] = [];
    const deps = sourceDeps(
      [
        variant('inp', 'SDInpaint', inpaintPreset({ focusEnabled: true, focusX: 0, focusY: 0, focusW: 512, focusH: 512 })),
        variant('i2i', 'SDI2I', { image: 'img-b.png' }),
        variant('nomask', 'SDInpaint', inpaintPreset({ mask: '' })),
        variant('diff', 'SDInpaint', inpaintPreset({ mask: 'small.png' })),
        variant('broken', 'SDInpaint', inpaintPreset({ image: 'gone.png' })),
      ],
      {
        renderSource: async (_s, req) => {
          requests.push(req);
          if (req.imagePath === 'gone.png') return undefined;
          const base = { data: 'QUJD', width: 350, height: 512, source: { width: 832, height: 1216 } };
          if (req.maskPath === 'small.png') return { ...base, mask: { state: 'size_mismatch', width: 640, height: 640 } };
          if (req.maskPath) return { ...base, mask: { state: 'overlaid', box: { x: 10, y: 20, w: 100, h: 50 }, ratio: 0.005 } };
          return base;
        },
      },
    );
    const res: any = await call({ scenes: ['inp', 'i2i', 'nomask', 'diff', 'broken', '없음'], mode: 'source' }, deps);
    expect(res.isError).toBeFalsy();
    const s = res.structuredContent;
    expect(s).toMatchObject({ type: 'inpaint', mode: 'source', size: 512, legend: SOURCE_LEGEND });
    expect(s.items).toEqual([
      {
        n: 1,
        scene: 'inp',
        workflow: '인페인트(SDInpaint)',
        width: 832,
        height: 1216,
        mask: { present: true, box: { x: 10, y: 20, w: 100, h: 50 }, ratio: 0.005 },
        focus: { enabled: true, rect: { x: 0, y: 0, w: 512, h: 512 }, redraw: { x: 48, y: 48, w: 416, h: 416 }, context: 48 },
      },
      { n: 2, scene: 'i2i', workflow: '이미지 변형(SDI2I)', width: 832, height: 1216, mask: { applies: false } },
      expect.objectContaining({ n: 3, scene: 'nomask', mask: { present: false } }),
      expect.objectContaining({ n: 4, scene: 'diff', mask: expect.objectContaining({ present: true, overlaid: false, width: 640, height: 640 }) }),
    ]);
    expect(s.notIncluded).toEqual([
      { scene: 'broken', reason: SOURCE_UNREADABLE },
      { scene: '없음', reason: expect.stringContaining('scene_read') },
    ]);
    expect(res.content.filter((c: any) => c.type === 'image')).toHaveLength(4);
    expect(requests.map((r) => r.imagePath)).toEqual(['img-a.png', 'img-b.png', 'img-a.png', 'img-a.png', 'gone.png']);
  });

  test('그림 데이터 상한에 닿으면 멈추고 남은 씬은 notIncluded(요약에 그림 데이터 없음), 전부 실패면 오류', async () => {
    const big = 'B'.repeat(Math.floor(IMAGE_VIEW_DATA_MAX_CHARS / 2.5));
    const deps = sourceDeps(
      ['a', 'b', 'c', 'd'].map((n) => variant(n, 'SDI2I', { image: `${n}.png` })),
      { renderSource: async () => ({ data: big, width: 512, height: 512, source: { width: 1024, height: 1024 } }) },
    );
    const res: any = await call({ scenes: ['a', 'b', 'c', 'd'], mode: 'source' }, deps);
    const s = res.structuredContent;
    expect(s.stopped).toBe('size');
    expect(s.items.map((x: any) => x.scene)).toEqual(['a', 'b']);
    expect(s.notIncluded.map((x: any) => x.scene)).toEqual(['c', 'd']);
    expect(JSON.stringify(s)).not.toContain(big.slice(0, 100));
    const none: any = await call({ scenes: ['없음'], mode: 'source' }, deps);
    expect(none.isError).toBe(true);
    expect(none.content[0].text).toContain('없음');
  });

  test('시간 여유를 넘기면 다음 씬을 시작하지 않음', async () => {
    let t = 0;
    const deps = sourceDeps(['a', 'b'].map((n) => variant(n, 'SDI2I', { image: `${n}.png` })), {
      now: () => t,
      renderSource: async () => {
        t += IMAGE_VIEW_TIME_BUDGET_MS + 1;
        return { data: 'QUJD', width: 512, height: 512, source: { width: 1024, height: 1024 } };
      },
    });
    const res: any = await call({ scenes: ['a', 'b'], mode: 'source' }, deps);
    expect(res.structuredContent.stopped).toBe('time');
    expect(res.structuredContent.notIncluded).toEqual([{ scene: 'b', reason: expect.stringContaining('시간') }]);
  });

  test('마스크 범위: 칠한 곳(RGB 하나라도 0 아님)의 경계 상자와 비율, 없으면 null·0', () => {
    const w = 4;
    const h = 3;
    const px = new Uint8ClampedArray(w * h * 4);
    const paint = (x: number, y: number, rgb = [255, 255, 255]) => {
      const i = (y * w + x) * 4;
      px[i] = rgb[0];
      px[i + 1] = rgb[1];
      px[i + 2] = rgb[2];
      px[i + 3] = 255;
    };
    expect(maskCoverage(px, w, h)).toEqual({ box: null, ratio: 0 });
    paint(1, 0);
    paint(2, 2, [0, 0, 1]);
    expect(maskCoverage(px, w, h)).toEqual({ box: { x: 1, y: 0, w: 2, h: 3 }, ratio: 0.167 });
  });
});
