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
  const nom = document.getElementById('home-user-name');
  if (nom && p && p.nom_complet) nom.textContent = p.nom_complet.split(/\s+/)[0];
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
  renderHarvests();
  renderCalendarEvents();
  renderJournal();
  renderSales();
  renderTasks();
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
    lieu: val('journal-location') || null,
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
    lieu_stockage: val('harvest-location') || null,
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
    lieu: val('calendar-event-location') || null,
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

    if (PNDABackend.session()) demarrerSession();
    else goTo('s-auth');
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
    showToast, animateCards,
    toggleAlerts, exportData, clearData
  };
}
