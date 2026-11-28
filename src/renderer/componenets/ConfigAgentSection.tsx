// 환경설정 「시스템」 탭 끝 — 「에이전트 연결(실험)」 구역(AI 에이전트 A0, 읽기 전용 MCP 실험, 2026-11-27).
// 숨김 스위치(SDSTUDIO_AGENT_PREVIEW=1)로 띄운 PC 앱에서만 보인다 — main 이 「없음」을 답하면(스위치 없음·Android)
// 아무것도 그리지 않는다(DOM 없음). 처음 켤 때 전송 안내 확인 창 한 번, 토큰은 가려 보이고 복사만.
// 색은 --c-* 토큰·기존 클래스만(back-*·btn·setting-*), 등장 움직임·단축키 없음.
import { useCallback, useEffect, useState } from 'react';
import { backend, isMobile } from '../models';
import { appState } from '../models/AppService';
import {
  claudeCodeAddCommand,
  type AgentConnectionInfo,
  type AgentStatus,
} from '../../shared/agentPreview';
import { SettingField, SettingGroup, SettingSwitchRow } from './SettingControls';

export const AGENT_SECTION_TEXT = {
  title: '에이전트 연결(실험)',
  description:
    '바깥 AI 도구(Claude Code 등)가 이 PC 의 SDStudio 에 접속해 지금 창에 열린 프로젝트를 읽을 수 있게 합니다. 이 실험판은 읽기만 합니다.',
  switchLabel: '에이전트 연결 켜기',
  firstEnableConfirm:
    '연결한 도구가 이 창에 열린 프로젝트의 내용(씬 이름·프롬프트 등)을 읽어 그 도구의 AI 제공자에게 보냅니다.\n' +
    '이용 약관 위반의 결과는 그 도구의 계정에 돌아갑니다.\n' +
    '이 실험판은 읽기만 하고 아무것도 고치지 않습니다. 켤까요?',
  firstEnableConfirmButton: '켜기',
  regenerateConfirm:
    '접속 토큰을 다시 만들까요?\n지금 연결된 도구는 끊기고, 새 연결 명령으로 다시 연결해야 합니다.',
  regenerateConfirmButton: '다시 만들기',
  stateOff: '꺼짐',
  stateOn: '켜짐 — 연결을 기다리는 중',
  stateError: '열지 못함',
  address: '주소',
  token: '접속 토큰',
  copyToken: '토큰 복사',
  regenerate: '토큰 다시 만들기',
  connectDesktop: 'Claude 데스크톱에 연결',
  connectDesktopNote:
    '확장 파일을 만들어 엽니다. Claude 데스크톱의 설치 창에서 설치를 누르세요. 토큰을 붙여 넣을 필요가 없습니다.',
  desktopOpened: (filePath: string) =>
    `Claude 데스크톱 확장 파일을 만들어 열었습니다: ${filePath} — Claude 데스크톱의 설치 창에서 설치를 누르세요.`,
  desktopNotOpened: (filePath: string) =>
    `Claude 데스크톱 확장 파일을 만들었습니다: ${filePath} — 파일을 Claude 데스크톱의 설정 > 확장 프로그램 창에 끌어다 놓으세요.`,
  desktopFailed: 'Claude 데스크톱 확장 파일을 만들지 못했습니다.',
  copyCommand: 'Claude Code 연결 명령 복사',
  commandNote: '터미널에 붙여 넣어 실행하세요. 토큰이 들어 있으니 다른 사람에게 보여 주지 마세요.',
  copiedToken: '접속 토큰을 복사했습니다.',
  copiedCommand: 'Claude Code 연결 명령을 복사했습니다.',
  copyFailed: '복사하지 못했습니다.',
  actionFailed: '에이전트 연결 설정을 바꾸지 못했습니다.',
} as const;

/** 토큰 가림 표시 — 끝 4자만 보인다. */
export function maskAgentToken(token: string): string {
  return '•'.repeat(12) + token.slice(-4);
}

async function copyText(text: string, message: string) {
  try {
    await navigator.clipboard.writeText(text);
    appState.pushMessage(message, 'success');
  } catch {
    appState.pushMessage(AGENT_SECTION_TEXT.copyFailed, 'error');
  }
}

