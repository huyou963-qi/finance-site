import type { NextRequest } from "next/server";
import { getAccessUserByToken, getSessionToken, getUserAccessRecord } from "@/lib/auth";
import { isPaidProActive } from "@/lib/billing/access";
import {
  INDUSTRY_VALUATION_FEATURE_ID,
  normalizeFeatureAccessPolicy,
  resolveFeatureAccess,
  STOCK_DATA_CHARTS_FEATURE_ID,
} from "@/lib/access/featureCatalog";
import { exchangeOAuthToken, hashCredential, OAuthError, registeredClient } from "@/lib/articles/articleOAuth";
import { prisma } from "@/lib/prisma";
import { absoluteUrl } from "@/lib/seo/siteUrl";

export const researchScope = "research:read";
export const personalReadScope = "research:personal:read";
export const personalWriteScope = "research:personal:write";
export const workspaceReadScope = "research:workspace:read";
export const researchScopes = [researchScope, personalReadScope, personalWriteScope, workspaceReadScope] as const;
export type ResearchScope = typeof researchScopes[number];

export function parseResearchScopes(raw: string | null): ResearchScope[] {
  const scopes = [...new Set((raw ?? researchScope).split(/\s+/).filter(Boolean))];
  if (!scopes.includes(researchScope) || scopes.some(scope => !researchScopes.includes(scope as ResearchScope))) {
    throw new OAuthError("invalid_scope", "请求的 AI 数据权限无效");
  }
  return scopes as ResearchScope[];
}

export const researchResource = () => absoluteUrl("/api/mcp");
export const researchIssuer = () => absoluteUrl("/api/mcp/oauth");
export const researchMetadata = () => absoluteUrl("/.well-known/oauth-protected-resource/api/mcp");
export const researchScopeChallenge = (scope: ResearchScope) =>
  `Bearer resource_metadata="${researchMetadata()}", error="insufficient_scope", scope="${researchScope} ${scope}"`;

export type ResearchOAuthClient = { clientId: string; name: string; redirectUris: string[] };

/** Pre-verified public OAuth clients (CIMD metadata URLs and allowlisted static/DCR IDs). Never fetch arbitrary client URLs. */
export const BUILTIN_RESEARCH_OAUTH_CLIENTS: readonly ResearchOAuthClient[] = [
  {
    clientId: "https://claude.ai/oauth/mcp-oauth-client-metadata",
    name: "Claude",
    redirectUris: ["https://claude.ai/api/mcp/auth_callback", "https://claude.com/api/mcp/auth_callback"],
  },
  {
    clientId: "claude",
    name: "Claude",
    redirectUris: ["https://claude.ai/api/mcp/auth_callback", "https://claude.com/api/mcp/auth_callback"],
  },
  {
    clientId: "https://antigravity.google/oauth/client-metadata.json",
    name: "Google Antigravity",
    redirectUris: ["https://antigravity.google/oauth-callback"],
  },
  {
    clientId: "antigravity",
    name: "Google Antigravity",
    redirectUris: ["https://antigravity.google/oauth-callback", "https://antigravity.google.com/oauth/callback"],
  },
];

export function researchClients(): ResearchOAuthClient[] {
  const configured = JSON.parse(process.env.RESEARCH_MCP_OAUTH_CLIENTS ?? "[]") as ResearchOAuthClient[];
  const seen = new Set(configured.map(client => client.clientId));
  return [...configured, ...BUILTIN_RESEARCH_OAUTH_CLIENTS.filter(client => !seen.has(client.clientId))];
}

export const researchClient = (id: string, redirect?: string) =>
  registeredClient(id, redirect, JSON.stringify(researchClients()));

export function researchClientDisplayName(clientId: string): string {
  try {
    return researchClients().find(client => client.clientId === clientId)?.name ?? clientId;
  } catch {
    return clientId;
  }
}

