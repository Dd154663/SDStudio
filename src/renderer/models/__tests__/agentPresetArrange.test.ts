// AI 에이전트 A4 파트 4 — preset_arrange(사전 세팅 목록 구성 편집: 추가·복제·이름 바꾸기·고르기)를 실제 객체(Session·워크플로 프리셋)·
// 실제 되돌리기 서비스(UndoService)·실제 실행기 배선(agentWriteRuntime)으로 확인한다. 무거운 index.ts 는 mock(agentSceneArrange.test.ts 와 같은 방식).
//   · 연산 각각·순서의 뜻·한 호출 = 되돌리기 1항목·되돌리기 한 번에 목록과 선택이 처음과 같음
//   · 전부 아니면 전무·목록 번호 대조·이름 규칙·같은 이름 거부·add/duplicate 는 선택 불변·rename 은 고른 것을 따라감
//   · 계획 모드 불변·사전 세팅 칸에서 입력 중이면 거부·범위 밖(프리셋 값·공용 값·추가 프롬프트·씬·다른 작업 종류) 불변
//   · selectWorkflowRecorded 의 1초 병합이 사람의 직전·직후 고르기와 합쳐지지 않음(두 경우) + 알림의 되돌리기 항목 id
//   · 화면이 부르는 함수 경로(presetArrange + editPresetList)와 같은 프리셋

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

import { AGENT_SERVER_INSTRUCTIONS } from '../../../main/agent/mcpProtocol';
import { spy } from 'mobx';
import { PromptPiece, Scene, Session } from '../types';
import { PromptService } from '../PromptService';
import { WorkFlowService, WorkFlowCategoryFlag as WFF } from '../workflows/WorkFlowService';
import { SDI2IDef, SDImageGenDef, SDImageGenEasyDef, SDInpaintDef, SDMirrorDef } from '../workflows/SDWorkFlow';
import { UndoService, UNDO_TEXT } from '../undoService';
import { flushSceneFieldEdit } from '../sceneFieldUndo';
import { editPresetList, selectWorkflowRecorded, setExtraPromptRecorded } from '../presetUndo';
import { duplicatePresetOf, newPresetNamed, presetCopyName, presetNameRules, presetPanelOf } from '../presetArrange';
import { validateName } from '../nameRules';
import { agentRuntimeDeps } from '../agent/agentRuntime';
import { agentWriteOps } from '../agent/agentWriteRuntime';
import { AGENT_ACTIONS, AgentReadDeps, runAgentTool } from '../agent/agentReadTools';
import { callEndpointAction } from '../agent/agentEndpoint';
import { buildAgentConfirmText } from '../agent/agentConfirm';
import { DUPLICATE_CARDS_REASON, PRESET_ARRANGE_DESCRIPTION } from '../agent/agentPresetArrange';
import {
  ALL_OR_NOTHING_HEAD,
  HUMAN_TYPING_PRESET,
  REVISION_LIST_CHANGED,
} from '../agent/agentWriteShared';
import type { ActionKind, AgentWriteReadiness } from '../agent/agentActions';
import type { AgentPermissionMode } from '../agent/agentPermission';
import type { AgentActivityRecord } from '../agentActivity';
import { agentLabelBody } from '../agentActivity';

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
const GEN = 'SDImageGen';
const EASY = 'SDImageGenEasy';

const data = (r: any) => r.structuredContent as any;
const text = (r: any) => r.content?.[0]?.text as string;

/** 되돌리기 서비스 — 시계를 테스트가 움직인다(1초 병합 확인) */
function makeService(clock: { now: number } = { now: 1000 }) {
  return new UndoService({
    curSession: () => appStateMock.curSession,
    isMirror: () => false,
    toast: jest.fn(),
    now: () => clock.now,
    confirm: async () => true,
  });
}

function preset(type: string, name: string, front: string) {
  const p = svc.buildPreset(type);
  p.name = name;
  p.frontPrompt = front;
  p.profile = `${name}.png`;
  p.steps = 23;
  return p;
}

function makeSession() {
  const s = new Session();
  s.name = '프로젝트';
  s.id = 'uuid-preset-arrange';
  s.presets = new Map<string, any[]>([
    [GEN, [preset(GEN, 'A', 'a front'), preset(GEN, 'B', 'b front')]],
    [EASY, [preset(EASY, 'E1', 'e front')]],
  ]);
  s.presetShareds = new Map<string, any>([
    [GEN, svc.buildShared(GEN)],
    [EASY, svc.buildShared(EASY)],
  ]);
  s.presetShareds.get(GEN).seed = 42;
  s.selectedWorkflow = { workflowType: GEN, presetName: 'A' };
  s.extraPrompt = 'extra words';
  const sc = new Scene();
  sc.name = 'S';
  sc.slots = [[PromptPiece.fromJSON({ prompt: 'smile', characterPrompts: [], enabled: true, id: 's-1' } as any)]];
  s.addScene(sc);
  appStateMock.curSession = s;
  return s;
}

function depsWith(service: UndoService, recs?: AgentActivityRecord[]): AgentReadDeps {
  return {
    ...agentRuntimeDeps(),
    writer: agentWriteOps({ service, ...(recs ? { activity: (r: AgentActivityRecord) => recs.push(r) } : {}) }),
  };
}

