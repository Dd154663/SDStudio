// 「이미지 편집」 호출부(상세 보기·프리셋 편집·이미지 우클릭 메뉴)와 상세 보기 해상도 칸(2026-11-22) 소스 검사.
import fs from 'fs';
import path from 'path';

const read = (f: string) =>
  fs.readFileSync(path.join(__dirname, '../../componenets', f), 'utf8').replace(/\r\n/g, '\n');

describe('「이미지 편집」 호출부 — 실패는 알림, 감시는 성공했을 때만(2026-11-22)', () => {
  test.each([
    ['ResultViewer.tsx', 'await backend.openImageEditor(editPath);', 'backend.watchImage(editPath);'],
    ['PreSetEdtior.tsx', 'await backend.openImageEditor(path);', 'backend.watchImage(path);'],
    ['AppContextMenu.tsx', 'await backend.openImageEditor(path);', 'backend.watchImage(path)'],
  ])('%s', (file, open, watch) => {
    const src = read(file);
    const at = src.indexOf(open);
    expect(at).toBeGreaterThan(0);
    const block = src.slice(src.lastIndexOf('try {', at), src.indexOf(watch, at) + watch.length);
    expect(block).toMatch(/\} catch \(e: any\) \{\n\s*appState\.pushMessage\(e\?\.message \|\| '이미지 편집기를 열지 못했습니다\.', 'error'\);\n\s*return;\n\s*\}/);
    expect(block.indexOf('return;')).toBeLessThan(block.indexOf(watch));
  });
});

describe('ResultDetailView — 해상도 칸', () => {
  const src = read('ResultViewer.tsx');
  const start = src.indexOf('const ResultDetailView = observer(');
  const view = src.slice(start);

  // 2026-11-22 상세 보기 개편: 해상도는 정보 칸의 요약 칩(메타 없으면 파일 묶음)으로 옮김 — 표기·숨김은 imageDetailInfo.test.ts.
  // 여기서는 「실제 파일 픽셀 측정값을, 보고 있는 정보와 같은 경로일 때만」 넘기는지만 고정한다.
  test('해상도 = 실제 파일 픽셀 측정값(경로가 같을 때만 넘김, 모르면 칸 없음)', () => {
    expect(view).toMatch(/pixel: imageSize && imageSize\.path === meta\.path \? imageSize : undefined,/);
  });

  test('불러오기마다 비우고, 측정값은 최신 요청일 때만(getImageDimensions 재사용)', () => {
    const load = view.slice(view.indexOf('const fetchImage = async'), view.indexOf('[currentImagePath, imageRetryRevision]'));
    expect(load).toMatch(/setUpscaleInfo\(undefined\);\n\s*setImageSize\(undefined\);/);
    expect(load).toMatch(/\.then\(\(\{ width, height \}\) => \{\n\s*if \(isStale\(\)\) return;[\s\S]*?setImageSize\(\{ path: upscalePath, width, height \}\);/);
  });
});
