// 프롬프트 칸(PC) 오른쪽 위 아이콘 세로 쌓기(2026-11-22) — 순서 = 크게 편집 → 돋보기 → 작가,
// 칸이 낮으면 그 칸만 종전 가로, 모바일 아이콘 줄은 그대로.
import fs from 'fs';
import path from 'path';
import React from 'react';
import { act, render } from '@testing-library/react';
import PromptEditTextArea, { PromptIconHostContext } from '../../componenets/PromptEditTextArea';
import { fitsPromptIconStack } from '../promptEditIcons';

jest.mock('../index', () => ({
  isMobile: false,
  backend: {},
  artistLibraryService: {},
}));
jest.mock('../AppService', () => ({ appState: {} }));
jest.mock('../sceneFieldUndo', () => ({
  holdSceneFieldEdit: jest.fn(() => () => {}),
}));
jest.mock('../promptWeightSpacingFlow', () => ({
  offerWeightSpacing: jest.fn(() => Promise.resolve()),
}));

const SRC = fs.readFileSync(
  path.join(__dirname, '../../componenets/PromptEditTextArea.tsx'),
  'utf8',
);

afterEach(() => {
  jest.restoreAllMocks();
});

describe('세로 쌓기 판정', () => {
  test('h-16(64px) 칸은 1em(14px) 아이콘 셋이 들어간다', () => {
    expect(fitsPromptIconStack(64, 14, 3)).toBe(true);
    expect(fitsPromptIconStack(64, 16, 3)).toBe(true);
  });
  test('한 줄 높이(20px) 칸은 둘도 못 쌓는다 → 가로', () => {
    expect(fitsPromptIconStack(20, 14, 2)).toBe(false);
    expect(fitsPromptIconStack(28, 14, 2)).toBe(false);
  });
  test('h-12(48px)는 둘은 들어가고 16px 셋은 넘친다', () => {
    expect(fitsPromptIconStack(48, 16, 2)).toBe(true);
    expect(fitsPromptIconStack(48, 16, 3)).toBe(false);
  });
  test('잴 수 없으면(숨김·측정 전) 기본 세로', () => {
    expect(fitsPromptIconStack(0, 14, 3)).toBe(true);
    expect(fitsPromptIconStack(64, 0, 3)).toBe(true);
  });
});

describe('PC 아이콘 띠', () => {
  test('기본은 세로 쌓기, 순서 = 크게 편집 → 돋보기', () => {
    const { container } = render(
      <PromptEditTextArea value="very aesthetic, cat" onChange={jest.fn()} />,
    );
    const box = container.querySelector('[data-prompt-icon-column]')!;
    expect(box.getAttribute('data-prompt-icon-column')).toBe('stack');
    expect(box.className).toContain('flex-col');
    const buttons = Array.from(box.querySelectorAll('button'));
    expect(buttons[0].getAttribute('data-prompt-expand-toggle')).not.toBeNull();
    expect(buttons[0].getAttribute('aria-label')).toBe('크게 편집');
    expect(buttons[1].getAttribute('data-prompt-find-toggle')).not.toBeNull();
    expect(buttons[1].className).toContain('mr-1');
  });

  test('칸이 아이콘 둘을 쌓기에 낮으면 그 칸만 종전 가로(flex-row-reverse)', () => {
    jest
      .spyOn(HTMLElement.prototype, 'clientHeight', 'get')
      .mockReturnValue(20);
    jest
      .spyOn(HTMLElement.prototype, 'offsetHeight', 'get')
      .mockReturnValue(14);
    const { container } = render(
      <PromptEditTextArea value="cat" onChange={jest.fn()} />,
    );
    const box = container.querySelector('[data-prompt-icon-column]')!;
    expect(box.getAttribute('data-prompt-icon-column')).toBe('row');
    expect(box.className).toContain('flex-row-reverse');
    // DOM 순서는 그대로(뒤집어 그려서 화면은 [돋보기][크게 편집])
    const buttons = Array.from(box.querySelectorAll('button'));
    expect(buttons[0].getAttribute('aria-label')).toBe('크게 편집');
    expect(buttons[1].className).toContain('mt-1');
  });

  test('작가 버튼은 돋보기 다음(세로 = 아이콘 하나, 가로 = 종전 이름 알약)', () => {
    const pc = SRC.slice(SRC.indexOf('ref={iconBoxRef}'));
    const iExpand = pc.indexOf('{expandButton}');
    const iFind = pc.indexOf('data-prompt-find-toggle');
    const iArtist = pc.indexOf('artistStackButton(caretArtist)');
    expect(iExpand).toBeGreaterThan(-1);
    expect(iFind).toBeGreaterThan(iExpand);
    expect(iArtist).toBeGreaterThan(iFind);
    expect(pc.slice(iArtist)).toMatch(/: artistButton\(caretArtist, 'mt-1'\)\)\}/);
  });

  test('글자 금지 여백(pr)은 PC 편집기에만', () => {
    const emulated = SRC.slice(
      SRC.indexOf('const EmulatedEditTextArea'),
      SRC.indexOf('const NativeEditTextArea'),
    );
    const native = SRC.slice(
      SRC.indexOf('const NativeEditTextArea'),
      SRC.indexOf('const NativeEditTextArea') + 20000,
    );
    expect(emulated).toContain('pr-[calc(1em+0.5rem)]');
    expect(native).not.toContain('pr-[calc(1em+0.5rem)]');
  });
});

