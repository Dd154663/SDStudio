import type { SaveLocationInsideInstall } from '../../shared/installDir';
import type {
  CheckWritableOptions,
  CheckWritableResult,
  SaveLocationSubdirWarning,
} from '../../shared/saveLocationChange';
import { Config } from '../../main/config';
import {
  EncodeVibeImageInput,
  ImageAugmentInput,
  ImageUpscaleInput,
  ImageGenInput,
  ImageGenService,
  LoginValidity,
} from './imageGen';
import { Backend, ExternalImageReadResult, FileEntry, ResizeImageInput, SelectFileOptions } from '../backend';
import { assertDeletableDirPath } from './dataPathGuard';
import { GenerateImageOptions, resolveRequestToken } from './requestToken';
import { NovelAiFetcher, NovelAiImageGenService } from './genVendors/nai';
import { createNaiApiError } from './genVendors/naiErrors';
import {
  NaiRequestOptions,
  RecentRequestOptions,
  REQUEST_TIMEOUT_BASE_MS,
  throwIfAborted,
  withRequestTimeout,
} from '../models/requestTiming';
import { ImageContextAlt, SceneContextAlt } from '../models/types';
import { embedSDStudioMetadataInPngBase64 } from '../../shared/sdstudioImageMetadata';
import {
  DRIVE_AUTH_CHANNEL,
  DriveAuthConnectResult,
  DriveAuthError,
  DriveAuthStatus,
  isDriveAuthErrorCode,
} from '../../shared/googleDriveAuth';
import {
  DRIVE_FILE_CHANNEL,
  DriveBackupItem,
  DriveDownloadIpcResult,
  DriveDownloadProgress,
  DriveFileMeta,
  DriveListIpcResult,
  DriveListResult,
  DriveTrashIpcResult,
  DriveUploadError,
  DriveUploadProgress,
  DriveUploadResult,
  isDriveUploadErrorCode,
} from '../../shared/googleDrive';
import { DEV_NAI_API_BASE_CHANNEL } from '../../shared/naiEndpoints';
import {
  AGENT_CHANNEL,
  AGENT_UNAVAILABLE_STATUS,
  type AgentConnectionInfo,
  type AgentDesktopExtensionResult,
  type AgentStatus,
  type AgentStdioConfigsResult,
  type AgentToolCallCancel,
  type AgentToolCallRequest,
  type AgentToolCallResponse,
} from '../../shared/agentPreview';
import type { AgentSettings, AgentSettingsPatch } from '../../shared/agentSettings';
import {
  AGENT_CHAT_CHANNEL,
  type AgentChatConversationLoaded,
  type AgentChatConversationMeta,
  type AgentChatAttachmentLoaded,
  type AgentChatAttachmentSave,
  type AgentChatConversationSave,
  type AgentChatConversationSaveResult,
  type AgentChatInstructionsInput,
  type AgentChatModelsRequest,
  type AgentChatProfileInput,
  type AgentChatRequest,
  type AgentChatResponse,
  type AgentChatStreamChunk,
  type AgentChatSaveResult,
  type AgentChatState,
} from '../../shared/agentChat';

// { ok:false, code, detail } IPC 결과 → DriveUploadError(모르는 코드는 unknown).
function driveFileError(res: any): DriveUploadError {
  const code = res && isDriveUploadErrorCode(res.code) ? res.code : 'unknown';
  return new DriveUploadError(code, res && typeof res.detail === 'string' ? res.detail : undefined);
}

const invoke = window.electron?.ipcRenderer?.invoke;

class ElectronFetcher implements NovelAiFetcher {
  // 호출별 타임아웃(기본 120초, requestTiming) — 시간이 다 되거나 큐 시도가 폐기되면
  // fetch 를 abort 해 진행 중 요청을 실제로 끊는다(본문 읽기까지 포함).
  async fetchArrayBuffer(
    url: string,
    body: any,
    headers: any,
    options?: NaiRequestOptions,
  ): Promise<ArrayBuffer> {
    const timeoutMs = options?.timeoutMs ?? REQUEST_TIMEOUT_BASE_MS;
    return await withRequestTimeout(
      timeoutMs,
      async (signal) => {
        const response = await fetch(url, {
          body: JSON.stringify(body),
          headers: headers,
          method: 'POST',
          signal,
        });
        if (!response.ok) {
          const detail = await response.text().catch(() => '');
          const correlationId =
            response.headers.get('x-correlation-id') ??
            response.headers.get('x-request-id') ??
            response.headers.get('cf-ray') ??
            undefined;
          throw createNaiApiError(response.status, detail, correlationId);
        }
        return await response.arrayBuffer();
      },
      options?.signal,
    );
  }
}

