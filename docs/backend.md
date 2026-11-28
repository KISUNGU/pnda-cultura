# PNDA-Cultura — Backend (Supabase)

Ce document explique **comment le backend est construit** et **comment le mettre en place**.

---

## 1. Vue d'ensemble

```
Téléphone du paysan / de l'agent (index.html + app.js)
        │  HTTPS + jeton de connexion (Supabase Auth)
        ▼
┌───────────────────────── Supabase ─────────────────────────┐
│  Auth            comptes, connexion, jeton JWT               │
│  API REST        /rest/v1/<table>  (générée automatiquement)  │
│  PostgreSQL      tables + PostGIS + règles d'accès (RLS)      │
│  Edge Function   /functions/v1/ask-ai  (proxy IA)             │
└──────────────────────────────┬───────────────────────────────┘
                               │ clé ANTHROPIC_API_KEY (secret serveur)
                               ▼
                         API Anthropic (Claude)
```

Il n'y a **pas de serveur à écrire ni à héberger** : Supabase expose automatiquement
une API REST pour chaque table. La sécurité est portée par la base elle-même
(*Row Level Security*) : même si quelqu'un appelle l'API directement, PostgreSQL
ne lui renvoie que les lignes auxquelles il a droit.

Le seul code serveur est la fonction `ask-ai`, qui garde la clé Anthropic
hors du navigateur (aujourd'hui elle est saisie et stockée dans le téléphone).

---

## 2. Contenu du dossier

```
supabase/
├── config.toml                          configuration CLI
├── migrations/                          schéma, appliqué dans l'ordre
│   ├── 20261128100000_socle_profils.sql     PostGIS, profils, rôles
│   ├── 20261128100100_fermes_parcelles.sql  fermes, membres, parcelles GPS
│   ├── 20261128100200_activites.sql         journal, ventes, récoltes, calendrier, tâches
│   ├── 20261128100300_ia_qualite.sql        journal IA, limite 1 appel/10 s, contrôle GPS
│   └── 20261128100400_revoquer_fonctions_trigger.sql  fonctions de trigger retirées de l'API
├── functions/ask-ai/
│   ├── index.ts                         point d'entrée (Deno)
│   ├── handler.ts                       logique testable
│   └── handler.test.ts                  10 tests unitaires
└── tests/
    └── 01_acces_et_donnees.test.sql     53 tests pgTAP (sécurité, intégrité, GPS, IA)
scripts/test-db/
├── run.sh                               lance les tests SQL sans Docker
└── supabase_shim.sql                    imitation minimale de Supabase (TESTS UNIQUEMENT)
```

---

## 3. Modèle de données

| Table | Remplace (localStorage) | Rôle |
|---|---|---|
| `profils` | — | 1 ligne par compte : nom, téléphone, rôle, province |
| `fermes` | — | l'exploitation, avec point GPS |
| `ferme_membres` | — | qui a accès à quelle ferme (propriétaire / agent) |
| `parcelles` | — | surface, culture, stade, point GPS et contour (polygone) |
| `journal_entrees` | `journal` | journal de terrain |
| `ventes` | `sales` | ventes ; `montant_total` calculé par la base |
| `recoltes` | `harvests` | lots récoltés et stockés |
| `evenements_calendrier` | `calendar_events` | calendrier agricole |
| `taches` | `tasks` | tâches et priorités |
| `ia_requetes` | — | trace des appels IA (taille seulement, pas le texte) |
| `v_controle_gps` (vue) | — | anomalies GPS à corriger |

Règles communes à toutes les tables de données :

- **Rattachement à une ferme** (`ferme_id`) : c'est ce qui décide de l'accès.
- **Identifiant `uuid`** que le téléphone peut générer lui-même : une saisie faite
  hors ligne peut être renvoyée plusieurs fois sans créer de doublon (*upsert*).
- **`updated_at`** mis à jour par la base : le téléphone demande « tout ce qui a changé
  depuis ma dernière synchronisation ».
- **Suppression logique** (`deleted_at`) : l'application ne peut jamais effacer
  physiquement une donnée.
- **`created_by` / `created_at`** non modifiables après création.
- **Montants** en `numeric` exact (jamais de virgule flottante), devise `CDF` (affichée FC) ou `USD`.
- **GPS** en WGS 84 (SRID 4326) ; latitude/longitude contrôlées ; date de capture
  obligatoire dès qu'une position est fournie ; index spatiaux.
- Une entrée liée à une parcelle doit appartenir à **la même ferme** que la parcelle.

---

## 4. Qui voit quoi (RLS)

| Rôle | Lecture | Écriture |
|---|---|---|
| visiteur non connecté | rien | rien |
| producteur | ses fermes | ses fermes |
| agent | les fermes où il a été ajouté | les mêmes |
| superviseur | toutes les fermes de sa `province_supervision` | rien |
| admin | tout | tout |

- Le rôle n'est **jamais** pris dans les données d'inscription envoyées par le
  téléphone ; tout nouveau compte est `producteur`. Seul un admin (ou l'éditeur SQL)
  change un rôle ou une province de supervision.
- Le créateur d'une ferme en devient propriétaire ; il peut ajouter des agents.
- On ne peut pas retirer le dernier propriétaire d'une ferme.

> **À valider** : ces quatre rôles sont une hypothèse de travail, pas une règle
> PNDA documentée.

---

## 5. Mise en place (Windows, PowerShell)

### 5.1 Une fois pour toutes

1. **Créer le projet Supabase** (action humaine) : <https://supabase.com/dashboard>
   → *New project* → nom `pnda-cultura`, mot de passe de base à conserver dans un
   gestionnaire de mots de passe. *(Fait : réf. `hxnidhownajcfqcllywv`, eu-west-1.)*
2. **Récupérer la référence du projet** : *Project Settings → General → Reference ID*.
3. Dans le dossier du projet :

```powershell
cd C:\Projets\pnda-cultura
npx supabase login                       # ouvre le navigateur
npx supabase link --project-ref <REFERENCE_ID>
```

### 5.2 Appliquer le schéma

```powershell
npx supabase db push        # applique les migrations dans l'ordre
```

Vérifier ensuite dans le tableau de bord : *Table Editor* (10 tables + 1 vue) et
*Advisors → Security*. Il reste 7 avertissements « Signed-In Users Can Execute
SECURITY DEFINER Function » : ils sont **attendus** (fonctions utilisées par la RLS
et par `ask-ai`, qui ne renvoient que des informations sur l'utilisateur connecté).

**Si `db push` reste bloqué sur « Initialising login role… »** : la CLI ouvre une
connexion PostgreSQL directe (port 5432) que beaucoup de réseaux bloquent.
Tester avec `Test-NetConnection aws-1-eu-west-1.pooler.supabase.com -Port 5432`.
Solutions : changer de réseau (partage de connexion du téléphone), ou appliquer
chaque fichier de `supabase/migrations/` dans *SQL Editor*, puis enregistrer sa
version dans `supabase_migrations.schema_migrations` pour garder l'historique cohérent.

> État au 28/11/2026 : les 5 migrations sont appliquées sur le projet
> `pnda-cultura` (réf. `hxnidhownajcfqcllywv`, eu-west-1), historique aligné.

### 5.3 Déployer la fonction IA

```powershell
npx supabase secrets set ANTHROPIC_API_KEY=sk-ant-...
npx supabase secrets set ALLOWED_ORIGINS="https://kisungu.github.io,http://localhost:8080"
# optionnel : npx supabase secrets set ANTHROPIC_MODEL=<modèle>
npx supabase functions deploy ask-ai
```

La clé n'est jamais écrite dans le code ni dans Git.

### 5.4 Créer le premier administrateur

Après t'être inscrit une première fois, dans *SQL Editor* :

```sql
update public.profils set role = 'admin'
where id = (select id from auth.users where email = 'ton.email@exemple.cd');
```

---

## 6. Tester

**Schéma et sécurité** (Linux / WSL, sans Docker) :

```bash
sudo apt-get install postgresql-16 postgresql-16-postgis-3 postgresql-16-pgtap
bash scripts/test-db/run.sh        # → « ✔ Tous les tests passent » (53 tests)
```

Avec Docker Desktop, l'équivalent officiel est `npx supabase start` puis `npx supabase test db`.

**Fonction IA** :

```bash
deno test supabase/functions/ask-ai/
```

---

## 7. Comment l'application parlera au backend (étape suivante)

Sans ajouter de dépendance, avec `fetch` :

```js
const SUPABASE_URL = 'https://<REFERENCE_ID>.supabase.co';
const SUPABASE_KEY = '<clé publishable / anon>';   // publique par conception, protégée par la RLS

// Connexion
const s = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
  method: 'POST',
  headers: { apikey: SUPABASE_KEY, 'Content-Type': 'application/json' },
  body: JSON.stringify({ email, password })
}).then(r => r.json());
const auth = { apikey: SUPABASE_KEY, Authorization: `Bearer ${s.access_token}` };

// Enregistrer une vente (upsert : renvoyable sans doublon)
await fetch(`${SUPABASE_URL}/rest/v1/ventes`, {
  method: 'POST',
  headers: { ...auth, 'Content-Type': 'application/json',
             Prefer: 'resolution=merge-duplicates,return=representation' },
  body: JSON.stringify({ id: crypto.randomUUID(), ferme_id, produit: 'Maïs',
                         quantite: 50, prix_unitaire: 350, date_vente: '2026-11-28' })
});

// Conseil IA (remplace l'appel direct à api.anthropic.com)
const { answer } = await fetch(`${SUPABASE_URL}/functions/v1/ask-ai`, {
  method: 'POST',
  headers: { ...auth, 'Content-Type': 'application/json' },
  body: JSON.stringify({ prompt, module: 'parcelles', context: 'Ferme Kalonji, Kwilu' })
}).then(r => r.json());
```

Codes renvoyés par `ask-ai` : `200` réponse, `400` question invalide, `401` non
connecté, `429` moins de 10 s depuis la question précédente, `502/504` service IA
indisponible.

---

## 8. Points à valider / limites connues

- **Rôles** producteur / agent / superviseur / admin : hypothèse à valider.
- **Province, territoire** en texte libre : à brancher sur le référentiel
  administratif officiel (codes) du SII.
- **Identifiant bénéficiaire PNDA** et **indicateurs S&E** : non créés, faute de
  format officiel.
- **Connexion par téléphone (SMS)** : possible avec Supabase Auth, mais demande un
  fournisseur SMS payant (Twilio, Africa's Talking…). Pour l'instant : e-mail + mot de passe.
- **Conflits hors ligne** : la dernière écriture reçue l'emporte. Suffisant pour un
  seul utilisateur par ferme ; à revoir si plusieurs agents saisissent en même temps.
- **Emprise RDC** de `v_controle_gps` : rectangle approximatif, sert à repérer les
  erreurs grossières, pas à valider une frontière.
- **Modèle IA** par défaut `claude-sonnet-4-6` (celui déjà utilisé par l'application) :
  vérifier qu'il est toujours disponible ; modifiable par le secret `ANTHROPIC_MODEL`.
- Élevage, pisciculture, stocks, sol : tables à ajouter quand leurs formulaires de
  saisie existeront dans l'application.
