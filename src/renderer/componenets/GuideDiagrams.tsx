// 문서형 가이드 이미지형 안내(테마 자동 대응 도식 + 캡처 이미지 확대 뷰어).
// 모든 색상은 기존 --c-* 시맨틱 토큰을 사용해 라이트·다크·트루다크·커스텀 테마를 자동 추종한다.
import { type PointerEvent, useEffect, useRef, useState } from 'react';
import { FaChevronDown, FaChevronRight, FaDownload, FaExpandAlt, FaPen, FaPlay, FaStop, FaTimes, FaToggleOff, FaToggleOn, FaUserAlt } from 'react-icons/fa';
import { backStackService } from '../models/BackStackService';
import { GUIDE_DOC_STYLE as S, GuideDiagramId } from '../models/guideDocSpec';
import { OVERLAY_CLOSE_BUTTON_CLASS, OVERLAY_CLOSE_ICON_SIZE } from './ModalOverlay';
import { SAMPLE_COUNT_MIN, SAMPLE_COUNT_MAX, parseSampleCount } from '../models/sampleCount';
import { platform } from '../models/platform';
import { GUIDE_SCENE_PROMPT as samplePrompt } from '../models/guideInteractive';
import sceneSample from '../assets/guideScene.png';
import { ActionIcon } from './ActionIcon';
import { MINI_DEMO_COLLAPSE, MINI_DEMO_COMPONENTS, MINI_DEMO_HINTS } from './GuideMiniDemos';
import {
  ADVANCED_DEMO_COLLAPSE,
  ADVANCED_DEMO_COMPONENTS,
  ADVANCED_DEMO_HINTS,
} from './GuideAdvancedDemos';
import { SceneCardActions, SceneCardCaption, SceneQueueBadge, SceneQuickEdit } from './SceneCardParts';

export type { GuideDiagramId };

const scenes = [
  { name: '미소', combinations: 1 },
  { name: '인사', combinations: 2 },
];
const quickName = '퀵 생성';

const layers = [
  { name: '상위 프롬프트', scope: '사전 세팅 공통', tone: 'border-[var(--c-sky-bg)] dark:border-[var(--c-sky-fg)]' },
  { name: '추가 프롬프트', scope: '프로젝트 공통', tone: 'border-[var(--c-green-bg)] dark:border-[var(--c-green-fg)]' },
  { name: '중간 프롬프트', scope: '현재 씬 전용', tone: 'border-[var(--c-orange-bg)] dark:border-[var(--c-orange-fg)]' },
  { name: '하위 프롬프트', scope: '사전 세팅 공통', tone: 'border-[var(--c-purple-bg)] dark:border-[var(--c-purple-fg)]' },
];

function PromptLayersDiagram() {
  const [scene, setScene] = useState(0);
  // 기본 조립 예제 전용. 공통 세 칸 뒤에 두 씬의 중간 프롬프트를 보관한다.
  const [fields, setFields] = useState(['1girl, remilia scarlet', 'garden, sunlight', 'best quality',
    'smile, looking at viewer', 'waving, open mouth']);
  const [active, setActive] = useState(2);
  const inputs = [0, 1, 3 + scene, 2];
  const parts = inputs.map((field, index) => ({
    index, value: fields[field].split(',').map(s => s.trim()).filter(Boolean).join(', '),
  })).filter(part => part.value);
  return (
    <div className="space-y-4 text-sm text-default">
      <div className={S.tabList}>
        {scenes.map(({ name }, index) => (
          <button key={name} type="button" aria-pressed={scene === index}
            className={S.tabButtonBase + ' ' + (scene === index ? S.tabButtonActive : S.tabButtonIdle)}
            onClick={() => { setScene(index); setActive(2); }}>
            씬 {index + 1} · {name}
          </button>
        ))}
      </div>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,240px),1fr))] gap-3">
        {layers.map(({ name, scope, tone }, i) => (
          <label key={name} className="block min-w-0">
            <span className="flex items-center gap-x-2 gap-y-1 flex-wrap mb-1">
              <strong className={'border-l-[3px] pl-2 ' + tone}>{name}</strong>
              <span className="text-xs text-muted">{scope}</span>
            </span>
            <textarea aria-label={name} rows={2} spellCheck={false}
              className={'block w-full resize-y p-2 rounded-md border bg-[var(--c-surface)] text-default ' +
                (active === i ? 'border-[var(--c-link)]' : 'line-color')}
              value={fields[inputs[i]]} onFocus={() => setActive(i)}
              onChange={e => setFields(fields.map((v, j) => j === inputs[i] ? e.target.value : v))} />
          </label>
        ))}
      </div>
      <div className="border-t line-color pt-3">
        <div className="font-semibold mb-2">최종 프롬프트 · {scenes[scene].name}</div>
        <output className="block text-sub leading-8 [overflow-wrap:anywhere]">
          {parts.length === 0 && '—'}
          {parts.map(({ index, value }, i) => (
            <span key={index}>
              {i > 0 && ', '}
              <span className={`border-b-2 pb-0.5 ${layers[index].tone} ${active === index ? 'text-link font-semibold' : ''}`}>{value}</span>
            </span>
          ))}
        </output>
      </div>
    </div>
  );
}

