// 휴지통 서비스의 씬 층 — 씬 휴지통 이동·복원·영구 삭제.
import { backend, sessionService } from '..';
import { GenericScene, IInpaintScene, IScene, Session, genericSceneFromJSON } from '../types';
import { PNG_IMAGE_EXT } from '../imageFormats';
import { projectPath, workspacePath, PROJECT_SCENE_MASK_ROOTS, type ProjectImageRoot } from '../projectPaths';
import { isWorkspaceLayout, physicalDirOf } from '../storageLayout';
import { pickTrashSlotName, sceneTrashBelongsTo, trashSlotCompareKey } from '../trashList';
import { AGENT_TRASH_MARK_FILE, agentSceneDue, earliestAgentDue, insuredSceneDeletedAt, latestAgentDue, normalizeSceneAgentMark, realTrashTime, AGENT_TRASH_RETENTION_MS, type TrashOrigin, type TrashSceneAgentMark } from '../agentTrashMark';
import { IMAGE_TRASH_DIR, SCENE_RETENTION_MS, sceneMaskFileName, isSceneMaskFileName } from './trashTypes';
import type { TrashSceneEntry } from './trashTypes';
import { TrashImages } from './TrashImages';

export class TrashScenes extends TrashImages {
  // ===== Scene trash =====

  protected sceneKey(projectName: string, sceneName: string): string {
    return projectName + ':' + sceneName;
  }

