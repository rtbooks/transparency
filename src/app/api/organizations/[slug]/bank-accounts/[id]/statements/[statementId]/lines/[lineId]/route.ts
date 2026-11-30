import { NextRequest, NextResponse } from 'next/server';
import { withOrgAuth, AuthError, authErrorResponse } from '@/lib/auth/with-org-auth';
import { prisma } from '@/lib/prisma';
import { manualMatch, unmatchLine, skipLine, removeMatch } from '@/services/reconciliation.service';
import { recordPayment } from '@/services/bill-payment.service';
import { recalculateBillStatus } from '@/services/bill.service';
import { z } from 'zod';

const matchActionSchema = z.object({
  action: z.literal('match'),
  // Single transaction match
  transactionId: z.string().uuid().optional(),
  amount: z.number().positive().optional(),
  // Multi-transaction match
  matches: z.array(z.object({
    transactionId: z.string().uuid(),
    amount: z.number().positive(),
  })).optional(),
});

const otherActionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('match-bill'),
    billId: z.string().uuid(),
    amount: z.number().positive(),
  }),
  z.object({ action: z.literal('unmatch') }),
  z.object({
    action: z.literal('remove-match'),
    matchId: z.string().uuid(),
  }),
  z.object({
    action: z.literal('skip'),
    notes: z.string().optional(),
  }),
]);

const patchSchema = z.union([matchActionSchema, otherActionSchema]);

/**
 * PATCH /api/organizations/[slug]/bank-accounts/[id]/statements/[statementId]/lines/[lineId]
 * Match, unmatch, remove-match, or skip a statement line.
 */
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string; id: string; statementId: string; lineId: string }> }
) {
  try {
    const { slug, id: bankAccountId, statementId, lineId } = await params;
    const ctx = await withOrgAuth(slug, { requiredRole: 'ORG_ADMIN' });

    const line = await prisma.bankStatementLine.findUnique({
      where: { id: lineId },
      include: { bankStatement: true },
    });

    if (!line || line.bankStatement.organizationId !== ctx.orgId ||
      line.bankStatement.id !== statementId || line.bankStatement.bankAccountId !== bankAccountId) {
      return NextResponse.json({ error: 'Statement line not found' }, { status: 404 });
    }

    if (line.bankStatement.status === 'COMPLETED') {
      return NextResponse.json({ error: 'Cannot modify a completed reconciliation' }, { status: 400 });
    }

    const body = await request.json();
    const validated = patchSchema.parse(body);

    let result;
    switch (validated.action) {
      case 'match': {
        const matchEntries = validated.matches
          ? validated.matches
          : validated.transactionId
            ? [{ transactionId: validated.transactionId, amount: validated.amount || Math.abs(Number(line.amount)) }]
            : null;
        if (!matchEntries) {
          return NextResponse.json({ error: 'transactionId or matches required for match action' }, { status: 400 });
        }
        result = await manualMatch(lineId, matchEntries);
        break;
      }
      case 'match-bill': {
        const bill = await prisma.bill.findFirst({
          where: { id: validated.billId, organizationId: ctx.orgId },
        });
        if (!bill || !['PENDING', 'PARTIAL', 'OVERDUE'].includes(bill.status)) {
          return NextResponse.json({ error: 'Open bill not found' }, { status: 404 });
        }
        const amountSignMatches = bill.direction === 'PAYABLE'
          ? Number(line.amount) < 0
          : Number(line.amount) > 0;
        if (!amountSignMatches || validated.amount > Math.abs(Number(line.amount)) + 0.01) {
          return NextResponse.json({ error: 'Bill direction or payment amount does not match the bank line' }, { status: 400 });
        }
        const existingMatches = await prisma.bankStatementLineMatch.findMany({ where: { lineId } });
        const alreadyMatched = existingMatches.reduce((sum, match) => sum + Number(match.amount), 0);
        if (validated.amount > Math.abs(Number(line.amount)) - alreadyMatched + 0.01) {
          return NextResponse.json({ error: 'Payment amount exceeds the unmatched line amount' }, { status: 400 });
        }
        const bankAccount = await prisma.bankAccount.findUnique({ where: { id: bankAccountId } });
        if (!bankAccount || bankAccount.organizationId !== ctx.orgId) {
          return NextResponse.json({ error: 'Bank account not found' }, { status: 404 });
        }

        result = await prisma.$transaction(async (tx) => {
          const payment = await recordPayment({
            billId: bill.id,
            organizationId: ctx.orgId,
            amount: validated.amount,
            transactionDate: line.transactionDate,
            cashAccountId: bankAccount.accountId,
            description: line.description,
            referenceNumber: line.referenceNumber,
            paymentMethod: 'OTHER',
          }, tx);
          await recalculateBillStatus(bill.id, tx);
          await tx.bankStatementLineMatch.create({
            data: {
              lineId,
              transactionId: payment.transactionId,
              amount: validated.amount,
              confidence: 'MANUAL',
            },
          });
          const matches = await tx.bankStatementLineMatch.findMany({ where: { lineId } });
          const matchedTotal = matches.reduce((sum, match) => sum + Number(match.amount), 0);
          return tx.bankStatementLine.update({
            where: { id: lineId },
            data: {
              matchConfidence: 'MANUAL',
              status: Math.abs(matchedTotal - Math.abs(Number(line.amount))) < 0.01 ? 'MATCHED' : 'UNMATCHED',
            },
          });
        });
        break;
      }
      case 'unmatch':
        result = await unmatchLine(lineId);
        break;
      case 'remove-match':
        result = await removeMatch(validated.matchId);
        break;
      case 'skip':
        result = await skipLine(lineId, validated.notes);
        break;
    }

    return NextResponse.json(result);
  } catch (error: any) {
    if (error instanceof AuthError) return authErrorResponse(error);
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: 'Invalid input', details: error.errors }, { status: 400 });
    }
    if (error?.message?.includes('exceeds line amount')) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    console.error('Error updating statement line:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
