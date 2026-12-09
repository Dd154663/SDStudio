/**
 * 에이전트 묶음 5 파트 3 — 이미지 휴지통의 에이전트 몫(서비스·되돌리기). 메모리 파일시스템(agentTrashMark.test.ts 와 같은 모킹).
 *  ① 30일 확인 창의 경로 기반 영구 삭제 permanentlyDeleteExpiredAgentImages — 큐 안 다시 읽기 대조·실패 보존·색인·휴지통 씬 inner
 *  ② restoreImages 의 agentMarked(표시가 있던 것만, 없으면 예전 모양 그대로)
 *  ③ 결정 6 가 — 되살린 것을 사람이 되돌리기로 다시 넣을 때 표시가 있던 것만 에이전트 표시로(이미지·씬, 다시 실행 뒤에도)
 */

// ---- 메모리 파일시스템 ----
const files = new Map<string, string>();
const failWrite = new Set<string>(); // 이 경로의 persistService.write 를 실패
const failRenameFile = new Set<string>();
const failDelete = new Set<string>(); // 이 경로의 deleteFile 을 실패(파일은 남음)

function exists(p: string): boolean {
  if (files.has(p)) return true;
  for (const k of files.keys()) if (k.startsWith(p + '/')) return true;
  return false;
}
function children(dir: string): string[] {
  const set = new Set<string>();
  for (const k of files.keys()) {
    if (k.startsWith(dir + '/')) set.add(k.slice(dir.length + 1).split('/')[0]);
  }
  return Array.from(set);
}
function movePrefix(from: string, to: string) {
  for (const k of Array.from(files.keys())) {
    if (k === from || k.startsWith(from + '/')) {
      const v = files.get(k)!;
      files.delete(k);
      files.set(to + k.slice(from.length), v);
    }
  }
}

jest.mock('../index', () => ({
  backend: {
    existFile: jest.fn(async (p: string) => exists(p)),
    readFile: jest.fn(async (p: string) => {
      if (!files.has(p)) throw new Error('ENOENT ' + p);
      return files.get(p)!;
    }),
    writeFile: jest.fn(async (p: string, c: string) => {
      files.set(p, c);
    }),
    listFiles: jest.fn(async (dir: string) => children(dir)),
    listFilesWithStats: jest.fn(async (dir: string) =>
      children(dir)
        .filter((n) => files.has(dir + '/' + n))
        .map((name) => ({ name })),
    ),
    renameFile: jest.fn(async (a: string, b: string) => {
      if (failRenameFile.has(a)) throw new Error('EBUSY ' + a);
      if (!files.has(a)) throw new Error('ENOENT ' + a);
      files.set(b, files.get(a)!);
      files.delete(a);
    }),
    renameDir: jest.fn(async (a: string, b: string) => {
      if (!exists(a)) return;
      if (exists(b)) throw new Error('ENOTEMPTY ' + b);
      movePrefix(a, b);
    }),
    deleteFile: jest.fn(async (p: string) => {
      if (failDelete.has(p)) throw new Error('EBUSY ' + p);
      if (!files.has(p)) throw new Error('ENOENT ' + p);
      files.delete(p);
    }),
    deleteDir: jest.fn(async (p: string) => {
      for (const k of Array.from(files.keys())) if (k === p || k.startsWith(p + '/')) files.delete(k);
    }),
    notifyGlobalStoreChanged: jest.fn(async () => {}),
  },
  imageService: { invalidateCacheBatch: jest.fn(async () => {}) },
  templateService: { removeProject: jest.fn(async () => {}) },
  sessionService: { guardCrossWindowLock: jest.fn(async () => true) },
}));
jest.mock('../PersistenceService', () => ({
  persistService: {
    write: jest.fn(async (p: string, c: string) => {
      if (failWrite.has(p)) throw new Error('EACCES ' + p);
      files.set(p, c);
    }),
  },
}));
jest.mock('../types', () => ({
  // 되살린 씬을 다시 휴지통에 넣을 수 있게 toJSON 을 붙인다
  genericSceneFromJSON: (j: any) => ({ ...j, toJSON: () => ({ ...j }) }),
}));
jest.mock('../appStateRef', () => ({
  getAppState: () => ({ pushMessage: jest.fn() }),
}));

