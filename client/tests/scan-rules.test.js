import { describe, expect, it } from 'vitest';
import { createScanMemory } from '../src/scanRules.js';

function token(studentId, mealId, window) {
  return `${studentId}.${mealId}.${window}.${'A'.repeat(43)}`;
}

function readsEvery100Ms(fromMs, toMs, textAt) {
  const reads = [];
  for (let at = fromMs; at < toMs; at += 100) {
    reads.push({ at, text: textAt(at) });
  }
  return reads;
}

function simulate(reads, replyDelayMs, resultFor) {
  const memory = createScanMemory();
  const sent = [];
  let request = null;
  for (const read of reads) {
    if (request !== null && read.at >= request.replyAt) {
      memory.remember(request.text, resultFor(request.text), request.replyAt);
      request = null;
    }
    if (memory.check(read.text, read.at, request !== null) === 'send') {
      sent.push(read);
      request = { text: read.text, replyAt: read.at + replyDelayMs };
    }
  }
  return sent;
}

describe('scan rules', () => {
  it('sends a held phone only once, even when its code refreshes', () => {
    const reads = readsEvery100Ms(0, 10000, (at) => token(1, 7, at < 5000 ? 100 : 101));

    const sent = simulate(reads, 300, () => 'checked_in');

    expect(sent).toEqual([{ at: 0, text: token(1, 7, 100) }]);
  });

  it('sends the next student right after a green result', () => {
    const reads = [
      ...readsEvery100Ms(0, 1000, () => token(1, 7, 100)),
      ...readsEvery100Ms(1300, 2000, () => token(2, 7, 100)),
    ];

    const sent = simulate(reads, 300, () => 'checked_in');

    expect(sent).toEqual([
      { at: 0, text: token(1, 7, 100) },
      { at: 1300, text: token(2, 7, 100) },
    ]);
  });

  it('sends a code that appeared during a request once the reply has arrived', () => {
    const reads = readsEvery100Ms(0, 1000, (at) => (at === 0 ? token(1, 7, 100) : token(2, 7, 100)));

    const sent = simulate(reads, 500, () => 'checked_in');

    expect(sent).toEqual([
      { at: 0, text: token(1, 7, 100) },
      { at: 500, text: token(2, 7, 100) },
    ]);
  });

  it('sends a refreshed code after an expired one while the phone stays up', () => {
    const reads = readsEvery100Ms(0, 4000, (at) => token(1, 7, at < 2000 ? 100 : 101));

    const sent = simulate(reads, 300, (text) =>
      text === token(1, 7, 100) ? 'expired' : 'checked_in',
    );

    expect(sent).toEqual([
      { at: 0, text: token(1, 7, 100) },
      { at: 2000, text: token(1, 7, 101) },
    ]);
  });

  it('sends the same student again after 4 s out of view', () => {
    const reads = [
      ...readsEvery100Ms(0, 1000, () => token(1, 7, 100)),
      ...readsEvery100Ms(4900, 5500, () => token(1, 7, 101)),
    ];

    const sent = simulate(reads, 300, () => 'checked_in');

    expect(sent).toEqual([
      { at: 0, text: token(1, 7, 100) },
      { at: 4900, text: token(1, 7, 101) },
    ]);
  });
});
