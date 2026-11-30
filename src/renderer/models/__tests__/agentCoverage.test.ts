// AI 에이전트 A4 파트 1 — 빠짐을 잡는 테스트. 화면에 새 버튼·메뉴·기록 함수·단축키가 생기면 「에이전트에게 열 것인지, 왜 안 여는지」를
// 분류표(fixtures/agentCoverage.json)에 적지 않는 한 실패한다. 새 동작을 더할 때의 비용 = 분류표 한 줄.
//
// 재료(수집기):
//   toolbar:<id>        uiLayout.ts 의 TOOLBAR_VIEW_MAIN(씬 툴바·프로젝트 바 등록부 — import)
//   global:<id>         globalActions.ts 의 GLOBAL_ACTIONS(퀵 메뉴 — import, AppService·undoService 는 목)
//   menu:<종류>:<id>    AppContextMenu.tsx 를 소스로 읽어 `<Menu id={ContextMenuType.X}` ~ `</Menu>` 구간마다 `<Item id="…"`
//                       (hidden= 이 붙은 항목·조건부 항목도 잡는다. 종류 = ContextMenuType 의 멤버 이름)
//   drawer:<종류>:<id>  ContextMenuList.tsx 의 projectDrawerMenu(PC·상속 있음 = 전체)·folderDrawerMenu — import
//   recorded:<이름>     models/*.ts 의 `export (async) function …Recorded`(되돌리기 기록 함수 — batchInsert.ts 포함)
//   undo:<이름>         models/*Undo.ts 의 이름이 Recorded 가 아닌 기록 입구 — begin·edit·record·prepare·drag·set·toggle·move·touch·group
//                       으로 시작하는 export 함수(순수 도우미 editTargetId 는 뺌 — 편집 대상 번호표일 뿐 기록하지 않음)
//   shortcut:<id>       KeyboardShortcutService.ts 의 ACTIONS(export 안 됨 — 소스로 읽음)
//
// 분류 값(하나만): { by: 도구 이름, partial? } 이미 있는 도구가 덮음 / { planned: 'A4-2'…'A4-6' } 이번 묶음에서 열 것 /
//   { later: 'A5'…'A8' } 삭제·이미지 덮기·생성과 비용·검수 / { excluded: 사유, note } 열지 않는 이유.
//
// 한계(이 테스트가 못 잡는 것): 창(오버레이·FloatView·편집기) **안의** 버튼·입력 칸, 대량 작업 메뉴·백업 메뉴 같은 「메뉴를 여는 버튼」의
// 안쪽 항목, 길게 누르기·끌어 놓기 같은 몸짓, 모바일 전용 줄, 툴바 밖 고정 버튼(프로젝트 선택기 등). 그런 동작은 기록 함수(recorded·undo)
// 쪽에서 간접으로만 잡힌다(기록하지 않는 동작은 어디에도 안 잡힌다).
const mockAppState: any = {};
jest.mock('../AppService', () => ({ appState: mockAppState }));
jest.mock('../undoService', () => ({
  undoService: { canUndo: false, canRedo: false },
  UNDO_TEXT: { undoName: '되돌리기', redoName: '다시 실행' },
}));

import fs from 'fs';
import path from 'path';
import { TOOLBAR_VIEW_MAIN } from '../uiLayout';
import { GLOBAL_ACTIONS } from '../globalActions';
import { folderDrawerMenu, MENU_SEPARATOR, projectDrawerMenu } from '../../componenets/ContextMenuList';
import { AGENT_ACTIONS } from '../agent/agentReadTools';
import coverage from './fixtures/agentCoverage.json';

const MODELS = path.join(__dirname, '..');
const COMPONENTS = path.join(__dirname, '..', '..', 'componenets');
const read = (file: string) => fs.readFileSync(file, 'utf-8').replace(/\r\n/g, '\n');

// ── 수집기 ──

function toolbarKeys(): string[] {
  return TOOLBAR_VIEW_MAIN.flatMap(({ registry }) => registry.map((b) => `toolbar:${b.id}`));
}

function globalKeys(): string[] {
  return GLOBAL_ACTIONS.map((a) => `global:${a.id}`);
}

/** AppContextMenu.tsx — 메뉴 종류별 항목 id. 종류 = ContextMenuType 멤버 이름(값이 아니라). */
export function contextMenuItems(src: string): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  const re = /<Menu\s+id=\{ContextMenuType\.(\w+)\}[\s\S]*?<\/Menu>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    const ids: string[] = [];
    const item = /<Item\s+id="([^"]+)"/g;
    let it: RegExpExecArray | null;
    while ((it = item.exec(m[0]))) ids.push(it[1]);
    out[m[1]] = (out[m[1]] ?? []).concat(ids);
  }
  return out;
}

