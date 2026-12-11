-- Generalize Stripe-specific fee fields so every payment method can configure
-- donor-covered processing fees (for example, Venmo business payments).
ALTER TABLE "organization_payment_methods" RENAME COLUMN "stripe_fee_percent" TO "fee_percent";
ALTER TABLE "organization_payment_methods" RENAME COLUMN "stripe_fee_fixed" TO "fee_fixed";

-- Venmo business profiles charge 1.9% + $0.10 per payment.
UPDATE "organization_payment_methods"
SET "fee_percent" = 1.9, "fee_fixed" = 0.10
WHERE "type" = 'VENMO';

-- Other methods do not have a processing fee configured.
UPDATE "organization_payment_methods"
SET "fee_percent" = 0, "fee_fixed" = 0
WHERE "type" NOT IN ('STRIPE', 'VENMO');

-- New methods get explicit type-based defaults in the payment method service.
ALTER TABLE "organization_payment_methods" ALTER COLUMN "fee_percent" SET DEFAULT 0;
ALTER TABLE "organization_payment_methods" ALTER COLUMN "fee_fixed" SET DEFAULT 0;