import { TrashService, IMAGE_RETENTION_DAYS } from '../TrashService';
import { AGENT_TRASH_MARK_FILE, AGENT_TRASH_RETENTION_DAYS } from '../agentTrashMark';
import { setWorkspaceLayoutActive } from '../storageLayout';
import { ImageFileOps, restoreSceneFromTrashRecorded, restoreTrashImagesRecorded } from '../deleteUndo';
import { SceneStructureOps } from '../sceneStructureUndo';
import { UndoService } from '../undoService';
import { backend } from '../index';

const DAY = 24 * 60 * 60 * 1000;
const T0 = 1_700_000_000_000;
let clock = T0;
let nowSpy: jest.SpyInstance;

const AGENT = { by: 'agent' as const, tool: 'delete' };
const MARK = 'outs/P/S/.trash/' + AGENT_TRASH_MARK_FILE;
const META = 'outs/P/S/.trash/.trash_meta.json';

function makeScene(name: string, type: 'scene' | 'inpaint' = 'scene') {
  return { name, type, toJSON: () => ({ name, type, slots: [], mains: [] }) } as any;
}
function makeSession(name: string, scenes: any[]) {
  const s = {
    name,
    scenes: new Map<string, any>(),
    inpaints: new Map<string, any>(),
    getScenes(type: 'scene' | 'inpaint') {
      return Array.from((type === 'scene' ? s.scenes : s.inpaints).values());
    },
    getScene(type: 'scene' | 'inpaint', n: string) {
      return (type === 'scene' ? s.scenes : s.inpaints).get(n);
    },
    hasScene(type: 'scene' | 'inpaint', n: string) {
      return (type === 'scene' ? s.scenes : s.inpaints).has(n);
    },
    removeScene(type: 'scene' | 'inpaint', n: string) {
      (type === 'scene' ? s.scenes : s.inpaints).delete(n);
    },
    addScene(scene: any) {
      (scene.type === 'scene' ? s.scenes : s.inpaints).set(scene.name, scene);
    },
    moveScene() {},
  };
  for (const sc of scenes) s.addScene(sc);
  return s as any;
}
const json = (p: string) => JSON.parse(files.get(p)!);
const trashJson = () => json('trash.json');
const activeProject = (name: string) => files.set(`projects/${name}.json`, '{}');

async function loaded() {
  const svc = new TrashService();
  await svc.loadTrash();
  return svc;
}
async function agentImages(svc: TrashService, names: string[], scene = 'S') {
  for (const n of names) files.set(`outs/P/${scene}/` + n, n);
  await svc.moveImagesToTrashDetailed(makeSession('P', []), makeScene(scene), names.map((n) => `outs/P/${scene}/` + n), AGENT);
}
async function humanImages(svc: TrashService, names: string[], scene = 'S') {
  for (const n of names) files.set(`outs/P/${scene}/` + n, n);
  await svc.moveImagesToTrashDetailed(makeSession('P', []), makeScene(scene), names.map((n) => `outs/P/${scene}/` + n));
}

beforeEach(() => {
  files.clear();
  failWrite.clear();
  failRenameFile.clear();
  failDelete.clear();
  setWorkspaceLayoutActive(false);
  clock = T0;
  nowSpy = jest.spyOn(Date, 'now').mockImplementation(() => clock);
});
afterEach(() => nowSpy.mockRestore());
afterAll(() => setWorkspaceLayoutActive(false));