export class ElectornBackend extends Backend {
  private imageGenService: ImageGenService;
  constructor() {
    super();
    // 개발자용 API 주소 전환(shared/naiEndpoints.ts) — main 이 읽은 환경 변수 값(없으면 null)을 1회 받는다.
    this.imageGenService = new NovelAiImageGenService(
      new ElectronFetcher(),
      invoke ? invoke(DEV_NAI_API_BASE_CHANNEL) : undefined,
    );
  }

  // 로그인 토큰 — 저장 경로(saveLocation)와 무관하게 이 PC 전역(userData,
  // config.json 과 동일 위치)에 보관한다. 종전에는 데이터 루트(APP_DIR)에 있어
  // 저장 경로를 바꾸면 로그인이 풀렸다. 구 위치 토큰은 발견 시 전역으로 1회
  // 이관하고, 원본은 구버전 롤백 호환을 위해 남겨둔다(전역본이 있으면 무시됨).
  private async readToken(): Promise<string> {
    try {
      return await invoke('read-global-file', 'TOKEN.txt');
    } catch (e: any) {
      if (!String(e?.message || e).includes('ENOENT')) throw e;
      const legacy = await invoke('read-file', 'TOKEN.txt');
      // 부재일 때만 구 위치를 이관한다. 일시 읽기 오류는 위에서 그대로 전파한다.
      // 이관 쓰기 실패는 이번 호출을 막지 않고 다음에 재시도한다.
      try {
        await invoke('write-global-file', 'TOKEN.txt', legacy);
      } catch (e2) {}
      return legacy;
    }
  }

  private async writeToken(token: string): Promise<void> {
    await invoke('write-global-file', 'TOKEN.txt', token);
  }

  async readTokenProfileData(): Promise<string | undefined> {
    try {
      return await invoke('read-global-file', 'TOKEN_PROFILES.json');
    } catch (e: any) {
      if (String(e?.message || e).includes('ENOENT')) return undefined;
      throw e;
    }
  }

  async writeTokenProfileData(data: string): Promise<void> {
    await invoke('write-global-file', 'TOKEN_PROFILES.json', data);
  }

  async getConfig(): Promise<Config> {
    return await invoke('get-config');
  }

  async setConfig(newConfig: Config): Promise<void> {
    await invoke('set-config', newConfig);
    this.imageGenService.invalidateConfigCache?.();
  }

  async getVersion(): Promise<string> {
    return await invoke('get-version');
  }

  async openWebPage(url: string): Promise<void> {
    await invoke('open-web-page', url);
  }

  async generateImage(arg: ImageGenInput, options?: GenerateImageOptions): Promise<void> {
    // 요청별 토큰(부스트 B0) — 없으면 종전처럼 TOKEN.txt.
    const token = await resolveRequestToken(options, () => this.readToken());
    let res = await this.imageGenService.generateImage(token, arg);
    if (arg.sdstudioMetadata) {
      try {
        res = embedSDStudioMetadataInPngBase64(res, arg.sdstudioMetadata);
      } catch (e) {
        console.warn('SDStudio 생성 메타데이터 삽입 실패(원본 저장):', e);
      }
    }
    // 폐기된 시도(바깥 타임아웃)의 늦은 결과는 저장하지 않는다.
    throwIfAborted(arg.request?.signal);
    await this.writeDataFile(arg.outputFilePath, res);
  }

  async augmentImage(arg: ImageAugmentInput): Promise<void> {
    const token = await this.readToken();
    const res = await this.imageGenService.augmentImage(token, arg);
    throwIfAborted(arg.request?.signal);
    await this.writeDataFile(arg.outputFilePath, res);
  }

  async getRemainCredits(options?: RecentRequestOptions): Promise<number> {
    const token = await this.readToken();
    return await this.imageGenService.getRemainCredits(token, options);
  }

  async upscaleImage(arg: ImageUpscaleInput): Promise<void> {
    const token = await this.readToken();
    const res = await this.imageGenService.upscaleImage(token, arg);
    throwIfAborted(arg.request?.signal);
    await this.writeDataFile(arg.outputFilePath, res);
  }

  async getOpusUsageStatus(options?: RecentRequestOptions) {
    const token = await this.readToken();
    return await this.imageGenService.getOpusUsageStatus(token, options);
  }

  async getOpusUsageStatusForToken(token: string, options?: RecentRequestOptions) {
    return await this.imageGenService.getOpusUsageStatus(token, options);
  }

