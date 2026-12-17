import type { SaveLocationInsideInstall } from '../shared/installDir';
import type {
  CheckWritableOptions,
  CheckWritableResult,
  SaveLocationSubdirWarning,
} from '../shared/saveLocationChange';
import { Config } from '../main/config';
import type { DriveAuthStatus } from '../shared/googleDriveAuth';
import type {
  AgentConnectionInfo,
  AgentDesktopExtensionResult,
  AgentStatus,
  AgentStdioConfigsResult,
  AgentToolCallCancel,
  AgentToolCallRequest,
  AgentToolCallResponse,
} from '../shared/agentPreview';
import type { AgentSettings, AgentSettingsPatch } from '../shared/agentSettings';
import type {
  AgentChatConversationLoaded,
  AgentChatConversationMeta,
  AgentChatAttachmentLoaded,
  AgentChatAttachmentSave,
  AgentChatConversationSave,
  AgentChatConversationSaveResult,
  AgentChatInstructionsInput,
  AgentChatModelsRequest,
  AgentChatProfileInput,
  AgentChatRequest,
  AgentChatResponse,
  AgentChatSaveResult,
  AgentChatState,
} from '../shared/agentChat';
import type {
  DriveBackupItem,
  DriveDownloadProgress,
  DriveFileMeta,
  DriveListResult,
  DriveUploadProgress,
} from '../shared/googleDrive';
import {
  EncodeVibeImageInput,
  ImageAugmentInput,
  ImageUpscaleInput,
  ImageGenInput,
  LoginValidity,
} from './backends/imageGen';

export interface FileEntry {
  name: string;
  path: string;
}

// selectFile 선택 인자(하위 호환). 미지정 = 기존 동작.
export interface SelectFileOptions {
  defaultPath?: string;
  filters?: { name: string; extensions: string[] }[];
}

export enum ImageOptimizeMethod {
  LOSSY = 1,
  LOSSLESS = 2,
  AVIF = 3,
}

export interface ResizeImageInput {
  inputPath: string;
  outputPath: string;
  maxWidth: number;
  maxHeight: number;
  optimize?: ImageOptimizeMethod;
  // 최적화 품질(1~100). 미지정 시 종전 기본값(webp 80·avif 50). lossless 는 무시.
  // 데스크톱 전용 — Android 리사이저는 리사이즈만 하고 이 값을 사용하지 않는다.
  quality?: number;
  // NAI 알파 stealth 워터마크 보존(webp 전용, 데스크톱 전용). 리사이즈로 파괴되는
  // 워터마크를 추출→재삽입해 NAI 인스펙터 인식을 유지한다. raw 재인코딩으로 느려짐.
  preserveStealth?: boolean;
}

export interface FileStatEntry {
  name: string;
  size: number;
  mtime: number;
}

/**
 * 바깥 이미지 파일 읽기(readExternalImage)의 거부 사유. not-absolute = 절대 경로 아님 / network = 네트워크 경로(`\\`·`//`) /
 * extension = png·jpg·jpeg·webp 아님 / missing = 없음 / not-file = 보통 파일 아님(폴더 등) / too-large = 상한 초과 /
 * read-failed = 읽기 실패 / unsupported = 이 플랫폼에서 지원하지 않음(Android).
 */
export type ExternalImageReadReason =
  | 'not-absolute'
  | 'network'
  | 'extension'
  | 'missing'
  | 'not-file'
  | 'too-large'
  | 'read-failed'
  | 'unsupported';

/** 바깥 이미지 파일 읽기 결과(던지지 않음). base64 = 접두사 없는 원본 바이트, bytes = 파일 크기. */
export type ExternalImageReadResult =
  | { ok: true; base64: string; bytes: number }
  | { ok: false; reason: ExternalImageReadReason; bytes?: number };

