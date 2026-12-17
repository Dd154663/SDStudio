// 사전 세팅·로컬 캐릭터 프리셋 휴지통 — 사람 화면(2026-12-12, componenets/PresetTrashView.tsx · PreSetEdtior.tsx · CharacterPresetEditor.tsx).
//  · 휴지통 보기: 거르기(작업 종류)·[복원]·[영구 삭제](permanent)·[휴지통 비우기](거른 항목만)·선택 모드·빈 상태
//  · 복원 흐름: 겹침 없음 → 바로 / 겹침 → 새 이름·건너뛰기 둘(덮어쓰기 없음) → 새 이름이면 알림에 새 이름
//  · 진입 버튼: aria-label 「휴지통, N개」·창을 열 때 기한 정리 한 번(모의)
//  · 연결(소스 검사): 사전 세팅 줄·일괄 삭제 창 = 'trash' 갈래(confirmPresetDelete 가 14일 보관 문구로) + deletePresetsRecorded,
//    일괄 삭제 창 안 휴지통 버튼, 캐릭터 프리셋 단건·선택(로컬) = 14일 보관 갈래 + deleteCharacterPresetsRecorded
import React, { act } from 'react';
import fs from 'fs';
import path from 'path';
import { createRoot, Root } from 'react-dom/client';
import { Simulate } from 'react-dom/test-utils';

const mockEnv = { mobile: false };
const mockAppState: any = {
  curSession: undefined,
  pushMessage: jest.fn(),
  pushDialog: jest.fn(),
  pushDialogAsync: jest.fn(),
  incrementModalOverlay: jest.fn(),
  decrementModalOverlay: jest.fn(),
};
const mockWF: any = { presetFromJSON: () => null };
const mockExpire = jest.fn();

jest.mock('@capacitor/app', () => ({ App: { addListener: jest.fn(), minimizeApp: jest.fn() } }));
jest.mock('../BackStackService', () => ({
  useBackLayer: () => {},
  backStackService: { push: () => ({ remove: () => {} }) },
}));
jest.mock('../index', () => ({
  get isMobile() {
    return mockEnv.mobile;
  },
  get workFlowService() {
    return mockWF;
  },
  sessionService: { isMirror: () => false },
}));
jest.mock('../projectJsonTrashExpiry', () => ({ expireProjectJsonTrashOnOpen: (...a: any[]) => mockExpire(...a) }));
jest.mock('../AppService', () => ({ appState: mockAppState }));
jest.mock('../appStateRef', () => ({ getAppState: () => mockAppState }));
jest.mock('../../componenets/TrashViews', () => ({
  formatTrashDate: () => '어제',
  EMPTY_TRASH_EXTRA: '휴지통에 있는 항목 전부입니다.',
  AGENT_TRASH_BADGE: '에이전트',
  TrashNameBadge: ({ text }: { text: string }) => <span data-agent-badge="">{text}</span>,
}));
jest.mock('../../componenets/ActionIcon', () => ({ ActionIcon: () => null }));

import { WFWorkFlow } from '../workflows/WorkFlow';
import { SDImageGenDef, SDImageGenEasyDef } from '../workflows/SDWorkFlow';
import { CharacterPreset, Session } from '../types';
import { moveCharacterPresetsToTrash, movePresetsToTrash } from '../presetTrash';
import {
  PRESET_TRASH_VIEW_TEXT,
  PresetTrashButton,
  PresetTrashView,
  presetTrashRestoreLines,
} from '../../componenets/PresetTrashView';

const sdWf = new WFWorkFlow(SDImageGenDef);
const easyWf = new WFWorkFlow(SDImageGenEasyDef);
const WF: Record<string, WFWorkFlow> = { SDImageGen: sdWf, SDImageGenEasy: easyWf };

function makePreset(name: string, wf = sdWf) {
  const p = wf.buildPreset();
  p.name = name;
  return p;
}
function mk() {
  const s = new Session();
  s.name = 'P';
  s.presets.set('SDImageGen', ['A', 'B', 'C'].map((n) => makePreset(n)));
  s.presets.set('SDImageGenEasy', [makePreset('E1', easyWf), makePreset('E2', easyWf)]);
  s.presetShareds.set('SDImageGen', sdWf.buildShared());
  s.selectedWorkflow = { workflowType: 'SDImageGen', presetName: 'A' };
  for (const n of ['K1', 'K2']) {
    const c = new CharacterPreset();
    c.name = n;
    s.characterPresets.set(n, c);
  }
  return s;
}
const list = (s: Session, type = 'SDImageGen') => (s.presets.get(type) ?? []).map((p: any) => p.name);

