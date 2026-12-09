// AI 에이전트 묶음 5 파트 2 — 이미지 표시(image_mark)·이미지 휴지통(delete·trash_restore 의 target: image, scene_list 의 trash + names)을
// 실제 앱에 잇는 곳(models/agent 의 순수 파일은 서비스를 모른다). 부르는 쪽은 agent/agentRuntime.ts(읽기)·agent/agentWriteRuntime.ts(쓰기)뿐.
//
// · 휴지통 목록 = trashService.getTrashImages(화면 결과 보기 휴지통 탭과 같은 조회 — 읽기만, 시각은 실제 넣은 시각).
// · 휴지통으로 = deleteUndo.beginImageDelete(화면 이미지 삭제와 같은 기록기)에 에이전트 출처(휴지통 표시)를 넣어 연다. 경로는 화면과 같은
//   imageService.getOutputDir + '/' + 파일 이름. 기록기 밖의 파일 이동·영구 삭제·휴지통 비우기는 부르지 않는다. gameService.refreshList 도 부르지 않는다
//   (목록 재로딩은 기록기 안의 서비스가 한다).
// · 되살리기 = deleteUndo.restoreTrashImagesRecorded(화면 「복원」과 같은 함수 — 같은 이름 파일이 있으면 덮지 않음, 씬마다 되돌리기 1항목).
// · 표시 = imageStateUndo.markImagesRecorded(즐겨찾기 setImageMain·이미지 북마크 setImageBookmark 의 절대값 — 사람의 토글은 그대로).
// · 북마크 저장 막힘 = SessionService 의 부팅 읽기 실패 표시(metaLoadFailed, 공개 조회 없음)를 읽기만(agentProjectFolderApp 과 같은 방식).
import { imageService, sessionService, trashService } from '.';
import { beginImageDelete, restoreTrashImagesRecorded } from './deleteUndo';
import { markImagesRecorded } from './imageStateUndo';
import type { ImageMarkOutcome, SceneImageMarkPlan } from './imageStateUndo';
import type { TrashOrigin } from './agentTrashMark';
import type { GenericScene, Session } from './types';
import type { UndoService } from './undoService';

const baseName = (p: string) => p.split('/').pop() ?? p;

/** 그 씬의 이미지 휴지통(읽기만) */
export function readImageBinForAgent(
  session: Session,
  scene: GenericScene,
): Promise<{ filename: string; deletedAt: number; byAgent?: true }[]> {
  return trashService.getTrashImages(session, scene);
}

/** 이미지 북마크 파일의 저장 막힘 — true 막힘, false 아님, 모양이 예상과 다르면 null(알 수 없음) */
export function imageBookmarkBlockedForAgent(): boolean | null {
  try {
    const failed = (sessionService as unknown as { metaLoadFailed?: unknown }).metaLoadFailed;
    if (!(failed instanceof Set)) return null;
    return failed.has('bookmarks.json');
  } catch {
    return null;
  }
}

/** image_mark — 절대값 기록 함수 한 번(묶음 이름표 label = 되돌리기 1항목) */
export function markImagesForAgent(
  session: Session,
  plans: readonly SceneImageMarkPlan[],
  label: string,
  opts: { service: UndoService },
): ImageMarkOutcome {
  return markImagesRecorded(session, plans, label, { service: opts.service });
}

export interface AgentImageBinRecorder {
  /** 한 씬의 파일(이름)을 휴지통으로 — 기록기의 delete 를 바로 부른다(첫 await 전에 서비스 호출 시작). 돌려줌 = 이름 */
  put(scene: GenericScene, files: readonly string[]): Promise<{ moved: string[]; failed: string[] }>;
  /** 기록기 commit(옮긴 것이 있으면 1항목). 부르는 쪽이 바깥 묶음 안에서 부른다 */
  commit(): boolean;
}

/** delete 의 target: image — 화면 이미지 삭제와 같은 기록기를 에이전트 출처로 연다 */
export function beginImageBinForAgent(
  session: Session,
  opts: { service: UndoService; origin: TrashOrigin },
): AgentImageBinRecorder {
  const rec = beginImageDelete(session, { service: opts.service, origin: opts.origin });
  return {
    put: (scene, files) => {
      const dir = imageService.getOutputDir(session, scene);
      return rec
        .delete(
          scene,
          files.map((f) => dir + '/' + f),
          { notify: false },
        )
        .then((r) => ({ moved: r.moved.map(baseName), failed: r.failed.map(baseName) }));
    },
    commit: () => rec.commit(),
  };
}

/** trash_restore 의 target: image — 화면 「복원」과 같은 함수(씬마다 되돌리기 1항목, 덮어쓰지 않음) */
export async function bringBackImagesForAgent(
  session: Session,
  scene: GenericScene,
  files: readonly string[],
  opts: { service: UndoService },
): Promise<{ restored: string[]; failed: string[]; missing: string[] }> {
  const r = await restoreTrashImagesRecorded(session, scene, [...files], { service: opts.service });
  return { restored: [...r.restored], failed: [...r.failed], missing: [...(r.missing ?? [])] };
}
