import { Controller, Get, Inject, Injectable, Param } from '@nestjs/common';
import type { Pool } from 'pg';

@Injectable()
export class RegistryService {
  constructor(@Inject('PG_POOL') private readonly pool: Pool) {}
  async list() {
    const result = await this.pool.query(
      `SELECT id, slug, name, description, state, category, metadata FROM core.products
       WHERE state <> 'disabled' ORDER BY name ASC LIMIT 100`);
    return result.rows;
  }
  async get(slug: string) {
    const result = await this.pool.query(
      `SELECT id, slug, name, description, state, category, metadata FROM core.products
       WHERE slug = $1 AND state <> 'disabled'`, [slug]);
    return result.rows[0] ?? null;
  }
}

@Controller('v1/products')
export class RegistryController {
  constructor(private readonly registry: RegistryService) {}
  @Get() list() { return this.registry.list(); }
  @Get(':slug') get(@Param('slug') slug: string) { return this.registry.get(slug); }
}
