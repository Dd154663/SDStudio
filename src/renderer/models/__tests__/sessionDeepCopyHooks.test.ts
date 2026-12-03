// 묶음 3 파트 3-6 — SessionService.duplicateSessionDeep 의 선택 인자(진행 알림·중단).
//  · 인자를 빼면 종전과 같다(복사 순서·createFrom·되감기 없음)
//  · onProgress = 파일 하나를 복사할 때마다 누적 수(뿌리·하위 폴더를 넘어 이어 셈)
//  · shouldCancel = 파일과 파일 사이에서 보고, 참이면 DeepCopyCancelledError 를 던져 기존 되감기(catch)로 간다 — 이번에 만든 대상만 지움
//  · project.json 을 만들기 직전에 한 번 더 보고, createFrom 이 시작된 뒤에는 보지 않는다

const calls: string[] = [];
/** 가짜 파일 시스템: 폴더 → { 파일 이름: 크기 } 와 하위 폴더 이름 */
const fs: Record<string, { files: Record<string, number>; dirs: string[] }> = {};
const backend = {
  listFiles: jest.fn(async (p: string) => {
    const d = fs[p];
    if (!d) throw new Error(`없음: ${p}`);
    return [...Object.keys(d.files), ...d.dirs];
  }),
  listFilesWithStats: jest.fn(async (p: string) => {
    const d = fs[p];
    if (!d) throw new Error(`없음: ${p}`);
    return Object.entries(d.files).map(([name, size]) => ({ name, size, mtime: 0 }));
  }),
  copyFile: jest.fn(async (src: string, dst: string) => {
    calls.push(`copy ${src} -> ${dst}`);
  }),
  deleteDir: jest.fn(async (p: string) => {
    calls.push(`deleteDir ${p}`);
  }),
  existFile: jest.fn(async () => false),
  readFile: jest.fn(async () => '{}'),
  writeFile: jest.fn(async () => {}),
  writeDataFile: jest.fn(async () => {}),
};

jest.mock('..', () => ({
  backend,
  imageService: {},
  workFlowService: {},
  zipService: {},
  sessionService: {},
  templateService: { filterVisibleProjects: (x: string[]) => x },
  taskQueueService: { addLog: jest.fn() },
}));
jest.mock('../AppService', () => ({
  appState: { storageWriteGuard: true, pushMessage: jest.fn() },
}));
jest.mock('../appStateRef', () => ({
  getAppState: () => require('../AppService').appState,
}));

import { SessionService } from '../SessionService';
import { DeepCopyCancelledError, isDeepCopyCancelled } from '../deepCopyHooks';
import { physicalDirOf, registerProjectDir, setWorkspaceLayoutActive, unregisterProjectDir } from '../storageLayout';

const source = () => ({ name: 'P', toJSON: () => ({ name: 'P', id: 'old-id', scenes: {} }) }) as any;

function seedFs() {
  for (const k of Object.keys(fs)) delete fs[k];
  // outs: 파일 둘 + 하위 폴더(파일 하나·점 파일 하나), inpaints: 파일 하나, 나머지 뿌리는 없음
  fs['outs/P'] = { files: { 'a.png': 10, 'b.png': 20 }, dirs: ['S1'] };
  fs['outs/P/S1'] = { files: { 'c.png': 30, '.hidden': 1 }, dirs: [] };
  fs['inpaints/P'] = { files: { 'd.png': 40 }, dirs: [] };
}

const makeSvc = () => {
  const svc = new SessionService() as any;
  svc.createFrom = jest.fn(async (name: string) => {
    calls.push(`createFrom ${name}`);
  });
  return svc;
};

beforeEach(() => {
  calls.length = 0;
  seedFs();
  jest.clearAllMocks();
  setWorkspaceLayoutActive(false);
});

afterAll(() => {
  setWorkspaceLayoutActive(false);
});

const copyLines = () => calls.filter((c) => c.startsWith('copy '));

