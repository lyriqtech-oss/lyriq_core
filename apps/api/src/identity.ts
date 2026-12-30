import { BadRequestException, CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import type { JWTVerifyGetKey } from 'jose';

export type Identity = { issuer: string; subject: string };
export type IdentityRequest = { headers: { authorization?: string }; identity?: Identity };

let verifier: ReturnType<typeof createRemoteJWKSet> | undefined;

export async function verifyIdentity(authorization: string | undefined, keys: JWTVerifyGetKey, issuer: string, audience: string): Promise<Identity> {
  if (!authorization?.startsWith('Bearer ')) throw new UnauthorizedException();
  try {
    const { payload } = await jwtVerify(authorization.slice(7), keys, { issuer, audience, algorithms: ['RS256', 'ES256'] });
    if (!payload.sub || !payload.iss || payload.role !== 'authenticated') throw new Error('Invalid identity claims');
    return { issuer: payload.iss, subject: payload.sub };
  } catch { throw new UnauthorizedException(); }
}

@Injectable()
export class IdentityGuard implements CanActivate {
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const supabaseUrl = process.env.SUPABASE_URL?.replace(/\/$/, '');
    const issuer = process.env.IDENTITY_ISSUER || (supabaseUrl ? `${supabaseUrl}/auth/v1` : undefined);
    const audience = process.env.IDENTITY_AUDIENCE;
    const jwksUrl = process.env.IDENTITY_JWKS_URL || (supabaseUrl ? `${supabaseUrl}/auth/v1/.well-known/jwks.json` : undefined);
    if (!issuer || !audience || !jwksUrl) throw new UnauthorizedException('Identity provider is not configured');
    const request = context.switchToHttp().getRequest<IdentityRequest>();
    const authorization = request.headers.authorization;
    if (!verifier) {
      let url: URL;
      try { url = new URL(jwksUrl); } catch { throw new BadRequestException('Invalid identity configuration'); }
      if (url.protocol !== 'https:') throw new BadRequestException('Identity JWKS requires HTTPS');
      verifier = createRemoteJWKSet(url);
    }
    request.identity = await verifyIdentity(authorization, verifier, issuer, audience);
    return true;
  }
}
