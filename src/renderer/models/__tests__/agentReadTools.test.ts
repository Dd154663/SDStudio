// AI 에이전트 A0 — 읽기 도구 넷(정상·쪽 나누기·크기 상한·없는 씬·열린 프로젝트 없음·입력 검증)과 읽기 전용 보장.
// A2 파트 2: 도구 일곱(새 셋의 상세 검사는 agentPromptTools.test.ts·개정 번호는 agentRevision.test.ts).
import {
  AgentReadDeps,
  AgentSceneView,
  AgentSessionView,
  listAgentTools,
  runAgentTool,
  sanitizeForAgent,
  utf8ByteLength,
} from '../agent/agentReadTools';
import { AGENT_RESULT_MAX_BYTES, AGENT_TOOL_DEFS } from '../agent/agentToolDefs';
import { handleAgentToolCall } from '../agent/agentBridge';

function makeScene(name: string, extra: Partial<AgentSceneView> = {}): AgentSceneView {
  return {
    type: 'scene',
    name,
    resolution: 'portrait',
    mains: [],
    slots: [[{ id: 'p', prompt: '1girl' }]],
    meta: new Map(),
    sceneUC: '',
    sceneCharacterPrompts: [],
    ...extra,
  };
}

/** 상태를 바꾸는 함수가 하나라도 불리면 실패하는 함정 객체로 감싼다. */
function trapped<T extends object>(obj: T, calls: string[]): T {
  return new Proxy(obj, {
    set(_t, key) {
      calls.push(`set:${String(key)}`);
      return false;
    },
    deleteProperty(_t, key) {
      calls.push(`delete:${String(key)}`);
      return false;
    },
  });
}

function makeDeps(session: AgentSessionView | undefined, over: Partial<AgentReadDeps> = {}) {
  const searchTags = jest.fn(async () => [] as any[]);
  const deps: AgentReadDeps = {
    getSession: () => session,
    getOutputs: (_s, sc) => (sc as any).__outputs ?? [],
    queue: () => ({ running: true, done: 3, total: 10, projectRemains: { 프로젝트: 4 }, runningProject: '프로젝트' }),
    modelVersion: async () => '5-full',
    modelLabel: (v) => (v === '5-full' ? 'V5 Full' : undefined),
    isV5Model: (v) => v === '5-full',
    workflowTitle: (t) => (t === 'SDInpaint' ? '인페인트' : undefined),
    searchTags,
    lookupTag: async () => undefined,
    workflowDef: () => undefined,
    commonSetup: () => ({ type: 'SDImageGen', preset: undefined, shared: undefined }),
    combinationCount: (sc) =>
      (sc.slots ?? []).reduce((n, slot) => n * slot.filter((p) => p.enabled !== false).length, 1),
    enumerateCombinations: () => [],
    findMissingPieces: () => [],
    globalPieceLibrary: () => new Map(),
    createPrompts: async () => [],
    createCharacterPrompts: async () => [],
    lowerPromptNode: () => '',
    expandPieces: (t) => t,
    buildImageGenJob: () => undefined,
    ...over,
  };
  return { deps, searchTags };
}

function sessionOf(scenes: AgentSceneView[], inpaints: AgentSceneView[] = []): AgentSessionView {
  return {
    name: '프로젝트',
    scenes: new Map(scenes.map((s) => [s.name, s])),
    inpaints: new Map(inpaints.map((s) => [s.name, s])),
  };
}

const data = (r: any) => r.structuredContent as any;

