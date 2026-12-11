import {
  calculateFeeAmount,
  calculateFeeInclusiveTotal,
} from '@/lib/payment-fees';

describe('payment fees', () => {
  describe('calculateFeeInclusiveTotal', () => {
    it('returns the original amount when there are no fees', () => {
      expect(calculateFeeInclusiveTotal(100, 0, 0)).toBe(100);
    });

    it('grosses up for the Venmo business rate', () => {
      // $100 donation + $0.10 fixed, grossed up for 1.9%, rounds up to the cent.
      expect(calculateFeeInclusiveTotal(100, 1.9, 0.1)).toBe(102.04);
    });

    it('grosses up for the Stripe nonprofit rate', () => {
      expect(calculateFeeInclusiveTotal(100, 2.2, 0.3)).toBe(102.56);
    });

    it('rounds up to the next cent instead of undercharging the organization', () => {
      const total = calculateFeeInclusiveTotal(10, 1.9, 0.1);
      const processorFee = total * 0.019 + 0.1;

      expect(total - processorFee).toBeGreaterThanOrEqual(10);
      expect(total).toBe(10.3);
    });

    it('clamps invalid negative fees to zero', () => {
      expect(calculateFeeInclusiveTotal(25, -2, -0.5)).toBe(25);
    });
  });

  describe('calculateFeeAmount', () => {
    it('returns the difference between the gross total and donation', () => {
      expect(calculateFeeAmount(100, 1.9, 0.1)).toBe(2.04);
    });

    it('returns zero when there are no fees', () => {
      expect(calculateFeeAmount(100, 0, 0)).toBe(0);
    });
  });
});
