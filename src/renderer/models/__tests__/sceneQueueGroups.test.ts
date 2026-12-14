/**
 * 예약 그룹(2026-12-14, models/sceneQueueGroups.ts): 저장 형식이 프로젝트 파일(씬 메타)이라 지켜야 할 것만 본다.
 * 묶은 것이 씬 JSON 을 거쳐도 남는가, 한 씬은 그룹 하나에만 들고 시드 그룹과 서로 건드리지 않는가.
 */
jest.mock('../../models', () => ({ workFlowService: { presetFromJSON: jest.fn() } }));

import { Scene, Session } from '../types';
import {
  assignScenesToQueueGroup,
  createSceneQueueGroup,
  listSceneQueueGroups,
  removeScenesFromQueueGroups,
} from '../sceneQueueGroups';
import { createSceneSeedGroup, listSceneSeedGroups } from '../sceneSeedGroups';

function makeSession(names: string[]): Session {
  const session = new Session();
  for (const name of names) {
    const scene = new Scene();
    scene.name = name;
    session.addScene(scene);
  }
  return session;
}

test('묶은 그룹은 씬 JSON 을 거쳐도 남고, 이름을 바꾼 씬도 그대로 들어 있다', () => {
  const session = makeSession(['a', 'b', 'c']);
  const [a, b] = session.getScenes('scene');
  expect(createSceneQueueGroup(session, [a, b])?.scenes).toEqual([a, b]);

  const next = makeSession([]);
  for (const scene of [a, b]) {
    const restored = Scene.fromJSON(JSON.parse(JSON.stringify(scene.toJSON())));
    restored.name = scene.name + '2';
    next.addScene(restored);
  }
  const groups = listSceneQueueGroups(next, 'scene');
  expect(groups.map((group) => group.scenes.map((scene) => scene.name))).toEqual([['a2', 'b2']]);
});

test('한 씬은 그룹 하나에만 들고, 시드 그룹과 서로 건드리지 않는다', () => {
  const session = makeSession(['a', 'b', 'c', 'd']);
  const [a, b, c, d] = session.getScenes('scene');
  createSceneSeedGroup(session, [a, b]);
  const first = createSceneQueueGroup(session, [a, b])!;
  createSceneQueueGroup(session, [c, d]);
  // c 를 첫 그룹으로 옮기면 둘째 그룹에는 d 만 남는다
  expect(assignScenesToQueueGroup(session, [c], first.id)).toBe(true);
  expect(listSceneQueueGroups(session, 'scene').map((group) => group.scenes)).toEqual([[a, b, c], [d]]);
  expect(removeScenesFromQueueGroups([a, b, c, d])).toBe(4);
  expect(listSceneQueueGroups(session, 'scene')).toEqual([]);
  expect(listSceneSeedGroups(session, 'scene')[0].scenes).toEqual([a, b]);
});
