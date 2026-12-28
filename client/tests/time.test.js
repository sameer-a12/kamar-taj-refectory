import { beforeAll, describe, expect, it } from 'vitest';
import {
  countdownText,
  dayLabel,
  formatIstDateTime,
  formatIstTime,
  formatMealDate,
  greetingFor,
  toIstIso,
} from '../src/time.js';

beforeAll(() => {
  if (new Date().getTimezoneOffset() === -330) {
    throw new Error('These tests must run outside India time; vitest.config.js sets TZ to America/New_York');
  }
});

describe('time', () => {
  it("shows times and dates in India time whatever the browser's time zone", () => {
    expect(formatIstTime('2099-01-10T07:00:00Z')).toBe('12:30 IST');
    expect(formatIstDateTime('2099-01-09T18:45:00Z')).toBe('10 Jan 2099, 00:15 IST');
    expect(formatMealDate('2099-01-01')).toBe('1 Jan 2099');
    expect(formatMealDate('2099-01-10')).toBe('10 Jan 2099');
  });

  it('writes the countdown until the cutoff and says Locked at zero or below', () => {
    expect(countdownText(249000)).toBe('Locks in 4m 09s');
    expect(countdownText(3912000)).toBe('Locks in 1h 05m 12s');
    expect(countdownText(176400000)).toBe('Locks in 49h 00m 00s');
    expect(countdownText(1)).toBe('Locks in 0m 01s');
    expect(countdownText(61001)).toBe('Locks in 1m 02s');
    expect(countdownText(0)).toBe('Locked');
    expect(countdownText(-5000)).toBe('Locked');
  });

  it('greets by India time and labels Today and Tomorrow around midnight in India', () => {
    const beforeMidnight = Date.parse('2099-12-31T18:29:59.999Z');
    expect(greetingFor(beforeMidnight)).toBe('Good evening');
    expect(dayLabel('2099-12-31', beforeMidnight)).toBe('Today');
    expect(dayLabel('2100-01-01', beforeMidnight)).toBe('Tomorrow');
    expect(dayLabel('2100-01-02', beforeMidnight)).toBe('2 Jan 2100');

    const afterMidnight = Date.parse('2099-12-31T18:30:00.000Z');
    expect(greetingFor(afterMidnight)).toBe('Good morning');
    expect(dayLabel('2099-12-31', afterMidnight)).toBe('31 Dec 2099');
    expect(dayLabel('2100-01-01', afterMidnight)).toBe('Today');
    expect(dayLabel('2100-01-02', afterMidnight)).toBe('Tomorrow');

    expect(greetingFor(Date.parse('2099-12-31T06:29:59.999Z'))).toBe('Good morning');
    expect(greetingFor(Date.parse('2099-12-31T06:30:00.000Z'))).toBe('Good afternoon');
    expect(greetingFor(Date.parse('2099-12-31T11:29:59.999Z'))).toBe('Good afternoon');
    expect(greetingFor(Date.parse('2099-12-31T11:30:00.000Z'))).toBe('Good evening');
  });

  it('finds Tomorrow in India time whatever the process time zone is', () => {
    const nowMs = Date.parse('2099-12-31T20:00:00.000Z');
    const zones = [
      { zone: 'America/New_York', offset: 300 },
      { zone: 'Asia/Kolkata', offset: -330 },
      { zone: 'Asia/Tokyo', offset: -540 },
    ];
    const oldZone = process.env.TZ;
    try {
      for (const { zone, offset } of zones) {
        process.env.TZ = zone;
        expect(new Date(nowMs).getTimezoneOffset()).toBe(offset);
        expect(dayLabel('2100-01-01', nowMs)).toBe('Today');
        expect(dayLabel('2100-01-02', nowMs)).toBe('Tomorrow');
      }
    } finally {
      if (oldZone === undefined) {
        delete process.env.TZ;
      } else {
        process.env.TZ = oldZone;
      }
    }
  });

  it('builds India times with a +05:30 offset', () => {
    const lunch = toIstIso('2099-01-10', '12:30');
    expect(lunch).toBe('2099-01-10T12:30:00+05:30');
    expect(new Date(Date.parse(lunch)).toISOString()).toBe('2099-01-10T07:00:00.000Z');

    const earlyMorning = toIstIso('2099-01-10', '00:15');
    expect(earlyMorning).toBe('2099-01-10T00:15:00+05:30');
    expect(new Date(Date.parse(earlyMorning)).toISOString()).toBe('2099-01-09T18:45:00.000Z');
  });
});
