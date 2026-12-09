// AI 에이전트 묶음 5 파트 2 — 앱 쪽 파일 agentImageTrashApp 이 화면과 같은 관문(deleteUndo·TrashService·imageStateUndo)만 부르는지.
//   · 휴지통으로 = beginImageDelete(에이전트 출처)의 delete 에 화면과 같은 경로(getOutputDir + '/' + 이름), 알림 끔, 돌려줌은 이름만
//   · 되살리기 = restoreTrashImagesRecorded 그대로, 목록 = getTrashImages 그대로, 표시 = markImagesRecorded 그대로
//   · 북마크 저장 막힘 = metaLoadFailed 읽기만(모양이 다르면 null)

const mockRec = {
  delete: jest.fn(async (_sc: unknown, paths: string[], _o: unknown) => ({ moved: paths.slice(0, 1), failed: paths.slice(1) })),
  commit: jest.fn(() => true),
};
const mockSession = { metaLoadFailed: new Set<string>() as unknown };

jest.mock('..', () => ({
  imageService: { getOutputDir: (_s: unknown, sc: { name: string }) => `C:/data/outs/p/${sc.name}` },
  sessionService: mockSession,
  trashService: { getTrashImages: jest.fn(async () => [{ filename: 'x.png', deletedAt: 5 }]) },
}));
jest.mock('../deleteUndo', () => ({
  beginImageDelete: jest.fn(() => mockRec),
  restoreTrashImagesRecorded: jest.fn(async () => ({ restored: ['a.png'], failed: [], missing: undefined })),
}));
jest.mock('../imageStateUndo', () => ({
  markImagesRecorded: jest.fn(() => ({ favorites: 1, bookmarks: 0, saved: Promise.resolve() })),
}));

import {
  beginImageBinForAgent,
  bringBackImagesForAgent,
  imageBookmarkBlockedForAgent,
  markImagesForAgent,
  readImageBinForAgent,
} from '../agentImageTrashApp';

const index = jest.requireMock('..');
const del = jest.requireMock('../deleteUndo');
const mark = jest.requireMock('../imageStateUndo');

const session = { name: 'p' } as any;
const scene = { name: 'A' } as any;
const service = {} as any;

test('휴지통으로: 기록기를 에이전트 출처로 열고, 화면과 같은 경로·알림 끔, 이름으로 돌려줌', async () => {
  const origin = { kind: 'agent' } as any;
  const rec = beginImageBinForAgent(session, { service, origin });
  expect(del.beginImageDelete).toHaveBeenCalledWith(session, { service, origin });
  const out = await rec.put(scene, ['a.png', 'b.png']);
  expect(mockRec.delete).toHaveBeenCalledWith(scene, ['C:/data/outs/p/A/a.png', 'C:/data/outs/p/A/b.png'], { notify: false });
  expect(out).toEqual({ moved: ['a.png'], failed: ['b.png'] });
  expect(rec.commit()).toBe(true);
  expect(mockRec.commit).toHaveBeenCalledTimes(1);
});

test('되살리기·목록·표시는 같은 함수를 그대로', async () => {
  expect(await bringBackImagesForAgent(session, scene, ['a.png'], { service })).toEqual({ restored: ['a.png'], failed: [], missing: [] });
  expect(del.restoreTrashImagesRecorded).toHaveBeenCalledWith(session, scene, ['a.png'], { service });
  expect(await readImageBinForAgent(session, scene)).toEqual([{ filename: 'x.png', deletedAt: 5 }]);
  expect(index.trashService.getTrashImages).toHaveBeenCalledWith(session, scene);
  const plans = [{ scene, favoriteOn: ['a.png'] }];
  expect(markImagesForAgent(session, plans, '이름표', { service }).favorites).toBe(1);
  expect(mark.markImagesRecorded).toHaveBeenCalledWith(session, plans, '이름표', { service });
});

test('북마크 저장 막힘: bookmarks.json 이 읽기 실패 목록에 있으면 true, 모양이 다르면 null', () => {
  expect(imageBookmarkBlockedForAgent()).toBe(false);
  (mockSession.metaLoadFailed as Set<string>).add('bookmarks.json');
  expect(imageBookmarkBlockedForAgent()).toBe(true);
  mockSession.metaLoadFailed = undefined;
  expect(imageBookmarkBlockedForAgent()).toBeNull();
});