describe('① 30일 확인 창의 이미지 영구 삭제(경로 기반)', () => {
  test('활성 씬 폴더: 표시·기한·시각이 맞는 것만 지우고 meta·표시·색인을 맞춘다 — 사람 이미지는 그대로', async () => {
    activeProject('P');
    const svc = await loaded();
    await agentImages(svc, ['a.png', 'b.png']);
    await humanImages(svc, ['h.png']);
    clock = T0 + 31 * DAY;
    const exp = await svc.getExpiredAgentTrash();
    expect(exp.images.map((i) => i.filename).sort()).toEqual(['a.png', 'b.png']);
    const r = await svc.permanentlyDeleteExpiredAgentImages(exp.images);
    expect(r).toEqual({ deleted: 2, failed: [] });
    expect(files.has('outs/P/S/.trash/a.png')).toBe(false);
    expect(files.has('outs/P/S/.trash/b.png')).toBe(false);
    expect(files.has('outs/P/S/.trash/h.png')).toBe(true);
    expect(Object.keys(json(META))).toEqual(['h.png']);
    expect(files.has(MARK)).toBe(false);
    expect(trashJson().agentImageScenes).toBeUndefined();
    expect(await svc.getExpiredAgentTrash()).toEqual({ scenes: [], images: [] });
  });

  test('일부만 고르면 그것만 — 색인은 남은 것의 기한으로', async () => {
    activeProject('P');
    const svc = await loaded();
    await agentImages(svc, ['a.png']);
    clock = T0 + DAY;
    await agentImages(svc, ['b.png']);
    clock = T0 + 32 * DAY;
    const exp = await svc.getExpiredAgentTrash();
    const a = exp.images.find((i) => i.filename === 'a.png')!;
    expect(await svc.permanentlyDeleteExpiredAgentImages([a])).toEqual({ deleted: 1, failed: [] });
    expect(Object.keys(json(MARK))).toEqual(['b.png']);
    expect(trashJson().agentImageScenes).toEqual([
      { project: 'P', root: 'outs', scene: 'S', first: T0 + DAY + AGENT_TRASH_RETENTION_DAYS * DAY },
    ]);
  });

  test('직전 다시 읽기 대조: 넣은 시각이 다름·미뤄짐·되살아남(표시 없음)·기한 전은 지우지 않고 조용히 건너뜀', async () => {
    activeProject('P');
    const svc = await loaded();
    await agentImages(svc, ['a.png', 'b.png', 'c.png', 'd.png']);
    clock = T0 + 31 * DAY;
    const shown = (await svc.getExpiredAgentTrash()).images;
    // a: 창이 본 것과 다른 시각(같은 이름으로 다시 들어온 다른 항목)
    const marks = json(MARK);
    marks['a.png'].at = T0 + 1;
    files.set(MARK, JSON.stringify(marks));
    // b: 다른 창에서 미룸
    await svc.deferAgentTrash({ images: [shown.find((i) => i.filename === 'b.png')!] });
    // c: 사람이 되살림(표시가 빠짐) 뒤 사람 손으로 다시 넣음
    await svc.restoreImages(makeSession('P', []), makeScene('S'), ['c.png']);
    await svc.moveImagesToTrashDetailed(makeSession('P', []), makeScene('S'), ['outs/P/S/c.png']);
    // d: 창이 본 기한보다 이른 시각으로 부르면(아직 기한 전) 지우지 않음
    const d = shown.find((i) => i.filename === 'd.png')!;
    expect(await svc.permanentlyDeleteExpiredAgentImages([d], T0 + 29 * DAY)).toEqual({ deleted: 0, failed: [] });
    const r = await svc.permanentlyDeleteExpiredAgentImages(shown.filter((i) => i.filename !== 'd.png'));
    expect(r).toEqual({ deleted: 0, failed: [] });
    for (const f of ['a.png', 'b.png', 'c.png', 'd.png']) expect(files.has('outs/P/S/.trash/' + f)).toBe(true);
  });

  test('표시 파일이 손상돼 있으면 그 폴더는 하나도 지우지 않고 실패로 돌려준다', async () => {
    activeProject('P');
    const svc = await loaded();
    await agentImages(svc, ['a.png']);
    clock = T0 + 31 * DAY;
    const shown = (await svc.getExpiredAgentTrash()).images;
    files.set(MARK, '{broken');
    const err = jest.spyOn(console, 'error').mockImplementation(() => {});
    const r = await svc.permanentlyDeleteExpiredAgentImages(shown);
    err.mockRestore();
    expect(r.deleted).toBe(0);
    expect(r.failed).toEqual(shown);
    expect(files.has('outs/P/S/.trash/a.png')).toBe(true);
  });

  test('파일 삭제에 실패한 것은 meta·표시 줄과 함께 남고 실패로, 나머지는 지운다', async () => {
    activeProject('P');
    const svc = await loaded();
    await agentImages(svc, ['a.png', 'b.png']);
    clock = T0 + 31 * DAY;
    const shown = (await svc.getExpiredAgentTrash()).images;
    failDelete.add('outs/P/S/.trash/b.png');
    const err = jest.spyOn(console, 'error').mockImplementation(() => {});
    const r = await svc.permanentlyDeleteExpiredAgentImages(shown);
    err.mockRestore();
    expect(r.deleted).toBe(1);
    expect(r.failed.map((i) => i.filename)).toEqual(['b.png']);
    expect(files.has('outs/P/S/.trash/b.png')).toBe(true);
    expect(Object.keys(json(META))).toEqual(['b.png']);
    expect(Object.keys(json(MARK))).toEqual(['b.png']);
    // 다음에 다시 묻는다
    expect((await svc.getExpiredAgentTrash()).images.map((i) => i.filename)).toEqual(['b.png']);
  });

  test('활성 프로젝트가 아니게 된 것·없는 휴지통 씬은 조용히 건너뜀, 경로 조각이 든 이름은 지우지 않음', async () => {
    activeProject('P');
    const svc = await loaded();
    await agentImages(svc, ['a.png']);
    clock = T0 + 31 * DAY;
    const shown = (await svc.getExpiredAgentTrash()).images;
    files.delete('projects/P.json'); // 프로젝트가 휴지통으로
    expect(await svc.permanentlyDeleteExpiredAgentImages(shown)).toEqual({ deleted: 0, failed: [] });
    expect(files.has('outs/P/S/.trash/a.png')).toBe(true);
    activeProject('P');
    const gone = { ...shown[0], inTrashedScene: true, scene: 'NOPE' };
    const sneaky = { ...shown[0], filename: '../S/a.png' };
    expect(await svc.permanentlyDeleteExpiredAgentImages([gone, sneaky])).toEqual({ deleted: 0, failed: [] });
    expect(files.has('outs/P/S/.trash/a.png')).toBe(true);
  });

  test('열린 세션 없이 휴지통에 든 씬 안쪽의 표시 이미지를 지우고, 씬 기록의 inner 보험을 남은 것에 맞춘다', async () => {
    activeProject('P');
    const svc = await loaded();
    await agentImages(svc, ['a.png']);
    clock = T0 + 2 * DAY;
    await agentImages(svc, ['b.png']);
    clock = T0 + 5 * DAY;
    const sc = makeScene('S');
    await svc.moveSceneToTrash(makeSession('P', [sc]), sc); // 사람이 씬을 지움
    expect(trashJson().scenes['P:S'].agent).toEqual({ at: T0 + 5 * DAY, inner: T0 + 32 * DAY });
    clock = T0 + 31 * DAY;
    const shown = (await svc.getExpiredAgentTrash()).images;
    expect(shown).toEqual([
      { project: 'P', root: 'outs', scene: 'S', inTrashedScene: true, filename: 'a.png', at: T0, due: T0 + 30 * DAY },
    ]);
    expect(await svc.permanentlyDeleteExpiredAgentImages(shown)).toEqual({ deleted: 1, failed: [] });
    expect(files.has('outs/P/.trash/S/.trash/a.png')).toBe(false);
    expect(files.has('outs/P/.trash/S/.trash/b.png')).toBe(true);
    const entry = trashJson().scenes['P:S'];
    expect(entry.agent).toEqual({ at: T0 + 5 * DAY, inner: T0 + 32 * DAY });
    // 남은 것도 지우면 inner 가 빠진다(deletedAt 은 낮추지 않음 — 자동 정리가 실제 시각으로 되돌림)
    clock = T0 + 33 * DAY;
    const deletedAtBefore = entry.deletedAt;
    expect(await svc.permanentlyDeleteExpiredAgentImages((await svc.getExpiredAgentTrash()).images)).toEqual({ deleted: 1, failed: [] });
    expect(trashJson().scenes['P:S'].agent).toEqual({ at: T0 + 5 * DAY });
    expect(trashJson().scenes['P:S'].deletedAt).toBe(deletedAtBefore);
    expect(files.has('outs/P/.trash/S/.trash/' + AGENT_TRASH_MARK_FILE)).toBe(false);
  });

  test('같은 폴더의 meta 큐 안에서 돈다 — 같이 들어온 사람 이동과 겹쳐도 meta 줄을 잃지 않는다', async () => {
    activeProject('P');
    const svc = await loaded();
    await agentImages(svc, ['a.png']);
    clock = T0 + 31 * DAY;
    const shown = (await svc.getExpiredAgentTrash()).images;
    files.set('outs/P/S/n.png', 'n');
    const [r] = await Promise.all([
      svc.permanentlyDeleteExpiredAgentImages(shown),
      svc.moveImagesToTrashDetailed(makeSession('P', []), makeScene('S'), ['outs/P/S/n.png']),
    ]);
    expect(r.deleted).toBe(1);
    expect(Object.keys(json(META))).toEqual(['n.png']);
    expect((svc as any).imageMetaQueue.pendingKeys).toBe(0);
  });
});

