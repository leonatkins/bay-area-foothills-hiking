import * as T from 'three';

const DEG = Math.PI / 180;

export function dayOfYear(date: Date = new Date()): number {
  const start = Date.UTC(date.getUTCFullYear(), 0, 0);
  const now = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
  return Math.max(1, Math.min(366, Math.floor((now - start) / 86400000)));
}

export function daysSinceJ2000(date: Date = new Date()): number {
  return date.getTime() / 86400000 - 10957.5;
}

/** Approximate US Pacific DST offset in degrees (-120° PST, -105° PDT). */
function pacificMeridianDeg(doy: number): number {
  return doy >= 70 && doy <= 307 ? -105 : -120;
}

/**
 * Solar position in canonical Three.js ENU coordinates:
 * +X = East, +Y = Up, -Z = North (+Z = South).
 */
export function computeSolarPosition(
  latDeg: number,
  lonDeg: number,
  doy: number,
  pacificHours: number
): { elevationRad: number; azimuthRad: number; dir: T.Vector3 } {
  const g = ((2 * Math.PI) / 365.25) * (doy - 1 + (pacificHours - 12) / 24);
  const decl =
    0.006918 -
    0.399912 * Math.cos(g) +
    0.070257 * Math.sin(g) -
    0.006758 * Math.cos(2 * g) +
    0.000907 * Math.sin(2 * g) -
    0.002697 * Math.cos(3 * g) +
    0.00148 * Math.sin(3 * g);
  const eqTimeMin =
    229.18 *
    (0.000075 +
      0.001868 * Math.cos(g) -
      0.032077 * Math.sin(g) -
      0.014615 * Math.cos(2 * g) -
      0.040849 * Math.sin(2 * g));

  const meridian = pacificMeridianDeg(doy);
  const solarTimeMin = pacificHours * 60 + eqTimeMin + 4 * (lonDeg - meridian);
  const ha = (solarTimeMin / 4 - 180) * DEG;
  const lat = latDeg * DEG;

  const sinEl = T.MathUtils.clamp(
    Math.sin(lat) * Math.sin(decl) + Math.cos(lat) * Math.cos(decl) * Math.cos(ha),
    -1,
    1
  );
  const elevationRad = Math.asin(sinEl);
  const cosEl = Math.max(1e-5, Math.cos(elevationRad));
  const sinAz = (-Math.cos(decl) * Math.sin(ha)) / cosEl;
  const cosAz = (Math.sin(decl) - Math.sin(lat) * sinEl) / (Math.cos(lat) * cosEl);
  const azimuthRad = Math.atan2(sinAz, cosAz); // 0 = North, PI/2 = East, PI = South, -PI/2 = West

  const dir = new T.Vector3(
    Math.cos(elevationRad) * Math.sin(azimuthRad),
    sinEl,
    -Math.cos(elevationRad) * Math.cos(azimuthRad)
  ).normalize();

  return { elevationRad, azimuthRad, dir };
}

export function findSolarNoonDecimalHours(_latDeg: number, lonDeg: number, doy: number): number {
  const g = ((2 * Math.PI) / 365.25) * (doy - 1);
  const eqTimeMin =
    229.18 *
    (0.000075 +
      0.001868 * Math.cos(g) -
      0.032077 * Math.sin(g) -
      0.014615 * Math.cos(2 * g) -
      0.040849 * Math.sin(2 * g));
  const meridian = pacificMeridianDeg(doy);
  return (720 - eqTimeMin - 4 * (lonDeg - meridian)) / 60;
}

/**
 * Binary-search for exact solar elevation (default 7.5° golden hour).
 * Searches afternoon ([solarNoon, 21.5]) by default, or morning ([4.5, solarNoon]) when `morning === true`.
 */
