export type ProductState = 'planned' | 'development' | 'alpha' | 'beta' | 'production' | 'maintenance' | 'deprecated';

export interface Product {
  id: string;
  slug: string;
  name: string;
  description: string;
  category: string;
  state: ProductState;
  metadata: Record<string, unknown>;
}

export interface Organization { id: string; slug: string; name: string; kind: string; role: string }
export interface EntitlementDecision { allowed: boolean; value: unknown }
export interface Price { price_id: string; product: string; product_name: string; plan: string; version: number; features: Record<string, unknown>; currency: string; unit_amount: number; interval: 'month' | 'year' }
export interface Subscription { id: string; status: string; current_period_end: string | null; cancel_at_period_end: boolean; product: string; plan: string; currency: string; unit_amount: number; interval: string }
export type ByokProvider = 'openai' | 'anthropic' | 'gemini' | 'deepseek' | 'groq' | 'mistral' | 'openrouter' | 'together' | 'perplexity'
export interface ByokCredential { provider: ByokProvider; fingerprint: string; created_at: string; rotated_at: string }
export interface ByokMessage { role: 'system' | 'user' | 'assistant'; content: string }
export interface ByokGeneration { provider: ByokProvider; model: string; text: string; usage: Record<string, unknown> | null }
export interface ByokPolicy { dailyRequestLimit: number; maxInputChars: number; maxOutputTokens: number; requestsToday: number }
export type ByokPolicyInput = Omit<ByokPolicy, 'requestsToday'>

export class CoreError extends Error {
  constructor(readonly status: number, message: string) { super(message); this.name = 'CoreError' }
}

export interface CoreOptions {
  baseUrl: string;
  /** Obtain a fresh Supabase Auth access token. Never pass the service-role key. */
  getAccessToken: () => Promise<string | null> | string | null;
  fetch?: typeof globalThis.fetch;
}

export class CoreClient {
  private readonly baseUrl: string;
  private readonly transport: typeof globalThis.fetch;

  constructor(private readonly options: CoreOptions) {
    const url = new URL(options.baseUrl);
    if (url.protocol !== 'https:' && url.hostname !== 'localhost' && url.hostname !== '127.0.0.1')
      throw new Error('Core requires HTTPS');
    this.baseUrl = url.toString().replace(/\/$/, '');
    this.transport = options.fetch ?? globalThis.fetch;
  }

  private async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const token = await this.options.getAccessToken();
    if (!token) throw new CoreError(401, 'Authentication required');
    const response = await this.transport(`${this.baseUrl}${path}`, {
      ...init,
      headers: { ...init.headers, authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    });
    if (!response.ok) throw new CoreError(response.status, `Core request failed (${response.status})`);
    if (response.status === 204) return undefined as T;
    return await response.json() as T;
  }

  readonly products = {
    list: () => this.request<Product[]>('/v1/products'),
  };

  readonly organizations = {
    list: () => this.request<Organization[]>('/v1/organizations'),
    create: (input: { slug: string; name: string; kind: 'personal' | 'team' | 'business' | 'education' | 'enterprise' }) =>
      this.request<Organization>('/v1/organizations', { method: 'POST', body: JSON.stringify(input) }),
  };

  readonly entitlements = {
    check: (organizationId: string, product: string, feature: string) =>
      this.request<EntitlementDecision>(`/v1/organizations/${encodeURIComponent(organizationId)}/entitlements/check`, {
        method: 'POST', body: JSON.stringify({ product, feature }),
      }),
    /** Fail closed on outages, invalid tokens, malformed responses and denied features. */
    canUse: async (organizationId: string, product: string, feature: string): Promise<boolean> => {
      try { return (await this.entitlements.check(organizationId, product, feature)).allowed === true }
      catch { return false }
    },
  };

  readonly byok = {
    policy: (organizationId: string) =>
      this.request<ByokPolicy>(`/v1/organizations/${encodeURIComponent(organizationId)}/byok/policy`),
    setPolicy: (organizationId: string, policy: ByokPolicyInput) =>
      this.request<ByokPolicy>(`/v1/organizations/${encodeURIComponent(organizationId)}/byok/policy`, {
        method: 'PUT', body: JSON.stringify(policy),
      }),
    credentials: (organizationId: string) =>
      this.request<ByokCredential[]>(`/v1/organizations/${encodeURIComponent(organizationId)}/byok/credentials`),
    setCredential: (organizationId: string, provider: ByokProvider, apiKey: string) =>
      this.request<ByokCredential>(`/v1/organizations/${encodeURIComponent(organizationId)}/byok/credentials/${provider}`, {
        method: 'PUT', body: JSON.stringify({ apiKey }),
      }),
    deleteCredential: (organizationId: string, provider: ByokProvider) =>
      this.request<void>(`/v1/organizations/${encodeURIComponent(organizationId)}/byok/credentials/${provider}`, {
        method: 'DELETE',
      }),
    generate: (organizationId: string, provider: ByokProvider, input: {
      model: string; messages: ByokMessage[]; maxOutputTokens?: number;
    }) => this.request<ByokGeneration>(
      `/v1/organizations/${encodeURIComponent(organizationId)}/byok/generate/${provider}`,
      { method: 'POST', body: JSON.stringify(input) },
    ),
  };

  readonly billing = {
    plans: () => this.request<Price[]>('/v1/billing/plans'),
    subscriptions: (organizationId: string) =>
      this.request<Subscription[]>(`/v1/organizations/${encodeURIComponent(organizationId)}/billing/subscriptions`),
    checkout: (organizationId: string, priceId: string, returnOrigin: string, idempotencyKey: string) =>
      this.request<{ url: string }>(`/v1/organizations/${encodeURIComponent(organizationId)}/billing/checkout`, {
        method: 'POST', headers: { 'Idempotency-Key': idempotencyKey },
        body: JSON.stringify({ priceId, returnOrigin }),
      }),
    portal: (organizationId: string, returnOrigin: string, idempotencyKey: string) =>
      this.request<{ url: string }>(`/v1/organizations/${encodeURIComponent(organizationId)}/billing/portal`, {
        method: 'POST', headers: { 'Idempotency-Key': idempotencyKey },
        body: JSON.stringify({ returnOrigin }),
      }),
  };
}
