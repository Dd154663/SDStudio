// AI 에이전트 A2 파트 2 — 새 읽기 셋(preset_detail·piece_list·옛 prompt_preview)과 옛 scene_detail 의 보강 칸을
// (2026-12-04 통폐합 1군 — 둘 다 지금은 scene_list 의 names·preview 인자로 부른다)
// 실제 배선(agentRuntimeDeps)·실제 클래스(Session·Scene·PieceLibrary)·실제 워크플로 정의·실제 프롬프트 함수로 확인한다.
// 무거운 index.ts(전 서비스 배선)는 mock 으로 우회하고, 쓰는 서비스만 실제 것을 넣는다.
//   · MobX spy 로 도구 호출 중 상태 변경(update·add·delete·splice)이 하나도 없는지
//   · 프롬프트 미리보기가 조합을 전부 만들지 않고(한 조합만 든 씬 보기) 생성 경로와 같은 글을 내는지

jest.mock('..', () => ({
  isMobile: false,
  backend: { lookupTag: async () => undefined, getConfig: async () => ({}), searchTags: async () => [] },
  gameService: { getOutputs: () => [] },
  imageService: {},
  taskQueueService: {},
  promptService: {},
  globalPieceService: { library: new Map() },
  workFlowService: {},
}));
jest.mock('../AppService', () => ({ appState: { curSession: undefined } }));
jest.mock('../ImageService', () => ({ dataUriToBase64: (d: string) => d.split(',')[1] }));
jest.mock('../appStateRef', () => ({ getAppState: () => ({ pushMessage: () => {} }) }));

import { spy } from 'mobx';
import { PieceLibrary, Scene, Session, InpaintScene } from '../types';
import { createSDPrompts, lowerPromptNode, PromptService } from '../PromptService';
import { WorkFlowService, WorkFlowCategoryFlag as WFF } from '../workflows/WorkFlowService';
import { SDI2IDef, SDImageGenDef, SDImageGenEasyDef, SDInpaintDef, SDMirrorDef } from '../workflows/SDWorkFlow';
import { agentRuntimeDeps } from '../agent/agentRuntime';
import { runAgentTool } from '../agent/agentReadTools';
import { AGENT_RESULT_MAX_BYTES } from '../agent/agentToolDefs';

const index = jest.requireMock('..');
const appStateMock = jest.requireMock('../AppService').appState;

const svc = new WorkFlowService();
svc.addWorkFlow(WFF.General, SDImageGenEasyDef);
svc.addWorkFlow(WFF.General, SDImageGenDef);
svc.addWorkFlow(WFF.I2I, SDInpaintDef);
svc.addWorkFlow(WFF.I2I, SDI2IDef);
svc.addWorkFlow(WFF.I2I, SDMirrorDef);
index.workFlowService = svc;
index.promptService = new PromptService();

const data = (r: any) => r.structuredContent as any;

function piece(prompt: string, extra: Record<string, unknown> = {}) {
  return { prompt, characterPrompts: [], id: `id-${prompt}`, ...extra };
}

