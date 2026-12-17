/**
 * @jest-environment node
 */
// AI 에이전트 A0 — 공식 MCP SDK(@modelcontextprotocol/sdk, devDependency 전용 — 배포물에 없음)의 클라이언트가
// 우리 직접 구현 처리기에 실제로 접속해 initialize → tools/list → tools/call 을 하는 호환 검사.
// 렌더러 쪽 실제 도구 정의·처리기(agentBridge.handleAgentToolCall)를 IPC 대신 바로 이어 끝에서 끝까지 확인한다.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createMcpHttpServer, McpHttpServer } from '../agent/mcpHttpServer';
import { AGENT_SERVER_INSTRUCTIONS } from '../agent/mcpProtocol';
import { handleAgentToolCall } from '../../renderer/models/agent/agentBridge';
import type { AgentReadDeps } from '../../renderer/models/agent/agentReadTools';

const TOKEN = 'c'.repeat(64);

function scene(name: string, mains: string[] = []) {
  return {
    type: 'scene' as const,
    name,
    resolution: 'portrait',
    mains,
    slots: [[{ id: 'p1', prompt: '1girl, smile' }]],
    meta: new Map(),
    sceneUC: '',
    sceneCharacterPrompts: [],
  };
}

const session = {
  name: '테스트 프로젝트',
  scenes: new Map([
    ['a', scene('a', ['x.png'])],
    ['b', scene('b')],
    ['c', scene('c')],
  ]),
  inpaints: new Map(),
};

const deps: AgentReadDeps = {
  getSession: () => session as any,
  getOutputs: (_s, sc) => (sc.name === 'a' ? ['x.png', 'y.png'] : []),
  queue: () => ({ running: false, done: 0, total: 0, projectRemains: {}, runningProject: null }),
  modelVersion: async () => '5-full',
  modelLabel: () => 'V5 Full',
  isV5Model: () => true,
  workflowTitle: () => undefined,
  searchTags: async () => [],
  lookupTag: async () => undefined,
  workflowDef: () => undefined,
  commonSetup: () => ({ type: 'SDImageGen', preset: undefined, shared: undefined }),
  combinationCount: () => 1,
  enumerateCombinations: () => [],
  findMissingPieces: () => [],
  globalPieceLibrary: () => new Map(),
  createPrompts: async () => [],
  createCharacterPrompts: async () => [],
  lowerPromptNode: () => '',
  expandPieces: (t) => t,
  buildImageGenJob: () => undefined,
};

let server: McpHttpServer;

beforeEach(async () => {
  server = createMcpHttpServer({
    port: 0,
    getToken: () => TOKEN,
    serverInfo: { name: 'sdstudio', title: 'SDStudio', version: '0.0.0-test' },
    instructions: AGENT_SERVER_INSTRUCTIONS,
    relay: async (method, params) => {
      const res = await handleAgentToolCall({ id: 'r', method, params }, deps);
      return res.ok ? { ok: true, result: res.result } : { ok: false, error: res.error };
    },
  });
  await server.start();
});

afterEach(async () => {
  await server.close();
});

