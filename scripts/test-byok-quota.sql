BEGIN;

INSERT INTO core.user_references (id, identity_issuer, identity_subject)
VALUES (md5('byok-quota-ci-user')::uuid, 'ci', 'byok-quota');
INSERT INTO core.organizations (id, slug, name, kind, owner_id)
VALUES (md5('byok-quota-ci-org')::uuid, 'byok-quota-ci-org', 'BYOK quota CI',
  'team', md5('byok-quota-ci-user')::uuid);
INSERT INTO core.byok_policies
  (organization_id, daily_request_limit, max_input_chars, max_output_tokens, updated_by)
VALUES (md5('byok-quota-ci-org')::uuid, 1, 8000, 1024,
  md5('byok-quota-ci-user')::uuid);

DO $$
DECLARE
  affected integer;
  stored integer;
BEGIN
  IF NOT (SELECT relrowsecurity FROM pg_class
    WHERE oid = 'core.byok_policies'::regclass)
    OR NOT (SELECT relrowsecurity FROM pg_class
      WHERE oid = 'core.byok_daily_usage'::regclass) THEN
    RAISE EXCEPTION 'BYOK policy or usage table has RLS disabled';
  END IF;

  INSERT INTO core.byok_daily_usage(organization_id, usage_day, requests)
  SELECT md5('byok-quota-ci-org')::uuid, (now() AT TIME ZONE 'UTC')::date, 1
  WHERE 1 > 0
  ON CONFLICT (organization_id, usage_day) DO UPDATE SET
    requests = core.byok_daily_usage.requests + 1
  WHERE core.byok_daily_usage.requests < 1;
  GET DIAGNOSTICS affected = ROW_COUNT;
  IF affected <> 1 THEN RAISE EXCEPTION 'First BYOK request was not reserved'; END IF;

  INSERT INTO core.byok_daily_usage(organization_id, usage_day, requests)
  SELECT md5('byok-quota-ci-org')::uuid, (now() AT TIME ZONE 'UTC')::date, 1
  WHERE 1 > 0
  ON CONFLICT (organization_id, usage_day) DO UPDATE SET
    requests = core.byok_daily_usage.requests + 1
  WHERE core.byok_daily_usage.requests < 1;
  GET DIAGNOSTICS affected = ROW_COUNT;
  SELECT requests INTO stored FROM core.byok_daily_usage
  WHERE organization_id = md5('byok-quota-ci-org')::uuid
    AND usage_day = (now() AT TIME ZONE 'UTC')::date;
  IF affected <> 0 OR stored <> 1 THEN
    RAISE EXCEPTION 'BYOK daily request limit was exceeded';
  END IF;
END $$;

ROLLBACK;
