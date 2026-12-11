import { NextRequest } from 'next/server';

jest.mock('@clerk/nextjs/server', () => ({
  auth: jest.fn().mockResolvedValue({ userId: 'clerk-1' }),
}));

jest.mock('@/lib/prisma', () => ({
  prisma: {
    user: { findUnique: jest.fn() },
    organization: { findFirst: jest.fn() },
    organizationUser: { findFirst: jest.fn() },
  },
}));

jest.mock('@/lib/temporal/temporal-utils', () => ({
  buildCurrentVersionWhere: (where: Record<string, unknown>) => where,
}));

jest.mock('@/services/payment-method.service', () => ({
  getPaymentMethod: jest.fn(),
  updatePaymentMethod: jest.fn(),
  deletePaymentMethod: jest.fn(),
}));

import { prisma } from '@/lib/prisma';
import { updatePaymentMethod } from '@/services/payment-method.service';
import { PATCH } from '@/app/api/organizations/[slug]/payment-methods/[id]/route';

const mockUpdatePaymentMethod = updatePaymentMethod as jest.Mock;

function makeRequest(body: Record<string, unknown>) {
  return new NextRequest(
    'http://localhost/api/organizations/test-org/payment-methods/pm-1',
    {
      method: 'PATCH',
      body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json' },
    }
  );
}

describe('PATCH /api/organizations/[slug]/payment-methods/[id]', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (prisma.user.findUnique as jest.Mock).mockResolvedValue({
      id: 'user-1',
      isPlatformAdmin: false,
    });
    (prisma.organization.findFirst as jest.Mock).mockResolvedValue({
      id: 'org-1',
      slug: 'test-org',
    });
    (prisma.organizationUser.findFirst as jest.Mock).mockResolvedValue({
      role: 'ORG_ADMIN',
    });
    mockUpdatePaymentMethod.mockResolvedValue({
      id: 'pm-1',
      type: 'VENMO',
      feePercent: 1.9,
      feeFixed: 0.1,
    });
  });

  it('accepts and persists processing fee updates', async () => {
    const response = await PATCH(makeRequest({ feePercent: 1.9, feeFixed: 0.1 }), {
      params: Promise.resolve({ slug: 'test-org', id: 'pm-1' }),
    });

    expect(response.status).toBe(200);
    expect(mockUpdatePaymentMethod).toHaveBeenCalledWith('pm-1', 'org-1', {
      feePercent: 1.9,
      feeFixed: 0.1,
    });
  });

  it('rejects negative fee values before calling the service', async () => {
    const response = await PATCH(makeRequest({ feePercent: -1 }), {
      params: Promise.resolve({ slug: 'test-org', id: 'pm-1' }),
    });

    expect(response.status).toBe(400);
    expect(mockUpdatePaymentMethod).not.toHaveBeenCalled();
  });
});
