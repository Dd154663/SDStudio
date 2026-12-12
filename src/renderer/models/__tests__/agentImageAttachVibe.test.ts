// AI 에이전트 — image_attach 넓히기(2026-12-10): 생성 이미지 출처({ scene, name, type? })와 바이브(add_vibes·edit_vibes).
//   · 입력: 출처 둘 중 하나·이름에 구분자·상위 폴더·type 값 / 바이브 값 범위·장수 상한·고칠 칸 없음·같은 출처 두 번
//   · 준비: 없는 씬·휴지통 이미지(지금 목록에 없음)·변형 씬 출처 / 공용 설정 바이브의 모델 잠금(바이브를 받지 않는 모델·V4.5 의 켜진 레퍼런스)
//   · 실행: 캐릭터 프리셋·공용 설정에 바이브 더하기와 고치기 = 되돌리기 1항목, 되돌리기 한 번에 처음과 같음 / 같은 값이면 기록 없음 /
//     계획 모드는 파일을 읽지 않음 / 생성 이미지 읽기 함수(readOutputImageForAgent)
//   · 화면과 같은 판정(vibeEditorSpec)과의 대조

jest.mock('..', () => ({
  isMobile: false,
  backend: {
    lookupTag: async () => undefined,
    getConfig: async () => ({}),
    searchTags: async () => [],
    queryProjectLock: jest.fn(async () => ({ locked: true, mine: true })),
    readExternalImage: jest.fn(),
    existFile: jest.fn(async () => true),
    readDataFile: jest.fn(),
  },
  gameService: { getOutputs: (_s: unknown, sc: { imageMap: string[] }) => [...(sc.imageMap ?? [])] },
  imageService: { storeVibeImage: jest.fn(), storeReferenceImageWithSize: jest.fn() },
  taskQueueService: {},
  promptService: {},
  globalPieceService: { library: new Map() },
  workFlowService: {},
  cyclingSessionService: { state: 'idle' },
  sessionService: {
    isMirror: jest.fn(() => false),
    flushAllNow: jest.fn(async () => {}),
    entries: new Map(),
  },
}));
jest.mock('../AppService', () => ({ appState: { curSession: undefined, characterPresetsOpen: false } }));
jest.mock('../ImageService', () => ({ dataUriToBase64: (d: string) => d.split(',')[1] }));
jest.mock('../appStateRef', () => ({ getAppState: () => ({ pushMessage: () => {} }), setAppState: () => {} }));

import { CharacterPreset, InpaintScene, PromptPiece, ReferenceItem, Scene, Session, VibeItem } from '../types';
import { PromptService } from '../PromptService';
import { WorkFlowService, WorkFlowCategoryFlag as WFF } from '../workflows/WorkFlowService';
import { SDI2IDef, SDImageGenDef, SDImageGenEasyDef, SDInpaintDef, SDMirrorDef } from '../workflows/SDWorkFlow';
import { UndoService, UNDO_TEXT } from '../undoService';
import { flushSceneFieldEdit } from '../sceneFieldUndo';
import { resetEditingScenesForTest } from '../sceneEditingRegistry';
import { appliedCharacterPresetNamesOf } from '../appliedCharacterPreset';
import { readOutputImageForAgent, storeImageForAgent } from '../agentImageAttachApp';
import { agentRuntimeDeps } from '../agent/agentRuntime';
import { agentWriteOps } from '../agent/agentWriteRuntime';
import { AGENT_ACTIONS, AgentReadDeps, runAgentTool } from '../agent/agentReadTools';
import { callEndpointAction } from '../agent/agentEndpoint';
import {
  IMAGE_ATTACH_DEF,
  IMAGE_ATTACH_DESCRIPTION,
  IMAGE_ATTACH_NO_CHANGE,
  IMAGE_ATTACH_VIBE_NOTE,
  IMAGE_ATTACH_VIBE_VALUE_MAX,
  IMAGE_ATTACH_VIBE_VALUE_MIN,
  IMAGE_ATTACH_VIBES_MAX,
  parseImageAttach,
} from '../agent/agentImageAttach';
import { canonicalString } from '../agent/agentRevision';
import type { AgentImageReadOutcome, AgentReferenceModel, AgentWriteOps } from '../agent/agentWriteShared';
import type { ActionKind, AgentWriteReadiness } from '../agent/agentActions';
import type { AgentPermissionMode } from '../agent/agentPermission';
import type { AgentActivityRecord } from '../agentActivity';
import { ModelVersion } from '../../backends/imageGen';
import { referenceEditorSpec } from '../referenceEditorSpec';
import { VIBE_NEW_DEFAULTS, VIBE_VALUE_MAX, VIBE_VALUE_MIN, vibeEditorSpec, vibeLockReason } from '../vibeEditorSpec';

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