describe('정의', () => {
  test('일곱(A0 의 넷 + A2 파트 2 의 셋), 평평한 스키마(additionalProperties false·$ref/oneOf/nullable 없음), 읽기 전용 표시', () => {
    const { tools } = listAgentTools();
    // 접속점 목록 = 읽기 일곱 뒤에 쓰기 셋(A3 파트 3 — 쓰기 셋의 정의·표시는 agentGate·agentWriteTools 테스트)
    expect(tools.map((t) => t.name)).toEqual([
      'project_overview',
      'scene_list',
      'scene_detail',
      'tag_search',
      'preset_detail',
      'piece_list',
      'prompt_preview',
      'scene_edit',
      'preset_edit',
      'batch_insert',
      'combo_edit',
      'scene_arrange',
      'scene_rename',
      'preset_arrange',
      'piece_edit',
      // A4 파트 6 — 읽기 도구지만 맨 뒤
      'prompt_search',
      // A4 파트 7 — 모두 바꾸기(쓰기)도 맨 뒤
      'prompt_replace',
      'scene_delete',
      'trash_list',
      'trash_restore',
      // 묶음 3 — 작업 공간 읽기(맨 뒤)
      'project_list',
      // 묶음 3 — 이 창의 프로젝트 바꾸기(맨 뒤)
      'project_open',
      'project_create',
      'project_duplicate',
      // 묶음 3 — 프로젝트 폴더 정리(맨 뒤)
      'project_folder',
      // 묶음 3 파트 3-6 — 긴 작업 상태·중단(맨 뒤)
      'job_status',
      'job_cancel',
      // 묶음 3 파트 3-7 — 여러 개 만들기(맨 뒤)
      'project_batch_create',
    ]);
    for (const t of AGENT_TOOL_DEFS) {
      expect(t.inputSchema.type).toBe('object');
      expect(t.inputSchema.additionalProperties).toBe(false);
      const text = JSON.stringify(t.inputSchema);
      expect(text).not.toMatch(/\$ref|oneOf|anyOf|allOf|nullable/);
      expect(t.annotations.readOnlyHint).toBe(true);
      expect(t.annotations.destructiveHint).toBe(false);
      expect(t.name).toMatch(/^[a-z_]+$/);
      expect(t.title).toMatch(/[가-힣]/);
    }
  });
});

describe('project_overview', () => {
  test('열린 프로젝트 요약', async () => {
    const a = makeScene('a', { mains: ['1.png'] });
    (a as any).__outputs = ['1.png', '2.png'];
    const inp = makeScene('i', { type: 'inpaint', workflowType: 'SDInpaint', mains: ['x', 'y'] });
    (inp as any).__outputs = ['x'];
    const { deps } = makeDeps(sessionOf([a, makeScene('b')], [inp]));
    const r = await runAgentTool('project_overview', {}, deps);
    expect(r.isError).toBeFalsy();
    expect(data(r)).toEqual({
      project: '프로젝트',
      scenes: { count: 2, images: 2, favorites: 1 },
      inpaints: { count: 1, images: 1, favorites: 2 },
      queue: { running: true, remainingTotal: 7, remainingThisProject: 4, runningProject: '프로젝트' },
      model: { id: '5-full', label: 'V5 Full' },
    });
    expect(JSON.parse(r.content[0].text)).toEqual(data(r));
  });

  test('열린 프로젝트 없음 → 사유를 담은 오류', async () => {
    const { deps } = makeDeps(undefined);
    const r = await runAgentTool('project_overview', {}, deps);
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toMatch(/열린 프로젝트가 없습니다/);
  });

  test('모르는 입력 → 입력 검증 오류', async () => {
    const { deps } = makeDeps(sessionOf([]));
    const r = await runAgentTool('project_overview', { foo: 1 }, deps);
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toMatch(/알 수 없는 입력/);
  });
});

describe('scene_list', () => {
  const many = Array.from({ length: 45 }, (_, i) => makeScene(`씬${String(i).padStart(2, '0')}`));

  test('기본 쪽(30)·nextOffset·마지막 쪽 null', async () => {
    const { deps } = makeDeps(sessionOf(many));
    const first = data(await runAgentTool('scene_list', {}, deps));
    expect(first.total).toBe(45);
    expect(first.items).toHaveLength(30);
    expect(first.nextOffset).toBe(30);
    expect(first.items[0]).toEqual({
      name: '씬00',
      type: 'scene',
      resolution: { preset: 'portrait', width: 832, height: 1216 },
      images: 0,
      favorites: 0,
      slotCount: 1,
      revision: expect.stringMatching(/^r1\.[0-9a-z]+\.[0-9a-z]+$/),
    });
    const last = data(await runAgentTool('scene_list', { offset: 30, limit: 30 }, deps));
    expect(last.items).toHaveLength(15);
    expect(last.nextOffset).toBeNull();
  });

  test('이름 검색·변형 씬 워크플로', async () => {
    const inp = makeScene('변형A', { type: 'inpaint', workflowType: 'SDInpaint', resolution: 'custom', resolutionWidth: 640, resolutionHeight: 480 });
    const { deps } = makeDeps(sessionOf(many, [inp]));
    const q = data(await runAgentTool('scene_list', { query: '씬4' }, deps));
    expect(q.total).toBe(5);
    const v = data(await runAgentTool('scene_list', { type: 'inpaint' }, deps));
    expect(v.items[0]).toMatchObject({
      type: 'inpaint',
      workflowType: 'SDInpaint',
      workflowTitle: '인페인트',
      resolution: { preset: 'custom', width: 640, height: 480 },
    });
  });

  test('크기 상한을 넘으면 자르지 않고 limit 을 줄이라는 오류', async () => {
    const long = Array.from({ length: 100 }, (_, i) => makeScene(`${'긴이름'.repeat(60)}${i}`));
    const { deps } = makeDeps(sessionOf(long));
    const r = await runAgentTool('scene_list', { limit: 100 }, deps);
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toMatch(/limit 을 \d+ 이하로 줄여/);
    expect(r.structuredContent).toBeUndefined();
    const m = /limit 을 (\d+) 이하로/.exec(r.content[0].text)!;
    const retry = await runAgentTool('scene_list', { limit: Number(m[1]) }, deps);
    expect(retry.isError).toBeFalsy();
    expect(utf8ByteLength(retry.content[0].text)).toBeLessThanOrEqual(AGENT_RESULT_MAX_BYTES);
  });

  test('입력 검증 — type·limit·offset·query', async () => {
    const { deps } = makeDeps(sessionOf(many));
    for (const bad of [
      { type: 'x' },
      { limit: 0 },
      { limit: 101 },
      { limit: 1.5 },
      { offset: -1 },
      { offset: '1' },
      { query: 3 },
      { extra: true },
    ]) {
      const r = await runAgentTool('scene_list', bad, deps);
      expect(r.isError).toBe(true);
    }
    expect((await runAgentTool('scene_list', [] as any, deps)).isError).toBe(true);
  });
});

