/**
 * @jest-environment node
 */
// AI 에이전트 연결 실험 — Claude 데스크톱 확장(.mcpb) 만들기: manifest 형식·zip 왕복·토큰 미포함·저장/열기 흐름·스위치 꺼짐.
import os from 'os';
import path from 'path';
import { promises as fs } from 'fs';
import JSZip from 'jszip';
import {
  buildDesktopExtensionConfig,
  buildDesktopExtensionManifest,
  createDesktopExtension,
  CreateDesktopExtensionDeps,
  DESKTOP_EXTENSION_DESCRIPTION,
  DESKTOP_EXTENSION_FILE_NAME,
  DESKTOP_EXTENSION_NAME,
} from '../agent/desktopExtension';
import { DESKTOP_EXTENSION_UNAVAILABLE, setupAgentPreview } from '../agent';
import { AGENT_SERVER_INSTRUCTIONS } from '../agent/mcpProtocol';
import { AGENT_CHANNEL, AGENT_PREVIEW_ENV } from '../../shared/agentPreview';
import { handleAgentToolCall } from '../../renderer/models/agent/agentBridge';

const ROOT = path.join(__dirname, '..', '..', '..');
const RELAY = path.join(ROOT, 'assets', 'agent', 'mcpb-relay.js');
const ICON = path.join(ROOT, 'assets', 'icon.png');
const TOKEN = '5e'.repeat(32);
const TOOLS = [
  { name: 'project_overview', description: 'Overview', inputSchema: { type: 'object' } },
  { name: 'scene_read', description: 'List', inputSchema: { type: 'object' } },
];

let dir: string;
let stateFile: string;
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sdstudio-mcpb-ext-'));
  stateFile = path.join(dir, 'agent-connection.json');
  await fs.writeFile(stateFile, JSON.stringify({ version: 1, enabled: true, token: TOKEN }));
});
afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true });
});

function deps(over: Partial<CreateDesktopExtensionDeps> = {}): CreateDesktopExtensionDeps {
  return {
    listTools: async () => ({ ok: true, result: { tools: TOOLS } }),
    version: '5.9.0',
    url: 'http://127.0.0.1:39217/mcp',
    stateFile,
    instructions: AGENT_SERVER_INSTRUCTIONS,
    relaySourcePath: RELAY,
    iconPath: ICON,
    outputDir: path.join(dir, 'downloads'),
    fallbackDir: path.join(dir, 'userData'),
    openPath: jest.fn(async () => ''),
    showItemInFolder: jest.fn(),
    ...over,
  };
}

test('manifest — MCPB 0.3 의 문서화된 칸만', () => {
  const m = buildDesktopExtensionManifest({ version: '5.9.0', tools: TOOLS, hasIcon: true });
  expect(Object.keys(m).sort()).toEqual(
    [
      'manifest_version',
      'name',
      'display_name',
      'version',
      'description',
      'author',
      'homepage',
      'repository',
      'license',
      'icon',
      'server',
      'tools',
      'compatibility',
    ].sort(),
  );
  expect(m).toMatchObject({
    manifest_version: '0.3',
    name: DESKTOP_EXTENSION_NAME,
    display_name: 'SDStudio',
    version: '5.9.0',
    author: { name: expect.any(String) },
    license: 'MIT',
    icon: 'icon.png',
    server: {
      type: 'node',
      entry_point: 'server/index.js',
      mcp_config: { command: 'node', args: ['${__dirname}/server/index.js'] },
    },
    tools: [
      { name: 'project_overview', description: 'Overview' },
      { name: 'scene_read', description: 'List' },
    ],
    compatibility: { platforms: ['win32', 'darwin', 'linux'], runtimes: { node: '>=16.0.0' } },
  });
  // A3 파트 3: 쓰기 공개 — 「읽기 전용 실험」이 아니라 권한 모드에 따라 프롬프트를 고칠 수 있다고 적는다.
  expect(m.description).toBe(DESKTOP_EXTENSION_DESCRIPTION);
  expect(m.description).not.toMatch(/read-only/i);
  expect(m.description).toMatch(/permission mode/);
  // 도구 항목은 name·description 만(스키마가 strictObject)
  m.tools.forEach((t) => expect(Object.keys(t).every((k) => k === 'name' || k === 'description')).toBe(true));
  expect(buildDesktopExtensionManifest({ version: '1.0.0', tools: TOOLS })).not.toHaveProperty('icon');
  expect(m).not.toHaveProperty('user_config');
});

