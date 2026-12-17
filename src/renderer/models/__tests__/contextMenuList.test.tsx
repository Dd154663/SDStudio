// 우클릭 메뉴 정비(2026-11-18) — 프로젝트 서랍 우클릭 창 세로 목록(ContextMenuList)과 contexify 메뉴 줄 앞 아이콘.
// 구분선 정리(순수 함수), 목록 렌더(role·누르면 동작 뒤 닫힘).
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import {
  compactMenuSeparators,
  ContextMenuList,
  MENU_SEPARATOR as S,
  MenuItemLabel,
} from '../../componenets/ContextMenuList';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

describe('구분선 정리', () => {
  test('맨 위·맨 아래·연달아 나오는 구분선 제거', () => {
    expect(compactMenuSeparators([S, 'a', S, S, 'b', S])).toEqual(['a', S, 'b']);
    expect(compactMenuSeparators([S, S])).toEqual([]);
    expect(compactMenuSeparators(['a', 'b'])).toEqual(['a', 'b']);
  });
});

describe('ContextMenuList 렌더', () => {
  let host: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  test('세로 목록: role, 누르면 동작 뒤 닫힘', () => {
    const calls: string[] = [];
    const onClose = jest.fn();
    act(() => {
      root.render(
        <ContextMenuList
          id="floating-project-toolbar"
          ariaLabel="메뉴"
          x={10}
          y={10}
          onClose={onClose}
          entries={[
            S,
            { label: '가', icon: <i />, onSelect: () => calls.push('가') },
            S,
            S,
            { label: '나', tooltip: '나 (긴 설명)', onSelect: () => calls.push('나') },
            S,
            { label: '삭제', danger: true, onSelect: () => calls.push('삭제') },
            S,
          ]}
        />,
      );
    });
    const menu = host.querySelector('#floating-project-toolbar')!;
    expect(menu.getAttribute('role')).toBe('menu');
    const items = Array.from(menu.querySelectorAll('[role="menuitem"]'));
    const del = items.find((b) => b.textContent === '삭제') as HTMLButtonElement;
    act(() => del.click());
    expect(calls).toEqual(['삭제']);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test('MenuItemLabel — 아이콘 칸 + 글자', () => {
    act(() => {
      root.render(<MenuItemLabel icon={<b />}>글자</MenuItemLabel>);
    });
    const slot = host.querySelector('[data-menu-icon]')!;
    expect(slot.getAttribute('aria-hidden')).toBe('true');
    expect(slot.querySelector('b')).not.toBeNull();
    expect(host.textContent).toBe('글자');
  });
});
