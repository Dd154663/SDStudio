// AI 에이전트 묶음 5 파트 2 — image_mark·delete 의 target: 'image'·trash_restore 의 target: 'image'·scene_read 의 trash + names 를
// 실제 객체(Session·Scene)·실제 되돌리기 서비스·실제 실행기 배선(agentWriteRuntime)으로 확인한다. 앱 쪽 파일(agentImageTrashApp)만 가짜로 바꾼다
// (파일 이동 대신 imageMap·휴지통 목록을 메모리에서 옮기고, 표시는 실제 markImagesRecorded 에 가짜 ops 를 넘긴다).
//   · 입력 검사(갈래마다 칸·옛 갈래의 글 그대로)·권한 모드(지우기는 자동에서만, 표시·되살리기는 편집 자동부터, 계획은 미리보기만)
//   · image_mark: 절대값·전부 아니면 전무·북마크 하나·북마크 저장 막힘 거부·같은 이름 씬의 공유 알림·되돌리기 1항목
//   · 이미지 삭제: 즐겨찾기 남김(include_favorites 로만)·「즐겨찾기 빼고 전부」의 건너뜀·trashedAt·되돌리기 1항목·실행 직전 재계산
//   · 되살리기: trashedAt 대조·같은 이름 거부·씬 휴지통의 씬·씬마다 1항목
//   · 휴지통 목록(최근 먼저·쪽 나누기·없는 씬)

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
  trashService: { getDeletedScenes: () => mockApp.deletedScenes },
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

interface MockBinEntry {
  filename: string;
  deletedAt: number;
  byAgent?: true;
}
const mockApp = {
  blocked: false as boolean | null,
  bookmarks: new Map<string, string>(),
  bins: new Map<string, MockBinEntry[]>(),
  deletedScenes: [] as { type: string; name: string; originalName?: string }[],
  clock: 1_765_000_000_000,
  /** 다음 put 에서 옮기지 못할 파일(잠금 흉내) */
  failNext: new Set<string>(),
  puts: [] as { scene: string; files: string[] }[],
  restores: [] as { scene: string; files: string[] }[],
};

jest.mock('../agentImageTrashApp', () => {
  const { markImagesRecorded } = jest.requireActual('../imageStateUndo');
  const { runInAction } = jest.requireActual('mobx');
  const ops = {
    setImageMain: (_s: unknown, sc: { mains: string[] }, f: string, on: boolean) =>
      runInAction(() => {
        sc.mains = on ? (sc.mains.includes(f) ? sc.mains : sc.mains.concat([f])) : sc.mains.filter((x) => x !== f);
      }),
    getImageBookmark: (p: string, sc: string) => mockApp.bookmarks.get(p + ':' + sc),
    setImageBookmark: async (p: string, sc: string, f: string | undefined) => {
      if (f) mockApp.bookmarks.set(p + ':' + sc, f);
      else mockApp.bookmarks.delete(p + ':' + sc);
    },
    applyImageOrder: () => false,
    applyRanking: () => {},
    refreshScene: async () => {},
  };
  const toBin = (sc: { name: string; imageMap: string[]; mains: string[] }, files: string[]) => {
    runInAction(() => {
      sc.imageMap = sc.imageMap.filter((f) => !files.includes(f));
      sc.mains = sc.mains.filter((f) => !files.includes(f));
    });
    const list = (mockApp.bins.get(sc.name) ?? []).filter((x) => !files.includes(x.filename));
    mockApp.bins.set(sc.name, list.concat(files.map((filename) => ({ filename, deletedAt: (mockApp.clock += 1000), byAgent: true as const }))));
  };
  const fromBin = (sc: { name: string; imageMap: string[] }, files: string[]) => {
    runInAction(() => {
      sc.imageMap = sc.imageMap.concat(files);
    });
    mockApp.bins.set(
      sc.name,
      (mockApp.bins.get(sc.name) ?? []).filter((x) => !files.includes(x.filename)),
    );
  };
  return {
    readImageBinForAgent: async (_s: unknown, sc: { name: string }) => [...(mockApp.bins.get(sc.name) ?? [])],
    imageBookmarkBlockedForAgent: () => mockApp.blocked,
    markImagesForAgent: (s: unknown, plans: unknown, label: string, o: { service: unknown }) => markImagesRecorded(s, plans, label, { service: o.service, ops }),
    beginImageBinForAgent: (s: unknown, o: { service: any }) => {
      let moved: { sc: any; files: string[] }[] = [];
      return {
        put: (sc: any, files: readonly string[]) => {
          const ok = files.filter((f) => sc.imageMap.includes(f) && !mockApp.failNext.has(f));
          const failed = files.filter((f) => !ok.includes(f));
          mockApp.puts.push({ scene: sc.name, files: [...files] });
          toBin(sc, ok);
          if (ok.length > 0) moved = moved.concat([{ sc, files: ok }]);
          return Promise.resolve({ moved: ok, failed });
        },
        commit: () => {
          if (moved.length === 0) return false;
          const done = moved;
          const g = o.service.beginGroup(s, 'imageDelete');
          g.add({
            label: 'imageDelete',
            undo: () => done.forEach((m) => fromBin(m.sc, m.files)),
            redo: () => done.forEach((m) => toBin(m.sc, m.files)),
          });
          return g.commit();
        },
      };
    },
    bringBackImagesForAgent: async (s: unknown, sc: any, files: readonly string[], o: { service: any }) => {
      mockApp.restores.push({ scene: sc.name, files: [...files] });
      const inBin = (mockApp.bins.get(sc.name) ?? []).map((x) => x.filename);
      const missing = files.filter((f) => !inBin.includes(f));
      const failed = files.filter((f) => inBin.includes(f) && sc.imageMap.includes(f));
      const restored = files.filter((f) => !missing.includes(f) && !failed.includes(f));
      fromBin(sc, restored);
      if (restored.length > 0) {
        const g = o.service.beginGroup(s, `휴지통 복원: 이미지 ${restored.length}장(${sc.name})`);
        g.add({ label: 'restore', undo: () => toBin(sc, restored), redo: () => fromBin(sc, restored) });
        g.commit();
      }
      return { restored, failed, missing };
    },
  };
});