function call(deps: AgentReadDeps, args: unknown, opts: { mode?: AgentPermissionMode } = {}) {
  return callEndpointAction(AGENT_ACTIONS, 'preset_arrange', args, { platform: 'desktop', deps, write: okWrite }, opts.mode ?? 'edit-auto', KINDS);
}

async function listRev(deps: AgentReadDeps, workflow?: string): Promise<string> {
  return data(await runAgentTool('preset_detail', workflow ? { workflow } : {}, deps)).listRevision;
}

const names = (s: Session, type = GEN) => (s.presets.get(type) ?? []).map((p) => p.name);
const sel = (s: Session) => ({ ...s.selectedWorkflow });
const json = (p: any) => JSON.parse(JSON.stringify(p.toJSON()));

beforeEach(() => {
  index.sessionService.flushAllNow.mockClear();
  index.sessionService.entries = new Map();
});
afterEach(() => {
  flushSceneFieldEdit();
});

describe('preset_arrange — 연산 각각', () => {
  test('add: 화면의 추가와 같은 처음 값(buildPreset)으로 맨 끝에, 선택은 바꾸지 않음, 결과의 revision 으로 preset_edit 를 이어서', async () => {
    const s = makeSession();
    const deps = depsWith(makeService());
    const r = await call(deps, { list_revision: await listRev(deps), ops: [{ op: 'add', name: '  수채화 ' }] });
    expect(r.isError).toBeFalsy();
    expect(names(s)).toEqual(['A', 'B', '수채화']);
    const added = s.presets.get(GEN)![2];
    expect(json(added)).toEqual({ ...json(svc.buildPreset(GEN)), name: '수채화' });
    expect(sel(s)).toEqual({ workflowType: GEN, presetName: 'A' });
    const d = data(r);
    expect(d.ops).toEqual([{ at: 0, op: 'add', name: '수채화', index: 2, changed: true }]);
    expect(d.selected).toEqual({ workflow: GEN, presetName: 'A' });
    expect(d.presetNames).toEqual(['A', 'B', '수채화']);
    expect(d.listRevision).toBe(await listRev(deps));
    const detail = data(await runAgentTool('preset_detail', { name: '수채화' }, deps));
    expect(d.created).toEqual([{ name: '수채화', revision: detail.revision }]);
    const pe = await callEndpointAction(
      AGENT_ACTIONS,
      'preset_edit',
      { name: '수채화', revision: d.created[0].revision, edits: [{ source: 'preset', field: 'frontPrompt', text: 'watercolor' }] },
      { platform: 'desktop', deps, write: okWrite },
      'edit-auto',
      KINDS,
    );
    expect(pe.isError).toBeFalsy();
    expect(added.frontPrompt).toBe('watercolor');
  });

  test('duplicate: 화면 「그림체 복제」와 같은 이름 규칙(「X 복사본」→「(2)」)·맨 끝·값 그대로(대표 이미지 파일 이름 포함), new_name 도 받음, 선택 불변', async () => {
    const s = makeSession();
    const deps = depsWith(makeService());
    const before = json(s.presets.get(GEN)![1]);
    const r = await call(deps, {
      list_revision: await listRev(deps),
      ops: [{ op: 'duplicate', name: 'B' }, { op: 'duplicate', name: 'B' }, { op: 'duplicate', name: 'A', new_name: 'A2' }],
    });
    expect(r.isError).toBeFalsy();
    expect(names(s)).toEqual(['A', 'B', 'B 복사본', 'B 복사본 (2)', 'A2']);
    const copy = s.presets.get(GEN)![2];
    expect(copy).not.toBe(s.presets.get(GEN)![1]);
    expect(json(copy)).toEqual({ ...before, name: 'B 복사본' });
    expect(copy.profile).toBe('B.png');
    expect(json(s.presets.get(GEN)![1])).toEqual(before);
    expect(sel(s)).toEqual({ workflowType: GEN, presetName: 'A' });
    expect(data(r).created.map((c: any) => c.name)).toEqual(['B 복사본', 'B 복사본 (2)', 'A2']);
  });

  test('rename: 고른 프리셋이면 선택 이름도 따라감(renamePresetRecorded), 고르지 않은 것은 선택 그대로, 같은 이름이면 바뀐 것 없음', async () => {
    const s = makeSession();
    const service = makeService();
    const deps = depsWith(service);
    const r = await call(deps, { list_revision: await listRev(deps), ops: [{ op: 'rename', name: 'A', new_name: ' A 새 ' }] });
    expect(r.isError).toBeFalsy();
    expect(names(s)).toEqual(['A 새', 'B']);
    expect(sel(s)).toEqual({ workflowType: GEN, presetName: 'A 새' });
    const r2 = await call(deps, { list_revision: await listRev(deps), ops: [{ op: 'rename', name: 'B', new_name: 'B2' }] });
    expect(r2.isError).toBeFalsy();
    expect(sel(s)).toEqual({ workflowType: GEN, presetName: 'A 새' });
    expect(service.entries(s).past).toHaveLength(2);
    const r3 = await call(deps, { list_revision: await listRev(deps), ops: [{ op: 'rename', name: 'B2', new_name: 'B2' }] });
    expect(r3.isError).toBeFalsy();
    expect(data(r3).changedCount).toBe(0);
    expect(service.entries(s).past).toHaveLength(2);
  });

  test('select: 화면에서 프리셋을 누르는 것과 같은 결과(selectWorkflowRecorded), 지금 고른 것을 다시 고르면 바뀐 것 없음', async () => {
    const s = makeSession();
    const service = makeService();
    const deps = depsWith(service);
    const r = await call(deps, { list_revision: await listRev(deps), ops: [{ op: 'select', name: 'B' }] });
    expect(r.isError).toBeFalsy();
    expect(sel(s)).toEqual({ workflowType: GEN, presetName: 'B' });
    expect(data(r).ops).toEqual([{ at: 0, op: 'select', name: 'B', current: 'A', changed: true }]);
    expect(data(r).selected).toEqual({ workflow: GEN, presetName: 'B' });
    // 화면 경로(selectWorkflowRecorded)로 고른 것과 같은 값
    const s2 = makeSession();
    selectWorkflowRecorded(s2, { workflowType: GEN, presetName: 'B' }, UNDO_TEXT.presetSelect('B'), { service: makeService() });
    expect(sel(s2)).toEqual(sel(s));
    const same = await call(depsWith(service), { list_revision: await listRev(depsWith(service)), ops: [{ op: 'select', name: 'B' }] });
    expect(data(same).changedCount).toBe(0);
  });

  test('순서의 뜻: 뒤 연산은 앞 연산 뒤의 목록을 본다(추가한 것을 복제·이름 변경·고르기)', async () => {
    const s = makeSession();
    const deps = depsWith(makeService());
    const r = await call(deps, {
      list_revision: await listRev(deps),
      ops: [
        { op: 'add', name: 'N' },
        { op: 'duplicate', name: 'N' },
        { op: 'rename', name: 'N', new_name: 'M' },
        { op: 'select', name: 'M' },
        { op: 'rename', name: 'M', new_name: 'K' },
      ],
    });
    expect(r.isError).toBeFalsy();
    expect(names(s)).toEqual(['A', 'B', 'K', 'N 복사본']);
    expect(sel(s)).toEqual({ workflowType: GEN, presetName: 'K' });
    expect(data(r).ops.find((v: any) => v.op === 'select')).toEqual({ at: 3, op: 'select', name: 'M', current: 'A', changed: true });
  });
});

