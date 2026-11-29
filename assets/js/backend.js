/* ============================================
   PNDA-Cultura — Couche backend (Supabase)
   --------------------------------------------
   Sans dépendance : uniquement fetch + localStorage.

   Principe « hors ligne d'abord » :
     1. Chaque saisie est écrite tout de suite dans le cache local
        et ajoutée à une file d'attente (outbox).
     2. synchroniser() envoie la file au serveur (upsert idempotent :
        l'identifiant uuid est créé sur le téléphone, un renvoi ne crée
        pas de doublon), puis récupère ce qui a changé côté serveur.
     3. Une saisie refusée par le serveur n'est JAMAIS effacée : elle passe
        dans la liste des erreurs, visible dans Paramètres.

   API exposée : window.PNDABackend (voir la fin du fichier).
   ============================================ */

(function (global) {
  'use strict';

  /* ── Tables et colonnes envoyées (liste blanche) ────────────────── */
  // On n'envoie jamais created_by / created_at / updated_at / montant_total :
  // ils sont fixés par la base.
  const COLONNES = {
    fermes: ['id', 'nom', 'province', 'territoire', 'localite', 'position',
             'gps_precision_m', 'gps_capture_le', 'deleted_at'],
    parcelles: ['id', 'ferme_id', 'code', 'nom', 'surface_ha', 'culture', 'date_plantation', 'stade',
                'position', 'contour', 'gps_precision_m', 'gps_capture_le', 'notes', 'deleted_at'],
    journal_entrees: ['id', 'ferme_id', 'parcelle_id', 'date_activite', 'heure', 'type_activite',
                      'lieu', 'titre', 'description', 'deleted_at'],
    ventes: ['id', 'ferme_id', 'produit', 'quantite', 'unite', 'prix_unitaire', 'devise',
             'acheteur', 'date_vente', 'mode_paiement', 'notes', 'deleted_at'],
    recoltes: ['id', 'ferme_id', 'parcelle_id', 'produit', 'quantite', 'unite', 'date_recolte',
               'etat', 'lieu_stockage', 'notes', 'deleted_at'],
    evenements_calendrier: ['id', 'ferme_id', 'parcelle_id', 'titre', 'date_evenement', 'heure',
                            'type_evenement', 'lieu', 'notes', 'deleted_at'],
    taches: ['id', 'ferme_id', 'parcelle_id', 'titre', 'echeance', 'heure', 'priorite', 'categorie',
             'notes', 'terminee', 'terminee_le', 'deleted_at']
  };
  // « parcelles » en premier : une parcelle est envoyée avant les saisies qui la citent.
  const TABLES_DONNEES = ['parcelles', 'journal_entrees', 'ventes', 'recoltes', 'evenements_calendrier', 'taches'];

  // Champ de date utilisé pour trier chaque liste (le plus récent d'abord).
  const DATE_TRI = {
    parcelles: 'date_plantation',
    journal_entrees: 'date_activite', ventes: 'date_vente', recoltes: 'date_recolte',
    evenements_calendrier: 'date_evenement', taches: 'echeance'
  };

  const K = {
    session: 'pnda_session',
    profil: 'pnda_profil',
    ferme: 'pnda_ferme',
    outbox: 'pnda_outbox',
    erreurs: 'pnda_outbox_erreurs',
    derniereSync: 'pnda_derniere_sync',
    importFait: 'pnda_import_v1',
    cache: t => `pnda_cache_${t}`,
    curseur: (fermeId, t) => `pnda_curseur_${fermeId}_${t}`
  };

  /* ── Erreurs ─────────────────────────────────────────────────────── */
  class ErreurApi extends Error {
    constructor(status, code, message) {
      super(message || `Erreur ${status}`);
      this.name = 'ErreurApi';
      this.status = status;
      this.code = code || null;
    }
  }
  class ErreurReseau extends Error {
    constructor(message) {
      super(message || 'Pas de connexion au serveur');
      this.name = 'ErreurReseau';
    }
  }

  /* ── Outils ──────────────────────────────────────────────────────── */
  function config() {
    const c = global.PNDA_CONFIG || {};
    if (!c.supabaseUrl || !c.supabaseKey) throw new Error('PNDA_CONFIG manquant (assets/js/config.js)');
    return c;
  }

  function lire(cle, defaut) {
    try {
      const v = global.localStorage.getItem(cle);
      return v === null ? defaut : JSON.parse(v);
    } catch {
      return defaut;
    }
  }

  function ecrire(cle, valeur) {
    try {
      global.localStorage.setItem(cle, JSON.stringify(valeur));
      return true;
    } catch (e) {
      // Stockage plein : on le signale au lieu de perdre la donnée en silence.
      console.error('PNDA: écriture locale impossible', cle, e);
      notifier({ type: 'stockage_plein' });
      return false;
    }
  }

  function supprimerCle(cle) {
    try { global.localStorage.removeItem(cle); } catch { /* rien */ }
  }

  function uuid() {
    if (global.crypto && typeof global.crypto.randomUUID === 'function') return global.crypto.randomUUID();
    const o = new Uint8Array(16);
    global.crypto.getRandomValues(o);
    o[6] = (o[6] & 0x0f) | 0x40;
    o[8] = (o[8] & 0x3f) | 0x80;
    const h = [...o].map(b => b.toString(16).padStart(2, '0')).join('');
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
  }

  function choisir(objet, colonnes) {
    const r = {};
    for (const c of colonnes) if (objet[c] !== undefined) r[c] = versEWKT(objet[c]);
    return r;
  }

  /**
   * Le serveur renvoie les géométries en GeoJSON ; on les renvoie en EWKT
   * (format toujours accepté par PostGIS), en WGS 84 (SRID 4326).
   */
  function versEWKT(v) {
    if (!v || typeof v !== 'object' || !v.type || !Array.isArray(v.coordinates)) return v;
    const pt = c => `${c[0]} ${c[1]}`;
    const anneau = a => `(${a.map(pt).join(', ')})`;
    const poly = p => `(${p.map(anneau).join(', ')})`;
    switch (v.type) {
      case 'Point': return `SRID=4326;POINT(${pt(v.coordinates)})`;
      case 'Polygon': return `SRID=4326;MULTIPOLYGON(${poly(v.coordinates)})`;
      case 'MultiPolygon': return `SRID=4326;MULTIPOLYGON(${v.coordinates.map(poly).join(', ')})`;
      default: return v;
    }
  }

  /** Date du jour au format ISO (AAAA-MM-JJ), à l'heure locale du téléphone. */
  function aujourdhuiISO() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  /** Convertit « 19/11/2026 » ou « 2026-11-19 » en « 2026-11-19 » ; sinon null. */
  function dateISO(valeur) {
    if (!valeur || typeof valeur !== 'string') return null;
    if (/^\d{4}-\d{2}-\d{2}$/.test(valeur)) return valeur;
    const m = valeur.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : null;
  }

  function enLigne() {
    return !global.navigator || global.navigator.onLine !== false;
  }

  /* ── Événements pour l'interface ─────────────────────────────────── */
  const ecouteurs = new Set();
  function surChangement(fn) { ecouteurs.add(fn); return () => ecouteurs.delete(fn); }
  function notifier(detail) {
    for (const fn of ecouteurs) {
      try { fn(detail); } catch (e) { console.error('PNDA: écouteur', e); }
    }
  }

  /* ── HTTP ────────────────────────────────────────────────────────── */
  async function http(chemin, { method = 'GET', body, jeton, prefer } = {}) {
    const c = config();
    const entetes = { apikey: c.supabaseKey, 'Content-Type': 'application/json' };
    if (jeton) entetes.Authorization = `Bearer ${jeton}`;
    if (prefer) entetes.Prefer = prefer;

    let reponse;
    try {
      reponse = await global.fetch(c.supabaseUrl + chemin, {
        method,
        headers: entetes,
        body: body === undefined ? undefined : JSON.stringify(body)
      });
    } catch (e) {
      throw new ErreurReseau(e && e.message);
    }

    const texte = await reponse.text();
    let donnees = null;
    if (texte) {
      try { donnees = JSON.parse(texte); } catch { donnees = texte; }
    }
    if (!reponse.ok) {
      const d = donnees && typeof donnees === 'object' ? donnees : {};
      throw new ErreurApi(
        reponse.status,
        d.code || d.error_code || d.error || null,
        d.message || d.msg || d.error_description || d.error || `Erreur ${reponse.status}`
      );
    }
    return donnees;
  }

  /* ── Session ─────────────────────────────────────────────────────── */
  function session() { return lire(K.session, null); }

  function enregistrerSession(s) {
    if (!s || !s.access_token) return null;
    const propre = {
      access_token: s.access_token,
      refresh_token: s.refresh_token,
      expires_at: s.expires_at || Math.floor(Date.now() / 1000) + (s.expires_in || 3600),
      user: { id: s.user && s.user.id, email: s.user && s.user.email }
    };
    ecrire(K.session, propre);
    return propre;
  }

  /** Renvoie un jeton valide, en le rafraîchissant si nécessaire. */
  async function jetonValide({ forcer = false } = {}) {
    const s = session();
    if (!s) return null;
    const expire = s.expires_at * 1000 - 60_000 < Date.now();
    if (!expire && !forcer) return s.access_token;
    try {
      const nouvelle = await http('/auth/v1/token?grant_type=refresh_token', {
        method: 'POST',
        body: { refresh_token: s.refresh_token }
      });
      return enregistrerSession(nouvelle).access_token;
    } catch (e) {
      if (e instanceof ErreurReseau) return s.access_token; // hors ligne : on garde l'ancien
      if (e instanceof ErreurApi && e.status >= 400 && e.status < 500) {
        // Session révoquée ou expirée : on la retire, les données locales restent.
        supprimerCle(K.session);
        notifier({ type: 'session_expiree' });
        return null;
      }
      throw e;
    }
  }

  /** Requête authentifiée ; réessaie une fois après rafraîchissement si 401. */
  async function api(chemin, options = {}) {
    let jeton = await jetonValide();
    if (!jeton) throw new ErreurApi(401, 'NON_AUTHENTIFIE', 'Connexion requise');
    try {
      return await http(chemin, { ...options, jeton });
    } catch (e) {
      if (e instanceof ErreurApi && e.status === 401) {
        jeton = await jetonValide({ forcer: true });
        if (!jeton) throw e;
        return http(chemin, { ...options, jeton });
      }
      throw e;
    }
  }

  /* ── Authentification ────────────────────────────────────────────── */
  /** Adresse de retour après le lien de confirmation : la page actuelle (sans #). */
  function adresseRetour() {
    const loc = global.location;
    if (!loc || !/^https?:$/.test(loc.protocol)) return null;
    return `${loc.origin}${loc.pathname}`;
  }

  /**
   * Après un clic sur le lien de confirmation (ou de récupération), Supabase
   * renvoie vers l'application avec la session dans l'ancre :
   *   #access_token=…&refresh_token=…&expires_at=…&type=signup
   * On vérifie le jeton auprès du serveur, on enregistre la session, puis
   * on efface l'ancre de la barre d'adresse (les jetons ne doivent pas y rester).
   * Renvoie null s'il n'y a rien à traiter, { erreur } si le lien est invalide.
   */
  async function recupererSessionDepuisURL() {
    const loc = global.location;
    if (!loc || !loc.hash || loc.hash.length < 2) return null;
    const p = new URLSearchParams(loc.hash.slice(1));
    const nettoyer = () => {
      try { global.history.replaceState(null, '', `${loc.pathname}${loc.search}`); } catch { /* rien */ }
    };
    if (p.get('error') || p.get('error_description')) {
      nettoyer();
      return { erreur: (p.get('error_description') || p.get('error')).replace(/\+/g, ' ') };
    }
    const jeton = p.get('access_token');
    if (!jeton) return null;
    nettoyer();
    const utilisateur = await http('/auth/v1/user', { jeton });
    const s = enregistrerSession({
      access_token: jeton,
      refresh_token: p.get('refresh_token'),
      expires_at: Number(p.get('expires_at')) || undefined,
      expires_in: Number(p.get('expires_in')) || 3600,
      user: utilisateur
    });
    notifier({ type: 'connecte' });
    return { session: s, type: p.get('type') };
  }

  async function inscrire(email, motDePasse, nomComplet) {
    const retour = adresseRetour();
    const r = await http(`/auth/v1/signup${retour ? `?redirect_to=${encodeURIComponent(retour)}` : ''}`, {
      method: 'POST',
      body: { email, password: motDePasse, data: { nom_complet: nomComplet || null } }
    });
    // Si la confirmation par e-mail est activée, Supabase ne renvoie pas de session.
    const s = r && r.access_token ? enregistrerSession(r) : null;
    if (s) notifier({ type: 'connecte' });
    return { session: s, confirmationRequise: !s };
  }

  async function connecter(email, motDePasse) {
    const r = await http('/auth/v1/token?grant_type=password', {
      method: 'POST',
      body: { email, password: motDePasse }
    });
    const s = enregistrerSession(r);
    notifier({ type: 'connecte' });
    return s;
  }

  function enAttente() { return lire(K.outbox, []).length; }

  /**
   * Déconnexion. Refusée tant que des saisies attendent d'être envoyées,
   * sauf si forcer = true (elles restent alors sur le téléphone).
   */
  async function deconnecter({ forcer = false } = {}) {
    if (enAttente() > 0 && !forcer) {
      throw new ErreurApi(409, 'SAISIES_EN_ATTENTE', 'Des saisies ne sont pas encore envoyées');
    }
    const s = session();
    if (s) {
      try { await http('/auth/v1/logout', { method: 'POST', jeton: s.access_token }); } catch { /* hors ligne */ }
    }
    supprimerCle(K.session);
    supprimerCle(K.profil);
    if (enAttente() === 0) {
      // Rien en attente : on vide le cache pour l'utilisateur suivant du téléphone.
      supprimerCle(K.ferme);
      for (const t of ['fermes', ...TABLES_DONNEES]) supprimerCle(K.cache(t));
      for (let i = global.localStorage.length - 1; i >= 0; i--) {
        const cle = global.localStorage.key(i);
        if (cle && cle.startsWith('pnda_curseur_')) supprimerCle(cle);
      }
    }
    notifier({ type: 'deconnecte' });
  }

  /* ── Profil et ferme ─────────────────────────────────────────────── */
  function profil() { return lire(K.profil, null); }
  function ferme() { return lire(K.ferme, null); }

  /** Charge le profil et les fermes de l'utilisateur depuis le serveur. */
  async function chargerContexte() {
    const s = session();
    if (!s) return { profil: null, ferme: null, fermes: [] };
    const [profils, fermes] = await Promise.all([
      api(`/rest/v1/profils?id=eq.${s.user.id}&select=*`),
      api('/rest/v1/fermes?select=*&deleted_at=is.null&order=created_at.asc')
    ]);
    const p = profils[0] || null;
    ecrire(K.profil, p);
    ecrire(K.cache('fermes'), fermes);

    const courante = ferme();
    let choisie = courante && fermes.find(f => f.id === courante.id);
    // Une ferme créée hors ligne n'est pas encore sur le serveur : on la garde.
    if (!choisie && courante && lire(K.outbox, []).some(o => o.table === 'fermes' && o.record.id === courante.id)) {
      choisie = courante;
    }
    choisie = choisie || fermes[0] || null;
    if (choisie) ecrire(K.ferme, choisie); else supprimerCle(K.ferme);
    notifier({ type: 'contexte' });
    return { profil: p, ferme: choisie, fermes };
  }

  /**
   * Crée une ferme (possible hors ligne). position : { latitude, longitude,
   * precision, capture } issu du GPS, ou null.
   */
  function creerFerme({ nom, province, territoire, localite, position }) {
    if (!nom || !String(nom).trim()) throw new Error('Le nom de la ferme est obligatoire');
    const rec = {
      id: uuid(),
      nom: String(nom).trim(),
      province: province || null,
      territoire: territoire || null,
      localite: localite || null
    };
    if (position) {
      rec.position = `SRID=4326;POINT(${position.longitude} ${position.latitude})`;
      rec.gps_precision_m = position.precision != null ? Math.round(position.precision * 100) / 100 : null;
      rec.gps_capture_le = position.capture || new Date().toISOString();
    }
    ecrire(K.ferme, { ...rec, _enAttente: true });
    ajouterOutbox('fermes', rec);
    notifier({ type: 'contexte' });
    return rec;
  }

  /** Met à jour la ferme courante (ex. ajout de la position GPS). Possible hors ligne. */
  function mettreAJourFerme(changements) {
    const f = exigerFerme();
    const maj = { ...f, ...changements };
    if (changements.position && typeof changements.position === 'object' && changements.position.latitude != null) {
      const p = changements.position;
      maj.position = `SRID=4326;POINT(${p.longitude} ${p.latitude})`;
      maj.gps_precision_m = p.precision != null ? Math.round(p.precision * 100) / 100 : null;
      maj.gps_capture_le = p.capture || new Date().toISOString();
    } else if (maj.position && typeof maj.position === 'object' && Array.isArray(maj.position.coordinates)) {
      // Position renvoyée par le serveur en GeoJSON : renvoyée telle quelle en EWKT.
      const [lon, lat] = maj.position.coordinates;
      maj.position = `SRID=4326;POINT(${lon} ${lat})`;
    }
    ecrire(K.ferme, { ...maj, _enAttente: true });
    ajouterOutbox('fermes', maj);
    notifier({ type: 'contexte' });
    return maj;
  }

  /* ── Cache local et file d'attente ───────────────────────────────── */
  function cache(table) { return lire(K.cache(table), []); }

  function mettreEnCache(table, ligne) {
    const lignes = cache(table);
    const i = lignes.findIndex(l => l.id === ligne.id);
    if (i >= 0) lignes[i] = ligne; else lignes.unshift(ligne);
    return ecrire(K.cache(table), lignes);
  }

  function ajouterOutbox(table, record) {
    const outbox = lire(K.outbox, []);
    const propre = choisir(record, COLONNES[table]);
    // Une même ligne modifiée plusieurs fois hors ligne : on n'envoie que son dernier état.
    const i = outbox.findIndex(o => o.table === table && o.record.id === propre.id);
    if (i >= 0) outbox[i].record = { ...outbox[i].record, ...propre };
    else outbox.push({ table, record: propre, ajoute_le: new Date().toISOString() });
    return ecrire(K.outbox, outbox);
  }

  function exigerFerme() {
    const f = ferme();
    if (!f) throw new Error('Aucune ferme sélectionnée');
    return f;
  }

  /** Enregistre une nouvelle saisie (ou remplace une saisie existante par son id). */
  function enregistrer(table, champs) {
    if (!TABLES_DONNEES.includes(table)) throw new Error(`Table inconnue : ${table}`);
    const f = exigerFerme();
    const ligne = {
      ...choisir(champs, COLONNES[table]),
      id: champs.id || uuid(),
      ferme_id: f.id,
      _enAttente: true,
      _cree_localement: new Date().toISOString()
    };
    if (!mettreEnCache(table, ligne)) throw new Error('Stockage du téléphone plein : saisie non enregistrée');
    if (!ajouterOutbox(table, ligne)) throw new Error('Stockage du téléphone plein : saisie non enregistrée');
    notifier({ type: 'donnees', table });
    return ligne;
  }

  /** Modifie une saisie existante (fusion des champs). */
  function modifier(table, id, changements) {
    const existante = cache(table).find(l => l.id === id);
    if (!existante) throw new Error('Saisie introuvable');
    return enregistrer(table, { ...existante, ...changements, id });
  }

  /** Suppression logique : la ligne est conservée avec deleted_at. */
  function supprimer(table, id) {
    return modifier(table, id, { deleted_at: new Date().toISOString() });
  }

  /** Saisies de la ferme courante, non supprimées, les plus récentes d'abord. */
  function lister(table) {
    const f = ferme();
    if (!f) return [];
    const champ = DATE_TRI[table];
    return cache(table)
      .filter(l => l.ferme_id === f.id && !l.deleted_at)
      .sort((a, b) => {
        const da = a[champ] || a._cree_localement || a.created_at || '';
        const db = b[champ] || b._cree_localement || b.created_at || '';
        return db.localeCompare(da);
      });
  }

  /* ── Synchronisation ─────────────────────────────────────────────── */
  let syncEnCours = null;

  function synchroniser() {
    if (syncEnCours) return syncEnCours;
    syncEnCours = executerSync().finally(() => { syncEnCours = null; });
    return syncEnCours;
  }

  async function executerSync() {
    if (!session()) return { statut: 'non_connecte', envoyes: 0, erreurs: 0 };
    if (!enLigne()) return etatSync('hors_ligne');

    notifier({ type: 'sync_debut' });
    let envoyes = 0;
    let nouvellesErreurs = 0;

    try {
      // 1. Envoi de la file, dans l'ordre (une ferme avant ses saisies).
      for (const element of [...lire(K.outbox, [])]) {
        try {
          const lignes = await api(`/rest/v1/${element.table}?on_conflict=id`, {
            method: 'POST',
            body: [element.record],
            prefer: 'resolution=merge-duplicates,return=representation'
          });
          const serveur = Array.isArray(lignes) ? lignes[0] : null;
          retirerOutbox(element);
          if (serveur) {
            if (element.table === 'fermes') {
              const f = ferme();
              if (f && f.id === serveur.id) ecrire(K.ferme, serveur);
              mettreEnCache('fermes', serveur);
            } else {
              mettreEnCache(element.table, serveur);
            }
          }
          envoyes++;
        } catch (e) {
          if (e instanceof ErreurReseau) return etatSync('hors_ligne', envoyes);
          if (e instanceof ErreurApi && (e.status === 401 || e.status === 429 || e.status >= 500)) {
            return etatSync(e.status === 401 ? 'session_expiree' : 'erreur_serveur', envoyes);
          }
          // Refus définitif (donnée invalide, droits) : on met la saisie de côté, sans la perdre.
          mettreDeCote(element, e);
          nouvellesErreurs++;
        }
      }

      // 2. Récupération des changements du serveur pour la ferme courante.
      const f = ferme();
      if (f && !f._enAttente) {
        for (const table of TABLES_DONNEES) await recuperer(table, f.id);
      }

      ecrire(K.derniereSync, new Date().toISOString());
      return etatSync('ok', envoyes, nouvellesErreurs);
    } catch (e) {
      if (e instanceof ErreurReseau) return etatSync('hors_ligne', envoyes);
      console.error('PNDA: synchronisation', e);
      return etatSync('erreur_serveur', envoyes);
    }
  }

  function retirerOutbox(element) {
    const outbox = lire(K.outbox, []).filter(
      o => !(o.table === element.table && o.record.id === element.record.id && o.ajoute_le === element.ajoute_le)
    );
    ecrire(K.outbox, outbox);
  }

  function mettreDeCote(element, erreur) {
    retirerOutbox(element);
    const erreurs = lire(K.erreurs, []);
    erreurs.push({ ...element, erreur: erreur.message, code: erreur.code, statut: erreur.status, le: new Date().toISOString() });
    ecrire(K.erreurs, erreurs);
    const ligne = cache(element.table).find(l => l.id === element.record.id);
    if (ligne) mettreEnCache(element.table, { ...ligne, _enAttente: false, _erreur: erreur.message });
    const f = ferme();
    if (element.table === 'fermes' && f && f.id === element.record.id) {
      ecrire(K.ferme, { ...f, _enAttente: false, _erreur: erreur.message });
    }
    notifier({ type: 'erreur_saisie', table: element.table, message: erreur.message });
  }

  async function recuperer(table, fermeId) {
    const cleCurseur = K.curseur(fermeId, table);
    let curseur = lire(cleCurseur, null);
    const enAttenteIds = new Set(lire(K.outbox, []).filter(o => o.table === table).map(o => o.record.id));

    for (;;) {
      const filtre = curseur ? `&updated_at=gt.${encodeURIComponent(curseur)}` : '';
      const lignes = await api(
        `/rest/v1/${table}?ferme_id=eq.${fermeId}${filtre}&order=updated_at.asc&limit=500&select=*`
      );
      for (const ligne of lignes) {
        // Une modification locale pas encore envoyée l'emporte sur la version serveur.
        if (!enAttenteIds.has(ligne.id)) mettreEnCache(table, ligne);
        curseur = ligne.updated_at;
      }
      ecrire(cleCurseur, curseur);
      if (lignes.length) notifier({ type: 'donnees', table });
      if (lignes.length < 500) break;
    }
  }

  function etatSync(statut, envoyes = 0, erreurs = 0) {
    const etat = { statut, envoyes, erreurs, enAttente: enAttente(), derniere: lire(K.derniereSync, null) };
    notifier({ type: 'sync_fin', ...etat });
    return etat;
  }

  function erreursSaisies() { return lire(K.erreurs, []); }

  /* ── Reprise des anciennes données locales (avant le backend) ────── */
  /**
   * Importe une seule fois les saisies faites avec l'ancienne version
   * (clés journal, sales, harvests, calendar_events, tasks).
   * Les anciennes clés ne sont PAS effacées.
   */
  function importerAnciennesDonnees() {
    if (lire(K.importFait, null) || !ferme()) return null;
    const bilan = { importees: 0, ignorees: 0 };
    const essai = (table, champs) => {
      try { enregistrer(table, champs); bilan.importees++; } catch { bilan.ignorees++; }
    };
    const valide = (...valeurs) => valeurs.every(v => v !== null && v !== undefined && v !== '');

    for (const e of lire('journal', [])) {
      if (!valide(e.title, e.body)) { bilan.ignorees++; continue; }
      essai('journal_entrees', { titre: e.title, description: e.body, date_activite: dateISO(e.date) || undefined });
    }
    for (const v of lire('sales', [])) {
      if (!valide(v.product) || !(Number(v.qty) > 0) || !(Number(v.price) >= 0)) { bilan.ignorees++; continue; }
      essai('ventes', {
        produit: v.product, quantite: Number(v.qty), prix_unitaire: Number(v.price),
        unite: 'non précisée', devise: 'CDF', date_vente: dateISO(v.date) || undefined
      });
    }
    for (const r of lire('harvests', [])) {
      if (!valide(r.product, dateISO(r.date)) || !(Number(r.quantity) > 0)) { bilan.ignorees++; continue; }
      essai('recoltes', {
        produit: r.product, quantite: Number(r.quantity),
        unite: ['kg', 'tonnes', 'unités', 'litres'].includes(r.unit) ? r.unit : 'kg',
        date_recolte: dateISO(r.date), etat: r.quality || null, lieu_stockage: r.location || null, notes: r.notes || null
      });
    }
    for (const ev of lire('calendar_events', [])) {
      if (!valide(ev.title, dateISO(ev.date))) { bilan.ignorees++; continue; }
      essai('evenements_calendrier', {
        titre: ev.title, date_evenement: dateISO(ev.date), heure: ev.time || null,
        type_evenement: ev.type || null, lieu: ev.location || null, notes: ev.notes || null
      });
    }
    for (const t of lire('tasks', [])) {
      if (!valide(t.title)) { bilan.ignorees++; continue; }
      essai('taches', { titre: t.title, terminee: !!t.done, terminee_le: t.done ? new Date().toISOString() : null });
    }
    ecrire(K.importFait, { le: new Date().toISOString(), ...bilan });
    return bilan;
  }

  /* ── Prix du marché (données partagées, non rattachées à une ferme) ─ */
  const COLONNES_PRIX = ['produit', 'marche', 'province', 'territoire', 'unite', 'prix', 'devise',
                         'date_releve', 'source', 'notes'];

  /** Derniers relevés ; hors ligne, la dernière liste connue (avec sa date). */
  async function listerPrix() {
    try {
      const lignes = await api('/rest/v1/prix_marche?deleted_at=is.null&order=date_releve.desc,created_at.desc&limit=300&select=*');
      const r = { lignes, le: new Date().toISOString(), perime: false };
      ecrire('pnda_prix_marche', r);
      return r;
    } catch (e) {
      const enCache = lire('pnda_prix_marche', null);
      if (enCache) return { ...enCache, perime: true };
      throw e;
    }
  }

  /** Saisie d'un relevé (agent ou admin). Nécessite le réseau. */
  async function ajouterPrix(champs) {
    const lignes = await api('/rest/v1/prix_marche', {
      method: 'POST',
      body: [choisir(champs, COLONNES_PRIX)],
      prefer: 'return=representation'
    });
    await listerPrix().catch(() => null);
    return lignes[0];
  }

  /** Rôle de l'utilisateur connecté (profil chargé à la connexion). */
  function peutSaisirPrix() {
    const p = profil();
    return !!p && ['agent', 'admin'].includes(p.role);
  }

  /* ── IA ──────────────────────────────────────────────────────────── */
  async function demanderIA(prompt, { module = null, contexte = null } = {}) {
    const r = await api('/functions/v1/ask-ai', {
      method: 'POST',
      body: { prompt, module, context: contexte }
    });
    return r.answer;
  }

  /* ── Synchronisation automatique ─────────────────────────────────── */
  function demarrerSyncAuto(intervalleMs = 60_000) {
    if (global.addEventListener) global.addEventListener('online', () => synchroniser());
    return setInterval(() => {
      if (enAttente() > 0 || !global.document || global.document.visibilityState === 'visible') synchroniser();
    }, intervalleMs);
  }

  const PNDABackend = {
    // session
    session, inscrire, connecter, deconnecter, jetonValide, recupererSessionDepuisURL,
    // contexte
    profil, ferme, chargerContexte, creerFerme, mettreAJourFerme,
    // données
    enregistrer, modifier, supprimer, lister, cache,
    // synchronisation
    synchroniser, demarrerSyncAuto, enAttente, erreursSaisies, importerAnciennesDonnees,
    derniereSync: () => lire(K.derniereSync, null),
    // marché
    listerPrix, ajouterPrix, peutSaisirPrix,
    // IA
    demanderIA,
    // divers
    surChangement, aujourdhuiISO, dateISO, uuid, versEWKT,
    ErreurApi, ErreurReseau, TABLES_DONNEES, COLONNES
  };

  global.PNDABackend = PNDABackend;
  if (typeof module !== 'undefined' && module.exports) module.exports = PNDABackend;
})(typeof window !== 'undefined' ? window : globalThis);
