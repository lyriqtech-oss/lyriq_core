import { BadRequestException, Body, ConflictException, Controller, Delete, ForbiddenException, Inject, Injectable, Param, Post, Req, UseGuards } from '@nestjs/common';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { Identity, IdentityGuard, IdentityRequest } from './identity';
import { hasPermission, mayInviteRole } from './permissions';

const roleInput = z.object({ role: z.enum(['admin', 'manager', 'developer', 'member', 'viewer', 'billing_manager', 'security_auditor']) }).strict();
const tokenInput = z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/) }).strict();
const uuid = z.string().uuid();

@Injectable()
export class InvitationsService {
  constructor(@Inject('PG_POOL') private readonly pool: Pool) {}

  async create(identity: Identity, organizationId: string, input: unknown) {
    const parsed = roleInput.safeParse(input);
    if (!uuid.safeParse(organizationId).success || !parsed.success) throw new BadRequestException('Invalid invitation request');
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const actor = await client.query(
        `SELECT u.id, m.role FROM core.user_references u
         JOIN core.organization_members m ON m.user_id = u.id
         JOIN core.organizations o ON o.id = m.organization_id
         WHERE u.identity_issuer=$1 AND u.identity_subject=$2 AND m.organization_id=$3
           AND o.archived_at IS NULL FOR SHARE OF m`,
        [identity.issuer, identity.subject, organizationId]);
      const role = actor.rows[0]?.role as string | undefined;
      if (!role || !hasPermission(role, 'members:invite') || !mayInviteRole(role, parsed.data.role)) throw new ForbiddenException();
      const token = randomBytes(32).toString('base64url');
      const tokenHash = createHash('sha256').update(token).digest('hex');
      const id = randomUUID();
      const result = await client.query(
        `INSERT INTO core.organization_invitations(id,organization_id,token_hash,role,created_by,expires_at)
         VALUES ($1,$2,$3,$4,$5,now()+interval '7 days') RETURNING id, organization_id, role, expires_at`,
        [id, organizationId, tokenHash, parsed.data.role, actor.rows[0].id]);
      await client.query(
        `INSERT INTO core.audit_logs(organization_id,actor_id,action,resource_type,resource_id,outcome)
         VALUES ($1,$2,'organization.member.invite','invitation',$3,'success')`, [organizationId, actor.rows[0].id, id]);
      await client.query('COMMIT');
      return { ...result.rows[0], token };
    } catch (error) { await client.query('ROLLBACK'); throw error; }
    finally { client.release(); }
  }

  async accept(identity: Identity, input: unknown) {
    const parsed = tokenInput.safeParse(input);
    if (!parsed.success) throw new BadRequestException('Invalid invitation token');
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const hash = createHash('sha256').update(parsed.data.token).digest('hex');
      const invitation = await client.query(
        `SELECT id, organization_id, role FROM core.organization_invitations
         WHERE token_hash=$1 AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > now()
         FOR UPDATE`, [hash]);
      if (!invitation.rowCount) throw new BadRequestException('Invitation is invalid or expired');
      const row = invitation.rows[0];
      const organization = await client.query(
        'SELECT 1 FROM core.organizations WHERE id=$1 AND archived_at IS NULL FOR SHARE',
        [row.organization_id]);
      if (!organization.rowCount) throw new BadRequestException('Invitation is invalid or expired');
      const userId = await this.resolveUser(client, identity);
      const existing = await client.query('SELECT 1 FROM core.organization_members WHERE organization_id=$1 AND user_id=$2', [row.organization_id, userId]);
      if (existing.rowCount) throw new ConflictException('Already a member');
      await client.query('INSERT INTO core.organization_members(organization_id,user_id,role) VALUES ($1,$2,$3)', [row.organization_id, userId, row.role]);
      await client.query('UPDATE core.organization_invitations SET accepted_by=$1,accepted_at=now() WHERE id=$2', [userId, row.id]);
      await client.query(
        `INSERT INTO core.audit_logs(organization_id,actor_id,action,resource_type,resource_id,outcome)
         VALUES ($1,$2,'organization.member.join','organization',$3,'success')`, [row.organization_id, userId, row.organization_id]);
      await client.query('COMMIT');
      return { organizationId: row.organization_id, role: row.role };
    } catch (error) { await client.query('ROLLBACK'); throw error; }
    finally { client.release(); }
  }

  async revoke(identity: Identity, organizationId: string, invitationId: string) {
    if (!uuid.safeParse(organizationId).success || !uuid.safeParse(invitationId).success) throw new BadRequestException('Invalid invitation reference');
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const invitation = await client.query(
        `SELECT role,accepted_at,revoked_at FROM core.organization_invitations
         WHERE id=$1 AND organization_id=$2 FOR UPDATE`, [invitationId, organizationId]);
      const actor = await client.query(
        `SELECT u.id,m.role FROM core.user_references u
         JOIN core.organization_members m ON m.user_id=u.id
         JOIN core.organizations o ON o.id=m.organization_id
         WHERE u.identity_issuer=$1 AND u.identity_subject=$2 AND m.organization_id=$3
           AND o.archived_at IS NULL FOR SHARE OF m`,
        [identity.issuer, identity.subject, organizationId]);
      const role = actor.rows[0]?.role as string | undefined;
      const invitedRole = invitation.rows[0]?.role as string | undefined;
      if (!role || !invitedRole || !hasPermission(role, 'members:invite') || !mayInviteRole(role, invitedRole)) throw new ForbiddenException();
      if (invitation.rows[0].accepted_at || invitation.rows[0].revoked_at) throw new ConflictException('Invitation is no longer pending');
      await client.query('UPDATE core.organization_invitations SET revoked_at=now() WHERE id=$1', [invitationId]);
      await client.query(
        `INSERT INTO core.audit_logs(organization_id,actor_id,action,resource_type,resource_id,outcome)
         VALUES ($1,$2,'organization.member.invitation.revoke','invitation',$3,'success')`,
        [organizationId, actor.rows[0].id, invitationId]);
      await client.query('COMMIT');
      return { invitationId, revoked: true };
    } catch (error) { await client.query('ROLLBACK'); throw error; }
    finally { client.release(); }
  }

  private async resolveUser(client: PoolClient, identity: Identity): Promise<string> {
    const result = await client.query(
      `INSERT INTO core.user_references(id,identity_issuer,identity_subject) VALUES ($1,$2,$3)
       ON CONFLICT (identity_issuer,identity_subject) DO UPDATE SET identity_subject=EXCLUDED.identity_subject RETURNING id`,
      [randomUUID(), identity.issuer, identity.subject]);
    return result.rows[0].id as string;
  }
}

@Controller('v1')
@UseGuards(IdentityGuard)
export class InvitationsController {
  constructor(private readonly invitations: InvitationsService) {}
  @Post('organizations/:id/invitations') create(@Req() request: IdentityRequest, @Param('id') id: string, @Body() body: unknown) {
    return this.invitations.create(request.identity!, id, body);
  }
  @Post('invitations/accept') accept(@Req() request: IdentityRequest, @Body() body: unknown) {
    return this.invitations.accept(request.identity!, body);
  }
  @Delete('organizations/:id/invitations/:invitationId') revoke(@Req() request: IdentityRequest, @Param('id') id: string, @Param('invitationId') invitationId: string) {
    return this.invitations.revoke(request.identity!, id, invitationId);
  }
}