describe('preset_arrange — 되돌리기·전부 아니면 전무·대조', () => {
  test('한 호출 = 되돌리기 1항목(이름표 「에이전트: 사전 세팅 구성 편집 …」), 되돌리기 한 번에 목록·선택이 처음과 같고 다시 실행도 됨', async () => {
    const s = makeSession();
    const service = makeService();
    const recs: AgentActivityRecord[] = [];
    const deps = depsWith(service, recs);
    const listBefore = s.presets.get(GEN)!.slice();
    const selBefore = sel(s);
    const r = await call(deps, {
      list_revision: await listRev(deps),
      ops: [
        { op: 'add', name: 'N' },
        { op: 'duplicate', name: 'A' },
        { op: 'rename', name: 'A', new_name: 'A1' },
        { op: 'select', name: 'N' },
      ],
    });
    expect(r.isError).toBeFalsy();
    const label = UNDO_TEXT.agentPresetArrange('이미지 생성', 4);
    expect(label.startsWith('에이전트: 사전 세팅 구성 편집')).toBe(true);
    expect(service.entries(s).past.map((e) => e.label)).toEqual([label]);
    expect(data(r).undo.label).toBe(label);
    expect(recs).toHaveLength(1);
    expect(recs[0]).toMatchObject({ tool: 'preset_arrange', label, changedCount: 4, targets: ['N', 'A 복사본', 'A1', 'N'] });
    expect(recs[0].undoEntryId).toBe(service.entries(s).past[0].id);
    const afterNames = names(s);
    await service.undo(s);
    expect(s.presets.get(GEN)).toEqual(listBefore);
    expect(s.presets.get(GEN)!.every((p, i) => p === listBefore[i])).toBe(true);
    expect(names(s)).toEqual(['A', 'B']);
    expect(sel(s)).toEqual(selBefore);
    await service.redo(s);
    expect(names(s)).toEqual(afterNames);
    expect(sel(s)).toEqual({ workflowType: GEN, presetName: 'N' });
  });

  test('중간 연산이 틀리면 아무것도 바꾸지 않고 몇 번째 연산이 왜 안 되는지(없는 프리셋·같은 이름·빈 이름·이름 변경 충돌)', async () => {
    const s = makeSession();
    const service = makeService();
    const deps = depsWith(service);
    const snapshot = JSON.stringify(s.toJSON());
    const rev = await listRev(deps);
    const cases: [unknown[], string][] = [
      [[{ op: 'add', name: 'N' }, { op: 'select', name: '없음' }], '「없음」 프리셋이'],
      [[{ op: 'add', name: 'N' }, { op: 'add', name: 'N' }], '같은 이름의 사전 세팅이 이미 있습니다: N'],
      [[{ op: 'add', name: '   ' }], '이름을 입력해 주세요.'],
      [[{ op: 'rename', name: 'A', new_name: 'B' }], '같은 이름의 사전 세팅이 이미 있습니다: B'],
      [[{ op: 'duplicate', name: 'A', new_name: 'B' }], '같은 이름의 사전 세팅이 이미 있습니다: B'],
      [[{ op: 'add', name: 'X' }, { op: 'rename', name: 'A', new_name: 'X' }], '같은 이름의 사전 세팅이 이미 있습니다: X'],
    ];
    for (const [ops, reason] of cases) {
      const r = await call(deps, { list_revision: rev, ops });
      expect(r.isError).toBe(true);
      expect(data(r).reason).toBe(ALL_OR_NOTHING_HEAD);
      expect(text(r)).toContain(reason);
      expect(text(r)).toContain(`ops[${ops.length - 1}](${ops.length}번째 연산)`);
    }
    expect(JSON.stringify(s.toJSON())).toBe(snapshot);
    expect(service.entries(s).past).toHaveLength(0);
  });

  test('목록 번호 대조: 읽은 뒤 사람이 프리셋을 고르거나 더하면 거부, 입력 검증(모르는 op·필요 칸 없음·쓰지 않는 칸)', async () => {
    const s = makeSession();
    const service = makeService();
    const deps = depsWith(service);
    const rev = await listRev(deps);
    selectWorkflowRecorded(s, { workflowType: GEN, presetName: 'B' }, UNDO_TEXT.presetSelect('B'), { service });
    const r1 = await call(deps, { list_revision: rev, ops: [{ op: 'add', name: 'N' }] });
    expect(data(r1).problems[0].reason).toBe(REVISION_LIST_CHANGED);
    const rev2 = await listRev(deps);
    editPresetList(s, UNDO_TEXT.presetAdd('H'), () => s.addPreset(newPresetNamed(() => svc.buildPreset(GEN), 'H')), { service });
    const r2 = await call(deps, { list_revision: rev2, ops: [{ op: 'select', name: 'A' }] });
    expect(data(r2).problems[0].reason).toBe(REVISION_LIST_CHANGED);
    expect(sel(s)).toEqual({ workflowType: GEN, presetName: 'B' });
    const rev3 = await listRev(deps);
    for (const ops of [[{ op: 'delete', name: 'A' }], [{ op: 'rename', name: 'A' }], [{ op: 'select', name: 'A', new_name: 'x' }], [{ op: 'add' }]]) {
      const r = await call(deps, { list_revision: rev3, ops });
      expect(r.isError).toBe(true);
    }
    expect(names(s)).toEqual(['A', 'B', 'H']);
  });

  test('작업 종류별: 변형 작업 종류는 거부(preset_detail 과 같은 문구), 이지 모드(그림체 카드)는 「그림체」 이름 규칙·복제 거부, 다른 작업 종류의 고르기는 거부', async () => {
    const s = makeSession();
    const service = makeService();
    const deps = depsWith(service);
    const variant = await call(deps, { workflow: 'SDI2I', list_revision: await listRev(deps), ops: [{ op: 'add', name: 'x' }] });
    expect(text(variant)).toContain('변형 작업 종류');
    const rev = await listRev(deps, EASY);
    const dup = await call(deps, { workflow: EASY, list_revision: rev, ops: [{ op: 'duplicate', name: 'E1' }] });
    expect(text(dup)).toContain(DUPLICATE_CARDS_REASON);
    const clash = await call(deps, { workflow: EASY, list_revision: rev, ops: [{ op: 'add', name: 'E1' }] });
    expect(text(clash)).toContain('같은 이름의 그림체가 이미 있습니다: E1');
    const pick = await call(deps, { workflow: EASY, list_revision: rev, ops: [{ op: 'select', name: 'E1' }] });
    expect(text(pick)).toContain('작업 종류(작업모드)가 바뀌어');
    // 이지 모드 추가·이름 변경은 그 목록에만(선택은 그대로)
    const ok = await call(deps, { workflow: EASY, list_revision: rev, ops: [{ op: 'add', name: 'E2' }, { op: 'rename', name: 'E1', new_name: 'E0' }] });
    expect(ok.isError).toBeFalsy();
    expect(names(s, EASY)).toEqual(['E0', 'E2']);
    expect(names(s)).toEqual(['A', 'B']);
    expect(sel(s)).toEqual({ workflowType: GEN, presetName: 'A' });
    expect(json(s.presets.get(EASY)![1])).toEqual({ ...json(svc.buildPreset(EASY)), name: 'E2' });
    // 화면의 칸 모양 판정(드롭다운·그림체 카드)
    expect(presetPanelOf(SDImageGenDef.editor)).toBe('dropdown');
    expect(presetPanelOf(SDImageGenEasyDef.editor)).toBe('cards');
  });

  test('범위 밖은 바뀌지 않는다 — 기존 프리셋의 값·공용 값·추가 프롬프트·씬·다른 작업 종류의 목록', async () => {
    const s = makeSession();
    const deps = depsWith(makeService());
    const a = json(s.presets.get(GEN)![0]);
    const b = json(s.presets.get(GEN)![1]);
    const shared = JSON.stringify(s.presetShareds.get(GEN).toJSON());
    const easy = JSON.stringify(s.presets.get(EASY)!.map(json));
    const scenes = JSON.stringify(s.scenes.get('S')!.toJSON());
    const r = await call(deps, {
      list_revision: await listRev(deps),
      ops: [{ op: 'add', name: 'N' }, { op: 'duplicate', name: 'B' }, { op: 'rename', name: 'B', new_name: 'B1' }, { op: 'select', name: 'N' }],
    });
    expect(r.isError).toBeFalsy();
    expect(json(s.presets.get(GEN)![0])).toEqual(a);
    expect(json(s.presets.get(GEN)![1])).toEqual({ ...b, name: 'B1' });
    expect(JSON.stringify(s.presetShareds.get(GEN).toJSON())).toBe(shared);
    expect(s.extraPrompt).toBe('extra words');
    expect(JSON.stringify(s.presets.get(EASY)!.map(json))).toBe(easy);
    expect(JSON.stringify(s.scenes.get('S')!.toJSON())).toBe(scenes);
  });
});

