// 「AI에게 맡기기」의 화면(씬 우클릭 메뉴 한 줄에서 시작). 지시 → 쓰는 중 → 결과, 세 단계를 창 하나로 그린다.
//
// 실행은 models/agentDelegate 의 agentDelegate 만 부른다(형식은 그 폴더의 types.ts). 보이는 대화와 따로 돌고 대화 목록에 남지 않는다.
// 창은 확인 창 스택(appState.dialogs)과 진행 창(appState.progressDialog)을 쓰지 않는다. 에이전트의 승인 확인은 둘 중 하나가
// 떠 있으면 「사람이 다른 것을 결정하는 중」으로 보고 묻지 않기 때문이다(models/agentConfirmApp). 대신 ModalOverlay 를 써서
// 아래 씬 목록을 덮고, 뒤로 가기·Esc 는 단계에 맞게 닫기 또는 취소로 받는다.
import { useEffect, useRef, useState } from 'react';
import { observable, runInAction } from 'mobx';
import { observer } from 'mobx-react-lite';
import { HiSparkles } from 'react-icons/hi';
import Tooltip from './Tooltip';
import { appState } from '../models/AppService';
import { isMobile } from '../models';
import { isImeComposing } from '../models/escapeGate';
import { flushSceneFieldEdit } from '../models/sceneFieldUndo';
import { promptTarget, PromptSelection } from '../models/agentDelegate/promptTarget';
import { FieldTarget, STALE } from '../models/agentDelegate/fieldJob';
import { agentDelegate } from '../models/agentDelegate/delegateApp';
import type { DelegateResult, DelegateTarget } from '../models/agentDelegate/types';
import ModalOverlay, { DIALOG_PRIMARY_BTN, DIALOG_SECONDARY_BTN } from './ModalOverlay';

export const AGENT_DELEGATE_TEXT = {
  menu: 'AI에게 맡기기',
  title: (name: string) => `AI에게 맡기기 · ${name}`,
  guide: '이 씬의 프롬프트를 어떻게 쓸지 적어 주세요.',
  placeholder: '예: 캐릭터가 케이크를 먹고 있는 장면',
  submit: '맡기기',
  cancel: '취소',
  running: 'AI가 쓰는 중입니다',
  cancelling: '취소하는 중입니다',
  unavailable: '지금은 맡길 수 없습니다.',
  status: {
    applied: '수정했습니다.',
    preview: '권한 모드가 「계획」이라 고치지 않고 미리 보여 드립니다.',
    'no-change': '바뀐 것이 없습니다.',
    failed: '맡기지 못했습니다.',
  },
  before: '이전',
  after: '이후',
  empty: '(비어 있음)',
  undo: '되돌리기',
  undone: '되돌림',
  retry: '다시 지시',
  close: '닫기',
};

type Phase =
  | { kind: 'input'; target: DelegateTarget; instruction: string }
  | { kind: 'running'; target: DelegateTarget; instruction: string; controller: AbortController; cancelling: boolean }
  | {
      kind: 'result';
      target: DelegateTarget;
      instruction: string;
      result: DelegateResult;
      undo: 'idle' | 'running' | 'done';
      undoMessage: string;
    };

// 앱에 맡기기 창은 하나다(열려 있으면 새로 열지 않는다)
const state = observable.box<Phase | null>(null, { deep: false });
// 단계가 바뀔 때마다 늘린다 — 끝난 비동기 호출이 이미 닫히거나 바뀐 창을 덮지 않게
let seq = 0;

function setPhase(next: Phase | null) {
  seq += 1;
  runInAction(() => state.set(next));
}

export const DelegateButton = observer(({ make, field }: {
  make: () => FieldTarget | undefined;
  field: string;
}) => {
  if (!agentDelegate.supported) return null;
  return (
    <Tooltip content={AGENT_DELEGATE_TEXT.menu}>
      <button type="button" data-prompt-delegate="" aria-label={AGENT_DELEGATE_TEXT.menu}
        className="text-[var(--c-icon-text)] opacity-[0.85] hover:opacity-100"
        onClick={e => {
          e.stopPropagation();
          if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
          flushSceneFieldEdit();
          const target = make();
          if (target?.fields.some(f => f.key === field)) {
            void startAgentDelegate({ ...target, selected: [field], reference: true });
          } else appState.pushMessage(STALE, 'error');
        }}>
        <HiSparkles />
      </button>
    </Tooltip>
  );
});

export const PromptDelegateButton = ({ field, ...selection }: PromptSelection & { field: string }) =>
  <DelegateButton field={field} make={() => promptTarget(selection)} />;

