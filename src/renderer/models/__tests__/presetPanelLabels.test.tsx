/** @jest-environment jsdom */
// 사전 세팅 패널 라벨(2026-11-10 아이콘 직관화 묶음 2, SPEC_GUIDE §6 「사전 세팅 패널 라벨」).
// ① 라벨 자르기 ② 칸 나눔 줄 판정·측정 ③ 렌더(측정용 글자) ④ 프리셋 해제 버튼.
import React from 'react';
import { act, render, screen } from '@testing-library/react';
import { presetIconRowLabelOf } from '../presetPanelLabels';
import {
  SHARE_BUTTONS_HYSTERESIS_PX,
  pickProjectBarStage,
  shareButtonsNeeds,
} from '../projectBarStage';

jest.mock('../AppService', () => ({
  appState: { removeAppliedCharacterPreset: jest.fn() },
}));

// eslint-disable-next-line import/first
import { InlineLabel } from '../../componenets/PresetPanelLabel';
// eslint-disable-next-line import/first
import { measureShareButtons } from '../../componenets/useProjectBarStage';
// eslint-disable-next-line import/first
import { PresetReleaseButton } from '../../componenets/PresetReleaseButton';
// eslint-disable-next-line import/first
import { appState } from '../AppService';

describe('라벨 단일 출처(presetPanelLabels)', () => {
  test('표에 없는 키는 그룹 제목 첫 토막을 상한까지 자른다', () => {
    expect(presetIconRowLabelOf('sampling-group', '샘플링/모델 설정')).toBe('샘플링');
    expect(presetIconRowLabelOf('new-group', '추가 프롬프트')).toBe('추가');
    expect(presetIconRowLabelOf(undefined, '샘플링모델설정/기타')).toBe('샘플링모');
    expect(presetIconRowLabelOf(undefined)).toBe('');
  });
});

describe('칸 나눔 줄 판정·측정', () => {
  test('가장 빠듯한 칸 하나로 판정, 아이콘만 단계는 넘침 없음', () => {
    const needs = shareButtonsNeeds([
      { room: 80, need: 30 },
      { room: 50, need: 44 },
      { room: 60, need: 20 },
    ]);
    expect(needs).toEqual({ available: 50, labelNeed: 44, iconNeed: 0 });
    expect(pickProjectBarStage(needs, 'label', SHARE_BUTTONS_HYSTERESIS_PX)).toBe('label');
    // 아이콘만에서 올라가려면 여유 4px 필요: 50-4=46 ≥ 44 → 글자
    expect(pickProjectBarStage(needs, 'icon', SHARE_BUTTONS_HYSTERESIS_PX)).toBe('label');
    const tight = shareButtonsNeeds([{ room: 46, need: 44 }]);
    expect(pickProjectBarStage(tight, 'icon', SHARE_BUTTONS_HYSTERESIS_PX)).toBe('icon');
    expect(pickProjectBarStage(tight, 'label', SHARE_BUTTONS_HYSTERESIS_PX)).toBe('label');
    expect(pickProjectBarStage(shareButtonsNeeds([{ room: 40, need: 44 }]), 'label', 4)).toBe('icon');
    // 칸 없음(숨김) = 판정 보류
    expect(pickProjectBarStage(shareButtonsNeeds([]), 'label', 4)).toBe('label');
  });

  const rect = (el: Element, width: number, height = 0) => {
    (el as HTMLElement).getBoundingClientRect = () => ({ width, height } as DOMRect);
  };
  const shareBtn = (w: number, h: number, labelW: number, labelH: number, topW: number, topH: number) => {
    const b = document.createElement('button');
    b.setAttribute('data-pb-share', '');
    b.style.padding = '4px 6px';
    rect(b, w, h);
    const top = document.createElement('span');
    top.setAttribute('data-pb-top', '');
    rect(top, topW, topH);
    const label = document.createElement('span');
    label.setAttribute('data-pb-label', '');
    rect(label, labelW, labelH);
    b.append(top, label);
    return b;
  };

  test('measureShareButtons width: 칸 안쪽 폭 vs 글자·윗줄 중 큰 폭', () => {
    const row = document.createElement('div');
    row.append(shareBtn(80, 32, 33, 11, 40, 16), shareBtn(60, 32, 44, 11, 14, 16));
    // 둘째 칸: 60 - 12 = 48 안쪽, 필요 44 → 여유 4 (첫 칸 68 vs 40 → 여유 28)
    expect(measureShareButtons(row, 'width')).toEqual({ available: 48, labelNeed: 44, iconNeed: 0 });
  });

  test('measureShareButtons height: 칸 안쪽 높이 vs 윗줄 + 간격 + 글자 높이', () => {
    const col = document.createElement('div');
    col.append(shareBtn(64, 30, 50, 11, 16, 16));
    // 30 - 8 = 22 안쪽, 필요 16 + 2 + 11 = 29 → 아이콘만
    const needs = measureShareButtons(col, 'height');
    expect(needs).toEqual({ available: 22, labelNeed: 29, iconNeed: 0 });
    expect(pickProjectBarStage(needs, 'label', 4)).toBe('icon');
  });
});

