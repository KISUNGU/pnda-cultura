// Tests unitaires : deno test supabase/functions/ask-ai/
import { assert, assertEquals } from "jsr:@std/assert@1";
import { type DbClient, type Deps, handleRequest, validerQuestion } from "./handler.ts";

type Appel = { fn: string; args: Record<string, unknown> };

function faux(options: {
  env?: Record<string, string>;
  utilisateur?: boolean;
  ouvrirErreur?: { code: string };
  anthropic?: () => Promise<Response>;
} = {}) {
  const appelsRpc: Appel[] = [];
  const appelsFetch: Array<{ url: string; init: RequestInit }> = [];
  const env = { ANTHROPIC_API_KEY: "sk-test", ...(options.env ?? {}) };
  const db: DbClient = {
    auth: {
      getUser: () =>
        Promise.resolve(
          options.utilisateur === false
            ? { data: { user: null }, error: new Error("jwt") }
            : { data: { user: { id: "u1" } }, error: null },
        ),
    },
    rpc: (fn, args) => {
      appelsRpc.push({ fn, args });
      if (fn === "ia_ouvrir_requete" && options.ouvrirErreur) {
        return Promise.resolve({ data: null, error: options.ouvrirErreur });
      }
      return Promise.resolve({ data: fn === "ia_ouvrir_requete" ? "req-1" : null, error: null });
    },
  };
  const deps: Deps = {
    env: (k) => (env as Record<string, string>)[k],
    createDbClient: () => db,
    fetchFn: ((url: string, init: RequestInit) => {
      appelsFetch.push({ url, init });
      return options.anthropic
        ? options.anthropic()
        : Promise.resolve(Response.json({ content: [{ type: "text", text: "Semez après la pluie." }] }));
    }) as typeof fetch,
  };
  return { deps, appelsRpc, appelsFetch };
}

const requete = (corps: unknown, entetes: Record<string, string> = { Authorization: "Bearer jeton" }) =>
  new Request("http://local/ask-ai", { method: "POST", headers: entetes, body: JSON.stringify(corps) });

Deno.test("succès : renvoie la réponse et trace la requête", async () => {
  const { deps, appelsRpc, appelsFetch } = faux();
  const res = await handleRequest(requete({ prompt: "Quand semer le maïs ?", module: "parcelles", context: "Kwilu" }), deps);
  assertEquals(res.status, 200);
  assertEquals((await res.json()).answer, "Semez après la pluie.");

  const corpsEnvoye = JSON.parse(appelsFetch[0].init.body as string);
  assertEquals(corpsEnvoye.max_tokens, 800);
  assert(corpsEnvoye.messages[0].content.startsWith("Contexte de la ferme : Kwilu"));
  assertEquals((appelsFetch[0].init.headers as Record<string, string>)["x-api-key"], "sk-test");

  assertEquals(appelsRpc.map((a) => a.fn), ["ia_ouvrir_requete", "ia_fermer_requete"]);
  assertEquals(appelsRpc[1].args.p_statut, "succes");
});

Deno.test("sans jeton : 401 et aucun appel externe", async () => {
  const { deps, appelsFetch } = faux();
  const res = await handleRequest(requete({ prompt: "x" }, {}), deps);
  assertEquals(res.status, 401);
  assertEquals(appelsFetch.length, 0);
});

Deno.test("jeton invalide ou expiré : 401", async () => {
  const { deps, appelsFetch } = faux({ utilisateur: false });
  const res = await handleRequest(requete({ prompt: "x" }), deps);
  assertEquals(res.status, 401);
  assertEquals(appelsFetch.length, 0);
});

Deno.test("limite de fréquence (PT429) : 429", async () => {
  const { deps, appelsFetch } = faux({ ouvrirErreur: { code: "PT429" } });
  const res = await handleRequest(requete({ prompt: "x" }), deps);
  assertEquals(res.status, 429);
  assertEquals(appelsFetch.length, 0);
});

Deno.test("secret absent : 500 sans détail", async () => {
  const { deps } = faux({ env: { ANTHROPIC_API_KEY: "" } });
  const res = await handleRequest(requete({ prompt: "x" }), deps);
  assertEquals(res.status, 500);
  assertEquals((await res.json()).code, "CONFIGURATION");
});

Deno.test("erreur Anthropic : 502 et requête tracée en erreur", async () => {
  const { deps, appelsRpc } = faux({ anthropic: () => Promise.resolve(new Response("surcharge", { status: 529 })) });
  const res = await handleRequest(requete({ prompt: "x" }), deps);
  assertEquals(res.status, 502);
  assertEquals(appelsRpc[1].args, { p_id: "req-1", p_statut: "erreur", p_nb_caracteres_reponse: null, p_code_erreur: "ANTHROPIC_529" });
});

Deno.test("réseau coupé : 504 et requête tracée en erreur", async () => {
  const { deps, appelsRpc } = faux({ anthropic: () => Promise.reject(new TypeError("network")) });
  const res = await handleRequest(requete({ prompt: "x" }), deps);
  assertEquals(res.status, 504);
  assertEquals(appelsRpc[1].args.p_code_erreur, "RESEAU");
});

Deno.test("CORS : origine autorisée renvoyée, OPTIONS en 204", async () => {
  const { deps } = faux({ env: { ALLOWED_ORIGINS: "https://kisungu.github.io, http://localhost:8080" } });
  const res = await handleRequest(
    new Request("http://local/ask-ai", { method: "OPTIONS", headers: { Origin: "http://localhost:8080" } }),
    deps,
  );
  assertEquals(res.status, 204);
  assertEquals(res.headers.get("Access-Control-Allow-Origin"), "http://localhost:8080");
});

Deno.test("méthode GET : 405", async () => {
  const { deps } = faux();
  const res = await handleRequest(new Request("http://local/ask-ai"), deps);
  assertEquals(res.status, 405);
});

Deno.test("validation des entrées", () => {
  assertEquals(typeof validerQuestion(null), "string");
  assertEquals(typeof validerQuestion({ prompt: "   " }), "string");
  assertEquals(typeof validerQuestion({ prompt: "a".repeat(4001) }), "string");
  assertEquals(typeof validerQuestion({ prompt: "ok", module: "Parcelles !" }), "string");
  assertEquals(validerQuestion({ prompt: "  ok  ", module: "sol" }), { prompt: "ok", module: "sol", contexte: null });
});
