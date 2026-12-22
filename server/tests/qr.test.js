import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { config } from '../src/config.js';
import {
  QR_WINDOW_SECONDS,
  createQrToken,
  tokenExpiresAtMs,
  verifyQrToken,
  windowFor,
} from '../src/qr.js';

const WINDOW_MS = QR_WINDOW_SECONDS * 1000;
const START = Date.UTC(2099, 0, 10, 6, 30, 0);
const WINDOW = START / WINDOW_MS;
const STUDENT_ID = 7;
const MEAL_ID = 42;
const BASE64URL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const INVALID = { ok: false, reason: 'invalid' };
const EXPIRED = { ok: false, reason: 'expired' };

function hmac(secret, payload) {
  return createHmac('sha256', secret).update(payload).digest('base64url');
}

function signed(payload) {
  return `${payload}.${hmac(config.qrSecret, payload)}`;
}

function shiftChar(signature, index, steps) {
  const position = BASE64URL.indexOf(signature[index]);
  const replacement = BASE64URL[(position + steps) % 64];
  return signature.slice(0, index) + replacement + signature.slice(index + 1);
}

function tokenAtStart() {
  return createQrToken({ studentId: STUDENT_ID, mealId: MEAL_ID, nowMs: START });
}

describe('QR tokens', () => {
  it('creates a token that verifies with the right student, meal and window', () => {
    expect(Number.isInteger(WINDOW)).toBe(true);
    expect(windowFor(START)).toBe(WINDOW);

    const token = tokenAtStart();

    expect(token).toBe(signed(`${STUDENT_ID}.${MEAL_ID}.${WINDOW}`));
    expect(token.split('.')[3]).toHaveLength(43);
    expect(verifyQrToken(token, START)).toEqual({
      ok: true,
      studentId: STUDENT_ID,
      mealId: MEAL_ID,
      window: WINDOW,
    });
  });

  it('gives the same token within a window and a new one in the next window', () => {
    const first = tokenAtStart();
    const sameWindow = createQrToken({
      studentId: STUDENT_ID,
      mealId: MEAL_ID,
      nowMs: START + WINDOW_MS - 1,
    });
    const nextWindow = createQrToken({
      studentId: STUDENT_ID,
      mealId: MEAL_ID,
      nowMs: START + WINDOW_MS,
    });

    expect(sameWindow).toBe(first);
    expect(nextWindow).not.toBe(first);
    expect(verifyQrToken(nextWindow, START + WINDOW_MS)).toMatchObject({
      ok: true,
      window: WINDOW + 1,
    });
  });

  it('accepts the previous window, refuses older windows as expired and future windows as invalid', () => {
    const token = tokenAtStart();
    const accepted = { ok: true, studentId: STUDENT_ID, mealId: MEAL_ID, window: WINDOW };

    expect(tokenExpiresAtMs(WINDOW)).toBe(START + 2 * WINDOW_MS);

    expect(verifyQrToken(token, START + WINDOW_MS - 1)).toEqual(accepted);
    expect(verifyQrToken(token, START + WINDOW_MS)).toEqual(accepted);
    expect(verifyQrToken(token, START + 2 * WINDOW_MS - 1)).toEqual(accepted);
    expect(verifyQrToken(token, START + 2 * WINDOW_MS)).toEqual(EXPIRED);
    expect(verifyQrToken(token, START + 100 * WINDOW_MS)).toEqual(EXPIRED);
    expect(verifyQrToken(token, START - 1)).toEqual(INVALID);
  });

  it('refuses tampered tokens as invalid', () => {
    const token = tokenAtStart();
    const [studentPart, mealPart, windowPart, signature] = token.split('.');
    expect(verifyQrToken(token, START).ok).toBe(true);

    const spareBitsOnly = shiftChar(signature, 42, 1);
    expect(spareBitsOnly).not.toBe(signature);
    expect(Buffer.from(spareBitsOnly, 'base64url')).toEqual(Buffer.from(signature, 'base64url'));

    const otherSecret = `${config.qrSecret}-different`;
    const payload = `${studentPart}.${mealPart}.${windowPart}`;

    const tampered = [
      `8.${mealPart}.${windowPart}.${signature}`,
      `${studentPart}.43.${windowPart}.${signature}`,
      `${studentPart}.${mealPart}.${WINDOW - 1}.${signature}`,
      `${payload}.${shiftChar(signature, 0, 4)}`,
      `${payload}.${shiftChar(signature, 20, 4)}`,
      `${payload}.${shiftChar(signature, 42, 4)}`,
      `${payload}.${hmac(otherSecret, payload)}`,
      `${payload}.${spareBitsOnly}`,
    ];

    for (const bad of tampered) {
      expect(verifyQrToken(bad, START), bad).toEqual(INVALID);
    }
  });

  it('refuses malformed tokens as invalid without throwing', () => {
    const token = tokenAtStart();
    const signature = token.split('.')[3];

    const malformed = [
      null,
      undefined,
      12345,
      { toString: () => token },
      '',
      signed(`${STUDENT_ID}.${MEAL_ID}`),
      `${token}.extra`,
      signed(`7a.${MEAL_ID}.${WINDOW}`),
      signed(`${STUDENT_ID}.x.${WINDOW}`),
      signed(`0.${MEAL_ID}.${WINDOW}`),
      signed(`${STUDENT_ID}.0.${WINDOW}`),
      signed(`2147483648.${MEAL_ID}.${WINDOW}`),
      signed(`${STUDENT_ID}.2147483648.${WINDOW}`),
      signed(`07.${MEAL_ID}.${WINDOW}`),
      signed(`${STUDENT_ID}.042.${WINDOW}`),
      signed(`${STUDENT_ID}.${MEAL_ID}.0${WINDOW}`),
      `07.${MEAL_ID}.${WINDOW}.${signature}`,
      `${STUDENT_ID}.042.${WINDOW}.${signature}`,
      `${STUDENT_ID}.${MEAL_ID}.0${WINDOW}.${signature}`,
      signed(`${STUDENT_ID}.${MEAL_ID}.9007199254740993`),
      `${STUDENT_ID}.${MEAL_ID}.${WINDOW}.${signature.slice(0, 42)}`,
      `${STUDENT_ID}.${MEAL_ID}.${WINDOW}.${signature}A`,
    ];

    for (const bad of malformed) {
      expect(verifyQrToken(bad, START), String(bad)).toEqual(INVALID);
    }
  });

  it('refuses a valid token when the check time is not a finite number', () => {
    const token = tokenAtStart();
    expect(verifyQrToken(token, START).ok).toBe(true);

    expect(verifyQrToken(token, NaN)).toEqual(INVALID);
    expect(verifyQrToken(token, undefined)).toEqual(INVALID);
    expect(verifyQrToken(token)).toEqual(INVALID);
  });

  it('throws a TypeError when a token is created without a finite time', () => {
    expect(() => createQrToken({ studentId: STUDENT_ID, mealId: MEAL_ID })).toThrow(TypeError);
    expect(() => createQrToken({ studentId: STUDENT_ID, mealId: MEAL_ID, nowMs: NaN })).toThrow(
      TypeError,
    );
  });
});
