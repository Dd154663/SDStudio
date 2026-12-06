// 생성 씬 내용 통째로 쓰기(scene_write)의 순수 계산 — 바뀌는가 판정·대입(id 다시 쓰기·enabled 원시값 보존)·작성 방식 검사 목록의 짝짓기.

import {
  applySceneContent,
  charactersWouldChange,
  nextSceneCharacters,
  nextSceneSlots,
  sceneContentChanges,
  sceneContentTextEdits,
  sceneContentUndoKeys,
  slotsWouldChange,
  applyVariantContent,
  seedValueOf,
  variantContentChanges,
  variantContentUndoKeys,
} from '../sceneContentWrite';
import type { SceneCharacterModeName, SceneCharacterSpec, SceneContentHolder, ScenePieceSpec, VariantContentHolder } from '../sceneContentWrite';
import type { SlotPieceInit, SlotPieceLike } from '../comboSlotOps';

type P = SlotPieceLike & { made?: boolean };

const ps = (prompt: string, extra: Partial<ScenePieceSpec> = {}): ScenePieceSpec => ({ prompt, characterPrompts: [], enabled: true, ...extra });
const live = (prompt: string, id: string, extra: Partial<P> = {}): P => ({ prompt, characterPrompts: [], id, ...extra });
const cs = (prompt: string, extra: Partial<SceneCharacterSpec> = {}): SceneCharacterSpec => ({
  prompt,
  uc: '',
  enabled: true,
  position: { x: 0.5, y: 0.5 },
  ...extra,
});

let seq = 0;
const makePiece = (init: SlotPieceInit): P => ({ ...init, id: `new-${++seq}`, made: true }) as P;
const newId = () => `cid-${++seq}`;
const modeOf = (s: SceneContentHolder): SceneCharacterModeName =>
  (['base', 'mix', 'scene'] as string[]).includes(s.sceneCharacterPromptMode ?? '')
    ? (s.sceneCharacterPromptMode as SceneCharacterModeName)
    : s.useSceneCharacterPrompts
      ? 'scene'
      : 'base';
const setMode = (s: SceneContentHolder, m: SceneCharacterModeName) => {
  s.sceneCharacterPromptMode = m;
  s.useSceneCharacterPrompts = m === 'scene';
};

beforeEach(() => {
  seq = 0;
});

describe('바뀌는가 판정', () => {
  test('조합: 재료(글·캐릭터 덧붙임·켬끔의 뜻·이름)만 본다, id 는 재료가 아님, 빈 조합은 빈 조각 하나', () => {
    const cur = [[live('a', 'x'), live('b', 'y', { enabled: undefined })]];
    expect(slotsWouldChange(cur, [[ps('a', { id: 'other' }), ps('b')]])).toBe(false);
    expect(slotsWouldChange(cur, [[ps('a'), ps('b', { enabled: false })]])).toBe(true);
    expect(slotsWouldChange(cur, [[ps('a'), ps('b', { name: '이름' })]])).toBe(true);
    expect(slotsWouldChange(cur, [[ps('a')], [ps('b')]])).toBe(true);
    expect(slotsWouldChange([], [[ps('')]])).toBe(false);
    expect(slotsWouldChange([[]], [])).toBe(false);
    expect(slotsWouldChange([[live('', 'x')]], [])).toBe(false);
  });

  test('씬 캐릭터: 번호마다 글·네거티브·켬끔의 뜻·위치, 준 id 가 그 번호의 id 와 다르면 바뀜', () => {
    const cur = [{ id: 'c1', prompt: 'girl', uc: 'bad', position: { x: 0.1, y: 0.2 } }];
    expect(charactersWouldChange(cur, [cs('girl', { uc: 'bad', position: { x: 0.1, y: 0.2 } })])).toBe(false);
    expect(charactersWouldChange(cur, [cs('girl', { uc: 'bad', position: { x: 0.1, y: 0.2 }, id: 'c1' })])).toBe(false);
    expect(charactersWouldChange(cur, [cs('girl', { uc: 'bad', position: { x: 0.1, y: 0.2 }, id: 'zz' })])).toBe(true);
    expect(charactersWouldChange(cur, [cs('girl', { uc: 'bad', position: { x: 0.1, y: 0.3 } })])).toBe(true);
    expect(charactersWouldChange(cur, [cs('girl', { uc: 'bad', position: { x: 0.1, y: 0.2 }, enabled: false })])).toBe(true);
    expect(charactersWouldChange(cur, [])).toBe(true);
    expect(charactersWouldChange(undefined, [])).toBe(false);
  });

  test('준 칸만, 실제로 바뀌는 칸만(필드 순서) — 캐릭터 방식은 지금 유효한 방식과 비교', () => {
    const scene: SceneContentHolder = { slots: [[live('a', 'x')]], sceneUC: 'u', sceneCharacterUC: '', useSceneCharacterPrompts: true };
    expect(sceneContentChanges(scene, {}, modeOf)).toEqual([]);
    expect(sceneContentChanges(scene, { sceneUC: 'u', sceneCharacterPromptMode: 'scene' }, modeOf)).toEqual([]);
    expect(
      sceneContentChanges(scene, { sceneCharacterPromptMode: 'mix', sceneUC: 'v', slots: [[ps('b')]], sceneCharacterPrompts: [cs('c')] }, modeOf),
    ).toEqual(['slots', 'sceneUC', 'sceneCharacterPrompts', 'sceneCharacterPromptMode']);
    expect(sceneContentUndoKeys(['sceneUC', 'sceneCharacterPromptMode'])).toEqual(['sceneUC', 'sceneCharacterPromptMode', 'useSceneCharacterPrompts']);
  });
});

