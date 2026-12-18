import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSupabaseServices } from '../repositories/createSupabaseServices';

// הלקוח האמיתי של Supabase, מול כתובת בדויה. fetch מוחלף כדי שאף בקשה לא תצא.
const CONFIG = {
  url: 'https://abcdefghijklmnopqrst.supabase.co',
  origin: 'https://abcdefghijklmnopqrst.supabase.co',
  publishableKey: `sb_publishable_${'x'.repeat(31)}`,
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Supabase client in the browser', () => {
  it('keeps the session out of browser storage and makes no request without a sign-in', async () => {
    const fetchSpy = vi.fn(() => Promise.reject(new TypeError('network disabled in tests')));
    vi.stubGlobal('fetch', fetchSpy);
    const storageCalls = (['setItem', 'getItem', 'removeItem'] as const).map((method) =>
      vi.spyOn(Storage.prototype, method),
    );
    const cookie = vi.spyOn(document, 'cookie', 'set');

    const services = createSupabaseServices(CONFIG);
    await expect(services.auth.getSessionUser()).resolves.toBeNull();
    await services.auth.signOut();

    for (const spy of storageCalls) expect(spy).not.toHaveBeenCalled();
    expect(cookie).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
