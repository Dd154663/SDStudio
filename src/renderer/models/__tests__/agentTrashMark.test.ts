/**
 * 휴지통의 「에이전트가 넣음」 표시(2026-12-02 덩어리 1 파트 1-2) — 메모리 파일시스템으로 TrashService 검증.
 *  ① 출처 없는 호출(사람)은 예전과 같은 파일·기록(표시 파일·색인 키를 만들지 않음)
 *  2026-12-12 규칙 하나: 만료 = 저장된 시각 칸 + 보존 기간(이미지 3일·씬 14일, 사람·에이전트 같음). 표시는 이름표용.
 *  ② 에이전트 이미지 이동: 표시 먼저·meta = 지금 / 표시를 못 쓰면 옮기지 않음 / 같은 이름은 덮지 않음
 *  ③ 자동 정리 — 이미지: 새 표시 3일, 사람 3일, 옛 형식(시각이 밀린) 표시는 넣은 지 30일째·미룬 기한, 표시 줄 걷기, 손상된 표시
 *  ④ 씬: 새 에이전트 씬 14일, 사람 씬 14일, 옛 형식 에이전트 씬·inner 씬은 30일째, 넘어가기 보험
 *  ⑤ 복원·영구 삭제 때 표시 정리, 옛 색인 키 버림, 프로젝트 이름 변경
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
  parseAgentImageMarks,
  realTrashTime,
  sceneTrashDeletedAt,
} from '../agentTrashMark';
import { setWorkspaceLayoutActive } from '../storageLayout';
import { IMAGE_BIN_RETENTION_DAYS, IMAGE_BIN_RETENTION_NOTE } from '../agent/agentImageBin';
import { SCENE_BIN_RETENTION_DAYS, SCENE_BIN_RETENTION_NOTE } from '../agent/agentSceneDelete';
import { beginImageDelete, beginSceneDelete, ImageFileOps } from '../deleteUndo';
import { SceneStructureOps } from '../sceneStructureUndo';
import { UndoService } from '../undoService';

const DAY = 24 * 60 * 60 * 1000;
const T0 = 1_700_000_000_000;
/** 옛 형식(2026-12-02 ~ 12-12)의 확인 기한 일수 — 이 코드에서는 더 쓰지 않고 옛 파일을 만들 때만 */
const OLD_AGENT_DAYS = 30;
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
  test('표시 먼저 · meta = 지금(사람과 같음) · metaAt = at · 색인 키를 만들지 않음 · 화면은 이름표', async () => {
    files.set('outs/P/S/a.png', 'A');
    const svc = await loaded();
    const r = await svc.moveImagesToTrashDetailed(makeSession('P', []), makeScene('S'), ['outs/P/S/a.png'], AGENT);
    expect(r).toEqual({ moved: ['outs/P/S/a.png'], failed: [] });
    expect(json(MARK)).toEqual({ 'a.png': { at: T0, metaAt: T0, tool: 'scene_delete' } });
    expect(json(META)).toEqual({ 'a.png': T0 });
    expect(files.has('trash.json')).toBe(false);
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

// 옛 형식(2026-12-02 ~ 12-12 코드가 쓴 모양)을 파일로 직접 만든다 — 시각 칸이 「확인 기한 − 보존 기간」으로 밀려 있다.
function oldFormatImage(name: string, at: number, due: number = at + OLD_AGENT_DAYS * DAY) {
  const metaAt = due - IMAGE_RETENTION_DAYS * DAY;
  files.set('outs/P/S/.trash/' + name, name);
  const meta = files.has(META) ? json(META) : {};
  meta[name] = metaAt;
  files.set(META, JSON.stringify(meta));
  const marks = files.has(MARK) ? json(MARK) : {};
  marks[name] = due === at + OLD_AGENT_DAYS * DAY ? { at, metaAt, tool: 'delete' } : { at, metaAt, due, tool: 'delete' };
  files.set(MARK, JSON.stringify(marks));
}

describe('③ 자동 정리 — 이미지(만료 = meta 값 + 3일 하나)', () => {
  test('(a) 에이전트가 방금 넣은 이미지는 3일 전에는 남고 3일째 지워진다 — (c) 표시 파일도 걷힌다', async () => {
    activeProject('P');
    const svc = await loaded();
    await agentImageInTrash(svc);
    clock = T0 + IMAGE_RETENTION_DAYS * DAY - 1;
    await svc.autoCleanup();
    expect(files.has('outs/P/S/.trash/a.png')).toBe(true);
    expect(Object.keys(json(MARK))).toEqual(['a.png']);
    clock = T0 + IMAGE_RETENTION_DAYS * DAY;
    await svc.autoCleanup();
    expect(files.has('outs/P/S/.trash/a.png')).toBe(false);
    expect(json(META)).toEqual({});
    expect(files.has(MARK)).toBe(false);
  });

  test('(c) 한 폴더에 둘 — 지운 것의 표시 줄만 걷히고 남은 것의 줄은 그대로', async () => {
    activeProject('P');
    const svc = await loaded();
    await agentImageInTrash(svc, ['a.png']);
    clock = T0 + 2 * DAY;
    await agentImageInTrash(svc, ['b.png']);
    clock = T0 + 3 * DAY;
    await svc.autoCleanup();
    expect(files.has('outs/P/S/.trash/a.png')).toBe(false);
    expect(files.has('outs/P/S/.trash/b.png')).toBe(true);
    expect(json(MARK)).toEqual({ 'b.png': { at: T0 + 2 * DAY, metaAt: T0 + 2 * DAY, tool: 'scene_delete' } });
  });

  test('(d) 사람이 넣은 이미지는 종전과 같이 3일째 지워진다(표시 파일 없음)', async () => {
    activeProject('P');
    const svc = await loaded();
    files.set('outs/P/S/h.png', 'H');
    await svc.moveImagesToTrashDetailed(makeSession('P', []), makeScene('S'), ['outs/P/S/h.png']);
    clock = T0 + 3 * DAY - 1;
    await svc.autoCleanup();
    expect(files.has('outs/P/S/.trash/h.png')).toBe(true);
    clock = T0 + 3 * DAY;
    await svc.autoCleanup();
    expect(files.has('outs/P/S/.trash/h.png')).toBe(false);
    expect(files.has(MARK)).toBe(false);
  });

  test('(b) 옛 형식 표시 이미지 — 넣은 지 30일 전에는 남고 30일째 지워진다, 표시 줄도 걷힌다', async () => {
    activeProject('P');
    oldFormatImage('a.png', T0);
    const svc = await loaded();
    for (const d of [3, 14, 29]) {
      clock = T0 + d * DAY;
      await svc.autoCleanup();
      expect(files.has('outs/P/S/.trash/a.png')).toBe(true);
    }
    clock = T0 + OLD_AGENT_DAYS * DAY - 1;
    await svc.autoCleanup();
    expect(files.has('outs/P/S/.trash/a.png')).toBe(true);
    // 화면 날짜·이름표는 실제 넣은 시각
    expect(await svc.getTrashImages(makeSession('P', []), makeScene('S'))).toEqual([
      { filename: 'a.png', deletedAt: T0, byAgent: true, expiryBase: T0 + (OLD_AGENT_DAYS - IMAGE_RETENTION_DAYS) * DAY },
    ]);
    clock = T0 + OLD_AGENT_DAYS * DAY;
    await svc.autoCleanup();
    expect(files.has('outs/P/S/.trash/a.png')).toBe(false);
    expect(files.has(MARK)).toBe(false);
  });

  test('(b) 옛 형식에서 미룬 이미지는 미룬 기한에 지워진다(옛 due 칸은 무시해도 meta 값이 그 기한을 담고 있음)', async () => {
    activeProject('P');
    const due = T0 + 45 * DAY;
    oldFormatImage('a.png', T0, due);
    const svc = await loaded();
    clock = due - 1;
    await svc.autoCleanup();
    expect(files.has('outs/P/S/.trash/a.png')).toBe(true);
    clock = due;
    await svc.autoCleanup();
    expect(files.has('outs/P/S/.trash/a.png')).toBe(false);
  });

  test('고아 입양: meta 에서 빠진 표시 파일은 지금 시각이 아니라 표시의 metaAt 으로 다시 등록(옛 형식은 뒤로 민 값 그대로)', async () => {
    activeProject('P');
    oldFormatImage('a.png', T0);
    oldFormatImage('b.png', T0);
    const metaAt = json(MARK)['a.png'].metaAt;
    files.set(META, JSON.stringify({ 'b.png': metaAt }));
    const svc = await loaded();
    clock = T0 + 10 * DAY;
    await svc.autoCleanup();
    expect(json(META)).toEqual({ 'b.png': metaAt, 'a.png': metaAt });
    expect(Object.keys(json(MARK)).sort()).toEqual(['a.png', 'b.png']);
  });

  test('표시 파일이 손상돼도 만료는 meta 값 그대로 — 표시 파일은 건드리지 않고, 입양은 이번에 하지 않는다', async () => {
    activeProject('P');
    files.set('outs/P/S/.trash/h.png', 'H');
    files.set('outs/P/S/.trash/o.png', 'O'); // meta 에 없는 파일
    files.set(META, JSON.stringify({ 'h.png': T0 }));
    files.set(MARK, 'not json');
    const svc = await loaded();
    clock = T0 + 2 * DAY;
    await svc.autoCleanup();
    expect(files.has('outs/P/S/.trash/h.png')).toBe(true);
    expect(json(META)).toEqual({ 'h.png': T0 });
    clock = T0 + 3 * DAY;
    await svc.autoCleanup();
    expect(files.has('outs/P/S/.trash/h.png')).toBe(false);
    expect(files.has('outs/P/S/.trash/o.png')).toBe(true);
    expect(files.get(MARK)).toBe('not json');
  });

  test('구버전이 비우거나 복원해 파일이 없어진 표시 줄은 걷어 내고, 남은 것이 없으면 표시 파일을 지운다', async () => {
    activeProject('P');
    const svc = await loaded();
    await agentImageInTrash(svc);
    files.delete('outs/P/S/.trash/a.png');
    files.set(META, '{}');
    clock = T0 + DAY;
    await svc.autoCleanup();
    expect(files.has(MARK)).toBe(false);
    expect(files.has('trash.json')).toBe(false);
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

describe('④ 씬(만료 = deletedAt + 14일 하나)', () => {
  test('(a)(e) 에이전트가 방금 넣은 씬: deletedAt = 지금, 이름표, 14일 전에는 남고 14일째 이미지와 함께 지워진다', async () => {
    activeProject('P');
    files.set('outs/P/S/a.png', 'A');
    const svc = await loaded();
    const sc = makeScene('S');
    await svc.moveSceneToTrash(makeSession('P', [sc]), sc, AGENT);
    const entry = trashJson().scenes['P:S'];
    expect(entry.deletedAt).toBe(T0);
    expect(entry.agent).toEqual({ at: T0, byAgent: true, tool: 'scene_delete' });
    expect(svc.getDeletedScenes('P')).toEqual([{ name: 'S', type: 'scene', deletedAt: T0, byAgent: true }]);
    clock = T0 + SCENE_RETENTION_DAYS * DAY - 1;
    await svc.autoCleanup();
    expect(trashJson().scenes['P:S']).toBeDefined();
    clock = T0 + SCENE_RETENTION_DAYS * DAY;
    await svc.autoCleanup();
    expect(trashJson().scenes['P:S']).toBeUndefined();
    expect(files.has('outs/P/.trash/S/a.png')).toBe(false);
  });

  test('(d) 사람이 넣은 씬은 종전과 같다 — 표시 없음, 14일째 지워짐', async () => {
    activeProject('P');
    files.set('outs/P/S/a.png', 'A');
    const svc = await loaded();
    const sc = makeScene('S');
    await svc.moveSceneToTrash(makeSession('P', [sc]), sc);
    expect(trashJson().scenes['P:S']).toEqual({ sceneData: { name: 'S', type: 'scene', slots: [], mains: [] }, deletedAt: T0 });
    clock = T0 + 14 * DAY - 1;
    await svc.autoCleanup();
    expect(trashJson().scenes['P:S']).toBeDefined();
    clock = T0 + 14 * DAY;
    await svc.autoCleanup();
    expect(trashJson().scenes['P:S']).toBeUndefined();
  });

  test('사람이 지운 씬 안에 새 형식 표시 이미지가 있어도 보통 기록(deletedAt = 지금, 표시 칸 없음)', async () => {
    activeProject('P');
    const svc = await loaded();
    await agentImageInTrash(svc);
    clock = T0 + DAY;
    const sc = makeScene('S');
    await svc.moveSceneToTrash(makeSession('P', [sc]), sc);
    expect(trashJson().scenes['P:S']).toEqual({ sceneData: { name: 'S', type: 'scene', slots: [], mains: [] }, deletedAt: T0 + DAY });
    expect(files.has('outs/P/.trash/S/.trash/a.png')).toBe(true);
  });

  test('(b) 옛 형식 에이전트 씬 — 넣은 지 30일 전에는 남고 30일째 지워진다, 날짜·이름표는 실제 시각', async () => {
    activeProject('P');
    files.set('outs/P/.trash/S/a.png', 'A');
    files.set(
      'trash.json',
      JSON.stringify({
        scenes: {
          'P:S': {
            sceneData: { name: 'S', type: 'scene' },
            deletedAt: T0 + (OLD_AGENT_DAYS - SCENE_RETENTION_DAYS) * DAY,
            agent: { at: T0, byAgent: true, tool: 'delete' },
          },
        },
        projects: {},
        agentImageScenes: [{ project: 'P', root: 'outs', scene: 'X', first: T0 + 30 * DAY }],
      }),
    );
    const svc = await loaded();
    expect(svc.getDeletedScenes('P')).toEqual([{ name: 'S', type: 'scene', deletedAt: T0, byAgent: true, expiryBase: T0 + (OLD_AGENT_DAYS - SCENE_RETENTION_DAYS) * DAY }]);
    clock = T0 + OLD_AGENT_DAYS * DAY - 1;
    await svc.autoCleanup();
    expect(files.has('outs/P/.trash/S/a.png')).toBe(true);
    clock = T0 + OLD_AGENT_DAYS * DAY;
    await svc.autoCleanup();
    expect(files.has('outs/P/.trash/S/a.png')).toBe(false);
    const t = trashJson();
    expect(t.scenes['P:S']).toBeUndefined();
    expect('agentImageScenes' in t).toBe(false); // 옛 색인은 다시 쓰지 않는다
  });

  test('(b) 옛 형식에서 미룬 에이전트 씬(due·뒤로 민 deletedAt)은 미룬 기한에 지워진다', async () => {
    activeProject('P');
    const due = T0 + 50 * DAY;
    files.set(
      'trash.json',
      JSON.stringify({
        scenes: {
          'P:S': {
            sceneData: { name: 'S', type: 'scene' },
            deletedAt: due - SCENE_RETENTION_DAYS * DAY,
            agent: { at: T0, byAgent: true, due },
          },
        },
        projects: {},
      }),
    );
    const svc = await loaded();
    clock = due - 1;
    await svc.autoCleanup();
    expect(trashJson().scenes['P:S']).toBeDefined();
    clock = due;
    await svc.autoCleanup();
    expect(trashJson().scenes['P:S']).toBeUndefined();
  });

  test('(b) 옛 형식 「사람이 지운 씬 안의 표시 이미지」(inner) — 안쪽 이미지의 30일째에 씬째 지워진다, 이름표 없음', async () => {
    activeProject('P');
    const innerDue = T0 + OLD_AGENT_DAYS * DAY; // 안쪽 이미지를 T0 에 넣음
    files.set('outs/P/.trash/S/.trash/a.png', 'A');
    files.set(
      'outs/P/.trash/S/.trash/' + AGENT_TRASH_MARK_FILE,
      JSON.stringify({ 'a.png': { at: T0, metaAt: innerDue - IMAGE_RETENTION_DAYS * DAY } }),
    );
    files.set(
      'trash.json',
      JSON.stringify({
        scenes: {
          'P:S': {
            sceneData: { name: 'S', type: 'scene' },
            deletedAt: innerDue - SCENE_RETENTION_DAYS * DAY,
            agent: { at: T0 + 5 * DAY, inner: innerDue },
          },
        },
        projects: {},
      }),
    );
    const svc = await loaded();
    expect(svc.getDeletedScenes('P')).toEqual([{ name: 'S', type: 'scene', deletedAt: T0 + 5 * DAY, expiryBase: T0 + (OLD_AGENT_DAYS - SCENE_RETENTION_DAYS) * DAY }]);
    clock = T0 + 5 * DAY + SCENE_RETENTION_DAYS * DAY; // 사람 기준 14일 — 아직
    await svc.autoCleanup();
    expect(files.has('outs/P/.trash/S/.trash/a.png')).toBe(true);
    clock = innerDue - 1;
    await svc.autoCleanup();
    expect(files.has('outs/P/.trash/S/.trash/a.png')).toBe(true);
    clock = innerDue;
    await svc.autoCleanup();
    expect(files.has('outs/P/.trash/S/.trash/a.png')).toBe(false);
    expect(trashJson().scenes['P:S']).toBeUndefined();
  });

  test('(b) 넘어가기 보험 — 옛 형식 표시 이미지가 든 활성 씬을 지금 지우면 씬이 그 이미지의 30일째보다 먼저 지워지지 않는다', async () => {
    activeProject('P');
    oldFormatImage('a.png', T0); // 활성 씬 S 의 이미지 휴지통에 옛 형식 표시 이미지(T0 에 넣음)
    const svc = await loaded();
    clock = T0 + 5 * DAY;
    const sc = makeScene('S');
    await svc.moveSceneToTrash(makeSession('P', [sc]), sc); // 사람이 씬을 지움
    const entry = trashJson().scenes['P:S'];
    expect(entry.deletedAt).toBe(T0 + (OLD_AGENT_DAYS - SCENE_RETENTION_DAYS) * DAY);
    expect(entry.agent).toEqual({ at: T0 + 5 * DAY }); // 화면 날짜용, 이름표 없음
    expect(svc.getDeletedScenes('P')).toEqual([{ name: 'S', type: 'scene', deletedAt: T0 + 5 * DAY, expiryBase: T0 + (OLD_AGENT_DAYS - SCENE_RETENTION_DAYS) * DAY }]);
    clock = T0 + OLD_AGENT_DAYS * DAY - 1;
    await svc.autoCleanup();
    expect(files.has('outs/P/.trash/S/.trash/a.png')).toBe(true);
    clock = T0 + OLD_AGENT_DAYS * DAY;
    await svc.autoCleanup();
    expect(trashJson().scenes['P:S']).toBeUndefined();
  });

  test('넘어가기 보험은 보험이 필요 없으면(옛 값이 이미 14일 안) 보통 기록', async () => {
    activeProject('P');
    oldFormatImage('a.png', T0);
    const svc = await loaded();
    clock = T0 + 20 * DAY; // 이미지는 T0+30일에 지워질 것 — 씬의 T0+34일보다 앞
    const sc = makeScene('S');
    await svc.moveSceneToTrash(makeSession('P', [sc]), sc);
    expect(trashJson().scenes['P:S']).toEqual({ sceneData: { name: 'S', type: 'scene', slots: [], mains: [] }, deletedAt: T0 + 20 * DAY });
  });

  test('씬 복원: 기록이 지워지고 안쪽 표시 파일은 폴더와 함께 돌아온다(색인 없음)', async () => {
    const svc = await loaded();
    await agentImageInTrash(svc);
    const sc = makeScene('S');
    const sess = makeSession('P', [sc]);
    await svc.moveSceneToTrash(sess, sc);
    await svc.restoreScene(sess, 'S');
    expect(trashJson().scenes['P:S']).toBeUndefined();
    expect('agentImageScenes' in trashJson()).toBe(false);
    expect(files.has(MARK)).toBe(true);
  });
});

describe('⑤ 표시 정리·이관', () => {
  test('이미지 복원 = 그 줄을 빼고, 남은 것이 없으면 표시 파일을 지운다', async () => {
    const svc = await loaded();
    await agentImageInTrash(svc, ['a.png', 'b.png']);
    await svc.restoreImages(makeSession('P', []), makeScene('S'), ['a.png']);
    expect(Object.keys(json(MARK))).toEqual(['b.png']);
    await svc.restoreImages(makeSession('P', []), makeScene('S'), ['b.png']);
    expect(files.has(MARK)).toBe(false);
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

  test('옛 색인 키(agentImageScenes)가 든 trash.json 은 읽고 다시 쓸 때 그 키를 버린다', async () => {
    files.set(
      'trash.json',
      JSON.stringify({ scenes: {}, projects: {}, agentImageScenes: [{ project: 'P', root: 'outs', scene: 'S', first: 1 }] }),
    );
    const svc = await loaded();
    await svc.saveTrash();
    expect(files.get('trash.json')).toBe(JSON.stringify({ scenes: {}, projects: {} }));
  });

  test('프로젝트 이름 변경: 씬 기록의 표시가 새 이름으로', async () => {
    const svc = await loaded();
    const sc = makeScene('T');
    await svc.moveSceneToTrash(makeSession('P', [sc]), sc, AGENT);
    await svc.renameProjectKeys('P', 'Q');
    const t = trashJson();
    expect(t.scenes['Q:T'].agent).toEqual({ at: T0, byAgent: true, tool: 'scene_delete' });
    expect(svc.getDeletedScenes('Q')).toEqual([{ name: 'T', type: 'scene', deletedAt: T0, byAgent: true }]);
  });
});

describe('에이전트 도구 문구의 보존 일수 = 휴지통 상수(단일 출처 대조)', () => {
  test('이미지 3일·씬 14일 — 문구에 그 숫자가 들고 「묻는다」는 말이 없다', () => {
    expect(IMAGE_BIN_RETENTION_DAYS).toBe(IMAGE_RETENTION_DAYS);
    expect(SCENE_BIN_RETENTION_DAYS).toBe(SCENE_RETENTION_DAYS);
    expect(IMAGE_BIN_RETENTION_NOTE).toContain(`${IMAGE_RETENTION_DAYS}일`);
    expect(SCENE_BIN_RETENTION_NOTE).toContain(`${SCENE_RETENTION_DAYS}일`);
    for (const note of [IMAGE_BIN_RETENTION_NOTE, SCENE_BIN_RETENTION_NOTE]) {
      expect(note).toContain('trash_restore');
      expect(note).not.toContain('묻');
      expect(note).not.toContain('30');
    }
  });
});

describe('형식 함수', () => {
  test('realTrashTime — 표시가 있으면 at, 없거나 틀리면 저장값', () => {
    expect(realTrashTime(99, { at: 5 })).toBe(5);
    expect(realTrashTime(99, undefined)).toBe(99);
    expect(realTrashTime(99, { at: 'x' })).toBe(99);
  });
  test('parseAgentImageMarks — 객체가 아니면 null, 모양이 틀린 줄은 버린다, 옛 due 칸은 무시', () => {
    expect(parseAgentImageMarks('[]')).toBeNull();
    expect(parseAgentImageMarks('x')).toBeNull();
    expect(parseAgentImageMarks(JSON.stringify({ a: { at: 1, metaAt: 2, due: 9 }, b: { at: 'x' } }))).toEqual({
      a: { at: 1, metaAt: 2 },
    });
  });
  test('sceneTrashDeletedAt — 지금보다 늦게 만료될 안쪽 값이 있을 때만 늦춘다', () => {
    const now = 100 * DAY;
    expect(sceneTrashDeletedAt(now, [], 3 * DAY, 14 * DAY)).toBe(now);
    expect(sceneTrashDeletedAt(now, [now - DAY, now, 'x', null], 3 * DAY, 14 * DAY)).toBe(now);
    expect(sceneTrashDeletedAt(now, [now + 20 * DAY], 3 * DAY, 14 * DAY)).toBe(now + 9 * DAY);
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