let container: HTMLDivElement;
let root: Root;
beforeAll(() => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(() => {
  jest.clearAllMocks();
  mockEnv.mobile = false;
  mockWF.presetFromJSON = (json: any) => WF[json?.type]?.presetFromJSON(json) ?? null;
  mockAppState.curSession = undefined;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const render = (el: React.ReactElement) => act(() => root.render(el));
const q = (sel: string) => container.querySelector(sel) as HTMLElement | null;
const buttons = () => Array.from(container.querySelectorAll('button')) as HTMLButtonElement[];
const byText = (t: string) => buttons().find((b) => (b.textContent ?? '').trim() === t);
const rowOf = (id: string) => q(`[data-preset-trash-row="${id}"]`)!;
const inRow = (id: string, t: string) =>
  Array.from(rowOf(id).querySelectorAll('button')).find((b) => (b.textContent ?? '').trim() === t) as HTMLButtonElement;
const lastDialog = () => mockAppState.pushDialog.mock.calls[mockAppState.pushDialog.mock.calls.length - 1][0];
const PRESET_FILTER = { kind: 'preset' as const, workflowType: 'SDImageGen' };

describe('휴지통 보기', () => {
  test('빈 휴지통 = 비우기 비활성, 항목 = 최근 순, 작업 종류로 거름', () => {
    const s = mk();
    render(<PresetTrashView session={s} filter={PRESET_FILTER} onClose={() => {}} />);
    expect((q('[data-preset-trash-empty]') as HTMLButtonElement).disabled).toBe(true);

    let b: any, c: any;
    act(() => {
      b = movePresetsToTrash(s, 'SDImageGen', ['B'], { now: 1000 }).items[0];
      c = movePresetsToTrash(s, 'SDImageGen', ['C'], { now: 2000, origin: { by: 'agent' } }).items[0];
      movePresetsToTrash(s, 'SDImageGenEasy', ['E1']); // 다른 작업 종류 — 보이지 않음
    });
    render(<PresetTrashView session={s} filter={PRESET_FILTER} onClose={() => {}} />);
    const rows = Array.from(container.querySelectorAll('[data-preset-trash-row]'));
    expect(rows.map((r) => r.getAttribute('data-preset-trash-row'))).toEqual([c.id, b.id]);
    expect(mockExpire).toHaveBeenCalledWith(s, expect.objectContaining({ isMirror: expect.any(Function) }));
  });

  test('[영구 삭제] = permanent 확인 뒤에만, [휴지통 비우기] = 거른 항목만', () => {
    const s = mk();
    const b = movePresetsToTrash(s, 'SDImageGen', ['B']).items[0];
    movePresetsToTrash(s, 'SDImageGen', ['C']);
    moveCharacterPresetsToTrash(s, ['K1']);
    render(<PresetTrashView session={s} filter={PRESET_FILTER} onClose={() => {}} />);
    act(() => Simulate.click(inRow(b.id, '영구 삭제')));
    let d = lastDialog();
    expect(d.danger).toBe('permanent');
    expect(s.presetTrash).toHaveLength(3);
    act(() => d.callback());
    expect(s.presetTrash).toHaveLength(2);
    act(() => Simulate.click(q('[data-preset-trash-empty]')!));
    d = lastDialog();
    expect(d.danger).toBe('permanent');
    act(() => d.callback());
    expect(s.presetTrash.map((t) => t.name)).toEqual(['K1']);
  });

  test('선택 모드 — 선택 복원은 한 번에, 선택 영구 삭제는 확인 뒤에만', async () => {
    const s = mk();
    mockAppState.curSession = s;
    movePresetsToTrash(s, 'SDImageGen', ['B']);
    movePresetsToTrash(s, 'SDImageGen', ['C']);
    render(<PresetTrashView session={s} filter={PRESET_FILTER} onClose={() => {}} />);
    act(() => Simulate.click(byText('선택 모드')!));
    expect(byText('복원')).toBeUndefined();
    act(() => Simulate.click(byText('전체 선택')!));
    act(() => Simulate.click(byText('선택 영구 삭제')!));
    expect(lastDialog().danger).toBe('permanent');
    expect(s.presetTrash).toHaveLength(2);
    await act(async () => Simulate.click(byText('선택 복원')!));
    expect(list(s)).toEqual(['A', 'B', 'C']);
    expect(s.presetTrash).toHaveLength(0);
    expect(mockAppState.pushDialogAsync).not.toHaveBeenCalled();
  });
});

describe('복원 흐름', () => {
  test('겹침 → 새 이름·건너뛰기 둘(덮어쓰기 없음) → 새 이름이면 알림에 새 이름', async () => {
    const s = mk();
    mockAppState.curSession = s;
    const b = movePresetsToTrash(s, 'SDImageGen', ['B']).items[0];
    s.addPreset(makePreset('B'));
    mockAppState.pushDialogAsync.mockResolvedValueOnce('rename');
    render(<PresetTrashView session={s} filter={PRESET_FILTER} onClose={() => {}} />);
    await act(async () => Simulate.click(inRow(b.id, '복원')));
    const sel = mockAppState.pushDialogAsync.mock.calls[0][0];
    expect(sel.type).toBe('select');
    expect(sel.items.map((i: any) => i.value)).toEqual(['rename', 'skip']);
    expect(list(s)).toEqual(['A', 'B1', 'C', 'B']);
    expect(lastDialog().text).toContain('B1');
  });

  test('겹침 → 취소 = 아무것도 바뀌지 않음, 건너뛰기 = 휴지통에 남김', async () => {
    const s = mk();
    mockAppState.curSession = s;
    const b = movePresetsToTrash(s, 'SDImageGen', ['B']).items[0];
    s.addPreset(makePreset('B'));
    render(<PresetTrashView session={s} filter={PRESET_FILTER} onClose={() => {}} />);
    mockAppState.pushDialogAsync.mockResolvedValueOnce(undefined);
    await act(async () => Simulate.click(inRow(b.id, '복원')));
    expect(s.presetTrash).toHaveLength(1);
    mockAppState.pushDialogAsync.mockResolvedValueOnce('skip');
    await act(async () => Simulate.click(inRow(b.id, '복원')));
    expect(s.presetTrash).toHaveLength(1);
    expect(mockAppState.pushMessage).toHaveBeenLastCalledWith(PRESET_TRASH_VIEW_TEXT.skipped(1));
  });

  test('되살리지 못한 항목(모르는 종류)은 사유를 알린다', () => {
    const lines = presetTrashRestoreLines({
      applied: true,
      conflicts: [],
      missing: [],
      entries: [{ itemId: 'x', kind: 'preset', name: 'Q', status: 'failed', reason: '이유' }],
    });
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('Q');
  });
});

describe('진입 버튼', () => {
  test('개수는 그 작업 종류만 aria-label 에, 누르면 보기', () => {
    const s = mk();
    render(<PresetTrashButton session={s} filter={PRESET_FILTER} className="x" />);
    act(() => {
      movePresetsToTrash(s, 'SDImageGen', ['B']);
      movePresetsToTrash(s, 'SDImageGenEasy', ['E1']);
    });
    expect(q('[data-preset-trash-open]')!.getAttribute('aria-label')).toBe('휴지통, 1개');
    act(() => Simulate.click(q('[data-preset-trash-open]')!));
    expect(q('[data-preset-trash-list]')).not.toBeNull();
  });
});

describe('연결(소스)', () => {
  const ROOT = path.join(__dirname, '..', '..');
  const read = (f: string) => fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/\r\n/g, '\n');

  test('사전 세팅 편집기 — 줄 삭제·일괄 삭제 창 = 휴지통 갈래 + deletePresetsRecorded, 일괄 삭제 창 안 휴지통 버튼', () => {
    const src = read('componenets/PreSetEdtior.tsx');
    const bulk = src.slice(src.indexOf('const PreSetBulkManageModal'), src.indexOf('const PreSetSelect = observer'));
    expect(bulk).toContain("outcome: 'trash'");
    expect(bulk).toContain('deletePresetsRecorded(curSession, workflowType, names)');
    expect(bulk).toContain("<PresetTrashButton");
    expect(bulk).toContain("filter={{ kind: 'preset', workflowType }}");
    expect(src).toContain("confirmPresetDelete({ kind: 'style', name: option.name, outcome: 'trash' }");
    expect(src).not.toContain('removePreset(');
  });

  test('캐릭터 프리셋 창 — 로컬 단건·선택 = 휴지통 갈래 + deleteCharacterPresetsRecorded', () => {
    const src = read('componenets/CharacterPresetEditor.tsx');
    expect(src).not.toContain('removeCharacterPreset(');
    expect(src).toMatch(
      /deleteConfirmText\(\{\s*kind: 'characterPreset',\s*name: preset\.name,\s*outcome: \{ trashDays: PROJECT_JSON_TRASH_RETENTION_DAYS \},\s*\}\)/,
    );
    expect(src).not.toContain("outcome: 'trash'");
    expect(src).toContain('deleteCharacterPresetsRecorded(curSession, [preset.name])');
    expect(src).toContain('deleteCharacterPresetsRecorded(curSession, names)');
  });

  test('이지 모드 카드 메뉴(동결)는 휴지통을 타지 않는다', () => {
    const menu = read('componenets/AppContextMenu.tsx');
    expect(menu).not.toContain('presetTrash');
    expect(menu).toContain("confirmPresetDelete({ kind: 'style', name: ctx.preset.name }, () => {");
  });
});