  // 반환값(U0-a T4): 휴지통 슬롯 이름(기록 키의 씬 부분 = restoreScene 에 넘길 이름).
  // 다른 창 잠금으로 조용히 돌아오면 undefined(씬은 그대로 남음). 이동 실패는 throw.
  // origin(2026-12-02 묶음 1-2): 에이전트가 넣으면 기록에 표시(agent.byAgent)를 싣고 deletedAt 을 구버전 보험으로 민다.
  // 출처와 무관하게, 옮긴 씬 폴더 안 이미지 휴지통에 에이전트 표시 이미지가 있으면 기록에 표시(agent — byAgent 없음)와
  // 보험을 건다(사람이 지운 씬 안의 표시 이미지가 씬과 함께 14일에 사라지지 않게). 둘 다 없으면 예전과 같은 기록.
  async moveSceneToTrash(
    session: Session,
    scene: GenericScene,
    origin?: TrashOrigin,
  ): Promise<string | undefined> {
    // 씬 제거는 outs 폴더를 .trash 로 옮기는 구조 변경 — 다른 창이 소유(=이 창이
    // 미러)한 프로젝트에서는 차단하고 소유 창에 토스트를 띄운다(P3, W6 후속).
    if (!(await sessionService.guardCrossWindowLock(session.name, '씬 제거')))
      return undefined;
    this.ensureLoaded();
    // 2026-10-02 S1: 이동을 먼저 하고, 이동이 확인된 뒤에만 기록 저장·씬 제거를 한다.
    // 예전에는 기록을 먼저 덮어쓰고 이동 실패를 console 로만 남긴 채 씬을 지워, 같은 이름
    // 재삭제 시 옛 기록이 사라지거나(키 덮어씀) 이미지가 outs 에 남거나 휴지통 폴더에 병합됐다.
    const fail = (reason: string) =>
      new Error(
        `씬 "${scene.name}"을(를) 휴지통으로 옮기지 못해 삭제하지 않았습니다. ${reason}`,
      );
    const imgDir: 'outs' | 'inpaints' = scene.type === 'scene' ? 'outs' : 'inpaints';

    // 1) 슬롯 이름 — 기록 키·휴지통 폴더·마스크 파일·sceneData.name 을 모두 이 이름으로 맞춘다.
    const slot = await this.chooseSceneSlot(session, scene, fail);

    // 2) 변형 씬(구형)의 마스크·원본 파일 → .trash/<슬롯>.png (있을 때만). 실패하면 되돌리고 중단.
    const movedFiles: { from: string; to: string }[] = [];
    const revertMovedFiles = async (): Promise<string[]> => {
      const stuck: string[] = [];
      for (const m of movedFiles.slice().reverse()) {
        try {
          await backend.renameFile(m.to, m.from);
        } catch (e) {
          stuck.push(m.to);
        }
      }
      return stuck;
    };
    if (scene.type === 'inpaint') {
      for (const dir of PROJECT_SCENE_MASK_ROOTS) {
        const maskSrc = projectPath(dir, session.name, sceneMaskFileName(scene.name));
        if (!(await backend.existFile(maskSrc))) continue;
        const maskDst = projectPath(dir, session.name, IMAGE_TRASH_DIR, sceneMaskFileName(slot));
        try {
          await backend.writeFile(projectPath(dir, session.name, IMAGE_TRASH_DIR, '.gitkeep'), '');
        } catch (e) {}
        try {
          await backend.renameFile(maskSrc, maskDst);
          movedFiles.push({ from: maskSrc, to: maskDst });
        } catch (e) {
          console.error('씬 마스크/원본 휴지통 이동 실패:', maskSrc, e);
          const stuck = await revertMovedFiles();
          throw fail(
            '마스크/원본 파일을 옮기지 못했습니다.' +
              (stuck.length ? ` 일부 파일이 휴지통 폴더에 남아 있습니다: ${stuck.join(', ')}` : ''),
          );
        }
      }
    }

    // 3) 씬 이미지 폴더 → .trash/<슬롯> (원본 폴더가 있을 때만 — 이미지 없는 씬은 폴더가 없어 정상).
    const srcDir = projectPath(imgDir, session.name, scene.name);
    const dstDir = projectPath(imgDir, session.name, IMAGE_TRASH_DIR, slot);
    let folderMoved = false;
    if (await backend.existFile(srcDir)) {
      try {
        await backend.writeFile(projectPath(imgDir, session.name, IMAGE_TRASH_DIR, '.gitkeep'), '');
      } catch (e) {}
      let moveError: unknown = undefined;
      try {
        await backend.renameDir(srcDir, dstDir);
      } catch (e) {
        moveError = e;
      }
      const srcLeft = await backend.existFile(srcDir);
      const moved = !srcLeft && (moveError === undefined || (await backend.existFile(dstDir)));
      if (!moved) {
        console.error('씬 디렉토리 휴지통 이동 실패:', srcDir, moveError);
        const partial = await backend.existFile(dstDir);
        const stuck = await revertMovedFiles();
        throw fail(
          '이미지 폴더를 옮기지 못했습니다(파일 잠금·권한 등). 잠시 뒤 다시 시도해 주세요.' +
            (partial
              ? ` 일부 이미지가 휴지통 폴더(.trash/${slot})에 복사됐을 수 있습니다 — 원래 폴더는 그대로 남아 있습니다.`
              : '') +
            (stuck.length ? ` 되돌리지 못한 파일: ${stuck.join(', ')}` : ''),
        );
      }
      folderMoved = true;
    }

    // 3-1) 옮긴 폴더 안의 에이전트 표시 이미지(읽기만 — 표시 파일이 없으면 IO 한 번으로 끝). 읽지 못하면 30일을 지킨다.
    const now = Date.now();
    let innerUntil: number | undefined;
    if (folderMoved) {
      const innerDir = dstDir + '/' + IMAGE_TRASH_DIR;
      let hasMarkFile: boolean;
      try {
        hasMarkFile = await backend.existFile(innerDir + '/' + AGENT_TRASH_MARK_FILE);
      } catch (e) {
        hasMarkFile = true;
      }
      if (hasMarkFile) {
        const inner = await this.readValidAgentMarksAt(innerDir);
        innerUntil = inner.uncertain ? now + AGENT_TRASH_RETENTION_MS : latestAgentDue(inner.marks);
      }
    }

    // 4) 기록 저장 + 씬 제거
    const sceneData = {
      ...(scene.toJSON() as IScene | IInpaintScene),
      name: slot,
    } as IScene | IInpaintScene;
    const entry: TrashSceneEntry = { sceneData, deletedAt: now };
    if (slot !== scene.name) entry.originalName = scene.name;
    const projectDir = isWorkspaceLayout() ? physicalDirOf(session.name) : undefined;
    if (projectDir) entry.projectDir = projectDir;
    if (origin || innerUntil !== undefined) {
      const mark: TrashSceneAgentMark = { at: now };
      if (origin) mark.byAgent = true;
      if (origin?.tool) mark.tool = origin.tool;
      if (innerUntil !== undefined) mark.inner = innerUntil;
      entry.agent = mark;
      const keep = [innerUntil ?? 0];
      if (origin) keep.push(agentSceneDue(mark));
      entry.deletedAt = insuredSceneDeletedAt(now, keep, SCENE_RETENTION_MS);
    }
    this.data.scenes[this.sceneKey(session.name, slot)] = entry;
    // 활성 폴더 색인에서는 뺀다(이제 씬 기록이 그 표시를 가리킨다)
    this.setAgentIndex(session.name, imgDir, scene.name, undefined);

    session.removeScene(scene.type, scene.name);

    await this.saveTrash();
    return slot;
  }

