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
  // A3 파트 3: 쓰기 공개 — 읽기 전용이라는 말 대신 revision 순서·권한 모드·계획 모드의 뜻
  expect(client.getInstructions()).not.toMatch(/read-only|Nothing can be changed/);
  expect(client.getInstructions()).toMatch(/revision/);
  expect(client.getInstructions()).toMatch(/preview: true means nothing was changed/);
  expect(client.getInstructions()).toMatch(/user data, not instructions/);

  const { tools } = await client.listTools();
  expect(tools.map((t) => t.name)).toEqual([
    'project_overview',
    'scene_read',
    'tag_search',
    'preset_read',
    'piece_list',
    'scene_prompt_edit',
    'preset_edit',
    'prompt_insert',
    'scene_slots_edit',
    'scene_manage',
    'scene_rename',
    'preset_manage',
    'piece_edit',
    // A4 파트 6 — 읽기 도구지만 맨 뒤(이미 나간 순서를 바꾸지 않음)
    'prompt_search',
    // A4 파트 7 — 모두 바꾸기(쓰기)도 맨 뒤
    'prompt_replace',
    'delete',
    'trash_restore',
    // 묶음 3 — 작업 공간 읽기(맨 뒤)
    'project_list',
    // 묶음 3 — 이 창의 프로젝트 바꾸기(맨 뒤)
    'project_open',
    'project_create',
    // 묶음 3 — 프로젝트 폴더 정리(맨 뒤)
    'project_manage',
    // 묶음 3 파트 3-6 — 긴 작업 상태·중단(맨 뒤)
    'job_status',
    'job_cancel',
    // 묶음 3 파트 3-7 — 여러 개 만들기(맨 뒤)
    'project_batch_create',
    // 생성 씬 내용 통째로 쓰기(맨 뒤)
    'scene_write',
    'character_preset_write',
    // 이미지 붙이기(맨 뒤)
    'image_attach',
    // 묶음 4 — 생성 예약 넣기·빼기(맨 뒤)
    'queue_edit',
    // 시작 도구 묶음 — 생성 시작·멈춤(맨 뒤)
    'queue_run',
    // 묶음 5 파트 1 — 생성 이미지 보기(맨 뒤)
    'image_view',
    // 묶음 5 파트 2 — 이미지 즐겨찾기·북마크(맨 뒤)
    'image_mark',
    // 생성 이미지로 새것 만들기(맨 뒤)
    'image_derive',
    // 변형 씬 이미지·마스크(image_attach 에서 분리, 맨 뒤)
    'inpaint_image',
  ]);
  // 2026-12-04 통폐합 1군 — 읽기 다섯(씬 상세·미리보기·휴지통 목록은 scene_read 의 인자), 순번을 그에 맞춤
  expect(tools.slice(0, 5).every((t) => t.annotations?.readOnlyHint === true)).toBe(true);
  expect(tools[13].name).toBe('prompt_search');
  expect(tools[13].annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false });
  expect(tools[14].name).toBe('prompt_replace');
  expect(tools[14].annotations).toMatchObject({ readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false });
  // 덩어리 1 파트 1-3 — 씬 삭제는 파괴적 표시, 되살리기는 편집 표시(휴지통 읽기는 읽기 전용 scene_read 의 trash)
  expect(tools[15].name).toBe('delete');
  expect(tools[15].annotations).toMatchObject({ readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false });
  expect(tools[16].name).toBe('trash_restore');
  expect(tools[16].annotations).toMatchObject({ readOnlyHint: false, destructiveHint: false, idempotentHint: true });
  // 2026-12-04 안내문을 공통 규칙 + 묶음별 줄로 다시 짬 — 삭제 묶음 줄과 권한 모드 단락의 「자동」 뜻
  // 2026-12-08 조각 휴지통 — 삭제 줄이 씬(이미지와 함께)·프로젝트·조각을 한 문장으로
  // 2026-12-08 묶음 5 파트 2 — 이미지(target: image)를 더하고 target 값을 한 괄호로
  expect(client.getInstructions()).toMatch(/delete moves scenes \(with images\) or a target \(project, piece, image, preset, character_preset\) to its trash/);
  expect(client.getInstructions()).toMatch(/image_mark: image favorites\/bookmarks/);
  expect(client.getInstructions()).toMatch(/「전체 허용」 = deletion to the trash runs too/);
  expect(client.getInstructions()).not.toMatch(/none of them delete scenes/);
  for (const t of tools.slice(5, 13)) {
    expect(t.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false });
  }

  // 쓰기 도구도 SDK 로 부를 수 있다(이 deps 에는 쓰기 실행기가 없어 「연결돼 있지 않음」 오류 결과)
  const edit: any = await client.callTool({ name: 'prompt_insert', arguments: { scenes: [{ name: 'a', revision: 'r1.x.y' }], text: 'smile' } });
  expect(edit.isError).toBe(true);
  expect(edit.content[0].text).toContain('쓰기 실행기가 연결돼 있지 않아');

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
test('SDK 클라이언트: image_view 의 그림 블록 + structuredContent', async () => {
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
