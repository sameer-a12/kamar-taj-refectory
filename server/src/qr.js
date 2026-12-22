import { createHmac, timingSafeEqual } from 'node:crypto';
import { config } from './config.js';

export const QR_WINDOW_SECONDS = 30;

const WINDOW_MS = QR_WINDOW_SECONDS * 1000;

const MAX_INTEGER_ID = 2147483647;

const TOKEN_PATTERN = /^([1-9]\d*)\.([1-9]\d*)\.(0|[1-9]\d*)\.([A-Za-z0-9_-]{43})$/;

export function windowFor(nowMs) {
  return Math.floor(nowMs / WINDOW_MS);
}

export function tokenExpiresAtMs(window) {
  return (window + 2) * WINDOW_MS;
}

function sign(studentId, mealId, window) {
  return createHmac('sha256', config.qrSecret)
    .update(`${studentId}.${mealId}.${window}`)
    .digest('base64url');
}

function refuse(reason) {
  return { ok: false, reason };
}

export function createQrToken({ studentId, mealId, nowMs }) {
  if (!Number.isFinite(nowMs)) {
    throw new TypeError('createQrToken needs nowMs as a finite number');
  }
  const window = windowFor(nowMs);
  return `${studentId}.${mealId}.${window}.${sign(studentId, mealId, window)}`;
}

export function verifyQrToken(token, nowMs) {
  if (!Number.isFinite(nowMs)) return refuse('invalid');
  if (typeof token !== 'string') return refuse('invalid');
  const match = TOKEN_PATTERN.exec(token);
  if (!match) return refuse('invalid');

  const studentId = Number(match[1]);
  const mealId = Number(match[2]);
  const window = Number(match[3]);
  if (studentId > MAX_INTEGER_ID || mealId > MAX_INTEGER_ID || !Number.isSafeInteger(window)) {
    return refuse('invalid');
  }

  const expected = Buffer.from(sign(studentId, mealId, window), 'ascii');
  const given = Buffer.from(match[4], 'ascii');
  if (!timingSafeEqual(expected, given)) return refuse('invalid');

  const current = windowFor(nowMs);
  if (window < current - 1) return refuse('expired');
  if (window > current) return refuse('invalid');

  return { ok: true, studentId, mealId, window };
}
