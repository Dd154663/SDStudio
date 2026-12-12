/**
 * 사전 세팅·로컬 캐릭터 프리셋 휴지통(2026-12-12 — presetTrash.ts·presetTrashFormat.ts·presetTrashUndo.ts).
 *  - 직렬화: 빈 휴지통은 키 없음, 깨진 항목은 버림(열기를 막지 않음), 왕복, 에이전트 표시
 *  - 옮기기: 자리·선택 재설정·마지막 하나 금지·없는 이름, 넣은 주체(사람 = 표시 없음, 에이전트 = 표시)
 *  - 캐릭터 프리셋: 적용 해제를 모든 작업 종류에서(작업 종류별 개수), 수동·다른 프리셋 항목 유지
 *  - 복원: 원래 자리, 이름 겹침(정책 없음 = 무변경 + 목록 / rename = 「X1」 / skip = 남김), presetFromJSON null = 실패·남김,
 *    캐릭터 프리셋은 적용 상태를 되살리지 않음
 *  - 영구 삭제·비우기(거르기)·목록(거르기·최근 순)
 *  - 되돌리기 조건 1~4: Ctrl+Z = 종전과 같이 되살리고 그 항목만 휴지통에서 빠짐 / Ctrl+Y = 다시 휴지통 / 무관한 기록의 되돌림은
 *    휴지통을 건드리지 않음 / 휴지통 창에서 복원·영구 삭제한 뒤 Ctrl+Z = 오류 없이 기존 충돌 규칙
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

import { WFWorkFlow } from '../workflows/WorkFlow';
import { SDImageGenDef, SDImageGenEasyDef } from '../workflows/SDWorkFlow';
import { CharacterPreset, Session } from '../types';
import { UNDO_TEXT, UndoService } from '../undoService';
import { flushSceneFieldEdit } from '../sceneFieldUndo';
import { editPresetList, renamePresetRecorded, resetPresetUndoState } from '../presetUndo';
import {
  countPresetTrash,
  emptyPresetTrash,
  getPresetTrashItem,
  listPresetTrash,
  moveCharacterPresetsToTrash,
  movePresetsToTrash,
  planPresetTrashRestore,
  purgePresetTrashItems,
  releaseAppliedCharacterPresets,
  restoreFromPresetTrash,
  PRESET_TRASH_TEXT,
} from '../presetTrash';
import { parsePresetTrash } from '../presetTrashFormat';
import { deleteCharacterPresetsRecorded, deletePresetsRecorded } from '../presetTrashUndo';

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

function cp(name: string, prompt = `${name} prompt`) {
  const c = new CharacterPreset();
  c.name = name;
  c.characterPrompt = prompt;
  return c;
}

function mk(...names: string[]) {
  const s = new Session();
  s.name = 'P';
  s.presets.set('SDImageGen', names.map((n) => makePreset(n)));
  s.presets.set('SDImageGenEasy', [makePreset('E1', easyWf), makePreset('E2', easyWf)]);
  s.presetShareds.set('SDImageGen', sdWf.buildShared());
  s.presetShareds.set('SDImageGenEasy', easyWf.buildShared());
  s.selectedWorkflow = { workflowType: 'SDImageGen', presetName: names[0] };
  for (const c of [cp('K1'), cp('K2'), cp('K3')]) s.characterPresets.set(c.name, c);
  return s;
}

const list = (s: Session, type = 'SDImageGen') => (s.presets.get(type) ?? []).map((p: any) => p.name);
const chars = (s: Session) => Array.from(s.characterPresets.keys());

/** 공용 설정에 캐릭터 프리셋 적용 항목을 붙인다(fromPreset 태그) */
function applyTo(s: Session, type: string, name: string) {
  const sh = s.presetShareds.get(type);
  sh.characterPrompts = [...(sh.characterPrompts ?? []), { prompt: `${name} cp`, uc: '', fromPreset: name }];
  sh.vibes = [...(sh.vibes ?? []), { path: `${name}.png`, info: 1, strength: 0.6, fromPreset: name }];
  sh._appliedPresetName = name;
}

