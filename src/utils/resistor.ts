export type ResistorColor =
  | 'black'
  | 'brown'
  | 'red'
  | 'orange'
  | 'yellow'
  | 'green'
  | 'blue'
  | 'violet'
  | 'gray'
  | 'white'
  | 'gold'
  | 'silver';

export interface ResistorInfo {
  value: number; // in Ohms
  formattedValue: string; // e.g. "10 kΩ"
  tolerance: number; // in percentage, e.g. 5
  tempCo?: number; // in ppm/K, e.g. 100
}

export const COLOR_SPECS: Record<
  ResistorColor,
  {
    name: string;
    hex: string;
    rgb: [number, number, number];
    digit: number | null;
    multiplier: number | null;
    tolerance: number | null;
    tempCo: number | null;
  }
> = {
  black: {
    name: 'Black',
    hex: '#1e293b',
    rgb: [30, 41, 59],
    digit: 0,
    multiplier: 1,
    tolerance: null,
    tempCo: 250,
  },
  brown: {
    name: 'Brown',
    hex: '#78350f',
    rgb: [120, 53, 15],
    digit: 1,
    multiplier: 10,
    tolerance: 1,
    tempCo: 100,
  },
  red: {
    name: 'Red',
    hex: '#dc2626',
    rgb: [220, 38, 38],
    digit: 2,
    multiplier: 100,
    tolerance: 2,
    tempCo: 50,
  },
  orange: {
    name: 'Orange',
    hex: '#ea580c',
    rgb: [234, 88, 12],
    digit: 3,
    multiplier: 1000,
    tolerance: null,
    tempCo: 15,
  },
  yellow: {
    name: 'Yellow',
    hex: '#eab308',
    rgb: [234, 179, 8],
    digit: 4,
    multiplier: 10000,
    tolerance: null,
    tempCo: 25,
  },
  green: {
    name: 'Green',
    hex: '#16a34a',
    rgb: [22, 163, 74],
    digit: 5,
    multiplier: 100000,
    tolerance: 0.5,
    tempCo: 20,
  },
  blue: {
    name: 'Blue',
    hex: '#2563eb',
    rgb: [37, 99, 235],
    digit: 6,
    multiplier: 1000000,
    tolerance: 0.25,
    tempCo: 10,
  },
  violet: {
    name: 'Violet',
    hex: '#7c3aed',
    rgb: [124, 58, 237],
    digit: 7,
    multiplier: 10000000,
    tolerance: 0.1,
    tempCo: 5,
  },
  gray: {
    name: 'Gray',
    hex: '#64748b',
    rgb: [100, 116, 139],
    digit: 8,
    multiplier: 100000000,
    tolerance: 0.05,
    tempCo: 1,
  },
  white: {
    name: 'White',
    hex: '#f8fafc',
    rgb: [248, 250, 252],
    digit: 9,
    multiplier: 1000000000,
    tolerance: null,
    tempCo: null,
  },
  gold: {
    name: 'Gold',
    hex: '#d97706',
    rgb: [217, 119, 6],
    digit: null,
    multiplier: 0.1,
    tolerance: 5,
    tempCo: null,
  },
  silver: {
    name: 'Silver',
    hex: '#94a3b8',
    rgb: [148, 163, 184],
    digit: null,
    multiplier: 0.01,
    tolerance: 10,
    tempCo: null,
  },
};

// Convert RGB to Lab space
export function rgbToLab(r: number, g: number, b: number): [number, number, number] {
  // Normalize RGB values
  let nr = r / 255;
  let ng = g / 255;
  let nb = b / 255;

  // Gamma correction
  nr = nr > 0.04045 ? Math.pow((nr + 0.055) / 1.055, 2.4) : nr / 12.92;
  ng = ng > 0.04045 ? Math.pow((ng + 0.055) / 1.055, 2.4) : ng / 12.92;
  nb = nb > 0.04045 ? Math.pow((nb + 0.055) / 1.055, 2.4) : nb / 12.92;

  // Convert to XYZ space (D65 standard observer)
  const x = nr * 0.4124 + ng * 0.3576 + nb * 0.1805;
  const y = nr * 0.2126 + ng * 0.7152 + nb * 0.0722;
  const z = nr * 0.0193 + ng * 0.1192 + nb * 0.9505;

  // D65 reference white points
  const xn = 0.95047;
  const yn = 1.00000;
  const zn = 1.08883;

  const fx = x / xn > 0.008856 ? Math.pow(x / xn, 1 / 3) : 7.787 * (x / xn) + 16 / 116;
  const fy = y / yn > 0.008856 ? Math.pow(y / yn, 1 / 3) : 7.787 * (y / yn) + 16 / 116;
  const fz = z / zn > 0.008856 ? Math.pow(z / zn, 1 / 3) : 7.787 * (z / zn) + 16 / 116;

  const L = 116 * fy - 16;
  const a = 500 * (fx - fy);
  const bVal = 200 * (fy - fz);

  return [L, a, bVal];
}

