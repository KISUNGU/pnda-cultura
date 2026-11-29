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
hors du navigateur.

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
│   ├── 20261128100400_revoquer_fonctions_trigger.sql  fonctions de trigger retirées de l'API
│   ├── 20261128110000_taches_aligner_formulaire.sql   priorités et champs du formulaire Tâches
│   └── 20261128120000_prix_marche.sql                 relevés de prix (agents / admins)
├── functions/ask-ai/
│   ├── index.ts                         point d'entrée (Deno)
│   ├── handler.ts                       logique testable
│   └── handler.test.ts                  10 tests unitaires
└── tests/
    └── 01_acces_et_donnees.test.sql     64 tests pgTAP (sécurité, intégrité, GPS, IA)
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
| `prix_marche` | — | relevés de prix : produit, marché, prix, devise, **date et source obligatoires** ; saisis par agent/admin, lus par tous les connectés |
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
*Advisors → Security*. Il reste 8 avertissements « Signed-In Users Can Execute
SECURITY DEFINER Function » : ils sont **attendus** (fonctions utilisées par la RLS
et par `ask-ai`, qui ne renvoient que des informations sur l'utilisateur connecté).
L'avertissement « Leaked Password Protection Disabled » se règle dans
*Authentication → Providers → Email* (option disponible selon le forfait Supabase).

**Si `db push` reste bloqué sur « Initialising login role… »** : la CLI ouvre une
connexion PostgreSQL directe (port 5432) que beaucoup de réseaux bloquent.
Tester avec `Test-NetConnection aws-1-eu-west-1.pooler.supabase.com -Port 5432`.
Solutions : changer de réseau (partage de connexion du téléphone), ou appliquer
chaque fichier de `supabase/migrations/` dans *SQL Editor*, puis enregistrer sa
version dans `supabase_migrations.schema_migrations` pour garder l'historique cohérent.

> État au 28/11/2026 : les 7 migrations sont appliquées sur le projet
> `pnda-cultura` (réf. `hxnidhownajcfqcllywv`, eu-west-1), historique aligné.

### 5.3 Déployer la fonction IA

Mettre les secrets dans `supabase\.env` (exclu de Git), une ligne `NOM=VALEUR` par secret :

```
ANTHROPIC_API_KEY=sk-ant-api...
ALLOWED_ORIGINS=https://kisungu.github.io,http://localhost:8080
```

```powershell
npx supabase secrets set --env-file supabase\.env
npx supabase secrets list
npx supabase functions deploy ask-ai
```

La clé n'est jamais écrite dans le code ni dans Git, ni tapée en clair dans
l'historique PowerShell.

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
bash scripts/test-db/run.sh        # → « ✔ Tous les tests passent » (64 tests)
```

Avec Docker Desktop, l'équivalent officiel est `npx supabase start` puis `npx supabase test db`.

**Fonction IA** :

```bash
deno test supabase/functions/ask-ai/
```

---

## 7. Branchement de l'application

Fichiers côté application :

| Fichier | Rôle |
|---|---|
| `assets/js/config.js` | URL du projet et clé **publishable** (publique par conception) |
| `assets/js/backend.js` | connexion, file d'attente hors ligne, synchronisation, appel IA (`fetch` seul, sans dépendance) |
| `assets/js/donnees-externes.js` | météo, humidité du sol, ET0, alertes (Open-Meteo), taux de change USD/FC — avec cache hors ligne |
| `assets/js/app.js` | écrans : connexion, ferme, saisies, accueil, finances, météo, marché, paramètres |

Fonctionnement :

1. Au premier lancement : écran **Connexion / Créer un compte**, puis **Ma ferme**
   (nom, province, territoire, localité, position GPS facultative avec sa précision).
2. Chaque saisie (vente, journal, récolte, calendrier, tâche) est d'abord gardée sur
   le téléphone, puis envoyée au serveur dès que le réseau le permet (au retour du
   réseau et toutes les 60 s). Un point orange signale une saisie pas encore envoyée.
3. Une saisie refusée par le serveur n'est jamais effacée : elle apparaît dans
   *Paramètres → Saisies refusées par le serveur*.
4. Les saisies faites avec l'ancienne version (sans compte) sont reprises une seule
   fois après la création de la ferme ; les anciennes données locales ne sont pas effacées.
5. Les conseils IA passent par `ask-ai` : la clé Anthropic n'est plus jamais dans le
   navigateur (l'ancienne clé locale est effacée au démarrage).

Codes renvoyés par `ask-ai` : `200` réponse, `400` question invalide, `401` non
connecté, `429` moins de 10 s depuis la question précédente, `502/504` service IA
indisponible.

### 7.1 Données externes (sans clé API)

| Donnée | Source | Remarques |
|---|---|---|
| Météo 7 jours, pluie, ET0, humidité du sol | [Open-Meteo](https://open-meteo.com) (CC BY 4.0) | Position GPS de la ferme ; à défaut, localité ou territoire géocodé en RDC, homonymes départagés par la province. Gratuit pour un usage **non commercial** : vérifier que ce cadre convient au PNDA. |
| Taux USD → FC | ExchangeRate-API (`open.er-api.com`) | Taux **indicatif, non officiel** (pas celui de la Banque Centrale du Congo). |
| Prix des marchés | Table `prix_marche` | Aucune API fiable : saisis par les agents, avec source et date. |

Seuils d'alerte **provisoires, à valider**, modifiables en un seul endroit
(`SEUILS` dans `donnees-externes.js`) : pluie ≥ 30 mm/jour, chaleur ≥ 35 °C,
vent ≥ 40 km/h. Le bilan hydrique (pluie − ET0 sur 7 jours) signale un déficit
sans seuil arbitraire.

Hors ligne, chaque écran affiche la dernière valeur connue avec sa date.

### 7.2 Réglages Supabase Auth à faire (tableau de bord)

- *Authentication → URL Configuration* → **Site URL** = adresse publique de
  l'application (ex. `https://kisungu.github.io/pnda-cultura/`), sinon le lien de
  confirmation envoyé par e-mail pointe vers `localhost`.
- *Authentication → Sign In / Providers → Email* : par défaut, l'e-mail doit être
  confirmé. Le serveur d'e-mails fourni par Supabase n'envoie qu'à l'équipe du projet,
  et quelques messages par heure : pour de vrais utilisateurs, configurer un SMTP
  (*Authentication → Emails → SMTP Settings*), ou désactiver la confirmation pendant
  la phase pilote (décision à prendre).
- Si `ALLOWED_ORIGINS` est défini, y inclure chaque adresse d'où l'application est
  ouverte (GitHub Pages, `http://localhost:8080`). Ouvrir `index.html` par double-clic
  (`file://`) n'est pas compatible avec cette restriction : utiliser
  `python -m http.server 8080`.

### 7.3 Tests de l'application

```bash
node --test tests/backend.test.mjs                 # 19 tests, faux serveur
node --test tests/donnees-externes.test.mjs        # 11 tests, réponses météo/change simulées
npm i playwright && npx playwright install chromium
node tests/parcours-navigateur.mjs . /tmp/captures # 56 vérifications, Supabase, API et GPS simulés
```

---

## 8. Points à valider / limites connues

- **Rôles** producteur / agent / superviseur / admin : hypothèse à valider.
- **Province, territoire** en texte libre : à brancher sur le référentiel
  administratif officiel (codes) du SII.
- **Identifiant bénéficiaire PNDA** et **indicateurs S&E** : non créés, faute de
  format officiel.
- **Connexion par téléphone (SMS)** : possible avec Supabase Auth, mais demande un
  fournisseur SMS payant (Twilio, Africa's Talking…). Pour l'instant : e-mail + mot de passe.
- **Données de démonstration** : retirées. Les modules sans base (élevage, pisciculture,
  stocks, sol, communauté) affichent « aucune donnée ». Les menus « Parcelle / lieu » des
  formulaires proposent les vraies parcelles (saisie rattachée par `parcelle_id`).
- **Dépenses** : pas encore suivies ; les finances n'affichent que les ventes (ce n'est pas un bénéfice).
- **Élevage, pisciculture, stocks** : pas encore de formulaire de création.
- **Parcelles** : création, modification, archivage ; point GPS et contour relevés en
  marchant d'un coin à l'autre (sans fond de carte). Surface calculée sur l'ellipsoïde
  WGS 84 ; tracé qui se croise refusé côté application et côté base (`st_isvalid`).
- **`sw.js`** : enregistré par `app.js` mais absent (mode hors ligne complet de la
  page elle-même non encore fait ; seules les données sont gérées hors ligne).
- **Conflits hors ligne** : la dernière écriture reçue l'emporte. Suffisant pour un
  seul utilisateur par ferme ; à revoir si plusieurs agents saisissent en même temps.
- **Emprise RDC** de `v_controle_gps` : rectangle approximatif, sert à repérer les
  erreurs grossières, pas à valider une frontière.
- **Modèle IA** par défaut `claude-sonnet-4-6` (celui déjà utilisé par l'application) :
  vérifier qu'il est toujours disponible ; modifiable par le secret `ANTHROPIC_MODEL`.
- Élevage, pisciculture, stocks, sol : tables à ajouter quand leurs formulaires de
  saisie existeront dans l'application.
- **Carte** : les parcelles n'ont pas encore de fond de carte (choix volontaire pour
  limiter les données mobiles) ; une carte Leaflet / OpenStreetMap pourra être ajoutée.

---

## 9. Comptes et données de test

1. **Créer les comptes sans e-mail de confirmation** : *Authentication → Users →
   Add user → Create new user*, cocher **Auto Confirm User**. Utiliser des adresses
   clairement identifiables (ex. `test.agent@…`).
2. **Donner un rôle** (SQL Editor) :

```sql
update public.profils set role = 'agent'
where id = (select id from auth.users where email = 'test.agent@exemple.cd');

update public.profils set role = 'superviseur', province_supervision = 'Kwilu'
where id = (select id from auth.users where email = 'test.superviseur@exemple.cd');
```

3. **Rattacher un agent à une ferme** (le propriétaire peut aussi le faire) :

```sql
insert into public.ferme_membres (ferme_id, user_id, role_membre)
select f.id, u.id, 'agent'
from public.fermes f, auth.users u
where f.nom = 'Ferme Test Kwilu' and u.email = 'test.agent@exemple.cd';
```

4. **Données de test** : les saisir depuis l'application (c'est ce qui teste vraiment
   la chaîne complète), en préfixant les noms par `TEST` pour les retrouver.