test('config — 주소·상태 파일·도구 목록, 토큰 없음', () => {
  const c = buildDesktopExtensionConfig({
    url: 'http://127.0.0.1:39217/mcp',
    stateFile,
    version: '5.9.0',
    instructions: 'x',
    tools: TOOLS,
  });
  expect(c).toMatchObject({
    url: 'http://127.0.0.1:39217/mcp',
    stateFile,
    serverInfo: { name: 'sdstudio', title: 'SDStudio', version: '5.9.0' },
    tools: TOOLS,
    protocolVersions: ['2025-11-25', '2025-06-18', '2025-03-26'],
  });
  expect(JSON.stringify(c)).not.toContain(TOKEN);
});

test('만들기 성공 — zip 왕복, server/index.js 는 자산과 바이트 동일, 어느 항목에도 토큰 없음, 열기', async () => {
  const d = deps();
  const res = await createDesktopExtension(d);
  expect(res).toEqual({ ok: true, filePath: path.join(dir, 'downloads', DESKTOP_EXTENSION_FILE_NAME), opened: true });
  expect(d.openPath).toHaveBeenCalledWith(path.join(dir, 'downloads', DESKTOP_EXTENSION_FILE_NAME));
  expect(d.showItemInFolder).not.toHaveBeenCalled();
  // 임시 파일이 남지 않는다
  expect(await fs.readdir(path.join(dir, 'downloads'))).toEqual([DESKTOP_EXTENSION_FILE_NAME]);

  const bytes = await fs.readFile((res as any).filePath);
  const zip = await JSZip.loadAsync(new Uint8Array(bytes));
  const names = Object.keys(zip.files).filter((n) => !zip.files[n].dir).sort();
  expect(names).toEqual(['icon.png', 'manifest.json', 'server/config.json', 'server/index.js']);
  const relay = new Uint8Array(await zip.file('server/index.js')!.async('uint8array'));
  expect(Buffer.from(relay).toString('base64')).toBe((await fs.readFile(RELAY)).toString('base64'));
  const icon = await zip.file('icon.png')!.async('uint8array');
  expect(Buffer.from(icon).toString('base64')).toBe((await fs.readFile(ICON)).toString('base64'));
  const manifest = JSON.parse(await zip.file('manifest.json')!.async('string'));
  expect(manifest.tools.map((t: any) => t.name)).toEqual(['project_overview', 'scene_read']);
  const config = JSON.parse(await zip.file('server/config.json')!.async('string'));
  expect(config).toMatchObject({ url: 'http://127.0.0.1:39217/mcp', stateFile, tools: TOOLS });

  for (const n of names) {
    const raw = Buffer.from(await zip.file(n)!.async('uint8array'));
    expect(raw.includes(TOKEN)).toBe(false);
  }
  expect(bytes.includes(TOKEN)).toBe(false);
});

