// AI 에이전트 A4 파트 6 — prompt_search(프롬프트 찾기, 읽기 전용)를 실제 객체(Session·Scene·InpaintScene·PromptPiece·워크플로 프리셋·
// PieceLibrary)·실제 배선(agentRuntimeDeps)·실제 쓰기 실행기(agentWriteOps)로 확인한다. 무거운 index.ts 는 mock(agentPieceEdit.test.ts 와 같은 방식).
//   · 범위별 찾기(씬·변형 씬·사전 세팅·조각)와 요약, 두 일치 방식(부분 일치 대 구획 통째 — 장식·밑줄/공백·대소문자·작가 접두),
//     주석, 조각 참조, 여러 번 나오는 칸, 쪽 나누기·크기 상한, 없는 프로젝트·빈 결과·입력 오류
//   · 찾은 자리·번호를 그대로 쓰기 도구(scene_prompt_edit·preset_edit·piece_edit)에 넣으면 고쳐진다(왕복)
//   · 찾는 범위 = scene_prompt_edit 가 고칠 수 있는 칸(target 목록에서 자동으로 — 덮음·넘침 양쪽)
//   · 읽기 전용(MobX spy 변경 0·직렬화 비교), 개정 번호는 이번 쪽에 나온 대상만

const mockDict: Record<string, any> = {};
jest.mock('..', () => ({
  isMobile: false,
  backend: {
    lookupTag: async (w: string) => mockDict[w],
    getConfig: async () => ({}),
    searchTags: async () => [],
    queryProjectLock: jest.fn(async () => ({ locked: true, mine: true })),
  },
  gameService: { getOutputs: () => [] },
  imageService: {},
  taskQueueService: {},
  promptService: {},
  globalPieceService: { library: new Map() },
  workFlowService: {},
  sessionService: {
    isMirror: jest.fn(() => false),
    flushAllNow: jest.fn(async () => {}),
    reloadPieceLibraryDB: jest.fn(async () => {}),
    entries: new Map(),
  },
}));
jest.mock('../AppService', () => ({ appState: { curSession: undefined } }));
jest.mock('../ImageService', () => ({ dataUriToBase64: (d: string) => d.split(',')[1] }));
jest.mock('../appStateRef', () => ({ getAppState: () => ({ pushMessage: () => {} }) }));

import { AGENT_SERVER_INSTRUCTIONS } from '../../../main/agent/mcpProtocol';
import { spy } from 'mobx';
import { InpaintScene, PieceLibrary, PromptPiece, Scene, Session } from '../types';
import { PromptService } from '../PromptService';
import { WorkFlowService, WorkFlowCategoryFlag as WFF } from '../workflows/WorkFlowService';
import { SDI2IDef, SDImageGenDef, SDImageGenEasyDef, SDInpaintDef, SDMirrorDef } from '../workflows/SDWorkFlow';
import { UndoService } from '../undoService';
import { flushSceneFieldEdit } from '../sceneFieldUndo';
import { configurePieceUndo } from '../pieceUndo';
import { agentRuntimeDeps } from '../agent/agentRuntime';
import { agentWriteOps } from '../agent/agentWriteRuntime';
import { AGENT_ACTIONS, AgentReadDeps, runAgentTool } from '../agent/agentReadTools';
import { callEndpointAction } from '../agent/agentEndpoint';
import { SCENE_EDIT_TARGETS } from '../agent/agentSceneEdit';
import * as revisionModule from '../agent/agentRevision';
import {
  PROMPT_SEARCH_DESCRIPTION,
  PROMPT_SEARCH_EMPTY_NOTE,
  PROMPT_SEARCH_NOTE,
  TAG_QUERY_NOT_TAG,
  TAG_QUERY_ONE_SEGMENT,
  contextOf,
} from '../agent/agentPromptSearch';
import { AGENT_RESULT_MAX_BYTES } from '../agent/agentToolDefs';
import type { ActionKind, AgentWriteReadiness } from '../agent/agentActions';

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
configurePieceUndo({ globalLibrary: () => index.globalPieceService.library, onRestored: () => {}, onGlobalRestored: () => {} });

const KINDS: ActionKind[] = ['read', 'edit'];
const okWrite: AgentWriteReadiness = { projectOpen: true, readOnlyMirror: false, lockMine: true, resourceBusy: false, editingScenes: [] };

const data = (r: any) => r.structuredContent as any;
const text = (r: any) => r.content?.[0]?.text as string;

const piece = (prompt: string, id: string, characterPrompts: string[] = []) =>
  PromptPiece.fromJSON({ prompt, characterPrompts, enabled: true, id } as any);

const lib = (name: string, pieces: [string, string, boolean?][]) =>
  PieceLibrary.fromJSON({ version: 1, name, pieces: pieces.map(([n, p, m]) => ({ name: n, prompt: p, ...(m !== undefined ? { multi: m } : {}) })) });

