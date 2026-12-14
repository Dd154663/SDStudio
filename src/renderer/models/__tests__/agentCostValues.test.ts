// AI 에이전트 묶음 4 파트 5 — 비용을 좌우하는 값을 기존 편집 도구로 고치기. 실제 객체(Session·Scene·워크플로 프리셋)·실제 되돌리기 서비스·
// 실제 실행기 배선(agentWriteRuntime)으로 확인한다(agentPresetSeed.test.ts·agentSceneWrite.test.ts 와 같은 방식).
//   · preset_edit 의 settings: 화면 「샘플링/모델 설정」 칸 전부, 화면과 같은 범위·목록, 모델별(V5 숨김·V5M 고정) 거부, 계열 프로필 동기화
//     (다른 계열 값은 그대로), 스텝 28 초과 note, 같은 값 = 바뀐 것 없음, 다른 칸과 함께 1항목, 되돌리기, 계획 모드 불변, 그림체 카드 종류 거부
//   · preset_edit 의 new_scene_resolution: project_overview 에 보임, 1MP 이하만, custom 64 배수 보정, 되돌리기
//   · scene_write 의 resolution: 생성 씬·변형 씬, 1MP 초과·목록 밖 거부, 읽은 그대로 = 바뀐 것 없음(1MP 넘는 지금 값도), 미러 거부, 여러 씬 1항목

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

import { InpaintScene, PromptPiece, Scene, Session } from '../types';
import { PromptService } from '../PromptService';
import { WorkFlowService, WorkFlowCategoryFlag as WFF } from '../workflows/WorkFlowService';
import { SDI2IDef, SDImageGenDef, SDImageGenEasyDef, SDInpaintDef, SDMirrorDef } from '../workflows/SDWorkFlow';
import { ModelVersion, NoiseSchedule, Sampling } from '../../backends/imageGen';
import { V5_SAMPLERS } from '../../backends/genVendors/naiModelCapabilities';
import { UndoService } from '../undoService';
import { flushSceneFieldEdit } from '../sceneFieldUndo';
import { agentRuntimeDeps } from '../agent/agentRuntime';
import { agentWriteOps } from '../agent/agentWriteRuntime';
import { AGENT_ACTIONS, AgentReadDeps, runAgentTool } from '../agent/agentReadTools';
import { callEndpointAction } from '../agent/agentEndpoint';
import { buildAgentConfirmText } from '../agent/agentConfirm';
import { settingFieldsOf } from '../agent/agentPromptTools';
import { SETTINGS_FROZEN_KIND, STEPS_ANLAS_NOTE } from '../agent/agentPresetEdit';
import { RESOLUTION_MIRROR_REASON } from '../agent/agentSceneWrite';
import { ALL_OR_NOTHING_HEAD } from '../agent/agentWriteShared';
import type { ActionKind, AgentWriteReadiness } from '../agent/agentActions';
import type { AgentPermissionMode } from '../agent/agentPermission';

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
// 실제 편집의 결과는 모델에게 전/후 글 없이 가고, 원래 결과는 화면 전용 상세(detail)에 있다 — 내용 검사는 상세로
const data = (r: any) => (typeof r.detail === 'string' ? JSON.parse(r.detail) : r.structuredContent) as any;
const text = (r: any) => r.content?.[0]?.text as string;

function makeService() {
  return new UndoService({ curSession: () => appStateMock.curSession, isMirror: () => false, toast: jest.fn(), now: () => 1000, confirm: async () => true });
}

const piece = (prompt: string, id: string) => PromptPiece.fromJSON({ prompt, characterPrompts: [], enabled: true, id } as any);

