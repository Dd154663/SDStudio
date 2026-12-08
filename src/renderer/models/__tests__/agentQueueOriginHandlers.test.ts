/**
 * 예약 핸들러의 출처 전달(묶음 4 기반) — 생성·변형 핸들러는 출처를 받으면 TaskParam.origin 으로 넘기고,
 * 받지 않으면(사람) TaskParam 에 origin 키를 두지 않는다(작업 모양 종전 그대로).
 */
const addTask = jest.fn(async (_param: any, _samples: number) => {});

jest.mock('..', () => ({
  workFlowService: { buildPreset: jest.fn() },
  imageService: {
    fetchVibeImage: jest.fn(async () => 'data:image/png;base64,FETCHED'),
    getOutputDir: jest.fn(() => 'outs/project/scene'),
  },
  promptService: { parseWord: jest.fn() },
  taskQueueService: { addTask },
}));
jest.mock('../ImageService', () => ({
  dataUriToBase64: jest.fn((d: string) => d.split(',')[1]),
}));

import { WFWorkFlow } from '../workflows/WorkFlow';
import { SDI2IDef, SDImageGenDef, SDInpaintDef } from '../workflows/SDWorkFlow';

const session = { name: 'project', selectedWorkflow: undefined } as any;

beforeEach(() => {
  addTask.mockClear();
  // 메인 사전 세팅 없는 세션이라 변형 샘플링이 경고를 낸다(이 테스트의 관심 밖)
  jest.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => jest.restoreAllMocks());

test('이미지생성 핸들러: 출처를 주면 TaskParam.origin, 안 주면 키 없음', async () => {
  const scene = { name: 'scene', type: 'scene' } as any;
  const prompt = { type: 'text', text: 'p' } as any;
  await SDImageGenDef.handler(session, scene, prompt, [], {}, {}, 1);
  await SDImageGenDef.handler(session, scene, prompt, [], {}, {}, 1, undefined, undefined, undefined, undefined, 'agent');
  expect(addTask.mock.calls[0][0]).not.toHaveProperty('origin');
  expect(addTask.mock.calls[1][0].origin).toBe('agent');
});

test('변형 핸들러(I2I·인페인트): 출처를 주면 TaskParam.origin, 안 주면 키 없음', async () => {
  const scene = { name: 'scene', type: 'inpaint' } as any;
  for (const def of [SDI2IDef, SDInpaintDef]) {
    addTask.mockClear();
    const preset = new WFWorkFlow(def).buildPreset();
    Object.assign(preset, { image: 'RAWIMAGE', mask: '' });
    await def.handler(session, scene, { type: 'text', text: '' } as any, [], preset, undefined, 1);
    await def.handler(
      session, scene, { type: 'text', text: '' } as any, [], preset, undefined, 1,
      undefined, undefined, undefined, undefined, 'agent',
    );
    expect(addTask.mock.calls[0][0]).not.toHaveProperty('origin');
    expect(addTask.mock.calls[1][0].origin).toBe('agent');
  }
});
