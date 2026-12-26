// 앱 내 사용 설명서 원고 데이터(1~2파트 원고 + 3~6파트 목차 구조).
// 문체 원칙: 기능 위주, 잡담·감정·스토리텔링 배제, 사실 설명은 평서형(~합니다)·조작 안내는 ~하세요·주의/금지는 ~하지 마세요,
// specGuard 용어 사전(불러오기·복사·적용·내보내기) 준수, 번역투 대시(—) 금지.
// 인라인 표기: **텍스트** 는 UI 버튼·라벨·핵심 강조(네모 칩 미사용), `텍스트` 는 실제 입력 태그·값.

import type { GuideDiagramId } from './guideDocSpec';
import type { GuideTargetId } from './guideInteractive';

export type GuideBlock =
  | { type: 'heading'; text: string }
  | { type: 'paragraph'; text: string }
  | { type: 'bullets'; items: string[] }
  | { type: 'steps'; items: GuideStep[] }
  | { type: 'code'; label?: string; text: string }
  | { type: 'callout'; tone: 'info' | 'warn'; title?: string; text: string }
  | { type: 'table'; headers: string[]; rows: string[][] }
  | { type: 'diagram'; id: GuideDiagramId; caption?: string }
  | { type: 'figure'; src: string; darkSrc?: string; alt: string; caption?: string }
  | { type: 'tabs'; groupId: string; items: { id: string; label: string; blocks: GuideBlock[] }[] }
  | { type: 'links'; title?: string; items: { pageId: string; label: string; note?: string }[] };

export interface GuideStep {
  title: string;
  body?: string;
  bullets?: string[];
  code?: string;
  locate?: { targetId: GuideTargetId; label?: string };
  note?: { tone: 'info' | 'warn'; title?: string; text: string };
}

export interface GuidePage {
  id: string;
  part: number;
  section: number;
  title: string;
  summary: string;
  keywords: string[];
  ready: boolean;
  blocks: GuideBlock[];
}

export interface GuideChapter {
  id: string;
  name: string;
  pages: Omit<GuidePage, 'part' | 'section'>[];
}

const draftPage = (
  id: string,
  title: string,
  summary: string,
  keywords: string[],
  planned: string,
): Omit<GuidePage, 'part' | 'section'> => ({
  id,
  title,
  summary,
  keywords,
  ready: false,
  blocks: [
    {
      type: 'callout',
      tone: 'info',
      title: '작성 예정',
      text: `이 항목의 상세 원고는 후속 단계에서 추가됩니다. 예정 범위: ${planned}`,
    },
  ],
});

