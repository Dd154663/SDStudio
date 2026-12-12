// AI 에이전트 묶음 6 — preset_edit 의 characters(기본 캐릭터 목록 통째로 쓰기)를 실제 객체(Session·워크플로 프리셋)·실제 되돌리기 서비스·
// 실제 실행기 배선(agentWriteRuntime)으로 확인한다(agentPresetCharacterOrder.test.ts 와 같은 방식).
//   · 읽기의 characters 에 id·position 이 실리고, 읽은 그대로 돌려주면 바뀐 것 없음
//   · 추가(편집 칸 끝, 새 id)·빼기·순서(목록 순서 = 화면 순서)·켬끔·위치, 한 호출 = 1항목, 되돌리기 한 번에 처음과 같음
//   · 적용된 캐릭터 프리셋 항목(공용 설정)은 위치·순서만 — 빼기·글 고침은 거부(unapply 안내)
//   · 글 검사(엄격 모드의 모르는 태그) 거부, edits 의 캐릭터 칸·character_order 와 함께 쓰면 거부, 이지 모드 거부, V5 32개 상한
//   · 계획 모드 미리 보기(불변), 개정 번호 불일치 거부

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
    entries: new Map(),
  },
}));
jest.mock('../AppService', () => ({ appState: { curSession: undefined } }));
jest.mock('../ImageService', () => ({ dataUriToBase64: (d: string) => d.split(',')[1] }));
jest.mock('../appStateRef', () => ({ getAppState: () => ({ pushMessage: () => {} }) }));

import { Session } from '../types';
import { PromptService } from '../PromptService';
import { WorkFlowService, WorkFlowCategoryFlag as WFF } from '../workflows/WorkFlowService';
import { SDI2IDef, SDImageGenDef, SDImageGenEasyDef, SDInpaintDef, SDMirrorDef } from '../workflows/SDWorkFlow';
import { UndoService } from '../undoService';
import { flushSceneFieldEdit } from '../sceneFieldUndo';
import { getOrderedBaseCharacterPrompts } from '../sceneCharacterPrompts';
import { agentRuntimeDeps } from '../agent/agentRuntime';
import { agentWriteOps } from '../agent/agentWriteRuntime';
import { AGENT_ACTIONS, AgentReadDeps, runAgentTool } from '../agent/agentReadTools';
import { callEndpointAction } from '../agent/agentEndpoint';
import { buildAgentConfirmText } from '../agent/agentConfirm';
import { CHARACTERS_WITH_ORDER, V5_CHARACTERS_MAX } from '../agent/agentPresetEdit';
import { ALL_OR_NOTHING_HEAD, STYLE_REFUSED_HEAD } from '../agent/agentWriteShared';
import type { ActionKind, AgentWriteReadiness } from '../agent/agentActions';
import type { AgentPermissionMode } from '../agent/agentPermission';
import type { PromptStyleMode } from '../agent/promptStyleCheck';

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

const KINDS: ActionKind[] = ['read', 'edit'];
const okWrite: AgentWriteReadiness = { projectOpen: true, readOnlyMirror: false, lockMine: true, resourceBusy: false, editingScenes: [] };
const data = (r: any) => r.structuredContent as any;
const text = (r: any) => r.content?.[0]?.text as string;

function makeService() {
  return new UndoService({ curSession: () => appStateMock.curSession, isMirror: () => false, toast: jest.fn(), now: () => 1000, confirm: async () => true });
}

const ch = (id: string, prompt: string, extra: Record<string, unknown> = {}) => ({
  id,
  prompt,
  uc: '',
  position: { x: 0.5, y: 0.5 },
  enabled: true,
  ...extra,
});

