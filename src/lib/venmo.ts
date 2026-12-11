interface VenmoUrlOptions {
  handle: string;
  amount?: number;
  note?: string;
  pledgeId?: string | null;
}

/**
 * Build a Venmo deep link. When a pledge ID is available, append it to the
 * note so the organization can match the incoming Venmo payment to the pledge.
 */
export function buildVenmoUrl({
  handle,
  amount,
  note,
  pledgeId,
}: VenmoUrlOptions): string {
  // Strip leading @ if present
  const username = handle.replace(/^@/, '');
  const params = new URLSearchParams({ txn: 'pay' });
  if (amount) params.set('amount', amount.toFixed(2));

  const noteWithPledge = pledgeId
    ? `${note ? `${note} — ` : ''}Pledge ID: ${pledgeId}`
    : note;
  if (noteWithPledge) params.set('note', noteWithPledge);

  return `https://venmo.com/${encodeURIComponent(username)}?${params.toString()}`;
}