function makeSession() {
  const s = new Session();
  s.name = '프로젝트';
  s.id = 'uuid-test';
  const preset = svc.buildPreset('SDImageGen');
  preset.name = '기본';
  preset.frontPrompt = '1girl, <style.main>';
  preset.backPrompt = 'best quality';
  preset.uc = 'lowres';
  preset.steps = 23;
  preset.characterPrompts = [
    { id: 'c1', prompt: 'girl, red hair', uc: 'bad hands', position: { x: 0.5, y: 0.5 }, enabled: true },
  ];
  const other = svc.buildPreset('SDImageGen');
  other.name = '두번째';
  const shared = svc.buildShared('SDImageGen');
  const easy = svc.buildPreset('SDImageGenEasy');
  easy.name = '이지';
  const easyShared = svc.buildShared('SDImageGenEasy');
  easyShared.characterPrompt = 'hatsune miku';
  easyShared.backgroundPrompt = 'city';
  easyShared.uc = 'text';
  s.presets = new Map<string, any[]>([
    ['SDImageGen', [preset, other]],
    ['SDImageGenEasy', [easy]],
  ]);
  s.presetShareds = new Map<string, any>([
    ['SDImageGen', shared],
    ['SDImageGenEasy', easyShared],
  ]);
  s.selectedWorkflow = { workflowType: 'SDImageGen', presetName: '기본' };
  s.extraPrompt = 'night';
  s.library = new Map([
    [
      'style',
      PieceLibrary.fromJSON({
        version: 1,
        name: 'style',
        pieces: [
          { name: 'main', prompt: 'watercolor' },
          { name: 'rand', prompt: 'red\nblue', multi: true },
          { name: 'main', prompt: '가려진 같은 이름' },
        ],
      }),
    ],
  ]);
  const sc = Scene.fromJSON({
    type: 'scene',
    name: 'S',
    resolution: 'portrait',
    slots: [
      [piece('smile', { characterPrompts: ['waving'] }), piece('cry')],
      [piece('outdoors'), piece('indoors'), piece('off', { enabled: false })],
    ],
    meta: {},
    imageMap: [],
    mains: [],
    sceneUC: 'blurry',
  } as any);
  s.scenes = new Map([['S', sc]]);
  const inp = InpaintScene.fromJSON({
    type: 'inpaint',
    name: 'V',
    workflowType: 'SDI2I',
    resolution: 'portrait',
    slots: [],
    meta: {},
    imageMap: [],
    mains: [],
    preset: { ...svc.buildPreset('SDI2I').toJSON(), prompt: 'standing', image: 'vibes/x.png' },
  } as any);
  s.inpaints = new Map([["V", inp!]]);
  index.globalPieceService.library = new Map([
    [
      'style',
      PieceLibrary.fromJSON({
        version: 1,
        name: 'style',
        pieces: [
          { name: 'main', prompt: '전역 쪽은 가려짐' },
          { name: 'global_only', prompt: 'sparkle' },
        ],
      }),
    ],
    ['pose', PieceLibrary.fromJSON({ version: 1, name: 'pose', pieces: [{ name: 'sit', prompt: 'sitting' }] })],
  ]);
  appStateMock.curSession = s;
  return { s, sc, preset, inp };
}

const run = (name: any, args: unknown) => runAgentTool(name, args, agentRuntimeDeps());

