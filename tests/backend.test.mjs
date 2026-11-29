// Tests unitaires de assets/js/backend.js (faux serveur, sans réseau).
// Lancer : node --test tests/
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

class Stockage {
  constructor() { this.m = new Map(); }
  getItem(k) { return this.m.has(k) ? this.m.get(k) : null; }
  setItem(k, v) { this.m.set(k, String(v)); }
  removeItem(k) { this.m.delete(k); }
  key(i) { return [...this.m.keys()][i] ?? null; }
  get length() { return this.m.size; }
}

let B;
let appels;
let serveur; // (url, init) => { status, body }

function json(status, body) { return { status, body }; }

beforeEach(() => {
  globalThis.localStorage = new Stockage();
  Object.defineProperty(globalThis, 'navigator', { value: { onLine: true }, configurable: true, writable: true });
  globalThis.PNDA_CONFIG = { supabaseUrl: 'https://x.supabase.co', supabaseKey: 'sb_publishable_test' };
  appels = [];
  serveur = () => json(200, []);
  globalThis.fetch = async (url, init) => {
    appels.push({ url, init });
    const r = await serveur(url, init);
    if (r === 'reseau') throw new TypeError('Failed to fetch');
    return new Response(r.body === undefined ? '' : JSON.stringify(r.body), { status: r.status });
  };
  delete require.cache[require.resolve('../assets/js/backend.js')];
  B = require('../assets/js/backend.js');
});

function connecterFaux() {
  localStorage.setItem('pnda_session', JSON.stringify({
    access_token: 'jeton', refresh_token: 'r', expires_at: Math.floor(Date.now() / 1000) + 3600,
    user: { id: 'u1', email: 'a@b.cd' }
  }));
}

test('dateISO convertit les dates françaises et rejette le reste', () => {
  assert.equal(B.dateISO('19/11/2026'), '2026-11-19');
  assert.equal(B.dateISO('5/5/2026'), '2026-05-05');
  assert.equal(B.dateISO('2026-05-05'), '2026-05-05');
  assert.equal(B.dateISO('hier'), null);
});

test('connexion : la session est enregistrée', async () => {
  serveur = () => json(200, { access_token: 'a', refresh_token: 'r', expires_in: 3600, user: { id: 'u1', email: 'a@b.cd' } });
  await B.connecter('a@b.cd', 'secret');
  assert.equal(B.session().user.id, 'u1');
  assert.match(appels[0].url, /grant_type=password/);
  assert.equal(appels[0].init.headers.apikey, 'sb_publishable_test');
});

test('inscription avec confirmation e-mail : pas de session', async () => {
  serveur = () => json(200, { id: 'u1', email: 'a@b.cd' });
  const r = await B.inscrire('a@b.cd', 'secret', 'Alice');
  assert.equal(r.confirmationRequise, true);
  assert.equal(B.session(), null);
  assert.deepEqual(JSON.parse(appels[0].init.body).data, { nom_complet: 'Alice' });
});

test('hors ligne : la saisie est gardée en local et en file', async () => {
  connecterFaux();
  B.creerFerme({ nom: 'Ferme Kalonji', province: 'Kwilu' });
  const v = B.enregistrer('ventes', { produit: 'Maïs', quantite: 50, prix_unitaire: 350, unite: 'kg', montant_total: 999 });
  assert.equal(B.enAttente(), 2);
  assert.equal(B.lister('ventes')[0].id, v.id);

  serveur = () => 'reseau';
  const etat = await B.synchroniser();
  assert.equal(etat.statut, 'hors_ligne');
  assert.equal(B.enAttente(), 2, 'rien perdu');
  const outbox = JSON.parse(localStorage.getItem('pnda_outbox'));
  assert.equal(outbox[1].record.montant_total, undefined, 'colonne calculée jamais envoyée');
});

test('synchronisation : ferme puis saisie, upsert idempotent, cache remplacé', async () => {
  connecterFaux();
  const f = B.creerFerme({ nom: 'Ferme Kalonji', position: { latitude: -5.05, longitude: 18.83, precision: 6.5, capture: '2026-11-28T10:00:00Z' } });
  const v = B.enregistrer('ventes', { produit: 'Maïs', quantite: 50, prix_unitaire: 350 });

  serveur = (url, init) => {
    if (init.method === 'POST') {
      const [rec] = JSON.parse(init.body);
      return json(201, [{ ...rec, created_by: 'u1', updated_at: '2026-11-28T10:00:01.000001+00:00',
        ...(url.includes('/ventes') ? { montant_total: 17500 } : {}) }]);
    }
    return json(200, []);
  };
  const etat = await B.synchroniser();
  assert.equal(etat.statut, 'ok');
  assert.equal(B.enAttente(), 0);

  const posts = appels.filter(a => a.init.method === 'POST');
  assert.match(posts[0].url, /\/rest\/v1\/fermes\?on_conflict=id$/);
  assert.match(posts[1].url, /\/rest\/v1\/ventes\?on_conflict=id$/);
  assert.equal(posts[0].init.headers.Prefer, 'resolution=merge-duplicates,return=representation');
  assert.equal(JSON.parse(posts[0].init.body)[0].position, 'SRID=4326;POINT(18.83 -5.05)');
  assert.equal(posts[0].init.headers.Authorization, 'Bearer jeton');

  assert.equal(B.ferme().id, f.id);
  assert.equal(B.ferme()._enAttente, undefined);
  assert.equal(B.lister('ventes')[0].montant_total, 17500);
  assert.equal(B.lister('ventes')[0].id, v.id);
  assert.ok(appels.some(a => a.url.includes(`/rest/v1/taches?ferme_id=eq.${f.id}`)), 'récupération des changements');
});