const sampleName = '사진 찍기';

function SceneCardAnatomyDiagram() {
  const [queued, setQueued] = useState(1);
  const legend = [
    { icon: queued, name: '예약 수 배지', desc: '이 씬에 대기 중인 장수입니다. 생성 전 1인지 확인하세요.' },
    { icon: <FaPen />, name: '위쪽 연필 (퀵 수정)', desc: '중간 프롬프트만 빠르게 고칩니다. 생성 버튼은 없습니다.' },
    { icon: <FaExpandAlt />, name: '카드 본문', desc: '클릭·탭하면 이 씬의 생성 결과 목록이 열립니다.' },
    {
      icon: <ActionIcon id="queue-add" />,
      name: '하단 버튼 줄',
      desc: (
        <span className="inline-flex flex-wrap gap-x-3">
          <span><ActionIcon id="queue-add" className="inline" /> 예약 추가</span>
          <span><ActionIcon id="queue-remove" className="inline" /> 예약 제거</span>
          <span><ActionIcon id="edit" className="inline" /> 씬 편집</span>
          <span><ActionIcon id="bookmark" className="inline" /> 씬 북마크</span>
        </span>
      ),
    },
  ];
  const [bookmarked, setBookmarked] = useState(false);
  const [name, setName] = useState(sampleName);
  const [prompt, setPrompt] = useState(samplePrompt);
  const [panel, setPanel] = useState<'quick' | 'edit' | 'result' | null>(null);
  const [active, setActive] = useState('');
  const mobile = platform.isMobile;
  const feedback = (text: string) => {
    setPanel(null);
    setActive(text);
  };
  const actions = (
    <SceneCardActions
      overlay={!mobile}
      bookmarked={bookmarked}
      onAdd={() => { setQueued(queued + 1); feedback('예약 추가'); }}
      onRemove={() => { setQueued(0); feedback('예약 제거'); }}
      onBookmark={() => {
        setBookmarked(!bookmarked);
        feedback(bookmarked ? '북마크 해제' : '북마크 설정');
      }}
      onEdit={() => setPanel('edit')}
    />
  );
  const sceneName = name.trim() || sampleName;
  return (
    <div className="text-default">
      <div className="mb-3 flex items-center justify-between gap-2 text-xs">
        <span className="text-sub"><strong className="text-link">체험</strong> · 실제 예약 없음</span>
        <button type="button" className="btn-ghost rounded-full px-2 py-1" onClick={() => {
          setQueued(1);
          setBookmarked(false);
          setName(sampleName);
          setPrompt(samplePrompt);
          feedback('');
        }}>초기화</button>
      </div>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,230px),1fr))] items-center gap-4">
        <div className="mx-auto w-full max-w-[208px] min-w-0">
          <div className="relative z-0 rounded-lg p-1 border-2 line-color bg-[var(--c-surface-2)] select-none">
            <div className={`relative rounded-md overflow-hidden ${mobile ? 'aspect-square' : 'aspect-[3/4]'}`}>
              <button type="button" className="block w-full h-full" aria-label="생성 결과 목록"
                onClick={() => setPanel('result')}>
                <img src={sceneSample} alt="" draggable={false} className="w-full h-full object-cover object-top" />
              </button>
              <SceneQueueBadge count={queued} />
              <SceneQuickEdit onEdit={() => setPanel('quick')} />
              <div className="pointer-events-none">
                <SceneCardCaption name={sceneName} count={1} bookmarked={bookmarked} aboveActions={!mobile} />
              </div>
            </div>
            <div className={mobile
              ? 'scene-btn-row w-full flex justify-center items-center gap-1 p-1'
              : 'absolute bottom-0 inset-x-0 flex justify-center items-center gap-1.5 z-20 py-2'}>
              {actions}
            </div>
          </div>
          <div role="status" className="mt-2 text-center text-xs text-sub">
            {panel ? '' : active && <span className="text-link">{active} · </span>}예약 {queued}장
          </div>
        </div>
        <div className="min-w-0 [overflow-wrap:anywhere]">
          {panel ? (
            <div className="space-y-3 text-sm">
              <div className="font-bold">{panel === 'quick' ? '중간 프롬프트 퀵 수정' : panel === 'edit' ? '씬 편집' : '생성 결과 목록'}</div>
              {panel === 'result' ? (
                <div className="space-y-2">
                  <img src={sceneSample} alt={sceneName} className="w-24 rounded-md" />
                  <div className="text-sub">{sceneName} · 1장</div>
                </div>
              ) : (
                <>
                  {panel === 'edit' && (
                    <label className="block">씬 이름
                      <input className="mt-1 block w-full rounded-md border line-color bg-[var(--c-surface)] p-2 text-default"
                        value={name} onChange={(e) => setName(e.target.value)} />
                    </label>
                  )}
                  <label className="block">중간 프롬프트
                    <textarea rows={3} className="mt-1 block w-full rounded-md border line-color bg-[var(--c-surface)] p-2 text-default"
                      value={prompt} onChange={(e) => setPrompt(e.target.value)} />
                  </label>
                </>
              )}
              <button type="button" className="btn-neutral rounded-full px-4 py-1.5 text-default" onClick={() => feedback('')}>닫기</button>
            </div>
          ) : (
            <ol className="space-y-3 text-[13px] leading-6 text-sub">
              {legend.map((item) => (
                <li key={item.name} className="flex items-start gap-2.5">
                  <span className="flex-none w-6 h-6 rounded-full bg-[var(--c-selected-bg)] text-link grid place-items-center text-xs" aria-hidden="true">
                    {item.icon}
                  </span>
                  <div>
                    <strong className="font-bold dark:font-semibold text-default">{item.name}</strong>
                    <span className="text-muted mx-1.5">·</span>
                    {item.desc}
                  </div>
                </li>
              ))}
            </ol>
          )}
        </div>
      </div>
    </div>
  );
}

