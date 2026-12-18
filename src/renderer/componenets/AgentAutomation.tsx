import { useEffect, useState } from 'react';
import {
  AGENT_GENERATION_LIMIT_DEFAULT, AGENT_GENERATION_LIMIT_MAX, AGENT_GENERATION_SCOPES,
  isAgentGenerationLimit, type AgentGenerationScope, type AgentSettings,
} from '../../shared/agentSettings';
import { backend, taskQueueService } from '../models';
import { appState } from '../models/AppService';
import { BOOST_SCOPE_LABEL } from '../models/boostMode';
import { SettingField, SettingGroup } from './SettingControls';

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

export function useAgentSettings(settingsGate = true) {
  const [settings, setSettings] = useState<AgentSettings | null>(null);
  useEffect(() => {
    if (!settingsGate) return;
    let seq = 0;
    const refresh = () => {
      const request = ++seq;
      Promise.resolve().then(() => backend.agentSettings()).then(s => {
        if (seq === request) setSettings(s ?? null);
      }).catch(() => {});
    };
    const unsubscribe = watchAutomation(refresh);
    refresh();
    return () => { seq++; unsubscribe(); };
  }, [settingsGate]);
  return [settings, setSettings] as const;
}

function useAutomationSwitch() {
  const [busy, setBusy] = useState(false);
  const change = async (start?: { scope: AgentGenerationScope; limit: number }) => {
    if (busy) return;
    setBusy(true);
    try {
      const saved = await backend.agentSetSettings(start
        ? { automationEnabled: true, automationScope: start.scope, automationLimit: start.limit }
        : { automationEnabled: false });
      if (!saved) throw new Error();
      window.dispatchEvent(new Event(changed));
      if (typeof BroadcastChannel === 'function') {
        const channel = new BroadcastChannel(changed);
        channel.postMessage(null);
        channel.close();
      }
    } catch {
      appState.pushMessage('자동화 모드를 바꾸지 못했습니다. 현재 상태를 확인해 주세요.', 'error');
    } finally {
      setBusy(false);
    }
  };
  return { busy, change };
}

const button = 'round-button btn-neutral text-default flex-none text-sm disabled:opacity-50';

export function AgentAutomationSettings({ settings, disabled, warning }: {
  settings: AgentSettings;
  disabled: boolean;
  warning: (scope: AgentGenerationScope, limit: number) => string;
}) {
  const [scope, setScope] = useState(settings.automationScope ?? 'free');
  const [draft, setDraft] = useState(String(settings.automationLimit ?? AGENT_GENERATION_LIMIT_DEFAULT));
  const { busy, change } = useAutomationSwitch();
  const limit = draft.trim() ? Number(draft) : NaN;
  const valid = isAgentGenerationLimit(limit);
  const active = !!settings.automationId;
  const enable = async () => {
    if (!valid) return;
    const ok = await appState.confirmAsync({
      text: warning(scope, limit), confirmText: '위험을 이해하고 자동화 켜기', danger: true, requireClick: true,
    });
    if (ok) await change({ scope, limit });
  };
  return (
    <SettingGroup title="자동화 모드">
      <SettingField className="min-w-0 space-y-2 text-default">
        <p className="text-sm">앱 안 대화와 연결된 모든 에이전트에 권한 무시를 적용하고 생성 시작을 허용합니다.</p>
        <div className="flex flex-wrap items-end gap-2">
          <label className="flex min-w-0 flex-col gap-1 text-sm">
            생성 한도 (장)
            <input type="number" min={0} max={AGENT_GENERATION_LIMIT_MAX} step={1}
              className="gray-input w-28 max-w-full text-default" value={draft}
              disabled={disabled || busy || active} onChange={e => setDraft(e.target.value)} />
          </label>
          <label className="flex min-w-0 flex-col gap-1 text-sm">
            Anlas 소비
            <select className="gray-input max-w-full text-default" value={scope}
              disabled={disabled || busy || active} onChange={e => setScope(e.target.value as AgentGenerationScope)}>
              {AGENT_GENERATION_SCOPES.map(s => <option key={s} value={s}>{BOOST_SCOPE_LABEL[s]}</option>)}
            </select>
          </label>
        </div>
        <p className="text-xs text-body">
          {valid ? '켜 둔 동안 모든 에이전트가 한도를 공유합니다. 0은 무제한입니다.' : '0~100000 사이의 정수를 입력하세요.'}
          {' '}사용자가 넣거나 승인한 예약은 기존 소비 설정을 따릅니다.
        </p>
        {active && <p className="text-xs text-body">끄면 일반 설정으로 돌아갑니다. 이미 시작한 생성은 계속됩니다.</p>}
        <button type="button" className={button} disabled={disabled || busy || (!active && !valid)}
          onClick={() => active ? void change() : void enable()}>
          {active ? '자동화 끄기' : '자동화 켜기'}
        </button>
      </SettingField>
    </SettingGroup>
  );
}

export function AgentAutomationBar() {
  const [settings] = useAgentSettings();
  const [used, setUsed] = useState(0);
  const { busy, change } = useAutomationSwitch();
  const id = settings?.automationId;
  useEffect(() => {
    if (!id || !taskQueueService.isGenerationHost) return;
    const update = () => setUsed(taskQueueService.agentUsage(id));
    update();
    taskQueueService.addEventListener('progress', update);
    return () => taskQueueService.removeEventListener('progress', update);
  }, [id]);
  if (!id || !settings) return null;
  return (
    <div className="flex min-w-0 flex-wrap items-center justify-center gap-x-3 gap-y-1 px-2 py-1 text-xs text-default bg-[var(--c-surface-2)] border-b-2 border-[var(--c-yellow-bg)]">
      <strong>자동화 · 권한 무시</strong>
      <span>{taskQueueService.isGenerationHost && `${used} / `}{settings.automationLimit ? `${settings.automationLimit}장` : '무제한'} · {BOOST_SCOPE_LABEL[settings.automationScope ?? 'free']}</span>
      <button type="button" className={button + ' btn-sm'} disabled={busy} onClick={() => void change()}
        title="일반 권한으로 돌아갑니다. 이미 시작한 생성은 계속됩니다.">자동화 끄기</button>
    </div>
  );
}
