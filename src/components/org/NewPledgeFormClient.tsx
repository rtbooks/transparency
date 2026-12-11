'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { trackEvent } from '@/lib/analytics';
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form';
import { Loader2, CheckCircle, Target, CreditCard, Smartphone, Mail, Link2, Building2, Plus } from 'lucide-react';
import { useToast } from '@/hooks/use-toast';
import { formatCurrency } from '@/lib/utils/account-tree';
import { VenmoQRCode } from '@/components/donations/VenmoQRCode';
import { meetsStripeMinimum, STRIPE_MINIMUM_USD } from '@/lib/stripe-minimum';
import {
  calculateFeeAmount,
  calculateFeeInclusiveTotal,
} from '@/lib/payment-fees';

const donationSchema = z.object({
  amount: z.number().optional(),
  donorMessage: z.string().optional(),
});

type DonationFormData = z.infer<typeof donationSchema>;

type PaymentMethodType =
  | 'STRIPE'
  | 'VENMO'
  | 'PAYPAL'
  | 'CHECK'
  | 'CASH'
  | 'CASH_APP'
  | 'ZELLE'
  | 'BANK_TRANSFER'
  | 'OTHER';

interface PaymentMethodInfo {
  id: string;
  type: PaymentMethodType;
  label: string | null;
  instructions: string | null;
  handle: string | null;
  payableTo: string | null;
  mailingAddress: string | null;
  feePercent: number;
  feeFixed: number;
}

const METHOD_ICONS: Record<PaymentMethodType, React.ElementType> = {
  STRIPE: CreditCard,
  VENMO: Smartphone,
  PAYPAL: Link2,
  CHECK: Mail,
  CASH: Building2,
  CASH_APP: Smartphone,
  ZELLE: Building2,
  BANK_TRANSFER: Building2,
  OTHER: Plus,
};

const METHOD_LABELS: Record<PaymentMethodType, string> = {
  STRIPE: 'Credit / Debit Card',
  VENMO: 'Venmo',
  PAYPAL: 'PayPal',
  CHECK: 'Check',
  CASH: 'Cash',
  CASH_APP: 'Cash App',
  ZELLE: 'Zelle',
  BANK_TRANSFER: 'Bank Transfer',
  OTHER: 'Other',
};

interface NewPledgeFormClientProps {
  organizationSlug: string;
  organizationName: string;
  initialCampaignId?: string;
}

