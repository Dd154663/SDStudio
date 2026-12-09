// 휴지통 서비스(TrashService)의 형식·상수·클래스 밖 작은 함수·KeyedSerialQueue.
import { IInpaintScene, IScene } from '../types';
import { PNG_IMAGE_EXT } from '../imageFormats';
import { PROJECT_JSON_FILE } from '../storageLayout';
import { normalizeProjectTemplatePart, type ProjectTemplateTrashPart } from '../templateTrashPart';
import type { AgentImageIndexEntry, AgentImageMarks, TrashSceneAgentMark } from '../agentTrashMark';

// 신 배치의 소프트 삭제 파일명(project.json.deleted).
export const WORKSPACE_DELETED_FILE = PROJECT_JSON_FILE + '.deleted';

// --- Type definitions ---

export interface TrashImageMeta {
  [filename: string]: number; // filename -> deletedAt timestamp
}

// trash.json 호환 규칙(2026-10-02 S1·S2): 새 필드는 전부 선택 필드다. 구버전(5.4.0 이하)은
// 모르는 필드를 무시하고 키 `프로젝트:씬`·sceneData.name 으로만 동작하므로, 새 버전은
// 키의 씬 부분 = 휴지통 폴더 이름 = sceneData.name(= 슬롯 이름)을 항상 일치시킨다.
export interface TrashSceneEntry {
  sceneData: IScene | IInpaintScene;
  deletedAt: number;
  // 원래 씬 이름 — 슬롯 이름이 원래 이름과 다를 때(「S (삭제 2)」)만 기록. 표시용.
  originalName?: string;
  // 신 배치 물리 폴더(이름__짧은id) — 같은 이름 프로젝트(휴지통의 옛 P 와 활성 P)의 씬
  // 기록을 구분한다. 없으면(구 배치·구버전 기록) 프로젝트 이름(키 접두)으로만 판정.
  projectDir?: string;
  // 에이전트 표시(2026-12-02 묶음 1-2, 선택 필드 — 구버전은 기록을 통째로 들고 있다 다시 쓰므로 보존하고 무시한다).
  // 있으면 deletedAt 은 구버전 보험으로 뒤로 민 값이고 실제 시각은 agent.at(agentTrashMark.ts).
  agent?: TrashSceneAgentMark;
}

/**
 * 프로젝트 사이드카 스냅숏(2026-11-03) — 프로젝트를 휴지통으로 보낼 때 정리되는 루트 사이드카
 * (favorites.json·bookmarks.json·thumbnails.json)의 그 프로젝트 몫. 복원할 때 되살린다.
 * 이름에 묶인 키는 빼고 저장한다(이미지 북마크 키는 `이름:` 접두를 뗀 씬 이름) — 새 이름으로
 * 복원해도 그 이름으로 다시 붙일 수 있게.
 */
export interface ProjectSidecarSnapshot {
  favorite: boolean;
  sceneBookmark?: { name: string; type: string };
  /** 키 = 씬 이름(bookmarks.json images 키에서 `프로젝트이름:` 을 뗀 나머지), 값 = 이미지 파일 이름 */
  imageBookmarks?: Record<string, string>;
  /** thumbnails.json 의 값(캐시 — 되살리지 못해도 무해) */
  thumbnail?: { scene: string; image: string };
  /**
   * templates.json 의 그 프로젝트 몫(2026-11-18 T2 — 씬 템플릿 지정·숨김·퀵 생성 지정·적용 기록). 삭제 때 templates.json 에서
   * 이리로 옮기고 복원 때 최종 이름으로 되살린다. 없으면 예전 동작(지정이 templates.json 에 이름으로 남아 있음).
   */
  template?: ProjectTemplateTrashPart;
}

export interface TrashProjectEntry {
  // 이 이름으로 가장 최근에 삭제된 시각(구버전이 읽는 값).
  deletedAt: number;
  // 신 배치: 휴지통 폴더별 삭제 시각(동명 공존). 없는 폴더는 deletedAt 으로 해석.
  dirs?: { [dir: string]: number };
  // 사이드카 스냅숏(2026-11-03, 선택 필드 — 5.5.2 이하는 모르는 키라 무시한다).
  // 신 배치: 휴지통 폴더별(동명 공존). 구 배치: 이름 단위(같은 이름 휴지통 항목은 하나뿐).
  sidecars?: { [dir: string]: ProjectSidecarSnapshot };
  sidecar?: ProjectSidecarSnapshot;
}

