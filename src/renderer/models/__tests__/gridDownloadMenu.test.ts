// 이미지 그리드 「다운로드」 선택 창 항목 빌더(2026-11-19 다운로드 창 개편)
import { buildGridDownloadMenu, gridDownloadTargets } from '../gridDownloadMenu';

const base = {
  sceneName: '씬 A',
  selectedCount: 0,
  allCount: 0,
  favoriteCount: 0,
  canExport: true,
  isMobile: false,
  savePath: undefined as string | undefined,
};

test('번호로 선택해 다운로드는 대상 경로가 없다(창이 고름)', () => {
  expect(gridDownloadTargets('pick', { selected: ['s'], all: ['a', 'b'], favorites: [] })).toBeUndefined();
});

test('다운로드할 이미지가 하나도 없으면 hasImages=false(창 대신 안내)', () => {
  const menu = buildGridDownloadMenu({ ...base });
  expect(menu.hasImages).toBe(false);
  expect(buildGridDownloadMenu({ ...base, allCount: 1 }).hasImages).toBe(true);
});

test('고른 항목 → 대상 경로', () => {
  const paths = { selected: ['s'], all: ['a', 'b'], favorites: ['f'] };
  expect(gridDownloadTargets('selected', paths)).toEqual(['s']);
  expect(gridDownloadTargets('all', paths)).toEqual(['a', 'b']);
  expect(gridDownloadTargets('favorites', paths)).toEqual(['f']);
  expect(gridDownloadTargets('export', paths)).toBeUndefined();
  expect(gridDownloadTargets('change-folder', paths)).toBeUndefined();
  expect(gridDownloadTargets(undefined, paths)).toBeUndefined();
});
