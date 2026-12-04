import { useEffect, useState } from 'react';

export type DeviceKind = 'mobile' | 'tablet' | 'pc';
export type CropFitPreference = 'auto' | 'mobile' | 'pc';

export interface DeviceViewportInfo {
  detectedDevice: DeviceKind;
  effectiveLayout: DeviceKind;
  osName: string;
  width: number;
  height: number;
  orientation: 'portrait' | 'landscape';
  isTouch: boolean;
  cropFitPreference: CropFitPreference;
  setCropFitPreference: (mode: CropFitPreference) => void;
}

function detectOs(): string {
  if (typeof navigator === 'undefined') return 'Unknown';
  const ua = navigator.userAgent;
  if (/Android/i.test(ua)) return 'Android';
  if (/iPhone|iPad|iPod/i.test(ua)) return 'iOS';
  if (/Win/i.test(ua)) return 'Windows';
  if (/Mac/i.test(ua)) return 'macOS';
  if (/Linux/i.test(ua)) return 'Linux';
  return 'Web';
}

function classifyDevice(width: number, isTouch: boolean): DeviceKind {
  if (width < 768) return 'mobile';
  if (width < 1024 && isTouch) return 'tablet';
  if (width < 1024) return 'tablet';
  return 'pc';
}

export function useDeviceViewport(): DeviceViewportInfo {
  const [cropFitPreference, setCropFitPreference] = useState<CropFitPreference>('auto');
  const [metrics, setMetrics] = useState(() => {
    const w = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const h = typeof window !== 'undefined' ? window.innerHeight : 800;
    const isTouch =
      typeof navigator !== 'undefined' &&
      (navigator.maxTouchPoints > 0 || /Android|iPhone|iPad|iPod/i.test(navigator.userAgent));
    return {
      width: w,
      height: h,
      isTouch,
      osName: detectOs(),
      detectedDevice: classifyDevice(w, isTouch),
      orientation: (w >= h ? 'landscape' : 'portrait') as 'portrait' | 'landscape',
    };
  });

  useEffect(() => {
    const update = () => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      const isTouch =
        navigator.maxTouchPoints > 0 || /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
      setMetrics({
        width: w,
        height: h,
        isTouch,
        osName: detectOs(),
        detectedDevice: classifyDevice(w, isTouch),
        orientation: w >= h ? 'landscape' : 'portrait',
      });
    };

    window.addEventListener('resize', update);
    window.addEventListener('orientationchange', update);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('orientationchange', update);
    };
  }, []);

  const effectiveLayout: DeviceKind =
    cropFitPreference === 'auto' ? metrics.detectedDevice : cropFitPreference;

  return {
    ...metrics,
    effectiveLayout,
    cropFitPreference,
    setCropFitPreference,
  };
}