const RealAppState = jest.requireActual('../AppService').AppState;
for (const m of ['applyCharacterPresetToSession', 'removeAppliedCharacterPresetsQuiet', 'removeAppliedCharacterPresetCore']) {
  appStateMock[m] = RealAppState.prototype[m];
}
Object.defineProperty(appStateMock, 'appliedCharacterPresetNames', {
  get() {
    return appliedCharacterPresetNamesOf(this.curSession);
  },
});

const KINDS: ActionKind[] = ['read', 'edit'];
const okWrite: AgentWriteReadiness = { projectOpen: true, readOnlyMirror: false, lockMine: true, resourceBusy: false, editingScenes: [] };
const data = (r: any) => r.structuredContent as any;
const text = (r: any) => r.content?.[0]?.text as string;

/** 화면과 같은 판정(referenceEditorSpec·vibeEditorSpec)으로 만든 모델 */
function modelOf(version: string, supported = true): AgentReferenceModel {
  const ref = referenceEditorSpec(version);
  const vibe = vibeEditorSpec(version);
  return { version, supported, outfit: ref.outfit, strengthMax: ref.strengthMax, vibe: { ...vibe } };
}
const V45 = modelOf(ModelVersion.V4_5);
const V5 = modelOf(ModelVersion.V5);
const V4 = { ...modelOf(ModelVersion.V4, false), blockReason: 'v4' as const };

function makeService() {
  return new UndoService({
    curSession: () => appStateMock.curSession,
    isMirror: () => false,
    toast: jest.fn(),
    now: () => 1000,
    confirm: async () => true,
  });
}

function addScene(s: Session, name: string, images: string[], inpaint = false) {
  const sc = inpaint ? new InpaintScene() : new Scene();
  sc.name = name;
  if (!inpaint) (sc as Scene).slots = [[PromptPiece.fromJSON({ prompt: 'a', characterPrompts: [], enabled: true, id: `${name}-1` } as any)]];
  sc.imageMap = [...images];
  s.addScene(sc);
  return sc;
}

function makeSession() {
  const s = new Session();
  s.name = '프로젝트';
  s.id = 'uuid-image-attach-vibe';
  const base = svc.buildPreset('SDImageGen');
  base.name = '기본';
  s.presets = new Map<string, any[]>([['SDImageGen', [base]], ['SDI2I', []]]);
  s.presetShareds = new Map<string, any>([['SDImageGen', svc.buildShared('SDImageGen')]]);
  s.selectedWorkflow = { workflowType: 'SDImageGen', presetName: '기본' };
  const vibe = VibeItem.fromJSON({ path: 'vibe_old.png', info: 1, strength: 0.6 } as any);
  const a = new CharacterPreset();
  a.name = 'A';
  a.characterPrompt = 'A girl';
  a.vibes = [vibe];
  s.addCharacterPreset(a);
  addScene(s, '씬1', ['s1.png', 's2.png']);
  addScene(s, '변형1', ['i1.png'], true);
  appStateMock.curSession = s;
  appStateMock.characterPresetsOpen = false;
  index.cyclingSessionService = { state: 'idle' };
  return { s, a, vibe, shared: s.presetShareds.get('SDImageGen') };
}

const okRead = (key: string): AgentImageReadOutcome => ({ ok: true, base64: `B64:${key}`, bytes: 1234, width: 640, height: 480, format: 'png' });

function depsWith(service: UndoService, model: AgentReferenceModel = V45, recs?: AgentActivityRecord[]) {
  const reads: string[] = [];
  const stores: string[] = [];
  let seq = 0;
  const base = agentWriteOps({ service, ...(recs ? { activity: (r: AgentActivityRecord) => recs.push(r) } : {}) });
  const writer: AgentWriteOps = {
    ...base,
    imageAttachModel: async () => model,
    imageAttachRead: async (path) => {
      reads.push(path);
      return okRead(path);
    },
    imageAttachReadOutput: async (_session, scene, name) => {
      const key = `${scene.type}:${scene.name}/${name}`;
      reads.push(key);
      return okRead(key);
    },
    imageAttachStore: async (_session, kind, b64) => {
      stores.push(`${kind}:${b64}`);
      seq += 1;
      return kind === 'reference' ? { path: `refnew_${seq}.png`, srcWidth: 640, srcHeight: 480 } : { path: `vibenew_${seq}.png`, srcWidth: 0, srcHeight: 0 };
    },
  };
  const deps: AgentReadDeps = { ...agentRuntimeDeps(), writer };
  return { deps, reads, stores };
}

