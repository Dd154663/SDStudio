/**
 * 휴지통의 「에이전트가 넣음」 표시(2026-12-02 덩어리 1 파트 1-2) — 메모리 파일시스템으로 TrashService 검증.
 *  ① 출처 없는 호출(사람)은 예전과 같은 파일·기록(표시 파일·색인 키를 만들지 않음)
 *  ② 에이전트 이미지 이동: 표시 먼저·보험 값·색인 / 표시를 못 쓰면 옮기지 않음 / 같은 이름은 덮지 않음
 *  ③ 자동 정리: 표시 이미지는 3일·30일 경계 모두 지우지 않음, 사람 이미지는 3일 / 고아 입양이 보험 값을 씀 / 손상된 표시
 *  ④ 씬: 에이전트가 넣은 씬(30일 확인, 묻지 않고 지우지 않음) / 사람이 지운 씬 안쪽 표시(보험·건너뜀·풀리면 보통 규칙)
 *  ⑤ 복원·영구 삭제 때 표시 정리, 색인 자가 복구, 구버전 파일, 구버전 보험 계산, 프로젝트 이름 변경, 만료 조회·미루기
 *  ⑥ 되돌리기 기록기가 출처를 실어 나름(없으면 예전 인자 그대로)
 * 모킹 방식은 trashRestoreU0a.test.ts 와 같다. 시간은 Date.now 를 바꿔 주입한다(실제 대기 없음).
 */

// ---- 메모리 파일시스템 ----
const files = new Map<string, string>();
const failWrite = new Set<string>(); // 이 경로의 persistService.write 를 실패
const failRenameFile = new Set<string>();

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
  genericSceneFromJSON: (j: any) => ({ ...j }),
}));
jest.mock('../appStateRef', () => ({
  getAppState: () => ({ pushMessage: jest.fn() }),
}));

import { TrashService, IMAGE_RETENTION_DAYS, SCENE_RETENTION_DAYS } from '../TrashService';
import {
  AGENT_TRASH_MARK_FILE,
  AGENT_TRASH_RETENTION_DAYS,
  parseAgentImageMarks,
  realTrashTime,
} from '../agentTrashMark';
import { setWorkspaceLayoutActive } from '../storageLayout';
import { beginImageDelete, beginSceneDelete, ImageFileOps } from '../deleteUndo';
import { SceneStructureOps } from '../sceneStructureUndo';
import { UndoService } from '../undoService';

const DAY = 24 * 60 * 60 * 1000;
const T0 = 1_700_000_000_000;
let clock = T0;
let nowSpy: jest.SpyInstance;

const AGENT = { by: 'agent' as const, tool: 'scene_delete' };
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
// 자동 정리의 활성 프로젝트 판정(구 배치 = projects/<이름>.json)
const activeProject = (name: string) => files.set(`projects/${name}.json`, '{}');

async function loaded() {
  const svc = new TrashService();
  await svc.loadTrash();
  return svc;
}

beforeEach(() => {
  files.clear();
  failWrite.clear();
  failRenameFile.clear();
  setWorkspaceLayoutActive(false);
  clock = T0;
  nowSpy = jest.spyOn(Date, 'now').mockImplementation(() => clock);
});
afterEach(() => nowSpy.mockRestore());
afterAll(() => setWorkspaceLayoutActive(false));

