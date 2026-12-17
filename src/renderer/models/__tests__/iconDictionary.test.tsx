/** @jest-environment jsdom */
// 아이콘 의미 사전(I1, SPEC_GUIDE §6) 조회.
// Tooltip 이 아이콘 버튼에 툴팁 문구를 이름(aria-label)으로 붙이는지도 함께 확인한다.
import React from 'react';
import { render, screen } from '@testing-library/react';
import { FaPlus } from 'react-icons/fa';
import { iconOf } from '../iconDictionary';
import Tooltip, { withTooltipAriaLabel } from '../../componenets/Tooltip';

describe('아이콘 의미 사전', () => {
  test('사전에 없는 id 는 undefined(퀵 메뉴는 번개로 대신)', () => {
    expect(iconOf('no-such-action')).toBeUndefined();
    expect(iconOf('toString')).toBeUndefined();
    expect(iconOf('add-scene')).toBe(FaPlus);
  });
});

describe('Tooltip 이 아이콘 버튼에 이름을 붙인다', () => {
  test('aria-label 이 없는 버튼에는 툴팁 문구를 aria-label 로', () => {
    render(
      <Tooltip content="씬 검색">
        <button type="button">
          <FaPlus />
        </button>
      </Tooltip>,
    );
    expect(screen.getByRole('button', { name: '씬 검색' })).toBeTruthy();
  });

  test('자식이 정한 aria-label 이 우선', () => {
    render(
      <Tooltip content="툴팁 문구">
        <button type="button" aria-label="직접 붙인 이름">
          <FaPlus />
        </button>
      </Tooltip>,
    );
    expect(screen.getByRole('button', { name: '직접 붙인 이름' })).toBeTruthy();
  });

  test('클릭 요소가 아니거나 컴포넌트 자식이면 손대지 않는다', () => {
    const plain = withTooltipAriaLabel(<span>설명</span>, '툴팁') as React.ReactElement;
    expect(plain.props['aria-label']).toBeUndefined();
    const Custom = (props: { children?: React.ReactNode }) => <>{props.children}</>;
    const comp = withTooltipAriaLabel(<Custom />, '툴팁') as React.ReactElement;
    expect((comp.props as Record<string, unknown>)['aria-label']).toBeUndefined();
    const clickableDiv = withTooltipAriaLabel(
      <div onClick={() => {}} />,
      '클릭 칸',
    ) as React.ReactElement;
    expect(clickableDiv.props['aria-label']).toBe('클릭 칸');
  });
});