export function NewPledgeFormClient({
  organizationSlug,
  organizationName,
  initialCampaignId,
}: NewPledgeFormClientProps) {
  const router = useRouter();
  const { toast } = useToast();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [donationCreated, setDonationCreated] = useState(false);
  const [selectedCampaignId, setSelectedCampaignId] = useState<string | null>(null);
  const [campaigns, setCampaigns] = useState<any[]>([]);
  const [loadingCampaigns, setLoadingCampaigns] = useState(true);
  const [unitCount, setUnitCount] = useState(1);
  const [amountInput, setAmountInput] = useState('');
  const [selectedTierId, setSelectedTierId] = useState<string | null>(null);
  const [eventQuantities, setEventQuantities] = useState<Record<string, number>>({});
  const [paymentMethods, setPaymentMethods] = useState<PaymentMethodInfo[]>([]);
  const [createdDonationAmount, setCreatedDonationAmount] = useState(0);
  const [createdDonationId, setCreatedDonationId] = useState<string | null>(null);
  const [createdLineItems, setCreatedLineItems] = useState<{ campaignItemId: string; quantity: number }[] | undefined>();
  const [stripeLoading, setStripeLoading] = useState(false);
  const [isAnonymous, setIsAnonymous] = useState(false);

  useEffect(() => {
    async function fetchCampaigns() {
      try {
        const res = await fetch(`/api/organizations/${organizationSlug}/campaigns`);
        if (res.ok) {
          const data = await res.json();
          const activeCampaigns = (data.campaigns || []).filter((c: any) => c.status === 'ACTIVE');
          setCampaigns(activeCampaigns);
          // Auto-select campaign if initialCampaignId is provided
          if (initialCampaignId) {
            const match = activeCampaigns.find((c: any) => c.id === initialCampaignId);
            if (match) setSelectedCampaignId(match.id);
          }
        }
      } catch (e) {
        // Ignore — campaigns are optional
      } finally {
        setLoadingCampaigns(false);
      }
    }
    fetchCampaigns();
  }, [organizationSlug, initialCampaignId]);

  useEffect(() => {
    async function fetchPaymentMethods() {
      try {
        const res = await fetch(`/api/organizations/${organizationSlug}/payment-methods`);
        if (res.ok) {
          const data = await res.json();
          setPaymentMethods(data.paymentMethods || []);
        }
      } catch {
        // Ignore — payment methods may not be configured
      }
    }
    fetchPaymentMethods();
  }, [organizationSlug]);

  const form = useForm<DonationFormData>({
    resolver: zodResolver(donationSchema),
    defaultValues: {
      amount: undefined,
      donorMessage: '',
    },
  });

  const selectedCampaign = campaigns.find(c => c.id === selectedCampaignId);
  const isFixedUnit = selectedCampaign?.campaignType === 'FIXED_UNIT';
  const isTiered = selectedCampaign?.campaignType === 'TIERED';
  const isEvent = selectedCampaign?.campaignType === 'EVENT';

  // Compute event total from selected quantities
  const eventTotal = isEvent
    ? (selectedCampaign?.items || []).reduce((sum: number, item: any) => {
        const qty = eventQuantities[item.id] || 0;
        return sum + qty * Number(item.price);
      }, 0)
    : 0;

  // Group event items by category
  const eventItemsByCategory = isEvent
    ? (selectedCampaign?.items || []).reduce((groups: Record<string, any[]>, item: any) => {
        const cat = item.category || 'Items';
        if (!groups[cat]) groups[cat] = [];
        groups[cat].push(item);
        return groups;
      }, {} as Record<string, any[]>)
    : {};

  const onSubmit = async (data: DonationFormData) => {
    try {
      setIsSubmitting(true);

      // Compute final amount based on campaign type
      let finalAmount = amountInput === '' ? 0 : Number(amountInput);
      let lineItems: { campaignItemId: string; quantity: number }[] | undefined;
      if (isFixedUnit && selectedCampaign?.unitPrice) {
        finalAmount = selectedCampaign.unitPrice * unitCount;
      } else if (isTiered && selectedTierId) {
        const tier = selectedCampaign?.tiers?.find((t: any) => t.id === selectedTierId);
        if (tier) finalAmount = tier.amount;
      } else if (isEvent) {
        finalAmount = eventTotal;
        lineItems = Object.entries(eventQuantities)
          .filter(([, qty]) => qty > 0)
          .map(([campaignItemId, quantity]) => ({ campaignItemId, quantity }));
        if (lineItems.length === 0) {
          toast({ title: 'Error', description: 'Please select at least one item', variant: 'destructive' });
          setIsSubmitting(false);
          return;
        }
      }

      if (!Number.isFinite(finalAmount) || finalAmount <= 0) {
        toast({ title: 'Error', description: 'Please enter a valid amount', variant: 'destructive' });
        setIsSubmitting(false);
        return;
      }

      // Auto-generate description from campaign context
      let description = selectedCampaign?.name || 'Donation';
      if (isFixedUnit) {
        description = `${unitCount} ${selectedCampaign?.unitLabel || 'unit'}(s) — ${selectedCampaign?.name}`;
      } else if (isTiered && selectedTierId) {
        const tier = selectedCampaign?.tiers?.find((t: any) => t.id === selectedTierId);
        description = `${tier?.name || 'Tier'} — ${selectedCampaign?.name}`;
      } else if (isEvent && lineItems) {
        const itemNames = lineItems.map(li => {
          const item = selectedCampaign?.items?.find((i: any) => i.id === li.campaignItemId);
          return `${li.quantity}× ${item?.name || 'Item'}`;
        }).join(', ');
        description = `${itemNames} — ${selectedCampaign?.name}`;
      }

      const response = await fetch(
        `/api/organizations/${organizationSlug}/donations`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            type: 'PLEDGE',
            amount: finalAmount,
            description,
            donorMessage: data.donorMessage || undefined,
            isAnonymous,
            campaignId: selectedCampaignId || null,
            unitCount: isFixedUnit ? unitCount : null,
            tierId: isTiered ? selectedTierId : null,
            lineItems: isEvent ? lineItems : undefined,
          }),
        }
      );

      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.error || 'Failed to create donation');
      }

      const donation = await response.json();
      setDonationCreated(true);
      setCreatedDonationAmount(finalAmount);
      setCreatedDonationId(donation.id || null);
      setCreatedLineItems(lineItems);
      trackEvent('donation_created', {
        type: 'PLEDGE',
        amount: finalAmount,
        orgSlug: organizationSlug,
        campaignId: selectedCampaignId || undefined,
      });
      toast({
        title: 'Pledge Created!',
        description: 'Your donation pledge has been recorded.',
      });
    } catch (error) {
      console.error('Error creating donation:', error);
      toast({
        title: 'Error',
        description:
          error instanceof Error ? error.message : 'Failed to create donation',
        variant: 'destructive',
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  if (donationCreated) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-12 sm:px-6 lg:px-8">
        <div className="rounded-lg border bg-white p-8 text-center">
          <CheckCircle className="mx-auto h-16 w-16 text-green-600" />
          <h2 className="mt-4 text-2xl font-bold text-gray-900">
            Choose How to Complete Your Donation
          </h2>
          <p className="mt-2 text-gray-600">
            Your pledge to {organizationName} has been saved. You can pay now using one of the options below, or return and pay later from My Donations.
          </p>

          {paymentMethods.length > 0 ? (
            <div className="mt-6 space-y-3 text-left">
              <h3 className="font-semibold text-gray-900">
                Pay Now
              </h3>
              {paymentMethods.map((method) => {
                const Icon = METHOD_ICONS[method.type] || Plus;
                return (
                  <div key={method.id} className="rounded-lg border border-gray-200 bg-gray-50 p-4">
                    <div className="flex items-center gap-2">
                      <Icon className="h-5 w-5 text-gray-600" />
                      <span className="font-medium text-gray-900">
                        {method.label || METHOD_LABELS[method.type]}
                      </span>
                    </div>
                    {method.handle && (
                      <p className="mt-1 text-sm text-gray-700">
                        Send to: <span className="font-medium">{method.handle}</span>
                      </p>
                    )}
                    {method.payableTo && (
                      <p className="mt-1 text-sm text-gray-700">
                        Make payable to: <span className="font-medium">{method.payableTo}</span>
                      </p>
                    )}
                    {method.mailingAddress && (
                      <p className="mt-1 whitespace-pre-wrap text-sm text-gray-700">
                        Mail to: {method.mailingAddress}
                      </p>
                    )}
                    {method.instructions && (
                      <p className="mt-1 whitespace-pre-wrap text-sm text-gray-600">
                        {method.instructions}
                      </p>
                    )}
                    {method.type === 'VENMO' && method.handle && (() => {
                      const total = calculateFeeInclusiveTotal(
                        createdDonationAmount,
                        method.feePercent,
                        method.feeFixed
                      );
                      const fee = calculateFeeAmount(
                        createdDonationAmount,
                        method.feePercent,
                        method.feeFixed
                      );
                      return (
                        <>
                          <VenmoQRCode
                            handle={method.handle}
                            amount={total}
                            note={`Donation to ${organizationName}`}
                            pledgeId={createdDonationId}
                          />
                          {fee > 0 && (
                            <p className="mt-2 text-xs text-gray-500">
                              A processing fee of ${fee.toFixed(2)} is included — send $
                              {total.toFixed(2)} so {organizationName} receives the full $
                              {createdDonationAmount.toFixed(2)}.
                            </p>
                          )}
                        </>
                      );
                    })()}
                    {method.type !== 'STRIPE' && (
                      <p className="mt-3 text-xs italic text-gray-400">
                        Your donation will be recorded by the organization once they confirm receipt.
                      </p>
                    )}
                    {method.type === 'STRIPE' && (() => {
                      const total = calculateFeeInclusiveTotal(
                        createdDonationAmount,
                        method.feePercent,
                        method.feeFixed
                      );
                      const fee = calculateFeeAmount(
                        createdDonationAmount,
                        method.feePercent,
                        method.feeFixed
                      );
                      const canPayByCard = meetsStripeMinimum(createdDonationAmount);
                      return (
                        <div className="mt-3 space-y-2">
                          {!canPayByCard && (
                            <p className="text-sm text-amber-700" role="status">
                              Card payments require a donation of at least ${STRIPE_MINIMUM_USD.toFixed(2)}. Choose another payment method or increase your donation.
                            </p>
                          )}
                          <p className="text-xs text-gray-500">
                            A processing fee of ${fee.toFixed(2)} will be added — you&apos;ll pay ${total.toFixed(2)} so {organizationName} receives the full ${createdDonationAmount.toFixed(2)}.
                          </p>
                          <Button
                            size="sm"
                            className="w-full"
                            disabled={stripeLoading || !canPayByCard}
                            onClick={async () => {
                              setStripeLoading(true);
                              try {
                                const res = await fetch(
                                  `/api/organizations/${organizationSlug}/donations/checkout`,
                                  {
                                    method: 'POST',
                                    headers: { 'Content-Type': 'application/json' },
                                    body: JSON.stringify({
                                      amount: createdDonationAmount,
                                      campaignId: selectedCampaignId || undefined,
                                      donationId: createdDonationId || undefined,
                                      isAnonymous,
                                      lineItems: createdLineItems || undefined,
                                    }),
                                  }
                                );
                                if (!res.ok) {
                                  const body = await res.json();
                                  throw new Error(body.error || 'Failed to start checkout');
                                }
                                const { url } = await res.json();
                                if (url) window.location.href = url;
                              } catch (err) {
                                toast({
                                  title: 'Error',
                                  description: err instanceof Error ? err.message : 'Checkout failed',
                                  variant: 'destructive',
                                });
                                setStripeLoading(false);
                              }
                            }}
                          >
                            {stripeLoading ? (
                              <Loader2 className="mr-1 h-3 w-3 animate-spin" />
                            ) : (
                              <CreditCard className="mr-1 h-3 w-3" />
                            )}
                            Pay ${total.toFixed(2)} with Card
                          </Button>
                        </div>
                      );
                    })()}
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="mt-6 rounded-lg border border-gray-200 bg-gray-50 p-6 text-left">
              <p className="text-sm text-gray-600">
                Please contact the organization for payment submission details.
              </p>
            </div>
          )}

          <div className="mt-6 flex justify-center gap-3">
            <Button
              variant="outline"
              onClick={() => router.push(`/org/${organizationSlug}/my-donations`)}
            >
              I&apos;ll Pay Later
            </Button>
            <Button onClick={() => setDonationCreated(false)}>
              Create Another
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-2xl px-4 py-12 sm:px-6 lg:px-8">
      <div className="mb-8">
        <h1 className="text-3xl font-bold text-gray-900">Make a Donation</h1>
        <p className="mt-2 text-gray-600">
          Enter your donation details, then choose whether to pay now or later.
        </p>
      </div>

      <div className="rounded-lg border bg-white p-6">
        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-6">
            {/* Campaign Picker — hidden when campaign is pre-selected */}
            {!loadingCampaigns && campaigns.length > 0 && !initialCampaignId && (
              <div className="space-y-3">
                <label className="text-sm font-medium">
                  Direct Your Donation (Optional)
                </label>
                <div className="grid gap-3 sm:grid-cols-2">
                  <button
                    type="button"
                    onClick={() => setSelectedCampaignId(null)}
                    className={`rounded-lg border p-4 text-left transition-colors ${
                      !selectedCampaignId
                        ? 'border-green-500 bg-green-50 ring-2 ring-green-200'
                        : 'border-gray-200 hover:border-gray-300'
                    }`}
                  >
                    <p className="font-medium text-gray-900">General Donation</p>
                    <p className="mt-1 text-xs text-gray-500">
                      Support the organization&apos;s overall mission
                    </p>
                  </button>
                  {campaigns.map((campaign) => (
                    <button
                      key={campaign.id}
                      type="button"
                      onClick={() => {
                        setSelectedCampaignId(campaign.id);
                        setUnitCount(1);
                        setSelectedTierId(null);
                        setEventQuantities({});
                      }}
                      className={`rounded-lg border p-4 text-left transition-colors ${
                        selectedCampaignId === campaign.id
                          ? 'border-green-500 bg-green-50 ring-2 ring-green-200'
                          : 'border-gray-200 hover:border-gray-300'
                      }`}
                    >
                      <div className="flex items-center gap-2">
                        <Target className="h-4 w-4 text-green-600" />
                        <p className="font-medium text-gray-900">{campaign.name}</p>
                      </div>
                      {campaign.campaignType === 'FIXED_UNIT' && (
                        <p className="mt-1 text-xs text-blue-600">
                          {formatCurrency(campaign.unitPrice)} per {campaign.unitLabel || 'unit'}
                          {campaign.maxUnits ? ` · ${campaign.maxUnits} available` : ''}
                        </p>
                      )}
                      {campaign.campaignType === 'TIERED' && campaign.tiers?.length > 0 && (
                        <p className="mt-1 text-xs text-purple-600">
                          {campaign.tiers.length} tier{campaign.tiers.length !== 1 ? 's' : ''} available
                        </p>
                      )}
                      {campaign.campaignType === 'EVENT' && campaign.items?.length > 0 && (
                        <p className="mt-1 text-xs text-amber-600">
                          {campaign.items.length} item{campaign.items.length !== 1 ? 's' : ''} available
                        </p>
                      )}
                      {campaign.description && (
                        <p className="mt-1 text-xs text-gray-500 line-clamp-2">
                          {campaign.description}
                        </p>
                      )}
                      {campaign.targetAmount && (
                        <div className="mt-2">
                          <div className="h-2 w-full overflow-hidden rounded-full bg-gray-200">
                            <div
                              className="h-full rounded-full bg-green-500"
                              style={{ width: `${campaign.progressPercent || 0}%` }}
                            />
                          </div>
                          <p className="mt-1 text-xs text-gray-500">
                            {formatCurrency(campaign.amountRaised)} of{' '}
                            {formatCurrency(campaign.targetAmount)} raised
                          </p>
                        </div>
                      )}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* FIXED_UNIT: Unit quantity selector */}
            {isFixedUnit && selectedCampaign && (
              <div className="space-y-2 rounded-lg border border-blue-200 bg-blue-50 p-4">
                <label className="text-sm font-medium text-blue-800">
                  How many {selectedCampaign.unitLabel || 'unit'}(s)?
                </label>
                <div className="flex items-center gap-3">
                  <Input
                    type="number"
                    min="1"
                    max={selectedCampaign.allowMultiUnit ? (selectedCampaign.maxUnits || 999) : 1}
                    step="1"
                    value={unitCount}
                    onChange={(e) => setUnitCount(Math.max(1, parseInt(e.target.value) || 1))}
                    className="w-24"
                    disabled={!selectedCampaign.allowMultiUnit}
                  />
                  <span className="text-sm text-blue-700">
                    × {formatCurrency(selectedCampaign.unitPrice)} = {formatCurrency(selectedCampaign.unitPrice * unitCount)}
                  </span>
                </div>
                {selectedCampaign.maxUnits && (
                  <p className="text-xs text-blue-600">
                    {selectedCampaign.unitsRemaining ?? selectedCampaign.maxUnits} of {selectedCampaign.maxUnits} remaining
                  </p>
                )}
              </div>
            )}

            {/* TIERED: Tier picker */}
            {isTiered && selectedCampaign?.tiers?.length > 0 && (
              <div className="space-y-2">
                <label className="text-sm font-medium">Select a Tier</label>
                <div className="grid gap-2">
                  {selectedCampaign.tiers.map((tier: any) => (
                    <button
                      key={tier.id}
                      type="button"
                      onClick={() => setSelectedTierId(tier.id)}
                      className={`flex items-center justify-between rounded-lg border p-3 text-left transition-colors ${
                        selectedTierId === tier.id
                          ? 'border-purple-500 bg-purple-50 ring-2 ring-purple-200'
                          : 'border-gray-200 hover:border-gray-300'
                      }`}
                    >
                      <div>
                        <p className="font-medium">{tier.name}</p>
                        {tier.maxSlots && (
                          <p className="text-xs text-gray-500">
                            {tier.maxSlots - (tier.slotsFilled || 0)} of {tier.maxSlots} slots remaining
                          </p>
                        )}
                      </div>
                      <p className="text-lg font-bold text-purple-700">
                        {formatCurrency(tier.amount)}
                      </p>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* EVENT: Item selector with quantities */}
            {isEvent && selectedCampaign?.items?.length > 0 && (
              <div className="space-y-4">
                <label className="text-sm font-medium">Select Items</label>
                {Object.entries(eventItemsByCategory).map(([category, items]) => (
                  <div key={category} className="space-y-2">
                    <p className="text-sm font-medium text-amber-800">{category}</p>
                    {(items as any[]).map((item: any) => {
                      const qty = eventQuantities[item.id] || 0;
                      const maxQty = item.maxPerOrder || item.maxQuantity || 99;
                      return (
                        <div
                          key={item.id}
                          className={`flex items-center justify-between rounded-lg border p-3 transition-colors ${
                            qty > 0
                              ? 'border-amber-400 bg-amber-50'
                              : 'border-gray-200'
                          }`}
                        >
                          <div className="flex-1">
                            <p className="font-medium text-gray-900">
                              {item.name}
                              {item.isRequired && (
                                <span className="ml-1 text-xs text-red-500">*</span>
                              )}
                            </p>
                            {item.description && (
                              <p className="text-xs text-gray-500">{item.description}</p>
                            )}
                          </div>
                          <div className="flex items-center gap-3">
                            <span className="text-sm font-semibold text-gray-700">
                              {formatCurrency(Number(item.price))}
                            </span>
                            <div className="flex items-center gap-1">
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                className="h-8 w-8 p-0"
                                disabled={qty <= 0}
                                onClick={() =>
                                  setEventQuantities(prev => ({ ...prev, [item.id]: Math.max(0, qty - 1) }))
                                }
                              >
                                −
                              </Button>
                              <span className="w-8 text-center text-sm font-medium">{qty}</span>
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                className="h-8 w-8 p-0"
                                disabled={qty >= maxQty}
                                onClick={() =>
                                  setEventQuantities(prev => ({ ...prev, [item.id]: Math.min(maxQty, qty + 1) }))
                                }
                              >
                                +
                              </Button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ))}
                {eventTotal > 0 && (
                  <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-right">
                    <span className="text-sm text-amber-800">Total: </span>
                    <span className="text-lg font-bold text-amber-900">{formatCurrency(eventTotal)}</span>
                  </div>
                )}
              </div>
            )}

            {/* Amount field — hidden for constrained campaigns */}
            {!isFixedUnit && !isTiered && !isEvent && (
              <FormField
              control={form.control}
              name="amount"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Amount ($)</FormLabel>
                  <FormControl>
                    <div className="relative">
                      <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-gray-500">
                        $
                      </span>
                      <Input
                        type="text"
                        inputMode="decimal"
                        autoComplete="off"
                        placeholder="0.00"
                        {...field}
                        value={amountInput}
                        className="pl-7"
                        onChange={(e) => {
                          const value = e.target.value;
                          if (!/^\d*\.?\d*$/.test(value)) return;
                          setAmountInput(value);
                          field.onChange(value === '' || value.endsWith('.') ? undefined : Number(value));
                        }}
                      />
                    </div>
                  </FormControl>
                  <FormDescription>
                    The amount you intend to donate
                  </FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />
            )}

            <FormField
              control={form.control}
              name="donorMessage"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Personal Message (Optional)</FormLabel>
                  <FormControl>
                    <Textarea
                      placeholder="A message to the organization..."
                      rows={2}
                      {...field}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            {selectedCampaignId && (
              <label className="flex items-start gap-3 rounded-md border p-3 text-sm">
                <input
                  type="checkbox"
                  checked={isAnonymous}
                  onChange={(event) => setIsAnonymous(event.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-gray-300"
                />
                <span>
                  <span className="font-medium text-gray-900">Make my donation anonymous</span>
                  <span className="mt-1 block text-gray-500">Your donation amount will still appear on the campaign page under “Anonymous,” without your name or other identifying information.</span>
                </span>
              </label>
            )}

            <div className="flex gap-3 pt-4">
              <Button type="submit" disabled={isSubmitting}>
                {isSubmitting && (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                )}
                Next
              </Button>
            </div>
          </form>
        </Form>
      </div>
    </div>
  );
}
