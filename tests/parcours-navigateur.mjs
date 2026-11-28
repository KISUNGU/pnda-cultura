// Parcours navigateur de PNDA-Cultura avec un Supabase simulé (aucun compte réel créé).
// Prérequis : npm i playwright && npx playwright install chromium
// Lancer    : node tests/parcours-navigateur.mjs . /tmp/captures
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';

const APP = process.argv[2];
const OUT = process.argv[3];
mkdirSync(OUT, { recursive: true });
const serveur = spawn('python3', ['-m', 'http.server', '8080', '--bind', '127.0.0.1'], { cwd: APP, stdio: 'ignore' });
await new Promise(r => setTimeout(r, 800));

const resultats = [];
const verifier = (ok, libelle) => { resultats.push(`${ok ? 'ok    ' : 'ÉCHEC '} ${libelle}`); };

const navigateur = await chromium.launch();
const contexte = await navigateur.newContext({
  viewport: { width: 390, height: 844 }, deviceScaleFactor: 2,
  permissions: ['geolocation'], geolocation: { latitude: -5.0412, longitude: 18.8167, accuracy: 7 }
});
const page = await contexte.newPage();
const erreursConsole = [];
page.on('console', m => { if (m.type() === 'error') erreursConsole.push(m.text()); });
page.on('pageerror', e => erreursConsole.push(String(e)));

// ── Faux Supabase ──
const envois = [];
let iaAppels = 0;
await page.route('https://hxnidhownajcfqcllywv.supabase.co/**', async route => {
  const req = route.request();
  const url = new URL(req.url());
  const corps = req.postData() ? JSON.parse(req.postData()) : null;
  const rep = (status, body) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  if (url.pathname === '/auth/v1/signup') {
    return rep(200, { access_token: 'jeton-test', refresh_token: 'r', expires_in: 3600, user: { id: 'u1', email: corps.email } });
  }
  if (url.pathname === '/rest/v1/profils') return rep(200, [{ id: 'u1', nom_complet: 'Alice Mbuyi', role: 'producteur' }]);
  if (url.pathname === '/rest/v1/fermes' && req.method() === 'GET') return rep(200, []);
  if (url.pathname === '/functions/v1/ask-ai') {
    iaAppels++;
    return rep(200, { answer: '**Priorité** : semer après la pluie.\n- Préparer le sol\n- Vérifier les semences', modele: 'test' });
  }
  if (url.pathname.startsWith('/rest/v1/') && req.method() === 'POST') {
    envois.push({ table: url.pathname.split('/').pop(), record: corps[0], auth: req.headers()['authorization'] });
    const r = { ...corps[0], created_by: 'u1', updated_at: new Date().toISOString() };
    if (url.pathname.endsWith('/ventes')) r.montant_total = Math.round(r.quantite * r.prix_unitaire * 100) / 100;
    return rep(201, [r]);
  }
  if (url.pathname.startsWith('/rest/v1/') && req.method() === 'GET') return rep(200, []);
  return rep(404, { message: 'non simulé' });
});

const actif = () => page.evaluate(() => document.querySelector('.screen.active')?.id);
const attendre = ms => page.waitForTimeout(ms);

// Anciennes données locales (version sans backend) à reprendre.
await page.goto('http://127.0.0.1:8080/index.html');
await page.evaluate(() => {
  localStorage.setItem('sales', JSON.stringify([{ id: 1, product: 'Manioc', qty: 100, price: 450, total: 45000, date: '12/11/2026' }]));
  localStorage.setItem('pnda_api_key', 'sk-ant-ancienne-cle');
});
await page.reload();
await attendre(400);

// 1. Accueil sans compte → écran de connexion
verifier(await actif() === 's-auth', 'Sans compte, l\'application ouvre l\'écran de connexion');
verifier(await page.evaluate(() => localStorage.getItem('pnda_api_key')) === null, 'Ancienne clé API effacée du navigateur');
await page.screenshot({ path: `${OUT}/1-connexion.png` });

