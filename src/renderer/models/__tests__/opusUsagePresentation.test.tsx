import React from 'react';
import { presentOpusUsage } from '../opusUsagePresentation';
import OpusUsageMeter, { OpusUsageBar } from '../../componenets/OpusUsageMeter';

const status = (percent: number, isNegative = false) => ({
  percent,
  isNegative,
  timeUntilNextPercent: 0,
});
let render: (node: React.ReactNode) => string;
beforeAll(() => {
  const util = require('util');
  (global as any).TextEncoder ??= util.TextEncoder;
  (global as any).TextDecoder ??= util.TextDecoder;
  render = require('react-dom/server').renderToStaticMarkup;
});

test.each([
  [91, 1574],
  [88, 1522],
  [100, 1730],
  [111, 1920],
])('잔량 %s%%의 표준 생성 환산은 약 %s장', (percent, images) => {
  expect(presentOpusUsage(status(percent)).images).toBe(images);
});

test('미조회와 소진은 별개이며 음수 상태는 양수 퍼센트보다 우선한다', () => {
  expect(presentOpusUsage()).toMatchObject({
    text: '—',
    images: undefined,
    tone: 'gray',
  });
  expect(presentOpusUsage(status(42, true))).toMatchObject({
    text: '0%',
    images: 0,
    tone: 'red',
  });
  expect(presentOpusUsage(status(15), 20).tone).toBe('orange');
});

test('초과 잔량의 숫자는 유지한다', () => {
  const html = render(<OpusUsageMeter status={status(111)} />);
  expect(html).toContain('111%');
  expect(html).toContain('1,920');
  expect(html).toContain('11%p 초과');
});

test('미조회에는 소진 경고나 0장 추정을 표시하지 않는다', () => {
  const html = render(<OpusUsageMeter error="조회 실패" />);
  expect(html).toContain('조회 실패');
  expect(html).not.toContain('할당량 소진');
  expect(html).not.toContain('약 0장');
  expect(render(<OpusUsageBar />)).not.toContain('aria-valuenow');
});

test('실제 소진에는 Anlas 사용 안내를 표시한다', () => {
  expect(render(<OpusUsageMeter status={status(0)} />)).toContain(
    '생성 시 Anlas 사용',
  );
});

test('미구독은 X로 표시하고 잔량·예상 장수·소진 경고를 표시하지 않는다', () => {
  const unsubscribed = { ...status(100), opusSubscribed: false };
  expect(presentOpusUsage(unsubscribed)).toMatchObject({ text: 'X', percent: undefined, images: undefined, tone: 'gray' });
  const html = render(<OpusUsageMeter status={unsubscribed} />);
  expect(html).toContain('Opus 미구독');
  expect(html).not.toContain('100%');
  expect(html).not.toContain('약 ');
  expect(html).not.toContain('할당량 소진');
  expect(html).not.toContain('progressbar');
});

describe('추가 충전(purchasedPercent) 표시(2026-10-25)', () => {
  const boosted = (percent: number, purchasedPercent: number, isNegative = false) => ({
    opusSubscribed: true, percent, purchasedPercent, isNegative, timeUntilNextPercent: 0,
  });

  test('배지 글자는 합산, 상세는 「X% + Y%」, 예상 장수는 합산', () => {
    const view = presentOpusUsage(boosted(80, 100));
    expect(view).toMatchObject({
      text: '180%', detailText: '80% + 100%', percent: 180, free: 80, purchased: 100,
      images: Math.floor(180 * 17.3), tone: 'green', usingPurchased: false,
    });
  });

  test('무료 0·추가 충전 남음은 Anlas 문구 없이 「추가 충전분 사용 중」', () => {
    const view = presentOpusUsage(boosted(0, 100));
    expect(view).toMatchObject({ text: '100%', tone: 'green', usingPurchased: true });
    const html = render(<OpusUsageMeter status={boosted(0, 100)} />);
    expect(html).toContain('0% + 100%');
    expect(html).toContain('추가 충전분 사용 중');
    expect(html).not.toContain('Anlas 사용');
  });

  test('모두 소진(isNegative)이면 0%·빨강·Anlas 문구', () => {
    const view = presentOpusUsage(boosted(0, 100, true));
    expect(view).toMatchObject({ text: '0%', tone: 'red', purchased: 0 });
    expect(render(<OpusUsageMeter status={boosted(0, 100, true)} />)).toContain('생성 시 Anlas 사용');
  });

  test('「기본 한도 초과」는 무료분 기준', () => {
    const html = render(<OpusUsageMeter status={boosted(50, 100)} />);
    expect(html).not.toContain('초과');
    expect(render(<OpusUsageMeter status={boosted(111, 100)} />)).toContain('11%p 초과');
  });
});