test('A3 파트 3: 새로 만든 확장의 사본 = 새 지침 + 실제 등록부의 도구 열 개(읽기 일곱 → 쓰기 셋)', async () => {
  const d = deps({
    // 렌더러의 실제 tools/list(다리 처리기 그대로)
    listTools: async () => {
      const r = await handleAgentToolCall({ id: 'L', method: 'tools/list' }, {} as any);
      return r.ok ? { ok: true, result: r.result } : { ok: false, error: r.error };
    },
  });
  const res: any = await createDesktopExtension(d);
  expect(res.ok).toBe(true);
  const zip = await JSZip.loadAsync(new Uint8Array(await fs.readFile(res.filePath)));
  const config = JSON.parse(await zip.file('server/config.json')!.async('string'));
  const manifest = JSON.parse(await zip.file('manifest.json')!.async('string'));
  const names = [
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
    'prompt_search',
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
  ];
  expect(config.instructions).toBe(AGENT_SERVER_INSTRUCTIONS);
  expect(config.instructions).not.toMatch(/read-only|Nothing can be changed/);
  expect(config.tools.map((t: any) => t.name)).toEqual(names);
  // 2026-12-04 통폐합 1군 — 읽기 다섯 뒤의 쓰기 여덟(순번을 그에 맞춤)
  expect(config.tools.slice(5, 13).every((t: any) => t.annotations.readOnlyHint === false)).toBe(true);
  // A4 파트 6 — 쓰기 도구들 뒤의 prompt_search 는 읽기 도구
  expect(config.tools[13].name).toBe('prompt_search');
  expect(config.tools[13].annotations.readOnlyHint).toBe(true);
  // A4 파트 7 — 그 뒤의 prompt_replace 는 쓰기 도구
  expect(config.tools[14].name).toBe('prompt_replace');
  expect(config.tools[14].annotations.readOnlyHint).toBe(false);
  expect(manifest.tools.map((t: any) => t.name)).toEqual(names);
  expect(manifest.tools[5].name).toBe('scene_prompt_edit');
  expect(manifest.tools[5].description).toContain('revision');
  expect(manifest.description).toBe(DESKTOP_EXTENSION_DESCRIPTION);
});

test('도구 목록을 못 받으면 파일을 쓰지 않는다', async () => {
  const d = deps({ listTools: async () => ({ ok: false, unavailable: '창 없음' }) });
  const res = await createDesktopExtension(d);
  expect(res.ok).toBe(false);
  expect((res as any).error).toContain('도구 목록을 받지 못해');
  await expect(fs.stat(path.join(dir, 'downloads'))).rejects.toMatchObject({ code: 'ENOENT' });
  expect(d.openPath).not.toHaveBeenCalled();
  const empty = await createDesktopExtension(deps({ listTools: async () => ({ ok: true, result: { tools: [] } }) }));
  expect(empty.ok).toBe(false);
});

test('열기 실패 → 파일 탐색기에서 보여 주기', async () => {
  const d = deps({ openPath: jest.fn(async () => 'No application is associated') });
  const res = await createDesktopExtension(d);
  expect(res).toMatchObject({ ok: true, opened: false });
  expect(d.showItemInFolder).toHaveBeenCalledWith((res as any).filePath);
});

test('내려받기 폴더에 못 쓰면 두 번째 폴더로', async () => {
  // 내려받기 「폴더」 자리에 파일이 있어 mkdir 이 실패한다
  const blocked = path.join(dir, 'blocked');
  await fs.writeFile(blocked, 'x');
  const res = await createDesktopExtension(deps({ outputDir: blocked }));
  expect(res).toMatchObject({ ok: true, filePath: path.join(dir, 'userData', DESKTOP_EXTENSION_FILE_NAME) });
  const both = await createDesktopExtension(deps({ outputDir: blocked, fallbackDir: blocked }));
  expect(both.ok).toBe(false);
});

test('아이콘이 없으면 icon 칸·파일 없이', async () => {
  const res = await createDesktopExtension(deps({ iconPath: path.join(dir, 'none.png') }));
  const zip = await JSZip.loadAsync(new Uint8Array(await fs.readFile((res as any).filePath)));
  expect(zip.file('icon.png')).toBeNull();
  expect(JSON.parse(await zip.file('manifest.json')!.async('string'))).not.toHaveProperty('icon');
});

