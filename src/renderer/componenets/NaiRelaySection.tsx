import React, { useEffect, useState } from 'react';
import { loginService, opusUsageService } from '../models';
import { appState } from '../models/AppService';
import { NAI_RELAY_TEXT, naiRelayService } from '../models/naiRelay';
import { normalizeCustomNaiApiBase } from '../../shared/naiEndpoints';
import { SettingField, SettingGroup } from './SettingControls';
import { useBoostAccountLock } from './boostAccountLock';

/** 사용자 지정 API 주소를 쓰는 중인가(화면용). 값이 바뀌면 다시 그린다. */
export function useNaiRelay() {
  const [, redraw] = useState(0);
  useEffect(() => {
    const onChange = () => redraw((n) => n + 1);
    naiRelayService.addEventListener('change', onChange);
    if (!naiRelayService.loaded) void naiRelayService.refresh();
    return () => naiRelayService.removeEventListener('change', onChange);
  }, []);
  return naiRelayService;
}

/**
 * 환경설정 → 로그인 탭 맨 아래의 「고급(안전하지 않음)」 묶음(2026-12-14 사용자 결정).
 * 접어 두고, 펼치면 주소 칸과 [적용]·[공식 주소로 되돌리기]. 바꾸는 즉시 저장한다(「저장」 버튼과 무관).
 * 적용 전에 토큰이 그 주소로 간다는 확인을 한 번 받는다.
 */
export default function NaiRelaySection() {
  const relay = useNaiRelay();
  const switchLocked = useBoostAccountLock();
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void naiRelayService.refresh();
  }, []);
  useEffect(() => {
    setDraft(relay.base ?? '');
  }, [relay.base]);

  // 주소가 바뀌면 지난 계정 정보(잔량, 할당량)를 버리고 로그인 상태를 다시 판정한다.
  const afterChange = async () => {
    opusUsageService.invalidateAccount();
    await loginService.refresh(true).catch(() => {});
  };

  const run = async (raw: string | undefined, done: string) => {
    if (busy) return;
    setBusy(true);
    try {
      const ok = await naiRelayService.apply(raw);
      if (!ok) {
        appState.pushMessage(NAI_RELAY_TEXT.invalid, 'error');
        return;
      }
      await afterChange();
      appState.pushMessage(done);
    } catch (e: any) {
      appState.pushMessage(NAI_RELAY_TEXT.saveFailed(e?.message || '알 수 없는 오류'), 'error');
    } finally {
      setBusy(false);
    }
  };

  const apply = async () => {
    const base = normalizeCustomNaiApiBase(draft);
    if (!base) {
      appState.pushMessage(NAI_RELAY_TEXT.invalid, 'error');
      return;
    }
    if (base === relay.base) return;
    const ok = await appState.confirmAsync(
      NAI_RELAY_TEXT.confirm(base),
      NAI_RELAY_TEXT.confirmButton,
      { requireClick: true },
    );
    if (!ok) return;
    await run(base, NAI_RELAY_TEXT.applied);
  };

  const locked = busy || !relay.loaded || !!switchLocked;
  return (
    <SettingGroup title={NAI_RELAY_TEXT.groupTitle}>
      <SettingField>
        <details data-nai-relay="" open={relay.active || undefined}>
          <summary className="cursor-pointer text-sm text-default select-none">
            {NAI_RELAY_TEXT.fold}
            {relay.active && (
              <span className="ml-2 text-xs text-amber-600 dark:text-amber-400">사용 중</span>
            )}
          </summary>
          <div className="mt-3 space-y-3">
            <p className="text-xs text-amber-600 dark:text-amber-400">{NAI_RELAY_TEXT.intro}</p>
            <p className="text-xs text-muted">{NAI_RELAY_TEXT.effects}</p>
            <input
              className="gray-input block w-full"
              type="url"
              inputMode="url"
              autoComplete="off"
              spellCheck={false}
              placeholder={NAI_RELAY_TEXT.placeholder}
              aria-label={NAI_RELAY_TEXT.inputLabel}
              value={draft}
              disabled={locked}
              onChange={(e) => setDraft(e.target.value)}
            />
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-xs text-muted min-w-0 break-all mr-auto" data-nai-relay-now="">
                {relay.base ? NAI_RELAY_TEXT.nowCustom(relay.base) : NAI_RELAY_TEXT.nowOfficial}
              </p>
              <button
                className="btn back-gray py-1 px-3 rounded text-sm disabled:opacity-50"
                disabled={locked || !relay.active}
                onClick={() => void run(undefined, NAI_RELAY_TEXT.cleared)}
              >
                {NAI_RELAY_TEXT.clear}
              </button>
              <button
                className="btn back-sky py-1 px-3 rounded text-sm disabled:opacity-50"
                disabled={locked || !draft.trim()}
                onClick={() => void apply()}
              >
                {NAI_RELAY_TEXT.apply}
              </button>
            </div>
            <p className="text-xs text-muted">{NAI_RELAY_TEXT.order}</p>
            {switchLocked && <p className="text-xs text-muted">{switchLocked}</p>}
          </div>
        </details>
      </SettingField>
    </SettingGroup>
  );
}