function transport(token = TOKEN) {
  return new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${server.port}/mcp`), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
  });
}

test('SDK 클라이언트: initialize → tools/list → tools/call', async () => {
  const client = new Client({ name: 'sdk-compat-test', version: '1.0.0' });
  await client.connect(transport());
  expect(client.getServerVersion()?.name).toBe('sdstudio');
  expect(client.getInstructions()).toBe(AGENT_SERVER_INSTRUCTIONS);

  const { tools } = await client.listTools();
  const tool = (name: string) => tools.find((t) => t.name === name)!;
  // 2026-12-04 통폐합 1군 — 읽기 다섯(씬 상세·미리보기·휴지통 목록은 scene_read 의 인자), 순번을 그에 맞춤
  expect(['project_overview', 'scene_read', 'tag_search', 'preset_read', 'piece_list'].every((n) => tool(n).annotations?.readOnlyHint === true)).toBe(true);
  expect(tool('prompt_search').annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false });
  expect(tool('prompt_replace').annotations).toMatchObject({ readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false });
  // 덩어리 1 파트 1-3 — 씬 삭제는 파괴적 표시, 되살리기는 편집 표시(휴지통 읽기는 읽기 전용 scene_read 의 trash)
  expect(tool('delete').annotations).toMatchObject({ readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false });
  expect(tool('trash_restore').annotations).toMatchObject({ readOnlyHint: false, destructiveHint: false, idempotentHint: true });
  for (const t of ['scene_prompt_edit', 'preset_edit', 'prompt_insert', 'scene_slots_edit', 'scene_manage', 'scene_rename', 'preset_manage', 'piece_edit'].map((n) => tool(n))) {
    expect(t.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false });
  }

  // 쓰기 도구도 SDK 로 부를 수 있다(이 deps 에는 쓰기 실행기가 없어 「연결돼 있지 않음」 오류 결과)
  const edit: any = await client.callTool({ name: 'prompt_insert', arguments: { scenes: [{ name: 'a', revision: 'r1.x.y' }], text: 'smile' } });
  expect(edit.isError).toBe(true);

  const list: any = await client.callTool({ name: 'scene_read', arguments: { limit: 2 } });
  expect(list.isError).toBeFalsy();
  expect(list.structuredContent.total).toBe(3);
  expect(list.structuredContent.nextOffset).toBe(2);

  const overview: any = await client.callTool({ name: 'project_overview', arguments: {} });
  expect(overview.structuredContent.scenes).toEqual({ count: 3, images: 2, favorites: 1 });

  // 씬 상세(scene_read 의 names — 옛 scene_detail): 없는 이름은 notFound, 미리보기(preview)는 없는 씬이면 오류 결과
  const missing: any = await client.callTool({ name: 'scene_read', arguments: { names: ['없음'] } });
  expect(missing.isError).toBeFalsy();
  expect(missing.structuredContent.notFound).toEqual(['없음']);
  const missingPreview: any = await client.callTool({ name: 'scene_read', arguments: { names: ['없음'], preview: true } });
  expect(missingPreview.isError).toBe(true);

  await expect(client.ping()).resolves.toBeDefined();
  await client.close();
});

// 묶음 5 파트 1 — 글 블록 + 그림 블록(ImageContent)과 structuredContent 가 섞인 결과도 SDK 가 받는다(요약에는 base64 없음)
test('SDK 클라이언트: image_view의 그림 블록 + structuredContent', async () => {
  const sheet = Buffer.from('fake-jpeg-sheet').toString('base64');
  (deps as any).imageView = {
    folderOf: async () => 'C:/data/outs/p/a',
    imageBookmark: () => undefined,
    rankOf: () => undefined,
    renderSheet: async () => ({ data: sheet, unreadable: [] }),
    renderSingle: async () => undefined,
    readInfo: async () => undefined,
  };
  try {
    const client = new Client({ name: 'sdk-compat-test', version: '1.0.0' });
    await client.connect(transport());
    const res: any = await client.callTool({ name: 'image_view', arguments: { scenes: ['a'] } });
    expect(res.isError).toBeFalsy();
    expect(res.content[0].type).toBe('text');
    expect(res.content.slice(1)).toEqual([{ type: 'image', data: sheet, mimeType: 'image/jpeg' }]);
    expect(res.structuredContent.shown).toBe(2);
    // recent = 최근 생성순(이름이 생성 시각이 아니면 원래 순서), 즐겨찾기 표시는 칸마다
    expect(res.structuredContent.sheets[0].cells.map((c: any) => [c.name, !!c.favorite])).toEqual([
      ['x.png', true],
      ['y.png', false],
    ]);
    expect(JSON.stringify(res.structuredContent)).not.toContain(sheet);
    expect(res.content[0].text).not.toContain(sheet);
    await client.close();
  } finally {
    delete (deps as any).imageView;
  }
});

test('SDK 클라이언트: 틀린 토큰이면 연결 실패', async () => {
  const client = new Client({ name: 'sdk-compat-test', version: '1.0.0' });
  await expect(client.connect(transport('d'.repeat(64)))).rejects.toThrow();
});
