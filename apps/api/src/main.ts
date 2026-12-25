import 'reflect-metadata';
import { config as loadEnv } from 'dotenv';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { Controller, Get, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Pool } from 'pg';
import { z } from 'zod';
import { IdentityGuard } from './identity';
import { OrganizationsController, OrganizationsService } from './organizations';
import { RegistryController, RegistryService } from './registry';
import { EntitlementsController, EntitlementsService } from './entitlements';
import { InvitationsController, InvitationsService } from './invitations';
import { MembershipsController, MembershipsService } from './memberships';

const rootEnv = resolve(process.cwd(), '../../.env');
loadEnv({ path: existsSync(rootEnv) ? rootEnv : resolve(process.cwd(), '.env') });

const config = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  DATABASE_URL: z.string().url().startsWith('postgresql://'),
  SUPABASE_URL: z.string().url().startsWith('https://'),
  IDENTITY_AUDIENCE: z.string().min(1).default('authenticated'),
}).parse(process.env);

const pool = new Pool({ connectionString: config.DATABASE_URL, max: 5, connectionTimeoutMillis: 5000 });

@Controller()
class HealthController {
  @Get('health/live')
  live() { return { status: 'ok' }; }

  @Get('health/ready')
  async ready() {
    const result = await pool.query(`SELECT
      to_regclass('core.schema_migrations') IS NOT NULL AS registry,
      to_regclass('core.organizations') IS NOT NULL AS organizations,
      to_regclass('core.organization_members') IS NOT NULL AS members`);
    if (!result.rows[0]?.registry || !result.rows[0]?.organizations || !result.rows[0]?.members) {
      throw new Error('Core database schema is incomplete');
    }
    return { status: 'ok' };
  }

  @Get('v1/health')
  async health() { return this.ready(); }
}

@Module({ controllers: [HealthController, OrganizationsController, RegistryController, EntitlementsController, InvitationsController, MembershipsController], providers: [{ provide: 'PG_POOL', useValue: pool }, OrganizationsService, RegistryService, EntitlementsService, InvitationsService, MembershipsService, IdentityGuard] })
class AppModule {}

async function main() {
  const app = await NestFactory.create(AppModule);
  app.enableShutdownHooks();
  await app.listen(config.PORT, '0.0.0.0');
}

main().catch((error: unknown) => {
  console.error('Failed to start Lyriq Core API', error);
  process.exitCode = 1;
});

