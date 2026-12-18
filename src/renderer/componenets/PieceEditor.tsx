import { EmptyState } from './EmptyState';
import {
  createRef,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { backend, isMobile, promptService, sessionService, globalPieceService } from '../models';
import ModalOverlay, { scrollOverlayBodyToTop } from './ModalOverlay';
import { DropdownSelect } from './UtilComponents';
import Tooltip from './Tooltip';
import PromptEditTextArea from './PromptEditTextArea';
import {
  FaExchangeAlt,
  FaFileImport,
  FaPlus,
  FaPuzzlePiece,
  FaTrash,
} from 'react-icons/fa';
import { ActionIcon } from './ActionIcon';
import { useDrag, useDrop } from 'react-dnd';
import { getEmptyImage } from 'react-dnd-html5-backend';
import { isValidPieceLibrary, Piece, PieceLibrary } from '../models/types';
import { appState } from '../models/AppService';
import { promptName } from '../models/nameInput';
import { deleteConfirmText } from '../models/deleteFlowRules';
import { PROJECT_JSON_TRASH_RETENTION_DAYS } from '../models/projectJsonTrashRetention';
import type { DialogItem } from './ConfirmWindow';
import { migratePieceLibrary } from '../models/legacy';
import { stringifyExportJson } from '../models/jsonExport';
import { observer } from 'mobx-react-lite';
import HelpIcon from './HelpIcon';
import { SettingSwitch } from './SettingControls';
import { ListDragLockedHint, ListSearchBar } from './ListSearchBar';
import { hasQuery, matchesQuery } from '../models/listSearch';
import {
  beginPieceDrag,
  deletePieceGroupRecorded,
  deletePieceRecorded,
  editPieceGroups,
  editPieceLibrary,
  movePieceInLibrary,
  pieceDragItem,
  renamePieceRecorded,
  touchPieceEdit,
} from '../models/pieceUndo';
import {
  addPieceGroupTo,
  appendPieceTo,
  newPieceGroupJSON,
  newPieceJSON,
  pieceGroupNameRules,
  pieceNameRules,
} from '../models/pieceLibraryOps';
import type { UndoPending } from '../models/undoService';
import { UNDO_TEXT } from '../models/undoService';
import { DelegateButton } from './AgentDelegateFlow';
import { pieceTarget } from '../models/agentDelegate/pieceTarget';
import { PieceTrashButton } from './PieceTrashView';

interface PieceCellProps {
  piece: Piece;
  name: string;
  curPieceLibrary: PieceLibrary;
  width?: number;
  style?: React.CSSProperties;
  movePiece?: (fromIndex: string, toIndex: string) => void;
  onReloadDB?: () => void;
  onPieceContentChange?: () => void;
  // 검색 중(2026-11-14 M4) — 순서 드래그만 막는다(편집·삭제·이름 변경은 그대로)
  reorderLocked?: boolean;
  // 로컬(프로젝트) 조각 — 삭제가 프로젝트 조각 휴지통으로 간다(2026-12-08). 전역 조각은 false(종전 그대로)
  trashOnDelete?: boolean;
}
export const PieceCell = observer(
  ({
    piece,
    name,
    curPieceLibrary,
    movePiece,
    width,
    style,
    onReloadDB,
    onPieceContentChange,
    reorderLocked = false,
    trashOnDelete = false,
  }: PieceCellProps) => {
    const containerRef = useRef<any>();
    const elementRef = createRef<any>();

    const [curWidth, setCurWidth] = useState<number>(0);

    useLayoutEffect(() => {
      const measure = () => {
        if (!containerRef.current) return;
        setCurWidth(containerRef.current.getBoundingClientRect().width);
      };

      measure();
      window.addEventListener('resize', measure);
      return () => {
        window.removeEventListener('resize', measure);
      };
    }, []);

    // 조각 순서 드래그 = 끌기 시작~끝 1항목(로컬 = 프로젝트 스택 U5, 전역 = 전역 스택 2차 묶음 5)
    const moveRecordRef = useRef<UndoPending | null>(null);
    const [{ isDragging }, drag, preview] = useDrag(
      {
        type: 'piece',
        // 끌기 시작 때 만든다 — 옮길 조각 이름(pieceName)을 담는다(F1: 예전엔 빠져 마지막 조각이 옮겨졌다)
        item: () => {
          moveRecordRef.current?.commit();
          moveRecordRef.current = movePiece
            ? beginPieceDrag(appState.curSession, curPieceLibrary)
            : null;
          return pieceDragItem(piece, curPieceLibrary, name, curWidth);
        },
        end: () => {
          moveRecordRef.current?.commit();
          moveRecordRef.current = null;
        },
        canDrag: () => !reorderLocked,
        collect: (monitor) => ({
          isDragging: monitor.isDragging(),
        }),
      },
      [curWidth, piece, curPieceLibrary, name, !!movePiece, reorderLocked],
    );

    const [, drop] = useDrop(
      {
        accept: 'piece',
        hover: (draggedItem: any) => {
          if (reorderLocked) return;
          if (draggedItem.piece !== piece && draggedItem.curPieceLibrary === curPieceLibrary) {
            movePiece!(draggedItem.pieceName, piece.name);
          }
        },
      },
      [curWidth, piece, curPieceLibrary, reorderLocked],
    );

    useEffect(() => {
      preview(getEmptyImage(), { captureDraggingState: true });
    }, [preview]);

    return (
      <div
        className={
          'p-3 bg-[var(--c-surface-2)] border line-color my-2 rounded-lg ' +
          (isDragging ? 'opacity-0' : '')
        }
        style={style ? { ...style, width: width } : {}}
        ref={(node) => {
          if (movePiece) {
            drag(drop(node));
            containerRef.current = node;
          }
          return null;
        }}
      >
        <div className="flex pb-2">
          {/* 긴 조각 이름이 같은 줄 [삭제]를 밀어내지 않게 말줄임 + 전체 이름 Tooltip(2026-11-15 PC UX 결함 T3) */}
          <Tooltip content={piece.name}>
          <div
            className="font-bold text-default min-w-0 truncate"
            data-piece-name=""
            onDoubleClick={() => {
              if (!movePiece) return;
              // 현재 이름을 채워 연다 — 빈 값·공백만·다른 조각과 같은 이름은 창 안에서 거부(D2)
              const target = piece!;
              void promptName({
                title: '조각의 이름을 변경합니다',
                kind: 'piece',
                current: target.name,
                existing: (n) =>
                  curPieceLibrary.pieces.some((p) => p !== target && p.name === n),
              }).then((name) => {
                if (!name) return;
                renamePieceRecorded(appState.curSession, curPieceLibrary, target, name);
                onReloadDB?.();
              });
            }}
          >
            {piece.name}
          </div>
          </Tooltip>
          {trashOnDelete && movePiece && !piece.multi && (
            <div className="mx-2 flex-none" onDragStart={e => e.preventDefault()} draggable>
              <DelegateButton make={() => pieceTarget(name, piece.name, piece)} />
            </div>
          )}
          <Tooltip content="조각 삭제">
          <button
            className="ml-auto pl-2 flex-none text-red-500 dark:text-white"
            aria-label="조각 삭제"
            onClick={() => {
              if (!movePiece) return;
              if (trashOnDelete) {
                // 로컬(프로젝트) 조각 = 조각 휴지통으로(2026-12-08, 2026-12-12 부터 14일 보관 — 그 프로젝트를 열 때 정리) — 확인 1회(Enter = 확인).
                // deletePieceRecorded = 휴지통 이동 + 되돌리기 1항목(에이전트의 삭제와 같은 함수)
                appState.pushDialog({
                  type: 'confirm',
                  ...deleteConfirmText({
                    kind: 'piece',
                    name: piece.name,
                    outcome: { trashDays: PROJECT_JSON_TRASH_RETENTION_DAYS },
                  }),
                  callback: () => {
                    const session = appState.curSession;
                    if (!session || !deletePieceRecorded(session, curPieceLibrary, piece)) return;
                    onReloadDB?.();
                  },
                });
                return;
              }
              // 전역 조각은 휴지통이 없어 바로 사라진다 — 확인 1회(X11). editPieceLibrary 기록으로 되돌리기 가능(2026-11-15)
              appState.pushDialog({
                type: 'confirm',
                ...deleteConfirmText({ kind: 'piece', name: piece.name, outcome: 'undoable' }),
                callback: () => {
                  const index = curPieceLibrary.pieces.indexOf(piece);
                  if (index < 0) return;
                  editPieceLibrary(
                    appState.curSession,
                    curPieceLibrary,
                    (g) => UNDO_TEXT.pieceRemove(g, piece.name),
                    () => {
                      curPieceLibrary.pieces.splice(index, 1);
                    },
                  );
                  onReloadDB?.();
                },
              });
            }}
          >
            <FaTrash size={20} />
          </button>
          </Tooltip>
        </div>
        <div className="h-20">
          <PromptEditTextArea
            innerRef={elementRef}
            disabled={!movePiece}
            lineHighlight
            value={piece.prompt}
            onChange={(txt) => {
              // 글자 입력 = 입력 칸을 떠날 때 1항목(로컬·전역 조각)
              if (txt !== piece.prompt) touchPieceEdit(appState.curSession, curPieceLibrary, piece);
              piece.prompt = txt;
              onPieceContentChange?.();
            }}
          />
        </div>
        <div className={'mt-1 gray-label'}>
          랜덤 줄 선택 모드:{' '}
          {/* 「라벨: [켬/끔] (?)」 한 줄 — 제자리에서 체크 대신 스위치 모양만(2026-11-20 그룹 1-c) */}
          <SettingSwitch
            checked={!!piece.multi}
            ariaLabel="랜덤 줄 선택 모드"
            className="align-middle"
            onChange={(checked) => {
              if (!movePiece) return;
              editPieceLibrary(
                appState.curSession,
                curPieceLibrary,
                (g) => UNDO_TEXT.pieceMulti(g, piece.name),
                () => {
                  piece.multi = checked;
                },
              );
              onPieceContentChange?.();
            }}
          />{' '}
          <HelpIcon content="켜면 생성할 때마다 여러 줄 중 한 줄을 랜덤으로 골라 씁니다." size={13} />
        </div>
      </div>
    );
  },
);

const PieceEditor = observer(({ onClose }: { onClose: () => void }) => {
  const { curSession } = appState;
  const [scope, setScopeState] = useState<'local' | 'global'>('local');
  // 범위(로컬/전역) 전환 = 본문·왼쪽 그룹 목록 스크롤 맨 위로(2026-11-11 실기 피드백 1 ③, 환경설정 탭과 같은 처리)
  const contentRef = useRef<HTMLDivElement>(null);
  const groupListScrollRef = useRef<HTMLDivElement>(null);
  const setScope = (next: 'local' | 'global') => {
    setScopeState(next);
    scrollOverlayBodyToTop(contentRef.current);
    const list = groupListScrollRef.current;
    if (list) {
      list.scrollTop = 0;
      const aside = list.closest('[data-modal-slot="aside"]');
      if (aside) aside.scrollTop = 0;
    }
  };
  const [selectedPieceLibrary, setSelectedPieceLibrary] = useState<
    string | null
  >(null);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  // 선택 그룹 안 조각 이름 검색(2026-11-14 M4) — 보기 전용. 범위·그룹을 바꾸면 비운다.
  // 그룹 목록 검색은 범위 밖(그룹 목록은 그대로).
  const [pieceQuery, setPieceQuery] = useState('');

  const librarySource = scope === 'local'
    ? curSession?.library
    : globalPieceService.library;

  const libraryOptions = librarySource
    ? Array.from(librarySource.entries()).map(([name]) => ({
        label: name,
        value: name,
      }))
    : [];

  // 선택 그룹은 렌더마다 목록에서 찾는다(2026-11-02 U5) — 되돌리기로 그룹이 빠지거나 다시 들어와도 화면이 지금 객체를 보게.
  // (예전엔 선택 때 찾아 둔 객체를 상태로 들고 있어, 같은 Map 에서 그룹이 지워져도 옛 객체가 계속 보였다)
  const curPieceLibrary: PieceLibrary | null =
    selectedPieceLibrary && librarySource ? librarySource.get(selectedPieceLibrary) ?? null : null;

  // 스코프 전환 시 선택 초기화
  useEffect(() => {
    setSelectedPieceLibrary(null);
  }, [scope]);
  useEffect(() => {
    setPieceQuery('');
  }, [scope, selectedPieceLibrary]);

  const reloadDB = () => {
    if (curSession) {
      sessionService.reloadPieceLibraryDB(curSession);
    }
    if (scope === 'global') {
      globalPieceService.scheduleSave();
    }
  };

  // 이름을 못 찾으면 아무것도 하지 않는다(F1 — 예전엔 splice(-1, 1) 로 마지막 조각을 옮겼다)
  const movePiece = (from: string, to: string) => {
    if (!curPieceLibrary || !movePieceInLibrary(curPieceLibrary, from, to)) return;
    if (scope === 'global') globalPieceService.scheduleSave();
  };

  const handleJsonImport = async (file: File) => {
    try {
      const text = await file.text();
      let json = JSON.parse(text);
      if (!isValidPieceLibrary(json)) {
        appState.pushMessage('올바른 조각그룹 JSON 파일이 아닙니다');
        return;
      }
      if (!json.version) {
        json = migratePieceLibrary(json);
      }
      const source = scope === 'local' ? curSession!.library : globalPieceService.library;
      // 되돌리기 = 로컬 대상은 프로젝트 스택(U5), 전역 대상은 전역 스택(2차 묶음 5) — 헬퍼가 대상 Map 으로 판정
      const addToSource = (name: string, lib: PieceLibrary) =>
        editPieceGroups(curSession, source, [name], UNDO_TEXT.pieceGroupImport(name), () => {
          if (scope === 'local') {
            source.set(name, lib);
          } else {
            globalPieceService.addLibrary(name, lib);
          }
        });
      if (!source.has(json.name)) {
        const lib = PieceLibrary.fromJSON(json);
        addToSource(json.name, lib);
        setSelectedPieceLibrary(json.name);
        reloadDB();
        appState.pushMessage(`조각그룹 "${json.name}" 불러오기 완료`);
      } else {
        const newName = await promptName({
          title: `"${json.name}" 이름의 조각그룹이 이미 존재합니다. 새 이름을 입력하세요.`,
          kind: 'pieceGroup',
          existing: (n) => source.has(n),
        });
        if (!newName) return;
        json.name = newName;
        const lib = PieceLibrary.fromJSON(json);
        addToSource(newName, lib);
        setSelectedPieceLibrary(newName);
        reloadDB();
      }
    } catch (e) {
      appState.pushMessage('JSON 파일을 읽는 중 오류가 발생했습니다');
    }
  };

  const handleFileImport = async (file: File) => {
    if (file.name.endsWith('.json')) {
      await handleJsonImport(file);
      return;
    }
    if (file.name.endsWith('.txt')) {
      await handleWildcardImport(file);
      return;
    }
    appState.pushMessage('txt 또는 json 파일만 지원됩니다');
  };

  const handleWildcardImport = async (file: File) => {
    if (!file.name.endsWith('.txt')) {
      appState.pushMessage('txt 파일만 지원됩니다');
      return;
    }

    const text = await file.text();
    const lines = text.split('\n').map(line => line.trim()).filter(line => line.length > 0);

    if (lines.length === 0) {
      appState.pushMessage('파일이 비어있습니다');
      return;
    }

    const pieceName = file.name.replace(/\.txt$/i, '');

    const libraryName = 'wildcards';
    const source = scope === 'local' ? curSession!.library : globalPieceService.library;
    // 대상 그룹(선택된 그룹, 없으면 wildcards — 없으면 만든다). 그룹 생성+조각 추가 = 되돌리기 1항목(로컬·전역, U5·2차 묶음 5)
    const groupName = curPieceLibrary ? selectedPieceLibrary ?? curPieceLibrary.name : libraryName;
    const existing = curPieceLibrary ?? source.get(libraryName);

    let finalName = pieceName;
    let counter = 1;
    while (existing?.pieces.find((p) => p.name === finalName)) {
      finalName = `${pieceName}_${counter}`;
      counter++;
    }

    const prompt = lines.join('\n');
    editPieceGroups(
      curSession,
      source,
      [groupName],
      UNDO_TEXT.pieceWildcardImport(groupName, finalName),
      () => {
        let targetLibrary = curPieceLibrary;
        if (!targetLibrary) {
          if (!source.has(libraryName)) {
            const newLib = PieceLibrary.fromJSON({
              version: 1,
              pieces: [],
              name: libraryName,
            });
            if (scope === 'local') {
              source.set(libraryName, newLib);
            } else {
              globalPieceService.addLibrary(libraryName, newLib);
            }
          }
          targetLibrary = source.get(libraryName)!;
        }
        targetLibrary.pieces.push(
          Piece.fromJSON({
            name: finalName,
            prompt: prompt,
            multi: true,
          }),
        );
      },
    );
    if (!curPieceLibrary) setSelectedPieceLibrary(libraryName);

    reloadDB();
    appState.pushMessage(`와일드카드 "${finalName}" 불러오기 완료 (${lines.length}줄, 랜덤 줄 선택 모드 활성화)`);
  };

  const handleDragEnter = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.dataTransfer.types.includes('Files')) {
      setIsDraggingFile(true);
    }
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingFile(false);
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.dataTransfer.types.includes('Files')) {
      setIsDraggingFile(true);
    }
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingFile(false);

    const files = e.dataTransfer.files;
    for (let i = 0; i < files.length; i++) {
      await handleFileImport(files[i]);
    }
  };

  const handleFileInputChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files) return;
    for (let i = 0; i < files.length; i++) {
      await handleFileImport(files[i]);
    }
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const addLibrary = async () => {
    const source = scope === 'local' ? curSession!.library : globalPieceService.library;
    // 처음 값·자리·이름 규칙 = pieceLibraryOps(에이전트 piece_edit 의 add_group 과 같은 함수)
    const name = await promptName({
      title: '조각그룹의 이름을 입력하세요',
      ...pieceGroupNameRules((n) => source.has(n)),
    });
    if (!name) return;
    const newLib = PieceLibrary.fromJSON(newPieceGroupJSON(name));
    editPieceGroups(curSession, source, [name], UNDO_TEXT.pieceGroupAdd(name), () => {
      if (scope === 'local') {
        addPieceGroupTo(source, name, newLib);
      } else {
        globalPieceService.addLibrary(name, newLib);
      }
    });
    setSelectedPieceLibrary(name);
    reloadDB();
  };

  const deleteLibrary = () => {
    if (!selectedPieceLibrary) return;
    if (scope === 'local') {
      // 로컬(프로젝트) 조각그룹 = 조각 휴지통으로 통째 한 항목(2026-12-08, 2026-12-12 부터 14일 보관) — 확인 1회(Enter = 확인).
      // deletePieceGroupRecorded = 휴지통 이동 + 되돌리기 1항목(에이전트의 삭제와 같은 함수)
      appState.pushDialog({
        type: 'confirm',
        ...deleteConfirmText({
          kind: 'pieceGroup',
          name: selectedPieceLibrary,
          outcome: { trashDays: PROJECT_JSON_TRASH_RETENTION_DAYS },
        }),
        callback: () => {
          const name = selectedPieceLibrary!;
          if (!curSession || !deletePieceGroupRecorded(curSession, name)) return;
          setSelectedPieceLibrary(null);
          reloadDB();
        },
      });
      return;
    }
    appState.pushDialog({
      type: 'confirm',
      // 전역 조각그룹은 휴지통이 없다 — 이름을 보이고 Enter 무시(2026-10-03 E1). editPieceGroups 기록으로 되돌리기 가능(2026-11-15)
      ...deleteConfirmText({
        kind: 'pieceGroup',
        name: selectedPieceLibrary,
        outcome: 'undoable',
      }),
      callback: async () => {
        // 되돌리기 = 같은 이름·내용·자리로 되살림(전역 스택 2차 묶음 5). 로컬은 위 휴지통 갈래
        const name = selectedPieceLibrary!;
        editPieceGroups(curSession, globalPieceService.library, [name], UNDO_TEXT.pieceGroupRemove(name), () => {
          globalPieceService.deleteLibrary(name);
        });
        setSelectedPieceLibrary(null);
        reloadDB();
      },
    });
  };

  const exportLibrary = async () => {
    if (!curPieceLibrary) return;
    const prefix = scope === 'local' ? curSession?.name ?? 'global' : 'global';
    const outPath =
      'exports/' +
      prefix +
      '_' +
      selectedPieceLibrary +
      '_' +
      Date.now().toString() +
      '.json';
    await backend.writeFile(outPath, stringifyExportJson(curPieceLibrary.toJSON()));
    await backend.publishExport(outPath);
  };

  const exportAllGlobal = async () => {
    const allData: Record<string, any> = {};
    for (const [key, value] of globalPieceService.library.entries()) {
      allData[key] = value.toJSON();
    }
    const outPath = 'exports/global_pieces_backup_' + Date.now().toString() + '.json';
    await backend.writeFile(outPath, stringifyExportJson(allData));
    await backend.publishExport(outPath);
    appState.pushMessage('전역 조각 전체를 백업했습니다');
  };

  const copyToOtherScope = () => {
    if (!curPieceLibrary || !selectedPieceLibrary) return;
    const targetLabel = scope === 'local' ? '전역' : '로컬';
    const targetSource = scope === 'local' ? globalPieceService.library : curSession!.library;

    const setTargetLib = (name: string, lib: PieceLibrary) => {
      if (scope === 'local') {
        globalPieceService.addLibrary(name, lib);
      } else {
        curSession!.library.set(name, lib);
      }
    };

    // 되돌리기 = 대상 범위의 스택에 1항목(전역 → 로컬 = 프로젝트 스택 U5, 로컬 → 전역 = 전역 스택 2차 묶음 5)
    const recordTarget = <R,>(name: string, how: string, mutate: () => R): R =>
      editPieceGroups(
        curSession,
        targetSource,
        [name],
        scope === 'local' ? UNDO_TEXT.pieceGroupToGlobal(name, how) : UNDO_TEXT.pieceGroupFromGlobal(name, how),
        mutate,
      );

    // 통째로 복사 (새 이름 또는 대상에 없는 경우)
    const doFullCopy = (name: string) => {
      const cloned = PieceLibrary.fromJSON(curPieceLibrary.toJSON());
      cloned.name = name;
      setTargetLib(name, cloned);
      reloadDB();
      appState.pushMessage(`"${name}" 조각그룹을 ${targetLabel}에 복사했습니다`);
    };

    // 병합: 대상 라이브러리에 소스 조각을 합침
    const doMerge = (name: string, overwriteDuplicates: boolean) => {
      const targetLib = targetSource.get(name)!;
      const srcPieces = curPieceLibrary.pieces;
      let added = 0;
      let overwritten = 0;
      let skipped = 0;

      for (const srcPiece of srcPieces) {
        const existingIdx = targetLib.pieces.findIndex(p => p.name === srcPiece.name);
        if (existingIdx >= 0) {
          if (overwriteDuplicates) {
            targetLib.pieces[existingIdx] = Piece.fromJSON(srcPiece.toJSON());
            overwritten++;
          } else {
            skipped++;
          }
        } else {
          targetLib.pieces.push(Piece.fromJSON(srcPiece.toJSON()));
          added++;
        }
      }

      if (scope === 'local') {
        globalPieceService.scheduleSave();
      }
      reloadDB();

      const parts = [];
      if (added > 0) parts.push(`${added}개 추가`);
      if (overwritten > 0) parts.push(`${overwritten}개 덮어쓰기`);
      if (skipped > 0) parts.push(`${skipped}개 건너뜀`);
      appState.pushMessage(`"${name}" 병합 완료: ${parts.join(', ')}`);
    };

    if (!targetSource.has(selectedPieceLibrary)) {
      // 대상에 동명 라이브러리 없음 → 바로 복사
      recordTarget(selectedPieceLibrary, '새로', () => doFullCopy(selectedPieceLibrary));
      return;
    }

    // 동명 라이브러리 존재 → 겹치는 조각 분석
    const targetLib = targetSource.get(selectedPieceLibrary)!;
    const srcNames = new Set(curPieceLibrary.pieces.map(p => p.name));
    const tgtNames = new Set(targetLib.pieces.map(p => p.name));
    const overlap = [...srcNames].filter(n => tgtNames.has(n));
    const srcOnly = [...srcNames].filter(n => !tgtNames.has(n));
    const tgtOnly = [...tgtNames].filter(n => !srcNames.has(n));

    // 상세 정보 구성
    let detail = `${targetLabel}에 "${selectedPieceLibrary}" 조각그룹이 이미 존재합니다.\n\n`;
    if (overlap.length > 0) detail += `겹치는 조각(${overlap.length}개): ${overlap.slice(0, 5).join(', ')}${overlap.length > 5 ? ' ...' : ''}\n`;
    if (srcOnly.length > 0) detail += `원본에만 있는 조각(${srcOnly.length}개): ${srcOnly.slice(0, 5).join(', ')}${srcOnly.length > 5 ? ' ...' : ''}\n`;
    if (tgtOnly.length > 0) detail += `대상에만 있는 조각(${tgtOnly.length}개): ${tgtOnly.slice(0, 5).join(', ')}${tgtOnly.length > 5 ? ' ...' : ''}\n`;

    // 취소는 창의 내장 취소 하나(D3). 덮어쓰는 선택지는 빨강(D1).
    const items: DialogItem[] = [];
    if (overlap.length > 0) {
      items.push({ text: '병합 (겹치는 조각 덮어쓰기)', value: 'merge-overwrite', danger: true });
      items.push({ text: '병합 (겹치는 조각 건너뛰기)', value: 'merge-skip' });
    } else {
      // 이름만 같고 조각이 안 겹침 → 병합이 곧 합치기
      items.push({ text: '병합 (양쪽 조각 모두 유지)', value: 'merge-skip' });
    }
    items.push({ text: '통째로 덮어쓰기 (대상 조각 모두 교체)', value: 'overwrite', danger: true });
    items.push({ text: '새 이름으로 복사', value: 'rename' });

    appState.pushDialog({
      type: 'select',
      text: detail,
      items,
      callback: (action) => {
        if (!action) return;
        const name = selectedPieceLibrary!;
        if (action === 'merge-overwrite') {
          recordTarget(name, '병합', () => doMerge(name, true));
        } else if (action === 'merge-skip') {
          recordTarget(name, '병합', () => doMerge(name, false));
        } else if (action === 'overwrite') {
          recordTarget(name, '덮어쓰기', () => {
            if (scope === 'local') globalPieceService.library.delete(name);
            else curSession!.library.delete(name);
            doFullCopy(name);
          });
        } else if (action === 'rename') {
          void promptName({
            title: '새 조각그룹 이름을 입력하세요',
            kind: 'pieceGroup',
            existing: (n) => targetSource.has(n),
          }).then((newName) => {
            if (!newName) return;
            recordTarget(newName, '새 이름', () => doFullCopy(newName));
          });
        }
      },
    });
  };

  // ── 화면 조각 ──
  // PC(2026-11-11 오버레이 묶음 1): 크기 등급 L(1000·고정 높이) — 왼쪽 aside = 로컬/전역 전환 + 조각그룹 목록,
  // 도구줄 = 그룹 추가·불러오기·내보내기·삭제·복사·백업(글자 라벨 상시), 본문 = 범위 안내 + 선택 그룹의 조각.
  // 모바일은 종전 한 열 그대로(범위 탭 → 안내 → 드롭다운+버튼 → 조각). 조각 작업의 되돌리기 계측(pieceUndo 헬퍼)은
  // 위 처리 함수 그대로 — 화면 자리만 옮겼다.
  const wide = !isMobile;

  // 로컬/전역 전환 = 택일 묶음 .seg-group(UI 정돈 그룹 2-c — 캐릭터 프리셋 관리의 로컬/글로벌 전환과 같은 모양).
  // 선택 = 로컬 .seg-on(하늘)·전역 .seg-on-purple(솔리드 보라). PC 는 칸이 줄 폭을 나눠 채움(.seg-fill).
  // 도움말 ? 는 묶음 밖(같은 줄 오른쪽 — 자리 그대로).
  const scopeToggle = (
    <div className={wide ? 'flex gap-1 items-center' : 'flex gap-1 mb-3 items-center'}>
      <div
        className={wide ? 'seg-group seg-fill flex flex-1 min-w-0' : 'seg-group inline-flex'}
        role="group"
        aria-label="조각 범위"
      >
        <button
          className={'seg-item text-sm' + (scope === 'local' ? ' seg-on' : '')}
          aria-pressed={scope === 'local'}
          onClick={() => setScope('local')}
        >
          로컬 조각
        </button>
        <button
          className={'seg-item text-sm' + (scope === 'global' ? ' seg-on-purple' : '')}
          aria-pressed={scope === 'global'}
          onClick={() => setScope('global')}
        >
          전역 조각
        </button>
      </div>
      <span className="inline-flex items-center ml-1">
        <HelpIcon
          content={
            '조각은 프롬프트에서 <그룹.이름> 으로 참조하는 재사용 텍스트입니다.\n' +
            '로컬은 현재 프로젝트 전용(전역보다 우선), 전역은 모든 프로젝트 공유입니다.'
          }
        />
      </span>
    </div>
  );

  const scopeNotice = (
    <>
      {scope === 'local' && (
        <div className="mb-3 px-3 py-2 bg-sky-50 dark:bg-sky-900/30 text-sky-700 dark:text-sky-300 text-sm rounded-lg border border-sky-200 dark:border-sky-700">
          로컬 조각은 현재 프로젝트에서만 사용되며 전역 조각보다 우선됩니다. 프로젝트 내보내기에 포함됩니다.
        </div>
      )}
      {scope === 'global' && (
        <div className="mb-3 px-3 py-2 bg-purple-50 dark:bg-purple-900/30 text-purple-700 dark:text-purple-300 text-sm rounded-lg border border-purple-200 dark:border-purple-700">
          전역 조각은 모든 프로젝트에서 공유됩니다. 프로젝트 내보내기에는 포함되지 않습니다.
        </div>
      )}
    </>
  );

  // PC 는 글자 라벨을 늘 보인다(도구줄 한 줄), 모바일은 종전처럼 md 이상에서만
  const labelClass = wide ? 'text-sm' : 'text-sm hidden md:inline';
  const actionButtons = (
    <>
      <Tooltip content="조각그룹 추가">
        <button
          className="icon-button h-8 px-3 back-sky flex items-center gap-1"
          onClick={addLibrary}
        >
          <FaPlus size={14} /> <span className={labelClass}>{wide ? '그룹 추가' : '추가'}</span>
        </button>
      </Tooltip>
      <Tooltip content="와일드카드(.txt) 또는 조각그룹(.json) 불러오기">
        <button
          className="icon-button h-8 px-3 back-green flex items-center gap-1"
          onClick={() => fileInputRef.current?.click()}
        >
          <FaFileImport size={14} /> <span className={labelClass}>불러오기 (.txt/.json)</span>
        </button>
      </Tooltip>
      <Tooltip content="선택한 조각그룹 내보내기">
        <button
          className="icon-button h-8 px-3 flex items-center gap-1"
          onClick={exportLibrary}
        >
          <ActionIcon id="export" size={14} /> <span className={labelClass}>내보내기</span>
        </button>
      </Tooltip>
      <Tooltip content="조각그룹 삭제">
        <button
          className="icon-button h-8 px-3 back-red flex items-center gap-1"
          onClick={deleteLibrary}
        >
          <ActionIcon id="delete" size={14} /> <span className={labelClass}>{wide ? '그룹 삭제' : '삭제'}</span>
        </button>
      </Tooltip>
      {curPieceLibrary && (scope === 'local' ? true : !!curSession) && (
        <Tooltip content={scope === 'local' ? '전역 조각으로 복사' : '로컬 조각으로 복사'}>
          <button
            className={`icon-button h-8 px-3 flex items-center gap-1 ${scope === 'local' ? 'bg-purple-100 dark:bg-purple-900/40 text-purple-700 dark:text-purple-300' : 'back-sky'}`}
            onClick={copyToOtherScope}
          >
            <FaExchangeAlt size={14} /> <span className={labelClass}>{scope === 'local' ? '전역으로 복사' : '로컬로 복사'}</span>
          </button>
        </Tooltip>
      )}
      {scope === 'global' && (
        <Tooltip content="전역 조각 전체를 한 파일로 백업">
          <button
            className="icon-button h-8 px-3 back-orange flex items-center gap-1"
            onClick={exportAllGlobal}
          >
            <ActionIcon id="backup" size={14} /> <span className={labelClass}>백업</span>
          </button>
        </Tooltip>
      )}
      {/* 프로젝트 조각 휴지통(2026-12-08) — 로컬 범위 전용(전역 「백업」처럼 범위에 딸린 단추는 그 범위에서만) */}
      {scope === 'local' && curSession && (
        <PieceTrashButton
          session={curSession}
          className="icon-button h-8 px-3 flex items-center gap-1"
          labelClass={labelClass}
          onRestored={reloadDB}
        />
      )}
    </>
  );

  // 조각그룹 목록(PC aside) — 드롭다운과 같은 항목·같은 선택 상태
  const groupList = (
    <div className="flex flex-col h-full min-h-0" data-piece-group-list="">
      <div className="flex-none p-3 border-b line-color">{scopeToggle}</div>
      <div ref={groupListScrollRef} className="flex-1 min-h-0 overflow-auto p-2 flex flex-col gap-0.5">
        {libraryOptions.length === 0 ? (
          <EmptyState className="py-6">조각그룹이 없습니다</EmptyState>
        ) : (
          libraryOptions.map((opt) => {
            const selected = opt.value === selectedPieceLibrary;
            const count = librarySource?.get(opt.value)?.pieces.length ?? 0;
            return (
              <button
                key={opt.value}
                aria-pressed={selected}
                onClick={() => setSelectedPieceLibrary(opt.value)}
                className={
                  'w-full text-left px-3 py-1.5 rounded-md text-sm flex items-center gap-2 transition-colors ' +
                  (selected
                    ? 'list-row-selected'
                    : 'text-default hover-row')
                }
              >
                <span className="flex-1 min-w-0 truncate">{opt.label}</span>
                <span className="flex-none text-xs text-faint tabular-nums">{count}</span>
              </button>
            );
          })
        )}
      </div>
    </div>
  );

  const dropZoneProps = {
    onDragEnter: handleDragEnter,
    onDragLeave: handleDragLeave,
    onDragOver: handleDragOver,
    onDrop: handleDrop,
  };

  const pieceSearching = hasQuery(pieceQuery);
  const shownPieces = curPieceLibrary
    ? Array.from(curPieceLibrary.pieces.values()).filter((p) => matchesQuery(p.name, pieceQuery))
    : [];

  const content = (
    <div
      ref={contentRef}
      className={`flex flex-col relative ${wide ? 'min-h-full' : ''} ${isDraggingFile ? 'ring-2 ring-sky-500 bg-sky-50 dark:bg-sky-900/20' : ''}`}
      {...dropZoneProps}
    >
      {/* Hidden file input for wildcard/json import */}
      <input
        type="file"
        ref={fileInputRef}
        className="hidden"
        accept=".txt,.json"
        multiple
        onChange={handleFileInputChange}
      />

      {/* 스코프 토글(모바일 — PC 는 왼쪽 목록 머리) */}
      {!wide && scopeToggle}

      {/* 스코프 안내 */}
      {scopeNotice}

      {/* 라이브러리 선택 + 액션 버튼(모바일 — PC 는 왼쪽 목록·도구줄) */}
      {!wide && (
        <div className="flex gap-2 items-center mb-3 flex-wrap">
          <div className="flex-1 min-w-48">
            <DropdownSelect
              selectedOption={selectedPieceLibrary}
              menuPlacement="bottom"
              options={libraryOptions}
              onSelect={(opt) => {
                setSelectedPieceLibrary(opt.value);
              }}
            />
          </div>
          {actionButtons}
        </div>
      )}

      {/* Drag and drop hint */}
      {isDraggingFile && (
        <div className="absolute inset-0 flex items-center justify-center bg-sky-100/80 dark:bg-sky-900/80 z-10 pointer-events-none rounded-lg">
          <div className="text-xl font-bold text-sky-600 dark:text-sky-300">
            와일드카드 .txt 파일을 여기에 놓으세요
          </div>
        </div>
      )}

      {/* 빈 상태 */}
      {!curPieceLibrary && libraryOptions.length === 0 && (
        <div className="flex flex-col items-center justify-center py-12 text-faint">
          <FaPuzzlePiece size={48} className="mb-4 opacity-30" />
          <p className="text-lg mb-2">조각그룹이 없습니다</p>
          <p className="text-sm mb-4">조각그룹을 추가하거나 와일드카드 파일을 불러오세요</p>
          <div className="flex gap-2">
            <button className="round-button back-sky" onClick={addLibrary}>
              조각그룹 추가
            </button>
            <button className="round-button back-green" onClick={() => fileInputRef.current?.click()}>
              와일드카드 불러오기
            </button>
          </div>
        </div>
      )}

      {/* 라이브러리 미선택 상태 (라이브러리는 있지만 선택 안 함) */}
      {!curPieceLibrary && libraryOptions.length > 0 && (
        <div className="flex flex-col items-center justify-center py-12 text-faint">
          <p className="text-sm">
            {wide ? '왼쪽 목록에서 조각그룹을 선택하세요' : '위 드롭다운에서 조각그룹을 선택하세요'}
          </p>
        </div>
      )}

      {/* 조각 이름 검색(2026-11-14 M4) — 개수 = 선택 그룹 안 보이는 수 / 전체. 검색 중엔 순서 드래그 잠금 */}
      {curPieceLibrary && curPieceLibrary.pieces.length > 0 && (
        <div className="mb-1">
          <ListSearchBar
            query={pieceQuery}
            onQueryChange={setPieceQuery}
            placeholder="조각 이름 검색"
            shown={shownPieces.length}
            total={curPieceLibrary.pieces.length}
          />
          {pieceSearching && <ListDragLockedHint className="mt-1" />}
        </div>
      )}

      {/* 조각 목록 */}
      {curPieceLibrary && (
        <div className="flex-1 overflow-auto">
          {shownPieces.map((piece) => (
            <PieceCell
              key={curPieceLibrary.name + ' ' + piece.name}
              piece={piece}
              name={curPieceLibrary.name}
              curPieceLibrary={curPieceLibrary}
              movePiece={movePiece}
              reorderLocked={pieceSearching}
              trashOnDelete={scope === 'local'}
              onReloadDB={reloadDB}
              onPieceContentChange={scope === 'global' ? () => globalPieceService.scheduleSave() : undefined}
            />
          ))}
          {pieceSearching && shownPieces.length === 0 && (
            <EmptyState className="py-6" data-list-no-hits="">
              검색 결과가 없습니다
            </EmptyState>
          )}
          <Tooltip content="조각 추가">
            <button
              className="py-2 px-8 rounded-xl back-lllgray"
              onClick={async () => {
                // 처음 값·자리·이름 규칙 = pieceLibraryOps(에이전트 piece_edit 의 add_piece 와 같은 함수)
                const name = await promptName({
                  title: '조각의 이름을 입력하세요',
                  ...pieceNameRules(curPieceLibrary.pieces),
                });
                if (!name) return;
                editPieceLibrary(
                  curSession,
                  curPieceLibrary,
                  (g) => UNDO_TEXT.pieceAdd(g, name),
                  () => {
                    appendPieceTo(curPieceLibrary!, Piece.fromJSON(newPieceJSON(name)));
                  },
                );
                reloadDB();
              }}
            >
              <FaPlus />
            </button>
          </Tooltip>
        </div>
      )}
    </div>
  );

  return (
    <ModalOverlay
      isOpen={true}
      onClose={onClose}
      title="프롬프트조각"
      // 모바일 = 90vw(옛 max-w-3xl 768 에 가까운 m 720 상한 — 휴대폰에서는 폭이 그대로)
      size={wide ? 'l' : 'm'}
      toolbar={wide && curSession ? actionButtons : undefined}
      aside={wide && curSession ? groupList : undefined}
    >
      {curSession && content}
    </ModalOverlay>
  );
});

export default PieceEditor;
