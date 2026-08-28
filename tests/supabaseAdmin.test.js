import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockCreateClient = vi.fn(() => ({ from: vi.fn(), rpc: vi.fn() }));

vi.mock('@supabase/supabase-js', () => ({
  createClient: (...args) => mockCreateClient(...args),
}));

beforeEach(() => {
  vi.clearAllMocks();
  vi.resetModules();
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
});

describe('getSupabaseAdmin', () => {
  it('lanza error claro si falta SUPABASE_URL', async () => {
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-key';
    const { getSupabaseAdmin } = await import('../api/_lib/supabaseAdmin.js');
    expect(() => getSupabaseAdmin()).toThrow(/SUPABASE_URL/);
  });

  it('lanza error claro si falta SUPABASE_SERVICE_ROLE_KEY', async () => {
    process.env.SUPABASE_URL = 'https://demo.supabase.co';
    const { getSupabaseAdmin } = await import('../api/_lib/supabaseAdmin.js');
    expect(() => getSupabaseAdmin()).toThrow(/SUPABASE_SERVICE_ROLE_KEY/);
  });

  it('crea el cliente con la service role key y sin persistir sesion', async () => {
    process.env.SUPABASE_URL = 'https://demo.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-key';
    const { getSupabaseAdmin } = await import('../api/_lib/supabaseAdmin.js');
    getSupabaseAdmin();
    expect(mockCreateClient).toHaveBeenCalledWith(
      'https://demo.supabase.co',
      'service-key',
      expect.objectContaining({ auth: expect.objectContaining({ persistSession: false }) })
    );
  });

  it('reutiliza el mismo cliente entre llamadas', async () => {
    process.env.SUPABASE_URL = 'https://demo.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-key';
    const { getSupabaseAdmin } = await import('../api/_lib/supabaseAdmin.js');
    const a = getSupabaseAdmin();
    const b = getSupabaseAdmin();
    expect(a).toBe(b);
    expect(mockCreateClient).toHaveBeenCalledTimes(1);
  });
});
