// 휴지통 서비스의 바닥 층 — 상태(data·loaded·imageMetaQueue)와 trash.json 읽기·쓰기.
import { backend } from '..';
import { persistService } from '../PersistenceService';
import { normalizeAgentImageIndex } from '../agentTrashMark';
import { TRASH_FILE, KeyedSerialQueue } from './trashTypes';
import type { TrashData } from './trashTypes';

export class TrashCore extends EventTarget {
  protected data: TrashData = { scenes: {}, projects: {} };
  protected loaded: boolean = false;
  // 이미지 휴지통 meta 경로별 직렬화(T3). 키 = getImageTrashMetaPath / autoCleanup 의 같은 경로 문자열.
  protected imageMetaQueue = new KeyedSerialQueue();

  // ===== Core persistence =====

  async loadTrash(): Promise<void> {
    if (!(await backend.existFile(TRASH_FILE))) {
      this.data = { scenes: {}, projects: {} };
      this.loaded = true;
      return;
    }
    try {
      const str = await backend.readFile(TRASH_FILE);
      const parsed = JSON.parse(str);
      this.data = {
        scenes: parsed.scenes || {},
        projects: parsed.projects || {},
      };
      // 색인은 있을 때만 싣는다(없으면 키 자체를 만들지 않아 다시 쓴 trash.json 이 예전과 같다).
      const index = normalizeAgentImageIndex(parsed.agentImageScenes);
      if (index.length > 0) this.data.agentImageScenes = index;
    } catch (e) {
      this.data = { scenes: {}, projects: {} };
      if (!(e instanceof SyntaxError)) {
        // IO 오류(저장소 권한 등): loaded 를 세우지 않는다 → ensureLoaded 가
        // 모든 휴지통 경유 작업(씬 삭제 포함)을 명확한 오류로 차단.
        // 빈 데이터로 saveTrash 하면 기존 휴지통 기록이 통째로 사라지고,
        // 기록 없이 씬을 삭제하면 복원이 불가능해지기 때문이다.
        console.error('trash.json 로드 실패(IO) — 휴지통 동작 차단:', e);
        return;
      }
    }
    this.loaded = true;
  }

  async saveTrash(): Promise<void> {
    await persistService.write(TRASH_FILE, JSON.stringify(this.data));
    this.dispatchEvent(new CustomEvent('trash-updated'));
    // 전역 저장소 동기화(W6 P2): 다른 창들이 휴지통을 재로드하도록 알림
    backend.notifyGlobalStoreChanged('trash').catch(() => {});
  }

  // 다른 창의 휴지통 변경 반영(W6 P2) — 디스크 재로드 + UI 갱신 이벤트.
  // loadTrash 의 IO 실패 차단 의미론(loaded 미설정)은 그대로 유지된다.
  async reloadExternal(): Promise<void> {
    await this.loadTrash();
    this.dispatchEvent(new CustomEvent('trash-updated'));
  }

  protected ensureLoaded() {
    if (!this.loaded) throw new Error('TrashService not loaded');
  }
}