function call(deps: AgentReadDeps, args: unknown, mode: AgentPermissionMode = 'edit-auto') {
  return callEndpointAction(AGENT_ACTIONS, 'image_attach', args, { platform: 'desktop', deps, write: okWrite }, mode, KINDS);
}

const listRev = async (deps: AgentReadDeps) => data(await runAgentTool('preset_detail', { characterPresets: true }, deps)).revision as string;
const presetRev = async (deps: AgentReadDeps) => data(await runAgentTool('preset_detail', {}, deps)).revision as string;
const json = (s: Session) =>
  JSON.stringify({ p: Array.from(s.characterPresets.entries()).map(([k, v]) => [k, v.toJSON()]), sh: s.presetShareds.get('SDImageGen') });

beforeEach(() => {
  index.sessionService.entries = new Map();
});
afterEach(() => {
  flushSceneFieldEdit();
  resetEditingScenesForTest();
});

// ── 1. 입력 ──

describe('입력 — 생성 이미지 출처', () => {
  test('통과 모양: 경로 문자열·{path}·{scene,name}(type 생략 = scene)·{scene,name,type: inpaint}', () => {
    expect(
      parseImageAttach({
        revision: 'r',
        character_preset: 'A',
        representative_image: { scene: '씬1', name: 's1.png' },
        add_references: [{ scene: '변형1', name: 'i1.png', type: 'inpaint', referenceType: 'style' }, 'C:\\a.png'],
        add_vibes: [{ scene: '씬1', name: 's2.png', strength: 0.456 }, { path: 'C:\\v.png', info: 0 }],
      }),
    ).toEqual({
      revision: 'r',
      characterPreset: 'A',
      representativeImage: { output: { scene: '씬1', name: 's1.png', type: 'scene' } },
      addReferences: [{ output: { scene: '변형1', name: 'i1.png', type: 'inpaint' }, referenceType: 'style' }, { path: 'C:\\a.png' }],
      addVibes: [{ output: { scene: '씬1', name: 's2.png', type: 'scene' }, strength: 0.46 }, { path: 'C:\\v.png', info: 0 }],
    });
  });

  test('거부: 경로와 생성 이미지를 함께·이름 빠짐·구분자·상위 폴더·모르는 type·씬 빠짐', () => {
    const one = (item: unknown) => () => parseImageAttach({ revision: 'r', add_vibes: [item] });
    expect(one({ path: 'C:\\a.png', scene: '씬1', name: 's1.png' })).toThrow('하나만');
    expect(() => parseImageAttach({ revision: 'r', character_preset: 'A', representative_image: { path: 'C:\\a.png', name: 's1.png' } })).toThrow('하나만');
    expect(one({ scene: '씬1' })).toThrow('add_vibes[0].name');
    expect(one({ scene: '씬1', name: 'sub/s1.png' })).toThrow('파일 이름만');
    expect(one({ scene: '씬1', name: '..\\s1.png' })).toThrow('파일 이름만');
    expect(one({ scene: '씬1', name: '..' })).toThrow('파일 이름만');
    expect(one({ scene: '씬1', name: 's1.png', type: 'mirror' })).toThrow('scene·inpaint');
    expect(one({ name: 's1.png' })).toThrow('add_vibes[0].scene');
    expect(one({})).toThrow('add_vibes[0].path');
  });

  test('같은 생성 이미지를 같은 종류로 두 번은 거부, 레퍼런스와 바이브에 함께는 통과', () => {
    const src = { scene: '씬1', name: 's1.png' };
    expect(() => parseImageAttach({ revision: 'r', add_references: [src, { ...src, type: 'scene' }] })).toThrow('같은 종류로 두 번');
    expect(() => parseImageAttach({ revision: 'r', add_vibes: [src, src] })).toThrow('두 번');
    expect(() => parseImageAttach({ revision: 'r', add_references: [src], add_vibes: [src] })).not.toThrow();
  });
});