/** 그림체 캐릭터 p1·p2, 공용(적용된 캐릭터 프리셋 「소년」) 캐릭터 s1 */
function makeSession() {
  const s = new Session();
  s.name = '프로젝트';
  s.id = 'uuid-preset-characters';
  const preset = svc.buildPreset('SDImageGen');
  preset.name = '기본';
  preset.frontPrompt = '1girl';
  preset.characterPrompts = [ch('p1', 'girl a'), ch('p2', 'girl b', { uc: 'bad' })];
  const shared = svc.buildShared('SDImageGen');
  shared.characterPrompts = [ch('s1', 'boy', { fromPreset: '소년' })];
  shared._appliedPresetName = '소년';
  const easy = svc.buildPreset('SDImageGenEasy');
  easy.name = '이지';
  s.presets = new Map<string, any[]>([
    ['SDImageGen', [preset]],
    ['SDImageGenEasy', [easy]],
  ]);
  s.presetShareds = new Map<string, any>([
    ['SDImageGen', shared],
    ['SDImageGenEasy', svc.buildShared('SDImageGenEasy')],
  ]);
  s.selectedWorkflow = { workflowType: 'SDImageGen', presetName: '기본' };
  appStateMock.curSession = s;
  return { s, preset, shared };
}

function depsWith(service: UndoService, extra: Partial<AgentReadDeps> = {}): AgentReadDeps {
  return { ...agentRuntimeDeps(), writer: agentWriteOps({ service }), ...extra };
}

function call(deps: AgentReadDeps, args: unknown, opts: { mode?: AgentPermissionMode; promptStyle?: PromptStyleMode } = {}) {
  return callEndpointAction(
    AGENT_ACTIONS,
    'preset_edit',
    args,
    { platform: 'desktop', deps, write: okWrite, ...(opts.promptStyle ? { promptStyle: opts.promptStyle } : {}) },
    opts.mode ?? 'edit-auto',
    KINDS,
  );
}

async function detail(deps: AgentReadDeps, args: Record<string, unknown> = {}) {
  return data(await runAgentTool('preset_read', args, deps));
}

/** 읽기의 기본 캐릭터 전부를 화면 순서(order)로 — characters 에 그대로 넣을 수 있는 모양 */
async function readCharacters(deps: AgentReadDeps): Promise<any[]> {
  const d = await detail(deps);
  return d.prompts
    .filter((p: any) => p.field === 'characterPrompts')
    .flatMap((p: any) => p.characters.map((c: any) => ({ ...c, source: p.source })))
    .sort((a: any, b: any) => a.order - b.order);
}

const plain = (x: unknown) => JSON.parse(JSON.stringify(x));

beforeEach(() => {
  index.sessionService.flushAllNow.mockClear();
  index.sessionService.entries = new Map();
});
afterEach(() => {
  flushSceneFieldEdit();
});

describe('preset_read — 캐릭터 id·position', () => {
  test('characters에 id·position이 실리고, 읽은 그대로 돌려주면 바뀐 것 없음(기록 없음)', async () => {
    const service = makeService();
    const deps = depsWith(service);
    const { s } = makeSession();
    const list = await readCharacters(deps);
    expect(list.map((c) => [c.source, c.id, c.position])).toEqual([
      ['preset', 'p1', { x: 0.5, y: 0.5 }],
      ['preset', 'p2', { x: 0.5, y: 0.5 }],
      ['shared', 's1', { x: 0.5, y: 0.5 }],
    ]);
    const before = JSON.stringify(s.toJSON());
    const r = await call(deps, { revision: (await detail(deps)).revision, characters: list });
    expect(r.isError).toBeFalsy();
    expect(data(r).changedCount).toBe(0);
    expect(data(r).characters).toMatchObject({ changed: false, added: 0, removed: 0, edited: 0, reordered: false });
    expect(JSON.stringify(s.toJSON())).toBe(before);
    expect(service.entries(s).past).toHaveLength(0);
  });
});

