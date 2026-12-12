/**
 * 프로젝트 파일 안 휴지통(조각·사전 세팅·로컬 캐릭터 프리셋)의 14일 보관 기한(2026-12-12 사용자 결정).
 *  - 단일 출처(projectJsonTrashRetention.ts): 만료 판정·남은 일수 경계(14일 직전·직후, 0·NaN·미래)
 *  - 정리 함수(pieceTrash.expirePieceTrash·presetTrash.expirePresetTrash): 만료만 빼기, 시각 모름·미래는 지금으로 적기,
 *    에이전트 표시 항목도 같은 규칙, 바뀐 것이 없으면 배열 참조 그대로
 *  - 부르는 자리(projectJsonTrashExpiry.expireProjectJsonTrashOnOpen): 미러·세션 없음이면 안 돎, 바뀐 것이 없으면 자동 저장
 *    reaction(RS.watch 와 같은 toJSON 감시)이 돌지 않음
 *  - 되돌리기와의 관계: 기록이 남은 삭제의 항목이 정리로 빠진 뒤 Ctrl+Z / Ctrl+Y 가 예외 없이(휴지통 창에서 영구 삭제한 뒤와 같은 결과)
 *  - 에이전트 폴더의 같은 값(agentPieceBin.PROJECT_TRASH_KEEP_DAYS) 대조
 */
const mockWF: { presetFromJSON: (json: any) => any; sharedFromJSON: (json: any) => any } = {
  presetFromJSON: () => null,
  sharedFromJSON: () => null,
};
jest.mock('..', () => ({
  get workFlowService() {
    return mockWF;
  },
}));

import * as fs from 'fs';
import * as path from 'path';
import { reaction, runInAction } from 'mobx';
import { WFWorkFlow } from '../workflows/WorkFlow';
import { SDImageGenDef, SDImageGenEasyDef } from '../workflows/SDWorkFlow';
import { CharacterPreset, Session } from '../types';
import type { ISession } from '../types';
import { UndoService } from '../undoService';
import { flushSceneFieldEdit } from '../sceneFieldUndo';
import { resetPresetUndoState } from '../presetUndo';
import {
  PROJECT_JSON_TRASH_RETENTION_DAYS,
  PROJECT_JSON_TRASH_RETENTION_MS,
  isProjectJsonTrashExpired,
  projectJsonTrashDaysLeft,
} from '../projectJsonTrashRetention';
import { expirePieceTrash, moveGroupToTrash, movePieceToTrash } from '../pieceTrash';
import type { PieceTrashItem } from '../pieceTrash';
import { expirePresetTrash, moveCharacterPresetsToTrash, movePresetsToTrash } from '../presetTrash';
import type { PresetTrashItem } from '../presetTrash';
import { deletePieceGroupRecorded, deletePieceRecorded } from '../pieceUndo';
import { deleteCharacterPresetsRecorded, deletePresetsRecorded } from '../presetTrashUndo';
import { expireProjectJsonTrashOnOpen } from '../projectJsonTrashExpiry';

const DAY = 24 * 60 * 60 * 1000;
const T0 = 1_700_000_000_000;

const sdWf = new WFWorkFlow(SDImageGenDef);
const easyWf = new WFWorkFlow(SDImageGenEasyDef);
const WF: Record<string, WFWorkFlow> = { SDImageGen: sdWf, SDImageGenEasy: easyWf };

beforeEach(() => {
  mockWF.presetFromJSON = (json: any) => WF[json?.type]?.presetFromJSON(json) ?? null;
  mockWF.sharedFromJSON = (json: any) => WF[json?.type]?.sharedFromJSON(json) ?? null;
});
afterEach(() => {
  flushSceneFieldEdit();
  resetPresetUndoState();
});

function harness() {
  const toast = jest.fn();
  const confirm = jest.fn(async () => true);
  const service = new UndoService({
    curSession: () => undefined,
    isMirror: () => false,
    toast,
    now: () => 1000,
    confirm,
  });
  return { service, toast, confirm };
}

function makePreset(name: string, wf = sdWf) {
  const p = wf.buildPreset();
  p.name = name;
  return p;
}

function cp(name: string) {
  const c = new CharacterPreset();
  c.name = name;
  c.characterPrompt = `${name} prompt`;
  return c;
}