  async login(email: string, password: string): Promise<void> {
    const token = await this.imageGenService.login(email, password);
    await this.writeToken(token.accessToken);
  }

  async loginWithToken(token: string): Promise<void> {
    await this.writeToken(token);
  }

  async validateToken(token: string): Promise<LoginValidity> {
    return await this.imageGenService.validateToken(token);
  }

  async validateLogin(): Promise<LoginValidity> {
    let token: string;
    try {
      token = await this.readToken();
    } catch (e: any) {
      return String(e?.message || e).includes('ENOENT') ? 'invalid' : 'error';
    }
    return await this.imageGenService.validateToken(token);
  }

  async readLoginToken(): Promise<string | undefined> {
    try {
      const token = (await this.readToken()).trim();
      return token || undefined;
    } catch (e: any) {
      if (String(e?.message || e).includes('ENOENT')) return undefined;
      throw e;
    }
  }

  async encodeVibeImage(arg: EncodeVibeImageInput): Promise<string> {
    const token = await this.readToken();
    return await this.imageGenService.encodeVibeImage(token, arg);
  }

  async showFile(arg: string): Promise<void> {
    await invoke('show-file', arg);
  }

  async publishExport(arg: string): Promise<void> {
    await invoke('publish-export', arg);
  }

  async saveExportToDownloads(arg: string): Promise<string> {
    return await invoke('save-export-to-downloads', arg);
  }

  // ─── Google 드라이브 연동 인증 (드라이브 API ①) — main IPC 위임 ───
  driveAuthSupported(): boolean {
    return true;
  }

  async driveAuthStatus(): Promise<DriveAuthStatus> {
    return await invoke(DRIVE_AUTH_CHANNEL.status);
  }

  async driveAuthConnect(): Promise<DriveAuthStatus> {
    const res: DriveAuthConnectResult = await invoke(DRIVE_AUTH_CHANNEL.connect);
    if (res && res.ok) return res.status;
    const code = res && isDriveAuthErrorCode(res.code) ? res.code : 'unknown';
    throw new DriveAuthError(code, res && !res.ok ? res.detail : undefined);
  }

  async driveAuthCancel(): Promise<void> {
    await invoke(DRIVE_AUTH_CHANNEL.cancel);
  }

  async driveAuthDisconnect(): Promise<void> {
    await invoke(DRIVE_AUTH_CHANNEL.disconnect);
  }

  onDriveAuthChanged(callback: (status: DriveAuthStatus) => void): () => void {
    return window.electron.ipcRenderer.on(DRIVE_AUTH_CHANNEL.changed, callback);
  }

  async driveAuthConnected(): Promise<boolean> {
    return !!(await invoke(DRIVE_AUTH_CHANNEL.connected));
  }

  // PC 는 출처 선택 뒤 input.click() 이 막히지 않아(대화상자 클릭이 사용자 활성화) 쓰지 않는다.
  driveAuthConnectedHint(): boolean {
    return false;
  }

  // ─── Google 드라이브 올리기 (드라이브 API ②) — main IPC 위임 ───
  // 진행률은 이 창으로만 오는 drive-upload-progress 를 올리기 동안만 구독한다.
  async driveUpload(
    exportsPath: string,
    meta: { kind: string; name?: string },
    onProgress?: (p: DriveUploadProgress) => void,
  ): Promise<DriveFileMeta> {
    const unsubscribe = onProgress
      ? window.electron.ipcRenderer.on(DRIVE_FILE_CHANNEL.uploadProgress, (p: any) => {
          if (p && typeof p.sent === 'number' && typeof p.total === 'number') onProgress(p);
        })
      : () => {};
    let res: DriveUploadResult;
    try {
      res = await invoke(DRIVE_FILE_CHANNEL.upload, {
        exportsPath,
        kind: meta.kind,
        ...(meta.name ? { name: meta.name } : {}),
      });
    } finally {
      unsubscribe();
    }
    if (res && res.ok) return res.file;
    const code = res && isDriveUploadErrorCode(res.code) ? res.code : 'unknown';
    throw new DriveUploadError(code, res && !res.ok ? res.detail : undefined);
  }

  async driveUploadCancel(): Promise<void> {
    await invoke(DRIVE_FILE_CHANNEL.uploadCancel);
  }

  async driveOpenFile(webViewLink: string): Promise<void> {
    await invoke(DRIVE_FILE_CHANNEL.openFile, webViewLink);
  }