test('refus définitif du serveur : saisie mise de côté, jamais effacée', async () => {
  connecterFaux();
  localStorage.setItem('pnda_ferme', JSON.stringify({ id: 'f1', nom: 'F' }));
  B.enregistrer('taches', { titre: 'x', priorite: 'inconnue' });
  serveur = (url, init) => init.method === 'POST'
    ? json(400, { code: '23514', message: 'violates check constraint' })
    : json(200, []);
  const etat = await B.synchroniser();
  assert.equal(etat.erreurs, 1);
  assert.equal(B.enAttente(), 0);
  assert.equal(B.erreursSaisies().length, 1);
  assert.equal(B.erreursSaisies()[0].record.titre, 'x');
  assert.match(B.lister('taches')[0]._erreur, /check constraint/);
});

test('erreur serveur (500) : on s\'arrête et on réessaiera', async () => {
  connecterFaux();
  localStorage.setItem('pnda_ferme', JSON.stringify({ id: 'f1', nom: 'F' }));
  B.enregistrer('taches', { titre: 'a' });
  B.enregistrer('taches', { titre: 'b' });
  serveur = () => json(503, { message: 'indisponible' });
  const etat = await B.synchroniser();
  assert.equal(etat.statut, 'erreur_serveur');
  assert.equal(B.enAttente(), 2);
  assert.equal(B.erreursSaisies().length, 0);
});

test('jeton expiré : rafraîchi avant l\'appel', async () => {
  localStorage.setItem('pnda_session', JSON.stringify({
    access_token: 'vieux', refresh_token: 'r1', expires_at: 10, user: { id: 'u1', email: 'a@b.cd' }
  }));
  serveur = (url) => url.includes('refresh_token')
    ? json(200, { access_token: 'neuf', refresh_token: 'r2', expires_in: 3600, user: { id: 'u1', email: 'a@b.cd' } })
    : json(200, { answer: 'Semez après la pluie.' });
  const reponse = await B.demanderIA('Quand semer ?', { module: 'parcelles' });
  assert.equal(reponse, 'Semez après la pluie.');
  assert.equal(appels[1].init.headers.Authorization, 'Bearer neuf');
  assert.equal(B.session().refresh_token, 'r2');
});

test('session révoquée : retirée, données locales conservées', async () => {
  localStorage.setItem('pnda_session', JSON.stringify({
    access_token: 'vieux', refresh_token: 'r1', expires_at: 10, user: { id: 'u1', email: 'a@b.cd' }
  }));
  localStorage.setItem('pnda_ferme', JSON.stringify({ id: 'f1', nom: 'F' }));
  B.enregistrer('taches', { titre: 'a' });
  serveur = () => json(400, { error: 'invalid_grant' });
  await assert.rejects(() => B.demanderIA('x'), { status: 401 });
  assert.equal(B.session(), null);
  assert.equal(B.enAttente(), 1);
});

test('modifications successives hors ligne : un seul envoi avec le dernier état', () => {
  connecterFaux();
  localStorage.setItem('pnda_ferme', JSON.stringify({ id: 'f1', nom: 'F' }));
  const t = B.enregistrer('taches', { titre: 'a' });
  B.modifier('taches', t.id, { terminee: true });
  const outbox = JSON.parse(localStorage.getItem('pnda_outbox'));
  assert.equal(outbox.length, 1);
  assert.equal(outbox[0].record.terminee, true);
});

test('suppression logique : la ligne disparaît de la liste mais reste en cache', () => {
  connecterFaux();
  localStorage.setItem('pnda_ferme', JSON.stringify({ id: 'f1', nom: 'F' }));
  const t = B.enregistrer('taches', { titre: 'a' });
  B.supprimer('taches', t.id);
  assert.equal(B.lister('taches').length, 0);
  assert.ok(B.cache('taches')[0].deleted_at);
});

test('déconnexion refusée tant que des saisies attendent', async () => {
  connecterFaux();
  localStorage.setItem('pnda_ferme', JSON.stringify({ id: 'f1', nom: 'F' }));
  B.enregistrer('taches', { titre: 'a' });
  await assert.rejects(() => B.deconnecter(), { code: 'SAISIES_EN_ATTENTE' });
  assert.ok(B.session());
});

