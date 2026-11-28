/* ============================================
   PNDA-Cultura — Données externes (sans clé API)
   --------------------------------------------
   * Météo, humidité du sol, évapotranspiration (ET0) : Open-Meteo
     https://open-meteo.com — gratuit pour un usage non commercial.
   * Géocodage de la localité (si la ferme n'a pas de GPS) : Open-Meteo Geocoding.
   * Taux de change USD → CDF : ExchangeRate-API (open.er-api.com),
     taux INDICATIF, non officiel (pas celui de la Banque Centrale du Congo).

   Chaque résultat est gardé sur le téléphone : hors ligne, la dernière
   valeur connue s'affiche avec sa date.

   API exposée : window.PNDAExterne
   ============================================ */

(function (global) {
  'use strict';

  /*
   * SEUILS D'ALERTE — HYPOTHÈSES À VALIDER (aucune règle PNDA documentée).
   * Modifiables ici sans toucher au reste du code.
   */
  const SEUILS = {
    pluieForteMm: 30,   // pluie journalière ≥ 30 mm → risque d'érosion / inondation
    chaleurC: 35,       // température max ≥ 35 °C → stress thermique cultures et animaux
    ventFortKmh: 40     // rafales/vent max ≥ 40 km/h → risque de verse
  };

  const DUREES = {
    meteoMs: 60 * 60 * 1000,      // 1 h
    changeMs: 12 * 60 * 60 * 1000 // 12 h
  };

  const URL_METEO = 'https://api.open-meteo.com/v1/forecast';
  const URL_GEO = 'https://geocoding-api.open-meteo.com/v1/search';
  const URL_CHANGE = 'https://open.er-api.com/v6/latest/USD';

  /* ── Outils ──────────────────────────────────────────────────────── */
  function lire(cle) {
    try { const v = global.localStorage.getItem(cle); return v ? JSON.parse(v) : null; } catch { return null; }
  }
  function ecrire(cle, valeur) {
    try { global.localStorage.setItem(cle, JSON.stringify(valeur)); } catch { /* stockage plein : pas bloquant */ }
  }
  function normaliser(texte) {
    return String(texte || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
  }
  async function getJSON(url) {
    let r;
    try { r = await global.fetch(url); } catch (e) { const err = new Error('Pas de connexion'); err.reseau = true; throw err; }
    const d = await r.json().catch(() => null);
    if (!r.ok || !d || d.error) {
      const err = new Error((d && (d.reason || d['error-type'])) || `Erreur ${r.status}`);
      err.status = r.status;
      throw err;
    }
    return d;
  }

  /* ── Position de la ferme ────────────────────────────────────────── */

  /** Lit la position GPS de la ferme, quel que soit son format. */
  function positionGPS(ferme) {
    const p = ferme && ferme.position;
    if (!p) return null;
    // Format GeoJSON renvoyé par le serveur : { type: 'Point', coordinates: [lon, lat] }
    if (typeof p === 'object' && Array.isArray(p.coordinates)) {
      return { latitude: Number(p.coordinates[1]), longitude: Number(p.coordinates[0]) };
    }
    if (typeof p === 'string') {
      // Format EWKT local : SRID=4326;POINT(lon lat)
      const m = p.match(/POINT\s*\(\s*(-?[\d.]+)\s+(-?[\d.]+)\s*\)/i);
      if (m) return { latitude: Number(m[2]), longitude: Number(m[1]) };
      try { return positionGPS({ position: JSON.parse(p) }); } catch { return null; }
    }
    return null;
  }

  /**
   * Point à utiliser pour la météo : GPS de la ferme, sinon localité ou
   * territoire géocodé en RDC (en préférant la province de la ferme).
   */
  async function localiser(ferme) {
    const gps = positionGPS(ferme);
    if (gps && Number.isFinite(gps.latitude) && Number.isFinite(gps.longitude)) {
      return { ...gps, source: 'gps', libelle: 'Position GPS de la ferme' };
    }
    const noms = [ferme && ferme.localite, ferme && ferme.territoire].filter(Boolean);
    if (!noms.length) return null;

    const cle = `pnda_geo_${ferme.id}_${normaliser(noms.join('|'))}_${normaliser(ferme.province)}`;
    const enCache = lire(cle);
    if (enCache) return enCache;

    for (const nom of noms) {
      const d = await getJSON(`${URL_GEO}?name=${encodeURIComponent(nom)}&count=10&language=fr&countryCode=CD`);
      const resultats = d.results || [];
      if (!resultats.length) continue;
      const province = normaliser(ferme.province);
      const choisi = (province && resultats.find(r => normaliser(r.admin1) === province)) || resultats[0];
      const lieu = {
        latitude: choisi.latitude,
        longitude: choisi.longitude,
        source: 'geocodage',
        libelle: [choisi.name, choisi.admin2 !== choisi.name ? choisi.admin2 : null, choisi.admin1].filter(Boolean).join(', '),
        incertain: !province || normaliser(choisi.admin1) !== province
      };
      ecrire(cle, lieu);
      return lieu;
    }
    return null;
  }

  /* ── Météo ───────────────────────────────────────────────────────── */

  function urlMeteo(lat, lon) {
    const p = new URLSearchParams({
      latitude: lat.toFixed(4),
      longitude: lon.toFixed(4),
      current: 'temperature_2m,relative_humidity_2m,precipitation,wind_speed_10m,weather_code',
      daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max,et0_fao_evapotranspiration,wind_speed_10m_max',
      hourly: 'soil_moisture_0_to_1cm,soil_moisture_3_to_9cm,soil_moisture_9_to_27cm',
      timezone: 'auto',
      forecast_days: '7'
    });
    return `${URL_METEO}?${p}`;
  }

  /**
   * Météo de la ferme. Renvoie { lieu, analyse, le, perime } ou null si
   * la ferme n'a ni GPS ni localité connue. Hors ligne : dernière valeur connue.
   */
  async function meteo(ferme, { forcer = false } = {}) {
    if (!ferme) return null;
    const cle = `pnda_meteo_${ferme.id}`;
    const enCache = lire(cle);
    if (!forcer && enCache && Date.now() - Date.parse(enCache.le) < DUREES.meteoMs) {
      return { ...enCache, analyse: analyser(enCache.brut), perime: false };
    }
    try {
      const lieu = await localiser(ferme);
      if (!lieu) return null;
      const brut = await getJSON(urlMeteo(lieu.latitude, lieu.longitude));
      const r = { lieu, brut, le: new Date().toISOString() };
      ecrire(cle, r);
      return { ...r, analyse: analyser(brut), perime: false };
    } catch (e) {
      if (enCache) return { ...enCache, analyse: analyser(enCache.brut), perime: true, erreur: e.message };
      throw e;
    }
  }

  const somme = t => t.reduce((a, b) => a + (Number(b) || 0), 0);
  const arrondi = (v, n = 1) => (v == null || Number.isNaN(v) ? null : Math.round(v * 10 ** n) / 10 ** n);

  /** Transforme la réponse Open-Meteo en données prêtes à afficher. */
  function analyser(brut) {
    const d = brut.daily || {};
    const jours = (d.time || []).map((date, i) => ({
      date,
      code: d.weather_code?.[i],
      tmax: d.temperature_2m_max?.[i],
      tmin: d.temperature_2m_min?.[i],
      pluie: d.precipitation_sum?.[i] ?? 0,
      probaPluie: d.precipitation_probability_max?.[i],
      et0: d.et0_fao_evapotranspiration?.[i],
      ventMax: d.wind_speed_10m_max?.[i]
    }));

    // Humidité du sol à l'heure courante (m³ d'eau par m³ de sol).
    const h = brut.hourly || {};
    const heure = (brut.current?.time || '').slice(0, 13);
    let idx = (h.time || []).findIndex(t => t.slice(0, 13) === heure);
    if (idx < 0) idx = 0;
    const sol = {
      surface: h.soil_moisture_0_to_1cm?.[idx],
      cm3a9: h.soil_moisture_3_to_9cm?.[idx],
      cm9a27: h.soil_moisture_9_to_27cm?.[idx]
    };

    const pluie7j = arrondi(somme(jours.map(j => j.pluie)));
    const et07j = arrondi(somme(jours.map(j => j.et0)));
    const bilan7j = pluie7j != null && et07j != null ? arrondi(pluie7j - et07j) : null;

    const alertes = [];
    for (const j of jours) {
      if (j.pluie >= SEUILS.pluieForteMm) alertes.push({ type: 'pluie', niveau: 'danger', date: j.date, valeur: j.pluie, texte: `Forte pluie prévue (${arrondi(j.pluie)} mm)` });
      if (j.tmax >= SEUILS.chaleurC) alertes.push({ type: 'chaleur', niveau: 'warn', date: j.date, valeur: j.tmax, texte: `Forte chaleur (${arrondi(j.tmax)} °C)` });
      if (j.ventMax >= SEUILS.ventFortKmh) alertes.push({ type: 'vent', niveau: 'warn', date: j.date, valeur: j.ventMax, texte: `Vent fort (${Math.round(j.ventMax)} km/h)` });
    }
    if (bilan7j != null && bilan7j < 0) {
      alertes.push({ type: 'deficit', niveau: 'info', date: jours[0]?.date, valeur: bilan7j,
        texte: `Déficit hydrique sur 7 jours (${bilan7j} mm) : la pluie prévue ne couvre pas l'évaporation` });
    }

    return {
      actuel: brut.current ? {
        temperature: brut.current.temperature_2m,
        humidite: brut.current.relative_humidity_2m,
        pluie: brut.current.precipitation,
        vent: brut.current.wind_speed_10m,
        code: brut.current.weather_code
      } : null,
      jours, sol, pluie7j, et07j, bilan7j, alertes,
      altitude: brut.elevation
    };
  }

  /** Code météo OMM → libellé français et icône Material Symbols. */
  function decrireCode(code) {
    const c = Number(code);
    if (c === 0) return { texte: 'Ensoleillé', icone: 'sunny' };
    if (c <= 2) return { texte: 'Peu nuageux', icone: 'partly_cloudy_day' };
    if (c === 3) return { texte: 'Couvert', icone: 'cloud' };
    if (c === 45 || c === 48) return { texte: 'Brouillard', icone: 'foggy' };
    if (c >= 51 && c <= 57) return { texte: 'Bruine', icone: 'rainy_light' };
    if (c >= 61 && c <= 67) return { texte: c >= 65 ? 'Forte pluie' : 'Pluie', icone: c >= 65 ? 'rainy_heavy' : 'rainy' };
    if (c >= 80 && c <= 82) return { texte: c === 82 ? 'Averses violentes' : 'Averses', icone: 'rainy' };
    if (c >= 95) return { texte: 'Orage', icone: 'thunderstorm' };
    if (c >= 71 && c <= 86) return { texte: 'Précipitations', icone: 'weather_mix' };
    return { texte: 'Inconnu', icone: 'help' };
  }

  /* ── Taux de change ──────────────────────────────────────────────── */

  /** { cdfParUsd, maj, source, perime } — taux indicatif, non officiel. */
  async function tauxChange({ forcer = false } = {}) {
    const cle = 'pnda_change_usd_cdf';
    const enCache = lire(cle);
    if (!forcer && enCache && Date.now() - Date.parse(enCache.le) < DUREES.changeMs) return { ...enCache, perime: false };
    try {
      const d = await getJSON(URL_CHANGE);
      const taux = d.rates && Number(d.rates.CDF);
      if (!(taux > 0)) throw new Error('Taux CDF absent de la réponse');
      const r = {
        cdfParUsd: taux,
        maj: d.time_last_update_utc || null,
        source: 'ExchangeRate-API (open.er-api.com) — taux indicatif, non officiel',
        le: new Date().toISOString()
      };
      ecrire(cle, r);
      return { ...r, perime: false };
    } catch (e) {
      if (enCache) return { ...enCache, perime: true, erreur: e.message };
      throw e;
    }
  }

  const PNDAExterne = { SEUILS, positionGPS, localiser, meteo, analyser, decrireCode, tauxChange };
  global.PNDAExterne = PNDAExterne;
  if (typeof module !== 'undefined' && module.exports) module.exports = PNDAExterne;
})(typeof window !== 'undefined' ? window : globalThis);