describe('preset_detail', () => {
  test('지금 고른 사전 세팅 — 프롬프트 칸은 화면 순서로 따로, 나머지 값은 values, 이미지·참조는 표시만', async () => {
    makeSession();
    const r = await run('preset_detail', {});
    expect(r.isError).toBeFalsy();
    const d = data(r);
    expect(d).toMatchObject({
      project: '프로젝트',
      workflow: 'SDImageGen',
      workflowTitle: '이미지 생성',
      presetName: '기본',
      presetNames: ['기본', '두번째'],
      selected: { workflow: 'SDImageGen', presetName: '기본' },
    });
    expect(d.workflows.map((w: any) => w.type)).toEqual(['SDImageGen', 'SDImageGenEasy']);
    expect(d.prompts.map((p: any) => [p.source, p.field, p.label])).toEqual([
      ['preset', 'frontPrompt', '상위 프롬프트'],
      ['session', 'extraPrompt', '추가 프롬프트'],
      ['preset', 'backPrompt', '하위 프롬프트'],
      ['preset', 'uc', '네거티브 프롬프트'],
      ['preset', 'characterPrompts', '캐릭터 프롬프트'],
      ['shared', 'characterPrompts', '캐릭터 프롬프트'],
    ]);
    expect(d.prompts[0]).toMatchObject({ kind: 'text', value: '1girl, <style.main>' });
    expect(d.prompts[1].value).toBe('night');
    expect(d.prompts[4].characters).toEqual([
      { index: 0, order: 0, id: 'c1', prompt: 'girl, red hair', uc: 'bad hands', enabled: true, position: { x: 0.5, y: 0.5 } },
    ]);
    expect(d.values.preset.steps).toBe(23);
    expect(d.values.preset).not.toHaveProperty('frontPrompt');
    expect(d.values.preset).not.toHaveProperty('characterPrompts');
    // 바이브도 레퍼런스처럼 항목별 번호·정보 추출·세기(2026-12-10 — image_attach 의 edit_vibes)
    expect(d.values.shared.vibes).toEqual({ omitted: 'references', count: 0, items: [] });
    expect(d.revision).toMatch(/^r1\./);
  });

  test('이지 모드 — 공용 값의 캐릭터·배경·밴 리스트 칸과 안쪽 편집 칸의 상위·하위·네거티브', async () => {
    makeSession();
    const d = data(await run('preset_detail', { workflow: 'SDImageGenEasy' }));
    expect(d.presetName).toBe('이지');
    const labels = Object.fromEntries(d.prompts.map((p: any) => [`${p.source}:${p.field}`, p.label]));
    expect(labels).toMatchObject({
      'shared:characterPrompt': '캐릭터 관련 태그',
      'shared:backgroundPrompt': '배경 관련 태그',
      'shared:uc': '태그 밴 리스트',
      'preset:frontPrompt': '상위 프롬프트',
      'preset:backPrompt': '하위 프롬프트',
      'preset:uc': '네거티브 프롬프트',
      'session:extraPrompt': '추가 프롬프트',
    });
    expect(d.prompts.find((p: any) => p.field === 'characterPrompt').value).toBe('hatsune miku');
  });

  test('다른 프리셋 이름, 개정 번호는 값이 바뀔 때만 바뀐다', async () => {
    const { preset } = makeSession();
    const r1 = data(await run('preset_detail', {})).revision;
    expect(data(await run('preset_detail', {})).revision).toBe(r1);
    expect(data(await run('preset_detail', { name: '두번째' })).revision).not.toBe(r1);
    preset.frontPrompt = 'changed';
    expect(data(await run('preset_detail', {})).revision).not.toBe(r1);
  });

  test('없는 작업 종류·변형 작업 종류·없는 프리셋·빈 입력·열린 프로젝트 없음', async () => {
    makeSession();
    expect((await run('preset_detail', { workflow: 'Nope' })).content[0].text).toMatch(/알 수 없는 작업 종류/);
    expect((await run('preset_detail', { workflow: 'SDInpaint' })).content[0].text).toMatch(/scene_list\(type 'inpaint', names\)/);
    expect((await run('preset_detail', { name: '없음' })).content[0].text).toMatch(/기본, 두번째/);
    expect((await run('preset_detail', { name: '' })).isError).toBe(true);
    expect((await run('preset_detail', { workflow: 3 })).isError).toBe(true);
    expect((await run('preset_detail', { foo: 1 })).isError).toBe(true);
    appStateMock.curSession = undefined;
    expect((await run('preset_detail', {})).content[0].text).toMatch(/열린 프로젝트가 없습니다/);
  });
});