test('import des anciennes données : une seule fois, anciennes clés conservées', () => {
  connecterFaux();
  localStorage.setItem('pnda_ferme', JSON.stringify({ id: 'f1', nom: 'F' }));
  localStorage.setItem('sales', JSON.stringify([{ id: 1, product: 'Maïs', qty: 50, price: 350, total: 17500, date: '19/11/2026' }]));
  localStorage.setItem('journal', JSON.stringify([{ id: 2, title: 'Visite', body: 'RAS', date: '18/11/2026' }, { id: 3, title: '', body: '' }]));
  localStorage.setItem('harvests', JSON.stringify([{ id: 4, product: 'Manioc', quantity: 250, unit: 'kg', date: '2026-05-05', quality: 'Bon état' }]));

  const bilan = B.importerAnciennesDonnees();
  assert.deepEqual(bilan, { importees: 3, ignorees: 1 });
  assert.equal(B.lister('ventes')[0].date_vente, '2026-11-19');
  assert.equal(B.lister('ventes')[0].unite, 'non précisée');
  assert.equal(B.importerAnciennesDonnees(), null, 'pas de second import');
  assert.ok(localStorage.getItem('sales'), 'ancienne clé conservée');
});

test('inscription : adresse de retour transmise à Supabase', async () => {
  globalThis.location = { protocol: 'https:', origin: 'https://pnda-cultura.vercel.app', pathname: '/', hash: '' };
  serveur = () => json(200, { id: 'u1' });
  await B.inscrire('a@b.cd', 'secret123', 'A');
  assert.match(appels[0].url, /\/auth\/v1\/signup\?redirect_to=https%3A%2F%2Fpnda-cultura\.vercel\.app%2F$/);
  delete globalThis.location;
});

test('retour du lien de confirmation : session vérifiée, ancre effacée', async () => {
  let remplacee = null;
  globalThis.history = { replaceState: (_, __, url) => { remplacee = url; } };
  globalThis.location = { protocol: 'https:', origin: 'https://x', pathname: '/', search: '',
    hash: '#access_token=jet&expires_at=9999999999&expires_in=3600&refresh_token=ref&token_type=bearer&type=signup' };
  serveur = url => url.endsWith('/auth/v1/user') ? json(200, { id: 'u9', email: 'n@b.cd' }) : json(404, {});
  const r = await B.recupererSessionDepuisURL();
  assert.equal(r.type, 'signup');
  assert.equal(B.session().user.id, 'u9');
  assert.equal(B.session().refresh_token, 'ref');
  assert.equal(appels[0].init.headers.Authorization, 'Bearer jet', 'jeton vérifié auprès du serveur');
  assert.equal(remplacee, '/', 'jetons retirés de la barre d\'adresse');
  delete globalThis.location; delete globalThis.history;
});

test('lien expiré : erreur renvoyée, aucune session', async () => {
  globalThis.history = { replaceState: () => {} };
  globalThis.location = { protocol: 'https:', pathname: '/', search: '', hash: '#error=access_denied&error_description=Email+link+is+invalid+or+has+expired' };
  const r = await B.recupererSessionDepuisURL();
  assert.match(r.erreur, /invalid or has expired/);
  assert.equal(B.session(), null);
  delete globalThis.location; delete globalThis.history;
});

test('pas d\'ancre : rien à faire', async () => {
  globalThis.location = { protocol: 'https:', pathname: '/', search: '', hash: '' };
  assert.equal(await B.recupererSessionDepuisURL(), null);
  delete globalThis.location;
});

test('géométries GeoJSON du serveur renvoyées en EWKT', () => {
  assert.equal(B.versEWKT({ type: 'Point', coordinates: [18.8, -5.0] }), 'SRID=4326;POINT(18.8 -5)');
  assert.equal(B.versEWKT({ type: 'MultiPolygon', coordinates: [[[[1, 2], [3, 2], [3, 4], [1, 2]]]] }),
    'SRID=4326;MULTIPOLYGON(((1 2, 3 2, 3 4, 1 2)))');
  assert.equal(B.versEWKT('SRID=4326;POINT(1 2)'), 'SRID=4326;POINT(1 2)');
  assert.equal(B.versEWKT(12), 12);
});

test('parcelle synchronisée avant les saisies qui la citent', async () => {
  connecterFaux();
  localStorage.setItem('pnda_ferme', JSON.stringify({ id: 'f1', nom: 'F' }));
  const p = B.enregistrer('parcelles', { nom: 'Champ Nord', surface_ha: 1.2,
    contour: 'SRID=4326;MULTIPOLYGON(((18.8 -5, 18.801 -5, 18.801 -5.001, 18.8 -5)))', gps_capture_le: '2026-11-29T10:00:00Z' });
  B.enregistrer('journal_entrees', { titre: 'x', description: 'y', parcelle_id: p.id });
  serveur = (url, init) => init.method === 'POST' ? json(201, [{ ...JSON.parse(init.body)[0], updated_at: '2026-11-29T10:00:01+00:00' }]) : json(200, []);
  await B.synchroniser();
  const posts = appels.filter(a => a.init.method === 'POST').map(a => a.url.split('/rest/v1/')[1].split('?')[0]);
  assert.deepEqual(posts, ['parcelles', 'journal_entrees']);
  assert.ok(appels.some(a => a.url.includes('/rest/v1/parcelles?ferme_id=eq.f1')), 'parcelles récupérées du serveur');
});