function makeSession() {
  const s = new Session();
  s.name = '프로젝트';
  s.id = 'uuid-search';
  const preset = svc.buildPreset('SDImageGen');
  preset.name = '기본';
  preset.frontPrompt = 'masterpiece, smile';
  preset.backPrompt = 'best quality';
  preset.uc = 'lowres';
  preset.characterPrompts = [{ id: 'c1', prompt: 'girl, smile', uc: 'bad hands', position: { x: 0.5, y: 0.5 }, enabled: true }];
  const other = svc.buildPreset('SDImageGen');
  other.name = '두번째';
  other.frontPrompt = 'smiley face';
  const easy = svc.buildPreset('SDImageGenEasy');
  easy.name = '이지';
  const easyShared = svc.buildShared('SDImageGenEasy');
  easyShared.characterPrompt = 'smile girl';
  s.presets = new Map<string, any[]>([
    ['SDImageGen', [preset, other]],
    ['SDImageGenEasy', [easy]],
  ]);
  s.presetShareds = new Map<string, any>([
    ['SDImageGen', svc.buildShared('SDImageGen')],
    ['SDImageGenEasy', easyShared],
  ]);
  s.selectedWorkflow = { workflowType: 'SDImageGen', presetName: '기본' };
  s.extraPrompt = 'night, smile';
  s.library = new Map([
    ['style', lib('style', [['main', 'watercolor, smile'], ['main', 'smile hidden']])],
    ['hair', lib('hair', [['long', 'long hair']])],
  ]);
  const a = new Scene();
  a.name = 'A';
  a.slots = [
    [piece('1girl, smile', 'a1', ['waving, smile']), piece('cry', 'a2')],
    [piece('<style.main>, outdoors', 'a3')],
  ];
  a.sceneUC = 'blurry, ##smile##';
  a.sceneCharacterPrompts = [{ id: 'sc1', prompt: 'Smile', uc: 'frown', position: { x: 0.3, y: 0.5 }, enabled: true }] as any;
  a.sceneCharacterUC = 'no smile';
  const b = new Scene();
  b.name = 'B';
  b.slots = [[piece('standing', 'b1')]];
  const empty = new Scene();
  empty.name = 'E';
  empty.slots = [[]];
  s.addScene(a);
  s.addScene(b);
  s.addScene(empty);
  const mirror = InpaintScene.fromJSON({
    type: 'inpaint',
    name: 'M',
    workflowType: 'SDMirror',
    resolution: 'portrait',
    slots: [[{ prompt: 'mid smile', characterPrompts: [], id: 'm1', enabled: true }]],
    meta: {},
    imageMap: [],
    mains: [],
    preset: { ...svc.buildPreset('SDMirror').toJSON(), prompt: 'mid smile', uc: 'smile bad', image: 'x.png' },
  } as any)!;
  const single = InpaintScene.fromJSON({
    type: 'inpaint',
    name: 'I',
    workflowType: 'SDI2I',
    resolution: 'portrait',
    slots: [],
    meta: {},
    imageMap: [],
    mains: [],
    preset: { ...svc.buildPreset('SDI2I').toJSON(), prompt: 'standing, smile', uc: 'lowres', image: 'y.png' },
  } as any)!;
  s.inpaints = new Map([
    ['M', mirror],
    ['I', single],
  ]);
  index.globalPieceService.library = new Map([
    ['style', lib('style', [['main', 'global smile']])],
    ['pose', lib('pose', [['sit', 'smile sitting']])],
  ]);
  appStateMock.curSession = s;
  return { s, a, b, empty, mirror, single, preset, other, easyShared };
}

function makeService() {
  return new UndoService({
    curSession: () => appStateMock.curSession,
    isMirror: () => false,
    toast: jest.fn(),
    now: () => 1000,
    confirm: async () => true,
  });
}

const depsWith = (service: UndoService): AgentReadDeps => ({ ...agentRuntimeDeps(), writer: agentWriteOps({ service }) });

function call(deps: AgentReadDeps, name: string, args: unknown, mode: 'edit-auto' | 'plan' = 'edit-auto') {
  return callEndpointAction(AGENT_ACTIONS, name, args, { platform: 'desktop', deps, write: okWrite }, mode, KINDS);
}

const search = (args: unknown, deps: AgentReadDeps = agentRuntimeDeps()) => runAgentTool('prompt_search' as any, args, deps);

/** 결과 한 건의 자리를 짧은 글로(비교용) */
function spotKey(it: any): string {
  const w = it.where;
  if (w.kind === 'scene') {
    return ['scene', w.type, w.name, w.target, w.column, w.row, w.index, w.field].filter((x) => x !== undefined).join(':');
  }
  if (w.kind === 'preset') return ['preset', w.workflow, w.presetName, w.source, w.field, w.index, w.part].filter((x) => x !== undefined).join(':');
  return ['piece', w.scope, w.group, w.name].join(':');
}

async function allItems(args: Record<string, unknown>, deps?: AgentReadDeps): Promise<any[]> {
  const r = await search({ ...args, limit: 100 }, deps);
  expect(r.isError).toBeFalsy();
  return data(r).items;
}

afterEach(() => {
  flushSceneFieldEdit();
});