export const GUIDE_CHAPTERS: GuideChapter[] = [
  {
    id: 'start',
    name: '처음 시작하기와 기본 작업',
    pages: [
      {
        id: 'start-setup',
        title: '로그인과 프로젝트 준비',
        summary: 'NovelAI API 토큰으로 로그인하고, 새 프로젝트를 만들어 공통 프롬프트를 준비하는 과정입니다.',
        keywords: ['로그인', '토큰', 'API', '프로젝트', '신규 프로젝트', '새 프로젝트', '상위 프롬프트', 'PNG', '프롬프트 추출', '메타데이터'],
        ready: true,
        blocks: [
          { type: 'heading', text: '1. 로그인 상태 확인' },
          {
            type: 'steps',
            items: [
              {
                title: '로그인 탭 열기',
                body: '상단 바에서 **환경설정**을 열고 **로그인** 탭으로 이동하세요.',
                locate: { targetId: 'config-login-tab', label: '환경설정 · 로그인 위치 보기' },
              },
              {
                title: '연결 상태 확인',
                bullets: [
                  '**Yes**: 이미 연결된 상태입니다. 환경설정을 닫고 다음 단계로 넘어가세요.',
                  '**No**: 같은 화면의 **토큰 발급과 로그인 방법**을 따라 토큰을 발급한 뒤, 입력칸에 붙여넣고 **토큰 로그인**을 누르세요.',
                  '**확인 보류**: 연결 확인이 끝날 때까지 잠시 기다려 주세요.',
                ],
                note: {
                  tone: 'warn',
                  title: '보안 주의',
                  text: '발급받은 API 토큰은 계정 접근 권한과 같으므로 다른 사람에게 공유하지 마세요.',
                },
              },
            ],
          },
          { type: 'heading', text: '2. 새 프로젝트 만들기와 공통 프롬프트' },
          {
            type: 'paragraph',
            text: '빈 프로젝트에서 직접 시작하는 기본 절차입니다. 공유받은 프리셋이나 프로젝트 파일이 있다면 다음 절인 **공유 자료로 시작 (빠른 사용)**으로 바로 넘어가세요.',
          },
          {
            type: 'steps',
            items: [
              {
                title: '새 프로젝트 만들기',
                body: '프로젝트 도구에서 **신규 프로젝트**(또는 **새 프로젝트**)를 누르고 이름을 입력하세요. 템플릿 선택 창이 뜨면 **빈 프로젝트**를 고르세요.',
                locate: { targetId: 'new-project', label: '신규 프로젝트 위치 보기' },
              },
              {
                title: '공통 프롬프트 입력',
                body: '**이미지생성** 탭의 **상위 프롬프트**에 여러 씬에서 공통으로 쓸 외형·화풍 태그를 적으세요.',
                code: '1girl, solo, short hair, black hair, blue eyes, yellow hoodie, upper body, simple background',
                locate: { targetId: 'preset-upper-prompt', label: '상위 프롬프트 위치 보기' },
                bullets: [
                  '표정이나 동작처럼 장면마다 달라질 태그는 다음 절에서 각 씬에 따로 적습니다.',
                  '모바일에서는 하단 프롬프트 시트를 펼쳐 입력하세요. 처음에는 하위·추가·네거티브 칸을 비워 두어도 됩니다.',
                  '빈 프로젝트에 기본으로 생기는 `default` 씬은 그대로 두고 새 씬을 추가해 연습해도 괜찮습니다.',
                ],
              },
            ],
          },
          { type: 'heading', text: '3. 기존 이미지에서 프롬프트 추출 (선택)' },
          {
            type: 'paragraph',
            text: '직접 태그를 입력했다면 건너뛰세요. 생성 정보가 남아 있는 원본 이미지에서 프롬프트를 가져올 때만 사용합니다.',
          },
          {
            type: 'steps',
            items: [
              {
                title: '추출 도구에서 원본 선택',
                body: '**이미지생성** 탭의 **이미지 프롬프트 추출**에서 원본 이미지를 고르세요. 버튼이 안 보이면 **⋯** 또는 모바일 **더보기** 메뉴의 **프롬프트 추출**을 여세요.',
              },
              {
                title: '새 사전 세팅에 필요한 항목만 적용',
                bullets: [
                  '프리셋 선택 창이 먼저 뜨면 **프롬프트만 추출 (프리셋 저장 안 함)**을 고르세요.',
                  '메타데이터 적용 창에서 **적용할 프리셋**을 **새 일반 사전설정**으로 두면 기존 설정을 건드리지 않습니다.',
                  '문장만 필요하면 **프롬프트**만 남기고 네거티브·시드·해상도 등을 해제한 뒤 **적용**을 누르세요.',
                ],
                note: {
                  tone: 'warn',
                  title: '주의',
                  text: '생성 정보가 제거된 이미지에서는 추출할 수 없습니다. **정확히 적용** 확인 창이 뜨면 덮어쓰기 대상을 먼저 확인하고, 원하지 않는 변경이라면 취소하세요.',
                },
              },
            ],
          },
        ],
      },
      {
        id: 'start-import',
        title: '공유 자료로 시작 (빠른 사용)',
        summary: '다른 사람이 만든 프로젝트(.json), 백업(.tar), 그림체 프리셋(.png)을 불러와 구조를 확인하고 안전하게 바로 사용하는 방법입니다.',
        keywords: ['공유', '프리셋', '빠른 사용', '불러오기', 'json', 'tar', '백업', 'PNG', '사전 세팅', '프롬프트조각', '조각', '조합', '다중 조합', '예제', '80종'],
        ready: true,
        blocks: [
          { type: 'heading', text: '1. 파일 형식별 불러오기' },
          {
            type: 'paragraph',
            text: '전달받은 파일 형식에 따라 불러오는 경로가 다릅니다. 공유받은 파일이 없다면 위쪽의 내장 예제(80종 표정 프리셋)로 바로 연습해 볼 수 있습니다.',
          },
          {
            type: 'table',
            headers: ['파일 형식', '진입 경로', '선택 항목과 특징'],
            rows: [
              [
                '프로젝트 파일 (.json)',
                '**프로젝트 불러오기** → **파일 불러오기**',
                '**새 프로젝트로 불러오기**를 선택하세요. 사전 세팅·씬·로컬 조각이 들어오며 기존 이미지는 포함되지 않습니다.',
              ],
              [
                '프로젝트 백업 (.tar)',
                '**프로젝트 불러오기** → **프로젝트 백업 불러오기**',
                '이름이 겹치면 **새 이름으로 추가 (권장)**를 고르세요. 이전 생성 이미지가 함께 들어올 수 있습니다.',
              ],
              [
                '그림체 프리셋 PNG',
                '프로젝트 열기 → **이미지 프롬프트 추출**',
                '**현재 세션의 프리셋으로 불러오기**를 선택하면 열린 프로젝트에 프리셋이 추가되고 바로 선택됩니다.',
              ],
            ],
          },
          {
            type: 'steps',
            items: [
              {
                title: '프로젝트 불러오기 실행',
                body: '프로젝트 도구에서 **프로젝트 불러오기** 버튼을 눌러 파일 형식에 맞는 항목을 고르세요.',
                locate: { targetId: 'import-project', label: '프로젝트 불러오기 위치 보기' },
              },
            ],
          },
          {
            type: 'callout',
            tone: 'warn',
            title: '덮어쓰기 주의',
            text: '**현재 프로젝트에 씬만 불러오기**를 선택하면 열려 있던 프로젝트의 같은 이름 씬이 덮어씌워집니다. 원본 프로젝트를 유지하려면 항상 **새 프로젝트로 불러오기**를 선택하세요.',
          },
          { type: 'heading', text: '2. 불러온 뒤 먼저 확인할 세 가지' },
          {
            type: 'paragraph',
            text: '공유 프로젝트에는 사전 세팅, 프롬프트 조각, 수십 개의 다중 조합 씬이 이미 채워져 있는 경우가 많습니다. 생성하기 전에 아래 세 곳을 순서대로 확인하세요.',
          },
          {
            type: 'steps',
            items: [
              {
                title: '사전 세팅과 상위 프롬프트 확인',
                body: '왼쪽 패널 맨 위의 **사전 세팅 선택**을 열어 그림체나 세팅이 여러 개 들어 있는지 확인하세요. 이어서 **상위 프롬프트**에 그림체 태그만 있는지, 기존 캐릭터 외형 태그까지 들어 있는지 살펴보세요.',
                locate: { targetId: 'preset-select', label: '사전 세팅 선택 위치 보기' },
                bullets: [
                  '비어 있거나 그림체 태그만 있다면 내 캐릭터의 외형 태그를 **상위 프롬프트**에 적으면 모든 씬에 공통 적용됩니다.',
                  '공유받은 세팅 원본을 남겨 두고 싶다면 새 사전 세팅을 추가하거나 복제한 뒤 수정하세요.',
                ],
              },
              {
                title: '프롬프트 조각 확인',
                body: '**조각**(프롬프트조각) 창을 열어 프로젝트에 포함된 로컬 조각 그룹을 확인하세요. 공유 프리셋은 눈 색, 의상, 배경 같은 반복 요소를 `<그룹.조각>` 형태로 묶어 두는 경우가 많습니다.',
                locate: { targetId: 'piece-editor', label: '프롬프트조각 위치 보기' },
                bullets: [
                  '조각 내용 한 곳만 채우거나 고치면 그 조각을 참조하는 모든 씬에 한꺼번에 반영됩니다.',
                  '프로젝트에 없는 조각 이름이 씬에 남아 있으면 생성 시 오류가 발생하므로 미리 확인하세요.',
                ],
              },
              {
                title: '씬 하나 열어 조합 수와 최종 프롬프트 확인',
                body: '아무 씬이나 **씬 편집**을 열어 **조합 에디터**와 **최종 프롬프트 미리보기** 탭을 확인하세요. 조각이 실제로 어떻게 합쳐지는지와 조합이 몇 종인지 한눈에 볼 수 있습니다.',
                locate: { targetId: 'scene-card-edit', label: '씬 편집 버튼 위치 보기' },
                bullets: [
                  '씬 목록이 길 때는 상단 **검색**으로 원하는 표정이나 장면 이름을 빠르게 찾을 수 있습니다.',
                  '다중 조합 씬은 **생성 개수**가 `1`이어도 조합 수만큼 여러 장이 예약됩니다.',
                ],
              },
            ],
          },
          { type: 'heading', text: '3. 한 씬만 안전하게 시험 생성' },
          {
            type: 'steps',
            items: [
              {
                title: '개별 씬 카드에서 예약 추가',
                body: '하단 **생성 개수**를 `1`로 맞춘 뒤, 먼저 조합이 1종인 씬(예: `standing`, `default`) 카드의 **예약 추가**를 눌러 대기열 장수를 확인하세요.',
                locate: { targetId: 'scene-card-queue-add', label: '예약 추가 버튼 위치 보기' },
                note: {
                  tone: 'warn',
                  title: '일괄 예약 주의',
                  text: '씬이 수십 개인 공유 프로젝트에서 상단 **예약(일괄 예약)**을 누르면 전체 씬의 모든 조합이 한꺼번에 대기열에 등록됩니다. 시험할 때는 반드시 개별 씬 카드의 **예약 추가**만 사용하세요.',
                },
              },
              {
                title: '생성 시작과 결과 확인',
                body: '대기열에 원하는 장수만 등록됐는지 확인한 뒤 하단 **생성 시작**을 누르세요. 완료되면 카드 본문을 열어 외형과 표정이 의도대로 나오는지 확인합니다.',
                locate: { targetId: 'gen-start-button', label: '생성 시작 위치 보기' },
              },
            ],
          },
          {
            type: 'links',
            title: '함께 보면 좋은 항목',
            items: [
              { pageId: 'start-setup', label: '1.1 로그인과 프로젝트 준비', note: '토큰 로그인과 빈 프로젝트 시작 방법' },
              { pageId: 'start-scene-queue', label: '1.3 씬 작성과 한 장 예약', note: '씬 카드 영역 구분과 예약 조작' },
              { pageId: 'start-generate', label: '1.4 이미지 생성과 실행 버튼 비교', note: '예약 실행과 퀵 생성 차이' },
            ],
          },
        ],
      },
      {
        id: 'start-scene-queue',
        title: '씬 작성과 한 장 예약',
        summary: '씬에 장면별 프롬프트를 적고, 생성 대기열에 한 장만 정확히 예약하는 방법입니다.',
        keywords: ['씬', '씬 추가', '새 씬', '씬 편집', '중간 프롬프트', '연필', '퀵 수정', '예약', '예약 추가', '예약 제거', '생성 개수', '일괄 예약', '조합'],
        ready: true,
        blocks: [
          {
            type: 'diagram',
            id: 'scene-card-anatomy',
            caption: '씬 카드의 네 가지 조작 영역 구분 (PC는 카드에 마우스를 올리면 하단 버튼 줄이 나타납니다)',
          },
          {
            type: 'steps',
            items: [
              {
                title: '씬 만들기',
                body: '**이미지생성** 탭에서 점선 **새 씬** 카드 또는 **씬 추가**를 눌러 새 씬을 만드세요. 기존 씬을 그대로 써도 됩니다.',
                locate: { targetId: 'add-scene', label: '씬 추가 위치 보기' },
              },
              {
                title: '씬 전용 프롬프트 입력',
                body: '대상 씬 카드의 **씬 편집**을 열고 **중간 프롬프트 (이 씬에만 적용됨)** 칸에 표정·동작 태그를 적은 뒤 창을 닫으세요.',
                code: 'looking at viewer, smile, v sign',
                locate: { targetId: 'scene-card-edit', label: '씬 편집 버튼 위치 보기' },
                bullets: [
                  '편집 창 안의 **▶** 버튼은 아직 누르지 마세요.',
                  '카드 본문은 결과 이미지 목록을 열고, 카드 위쪽 연필 아이콘은 중간 프롬프트 퀵 수정 창을 엽니다.',
                  'PC는 카드에 마우스를 올리면 버튼이 나타나고, 모바일은 카드 아래 버튼 줄을 사용합니다.',
                ],
              },
              {
                title: '한 장만 예약 등록',
                locate: { targetId: 'scene-card-queue-add', label: '예약 추가 버튼 위치 보기' },
                bullets: [
                  '하단에 기존 예약이나 실행 중인 작업이 없는지 확인하세요.',
                  '하단 **생성 개수**를 `1`로 맞춘 뒤 대상 카드의 **예약 추가**를 한 번 누르세요.',
                  '대상 카드의 예약 숫자와 하단 전체 남은 수가 모두 `1`인지 확인하세요.',
                ],
                note: {
                  tone: 'warn',
                  title: '예약 수 확인',
                  text: '하단의 **씬 일괄 예약**은 선택한 씬이 없으면 전체 씬을 예약합니다. `1`은 조합마다 한 장을 뜻하므로 예상보다 많다면 해당 카드의 **예약 제거**로 뺀 뒤 다시 확인하세요.',
                },
              },
            ],
          },
          {
            type: 'diagram',
            id: 'prompt-layers',
            caption: '프롬프트 조립 순서와 적용 범위',
          },
          {
            type: 'callout',
            tone: 'info',
            title: '프롬프트 적용 범위',
            text: '최종 프롬프트는 기본적으로 상위 → 추가 → 중간 → 하위 순서로 합쳐집니다. 상위·하위는 사전 세팅에, 추가는 현재 프로젝트 전체에, 중간은 각 씬에만 적용됩니다. 공유받은 씬에서 없는 프롬프트조각 알림이 뜨면 취소한 뒤 해당 조각을 따로 받거나 일반 태그로 바꿔 입력하세요.',
          },
        ],
      },
      {
        id: 'start-generate',
        title: '이미지 생성과 실행 버튼 비교',
        summary: '예약한 작업을 실행해 이미지를 생성하고, 화면 곳곳의 생성·중지 버튼 차이를 구분합니다.',
        keywords: ['생성', '생성 시작', 'Anlas', '비용', '과금', '할당량', '중지', '생성 중지', '퀵 생성', '대기열', '큐'],
        ready: true,
        blocks: [
          { type: 'heading', text: '1. 예약한 작업 실행' },
          {
            type: 'steps',
            items: [
              {
                title: '해상도와 비용 확인 후 시작',
                body: '대상 씬의 해상도와 예상 비용을 확인한 뒤 하단의 **생성 시작**(모바일에서는 **생성**)을 누르세요.',
                locate: { targetId: 'gen-start-button', label: '생성 시작 버튼 위치 보기' },
              },
              {
                title: 'Anlas 확인 및 완료 대기',
                bullets: [
                  'Anlas 사용 확인 창이 뜨면 차감 금액을 확인한 뒤 진행 여부를 선택하세요.',
                  '하단 진행 표시가 끝날 때까지 기다려 주세요.',
                  '**예약된 작업이 없습니다** 알림이 뜨면 앞 절에서 대상 카드에 예약이 들어갔는지 다시 확인하세요.',
                ],
              },
            ],
          },
          { type: 'heading', text: '2. 화면별 생성·중지 버튼 차이' },
          {
            type: 'diagram',
            id: 'run-buttons-map',
            caption: '화면 위치별 생성 대상과 중지 시 예약 유지 범위 비교',
          },
          {
            type: 'paragraph',
            text: '버튼 위치에 따라 생성되는 대상과 중지 시 유지되는 예약 범위가 다릅니다.',
          },
          {
            type: 'table',
            headers: ['버튼 위치', '생성 범위', '중지 버튼 동작'],
            rows: [
              [
                '**씬 편집** 창 안의 **▶ 생성**',
                '현재 씬의 첫 조합 1장만 즉시 요청합니다. 하단 생성 개수는 따르지 않습니다.',
                '대기 중인 모든 예약을 제거하고 실행을 멈춥니다.',
              ],
              [
                '카드 **예약 추가** + 하단 **생성 시작**',
                '대기열에 등록된 예약을 순서대로 생성합니다. 다른 씬·프로젝트의 기존 예약도 함께 돕니다.',
                '실행만 멈추며 남은 예약은 대기열에 남습니다.',
              ],
              [
                '하단 **씬 일괄 예약**',
                '선택한 씬(미선택 시 전체 씬)을 생성 개수만큼 대기열에 한꺼번에 등록합니다.',
                '하단 중지 또는 카드별 **예약 제거**로 제어합니다.',
              ],
              [
                '**퀵 생성** 탭 생성 버튼',
                '현재 사전 세팅으로 빠르게 생성하며, 장수·해상도와 결과를 퀵 생성 전용으로 따로 보관합니다.',
                '퀵 생성 예약만 비우고 실행을 멈춥니다.',
              ],
            ],
          },
          {
            type: 'callout',
            tone: 'warn',
            title: '중지 범위 주의',
            text: '다른 예약이 대기열에 남아 있을 때 **씬 편집** 창 안의 중지를 누르면 전체 예약이 함께 제거됩니다. 대기 목록을 유지하려면 하단 진행 바의 중지를 사용하세요.',
          },
        ],
      },
      {
        id: 'start-result-export',
        title: '결과 확인, 수정 재생성, 내보내기',
        summary: '생성된 이미지를 다시 열어 확인하고, 동작 태그만 바꿔 비교 생성한 뒤 파일로 내보내는 절차입니다.',
        keywords: ['결과', '이미지', '그리드', '다시 찾기', '즐겨찾기', '별표', '다운로드', '내보내기', '선택 모드', '보기 방식', '수정', '재생성'],
        ready: true,
        blocks: [
          { type: 'heading', text: '1. 생성된 이미지 열기' },
          {
            type: 'diagram',
            id: 'result-flow',
            caption: '생성 결과를 다시 열어 선별·저장하는 기본 흐름',
          },
          {
            type: 'steps',
            items: [
              {
                title: '씬 결과 목록 열기',
                body: '**이미지생성** 탭에서 생성을 마친 씬의 **카드 본문**을 눌러 이미지 목록을 여세요.',
                locate: { targetId: 'scene-card-body', label: '씬 카드 본문 위치 보기' },
                bullets: [
                  '눌렀을 때 선택 표시만 바뀐다면 선택 모드가 켜져 있으므로 먼저 해제하세요.',
                  '카드 형태가 보이지 않으면 **보기 방식**에서 씬 카드로 전환하세요.',
                ],
              },
              {
                title: '크게 보기 및 즐겨찾기 표시',
                body: '목록에서 새 이미지를 눌러 크게 확인하세요. 마음에 드는 후보에 **★ 즐겨찾기**를 표시해 두면 나중에 모아 보기 편합니다.',
              },
            ],
          },
          { type: 'heading', text: '2. 동작 태그만 바꿔 비교 생성 (선택)' },
          {
            type: 'steps',
            items: [
              {
                title: '태그 일부 수정',
                body: '결과 목록을 닫고 같은 씬의 **씬 편집**을 여세요. 중간 프롬프트에서 `v sign`을 `waving`으로 바꾼 뒤 창을 닫으세요.',
                code: 'looking at viewer, smile, waving',
              },
              {
                title: '한 장 더 생성해 비교',
                bullets: [
                  '같은 카드에서 **예약 추가** → 예약 수 `1` 확인 → 하단 **생성 시작** 순으로 한 장을 더 생성하세요.',
                  '카드 본문을 다시 열어 두 이미지의 동작 차이와 외형 유지 정도를 비교해 보세요.',
                  '같은 외형 태그를 유지해도 시드와 조건에 따라 세부 묘사는 달라질 수 있습니다. 포즈별로 결과를 분리하려면 새 씬을 따로 만드세요.',
                ],
              },
            ],
          },
          { type: 'heading', text: '3. 파일로 내보내기' },
          {
            type: 'steps',
            items: [
              {
                title: '다운로드 실행',
                body: '저장할 이미지를 크게 연 상태에서 **다운로드**를 누르세요. 저장이 끝나면 파일 탐색기나 갤러리에서 정상적으로 열리는지 확인하세요.',
                locate: { targetId: 'result-download-button', label: '다운로드 위치 보기' },
              },
            ],
          },
          {
            type: 'links',
            title: '관련 안내',
            items: [
              { pageId: 'trouble-missing-image', label: '생성한 이미지가 보이지 않는 경우', note: '프로젝트·씬·퀵 생성 위치 확인' },
              { pageId: 'trouble-empty-queue', label: '예약된 작업이 없다고 나오는 경우', note: '예약 등록과 실행 절차 점검' },
            ],
          },
        ],
      },
    ],
  },
  {
    id: 'routine',
    name: '반복 및 주요 작업',
    pages: [
      {
        id: 'routine-style-preset',
        title: '그림체 프리셋',
        summary: '사전 세팅을 복제해 그림체별 설정을 나누고, 씬 프롬프트는 유지한 채 화풍만 전환하는 방법입니다.',
        keywords: ['그림체', '사전 세팅', '프리셋', '복제', '이름 변경', '스타일'],
        ready: true,
        blocks: [
          { type: 'paragraph', text: '1파트에서 만든 프로젝트의 **이미지생성** 탭과 일반 사전 세팅을 기준으로 설명합니다. 아래 2.1~2.4절은 이미지를 실제로 생성하지 않고도 각 씬의 **씬 편집 → 최종 프롬프트 미리보기**(모바일은 키보드를 내린 뒤 **미리보기** 탭)에서 조합 결과를 확인할 수 있습니다.' },
          { type: 'heading', text: '1. 그림체 복제와 이름 변경' },
          {
            type: 'steps',
            items: [
              {
                title: '사전 세팅 목록 열기',
                body: '**이미지생성** 탭에서 현재 선택된 메인 사전 세팅의 이름을 눌러 목록을 여세요.',
                bullets: ['기존 설정 이름을 확인한 뒤, 해당 줄의 **그림체 복제**를 누르세요.'],
                locate: { targetId: 'preset-select', label: '사전 세팅 위치 보기' },
              },
              {
                title: '복사본 이름 바꾸기 및 선택',
                body: '목록에 새로 생긴 복사본 줄의 **이름 변경**을 눌러 구분하기 쉬운 이름(예: `수채화 화풍`)으로 바꾸세요.',
                bullets: ['복제 직후에는 원본이 선택된 상태로 남아 있으므로, 새로 만든 줄의 이름을 직접 눌러 선택하세요.'],
              },
            ],
          },
          { type: 'diagram', id: 'routine-style-preset' },
          { type: 'heading', text: '2. 화풍 태그 추가와 전환 비교' },
          {
            type: 'steps',
            items: [
              {
                title: '상위 프롬프트에 화풍 태그 덧붙이기',
                body: '선택된 사전 세팅 이름이 복사본인지 확인한 뒤 **상위 프롬프트** 끝에 화풍 태그를 덧붙이세요.',
                code: ', watercolor',
                bullets: ['프로젝트 전체에 공통 적용되는 **추가 프롬프트** 칸은 건드리지 마세요.'],
                locate: { targetId: 'preset-upper-prompt', label: '상위 프롬프트 위치 보기' },
              },
              {
                title: '최종 프롬프트 미리보기로 비교',
                body: '연습용 씬 카드의 **씬 편집 → 최종 프롬프트 미리보기**를 열어 `watercolor`와 씬의 동작 태그가 함께 합쳐졌는지 확인하세요.',
                bullets: ['메인 사전 세팅을 원본으로 바꾼 뒤 미리보기를 다시 열어 화풍 태그만 빠지는지 비교하세요.'],
                locate: { targetId: 'scene-editor-preview', label: '미리보기 위치 보기' },
              },
            ],
          },
          {
            type: 'callout',
            tone: 'warn',
            title: '주의',
            text: '사전 세팅을 수정하면 그 설정을 사용하는 다른 씬의 다음 생성에도 함께 반영됩니다. 공유받은 그림체를 시험할 때는 원본을 직접 고치지 말고 복제한 뒤 작업하세요.',
          },
          { type: 'links', title: '관련 안내', items: [{ pageId: 'start-scene-queue', label: '1.3 씬 작성과 한 장 예약' }] },
        ],
      },
      {
        id: 'routine-prompt-piece',
        title: '프롬프트 조각',
        summary: '반복해서 쓰는 태그 묶음을 조각으로 등록해 여러 씬에서 같은 이름으로 불러 쓰는 방법입니다.',
        keywords: ['조각', '프롬프트조각', '로컬 조각', '전역 조각', '그룹', '재사용'],
        ready: true,
        blocks: [
          { type: 'heading', text: '1. 로컬 조각 만들기' },
          {
            type: 'steps',
            items: [
              {
                title: '조각 그룹 추가',
                body: '프로젝트 도구에서 **프롬프트조각**을 열고 **로컬 조각 → 그룹 추가**를 눌러 새 그룹(예: `인사`)을 만드세요.',
                bullets: ['창이 좁을 때는 위쪽 목록에서 그룹을 선택하세요.'],
                locate: { targetId: 'piece-editor', label: '조각 위치 보기' },
              },
              {
                title: '조각 내용 등록',
                body: '만든 그룹 안에서 **조각 추가**를 누르고 조각 이름(예: `반가워`)을 정하세요.',
                code: 'looking at viewer, smile, waving',
                bullets: ['조각 내용 칸에 반복 사용할 태그를 입력한 뒤 창을 닫으세요.'],
              },
            ],
          },
          { type: 'diagram', id: 'routine-prompt-piece' },
          { type: 'heading', text: '2. 여러 씬에서 참조하고 한 번에 수정하기' },
          {
            type: 'steps',
            items: [
              {
                title: '씬에 조각 참조 입력',
                body: '**씬 추가**로 씬 두 개(예: `첫인사`, `공원 인사`)를 만드세요. 씬 이름은 한 줄에 하나씩 적으면 한 번에 여러 개를 추가할 수 있습니다.',
                code: '첫인사: <인사.반가워>\n공원 인사: park, <인사.반가워>',
                bullets: ['각 카드의 **씬 편집**을 열고 중간 프롬프트에 꺾쇠와 마침표를 포함해 조각을 참조하세요.'],
                locate: { targetId: 'add-scene', label: '씬 추가 위치 보기' },
              },
              {
                title: '조각 수정과 일괄 반영 확인',
                body: '각 씬의 **최종 프롬프트 미리보기**에서 조각 내용이 펼쳐져 들어가는지 확인하세요.',
                bullets: ['`반가워` 조각의 `waving`을 `v sign`으로 바꾼 뒤 두 씬의 미리보기를 다시 열면 양쪽 모두 한 번에 바뀝니다.'],
                locate: { targetId: 'scene-editor-preview', label: '미리보기 위치 보기' },
              },
            ],
          },
          {
            type: 'callout',
            tone: 'info',
            title: '참고',
            text: '**로컬 조각**은 현재 프로젝트 파일과 함께 내보내집니다. **전역 조각**은 여러 프로젝트에서 공용으로 쓸 수 있지만 프로젝트 파일에는 포함되지 않습니다. 같은 이름의 조각이 있으면 로컬 조각이 우선 적용됩니다. 특정 씬만 다르게 바꾸고 싶다면 그 씬에 직접 입력하거나 별도 조각을 만드세요.',
          },
          { type: 'links', title: '관련 안내', items: [{ pageId: 'start-import', label: '1.2 공유 자료로 시작 (빠른 사용)' }] },
        ],
      },
      {
        id: 'routine-character-prompt',
        title: '캐릭터 프롬프트',
        summary: '두 명 이상의 인물이 등장할 때 공통 배경·구도와 개별 인물의 외형·표정을 분리해 작성하는 방법입니다.',
        keywords: ['캐릭터', '캐릭터 프롬프트', '다인', '2girls', '역할', '위치'],
        ready: true,
        blocks: [
          { type: 'heading', text: '1. 공통 프롬프트 정리' },
          {
            type: 'steps',
            items: [
              {
                title: '연습용 사전 세팅과 씬 준비',
                body: '2.1절과 같은 방식으로 사전 세팅을 복제해 선택하고, **씬 추가**로 새 씬(예: `두 사람`)을 만든 뒤 중간 프롬프트에 배경 태그(`park`)만 적으세요.',
                locate: { targetId: 'add-scene', label: '씬 추가 위치 보기' },
              },
              {
                title: '상위 프롬프트에서 개인 외형 분리',
                body: '**상위 프롬프트**에는 인원수, 구도, 화풍처럼 전체 장면에 해당하는 태그만 남기세요.',
                code: '2girls, upper body, watercolor',
                bullets: ['혼자라는 뜻의 `solo`나 특정 인물 한 명의 머리색·의상 태그는 상위 프롬프트에서 빼세요.'],
                locate: { targetId: 'preset-upper-prompt', label: '상위 프롬프트 위치 보기' },
              },
            ],
          },
          { type: 'diagram', id: 'routine-character-prompt' },
          { type: 'heading', text: '2. 캐릭터별 입력과 미리보기 확인' },
          {
            type: 'steps',
            items: [
              {
                title: '캐릭터 칸 추가 및 입력',
                body: '메인 패널에서 **캐릭터 프롬프트 열기 → 캐릭터 추가**를 눌러 인원수에 맞게 칸을 준비하세요.',
                code: '캐릭터 1: short hair, black hair, blue eyes, yellow hoodie, smile\n캐릭터 2: long hair, brown hair, white shirt, expressionless',
                bullets: ['첫 번째 칸과 두 번째 칸에 각 인물의 외형과 표정을 따로 입력하고, 두 카드가 모두 **활성화됨** 상태인지 확인하세요.'],
                locate: { targetId: 'character-prompt', label: '캐릭터 프롬프트 위치 보기' },
              },
              {
                title: '최종 프롬프트 미리보기 확인',
                body: '**캐릭터 프롬프트 닫기**를 누른 뒤 대상 씬의 **최종 프롬프트 미리보기**에서 공통 프롬프트와 캐릭터 구역이 분리되어 표시되는지 확인하세요.',
                locate: { targetId: 'scene-editor-preview', label: '미리보기 위치 보기' },
              },
            ],
          },
          {
            type: 'callout',
            tone: 'info',
            title: '참고',
            text: '캐릭터 입력 순서만으로 화면의 좌우 위치가 고정되지는 않습니다. 공유받은 씬에서 예상과 다른 인물이 반영된다면 **씬 편집 → 씬 캐릭터 역할**에서 어떤 캐릭터가 연결되어 있는지 확인하세요.',
          },
          { type: 'links', title: '관련 안내', items: [{ pageId: 'routine-style-preset', label: '2.1 그림체 프리셋' }] },
        ],
      },
      {
        id: 'routine-character-preset',
        title: '캐릭터 프리셋 저장과 재사용',
        summary: '캐릭터의 고정 외형을 프리셋으로 저장해 여러 사전 세팅과 프로젝트에서 재사용하는 방법입니다.',
        keywords: ['캐릭터 프리셋', '로컬', '글로벌', '적용', '해제', '외형 유지'],
        ready: true,
        blocks: [
          { type: 'heading', text: '1. 캐릭터 프리셋 등록' },
          {
            type: 'steps',
            items: [
              {
                title: '캐릭터 프리셋 관리 열기',
                body: '프로젝트 도구에서 **캐릭터 프리셋 관리**를 열고 **로컬** 탭으로 이동하세요. 처음 열었을 때는 글로벌 목록이 보일 수 있습니다.',
                locate: { targetId: 'character-presets', label: '캐릭터 프리셋 관리 위치 보기' },
              },
              {
                title: '외형 태그 저장',
                body: '**새 프리셋**(또는 **새 프리셋 추가**)을 누르고 프리셋 이름을 입력하세요.',
                code: 'short hair, black hair, blue eyes, yellow hoodie',
                bullets: ['**캐릭터 프롬프트** 칸에 재사용할 고정 외형 태그를 넣고 **프리셋 추가**를 누르세요. 장면마다 달라지는 표정 태그는 빼 두는 편이 관리하기 좋습니다.'],
              },
            ],
          },
          { type: 'diagram', id: 'routine-character-preset' },
          { type: 'heading', text: '2. 사전 세팅에 적용하고 해제하기' },
          {
            type: 'steps',
            items: [
              {
                title: '사전 세팅 준비',
                body: '관리 창을 닫고 메인 패널에서 **새 사전 세팅**을 만든 뒤, 상위 프롬프트에 공통 구도(`1girl, solo, upper body`)만 적으세요.',
                bullets: ['직접 적어 둔 캐릭터 프롬프트 카드가 켜져 있다면 중복 반영을 막기 위해 비활성화하세요.'],
                locate: { targetId: 'new-preset', label: '새 사전 세팅 위치 보기' },
              },
              {
                title: '캐릭터 프리셋 적용',
                body: '**캐릭터 프리셋 관리 → 로컬**에서 저장한 카드의 사람 모양 **캐릭터 프롬프트 적용** 버튼을 누르세요. 카드 이미지를 누르면 편집 창이 열립니다.',
                bullets: ['각 씬의 **최종 프롬프트 미리보기**를 열어 캐릭터 외형이 한 번씩만 들어가고 씬별 동작 태그와 정상 결합되는지 확인하세요.'],
                locate: { targetId: 'character-presets', label: '캐릭터 프리셋 관리 위치 보기' },
              },
            ],
          },
          {
            type: 'callout',
            tone: 'info',
            title: '참고',
            text: '같은 프리셋을 다시 적용하면 기존 항목이 중복 추가되지 않고 최신 내용으로 갱신됩니다. 연결을 빼려면 **캐릭터 프롬프트** 창에서 해당 프리셋 이름 옆 **해제**를 누르세요(연결된 바이브와 레퍼런스도 함께 빠집니다). 다른 프로젝트에서도 쓰려면 글로벌로 복사하세요.',
          },
          { type: 'links', title: '관련 안내', items: [{ pageId: 'routine-character-prompt', label: '2.3 캐릭터 프롬프트' }] },
        ],
      },
      {
        id: 'routine-reference',
        title: '레퍼런스 이미지 첨부',
        summary: '기존에 저장한 이미지나 외부 파일을 캐릭터 레퍼런스로 연결해 외형이나 분위기를 참고시키는 방법입니다. 이미지에 기록된 프롬프트 문장을 불러올 때는 1.1절의 **이미지 프롬프트 추출**을 사용하세요.',
        keywords: ['레퍼런스', '캐릭터 레퍼런스', '바이브', '참고 이미지', '강도', '활성화'],
        ready: true,
        blocks: [
          { type: 'heading', text: '1. 레퍼런스 이미지 등록' },
          {
            type: 'steps',
            items: [
              {
                title: '레퍼런스 설정 열기',
                body: '메인 패널에서 **캐릭터 레퍼런스 설정 열기**를 누르세요. 이미 등록된 이미지가 있으면 **편집** 버튼으로 들어갑니다.',
                locate: { targetId: 'character-reference', label: '캐릭터 레퍼런스 위치 보기' },
              },
              {
                title: '이미지 첨부와 유형 선택',
                body: '창 아래 **파일 선택**으로 참고할 이미지를 고르세요. PC에서는 창 안에 이미지를 끌어 놓거나 클립보드 이미지를 `Ctrl+V`로 붙여넣을 수 있습니다.',
                bullets: ['방금 추가한 항목 옆에서 유형을 **캐릭터**로 선택하세요. **새 레퍼런스 기본값 설정**은 다음에 추가할 이미지에 적용되는 기본값입니다.'],
              },
            ],
          },
          { type: 'diagram', id: 'routine-reference' },
          { type: 'heading', text: '2. 활성화 상태 확인 및 끄기' },
          {
            type: 'steps',
            items: [
              {
                title: '적용 상태 확인',
                body: '항목이 **활성화됨** 상태인지 확인하고 **캐릭터 레퍼런스 설정 닫기**를 누르세요.',
                bullets: ['한 장만 넣었다면 메인 패널에 `1/1 활성화`로 표시됩니다.'],
              },
              {
                title: '임시 제외 또는 제거',
                body: '이미지를 목록에 남겨 둔 채 생성에서만 빼려면 설정 창을 다시 열어 **활성화됨**을 **비활성화됨**으로 전환하세요(`0/1 활성화`).',
                bullets: ['목록에서 완전히 빼려면 해당 항목의 **레퍼런스 삭제**를 누르세요.'],
                locate: { targetId: 'character-reference', label: '캐릭터 레퍼런스 위치 보기' },
              },
            ],
          },
          {
            type: 'callout',
            tone: 'warn',
            title: '주의',
            text: '일반 사전 세팅에서는 그림체를 바꿔도 캐릭터 레퍼런스가 유지됩니다. 다른 씬을 예약하기 전에도 활성 개수를 확인하세요. 모델에 따라 V4나 V5M 미지원 표시가 뜰 수 있으며, 자물쇠와 프리셋 이름이 붙은 항목의 **✕**는 연결된 캐릭터 프리셋을 해제합니다.',
          },
          { type: 'links', title: '관련 안내', items: [{ pageId: 'start-setup', label: '1.1 로그인과 프로젝트 준비' }] },
        ],
      },
    ],
  },
  {
    id: 'advanced',
    name: '고급 기능 활용하기',
    pages: [
      draftPage(
        'adv-combo',
        '조합 에디터',
        '여러 조건의 열과 조각을 조합해 다수의 프롬프트 변형을 한 번에 구성하는 방법입니다.',
        ['조합', '조합 에디터', '열', '조각', '미리보기', '장수'],
        '열·조각 구성, 조합 수와 생성 개수 곱셈 계산, 활성화 토글 및 예약 전 검산',
      ),
      draftPage(
        'adv-i2i',
        '이미지 투 이미지',
        '생성된 원본 이미지의 구도와 포즈를 참고해 전체 분위기와 세부 요소를 변형하는 방법입니다.',
        ['이미지 투 이미지', 'i2i', '변형', '이미지변형', '강도', '노이즈'],
        '원본 결과에서 변형 씬 생성, 단일 프롬프트 편집, 강도 조절 및 메인 사전 세팅 연동',
      ),
      draftPage(
        'adv-inpaint',
        '인페인트',
        '마스크 브러시로 지정한 영역만 선택적으로 다시 그리는 방법입니다.',
        ['인페인트', '인페인팅', '마스크', '브러시', '지우개', '부분 수정'],
        '인페인팅 씬 생성, 브러시·지우개·이동 모드 전환, 마스크 초기화 및 원본 적용 주의사항',
      ),
      draftPage(
        'adv-ai-delegate',
        'AI에게 맡기기',
        '등록한 API 프로필을 통해 자연어 요청으로 씬 프롬프트나 프리셋 초안을 작성·편집하는 방법입니다.',
        ['AI', 'AI에게 맡기기', 'API', '프로필', '계획', '되돌리기', '에이전트'],
        'API 프로필 등록·연결 확인, 권한 모드(계획/편집 허용), 수정·참고 범위 선택 및 되돌리기',
      ),
      draftPage(
        'adv-automation',
        '자동화 모드',
        '생성 한도와 소비 범위를 지정해 앱 내 대화와 MCP 에이전트에 반복 작업을 맡기는 방법입니다.',
        ['자동화', '자동화 모드', '권한 무시', 'MCP', '한도', '소비 범위'],
        '전역 자동화 설정, 생성 한도·Anlas 소비 범위, 대화 중지·자동화 끄기·생성 중지 구분',
      ),
    ],
  },
  {
    id: 'reference',
    name: '기능 찾아보기',
    pages: [
      draftPage(
        'ref-project-scene',
        '프로젝트와 씬',
        '프로젝트 관리, 폴더 정리, 씬 추가·편집·퀵 수정·선택 모드의 경로를 정리합니다.',
        ['프로젝트', '폴더', '씬', '연필', '퀵 수정', '씬 편집', '선택 모드', '검색'],
        'PC·모바일 진입 경로, 카드 본문·연필·씬 편집 구분, 씬 검색과 보기 방식',
      ),
      draftPage(
        'ref-prompt-char',
        '프롬프트와 캐릭터',
        '상위·추가·중간·하위 프롬프트 구조와 조각, 캐릭터·사전 세팅 기능을 정리합니다.',
        ['프롬프트', '상위', '하위', '추가', '중간', '네거티브', '조각', '캐릭터'],
        '프롬프트 조립 순서, 가중치·주석 문법, 사전 세팅과 캐릭터 프리셋 경로',
      ),
      draftPage(
        'ref-gen-variant',
        '생성과 변형',
        '예약 대기열, 생성 시작·중지, 퀵 생성, 이미지 변형(I2I·인페인트·미러) 진입 경로를 정리합니다.',
        ['예약', '대기열', '생성', '퀵 생성', '변형', '미러', '부스트', '비용'],
        '예약·실행·중지 경로, 모델·해상도·Anlas 판정 기준, 변형 씬 진입 경로',
      ),
      draftPage(
        'ref-result-manage',
        '결과 관리와 백업',
        '이미지 검수, 즐겨찾기, 다운로드, 휴지통 복원, 로컬·드라이브 백업 경로를 정리합니다.',
        ['검수', '즐겨찾기', '다운로드', '휴지통', '복원', '백업', '드라이브', '내보내기'],
        '결과 선별·내보내기, 휴지통 보관 기간·복원, JSON·TAR·Google 드라이브 백업',
      ),
    ],
  },
  {
    id: 'troubleshoot',
    name: '문제 해결하기',
    pages: [
      draftPage(
        'trouble-empty-queue',
        '예약된 작업이 없다고 나오는 경우',
        '생성 시작 시 대기열이 비어 있다고 표시될 때의 점검 순서입니다.',
        ['예약된 작업이 없습니다', '예약', '대기열', '생성 시작', '오류'],
        '카드 예약 숫자 확인, 생성 개수·조합 활성화 여부 확인, 씬 일괄 예약과 단건 예약 구분',
      ),
      draftPage(
        'trouble-missing-image',
        '생성한 이미지가 보이지 않는 경우',
        '생성이 끝났는데 결과 목록에서 이미지를 찾지 못할 때 확인할 항목입니다.',
        ['이미지', '결과', '안 보여요', '사라짐', '퀵 생성', '선택 모드', '보기 방식'],
        '현재 프로젝트·씬 이름 대조, 퀵 생성 탭 분리 보관, 선택 모드·보기 방식·필터 확인',
      ),
      draftPage(
        'trouble-login',
        '로그인이 풀리거나 연결되지 않는 경우',
        'API 토큰 인증 실패, 연결 보류, 잔량 확인 불가 시의 점검 순서입니다.',
        ['로그인', '토큰', '만료', '연결', 'API 주소', '오류'],
        '토큰 재발급·붙여넣기, 여러 토큰 순회 상태, 사용자 지정 API 주소 설정 확인',
      ),
      draftPage(
        'trouble-storage',
        '저장 위치 변경 후 프로젝트가 보이지 않는 경우',
        '저장 경로 변경, Android 저장소 권한, 백업 복원 시 안전하게 확인하는 순서입니다.',
        ['저장 경로', '저장소', '프로젝트', '미인식', 'Android', '복구', '진단', '백업'],
        '저장·이미지 탭 경로 확인, 저장소 진단 탭 무쓰기 검사, 덮어쓰기·삭제 전 백업 확인',
      ),
    ],
  },
  {
    id: 'about',
    name: '버전과 지원 범위',
    pages: [
      draftPage(
        'about-version',
        '설명서 기준 버전과 지원 범위',
        '현재 앱 버전, 일반 이용자 지원 종료 시점, 이후 개발 방침을 안내합니다.',
        ['버전', '지원', '지원 종료', '업데이트', '정책'],
        '앱 버전 표기, 릴리스 기준 지원 종료 공지, 개인 용도 유지보수 방침',
      ),
      draftPage(
        'about-license',
        '라이선스와 외부 안내',
        'SDStudio 오픈소스 라이선스와 NovelAI 비공식 도구 안내를 확인합니다.',
        ['라이선스', 'MIT', 'NovelAI', '면책', '오픈소스'],
        'MIT 라이선스 위치, 비공식 프런트엔드 안내, 문제 발생 시 자체 점검 경로',
      ),
    ],
  },
];