  // ─── Google 드라이브 목록·받기·휴지통 (드라이브 API ③) — main IPC 위임 ───
  async driveList(): Promise<DriveListResult> {
    const res: DriveListIpcResult = await invoke(DRIVE_FILE_CHANNEL.list);
    if (res && res.ok) {
      return {
        items: Array.isArray(res.items) ? res.items : [],
        ...(res.folderLink ? { folderLink: res.folderLink } : {}),
      };
    }
    throw driveFileError(res);
  }

  // 진행률은 이 창으로만 오는 drive-download-progress 를 받기 동안만 구독한다.
  async driveDownload(
    item: Pick<DriveBackupItem, 'id' | 'name' | 'size'>,
    opts: { toDownloads?: boolean },
    onProgress?: (p: DriveDownloadProgress) => void,
  ): Promise<string> {
    const unsubscribe = onProgress
      ? window.electron.ipcRenderer.on(DRIVE_FILE_CHANNEL.downloadProgress, (p: any) => {
          if (p && typeof p.received === 'number' && typeof p.total === 'number') onProgress(p);
        })
      : () => {};
    let res: DriveDownloadIpcResult;
    try {
      res = await invoke(DRIVE_FILE_CHANNEL.download, {
        fileId: item.id,
        name: item.name,
        ...(typeof item.size === 'number' ? { size: item.size } : {}),
        ...(opts.toDownloads ? { toDownloads: true } : {}),
      });
    } finally {
      unsubscribe();
    }
    if (res && res.ok) return res.path;
    throw driveFileError(res);
  }

  async driveDownloadCancel(): Promise<void> {
    await invoke(DRIVE_FILE_CHANNEL.downloadCancel);
  }

  async driveTrash(fileId: string): Promise<void> {
    const res: DriveTrashIpcResult = await invoke(DRIVE_FILE_CHANNEL.trash, { fileId });
    if (res && res.ok) return;
    throw driveFileError(res);
  }

  async driveCleanupDownload(fileId: string): Promise<void> {
    try {
      await invoke(DRIVE_FILE_CHANNEL.cleanupDownload, { fileId });
    } catch (e) {
      /* 정리 실패는 무시 */
    }
  }

  async openPath(arg: string): Promise<void> {
    await invoke('open-path', arg);
  }

  async copyToDownloads(path: string, subfolder?: string): Promise<void> {
    return;
  }

  // PC 다운로드는 저장 폴더(writeDataFileAbsolute·existFileAbsolute)를 쓰므로 의도된 no-op.
  async existInDownloads(name: string): Promise<boolean> {
    return false;
  }

  async zipFiles(files: FileEntry[], outPath: string): Promise<void> {
    await invoke('zip-files', files, outPath);
  }

  async unzipFiles(zipPath: string, outPath: string): Promise<void> {
    await invoke('unzip-files', zipPath, outPath);
  }

  async getFreeSpace(): Promise<number | null> {
    return await invoke('get-free-space');
  }

  async getRuntimeDiag(): Promise<{ cpus: number; uvThreadpool: number } | null> {
    return await invoke('get-runtime-diag');
  }

  async getBootWarnings(): Promise<{
    saveLocationFallback: { attempted: string; code: string } | null;
    configLoadFailure: { path: string; code: string } | null;
    saveLocationInsideInstall: SaveLocationInsideInstall | null;
    saveLocationSubdirWarning: SaveLocationSubdirWarning | null;
  } | null> {
    return await invoke('get-boot-warnings');
  }

  async getDataRoot(): Promise<string> {
    return await invoke('get-data-root');
  }

  async backupFailedConfig(): Promise<string> {
    return await invoke('backup-failed-config');
  }

  async checkWritable(
    absolutePath: string,
    options?: CheckWritableOptions,
  ): Promise<CheckWritableResult> {
    return await invoke('check-writable', absolutePath, options);
  }

  // ─── AI 에이전트 A0 — main IPC 위임(스위치가 없으면 main 이 「없음」만 답한다) ───
  async agentStatus(): Promise<AgentStatus> {
    return (await invoke(AGENT_CHANNEL.status)) ?? AGENT_UNAVAILABLE_STATUS;
  }

  async agentSetEnabled(enabled: boolean): Promise<AgentStatus> {
    return (await invoke(AGENT_CHANNEL.setEnabled, enabled)) ?? AGENT_UNAVAILABLE_STATUS;
  }

  async agentRegenerateToken(): Promise<AgentStatus> {
    return (await invoke(AGENT_CHANNEL.regenerateToken)) ?? AGENT_UNAVAILABLE_STATUS;
  }

  async agentConnectionInfo(): Promise<AgentConnectionInfo | null> {
    return (await invoke(AGENT_CHANNEL.connectionInfo)) ?? null;
  }

  async agentBridgeReady(): Promise<void> {
    await invoke(AGENT_CHANNEL.bridgeReady);
  }

