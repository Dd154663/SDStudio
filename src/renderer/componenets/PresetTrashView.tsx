// 사전 세팅·로컬 캐릭터 프리셋 휴지통 보기(2026-12-12 — 규칙·자료는 models/presetTrash.ts, 틀은 PieceTrashView).
//  · 보관 기한 14일(models/projectJsonTrashRetention.ts — 사람·에이전트가 넣은 것 같음). 정리는 그 프로젝트를 열 때와
//    이 창을 열 때 한 번(useProjectJsonTrashExpiryOnOpen — 미러면 안 함).
//  · 진입: 사전 세팅 = 일괄 삭제 창(PreSetBulkManageModal) 안의 [휴지통 아이콘 + 개수 배지] 휴지통(그 작업 종류의 항목만),
//    캐릭터 프리셋 = 캐릭터 프리셋 창 도구줄에서 글로벌 보기의 휴지통 단추와 같은 자리·같은 모양(로컬 보기일 때).
//    PC·모바일이 같은 컴포넌트라 양쪽에 함께 나온다.
//  · 모양 = ModalOverlay size m, 도구줄 = 「N개 · 최근 삭제 순」 + [선택 모드] + [휴지통 비우기](back-red, 0개면 비활성) +
//    보관 안내(글로벌 창과 같은 틀, 일수만 14일).
//    줄 = 이름(에이전트가 넣은 것이면 회색 「에이전트」 이름표)·지운 날·남은 보관 일수 + [복원](back-green) [영구 삭제](back-red).
//    선택 모드 = 체크 + 둘째 줄 [선택 복원][선택 영구 삭제]. 새 색·새 z 값 없음(기존 토큰 클래스만).
//  · 복원 = restoreFromPresetTrash(정책 없이) → 같은 이름이 있으면 불러오기 공용 선택지에서 덮어쓰기를 뺀 둘(새 이름·건너뛰기)
//    → 같은 ids·정책으로 다시. 새 이름으로 복원되면 알림에 새 이름을 적는다. 캐릭터 프리셋은 프리셋만 돌아온다(적용은 다시).
//  · 복원·영구 삭제·비우기는 되돌리기에 기록하지 않는다. 영구 삭제·비우기도 이미지 파일은 지우지 않는다.
import * as React from 'react';
import { useState } from 'react';
import { observer } from 'mobx-react-lite';
import { FaCheckSquare, FaSquare, FaTrash } from 'react-icons/fa';
import { ActionIcon } from './ActionIcon';
import { EmptyState } from './EmptyState';
import ModalOverlay from './ModalOverlay';
import { appState } from '../models/AppService';
import { deleteConfirmText, failedNamesLine } from '../models/deleteFlowRules';
import { importPolicyChoices, IMPORT_FLOW_TEXT } from '../models/importFlow';
import {
  countPresetTrash,
  emptyPresetTrash,
  listPresetTrash,
  purgePresetTrashItems,
  restoreFromPresetTrash,
  PRESET_TRASH_TEXT,
  type PresetTrashConflictPolicy,
  type PresetTrashFilter,
  type PresetTrashKind,
  type PresetTrashRestoreResult,
  type PresetTrashSummary,
} from '../models/presetTrash';
import type { Session } from '../models/types';
import { AGENT_TRASH_BADGE, EMPTY_TRASH_EXTRA, formatTrashDate, TrashNameBadge } from './TrashViews';
import { TRASH_ENTRY_TEXT, TrashCountInline } from './TrashCountBadge';
import { useProjectJsonTrashExpiryOnOpen } from './PieceTrashView';

