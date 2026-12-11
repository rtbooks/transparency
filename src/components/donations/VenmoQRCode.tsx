'use client';

import { QRCodeSVG } from 'qrcode.react';
import { ExternalLink } from 'lucide-react';
import { buildVenmoUrl } from '@/lib/venmo';

interface VenmoQRCodeProps {
  handle: string;
  amount?: number;
  note?: string;
  pledgeId?: string | null;
}

/**
 * Renders a Venmo deep-link QR code.
 * Scanning opens the Venmo app pre-filled with recipient, amount, and note.
 */
export function VenmoQRCode({
  handle,
  amount,
  note,
  pledgeId,
}: VenmoQRCodeProps) {
  const url = buildVenmoUrl({ handle, amount, note, pledgeId });

  return (
    <div className="mt-3 flex flex-col items-center gap-2">
      <QRCodeSVG value={url} size={140} level="M" />
      <p className="text-xs text-gray-500">Scan with your phone or click below</p>
      <a
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex items-center gap-1 text-sm font-medium text-blue-600 hover:underline"
      >
        Open in Venmo
        <ExternalLink className="h-3 w-3" />
      </a>
    </div>
  );
}
