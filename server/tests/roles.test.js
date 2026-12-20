import { describe, expect, it, vi } from 'vitest';
import { requireRole } from '../src/auth.js';

const NO_ACCESS = { error: 'You do not have access to this' };

function fakeRes() {
  return {
    statusCode: null,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
}

function run(middleware, user) {
  const req = user === undefined ? {} : { user };
  const res = fakeRes();
  const next = vi.fn();
  middleware(req, res, next);
  return { res, next };
}

const admin = { id: 1, role: 'admin' };
const staff = { id: 2, role: 'staff' };
const student = { id: 3, role: 'student' };

describe('requireRole', () => {
  it('lets an admin through when admin is required', () => {
    const { res, next } = run(requireRole('admin'), admin);

    expect(next).toHaveBeenCalledTimes(1);
    expect(next).toHaveBeenCalledWith();
    expect(res.statusCode).toBeNull();
    expect(res.body).toBeNull();
  });

  it('blocks a student with 403 when admin is required', () => {
    const { res, next } = run(requireRole('admin'), student);

    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(403);
    expect(res.body).toEqual(NO_ACCESS);
  });

  it('lets staff through admin-or-staff, blocks a student, and returns 401 without a user', () => {
    const adminOrStaff = requireRole('admin', 'staff');

    const asStaff = run(adminOrStaff, staff);
    expect(asStaff.next).toHaveBeenCalledTimes(1);
    expect(asStaff.res.statusCode).toBeNull();

    const asStudent = run(adminOrStaff, student);
    expect(asStudent.next).not.toHaveBeenCalled();
    expect(asStudent.res.statusCode).toBe(403);
    expect(asStudent.res.body).toEqual(NO_ACCESS);

    const noUser = run(adminOrStaff, undefined);
    expect(noUser.next).not.toHaveBeenCalled();
    expect(noUser.res.statusCode).toBe(401);
    expect(noUser.res.body).toEqual({ error: 'Not logged in' });
  });

  it('throws straight away when given no roles or an unknown role', () => {
    expect(() => requireRole()).toThrow('requireRole needs at least one role.');
    expect(() => requireRole('superuser')).toThrow(/unknown role: "superuser"/);
    expect(() => requireRole('admin', 'Admin')).toThrow(/unknown role: "Admin"/);
    expect(() => requireRole('admin', undefined)).toThrow(/unknown role/);
  });
});
