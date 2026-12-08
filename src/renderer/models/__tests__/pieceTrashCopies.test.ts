// 프로젝트 조각 휴지통(2026-12-08)은 이 프로젝트 자신의 것 — 사본에는 싣지 않는다.
//  · exportSessionShallow(JSON 파일 내보내기·얕은 복제 cloneSessionShallow·씬 템플릿 만들기/내보내기·순차 생성 파생 프로젝트가 쓰는 함수)
//  · duplicateSessionDeep(이미지 포함 복제)의 project.json
//  · 원본 Session 의 휴지통은 그대로

const backend = {
  listFiles: jest.fn(async () => {
    throw new Error('없음');
  }),
  listFilesWithStats: jest.fn(async () => []),
  copyFile: jest.fn(async () => {}),
  deleteDir: jest.fn(async () => {}),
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
import { Session } from '../types';
import { movePieceToTrash } from '../pieceTrash';
import { setWorkspaceLayoutActive } from '../storageLayout';

function sessionWithTrash(): Session {
  const s = Session.fromJSON({
    name: 'P',
    version: 1,
    presets: {},
    inpaints: {},
    scenes: {},
    library: { g: { version: 1, name: 'g', pieces: [{ name: 'a', prompt: 'A' }, { name: 'b', prompt: 'B' }] } },
    presetShareds: {},
  });
  movePieceToTrash(s, 'g', 'a');
  return s;
}

beforeEach(() => {
  jest.clearAllMocks();
  setWorkspaceLayoutActive(false);
});

test('자신의 저장(toJSON)에는 휴지통이 실린다', () => {
  const s = sessionWithTrash();
  expect(s.toJSON().pieceTrash).toHaveLength(1);
});

test('exportSessionShallow — 기본·변형 포함 모두 휴지통 없음, 원본은 그대로', async () => {
  const svc = new SessionService() as any;
  const s = sessionWithTrash();
  const plain = await svc.exportSessionShallow(s);
  expect('pieceTrash' in plain).toBe(false);
  const clone = await svc.exportSessionShallow(s, { includeVariants: true, keepSharedVibes: true });
  expect('pieceTrash' in clone).toBe(false);
  expect(clone.library.g.pieces.map((p: any) => p.name)).toEqual(['b']);
  expect(s.pieceTrash).toHaveLength(1);
});

test('duplicateSessionDeep — 새 project.json 에 휴지통 없음', async () => {
  const svc = new SessionService() as any;
  const made: any[] = [];
  svc.createFrom = jest.fn(async (_name: string, json: any) => {
    made.push(json);
  });
  const s = sessionWithTrash();
  await svc.duplicateSessionDeep(s, 'P 사본');
  expect(made).toHaveLength(1);
  expect(made[0].name).toBe('P 사본');
  expect('pieceTrash' in made[0]).toBe(false);
  expect(s.pieceTrash).toHaveLength(1);
});
