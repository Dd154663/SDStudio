import { EmptyState } from './EmptyState';
import React, { useEffect, useRef, useState } from 'react';
import { observer } from 'mobx-react-lite';
import {
  FaFilm,
  FaPen,
  FaPlus,
  FaCheck,
  FaTimes,
} from 'react-icons/fa';
import { ActionIcon } from './ActionIcon';
import ModalOverlay from './ModalOverlay';
import Tooltip from './Tooltip';
import { sessionService, templateService } from '../models';
import { appState } from '../models/AppService';
import { nameErrorMessage, projectNameRules, suggestFolderCopyName, validateName } from '../models/nameInput';
import {
  deleteConfirmText,
  projectDeleteResultText,
} from '../models/deleteFlowRules';
import { deleteProjectRecorded } from '../models/projectDeleteUndo';
import { renameProjectRecorded } from '../models/projectFolderUndo';
import { recordSceneTemplateImport } from '../models/sceneImportUndo';
import { PROJECT_RETENTION_DAYS } from '../models/TrashService';
import { saveJsonFile } from '../models/exportUtil';
import { interceptFileImportClick } from '../models/driveImport';
import HelpIcon from './HelpIcon';
import { ListSearchBar } from './ListSearchBar';
import { compareNames } from '../models/listSearch';
import { GLOBAL_STORE_TEXT } from '../models/storeFile';

// 목록 정렬(2026-11-14 M4) — 보기 전용(저장 순서 불변). 작은 목록이라 검색은 두지 않는다.
type SceneTemplateSort = 'order' | 'name';
const SCENE_TEMPLATE_SORT_OPTIONS: { value: SceneTemplateSort; label: string }[] = [
  { value: 'order', label: '지정 순' },
  { value: 'name', label: '이름순' },
];

