// 토스트 선택 단추(action — 에이전트 A3 파트 4 「되돌리기」). action 이 없는 토스트는 종전과 같은 모양·수명,
// action 이 있으면 단추 하나(색 없는 보조)·조금 긴 수명, 누르면 run 뒤 닫힘. AppService 는 끌어오지 않고 mock.
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { Simulate } from 'react-dom/test-utils';

const mockAppState: any = { messages: [], removeMessage: jest.fn() };
jest.mock('../AppService', () => ({ appState: mockAppState }));

import AlertWindow from '../../componenets/AlertWindow';

describe('토스트 단추(action)', () => {
  let root: Root;
  let container: HTMLDivElement;

  beforeEach(() => {
    (global as any).IS_REACT_ACT_ENVIRONMENT = true;
    jest.useFakeTimers();
    mockAppState.removeMessage = jest.fn();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    jest.useRealTimers();
  });

  test('action 이 없으면 종전 모양: 닫기 단추 하나, 표시 시간 5초(--toast-duration 5000ms)', async () => {
    mockAppState.messages = [{ id: 1, text: '저장했습니다', kind: 'success' }];
    await act(async () => root.render(<AlertWindow />));
    const toast = container.querySelector('[data-toast-kind]') as HTMLElement;
    expect(toast.className).toBe(
      'toast-rise titlebar-no-drag mb-2 rounded-md r-popover shadow-xl bg-[var(--c-zone)] w-full pointer-events-auto overflow-hidden',
    );
    expect(toast.getAttribute('style')).toBe('--toast-duration: 5000ms;');
    expect(toast.getAttribute('role')).toBe('status');
    expect(toast.querySelectorAll('button')).toHaveLength(1);
    expect(toast.querySelector('button')!.getAttribute('aria-label')).toBe('닫기');
    expect(toast.querySelector('[data-toast-action]')).toBeNull();
    expect(toast.textContent).toBe('저장했습니다');
    act(() => {
      jest.advanceTimersByTime(4999);
    });
    expect(mockAppState.removeMessage).not.toHaveBeenCalled();
    act(() => {
      jest.advanceTimersByTime(1);
    });
    expect(mockAppState.removeMessage).toHaveBeenCalledWith(1);
  });

  test('action 이 있으면 단추가 보이고(색 없는 보조), 누르면 실행 후 닫힘, 표시 시간은 10초', async () => {
    const run = jest.fn();
    mockAppState.messages = [{ id: 7, text: '에이전트가 고쳤습니다 — 씬 프롬프트 편집: A', kind: 'info', action: { label: '되돌리기', run } }];
    await act(async () => root.render(<AlertWindow />));
    const toast = container.querySelector('[data-toast-kind]') as HTMLElement;
    expect(toast.getAttribute('style')).toBe('--toast-duration: 10000ms;');
    const btn = toast.querySelector('[data-toast-action]') as HTMLButtonElement;
    expect(btn.textContent).toBe('되돌리기');
    expect(btn.className).not.toMatch(/back-(sky|green|red|orange|yellow|purple)|btn-solid/);
    expect(toast.querySelectorAll('button')).toHaveLength(2);
    act(() => {
      jest.advanceTimersByTime(5000);
    });
    expect(mockAppState.removeMessage).not.toHaveBeenCalled();
    await act(async () => Simulate.click(btn));
    expect(run).toHaveBeenCalledTimes(1);
    expect(mockAppState.removeMessage).toHaveBeenCalledWith(7);
  });

  test('run 이 던져도 토스트는 닫힌다', async () => {
    const run = jest.fn(() => {
      throw new Error('x');
    });
    mockAppState.messages = [{ id: 9, text: 't', kind: 'info', action: { label: '되돌리기', run } }];
    await act(async () => root.render(<AlertWindow />));
    const btn = container.querySelector('[data-toast-action]') as HTMLButtonElement;
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
      Simulate.click(btn);
    } catch {
      /* React 가 다시 던질 수 있음 */
    }
    spy.mockRestore();
    expect(mockAppState.removeMessage).toHaveBeenCalledWith(9);
  });
});
