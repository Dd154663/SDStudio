// 환경설정 「에이전트」 탭 「작성 규칙」 구획의 「지시문」 묶음(PC 전용) — 앱 안 대화(API)의 시스템 프롬프트 편집.
// 2026-12-13 사용자 결정:
// · 기본 = 「추가 지시」 — 기본 안내문은 그대로 두고 그 뒤에 붙는 글(모든 프로필·대화 공통).
// · 고급(기본 접힘) = 안내문 전체 편집 — 함부로 고치면 문제가 생길 수 있음을 밝히고, 「기본값으로 초기화」를 함께 둔다.
// 권한 모드는 코드가 판정한다 — 안내문을 어떻게 고쳐도 권한이 풀리지 않는다(문구로도 알린다).
// 저장은 main 의 agent-chat.json(instructions 칸). 저장한 지시문은 다음에 보내는 글부터 적용된다(chatApp 이 턴마다 읽는다).
import { useEffect, useState } from 'react';
import { backend, isMobile } from '../models';
import { appState } from '../models/AppService';
import {
  AGENT_CHAT_CUSTOM_PROMPT_MAX,
  AGENT_CHAT_EXTRA_INSTRUCTIONS_MAX,
  type AgentChatInstructionsInput,
  type AgentChatState,
} from '../../shared/agentChat';
import { defaultInAppSystemPrompt, defaultInAppSystemPromptMark } from '../models/agentChat/systemPrompt';
import { SettingField, SettingGroup } from './SettingControls';

export const AGENT_CHAT_INSTRUCTIONS_TEXT = {
  group: '지시문',
  scopeNote: 'API 대화에만 적용됩니다. MCP로 연결한 도구에는 전해지지 않습니다.',
  extraLabel: '추가 지시',
  extraNote:
    '모델에게 늘 전할 말을 적습니다(예: 응답 말투, 자주 쓰는 태그 규칙). 기본 안내문 뒤에 붙으며, 모든 프로필과 대화에 적용됩니다.',
  count: (n: number, max: number) => `${n.toLocaleString()} / ${max.toLocaleString()}자`,
  save: '저장',
  saved: '저장했습니다. 다음에 보내는 글부터 적용됩니다.',
  saveFailed: '저장하지 못했습니다.',
  midChatNote:
    '진행 중인 대화에서 지시문을 바꾸면, 다음 호출에서 기록 전체를 캐시에 다시 쓰고 Claude는 이전 추론 기록 없이 이어 갑니다.',
  advanced: '고급: 안내문 전체 편집',
  advancedWarn:
    '안내문에는 도구 이름, 권한 규칙, 편집 절차가 들어 있습니다. 함부로 고치면 모델이 도구를 찾지 못하거나 편집이 자주 거절되는 등 문제가 생길 수 있습니다. 문제가 생기면 「기본값으로 초기화」를 눌러 주세요.',
  advancedNote: '권한 모드는 앱이 직접 판정하므로, 안내문을 고쳐도 권한이 풀리지는 않습니다. 「추가 지시」는 편집한 안내문 뒤에도 붙습니다.',
  usingDefault: '지금 기본 안내문을 쓰고 있습니다.',
  usingCustom: '지금 편집한 안내문을 쓰고 있습니다.',
  baseChanged:
    '앱 업데이트로 기본 안내문이 바뀌었습니다. 편집한 안내문에는 새 내용이 들어 있지 않습니다. 새 도구나 규칙을 쓰려면 「기본값으로 초기화」한 뒤 다시 편집해 주세요.',
  saveCustom: '안내문 저장',
  reset: '기본값으로 초기화',
  resetConfirm: '편집한 안내문을 버리고 기본 안내문으로 되돌릴까요? 「추가 지시」는 그대로 남습니다.',
  resetDone: '기본 안내문으로 되돌렸습니다.',
} as const;

const T = AGENT_CHAT_INSTRUCTIONS_TEXT;
// 모바일은 손가락으로 누르기 좋게 크게
// 기본 안내문은 플랫폼마다 다르다(대화가 실제로 쓰는 것과 같은 판정: toolRunner currentAgentPlatform)
const PLATFORM = isMobile ? 'android' : 'desktop';

const GRAY_BTN = isMobile
  ? 'btn text-sm back-gray px-3 py-1.5 rounded disabled:opacity-50'
  : 'btn text-xs back-gray px-2 py-0.5 rounded disabled:opacity-50';
const AREA = 'mt-0.5 w-full gray-input text-sm';

interface Props {
  state: AgentChatState;
  onState: (state: AgentChatState) => void;
}

