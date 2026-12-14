// AI 에이전트 A0 — 읽기 도구 넷(정상·쪽 나누기·크기 상한·없는 씬·열린 프로젝트 없음·입력 검증)과 읽기 전용 보장.
// A2 파트 2: 새 셋의 상세 검사는 agentPromptTools.test.ts·개정 번호는 agentRevision.test.ts.
// 2026-12-04 통폐합 1군: 씬 상세·프롬프트 미리보기·씬 휴지통 목록은 scene_read 의 인자(names·preview·trash) — 조합 규칙은 아래 「scene_read — 부르는 법 조합」.
import {
  AgentReadDeps,
  AgentSceneView,
  AgentSessionView,
  listAgentTools,
  runAgentTool,
  sanitizeForAgent,
  utf8ByteLength,
  AGENT_TOOL_ORDER,
} from '../agent/agentReadTools';
import { AGENT_RESULT_MAX_BYTES, AGENT_TOOL_DEFS, PIECE_WHEN_TO_CREATE } from '../agent/agentToolDefs';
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
  test('읽기 다섯(2026-12-04 통폐합 1군 — 씬 상세·미리보기는 scene_read의 인자), 평평한 스키마(additionalProperties false·$ref/oneOf/nullable 없음), 읽기 전용 표시', () => {
    const { tools } = listAgentTools();
    // 목록 순서는 AGENT_TOOL_ORDER(고정은 agentGate.test.ts 한 곳)
    expect(tools.map((t) => t.name)).toEqual([...AGENT_TOOL_ORDER]);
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
    expect(data(r)).toMatchObject({
      project: '프로젝트',
      // 빈 곳 메우기 1차 — 북마크 읽기가 없으면(또는 북마크가 없으면) null
      sceneBookmark: null,
      scenes: { count: 2, images: 2, favorites: 1 },
      inpaints: { count: 1, images: 1, favorites: 2 },
      // 묶음 4 — 에이전트 몫(예약 창이 없으면 0)
      queue: { running: true, remainingTotal: 7, remainingThisProject: 4, runningProject: '프로젝트', agentRemaining: 0, pendingApproval: null, agentRun: null },
      model: { id: '5-full', label: 'V5 Full' },
      // 묶음 4 파트 5 — 새 씬 해상도(세션에 값이 없으면 화면 기본값 portrait)
      newSceneResolution: { preset: 'portrait', width: 832, height: 1216 },
      // 묶음 4 — 마지막 계정 값(예약 창이 없으면 null)
      account: null,
      // 목록 셋 — 비어 있으면 빈 목록(고른 작업 종류가 없으면 workflow null)
      presets: { workflow: null, selected: null, names: [], readWith: 'preset_read' },
      characterPresets: { names: [], applied: [], readWith: 'preset_read(characterPresets: true)' },
      pieceGroups: {
        reference: '<그룹.조각>',
        project: { groups: [] },
        global: { groups: [] },
        priority: '같은 <그룹.조각> 이 양쪽에 있으면 프로젝트 것이 쓰입니다.',
        whenToCreate: PIECE_WHEN_TO_CREATE,
        readWith: 'piece_list',
      },
    });
    expect(JSON.parse(r.content[0].text!)).toEqual(data(r));
  });

  test('사전 세팅·캐릭터 프리셋·조각 그룹 목록(있음·적용 중·상한 넘음)', async () => {
    const lib = (n: number) => ({ pieces: Array.from({ length: n }, (_, i) => ({ name: `p${i}`, prompt: 'x' })) });
    const session: AgentSessionView = {
      ...sessionOf([makeScene('a')]),
      selectedWorkflow: { workflowType: 'SDImageGen', presetName: '둘' },
      presets: new Map([['SDImageGen', [{ name: '하나' }, { name: '둘' }]]]),
      presetShareds: new Map([['SDImageGen', { characterPrompts: [{ prompt: 'g', fromPreset: '앨리스' }, { prompt: 'h', fromPreset: '지운것' }] }]]),
      characterPresets: new Map(
        Array.from({ length: 33 }, (_, i) => {
          const name = i === 0 ? '밥' : i === 1 ? '앨리스' : `c${i}`;
          return [name, { name, characterPrompt: '', characterUC: '', backgroundPrompt: '' }] as [string, any];
        }),
      ),
      library: new Map([['인물', lib(2)]]),
    };
    const global = new Map(Array.from({ length: 31 }, (_, i) => [`g${i}`, lib(i === 0 ? 0 : 1)] as [string, any]));
    const { deps } = makeDeps(session, {
      workflowDef: (t) => (t === 'SDImageGen' ? ({ title: '이미지 생성', presetVars: [], sharedVars: [] } as any) : undefined),
      globalPieceLibrary: () => global,
    });
    const d = data(await runAgentTool('project_overview', {}, deps));
    expect(d.presets).toEqual({ workflow: 'SDImageGen', workflowTitle: '이미지 생성', selected: '둘', names: ['하나', '둘'], readWith: 'preset_read' });
    expect(d.characterPresets.names).toHaveLength(30);
    expect(d.characterPresets.names.slice(0, 2)).toEqual(['밥', '앨리스']);
    expect(d.characterPresets.more).toBe(3);
    // 목록에 없는 프리셋 이름의 태그(지운것)는 적용 중으로 보이지 않는다
    expect(d.characterPresets.applied).toEqual(['앨리스']);
    expect(d.pieceGroups.project).toEqual({ groups: [{ name: '인물', pieces: 2 }] });
    expect(d.pieceGroups.global.groups).toHaveLength(30);
    expect(d.pieceGroups.global.groups[0]).toEqual({ name: 'g0', pieces: 0 });
    expect(d.pieceGroups.global.more).toBe(1);
    // 전역 조각을 못 읽으면 그 칸만 null
    const { deps: broken } = makeDeps(session, {
      globalPieceLibrary: () => {
        throw new Error('x');
      },
    });
    const b = await runAgentTool('project_overview', {}, broken);
    expect(b.isError).toBeFalsy();
    expect(data(b).pieceGroups.global).toBeNull();
    expect(data(b).pieceGroups.project).toEqual({ groups: [{ name: '인물', pieces: 2 }] });
  });

  test('빈 곳 메우기 1차 — 씬 북마크(있으면 이름·종류, 읽기가 던지면 null)', async () => {
    const session = sessionOf([makeScene('a')]);
    const { deps } = makeDeps(session, { sceneBookmark: () => ({ name: 'a', type: 'scene' }) });
    expect(data(await runAgentTool('project_overview', {}, deps)).sceneBookmark).toEqual({ name: 'a', type: 'scene' });
    const { deps: broken } = makeDeps(session, {
      sceneBookmark: () => {
        throw new Error('x');
      },
    });
    const r = await runAgentTool('project_overview', {}, broken);
    expect(r.isError).toBeFalsy();
    expect(data(r).sceneBookmark).toBeNull();
  });

  test('빈 곳 메우기 1차 — scene_read 요약의 seedGroup(그룹에 든 씬만, 목록당 한 번 읽음)', async () => {
    const read = jest.fn(() => [{ id: 'g1', label: 'A', names: ['b'], hasSeed: true }]);
    const { deps } = makeDeps(sessionOf([makeScene('a'), makeScene('b')]), { sceneSeedGroups: read });
    const r = await runAgentTool('scene_read', {}, deps);
    expect(r.isError).toBeFalsy();
    const items = data(r).items;
    expect(items.find((i: any) => i.name === 'a').seedGroup).toBeUndefined();
    expect(items.find((i: any) => i.name === 'b').seedGroup).toBe('A');
    expect(read).toHaveBeenCalledTimes(1);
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

describe('scene_read', () => {
  const many = Array.from({ length: 45 }, (_, i) => makeScene(`씬${String(i).padStart(2, '0')}`));

  test('기본 쪽(30)·nextOffset·마지막 쪽 null', async () => {
    const { deps } = makeDeps(sessionOf(many));
    const first = data(await runAgentTool('scene_read', {}, deps));
    expect(first.total).toBe(45);
    expect(first.items).toHaveLength(30);
    expect(first.nextOffset).toBe(30);
    expect(first.items[0]).toMatchObject({ name: '씬00', images: 0, favorites: 0, slotCount: 1 });
    expect(first.items[0].revision).toMatch(/^r1\.[0-9a-z]+\.[0-9a-z]+$/);
    const last = data(await runAgentTool('scene_read', { offset: 30, limit: 30 }, deps));
    expect(last.items).toHaveLength(15);
    expect(last.nextOffset).toBeNull();
  });

  test('이름 검색·변형 씬 워크플로', async () => {
    const inp = makeScene('변형A', { type: 'inpaint', workflowType: 'SDInpaint', resolution: 'custom', resolutionWidth: 640, resolutionHeight: 480 });
    const { deps } = makeDeps(sessionOf(many, [inp]));
    const q = data(await runAgentTool('scene_read', { query: '씬4' }, deps));
    expect(q.total).toBe(5);
    const v = data(await runAgentTool('scene_read', { type: 'inpaint' }, deps));
    expect(v.items[0]).toMatchObject({
      workflowType: 'SDInpaint',
      workflowTitle: '인페인트',
      resolution: { preset: 'custom', width: 640, height: 480 },
    });
  });

  test('크기 상한을 넘으면 자르지 않고 limit을 줄이라는 오류', async () => {
    const long = Array.from({ length: 100 }, (_, i) => makeScene(`${'긴이름'.repeat(60)}${i}`));
    const { deps } = makeDeps(sessionOf(long));
    const r = await runAgentTool('scene_read', { limit: 100 }, deps);
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toMatch(/limit을 \d+ 이하로 줄여/);
    expect(r.structuredContent).toBeUndefined();
    const m = /limit을 (\d+) 이하로/.exec(r.content[0].text!)!;
    const retry = await runAgentTool('scene_read', { limit: Number(m[1]) }, deps);
    expect(retry.isError).toBeFalsy();
    expect(utf8ByteLength(retry.content[0].text!)).toBeLessThanOrEqual(AGENT_RESULT_MAX_BYTES);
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
      const r = await runAgentTool('scene_read', bad, deps);
      expect(r.isError).toBe(true);
    }
    expect((await runAgentTool('scene_read', [] as any, deps)).isError).toBe(true);
  });
});

// 2026-12-04 통폐합 1군 — 옛 scene_detail(씬 상세)은 scene_read 의 names 로 부른다(씬 하나여도 items 모양)
describe('scene_read — names(씬 상세)', () => {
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
    const r = await runAgentTool('scene_read', { names: ['a'] }, deps);
    const d = data(r).items[0];
    expect(d).toMatchObject({
      name: 'a',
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

  test('변형 씬 — 사전 세팅 값은 싣고 이미지·마스크·참조 이미지·base64는 빼서 표시만', async () => {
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
    const r = await runAgentTool('scene_read', { type: 'inpaint', names: ['v'] }, deps);
    const d = data(r).items[0];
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

  test('없는 씬(notFound — 씬 하나여도 여러 씬 모양)·빈 names·옛 name 인자·열린 프로젝트 없음', async () => {
    const { deps } = makeDeps(sessionOf([makeScene('a')]));
    const missing = await runAgentTool('scene_read', { names: ['zzz'] }, deps);
    expect(missing.isError).toBeFalsy();
    expect(data(missing)).toEqual({ project: '프로젝트', type: 'scene', items: [], notFound: ['zzz'], notIncluded: [] });
    expect((await runAgentTool('scene_read', { names: [] }, deps)).isError).toBe(true);
    // 단일 name 인자는 없앴다(모르는 입력)
    const oldName = await runAgentTool('scene_read', { name: 'a' }, deps);
    expect(oldName.isError).toBe(true);
    expect(oldName.content[0].text).toMatch(/알 수 없는 입력 「name」/);
    expect(data(await runAgentTool('scene_read', { names: ['a'], type: 'inpaint' }, deps))).toMatchObject({ items: [], notFound: ['a'] });
    const none = makeDeps(undefined).deps;
    expect((await runAgentTool('scene_read', { names: ['a'] }, none)).content[0].text).toMatch(/열린 프로젝트가 없습니다/);
  });

  test('A4 파트 7 — names: 준 순서대로 여러 씬, 없는 이름은 notFound, 항목은 names 하나로 읽은 것과 같은 모양', async () => {
    const { deps } = makeDeps(sessionOf([makeScene('a', { sceneUC: 'x' }), makeScene('b'), makeScene('c')]));
    const single = await runAgentTool('scene_read', { names: ['b'] }, deps);
    // 씬 하나도 여러 씬 모양(통폐합 1군 — 단일 씬 결과 모양은 없앰)
    expect(data(single).items).toHaveLength(1);
    const r = await runAgentTool('scene_read', { names: ['b', 'zzz', 'a', 'b'] }, deps);
    expect(r.isError).toBeFalsy();
    const d = data(r);
    expect(d.type).toBe('scene');
    expect(d.items.map((x: any) => x.name)).toEqual(['b', 'a']);
    expect(d.items[0]).toEqual(data(single).items[0]);
    expect(d.items[1]).toEqual(data(await runAgentTool('scene_read', { names: ['a'] }, deps)).items[0]);
    expect(d.notFound).toEqual(['zzz']);
    expect(d.notIncluded).toEqual([]);
    // 변형 씬 종류로 찾으면 생성 씬 이름은 없는 이름
    expect(data(await runAgentTool('scene_read', { type: 'inpaint', names: ['a'] }, deps))).toMatchObject({ items: [], notFound: ['a'] });
    // 입력 오류
    for (const bad of [{ name: 'a', names: ['b'] }, { names: [] }, { names: 'a' }, { names: [1] }, { names: [''] }, { names: Array.from({ length: 41 }, (_, i) => `s${i}`) }]) {
      expect((await runAgentTool('scene_read', bad, deps)).isError).toBe(true);
    }
  });

  test('A4 파트 7 — names 크기 상한: 준 순서대로 싣다가 넘으면 멈추고 나머지를 notIncluded(조용히 자르지 않음), 첫 씬이 혼자 넘으면 오류', async () => {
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
    const r = await runAgentTool('scene_read', { names: ['a', 'b', 'c', 'd'] }, deps);
    expect(r.isError).toBeFalsy();
    const d = data(r);
    // 어디서 멈추는지는 고정하지 않는다(여러 개를 묶을 때의 상한은 하나짜리보다 낮다) — 순서대로, 빠짐없이, 못 실은 것은 알린다
    expect(d.items.map((x: any) => x.name).concat(d.notIncluded)).toEqual(['a', 'b', 'c', 'd']);
    expect(d.items.length).toBeGreaterThan(0);
    expect(d.notIncluded.length).toBeGreaterThan(0);
    expect(d.note).toContain('notIncluded');
    expect(d.note).toContain('scene_read(names)');
    expect(r.content[0].text!.length).toBeLessThanOrEqual(AGENT_RESULT_MAX_BYTES * 4);
    // 다시 부르면 나머지
    expect(data(await runAgentTool('scene_read', { names: d.notIncluded }, deps)).items[0].name).toBe(d.notIncluded[0]);
    // 첫 씬이 혼자 상한을 넘으면 오류(씬 하나만 주든 뒤에 더 주든 같은 오류)
    const one = await runAgentTool('scene_read', { names: ['huge'] }, deps);
    const many = await runAgentTool('scene_read', { names: ['huge', 'a'] }, deps);
    expect(one.isError).toBe(true);
    expect(one.content[0].text).toMatch(/Scene detail too large/);
    expect(many).toEqual(one);
    // 뒤에 있는 큰 씬은 notIncluded 로(다시 부르면 그때 오류)
    expect(data(await runAgentTool('scene_read', { names: ['d', 'huge'] }, deps))).toMatchObject({ notIncluded: ['huge'] });
  });

  test('MobX의 관찰 Map·Set·객체도 내부 관리 칸 없이 값만 나온다(2026-11-27 실기 — meta에 observers_·hasMap_이 섞여 나옴)', async () => {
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
    const r = await runAgentTool('scene_read', { names: ['S'] }, deps);
    expect(data(r).items[0].meta).toEqual({ AugmentGen: { emotion: 'neutral', level: 2 } });
    expect(JSON.stringify(r)).not.toContain('observers_');
  });

  test('sanitizeForAgent는 원본을 바꾸지 않는다', () => {
    const src = { image: 'x.png', nested: { vibes: [1, 2] }, s: 'ok' };
    const copy = JSON.parse(JSON.stringify(src));
    sanitizeForAgent(src);
    expect(src).toEqual(copy);
  });
});

describe('scene_read — 부르는 법 조합(2026-12-04 통폐합 1군)', () => {
  const errText = (r: any) => (r.isError ? String(r.content[0].text) : '');

  test('함께 못 쓰는 조합은 입력 오류(무엇과 무엇인지 한 문장)', async () => {
    const { deps } = makeDeps(sessionOf([makeScene('a'), makeScene('b')]), { sceneBin: () => [] });
    const cases: [Record<string, unknown>, RegExp][] = [
      [{ names: ['a'], query: 'a' }, /names와 query는 함께 쓸 수 없습니다/],
      [{ names: ['a'], offset: 0 }, /names와 offset는 함께 쓸 수 없습니다/],
      // 묶음 5 파트 2 — trash + names 는 이미지 휴지통(오류 아님). preview·query 와는 여전히 함께 못 씀
      [{ names: ['a'], trash: true, preview: true }, /trash와 preview는 함께 쓸 수 없습니다/],
      [{ preview: true }, /preview는 names\(씬 하나\)와 함께 써야 합니다/],
      [{ names: ['a', 'b'], preview: true }, /preview는 names에 씬 하나만/],
      [{ trash: true, query: 'a' }, /trash와 query는 함께 쓸 수 없습니다/],
      [{ trash: true, preview: true }, /trash와 preview는 함께 쓸 수 없습니다/],
      [{ names: ['a'], limit: 3 }, /names와 limit은 함께 쓸 수 없습니다/],
      [{ names: ['a'], preview: true, limit: 11 }, /limit는 1~10 사이의 정수/],
      [{ preview: 'yes', names: ['a'] }, /preview는 true 또는 false/],
      [{ trash: 1 }, /trash는 true 또는 false/],
      [{ trash: true, limit: 101 }, /limit는 1~100 사이의 정수/],
      [{ limit: 101 }, /limit는 1~100 사이의 정수/],
    ];
    for (const [args, re] of cases) {
      const r = await runAgentTool('scene_read', args, deps);
      expect({ args, error: errText(r) }).toEqual({ args, error: expect.stringMatching(re) });
    }
  });

  test('false는 없는 것과 같다 — preview: false면 상세, trash: false면 목록', async () => {
    const { deps } = makeDeps(sessionOf([makeScene('a')]));
    expect(Object.keys(data(await runAgentTool('scene_read', { names: ['a'], preview: false }, deps)))).toContain('items');
    expect(data(await runAgentTool('scene_read', { names: ['a'], preview: false }, deps)).notFound).toEqual([]);
    expect(data(await runAgentTool('scene_read', { trash: false, query: 'a' }, deps))).toMatchObject({ total: 1, listRevision: expect.any(String) });
  });

  test('preview의 limit은 상한 10까지 받는다(입력 검사 통과 — 뒤는 미리보기 처리기의 판단)', async () => {
    const { deps } = makeDeps(sessionOf([makeScene('a')]));
    const r = await runAgentTool('scene_read', { names: ['a'], preview: true, limit: 10 }, deps);
    // 고른 사전 세팅이 없는 프로젝트라 미리보기 처리기가 거부한다(입력 오류가 아님)
    expect(errText(r)).toMatch(/선택한 사전 세팅이 없어/);
    expect(errText(r)).not.toMatch(/limit/);
  });

  test('trash: true — type을 빼면 두 종류 모두, type을 주면 그 종류만(옛 trash_list와 같음)', async () => {
    const bin = [
      { name: '가', type: 'scene' as const, deletedAt: 2000 },
      { name: '나', type: 'inpaint' as const, deletedAt: 1000 },
    ];
    const { deps } = makeDeps(sessionOf([]), { sceneBin: () => bin });
    const both = data(await runAgentTool('scene_read', { trash: true }, deps));
    expect(both.total).toBe(2);
    expect(both).not.toHaveProperty('type');
    expect(both.items.map((x: any) => [x.name, x.type])).toEqual([
      ['가', 'scene'],
      ['나', 'inpaint'],
    ]);
    const inp = data(await runAgentTool('scene_read', { trash: true, type: 'inpaint' }, deps));
    expect(inp).toMatchObject({ type: 'inpaint', total: 1 });
    expect(data(await runAgentTool('scene_read', { trash: true, offset: 1, limit: 1 }, deps))).toMatchObject({ offset: 1, nextOffset: null, items: [{ name: '나' }] });
  });

  test('옛 이름(scene_detail·prompt_preview·trash_list)은 모르는 도구(별칭 없음)', async () => {
    const { deps } = makeDeps(sessionOf([makeScene('a')]));
    for (const old of ['scene_detail', 'prompt_preview', 'trash_list']) {
      const r = await handleAgentToolCall({ id: old, method: 'tools/call', params: { name: old, arguments: {} } }, deps);
      expect(r).toEqual({ id: old, ok: false, error: { code: -32602, message: `Unknown tool: ${old}` } });
    }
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

  test('queries: 낱말마다 정확히 맞는 태그와 비슷한 태그 몇 개, 없는 말과 찾기 실패를 가린다', async () => {
    const { deps, searchTags } = makeDeps(sessionOf([]), {
      lookupTag: async (w) => (w === 'hatsune miku' ? (tags[0] as any) : undefined),
    });
    (searchTags as jest.Mock).mockImplementation(async (w: string) => {
      if (w === 'boom') throw new Error('db');
      return w === 'nothere' ? [] : tags;
    });
    const d = data(await runAgentTool('tag_search', { queries: ['hatsune miku', 'nothere', 'boom', 'Hatsune Miku'] }, deps));
    expect(d.results.map((x: any) => x.query)).toEqual(['hatsune miku', 'nothere', 'boom']);
    expect(d.results[0].exact).toMatchObject({ name: 'hatsune miku', posts: 113003 });
    expect(d.results[0].similar.length).toBeLessThanOrEqual(3);
    expect(d.results[0].similar.map((x: any) => x.name)).not.toContain('hatsune miku');
    expect(d.results[1]).toMatchObject({ exact: null, similar: [] });
    expect(d.results[2]).toEqual({ query: 'boom', failed: true });
    // 검색에는 없고 정확 조회가 실패하면 「사전에 없다」고 하지 않는다
    const broken = makeDeps(sessionOf([]), {
      lookupTag: async () => {
        throw new Error('db');
      },
    });
    (broken.searchTags as jest.Mock).mockImplementation(async () => []);
    const bd = data(await runAgentTool('tag_search', { queries: ['rare tag'] }, broken.deps));
    expect(bd.results[0]).toMatchObject({ query: 'rare tag', failed: true });
    expect(bd.results[0]).not.toHaveProperty('exact');
    for (const bad of [{ queries: [] }, { queries: ['a'], query: 'a' }, { queries: [1] }, { queries: Array.from({ length: 31 }, (_, i) => `t${i}`) }]) {
      expect((await runAgentTool('tag_search', bad, deps)).isError).toBe(true);
    }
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

describe('referencedPieces — 답의 글이 참조하는 조각의 실제 글', () => {
  const libOf = (pieces: { name: string; prompt: string; multi?: boolean }[]) => ({ pieces });
  const local = new Map([
    ['인물', libOf([{ name: '앨리스', prompt: 'alice, <옷.교복>' }, { name: '긴', prompt: 'y'.repeat(700) }])],
    ['옷', libOf([{ name: '교복', prompt: 'uniform, <소품.모자>' }])],
    ['배경', libOf([{ name: '공용', prompt: '프로젝트 것' }])],
  ]);
  const global = new Map([
    ['배경', libOf([{ name: '공용', prompt: '전역 것' }, { name: '숲', prompt: 'forest', multi: true }])],
    ['소품', libOf([{ name: '모자', prompt: 'hat, <소품.깊은>' }])],
  ]);
  const sessionWith = (scenes: AgentSceneView[]): AgentSessionView => ({ ...sessionOf(scenes), library: local });

  test('프로젝트·전역 조각, 프로젝트 우선, 한 단계만 더, 길이 자름, 없는 조각은 missingPieces와 겹치지 않게', async () => {
    const a = makeScene('a', {
      slots: [[{ prompt: '<인물.앨리스>, <배경.공용>, <없는.것>' }]],
      sceneUC: '<배경.숲>, <인물.긴>',
    });
    const { deps } = makeDeps(sessionWith([a]), {
      globalPieceLibrary: () => global,
      findMissingPieces: () => [{ library: '없는', piece: '것' }],
    });
    const d = data(await runAgentTool('scene_read', { names: ['a'] }, deps));
    // 조각 글만 골라 읽어도(씬의 글은 싣지 않아도) 같은 조각 글이 나온다
    const only = data(await runAgentTool('scene_read', { names: ['a'], include: ['pieces'] }, deps));
    expect(only.items[0]).not.toHaveProperty('slots');
    expect(only.referencedPieces).toEqual(d.referencedPieces);
    const rp = d.referencedPieces;
    const byRef = Object.fromEntries(rp.items.map((i: any) => [i.reference, i]));
    expect(Object.keys(byRef)).toEqual(['<인물.앨리스>', '<배경.공용>', '<배경.숲>', '<인물.긴>', '<옷.교복>']);
    expect(byRef['<배경.공용>']).toEqual({ reference: '<배경.공용>', scope: 'project', depth: 1, prompt: '프로젝트 것' });
    expect(byRef['<배경.숲>']).toMatchObject({ scope: 'global', multi: true, prompt: 'forest' });
    expect(byRef['<인물.긴>']).toMatchObject({ truncated: true, length: 700 });
    expect(byRef['<인물.긴>'].prompt).toHaveLength(600);
    // 조각 안의 조각(depth 2)까지 — 그보다 깊은 참조는 이름만
    expect(byRef['<옷.교복>']).toEqual({
      reference: '<옷.교복>',
      scope: 'project',
      depth: 2,
      via: '<인물.앨리스>',
      prompt: 'uniform, <소품.모자>',
      notExpanded: ['<소품.모자>'],
    });
    // 씬의 missingPieces 가 이미 알린 없는 조각은 missing 에 다시 싣지 않는다
    expect(rp.missing).toBeUndefined();
    expect(d.items[0].missingPieces).toEqual([{ library: '없는', piece: '것', reference: '<없는.것>' }]);
  });

  test('여러 씬을 읽어도 같은 조각은 한 번, 참조가 없으면 칸 없음, 상한 30', async () => {
    const many = Array.from({ length: 35 }, (_, i) => ({ name: `p${i}`, prompt: `t${i}` }));
    const lib = new Map([['g', libOf(many)]]);
    const a = makeScene('a', { slots: [[{ prompt: '<g.p0>, <g.p1>' }]] });
    const b = makeScene('b', { slots: [[{ prompt: '<g.p1>' }]], sceneUC: many.map((p) => `<g.${p.name}>`).join(',') });
    const c = makeScene('c', { slots: [[{ prompt: 'plain' }]] });
    const { deps } = makeDeps({ ...sessionOf([a, b, c]), library: lib });
    const two = data(await runAgentTool('scene_read', { names: ['a', 'c'] }, deps)).referencedPieces;
    expect(two.items.map((i: any) => i.reference)).toEqual(['<g.p0>', '<g.p1>']);
    expect(data(await runAgentTool('scene_read', { names: ['c'] }, deps))).not.toHaveProperty('referencedPieces');
    const all = data(await runAgentTool('scene_read', { names: ['a', 'b'] }, deps)).referencedPieces;
    expect(all.items).toHaveLength(30);
    expect(new Set(all.items.map((i: any) => i.reference)).size).toBe(30);
    expect(all.more).toBe(5);
  });

  test('preset_read — 프롬프트 칸의 참조, 없는 조각은 missing', async () => {
    const preset = { name: '기본', toJSON: () => ({ name: '기본', frontPrompt: '<인물.앨리스>, <없는.것>' }) };
    const session: AgentSessionView = {
      ...sessionWith([]),
      selectedWorkflow: { workflowType: 'SDImageGen', presetName: '기본' },
      presets: new Map([['SDImageGen', [preset]]]),
    };
    const { deps } = makeDeps(session, {
      globalPieceLibrary: () => global,
      workflowDef: () =>
        ({
          title: '이미지 생성',
          presetVars: [{ name: 'frontPrompt', type: 'prompt' }],
          sharedVars: [],
          editor: { type: 'inline', field: 'frontPrompt', fieldType: 'preset', label: '상위' },
        }) as any,
      commonSetup: () => ({ type: 'SDImageGen', preset, shared: undefined }),
    });
    const r = await runAgentTool('preset_read', {}, deps);
    expect(r.isError).toBeFalsy();
    const rp = data(r).referencedPieces;
    expect(rp.items.map((i: any) => [i.reference, i.depth])).toEqual([
      ['<인물.앨리스>', 1],
      ['<옷.교복>', 2],
    ]);
    expect(rp.missing).toEqual(['<없는.것>']);
  });
});

describe('다리 요청 처리', () => {
  test('tools/list·tools/call·모르는 도구(-32602)', async () => {
    const { deps } = makeDeps(sessionOf([makeScene('a')]));
    const list = await handleAgentToolCall({ id: '1', method: 'tools/list' }, deps);
    // 묶음 4 — queue_edit 를 더해 28, 시작 도구 묶음 — queue_run 을 더해 29, 묶음 5 파트 1 — image_view 를 더해 30
    // image_derive 를 더해 32
    expect(list.ok && (list.result as any).tools).toHaveLength(33);
    const call = await handleAgentToolCall({ id: '2', method: 'tools/call', params: { name: 'scene_read', arguments: {} } }, deps);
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
    await runAgentTool('scene_read', {}, deps);
    await runAgentTool('scene_read', { type: 'inpaint' }, deps);
    await runAgentTool('scene_read', { names: ['a'] }, deps);
    await runAgentTool('scene_read', { type: 'inpaint', names: ['v'] }, deps);
    await runAgentTool('tag_search', { query: 'a' }, deps);
    await runAgentTool('preset_read', {}, deps);
    await runAgentTool('piece_list', {}, deps);
    await runAgentTool('scene_read', { names: ['a'], preview: true }, deps);
    await runAgentTool('scene_read', { type: 'inpaint', names: ['v'], preview: true }, deps);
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
