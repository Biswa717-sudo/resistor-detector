import React, { useState, useEffect, useRef } from 'react';
import {
  Camera,
  Upload,
  RefreshCw,
  History,
  Info,
  Layers,
  Sparkles,
  RotateCw,
  Trash2,
  CheckCircle,
  HelpCircle
} from 'lucide-react';
import type { ResistorColor, ResistorInfo } from './utils/resistor';
import { COLOR_SPECS, calculateResistor } from './utils/resistor';
import type { DetectedBand } from './utils/opencvHelper';
import { processResistorImage, isOpenCVLoaded, waitForOpenCV } from './utils/opencvHelper';

interface SavedScan {
  id: string;
  name: string;
  bands: ResistorColor[];
  valueText: string;
  tolerance: number;
  tempCo?: number;
  timestamp: number;
}

export default function App() {
  // State variables
  const [bandCount, setBandCount] = useState<4 | 5 | 6>(4);
  const [isCVLoaded, setIsCVLoaded] = useState(false);
  const [cameraActive, setCameraActive] = useState(false);
  const [cameras, setCameras] = useState<MediaDeviceInfo[]>([]);
  const [selectedCameraId, setSelectedCameraId] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [loading, setLoading] = useState(false);

  // Current Scan result
  const [processedImage, setProcessedImage] = useState<string | null>(null);
  const [detectedBands, setDetectedBands] = useState<DetectedBand[]>([]);
  const [currentColorCorrection, setCurrentColorCorrection] = useState({
    rScale: 1, gScale: 1, bScale: 1
  });
  const [scanResult, setScanResult] = useState<ResistorInfo | null>(null);

  // Manual editing and orientation states
  const [editingBandIndex, setEditingBandIndex] = useState<number | null>(null);
  const [history, setHistory] = useState<SavedScan[]>([]);
  const [showHelp, setShowHelp] = useState(false);

  // DOM Refs
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  // Load OpenCV status and local history
  useEffect(() => {
    setIsCVLoaded(isOpenCVLoaded());
    if (!isOpenCVLoaded()) {
      waitForOpenCV().then(() => setIsCVLoaded(true));
    }

    // Load history from localStorage
    const saved = localStorage.getItem('resistor_vision_history');
    if (saved) {
      try {
        setHistory(JSON.parse(saved));
      } catch (e) {
        console.error('Failed to parse history', e);
      }
    }
  }, []);

  // Initialize and list cameras
  const startCamera = async (cameraId?: string) => {
    setErrorMsg('');
    try {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((track) => track.stop());
      }

      const constraints: MediaStreamConstraints = {
        video: cameraId
          ? { deviceId: { exact: cameraId } }
          : { facingMode: 'environment' } // Default to back camera on mobile
      };

      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      streamRef.current = stream;

      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        setCameraActive(true);
      }

      // Enumerate devices to list cameras
      const devices = await navigator.mediaDevices.enumerateDevices();
      const videoDevices = devices.filter((device) => device.kind === 'videoinput');
      setCameras(videoDevices);

      // Select active camera id
      const activeTrack = stream.getVideoTracks()[0];
      const settings = activeTrack ? activeTrack.getSettings() : null;
      if (settings && settings.deviceId) {
        setSelectedCameraId(settings.deviceId);
      }
    } catch (err: any) {
      console.error('Camera access error:', err);
      setErrorMsg(
        'Unable to access camera. Please check camera permissions or upload an image instead.'
      );
      setCameraActive(false);
    }
  };

  const stopCamera = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    setCameraActive(false);
  };

  // Change camera device
  const handleCameraChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const id = e.target.value;
    setSelectedCameraId(id);
    startCamera(id);
  };

  // Capture image inside the alignment guide and analyze
  const captureAndAnalyze = async () => {
    if (!videoRef.current || !canvasRef.current) return;
    setLoading(true);
    setErrorMsg('');

    try {
      const video = videoRef.current;
      const canvas = canvasRef.current;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Could not get canvas context');

      // Define alignment guide bounds: 
      // We crop a central region of the video stream where the guide box is located.
      // Usually, the guide box is in the center, width 70% and height 25% of the viewport.
      const videoWidth = video.videoWidth;
      const videoHeight = video.videoHeight;

      // Make canvas resolution same as crop region for high fidelity
      const cropW = Math.floor(videoWidth * 0.75);
      const cropH = Math.floor(videoHeight * 0.28);
      const cropX = Math.floor((videoWidth - cropW) / 2);
      const cropY = Math.floor((videoHeight - cropH) / 2);

      canvas.width = cropW;
      canvas.height = cropH;

      ctx.drawImage(video, cropX, cropY, cropW, cropH, 0, 0, cropW, cropH);

      // Process the cropped canvas patch using OpenCV.js helper
      const analysis = await processResistorImage(canvas, bandCount);

      setProcessedImage(analysis.rotatedImage);
      setDetectedBands(analysis.bands);
      setCurrentColorCorrection(analysis.colorCorrection);

      // Calculate initial resistor value
      const colors = analysis.bands.map(b => b.color);
      const val = calculateResistor(colors);
      setScanResult(val);

      // Stop camera to save resource power
      stopCamera();
    } catch (err: any) {
      console.error('Analysis failed:', err);
      setErrorMsg('Image processing failed. Try aligning the resistor more carefully or check lighting.');
    } finally {
      setLoading(false);
    }
  };

  // Handle uploaded file as fallback
  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setLoading(true);
    setErrorMsg('');
    stopCamera();

    const reader = new FileReader();
    reader.onload = (event) => {
      const img = new Image();
      img.onload = async () => {
        try {
          const canvas = document.createElement('canvas');
          const ctx = canvas.getContext('2d');
          if (!ctx) throw new Error('Canvas context failed');

          // Draw image to canvas to scale appropriately
          const maxDim = 800;
          let w = img.width;
          let h = img.height;
          if (w > maxDim || h > maxDim) {
            if (w > h) {
              h = Math.floor((h * maxDim) / w);
              w = maxDim;
            } else {
              w = Math.floor((w * maxDim) / h);
              h = maxDim;
            }
          }
          canvas.width = w;
          canvas.height = h;
          ctx.drawImage(img, 0, 0, w, h);

          const analysis = await processResistorImage(canvas, bandCount);
          setProcessedImage(analysis.rotatedImage);
          setDetectedBands(analysis.bands);
          setCurrentColorCorrection(analysis.colorCorrection);

          const colors = analysis.bands.map(b => b.color);
          const val = calculateResistor(colors);
          setScanResult(val);
        } catch (err: any) {
          console.error(err);
          setErrorMsg('Failed to process uploaded image. Make sure the resistor is clear and centered.');
        } finally {
          setLoading(false);
        }
      };
      img.src = event.target?.result as string;
    };
    reader.readAsDataURL(file);
  };

  // Handle manual band color correction
  const handleBandColorChange = (index: number, newColor: ResistorColor) => {
    const updatedBands = [...detectedBands];
    updatedBands[index] = {
      ...updatedBands[index],
      color: newColor
    };
    setDetectedBands(updatedBands);
    setEditingBandIndex(null);

    const colors = updatedBands.map(b => b.color);
    const val = calculateResistor(colors);
    setScanResult(val);
  };

  // Flip resistor reading orientation (left-to-right vs. right-to-left)
  const flipOrientation = () => {
    const reversedBands = [...detectedBands].reverse();
    // Re-adjust percentage position values for layout overlay
    const updatedBands = reversedBands.map((band) => ({
      ...band,
      x: 100 - band.x
    }));
    setDetectedBands(updatedBands);

    const colors = updatedBands.map(b => b.color);
    const val = calculateResistor(colors);
    setScanResult(val);
  };

  // Save current scan to history
  const saveScan = () => {
    if (!scanResult) return;
    const colors = detectedBands.map(b => b.color);
    const newScan: SavedScan = {
      id: Math.random().toString(36).substring(2, 9),
      name: `Resistor ${scanResult.formattedValue}`,
      bands: colors,
      valueText: scanResult.formattedValue,
      tolerance: scanResult.tolerance,
      tempCo: scanResult.tempCo,
      timestamp: Date.now()
    };

    const updatedHistory = [newScan, ...history].slice(0, 50); // limit to 50
    setHistory(updatedHistory);
    localStorage.setItem('resistor_vision_history', JSON.stringify(updatedHistory));
    alert('Scan saved to history!');
  };

  // Delete from history
  const deleteHistoryItem = (id: string) => {
    const updated = history.filter(item => item.id !== id);
    setHistory(updated);
    localStorage.setItem('resistor_vision_history', JSON.stringify(updated));
  };

  // Clear all history
  const clearAllHistory = () => {
    if (confirm('Clear all saved scans?')) {
      setHistory([]);
      localStorage.removeItem('resistor_vision_history');
    }
  };

  return (
    <div className="w-full max-w-4xl mx-auto px-4 py-8 flex-grow flex flex-col justify-start">
      {/* Header Panel */}
      <header className="glass-panel p-6 mb-8 text-center relative overflow-hidden">
        <div className="absolute top-0 left-0 w-2 h-full bg-cyan-400 animate-pulse-slow"></div>
        <h1 className="heading-display text-4xl sm:text-5xl font-extrabold bg-gradient-to-r from-violet-400 via-pink-400 to-teal-400 bg-clip-text text-transparent mb-2 select-none tracking-tight">
          RESISTOR VISION
        </h1>
        <p className="text-sm sm:text-base text-gray-400 max-w-xl mx-auto flex items-center justify-center gap-1.5 font-light">
          <Sparkles className="w-4 h-4 text-cyan-400 animate-pulse" />
          Real-time color band analyzer with OpenCV.js calibration
        </p>

        {/* OpenCV Status Indicator */}
        <div className="mt-4 flex flex-col items-center justify-center gap-1">
          <div className="flex items-center gap-2">
            <span className="text-xs text-gray-500">OpenCV.js Engine:</span>
            {isCVLoaded ? (
              <span className="inline-flex items-center gap-1 text-xs text-emerald-400 font-semibold px-2 py-0.5 rounded-full bg-emerald-500/10 border border-emerald-500/25">
                <CheckCircle className="w-3 h-3" /> Ready
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 text-xs text-amber-400 font-semibold px-2 py-0.5 rounded-full bg-amber-500/10 border border-amber-500/25">
                <RefreshCw className="w-3 h-3 animate-spin" /> Loading Library...
              </span>
            )}
          </div>
          {scanResult && (
            <span className="text-[10px] text-gray-500 font-mono">
              Auto Color Balance: R:{currentColorCorrection.rScale.toFixed(2)} G:{currentColorCorrection.gScale.toFixed(2)} B:{currentColorCorrection.bScale.toFixed(2)}
            </span>
          )}
        </div>
      </header>

      {/* Main Grid View */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-8 items-start">
        {/* Left Column: Camera Scanner Control */}
        <div className="md:col-span-2 flex flex-col gap-6">
          {/* Scan Options and Band Selection */}
          <div className="glass-panel p-5 flex flex-wrap gap-4 items-center justify-between">
            <div className="flex items-center gap-2">
              <Layers className="w-5 h-5 text-violet-400" />
              <span className="font-semibold text-gray-300">Band Configuration:</span>
            </div>
            <div className="flex gap-2">
              {([4, 5, 6] as const).map((num) => (
                <button
                  key={num}
                  onClick={() => {
                    setBandCount(num);
                    if (processedImage) {
                      setProcessedImage(null);
                      setScanResult(null);
                    }
                  }}
                  className={`px-4 py-2 rounded-xl text-sm font-bold border transition-all duration-200 ${
                    bandCount === num
                      ? 'bg-violet-600 border-violet-500 text-white shadow-lg shadow-violet-500/30'
                      : 'bg-slate-900/50 border-white/5 text-gray-400 hover:border-white/10 hover:text-white'
                  }`}
                >
                  {num} Bands
                </button>
              ))}
            </div>
          </div>

          {/* Scanner Capture Area */}
          <div className="glass-panel relative aspect-video w-full rounded-2xl overflow-hidden bg-slate-950 flex flex-col items-center justify-center border border-white/5 shadow-2xl">
            {cameraActive ? (
              <>
                <video
                  ref={videoRef}
                  autoPlay
                  playsInline
                  muted
                  className="w-full h-full object-cover"
                />

                {/* Alignment Bounding Box Guide */}
                <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                  {/* Bounding Alignment Box */}
                  <div className="w-[75%] h-[28%] border-2 border-dashed border-cyan-400 rounded-xl relative shadow-[0_0_20px_rgba(34,211,238,0.25)] flex items-center justify-center">
                    {/* Animated Scanning Laser Line */}
                    <div className="animate-scan"></div>

                    {/* Corner accents */}
                    <div className="absolute top-[-2px] left-[-2px] w-6 h-6 border-t-4 border-l-4 border-cyan-400 rounded-tl-md"></div>
                    <div className="absolute top-[-2px] right-[-2px] w-6 h-6 border-t-4 border-r-4 border-cyan-400 rounded-tr-md"></div>
                    <div className="absolute bottom-[-2px] left-[-2px] w-6 h-6 border-b-4 border-l-4 border-cyan-400 rounded-bl-md"></div>
                    <div className="absolute bottom-[-2px] right-[-2px] w-6 h-6 border-b-4 border-r-4 border-cyan-400 rounded-br-md"></div>

                    <span className="text-[10px] font-bold tracking-widest text-cyan-400 uppercase bg-slate-950/80 px-2 py-0.5 rounded border border-cyan-400/20 absolute -top-3">
                      Align Resistor Body
                    </span>
                  </div>
                </div>

                {/* Live scanner controls */}
                <div className="absolute bottom-4 left-4 right-4 flex justify-between items-center bg-slate-950/80 backdrop-blur-md border border-white/5 p-3 rounded-xl">
                  {/* Camera source toggle if multiple available */}
                  {cameras.length > 1 ? (
                    <select
                      value={selectedCameraId}
                      onChange={handleCameraChange}
                      className="bg-slate-900 border border-white/10 text-white rounded-lg px-2 py-1 text-xs focus:ring-1 focus:ring-violet-500"
                    >
                      {cameras.map((cam, idx) => (
                        <option key={cam.deviceId} value={cam.deviceId}>
                          {cam.label || `Camera ${idx + 1}`}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <span className="text-xs text-gray-500 font-light">Auto Mode Active</span>
                  )}

                  <div className="flex gap-2">
                    <button
                      onClick={stopCamera}
                      className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-gray-300 rounded-lg text-xs font-semibold transition"
                    >
                      Close Camera
                    </button>
                    <button
                      onClick={captureAndAnalyze}
                      disabled={loading || !isCVLoaded}
                      className="px-4 py-1.5 bg-gradient-to-r from-cyan-500 to-blue-500 hover:from-cyan-400 hover:to-blue-400 text-white rounded-lg text-xs font-bold transition shadow-lg shadow-cyan-500/20 disabled:opacity-50"
                    >
                      {loading ? 'Analyzing...' : 'Scan Now'}
                    </button>
                  </div>
                </div>
              </>
            ) : processedImage ? (
              /* Display Rotated Analyzed Image with Overlay Markers */
              <div className="relative w-full h-full flex items-center justify-center p-4 bg-slate-900/60">
                <img
                  src={processedImage}
                  alt="Processed Resistor"
                  className="max-w-full max-h-full rounded-lg object-contain shadow-lg"
                />

                {/* Overlay pointing markers to each band */}
                <div className="absolute inset-0 pointer-events-none">
                  {detectedBands.map((band, idx) => (
                    <div
                      key={idx}
                      className="absolute top-1/2 -translate-y-1/2 flex flex-col items-center"
                      style={{ left: `${band.x}%` }}
                    >
                      {/* Bounding Line Indicator */}
                      <div className="w-0.5 h-16 bg-white/70 shadow-lg relative">
                        <div className="absolute -top-1.5 left-1/2 -translate-x-1/2 w-3.5 h-3.5 rounded-full border border-white/80 shadow-md"
                             style={{ backgroundColor: COLOR_SPECS[band.color].hex }}
                        ></div>
                      </div>
                      {/* Label Bubble */}
                      <div className="mt-1 bg-slate-950/90 text-white border border-white/10 px-2 py-0.5 rounded text-[10px] font-bold uppercase shadow-lg select-none">
                        B{idx + 1}
                      </div>
                    </div>
                  ))}
                </div>

                {/* Reset Panel */}
                <div className="absolute bottom-4 right-4 flex gap-2">
                  <button
                    onClick={() => {
                      setProcessedImage(null);
                      setScanResult(null);
                      startCamera(selectedCameraId);
                    }}
                    className="px-4 py-2 bg-slate-950/80 backdrop-blur border border-white/10 hover:border-white/20 text-white rounded-xl text-xs font-bold transition flex items-center gap-1.5 shadow-lg"
                  >
                    <RefreshCw className="w-3.5 h-3.5" /> Re-scan
                  </button>
                </div>
              </div>
            ) : (
              /* Static Initial View */
              <div className="flex flex-col items-center justify-center p-8 text-center text-gray-500">
                <div className="w-16 h-16 rounded-full bg-violet-500/10 border border-violet-500/20 flex items-center justify-center mb-4 text-violet-400">
                  <Camera className="w-8 h-8 animate-pulse-slow" />
                </div>
                <h3 className="text-lg font-bold text-gray-300 mb-1">Begin Resistor Scan</h3>
                <p className="text-xs text-gray-500 max-w-sm mb-6 font-light">
                  Use your phone or computer camera to auto-calculate resistor colors. Ensure even lighting and line up the resistor horizontally.
                </p>

                <div className="flex flex-wrap gap-3 justify-center">
                  <button
                    onClick={() => startCamera(selectedCameraId)}
                    disabled={!isCVLoaded}
                    className="px-5 py-2.5 bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 text-white rounded-xl text-sm font-bold transition shadow-lg shadow-violet-500/20 flex items-center gap-2 disabled:opacity-50"
                  >
                    <Camera className="w-4 h-4" /> Start Camera
                  </button>

                  <label className="px-5 py-2.5 bg-slate-900/80 border border-white/5 hover:border-white/10 text-gray-300 rounded-xl text-sm font-bold transition flex items-center gap-2 cursor-pointer">
                    <Upload className="w-4 h-4" /> Upload Image
                    <input
                      type="file"
                      accept="image/*"
                      onChange={handleFileUpload}
                      className="hidden"
                    />
                  </label>
                </div>
              </div>
            )}
          </div>

          {/* Help Instructions Card */}
          <div className="glass-panel p-5">
            <button
              onClick={() => setShowHelp(!showHelp)}
              className="flex items-center gap-2 w-full justify-between font-semibold text-gray-300 focus:outline-none"
            >
              <div className="flex items-center gap-2">
                <HelpCircle className="w-5 h-5 text-cyan-400" />
                <span>Tips for Perfect Detection</span>
              </div>
              <span className="text-xs text-cyan-400">{showHelp ? 'Hide' : 'Show'}</span>
            </button>

            {showHelp && (
              <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs text-gray-400 font-light border-t border-white/5 pt-4">
                <div>
                  <h4 className="font-bold text-gray-300 mb-1.5">📷 Camera & Orientation</h4>
                  <p className="mb-2">Line up the resistor body inside the dashed guide box as horizontally as possible. If scanning starts tilted, we correct it, but keeping it straight gives the best crop.</p>
                  <p>Keep the background clean and flat, preferably white or solid wood.</p>
                </div>
                <div>
                  <h4 className="font-bold text-gray-300 mb-1.5">💡 Calibrating Light & Blur</h4>
                  <p className="mb-2">Our preprocessing pipeline runs a Bilateral Filter to suppress haziness, and CLAHE to equalize shadows. If lighting has a severe yellow or blue cast, try adjusting white balance or capture near neutral light.</p>
                  <p>If colors are misidentified, easily correct any band by clicking it on the digital resistor graphic!</p>
                </div>
              </div>
            )}
          </div>

          {errorMsg && (
            <div className="p-4 bg-rose-500/10 border border-rose-500/20 text-rose-300 rounded-xl text-xs font-semibold">
              {errorMsg}
            </div>
          )}
        </div>

        {/* Right Column: Calculations & Calibration Panel */}
        <div className="flex flex-col gap-6">
          {/* Main Scanned Value Card */}
          <div className="glass-panel p-6 relative overflow-hidden">
            <div className="absolute top-0 right-0 w-24 h-24 bg-gradient-to-br from-violet-500/10 to-transparent rounded-full blur-xl"></div>
            <h3 className="text-xs font-bold uppercase tracking-wider text-gray-400 mb-4 select-none">
              Calculated Resistance
            </h3>

            {scanResult ? (
              <div className="space-y-6">
                <div>
                  <div className="text-4xl font-extrabold text-white tracking-tight heading-display bg-gradient-to-r from-cyan-400 to-blue-400 bg-clip-text text-transparent">
                    {scanResult.formattedValue}
                  </div>
                  <div className="text-xs text-gray-400 mt-1 font-semibold">
                    Tolerance: <span className="text-cyan-400">± {scanResult.tolerance}%</span>
                    {scanResult.tempCo && (
                      <span className="ml-3">
                        Temp. Coeff: <span className="text-violet-400">{scanResult.tempCo} ppm/K</span>
                      </span>
                    )}
                  </div>
                </div>

                {/* Digital Resistor Interactive Graphic */}
                <div className="py-6 flex flex-col items-center justify-center border-y border-white/5 my-4">
                  <span className="text-[10px] text-gray-500 font-semibold mb-3 uppercase tracking-wider">
                    Interactive Band Editor (Click Stripe to Edit)
                  </span>
                  <div className="relative flex items-center justify-center my-2">
                    {/* Wires */}
                    <div className="resistor-wire-left"></div>
                    <div className="resistor-wire-right"></div>

                    {/* Resistor body container */}
                    <div
                      className="resistor-body-visual"
                      style={{
                        backgroundColor: '#1e293b' // neutral body background
                      }}
                    >
                      {/* Render stripes based on detected/selected bands */}
                      {detectedBands.map((band, idx) => (
                        <div
                          key={idx}
                          onClick={() => setEditingBandIndex(editingBandIndex === idx ? null : idx)}
                          className={`color-stripe tooltip ${editingBandIndex === idx ? 'active' : ''}`}
                          style={{
                            backgroundColor: COLOR_SPECS[band.color].hex,
                            width: idx === 0 || idx === detectedBands.length - 1 ? '12px' : '10px'
                          }}
                          data-tooltip={`${COLOR_SPECS[band.color].name}`}
                        />
                      ))}
                    </div>
                  </div>

                  {/* Manual color override dropdown */}
                  {editingBandIndex !== null && (
                    <div className="mt-5 w-full bg-slate-900 border border-white/10 rounded-xl p-3 shadow-xl">
                      <div className="flex justify-between items-center mb-2">
                        <span className="text-[11px] font-bold text-gray-300">
                          Change Color for Band {editingBandIndex + 1}:
                        </span>
                        <button
                          onClick={() => setEditingBandIndex(null)}
                          className="text-[10px] text-gray-400 hover:text-white"
                        >
                          Cancel
                        </button>
                      </div>
                      <div className="grid grid-cols-4 gap-1.5">
                        {Object.entries(COLOR_SPECS).map(([colorName, spec]) => {
                          // Filter out invalid colors for specific bands
                          // For first band, Black, Gold, and Silver are generally invalid
                          if (editingBandIndex === 0 && (colorName === 'gold' || colorName === 'silver')) {
                            return null;
                          }
                          // TempCo band (index 5) only uses certain colors
                          if (editingBandIndex === 5 && spec.tempCo === null) {
                            return null;
                          }
                          // Tolerance band only uses tolerance colors
                          if (
                            (editingBandIndex === 3 && bandCount === 4 && spec.tolerance === null) ||
                            (editingBandIndex === 4 && bandCount === 5 && spec.tolerance === null)
                          ) {
                            // in reality, 4-band tolerance is gold/silver usually, let them pick standard tolerances
                          }

                          return (
                            <button
                              key={colorName}
                              onClick={() =>
                                handleBandColorChange(editingBandIndex, colorName as ResistorColor)
                              }
                              className="h-7 px-1 rounded flex flex-col items-center justify-center border border-white/5 hover:border-white/20 transition-all"
                              style={{ backgroundColor: spec.hex }}
                              title={spec.name}
                            >
                              <span
                                className="text-[9px] font-bold uppercase"
                                style={{
                                  color:
                                    colorName === 'yellow' || colorName === 'white' || colorName === 'gold' || colorName === 'silver'
                                      ? '#0f172a'
                                      : '#ffffff'
                                }}
                              >
                                {spec.name.substring(0, 3)}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>

                {/* Additional controls */}
                <div className="grid grid-cols-2 gap-3 pt-2">
                  <button
                    onClick={flipOrientation}
                    className="py-2.5 px-3 bg-slate-900 border border-white/5 hover:border-white/10 rounded-xl text-xs font-bold text-gray-300 transition flex items-center justify-center gap-1.5"
                  >
                    <RotateCw className="w-3.5 h-3.5" /> Flip Order
                  </button>
                  <button
                    onClick={saveScan}
                    className="py-2.5 px-3 bg-violet-600/80 hover:bg-violet-600 rounded-xl text-xs font-bold text-white transition flex items-center justify-center gap-1.5 shadow-lg shadow-violet-500/10"
                  >
                    <History className="w-3.5 h-3.5" /> Save Scan
                  </button>
                </div>
              </div>
            ) : (
              <div className="py-12 text-center text-gray-500 flex flex-col items-center justify-center">
                <Info className="w-8 h-8 text-gray-600 mb-2" />
                <p className="text-xs font-light max-w-[200px]">
                  No active scan. Please start the camera and click 'Scan Now' to compute resistance.
                </p>
              </div>
            )}
          </div>

          {/* History / Saved Scans Panel */}
          <div className="glass-panel p-5">
            <div className="flex justify-between items-center mb-4">
              <h4 className="text-xs font-bold uppercase tracking-wider text-gray-400 flex items-center gap-1.5">
                <History className="w-4 h-4 text-violet-400" /> Saved Scans ({history.length})
              </h4>
              {history.length > 0 && (
                <button
                  onClick={clearAllHistory}
                  className="text-[10px] text-rose-400 hover:text-rose-300 font-semibold"
                >
                  Clear All
                </button>
              )}
            </div>

            {history.length > 0 ? (
              <div className="space-y-3 max-h-60 overflow-y-auto pr-1">
                {history.map((item) => (
                  <div
                    key={item.id}
                    className="glass-card p-3 rounded-xl border border-white/5 flex justify-between items-center gap-2"
                  >
                    <div>
                      <div className="text-sm font-bold text-white">{item.valueText}</div>
                      <div className="text-[10px] text-gray-400 font-light flex items-center gap-1 mt-0.5">
                        Tolerance: ±{item.tolerance}%
                        {item.tempCo && ` • ${item.tempCo} ppm/K`}
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      {/* Mini color strip visual */}
                      <div className="flex gap-0.5 bg-slate-950 p-1 rounded">
                        {item.bands.map((col, idx) => (
                          <div
                            key={idx}
                            className="w-1.5 h-3 rounded-sm"
                            style={{ backgroundColor: COLOR_SPECS[col].hex }}
                          />
                        ))}
                      </div>

                      <button
                        onClick={() => deleteHistoryItem(item.id)}
                        className="text-gray-500 hover:text-rose-400 transition p-1"
                        title="Delete entry"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="py-6 text-center text-gray-600 text-xs font-light">
                No saved scans yet. Scan a resistor and click 'Save Scan' to store it locally.
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Footer copyright */}
      <footer className="text-center mt-12 py-4 border-t border-white/5 text-[11px] text-gray-600 font-light">
        Resistor Vision © 2026. Built client-side using React, OpenCV.js, and CIELAB CIE94.
      </footer>
    </div>
  );
}