function retry(phase: Extract<Phase, { kind: 'result' }>) {
  const prev = phase.target;
  const target = prev.kind === 'fields' ? prev.refresh() : prev;
  if (!target) return appState.pushMessage(STALE, 'error');
  if (target.kind === 'fields' && prev.kind === 'fields') {
    target.selected = prev.selected?.filter(key => target.fields.some(f => f.key === key));
    target.reference = prev.reference;
  }
  setPhase({ kind: 'input', target, instruction: phase.instruction });
}
export async function startAgentDelegate(target: DelegateTarget): Promise<void> {
  if (state.get()) return;
  const avail = await agentDelegate.availability();
  if (!avail.ok) {
    appState.pushMessage(avail.reason || AGENT_DELEGATE_TEXT.unavailable, 'error');
    return;
  }
  if (state.get()) return;
  setPhase({ kind: 'input', target, instruction: '' });
}

// 맡기기 단추를 거듭 눌러 두 번 돌지 않게(가능 여부를 다시 보는 동안)
let submitting = false;

async function submit(target: DelegateTarget, instruction: string) {
  const text = instruction.trim();
  if (!text || submitting) return;
  // 지시 창을 연 사이 대화가 답하기 시작했을 수 있다 — 다시 본다(안 되면 창은 그대로)
  const token = seq;
  submitting = true;
  let avail;
  try {
    avail = await agentDelegate.availability();
  } finally {
    submitting = false;
  }
  if (token !== seq) return;
  if (!avail.ok) {
    appState.pushMessage(avail.reason || AGENT_DELEGATE_TEXT.unavailable, 'error');
    return;
  }
  const controller = new AbortController();
  setPhase({ kind: 'running', target, instruction, controller, cancelling: false });
  const runToken = seq;
  const result = await agentDelegate.run(target, text, controller.signal);
  // 취소 중이어도 쓰는 중 창은 결과가 올 때까지 남아 있다(runToken 그대로) — 취소가 늦어 이미 고쳤으면 결과를 보여 준다
  if (runToken !== seq) return;
  if (result.status === 'cancelled') {
    setPhase(null);
    return;
  }
  setPhase({ kind: 'result', target, instruction, result, undo: 'idle', undoMessage: '' });
}

function cancelRunning(phase: Extract<Phase, { kind: 'running' }>) {
  if (phase.cancelling) return;
  phase.controller.abort();
  // seq 를 늘리지 않고 표시만 바꾼다(실행의 끝을 그대로 기다린다)
  runInAction(() => state.set({ ...phase, cancelling: true }));
}

async function undoResult(phase: Extract<Phase, { kind: 'result' }>) {
  if (phase.undo !== 'idle') return;
  runInAction(() => state.set({ ...phase, undo: 'running', undoMessage: '' }));
  const token = seq;
  const r = await agentDelegate.undo(phase.result);
  // 되돌리는 사이 창을 닫거나 다시 지시했으면 결과는 알림으로
  if (token !== seq) {
    if (r.message) appState.pushMessage(r.message, r.ok ? 'success' : 'error');
    return;
  }
  const cur = state.get();
  if (!cur || cur.kind !== 'result') return;
  runInAction(() => state.set({ ...cur, undo: r.ok ? 'done' : 'idle', undoMessage: r.message }));
}

// 모바일은 손가락 크기(44px)에 맞춘다
const touch = isMobile ? ' min-h-[44px]' : '';