export const GUIDE_PAGES: GuidePage[] = GUIDE_CHAPTERS.flatMap((chapter, part) =>
  chapter.pages.map((page, section) => ({ ...page, part, section })),
);

/** 검색 대상 텍스트를 한 번만 추출해 둔다(제목 + 요약 + 별칭 + 본문). */
function extractBlockText(blocks: readonly GuideBlock[]): string {
  const out: string[] = [];
  for (const b of blocks) {
    switch (b.type) {
      case 'heading':
      case 'paragraph':
        out.push(b.text);
        break;
      case 'bullets':
        out.push(...b.items);
        break;
      case 'code':
        if (b.label) out.push(b.label);
        out.push(b.text);
        break;
      case 'callout':
        if (b.title) out.push(b.title);
        out.push(b.text);
        break;
      case 'steps':
        for (const s of b.items) {
          out.push(s.title);
          if (s.body) out.push(s.body);
          if (s.bullets) out.push(...s.bullets);
          if (s.code) out.push(s.code);
          if (s.note) {
            if (s.note.title) out.push(s.note.title);
            out.push(s.note.text);
          }
        }
        break;
      case 'table':
        out.push(...b.headers);
        for (const row of b.rows) out.push(...row);
        break;
      case 'diagram':
      case 'figure':
        if (b.caption) out.push(b.caption);
        break;
      case 'tabs':
        for (const tab of b.items) {
          out.push(tab.label, extractBlockText(tab.blocks));
        }
        break;
      case 'links':
        if (b.title) out.push(b.title);
        for (const item of b.items) {
          out.push(item.label);
          if (item.note) out.push(item.note);
        }
        break;
    }
  }
  return out.join(' ');
}

const PAGE_SEARCH_CORPUS = new Map<string, string>(
  GUIDE_PAGES.map((p) => [
    p.id,
    [GUIDE_CHAPTERS[p.part].name, p.title, p.summary, p.keywords.join(' '), extractBlockText(p.blocks)]
      .join(' ')
      .replace(/\[\[|\]\]|\*\*|`/g, '')
      .toLowerCase(),
  ]),
);

/** 공백으로 나눈 모든 검색어가 장·절 제목, 별칭, 본문 중 어딘가에 포함되는 페이지를 반환한다. */
export function filterGuidePages(query: string): GuidePage[] {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return GUIDE_PAGES;
  return GUIDE_PAGES.filter((p) => {
    const text = PAGE_SEARCH_CORPUS.get(p.id) ?? '';
    return terms.every((t) => text.includes(t));
  });
}

export function findGuidePageIndex(pageId: string): number {
  return GUIDE_PAGES.findIndex((p) => p.id === pageId);
}