describe('piece_list', () => {
  test('프로젝트 먼저 → 전역, 가려진 조각 표시, multi, 표기', async () => {
    makeSession();
    const d = data(await run('piece_list', {}));
    expect(d.total).toBe(6);
    expect(d.items.map((p: any) => [p.scope, p.reference, p.shadowed])).toEqual([
      ['project', '<style.main>', false],
      ['project', '<style.rand>', false],
      ['project', '<style.main>', true],
      ['global', '<style.main>', true],
      ['global', '<style.global_only>', false],
      ['global', '<pose.sit>', false],
    ]);
    expect(d.items[0]).toEqual({
      scope: 'project',
      group: 'style',
      name: 'main',
      reference: '<style.main>',
      prompt: 'watercolor',
      multi: false,
      shadowed: false,
      alsoInGlobal: true,
    });
    expect(d.items[1].multi).toBe(true);
  });

  test('scope·group·query·쪽 나누기', async () => {
    makeSession();
    expect(data(await run('piece_list', { scope: 'project' })).total).toBe(3);
    expect(data(await run('piece_list', { scope: 'global', group: 'pose' })).items.map((p: any) => p.name)).toEqual(['sit']);
    expect(data(await run('piece_list', { query: 'SPARK' })).items.map((p: any) => p.name)).toEqual(['global_only']);
    const first = data(await run('piece_list', { limit: 4 }));
    expect(first.items).toHaveLength(4);
    expect(first.nextOffset).toBe(4);
    const last = data(await run('piece_list', { offset: 4, limit: 4 }));
    expect(last.items).toHaveLength(2);
    expect(last.nextOffset).toBeNull();
    for (const bad of [{ scope: 'x' }, { limit: 0 }, { limit: 101 }, { offset: -1 }, { group: '' }, { query: 1 }, { x: 1 }]) {
      expect((await run('piece_list', bad)).isError).toBe(true);
    }
  });

  test('전역만은 열린 프로젝트 없이도, project·all 은 프로젝트 필요', async () => {
    makeSession();
    appStateMock.curSession = undefined;
    const g = data(await run('piece_list', { scope: 'global' }));
    expect(g.project).toBeNull();
    expect(g.items.every((p: any) => p.shadowed === false)).toBe(true);
    expect((await run('piece_list', {})).content[0].text).toMatch(/열린 프로젝트가 없습니다/);
  });

  test('크기 상한 — 자르지 않고 limit 을 줄이라는 오류, 조각 하나가 넘으면 다음 offset 안내', async () => {
    const { s } = makeSession();
    s.library = new Map([
      [
        'big',
        PieceLibrary.fromJSON({
          version: 1,
          name: 'big',
          pieces: Array.from({ length: 30 }, (_, i) => ({ name: `p${i}`, prompt: 'x, '.repeat(1000) })),
        }),
      ],
    ]);
    const r = await run('piece_list', { scope: 'project', limit: 30 });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toMatch(/limit 을 \d+ 이하로 줄여/);
    s.library = new Map([
      ['huge', PieceLibrary.fromJSON({ version: 1, name: 'huge', pieces: [{ name: 'h', prompt: 'y'.repeat(AGENT_RESULT_MAX_BYTES + 10) }] })],
    ]);
    expect((await run('piece_list', { scope: 'project' })).content[0].text).toMatch(/offset 1 부터/);
  });
});

describe('씬 상세(scene_list 의 names — 옛 scene_detail) 보강 칸·scene_list 개정 번호', () => {
  test('조합 정보·없는 조각·개정 번호(scene_list 와 같은 값)', async () => {
    const { sc } = makeSession();
    sc.slots[0][1].prompt = 'cry, <nope.x>';
    const d = data(await run('scene_list', { names: ['S'] })).items[0];
    expect(d.combination).toMatchObject({
      columns: [
        { index: 0, pieces: 2, enabled: 2 },
        { index: 1, pieces: 3, enabled: 2 },
      ],
      total: 4,
    });
    expect(d.combination.note).toMatch(/바깥 배열/);
    expect(d.missingPieces).toEqual([{ library: 'nope', piece: 'x', reference: '<nope.x>' }]);
    const list = data(await run('scene_list', {}));
    expect(list.items[0].revision).toBe(d.revision);
    // 조합을 쓰지 않는 변형 씬은 combination 이 null
    const v = data(await run('scene_list', { type: 'inpaint', names: ['V'] })).items[0];
    expect(v.combination).toBeNull();
    expect(v.revision).toMatch(/^r1\./);
  });

  test('씬 편집 창의 자동 보정(meta 채우기·조각 id 채우기)으로 개정 번호가 바뀌지 않고, 값을 고치면 바뀐다', async () => {
    const { sc } = makeSession();
    const before = data(await run('scene_list', { names: ['S'] })).items[0].revision;
    sc.meta.set('SDImageGen', svc.buildMeta('SDImageGen'));
    sc.slots[0][0].id = '';
    sc.slots[1][0].id = 'new-id';
    expect(data(await run('scene_list', { names: ['S'] })).items[0].revision).toBe(before);
    sc.slots[1][0].enabled = false;
    expect(data(await run('scene_list', { names: ['S'] })).items[0].revision).not.toBe(before);
  });
});