// Compute CIE94 color delta (more perceptually accurate than Euclidean)
export function deltaE94(lab1: [number, number, number], lab2: [number, number, number]): number {
  const [L1, a1, b1] = lab1;
  const [L2, a2, b2] = lab2;

  const dL = L1 - L2;
  const C1 = Math.sqrt(a1 * a1 + b1 * b1);
  const C2 = Math.sqrt(a2 * a2 + b2 * b2);
  const dC = C1 - C2;

  const da = a1 - a2;
  const db = b1 - b2;
  const dH2 = da * da + db * db - dC * dC;
  const dH = dH2 > 0 ? Math.sqrt(dH2) : 0;

  const SL = 1;
  const SC = 1 + 0.045 * C1;
  const SH = 1 + 0.015 * C1;

  const vL = dL / SL;
  const vC = dC / SC;
  const vH = dH / SH;

  return Math.sqrt(vL * vL + vC * vC + vH * vH);
}

// Precompute reference Lab values for resistor colors
const REFERENCE_LABS = Object.entries(COLOR_SPECS).reduce(
  (acc, [color, spec]) => {
    acc[color as ResistorColor] = rgbToLab(...spec.rgb);
    return acc;
  },
  {} as Record<ResistorColor, [number, number, number]>
);

// Map a color to its closest resistor color spec, accounting for calibration shifts
export function matchColor(
  r: number,
  g: number,
  b: number,
  colorCorrection: { rScale: number; gScale: number; bScale: number } = {
    rScale: 1,
    gScale: 1,
    bScale: 1,
  }
): ResistorColor {
  // Apply white balance / color correction
  const cr = Math.min(255, Math.max(0, r * colorCorrection.rScale));
  const cg = Math.min(255, Math.max(0, g * colorCorrection.gScale));
  const cb = Math.min(255, Math.max(0, b * colorCorrection.bScale));

  const targetLab = rgbToLab(cr, cg, cb);

  let bestColor: ResistorColor = 'black';
  let minDistance = Infinity;

  for (const [color, refLab] of Object.entries(REFERENCE_LABS)) {
    const dist = deltaE94(targetLab, refLab);
    if (dist < minDistance) {
      minDistance = dist;
      bestColor = color as ResistorColor;
    }
  }

  return bestColor;
}

// Calculate the resistor value from an array of band colors
export function calculateResistor(bands: ResistorColor[]): ResistorInfo | null {
  const len = bands.length;
  if (len !== 4 && len !== 5 && len !== 6) return null;

  let digits: number[] = [];
  let multiplierColor: ResistorColor;
  let toleranceColor: ResistorColor;
  let tempCoColor: ResistorColor | undefined;

  if (len === 4) {
    // 4-band: Digit 1, Digit 2, Multiplier, Tolerance
    const d1 = COLOR_SPECS[bands[0]].digit;
    const d2 = COLOR_SPECS[bands[1]].digit;
    if (d1 === null || d2 === null) return null;
    digits = [d1, d2];
    multiplierColor = bands[2];
    toleranceColor = bands[3];
  } else if (len === 5) {
    // 5-band: Digit 1, Digit 2, Digit 3, Multiplier, Tolerance
    const d1 = COLOR_SPECS[bands[0]].digit;
    const d2 = COLOR_SPECS[bands[1]].digit;
    const d3 = COLOR_SPECS[bands[2]].digit;
    if (d1 === null || d2 === null || d3 === null) return null;
    digits = [d1, d2, d3];
    multiplierColor = bands[3];
    toleranceColor = bands[4];
  } else {
    // 6-band: Digit 1, Digit 2, Digit 3, Multiplier, Tolerance, TempCo
    const d1 = COLOR_SPECS[bands[0]].digit;
    const d2 = COLOR_SPECS[bands[1]].digit;
    const d3 = COLOR_SPECS[bands[2]].digit;
    if (d1 === null || d2 === null || d3 === null) return null;
    digits = [d1, d2, d3];
    multiplierColor = bands[3];
    toleranceColor = bands[4];
    tempCoColor = bands[5];
  }

  const multiplierVal = COLOR_SPECS[multiplierColor].multiplier;
  const toleranceVal = COLOR_SPECS[toleranceColor].tolerance;

  if (multiplierVal === null || toleranceVal === null) return null;

  const baseValue = digits.reduce((sum, d) => sum * 10 + d, 0);
  const value = baseValue * multiplierVal;

  let formattedValue = '';
  if (value >= 1e9) {
    formattedValue = `${parseFloat((value / 1e9).toFixed(2))} GΩ`;
  } else if (value >= 1e6) {
    formattedValue = `${parseFloat((value / 1e6).toFixed(2))} MΩ`;
  } else if (value >= 1e3) {
    formattedValue = `${parseFloat((value / 1e3).toFixed(2))} kΩ`;
  } else {
    formattedValue = `${parseFloat(value.toFixed(2))} Ω`;
  }

  const result: ResistorInfo = {
    value,
    formattedValue,
    tolerance: toleranceVal,
  };

  if (tempCoColor) {
    const tempCoVal = COLOR_SPECS[tempCoColor].tempCo;
    if (tempCoVal !== null) {
      result.tempCo = tempCoVal;
    }
  }

  return result;
}

// Formats a resistance value to human readable ohms
export function formatOhms(value: number): string {
  if (value >= 1e9) return `${parseFloat((value / 1e9).toFixed(2))} GΩ`;
  if (value >= 1e6) return `${parseFloat((value / 1e6).toFixed(2))} MΩ`;
  if (value >= 1e3) return `${parseFloat((value / 1e3).toFixed(2))} kΩ`;
  return `${parseFloat(value.toFixed(2))} Ω`;
}
