// AI 에이전트 A0 — 읽기 도구 넷(정상·쪽 나누기·크기 상한·없는 씬·열린 프로젝트 없음·입력 검증)과 읽기 전용 보장.
// A2 파트 2: 도구 일곱(새 셋의 상세 검사는 agentPromptTools.test.ts·개정 번호는 agentRevision.test.ts).
import fs from 'fs';
import path from 'path';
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
    expect(list.ok && (list.result as any).tools).toHaveLength(10);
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
    expect(calls).toEqual([]);
    expect(scenesSet).not.toHaveBeenCalled();
    expect(scenesDelete).not.toHaveBeenCalled();
    expect(scenesClear).not.toHaveBeenCalled();
    expect(sc.mains).toEqual(['m']);
  });

  test('소스 검사 — models/agent 는 쓰기·저장·삭제·세션 열기·목록 재구성·캐시 쓰기를 부르거나 불러오지 않는다(쓰기 실행기 한 파일의 정확한 호출식만 예외)', () => {
    const dir = path.join(__dirname, '..', 'agent');
    const files = fs.readdirSync(dir).filter((f) => /\.tsx?$/.test(f));
    expect(files.sort()).toEqual([
      'agentActions.ts',
      'agentBatchInsertTool.ts',
      'agentBridge.ts',
      'agentConfirm.ts',
      'agentEndpoint.ts',
      'agentGate.ts',
      'agentPermission.ts',
      'agentPresetEdit.ts',
      'agentPromptTools.ts',
      'agentReadShared.ts',
      'agentReadTools.ts',
      'agentRevision.ts',
      'agentRuntime.ts',
      'agentSceneEdit.ts',
      'agentToolDefs.ts',
      'agentWriteRuntime.ts',
      'agentWriteShared.ts',
      'agentWriteTools.ts',
      'promptStyleCheck.ts',
    ]);
    const forbidden = [
      /sessionService/,
      /\brefreshList\b/,
      /fetchImageSmall/,
      /persistService|PersistenceService/,
      /\bwrite[A-Z]\w*\s*\(/,
      /\b(delete|trash|rename|remove|move|copy)(File|Dir|Scene|Session|Image)s?\s*\(/i,
      /\bsave\w*\s*\(/i,
      /\bscheduleSave\b|\bmarkUpdated\b|\bmarkDirty\b/,
      /appState\.(?!curSession\b)\w+/,
      /\bcurSession\s*=[^=]/,
      /\bsetConfig\s*\(/,
      /\bresourceSync\w*|ResourceSyncService/,
      /\btrashService\b|\bimageService\b|\bbackupService\b/,
      /\.set\(|\.delete\(|\.clear\(|\.splice\(|\.push\(/,
      // A2 파트 4 에서 더함(조임 — 위 목록은 그대로): 되돌리기 기록·편집 세션·즉시 저장·잠금 조회·MobX 대입 묶음은
      // 쓰기 실행기 한 파일(agentWriteRuntime.ts)에서 아래 예외 표의 호출식으로만.
      /\b(editScenesFields|editSceneFields|editVariantScenesFields|editVariantFields|editWorkflowFields|applyBatchInsert\w*|setSceneField|setWorkflowField|setWorkflowItemValue|setVariantPresetField|setExtraPromptRecorded|captureSceneFields|captureVariantFields|touchSceneFieldEdit|touchVariantEdit|touchUndoEdit|flushSceneFieldEdit|hasOpenSceneFieldEdit)\b/,
      /\bundoService\b|\.beginGroup\(|\.track\(/,
      /\bflushAllNow\b|\bqueryProjectLock\b/,
      /\brunInAction\b/,
    ];
    /**
     * 파일별 「정확한 호출식」 예외 표 — 그 파일의 줄에서 이 글자들을 지운 뒤에도 금지 이름이 남으면 실패.
     * 표에 적은 호출식은 그 파일에 실제로 있어야 한다(표가 낡지 않게).
     */
    const allowed: Record<string, readonly string[]> = {
      'agentWriteRuntime.ts': [
        // 불러오기(한 모듈에 한 줄)
        "import { runInAction } from 'mobx';",
        "import { backend, sessionService } from '..';",
        "import { applyBatchInsertRecorded, batchInsertSummary, countBatchInsert, insertTargetKind } from '../batchInsert';",
        "import { editScenesFields, flushSceneFieldEdit, openSceneFieldEditOwner } from '../sceneFieldUndo';",
        "import { editWorkflowFields } from '../presetUndo';",
        "import { editVariantScenesFields } from '../variantSceneUndo';",
        "import { undoService, UNDO_TEXT } from '../undoService';",
        "import type { UndoService } from '../undoService';",
        // 되돌리기 1항목이 되는 묶음 편집 함수(조사 요약 Q1)와 바깥 묶음
        'editScenesFields(',
        'editVariantScenesFields(',
        'editWorkflowFields(',
        'applyBatchInsertRecorded(',
        '?? undoService',
        'service.beginGroup(',
        // 바깥 묶음을 열기 전 열린 편집 세션 확정(사람이 어디에 입력 중인지는 openSceneFieldEditOwner — 금지 이름 아님)
        'flushSceneFieldEdit()',
        // 대입을 MobX 액션 하나로
        'runInAction(',
        // 쓰기 가능 판정 재료(읽기만)
        'sessionService.isMirror(',
        'backend.queryProjectLock(',
        'sessionService as unknown as',
        // 창이 숨겨져 있을 때 — 창을 숨길 때 부르는 바로 그 즉시 저장
        'sessionService.flushAllNow()',
      ],
    };
    for (const f of files) {
      const src = fs
        .readFileSync(path.join(dir, f), 'utf-8')
        // 주석은 검사에서 뺀다(설명에 금지 이름을 적어 두었으므로)
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/(^|[^:])\/\/[^\n]*/g, '$1');
      const exceptions = allowed[f] ?? [];
      for (const expr of exceptions) {
        expect({ file: f, expr, present: src.includes(expr) }).toEqual({ file: f, expr, present: true });
      }
      const strip = (line: string) => exceptions.reduce((l, expr) => l.split(expr).join(' '), line);
      for (const re of forbidden) {
        // results.push 처럼 이 모듈이 새로 만든 배열에 담는 것은 허용 — 그 한 줄만 빼고 본다
        const lines = src.split('\n').filter((l) => !/\bresults\.push\(item\)/.test(l));
        const hit = lines.find((l) => re.test(strip(l)));
        expect({ file: f, re: String(re), hit }).toEqual({ file: f, re: String(re), hit: undefined });
      }
    }
  });

  test('소스 검사의 예외 표는 표에 없는 금지 이름을 막는다(대조)', () => {
    const exceptions = ['editScenesFields('];
    const strip = (line: string) => exceptions.reduce((l, expr) => l.split(expr).join(' '), line);
    const re = /\b(editScenesFields|setSceneField)\b/;
    expect(re.test(strip('editScenesFields(s, gen, keys, label, mutate)'))).toBe(false);
    expect(re.test(strip('setSceneField(s, scene, key, v, label)'))).toBe(true);
    expect(/sessionService/.test(['sessionService.isMirror('].reduce((l, e) => l.split(e).join(' '), 'sessionService.delete(x)'))).toBe(true);
  });
});
