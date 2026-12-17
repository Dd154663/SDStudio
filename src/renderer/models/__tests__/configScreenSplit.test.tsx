// 설정 창: 미저장 닫기 확인, 즉시 저장 항목 유지, 이미지 편집기 사용자 지정, 시작 도움말, 에이전트 탭.
// 저장 인자가 다른 값을 보존하는지는 configScreenSaveArgs.test.tsx 에 있다(두 파일이 동시에 돌도록 나눔).
import { act } from 'react';
import {
  backend,
  store,
  clone,
  login,
  dialogs,
  appState,
  INITIAL_CONFIG,
  BASE_SAVE,
  PC_TABS,
  container,
  onSave,
  onClose,
  flush,
  open,
  panels,
  tabButtons,
  saveButton,
  dirty,
  selectTab,
  input,
  click,
  buttonByText,
  save,
  closeX,
  pcFooterClose,
  makeDirty,
  backPress,
  setWindows,
} from './helpers/configScreenHarness';

test.each([
  ['PC [닫기]', false, pcFooterClose],
  ['모바일 ✕', true, closeX],
] as const)('1-c %s: 변경이 있으면 확인을 묻고, 거절하면 닫지 않고 승인하면 한 번 닫는다', async (_n, mobile, target) => {
  await open(mobile);
  await makeDirty();
  appState.confirmAsync.mockImplementationOnce(async () => false);
  await click(target());
  expect(appState.confirmAsync).toHaveBeenCalledTimes(1);
  expect(onClose).not.toHaveBeenCalled();
  expect(dirty()).toBe(true);
  // 승인(기본 모킹 = true)
  await click(target());
  expect(appState.confirmAsync).toHaveBeenCalledTimes(2);
  expect(onClose).toHaveBeenCalledTimes(1);
});

test('1-c 모바일 뒤로 가기(backStack 최상위): 변경이 있으면 같은 확인을 거친다', async () => {
  await open(true);
  // 변경 없을 때는 묻지 않고 닫는다
  await backPress();
  await flush();
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(appState.confirmAsync).not.toHaveBeenCalled();
  onClose.mockClear();
  await makeDirty();
  appState.confirmAsync.mockImplementationOnce(async () => false);
  await backPress();
  await flush();
  expect(appState.confirmAsync).toHaveBeenCalledTimes(1);
  expect(onClose).not.toHaveBeenCalled();
  await backPress();
  await flush();
  expect(appState.confirmAsync).toHaveBeenCalledTimes(2);
  expect(onClose).toHaveBeenCalledTimes(1);
});

