// 프로젝트 조각 휴지통 보기(2026-12-08 — 규칙·자료는 models/pieceTrash.ts, 사용자 결정 일곱: 프로젝트 조각만).
//  · 보관 기한 14일(2026-12-12 사용자 결정 — models/projectJsonTrashRetention.ts). 정리는 그 프로젝트를 열 때(bootstrap)와
//    이 창을 열 때(같은 프로젝트를 오래 열어 둔 경우) 한 번 — expireProjectJsonTrashOnOpen(미러면 아무것도 안 함).
//  · 진입 = 조각 편집 창 도구줄의 [휴지통 아이콘 + 개수 배지] 휴지통(PieceTrashButton — 로컬 범위에서만. 전역 범위 전용 「백업」처럼
//    범위에 딸린 단추는 그 범위에서만 보이는 도구줄 관례). PC 도구줄과 모바일 단추 줄이 같은 actionButtons 를 쓰므로 양쪽에 나온다.
//  · 모양은 GlobalLibraryTrashView 를 본뜬다 — ModalOverlay size m, 도구줄 = 「N개 · 최근 삭제 순」 + [선택 모드] +
//    [휴지통 비우기](back-red, 0개면 비활성) + 보관 안내 한 줄(글로벌 창과 같은 틀, 일수만 14일).
//    줄 = 이름(조각 = 그룹.조각, 그룹 = 그룹 이름)·종류·삭제한 날·남은 보관 일수 + 짧은 미리보기 + [복원](back-green) [영구 삭제](back-red).
//    선택 모드 = 체크 + 둘째 줄 [선택 복원][선택 영구 삭제](줄 버튼은 숨김).
//  · 새 색·새 z 값·등장 움직임 없음(기존 토큰 클래스만). Escape·Android 뒤로 가기는 ModalOverlay 가 처리(선례와 같음).
//  · 복원 = restoreFromPieceTrash(정책 없이) → 글이 든 같은 이름 조각과 부딪치면 불러오기 공용 흐름의 정책 선택지
//    (importPolicyChoices — 이름·순서 그대로) → 「덮어쓰기」면 확인 1회(confirmOverwrite·protection.trashRestored) →
//    같은 ids·정책으로 다시 부른다. 같은 이름의 빈 조각은 핵심이 묻지 않고 채운다(결과 알림에만 적는다).
//  · 복원·영구 삭제·비우기는 되돌리기에 기록하지 않는다(글로벌 휴지통과 같음). 복원 뒤 자동완성 사전 갱신 = onRestored.
//  · 사람이 지운 것과 에이전트가 지운 것을 화면에서 구분하지 않는다(문구에 에이전트·AI 언급 없음).
import * as React from 'react';
import { useEffect, useState } from 'react';
import { observer } from 'mobx-react-lite';
import { FaCheckSquare, FaSquare, FaTrash } from 'react-icons/fa';
import { ActionIcon } from './ActionIcon';
import { EmptyState } from './EmptyState';
import ModalOverlay from './ModalOverlay';
import { sessionService } from '../models';
import { appState } from '../models/AppService';
import { deleteConfirmText, failedNamesLine } from '../models/deleteFlowRules';
import { confirmOverwrite, importPolicyChoices, IMPORT_FLOW_TEXT, type ImportPolicy } from '../models/importFlow';
import {
  emptyPieceTrash,
  listPieceTrash,
  purgePieceTrashItem,
  restoreFromPieceTrash,
  PIECE_TRASH_TEXT,
  type PieceTrashRestoreResult,
  type PieceTrashSummary,
} from '../models/pieceTrash';
import { expireProjectJsonTrashOnOpen } from '../models/projectJsonTrashExpiry';
import type { Session } from '../models/types';
import { EMPTY_TRASH_EXTRA, formatTrashDate } from './TrashViews';
import { TRASH_ENTRY_TEXT, TrashBadgeIcon, TrashCountInline } from './TrashCountBadge';

