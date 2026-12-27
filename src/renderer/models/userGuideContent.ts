// 앱 내 사용 설명서 원고 데이터(1~6파트).
// 문체 원칙: 기능 위주, 잡담·감정·스토리텔링 배제, 사실 설명은 평서형(~합니다)·조작 안내는 ~하세요·주의/금지는 ~하지 마세요,
// specGuard 용어 사전(불러오기·복사·적용·내보내기) 준수, 번역투 대시(—) 금지.
// 인라인 표기: **텍스트** 는 UI 버튼·라벨·핵심 강조(네모 칩 미사용), `텍스트` 는 실제 입력 태그·값.

import packageInfo from '../../../package.json';
import { IMAGE_RETENTION_DAYS, SCENE_RETENTION_DAYS, PROJECT_RETENTION_DAYS } from './trash/trashTypes';
import { PROJECT_JSON_TRASH_RETENTION_DAYS } from './projectJsonTrashRetention';
import { GLOBAL_LIBRARY_TRASH_DAYS } from './globalLibraryTrash';
import type { GuideDiagramId } from './guideDocSpec';
import { GUIDE_SCENE_PROMPT, type GuideTargetId } from './guideInteractive';

export type GuideBlock =
  | { type: 'heading'; text: string }
  | { type: 'paragraph'; text: string }
  | { type: 'bullets'; items: string[] }
  | { type: 'steps'; items: GuideStep[] }
  | { type: 'code'; label?: string; text: string }
  | { type: 'callout'; tone: 'info' | 'warn'; title?: string; text: string }
  | { type: 'feature'; title: string; path: string; mobile?: string; note?: string; targets?: GuideTargetId[]; mobileTargets?: GuideTargetId[]; pageId?: string }
  | { type: 'table'; headers: string[]; rows: string[][]; compact?: boolean }
  | { type: 'diagram'; id: GuideDiagramId; caption?: string }
  | { type: 'figure'; src: string; darkSrc?: string; alt: string; caption?: string }
  | { type: 'tabs'; groupId: string; items: { id: string; label: string; blocks: GuideBlock[] }[] }
  | { type: 'links'; title?: string; items: { pageId: string; label: string; note?: string }[] };

export interface GuideStep {
  title: string;
  body?: string;
  bullets?: string[];
  code?: string;
  locate?: { targetId: GuideTargetId; label?: string; platform?: 'pc' | 'mobile' };
  note?: { tone: 'info' | 'warn'; title?: string; text: string };
}

export interface GuidePage {
  id: string;
  part: number;
  section: number;
  title: string;
  summary: string;
  keywords: string[];
  blocks: GuideBlock[];
}