describe('프롬프트 미리보기(scene_list 의 names 하나 + preview — 옛 prompt_preview)', () => {
  test('생성 경로와 같은 글(상위 → 추가 → 중간 → 하위, 조각 펼침, 캐릭터, 네거티브)', async () => {
    const { s, sc, preset } = makeSession();
    const r = await run('scene_list', { names: ['S'], preview: true });
    expect(r.isError).toBeFalsy();
    const d = data(r);
    expect(d.total).toBe(4);
    expect(d.shown).toBe(3);
    expect(d.combinations[0]).toEqual({
      index: 0,
      pieces: [{ column: 0 }, { column: 1 }],
      prompt: '1girl, watercolor, night, smile, outdoors, best quality',
      characterPrompts: [{ prompt: 'girl, red hair, waving', uc: 'bad hands' }],
      negative: 'lowres, blurry',
    });
    expect(d.hasRandom).toBe(false);
    expect(d.note).toMatch(/품질 태그/);
    // 생성 경로(전체 열거)의 앞 3개와 같다
    const full = await createSDPrompts(s, preset, s.presetShareds.get('SDImageGen'), sc);
    expect(d.combinations.map((c: any) => c.prompt)).toEqual(full.slice(0, 3).map((n) => lowerPromptNode(n)));
  });

  test('조합이 수천이어도 전부 만들지 않는다 — 조합마다 한 조합만 든 씬 보기로 부른다', async () => {
    const { sc } = makeSession();
    sc.slots = Array.from({ length: 3 }, (_, c) =>
      Array.from({ length: 20 }, (_, i) => Scene.fromJSON({ slots: [[piece(`c${c}p${i}`)]] } as any).slots[0][0]),
    );
    const seen: number[][] = [];
    const orig = svc.createPrompts.bind(svc);
    const spyCreate = jest.spyOn(svc, 'createPrompts').mockImplementation(async (t, ses, scene, p, sh) => {
      seen.push((scene as any).slots.map((slot: any[]) => slot.length));
      return orig(t, ses, scene, p, sh);
    });
    const d = data(await run('scene_list', { names: ['S'], preview: true, limit: 10 }));
    spyCreate.mockRestore();
    expect(d.total).toBe(8000);
    expect(d.shown).toBe(10);
    expect(seen).toHaveLength(10);
    expect(seen.every((cols) => cols.length === 3 && cols.every((n) => n === 1))).toBe(true);
    expect(d.combinations[9].prompt).toContain('c0p0, c1p0, c2p9');
  });

  test('무작위 요소 표시(multi 조각·{a|b})·없는 조각은 조합별 오류와 missingPieces', async () => {
    const { sc } = makeSession();
    sc.slots[0][0].prompt = 'smile, <style.rand>';
    expect(data(await run('scene_list', { names: ['S'], preview: true, limit: 1 })).hasRandom).toBe(true);
    sc.slots[0][0].prompt = 'smile';
    sc.sceneUC = '{blurry|noisy}';
    expect(data(await run('scene_list', { names: ['S'], preview: true, limit: 1 })).hasRandom).toBe(true);
    sc.sceneUC = '';
    sc.slots[0][0].prompt = '<nope.x>';
    const d = data(await run('scene_list', { names: ['S'], preview: true, limit: 4 }));
    expect(d.combinations[0].error).toMatch(/nope/);
    expect(d.combinations[2].prompt).toContain('cry');
    expect(d.missingPieces).toEqual([{ library: 'nope', piece: 'x', reference: '<nope.x>' }]);
  });

  test('켜진 조각이 없는 열이면 조합 0, 변형 씬은 아직 지원하지 않음, 입력 오류', async () => {
    const { sc } = makeSession();
    sc.slots[1].forEach((p) => (p.enabled = false));
    const zero = data(await run('scene_list', { names: ['S'], preview: true }));
    expect(zero.total).toBe(0);
    expect(zero.combinations).toEqual([]);
    expect((await run('scene_list', { type: 'inpaint', names: ['V'], preview: true })).content[0].text).toMatch(/아직 지원하지 않습니다/);
    expect((await run('scene_list', { names: ['없음'], preview: true })).content[0].text).toMatch(/없습니다/);
    for (const bad of [{ preview: true }, { names: ['S'], preview: true, limit: 0 }, { names: ['S'], preview: true, limit: 11 }, { names: ['S'], preview: true, type: 'x' }, { names: ['S'], preview: true, x: 1 }]) {
      expect((await run('scene_list', bad)).isError).toBe(true);
    }
  });

  test('미리보기를 지원하지 않는 작업 종류·고른 프리셋 없음', async () => {
    const { s } = makeSession();
    s.selectedWorkflow = { workflowType: 'SDImageGen', presetName: '없는 이름' };
    expect((await run('scene_list', { names: ['S'], preview: true })).content[0].text).toMatch(/프리셋을 찾지 못해/);
    s.selectedWorkflow = { workflowType: 'SDInpaint', presetName: undefined };
    expect((await run('scene_list', { names: ['S'], preview: true })).content[0].text).toMatch(/지원하지 않습니다/);
  });
});

