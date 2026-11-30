// AI 에이전트 A4 파트 3 — 화면에서 떼어 낸 씬 목록 계산(models/sceneArrange.ts)·이름 규칙(models/nameRules.ts)의 단위 테스트와,
// 화면이 그 함수를 부른다는 소스 확인(comboSlotOps.test.ts 와 같은 방식). 화면의 결과가 옮기기 전과 같은지(처음 값·정렬 결과)도 본다.
import fs from 'fs';
import path from 'path';
import {
  checkInpaintSceneRename,
  compareSceneNames,
  movedOrder,
  nameSortMoves,
  newGenerationSceneJSON,
  newSceneResolutionFields,
  sameSceneFolderName,
} from '../sceneArrange';
import * as nameRules from '../nameRules';

const ROOT = path.join(__dirname, '..', '..');
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf-8').replace(/\r\n/g, '\n');

describe('새 생성 씬의 처음 값(SceneQueueControl.addScene 에서 옮김)', () => {
  test('기본 해상도 — 없으면 portrait, custom 일 때만 너비·높이', () => {
    expect(newSceneResolutionFields(undefined)).toEqual({ resolution: 'portrait', resolutionWidth: undefined, resolutionHeight: undefined });
    expect(newSceneResolutionFields({ resolution: 'landscape', width: 1, height: 2 })).toEqual({
      resolution: 'landscape',
      resolutionWidth: undefined,
      resolutionHeight: undefined,
    });
    expect(newSceneResolutionFields({ resolution: 'custom', width: 640, height: 960 })).toEqual({
      resolution: 'custom',
      resolutionWidth: 640,
      resolutionHeight: 960,
    });
  });

  test('JSON — 옮기기 전 화면이 만들던 것과 글자 하나까지 같다(빈 조각 하나·켬·이미지 칸 빈 값)', () => {
    const res = newSceneResolutionFields({ resolution: 'custom', width: 640, height: 960 });
    expect(newGenerationSceneJSON('새 씬', res, 'id-1')).toEqual({
      type: 'scene',
      name: '새 씬',
      resolution: 'custom',
      resolutionWidth: 640,
      resolutionHeight: 960,
      slots: [[{ id: 'id-1', prompt: '', characterPrompts: [], enabled: true }]],
      mains: [],
      imageMap: [],
      meta: {},
      round: undefined,
      game: undefined,
    });
  });
});

describe('순서', () => {
  test('movedOrder = Session.moveScene 과 같은 뜻(빼고 그 자리에, 범위 밖이면 끝), 원본 불변', () => {
    const list = ['a', 'b', 'c', 'd'];
    expect(movedOrder(list, 'd', 0)).toEqual(['d', 'a', 'b', 'c']);
    expect(movedOrder(list, 'a', 3)).toEqual(['b', 'c', 'd', 'a']);
    expect(movedOrder(list, 'a', 99)).toEqual(['b', 'c', 'd', 'a']);
    expect(movedOrder(list, 'c', 1)).toEqual(['a', 'c', 'b', 'd']);
    expect(list).toEqual(['a', 'b', 'c', 'd']);
  });

  test('이름순 이동 목록 — 전부 고르면 이름순(localeCompare), 옮기기 전 화면의 계산과 같다', () => {
    const objs = ['씬10', 'b', 'A', '씬2', 'a'].map((name) => ({ name }));
    // 옮기기 전 BatchProcessService 의 계산(글자 그대로)
    const legacy = (all: { name: string }[], selected: { name: string }[]) => {
      const selectedSet = new Set(selected.map((s) => s.name));
      const selectedSorted = [...selected].sort((a, b) => a.name.localeCompare(b.name));
      const indices = all.map((s, i) => (selectedSet.has(s.name) ? i : -1)).filter((i) => i !== -1);
      return indices.map((index, i) => ({ scene: selectedSorted[i], index }));
    };
    expect(nameSortMoves(objs, objs)).toEqual(legacy(objs, objs));
    const partial = [objs[0], objs[3]];
    expect(nameSortMoves(objs, partial)).toEqual(legacy(objs, partial));
    let order = objs;
    for (const m of nameSortMoves(objs, objs)) order = movedOrder(order, m.scene, m.index);
    expect(order.map((o) => o.name)).toEqual([...objs.map((o) => o.name)].sort(compareSceneNames));
  });
});