describe('prompt_search — 범위와 결과', () => {
  test("text(기본): 씬·변형 씬·사전 세팅·조각을 이 순서로, 자리는 쓰기 도구의 입력과 같은 말", async () => {
    makeSession();
    const r = await search({ query: 'smile', limit: 100 });
    expect(r.isError).toBeFalsy();
    const d = data(r);
    expect(d.items.map(spotKey)).toEqual([
      // 생성 씬 A — scene_prompt_edit target 순서(조각 글 → 조각 캐릭터 → 씬 네거티브 → 씬 캐릭터 글 → 공통 네거티브)
      'scene:scene:A:piece_prompt:0:0',
      'scene:scene:A:piece_character:0:0:0',
      'scene:scene:A:scene_negative',
      'scene:scene:A:character_prompt:0',
      'scene:scene:A:scene_character_negative',
      // 미러(조합 변형): 첫 조각(preset.prompt 와 이중 보관 — preset_field prompt 로는 안 나옴)과 네거티브
      'scene:inpaint:M:piece_prompt:0:0',
      'scene:inpaint:M:preset_field:uc',
      // 단일 프롬프트 I2I: preset_field prompt
      'scene:inpaint:I:preset_field:prompt',
      // 사전 세팅: 프리셋 값은 프리셋마다, 공용 값·추가 프롬프트는 그 작업 종류의 기본 대상에 한 번
      'preset:SDImageGen:기본:preset:frontPrompt',
      'preset:SDImageGen:기본:preset:characterPrompts:0:prompt',
      'preset:SDImageGen:두번째:preset:frontPrompt',
      'preset:SDImageGen:기본:session:extraPrompt',
      'preset:SDImageGenEasy:이지:shared:characterPrompt',
      // 조각: 프로젝트(가려진 같은 이름 포함) → 전역
      'piece:project:style:main',
      'piece:project:style:main',
      'piece:global:style:main',
      'piece:global:pose:sit',
    ]);
    expect(d.items.slice(0, 8).every((it: any) => it.tool === 'scene_prompt_edit')).toBe(true);
    expect(d.items.slice(8, 13).every((it: any) => it.tool === 'preset_edit')).toBe(true);
    expect(d.items.slice(13).map((it: any) => [it.tool, it.editable, it.shadowed ?? false])).toEqual([
      ['piece_edit', true, false],
      [null, false, true], // 같은 그룹의 뒤 같은 이름 — piece_edit 는 앞 것만 고침
      [null, false, true], // 전역(프로젝트 것에 가려짐)
      [null, false, false], // 전역 — 고칠 도구 없음
    ]);
    expect(d.items[13].where).toEqual({ kind: 'piece', scope: 'project', group: 'style', name: 'main', reference: '<style.main>' });
    expect(d.items[0].where).toEqual({ kind: 'scene', type: 'scene', name: 'A', target: 'piece_prompt', column: 0, row: 0 });
    expect(d.items[9].where).toEqual({
      kind: 'preset',
      workflow: 'SDImageGen',
      presetName: '기본',
      source: 'preset',
      field: 'characterPrompts',
      index: 0,
      part: 'prompt',
    });
    expect(d.items[9].label).toBe('캐릭터 프롬프트');
    // 요약: 범위별 결과 수와 「몇 개에서」
    expect(d.summary).toEqual({
      scenes: { results: 8, scenes: 3 },
      presets: { results: 5, presets: 4 }, // 기본·두번째·추가 프롬프트·이지 공용 값
      pieces: { results: 4, pieces: 4 },
      characterPresets: { results: 0, presets: 0 },
    });
    expect(d.total).toBe(17);
    expect(d.matches).toBe(17);
    expect(d.note).toBe(PROMPT_SEARCH_NOTE);
    // 주석 안: 씬 네거티브의 ##smile## 은 text 로 찾히고 표시된다
    expect(d.items[2].inComment).toBe(1);
    expect(d.items[2].context).toEqual({ before: 'blurry, ##', match: 'smile', after: '##' });
    // 대소문자 무시: 씬 캐릭터의 'Smile'
    expect(d.items[3].context.match).toBe('Smile');
  });

  test('같은 대상의 결과는 같은 revision(읽기 도구가 준 번호와 같음), 사전 세팅·조각 그룹도', async () => {
    makeSession();
    const deps = agentRuntimeDeps();
    const items = await allItems({ query: 'smile' }, deps);
    const sceneA = items.filter((it) => it.where.kind === 'scene' && it.where.name === 'A');
    expect(new Set(sceneA.map((it) => it.revision)).size).toBe(1);
    expect(sceneA[0].revision).toBe(data(await runAgentTool('scene_read', { names: ['A'] }, deps)).items[0].revision);
    const m = items.find((it) => it.where.name === 'M');
    expect(m.revision).toBe(data(await runAgentTool('scene_read', { type: 'inpaint', names: ['M'] }, deps)).items[0].revision);
    const second = items.find((it) => it.where.presetName === '두번째');
    expect(second.revision).toBe(data(await runAgentTool('preset_read', { workflow: 'SDImageGen', name: '두번째' }, deps)).revision);
    const extra = items.find((it) => it.where.source === 'session');
    expect(extra.revision).toBe(data(await runAgentTool('preset_read', {}, deps)).revision);
    const projectStyle = items.find((it) => it.where.kind === 'piece' && it.where.scope === 'project');
    const groups = data(await runAgentTool('piece_list', { group: 'style' }, deps)).groups;
    expect(projectStyle.revision).toBe(groups.find((g: any) => g.scope === 'project').revision);
    const globalStyle = items.find((it) => it.where.kind === 'piece' && it.where.scope === 'global' && it.where.group === 'style');
    expect(globalStyle.revision).toBe(groups.find((g: any) => g.scope === 'global').revision);
  });

  test('scope·type으로 좁히기', async () => {
    makeSession();
    const scenes = data(await search({ query: 'smile', scope: 'scenes' }));
    expect(Object.keys(scenes.summary)).toEqual(['scenes']);
    expect(scenes.total).toBe(8);
    const inpaints = data(await search({ query: 'smile', type: 'inpaint' }));
    expect(inpaints.items.filter((it: any) => it.where.kind === 'scene').every((it: any) => it.where.type === 'inpaint')).toBe(true);
    expect(inpaints.summary.scenes).toEqual({ results: 3, scenes: 2 });
    expect(inpaints.summary.presets.results).toBe(5); // type 은 씬 종류만 좁힘
    expect(data(await search({ query: 'smile', scope: 'presets' })).total).toBe(5);
    expect(data(await search({ query: 'smile', scope: 'pieces' })).items.map(spotKey)).toEqual([
      'piece:project:style:main',
      'piece:project:style:main',
      'piece:global:style:main',
      'piece:global:pose:sit',
    ]);
  });

  test('한 칸에 여러 번 = 횟수와 첫 곳의 문맥(짧게), text와 tag의 횟수 차이', async () => {
    const { a } = makeSession();
    a.sceneUC = `${'x'.repeat(50)}, smile, cat smile, SMILE, ${'y'.repeat(50)}`;
    const t = (await allItems({ query: 'smile', scope: 'scenes' })).find((it) => it.where.target === 'scene_negative');
    expect(t.count).toBe(3);
    expect(t.context).toEqual({ before: `…${'x'.repeat(28)}, `, match: 'smile', after: ', cat smile, SMILE, yyyyyyyyyy…' });
    const g = (await allItems({ query: 'smile', scope: 'scenes', match: 'tag' })).find((it) => it.where.target === 'scene_negative');
    expect(g.count).toBe(2); // 'cat smile' 은 다른 태그
    expect(g.context.match).toBe('smile');
    // 문맥은 칸 전체를 싣지 않는다
    expect(JSON.stringify(t.context).length).toBeLessThan(a.sceneUC.length);
  });

  test('contextOf — 앞뒤가 잘리지 않으면 … 없음', () => {
    expect(contextOf('a smile b', 2, 7)).toEqual({ before: 'a ', match: 'smile', after: ' b' });
  });
});