describe('duplicateSessionDeep — 선택 인자', () => {
  test('인자 없이 = 종전 그대로(모든 파일 복사 → createFrom, 되감기 없음)', async () => {
    const svc = makeSvc();
    await svc.duplicateSessionDeep(source(), 'P 사본');
    expect(copyLines()).toEqual([
      'copy outs/P/a.png -> outs/P 사본/a.png',
      'copy outs/P/b.png -> outs/P 사본/b.png',
      'copy outs/P/S1/c.png -> outs/P 사본/S1/c.png',
      'copy outs/P/S1/.hidden -> outs/P 사본/S1/.hidden',
      'copy inpaints/P/d.png -> inpaints/P 사본/d.png',
    ]);
    expect(calls[calls.length - 1]).toBe('createFrom P 사본');
    expect(backend.deleteDir).not.toHaveBeenCalled();
  });

  test('onProgress = 파일마다 누적 수(하위 폴더·다음 뿌리로 이어 셈), 끝까지 가면 createFrom', async () => {
    const svc = makeSvc();
    const seen: number[] = [];
    await svc.duplicateSessionDeep(source(), 'P 사본', { onProgress: (n: number) => seen.push(n), shouldCancel: () => false });
    expect(seen).toEqual([1, 2, 3, 4, 5]);
    expect(calls[calls.length - 1]).toBe('createFrom P 사본');
  });

  test('진행 알림이 던져도 복사는 이어진다(되감지 않음)', async () => {
    const svc = makeSvc();
    await svc.duplicateSessionDeep(source(), 'P 사본', {
      onProgress: () => {
        throw new Error('그리기 실패');
      },
    });
    expect(copyLines()).toHaveLength(5);
    expect(backend.deleteDir).not.toHaveBeenCalled();
  });

  test('중단(구 배치) — 다음 파일을 시작하지 않고 던지며, 되감기가 이번에 다 만든 대상 뿌리를 지운다(createFrom 없음)', async () => {
    const svc = makeSvc();
    let copied = 0;
    // outs 뿌리(파일 넷)를 다 복사한 뒤, inpaints 의 첫 파일 앞에서 중단
    const p = svc.duplicateSessionDeep(source(), 'P 사본', {
      onProgress: (n: number) => (copied = n),
      shouldCancel: () => copied >= 4,
    });
    await expect(p).rejects.toBeInstanceOf(DeepCopyCancelledError);
    await p.catch((e: unknown) => expect(isDeepCopyCancelled(e)).toBe(true));
    expect(copyLines()).toHaveLength(4);
    expect(calls).not.toContain('copy inpaints/P/d.png -> inpaints/P 사본/d.png');
    expect(calls).toContain('deleteDir outs/P 사본');
    expect(svc.createFrom).not.toHaveBeenCalled();
  });

  test('중단 — 복사 루프가 끝난 뒤 project.json 을 만들기 직전에도 본다', async () => {
    const svc = makeSvc();
    let asks = 0;
    // 파일 다섯 개 앞에서 다섯 번은 false, 루프가 끝난 뒤의 여섯 번째에 true
    const p = svc.duplicateSessionDeep(source(), 'P 사본', { shouldCancel: () => ++asks >= 6 });
    await expect(p).rejects.toBeInstanceOf(DeepCopyCancelledError);
    expect(copyLines()).toHaveLength(5);
    expect(svc.createFrom).not.toHaveBeenCalled();
    expect(calls).toContain('deleteDir outs/P 사본');
    expect(calls).toContain('deleteDir inpaints/P 사본');
  });

  test('createFrom 이 시작된 뒤에는 중단을 보지 않는다', async () => {
    const svc = makeSvc();
    let inCreate = false;
    let askedDuringCreate = false;
    svc.createFrom = jest.fn(async () => {
      inCreate = true;
      await Promise.resolve();
      inCreate = false;
    });
    await svc.duplicateSessionDeep(source(), 'P 사본', {
      shouldCancel: () => {
        if (inCreate) askedDuringCreate = true;
        return false;
      },
    });
    expect(svc.createFrom).toHaveBeenCalled();
    expect(askedDuringCreate).toBe(false);
  });

  test('중단(신 배치) — 되감기가 선등록한 물리 폴더를 통째 지우고 등록을 푼다', async () => {
    setWorkspaceLayoutActive(true);
    registerProjectDir('P', 'P__src');
    // 신 배치의 경로: workspace/<물리 폴더>/<뿌리>
    fs['workspace/P__src/outs'] = fs['outs/P'];
    fs['workspace/P__src/outs/S1'] = fs['outs/P/S1'];
    fs['workspace/P__src/inpaints'] = fs['inpaints/P'];
    const svc = makeSvc();
    svc.ensureWorkspaceProject = jest.fn(async (name: string) => {
      registerProjectDir(name, 'P 사본__new');
      return 'P 사본__new';
    });
    try {
      const p = svc.duplicateSessionDeep(source(), 'P 사본', { shouldCancel: () => copyLines().length >= 2 });
      await expect(p).rejects.toBeInstanceOf(DeepCopyCancelledError);
      expect(copyLines()).toHaveLength(2);
      expect(calls).toContain('deleteDir workspace/P 사본__new');
      expect(physicalDirOf('P 사본')).toBeUndefined();
      expect(svc.createFrom).not.toHaveBeenCalled();
    } finally {
      unregisterProjectDir('P');
      unregisterProjectDir('P 사본');
      setWorkspaceLayoutActive(false);
    }
  });

  test('사람 쪽 호출부(BackupService.duplicateProject)는 선택 인자를 넘기지 않는다', () => {
    const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'BackupService.ts'), 'utf8') as string;
    expect(src).toContain('await sessionService.duplicateSessionDeep(cur, newName);');
  });
});
