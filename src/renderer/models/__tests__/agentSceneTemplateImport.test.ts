// AI 에이전트 묶음 3 파트 3-8 — scene_arrange 의 add_from_template(씬 템플릿의 생성 씬을 끝에)을 실제 객체(Session·Scene)·실제 되돌리기 서비스·
// 실제 실행기 배선(agentWriteRuntime)으로 확인한다. 템플릿 불러오기(앱 쪽 sceneTemplateScenes)만 가짜 — 진짜 템플릿 Session 에서 사람 경로와 같은
// 씬 복사(sceneCopyForTemplateImport)로 사본 만들기 함수를 만든다. 휴지통 이동은 메모리 가짜(agentSceneArrange.test.ts 와 같은 방식).
//   · 번호(같은 호출의 앞 연산 뒤 목록 기준)·건너뛰기·대소문자만 다른 이름·이미지 없는 사본·템플릿 씬 그대로
//   · 다른 연산과 섞인 한 호출 = 되돌리기 1항목(새 씬은 휴지통행), 계획 모드 = 실행과 같은 목록·불변
//   · 거부(지정 아님·자신·불러오기 실패·변형 씬 목록)는 아무것도 바꾸지 않음

jest.mock('..', () => ({
  isMobile: false,
  backend: {
    lookupTag: async () => undefined,
    getConfig: async () => ({}),
    searchTags: async () => [],
    queryProjectLock: jest.fn(async () => ({ locked: true, mine: true })),
  },
  gameService: { getOutputs: () => [] },
  imageService: {},
  taskQueueService: {},
  promptService: {},
  globalPieceService: { library: new Map() },
  workFlowService: {},
  sessionService: {
    isMirror: jest.fn(() => false),
    flushAllNow: jest.fn(async () => {}),
    entries: new Map(),
  },
}));
jest.mock('../AppService', () => ({ appState: { curSession: undefined } }));
jest.mock('../ImageService', () => ({ dataUriToBase64: (d: string) => d.split(',')[1] }));
jest.mock('../appStateRef', () => ({ getAppState: () => ({ pushMessage: () => {} }) }));

import { PromptPiece, Scene, Session } from '../types';
import type { GenericScene } from '../types';
import { PromptService } from '../PromptService';
import { WorkFlowService, WorkFlowCategoryFlag as WFF } from '../workflows/WorkFlowService';
import { SDI2IDef, SDImageGenDef, SDImageGenEasyDef, SDInpaintDef, SDMirrorDef } from '../workflows/SDWorkFlow';
import { UndoService, UNDO_TEXT } from '../undoService';
import { flushSceneFieldEdit } from '../sceneFieldUndo';
import type { SceneStructureOps } from '../sceneStructureUndo';
import { sceneCopyForTemplateImport } from '../sceneTemplateCopy';
import { agentRuntimeDeps } from '../agent/agentRuntime';
import { agentWriteOps } from '../agent/agentWriteRuntime';
import { AGENT_ACTIONS, AgentReadDeps, runAgentTool } from '../agent/agentReadTools';
import { callEndpointAction } from '../agent/agentEndpoint';
import { FROM_TEMPLATE_INPAINT_REASON, SCENE_ARRANGE_DESCRIPTION } from '../agent/agentSceneArrange';
import { ALL_OR_NOTHING_HEAD } from '../agent/agentWriteShared';
import type { AgentSceneTemplateScenes } from '../agent/agentWriteShared';
import type { ActionKind, AgentWriteReadiness } from '../agent/agentActions';
import type { AgentPermissionMode } from '../agent/agentPermission';

const index = jest.requireMock('..');
const appStateMock = jest.requireMock('../AppService').appState;

const svc = new WorkFlowService();
svc.addWorkFlow(WFF.General, SDImageGenEasyDef);
svc.addWorkFlow(WFF.General, SDImageGenDef);
svc.addWorkFlow(WFF.I2I, SDInpaintDef);
svc.addWorkFlow(WFF.I2I, SDI2IDef);
svc.addWorkFlow(WFF.I2I, SDMirrorDef);
index.workFlowService = svc;
index.promptService = new PromptService();

const KINDS: ActionKind[] = ['read', 'edit'];
const okWrite: AgentWriteReadiness = { projectOpen: true, readOnlyMirror: false, lockMine: true, resourceBusy: false, editingScenes: [] };
const data = (r: any) => r.structuredContent as any;
const text = (r: any) => r.content?.[0]?.text as string;