// 2. Inscription
await page.click('text=Créer un compte');
await page.fill('#signup-password', 'court');
await page.fill('#signup-name', 'Alice Mbuyi');
await page.fill('#signup-email', 'alice@exemple.cd');
await page.click('#signup-submit');
verifier((await page.textContent('#signup-message')).includes('8 caractères'), 'Mot de passe trop court refusé avec un message');
await page.fill('#signup-password', 'MotDePasse2026');
await page.click('#signup-submit');
await attendre(500);
verifier(await actif() === 's-ferme-new', 'Après inscription sans ferme → écran « Ma ferme »');

// 3. Ferme avec GPS
await page.fill('#ferme-nom', 'Ferme Mbuyi');
await page.fill('#ferme-province', 'Kwilu');
await page.fill('#ferme-territoire', 'Bulungu');
await page.click('#ferme-gps-btn');
await attendre(500);
verifier((await page.textContent('#ferme-gps-info')).includes('± 7 m'), 'Position GPS affichée avec sa précision');
await page.screenshot({ path: `${OUT}/2-ferme.png` });
await page.click('text=Enregistrer ma ferme');
await attendre(800);
verifier(await actif() === 's-home', 'Ferme enregistrée → accueil');
verifier((await page.textContent('#home-user-name')) === 'Alice', 'Prénom réel dans l\'en-tête');
verifier((await page.textContent('#home-date-ferme')).includes('Ferme Mbuyi — Kwilu'), 'Ferme réelle dans l\'en-tête');
const ferme = envois.find(e => e.table === 'fermes');
verifier(ferme && ferme.record.position === 'SRID=4326;POINT(18.8167 -5.0412)' && ferme.record.gps_precision_m === 7 && !!ferme.record.gps_capture_le,
  'Ferme envoyée avec position WGS 84, précision et date de capture');
verifier(ferme && ferme.auth === 'Bearer jeton-test', 'Envoi authentifié par le jeton de l\'utilisateur');
const reprise = envois.find(e => e.table === 'ventes' && e.record.produit === 'Manioc');
verifier(reprise && reprise.record.date_vente === '2026-11-12', 'Ancienne vente locale reprise et envoyée (date convertie)');
verifier(envois.findIndex(e => e.table === 'fermes') < envois.findIndex(e => e.table === 'ventes'), 'La ferme est envoyée avant ses saisies');

// 4. Vente complète
await page.evaluate(() => goTo('s-nouvelle-vente'));
verifier(/^\d{4}-\d{2}-\d{2}$/.test(await page.inputValue('#sale-date')), 'Date du jour pré-remplie');
await page.selectOption('#sale-product', 'Maïs');
await page.fill('#sale-qty', '50');
await page.fill('#sale-price', '350');
await page.selectOption('#sale-unit', 'kg');
await page.fill('#sale-buyer', 'Mutombo Trading');
await page.selectOption('#sale-payment', 'Mobile Money');
await page.fill('#sale-notes', 'Payé à la livraison');
verifier((await page.textContent('#sale-total')).includes('17'), 'Total calculé pendant la saisie');
await page.click('text=Enregistrer la vente');
await attendre(700);
const vente = envois.find(e => e.table === 'ventes' && e.record.produit === 'Maïs');
verifier(vente && vente.record.acheteur === 'Mutombo Trading' && vente.record.mode_paiement === 'Mobile Money'
  && vente.record.notes === 'Payé à la livraison' && vente.record.montant_total === undefined,
  'Vente envoyée avec acheteur, paiement et notes (champs auparavant perdus), sans montant calculé côté client');
verifier((await page.textContent('#sale-user-records')).includes('Mutombo Trading'), 'Vente affichée dans Finances');
await page.screenshot({ path: `${OUT}/3-finances.png` });

