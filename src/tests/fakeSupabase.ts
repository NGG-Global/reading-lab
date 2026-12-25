import type { SupabaseClient } from '@supabase/supabase-js';
import { vi } from 'vitest';

/*
 * לקוח Supabase מדומה לבדיקות המאגרים. אינו פונה לרשת. הוא מתעד כל שאילתה ומחזיר
 * תשובה בצורה של PostgREST ({ data, error, status }), כך שאפשר לבדוק אילו עמודות
 * ומסננים נשלחו, וכיצד המאגר מגיב לשגיאות.
 */

export interface QueryCall {
  table: string;
  columns: string;
  filters: [operator: 'eq' | 'gt' | 'in', column: string, value: unknown][];
  order: string | null;
  limit: number | null;
  single: boolean;
}

export interface QueryResponse {
  data: unknown;
  error: { code?: string; message?: string; details?: string } | null;
  status: number;
}

/** קריאה לפונקציה במסד הנתונים (`client.rpc`). */
export interface RpcCall {
  name: string;
  args: Record<string, unknown>;
}

export type RpcResponder = (call: RpcCall) => QueryResponse | Promise<QueryResponse>;

export type Responder = (call: QueryCall) => QueryResponse;

class FakeQuery implements PromiseLike<QueryResponse> {
  private readonly call: QueryCall;
  private readonly respond: Responder;

  constructor(call: QueryCall, respond: Responder) {
    this.call = call;
    this.respond = respond;
  }

  select(columns: string) {
    this.call.columns = columns;
    return this;
  }

  eq(column: string, value: unknown) {
    this.call.filters.push(['eq', column, value]);
    return this;
  }

  gt(column: string, value: unknown) {
    this.call.filters.push(['gt', column, value]);
    return this;
  }

  in(column: string, values: unknown) {
    this.call.filters.push(['in', column, values]);
    return this;
  }

  order(column: string) {
    this.call.order = column;
    return this;
  }

  limit(count: number) {
    this.call.limit = count;
    return this;
  }

  maybeSingle() {
    this.call.single = true;
    return this;
  }

  then<TResult1 = QueryResponse, TResult2 = never>(
    onFulfilled?: ((value: QueryResponse) => TResult1 | PromiseLike<TResult1>) | null,
    onRejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): PromiseLike<TResult1 | TResult2> {
    return Promise.resolve()
      .then(() => this.respond(this.call))
      .then(onFulfilled, onRejected);
  }
}

export function ok(data: unknown): QueryResponse {
  return { data, error: null, status: 200 };
}

export function failure(status: number, code = '', details?: string): QueryResponse {
  return {
    data: null,
    error: { code, message: 'synthetic failure', ...(details === undefined ? {} : { details }) },
    status,
  };
}

type Row = Record<string, unknown> & { id: string };

/**
 * שרת מדומה מעל טבלאות בזיכרון: מסנן לפי `eq` ו-`gt`, ממיין לפי `id` ומגביל את מספר
 * השורות – גם לפי `serverMaxRows`, כמו הגבלת השורות של PostgREST.
 */
export function tableResponder(
  tables: Record<string, readonly Row[]>,
  serverMaxRows = 1000,
): Responder {
  return (call) => {
    let rows = [...(tables[call.table] ?? [])];
    for (const [operator, column, value] of call.filters) {
      if (operator === 'eq') rows = rows.filter((row) => row[column] === value);
      if (operator === 'gt') rows = rows.filter((row) => String(row[column]) > String(value));
      if (operator === 'in') {
        const values = value as readonly unknown[];
        rows = rows.filter((row) => values.includes(row[column]));
      }
    }
    rows.sort((a, b) => a.id.localeCompare(b.id));
    if (call.single) {
      if (rows.length > 1) return failure(406, 'PGRST116');
      return ok(rows[0] ?? null);
    }
    return ok(rows.slice(0, Math.min(call.limit ?? Infinity, serverMaxRows)));
  };
}

export type DownloadResponder = (bucket: string, path: string) => { data: Blob | null; error: unknown };