/** 조각 그룹 g1(a·b·c)·g2(x) + 사전 세팅 A·B·C + 캐릭터 프리셋 K1·K2·K3 */
function mk(): Session {
  const json: ISession = {
    name: 'P',
    version: 1,
    presets: {},
    inpaints: {},
    scenes: {},
    library: {
      g1: { version: 1, name: 'g1', pieces: [{ name: 'a', prompt: 'A' }, { name: 'b', prompt: 'B' }, { name: 'c', prompt: 'C' }] },
      g2: { version: 1, name: 'g2', pieces: [{ name: 'x', prompt: 'X' }] },
    },
    presetShareds: {},
  } as any;
  const s = Session.fromJSON(json);
  s.presets.set('SDImageGen', ['A', 'B', 'C'].map((n) => makePreset(n)));
  s.presets.set('SDImageGenEasy', [makePreset('E1', easyWf), makePreset('E2', easyWf)]);
  s.presetShareds.set('SDImageGen', sdWf.buildShared());
  s.presetShareds.set('SDImageGenEasy', easyWf.buildShared());
  s.selectedWorkflow = { workflowType: 'SDImageGen', presetName: 'A' };
  for (const c of [cp('K1'), cp('K2'), cp('K3')]) s.characterPresets.set(c.name, c);
  return s;
}

const pieceNames = (s: Session, g: string) => s.library.get(g)!.pieces.map((p) => p.name);
const presetNames = (s: Session) => (s.presets.get('SDImageGen') ?? []).map((p: any) => p.name);

function setPieceTrash(s: Session, items: PieceTrashItem[]) {
  runInAction(() => {
    s.pieceTrash = items;
  });
}
function setPresetTrash(s: Session, items: PresetTrashItem[]) {
  runInAction(() => {
    s.presetTrash = items;
  });
}

const pieceItem = (id: string, deletedAt: number): PieceTrashItem => ({
  id,
  kind: 'piece',
  group: 'g1',
  index: 0,
  deletedAt,
  piece: { name: id, prompt: id },
});
const presetItem = (id: string, deletedAt: number, agent = false): PresetTrashItem => ({
  id,
  kind: 'characterPreset',
  name: id,
  index: 0,
  deletedAt,
  data: { name: id },
  ...(agent ? { agent: { at: deletedAt, byAgent: true, tool: 'delete' } } : {}),
});

describe('단일 출처 — projectJsonTrashRetention', () => {
  test('14일', () => {
    expect(PROJECT_JSON_TRASH_RETENTION_DAYS).toBe(14);
    expect(PROJECT_JSON_TRASH_RETENTION_MS).toBe(14 * DAY);
  });

  test('만료 경계: 14일 직전은 남고, 정확히 14일부터 만료', () => {
    expect(isProjectJsonTrashExpired(T0, T0 + 14 * DAY - 1)).toBe(false);
    expect(isProjectJsonTrashExpired(T0, T0 + 14 * DAY)).toBe(true);
    expect(isProjectJsonTrashExpired(T0, T0 + 14 * DAY + 1)).toBe(true);
  });

  test('시각 모름(0·NaN·음수·무한)과 미래 시각은 만료가 아니다(덜 지우는 쪽)', () => {
    for (const at of [0, NaN, -5, Infinity, -Infinity]) expect(isProjectJsonTrashExpired(at, T0 + 999 * DAY)).toBe(false);
    expect(isProjectJsonTrashExpired(T0 + 100 * DAY, T0)).toBe(false);
  });

  test('남은 일수: 올림, 0 이상, 시각 모름 = 14, 미래 = 14 를 넘지 않음', () => {
    expect(projectJsonTrashDaysLeft(T0, T0)).toBe(14);
    expect(projectJsonTrashDaysLeft(T0, T0 + 1)).toBe(14);
    expect(projectJsonTrashDaysLeft(T0, T0 + DAY)).toBe(13);
    expect(projectJsonTrashDaysLeft(T0, T0 + 13 * DAY + 1)).toBe(1);
    expect(projectJsonTrashDaysLeft(T0, T0 + 14 * DAY - 1)).toBe(1);
    expect(projectJsonTrashDaysLeft(T0, T0 + 14 * DAY)).toBe(0);
    expect(projectJsonTrashDaysLeft(T0, T0 + 30 * DAY)).toBe(0);
    expect(projectJsonTrashDaysLeft(0, T0)).toBe(14);
    expect(projectJsonTrashDaysLeft(NaN, T0)).toBe(14);
    expect(projectJsonTrashDaysLeft(T0 + 100 * DAY, T0)).toBe(14);
  });

  test('에이전트 폴더의 같은 값(agentPieceBin.PROJECT_TRASH_KEEP_DAYS)과 같다', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'agent', 'agentPieceBin.ts'), 'utf8');
    const m = /export const PROJECT_TRASH_KEEP_DAYS = (\d+);/.exec(src);
    expect(m && Number(m[1])).toBe(PROJECT_JSON_TRASH_RETENTION_DAYS);
  });
});

