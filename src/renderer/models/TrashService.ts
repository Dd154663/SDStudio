// 휴지통 서비스의 맨 위 층 — 자동 정리와 에이전트 표시 30일 조회·미루기. 아래 층은 ./trash/ 에 있다.
import { backend, imageService } from '.';
import { persistService } from './PersistenceService';
import { isOutputImageFile } from './imageFormats';
import { projectPath } from './projectPaths';
import { isWorkspaceLayout } from './storageLayout';
import { AGENT_TRASH_MARK_FILE, agentImageDue, agentSceneDue, deferAgentImageMark, earliestAgentDue, insuredSceneDeletedAt, latestAgentDue, normalizeSceneAgentMark, realTrashTime, validAgentImageMarks, AGENT_TRASH_RETENTION_MS, type AgentImageIndexEntry, type AgentImageMarks } from './agentTrashMark';
import { IMAGE_TRASH_DIR, TRASH_META_FILE, IMAGE_RETENTION_MS, SCENE_RETENTION_MS } from './trash/trashTypes';
import type { TrashImageMeta, TrashSceneEntry, ExpiredAgentTrash, AgentTrashDeferItems } from './trash/trashTypes';
import { TrashProjects } from './trash/TrashProjects';
export type { TrashOrigin } from './agentTrashMark';
export { normalizeProjectSidecar, IMAGE_RETENTION_DAYS, SCENE_RETENTION_DAYS, PROJECT_RETENTION_DAYS, KeyedSerialQueue, trashEvacuationFolder } from './trash/trashTypes';
export type { ProjectSidecarSnapshot, ProjectTrashRestoreResult, ExpiredAgentTrash, AgentTrashDeferItems, DeletedProjectInfo, ImageTrashMoveResult, ImageTrashRestoreResult } from './trash/trashTypes';

export class TrashService extends TrashProjects {
  // ===== Auto-cleanup =====

