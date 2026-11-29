/* ============================================
   PNDA-Cultura — Logique principale (M3)
   Version complète avec icônes Material
   ============================================ */

'use strict';

/* ──────────────────────────────────────────
   0. UTILITAIRES — Icônes Material & helpers
────────────────────────────────────────── */

/**
 * Génère le HTML d'une icône Material Symbol.
 * @param {string} name       - Nom de l'icône (ex: 'home', 'eco', 'smart_toy')
 * @param {Object} [opts]     - Options
 * @param {boolean} [opts.filled=false] - Icône remplie (FILL 1)
 * @param {string}  [opts.size='']      - Taille inline (ex: '24px')
 * @param {string}  [opts.className=''] - Classes CSS additionnelles
 * @param {string}  [opts.color='']     - Couleur inline
 * @returns {string} HTML de l'icône
 */
function icon(name, opts = {}) {
  const { filled = false, size = '', className = '', color = '' } = opts;
  const styles = [];
  if (size)  styles.push(`font-size:${size}`);
  if (color) styles.push(`color:${color}`);
  const styleAttr = styles.length ? ` style="${styles.join(';')}"` : '';
  const classes = ['material-symbols-rounded', filled ? 'filled' : '', className]
    .filter(Boolean).join(' ');
  return `<span class="${classes}"${styleAttr}>${name}</span>`;
}

/**
 * Formate un nombre en FC avec séparateurs français.
 * @param {number} value
 * @returns {string} ex: "142 300 FC"
 */
function formatFC(value) {
  return Math.round(value).toLocaleString('fr-FR') + ' FC';
}

/**
 * Formate un nombre avec séparateurs français.
 * @param {number} value
 * @returns {string} ex: "142 300"
 */
function formatNumber(value) {
  return Math.round(value).toLocaleString('fr-FR');
}

/**
 * Récupère la date du jour formatée en français.
 * @returns {string} ex: "mardi 5 mai 2026"
 */
function todayFR() {
  return new Date().toLocaleDateString('fr-FR', {
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric'
  });
}

/**
 * Échappe le HTML pour éviter les injections.
 * @param {string} str
 * @returns {string}
 */
function escapeHTML(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}


/* ──────────────────────────────────────────
   1. NAVIGATION
────────────────────────────────────────── */

/**
 * Affiche un écran par son ID, masque les autres.
 * @param {string} id - ID de l'élément .screen cible
 */
function goTo(id) {
  document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
  const el = document.getElementById(id);
  if (el) {
    el.classList.add('active');
    el.scrollTop = 0;
    window.scrollTo(0, 0);
    // Reset scroll interne si présent
    const scrollArea = el.querySelector('.scroll-area');
    if (scrollArea) scrollArea.scrollTop = 0;
  }
  if (window.PNDABackend && PNDABackend.ferme()) {
    if (id === 's-meteo' && !meteoCourante) chargerMeteo();
    if (id === 's-marche') chargerMarche();
  }
}

/**
 * Active un onglet et affiche son contenu.
 * @param {HTMLElement} btn - Le bouton onglet cliqué
 * @param {string} tabId    - ID du panneau à afficher
 */
function switchTab(btn, tabId) {
  const screen = btn.closest('.screen');
  if (!screen) return;
  screen.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
  btn.classList.add('active');
  screen.querySelectorAll('[data-tab]').forEach(t => {
    t.style.display = t.dataset.tab === tabId ? '' : 'none';
  });
}


/* ──────────────────────────────────────────
   2. TÂCHES — Cocher / décocher
────────────────────────────────────────── */

/**
 * Bascule l'état d'une tâche (cochée / non cochée).
 * @param {HTMLElement} row - La ligne .task-row
 */
function toggleTask(row) {
  const box  = row.querySelector('.task-check');
  const text = row.querySelector('.task-text');
  if (!box || !text) return;
  const done = box.classList.toggle('done');
  box.innerHTML = done ? icon('check', { size: '16px' }) : '';
  text.classList.toggle('done', done);

  // Tâche réelle (enregistrée) : on garde son état et on le synchronise.
  const tacheId = row.dataset.tacheId;
  if (tacheId && window.PNDABackend) {
    try {
      PNDABackend.modifier('taches', tacheId, {
        terminee: done,
        terminee_le: done ? new Date().toISOString() : null
      });
      PNDABackend.synchroniser();
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  // Feedback haptique léger si supporté
  if (navigator.vibrate) navigator.vibrate(10);
}


/* ──────────────────────────────────────────
   3. FORMULAIRE VENTE — Calcul automatique
────────────────────────────────────────── */

function initSaleForm() {
  const qty   = document.getElementById('sale-qty');
  const price = document.getElementById('sale-price');
  const total = document.getElementById('sale-total');
  if (!qty || !price || !total) return;

  function update() {
    const q = parseFloat(qty.value)   || 0;
    const p = parseFloat(price.value) || 0;
    total.textContent = (q && p) ? formatFC(q * p) : '—';
  }
  qty.addEventListener('input', update);
  price.addEventListener('input', update);
}


/* ──────────────────────────────────────────
   4. CALCULATEUR DE CRÉDIT
────────────────────────────────────────── */

function calcLoan() {
  const M   = parseFloat(document.getElementById('loan-amount')?.value)   || 0;
  const r   = parseFloat(document.getElementById('loan-rate')?.value)     || 0;
  const n   = parseInt  (document.getElementById('loan-months')?.value)   || 0;
  const rev = parseFloat(document.getElementById('loan-income')?.value)   || 0;

  const elMens  = document.getElementById('loan-monthly');
  const elTotal = document.getElementById('loan-total');
  const elInt   = document.getElementById('loan-interest');
  const elRatio = document.getElementById('loan-ratio');

  if (!M || !r || !n) {
    [elMens, elTotal, elInt, elRatio].forEach(el => { if (el) el.textContent = '—'; });
    return;
  }

  const rm    = r / 100 / 12;
  const mens  = rm
    ? M * rm * Math.pow(1 + rm, n) / (Math.pow(1 + rm, n) - 1)
    : M / n;
  const total = mens * n;
  const inter = total - M;
  const ratio = rev > 0 ? (mens / rev * 100) : 0;

  const fmt = v => formatNumber(v) + ' FC';
  if (elMens)  elMens.textContent  = fmt(mens);
  if (elTotal) elTotal.textContent = fmt(total);
  if (elInt)   elInt.textContent   = fmt(inter);
  if (elRatio) {
    elRatio.textContent = ratio.toFixed(1) + '%';
    elRatio.style.color = ratio > 33 ? 'var(--error)' : 'var(--primary-dark)';
  }
}


/* ──────────────────────────────────────────
   5. INTÉGRATION API CLAUDE (IA)
────────────────────────────────────────── */

/**
 * Ouvre le panneau IA et envoie un prompt à Claude,
 * via la fonction serveur « ask-ai » (la clé API n'est jamais dans le navigateur).
 * @param {string} prompt - La question à poser
 */
async function askAI(prompt) {
  const panel  = document.getElementById('ai-panel');
  const output = document.getElementById('ai-output');

  if (!panel || !output) {
    // Fallback : ouvre Claude.ai dans un nouvel onglet avec le prompt
    window.open(`https://claude.ai/new?q=${encodeURIComponent(prompt)}`, '_blank');
    return;
  }

  panel.style.display = 'flex';
  output.innerHTML = `
    <div class="ai-loading">
      <span>Analyse IA en cours…</span>
    </div>`;
  output.scrollTop = 0;

  // Contexte de la ferme transmis à l'IA (nom et province), si connu.
  const f = window.PNDABackend ? PNDABackend.ferme() : null;
  const contexte = f ? [f.nom, f.territoire, f.province, 'RDC'].filter(Boolean).join(', ') : null;

  try {
    if (!window.PNDABackend || !PNDABackend.session()) {
      output.innerHTML = `
        <div class="ai-msg">
          <p><strong>Connexion requise</strong></p>
          <p style="margin-top:8px;font-size:12.5px;color:var(--on-surface-var)">
            Les conseils IA sont réservés aux utilisateurs connectés.
          </p>
          <button class="form-btn" style="margin-top:16px" onclick="closeAI();goTo('s-auth')">
            ${icon('login', { size: '20px' })}
            Se connecter
          </button>
        </div>`;
      return;
    }

    // La clé Anthropic reste sur le serveur (fonction Supabase « ask-ai »).
    const text = await PNDABackend.demanderIA(prompt, { module: moduleIA(), contexte });
    output.innerHTML = `<div class="ai-msg">${formatAIResponse(text || 'Aucune réponse reçue.')}</div>`;
    output.scrollTop = 0;

  } catch (err) {
    console.error('AI Error:', err);
    let titre = "Impossible de joindre l'IA";
    let detail = 'Vérifiez votre connexion internet puis réessayez.';
    if (err && err.status === 429) {
      titre = 'Patientez quelques secondes';
      detail = 'Une seule question est possible toutes les 10 secondes.';
    } else if (err && err.status === 401) {
      titre = 'Session expirée';
      detail = 'Reconnectez-vous pour utiliser les conseils IA.';
    } else if (err && err.status >= 500) {
      detail = 'Le service IA est momentanément indisponible. Réessayez plus tard.';
    }
    output.innerHTML = `
      <div class="ai-msg ai-error">
        <p><strong>${escapeHTML(titre)}</strong></p>
        <p style="font-size:12px;color:var(--on-surface-var);margin-top:6px">${escapeHTML(detail)}</p>
      </div>`;
  }
}

/**
 * Module d'où part la question (écran actif), pour la traçabilité côté serveur.
 * @returns {string|null} ex: "parcelles"
 */
function moduleIA() {
  const ecran = document.querySelector('.screen.active');
  if (!ecran || !ecran.id) return null;
  const nom = ecran.id.replace(/^s-/, '').toLowerCase().replace(/[^a-z0-9_-]/g, '');
  return nom.slice(0, 40) || null;
}

/**
 * Formate la réponse IA : sauts de ligne → paragraphes, **gras**, listes.
 * @param {string} text - Texte brut renvoyé par l'API
 * @returns {string} HTML formaté
 */
function formatAIResponse(text) {
  // Échapper le HTML basique pour éviter les injections
  let safe = escapeHTML(text);

  // Gras **texte**
  safe = safe.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');

  // Listes à puces simples
  safe = safe.replace(/^[\-\*]\s+(.+)$/gm, '• $1');

  // Titres ## Titre
  safe = safe.replace(
    /^#{1,3}\s+(.+)$/gm,
    '<strong style="display:block;margin-top:8px">$1</strong>'
  );

  // Paragraphes
  safe = safe
    .replace(/\n\n+/g, '</p><p>')
    .replace(/\n/g, '<br>')
    .replace(/^/, '<p>')
    .replace(/$/, '</p>');

  return safe;
}

/**
 * Ferme le panneau IA.
 */
function closeAI() {
  const panel = document.getElementById('ai-panel');
  if (panel) panel.style.display = 'none';
}

// Fermer le panneau avec la touche Échap
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') closeAI();
});


/* ──────────────────────────────────────────
   6. COMPTE, CONNEXION ET SYNCHRONISATION
────────────────────────────────────────── */

/** Message sous un formulaire (erreur par défaut, « ok » sinon). */
function setFormMessage(id, texte, ok = false) {
  const el = document.getElementById(id);
  if (!el) return;
  el.textContent = texte || '';
  el.classList.toggle('ok', ok);
}

/** Traduit une erreur du backend en message compréhensible. */
function messageErreur(err) {
  if (!err) return 'Erreur inconnue.';
  if (err.name === 'ErreurReseau') return 'Pas de connexion internet. Réessayez quand le réseau revient.';
  const m = String(err.message || '').toLowerCase();
  if (m.includes('invalid login credentials')) return 'Adresse e-mail ou mot de passe incorrect.';
  if (m.includes('email not confirmed')) return 'Adresse e-mail pas encore confirmée : ouvrez le lien reçu par e-mail.';
  if (m.includes('already registered') || m.includes('already been registered')) return 'Un compte existe déjà avec cette adresse. Connectez-vous.';
  if (m.includes('password') && (m.includes('at least') || m.includes('weak'))) return 'Mot de passe trop faible : 8 caractères minimum.';
  if (err.status === 429) return 'Trop de tentatives. Patientez une minute.';
  return err.message || 'Erreur inconnue.';
}

function setBusy(id, busy) {
  const btn = document.getElementById(id);
  if (btn) btn.disabled = busy;
}