/** 화면 문구 단일 출처(사전 세팅·캐릭터 프리셋 휴지통 보기) */
export const PRESET_TRASH_VIEW_TEXT = {
  title: { preset: '사전 세팅 휴지통', characterPreset: '캐릭터 프리셋 휴지통' } as Record<PresetTrashKind, string>,
  /** 보관 안내(글로벌 휴지통 창과 같은 틀 — 14일) */
  notice: TRASH_ENTRY_TEXT.projectJsonNotice,
  characterNotice: '복원하면 프리셋만 돌아옵니다. 적용은 다시 해야 합니다.',
  empty: '휴지통이 비어 있습니다',
  conflictTitle: (kind: PresetTrashKind) => `${PRESET_TRASH_VIEW_TEXT.title[kind]}에서 복원`,
  conflictNames: (names: string) => `같은 이름: ${names}`,
  restored: (n: number) => `${n}개를 복원했습니다.`,
  nothingRestored: '복원한 항목이 없습니다.',
  renamed: (list: string) => `새 이름으로 복원: ${list}`,
  skipped: (n: number) => `이름이 겹쳐 건너뛴 ${n}개는 휴지통에 남겨 두었습니다.`,
  failed: (list: string) => `복원하지 못함: ${list}`,
  missing: (n: number) => `휴지통에 없던 항목 ${n}개는 건너뛰었습니다.`,
  restoreFailed: '복원하지 못했습니다.',
  purged: (n: number) => `${n}개를 영구 삭제했습니다.`,
  emptied: (n: number) => `휴지통을 비웠습니다. (${n}개 영구 삭제)`,
} as const;

/** 확인 문구의 대상 종류 — 사전 세팅 = 「사전 세팅」, 캐릭터 프리셋 = 「캐릭터 프리셋」 */
const nameKindOf = (kind: PresetTrashKind) => (kind === 'preset' ? 'preset' : 'characterPreset');

/** 복원 결과 → 안내 줄들 */
export function presetTrashRestoreLines(r: PresetTrashRestoreResult): string[] {
  const T = PRESET_TRASH_VIEW_TEXT;
  const done = r.entries.filter((e) => e.status === 'restored' || e.status === 'renamed');
  const skipped = r.entries.filter((e) => e.status === 'skipped');
  const failed = r.entries.filter((e) => e.status === 'failed' && !r.missing.includes(e.itemId));
  if (done.length === 0 && skipped.length === 0 && failed.length === 0) {
    return [r.missing.length > 0 ? PRESET_TRASH_TEXT.notInTrash : T.nothingRestored];
  }
  const lines: string[] = [];
  if (done.length > 0) lines.push(T.restored(done.length));
  const renamed = done.filter((e) => e.status === 'renamed');
  if (renamed.length > 0) lines.push(T.renamed(failedNamesLine(renamed.map((e) => `${e.name} → ${e.as}`), 5)));
  if (skipped.length > 0) lines.push(T.skipped(skipped.length));
  if (failed.length > 0) lines.push(T.failed(failedNamesLine(failed.map((e) => `${e.name}(${e.reason ?? ''})`), 5)));
  if (r.missing.length > 0) lines.push(T.missing(r.missing.length));
  return lines;
}

function reportLines(lines: string[]): void {
  if (lines.length <= 1) appState.pushMessage(lines[0] ?? '');
  else appState.pushDialog({ type: 'yes-only', text: lines.join('\n') });
}

/**
 * 복원 흐름 — 정책 없이 시도 → 이름이 겹치면 정책 선택(새 이름·건너뛰기, 한 번 묻고 전체에 적용) → 같은 ids·정책으로 다시.
 * 반환 = 적용했는가(취소·프로젝트가 바뀜 = false).
 */
export async function runPresetTrashRestore(
  session: Session,
  ids: readonly string[],
  kind: PresetTrashKind,
): Promise<boolean> {
  let r = restoreFromPresetTrash(session, ids);
  if (!r.applied) {
    const choices = importPolicyChoices({ overwrite: false });
    const choice = await appState.pushDialogAsync({
      type: 'select',
      text:
        PRESET_TRASH_VIEW_TEXT.conflictTitle(kind) +
        '\n' +
        IMPORT_FLOW_TEXT.policyConflicts(r.conflicts.length) +
        '\n' +
        PRESET_TRASH_VIEW_TEXT.conflictNames(failedNamesLine(r.conflicts.map((c) => c.name), 5)),
      items: choices,
    });
    const policy = choices.find((c) => c.value === choice)?.value as PresetTrashConflictPolicy | undefined;
    if (!policy) return false;
    // 묻는 동안 프로젝트가 바뀌었으면 적용하지 않는다
    if (appState.curSession !== session) return false;
    r = restoreFromPresetTrash(session, ids, policy);
  }
  reportLines(presetTrashRestoreLines(r));
  return true;
}