describe('① 출처 없는 호출 = 예전과 같은 결과', () => {
  test('이미지: meta 는 지금 시각, 표시 파일·색인 키를 만들지 않는다', async () => {
    files.set('outs/P/S/a.png', 'A');
    const svc = await loaded();
    const sess = makeSession('P', [makeScene('S')]);
    const r = await svc.moveImagesToTrashDetailed(sess, makeScene('S'), ['outs/P/S/a.png']);
    expect(r).toEqual({ moved: ['outs/P/S/a.png'], failed: [] });
    expect(files.get(META)).toBe(JSON.stringify({ 'a.png': T0 }));
    expect(files.has(MARK)).toBe(false);
    expect(files.has('trash.json')).toBe(false);
  });

  test('사람 경로의 같은 이름 덮어쓰기는 그대로(이번 파트에서 건드리지 않음)', async () => {
    files.set('outs/P/S/a.png', 'NEW');
    files.set('outs/P/S/.trash/a.png', 'OLD');
    const svc = await loaded();
    const r = await svc.moveImagesToTrashDetailed(makeSession('P', []), makeScene('S'), ['outs/P/S/a.png']);
    expect(r.moved).toEqual(['outs/P/S/a.png']);
    expect(files.get('outs/P/S/.trash/a.png')).toBe('NEW');
  });

  test('씬: 기록 = { sceneData, deletedAt } 그대로, 최상위 키는 scenes·projects 뿐', async () => {
    files.set('outs/P/S/a.png', 'A');
    const svc = await loaded();
    const sc = makeScene('S');
    const sess = makeSession('P', [sc]);
    expect(await svc.moveSceneToTrash(sess, sc)).toBe('S');
    expect(files.get('trash.json')).toBe(
      JSON.stringify({
        scenes: { 'P:S': { sceneData: { name: 'S', type: 'scene', slots: [], mains: [] }, deletedAt: T0 } },
        projects: {},
      }),
    );
  });

  test('구버전이 쓴 trash.json(새 키 없음)을 읽고 다시 써도 바이트가 같다', async () => {
    const old = JSON.stringify({ scenes: { 'P:X': { sceneData: { name: 'X', type: 'scene' }, deletedAt: 5 } }, projects: {} });
    files.set('trash.json', old);
    const svc = await loaded();
    await svc.saveTrash();
    expect(files.get('trash.json')).toBe(old);
    expect(svc.getDeletedScenes('P')).toEqual([{ name: 'X', type: 'scene', deletedAt: 5 }]);
  });
});

describe('② 에이전트 이미지 이동', () => {
  test('표시 먼저 · meta = 만료 − 3일(구버전 보험) · 색인에 폴더', async () => {
    files.set('outs/P/S/a.png', 'A');
    const svc = await loaded();
    const r = await svc.moveImagesToTrashDetailed(makeSession('P', []), makeScene('S'), ['outs/P/S/a.png'], AGENT);
    expect(r).toEqual({ moved: ['outs/P/S/a.png'], failed: [] });
    const metaAt = T0 + (AGENT_TRASH_RETENTION_DAYS - IMAGE_RETENTION_DAYS) * DAY;
    expect(json(MARK)).toEqual({ 'a.png': { at: T0, metaAt, tool: 'scene_delete' } });
    expect(json(META)).toEqual({ 'a.png': metaAt });
    expect(trashJson().agentImageScenes).toEqual([
      { project: 'P', root: 'outs', scene: 'S', first: T0 + AGENT_TRASH_RETENTION_DAYS * DAY },
    ]);
    // 화면에는 실제 시각
    const list = await svc.getTrashImages(makeSession('P', []), makeScene('S'));
    expect(list).toEqual([{ filename: 'a.png', deletedAt: T0, byAgent: true }]);
  });

  test('표시를 못 쓰면 하나도 옮기지 않는다', async () => {
    files.set('outs/P/S/a.png', 'A');
    files.set('outs/P/S/b.png', 'B');
    failWrite.add(MARK);
    const svc = await loaded();
    const r = await svc.moveImagesToTrashDetailed(
      makeSession('P', []),
      makeScene('S'),
      ['outs/P/S/a.png', 'outs/P/S/b.png'],
      AGENT,
    );
    expect(r).toEqual({ moved: [], failed: ['outs/P/S/a.png', 'outs/P/S/b.png'] });
    expect(files.get('outs/P/S/a.png')).toBe('A');
    expect(files.has('outs/P/S/.trash/a.png')).toBe(false);
  });

  test('표시 파일이 손상돼 있으면 옮기지 않는다(다른 표시를 덮어 잃지 않게)', async () => {
    files.set('outs/P/S/a.png', 'A');
    files.set(MARK, '{broken');
    const svc = await loaded();
    const r = await svc.moveImagesToTrashDetailed(makeSession('P', []), makeScene('S'), ['outs/P/S/a.png'], AGENT);
    expect(r.failed).toEqual(['outs/P/S/a.png']);
    expect(files.get(MARK)).toBe('{broken');
  });

  test('휴지통에 같은 이름이 있으면 덮지 않고 그 파일만 실패', async () => {
    files.set('outs/P/S/a.png', 'NEW');
    files.set('outs/P/S/b.png', 'B');
    files.set('outs/P/S/.trash/a.png', 'OLD');
    files.set(META, JSON.stringify({ 'a.png': 1 }));
    const svc = await loaded();
    const r = await svc.moveImagesToTrashDetailed(
      makeSession('P', []),
      makeScene('S'),
      ['outs/P/S/a.png', 'outs/P/S/b.png'],
      AGENT,
    );
    expect(r).toEqual({ moved: ['outs/P/S/b.png'], failed: ['outs/P/S/a.png'] });
    expect(files.get('outs/P/S/.trash/a.png')).toBe('OLD');
    expect(files.get('outs/P/S/a.png')).toBe('NEW');
    expect(json(META)['a.png']).toBe(1);
    expect(Object.keys(json(MARK))).toEqual(['b.png']);
  });

  test('이동에 실패한 파일의 표시 줄은 뺀다', async () => {
    files.set('outs/P/S/a.png', 'A');
    files.set('outs/P/S/b.png', 'B');
    failRenameFile.add('outs/P/S/a.png');
    const svc = await loaded();
    const r = await svc.moveImagesToTrashDetailed(
      makeSession('P', []),
      makeScene('S'),
      ['outs/P/S/a.png', 'outs/P/S/b.png'],
      AGENT,
    );
    expect(r).toEqual({ moved: ['outs/P/S/b.png'], failed: ['outs/P/S/a.png'] });
    expect(Object.keys(json(MARK))).toEqual(['b.png']);
  });
});