async function submitLogin() {
  const email = document.getElementById('login-email')?.value.trim();
  const mdp = document.getElementById('login-password')?.value || '';
  if (!email || !mdp) return setFormMessage('login-message', 'Indiquez votre e-mail et votre mot de passe.');
  setFormMessage('login-message', '');
  setBusy('login-submit', true);
  try {
    await PNDABackend.connecter(email, mdp);
    document.getElementById('login-password').value = '';
    await demarrerSession();
  } catch (err) {
    setFormMessage('login-message', messageErreur(err));
  } finally {
    setBusy('login-submit', false);
  }
}

async function submitSignup() {
  const nom = document.getElementById('signup-name')?.value.trim();
  const email = document.getElementById('signup-email')?.value.trim();
  const mdp = document.getElementById('signup-password')?.value || '';
  if (!nom || !email) return setFormMessage('signup-message', 'Indiquez votre nom et votre e-mail.');
  if (mdp.length < 8) return setFormMessage('signup-message', 'Mot de passe trop court : 8 caractères minimum.');
  setFormMessage('signup-message', '');
  setBusy('signup-submit', true);
  try {
    const r = await PNDABackend.inscrire(email, mdp, nom);
    document.getElementById('signup-password').value = '';
    if (r.confirmationRequise) {
      setFormMessage('signup-message',
        'Compte créé. Ouvrez le lien de confirmation reçu par e-mail, puis connectez-vous.', true);
      return;
    }
    await demarrerSession();
  } catch (err) {
    setFormMessage('signup-message', messageErreur(err));
  } finally {
    setBusy('signup-submit', false);
  }
}

/* Position GPS capturée pour la ferme (en attente d'enregistrement). */
let fermePosition = null;

function captureFermeGPS() {
  const info = document.getElementById('ferme-gps-info');
  if (!navigator.geolocation) {
    if (info) info.textContent = 'Ce téléphone ne permet pas la géolocalisation. Vous pourrez l\'ajouter plus tard.';
    return;
  }
  if (info) info.textContent = 'Recherche de la position…';
  setBusy('ferme-gps-btn', true);
  navigator.geolocation.getCurrentPosition(
    pos => {
      setBusy('ferme-gps-btn', false);
      const { latitude, longitude, accuracy } = pos.coords;
      fermePosition = {
        latitude, longitude,
        precision: accuracy,
        capture: new Date(pos.timestamp || Date.now()).toISOString()
      };
      // Repère grossier (rectangle approximatif de la RDC) : on prévient, on ne bloque pas.
      const horsRDC = longitude < 12 || longitude > 31.5 || latitude < -13.6 || latitude > 5.5;
      if (info) {
        info.textContent = `Position : ${latitude.toFixed(5)}, ${longitude.toFixed(5)} · précision ± ${Math.round(accuracy)} m`
          + (horsRDC ? ' · ⚠ position hors de la RDC, vérifiez' : '');
      }
    },
    err => {
      setBusy('ferme-gps-btn', false);
      fermePosition = null;
      const raisons = {
        1: 'Autorisation refusée. Autorisez la localisation pour ce site, ou continuez sans GPS.',
        2: 'Position indisponible (pas de signal). Réessayez en plein air, ou continuez sans GPS.',
        3: 'Délai dépassé. Réessayez en plein air, ou continuez sans GPS.'
      };
      if (info) info.textContent = raisons[err.code] || 'Position impossible à obtenir.';
    },
    { enableHighAccuracy: true, timeout: 30000, maximumAge: 0 }
  );
}

async function submitFerme() {
  const valeur = id => document.getElementById(id)?.value.trim() || null;
  try {
    PNDABackend.creerFerme({
      nom: valeur('ferme-nom'),
      province: valeur('ferme-province'),
      territoire: valeur('ferme-territoire'),
      localite: valeur('ferme-localite'),
      position: fermePosition
    });
  } catch (err) {
    return setFormMessage('ferme-message', messageErreur(err));
  }
  fermePosition = null;
  setFormMessage('ferme-message', '');
  importerAnciennesSaisies();
  rafraichirTout();
  goTo('s-home');
  showToast('Ferme enregistrée ✓');
  PNDABackend.synchroniser();
  chargerDonneesExternes();
}

/** Après connexion : profil, ferme, reprise des anciennes saisies, synchro. */
async function demarrerSession() {
  try {
    const { ferme } = await PNDABackend.chargerContexte();
    if (!ferme) {
      rafraichirTout();
      goTo('s-ferme-new');
      return;
    }
  } catch (err) {
    // Hors ligne : on continue avec le contexte déjà sur le téléphone.
    if (!PNDABackend.ferme()) {
      rafraichirTout();
      goTo(PNDABackend.session() ? 's-ferme-new' : 's-auth');
      return;
    }
  }
  importerAnciennesSaisies();
  rafraichirTout();
  goTo('s-home');
  PNDABackend.synchroniser();
  chargerDonneesExternes();
}

function importerAnciennesSaisies() {
  const bilan = PNDABackend.importerAnciennesDonnees();
  if (bilan && bilan.importees) {
    showToast(`${bilan.importees} ancienne(s) saisie(s) reprise(s) ✓`);
  }
}

async function logout() {
  try {
    await PNDABackend.deconnecter();
  } catch (err) {
    if (err.code !== 'SAISIES_EN_ATTENTE') return showToast(messageErreur(err), 'error');
    const n = PNDABackend.enAttente();
    const ok = confirm(`${n} saisie(s) ne sont pas encore envoyées au serveur. `
      + 'Elles resteront sur ce téléphone et partiront à la prochaine connexion. Se déconnecter quand même ?');
    if (!ok) return;
    await PNDABackend.deconnecter({ forcer: true });
  }
  rafraichirTout();
  goTo('s-auth');
}

async function syncNow() {
  const etat = await PNDABackend.synchroniser();
  const messages = {
    ok: 'Synchronisation terminée ✓',
    hors_ligne: 'Pas de réseau : vos saisies sont gardées sur le téléphone',
    erreur_serveur: 'Serveur indisponible : nouvel essai automatique plus tard',
    session_expiree: 'Session expirée : reconnectez-vous',
    non_connecte: 'Connectez-vous pour synchroniser'
  };
  showToast(messages[etat.statut] || 'Synchronisation', etat.statut === 'ok' ? 'success' : 'error');
}

/** Paramètres : compte et état de la synchronisation. */
function loadSettings() {
  if (!window.PNDABackend) return;
  const s = PNDABackend.session();
  const p = PNDABackend.profil();
  const f = PNDABackend.ferme();
  const texte = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };

  texte('account-email', s ? s.user.email : 'Non connecté');
  texte('account-ferme', f ? [f.nom, f.province].filter(Boolean).join(' — ') : 'Aucune ferme');
  if (p || f) texte('settings-profile-sub', [p && p.nom_complet, f && f.nom].filter(Boolean).join(' · '));

  const attente = PNDABackend.enAttente();
  const derniere = PNDABackend.derniereSync();
  const badge = document.getElementById('sync-status-badge');
  let sous = derniere
    ? `Dernière synchro : ${new Date(derniere).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })}`
    : 'Jamais synchronisé';
  if (attente) sous += ` · ${attente} saisie(s) en attente`;
  texte('sync-status-sub', sous);
  if (badge) {
    badge.textContent = attente ? 'En attente' : (derniere ? 'OK' : '—');
    badge.className = `badge ${attente ? 'badge-orange' : (derniere ? 'badge-green' : 'badge-blue')}`;
  }

  const erreurs = PNDABackend.erreursSaisies();
  const bloc = document.getElementById('sync-errors-item');
  if (bloc) bloc.style.display = erreurs.length ? '' : 'none';
  texte('sync-errors-sub', erreurs.length
    ? `${erreurs.length} saisie(s) conservée(s) sur le téléphone. Dernier motif : ${erreurs[erreurs.length - 1].erreur}`
    : '');
}

/** En-tête de l'accueil : prénom, date du jour, ferme. */
function renderHeader() {
  if (!window.PNDABackend) return;
  const p = PNDABackend.profil();
  const f = PNDABackend.ferme();
  const avatar = document.getElementById('home-avatar');
  if (avatar) {
    const base = (p && p.nom_complet) || (PNDABackend.session()?.user.email) || '';
    avatar.textContent = base.split(/[\s@.]+/).filter(Boolean).slice(0, 2).map(m => m[0].toUpperCase()).join('') || '—';
  }
  const nom = document.getElementById('home-user-name');
  if (nom) nom.textContent = p && p.nom_complet ? `, ${p.nom_complet.split(/\s+/)[0]}` : '';
  const ligne = document.getElementById('home-date-ferme');
  if (ligne && f) {
    const date = todayFR();
    ligne.textContent = `${date.charAt(0).toUpperCase()}${date.slice(1)} · ${f.nom}${f.province ? ' — ' + f.province : ''}`;
  }
}

/** Champs date marqués data-aujourdhui : date du jour s'ils sont vides. */
function prefillDates() {
  const iso = window.PNDABackend ? PNDABackend.aujourdhuiISO() : new Date().toISOString().slice(0, 10);
  document.querySelectorAll('input[type="date"][data-aujourdhui]').forEach(el => {
    if (!el.value) el.value = iso;
  });
}

/** Réaffiche tout ce qui dépend des données. */
function rafraichirTout() {
  renderHeader();
  loadSettings();
  remplirListesLieux();
  renderParcelles();
  renderHarvests();
  renderCalendarEvents();
  renderJournal();
  renderSales();
  renderTasks();
  renderTraitements();
  renderEtatsVides();
  renderFinances();
  renderHome();
  renderProfil();
  renderAlertes();
  renderMeteo();
  renderMarche();
  prefillDates();
}


/* ──────────────────────────────────────────
   7. TOAST — Notification légère
────────────────────────────────────────── */

let toastTimer = null;

/**
 * Affiche un toast en bas de l'écran.
 * @param {string} msg  - Message à afficher
 * @param {'success'|'error'} [type='success']
 */
function showToast(msg, type = 'success') {
  const existing = document.getElementById('toast');
  if (existing) existing.remove();
  clearTimeout(toastTimer);

  const toast = document.createElement('div');
  toast.id = 'toast';
  toast.className = `toast toast-${type}`;
  toast.textContent = msg;
  document.body.appendChild(toast);

  requestAnimationFrame(() => toast.classList.add('toast-show'));

  toastTimer = setTimeout(() => {
    toast.classList.remove('toast-show');
    setTimeout(() => toast.remove(), 300);
  }, 2800);
}


/* ──────────────────────────────────────────
   8. SAISIES — Enregistrement (hors ligne d'abord) et affichage
   Chaque saisie est gardée sur le téléphone puis envoyée au serveur
   dès que le réseau le permet (voir assets/js/backend.js).
────────────────────────────────────────── */

const val = id => document.getElementById(id)?.value?.trim() || '';
const nombre = id => parseFloat(document.getElementById(id)?.value);

/** Enregistre via le backend ; renvoie false (avec message) si impossible. */
function enregistrerSaisie(table, champs) {
  if (!window.PNDABackend || !PNDABackend.session()) {
    showToast('Connectez-vous pour enregistrer', 'error');
    goTo('s-auth');
    return false;
  }
  if (!PNDABackend.ferme()) {
    showToast('Créez d\'abord votre ferme', 'error');
    goTo('s-ferme-new');
    return false;
  }
  try {
    PNDABackend.enregistrer(table, champs);
  } catch (err) {
    showToast(err.message, 'error');
    return false;
  }
  PNDABackend.synchroniser();
  return true;
}

/** Vide les champs d'un formulaire après enregistrement. */
function viderChamps(ids) {
  ids.forEach(id => {
    const el = document.getElementById(id);
    if (el && el.tagName !== 'SELECT') el.value = '';
  });
  prefillDates();
}

/** Date ISO « 2026-05-05 » → « 5 mai 2026 ». */
function dateCourte(iso, avecAnnee = true) {
  if (!iso) return '';
  const d = new Date(`${iso}T00:00:00`);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('fr-FR', avecAnnee
    ? { day: 'numeric', month: 'short', year: 'numeric' }
    : { day: 'numeric', month: 'short' });
}

/** Indicateur « pas encore envoyé » ou motif de refus. */
function etatSaisie(ligne) {
  if (ligne._erreur) return `<div class="saisie-erreur">Refusé par le serveur : ${escapeHTML(ligne._erreur)}</div>`;
  if (ligne._enAttente) return '<span class="sync-dot" title="Pas encore envoyé au serveur" aria-label="Pas encore envoyé"></span>';
  return '';
}

function listerSaisies(table) {
  return window.PNDABackend ? PNDABackend.lister(table) : [];
}


/* ── Journal de terrain ───────────────────────────────────────────── */

