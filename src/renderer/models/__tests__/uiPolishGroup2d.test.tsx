// UI 정돈 그룹 2-d(2026-11-21) 진행 막대 공용 부품(ProgressIndicators) 검사.
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { ProgressBar, clampPercent } from '../../componenets/ProgressIndicators';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});
const render = (el: React.ReactElement) => act(() => root.render(el));

describe('② 진행 막대', () => {
  test('막대: role=progressbar·aria-valuenow, 채움 폭과 범위 자르기', () => {
    render(<ProgressBar value={0.42} heightClass="h-1.5" />);
    const bar = container.querySelector('[role="progressbar"]') as HTMLElement;
    expect(bar.getAttribute('aria-valuenow')).toBe('42');
    expect((bar.firstElementChild as HTMLElement).style.width).toBe('42%');
    render(<ProgressBar percent={250} />);
    expect((container.querySelector('[role="progressbar"]')!.firstElementChild as HTMLElement).style.width).toBe('100%');
    expect(clampPercent(NaN)).toBe(0);
    expect(clampPercent(-3)).toBe(0);
  });
});
