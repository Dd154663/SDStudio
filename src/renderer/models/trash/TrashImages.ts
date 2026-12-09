// 휴지통 서비스의 이미지 층 — 씬별 이미지 휴지통과 프로젝트 전체 이미지 휴지통.
import { backend, imageService } from '..';
import { persistService } from '../PersistenceService';
import { GenericScene, Session } from '../types';
import { isOutputImageFile } from '../imageFormats';
import { projectPath } from '../projectPaths';
import { AGENT_TRASH_MARK_FILE, earliestAgentDue, newAgentImageMark, parseAgentImageMarks, realTrashTime, validAgentImageMarks, type AgentImageMarks, type TrashOrigin } from '../agentTrashMark';
import { IMAGE_TRASH_DIR, TRASH_META_FILE, IMAGE_RETENTION_MS } from './trashTypes';
import type { TrashImageMeta, FolderAgentMarks, ImageTrashMoveResult, ImageTrashRestoreResult } from './trashTypes';
import { TrashCore } from './TrashCore';

export class TrashImages extends TrashCore {
  // ===== Image trash =====

  private getImageTrashDir(session: Session, scene: GenericScene): string {
    const base = scene.type === 'scene'
      ? projectPath('outs', session.name, scene.name)
      : projectPath('inpaints', session.name, scene.name);
    return base + '/' + IMAGE_TRASH_DIR;
  }

  private getImageTrashMetaPath(session: Session, scene: GenericScene): string {
    return this.getImageTrashDir(session, scene) + '/' + TRASH_META_FILE;
  }

  private async loadImageTrashMeta(session: Session, scene: GenericScene): Promise<TrashImageMeta> {
    try {
      const str = await backend.readFile(this.getImageTrashMetaPath(session, scene));
      return JSON.parse(str);
    } catch (e) {
      return {};
    }
  }

  private async saveImageTrashMeta(session: Session, scene: GenericScene, meta: TrashImageMeta): Promise<void> {
    // writeFile auto-creates parent directories
    await persistService.write(this.getImageTrashMetaPath(session, scene), JSON.stringify(meta));
  }

  // ── 에이전트 표시(2026-12-02 묶음 1-2) — 형식·판정은 agentTrashMark.ts ──

  private getAgentMarkPath(session: Session, scene: GenericScene): string {
    return this.getImageTrashDir(session, scene) + '/' + AGENT_TRASH_MARK_FILE;
  }

  // 표시 파일 읽기. 없으면 {}(uncertain=false), 있는데 못 읽거나 깨졌으면 {}(uncertain=true).
  // known = 표시 파일이 있는지 이미 아는 경우(폴더 목록에서 봄) — 모르면 existFile 로 확인한다.
  protected async readAgentMarksAt(trashDir: string, known?: boolean): Promise<FolderAgentMarks> {
    const p = trashDir + '/' + AGENT_TRASH_MARK_FILE;
    if (known === false) return { marks: {}, uncertain: false };
    if (known === undefined) {
      let exists: boolean;
      try {
        exists = await backend.existFile(p);
      } catch (e) {
        exists = true;
      }
      if (!exists) return { marks: {}, uncertain: false };
    }
    let text: string;
    try {
      text = await backend.readFile(p);
    } catch (e) {
      console.error('에이전트 휴지통 표시 읽기 실패 — 표시가 있는 것으로 다룸:', p, e);
      return { marks: {}, uncertain: true };
    }
    const marks = parseAgentImageMarks(text);
    if (!marks) {
      console.error('에이전트 휴지통 표시 손상 — 표시가 있는 것으로 다룸:', p);
      return { marks: {}, uncertain: true };
    }
    return { marks, uncertain: false };
  }

  // 표시 파일 쓰기 — 남은 줄이 없으면 파일을 지운다(빈 표시 파일을 남기지 않는다). 실패는 throw.
  protected async writeAgentMarksAt(trashDir: string, marks: AgentImageMarks): Promise<void> {
    const p = trashDir + '/' + AGENT_TRASH_MARK_FILE;
    if (Object.keys(marks).length === 0) {
      try {
        await backend.deleteFile(p);
      } catch (e) {
        if (await backend.existFile(p).catch(() => true)) throw e;
      }
      return;
    }
    await persistService.write(p, JSON.stringify(marks));
  }