function GuideCount({ label, value, change }: {
  label: string; value: number; change: (count: number) => void;
}) {
  return (
    <label className="inline-flex items-center gap-1 text-sub">
      {label}
      <input type="number" min={SAMPLE_COUNT_MIN} max={SAMPLE_COUNT_MAX}
        value={value} onChange={e => change(parseSampleCount(e.target.value))}
        className="w-14 p-1 h-8 text-center gray-input" />
    </label>
  );
}

// 화면의 버튼은 실제 큐에 연결하지 않는다. 한 항목은 같은 씬에서 예약한 한 묶음이다.
function RunButtonsMapDiagram() {
  const [mode, setMode] = useState('하단 생성');
  const [count, setCount] = useState(1);
  const [quickCount, setQuickCount] = useState(1);
  const [selected, setSelected] = useState<string[]>([]);
  const [jobs, setJobs] = useState(() => scenes.map(({ name, combinations }) => ({ name, left: combinations })));
  const [running, setRunning] = useState(false);
  const [done, setDone] = useState(0);
  const [notice, setNotice] = useState('');
  const pending = jobs.reduce((n, job) => n + job.left, 0);
  const quick = mode === quickName;
  const edit = mode === '씬 편집';
  const stopping = running && (!quick || jobs.some(j => j.name === quickName));
  const current = jobs[0];
  const batch = scenes.filter(s => !selected.length || selected.includes(s.name));

  useEffect(() => {
    if (!running) return;
    if (!current) {
      setRunning(false);
      setNotice('생성 완료');
      return;
    }
    const timer = window.setTimeout(() => {
      setJobs(([first, ...rest]) => !first || first.left === 1 ? rest : [{ ...first, left: first.left - 1 }, ...rest]);
      setDone(n => n + 1);
    }, 2500);
    return () => window.clearTimeout(timer);
  }, [running, current]);

  const reserve = (items: typeof scenes) => {
    const additions = items.map(s => ({ name: s.name, left: count * s.combinations }));
    setJobs(previous => previous.concat(additions));
    setNotice(`+${additions.reduce((n, j) => n + j.left, 0)}장 예약`);
  };
  const toggle = () => {
    if (stopping) {
      if (edit) setJobs([]);
      if (quick) setJobs(previous => previous.filter(j => j.name !== quickName));
      setRunning(false);
      setNotice(edit ? '전체 예약 제거' : quick ? '퀵 예약 제거' : '남은 예약 유지');
      return;
    }
    if (edit || quick) {
      const job = quick ? { name: quickName, left: quickCount } : { name: scenes[0].name, left: 1 };
      setJobs(previous => [...previous, job]);
    } else if (!pending) {
      setNotice('예약된 작업이 없습니다.');
      return;
    }
    setNotice('');
    setRunning(true);
  };

  return (
    <div className="space-y-3 text-sm">
      <div className={S.tabList}>
        {['하단 생성', '씬 편집', quickName].map(tab => (
          <button type="button" key={tab} aria-pressed={mode === tab}
            className={S.tabButtonBase + ' ' + (tab === mode ? S.tabButtonActive : S.tabButtonIdle)}
            onClick={() => { setMode(tab); setNotice(''); }}>{tab}</button>
        ))}
      </div>
      {!edit && !quick && (
        <div className="space-y-2">
          {scenes.map(s => (
            <div key={s.name} className="flex items-center gap-2 flex-wrap">
              <label className="inline-flex items-center gap-2 grow py-1">
                <input type="checkbox" checked={selected.includes(s.name)}
                  onChange={e => setSelected(e.target.checked ? [...selected, s.name] : selected.filter(n => n !== s.name))} />
                {s.name} <span className="text-xs text-muted">조합 {s.combinations}종</span>
              </label>
              <button type="button" className="round-button back-green h-8 px-3" aria-label={s.name + ' 예약 추가'}
                onClick={() => reserve([s])}><ActionIcon id="queue-add" /></button>
            </div>
          ))}
        </div>
      )}
      <div className="flex gap-2 items-center flex-wrap rounded-lg bg-[var(--c-surface-2)] p-2">
        {quick ? (
          <GuideCount label="장수" value={quickCount} change={setQuickCount} />
        ) : edit ? (
          <span className="text-sub">미소 · 첫 조합 1장</span>
        ) : (
          <>
            <GuideCount label="개수" value={count} change={setCount} />
            <button type="button" className="round-button back-sky gap-1 px-2 h-8" onClick={() => reserve(batch)}>
              <ActionIcon id="queue-add" size={18} />{selected.length ? '선택 예약' : '일괄 예약'}
            </button>
            <button type="button" aria-label="모든 예약 제거" title="모든 예약 제거"
              className="round-button back-gray px-2 h-8"
              onClick={() => { setJobs([]); setRunning(false); setNotice('전체 예약 제거'); }}>
              <ActionIcon id="queue-remove" size={18} />
            </button>
          </>
        )}
        <button type="button" onClick={toggle}
          className={'round-button ml-auto px-3 gap-2 h-8 ' +
            (quick ? (stopping ? 'back-gray' : 'back-sky') : (running ? 'back-red' : 'back-green'))}>
          {!quick && (running ? <FaStop size={15} /> : <FaPlay size={15} />)}
          {stopping ? (quick ? '취소' : '중지') : edit || quick ? '생성' : '생성 시작'}
        </button>
      </div>
      <div className="flex flex-wrap gap-2 items-center text-xs text-sub" role="status">
        <strong className="text-default">대기열 {pending}장</strong>
        <span>완료 {done}장</span>
        <span className="text-link ml-auto">{running ? '생성 중' : notice}</span>
      </div>
      <div className="max-h-40 overflow-y-auto">
        {jobs.map((job, i) => (
          <div key={i} className="flex gap-2 py-2 items-center text-sub text-xs">
            <span className="text-muted tabular-nums">{i + 1}</span>
            <span className="grow">{job.name}</span>
            {running && i === 0 ? <strong className="text-link">생성 중</strong> : '대기'}
            <span>{job.left}장</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function ResultFlowDiagram() {
  const [step, setStep] = useState(0);
  const [favorite, setFavorite] = useState(false);
  const [saved, setSaved] = useState(false);
  const [zoomed, setZoomed] = useState(false);
  const steps = ['씬 카드 본문', '결과 목록', '크게 보기'];
  return (
    <div className="space-y-3 text-sm text-default">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        {steps.map((label, index) => (
          <button key={label} type="button" disabled={index >= step} onClick={() => setStep(index)}
            aria-current={index === step ? 'step' : undefined}
            className={'py-1 ' + (index === step ? 'font-bold text-link' : index < step ? 'underline' : 'text-muted')}>
            {index + 1}. {label}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-center justify-center gap-4 rounded-lg bg-[var(--c-surface-2)] p-3">
        {step === 0 ? (
          <button type="button" className={'relative overflow-hidden rounded-md max-w-full w-40 ' +
            (platform.isMobile ? 'aspect-square' : 'aspect-[3/4]')}
            aria-label="생성 결과 목록 열기" onClick={() => setStep(1)}>
            <img src={sceneSample} alt="" className="h-full w-full object-cover object-top" />
            <SceneCardCaption name={sampleName} count={1} />
          </button>
        ) : (
          <button type="button" aria-label={step === 1 ? '크게 보기' : '이미지 확대'}
            onClick={() => step === 1 ? setStep(2) : setZoomed(true)}
            className={'relative max-w-full overflow-hidden rounded-md border-2 ' +
              (favorite ? 'border-[var(--c-yellow-bg)] ' : 'line-color ') +
              (step === 1 ? 'w-28' : 'w-48 cursor-zoom-in')}>
            <img src={sceneSample} alt={sampleName} className="block w-full" />
            {favorite && <ActionIcon id="favorite" className="absolute top-2 left-2 bg-[var(--c-surface)] rounded-full p-1 w-6 h-6 text-[var(--c-yellow-bg)] dark:text-[var(--c-yellow-fg)]" />}
          </button>
        )}
        <div className="space-y-2 min-w-0">
          <div className="font-semibold">{sampleName} · 1장</div>
          {step === 0 ? <span className="text-sub">카드 본문 → 결과 목록</span> : (
            <>
              <div className="flex flex-wrap gap-2">
                <button type="button" aria-pressed={favorite} onClick={() => setFavorite(!favorite)}
                  className={'round-button ' + (favorite ? 'back-yellow toggle-on' : 'back-gray')}>
                  <ActionIcon id="favorite" className="mr-1" />즐겨찾기
                </button>
                {step === 2 && (
                  <button type="button" className="round-button back-green" onClick={() => setSaved(true)}>
                    <FaDownload className="mr-1" />{platform.isMobile ? '파일 다운로드' : '다운로드'}
                  </button>
                )}
              </div>
              <div role="status" className="text-xs text-sub">
                {step === 1 ? '썸네일 → 크게 보기' : saved ? '다운로드 체험 완료 · 저장된 파일 없음' : '이미지 확대 · 다운로드'}
              </div>
              <button type="button" className="btn-ghost rounded px-2 py-1 text-sub" onClick={() => setStep(step - 1)}>
                ← {steps[step - 1]}
              </button>
            </>
          )}
        </div>
      </div>
      {zoomed && <GuideZoom src={sceneSample} alt={sampleName} close={() => setZoomed(false)} />}
      <p className="text-[12px] text-muted text-center">
        퀵 생성 결과는 <strong>퀵 생성</strong> 탭에, I2I·인페인트 결과는 <strong>이미지변형</strong> 탭에 따로 저장됩니다.
      </p>
    </div>
  );
}

const appearance = 'short hair, black hair, blue eyes, yellow hoodie';
const practiceInput = 'block mt-1 w-full rounded-md p-2 border line-color bg-[var(--c-surface)] text-default resize-y';

function PracticeToggle({ enabled, toggle }: { enabled: boolean; toggle: () => void }) {
  return (
    <button type="button" aria-pressed={enabled} onClick={toggle}
      className={`round-button h-8 px-4 ${enabled ? 'back-sky' : 'back-gray'}`}>
      {enabled ? <FaToggleOn className="mr-1" /> : <FaToggleOff className="mr-1" />}
      {enabled ? '활성화됨' : '비활성화됨'}
    </button>
  );
}

function PracticePreview({ rows }: { rows: [string, string][] }) {
  return (
    <output className="block border-t line-color pt-3 space-y-2 text-sub [overflow-wrap:anywhere]">
      {rows.map(([name, value]) => (
        <span key={name} className="block">
          <strong className="block text-default">{name}</strong>
          {value || '—'}
        </span>
      ))}
    </output>
  );
}

function StylePractice() {
  const [copy, setCopy] = useState(true);
  const [tags, setTags] = useState('watercolor');
  return (
    <>
      <div className="flex flex-wrap gap-2">
        {['원본', '수채화 화풍'].map((name, i) => (
          <button key={name} type="button" aria-pressed={copy === !!i}
            className={`round-button h-8 px-3 ${copy === !!i ? 'back-sky' : 'back-gray'}`}
            onClick={() => setCopy(!!i)}>{name}</button>
        ))}
      </div>
      <label className="block">복사본 · 화풍 태그
        <input className={practiceInput} disabled={!copy} value={tags} onChange={e => setTags(e.target.value)} />
      </label>
      <PracticePreview rows={[['최종 프롬프트', ['1girl, solo', appearance, copy && tags.trim(), samplePrompt].filter(Boolean).join(', ')]]} />
    </>
  );
}

function PiecePractice() {
  const [tags, setTags] = useState('looking at viewer, smile, waving');
  return (
    <>
      <label className="block">로컬 조각 · {'<인사.반가워>'}
        <textarea className={practiceInput} rows={2} value={tags} onChange={e => setTags(e.target.value)} />
      </label>
      <PracticePreview rows={[
        ['첫인사', tags.trim()],
        ['공원 인사', ['park', tags.trim()].filter(Boolean).join(', ')],
      ]} />
    </>
  );
}

function CharacterPractice() {
  const [tags, setTags] = useState([appearance + ', smile', 'long hair, brown hair, white shirt, expressionless']);
  const [enabled, setEnabled] = useState([true, true]);
  const rows: [string, string][] = [['공통 프롬프트', '2girls, upper body, watercolor, park']];
  tags.forEach((value, i) => {
    if (enabled[i] && value.trim()) rows.push(['캐릭터 ' + (i + 1), value.trim()]);
  });
  return (
    <>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,240px),1fr))] gap-3">
        {tags.map((value, i) => (
          <div key={i} className="min-w-0">
            <div className="flex flex-wrap justify-between items-center gap-1">
              <strong>캐릭터 {i + 1}</strong>
              <PracticeToggle enabled={enabled[i]} toggle={() => setEnabled(enabled.map((v, j) => i === j ? !v : v))} />
            </div>
            <textarea className={practiceInput} rows={3} aria-label={`캐릭터 ${i + 1} 프롬프트`}
              value={value} onChange={e => setTags(tags.map((v, j) => i === j ? e.target.value : v))} />
          </div>
        ))}
      </div>
      <PracticePreview rows={rows} />
    </>
  );
}

function PresetPractice() {
  const [applied, setApplied] = useState(false);
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <strong>로컬 · 노란 후드</strong>
        <button type="button" className={`round-button h-8 px-3 ${applied ? 'back-gray' : 'back-green'}`}
          onClick={() => setApplied(!applied)}>
          {applied ? <FaTimes className="mr-1" /> : <FaUserAlt className="mr-1" />}
          {applied ? '해제' : '캐릭터 프롬프트 적용'}
        </button>
      </div>
      <PracticePreview rows={[
        ['공통 프롬프트', '1girl, solo, upper body'],
        ['캐릭터 프롬프트', applied ? appearance : '—'],
        ['씬 · 첫인사', 'smile, waving'],
        ['씬 · 공원 인사', 'park, smile, v sign'],
      ]} />
    </>
  );
}

function ReferencePractice() {
  const [enabled, setEnabled] = useState(true);
  return (
    <div className="flex flex-wrap items-center gap-3">
      <img src={sceneSample} alt="캐릭터 레퍼런스 예제" className={`rounded-lg w-24 max-w-full ${enabled ? '' : 'opacity-50'}`} />
      <div className="space-y-2">
        <strong className="block">캐릭터 레퍼런스</strong>
        <PracticeToggle enabled={enabled} toggle={() => setEnabled(!enabled)} />
        <output className="block text-sub">{enabled ? 1 : 0}/1 활성화</output>
      </div>
    </div>
  );
}

function ComboPractice() {
  const [off, setOff] = useState<string[]>([]);
  const [count, setCount] = useState(2);
  const backgrounds = ['classroom', 'park'];
  const faces = ['smile', 'expressionless', 'surprised'];
  const enabled = (tag: string) => !off.includes(tag);
  const combos = backgrounds.filter(enabled).flatMap(bg => faces.filter(enabled).map(face => bg + ', ' + face));
  return (
    <>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,200px),1fr))] gap-3">
        {[backgrounds, faces].map((tags, i) => (
          <fieldset key={i} className="min-w-0 space-y-1">
            <legend className="font-semibold mb-1">{i ? '표정' : '배경'}</legend>
            {tags.map(tag => (
              <label key={tag} className="flex items-center gap-2 rounded-md py-2 px-3 bg-[var(--c-surface)] border line-color cursor-pointer">
                <input type="checkbox" checked={enabled(tag)}
                  onChange={() => setOff(enabled(tag) ? [...off, tag] : off.filter(t => t !== tag))} />
                <span className={enabled(tag) ? 'text-default' : 'line-through text-muted'}>{tag}</span>
              </label>
            ))}
          </fieldset>
        ))}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <GuideCount label="생성 개수" value={count} change={setCount} />
        <output className="font-semibold text-link">{combos.length}종 × {count}장 = {combos.length * count}장</output>
      </div>
      <div className="border-t line-color pt-2 text-sub">
        <strong>조합 미리보기</strong>
        {combos.map((s, i) => <div key={s}>{i + 1}. {s}</div>)}
        {!combos.length && <p>각 열에서 한 칸 이상 활성화하세요.</p>}
      </div>
    </>
  );
}