describe('입력 — 바이브', () => {
  test('범위 밖 값·장수 상한·고칠 칸 없음·켬끔 없음·같은 index 두 번·빈 배열', () => {
    expect(() => parseImageAttach({ revision: 'r', add_vibes: [{ path: 'C:\\a.png', strength: 1.5 }] })).toThrow('add_vibes[0].strength 는 0~1');
    expect(() => parseImageAttach({ revision: 'r', add_vibes: [{ path: 'C:\\a.png', info: -0.1 }] })).toThrow('add_vibes[0].info 는 0~1');
    expect(() =>
      parseImageAttach({ revision: 'r', add_vibes: Array.from({ length: IMAGE_ATTACH_VIBES_MAX + 1 }, (_, i) => `C:\\${i}.png`) }),
    ).toThrow(`${IMAGE_ATTACH_VIBES_MAX}개까지`);
    expect(() => parseImageAttach({ revision: 'r', add_vibes: [] })).toThrow('1개 이상');
    expect(() => parseImageAttach({ revision: 'r', edit_vibes: [{ index: 0 }] })).toThrow('고칠 칸이 없습니다');
    expect(() => parseImageAttach({ revision: 'r', edit_vibes: [{ index: 0, enabled: false }] })).toThrow('켬끔이 없고');
    expect(() => parseImageAttach({ revision: 'r', edit_vibes: [{ index: 0, strength: 2 }] })).toThrow('0~1');
    expect(() => parseImageAttach({ revision: 'r', edit_vibes: [{ index: 0, strength: 0.1 }, { index: 0, info: 0.2 }] })).toThrow('같은 index(0)');
    expect(parseImageAttach({ revision: 'r', edit_vibes: [{ index: 1, info: 0.333 }] }).editVibes).toEqual([{ index: 1, info: 0.33 }]);
  });

  test('범위는 화면 슬라이더와 같고, 새 바이브 기본값은 두 편집기와 같은 값', () => {
    expect(IMAGE_ATTACH_VIBE_VALUE_MIN).toBe(VIBE_VALUE_MIN);
    expect(IMAGE_ATTACH_VIBE_VALUE_MAX).toBe(VIBE_VALUE_MAX);
    expect(VIBE_NEW_DEFAULTS).toEqual({ info: 1, strength: 0.6 });
  });

  test('화면 잠금 판정(vibeLockReason): V5 계열은 바이브 없음, V4.5 는 켜진 레퍼런스가 있으면 잠김, V4 는 열림', () => {
    expect(vibeLockReason(ModelVersion.V5, 0)).toBe('no-vibe');
    expect(vibeLockReason(ModelVersion.V4_5, 1)).toBe('references');
    expect(vibeLockReason(ModelVersion.V4_5Curated, 2)).toBe('references');
    expect(vibeLockReason(ModelVersion.V4_5, 0)).toBeUndefined();
    expect(vibeLockReason(ModelVersion.V4, 3)).toBeUndefined();
  });

  test('정의: 스키마는 평평하고 칸 설명 100자 이하, 설명 600자 이하', () => {
    const schema = IMAGE_ATTACH_DEF.inputSchema as any;
    // 2026-12-10 변형 씬 대상(variant)이 맨 뒤에
    expect(Object.keys(schema.properties)).toEqual([
      'revision',
      'character_preset',
      'representative_image',
      'clear_representative_image', // 2026-12-12 대표 이미지 비우기
      'add_references',
      'edit_references',
      'remove_references',
      'add_vibes',
      'edit_vibes',
      'remove_vibes',
      'variant',
    ]);
    expect(Object.keys(schema.properties.representative_image.properties)).toEqual(['path', 'scene', 'name', 'type']);
    expect(Object.keys(schema.properties.add_references.items.properties)).toEqual(['path', 'scene', 'name', 'type', 'referenceType', 'strength']);
    expect(Object.keys(schema.properties.add_vibes.items.properties)).toEqual(['path', 'scene', 'name', 'type', 'strength', 'info']);
    expect(Object.keys(schema.properties.edit_vibes.items.properties)).toEqual(['index', 'strength', 'info']);
    expect(schema.properties.add_vibes.maxItems).toBe(IMAGE_ATTACH_VIBES_MAX);
    for (const k of ['add_vibes', 'edit_vibes', 'edit_references']) expect(schema.properties[k].description.length).toBeLessThanOrEqual(100);
    expect(JSON.stringify(schema)).not.toMatch(/\$ref|oneOf|anyOf|allOf|nullable/);
    expect(IMAGE_ATTACH_DESCRIPTION.length).toBeLessThanOrEqual(600);
    for (const phrase of ['{scene, name, type?}', 'add_vibes', 'edit_vibes(세기·정보 추출)', 'remove_references·remove_vibes 는 목록에서만 뺍니다(파일은 남음)']) expect(IMAGE_ATTACH_DESCRIPTION).toContain(phrase);
    // 비용은 사실 한 줄 — 숫자를 지어내지 않는다
    expect(IMAGE_ATTACH_VIBE_NOTE).not.toMatch(/\d/);
  });
});