describe('직렬화', () => {
  test('빈 휴지통은 presetTrash 키를 쓰지 않는다(종전 JSON 과 같음)', () => {
    const s = mk('A', 'B');
    const out = JSON.parse(JSON.stringify(s.toJSON()));
    expect('presetTrash' in out).toBe(false);
  });

  test('항목이 있으면 쓰고, 왕복해도 같다(에이전트 표시 포함)', () => {
    const s = mk('A', 'B', 'C');
    movePresetsToTrash(s, 'SDImageGen', ['B'], { now: 5 });
    moveCharacterPresetsToTrash(s, ['K2'], { now: 6, origin: { by: 'agent', tool: 'delete' } });
    const json = JSON.parse(JSON.stringify(s.toJSON()));
    expect(json.presetTrash).toHaveLength(2);
    const back = Session.fromJSON(json);
    expect(back.presetTrash).toEqual(s.presetTrash);
    expect(JSON.stringify(back.toJSON())).toBe(JSON.stringify(s.toJSON()));
    expect(back.presetTrash[1].agent).toEqual({ at: 6, byAgent: true, tool: 'delete' });
    expect(back.presetTrash[0].agent).toBeUndefined();
  });

  test('깨진 항목은 버리고 나머지만(열기를 막지 않음), 같은 id 는 앞의 것만', () => {
    const good = { id: 'a', kind: 'preset', name: 'A', workflowType: 'SDImageGen', index: 1, deletedAt: 3, data: { type: 'SDImageGen' } };
    const items = parsePresetTrash([
      null,
      'x',
      good,
      { ...good, name: 'dup' },
      { id: 'b', kind: 'preset', name: 'B', index: 0, deletedAt: 1, data: {} }, // workflowType 없음
      { id: 'c', kind: 'other', name: 'C', data: {} },
      { id: 'd', kind: 'characterPreset', name: 'D', data: [] }, // data 가 배열
      { id: '', kind: 'characterPreset', name: 'E', data: {} },
      { id: 'f', kind: 'characterPreset', name: 'F', index: -1, deletedAt: 'x', data: { name: 'F' }, agent: { at: 'bad' } },
      { id: 'g', kind: 'characterPreset', name: 'G', data: {}, agent: { at: 9 } }, // byAgent 없음 = 사람
    ]);
    expect(items.map((i) => i.id)).toEqual(['a', 'f', 'g']);
    expect(items[0].name).toBe('A');
    expect(items[1].index).toBe(Number.MAX_SAFE_INTEGER);
    expect(items[1].deletedAt).toBe(0);
    expect(items[1].agent).toBeUndefined();
    expect(items[2].agent).toBeUndefined();
    expect(parsePresetTrash(undefined)).toEqual([]);
    expect(parsePresetTrash({})).toEqual([]);
    // 세션 열기도 막지 않는다
    const s = Session.fromJSON({ ...mk('A').toJSON(), presetTrash: 'broken' as any });
    expect(s.presetTrash).toEqual([]);
  });
});