// 5. Tâche avec priorité du formulaire, puis cochée
await page.evaluate(() => goTo('s-taches'));
await page.click('#s-taches .topbar-action');
verifier(await actif() === 's-taches-new', 'Le bouton + des tâches ouvre le formulaire (il ne faisait rien)');
await page.fill('#task-title', 'Nettoyer le canal de drainage');
await page.selectOption('#task-priority', 'critique');
await page.selectOption('#task-category', 'Culture');
await page.click('text=Créer la tâche');
await attendre(700);
verifier((await page.textContent('#task-user-records')).includes('Critique'), 'Tâche affichée avec sa priorité');
await page.click('#task-user-records .task-row');
await attendre(700);
const coche = envois.filter(e => e.table === 'taches').pop();
verifier(coche && coche.record.terminee === true && !!coche.record.terminee_le && coche.record.priorite === 'critique',
  'Tâche cochée : état terminé envoyé au serveur');
await page.screenshot({ path: `${OUT}/4-taches.png` });

// 6. Hors ligne puis retour du réseau
await contexte.setOffline(true);
await page.evaluate(() => goTo('s-newjournal'));
await page.fill('#journal-title', 'Inspection rizière');
await page.fill('#journal-body', 'Canal partiellement bouché.');
await page.selectOption('#journal-type', 'Observation / Inspection');
await page.click('text=Enregistrer l\'entrée');
await attendre(500);
verifier(await page.evaluate(() => PNDABackend.enAttente()) === 1, 'Hors ligne : saisie gardée en file d\'attente');
verifier(await page.isVisible('#journal-user-records .sync-dot'), 'Hors ligne : saisie marquée « pas encore envoyée »');
await page.screenshot({ path: `${OUT}/5-journal-hors-ligne.png` });
await contexte.setOffline(false);
await attendre(1200);
verifier(await page.evaluate(() => PNDABackend.enAttente()) === 0, 'Retour du réseau : file envoyée automatiquement');
verifier(envois.some(e => e.table === 'journal_entrees' && e.record.type_activite === 'Observation / Inspection'), 'Entrée de journal envoyée avec son type');

// 7. IA via la fonction serveur
await page.evaluate(() => goTo('s-finances'));
await page.click('text=Analyse rentabilité IA');
await attendre(700);
verifier(iaAppels === 1 && (await page.textContent('#ai-output')).includes('semer après la pluie'), 'Conseil IA reçu via ask-ai (aucun appel direct à Anthropic)');
await page.screenshot({ path: `${OUT}/6-ia.png` });
await page.evaluate(() => closeAI());

// 8. Paramètres
await page.evaluate(() => goTo('s-settings'));
verifier((await page.textContent('#account-email')) === 'alice@exemple.cd', 'Paramètres : compte connecté affiché');
verifier((await page.textContent('#sync-status-badge')) === 'OK', 'Paramètres : synchronisation OK');
verifier(!(await page.content()).includes('api-key-input'), 'Paramètres : plus de champ « Clé API »');
await page.screenshot({ path: `${OUT}/7-parametres.png` });

// 9. Déconnexion → écran de connexion
await page.click('text=Se déconnecter');
await attendre(500);
verifier(await actif() === 's-auth', 'Déconnexion → écran de connexion');

// sw.js est enregistré par app.js mais n'existe pas encore (problème connu, antérieur au backend).
const erreursJS = erreursConsole.filter(e => !e.includes('fetching the script') && !e.includes('Failed to load resource'));
verifier(erreursJS.length === 0, `Aucune erreur JavaScript${erreursJS.length ? ' (' + erreursJS.join(' | ') + ')' : ''}`);

await navigateur.close();
serveur.kill();
console.log(resultats.join('\n'));
const echecs = resultats.filter(r => r.startsWith('ÉCHEC')).length;
console.log(`\n${resultats.length - echecs}/${resultats.length} vérifications réussies`);
process.exit(echecs ? 1 : 0);