describe('두 일치 방식', () => {
  async function tagHits(fieldText: string, query: string, match: 'text' | 'tag' = 'tag') {
    const { a } = makeSession();
    a.sceneCharacterUC = fieldText;
    const items = await allItems({ query, match, scope: 'scenes', type: 'scene' });
    return items.find((it) => it.where.target === 'scene_character_negative')?.count ?? 0;
  }

  test('tag = 구획 하나가 통째로 같을 때 — 부분 일치는 안 걸림', async () => {
    expect(await tagHits('smiley face, smiles', 'smile')).toBe(0);
    expect(await tagHits('smiley face, smiles', 'smile', 'text')).toBe(2);
    expect(await tagHits('a, smile', 'smile')).toBe(1);
  });

  test('tag — 가중치·괄호·대소문자·밑줄과 공백을 같게', async () => {
    expect(await tagHits('1.2::Smile::, {{smile}}, [smile]', 'smile')).toBe(3);
    expect(await tagHits('looking_at_viewer', 'looking at viewer')).toBe(1);
    expect(await tagHits('looking at viewer', 'Looking_At_Viewer')).toBe(1);
    expect(await tagHits('looking  at viewer', '1.5::looking at viewer::')).toBe(1);
  });

  test('tag — artist: 로 찾으면 접두가 있는 구획만, 이름만 쓰면 접두와 무관', async () => {
    expect(await tagHits('artist:foo, foo', 'artist:foo')).toBe(1);
    expect(await tagHits('artist:foo, foo', 'foo')).toBe(2);
    expect(await tagHits('artist: Foo_Bar', 'artist:foo bar')).toBe(1);
  });

  test('주석 — text는 주석 안도 찾고 표시, tag는 주석을 걷은 구획만(생성에 쓰이는 것)', async () => {
    const { a } = makeSession();
    a.sceneCharacterUC = 'smile, ##smile, frown##, frown';
    const t = (await allItems({ query: 'smile', scope: 'scenes' })).find((it) => it.where.target === 'scene_character_negative');
    expect(t.count).toBe(2);
    expect(t.inComment).toBe(1);
    const g = (await allItems({ query: 'frown', match: 'tag', scope: 'scenes' })).find(
      (it) => it.where.target === 'scene_character_negative',
    );
    expect(g.count).toBe(1);
    expect(g.inComment).toBeUndefined();
    // 주석 안에만 있는 말은 tag 로 안 걸림
    a.sceneCharacterUC = 'frown, ##smile##';
    expect(
      (await allItems({ query: 'smile', match: 'tag', scope: 'scenes' })).some((it) => it.where.target === 'scene_character_negative'),
    ).toBe(false);
  });

  test('comments 입력(A4 파트 8) — 생략은 처음 값 그대로, true면 tag도 주석 안, false면 text도 주석 밖만', async () => {
    const { a } = makeSession();
    a.sceneCharacterUC = 'smile, ##smile, frown##, frown';
    const field = async (args: Record<string, unknown>) =>
      (await allItems({ scope: 'scenes', ...args })).find((it) => it.where.target === 'scene_character_negative');
    // 생략 = 명시한 처음 값과 같은 결과
    expect(await field({ query: 'smile' })).toEqual(await field({ query: 'smile', comments: true }));
    expect(await field({ query: 'frown', match: 'tag' })).toEqual(await field({ query: 'frown', match: 'tag', comments: false }));
    // text + false: 주석 안의 일치를 뺌(inComment 없음)
    const t = await field({ query: 'smile', comments: false });
    expect(t.count).toBe(1);
    expect(t.inComment).toBeUndefined();
    // tag + true: 주석 기호만 빼고 그 안의 구획도
    expect((await field({ query: 'frown', match: 'tag', comments: true })).count).toBe(2);
    expect((await field({ query: 'smile', match: 'tag', comments: true })).count).toBe(2);
    // 잘못된 값은 입력 오류
    const bad = await search({ query: 'smile', comments: 'yes' });
    expect(bad.isError).toBe(true);
    expect(text(bad)).toContain('comments');
  });

  test('tag의 문맥은 같은 글자가 앞의 다른 태그 안에 있어도 그 구획을 가리킨다', async () => {
    const { a } = makeSession();
    a.sceneCharacterUC = 'smiley face, ##smile##, smile';
    const g = (await allItems({ query: 'smile', match: 'tag', scope: 'scenes' })).find(
      (it) => it.where.target === 'scene_character_negative',
    );
    expect(g.count).toBe(1);
    expect(g.context).toEqual({ before: 'smiley face, ##smile##, ', match: 'smile', after: '' });
  });

  test('조각 참조 — text는 글자 그대로, tag는 참조만 있는 구획(장식은 벗김)', async () => {
    const { a, b } = makeSession();
    b.slots[0][0].prompt = '1.2::<style.main>::, <style.main2>';
    a.sceneCharacterUC = '<style.main> smile';
    const text = await allItems({ query: '<style.main>', scope: 'scenes' });
    expect(text.map(spotKey)).toEqual([
      'scene:scene:A:piece_prompt:1:0',
      'scene:scene:A:scene_character_negative',
      'scene:scene:B:piece_prompt:0:0',
    ]);
    const tag = await allItems({ query: '<style.main>', match: 'tag', scope: 'scenes' });
    expect(tag.map(spotKey)).toEqual(['scene:scene:A:piece_prompt:1:0', 'scene:scene:B:piece_prompt:0:0']);
    expect(tag[1].count).toBe(1);
    expect(tag[1].context.match).toBe('<style.main>');
    // 조각 참조는 tag 의 태그 단어로 보지 않는다(style.main 으로는 안 걸림)
    expect((await allItems({ query: 'style.main', match: 'tag', scope: 'scenes' })).length).toBe(0);
  });
});