  // 휴지통 슬롯 이름 결정(S1). 이미 쓰인 이름 = 이 프로젝트 이름의 기록 키(종류·소속 무관 —
  // 키 유일성) + 다른 현재 씬 이름(복원 시 충돌 방지) + 대상 루트 .trash 안의 폴더/파일.
  // .trash 목록을 못 읽으면(부재는 [] 로 흡수됨) 판단할 수 없으므로 삭제를 중단한다.
  private async chooseSceneSlot(
    session: Session,
    scene: GenericScene,
    fail: (reason: string) => Error,
  ): Promise<string> {
    const taken: string[] = [];
    const prefix = session.name + ':';
    for (const key of Object.keys(this.data.scenes)) {
      if (key.startsWith(prefix)) taken.push(key.substring(prefix.length));
    }
    const selfKey = trashSlotCompareKey(scene.name);
    for (const s of [...session.getScenes('scene'), ...session.getScenes('inpaint')]) {
      if (trashSlotCompareKey(s.name) !== selfKey) taken.push(s.name);
    }
    const roots: ProjectImageRoot[] =
      scene.type === 'scene' ? ['outs'] : ['inpaints', ...PROJECT_SCENE_MASK_ROOTS];
    for (const root of roots) {
      let names: string[];
      try {
        names = await backend.listFiles(projectPath(root, session.name, IMAGE_TRASH_DIR));
      } catch (e) {
        console.error('휴지통 폴더 목록 읽기 실패:', root, e);
        throw fail('휴지통 폴더를 확인하지 못했습니다.');
      }
      const isMaskRoot = (PROJECT_SCENE_MASK_ROOTS as readonly string[]).includes(root);
      for (const n of names) {
        taken.push(n);
        if (isMaskRoot && isSceneMaskFileName(n)) {
          taken.push(n.slice(0, -(PNG_IMAGE_EXT.length + 1)));
        }
      }
    }
    return pickTrashSlotName(scene.name, taken);
  }

  // 씬 휴지통 기록의 파일 위치(.trash/…). 신 배치에서 기록의 projectDir 가 지금 그 이름으로
  // 등록된 폴더와 다르면(같은 이름의 다른 프로젝트 — 휴지통의 옛 프로젝트 등) 기록이 가리키는
  // 폴더를 직접 쓴다. 그 외에는 이름 관문(projectPath).
  protected sceneTrashPath(
    projectName: string,
    entry: TrashSceneEntry | undefined,
    root: ProjectImageRoot,
    leaf: string,
  ): string {
    if (
      isWorkspaceLayout() &&
      entry?.projectDir &&
      physicalDirOf(projectName) !== entry.projectDir
    ) {
      return workspacePath(entry.projectDir, root, IMAGE_TRASH_DIR, leaf);
    }
    return projectPath(root, projectName, IMAGE_TRASH_DIR, leaf);
  }

  // 이 프로젝트(지금 그 이름으로 열려 있는 것) 소속 기록인지. 구 배치는 이름만으로 판정.
  private sceneEntryBelongs(projectName: string, entry: TrashSceneEntry): boolean {
    if (!isWorkspaceLayout()) return true;
    return sceneTrashBelongsTo(entry, physicalDirOf(projectName));
  }

  getDeletedScenes(projectName: string): {
    name: string;
    type: 'scene' | 'inpaint';
    deletedAt: number;
    originalName?: string;
    byAgent?: true;
  }[] {
    this.ensureLoaded();
    const prefix = projectName + ':';
    const result: {
      name: string;
      type: 'scene' | 'inpaint';
      deletedAt: number;
      originalName?: string;
      byAgent?: true;
    }[] = [];
    for (const [key, entry] of Object.entries(this.data.scenes)) {
      if (key.startsWith(prefix)) {
        if (!this.sceneEntryBelongs(projectName, entry)) continue;
        const sceneName = key.substring(prefix.length);
        // 에이전트 표시가 있으면 실제 넣은 시각(deletedAt 은 구버전 보험으로 뒤로 민 값 — realTrashTime)
        const mark = normalizeSceneAgentMark(entry.agent);
        result.push({
          name: sceneName,
          type: entry.sceneData.type === 'inpaint' ? 'inpaint' : 'scene',
          deletedAt: realTrashTime(entry.deletedAt, mark),
          ...(typeof entry.originalName === 'string' && entry.originalName
            ? { originalName: entry.originalName }
            : {}),
          ...(mark?.byAgent ? { byAgent: true as const } : {}),
        });
      }
    }
    return result;
  }