  onAgentToolCall(callback: (request: AgentToolCallRequest) => void): () => void {
    return window.electron.ipcRenderer.on(AGENT_CHANNEL.toolCall, callback);
  }

  async agentSendToolResult(response: AgentToolCallResponse): Promise<void> {
    await invoke(AGENT_CHANNEL.toolResult, response);
  }

  onAgentToolCancel(callback: (cancel: AgentToolCallCancel) => void): () => void {
    return window.electron.ipcRenderer.on(AGENT_CHANNEL.toolCancel, callback);
  }

  async agentRequestAttention(on: boolean): Promise<void> {
    await invoke(AGENT_CHANNEL.attention, on);
  }

  async agentCreateDesktopExtension(): Promise<AgentDesktopExtensionResult> {
    return (
      (await invoke(AGENT_CHANNEL.createDesktopExtension)) ?? {
        ok: false,
        error: 'Claude 데스크톱 확장을 만들 수 없습니다.',
      }
    );
  }

  async agentStdioConfigs(): Promise<AgentStdioConfigsResult> {
    return (
      (await invoke(AGENT_CHANNEL.stdioConfigs)) ?? {
        ok: false,
        error: '다른 도구용 설정을 만들 수 없습니다.',
      }
    );
  }

  async agentSettings(): Promise<AgentSettings | null> {
    return (await invoke(AGENT_CHANNEL.settings)) ?? null;
  }

  async agentSetSettings(patch: AgentSettingsPatch): Promise<AgentSettings | null> {
    return (await invoke(AGENT_CHANNEL.setSettings, patch)) ?? null;
  }

  // ─── 앱 안 대화 — 키는 main 이 쥐고 돌려주지 않는다(shared/agentChat.ts). 스위치가 없으면 main 이 null·unavailable ───
  async agentChatState(): Promise<AgentChatState | null> {
    return (await invoke(AGENT_CHAT_CHANNEL.state)) ?? null;
  }

  async agentChatSaveProfile(input: AgentChatProfileInput): Promise<AgentChatSaveResult | null> {
    return (await invoke(AGENT_CHAT_CHANNEL.saveProfile, input)) ?? null;
  }

  async agentChatDeleteProfile(id: string): Promise<AgentChatState | null> {
    return (await invoke(AGENT_CHAT_CHANNEL.deleteProfile, id)) ?? null;
  }

  async agentChatSetActive(id: string): Promise<AgentChatState | null> {
    return (await invoke(AGENT_CHAT_CHANNEL.setActive, id)) ?? null;
  }

  // 스트리밍 조각: 구독 하나 + requestId → 콜백 표(요청이 끝나면 표에서 빼고, 표가 비면 구독을 푼다).
  private agentChatChunkHandlers = new Map<string, (text: string) => void>();
  private agentChatChunkUnsubscribe: (() => void) | null = null;

  private agentChatWatchChunks(requestId: string, onChunk: (text: string) => void): () => void {
    this.agentChatChunkHandlers.set(requestId, onChunk);
    if (!this.agentChatChunkUnsubscribe) {
      this.agentChatChunkUnsubscribe = window.electron.ipcRenderer.on(
        AGENT_CHAT_CHANNEL.streamChunk,
        (chunk: AgentChatStreamChunk) => {
          if (!chunk || typeof chunk.requestId !== 'string' || typeof chunk.text !== 'string') return;
          this.agentChatChunkHandlers.get(chunk.requestId)?.(chunk.text);
        },
      );
    }
    return () => {
      if (this.agentChatChunkHandlers.get(requestId) === onChunk) this.agentChatChunkHandlers.delete(requestId);
      if (this.agentChatChunkHandlers.size === 0 && this.agentChatChunkUnsubscribe) {
        this.agentChatChunkUnsubscribe();
        this.agentChatChunkUnsubscribe = null;
      }
    };
  }

  async agentChatRequest(request: AgentChatRequest, onChunk?: (text: string) => void): Promise<AgentChatResponse> {
    const stop = onChunk && request?.stream ? this.agentChatWatchChunks(request.requestId, onChunk) : null;
    try {
      return (
        (await invoke(AGENT_CHAT_CHANNEL.request, request)) ?? {
          ok: false,
          reason: 'unavailable',
          message: '이 환경에서는 앱 안 대화를 쓸 수 없습니다.',
        }
      );
    } finally {
      stop?.();
    }
  }

