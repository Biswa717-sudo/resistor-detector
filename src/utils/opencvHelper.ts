import type { ResistorColor } from './resistor';
import { matchColor } from './resistor';

// Declare cv on window scope for TypeScript
declare global {
  interface Window {
    cv: any;
    Module: any;
  }
}

export interface DetectedBand {
  x: number; // Center x coordinate in cropped image (percentage 0 to 100)
  color: ResistorColor;
  rgb: [number, number, number];
}

export interface AnalysisResult {
  rotatedImage: string; // Base64 data URL of processed/rotated resistor image
  bands: DetectedBand[];
  bodyColorRGB: [number, number, number];
  colorCorrection: { rScale: number; gScale: number; bScale: number };
}

// Check if OpenCV is loaded
export function isOpenCVLoaded(): boolean {
  return !!(window.cv && window.cv.Mat);
}

// Wait for OpenCV to load
export function waitForOpenCV(): Promise<void> {
  return new Promise((resolve) => {
    if (isOpenCVLoaded()) {
      resolve();
      return;
    }
    const interval = setInterval(() => {
      if (isOpenCVLoaded()) {
        clearInterval(interval);
        resolve();
      }
    }, 100);
  });
}

// Process resistor image: rotate to horizontal, apply CLAHE, white balance, detect bands
export async function processResistorImage(
  imageSrc: HTMLImageElement | HTMLCanvasElement,
  bandCount: number
): Promise<AnalysisResult> {
  await waitForOpenCV();
  const cv = window.cv;

  // 1. Load image into Mat
  let src = cv.imread(imageSrc);
  let dst = new cv.Mat();
  let gray = new cv.Mat();
  let bilateral = new cv.Mat();

  // 2. Preprocessing to handle HAZINESS and noise: Bilateral filter
  // It reduces noise while preserving sharp boundaries (color bands)
  cv.cvtColor(src, gray, cv.COLOR_RGBA2GRAY);
  cv.bilateralFilter(src, bilateral, 9, 75, 75, cv.BORDER_DEFAULT);

  // 3. Handle LIGHTING / COLOR DISBALANCE: CLAHE on Lightness channel
  let lab = new cv.Mat();
  let rgb = new cv.Mat();
  cv.cvtColor(bilateral, rgb, cv.COLOR_RGBA2RGB);
  cv.cvtColor(rgb, lab, cv.COLOR_RGB2Lab);

  let channels = new cv.MatVector();
  cv.split(lab, channels);
  let clahe = new cv.CLAHE(2.5, new cv.Size(8, 8));
  clahe.apply(channels.get(0), channels.get(0));
  cv.merge(channels, lab);
  cv.cvtColor(lab, rgb, cv.COLOR_Lab2RGB);

  // 4. White Balance Correction (Gray World / White Point Normalization)
  // We find the brightest pixel in the image to normalize white balance
  let rScale = 1.0;
  let gScale = 1.0;
  let bScale = 1.0;

  // Let's compute white balance scales based on the brightest 1% of pixels
  // This helps correct color casts under yellow or blue ambient light.
  let srcData = rgb.data;
  let maxR = 0, maxG = 0, maxB = 0;
  for (let i = 0; i < srcData.length; i += 3) {
    if (srcData[i] > maxR) maxR = srcData[i];
    if (srcData[i+1] > maxG) maxG = srcData[i+1];
    if (srcData[i+2] > maxB) maxB = srcData[i+2];
  }
  // Ensure we don't divide by zero and clamp scales
  if (maxR > 50 && maxG > 50 && maxB > 50) {
    const targetMax = Math.max(maxR, maxG, maxB);
    rScale = targetMax / maxR;
    gScale = targetMax / maxG;
    bScale = targetMax / maxB;
  }

  const colorCorrection = { rScale, gScale, bScale };

  // 5. ORIENTATION DETECTION: Rotate image so resistor is perfectly horizontal
  // We search for the longest contour (resistor body) and fit a minimum area rectangle.
  let thresh = new cv.Mat();
  cv.threshold(gray, thresh, 0, 255, cv.THRESH_BINARY_INV + cv.THRESH_OTSU);

  let contours = new cv.MatVector();
  let hierarchy = new cv.Mat();
  cv.findContours(thresh, contours, hierarchy, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE);

  let maxArea = 0;
  let maxContourIdx = -1;
  for (let i = 0; i < contours.size(); ++i) {
    let area = cv.contourArea(contours.get(i));
    if (area > maxArea) {
      maxArea = area;
      maxContourIdx = i;
    }
  }

  let angle = 0;
  let rotated = new cv.Mat();
  if (maxContourIdx !== -1) {
    let rect = cv.minAreaRect(contours.get(maxContourIdx));
    angle = rect.angle;
    // Normalize angle
    if (rect.size.width < rect.size.height) {
      angle = angle + 90;
    }
    // Limit rotation to reasonable bounds (arbitrary alignment helper already keeps it mostly straight)
    if (angle > 45) angle -= 90;
    if (angle < -45) angle += 90;

    // Rotate image
    let center = new cv.Point(src.cols / 2, src.rows / 2);
    let M = cv.getRotationMatrix2D(center, angle, 1);
    let dsize = new cv.Size(src.cols, src.rows);
    cv.warpAffine(rgb, rotated, M, dsize, cv.INTER_LINEAR, cv.BORDER_REPLICATE);
    M.delete();
  } else {
    rgb.copyTo(rotated);
  }

  // 6. CROP RESISTOR BODY (Middle strip)
  // We crop the middle 30% height of the rotated image where the resistor body lies.
  const cropY = Math.floor(rotated.rows * 0.35);
  const cropHeight = Math.floor(rotated.rows * 0.3);
  let rectCrop = new cv.Rect(0, cropY, rotated.cols, cropHeight);
  let cropped = rotated.roi(rectCrop);

  // 7. DETECT COLOR BANDS
  // We take the average color along each column of the cropped resistor body.
  const cols = cropped.cols;
  const rows = cropped.rows;
  let columnColors: [number, number, number][] = [];

  for (let x = 0; x < cols; x++) {
    let rSum = 0, gSum = 0, bSum = 0;
    for (let y = 0; y < rows; y++) {
      let pixel = cropped.ucharPtr(y, x);
      rSum += pixel[0];
      gSum += pixel[1];
      bSum += pixel[2];
    }
    columnColors.push([rSum / rows, gSum / rows, bSum / rows]);
  }

  // Determine the dominant body color by taking the median color of all columns
  // (since bands are narrow, the median represents the background color of the resistor).
  const sortedR = [...columnColors].map(c => c[0]).sort((a, b) => a - b);
  const sortedG = [...columnColors].map(c => c[1]).sort((a, b) => a - b);
  const sortedB = [...columnColors].map(c => c[2]).sort((a, b) => a - b);
  const medianIdx = Math.floor(cols / 2);
  const bodyColorRGB: [number, number, number] = [
    sortedR[medianIdx],
    sortedG[medianIdx],
    sortedB[medianIdx]
  ];

  // For each column, calculate color difference from the body color
  // We use simple Euclidean distance for fast profiling
  let diffProfile: number[] = [];
  for (let x = 0; x < cols; x++) {
    const c = columnColors[x];
    const diff = Math.sqrt(
      Math.pow(c[0] - bodyColorRGB[0], 2) +
      Math.pow(c[1] - bodyColorRGB[1], 2) +
      Math.pow(c[2] - bodyColorRGB[2], 2)
    );
    diffProfile.push(diff);
  }

  // Smooth the profile using moving average to filter out small noise and haziness
  const windowSize = Math.max(5, Math.floor(cols * 0.02));
  let smoothedProfile: number[] = [];
  for (let i = 0; i < cols; i++) {
    let sum = 0;
    let count = 0;
    for (let w = -windowSize; w <= windowSize; w++) {
      if (i + w >= 0 && i + w < cols) {
        sum += diffProfile[i + w];
        count++;
      }
    }
    smoothedProfile.push(sum / count);
  }

  // Peak detection: Find local maxima that represent color bands
  // Bands must be separated by a minimum distance (e.g. 5% of width)
  const minPeakDistance = Math.floor(cols * 0.06);
  let peaks: { x: number; val: number }[] = [];

  for (let i = 1; i < cols - 1; i++) {
    if (smoothedProfile[i] > smoothedProfile[i - 1] && smoothedProfile[i] > smoothedProfile[i + 1]) {
      // It's a local maximum. Check if it's significantly different from body background
      if (smoothedProfile[i] > 15) {
        peaks.push({ x: i, val: smoothedProfile[i] });
      }
    }
  }

  // Filter peaks to only keep the most prominent ones that are separated by minPeakDistance
  peaks.sort((a, b) => b.val - a.val); // Sort by peak intensity descending
  let filteredPeaks: { x: number; val: number }[] = [];
  for (const peak of peaks) {
    let tooClose = false;
    for (const fp of filteredPeaks) {
      if (Math.abs(fp.x - peak.x) < minPeakDistance) {
        tooClose = true;
        break;
      }
    }
    if (!tooClose) {
      filteredPeaks.push(peak);
    }
  }

  // Sort peaks by their horizontal position (left to right)
  filteredPeaks.sort((a, b) => a.x - b.x);

  // If we found fewer peaks than required, fill in by splitting largest gaps
  // If we found more peaks, keep the most prominent ones
  if (filteredPeaks.length > bandCount) {
    // Keep the most prominent peaks
    filteredPeaks = filteredPeaks
      .sort((a, b) => b.val - a.val)
      .slice(0, bandCount)
      .sort((a, b) => a.x - b.x);
  } else if (filteredPeaks.length < bandCount && cols > 0) {
    // If not enough peaks found, distribute them evenly along the middle 80% of the resistor
    filteredPeaks = [];
    const padding = cols * 0.15;
    const availableWidth = cols * 0.7;
    for (let i = 0; i < bandCount; i++) {
      const x = Math.floor(padding + (availableWidth / (bandCount - 1)) * i);
      filteredPeaks.push({ x, val: 20 });
    }
  }

  // Extract average color at each band peak and match to standard colors
  let bands: DetectedBand[] = [];
  const sampleRadius = Math.max(2, Math.floor(cols * 0.01));

  for (const peak of filteredPeaks) {
    let rSum = 0, gSum = 0, bSum = 0, count = 0;
    for (let dx = -sampleRadius; dx <= sampleRadius; dx++) {
      const sx = peak.x + dx;
      if (sx >= 0 && sx < cols) {
        const colColor = columnColors[sx];
        rSum += colColor[0];
        gSum += colColor[1];
        bSum += colColor[2];
        count++;
      }
    }

    const avgR = rSum / count;
    const avgG = gSum / count;
    const avgB = bSum / count;

    // Use our matching utility with white balance correction
    const matched = matchColor(avgR, avgG, avgB, colorCorrection);

    bands.push({
      x: (peak.x / cols) * 100, // percentage position
      color: matched,
      rgb: [avgR, avgG, avgB]
    });
  }

  // Convert the processed rotated image to a base64 string to show the user
  let outCanvas = document.createElement('canvas');
  cv.imshow(outCanvas, rotated);
  const rotatedImage = outCanvas.toDataURL('image/jpeg', 0.85);

  // Clean up OpenCV Mat memory
  src.delete();
  dst.delete();
  gray.delete();
  bilateral.delete();
  lab.delete();
  rgb.delete();
  channels.delete();
  clahe.delete();
  thresh.delete();
  contours.delete();
  hierarchy.delete();
  rotated.delete();
  cropped.delete();

  return {
    rotatedImage,
    bands,
    bodyColorRGB,
    colorCorrection
  };
}