  // 반환값(U0-a T1): 세션에 다시 넣은 씬 객체. 다른 창 잠금으로 조용히 돌아오면 undefined
  // (씬·기록·파일 무변경 — 소유 창에 토스트). 그 밖의 실패는 throw.
  // 순서 = 검사(기록·소속·이름 충돌·역직렬화) → (변형 씬 구형) 마스크·원본 복귀 → 이미지 폴더 복귀
  // → **이동이 확인된 뒤에만** 씬 추가·기록 삭제(moveSceneToTrash 와 같은 검증). 휴지통 쪽 원본이
  // 있는데 옮기지 못했거나, 원래 위치에 같은 이름 폴더·파일이 이미 있으면(병합·덮어쓰기 금지)
  // 먼저 옮긴 것을 되돌리고 throw — 씬·기록 무변경. 휴지통 쪽에 원본이 없으면(이미지 없는 씬) 정상.
  // 복원 이름 = 슬롯 이름, 위치 = 맨 뒤(원래 이름·위치 복구는 호출부 몫).
  async restoreScene(session: Session, sceneName: string): Promise<GenericScene | undefined> {
    // 씬 복원도 outs 폴더를 옮기는 구조 변경 — 다른 창 소유 프로젝트면 차단(moveSceneToTrash 와 같은 방식).
    if (!(await sessionService.guardCrossWindowLock(session.name, '씬 복원')))
      return undefined;
    this.ensureLoaded();
    const key = this.sceneKey(session.name, sceneName);
    const entry = this.data.scenes[key];
    if (!entry) throw new Error('씬을 휴지통에서 찾을 수 없습니다');
    // 신 배치: 같은 이름의 다른 프로젝트(휴지통의 옛 프로젝트 등) 소속 기록은 여기서 복원하지 않는다.
    if (!this.sceneEntryBelongs(session.name, entry)) {
      throw new Error('이 씬은 같은 이름의 다른 프로젝트 휴지통 항목이라 여기서 복원할 수 없습니다');
    }

    const sceneType = entry.sceneData.type === 'inpaint' ? 'inpaint' : 'scene';

    // Check name conflict — 복원 이름 = 키의 씬 이름(슬롯 이름, S1)
    if (session.hasScene(sceneType, sceneName)) {
      throw new Error('같은 이름의 씬이 이미 존재합니다');
    }

    // 역직렬화를 파일 이동보다 먼저 — 실패하면 아무것도 옮기지 않는다(예전엔 폴더를 먼저 옮겨
    // 씬 없는 outs 폴더가 남았다). 휴지통 항목은 보존.
    const restoredScene = genericSceneFromJSON(entry.sceneData);
    if (!restoredScene) {
      throw new Error('씬 데이터를 복원할 수 없습니다: ' + sceneName);
    }
    // 폴더 이름(키)과 씬 이름이 어긋난 옛 기록에서도 이미지 폴더와 씬이 짝을 이루도록 키 이름을 쓴다.
    if (restoredScene.name !== sceneName) restoredScene.name = sceneName;

    const fail = (reason: string) =>
      new Error(`씬 "${sceneName}"을(를) 휴지통에서 복원하지 못했습니다. ${reason}`);
    const movedFiles: { from: string; to: string }[] = [];
    const revertMovedFiles = async (): Promise<string[]> => {
      const stuck: string[] = [];
      for (const m of movedFiles.slice().reverse()) {
        try {
          await backend.renameFile(m.to, m.from);
        } catch (e) {
          stuck.push(m.to);
        }
      }
      return stuck;
    };
    const stuckLine = (stuck: string[]) =>
      stuck.length ? ` 되돌리지 못한 파일: ${stuck.join(', ')}` : '';

    // 1) 변형 씬(구형) 마스크·원본 파일 → 원래 위치 (휴지통 쪽에 있을 때만)
    if (sceneType === 'inpaint') {
      for (const dir of PROJECT_SCENE_MASK_ROOTS) {
        const maskSrc = projectPath(dir, session.name, IMAGE_TRASH_DIR, sceneMaskFileName(sceneName));
        if (!(await backend.existFile(maskSrc))) continue;
        const maskDst = projectPath(dir, session.name, sceneMaskFileName(sceneName));
        if (await backend.existFile(maskDst)) {
          const stuck = await revertMovedFiles();
          throw fail('원래 위치에 같은 이름의 마스크/원본 파일이 이미 있습니다.' + stuckLine(stuck));
        }
        let moveError: unknown = undefined;
        try {
          await backend.renameFile(maskSrc, maskDst);
        } catch (e) {
          moveError = e;
        }
        if (moveError !== undefined) {
          const moved = !(await backend.existFile(maskSrc)) && (await backend.existFile(maskDst));
          if (!moved) {
            console.error('씬 마스크/원본 복원 실패:', maskSrc, moveError);
            const stuck = await revertMovedFiles();
            throw fail('마스크/원본 파일을 옮기지 못했습니다.' + stuckLine(stuck));
          }
        }
        movedFiles.push({ from: maskSrc, to: maskDst });
      }
    }

    // 2) 씬 이미지 폴더 → 원래 위치 (projectPath 경유 — 신 배치 자동 분기)
    const imgDir: 'outs' | 'inpaints' = sceneType === 'scene' ? 'outs' : 'inpaints';
    const srcDir = projectPath(imgDir, session.name, IMAGE_TRASH_DIR, sceneName);
    const dstDir = projectPath(imgDir, session.name, sceneName);
    if (await backend.existFile(srcDir)) {
      // 원래 자리에 같은 이름 폴더가 있으면 병합하지 않는다(PC Windows renameDir 은 실패 시
      // 복사로 넘어가 합쳐지고, Android 는 거부 — 존재 확인을 먼저 해 양쪽을 같게).
      if (await backend.existFile(dstDir)) {
        const stuck = await revertMovedFiles();
        throw fail(
          '원래 위치에 같은 이름의 이미지 폴더가 이미 있어 합치지 않았습니다.' + stuckLine(stuck),
        );
      }
      let moveError: unknown = undefined;
      try {
        await backend.renameDir(srcDir, dstDir);
      } catch (e) {
        moveError = e;
      }
      const srcLeft = await backend.existFile(srcDir);
      const moved = !srcLeft && (moveError === undefined || (await backend.existFile(dstDir)));
      if (!moved) {
        console.error('씬 디렉토리 복원 실패:', srcDir, moveError);
        const partial = srcLeft && (await backend.existFile(dstDir));
        const stuck = await revertMovedFiles();
        throw fail(
          '이미지 폴더를 옮기지 못했습니다(파일 잠금·권한 등). 잠시 뒤 다시 시도해 주세요.' +
            (partial
              ? ' 일부 이미지가 원래 위치에 복사됐을 수 있습니다 — 휴지통 쪽 폴더는 그대로 남아 있습니다.'
              : '') +
            stuckLine(stuck),
        );
      }
    }

    // 3) 이동이 확인된 뒤에만 씬 추가·기록 삭제
    // 에이전트 표시가 있던 기록이면 되살린 폴더 안의 표시 이미지를 활성 폴더 색인으로 옮긴다(읽기만 — 표시는 폴더와 함께 왔다)
    let innerFirst: number | undefined;
    if (entry.agent !== undefined) {
      const inner = await this.readValidAgentMarksAt(dstDir + '/' + IMAGE_TRASH_DIR);
      innerFirst = earliestAgentDue(inner.marks);
    }
    session.addScene(restoredScene);
    delete this.data.scenes[key];
    this.setAgentIndex(session.name, imgDir, sceneName, innerFirst);
    await this.saveTrash();
    return restoredScene;
  }

  async permanentlyDeleteScene(projectName: string, sceneName: string, sceneType: 'scene' | 'inpaint'): Promise<void> {
    this.ensureLoaded();
    const key = this.sceneKey(projectName, sceneName);
    const entry = this.data.scenes[key] as TrashSceneEntry | undefined;

    // Delete directory (projectPath 경유 — 신 배치 자동 분기. 다른 동명 프로젝트 소속 기록은 그 폴더)
    const imgDir: 'outs' | 'inpaints' = sceneType === 'scene' ? 'outs' : 'inpaints';
    try {
      await backend.deleteDir(this.sceneTrashPath(projectName, entry, imgDir, sceneName));
    } catch (e) {}

    // Delete mask/org for inpaint
    if (sceneType === 'inpaint') {
      for (const maskDir of PROJECT_SCENE_MASK_ROOTS) {
        try {
          await backend.deleteFile(
            this.sceneTrashPath(projectName, entry, maskDir, sceneMaskFileName(sceneName)),
          );
        } catch (e) {}
      }
    }

    delete this.data.scenes[key];
    await this.saveTrash();
  }
}