  async agentChatModels(request: AgentChatModelsRequest): Promise<AgentChatResponse> {
    return (
      (await invoke(AGENT_CHAT_CHANNEL.models, request)) ?? {
        ok: false,
        reason: 'unavailable',
        message: '이 환경에서는 앱 안 대화를 쓸 수 없습니다.',
      }
    );
  }

  async agentChatCancel(requestId: string): Promise<void> {
    await invoke(AGENT_CHAT_CHANNEL.cancel, requestId);
  }

  async agentChatSaveInstructions(input: AgentChatInstructionsInput): Promise<AgentChatState | null> {
    return (await invoke(AGENT_CHAT_CHANNEL.saveInstructions, input)) ?? null;
  }

  async agentChatConversationList(): Promise<AgentChatConversationMeta[] | null> {
    return (await invoke(AGENT_CHAT_CHANNEL.conversationList)) ?? null;
  }

  async agentChatConversationLoad(id: string): Promise<AgentChatConversationLoaded | null> {
    return (await invoke(AGENT_CHAT_CHANNEL.conversationLoad, id)) ?? null;
  }

  async agentChatConversationSave(input: AgentChatConversationSave): Promise<AgentChatConversationSaveResult> {
    return (
      (await invoke(AGENT_CHAT_CHANNEL.conversationSave, input)) ?? {
        ok: false,
        reason: 'unavailable',
        message: '이 환경에서는 대화를 저장할 수 없습니다.',
      }
    );
  }

  async agentChatConversationDelete(id: string): Promise<AgentChatConversationMeta[] | null> {
    return (await invoke(AGENT_CHAT_CHANNEL.conversationDelete, id)) ?? null;
  }

  async agentChatAttachmentSave(input: AgentChatAttachmentSave): Promise<boolean> {
    return (await invoke(AGENT_CHAT_CHANNEL.attachmentSave, input)) === true;
  }

  async agentChatAttachmentLoad(conversationId: string, index: number): Promise<AgentChatAttachmentLoaded | null> {
    return (await invoke(AGENT_CHAT_CHANNEL.attachmentLoad, { conversationId, index })) ?? null;
  }

  async agentChatAttachmentCopy(from: string, to: string): Promise<boolean> {
    return (await invoke(AGENT_CHAT_CHANNEL.attachmentCopy, { from, to })) === true;
  }

  async searchTags(word: string, category?: number): Promise<any> {
    return await invoke('search-tags', word, category);
  }

  async lookupTag(word: string): Promise<any> {
    return await invoke('lookup-tag', word);
  }

  async loadPiecesDB(pieces: string[]): Promise<void> {
    await invoke('load-pieces-db', pieces);
  }

  async searchPieces(word: string): Promise<any> {
    return await invoke('search-pieces', word);
  }

  async listFiles(arg: string): Promise<string[]> {
    return await invoke('list-files', arg);
  }

  async listFilesWithStats(arg: string): Promise<any[]> {
    return await invoke('list-files-with-stats', arg);
  }

  async readFile(filename: string): Promise<string> {
    return await invoke('read-file', filename);
  }

  async writeFile(filename: string, data: string): Promise<void> {
    await invoke('write-file', filename, data);
  }

  async copyFile(src: string, dest: string): Promise<void> {
    await invoke('copy-file', src, dest);
  }

  async copyFileToAbsolute(src: string, absoluteDest: string): Promise<'copied' | 'same-file'> {
    return await invoke('copy-file-absolute', src, absoluteDest);
  }

  async convertToWebp(src: string, dest: string, quality: number): Promise<void> {
    await invoke('convert-to-webp', src, dest, quality);
  }

  async readDataFile(arg: string): Promise<string> {
    return await invoke('read-data-file', arg);
  }

  async writeDataFile(filename: string, data: string): Promise<void> {
    await invoke('write-data-file', filename, data);
  }

  async writeDataFileAbsolute(absolutePath: string, data: string): Promise<void> {
    await invoke('write-data-file-absolute', absolutePath, data);
  }

  async existFileAbsolute(absolutePath: string): Promise<boolean> {
    return await invoke('exist-file-absolute', absolutePath);
  }

  async renameFile(oldfile: string, newfile: string): Promise<void> {
    await invoke('rename-file', oldfile, newfile);
  }

  async renameDir(oldfile: string, newfile: string): Promise<void> {
    await invoke('rename-dir', oldfile, newfile);
  }

  async deleteFile(filename: string): Promise<void> {
    await invoke('delete-file', filename);
  }

  async deleteDir(filename: string): Promise<void> {
    // 데이터 루트/비정상 경로 삭제 거부 (2026-07-06 outs 전체 증발 사고 방지)
    assertDeletableDirPath(filename);
    await invoke('delete-dir', filename);
  }