export abstract class Backend {
  abstract getConfig(): Promise<Config>;
  abstract setConfig(newConfig: Config): Promise<void>;
  abstract getVersion(): Promise<string>;
  abstract openWebPage(url: string): Promise<void>;
  // options.token = 이 요청에만 쓸 토큰(부스트 B0, backends/requestToken). 생략하면 저장된 로그인 토큰.
  // 토큰은 arg(ImageGenInput)·요청 옵션·로그·메타에 넣지 않는다.
  abstract generateImage(
    arg: ImageGenInput,
    options?: import('./backends/requestToken').GenerateImageOptions,
  ): Promise<void>;
  abstract augmentImage(arg: ImageAugmentInput): Promise<void>;
  abstract upscaleImage(arg: ImageUpscaleInput): Promise<void>;
  abstract login(email: string, password: string): Promise<void>;
  abstract loginWithToken(token: string): Promise<void>;
  // 저장된 로그인 토큰을 바꾸지 않고 후보 토큰만 검증한다. 수동 토큰
  // 프리셋 전환에서 잘못된 토큰으로 현재 로그인을 덮어쓰지 않기 위한 관문.
  abstract validateToken(token: string): Promise<LoginValidity>;
  // 저장된 토큰이 실제로 유효한지 NovelAI API로 검증 (단순 파일 존재 확인이 아님)
  abstract validateLogin(): Promise<LoginValidity>;
  // 현재 TOKEN.txt 로그인 토큰을 변경 없이 읽는다. 다중 토큰 저장소가 비어 있을 때
  // 기존 로그인을 최초 항목으로 안전하게 복사하기 위한 읽기 전용 관문이다.
  abstract readLoginToken(): Promise<string | undefined>;
  // 로그인 토큰 프리셋은 프로젝트 저장 경로와 분리된 인증 저장 영역에 둔다.
  // 반환값 undefined 는 아직 프리셋 파일이 없는 정상적인 최초 상태다.
  abstract readTokenProfileData(): Promise<string | undefined>;
  abstract writeTokenProfileData(data: string): Promise<void>;
  abstract encodeVibeImage(arg: EncodeVibeImageInput): Promise<string>;
  abstract showFile(arg: string): Promise<void>;
  // 앱 내부 exports/에 완성된 사용자 내보내기 산출물을 OS 다운로드 폴더로
  // 옮긴 뒤 표시한다. 생성 원본을 다루는 showFile/copyToDownloads와 분리해
  // 성공 후 내부 스테이징 사본을 안전하게 정리할 수 있게 한다.
  abstract publishExport(arg: string): Promise<void>;
  // publishExport 와 같은 규칙으로 exports/ 산출물을 다운로드 폴더에 저장하되
  // 대화상자·폴더 열기·공유 없이 저장만 하고, 저장된 위치(표시용 경로)를 돌려준다.
  // 저장 실패는 throw — 호출부(프로젝트 덮어쓰기 임시 백업, 드라이브 동기화 ⑤)는
  // 이 결과를 받은 뒤에만 기존 프로젝트를 건드린다.
  abstract saveExportToDownloads(arg: string): Promise<string>;
  // ─── Google 드라이브 연동 인증 (드라이브 API ①) ───
  // PC = main IPC(루프백 PKCE·safeStorage 저장). Android(④) = 네이티브 플러그인 GoogleDrive
  // (AuthorizationClient — 영속 토큰 없음). Google Play 서비스가 없는 Android 는
  // driveAuthSupported() false(설정 화면 구역 자체를 숨김·기존 공유 시트 흐름), 나머지 호출은 명확한 오류.
  abstract driveAuthSupported(): boolean;
  // 현재 연결 상태(연결돼 있으면 이메일·용량을 새로 조회). 토큰 값은 포함하지 않는다.
  abstract driveAuthStatus(): Promise<DriveAuthStatus>;
  // 시스템 브라우저로 승인 → 완료 시 상태. 실패·취소는 DriveAuthError(code) throw.
  abstract driveAuthConnect(): Promise<DriveAuthStatus>;
  // 진행 중인 브라우저 승인 대기를 취소한다(없으면 무시).
  abstract driveAuthCancel(): Promise<void>;
  // 저장된 인증 정보 삭제 + Google 권한 철회(철회 실패해도 로컬 해제는 완료).
  abstract driveAuthDisconnect(): Promise<void>;
  // 다른 창 포함 상태 변경 수신. 반환 = 구독 해제.
  abstract onDriveAuthChanged(callback: (status: DriveAuthStatus) => void): () => void;
  // 연결 여부만(네트워크 조회 없음) — 내보내기 목적지 결정용(드라이브 API ②).
  // driveAuthStatus 는 이메일·용량을 새로 조회하므로(오프라인이면 제한 시간까지 대기) 쓰지 않는다.
  abstract driveAuthConnected(): Promise<boolean>;
  // 연결 여부의 마지막으로 알려진 값(동기·네트워크 없음, 드라이브 API ④). Android 의 <input type=file>
  // 버튼은 사용자 제스처 안에서 await 없이 「출처를 물을지」를 정해야 해서 쓴다(PC 는 쓰지 않음 — false).
  abstract driveAuthConnectedHint(): boolean;
  // ─── Google 드라이브 올리기 (드라이브 API ②) ───
  // exports/ 산출물을 드라이브 SDStudio 폴더에 올린다(exports/ 사본은 지우지 않음 — 호출부 몫).
  // 실패·취소는 DriveUploadError(code) throw(취소 = 'cancelled'). NovelAI 토큰 파일은 거부.
  // Android 는 네이티브 플러그인(8 MiB 청크 resumable, 진행 이벤트 driveUploadProgress).
  abstract driveUpload(
    exportsPath: string,
    meta: { kind: string; name?: string },
    onProgress?: (p: DriveUploadProgress) => void,
  ): Promise<DriveFileMeta>;
  // 이 창에서 진행 중인 올리기를 중단한다(없으면 무시).
  abstract driveUploadCancel(): Promise<void>;
  // 올린 파일의 드라이브 웹 주소를 시스템 브라우저로 연다(https://drive.google.com/ 만).
  abstract driveOpenFile(webViewLink: string): Promise<void>;
  // ─── Google 드라이브 목록·받기·휴지통 (드라이브 API ③) ───
  // 실패는 DriveUploadError(code) throw. Android 는 네이티브 플러그인(받은 경로 = file:// URI).
  // SDStudio 폴더의 파일 목록(최신 먼저)과 폴더 웹 주소. 폴더가 아직 없으면 빈 목록.
  abstract driveList(): Promise<DriveListResult>;
  // 파일을 받아 저장된 절대 경로를 돌려준다. 기본 = 앱 tmp/drive-download/<id>/(불러오기용 —
  // 끝나면 driveCleanupDownload), toDownloads = OS 다운로드 폴더. 취소 = 'cancelled'.
  // NovelAI 토큰 파일은 toDownloads 로만 받을 수 있다.
  abstract driveDownload(
    item: Pick<DriveBackupItem, 'id' | 'name' | 'size'>,
    opts: { toDownloads?: boolean },
    onProgress?: (p: DriveDownloadProgress) => void,
  ): Promise<string>;
  // 이 창에서 진행 중인 받기를 중단한다(없으면 무시).
  abstract driveDownloadCancel(): Promise<void>;
  // 드라이브 휴지통으로 이동(영구 삭제 아님 — files.delete 는 쓰지 않는다).
  abstract driveTrash(fileId: string): Promise<void>;
  // 받은 임시 폴더(tmp/drive-download/<id>) 삭제. 실패는 무시.
  abstract driveCleanupDownload(fileId: string): Promise<void>;
  // 폴더를 OS 파일 탐색기로 연다(내용물 표시). 데스크톱 전용 — 모바일은 no-op.
  abstract openPath(arg: string): Promise<void>;
  // 모바일: 기기 Download/ 로 원본 파일명 복사(+이미지 미디어스캔). subfolder(선택) = Download/<subfolder>/ 에
  // 저장하고 같은 이름이 있으면 「 (n)」 접미(여러 장 다운로드의 씬 이름 폴더). 생략 = 종전 동작. PC 는 no-op.
  abstract copyToDownloads(path: string, subfolder?: string): Promise<void>;
  // 모바일: Download/ 바로 아래에 name(폴더·파일)이 있는지. PC 는 다운로드 폴더 개념이 없어 호출하지 않는다(false).
  abstract existInDownloads(name: string): Promise<boolean>;
  abstract zipFiles(files: FileEntry[], outPath: string): Promise<void>;
  abstract unzipFiles(tarPath: string, outPath: string): Promise<void>;
  // 데이터 루트가 위치한 볼륨의 여유 공간(bytes). 조회 불가/미지원이면 null
  // (= "알 수 없음"). 트랙1 (b) 마이그레이션 백업 게이트의 공간 판정용.
  abstract getFreeSpace(): Promise<number | null>;
  // 런타임 진단(감지 코어 수·실효 libuv 스레드풀 크기). 데스크톱 전용 — 모바일은
  // libuv 스레드풀 개념이 없어 null(="해당 없음"). 이미지 병렬 상한 확인용.
  abstract getRuntimeDiag(): Promise<{ cpus: number; uvThreadpool: number } | null>;
  // 부팅 경고 조회 — 사용자 지정 저장 경로 접근 실패로 기본 경로로 폴백했는지 등을
  // 렌더러가 부팅 후 1회 조회해 사용자에게 안내한다. 데스크톱 전용(모바일은 null).
  abstract getBootWarnings(): Promise<{
    saveLocationFallback: { attempted: string; code: string } | null;
    configLoadFailure: { path: string; code: string } | null;
    saveLocationInsideInstall: SaveLocationInsideInstall | null;
    saveLocationSubdirWarning: SaveLocationSubdirWarning | null;
  } | null>;
  // 현재 실행에서 실제로 사용 중인 데이터 루트. 기본 위치도 절대/표시 경로로 노출한다.
  abstract getDataRoot(): Promise<string>;
  // 읽기 실패한 config.json 을 삭제하지 않고 백업명으로 격리한다. 데스크톱 전용.
  abstract backupFailedConfig(): Promise<string>;
  // 폴더가 실제 쓰기 가능한지 사전 검증(저장 경로 지정 전). 권한 없는 드라이브를
  // 저장 경로로 지정해 다음 부팅이 벽돌화되는 것을 예방. 데스크톱 전용(모바일은 항상 ok).
  // options.dataSubdirs(저장 경로 지정 전용) = 고른 폴더 안의 SDStudio 데이터 폴더·프로젝트 폴더까지
  // 검사하고, 실패하면 failedPath 에 그 폴더를 싣는다(shared/saveLocationChange.ts).
  abstract checkWritable(
    absolutePath: string,
    options?: CheckWritableOptions,
  ): Promise<CheckWritableResult>;
  // ─── AI 에이전트 A0 — 읽기 전용 MCP 실험(shared/agentPreview.ts) ───
  // PC = main IPC. 끄는 스위치(SDSTUDIO_AGENT_PREVIEW=0)로 꺼 두면 main 이 「없음」(available:false)·null 만 답한다.
  // Android 는 MCP 길이 없다(PC 전용) — 던지지 않고 「없음」을 돌려주는 의도된 no-op.
  abstract agentStatus(): Promise<AgentStatus>;
  abstract agentSetEnabled(enabled: boolean): Promise<AgentStatus>;
  abstract agentRegenerateToken(): Promise<AgentStatus>;
  abstract agentConnectionInfo(): Promise<AgentConnectionInfo | null>;
  // 이 창의 도구 다리가 준비됐음을 main 에 알린다(대상 창 후보로 등록).
  abstract agentBridgeReady(): Promise<void>;
  // main → 이 창 도구 호출 수신. 반환 = 구독 해제.
  abstract onAgentToolCall(callback: (request: AgentToolCallRequest) => void): () => void;
  abstract agentSendToolResult(response: AgentToolCallResponse): Promise<void>;
  // main → 이 창 도구 호출 취소 수신(A3 파트 5 — main 이 그 호출을 포기함). 반환 = 구독 해제.
  abstract onAgentToolCancel(callback: (cancel: AgentToolCallCancel) => void): () => void;
  // 확인 창을 띄울 때 작업 표시줄 깜박임 켜기/끄기(A3 파트 5). main 이 창에 초점이 없을 때만 켠다 — 창을 앞으로 가져오지 않는다.
  abstract agentRequestAttention(on: boolean): Promise<void>;
  // Claude 데스크톱 확장(.mcpb) 파일을 만들어 연다(연결 실험, PC 전용 — Android 는 「쓸 수 없음」).
  abstract agentCreateDesktopExtension(): Promise<AgentDesktopExtensionResult>;
  // 다른 도구(Codex·mcpServers 형식)용 stdio 설정 문안(토큰 없음, PC 전용 — Android 는 「쓸 수 없음」).
  abstract agentStdioConfigs(): Promise<AgentStdioConfigsResult>;
  // 에이전트 설정(권한 모드·작성 방식, A3 파트 1 — shared/agentSettings.ts). null = 기능 없음(스위치 없음·Android 6 미만).
  // Android 는 네이티브 플러그인 폴더에 같은 글로 둔다(backends/androidAgentChat.ts).
  // 변경은 환경설정 「에이전트」 탭만 부른다(MCP 도구에는 이 길이 없다). 잘못된 값·저장 실패면 PC 는 던진다.
  abstract agentSettings(): Promise<AgentSettings | null>;
  abstract agentSetSettings(patch: AgentSettingsPatch): Promise<AgentSettings | null>;
  // ─── AI 에이전트 — 앱 안 대화의 키 보관·전송 다리(shared/agentChat.ts) ───
  // 기본 구현 = 「기능 없음」(스위치 없음·아직 지원하지 않는 플랫폼). 키 값을 돌려주는 메서드는 없다.
  async agentChatState(): Promise<AgentChatState | null> {
    return null;
  }
  async agentChatSaveProfile(_input: AgentChatProfileInput): Promise<AgentChatSaveResult | null> {
    return null;
  }
  async agentChatDeleteProfile(_id: string): Promise<AgentChatState | null> {
    return null;
  }
  async agentChatSetActive(_id: string): Promise<AgentChatState | null> {
    return null;
  }
  // onChunk = 스트리밍 조각(request.stream 이 true 이고 응답이 조각으로 올 때만 불린다 — 받은 글 그대로).
  async agentChatRequest(_request: AgentChatRequest, _onChunk?: (text: string) => void): Promise<AgentChatResponse> {
    return { ok: false, reason: 'unavailable', message: '이 환경에서는 앱 안 대화를 쓸 수 없습니다.' };
  }
  // 모델 목록(프로필 주소의 /models). 본문은 제공자 응답 그대로 — 해석은 models/agentChat/modelList.
  async agentChatModels(_request: AgentChatModelsRequest): Promise<AgentChatResponse> {
    return { ok: false, reason: 'unavailable', message: '이 환경에서는 앱 안 대화를 쓸 수 없습니다.' };
  }
  async agentChatCancel(_requestId: string): Promise<void> {}
  // 지시문(전역) 저장 — 준 칸만 바꾼다. null = 기능 없음·받을 수 없는 값·쓰기 실패.
  async agentChatSaveInstructions(_input: AgentChatInstructionsInput): Promise<AgentChatState | null> {
    return null;
  }
  // 대화 저장(앱 설정 폴더 — 백업·동기화·내보내기에 들지 않는다). 목록·열기·지우기의 null = 기능 없음 또는 실패.
  async agentChatConversationList(): Promise<AgentChatConversationMeta[] | null> {
    return null;
  }
  async agentChatConversationLoad(_id: string): Promise<AgentChatConversationLoaded | null> {
    return null;
  }
  async agentChatConversationSave(_input: AgentChatConversationSave): Promise<AgentChatConversationSaveResult> {
    return { ok: false, reason: 'unavailable', message: '이 환경에서는 대화를 저장할 수 없습니다.' };
  }
  async agentChatConversationDelete(_id: string): Promise<AgentChatConversationMeta[] | null> {
    return null;
  }
  // 대화에 붙인 이미지의 원본(앱 설정 폴더 — 대화를 지우면 같이 지워진다). false·null = 기능 없음 또는 실패.
  async agentChatAttachmentSave(_input: AgentChatAttachmentSave): Promise<boolean> {
    return false;
  }
  async agentChatAttachmentLoad(_conversationId: string, _index: number): Promise<AgentChatAttachmentLoaded | null> {
    return null;
  }
  async agentChatAttachmentCopy(_from: string, _to: string): Promise<boolean> {
    return false;
  }
  abstract searchTags(word: string, category?: number): Promise<any>;
  abstract lookupTag(word: string): Promise<any>;
  abstract loadPiecesDB(pieces: string[]): Promise<void>;
  abstract searchPieces(word: string): Promise<any>;
  abstract listFiles(arg: string): Promise<string[]>;
  abstract listFilesWithStats(arg: string): Promise<FileStatEntry[]>;
  abstract readFile(filename: string): Promise<string>;
  abstract writeFile(filename: string, data: string): Promise<void>;
  abstract copyFile(src: string, dest: string): Promise<void>;
  // src(APP_DIR 상대경로)를 절대경로 dest 로 복사. 데스크톱 export 목표 폴더용.
  abstract copyFileToAbsolute(src: string, absoluteDest: string): Promise<'copied' | 'same-file'>;
  // 생성 이미지 PNG(src) → WebP(dest) 변환. NAI 프롬프트 메타데이터를 EXIF 로 이월. 데스크톱 전용.
  abstract convertToWebp(src: string, dest: string, quality: number): Promise<void>;
  abstract readDataFile(arg: string): Promise<string>;
  abstract writeDataFile(filename: string, data: string): Promise<void>;
  abstract writeDataFileAbsolute(absolutePath: string, data: string): Promise<void>;
  abstract existFileAbsolute(absolutePath: string): Promise<boolean>;
  abstract renameFile(oldfile: string, newfile: string): Promise<void>;
  abstract renameDir(oldfile: string, newfile: string): Promise<void>;
  abstract deleteFile(filename: string): Promise<void>;
  abstract deleteDir(filename: string): Promise<void>;
  abstract trashFile(filename: string): Promise<void>;
  abstract selectDir(): Promise<string | undefined>;
  // options 는 하위 호환 선택 인자(드라이브 동기화 ②): PC 는 defaultPath 폴더에서
  // 선택기를 열고 filters 를 적용한다. Android 문서 선택기는 둘 다 의도적으로 무시한다.
  abstract selectFile(options?: SelectFileOptions): Promise<string | undefined>;
  abstract selectFiles(options?: { filters?: { name: string; extensions: string[] }[] }): Promise<string[]>;
  abstract readBinaryFile(filePath: string): Promise<string>;
  // 바깥 이미지 파일 하나를 읽는다(에이전트 image_attach — PC 전용). 절대 경로·네트워크 경로 아님·png/jpg/jpeg/webp·보통 파일·
  // maxBytes 이하(크기를 먼저 보고 읽음)만. 원본은 건드리지 않는다. 던지지 않고 결과로 답한다. Android = unsupported.
  abstract readExternalImage(filePath: string, maxBytes: number): Promise<ExternalImageReadResult>;
  abstract close(): Promise<void>;
  // 앱 재시작 — 저장소 마이그레이션 재개 버튼용. 데스크톱=정상 종료 경로(close
  // 인터셉트의 종료 시 저장 보장) 후 자동 재실행, 모바일=WebView reload(부트스트랩 재실행).
  abstract restartApp(): Promise<void>;
  abstract existFile(filename: string): Promise<boolean>;
  abstract download(url: string, dest: string, filename: string): Promise<void>;
  abstract resizeImage(input: ResizeImageInput): Promise<void>;
  abstract openImageEditor(inputPath: string): Promise<void>;
  abstract watchImage(inputPath: string): Promise<void>;
  abstract unwatchImage(inputPath: string): Promise<void>;
  abstract loadModel(modelPath: string): Promise<void>;
  abstract extractZip(zipPath: string, outPath: string): Promise<void>;
  abstract copyImageToClipboard(imagePath: string): Promise<void>;
  // 이미지를 끌어서 다른 프로그램에 파일로 놓기(2026-11-22). 렌더러가 dragstart 를 preventDefault 한 직후 부른다.
  // PC = main 이 경로를 확인(데이터 루트 안·실제 파일·이미지 확장자)한 뒤 OS 파일 끌기 시작, 확인 실패면 아무것도
  // 하지 않고 false. Windows 는 놓을 때까지 기다렸다 돌아온다. Android = 의도된 no-op(false — 앱 밖 끌기 없음).
  // 렌더러는 직접 부르지 말고 models/imageDragOut.ts 의 imageDragOutProps 를 쓴다.
  abstract startImageDragOut(imagePath: string): Promise<boolean>;
  abstract spawnLocalAI(): Promise<void>;
  abstract isLocalAIRunning(): Promise<boolean>;
  // `/user/data` 조회 — 같은 토큰이면 10초 안의 직전 결과를 재사용하고 동시 호출은 합친다
  // (requestTiming USER_DATA_CACHE_MS). options.force = 캐시를 건너뛰고 새로 읽는다.
  abstract getRemainCredits(
    options?: import('./models/requestTiming').RecentRequestOptions,
  ): Promise<number>;
  abstract getOpusUsageStatus(
    options?: import('./models/requestTiming').RecentRequestOptions,
  ): Promise<import('./backends/imageGen').OpusUsageStatus>;
  abstract getOpusUsageStatusForToken(
    token: string,
    options?: import('./models/requestTiming').RecentRequestOptions,
  ): Promise<import('./backends/imageGen').OpusUsageStatus>;
  abstract removeBackground(
    inputImageBase64: string,
    outputPath: string,
  ): Promise<void>;
  // 아티스트 태깅 (로컬 ONNX 추론, 데스크톱 전용)
  abstract analyzeArtistTags(arg: {
    imageBase64: string;
    model: 'kaloscope' | 'wd-swinv2' | 'wd-eva02';
  }): Promise<any>;
  abstract onDownloadProgress(callback: (progress: any) => void): () => void;
  abstract onZipProgress(callback: (progress: any) => void): () => void;
  abstract onImageChanged(callback: (path: string) => void): () => void;
  abstract onClose(callback: () => void): () => void;
  // 텍스트 드래그 후 우클릭 → "Danbooru로 검색" (데스크톱 전용, 모바일은 no-op)
  abstract onDanbooruSearch(callback: (text: string) => void): () => void;