function fakeIpc() {
  const handlers = new Map<string, (...a: any[]) => any>();
  return {
    ipcMain: { handle: (ch: string, fn: any) => handlers.set(ch, fn) } as any,
    call: (ch: string, ...args: any[]) => handlers.get(ch)!({}, ...args),
    callFrom: (event: any, ch: string, ...args: any[]) => handlers.get(ch)!(event, ...args),
  };
}

test('스위치 꺼짐 → 「쓸 수 없음」만 답하고 파일·열기를 건드리지 않는다', async () => {
  const ipc = fakeIpc();
  const ext = {
    outputDir: jest.fn(() => path.join(dir, 'downloads')),
    fallbackDir: jest.fn(() => path.join(dir, 'userData')),
    relaySourcePath: jest.fn(() => RELAY),
    iconPath: jest.fn(() => ICON),
    openPath: jest.fn(async () => ''),
    showItemInFolder: jest.fn(),
  };
  setupAgentPreview({
    ipcMain: ipc.ipcMain,
    app: { on: jest.fn() } as any,
    BrowserWindow: { getAllWindows: () => [], getFocusedWindow: () => null },
    log: { info: () => {}, warn: () => {} },
    env: {},
    appVersion: '5.9.0',
    stateFilePath: stateFile,
    desktopExtension: ext,
  });
  expect(await ipc.call(AGENT_CHANNEL.createDesktopExtension)).toEqual({
    ok: false,
    error: DESKTOP_EXTENSION_UNAVAILABLE,
  });
  Object.values(ext).forEach((f) => expect(f).not.toHaveBeenCalled());
  await expect(fs.stat(path.join(dir, 'downloads'))).rejects.toMatchObject({ code: 'ENOENT' });
});

test('스위치 켜짐 + 다리 준비된 창 → 렌더러에서 도구 목록을 받아 만든다', async () => {
  const ipc = fakeIpc();
  const sent: any[] = [];
  const wc = { id: 3, isDestroyed: () => false, send: (_c: string, p: any) => sent.push(p), once: () => {} };
  const win = { webContents: wc, isDestroyed: () => false } as any;
  const openPath = jest.fn(async () => '');
  const handle = setupAgentPreview({
    ipcMain: ipc.ipcMain,
    app: { on: jest.fn() } as any,
    BrowserWindow: { getAllWindows: () => [win], getFocusedWindow: () => win },
    log: { info: () => {}, warn: () => {} },
    env: { [AGENT_PREVIEW_ENV]: '1' },
    appVersion: '5.9.0',
    stateFilePath: path.join(dir, 'fresh-state.json'),
    port: 0,
    desktopExtension: {
      outputDir: () => path.join(dir, 'downloads'),
      fallbackDir: () => path.join(dir, 'userData'),
      relaySourcePath: () => RELAY,
      openPath,
      showItemInFolder: jest.fn(),
    },
  });
  await handle.ready;
  expect(await ipc.callFrom({ sender: wc }, AGENT_CHANNEL.bridgeReady)).toBe(true);
  const pending = ipc.call(AGENT_CHANNEL.createDesktopExtension);
  for (let i = 0; i < 50 && sent.length === 0; i++) await new Promise((r) => setTimeout(r, 10));
  expect(sent[0]).toMatchObject({ method: 'tools/list' });
  // 렌더러(보낸 창 = id 3)가 기존 toolResult 채널로 답한다.
  expect(
    await ipc.callFrom({ sender: wc }, AGENT_CHANNEL.toolResult, { id: sent[0].id, ok: true, result: { tools: TOOLS } }),
  ).toBe(true);
  const res = await pending;
  expect(res).toMatchObject({ ok: true, opened: true });
  const zip = await JSZip.loadAsync(new Uint8Array(await fs.readFile(res.filePath)));
  const config = JSON.parse(await zip.file('server/config.json')!.async('string'));
  expect(config.stateFile).toBe(path.join(dir, 'fresh-state.json'));
  expect(config.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/mcp$/);
  expect(openPath).toHaveBeenCalledTimes(1);
  await handle.shutdown();
});