export interface GuideChapter {
  id: string;
  name: string;
  pages: Omit<GuidePage, 'part' | 'section'>[];
}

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
                  '모바일에서는 **프롬프트 열기**를 누르거나 하단 프롬프트 시트를 펼치세요. 처음에는 하위·추가·네거티브 칸을 비워 두어도 됩니다.',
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
                  '**새 일반 사전설정**을 고르면 기존 그림체는 유지됩니다. 시드·바이브·캐릭터 레퍼런스는 다른 그림체와 공유하므로 교체할 때만 선택하세요.',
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
                code: GUIDE_SCENE_PROMPT,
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
      {
        id: 'routine-quick-combo-queue',
        title: '퀵 수정과 빠른 조합·예약 제어',
        summary: '씬 편집 창을 매번 열지 않고 카드 위에서 프롬프트와 조합을 바로 고치고, 조건별 일괄 예약·예약 그룹·시드 그룹·샘플 뽑기로 대량 생성을 정교하게 제어하는 방법입니다.',
        keywords: ['퀵 수정', '조합 퀵 토글', '전체 조합 확장', '부분 일괄 예약', '빈 씬만', '즐겨찾기 없는 씬', '예약 그룹', '시드 그룹', '샘플 뽑기'],
        blocks: [
          { type: 'heading', text: '1. 카드 위에서 바로 고치는 퀵 수정과 조합 퀵 토글' },
          {
            type: 'paragraph',
            text: '씬 카드 상단의 연필 아이콘(**퀵 수정**)을 누르면 씬 편집 창을 따로 띄우지 않고 카드 위 팝오버에서 중간 프롬프트를 바로 수정할 수 있습니다. 조합 슬롯이 들어 있는 씬이라면 퀵 수정 안에서 열·조각까지 바로 확인하고 편집합니다.',
          },
          {
            type: 'steps',
            items: [
              {
                title: '연필 퀵 수정과 조합 펼치기',
                body: '일반 씬은 중간 프롬프트 입력칸이 바로 열리고, 조합 에디터를 쓰는 씬은 열별 조각이 펼쳐집니다. 팝오버 오른쪽의 **전체 조합 확장**을 누르면 여러 열을 넓은 화면으로 펼쳐 한눈에 고칠 수 있습니다.',
                locate: { targetId: 'scene-quick-edit', label: '퀵 수정 위치 보기' },
              },
              {
                title: '조합 퀵 토글로 생성 대상 추리기',
                body: '씬 편집 창이나 퀵 수정에서 각 조합 조각의 **체크박스**만 껐다 켜면 조각 내용을 지우지 않고 이번 생성 대상에서만 뺄 수 있습니다. 실제 조작 체험은 **4.5 간편 도구 모음집**에서 바로 눌러 볼 수 있습니다.',
              },
            ],
          },
          { type: 'heading', text: '2. 부분 일괄 예약, 예약 그룹, 시드 그룹과 샘플 뽑기' },
          {
            type: 'paragraph',
            text: '씬이 수십 개로 늘어나면 전체 일괄 예약 대신 필요한 씬만 골라 예약하고, 묶음 단위로 시드나 예약을 맞추는 편이 시간과 Anlas를 크게 아낍니다.',
          },
          {
            type: 'table',
            headers: ['기능', '표시 위치', '하는 일'],
            rows: [
              ['부분 일괄 예약', '씬 툴바 **예약** 옆 `▾` 메뉴', '**빈 씬만 일괄 예약**이나 **즐겨찾기 이미지 없는 씬만 예약**으로 아직 결과가 없는 씬만 골라 예약합니다.'],
              ['예약 그룹 (네모 배지)', '씬 카드 상단 네모 숫자·문자 배지', '씬에 같은 예약 그룹 이름을 붙여 두면 `▾` 메뉴에서 해당 그룹 씬들만 한꺼번에 예약합니다.'],
              ['시드 그룹 (동그라미 배지)', '씬 카드 상단 동그라미 배지', '같은 시드 그룹으로 묶인 씬들이 하나의 시드 값을 공유합니다. 카드 위 동그라미 배지를 누르면 공유 시드를 바로 입력하거나 바꿀 수 있습니다.'],
              ['샘플 뽑기', '씬 결과 목록에서 이미지 선택 → **샘플 뽑기**', '선택한 이미지에서 시드를 추출해 다른 씬에 적용합니다. 씬과 시드 그룹의 설정은 그대로 유지됩니다.'],
            ],
          },
          { type: 'diagram', id: 'routine-quick-queue-groups' },
          {
            type: 'steps',
            items: [
              {
                title: '조건별·그룹별 일괄 예약 열기',
                body: '씬 툴바 **예약** 버튼 오른쪽의 작은 화살표(`▾`)를 눌러 원하는 조건이나 예약 그룹을 고르세요. 씬에 예약 그룹이나 시드 그룹을 지정하려면 씬 카드 우클릭 메뉴나 씬 편집 창에서 설정합니다.',
                bullets: [
                  '모바일(V2)에서는 하단·상단 **더보기** 메뉴의 일괄 예약 항목을 쓰거나, 씬 카드를 길게 눌러 그룹 지정과 편집 메뉴를 열 수 있습니다.',
                ],
                locate: { targetId: 'batch-queue', label: '씬 일괄 예약 위치 보기' },
              },
              {
                title: '샘플 뽑기로 시드 후보 비교하기',
                body: '이미지생성 씬의 결과 목록에서 이미지를 선택하고 **샘플 뽑기**를 누르세요. 비교할 다른 씬을 고른 뒤 예약 장수를 확인하세요. 대상 씬의 활성 조합이 총 6종이고 추출한 시드가 2개라면 12장을 예약합니다. 샘플에는 부스트 A의 배수를 적용하지 않습니다.',
              },
            ],
          },
          {
            type: 'callout',
            tone: 'info',
            title: '배지 모양 구분',
            text: '카드 상단 왼쪽의 **네모 배지**는 예약 그룹 표시이며, 오른쪽 **동그라미 배지**는 클릭해서 공유 시드를 바로 고칠 수 있는 시드 그룹 버튼입니다.',
          },
          {
            type: 'links',
            title: '관련 안내',
            items: [
              { pageId: 'ref-mini-tools', label: '4.5 간편 도구 모음집 (조합 퀵 토글 체험)' },
              { pageId: 'adv-combo', label: '3.1 조합 에디터' },
            ],
          },
        ],
      },
      {
        id: 'routine-batch-templates',
        title: '대량 편집과 템플릿·공용 보관함',
        summary: '수십 개 씬의 프롬프트와 해상도를 한 번에 수정하고, 글로벌 프리셋·작가 라이브러리·템플릿으로 새 프로젝트 세팅 시간을 줄이는 방법입니다.',
        keywords: ['찾기 및 변환', 'Ctrl+H', '일괄 삽입', '해상도 변경', '아티스트 태깅', '작가 분해', '작가 접두 전환', '글로벌 프리셋', '작가 라이브러리', '웹 검색', '씬 템플릿', '폴더 기본 템플릿', '프로젝트 일괄 생성', '프로젝트 탐색'],
        blocks: [
          { type: 'heading', text: '1. 여러 씬을 한 번에 손보는 대량 편집 도구' },
          {
            type: 'paragraph',
            text: '프로젝트 안의 여러 씬에서 태그를 교체하거나 공통 태그를 추가할 때는 씬마다 일일이 편집 창을 열지 말고 대량 편집 도구를 쓰세요.',
          },
          {
            type: 'table',
            headers: ['도구', '주요 역할', '위치'],
            rows: [
              ['찾기 및 변환 (`Ctrl+H`)', '프로젝트 안의 씬·프리셋에서 특정 태그를 찾아 다른 태그로 치환합니다. **정확 일치**를 켜면 쉼표로 구분된 태그 단위만 바꿉니다.', '씬 툴바 **찾기·변환** (`Ctrl+H`)'],
              ['일괄 삽입', '선택한 씬들의 프롬프트 맨 앞이나 맨 뒤에 원하는 태그를 한 번에 덧붙입니다.', '씬 툴바 **일괄 삽입**'],
              ['해상도 변경', '선택한 씬(또는 전체 씬)의 생성 해상도를 한 번에 바꿉니다.', '씬 툴바 **해상도** (모바일은 **더보기**)'],
              ['작가 분해 · 작가 접두 전환', '여러 작가 태그를 분해해 각각 테스트 씬으로 나누거나, 프롬프트 속 작가 태그의 `artist:` 접두사를 일괄로 붙이고 뗍니다.', '씬 툴바 `⋯` **더보기**'],
              ['아티스트 태깅 (PC 전용)', '참고 이미지의 그림체와 비슷한 작가 태그 후보를 분석해 추천합니다.', '씬 툴바 `⋯` **더보기**'],
            ],
          },
          {
            type: 'steps',
            items: [
              {
                title: '찾기 및 변환으로 태그 일괄 교체',
                body: 'PC에서는 `Ctrl+H`를 누르거나 씬 툴바의 **찾기·변환**을 여세요. 찾을 문구와 바꿀 문구를 입력한 뒤 일치 목록을 확인하고 적용합니다.',
                locate: { targetId: 'find-replace', label: '찾기 및 변환 위치 보기' },
              },
              {
                title: '일괄 삽입으로 공통 태그 덧붙이기',
                body: '**일괄 삽입**을 열고 창 안에서 수정할 씬을 선택하세요. 씬 목록에서 미리 선택한 항목은 이어지지 않습니다. 태그를 입력하고 **앞에 추가** 또는 **뒤에 추가**와 대상 열을 고른 뒤 **적용**을 누르세요.',
                locate: { targetId: 'batch-insert', label: '일괄 삽입 위치 보기' },
              },
            ],
          },
          { type: 'heading', text: '2. 그림체와 작가 태그 가져오기' },
          {
            type: 'paragraph',
            text: '상단 탭의 공용 보관함에 화풍과 작가 태그를 모아 두면 어느 프로젝트로 옮겨 가도 바로 꺼내 쓸 수 있습니다.',
          },
          {
            type: 'steps',
            items: [
              {
                title: '글로벌 프리셋',
                body: '다른 프로젝트에서도 쓸 그림체를 저장하고 불러옵니다. 캐릭터는 **캐릭터 프리셋 관리**에서, 씬 묶음은 **씬 템플릿**에서 관리하세요.',
                locate: { targetId: 'global-preset-tab', label: '글로벌 프리셋 탭 위치 보기' },
              },
              {
                title: '작가 라이브러리',
                body: '자주 쓰는 작가 태그와 참고 썸네일을 분류해 모아 두고, 원클릭 복사나 프롬프트 적용으로 빠르게 꺼내 씁니다.',
                locate: { targetId: 'artist-library-tab', label: '작가 라이브러리 탭 위치 보기' },
              },
              {
                title: '웹 검색 (PC 전용)',
                body: '앱 안의 내장 브라우저 탭에서 태그 사전이나 참고 자료를 바로 검색하고 복사할 수 있습니다. 모바일에서는 별도 탭 대신 기기 기본 브라우저를 사용하세요.',
              },
            ],
          },
          { type: 'heading', text: '3. 템플릿, 폴더 정리와 프로젝트 일괄 생성' },
          {
            type: 'paragraph',
            text: '같은 표정 세트를 다른 프로젝트에도 쓰려면 씬 템플릿으로 복사하세요. 캐릭터마다 프로젝트를 따로 만들려면 **일괄 생성**을 사용하세요.',
          },
          { type: 'diagram', id: 'routine-batch-template' },
          {
            type: 'steps',
            items: [
              {
                title: '씬 템플릿 저장과 적용',
                body: '프로젝트 바의 **씬 템플릿 → 현재 씬 전체로 만들기**로 저장하세요. 대상 프로젝트를 열고 **씬 템플릿 → 현재 프로젝트로 복사**를 누르면 기존 씬에 추가됩니다.',
                locate: { targetId: 'scene-template', label: '씬 템플릿 위치 보기' },
              },
              {
                title: '프로젝트 정리',
                body: '**프로젝트 탐색**에서 폴더를 만들고 프로젝트를 옮기거나 즐겨찾기에 추가하세요.',
                locate: { targetId: 'project-browser', label: '프로젝트 탐색 위치 보기' },
              },
              {
                title: '폴더 기본 템플릿 지정',
                body: '프로젝트 이름 옆에서 **프로젝트 목록**을 여세요. 폴더 메뉴에서 **기본 템플릿**을 선택하면 해당 폴더에 새로 만들 프로젝트의 시작 구성을 정할 수 있습니다.',
              },
              {
                title: '캐릭터별 프로젝트 일괄 생성',
                body: '새 폴더에 만들 때는 **프로젝트 목록 → 템플릿 관리**에서 템플릿을 열고 **일괄 생성** 탭에 새 폴더 이름을 입력하세요. 기존 폴더라면 해당 폴더의 **기본 템플릿 → 일괄 생성**을 여세요.',
                bullets: [
                  '전역 캐릭터 프리셋과 씬 템플릿을 고르세요. 캐릭터 2개와 씬 템플릿 3개를 고르면 프로젝트 6개가 만들어집니다.',
                  '한쪽만 선택해도 됩니다. 씬 템플릿을 고르지 않으면 기본 빈 씬으로 시작합니다.',
                ],
              },
            ],
          },
          {
            type: 'callout',
            tone: 'info',
            title: '모바일에서 찾는 위치',
            text: '모바일(V2)에서는 찾기 및 변환·일괄 삽입·해상도 변경이 씬 툴바 **더보기** 메뉴에 있으며, 프로젝트 탐색과 씬 템플릿은 상단 프로젝트 바에서 바로 열 수 있습니다.',
          },
          {
            type: 'links',
            title: '관련 안내',
            items: [
              { pageId: 'routine-character-preset', label: '2.4 캐릭터 프리셋 저장과 재사용' },
              { pageId: 'routine-quick-combo-queue', label: '2.6 퀵 수정과 빠른 조합·예약 제어' },
            ],
          },
        ],
      },
    ],
  },
  {
    id: 'advanced',
    name: '고급 기능 활용하기',
    pages: [
      {
        id: 'adv-combo',
        title: '조합 에디터',
        summary: '배경·표정·의상처럼 서로 독립된 조건을 열로 나누어, 모든 경우의 수 프롬프트를 한 번에 구성하는 방법입니다.',
        keywords: ['조합', '조합 에디터', '열', '조각', '미리보기', '장수'],
        blocks: [
          { type: 'paragraph', text: '3.1~3.2절은 이미지를 생성하지 않고 미리보기와 역할 배치만으로 점검할 수 있습니다. 3.3~3.5절은 앱 안에 남아 있는 생성 결과를 사용하며, 3.6~3.8절은 AI API 프로필·외부 MCP 또는 다계정 설정이 필요한 선택 기능입니다. 작업 전 기존 예약과 레퍼런스 활성 상태를 먼저 확인하세요.' },
          { type: 'heading', text: '1. 열과 조각 구성' },
          {
            type: 'steps',
            items: [
              {
                title: '새 씬에서 조합 에디터 열기',
                body: '**이미지생성** 탭에서 새 씬을 만들고 **씬 편집 → 조합 에디터**(모바일은 **조합** 탭)를 여세요.',
                bullets: ['첫 번째 칸은 씬의 중간 프롬프트와 연결되므로 기존 씬을 건드리지 않으려면 새 씬에서 시작하세요.'],
                locate: { targetId: 'scene-editor-combo', label: '조합 에디터 위치 보기' },
              },
              {
                title: '첫 번째 열(배경) 입력',
                body: '첫 열의 첫 칸에 `classroom`을 입력하고, 열 아래 **＋** 버튼으로 칸을 추가해 `park`를 입력하세요.',
                bullets: ['한 칸 안에 쉼표로 이어 쓰면 선택지가 나뉘지 않고 하나의 문장으로 들어갑니다.'],
              },
              {
                title: '두 번째 열(표정) 추가',
                body: '오른쪽 **열 추가**(모바일은 **＋열**)로 두 번째 열을 만드세요.',
                bullets: ['`smile`, `expressionless`, `surprised`를 각각 별도 칸(모바일은 **조각 추가**)에 입력하세요.'],
              },
            ],
          },
          { type: 'diagram', id: 'adv-combo' },
          { type: 'heading', text: '2. 조합 수 검산과 일부 비활성화' },
          {
            type: 'steps',
            items: [
              {
                title: '조합 미리보기 확인',
                body: '**조합 미리보기**(모바일은 **미리보기 6종**)에서 배경 2개 × 표정 3개 = 총 6종이 나오는지 확인하세요.',
                bullets: ['**최종 프롬프트 미리보기**에서는 상위 프롬프트와 캐릭터 설정까지 합쳐진 전체 문장을 볼 수 있습니다.'],
                locate: { targetId: 'scene-editor-preview', label: '최종 프롬프트 미리보기 위치 보기' },
              },
              {
                title: '특정 조각만 잠시 끄기',
                body: '`park` 칸의 **활성화**를 끄면 교실 배경의 3종만 남습니다. 조합 수가 `0종`으로 나온다면 활성화된 칸이 하나도 없는 열이 있는지 확인하세요.',
              },
            ],
          },
          {
            type: 'callout',
            tone: 'warn',
            title: '주의',
            text: '생성 장수는 `조합 수 × 하단 생성 개수`로 계산됩니다. 6종 조합에서 생성 개수가 `2`이면 총 12장이 예약됩니다. 편집 창 안의 **▶** 버튼은 첫 조합 1장만 실행하며, 전체 조합을 생성하려면 편집 창을 닫고 카드의 **예약 추가**를 누른 뒤 예약 수를 확인하세요.',
          },
          { type: 'links', title: '관련 안내', items: [{ pageId: 'routine-prompt-piece', label: '2.2 프롬프트 조각' }, { pageId: 'adv-scene-roles', label: '3.2 씬 캐릭터 역할·위치 지정·조각 캐릭터' }] },
        ],
      },
      {
        id: 'adv-scene-roles',
        title: '씬 캐릭터 역할·위치 지정·조각 캐릭터',
        summary: '메인 기본 캐릭터 외형을 유지한 채 씬마다 다른 표정과 동작을 섞거나 대체하고, 캔버스 위 좌표 배치와 조합 조각별 조건부 캐릭터 태그까지 제어하는 방법입니다.',
        keywords: ['씬 캐릭터 역할', '기본만', '혼합', '씬 전용', '대체', '캐릭터 위치 지정', '좌표', '조각 캐릭터 프롬프트'],
        blocks: [
          { type: 'heading', text: '1. 씬 캐릭터 역할 3가지 모드와 순서 매칭' },
          {
            type: 'paragraph',
            text: '씬 편집 창의 **캐릭터 역할** 탭에서는 메인 패널에 등록한 기본 캐릭터와 이 씬의 캐릭터 설정을 어떻게 합칠지 3가지 모드 중 고를 수 있습니다.',
          },
          {
            type: 'table',
            headers: ['모드', '동작 방식', '추천 상황'],
            rows: [
              ['기본만', '메인 패널의 기본 캐릭터 프롬프트만 그대로 사용합니다.', '대부분의 일반 씬에서 기본 외형을 그대로 유지할 때'],
              ['혼합', '같은 번호의 기본 캐릭터 뒤에 이 씬 역할의 동작·네거티브·좌표를 자동으로 덧붙입니다.', '2인 이상 장면에서 기본 외형은 유지하고 씬마다 포즈·표정만 바꿀 때'],
              ['씬 전용', '메인에 직접 입력한 캐릭터를 이 씬 전용 캐릭터로 완전히 대체합니다(적용된 캐릭터 프리셋은 유지).', '특정 씬에만 전혀 다른 등장인물 구성을 넣을 때'],
            ],
          },
          {
            type: 'steps',
            items: [
              {
                title: '기본 캐릭터 순서로 역할 번호 맞추기',
                body: '**혼합** 모드에서는 `1번 기본 캐릭터 + 1번 씬 역할`, `2번 기본 캐릭터 + 2번 씬 역할`처럼 같은 번호끼리 짝지어집니다. 상단의 **기본 캐릭터 프롬프트** 목록에서 순서를 바꾸면(PC는 드래그 또는 화살표, 모바일은 화살표) 혼합을 쓰는 모든 씬의 대응 순서가 함께 바뀝니다.',
                locate: { targetId: 'scene-card-edit', label: '씬 편집 위치 보기' },
              },
              {
                title: '캐릭터 위치 지정 오버레이로 좌표 배치',
                body: '**위치 지정 창 열기**를 누르면 최근 생성 이미지나 빈 캔버스 위에 안내선(`없음`, `삼등분`, `황금비`, `격자`)과 함께 각 캐릭터의 번호 마커가 뜹니다. 마커를 끌거나 원하는 위치를 눌러 좌표를 지정하세요.',
                bullets: [
                  '좌표가 실제 생성에 반영되려면 메인 패널의 **캐릭터 프롬프트** 창에서 **캐릭터 위치 지정 모드**가 켜져 있어야 합니다. 꺼져 있으면 편집 창에 미전송 안내가 표시됩니다.',
                ],
                locate: { targetId: 'character-prompt', label: '캐릭터 프롬프트 위치 보기' },
              },
            ],
          },
          { type: 'heading', text: '2. 조합 조각마다 다르게 붙는 조각 캐릭터 프롬프트' },
          {
            type: 'paragraph',
            text: '조합 에디터의 각 조각 카드 안에서도 특정 번호의 캐릭터 뒤에 덧붙일 태그를 따로 지정할 수 있습니다. 예를 들어 표정 열의 조각마다 `1번 캐릭터`에 다른 표정이나 소품 태그를 연결하면 조합이 전개될 때 자동으로 해당 캐릭터에게만 적용됩니다.',
          },
          { type: 'diagram', id: 'adv-scene-roles' },
          {
            type: 'callout',
            tone: 'warn',
            title: '미반영 경고 확인',
            text: '조각 캐릭터 프롬프트에서 지정한 번호(예: `3번`)에 해당하는 활성 캐릭터가 현재 씬에 없으면 해당 조각 태그는 생성에 반영되지 않으며 경고 표시가 뜹니다. 예약 전 **최종 프롬프트 미리보기**에서 캐릭터별 합성 결과를 확인하세요.',
          },
          {
            type: 'links',
            title: '관련 안내',
            items: [
              { pageId: 'adv-combo', label: '3.1 조합 에디터' },
              { pageId: 'routine-character-prompt', label: '2.3 캐릭터 프롬프트' },
            ],
          },
        ],
      },
      {
        id: 'adv-i2i',
        title: '이미지 투 이미지',
        summary: '이미 생성된 결과의 구도와 포즈를 참고해 분위기·시간대·전체 디테일을 다시 그리는 방법입니다. 옷 색이나 작은 부위만 고치려면 다음 절의 **인페인트**를 사용하세요.',
        keywords: ['이미지 투 이미지', 'i2i', '변형', '이미지변형', '강도', '노이즈'],
        blocks: [
          { type: 'heading', text: '1. 원본 결과에서 변형 씬 생성' },
          {
            type: 'steps',
            items: [
              {
                title: '상세 보기에서 I2I 씬 만들기',
                body: '**이미지생성** 탭에서 기준이 될 결과 이미지를 크게 여세요.',
                bullets: ['상세 보기에서 **이미지 변형 → 이미지 변형 씬 생성 → 이미지 투 이미지**를 선택하세요. 모바일에서 보이지 않으면 상세 보기의 **더보기**를 여세요.', '프롬프트 구성을 물으면 **단일 프롬프트 (현재 방식)**를 고르세요.'],
                locate: { targetId: 'result-variant', label: '이미지 변형 위치 보기' },
              },
            ],
          },
          { type: 'diagram', id: 'adv-i2i' },
          { type: 'heading', text: '2. 프롬프트·강도 조절과 생성' },
          {
            type: 'steps',
            items: [
              {
                title: '프롬프트 수정',
                body: '새 변형 편집 창에서 원본 이미지와 **프롬프트**를 확인하세요.',
                bullets: ['바꿀 분위기 태그(예: `park, sunset, evening`)를 넣고 기존과 충돌하는 낮 시간 표현은 정리하세요.'],
              },
              {
                title: '강도 조절',
                body: '**강도**는 현재 값을 먼저 확인한 뒤 조금씩 조절하세요.',
                bullets: ['원본과 너무 비슷하면 강도를 높이고, 포즈나 구도까지 크게 무너지면 강도를 낮추세요.'],
              },
              {
                title: '저장 및 변형 탭에서 예약',
                body: '**저장**을 누른 뒤 **이미지변형** 탭에서 원본 씬 이름에 번호가 붙은 새 씬을 찾으세요.',
                bullets: ['비교가 필요할 때만 해당 씬을 1장 예약하고 하단에서 생성을 시작하세요.'],
              },
            ],
          },
          {
            type: 'callout',
            tone: 'info',
            title: '참고',
            text: '원본 이미지는 **이미지생성** 탭에 그대로 남습니다. 변형 씬은 편집 창을 열 때 이미 생성되며, 모델과 샘플링 설정은 생성 시점의 메인 사전 세팅을 따릅니다.',
          },
          { type: 'links', title: '관련 안내', items: [{ pageId: 'adv-inpaint', label: '3.4 인페인트' }, { pageId: 'adv-variant-deep', label: '3.5 변형 씬 심화' }] },
        ],
      },
      {
        id: 'adv-inpaint',
        title: '인페인트',
        summary: '이미지에서 다시 그리고 싶은 영역만 마스크로 칠해 부분적으로 수정하는 방법입니다.',
        keywords: ['인페인트', '인페인팅', '마스크', '브러시', '지우개', '부분 수정'],
        blocks: [
          { type: 'heading', text: '1. 인페인팅 씬 생성과 마스크 칠하기' },
          {
            type: 'steps',
            items: [
              {
                title: '원본에서 인페인트 씬 열기',
                body: '**이미지생성** 탭에서 수정할 결과 이미지를 크게 열고 **인페인팅 씬 생성**(모바일은 **인페인트**)을 누르세요.',
                bullets: ['프롬프트 구성을 물으면 **단일 프롬프트**를 선택하세요.'],
                locate: { targetId: 'result-inpaint', label: '인페인팅 씬 생성 위치 보기' },
              },
              {
                title: '브러시로 수정 영역 지정',
                body: '편집 창에서 **브러시**로 바꿀 부분(예: 상의)만 칠하세요.',
                bullets: ['얼굴·손·머리카락처럼 유지할 곳까지 칠했다면 **지우개**로 정리하세요.', '캔버스가 이동만 된다면 이동 모드에서 브러시 모드로 전환하세요.'],
              },
            ],
          },
          { type: 'diagram', id: 'adv-inpaint' },
          { type: 'heading', text: '2. 프롬프트 변경과 결과 확인' },
          {
            type: 'steps',
            items: [
              {
                title: '해당 부위 태그 수정',
                body: '프롬프트와 캐릭터 프롬프트에서 바꿀 요소(예: `yellow hoodie` → `blue hoodie`)를 수정하세요.',
              },
              {
                title: '저장 후 예약 및 경계 점검',
                body: '**저장**을 누르고 **이미지변형** 탭에서 해당 씬을 다시 열어 마스크 범위와 프롬프트를 확인하세요.',
                bullets: ['입력 이미지 크기와 비용을 확인한 뒤 그 씬만 1장 예약해 생성하세요.', '생성 결과에서 마스크 경계와 손가락·머리카락이 자연스럽게 이어졌는지 확인하세요.'],
              },
            ],
          },
          {
            type: 'callout',
            tone: 'warn',
            title: '주의',
            text: '편집 창을 `Esc`로 닫아도 칠한 마스크가 남을 수 있습니다. 처음부터 다시 칠하려면 **마스크 초기화**를 사용하세요. **결과 이미지를 원본으로 적용**을 누르면 이후 수정의 기준 원본이 교체되므로, 같은 원본으로 여러 시도를 비교할 때는 누르지 마세요.',
          },
          { type: 'links', title: '관련 안내', items: [{ pageId: 'adv-i2i', label: '3.3 이미지 투 이미지' }, { pageId: 'adv-variant-deep', label: '3.5 변형 씬 심화' }] },
        ],
      },
      {
        id: 'adv-variant-deep',
        title: '변형 씬 심화: Focused·조합 변형·미러·외부 편집기',
        summary: '얼굴이나 손처럼 작은 부위를 고해상도로 고치는 Focused Inpaint, 조합 모드 변형, 미러 캔버스, 일괄 적용과 PC 외부 편집기 연동까지 정리합니다.',
        keywords: ['Focused Inpaint', 'Focused 영역', '맥락 여백', '조합 변형', '실시간 공유', '복사 시점 고정', '미러 캔버스', '변형 일괄 적용', '외부 이미지 편집기'],
        blocks: [
          { type: 'heading', text: '1. Focused Inpaint (국소 부위 고해상도 수정)' },
          {
            type: 'paragraph',
            text: '큰 이미지에서 얼굴이나 손처럼 작은 부위를 그냥 인페인트하면 해상도가 부족해 뭉개지기 쉽습니다. 인페인트 편집 창의 **Focused 영역** 도구로 수정할 사각형만 지정하면 그 영역만 확대해 다시 그린 뒤 원본 자리에 합성합니다.',
          },
          {
            type: 'steps',
            items: [
              {
                title: 'Focused 영역 그리기와 맥락 여백 이해',
                body: '인페인트 편집 창에서 **Focused 영역** 도구를 켜고 수정할 부위를 드래그해 사각형을 만드세요. 사각형 안쪽에 표시되는 **빨간 띠(맥락 여백)**는 주변 화풍과 색감을 맞추기 위한 참조 전용 구역입니다.',
                bullets: [
                  '빨간 띠에 칠한 마스크는 생성 시 자동으로 제외됩니다. 사각형 안에 마스크를 따로 칠하지 않으면 빨간 띠 안쪽 전체를 인페인트합니다.',
                ],
                locate: { targetId: 'result-inpaint', label: '인페인팅 씬 생성 위치 보기' },
              },
            ],
          },
          { type: 'heading', text: '2. 조합 모드 변형과 미러 캔버스' },
          {
            type: 'table',
            headers: ['기능', '선택 옵션', '핵심 차이'],
            rows: [
              ['조합 모드 I2I · 인페인트', '**사전 세팅과 실시간 공유** vs **복사 시점 설정 고정**', '변형 씬에서도 조합 에디터(열·조각)를 씁니다. 공유 모드는 메인 사전 세팅 수정이 즉시 반영되고, 고정 모드는 생성 당시의 상위·하위·전역 네거티브를 보존합니다. 편집 창 머리에서 **조합 모드 켜기·끄기**로 전환할 수 있습니다.'],
              ['미러 캔버스', '**빈 캔버스(우측 빈 영역)** vs **이미지 복제(우측 복제 변형)**', '왼쪽에 기준 이미지를 두고 오른쪽 절반을 생성한 뒤 오른쪽만 자동 크롭합니다. 항상 현재 사전 세팅과 조합 에디터를 실시간 공유합니다.'],
            ],
          },
          { type: 'diagram', id: 'adv-variant-deep' },
          { type: 'heading', text: '3. 변형 씬 일괄 적용과 외부 이미지 편집기 (PC 전용)' },
          {
            type: 'steps',
            items: [
              {
                title: '이미지변형 탭에서 여러 씬 일괄 적용',
                body: '**이미지변형** 탭에서 여러 변형 씬을 선택한 뒤 우클릭 메뉴(또는 툴바 작업)로 강도, 노이즈, 마스크, 이미지 붙이기 등을 여러 씬에 한 번에 맞출 수 있습니다.',
                locate: { targetId: 'image-variant-tab', label: '이미지변형 탭 위치 보기' },
              },
              {
                title: 'PC 외부 이미지 편집기 자동 반영',
                body: 'PC에서는 **환경설정 → 저장·이미지**에서 포토샵·클립스튜디오·김프 등 외부 편집기를 지정해 둘 수 있습니다. 이미지 우클릭 메뉴에서 **이미지 편집**으로 열어 수정하고 저장하면 SDStudio가 변경을 감지해 자동으로 반영합니다.',
                bullets: [
                  '외부 편집기 자동 연동은 PC 전용입니다. 모바일에서는 기기 갤러리나 편집 앱에서 수정한 파일을 다시 불러와 사용하세요.',
                ],
                locate: { targetId: 'config-storage-tab', label: '환경설정 · 저장·이미지 위치 보기', platform: 'pc' },
              },
            ],
          },
          {
            type: 'links',
            title: '관련 안내',
            items: [
              { pageId: 'adv-i2i', label: '3.3 이미지 투 이미지' },
              { pageId: 'adv-inpaint', label: '3.4 인페인트' },
            ],
          },
        ],
      },
      {
        id: 'adv-ai-delegate',
        title: 'AI에게 맡기기',
        summary: '앱에 등록한 AI API 프로필을 사용해 자연어 요청으로 씬 프롬프트나 프리셋 문구를 작성·수정하는 방법입니다. NovelAI 이미지 생성 로그인과는 별도의 API 프로필이 필요합니다.',
        keywords: ['AI', 'AI에게 맡기기', 'API', '프로필', '계획', '되돌리기', '에이전트'],
        blocks: [
          { type: 'heading', text: '1. API 프로필과 권한 준비' },
          {
            type: 'steps',
            items: [
              {
                title: 'API 프로필 등록 및 연결 확인',
                body: '**환경설정 → 에이전트 → API → 프로필 추가**에서 서비스 종류, 모델, 인증 정보를 입력하고 저장하세요.',
                bullets: ['등록 후 **연결 확인**으로 정상 응답을 확인하세요. 연결 확인과 요청에는 해당 AI 서비스의 사용량이 소비됩니다.'],
                locate: { targetId: 'agent-api', label: 'API 설정 위치 보기' },
              },
              {
                title: '권한 모드 설정',
                body: '실습이나 변경안 검토가 목적이면 **자동화 모드**를 끄고 **환경설정 → 에이전트 → 권한**에서 권한 모드를 **계획**으로 두세요.',
                bullets: ['**계획** 모드에서는 원문을 직접 수정하지 않고 변경안만 보여 줍니다.'],
                locate: { targetId: 'agent-permission', label: '권한 설정 위치 보기' },
              },
            ],
          },
          { type: 'heading', text: '2. 씬에 작업 요청하고 결과 반영하기' },
          {
            type: 'steps',
            items: [
              {
                title: '대상 씬에서 AI에게 맡기기 열기',
                body: '**이미지생성** 탭에서 작업할 씬 하나만 선택(다른 씬 선택 해제)한 뒤 카드 메뉴를 여세요.',
                bullets: ['PC에서는 씬 카드를 우클릭해 **AI에게 맡기기**를 선택하세요.'],
              },
              {
                title: '요청 입력 및 실행',
                body: '요청 칸에 원하는 장면과 제약 조건을 적고 **맡기기**를 누르세요.',
                code: '배경은 공원, 표정은 미소, 동작은 한 손 흔들기로 짧은 영어 태그만 써 줘. 머리색과 옷은 추가하지 마.',
              },
              {
                title: '전후 비교 및 적용·되돌리기',
                body: '결과 화면에서 **이전**과 **이후**를 비교하세요.',
                bullets: ['**계획** 모드에서는 원문이 유지되므로 마음에 드는 표현만 직접 옮겨 적으세요.', '**편집 허용** 이상에서는 이미 반영되었을 수 있으므로 원하지 않으면 **되돌리기**를 누르세요.'],
              },
            ],
          },
          {
            type: 'callout',
            tone: 'info',
            title: '참고',
            text: '여러 씬이 선택된 상태에서는 카드 메뉴의 **AI에게 맡기기**가 숨겨질 수 있습니다. 프롬프트 입력칸 안의 AI 아이콘으로 진입하면 **수정할 프롬프트**에서 체크한 칸만 편집 대상이 되며, **선택하지 않은 프롬프트도 참고**를 켜면 다른 칸의 내용을 문맥으로 읽습니다.',
          },
          { type: 'diagram', id: 'adv-ai-delegate' },
          { type: 'links', title: '관련 안내', items: [{ pageId: 'adv-automation', label: '3.7 자동화 모드' }, { pageId: 'adv-mcp-chat-boost', label: '3.8 외부 MCP·앱 안 대화·다계정과 부스트' }] },
        ],
      },
      {
        id: 'adv-automation',
        title: '자동화 모드',
        summary: '작업 완료를 기다렸다가 후속 작업을 이어서 처리해야 할 때 전역 자동화 모드를 안전하게 켜고 끄는 방법입니다. 단발성 확인이나 텍스트 계산은 일반 대화만으로도 충분합니다.',
        keywords: ['자동화', '자동화 모드', '권한 무시', 'MCP', '한도', '소비 범위'],
        blocks: [
          { type: 'heading', text: '1. 자동화를 끄고 일반 대화부터 확인' },
          {
            type: 'steps',
            items: [
              {
                title: '안전 기본값 설정',
                body: '**환경설정 → 에이전트 → 권한**에서 **자동화 모드**를 끄고, 권한 모드는 **계획**, 프로젝트 열람 범위는 **프로젝트**로 설정하세요.',
                bullets: ['연습 프로젝트가 열린 상태에서 **에이전트 → API → 대화 열기**(또는 상단 **에이전트** 탭)로 들어가세요.'],
                locate: { targetId: 'agent-permission', label: '권한 설정 위치 보기' },
              },
              {
                title: '읽기 전용 요청으로 동작 확인',
                body: '씬 조회나 조합 장수 계산처럼 수정·생성 없는 요청을 보내 답변이 실제 씬과 일치하는지 확인하세요.',
              },
            ],
          },
          { type: 'heading', text: '2. 자동화 모드 한도 설정 및 종료 절차' },
          {
            type: 'steps',
            items: [
              {
                title: '한도와 소비 범위 먼저 지정',
                body: '자동화를 켜기 전에 실행 중인 다른 에이전트 작업과 대기열 예약이 없는지 확인하세요.',
                bullets: ['**자동화 모드** 설정에서 **생성 한도**(예: 연습 시 `1장`, `0`은 무제한)와 **Anlas 소비**(예: **무료 할당만**)를 지정하세요.', '생성 한도는 자동화가 켜져 있는 동안 연결된 모든 에이전트가 함께 공유합니다.'],
                locate: { targetId: 'agent-permission', label: '권한 설정 위치 보기' },
              },
              {
                title: '동의 후 켜기 및 작업 종료',
                body: '화면의 이용 조건과 계정 주의 사항을 확인하고 동의할 때만 **자동화 켜기**를 누르세요.',
                bullets: ['상단에 **자동화 · 권한 무시** 표시가 뜬 상태에서 작업을 진행하고, 끝나면 바로 **자동화 끄기**를 눌러 일반 권한 모드로 복귀하세요.'],
              },
            ],
          },
          {
            type: 'callout',
            tone: 'warn',
            title: '주의',
            text: '자동화 모드를 켜면 앱 안 대화와 연결된 MCP 에이전트가 일반 권한 모드를 무시하고 편집·생성을 시작할 수 있으며, 입력 중인 내용도 변경될 수 있습니다. 세 가지 중지 버튼의 범위가 다릅니다.',
          },
          { type: 'bullets', items: [
            '대화의 **중지**는 후속 AI 호출을 멈춥니다.',
            '**자동화 끄기**는 전역 자동화 권한을 해제합니다.',
            '하단 **생성 중지**는 이미 시작된 이미지 생성을 멈춥니다.',
            '**무료 할당만**은 NovelAI 이미지 생성 범위이며, 연결한 AI 대화 API 비용은 별도로 청구됩니다.',
          ] },
          { type: 'diagram', id: 'adv-automation' },
          { type: 'links', title: '관련 안내', items: [{ pageId: 'adv-ai-delegate', label: '3.6 AI에게 맡기기' }, { pageId: 'adv-mcp-chat-boost', label: '3.8 외부 MCP·앱 안 대화·다계정과 부스트' }] },
        ],
      },
      {
        id: 'adv-mcp-chat-boost',
        title: '외부 MCP 연결·앱 안 대화·다계정과 부스트',
        summary: 'PC에서 Claude·Codex 등 외부 AI 도구를 MCP로 연결하는 방법, 앱 안 에이전트 대화 활용법, 다계정 자동 순회와 부스트 모드 및 생성 간격 설정을 정리합니다.',
        keywords: ['MCP', 'Claude 데스크톱', 'Claude Code', 'Codex', '앱 안 대화', '에이전트 탭', '위젯', '프로젝트 열람 범위', '다계정', '자동 순회', '부스트 모드', '생성 간격'],
        blocks: [
          { type: 'heading', text: '1. PC 외부 AI 도구 연결 (MCP · PC 전용)' },
          {
            type: 'paragraph',
            text: 'PC에서는 SDStudio의 로컬 MCP 서버를 켜 Claude 데스크톱, Claude Code, Codex, Cursor, Gemini CLI 같은 외부 AI 앱이 현재 프로젝트의 씬·프롬프트·축소 이미지를 직접 읽고 편집하도록 연결할 수 있습니다.',
          },
          {
            type: 'steps',
            items: [
              {
                title: 'MCP 연결 켜기와 클라이언트 등록',
                body: '**환경설정 → 에이전트 → MCP**에서 **MCP 연결 켜기**를 켜세요. Claude 데스크톱은 **Claude 데스크톱에 연결** 버튼으로 확장 파일을 바로 설치할 수 있으며, Claude Code는 연결 명령 복사, Codex나 기타 도구는 제공되는 설정 스니펫을 붙여 넣어 연결합니다.',
                bullets: [
                  '외부 MCP 연결은 PC 전용입니다. Android에서는 아래의 **앱 안 대화**를 사용하세요.',
                  '접속 토큰과 연결 명령에는 로컬 제어 권한이 들어 있으므로 다른 사람에게 공유하지 마세요.',
                ],
                locate: { targetId: 'agent-connection', label: '에이전트 · MCP 위치 보기', platform: 'pc' },
              },
              {
                title: '앱 안 에이전트 대화와 열람 범위 설정',
                body: 'API 프로필을 등록하면 상단 **에이전트** 탭(PC는 작은 창 위젯 전환 지원)에서 바로 대화하며 이미지를 첨부해 검수하거나, 커스텀 작성 지침을 적용할 수 있습니다. **권한** 구획에서 프로젝트 열람 범위를 **프로젝트 · 폴더 · 전체** 중 작업 범위에 맞게 제한하세요.',
                locate: { targetId: 'agent-chat-tab', label: '에이전트 대화 탭 위치 보기' },
              },
            ],
          },
          { type: 'heading', text: '2. 다계정 자동 순회, 부스트 모드와 생성 간격' },
          {
            type: 'paragraph',
            text: '여러 NovelAI 토큰을 등록해 두면 할당량 관리와 생성 속도를 목적에 맞게 설정할 수 있습니다. 단, **다중 토큰 자동 순회**와 **부스트 모드**는 서로 동시에 켤 수 없는 상호 배타 설정입니다.',
          },
          {
            type: 'table',
            headers: ['기능', '동작 방식', '위치 및 주의'],
            rows: [
              ['다중 토큰 자동 순회', '한 계정의 무료 할당량이 기준 이하로 내려가면 저장된 다음 계정으로 자동 전환합니다.', '**환경설정 → 로그인** (부스트 모드와 동시 사용 불가)'],
              ['부스트 모드 (방식 A · B)', '저장된 여러 계정으로 동시에 생성합니다. **A(배수)**는 모든 계정이 같은 예약을 받아 계정 수만큼 생성하고, **B(분할)**는 예약을 계정 수로 나눠 빠르게 끝냅니다.', '**환경설정 → 로그인** (참여 범위: 무료 할당만 / 추가 충전까지 / Anlas까지)'],
              ['생성 간격', '연속 생성 요청 사이의 기본 대기 시간과 무작위 여유(지터)를 설정해 과도한 연속 요청을 줄입니다.', '**환경설정 → 시스템 → 생성 간격**'],
            ],
          },
          { type: 'diagram', id: 'adv-mcp-chat-boost' },
          {
            type: 'steps',
            items: [
              {
                title: '로그인 탭에서 다계정·부스트 설정 확인',
                body: '**환경설정 → 로그인**에서 토큰 프로필이 2개 이상 등록돼 있는지 확인하고, 필요에 따라 자동 순회 또는 부스트 모드와 참여 범위를 설정하세요.',
                locate: { targetId: 'config-login-tab', label: '환경설정 · 로그인 위치 보기' },
              },
              {
                title: '시스템 탭에서 생성 간격 점검',
                body: '대량 예약을 오래 돌릴 때는 **환경설정 → 시스템**의 **생성 간격**에서 기본 대기 시간과 무작위 간격이 너무 짧지 않은지 확인하세요.',
                locate: { targetId: 'config-system-tab', label: '환경설정 · 시스템 위치 보기' },
              },
            ],
          },
          {
            type: 'callout',
            tone: 'warn',
            title: '계정 정책 주의',
            text: '다계정 동시 생성(부스트 모드)이나 자동화 도구의 과도한 연속 요청은 NovelAI 이용 약관상 제재나 계정 정지 위험이 있을 수 있습니다. 부스트 실행 중에는 계정 수동 전환과 토큰 삭제가 잠기며, 모든 사용 책임은 사용자에게 있습니다.',
          },
          {
            type: 'links',
            title: '관련 안내',
            items: [
              { pageId: 'adv-ai-delegate', label: '3.6 AI에게 맡기기' },
              { pageId: 'adv-automation', label: '3.7 자동화 모드' },
            ],
          },
        ],
      },
    ],
  },
  {
    id: 'reference',
    name: '기능 찾아보기',
    pages: [
      {
        id: 'ref-project-scene',
        title: '프로젝트와 씬',
        summary: '프로젝트 관리와 씬 카드 조작의 진입 경로와 차이를 정리합니다.',
        keywords: ['프로젝트', '폴더', '씬', '연필', '퀵 수정', '씬 편집', '선택 모드', '검색'],
        blocks: [
          { type: 'paragraph', text: '화면 레이아웃(모던·사이드바·컴팩트·클래식)에 따라 버튼이 툴바에 바로 보이거나 **⋯** / **더보기** 메뉴 안에 들어갈 수 있습니다.' },
          {
            type: 'feature',
            title: '신규 프로젝트·불러오기',
            path: '프로젝트 도구 줄 또는 좌측 프로젝트 사이드바',
            mobile: '상단 프로젝트 선택 줄 → **⋯** 확장',
            note: '백업(.tar)·프로젝트(.json) 모두 여기서 진입합니다.',
            targets: ['new-project', 'import-project'],
            pageId: 'start-import',
          },
          {
            type: 'feature',
            title: '씬 추가',
            path: '**이미지생성** 탭의 점선 **새 씬** 카드 또는 **씬 추가**',
            note: '여러 줄을 입력하면 한 번에 여러 씬을 만듭니다.',
            targets: ['add-scene'],
            pageId: 'start-scene-queue',
          },
          {
            type: 'feature',
            title: '씬 결과 목록 열기',
            path: '씬 **카드 본문** 클릭',
            mobile: '씬 **카드 본문** 탭',
            note: '선택 모드가 켜져 있으면 선택 표시만 바뀝니다.',
            targets: ['scene-card-body'],
            pageId: 'start-result-export',
          },
          {
            type: 'feature',
            title: '퀵 수정(연필 아이콘) · 조합 퀵 토글',
            path: '씬 카드 위쪽 연필 아이콘 · 퍼즐 아이콘',
            note: '연필 창에서 조합 펼치기로 원하는 조합 조각을 바로 고치거나 전체 조합 에디터로 확장할 수 있습니다. 퍼즐 버튼은 카드 위에서 조합 조각을 바로 켜고 끕니다.',
            targets: ['scene-quick-edit'],
            pageId: 'ref-mini-tools',
          },
          {
            type: 'feature',
            title: '전체 씬 편집',
            path: '씬 카드에 마우스 올림 → **씬 편집**',
            mobile: '씬 카드 하단 버튼 줄 → **씬 편집**',
            note: '중간 프롬프트, 조합 에디터, 미리보기, 1장 즉시 생성을 제공합니다.',
            targets: ['scene-card-edit'],
            pageId: 'adv-combo',
          },
          {
            type: 'feature',
            title: '씬 검색·보기 방식',
            path: '씬 툴바의 **검색** · 오른쪽 보기 방식 드롭다운(좁은 창에서는 툴바 또는 **⋯** 더보기)',
            mobile: '씬 도구 줄 또는 **더보기** → **보기 방식**. V2에서는 하단 **더보기**를 여세요.',
            note: '드롭다운에는 현재 보기 방식이 표시됩니다. **씬 카드**를 선택하면 카드로 돌아갑니다.',
            targets: ['scene-search', 'scene-view-mode'],
          },
        ],
      },
      {
        id: 'ref-prompt-char',
        title: '프롬프트와 캐릭터',
        summary: '프롬프트 조립 순서와 관련 편집 기능의 위치를 정리합니다.',
        keywords: ['프롬프트', '상위', '하위', '추가', '중간', '네거티브', '조각', '캐릭터'],
        blocks: [
          { type: 'heading', text: '1. 기본 프롬프트 조립 순서' },
          { type: 'paragraph', text: '최종 프롬프트는 기본적으로 **상위 → 추가 → 중간 → 하위** 순서로 합쳐집니다.' },
          { type: 'bullets', items: [
            '**상위·하위 프롬프트**: 현재 선택한 메인 사전 세팅에 속하며, 같은 설정을 쓰는 모든 씬에 적용됩니다.',
            '**추가 프롬프트**: 현재 프로젝트 전체에 적용됩니다. 기본으로 접혀 있으므로 **작성됨** 표시를 확인하세요.',
            '**중간 프롬프트**: 해당 씬 하나에만 적용됩니다.',
          ] },
          { type: 'heading', text: '2. 주요 편집 기능 경로' },
          {
            type: 'feature',
            title: '사전 세팅 전환·복제',
            path: '메인 패널의 사전 세팅 이름 클릭',
            note: '그림체별 상위·하위 프롬프트 분리',
            targets: ['preset-select'],
            pageId: 'routine-style-preset',
          },
          {
            type: 'feature',
            title: '프롬프트조각',
            path: '프로젝트 도구 → **프롬프트조각**',
            note: '반복 태그를 `<그룹.이름>`으로 참조(로컬 우선)',
            targets: ['piece-editor'],
            pageId: 'routine-prompt-piece',
          },
          {
            type: 'feature',
            title: '캐릭터 프롬프트 · 씬 캐릭터 역할',
            path: '메인 패널 → **캐릭터 프롬프트 열기**, 씬 편집 → **캐릭터 역할**',
            note: '다인 장면에서 인물별 외형·표정 분리, 씬별 혼합/전용 역할과 위치 지정 지원',
            targets: ['character-prompt'],
            pageId: 'adv-scene-roles',
          },
          {
            type: 'feature',
            title: '캐릭터 프리셋 관리',
            path: '프로젝트 도구 → **캐릭터 프리셋 관리**',
            note: '고정 캐릭터 외형을 로컬·글로벌에 저장해 재사용',
            targets: ['character-presets'],
            pageId: 'routine-character-preset',
          },
          {
            type: 'feature',
            title: '캐릭터 레퍼런스',
            path: '메인 패널 → **캐릭터 레퍼런스 설정 열기**',
            note: '참고 이미지 첨부 및 활성 개수 관리',
            targets: ['character-reference'],
            pageId: 'routine-reference',
          },
          {
            type: 'feature',
            title: '바이브',
            path: '메인 패널 → **바이브 이미지 설정 열기**',
            note: 'V5 또는 캐릭터 레퍼런스 사용 중에는 설정할 수 없습니다.',
            targets: ['vibe-editor'],
          },
          {
            type: 'feature',
            title: '프롬프트 문법 도움말',
            path: '**상위 프롬프트** 옆 **?** 아이콘',
            note: '가중치, 삽입, 주석·줄바꿈 문법 빠른 확인',
            targets: ['prompt-syntax'],
          },
        ],
      },
      {
        id: 'ref-gen-variant',
        title: '생성과 변형',
        summary: '예약, 실행, 퀵 생성, 이미지 변형 탭의 경로와 기준을 정리합니다.',
        keywords: ['예약', '대기열', '생성', '퀵 생성', '변형', '미러', '부스트', '비용'],
        blocks: [
          {
            type: 'feature',
            title: '단건 예약·생성',
            path: '씬 카드 **예약 추가** → 하단 **생성 시작**',
            note: '생성 개수 × 조합 수만큼 대기열에 등록 후 순차 실행',
            targets: ['scene-card-queue-add', 'gen-start-button'],
            pageId: 'start-generate',
          },
          {
            type: 'feature',
            title: '일괄 예약 · 부분 일괄 예약',
            path: '대상 씬 선택 → **씬 일괄 예약** 또는 옆 `▾` 메뉴',
            note: '선택된 씬이 없으면 전체 씬을 예약하며, `▾` 메뉴에서 빈 씬·즐겨찾기 없는 씬·예약 그룹별 예약 가능',
            targets: ['batch-queue'],
            pageId: 'routine-quick-combo-queue',
          },
          {
            type: 'feature',
            title: '퀵 생성',
            path: '상단 **퀵 생성** 탭',
            note: '현재 사전 세팅으로 빠르게 생성하며 결과·장수·해상도를 별도 보관',
            targets: ['quick-gen'],
            pageId: 'start-generate',
          },
          {
            type: 'feature',
            title: '이미지 투 이미지(I2I)',
            path: '결과 상세 보기 → **이미지 변형** → **이미지 변형 씬 생성** → **이미지 투 이미지**',
            note: '원본 구도·포즈를 참고해 전체 재구성(**이미지변형** 탭에 저장)',
            targets: ['result-variant'],
            pageId: 'adv-i2i',
          },
          {
            type: 'feature',
            title: '인페인트',
            path: '결과 상세 보기 → **인페인팅 씬 생성**(모바일 **인페인트**)',
            note: '브러시로 칠한 마스크 영역만 부분 수정(**이미지변형** 탭에 저장)',
            targets: ['result-inpaint'],
            pageId: 'adv-inpaint',
          },
          {
            type: 'feature',
            title: '미러',
            path: '결과 상세 보기 → **이미지 변형** → **이미지 변형 씬 생성** → **이미지 미러**',
            note: '왼쪽에 원본을 두고 오른쪽 영역을 다시 그리는 변형 씬 구성',
            targets: ['result-variant'],
            pageId: 'adv-variant-deep',
          },
          {
            type: 'feature',
            title: 'Opus·Anlas 확인',
            path: '상단 바 잔량 배지 및 **환경설정 → 로그인**',
            note: '무료 할당량, 추가 충전 할당량, Anlas 차감 여부 확인',
            targets: ['config-login-tab'],
            pageId: 'start-setup',
          },
        ],
      },
      {
        id: 'ref-result-manage',
        title: '결과 관리와 백업',
        summary: '생성 결과 선별, 휴지통 복원, 백업 경로를 정리합니다.',
        keywords: ['검수', '즐겨찾기', '다운로드', '휴지통', '복원', '백업', '드라이브', '내보내기'],
        blocks: [
          { type: 'heading', text: '1. 선별과 내보내기' },
          {
            type: 'feature',
            title: '이미지 검수·즐겨찾기',
            path: '씬 결과 목록에서 크게 보기, **★ 즐겨찾기**, 북마크, 순위 지정으로 후보를 추립니다.',
            targets: ['image-review'],
            pageId: 'start-result-export',
          },
          {
            type: 'feature',
            title: '다운로드·일괄 내보내기',
            path: '상세 보기의 **다운로드** 또는 선택 모드의 내보내기 도구로 파일을 저장합니다.',
            targets: ['result-download-button'],
            pageId: 'start-result-export',
          },
          {
            type: 'feature',
            title: '프로젝트 내보내기',
            path: '프로젝트 도구에서 JSON(설정·씬, 이미지 제외) 또는 TAR 백업(이미지 포함)으로 내보냅니다. Google 드라이브 연동은 **환경설정 → 드라이브**에서 설정합니다.',
            targets: ['export-project', 'config-drive-tab'],
            pageId: 'start-import',
          },
          {
            type: 'feature',
            title: '휴지통 복원',
            path: '이미지는 씬 결과 목록 → **휴지통** → **선택 복원**, 씬과 프로젝트는 각각 **씬 휴지통**과 **프로젝트 휴지통**에서 복원합니다.',
            targets: ['scene-trash', 'project-trash'],
          },
          { type: 'heading', text: '2. 휴지통 보관 기간' },
          { type: 'paragraph', text: '삭제한 항목은 아래 기간 동안 휴지통에 보관됩니다. 사람이 지운 항목과 에이전트가 지운 항목의 보관 기간은 동일합니다.' },
          {
            type: 'table',
            compact: true,
            headers: ['대상', '보관 기간', '만료 후 처리'],
            rows: [
              ['이미지', `**${IMAGE_RETENTION_DAYS}일**`, '자동 영구 삭제'],
              ['씬', `**${SCENE_RETENTION_DAYS}일**`, '자동 영구 삭제'],
              ['프로젝트 조각 · 사전 세팅 · 로컬 캐릭터 프리셋', `**${PROJECT_JSON_TRASH_RETENTION_DAYS}일**`, '자동 영구 삭제'],
              ['글로벌 프리셋 · 글로벌 캐릭터 프리셋', `**${GLOBAL_LIBRARY_TRASH_DAYS}일**`, '자동 영구 삭제'],
              ['프로젝트', `**${PROJECT_RETENTION_DAYS}일**`, '앱 시작 시 확인 창 표시(확인 없이 삭제하지 않음)'],
            ],
          },
        ],
      },
      {
        id: 'ref-mini-tools',
        title: '간편 도구 모음집 (예시 UI 체험)',
        summary: '한 줄로 이해할 수 있는 주요 편의 기능 8가지를 작은 예시 UI로 직접 눌러 보며 익히는 모음집입니다.',
        keywords: [
          '간편', '모음집', '예시', '체험', '검수', 'R', '토너먼트', '월드컵',
          '보기 방식', '이미지 뷰', '씬 별로', '가로 줄', '최근 순', '캡처', '격자',
          '내보내기 프리셋', '빠른 내보내기', 'WebP', '업스케일', '배경 제거',
          '북마크', '위치 이동', '복사', '되돌리기', 'Ctrl+Z', '자동완성',
          '퀵 수정', '조합 퀵 토글', '조합 펼치기',
        ],
        blocks: [
          {
            type: 'paragraph',
            text: '아래 체험 상자는 모두 예제 전용입니다. 버튼을 마음껏 눌러 보아도 실제 프로젝트, 이미지, 대기열에는 아무런 변화가 생기지 않습니다.',
          },
          { type: 'heading', text: '1. 카드 R 검수와 토너먼트(월드컵)' },
          {
            type: 'paragraph',
            text: '씬 카드 우상단의 **R** 버튼을 누르면 그 씬부터 키보드로 연속 검수합니다. 후보 이미지가 많아 고르기 어려울 때는 이미지 목록에서 **토너먼트**를 열어 1:1 비교로 최종 컷을 추릴 수 있습니다.',
          },
          { type: 'diagram', id: 'mini-review-tournament' },
          {
            type: 'feature',
            title: '이미지 검수 · 토너먼트 열기',
            path: '씬 카드 우상단 **R** 버튼, 씬 툴바 **이미지 검수**, 씬 결과 목록의 **토너먼트**',
            targets: ['image-review'],
            pageId: 'ref-shortcuts',
          },

          { type: 'heading', text: '2. 이미지 뷰 모드 3종 (씬 별로 · 가로 줄 · 최근 순)' },
          {
            type: 'paragraph',
            text: '씬 카드 대신 생성 결과 이미지를 중심으로 모아 보는 보기 방식입니다. 이미지를 누르면 중간 목록을 거치지 않고 크게 보기가 바로 열립니다.',
          },
          { type: 'diagram', id: 'mini-view-modes' },
          {
            type: 'feature',
            title: '보기 방식 전환',
            path: '씬 툴바 오른쪽 보기 방식 드롭다운 (모바일은 **더보기** → **보기 방식**)',
            note: '카드 화면으로 돌아가려면 **씬 카드**를 선택하세요.',
            targets: ['scene-view-mode'],
          },

          { type: 'heading', text: '3. 캡처 (여러 이미지 격자 한 장 합치기)' },
          {
            type: 'paragraph',
            text: '보이는 씬의 대표 이미지나 이미지 그리드의 결과를 한 줄 1~7장(최대 20줄) 격자 이미지 한 장으로 합쳐 저장합니다. 표정 시트나 비교표를 만들 때 유용합니다.',
          },
          { type: 'diagram', id: 'mini-capture' },
          {
            type: 'feature',
            title: '캡처 실행 경로',
            path: '씬 툴바 또는 이미지 목록의 **캡처** (툴바에 없으면 **⋯** / **더보기** 메뉴)',
            note: '열 수, 씬 이름 표시 여부, 여백을 정한 뒤 한 장의 파일로 저장합니다.',
          },

          { type: 'heading', text: '4. 내보내기 프리셋 · 빠른 내보내기' },
          {
            type: 'paragraph',
            text: '파일명 규칙, 씬별 폴더 분리 여부, 즐겨찾기 필터, 이미지 포맷을 프리셋으로 저장해 두고 **빠른 내보내기**로 한 번에 일괄 저장합니다.',
          },
          { type: 'diagram', id: 'mini-export-preset' },
          {
            type: 'feature',
            title: '내보내기 프리셋과 빠른 내보내기',
            path: '씬 툴바 **이미지 내보내기** · **빠른 내보내기**',
            note: '자주 쓰는 규칙을 기본 프리셋으로 지정해 두면 매번 옵션을 다시 고르지 않아도 됩니다.',
          },

          { type: 'heading', text: '5. WebP 변환 · NAI 업스케일 · 배경 제거' },
          {
            type: 'paragraph',
            text: '생성된 이미지를 메타데이터가 보존되는 **WebP**로 변환해 용량을 줄이거나, 우클릭 메뉴에서 **NAI 업스케일**·**배경 제거**를 실행할 수 있습니다.',
          },
          { type: 'diagram', id: 'mini-image-postprocess' },
          {
            type: 'feature',
            title: '이미지 변환·후처리 경로',
            path: '씬 툴바 **WebP 변환**, 이미지 우클릭 **NAI 업스케일** · **배경 제거** (**환경설정 → 저장·이미지**에서 자동 변환·배경 제거 품질 설정)',
            mobile: '새 이미지의 자동 변환은 **환경설정 → 시스템 → WebP 자동 변환**에서 설정하세요.',
            targets: ['config-storage-tab'],
            mobileTargets: ['config-system-tab'],
          },

          { type: 'heading', text: '6. 북마크 · 씬 위치 이동 · 다른 프로젝트로 씬 복사' },
          {
            type: 'paragraph',
            text: '씬이 수십 개로 늘어나면 작업 중인 씬에 **북마크**를 지정해 한 번에 점프할 수 있습니다. 씬 우클릭 메뉴에서는 선택한 씬을 다른 프로젝트로 그대로 복사할 수 있습니다.',
          },
          { type: 'diagram', id: 'mini-bookmark-copy' },
          {
            type: 'feature',
            title: '북마크와 씬 복사',
            path: '씬 카드 **북마크** · 툴바 **북마크된 씬으로 이동** · 씬 우클릭 **다른 프로젝트로 복사**',
            note: '씬 단축키 `Ctrl+B`로도 포커스된 씬의 북마크를 바로 켜고 끌 수 있습니다.',
            targets: ['scene-search'],
          },

          { type: 'heading', text: '7. 프롬프트 입력 편의 도구 · 전역 되돌리기' },
          {
            type: 'paragraph',
            text: '프롬프트 칸에서는 태그 자동완성, 칸 안 찾기·바꾸기, 가중치 조절(`Ctrl+↑`/`Ctrl+↓`), 주석 토글(`Ctrl+/`)을 쓸 수 있습니다. 실수로 지웠거나 바꾼 작업은 `Ctrl+Z`로 되돌립니다.',
          },
          { type: 'diagram', id: 'mini-prompt-tools' },
          {
            type: 'feature',
            title: '문법 도움말과 되돌리기',
            path: '**상위 프롬프트** 옆 **?** 아이콘 · 하단/상단 **되돌리기** 버튼(`Ctrl+Z` / `Ctrl+Y`)',
            targets: ['prompt-syntax'],
          },

          { type: 'heading', text: '8. 조합 퀵 토글 & 연필 퀵 수정(조합 펼치기)' },
          {
            type: 'paragraph',
            text: '씬 편집 창을 열지 않고도 카드 위 **퍼즐** 버튼으로 조합 조각을 바로 켜고 끄며 조합 수를 조절할 수 있습니다. **연필** 팝오버 안의 **조합 펼치기**를 누르면 특정 조각(`1-1`, `2-1` 등)만 골라 고치거나 전체 조합 에디터로 확장할 수 있습니다.',
          },
          { type: 'diagram', id: 'mini-quick-combo' },
          {
            type: 'feature',
            title: '카드 위 빠른 편집',
            path: '씬 카드 우상단 **연필(퀵 수정)** · 그 아래 **조합 퀵 토글**',
            targets: ['scene-quick-edit'],
            pageId: 'adv-combo',
          },
        ],
      },
      {
        id: 'ref-shortcuts',
        title: '키보드 조작과 단축키',
        summary: '씬 목록, 이미지 그리드·검수, 토너먼트, 프롬프트 입력칸과 전역 되돌리기에서 쓰는 실제 키보드·드래그 단축키를 정리합니다.',
        keywords: [
          '키보드', '단축키', '키 바인딩', 'Ctrl+Z', 'Ctrl+Y', '되돌리기', '다시 실행',
          'Space', 'Tab', 'Enter', 'Shift+드래그', 'Alt+드래그', 'Alt+→', 'H', '도움말',
        ],
        blocks: [
          {
            type: 'paragraph',
            text: 'PC에서는 마우스 클릭 없이 키보드만으로 씬 탐색, 이미지 넘겨 보기, 즐겨찾기, 예약과 실행, 검수 삭제까지 빠르게 처리할 수 있습니다. 아래 탭을 전환하거나 키워드로 원하는 단축키를 바로 찾아보세요.',
          },
          { type: 'diagram', id: 'mini-shortcuts-guide' },
          { type: 'heading', text: '1. 마우스와 함께 쓰는 조합 드래그' },
          {
            type: 'bullets',
            items: [
              '**`Shift` + 드래그**: 씬 목록에서 드래그한 영역에 포함된 씬의 다중 선택을 한 번에 해제합니다.',
              '**`Alt` + 드래그**: 드래그 영역 안에 포함된 씬들의 예약을 한꺼번에 제거합니다.',
              '**`Ctrl` + 클릭**: 개별 씬이나 이미지를 선택 목록에 추가하거나 뺍니다.',
            ],
          },
          { type: 'heading', text: '2. 단축키 도움말과 사용자 지정' },
          {
            type: 'steps',
            items: [
              {
                title: '작업 화면에서 바로 도움말 열기',
                body: '씬 목록, 이미지 그리드, 토너먼트 화면에서 **`H`** 키를 누르면 현재 화면에 해당하는 단축키 도움말 창이 오른쪽에 뜹니다.',
              },
              {
                title: '원하는 키 조합으로 바꾸기 (PC)',
                body: '**환경설정 → 단축키** 탭에서 기본 단축키를 원하는 키 조합으로 변경하거나 기본값으로 되돌릴 수 있습니다.',
                locate: { targetId: 'config-keybindings-tab', label: '환경설정 · 단축키 위치 보기', platform: 'pc' },
              },
            ],
          },
          {
            type: 'callout',
            tone: 'info',
            title: '참고',
            text: '프롬프트 입력칸에 커서가 들어가 있는 동안에는 씬 이동·예약 같은 화면 단축키가 가로채지 않고 일반 텍스트 입력이 우선 동작합니다. 입력칸을 벗어나면 화면 단축키가 다시 작동합니다.',
          },
          {
            type: 'links',
            title: '관련 안내',
            items: [
              { pageId: 'ref-mini-tools', label: '4.5 간편 도구 모음집 (예시 UI 체험)', note: 'R 검수·토너먼트·북마크·프롬프트 도구 체험' },
              { pageId: 'ref-advanced-settings', label: '4.7 화면·모델·드라이브·저장 고급 설정', note: '모델 전환·레이아웃·드라이브·저장 보호 안내' },
            ],
          },
        ],
      },
      {
        id: 'ref-advanced-settings',
        title: '화면·모델·드라이브·저장 고급 설정',
        summary: '모델 전환과 기본 생성 옵션, PC·모바일 레이아웃과 편집 모드, Google 드라이브 동기화 및 저장 보호·WebP 자동 변환 설정을 한곳에 정리합니다.',
        keywords: ['모델 전환', '4.5', '5', '5M', '샘플링', '투명 배경', '레이아웃', '모던', '사이드바', '컴팩트', '클래식', '모바일 V2', '편집 모드', '동반 버튼', '퀵 메뉴', '새 창', '드라이브', 'WebP 자동 변환', '저장 보호', '저장소 진단'],
        blocks: [
          { type: 'heading', text: '1. 모델 전환과 기본 생성 설정' },
          {
            type: 'table',
            headers: ['항목', '설정 위치', '설명'],
            rows: [
              ['모델 전환 (`4.5` · `5` · `5M`)', '상단 바 모델 버튼', '사용할 NovelAI 모델 계열을 즉시 전환합니다. 모델에 따라 샘플링 프로필과 지원 기능(바이브, 캐릭터 레퍼런스, 네거티브)이 자동으로 맞춰집니다.'],
              ['샘플링 · 품질/UC 프리셋', '메인 패널 **샘플링** 버튼', '스텝, 가이던스, 샘플러, 품질 태그와 네거티브 프리셋을 사전 세팅별로 관리합니다.'],
              ['투명 배경 · 새 씬 기본 해상도', '메인 패널 하단', 'V5 계열에서는 **투명 배경**을 켤 수 있습니다. 새 씬의 기본 해상도를 바꿔도 기존 씬 해상도는 일괄 적용할 때만 바뀝니다.'],
            ],
          },
          { type: 'heading', text: '2. 화면 레이아웃, PC 편집 모드와 다중 창' },
          {
            type: 'table',
            headers: ['항목', '지원 환경', '설명'],
            rows: [
              ['레이아웃 프리셋', 'PC 4종 / 모바일 2종', 'PC는 **클래식 · 컴팩트 · 프로젝트 사이드바 · 모던 사이드바**, 모바일은 **모바일 V2 · 클래식** 중 선택합니다.'],
              ['PC 편집 모드 · 동반 버튼', 'PC 전용', '**환경설정 → 레이아웃**에서 툴바 버튼 순서를 드래그해 배치하고, 프리셋 패널 옆 동반 슬롯에 자주 쓰는 버튼을 붙입니다.'],
              ['퀵 메뉴 · 새 창', '퀵 메뉴 공통 / 새 창 PC 전용', '자주 쓰는 도구를 모아 한 번에 여는 퀵 메뉴를 구성하거나, PC에서 **새 창**으로 두 프로젝트를 나란히 열어 작업합니다.'],
            ],
          },
          {
            type: 'feature',
            title: '레이아웃 · 툴바 · 퀵 메뉴 설정',
            path: '**환경설정 → 레이아웃** (모바일 툴바는 **환경설정 → 툴바**)',
            note: '글꼴, 화면 배율(PC), 커스텀 테마와 트루다크는 **환경설정 → 테마**에서 변경합니다.',
            targets: ['config-layout-tab'],
          },
          { type: 'diagram', id: 'ref-advanced-settings' },
          { type: 'heading', text: '3. Google 드라이브 동기화와 저장·복구 설정' },
          {
            type: 'steps',
            items: [
              {
                title: 'Google 드라이브 백업과 기기 간 동기화',
                body: '**환경설정 → 드라이브**에서 Google 계정을 연결하면 프로젝트 백업(.tar)을 드라이브에 올리거나 다른 기기에서 내려받아 복원할 수 있습니다. PC에서는 같은 탭의 고급 구획에서 로컬 동기화 폴더를 설정할 수 있습니다.',
                locate: { targetId: 'config-drive-tab', label: '환경설정 · 드라이브 위치 보기' },
              },
              {
                title: 'WebP 자동 변환과 저장 경로 (PC)',
                body: '**환경설정 → 저장·이미지**에서 WebP 자동 변환과 품질(1~100)을 설정하거나, 데이터 저장 경로를 바꾸고 이미지 캐시를 초기화할 수 있습니다.',
                locate: { targetId: 'config-storage-tab', label: '환경설정 · 저장·이미지 위치 보기', platform: 'pc' },
              },
              {
                title: '자동 저장 보호와 모바일 WebP 설정',
                body: '**환경설정 → 시스템 → 저장 보호**에서 저장소가 불안정할 때 자동 저장을 잠시 멈추도록 설정합니다. 이 설정을 꺼도 씬 유실이 의심되는 저장은 차단합니다. 모바일에서는 같은 탭에서 **WebP 자동 변환**과 품질(1~100)을 설정합니다.',
                locate: { targetId: 'config-system-tab', label: '환경설정 · 시스템 위치 보기' },
              },
              {
                title: '저장소 진단 (모바일)',
                body: '프로젝트가 보이지 않거나 권한 문제가 생겼을 때는 **환경설정 → 복구**의 저장소 진단으로 상태를 점검하세요.',
                locate: { targetId: 'config-recovery-tab', label: '환경설정 · 복구 위치 보기', platform: 'mobile' },
              },
            ],
          },
          {
            type: 'callout',
            tone: 'info',
            title: '설정 변경 후 저장 확인',
            text: '환경설정에서 값을 바꾸면 상단에 **저장 안 된 변경** 표시가 뜹니다. 창을 닫기 전에 하단 **저장** 버튼을 눌러 변경 사항을 확정하세요.',
          },
          {
            type: 'links',
            title: '관련 안내',
            items: [
              { pageId: 'ref-result-manage', label: '4.4 결과 관리와 백업' },
              { pageId: 'ref-shortcuts', label: '4.6 키보드 조작과 단축키' },
              { pageId: 'adv-mcp-chat-boost', label: '3.8 외부 MCP·앱 안 대화·다계정과 부스트' },
            ],
          },
        ],
      },
    ],
  },
  {
    id: 'troubleshoot',
    name: '문제 해결하기',
    pages: [
      {
        id: 'trouble-empty-queue',
        title: '예약된 작업이 없다고 나오는 경우',
        summary: '하단 **생성 시작**을 눌렀는데 **예약된 작업이 없습니다** 알림이 표시됩니다.',
        keywords: ['예약된 작업이 없습니다', '예약', '대기열', '생성 시작', '오류'],
        blocks: [
          { type: 'paragraph', text: '증상이 생기면 삭제나 초기화를 먼저 실행하지 말고, 아래 순서대로 안전한 확인부터 진행하세요.' },
          { type: 'heading', text: '확인 순서' },
          {
            type: 'steps',
            items: [
              {
                title: '대상 씬 카드의 예약 숫자 확인',
                body: '생성할 씬 카드에 예약 숫자가 표시되어 있는지 확인하세요. 숫자가 없으면 현재 이 씬에 대기 중인 예약이 없습니다.',
                bullets: [
                  '입력해 둔 프롬프트는 유지되므로 다시 작성할 필요는 없습니다.',
                ],
                locate: { targetId: 'scene-card-queue-add', label: '예약 추가 위치 보기' },
              },
              {
                title: '조합 에디터 활성화 상태 확인',
                body: '조합 에디터를 쓰는 씬에서 열 하나라도 활성화된 칸이 없으면 조합 수가 `0종`이 되어 예약이 들어가지 않습니다.',
                bullets: [
                  '**씬 편집 → 조합 에디터**에서 비어 있거나 모두 꺼진 열이 없는지 확인하세요.',
                ],
                locate: { targetId: 'scene-editor-combo', label: '조합 에디터 위치 보기' },
              },
              {
                title: '단건 예약과 퀵 생성 구분',
                body: '**퀵 생성** 탭에서 생성해도 일반 씬 카드에는 예약이 추가되지 않습니다. 일반 씬을 생성하려면 **이미지생성** 탭 카드에서 **예약 추가** 후 하단 **생성 시작**을 누르세요.',
              },
            ],
          },
          {
            type: 'callout',
            tone: 'info',
            title: '정상 상태',
            text: '카드의 예약 숫자와 하단 전체 남은 수가 `1` 이상으로 표시되면 예약이 등록된 상태입니다.',
          },
          {
            type: 'links',
            title: '관련 안내',
            items: [
              { pageId: 'start-generate', label: '1.4 이미지 생성과 실행 버튼 비교' },
              { pageId: 'adv-combo', label: '3.1 조합 에디터' },
            ],
          },
        ],
      },
      {
        id: 'trouble-missing-image',
        title: '생성한 이미지가 보이지 않는 경우',
        summary: '생성이 끝났는데 씬 목록에서 방금 만든 이미지를 찾지 못합니다.',
        keywords: ['이미지', '결과', '안 보여요', '사라짐', '퀵 생성', '선택 모드', '보기 방식'],
        blocks: [
          { type: 'heading', text: '확인 순서' },
          {
            type: 'steps',
            items: [
              {
                title: '현재 프로젝트와 씬 이름 확인',
                body: '다른 프로젝트가 열려 있거나 비슷한 이름의 다른 씬을 보고 있지 않은지 확인하세요.',
                bullets: [
                  '**이미지변형** 탭에서 생성한 **이미지 투 이미지**나 **인페인트** 결과는 해당 변형 씬에 저장됩니다.',
                ],
                locate: { targetId: 'scene-card-body', label: '씬 카드 위치 보기' },
              },
              {
                title: '퀵 생성 탭 확인',
                body: '**퀵 생성** 탭에서 만든 이미지는 일반 씬 카드가 아니라 **퀵 생성** 탭 안에 따로 보관됩니다.',
                locate: { targetId: 'quick-gen', label: '퀵 생성 위치 보기' },
              },
              {
                title: '선택 모드·보기 방식·필터 확인',
                body: '카드를 눌러도 목록이 열리지 않고 테두리만 바뀐다면 **선택 모드**를 끄세요.',
                bullets: [
                  '즐겨찾기 필터나 보기 방식 변경으로 일부 결과만 보이는 상태인지 확인하세요.',
                ],
                locate: { targetId: 'scene-view-mode', label: '보기 방식 위치 보기' },
              },
              {
                title: '히스토리·휴지통 확인',
                body: '최근 생성 이력은 **히스토리** 패널(모바일은 우측 히스토리 서랍)에서도 역추적할 수 있습니다.',
                bullets: [
                  `실수로 지웠다면 해당 씬 이미지 목록의 **휴지통** 탭(${IMAGE_RETENTION_DAYS}일 보관)에서 복원하세요.`,
                ],
              },
            ],
          },
          {
            type: 'links',
            title: '관련 안내',
            items: [
              { pageId: 'start-result-export', label: '1.5 결과 확인, 수정 재생성, 내보내기' },
              { pageId: 'ref-result-manage', label: '4.4 결과 관리와 백업' },
            ],
          },
        ],
      },
      {
        id: 'trouble-login',
        title: '로그인이 풀리거나 연결되지 않는 경우',
        summary: '상단에 **로그인필요**가 표시되거나, 로그인 상태가 `No` 또는 `? 알 수 없음`에서 넘어가지 않습니다.',
        keywords: ['로그인', '토큰', '만료', '연결', 'API 주소', '오류'],
        blocks: [
          { type: 'heading', text: '확인 순서' },
          {
            type: 'steps',
            items: [
              {
                title: '네트워크와 로그인 상태 확인',
                body: '네트워크 연결을 확인하고 **환경설정 → 로그인**에서 로그인 상태를 확인하세요.',
                locate: { targetId: 'config-login-tab', label: '로그인 위치 보기' },
              },
              {
                title: '여러 토큰 및 사용자 지정 API 주소 점검',
                body: '**고급(안전하지 않음) → API 주소 바꾸기**에서 사용자 지정 주소를 쓰면 토큰 검증과 잔량 확인이 제한됩니다. 공식 서버를 쓰려면 **공식 주소로 되돌리기**를 누르세요.',
                bullets: [
                  '**여러 토큰** 자동 순회를 사용 중이라면 만료된 토큰이 섞여 있지 않은지 각 토큰 상태를 확인하세요.',
                ],
              },
              {
                title: 'API 토큰 재발급 및 재입력',
                body: '공식 주소에서 기존 토큰으로 로그인할 수 없다면 **환경설정 → 로그인**의 **토큰 발급과 로그인 방법**을 따라 새 NovelAI API 토큰을 발급받으세요.',
                bullets: [
                  '앞뒤 공백이 들어가지 않게 **API 토큰으로 로그인** 칸에 붙여넣고 **토큰 로그인**을 누르세요.',
                ],
              },
            ],
          },
          {
            type: 'callout',
            tone: 'warn',
            title: '주의',
            text: '토큰이나 로그인 문제를 해결하려고 앱 데이터 폴더를 지우지 마세요. 토큰은 로그인 탭에서만 교체해도 충분합니다.',
          },
          {
            type: 'links',
            title: '관련 안내',
            items: [
              { pageId: 'start-setup', label: '1.1 로그인과 프로젝트 준비' },
            ],
          },
        ],
      },
      {
        id: 'trouble-storage',
        title: '저장 위치 변경 후 프로젝트가 보이지 않는 경우',
        summary: '저장 경로를 바꾼 뒤 또는 Android 권한 변경 후 기존 프로젝트 목록이 비어 보입니다.',
        keywords: ['저장 경로', '저장소', '프로젝트', '미인식', 'Android', '복구', '진단', '백업'],
        blocks: [
          {
            type: 'callout',
            tone: 'warn',
            title: '주의',
            text: '프로젝트가 보이지 않을 때 새 프로젝트로 같은 이름을 덮어쓰거나, 데이터 폴더를 임의로 삭제·초기화하지 마세요. 저장 경로를 바꿔도 기존 데이터는 자동으로 이동하지 않습니다.',
          },
          { type: 'heading', text: '확인 순서' },
          {
            type: 'steps',
            items: [
              {
                title: '재시작 보류 여부 확인 (PC)',
                body: '저장 경로를 바꾼 뒤 **나중에 재시작**을 골랐다면 앱을 완전히 닫고 다시 실행할 때까지 이전 경로를 유지합니다.',
                bullets: [
                  '**환경설정 → 저장·이미지**에서 **현재 저장경로**가 기존 데이터가 있는 폴더를 가리키는지 확인하세요.',
                ],
                locate: { targetId: 'config-storage-tab', label: '저장·이미지 위치 보기', platform: 'pc' },
              },
              {
                title: 'Android 파일 접근 권한 확인 (모바일)',
                body: 'Android 11 이상에서는 **모든 파일 접근** 권한이 해제되면 기존 프로젝트 폴더를 읽지 못합니다.',
                bullets: [
                  '권한 안내 화면이나 기기 앱 설정에서 파일 접근 권한을 허용한 뒤 앱을 다시 여세요.',
                ],
              },
              {
                title: '저장소 진단 실행 (Android)',
                body: '**환경설정 → 복구 → 저장소 진단**에서 **진단 실행**을 누르세요.',
                bullets: [
                  '진단 검사는 파일을 변경하거나 삭제하지 않습니다. 권한 상태와 데이터 인식 결과를 먼저 읽고, 복구 버튼은 내용을 확인한 뒤에만 누르세요.',
                ],
                locate: { targetId: 'config-recovery-tab', label: '복구 위치 보기', platform: 'mobile' },
              },
              {
                title: '해결되지 않을 때 멈출 지점',
                body: '기존 데이터를 찾지 못했다면 추가 작업을 중단하세요. 앱을 종료하고 기존 데이터 폴더 전체를 별도 위치에 복사해 백업한 뒤 저장 경로를 다시 확인하세요.',
              },
            ],
          },
          {
            type: 'links',
            title: '관련 안내',
            items: [
              { pageId: 'ref-result-manage', label: '4.4 결과 관리와 백업' },
              { pageId: 'start-import', label: '1.2 공유 자료로 시작 (빠른 사용)' },
            ],
          },
        ],
      },
    ],
  },
  {
    id: 'about',
    name: '버전과 지원 범위',
    pages: [
      {
        id: 'about-version',
        title: '설명서 기준 버전과 지원 범위',
        summary: '현재 앱 버전, 일반 이용자 지원 종료 시점, 이후 개발 방침을 안내합니다.',
        keywords: ['버전', '지원', '지원 종료', '업데이트', '정책'],
        blocks: [
          { type: 'heading', text: '1. 설명서 기준 버전' },
          { type: 'paragraph', text: `설명서 기준 버전은 **SDStudio v${packageInfo.version}**입니다.` },
          { type: 'bullets', items: [
            '일부 기능(예: MCP 연동, 앱 내 AI 대화, V5 레퍼런스)은 플랫폼(PC·Android)이나 선택한 NovelAI 모델에 따라 표시 범위가 다를 수 있습니다.',
          ] },
          { type: 'heading', text: '2. 일반 이용자 지원 종료 및 이후 개발 방침' },
          { type: 'bullets', items: [
            'SDStudio는 튜토리얼을 마무리하는 릴리스를 끝으로 **일반 이용자 대상 기술 지원과 기능 건의 대응을 종료**합니다.',
            '이후에는 개발자 본인의 사용 필요에 따라 비정기적으로 업데이트하며, 개인 사용을 중단할 경우 개발도 무기한 중단됩니다.',
            '별도의 업데이트 일정이나 기능 추가는 보장하지 않으므로, 문제가 생기면 5파트 **문제 해결하기**와 백업·진단 도구를 활용해 직접 점검하세요.',
          ] },
          {
            type: 'links',
            title: '관련 안내',
            items: [
              { pageId: 'trouble-empty-queue', label: '5.1 예약된 작업이 없다고 나오는 경우' },
              { pageId: 'trouble-missing-image', label: '5.2 생성한 이미지가 보이지 않는 경우' },
              { pageId: 'trouble-login', label: '5.3 로그인이 풀리거나 연결되지 않는 경우' },
              { pageId: 'trouble-storage', label: '5.4 저장 위치 변경 후 프로젝트가 보이지 않는 경우' },
              { pageId: 'ref-result-manage', label: '4.4 결과 관리와 백업' },
            ],
          },
        ],
      },
      {
        id: 'about-license',
        title: '라이선스와 외부 안내',
        summary: 'SDStudio 오픈소스 라이선스와 NovelAI 비공식 도구 안내를 확인합니다.',
        keywords: ['라이선스', 'MIT', 'NovelAI', '면책', '오픈소스'],
        blocks: [
          { type: 'heading', text: '1. 오픈소스 라이선스' },
          { type: 'bullets', items: [
            'SDStudio는 **MIT 라이선스**로 공개된 오픈소스 소프트웨어입니다.',
            '전체 라이선스 원문은 공개 저장소의 `LICENSE` 파일에서 확인할 수 있습니다.',
          ] },
          {
            type: 'feature',
            title: '공개 저장소',
            path: '**환경설정 → 시스템 → 업데이트와 정보 → GitHub: Dd154663/SDStudio**',
            targets: ['config-system-tab'],
          },
          { type: 'heading', text: '2. 비공식 도구 안내' },
          { type: 'bullets', items: [
            'SDStudio는 NovelAI 공식 앱이 아닌 개인 개발 프런트엔드 도구입니다.',
            '이미지 생성 비용(Anlas), Opus 구독 할당량, 계정 정책 및 이용 약관은 NovelAI의 정책을 따릅니다.',
            'AI 에이전트 기능에 연결한 외부 LLM API 비용과 이용 약관 역시 해당 제공자의 정책을 따릅니다.',
          ] },
        ],
      },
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
      case 'feature':
        out.push(b.title, b.path, b.mobile ?? '', b.note ?? '');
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