async function agentImageInTrash(svc: TrashService, names: string[] = ['a.png']) {
  for (const n of names) files.set('outs/P/S/' + n, n);
  await svc.moveImagesToTrashDetailed(
    makeSession('P', []),
    makeScene('S'),
    names.map((n) => 'outs/P/S/' + n),
    AGENT,
  );
}

describe('③ 자동 정리 — 이미지', () => {
  test('표시 이미지는 3일·29일·30일·31일 모두 지우지 않고, 사람 이미지는 3일에 지운다', async () => {
    activeProject('P');
    const svc = await loaded();
    await agentImageInTrash(svc);
    files.set('outs/P/S/h.png', 'H');
    await svc.moveImagesToTrashDetailed(makeSession('P', []), makeScene('S'), ['outs/P/S/h.png']);
    for (const d of [3, 29, 30, 31]) {
      clock = T0 + d * DAY;
      await svc.autoCleanup();
      expect(files.has('outs/P/S/.trash/a.png')).toBe(true);
    }
    expect(files.has('outs/P/S/.trash/h.png')).toBe(false);
    expect(Object.keys(json(META))).toEqual(['a.png']);
  });

  test('30일 경계: 만료 조회는 30일 전에는 비고, 30일째부터 나온다', async () => {
    activeProject('P');
    const svc = await loaded();
    await agentImageInTrash(svc);
    clock = T0 + 30 * DAY - 1;
    expect((await svc.getExpiredAgentTrash()).images).toEqual([]);
    clock = T0 + 30 * DAY;
    expect((await svc.getExpiredAgentTrash()).images).toEqual([
      { project: 'P', root: 'outs', scene: 'S', inTrashedScene: false, filename: 'a.png', at: T0, due: T0 + 30 * DAY },
    ]);
  });

  test('고아 입양: meta 에서 빠진 표시 파일은 지금 시각이 아니라 표시의 보험 값으로 다시 등록, 표시는 그대로', async () => {
    activeProject('P');
    const svc = await loaded();
    await agentImageInTrash(svc, ['a.png', 'b.png']);
    const markBefore = files.get(MARK);
    const metaAt = json(MARK)['a.png'].metaAt;
    files.set(META, JSON.stringify({ 'b.png': metaAt }));
    clock = T0 + 10 * DAY;
    await svc.autoCleanup();
    expect(json(META)).toEqual({ 'b.png': metaAt, 'a.png': metaAt });
    expect(files.get(MARK)).toBe(markBefore);
  });

  test('표시 파일이 손상된 폴더는 그 회차에 아무것도 지우지 않는다', async () => {
    activeProject('P');
    files.set('outs/P/S/.trash/h.png', 'H');
    files.set(META, JSON.stringify({ 'h.png': T0 }));
    files.set(MARK, 'not json');
    const svc = await loaded();
    clock = T0 + 5 * DAY;
    await svc.autoCleanup();
    expect(files.has('outs/P/S/.trash/h.png')).toBe(true);
  });

  test('구버전이 비우거나 복원해 파일이 없어진 표시 줄은 걷어 내고, 남은 것이 없으면 표시 파일을 지운다', async () => {
    activeProject('P');
    const svc = await loaded();
    await agentImageInTrash(svc);
    // 구버전 「비우기」: 파일과 meta 줄만 지우고 표시 파일은 남김
    files.delete('outs/P/S/.trash/a.png');
    files.set(META, '{}');
    clock = T0 + DAY;
    await svc.autoCleanup();
    expect(files.has(MARK)).toBe(false);
    expect(trashJson().agentImageScenes).toBeUndefined();
  });

  test('표시 파일이 없는 폴더는 예전 규칙 그대로(고아 입양 = 지금 시각)', async () => {
    activeProject('P');
    files.set('outs/P/S/.trash/x.png', 'X');
    files.set(META, '{}');
    const svc = await loaded();
    await svc.autoCleanup();
    expect(json(META)).toEqual({ 'x.png': T0 });
    expect(files.has('trash.json')).toBe(false);
  });
});