/** 휴지통 프로젝트 복원 결과 — `name` = 최종 이름(새 이름 복원이면 새 이름). */
export interface ProjectTrashRestoreResult {
  name: string;
  /** 신 배치에서 복원한 물리 폴더 */
  dir?: string;
  /** 휴지통 항목에서 꺼낸 사이드카 스냅숏(없으면 옛 기록·저장할 것이 없던 삭제·실제로 되살리지 않은 경우) */
  sidecar?: ProjectSidecarSnapshot;
}

/**
 * trash.json 에서 읽은 사이드카 값을 검사해 정상 모양만 돌려준다(손상·수동 편집 대비).
 * 되살릴 것이 하나도 없으면 undefined.
 */
export function normalizeProjectSidecar(raw: unknown): ProjectSidecarSnapshot | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as any;
  const out: ProjectSidecarSnapshot = { favorite: r.favorite === true };
  const sb = r.sceneBookmark;
  if (sb && typeof sb === 'object' && typeof sb.name === 'string' && typeof sb.type === 'string') {
    out.sceneBookmark = { name: sb.name, type: sb.type };
  }
  if (r.imageBookmarks && typeof r.imageBookmarks === 'object') {
    const ib: Record<string, string> = {};
    for (const [k, v] of Object.entries(r.imageBookmarks)) {
      if (k && typeof v === 'string') ib[k] = v;
    }
    if (Object.keys(ib).length > 0) out.imageBookmarks = ib;
  }
  const th = r.thumbnail;
  if (th && typeof th === 'object' && typeof th.scene === 'string' && typeof th.image === 'string') {
    out.thumbnail = { scene: th.scene, image: th.image };
  }
  const tpl = normalizeProjectTemplatePart(r.template);
  if (tpl) out.template = tpl;
  if (!out.favorite && !out.sceneBookmark && !out.imageBookmarks && !out.thumbnail && !out.template) {
    return undefined;
  }
  return out;
}

export interface TrashData {
  scenes: { [compositeKey: string]: TrashSceneEntry };
  projects: { [projectName: string]: TrashProjectEntry };
  // 빠른 조회용 색인(2026-12-02 묶음 1-2, 선택 키) — 에이전트 표시 이미지가 있는 활성 씬 폴더 목록. 진실은 폴더의
  // 표시 파일이고, 비면 키를 쓰지 않는다(사람만 쓰면 trash.json 이 예전과 같다). 구버전이 저장하면 이 키는
  // 떨어지는데(최상위 모르는 키를 버림), 다음 자동 정리의 폴더 순회가 다시 채운다.
  agentImageScenes?: AgentImageIndexEntry[];
}

/** 30일이 지난 에이전트 표시 항목(확인 창이 쓸 목록, 2026-12-02 묶음 1-2 — 창은 다음 파트) */
export interface ExpiredAgentTrash {
  /** 에이전트가 넣은 씬(씬 휴지통) */
  scenes: {
    project: string;
    slot: string;
    type: 'scene' | 'inpaint';
    at: number;
    due: number;
  }[];
  /**
   * 에이전트가 넣은 이미지. inTrashedScene = 씬 휴지통에 들어간 씬의 안쪽(scene = 그 슬롯 이름), 아니면 활성 씬 폴더.
   * 에이전트가 넣은 씬이 함께 만료됐으면 그 안쪽 이미지는 씬 항목이 대신한다(여기 넣지 않음).
   */
  images: {
    project: string;
    root: 'outs' | 'inpaints';
    scene: string;
    inTrashedScene: boolean;
    filename: string;
    at: number;
    due: number;
  }[];
}

/** 미루기 대상(ExpiredAgentTrash 의 항목에서 필요한 칸만) */
export interface AgentTrashDeferItems {
  scenes?: { project: string; slot: string }[];
  images?: { project: string; root: 'outs' | 'inpaints'; scene: string; inTrashedScene: boolean; filename: string }[];
}

// 한 폴더의 표시를 읽은 결과 — uncertain = 표시 파일이 있는데 읽지 못함(손상·IO). 그때는 「표시가 있다」고 보고 지키는 쪽.
export interface FolderAgentMarks {
  marks: AgentImageMarks;
  uncertain: boolean;
}

// 신 배치 workspace/ 1단 스캔 결과(폴더 1개).
export interface WorkspaceScanEntry {
  name: string;
  dir: string;
  hasJson: boolean;
  hasDeleted: boolean;
}