function saveJournalEntry() {
  const titre = val('journal-title');
  const description = val('journal-body');
  if (!titre || !description) {
    showToast('Remplissez le titre et la description', 'error');
    return;
  }
  const ok = enregistrerSaisie('journal_entrees', {
    titre,
    description,
    date_activite: val('journal-date') || PNDABackend.aujourdhuiISO(),
    heure: val('journal-time') || null,
    ...valeurLieu('journal-location'),
    type_activite: val('journal-type') || null
  });
  if (!ok) return;
  viderChamps(['journal-title', 'journal-body', 'journal-date']);
  renderJournal();
  showToast('Entrée enregistrée ✓');
  goTo('s-journal');
}

function renderJournal() {
  const container = document.getElementById('journal-user-records');
  if (!container) return;
  container.innerHTML = listerSaisies('journal_entrees').map(e => {
    const date = [dateCourte(e.date_activite), e.heure ? e.heure.slice(0, 5) : ''].filter(Boolean).join(' · ');
    const tags = [e.type_activite, e.lieu].filter(Boolean)
      .map(t => `<span class="badge badge-green">${escapeHTML(t)}</span>`).join('');
    return `<div class="journal-entry"><div class="journal-date">${escapeHTML(date)}${etatSaisie(e)}</div>`
      + `<div class="journal-title">${escapeHTML(e.titre)}</div>`
      + `<div class="journal-body">${escapeHTML(e.description)}</div>`
      + (tags ? `<div class="journal-tags">${tags}</div>` : '') + '</div>';
  }).join('');
}


/* ── Ventes ───────────────────────────────────────────────────────── */

function saveSale() {
  const produit = val('sale-product');
  const quantite = nombre('sale-qty');
  const prix = nombre('sale-price');
  if (!produit || !(quantite > 0) || !(prix >= 0) || Number.isNaN(prix)) {
    showToast('Indiquez le produit, une quantité et un prix', 'error');
    return;
  }
  const ok = enregistrerSaisie('ventes', {
    produit,
    quantite,
    unite: val('sale-unit') || 'kg',
    prix_unitaire: prix,
    devise: 'CDF',
    acheteur: val('sale-buyer') || null,
    date_vente: val('sale-date') || PNDABackend.aujourdhuiISO(),
    mode_paiement: val('sale-payment') || null,
    notes: val('sale-notes') || null
  });
  if (!ok) return;
  showToast(`Vente enregistrée : ${formatFC(quantite * prix)} ✓`);
  viderChamps(['sale-qty', 'sale-price', 'sale-buyer', 'sale-notes', 'sale-date']);
  const total = document.getElementById('sale-total');
  if (total) total.textContent = '—';
  renderSales();
  goTo('s-finances');
}

function renderSales() {
  const container = document.getElementById('sale-user-records');
  if (!container) return;
  const ventes = listerSaisies('ventes');
  if (!ventes.length) { container.innerHTML = ''; return; }
  container.innerHTML = '<div class="card"><div class="card-head">Ventes enregistrées</div>'
    + ventes.map(v => {
      // Montant calculé par la base une fois synchronisé ; estimation locale avant.
      const montant = v.montant_total != null ? Number(v.montant_total) : Number(v.quantite) * Number(v.prix_unitaire);
      const qte = Number(v.quantite).toLocaleString('fr-FR');
      const unite = v.unite === 'non précisée' ? 'unité non précisée' : v.unite;
      const details = [dateCourte(v.date_vente), v.acheteur, v.mode_paiement].filter(Boolean).join(' · ');
      return `<div class="pl-row"><div class="pl-label">${escapeHTML(v.produit)} (${escapeHTML(qte)} ${escapeHTML(unite)})`
        + `<div class="row-sub">${escapeHTML(details)}</div>${etatSaisie(v)}</div>`
        + `<div class="pl-amount pl-pos">+${escapeHTML(formatFC(montant))}</div></div>`;
    }).join('') + '</div>';
}


/* ── Récoltes ─────────────────────────────────────────────────────── */

function saveHarvest() {
  const produit = val('harvest-product');
  const quantite = nombre('harvest-quantity');
  const date = val('harvest-date');
  if (!produit || !(quantite > 0) || !date) {
    showToast('Indiquez le produit, la quantité et la date', 'error');
    return;
  }
  const ok = enregistrerSaisie('recoltes', {
    produit,
    quantite,
    unite: val('harvest-unit') || 'kg',
    date_recolte: date,
    etat: val('harvest-quality') || null,
    parcelle_id: valeurLieu('harvest-location').parcelle_id,
    lieu_stockage: valeurLieu('harvest-location').lieu,
    notes: val('harvest-notes') || null
  });
  if (!ok) return;
  viderChamps(['harvest-quantity', 'harvest-notes', 'harvest-date']);
  renderHarvests();
  showToast('Récolte enregistrée ✓');
  goTo('s-recoltes');
}

function renderHarvests() {
  const container = document.getElementById('harvest-user-records');
  if (!container) return;
  container.innerHTML = listerSaisies('recoltes').map(r => {
    const details = [dateCourte(r.date_recolte), r.lieu_stockage, r.notes].filter(Boolean).join(' · ');
    const badgeClass = r.etat === 'À vendre rapidement' ? 'badge-orange' : r.etat === 'À sécher' ? 'badge-blue' : 'badge-green';
    const qte = Number(r.quantite).toLocaleString('fr-FR');
    return `<div class="card harvest-user-record"><div class="row"><span class="material-symbols-rounded row-icon">agriculture</span>`
      + `<div class="row-body"><div class="row-title">${escapeHTML(r.produit)} — ${escapeHTML(qte)} ${escapeHTML(r.unite)}${etatSaisie(r)}</div>`
      + `<div class="row-sub">${escapeHTML(details)}</div></div>`
      + (r.etat ? `<span class="badge ${badgeClass}">${escapeHTML(r.etat)}</span>` : '') + '</div></div>';
  }).join('');
}


/* ── Calendrier ───────────────────────────────────────────────────── */

function saveCalendarEvent() {
  const titre = val('calendar-event-title');
  const date = val('calendar-event-date');
  if (!titre || !date) {
    showToast('Indiquez un intitulé et une date', 'error');
    return;
  }
  const ok = enregistrerSaisie('evenements_calendrier', {
    titre,
    date_evenement: date,
    heure: val('calendar-event-time') || null,
    type_evenement: val('calendar-event-type') || null,
    ...valeurLieu('calendar-event-location'),
    notes: val('calendar-event-notes') || null
  });
  if (!ok) return;
  viderChamps(['calendar-event-title', 'calendar-event-notes', 'calendar-event-date']);
  renderCalendarEvents();
  showToast('Événement planifié ✓');
  goTo('s-calendrier');
}

function renderCalendarEvents() {
  const container = document.getElementById('calendar-user-events');
  if (!container) return;
  // Calendrier : ordre chronologique (le plus proche d'abord).
  const evenements = [...listerSaisies('evenements_calendrier')]
    .sort((a, b) => `${a.date_evenement}${a.heure || ''}`.localeCompare(`${b.date_evenement}${b.heure || ''}`));
  container.innerHTML = evenements.map(ev => {
    const details = [dateCourte(ev.date_evenement, false), ev.heure ? ev.heure.slice(0, 5) : '', ev.lieu].filter(Boolean).join(' · ');
    const badgeClass = ev.type_evenement === 'Semis' ? 'badge-green' : ev.type_evenement === 'Récolte' ? 'badge-orange'
      : ev.type_evenement === 'Préparation' ? 'badge-teal' : 'badge-blue';
    return `<div class="card calendar-user-event"><div class="row"><span class="material-symbols-rounded row-icon">event</span>`
      + `<div class="row-body"><div class="row-title">${escapeHTML(ev.titre)}${etatSaisie(ev)}</div>`
      + `<div class="row-sub">${escapeHTML(details)}${ev.notes ? ` · ${escapeHTML(ev.notes)}` : ''}</div></div>`
      + (ev.type_evenement ? `<span class="badge ${badgeClass}">${escapeHTML(ev.type_evenement)}</span>` : '') + '</div></div>';
  }).join('');
}


/* ── Tâches ───────────────────────────────────────────────────────── */

const PRIORITES = {
  critique: { label: 'Critique', classe: 'badge-red' },
  urgent: { label: 'Urgent', classe: 'badge-red' },
  important: { label: 'Important', classe: 'badge-orange' },
  normale: { label: 'Normale', classe: 'badge-blue' }
};

function saveTask() {
  const titre = val('task-title');
  if (!titre) {
    showToast('Entrez un intitulé de tâche', 'error');
    return;
  }
  const ok = enregistrerSaisie('taches', {
    titre,
    echeance: val('task-date') || null,
    heure: val('task-time') || null,
    priorite: val('task-priority') || 'normale',
    categorie: val('task-category') || null,
    notes: val('task-notes') || null,
    terminee: false
  });
  if (!ok) return;
  viderChamps(['task-title', 'task-notes', 'task-date']);
  renderTasks();
  showToast('Tâche créée ✓');
  goTo('s-taches');
}

function renderTasks() {
  const container = document.getElementById('task-user-records');
  if (!container) return;
  const taches = [...listerSaisies('taches')]
    .sort((a, b) => (a.terminee - b.terminee) || `${a.echeance || '9'}${a.heure || ''}`.localeCompare(`${b.echeance || '9'}${b.heure || ''}`));
  if (!taches.length) { container.innerHTML = ''; return; }
  container.innerHTML = '<div class="section-label">Mes tâches</div><div class="card">'
    + taches.map(t => {
      const p = PRIORITES[t.priorite];
      const details = [t.echeance ? dateCourte(t.echeance, false) : '', t.heure ? t.heure.slice(0, 5) : '', t.categorie, t.notes]
        .filter(Boolean).join(' · ');
      return `<div class="task-row" data-tache-id="${escapeHTML(t.id)}" role="checkbox" aria-checked="${t.terminee}" tabindex="0">`
        + `<div class="task-check${t.terminee ? ' done' : ''}">${t.terminee ? icon('check', { size: '16px' }) : ''}</div>`
        + `<div class="row-body"><div class="task-text${t.terminee ? ' done' : ''}">${escapeHTML(t.titre)}${etatSaisie(t)}</div>`
        + (details ? `<div class="row-sub">${escapeHTML(details)}</div>` : '') + '</div>'
        + (p ? `<span class="badge ${p.classe}">${p.label}</span>` : '') + '</div>';
    }).join('') + '</div>';
}


/* ──────────────────────────────────────────
   9. DONNÉES RÉELLES — accueil, alertes, finances, météo, marché, profil
   Aucune valeur n'est inventée : sans donnée, l'écran l'indique.
────────────────────────────────────────── */

const MOIS_COURTS = ['Jan', 'Fév', 'Mar', 'Avr', 'Mai', 'Juin', 'Juil', 'Août', 'Sep', 'Oct', 'Nov', 'Déc'];
const ROLES = { producteur: 'Producteur', agent: 'Agent de terrain', superviseur: 'Superviseur', admin: 'Administrateur' };

/* Dernières données externes chargées (météo, taux de change). */
let meteoCourante;            // undefined = pas encore chargée ; null = ferme sans position
let changeCourant = null;

/** Montant d'une vente : celui calculé par la base, sinon quantité × prix. */
function montantVente(v) {
  return v.montant_total != null ? Number(v.montant_total) : Number(v.quantite) * Number(v.prix_unitaire);
}

/** Format court : 142 300 → « 142k FC ». */
function formatFCCourt(v) {
  if (Math.abs(v) >= 1e6) return `${(v / 1e6).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} M FC`;
  if (Math.abs(v) >= 1e4) return `${(v / 1e3).toLocaleString('fr-FR', { maximumFractionDigits: 1 })}k FC`;
  return formatFC(v);
}

function moisCle(iso) { return (iso || '').slice(0, 7); }
function moisCourant() { return PNDABackend.aujourdhuiISO().slice(0, 7); }

function basculerVide(idVide, n) {
  const el = document.getElementById(idVide);
  if (el) el.hidden = n > 0;
}
function afficher(id, visible) {
  const el = document.getElementById(id);
  if (el) el.hidden = !visible;
}
function texte(id, valeur) {
  const el = document.getElementById(id);
  if (el) el.textContent = valeur;
}

/** Ventes en FC (les ventes en $ sont exclues des totaux en FC). */
function ventesCDF() {
  return listerSaisies('ventes').filter(v => (v.devise || 'CDF') === 'CDF');
}

function tachesAFaire() {
  return listerSaisies('taches').filter(t => !t.terminee);
}


/* ── Alertes (météo, tâches, saisies refusées) ────────────────────── */