export interface FakeSupabase {
  client: SupabaseClient;
  calls: QueryCall[];
  /** קריאות לפונקציות במסד הנתונים, לפי הסדר. */
  rpcCalls: RpcCall[];
  /** מחליף את התשובה לקריאות לפונקציות. ברירת המחדל: הצלחה ללא נתונים. */
  setRpcResponder: (respond: RpcResponder) => void;
  /** הורדות מ-Storage, לפי הסדר. */
  downloads: { bucket: string; path: string; signal: AbortSignal | undefined }[];
  /** מחליף את התשובה להורדה. ברירת המחדל: הקובץ לא נמצא. */
  setDownloadResponder: (respond: DownloadResponder) => void;
  /** בקשות לכתובת זמנית, לפי הסדר. ברירת המחדל: סירוב. */
  signed: { bucket: string; path: string; seconds: number }[];
  setSignedUrl: (url: string | null) => void;
  auth: {
    getSession: ReturnType<typeof vi.fn>;
    signInWithPassword: ReturnType<typeof vi.fn>;
    getUser: ReturnType<typeof vi.fn>;
    signOut: ReturnType<typeof vi.fn>;
    onAuthStateChange: ReturnType<typeof vi.fn>;
  };
  /** מפעיל את מאזיני שינוי ההתחברות, כפי שהספרייה עושה. */
  emitAuthEvent: (event: string) => void;
}

export function createFakeSupabase(respond: Responder): FakeSupabase {
  const calls: QueryCall[] = [];
  const rpcCalls: RpcCall[] = [];
  let rpcResponder: RpcResponder = () => ok(null);
  const downloads: FakeSupabase['downloads'] = [];
  let downloadResponder: DownloadResponder = () => ({
    data: null,
    error: { name: 'StorageApiError', message: 'Object not found', status: 400, statusCode: '404' },
  });
  const signed: FakeSupabase['signed'] = [];
  let signedUrl: string | null = null;
  const listeners = new Set<(event: string) => void>();
  const auth = {
    getSession: vi.fn(() => Promise.resolve({ data: { session: null }, error: null })),
    signInWithPassword: vi.fn(),
    getUser: vi.fn(),
    signOut: vi.fn(() => Promise.resolve({ error: null })),
    onAuthStateChange: vi.fn((listener: (event: string) => void) => {
      listeners.add(listener);
      return {
        data: {
          subscription: {
            unsubscribe: () => {
              listeners.delete(listener);
            },
          },
        },
      };
    }),
  };
  const client = {
    from: (table: string) => {
      const call: QueryCall = {
        table,
        columns: '',
        filters: [],
        order: null,
        limit: null,
        single: false,
      };
      calls.push(call);
      return new FakeQuery(call, respond);
    },
    rpc: (name: string, args: Record<string, unknown>) => {
      const call: RpcCall = { name, args: structuredClone(args) };
      rpcCalls.push(call);
      return Promise.resolve().then(() => rpcResponder(call));
    },
    storage: {
      from: (bucket: string) => ({
        download: (path: string, _options: unknown, parameters?: { signal?: AbortSignal }) => {
          downloads.push({ bucket, path, signal: parameters?.signal });
          return Promise.resolve().then(() => downloadResponder(bucket, path));
        },
        createSignedUrl: (path: string, seconds: number) => {
          signed.push({ bucket, path, seconds });
          return Promise.resolve(
            signedUrl === null
              ? { data: null, error: { name: 'StorageApiError', message: 'Object not found', status: 400 } }
              : { data: { signedUrl }, error: null },
          );
        },
      }),
    },
    auth,
  } as unknown as SupabaseClient;
  return {
    client,
    calls,
    rpcCalls,
    setRpcResponder: (next) => {
      rpcResponder = next;
    },
    signed,
    setSignedUrl: (next) => {
      signedUrl = next;
    },
    downloads,
    setDownloadResponder: (next) => {
      downloadResponder = next;
    },
    auth,
    emitAuthEvent: (event) => {
      for (const listener of listeners) listener(event);
    },
  };
}
