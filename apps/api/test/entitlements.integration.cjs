const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Pool } = require('pg');
const { EntitlementsService } = require('../dist/entitlements.js');

test('entitlements never cross organization membership', async () => {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const ids = Array.from({ length: 7 }, randomUUID);
  const [owner, outsider, organization, otherOrganization, product, plan, entitlement] = ids;
  const slug = `test-${product}`;
  const service = new EntitlementsService(pool);
  try {
    await pool.query('INSERT INTO core.user_references(id,identity_issuer,identity_subject) VALUES ($1,$3,$4),($2,$3,$5)', [owner, outsider, 'https://issuer.test', 'owner', 'outsider']);
    await pool.query("INSERT INTO core.organizations(id,slug,name,kind,owner_id) VALUES ($1,$3,'Test','team',$4),($2,$5,'Other','team',$4)", [organization, otherOrganization, `org-${organization}`, owner, `org-${otherOrganization}`]);
    await pool.query("INSERT INTO core.organization_members(organization_id,user_id,role) VALUES ($1,$2,'owner')", [organization, owner]);
    await pool.query("INSERT INTO core.products(id,slug,name,state) VALUES ($1,$2,'Test Product','alpha')", [product, slug]);
    await pool.query("INSERT INTO core.plan_versions(id,product_id,code,version,features) VALUES ($1,$2,'test',1,$3)", [plan, product, JSON.stringify({ 'agent.create': true })]);
    await pool.query('INSERT INTO core.entitlements(id,organization_id,product_id,plan_version_id) VALUES ($1,$2,$3,$4)', [entitlement, organization, product, plan]);
    const input = { organizationId: organization, product: slug, feature: 'agent.create' };
    assert.deepEqual(await service.check({ issuer: 'https://issuer.test', subject: 'owner' }, input), { allowed: true, value: true });
    assert.deepEqual(await service.check({ issuer: 'https://issuer.test', subject: 'outsider' }, input), { allowed: false, value: null });
    assert.deepEqual(await service.check({ issuer: 'https://issuer.test', subject: 'owner' }, { ...input, organizationId: otherOrganization }), { allowed: false, value: null });
    await pool.query('UPDATE core.organizations SET archived_at=now() WHERE id=$1', [organization]);
    assert.deepEqual(await service.check({ issuer: 'https://issuer.test', subject: 'owner' }, input), { allowed: false, value: null });
    await pool.query('UPDATE core.organizations SET archived_at=NULL WHERE id=$1', [organization]);
    const anotherProduct = randomUUID();
    await pool.query("INSERT INTO core.products(id,slug,name,state) VALUES ($1,$2,'Other Product','alpha')", [anotherProduct, `test-${anotherProduct}`]);
    try {
      await assert.rejects(
        pool.query('INSERT INTO core.entitlements(id,organization_id,product_id,plan_version_id) VALUES ($1,$2,$3,$4)', [randomUUID(), organization, anotherProduct, plan]),
        { code: '23503' },
      );
    } finally {
      await pool.query('DELETE FROM core.products WHERE id=$1', [anotherProduct]);
    }
  } finally {
    await pool.query('DELETE FROM core.entitlements WHERE id=$1', [entitlement]);
    await pool.query('DELETE FROM core.plan_versions WHERE id=$1', [plan]);
    await pool.query('DELETE FROM core.products WHERE id=$1', [product]);
    await pool.query('DELETE FROM core.organizations WHERE id IN ($1,$2)', [organization, otherOrganization]);
    await pool.query('DELETE FROM core.user_references WHERE id IN ($1,$2)', [owner, outsider]);
    await pool.end();
  }
});