function makeService() {
  return new UndoService({
    curSession: () => appStateMock.curSession,
    isMirror: () => false,
    toast: jest.fn(),
    now: () => 1000,
    confirm: async () => true,
  });
}

function fakeStructure() {
  const trash = new Map<string, GenericScene>();
  const ops: SceneStructureOps = {
    moveSceneToTrash: jest.fn(async (s: Session, sc: GenericScene) => {
      s.removeScene(sc.type, sc.name);
      trash.set(sc.name, sc);
      return sc.name;
    }),
    restoreScene: jest.fn(async (s: Session, slot: string) => {
      const sc = trash.get(slot)!;
      trash.delete(slot);
      s.addScene(sc);
      return sc;
    }),
    renameScene: jest.fn(async () => {}),
    renameInpaintScene: jest.fn(async () => true),
    getSceneBookmark: () => undefined,
    setSceneBookmark: jest.fn(async () => {}),
  };
  return { ops, trash };
}

const piece = (prompt: string, id: string) => PromptPiece.fromJSON({ prompt, characterPrompts: [], enabled: true, id } as any);

function genScene(name: string, prompt: string): Scene {
  const sc = new Scene();
  sc.name = name;
  sc.resolution = 'landscape';
  sc.slots = [[piece(prompt, `${name}-1`)]];
  sc.imageMap = [`${name}.png`];
  sc.mains = [`${name}.png`];
  return sc;
}

function makeSession(...sceneNames: string[]) {
  const s = new Session();
  s.name = '프로젝트';
  s.id = 'uuid-import';
  for (const n of sceneNames) s.addScene(genScene(n, n.toLowerCase()));
  appStateMock.curSession = s;
  return s;
}

function makeTemplate(name: string, ...sceneNames: string[]) {
  const t = new Session();
  t.name = name;
  for (const n of sceneNames) t.addScene(genScene(n, `tpl ${n}`));
  return t;
}

/** 앱 쪽 불러오기의 가짜 — 진짜 템플릿 Session 에서 사람 경로와 같은 씬 복사로 사본 만들기 함수를 만든다 */
function fakeLoader(templates: Record<string, Session>, refusals: Record<string, AgentSceneTemplateScenes> = {}) {
  return jest.fn(async (template: string): Promise<AgentSceneTemplateScenes> => {
    if (refusals[template]) return refusals[template];
    const t = templates[template];
    if (!t) return { ok: false, refusal: 'not-template' };
    return {
      ok: true,
      template,
      scenes: t.getScenes('scene').map((src) => ({ name: src.name, make: () => sceneCopyForTemplateImport(src) as any })),
      unreadable: 0,
    };
  });
}

function depsWith(service: UndoService, structureOps: SceneStructureOps, loader: ReturnType<typeof fakeLoader>): AgentReadDeps {
  return { ...agentRuntimeDeps(), writer: { ...agentWriteOps({ service, structureOps }), sceneTemplateScenes: loader } };
}

function call(deps: AgentReadDeps, args: unknown, mode: AgentPermissionMode = 'edit-auto') {
  return callEndpointAction(AGENT_ACTIONS, 'scene_arrange', args, { platform: 'desktop', deps, write: okWrite }, mode, KINDS);
}

async function listRev(deps: AgentReadDeps): Promise<string> {
  return data(await runAgentTool('scene_list', { type: 'scene', limit: 100 }, deps)).listRevision;
}

const names = (s: Session) => s.getScenes('scene').map((x) => x.name);

beforeEach(() => {
  index.sessionService.entries = new Map();
});
afterEach(() => flushSceneFieldEdit());