describe('정리 함수 — expirePieceTrash', () => {
  test('만료된 항목만 빼고(그룹 항목 포함), 나머지는 같은 객체·같은 순서', () => {
    const s = mk();
    const keep = pieceItem('keep', T0 - 1);
    const old = pieceItem('old', T0 - 14 * DAY);
    const grp: PieceTrashItem = { id: 'grp', kind: 'group', group: 'gx', index: 0, deletedAt: T0 - 20 * DAY, library: { name: 'gx', version: 1, pieces: [] } };
    const edge = pieceItem('edge', T0 - 14 * DAY + 1);
    setPieceTrash(s, [keep, old, grp, edge]);
    expect(expirePieceTrash(s, T0)).toEqual({ removed: 2, stamped: 0 });
    expect(s.pieceTrash.map((t) => t.id)).toEqual(['keep', 'edge']);
    expect(s.pieceTrash[0]).toBe(keep);
    expect(s.pieceTrash[1]).toBe(edge);
  });

  test('deletedAt 0·NaN·미래면 지우지 않고 지금 시각을 적는다 — 다음 정리에서 14일 뒤에 빠진다', () => {
    const s = mk();
    setPieceTrash(s, [pieceItem('zero', 0), pieceItem('nan', NaN), pieceItem('future', T0 + 100 * DAY)]);
    expect(expirePieceTrash(s, T0)).toEqual({ removed: 0, stamped: 3 });
    expect(s.pieceTrash.map((t) => t.deletedAt)).toEqual([T0, T0, T0]);
    // 한 주기 유예: 다시 열어도(같은 날) 그대로, 14일 직전까지 남고, 14일에 빠진다
    const ref = s.pieceTrash;
    expect(expirePieceTrash(s, T0 + DAY)).toEqual({ removed: 0, stamped: 0 });
    expect(s.pieceTrash).toBe(ref);
    expect(expirePieceTrash(s, T0 + 14 * DAY - 1).removed).toBe(0);
    expect(expirePieceTrash(s, T0 + 14 * DAY)).toEqual({ removed: 3, stamped: 0 });
    expect(s.pieceTrash).toEqual([]);
  });

  test('빠진 것이 없으면 배열 참조가 그대로(대입 없음)', () => {
    const s = mk();
    setPieceTrash(s, [pieceItem('a1', T0), pieceItem('a2', T0 - DAY)]);
    const ref = s.pieceTrash;
    expect(expirePieceTrash(s, T0 + DAY)).toEqual({ removed: 0, stamped: 0 });
    expect(s.pieceTrash).toBe(ref);
    const empty = mk();
    const emptyRef = empty.pieceTrash;
    expect(expirePieceTrash(empty, T0)).toEqual({ removed: 0, stamped: 0 });
    expect(empty.pieceTrash).toBe(emptyRef);
  });

  test('파일에서 읽은 시각 모름 항목(0)도 같은 규칙 — 왕복 뒤 정리', () => {
    const s = mk();
    const json = JSON.parse(JSON.stringify(s.toJSON()));
    json.pieceTrash = [{ id: 'old', kind: 'piece', group: 'g1', index: 0, piece: { name: 'z', prompt: 'Z' } }];
    const back = Session.fromJSON(json);
    expect(back.pieceTrash[0].deletedAt).toBe(0);
    expect(expirePieceTrash(back, T0)).toEqual({ removed: 0, stamped: 1 });
    expect(JSON.parse(JSON.stringify(back.toJSON())).pieceTrash[0].deletedAt).toBe(T0);
  });
});