const InputStep = ({ phase }: { phase: Extract<Phase, { kind: 'input' }> }) => {
  const [value, setValue] = useState(phase.instruction);
  const field = phase.target.kind === 'fields' ? phase.target : undefined;
  const [selected, setSelected] = useState(field?.selected ?? []);
  const [reference, setReference] = useState(field?.reference !== false);
  const send = () => submit(field ? { ...field, selected, reference } : phase.target, value);
  const ref = useRef<HTMLTextAreaElement | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    // 다시 지시로 열면 앞 지시 끝에 커서
    el.setSelectionRange(el.value.length, el.value.length);
  }, []);
  const ready = value.trim().length > 0 && (!field || selected.length > 0);
  return (
    <div className="flex flex-col gap-3">
      <div className="text-sm text-muted break-keep">{field?.guide ?? AGENT_DELEGATE_TEXT.guide}</div>
      {field && field.fields.length > 1 && (
        <fieldset className="min-w-0 text-sm text-default">
          <legend className="font-semibold">수정할 프롬프트</legend>
          <div className="grid grid-cols-2 gap-x-2 mt-1">
            {field.fields.map(f => (
              <label key={f.key} className={'flex items-center gap-2 cursor-pointer py-1' + touch}>
                <input type="checkbox" checked={selected.includes(f.key)}
                  onChange={e => setSelected(e.target.checked ? [...selected, f.key] : selected.filter(k => k !== f.key))} />
                {f.label}
              </label>
            ))}
          </div>
          {field.fields.length > 2 && (
            <div className="flex gap-2 mt-2">
              <button type="button" className="round-button back-gray btn-sm"
                onClick={() => setSelected(field.fields.filter(f => !f.negative).map(f => f.key))}>긍정 전체</button>
              <button type="button" className="round-button back-gray btn-sm"
                onClick={() => setSelected(field.fields.map(f => f.key))}>전체 선택</button>
            </div>
          )}
          {selected.includes('extraPrompt') && (
            <p className="mt-2 text-muted">추가 프롬프트는 이 프로젝트의 다른 사전 세팅에도 적용됩니다.</p>
          )}
          <label className={'flex items-center gap-2 border-t line-color mt-3 pt-2 cursor-pointer' + touch}>
            <input type="checkbox" checked={reference} onChange={e => setReference(e.target.checked)} />
            선택하지 않은 프롬프트도 참고
          </label>
          {!selected.length && <p className="text-muted mt-1">수정할 칸을 하나 이상 선택해 주세요.</p>}
        </fieldset>
      )}
      <textarea
        ref={ref}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          // Enter 는 줄바꿈, Ctrl(⌘)+Enter 로 맡긴다(PC)
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !isImeComposing(e.nativeEvent)) {
            e.preventDefault();
            if (ready) void send();
          }
        }}
        className="gray-input resize-none w-full"
        rows={5}
        placeholder={field ? '어떻게 바꾸면 될까요?' : AGENT_DELEGATE_TEXT.placeholder}
      />
      <div className="flex justify-end gap-2">
        <button
          className={DIALOG_PRIMARY_BTN + touch + ' disabled:opacity-50 disabled:cursor-not-allowed'}
          disabled={!ready}
          onClick={() => void send()}
        >
          {AGENT_DELEGATE_TEXT.submit}
        </button>
        <button className={DIALOG_SECONDARY_BTN + touch} onClick={() => setPhase(null)}>
          {AGENT_DELEGATE_TEXT.cancel}
        </button>
      </div>
    </div>
  );
};