describe('scene_detail', () => {
  test('생성 씬 — 편집 값은 싣고 이미지 목록·큰 값은 빼고 개수만', async () => {
    const sc = makeScene('a', {
      mains: ['fav.png'],
      slots: [[{ id: 'p1', name: '조각', prompt: '1girl', characterPrompts: ['boy'], enabled: false }]],
      sceneUC: 'lowres',
      sceneCharacterPrompts: [{ id: 'c', prompt: 'girl', uc: '', position: { x: 0.5, y: 0.5 }, enabled: true }],
      sceneSeed: 42,
      meta: new Map([['k', 'v']]),
    });
    (sc as any).imageMap = ['secret1.png', 'secret2.png'];
    (sc as any).game = [{ rank: 1, path: 'secret1.png' }];
    (sc as any).__outputs = ['secret1.png', 'secret2.png'];
    const { deps } = makeDeps(sessionOf([sc]));
    const r = await runAgentTool('scene_detail', { name: 'a' }, deps);
    const d = data(r);
    expect(d).toMatchObject({
      name: 'a',
      type: 'scene',
      counts: { images: 2, favorites: 1 },
      sceneUC: 'lowres',
      sceneSeed: 42,
      meta: { k: 'v' },
      slots: [[{ id: 'p1', name: '조각', prompt: '1girl', characterPrompts: ['boy'], enabled: false }]],
    });
    expect(d.sceneCharacterPrompts[0].prompt).toBe('girl');
    const text = r.content[0].text;
    expect(text).not.toMatch(/secret|fav\.png/);
    expect(d).not.toHaveProperty('imageMap');
    expect(d).not.toHaveProperty('mains');
    expect(d).not.toHaveProperty('game');
  });

  test('변형 씬 — 사전 세팅 값은 싣고 이미지·마스크·참조 이미지·base64 는 빼서 표시만', async () => {
    const base64 = 'iVBORw0KGgo' + 'A'.repeat(5000);
    const preset = {
      toJSON: () => ({
        type: 'SDInpaint',
        image: 'vibes/abc.png',
        mask: base64,
        prompt: '1girl, sitting',
        uc: 'bad hands',
        strength: 0.7,
        vibes: [{ path: 'vibes/v1.png', strength: 0.6 }],
        characterReferences: [{ path: 'r.png' }],
        inline: 'data:image/png;base64,AAAA',
      }),
    };
    const sc = makeScene('v', {
      type: 'inpaint',
      workflowType: 'SDInpaint',
      preset,
      sourceImage: 'outs/src.png',
      sceneRef: '원본',
      mains: [],
    });
    const { deps } = makeDeps(sessionOf([], [sc]));
    const r = await runAgentTool('scene_detail', { type: 'inpaint', name: 'v' }, deps);
    const d = data(r);
    expect(d.workflowTitle).toBe('인페인트');
    expect(d.hasSourceImage).toBe(true);
    expect(d.sceneRef).toBe('원본');
    expect(d.preset).toMatchObject({
      prompt: '1girl, sitting',
      uc: 'bad hands',
      strength: 0.7,
      image: { omitted: 'image', present: true },
      mask: { omitted: 'image', present: true },
      vibes: { omitted: 'references', count: 1 },
      characterReferences: { omitted: 'references', count: 1 },
      inline: { omitted: 'large' },
    });
    const text = r.content[0].text;
    expect(text).not.toMatch(/vibes\/abc|iVBOR|outs\/src|v1\.png|data:image/);
    expect(d).not.toHaveProperty('sourceImage');
  });

  test('없는 씬·이름 없음·열린 프로젝트 없음', async () => {
    const { deps } = makeDeps(sessionOf([makeScene('a')]));
    const missing = await runAgentTool('scene_detail', { name: 'zzz' }, deps);
    expect(missing.isError).toBe(true);
    expect(missing.content[0].text).toMatch(/zzz/);
    expect((await runAgentTool('scene_detail', {}, deps)).isError).toBe(true);
    expect((await runAgentTool('scene_detail', { name: 'a', type: 'inpaint' }, deps)).isError).toBe(true);
    const none = makeDeps(undefined).deps;
    expect((await runAgentTool('scene_detail', { name: 'a' }, none)).content[0].text).toMatch(/열린 프로젝트가 없습니다/);
  });

  test('A4 파트 7 — names: 준 순서대로 여러 씬, 없는 이름은 notFound, 항목은 name 하나로 읽은 것과 같은 모양', async () => {
    const { deps } = makeDeps(sessionOf([makeScene('a', { sceneUC: 'x' }), makeScene('b'), makeScene('c')]));
    const single = await runAgentTool('scene_detail', { name: 'b' }, deps);
    // name 하나의 결과는 종전 모양 그대로(배치 칸이 섞이지 않음)
    expect(Object.keys(data(single))).not.toContain('items');
    const r = await runAgentTool('scene_detail', { names: ['b', 'zzz', 'a', 'b'] }, deps);
    expect(r.isError).toBeFalsy();
    const d = data(r);
    expect(Object.keys(d)).toEqual(['project', 'type', 'items', 'notFound', 'notIncluded']);
    expect(d.type).toBe('scene');
    expect(d.items.map((x: any) => x.name)).toEqual(['b', 'a']);
    expect(d.items[0]).toEqual(data(single));
    expect(d.items[1]).toEqual(data(await runAgentTool('scene_detail', { name: 'a' }, deps)));
    expect(d.notFound).toEqual(['zzz']);
    expect(d.notIncluded).toEqual([]);
    // 변형 씬 종류로 찾으면 생성 씬 이름은 없는 이름
    expect(data(await runAgentTool('scene_detail', { type: 'inpaint', names: ['a'] }, deps))).toMatchObject({ items: [], notFound: ['a'] });
    // 입력 오류
    for (const bad of [{ name: 'a', names: ['b'] }, { names: [] }, { names: 'a' }, { names: [1] }, { names: [''] }, { names: Array.from({ length: 41 }, (_, i) => `s${i}`) }]) {
      expect((await runAgentTool('scene_detail', bad, deps)).isError).toBe(true);
    }
  });

  test('A4 파트 7 — names 크기 상한: 준 순서대로 싣다가 넘으면 멈추고 나머지를 notIncluded(조용히 자르지 않음), 첫 씬이 혼자 넘으면 name 과 같은 오류', async () => {
    const bigSlots = (n: number) => [Array.from({ length: n }, (_, i) => ({ id: `p${i}`, prompt: 'x'.repeat(15000), characterPrompts: [], enabled: true }))];
    const { deps } = makeDeps(
      sessionOf([
        makeScene('a', { slots: bigSlots(4) }),
        makeScene('b', { slots: bigSlots(4) }),
        makeScene('c', { slots: bigSlots(4) }),
        makeScene('d'),
        makeScene('huge', { slots: bigSlots(12) }),
      ]),
    );
    const r = await runAgentTool('scene_detail', { names: ['a', 'b', 'c', 'd'] }, deps);
    expect(r.isError).toBeFalsy();
    const d = data(r);
    expect(d.items.map((x: any) => x.name)).toEqual(['a', 'b']);
    expect(d.notIncluded).toEqual(['c', 'd']);
    expect(d.note).toContain('notIncluded');
    expect(r.content[0].text.length).toBeLessThanOrEqual(AGENT_RESULT_MAX_BYTES * 4);
    // 다시 부르면 나머지
    expect(data(await runAgentTool('scene_detail', { names: d.notIncluded }, deps)).items.map((x: any) => x.name)).toEqual(['c', 'd']);
    // 첫 씬이 혼자 상한을 넘으면 단일 씬과 같은 오류
    const one = await runAgentTool('scene_detail', { name: 'huge' }, deps);
    const many = await runAgentTool('scene_detail', { names: ['huge', 'a'] }, deps);
    expect(one.isError).toBe(true);
    expect(many).toEqual(one);
    // 뒤에 있는 큰 씬은 notIncluded 로(다시 부르면 그때 오류)
    expect(data(await runAgentTool('scene_detail', { names: ['d', 'huge'] }, deps))).toMatchObject({ notIncluded: ['huge'] });
  });

  test('MobX 의 관찰 Map·Set·객체도 내부 관리 칸 없이 값만 나온다(2026-11-27 실기 — meta 에 observers_·hasMap_ 이 섞여 나옴)', async () => {
    const { observable } = jest.requireActual('mobx') as typeof import('mobx');
    const meta = observable.map<string, unknown>({ AugmentGen: { emotion: 'neutral', level: 2 } });
    const out = sanitizeForAgent(meta, 'meta') as any;
    expect(out).toEqual({ AugmentGen: { emotion: 'neutral', level: 2 } });
    const text = JSON.stringify(out);
    for (const leaked of ['observers_', 'hasMap_', 'lastAccessedBy_', 'data_', 'keysAtom_', 'enhancer_']) {
      expect(text).not.toContain(leaked);
    }
    // 객체 안에 든 관찰 Map·Set, 그리고 진짜 Map·Set 도 같은 모양으로
    const nested = sanitizeForAgent({
      a: observable.map({ k: 1 }),
      b: observable.set(['x', 'y']),
      c: new Map([['m', observable({ deep: true })]]),
      d: new Set([1, 2]),
    }) as any;
    expect(nested).toEqual({ a: { k: 1 }, b: ['x', 'y'], c: { m: { deep: true } }, d: [1, 2] });
    // 씬 상세를 거쳐서도 같다
    const { deps } = makeDeps(sessionOf([makeScene('S', { meta: meta as any })]));
    const r = await runAgentTool('scene_detail', { name: 'S' }, deps);
    expect(data(r).meta).toEqual({ AugmentGen: { emotion: 'neutral', level: 2 } });
    expect(JSON.stringify(r)).not.toContain('observers_');
  });

  test('sanitizeForAgent 는 원본을 바꾸지 않는다', () => {
    const src = { image: 'x.png', nested: { vibes: [1, 2] }, s: 'ok' };
    const copy = JSON.parse(JSON.stringify(src));
    sanitizeForAgent(src);
    expect(src).toEqual(copy);
  });
});

