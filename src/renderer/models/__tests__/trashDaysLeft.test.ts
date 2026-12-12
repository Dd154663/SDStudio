// 씬·이미지·프로젝트 휴지통 줄의 남은 기한(2026-12-12 휴지통 표시 통일) — 계산·글자·만료 기준 시각.
import { projectTrashDaysLeftText, trashDaysLeftFor, trashDaysLeftText } from '../trashList';
import { IMAGE_RETENTION_DAYS, PROJECT_RETENTION_DAYS, SCENE_RETENTION_DAYS } from '../trash/trashTypes';

const DAY = 24 * 60 * 60 * 1000;
const NOW = 1_800_000_000_000;

describe('trashDaysLeftFor', () => {
  it('방금 넣은 것은 보존 일수 그대로, 하루가 지나면 하루 줄고, 만료되면 0', () => {
    expect(trashDaysLeftFor(NOW, NOW, SCENE_RETENTION_DAYS)).toBe(14);
    expect(trashDaysLeftFor(NOW - DAY, NOW, SCENE_RETENTION_DAYS)).toBe(13);
    expect(trashDaysLeftFor(NOW - DAY - 1, NOW, IMAGE_RETENTION_DAYS)).toBe(2);
    expect(trashDaysLeftFor(NOW - 3 * DAY, NOW, IMAGE_RETENTION_DAYS)).toBe(0);
    expect(trashDaysLeftFor(NOW - 40 * DAY, NOW, PROJECT_RETENTION_DAYS)).toBe(0);
  });

  it('남은 시간이 하루가 안 돼도 올림해서 1', () => {
    expect(trashDaysLeftFor(NOW - 3 * DAY + 1000, NOW, IMAGE_RETENTION_DAYS)).toBe(1);
  });

  it('옛 형식 표시 항목(시각이 뒤로 밀림)은 보존 일수를 넘겨 적지 않는다', () => {
    expect(trashDaysLeftFor(NOW + 20 * DAY, NOW, IMAGE_RETENTION_DAYS)).toBe(3);
  });

  it('시각을 모르면 undefined(줄에 적지 않음)', () => {
    expect(trashDaysLeftFor(0, NOW, SCENE_RETENTION_DAYS)).toBeUndefined();
    expect(trashDaysLeftFor(NaN, NOW, SCENE_RETENTION_DAYS)).toBeUndefined();
    expect(trashDaysLeftFor(-5, NOW, SCENE_RETENTION_DAYS)).toBeUndefined();
  });
});

describe('남은 기한 글자', () => {
  it('자동 정리되는 휴지통 = 「N일 남음」 / 「곧 영구 삭제」, 모르면 빈 글자', () => {
    expect(trashDaysLeftText(5)).toBe('5일 남음');
    expect(trashDaysLeftText(0)).toBe('곧 영구 삭제');
    expect(trashDaysLeftText(undefined)).toBe('');
  });

  it('프로젝트 휴지통 = 지우지 않고 묻는다는 뜻의 글자', () => {
    expect(projectTrashDaysLeftText(12)).toBe('12일 뒤 삭제 확인');
    expect(projectTrashDaysLeftText(0)).toBe('다음 실행 때 삭제 확인');
    expect(projectTrashDaysLeftText(undefined)).toBe('');
  });
});