function makeSession() {
  const s = new Session();
  s.name = '프로젝트';
  s.id = 'uuid-cost-values';
  const preset = svc.buildPreset('SDImageGen');
  preset.name = '기본';
  const shared = svc.buildShared('SDImageGen');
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
  const a = new Scene();
  a.name = 'A';
  a.resolution = 'portrait';
  a.slots = [[piece('smile', 'a1')]];
  const b = new Scene();
  b.name = 'B';
  b.resolution = 'large_square';
  b.slots = [[piece('standing', 'b1')]];
  s.addScene(a);
  s.addScene(b);
  const variant = (name: string, workflowType: string) =>
    InpaintScene.fromJSON({
      type: 'inpaint',
      name,
      workflowType,
      resolution: 'portrait',
      slots: [],
      meta: {},
      imageMap: [],
      mains: [],
      preset: { ...svc.buildPreset(workflowType).toJSON(), prompt: 'standing', image: 'v.png' },
    } as any)!;
  s.inpaints = new Map([
    ['V', variant('V', 'SDI2I')],
    ['M', variant('M', 'SDMirror')],
  ]);
  appStateMock.curSession = s;
  return { s, preset, shared, a, b };
}

function depsWith(service: UndoService): AgentReadDeps {
  // 큐 통계는 이 테스트의 대상이 아니라 빈 큐로(project_overview 를 읽을 때만 쓰임)
  const queue = (() => ({ running: false, done: 0, total: 0, projectRemains: {}, runningProject: null })) as any;
  return { ...agentRuntimeDeps(), queue, writer: agentWriteOps({ service }) };
}

function setModel(version: ModelVersion | undefined) {
  index.backend.getConfig = async () => (version ? { modelVersion: version } : {});
}

function call(deps: AgentReadDeps, tool: string, args: unknown, mode: AgentPermissionMode = 'edit-auto') {
  return callEndpointAction(AGENT_ACTIONS, tool, args, { platform: 'desktop', deps, write: okWrite }, mode, KINDS);
}

async function detail(deps: AgentReadDeps, args: Record<string, unknown> = {}) {
  return data(await runAgentTool('preset_read', args, deps));
}

async function readItems(deps: AgentReadDeps, type: 'scene' | 'inpaint', names: string[]): Promise<any[]> {
  return data(await runAgentTool('scene_read', { type, names }, deps)).items;
}

beforeEach(() => {
  index.sessionService.flushAllNow.mockClear();
  index.sessionService.entries = new Map();
  setModel(ModelVersion.V4_5);
});
afterEach(() => {
  flushSceneFieldEdit();
});

describe('화면의 샘플링 칸 나열', () => {
  test('이미지 생성 = 「샘플링/모델 설정」 묶음의 아홉 칸(화면 순서·범위), 변형 작업 종류는 없음', () => {
    const fields = settingFieldsOf(SDImageGenDef as any);
    expect(fields.map((f) => [f.field, f.source, f.varType])).toEqual([
      ['steps', 'preset', 'int'],
      ['promptGuidance', 'preset', 'int'],
      ['sampling', 'preset', 'sampling'],
      ['noiseSchedule', 'preset', 'noiseSchedule'],
      ['cfgRescale', 'preset', 'int'],
      ['legacyPromptConditioning', 'preset', 'bool'],
      ['normalizeStrength', 'shared', 'bool'],
      ['varietyPlus', 'preset', 'bool'],
      ['deliberateEulerAncestralBug', 'preset', 'bool'],
    ]);
    expect(fields[0]).toMatchObject({ label: '스탭 수', min: 1, max: 50, step: 1 });
    expect(settingFieldsOf(SDI2IDef as any)).toEqual([]);
    expect(settingFieldsOf(SDInpaintDef as any)).toEqual([]);
  });
});