describe('tag_search', () => {
  const tags = [
    { word: 'hatsune miku', normalized: '', redirect: 'null', freq: 113003, priority: 0, category: 4 },
    { word: 'miku', normalized: '', redirect: 'hatsune miku\r', freq: 100, priority: 0, category: 4 },
    { word: 'mikumo', normalized: '', redirect: 'null', freq: 5, priority: 0, category: 1 },
  ];

  test('이름·분류·게시물 수·별칭의 대표 태그, 자동완성과 같은 검색어 다듬기', async () => {
    const { deps, searchTags } = makeDeps(sessionOf([]), {
      lookupTag: async (w) => (w === 'hatsune miku' ? (tags[0] as any) : undefined),
    });
    searchTags.mockResolvedValue(tags);
    const r = await runAgentTool('tag_search', { query: '1.2::miku' }, deps);
    expect(searchTags).toHaveBeenCalledWith('miku', undefined);
    const d = data(r);
    expect(d.dictionary).toBe('v5');
    expect(d.results[0]).toEqual({ name: 'hatsune miku', category: 'character', posts: 113003 });
    expect(d.results[1]).toEqual({ name: 'miku', category: 'character', posts: 100, aliasOf: 'hatsune miku', aliasPosts: 113003 });
  });

  test('category·artist: 접두·limit', async () => {
    const { deps, searchTags } = makeDeps(sessionOf([]));
    searchTags.mockResolvedValue(tags);
    const artist = data(await runAgentTool('tag_search', { query: 'artist:miku' }, deps));
    expect(searchTags).toHaveBeenLastCalledWith('miku', 1);
    expect(artist.results.map((x: any) => x.name)).toEqual(['mikumo']);
    const chars = data(await runAgentTool('tag_search', { query: 'miku', category: 'character', limit: 1 }, deps));
    expect(searchTags).toHaveBeenLastCalledWith('miku', 4);
    expect(chars.results).toHaveLength(1);
  });

  test('열린 프로젝트가 없어도 찾는다, 입력 검증', async () => {
    const { deps, searchTags } = makeDeps(undefined, { isV5Model: () => false });
    searchTags.mockResolvedValue([]);
    const r = await runAgentTool('tag_search', { query: 'smile' }, deps);
    expect(r.isError).toBeFalsy();
    expect(data(r).dictionary).toBe('v4.5-and-earlier');
    for (const bad of [{}, { query: '' }, { query: 'x'.repeat(81) }, { query: 'a', category: 'person' }, { query: 'a', limit: 31 }]) {
      expect((await runAgentTool('tag_search', bad, deps)).isError).toBe(true);
    }
  });
});