describe('③-2 구버전 보험(구버전 자동 정리 식: 지금 − 값 ≥ 보존 기간)', () => {
  const oldDeletes = (stored: number, retentionDays: number, now: number) => now - stored >= retentionDays * DAY;
  test('이미지 보험 값은 30일째에야 구버전이 지운다', async () => {
    const svc = await loaded();
    await agentImageInTrash(svc);
    const v = json(META)['a.png'];
    expect(oldDeletes(v, IMAGE_RETENTION_DAYS, T0 + 30 * DAY - 1)).toBe(false);
    expect(oldDeletes(v, IMAGE_RETENTION_DAYS, T0 + 30 * DAY)).toBe(true);
  });
  test('에이전트 씬의 deletedAt 보험도 30일째', async () => {
    const svc = await loaded();
    const sc = makeScene('S');
    await svc.moveSceneToTrash(makeSession('P', [sc]), sc, AGENT);
    const v = trashJson().scenes['P:S'].deletedAt;
    expect(v).toBe(T0 + (AGENT_TRASH_RETENTION_DAYS - SCENE_RETENTION_DAYS) * DAY);
    expect(oldDeletes(v, SCENE_RETENTION_DAYS, T0 + 30 * DAY - 1)).toBe(false);
    expect(oldDeletes(v, SCENE_RETENTION_DAYS, T0 + 30 * DAY)).toBe(true);
  });
});

