const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Pool } = require('pg');
const { OrganizationsService } = require('../dist/organizations.js');

test('organization changes require membership and only the owner can archive', async () => {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const [ownerId, adminId, organizationId] = Array.from({ length: 3 }, randomUUID);
  const issuer = `https://issuer-${randomUUID()}.test`;
  const identity = subject => ({ issuer, subject });
  const service = new OrganizationsService(pool);
  try {
    await pool.query('INSERT INTO core.user_references(id,identity_issuer,identity_subject) VALUES ($1,$3,$4),($2,$3,$5)', [ownerId, adminId, issuer, 'owner', 'admin']);
    await pool.query("INSERT INTO core.organizations(id,slug,name,kind,owner_id) VALUES ($1,$2,'Before','team',$3)", [organizationId, `org-${organizationId}`, ownerId]);
    await pool.query("INSERT INTO core.organization_members(organization_id,user_id,role) VALUES ($1,$2,'owner'),($1,$3,'admin')", [organizationId, ownerId, adminId]);
    await assert.rejects(service.update(identity('outsider'), organizationId, { name: 'No' }));
    await assert.rejects(service.archive(identity('admin'), organizationId));
    assert.deepEqual(await service.update(identity('admin'), organizationId, { name: 'After' }), { id: organizationId, name: 'After' });
    const archived = await service.archive(identity('owner'), organizationId);
    assert.equal(archived.id, organizationId);
    assert.ok(archived.archived_at);
    await assert.rejects(service.update(identity('owner'), organizationId, { name: 'Again' }));
    await assert.rejects(service.archive(identity('owner'), organizationId));
    assert.equal((await pool.query('SELECT count(*)::int AS total FROM core.audit_logs WHERE organization_id=$1', [organizationId])).rows[0].total, 2);
  } finally {
    await pool.query('DELETE FROM core.audit_logs WHERE organization_id=$1', [organizationId]);
    await pool.query('DELETE FROM core.organizations WHERE id=$1', [organizationId]);
    await pool.query('DELETE FROM core.user_references WHERE identity_issuer=$1', [issuer]);
    await pool.end();
  }
});