  // 모바일 백그라운드(포그라운드 서비스) 알림 내용 갱신.
  // 기본은 no-op이며 안드로이드 백엔드에서만 실제 구현한다.
  async updateBackgroundNotification(
    _title: string,
    _text: string,
  ): Promise<void> {}

  // 새 창 열기 — 데스크톱(Electron)에서 보조 창(멀티 윈도우, W6)을 연다.
  // projectName 을 주면 새 창이 부팅 후 그 프로젝트를 연다("새 창에서 열기").
  // 기본은 no-op(모바일은 단일 WebView라 창 개념 없음) — 데스크톱 백엔드에서만 구현.
  async openNewWindow(_projectName?: string): Promise<void> {}

  // ─── 프로젝트 배타 락 (W6 P1) ───
  // 데스크톱 멀티 윈도우에서 같은 프로젝트의 이중 열기를 차단한다.
  // 모바일/단일 창은 락 개념이 없으므로 기본 구현은 "항상 성공" no-op.
  // hasProjectLocks = 이 플랫폼에 락이 있는가. false(기본, 단일 창)면 열린 프로젝트는 늘 이 창의 것이다 —
  // 에이전트 쓰기 판정(agentWriteRuntime readiness)이 이것을 보고 lockMine 을 채운다. queryProjectLock 기본값은 그대로 둔다.
  readonly hasProjectLocks: boolean = false;
  async acquireProjectLock(_name: string): Promise<boolean> {
    return true;
  }
  async releaseProjectLock(_name: string): Promise<void> {}
  async queryProjectLock(
    _name: string,
  ): Promise<{ locked: boolean; mine: boolean }> {
    return { locked: false, mine: false };
  }
  // notice 를 주면 안내 토스트가 요청 창이 아닌 **소유 창**에 표시된다
  // (포커스가 소유 창으로 넘어가므로 안내도 도착한 창에서 보이는 게 자연스럽다).
  async focusProjectLockOwner(_name: string, _notice?: string): Promise<void> {}
  // 락 소유 창으로 전달된 안내 수신 — 기본 no-op(모바일/단일 창).
  onLockOwnerNotice(_callback: (message: string) => void): () => void {
    return () => {};
  }

