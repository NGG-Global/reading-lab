// Supabase Edge Function: pupil-connection-test
//
// Validates the server-side Pupil Cloud configuration for the authorized study.
// Administrators only; JWT verification stays enabled (supabase/config.toml).
// Reads the workspace and the project, nothing else, and returns fixed codes.
// Setup (Hebrew): docs/pupil-edge-functions-setup.md
//
// Dashboard deployment uses the generated single file
// supabase/dashboard/pupil-connection-test.ts (npm run build:edge-functions).

import { handleConnectionTest } from '../_shared/connectionTest.ts';

Deno.serve((request: Request) =>
  handleConnectionTest(request, {
    env: (name: string) => Deno.env.get(name),
    fetchFn: (url: string, init: RequestInit) => fetch(url, init),
    now: () => new Date(),
  }),
);