describe('사전 세팅 옮기기', () => {
  test('자리·내용·deletedAt 을 담고 목록에서 뺀다, 사람이 넣으면 표시 없음', () => {
    const s = mk('A', 'B', 'C');
    const r = movePresetsToTrash(s, 'SDImageGen', ['B'], { now: 77 });
    expect(r.items).toHaveLength(1);
    expect(r.missing).toEqual([]);
    expect(list(s)).toEqual(['A', 'C']);
    const it = s.presetTrash[0];
    expect(it).toMatchObject({ kind: 'preset', name: 'B', workflowType: 'SDImageGen', index: 1, deletedAt: 77 });
    expect((it.data as any).name).toBe('B');
    expect(it.agent).toBeUndefined();
  });

  test('지금 고른 것을 지우면 선택이 남은 첫 사전 세팅으로', () => {
    const s = mk('A', 'B', 'C');
    movePresetsToTrash(s, 'SDImageGen', ['A']);
    expect(s.selectedWorkflow).toEqual({ workflowType: 'SDImageGen', presetName: 'B' });
    movePresetsToTrash(s, 'SDImageGen', ['C']);
    expect(s.selectedWorkflow).toEqual({ workflowType: 'SDImageGen', presetName: 'B' });
  });

  test('마지막 하나 금지 — 지우면 0개가 되는 요청은 하나도 옮기지 않는다(종류마다)', () => {
    const s = mk('A', 'B');
    const r = movePresetsToTrash(s, 'SDImageGen', ['A', 'B']);
    expect(r.refused).toBe(PRESET_TRASH_TEXT.lastPreset);
    expect(r.items).toEqual([]);
    expect(list(s)).toEqual(['A', 'B']);
    expect(s.presetTrash).toEqual([]);
    movePresetsToTrash(s, 'SDImageGen', ['A']);
    expect(movePresetsToTrash(s, 'SDImageGen', ['B']).refused).toBe(PRESET_TRASH_TEXT.lastPreset);
    // 다른 작업 종류는 따로 센다
    expect(movePresetsToTrash(s, 'SDImageGenEasy', ['E1']).items).toHaveLength(1);
  });

  test('없는 이름은 missing, 에이전트가 넣으면 표시', () => {
    const s = mk('A', 'B', 'C');
    const r = movePresetsToTrash(s, 'SDImageGen', ['Z', 'B'], { now: 9, origin: { by: 'agent' } });
    expect(r.missing).toEqual(['Z']);
    expect(r.items.map((i) => i.name)).toEqual(['B']);
    expect(s.presetTrash[0].agent).toEqual({ at: 9, byAgent: true });
  });
});

describe('캐릭터 프리셋 옮기기 + 적용 해제', () => {
  test('모든 작업 종류의 공용 설정에서 그 이름의 적용만 풀고(작업 종류별 개수), 자리를 담는다', () => {
    const s = mk('A', 'B');
    applyTo(s, 'SDImageGen', 'K2');
    applyTo(s, 'SDImageGenEasy', 'K2');
    applyTo(s, 'SDImageGenEasy', 'K1');
    const manual = { prompt: 'manual', uc: '' };
    s.presetShareds.get('SDImageGen').characterPrompts.push(manual);
    const r = moveCharacterPresetsToTrash(s, ['K2']);
    expect(r.released).toEqual({ byWorkflow: { SDImageGen: 2, SDImageGenEasy: 2 }, total: 4 });
    expect(chars(s)).toEqual(['K1', 'K3']);
    expect(s.presetTrash[0]).toMatchObject({ kind: 'characterPreset', name: 'K2', index: 1 });
    const sd = s.presetShareds.get('SDImageGen');
    expect(sd.characterPrompts).toEqual([manual]);
    expect(sd.vibes).toEqual([]);
    expect(sd._appliedPresetName).toBe('');
    const easy = s.presetShareds.get('SDImageGenEasy');
    expect(easy.characterPrompts.map((c: any) => c.fromPreset)).toEqual(['K1']);
    // 마지막 적용 표시는 남은 적용 프리셋 중 마지막으로
    expect(easy._appliedPresetName).toBe('K1');
  });

  test('releaseAppliedCharacterPresets — 적용 없으면 0, 없는 이름은 옮기지도 풀지도 않음', () => {
    const s = mk('A');
    expect(releaseAppliedCharacterPresets(s, ['K1'])).toEqual({ byWorkflow: {}, total: 0 });
    applyTo(s, 'SDImageGen', 'ZZ');
    const r = moveCharacterPresetsToTrash(s, ['ZZ']);
    expect(r.missing).toEqual(['ZZ']);
    expect(r.released.total).toBe(0);
    expect(s.presetShareds.get('SDImageGen').characterPrompts).toHaveLength(1);
  });
});

