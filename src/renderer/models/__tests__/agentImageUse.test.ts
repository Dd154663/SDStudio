// image_derive(생성 이미지로 새것 만들기)를 실제 객체(Session·Scene)·실제 되돌리기 서비스·실제 실행기 배선(agentWriteRuntime)으로 확인한다.
// 앱 쪽 파일(agentImageUseApp)만 가짜로 바꾼다(파일 복사·이미지 읽기·저장 대신 메모리에서).
//   · copy: 복제(같은 씬)·다른 종류 씬으로 복사·없는 이름(전부 알림, 아무것도 안 함)·경로 구분자·되돌리기 1항목·계획 모드
//   · new_variant: 두 워크플로우·미러 거부·구성 세 값·조합 승계·변형 씬 결과에서·이름 자동(호출 안에서 겹치지 않음)·여러 항목 1항목·
//     개정 번호 불일치·저장 뒤 재확인 실패(등록 없음, 파일 남음 알림)·사전 세팅 없음
//   · mask: 비율 → 픽셀(8px 칸, 바깥쪽)·이미지 밖 자르기·넓이 0 거부·9개 거부·i2i 에 mask 거부

jest.mock('..', () => ({
  isMobile: false,
  backend: {
    lookupTag: async () => undefined,
    getConfig: async () => ({}),
    searchTags: async () => [],
    queryProjectLock: jest.fn(async () => ({ locked: true, mine: true })),
  },
  gameService: { getOutputs: (_s: unknown, sc: { imageMap: string[] }) => [...sc.imageMap] },
  imageService: {},
  taskQueueService: {},
  promptService: {},
  globalPieceService: { library: new Map() },
  workFlowService: {},
  trashService: { getDeletedScenes: () => [] },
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

const mockUse = {
  copies: [] as { from: string; to: string; names: string[]; kind: string }[],
  reads: [] as { scene: string; name: string; workflow: string; layout: string }[],
  stores: [] as { mask: unknown }[],
  /** 바깥 이미지로 읽은 것(variantReadImage) */
  imageReads: [] as { base64: string; workflow: string }[],
  failRead: new Set<string>(),
  noSetup: false,
  /** 저장마다 부르는 것(저장하는 사이의 변화 흉내) */
  storeHook: undefined as undefined | (() => void),
};

jest.mock('../agentImageUseApp', () => {
  const { runInAction } = jest.requireActual('mobx');
  const { UNDO_TEXT } = jest.requireActual('../undoService');
  const { InpaintScene } = jest.requireActual('../types');
  return {
    imageCopiesForAgent: async (
      s: any,
      src: any,
      dst: any,
      names: readonly string[],
      kind: string,
      o: { service: any; copyLabel?: (count: number, sceneName: string) => string },
    ) => {
      mockUse.copies.push({ from: src.name, to: dst.name, names: [...names], kind });
      await Promise.resolve();
      const created = names.map((n) => `c_${n}`);
      runInAction(() => {
        dst.imageMap = dst.imageMap.concat(created);
      });
      // 실제 함수(copyImagesRecorded)와 같이: copyLabel 이 오면 그것, 없으면 화면 이름표
      const label = o.copyLabel
        ? o.copyLabel(created.length, dst.name)
        : kind === 'duplicate'
          ? UNDO_TEXT.imageDuplicate(created.length, dst.name)
          : UNDO_TEXT.imageCopyTo(created.length, dst.name);
      o.service.record(s, {
        label,
        undo: () => runInAction(() => (dst.imageMap = dst.imageMap.filter((f: string) => !created.includes(f)))),
        redo: () => runInAction(() => (dst.imageMap = dst.imageMap.concat(created))),
      });
      return { created, failed: 0 };
    },
    readVariantForAgent: async (_s: any, src: any, name: string, workflow: string, layout: string) => {
      mockUse.reads.push({ scene: src.name, name, workflow, layout });
      await Promise.resolve();
      const inherited = src.type === 'inpaint' && !!src.comboMode;
      if (mockUse.noSetup && layout !== 'single' && !inherited) return { ok: false, reason: 'no-setup' };
      if (mockUse.failRead.has(name)) return { ok: false, reason: 'read-failed', detail: 'nope' };
      const used = inherited ? src.comboMode : layout;
      return {
        ok: true,
        draft: { src, name, workflow, layout: used },
        width: 1000,
        height: 1500,
        resolution: { width: 1024, height: 1536 },
        paidNotice: '1MP 초과',
        layout: used,
        inherited,
        fromCurrent: used !== 'single' && src.type === 'inpaint' && !inherited,
      };
    },
    readVariantImageForAgent: async (base64: string, workflow: string) => {
      mockUse.imageReads.push({ base64, workflow });
      await Promise.resolve();
      if (base64.includes('BROKEN')) return { ok: false, reason: 'decode-failed' };
      return {
        ok: true,
        draft: { workflow, layout: 'single' },
        width: 800,
        height: 600,
        resolution: { width: 832, height: 640 },
        layout: 'single',
        inherited: false,
        fromCurrent: false,
      };
    },
    storeVariantForAgent: async (_s: any, draft: any, mask: unknown) => {
      mockUse.stores.push({ mask });
      await Promise.resolve();
      mockUse.storeHook?.();
      draft.stored = true;
      return mask ? ['img.png', 'mask.png'] : ['img.png'];
    },
    assignVariantsForAgent: (s: any, items: readonly { draft: any; name: string }[], label: string, o: { service: any }) => {
      if (items.some((it) => !it.draft.stored || s.inpaints.has(it.name))) return { ok: false, reason: 'x' };
      const scenes = items.map((it) => {
        const sc = new InpaintScene();
        sc.name = it.name;
        sc.workflowType = it.draft.workflow === 'inpaint' ? 'SDInpaint' : 'SDI2I';
        return sc;
      });
      scenes.forEach((sc: any) => s.addScene(sc));
      const g = o.service.beginGroup(s, label);
      g.add({ label, undo: () => {}, redo: () => {} });
      g.commit();
      return { ok: true };
    },
  };
});

import { InpaintScene, PromptPiece, Scene, Session } from '../types';
import { UndoService, UNDO_TEXT } from '../undoService';
import { flushSceneFieldEdit } from '../sceneFieldUndo';
import { agentRuntimeDeps } from '../agent/agentRuntime';
import { agentWriteOps } from '../agent/agentWriteRuntime';
import { AGENT_ACTIONS, AgentReadDeps } from '../agent/agentReadTools';
import { callEndpointAction, endpointToolList } from '../agent/agentEndpoint';
import {
  IMAGE_USE_DEF,
  IMAGE_USE_FILES_LEFT,
  IMAGE_USE_MASK_I2I,
  IMAGE_USE_NAME_PATH,
  IMAGE_USE_NO_MASK_NOTE,
  IMAGE_USE_NO_SETUP,
  IMAGE_USE_NOT_LISTED,
  IMAGE_USE_OUTSIDE_NAME_NOTE,
  IMAGE_USE_OUTSIDE_SINGLE_NOTE,
  IMAGE_USE_OUTSIDE_WITH_SCENE,
  nextVariantName,
} from '../agent/agentImageUse';
import { IMAGE_ATTACH_ATTACHMENT_ONLY_IN_APP } from '../agent/agentImageAttach';
import { withAttachmentReader } from '../agent/agentChatAttachment';
import { MASK_GRID, ratioRectToPixels, ratioRectsToPixels } from '../agent/agentMaskRects';
import { resetIssuedRevisionsForTest } from '../agent/agentRevisionMemory';
import type { ActionKind, AgentWriteReadiness } from '../agent/agentActions';
import type { AgentPermissionMode } from '../agent/agentPermission';
import type { AgentActivityRecord } from '../agentActivity';

const appStateMock = jest.requireMock('../AppService').appState;

const KINDS: ActionKind[] = ['read', 'edit', 'delete', 'create'];
const okWrite: AgentWriteReadiness = { projectOpen: true, readOnlyMirror: false, lockMine: true, resourceBusy: false, editingScenes: [] };

const data = (r: any) => r.structuredContent as any;
const text = (r: any) => r.content?.[0]?.text as string;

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
  s.name = 'p';
  s.id = 'uuid-image-use';
  const a = addScene(s, 'A', ['a1.png', 'a2.png', 'a3.png']);
  const b = addScene(s, 'B', ['b1.png']);
  const v = addScene(s, 'V', ['v1.png'], true);
  appStateMock.curSession = s;
  return { s, a, b, v };
}

function depsWith(service: UndoService, recs?: AgentActivityRecord[]): AgentReadDeps {
  return { ...agentRuntimeDeps(), writer: agentWriteOps({ service, ...(recs ? { activity: (r: AgentActivityRecord) => recs.push(r) } : {}) }) };
}

function call(deps: AgentReadDeps, tool: string, args: unknown, mode: AgentPermissionMode = 'edit-auto') {
  return callEndpointAction(AGENT_ACTIONS, tool, args, { platform: 'desktop', deps, write: okWrite, connection: 'mcp' }, mode, KINDS);
}

const labels = (service: UndoService, s: Session) => service.entries(s).past.map((e) => e.label);

async function variantRevision(deps: AgentReadDeps): Promise<string> {
  return data(await call(deps, 'scene_read', { type: 'inpaint' })).listRevision;
}

beforeEach(() => {
  resetIssuedRevisionsForTest();
  mockUse.copies = [];
  mockUse.reads = [];
  mockUse.stores = [];
  mockUse.imageReads = [];
  mockUse.failRead.clear();
  mockUse.noSetup = false;
  mockUse.storeHook = undefined;
});
afterEach(() => flushSceneFieldEdit());

describe('정의·입력 검사', () => {
  test('종류 create·되돌리기·확인 없음, 설명 600자 이하, 스키마에 $ref·oneOf 없음', () => {
    expect({ kind: IMAGE_USE_DEF.kind, hc: IMAGE_USE_DEF.humanConfirm, rec: IMAGE_USE_DEF.recovery }).toEqual({ kind: 'create', hc: false, rec: 'undo' });
    expect(IMAGE_USE_DEF.description.length).toBeLessThanOrEqual(600);
    expect(JSON.stringify(IMAGE_USE_DEF.inputSchema)).not.toMatch(/\$ref|oneOf|anyOf|allOf|nullable/);
  });

  test('copy: 이름은 경로가 아닌 파일 이름만, op마다 받는 칸', () => {
    expect(IMAGE_USE_DEF.parse({ op: 'copy', scene: 'A', names: ['a1.png'] })).toEqual({ op: 'copy', type: 'scene', scene: 'A', names: ['a1.png'], toType: 'scene' });
    expect(() => IMAGE_USE_DEF.parse({ op: 'copy', scene: 'A', names: ['x/a1.png'] })).toThrow(IMAGE_USE_NAME_PATH('names[0]'));
    expect(() => IMAGE_USE_DEF.parse({ op: 'copy', scene: 'A', names: ['x\\a1.png'] })).toThrow('파일 이름만');
    expect(() => IMAGE_USE_DEF.parse({ op: 'copy', scene: 'A', names: ['a1.png'], workflow: 'i2i' })).toThrow('op copy에는 workflow');
    expect(() => IMAGE_USE_DEF.parse({ op: 'copy', scene: 'A', names: [] })).toThrow();
    expect(() => IMAGE_USE_DEF.parse({ op: 'move', scene: 'A', names: ['a'] })).toThrow("'copy' 또는 'new_variant'");
  });

  test('new_variant: 워크플로우는 i2i·inpaint만(미러 거부), 구성 기본 single, mask는 inpaint만·8개까지', () => {
    const base = { op: 'new_variant', list_revision: 'last_read', items: [{ scene: 'A', name: 'a1.png' }] };
    expect(IMAGE_USE_DEF.parse({ ...base, workflow: 'i2i' })).toMatchObject({ workflow: 'i2i', layout: 'single', type: 'scene' });
    expect(() => IMAGE_USE_DEF.parse({ ...base, workflow: 'mirror' })).toThrow('미러');
    expect(() => IMAGE_USE_DEF.parse({ ...base, workflow: 'SDMirror' })).toThrow();
    expect(() => IMAGE_USE_DEF.parse({ ...base, workflow: 'i2i', prompt_layout: 'combo' })).toThrow('prompt_layout');
    expect(() => IMAGE_USE_DEF.parse({ ...base, workflow: 'i2i', items: [{ scene: 'A', name: 'a1.png', mask: { rects: [{ x: 0, y: 0, w: 0.5, h: 0.5 }] } }] })).toThrow(
      IMAGE_USE_MASK_I2I('items[0]'),
    );
    const nine = Array.from({ length: 9 }, () => ({ x: 0, y: 0, w: 0.1, h: 0.1 }));
    expect(() => IMAGE_USE_DEF.parse({ ...base, workflow: 'inpaint', items: [{ scene: 'A', name: 'a1.png', mask: { rects: nine } }] })).toThrow('1~8');
    expect(() => IMAGE_USE_DEF.parse({ ...base, workflow: 'inpaint', items: [{ scene: 'A', name: 'a1.png', mask: { rects: [{ x: 0, y: 0, w: 0, h: 0.1 }] } }] })).toThrow('0보다');
    expect(() => IMAGE_USE_DEF.parse({ ...base, workflow: 'inpaint', items: [{ scene: 'A', name: 'a1.png', mask: { rects: [{ x: -0.1, y: 0, w: 0.5, h: 0.1 }] } }] })).toThrow('0~1');
    expect(() => IMAGE_USE_DEF.parse({ op: 'new_variant', workflow: 'i2i', items: base.items })).toThrow('list_revision');
  });
});

describe('마스크 사각형(비율 → 원본 픽셀)', () => {
  test('8px 칸에 맞춰 바깥쪽으로, 이미지 밖은 자름', () => {
    expect(MASK_GRID).toBe(8);
    expect(ratioRectToPixels({ x: 0.25, y: 0.5, w: 0.5, h: 0.25 }, 1000, 1500)).toEqual({ x: 248, y: 744, w: 504, h: 384 });
    expect(ratioRectToPixels({ x: 0, y: 0, w: 1, h: 1 }, 1000, 1500)).toEqual({ x: 0, y: 0, w: 1000, h: 1500 });
    // 오른쪽·아래로 넘치면 이미지 끝에서 자름(1003 은 8 배수가 아님 — 끝은 이미지 크기)
    expect(ratioRectToPixels({ x: 0.9, y: 0.9, w: 0.5, h: 0.5 }, 1003, 1003)).toEqual({ x: 896, y: 896, w: 107, h: 107 });
  });

  test('넓이 0(완전히 밖)은 거부', () => {
    expect(ratioRectToPixels({ x: 1, y: 0, w: 0.2, h: 0.2 }, 1000, 1000)).toBeUndefined();
    expect(ratioRectsToPixels([{ x: 0, y: 0, w: 0.1, h: 0.1 }, { x: 0, y: 1, w: 0.1, h: 0.1 }], 1000, 1000)).toEqual({
      ok: false,
      problems: [expect.stringContaining('rects[1]')],
    });
  });

  test('이름 자동: 원본 씬 이름 + 번호, 목록·이미 정한 이름을 피함', () => {
    expect(nextVariantName(new Set(['A0']), 'A', [])).toBe('A1');
    expect(nextVariantName(new Set(['A0']), 'A', ['A1'])).toBe('A2');
  });
});

describe('copy', () => {
  test('같은 씬 복제 — 새 이름, 되돌리기 1항목(화면 이름표), 활동 기록', async () => {
    const { s, a } = makeSession();
    const service = makeService();
    const recs: AgentActivityRecord[] = [];
    const deps = depsWith(service, recs);
    const r = await call(deps, 'image_derive', { op: 'copy', scene: 'A', names: ['a1.png', 'a2.png'] });
    expect(data(r)).toMatchObject({ ok: true, op: 'copy', created: ['c_a1.png', 'c_a2.png'], to: { type: 'scene', scene: 'A' } });
    expect(mockUse.copies).toEqual([{ from: 'A', to: 'A', names: ['a1.png', 'a2.png'], kind: 'duplicate' }]);
    expect(a.imageMap).toContain('c_a2.png');
    expect(labels(service, s)).toEqual([UNDO_TEXT.agentImageCopy('duplicate', 2, 'A')]);
    expect(recs.map((x) => ({ tool: x.tool, label: x.label }))).toEqual([
      { tool: 'image_derive', label: UNDO_TEXT.agentImageCopy('duplicate', 2, 'A') },
    ]);
  });

  test('생성 씬 → 변형 씬으로 복사(다른 종류)', async () => {
    const { s, v } = makeSession();
    const service = makeService();
    const r = await call(depsWith(service), 'image_derive', { op: 'copy', scene: 'A', names: ['a3.png'], to: 'V', to_type: 'inpaint' });
    expect(data(r)).toMatchObject({ ok: true, from: { type: 'scene', scene: 'A' }, to: { type: 'inpaint', scene: 'V' } });
    expect(mockUse.copies[0].kind).toBe('copy');
    expect(v.imageMap).toEqual(['v1.png', 'c_a3.png']);
    expect(labels(service, s)).toEqual([UNDO_TEXT.agentImageCopy('copy', 1, 'V')]);
  });

  test('없는 이름이 하나라도 있으면 아무것도 하지 않고 모두 알림', async () => {
    makeSession();
    const r = await call(depsWith(makeService()), 'image_derive', { op: 'copy', scene: 'A', names: ['a1.png', 'x.png', 'y.png'], to: 'B' });
    expect(text(r)).toContain('「x.png」');
    expect(text(r)).toContain('「y.png」');
    expect(text(r)).toContain(IMAGE_USE_NOT_LISTED);
    expect(mockUse.copies).toEqual([]);
  });

  test('계획 모드 = 미리보기만', async () => {
    const { s } = makeSession();
    const service = makeService();
    const r = await call(depsWith(service), 'image_derive', { op: 'copy', scene: 'A', names: ['a1.png'], to: 'B' }, 'plan');
    expect(data(r)).toMatchObject({ preview: true, kind: 'copy', names: ['a1.png'] });
    expect(mockUse.copies).toEqual([]);
    expect(labels(service, s)).toEqual([]);
  });
});

describe('new_variant', () => {
  test('i2i — 여러 항목(같은 씬 둘 포함) = 이름 자동·되돌리기 1항목, 해상도·1MP 안내', async () => {
    const { s } = makeSession();
    addScene(s, 'A0', [], true);
    const service = makeService();
    const deps = depsWith(service);
    const rev = await variantRevision(deps);
    const r = await call(deps, 'image_derive', {
      op: 'new_variant',
      list_revision: rev,
      workflow: 'i2i',
      items: [
        { scene: 'A', name: 'a1.png' },
        { scene: 'A', name: 'a2.png' },
        { scene: 'B', name: 'b1.png' },
      ],
    });
    const d = data(r);
    expect(d.created.map((x: any) => x.scene)).toEqual(['A1', 'A2', 'B0']);
    expect(d.created[0]).toMatchObject({ resolution: '1024x1536', paid: '1MP 초과', prompt_layout: 'single', from: { scene: 'A', image: 'a1.png' } });
    expect(d.created[0].note).toBeUndefined();
    expect(['A1', 'A2', 'B0'].every((n) => s.inpaints.has(n))).toBe(true);
    expect(labels(service, s)).toEqual([UNDO_TEXT.agentVariantSceneCreate(['A1', 'A2', 'B0'])]);
    expect(typeof d.listRevision).toBe('string');
  });

  test('inpaint — mask 없으면 생성 안 됨 안내, mask는 원본 픽셀로 저장', async () => {
    makeSession();
    const deps = depsWith(makeService());
    const rev = await variantRevision(deps);
    const r = await call(deps, 'image_derive', {
      op: 'new_variant',
      list_revision: rev,
      workflow: 'inpaint',
      items: [{ scene: 'A', name: 'a1.png', mask: { rects: [{ x: 0.25, y: 0.5, w: 0.5, h: 0.25 }] } }, { scene: 'B', name: 'b1.png' }],
    });
    const d = data(r);
    expect(d.created[0].mask).toEqual([{ x: 248, y: 744, w: 504, h: 384 }]);
    expect(d.created[1].note).toBe(IMAGE_USE_NO_MASK_NOTE);
    expect(mockUse.stores.map((x) => x.mask)).toEqual([[{ x: 248, y: 744, w: 504, h: 384 }], undefined]);
    expect(mockUse.reads.map((x) => x.workflow)).toEqual(['inpaint', 'inpaint']);
  });

  test('이미지 밖 mask는 읽은 크기로 판정해 아무것도 만들지 않음', async () => {
    const { s } = makeSession();
    const deps = depsWith(makeService());
    const rev = await variantRevision(deps);
    const r = await call(deps, 'image_derive', {
      op: 'new_variant',
      list_revision: rev,
      workflow: 'inpaint',
      items: [{ scene: 'A', name: 'a1.png', mask: { rects: [{ x: 1, y: 1, w: 0.5, h: 0.5 }] } }],
    });
    expect(text(r)).toContain('넓이가 없습니다');
    expect(mockUse.stores).toEqual([]);
    expect(s.inpaints.size).toBe(1);
  });

  test('구성 세 값이 읽기로 넘어가고, 조합 모드 변형 씬 원본은 승계(넘긴 값 무시 안내)', async () => {
    const { s, v } = makeSession();
    (v as any).comboMode = 'snapshot';
    const deps = depsWith(makeService());
    for (const layout of ['single', 'shared', 'snapshot']) {
      await call(deps, 'image_derive', { op: 'new_variant', list_revision: await variantRevision(deps), workflow: 'i2i', prompt_layout: layout, items: [{ scene: 'A', name: 'a1.png' }] });
    }
    expect(mockUse.reads.map((x) => x.layout)).toEqual(['single', 'shared', 'snapshot']);
    // 변형 씬 결과에서(원본 type inpaint)
    const r = await call(deps, 'image_derive', {
      op: 'new_variant',
      list_revision: await variantRevision(deps),
      type: 'inpaint',
      workflow: 'inpaint',
      prompt_layout: 'shared',
      items: [{ scene: 'V', name: 'v1.png' }],
    });
    const d = data(r);
    expect(d.created[0]).toMatchObject({ scene: 'V0', prompt_layout: 'snapshot', inherited: true });
    expect(d.notes.join(' ')).toContain('prompt_layout을 쓰지 않고');
    expect(s.inpaints.has('V0')).toBe(true);
  });

  test('목록 번호가 다르면 아무것도 읽지 않음', async () => {
    makeSession();
    const r = await call(depsWith(makeService()), 'image_derive', { op: 'new_variant', list_revision: 'r1.x.y', workflow: 'i2i', items: [{ scene: 'A', name: 'a1.png' }] });
    expect(text(r)).toContain('list_revision');
    expect(mockUse.reads).toEqual([]);
  });

  test('저장하는 사이 변형 씬 목록이 바뀌면 등록하지 않고 파일이 남았다고 알림', async () => {
    const { s } = makeSession();
    const service = makeService();
    const deps = depsWith(service);
    const rev = await variantRevision(deps);
    mockUse.storeHook = () => {
      if (!s.inpaints.has('X')) addScene(s, 'X', [], true);
    };
    const r = await call(deps, 'image_derive', { op: 'new_variant', list_revision: rev, workflow: 'i2i', items: [{ scene: 'A', name: 'a1.png' }] });
    expect(text(r)).toContain(IMAGE_USE_FILES_LEFT);
    expect(data(r)?.ok).not.toBe(true);
    expect(s.inpaints.has('A0')).toBe(false);
    expect(labels(service, s)).toEqual([]);
  });

  test('읽기 실패·사전 세팅 없음은 모두 알리고 아무것도 저장하지 않음', async () => {
    makeSession();
    const deps = depsWith(makeService());
    mockUse.failRead.add('a1.png');
    mockUse.noSetup = true;
    const r = await call(deps, 'image_derive', {
      op: 'new_variant',
      list_revision: await variantRevision(deps),
      workflow: 'i2i',
      prompt_layout: 'shared',
      items: [{ scene: 'B', name: 'b1.png' }],
    });
    expect(text(r)).toContain(IMAGE_USE_NO_SETUP);
    mockUse.noSetup = false;
    const r2 = await call(deps, 'image_derive', { op: 'new_variant', list_revision: await variantRevision(deps), workflow: 'i2i', items: [{ scene: 'A', name: 'a1.png' }] });
    expect(text(r2)).toContain('읽지 못했습니다');
    expect(mockUse.stores).toEqual([]);
  });

  test('계획 모드 = 미리보기(이름·마스크 수), 읽지도 않음', async () => {
    const { s } = makeSession();
    const deps = depsWith(makeService());
    const r = await call(
      deps,
      'image_derive',
      { op: 'new_variant', list_revision: await variantRevision(deps), workflow: 'inpaint', items: [{ scene: 'A', name: 'a1.png', mask: { rects: [{ x: 0, y: 0, w: 1, h: 1 }] } }] },
      'plan',
    );
    expect(data(r)).toMatchObject({ preview: true, changes: [{ scene: 'A0', maskRects: 1 }] });
    expect(mockUse.reads).toEqual([]);
    expect(s.inpaints.size).toBe(1);
  });
});

// ── 프로젝트 바깥의 이미지로 새 변형 씬(2026-12-13 — PC 파일·앱 안 대화에 붙인 이미지) ──

describe('new_variant — 바깥 이미지 항목(path·attachment)', () => {
  /** PC 파일 읽기와(주면) 붙인 이미지 읽기를 가짜로 끼운 deps */
  function outsideDeps(service: UndoService, attachment = true): AgentReadDeps {
    const base = depsWith(service);
    const withPath: AgentReadDeps = {
      ...base,
      writer: {
        ...(base.writer as NonNullable<AgentReadDeps['writer']>),
        imageAttachRead: async (p: string) =>
          p.includes('missing')
            ? { ok: false, reason: 'missing' }
            : { ok: true, base64: `PATH:${p}`, bytes: 10, width: 800, height: 600, format: 'png' },
      },
    };
    return attachment
      ? withAttachmentReader(withPath, async (index) =>
          index === 9
            ? { ok: false, reason: 'missing' }
            : { ok: true, base64: `ATT:${index}`, bytes: 10, width: 800, height: 600, format: 'jpeg' },
        )
      : withPath;
  }

  test('PC 파일·붙인 이미지·생성 이미지를 한 호출에: 이름은 「이미지+번호」(생성 씬·변형 씬 어느 쪽과도 겹치지 않게), 구성은 single, 되돌리기 1항목', async () => {
    const { s } = makeSession();
    addScene(s, '이미지0', []);
    const service = makeService();
    const deps = outsideDeps(service);
    const r = await call(deps, 'image_derive', {
      op: 'new_variant',
      list_revision: await variantRevision(deps),
      workflow: 'inpaint',
      prompt_layout: 'shared',
      items: [{ path: 'C:\\pics\\x.png' }, { attachment: 2, mask: { rects: [{ x: 0, y: 0, w: 0.5, h: 0.5 }] } }, { scene: 'A', name: 'a1.png' }],
    });
    expect(r.isError).toBeFalsy();
    const d = data(r);
    expect(d.created.map((c: any) => [c.scene, c.from, c.prompt_layout, c.resolution])).toEqual([
      ['이미지1', { path: 'C:\\pics\\x.png' }, 'single', '832x640'],
      ['이미지2', { attachment: 2 }, 'single', '832x640'],
      ['A0', { scene: 'A', image: 'a1.png' }, 'shared', '1024x1536'],
    ]);
    expect(d.created[1].mask).toHaveLength(1);
    expect(d.notes).toEqual(expect.arrayContaining([IMAGE_USE_OUTSIDE_NAME_NOTE, IMAGE_USE_OUTSIDE_SINGLE_NOTE]));
    expect(mockUse.imageReads).toEqual([
      { base64: 'PATH:C:\\pics\\x.png', workflow: 'inpaint' },
      { base64: 'ATT:2', workflow: 'inpaint' },
    ]);
    expect(mockUse.reads).toEqual([{ scene: 'A', name: 'a1.png', workflow: 'inpaint', layout: 'shared' }]);
    expect(['이미지1', '이미지2', 'A0'].every((n) => s.inpaints.has(n))).toBe(true);
    expect(labels(service, s)).toHaveLength(1);
  });

  test('읽지 못하면 사유를 모아 아무것도 만들지 않는다: 앱 안 대화가 아닌 연결의 attachment, 없는 번호, 없는 파일, 열리지 않는 이미지', async () => {
    const { s } = makeSession();
    const service = makeService();
    const mcp = outsideDeps(service, false);
    const r = await call(mcp, 'image_derive', {
      op: 'new_variant',
      list_revision: await variantRevision(mcp),
      workflow: 'i2i',
      items: [{ attachment: 1 }, { path: 'C:\\missing.png' }, { path: 'C:\\BROKEN.png' }],
    });
    expect(r.isError).toBe(true);
    const t = text(r);
    expect(t).toContain(`items[0] 「대화에 붙인 이미지 1」: ${IMAGE_ATTACH_ATTACHMENT_ONLY_IN_APP}`);
    expect(t).toContain('items[1] 「C:\\missing.png」: 그 경로에 파일이 없습니다');
    expect(t).toContain('items[2] 「C:\\BROKEN.png」: 이미지를 열지 못했습니다');
    expect(s.inpaints.size).toBe(1);
    expect(mockUse.stores).toEqual([]);

    const inApp = outsideDeps(service);
    const gone = await call(inApp, 'image_derive', {
      op: 'new_variant',
      list_revision: await variantRevision(inApp),
      workflow: 'i2i',
      items: [{ attachment: 9 }],
    });
    expect(gone.isError).toBe(true);
    expect(text(gone)).toContain('대화에 붙인 이미지 9');
    expect(s.inpaints.size).toBe(1);
    expect(labels(service, s)).toHaveLength(0);
  });
});