describe('scene_arrange 의 add_from_template', () => {
  test('설명 ≤ 600자(예산 테스트와 같은 상한), 스키마에 template·on_conflict', () => {
    expect(SCENE_ARRANGE_DESCRIPTION.length).toBeLessThanOrEqual(600);
    const def = AGENT_ACTIONS.find('scene_arrange')!;
    const item = (def.inputSchema as any).properties.ops.items.properties;
    expect(item.op.enum).toContain('add_from_template');
    // 2026-12-05 설명 다시 보기 — 겹칠 때의 두 값 풀이는 도구 설명에서 속성 설명으로 옮김
    expect({ type: item.on_conflict.type, enum: item.on_conflict.enum }).toEqual({ type: 'string', enum: ['number', 'skip'] });
    expect(item.on_conflict.description).toContain('number(기본)');
    expect(item.template.type).toBe('string');
  });

  test('기본 number: 같은 이름은 「이름_1」, 템플릿 순서로 맨 끝, 이미지 없는 사본, 템플릿 씬 그대로, 되돌리기 1항목(휴지통행)', async () => {
    const s = makeSession('C', 'A');
    const tpl = makeTemplate('T', 'A', 'X');
    const service = makeService();
    const { ops, trash } = fakeStructure();
    const loader = fakeLoader({ T: tpl });
    const deps = depsWith(service, ops, loader);
    const before = JSON.stringify(s.toJSON());
    const r = await call(deps, { list_revision: await listRev(deps), ops: [{ op: 'add_from_template', template: 'T' }] });
    expect(r.isError).toBeFalsy();
    expect(names(s)).toEqual(['C', 'A', 'A_1', 'X']);
    expect(data(r).ops).toEqual([
      { at: 0, op: 'add_from_template', template: 'T', added: ['A_1', 'X'], renamed: [{ from: 'A', to: 'A_1' }], skipped: [], changed: true },
    ]);
    const copy = s.scenes.get('A_1')!;
    expect(copy).not.toBe(tpl.scenes.get('A'));
    expect([copy.imageMap, copy.mains]).toEqual([[], []]);
    expect((copy as Scene).slots[0][0].prompt).toBe('tpl A');
    expect([tpl.scenes.get('A')!.name, tpl.scenes.get('A')!.imageMap]).toEqual(['A', ['A.png']]);
    expect(data(r).created.map((c: any) => c.name)).toEqual(['A_1', 'X']);
    const label = UNDO_TEXT.agentSceneTemplateImport('T', 2);
    expect(service.entries(s).past.map((e) => e.label)).toEqual([label]);
    expect(data(r).undo.label).toBe(label);
    await service.undo(s);
    expect(JSON.stringify(s.toJSON())).toBe(before);
    expect(Array.from(trash.keys()).sort()).toEqual(['A_1', 'X']);
  });

  test('skip: 같은 이름(대소문자만 달라도)은 넣지 않고 skipped 에, number 는 대소문자만 다른 이름에도 번호', async () => {
    const s = makeSession('c', 'A');
    const tpl = makeTemplate('T', 'C', 'A', 'Y');
    const { ops } = fakeStructure();
    const deps = depsWith(makeService(), ops, fakeLoader({ T: tpl }));
    let r = await call(deps, { list_revision: await listRev(deps), ops: [{ op: 'add_from_template', template: 'T', on_conflict: 'skip' }] });
    expect(r.isError).toBeFalsy();
    expect(names(s)).toEqual(['c', 'A', 'Y']);
    expect(data(r).ops[0]).toMatchObject({ added: ['Y'], renamed: [], skipped: ['C', 'A'] });
    r = await call(deps, { list_revision: await listRev(deps), ops: [{ op: 'add_from_template', template: 'T' }] });
    expect(names(s)).toEqual(['c', 'A', 'Y', 'C_1', 'A_1', 'Y_1']);
  });

  test('전부 건너뛰면 바뀐 것 없음 — 기록 없음', async () => {
    const s = makeSession('A');
    const service = makeService();
    const { ops } = fakeStructure();
    const deps = depsWith(service, ops, fakeLoader({ T: makeTemplate('T', 'A') }));
    const r = await call(deps, { list_revision: await listRev(deps), ops: [{ op: 'add_from_template', template: 'T', on_conflict: 'skip' }] });
    expect(r.isError).toBeFalsy();
    expect(data(r)).toMatchObject({ changedCount: 0, created: [] });
    expect(data(r).ops[0]).toMatchObject({ added: [], skipped: ['A'], changed: false });
    expect(names(s)).toEqual(['A']);
    expect(service.entries(s).past).toHaveLength(0);
  });

  test('번호는 같은 호출의 앞 연산 뒤 목록 기준, 다른 연산과 섞인 한 호출 = 되돌리기 1항목, 계획 모드 = 실행과 같은 목록·불변', async () => {
    const s = makeSession('A');
    const service = makeService();
    const { ops } = fakeStructure();
    const loader = fakeLoader({ T: makeTemplate('T', 'A', 'X') });
    const deps = depsWith(service, ops, loader);
    const before = JSON.stringify(s.toJSON());
    const args = {
      list_revision: await listRev(deps),
      ops: [
        { op: 'add', name: 'A_1' },
        { op: 'add_from_template', template: 'T' },
        { op: 'add_from_template', template: 'T' },
        { op: 'move', name: 'X', to: 'first' },
      ],
    };
    const plan = await call(deps, args, 'plan');
    expect(plan.isError).toBeFalsy();
    expect(JSON.stringify(s.toJSON())).toBe(before);
    expect(service.entries(s).past).toHaveLength(0);
    const r = await call(deps, args);
    expect(r.isError).toBeFalsy();
    expect(names(s)).toEqual(['X', 'A', 'A_1', 'A_2', 'A_3', 'X_1']);
    expect(data(plan).ops).toEqual(data(r).ops);
    expect(data(plan).created).toEqual(['A_1', 'A_2', 'X', 'A_3', 'X_1']);
    expect(data(r).ops[1]).toMatchObject({ added: ['A_2', 'X'], renamed: [{ from: 'A', to: 'A_2' }] });
    expect(data(r).ops[2]).toMatchObject({ added: ['A_3', 'X_1'], renamed: [{ from: 'A', to: 'A_3' }, { from: 'X', to: 'X_1' }] });
    // 템플릿은 같은 호출에서 한 번만 불러온다(실행·계획 각 한 번)
    expect(loader).toHaveBeenCalledTimes(2);
    expect(service.entries(s).past.map((e) => e.label)).toEqual([UNDO_TEXT.agentSceneArrange('생성', 4)]);
    await service.undo(s);
    expect(JSON.stringify(s.toJSON())).toBe(before);
  });

  test('거부 — 지정 아님·불러오기 실패·생성 씬 없음·열린 프로젝트 자신은 사유와 함께 아무것도 바꾸지 않음(같은 호출의 다른 연산도)', async () => {
    const s = makeSession('A');
    const service = makeService();
    const { ops } = fakeStructure();
    const loader = fakeLoader(
      { T: makeTemplate('T', 'X') },
      { L: { ok: false, refusal: 'load-failed', detail: 'io' }, E: { ok: false, refusal: 'empty' }, 프로젝트: { ok: false, refusal: 'self' } },
    );
    const deps = depsWith(service, ops, loader);
    const before = JSON.stringify(s.toJSON());
    const rev = await listRev(deps);
    const cases: [string, RegExp][] = [
      ['nope', /씬 템플릿으로 지정된 프로젝트가 아닙니다/],
      ['L', /불러오지 못했습니다\(io\)/],
      ['E', /생성 씬이 없습니다/],
      ['프로젝트', /열린 프로젝트 자신/],
    ];
    for (const [template, re] of cases) {
      const r = await call(deps, { list_revision: rev, ops: [{ op: 'add', name: 'N' }, { op: 'add_from_template', template }] });
      expect(r.isError).toBe(true);
      expect(text(r)).toContain(ALL_OR_NOTHING_HEAD);
      expect(text(r)).toMatch(re);
    }
    expect(JSON.stringify(s.toJSON())).toBe(before);
    expect(service.entries(s).past).toHaveLength(0);
  });

  test('변형 씬 목록(type inpaint)·on_conflict 잘못된 값·template 없음은 입력 오류(불러오지 않음)', async () => {
    makeSession('A');
    const { ops } = fakeStructure();
    const loader = fakeLoader({ T: makeTemplate('T', 'X') });
    const deps = depsWith(makeService(), ops, loader);
    const r1 = await call(deps, { type: 'inpaint', list_revision: 'x', ops: [{ op: 'add_from_template', template: 'T' }] });
    expect(r1.isError).toBe(true);
    expect(text(r1)).toContain(FROM_TEMPLATE_INPAINT_REASON);
    const r2 = await call(deps, { list_revision: 'x', ops: [{ op: 'add_from_template', template: 'T', on_conflict: 'overwrite' }] });
    expect(text(r2)).toMatch(/on_conflict/);
    const r3 = await call(deps, { list_revision: 'x', ops: [{ op: 'add_from_template' }] });
    expect(text(r3)).toMatch(/template 가 필요/);
    const r4 = await call(deps, { list_revision: 'x', ops: [{ op: 'add', name: 'N', template: 'T' }] });
    expect(text(r4)).toMatch(/template 를 쓰지 않습니다/);
    expect(loader).not.toHaveBeenCalled();
  });
});