describe('쪽 나누기·크기 상한·빈 결과·입력 오류', () => {
  test('offset·limit·nextOffset(scene_read와 같은 방식)', async () => {
    makeSession();
    const all = await allItems({ query: 'smile' });
    const first = data(await search({ query: 'smile', limit: 5 }));
    expect(first.items.map(spotKey)).toEqual(all.slice(0, 5).map(spotKey));
    expect(first.offset).toBe(0);
    expect(first.nextOffset).toBe(5);
    expect(first.total).toBe(17);
    const last = data(await search({ query: 'smile', offset: 15, limit: 5 }));
    expect(last.items.map(spotKey)).toEqual(all.slice(15).map(spotKey));
    expect(last.nextOffset).toBeNull();
    const beyond = data(await search({ query: 'smile', offset: 99 }));
    expect(beyond.items).toEqual([]);
    expect(beyond.nextOffset).toBeNull();
    expect(beyond.total).toBe(17);
  });

  test('count_only: 같은 집계를 주고 찾은 자리의 글은 싣지 않는다', async () => {
    makeSession();
    const full = data(await search({ query: 'smile' }));
    const counted = data(await search({ query: 'smile', count_only: true }));
    expect(counted).not.toHaveProperty('items');
    expect([counted.total, counted.matches, counted.summary]).toEqual([full.total, full.matches, full.summary]);
    expect((await search({ query: 'smile', count_only: true, limit: 5 })).isError).toBe(true);
  });

  test('결과가 상한을 넘으면 자르지 않고 limit을 줄이라는 오류', async () => {
    const { s } = makeSession();
    for (let i = 0; i < 100; i++) {
      const sc = new Scene();
      sc.name = `${String(i).padStart(3, '0')}-${'긴이름'.repeat(90)}`;
      sc.slots = [[piece('needle', `n${i}`)]];
      s.addScene(sc);
    }
    const big = await search({ query: 'needle', limit: 100 });
    expect(big.isError).toBe(true);
    expect(text(big)).toMatch(/limit을 \d+ 이하로 줄여 같은 offset\(0\)부터/);
    const ok = await search({ query: 'needle', limit: 20 });
    expect(ok.isError).toBeFalsy();
    expect(data(ok).total).toBe(100);
    expect(Buffer.byteLength(text(ok), 'utf8')).toBeLessThanOrEqual(AGENT_RESULT_MAX_BYTES);
  });

  test('빈 결과', async () => {
    makeSession();
    const d = data(await search({ query: '없는말' }));
    expect(d).toMatchObject({ total: 0, matches: 0, items: [], nextOffset: null, note: PROMPT_SEARCH_EMPTY_NOTE });
    expect(d.summary).toEqual({
      scenes: { results: 0, scenes: 0 },
      presets: { results: 0, presets: 0 },
      pieces: { results: 0, pieces: 0 },
      characterPresets: { results: 0, presets: 0 },
    });
  });

  test('없는 프로젝트·입력 오류', async () => {
    makeSession();
    const none = await runAgentTool('prompt_search' as any, { query: 'a' }, { ...agentRuntimeDeps(), getSession: () => undefined });
    expect(none.isError).toBe(true);
    expect(text(none)).toMatch(/열린 프로젝트가 없습니다/);
    for (const bad of [
      {},
      { query: '' },
      { query: '   ' },
      { query: 'x'.repeat(201) },
      { query: 'a', match: 'regex' },
      { query: 'a', scope: 'images' },
      { query: 'a', type: 'mirror' },
      { query: 'a', scope: 'presets', type: 'scene' },
      { query: 'a', limit: 0 },
      { query: 'a', limit: 101 },
      { query: 'a', offset: -1 },
      { query: 'a', other: 1 },
    ]) {
      expect({ bad, isError: (await search(bad)).isError }).toEqual({ bad, isError: true });
    }
    expect(text(await search({ query: 'smile, frown', match: 'tag' }))).toBe(TAG_QUERY_ONE_SEGMENT);
    expect(text(await search({ query: '{smile|frown}', match: 'tag' }))).toBe(TAG_QUERY_NOT_TAG);
    expect(text(await search({ query: '1.2::  ::', match: 'tag' }))).toBe(TAG_QUERY_NOT_TAG);
    // text 방식은 쉼표가 든 말도 글자 그대로
    expect((await search({ query: 'masterpiece, smile' })).isError).toBeFalsy();
    expect(data(await search({ query: 'masterpiece, smile' })).total).toBe(1);
  });
});