  async autoCleanup(): Promise<void> {
    this.ensureLoaded();
    const now = Date.now();

    // 0. Silently clean orphan .deleted files (where .json also exists) — 폴더 포함
    //    구 배치 전용(S2): 신 배치는 같은 이름의 활성 프로젝트와 휴지통 항목이 다른 폴더로
    //    공존하므로 「동명 활성 존재 = 고아」가 아니다 — 지우면 휴지통 항목이 사라진다.
    if (!isWorkspaceLayout()) {
      try {
        const deletedMap = await this.scanProjectFiles('.deleted');
        const activeMap = await this.scanProjectFiles('.json');
        let changed = false;
        for (const [name, path] of deletedMap) {
          if (activeMap.has(name)) {
            console.log('자동 정리: orphan .deleted 파일 제거 (활성 프로젝트 존재) - ' + name);
            try {
              await backend.deleteFile(path);
            } catch (e) {}
            await this.deleteWorkspaceBakSibling(path);
            delete this.data.projects[name];
            changed = true;
          }
        }
        if (changed) {
          await this.saveTrash();
        }
      } catch (e) {}
    }

    // 1. Project cleanup is now handled by ExpiredProjectsDialog (user confirmation required)
    //    See getExpiredProjects() and deferProjects()

    // 2. Cleanup expired scenes (14 days)
    //    에이전트 표시(2026-12-02 묶음 1-2): 에이전트가 넣은 씬(agent.byAgent)은 묻지 않고 지우지 않는다(30일 뒤 확인 —
    //    getExpiredAgentTrash). 사람이 넣었지만 안쪽에 표시 이미지가 있던 씬(agent, byAgent 없음)은 안쪽 표시 파일(진실)을
    //    확인해 표시가 남아 있으면 건너뛰고, 다 풀렸으면 보통 기록으로 되돌린 뒤(deletedAt = 실제 시각) 보통 규칙을 탄다.
    //    표시가 없는 기록은 예전 그대로.
    let sceneMarksChanged = false;
    const sceneKeys = Object.keys(this.data.scenes);
    for (const key of sceneKeys) {
      const entry = this.data.scenes[key];
      if (!entry) continue;
      const [projectName, sceneName] = [
        key.substring(0, key.indexOf(':')),
        key.substring(key.indexOf(':') + 1),
      ];
      const sceneType = entry.sceneData.type === 'inpaint' ? 'inpaint' : 'scene';
      if (entry.agent !== undefined) {
        const mark = normalizeSceneAgentMark(entry.agent);
        if (!mark || mark.byAgent) continue; // 모양이 틀린 표시도 지키는 쪽
        let innerDir: string;
        try {
          innerDir =
            this.sceneTrashPath(projectName, entry, sceneType === 'scene' ? 'outs' : 'inpaints', sceneName) +
            '/' +
            IMAGE_TRASH_DIR;
        } catch (e) {
          continue;
        }
        const inner = await this.readValidAgentMarksAt(innerDir);
        if (inner.uncertain || Object.keys(inner.marks).length > 0) continue;
        entry.deletedAt = mark.at;
        delete entry.agent;
        sceneMarksChanged = true;
      }
      const age = now - entry.deletedAt;
      if (age >= SCENE_RETENTION_MS) {
        console.log('자동 정리: 씬 ' + key + ' 영구 삭제');
        await this.permanentlyDeleteScene(projectName, sceneName, sceneType as 'scene' | 'inpaint');
      }
    }
    if (sceneMarksChanged) await this.saveTrash();

    // 3. Cleanup expired images (3 days) — 폴더 소속 프로젝트 포함
    let activeProjects: string[];
    try {
      activeProjects = Array.from((await this.scanProjectFiles('.json')).keys());
    } catch (e) {
      return;
    }

    // 에이전트 표시 색인을 이 순회로 다시 채운다(묶음 1-2 — 색인은 힌트, 진실은 폴더의 표시 파일).
    // 표시 파일을 읽지 못한 폴더는 예전 줄을 그대로 둔다.
    const foundIndex: AgentImageIndexEntry[] = [];
    const keptIndexKeys = new Set<string>();

    for (const projectName of activeProjects) {
      for (const imgDir of ['outs', 'inpaints'] as const) {
        let sceneDirs: string[];
        try {
          sceneDirs = await backend.listFiles(projectPath(imgDir, projectName));
        } catch (e) {
          continue;
        }
        for (const sceneDir of sceneDirs) {
          if (sceneDir === IMAGE_TRASH_DIR || sceneDir.startsWith('.')) continue;
          const trashMetaPath = projectPath(imgDir, projectName, sceneDir, IMAGE_TRASH_DIR, TRASH_META_FILE);
          if (!(await backend.existFile(trashMetaPath))) continue;
          // meta 읽고-쓰기 직렬화(U0-a T3) — 키는 getImageTrashMetaPath 와 같은 경로 문자열.
          // 에이전트 표시 파일도 같은 키 안에서 읽고 고친다(묶음 1-2).
          await this.imageMetaQueue.run(trashMetaPath, async () => {
            try {
              const metaStr = await backend.readFile(trashMetaPath);
              const meta: TrashImageMeta = JSON.parse(metaStr);
              let metaChanged = false;
              const removedPaths: string[] = [];
              const trashDir = projectPath(imgDir, projectName, sceneDir, IMAGE_TRASH_DIR);
              let listing: string[] | undefined;
              try {
                listing = await backend.listFiles(trashDir);
              } catch (e) {
                listing = undefined;
              }
              // 에이전트 표시 — 목록에 표시 파일이 있을 때만 읽는다(목록을 못 읽었으면 직접 확인).
              // 표시 파일이 있는데 읽지 못하면(손상·IO) 이 폴더는 이번에 아무것도 지우지 않는다(지키는 쪽).
              const read =
                listing && !listing.includes(AGENT_TRASH_MARK_FILE)
                  ? { marks: {} as AgentImageMarks, uncertain: false }
                  : await this.readAgentMarksAt(trashDir, listing ? true : undefined);
              if (read.uncertain) {
                keptIndexKeys.add(this.indexKeyOf({ project: projectName, root: imgDir, scene: sceneDir }));
                return;
              }
              const marks = read.marks;
              // 고아 입양: .trash 에 실재하지만 meta 에 없는 파일(과거 삭제 실패로
              // meta 만 지워진 잔재 등)은 지금 시각으로 등록해 보관 기한(3일)의
              // 시계를 다시 돌린다 — 등록이 없으면 자동 정리 대상에서 영구히 빠진다.
              // 에이전트 표시가 있는 파일은 지금 시각이 아니라 표시에 적어 둔 보험 값으로(시계를 되돌리지 않는다).
              const actual = listing?.filter(isOutputImageFile);
              if (actual) {
                for (const f of actual) {
                  if (!(f in meta)) {
                    meta[f] = marks[f] ? marks[f].metaAt : now;
                    metaChanged = true;
                  }
                }
              }
              const valid = validAgentImageMarks(marks, actual ? new Set(actual) : undefined, meta);
              for (const [filename, deletedAt] of Object.entries(meta)) {
                if (filename in valid) continue; // 에이전트 표시 — 3일 정리에서 뺀다(30일 뒤 확인)
                const age = now - deletedAt;
                if (age >= IMAGE_RETENTION_MS) {
                  const trashPath = projectPath(
                    imgDir, projectName, sceneDir, IMAGE_TRASH_DIR, filename,
                  );
                  let removed = false;
                  try {
                    await backend.deleteFile(trashPath);
                    removed = true;
                  } catch (e) {
                    // ENOENT(이미 없음)만 정리로 간주 — 잠금 등 실패는 meta 를
                    // 남겨 다음 자동 정리에서 재시도한다.
                    removed = !(await backend.existFile(trashPath).catch(() => true));
                  }
                  if (removed) {
                    delete meta[filename];
                    metaChanged = true;
                    removedPaths.push(trashPath);
                  }
                }
              }
              try {
                await imageService.invalidateCacheBatch(removedPaths);
              } catch (e) {}
              if (metaChanged) {
                await persistService.write(trashMetaPath, JSON.stringify(meta));
              }
              // 무효 표시 줄(파일이 휴지통에 없음 — 구버전 복원·비우기·이동 실패의 잔재)을 걷어 낸다
              if (Object.keys(valid).length !== Object.keys(marks).length) {
                try {
                  await this.writeAgentMarksAt(trashDir, valid);
                } catch (e) {}
              }
              const first = earliestAgentDue(valid);
              if (first !== undefined) {
                foundIndex.push({ project: projectName, root: imgDir, scene: sceneDir, first });
              }
            } catch (e) {
              // No trash meta = no trash images to clean
            }
          });
        }
      }
    }

    const prevIndex = this.data.agentImageScenes ?? [];
    const nextIndex = [...foundIndex];
    const foundKeys = new Set(foundIndex.map((e) => this.indexKeyOf(e)));
    for (const e of prevIndex) {
      const k = this.indexKeyOf(e);
      if (keptIndexKeys.has(k) && !foundKeys.has(k)) nextIndex.push(e);
    }
    const sig = (list: AgentImageIndexEntry[]) =>
      list
        .map((e) => this.indexKeyOf(e) + '=' + e.first)
        .sort()
        .join('\n');
    if (sig(prevIndex) !== sig(nextIndex)) {
      if (nextIndex.length > 0) this.data.agentImageScenes = nextIndex;
      else delete this.data.agentImageScenes;
      await this.saveTrash();
    }
  }