describe('preset_edit — settings(샘플링 칸)', () => {
  test('V4.5: 아홉 칸 전부 한 호출 = 1항목, preset_read의 values로 보이고, 스텝 28 초과 note, 되돌리기 한 번에 처음과 같음', async () => {
    const service = makeService();
    const deps = depsWith(service);
    const { s, preset, shared } = makeSession();
    const before = JSON.stringify(s.toJSON());
    const d0 = await detail(deps);
    expect(d0.values.preset.steps).toBe(28);
    const settings = {
      steps: 30,
      promptGuidance: 6.5,
      sampling: Sampling.KDPMPP2M,
      noiseSchedule: NoiseSchedule.Exponential,
      cfgRescale: 0.2,
      legacyPromptConditioning: true,
      normalizeStrength: false,
      varietyPlus: true,
      deliberateEulerAncestralBug: true,
    };
    const r = await call(deps, 'preset_edit', { revision: d0.revision, settings });
    expect(r.isError).toBeFalsy();
    expect(data(r).changedCount).toBe(9);
    expect(data(r).settingsNote).toBe(STEPS_ANLAS_NOTE);
    expect(data(r).settings.find((c: any) => c.field === 'steps')).toMatchObject({ label: '스탭 수', before: 28, after: 30, changed: true });
    expect(data(r).undo.label).toBe('에이전트: 사전 세팅 편집: 기본');
    expect([preset.steps, preset.promptGuidance, preset.sampling, preset.noiseSchedule, preset.cfgRescale]).toEqual([
      30,
      6.5,
      'k_dpmpp_2m',
      'exponential',
      0.2,
    ]);
    expect([preset.legacyPromptConditioning, preset.varietyPlus, preset.deliberateEulerAncestralBug, shared.normalizeStrength]).toEqual([
      true,
      true,
      true,
      false,
    ]);
    // 지금 계열(V4.5)의 프로필에도 같은 값
    expect(preset.samplingProfiles.v4_5).toMatchObject({ steps: 30, promptGuidance: 6.5, varietyPlus: true });
    const d1 = await detail(deps);
    expect(d1.values.preset).toMatchObject({ steps: 30, promptGuidance: 6.5, sampling: 'k_dpmpp_2m' });
    expect(d1.values.shared.normalizeStrength).toBe(false);
    expect(data(r).preset.revision).toBe(d1.revision);
    expect(service.entries(s).past).toHaveLength(1);
    await service.undo(s);
    expect(JSON.stringify(s.toJSON())).toBe(before);
  });

  test('화면과 같은 판정 — 범위·단위·목록·종류 밖은 칸마다 사유, 아무것도 바꾸지 않음. 모르는 칸은 입력 거부', async () => {
    const service = makeService();
    const deps = depsWith(service);
    const { s } = makeSession();
    const before = JSON.stringify(s.toJSON());
    const d0 = await detail(deps);
    const r = await call(deps, 'preset_edit', {
      revision: d0.revision,
      settings: { steps: 51, promptGuidance: 0.05, cfgRescale: 1.5, sampling: 'euler', noiseSchedule: 'linear', varietyPlus: 'yes' },
    });
    expect(r.isError).toBe(true);
    const t = text(r);
    expect(t).toContain(ALL_OR_NOTHING_HEAD);
    expect(t).toContain('settings.steps: 1~50 사이, 1 단위');
    expect(t).toContain('settings.promptGuidance: 0~10 사이, 0.1 단위');
    expect(t).toContain('settings.cfgRescale: 0~1 사이, 0.01 단위');
    expect(t).toContain(`settings.sampling: 지금 모델(V4.5`);
    expect(t).toContain(Object.values(Sampling).join(', '));
    expect(t).toContain(`settings.noiseSchedule: 선택할 수 있는 노이즈 스케줄: ${Object.values(NoiseSchedule).join(', ')}`);
    expect(t).toContain('settings.varietyPlus: true 또는 false');
    const bad = await call(deps, 'preset_edit', { revision: d0.revision, settings: { smea: true } });
    expect(bad.isError).toBe(true);
    expect(text(bad)).toContain('알 수 없는 칸 「smea」');
    expect(JSON.stringify(s.toJSON())).toBe(before);
    expect(service.entries(s).past).toHaveLength(0);
  });

  test('V5: 화면이 숨기는 칸은 거부, 샘플러는 V5 목록만. V5M: 고정 칸(스텝·샘플러·CFG) 거부, 가이던스는 됨', async () => {
    const service = makeService();
    const deps = depsWith(service);
    const { s, preset } = makeSession();
    setModel(ModelVersion.V5);
    let d = await detail(deps);
    let r = await call(deps, 'preset_edit', { revision: d.revision, settings: { varietyPlus: true, sampling: Sampling.DDIM, normalizeStrength: false } });
    expect(r.isError).toBe(true);
    expect(text(r)).toContain('settings.varietyPlus: 지금 모델');
    expect(text(r)).toContain('settings.normalizeStrength: 지금 모델');
    expect(text(r)).toContain(V5_SAMPLERS.join(', '));
    r = await call(deps, 'preset_edit', { revision: d.revision, settings: { steps: 23, sampling: Sampling.KEuler } });
    expect(r.isError).toBeFalsy();
    expect([preset.steps, preset.sampling]).toEqual([23, 'k_euler']);
    setModel(ModelVersion.V5Medium);
    d = await detail(deps);
    r = await call(deps, 'preset_edit', { revision: d.revision, settings: { steps: 20, cfgRescale: 0.1, sampling: Sampling.KEuler } });
    expect(r.isError).toBe(true);
    expect(text(r)).toContain('settings.steps: V5M(Medium) 고정값: 14');
    expect(text(r)).toContain('settings.cfgRescale: V5M(Medium)에서는 CFG 리스케일이 쓰이지 않습니다');
    expect(text(r)).toContain('settings.sampling: V5M(Medium) 고정값: k_euler_ancestral');
    r = await call(deps, 'preset_edit', { revision: d.revision, settings: { promptGuidance: 4 } });
    expect(r.isError).toBeFalsy();
    expect(service.entries(s).past).toHaveLength(2);
  });

  test('계열 프로필 동기화 — V4.5로 고쳐도 V5 계열 값은 덮이지 않고, 되돌리면 프로필까지 처음과 같음', async () => {
    const service = makeService();
    const deps = depsWith(service);
    const { s, preset } = makeSession();
    // 화면 편집기가 V5 로 열려 있던 상태: 미러 = V5 값(스텝 23), V4.5 프로필 = 스텝 28
    preset.steps = 23;
    preset.samplingProfiles = { v4_5: { steps: 28, promptGuidance: 5 }, v5: { steps: 23, promptGuidance: 5 }, v5m: { steps: 23, promptGuidance: 5 } };
    preset.samplingProfileFamily = 'v5';
    const before = JSON.stringify(s.toJSON());
    setModel(ModelVersion.V4_5);
    const d = await detail(deps);
    const r = await call(deps, 'preset_edit', { revision: d.revision, settings: { steps: 32 } });
    expect(r.isError).toBeFalsy();
    expect(preset.steps).toBe(32);
    expect(preset.samplingProfileFamily).toBe('v4_5');
    expect(preset.samplingProfiles.v4_5.steps).toBe(32);
    expect(preset.samplingProfiles.v5.steps).toBe(23);
    expect(service.entries(s).past).toHaveLength(1);
    await service.undo(s);
    expect(JSON.stringify(s.toJSON())).toBe(before);
  });

  test('같은 값 = 바뀐 것 없음(기록 없음) · edits·seed·settings·new_scene_resolution 함께 = 1항목 · 계획 모드 불변 · 옛 모양 그대로', async () => {
    const service = makeService();
    const deps = depsWith(service);
    const { s, preset, shared } = makeSession();
    const d0 = await detail(deps);
    let r = await call(deps, 'preset_edit', { revision: d0.revision, settings: { steps: 28, sampling: preset.sampling } });
    expect(data(r)).toMatchObject({ changedCount: 0, unchangedCount: 2, undo: { label: null } });
    expect(data(r).settingsNote).toBeUndefined();
    expect(service.entries(s).past).toHaveLength(0);
    // 계획 모드 — 미리보기만
    const before = JSON.stringify(s.toJSON());
    r = await call(deps, 'preset_edit', { revision: d0.revision, settings: { steps: 40 }, new_scene_resolution: { preset: 'square' } }, 'plan');
    expect(data(r).preview).toBe(true);
    expect(data(r).settings[0]).toMatchObject({ field: 'steps', before: 28, after: 40, changed: true });
    expect(data(r).settingsNote).toBe(STEPS_ANLAS_NOTE);
    expect(JSON.stringify(s.toJSON())).toBe(before);
    // 확인 창 글에 새 칸이 빠지지 않는다
    const t = buildAgentConfirmText({ tool: 'preset_edit', summary: '사전 세팅 편집', preview: data(r), seconds: 45 });
    expect(t).toContain('· 스탭 수 — 28 → 40');
    expect(t).toContain('· 새 씬 해상도 — 1024x1024(square)');
    expect(t).toContain(STEPS_ANLAS_NOTE);
    // 함께 = 1항목
    r = await call(deps, 'preset_edit', {
      revision: d0.revision,
      edits: [{ source: 'preset', field: 'frontPrompt', text: '1girl' }],
      seed: 7,
      settings: { promptGuidance: 7 },
      new_scene_resolution: { preset: 'landscape' },
    });
    expect(r.isError).toBeFalsy();
    expect(data(r).changedCount).toBe(4);
    expect([preset.frontPrompt, shared.seed, preset.promptGuidance, s.newSceneResolution]).toEqual(['1girl', 7, 7, { resolution: 'landscape' }]);
    expect(service.entries(s).past).toHaveLength(1);
    await service.undo(s);
    expect(JSON.stringify(s.toJSON())).toBe(before);
    // 옛 모양(글 칸만)
    r = await call(deps, 'preset_edit', { revision: (await detail(deps)).revision, edits: [{ source: 'preset', field: 'uc', text: 'lowres' }] });
    expect(r.isError).toBeFalsy();
    expect(data(r).settings).toBeUndefined();
  });

  test('그림체 카드 화면(동결 등급) 작업 종류는 사유로 거부', async () => {
    const deps = depsWith(makeService());
    makeSession();
    const d = await detail(deps, { workflow: 'SDImageGenEasy' });
    const r = await call(deps, 'preset_edit', { workflow: 'SDImageGenEasy', revision: d.revision, settings: { steps: 20 } });
    expect(r.isError).toBe(true);
    expect(text(r)).toContain(SETTINGS_FROZEN_KIND('이미지 생성 (이지모드)'));
  });
});