describe('정리 함수 — expirePresetTrash', () => {
  test('사람·에이전트 항목이 같은 규칙(14일), 사전 세팅·캐릭터 프리셋 함께', () => {
    const s = mk();
    const keepAgent = presetItem('ka', T0 - 13 * DAY, true);
    setPresetTrash(s, [
      presetItem('oldHuman', T0 - 14 * DAY),
      presetItem('oldAgent', T0 - 15 * DAY, true),
      keepAgent,
      { id: 'p', kind: 'preset', name: 'P', workflowType: 'SDImageGen', index: 0, deletedAt: T0 - 30 * DAY, data: { type: 'SDImageGen' } },
      presetItem('zero', 0, true),
    ]);
    expect(expirePresetTrash(s, T0)).toEqual({ removed: 3, stamped: 1 });
    expect(s.presetTrash.map((t) => t.id)).toEqual(['ka', 'zero']);
    expect(s.presetTrash[0]).toBe(keepAgent);
    expect(s.presetTrash[1].deletedAt).toBe(T0);
    // 표시(agent)는 그대로 — 시각만 채움
    expect(s.presetTrash[1].agent).toEqual({ at: 0, byAgent: true, tool: 'delete' });
  });

  test('빠진 것이 없으면 배열 참조가 그대로', () => {
    const s = mk();
    moveCharacterPresetsToTrash(s, ['K1'], { now: T0 });
    const ref = s.presetTrash;
    expect(expirePresetTrash(s, T0 + 14 * DAY - 1)).toEqual({ removed: 0, stamped: 0 });
    expect(s.presetTrash).toBe(ref);
  });

  test('칸이 없는 옛 객체(presetTrash undefined)도 예외 없이 0', () => {
    const s = mk();
    (s as any).presetTrash = undefined;
    expect(expirePresetTrash(s, T0)).toEqual({ removed: 0, stamped: 0 });
    expect((s as any).presetTrash).toBeUndefined();
  });
});

describe('부르는 자리 — expireProjectJsonTrashOnOpen', () => {
  /** RS.watch 와 같은 감시(toJSON 반응) — 저장이 일어날 변화가 있었는가 */
  function watchSaves(s: Session) {
    const fired = jest.fn();
    const dispose = reaction(() => s.toJSON(), fired);
    return { fired, dispose };
  }

  test('쓰기 가능(미러 아님)이면 두 휴지통 모두 정리하고, 저장 감시가 한 번 돈다', () => {
    const s = mk();
    movePieceToTrash(s, 'g1', 'a', { now: T0 - 20 * DAY });
    moveGroupToTrash(s, 'g2', { now: T0 - DAY });
    movePresetsToTrash(s, 'SDImageGen', ['B'], { now: T0 - 20 * DAY });
    moveCharacterPresetsToTrash(s, ['K2'], { now: T0 - 20 * DAY, origin: { by: 'agent', tool: 'delete' } });
    const w = watchSaves(s);
    const r = expireProjectJsonTrashOnOpen(s, { isMirror: () => false, now: T0 });
    expect(r).toEqual({ piece: { removed: 1, stamped: 0 }, preset: { removed: 2, stamped: 0 } });
    expect(s.pieceTrash.map((t) => t.group)).toEqual(['g2']);
    expect(s.presetTrash).toEqual([]);
    expect(w.fired).toHaveBeenCalledTimes(2); // 두 배열 대입(각각 runInAction) — 자동 저장은 지연·묶음이라 한 번
    w.dispose();
  });

  test('읽기 전용 미러면 아무것도 하지 않는다', () => {
    const s = mk();
    movePieceToTrash(s, 'g1', 'a', { now: T0 - 20 * DAY });
    moveCharacterPresetsToTrash(s, ['K2'], { now: T0 - 20 * DAY });
    const pieceRef = s.pieceTrash;
    const presetRef = s.presetTrash;
    const isMirror = jest.fn((n: string) => n === 'P');
    const w = watchSaves(s);
    expect(expireProjectJsonTrashOnOpen(s, { isMirror, now: T0 })).toBeUndefined();
    expect(isMirror).toHaveBeenCalledWith('P');
    expect(s.pieceTrash).toBe(pieceRef);
    expect(s.presetTrash).toBe(presetRef);
    expect(w.fired).not.toHaveBeenCalled();
    w.dispose();
  });

  test('세션이 없으면 undefined', () => {
    expect(expireProjectJsonTrashOnOpen(undefined, { isMirror: () => false })).toBeUndefined();
  });

  test('빠진 것도 적을 것도 없으면 대입이 없어 저장 감시가 돌지 않는다', () => {
    const s = mk();
    movePieceToTrash(s, 'g1', 'a', { now: T0 - DAY });
    moveCharacterPresetsToTrash(s, ['K2'], { now: T0 - DAY });
    const w = watchSaves(s);
    expect(expireProjectJsonTrashOnOpen(s, { isMirror: () => false, now: T0 })).toEqual({
      piece: { removed: 0, stamped: 0 },
      preset: { removed: 0, stamped: 0 },
    });
    expect(w.fired).not.toHaveBeenCalled();
    w.dispose();
    // 빈 휴지통도 같음
    const e = mk();
    const w2 = watchSaves(e);
    expireProjectJsonTrashOnOpen(e, { isMirror: () => false, now: T0 });
    expect(w2.fired).not.toHaveBeenCalled();
    w2.dispose();
  });
});

