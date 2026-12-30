import { BadRequestException, Body, Controller, Delete, ForbiddenException, Inject, Injectable, Param, Patch, Req, UseGuards } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { Identity, IdentityGuard, IdentityRequest } from './identity';
import { mayManageRole } from './permissions';

const changeInput = z.object({ role: z.enum(['admin', 'manager', 'developer', 'member', 'viewer', 'billing_manager', 'security_auditor']) }).strict();
const uuid = z.string().uuid();

@Injectable()
export class MembershipsService {
  constructor(@Inject('PG_POOL') private readonly pool: Pool) {}

  async changeRole(identity: Identity, organizationId: string, memberId: string, input: unknown) {
    const parsed = changeInput.safeParse(input);
    if (!parsed.success) throw new BadRequestException('Invalid role');
    return this.mutate(identity, organizationId, memberId, parsed.data.role);
  }

  async remove(identity: Identity, organizationId: string, memberId: string) {
    return this.mutate(identity, organizationId, memberId);
  }

  private async mutate(identity: Identity, organizationId: string, memberId: string, nextRole?: string) {
    if (!uuid.safeParse(organizationId).success || !uuid.safeParse(memberId).success) throw new BadRequestException('Invalid member reference');
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const actor = await client.query(
        `SELECT u.id, m.role FROM core.user_references u
         JOIN core.organization_members m ON m.user_id=u.id
         JOIN core.organizations o ON o.id=m.organization_id
         WHERE u.identity_issuer=$1 AND u.identity_subject=$2 AND m.organization_id=$3
           AND o.archived_at IS NULL FOR UPDATE OF m`,
        [identity.issuer, identity.subject, organizationId]);
      if (!actor.rowCount) throw new ForbiddenException();
      const target = await client.query(
        `SELECT role FROM core.organization_members WHERE organization_id=$1 AND user_id=$2 FOR UPDATE`,
        [organizationId, memberId]);
      if (!target.rowCount || !mayManageRole(actor.rows[0].role as string, target.rows[0].role as string, nextRole)) throw new ForbiddenException();
      if (nextRole) {
        await client.query('UPDATE core.organization_members SET role=$3 WHERE organization_id=$1 AND user_id=$2', [organizationId, memberId, nextRole]);
      } else {
        await client.query('DELETE FROM core.organization_members WHERE organization_id=$1 AND user_id=$2', [organizationId, memberId]);
      }
      await this.audit(client, organizationId, actor.rows[0].id as string, memberId, nextRole ? 'organization.member.role.change' : 'organization.member.remove');
      await client.query('COMMIT');
      return nextRole ? { memberId, role: nextRole } : { memberId, removed: true };
    } catch (error) { await client.query('ROLLBACK'); throw error; }
    finally { client.release(); }
  }

  private async audit(client: PoolClient, organizationId: string, actorId: string, memberId: string, action: string) {
    await client.query(
      `INSERT INTO core.audit_logs(organization_id,actor_id,action,resource_type,resource_id,outcome)
       VALUES ($1,$2,$3,'member',$4,'success')`, [organizationId, actorId, action, memberId]);
  }
}

@Controller('v1/organizations/:id/members')
@UseGuards(IdentityGuard)
export class MembershipsController {
  constructor(private readonly memberships: MembershipsService) {}
  @Patch(':memberId') changeRole(@Req() request: IdentityRequest, @Param('id') id: string, @Param('memberId') memberId: string, @Body() body: unknown) {
    return this.memberships.changeRole(request.identity!, id, memberId, body);
  }
  @Delete(':memberId') remove(@Req() request: IdentityRequest, @Param('id') id: string, @Param('memberId') memberId: string) {
    return this.memberships.remove(request.identity!, id, memberId);
  }
}