describe('목록 단위 개정 번호(A4 파트 1 — 읽기 결과에 칸 추가)', () => {
  test('scene_list.listRevision — 검색·쪽 나누기와 무관하게 같은 값, 종류별로 다름, 씬 추가·순서·이름에만 바뀜', async () => {
    const { s, sc } = makeSession();
    const extra = Scene.fromJSON({ type: 'scene', name: 'T', resolution: 'portrait', slots: [[piece('a')]], meta: {}, imageMap: [], mains: [] } as any);
    s.addScene(extra);
    const base = data(await run('scene_list', {})).listRevision;
    expect(base).toMatch(/^r1\.[0-9a-z]+\.[0-9a-z]+$/);
    expect(data(await run('scene_list', { query: 'T' })).listRevision).toBe(base);
    expect(data(await run('scene_list', { offset: 1, limit: 1 })).listRevision).toBe(base);
    const inpaintRev = data(await run('scene_list', { type: 'inpaint' })).listRevision;
    expect(inpaintRev).not.toBe(base);
    // 프로젝트 부분은 항목 번호와 같다(같은 프로젝트 판정)
    expect(base.split('.')[1]).toBe(data(await run('scene_list', {})).items[0].revision.split('.')[1]);
    // 씬 내용·편집 창의 자동 보정은 목록 번호를 바꾸지 않는다
    sc.slots[0][0].prompt = 'changed';
    sc.meta.set('SDImageGen', svc.buildMeta('SDImageGen'));
    expect(data(await run('scene_list', {})).listRevision).toBe(base);
    // 순서
    s.reorderScenes('scene', [extra, sc]);
    const reordered = data(await run('scene_list', {})).listRevision;
    expect(reordered).not.toBe(base);
    s.reorderScenes('scene', [sc, extra]);
    expect(data(await run('scene_list', {})).listRevision).toBe(base);
    // 씬 추가·삭제
    s.removeScene('scene', 'T');
    expect(data(await run('scene_list', {})).listRevision).not.toBe(base);
    // 변형 씬 쪽은 생성 씬 목록이 바뀌어도 그대로
    expect(data(await run('scene_list', { type: 'inpaint' })).listRevision).toBe(inpaintRev);
  });

  test('preset_detail.listRevision — 어느 사전 세팅을 읽어도 같은 값, 프리셋 추가·이름·순서·고른 것에 바뀌고 값을 고쳐도 그대로', async () => {
    const { s, preset } = makeSession();
    const base = data(await run('preset_detail', {})).listRevision;
    expect(base).toMatch(/^r1\./);
    expect(data(await run('preset_detail', { name: '두번째' })).listRevision).toBe(base);
    expect(data(await run('preset_detail', { workflow: 'SDImageGenEasy' })).listRevision).toBe(base);
    // 사전 세팅 값·추가 프롬프트는 목록 번호의 몫이 아니다(사전 세팅 번호 revision 이 맡음)
    preset.frontPrompt = 'changed';
    s.extraPrompt = 'changed';
    expect(data(await run('preset_detail', {})).listRevision).toBe(base);
    // 고른 것
    s.selectedWorkflow = { workflowType: 'SDImageGen', presetName: '두번째' };
    const picked = data(await run('preset_detail', {})).listRevision;
    expect(picked).not.toBe(base);
    // 이름·순서
    s.selectedWorkflow = { workflowType: 'SDImageGen', presetName: '기본' };
    expect(data(await run('preset_detail', {})).listRevision).toBe(base);
    const list = s.presets.get('SDImageGen')!;
    s.presets.set('SDImageGen', [list[1], list[0]]);
    expect(data(await run('preset_detail', {})).listRevision).not.toBe(base);
    s.presets.set('SDImageGen', [list[0], list[1]]);
    list[1].name = '이름 바꿈';
    expect(data(await run('preset_detail', {})).listRevision).not.toBe(base);
    list[1].name = '두번째';
    expect(data(await run('preset_detail', {})).listRevision).toBe(base);
  });

  test('preset_detail.listRevision — 사전 세팅 편집기의 렌더 중 보정(고른 이름 없음·목록에 없는 이름 → 첫 프리셋)과 같은 값', async () => {
    const { s } = makeSession();
    const base = data(await run('preset_detail', {})).listRevision; // 기본(첫 프리셋)을 고른 상태
    s.selectedWorkflow = { workflowType: 'SDImageGen' };
    expect(data(await run('preset_detail', {})).listRevision).toBe(base);
    s.selectedWorkflow = { workflowType: 'SDImageGen', presetName: '지워진 이름' };
    expect(data(await run('preset_detail', {})).listRevision).toBe(base);
  });

  test('piece_list.groups·libraryRevision — 그룹마다 조각(이름·글·multi) 순서의 번호, 프로젝트 라이브러리는 그룹 이름 목록의 번호', async () => {
    const { s } = makeSession();
    const d = data(await run('piece_list', {}));
    expect(d.groups.map((g: any) => [g.scope, g.group])).toEqual([
      ['project', 'style'],
      ['global', 'style'],
      ['global', 'pose'],
    ]);
    for (const g of d.groups) expect(g.revision).toMatch(/^r1\./);
    expect(d.libraryRevision).toMatch(/^r1\./);
    const projectStyle = d.groups[0].revision;
    // 쪽이 달라도 같은 그룹은 같은 번호
    expect(data(await run('piece_list', { limit: 1 })).groups).toEqual([{ scope: 'project', group: 'style', revision: projectStyle }]);
    // 전역 그룹의 프로젝트 부분은 프로젝트와 무관(열린 프로젝트 없이도 같은 값)
    const globalPose = d.groups[2].revision;
    appStateMock.curSession = undefined;
    const g = data(await run('piece_list', { scope: 'global' }));
    expect(g.groups.find((x: any) => x.group === 'pose').revision).toBe(globalPose);
    expect(g.libraryRevision).toBeNull();
    appStateMock.curSession = s;
    // multi 의 undefined 와 false 는 같다, 글·multi·순서·이름이 바뀌면 바뀐다
    const lib = s.library.get('style')!;
    lib.pieces[0].multi = false;
    expect(data(await run('piece_list', {})).groups[0].revision).toBe(projectStyle);
    lib.pieces[0].prompt = 'changed';
    expect(data(await run('piece_list', {})).groups[0].revision).not.toBe(projectStyle);
    lib.pieces[0].prompt = 'watercolor';
    lib.pieces[1].multi = false;
    expect(data(await run('piece_list', {})).groups[0].revision).not.toBe(projectStyle);
    lib.pieces[1].multi = true;
    lib.pieces = [lib.pieces[1], lib.pieces[0], lib.pieces[2]];
    expect(data(await run('piece_list', {})).groups[0].revision).not.toBe(projectStyle);
    lib.pieces = [lib.pieces[1], lib.pieces[0], lib.pieces[2]];
    expect(data(await run('piece_list', {})).groups[0].revision).toBe(projectStyle);
    // 그룹 추가 → 라이브러리 번호가 바뀌고, group 으로 고른 빈 그룹도 번호를 받는다
    s.library.set('empty', PieceLibrary.fromJSON({ version: 1, name: 'empty', pieces: [] }));
    const e = data(await run('piece_list', { group: 'empty' }));
    expect(e.items).toEqual([]);
    expect(e.groups).toEqual([{ scope: 'project', group: 'empty', revision: expect.stringMatching(/^r1\./) }]);
    expect(e.libraryRevision).not.toBe(d.libraryRevision);
    // 그룹 안 조각을 고쳐도 라이브러리 번호(그룹 이름 목록)는 그대로
    lib.pieces[0].prompt = 'again';
    expect(data(await run('piece_list', {})).libraryRevision).toBe(e.libraryRevision);
  });
});