function collecterAlertes() {
  const alertes = [];
  const aujourdhui = PNDABackend.aujourdhuiISO();

  if (meteoCourante && meteoCourante.analyse) {
    for (const a of meteoCourante.analyse.alertes) {
      alertes.push({
        niveau: a.niveau, icone: { pluie: 'rainy', chaleur: 'thermostat', vent: 'air', deficit: 'water_drop' }[a.type] || 'warning',
        titre: a.texte, sous: a.date ? dateCourte(a.date) : '', cible: 's-meteo', badge: 'Météo'
      });
    }
  }
  for (const t of tachesAFaire()) {
    const enRetard = t.echeance && t.echeance < aujourdhui;
    const prioritaire = ['urgent', 'critique'].includes(t.priorite);
    if (enRetard || (prioritaire && (!t.echeance || t.echeance <= aujourdhui))) {
      alertes.push({
        niveau: 'danger', icone: 'task_alt', titre: t.titre,
        sous: enRetard ? `En retard (échéance ${dateCourte(t.echeance)})` : 'Tâche prioritaire',
        cible: 's-taches', badge: 'Tâche'
      });
    }
  }
  const refusees = PNDABackend.erreursSaisies().length;
  if (refusees) {
    alertes.push({ niveau: 'danger', icone: 'error', titre: `${refusees} saisie(s) refusée(s) par le serveur`,
      sous: 'Voir le détail dans Paramètres', cible: 's-settings', badge: 'Données' });
  }
  return alertes;
}

function htmlLigneAlerte(a, fermerPopover) {
  const classe = a.niveau === 'danger' ? 'danger' : 'warn';
  const badge = a.niveau === 'danger' ? 'badge-red' : a.niveau === 'info' ? 'badge-blue' : 'badge-orange';
  return `<div class="alert-row" role="button" tabindex="0" onclick="goTo('${a.cible}')${fermerPopover ? ';toggleAlerts()' : ''}">`
    + `<div class="alert-row-icon ${classe}"><span class="material-symbols-rounded filled">${a.icone}</span></div>`
    + `<div class="alert-row-body"><div class="alert-row-title">${escapeHTML(a.titre)}</div>`
    + `<div class="alert-row-sub">${escapeHTML(a.sous)}</div></div>`
    + `<span class="badge ${badge}">${escapeHTML(a.badge)}</span></div>`;
}

function renderAlertes() {
  const alertes = collecterAlertes();
  const n = alertes.length;
  const badge = document.getElementById('home-alert-count');
  if (badge) { badge.textContent = n; badge.hidden = n === 0; }
  texte('home-stat-alertes', String(n));

  const vide = '<div class="alert-row"><div class="alert-row-body"><div class="alert-row-sub">Aucune alerte pour le moment.</div></div></div>';
  const pop = document.getElementById('alerts-popover-list');
  if (pop) pop.innerHTML = n ? alertes.map(a => htmlLigneAlerte(a, true)).join('') : vide;
  const notif = document.getElementById('notif-liste');
  if (notif) {
    notif.innerHTML = n
      ? `<div class="card">${alertes.map(a => htmlLigneAlerte(a, false)).join('')}</div>`
      : '<div class="empty-state"><span class="material-symbols-rounded empty-state-icon">notifications_off</span>'
        + '<div class="empty-state-title">Aucune alerte</div><p class="empty-state-text">Les alertes météo, les tâches en retard et les saisies refusées apparaîtront ici.</p></div>';
  }
  // Bandeaux de l'accueil : deux alertes les plus importantes.
  const home = document.getElementById('home-alerts');
  if (home) {
    home.innerHTML = alertes.slice(0, 2).map(a =>
      `<div class="alert-banner ${a.niveau === 'danger' ? 'danger' : a.niveau === 'info' ? 'info' : 'warn'}" role="button" tabindex="0" onclick="goTo('${a.cible}')">`
      + `<span class="material-symbols-rounded alert-icon filled">${a.icone}</span>`
      + `<div><div class="alert-title">${escapeHTML(a.titre)}</div><div class="alert-msg">${escapeHTML(a.sous)}</div></div></div>`
    ).join('');
  }
}


/* ── Accueil ──────────────────────────────────────────────────────── */

function renderHome() {
  const f = PNDABackend.ferme();
  const ventesMois = ventesCDF().filter(v => moisCle(v.date_vente) === moisCourant());
  const totalMois = ventesMois.reduce((s, v) => s + montantVente(v), 0);
  const aFaire = tachesAFaire().length;

  texte('home-stat-revenus', ventesMois.length ? formatFCCourt(totalMois) : '0 FC');
  texte('home-stat-taches', String(aFaire));

  if (f) {
    texte('home-banner-ferme', f.nom);
    texte('home-banner-sub', [f.localite, f.territoire, f.province].filter(Boolean).join(' · ') || 'Localisation non renseignée');
  }

  const badges = {
    parcelles: `${listerSaisies('parcelles').length} parcelle(s)`,
    recoltes: `${listerSaisies('recoltes').length} lot(s)`,
    meteo: meteoCourante?.analyse?.actuel
      ? `${Math.round(meteoCourante.analyse.actuel.temperature)}°C · ${PNDAExterne.decrireCode(meteoCourante.analyse.actuel.code).texte}`
      : '—',
    finances: ventesMois.length ? formatFCCourt(totalMois) : '0 FC ce mois',
    marche: changeCourant ? `1 $ = ${formatNumber(changeCourant.cdfParUsd)} FC` : 'Prix',
    journal: `${listerSaisies('journal_entrees').length} entrée(s)`,
    taches: `${aFaire} à faire`,
    credit: 'Simuler',
    bientot: 'Bientôt'
  };
  document.querySelectorAll('[data-badge]').forEach(el => {
    const cle = el.dataset.badge;
    el.textContent = badges[cle] ?? '—';
    el.className = `badge ${cle === 'bientot' ? 'badge-blue' : cle === 'taches' && aFaire ? 'badge-orange' : 'badge-green'}`;
  });

  renderGraphiqueVentes();
  renderHeroMeteo();
}

/** Grande carte météo de l'accueil (conditions actuelles + conseil). */
function renderHeroMeteo() {
  const el = document.getElementById('home-hero-meteo');
  if (!el) return;
  const a = meteoCourante && meteoCourante.analyse;
  if (!a || !a.actuel) {
    el.innerHTML = meteoCourante === null
      ? `<div class="hero-meteo" role="button" tabindex="0" onclick="goTo('s-meteo')">
          <div><div class="hero-meteo-texte">Météo de votre ferme</div>
          <div class="hero-meteo-lieu">Enregistrez la position de la ferme pour l'activer</div></div>
          <span class="material-symbols-rounded hero-meteo-icone">location_on</span></div>`
      : '';
    return;
  }
  const d = PNDAExterne.decrireCode(a.actuel.code);
  const alerte = a.alertes[0];
  const conseil = alerte
    ? alerte.texte + (alerte.date ? ` — ${dateCourte(alerte.date)}` : '')
    : a.bilan7j != null
      ? (a.bilan7j < 0 ? `Déficit hydrique sur 7 jours (${a.bilan7j} mm) : envisager l'irrigation.` : `Pluie suffisante sur 7 jours (+${a.bilan7j} mm).`)
      : '';
  const lieu = meteoCourante.lieu.source === 'gps' ? 'Position de la ferme' : meteoCourante.lieu.libelle;
  el.innerHTML = `<div class="hero-meteo" role="button" tabindex="0" onclick="goTo('s-meteo')" aria-label="Voir la météo détaillée">
      <div class="hero-meteo-temp">${Math.round(a.actuel.temperature)}°C</div>
      <span class="material-symbols-rounded hero-meteo-icone">${d.icone}</span>
      <div><div class="hero-meteo-texte">${escapeHTML(d.texte)} · humidité ${Math.round(a.actuel.humidite)} %</div>
      <div class="hero-meteo-lieu"><span class="material-symbols-rounded" style="font-size:15px">location_on</span>${escapeHTML(lieu)}${meteoCourante.perime ? ' · hors ligne' : ''}</div></div>
      ${conseil ? `<div class="hero-meteo-conseil"><span class="material-symbols-rounded" style="font-size:18px">tips_and_updates</span><span>${escapeHTML(conseil)}</span></div>` : ''}
    </div>`;
}