import { runInAction } from 'mobx';
import { InpaintScene, PromptPiece, Scene, Session } from '../types';
import { UndoService, UNDO_TEXT } from '../undoService';
import { flushSceneFieldEdit } from '../sceneFieldUndo';
import { agentRuntimeDeps } from '../agent/agentRuntime';
import { agentWriteOps } from '../agent/agentWriteRuntime';
import { AGENT_ACTIONS, AgentReadDeps, runAgentTool } from '../agent/agentReadTools';
import { callEndpointAction } from '../agent/agentEndpoint';
import { buildAgentConfirmText } from '../agent/agentConfirm';
import { SCENE_DELETE_DEF } from '../agent/agentSceneDelete';
import { TRASH_RESTORE_DEF } from '../agent/agentSceneTrash';
import { IMAGE_MARK_DEF, IMAGE_MARK_BOOKMARK_BLOCKED, IMAGE_MARK_BOOKMARK_ONE, IMAGE_MARK_BOOKMARK_UNKNOWN, IMAGE_MARK_NOT_LISTED, IMAGE_MARK_PREPARE_HEAD, IMAGE_MARK_SHARED_NOTE } from '../agent/agentImageMark';
import {
  IMAGE_BIN_ALL_NO_FAVORITES,
  IMAGE_BIN_FAVORITES_KEPT_NOTE,
  IMAGE_BIN_NO_FAVORITES_REASON,
  IMAGE_BIN_ONLY_FAVORITES_REASON,
  IMAGE_BIN_PREPARE_HEAD,
  IMAGE_BIN_SHAPE,
  IMAGE_BRING_BACK_CHANGED_REASON,
  IMAGE_BRING_BACK_GONE_REASON,
  IMAGE_BRING_BACK_TAKEN_REASON,
  IMAGE_NOT_LISTED_REASON,
  IMAGE_SCENE_IN_BIN_REASON,
} from '../agent/agentImageBin';
import { resetIssuedRevisionsForTest } from '../agent/agentRevisionMemory';
import type { ActionKind, AgentWriteReadiness } from '../agent/agentActions';
import type { AgentPermissionMode } from '../agent/agentPermission';
import type { AgentActivityRecord } from '../agentActivity';

const appStateMock = jest.requireMock('../AppService').appState;

const KINDS: ActionKind[] = ['read', 'edit', 'delete'];
const okWrite: AgentWriteReadiness = { projectOpen: true, readOnlyMirror: false, lockMine: true, resourceBusy: false, editingScenes: [] };

