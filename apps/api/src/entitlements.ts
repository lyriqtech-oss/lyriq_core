import { BadRequestException, Body, Controller, Inject, Injectable, Post, Req, UseGuards } from '@nestjs/common';
import type { Pool } from 'pg';
import { z } from 'zod';
import { IdentityGuard, IdentityRequest } from './identity';

const checkInput = z.object({
  organizationId: z.string().uuid(),
  product: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/),
  feature: z.string().regex(/^[a-z][a-z0-9._-]*$/),
}).strict();

@Injectable()
export class EntitlementsService {
  constructor(@Inject('PG_POOL') private readonly pool: Pool) {}
  async check(identity: { issuer: string; subject: string }, input: unknown) {
    const parsed = checkInput.safeParse(input);
    if (!parsed.success) throw new BadRequestException('Invalid entitlement request');
    const { organizationId, product, feature } = parsed.data;
    const result = await this.pool.query(
      `SELECT pv.features -> $4 AS feature_value
       FROM core.organization_members m
       JOIN core.user_references u ON u.id = m.user_id
       JOIN core.organizations o ON o.id = m.organization_id AND o.archived_at IS NULL
       JOIN core.entitlements e ON e.organization_id = m.organization_id
       JOIN core.products p ON p.id = e.product_id
       JOIN core.plan_versions pv ON pv.id = e.plan_version_id AND pv.product_id = p.id
       LEFT JOIN core.subscriptions s ON s.id = e.subscription_id AND s.organization_id = e.organization_id
       WHERE m.organization_id = $1 AND u.identity_issuer = $2 AND u.identity_subject = $3
         AND p.slug = $5 AND p.state <> 'disabled'
         AND e.valid_from <= now() AND (e.valid_until IS NULL OR e.valid_until > now())
         AND (e.subscription_id IS NULL OR
           (s.status IN ('active', 'trialing') AND
            (s.current_period_end IS NULL OR s.current_period_end > now())))
       ORDER BY e.valid_from DESC LIMIT 1`,
      [organizationId, identity.issuer, identity.subject, feature, product]);
    const value: unknown = result.rows[0]?.feature_value;
    return { allowed: value === true || (typeof value === 'number' && value > 0), value: value ?? null };
  }
}

@Controller('v1/entitlements')
@UseGuards(IdentityGuard)
export class EntitlementsController {
  constructor(private readonly entitlements: EntitlementsService) {}
  @Post('check') check(@Req() request: IdentityRequest, @Body() body: unknown) {
    return this.entitlements.check(request.identity!, body);
  }
}
