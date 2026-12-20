import { BadRequestException, Body, Controller, ForbiddenException, Get, Inject, Injectable, Param, Patch, Post, Req, UseGuards } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { IdentityGuard, IdentityRequest } from './identity';
import { hasPermission } from './permissions';

const createOrganization = z.object({
  slug: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/).max(80),
  name: z.string().trim().min(1).max(160),
  kind: z.enum(['personal', 'team', 'business', 'education', 'enterprise']),
}).strict();
const updateOrganization = z.object({ name: z.string().trim().min(1).max(160) }).strict();

@Injectable()
export class OrganizationsService {
  constructor(@Inject('PG_POOL') private readonly pool: Pool) {}

  async create(identity: { issuer: string; subject: string }, input: unknown) {
    const parsed = createOrganization.safeParse(input);
    if (!parsed.success) throw new BadRequestException('Invalid organization input');
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const userId = await this.resolveUser(client, identity);
      const organizationId = randomUUID();
      const result = await client.query(
        'INSERT INTO core.organizations(id, slug, name, kind, owner_id) VALUES ($1,$2,$3,$4,$5) RETURNING id, slug, name, kind',
        [organizationId, parsed.data.slug, parsed.data.name, parsed.data.kind, userId],
      );
      await client.query('INSERT INTO core.organization_members(organization_id,user_id,role) VALUES ($1,$2,$3)', [organizationId, userId, 'owner']);
      await client.query('INSERT INTO core.audit_logs(organization_id,actor_id,action,resource_type,resource_id,outcome) VALUES ($1,$2,$3,$4,$5,$6)', [organizationId, userId, 'organization.create', 'organization', organizationId, 'success']);
      await client.query('COMMIT');
      return result.rows[0];
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally { client.release(); }
  }

  async list(identity: { issuer: string; subject: string }) {
    const result = await this.pool.query(
      `SELECT o.id, o.slug, o.name, o.kind, m.role FROM core.organizations o
       JOIN core.organization_members m ON m.organization_id = o.id
       JOIN core.user_references u ON u.id = m.user_id
       WHERE u.identity_issuer = $1 AND u.identity_subject = $2 AND o.archived_at IS NULL
       ORDER BY o.created_at DESC LIMIT 100`, [identity.issuer, identity.subject]);
    return result.rows;
  }

  async get(identity: { issuer: string; subject: string }, organizationId: string) {
    if (!z.string().uuid().safeParse(organizationId).success) throw new BadRequestException('Invalid organization ID');
    const result = await this.pool.query(
      `SELECT o.id, o.slug, o.name, o.kind, m.role FROM core.organizations o
       JOIN core.organization_members m ON m.organization_id = o.id
       JOIN core.user_references u ON u.id = m.user_id
       WHERE o.id = $1 AND u.identity_issuer = $2 AND u.identity_subject = $3 AND o.archived_at IS NULL`,
      [organizationId, identity.issuer, identity.subject]);
    if (!result.rowCount) throw new ForbiddenException();
    return result.rows[0];
  }

  async members(identity: { issuer: string; subject: string }, organizationId: string) {
    const organization = await this.get(identity, organizationId);
    if (!hasPermission(organization.role as string, 'members:read')) throw new ForbiddenException();
    const result = await this.pool.query(
      `SELECT m.user_id, m.role, m.joined_at FROM core.organization_members m
       WHERE m.organization_id = $1 ORDER BY m.joined_at ASC LIMIT 100`, [organizationId]);
    return result.rows;
  }

  async update(identity: { issuer: string; subject: string }, organizationId: string, input: unknown) {
    const parsed = updateOrganization.safeParse(input);
    if (!z.string().uuid().safeParse(organizationId).success || !parsed.success) throw new BadRequestException('Invalid organization update');
    return this.mutate(identity, organizationId, 'organization.update', parsed.data.name);
  }

  async archive(identity: { issuer: string; subject: string }, organizationId: string) {
    if (!z.string().uuid().safeParse(organizationId).success) throw new BadRequestException('Invalid organization ID');
    return this.mutate(identity, organizationId, 'organization.archive');
  }

  private async mutate(identity: { issuer: string; subject: string }, organizationId: string, action: string, name?: string) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const actor = await client.query(
        `SELECT u.id, m.role FROM core.organizations o
         JOIN core.organization_members m ON m.organization_id=o.id
         JOIN core.user_references u ON u.id=m.user_id
         WHERE o.id=$1 AND o.archived_at IS NULL AND u.identity_issuer=$2 AND u.identity_subject=$3
         FOR UPDATE OF o`, [organizationId, identity.issuer, identity.subject]);
      const role = actor.rows[0]?.role as string | undefined;
      if (!role || (name === undefined ? role !== 'owner' : !hasPermission(role, 'organizations:manage'))) throw new ForbiddenException();
      const result = name === undefined
        ? await client.query('UPDATE core.organizations SET archived_at=now() WHERE id=$1 RETURNING id,archived_at', [organizationId])
        : await client.query('UPDATE core.organizations SET name=$2 WHERE id=$1 RETURNING id,name', [organizationId, name]);
      await client.query(
        `INSERT INTO core.audit_logs(organization_id,actor_id,action,resource_type,resource_id,outcome)
         VALUES ($1,$2,$3,'organization',$1::uuid::text,'success')`, [organizationId, actor.rows[0].id, action]);
      await client.query('COMMIT');
      return result.rows[0];
    } catch (error) { await client.query('ROLLBACK'); throw error; }
    finally { client.release(); }
  }

  private async resolveUser(client: PoolClient, identity: { issuer: string; subject: string }): Promise<string> {
    const id = randomUUID();
    const result = await client.query(
      `INSERT INTO core.user_references(id, identity_issuer, identity_subject)
       VALUES ($1,$2,$3) ON CONFLICT (identity_issuer,identity_subject)
       DO UPDATE SET identity_subject = EXCLUDED.identity_subject RETURNING id`,
      [id, identity.issuer, identity.subject]);
    return result.rows[0].id as string;
  }
}

@Controller('v1/organizations')
@UseGuards(IdentityGuard)
export class OrganizationsController {
  constructor(private readonly organizations: OrganizationsService) {}
  @Get() list(@Req() request: IdentityRequest) { return this.organizations.list(request.identity!); }
  @Get(':id') get(@Req() request: IdentityRequest, @Param('id') id: string) { return this.organizations.get(request.identity!, id); }
  @Get(':id/members') members(@Req() request: IdentityRequest, @Param('id') id: string) { return this.organizations.members(request.identity!, id); }
  @Post() create(@Req() request: IdentityRequest, @Body() body: unknown) { return this.organizations.create(request.identity!, body); }
  @Patch(':id') update(@Req() request: IdentityRequest, @Param('id') id: string, @Body() body: unknown) { return this.organizations.update(request.identity!, id, body); }
  @Post(':id/archive') archive(@Req() request: IdentityRequest, @Param('id') id: string) { return this.organizations.archive(request.identity!, id); }
}
