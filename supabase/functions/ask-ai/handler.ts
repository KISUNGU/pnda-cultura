// =====================================================================
// PNDA-Cultura — Edge Function « ask-ai » : logique (testable)
// ---------------------------------------------------------------------
// Rôle : proxy sécurisé entre l'application et l'API Anthropic.
//   1. vérifie l'utilisateur (jeton Supabase Auth)
//   2. valide la question
//   3. applique la limite « 1 appel / 10 s » côté base (ia_ouvrir_requete)
//   4. appelle Claude avec la clé stockée en secret serveur
//   5. trace le résultat (ia_fermer_requete) et renvoie { answer }
// La clé Anthropic ne quitte jamais le serveur.
// =====================================================================

export const SYSTEM_PROMPT = `Tu es un conseiller agricole expert pour l'Afrique centrale (RDC, Kasaï).
Tu donnes des conseils pratiques, concis et adaptés au contexte local.
Réponds en français, de façon structurée et actionnable.
Évite le jargon inutile — l'utilisateur est un agriculteur de terrain.`;

export const MODELE_PAR_DEFAUT = "claude-sonnet-4-6";
export const LIMITES = { prompt: 4000, contexte: 2000, maxTokens: 800, timeoutMs: 30_000 };

type RpcResult = { data: unknown; error: { code?: string; message?: string } | null };

export interface DbClient {
  auth: { getUser(): Promise<{ data: { user: { id: string } | null }; error: unknown }> };
  rpc(fn: string, args: Record<string, unknown>): PromiseLike<RpcResult>;
}

export interface Deps {
  env: (cle: string) => string | undefined;
  createDbClient: (authorization: string) => DbClient;
  fetchFn: typeof fetch;
}

interface Question {
  prompt: string;
  module: string | null;
  contexte: string | null;
}

function corsHeaders(req: Request, env: Deps["env"]): Record<string, string> {
  const autorises = (env("ALLOWED_ORIGINS") ?? "*").split(",").map((o) => o.trim()).filter(Boolean);
  const origine = req.headers.get("Origin") ?? "";
  const permis = autorises.includes("*") ? "*" : autorises.includes(origine) ? origine : autorises[0] ?? "";
  return {
    "Access-Control-Allow-Origin": permis,
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}

function json(corps: unknown, status: number, cors: Record<string, string>): Response {
  return new Response(JSON.stringify(corps), {
    status,
    headers: { ...cors, "Content-Type": "application/json; charset=utf-8" },
  });
}

/** Valide le corps JSON. Renvoie un message d'erreur en français ou la question nettoyée. */
export function validerQuestion(corps: unknown): Question | string {
  if (typeof corps !== "object" || corps === null) return "Corps de requête JSON attendu";
  const c = corps as Record<string, unknown>;

  if (typeof c.prompt !== "string" || c.prompt.trim().length === 0) return "La question (prompt) est obligatoire";
  const prompt = c.prompt.trim();
  if (prompt.length > LIMITES.prompt) return `La question dépasse ${LIMITES.prompt} caractères`;

  let module: string | null = null;
  if (c.module !== undefined && c.module !== null) {
    if (typeof c.module !== "string" || !/^[a-z0-9_-]{1,40}$/.test(c.module)) return "Module invalide";
    module = c.module;
  }

  let contexte: string | null = null;
  if (c.context !== undefined && c.context !== null) {
    if (typeof c.context !== "string") return "Contexte invalide";
    contexte = c.context.trim().slice(0, LIMITES.contexte) || null;
  }

  return { prompt, module, contexte };
}

export async function handleRequest(req: Request, deps: Deps): Promise<Response> {
  const cors = corsHeaders(req, deps.env);

  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (req.method !== "POST") return json({ error: "Méthode non autorisée", code: "METHODE" }, 405, cors);

  const authorization = req.headers.get("Authorization") ?? "";
  if (!/^Bearer\s+\S+$/.test(authorization)) {
    return json({ error: "Connexion requise", code: "NON_AUTHENTIFIE" }, 401, cors);
  }

  const cleApi = deps.env("ANTHROPIC_API_KEY");
  if (!cleApi) {
    console.error("ask-ai: secret ANTHROPIC_API_KEY absent");
    return json({ error: "Service IA non configuré", code: "CONFIGURATION" }, 500, cors);
  }
  const modele = deps.env("ANTHROPIC_MODEL") || MODELE_PAR_DEFAUT;

  let corps: unknown;
  try {
    corps = await req.json();
  } catch {
    return json({ error: "Corps de requête JSON invalide", code: "REQUETE_INVALIDE" }, 400, cors);
  }
  const question = validerQuestion(corps);
  if (typeof question === "string") return json({ error: question, code: "REQUETE_INVALIDE" }, 400, cors);

  const db = deps.createDbClient(authorization);
  const { data: utilisateur, error: erreurAuth } = await db.auth.getUser();
  if (erreurAuth || !utilisateur?.user) {
    return json({ error: "Session expirée, reconnectez-vous", code: "NON_AUTHENTIFIE" }, 401, cors);
  }

  const contenu = question.contexte ? `Contexte de la ferme : ${question.contexte}\n\n${question.prompt}` : question.prompt;

  const ouverture = await db.rpc("ia_ouvrir_requete", {
    p_module: question.module,
    p_nb_caracteres: contenu.length,
    p_modele: modele,
  });
  if (ouverture.error) {
    if (ouverture.error.code === "PT429") {
      return json({ error: "Patientez quelques secondes avant une nouvelle question", code: "TROP_DE_REQUETES" }, 429, cors);
    }
    console.error("ask-ai: ia_ouvrir_requete", ouverture.error);
    return json({ error: "Erreur interne", code: "BASE" }, 500, cors);
  }
  const requeteId = ouverture.data as string;

  const fermer = (statut: "succes" | "erreur", nbReponse: number | null, codeErreur: string | null) =>
    db.rpc("ia_fermer_requete", {
      p_id: requeteId,
      p_statut: statut,
      p_nb_caracteres_reponse: nbReponse,
      p_code_erreur: codeErreur,
    });

  let reponse: Response;
  try {
    reponse = await deps.fetchFn("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": cleApi,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: modele,
        max_tokens: LIMITES.maxTokens,
        system: SYSTEM_PROMPT,
        messages: [{ role: "user", content: contenu }],
      }),
      signal: AbortSignal.timeout(LIMITES.timeoutMs),
    });
  } catch (e) {
    const code = e instanceof DOMException && e.name === "TimeoutError" ? "DELAI_DEPASSE" : "RESEAU";
    await fermer("erreur", null, code);
    return json({ error: "Le service IA ne répond pas, réessayez plus tard", code }, 504, cors);
  }

  if (!reponse.ok) {
    const code = `ANTHROPIC_${reponse.status}`;
    console.error("ask-ai: réponse Anthropic", reponse.status, await reponse.text().catch(() => ""));
    await fermer("erreur", null, code);
    return json({ error: "Le service IA est momentanément indisponible", code }, 502, cors);
  }

  const donnees = await reponse.json().catch(() => null) as
    | { content?: Array<{ type?: string; text?: string }> }
    | null;
  const texte = (donnees?.content ?? [])
    .filter((b) => b.type === "text" && typeof b.text === "string")
    .map((b) => b.text)
    .join("\n")
    .trim();

  if (!texte) {
    await fermer("erreur", 0, "REPONSE_VIDE");
    return json({ error: "Aucune réponse reçue de l'IA", code: "REPONSE_VIDE" }, 502, cors);
  }

  await fermer("succes", texte.length, null);
  return json({ answer: texte, modele }, 200, cors);
}