describe('읽기 전용(실제 MobX 객체)', () => {
  test('대조: spy 가 이 환경에서 실제 변경을 잡는다', () => {
    const { s, sc } = makeSession();
    const changes: string[] = [];
    const dispose = spy((ev: any) => {
      if (['update', 'add', 'delete', 'splice'].includes(ev.type)) changes.push(ev.type);
    });
    s.extraPrompt = 'changed';
    sc.meta.set('k', 1);
    dispose();
    expect(changes.length).toBeGreaterThanOrEqual(2);
  });

  test('새 셋·보강된 칸이 세션·씬·프리셋·조각 라이브러리를 바꾸지 않는다(MobX spy + 직렬화 비교)', async () => {
    const { s } = makeSession();
    const before = JSON.stringify(s.toJSON());
    const globalBefore = JSON.stringify(Array.from(index.globalPieceService.library.entries()));
    const changes: string[] = [];
    const dispose = spy((ev: any) => {
      if (['update', 'add', 'delete', 'splice'].includes(ev.type)) changes.push(`${ev.type}:${ev.debugObjectName ?? ev.name}`);
    });
    try {
      await run('scene_list', {});
      await run('scene_list', { names: ['S'] });
      await run('scene_list', { type: 'inpaint', names: ['V'] });
      await run('preset_detail', {});
      await run('preset_detail', { workflow: 'SDImageGenEasy' });
      await run('piece_list', {});
      await run('scene_list', { names: ['S'], preview: true, limit: 10 });
      await run('scene_list', { type: 'inpaint', names: ['V'], preview: true });
      // A4 파트 6 — prompt_search(씬·변형 씬 사전 세팅·프로젝트 사전 세팅·조각 전부를 훑는 두 방식)
      await run('prompt_search', { query: 'a' });
      await run('prompt_search', { query: 'smile', match: 'tag' });
      await run('prompt_search', { query: '<style.main>', match: 'tag' });
    } finally {
      dispose();
    }
    expect(changes).toEqual([]);
    expect(JSON.stringify(s.toJSON())).toBe(before);
    expect(JSON.stringify(Array.from(index.globalPieceService.library.entries()))).toBe(globalBefore);
  });
});