export function findGoldenHourDecimalHours(
  latDeg: number,
  lonDeg: number,
  doy: number,
  targetElevDeg = 7.5,
  morning = false
): number {
  const target = targetElevDeg * DEG;
  const noon = findSolarNoonDecimalHours(latDeg, lonDeg, doy);
  if (morning) {
    let lo = 4.5;
    let hi = noon;
    for (let i = 0; i < 24; i++) {
      const mid = 0.5 * (lo + hi);
      const { elevationRad } = computeSolarPosition(latDeg, lonDeg, doy, mid);
      if (elevationRad < target) lo = mid;
      else hi = mid;
    }
    return 0.5 * (lo + hi);
  }
  let lo = noon;
  let hi = 21.5;
  for (let i = 0; i < 24; i++) {
    const mid = 0.5 * (lo + hi);
    const { elevationRad } = computeSolarPosition(latDeg, lonDeg, doy, mid);
    if (elevationRad > target) lo = mid;
    else hi = mid;
  }
  return 0.5 * (lo + hi);
}

/** Low-precision geocentric lunar ephemeris (accurate ~1-2° for sky placement & phase). */
export function computeLunarPosition(
  latDeg: number,
  lonDeg: number,
  doy: number,
  pacificHours: number,
  j2000Days: number
): { elevationRad: number; azimuthRad: number; dir: T.Vector3; phaseFrac: number } {
  const d = j2000Days;
  const L = (218.316 + 13.176396 * d) * DEG;
  const M = (134.963 + 13.064993 * d) * DEG;
  const F = (93.272 + 13.22935 * d) * DEG;

  const lonEcl = L + 6.289 * DEG * Math.sin(M);
  const latEcl = 5.128 * DEG * Math.sin(F);
  const obl = 23.4397 * DEG;

  const ra = Math.atan2(
    Math.sin(lonEcl) * Math.cos(obl) - Math.tan(latEcl) * Math.sin(obl),
    Math.cos(lonEcl)
  );
  const dec = Math.asin(
    Math.sin(latEcl) * Math.cos(obl) + Math.cos(latEcl) * Math.sin(obl) * Math.sin(lonEcl)
  );

  const lst = computeLocalSiderealRad(lonDeg, d);
  const ha = lst - ra;
  const lat = latDeg * DEG;

  const sinEl = T.MathUtils.clamp(
    Math.sin(lat) * Math.sin(dec) + Math.cos(lat) * Math.cos(dec) * Math.cos(ha),
    -1,
    1
  );
  const elevationRad = Math.asin(sinEl);
  const cosEl = Math.max(1e-5, Math.cos(elevationRad));
  const sinAz = (-Math.cos(dec) * Math.sin(ha)) / cosEl;
  const cosAz = (Math.sin(dec) - Math.sin(lat) * sinEl) / (Math.cos(lat) * cosEl);
  const azimuthRad = Math.atan2(sinAz, cosAz);

  const dir = new T.Vector3(
    Math.cos(elevationRad) * Math.sin(azimuthRad),
    sinEl,
    -Math.cos(elevationRad) * Math.cos(azimuthRad)
  ).normalize();

  // Synodic phase fraction: 0 = New Moon, 0.5 = Full Moon, 1 = next New Moon
  const sunPos = computeSolarPosition(latDeg, lonDeg, doy, pacificHours);
  const elongation = Math.acos(T.MathUtils.clamp(dir.dot(sunPos.dir), -1, 1));
  const phaseFrac = 0.5 - 0.5 * Math.cos(elongation);
  return { elevationRad, azimuthRad, dir, phaseFrac };
}

export function computeLocalSiderealRad(lonDeg: number, j2000Days: number): number {
  const gmstDeg = (280.46061837 + 360.98564736629 * j2000Days) % 360;
  return (((gmstDeg + lonDeg) % 360) + 360) % 360 * DEG;
}

