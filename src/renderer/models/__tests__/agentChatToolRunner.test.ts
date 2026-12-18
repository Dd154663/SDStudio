// 앱 안 대화 — 앱 안 도구 실행기(context 의 connection: 'in-app'·설정 null 처음 값·ok:false 변환·platform 전달)와 시스템 프롬프트.
const mockBackend: any = {};
jest.mock('../index', () => ({
  get backend() {
    return mockBackend;
  },
  isMobile: false,
}));
jest.mock('../agent/agentRuntime', () => ({ agentRuntimeDeps: () => ({}) }));

import { AGENT_SERVER_INSTRUCTIONS } from '../../../main/agent/mcpProtocol';
import { DEFAULT_AGENT_SETTINGS, applyAgentSettingsPatch, decodeAgentSettings, encodeAgentSettings } from '../../../shared/agentSettings';
import type { AgentSettings } from '../../../shared/agentSettings';
import { handleAgentToolCall } from '../agent/agentBridge';
import { createInAppToolRunner, inAppContextOf, inAppToolDefs } from '../agentChat/toolRunner';
import { buildInAppSystemPrompt, IN_APP_CHAT_ADDENDUM } from '../agentChat/systemPrompt';
import { AGENT_ACTIONS } from '../agent/agentReadTools';
import { endpointToolList } from '../agent/agentEndpoint';

const SETTINGS: AgentSettings = {
  permissionMode: 'auto',
  promptStyle: 'strict',
  generationStart: true,
  generationScope: 'purchased',
  generationLimit: 42,
  projectScope: 'all',
};

describe('createInAppToolRunner', () => {
  test('자동화는 켜 둔 동안만 일반 권한과 생성 설정을 덮고, 중복 시작이나 파일로 되살릴 수 없다', () => {
    const original: AgentSettings = { ...SETTINGS, permissionMode: 'plan', generationStart: false };
    const start = { automationEnabled: true, automationScope: 'free', automationLimit: 3 };
    const active = applyAgentSettingsPatch(original, start)!;
    expect(inAppContextOf(active)).toMatchObject({
      permissionMode: 'bypass',
      generation: { start: true, scope: 'free', limit: 3, automationId: expect.any(Number) },
    });
    expect(applyAgentSettingsPatch(active, start)).toBeNull();
    expect(applyAgentSettingsPatch(original, { automationId: 1 })).toBeNull();
    const saved = decodeAgentSettings(encodeAgentSettings(active)).settings;
    expect(inAppContextOf(saved)).toEqual(inAppContextOf(original));
    expect(applyAgentSettingsPatch(active, { automationEnabled: false })).toEqual(saved);
  });

  test('context 에 설정과 connection: in-app, platform·signal·registry 전달', async () => {
    const handle = jest.fn(async (req: any) => ({ id: req.id, ok: true as const, result: { content: [{ type: 'text', text: 'ok' }] } }));
    const deps = { marker: 1 } as any;
    const run = createInAppToolRunner({
      readSettings: async () => SETTINGS,
      getDeps: () => deps,
      handle: handle as any,
      platform: 'android',
      newCallId: () => 'id1',
    });
    const signal = new AbortController().signal;
    const r = await run('scene_read', { a: 1 }, signal);
    expect(r).toEqual({ content: [{ type: 'text', text: 'ok' }] });
    const [req, gotDeps, registry, gotSignal, platform] = handle.mock.calls[0] as any[];
    expect(req).toMatchObject({
      id: 'id1',
      method: 'tools/call',
      params: { name: 'scene_read', arguments: { a: 1 } },
      context: {
        permissionMode: 'auto',
        promptStyle: 'strict',
        connection: 'in-app',
        generation: { start: true, scope: 'purchased', limit: 42 },
      },
    });
    expect(gotDeps).toBe(deps);
    expect(registry).toBe(AGENT_ACTIONS);
    expect(gotSignal).toBe(signal);
    expect(platform).toBe('android');
  });

  test('설정 null → 처음 값', () => {
    expect(inAppContextOf(null)).toMatchObject({
      permissionMode: DEFAULT_AGENT_SETTINGS.permissionMode,
      promptStyle: DEFAULT_AGENT_SETTINGS.promptStyle,
      connection: 'in-app',
      generation: { start: false, scope: 'free', limit: 500 },
    });
  });

  test('기본 설정 읽기는 backend.agentSettings, null 이면 처음 값, 플랫폼은 isMobile 로', async () => {
    mockBackend.agentSettings = jest.fn(async () => null);
    const handle = jest.fn(async (req: any) => ({ id: req.id, ok: true as const, result: { content: [] } }));
    await createInAppToolRunner({ handle: handle as any })('x', {}, new AbortController().signal);
    expect(mockBackend.agentSettings).toHaveBeenCalled();
    const call = handle.mock.calls[0] as any[];
    expect(call[0].context.permissionMode).toBe(DEFAULT_AGENT_SETTINGS.permissionMode);
    expect(call[0].context.connection).toBe('in-app');
    expect(call[4]).toBe('desktop');
  });

  test('설정 읽기 실패 → 실행하지 않고 오류 결과', async () => {
    const handle = jest.fn();
    const r = await createInAppToolRunner({ readSettings: async () => { throw new Error('ipc'); }, handle: handle as any })(
      'x', {}, new AbortController().signal,
    );
    expect(r.isError).toBe(true);
    expect(handle).not.toHaveBeenCalled();
  });

  test('ok:false(모르는 도구) → isError 결과 — 실제 handleAgentToolCall', async () => {
    const r = await createInAppToolRunner({ readSettings: async () => null, getDeps: () => ({}) as any, handle: handleAgentToolCall })(
      'no_such_tool', {}, new AbortController().signal,
    );
    expect(r.isError).toBe(true);
    expect((r.content[0] as any).text).toContain('Unknown tool');
  });
});

test('handleAgentToolCall: platform 을 주지 않으면 desktop 목록(기존 동작)', async () => {
  const list = await handleAgentToolCall({ id: '1', method: 'tools/list' }, {} as any);
  expect(list).toEqual({ id: '1', ok: true, result: endpointToolList(AGENT_ACTIONS, 'desktop') });
  const android = await handleAgentToolCall({ id: '2', method: 'tools/list' }, {} as any, AGENT_ACTIONS, undefined, 'android');
  expect(android).toEqual({ id: '2', ok: true, result: endpointToolList(AGENT_ACTIONS, 'android') });
});

test('inAppToolDefs: 도구 목록을 ToolDef 로', () => {
  const defs = inAppToolDefs(AGENT_ACTIONS, 'desktop');
  const tools = endpointToolList(AGENT_ACTIONS, 'desktop').tools;
  expect(defs).toHaveLength(tools.length);
  expect(defs[0]).toEqual({ name: tools[0].name, description: tools[0].description, parameters: tools[0].inputSchema });
});

test('buildInAppSystemPrompt: 안내문으로 시작하고 덧붙임으로 끝난다', () => {
  const p = buildInAppSystemPrompt();
  expect(p.startsWith(AGENT_SERVER_INSTRUCTIONS)).toBe(true);
  expect(p.endsWith(IN_APP_CHAT_ADDENDUM)).toBe(true);
});