  // 한 폴더(이미지 휴지통)의 유효한 표시 — 표시 줄 가운데 그 파일이 지금 휴지통에 있는 것만. 읽기 전용.
  // 목록을 못 읽으면 표시 파일을 직접 확인하고, 있으면 uncertain(지키는 쪽).
  protected async readValidAgentMarksAt(trashDir: string): Promise<FolderAgentMarks> {
    let names: string[] | undefined;
    try {
      names = await backend.listFiles(trashDir);
    } catch (e) {
      names = undefined;
    }
    if (names && !names.includes(AGENT_TRASH_MARK_FILE)) return { marks: {}, uncertain: false };
    const r = await this.readAgentMarksAt(trashDir, names ? true : undefined);
    if (r.uncertain) return r;
    if (!names) return { marks: r.marks, uncertain: Object.keys(r.marks).length > 0 };
    const present = new Set(names.filter(isOutputImageFile));
    return { marks: validAgentImageMarks(r.marks, present), uncertain: false };
  }

  protected indexKeyOf(e: { project: string; root: string; scene: string }): string {
    return JSON.stringify([e.project, e.root, e.scene]);
  }

  // 색인 한 줄 갱신(메모리만 — 저장은 호출부). first 가 없으면 그 줄을 뺀다. 반환: 바뀌었는가.
  protected setAgentIndex(
    project: string,
    root: 'outs' | 'inpaints',
    scene: string,
    first: number | undefined,
  ): boolean {
    const list = this.data.agentImageScenes ?? [];
    const key = this.indexKeyOf({ project, root, scene });
    const i = list.findIndex((e) => this.indexKeyOf(e) === key);
    if (first === undefined) {
      if (i < 0) return false;
      list.splice(i, 1);
    } else if (i >= 0) {
      if (list[i].first === first) return false;
      list[i] = { project, root, scene, first };
    } else {
      list.push({ project, root, scene, first });
    }
    if (list.length > 0) this.data.agentImageScenes = list;
    else delete this.data.agentImageScenes;
    return true;
  }

  private imageRootOf(scene: GenericScene): 'outs' | 'inpaints' {
    return scene.type === 'scene' ? 'outs' : 'inpaints';
  }

  // 표시 줄을 뺀 뒤(복원·영구 삭제) 표시 파일과 색인을 맞춘다. meta 큐 안에서 부른다(같은 키를 다시 잡지 않음).
  // 표시 파일이 없으면 아무것도 하지 않는다(사람만 쓰는 폴더 — 예전과 같은 IO 결과).
  // 반환 = 표시 줄이 있어 뺀 파일 이름(묶음 5 — 복원의 되돌림이 다시 표시를 달고 넣을 수 있게). 표시를 못 읽었으면 빈 목록.
  private async dropAgentMarks(session: Session, scene: GenericScene, filenames: string[]): Promise<string[]> {
    if (filenames.length === 0) return [];
    const trashDir = this.getImageTrashDir(session, scene);
    const r = await this.readAgentMarksAt(trashDir);
    if (r.uncertain) return []; // 손상된 표시는 고치지 않는다(자동 정리가 그 폴더를 건너뜀)
    const marks = r.marks;
    const dropped: string[] = [];
    for (const f of filenames) {
      if (f in marks) {
        delete marks[f];
        dropped.push(f);
      }
    }
    if (dropped.length === 0) return dropped;
    try {
      await this.writeAgentMarksAt(trashDir, marks);
    } catch (e) {
      // 남은 줄은 그 파일이 휴지통에 없으므로 무효 — 해가 없다(자동 정리가 걷어 낸다)
      console.error('에이전트 휴지통 표시 정리 실패(무해):', trashDir, e);
    }
    if (this.loaded && this.setAgentIndex(session.name, this.imageRootOf(scene), scene.name, earliestAgentDue(marks))) {
      await this.saveTrash();
    }
    return dropped;
  }

