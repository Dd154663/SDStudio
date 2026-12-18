import { appState } from '../AppService';
import { pieceGroupRevision } from '../agent/agentRevision';
import type { Piece } from '../types';
import type { FieldTarget } from './fieldJob';

export function pieceTarget(group: string, name: string, expected?: Piece): FieldTarget | undefined {
  const session = appState.curSession;
  const library = session?.library.get(group);
  if (!session || !library || library.name !== group) return;
  const matches = library.pieces.filter(p => p.name === name);
  const piece = matches[0];
  if (matches.length !== 1 || piece.multi || (expected && expected !== piece)) return;
  const revision = pieceGroupRevision(session, 'project', group, library);
  return {
    kind: 'fields', input: 'piece', session, name: '<' + group + '.' + name + '>',
    guide: '이 조각을 쓰는 다른 씬과 프리셋에도 반영됩니다.',
    fields: [{ key: 'prompt', label: '조각 본문', before: piece.prompt }],
    current: () => appState.curSession === session && session.library.get(group) === library &&
      library.pieces.includes(piece) && revision === pieceGroupRevision(session, 'project', group, library),
    refresh: () => appState.curSession === session ? pieceTarget(group, name) : undefined,
    request: ({ prompt }) => ({
      name: 'piece_edit',
      args: { ops: [{ op: 'edit_piece', group, name, text: prompt, revision }] },
    }),
  };
}