function VariationPractice() {
  const [strength, setStrength] = useState(0.4);
  const [prompt, setPrompt] = useState('park, daytime, smile');
  return (
    <div className="flex flex-wrap gap-3 items-center">
      <img src={sceneSample} alt="예제 원본" className="rounded-lg w-28 max-w-full" />
      <div className="flex-1 min-w-[min(100%,210px)] space-y-3">
        <label className="block">프롬프트
          <textarea rows={2} className={practiceInput} value={prompt} onChange={e => setPrompt(e.target.value)} />
        </label>
        <label className="block">강도 <output className="text-link">{strength.toFixed(2)}</output>
          <input aria-label="강도" className="block w-full h-8" type="range" min={0} max={1} step={0.01}
            value={strength} onChange={e => setStrength(Number(e.target.value))} />
        </label>
        <div className="flex justify-between text-xs text-muted"><span>원본 유지</span><span>변화 증가</span></div>
      </div>
    </div>
  );
}

function MaskPractice() {
  const [erase, setErase] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  const pointer = useRef<number | null>(null);
  const stroke = (e: PointerEvent<HTMLCanvasElement>) => {
    const el = e.currentTarget;
    const ctx = el.getContext('2d');
    if (!ctx || pointer.current !== e.pointerId) return;
    const rect = el.getBoundingClientRect();
    const x = (e.clientX - rect.left) * el.width / rect.width;
    const y = (e.clientY - rect.top) * el.height / rect.height;
    if (e.type === 'pointerdown') {
      ctx.lineCap = 'round';
      ctx.lineWidth = 60;
      ctx.strokeStyle = getComputedStyle(el).color;
      ctx.globalCompositeOperation = erase ? 'destination-out' : 'source-over';
      // 드래그 없이 한 번 눌러도 브러시 지름만큼 칠한다.
      ctx.fillStyle = ctx.strokeStyle;
      ctx.beginPath();
      ctx.arc(x, y, ctx.lineWidth / 2, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.lineTo(x, y);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(x, y);
  };
  return (
    <>
      <div className="flex flex-wrap gap-2">
        {['브러시', '지우개'].map((tool, i) => (
          <button key={tool} type="button" aria-pressed={erase === !!i}
            className={`round-button h-8 px-3 ${erase === !!i ? 'back-sky' : 'back-gray'}`}
            onClick={() => setErase(!!i)}>{tool}</button>
        ))}
        <button type="button" className="round-button h-8 px-3 back-gray"
          onClick={() => {
            const el = canvas.current;
            if (el) el.getContext('2d')?.clearRect(0, 0, el.width, el.height);
          }}>마스크 초기화</button>
      </div>
      <div className="relative mx-auto w-full max-w-[260px] rounded-lg overflow-hidden" data-edge-swipe-ignore="">
        <img className="block w-full" src={sceneSample} alt="마스크 연습용 원본" draggable={false} />
        <canvas ref={canvas} aria-label="마스크 연습 영역" width={832} height={1216}
          className="absolute inset-0 w-full h-full touch-none cursor-crosshair text-link opacity-70"
          onPointerDown={e => {
            if (!e.isPrimary || e.button !== 0) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            pointer.current = e.pointerId;
            stroke(e);
          }}
          onPointerMove={stroke}
          onLostPointerCapture={e => { if (pointer.current === e.pointerId) pointer.current = null; }} />
      </div>
    </>
  );
}

function DelegatePractice() {
  const [plan, setPlan] = useState(true);
  const [result, setResult] = useState(false);
  const before = 'park';
  const after = 'park, smile, waving';
  return (
    <>
      <div className="flex flex-wrap gap-2">
        {['계획', '편집 허용'].map((mode, i) => (
          <button type="button" key={mode} aria-pressed={plan === !i}
            className={`round-button h-8 px-3 ${plan === !i ? 'back-sky' : 'back-gray'}`}
            onClick={() => { setPlan(!i); setResult(false); }}>{mode}</button>
        ))}
      </div>
      <p className="text-sub">배경은 공원, 표정은 미소, 동작은 한 손 흔들기</p>
      <button type="button" className="round-button back-sky h-8 px-3" onClick={() => setResult(!result)}>
        {result ? (plan ? '닫기' : '되돌리기') : '맡기기 체험'}
      </button>
      {result && <PracticePreview rows={[['이전', before], ['이후', after]]} />}
      <PracticePreview rows={[['현재 씬 프롬프트', !plan && result ? after : before]]} />
    </>
  );
}

function AutomationPractice() {
  const [chat, setChat] = useState(true);
  const [automation, setAutomation] = useState(true);
  const [generating, setGenerating] = useState(true);
  return (
    <div className="divide-y line-color">
      {[
        { label: '대화', stop: '중지', active: chat, change: setChat },
        { label: '자동화', stop: '자동화 끄기', active: automation, change: setAutomation },
        { label: '이미지 생성', stop: '생성 중지', active: generating, change: setGenerating },
      ].map(({ label, stop, active, change }) => (
        <div key={label} className="flex items-center justify-between gap-2 flex-wrap py-2">
          <span>{label} · <strong className={active ? 'text-link' : 'text-muted'}>{active ? '진행 중' : '중지됨'}</strong></span>
          <button type="button" className="round-button h-8 px-3 back-gray disabled:opacity-50"
            disabled={!active} onClick={() => change(false)}>{stop}</button>
        </div>
      ))}
    </div>
  );
}

const practices = {
  'routine-style-preset': StylePractice,
  'routine-prompt-piece': PiecePractice,
  'routine-character-prompt': CharacterPractice,
  'routine-character-preset': PresetPractice,
  'routine-reference': ReferencePractice,
  'adv-combo': ComboPractice,
  'adv-i2i': VariationPractice,
  'adv-inpaint': MaskPractice,
  'adv-ai-delegate': DelegatePractice,
  'adv-automation': AutomationPractice,
};

export function GuideDiagram({ id, caption }: { id: GuideDiagramId; caption?: string }) {
  const [version, setVersion] = useState(0);
  const collapseCfg = MINI_DEMO_COLLAPSE[id] ?? ADVANCED_DEMO_COLLAPSE[id];
  const [open, setOpen] = useState(() => !(collapseCfg?.defaultCollapsed ?? false));
  const Practice =
    id in practices
      ? practices[id as keyof typeof practices]
      : (MINI_DEMO_COMPONENTS[id] ?? ADVANCED_DEMO_COMPONENTS[id]);
  const hints: Partial<Record<GuideDiagramId, string>> = {
    'prompt-layers': '기본 조립 · 예제 전용',
    'run-buttons-map': '가상 대기열 · Anlas 소비 없음',
    'result-flow': '예제 이미지 · 파일 저장 없음',
    'adv-combo': '조합 수 계산 · 실제 예약 없음',
    'adv-i2i': '설정 연습 · 예제 원본 고정',
    'adv-inpaint': '마스크 연습 · 저장 없음',
    'adv-ai-delegate': '예시 응답 · API 호출 없음',
    'adv-automation': '중지 범위 비교 · 실제 작업에 영향 없음',
    ...MINI_DEMO_HINTS,
    ...ADVANCED_DEMO_HINTS,
  };
  return (
    <figure className={S.visualWrap}>
      {id === 'scene-card-anatomy' ? <SceneCardAnatomyDiagram /> : (
        <div className="text-default">
          <div className={`flex flex-wrap items-center justify-between gap-2 text-xs ${open ? 'mb-3' : ''}`}>
            <span className="text-sub min-w-0">
              <strong className="text-link">체험</strong> · {hints[id] ?? '예제 전용 · 프로젝트 변경 없음'}
            </span>
            <div className="flex items-center gap-1.5 flex-none">
              {open && (
                <button
                  type="button"
                  className="btn-ghost rounded-full px-2 py-1"
                  onClick={() => setVersion(version + 1)}
                >
                  초기화
                </button>
              )}
              {collapseCfg && (
                <button
                  type="button"
                  aria-expanded={open}
                  className="btn-neutral text-default border line-color rounded-full px-2.5 py-1 inline-flex items-center gap-1 font-semibold"
                  onClick={() => setOpen((v) => !v)}
                >
                  {open ? <FaChevronDown size={10} aria-hidden="true" /> : <FaChevronRight size={10} aria-hidden="true" />}
                  <span>{open ? '체험 접기' : '실제 화면 체험 펼치기'}</span>
                </button>
              )}
            </div>
          </div>
          {open && (
            <>
              {Practice && <div className="space-y-3 text-sm"><Practice key={version} /></div>}
              {id === 'prompt-layers' && <PromptLayersDiagram key={version} />}
              {id === 'run-buttons-map' && <RunButtonsMapDiagram key={version} />}
              {id === 'result-flow' && <ResultFlowDiagram key={version} />}
            </>
          )}
        </div>
      )}
      {caption && <figcaption className={S.visualCaption}>{caption}</figcaption>}
    </figure>
  );
}

export function GuideFigure({
  src,
  darkSrc,
  alt,
  caption,
}: {
  src: string;
  darkSrc?: string;
  alt: string;
  caption?: string;
}) {
  const [zoomed, setZoomed] = useState(false);

  const imgClass = 'w-full h-auto rounded-md border line-color cursor-zoom-in block';
  return (
    <>
      <figure className={S.visualWrap}>
        {darkSrc ? (
          <>
            <img src={src} alt={alt} className={`${imgClass} dark:hidden`} onClick={() => setZoomed(true)} />
            <img src={darkSrc} alt={alt} className={`${imgClass} hidden dark:block`} onClick={() => setZoomed(true)} />
          </>
        ) : (
          <img src={src} alt={alt} className={imgClass} onClick={() => setZoomed(true)} />
        )}
        {caption && <figcaption className={S.visualCaption}>{caption}</figcaption>}
      </figure>
      {zoomed && <GuideZoom src={src} darkSrc={darkSrc} alt={alt} caption={caption} close={() => setZoomed(false)} />}
    </>
  );
}

function GuideZoom({ src, darkSrc, alt, caption, close }: {
  src: string; darkSrc?: string; alt: string; caption?: string; close: () => void;
}) {
  useEffect(() => {
    const handle = backStackService.push(close);
    return () => handle.remove();
  }, [close]);

  return (
    <div
      role="dialog"
      aria-label={alt}
      className="fixed inset-0 z-[var(--z-modal-top)] bg-black/75 flex flex-col items-center justify-center p-4"
      onClick={close}
    >
      <div className="relative max-w-5xl max-h-[90%] flex flex-col items-center" onClick={(e) => e.stopPropagation()}>
        <button
          type="button"
          onClick={close}
          aria-label="이미지 확대 닫기"
          className={`${OVERLAY_CLOSE_BUTTON_CLASS} self-end mb-2 bg-[var(--c-surface-2)]`}
        >
          <FaTimes size={OVERLAY_CLOSE_ICON_SIZE} />
        </button>
        <img
          src={darkSrc && document.querySelector('[data-app-theme-root]')?.classList.contains('dark') ? darkSrc : src}
          alt={alt}
          className="max-w-full min-h-0 max-h-full object-contain rounded-lg shadow-2xl border line-color"
        />
        {caption && <p className="mt-2 text-xs text-white/90 text-center">{caption}</p>}
      </div>
    </div>
  );
}
