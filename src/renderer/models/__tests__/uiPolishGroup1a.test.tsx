// UI 정돈 그룹 1-a(2026-11-20) 환경설정 남은 탭에 시범 부품 확대.
// ① 스위치 줄(SettingSwitchRow): role="switch"·aria-checked, 글자 누름·엔터·비활성
// ④ 모바일 툴바 편집기 클래식 체크 ⑤ 할당량 경고 토글 = 스위치 ⑥ 저장 경로·로그인 탭의 연결(소스 검사).
import React, { act, useState } from 'react';
import { createRoot, Root } from 'react-dom/client';
import * as fs from 'fs';
import * as path from 'path';

let mockMobile = false;
const mockUsage: Record<string, any> = {
  quiet: false,
  quietLoaded: true,
  setQuiet: jest.fn(async () => {}),
  loadQuiet: jest.fn(async () => {}),
  addEventListener: jest.fn(),
  removeEventListener: jest.fn(),
};
jest.mock('../BackStackService', () => ({ useBackLayer: () => {}, backStackService: { push: () => ({ remove: () => {} }) } }));
jest.mock('../index', () => ({
  get isMobile() {
    return mockMobile;
  },
  taskQueueService: { taskLogs: [] },
  appUpdateNoticeService: {},
  backend: { getRuntimeDiag: jest.fn(async () => ({ cpus: 8, uvThreadpool: 8 })) },
  sessionService: {},
  opusUsageService: mockUsage,
}));
const mockAppState: any = { pushMessage: jest.fn(), pushDialog: jest.fn() };
jest.mock('../AppService', () => ({ appState: mockAppState }));
jest.mock('../platform', () => ({ platform: { maxImageConcurrency: 4 } }));

import { SettingSwitchRow } from '../../componenets/SettingControls';
import ToolbarLayoutEditor from '../../componenets/ToolbarLayoutEditor';
import OpusUsageQuietToggle from '../../componenets/OpusUsageQuietToggle';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const COMP = path.resolve(__dirname, '../../componenets');
const read = (f: string) => fs.readFileSync(path.join(COMP, f), 'utf8').replace(/\r\n/g, '\n');

let root: Root;
let container: HTMLDivElement;
beforeEach(() => {
  mockMobile = false;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});
const render = (el: React.ReactElement) => act(async () => root.render(el));

describe('① 스위치 줄', () => {
  const Harness = ({ disabled, onSpy }: { disabled?: boolean; onSpy?: (v: boolean) => void }) => {
    const [on, setOn] = useState(false);
    return (
      <SettingSwitchRow
        id="cfgTestSwitch"
        checked={on}
        onChange={(v) => {
          onSpy?.(v);
          setOn(v);
        }}
        disabled={disabled}
        label="시험 스위치"
        description="바로 저장됩니다"
      />
    );
  };
  test('input 은 role="switch" 체크 상자(id·checked 유지), 글자를 눌러도 바뀐다', async () => {
    await render(<Harness />);
    const sw = container.querySelector<HTMLInputElement>('#cfgTestSwitch')!;
    expect(sw.type).toBe('checkbox');
    expect(sw.getAttribute('role')).toBe('switch');
    expect(sw.getAttribute('aria-checked')).toBe('false');
    const row = sw.closest('label')!;
    const title = Array.from(row.querySelectorAll('span')).find((s) => s.textContent === '시험 스위치')!;
    await act(async () => title.click());
    expect(sw.checked).toBe(true);
    expect(sw.getAttribute('aria-checked')).toBe('true');
  });
  test('엔터 키로도 바뀌고, 비활성이면 누름·엔터 모두 무시', async () => {
    const spy = jest.fn();
    await render(<Harness onSpy={spy} />);
    const sw = container.querySelector<HTMLInputElement>('#cfgTestSwitch')!;
    await act(async () => {
      sw.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(spy).toHaveBeenLastCalledWith(true);
    expect(sw.checked).toBe(true);

    await act(async () => root.unmount());
    root = createRoot(container);
    const spy2 = jest.fn();
    await render(<Harness disabled onSpy={spy2} />);
    const off = container.querySelector<HTMLInputElement>('#cfgTestSwitch')!;
    expect(off.disabled).toBe(true);
    expect(off.closest('label')!.hasAttribute('data-disabled')).toBe(true);
    await act(async () => off.closest('label')!.click());
    await act(async () => {
      off.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(spy2).not.toHaveBeenCalled();
    expect(off.checked).toBe(false);
  });
});

describe('④ 모바일 툴바 편집기', () => {
  const registry: any[] = [
    { id: 'a', name: '버튼 A', tier: 'primary' },
    { id: 'b', name: '버튼 B', tier: 'menu' },
  ];
  test('클래식 체크(id cfgClassicToolbar)를 누르면 classic 값으로 바뀐다', async () => {
    const onChange = jest.fn();
    await render(
      <ToolbarLayoutEditor
        value={{}}
        onChange={onChange}
        groups={[
          { title: '씬 툴바', area: 'scene', registry },
          { title: '프로젝트 바', area: 'project', registry: [{ id: 'c', name: '버튼 C', tier: 'primary' }] as any },
        ]}
        mobileMode
      />,
    );
    const classic = container.querySelector<HTMLInputElement>('#cfgClassicToolbar')!;
    await act(async () => classic.click());
    expect(onChange).toHaveBeenLastCalledWith({ classic: true });
  });
});

describe('⑤ 할당량 경고 토글 = 스위치(즉시 저장)', () => {
  test('id 그대로 role="switch", 누르면 setQuiet', async () => {
    mockUsage.setQuiet.mockClear();
    await render(<OpusUsageQuietToggle id="cfgOpusUsageQuiet" />);
    const sw = container.querySelector<HTMLInputElement>('#cfgOpusUsageQuiet')!;
    expect(sw.getAttribute('role')).toBe('switch');
    await act(async () => sw.click());
    expect(mockUsage.setQuiet).toHaveBeenCalledWith(true);
  });
});

describe('⑥ 탭별 연결(소스 검사)', () => {
  test('저장 경로 탭: 자동 번호를 켜면 덮어쓰기 스위치는 비활성', () => {
    const dl = read('DownloadSettingsSection.tsx');
    expect(dl).toMatch(/id="cfgDlOverwrite"[\s\S]*?disabled=\{!!settings\.autoNumbering\}/);
  });

  test('로그인 탭: 부스트 모드 체크는 toggleBoost 로 연결', () => {
    expect(read('ConfigScreen.tsx')).toContain('onChange={(checked) => void toggleBoost(checked)}');
  });
});