/** Real J2000 Northern Hemisphere & visible bright star catalog: [raHours, decDeg, mag, bv] */
export const BRIGHT_STARS: readonly [number, number, number, number][] = [
  // Pole & Ursa Minor
  [2.53, 89.26, 1.98, 0.60],   // Polaris
  [14.85, 74.16, 2.08, 1.47],  // Kochab
  [15.35, 71.83, 3.05, 0.05],  // Pherkad
  [16.77, 82.04, 4.23, 1.56],  // Epsilon UMi
  // Ursa Major (Big Dipper)
  [11.06, 61.75, 1.79, 1.07],  // Dubhe
  [11.03, 56.38, 2.37, -0.02], // Merak
  [11.90, 53.69, 2.44, 0.00],  // Phecda
  [12.26, 57.03, 3.31, 0.08],  // Megrez
  [12.90, 55.96, 1.77, -0.02], // Alioth
  [13.40, 54.93, 2.27, 0.13],  // Mizar
  [13.79, 49.31, 1.86, -0.19], // Alkaid
  // Cassiopeia
  [0.15, 59.15, 2.27, 0.34],   // Caph
  [0.68, 56.54, 2.23, 1.17],   // Schedar
  [0.95, 60.72, 2.47, -0.15],  // Gamma Cas
  [1.43, 60.24, 2.68, 0.13],   // Ruchbah
  [1.91, 63.67, 3.38, -0.13],  // Segin
  // Orion
  [5.92, 7.41, 0.50, 1.85],    // Betelgeuse
  [5.24, -8.20, 0.13, -0.03],  // Rigel
  [5.42, 6.35, 1.64, -0.22],   // Bellatrix
  [5.60, -1.20, 2.23, -0.18],  // Mintaka
  [5.60, -1.94, 1.69, -0.19],  // Alnilam
  [5.68, -1.94, 1.77, -0.21],  // Alnitak
  [5.80, -9.67, 2.06, -0.18],  // Saiph
  // Canis Major / Minor
  [6.75, -16.72, -1.46, 0.00], // Sirius
  [6.38, -17.96, 1.98, -0.24], // Mirzam
  [6.98, -28.97, 1.50, -0.21], // Adhara
  [7.14, -26.39, 1.84, 0.67],  // Wezen
  [7.66, 5.22, 0.34, 0.42],    // Procyon
  [7.45, 8.29, 2.89, -0.09],   // Gomeisa
  // Taurus & Pleiades
  [4.60, 16.51, 0.85, 1.54],   // Aldebaran
  [5.44, 28.61, 1.65, -0.13],  // Elnath
  [3.79, 24.11, 2.87, -0.09],  // Alcyone
  [3.75, 24.05, 3.70, -0.11],  // Electra
  [3.82, 24.04, 3.62, -0.09],  // Atlas
  [4.48, 15.87, 3.53, 0.99],   // Hyadum I
  // Auriga & Perseus
  [5.28, 46.00, 0.08, 0.80],   // Capella
  [5.99, 44.95, 1.90, 0.03],   // Menkalinan
  [5.99, 37.21, 2.62, -0.08],  // Mahasim
  [3.41, 49.86, 1.80, 0.48],   // Mirfak
  [3.14, 40.96, 2.12, -0.05],  // Algol
  [3.72, 47.79, 3.01, -0.12],  // Delta Per
  [3.96, 40.01, 2.88, -0.18],  // Epsilon Per
  // Gemini
  [7.58, 31.89, 1.58, 0.03],   // Castor
  [7.76, 28.03, 1.14, 1.00],   // Pollux
  [6.63, 16.40, 1.93, 0.00],   // Alhena
  [6.38, 22.51, 2.88, 1.60],   // Tejat
  [7.07, 20.57, 3.79, 1.00],   // Mekbuda
  // Leo
  [10.14, 11.97, 1.35, -0.11], // Regulus
  [10.33, 19.84, 2.08, 1.14],  // Algieba
  [11.24, 20.52, 2.56, 0.12],  // Zosma
  [11.82, 14.57, 2.14, 0.09],  // Denebola
  [9.76, 23.77, 2.98, 0.80],   // Rasalas
  // Boötes, Virgo & Scorpius
  [14.26, 19.18, -0.05, 1.23], // Arcturus
  [14.75, 27.07, 2.37, 0.97],  // Izar
  [13.91, 18.40, 2.68, 0.58],  // Muphrid
  [13.42, -11.16, 0.97, -0.23],// Spica
  [12.69, -1.45, 2.74, 0.36],  // Porrima
  [16.49, -26.43, 0.96, 1.83], // Antares
  [17.56, -37.10, 1.62, -0.22],// Shaula
  [16.01, -22.62, 2.32, -0.12],// Dschubba
  [15.98, -26.11, 2.62, -0.07],// Graffias
  // Summer Triangle: Lyra, Cygnus, Aquila
  [18.62, 38.78, 0.03, 0.00],  // Vega
  [20.69, 45.28, 1.25, 0.09],  // Deneb
  [20.37, 40.26, 2.20, 1.52],  // Sadr
  [20.77, 33.97, 2.46, 1.03],  // Gienah Cyg
  [19.75, 45.13, 2.87, 0.03],  // Fawaris
  [19.51, 27.96, 3.08, 1.13],  // Albireo
  [19.85, 8.87, 0.77, 0.22],   // Altair
  [19.77, 10.61, 2.72, 1.52],  // Tarazed
  [19.92, 6.41, 3.71, 0.32],   // Alshain
  // Pegasus & Andromeda & Piscis Austrinus
  [23.08, 15.21, 2.49, -0.04], // Markab
  [23.06, 28.08, 2.42, 1.67],  // Scheat
  [0.22, 15.18, 2.83, -0.23],  // Algenib
  [0.14, 29.09, 2.06, -0.11],  // Alpheratz
  [1.16, 35.62, 2.06, 1.58],   // Mirach
  [2.07, 42.33, 2.26, 1.37],   // Almach
  [21.74, 9.88, 2.39, 1.53],   // Enif
  [22.96, -29.62, 1.16, 0.09], // Fomalhaut
  // Draco, Hercules, Corona Borealis, Ophiuchus, Aries, Sagittarius
  [17.94, 51.49, 2.23, 1.52],  // Eltanin
  [17.51, 52.30, 2.79, 1.00],  // Rastaban
  [15.58, 26.71, 2.23, -0.02], // Alphecca
  [17.58, 12.56, 2.07, 0.15],  // Rasalhague
  [2.12, 23.46, 2.00, 1.15],   // Hamal
  [1.91, 20.81, 2.64, 0.13],   // Sheratan
  [18.40, -34.38, 1.85, -0.03],// Kaus Australis
  [18.92, -26.30, 2.02, -0.22],// Nunki
  [16.69, 31.60, 2.81, 0.65],  // Kornephoros
  [17.24, 14.39, 3.14, 1.44],  // Rasalgethi
  [14.07, 64.38, 3.65, 0.05],  // Thuban
];

