import { FaPen } from 'react-icons/fa';
import { ActionIcon } from './ActionIcon';
import Tooltip from './Tooltip';

// 실제 카드와 설명서가 공유하는 표시부. 예약·편집 처리는 호출자가 연결한다.
interface Actions {
  overlay?: boolean;
  guideTarget?: boolean;
  bookmarked?: boolean;
  onAdd: () => void;
  onRemove: () => void;
  onEdit: () => void;
  onBookmark: () => void;
}

export function SceneCardActions({
  overlay, guideTarget, bookmarked, onAdd, onRemove, onEdit, onBookmark,
}: Actions) {
  // PC 이미지 위의 네 버튼은 익숙한 고정색을 유지한다.
  const green = overlay ? 'bg-green-500 text-white' : 'back-green';
  const gray = overlay ? 'bg-gray-500 text-white' : 'back-gray';
  const orange = overlay ? 'bg-orange-500 text-white' : 'back-orange';
  const actions = [
    ['queue-add', '예약 추가', green, onAdd, 'scene-card-queue-add'],
    ['queue-remove', '예약 제거', gray, onRemove, undefined],
    ['edit', '씬 편집', orange, onEdit, 'scene-card-edit'],
    ['bookmark', '씬 북마크', bookmarked ? orange + ' scene-btn-on' : gray, onBookmark, undefined],
  ] as const;
  return (
    <>
      {actions.map(([icon, label, color, handle, target]) => (
        <Tooltip key={icon} content={label}>
          <button
            type="button"
            data-guide-target={guideTarget ? target : undefined}
            aria-pressed={icon === 'bookmark' ? !!bookmarked : undefined}
            className={`round-button scene-btn ${color}`}
            onClick={(event) => {
              event.stopPropagation();
              handle();
            }}
          >
            <ActionIcon id={icon} />
          </button>
        </Tooltip>
      ))}
    </>
  );
}

export function SceneQueueBadge({ count }: { count: number }) {
  return count > 0 ? (
    <span className="absolute left-2 top-2 z-20 bg-yellow-400 dark:bg-indigo-400 px-2 py-0.5 rounded-full text-sm font-bold text-white shadow">
      {count}
    </span>
  ) : null;
}

export function SceneQuickEdit({ hidden, guideTarget, onEdit }: { hidden?: boolean; guideTarget?: boolean; onEdit: () => void }) {
  return (
    <Tooltip content="중간 프롬프트 퀵 수정">
      <button
        type="button"
        data-guide-target={guideTarget ? 'scene-quick-edit' : undefined}
        className={`touch-hit absolute right-1 top-1 z-20 w-7 h-7 rounded-full bg-black/55 hover:bg-black/80 text-white clickable flex items-center justify-center transition-opacity duration-200${hidden ? ' opacity-0' : ''}`}
        onClick={(event) => {
          event.stopPropagation();
          onEdit();
        }}
      >
        <FaPen size={11} />
      </button>
    </Tooltip>
  );
}

export function SceneCardCaption({ name, count, bookmarked, aboveActions }: {
  name: string;
  count: string | number;
  aboveActions?: boolean;
  bookmarked?: boolean;
}) {
  return (
    <div className={`absolute bottom-0 left-0 right-0 z-[5] bg-gradient-to-t from-black/70 to-transparent px-2 pt-4 ${aboveActions ? 'pb-10' : 'pb-1.5'}`}>
      <div className="flex items-center text-sm text-white">
        <div className="truncate flex-1 font-medium drop-shadow">
          {bookmarked && (
            <ActionIcon id="bookmark" className="inline-block text-orange-500 mr-0.5 align-[-0.125em]" aria-label="북마크됨" />
          )}
          {name}
        </div>
        <div className="flex-none ml-1 text-white/80 drop-shadow">{count}</div>
      </div>
    </div>
  );
}