const data = (r: any) => r.structuredContent as any;
const text = (r: any) => r.content?.[0]?.text as string;
const iso = (ms: number) => new Date(ms).toISOString();

function makeService() {
  return new UndoService({
    curSession: () => appStateMock.curSession,
    isMirror: () => false,
    toast: jest.fn(),
    now: () => 1000,
    confirm: async () => true,
  });
}

function addScene(s: Session, name: string, images: string[], mains: string[] = [], inpaint = false) {
  const sc = inpaint ? new InpaintScene() : new Scene();
  sc.name = name;
  if (!inpaint) (sc as Scene).slots = [[PromptPiece.fromJSON({ prompt: 'a', characterPrompts: [], enabled: true, id: `${name}-1` } as any)]];
  sc.imageMap = [...images];
  sc.mains = [...mains];
  s.addScene(sc);
  return sc;
}

function makeSession() {
  const s = new Session();
  s.name = 'p';
  s.id = 'uuid-image-bin';
  const a = addScene(s, 'A', ['a1.png', 'a2.png', 'a3.png', 'a4.png'], ['a1.png']);
  const b = addScene(s, 'B', ['b1.png', 'b2.png'], []);
  const c = addScene(s, 'C', ['c1.png', 'c2.png', 'c3.png'], ['c3.png']);
  appStateMock.curSession = s;
  return { s, a, b, c };
}

function depsWith(service: UndoService, recs?: AgentActivityRecord[]): AgentReadDeps {
  const base = agentRuntimeDeps();
  return {
    ...base,
    imageView: {
      ...(base.imageView as any),
      imageBookmark: (s: { name: string }, sc: { name: string }) => mockApp.bookmarks.get(s.name + ':' + sc.name),
    },
    writer: agentWriteOps({ service, ...(recs ? { activity: (r: AgentActivityRecord) => recs.push(r) } : {}) }),
  };
}

function call(deps: AgentReadDeps, tool: string, args: unknown, mode: AgentPermissionMode = 'auto') {
  return callEndpointAction(AGENT_ACTIONS, tool, args, { platform: 'desktop', deps, write: okWrite, connection: 'mcp' }, mode, KINDS);
}

const labels = (service: UndoService, s: Session) => service.entries(s).past.map((e) => e.label);

beforeEach(() => {
  resetIssuedRevisionsForTest();
  mockApp.blocked = false;
  mockApp.bookmarks.clear();
  mockApp.bins.clear();
  mockApp.deletedScenes = [];
  mockApp.failNext.clear();
  mockApp.puts = [];
  mockApp.restores = [];
});
afterEach(() => flushSceneFieldEdit());