export const PresetTrashView = observer(
  ({ session, filter, onClose }: { session: Session; filter: PresetTrashFilter & { kind: PresetTrashKind }; onClose: () => void }) => {
    const T = PRESET_TRASH_VIEW_TEXT;
    const kind = filter.kind;
    const rows = listPresetTrash(session, filter);
    const [selectMode, setSelectMode] = useState(false);
    const [selected, setSelected] = useState<Set<string>>(new Set());
    const [busy, setBusy] = useState(false);
    const now = Date.now();
    // 창을 열 때 기한 정리 한 번(같은 프로젝트를 14일 넘게 열어 둔 경우). 미러면 아무것도 안 함
    useProjectJsonTrashExpiryOnOpen(session);
    // 휴지통이 바뀌면(되돌리기·다른 경로) 사라진 선택은 버린다
    const liveSelected = rows.filter((r) => selected.has(r.id)).map((r) => r.id);
    const empty = rows.length === 0;

    const toggle = (id: string) =>
      setSelected((prev) => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      });
    const exitSelect = () => {
      setSelectMode(false);
      setSelected(new Set());
    };

    const restore = async (ids: string[], after?: () => void) => {
      if (ids.length === 0 || busy) return;
      setBusy(true);
      try {
        const applied = await runPresetTrashRestore(session, ids, kind);
        if (applied) after?.();
      } catch (e: any) {
        appState.pushMessage(e?.message || T.restoreFailed);
      } finally {
        setBusy(false);
      }
    };

    // 영구 삭제 확인 = 되돌릴 수 없는 위험 확인(danger 'permanent' — Enter 로 넘어가지 않는다)
    const purgeText = (targets: PresetTrashSummary[], extra?: string) =>
      deleteConfirmText(
        targets.length === 1 && !extra
          ? { kind: nameKindOf(kind), name: targets[0].name, outcome: 'permanent' }
          : { kind: nameKindOf(kind), count: targets.length, outcome: 'permanent', extra },
      );

    const purge = (targets: PresetTrashSummary[], after?: () => void) => {
      if (targets.length === 0) return;
      const ids = targets.map((t) => t.id);
      appState.pushDialog({
        type: 'confirm',
        ...purgeText(targets),
        callback: () => {
          const n = purgePresetTrashItems(session, ids);
          after?.();
          appState.pushMessage(n > 0 ? T.purged(n) : PRESET_TRASH_TEXT.notInTrash);
        },
      });
    };

    const handleEmpty = () => {
      if (empty) return;
      appState.pushDialog({
        type: 'confirm',
        ...purgeText(rows, EMPTY_TRASH_EXTRA),
        callback: () => {
          const n = emptyPresetTrash(session, filter);
          exitSelect();
          appState.pushMessage(T.emptied(n));
        },
      });
    };

    const allSelected = rows.length > 0 && liveSelected.length === rows.length;

    const toolbar = (
      <div className="w-full flex flex-col gap-2" data-trash-toolbar data-preset-trash-toolbar="">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="flex-1 min-w-0 text-sm text-muted">{rows.length}개 · 최근 삭제 순</span>
          {!empty && (
            <button
              className={'round-button flex-none ' + (selectMode ? 'back-orange' : 'back-gray')}
              aria-pressed={selectMode}
              onClick={() => (selectMode ? exitSelect() : setSelectMode(true))}
            >
              <FaCheckSquare className="mr-1" />
              선택 모드
            </button>
          )}
          <button
            className="round-button back-red flex-none disabled:opacity-50 disabled:cursor-not-allowed"
            onClick={handleEmpty}
            disabled={empty}
            data-preset-trash-empty=""
          >
            <FaTrash className="mr-1" />
            휴지통 비우기
          </button>
        </div>
        {selectMode && !empty && (
          <div className="flex items-center gap-2 flex-wrap" data-preset-trash-selection="">
            <span className="text-sm text-muted">{liveSelected.length}개 선택</span>
            <button
              className="text-xs btn-link"
              onClick={() => setSelected(allSelected ? new Set() : new Set(rows.map((r) => r.id)))}
            >
              {allSelected ? '전체 해제' : '전체 선택'}
            </button>
            <button
              className="round-button back-green flex-none"
              disabled={liveSelected.length === 0 || busy}
              onClick={() => restore(liveSelected, exitSelect)}
            >
              <ActionIcon id="restore" className="mr-1" />
              선택 복원
            </button>
            <button
              className="round-button back-red flex-none"
              disabled={liveSelected.length === 0}
              onClick={() => purge(rows.filter((r) => selected.has(r.id)), exitSelect)}
            >
              선택 영구 삭제
            </button>
          </div>
        )}
        <div className="text-xs text-faint break-keep" data-preset-trash-notice="">
          {T.notice}
          {kind === 'characterPreset' && ` ${T.characterNotice}`}
        </div>
      </div>
    );

    const body = empty ? (
      <EmptyState size="lg" className="py-10">
        {T.empty}
      </EmptyState>
    ) : (
      <div className="flex flex-col gap-2" data-trash-list data-preset-trash-list="">
        {rows.map((row) => {
          const isSel = selected.has(row.id);
          return (
            <div
              key={row.id}
              className={
                'flex items-center gap-3 p-3 border rounded r-card flex-wrap ' +
                (isSel ? 'border-sky-500 list-row-selected' : 'line-color bg-[var(--c-surface-2)]')
              }
              data-preset-trash-row={row.id}
            >
              {selectMode && (
                <button
                  className="icon-button flex-none"
                  aria-label={isSel ? '선택 해제' : '선택'}
                  onClick={() => toggle(row.id)}
                >
                  {isSel ? (
                    <FaCheckSquare className="text-sky-500" size={20} />
                  ) : (
                    <FaSquare className="text-faint" size={20} />
                  )}
                </button>
              )}
              <div className="flex-1 min-w-0">
                <div className="font-bold text-default truncate">
                  {row.name}
                  {row.byAgent && <TrashNameBadge text={AGENT_TRASH_BADGE} tone="gray" />}
                </div>
                <div className="text-sm text-faint">
                  {formatTrashDate(row.deletedAt)} · {TRASH_ENTRY_TEXT.projectJsonDaysLeft(row.deletedAt, now)}
                </div>
              </div>
              {!selectMode && (
                <div className="flex items-center gap-2 flex-none ml-auto">
                  <button
                    className="round-button back-green flex-none"
                    disabled={busy}
                    onClick={() => restore([row.id])}
                  >
                    <ActionIcon id="restore" className="mr-1" />
                    복원
                  </button>
                  <button className="round-button back-red flex-none" onClick={() => purge([row])}>
                    영구 삭제
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>
    );

    return (
      <ModalOverlay isOpen onClose={onClose} title={`🗑️ ${T.title[kind]}`} size="m" toolbar={toolbar}>
        {body}
      </ModalOverlay>
    );
  },
);

/**
 * 진입 버튼 [휴지통 아이콘 + 개수 배지] 휴지통(0개면 배지 없음, 개수는 aria-label·title 에 말로) + 누르면 휴지통 보기.
 * className 은 놓이는 줄의 버튼 모양을 받는다
 * (캐릭터 프리셋 창 = 글로벌 휴지통 버튼과 같은 클래스). filter = 보일 항목(kind, 사전 세팅이면 workflowType).
 */
export const PresetTrashButton = observer(
  ({
    session,
    filter,
    className,
    iconSize = 14,
  }: {
    session: Session;
    filter: PresetTrashFilter & { kind: PresetTrashKind };
    className: string;
    iconSize?: number;
  }) => {
    const [open, setOpen] = useState(false);
    const count = countPresetTrash(session, filter);
    const name = TRASH_ENTRY_TEXT.named(TRASH_ENTRY_TEXT.label, count);
    return (
      <>
        <button
          type="button"
          className={className}
          onClick={() => setOpen(true)}
          data-preset-trash-open={filter.kind}
          aria-label={name}
          title={name}
        >
          <FaTrash size={iconSize} className="flex-none" />
          <span>{TRASH_ENTRY_TEXT.label}</span>
          <TrashCountInline count={count} />
        </button>
        {open && <PresetTrashView session={session} filter={filter} onClose={() => setOpen(false)} />}
      </>
    );
  },
);
