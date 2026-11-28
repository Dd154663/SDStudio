// 환경설정 「에이전트」 탭(PC 전용, 숨김 스위치 SDSTUDIO_AGENT_PREVIEW=1 로 띄운 앱에서만 — 2026-11-28).
// 종전 「시스템」 탭 끝의 「에이전트 연결(실험)」 구역(ConfigAgentSection)을 옮겨 왔다. ConfigScreen 이 상태 조회로
// available 일 때만 탭을 끼우고, 이 컴포넌트도 「없음」이면 아무것도 그리지 않는다(DOM 없음).
// 탭 본문 = 하위 구획 배열(AGENT_TAB_SECTIONS 꼴의 { key, label, render }). 둘 이상이면 맨 위에 .seg-group 하위 탐색,
// 하나면 탐색 줄 없이 그 구획만. 지금은 「연결」 하나.
// 「연결」 = 묶음 상자 넷: 에이전트 연결 / Claude 데스크톱 / 다른 도구 / 접속 토큰(뒤 셋은 토큰이 있을 때만).
// 색은 --c-* 토큰·기존 클래스만(back-sky 는 「Claude 데스크톱에 연결」 하나, 나머지 back-gray), 등장 움직임·단축키 없음.
import { ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { backend, isMobile } from '../models';
import { appState } from '../models/AppService';
import {
  claudeCodeAddCommand,
  type AgentConnectionInfo,
  type AgentStatus,
  type AgentStdioConfigsResult,
} from '../../shared/agentPreview';
import { SettingField, SettingGroup, SettingSwitchRow } from './SettingControls';

export const AGENT_SECTION_TEXT = {
  tabLabel: '에이전트',
  connectionSection: '연결',
  title: '에이전트 연결',
  description:
    '바깥 AI 도구(Claude Code 등)가 이 PC 의 SDStudio 에 접속해 지금 창에 열린 프로젝트를 읽을 수 있게 합니다. 이 실험판은 읽기만 합니다.',
  switchLabel: '에이전트 연결 켜기',
  firstEnableConfirm:
    '연결한 도구가 이 창에 열린 프로젝트의 내용(씬 이름·프롬프트 등)을 읽어 그 도구의 AI 제공자에게 보냅니다.\n' +
    '이용 약관 위반의 결과는 그 도구의 계정에 돌아갑니다.\n' +
    '이 실험판은 읽기만 하고 아무것도 고치지 않습니다. 켤까요?',
  firstEnableConfirmButton: '켜기',
  regenerateConfirm:
    '접속 토큰을 다시 만들까요?\n' +
    'Claude Code 연결 명령으로 연결한 도구는 끊기고, 새 명령으로 다시 연결해야 합니다.\n' +
    '확장이나 복사한 설정으로 연결한 도구는 그대로 이어집니다.',
  regenerateConfirmButton: '다시 만들기',
  stateOff: '꺼짐',
  stateOn: '켜짐 — 연결을 기다리는 중',
  stateError: '열지 못함',
  address: '주소',
  desktopGroup: 'Claude 데스크톱',
  connectDesktop: 'Claude 데스크톱에 연결',
  connectDesktopNote:
    '확장 파일을 만들어 엽니다. Claude 데스크톱의 설치 창에서 설치를 누르세요. 토큰을 붙여 넣을 필요가 없습니다.',
  connectDesktopScope: '설치하면 Claude 데스크톱의 일반 대화와 Code 탭 양쪽에서 쓸 수 있습니다.',
  desktopOpened: (filePath: string) =>
    `Claude 데스크톱 확장 파일을 만들어 열었습니다: ${filePath} — Claude 데스크톱의 설치 창에서 설치를 누르세요.`,
  desktopNotOpened: (filePath: string) =>
    `Claude 데스크톱 확장 파일을 만들었습니다: ${filePath} — 파일을 Claude 데스크톱의 설정 > 확장 프로그램 창에 끌어다 놓으세요.`,
  desktopFailed: 'Claude 데스크톱 확장 파일을 만들지 못했습니다.',
  otherToolsGroup: '다른 도구',
  codexTitle: 'Codex',
  codexHint: '~/.codex/config.toml 에 붙여 넣고 Codex 를 다시 시작하세요.',
  mcpServersTitle: '그 밖의 도구(mcpServers 형식)',
  mcpServersHint: 'Cursor·Gemini CLI·Antigravity 등의 MCP 설정에 붙여 넣으세요.',
  snippetNote:
    '이 설정에는 토큰이 들어 있지 않습니다. SDStudio 를 다른 폴더로 옮기거나 다시 설치했다면 다시 복사하세요.',
  snippetLoading: '설정을 만드는 중…',
  snippetFailed: '다른 도구용 설정을 만들지 못했습니다.',
  copy: '복사',
  copiedCodex: 'Codex 설정을 복사했습니다.',
  copiedMcpServers: 'mcpServers 설정을 복사했습니다.',
  copyCommand: 'Claude Code 연결 명령 복사',
  commandNote: '터미널에 붙여 넣어 실행하세요. 토큰이 들어 있으니 다른 사람에게 보여 주지 마세요.',
  tokenGroup: '접속 토큰',
  token: '접속 토큰',
  copyToken: '토큰 복사',
  regenerate: '토큰 다시 만들기',
  regenerateNote:
    '확장이나 위의 복사 설정으로 연결한 도구는 토큰을 다시 만들어도 다시 연결할 필요가 없습니다(Claude Code 명령으로 연결한 것만 끊깁니다).',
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

// ─── 하위 구획 ───

export interface AgentTabSection {
  key: string;
  label: string;
  render: () => ReactNode;
}

/** 하위 탐색 줄을 그리는가 — 구획이 둘 이상일 때만. */
export function showAgentSubNav(sections: readonly AgentTabSection[]): boolean {
  return sections.length >= 2;
}

/** 하위 구획 틀: 둘 이상이면 맨 위 .seg-group 택일 줄 + 고른 구획, 하나면 그 구획만. */
export function AgentTabSections({ sections }: { sections: readonly AgentTabSection[] }) {
  const [activeKey, setActiveKey] = useState(sections[0]?.key);
  const active = sections.find((s) => s.key === activeKey) ?? sections[0];
  if (!active) return null;
  return (
    <>
      {showAgentSubNav(sections) && (
        <div className="seg-group flex text-sm mb-3 w-fit" role="group" aria-label="에이전트 설정 구획" data-agent-subnav="">
          {sections.map((s) => (
            <button
              key={s.key}
              type="button"
              className={'seg-item' + (s.key === active.key ? ' seg-on' : '')}
              aria-pressed={s.key === active.key}
              onClick={() => setActiveKey(s.key)}
            >
              {s.label}
            </button>
          ))}
        </div>
      )}
      <div className="space-y-4" data-agent-section={active.key}>
        {active.render()}
      </div>
    </>
  );
}

// ─── 「연결」 구획 ───

const GRAY_BTN = 'btn text-xs back-gray px-2 py-0.5 rounded';

function SnippetBlock({
  name,
  title,
  hint,
  text,
  copiedMessage,
}: {
  name: string;
  title: string;
  hint: string;
  text: string;
  copiedMessage: string;
}) {
  return (
    <div className="space-y-1 min-w-0" data-agent-snippet-block={name}>
      <div className="flex items-center gap-2">
        <span className="text-sm gray-label">{title}</span>
        <button
          type="button"
          className={GRAY_BTN}
          data-agent-copy-snippet={name}
          onClick={() => void copyText(text, copiedMessage)}
        >
          {AGENT_SECTION_TEXT.copy}
        </button>
      </div>
      <pre
        className="m-0 text-xs font-mono text-sub rounded bg-[var(--c-zone)] p-2 whitespace-pre-wrap break-all select-text max-w-full"
        data-agent-snippet={name}
      >
        {text}
      </pre>
      <p className="text-xs text-faint">{hint}</p>
    </div>
  );
}

const ConfigAgentTab = ({ active = true }: { active?: boolean }) => {
  const [status, setStatus] = useState<AgentStatus | null>(null);
  const [info, setInfo] = useState<AgentConnectionInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const [snippets, setSnippets] = useState<AgentStdioConfigsResult | null>(null);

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
    // 조회 실패(동기 예외 포함)는 「없음」과 같다 — 아무것도 그리지 않는다.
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

  // 다른 도구용 문안 — 토큰이 있고 탭이 보일 때 만든다(성공하면 그대로 두고, 실패면 다음에 탭을 열 때 다시).
  const hasInfo = !!info;
  const snippetsInFlight = useRef(false);
  useEffect(() => {
    if (!active || !hasInfo || snippetsInFlight.current || snippets?.ok) return;
    snippetsInFlight.current = true;
    const fail: AgentStdioConfigsResult = { ok: false, error: AGENT_SECTION_TEXT.snippetFailed };
    Promise.resolve()
      .then(() => backend.agentStdioConfigs())
      .then((r) => setSnippets(r ?? fail))
      .catch(() => setSnippets(fail))
      .finally(() => {
        snippetsInFlight.current = false;
      });
    // snippets 는 일부러 넣지 않는다 — 실패 결과가 오자마자 다시 부르지 않게(탭을 다시 열 때만 재시도).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, hasInfo]);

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

  const renderConnection = () => (
    <>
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
          <SettingField>
            <div className="text-sm gray-label">
              {AGENT_SECTION_TEXT.address}
              <code
                className="ml-2 text-xs font-mono rounded bg-[var(--c-zone)] px-1.5 py-0.5 break-all"
                data-agent-url
              >
                {info.url}
              </code>
            </div>
          </SettingField>
        )}
      </SettingGroup>
      {info && (
        <>
          <SettingGroup title={AGENT_SECTION_TEXT.desktopGroup}>
            <SettingField className="space-y-1">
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
              <p className="text-xs text-faint">{AGENT_SECTION_TEXT.connectDesktopScope}</p>
            </SettingField>
          </SettingGroup>
          <SettingGroup title={AGENT_SECTION_TEXT.otherToolsGroup}>
            <SettingField className="space-y-3">
              <div data-agent-snippets="">
                {snippets?.ok ? (
                  <div className="space-y-3">
                    <SnippetBlock
                      name="codex"
                      title={AGENT_SECTION_TEXT.codexTitle}
                      hint={AGENT_SECTION_TEXT.codexHint}
                      text={snippets.codexToml}
                      copiedMessage={AGENT_SECTION_TEXT.copiedCodex}
                    />
                    <SnippetBlock
                      name="mcpServers"
                      title={AGENT_SECTION_TEXT.mcpServersTitle}
                      hint={AGENT_SECTION_TEXT.mcpServersHint}
                      text={snippets.mcpServersJson}
                      copiedMessage={AGENT_SECTION_TEXT.copiedMcpServers}
                    />
                    <p className="text-xs text-muted">{AGENT_SECTION_TEXT.snippetNote}</p>
                  </div>
                ) : snippets && !snippets.ok ? (
                  <p className="text-xs text-muted" data-agent-snippet-error="">
                    {snippets.error || AGENT_SECTION_TEXT.snippetFailed}
                  </p>
                ) : (
                  <p className="text-xs text-faint">{AGENT_SECTION_TEXT.snippetLoading}</p>
                )}
              </div>
              <div className="space-y-1">
                <button
                  type="button"
                  className={GRAY_BTN}
                  data-agent-copy-command
                  onClick={() =>
                    void copyText(claudeCodeAddCommand(info.url, info.token), AGENT_SECTION_TEXT.copiedCommand)
                  }
                >
                  {AGENT_SECTION_TEXT.copyCommand}
                </button>
                <p className="text-xs text-faint">{AGENT_SECTION_TEXT.commandNote}</p>
              </div>
            </SettingField>
          </SettingGroup>
          <SettingGroup title={AGENT_SECTION_TEXT.tokenGroup}>
            <SettingField className="space-y-1">
              <div className="text-sm gray-label flex items-center gap-2 flex-wrap">
                <span>{AGENT_SECTION_TEXT.token}</span>
                <code className="text-xs font-mono rounded bg-[var(--c-zone)] px-1.5 py-0.5" data-agent-token-masked>
                  {maskAgentToken(info.token)}
                </code>
                <button
                  type="button"
                  className={GRAY_BTN}
                  onClick={() => void copyText(info.token, AGENT_SECTION_TEXT.copiedToken)}
                >
                  {AGENT_SECTION_TEXT.copyToken}
                </button>
                <button
                  type="button"
                  className={GRAY_BTN + ' disabled:opacity-50'}
                  disabled={busy}
                  onClick={() => void onRegenerate()}
                >
                  {AGENT_SECTION_TEXT.regenerate}
                </button>
              </div>
              <p className="text-xs text-faint">{AGENT_SECTION_TEXT.regenerateNote}</p>
            </SettingField>
          </SettingGroup>
        </>
      )}
    </>
  );

  const sections: AgentTabSection[] = [
    { key: 'connection', label: AGENT_SECTION_TEXT.connectionSection, render: renderConnection },
  ];

  return (
    <div data-agent-tab="">
      <AgentTabSections sections={sections} />
    </div>
  );
};

export default ConfigAgentTab;