describe('입력 검사', () => {
  test('image_mark: favorite·bookmark 중 하나, bookmark: true 는 파일 하나, names 는 bookmark: false 만일 때 생략', () => {
    expect(IMAGE_MARK_DEF.parse({ items: [{ scene: 'A', names: ['a.png'], favorite: true }] })).toEqual({
      type: 'scene',
      items: [{ scene: 'A', names: ['a.png'], favorite: true }],
    });
    expect(IMAGE_MARK_DEF.parse({ type: 'inpaint', items: [{ scene: 'A', bookmark: false }] })).toEqual({ type: 'inpaint', items: [{ scene: 'A', names: [], bookmark: false }] });
    expect(() => IMAGE_MARK_DEF.parse({ items: [{ scene: 'A', names: ['a.png', 'b.png'], bookmark: true }] })).toThrow(IMAGE_MARK_BOOKMARK_ONE('items[0]'));
    expect(() => IMAGE_MARK_DEF.parse({ items: [{ scene: 'A', bookmark: true }] })).toThrow('names');
    expect(() => IMAGE_MARK_DEF.parse({ items: [{ scene: 'A', favorite: true }] })).toThrow('names');
    expect(() => IMAGE_MARK_DEF.parse({ items: [{ scene: 'A', names: ['a.png'] }] })).toThrow('favorite 또는 bookmark');
    expect(() => IMAGE_MARK_DEF.parse({ items: [{ scene: 'A', names: ['a.png'], rank: 1 }] })).toThrow();
    expect(() => IMAGE_MARK_DEF.parse({ items: [] })).toThrow();
    // 같은 파일 두 번은 하나로 본다(북마크 하나 규칙)
    expect(() => IMAGE_MARK_DEF.parse({ items: [{ scene: 'A', names: ['a.png', 'a.png'], bookmark: true }] })).not.toThrow();
  });

  test('delete target image: scene + names 또는 scenes, include_favorites 는 names 쪽만, 다른 갈래 글은 그대로', () => {
    expect(SCENE_DELETE_DEF.parse({ target: 'image', scene: 'A', names: ['a.png'] })).toEqual({
      target: 'image',
      type: 'scene',
      scene: 'A',
      names: ['a.png'],
      includeFavorites: false,
    });
    expect(SCENE_DELETE_DEF.parse({ target: 'image', type: 'inpaint', scenes: ['A', 'B'] })).toEqual({ target: 'image', type: 'inpaint', scenes: ['A', 'B'] });
    expect(() => SCENE_DELETE_DEF.parse({ target: 'image', scene: 'A' })).toThrow(IMAGE_BIN_SHAPE);
    expect(() => SCENE_DELETE_DEF.parse({ target: 'image', scenes: ['A'], names: ['a.png'] })).toThrow(IMAGE_BIN_SHAPE);
    expect(() => SCENE_DELETE_DEF.parse({ target: 'image', scenes: ['A'], include_favorites: true })).toThrow(IMAGE_BIN_ALL_NO_FAVORITES);
    expect(() => SCENE_DELETE_DEF.parse({ target: 'image', scene: 'A', names: ['a.png'], list_revision: 'r1.a.b' })).toThrow();
    expect(() => SCENE_DELETE_DEF.parse({ target: 'image', scenes: Array.from({ length: 51 }, (_, i) => `s${i}`) })).toThrow();
    // 씬 갈래는 list_revision 을 종전처럼 요구하고, 이미지 칸은 받지 않는다
    expect(() => SCENE_DELETE_DEF.parse({ names: ['A'] })).toThrow('list_revision');
    expect(() => SCENE_DELETE_DEF.parse({ names: ['A'], list_revision: 'r1.a.b', scene: 'A' })).toThrow();
    expect(() => SCENE_DELETE_DEF.parse({ target: 'what', names: ['A'], list_revision: 'r1.a.b' })).toThrow("'image'");
    expect(SCENE_DELETE_DEF.targetScenes!(SCENE_DELETE_DEF.parse({ target: 'image', scenes: ['A'] }), {} as any)).toEqual([]);
    const schema = SCENE_DELETE_DEF.inputSchema as any;
    expect(schema.required).toBeUndefined();
    // 2026-12-12 사전 세팅·캐릭터 프리셋 휴지통 — preset·character_preset 을 맨 끝에
    expect(schema.properties.target.enum).toEqual(['scene', 'project', 'piece', 'image', 'preset', 'character_preset']);
    expect(JSON.stringify(schema)).not.toMatch(/\$ref|oneOf|anyOf|allOf|nullable/);
  });

  test('trash_restore target image: items 마다 scene·name·trashedAt, 다른 갈래 칸은 못 씀', () => {
    expect(TRASH_RESTORE_DEF.parse({ target: 'image', items: [{ scene: 'A', name: 'a.png', trashedAt: 'T' }] })).toEqual({
      target: 'image',
      type: 'scene',
      items: [{ scene: 'A', name: 'a.png', trashedAt: 'T' }],
    });
    expect(() => TRASH_RESTORE_DEF.parse({ target: 'image', items: [{ scene: 'A', name: 'a.png' }] })).toThrow('trashedAt');
    expect(() => TRASH_RESTORE_DEF.parse({ target: 'image', items: [{ scene: 'A', name: 'a.png', trashedAt: 'T', revision: 'x' }] })).toThrow();
    expect(() => TRASH_RESTORE_DEF.parse({ target: 'image', items: [{ name: 'a.png', trashedAt: 'T' }] })).toThrow('scene');
    // 씬 갈래는 type 이 없던 그대로 — 이미지 칸을 주면 오류
    expect(() => TRASH_RESTORE_DEF.parse({ items: [{ name: 'A', revision: 'r1.a.b', trashedAt: 'T' }] })).toThrow();
    const schema = TRASH_RESTORE_DEF.inputSchema as any;
    expect(Object.keys(schema.properties.items.items.properties)).toEqual(expect.arrayContaining(['scene', 'trashedAt', 'name', 'revision', 'id']));
    expect(JSON.stringify(schema)).not.toMatch(/\$ref|oneOf|anyOf|allOf|nullable/);
  });

  test('정의: image_mark 는 편집·되돌리기·확인 없음, 설명 600자 이하·속성 설명 없음', () => {
    expect({ kind: IMAGE_MARK_DEF.kind, hc: IMAGE_MARK_DEF.humanConfirm, rec: IMAGE_MARK_DEF.recovery }).toEqual({ kind: 'edit', hc: false, rec: 'undo' });
    expect(IMAGE_MARK_DEF.description.length).toBeLessThanOrEqual(600);
    for (const d of [IMAGE_MARK_DEF, SCENE_DELETE_DEF, TRASH_RESTORE_DEF]) expect(d.description.length).toBeLessThanOrEqual(600);
    for (const phrase of ['씬 북마크(scene_manage)', '프로젝트 즐겨찾기(project_manage)', '절대값', '되돌리기 한 번']) {
      expect(IMAGE_MARK_DEF.description).toContain(phrase);
    }
    expect(AGENT_ACTIONS.defs.map((d) => d.name).slice(-3)).toEqual(['image_mark', 'image_derive', 'inpaint_image']);
  });
});

