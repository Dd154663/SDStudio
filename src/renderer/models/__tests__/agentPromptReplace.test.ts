// AI 에이전트 A4 파트 7 — prompt_replace(모두 바꾸기)를 실제 객체(Session·Scene·InpaintScene·PromptPiece·워크플로 프리셋·PieceLibrary)·
// 실제 배선(agentRuntimeDeps)·실제 쓰기 실행기(agentWriteOps)·실제 되돌리기 서비스로 확인한다. 무거운 index.ts 는 mock(agentPromptSearch.test.ts 와 같은 방식).
//   · 두 일치 방식(부분 일치 / 태그 통째 — 장식 유지·다른 태그 안 건드림·밑줄과 공백·대소문자·주석 제외·{a|b}·artist:·조각 참조)
//   · 범위 좁히기(scope·type·scenes), dry_run 은 아무것도 안 바꿈, expected_matches 불일치 거부(지금 수)
//   · 생성 씬 + 변형 씬 + 사전 세팅 + 조각에 걸친 호출 = 되돌리기 1항목, 되돌리기 한 번에 전부 원래대로, 기록·알림
//   · 전부 아니면 전무(편집 창에 열린 씬·깔끔하게 못 바꾸는 모양), 계획 모드, 작성 방식 엄격 거부, 겹친 태그 알림, 칸 수 상한
//   · prompt_search 의 건수(고칠 수 있는 것) = prompt_replace 의 건수, 바꾼 뒤 다시 찾으면 0건, 새 개정 번호 = 읽기 도구의 번호
//   · 범위 밖(전역 조각·씬 이름·프로젝트 이름·해상도·이미지 필드)은 그대로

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
import { InpaintScene, PieceLibrary, PromptPiece, Scene, Session } from '../types';
import { PromptService } from '../PromptService';
import { WorkFlowService, WorkFlowCategoryFlag as WFF } from '../workflows/WorkFlowService';
import { SDI2IDef, SDImageGenDef, SDImageGenEasyDef, SDInpaintDef, SDMirrorDef } from '../workflows/SDWorkFlow';
import { GLOBAL_UNDO_SCOPE, UndoService } from '../undoService';
import { flushSceneFieldEdit } from '../sceneFieldUndo';
import { configurePieceUndo } from '../pieceUndo';
import { registerEditingScene, resetEditingScenesForTest } from '../sceneEditingRegistry';
import { agentRuntimeDeps } from '../agent/agentRuntime';
import { agentWriteOps } from '../agent/agentWriteRuntime';
import { AGENT_ACTIONS, AgentReadDeps, runAgentTool } from '../agent/agentReadTools';
import { callEndpointAction } from '../agent/agentEndpoint';
import { buildAgentConfirmText } from '../agent/agentConfirm';
import {
  ACROSS_RANDOM,
  CONFLICT_HEAD,
  COMMENT_INSIDE_TAG,
  DRY_RUN_NOTE,
  EXPECTED_MISMATCH_HEAD,
  fieldReplacerOf,
  NEED_EXPECTED_MATCHES,
  PROMPT_REPLACE_DESCRIPTION,
  PROMPT_REPLACE_FIELDS_MAX,
  TAG_REPLACEMENT_ONE_TAG,
} from '../agent/agentPromptReplace';
import { STYLE_REFUSED_HEAD } from '../agent/agentWriteShared';
import type { ActionKind, AgentWriteReadiness } from '../agent/agentActions';
import type { AgentActivityRecord } from '../agentActivity';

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

const lib = (name: string, pieces: [string, string][]) =>
  PieceLibrary.fromJSON({ version: 1, name, pieces: pieces.map(([n, p]) => ({ name: n, prompt: p })) });