describe('복원', () => {
  test('원래 자리로(넘치면 끝), 선택은 바꾸지 않는다', () => {
    const s = mk('A', 'B', 'C');
    const [c] = movePresetsToTrash(s, 'SDImageGen', ['C']).items;
    const [b] = movePresetsToTrash(s, 'SDImageGen', ['B']).items;
    const r = restoreFromPresetTrash(s, [b.id]);
    expect(r.applied).toBe(true);
    expect(r.entries).toEqual([
      { itemId: b.id, kind: 'preset', workflowType: 'SDImageGen', name: 'B', status: 'restored', as: 'B' },
    ]);
    expect(list(s)).toEqual(['A', 'B']);
    // C 의 index 2 — 지금 길이 2 → 끝
    restoreFromPresetTrash(s, [c.id]);
    expect(list(s)).toEqual(['A', 'B', 'C']);
    expect(s.presetTrash).toEqual([]);
    expect(s.selectedWorkflow?.presetName).toBe('A');
    // 되살린 것은 새 객체(작업 종류 정의로 다시 만듦)
    expect(s.presets.get('SDImageGen')![1].type).toBe('SDImageGen');
  });

  test('이름이 겹치면: 정책 없음 = 무변경 + 목록 / rename = 「X1」 / skip = 휴지통에 남김', () => {
    const s = mk('A', 'B', 'C');
    const [b] = movePresetsToTrash(s, 'SDImageGen', ['B']).items;
    s.addPreset(makePreset('B'));
    const plain = restoreFromPresetTrash(s, [b.id]);
    expect(plain.applied).toBe(false);
    expect(plain.conflicts).toEqual([{ itemId: b.id, kind: 'preset', workflowType: 'SDImageGen', name: 'B' }]);
    expect(s.presetTrash).toHaveLength(1);
    const skip = restoreFromPresetTrash(s, [b.id], 'skip');
    expect(skip.entries[0].status).toBe('skipped');
    expect(s.presetTrash).toHaveLength(1);
    const ren = restoreFromPresetTrash(s, [b.id], 'rename');
    expect(ren.entries[0]).toMatchObject({ status: 'renamed', name: 'B', as: 'B1' });
    expect(list(s)).toEqual(['A', 'B1', 'C', 'B']);
    expect(s.presetTrash).toEqual([]);
  });

  test('캐릭터 프리셋: 같은 이름 = uniqueCharacterPresetName 규칙, 적용 상태는 되살리지 않는다', () => {
    const s = mk('A');
    applyTo(s, 'SDImageGen', 'K1');
    const [k1] = moveCharacterPresetsToTrash(s, ['K1']).items;
    s.addCharacterPreset(cp('K1', 'other'));
    expect(planPresetTrashRestore(s, [k1.id])).toHaveLength(1);
    const r = restoreFromPresetTrash(s, [k1.id], 'rename');
    expect(r.entries[0]).toMatchObject({ kind: 'characterPreset', status: 'renamed', as: 'K11' });
    expect(chars(s)).toEqual(['K11', 'K2', 'K3', 'K1']);
    expect(s.characterPresets.get('K11')!.characterPrompt).toBe('K1 prompt');
    expect(s.presetShareds.get('SDImageGen').characterPrompts).toEqual([]);
  });

  test('같은 요청 안의 두 항목이 같은 이름이면 뒤의 것이 겹침', () => {
    const s = mk('A', 'B', 'C');
    const [b1] = movePresetsToTrash(s, 'SDImageGen', ['B']).items;
    s.addPreset(makePreset('B'));
    s.selectedWorkflow = { workflowType: 'SDImageGen', presetName: 'A' };
    const [b2] = movePresetsToTrash(s, 'SDImageGen', ['B']).items;
    expect(planPresetTrashRestore(s, [b1.id, b2.id]).map((c) => c.itemId)).toEqual([b2.id]);
    const r = restoreFromPresetTrash(s, [b1.id, b2.id], 'rename');
    expect(r.entries.map((e) => e.as)).toEqual(['B', 'B1']);
  });

  test('presetFromJSON 이 null(모르는 종류)이면 실패 사유와 함께 휴지통에 그대로', () => {
    const s = mk('A', 'B');
    const [b] = movePresetsToTrash(s, 'SDImageGen', ['B']).items;
    const r = restoreFromPresetTrash(s, [b.id], undefined, { presetFromJSON: () => null });
    expect(r.entries[0]).toMatchObject({ status: 'failed', reason: PRESET_TRASH_TEXT.unknownWorkflow('SDImageGen') });
    expect(s.presetTrash).toHaveLength(1);
    expect(list(s)).toEqual(['A']);
    // 기본 경로(workFlowService)도 null 이면 같다
    mockWF.presetFromJSON = () => null;
    expect(restoreFromPresetTrash(s, [b.id]).entries[0].status).toBe('failed');
  });

  test('휴지통에 없는 id = missing + failed', () => {
    const s = mk('A', 'B');
    const r = restoreFromPresetTrash(s, ['nope']);
    expect(r.missing).toEqual(['nope']);
    expect(r.entries[0]).toMatchObject({ itemId: 'nope', status: 'failed', reason: PRESET_TRASH_TEXT.notInTrash });
  });
});

