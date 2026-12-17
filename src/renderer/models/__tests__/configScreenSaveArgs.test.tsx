// 설정 창: 그대로 저장한 인자와, 탭마다 값 하나를 바꿔 저장했을 때 나머지 값이 보존되는지.
// 닫기 확인과 즉시 저장 항목은 configScreenSplit.test.tsx 에 있다(두 파일이 동시에 돌도록 나눔).
import { act } from 'react';
import {
  backend,
  store,
  localAI,
  session,
  appState,
  driveProps,
  BASE_SAVE,
  onSave,
  open,
  dirty,
  selectTab,
  input,
  click,
  buttonByText,
  radioByLabel,
  pickZoom,
  save,
  keyboardShortcutService,
} from './helpers/configScreenHarness';

// ─── 3. 불러온 직후 미저장 배지 없음 · 변경 없이 저장 ───

test.each([['PC', false], ['모바일', true]] as const)('3-%s: 불러온 직후 미저장 배지가 없고, 그대로 저장하면 기준 인자로 저장된다', async (_n, mobile) => {
  await open(mobile);
  expect(backend.getConfig).toHaveBeenCalled();
  expect(dirty()).toBe(false);
  expect(driveProps.current.dirty).toBe(false);
  const arg = await save();
  expect(arg).toEqual(BASE_SAVE);
  expect(onSave).toHaveBeenCalledTimes(1);
  expect(session.configChanged).toHaveBeenCalledTimes(1);
  expect(localAI.modelChanged).not.toHaveBeenCalled();
  expect(dirty()).toBe(false);
});

// ─── 4. 탭별 필드 1개 변경 → 배지 → 저장 인자 ───
// 탭마다 저장 인자로 가는 길이 따로이므로 탭마다 하나씩 둔다(같은 탭의 옵션을 되풀이하지 않는다. 커스텀은 config 밖 경로까지 둘)

type Case = {
  tab: string;
  change: (panel: HTMLElement) => Promise<void>;
  expected: Record<string, unknown>;
  after?: () => void;
};
const PC_CASES: [string, Case][] = [
  ['로그인 — 자동 순회', { tab: '로그인', change: () => click(input('cfgMultiTokenAutoRotate')), expected: { multiTokenAutoRotate: true } }],
  [
    '테마 — 화이트 모드',
    { tab: '테마', change: (p) => click(radioByLabel(p, '화이트 모드')), expected: { whiteMode: true, trueDark: false } },
  ],
  [
    '레이아웃 — 클래식 툴바',
    { tab: '레이아웃', change: () => click(input('cfgClassicToolbar')), expected: { uiToolbar: { classic: true } } },
  ],
  [
    '저장경로 — 이미지 편집기',
    {
      tab: '저장·이미지',
      change: async (p) => {
        const select = Array.from(p.querySelectorAll('select')).find((s) => s.querySelector('option[value="mspaint"]'))!;
        await act(async () => {
          select.value = 'mspaint';
          select.dispatchEvent(new Event('change', { bubbles: true }));
        });
      },
      expected: { imageEditor: 'mspaint' },
    },
  ],
  [
    '드라이브 — 동기화 폴더(부모 상태)',
    {
      tab: '드라이브',
      change: (p) => click(buttonByText(p, '동기화 폴더 지정(모킹)')),
      expected: { syncFolder: '/sync-folder' },
      after: () => expect(driveProps.current.dirty).toBe(false),
    },
  ],
  [
    '시스템 — 저장 보호 끄기',
    {
      tab: '시스템',
      change: () => click(input('cfgStorageGuard')),
      expected: { storageWriteGuard: false },
      after: () => expect(appState.storageWriteGuard).toBe(false),
    },
  ],
  [
    '커스텀 — 레거시 프로젝트 모드',
    {
      tab: '커스텀',
      change: () => click(input('cfgLegacyProject')),
      expected: { legacyProjectMode: true },
      after: () => expect(appState.legacyProjectMode).toBe(true),
    },
  ],
  [
    '커스텀 — 단어 자동완성(config 밖, appState+localStorage)',
    {
      tab: '커스텀',
      change: () => click(input('cfgFullWordAc')),
      expected: {},
      after: () => {
        expect(appState.fullWordAutoComplete).toBe(true);
        expect(localStorage.getItem('sdstudio-full-word-autocomplete')).toBe('true');
      },
    },
  ],
];