  // "새 창에서 열기"로 이 창에 예치된 초기 프로젝트 이름(1회성) — 없으면 null.
  async takeInitialProject(): Promise<string | null> {
    return null;
  }

  // ─── 전역 저장소 동기화 (W6 P2) ───
  // 창 공유 저장소(글로벌 캐릭터 프리셋·휴지통·세션 메타 등)를 저장한 뒤 다른
  // 창들에 알린다(낙관적 쓰기 + 브로드캐스트). 기본 no-op(모바일/단일 창).
  async notifyGlobalStoreChanged(_key: string): Promise<void> {}
  // 다른 창의 전역 저장소 변경 수신 — 수신 창은 해당 저장소를 디스크에서 재로드.
  onGlobalStoreChanged(_callback: (key: string) => void): () => void {
    return () => {};
  }

  // ─── 생성 위임: 단일 생성 호스트 (W6 P3) ───
  // 데스크톱 멀티 윈도우에서 모든 창의 생성을 "호스트 창" 큐 하나로 일원화한다.
  // 기본 구현은 "항상 자기 창이 호스트" — 단일 창·모바일은 위임 경로를 아예 타지
  // 않으므로 종전 동작과 100% 동일하다(최우선 회귀 기준). payload/snapshot 은 IPC
  // 구조적 복제로 넘어가는 순수 JSON 이라 여기선 느슨한 타입(any)으로 둔다.
  async isGenerationHost(): Promise<boolean> {
    return true;
  }
  onGenerationHostChanged(_callback: (isHost: boolean) => void): () => void {
    return () => {};
  }
  onGenerationPeerCount(_callback: (count: number) => void): () => void {
    return () => {};
  }
  // 보조 창 → 호스트
  async delegateTask(_payload: any): Promise<void> {}
  async delegateCancel(_payload: any): Promise<void> {}
  async delegateRun(): Promise<void> {}
  async delegateStop(): Promise<void> {}
  onDelegateTask(_callback: (payload: any) => void): () => void {
    return () => {};
  }
  onDelegateCancel(_callback: (payload: any) => void): () => void {
    return () => {};
  }
  onDelegateRun(_callback: () => void): () => void {
    return () => {};
  }
  onDelegateStop(_callback: () => void): () => void {
    return () => {};
  }
  // 호스트 → 원 창(완료·실패) / 호스트 → 보조 창들(상태 미러)
  async delegateComplete(_payload: any): Promise<void> {}
  async delegateQueueSnapshot(_snapshot: any): Promise<void> {}
  onDelegateComplete(_callback: (payload: any) => void): () => void {
    return () => {};
  }
  onDelegateQueueSnapshot(_callback: (snapshot: any) => void): () => void {
    return () => {};
  }

  // ─── 창 간 세션 op(메모리 반영) 동기화 — 같은 프로젝트 중복 열기(읽기 전용 미러) ───
  // P2 전역 저장소 동기화가 "저장소 재로드"라면, 이쪽은 메모리의 세션 op(이미지
  // 즐겨찾기 등)를 다른 창에 전파해 소유 창이 자기 큐에서 저장하도록 위임한다.
  // 기본 no-op(모바일/단일 창) — payload 는 IPC 구조적 복제로 넘어가는 순수 JSON.
  async notifySessionOp(_payload: any): Promise<void> {}
  onSessionOp(_callback: (payload: any) => void): () => void {
    return () => {};
  }
}