describe('영구 삭제·비우기·목록', () => {
  test('목록 = 최근 순, kind·workflowType 거르기, 에이전트 표시', () => {
    const s = mk('A', 'B', 'C');
    movePresetsToTrash(s, 'SDImageGen', ['B'], { now: 1 });
    movePresetsToTrash(s, 'SDImageGenEasy', ['E1'], { now: 2 });
    moveCharacterPresetsToTrash(s, ['K1'], { now: 3, origin: { by: 'agent' } });
    expect(listPresetTrash(s).map((r) => r.name)).toEqual(['K1', 'E1', 'B']);
    expect(listPresetTrash(s, { kind: 'preset', workflowType: 'SDImageGen' }).map((r) => r.name)).toEqual(['B']);
    expect(listPresetTrash(s, { kind: 'characterPreset' })).toEqual([
      expect.objectContaining({ name: 'K1', byAgent: true }),
    ]);
    expect(countPresetTrash(s, { kind: 'preset' })).toBe(2);
    expect(getPresetTrashItem(s, s.presetTrash[0].id)?.name).toBe('B');
  });

  test('골라 영구 삭제·거른 비우기(다른 종류는 남음)', () => {
    const s = mk('A', 'B', 'C');
    movePresetsToTrash(s, 'SDImageGen', ['B', 'C']);
    moveCharacterPresetsToTrash(s, ['K1']);
    expect(purgePresetTrashItems(s, [s.presetTrash[0].id, 'nope'])).toBe(1);
    expect(emptyPresetTrash(s, { kind: 'preset', workflowType: 'SDImageGen' })).toBe(1);
    expect(s.presetTrash.map((t) => t.name)).toEqual(['K1']);
    expect(emptyPresetTrash(s)).toBe(1);
    expect(emptyPresetTrash(s)).toBe(0);
  });
});

