// 휴지통 서비스의 맨 위 층 — 자동 정리. 아래 층은 ./trash/ 에 있다.
import { backend, imageService } from '.';
import { persistService } from './PersistenceService';
import { isOutputImageFile } from './imageFormats';
import { projectPath } from './projectPaths';
import { isWorkspaceLayout } from './storageLayout';
import { AGENT_TRASH_MARK_FILE, validAgentImageMarks, type AgentImageMarks } from './agentTrashMark';
import { IMAGE_TRASH_DIR, TRASH_META_FILE, IMAGE_RETENTION_MS, SCENE_RETENTION_MS } from './trash/trashTypes';
import type { TrashImageMeta } from './trash/trashTypes';
import { TrashProjects } from './trash/TrashProjects';
export type { TrashOrigin } from './agentTrashMark';
export { normalizeProjectSidecar, IMAGE_RETENTION_DAYS, SCENE_RETENTION_DAYS, PROJECT_RETENTION_DAYS, KeyedSerialQueue, trashEvacuationFolder } from './trash/trashTypes';
export type { ProjectSidecarSnapshot, ProjectTrashRestoreResult, DeletedProjectInfo, ImageTrashMoveResult, ImageTrashRestoreResult } from './trash/trashTypes';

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
    //    만료 = 기록의 deletedAt + 14일 하나(2026-12-12 — 사람·에이전트 같음, 에이전트 표시는 이름표일 뿐 판정에 쓰지 않는다).
    //    옛 형식 표시 기록(2026-12-02 ~ 12-12)은 deletedAt 이 뒤로 밀려 있어 이 판정만으로 넣은 지 30일째(미뤘으면 그 기한)에 지워진다.
    const sceneKeys = Object.keys(this.data.scenes);
    for (const key of sceneKeys) {
      const entry = this.data.scenes[key];
      if (!entry) continue;
      const [projectName, sceneName] = [
        key.substring(0, key.indexOf(':')),
        key.substring(key.indexOf(':') + 1),
      ];
      const sceneType = entry.sceneData.type === 'inpaint' ? 'inpaint' : 'scene';
      const age = now - entry.deletedAt;
      if (age >= SCENE_RETENTION_MS) {
        console.log('자동 정리: 씬 ' + key + ' 영구 삭제');
        await this.permanentlyDeleteScene(projectName, sceneName, sceneType as 'scene' | 'inpaint');
      }
    }

    // 3. Cleanup expired images (3 days) — 폴더 소속 프로젝트 포함
    //    만료 = .trash_meta.json 의 값 + 3일 하나(2026-12-12 — 사람·에이전트 같음). 옛 형식 표시 이미지는 그 값이 뒤로 밀려 있어
    //    넣은 지 30일째(미뤘으면 그 기한)에 지워진다. 표시 파일은 이름표용 — 지운 파일·휴지통에 없는 파일의 표시 줄을 걷어 낸다.
    let activeProjects: string[];
    try {
      activeProjects = Array.from((await this.scanProjectFiles('.json')).keys());
    } catch (e) {
      return;
    }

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
              const removedNames = new Set<string>();
              const trashDir = projectPath(imgDir, projectName, sceneDir, IMAGE_TRASH_DIR);
              let listing: string[] | undefined;
              try {
                listing = await backend.listFiles(trashDir);
              } catch (e) {
                listing = undefined;
              }
              // 에이전트 표시 — 목록에 표시 파일이 있을 때만 읽는다(목록을 못 읽었으면 직접 확인).
              // 표시 파일이 있는데 읽지 못하면(손상·IO) 표시 파일은 건드리지 않는다(만료 판정은 표시와 무관하게 그대로).
              const read =
                listing && !listing.includes(AGENT_TRASH_MARK_FILE)
                  ? { marks: {} as AgentImageMarks, uncertain: false }
                  : await this.readAgentMarksAt(trashDir, listing ? true : undefined);
              const marks = read.marks;
              // 고아 입양: .trash 에 실재하지만 meta 에 없는 파일(과거 삭제 실패로
              // meta 만 지워진 잔재 등)은 지금 시각으로 등록해 보관 기한(3일)의
              // 시계를 다시 돌린다 — 등록이 없으면 자동 정리 대상에서 영구히 빠진다.
              // 에이전트 표시가 있는 파일은 표시에 적어 둔 meta 값으로(시계를 되돌리지 않는다 — 옛 형식이면 뒤로 민 값 그대로).
              // 표시 파일을 읽지 못했으면 입양을 이번에 하지 않는다(옛 형식의 뒤로 민 값을 몰라 「지금」으로 당기지 않게).
              const actual = listing?.filter(isOutputImageFile);
              if (actual && !read.uncertain) {
                for (const f of actual) {
                  if (!(f in meta)) {
                    meta[f] = marks[f] ? marks[f].metaAt : now;
                    metaChanged = true;
                  }
                }
              }
              for (const [filename, deletedAt] of Object.entries(meta)) {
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
                    removedNames.add(filename);
                  }
                }
              }
              try {
                await imageService.invalidateCacheBatch(removedPaths);
              } catch (e) {}
              if (metaChanged) {
                await persistService.write(trashMetaPath, JSON.stringify(meta));
              }
              // 표시 줄 정리 — 지운 파일과 휴지통에 없는 파일(구버전 복원·비우기·이동 실패의 잔재)의 줄을 걷어 낸다.
              // 표시 파일을 읽지 못했으면 고치지 않는다.
              if (!read.uncertain) {
                const present = actual ? new Set(actual.filter((f) => !removedNames.has(f))) : undefined;
                const valid = validAgentImageMarks(marks, present, meta);
                if (Object.keys(valid).length !== Object.keys(marks).length) {
                  try {
                    await this.writeAgentMarksAt(trashDir, valid);
                  } catch (e) {}
                }
              }
            } catch (e) {
              // No trash meta = no trash images to clean
            }
          });
        }
      }
    }
  }
}