describe('preset_edit — characters', () => {
  test('추가·빼기·켬끔·위치: 새 항목은 그림체 배열 끝(새 id), 한 호출 = 1항목, 되돌리기 한 번에 처음과 같음', async () => {
    const service = makeService();
    const deps = depsWith(service);
    const { s, preset, shared } = makeSession();
    const before = JSON.stringify(s.toJSON());
    const [p1, , s1] = await readCharacters(deps);
    const r = await call(deps, {
      revision: (await detail(deps)).revision,
      characters: [
        { ...p1, enabled: false, position: { x: 0.2, y: 0.8 } },
        { prompt: 'girl c', uc: 'lowres' },
        s1,
      ],
    });
    expect(r.isError).toBeFalsy();
    expect(preset.characterPrompts).toHaveLength(2);
    expect(preset.characterPrompts[0]).toMatchObject({ id: 'p1', prompt: 'girl a', enabled: false, position: { x: 0.2, y: 0.8 } });
    expect(preset.characterPrompts[1]).toMatchObject({ prompt: 'girl c', uc: 'lowres', enabled: true, position: { x: 0.5, y: 0.5 } });
    expect(typeof preset.characterPrompts[1].id).toBe('string');
    expect(preset.characterPrompts[1].id).not.toBe('p2');
    // 공용 설정(적용된 캐릭터 프리셋)은 그대로
    expect(plain(shared.characterPrompts)).toEqual([ch('s1', 'boy', { fromPreset: '소년' })]);
    // 화면 순서 = 목록 순서(order 를 새로 매기지 않아도 같음)
    expect(getOrderedBaseCharacterPrompts(preset, shared).map((c) => c.prompt)).toEqual(['girl a', 'girl c', 'boy']);
    const d = data(r);
    expect(d.changedCount).toBe(1);
    expect(d.characters).toMatchObject({ changed: true, count: 3, added: 1, removed: 1, edited: 1, reordered: false });
    expect(d.preset.revision).toBe((await detail(deps)).revision);
    expect(service.entries(s).past).toHaveLength(1);
    await service.undo(s);
    expect(JSON.stringify(s.toJSON())).toBe(before);
  });

  test('순서: 목록 순서가 화면 순서 — 적용된 항목을 맨 앞으로 옮기면 항목마다 order, 적용된 항목의 위치도 고침', async () => {
    const service = makeService();
    const deps = depsWith(service);
    const { s, preset, shared } = makeSession();
    const [p1, p2, s1] = await readCharacters(deps);
    const r = await call(deps, {
      revision: (await detail(deps)).revision,
      characters: [{ ...s1, position: { x: 0.1, y: 0.1 } }, p2, p1],
    });
    expect(r.isError).toBeFalsy();
    expect(getOrderedBaseCharacterPrompts(preset, shared).map((c) => c.prompt)).toEqual(['boy', 'girl b', 'girl a']);
    expect(shared.characterPrompts[0]).toMatchObject({ id: 's1', fromPreset: '소년', order: 0, position: { x: 0.1, y: 0.1 } });
    // 그림체 배열 차례는 그대로(order 만)
    expect(preset.characterPrompts.map((c: any) => [c.id, c.order])).toEqual([
      ['p1', 2],
      ['p2', 1],
    ]);
    expect(data(r).characters).toMatchObject({ changed: true, reordered: true, added: 0, removed: 0 });
    expect(service.entries(s).past).toHaveLength(1);
    expect((await readCharacters(deps)).map((c) => c.prompt)).toEqual(['boy', 'girl b', 'girl a']);
  });

  test('적용된 캐릭터 프리셋 항목: 빼기·글 고침·켬끔은 거부(unapply 안내), 아무것도 바꾸지 않음', async () => {
    const service = makeService();
    const deps = depsWith(service);
    const { s } = makeSession();
    const before = JSON.stringify(s.toJSON());
    const [p1, p2, s1] = await readCharacters(deps);
    const rev = (await detail(deps)).revision;
    const drop = await call(deps, { revision: rev, characters: [p1, p2] });
    expect(drop.isError).toBe(true);
    expect(text(drop)).toContain(ALL_OR_NOTHING_HEAD);
    expect(text(drop)).toContain('캐릭터 프리셋 「소년」로 들어온 캐릭터는 이 칸에서 빼지 않습니다');
    expect(text(drop)).toContain('unapply');
    const edit = await call(deps, { revision: rev, characters: [p1, p2, { ...s1, prompt: 'man' }] });
    expect(edit.isError).toBe(true);
    expect(text(edit)).toContain('글·네거티브·켬끔은 이 칸에서 편집하지 않습니다');
    const off = await call(deps, { revision: rev, characters: [p1, p2, { ...s1, enabled: false }] });
    expect(off.isError).toBe(true);
    expect(JSON.stringify(s.toJSON())).toBe(before);
    expect(service.entries(s).past).toHaveLength(0);
  });

  test('빈 목록은 적용된 항목이 없을 때 편집 칸 전부 빼기', async () => {
    const service = makeService();
    const deps = depsWith(service);
    const { s, preset, shared } = makeSession();
    shared.characterPrompts = [];
    const r = await call(deps, { revision: (await detail(deps)).revision, characters: [] });
    expect(r.isError).toBeFalsy();
    expect(preset.characterPrompts).toEqual([]);
    expect(data(r).characters).toMatchObject({ changed: true, removed: 2 });
    expect(service.entries(s).past).toHaveLength(1);
  });

  test('글 검사: 엄격 모드에서 새 글의 모르는 태그는 거부, 아는 태그는 통과', async () => {
    const service = makeService();
    const deps = depsWith(service);
    const { s, preset } = makeSession();
    mockDict['smile'] = { word: 'smile', category: 0, redirect: 'null' };
    const list = await readCharacters(deps);
    const rev = (await detail(deps)).revision;
    const bad = await call(deps, { revision: rev, characters: list.concat([{ prompt: 'smile, made up tag' }]) }, { promptStyle: 'strict' });
    expect(bad.isError).toBe(true);
    expect(text(bad).startsWith(STYLE_REFUSED_HEAD)).toBe(true);
    expect(data(bad).styleCheck.unknown).toEqual([{ field: 'preset:캐릭터 프롬프트 캐릭터 3', text: 'made up tag' }]);
    expect(preset.characterPrompts).toHaveLength(2);
    const ok = await call(deps, { revision: rev, characters: list.concat([{ prompt: 'smile' }]) }, { promptStyle: 'strict' });
    expect(ok.isError).toBeFalsy();
    expect(preset.characterPrompts).toHaveLength(3);
    expect(service.entries(s).past).toHaveLength(1);
  });

  test('함께 쓰면 거부: character_order, edits의 캐릭터 칸 — 다른 글 칸 edits는 함께 1항목', async () => {
    const service = makeService();
    const deps = depsWith(service);
    const { s, preset } = makeSession();
    const list = await readCharacters(deps);
    const rev = (await detail(deps)).revision;
    const withOrder = await call(deps, {
      revision: rev,
      characters: list,
      character_order: [
        { source: 'preset', index: 0 },
        { source: 'preset', index: 1 },
        { source: 'shared', index: 0 },
      ],
    });
    expect(withOrder.isError).toBe(true);
    expect(text(withOrder)).toContain(CHARACTERS_WITH_ORDER);
    const withEdit = await call(deps, {
      revision: rev,
      characters: list,
      edits: [{ source: 'preset', field: 'characterPrompts', index: 0, text: 'x' }],
    });
    expect(withEdit.isError).toBe(true);
    expect(text(withEdit)).toContain('edits[0]: characters와 함께 쓰면');
    const both = await call(deps, {
      revision: rev,
      characters: list.slice(1),
      edits: [{ source: 'preset', field: 'frontPrompt', text: '2girls' }],
    });
    expect(both.isError).toBeFalsy();
    expect(preset.frontPrompt).toBe('2girls');
    expect(preset.characterPrompts.map((c: any) => c.id)).toEqual(['p2']);
    expect(data(both).changedCount).toBe(2);
    expect(service.entries(s).past).toHaveLength(1);
  });

  test('이지 모드는 거부, V5 계열은 32개 상한(늘릴 때만), 편집 칸 20개 상한', async () => {
    const service = makeService();
    const { s, shared } = makeSession();
    const deps = depsWith(service);
    const easyRev = (await detail(deps, { workflow: 'SDImageGenEasy' })).revision;
    const easy = await call(deps, { workflow: 'SDImageGenEasy', revision: easyRev, characters: [{ prompt: 'a' }] });
    expect(easy.isError).toBe(true);
    expect(text(easy)).toContain('이 도구로 바꾸지 않습니다');
    // 공용 설정에 적용된 항목 15개 + 그림체 2개 = 17, 그림체에 16개를 더하면 33
    shared.characterPrompts = Array.from({ length: 15 }, (_, i) => ch(`s${i}`, `boy ${i}`, { fromPreset: `프리셋${i}` }));
    const v5 = depsWith(service, { modelVersion: async () => '5-full' });
    const list = await readCharacters(v5);
    const more = Array.from({ length: 16 }, (_, i) => ({ prompt: `girl ${i}` }));
    const over = await call(v5, { revision: (await detail(v5)).revision, characters: list.concat(more) });
    expect(over.isError).toBe(true);
    expect(text(over)).toContain(`최대 ${V5_CHARACTERS_MAX}개`);
    const fine = await call(deps, { revision: (await detail(deps)).revision, characters: list.concat(more) });
    expect(fine.isError).toBeFalsy();
    const tooMany = await call(deps, {
      revision: (await detail(deps)).revision,
      characters: (await readCharacters(deps)).concat([{ prompt: 'x' }, { prompt: 'y' }, { prompt: 'z' }]),
    });
    expect(tooMany.isError).toBe(true);
    expect(text(tooMany)).toContain('20개까지');
    expect(service.entries(s).past).toHaveLength(1);
  });

  test('계획 모드는 불변·미리 보기, 확인 창 글, 개정 번호 불일치 거부, 설명', async () => {
    const service = makeService();
    const deps = depsWith(service);
    const { s, preset } = makeSession();
    const before = JSON.stringify(s.toJSON());
    const list = await readCharacters(deps);
    const rev = (await detail(deps)).revision;
    const plan = await call(deps, { revision: rev, characters: list.concat([{ prompt: 'girl c' }]) }, { mode: 'plan' });
    expect(data(plan).preview).toBe(true);
    expect(data(plan).characters).toMatchObject({ changed: true, added: 1 });
    expect(JSON.stringify(s.toJSON())).toBe(before);
    expect(service.entries(s).past).toHaveLength(0);
    const t = buildAgentConfirmText({ tool: 'preset_edit', summary: '사전 세팅 편집', preview: data(plan), seconds: 45 });
    expect(t).toContain('· 기본 캐릭터 목록 — 더함 1·뺌 0·고침 0');
    // 사람이 읽기 뒤에 위치를 옮김 → 개정 번호가 달라 거부
    preset.characterPrompts = preset.characterPrompts.map((c: any, i: number) => (i === 0 ? { ...c, position: { x: 0.9, y: 0.9 } } : c));
    const stale = await call(deps, { revision: rev, characters: list });
    expect(stale.isError).toBe(true);
    expect(text(stale)).toContain(ALL_OR_NOTHING_HEAD);
    const desc = AGENT_ACTIONS.find('preset_edit')!.description;
    expect(desc).toContain('characters = 기본 캐릭터 전부를 새 화면 순서로 통째로');
    expect(desc).toContain('글로벌 프리셋은 편집 불가');
    // 2026-12-12 도구 이름 변경(scene_edit → scene_prompt_edit 등)으로 가리키는 이름이 길어짐 — 뜻은 그대로
    // 2026-12-12 도구 구조 정리 2 — 변형 씬 사전 세팅을 어느 도구로 쓰는지(글 = scene_prompt_edit, 강도·시드 = scene_write)를 더함
    expect(desc).toContain('변형 씬의 사전 세팅은 글 = scene_prompt_edit, 강도·시드 = scene_write');
    expect(desc.length).toBeLessThanOrEqual(481);
  });
});