function makeSession() {
  const s = new Session();
  s.name = '프로젝트';
  s.id = 'uuid-replace';
  const preset = svc.buildPreset('SDImageGen');
  preset.name = '기본';
  preset.frontPrompt = 'masterpiece, smile';
  preset.backPrompt = 'best quality';
  preset.characterPrompts = [{ id: 'c1', prompt: 'girl, smile', uc: 'bad hands', position: { x: 0.5, y: 0.5 }, enabled: true }];
  const other = svc.buildPreset('SDImageGen');
  other.name = '두번째';
  other.frontPrompt = 'smiley face';
  s.presets = new Map<string, any[]>([['SDImageGen', [preset, other]]]);
  s.presetShareds = new Map<string, any>([['SDImageGen', svc.buildShared('SDImageGen')]]);
  s.selectedWorkflow = { workflowType: 'SDImageGen', presetName: '기본' };
  s.extraPrompt = 'night, smile';
  s.library = new Map([
    ['style', lib('style', [['main', 'watercolor, smile'], ['main', 'smile hidden']])],
    ['hair', lib('hair', [['long', 'long hair']])],
  ]);
  const a = new Scene();
  a.name = 'A';
  a.resolution = 'portrait';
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
  s.addScene(a);
  s.addScene(b);
  const mirror = InpaintScene.fromJSON({
    type: 'inpaint',
    name: 'M',
    workflowType: 'SDMirror',
    resolution: 'portrait',
    slots: [[{ prompt: 'mid, smile', characterPrompts: [], id: 'm1', enabled: true }]],
    meta: {},
    imageMap: [],
    mains: [],
    preset: { ...svc.buildPreset('SDMirror').toJSON(), prompt: 'mid, smile', uc: 'smile bad', image: 'x.png' },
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
    ['pose', lib('pose', [['sit', 'smile, sitting']])],
  ]);
  appStateMock.curSession = s;
  return { s, a, b, mirror, single, preset, other };
}