// ── 2. 생성 이미지 출처 ──

describe('생성 이미지 출처', () => {
  test('캐릭터 프리셋에 생성 씬·변형 씬 이미지를 대표 이미지·레퍼런스로 — 원본 목록은 그대로, 되돌리기 1항목', async () => {
    const { s, a } = makeSession();
    const service = makeService();
    const { deps, reads, stores } = depsWith(service);
    const before = json(s);
    const r = await call(deps, {
      revision: await listRev(deps),
      character_preset: 'A',
      representative_image: { scene: '씬1', name: 's1.png' },
      add_references: [{ scene: '변형1', name: 'i1.png', type: 'inpaint' }],
    });
    expect(r.isError).toBeFalsy();
    expect(reads).toEqual(['scene:씬1/s1.png', 'inpaint:변형1/i1.png']);
    expect(stores).toEqual(['representative:B64:scene:씬1/s1.png', 'reference:B64:inpaint:변형1/i1.png']);
    expect(a.representativeImage).toBe('vibenew_1.png');
    expect(data(r)).toMatchObject({
      representativeImage: { source: { scene: '씬1', name: 's1.png', type: 'scene' } },
      addedReferences: [{ source: { scene: '변형1', name: 'i1.png', type: 'inpaint' } }],
    });
    expect(s.scenes.get('씬1')!.imageMap).toEqual(['s1.png', 's2.png']);
    expect(service.entries(s).past.map((x) => x.label)).toEqual([UNDO_TEXT.agentImageAttachPreset('A')]);
    await service.undo(s);
    expect(json(s)).toBe(before);
  });

  test('준비에서 거부(파일을 읽지 않음): 없는 씬·지금 목록에 없는 이름(휴지통)·종류가 다른 씬', async () => {
    const { s } = makeSession();
    const service = makeService();
    const { deps, reads } = depsWith(service);
    const before = json(s);
    const rev = await listRev(deps);
    const r = await call(deps, {
      revision: rev,
      character_preset: 'A',
      add_vibes: [
        { scene: '없는씬', name: 's1.png' },
        { scene: '씬1', name: 'trashed.png' },
        { scene: '변형1', name: 'i1.png' },
        { path: 'C:\\ok.png' },
      ],
    });
    expect(r.isError).toBe(true);
    expect(text(r)).toContain('「없는씬」');
    expect(text(r)).toContain('「trashed.png」');
    expect(text(r)).toContain('휴지통');
    // type 생략 = scene — 변형 씬 이름은 생성 씬 목록에 없다
    expect(text(r)).toContain('씬(type scene) 목록에 「변형1」');
    expect(reads).toEqual([]);
    expect(json(s)).toBe(before);
    expect(service.entries(s).past).toHaveLength(0);
  });

  test('생성 이미지 읽기를 모르는 실행기면 거부', async () => {
    makeSession();
    const service = makeService();
    const { deps } = depsWith(service);
    delete (deps.writer as any).imageAttachReadOutput;
    const r = await call(deps, { revision: await listRev(deps), character_preset: 'A', add_vibes: [{ scene: '씬1', name: 's1.png' }] });
    expect(r.isError).toBe(true);
  });

  test('readOutputImageForAgent: 경로 관문으로 읽고 검사, 맨 파일 이름이 아니면 읽지 않음, 없음·너무 큼·읽기 실패', async () => {
    const { s } = makeSession();
    const scene = s.scenes.get('씬1') as any;
    const inpaint = s.inpaints.get('변형1') as any;
    const PNG_B64 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]).toString('base64');
    const paths: string[] = [];
    const readData = async (p: string) => {
      paths.push(p);
      return PNG_B64;
    };
    const decode = async () => ({ width: 3, height: 2 });
    expect(await readOutputImageForAgent(s as any, scene, 's1.png', 100, { readData, decode })).toEqual({
      ok: true,
      base64: PNG_B64,
      bytes: 12,
      width: 3,
      height: 2,
      format: 'png',
    });
    await readOutputImageForAgent(s as any, inpaint, 'i1.png', 100, { readData, decode });
    expect(paths[0]).toMatch(/outs\/프로젝트\/씬1\/s1\.png$/);
    expect(paths[1]).toMatch(/inpaints\/프로젝트\/변형1\/i1\.png$/);
    for (const bad of ['a/b.png', 'a\\b.png', '..', '']) {
      expect(await readOutputImageForAgent(s as any, scene, bad, 100, { readData, decode })).toEqual({ ok: false, reason: 'missing' });
    }
    expect(paths).toHaveLength(2);
    expect(await readOutputImageForAgent(s as any, scene, 's1.png', 100, { readData: async () => undefined, decode })).toEqual({
      ok: false,
      reason: 'missing',
    });
    expect(await readOutputImageForAgent(s as any, scene, 's1.png', 5, { readData, decode })).toEqual({ ok: false, reason: 'too-large', bytes: 12 });
    expect(
      await readOutputImageForAgent(s as any, scene, 's1.png', 100, {
        readData: async () => {
          throw new Error('io');
        },
        decode,
      }),
    ).toEqual({ ok: false, reason: 'read-failed' });
  });

  test('저장: 바이브는 사람 화면과 같은 storeVibeImage(session, b, false, true)', async () => {
    index.imageService.storeVibeImage.mockResolvedValueOnce('vibe_saved.png');
    const s = new Session();
    expect(await storeImageForAgent(s, 'vibe', 'B64')).toEqual({ path: 'vibe_saved.png', srcWidth: 0, srcHeight: 0 });
    expect(index.imageService.storeVibeImage).toHaveBeenLastCalledWith(s, 'B64', false, true);
  });
});