describe('④ 씬', () => {
  test('에이전트가 넣은 씬: 표시·보험, 목록은 실제 시각, 40일이 지나도 자동 정리는 지우지 않고 조회에 나온다', async () => {
    activeProject('P');
    files.set('outs/P/S/a.png', 'A');
    const svc = await loaded();
    const sc = makeScene('S');
    await svc.moveSceneToTrash(makeSession('P', [sc]), sc, AGENT);
    const entry = trashJson().scenes['P:S'];
    expect(entry.agent).toEqual({ at: T0, byAgent: true, tool: 'scene_delete' });
    expect(svc.getDeletedScenes('P')).toEqual([{ name: 'S', type: 'scene', deletedAt: T0, byAgent: true }]);
    clock = T0 + 29 * DAY;
    expect((await svc.getExpiredAgentTrash()).scenes).toEqual([]);
    clock = T0 + 40 * DAY;
    await svc.autoCleanup();
    expect(files.has('outs/P/.trash/S/a.png')).toBe(true);
    expect((await svc.getExpiredAgentTrash()).scenes).toEqual([
      { project: 'P', slot: 'S', type: 'scene', at: T0, due: T0 + 30 * DAY },
    ]);
  });

  test('사람이 지운 씬 안에 표시 이미지가 있으면 기록에 표시·보험, 14일에 지우지 않는다', async () => {
    activeProject('P');
    const svc = await loaded();
    await agentImageInTrash(svc); // T0 에 에이전트가 이미지를 넣음
    clock = T0 + 5 * DAY;
    files.set('outs/P/S/keep.png', 'K');
    const sc = makeScene('S');
    await svc.moveSceneToTrash(makeSession('P', [sc]), sc); // 사람이 씬을 지움
    const entry = trashJson().scenes['P:S'];
    const innerDue = T0 + 30 * DAY; // 기산점은 이미지를 넣은 시각 그대로
    expect(entry.agent).toEqual({ at: T0 + 5 * DAY, inner: innerDue });
    expect(entry.deletedAt).toBe(innerDue - SCENE_RETENTION_DAYS * DAY);
    expect(trashJson().agentImageScenes).toBeUndefined(); // 활성 폴더 색인에서는 빠짐
    expect(svc.getDeletedScenes('P')[0].deletedAt).toBe(T0 + 5 * DAY);
    clock = T0 + 25 * DAY; // 사람 기준 20일
    await svc.autoCleanup();
    expect(files.has('outs/P/.trash/S/.trash/a.png')).toBe(true);
    // 30일 뒤 안쪽 이미지가 조회에 나온다
    clock = T0 + 30 * DAY;
    expect((await svc.getExpiredAgentTrash()).images).toEqual([
      { project: 'P', root: 'outs', scene: 'S', inTrashedScene: true, filename: 'a.png', at: T0, due: innerDue },
    ]);
  });

  test('안쪽 표시가 풀리면(파일이 사라짐) 실제 시각으로 보통 규칙 — 14일 지나면 지운다', async () => {
    activeProject('P');
    const svc = await loaded();
    await agentImageInTrash(svc);
    const sc = makeScene('S');
    await svc.moveSceneToTrash(makeSession('P', [sc]), sc);
    files.delete('outs/P/.trash/S/.trash/a.png'); // 안쪽 이미지가 다른 길로 없어짐
    clock = T0 + 10 * DAY;
    await svc.autoCleanup();
    expect(trashJson().scenes['P:S']).toEqual({
      sceneData: { name: 'S', type: 'scene', slots: [], mains: [] },
      deletedAt: T0,
    });
    clock = T0 + 14 * DAY;
    await svc.autoCleanup();
    expect(trashJson().scenes['P:S']).toBeUndefined();
  });

  test('씬 복원: 기록이 지워지고 안쪽 표시는 활성 폴더 색인으로 돌아온다', async () => {
    const svc = await loaded();
    await agentImageInTrash(svc);
    const sc = makeScene('S');
    const sess = makeSession('P', [sc]);
    await svc.moveSceneToTrash(sess, sc);
    await svc.restoreScene(sess, 'S');
    expect(trashJson().scenes['P:S']).toBeUndefined();
    expect(trashJson().agentImageScenes).toEqual([
      { project: 'P', root: 'outs', scene: 'S', first: T0 + 30 * DAY },
    ]);
    expect(files.has(MARK)).toBe(true);
  });
});

