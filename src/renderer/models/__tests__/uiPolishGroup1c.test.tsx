// UI 정돈 그룹 1-c(2026-11-20) 환경설정 밖의 편집 창·대화상자에 시범 부품 확대.
// ② 스위치 하나(SettingSwitch, 줄 구조를 그대로 둔 자리용): role="switch"·엔터 키·비활성(렌더)
// ⑤ 기호 글자를 아이콘으로 바꾼 접기 단추의 aria-expanded 연결(소스).
import React, { act, useState } from 'react';
import { createRoot, Root } from 'react-dom/client';
import * as fs from 'fs';
import * as path from 'path';
import { SettingSwitch } from '../../componenets/SettingControls';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const COMP = path.resolve(__dirname, '../../componenets');
const read = (f: string) => fs.readFileSync(path.join(COMP, f), 'utf8').replace(/\r\n/g, '\n');
// 주석(줄 주석으로 시작하는 줄·블록 주석)을 지운 소스 — 설명 글 속 「<select>」 같은 낱말을 세지 않게
const code = (f: string) =>
  read(f)
    // JSX 주석 {/* … */} 과 줄 첫머리에서 시작하는 블록 주석만(문자열 속 "image/*" 같은 것은 건드리지 않게)
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, '')
    .replace(/^\s*\/\*[\s\S]*?\*\//gm, '')
    .split('\n')
    .filter((l) => !l.trim().startsWith('//'))
    .join('\n');

describe('② 스위치 하나(SettingSwitch)', () => {
  let root: Root;
  let container: HTMLDivElement;
  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });
  const Harness = ({ disabled, spy }: { disabled?: boolean; spy: (v: boolean) => void }) => {
    const [on, setOn] = useState(false);
    return (
      <SettingSwitch
        id="g1cSwitch"
        ariaLabel="시험 스위치"
        checked={on}
        disabled={disabled}
        onChange={(v) => {
          spy(v);
          setOn(v);
        }}
      />
    );
  };

  test('role="switch"·aria-checked, 누름과 엔터 키로 바뀜', async () => {
    const spy = jest.fn();
    await act(async () => root.render(<Harness spy={spy} />));
    const input = container.querySelector<HTMLInputElement>('#g1cSwitch')!;
    expect(input.type).toBe('checkbox');
    expect(input.getAttribute('role')).toBe('switch');
    expect(input.getAttribute('aria-label')).toBe('시험 스위치');
    expect(input.getAttribute('aria-checked')).toBe('false');
    await act(async () => input.click());
    expect(spy).toHaveBeenLastCalledWith(true);
    expect(input.getAttribute('aria-checked')).toBe('true');
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(spy).toHaveBeenLastCalledWith(false);
    expect(input.checked).toBe(false);
  });

  test('비활성이면 엔터 키도 무시', async () => {
    const spy = jest.fn();
    await act(async () => root.render(<Harness spy={spy} disabled />));
    const input = container.querySelector<HTMLInputElement>('#g1cSwitch')!;
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(spy).not.toHaveBeenCalled();
  });
});

describe('⑤ 기호 글자 → 아이콘', () => {
  test('접기 단추는 aria-expanded 로 펼침 상태를 알린다', () => {
    const inner = code('CharacterPresetInnerEditor.tsx');
    expect(inner).toMatch(/aria-expanded=\{showFilenameOptions\}/);
    expect(inner).toMatch(/aria-expanded=\{showRepImagePicker\}/);
    expect(code('CharacterReferenceEditor.tsx')).toMatch(/aria-expanded=\{showDefaults\}/);
  });
});