// ── 3. 바이브 ──

describe('바이브 — 캐릭터 프리셋', () => {
  test('더하기(기본값·준 값)와 고치기 = 되돌리기 1항목, 있던 항목은 그대로 앞에, 되돌리기 한 번에 처음과 같음', async () => {
    const { s, a, vibe } = makeSession();
    const service = makeService();
    const recs: AgentActivityRecord[] = [];
    // 캐릭터 프리셋의 바이브 칸은 모델로 잠기지 않는다(화면 CharacterPresetInnerEditor) — V5 에서도 통과
    const { deps, reads } = depsWith(service, V5, recs);
    const before = json(s);
    const r = await call(deps, {
      revision: await listRev(deps),
      character_preset: 'A',
      add_vibes: [{ scene: '씬1', name: 's2.png' }, { path: 'C:\\v.png', strength: 0.3, info: 0.5 }],
      edit_vibes: [{ index: 0, strength: 0.9 }],
    });
    expect(r.isError).toBeFalsy();
    expect(reads).toEqual(['scene:씬1/s2.png', 'C:\\v.png']);
    expect(a.vibes[0]).toBe(vibe);
    expect(a.vibes.map((v) => [v.path, v.strength, v.info])).toEqual([
      ['vibe_old.png', 0.9, 1],
      ['vibenew_1.png', VIBE_NEW_DEFAULTS.strength, VIBE_NEW_DEFAULTS.info],
      ['vibenew_2.png', 0.3, 0.5],
    ]);
    expect(data(r)).toMatchObject({
      addedVibes: [{ source: { scene: '씬1', name: 's2.png', type: 'scene' }, strength: 0.6, info: 1 }, { source: 'C:\\v.png', strength: 0.3, info: 0.5 }],
      editedVibes: [{ index: 0, strength: 0.9, info: 1 }],
      vibeCount: 3,
      notes: [IMAGE_ATTACH_VIBE_NOTE],
    });
    expect(service.entries(s).past.map((x) => x.label)).toEqual([UNDO_TEXT.agentImageAttachPreset('A')]);
    expect(recs).toHaveLength(1);
    // 개정 번호가 사람의 바이브 값 변경을 잡는다
    const rev = await listRev(deps);
    a.vibes[0].strength = 0.1;
    expect(await listRev(deps)).not.toBe(rev);
    a.vibes[0].strength = 0.9;
    await service.undo(s);
    expect(json(s)).toBe(before);
  });

  test('고치기만: 이름표는 바이브 고치기, 같은 값이면 기록 없음, 목록 밖 번호는 거부', async () => {
    const { s, a } = makeSession();
    const service = makeService();
    const { deps } = depsWith(service);
    const same = await call(deps, { revision: await listRev(deps), character_preset: 'A', edit_vibes: [{ index: 0, strength: 0.6, info: 1 }] });
    expect(data(same)).toMatchObject({ ok: true, changed: false, note: IMAGE_ATTACH_NO_CHANGE });
    expect(service.entries(s).past).toHaveLength(0);
    const out = await call(deps, { revision: await listRev(deps), character_preset: 'A', edit_vibes: [{ index: 3, info: 0.2 }] });
    expect(out.isError).toBe(true);
    expect(text(out)).toContain('edit_vibes[0]');
    const r = await call(deps, { revision: await listRev(deps), character_preset: 'A', edit_vibes: [{ index: 0, info: 0.2 }] });
    expect(r.isError).toBeFalsy();
    expect(a.vibes[0].info).toBe(0.2);
    expect(data(r).notes).toEqual([IMAGE_ATTACH_VIBE_NOTE]);
    expect(service.entries(s).past.map((x) => x.label)).toEqual([UNDO_TEXT.agentVibeEditPreset('A')]);
  });
});

