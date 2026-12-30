BEGIN;

INSERT INTO core.user_references (id, identity_issuer, identity_subject)
VALUES (md5('checkout-ci-user')::uuid, 'ci', 'checkout-reservation');
INSERT INTO core.organizations (id, slug, name, kind, owner_id)
VALUES (md5('checkout-ci-org')::uuid, 'checkout-ci-org', 'Checkout CI', 'team', md5('checkout-ci-user')::uuid);

DO $$
DECLARE
  product uuid;
  affected integer;
  stored text;
BEGIN
  SELECT id INTO STRICT product FROM core.products WHERE slug = 'agent-center';
  INSERT INTO core.checkout_reservations
    (organization_id, product_id, idempotency_key, return_origin, expires_at)
  VALUES (md5('checkout-ci-org')::uuid, product, 'checkout-ci-key-0001', 'https://example.test', now() + interval '26 hours');

  INSERT INTO core.checkout_reservations
    (organization_id, product_id, idempotency_key, return_origin, expires_at)
  VALUES (md5('checkout-ci-org')::uuid, product, 'checkout-ci-key-0002', 'https://example.test', now() + interval '26 hours')
  ON CONFLICT (organization_id, product_id) DO NOTHING;
  GET DIAGNOSTICS affected = ROW_COUNT;
  IF affected <> 0 THEN RAISE EXCEPTION 'Concurrent checkout reservation was accepted'; END IF;

  UPDATE core.checkout_reservations SET expires_at = now() - interval '1 second'
  WHERE organization_id = md5('checkout-ci-org')::uuid AND product_id = product;
  INSERT INTO core.checkout_reservations
    (organization_id, product_id, idempotency_key, return_origin, expires_at)
  VALUES (md5('checkout-ci-org')::uuid, product, 'checkout-ci-key-0003', 'https://example.test', now() + interval '26 hours')
  ON CONFLICT (organization_id, product_id) DO UPDATE SET
    idempotency_key = EXCLUDED.idempotency_key,
    return_origin = EXCLUDED.return_origin,
    checkout_url = NULL,
    expires_at = EXCLUDED.expires_at
  WHERE core.checkout_reservations.expires_at <= now();
  GET DIAGNOSTICS affected = ROW_COUNT;
  SELECT idempotency_key INTO stored FROM core.checkout_reservations
  WHERE organization_id = md5('checkout-ci-org')::uuid AND product_id = product;
  IF affected <> 1 OR stored <> 'checkout-ci-key-0003' THEN
    RAISE EXCEPTION 'Expired checkout reservation was not replaced';
  END IF;
END $$;

ROLLBACK;