/** 화면 문구 단일 출처(조각 휴지통 보기) */
export const PIECE_TRASH_VIEW_TEXT = {
  title: '프로젝트 조각 휴지통',
  /** 보관 안내(글로벌 휴지통 창과 같은 틀 — 14일) */
  notice: TRASH_ENTRY_TEXT.projectJsonNotice,
  empty: '휴지통이 비어 있습니다',
  kindPiece: '조각',
  kindGroup: '조각그룹',
  pieceCount: (n: number) => `조각 ${n}개`,
  emptyPrompt: '(빈 조각)',
  noPieces: '(조각 없음)',
  more: (n: number) => ` 외 ${n}개`,
  // 복원 — 이름 겹침
  conflictTitle: '조각 휴지통에서 복원',
  conflictNames: (names: string) => `같은 이름: ${names}`,
  // 복원 결과
  restored: (n: number) => `조각 ${n}개를 복원했습니다.`,
  nothingRestored: '복원한 조각이 없습니다.',
  renamed: (list: string) =>
    `새 이름으로 복원: ${list} — 이름이 바뀌어 씬의 <그룹.조각> 참조와는 이어지지 않습니다.`,
  filled: (n: number) => `같은 이름의 빈 조각 ${n}개에 내용을 채웠습니다.`,
  overwritten: (n: number) => `덮어쓴 기존 조각 ${n}개는 휴지통으로 옮겼습니다.`,
  skipped: (n: number) => `건너뛴 조각 ${n}개는 휴지통에 남겨 두었습니다.`,
  recreated: (list: string) => `다시 만든 조각그룹: ${list}`,
  missing: (n: number) => `휴지통에 없던 항목 ${n}개는 건너뛰었습니다.`,
  restoreFailed: '복원하지 못했습니다.',
  // 영구 삭제
  purged: (n: number) => `${n}개를 영구 삭제했습니다.`,
  emptied: (n: number) => `휴지통을 비웠습니다. (${n}개 영구 삭제)`,
  groupIncluded: (n: number) => `조각그룹 ${n}개가 포함되어 있습니다(그 안의 조각도 함께 지워집니다).`,
} as const;

/** 줄의 표시 이름 — 조각 = 「그룹.조각」, 그룹 = 그룹 이름 */
export function pieceTrashRowName(row: PieceTrashSummary): string {
  return row.kind === 'piece' ? `${row.group}.${row.name}` : row.name;
}

/** 줄의 짧은 미리보기 — 조각 = 글의 앞 두 줄(길면 자름), 그룹 = 조각 이름 몇 개 + 「외 N개」 */
export function pieceTrashPreview(row: PieceTrashSummary, maxChars = 100, maxNames = 5): string {
  const T = PIECE_TRASH_VIEW_TEXT;
  if (row.kind === 'group') {
    if (row.pieceNames.length === 0) return T.noPieces;
    const shown = row.pieceNames.slice(0, maxNames).join(', ');
    const rest = row.pieceNames.length - maxNames;
    return rest > 0 ? shown + T.more(rest) : shown;
  }
  const lines = (row.prompt ?? '')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l !== '');
  if (lines.length === 0) return T.emptyPrompt;
  let text = lines.slice(0, 2).join(' / ');
  const cut = lines.length > 2 || text.length > maxChars;
  if (text.length > maxChars) text = text.slice(0, maxChars);
  return cut ? text + '…' : text;
}

/** 이름 겹침 정책 창의 본문 — 겹친 조각 수와 이름(많으면 앞의 몇 개 + 「외 N개」) */
export function pieceTrashConflictText(names: readonly string[]): string {
  const T = PIECE_TRASH_VIEW_TEXT;
  return (
    T.conflictTitle +
    '\n' +
    IMPORT_FLOW_TEXT.policyConflicts(names.length) +
    '\n' +
    T.conflictNames(failedNamesLine(names, 5))
  );
}

/** 복원 결과 → 안내 줄들 */
export function pieceTrashRestoreLines(r: PieceTrashRestoreResult): string[] {
  const T = PIECE_TRASH_VIEW_TEXT;
  if (r.restored.length === 0 && r.skipped.length === 0) {
    return [r.missing.length > 0 ? PIECE_TRASH_TEXT.notInTrash : T.nothingRestored];
  }
  const lines: string[] = [];
  if (r.restored.length > 0) lines.push(T.restored(r.restored.length));
  const renamed = r.restored.filter((x) => x.how === 'renamed');
  if (renamed.length > 0) {
    lines.push(T.renamed(failedNamesLine(renamed.map((x) => `${x.group}.${x.piece} → ${x.group}.${x.as}`), 5)));
  }
  const filled = r.restored.filter((x) => x.how === 'filled').length;
  if (filled > 0) lines.push(T.filled(filled));
  if (r.overwrittenTrashIds.length > 0) lines.push(T.overwritten(r.overwrittenTrashIds.length));
  if (r.skipped.length > 0) lines.push(T.skipped(r.skipped.length));
  if (r.recreatedGroups.length > 0) lines.push(T.recreated(failedNamesLine(r.recreatedGroups, 5)));
  if (r.missing.length > 0) lines.push(T.missing(r.missing.length));
  return lines;
}

function reportLines(lines: string[]): void {
  if (lines.length <= 1) appState.pushMessage(lines[0] ?? '');
  else appState.pushDialog({ type: 'yes-only', text: lines.join('\n') });
}