describe('image_mark', () => {
  test('여러 씬의 즐겨찾기 지정·해제와 북마크를 한 번에 — 되돌리기 1항목, 다시 부르면 바뀐 것 없음', async () => {
    const { s, a, b } = makeSession();
    const service = makeService();
    const recs: AgentActivityRecord[] = [];
    const deps = depsWith(service, recs);
    const args = {
      items: [
        { scene: 'A', names: ['a1.png', 'a2.png'], favorite: false },
        { scene: 'B', names: ['b2.png'], favorite: true, bookmark: true },
      ],
    };
    const r = await call(deps, 'image_mark', args, 'edit-auto');
    expect(r.isError).toBeFalsy();
    const d = data(r);
    expect({ f: d.favoritesChanged, b: d.bookmarksChanged }).toEqual({ f: 2, b: 1 });
    expect(d.results).toEqual([
      { scene: 'A', favoriteOff: ['a1.png'] },
      { scene: 'B', favoriteOn: ['b2.png'], bookmark: 'b2.png', bookmarkBefore: null },
    ]);
    expect(a.mains).toEqual([]);
    expect(b.mains).toEqual(['b2.png']);
    expect(mockApp.bookmarks.get('p:B')).toBe('b2.png');
    expect(labels(service, s)).toEqual([UNDO_TEXT.agentImageMark(['A', 'B'])]);
    expect(recs.map((x) => ({ tool: x.tool, label: x.label }))).toEqual([{ tool: 'image_mark', label: UNDO_TEXT.agentImageMark(['A', 'B']) }]);
    const again = data(await call(deps, 'image_mark', args, 'edit-auto'));
    expect({ f: again.favoritesChanged, b: again.bookmarksChanged }).toEqual({ f: 0, b: 0 });
    expect(again.results.every((x: any) => x.unchanged)).toBe(true);
    expect(labels(service, s)).toHaveLength(1);
    await service.undo(s);
    expect(a.mains).toEqual(['a1.png']);
    expect(b.mains).toEqual([]);
    expect(mockApp.bookmarks.has('p:B')).toBe(false);
  });

  test('전부 아니면 전무: 목록에 없는 파일·없는 씬·같은 씬 두 번 — 사유 모두, 아무것도 안 바뀜', async () => {
    const { s, a } = makeSession();
    const service = makeService();
    const deps = depsWith(service);
    const r = await call(deps, 'image_mark', {
      items: [
        { scene: 'A', names: ['a2.png', 'zz.png'], favorite: true },
        { scene: 'Q', names: ['q.png'], favorite: true },
        { scene: 'A', names: ['a3.png'], favorite: true },
      ],
    });
    expect(r.isError).toBe(true);
    expect(text(r)).toContain(IMAGE_MARK_PREPARE_HEAD);
    expect(text(r)).toContain(IMAGE_MARK_NOT_LISTED);
    expect(text(r)).toContain('「Q」');
    expect(text(r)).toContain('두 번');
    expect(a.mains).toEqual(['a1.png']);
    expect(labels(service, s)).toEqual([]);
  });

  test('북마크 파일 저장이 막혔거나 알 수 없으면 북마크 항목 거부(즐겨찾기만이면 그대로 실행)', async () => {
    const { s, b } = makeSession();
    const service = makeService();
    const deps = depsWith(service);
    mockApp.blocked = true;
    const r = await call(deps, 'image_mark', { items: [{ scene: 'B', names: ['b1.png'], bookmark: true }] });
    expect(r.isError).toBe(true);
    expect(text(r)).toContain(IMAGE_MARK_BOOKMARK_BLOCKED);
    mockApp.blocked = null;
    expect(text(await call(deps, 'image_mark', { items: [{ scene: 'B', bookmark: false }] }))).toContain(IMAGE_MARK_BOOKMARK_UNKNOWN);
    expect(mockApp.bookmarks.size).toBe(0);
    const fav = await call(deps, 'image_mark', { items: [{ scene: 'B', names: ['b1.png'], favorite: true }] });
    expect(fav.isError).toBeFalsy();
    expect(b.mains).toEqual(['b1.png']);
    expect(labels(service, s)).toHaveLength(1);
  });

  test('같은 이름의 변형 씬과 북마크를 함께 쓰면 알림, 계획 모드는 미리보기만', async () => {
    const { s } = makeSession();
    addScene(s, 'A', ['i1.png'], [], true);
    const service = makeService();
    const deps = depsWith(service);
    const pv = data(await call(deps, 'image_mark', { items: [{ scene: 'A', names: ['a2.png'], bookmark: true }] }, 'plan'));
    expect(pv.preview).toBe(true);
    expect(pv.changes).toEqual([{ scene: 'A', bookmark: 'a2.png', bookmarkBefore: null }]);
    expect(pv.sharedBookmark).toEqual(['A']);
    expect(pv.sharedNote).toBe(IMAGE_MARK_SHARED_NOTE);
    expect(mockApp.bookmarks.size).toBe(0);
    expect(labels(service, s)).toEqual([]);
  });
});