describe('대입', () => {
  test('같은 id 의 살아 있는 조각은 그 객체에 값을 넣어 다시 쓰고, 한 객체는 한 번만, 나머지는 새 조각', () => {
    const a = live('a', 'x');
    const b = live('b', 'y');
    const next = nextSceneSlots([[a], [b]], [[ps('b2', { id: 'y' }), ps('dup', { id: 'y' })], [ps('n', { id: 'nope' }), ps('a2', { id: 'x', name: 'N' })]], makePiece);
    expect(next[0][0]).toBe(b);
    expect(b.prompt).toBe('b2');
    expect(next[0][1]).not.toBe(b);
    expect(next[0][1]).toMatchObject({ prompt: 'dup', made: true, id: 'new-1' });
    expect(next[1][0]).toMatchObject({ prompt: 'n', made: true, id: 'new-2' });
    expect(next[1][1]).toBe(a);
    expect(a).toMatchObject({ prompt: 'a2', name: 'N' });
  });

  test('다시 쓰는 조각의 enabled 는 뜻이 같으면 옛 원시값(undefined)을 그대로, 뜻이 다르면 새 값', () => {
    const a = live('a', 'x', { enabled: undefined });
    const b = live('b', 'y', { enabled: undefined });
    nextSceneSlots([[a, b]], [[ps('a', { id: 'x', enabled: true }), ps('b', { id: 'y', enabled: false })]], makePiece);
    expect('enabled' in a ? a.enabled : 'absent').toBeUndefined();
    expect(b.enabled).toBe(false);
  });

  test('씬 캐릭터: 같은 id 는 다른 키를 보존한 새 객체(enabled 원시값 보존), 나머지는 새 id, 배열은 새 배열', () => {
    const old = [{ id: 'c1', prompt: 'girl', uc: '', position: { x: 0, y: 0 }, fromPreset: 'p', order: 2 }];
    const out = nextSceneCharacters(old, [cs('boy', { id: 'c1', position: { x: 0.3, y: 0.4 } }), cs('new', { id: 'c1' })], newId);
    expect(out).not.toBe(old);
    expect(out[0]).not.toBe(old[0]);
    expect(out[0]).toEqual({ id: 'c1', prompt: 'boy', uc: '', position: { x: 0.3, y: 0.4 }, fromPreset: 'p', order: 2 });
    expect(out[1]).toEqual({ id: 'cid-1', prompt: 'new', uc: '', position: { x: 0.5, y: 0.5 }, enabled: true });
    expect(old[0].prompt).toBe('girl');
  });

  test('applySceneContent 는 준 fields 만 대입, 캐릭터 방식은 setMode(useSceneCharacterPrompts 함께)', () => {
    const scene: SceneContentHolder = { slots: [[live('a', 'x')]], sceneUC: 'u', sceneCharacterUC: 'cu', sceneCharacterPrompts: [] };
    const spec = { slots: [[ps('b')]], sceneUC: 'v', sceneCharacterUC: 'zz', sceneCharacterPromptMode: 'scene' as const };
    applySceneContent(scene, spec, ['sceneUC', 'sceneCharacterPromptMode'], { makePiece, newId, setMode });
    expect(scene).toMatchObject({ sceneUC: 'v', sceneCharacterUC: 'cu', sceneCharacterPromptMode: 'scene', useSceneCharacterPrompts: true });
    expect(scene.slots![0][0].prompt).toBe('a');
    applySceneContent(scene, spec, ['slots'], { makePiece, newId, setMode });
    expect(scene.slots![0][0]).toMatchObject({ prompt: 'b', made: true });
  });
});