  async trashFile(filename: string): Promise<void> {
    await invoke('trash-file', filename);
  }

  async close(): Promise<void> {
    await invoke('close');
  }

  async restartApp(): Promise<void> {
    await invoke('restart-app');
  }

  async existFile(filename: string): Promise<boolean> {
    return await invoke('exist-file', filename);
  }

  async download(url: string, dest: string, filename: string): Promise<void> {
    await invoke('download', url, dest, filename);
  }

  async resizeImage(input: ResizeImageInput): Promise<void> {
    await invoke('resize-image', input);
  }

  async openImageEditor(inputPath: string): Promise<void> {
    try {
      await invoke('open-image-editor', inputPath);
    } catch (e: any) {
      // main 이 던진 문구만 남긴다(「Error invoking remote method '…': Error: 」 접두 제거 — 알림 한 줄용, 2026-11-22)
      const raw = String(e?.message ?? e);
      throw new Error(raw.replace(/^Error invoking remote method '[^']*':\s*(?:Error:\s*)?/, ''));
    }
  }

  async watchImage(inputPath: string): Promise<void> {
    await invoke('watch-image', inputPath);
  }

  async unwatchImage(inputPath: string): Promise<void> {
    await invoke('unwatch-image', inputPath);
  }

  async loadModel(modelPath: string): Promise<void> {
    await invoke('load-model', modelPath);
  }

  async extractZip(zipPath: string, outPath: string): Promise<void> {
    await invoke('extract-zip', zipPath, outPath);
  }

  async spawnLocalAI(): Promise<void> {
    await invoke('spawn-local-ai');
  }

  async isLocalAIRunning(): Promise<boolean> {
    return await invoke('is-local-ai-running');
  }

  async selectDir() {
    return await invoke('select-dir');
  }

  async selectFile(options?: SelectFileOptions) {
    // 인자 없는 기존 호출은 그대로(select-file 에 옵션 없이 전달).
    return options ? await invoke('select-file', options) : await invoke('select-file');
  }

  async selectFiles(options?: { filters?: { name: string; extensions: string[] }[] }): Promise<string[]> {
    return await invoke('select-files', options);
  }

  async readBinaryFile(filePath: string): Promise<string> {
    return await invoke('read-binary-file', filePath);
  }

  async readExternalImage(filePath: string, maxBytes: number): Promise<ExternalImageReadResult> {
    try {
      return await invoke('read-external-image', filePath, maxBytes);
    } catch {
      return { ok: false, reason: 'read-failed' };
    }
  }

  async removeBackground(
    inputImageBase64: string,
    outputPath: string,
  ): Promise<void> {
    await invoke('remove-bg', inputImageBase64, outputPath);
  }

  async analyzeArtistTags(arg: {
    imageBase64: string;
    model: 'kaloscope' | 'wd-swinv2' | 'wd-eva02';
  }): Promise<any> {
    return await invoke('artist-analyze', arg);
  }

  onDownloadProgress(
    callback: (progress: any) => void | Promise<void>,
  ): () => void {
    return window.electron.ipcRenderer.on('download-progress', callback);
  }

  onZipProgress(callback: (progress: any) => void | Promise<void>): () => void {
    return window.electron.ipcRenderer.on('zip-progress', callback);
  }

  onDuplicateScene(
    callback: (ctx: SceneContextAlt) => void | Promise<void>,
  ): () => void {
    return window.electron.ipcRenderer.on('duplicate-scene', callback);
  }

  onImageChanged(callback: (path: string) => void | Promise<void>): () => void {
    return window.electron.ipcRenderer.on('image-changed', callback);
  }

  onDuplicateImage(
    callback: (ctx: ImageContextAlt) => void | Promise<void>,
  ): () => void {
    return window.electron.ipcRenderer.on('duplicate-image', callback);
  }

  onCopyImage(
    callback: (ctx: ImageContextAlt) => void | Promise<void>,
  ): () => void {
    return window.electron.ipcRenderer.on('copy-image', callback);
  }

  onMoveSceneFront(
    callback: (ctx: SceneContextAlt) => void | Promise<void>,
  ): () => void {
    return window.electron.ipcRenderer.on('move-scene-front', callback);
  }

  onMoveSceneBack(
    callback: (ctx: SceneContextAlt) => void | Promise<void>,
  ): () => void {
    return window.electron.ipcRenderer.on('move-scene-back', callback);
  }

  onClose(callback: () => void | Promise<void>): () => void {
    return window.electron.ipcRenderer.on('close', callback);
  }

  onDanbooruSearch(callback: (text: string) => void | Promise<void>): () => void {
    return window.electron.ipcRenderer.on('danbooru-search', callback);
  }

  async copyImageToClipboard(imagePath: string): Promise<void> {
    await invoke('copy-image-to-clipboard', imagePath);
  }

  // 이미지 끌어서 놓기(2026-11-22) — main 이 경로를 확인한 뒤 webContents.startDrag. 반환 = 끌기를 시작했는지.
  async startImageDragOut(imagePath: string): Promise<boolean> {
    return (await invoke('start-image-drag-out', imagePath)) === true;
  }

  // 새 창 열기(멀티 윈도우 W6) — main 이 보조 창을 캐스케이드 위치로 생성한다.
  // projectName 이 있으면 새 창이 부팅 후 그 프로젝트를 연다("새 창에서 열기").
  async openNewWindow(projectName?: string): Promise<void> {
    await invoke('open-new-window', projectName);
  }

  // ─── 프로젝트 배타 락 (W6 P1) — main 의 창 간 등록부에 위임 ───
  readonly hasProjectLocks: boolean = true;
  async acquireProjectLock(name: string): Promise<boolean> {
    return await invoke('project-lock-acquire', name);
  }
  async releaseProjectLock(name: string): Promise<void> {
    await invoke('project-lock-release', name);
  }
  async queryProjectLock(
    name: string,
  ): Promise<{ locked: boolean; mine: boolean }> {
    return await invoke('project-lock-query', name);
  }
  async focusProjectLockOwner(name: string, notice?: string): Promise<void> {
    await invoke('project-lock-focus-owner', name, notice);
  }

  onLockOwnerNotice(callback: (message: string) => void): () => void {
    return window.electron.ipcRenderer.on('lock-owner-notice', callback);
  }

  async takeInitialProject(): Promise<string | null> {
    return await invoke('take-initial-project');
  }

  // ─── 전역 저장소 동기화 (W6 P2) ───
  async notifyGlobalStoreChanged(key: string): Promise<void> {
    await invoke('notify-global-store-changed', key);
  }

  onGlobalStoreChanged(callback: (key: string) => void): () => void {
    return window.electron.ipcRenderer.on('global-store-changed', callback);
  }

  // ─── 생성 위임: 단일 생성 호스트 (W6 P3) — main 의 창 레지스트리에 위임 ───
  async isGenerationHost(): Promise<boolean> {
    return await invoke('is-generation-host');
  }
  onGenerationHostChanged(callback: (isHost: boolean) => void): () => void {
    return window.electron.ipcRenderer.on('generation-host-changed', callback);
  }
  onGenerationPeerCount(callback: (count: number) => void): () => void {
    return window.electron.ipcRenderer.on('generation-peer-count', callback);
  }
  async delegateTask(payload: any): Promise<void> {
    await invoke('delegate-task', payload);
  }
  async delegateCancel(payload: any): Promise<void> {
    await invoke('delegate-cancel', payload);
  }
  async delegateRun(): Promise<void> {
    await invoke('delegate-run');
  }
  async delegateStop(): Promise<void> {
    await invoke('delegate-stop');
  }
  onDelegateTask(callback: (payload: any) => void): () => void {
    return window.electron.ipcRenderer.on('delegate-task', callback);
  }
  onDelegateCancel(callback: (payload: any) => void): () => void {
    return window.electron.ipcRenderer.on('delegate-cancel', callback);
  }
  onDelegateRun(callback: () => void): () => void {
    return window.electron.ipcRenderer.on('delegate-run', callback);
  }
  onDelegateStop(callback: () => void): () => void {
    return window.electron.ipcRenderer.on('delegate-stop', callback);
  }
  async delegateComplete(payload: any): Promise<void> {
    await invoke('delegate-complete', payload);
  }
  async delegateQueueSnapshot(snapshot: any): Promise<void> {
    await invoke('delegate-queue-snapshot', snapshot);
  }
  onDelegateComplete(callback: (payload: any) => void): () => void {
    return window.electron.ipcRenderer.on('delegate-complete', callback);
  }
  onDelegateQueueSnapshot(callback: (snapshot: any) => void): () => void {
    return window.electron.ipcRenderer.on('delegate-queue-snapshot', callback);
  }

  // ─── 창 간 세션 op(메모리 반영) 동기화 — 읽기 전용 미러 (같은 프로젝트 중복 열기) ───
  async notifySessionOp(payload: any): Promise<void> {
    await invoke('notify-session-op', payload);
  }
  onSessionOp(callback: (payload: any) => void): () => void {
    return window.electron.ipcRenderer.on('session-op', callback);
  }
}