describe('렌더: 글자 단계 / 아이콘만 단계', () => {
  test('InlineLabel: show 는 보이는 글자, measure 는 보이지 않는 측정용', () => {
    const { rerender } = render(<InlineLabel text="일괄 삭제" mode="show" />);
    let span = screen.getByText('일괄 삭제');
    expect(span.getAttribute('data-pb-label')).toBe('');
    rerender(<InlineLabel text="일괄 삭제" mode="measure" />);
    span = screen.getByText('일괄 삭제');
    expect(span.getAttribute('aria-hidden')).toBe('true');
  });
});

describe('프리셋 해제 버튼', () => {
  const setup = (rowWidth: number) => {
    // 머리줄: 왼쪽(최소 80px 로 셈) + 오른쪽 버튼 무리. 폭은 getBoundingClientRect 원형에서 흉내낸다.
    const proto = HTMLElement.prototype as any;
    const orig = proto.getBoundingClientRect;
    proto.getBoundingClientRect = function getRect(this: HTMLElement) {
      if (this.hasAttribute('data-pb-label')) return { width: 26, height: 14 };
      if (this.getAttribute('data-test') === 'left') return { width: 200, height: 20 };
      if (this.getAttribute('data-test') === 'right') return { width: 90, height: 28 };
      return { width: 0, height: 0 };
    };
    // 행 폭 — 바깥 div 의 ref 는 안쪽 버튼의 첫 측정(layout effect)보다 늦게 붙으므로 원형 getter 로 준다.
    const origCW = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
      configurable: true,
      get(this: HTMLElement) {
        return this.hasAttribute('data-release-row') ? rowWidth : 0;
      },
    });
    const utils = render(
      <div
        data-release-row=""
        style={{ display: 'flex' }}
      >
        <div data-test="left" data-pb-flex="" style={{ minWidth: '80px' }}>
          프리셋: 긴 이름
        </div>
        <div data-test="right">
          <PresetReleaseButton presetName="소녀" />
        </div>
      </div>,
    );
    return {
      ...utils,
      restore: () => {
        proto.getBoundingClientRect = orig;
        if (origCW) Object.defineProperty(HTMLElement.prototype, 'clientWidth', origCW);
      },
    };
  };

  test('누르면 그 프리셋을 해제, 툴팁 전체 설명은 이름으로 유지', () => {
    const wide = setup(400);
    const btn = screen.getByRole('button', {
      name: /소녀 프리셋 해제\(연결된 바이브·레퍼런스 함께 제거\)/,
    });
    act(() => btn.click());
    expect(appState.removeAppliedCharacterPreset).toHaveBeenCalledWith('소녀');
    wide.restore();
    wide.unmount();
  });
});