describe('delete 의 target: image', () => {
  test('권한: 편집 자동은 거부, 계획은 미리보기(즐겨찾기 남김 표시), 자동만 실행', async () => {
    const { s, a } = makeSession();
    const service = makeService();
    const deps = depsWith(service);
    const args = { target: 'image', scene: 'A', names: ['a1.png', 'a2.png'] };
    const denied = await call(deps, 'delete', args, 'edit-auto');
    expect(denied.isError).toBe(true);
    const pv = data(await call(deps, 'delete', args, 'plan'));
    expect(pv.toTrash).toEqual([{ scene: 'A', names: ['a2.png'], favoritesKept: ['a1.png'] }]);
    expect(a.imageMap).toHaveLength(4);
    const t = buildAgentConfirmText({ tool: 'delete', summary: '이미지 삭제', preview: pv, seconds: 45 });
    expect(t).toContain('· 「A」 씬의 이미지 1장 → 이미지 휴지통(즐겨찾기 1장 남김)');
    expect(labels(service, s)).toEqual([]);
    expect(mockApp.puts).toEqual([]);
  });

  test('이름 고르기: 즐겨찾기는 남기고 알림, trashedAt 이 휴지통 목록과 같음, 되돌리기 1항목', async () => {
    const { s, a } = makeSession();
    const service = makeService();
    const recs: AgentActivityRecord[] = [];
    const deps = depsWith(service, recs);
    const r = await call(deps, 'delete', { target: 'image', scene: 'A', names: ['a1.png', 'a2.png', 'a3.png'] });
    expect(r.isError).toBeFalsy();
    const d = data(r);
    const bin = mockApp.bins.get('A')!;
    expect(d.trashedCount).toBe(2);
    expect(d.results).toEqual([
      {
        scene: 'A',
        status: 'trashed',
        trashed: [
          { name: 'a2.png', trashedAt: iso(bin.find((x) => x.filename === 'a2.png')!.deletedAt) },
          { name: 'a3.png', trashedAt: iso(bin.find((x) => x.filename === 'a3.png')!.deletedAt) },
        ],
        favoritesKept: ['a1.png'],
      },
    ]);
    expect(d.favoritesNote).toBe(IMAGE_BIN_FAVORITES_KEPT_NOTE);
    expect(a.imageMap).toEqual(['a1.png', 'a4.png']);
    expect(labels(service, s)).toEqual([UNDO_TEXT.agentImageBinned(2, ['A'])]);
    expect(recs.map((x) => x.tool)).toEqual(['delete']);
    await service.undo(s);
    expect(a.imageMap.sort()).toEqual(['a1.png', 'a2.png', 'a3.png', 'a4.png']);
  });

  test('include_favorites: true 면 즐겨찾기도, 적은 파일이 모두 즐겨찾기면 지우지 않고 알림', async () => {
    const { s, a } = makeSession();
    const service = makeService();
    const deps = depsWith(service);
    const only = data(await call(deps, 'delete', { target: 'image', scene: 'A', names: ['a1.png'] }));
    expect(only.trashedCount).toBe(0);
    expect(only.results).toEqual([{ scene: 'A', status: 'skipped', reason: IMAGE_BIN_ONLY_FAVORITES_REASON, favoritesKept: ['a1.png'] }]);
    expect(mockApp.puts).toEqual([]);
    const inc = data(await call(deps, 'delete', { target: 'image', scene: 'A', names: ['a1.png'], include_favorites: true }));
    expect(inc.trashedCount).toBe(1);
    expect(a.imageMap).not.toContain('a1.png');
    expect(labels(service, s)).toHaveLength(1);
  });

  test('scenes: 즐겨찾기 빼고 전부, 즐겨찾기가 없는 씬은 건너뜀, 여러 씬이 되돌리기 1항목', async () => {
    const { s, a, b, c } = makeSession();
    const service = makeService();
    const deps = depsWith(service);
    const r = await call(deps, 'delete', { target: 'image', scenes: ['A', 'B', 'C'] });
    const d = data(r);
    expect(d.trashedCount).toBe(5);
    expect(d.results.map((x: any) => [x.scene, x.status, x.favoritesKept ?? null])).toEqual([
      ['A', 'trashed', 1],
      ['C', 'trashed', 1],
      ['B', 'skipped', null],
    ]);
    expect(d.results.find((x: any) => x.scene === 'B').reason).toBe(IMAGE_BIN_NO_FAVORITES_REASON);
    expect(a.imageMap).toEqual(['a1.png']);
    expect(b.imageMap).toEqual(['b1.png', 'b2.png']);
    expect(c.imageMap).toEqual(['c3.png']);
    expect(labels(service, s)).toEqual([UNDO_TEXT.agentImageBinned(5, ['A', 'C'])]);
    await service.undo(s);
    expect(a.imageMap).toHaveLength(4);
    expect(c.imageMap).toHaveLength(3);
  });

  test('전부 아니면 전무(준비): 목록에 없는 파일·없는 씬·씬 휴지통의 씬 — 아무것도 안 지움', async () => {
    const { s } = makeSession();
    mockApp.deletedScenes = [{ type: 'scene', name: 'Gone' }];
    const service = makeService();
    const deps = depsWith(service);
    const r = await call(deps, 'delete', { target: 'image', scene: 'A', names: ['a2.png', 'nope.png'] });
    expect(r.isError).toBe(true);
    expect(text(r)).toContain(IMAGE_BIN_PREPARE_HEAD);
    expect(text(r)).toContain(IMAGE_NOT_LISTED_REASON);
    const r2 = await call(deps, 'delete', { target: 'image', scenes: ['A', 'Gone'] });
    expect(r2.isError).toBe(true);
    expect(text(r2)).toContain(IMAGE_SCENE_IN_BIN_REASON);
    expect(mockApp.puts).toEqual([]);
    expect(labels(service, s)).toEqual([]);
  });

  test('옮기지 못한 파일은 notMoved, 옮긴 것은 그대로 기록', async () => {
    const { s } = makeSession();
    mockApp.failNext.add('a3.png');
    const service = makeService();
    const deps = depsWith(service);
    const d = data(await call(deps, 'delete', { target: 'image', scene: 'A', names: ['a2.png', 'a3.png'] }));
    expect(d.results[0].trashed.map((x: any) => x.name)).toEqual(['a2.png']);
    expect(d.results[0].notMoved).toEqual(['a3.png']);
    expect(labels(service, s)).toEqual([UNDO_TEXT.agentImageBinned(1, ['A'])]);
  });
});