/**
 * 복원 흐름 — 정책 없이 시도 → 겹치면 정책 선택(한 번만 묻고 전체에 적용) → 덮어쓰기면 확인 1회 → 같은 ids·정책으로 다시.
 * 반환 = 적용했는가(취소·프로젝트가 바뀜 = false).
 */
export async function runPieceTrashRestore(
  session: Session,
  ids: readonly string[],
  onRestored?: () => void,
): Promise<boolean> {
  let r = restoreFromPieceTrash(session, ids);
  if (!r.applied) {
    const names = r.conflicts.map((c) => `${c.group}.${c.piece}`);
    const choices = importPolicyChoices();
    const choice = await appState.pushDialogAsync({
      type: 'select',
      text: pieceTrashConflictText(names),
      items: choices,
    });
    const policy: ImportPolicy | undefined = choices.find((c) => c.value === choice)?.value;
    if (!policy) return false;
    if (policy === 'overwrite') {
      const ok = await confirmOverwrite({
        label: PIECE_TRASH_VIEW_TEXT.kindPiece,
        count: names.length,
        protection: IMPORT_FLOW_TEXT.protection.trashRestored,
      });
      if (!ok) return false;
    }
    // 묻는 동안 프로젝트가 바뀌었으면 적용하지 않는다
    if (appState.curSession !== session) return false;
    r = restoreFromPieceTrash(session, ids, policy);
  }
  if (r.restored.length > 0) onRestored?.();
  reportLines(pieceTrashRestoreLines(r));
  return true;
}

/** 영구 삭제 확인 문구의 대상(조각/조각그룹, 섞이면 조각 + 그룹 포함 안내) */
function purgeConfirm(rows: PieceTrashSummary[], extra?: string) {
  const groups = rows.filter((r) => r.kind === 'group').length;
  if (rows.length === 1) {
    const row = rows[0];
    return deleteConfirmText({
      kind: row.kind === 'group' ? 'pieceGroup' : 'piece',
      name: pieceTrashRowName(row),
      outcome: 'permanent',
      extra,
    });
  }
  const allGroups = groups === rows.length;
  const extras: string[] = [];
  if (!allGroups && groups > 0) extras.push(PIECE_TRASH_VIEW_TEXT.groupIncluded(groups));
  if (extra) extras.push(extra);
  return deleteConfirmText({
    kind: allGroups ? 'pieceGroup' : 'piece',
    count: rows.length,
    outcome: 'permanent',
    extra: extras.length > 0 ? extras.join('\n') : undefined,
  });
}

