import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Copy, Check, Download } from 'lucide-react';

interface QrCodeDisplayProps {
  value: string;
  label?: string;
  size?: number;
  compact?: boolean;
}

export const QrCodeDisplay: React.FC<QrCodeDisplayProps> = ({
  value,
  label,
  size = 168,
  compact = false,
}) => {
  const [dataUrl, setDataUrl] = useState<string>('');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let active = true;
    QRCode.toDataURL(value, {
      width: size * 2,
      margin: 2,
      color: {
        dark: '#00FF41',
        light: '#030804',
      },
      errorCorrectionLevel: 'M',
    })
      .then((url) => {
        if (active) setDataUrl(url);
      })
      .catch(() => {
        if (active) setDataUrl('');
      });
    return () => {
      active = false;
    };
  }, [value, size]);

  const handleCopy = async () => {
    await navigator.clipboard.writeText(value);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleDownload = () => {
    if (!dataUrl) return;
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = `${(label || 'matrix-qr').replace(/[^a-zA-Z0-9_-]/g, '_')}.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  return (
    <div className="flex flex-col items-center gap-2.5">
      <div
        className="rounded-xl border border-[#00FF41]/50 bg-[#030804] p-2 shadow-[0_0_20px_rgba(0,255,65,0.18)]"
        style={{ width: size + 16, height: size + 16 }}
      >
        {dataUrl ? (
          <img
            src={dataUrl}
            alt={label ? `QR code for ${label}` : 'Unique Matrix Friend QR code'}
            className="h-full w-full rounded-lg object-contain"
          />
        ) : (
          <div className="h-full w-full flex items-center justify-center text-xs font-mono text-emerald-400">
            Generating QR...
          </div>
        )}
      </div>

      {!compact && (
        <div className="flex flex-wrap items-center justify-center gap-2">
          <button
            type="button"
            onClick={() => void handleCopy()}
            className="matrix-btn min-h-[38px] inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-[#030804] px-3 py-1.5 text-xs font-mono text-[#00FF41]"
          >
            {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
            {copied ? 'Token Copied' : 'Copy Friend Code'}
          </button>
          <button
            type="button"
            onClick={handleDownload}
            disabled={!dataUrl}
            className="matrix-btn min-h-[38px] inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-[#030804] px-3 py-1.5 text-xs font-mono text-emerald-200 disabled:opacity-50"
          >
            <Download className="h-3.5 w-3.5" />
            Save QR
          </button>
        </div>
      )}
    </div>
  );
};