describe('⑤ 정리·이관·조회', () => {
  test('이미지 복원 = 그 줄을 빼고, 남은 것이 없으면 표시 파일과 색인 줄을 지운다', async () => {
    const svc = await loaded();
    await agentImageInTrash(svc, ['a.png', 'b.png']);
    await svc.restoreImages(makeSession('P', []), makeScene('S'), ['a.png']);
    expect(Object.keys(json(MARK))).toEqual(['b.png']);
    await svc.restoreImages(makeSession('P', []), makeScene('S'), ['b.png']);
    expect(files.has(MARK)).toBe(false);
    expect(trashJson().agentImageScenes).toBeUndefined();
    expect(files.get('outs/P/S/a.png')).toBe('a.png');
  });

  test('영구 삭제·비우기 = 그 줄을 뺀다', async () => {
    const svc = await loaded();
    await agentImageInTrash(svc, ['a.png', 'b.png']);
    await svc.permanentlyDeleteImages(makeSession('P', []), makeScene('S'), ['a.png']);
    expect(Object.keys(json(MARK))).toEqual(['b.png']);
    await svc.emptyImageTrash(makeSession('P', []), makeScene('S'));
    expect(files.has(MARK)).toBe(false);
  });

  test('색인 자가 복구: 구버전이 저장해 색인이 떨어지거나 틀린 줄이 있어도 자동 정리가 다시 채운다', async () => {
    activeProject('P');
    const svc0 = await loaded();
    await agentImageInTrash(svc0);
    const t = trashJson();
    delete t.agentImageScenes; // 구버전 저장
    t.agentImageScenes = [{ project: 'P', root: 'outs', scene: 'GONE', first: 1 }];
    files.set('trash.json', JSON.stringify(t));
    const svc = await loaded();
    await svc.autoCleanup();
    expect(trashJson().agentImageScenes).toEqual([
      { project: 'P', root: 'outs', scene: 'S', first: T0 + 30 * DAY },
    ]);
  });

  test('프로젝트 이름 변경: 씬 기록의 표시와 색인이 새 이름으로', async () => {
    const svc = await loaded();
    await agentImageInTrash(svc);
    const sc = makeScene('T');
    await svc.moveSceneToTrash(makeSession('P', [sc]), sc, AGENT);
    await svc.renameProjectKeys('P', 'Q');
    const t = trashJson();
    expect(t.scenes['Q:T'].agent).toEqual({ at: T0, byAgent: true, tool: 'scene_delete' });
    expect(t.agentImageScenes).toEqual([{ project: 'Q', root: 'outs', scene: 'S', first: T0 + 30 * DAY }]);
  });

  test('휴지통에 있는(활성이 아닌) 프로젝트의 이미지는 만료 조회에 넣지 않는다', async () => {
    const svc = await loaded(); // projects/P.json 없음 = 활성 아님
    await agentImageInTrash(svc);
    clock = T0 + 31 * DAY;
    expect((await svc.getExpiredAgentTrash()).images).toEqual([]);
  });

  test('미루기: 확인 기한과 보험 값을 지금 + 30일로(실제 시각은 그대로)', async () => {
    activeProject('P');
    const svc = await loaded();
    await agentImageInTrash(svc);
    const sc = makeScene('T');
    await svc.moveSceneToTrash(makeSession('P', [sc]), sc, AGENT);
    clock = T0 + 31 * DAY;
    const exp = await svc.getExpiredAgentTrash();
    expect(await svc.deferAgentTrash(exp)).toBe(2);
    const due = clock + 30 * DAY;
    expect(json(MARK)['a.png']).toMatchObject({ at: T0, due, metaAt: due - IMAGE_RETENTION_DAYS * DAY });
    expect(json(META)['a.png']).toBe(due - IMAGE_RETENTION_DAYS * DAY);
    const entry = trashJson().scenes['P:T'];
    expect(entry.agent).toMatchObject({ at: T0, due });
    expect(entry.deletedAt).toBe(due - SCENE_RETENTION_DAYS * DAY);
    expect(await svc.getExpiredAgentTrash()).toEqual({ scenes: [], images: [] });
    expect(svc.getDeletedScenes('P')[0].deletedAt).toBe(T0);
  });
});

