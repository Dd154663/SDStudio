import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useContextMenu } from 'react-contexify';
import { FaQuestion } from 'react-icons/fa';
import { observer } from 'mobx-react-lite';
import { gameService, sessionService, backend, imageService } from '../models';
import { shuffleArray } from '../models/GameService';
import { isOutputImageFile } from '../models/imageFormats';
import { Scene, InpaintScene, ContextMenuType, Player } from '../models/types';
import { appState } from '../models/AppService';
import { recordRanking, recordRankingRound } from '../models/imageStateUndo';
import { UNDO_TEXT } from '../models/undoService';
import ShortcutCheatsheet from './ShortcutCheatsheet';
import Tooltip from './Tooltip';

interface TournamentProps {
  scene: Scene | InpaintScene;
  path: string;
}

const Tournament = observer(({ scene, path }: TournamentProps) => {
  const { curSession } = appState;
  const [images, setImages] = useState<string[]>([]);
  const [players, setPlayers] = useState<string[]>([]);
  const lock = useRef(false);
  const [finalRank, setFinalRank] = useState(-1);
  const showCheatsheet = appState.showTournamentCheatsheet;

  const nextMatchRef = useRef<() => void>(() => {});
  const resetRanksRef = useRef<() => void>(() => {});
  const playersRef = useRef<string[]>([]);
  const lockRef = useRef(lock);
  const { show } = useContextMenu({
    id: ContextMenuType.Image,
  });

  const isInputFocused = useCallback(() => {
    const el = document.activeElement;
    if (!el) return false;
    const tag = el.tagName.toLowerCase();
    if (tag === 'input' || tag === 'textarea') return true;
    if ((el as HTMLElement).isContentEditable) return true;
    return false;
  }, []);

  const loadRoundInitial = () => {
    const [finalizedRank, newRound] = gameService.nextRound(scene.game!);
    if (!scene.round) {
      scene.round = newRound;
      sessionUpdated();
    }
    if (newRound) {
      const round = scene.round!;
      setPlayers([
        round.players[round.curPlayer],
        round.players[round.curPlayer + 1],
      ]);
    }
    setFinalRank(finalizedRank);
  };
  const finalizeMatch = () => {
    let wins = 0;
    let loses = 0;
    const round = scene.round!;
    if (round.players.length % 2 === 1) {
      round.winMask[round.players.length - 1] = true;
    }
    for (let i = 0; i < round.players.length; i++) {
      if (round.winMask[i]) {
        wins++;
      } else {
        loses++;
      }
    }
    const cvt = new Map<string, Player>();
    for (const player of scene.game!) {
      cvt.set(player.path, player);
    }
    const roundRank = cvt.get(round.players[0])!.rank;
    const winRank = roundRank - loses;
    for (let i = 0; i < round.players.length; i++) {
      if (round.winMask[i]) {
        cvt.get(round.players[i])!.rank = winRank;
      }
    }
    if (winRank === 0) {
      appState.pushDialog({
        type: 'yes-only',
        text: '1위가 결정되었습니다. 여기서 멈춰도 됩니다.',
      });
    }
    gameUpdated();
  };
  const nextMatch = () => {
    if (lock.current) return;
    setPlayers([]);
    lock.current = true;
    const round = scene.round!;
    round.curPlayer += 2;
    if (round.curPlayer + 1 >= round.players.length) {
      // 되돌리기(2026-11-03 2차 P4, 사용자 결정 D5): 라운드 완료 = 1항목(이 라운드 시작 상태 ↔ 다음 라운드 첫 매치·확정 순위).
      // 매치별 진행(curPlayer·승패)과 화면 안 「실행취소」는 기록하지 않는다(기존 국소 동작). 본문은 동기로 바로 실행된다.
      const stage = getCurWinRank();
      void recordRankingRound(curSession, scene, UNDO_TEXT.rankingRound(scene.name, stage), () => {
        finalizeMatch();
        const [finalizedRank, newRound] = gameService.nextRound(scene.game!);
        if (newRound) {
          scene.round = newRound;
          setPlayers([newRound.players[0], newRound.players[1]]);
        }
        setFinalRank(finalizedRank);
      });
      sessionUpdated();
      lock.current = false;
      return;
    }
    setPlayers([
      round.players[round.curPlayer],
      round.players[round.curPlayer + 1],
    ]);
    sessionUpdated();
    lock.current = false;
  };
  const gameUpdated = () => {
    gameService.gameUpdated(curSession!, scene);
    sessionUpdated();
  };
  const sessionUpdated = () => {};

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (isInputFocused()) return;

      if (
        (e.key === 'h' || e.key === 'H') &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        !e.shiftKey
      ) {
        e.preventDefault();
        appState.showTournamentCheatsheet = !appState.showTournamentCheatsheet;
        return;
      }

      if (
        e.key === '/' &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        !e.shiftKey
      ) {
        e.preventDefault();
        resetRanksRef.current();
        return;
      }

      if (!playersRef.current.length || lockRef.current.current) return;

      if (e.ctrlKey || e.metaKey || e.altKey) return;

      const r = scene.round!;
      if (!r) return;

      if (e.key === 'a' || e.key === 'A' || e.key === ',') {
        e.preventDefault();
        r.winMask[r.curPlayer] = true;
        r.winMask[r.curPlayer + 1] = false;
        nextMatchRef.current();
      } else if (e.key === 'd' || e.key === 'D' || e.key === '.') {
        e.preventDefault();
        r.winMask[r.curPlayer] = false;
        r.winMask[r.curPlayer + 1] = true;
        nextMatchRef.current();
      } else if (
        e.key === 'w' ||
        e.key === 'W' ||
        e.key === 'k' ||
        e.key === 'K'
      ) {
        e.preventDefault();
        r.winMask[r.curPlayer] = true;
        r.winMask[r.curPlayer + 1] = true;
        nextMatchRef.current();
      } else if (
        e.key === 's' ||
        e.key === 'S' ||
        e.key === 'l' ||
        e.key === 'L'
      ) {
        e.preventDefault();
        r.winMask[r.curPlayer] = false;
        r.winMask[r.curPlayer + 1] = false;
        nextMatchRef.current();
      } else if (e.key === 'r' || e.key === 'R') {
        e.preventDefault();
        resetRanksRef.current();
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [isInputFocused, scene]);

  // 되돌리기·다시 실행이 이 씬의 순위를 되살리면(GameService.applyRanking) 화면의 대진을 다시 맞춘다(U3a).
  // 되살린 round 가 없으면 열 때와 같이 다음 대진을 새로 뽑는다. 라운드 완료 항목(2차 P4)도 같은 경로 — 되살린 round 는
  // 첫 매치(curPlayer 0)라 loadRoundInitial 이 그 round 의 첫 대진을 띄우고, 확정 순위(마지막 라운드)면 「모든 순위가 확정」.
  useEffect(() => {
    const onRestored = (e: Event) => {
      if ((e as CustomEvent).detail?.scene !== scene) return;
      lock.current = false;
      setPlayers([]);
      setImages([]);
      setFinalRank(-1);
      if (scene.game) loadRoundInitial();
    };
    gameService.addEventListener('ranking-restored', onRestored);
    return () => gameService.removeEventListener('ranking-restored', onRestored);
  }, [scene]);

  useEffect(() => {
    setPlayers([]);
    setImages([]);
    setFinalRank(-1);
    (async () => {
      try {
        if (!scene.game) {
          scene.game = await gameService.createGame(path);
        }
        let files = await backend.listFiles(path);
        files = files.filter(isOutputImageFile);
        if (scene.game!.length !== files.length) {
          appState.pushDialog({
            type: 'yes-only',
            text: '새로운 이미지가 추가되었습니다. 순위를 초기화 해주세요.',
          });
        }
        loadRoundInitial();
      } catch (e: any) {
        appState.pushMessage(`Error: ${e.message}`);
      }
    })();
  }, [scene]);
  useEffect(() => {
    const round = scene.round!;
    if (players.length) {
      (async () => {
        try {
          const p0 = (await imageService.fetchImage(
            `${imageService.getOutputDir(curSession!, scene)}/${players[0]}`,
          ))!;
          const p1 = (await imageService.fetchImage(
            `${imageService.getOutputDir(curSession!, scene)}/${players[1]}`,
          ))!;
          setImages([p0, p1]);
        } catch (e: any) {
          appState.pushMessage(`Image load error: ${e.message}`);
          setImages([]);
        }
      })();
    } else if (scene.game && scene.game.length && players.length === 0) {
      const first = scene.game.find((p) => p.rank === 0);
      if (first) {
        (async () => {
          try {
            const p0 = (await imageService.fetchImage(
              `${imageService.getOutputDir(curSession!, scene)}/${first.path}`,
            ))!;
            setImages([p0]);
          } catch (e: any) {
            appState.pushMessage(`Image load error: ${e.message}`);
            setImages([]);
          }
        })();
      } else {
        setImages([]);
      }
    } else {
      setImages([]);
    }
  }, [players]);
  const resetRanks = () => {
    appState.pushDialog({
      type: 'confirm',
      danger: true,
      text: '정말로 순위를 초기화하시겠습니까?',
      callback: async () => {
        setPlayers([]);
        setFinalRank(-1);
        try {
          // 되돌리기 기록(U3a): game·round 깊은 사본 — 되돌림은 지금 있는 파일의 참가자만 남겨 새 객체로 복원
          await recordRanking(curSession, scene, UNDO_TEXT.rankingReset(scene.name), async () => {
            scene.game = await gameService.createGame(path);
            scene.round = undefined;
            loadRoundInitial();
          });
        } catch (e: any) {
          appState.pushMessage(`Error: ${e.message}`);
        }
      },
    });
  };
  const reroll = () => {
    if (!players.length) return;
    const round = scene.round!;
    if (round.players.length <= 1) {
      return;
    }
    // 되돌리기 기록(U3a) — 제자리 수정이라 저장 반응이 없던 경로(E5)도 되돌림은 새 round 객체로 복원된다
    void recordRanking(curSession, scene, UNDO_TEXT.rankingReroll(scene.name), () => {
      const items = round.players.slice(round.curPlayer);
      shuffleArray(items);
      round.players = round.players.slice(0, round.curPlayer).concat(items);
    });
    setPlayers([
      round.players[round.curPlayer],
      round.players[round.curPlayer + 1],
    ]);
    sessionUpdated();
  };
  const getCurWinRank = () => {
    const round = scene.round!;
    if (round.players.length === 2) {
      return '결승전';
    }
    if (round.players.length <= 5) {
      return '준결승전';
    }
    return `${Math.floor(round.players.length / 2)}강`;
  };
  const showFolder = async () => {
    await backend.showFile(path);
  };
  const round = scene.round!;

  nextMatchRef.current = nextMatch;
  resetRanksRef.current = resetRanks;
  playersRef.current = players;

  return (
    <div className="flex flex-col w-full h-full">
      <div className="p-2 md:p-4 flex flex-none gap-2 items-center text-default">
        {players.length ? (
          <span className="font-bold text-xl">
            {finalRank + 1}
위 결정 이상형 월드컵{getCurWinRank()}
{' '}
(
{Math.floor(round.curPlayer / 2) + 1}
/
{Math.floor(round.players.length / 2)}
)
</span>
        ) : (
          <span className="font-bold text-xl">모든 순위가 확정되었습니다</span>
        )}
        <div className="flex-1" />
        <Tooltip content="단축키 도움말 (H)">
          <button
            className="text-default opacity-50 hover:opacity-100 transition-opacity cursor-pointer flex items-center gap-1"
            onClick={() => {
              appState.showTournamentCheatsheet = !appState.showTournamentCheatsheet;
            }}
          >
            <FaQuestion size={14} />
            <span className="text-xs hidden lg:inline">H</span>
          </button>
        </Tooltip>
      </div>
      <div className="px-2 pb-2 md:px-4 md:pb-4 flex flex-none gap-2 w-full border-b line-color flex-wrap">
        <button className="round-button back-sky" onClick={showFolder}>
          결과 폴더 열기
        </button>
        <button className="round-button back-red" onClick={resetRanks}>
          순위 초기화
        </button>
        <button
          onClick={() => {
            if (players.length && !lock.current && round.curPlayer !== 0) {
              setPlayers([]);
              round.curPlayer -= 2;
              setPlayers([
                round.players[round.curPlayer],
                round.players[round.curPlayer + 1],
              ]);
            }
          }}
          className="round-button back-gray"
        >
          실행취소
        </button>
        <button className="round-button back-orange" onClick={reroll}>
          대진 리롤
        </button>
        <button
          className="round-button back-orange"
          onClick={() => {
            if (players.length && !lock.current) {
              round.winMask[round.curPlayer] = false;
              round.winMask[round.curPlayer + 1] = false;
              nextMatch();
            }
          }}
        >
          둘 다 패배 처리
        </button>
        <button
          className="round-button back-orange"
          onClick={() => {
            if (players.length && !lock.current) {
              round.winMask[round.curPlayer] = true;
              round.winMask[round.curPlayer + 1] = true;
              nextMatch();
            }
          }}
        >
          둘 다 승리 처리
        </button>
      </div>
      <div className="flex-1 w-full overflow-hidden">
        {!!(players.length && images.length) && (
          <div className="flex h-full w-full overflow-hidden flex-col md:flex-row">
            <div className="flex-1 justify-center items-center flex overflow-hidden">
              <img
                draggable={false}
                onClick={() => {
                  if (!lock.current) {
                    round.winMask[round.curPlayer] = true;
                    round.winMask[round.curPlayer + 1] = false;
                    nextMatch();
                  }
                }}
                className="active:brightness-90 hover:brightness-95 cursor-pointer imageSmall "
                src={images[0]}
                onContextMenu={(e) => {
                  show({
                    event: e,
                    props: {
                      ctx: {
                        type: 'image',
                        path: `${imageService.getOutputDir(
                          curSession!,
                          scene,
                        )}/${players[0]}`,
                      },
                    },
                  });
                }}
              />
            </div>
            <div className="bg-gray-300 dark:bg-slate-700 h-px w-full md:w-px md:h-full flex-none" />
            <div className="flex-1 justify-center items-center flex overflow-hidden">
              <img
                draggable={false}
                onClick={() => {
                  if (!lock.current) {
                    round.winMask[round.curPlayer] = false;
                    round.winMask[round.curPlayer + 1] = true;
                    nextMatch();
                  }
                }}
                className="active:brightness-90 hover:brightness-95 cursor-pointer imageSmall"
                src={images[1]}
                onContextMenu={(e) => {
                  show({
                    event: e,
                    props: {
                      ctx: {
                        type: 'image',
                        path: `${imageService.getOutputDir(
                          curSession!,
                          scene,
                        )}/${players[1]}`,
                      },
                    },
                  });
                }}
              />
            </div>
          </div>
        )}
        {!!(
          scene.game &&
          scene.game.length &&
          players.length === 0 &&
          images.length
        ) && (
          <div className="h-full w-full">
            <img className="imageSmall" src={images[0]} draggable={false} />
          </div>
        )}
      </div>
      {showCheatsheet && (
        <ShortcutCheatsheet
          scope="tournament"
          onClose={() => {
            appState.showTournamentCheatsheet = false;
          }}
        />
      )}
    </div>
  );
});

export default Tournament;