const AgentConnectionSection = () => {
  const [status, setStatus] = useState<AgentStatus | null>(null);
  const [info, setInfo] = useState<AgentConnectionInfo | null>(null);
  const [busy, setBusy] = useState(false);

  const applyStatus = useCallback(async (next: AgentStatus) => {
    setStatus(next ?? null);
    if (next?.available && next.hasToken) {
      setInfo(await backend.agentConnectionInfo().catch(() => null));
    } else {
      setInfo(null);
    }
  }, []);

  useEffect(() => {
    if (isMobile) return;
    let alive = true;
    // 조회 실패(동기 예외 포함)는 「없음」과 같다 — 구역을 그리지 않는다.
    Promise.resolve()
      .then(() => backend.agentStatus())
      .then((s) => {
        if (alive) void applyStatus(s);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [applyStatus]);

  const run = async (fn: () => Promise<AgentStatus>) => {
    setBusy(true);
    try {
      await applyStatus(await fn());
    } catch {
      appState.pushMessage(AGENT_SECTION_TEXT.actionFailed, 'error');
    } finally {
      setBusy(false);
    }
  };

  const onToggle = async (checked: boolean) => {
    if (!status) return;
    if (checked && !status.hasToken) {
      const ok = await appState.confirmAsync({
        text: AGENT_SECTION_TEXT.firstEnableConfirm,
        confirmText: AGENT_SECTION_TEXT.firstEnableConfirmButton,
      });
      if (!ok) return;
    }
    await run(() => backend.agentSetEnabled(checked));
  };

  const onConnectDesktop = async () => {
    setBusy(true);
    try {
      const res = await backend.agentCreateDesktopExtension();
      if (res?.ok) {
        appState.pushMessage(
          res.opened
            ? AGENT_SECTION_TEXT.desktopOpened(res.filePath)
            : AGENT_SECTION_TEXT.desktopNotOpened(res.filePath),
          'success',
        );
      } else {
        appState.pushMessage(res?.error || AGENT_SECTION_TEXT.desktopFailed, 'error');
      }
    } catch {
      appState.pushMessage(AGENT_SECTION_TEXT.desktopFailed, 'error');
    } finally {
      setBusy(false);
    }
  };

  const onRegenerate = async () => {
    const ok = await appState.confirmAsync({
      text: AGENT_SECTION_TEXT.regenerateConfirm,
      confirmText: AGENT_SECTION_TEXT.regenerateConfirmButton,
      danger: true,
    });
    if (!ok) return;
    await run(() => backend.agentRegenerateToken());
  };

  if (isMobile || !status || !status.available) return null;

  const stateText =
    status.state === 'on'
      ? AGENT_SECTION_TEXT.stateOn
      : status.state === 'error'
        ? `${AGENT_SECTION_TEXT.stateError}${status.error ? ' — ' + status.error : ''}`
        : AGENT_SECTION_TEXT.stateOff;

  return (
    <SettingGroup title={AGENT_SECTION_TEXT.title}>
      <SettingField>
        <p className="text-xs text-muted">{AGENT_SECTION_TEXT.description}</p>
      </SettingField>
      <SettingSwitchRow
        id="agent-connection-enabled"
        checked={status.enabled}
        disabled={busy}
        onChange={(checked) => void onToggle(checked)}
        label={AGENT_SECTION_TEXT.switchLabel}
        description={<span data-agent-state={status.state}>{stateText}</span>}
      />
      {info && (
        <SettingField className="space-y-2">
          <div className="text-sm gray-label">
            {AGENT_SECTION_TEXT.address}
            <code
              className="ml-2 text-xs font-mono rounded bg-[var(--c-zone)] px-1.5 py-0.5 break-all"
              data-agent-url
            >
              {info.url}
            </code>
          </div>
          <div className="text-sm gray-label flex items-center gap-2 flex-wrap">
            <span>{AGENT_SECTION_TEXT.token}</span>
            <code
              className="text-xs font-mono rounded bg-[var(--c-zone)] px-1.5 py-0.5"
              data-agent-token-masked
            >
              {maskAgentToken(info.token)}
            </code>
            <button
              type="button"
              className="btn text-xs back-gray px-2 py-0.5 rounded"
              onClick={() => void copyText(info.token, AGENT_SECTION_TEXT.copiedToken)}
            >
              {AGENT_SECTION_TEXT.copyToken}
            </button>
            <button
              type="button"
              className="btn text-xs back-gray px-2 py-0.5 rounded disabled:opacity-50"
              disabled={busy}
              onClick={() => void onRegenerate()}
            >
              {AGENT_SECTION_TEXT.regenerate}
            </button>
          </div>
          <div className="space-y-1">
            <button
              type="button"
              className="px-3 py-1.5 text-sm back-sky rounded clickable disabled:opacity-50"
              data-agent-connect-desktop
              disabled={busy}
              onClick={() => void onConnectDesktop()}
            >
              {AGENT_SECTION_TEXT.connectDesktop}
            </button>
            <p className="text-xs text-faint">{AGENT_SECTION_TEXT.connectDesktopNote}</p>
          </div>
          <div className="space-y-1">
            <button
              type="button"
              className="btn text-xs back-gray px-2 py-0.5 rounded"
              data-agent-copy-command
              onClick={() =>
                void copyText(
                  claudeCodeAddCommand(info.url, info.token),
                  AGENT_SECTION_TEXT.copiedCommand,
                )
              }
            >
              {AGENT_SECTION_TEXT.copyCommand}
            </button>
            <p className="text-xs text-faint">{AGENT_SECTION_TEXT.commandNote}</p>
          </div>
        </SettingField>
      )}
    </SettingGroup>
  );
};

export default AgentConnectionSection;