function bvToRgb(bv: number): [number, number, number] {
  if (bv < -0.1) return [0.74, 0.85, 1.0];
  if (bv < 0.2) return [0.92, 0.95, 1.0];
  if (bv < 0.55) return [1.0, 0.98, 0.92];
  if (bv < 1.0) return [1.0, 0.90, 0.72];
  return [1.0, 0.76, 0.54];
}

/**
 * Builds an equatorial-frame starfield geometry (+Y = North Celestial Pole,
 * +X = RA 0h vernal equinox, -Z = RA 6h). Rotate around X by (90° - lat)
 * and around local Y by -LST so Polaris sits fixed due North at altitude=lat!
 */
export function buildRealStarfieldGeometry(radius: number): T.BufferGeometry {
  const n = BRIGHT_STARS.length;
  const pos = new Float32Array(n * 3);
  const col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const [raH, decDeg, mag, bv] = BRIGHT_STARS[i];
    const ra = raH * 15 * DEG;
    const dec = decDeg * DEG;
    const cd = Math.cos(dec);
    // Equatorial Cartesian: RA=0 at +X, RA=6h at -Z, Dec=+90 at +Y
    pos[i * 3] = radius * cd * Math.cos(ra);
    pos[i * 3 + 1] = radius * Math.sin(dec);
    pos[i * 3 + 2] = -radius * cd * Math.sin(ra);

    const lum = T.MathUtils.clamp(Math.pow(10, -0.22 * (mag - 0.5)), 0.22, 1.0);
    const [r, g, b] = bvToRgb(bv);
    col[i * 3] = r * lum;
    col[i * 3 + 1] = g * lum;
    col[i * 3 + 2] = b * lum;
  }
  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.BufferAttribute(pos, 3));
  geo.setAttribute('color', new T.BufferAttribute(col, 3));
  return geo;
}