describe('다리 요청 처리', () => {
  test('tools/list·tools/call·모르는 도구(-32602)', async () => {
    const { deps } = makeDeps(sessionOf([makeScene('a')]));
    const list = await handleAgentToolCall({ id: '1', method: 'tools/list' }, deps);
    expect(list.ok && (list.result as any).tools).toHaveLength(28);
    const call = await handleAgentToolCall({ id: '2', method: 'tools/call', params: { name: 'scene_list', arguments: {} } }, deps);
    expect(call.ok && (call.result as any).structuredContent.total).toBe(1);
    const unknown = await handleAgentToolCall({ id: '3', method: 'tools/call', params: { name: 'delete_all' } }, deps);
    expect(unknown).toEqual({ id: '3', ok: false, error: { code: -32602, message: 'Unknown tool: delete_all' } });
  });
});

describe('읽기 전용', () => {
  test('도구 넷이 세션·씬·목록 객체를 바꾸지 않는다(함정 객체)', async () => {
    const calls: string[] = [];
    const sc = makeScene('a', { mains: ['m'], meta: new Map([['x', 1]]) });
    const inp = makeScene('v', { type: 'inpaint', workflowType: 'SDInpaint', preset: { toJSON: () => ({ prompt: 'p' }) } });
    const scenes = new Map([['a', trapped(sc, calls)]]);
    const inpaints = new Map([['v', trapped(inp, calls)]]);
    const session = trapped({ name: '프로젝트', scenes, inpaints } as AgentSessionView, calls);
    const scenesSet = jest.spyOn(scenes, 'set');
    const scenesDelete = jest.spyOn(scenes, 'delete');
    const scenesClear = jest.spyOn(scenes, 'clear');
    const { deps } = makeDeps(session);
    await runAgentTool('project_overview', {}, deps);
    await runAgentTool('scene_list', {}, deps);
    await runAgentTool('scene_list', { type: 'inpaint' }, deps);
    await runAgentTool('scene_detail', { name: 'a' }, deps);
    await runAgentTool('scene_detail', { type: 'inpaint', name: 'v' }, deps);
    await runAgentTool('tag_search', { query: 'a' }, deps);
    await runAgentTool('preset_detail', {}, deps);
    await runAgentTool('piece_list', {}, deps);
    await runAgentTool('prompt_preview', { name: 'a' }, deps);
    await runAgentTool('prompt_preview', { type: 'inpaint', name: 'v' }, deps);
    // A4 파트 6 — prompt_search(읽기 도구지만 등록 순서는 맨 뒤라 AgentToolName 밖)
    const found = await runAgentTool('prompt_search' as any, { query: '1girl' }, deps);
    expect(found.isError).toBeFalsy();
    expect((found.structuredContent as any).total).toBe(1);
    await runAgentTool('prompt_search' as any, { query: '1girl', match: 'tag' }, deps);
    await runAgentTool('prompt_search' as any, { query: 'p', type: 'inpaint' }, deps);
    expect(calls).toEqual([]);
    expect(scenesSet).not.toHaveBeenCalled();
    expect(scenesDelete).not.toHaveBeenCalled();
    expect(scenesClear).not.toHaveBeenCalled();
    expect(sc.mains).toEqual(['m']);
  });
  // 폴더 소스 검사(파일 목록·금지 목록·예외 표·허용 import)는 agentGuard.test.ts 로 옮겼다(A4 파트 1).
});