  // ===== 에이전트 표시 — 30일 확인용 조회·미루기(2026-12-02 묶음 1-2, 확인 창은 다음 파트) =====

  /**
   * 확인 기한(넣은 시각 + 30일, 미루면 미룬 날 + 30일)이 지난 에이전트 표시 항목. 읽기만 한다.
   * - 씬 = trash.json 씬 기록의 표시(폴더를 훑지 않음). 안쪽 표시 이미지는 표시가 있는 씬 기록만 그 폴더를 읽는다.
   * - 활성 씬 폴더의 이미지 = 색인(trash.json)에서 기한이 지난 줄만 읽는다 — 부팅 때 모든 폴더를 훑지 않는다.
   *   색인이 낡았으면(구버전 저장·씬 이름 변경 등) 다음 자동 정리가 다시 채운다. 활성 프로젝트 목록을 못 읽으면
   *   이미지 쪽은 비운다(불확실하면 묻지 않음 — 지우지도 않는다).
   * - 휴지통에 있는 프로젝트 안의 것은 프로젝트 만료 확인이 맡으므로 넣지 않는다.
   */
  async getExpiredAgentTrash(now: number = Date.now()): Promise<ExpiredAgentTrash> {
    this.ensureLoaded();
    const out: ExpiredAgentTrash = { scenes: [], images: [] };
    for (const [key, entry] of Object.entries(this.data.scenes)) {
      if (!entry || entry.agent === undefined) continue;
      const mark = normalizeSceneAgentMark(entry.agent);
      if (!mark) continue;
      const project = key.substring(0, key.indexOf(':'));
      const slot = key.substring(key.indexOf(':') + 1);
      const type: 'scene' | 'inpaint' = entry.sceneData.type === 'inpaint' ? 'inpaint' : 'scene';
      const root = type === 'scene' ? 'outs' : 'inpaints';
      let sceneExpired = false;
      if (mark.byAgent) {
        const due = agentSceneDue(mark);
        if (due <= now) {
          sceneExpired = true;
          out.scenes.push({ project, slot, type, at: mark.at, due });
        }
      }
      if (sceneExpired) continue; // 안쪽은 씬 항목이 대신한다
      let innerDir: string;
      try {
        innerDir = this.sceneTrashPath(project, entry, root, slot) + '/' + IMAGE_TRASH_DIR;
      } catch (e) {
        continue;
      }
      const inner = await this.readValidAgentMarksAt(innerDir);
      for (const [filename, m] of Object.entries(inner.marks)) {
        const due = agentImageDue(m);
        if (due <= now) out.images.push({ project, root, scene: slot, inTrashedScene: true, filename, at: m.at, due });
      }
    }
    const index = this.data.agentImageScenes ?? [];
    if (!index.some((e) => e.first <= now)) return out;
    let active: Set<string>;
    try {
      active = new Set((await this.scanProjectFiles('.json')).keys());
    } catch (e) {
      console.error('에이전트 휴지통 만료 조회: 프로젝트 목록을 읽지 못해 이미지 쪽은 건너뜀:', e);
      return out;
    }
    for (const loc of index) {
      if (loc.first > now || !active.has(loc.project)) continue;
      let trashDir: string;
      try {
        trashDir = projectPath(loc.root, loc.project, loc.scene, IMAGE_TRASH_DIR);
      } catch (e) {
        continue;
      }
      const r = await this.readValidAgentMarksAt(trashDir);
      for (const [filename, m] of Object.entries(r.marks)) {
        const due = agentImageDue(m);
        if (due <= now) {
          out.images.push({ project: loc.project, root: loc.root, scene: loc.scene, inTrashedScene: false, filename, at: m.at, due });
        }
      }
    }
    return out;
  }

