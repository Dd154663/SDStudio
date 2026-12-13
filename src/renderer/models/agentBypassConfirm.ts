// 권한 모드를 「권한 무시」로 바꾸기 전의 확인 창(2026-12-13 사용자 결정 — 고를 때 한 번 묻는다).
// 고르는 자리 둘(환경설정 「에이전트」 탭, 대화 입력 상자의 권한 메뉴)이 함께 쓴다. 문구의 단일 출처.
import { appState } from './AppService';

export const AGENT_BYPASS_CONFIRM = {
  text:
    '권한 모드를 「권한 무시」로 바꿀까요?\n\n' +
    '에이전트가 사용자가 입력 중인 칸이나 열어 둔 편집 창을 기다리지 않고 편집합니다. 편집과 휴지통 삭제를 묻지 않고 실행하는 것은 「전체 허용」과 같습니다.\n\n' +
    '앱을 다시 켜면 「전체 허용」으로 돌아갑니다.',
  confirmText: '권한 무시로 바꾸기',
} as const;

/** [권한 무시로 바꾸기] = true, 취소·Esc = false */
export function confirmAgentBypass(): Promise<boolean> {
  return appState.confirmAsync({ text: AGENT_BYPASS_CONFIRM.text, confirmText: AGENT_BYPASS_CONFIRM.confirmText, danger: true });
}