/** 바뀌는지 볼 값 전부(이미지·해상도 포함)의 사본 — 같으면 아무것도 안 바뀐 것 */
function snapshot(s: Session) {
  return JSON.stringify({
    scenes: Array.from(s.scenes.values()).map((x) => x.toJSON()),
    inpaints: Array.from(s.inpaints.values()).map((x) => x.toJSON()),
    presets: Array.from(s.presets.entries()).map(([k, v]) => [k, v.map((p: any) => p.toJSON())]),
    shareds: Array.from(s.presetShareds.entries()).map(([k, v]) => [k, v.toJSON()]),
    extra: s.extraPrompt,
    library: Array.from(s.library.entries()).map(([k, v]) => [k, v.toJSON()]),
    global: Array.from((index.globalPieceService.library as Map<string, PieceLibrary>).entries()).map(([k, v]) => [k, v.toJSON()]),
    name: s.name,
  });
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

function depsWith(service: UndoService, activity?: (rec: AgentActivityRecord) => void): AgentReadDeps {
  return { ...agentRuntimeDeps(), writer: agentWriteOps({ service, ...(activity ? { activity } : {}) }) };
}

function call(deps: AgentReadDeps, name: string, args: unknown, mode: 'edit-auto' | 'plan' = 'edit-auto', promptStyle?: 'natural' | 'guided' | 'strict') {
  return callEndpointAction(
    AGENT_ACTIONS,
    name,
    args,
    { platform: 'desktop', deps, write: okWrite, ...(promptStyle ? { promptStyle } : {}) },
    mode,
    KINDS,
  );
}

const replace = (deps: AgentReadDeps, args: Record<string, unknown>, mode: 'edit-auto' | 'plan' = 'edit-auto') =>
  call(deps, 'prompt_replace', args, mode);

/** prompt_search 로 찾은 것 중 고칠 수 있는 것(tool 있음)의 횟수 합 */
async function editableMatches(deps: AgentReadDeps, args: Record<string, unknown>): Promise<number> {
  let offset = 0;
  let total = 0;
  for (;;) {
    const d = data(await runAgentTool('prompt_search' as any, { ...args, offset, limit: 100 }, deps));
    total += d.items.filter((it: any) => it.tool !== null).reduce((n: number, it: any) => n + it.count, 0);
    if (d.nextOffset === null) return total;
    offset = d.nextOffset;
  }
}

afterEach(() => {
  flushSceneFieldEdit();
  resetEditingScenesForTest();
  for (const k of Object.keys(mockDict)) delete mockDict[k];
});

describe('prompt_replace — 두 단계와 한 묶음', () => {
  test('dry_run: 아무것도 안 바꾸고 몇 곳·범위별 수·표본, 수는 prompt_search 의 고칠 수 있는 건수와 같음', async () => {
    const { s } = makeSession();
    const service = makeService();
    const deps = depsWith(service);
    const before = snapshot(s);
    const r = await replace(deps, { query: 'smile', replacement: 'grin', match: 'tag', dry_run: true });
    expect(r.isError).toBeFalsy();
    const d = data(r);
    expect(snapshot(s)).toBe(before);
    expect(service.entries(s).past).toHaveLength(0);
    expect(d).toMatchObject({ ok: true, preview: true, dryRun: true, note: DRY_RUN_NOTE, query: 'smile', replacement: 'grin', match: 'tag' });
    // A: 조각 글·조각 캐릭터·씬 캐릭터(Smile) / M: 첫 조각 / I: preset prompt / 사전 세팅: 기본 frontPrompt·캐릭터·추가 프롬프트 / 조각 style.main(앞 것)
    expect(d.matches).toBe(9);
    expect(d.matches).toBe(await editableMatches(deps, { query: 'smile', match: 'tag' }));
    expect(d.summary).toEqual({
      scenes: { places: 5, generation: 1, variant: 2 },
      presets: { places: 3, presets: 2 },
      pieces: { places: 1, pieces: 1 },
    });
    expect(d.samples[0]).toEqual({
      where: { kind: 'scene', type: 'scene', name: 'A', target: 'piece_prompt', column: 0, row: 0 },
      count: 1,
      before: '1girl, smile',
      after: '1girl, grin',
    });
    expect(d.next).toContain('expected_matches: 9');
    // 전역 조각(global smile 은 tag 로는 아님 — smile, sitting 의 smile)은 세기만
    expect(d.notReplaced).toMatchObject({ places: 1, fields: 1 });
  });

  test('생성 씬 + 변형 씬 + 사전 세팅 + 조각에 걸친 실제 호출 = 되돌리기 1항목, 되돌리기 한 번에 전부 원래대로, 기록·알림', async () => {
    const { s, a, mirror, single, preset } = makeSession();
    const service = makeService();
    const recs: AgentActivityRecord[] = [];
    const deps = depsWith(service, (rec) => recs.push(rec));
    const before = snapshot(s);
    const r = await replace(deps, { query: 'smile', replacement: 'grin', match: 'tag', expected_matches: 9 });
    expect(r.isError).toBeFalsy();
    const d = data(r);
    expect(d.changedCount).toBe(9);
    expect(a.slots[0][0].prompt).toBe('1girl, grin');
    expect(a.slots[0][0].characterPrompts).toEqual(['waving, grin']);
    expect((a.sceneCharacterPrompts[0] as any).prompt).toBe('grin');
    expect(a.sceneUC).toBe('blurry, ##smile##'); // 주석 안은 tag 로 건드리지 않음
    expect(a.sceneCharacterUC).toBe('no smile'); // 다른 태그
    // 조합 변형의 첫 조각은 preset.prompt 와 이중 보관(scene_edit 와 같은 규칙)
    expect(mirror.slots[0][0].prompt).toBe('mid, grin');
    expect((mirror.preset as any).prompt).toBe('mid, grin');
    expect((mirror.preset as any).uc).toBe('smile bad');
    expect((single.preset as any).prompt).toBe('standing, grin');
    expect(preset.frontPrompt).toBe('masterpiece, grin');
    expect(preset.characterPrompts[0].prompt).toBe('girl, grin');
    expect(s.extraPrompt).toBe('night, grin');
    expect(s.library.get('style')!.pieces.map((p) => p.prompt)).toEqual(['watercolor, grin', 'smile hidden']);
    expect(index.globalPieceService.library.get('pose').pieces[0].prompt).toBe('smile, sitting');
    // 되돌리기: 프로젝트 스택 1항목, 전역 스택 0
    const label = '에이전트: 모두 바꾸기: smile → grin (9곳)';
    expect(service.entries(s).past.map((e) => e.label)).toEqual([label]);
    expect(service.entries(GLOBAL_UNDO_SCOPE).past).toHaveLength(0);
    expect(d.undo).toEqual({ label, note: expect.stringContaining('되돌리기') });
    // 기록·알림
    expect(recs).toHaveLength(1);
    expect(recs[0]).toMatchObject({ tool: 'prompt_replace', label, changedCount: 9 });
    expect(recs[0].targets).toEqual(expect.arrayContaining(['A', 'M', 'I', '기본', '<style.main>']));
    expect(recs[0].undoEntryId).toBe(service.entries(s).past[0].id);
    // 새 개정 번호 = 읽기 도구의 번호
    const rev = d.revisions;
    expect(rev.scenes.find((x: any) => x.name === 'A').revision).toBe(data(await runAgentTool('scene_list', { names: ['A'] }, deps)).items[0].revision);
    expect(rev.scenes.find((x: any) => x.name === 'M').revision).toBe(
      data(await runAgentTool('scene_list', { type: 'inpaint', names: ['M'] }, deps)).items[0].revision,
    );
    expect(rev.presets.find((x: any) => x.presetName === '기본').revision).toBe(data(await runAgentTool('preset_detail', {}, deps)).revision);
    const groups = data(await runAgentTool('piece_list', { scope: 'project', group: 'style' }, deps)).groups;
    expect(rev.pieceGroups).toEqual([{ group: 'style', revision: groups[0].revision }]);
    // 바꾼 뒤 다시 찾으면 0건(고칠 수 있는 것)
    expect(await editableMatches(deps, { query: 'smile', match: 'tag' })).toBe(0);
    // 같은 호출을 다시 부르면 수가 달라 거부(멱등)
    const again = await replace(deps, { query: 'smile', replacement: 'grin', match: 'tag', expected_matches: 9 });
    expect(again.isError).toBe(true);
    expect(data(again).currentMatches).toBe(0);
    // 되돌리기 한 번에 전부 원래대로
    await service.undo(s);
    expect(snapshot(s)).toBe(before);
  });

  test('expected_matches 가 지금 수와 다르면 아무것도 바꾸지 않고 지금 수를 답함, 없으면 입력 오류', async () => {
    const { s } = makeSession();
    const service = makeService();
    const deps = depsWith(service);
    const before = snapshot(s);
    const r = await replace(deps, { query: 'smile', replacement: 'grin', match: 'tag', expected_matches: 8 });
    expect(r.isError).toBe(true);
    expect(text(r)).toContain(EXPECTED_MISMATCH_HEAD);
    expect(text(r)).toContain('지금 바꿀 곳은 9곳');
    expect(data(r)).toMatchObject({ ok: false, changed: false, currentMatches: 9 });
    expect(snapshot(s)).toBe(before);
    const none = await replace(deps, { query: 'smile', replacement: 'grin' });
    expect(none.isError).toBe(true);
    expect(text(none)).toBe(NEED_EXPECTED_MATCHES);
    expect(service.entries(s).past).toHaveLength(0);
  });

  test('계획 모드: dry_run 이 아니어도 미리보기만(preview: true), 바뀌지 않음', async () => {
    const { s } = makeSession();
    const service = makeService();
    const deps = depsWith(service);
    const before = snapshot(s);
    const r = await replace(deps, { query: 'smile', replacement: 'grin', match: 'tag', expected_matches: 9 }, 'plan');
    expect(r.isError).toBeFalsy();
    expect(data(r)).toMatchObject({ preview: true, matches: 9 });
    expect(data(r).dryRun).toBeUndefined();
    expect(snapshot(s)).toBe(before);
    expect(service.entries(s).past).toHaveLength(0);
  });

  test('바꿀 곳이 없으면 바꾸지 않고 기록도 없음(expected_matches 0)', async () => {
    const { s } = makeSession();
    const service = makeService();
    const deps = depsWith(service);
    const r = await replace(deps, { query: 'zzz', replacement: 'grin', expected_matches: 0 });
    expect(r.isError).toBeFalsy();
    expect(data(r)).toMatchObject({ changedCount: 0, undo: { label: null } });
    expect(service.entries(s).past).toHaveLength(0);
  });
});

describe('두 일치 방식의 바꾸는 규칙', () => {
  const tagRep = (txt: string, q: string, rep: string) => fieldReplacerOf(q, 'tag', rep)(txt);

  test('tag — 장식(가중치·괄호·공백·artist:)은 그대로, 알맹이만, 다른 태그·주석 안은 그대로', () => {
    const r = tagRep(
      '1.2::Smile::, {{smile}}, [ smile ], smiley face, artist:smile, ##smile##, cat smile, 2::a, smile::',
      'smile',
      'grin',
    );
    expect(r.problem).toBeUndefined();
    expect(r.text).toBe('1.2::grin::, {{grin}}, [ grin ], smiley face, artist:grin, ##smile##, cat smile, 2::a, grin::');
    expect(r.count).toBe(5);
    // artist: 로 찾으면 접두가 있는 것만, replacement 의 접두는 떼고 자리의 접두를 둠
    expect(tagRep('smile, Artist: smile', 'artist:smile', 'artist:grin').text).toBe('smile, Artist: grin');
    // 밑줄과 공백·대소문자를 같게 보고, 넣는 글은 준 그대로
    expect(tagRep('looking_at_viewer, Looking At Viewer', 'looking at viewer', 'looking_back').text).toBe('looking_back, looking_back');
    // 줄바꿈 구획
    expect(tagRep('smile\n{smile}', 'smile', 'grin').text).toBe('grin\n{grin}');
  });

  test('tag — {a|b} 무작위 묶음 안의 일치(찾기가 세는 방식과 같은 건수)', () => {
    const r = tagRep('{smile|cry}, {a, smile|b}, {{smile|smile, x}}, {cat|dog}', 'smile', 'grin');
    expect(r.text).toBe('{grin|cry}, {a, grin|b}, {{grin|grin, x}}, {cat|dog}');
    // 구획마다 한 번(찾기의 promptCheckTerms 와 같음) — 셋째 구획은 대안 둘에 있어도 1
    expect(r.count).toBe(3);
  });

  test('tag — 조각 참조', () => {
    const r = tagRep('<style.main>, {<style.main>}, ##<style.main>##, <style.mainx>', '<style.main>', '<style.alt>');
    expect(r.text).toBe('<style.alt>, {<style.alt>}, ##<style.main>##, <style.mainx>');
    expect(r.count).toBe(2);
  });

  test('tag — 깔끔하게 못 바꾸는 모양은 거부 사유(태그 안 주석·무작위 묶음 안팎에 걸친 일치)', () => {
    expect(tagRep('smi##x##le', 'smile', 'grin').problem).toBe(COMMENT_INSIDE_TAG('smi##x##le'));
    expect(tagRep('a, {smi|gr}le', 'smile', 'grin').problem).toBe(ACROSS_RANDOM(' {smi|gr}le'));
  });

  test('text — 부분 일치를 대소문자 무시로, 넣는 글은 준 그대로, 주석 안도', () => {
    const r = fieldReplacerOf('smile', 'text', 'grin')('Smile, smiley, ##smile##');
    expect(r.text).toBe('grin, griny, ##grin##');
    expect(r.count).toBe(3);
  });

  test('실제 칸에서 — tag 결과가 찾기의 건수와 같고 decorations 가 남음', async () => {
    const { s, a } = makeSession();
    a.sceneCharacterUC = '1.2::Smile::, {{smile}}, [smile], smiley face, artist:smile, ##smile##, {smile|cry}, {a, smile|b}';
    const service = makeService();
    const deps = depsWith(service);
    const args = { query: 'smile', match: 'tag', scope: 'scenes', type: 'scene' };
    const n = await editableMatches(deps, args);
    const dry = data(await replace(deps, { ...args, replacement: 'grin', dry_run: true }));
    expect(dry.matches).toBe(n);
    const r = await replace(deps, { ...args, replacement: 'grin', expected_matches: n });
    expect(r.isError).toBeFalsy();
    expect(a.sceneCharacterUC).toBe('1.2::grin::, {{grin}}, [grin], smiley face, artist:grin, ##smile##, {grin|cry}, {a, grin|b}');
    expect(service.entries(s).past).toHaveLength(1);
  });

  test('실제 칸에서 — text 방식: 씬 네거티브의 주석 안·다른 태그 안도 바꿈, 건수 = 찾기', async () => {
    const { a } = makeSession();
    const service = makeService();
    const deps = depsWith(service);
    const args = { query: 'smile', scope: 'scenes', type: 'scene' };
    const n = await editableMatches(deps, args);
    expect(n).toBe(5); // 조각 글·조각 캐릭터·씬 네거티브(주석 안)·씬 캐릭터 Smile·공통 네거티브 no smile
    const r = await replace(deps, { ...args, replacement: 'grin', expected_matches: n });
    expect(r.isError).toBeFalsy();
    expect(a.sceneUC).toBe('blurry, ##grin##');
    expect(a.sceneCharacterUC).toBe('no grin');
    expect((a.sceneCharacterPrompts[0] as any).prompt).toBe('grin');
  });

  test('comments 입력(A4 파트 8) — fieldReplacerOf: 생략은 처음 값 그대로, true 면 tag 도 주석 안, false 면 text 도 주석 밖만', () => {
    const t = 'smile, ##smile, old##, Smile';
    expect(fieldReplacerOf('smile', 'tag', 'grin', false)(t)).toEqual(fieldReplacerOf('smile', 'tag', 'grin')(t));
    expect(fieldReplacerOf('smile', 'text', 'grin', true)(t)).toEqual(fieldReplacerOf('smile', 'text', 'grin')(t));
    expect(fieldReplacerOf('smile', 'tag', 'grin', true)(t).text).toBe('grin, ##grin, old##, grin');
    expect(fieldReplacerOf('smile', 'text', 'grin', false)(t).text).toBe('grin, ##smile, old##, grin');
  });

  test('comments 입력 — 실제 칸에서 dry_run 의 수 = prompt_search(같은 comments)의 고칠 수 있는 건수, 바꾼 뒤 다시 찾으면 0', async () => {
    const { a } = makeSession();
    a.sceneCharacterUC = 'smile, ##smile, old##, frown';
    const service = makeService();
    const deps = depsWith(service);
    const args = { query: 'smile', match: 'tag', scope: 'scenes', type: 'scene', comments: true };
    const n = await editableMatches(deps, args);
    const dry = data(await replace(deps, { ...args, replacement: 'grin', dry_run: true }));
    expect(dry.matches).toBe(n);
    const r = await replace(deps, { ...args, replacement: 'grin', expected_matches: n });
    expect(r.isError).toBeFalsy();
    expect(a.sceneCharacterUC).toBe('grin, ##grin, old##, frown');
    expect(await editableMatches(deps, args)).toBe(0);
    // 잘못된 값은 입력 오류
    const bad = await replace(deps, { query: 'smile', replacement: 'grin', dry_run: true, comments: 1 });
    expect(bad.isError).toBe(true);
  });

  test('깔끔하게 못 바꾸는 칸이 하나라도 있으면 전부 거부(전부 아니면 전무)', async () => {
    const { s, b } = makeSession();
    b.sceneUC = 'smi##x##le';
    const service = makeService();
    const deps = depsWith(service);
    const before = snapshot(s);
    const r = await replace(deps, { query: 'smile', replacement: 'grin', match: 'tag', dry_run: true });
    expect(r.isError).toBe(true);
    expect(text(r)).toContain('태그 안에 ##주석## 이 끼어 있어');
    expect(snapshot(s)).toBe(before);
  });
});

describe('범위', () => {
  test('scope·type·scenes 로 좁히기, 없는 씬 이름은 거부, scenes 와 다른 scope 는 입력 오류', async () => {
    const { s, a, single, preset } = makeSession();
    const service = makeService();
    const deps = depsWith(service);
    const presets = data(await replace(deps, { query: 'smile', replacement: 'grin', match: 'tag', scope: 'presets', dry_run: true }));
    expect(Object.keys(presets.summary)).toEqual(['presets']);
    expect(presets.matches).toBe(3);
    const inpaint = data(await replace(deps, { query: 'smile', replacement: 'grin', match: 'tag', type: 'inpaint', dry_run: true }));
    expect(inpaint.summary.scenes).toEqual({ places: 2, generation: 0, variant: 2 });
    // scenes = 그 씬만(scope 는 scenes 로 봄)
    const onlyA = await replace(deps, { query: 'smile', replacement: 'grin', match: 'tag', scenes: ['A'], expected_matches: 3 });
    expect(onlyA.isError).toBeFalsy();
    expect(Object.keys(data(onlyA).summary)).toEqual(['scenes']);
    expect(a.slots[0][0].prompt).toBe('1girl, grin');
    expect((single.preset as any).prompt).toBe('standing, smile');
    expect(preset.frontPrompt).toBe('masterpiece, smile');
    const missing = await replace(deps, { query: 'smile', replacement: 'grin', scenes: ['없음'], dry_run: true });
    expect(missing.isError).toBe(true);
    expect(text(missing)).toContain('「없음」');
    expect((await replace(deps, { query: 'smile', replacement: 'grin', scenes: ['A'], scope: 'presets', dry_run: true })).isError).toBe(true);
    expect(service.entries(s).past).toHaveLength(1);
  });

  test('범위 밖은 그대로 — 씬 이름·프로젝트 이름·전역 조각·해상도·이미지 필드·조각 이름', async () => {
    const { s, a, single } = makeSession();
    s.name = 'smile 프로젝트';
    const named = new Scene();
    named.name = 'smile';
    named.slots = [[piece('cat', 'n1')]];
    s.addScene(named);
    const service = makeService();
    const deps = depsWith(service);
    const n = (data(await replace(deps, { query: 'smile', replacement: 'grin', dry_run: true }))).matches;
    const r = await replace(deps, { query: 'smile', replacement: 'grin', expected_matches: n });
    expect(r.isError).toBeFalsy();
    expect(s.name).toBe('smile 프로젝트');
    expect(s.scenes.has('smile')).toBe(true);
    expect(s.scenes.get('smile')!.slots[0][0].prompt).toBe('cat');
    expect(a.resolution).toBe('portrait');
    expect((single.preset as any).image).toBe('y.png');
    expect(index.globalPieceService.library.get('style').pieces[0].prompt).toBe('global smile');
    expect(index.globalPieceService.library.get('pose').pieces[0].prompt).toBe('smile, sitting');
    expect(s.library.get('style')!.pieces.map((p) => p.name)).toEqual(['main', 'main']);
    // 가려진 같은 이름 조각은 그대로
    expect(s.library.get('style')!.pieces[1].prompt).toBe('smile hidden');
    expect(data(r).notReplaced.fields).toBe(3);
    expect(service.entries(GLOBAL_UNDO_SCOPE).past).toHaveLength(0);
  });

  test('한 호출의 칸 수 상한을 넘으면 범위를 좁히라는 거부', async () => {
    const { s } = makeSession();
    for (let i = 0; i <= PROMPT_REPLACE_FIELDS_MAX; i++) {
      const sc = new Scene();
      sc.name = `S${i}`;
      sc.slots = [[piece('smile', `s${i}`)]];
      s.addScene(sc);
    }
    const deps = depsWith(makeService());
    const r = await replace(deps, { query: 'smile', replacement: 'grin', match: 'tag', scope: 'scenes', dry_run: true });
    expect(r.isError).toBe(true);
    expect(text(r)).toContain(`상한(${PROMPT_REPLACE_FIELDS_MAX}칸)`);
  });
});

describe('사람과의 충돌·작성 방식·겹친 태그', () => {
  test('편집 창에 열린 씬이 대상에 있으면 전부 거부하고 걸린 대상을 모두 답함(dry_run 은 conflicts 로 알림)', async () => {
    const { s, a, single } = makeSession();
    const service = makeService();
    const deps = depsWith(service);
    const offA = registerEditingScene(a);
    const offI = registerEditingScene(single);
    const before = snapshot(s);
    const dry = data(await replace(deps, { query: 'smile', replacement: 'grin', match: 'tag', dry_run: true }));
    expect(dry.conflicts).toHaveLength(2);
    expect(dry.next).toContain('conflicts');
    const r = await replace(deps, { query: 'smile', replacement: 'grin', match: 'tag', expected_matches: 9 });
    expect(r.isError).toBe(true);
    expect(text(r)).toContain(CONFLICT_HEAD);
    expect(text(r)).toContain('「A」 씬의 편집 창');
    expect(text(r)).toContain('「I」 씬의 편집 창');
    expect(snapshot(s)).toBe(before);
    expect(service.entries(s).past).toHaveLength(0);
    offA();
    offI();
    // 대상이 아닌 씬의 편집 창은 상관없음
    const offB = registerEditingScene(s.scenes.get('B')!);
    expect((await replace(deps, { query: 'smile', replacement: 'grin', match: 'tag', expected_matches: 9 })).isError).toBeFalsy();
    offB();
  });

  test('작성 방식 엄격: 사전에 없는 replacement 면 전부 거부, 있으면 통과', async () => {
    const { s } = makeSession();
    const service = makeService();
    const deps = depsWith(service);
    const before = snapshot(s);
    const r = await call(deps, 'prompt_replace', { query: 'smile', replacement: 'grin', match: 'tag', expected_matches: 9 }, 'edit-auto', 'strict');
    expect(r.isError).toBe(true);
    expect(text(r)).toContain(STYLE_REFUSED_HEAD);
    expect(snapshot(s)).toBe(before);
    mockDict.grin = { word: 'grin', category: 0, freq: 10 };
    const ok = await call(deps, 'prompt_replace', { query: 'smile', replacement: 'grin', match: 'tag', expected_matches: 9 }, 'edit-auto', 'strict');
    expect(ok.isError).toBeFalsy();
  });

  test('바꾼 뒤 같은 태그가 한 칸에 겹친 곳을 알림(지우지 않음)', async () => {
    const { a } = makeSession();
    a.slots[0][0].prompt = '1girl, smile, grin';
    const deps = depsWith(makeService());
    const r = await replace(deps, { query: 'smile', replacement: 'grin', match: 'tag', scenes: ['A'], expected_matches: 3 });
    expect(r.isError).toBeFalsy();
    expect(a.slots[0][0].prompt).toBe('1girl, grin, grin');
    expect(data(r).duplicates).toEqual([
      { where: { kind: 'scene', type: 'scene', name: 'A', target: 'piece_prompt', column: 0, row: 0 }, tag: 'grin', count: 2 },
    ]);
  });
});

describe('입력·설명·확인 창 글', () => {
  test('replacement 검사 — 비움·tag 의 쉼표·장식·같은 말', async () => {
    makeSession();
    const deps = depsWith(makeService());
    const bad = async (args: Record<string, unknown>) => text(await replace(deps, { query: 'smile', dry_run: true, ...args }));
    expect(await bad({ replacement: '' })).toContain('replacement');
    expect(await bad({ replacement: '   ' })).toContain('비울 수 없습니다');
    expect(await bad({ replacement: 'a, b', match: 'tag' })).toBe(TAG_REPLACEMENT_ONE_TAG);
    expect(await bad({ replacement: '{grin}', match: 'tag' })).toBe(TAG_REPLACEMENT_ONE_TAG);
    expect(await bad({ replacement: '1.2::grin::', match: 'tag' })).toBe(TAG_REPLACEMENT_ONE_TAG);
    expect(await bad({ replacement: 'smile' })).toContain('같습니다');
    // text 방식은 쉼표가 든 말도 받는다
    expect((await replace(deps, { query: 'smile', replacement: 'grin, blush', dry_run: true })).isError).toBeFalsy();
  });

  test('설명 — 범위·두 방식·두 단계·못 바꾸는 것(전부 아니면 전무·되돌리기·권한 모드는 서버 안내문)', () => {
    const d = PROMPT_REPLACE_DESCRIPTION;
    for (const phrase of [
      '씬·프로젝트 사전 세팅·프로젝트 조각에서',
      '장식은 두고 이름만(replacement 는 태그 하나)',
      '지우기는 못 함',
      'dry_run: true',
      'expected_matches',
      '전역 조각·글로벌 프리셋 제외',
      'scenes = 그 씬들만',
    ]) {
      expect(d).toContain(phrase);
    }
    // 2026-12-04 도구 설명 다이어트 — 전부 아니면 전무·새 revision·권한 모드·preview·되돌리기 같은 공통 규칙은 서버 안내문에 한 번만 둔다
    expect(AGENT_SERVER_INSTRUCTIONS).toContain('prompt_replace replaces a word or tag everywhere at once (call it with dry_run first, then with expected_matches)');
    expect(AGENT_SERVER_INSTRUCTIONS).toContain('all or nothing');
    expect(AGENT_SERVER_INSTRUCTIONS).toContain('reverted with one undo in SDStudio');
    expect(AGENT_SERVER_INSTRUCTIONS).toContain('no tool can change it');
    expect(AGENT_ACTIONS.find('prompt_replace')!.description).toBe(d);
  });

  test('확인 창 글 — 무엇을 무엇으로·몇 곳·범위별 수와 표본', async () => {
    makeSession();
    const deps = depsWith(makeService());
    const p = data(await replace(deps, { query: 'smile', replacement: 'grin', match: 'tag', dry_run: true }));
    const t = buildAgentConfirmText({ tool: 'prompt_replace', summary: '요약', preview: p, seconds: 45 });
    expect(t).toContain('「smile」 → 「grin」 모두 바꾸기(태그 통째) — 9곳: 생성 씬 1개·변형 씬 2개·사전 세팅 2개·조각 1개');
    expect(t).toContain('· 「A」 1번째 열 1번째 조각 — 「smile」 → 「grin」');
    expect(t).toContain('외');
  });
});