describe('preset_edit — new_scene_resolution(새 씬 해상도)', () => {
  test('project_overview에 보이고(없으면 portrait), 바꾸기·custom 64 배수 보정·되돌리기, 1MP 초과·목록 밖 거부, 같은 값 = 바뀐 것 없음', async () => {
    const service = makeService();
    const deps = depsWith(service);
    const { s } = makeSession();
    const overview = async () => data(await runAgentTool('project_overview', {}, deps)).newSceneResolution;
    expect(await overview()).toEqual({ preset: 'portrait', width: 832, height: 1216 });
    const rev = (await detail(deps)).revision;
    // 없는 값 = portrait 와 같음
    let r = await call(deps, 'preset_edit', { revision: rev, new_scene_resolution: { preset: 'portrait', width: 832, height: 1216 } });
    expect(data(r)).toMatchObject({ changedCount: 0, unchangedCount: 1 });
    expect(service.entries(s).past).toHaveLength(0);
    r = await call(deps, 'preset_edit', { revision: rev, new_scene_resolution: { preset: 'custom', width: 1000, height: 1000 } });
    expect(r.isError).toBeFalsy();
    expect(s.newSceneResolution).toEqual({ resolution: 'custom', width: 1024, height: 1024 });
    expect(data(r).newSceneResolution).toEqual({
      before: { preset: 'portrait', width: 832, height: 1216 },
      after: { preset: 'custom', width: 1024, height: 1024, adjusted: true },
      changed: true,
    });
    expect(data(r).undo.label).toBe('에이전트: 사전 세팅 편집: 새 씬 해상도');
    expect(await overview()).toEqual({ preset: 'custom', width: 1024, height: 1024 });
    for (const [input, part] of [
      [{ preset: 'large_square' }, '1MP를 넘는 해상도는 SDStudio 화면에서 바꿉니다'],
      [{ preset: 'wallpaper_portrait' }, '1MP를 넘는 해상도는 SDStudio 화면에서 바꿉니다'],
      [{ preset: 'custom', width: 1088, height: 1024 }, '1088x1024는 1MP를 넘습니다'],
      [{ preset: 'small_square' }, '화면의 해상도 목록에 없는 크기'],
      [{ preset: 'huge' }, '알 수 없는 해상도 이름'],
      [{ preset: 'custom', width: 0, height: 512 }, '올바른 숫자를 입력해주세요'],
      [{ preset: 'custom' }, 'custom은 width·height가 필요합니다'],
      [{ preset: 'square', width: 512 }, 'square의 크기는 1024x1024'],
    ] as const) {
      const bad = await call(deps, 'preset_edit', { revision: rev, new_scene_resolution: input });
      expect(bad.isError).toBe(true);
      expect(text(bad)).toContain(part);
    }
    expect(text(await call(deps, 'preset_edit', { revision: rev, new_scene_resolution: { preset: 'large_square' } }))).toContain(
      'landscape(1216x832), portrait(832x1216), square(1024x1024), custom',
    );
    expect(service.entries(s).past).toHaveLength(1);
    await service.undo(s);
    expect(s.newSceneResolution).toBeUndefined();
  });
});