describe('모바일 아이콘 줄 불변', () => {
  test('모바일 분기 = 종전 가로 줄 [작가 알약][크게 편집], 돋보기 없음', () => {
    const m = SRC.match(
      /\{isMobile \? \(\s*\/\/[^\n]*\n\s*<div className="absolute right-0 top-0 z-10 flex items-center gap-1">\s*\{caretArtist && !accessorySlot && artistButton\(caretArtist, 'mt-1'\)\}\s*\{expandButton\}\s*<\/div>\s*\) : \(/,
    );
    expect(m).not.toBeNull();
    // 크게 편집 버튼 자체의 클래스는 종전 그대로(모바일·PC 공용)
    expect(SRC).toContain(
      "className={'text-[var(--c-icon-text)] opacity-[0.85] hover:opacity-100' + (iconHosted ? '' : ' mr-1 mt-1')}",
    );
  });
});

// 칸 밖 자리(2026-12-12, 조합 셀): 공급자가 자리를 주면 아이콘을 그 자리에 가로로 그리고 칸 안의 띠는 비우지 않는다.
describe('아이콘을 칸 밖 자리에', () => {
  const Cell = () => {
    const [host, setHost] = React.useState<HTMLElement | null>(null);
    return (
      <div>
        <span ref={setHost} data-test-host="" />
        <div data-test-box="">
          <PromptIconHostContext.Provider value={host}>
            <PromptEditTextArea value="cat" onChange={jest.fn()} />
          </PromptIconHostContext.Provider>
        </div>
      </div>
    );
  };

  test('자리가 있으면 아이콘은 그 자리에 가로로, 칸 안에는 없고 글자 금지 띠도 없다', () => {
    const { container } = render(<Cell />);
    const host = container.querySelector('[data-test-host]')!;
    const box = container.querySelector('[data-test-box]')!;
    const col = host.querySelector('[data-prompt-icon-column]')!;
    expect(col.getAttribute('data-prompt-icon-column')).toBe('host');
    expect(col.className).toContain('flex-row-reverse');
    expect(col.className).not.toContain('absolute');
    expect(box.querySelector('[data-prompt-icon-column]')).toBeNull();
    const buttons = Array.from(col.querySelectorAll('button'));
    expect(buttons.map((b) => b.getAttribute('aria-label'))).toEqual(['크게 편집', '이 칸에서 찾기']);
    for (const b of buttons) expect(b.className).not.toMatch(/\bm[rt]-1\b/);
    expect(box.querySelector('[contenteditable]')!.className).not.toContain('pr-[calc(1em+0.5rem)]');
  });

  test('「크게 편집」 창이 열리면 아이콘과 띠가 칸 안으로 돌아오고, 닫으면 다시 자리로', () => {
    const { container } = render(<Cell />);
    const host = container.querySelector('[data-test-host]')!;
    const box = container.querySelector('[data-test-box]')!;
    act(() => {
      (host.querySelector('[data-prompt-expand-toggle]') as HTMLElement).click();
    });
    expect(host.querySelector('[data-prompt-icon-column]')).toBeNull();
    const inside = box.querySelector('[data-prompt-icon-column]')!;
    expect(inside.className).toContain('absolute');
    expect(box.querySelector('[contenteditable]')!.className).toContain('pr-[calc(1em+0.5rem)]');
    act(() => {
      (box.querySelector('[data-prompt-expand-toggle]') as HTMLElement).click();
    });
    expect(host.querySelector('[data-prompt-icon-column]')).not.toBeNull();
    expect(box.querySelector('[data-prompt-icon-column]')).toBeNull();
  });

  test('자리가 없으면(공급자 없음) 종전 그대로 칸 안', () => {
    const { container } = render(<PromptEditTextArea value="cat" onChange={jest.fn()} />);
    const col = container.querySelector('[data-prompt-icon-column]')!;
    expect(col.className).toContain('absolute');
    expect(container.querySelector('[contenteditable]')!.className).toContain('pr-[calc(1em+0.5rem)]');
  });

  test('조합 셀이 이름 줄에 자리를 두고 편집기를 공급자로 감싼다(넓은 모바일 열 보기는 제외)', () => {
    const scene = fs.readFileSync(path.join(__dirname, '../../componenets/SceneEditor.tsx'), 'utf8');
    expect(scene).toMatch(/\{!wide && \(\s*<span ref=\{setPromptIconHost\} data-slot-icon-host className="ml-auto flex-none flex items-center" \/>/);
    expect(scene).toContain('<PromptIconHostContext.Provider value={wide ? null : promptIconHost}>');
  });
});