  // 에이전트 출처 이미지 이동(묶음 1-2). 사람 경로(moveImagesToTrashDetailed 의 나머지)와 다른 점:
  //  · 휴지통에 같은 이름 파일이 이미 있으면 덮지 않고 failed(사람 경로는 확인 없이 renameFile — 그대로 둔다)
  //  · 표시 파일을 **옮기기 전에** 먼저 쓴다. 표시 파일을 읽지 못하거나(손상 포함) 쓰지 못하면 하나도 옮기지 않는다.
  //  · meta 값 = 만료 시각 − 3일(구버전 보험). 색인에 그 폴더를 올린다.
  // meta 큐(같은 키) 안에서 표시·meta 를 함께 고친다.
  private async moveImagesToTrashAgent(
    session: Session,
    scene: GenericScene,
    fullPaths: string[],
    origin: TrashOrigin,
  ): Promise<ImageTrashMoveResult> {
    const trashDir = this.getImageTrashDir(session, scene);
    const metaPath = this.getImageTrashMetaPath(session, scene);
    const result = await this.imageMetaQueue.run(metaPath, async () => {
      const moved: string[] = [];
      const failed: string[] = [];
      const read = await this.readAgentMarksAt(trashDir);
      if (read.uncertain) return { moved, failed: [...fullPaths], marks: undefined };
      const marks = read.marks;
      const meta = await this.loadImageTrashMeta(session, scene);
      const now = Date.now();
      const mark = newAgentImageMark(now, origin, IMAGE_RETENTION_MS);

      // 1) 옮길 후보 — 휴지통에 같은 이름이 있으면 덮지 않는다(실패로 돌려줌)
      const candidates: { fullPath: string; filename: string }[] = [];
      const seen = new Set<string>();
      for (const fullPath of fullPaths) {
        const filename = fullPath.split('/').pop()!;
        let taken: boolean;
        try {
          taken = seen.has(filename) || (await backend.existFile(trashDir + '/' + filename));
        } catch (e) {
          taken = true;
        }
        if (taken) {
          failed.push(fullPath);
          continue;
        }
        seen.add(filename);
        candidates.push({ fullPath, filename });
      }
      if (candidates.length === 0) return { moved, failed, marks: undefined };

      // 2) 표시 먼저 — 못 쓰면 아무것도 옮기지 않는다(쓰기가 .trash 폴더도 만든다)
      for (const c of candidates) marks[c.filename] = mark;
      try {
        await this.writeAgentMarksAt(trashDir, marks);
      } catch (e) {
        console.error('에이전트 휴지통 표시 쓰기 실패 — 이미지를 옮기지 않음:', trashDir, e);
        return { moved, failed: [...fullPaths], marks: undefined };
      }

      // 3) 이동 — 실패한 파일의 표시 줄은 뺀다
      let dropped = false;
      for (const c of candidates) {
        try {
          await backend.renameFile(c.fullPath, trashDir + '/' + c.filename);
          meta[c.filename] = mark.metaAt;
          moved.push(c.fullPath);
        } catch (e) {
          failed.push(c.fullPath);
          delete marks[c.filename];
          dropped = true;
          console.error('이미지 휴지통 이동 실패:', c.fullPath, e);
        }
      }
      // 입력 순서대로 돌려준다(사람 경로와 같은 모양)
      const order = new Map(fullPaths.map((p, i) => [p, i]));
      failed.sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0));

      await this.saveImageTrashMeta(session, scene, meta);
      if (dropped) {
        try {
          await this.writeAgentMarksAt(trashDir, marks);
        } catch (e) {
          // 남은 줄은 파일이 휴지통에 없어 무효 — 해가 없다
        }
      }
      this.dispatchEvent(new CustomEvent('trash-updated'));
      return { moved, failed, marks };
    });
    if (result.marks && this.loaded) {
      if (this.setAgentIndex(session.name, this.imageRootOf(scene), scene.name, earliestAgentDue(result.marks))) {
        await this.saveTrash();
      }
    }
    return { moved: result.moved, failed: result.failed };
  }

  // 반환값: 이동에 실패한 파일 수(잠금/권한 등). 호출부가 사용자에게 알릴 수 있도록
  // 조용히 삼키지 않고 집계해 돌려준다. 옮겨진 목록이 필요하면 moveImagesToTrashDetailed.
  async moveImagesToTrash(session: Session, scene: GenericScene, fullPaths: string[]): Promise<number> {
    return (await this.moveImagesToTrashDetailed(session, scene, fullPaths)).failed.length;
  }

  // 반환값: 실제로 옮겨진 경로·실패한 경로(입력 fullPath 그대로, U0-a T5).
  // meta 읽고-쓰기는 meta 경로별로 직렬화한다(T3).
  // origin(2026-12-02 묶음 1-2): 에이전트가 넣으면 표시를 싣는 별도 길(moveImagesToTrashAgent). 넘기지 않으면 아래 예전 길 그대로.
  async moveImagesToTrashDetailed(
    session: Session,
    scene: GenericScene,
    fullPaths: string[],
    origin?: TrashOrigin,
  ): Promise<ImageTrashMoveResult> {
    if (origin) return this.moveImagesToTrashAgent(session, scene, fullPaths, origin);
    const trashDir = this.getImageTrashDir(session, scene);
    const metaPath = this.getImageTrashMetaPath(session, scene);
    return this.imageMetaQueue.run(metaPath, async () => {
      const meta = await this.loadImageTrashMeta(session, scene);
      const now = Date.now();

      // Ensure .trash directory exists by writing meta first
      // (writeFile auto-creates parent dirs)
      if (Object.keys(meta).length === 0 && fullPaths.length > 0) {
        await this.saveImageTrashMeta(session, scene, meta);
      }

      const moved: string[] = [];
      const failed: string[] = [];
      for (const fullPath of fullPaths) {
        const filename = fullPath.split('/').pop()!;
        try {
          await backend.renameFile(fullPath, trashDir + '/' + filename);
          meta[filename] = now;
          moved.push(fullPath);
        } catch (e) {
          failed.push(fullPath);
          console.error('이미지 휴지통 이동 실패:', fullPath, e);
        }
      }

      await this.saveImageTrashMeta(session, scene, meta);
      this.dispatchEvent(new CustomEvent('trash-updated'));
      return { moved, failed };
    });
  }

  // deletedAt = 실제 넣은 시각(에이전트 표시가 있으면 표시의 at — meta 값은 구버전 보험으로 뒤로 민 값, realTrashTime).
  // byAgent = 에이전트가 넣은 이미지(표시가 있을 때만 붙는다 — 배지는 다음 파트).
  async getTrashImages(
    session: Session,
    scene: GenericScene,
  ): Promise<{ filename: string; deletedAt: number; byAgent?: true }[]> {
    const meta = await this.loadImageTrashMeta(session, scene);
    const trashDir = this.getImageTrashDir(session, scene);
    let files: string[];
    try {
      files = await backend.listFiles(trashDir);
    } catch (e) {
      return [];
    }
    // 표시 파일이 목록에 있을 때만 읽는다(사람만 쓴 폴더는 예전과 같은 IO)
    const marks = files.includes(AGENT_TRASH_MARK_FILE)
      ? (await this.readAgentMarksAt(trashDir, true)).marks
      : {};
    files = files.filter(isOutputImageFile);
    return files.map((f: string) => {
      const mark = marks[f];
      if (!mark) return { filename: f, deletedAt: meta[f] || 0 };
      return { filename: f, deletedAt: realTrashTime(meta[f] || 0, mark), byAgent: true as const };
    });
  }

  getTrashImagePath(session: Session, scene: GenericScene, filename: string): string {
    return this.getImageTrashDir(session, scene) + '/' + filename;
  }

  // 반환값(U0-a T2): 복원된 파일 이름·복원하지 못한 파일 이름. 호출부가 결과로 안내한다.
  // - 원래 위치에 같은 이름 파일이 이미 있으면 **덮어쓰지 않고** failed(존재 확인을 먼저 —
  //   rename 자체는 PC(fs.rename)·Android(Capacitor — 대상 삭제 후 renameTo) 모두 대상을 덮어쓴다).
  // - 이동 오류가 났어도 실제로 옮겨졌으면(원본 없음·대상 있음) 복원으로 센다(moveSceneToTrash 와 같은 검증).
  // - meta 읽고-쓰기는 meta 경로별로 직렬화(T3). 복원된 것이 없으면 meta 를 다시 쓰지 않는다.
  // - 실패 사유 구분(U4): 휴지통에도 원래 위치에도 파일이 없으면 missing(failed 에도 포함) — 되돌리기 안내가 나눠 알린다.
  async restoreImages(
    session: Session,
    scene: GenericScene,
    filenames: string[],
  ): Promise<ImageTrashRestoreResult> {
    const trashDir = this.getImageTrashDir(session, scene);
    const outputDir = scene.type === 'scene'
      ? projectPath('outs', session.name, scene.name)
      : projectPath('inpaints', session.name, scene.name);
    const metaPath = this.getImageTrashMetaPath(session, scene);
    return this.imageMetaQueue.run(metaPath, async () => {
      const meta = await this.loadImageTrashMeta(session, scene);
      const restored: string[] = [];
      const failed: string[] = [];
      const missing: string[] = [];
      const restoredTrashPaths: string[] = [];

      for (const filename of filenames) {
        const trashPath = trashDir + '/' + filename;
        const dstPath = outputDir + '/' + filename;
        try {
          if (await backend.existFile(dstPath)) {
            console.warn('이미지 복원 건너뜀(같은 이름 파일이 이미 있음):', dstPath);
            failed.push(filename);
            continue;
          }
          let moveError: unknown = undefined;
          try {
            await backend.renameFile(trashPath, dstPath);
          } catch (e) {
            moveError = e;
          }
          if (moveError !== undefined) {
            const srcLeft = await backend.existFile(trashPath);
            const dstNow = await backend.existFile(dstPath);
            const moved = !srcLeft && dstNow;
            if (!moved) {
              console.error('이미지 복원 실패:', filename, moveError);
              failed.push(filename);
              if (!srcLeft && !dstNow) missing.push(filename);
              continue;
            }
          }
          delete meta[filename];
          restored.push(filename);
          restoredTrashPaths.push(trashPath);
        } catch (e) {
          console.error('이미지 복원 실패:', filename, e);
          failed.push(filename);
        }
      }

      // 휴지통 썸네일은 디렉터리 단위로 한 번만 정리한다.
      try {
        await imageService.invalidateCacheBatch(restoredTrashPaths);
      } catch (e) {}

      let agentMarked: string[] = [];
      if (restored.length > 0) {
        await this.saveImageTrashMeta(session, scene, meta);
        // 되살린 파일의 에이전트 표시를 뺀다(표시 파일이 없으면 아무것도 안 함)
        agentMarked = await this.dropAgentMarks(session, scene, restored);
      }
      this.dispatchEvent(new CustomEvent('trash-updated'));
      // agentMarked(묶음 5) — 표시가 있던 것이 있을 때만 싣는다(없으면 예전과 같은 모양)
      return agentMarked.length > 0 ? { restored, failed, missing, agentMarked } : { restored, failed, missing };
    });
  }

  // onProgress: 일괄 작업 잠금(progressDialog)용 진행 통지 — 파일 1개 삭제마다 호출 (옵셔널=기존 호출 무변경)
  // 반환값: 삭제에 실패한 파일 수. 실패한 파일은 meta 항목을 보존해 자동 정리
  // (autoCleanup)가 다음에 재시도할 수 있게 한다 — 과거엔 실패해도 meta 를 지워
  // 해당 파일이 자동 삭제 대상에서 영구히 빠졌다(2026-07-26 webp 미삭제 버그).
  // meta 읽고-쓰기는 meta 경로별로 직렬화(U0-a T3).
  async permanentlyDeleteImages(session: Session, scene: GenericScene, filenames: string[], onProgress?: (done: number, total: number) => void): Promise<number> {
    const trashDir = this.getImageTrashDir(session, scene);
    const metaPath = this.getImageTrashMetaPath(session, scene);
    return this.imageMetaQueue.run(metaPath, async () => {
      const meta = await this.loadImageTrashMeta(session, scene);

      let done = 0;
      let failed = 0;
      let lastProgressAt = 0;
      const removedPaths: string[] = [];
      for (const filename of filenames) {
        const trashPath = trashDir + '/' + filename;
        let removed = false;
        try {
          await backend.deleteFile(trashPath);
          removed = true;
        } catch (e) {
          // 이미 없는 파일(ENOENT)이면 정리된 것으로 간주. 확인 자체가 실패하면
          // 보수적으로 "아직 있음"으로 취급해 meta 를 보존한다.
          removed = !(await backend.existFile(trashPath).catch(() => true));
          if (!removed) {
            failed++;
            console.error('이미지 영구 삭제 실패:', filename, e);
          }
        }
        if (removed) {
          delete meta[filename];
          removedPaths.push(trashPath);
        }
        done++;
        const now = Date.now();
        if (done === filenames.length || done === 1 || now - lastProgressAt >= 100) {
          onProgress?.(done, filenames.length);
          lastProgressAt = now;
        }
      }

      // 파일별 3회 디스크 캐시 삭제 대신 .trash/fastcache를 한 번만 제거한다.
      try {
        await imageService.invalidateCacheBatch(removedPaths);
      } catch (e) {}

      await this.saveImageTrashMeta(session, scene, meta);
      // 지운 파일의 에이전트 표시를 뺀다(사람의 영구 삭제·비우기 — 표시 파일이 없으면 아무것도 안 함)
      await this.dropAgentMarks(session, scene, removedPaths.map((p) => p.split('/').pop()!));
      this.dispatchEvent(new CustomEvent('trash-updated'));
      return failed;
    });
  }

  // 반환값: 삭제에 실패한 파일 수 (permanentlyDeleteImages 와 동일 의미)
  async emptyImageTrash(session: Session, scene: GenericScene, onProgress?: (done: number, total: number) => void): Promise<number> {
    const items = await this.getTrashImages(session, scene);
    if (items.length > 0) {
      return await this.permanentlyDeleteImages(session, scene, items.map(i => i.filename), onProgress);
    }
    return 0;
  }

  // ===== Project-wide image trash (all active scenes) =====

  /**
   * 현재 프로젝트(세션)의 모든 활성 씬에 대해 이미지 휴지통 집계
   * 휴지통에 들어간 씬의 이미지는 포함하지 않음 (activeScenes만 순회)
   */
  async countProjectImageTrash(
    session: Session,
  ): Promise<{ totalImages: number; scenesWithTrash: number }> {
    let totalImages = 0;
    let scenesWithTrash = 0;
    const allScenes: GenericScene[] = [
      ...session.getScenes('scene'),
      ...session.getScenes('inpaint'),
    ];
    for (const scene of allScenes) {
      const items = await this.getTrashImages(session, scene);
      if (items.length > 0) {
        totalImages += items.length;
        scenesWithTrash += 1;
      }
    }
    return { totalImages, scenesWithTrash };
  }

  /**
   * 현재 프로젝트(세션)의 모든 활성 씬에 대해 이미지 휴지통을 영구 비움
   * 반환값: { deleted: 영구삭제된 이미지 수, failed: 삭제 실패 수 }
   */
  // onProgress: 일괄 작업 잠금(progressDialog)용 — 삭제 누계(이미지 단위)를 통지 (옵셔널=기존 호출 무변경)
  async emptyProjectImageTrash(
    session: Session,
    onProgress?: (deletedImages: number) => void,
  ): Promise<{ deleted: number; failed: number }> {
    // 진행 통지(onProgress)는 "시도 누계" 기준 — 성공 누계를 오프셋으로 쓰면
    // 실패가 섞였을 때 다음 씬에서 진행바가 뒤로 갔다가 total 에 못 미친다.
    let attempted = 0;
    let deleted = 0;
    let failed = 0;
    const allScenes: GenericScene[] = [
      ...session.getScenes('scene'),
      ...session.getScenes('inpaint'),
    ];
    for (const scene of allScenes) {
      const items = await this.getTrashImages(session, scene);
      if (items.length > 0) {
        const base = attempted;
        const f = await this.permanentlyDeleteImages(
          session,
          scene,
          items.map((i) => i.filename),
          (done) => onProgress?.(base + done),
        );
        attempted += items.length;
        failed += f;
        deleted += items.length - f;
      }
    }
    return { deleted, failed };
  }
}