describe('preset_arrange — 계획 모드·입력 중·확인 창 글', () => {
  test('계획 모드: 아무것도 바꾸지 않고(MobX 변경 0건·기록 0건) 바뀔 내용만', async () => {
    const s = makeSession();
    const service = makeService();
    const deps = depsWith(service);
    const rev = await listRev(deps);
    const before = JSON.stringify(s.toJSON());
    const changes: unknown[] = [];
    const dispose = spy((e: any) => {
      if (e.type === 'update' || e.type === 'add' || e.type === 'delete' || e.type === 'splice') changes.push(e);
    });
    let r: any;
    try {
      r = await call(
        deps,
        { list_revision: rev, ops: [{ op: 'add', name: 'N' }, { op: 'rename', name: 'A', new_name: 'A1' }, { op: 'select', name: 'B' }] },
        { mode: 'plan' },
      );
    } finally {
      dispose();
    }
    expect(changes).toEqual([]);
    expect(JSON.stringify(s.toJSON())).toBe(before);
    expect(service.entries(s).past).toHaveLength(0);
    const d = data(r);
    expect(d.preview).toBe(true);
    expect(d.created).toEqual(['N']);
    expect(d.presetNames).toEqual(['A1', 'B', 'N']);
    expect(d.selected).toEqual({ workflow: GEN, presetName: 'A' });
    expect(d.selectedAfter).toEqual({ workflow: GEN, presetName: 'B' });
    expect(d.listRevision).toBe(rev);
  });

  test('사전 세팅 칸에서 입력 중이면 거부(preset_edit 와 같은 문구), 씬 칸에서 입력 중이면 통과', async () => {
    const s = makeSession();
    const service = makeService();
    const deps = depsWith(service);
    setExtraPromptRecorded(s, 'night, rain', { service, watch: () => () => {} });
    const r = await call(deps, { list_revision: await listRev(deps), ops: [{ op: 'add', name: 'N' }] });
    expect(text(r)).toBe(HUMAN_TYPING_PRESET);
    expect(names(s)).toEqual(['A', 'B']);
    flushSceneFieldEdit();
    const r2 = await call(deps, { list_revision: await listRev(deps), ops: [{ op: 'add', name: 'N' }] });
    expect(r2.isError).toBeFalsy();
  });

  test('확인 창의 글(5줄 상한)', () => {
    const ops = [
      { op: 'add', name: 'x', changed: true },
      { op: 'duplicate', name: 'a', new_name: 'a 복사본', changed: true },
      { op: 'rename', name: 'a', new_name: 'b', changed: true },
      { op: 'select', name: 'a', current: 'b', changed: true },
      { op: 'rename', name: 'c', new_name: 'c', changed: false },
      { op: 'add', name: 'y', changed: true },
      { op: 'add', name: 'z', changed: true },
    ];
    const t = buildAgentConfirmText({ tool: 'preset_arrange', summary: '사전 세팅 목록 구성 편집 7개 연산', preview: { ops }, seconds: 45 });
    expect(t).toContain('· 프리셋 추가 「x」');
    expect(t).toContain('· 「a」 복제 → 「a 복사본」');
    expect(t).toContain('· 「a」 → 「b」로 이름 변경');
    expect(t).toContain('· 「a」 고르기(지금 「b」)');
    expect(t).toContain('· 프리셋 추가 「y」');
    expect(t).not.toContain('「z」');
    expect(t).toContain('· 외 1건');
    expect(t).not.toContain('「c」');
  });

  test('설명: 읽기 → listRevision, 고르기의 뜻, add·duplicate 는 선택 불변, 못 하는 것, 공통 규칙은 서버 안내문, 금지 낱말 없음', () => {
    const def = AGENT_ACTIONS.find('preset_arrange')!;
    expect(def.description).toBe(PRESET_ARRANGE_DESCRIPTION);
    expect(def.kind).toBe('edit');
    expect(def.description).toContain('list_revision = preset_detail 의 listRevision');
    expect(def.description).toContain('preset_edit');
    expect(def.description).toContain('select(name — 생성 그림체가 바뀌니 사용자가 바랄 때만)');
    expect(def.description).toContain('duplicate(name, new_name? — 끝에, 고른 것은 그대로)');
    expect(def.description).toContain('rename(name, new_name)');
    // 2026-12-12 사전 세팅 휴지통 — 사전 세팅 삭제는 delete 의 target: preset 으로 열림
    expect(def.description).toContain('삭제는 delete');
    expect(def.description).toContain('order(names — 사전 세팅 이름 전부를 새 순서로)');
    // 2026-12-04 도구 설명 다이어트 — 전부 아니면 전무·새 revision·권한 모드·preview·되돌리기 같은 공통 규칙은 서버 안내문에 한 번만 둔다
    expect(AGENT_SERVER_INSTRUCTIONS).toContain('all or nothing');
    expect(AGENT_SERVER_INSTRUCTIONS).toContain('reverted with one undo in SDStudio');
    expect(AGENT_SERVER_INSTRUCTIONS).toContain('preview: true means nothing was changed - tell the user so');
    expect(def.description).not.toMatch(/\$ref|oneOf|anyOf|allOf|nullable/);
    expect(JSON.stringify(def.inputSchema)).not.toMatch(/\$ref|oneOf|anyOf|allOf|nullable/);
  });
});