  /**
   * 확인 창의 「미루기」 — 확인 기한을 지금 + 30일로(실제 넣은 시각은 그대로), 구버전 보험 값도 새 기한에 맞춰 뒤로 민다.
   * 이미지는 그 폴더의 meta 큐 안에서 표시 파일을 먼저, 그다음 meta 를 고친다(표시를 못 쓰면 그 폴더는 건너뜀).
   * 표시가 없거나 이미 사라진 항목은 조용히 건너뛴다. 반환 = 실제로 미룬 수.
   */
  async deferAgentTrash(items: AgentTrashDeferItems, now: number = Date.now()): Promise<number> {
    this.ensureLoaded();
    let count = 0;
    let trashChanged = false;
    // 씬
    for (const it of items.scenes ?? []) {
      const entry = this.data.scenes[this.sceneKey(it.project, it.slot)];
      const mark = normalizeSceneAgentMark(entry?.agent);
      if (!entry || !mark || !mark.byAgent) continue;
      mark.due = now + AGENT_TRASH_RETENTION_MS;
      entry.agent = mark;
      entry.deletedAt = Math.max(entry.deletedAt, insuredSceneDeletedAt(mark.at, [mark.due, mark.inner ?? 0], SCENE_RETENTION_MS));
      trashChanged = true;
      count++;
    }
    // 이미지 — 폴더별로 모아 한 번씩
    const groups = new Map<string, { item: NonNullable<AgentTrashDeferItems['images']>[number]; files: string[] }>();
    for (const it of items.images ?? []) {
      const k = JSON.stringify([it.project, it.root, it.scene, it.inTrashedScene]);
      const g = groups.get(k) ?? { item: it, files: [] };
      g.files.push(it.filename);
      groups.set(k, g);
    }
    for (const { item, files } of groups.values()) {
      let trashDir: string;
      let entry: TrashSceneEntry | undefined;
      try {
        if (item.inTrashedScene) {
          entry = this.data.scenes[this.sceneKey(item.project, item.scene)];
          if (!entry) continue;
          trashDir = this.sceneTrashPath(item.project, entry, item.root, item.scene) + '/' + IMAGE_TRASH_DIR;
        } else {
          trashDir = projectPath(item.root, item.project, item.scene, IMAGE_TRASH_DIR);
        }
      } catch (e) {
        continue;
      }
      const metaPath = trashDir + '/' + TRASH_META_FILE;
      const updated = await this.imageMetaQueue.run(metaPath, async () => {
        const read = await this.readAgentMarksAt(trashDir);
        if (read.uncertain) return undefined;
        const marks = read.marks;
        const done: string[] = [];
        for (const f of files) {
          if (!marks[f]) continue;
          marks[f] = deferAgentImageMark(marks[f], now, IMAGE_RETENTION_MS);
          done.push(f);
        }
        if (done.length === 0) return undefined;
        try {
          await this.writeAgentMarksAt(trashDir, marks);
        } catch (e) {
          console.error('에이전트 휴지통 미루기: 표시를 쓰지 못해 건너뜀:', trashDir, e);
          return undefined;
        }
        // 구버전 보험 — 표시를 먼저 썼으므로 여기서 실패해도 새 버전에서는 표시가 지킨다
        try {
          let meta: TrashImageMeta = {};
          try {
            meta = JSON.parse(await backend.readFile(metaPath));
          } catch (e) {}
          for (const f of done) meta[f] = marks[f].metaAt;
          await persistService.write(metaPath, JSON.stringify(meta));
        } catch (e) {
          console.error('에이전트 휴지통 미루기: 보험 값을 쓰지 못함(새 버전은 표시로 지킴):', metaPath, e);
        }
        return { done: done.length, marks };
      });
      if (!updated) continue;
      count += updated.done;
      if (item.inTrashedScene && entry) {
        // 씬 기록의 보험도 새 기한까지(구버전은 씬 폴더째 지우므로)
        const mark = normalizeSceneAgentMark(entry.agent) ?? { at: realTrashTime(entry.deletedAt, undefined) };
        const latest = latestAgentDue(updated.marks);
        if (latest !== undefined) mark.inner = Math.max(mark.inner ?? 0, latest);
        entry.agent = mark;
        entry.deletedAt = Math.max(entry.deletedAt, insuredSceneDeletedAt(mark.at, [mark.inner ?? 0], SCENE_RETENTION_MS));
        trashChanged = true;
      } else if (!item.inTrashedScene) {
        if (this.setAgentIndex(item.project, item.root, item.scene, earliestAgentDue(updated.marks))) trashChanged = true;
      }
    }
    if (trashChanged) await this.saveTrash();
    return count;
  }