describe('찾는 범위 = scene_prompt_edit가 고칠 수 있는 칸(한 벌)', () => {
  test('target 목록에서 자동으로: 글 칸 target은 모두 덮이고(생성·변형 합쳐), 찾은 자리는 모두 scene_prompt_edit(계획 모드)가 받는다', async () => {
    const { s, a, mirror, single } = makeSession();
    // 모든 글 칸에 같은 표식
    const N = 'needle';
    a.slots = [[piece(N, 'x1', [N, N]), piece(N, 'x2')], [piece(N, 'x3', ['', N])]];
    a.sceneUC = N;
    a.sceneCharacterPrompts = [
      { id: 'k1', prompt: N, uc: N, position: { x: 0.5, y: 0.5 }, enabled: true },
      { id: 'k2', prompt: N, uc: N, position: { x: 0.5, y: 0.5 }, enabled: true },
    ] as any;
    a.sceneCharacterUC = N;
    mirror.slots = [[piece(N, 'm1', [N])], [piece(N, 'm2')]];
    mirror.preset.prompt = N; // 조합 변형의 중간 프롬프트 — 조각이 있으면 preset_field 로 못 고침 → 안 나와야 함
    mirror.preset.uc = N;
    mirror.preset.characterPrompts = [{ id: 'mc', prompt: N, uc: N, position: { x: 0.5, y: 0.5 }, enabled: true }];
    single.preset.prompt = N;
    single.preset.uc = N;
    single.slots = [[piece(N, 'i1')]]; // 단일 프롬프트 변형의 조각 — scene_prompt_edit 가 거부 → 안 나와야 함
    const service = makeService();
    const deps = depsWith(service);
    const items = await allItems({ query: N, scope: 'scenes' }, deps);
    const sceneItems = items.filter((it) => ['A', 'M', 'I'].includes(it.where.name));
    // 생성 씬 A: 조각 3 + 조각 캐릭터 3(빈 글 칸은 안 나옴) + 네거티브 + 씬 캐릭터 글 2·네거티브 2 + 공통 네거티브
    expect(sceneItems.filter((it) => it.where.name === 'A')).toHaveLength(12);
    // 미러: 조각 2 + 조각 캐릭터 1 + 캐릭터 글·네거티브 + preset_field uc (prompt 는 아님)
    expect(sceneItems.filter((it) => it.where.name === 'M').map(spotKey)).toEqual([
      'scene:inpaint:M:piece_prompt:0:0',
      'scene:inpaint:M:piece_prompt:1:0',
      'scene:inpaint:M:piece_character:0:0:0',
      'scene:inpaint:M:character_prompt:0',
      'scene:inpaint:M:character_negative:0',
      'scene:inpaint:M:preset_field:uc',
    ]);
    // 단일 I2I: preset_field prompt·uc (조각은 아님)
    expect(sceneItems.filter((it) => it.where.name === 'I').map(spotKey)).toEqual([
      'scene:inpaint:I:preset_field:prompt',
      'scene:inpaint:I:preset_field:uc',
    ]);
    // 덮음: 글 칸 target(켬끔 제외)은 모두 한 번 이상 나온다
    const textTargets = SCENE_EDIT_TARGETS.filter((t) => t !== 'piece_enabled');
    expect(Array.from(new Set(sceneItems.map((it) => it.where.target))).sort()).toEqual([...textTargets].sort());
    // 넘침 없음: 찾은 자리마다 scene_prompt_edit 계획 모드가 그 자리·번호를 그대로 받는다(고치지 않음)
    const before = JSON.stringify(s.toJSON());
    for (const it of sceneItems) {
      const { kind: _k, ...spot } = it.where;
      const r = await call(deps, 'scene_prompt_edit', { edits: [{ ...spot, revision: it.revision, text: 'changed' }] }, 'plan');
      expect({ spot: spotKey(it), isError: !!r.isError, before: data(r)?.changes?.[0]?.before }).toEqual({
        spot: spotKey(it),
        isError: false,
        before: N,
      });
    }
    expect(JSON.stringify(s.toJSON())).toBe(before);
  });

  test('빈 조합: 생성 씬([[]]·[])은 조각 자리가 없고, 조합 변형의 빈 조합은 preset.prompt를 첫 조각(0,0)으로', async () => {
    const { s, mirror, empty } = makeSession();
    empty.sceneUC = 'zz';
    mirror.slots = [];
    mirror.preset.prompt = 'zz mid';
    const items = await allItems({ query: 'zz', scope: 'scenes' });
    expect(items.map(spotKey)).toEqual(['scene:scene:E:scene_negative', 'scene:inpaint:M:piece_prompt:0:0']);
    expect(s.inpaints.get('M')!.slots).toEqual([]);
  });
});

