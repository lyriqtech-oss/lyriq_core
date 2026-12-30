import postgres from 'npm:postgres@3.4.3'
import Stripe from 'npm:stripe@22'

const databaseUrl = Deno.env.get('SUPABASE_DB_URL')
const stripeKey = Deno.env.get('STRIPE_SECRET_KEY')
const signingSecret = Deno.env.get('STRIPE_WEBHOOK_SIGNING_SECRET')
const sql = databaseUrl ? postgres(databaseUrl, { max: 1, prepare: false }) : null
// This phase deliberately refuses live credentials in a production-hosted project.
const stripe = stripeKey?.startsWith('sk_test_') ? new Stripe(stripeKey) : null
const cryptoProvider = Stripe.createSubtleCryptoProvider()

export default {
  async fetch(request: Request) {
    if (request.method !== 'POST') return Response.json({ error: 'Method not allowed' }, { status: 405 })
    if (!sql || !stripe || !signingSecret) return Response.json({ error: 'Not configured' }, { status: 503 })
    const signature = request.headers.get('stripe-signature')
    if (!signature) return Response.json({ error: 'Missing signature' }, { status: 400 })

    let event: Stripe.Event
    try {
      event = await stripe.webhooks.constructEventAsync(
        await request.text(), signature, signingSecret, undefined, cryptoProvider)
    } catch {
      return Response.json({ error: 'Invalid signature' }, { status: 400 })
    }

    try {
      if (!['customer.subscription.created', 'customer.subscription.updated', 'customer.subscription.deleted'].includes(event.type))
        return Response.json({ received: true })
      // Stripe can deliver snapshots out of order. Read the current subscription
      // after validating the event rather than trusting an older event snapshot.
      const subscription = await stripe.subscriptions.retrieve((event.data.object as Stripe.Subscription).id)
      if (typeof subscription.customer !== 'string' || subscription.items.data.length !== 1)
        return Response.json({ error: 'Unsupported subscription structure' }, { status: 422 })
      const item = subscription.items.data[0]
      const priceId = item.price.id
      const customerId = subscription.customer
      const periodEnd = item.current_period_end ? new Date(item.current_period_end * 1000) : null
      const result = await sql.begin(async tx => {
        const events = await tx`INSERT INTO core.billing_events(provider, provider_event_id, event_type)
          VALUES ('stripe', ${event.id}, ${event.type}) ON CONFLICT DO NOTHING RETURNING provider_event_id`
        if (!events.length) return 'duplicate'
        const mapping = await tx`SELECT bc.organization_id, bp.id AS billing_price_id
          FROM core.billing_customers bc CROSS JOIN core.billing_prices bp
          WHERE bc.provider = 'stripe' AND bc.provider_customer_id = ${customerId}
            AND bp.provider = 'stripe' AND bp.provider_price_id = ${priceId}`
        if (!mapping.length) throw new Error('Unknown Stripe customer or price')
        const status = subscription.status
        if (!['incomplete', 'incomplete_expired', 'trialing', 'active', 'past_due', 'canceled', 'unpaid', 'paused'].includes(status))
          throw new Error('Unknown subscription status')
        const updated = await tx`INSERT INTO core.subscriptions(id, organization_id, billing_price_id,
            provider_subscription_id, status, current_period_end, cancel_at_period_end, last_event_created)
          VALUES (${crypto.randomUUID()}, ${mapping[0].organization_id}, ${mapping[0].billing_price_id},
            ${subscription.id}, ${status}, ${periodEnd}, ${subscription.cancel_at_period_end}, ${event.created})
          ON CONFLICT (provider_subscription_id) DO UPDATE SET
            billing_price_id = EXCLUDED.billing_price_id, status = EXCLUDED.status,
            current_period_end = EXCLUDED.current_period_end,
            cancel_at_period_end = EXCLUDED.cancel_at_period_end,
            last_event_created = EXCLUDED.last_event_created, updated_at = now()
          WHERE core.subscriptions.last_event_created <= EXCLUDED.last_event_created
            AND core.subscriptions.organization_id = EXCLUDED.organization_id
          RETURNING id`
        if (updated.length) {
          const subscriptionId = updated[0].id as string
          if (status === 'active' || status === 'trialing') {
            await tx`INSERT INTO core.entitlements(id, organization_id, product_id, plan_version_id, subscription_id)
              SELECT ${crypto.randomUUID()}, ${mapping[0].organization_id}, pv.product_id, pv.id, ${subscriptionId}
              FROM core.billing_prices bp JOIN core.plan_versions pv ON pv.id = bp.plan_version_id
              WHERE bp.id = ${mapping[0].billing_price_id}
              ON CONFLICT (subscription_id) DO UPDATE SET
                product_id = EXCLUDED.product_id, plan_version_id = EXCLUDED.plan_version_id,
                valid_from = now(), valid_until = NULL`
          } else {
            await tx`UPDATE core.entitlements
              SET valid_until = greatest(now(), valid_from + interval '1 microsecond')
              WHERE subscription_id = ${subscriptionId} AND valid_until IS NULL`
          }
        }
        await tx`UPDATE core.billing_events SET processed_at = now()
          WHERE provider = 'stripe' AND provider_event_id = ${event.id}`
        return 'processed'
      })
      return Response.json({ received: true, result })
    } catch (error) {
      console.error('Stripe event processing failed', error instanceof Error ? error.message : 'Unknown error')
      return Response.json({ error: 'Processing failed' }, { status: 500 })
    }
  },
}

