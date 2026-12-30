import fs from 'fs';
import path from 'path';

// 상세 보기 확대(react-zoom-pan-pinch) 배선 — 소스 확인. 동작 자체는 에뮬레이터에서 확인.
// 모바일 웹뷰는 탭이 끝나면 호환용 mousedown(button 0)을 바로 보낸다. 더블탭 확대 애니메이션의
// 첫 프레임에서 확대 상태가 되므로, 마우스 버튼 이동이 켜져 있으면 두 번째 탭의 mousedown 을
// 라이브러리가 이동 시작으로 받아 확대 애니메이션을 취소한다(1.05배쯤에서 멈춤).
// 모바일 이동은 터치 경로(onTouchPanningStart)라 마우스 버튼 허용과 무관하다.
describe('상세 보기 확대: 모바일은 마우스 버튼 이동을 받지 않는다', () => {
  const src = fs.readFileSync(
    path.join(__dirname, '..', '..', 'componenets', 'ResultViewer.tsx'),
    'utf8',
  );

  test('왼쪽·가운데 버튼 이동은 PC 에서 확대 중일 때만', () => {
    expect(src).toContain('allowLeftClickPan: isImageZoomed && !isMobile,');
    expect(src).toContain('allowMiddleClickPan: isImageZoomed && !isMobile,');
  });

  test('오른쪽 버튼 이동은 계속 꺼져 있다', () => {
    expect(src).toContain('allowRightClickPan: false,');
  });
});