describe('preset_arrange — 1초 병합(selectWorkflowRecorded 의 병합 키)이 사람의 고르기와 합쳐지지 않는다', () => {
  test('대조: 묶음 밖에서 1초 안에 두 번 고르면 한 항목으로 합쳐진다(병합 키가 실제로 동작함)', () => {
    const s = makeSession();
    const clock = { now: 1000 };
    const service = makeService(clock);
    selectWorkflowRecorded(s, { workflowType: GEN, presetName: 'B' }, UNDO_TEXT.presetSelect('B'), { service });
    clock.now = 1500;
    selectWorkflowRecorded(s, { workflowType: GEN, presetName: 'A' }, UNDO_TEXT.presetSelect('A'), { service });
    // 처음(A)으로 돌아와 항목이 지워짐 — 합쳐졌다는 뜻
    expect(service.entries(s).past).toHaveLength(0);
  });

  test('사람이 고른 직후 1초 안에 도구가 고름 → 항목이 따로, 알림의 되돌리기 항목은 도구의 것, 되돌리기 한 번 = 도구 것만', async () => {
    const s = makeSession();
    const clock = { now: 1000 };
    const service = makeService(clock);
    const recs: AgentActivityRecord[] = [];
    const deps = depsWith(service, recs);
    const rev0 = await listRev(deps);
    selectWorkflowRecorded(s, { workflowType: GEN, presetName: 'B' }, UNDO_TEXT.presetSelect('B'), { service });
    expect(rev0).not.toBe(await listRev(deps));
    clock.now = 1300;
    const r = await call(deps, { list_revision: await listRev(deps), ops: [{ op: 'select', name: 'A' }] });
    expect(r.isError).toBeFalsy();
    const past = service.entries(s).past;
    // 바뀐 연산이 하나(고르기)뿐이라 이름표에 그 연산이 실린다(A4 파트 5 다듬기)
    expect(past.map((e) => e.label)).toEqual([UNDO_TEXT.presetSelect('B'), UNDO_TEXT.agentPresetSelect('A')]);
    expect(recs[0].undoEntryId).toBe(past[1].id);
    expect(sel(s)).toEqual({ workflowType: GEN, presetName: 'A' });
    await service.undo(s);
    expect(sel(s)).toEqual({ workflowType: GEN, presetName: 'B' });
    await service.undo(s);
    expect(sel(s)).toEqual({ workflowType: GEN, presetName: 'A' });
  });

  test('도구가 고른 직후 1초 안에 사람이 고름 → 항목이 따로(도구 항목은 그대로 남고 이름표도 그대로)', async () => {
    const s = makeSession();
    const clock = { now: 1000 };
    const service = makeService(clock);
    const recs: AgentActivityRecord[] = [];
    const deps = depsWith(service, recs);
    const r = await call(deps, { list_revision: await listRev(deps), ops: [{ op: 'select', name: 'B' }] });
    expect(r.isError).toBeFalsy();
    const toolLabel = UNDO_TEXT.agentPresetSelect('B');
    clock.now = 1200;
    selectWorkflowRecorded(s, { workflowType: GEN, presetName: 'A' }, UNDO_TEXT.presetSelect('A'), { service });
    const past = service.entries(s).past;
    expect(past.map((e) => e.label)).toEqual([toolLabel, UNDO_TEXT.presetSelect('A')]);
    expect(recs[0].undoEntryId).toBe(past[0].id);
    // 사람 고르기 되돌림 → 도구가 고른 B, 한 번 더 → 처음 A
    await service.undo(s);
    expect(sel(s)).toEqual({ workflowType: GEN, presetName: 'B' });
    expect(service.entries(s).past.map((e) => e.label)).toEqual([toolLabel]);
    await service.undo(s);
    expect(sel(s)).toEqual({ workflowType: GEN, presetName: 'A' });
  });
});