describe('왕복 — 찾은 자리·번호를 그대로 쓰기 도구에', () => {
  test('씬 조각(scene_prompt_edit)', async () => {
    const { a } = makeSession();
    const deps = depsWith(makeService());
    const it = (await allItems({ query: '1girl', scope: 'scenes' }, deps))[0];
    expect(it.tool).toBe('scene_prompt_edit');
    const { kind: _k, ...spot } = it.where;
    const r = await call(deps, 'scene_prompt_edit', { edits: [{ ...spot, revision: it.revision, text: '1boy, smile' }] });
    expect(r.isError).toBeFalsy();
    expect(a.slots[0][0].prompt).toBe('1boy, smile');
    // 고친 뒤에는 옛 번호가 맞지 않는다(찾기를 다시 하면 새 번호)
    const again = await call(deps, 'scene_prompt_edit', { edits: [{ ...spot, revision: it.revision, text: 'x' }] });
    expect(again.isError).toBe(true);
  });

  test('씬 네거티브·변형 씬 사전 세팅 칸을 한 호출에(scene_prompt_edit)', async () => {
    const { a, single } = makeSession();
    const deps = depsWith(makeService());
    const items = await allItems({ query: 'smile', scope: 'scenes' }, deps);
    const neg = items.find((it) => it.where.name === 'A' && it.where.target === 'scene_negative');
    const field = items.find((it) => it.where.name === 'I');
    const edits = [neg, field].map((it) => {
      const { kind: _k, ...spot } = it.where;
      return { ...spot, revision: it.revision, text: 'replaced' };
    });
    const r = await call(deps, 'scene_prompt_edit', { edits });
    expect(r.isError).toBeFalsy();
    expect(a.sceneUC).toBe('replaced');
    expect(single.preset.prompt).toBe('replaced');
  });

  test('사전 세팅 칸(preset_edit) — 다른 프리셋의 값·캐릭터 프롬프트·추가 프롬프트', async () => {
    const { s, other, preset } = makeSession();
    const deps = depsWith(makeService());
    const items = await allItems({ query: 'smile', scope: 'presets' }, deps);
    const toPresetEdit = (it: any, newText: string) => ({
      workflow: it.where.workflow,
      ...(it.where.presetName !== null ? { name: it.where.presetName } : {}),
      revision: it.revision,
      edits: [
        {
          source: it.where.source,
          field: it.where.field,
          ...(it.where.index !== undefined ? { index: it.where.index, part: it.where.part } : {}),
          text: newText,
        },
      ],
    });
    const second = items.find((it) => it.where.presetName === '두번째');
    expect((await call(deps, 'preset_edit', toPresetEdit(second, 'smiling'))).isError).toBeFalsy();
    expect(other.frontPrompt).toBe('smiling');
    const chars = items.find((it) => it.where.field === 'characterPrompts');
    expect((await call(deps, 'preset_edit', toPresetEdit(chars, 'boy'))).isError).toBeFalsy();
    expect(preset.characterPrompts[0].prompt).toBe('boy');
    // 추가 프롬프트 — 번호는 같은 대상(기본)이라 위 고침 뒤 다시 찾아 새 번호로
    const extra = (await allItems({ query: 'smile', scope: 'presets' }, deps)).find((it) => it.where.source === 'session');
    expect((await call(deps, 'preset_edit', toPresetEdit(extra, 'day'))).isError).toBeFalsy();
    expect(s.extraPrompt).toBe('day');
  });

  test('프로젝트 조각(piece_edit) — 전역·가려진 조각은 tool이 null', async () => {
    const { s } = makeSession();
    const deps = depsWith(makeService());
    const items = await allItems({ query: 'smile', scope: 'pieces' }, deps);
    const it = items.find((x) => x.tool === 'piece_edit');
    const r = await call(deps, 'piece_edit', {
      ops: [{ op: 'edit_piece', group: it.where.group, name: it.where.name, text: 'oil painting', revision: it.revision }],
    });
    expect(r.isError).toBeFalsy();
    expect(s.library.get('style')!.pieces[0].prompt).toBe('oil painting');
    expect(s.library.get('style')!.pieces[1].prompt).toBe('smile hidden');
    expect(index.globalPieceService.library.get('style').pieces[0].prompt).toBe('global smile');
  });
});