function menuKeys(): string[] {
  const menus = contextMenuItems(read(path.join(COMPONENTS, 'AppContextMenu.tsx')));
  return Object.entries(menus).flatMap(([kind, ids]) => ids.map((id) => `menu:${kind}:${id}`));
}

function drawerKeys(): string[] {
  const project = projectDrawerMenu({ explorer: true, inherited: true }).filter((x) => x !== MENU_SEPARATOR);
  const folder = folderDrawerMenu().filter((x) => x !== MENU_SEPARATOR);
  return project.map((id) => `drawer:project:${id}`).concat(folder.map((id) => `drawer:folder:${id}`));
}

const modelFiles = () => fs.readdirSync(MODELS).filter((f) => /\.ts$/.test(f));

function recordedKeys(): string[] {
  const keys: string[] = [];
  for (const f of modelFiles()) {
    const re = /export\s+(?:async\s+)?function\s+(\w+Recorded)\b/g;
    let m: RegExpExecArray | null;
    const src = read(path.join(MODELS, f));
    while ((m = re.exec(src))) keys.push(`recorded:${m[1]}`);
  }
  return keys;
}

/** 이름이 Recorded 가 아닌 기록 입구에서 뺄 순수 도우미(기록하지 않음) */
const UNDO_ENTRY_NOT_RECORDING = new Set(['editTargetId']);

function undoEntryKeys(): string[] {
  const keys: string[] = [];
  for (const f of modelFiles().filter((x) => /Undo\.ts$/.test(x))) {
    const re = /^export\s+(?:async\s+)?function\s+((?:begin|edit|record|prepare|drag|set|toggle|move|touch|group)[A-Z]\w*)/gm;
    let m: RegExpExecArray | null;
    const src = read(path.join(MODELS, f));
    while ((m = re.exec(src))) {
      if (m[1].endsWith('Recorded') || UNDO_ENTRY_NOT_RECORDING.has(m[1])) continue;
      keys.push(`undo:${m[1]}`);
    }
  }
  return keys;
}

function shortcutKeys(): string[] {
  const src = read(path.join(MODELS, 'KeyboardShortcutService.ts'));
  const start = src.indexOf('const ACTIONS: ShortcutAction[] = [');
  const end = src.indexOf('\n];', start);
  expect(start).toBeGreaterThan(-1);
  const block = src.slice(start, end);
  const keys: string[] = [];
  const re = /\{\s*id:\s*'([\w-]+)'/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(block))) keys.push(`shortcut:${m[1]}`);
  return keys;
}

const COLLECTORS: Record<string, () => string[]> = {
  toolbar: toolbarKeys,
  global: globalKeys,
  menu: menuKeys,
  drawer: drawerKeys,
  recorded: recordedKeys,
  undo: undoEntryKeys,
  shortcut: shortcutKeys,
};

/** 수집기가 깨지지 않았는지의 하한(2026-11-30 기준 개수보다 조금 낮게) */
const MIN_COUNTS: Record<string, number> = {
  toolbar: 30,
  global: 19,
  menu: 55,
  drawer: 18,
  recorded: 45,
  undo: 35,
  shortcut: 45,
};

// ── 분류표 ──

const PLANNED = ['A4-2', 'A4-3', 'A4-4', 'A4-5', 'A4-6'] as const;
const LATER = ['A5', 'A6', 'A7', 'A8'] as const;
const EXCLUDED = ['exception', 'closed', 'screen-only', 'export', 'by-design', 'other-scope', 'not-yet'] as const;

type Entry =
  | { by: string; partial?: boolean; note?: string }
  | { planned: (typeof PLANNED)[number]; note?: string }
  | { later: (typeof LATER)[number]; note?: string }
  | { excluded: (typeof EXCLUDED)[number]; note: string };

const table = coverage as unknown as Record<string, Entry>;

function allCollected(): string[] {
  return Object.values(COLLECTORS).flatMap((c) => c());
}

