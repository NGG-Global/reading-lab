import type * as SupabaseModule from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';

// ספריית Supabase מוחלפת כאן במימוש מדומה, כדי לבדוק את אפשרויות הלקוח בלבד.
const createClient = vi.hoisted(() =>
  vi.fn(() => ({ auth: {}, from: vi.fn() })),
);

vi.mock('@supabase/supabase-js', async (importOriginal) => ({
  ...(await importOriginal<typeof SupabaseModule>()),
  createClient,
}));

const { createSupabaseServices } = await import('../repositories/createSupabaseServices');

const CONFIG = {
  url: 'https://abcdefghijklmnopqrst.supabase.co',
  origin: 'https://abcdefghijklmnopqrst.supabase.co',
  publishableKey: `sb_publishable_${'x'.repeat(31)}`,
};

describe('createSupabaseServices', () => {
  it('creates one browser client with the publishable key and an in-memory session', () => {
    const services = createSupabaseServices(CONFIG);

    expect(createClient).toHaveBeenCalledTimes(1);
    expect(createClient).toHaveBeenCalledWith(CONFIG.url, CONFIG.publishableKey, {
      auth: { persistSession: false, autoRefreshToken: true, detectSessionInUrl: false },
    });
    expect(services.auth).toBeDefined();
    expect(typeof services.createStudyRepository).toBe('function');
  });
});