describe('작성 방식 검사 목록', () => {
  test('조각 글: 같은 id → 같은 자리 → \'\' 로 짝짓고, 옛 조각 글과 같은 글(자리만 옮김)은 뺀다', () => {
    const scene: SceneContentHolder = { slots: [[live('a', 'x'), live('b', 'y')], [live('c', 'z', { characterPrompts: ['ch'] })]] };
    const spec = {
      slots: [
        [ps('b'), ps('a edited', { id: 'x' })],
        [ps('c2', { characterPrompts: ['ch', 'ch2'] }), ps('brand new')],
      ],
    };
    expect(sceneContentTextEdits('S', scene, spec, ['slots'])).toEqual([
      { field: 'S:조각(0,1)', before: 'a', after: 'a edited' },
      { field: 'S:조각(1,0)', before: 'c', after: 'c2' },
      { field: 'S:조각(1,0) 캐릭터 1', before: '', after: 'ch2' },
      { field: 'S:조각(1,1)', before: '', after: 'brand new' },
    ]);
    // fields 에 없으면(바뀌지 않는 칸) 넣지 않는다
    expect(sceneContentTextEdits('S', scene, spec, [])).toEqual([]);
  });

  test('네거티브 둘·씬 캐릭터 글/네거티브(같은 id → 같은 번호 → \'\'), 같은 글은 넣지 않음', () => {
    const scene: SceneContentHolder = {
      sceneUC: 'u',
      sceneCharacterUC: 'cu',
      sceneCharacterPrompts: [
        { id: 'c1', prompt: 'girl', uc: 'g-uc' },
        { id: 'c2', prompt: 'boy', uc: '' },
      ],
    };
    const spec = {
      sceneUC: 'u2',
      sceneCharacterUC: 'cu',
      sceneCharacterPrompts: [cs('boy hat', { id: 'c2' }), cs('girl', { uc: 'g-uc2' }), cs('cat')],
    };
    expect(sceneContentTextEdits('S', scene, spec, ['sceneUC', 'sceneCharacterUC', 'sceneCharacterPrompts'])).toEqual([
      { field: 'S:씬 네거티브', before: 'u', after: 'u2' },
      { field: 'S:캐릭터 0', before: 'boy', after: 'boy hat' },
      { field: 'S:캐릭터 1', before: 'boy', after: 'girl' },
      { field: 'S:캐릭터 1 네거티브', before: '', after: 'g-uc2' },
      { field: 'S:캐릭터 2', before: '', after: 'cat' },
    ]);
  });
});

describe('시드(2026-12-06) — 씬 전용 sceneSeed·변형 씬 preset.seed', () => {
  test('씬 전용 시드: 숫자가 아니면 빈 값(null)으로 보고 비교, null = undefined 대입, 되돌리기 칸은 sceneSeed', () => {
    const scene: SceneContentHolder = { slots: [] };
    expect(sceneContentChanges(scene, { sceneSeed: null }, modeOf)).toEqual([]);
    expect(sceneContentChanges(scene, { sceneSeed: 0 }, modeOf)).toEqual(['sceneSeed']);
    expect(sceneContentChanges({ ...scene, sceneSeed: 0 }, { sceneSeed: 0 }, modeOf)).toEqual([]);
    expect(sceneContentUndoKeys(['sceneSeed'])).toEqual(['sceneSeed']);
    applySceneContent(scene, { sceneSeed: 9 }, ['sceneSeed'], { makePiece, newId, setMode });
    expect(scene.sceneSeed).toBe(9);
    applySceneContent(scene, { sceneSeed: null }, ['sceneSeed'], { makePiece, newId, setMode });
    expect(scene.sceneSeed).toBeUndefined();
    expect(seedValueOf(undefined)).toBeNull();
    expect(seedValueOf(null)).toBeNull();
    expect(seedValueOf(3)).toBe(3);
  });

  test('변형 씬 preset.seed: 바뀌는가·대입(null = undefined)·되돌리기 칸 seed', () => {
    const holder: VariantContentHolder = { slots: [], preset: { prompt: 'p', seed: null } };
    expect(variantContentChanges(holder, { seed: null })).toEqual([]);
    expect(variantContentChanges(holder, { seed: 5 })).toEqual(['preset.seed']);
    expect(variantContentUndoKeys(['preset.seed'])).toEqual({ scene: [], preset: ['seed'] });
    const makers = { makePiece, newId, setStrengthNoise: () => undefined };
    applyVariantContent(holder, { seed: 5 }, ['preset.seed'], makers);
    expect(holder.preset!.seed).toBe(5);
    applyVariantContent(holder, { seed: null }, ['preset.seed'], makers);
    expect(holder.preset!.seed).toBeUndefined();
  });
});
