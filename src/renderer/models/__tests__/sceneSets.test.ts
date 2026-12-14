/**
 * 씬 묶음(2026-12-14, models/sceneSets.ts): 저장 형식이 프로젝트 파일(씬 메타)이라 지켜야 할 것만 본다.
 * 저장했다가 다시 읽어도 남는가, 같은 이름으로 다시 저장하면 정확히 그 씬들만 남는가.
 */
jest.mock('../../models', () => ({ workFlowService: { presetFromJSON: jest.fn() } }));

import { Scene, Session } from '../types';
import { deleteSceneSet, listSceneSets, saveSceneSet, scenesOfSceneSet } from '../sceneSets';

function makeSession(names: string[]): Session {
  const session = new Session();
  for (const name of names) {
    const scene = new Scene();
    scene.name = name;
    session.addScene(scene);
  }
  return session;
}

test('저장한 묶음은 씬 JSON 을 거쳐도 남고, 이름을 바꾼 씬도 그대로 들어 있다', () => {
  const session = makeSession(['a', 'b', 'c']);
  const [a, b] = session.getScenes('scene');
  expect(saveSceneSet(session, 'scene', '  앞   묶음 ', [a, b])).toBe(2);

  const restored = Scene.fromJSON(JSON.parse(JSON.stringify(a.toJSON())));
  restored.name = 'a2';
  const next = makeSession([]);
  next.addScene(restored);
  expect(listSceneSets(next, 'scene')).toEqual([{ name: '앞 묶음', scenes: [restored] }]);
});

test('같은 이름으로 다시 저장하면 그 씬들만 남고, 지우면 다른 묶음은 그대로', () => {
  const session = makeSession(['a', 'b', 'c']);
  const [a, b, c] = session.getScenes('scene');
  saveSceneSet(session, 'scene', '하나', [a, b]);
  saveSceneSet(session, 'scene', '둘', [b, c]);
  saveSceneSet(session, 'scene', '하나', [c]);
  expect(scenesOfSceneSet(session, 'scene', '하나')).toEqual([c]);
  expect(deleteSceneSet(session, 'scene', '하나')).toBe(1);
  expect(scenesOfSceneSet(session, 'scene', '둘')).toEqual([b, c]);
  expect(listSceneSets(session, 'inpaint')).toEqual([]);
});
