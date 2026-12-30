const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Pool } = require('pg');
const { InvitationsService } = require('../dist/invitations.js');

test('invitations require a permitted member and can be accepted once', async () => {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const ownerId = randomUUID();
  const organizationId = randomUUID();
  const issuer = `https://issuer-${randomUUID()}.test`;
  const owner = { issuer, subject: 'owner' };
  const outsider = { issuer, subject: 'outsider' };
  const service = new InvitationsService(pool);
  try {
    await pool.query('INSERT INTO core.user_references(id,identity_issuer,identity_subject) VALUES ($1,$2,$3)', [ownerId, issuer, owner.subject]);
    await pool.query("INSERT INTO core.organizations(id,slug,name,kind,owner_id) VALUES ($1,$2,'Test','team',$3)", [organizationId, `test-${organizationId}`, ownerId]);
    await pool.query("INSERT INTO core.organization_members(organization_id,user_id,role) VALUES ($1,$2,'owner')", [organizationId, ownerId]);
    await assert.rejects(service.create(outsider, organizationId, { role: 'admin' }));
    const revocable = await service.create(owner, organizationId, { role: 'member' });
    await assert.rejects(service.revoke(outsider, organizationId, revocable.id));
    assert.deepEqual(await service.revoke(owner, organizationId, revocable.id), { invitationId: revocable.id, revoked: true });
    await assert.rejects(service.accept({ issuer, subject: 'revoked' }, { token: revocable.token }));
    await assert.rejects(service.revoke(owner, organizationId, revocable.id));
    await assert.rejects(service.create(owner, organizationId, { role: 'owner' }));
    const invite = await service.create(owner, organizationId, { role: 'member' });
    assert.equal(invite.token.length, 43);
    assert.deepEqual(await service.accept(outsider, { token: invite.token }), { organizationId, role: 'member' });
    await assert.rejects(service.revoke(owner, organizationId, invite.id));
    await assert.rejects(service.accept({ issuer, subject: 'other' }, { token: invite.token }));
    await assert.rejects(service.create(outsider, organizationId, { role: 'admin' }));
    const pending = await service.create(owner, organizationId, { role: 'viewer' });
    await pool.query('UPDATE core.organizations SET archived_at=now() WHERE id=$1', [organizationId]);
    await assert.rejects(service.accept({ issuer, subject: 'pending' }, { token: pending.token }));
    await assert.rejects(service.create(owner, organizationId, { role: 'member' }));
    await pool.query('UPDATE core.organizations SET archived_at=NULL WHERE id=$1', [organizationId]);
    assert.deepEqual(await service.accept({ issuer, subject: 'pending' }, { token: pending.token }), { organizationId, role: 'viewer' });
    const count = await pool.query('SELECT count(*)::int AS total FROM core.organization_members WHERE organization_id=$1', [organizationId]);
    assert.equal(count.rows[0].total, 3);
  } finally {
    await pool.query('DELETE FROM core.audit_logs WHERE organization_id=$1', [organizationId]);
    await pool.query('DELETE FROM core.organizations WHERE id=$1', [organizationId]);
    await pool.query('DELETE FROM core.user_references WHERE identity_issuer=$1', [issuer]);
    await pool.end();
  }
});