const RunningStep = ({ phase }: { phase: Extract<Phase, { kind: 'running' }> }) => {
  // 쓰는 동안 아래 화면의 단축키(되돌리기 등)가 돌지 않게 키를 막는다. Esc 는 닫기 관문(먼저 등록된 캡처)이 받아 취소로 간다.
  useEffect(() => {
    const block = (e: KeyboardEvent) => {
      if (e.key === 'Escape') return;
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    window.addEventListener('keydown', block, true);
    return () => window.removeEventListener('keydown', block, true);
  }, []);
  return (
    <div className="flex flex-col items-center gap-4 py-2">
      <div className="flex items-center gap-3 text-default">
        <span className="inline-block h-4 w-4 rounded-full border-2 border-[var(--c-line-strong)] border-t-[var(--c-sky-fg)] animate-spin motion-reduce:animate-none" />
        <span aria-live="polite">
          {phase.cancelling ? AGENT_DELEGATE_TEXT.cancelling : AGENT_DELEGATE_TEXT.running}
        </span>
      </div>
      <button
        className={DIALOG_SECONDARY_BTN + touch + ' disabled:opacity-50 disabled:cursor-not-allowed'}
        disabled={phase.cancelling}
        onClick={() => cancelRunning(phase)}
      >
        {AGENT_DELEGATE_TEXT.cancel}
      </button>
    </div>
  );
};

const PromptText = ({ text, secondary }: { text: string; secondary?: boolean }) => (
  <div
    className={
      'font-mono text-xs whitespace-pre-wrap break-words rounded px-2 py-1.5 max-h-40 overflow-y-auto border line-color ' +
      (secondary ? 'text-faint' : 'text-default bg-[var(--c-surface-2)]')
    }
  >
    {text || <span className="text-faint">{AGENT_DELEGATE_TEXT.empty}</span>}
  </div>
);

const ResultStep = ({ phase }: { phase: Extract<Phase, { kind: 'result' }> }) => {
  const { result } = phase;
  const statusText =
    result.status === 'cancelled' ? '' :
      result.status === 'applied' && phase.target.kind === 'fields' && phase.target.draft
        ? '초안을 수정했습니다. 저장을 눌러야 프리셋에 반영됩니다.'
        : AGENT_DELEGATE_TEXT.status[result.status];
  const statusColor =
    result.status === 'failed'
      ? 'text-[var(--c-red-fg)]'
      : result.status === 'applied'
        ? 'text-[var(--c-green-fg)]'
        : 'text-default';
  return (
    <div className="flex flex-col gap-3 min-w-0">
      <div className={'font-semibold break-keep ' + statusColor}>{statusText}</div>
      {result.message && (
        <div className="text-sm text-default whitespace-pre-wrap break-words">{result.message}</div>
      )}
      {result.changes.map((c, i) => (
        <div key={i} className="flex flex-col gap-1 min-w-0">
          <div className="text-sm font-medium text-default break-keep">{c.label}</div>
          <div className="text-xs text-faint">{AGENT_DELEGATE_TEXT.before}</div>
          <PromptText text={c.before} secondary />
          <div className="text-xs text-muted">{AGENT_DELEGATE_TEXT.after}</div>
          <PromptText text={c.after} />
        </div>
      ))}
      {result.notes.length > 0 && (
        <ul className="list-disc pl-5 text-xs text-muted flex flex-col gap-0.5">
          {result.notes.map((n, i) => (
            <li key={i} className="break-words">{n}</li>
          ))}
        </ul>
      )}
      {phase.undoMessage && (
        <div className="text-sm text-default break-words" role="status">{phase.undoMessage}</div>
      )}
      {result.usageText && <div className="text-xs text-faint">{result.usageText}</div>}
    </div>
  );
};

const ResultFooter = ({ phase }: { phase: Extract<Phase, { kind: 'result' }> }) => {
  const canUndo = phase.result.status === 'applied' && phase.result.canUndo;
  return (
    <>
      {canUndo && (
        <button
          className={DIALOG_SECONDARY_BTN + touch + ' disabled:opacity-50 disabled:cursor-not-allowed'}
          disabled={phase.undo !== 'idle'}
          onClick={() => void undoResult(phase)}
        >
          {phase.undo === 'done' ? AGENT_DELEGATE_TEXT.undone : AGENT_DELEGATE_TEXT.undo}
        </button>
      )}
      <button
        className={DIALOG_SECONDARY_BTN + touch}
        onClick={() => retry(phase)}
      >
        {AGENT_DELEGATE_TEXT.retry}
      </button>
      <button className={DIALOG_SECONDARY_BTN + touch} onClick={() => setPhase(null)}>
        {AGENT_DELEGATE_TEXT.close}
      </button>
    </>
  );
};

/** 앱에 하나 둔다(AppContextMenu 안). 맡기기 창이 열려 있을 때만 그린다. */
export const AgentDelegateHost = observer(() => {
  const phase = state.get();
  const open = !!phase;
  useEffect(() => {
    if (!open) return;
    // Tab으로 뒤쪽 편집 창에 들어가지 않게 한다. 승인 창은 별도로 입력을 받는다.
    const contain = (event: FocusEvent) => {
      if (appState.dialogs.length || !(event.target instanceof HTMLElement)) return;
      const panel = document.querySelector<HTMLElement>('[data-delegate-panel]')?.closest<HTMLElement>('[data-modal-size]');
      if (panel && !panel.contains(event.target)) panel.querySelector<HTMLElement>('textarea,button')?.focus();
    };
    document.addEventListener('focusin', contain);
    return () => document.removeEventListener('focusin', contain);
  }, [open]);
  if (!phase) return null;
  // 뒤로 가기·Esc·바깥 누름·✕ 하나로: 지시와 결과는 닫기, 쓰는 중은 취소(취소 중에는 끝날 때까지 기다림).
  // 쓰는 중에는 바깥 누름만 무시한다(실수로 닿아 요청을 버리지 않게).
  const onClose = () => {
    if (phase.kind === 'running') cancelRunning(phase);
    else setPhase(null);
  };
  return (
    <ModalOverlay
      isOpen={true}
      zIndex="var(--z-modal-top)"
      onClose={onClose}
      title={AGENT_DELEGATE_TEXT.title(phase.target.name)}
      size={phase.kind === 'result' ? 'm' : 's'}
      backdropClose={phase.kind !== 'running'}
      footer={phase.kind === 'result' ? <ResultFooter phase={phase} /> : undefined}
    >
      <span data-delegate-panel="" hidden />
      {phase.kind === 'input' && <InputStep key={seq} phase={phase} />}
      {phase.kind === 'running' && <RunningStep phase={phase} />}
      {phase.kind === 'result' && <ResultStep phase={phase} />}
    </ModalOverlay>
  );
});