describe('되돌리기와의 관계 — 정리로 빠진 뒤 Ctrl+Z / Ctrl+Y(휴지통 창에서 영구 삭제한 뒤와 같은 결과)', () => {
  const later = () => Date.now() + 15 * DAY;

  test('조각 삭제: Ctrl+Z 는 예외 없이 실패 알림 + 그 기록 폐기, 조각은 만들어 내지 않음', async () => {
    const { service, toast } = harness();
    const s = mk();
    deletePieceRecorded(s, 'g1', 'b', { service });
    expect(expirePieceTrash(s, later()).removed).toBe(1);
    await expect(service.undo(s)).resolves.toBe(false);
    expect(toast).toHaveBeenLastCalledWith(expect.stringContaining('휴지통에 없는 항목'), 'error');
    expect(pieceNames(s, 'g1')).toEqual(['a', 'c']);
    expect(service.peekLabel(s, 'undo')).toBeUndefined();
    await expect(service.redo(s)).resolves.toBe(false); // 다시 실행할 것도 없음(예외 없음)
  });

  test('조각그룹 삭제: 같은 결과', async () => {
    const { service } = harness();
    const s = mk();
    deletePieceGroupRecorded(s, 'g2', { service });
    expirePieceTrash(s, later());
    await expect(service.undo(s)).resolves.toBe(false);
    expect(s.library.has('g2')).toBe(false);
  });

  test('조각: 되돌린 뒤 다시 실행한 항목은 새 시각이라 정리 기준이 다시 시작된다', async () => {
    const { service } = harness();
    const s = mk();
    deletePieceRecorded(s, 'g1', 'b', { service });
    await service.undo(s);
    await service.redo(s);
    expect(expirePieceTrash(s, Date.now() + DAY).removed).toBe(0);
    expect(s.pieceTrash).toHaveLength(1);
  });

  test('사전 세팅 삭제: Ctrl+Z 는 종전처럼 되살리고 오류 없음, Ctrl+Y 는 다시 휴지통', async () => {
    const { service } = harness();
    const s = mk();
    const [b] = deletePresetsRecorded(s, 'SDImageGen', ['B'], { service }).items;
    expect(expirePresetTrash(s, later()).removed).toBe(1);
    await expect(service.undo(s)).resolves.toBe(true);
    expect(presetNames(s)).toEqual(['A', 'B', 'C']);
    expect(s.presetTrash).toEqual([]);
    await expect(service.redo(s)).resolves.toBe(true);
    expect(presetNames(s)).toEqual(['A', 'C']);
    expect(s.presetTrash.map((t) => t.id)).toEqual([b.id]);
  });

  test('캐릭터 프리셋 삭제: Ctrl+Z 는 되살리고 확인 창 없음, Ctrl+Y 는 다시 휴지통', async () => {
    const { service, confirm } = harness();
    const s = mk();
    const [k2] = deleteCharacterPresetsRecorded(s, ['K2'], { service, origin: { by: 'agent', tool: 'delete' } }).items;
    expect(expirePresetTrash(s, later()).removed).toBe(1);
    await expect(service.undo(s)).resolves.toBe(true);
    expect(confirm).not.toHaveBeenCalled();
    expect(Array.from(s.characterPresets.keys())).toEqual(['K1', 'K2', 'K3']);
    expect(s.presetTrash).toEqual([]);
    await expect(service.redo(s)).resolves.toBe(true);
    expect(Array.from(s.characterPresets.keys())).toEqual(['K1', 'K3']);
    expect(s.presetTrash.map((t) => t.id)).toEqual([k2.id]);
    expect(s.presetTrash[0].agent?.byAgent).toBe(true);
  });
});