describe('trash_restore 의 target: image 와 휴지통 목록', () => {
  async function binned(deps: AgentReadDeps) {
    await call(deps, 'delete', { target: 'image', scenes: ['A', 'C'] });
    const list = data(await runAgentTool('scene_read', { trash: true, names: ['A', 'C', 'Q'] }, deps));
    return list;
  }

  test('scene_read 의 trash + names: 씬마다 최근 먼저·trashedAt·byAgent·쪽 나누기·없는 씬', async () => {
    makeSession();
    const deps = depsWith(makeService());
    const list = await binned(deps);
    expect(list.trash).toBe(true);
    expect(list.items.map((x: any) => [x.name, x.total, x.images.map((i: any) => i.name)])).toEqual([
      ['A', 3, ['a4.png', 'a3.png', 'a2.png']],
      ['C', 2, ['c2.png', 'c1.png']],
    ]);
    expect(list.items[0].images[0]).toEqual({ name: 'a4.png', trashedAt: iso(mockApp.bins.get('A')!.find((x) => x.filename === 'a4.png')!.deletedAt), byAgent: true });
    expect(list.notFound.map((x: any) => x.name)).toEqual(['Q']);
    const page = data(await runAgentTool('scene_read', { trash: true, names: ['A'], offset: 1, limit: 1 }, deps));
    expect(page.items[0]).toMatchObject({ offset: 1, nextOffset: 2, images: [{ name: 'a3.png' }] });
  });

  test('되살리기: 씬마다 되돌리기 1항목, 계획 모드는 미리보기, 다시 부르면 「휴지통에 없음」', async () => {
    const { s, a, c } = makeSession();
    const service = makeService();
    const recs: AgentActivityRecord[] = [];
    const deps = depsWith(service, recs);
    const list = await binned(deps);
    const items = [
      { scene: 'A', name: 'a2.png', trashedAt: list.items[0].images[2].trashedAt },
      { scene: 'C', name: 'c1.png', trashedAt: list.items[1].images[1].trashedAt },
    ];
    const pv = data(await call(deps, 'trash_restore', { target: 'image', items }, 'plan'));
    expect(pv.toRestore).toEqual([
      { scene: 'A', names: ['a2.png'] },
      { scene: 'C', names: ['c1.png'] },
    ]);
    expect(mockApp.restores).toEqual([]);
    const before = labels(service, s).length;
    const r = await call(deps, 'trash_restore', { target: 'image', items }, 'edit-auto');
    expect(r.isError).toBeFalsy();
    expect(data(r).restoredCount).toBe(2);
    expect(data(r).results.map((x: any) => x.status)).toEqual(['restored', 'restored']);
    expect(a.imageMap).toContain('a2.png');
    expect(c.imageMap).toContain('c1.png');
    expect(labels(service, s).length - before).toBe(2);
    expect(recs.slice(-1)[0]).toMatchObject({ tool: 'trash_restore', label: UNDO_TEXT.agentImageBroughtBack(2, ['A', 'C']) });
    const again = await call(deps, 'trash_restore', { target: 'image', items: items.slice(0, 1) }, 'edit-auto');
    expect(again.isError).toBe(true);
    expect(text(again)).toContain(IMAGE_BRING_BACK_GONE_REASON);
  });

  test('trashedAt 이 다르거나 같은 이름이 있거나 씬이 씬 휴지통이면 거부(덮어쓰지 않음)', async () => {
    const { s, a } = makeSession();
    const service = makeService();
    const deps = depsWith(service);
    const list = await binned(deps);
    const at = list.items[0].images[0].trashedAt;
    const wrong = await call(deps, 'trash_restore', { target: 'image', items: [{ scene: 'A', name: 'a4.png', trashedAt: '2000-01-01T00:00:00.000Z' }] });
    expect(text(wrong)).toContain(IMAGE_BRING_BACK_CHANGED_REASON);
    runInAction(() => {
      a.imageMap = a.imageMap.concat(['a4.png']);
    });
    const taken = await call(deps, 'trash_restore', { target: 'image', items: [{ scene: 'A', name: 'a4.png', trashedAt: at }] });
    expect(taken.isError).toBe(true);
    expect(text(taken)).toContain(IMAGE_BRING_BACK_TAKEN_REASON);
    mockApp.deletedScenes = [{ type: 'scene', name: 'Old' }];
    const inBin = await call(deps, 'trash_restore', { target: 'image', items: [{ scene: 'Old', name: 'x.png', trashedAt: at }] });
    expect(text(inBin)).toContain(IMAGE_SCENE_IN_BIN_REASON);
    expect(mockApp.restores).toEqual([]);
    expect(labels(service, s)).toHaveLength(1);
  });
});