describe('형식 함수', () => {
  test('realTrashTime — 표시가 있으면 at, 없거나 틀리면 저장값', () => {
    expect(realTrashTime(99, { at: 5 })).toBe(5);
    expect(realTrashTime(99, undefined)).toBe(99);
    expect(realTrashTime(99, { at: 'x' })).toBe(99);
  });
  test('parseAgentImageMarks — 객체가 아니면 null, 모양이 틀린 줄은 버린다', () => {
    expect(parseAgentImageMarks('[]')).toBeNull();
    expect(parseAgentImageMarks('x')).toBeNull();
    expect(parseAgentImageMarks(JSON.stringify({ a: { at: 1, metaAt: 2 }, b: { at: 'x' } }))).toEqual({
      a: { at: 1, metaAt: 2 },
    });
  });
});

describe('⑥ 되돌리기 기록기가 출처를 실어 나른다', () => {
  function service() {
    return new UndoService({ curSession: () => undefined, isMirror: () => false, toast: jest.fn(), now: () => 1 });
  }

  test('씬: 출처가 없으면 인자 둘(예전 그대로), 있으면 셋 — 다시 실행도 같은 출처', async () => {
    const sc = makeScene('S');
    const sess = makeSession('P', [sc]);
    const calls: any[][] = [];
    const ops: SceneStructureOps = {
      moveSceneToTrash: jest.fn(async (...a: any[]) => {
        calls.push(a);
        a[0].removeScene(a[1].type, a[1].name);
        return a[1].name;
      }) as any,
      restoreScene: jest.fn(async (s: any, slot: string) => {
        const back = makeScene(slot);
        s.addScene(back);
        return back;
      }),
      renameScene: jest.fn(async () => {}),
      renameInpaintScene: jest.fn(async () => true),
      getSceneBookmark: () => undefined,
      setSceneBookmark: jest.fn(async () => {}),
    };
    const svc = service();
    const human = beginSceneDelete(sess, { service: svc, sceneOps: ops });
    await human.trash(sc);
    expect(calls[0]).toHaveLength(2);

    const sc2 = makeScene('S2');
    sess.addScene(sc2);
    const rec = beginSceneDelete(sess, { service: svc, sceneOps: ops, origin: AGENT });
    await rec.trash(sc2);
    expect(rec.commit()).toBe(true);
    expect(calls[1][2]).toEqual(AGENT);
    expect(await svc.undo(sess)).toBe(true); // 휴지통에서 꺼냄
    expect(await svc.redo(sess)).toBe(true); // 다시 휴지통으로 — 같은 출처
    expect(calls[2][2]).toEqual(AGENT);
  });

  test('이미지: 출처가 없으면 opts 에 origin 칸이 없고, 있으면 실린다', async () => {
    const sc: any = { ...makeScene('S'), imageMap: ['a.png'], mains: [], game: undefined, round: undefined };
    const sess = makeSession('P', [sc]);
    const seen: any[] = [];
    const ops: ImageFileOps = {
      outputDir: () => 'outs/P/S',
      deleteImageFiles: jest.fn(async (_s, _sc, paths, o) => {
        seen.push(o);
        return { moved: paths, failed: [] };
      }),
      restoreImages: jest.fn(async (_s, _sc, names) => ({ restored: names, failed: [], missing: [] })),
      refreshScene: jest.fn(async () => {}),
      setImageMain: jest.fn(),
      applyImageOrder: () => true,
      applyRanking: jest.fn(),
      copyImageFiles: jest.fn(async () => ({ created: [], failed: [] })),
      imageRetentionDays: 3,
    };
    const svc = service();
    const human = beginImageDelete(sess, { service: svc, imageOps: ops });
    await human.delete(sc, ['outs/P/S/a.png']);
    expect(seen[0]).toEqual({ notify: undefined });
    expect('origin' in seen[0]).toBe(false);
    const rec = beginImageDelete(sess, { service: svc, imageOps: ops, origin: AGENT });
    await rec.delete(sc, ['outs/P/S/a.png']);
    expect(seen[1].origin).toEqual(AGENT);
  });
});
