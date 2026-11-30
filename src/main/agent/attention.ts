// AI 에이전트 A3 파트 5 — 확인 창을 띄울 때의 작업 표시줄 깜박임(main).
//
// 렌더러가 확인 창을 띄우며 켜기(on true), 답이 나면 끄기(on false)를 보낸다. 켜기는 **그 창에 초점이 없을 때만** flashFrame(true),
// 창이 초점을 받으면 스스로 끈다. 창을 앞으로 가져오거나 초점을 옮기지 않는다 — focus()·show()·restore()·moveTop() 을 부르지 않는다
// (사용자가 다른 창(Claude 등)에 글을 치는 중일 수 있다). 순수 모듈 — 창은 아래 최소 모양으로만 받는다(테스트 가짜 창).

export interface AttentionWindow {
  isDestroyed(): boolean;
  isFocused(): boolean;
  flashFrame(flag: boolean): void;
  once(event: 'focus', listener: () => void): unknown;
  removeListener(event: 'focus', listener: () => void): unknown;
}

export interface AgentAttention {
  /** 켜기/끄기. 실제로 깜박이기 시작했으면 true. */
  set(win: AttentionWindow | undefined, on: boolean): boolean;
}

export function createAgentAttention(): AgentAttention {
  // 깜박이는 창 → 초점을 받으면 끄는 리스너
  const flashing = new Map<AttentionWindow, () => void>();

  const stop = (win: AttentionWindow) => {
    const onFocus = flashing.get(win);
    if (!onFocus) return;
    flashing.delete(win);
    try {
      win.removeListener('focus', onFocus);
    } catch {
      /* 창이 사라지는 중 */
    }
    try {
      if (!win.isDestroyed()) win.flashFrame(false);
    } catch {
      /* 창이 사라지는 중 */
    }
  };

  return {
    set(win, on) {
      if (!win) return false;
      if (!on) {
        stop(win);
        return false;
      }
      try {
        if (win.isDestroyed() || win.isFocused()) return false;
        if (flashing.has(win)) return true;
        const onFocus = () => stop(win);
        flashing.set(win, onFocus);
        win.once('focus', onFocus);
        win.flashFrame(true);
        return true;
      } catch {
        flashing.delete(win);
        return false;
      }
    },
  };
}