test('1-c 모바일 바깥 클릭: 변경이 있으면 확인 뒤에만 닫는다', async () => {
  await open(true);
  await makeDirty();
  const backdrop = container.firstElementChild as HTMLElement;
  appState.confirmAsync.mockImplementationOnce(async () => false);
  await act(async () => {
    backdrop.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    backdrop.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  await flush();
  expect(appState.confirmAsync).toHaveBeenCalledTimes(1);
  expect(onClose).not.toHaveBeenCalled();
});

test('1-c PC 레이아웃 탭 「화면에서 직접 편집」: 같은 가드를 거쳐 실제로 닫혔을 때만 편집 모드로 들어간다', async () => {
  await open(false);
  await selectTab('레이아웃');
  const editBtn = () =>
    Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
      (b.textContent ?? '').includes('화면에서 직접 편집'),
    )!;
  // 변경 없음 → 묻지 않고 닫히며 편집 모드
  await click(editBtn());
  await flush();
  expect(appState.confirmAsync).not.toHaveBeenCalled();
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(appState.editMode).toBe(true);
  appState.editMode = false;
  onClose.mockClear();
  // 변경 있음 + 거절 → 창도 변경도 남고 편집 모드 아님
  await makeDirty();
  appState.confirmAsync.mockImplementationOnce(async () => false);
  await click(editBtn());
  await flush();
  expect(appState.confirmAsync).toHaveBeenCalledTimes(1);
  expect(onClose).not.toHaveBeenCalled();
  expect(appState.editMode).toBe(false);
  expect(dirty()).toBe(true);
  // 승인 → 닫히고 편집 모드
  await click(editBtn());
  await flush();
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(appState.editMode).toBe(true);
});

test('1-c 확인 창이 떠 있는 동안 들어온 닫기 요청은 무시한다', async () => {
  await open(false);
  await makeDirty();
  let resolve!: (v: boolean) => void;
  appState.confirmAsync.mockImplementationOnce(() => new Promise<boolean>((r) => (resolve = r)));
  await click(pcFooterClose());
  await click(closeX());
  await click(pcFooterClose());
  expect(appState.confirmAsync).toHaveBeenCalledTimes(1);
  await act(async () => resolve(true));
  await flush();
  expect(onClose).toHaveBeenCalledTimes(1);
});

test('1-c [저장]: 변경 뒤 저장하면 묻지 않고 onSave 로 닫는다', async () => {
  await open(false);
  await makeDirty();
  await save();
  expect(onSave).toHaveBeenCalledTimes(1);
  expect(appState.confirmAsync).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
  // 저장 뒤에는 기준값이 갱신돼 배지가 사라지고, 닫기도 묻지 않는다
  expect(dirty()).toBe(false);
  await click(closeX());
  expect(appState.confirmAsync).not.toHaveBeenCalled();
  expect(onClose).toHaveBeenCalledTimes(1);
});

// ─── 5. 즉시 저장 필드는 「저장」이 덮어쓰지 않는다 ───

test('5: 할당량 경고 끄기·부스트 다시 보지 않음·레이아웃 배치 초기화·저장 위치는 즉시 저장되고, 이어서 다른 값을 저장해도 유지된다', async () => {
  backend.selectDir.mockResolvedValueOnce('/new-data');
  await open(false);

  // ① Opus 「할당량 경고 끄기」(로그인 탭) — 즉시 저장, 미저장 배지 없음
  await selectTab('로그인');
  const quiet = input('cfgOpusUsageQuiet');
  expect(quiet.disabled).toBe(false);
  await click(quiet);
  expect(store.config.opusUsageQuiet).toBe(true);
  expect(dirty()).toBe(false);

  // ② 부스트 켜기 → 경고 창(확인 클릭 필수, 「다시 보지 않음」 체크) → boostWarningDismissed 즉시 저장
  await click(input('cfgBoostMode'));
  expect(appState.confirmAsync).toHaveBeenCalledTimes(1);
  expect(appState.confirmAsync.mock.calls[0][0]).toMatchObject({ danger: true, requireClick: true });
  expect(login.boostWarningAccepted).toBe(true);
  expect(store.config.boostWarningDismissed).toBe(true);
  expect(store.config.boostMode).toBe('off'); // 부스트 모드 자체는 「저장」 때
  expect(dirty()).toBe(true);

  // ③ 레이아웃 배치 초기화(확인 창 → 즉시 저장)
  const layout = await selectTab('레이아웃');
  await click(buttonByText(layout, '레이아웃 배치 초기화'));
  expect(dialogs).toHaveLength(1);
  await act(async () => {
    await dialogs[0].callback();
  });
  expect(store.config.uiLayoutSlots).toEqual({});
  expect(store.config.genWidget).toEqual({});
  expect(store.config.uiCompanionSlots).toEqual({}); // 클래식 템플릿 = 배정 없음
  expect(appState.uiLayoutSlots).toEqual({});

  // ④ 저장 위치 변경(저장경로 탭) — 즉시 저장, 미저장 비교 대상 아님
  //    (2026-11-04: 하위 폴더 포함 쓰기 검사 → 선택 창 「나중에 재시작」 → 저장+보류 상태)
  const storage = await selectTab('저장·이미지');
  appState.pushDialogAsync.mockImplementationOnce(async () => 'restart-later');
  await click(buttonByText(storage, '이미지 및 데이터 저장 위치 변경'));
  expect(backend.checkWritable).toHaveBeenCalledWith('/new-data', { dataSubdirs: true });
  expect(store.config.saveLocation).toBe('/new-data');
  expect(appState.saveLocationPending).toEqual({ previousRoot: '/data-root', nextRoot: '/new-data' });
  // 표시 루트는 실제 루트 그대로(새 경로로 바꾸지 않는다)
  expect(storage.textContent).toContain('/data-root');

  // ⑤ 다른 탭 값을 바꿔 「저장」 — 즉시 저장 값이 모두 유지된다
  await selectTab('시스템');
  await click(input('cfgStorageGuard'));
  const instantWrites = backend.setConfig.mock.calls.length;
  expect(instantWrites).toBe(4);
  const arg = await save();
  expect(arg).toEqual({
    ...BASE_SAVE,
    opusUsageQuiet: true,
    boostWarningDismissed: true,
    boostMode: 'split',
    uiLayoutSlots: {},
    genWidget: {},
    uiCompanionSlots: {},
    saveLocation: '/new-data',
    storageWriteGuard: false,
  });
  expect(dirty()).toBe(false);
});

test('5-부스트: 경고 창에서 취소하면 켜지지 않고 아무것도 저장하지 않는다', async () => {
  appState.confirmAsync.mockImplementationOnce(async () => false);
  await open(false);
  await selectTab('로그인');
  await click(input('cfgBoostMode'));
  expect(input('cfgBoostMode').checked).toBe(false);
  expect(backend.setConfig).not.toHaveBeenCalled();
  expect(dirty()).toBe(false);
  expect(login.boostWarningAccepted).toBe(false);
});

// ─── 7. 「사용자 지정」 이미지 편집기(Windows 전용, 2026-11-22) ───

const editorSelect = () =>
  container.querySelector<HTMLSelectElement>('select[aria-label="선호 이미지 편집기"]')!;
async function pickEditor(value: string) {
  await act(async () => {
    editorSelect().value = value;
    editorSelect().dispatchEvent(new Event('change', { bubbles: true }));
  });
  await flush();
}
const pickExeButton = () =>
  Array.from(container.querySelectorAll('button')).find((b) => (b.textContent ?? '').trim() === '실행 파일 선택');

test('7-Windows: 「사용자 지정」은 경로가 없으면 저장을 막고, .exe 필터로 고른 경로를 저장', async () => {
  setWindows(true);
  await open(false);
  await selectTab('저장·이미지');
  await pickEditor('custom');
  expect(dirty()).toBe(true);
  // 비어 있으면 저장을 막고 알린다
  await click(saveButton());
  expect(backend.setConfig).not.toHaveBeenCalled();
  expect(appState.pushMessage).toHaveBeenCalledWith(expect.anything(), 'error');
  expect(onSave).not.toHaveBeenCalled();
  // 고르기 = 기존 select-file 에 .exe 필터만
  const exe = 'C:\\Program Files\\CELSYS\\CLIP STUDIO PAINT\\CLIPStudioPaint.exe';
  backend.selectFile.mockResolvedValueOnce(exe);
  await click(pickExeButton()!);
  expect(backend.selectFile).toHaveBeenCalledWith({ filters: [expect.objectContaining({ extensions: ['exe'] })] });
  const arg = await save();
  expect(arg).toEqual({ ...BASE_SAVE, imageEditor: 'custom', customImageEditorPath: exe });
  expect(dirty()).toBe(false);
  // 경로만 바꿔도 「바뀐 것이 있음」
  backend.selectFile.mockResolvedValueOnce('D:\\Apps\\Krita\\krita.exe');
  await click(pickExeButton()!);
  expect(dirty()).toBe(true);
  // 고르기 취소 = 그대로
  backend.selectFile.mockResolvedValueOnce(undefined);
  await click(pickExeButton()!);
  expect(container.querySelector('[data-custom-image-editor-path]')!.textContent).toBe('D:\\Apps\\Krita\\krita.exe');
});

test('7-Windows: 다른 편집기로 바꿔도 경로는 남고, 저장된 custom 은 그대로 보인다', async () => {
  setWindows(true);
  store.config = { ...clone(INITIAL_CONFIG), imageEditor: 'custom', customImageEditorPath: 'C:\\A\\b.exe' };
  await open(false);
  await selectTab('저장·이미지');
  expect(editorSelect().value).toBe('custom');
  expect(dirty()).toBe(false);
  await pickEditor('gimp');
  expect(pickExeButton()).toBeUndefined();
  const arg = await save();
  expect(arg.imageEditor).toBe('gimp');
  expect(arg.customImageEditorPath).toBe('C:\\A\\b.exe');
});

test('7-mac·linux(PC, Windows 아님): 저장값 custom 은 미저장 배지 없이 포토샵으로 저장하고 경로는 남긴다', async () => {
  setWindows(false);
  store.config = { ...clone(INITIAL_CONFIG), imageEditor: 'custom', customImageEditorPath: 'C:\\A\\b.exe' };
  await open(false);
  expect(dirty()).toBe(false);
  const arg = await save();
  // 화면 값(포토샵)으로 저장, 경로는 건드리지 않는다
  expect(arg.imageEditor).toBe('photoshop');
  expect(arg.customImageEditorPath).toBe('C:\\A\\b.exe');
});

// ─── 8. 시작 시 단축키 도움말 표시(2026-11-22, 기본 끔, PC 전용 줄) ───

test('8-PC: 시작 시 단축키 도움말 체크(기본 끔), 켜고 저장하면 true, 끄면 키를 비운다', async () => {
  await open(false);
  await selectTab('레이아웃');
  const row = input('cfgShortcutHelpOnStartup');
  expect(row.checked).toBe(false);
  await click(row);
  expect(dirty()).toBe(true);
  expect(await save()).toEqual({ ...BASE_SAVE, showShortcutHelpOnStartup: true });
  expect(dirty()).toBe(false);
  await click(input('cfgShortcutHelpOnStartup'));
  expect(dirty()).toBe(true);
  const off = await save();
  expect(off.showShortcutHelpOnStartup).toBeUndefined();
  expect('showShortcutHelpOnStartup' in store.config).toBe(false);
});

test('8-모바일: 저장해도 저장값을 건드리지 않는다', async () => {
  store.config.showShortcutHelpOnStartup = true;
  await open(true);
  expect(dirty()).toBe(false);
  expect(await save()).toEqual({ ...BASE_SAVE, showShortcutHelpOnStartup: true });
});

// ─── 「에이전트」 탭(2026-11-28, PC 전용·숨김 스위치가 있을 때만) ───
describe('에이전트 탭', () => {
  const AGENT_ON = {
    available: true,
    enabled: true,
    state: 'on',
    url: 'http://127.0.0.1:39217/mcp',
    port: 39217,
    hasToken: true,
  };
  const AGENT_TOKEN = 'ab'.repeat(32);
  const b = backend as any;
  const installAgent = (status: () => Promise<any>) => {
    b.agentStatus = jest.fn(status);
    b.agentConnectionInfo = jest.fn(async () => ({ url: AGENT_ON.url, token: AGENT_TOKEN }));
    b.agentStdioConfigs = jest.fn(async () => ({ ok: true, codexToml: '[mcp_servers.sdstudio]', mcpServersJson: '{}' }));
  };
  afterEach(() => {
    delete b.agentStatus;
    delete b.agentConnectionInfo;
    delete b.agentStdioConfigs;
  });
  const PC_TABS_WITH_AGENT = ['로그인', '테마', '레이아웃', '저장·이미지', '드라이브', '시스템', '커스텀', '에이전트', '단축키'];
  const selectedLabel = () =>
    tabButtons().find((x) => x.getAttribute('aria-selected') === 'true')?.textContent;
  const visiblePanelIndex = () => panels().findIndex((p) => p.style.visibility === 'visible');

  test('PC + 기능 있음 → 연결 스위치는 한 곳뿐, 문안은 탭을 열 때 만든다', async () => {
    installAgent(async () => AGENT_ON);
    await open(false);
    expect(container.querySelectorAll('#agent-connection-enabled')).toHaveLength(1);
    // 숨은 탭이면 문안을 만들지 않고, 탭을 열면 만든다
    expect(b.agentStdioConfigs).not.toHaveBeenCalled();
    await selectTab('에이전트');
    await flush();
    expect(b.agentStdioConfigs).toHaveBeenCalledTimes(1);
  });

  test('탭이 늦게 끼어들어도 보던 탭(단축키)이 그대로', async () => {
    let release: (v: any) => void = () => {};
    installAgent(() => new Promise((r) => (release = r)));
    await open(false);
    await selectTab('단축키');
    expect(selectedLabel()).toBe('단축키');
    expect(visiblePanelIndex()).toBe(PC_TABS.indexOf('단축키'));
    await act(async () => release(AGENT_ON));
    await flush();
    expect(selectedLabel()).toBe('단축키');
    expect(visiblePanelIndex()).toBe(PC_TABS_WITH_AGENT.indexOf('단축키'));
  });
});