describe('읽기 전용·비용', () => {
  test('세션·씬·변형 씬 사전 세팅·프리셋·조각·전역 조각을 바꾸지 않는다(MobX spy + 직렬화 비교)', async () => {
    const { s } = makeSession();
    const before = JSON.stringify(s.toJSON());
    const globalBefore = JSON.stringify(Array.from(index.globalPieceService.library.entries()));
    const changes: string[] = [];
    const dispose = spy((ev: any) => {
      if (['update', 'add', 'delete', 'splice'].includes(ev.type)) changes.push(`${ev.type}:${ev.debugObjectName ?? ev.name}`);
    });
    try {
      for (const match of ['text', 'tag']) {
        for (const scope of ['all', 'scenes', 'presets', 'pieces']) {
          await search({ query: 'smile', match, scope, limit: 100 });
        }
      }
      await search({ query: '<style.main>', match: 'tag' });
      await search({ query: 'mid', type: 'inpaint' });
    } finally {
      dispose();
    }
    expect(changes).toEqual([]);
    expect(JSON.stringify(s.toJSON())).toBe(before);
    expect(JSON.stringify(Array.from(index.globalPieceService.library.entries()))).toBe(globalBefore);
  });

  test('씬 80개·조각 수백 개 — 한 번 훑고, 개정 번호는 이번 쪽에 나온 씬만 계산', async () => {
    const { s } = makeSession();
    for (let i = 0; i < 80; i++) {
      const sc = new Scene();
      sc.name = `S${i}`;
      sc.slots = [[piece(`needle ${i}, a, b, c`, `p${i}a`), piece('other', `p${i}b`)], [piece('x', `p${i}c`)]];
      sc.sceneUC = 'needle';
      s.addScene(sc);
    }
    s.library = new Map(
      Array.from({ length: 10 }, (_, g) => [`g${g}`, lib(`g${g}`, Array.from({ length: 40 }, (_, k) => [`p${k}`, `needle ${k}`] as [string, string]))]),
    );
    const sceneRev = jest.spyOn(revisionModule, 'revisionOfScene');
    const groupRev = jest.spyOn(revisionModule, 'pieceGroupRevision');
    try {
      const started = Date.now();
      const d = data(await search({ query: 'needle', limit: 3 }));
      expect(Date.now() - started).toBeLessThan(3000);
      expect(d.total).toBe(160 + 400);
      expect(d.summary.scenes).toEqual({ results: 160, scenes: 80 });
      expect(d.summary.pieces).toEqual({ results: 400, pieces: 400 });
      // 쪽에 나온 결과 = S0 의 두 칸 + S1 의 첫 칸 → 씬 번호 두 번(같은 씬은 한 번)
      expect(sceneRev).toHaveBeenCalledTimes(2);
      expect(groupRev).not.toHaveBeenCalled();
      sceneRev.mockClear();
      const p = data(await search({ query: 'needle', scope: 'pieces', limit: 50 }));
      expect(p.items).toHaveLength(50);
      expect(groupRev).toHaveBeenCalledTimes(2); // g0(40개)·g1 — 그룹마다 한 번
      expect(sceneRev).not.toHaveBeenCalled();
    } finally {
      sceneRev.mockRestore();
      groupRev.mockRestore();
    }
  });
});

describe('설명', () => {
  test('범위·두 방식·쓰기 도구에 넣는 법·tag_search 와의 차이(쪽 나누기는 서버 안내문)', () => {
    const d = PROMPT_SEARCH_DESCRIPTION;
    expect(d).toContain('scope 생략 = 전부(씬·프로젝트 사전 세팅·조각·캐릭터 프리셋)');
    expect(d).toContain('text(기본) = 부분 일치');
    expect(d).toContain('tag = 쉼표로 나눈 구획이 통째로 같음');
    expect(d).toContain('tag_search');
    expect(d).toContain('where·revision은 쓰기 도구 입력에 그대로 사용');
    // 2026-12-04 도구 설명 다이어트 — 전부 아니면 전무·새 revision·권한 모드·preview·되돌리기 같은 공통 규칙은 서버 안내문에 한 번만 둔다
    expect(AGENT_SERVER_INSTRUCTIONS).toContain('- Read: project_overview, scene_read, preset_read, piece_list, tag_search, prompt_search');
    expect(AGENT_SERVER_INSTRUCTIONS).toContain('continue from nextOffset');
    expect(AGENT_SERVER_INSTRUCTIONS).toContain('Too big a result errors: use a smaller limit');
    // A4 파트 7 — 같은 말로 전부 바꾸는 길 안내
    expect(d).toContain('prompt_replace');
    expect(AGENT_ACTIONS.find('prompt_search')!.description).toBe(d);
  });
});