describe('되돌리기 — 사전 세팅', () => {
  test('조건 1·2: Ctrl+Z = 같은 객체를 원래 자리·선택으로 + 그 항목만 휴지통에서 빠짐, Ctrl+Y = 다시 휴지통(같은 id)', async () => {
    const { service } = harness();
    const s = mk('A', 'B', 'C');
    const bObj = s.presets.get('SDImageGen')![1];
    movePresetsToTrash(s, 'SDImageGenEasy', ['E1']); // 기록 밖에서 먼저 들어온 항목
    s.selectedWorkflow = { workflowType: 'SDImageGen', presetName: 'B' };
    const r = deletePresetsRecorded(s, 'SDImageGen', ['B'], { service });
    expect(list(s)).toEqual(['A', 'C']);
    expect(s.selectedWorkflow?.presetName).toBe('A');
    expect(s.presetTrash.map((t) => t.name)).toEqual(['E1', 'B']);
    expect(service.entries(s).past.map((e) => e.label)).toEqual([UNDO_TEXT.presetRemove(['B'])]);
    await service.undo(s);
    expect(list(s)).toEqual(['A', 'B', 'C']);
    expect(s.presets.get('SDImageGen')![1]).toBe(bObj);
    expect(s.selectedWorkflow?.presetName).toBe('B');
    expect(s.presetTrash.map((t) => t.name)).toEqual(['E1']);
    await service.redo(s);
    expect(list(s)).toEqual(['A', 'C']);
    expect(s.presetTrash.map((t) => t.id)).toEqual([s.presetTrash[0].id, r.items[0].id]);
    await service.undo(s);
    expect(list(s)).toEqual(['A', 'B', 'C']);
    expect(s.presetTrash.map((t) => t.name)).toEqual(['E1']);
  });

  test('afterMove 는 같은 기록 안(단건 삭제 화면의 선택 비우기)', async () => {
    const { service } = harness();
    const s = mk('A', 'B', 'C');
    deletePresetsRecorded(s, 'SDImageGen', ['C'], {
      service,
      afterMove: () => {
        s.selectedWorkflow = { workflowType: 'SDImageGen', presetName: undefined };
      },
    });
    expect(service.entries(s).past).toHaveLength(1);
    await service.undo(s);
    expect(s.selectedWorkflow?.presetName).toBe('A');
  });

  test('마지막 하나 거절 = 기록 없음', () => {
    const { service } = harness();
    const s = mk('A');
    expect(deletePresetsRecorded(s, 'SDImageGen', ['A'], { service }).refused).toBe(PRESET_TRASH_TEXT.lastPreset);
    expect(service.entries(s).past).toHaveLength(0);
  });

  test('조건 3: 무관한 기록(이름 변경·추가)을 되돌려도 휴지통은 그대로', async () => {
    const { service } = harness();
    const s = mk('A', 'B', 'C');
    deletePresetsRecorded(s, 'SDImageGen', ['B'], { service });
    renamePresetRecorded(s, s.presets.get('SDImageGen')![0], 'A2', { service });
    editPresetList(s, UNDO_TEXT.presetAdd('D'), () => s.addPreset(makePreset('D')), { service });
    // 휴지통 창에서 한 일(기록 없음)
    const extra = movePresetsToTrash(s, 'SDImageGenEasy', ['E2']).items[0];
    const trashBefore = s.presetTrash.map((t) => t.id);
    await service.undo(s); // 추가 되돌림
    await service.undo(s); // 이름 변경 되돌림
    expect(list(s)).toEqual(['A', 'C']);
    expect(s.presetTrash.map((t) => t.id)).toEqual(trashBefore);
    expect(s.presetTrash.some((t) => t.id === extra.id)).toBe(true);
  });

  test('조건 4a: 휴지통 창에서 복원한 뒤 Ctrl+Z = 같은 이름이라 기존 규칙대로 실패(오류 알림, 예외 없음)', async () => {
    const { service, toast } = harness();
    const s = mk('A', 'B', 'C');
    const [b] = deletePresetsRecorded(s, 'SDImageGen', ['B'], { service }).items;
    restoreFromPresetTrash(s, [b.id]);
    expect(list(s)).toEqual(['A', 'B', 'C']);
    await expect(service.undo(s)).resolves.toBe(false);
    expect(toast).toHaveBeenLastCalledWith(UNDO_TEXT.undoFailed(UNDO_TEXT.presetNameTaken('B')), 'error');
    // 기록 밖에서 생긴 객체(휴지통에서 되살린 B)는 지우지 않고 뒤에 남긴다(applyPresetListDiff 의 종전 병합 규칙)
    expect(list(s)).toEqual(['A', 'C', 'B']);
    expect(s.presetTrash).toEqual([]);
  });

  test('조건 4b: 휴지통 창에서 영구 삭제한 뒤 Ctrl+Z = 종전처럼 되살아나고 오류 없음', async () => {
    const { service } = harness();
    const s = mk('A', 'B', 'C');
    const [b] = deletePresetsRecorded(s, 'SDImageGen', ['B'], { service }).items;
    purgePresetTrashItems(s, [b.id]);
    await expect(service.undo(s)).resolves.toBe(true);
    expect(list(s)).toEqual(['A', 'B', 'C']);
    expect(s.presetTrash).toEqual([]);
    // 다시 실행하면 다시 휴지통으로
    await service.redo(s);
    expect(s.presetTrash.map((t) => t.id)).toEqual([b.id]);
  });

  test('에이전트가 넣은 항목은 다시 실행해도 표시가 그대로', async () => {
    const { service } = harness();
    const s = mk('A', 'B', 'C');
    deletePresetsRecorded(s, 'SDImageGen', ['B'], { service, now: 50, origin: { by: 'agent', tool: 'delete' } });
    await service.undo(s);
    await service.redo(s);
    expect(s.presetTrash[0].agent).toEqual({ at: 50, byAgent: true, tool: 'delete' });
  });
});