// 씬 템플릿 관리 오버레이 (씬 템플릿 개편 후속, 2026-07-18 실기 피드백):
// select 다이얼로그 연쇄(선택→동작→확인)가 불편 → 캐릭터 프리셋 관리와 같은
// 모달 목록 UI 로 대체. 템플릿은 숨김 프로젝트라 일반 프로젝트 목록에 없으므로
// 여기가 유일한 관리 지점이다. 행 클릭 = 열어서 씬 수정(모달 닫힘).
const SceneTemplateManager = observer(({ onClose }: { onClose: () => void }) => {
  const templates = templateService.listSceneTemplates();
  const curSession = appState.curSession;
  // 정렬 = 보기 상태(창을 닫으면 지정 순으로 돌아감, 되돌리기 기록 밖)
  const [sortBy, setSortBy] = useState<SceneTemplateSort>('order');
  const shownTemplates =
    sortBy === 'name' ? templates.slice().sort(compareNames) : templates;
  // 인라인 이름 변경 (드로어 프로젝트 행과 같은 패턴)
  const [editing, setEditing] = useState<string | null>(null);
  const [editValue, setEditValue] = useState('');
  // 이름 변경 처리 중(중복 확정 차단)
  const renameBusyRef = useRef(false);
  // [파일 불러오기] 의 숨은 파일 입력 — 출처 선택 뒤 「파일」이면 이걸 눌러 선택기를 연다.
  const importInputRef = useRef<HTMLInputElement | null>(null);
  // listSceneTemplates 는 sessionService.list()(비-observable)로 실존 필터를
  // 하므로, 복제/삭제 등 목록 변경을 listupdated 이벤트로 리렌더한다.
  const [, setVersion] = useState(0);
  useEffect(() => {
    const onUpdate = () => setVersion((v) => v + 1);
    sessionService.addEventListener('listupdated', onUpdate);
    return () => sessionService.removeEventListener('listupdated', onUpdate);
  }, []);
  // 지정 목록(templates.json)을 읽지 못해 막힌 상태면 창을 열 때 한 번 다시 읽는다(성공하면 차단이 풀린다, 2026-11-18 T3·T5).
  // 막힌 동안은 「템플릿이 없습니다」 대신 읽지 못했다는 안내와 [다시 읽기]를 보인다(listUnavailable 은 observable).
  const listUnavailable = templateService.listUnavailable;
  const [reloading, setReloading] = useState(false);
  const reloadList = async () => {
    if (reloading) return;
    setReloading(true);
    try {
      await templateService.reloadIfFailed();
    } catch (e) {
      console.error('템플릿 지정 목록 다시 읽기 실패:', e);
    } finally {
      setReloading(false);
    }
  };
  useEffect(() => {
    void reloadList();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const openTemplate = async (name: string) => {
    const tpl = await sessionService.get(name);
    if (!tpl) {
      appState.pushMessage('씬 템플릿 프로젝트를 불러올 수 없습니다.');
      return;
    }
    appState.curSession = tpl;
    onClose();
  };

  const startRename = (name: string) => {
    setEditing(name);
    setEditValue(name);
  };

  // 확정(Enter·저장 버튼) — 실패하면 편집을 유지하고 입력을 보존한다(D2 인라인 규칙)
  const commitRename = async () => {
    const old = editing;
    if (!old || renameBusyRef.current) return;
    const newName = editValue.trim();
    if (!newName || old === newName) {
      setEditing(null);
      return;
    }
    const problem = validateName(newName, {
      current: old,
      ...projectNameRules(sessionService),
    });
    if (problem) {
      appState.pushMessage(problem, 'error');
      return;
    }
    renameBusyRef.current = true;
    try {
      // 미로드 템플릿이면 먼저 불러온다(renameProject 는 로드된 항목만 — 예전엔 'Resource not found')
      const loadedOld = await sessionService.get(old);
      if (!loadedOld) {
        appState.pushMessage('씬 템플릿 프로젝트를 불러올 수 없습니다.', 'error');
        return;
      }
      // renameProject 캐스케이드가 sceneNames/hiddenNames 를 함께 이관한다. 실제로 바뀌었을 때만 전역 되돌리기 한 항목(2026-12-12)
      const renamed = await renameProjectRecorded(old, newName, { sceneTemplate: true });
      const loaded = sessionService.getLoaded(newName);
      if (loaded) loaded.name = newName;
      setEditing((cur) => (cur === old ? null : cur));
      if (renamed) appState.pushMessage('씬 템플릿 이름이 변경되었습니다.');
    } catch (e: any) {
      appState.pushMessage(
        nameErrorMessage(e, 'project', newName, '이름 변경에 실패했습니다.'),
        'error',
      );
    } finally {
      renameBusyRef.current = false;
    }
  };

  const handleDuplicate = async (name: string) => {
    const tpl = await sessionService.get(name);
    if (!tpl) {
      appState.pushMessage('씬 템플릿 프로젝트를 불러올 수 없습니다.');
      return;
    }
    // 복제 이름 단일 규칙(2026-11-14 M2 C9) — 이름 칸에 「X 복사본」(겹치면 「(2)」…)을 채워 둔다.
    // 겹침 판정은 이름 칸 검증(projectNameRules — 숨김 포함 전체 프로젝트)과 같은 기준이라 제안값이 거부되지 않는다
    await templateService.createSceneTemplate(tpl, {
      initialName: suggestFolderCopyName(name, (n) => sessionService.list().includes(n)),
    });
  };

  const handleDelete = (name: string) => {
    appState.pushDialog({
      type: 'confirm',
      ...deleteConfirmText({
        kind: 'sceneTemplate',
        name,
        outcome: { trashDays: PROJECT_RETENTION_DAYS },
      }),
      callback: async () => {
        // 다른 창 잠금으로 조용히 돌아와 목록에 남아 있으면 성공으로 안내하지 않는다(X4).
        // 행 클릭으로 연 템플릿(현재 프로젝트)을 지웠으면 닫는다(projectDeleteFlow, 2026-11-03).
        const outcome = await deleteProjectRecorded(name, { sceneTemplate: true });
        appState.pushMessage(
          projectDeleteResultText(outcome, PROJECT_RETENTION_DAYS, 'scene-template').text,
        );
      },
    });
  };

  const createFromCurrent = async () => {
    if (!curSession) return;
    await templateService.createSceneTemplate(curSession);
  };

  const createEmpty = async () => {
    const name = await templateService.createEmptySceneTemplate();
    if (name) onClose(); // 만든 템플릿이 열리므로 모달은 닫는다
  };

  // templateName 이 있으면(행 「프로젝트로 복사」) 선택 창 없이 그 템플릿을 바로 복사한다(2026-11-11 오버레이 묶음 1).
  const importToCurrent = async (templateName?: string) => {
    if (!curSession) return;
    const result = await templateService.importSceneTemplate(curSession, templateName);
    // 되돌리기 1항목(들어간 씬 + 덮어쓰기로 휴지통에 보낸 기존 씬 — 2차 묶음 5)
    recordSceneTemplateImport(curSession, result);
    if (result && result.names.length > 0) onClose(); // 가져온 씬을 바로 보도록
  };

  // 파일 내보내기/불러오기 (PC↔모바일 크로스 작업 이동, 2026-07-18) —
  // 직렬화/검증은 TemplateService.exportSceneTemplateFile/importSceneTemplateFile 담당
  const handleExportFile = async (name: string) => {
    const jsonStr = await templateService.exportSceneTemplateFile(name);
    if (!jsonStr) return;
    try {
      const result = await saveJsonFile(
        name + '_scene_template.json',
        jsonStr,
        'scene-template',
      );
      if (result === 'cancelled') return;
      appState.pushMessage(`씬 템플릿 "${name}"을(를) 파일로 내보냈습니다`);
    } catch (e: any) {
      appState.pushMessage('내보내기 실패: ' + e.message);
    }
  };

  // 텍스트 이후는 TemplateService.importSceneTemplateFile(드라이브에서 받은 파일과 공용 — 드라이브 API ③).
  const handleImportFile = async (file: File) => {
    await templateService.importSceneTemplateFile(await file.text());
  };

  const btnClass =
    'flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm font-medium btn-neutral text-body transition-colors whitespace-nowrap';

  // 크기 등급 M(2026-11-11 오버레이 묶음 1): 폭 720 고정·최소 높이 360 — 빈 목록에서도 창이 쪼그라들지 않는다.
  // 도구줄(만들기·복사·불러오기)은 toolbar 슬롯(스크롤 밖), 안내 문장은 본문 맨 위.
  return (
    <ModalOverlay
      isOpen={true}
      onClose={onClose}
      title={
        <span className="inline-flex items-center gap-1.5">
          씬 템플릿 관리
          <HelpIcon
            content={
              '자주 쓰는 씬 묶음을 템플릿으로 저장해 두고 아무 프로젝트로나 복사할 수 있습니다.\n' +
              '행을 클릭하면 템플릿을 열어 씬을 직접 수정할 수 있습니다.'
            }
          />
        </span>
      }
      size="m"
      toolbar={
        <>
          <Tooltip content="현재 프로젝트의 씬 전체를 복제해 새 템플릿으로 만듭니다">
            <button onClick={createFromCurrent} disabled={!curSession} className={btnClass}>
              <ActionIcon id="copy-to-global" size={13} /> 현재 씬 전체로 만들기
            </button>
          </Tooltip>
          <Tooltip content="빈 템플릿을 만들어 바로 열어줍니다">
            <button onClick={createEmpty} className={btnClass}>
              <FaPlus size={13} /> 빈 템플릿
            </button>
          </Tooltip>
          <Tooltip content="고른 템플릿의 씬들을 현재 프로젝트에 추가합니다(행의 복사 버튼으로 바로 고를 수도 있습니다)">
            <button
              onClick={() => importToCurrent()}
              disabled={!curSession || templates.length === 0}
              className={btnClass}
            >
              <ActionIcon id="copy-to-project" size={13} /> 현재 프로젝트로 복사
            </button>
          </Tooltip>
          <Tooltip content="다른 기기에서 내보낸 씬 템플릿 파일을 추가합니다">
            {/* PC 에서 Google 드라이브에 연결돼 있으면 출처를 먼저 묻는다(드라이브 API ③). */}
            <label
              className={btnClass + ' cursor-pointer'}
              onClick={(e) => interceptFileImportClick(e, importInputRef.current, 'scene-template')}
            >
              <ActionIcon id="import" size={13} /> 파일 불러오기
              <input
                ref={importInputRef}
                type="file"
                accept=".json"
                className="hidden"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (file) {
                    await handleImportFile(file);
                    e.target.value = '';
                  }
                }}
              />
            </label>
          </Tooltip>
        </>
      }
    >
      <div className="text-xs text-muted mb-3">
        템플릿은 숨김 프로젝트로 저장되어 일반 프로젝트 목록에는 보이지
        않습니다. 행을 클릭하면 열어서 씬을 수정할 수 있습니다.
      </div>

      {/* 정렬·개수(2026-11-14 M4) — 검색 없음 */}
      {!listUnavailable && templates.length > 0 && (
        <ListSearchBar
          compact
          className="mb-2"
          shown={shownTemplates.length}
          total={templates.length}
          sort={{
            value: sortBy,
            onChange: (v) => setSortBy(v as SceneTemplateSort),
            options: SCENE_TEMPLATE_SORT_OPTIONS,
          }}
        />
      )}

      {/* 템플릿 목록 — 지정 목록을 읽지 못했으면 「없습니다」 대신 안내 + 다시 읽기 */}
      {listUnavailable ? (
        <div
          className="flex flex-col items-center gap-3 py-12 text-center"
          data-scene-template-unavailable=""
        >
          <div className="text-sm text-muted whitespace-pre-line">
            {GLOBAL_STORE_TEXT.listUnavailable(templateService.storeLabel)}
          </div>
          <button
            onClick={reloadList}
            disabled={reloading}
            className={btnClass}
          >
            {GLOBAL_STORE_TEXT.reloadAction}
          </button>
        </div>
      ) : templates.length === 0 ? (
        <EmptyState className="py-16">
          씬 템플릿이 없습니다 — 위 버튼으로 만들어 보세요
        </EmptyState>
      ) : (
        <div className="flex flex-col gap-1.5">
          {shownTemplates.map((name) =>
            editing === name ? (
              <div
                key={name}
                className="flex items-center gap-2 px-3 py-2 rounded-lg border line-color"
              >
                <FaFilm
                  size={13}
                  className="flex-none text-purple-500 dark:text-purple-400"
                />
                <input
                  autoFocus
                  data-esc-cancel
                  value={editValue}
                  onChange={(e) => setEditValue(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') commitRename();
                    else if (e.key === 'Escape') setEditing(null);
                  }}
                  className="flex-1 min-w-0 px-2 py-1 rounded border line-color bg-[var(--c-input-bg)] text-default text-sm focus:outline-none focus:ring-2 focus:ring-[color:var(--c-focus-ring)]"
                />
                <Tooltip content="확인">
                  <button
                    onClick={commitRename}
                    className="btn-ghost p-2 rounded-md text-muted hover:text-green-500"
                  >
                    <FaCheck size={14} />
                  </button>
                </Tooltip>
                <Tooltip content="취소">
                  <button
                    onClick={() => setEditing(null)}
                    className="btn-ghost p-2 rounded-md text-muted hover:text-red-500"
                  >
                    <FaTimes size={14} />
                  </button>
                </Tooltip>
              </div>
            ) : (
              <div
                key={name}
                onClick={() => openTemplate(name)}
                className="flex items-center gap-2 px-3 py-2 rounded-lg border line-color cursor-pointer hover-row transition-colors"
              >
                <FaFilm
                  size={13}
                  className="flex-none text-purple-500 dark:text-purple-400"
                />
                <span className="flex-1 min-w-0 truncate text-sm text-default">
                  {name}
                </span>
                <Tooltip
                  content={
                    curSession && curSession.name === name
                      ? '지금 열려 있는 템플릿 자신에게는 복사할 수 없습니다'
                      : '이 템플릿의 씬들을 현재 프로젝트에 추가합니다'
                  }
                >
                  <button
                    aria-label="프로젝트로 복사"
                    // disabled 속성 대신 aria-disabled — 막힌 이유 툴팁이 뜨고, 클릭이 행(열기)으로 새지 않게
                    aria-disabled={!curSession || curSession.name === name}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (!curSession || curSession.name === name) return;
                      importToCurrent(name);
                    }}
                    className={
                      'btn-ghost p-2 rounded-md text-muted ' +
                      (!curSession || curSession.name === name
                        ? 'opacity-40 cursor-not-allowed'
                        : 'hover:text-sky-500')
                    }
                  >
                    <ActionIcon id="copy-to-project" size={14} />
                  </button>
                </Tooltip>
                <Tooltip content="이름 변경">
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      startRename(name);
                    }}
                    className="btn-ghost p-2 rounded-md text-muted hover:text-sky-500"
                  >
                    <FaPen size={14} />
                  </button>
                </Tooltip>
                <Tooltip content="복제">
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      handleDuplicate(name);
                    }}
                    className="btn-ghost p-2 rounded-md text-muted hover:text-sky-500"
                  >
                    <ActionIcon id="duplicate" size={14} />
                  </button>
                </Tooltip>
                <Tooltip content="파일로 내보내기 (다른 기기로 이동)">
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      handleExportFile(name);
                    }}
                    className="btn-ghost p-2 rounded-md text-muted hover:text-sky-500"
                  >
                    <ActionIcon id="export" size={14} />
                  </button>
                </Tooltip>
                <Tooltip content="삭제 (휴지통으로 이동)">
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      handleDelete(name);
                    }}
                    className="btn-ghost p-2 rounded-md text-muted hover:text-red-500"
                  >
                    <ActionIcon id="delete" size={14} />
                  </button>
                </Tooltip>
              </div>
            ),
          )}
        </div>
      )}
    </ModalOverlay>
  );
});

export default SceneTemplateManager;
