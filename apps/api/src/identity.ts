import { BadRequestException, CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { createRemoteJWKSet, jwtVerify } from 'jose';

export type Identity = { issuer: string; subject: string };
export type IdentityRequest = { headers: { authorization?: string }; identity?: Identity };

let verifier: ReturnType<typeof createRemoteJWKSet> | undefined;

@Injectable()
export class IdentityGuard implements CanActivate {
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const issuer = process.env.IDENTITY_ISSUER;
    const audience = process.env.IDENTITY_AUDIENCE;
    const jwksUrl = process.env.IDENTITY_JWKS_URL;
    if (!issuer || !audience || !jwksUrl) throw new UnauthorizedException('Identity provider is not configured');
    const request = context.switchToHttp().getRequest<IdentityRequest>();
    const authorization = request.headers.authorization;
    if (!authorization?.startsWith('Bearer ')) throw new UnauthorizedException();
    if (!verifier) {
      let url: URL;
      try { url = new URL(jwksUrl); } catch { throw new BadRequestException('Invalid identity configuration'); }
      if (url.protocol !== 'https:') throw new BadRequestException('Identity JWKS requires HTTPS');
      verifier = createRemoteJWKSet(url);
    }
    try {
      const { payload } = await jwtVerify(authorization.slice(7), verifier, { issuer, audience, algorithms: ['RS256', 'ES256'] });
      if (!payload.sub || !payload.iss) throw new Error('Missing identity claims');
      request.identity = { issuer: payload.iss, subject: payload.sub };
      return true;
    } catch { throw new UnauthorizedException(); }
  }
}