describe('바이브 — 공용 설정', () => {
  test('V4.5 레퍼런스 없음: 더하기와 고치기 = 되돌리기 1항목(살아 있는 배열 뒤에), 되돌리기 한 번에 처음과 같음', async () => {
    const { s, shared } = makeSession();
    shared.vibes = [VibeItem.fromJSON({ path: 'v0.png', info: 1, strength: 0.6 } as any)];
    const list = shared.vibes;
    const service = makeService();
    const { deps } = depsWith(service, V45);
    const before = json(s);
    const r = await call(deps, {
      revision: await presetRev(deps),
      add_vibes: [{ scene: '씬1', name: 's1.png', info: 0.7 }],
      edit_vibes: [{ index: 0, strength: 0.2 }],
    });
    expect(r.isError).toBeFalsy();
    expect(shared.vibes).toBe(list);
    expect(list.map((v: VibeItem) => [v.path, v.strength, v.info])).toEqual([
      ['v0.png', 0.2, 1],
      ['vibenew_1.png', 0.6, 0.7],
    ]);
    expect(data(r)).toMatchObject({ target: { kind: 'shared', workflow: 'SDImageGen' }, vibeCount: 2, editedVibes: [{ index: 0, strength: 0.2, info: 1 }] });
    expect(service.entries(s).past.map((x) => x.label)).toEqual([UNDO_TEXT.agentVibeAdd(1)]);
    await service.undo(s);
    expect(json(s)).toBe(before);
  });

  test('읽기: 공용 설정의 바이브는 번호·정보 추출·세기(경로 없음), 사람의 값 변경은 개정 번호를 바꿈', async () => {
    const { shared } = makeSession();
    shared.vibes = [VibeItem.fromJSON({ path: 'v0.png', info: 0.4, strength: 0.5 } as any)];
    const { deps } = depsWith(makeService());
    const read = data(await runAgentTool('preset_detail', {}, deps));
    expect(JSON.stringify(read)).toContain('"items":[{"index":0,"info":0.4,"strength":0.5}]');
    expect(JSON.stringify(read)).not.toContain('v0.png');
    const rev = read.revision;
    shared.vibes[0].info = 0.9;
    expect(await presetRev(deps)).not.toBe(rev);
    expect(canonicalString({ vibes: [{ path: 'x', info: 0.4, strength: 0.5 }] })).not.toBe(canonicalString({ vibes: [{ path: 'x', info: 0.9, strength: 0.5 }] }));
  });

  test('모델 잠금(화면 VibeButton 과 같음): 바이브를 받지 않는 모델·V4.5 의 켜진 레퍼런스(이 호출로 더하는 것까지) — 파일을 읽지 않음', async () => {
    const { s, shared } = makeSession();
    const service = makeService();
    const before = json(s);
    const v5 = depsWith(service, V5);
    const no = await call(v5.deps, { revision: await presetRev(v5.deps), add_vibes: ['C:\\v.png'] });
    expect(no.isError).toBe(true);
    expect(text(no)).toContain('바이브를 받지 않습니다');
    expect(v5.reads).toEqual([]);

    const v45 = depsWith(service, V45);
    // 이 호출로 레퍼런스를 함께 더하면 잠김
    const both = await call(v45.deps, { revision: await presetRev(v45.deps), add_references: ['C:\\r.png'], add_vibes: ['C:\\v.png'] });
    expect(both.isError).toBe(true);
    expect(text(both)).toContain('켜진 캐릭터 레퍼런스');
    // 이미 켜진 레퍼런스가 있으면 고치기도 잠김
    shared.characterReferences = [ReferenceItem.fromJSON({ path: 'r.png', info: 1, strength: 0.6, fidelity: 1, referenceType: 'character' } as any)];
    shared.vibes = [VibeItem.fromJSON({ path: 'v0.png', info: 1, strength: 0.6 } as any)];
    const edit = await call(v45.deps, { revision: await presetRev(v45.deps), edit_vibes: [{ index: 0, strength: 0.1 }] });
    expect(edit.isError).toBe(true);
    // 같은 호출에서 그 레퍼런스를 끄면 통과(끈 레퍼런스는 세지 않음)
    const off = await call(
      v45.deps,
      { revision: await presetRev(v45.deps), edit_references: [{ index: 0, enabled: false }], edit_vibes: [{ index: 0, strength: 0.1 }] },
      'plan',
    );
    expect(off.isError).toBeFalsy();
    expect(v45.reads).toEqual([]);
    expect(service.entries(s).past).toHaveLength(0);
    expect(JSON.parse(json(s)).p).toEqual(JSON.parse(before).p);
  });

  test('레퍼런스를 받지 않는 모델(V4)에서도 바이브만 붙이기는 통과, 레퍼런스와 함께면 레퍼런스 사유로 거부', async () => {
    const { s, shared } = makeSession();
    const service = makeService();
    const { deps } = depsWith(service, V4);
    const r = await call(deps, { revision: await presetRev(deps), add_vibes: ['C:\\v.png'] });
    expect(r.isError).toBeFalsy();
    expect(shared.vibes).toHaveLength(1);
    expect(service.entries(s).past.map((x) => x.label)).toEqual([UNDO_TEXT.agentVibeAdd(1)]);
    const both = await call(deps, { revision: await presetRev(deps), add_references: ['C:\\r.png'], add_vibes: ['C:\\w.png'] });
    expect(both.isError).toBe(true);
  });

  test('계획 모드: 생성 이미지 출처도 읽지 않고, 미리보기는 입력과 같은 꼴', async () => {
    const { s } = makeSession();
    const service = makeService();
    const { deps, reads, stores } = depsWith(service, V45);
    const before = json(s);
    const r = await call(deps, { revision: await presetRev(deps), add_vibes: [{ scene: '씬1', name: 's1.png', strength: 0.4 }] }, 'plan');
    expect(r.isError).toBeFalsy();
    expect(data(r)).toMatchObject({ preview: true, addVibes: [{ scene: '씬1', name: 's1.png', type: 'scene', strength: 0.4 }] });
    expect(data(r).notes).toContain(IMAGE_ATTACH_VIBE_NOTE);
    expect(reads).toEqual([]);
    expect(stores).toEqual([]);
    expect(json(s)).toBe(before);
    expect(service.entries(s).past).toHaveLength(0);
  });

  test('되돌리기 이름표: 레퍼런스와 바이브를 함께 더하면 한 이름표, 값만 함께 고치면 한 이름표', async () => {
    const { s, shared } = makeSession();
    const service = makeService();
    const { deps } = depsWith(service, V4);
    // V4 는 레퍼런스를 받지 않으므로 이름표 함수만 직접 본다(공용 설정 — preset null)
    const label = (deps.writer as AgentWriteOps).undoLabels!.imageAttach!;
    expect(label(null, 1, 0, 2, 0)).toBe(UNDO_TEXT.agentImageAddShared(1, 2));
    expect(label(null, 0, 1, 0, 1)).toBe(UNDO_TEXT.agentImageValueEdit(2));
    expect(label(null, 0, 0, 0, 2)).toBe(UNDO_TEXT.agentVibeEdit(2));
    expect(label(null, 2, 0, 0, 0)).toBe(UNDO_TEXT.agentReferenceAdd(2));
    expect(label('A', 0, 1, 0, 1)).toBe(UNDO_TEXT.agentImageEditPreset('A'));
    expect(label('A', 0, 1, 0, 0)).toBe(UNDO_TEXT.agentReferenceEditPreset('A'));
    expect(shared.vibes).toEqual([]);
    expect(service.entries(s).past).toHaveLength(0);
  });
});
