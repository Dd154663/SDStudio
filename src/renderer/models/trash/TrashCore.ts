// 휴지통 서비스의 바닥 층 — 상태(data·loaded·imageMetaQueue)와 trash.json 읽기·쓰기.
import { backend } from '..';
import { persistService } from '../PersistenceService';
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
      // 옛 에이전트 표시 색인(agentImageScenes, 2026-12-02 ~ 12-12)은 싣지 않는다 — 다음 저장 때 키가 떨어진다.
      // 그 색인을 쓰던 구버전은 자동 정리 순회로 다시 채우므로 주고받아도 해가 없다.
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
    // 읽기 전에 그려진 휴지통 개수 배지가 다시 세도록 알린다(2026-12-12 — 듣는 쪽은 화면 표시뿐)
    this.dispatchEvent(new CustomEvent('trash-updated'));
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