/** 휴지통 프로젝트 1건. dir = 신 배치 물리 폴더(동명 구분용 내부 식별자 — 화면에 내지 않는다). */
export interface DeletedProjectInfo {
  name: string;
  deletedAt: number;
  dir?: string;
}

// --- Constants ---

export const TRASH_FILE = 'trash.json';
export const IMAGE_TRASH_DIR = '.trash';
export const TRASH_META_FILE = '.trash_meta.json';

// 보존 기간(일) — 휴지통 안내 문구(TrashViews·만료 확인 창)가 이 값을 그대로 쓴다(단일 출처, S3).
export const IMAGE_RETENTION_DAYS = 3;
export const SCENE_RETENTION_DAYS = 14;
export const PROJECT_RETENTION_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
export const IMAGE_RETENTION_MS = IMAGE_RETENTION_DAYS * DAY_MS;
export const SCENE_RETENTION_MS = SCENE_RETENTION_DAYS * DAY_MS;
export const PROJECT_RETENTION_MS = PROJECT_RETENTION_DAYS * DAY_MS;

// 변형 씬(구형) 마스크·원본 파일 이름 — inpaint_masks|inpaint_orgs/<프로젝트>/<씬>.png
export function sceneMaskFileName(sceneName: string): string {
  return `${sceneName}.${PNG_IMAGE_EXT}`;
}

export function isSceneMaskFileName(filename: string): boolean {
  return filename.toLowerCase().endsWith(`.${PNG_IMAGE_EXT}`);
}

/**
 * 키별 직렬 실행(2026-11-01 U0-a T3) — 같은 키의 작업을 도착 순서대로 하나씩 실행한다.
 * 이미지 휴지통 meta(.trash_meta.json)의 읽고-고치고-쓰기(휴지통 이동·복원·영구 삭제·자동 정리)가
 * 서로 끼어들면 나중 쓰기가 앞 작업의 항목을 덮어써 잃는다(발견 E3).
 * ResourceSyncService.withLock 과 독립된 체인이라 그 잠금 안에서 불려도 교착하지 않는다.
 * 주의: run 안에서 같은 키로 run 을 다시 부르면(중첩) 교착 — 키당 한 겹만 잡는다.
 */
export class KeyedSerialQueue {
  private tails = new Map<string, Promise<void>>();

  async run<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.tails.get(key) ?? Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tail = prev.then(() => gate);
    this.tails.set(key, tail);
    await prev; // 체인은 gate 들로만 이뤄져 reject 되지 않는다.
    try {
      return await fn();
    } finally {
      release();
      if (this.tails.get(key) === tail) this.tails.delete(key);
    }
  }

  /** 테스트·진단용 — 대기·실행 중인 키 수. */
  get pendingKeys(): number {
    return this.tails.size;
  }
}

/** 이미지 휴지통 이동 결과 — 입력으로 받은 경로(fullPath) 그대로. */
export interface ImageTrashMoveResult {
  moved: string[];
  failed: string[];
}

/** 이미지 휴지통 복원 결과 — 파일 이름(filename). */
export interface ImageTrashRestoreResult {
  restored: string[];
  failed: string[];
  /**
   * failed 중 휴지통에 파일이 없던 것(보존 기간 경과 자동 정리·휴지통 비우기·영구 삭제 — 2026-11-02 U4 사유 구분).
   * 나머지 failed 는 원래 위치에 같은 이름 파일이 있거나 이동에 실패한 것.
   */
  missing: string[];
  /**
   * restored 중 되살리기 직전에 에이전트 표시가 있던 것(2026-12-08 묶음 5 — 선택 칸, 없으면 칸 자체가 없음).
   * 되돌리기 기록이 「되살림의 되돌림(다시 휴지통으로)」을 에이전트 표시를 달고 넣는 데 쓴다(deleteUndo.restoreTrashImagesRecorded).
   */
  agentMarked?: string[];
}

// --- Service class ---

/**
 * 구 배치 폴더 삭제 때 폴더 안 휴지통 항목(<이름>.deleted)을 옮길 폴더(2026-11-04 A12).
 * null = 루트. 구 배치 휴지통 스캔은 루트+1단 폴더만 보므로 2단 이상이면 그 1단 조상으로 올린다.
 */
export function trashEvacuationFolder(targetFolder: string | null): string | null {
  if (!targetFolder) return null;
  const idx = targetFolder.indexOf('/');
  return idx >= 0 ? targetFolder.substring(0, idx) : targetFolder;
}