describe('② restoreImages 의 agentMarked', () => {
  test('표시가 있던 것만 싣고, 없으면 예전 모양 그대로', async () => {
    const svc = await loaded();
    await agentImages(svc, ['a.png']);
    await humanImages(svc, ['h.png']);
    const r = await svc.restoreImages(makeSession('P', []), makeScene('S'), ['a.png', 'h.png']);
    expect(r).toEqual({ restored: ['a.png', 'h.png'], failed: [], missing: [], agentMarked: ['a.png'] });
    await humanImages(svc, ['x.png']);
    const r2 = await svc.restoreImages(makeSession('P', []), makeScene('S'), ['x.png']);
    expect(r2).toEqual({ restored: ['x.png'], failed: [], missing: [] });
  });
});

describe('③ 결정 6 가 — 되살린 것의 되돌림', () => {
  function undoService() {
    return new UndoService({ curSession: () => undefined, isMirror: () => false, toast: jest.fn(), now: () => 1 });
  }

  test('이미지: 표시가 있던 것은 표시를 달고(그 시각부터 30일), 없던 것은 사람 규칙 — 다시 실행 뒤 되돌려도 같음', async () => {
    const svc = await loaded();
    const sc: any = { ...makeScene('S'), imageMap: [] as string[], mains: [] as string[], game: undefined, round: undefined };
    const sess = makeSession('P', [sc]);
    const ops: ImageFileOps = {
      outputDir: () => 'outs/P/S',
      deleteImageFiles: (s, scene, paths, o) => svc.moveImagesToTrashDetailed(s, scene, paths, o.origin),
      restoreImages: (s, scene, names) => svc.restoreImages(s, scene, names),
      refreshScene: async () => {
        sc.imageMap = (await backend.listFiles('outs/P/S')).filter((n: string) => n.endsWith('.png'));
      },
      setImageMain: jest.fn(),
      applyImageOrder: () => true,
      applyRanking: jest.fn(),
      copyImageFiles: jest.fn(async () => ({ created: [], failed: [] })),
      imageRetentionDays: IMAGE_RETENTION_DAYS,
    };
    await agentImages(svc, ['a.png']);
    await humanImages(svc, ['h.png']);
    const us = undoService();
    clock = T0 + DAY;
    const r = await restoreTrashImagesRecorded(sess, sc, ['a.png', 'h.png'], { service: us, imageOps: ops });
    expect(r.restored).toEqual(['a.png', 'h.png']);
    expect(files.has(MARK)).toBe(false);

    clock = T0 + 2 * DAY;
    expect(await us.undo(sess)).toBe(true); // 다시 휴지통으로
    expect(files.has('outs/P/S/.trash/a.png')).toBe(true);
    expect(files.has('outs/P/S/.trash/h.png')).toBe(true);
    const marks = json(MARK);
    expect(Object.keys(marks)).toEqual(['a.png']);
    expect(marks['a.png'].at).toBe(T0 + 2 * DAY);
    expect(json(META)['h.png']).toBe(T0 + 2 * DAY); // 사람 규칙(3일)
    expect(trashJson().agentImageScenes).toEqual([
      { project: 'P', root: 'outs', scene: 'S', first: T0 + 2 * DAY + AGENT_TRASH_RETENTION_DAYS * DAY },
    ]);

    expect(await us.redo(sess)).toBe(true); // 다시 꺼냄
    expect(files.has(MARK)).toBe(false);
    clock = T0 + 3 * DAY;
    expect(await us.undo(sess)).toBe(true); // 또 되돌림 — 같은 규칙
    expect(Object.keys(json(MARK))).toEqual(['a.png']);
    expect(json(MARK)['a.png'].at).toBe(T0 + 3 * DAY);
    expect(json(META)['h.png']).toBe(T0 + 3 * DAY);
  });

  test('이미지: 표시가 없던 것만 되살렸으면 예전과 같이 표시 없이 들어간다', async () => {
    const svc = await loaded();
    const sc: any = { ...makeScene('S'), imageMap: [] as string[], mains: [] as string[] };
    const sess = makeSession('P', [sc]);
    const seen: any[] = [];
    const ops: ImageFileOps = {
      outputDir: () => 'outs/P/S',
      deleteImageFiles: (s, scene, paths, o) => {
        seen.push(o);
        return svc.moveImagesToTrashDetailed(s, scene, paths, o.origin);
      },
      restoreImages: (s, scene, names) => svc.restoreImages(s, scene, names),
      refreshScene: async () => {
        sc.imageMap = (await backend.listFiles('outs/P/S')).filter((n: string) => n.endsWith('.png'));
      },
      setImageMain: jest.fn(),
      applyImageOrder: () => true,
      applyRanking: jest.fn(),
      copyImageFiles: jest.fn(async () => ({ created: [], failed: [] })),
      imageRetentionDays: IMAGE_RETENTION_DAYS,
    };
    await humanImages(svc, ['h.png']);
    const us = undoService();
    await restoreTrashImagesRecorded(sess, sc, ['h.png'], { service: us, imageOps: ops });
    expect(await us.undo(sess)).toBe(true);
    expect(seen).toEqual([{ notify: false }]);
    expect(files.has(MARK)).toBe(false);
  });

  test('씬: 에이전트가 넣은 씬을 되살린 뒤 되돌리면 에이전트 표시로, 사람이 넣은 씬은 표시 없이 — 다시 실행 뒤에도', async () => {
    const svc = await loaded();
    const t = makeScene('T');
    const u = makeScene('U');
    const sess = makeSession('P', [t, u]);
    await svc.moveSceneToTrash(sess, t, AGENT);
    await svc.moveSceneToTrash(sess, u);
    const ops: SceneStructureOps = {
      moveSceneToTrash: (s, scene, origin) => (origin ? svc.moveSceneToTrash(s, scene, origin) : svc.moveSceneToTrash(s, scene)),
      restoreScene: (s, slot) => svc.restoreScene(s, slot),
      renameScene: jest.fn(async () => {}),
      renameInpaintScene: jest.fn(async () => true),
      getSceneBookmark: () => undefined,
      setSceneBookmark: jest.fn(async () => {}),
      hasTrashedScene: (s, slot) => svc.getDeletedScenes(s.name).some((d) => d.name === slot),
      trashedSceneByAgent: (s, slot) => svc.getDeletedScenes(s.name).some((d) => d.name === slot && d.byAgent === true),
    };
    const us = undoService();
    clock = T0 + DAY;
    await restoreSceneFromTrashRecorded(sess, 'T', { service: us, sceneOps: ops });
    await restoreSceneFromTrashRecorded(sess, 'U', { service: us, sceneOps: ops });
    expect(trashJson().scenes).toEqual({});

    clock = T0 + 2 * DAY;
    expect(await us.undo(sess)).toBe(true); // U 를 다시 휴지통으로 — 사람
    expect(await us.undo(sess)).toBe(true); // T 를 다시 휴지통으로 — 에이전트
    const scenes = trashJson().scenes;
    expect(scenes['P:U'].agent).toBeUndefined();
    expect(scenes['P:U'].deletedAt).toBe(T0 + 2 * DAY);
    expect(scenes['P:T'].agent).toEqual({ at: T0 + 2 * DAY, byAgent: true });
    expect(svc.getDeletedScenes('P').find((d) => d.name === 'T')!.byAgent).toBe(true);

    expect(await us.redo(sess)).toBe(true); // T 다시 꺼냄
    clock = T0 + 3 * DAY;
    expect(await us.undo(sess)).toBe(true); // 또 되돌림
    expect(trashJson().scenes['P:T'].agent).toEqual({ at: T0 + 3 * DAY, byAgent: true });
  });
});