/** Ventes des 6 derniers mois (FC), calculées à partir des saisies. */
function renderGraphiqueVentes() {
  const el = document.getElementById('home-revenus-chart');
  if (!el) return;
  const maintenant = new Date();
  const mois = [];
  for (let i = 5; i >= 0; i--) {
    const d = new Date(maintenant.getFullYear(), maintenant.getMonth() - i, 1);
    mois.push({ cle: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`, label: MOIS_COURTS[d.getMonth()], total: 0 });
  }
  for (const v of ventesCDF()) {
    const m = mois.find(x => x.cle === moisCle(v.date_vente));
    if (m) m.total += montantVente(v);
  }
  const max = Math.max(...mois.map(m => m.total));
  if (!max) {
    el.innerHTML = '<p class="form-hint" style="padding:0 16px 12px">Aucune vente enregistrée sur les 6 derniers mois.</p>';
    return;
  }
  el.innerHTML = '<div class="chart-wrap"><div class="chart-bars">'
    + mois.map((m, i) => `<div class="chart-bar${i === 5 ? ' highlight' : ''}" style="height:${Math.max(4, Math.round(m.total / max * 100))}%" title="${escapeHTML(m.label)} : ${escapeHTML(formatFC(m.total))}"></div>`).join('')
    + '</div><div class="chart-labels">'
    + mois.map(m => `<div class="chart-label">${escapeHTML(m.label)}<br>${m.total ? escapeHTML(formatFCCourt(m.total).replace(' FC', '')) : '0'}</div>`).join('')
    + '</div></div>';
}


/* ── Finances ─────────────────────────────────────────────────────── */

function renderFinances() {
  const date = new Date();
  texte('fin-mois', `Comptabilité agricole — ${date.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' })}`);
  const ventesMois = ventesCDF().filter(v => moisCle(v.date_vente) === moisCourant());
  const total = ventesMois.reduce((s, v) => s + montantVente(v), 0);
  texte('fin-revenus-mois', formatFC(total));
  texte('fin-revenus-sub', ventesMois.length ? `${ventesMois.length} vente(s) ce mois` : 'Aucune vente ce mois');

  const parProduit = {};
  for (const v of ventesMois) parProduit[v.produit] = (parProduit[v.produit] || 0) + montantVente(v);
  const el = document.getElementById('fin-par-produit');
  if (el) {
    const lignes = Object.entries(parProduit).sort((a, b) => b[1] - a[1]);
    el.innerHTML = lignes.length
      ? '<div class="card"><div class="card-head">Ventes du mois par produit</div>'
        + lignes.map(([p, m]) => `<div class="pl-row"><div class="pl-label">${escapeHTML(p)}</div><div class="pl-amount pl-pos">+${escapeHTML(formatFC(m))}</div></div>`).join('')
        + `<div class="pl-row total"><div class="pl-label fw-500">Total des ventes</div><div class="pl-amount pl-pos" style="font-size:15px">+${escapeHTML(formatFC(total))}</div></div>`
        + '<p class="form-hint" style="padding:0 16px 12px">Les dépenses ne sont pas encore suivies : ce total n\'est pas un bénéfice.</p></div>'
      : '';
  }
  const n = listerSaisies('ventes').length;
  basculerVide('ventes-vide', n);
  afficher('finances-ia', n > 0);
}


/* ── Listes : états vides et traitements ──────────────────────────── */

const TYPES_TRAITEMENT = ['Traitement phytosanitaire', 'Fertilisation'];

function renderTraitements() {
  const el = document.getElementById('traitements-user-records');
  if (!el) return;
  const traitements = listerSaisies('journal_entrees').filter(e => TYPES_TRAITEMENT.includes(e.type_activite));
  el.innerHTML = traitements.map(e => {
    const date = [dateCourte(e.date_activite), e.heure ? e.heure.slice(0, 5) : ''].filter(Boolean).join(' · ');
    return `<div class="journal-entry"><div class="journal-date">${escapeHTML(date)}${etatSaisie(e)}</div>`
      + `<div class="journal-title">${escapeHTML(e.titre)}</div><div class="journal-body">${escapeHTML(e.description)}</div>`
      + `<div class="journal-tags"><span class="badge badge-teal">${escapeHTML(e.type_activite)}</span>`
      + (e.lieu ? `<span class="badge badge-green">${escapeHTML(e.lieu)}</span>` : '') + '</div></div>';
  }).join('');
  basculerVide('traitements-vide', traitements.length);
  afficher('traitements-ia', traitements.length > 0);
}

function renderEtatsVides() {
  const recoltes = listerSaisies('recoltes');
  basculerVide('recoltes-vide', recoltes.length);
  texte('recoltes-nb', String(recoltes.length));
  const derniere = [...recoltes].sort((a, b) => (b.date_recolte || '').localeCompare(a.date_recolte || ''))[0];
  texte('recoltes-derniere', derniere ? derniere.produit : '—');
  texte('recoltes-derniere-sub', derniere ? `${Number(derniere.quantite).toLocaleString('fr-FR')} ${derniere.unite} · ${dateCourte(derniere.date_recolte)}` : ' ');

  basculerVide('calendrier-vide', listerSaisies('evenements_calendrier').length);
  basculerVide('journal-vide', listerSaisies('journal_entrees').length);
  const taches = listerSaisies('taches').length;
  basculerVide('taches-vide', taches);
  afficher('taches-ia', taches > 0);
}


/* ── Profil ───────────────────────────────────────────────────────── */

function renderProfil() {
  const s = PNDABackend.session();
  const p = PNDABackend.profil();
  const f = PNDABackend.ferme();
  const nom = (p && p.nom_complet) || (s && s.user.email) || '—';
  texte('profil-nom', nom);
  texte('profil-initiales', nom.split(/[\s@.]+/).filter(Boolean).slice(0, 2).map(m => m[0].toUpperCase()).join('') || '—');
  texte('profil-role', [p ? ROLES[p.role] || p.role : null, f ? f.nom : null].filter(Boolean).join(' · ') || '—');
  texte('profil-email', s ? s.user.email : '—');
  texte('profil-ferme', f ? f.nom : 'Aucune ferme');
  texte('profil-ferme-lieu', f ? ([f.localite, f.territoire, f.province].filter(Boolean).join(', ') || 'Localisation non renseignée') : '—');
  const gps = f && PNDAExterne.positionGPS(f);
  texte('profil-gps', gps
    ? `${gps.latitude.toFixed(5)}, ${gps.longitude.toFixed(5)}${f.gps_precision_m != null ? ` · ± ${Math.round(f.gps_precision_m)} m` : ''}`
    : 'Pas de position GPS');
  texte('profil-nb-ventes', String(listerSaisies('ventes').length));
  texte('profil-nb-recoltes', String(listerSaisies('recoltes').length));
  texte('profil-nb-journal', String(listerSaisies('journal_entrees').length));
}


/* ── Météo ────────────────────────────────────────────────────────── */

async function chargerMeteo({ forcer = false } = {}) {
  const f = PNDABackend.ferme();
  if (!f) return null;
  try {
    meteoCourante = await PNDAExterne.meteo(f, { forcer });
  } catch (err) {
    meteoCourante = { erreur: err.reseau ? 'Pas de connexion : météo indisponible.' : `Météo indisponible (${err.message}).` };
  }
  renderMeteo();
  renderAlertes();
  renderHome();
  return meteoCourante;
}

function jourCourt(iso, i) {
  if (i === 0) return 'Auj.';
  const d = new Date(`${iso}T00:00:00`);
  return d.toLocaleDateString('fr-FR', { weekday: 'short' }).replace('.', '');
}

function renderMeteo() {
  const el = document.getElementById('meteo-contenu');
  if (!el) return;
  const m = meteoCourante;

  if (!PNDABackend.ferme()) { el.innerHTML = ''; return; }
  if (m === undefined) {
    el.innerHTML = '<div class="ai-loading" style="padding:20px 14px">Chargement de la météo…</div>';
    return;
  }
  if (m === null) {
    el.innerHTML = `<div class="empty-state"><span class="material-symbols-rounded empty-state-icon">location_off</span>
      <div class="empty-state-title">Position de la ferme inconnue</div>
      <p class="empty-state-text">Enregistrez la position GPS de la ferme (sur place, en plein air) pour obtenir la météo locale.</p>
      <button class="form-btn" onclick="enregistrerGPSFerme()" id="meteo-gps-btn"><span class="material-symbols-rounded" style="font-size:20px">my_location</span>Enregistrer la position de la ferme</button>
      <p class="form-hint" id="meteo-gps-info"></p></div>`;
    return;
  }
  if (!m.analyse) {
    el.innerHTML = `<div class="alert-banner warn"><span class="material-symbols-rounded alert-icon filled">cloud_off</span>
      <div><div class="alert-title">${escapeHTML(m.erreur || 'Météo indisponible')}</div><div class="alert-msg">Réessayez quand le réseau revient.</div></div></div>
      <div class="action-list"><button class="action-btn" onclick="chargerMeteo({forcer:true})"><span class="material-symbols-rounded action-btn-icon">refresh</span>Réessayer<span class="material-symbols-rounded action-btn-arrow">arrow_forward</span></button></div>`;
    return;
  }

  const a = m.analyse;
  const act = a.actuel;
  const desc = act ? PNDAExterne.decrireCode(act.code) : null;
  const maj = new Date(m.le).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' });
  texte('meteo-lieu', m.lieu.source === 'gps' ? 'Position GPS de la ferme' : m.lieu.libelle);

  const pct = v => (v == null ? '—' : `${Math.round(v * 100)} %`);
  const S = PNDAExterne.SEUILS;

  let html = '';
  if (m.lieu.source === 'geocodage') {
    html += `<div class="alert-banner info"><span class="material-symbols-rounded alert-icon filled">travel_explore</span>
      <div><div class="alert-title">Météo de : ${escapeHTML(m.lieu.libelle)}</div>
      <div class="alert-msg">${m.lieu.incertain ? 'Lieu incertain (province différente ou inconnue). ' : ''}Pour plus de précision, enregistrez la position GPS de la ferme.</div></div></div>
      <div class="action-list"><button class="action-btn" onclick="enregistrerGPSFerme()" id="meteo-gps-btn"><span class="material-symbols-rounded action-btn-icon">my_location</span>Enregistrer la position GPS<span class="material-symbols-rounded action-btn-arrow">arrow_forward</span></button></div>
      <p class="form-hint" id="meteo-gps-info" style="padding:0 16px"></p>`;
  }
  if (m.perime) {
    html += `<div class="alert-banner warn"><span class="material-symbols-rounded alert-icon filled">cloud_off</span>
      <div><div class="alert-title">Dernières prévisions connues (${escapeHTML(maj)})</div><div class="alert-msg">Pas de connexion : ces données peuvent être dépassées.</div></div></div>`;
  }
  if (act) {
    html += `<div class="card"><div class="row">
      <span class="material-symbols-rounded row-icon" style="color:var(--tertiary)">${desc.icone}</span>
      <div class="row-body"><div class="row-title">Maintenant — ${escapeHTML(desc.texte)}</div>
      <div class="row-sub">Humidité ${Math.round(act.humidite)} % · Vent ${Math.round(act.vent)} km/h${act.pluie ? ` · Pluie ${act.pluie} mm` : ''}</div></div>
      <div class="row-value">${Math.round(act.temperature)}°C</div></div></div>`;
  }

  html += '<div class="section-label">Prévisions 7 jours</div><div class="weather-grid sept">'
    + a.jours.map((j, i) => {
      const d = PNDAExterne.decrireCode(j.code);
      return `<div class="weather-day${i === 0 ? ' today' : ''}"><div class="weather-day-name">${escapeHTML(jourCourt(j.date, i))}</div>`
        + `<div class="weather-day-icon"><span class="material-symbols-rounded" style="font-size:22px" title="${escapeHTML(d.texte)}">${d.icone}</span></div>`
        + `<div class="weather-day-temp">${Math.round(j.tmax)}°<span style="font-weight:400;color:var(--on-surface-var)">/${Math.round(j.tmin)}°</span></div>`
        + `<div class="weather-day-rain">${Math.round(j.pluie * 10) / 10} mm</div>`
        + (j.probaPluie != null ? `<div class="weather-day-rain" style="opacity:.75">${j.probaPluie} %</div>` : '') + '</div>';
    }).join('') + '</div>';

  const bilanCouleur = a.bilan7j == null ? '' : a.bilan7j < 0 ? 'color:var(--error)' : 'color:var(--primary-dark)';
  html += `<div class="section-label">Eau et sol (7 jours)</div>
    <div class="metric-grid">
      <div class="metric-card"><div class="metric-label">Pluie prévue</div><div class="metric-value">${a.pluie7j ?? '—'} mm</div><div class="metric-sub">Cumul sur 7 jours</div></div>
      <div class="metric-card"><div class="metric-label">Évapotranspiration (ET0)</div><div class="metric-value">${a.et07j ?? '—'} mm</div><div class="metric-sub">Eau perdue par sol et plantes</div></div>
      <div class="metric-card"><div class="metric-label">Bilan hydrique</div><div class="metric-value" style="${bilanCouleur}">${a.bilan7j != null ? (a.bilan7j > 0 ? '+' : '') + a.bilan7j : '—'} mm</div><div class="metric-sub">${a.bilan7j == null ? '' : a.bilan7j < 0 ? 'Déficit : envisager l\'irrigation' : 'Pluie suffisante'}</div></div>
      <div class="metric-card"><div class="metric-label">Humidité du sol</div><div class="metric-value">${pct(a.sol.surface)}</div><div class="metric-sub">3–9 cm : ${pct(a.sol.cm3a9)} · 9–27 cm : ${pct(a.sol.cm9a27)}</div></div>
    </div>`;

  html += '<div class="section-label">Alertes</div>';
  html += a.alertes.length
    ? a.alertes.map(x => `<div class="alert-banner ${x.niveau === 'danger' ? 'danger' : x.niveau === 'info' ? 'info' : 'warn'}">
        <span class="material-symbols-rounded alert-icon filled">${{ pluie: 'rainy', chaleur: 'thermostat', vent: 'air', deficit: 'water_drop' }[x.type]}</span>
        <div><div class="alert-title">${escapeHTML(x.texte)}</div><div class="alert-msg">${x.date ? escapeHTML(dateCourte(x.date)) : ''}</div></div></div>`).join('')
    : '<p class="form-hint" style="padding:0 16px">Aucune alerte sur les 7 prochains jours.</p>';
  html += `<p class="form-hint" style="padding:6px 16px 0">Seuils d'alerte provisoires, à valider : pluie ≥ ${S.pluieForteMm} mm/jour, chaleur ≥ ${S.chaleurC} °C, vent ≥ ${S.ventFortKmh} km/h. Humidité du sol en % du volume.</p>`;

  html += `<div class="action-list">
      <button class="action-btn" onclick="askAIContexte('meteo')"><span class="material-symbols-rounded action-btn-icon filled">smart_toy</span>Que faire avec cette météo ? (IA)<span class="material-symbols-rounded action-btn-arrow">arrow_forward</span></button>
      <button class="action-btn" onclick="chargerMeteo({forcer:true})"><span class="material-symbols-rounded action-btn-icon">refresh</span>Actualiser<span class="material-symbols-rounded action-btn-arrow">arrow_forward</span></button>
    </div>
    <p class="form-hint" style="padding:0 16px 16px">Mis à jour : ${escapeHTML(maj)}${a.altitude != null ? ` · Altitude ${Math.round(a.altitude)} m` : ''} · Données météo :
      <a href="https://open-meteo.com/" target="_blank" rel="noopener">Open-Meteo.com</a> (CC BY 4.0)</p>`;
  el.innerHTML = html;
}

/** Capture la position GPS sur place et l'enregistre pour la ferme. */
function enregistrerGPSFerme() {
  const info = document.getElementById('meteo-gps-info');
  if (!navigator.geolocation) { if (info) info.textContent = 'Géolocalisation non disponible sur ce téléphone.'; return; }
  if (info) info.textContent = 'Recherche de la position…';
  setBusy('meteo-gps-btn', true);
  navigator.geolocation.getCurrentPosition(pos => {
    setBusy('meteo-gps-btn', false);
    const { latitude, longitude, accuracy } = pos.coords;
    try {
      PNDABackend.mettreAJourFerme({ position: { latitude, longitude, precision: accuracy, capture: new Date(pos.timestamp || Date.now()).toISOString() } });
    } catch (err) {
      if (info) info.textContent = err.message;
      return;
    }
    showToast(`Position enregistrée (± ${Math.round(accuracy)} m) ✓`);
    PNDABackend.synchroniser();
    chargerMeteo({ forcer: true });
  }, err => {
    setBusy('meteo-gps-btn', false);
    if (info) info.textContent = err.code === 1 ? 'Autorisation de localisation refusée.' : 'Position indisponible : réessayez en plein air.';
  }, { enableHighAccuracy: true, timeout: 30000, maximumAge: 0 });
}


/* ── Marché : taux de change et prix relevés ──────────────────────── */

let prixCourants = null;

async function chargerMarche() {
  const [change, prix] = await Promise.allSettled([PNDAExterne.tauxChange(), PNDABackend.listerPrix()]);
  changeCourant = change.status === 'fulfilled' ? change.value : null;
  prixCourants = prix.status === 'fulfilled' ? prix.value : { lignes: [], erreur: true };
  renderMarche();
  renderHome();
}

function renderMarche() {
  const ch = document.getElementById('marche-change');
  if (ch) {
    if (changeCourant) {
      const maj = changeCourant.maj ? new Date(changeCourant.maj).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';
      ch.innerHTML = `<div class="card"><div class="row"><span class="material-symbols-rounded row-icon">currency_exchange</span>
        <div class="row-body"><div class="row-title">1 $ US = ${escapeHTML(formatNumber(changeCourant.cdfParUsd))} FC</div>
        <div class="row-sub">Taux indicatif du ${escapeHTML(maj)}${changeCourant.perime ? ' · hors ligne' : ''}</div></div></div>
        <p class="form-hint" style="padding:0 16px 12px">Source : ${escapeHTML(changeCourant.source)}. Pour une transaction, vérifiez le taux du jour.</p></div>`;
    } else {
      ch.innerHTML = '<p class="form-hint" style="padding:0 16px">Taux de change indisponible (pas de connexion).</p>';
    }
  }

  afficher('marche-ajout', PNDABackend.peutSaisirPrix());
  const el = document.getElementById('marche-prix');
  if (!el) return;
  if (!prixCourants) { el.innerHTML = '<div class="ai-loading" style="padding:12px 16px">Chargement des prix…</div>'; return; }
  const lignes = prixCourants.lignes || [];
  afficher('marche-ia', lignes.length > 0);
  if (!lignes.length) {
    el.innerHTML = `<div class="empty-state"><span class="material-symbols-rounded empty-state-icon">storefront</span>
      <div class="empty-state-title">${prixCourants.erreur ? 'Prix indisponibles' : 'Aucun prix relevé'}</div>
      <p class="empty-state-text">${prixCourants.erreur ? 'Connexion nécessaire pour charger les relevés.' : 'Les agents de terrain saisissent ici les prix observés sur les marchés, avec leur source et leur date.'}</p></div>`;
    return;
  }
  const provinceFerme = PNDABackend.ferme()?.province;
  el.innerHTML = '<div class="card">' + lignes.slice(0, 60).map(p => {
    const enUSD = p.devise === 'CDF' && changeCourant ? ` · ≈ ${(Number(p.prix) / changeCourant.cdfParUsd).toFixed(2)} $` : '';
    const prixTxt = p.devise === 'USD' ? `${Number(p.prix).toLocaleString('fr-FR')} $` : formatFC(Number(p.prix));
    const lieu = [p.marche, p.territoire, p.province].filter(Boolean).join(' · ');
    const proche = provinceFerme && p.province === provinceFerme;
    return `<div class="row"><span class="material-symbols-rounded row-icon">sell</span>
      <div class="row-body"><div class="row-title">${escapeHTML(p.produit)} — ${escapeHTML(prixTxt)} / ${escapeHTML(p.unite)}${proche ? ' <span class="badge badge-green">Ma province</span>' : ''}</div>
      <div class="row-sub">${escapeHTML(lieu)} · ${escapeHTML(dateCourte(p.date_releve))}${escapeHTML(enUSD)}</div>
      <div class="row-sub" style="opacity:.8">Source : ${escapeHTML(p.source)}</div></div></div>`;
  }).join('') + '</div>'
  + (prixCourants.perime ? `<p class="form-hint" style="padding:0 16px">Hors ligne : liste du ${escapeHTML(new Date(prixCourants.le).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }))}.</p>` : '');
}

async function savePrix() {
  const champs = {
    produit: val('prix-produit'),
    unite: val('prix-unite'),
    prix: nombre('prix-montant'),
    devise: val('prix-devise') || 'CDF',
    marche: val('prix-marche'),
    province: val('prix-province') || null,
    territoire: val('prix-territoire') || null,
    date_releve: val('prix-date'),
    source: val('prix-source'),
    notes: val('prix-notes') || null
  };
  if (!champs.produit || !champs.marche || !champs.date_releve || !(champs.prix > 0) || champs.source.length < 2) {
    return setFormMessage('prix-message', 'Indiquez le produit, un prix, le marché, la date et la source.');
  }
  setFormMessage('prix-message', '');
  setBusy('prix-submit', true);
  try {
    await PNDABackend.ajouterPrix(champs);
  } catch (err) {
    setFormMessage('prix-message', err.status === 403 || err.code === '42501'
      ? 'Seuls les agents de terrain et les administrateurs peuvent saisir des prix.'
      : messageErreur(err));
    return;
  } finally {
    setBusy('prix-submit', false);
  }
  viderChamps(['prix-montant', 'prix-notes', 'prix-date']);
  showToast('Relevé de prix enregistré ✓');
  await chargerMarche();
  goTo('s-marche');
}


/* ── IA : questions construites à partir des vraies données ───────── */

function lignesListe(items, max, fn) {
  return items.slice(0, max).map(fn).join('\n') || '(aucune donnée enregistrée)';
}

function resumeMeteo() {
  const a = meteoCourante && meteoCourante.analyse;
  if (!a) return 'Météo : non disponible.';
  const jours = a.jours.map(j => `${j.date} : ${PNDAExterne.decrireCode(j.code).texte}, ${Math.round(j.tmin)}–${Math.round(j.tmax)} °C, pluie ${j.pluie} mm`).join('\n');
  return `Météo 7 jours (Open-Meteo) :\n${jours}\nCumul pluie ${a.pluie7j} mm, ET0 ${a.et07j} mm, bilan hydrique ${a.bilan7j} mm, `
    + `humidité du sol en surface ${a.sol.surface != null ? Math.round(a.sol.surface * 100) + ' %' : 'inconnue'}.`;
}

function contexteFerme() {
  const f = PNDABackend.ferme();
  return f ? `Ferme : ${f.nom} (${[f.localite, f.territoire, f.province, 'RDC'].filter(Boolean).join(', ')}).` : '';
}

function construirePrompt(module) {
  const aujourdhui = PNDABackend.aujourdhuiISO();
  const ventes = listerSaisies('ventes');
  const fmtVente = v => `- ${v.date_vente} : ${v.produit}, ${v.quantite} ${v.unite} à ${v.prix_unitaire} ${v.devise === 'USD' ? '$' : 'FC'} (${v.acheteur || 'acheteur non précisé'})`;
  const fmtTache = t => `- ${t.titre}${t.echeance ? ` (échéance ${t.echeance})` : ''}${t.priorite ? ` [${t.priorite}]` : ''}`;
  const fmtRecolte = r => `- ${r.date_recolte} : ${r.produit}, ${r.quantite} ${r.unite}, ${r.etat || 'état non précisé'}, ${r.lieu_stockage || ''}`;
  const fmtParcelle = p => `- ${libelleParcelle(p)}${p.surface_ha ? `, ${p.surface_ha} ha` : ''}${p.stade ? `, stade ${p.stade}` : ''}${p.date_plantation ? `, semée le ${p.date_plantation}` : ''}`;
  const fmtJournal = e => `- ${e.date_activite} [${e.type_activite || 'activité'}] ${e.titre} : ${e.description}`;

  switch (module) {
    case 'accueil':
      return `Nous sommes le ${aujourdhui}.\n${resumeMeteo()}\n\nMes parcelles :\n${lignesListe(listerSaisies('parcelles'), 10, fmtParcelle)}\n\nTâches à faire :\n${lignesListe(tachesAFaire(), 10, fmtTache)}\n\n`
        + `Récoltes en stock :\n${lignesListe(listerSaisies('recoltes'), 8, fmtRecolte)}\n\n`
        + 'Quelles sont mes 3 priorités cette semaine sur ma ferme ? Sois concret et tiens compte de la météo.';
    case 'meteo':
      return `${resumeMeteo()}\n\nMes parcelles :\n${lignesListe(listerSaisies('parcelles'), 10, fmtParcelle)}\n\nActivités récentes :\n${lignesListe(listerSaisies('journal_entrees'), 5, fmtJournal)}\n\n`
        + 'Quelles actions dois-je prévoir sur ma ferme avec ces conditions (semis, irrigation, drainage, protection des récoltes) ?';
    case 'finances':
      return `Mes ventes enregistrées (montants en FC sauf indication) :\n${lignesListe(ventes, 25, fmtVente)}\n\n`
        + 'Mes dépenses ne sont pas encore suivies. Analyse mes ventes : quels produits rapportent le plus, et comment améliorer mes revenus ?';
    case 'marche': {
      const prix = (prixCourants && prixCourants.lignes) || [];
      const fmtPrix = p => `- ${p.date_releve} : ${p.produit} ${p.prix} ${p.devise === 'USD' ? '$' : 'FC'}/${p.unite} au ${p.marche} (${p.province || 'province non précisée'})`;
      return `Prix relevés sur les marchés :\n${lignesListe(prix, 25, fmtPrix)}\n`
        + (changeCourant ? `Taux indicatif : 1 $ = ${Math.round(changeCourant.cdfParUsd)} FC.\n` : '')
        + `\nMes récoltes en stock :\n${lignesListe(listerSaisies('recoltes'), 8, fmtRecolte)}\n\n`
        + 'Où et quand vendre pour obtenir le meilleur prix ? Signale si les relevés sont trop anciens ou trop peu nombreux pour conclure.';
    }
    case 'traitements': {
      const t = listerSaisies('journal_entrees').filter(e => TYPES_TRAITEMENT.includes(e.type_activite));
      return `Historique de mes traitements et fertilisations :\n${lignesListe(t, 15, fmtJournal)}\n\n${resumeMeteo()}\n\n`
        + 'Quels traitements ou interventions prévoir dans les prochains jours ? Rappelle les précautions d\'usage.';
    }
    case 'taches':
      return `Nous sommes le ${aujourdhui}.\nMes tâches à faire :\n${lignesListe(tachesAFaire(), 20, fmtTache)}\n\n${resumeMeteo()}\n\n`
        + 'Organise ma semaine : dans quel ordre faire ces tâches, en tenant compte de la météo ?';
    case 'credit': {
      const v = id => document.getElementById(id)?.value || 'non précisé';
      return `Simulation de crédit : montant ${v('loan-amount')} FC, taux ${v('loan-rate')} %/an, durée ${v('loan-months')} mois, `
        + `revenus nets mensuels ${v('loan-income')} FC, objet : ${v('loan-object')}. `
        + `Mensualité calculée : ${document.getElementById('loan-monthly')?.textContent || '—'}, part des revenus : ${document.getElementById('loan-ratio')?.textContent || '—'}.\n\n`
        + 'Ce crédit est-il raisonnable pour moi ? Quels types d\'institutions de microfinance agricole existent en RDC et quelles questions leur poser ? '
        + 'Ne cite pas de taux ou de conditions que tu ne peux pas vérifier.';
    }
    default:
      return 'Donne-moi des conseils pratiques pour ma ferme.';
  }
}

/** Ouvre l'IA avec une question construite à partir des données de la ferme. */
function askAIContexte(module) {
  let prompt = `${contexteFerme()}\n${construirePrompt(module)}`;
  if (prompt.length > 3900) prompt = prompt.slice(0, 3900);
  askAI(prompt);
}


/** Charge météo et marché (au démarrage, au retour du réseau, à l'ouverture des écrans). */
function chargerDonneesExternes() {
  if (!window.PNDAExterne || !PNDABackend.ferme()) return;
  chargerMeteo();
  chargerMarche();
}


/* ──────────────────────────────────────────
   9 bis. PARCELLES — liste, relevé GPS, contour, détail
   Sans carte ni bibliothèque : le contour se relève en marchant d'un coin
   à l'autre. Coordonnées WGS 84 (SRID 4326), envoyées en EWKT.
────────────────────────────────────────── */

/* Lieux qui ne sont pas des parcelles, proposés après les parcelles réelles. */
const LIEUX_GENERIQUES = {
  'harvest-location': ['Magasin principal', 'Silo', 'Vente directe'],
  'calendar-event-location': ['Magasin / Silo', 'Général'],
  'journal-location': ['Étable', 'Poulailler', 'Bassin', 'Magasin / Silo', 'Général']
};
const PREFIXE_PARCELLE = 'parcelle:';

function libelleParcelle(p) {
  return [p.code, p.nom].filter(Boolean).join(' — ') + (p.culture ? ` (${p.culture})` : '');
}

/** Remplit les menus « Parcelle / lieu » avec les vraies parcelles de la ferme. */
function remplirListesLieux() {
  const parcelles = listerSaisies('parcelles');
  for (const [id, generiques] of Object.entries(LIEUX_GENERIQUES)) {
    const sel = document.getElementById(id);
    if (!sel) continue;
    const avant = sel.value;
    sel.innerHTML = (parcelles.length
      ? `<optgroup label="Mes parcelles">${parcelles.map(p =>
          `<option value="${PREFIXE_PARCELLE}${escapeHTML(p.id)}">${escapeHTML(libelleParcelle(p))}</option>`).join('')}</optgroup>`
      : '')
      + `<optgroup label="Autres lieux">${generiques.map(g => `<option>${escapeHTML(g)}</option>`).join('')}</optgroup>`;
    if ([...sel.options].some(o => o.value === avant)) sel.value = avant;
  }
}

/** Lit un menu « lieu » : { parcelle_id, lieu } (lieu = libellé lisible). */
function valeurLieu(id) {
  const sel = document.getElementById(id);
  if (!sel || !sel.value) return { parcelle_id: null, lieu: null };
  if (sel.value.startsWith(PREFIXE_PARCELLE)) {
    return { parcelle_id: sel.value.slice(PREFIXE_PARCELLE.length), lieu: sel.selectedOptions[0]?.textContent || null };
  }
  return { parcelle_id: null, lieu: sel.value };
}


/* ── Géométrie (petites surfaces : projection locale suffisante) ──── */

/* Ellipsoïde WGS 84 (celui du GPS et de PostGIS). */
const WGS84_A = 6378137;
const WGS84_E2 = 0.00669437999014;

/**
 * Projette des points {latitude, longitude} en mètres autour de leur centre,
 * avec les rayons de courbure de l'ellipsoïde à cette latitude : la surface
 * calculée sur le téléphone correspond à celle de PostGIS à ~0,1 % près.
 */
function projeter(points) {
  const phi = points.reduce((s, p) => s + p.latitude, 0) / points.length * Math.PI / 180;
  const w = 1 - WGS84_E2 * Math.sin(phi) ** 2;
  const rayonMeridien = WGS84_A * (1 - WGS84_E2) / w ** 1.5;
  const rayonNormal = WGS84_A / Math.sqrt(w);
  const rad = Math.PI / 180;
  return points.map(p => ({
    x: rayonNormal * Math.cos(phi) * p.longitude * rad,
    y: rayonMeridien * p.latitude * rad
  }));
}

/** Surface d'un contour en hectares (formule du lacet). */
function surfaceHa(points) {
  if (points.length < 3) return 0;
  const xy = projeter(points);
  let a = 0;
  for (let i = 0; i < xy.length; i++) {
    const j = (i + 1) % xy.length;
    a += xy[i].x * xy[j].y - xy[j].x * xy[i].y;
  }
  return Math.abs(a) / 2 / 10000;
}

/** Vrai si deux côtés non voisins du contour se croisent (tracé invalide). */
function contourSeCroise(points) {
  const n = points.length;
  if (n < 4) return false;
  const xy = projeter(points);
  const orient = (a, b, c) => Math.sign((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x));
  const coupe = (p1, p2, p3, p4) => orient(p1, p2, p3) * orient(p1, p2, p4) < 0 && orient(p3, p4, p1) * orient(p3, p4, p2) < 0;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      if (j === i + 1 || (i === 0 && j === n - 1)) continue; // côtés voisins
      if (coupe(xy[i], xy[(i + 1) % n], xy[j], xy[(j + 1) % n])) return true;
    }
  }
  return false;
}

function contourEnEWKT(points) {
  const anneau = [...points, points[0]].map(p => `${p.longitude} ${p.latitude}`).join(', ');
  return `SRID=4326;MULTIPOLYGON(((${anneau})))`;
}

/** Lit un contour (GeoJSON du serveur ou EWKT local) en liste de points sans fermeture. */
function contourEnPoints(contour) {
  let coords = null;
  if (contour && typeof contour === 'object' && contour.type === 'MultiPolygon') coords = contour.coordinates?.[0]?.[0];
  else if (contour && typeof contour === 'object' && contour.type === 'Polygon') coords = contour.coordinates?.[0];
  else if (typeof contour === 'string') {
    const m = contour.match(/\(\(\(([^)]*)\)/);
    if (m) coords = m[1].split(',').map(c => c.trim().split(/\s+/).map(Number));
  }
  if (!coords || coords.length < 4) return [];
  return coords.slice(0, -1).map(c => ({ longitude: c[0], latitude: c[1] }));
}

/** Petit dessin SVG du contour (aperçu, sans fond de carte). */
function svgContour(points, taille = 160) {
  if (points.length < 2) return '';
  const xy = projeter(points);
  const xs = xy.map(p => p.x), ys = xy.map(p => p.y);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const etendue = Math.max(maxX - minX, maxY - minY) || 1;
  const marge = 12, utile = taille - 2 * marge;
  const pts = xy.map(p => `${(marge + (p.x - minX) / etendue * utile).toFixed(1)},${(marge + (maxY - p.y) / etendue * utile).toFixed(1)}`);
  const ferme = points.length >= 3;
  return `<svg viewBox="0 0 ${taille} ${taille}" width="${taille}" height="${taille}" role="img" aria-label="Aperçu du contour de la parcelle" style="display:block;margin:4px auto">`
    + `<${ferme ? 'polygon' : 'polyline'} points="${pts.join(' ')}" fill="${ferme ? 'rgb(67 160 71 / 0.25)' : 'none'}" stroke="var(--vert-700)" stroke-width="2.5" stroke-linejoin="round"/>`
    + pts.map((p, i) => `<circle cx="${p.split(',')[0]}" cy="${p.split(',')[1]}" r="4.5" fill="${i === 0 ? 'var(--vert-800)' : 'white'}" stroke="var(--vert-700)" stroke-width="2"/>`).join('')
    + `<text x="${marge}" y="${taille - 2}" font-size="9" fill="var(--on-surface-var)">${Math.round(etendue)} m</text></svg>`;
}

/** Position GPS (promesse) : { latitude, longitude, precision, capture }. */
function capturerGPS() {
  return new Promise((ok, ko) => {
    if (!navigator.geolocation) return ko(new Error('Géolocalisation non disponible sur ce téléphone.'));
    navigator.geolocation.getCurrentPosition(
      pos => ok({ latitude: pos.coords.latitude, longitude: pos.coords.longitude, precision: pos.coords.accuracy,
        capture: new Date(pos.timestamp || Date.now()).toISOString() }),
      err => ko(new Error(err.code === 1 ? 'Autorisation de localisation refusée.' : 'Position indisponible : réessayez en plein air.')),
      { enableHighAccuracy: true, timeout: 30000, maximumAge: 0 }
    );
  });
}


/* ── Formulaire ───────────────────────────────────────────────────── */

let parcelleForm = { point: null, coins: [] };

function ouvrirFormParcelle(id) {
  const p = id ? listerSaisies('parcelles').find(x => x.id === id) : null;
  const champ = (cle, v) => { const el = document.getElementById(cle); if (el) el.value = v ?? ''; };
  champ('parcelle-id', p ? p.id : '');
  champ('parcelle-code', p?.code);
  champ('parcelle-nom', p?.nom);
  champ('parcelle-culture', p?.culture);
  champ('parcelle-surface', p?.surface_ha);
  champ('parcelle-date', p?.date_plantation);
  champ('parcelle-stade', p?.stade || '');
  champ('parcelle-notes', p?.notes);
  texte('parcelle-form-titre', p ? 'Modifier la parcelle' : 'Nouvelle parcelle');
  const gps = p && PNDAExterne.positionGPS(p);
  parcelleForm = {
    point: gps ? { ...gps, precision: p.gps_precision_m, capture: p.gps_capture_le } : null,
    coins: p ? contourEnPoints(p.contour) : []
  };
  setFormMessage('parcelle-message', '');
  renderFormParcelle();
  goTo('s-parcelle-new');
}

function renderFormParcelle() {
  const pt = parcelleForm.point;
  texte('parcelle-point-info', pt
    ? `${pt.latitude.toFixed(6)}, ${pt.longitude.toFixed(6)}${pt.precision != null ? ` · ± ${Math.round(pt.precision)} m` : ''}`
    : 'Non relevé');
  const n = parcelleForm.coins.length;
  const ap = document.getElementById('parcelle-contour-apercu');
  if (ap) ap.innerHTML = svgContour(parcelleForm.coins);
  let info = `${n} coin(s) relevé(s).`;
  if (n >= 3) {
    info += ` Surface mesurée : ${surfaceHa(parcelleForm.coins).toLocaleString('fr-FR', { maximumFractionDigits: 2 })} ha.`;
    if (contourSeCroise(parcelleForm.coins)) info += ' ⚠ Le tracé se croise : effacez et relevez les coins dans l\'ordre du tour.';
  } else if (n > 0) {
    info += ` Encore ${3 - n} coin(s) au minimum.`;
  }
  const precisions = parcelleForm.coins.map(c => c.precision).filter(v => v != null);
  if (precisions.length) info += ` Précision la plus faible : ± ${Math.round(Math.max(...precisions))} m.`;
  texte('parcelle-contour-info', info);
}

async function capturerPointParcelle() {
  setBusy('parcelle-point-btn', true);
  texte('parcelle-point-info', 'Recherche de la position…');
  try {
    parcelleForm.point = await capturerGPS();
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    setBusy('parcelle-point-btn', false);
    renderFormParcelle();
  }
}

async function ajouterCoinParcelle() {
  setBusy('parcelle-coin-btn', true);
  try {
    parcelleForm.coins.push(await capturerGPS());
    if (navigator.vibrate) navigator.vibrate(15);
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    setBusy('parcelle-coin-btn', false);
    renderFormParcelle();
  }
}

function effacerContourParcelle() {
  parcelleForm.coins = [];
  renderFormParcelle();
}

function saveParcelle() {
  const nom = val('parcelle-nom');
  const surfaceTxt = val('parcelle-surface');
  const surface = surfaceTxt ? nombre('parcelle-surface') : null;
  if (!nom) return setFormMessage('parcelle-message', 'Indiquez le nom de la parcelle.');
  if (surfaceTxt && !(surface > 0)) return setFormMessage('parcelle-message', 'La surface doit être supérieure à 0.');

  const coins = parcelleForm.coins;
  if (coins.length > 0 && coins.length < 3) return setFormMessage('parcelle-message', 'Un contour demande au moins 3 coins (ou effacez-le).');
  if (coins.length >= 3 && contourSeCroise(coins)) return setFormMessage('parcelle-message', 'Le contour se croise : effacez-le et relevez les coins dans l\'ordre du tour.');

  const champs = {
    id: val('parcelle-id') || undefined,
    code: val('parcelle-code') || null,
    nom,
    culture: val('parcelle-culture') || null,
    surface_ha: surface,
    date_plantation: val('parcelle-date') || null,
    stade: val('parcelle-stade') || null,
    notes: val('parcelle-notes') || null,
    position: null, contour: null, gps_precision_m: null, gps_capture_le: null
  };
  // Point : relevé sur place, sinon centre du contour.
  let point = parcelleForm.point;
  if (!point && coins.length >= 3) {
    point = {
      latitude: coins.reduce((s, c) => s + c.latitude, 0) / coins.length,
      longitude: coins.reduce((s, c) => s + c.longitude, 0) / coins.length
    };
  }
  const releves = [parcelleForm.point, ...coins].filter(Boolean);
  if (point) champs.position = `SRID=4326;POINT(${point.longitude} ${point.latitude})`;
  if (coins.length >= 3) {
    champs.contour = contourEnEWKT(coins);
    if (!champs.surface_ha) champs.surface_ha = Math.round(surfaceHa(coins) * 10000) / 10000;
  }
  if (point || coins.length) {
    const precisions = releves.map(r => r.precision).filter(v => v != null);
    champs.gps_precision_m = precisions.length ? Math.round(Math.max(...precisions) * 100) / 100 : null;
    champs.gps_capture_le = releves.map(r => r.capture).filter(Boolean).sort().pop() || new Date().toISOString();
  }

  if (!enregistrerSaisie('parcelles', champs)) return;
  showToast(champs.id ? 'Parcelle modifiée ✓' : 'Parcelle enregistrée ✓');
  rafraichirTout();
  goTo('s-parcelles');
}


/* ── Liste et détail ──────────────────────────────────────────────── */

function renderParcelles() {
  const el = document.getElementById('parcelles-liste');
  if (!el) return;
  const parcelles = listerSaisies('parcelles').sort((a, b) => (a.code || a.nom).localeCompare(b.code || b.nom, 'fr'));
  const total = parcelles.reduce((s, p) => s + (Number(p.surface_ha) || 0), 0);
  texte('parcelles-nb', String(parcelles.length));
  texte('parcelles-surface', `${total.toLocaleString('fr-FR', { maximumFractionDigits: 2 })} ha`);
  const sansSurface = parcelles.filter(p => !p.surface_ha).length;
  texte('parcelles-surface-sub', sansSurface ? `${sansSurface} parcelle(s) sans surface` : 'Déclarée ou mesurée');
  basculerVide('parcelles-vide', parcelles.length);

  el.innerHTML = parcelles.length ? '<div class="card">' + parcelles.map(p => {
    const gps = p.contour ? 'Contour GPS' : p.position ? 'Point GPS' : 'Sans GPS';
    const details = [p.culture, p.surface_ha ? `${Number(p.surface_ha).toLocaleString('fr-FR', { maximumFractionDigits: 2 })} ha` : null, p.stade].filter(Boolean).join(' · ');
    return `<div class="row" role="button" tabindex="0" style="cursor:pointer" onclick="ouvrirParcelle('${escapeHTML(p.id)}')">`
      + `<span class="material-symbols-rounded row-icon">grass</span>`
      + `<div class="row-body"><div class="row-title">${escapeHTML([p.code, p.nom].filter(Boolean).join(' — '))}${etatSaisie(p)}</div>`
      + `<div class="row-sub">${escapeHTML(details || 'Culture non précisée')}</div></div>`
      + `<span class="badge ${p.contour || p.position ? 'badge-green' : 'badge-orange'}">${gps}</span></div>`;
  }).join('') + '</div>' : '';
}

function ouvrirParcelle(id) {
  const p = listerSaisies('parcelles').find(x => x.id === id);
  if (!p) return;
  texte('parcelle-detail-titre', [p.code, p.nom].filter(Boolean).join(' — '));
  texte('parcelle-detail-sub', [p.culture, p.surface_ha ? `${Number(p.surface_ha).toLocaleString('fr-FR', { maximumFractionDigits: 2 })} ha` : null].filter(Boolean).join(' · ') || ' ');

  const coins = contourEnPoints(p.contour);
  const gps = PNDAExterne.positionGPS(p);
  const lie = t => listerSaisies(t).filter(x => x.parcelle_id === p.id);
  const journal = lie('journal_entrees'), recoltes = lie('recoltes'), evenements = lie('evenements_calendrier');
  const ligne = (icone, titre, sous) => `<div class="row"><span class="material-symbols-rounded row-icon">${icone}</span>`
    + `<div class="row-body"><div class="row-title">${escapeHTML(titre)}</div><div class="row-sub">${escapeHTML(sous)}</div></div></div>`;

  let html = '<div class="card">'
    + ligne('eco', p.culture || 'Culture non précisée', p.stade ? `Stade : ${p.stade}` : 'Stade non précisé')
    + ligne('event', p.date_plantation ? dateCourte(p.date_plantation) : 'Date de semis non précisée', 'Semis / plantation')
    + ligne('my_location', gps ? `${gps.latitude.toFixed(6)}, ${gps.longitude.toFixed(6)}` : 'Pas de position GPS',
        p.gps_precision_m != null ? `Précision ± ${Math.round(p.gps_precision_m)} m` : 'Position de la parcelle')
    + (p.notes ? ligne('notes', 'Notes', p.notes) : '')
    + '</div>';
  if (coins.length >= 3) {
    html += `<div class="section-label">Contour relevé</div><div class="card" style="padding:8px 0">${svgContour(coins, 200)}`
      + `<p class="form-hint" style="text-align:center;padding:0 14px 8px">${coins.length} coins · surface mesurée ${surfaceHa(coins).toLocaleString('fr-FR', { maximumFractionDigits: 2 })} ha</p></div>`;
  }
  html += '<div class="section-label">Activités sur cette parcelle</div>';
  const activites = [
    ...journal.map(e => ({ d: e.date_activite, i: 'menu_book', t: e.titre, s: e.type_activite || 'Journal' })),
    ...recoltes.map(r => ({ d: r.date_recolte, i: 'agriculture', t: `Récolte : ${r.produit}`, s: `${Number(r.quantite).toLocaleString('fr-FR')} ${r.unite}` })),
    ...evenements.map(ev => ({ d: ev.date_evenement, i: 'event', t: ev.titre, s: ev.type_evenement || 'Calendrier' }))
  ].sort((a, b) => (b.d || '').localeCompare(a.d || ''));
  html += activites.length
    ? '<div class="card">' + activites.slice(0, 20).map(a => ligne(a.i, a.t, `${dateCourte(a.d)} · ${a.s}`)).join('') + '</div>'
    : '<p class="form-hint" style="padding:0 16px">Aucune activité rattachée. Choisissez cette parcelle dans le journal, les récoltes ou le calendrier.</p>';
  html += `<div class="action-list">
      <button class="action-btn" onclick="ouvrirFormParcelle('${escapeHTML(p.id)}')"><span class="material-symbols-rounded action-btn-icon">edit</span>Modifier ou relever le GPS<span class="material-symbols-rounded action-btn-arrow">arrow_forward</span></button>
      <button class="action-btn" onclick="archiverParcelle('${escapeHTML(p.id)}')"><span class="material-symbols-rounded action-btn-icon">inventory</span>Archiver la parcelle<span class="material-symbols-rounded action-btn-arrow">arrow_forward</span></button>
    </div>`;
  const el = document.getElementById('parcelle-detail-contenu');
  if (el) el.innerHTML = html;
  goTo('s-parcelle-detail');
}

/** Archivage = suppression logique : la parcelle et son historique restent en base. */
function archiverParcelle(id) {
  if (!confirm('Archiver cette parcelle ? Elle disparaîtra des listes, mais son historique reste conservé.')) return;
  try {
    PNDABackend.supprimer('parcelles', id);
  } catch (err) {
    return showToast(err.message, 'error');
  }
  PNDABackend.synchroniser();
  showToast('Parcelle archivée');
  rafraichirTout();
  goTo('s-parcelles');
}


/* ──────────────────────────────────────────
   10. RACCOURCIS CLAVIER & GESTES
────────────────────────────────────────── */

// Navigation rapide avec Alt + 1..5
document.addEventListener('keydown', e => {
  if (!e.altKey) return;
  const map = {
    '1': 's-home',
    '2': 's-parcelles',
    '3': 's-finances',
    '4': 's-marche',
    '5': 's-comm'
  };
  const target = map[e.key];
  if (target) {
    e.preventDefault();
    goTo(target);
  }
});


/* ──────────────────────────────────────────
   11. ANIMATIONS — Cartes en cascade
────────────────────────────────────────── */

/**
 * Ajoute un léger stagger aux cartes à l'affichage.
 */
function animateCards() {
  const cards = document.querySelectorAll(
    '.screen.active .card, .screen.active .module-card, .screen.active .journal-entry'
  );
  cards.forEach((card, i) => {
    card.style.opacity = '0';
    card.style.transform = 'translateY(8px)';
    card.style.transition = `opacity 0.3s cubic-bezier(0.2,0,0,1) ${i * 30}ms, transform 0.3s cubic-bezier(0.2,0,0,1) ${i * 30}ms`;
    requestAnimationFrame(() => {
      card.style.opacity = '1';
      card.style.transform = 'translateY(0)';
    });
  });
}


/* ──────────────────────────────────────────
   12. INITIALISATION
────────────────────────────────────────── */

document.addEventListener('DOMContentLoaded', () => {
  initSaleForm();

  // L'ancienne clé API saisie dans le navigateur n'est plus utilisée : on l'efface.
  try { localStorage.removeItem('pnda_api_key'); } catch { /* rien */ }

  rafraichirTout();

  if (window.PNDABackend) {
    // Mise à jour de l'affichage à chaque changement (saisie, synchro, connexion).
    PNDABackend.surChangement(evt => {
      if (evt.type === 'session_expiree') {
        showToast('Session expirée : reconnectez-vous', 'error');
        goTo('s-auth');
      }
      if (evt.type === 'erreur_saisie') showToast('Une saisie a été refusée par le serveur (voir Paramètres)', 'error');
      if (evt.type === 'stockage_plein') showToast('Mémoire du téléphone pleine : libérez de la place', 'error');
      if (['donnees', 'sync_fin', 'contexte', 'connecte', 'deconnecte'].includes(evt.type)) rafraichirTout();
    });
    PNDABackend.demarrerSyncAuto();
    window.addEventListener('online', chargerDonneesExternes);

    (async () => {
      // Retour du lien de confirmation e-mail : session dans l'ancre de l'adresse.
      let retour = null;
      try {
        retour = await PNDABackend.recupererSessionDepuisURL();
      } catch (err) {
        retour = { erreur: messageErreur(err) };
      }
      if (retour && retour.erreur) {
        goTo('s-auth');
        setFormMessage('login-message', `Lien de confirmation invalide ou expiré (${retour.erreur}). Connectez-vous, ou créez à nouveau votre compte.`);
        return;
      }
      if (retour && retour.session) showToast('Adresse e-mail confirmée ✓');

      if (PNDABackend.session()) demarrerSession();
      else goTo('s-auth');
    })();
  }

  // Délégation : cocher les tâches (hors clic sur un lien/bouton)
  document.addEventListener('click', e => {
    const taskRow = e.target.closest('.task-row');
    if (!taskRow) return;
    if (e.target.closest('button, a, [role="button"]')) return;
    toggleTask(taskRow);
  });
  document.addEventListener('keydown', e => {
    const taskRow = e.target.closest && e.target.closest('.task-row[data-tache-id]');
    if (!taskRow || (e.key !== ' ' && e.key !== 'Enter')) return;
    e.preventDefault();
    toggleTask(taskRow);
  });

  // Petite animation d'entrée pour les cartes visibles
  animateCards();

  // PWA : Service Worker (si disponible)
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {
      // Pas de SW en dev local — silencieux
    });
  }
});

/* ──────────────────────────────────────────
   14. ALERTES — Popover du header
────────────────────────────────────────── */

function toggleAlerts() {
  const popover = document.getElementById('alerts-popover');
  if (popover) popover.classList.toggle('show');
}

// Fermer le popover si on clique ailleurs
document.addEventListener('click', e => {
  const popover = document.getElementById('alerts-popover');
  if (!popover || !popover.classList.contains('show')) return;
  if (e.target.closest('.alert-btn') || e.target.closest('.alerts-popover')) return;
  popover.classList.remove('show');
});


/* ──────────────────────────────────────────
   15. PARAMÈTRES — Export & suppression locale
────────────────────────────────────────── */

function exportData() {
  const B = window.PNDABackend;
  const data = {
    ferme: B ? B.ferme() : null,
    exportedAt: new Date().toISOString()
  };
  if (B) B.TABLES_DONNEES.forEach(t => { data[t] = B.lister(t); });
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `pnda-cultura-export-${Date.now()}.json`;
  a.click();
  URL.revokeObjectURL(url);
  showToast('Export téléchargé ✓');
}

/**
 * Efface la copie locale. Refusé si des saisies attendent d'être envoyées
 * (elles seraient perdues). Les données du serveur ne sont pas touchées.
 */
function clearData() {
  const B = window.PNDABackend;
  if (B && (B.enAttente() > 0 || B.erreursSaisies().length > 0)) {
    showToast('Des saisies ne sont pas encore sur le serveur : effacement refusé', 'error');
    return;
  }
  if (!confirm('Effacer la copie locale ? Les saisies synchronisées restent sur le serveur et reviendront à la prochaine synchronisation.')) return;
  const cles = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k && (k.startsWith('pnda_cache_') || k.startsWith('pnda_curseur_'))) cles.push(k);
  }
  cles.forEach(k => localStorage.removeItem(k));
  rafraichirTout();
  showToast('Copie locale effacée');
  if (B) B.synchroniser();
}


/* ──────────────────────────────────────────
   16. EXPORTS (pour tests éventuels)
────────────────────────────────────────── */

if (typeof window !== 'undefined') {
  window.PNDA = {
    icon, formatFC, formatNumber, todayFR, escapeHTML,
    goTo, switchTab, toggleTask,
    calcLoan,
    askAI, closeAI, formatAIResponse,
    submitLogin, submitSignup, submitFerme, captureFermeGPS, logout, syncNow, loadSettings,
    saveJournalEntry, saveSale, saveHarvest, saveCalendarEvent, saveTask,
    renderJournal, renderSales, renderHarvests, renderCalendarEvents, renderTasks, rafraichirTout,
    askAIContexte, chargerMeteo, chargerMarche, savePrix, enregistrerGPSFerme, collecterAlertes,
    ouvrirFormParcelle, saveParcelle, ouvrirParcelle, archiverParcelle, surfaceHa, contourSeCroise,
    showToast, animateCards,
    toggleAlerts, exportData, clearData
  };
}