describe('에이전트 빠짐 테스트 — 화면 동작·기록 함수의 분류', () => {
  test('수집기 자체 — 종류별 최소 개수, 키가 겹치지 않음', () => {
    for (const [kind, collect] of Object.entries(COLLECTORS)) {
      const keys = collect();
      expect({ kind, enough: keys.length >= MIN_COUNTS[kind] }).toEqual({ kind, enough: true });
      expect({ kind, dup: keys.filter((k, i) => keys.indexOf(k) !== i) }).toEqual({ kind, dup: [] });
    }
    // 메뉴는 ContextMenuType 의 다섯 종류 모두에서 모인다(경계로 나누기가 깨지지 않게)
    // (ContextMenuType 은 models/types.ts 의 열거형 — 그 파일은 무거운 index 를 끌어와 소스로 읽는다)
    const enumSrc = read(path.join(MODELS, 'types.ts'));
    const enumBody = /export enum ContextMenuType \{([\s\S]*?)\}/.exec(enumSrc)![1];
    const members = Array.from(enumBody.matchAll(/^\s*(\w+)\s*=/gm)).map((x) => x[1]);
    expect(members.length).toBeGreaterThanOrEqual(5);
    const kinds = new Set(menuKeys().map((k) => k.split(':')[1]));
    expect(Array.from(kinds).sort()).toEqual(members.sort());
    // hidden= 이 붙은 항목도 잡는다(종전 수집 정규식이 놓친 모양)
    expect(menuKeys()).toContain('menu:GallaryImage:open-grid');
    // batchInsert.ts 의 기록 함수도
    expect(recordedKeys()).toContain('recorded:applyBatchInsertRecorded');
  });

  test('① 수집된 키는 모두 분류표에 있다', () => {
    const missing = allCollected().filter((k) => !(k in table));
    const message = missing.map(
      (k) => `새 동작 \`${k}\` 를 분류표(__tests__/fixtures/agentCoverage.json)에 넣으세요 — 에이전트에게 열 것인지, 왜 안 여는지.`,
    );
    expect(message).toEqual([]);
  });

  test('② 분류표의 키는 모두 수집된다(사라진 동작의 낡은 줄 방지)', () => {
    const collected = new Set(allCollected());
    const stale = Object.keys(table).filter((k) => !collected.has(k));
    expect(stale.map((k) => `분류표의 \`${k}\` 는 더 이상 없는 동작입니다 — 줄을 지우세요.`)).toEqual([]);
  });

  test('③ 값의 모양 — 하나만, 허용 값, excluded 는 이유(note), by 의 도구는 실제 등록부에 있다', () => {
    const names = new Set(AGENT_ACTIONS.defs.map((d) => d.name));
    const problems: string[] = [];
    for (const [key, v] of Object.entries(table)) {
      const kinds = ['by', 'planned', 'later', 'excluded'].filter((k) => k in (v as object));
      if (kinds.length !== 1) {
        problems.push(`${key}: by·planned·later·excluded 중 하나만`);
        continue;
      }
      const allowedKeys = new Set(['by', 'partial', 'planned', 'later', 'excluded', 'note']);
      for (const k of Object.keys(v)) if (!allowedKeys.has(k)) problems.push(`${key}: 모르는 칸 ${k}`);
      if ('by' in v) {
        if (!names.has(v.by)) problems.push(`${key}: 등록부에 없는 도구 ${v.by}`);
        if ('partial' in v && v.partial !== true) problems.push(`${key}: partial 은 true 만`);
      } else if ('partial' in (v as object)) problems.push(`${key}: partial 은 by 에만`);
      if ('planned' in v && !(PLANNED as readonly string[]).includes(v.planned)) problems.push(`${key}: planned ${v.planned}`);
      if ('later' in v && !(LATER as readonly string[]).includes(v.later)) problems.push(`${key}: later ${v.later}`);
      if ('excluded' in v) {
        if (!(EXCLUDED as readonly string[]).includes(v.excluded)) problems.push(`${key}: excluded ${v.excluded}`);
        if (typeof v.note !== 'string' || !v.note.trim()) problems.push(`${key}: excluded 는 note(이유)가 필요`);
      }
      if ('note' in v && typeof v.note !== 'string') problems.push(`${key}: note 는 글`);
    }
    expect(problems).toEqual([]);
  });

  test('「아직 정하지 않음(not-yet)」은 20개 이하(넘으면 분류 기준이 모자란 것 — 기준을 먼저 정한다)', () => {
    const notYet = Object.entries(table).filter(([, v]) => 'excluded' in v && v.excluded === 'not-yet');
    expect(notYet.length).toBeLessThanOrEqual(20);
  });
});

describe('수집기 대조', () => {
  test('메뉴 수집기는 메뉴 경계로 나누고 hidden= 이 붙은 항목도 잡는다', () => {
    const src = [
      '<Menu id={ContextMenuType.Scene} onVisibilityChange={x}>',
      '  <Item id="a" onClick={f}>A</Item>',
      '  {cond && (<Item id="b" onClick={f}>B</Item>)}',
      '</Menu>',
      '<Menu id={ContextMenuType.Image}>',
      '  <Item id="c" onClick={f} hidden={(p) => !p}>C</Item>',
      '</Menu>',
    ].join('\n');
    expect(contextMenuItems(src)).toEqual({ Scene: ['a', 'b'], Image: ['c'] });
  });
});