describe('preset_arrange — 화면 경로와 같은 프리셋', () => {
  test('추가·복제: 화면이 부르는 함수(presetArrange + editPresetList + addPreset)와 같은 값·자리', async () => {
    // 화면 경로
    const h = makeSession();
    const hs = makeService();
    const hp = h.presets.get(GEN)!;
    expect(validateName('N', presetNameRules('preset', hp))).toBeNull();
    const added = newPresetNamed(() => svc.buildPreset(GEN), 'N');
    editPresetList(h, UNDO_TEXT.presetAdd('N'), () => h.addPreset(added), { service: hs });
    const copyName = presetCopyName('B', h.presets.get(GEN)!);
    const copy = duplicatePresetOf(h.presets.get(GEN)![1], copyName, (j) => svc.presetFromJSON(j));
    editPresetList(h, UNDO_TEXT.presetDuplicate(copyName), () => h.addPreset(copy), { service: hs });
    // 도구 경로
    const s = makeSession();
    const deps = depsWith(makeService());
    const r = await call(deps, { list_revision: await listRev(deps), ops: [{ op: 'add', name: 'N' }, { op: 'duplicate', name: 'B' }] });
    expect(r.isError).toBeFalsy();
    expect(names(s)).toEqual(names(h));
    expect(s.presets.get(GEN)!.map(json)).toEqual(h.presets.get(GEN)!.map(json));
    // 화면 「새 사전 세팅」은 추가와 함께 고르지만(이 비교 경로는 고르지 않음) 도구는 고르지 않는다
    expect(sel(s)).toEqual({ workflowType: GEN, presetName: 'A' });
  });
});

