import React, { useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import { Camera, Upload, X, QrCode, AlertCircle, UserPlus } from 'lucide-react';

interface QrScannerModalProps {
  isOpen: boolean;
  onClose: () => void;
  onDetected: (tokenOrIdentifier: string) => Promise<void> | void;
}

export const QrScannerModal: React.FC<QrScannerModalProps> = ({
  isOpen,
  onClose,
  onDetected,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [manualInput, setManualInput] = useState('');
  const [busy, setBusy] = useState(false);

  const stopCamera = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraActive(false);
  };

  useEffect(() => {
    if (!isOpen) {
      stopCamera();
      setCameraError(null);
      return;
    }

    let cancelled = false;
    let rafId = 0;

    const startCamera = async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraError('Live camera access is unavailable here. Upload a QR screenshot or paste a friend code below.');
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment' },
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
          setCameraActive(true);
          setCameraError(null);
        }

        const scanFrame = () => {
          if (cancelled) return;
          const video = videoRef.current;
          const canvas = canvasRef.current;
          if (video && canvas && video.readyState === video.HAVE_ENOUGH_DATA) {
            canvas.width = video.videoWidth;
            canvas.height = video.videoHeight;
            const ctx = canvas.getContext('2d');
            if (ctx) {
              ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
              const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
              const code = jsQR(imgData.data, imgData.width, imgData.height);
              if (code?.data) {
                stopCamera();
                void onDetected(code.data);
                return;
              }
            }
          }
          rafId = requestAnimationFrame(scanFrame);
        };
        rafId = requestAnimationFrame(scanFrame);
      } catch (err) {
        setCameraError(
          err instanceof Error
            ? `Camera unavailable (${err.message}). Upload a QR image or paste a friend code below.`
            : 'Camera permission denied. Upload a QR image or paste a friend code below.',
        );
      }
    };

    void startCamera();

    return () => {
      cancelled = true;
      if (rafId) cancelAnimationFrame(rafId);
      stopCamera();
    };
  }, [isOpen, onDetected]);

  if (!isOpen) return null;

  const handleImageUpload = async (file: File) => {
    setCameraError(null);
    setBusy(true);
    try {
      const url = URL.createObjectURL(file);
      const img = new Image();
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = () => reject(new Error('Could not read uploaded image'));
        img.src = url;
      });

      const canvas = document.createElement('canvas');
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext('2d');
      URL.revokeObjectURL(url);
      if (!ctx) throw new Error('Canvas unavailable');

      ctx.drawImage(img, 0, 0);
      const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const code = jsQR(imageData.data, imageData.width, imageData.height);
      if (!code?.data) {
        throw new Error('No QR code detected in that image. Try a clearer crop of the Matrix QR.');
      }
      await onDetected(code.data);
    } catch (err) {
      setCameraError(err instanceof Error ? err.message : 'Failed to decode QR image.');
    } finally {
      setBusy(false);
    }
  };

  const handleManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualInput.trim()) return;
    setBusy(true);
    setCameraError(null);
    try {
      await onDetected(manualInput.trim());
    } catch (err) {
      setCameraError(err instanceof Error ? err.message : 'Could not add friend.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Scan Friend QR Code"
    >
      <div className="w-full max-w-md rounded-xl border border-[#00FF41]/50 bg-[#071309] p-5 space-y-4 shadow-[0_0_32px_rgba(0,255,65,0.22)]">
        <div className="flex items-center justify-between border-b border-emerald-500/20 pb-3">
          <div className="flex items-center gap-2 text-[#00FF41]">
            <QrCode className="h-5 w-5" />
            <h2 className="text-base font-bold">Scan Matrix Friend QR</h2>
          </div>
          <button
            type="button"
            onClick={() => {
              stopCamera();
              onClose();
            }}
            aria-label="Close scanner"
            className="matrix-btn min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-lg border border-emerald-500/35 bg-[#030804] text-emerald-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Live Camera Feed */}
        <div className="relative overflow-hidden rounded-xl border border-emerald-500/35 bg-[#030804] aspect-square max-h-64 w-full flex items-center justify-center">
          <video
            ref={videoRef}
            playsInline
            muted
            className={`h-full w-full object-cover ${cameraActive ? 'block' : 'hidden'}`}
          />
          <canvas ref={canvasRef} className="hidden" />
          {!cameraActive && (
            <div className="p-4 text-center space-y-2">
              <Camera className="mx-auto h-8 w-8 text-emerald-400/70" />
              <p className="text-xs font-mono text-emerald-300/80">
                {cameraError || 'Initializing scanner optics...'}
              </p>
            </div>
          )}
          {cameraActive && (
            <div className="pointer-events-none absolute inset-6 rounded-lg border-2 border-[#00FF41]/80 shadow-[0_0_18px_rgba(0,255,65,0.4)]" />
          )}
        </div>

        {cameraError && cameraActive && (
          <div className="flex items-start gap-2 rounded-lg border border-red-500/40 bg-red-950/30 p-2.5 text-xs text-red-300">
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{cameraError}</span>
          </div>
        )}

        {/* Upload QR Screenshot fallback */}
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void handleImageUpload(f);
          }}
        />
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          disabled={busy}
          className="matrix-btn min-h-[44px] w-full inline-flex items-center justify-center gap-2 rounded-lg border border-emerald-500/40 bg-[#030804] px-4 py-2 text-xs font-semibold text-[#00FF41]"
        >
          <Upload className="h-4 w-4" />
          Upload Friend QR Screenshot
        </button>

        {/* Manual Friend Code / Username input */}
        <form onSubmit={handleManualSubmit} className="space-y-2 border-t border-emerald-500/20 pt-3">
          <label htmlFor="qr-manual-input" className="block text-xs font-mono text-emerald-300">
            Or paste scanned Friend Code / @username
          </label>
          <div className="flex gap-2">
            <input
              id="qr-manual-input"
              type="text"
              value={manualInput}
              onChange={(e) => setManualInput(e.target.value)}
              placeholder="CARPANEL_FRIEND:... or @neo"
              className="min-h-[44px] flex-1 rounded-lg border border-emerald-500/35 bg-[#030804] px-3 py-2 text-xs font-mono text-emerald-50 focus:outline-none focus:border-[#00FF41]"
            />
            <button
              type="submit"
              disabled={busy || !manualInput.trim()}
              className="matrix-btn-primary min-h-[44px] inline-flex items-center gap-1.5 rounded-lg bg-[#00FF41] px-4 py-2 text-xs font-bold text-[#030804] disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <UserPlus className="h-4 w-4" />
              Add
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