describe('되돌리기 — 캐릭터 프리셋', () => {
  test('조건 1·2: Ctrl+Z = 프리셋과 모든 작업 종류의 적용 상태 + 그 항목만 휴지통에서, Ctrl+Y = 다시', async () => {
    const { service } = harness();
    const s = mk('A');
    applyTo(s, 'SDImageGen', 'K2');
    applyTo(s, 'SDImageGenEasy', 'K2');
    moveCharacterPresetsToTrash(s, ['K3']); // 기록 밖 항목
    const r = deleteCharacterPresetsRecorded(s, ['K2'], { service });
    expect(r.released.total).toBe(4);
    expect(chars(s)).toEqual(['K1']);
    expect(service.entries(s).past.map((e) => e.label)).toEqual([UNDO_TEXT.characterPresetRemove(['K2'])]);
    await service.undo(s);
    expect(chars(s)).toEqual(['K1', 'K2']);
    expect(s.presetShareds.get('SDImageGen').characterPrompts.map((c: any) => c.fromPreset)).toEqual(['K2']);
    expect(s.presetShareds.get('SDImageGenEasy')._appliedPresetName).toBe('K2');
    expect(s.presetTrash.map((t) => t.name)).toEqual(['K3']);
    await service.redo(s);
    expect(chars(s)).toEqual(['K1']);
    expect(s.presetTrash.map((t) => t.id)).toEqual([s.presetTrash[0].id, r.items[0].id]);
    expect(s.presetShareds.get('SDImageGenEasy').characterPrompts).toEqual([]);
  });

  test('조건 3: 무관한 캐릭터 기록을 되돌려도 휴지통은 그대로', async () => {
    const { service } = harness();
    const s = mk('A', 'B');
    deleteCharacterPresetsRecorded(s, ['K1'], { service });
    const { addCharacterPresetRecorded } = jest.requireActual('../presetUndo');
    addCharacterPresetRecorded(s, cp('N'), UNDO_TEXT.characterPresetAdd, { service });
    movePresetsToTrash(s, 'SDImageGen', ['B']); // 휴지통의 다른 항목(기록 없음)
    const ids = s.presetTrash.map((t) => t.id);
    await service.undo(s);
    expect(chars(s)).toEqual(['K2', 'K3']);
    expect(s.presetTrash.map((t) => t.id)).toEqual(ids);
  });

  test('조건 4: 휴지통 창에서 복원·영구 삭제한 뒤 Ctrl+Z = 오류 없이(겹침은 기존 D16 확인)', async () => {
    const { service, confirm } = harness();
    const s = mk('A');
    const [k1] = deleteCharacterPresetsRecorded(s, ['K1'], { service }).items;
    restoreFromPresetTrash(s, [k1.id]);
    await expect(service.undo(s)).resolves.toBe(true);
    expect(confirm).toHaveBeenCalledTimes(1); // 기록 밖 변경(복원)과 겹침 — 종전 규칙 그대로 확인
    expect(chars(s)).toEqual(['K1', 'K2', 'K3']);
    expect(s.presetTrash).toEqual([]);

    const t = harness();
    const s2 = mk('A');
    const [k2] = deleteCharacterPresetsRecorded(s2, ['K2'], { service: t.service }).items;
    purgePresetTrashItems(s2, [k2.id]);
    await expect(t.service.undo(s2)).resolves.toBe(true);
    expect(t.confirm).not.toHaveBeenCalled();
    expect(chars(s2)).toEqual(['K1', 'K2', 'K3']);
    expect(s2.presetTrash).toEqual([]);
  });
});
