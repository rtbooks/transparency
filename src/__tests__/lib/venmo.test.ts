import { buildVenmoUrl } from '@/lib/venmo';

describe('buildVenmoUrl', () => {
  it('includes the pledge ID in the Venmo note', () => {
    const url = new URL(
      buildVenmoUrl({
        handle: '@acme-nonprofit',
        amount: 10.3,
        note: 'Donation to Acme',
        pledgeId: 'pledge-123',
      })
    );

    expect(url.origin).toBe('https://venmo.com');
    expect(url.pathname).toBe('/acme-nonprofit');
    expect(url.searchParams.get('txn')).toBe('pay');
    expect(url.searchParams.get('amount')).toBe('10.30');
    expect(url.searchParams.get('note')).toBe(
      'Donation to Acme — Pledge ID: pledge-123'
    );
  });

  it('uses the pledge ID as the entire note when no base note is provided', () => {
    const url = new URL(
      buildVenmoUrl({
        handle: 'acme-nonprofit',
        pledgeId: 'pledge-123',
      })
    );

    expect(url.pathname).toBe('/acme-nonprofit');
    expect(url.searchParams.get('note')).toBe('Pledge ID: pledge-123');
  });

  it('does not add a pledge ID when none is available', () => {
    const url = new URL(
      buildVenmoUrl({
        handle: '@acme-nonprofit',
        note: 'Donation to Acme',
      })
    );

    expect(url.searchParams.get('note')).toBe('Donation to Acme');
  });
});
