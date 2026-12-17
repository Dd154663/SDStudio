// 이미지 상세 보기 「이미지 정보」 접기/펼치기(2026-11-23 사용자 결정) — 앱 전체 하나로 기억, 기본 접힘.
import fs from 'fs';
import path from 'path';
import {
  detailPromptChips,
  IMAGE_DETAIL_INFO_OPEN_STORAGE_KEY,
  normalizeImageDetailInfoOpen,
  readImageDetailInfoOpen,
  writeImageDetailInfoOpen,
} from '../imageDetailInfoOpen';

test('저장값 해석: true 만 펼침, 그 밖·없음은 접힘', () => {
  expect(normalizeImageDetailInfoOpen('true')).toBe(true);
  expect(normalizeImageDetailInfoOpen('false')).toBe(false);
  expect(normalizeImageDetailInfoOpen(null)).toBe(false);
  expect(normalizeImageDetailInfoOpen(undefined)).toBe(false);
  expect(normalizeImageDetailInfoOpen('1')).toBe(false);
});

test('저장: 앱 전체 하나의 localStorage 키, 기본 접힘, 읽기·쓰기 실패해도 던지지 않음', () => {
  const mem = new Map<string, string>();
  const storage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
  };
  expect(readImageDetailInfoOpen(storage)).toBe(false);
  writeImageDetailInfoOpen(storage, true);
  expect(mem.get(IMAGE_DETAIL_INFO_OPEN_STORAGE_KEY)).toBe('true');
  expect(readImageDetailInfoOpen(storage)).toBe(true);
  writeImageDetailInfoOpen(storage, false);
  expect(readImageDetailInfoOpen(storage)).toBe(false);
  const broken = {
    getItem: () => {
      throw new Error('blocked');
    },
    setItem: () => {
      throw new Error('blocked');
    },
  };
  expect(readImageDetailInfoOpen(broken)).toBe(false);
  expect(() => writeImageDetailInfoOpen(broken, true)).not.toThrow();
  expect(readImageDetailInfoOpen(undefined)).toBe(false);
});

describe('넓은 폭 열 배치(2026-11-23 — 접힘은 상세 열만 숨김)', () => {
  test('프롬프트 열 요약 칩: 메타가 없으면 파일 묶음의 해상도를 칩으로', () => {
    const chips = [{ key: 'model', label: '모델', value: 'V4.5' }];
    const pixel = { key: 'pixel', label: '해상도', value: '832 × 1216' };
    const name = { key: 'filename', label: '파일 이름', value: 'a.png' };
    expect(detailPromptChips({ chips, file: [name, pixel] })).toBe(chips);
    expect(detailPromptChips({ chips: [], file: [name, pixel] })).toEqual([pixel]);
    expect(detailPromptChips({ chips: [], file: [name] })).toEqual([]);
  });
});

describe('소스 계약 — 기억값 저장 자리', () => {
  const read = (rel: string) =>
    fs.readFileSync(path.join(__dirname, rel), 'utf8').replace(/\r\n/g, '\n');

  test('앱 설정 저장은 AppService(localStorage) — 프로젝트 데이터·config 아님', () => {
    const app = read('../AppService.ts');
    expect(app).toMatch(/accessor imageDetailInfoOpen: boolean = readImageDetailInfoOpen\(/);
    expect(app).toMatch(/setImageDetailInfoOpen\(open: boolean\)[\s\S]{0,200}writeImageDetailInfoOpen\(/);
    expect(read('../configSync.ts')).not.toContain('imageDetailInfoOpen');
  });
});