test.each(PC_CASES)('4-PC %s: 바꾸면 배지가 뜨고 저장 인자에 바뀐 값과 나머지 값이 그대로 담긴다', async (_n, c) => {
  await open(false);
  const panel = await selectTab(c.tab);
  await c.change(panel);
  expect(dirty()).toBe(true);
  if (c.tab === '드라이브') expect(driveProps.current.dirty).toBe(true);
  const arg = await save();
  expect(arg).toEqual({ ...BASE_SAVE, ...c.expected });
  expect(store.config).toEqual(JSON.parse(JSON.stringify({ ...BASE_SAVE, ...c.expected })));
  expect(onSave).toHaveBeenCalledTimes(1);
  // 저장 뒤 savedCfg 가 갱신돼 배지가 사라진다
  expect(dirty()).toBe(false);
  c.after?.();
});

test('4-PC 단축키: 바인딩 변경은 즉시 localStorage 저장 — 미저장 배지·config 저장 인자와 무관', async () => {
  await open(false);
  const panel = await selectTab('단축키');
  const first = keyboardShortcutService.getAllActions()[0];
  const row = Array.from(panel.querySelectorAll('div')).find(
    (d) => d.querySelector('span')?.textContent === first.label && d.querySelector('button'),
  )!;
  await click(buttonByText(row, '변경'));
  expect(panel.textContent).toContain('입력 대기...');
  await act(async () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F7', bubbles: true }));
  });
  expect(keyboardShortcutService.getAllActions()[0].currentKey).toBe('F7');
  expect(JSON.parse(localStorage.getItem('sdstudio-key-bindings') ?? '{}')[first.id]).toBe('F7');
  expect(dirty()).toBe(false);
  expect(backend.setConfig).not.toHaveBeenCalled();
  expect(await save()).toEqual(BASE_SAVE);
});

// 화면 배율(시험 기능, 2026-11-19) — 100% 로 되돌리면 키를 비워 저장(= 기본), 모바일은 저장값 유지.
test('4-PC 화면 배율: 저장된 90% 를 100% 로 되돌리면 키를 비워 저장한다', async () => {
  store.config.uiZoomPercent = 90;
  await open(false);
  await selectTab('레이아웃');
  expect(input('cfgUiZoom').value).toBe('90');
  expect(dirty()).toBe(false);
  await pickZoom('100');
  expect(dirty()).toBe(true);
  const arg = await save();
  expect(arg.uiZoomPercent).toBeUndefined();
  expect(arg).toEqual(BASE_SAVE);
  expect('uiZoomPercent' in store.config).toBe(false);
  expect(dirty()).toBe(false);
});

test('4-PC 화면 배율: 허용 밖 저장값은 100% 로 읽고 미저장 배지를 띄우지 않는다', async () => {
  store.config.uiZoomPercent = 33;
  await open(false);
  await selectTab('레이아웃');
  expect(input('cfgUiZoom').value).toBe('100');
  expect(dirty()).toBe(false);
});

test('4-모바일 화면 배율: 저장해도 저장값을 건드리지 않는다', async () => {
  store.config.uiZoomPercent = 85;
  await open(true);
  await selectTab('레이아웃');
  expect(dirty()).toBe(false);
  const arg = await save();
  expect(arg).toEqual({ ...BASE_SAVE, uiZoomPercent: 85 });
});

const MOBILE_CASES: [string, Case][] = [
  [
    '시스템 — WebP 자동 변환(모바일만 시스템 탭)',
    { tab: '시스템', change: () => click(input('cfgAutoWebpM')), expected: { autoConvertWebp: true } },
  ],
  [
    '툴바 — 퀵 메뉴 플로팅 버튼',
    {
      tab: '툴바',
      change: () => click(input('cfgQuickMenuButton')),
      expected: { quickMenuButton: true },
      after: () => expect(appState.quickMenuButton).toBe(true),
    },
  ],
];

test.each(MOBILE_CASES)('4-모바일 %s: 배지 → 저장 인자', async (_n, c) => {
  await open(true);
  const panel = await selectTab(c.tab);
  await c.change(panel);
  expect(dirty()).toBe(true);
  expect(await save()).toEqual({ ...BASE_SAVE, ...c.expected });
  expect(dirty()).toBe(false);
  c.after?.();
});
