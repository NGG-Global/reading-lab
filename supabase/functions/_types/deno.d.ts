// Minimal declarations of the Deno APIs the Edge Functions use, for the local
// TypeScript check (tsconfig.functions.json) only. Deno provides the real ones at
// runtime; this file is not deployed and is not part of any bundle.

declare namespace Deno {
  function serve(handler: (request: Request) => Response | Promise<Response>): unknown;
  const env: {
    get(name: string): string | undefined;
  };
}