export const PieceTrashView = observer(
  ({ session, onClose, onRestored }: { session: Session; onClose: () => void; onRestored?: () => void }) => {
    const T = PIECE_TRASH_VIEW_TEXT;
    const rows = listPieceTrash(session);
    const [selectMode, setSelectMode] = useState(false);
    const [selected, setSelected] = useState<Set<string>>(new Set());
    const [busy, setBusy] = useState(false);
    const now = Date.now();
    // 창을 열 때 기한 정리 한 번(같은 프로젝트를 14일 넘게 열어 둔 경우 — 렌더 중이 아니라 효과에서). 미러면 아무것도 안 함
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
        const applied = await runPieceTrashRestore(session, ids, onRestored);
        if (applied) after?.();
      } catch (e: any) {
        appState.pushMessage(e?.message || T.restoreFailed);
      } finally {
        setBusy(false);
      }
    };

    // 영구 삭제 확인 = 되돌릴 수 없는 위험 확인(danger 'permanent' — Enter 로 넘어가지 않는다)
    const purge = (targets: PieceTrashSummary[], after?: () => void) => {
      if (targets.length === 0) return;
      const ids = targets.map((t) => t.id);
      appState.pushDialog({
        type: 'confirm',
        ...purgeConfirm(targets),
        callback: () => {
          let n = 0;
          for (const id of ids) if (purgePieceTrashItem(session, id)) n++;
          after?.();
          appState.pushMessage(n > 0 ? T.purged(n) : PIECE_TRASH_TEXT.notInTrash);
        },
      });
    };

    const handleEmpty = () => {
      if (empty) return;
      appState.pushDialog({
        type: 'confirm',
        ...purgeConfirm(rows, EMPTY_TRASH_EXTRA),
        callback: () => {
          const n = emptyPieceTrash(session);
          exitSelect();
          appState.pushMessage(T.emptied(n));
        },
      });
    };

    const allSelected = rows.length > 0 && liveSelected.length === rows.length;

    const toolbar = (
      <div className="w-full flex flex-col gap-2" data-trash-toolbar data-piece-trash-toolbar="">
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
            data-piece-trash-empty=""
          >
            <FaTrash className="mr-1" />
            휴지통 비우기
          </button>
        </div>
        {selectMode && !empty && (
          <div className="flex items-center gap-2 flex-wrap" data-piece-trash-selection="">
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
        <div className="text-xs text-faint break-keep">{T.notice}</div>
      </div>
    );

    const body = empty ? (
      <EmptyState size="lg" className="py-10">
        {T.empty}
      </EmptyState>
    ) : (
      <div className="flex flex-col gap-2" data-trash-list data-piece-trash-list="">
        {rows.map((row) => {
          const isSel = selected.has(row.id);
          return (
            <div
              key={row.id}
              className={
                'flex items-center gap-3 p-3 border rounded r-card flex-wrap ' +
                (isSel ? 'border-sky-500 list-row-selected' : 'line-color bg-[var(--c-surface-2)]')
              }
              data-piece-trash-row={row.id}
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
                <div className="font-bold text-default truncate">{pieceTrashRowName(row)}</div>
                <div className="text-sm text-faint">
                  {row.kind === 'group' ? `${T.kindGroup} · ${T.pieceCount(row.pieceCount)}` : T.kindPiece} ·{' '}
                  {formatTrashDate(row.deletedAt)} · {TRASH_ENTRY_TEXT.projectJsonDaysLeft(row.deletedAt, now)}
                </div>
                <div className="text-xs text-faint break-all" data-piece-trash-preview="">
                  {pieceTrashPreview(row)}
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
      <ModalOverlay isOpen onClose={onClose} title={`🗑️ ${T.title}`} size="m" toolbar={toolbar}>
        {body}
      </ModalOverlay>
    );
  },
);

/**
 * 프로젝트 파일 안 휴지통(조각·사전 세팅/캐릭터 프리셋) 창을 열 때 보관 기한 정리를 한 번 부른다(2026-12-12).
 * 프로젝트를 열 때의 정리(bootstrap)와 같은 함수·같은 미러 판정 — 같은 프로젝트를 14일 넘게 열어 둔 경우를 위해.
 * 실패해도 창은 연다(콘솔에만).
 */
export function useProjectJsonTrashExpiryOnOpen(session: Session): void {
  useEffect(() => {
    try {
      expireProjectJsonTrashOnOpen(session, { isMirror: (n) => sessionService.isMirror(n) });
    } catch (e) {
      console.error('휴지통 기한 정리 실패(건너뜀):', e);
    }
  }, [session]);
}

/**
 * 진입 단추 [휴지통 아이콘 + 개수 배지] 휴지통 + 누르면 휴지통 보기(2026-12-12 — 괄호 숫자 대신 배지, 0개면 배지 없음).
 * className 은 놓이는 도구줄의 중립 단추 모양을 받는다. labelClass = 그 도구줄의 글자 라벨 클래스(모바일 좁은 폭에서 라벨을
 * 숨기는 줄이면 아이콘과 배지만 남는다). 개수는 aria-label·title 에 말로(「휴지통, 3개」).
 */
export const PieceTrashButton = observer(
  ({
    session,
    className,
    labelClass,
    iconSize = 14,
    onRestored,
  }: {
    session: Session;
    className: string;
    labelClass?: string;
    iconSize?: number;
    onRestored?: () => void;
  }) => {
    const [open, setOpen] = useState(false);
    const count = session.pieceTrash?.length ?? 0;
    const name = TRASH_ENTRY_TEXT.named(TRASH_ENTRY_TEXT.label, count);
    // 글자가 보이면 배지는 글자 오른쪽 끝에 나란히(TrashCountInline), 글자가 좁은 폭에서 숨는 줄(모바일 「hidden md:inline」)이면
    // 그 폭에서만 아이콘 위 배지(아이콘만 있는 단추와 같은 모양)
    const labelHides = !!labelClass && /\bhidden\b/.test(labelClass);
    return (
      <>
        <button
          type="button"
          className={className}
          onClick={() => setOpen(true)}
          data-piece-trash-open=""
          aria-label={name}
          title={name}
        >
          <TrashBadgeIcon
            icon={<ActionIcon id="trash-open" size={iconSize} />}
            count={labelHides ? count : 0}
            badgeClass="md:hidden"
          />{' '}
          <span className={labelClass}>{TRASH_ENTRY_TEXT.label}</span>
          <TrashCountInline count={count} className={labelHides ? 'hidden md:inline-flex' : undefined} />
        </button>
        {open && <PieceTrashView session={session} onClose={() => setOpen(false)} onRestored={onRestored} />}
      </>
    );
  },
);
