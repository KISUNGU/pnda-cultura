// Tests de assets/js/donnees-externes.js (réponses simulées, sans réseau).
// Lancer : node --test tests/donnees-externes.test.mjs
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

class Stockage {
  constructor() { this.m = new Map(); }
  getItem(k) { return this.m.has(k) ? this.m.get(k) : null; }
  setItem(k, v) { this.m.set(k, String(v)); }
  removeItem(k) { this.m.delete(k); }
}

let X;
let appels;
let reponses;

const METEO = {
  elevation: 412,
  current: { time: '2026-11-28T14:00', temperature_2m: 29.5, relative_humidity_2m: 71, precipitation: 0, wind_speed_10m: 9, weather_code: 2 },
  hourly: {
    time: ['2026-11-28T13:00', '2026-11-28T14:00', '2026-11-28T15:00'],
    soil_moisture_0_to_1cm: [0.30, 0.28, 0.27],
    soil_moisture_3_to_9cm: [0.33, 0.32, 0.31],
    soil_moisture_9_to_27cm: [0.36, 0.36, 0.35]
  },
  daily: {
    time: ['2026-11-28', '2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04'],
    weather_code: [2, 63, 95, 3, 1, 0, 61],
    temperature_2m_max: [31, 29, 36, 30, 31, 32, 30],
    temperature_2m_min: [21, 21, 22, 20, 21, 21, 21],
    precipitation_sum: [0, 12.5, 42, 0, 0, 0, 3],
    precipitation_probability_max: [10, 80, 95, 20, 5, 0, 40],
    et0_fao_evapotranspiration: [4.1, 3.2, 3.0, 4.5, 4.8, 5.0, 4.0],
    wind_speed_10m_max: [12, 18, 45, 10, 9, 8, 14]
  }
};

beforeEach(() => {
  globalThis.localStorage = new Stockage();
  appels = [];
  reponses = url => {
    if (url.includes('geocoding')) {
      return { results: [
        { name: 'Bulungu', latitude: -6.02, longitude: 22.62, admin1: 'Kasaï central', admin2: 'Dibaya' },
        { name: 'Bulungu', latitude: -4.54, longitude: 18.60, admin1: 'Kwilu', admin2: 'Bulungu' }
      ] };
    }
    if (url.includes('open.er-api')) return { result: 'success', time_last_update_utc: 'Sat, 28 Nov 2026 00:02:31 +0000', rates: { CDF: 2293.155 } };
    return METEO;
  };
  globalThis.fetch = async url => {
    appels.push(url);
    const r = reponses(url);
    if (r === 'reseau') throw new TypeError('Failed to fetch');
    return new Response(JSON.stringify(r), { status: 200 });
  };
  delete require.cache[require.resolve('../assets/js/donnees-externes.js')];
  X = require('../assets/js/donnees-externes.js');
});

test('position GPS lue en EWKT et en GeoJSON', () => {
  assert.deepEqual(X.positionGPS({ position: 'SRID=4326;POINT(18.8167 -5.0412)' }), { latitude: -5.0412, longitude: 18.8167 });
  assert.deepEqual(X.positionGPS({ position: { type: 'Point', coordinates: [18.8, -5.0] } }), { latitude: -5.0, longitude: 18.8 });
  assert.equal(X.positionGPS({ position: null }), null);
});

test('GPS prioritaire : aucun géocodage', async () => {
  const lieu = await X.localiser({ id: 'f1', position: 'SRID=4326;POINT(18.8 -5.0)', localite: 'Bulungu' });
  assert.equal(lieu.source, 'gps');
  assert.equal(appels.length, 0);
});

test('sans GPS : géocodage en RDC, homonyme départagé par la province', async () => {
  const lieu = await X.localiser({ id: 'f1', localite: 'Bulungu', province: 'Kwilu' });
  assert.equal(lieu.source, 'geocodage');
  assert.equal(lieu.latitude, -4.54);
  assert.equal(lieu.incertain, false);
  assert.match(appels[0], /countryCode=CD/);
  await X.localiser({ id: 'f1', localite: 'Bulungu', province: 'Kwilu' });
  assert.equal(appels.length, 1, 'résultat gardé en cache');
});

test('province absente ou différente : lieu signalé incertain', async () => {
  const lieu = await X.localiser({ id: 'f2', localite: 'Bulungu', province: 'Kasaï Oriental' });
  assert.equal(lieu.incertain, true);
});

test('ni GPS ni localité : pas de météo', async () => {
  assert.equal(await X.meteo({ id: 'f3', nom: 'F' }), null);
});

test('analyse : cumul pluie, ET0, bilan, sol, alertes selon les seuils', async () => {
  const m = await X.meteo({ id: 'f1', position: 'SRID=4326;POINT(18.8 -5.0)' });
  const a = m.analyse;
  assert.equal(a.pluie7j, 57.5);
  assert.equal(a.et07j, 28.6);
  assert.equal(a.bilan7j, 28.9);
  assert.equal(a.sol.surface, 0.28, 'humidité du sol à l\'heure courante');
  assert.equal(a.jours.length, 7);
  const types = a.alertes.map(x => x.type).sort();
  assert.deepEqual(types, ['chaleur', 'pluie', 'vent']);
  assert.ok(appels[0].includes('et0_fao_evapotranspiration') && appels[0].includes('soil_moisture_0_to_1cm'));
});

test('déficit hydrique signalé quand l\'évaporation dépasse la pluie', () => {
  const sec = structuredClone(METEO);
  sec.daily.precipitation_sum = [0, 0, 0, 0, 0, 0, 0];
  const a = X.analyser(sec);
  assert.ok(a.bilan7j < 0);
  assert.ok(a.alertes.some(x => x.type === 'deficit'));
});

test('hors ligne : dernière météo connue, marquée périmée', async () => {
  const f = { id: 'f1', position: 'SRID=4326;POINT(18.8 -5.0)' };
  await X.meteo(f);
  reponses = () => 'reseau';
  const m = await X.meteo(f, { forcer: true });
  assert.equal(m.perime, true);
  assert.equal(m.analyse.pluie7j, 57.5);
});

test('hors ligne sans cache : erreur remontée', async () => {
  reponses = () => 'reseau';
  await assert.rejects(() => X.meteo({ id: 'f9', position: 'SRID=4326;POINT(18.8 -5.0)' }), { reseau: true });
});

test('taux de change USD→CDF avec source indicative et cache', async () => {
  const t = await X.tauxChange();
  assert.equal(t.cdfParUsd, 2293.155);
  assert.match(t.source, /indicatif/);
  await X.tauxChange();
  assert.equal(appels.length, 1);
});

test('codes météo traduits', () => {
  assert.equal(X.decrireCode(0).texte, 'Ensoleillé');
  assert.equal(X.decrireCode(95).icone, 'thunderstorm');
  assert.equal(X.decrireCode(63).texte, 'Pluie');
});