describe('scene_write — resolution(씬 해상도)', () => {
  test('생성 씬 여러 개 = 1항목: 이름 붙은 크기는 이름만(가로·세로 칸 그대로 — 화면과 같음), custom은 세 칸, 되돌리기 한 번에 처음과 같음', async () => {
    const service = makeService();
    const deps = depsWith(service);
    const { s, a } = makeSession();
    a.resolution = 'custom';
    a.resolutionWidth = 640;
    a.resolutionHeight = 640;
    s.addScene(Object.assign(new Scene(), { name: 'C', resolution: 'portrait', slots: [[piece('x', 'c1')]] }));
    const before = JSON.stringify(s.toJSON());
    const items = await readItems(deps, 'scene', ['A', 'C']);
    expect(items[0].resolution).toEqual({ preset: 'custom', width: 640, height: 640 });
    const r = await call(deps, 'scene_write', {
      scenes: [
        { name: 'A', revision: items[0].revision, resolution: { preset: 'square' } },
        { name: 'C', revision: items[1].revision, resolution: { preset: 'custom', width: 700, height: 900 } },
      ],
    });
    expect(r.isError).toBeFalsy();
    expect([a.resolution, a.resolutionWidth, a.resolutionHeight]).toEqual(['square', 640, 640]);
    const c = s.scenes.get('C')!;
    expect([c.resolution, c.resolutionWidth, c.resolutionHeight]).toEqual(['custom', 704, 960]);
    // 보정된 값은 모델에게 가는 결과에 있어야 한다(화면 전용 상세가 아니라)
    expect((r.structuredContent as any).scenes.map((x: any) => [x.changed, x.resolution])).toEqual([
      [['resolution'], { preset: 'square', width: 1024, height: 1024 }],
      [['resolution'], { preset: 'custom', width: 704, height: 960, adjusted: true }],
    ]);
    expect(service.entries(s).past).toHaveLength(1);
    await service.undo(s);
    expect(JSON.stringify(s.toJSON())).toBe(before);
  });

  test('1MP 초과·목록 밖은 거부(전부 아니면 전무), 읽은 그대로는 1MP를 넘는 지금 값이어도 바뀐 것 없음', async () => {
    const service = makeService();
    const deps = depsWith(service);
    const { s } = makeSession();
    const before = JSON.stringify(s.toJSON());
    const [a, b] = await readItems(deps, 'scene', ['A', 'B']);
    expect(b.resolution).toEqual({ preset: 'large_square', width: 1472, height: 1472 });
    let r = await call(deps, 'scene_write', { scenes: [a, b] });
    expect(data(r)).toMatchObject({ changedCount: 0, unchangedCount: 2 });
    r = await call(deps, 'scene_write', {
      scenes: [
        { name: 'A', revision: a.revision, resolution: { preset: 'large_landscape' } },
        { name: 'B', revision: b.revision, resolution: { preset: 'custom', width: 1200, height: 1000 } },
      ],
    });
    expect(r.isError).toBe(true);
    expect(text(r)).toContain('scenes[0] 「A」: resolution: large_landscape(1536x1024)는 1MP를 넘습니다');
    expect(text(r)).toContain('scenes[1] 「B」: resolution: 1216x1024(64 배수로 올린 값)는 1MP를 넘습니다');
    // 1MP 이하로 내리는 것은 된다
    r = await call(deps, 'scene_write', { scenes: [{ name: 'B', revision: b.revision, resolution: { preset: 'portrait' } }] });
    expect(r.isError).toBeFalsy();
    expect(s.scenes.get('B')!.resolution).toBe('portrait');
    await service.undo(s);
    expect(JSON.stringify(s.toJSON())).toBe(before);
  });

  test('변형 씬(I2I)도 같은 규칙·preset 칸과 함께 1항목, 미러 씬은 거부(읽은 그대로는 통과), 계획 모드 불변', async () => {
    const service = makeService();
    const deps = depsWith(service);
    const { s } = makeSession();
    const before = JSON.stringify(s.toJSON());
    const [v, m] = await readItems(deps, 'inpaint', ['V', 'M']);
    expect(v.resolution).toEqual({ preset: 'portrait', width: 832, height: 1216 });
    let r = await call(deps, 'scene_write', { type: 'inpaint', scenes: [{ name: 'V', revision: v.revision, resolution: { preset: 'landscape' } }] }, 'plan');
    expect(data(r).preview).toBe(true);
    expect(data(r).scenes[0]).toMatchObject({ changed: ['resolution'], resolution: { preset: 'landscape' } });
    expect(JSON.stringify(s.toJSON())).toBe(before);
    r = await call(deps, 'scene_write', {
      type: 'inpaint',
      scenes: [{ name: 'V', revision: v.revision, resolution: { preset: 'landscape' }, preset: { strength: 0.5 } }],
    });
    expect(r.isError).toBeFalsy();
    const vs = s.inpaints.get('V')!;
    expect([vs.resolution, vs.preset.strength]).toEqual(['landscape', 0.5]);
    expect(service.entries(s).past).toHaveLength(1);
    // 미러: 바꾸면 거부, 읽은 그대로는 통과
    r = await call(deps, 'scene_write', { type: 'inpaint', scenes: [{ name: 'M', revision: m.revision, resolution: { preset: 'square' } }] });
    expect(r.isError).toBe(true);
    expect(text(r)).toContain(RESOLUTION_MIRROR_REASON);
    r = await call(deps, 'scene_write', { type: 'inpaint', scenes: [m] });
    expect(data(r)).toMatchObject({ changedCount: 0 });
    await service.undo(s);
    expect(JSON.stringify(s.toJSON())).toBe(before);
  });

  test('모양이 틀린 resolution은 입력 거부(받는 칸 목록)', async () => {
    const deps = depsWith(makeService());
    makeSession();
    const [a] = await readItems(deps, 'scene', ['A']);
    let r = await call(deps, 'scene_write', { scenes: [{ name: 'A', revision: a.revision, resolution: 'square' }] });
    expect(r.isError).toBe(true);
    r = await call(deps, 'scene_write', { scenes: [{ name: 'A', revision: a.revision, resolution: { preset: 'square', size: 1 } }] });
    expect(r.isError).toBe(true);
  });
});
