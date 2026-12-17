// 「캡처」 옵션 창(2026-11-25), componenets/CaptureDialog.tsx.
// 선택지 기본값 규칙·0개 선택지 비활성·20줄 초과 시 실행 버튼 비활성.
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';

jest.mock('@capacitor/app', () => ({
  App: { addListener: jest.fn(), minimizeApp: jest.fn() },
}));
jest.mock('../index', () => ({ isMobile: false }));
jest.mock('../platform', () => ({ platform: { isMobile: false } }));
const mockAppState: any = {
  incrementModalOverlay: jest.fn(),
  decrementModalOverlay: jest.fn(),
  confirmAsync: jest.fn(async () => true),
};
jest.mock('../AppService', () => ({ appState: mockAppState }));

import CaptureDialog from '../../componenets/CaptureDialog';
import {
  buildGridCaptureContent,
  CaptureOptions,
  CAPTURE_OPTIONS_STORAGE_KEY,
  CAPTURE_TEXT,
  defaultCaptureSceneScope,
  planCapture,
} from '../captureSheet';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

describe('캡처 창', () => {
  let host: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    window.localStorage.clear();
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  // 범위별 장수(그리드 칸 목록으로 계획)
  const gridPlan = (counts: Record<string, number>) => (scope: string, opts: CaptureOptions) =>
    planCapture(
      buildGridCaptureContent(Array.from({ length: counts[scope] ?? 0 }, (_, i) => `/o/${i}`), '씬', opts.showNames),
      opts,
      0.75,
      40_000_000,
    );

  const render = (props: Partial<React.ComponentProps<typeof CaptureDialog>> = {}) => {
    const counts = { list: 8, selected: 0, visible: 3 };
    const all = {
      title: CAPTURE_TEXT.sceneTitle,
      variant: 'scenes' as const,
      scopes: (['list', 'selected', 'visible'] as const).map((k) => ({
        key: k,
        label: CAPTURE_TEXT.sceneScope[k],
        count: counts[k],
      })),
      initialScope: defaultCaptureSceneScope(counts),
      plan: gridPlan(counts),
      onRun: jest.fn(),
      onClose: jest.fn(),
      ...props,
    };
    act(() => root.render(<CaptureDialog {...all} />));
    return all;
  };
  const opt = (key: string) => host.querySelector<HTMLButtonElement>(`[data-capture-option="${key}"]`)!;
  const click = (el: Element) => act(() => (el as HTMLElement).click());
  const run = () => host.querySelector<HTMLButtonElement>('[data-capture-run]')!;

  test('씬 목록: 0개는 비활성, 기본 = 선택이 없으면 지금 목록', () => {
    render();
    expect(opt('scope:selected').disabled).toBe(true);
    expect(opt('scope:list').getAttribute('aria-pressed')).toBe('true');
    expect(run().disabled).toBe(false);
  });

  test('20줄 초과면 실행 버튼 비활성, 한 줄의 장수를 늘리면 다시 실행 가능', () => {
    const counts = { list: 84, selected: 0, visible: 0 };
    render({
      scopes: [{ key: 'list', label: CAPTURE_TEXT.sceneScope.list, count: 84 }],
      initialScope: 'list',
      plan: gridPlan(counts),
    });
    expect(run().disabled).toBe(true);
    click(host.querySelector('[data-capture-columns-inc]')!);
    // 84 ÷ 5 = 17줄 → 실행 가능
    expect(run().disabled).toBe(false);
    // 기억(localStorage)
    expect(JSON.parse(window.localStorage.getItem(CAPTURE_OPTIONS_STORAGE_KEY)!).columns).toBe(5);
  });

  test('「아주 크게」는 고화질에서만, 실행하면 범위·옵션·계획을 넘긴다', () => {
    const props = render();
    expect(opt('cellSize:768')).toBeNull();
    click(opt('quality:high'));
    click(opt('cellSize:768'));
    click(opt('format:png'));
    click(run());
    expect(props.onRun).toHaveBeenCalledTimes(1);
    const [scope, options, plan] = (props.onRun as jest.Mock).mock.calls[0];
    expect(scope).toBe('list');
    expect(options).toMatchObject({ quality: 'high', cellSize: 768, format: 'png' });
    expect(plan.layout.cellWidth).toBe(768);
    // 빠르게로 되돌리면 768 대신 512 로 계산
    click(opt('quality:fast'));
    expect(opt('cellSize:512').getAttribute('aria-pressed')).toBe('true');
  });

  test('취소로 닫힘', () => {
    const props = render();
    const cancel = Array.from(host.querySelectorAll('button')).find((b) => b.textContent === CAPTURE_TEXT.cancel)!;
    click(cancel);
    expect(props.onClose).toHaveBeenCalled();
  });
});