  /**
   * 30일 확인 창의 이미지 「영구 삭제」(묶음 5 파트 3) — **사람의 확인 창(ExpiredAgentTrashDialog) 전용. 에이전트 코드에서 부르지 않는다**
   * (이름이 금지 이름 가드 permanentlyDelete* 에 걸린다). 열려 있지 않은 프로젝트의 것도 지우므로 Session 을 받지 않고 경로 재료로 고른다.
   *  · 폴더 = deferAgentTrash 와 같은 방식(활성 씬 = projectPath(root, 프로젝트, 씬, .trash) / 휴지통 씬 안 = sceneTrashPath(…) + /.trash).
   *    활성 씬 폴더 항목은 지금 활성 프로젝트일 때만(목록을 못 읽으면 지우지 않고 실패로). 휴지통 씬 기록이 없으면 조용히 건너뜀.
   *  · 그 폴더의 meta 큐(키 = 그 meta 경로) **안에서** 표시 파일을 다시 읽어, 지금도 표시가 있고·확인 기한이 지났고·넣은 시각(at)이
   *    창이 보여 준 것과 같고·그 파일이 지금 휴지통 폴더에 있는 것만 지운다(씬 창의 「직전 다시 읽기 대조」와 같은 규칙).
   *    표시를 읽지 못하거나(uncertain) 폴더 목록을 못 읽으면 그 폴더는 하나도 지우지 않고 실패로 돌려준다.
   *  · 순서 = 파일 삭제 → meta 줄·표시 줄 제거 → (큐 밖) 색인·휴지통 씬의 inner 보험 값 갱신. 썸네일 캐시는 큐 안에서 무효화.
   *    큐 안에서 같은 키를 다시 잡지 않는다(dropAgentMarks·permanentlyDeleteImages 를 부르지 않음).
   *  · 삭제에 실패한 파일은 남기고(meta·표시 줄도 그대로 — 다음에 다시 물음) failed 로 돌려준다. 대조에 걸린 것(이미 없음·미뤄짐·
   *    다른 항목으로 바뀜)은 조용히 건너뛴다(어느 쪽에도 넣지 않음).
   */
  async permanentlyDeleteExpiredAgentImages(
    items: ExpiredAgentTrash['images'],
    now: number = Date.now(),
  ): Promise<{ deleted: number; failed: ExpiredAgentTrash['images'] }> {
    this.ensureLoaded();
    let deleted = 0;
    const failed: ExpiredAgentTrash['images'] = [];
    let trashChanged = false;
    let anyRemoved = false;

    // 폴더별로 모아 한 번씩(deferAgentTrash 와 같은 묶음 키)
    const groups = new Map<string, ExpiredAgentTrash['images']>();
    for (const it of items) {
      const k = JSON.stringify([it.project, it.root, it.scene, it.inTrashedScene]);
      const g = groups.get(k) ?? [];
      g.push(it);
      groups.set(k, g);
    }

    // 활성 씬 폴더 항목은 지금 활성 프로젝트여야 한다(getExpiredAgentTrash 와 같은 판정) — 필요할 때만 한 번 읽는다
    let active: Set<string> | null | undefined;
    const activeProjects = async (): Promise<Set<string> | null> => {
      if (active !== undefined) return active;
      try {
        active = new Set((await this.scanProjectFiles('.json')).keys());
      } catch (e) {
        console.error('에이전트 휴지통 이미지 영구 삭제: 프로젝트 목록을 읽지 못해 활성 씬 쪽은 지우지 않음:', e);
        active = null;
      }
      return active;
    };

    for (const list of groups.values()) {
      const head = list[0];
      let trashDir: string;
      let entry: TrashSceneEntry | undefined;
      try {
        if (head.inTrashedScene) {
          entry = this.data.scenes[this.sceneKey(head.project, head.scene)];
          if (!entry) continue; // 휴지통 씬이 없어짐(영구 삭제·복원) — 조용히 건너뜀
          trashDir = this.sceneTrashPath(head.project, entry, head.root, head.scene) + '/' + IMAGE_TRASH_DIR;
        } else {
          const act = await activeProjects();
          if (act === null) {
            failed.push(...list);
            continue;
          }
          if (!act.has(head.project)) continue; // 활성 프로젝트가 아니게 됨 — 조용히 건너뜀
          trashDir = projectPath(head.root, head.project, head.scene, IMAGE_TRASH_DIR);
        }
      } catch (e) {
        continue;
      }
      const metaPath = trashDir + '/' + TRASH_META_FILE;
      const result = await this.imageMetaQueue.run(metaPath, async () => {
        const read = await this.readAgentMarksAt(trashDir);
        if (read.uncertain) return { removed: [] as string[], failed: [...list], marks: undefined };
        const marks = read.marks;
        if (Object.keys(marks).length === 0) return { removed: [] as string[], failed: [], marks: undefined };
        let listing: string[];
        try {
          listing = await backend.listFiles(trashDir);
        } catch (e) {
          console.error('에이전트 휴지통 이미지 영구 삭제: 폴더 목록을 읽지 못해 지우지 않음:', trashDir, e);
          return { removed: [] as string[], failed: [...list], marks: undefined };
        }
        const present = new Set(listing.filter(isOutputImageFile));
        // meta 는 지운 줄만 빼서 다시 쓴다. 읽지 못하면(없음·손상) 새로 만들지 않는다(다른 줄의 시각을 잃지 않게).
        let meta: TrashImageMeta | undefined;
        try {
          meta = JSON.parse(await backend.readFile(metaPath));
          if (!meta || typeof meta !== 'object' || Array.isArray(meta)) meta = undefined;
        } catch (e) {
          meta = undefined;
        }
        const removed: string[] = [];
        const removedPaths: string[] = [];
        const notDeleted: ExpiredAgentTrash['images'] = [];
        const seen = new Set<string>();
        for (const it of list) {
          const f = it.filename;
          if (seen.has(f)) continue;
          seen.add(f);
          // 파일 이름 하나만(경로 조각 금지) — 표시 파일 키는 디스크의 글자라 그대로 믿지 않는다
          if (!f || f.includes('/') || f.includes('\\') || f === '.' || f === '..') continue;
          const m = marks[f];
          // 직전 다시 읽기 대조 — 지금도 표시가 있고, 넣은 시각이 같고, 기한이 지났고, 파일이 휴지통에 있다
          if (!m || m.at !== it.at || agentImageDue(m) > now || !present.has(f)) continue;
          const trashPath = trashDir + '/' + f;
          let ok = false;
          try {
            await backend.deleteFile(trashPath);
            ok = true;
          } catch (e) {
            // 이미 없는 파일이면 지운 것으로 본다. 확인 자체가 실패하면 「아직 있음」(meta·표시를 남김)
            ok = !(await backend.existFile(trashPath).catch(() => true));
            if (!ok) console.error('에이전트 휴지통 이미지 영구 삭제 실패:', trashPath, e);
          }
          if (ok) {
            removed.push(f);
            removedPaths.push(trashPath);
            delete marks[f];
            if (meta) delete meta[f];
          } else {
            notDeleted.push(it);
          }
        }
        if (removed.length === 0) return { removed, failed: notDeleted, marks: undefined };
        // 남은 유효 표시 = 파일이 아직 휴지통에 있는 줄(무효 줄은 자동 정리처럼 함께 걷어 낸다)
        const removedSet = new Set(removed);
        const remaining = validAgentImageMarks(marks, new Set([...present].filter((f) => !removedSet.has(f))));
        try {
          await imageService.invalidateCacheBatch(removedPaths);
        } catch (e) {}
        if (meta) {
          try {
            await persistService.write(metaPath, JSON.stringify(meta));
          } catch (e) {
            // 남은 meta 줄은 파일이 없어 자동 정리가 걷어 낸다(해가 없음)
            console.error('에이전트 휴지통 이미지 영구 삭제: meta 를 쓰지 못함(무해):', metaPath, e);
          }
        }
        try {
          await this.writeAgentMarksAt(trashDir, remaining);
        } catch (e) {
          // 남은 표시 줄은 파일이 휴지통에 없어 무효 — 해가 없다(자동 정리가 걷어 낸다)
          console.error('에이전트 휴지통 이미지 영구 삭제: 표시를 정리하지 못함(무해):', trashDir, e);
        }
        return { removed, failed: notDeleted, marks: remaining };
      });
      failed.push(...result.failed);
      if (!result.marks) continue;
      deleted += result.removed.length;
      anyRemoved = true;
      // 남은 유효 표시(파일이 아직 휴지통에 있는 줄)로 색인·보험을 맞춘다
      if (head.inTrashedScene) {
        if (entry && entry.agent !== undefined) {
          const mark = normalizeSceneAgentMark(entry.agent);
          if (mark) {
            // inner(구버전 보험 계산용)만 남은 표시에 맞춘다. deletedAt 은 낮추지 않는다(구버전에서 더 오래 지키는 쪽 —
            // 새 버전 자동 정리가 안쪽 표시가 다 풀린 것을 보고 실제 시각으로 되돌린다).
            const latest = latestAgentDue(result.marks);
            if (latest !== undefined) mark.inner = latest;
            else delete mark.inner;
            entry.agent = mark;
            trashChanged = true;
          }
        }
      } else if (this.setAgentIndex(head.project, head.root, head.scene, earliestAgentDue(result.marks))) {
        trashChanged = true;
      }
    }
    if (trashChanged) await this.saveTrash();
    if (anyRemoved) this.dispatchEvent(new CustomEvent('trash-updated'));
    return { deleted, failed };
  }
}