describe('이름', () => {
  test('폴더 이름 비교 — 대소문자·끝의 점/공백 무시(trashSlotCompareKey)', () => {
    expect(sameSceneFolderName('Scene', 'scene')).toBe(true);
    expect(sameSceneFolderName('S.', 's')).toBe(true);
    expect(sameSceneFolderName('S ', 'S')).toBe(true);
    expect(sameSceneFolderName('S1', 'S2')).toBe(false);
  });

  test('변형 씬 이름 확정 검사(deleteFlowRules 에서 옮김 — 다시 내보내기가 같은 함수)', () => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const reexport = require('../deleteFlowRules').checkInpaintSceneRename;
    expect(reexport).toBe(checkInpaintSceneRename);
    const exists = (n: string) => n === 'B';
    expect(checkInpaintSceneRename('A', 'A ', exists)).toEqual({ kind: 'unchanged' });
    expect(checkInpaintSceneRename('A', 'B', exists).kind).toBe('duplicate');
    expect(checkInpaintSceneRename('A', '.x', exists).kind).toBe('invalid');
    expect(checkInpaintSceneRename('A', 'C  ', exists)).toEqual({ kind: 'ok', name: 'C' });
  });

  test('nameInput 은 nameRules 의 함수를 그대로 다시 내보낸다(화면 import 는 그대로)', () => {
    jest.isolateModules(() => {
      jest.doMock('../appStateRef', () => ({ getAppState: () => ({}) }));
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const ni = require('../nameInput');
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const nr = require('../nameRules');
      for (const k of ['validateName', 'validateNameLines', 'splitNameLines', 'NAME_INPUT_TEXT', 'NAME_KIND_LABEL', 'josaIGa', 'josaEulReul']) {
        expect({ k, same: ni[k] === nr[k] }).toEqual({ k, same: true });
      }
    });
    expect(nameRules.validateName('a:b', { kind: 'scene', pathSafe: true })).toContain('쓸 수 없는 글자');
  });
});

describe('화면이 같은 함수를 부른다(소스 확인 — 화면 안에 규칙을 따로 쓰지 않음)', () => {
  test('SceneQueueControl.addScene — 새 씬 처음 값은 sceneArrange 의 두 함수', () => {
    const src = read('componenets/SceneQueueControl.tsx');
    const body = src.slice(src.indexOf('const addScene = () =>'), src.indexOf('const getImage = async'));
    expect(body).toContain('const defResFields = newSceneResolutionFields(curSession.newSceneResolution);');
    expect(body).toContain('Scene.fromJSON(newGenerationSceneJSON(name, defResFields, v4()))');
    // 변형 씬도 같은 해상도 칸
    expect(body.split('...defResFields').length - 1).toBe(1);
    expect(body).not.toMatch(/defRes\?\.resolution/);
    expect(src).toContain("import { newGenerationSceneJSON, newSceneResolutionFields } from '../models/sceneArrange';");
  });

  test('BatchProcessService 「씬 이름순 정렬」 — 이동 목록은 nameSortMoves, 적용은 Session.moveScene 반복(1항목)', () => {
    const src = read('models/BatchProcessService.ts');
    const body = src.slice(src.indexOf("value === 'sortScenes'"), src.indexOf("appState.pushMessage('씬 정렬 완료')"));
    expect(body).toContain('const moves = nameSortMoves(allScenes, selected);');
    expect(body).toContain('sortSession.moveScene(m.scene, m.index);');
    expect(body).toContain('recordSceneOrder(sortSession, type, UNDO_TEXT.sceneSortByName');
    expect(body).not.toContain('localeCompare');
  });

  test('InPaintEditor 는 deleteFlowRules 의 checkInpaintSceneRename 을 그대로 부른다(본문은 sceneArrange)', () => {
    expect(read('componenets/InPaintEditor.tsx')).toContain('const check = checkInpaintSceneRename(oldName, typed, (n) =>');
    expect(read('models/deleteFlowRules.ts')).toContain("export { checkInpaintSceneRename } from './sceneArrange';");
  });
});
