// 다른 창에는 변경 사실만 전달한다. 권한과 한도는 항상 앱이 관리하는 설정에서 다시 읽는다.
const changed = 'sdstudio-agent-automation';
export function watchAutomation(refresh: () => void) {
  const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel(changed) : null;
  channel?.addEventListener('message', refresh);
  window.addEventListener(changed, refresh);
  return () => {
    channel?.close();
    window.removeEventListener(changed, refresh);
  };
}

export function notifyAutomation() {
  window.dispatchEvent(new Event(changed));
  if (typeof BroadcastChannel === 'function') {
    const channel = new BroadcastChannel(changed);
    channel.postMessage(null);
    channel.close();
  }
}
