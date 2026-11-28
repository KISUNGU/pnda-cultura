// =====================================================================
// PNDA-Cultura — Edge Function « ask-ai » : point d'entrée
// Déploiement : supabase functions deploy ask-ai
// Secrets     : supabase secrets set ANTHROPIC_API_KEY=... [ANTHROPIC_MODEL=...] [ALLOWED_ORIGINS=...]
// SUPABASE_URL et SUPABASE_ANON_KEY sont fournis automatiquement par Supabase.
// =====================================================================
import { createClient } from "npm:@supabase/supabase-js@2";
import { type DbClient, handleRequest } from "./handler.ts";

Deno.serve((req) =>
  handleRequest(req, {
    env: (cle) => Deno.env.get(cle),
    fetchFn: fetch,
    // Client « au nom de l'utilisateur » : la RLS et auth.uid() s'appliquent.
    createDbClient: (authorization) =>
      createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
        global: { headers: { Authorization: authorization } },
        auth: { persistSession: false, autoRefreshToken: false },
      }) as unknown as DbClient,
  })
);