describe('preset_arrange — 되돌리기 이름표(A4 파트 5 다듬기: 바뀐 연산이 하나면 그 연산)', () => {
  test('연산 하나짜리는 그 연산이 이름표·기록·알림에, 바뀌지 않은 연산은 세지 않음, 둘 이상이면 「… N건」', async () => {
    const cases: [unknown[], string][] = [
      [[{ op: 'add', name: 'N' }], '에이전트: 프리셋 추가: N'],
      [[{ op: 'duplicate', name: 'B' }], '에이전트: 프리셋 복제: B → B 복사본'],
      [[{ op: 'rename', name: 'A', new_name: 'A1' }], '에이전트: 프리셋 이름 변경: A → A1'],
      [[{ op: 'select', name: 'B' }], '에이전트: 프리셋 고르기: B'],
      // A 는 이미 고른 것(바뀌지 않음) — 실제로 바뀐 것은 추가 하나
      [[{ op: 'select', name: 'A' }, { op: 'add', name: 'N' }], '에이전트: 프리셋 추가: N'],
      [[{ op: 'add', name: 'N' }, { op: 'select', name: 'N' }], '에이전트: 사전 세팅 구성 편집 2건(이미지 생성)'],
    ];
    for (const [ops, label] of cases) {
      const s = makeSession();
      const service = makeService();
      const recs: AgentActivityRecord[] = [];
      const deps = depsWith(service, recs);
      const r = await call(deps, { list_revision: await listRev(deps), ops });
      expect(r.isError).toBeFalsy();
      expect(service.entries(s).past.map((e) => e.label)).toEqual([label]);
      expect(data(r).undo.label).toBe(label);
      expect(recs.map((x) => x.label)).toEqual([label]);
      expect(recs[0].undoEntryId).toBe(service.entries(s).past[0].id);
      expect(agentLabelBody(label)).toBe(label.slice('에이전트: '.length));
    }
  });
});
describe('preset_arrange — order(사전 세팅 순서, 빈 곳 메우기 1차)', () => {
  test('입력: op 만 필수(name 은 order 가 아닐 때 연산 안에서 검사), names 는 1개 이상 이름 배열', async () => {
    makeSession();
    const deps = depsWith(makeService());
    const rev = await listRev(deps);
    const def = AGENT_ACTIONS.find('preset_arrange')!;
    expect((def.inputSchema as any).properties.ops.items.required).toEqual(['op']);
    const noName = await call(deps, { list_revision: rev, ops: [{ op: 'add' }] });
    expect(noName.isError).toBe(true);
    expect(text(noName)).toContain('name');
    const empty = await call(deps, { list_revision: rev, ops: [{ op: 'order', names: [] }] });
    expect(empty.isError).toBe(true);
    expect(text(empty)).toContain('names 는 1개 이상의 이름 배열');
  });

  test('바꾸기: 화면의 순서 바꾸기(editPresetList + movePreset)와 같은 값, 선택 불변, 한 호출 = 1항목, 되돌리기', async () => {
    const s = makeSession();
    const service = makeService();
    const recs: AgentActivityRecord[] = [];
    const deps = depsWith(service, recs);
    const r = await call(deps, {
      list_revision: await listRev(deps),
      ops: [{ op: 'add', name: 'C' }, { op: 'order', names: ['C', 'B', 'A'] }],
    });
    expect(r.isError).toBeFalsy();
    expect(names(s)).toEqual(['C', 'B', 'A']);
    expect(names(s, EASY)).toEqual(['E1']);
    expect(sel(s)).toEqual({ workflowType: GEN, presetName: 'A' });
    // 화면의 movePreset 과 같이 같은 프리셋 객체를 자리만 옮긴다(값 복사 없음)
    const objs = s.presets.get(GEN)!.slice();
    const r2 = await call(deps, { list_revision: await listRev(deps), ops: [{ op: 'order', names: ['A', 'C', 'B'] }] });
    expect(r2.isError).toBeFalsy();
    expect(s.presets.get(GEN)!).toEqual([objs[2], objs[0], objs[1]]);
    expect(s.presets.get(GEN)![0]).toBe(objs[2]);
    const ref = makeSession();
    const refObjs = ref.presets.get(GEN)!.slice();
    editPresetList(ref, 'x', () => ref.movePreset(GEN, 1, 0), { service: makeService() });
    expect(ref.presets.get(GEN)![0]).toBe(refObjs[1]);
    appStateMock.curSession = s;
    await service.undo(s);
    expect(names(s)).toEqual(['C', 'B', 'A']);
    const d = data(r);
    expect(d.ops[1]).toEqual({ at: 1, op: 'order', names: ['C', 'B', 'A'], changed: true });
    expect(d.presetNames).toEqual(['C', 'B', 'A']);
    // 호출마다 1항목(add+order 한 호출 = 1항목)
    expect(service.entries(s).past).toHaveLength(1);
    expect(recs).toHaveLength(2);
    await service.undo(s);
    expect(names(s)).toEqual(['A', 'B']);
    await service.redo(s);
    expect(names(s)).toEqual(['C', 'B', 'A']);
    expect(sel(s)).toEqual({ workflowType: GEN, presetName: 'A' });
  });

  test('이름표: order 하나면 「사전 세팅 순서 바꾸기(작업 종류 이름)」, rename 뒤 order 는 바뀐 이름으로', async () => {
    const s = makeSession();
    const service = makeService();
    const deps = depsWith(service);
    const r = await call(deps, { list_revision: await listRev(deps), ops: [{ op: 'order', names: ['B', 'A'] }] });
    expect(r.isError).toBeFalsy();
    expect(service.entries(s).past.map((e) => e.label)).toEqual([UNDO_TEXT.agentPresetOrder('이미지 생성')]);
    expect(UNDO_TEXT.agentPresetOrder('t')).toBe('에이전트: 사전 세팅 순서 바꾸기(t)');
    const r2 = await call(deps, {
      list_revision: await listRev(deps),
      ops: [{ op: 'rename', name: 'A', new_name: 'A1' }, { op: 'order', names: ['A1', 'B'] }],
    });
    expect(r2.isError).toBeFalsy();
    expect(names(s)).toEqual(['A1', 'B']);
    expect(sel(s)).toEqual({ workflowType: GEN, presetName: 'A1' });
    expect(service.entries(s).past).toHaveLength(2);
  });

  test('거부: 빠진·없는·두 번 넣은 이름, 바꾼 뒤 옛 이름은 없는 것 — 아무것도 바꾸지 않음', async () => {
    const s = makeSession();
    const service = makeService();
    const deps = depsWith(service);
    const before = JSON.stringify(s.toJSON());
    const r = await call(deps, { list_revision: await listRev(deps), ops: [{ op: 'order', names: ['A', 'A', 'Z'] }] });
    expect(r.isError).toBe(true);
    expect(text(r)).toContain('프리셋 이름 전부');
    expect(text(r)).toContain('두 번 넣은 것: 「A」');
    expect(text(r)).toContain('없는 것: 「Z」');
    expect(text(r)).toContain('빠진 것: 「B」');
    const r2 = await call(deps, {
      list_revision: await listRev(deps),
      ops: [{ op: 'rename', name: 'A', new_name: 'A1' }, { op: 'order', names: ['B', 'A'] }],
    });
    expect(r2.isError).toBe(true);
    expect(text(r2)).toContain('ops[1]');
    expect(text(r2)).toContain('없는 것: 「A」');
    expect(JSON.stringify(s.toJSON())).toBe(before);
    expect(service.entries(s).past).toHaveLength(0);
  });

  test('같은 순서 = 바뀐 것 없음, 계획 모드는 불변·바뀔 순서만, 확인 창 글', async () => {
    const s = makeSession();
    const service = makeService();
    const deps = depsWith(service);
    const same = await call(deps, { list_revision: await listRev(deps), ops: [{ op: 'order', names: ['A', 'B'] }] });
    expect(same.isError).toBeFalsy();
    expect(data(same).changedCount).toBe(0);
    expect(service.entries(s).past).toHaveLength(0);
    const plan = await call(deps, { list_revision: await listRev(deps), ops: [{ op: 'order', names: ['B', 'A'] }] }, { mode: 'plan' });
    expect(data(plan).preview).toBe(true);
    expect(data(plan).presetNames).toEqual(['B', 'A']);
    expect(names(s)).toEqual(['A', 'B']);
    expect(service.entries(s).past).toHaveLength(0);
    const t = buildAgentConfirmText({
      tool: 'preset_arrange',
      summary: '사전 세팅 목록 구성 편집 1개 연산',
      preview: { ops: [{ op: 'order', names: ['B', 'A'], changed: true }] },
      seconds: 45,
    });
    expect(t).toContain('· 프리셋 순서 바꾸기');
  });
});
