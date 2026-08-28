import { describe, it, expect, vi } from 'vitest';

vi.mock('../src/supabase-client.js', () => ({
  supabase: { auth: { getSession: vi.fn(), signInWithPassword: vi.fn() } },
}));

import { decideRedirect } from '../src/adminAuth.js';

describe('decideRedirect', () => {
  it('redirige a login si no hay usuario y no esta en login', () => {
    expect(decideRedirect(null, '/admin/productos.html')).toBe('/admin/login.html');
  });

  it('no redirige si no hay usuario pero ya esta en login', () => {
    expect(decideRedirect(null, '/admin/login.html')).toBeNull();
  });

  it('redirige a productos si hay usuario y esta en login', () => {
    expect(decideRedirect({ uid: '1' }, '/admin/login.html')).toBe('/admin/productos.html');
  });

  it('no redirige si hay usuario y no esta en login', () => {
    expect(decideRedirect({ uid: '1' }, '/admin/productos.html')).toBeNull();
  });
});
