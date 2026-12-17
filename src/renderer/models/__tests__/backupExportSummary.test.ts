// 전체·폴더 백업 만들기 완료 문구(2026-11-22 P3·3-1·3-7) — 순수 함수.
import { buildBackupDoneText } from '../backupExportSummary';

describe('buildBackupDoneText', () => {
  test('빠진 프로젝트·이미지 폴더 못 읽은 프로젝트를 알린다', () => {
    const t = buildBackupDoneText({
      kind: 'full',
      mode: 'full',
      includedCount: 2,
      skipped: ['깨짐1', '깨짐2', '깨짐1'],
      imagesUnread: ['P', '깨짐2'],
    });
    expect(t).toContain('깨짐1');
    expect(t).toContain('깨짐2');
    expect(t).toContain('P');
  });

  test('폴더 백업도 빠진 프로젝트를 알린다', () => {
    const t = buildBackupDoneText({
      kind: 'folder',
      folder: 'F',
      includedCount: 1,
      skipped: ['X'],
      imagesUnread: [],
    });
    expect(t).toContain('X');
  });
});