const ConfigAgentChatInstructions = ({ state, onState }: Props) => {
  const saved = state.instructions;
  const defaultText = defaultInAppSystemPrompt(PLATFORM);
  const [extra, setExtra] = useState(saved.extra);
  const [custom, setCustom] = useState(saved.custom ?? defaultText);
  const [busy, setBusy] = useState(false);

  // 저장된 값이 바뀌면(저장·초기화 뒤) 입력 칸을 맞춘다
  useEffect(() => {
    setExtra(saved.extra);
  }, [saved.extra]);
  useEffect(() => {
    setCustom(saved.custom ?? defaultText);
  }, [saved.custom, defaultText]);

  const usingCustom = saved.custom !== null;
  const baseChanged = usingCustom && saved.customBase !== defaultInAppSystemPromptMark(PLATFORM);
  const extraDirty = extra !== saved.extra;
  const customDirty = custom !== (saved.custom ?? defaultText);
  // 기본 안내문과 같은 글은 「편집한 안내문」으로 저장하지 않는다(앱 업데이트 때 새 기본을 따라가게)
  const customIsDefault = !custom.trim() || custom === defaultText;

  const send = async (input: AgentChatInstructionsInput, done: string) => {
    if (busy) return;
    setBusy(true);
    try {
      let next: AgentChatState | null = null;
      try {
        next = await backend.agentChatSaveInstructions(input);
      } catch {
        next = null;
      }
      if (!next) {
        appState.pushMessage(T.saveFailed, 'error');
        return;
      }
      onState(next);
      appState.pushMessage(done, 'success');
    } finally {
      setBusy(false);
    }
  };

  const onSaveCustom = () =>
    send(customIsDefault ? { custom: null } : { custom, customBase: defaultInAppSystemPromptMark(PLATFORM) }, T.saved);

  const onReset = async () => {
    if (usingCustom) {
      const ok = await appState.confirmAsync(T.resetConfirm);
      if (!ok) return;
      await send({ custom: null }, T.resetDone);
      return;
    }
    // 저장된 것은 기본 안내문 — 입력 칸만 되돌린다
    setCustom(defaultText);
  };

  return (
    <SettingGroup title={T.group}>
      <SettingField className="space-y-2">
        <p className="text-xs text-muted" data-agent-chat-instructions-scope="">
          {T.scopeNote}
        </p>
        <label className="block text-xs text-muted">
          {T.extraLabel}
          <textarea
            className={AREA}
            rows={4}
            value={extra}
            maxLength={AGENT_CHAT_EXTRA_INSTRUCTIONS_MAX}
            onChange={(e) => setExtra(e.target.value)}
            data-agent-chat-extra-instructions
          />
        </label>
        <p className="text-xs text-faint">{T.extraNote}</p>
        <div className="flex items-center gap-2">
          <button
            type="button"
            className={GRAY_BTN}
            disabled={busy || !extraDirty}
            onClick={() => void send({ extra }, T.saved)}
            data-agent-chat-extra-save
          >
            {T.save}
          </button>
          <span className="text-xs text-faint">{T.count(extra.length, AGENT_CHAT_EXTRA_INSTRUCTIONS_MAX)}</span>
        </div>
        <p className="text-xs text-faint">{T.midChatNote}</p>
        <details className="rounded border line-color px-2 py-1" data-agent-chat-custom-prompt="">
          <summary className="cursor-pointer text-xs text-muted select-none">{T.advanced}</summary>
          <div className="mt-2 space-y-2">
            <p className="text-xs text-amber-600 dark:text-amber-400" data-agent-chat-custom-warn="">
              {T.advancedWarn}
            </p>
            <p className="text-xs text-faint">{T.advancedNote}</p>
            <p className="text-xs text-muted" data-agent-chat-custom-state={usingCustom ? 'custom' : 'default'}>
              {usingCustom ? T.usingCustom : T.usingDefault}
            </p>
            {baseChanged && (
              <p className="text-xs text-amber-600 dark:text-amber-400" data-agent-chat-custom-base-changed="">
                {T.baseChanged}
              </p>
            )}
            <textarea
              className={AREA + ' font-mono'}
              rows={14}
              value={custom}
              maxLength={AGENT_CHAT_CUSTOM_PROMPT_MAX}
              spellCheck={false}
              onChange={(e) => setCustom(e.target.value)}
              data-agent-chat-custom-text
            />
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                className={GRAY_BTN}
                disabled={busy || !customDirty}
                onClick={() => void onSaveCustom()}
                data-agent-chat-custom-save
              >
                {T.saveCustom}
              </button>
              <button
                type="button"
                className={GRAY_BTN}
                disabled={busy || (!usingCustom && !customDirty)}
                onClick={() => void onReset()}
                data-agent-chat-custom-reset
              >
                {T.reset}
              </button>
              <span className="text-xs text-faint">{T.count(custom.length, AGENT_CHAT_CUSTOM_PROMPT_MAX)}</span>
            </div>
          </div>
        </details>
      </SettingField>
    </SettingGroup>
  );
};

/** 스스로 상태를 읽어 그리는 껍데기(「작성 규칙」 구획이 쓴다). 앱 안 대화가 없으면 그리지 않는다 */
export function ConfigAgentChatInstructionsLoader() {
  const [state, setState] = useState<AgentChatState | null>(null);
  useEffect(() => {
    let alive = true;
    Promise.resolve()
      .then(() => backend.agentChatState())
      .then((st) => {
        if (alive) setState(st ?? null);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  if (!state) return null;
  return <ConfigAgentChatInstructions state={state} onState={setState} />;
}

export default ConfigAgentChatInstructions;