/** Allowlist-gated RFC 7591 registration: maps trusted redirect URIs to pre-approved public clients without DB writes. */
export function registerResearchClient(payload: unknown) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new OAuthError("invalid_client_metadata", "客户端注册参数无效");
  }
  const body = payload as Record<string, unknown>;
  const rawUris = body.redirect_uris;
  if (!Array.isArray(rawUris) || rawUris.length === 0 || rawUris.length > 10 || rawUris.some(u => typeof u !== "string" || !u)) {
    throw new OAuthError("invalid_redirect_uri", "redirect_uris 必须为非空 HTTPS 地址列表");
  }
  const redirectUris = [...new Set(rawUris as string[])];
  for (const uri of redirectUris) {
    let parsed: URL;
    try { parsed = new URL(uri); } catch { throw new OAuthError("invalid_redirect_uri", "回调地址格式无效"); }
    if (parsed.protocol !== "https:" || parsed.hash || parsed.username || parsed.password) {
      throw new OAuthError("invalid_redirect_uri", "回调地址必须为标准 HTTPS 地址");
    }
  }
  if (body.token_endpoint_auth_method !== undefined && body.token_endpoint_auth_method !== "none") {
    throw new OAuthError("invalid_client_metadata", "仅支持公开客户端（token_endpoint_auth_method=none）");
  }
  if (body.grant_types !== undefined) {
    if (!Array.isArray(body.grant_types) || !body.grant_types.includes("authorization_code") ||
        body.grant_types.some(g => typeof g !== "string")) {
      throw new OAuthError("invalid_client_metadata", "客户端必须支持 authorization_code 授权模式");
    }
  }
  if (body.response_types !== undefined) {
    if (!Array.isArray(body.response_types) || !body.response_types.includes("code") ||
        body.response_types.some(r => typeof r !== "string")) {
      throw new OAuthError("invalid_client_metadata", "客户端必须支持 code 响应类型");
    }
  }
  const clients = researchClients();
  const candidates = [
    ...clients.filter(client => !client.clientId.startsWith("https://")),
    ...clients.filter(client => client.clientId.startsWith("https://")),
  ];
  const matched = candidates.find(client => redirectUris.every(uri => client.redirectUris.includes(uri)));
  if (!matched) {
    throw new OAuthError("invalid_redirect_uri", "回调地址不在允许列表中");
  }
  return {
    client_id: matched.clientId,
    client_name: matched.name,
    redirect_uris: redirectUris,
    token_endpoint_auth_method: "none" as const,
    grant_types: ["authorization_code", "refresh_token"] as const,
    response_types: ["code"] as const,
  };
}

type User = NonNullable<Awaited<ReturnType<typeof getUserAccessRecord>>>;
const researchFeatures = [
  "macro", "equity-stock-data", STOCK_DATA_CHARTS_FEATURE_ID, "markets", "equity-ownership", "equity-institutions", "equity-industries",
  INDUSTRY_VALUATION_FEATURE_ID,
  "articles", "weekly", "events", "quant-screener", "forecast-us-cpi", "forecast-us-nfp", "forecast-us-gdp",
  "quant-regime", "quant-backtest", "quant-factor-research", "quant-robustness",
] as const;
export type ResearchFeature = typeof researchFeatures[number];
export type ResearchPrincipal = User & {
  enabledFeatures: ResearchFeature[];
  scopes: ResearchScope[];
  grantId?: string;
  clientId?: string;
};

export function requireResearchEntitlement(user: User | null): User {
  if (!user) throw new OAuthError("invalid_token", "请登录网站并授权数据连接", 401);
  if (user.role !== "admin" && !isPaidProActive(user)) {
    throw new OAuthError("pro_required", "AI 数据连接需要有效的 Pro 订阅", 403);
  }
  return user;
}

async function authorizeUser(user: User | null): Promise<Omit<ResearchPrincipal, "scopes">> {
  const eligible = requireResearchEntitlement(user);
  const row = await prisma.featureAccessPolicy.findUnique({ where: { id: "default" } });
  const policy = normalizeFeatureAccessPolicy(row?.policy);
  const viewer = { role: eligible.role === "admin" ? "admin" as const : "user" as const, hasProAccess: true };
  const connectionEnabled = eligible.role === "admin" || policy.features["research-mcp"]?.status === "released";
  if (!connectionEnabled) {
    throw new OAuthError("feature_unavailable", "此数据功能暂未开放", 403);
  }
  const enabledFeatures = researchFeatures.filter(feature => resolveFeatureAccess(policy, feature, viewer) === "allowed");
  return { ...eligible, enabledFeatures };
}

export const researchUserBySession = async (req: NextRequest) =>
  authorizeUser(await getAccessUserByToken(getSessionToken(req)));

export function exchangeResearchToken(form: URLSearchParams) {
  return exchangeOAuthToken(form, {
    resource: researchResource,
    registeredClient: researchClient,
    checkUser: async id => authorizeUser(await getUserAccessRecord(id)),
  });
}

export async function authenticateResearch(req: NextRequest): Promise<ResearchPrincipal> {
  const match = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(req.headers.get("authorization") ?? "");
  if (!match) throw new OAuthError("invalid_token", "请先授权 AI 数据连接", 401);
  const credential = await prisma.weeklyOAuthCredential.findUnique({
    where: { hash: hashCredential(match[1]) },
    include: { grant: true },
  });
  const now = Date.now();
  if (!credential || credential.kind !== "access" || credential.consumedAt ||
      credential.expiresAt.getTime() <= now || credential.grant.revokedAt ||
      credential.grant.expiresAt.getTime() <= now || credential.grant.resource !== researchResource()) {
    throw new OAuthError("invalid_token", "授权无效、已过期或已撤销", 401);
  }
  researchClient(credential.grant.clientId);
  let scopes: ResearchScope[];
  try { scopes = parseResearchScopes(credential.grant.scope); }
  catch { throw new OAuthError("invalid_token", "授权权限无效，请重新连接", 401); }
  return {
    ...await authorizeUser(await getUserAccessRecord(credential.grant.userId)),
    scopes,
    grantId: credential.grantId,
    clientId: credential.grant.clientId,
  };
}
