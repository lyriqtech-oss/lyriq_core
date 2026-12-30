const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Pool } = require('pg');
const { MembershipsService } = require('../dist/memberships.js');

test('member administration preserves the owner and delegated role boundaries', async () => {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const [ownerId, adminId, memberId, outsiderId, organizationId, otherId] = Array.from({ length: 6 }, randomUUID);
  const issuer = `https://issuer-${randomUUID()}.test`;
  const identity = subject => ({ issuer, subject });
  const service = new MembershipsService(pool);
  try {
    await pool.query('INSERT INTO core.user_references(id,identity_issuer,identity_subject) VALUES ($1,$5,$6),($2,$5,$7),($3,$5,$8),($4,$5,$9)', [ownerId, adminId, memberId, outsiderId, issuer, 'owner', 'admin', 'member', 'outsider']);
    await pool.query("INSERT INTO core.organizations(id,slug,name,kind,owner_id) VALUES ($1,$3,'Test','team',$5),($2,$4,'Other','team',$5)", [organizationId, otherId, `org-${organizationId}`, `org-${otherId}`, ownerId]);
    await pool.query("INSERT INTO core.organization_members(organization_id,user_id,role) VALUES ($1,$2,'owner'),($1,$3,'admin'),($1,$4,'member')", [organizationId, ownerId, adminId, memberId]);
    await assert.rejects(service.changeRole(identity('outsider'), organizationId, memberId, { role: 'admin' }));
    await assert.rejects(service.remove(identity('admin'), organizationId, ownerId));
    await assert.rejects(service.changeRole(identity('admin'), organizationId, memberId, { role: 'admin' }));
    await assert.rejects(service.changeRole(identity('owner'), organizationId, ownerId, { role: 'viewer' }));
    await assert.rejects(service.remove(identity('owner'), otherId, memberId));
    assert.deepEqual(await service.changeRole(identity('owner'), organizationId, memberId, { role: 'developer' }), { memberId, role: 'developer' });
    assert.deepEqual(await service.remove(identity('admin'), organizationId, memberId), { memberId, removed: true });
    const rows = await pool.query('SELECT user_id,role FROM core.organization_members WHERE organization_id=$1 ORDER BY role', [organizationId]);
    assert.equal(rows.rowCount, 2);
    assert.ok(rows.rows.some(row => row.user_id === ownerId && row.role === 'owner'));
    const audit = await pool.query('SELECT count(*)::int AS total FROM core.audit_logs WHERE organization_id=$1', [organizationId]);
    assert.equal(audit.rows[0].total, 2);
  } finally {
    await pool.query('DELETE FROM core.audit_logs WHERE organization_id=$1', [organizationId]);
    await pool.query('DELETE FROM core.organizations WHERE id IN ($1,$2)', [organizationId, otherId]);
    await pool.query('DELETE FROM core.user_references WHERE identity_issuer=$1', [issuer]);
    await pool.end();
  }
});
