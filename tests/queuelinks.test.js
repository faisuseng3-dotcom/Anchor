// Kömätningens rena delar i src/main.js (docs/KOMATNING.md): länkarna från QR/NFC/köklockan, köfrågans notisknappar
// och den uppmätta kötiden när rapporterna inte ger minuter.
import { describe, it, expect, afterEach } from 'vitest';
import { parseQueueLink, queueNoticeAction, setQueueLive, setTestReports, venueWaitText, agreed, NOW } from './harness.js';
import { vi } from 'vitest';

describe('parseQueueLink', () => {
  it('QR-skylten, NFC-brickan och köklockan ger handling och ställe', () => {
    expect(parseQueueLink('https://qbar-app.vercel.app/ko/berns')).toEqual({ action: 'ko', venueId: 'berns' });
    expect(parseQueueLink('/inne/spy-bar/')).toEqual({ action: 'inne', venueId: 'spy-bar' });
    expect(parseQueueLink('qbar://gav-upp/berns')).toEqual({ action: 'gav-upp', venueId: 'berns' });
    expect(parseQueueLink('qbar://ko/berns?utm=x')).toEqual({ action: 'ko', venueId: 'berns' });
  });

  it('allt annat är ingen länk', () => {
    for (const url of ['/', '/ko/', '/radera/berns', 'qbar://ko/../x', 'https://evil.example/ko/berns/extra', null])
      expect(parseQueueLink(url)).toBeNull();
  });
});

describe('queueNoticeAction', () => {
  const ask = { venueId: 'berns', dwellId: 'd1', near: true };

  it('köfrågan: intervallen blir antal, gästlista och nej blir svar till telefonen', () => {
    expect(queueNoticeAction('QUEUE_ASK', ask, 'ahead-17')).toEqual({ venueId: 'berns', dwellId: 'd1', ahead: 17 });
    expect(queueNoticeAction('QUEUE_ASK', ask, 'guest')).toEqual({ venueId: 'berns', dwellId: 'd1', answer: 'guest' });
    expect(queueNoticeAction('QUEUE_ASK', ask, 'no')).toEqual({ venueId: 'berns', dwellId: 'd1', answer: 'no' });
    expect(queueNoticeAction('QUEUE_ASK', ask, 'ahead-0')).toBeNull(); // "Ingen kö" är ingen knapp: man står ju i kö
  });

  it('grannställen: bara en kandidat får väljas', () => {
    const pick = { candidates: ['sturecompagniet', 'hells-kitchen'], dwellId: 'd2' };
    expect(queueNoticeAction('QUEUE_PICK:sturecompagniet,hells-kitchen', pick, 'pick-hells-kitchen'))
      .toEqual({ venueId: 'hells-kitchen', dwellId: 'd2', open: true });
    expect(queueNoticeAction('QUEUE_PICK:x', pick, 'pick-berns')).toBeNull();
    expect(queueNoticeAction('QUEUE_PICK:x', pick, 'tap')).toEqual({ dwellId: 'd2', choose: pick.candidates });
  });

  it('"Är kön kvar?" startar ingen kö-session och tar bara kända intervall', () => {
    expect(queueNoticeAction('QUEUE_CHECK', { venueId: 'berns' }, 'check-0')).toEqual({ venueId: 'berns', ahead: 0, check: true });
    expect(queueNoticeAction('QUEUE_CHECK', { venueId: 'berns' }, 'check-60')).toBeNull();
    expect(queueNoticeAction('QS_REMINDER', {}, 'tap')).toBeNull(); // kö-påminnelsen går sin vanliga väg
  });
});

describe('uppmätt kötid i venueWaitText', () => {
  afterEach(() => { setQueueLive({}); setTestReports([]); vi.useRealTimers(); });

  it('fyller i när rapporterna saknas eller bara ger antal, men aldrig över minuter eller "Ingen kö"', () => {
    vi.useFakeTimers({ now: NOW });
    setQueueLive({ berns: { now_n: 3, wait_min: 12, wait_n: 4 } });
    setTestReports([]);
    expect(venueWaitText('berns')).toBe('10–15 min');
    setTestReports(agreed('berns', 3, 0));
    expect(venueWaitText('berns')).toBe('Ingen kö');
  });
});
