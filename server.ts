import 'dotenv/config';
import express, { type Request, type Response, type NextFunction } from 'express';
import cookieParser from 'cookie-parser';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';
import { recordSignal } from './src/server/signals.ts';
import { runAlertEvaluation, channelsFromEnv } from './src/server/alerts.ts';
import { evaluateAlertConditions, validateAlertRulesPatch, ALERT_CATEGORIES } from './src/server/alertRules.ts';
import {
  loadState,
  saveState,
  appendAudit,
  appendRequestLog,
  appendValidationRun,
  getOrCreateCircuitBreaker,
  getCircuitBreakerState,
} from './src/server/store.ts';
import {
  encryptCredential,
  generateAloApiKey,
  hashApiKey,
  hashPassword,
  verifyPassword,
  createAdminSession,
  verifyAdminSession,
  revokeAdminSession,
  createUserSession,
  verifyUserSession,
  revokeUserSession,
  validateProviderBaseUrl,
  validateProviderBaseUrlResolved,
  extractAuthKeyFromHeaders,
  checkRateLimit,
  sanitizeLogMessage,
  timingSafeEqualHex,
  performDummyPasswordVerify,
  assertEncryptionKeyConfiguredForProduction,
  hasConfiguredEncryptionKey,
} from './src/server/security.ts';
import {
  checkProviderHealth,
  discoverModelsFromProvider,
  executeProviderModelRequest,
  executeProviderModelStream,
  normalizeProviderError,
  resolveProviderApiKey,
} from './src/server/providers.ts';
import { PROVIDER_PRESETS, presetAccessClass } from './src/server/providerPresets.ts';
import {
  selectRoutingCandidates,
  acquireConcurrency,
  releaseConcurrency,
  recordProviderSuccess,
  recordProviderFailure,
  computeBackoffMs,
  sleepMs,
  buildLiteLLMFailoverConfig,
} from './src/server/router.ts';
import {
  parseAnthropicRequest,
  formatAnthropicResponse,
  writeAnthropicSseStart,
  writeAnthropicSseDelta,
  writeAnthropicSseEnd,
  writeAnthropicSseError,
  parseOpenAIRequest,
  formatOpenAIResponse,
  writeOpenAISseStart,
  writeOpenAISseDelta,
  writeOpenAISseEnd,
  parseResponsesRequest,
  formatResponsesOutput,
  writeResponsesSseStart,
  writeResponsesSseDelta,
  writeResponsesSseEnd,
} from './src/server/protocols.ts';
import {
  classifyRequestWithDecisions,
  runHighThinkingAnalysis,
} from './src/server/gemini.ts';
import {
  OAUTH_STATE_COOKIE_NAME,
  getOAuthRedirectUri,
  getProviderCatalog,
  createOAuthAuthorizationRequest,
  consumeOAuthAuthorizationState,
  exchangeOAuthCode,
  startGithubDeviceAuthorization,
  pollDeviceAuthorization,
  cancelDeviceAuthorization,
  renderOAuthCallbackHtml,
} from './src/server/oauthHelpers.ts';
import {
  encryptToBlob,
  decryptFromBlob,
  sanitizeCredentialForView,
  refreshCredentialWithLock,
  selectCredentialFromPool,
  reserveCredentialQuota,
  releaseCredentialQuota,
  markCredentialOutcome,
  parseOfficialCliCredentialImport,
  isTokenExpiringSoon,
} from './src/server/credentialPool.ts';
import type {
  ApiKeyRecord,
  CredentialOwnership,
  CredentialPoolEntry,
  EcosystemAccount,
  EcosystemCategory,
  EcosystemResource,
  EcosystemSubmission,
  ModelRecord,
  ProviderRecord,
  RequestLogRecord,
  RotationStrategy,
  RouteAlias,
  UnifiedInferenceRequest,
} from './src/server/types.ts';

const PORT = Number(process.env.PORT || 3000);
const HOST =
  (process.env.HOST || (process.env.NODE_ENV === 'production' ? '127.0.0.1' : '0.0.0.0')).trim() ||
  '127.0.0.1';
import { registerPlatformRoutes } from './src/server/platformRoutes.ts';
import { ingestDiscoveryCatalog, registerIntelligenceRoutes } from './src/server/intelligenceRoutes.ts';
import { registerMemoryRoutes } from './src/server/memoryRoutes.ts';
import { registerProtocolRoutes } from './src/server/protocolRoutes.ts';
import { registerMediaRoutes } from './src/server/mediaRoutes.ts';
import { registerLegacyCompatibilityRoutes } from './src/server/legacyCompatibility.ts';
import { sendEmail, sendSms } from './src/server/messagingAdapters.ts';
import {
  verifyAdminToken,
  extractAdminToken,
  registerSessionValidator,
  registerSessionCsrfValidator,
  requireAdminOrSession as requireSharedAdmin,
} from './src/core/security/auth.ts';
import { LoginThrottle } from './src/core/security/loginThrottle.ts';
import { resolveRequestId } from './src/core/security/requestContext.ts';
import { strictTransportSecurityValue } from './src/core/security/headers.ts';
import { buildCsp } from './src/core/security/csp.ts';
import { parseCorsPolicy, isOriginAllowed, corsAllowOriginValue } from './src/core/security/corsPolicy.ts';
import { resolveContainedPath } from './src/core/security/paths.ts';
import { redactSecretsInText } from './src/core/security/redact.ts';
import { createGatewayControlRouter, createUnifiedGatewayV1Router } from './src/core/gateway/gatewayRouter.ts';
import { startRotationLoop, stopRotationLoop } from './src/core/gateway/rotationLoop.ts';
import { BackgroundJobScheduler, kickJobProcessing } from './src/server/jobs.ts';
import {
  buildFreeApiAgentStatus,
  getFreeApiAgentConfig,
  runFreeApiDiscoveryLoop,
  updateFreeApiAgentConfig,
} from './src/server/freeApiAgent.ts';
import {
  addSectorSlot,
  buildPublicBrandedSectors,
  buildVirtualOfficeStatus,
  isBrandShieldEnabled,
  recordSlotUsage,
  runQuotaAccountantTick,
  scanRecentOpenSourceRepos,
  setBrandShieldEnabled,
} from './src/server/sectorLoops.ts';
import {
  getQuotaLedgerSnapshot,
  releaseQuotaReservation,
  reserveQuota,
} from './src/server/quotaLedger.ts';
import {
  buildDepartmentsSummary,
  buildEcosystemOsStatus,
  buildResourceSectorsAZ,
  enqueueDepartmentTask,
  evaluateFailoverSelection,
  probeSingleEndpoint,
  runAutomatedHarvestAndHealthLoop,
  TOTAL_AI_EMPLOYEES,
  updateDepartmentTaskStatus,
  verifyEcosystemCatalogHealth,
} from './src/server/resourceEcosystem.ts';
import {
  buildSelfEvolutionStatus,
  createEvolutionProposal,
  decideEvolutionProposal,
  verifyEvolutionProposal,
} from './src/server/selfEvolutionEngine.ts';
const app = express();
{
  // Forwarded headers are untrusted unless the operator explicitly enables a
  // proxy. Defaulting to one proxy would let every direct client spoof its IP
  // and evade both login throttling and API rate limits.
  const tp = process.env.TRUST_PROXY?.trim();
  const trustProxyValue: boolean | number | string =
    tp === undefined || tp === '' || tp === 'false' || tp === '0'
      ? false
      : tp === 'true' || tp === '1'
        ? true
        : Number.isFinite(Number(tp)) ? Number(tp) : tp;
  app.set('trust proxy', trustProxyValue);
}
app.disable('x-powered-by');
app.disable('etag');
app.use(express.json({ limit: '4mb' }));
app.use(cookieParser());

// Attach a validated correlation ID to every request, including errors and
// responses emitted before the API routers.
app.use((req: Request, res: Response, next: NextFunction) => {
  const reqId = resolveRequestId(req.headers['x-request-id']);
  (req as Request & { requestId?: string }).requestId = reqId;
  res.locals.requestId = reqId;
  res.setHeader('X-Request-Id', reqId);
  res.setHeader('X-ALO-Request-Id', reqId);
  next();
});

// Security headers on every response (API + served SPA).
app.use((_req: Request, res: Response, next: NextFunction) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  const isProduction = process.env.NODE_ENV === 'production';
  res.setHeader('Content-Security-Policy', buildCsp(isProduction ? 'production' : 'development'));
  const hsts = strictTransportSecurityValue(isProduction);
  if (hsts) res.setHeader('Strict-Transport-Security', hsts);
  next();
});

// CORS is deliberately limited to the public /v1 surface. The internal /api
// control plane is same-origin and must never receive reflected CORS headers.
const corsEnv = process.env.CORS_ALLOWED_ORIGINS ?? [
  process.env.APP_URL,
  process.env.ALO_APP_URL,
  process.env.ALO_AI_GATEWAY_URL,
  process.env.ALO_CORS_ORIGINS,
].filter((value): value is string => Boolean(value?.trim())).join(',');
const CORS_POLICY = parseCorsPolicy(corsEnv || undefined, process.env.NODE_ENV);
for (const warning of CORS_POLICY.warnings) console.warn(`[cors] ${warning}`);

function applyV1Cors(req: Request, res: Response): void {
  const origin = req.headers.origin;
  if (!origin) return;
  res.setHeader('Vary', 'Origin');
  if (!isOriginAllowed(CORS_POLICY, origin)) return;
  res.setHeader('Access-Control-Allow-Origin', corsAllowOriginValue(CORS_POLICY, origin));
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Authorization, Content-Type, x-api-key, x-goog-api-key, x-alo-compression, anthropic-version',
  );
  res.setHeader('Access-Control-Max-Age', '600');
  // No Access-Control-Allow-Credentials: /v1 uses explicit API-key headers.
}

app.use('/v1', (req: Request, res: Response, next: NextFunction) => {
  applyV1Cors(req, res);
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  next();
});

// Two API-key generations coexist during the migration. Keys issued by the
// unified control plane use the gateway router; legacy sk-alo-ai keys continue
// through the existing /v1 handlers below. Dispatch by the unguessable key
// format, not by a speculative authentication pass (which would consume RPM).
const unifiedGatewayRouter = createUnifiedGatewayV1Router();
app.use('/v1', (req: Request, res: Response, next: NextFunction) => {
  const authorization = req.headers.authorization;
  const bearer = typeof authorization === 'string' && /^Bearer\s+/i.test(authorization)
    ? authorization.replace(/^Bearer\s+/i, '').trim()
    : '';
  const headerKey = req.headers['x-api-key'] || req.headers['x-goog-api-key'];
  const rawKey = bearer || (typeof headerKey === 'string' ? headerKey.trim() : '');
  if (rawKey.startsWith('alo-live-')) return unifiedGatewayRouter(req, res, next);
  next();
});

/**
 * Express 4 does not forward rejected promises from async handlers to the
 * error middleware. Wrap every async route so failures become JSON errors
 * instead of hung requests.
 */
function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<void>
): (req: Request, res: Response, next: NextFunction) => void {
  return (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

function clientIp(req: Request): string {
  return req.ip || req.socket?.remoteAddress || 'local';
}

// One bounded, per-client-IP budget for the internal API. It runs before any
// route guard so anonymous requests cannot bypass throttling, while non-API
// static assets remain unaffected.
const apiIpRequestCounts = new Map<string, { count: number; resetAt: number }>();
app.use((req: Request, res: Response, next: NextFunction) => {
  if (!req.path.startsWith('/api/')) return next();
  const now = Date.now();
  for (const [ip, record] of apiIpRequestCounts) {
    if (now > record.resetAt) apiIpRequestCounts.delete(ip);
  }
  const ip = clientIp(req);
  const configuredLimit = Number(process.env.RATE_LIMIT_PER_MIN || 200);
  const limit = Number.isFinite(configuredLimit) && configuredLimit > 0 ? Math.floor(configuredLimit) : 200;
  let record = apiIpRequestCounts.get(ip);
  if (!record || now > record.resetAt) {
    record = { count: 0, resetAt: now + 60_000 };
    apiIpRequestCounts.set(ip, record);
  }
  record.count += 1;
  if (record.count > limit) {
    res.setHeader('Retry-After', String(Math.max(1, Math.ceil((record.resetAt - now) / 1000))));
    return res.status(429).json({ success: false, error: 'Too many requests sent. Please wait a minute.' });
  }
  next();
});

// Helpers for auth
function getAdminBearerToken(req: Request): string | null {
  const auth = req.headers.authorization;
  if (typeof auth === 'string' && /^Bearer\s+/i.test(auth)) {
    return auth.replace(/^Bearer\s+/i, '').trim();
  }
  return null;
}

function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  // Support the documented static admin token as well as the older login
  // session. ALO API keys are never accepted by this control-plane guard.
  const adminHeader = req.headers['x-alo-admin-token'];
  const bearerToken = getAdminBearerToken(req);
  if (
    (typeof adminHeader === 'string' && verifyAdminToken(adminHeader))
    || (bearerToken && verifyAdminToken(bearerToken))
  ) {
    res.locals.adminActor = 'super-admin';
    next();
    return;
  }
  const legacySession = verifyAdminSession(bearerToken);
  if (legacySession) {
    res.locals.adminActor = legacySession.actor;
    next();
    return;
  }
  // Browser sessions use the shared guard so cookie-authenticated mutations
  // receive the same Origin and CSRF checks as /api/gateway/*.
  if (hasValidSession(req)) {
    requireSharedAdmin(req, res, () => {
      res.locals.adminActor = 'console-session';
      next();
    });
    return;
  }
  res.status(401).json({
    error: {
      type: 'authentication_error',
      category: 'alo_authentication',
      message: 'Valid ALO Super Admin session required.',
    },
  });
}

const SESSION_COOKIE = "alo_admin_session";
/** Readable (not HttpOnly) double-submit cookie: the console echoes it in x-alo-csrf. */
const CSRF_COOKIE = "alo_csrf";
const CSRF_HEADER = "x-alo-csrf";
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;

interface SessionPayload {
  exp: number;
  csrf: string;
}

function sessionSigningKey(): Buffer {
  const secret = process.env.ALO_ADMIN_TOKEN?.trim();
  if (!secret || secret.length < 16) return Buffer.alloc(0);
  return crypto.createHash("sha256").update(`alo-session:${secret}`).digest();
}

function createSessionToken(): { token: string; csrf: string } {
  const key = sessionSigningKey();
  if (!key.length) return { token: "", csrf: "" };
  const csrf = crypto.randomBytes(24).toString("base64url");
  const payload: SessionPayload = { exp: Date.now() + SESSION_TTL_MS, csrf };
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = crypto.createHmac("sha256", key).update(body).digest("base64url");
  return { token: `${body}.${sig}`, csrf };
}

function safeEqualStrings(a: string, b: string): boolean {
  const ha = crypto.createHash("sha256").update(a).digest();
  const hb = crypto.createHash("sha256").update(b).digest();
  return crypto.timingSafeEqual(ha, hb) && a.length === b.length;
}

function parseSessionToken(token: string): SessionPayload | null {
  const key = sessionSigningKey();
  if (!key.length || !token || !token.includes(".")) return null;
  const [body, sig] = token.split(".");
  const expected = crypto.createHmac("sha256", key).update(body).digest("base64url");
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(body, "base64url").toString("utf-8")) as Partial<SessionPayload>;
    if (typeof parsed?.exp !== "number" || parsed.exp <= Date.now()) return null;
    if (typeof parsed?.csrf !== "string" || parsed.csrf.length < 16) return null;
    return { exp: parsed.exp, csrf: parsed.csrf };
  } catch {
    return null;
  }
}

function readCookie(req: Request, name: string): string {
  const raw = req.headers.cookie || "";
  const match = raw
    .split(";")
    .map((c) => c.trim())
    .find((c) => c.startsWith(`${name}=`));
  if (!match) return "";
  try {
    return decodeURIComponent(match.slice(name.length + 1));
  } catch {
    return "";
  }
}

function sessionPayload(req: Request): SessionPayload | null {
  return parseSessionToken(readCookie(req, SESSION_COOKIE));
}

function hasValidSession(req: Request): boolean {
  return Boolean(sessionPayload(req));
}

/**
 * Double-submit CSRF validation for cookie-authenticated mutations.
 * The token is bound to the signed session payload, so a cross-site attacker
 * cannot mint one even if they can cause the browser to send the cookie.
 */
function hasValidSessionCsrf(req: Request): boolean {
  const session = sessionPayload(req);
  if (!session) return false;
  const header = req.headers[CSRF_HEADER];
  const presented = Array.isArray(header) ? header[0] : header;
  if (typeof presented !== "string" || !presented) return false;
  return safeEqualStrings(presented.trim(), session.csrf);
}

/** Daily session exchange: verifies the admin token and issues the cookie. */
// Brute-force protection for the admin token: per-IP failure lockout (see loginThrottle.ts).
const adminLoginThrottle = new LoginThrottle();
app.post("/api/session", (req, res) => {
  const throttleKey = clientIp(req);
  const lockedFor = adminLoginThrottle.retryAfterSeconds(throttleKey);
  if (lockedFor > 0) {
    res.setHeader("Retry-After", String(lockedFor));
    return res.status(429).json({ success: false, error: "Too many failed login attempts. Try again later." });
  }
  const presented = String(req.body?.adminToken || "").trim() || req.headers["x-alo-admin-token"];
  if (!verifyAdminToken(String(presented || ""))) {
    adminLoginThrottle.recordFailure(throttleKey);
    return res.status(401).json({ success: false, error: "Invalid admin token." });
  }
  adminLoginThrottle.recordSuccess(throttleKey);
  const { token, csrf } = createSessionToken();
  if (!token) return res.status(503).json({ success: false, error: "Admin token not configured." });
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  const maxAge = SESSION_TTL_MS / 1000;
  res.setHeader("Set-Cookie", [
    `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure}`,
    // The CSRF cookie is intentionally readable: it is a double-submit value,
    // not a credential on its own, and the signed session binds it.
    `${CSRF_COOKIE}=${encodeURIComponent(csrf)}; Path=/; SameSite=Strict; Max-Age=${maxAge}${secure}`
  ]);
  return res.json({ success: true, expiresInSec: maxAge, csrfToken: csrf });
});

app.get("/api/session", (req, res) => {
  return res.json({ success: true, authenticated: hasValidSession(req) || verifyAdminToken(extractAdminToken(req)) });
});

app.delete("/api/session", (_req, res) => {
  res.setHeader("Set-Cookie", [
    `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0`,
    `${CSRF_COOKIE}=; Path=/; SameSite=Strict; Max-Age=0`
  ]);
  return res.json({ success: true });
});

// Route guards use the shared implementation; the cookie check is injected here
// because only server.ts knows the cookie name and signing format.
registerSessionValidator(hasValidSession);
registerSessionCsrfValidator(hasValidSessionCsrf);


// --- START OF WORKSPACE FILE ENDPOINTS ---
//
// These routes read and write files inside the project workspace, so they are
// admin-only. Containment uses canonical (realpath-based) matching: a plain
// startsWith() check accepts sibling directories such as `<cwd>-backup`, and
// follows symlinks out of the tree.
const WORKSPACE_ROOT = () => fs.realpathSync(process.cwd());

app.get("/api/workspace/files", requireAdmin, (_req, res) => {
  try {
    const rootDir = WORKSPACE_ROOT();
    const excludeList = new Set([
      "node_modules", ".git", "dist", "build", ".next", ".cache", "coverage", "tmp", "logs",
      ".arena", ".venv", "out", "target"
    ]);

    function buildTree(dirPath: string, relativePath = ""): any[] {
      const entries = fs.readdirSync(dirPath, { withFileTypes: true });
      const nodes: any[] = [];
      for (const entry of entries) {
        if (excludeList.has(entry.name)) continue;
        if (entry.name.startsWith(".env")) continue; // never enumerate secret files
        const relPath = relativePath ? `${relativePath}/${entry.name}` : entry.name;
        const fullPath = path.join(dirPath, entry.name);
        if (entry.isSymbolicLink()) continue;
        if (entry.isDirectory()) {
          let children: any[] = [];
          try {
            children = buildTree(fullPath, relPath);
          } catch {
            children = [];
          }
          nodes.push({
            name: entry.name,
            type: "folder",
            path: "/" + relPath,
            children: children.sort((a, b) => (a.type !== b.type ? (a.type === "folder" ? -1 : 1) : a.name.localeCompare(b.name)))
          });
        } else {
          nodes.push({ name: entry.name, type: "file", path: "/" + relPath });
        }
      }
      return nodes;
    }

    const tree = buildTree(rootDir);
    tree.sort((a, b) => (a.type !== b.type ? (a.type === "folder" ? -1 : 1) : a.name.localeCompare(b.name)));
    return res.json({ success: true, files: tree });
  } catch {
    return res.status(500).json({ success: false, error: "Unable to read workspace tree." });
  }
});

app.post("/api/workspace/file/content", requireAdmin, (req, res) => {
  const { filePath } = req.body || {};
  if (!filePath || typeof filePath !== "string") {
    return res.status(400).json({ success: false, error: "filePath parameter is required." });
  }
  const resolved = resolveContainedPath(WORKSPACE_ROOT(), filePath, { mustExist: true });
  if (!resolved) return res.status(403).json({ success: false, error: "Access denied." });
  if (path.basename(resolved).startsWith(".env")) {
    return res.status(403).json({ success: false, error: "Access denied." });
  }
  try {
    const stats = fs.statSync(resolved);
    if (!stats.isFile()) return res.status(400).json({ success: false, error: "Not a file." });
    if (stats.size > 2 * 1024 * 1024) {
      return res.status(413).json({ success: false, error: "File too large to display." });
    }
    return res.json({ success: true, content: fs.readFileSync(resolved, "utf-8") });
  } catch {
    return res.status(500).json({ success: false, error: "Unable to read file." });
  }
});

app.post("/api/workspace/file/save", requireAdmin, (req, res) => {
  const { filePath, content } = req.body || {};
  if (!filePath || typeof filePath !== "string" || content === undefined) {
    return res.status(400).json({ success: false, error: "filePath and content are required." });
  }
  const root = WORKSPACE_ROOT();
  const resolved = resolveContainedPath(root, filePath, { mustExist: false });
  if (!resolved) return res.status(403).json({ success: false, error: "Access denied." });
  if (path.basename(resolved).startsWith(".env")) {
    return res.status(403).json({ success: false, error: "Access denied." });
  }
  // Never allow writing into VCS metadata or dependency trees.
  const relative = path.relative(root, resolved);
  if (relative.split(path.sep).some((seg) => [".git", "node_modules", "dist"].includes(seg))) {
    return res.status(403).json({ success: false, error: "Access denied." });
  }
  try {
    fs.mkdirSync(path.dirname(resolved), { recursive: true });
    fs.writeFileSync(resolved, String(content), "utf-8");
    console.log(`[Workspace File Save] File updated: ${redactSecretsInText(relative)}`);
    return res.json({ success: true, message: "File saved successfully." });
  } catch {
    return res.status(500).json({ success: false, error: "Unable to save file." });
  }
});
// --- END OF WORKSPACE FILE ENDPOINTS ---

const API_KEY_SCOPE_VALUES = [
  'chat',
  'image',
  'video',
  'audio',
  'embeddings',
  'tools',
  'admin',
  // Backwards-compatible scopes used by existing gateway-state.json records.
  'inference',
  'local:inference',
  'models:read',
  'usage:read',
] as const;

const API_KEY_SCOPE_SCHEMA = z.enum(API_KEY_SCOPE_VALUES);
const DEFAULT_API_KEY_SCOPES = ['inference', 'models:read', 'usage:read'];
const LEGACY_INFERENCE_SCOPES = new Set(['inference', 'local:inference']);

function scopesForApiKey(key: ApiKeyRecord): string[] {
  // Missing metadata belongs to pre-scope keys. An explicitly empty list is
  // still an explicit authorization decision and must not restore access.
  return Array.isArray(key.scopes) ? key.scopes : DEFAULT_API_KEY_SCOPES;
}

function apiKeyHasScope(key: ApiKeyRecord, required: string): boolean {
  const scopes = scopesForApiKey(key);
  if (scopes.includes('admin') || scopes.includes(required)) return true;
  // Existing inference keys predate the capability-specific scope names.
  // Keep them working without granting the separate tools/usage permissions.
  if (required === 'usage:read') return [...LEGACY_INFERENCE_SCOPES].some((scope) => scopes.includes(scope));
  if (['chat', 'image', 'video', 'audio', 'embeddings'].includes(required)) {
    return scopes.includes('inference');
  }
  return false;
}

function requiredApiKeyScope(requestPath: string): string | null {
  if (requestPath === '/v1/usage') return 'usage:read';
  if (requestPath === '/v1/chat/completions' || requestPath === '/v1/messages' ||
      requestPath === '/v1/messages/count_tokens' || requestPath === '/v1/responses') return 'chat';
  if (requestPath === '/v1/embeddings') return 'embeddings';
  if (requestPath === '/v1/images/generations') return 'image';
  if (requestPath === '/v1/video/generations' || requestPath === '/v1/videos' || requestPath.startsWith('/v1/videos/')) return 'video';
  if (requestPath === '/v1/images/edits') return 'image';
  if (requestPath === '/v1/audio/speech' || requestPath === '/v1/audio/transcriptions' || requestPath === '/v1/audio/translations') return 'audio';
  if (requestPath === '/v1/search') return 'tools';
  // Unsupported operations deliberately remain honest 501 responses after
  // authentication; messaging has its own consent and idempotency contract.
  return null;
}

function authorizeApiKeyRequest(req: Request, res: Response): boolean {
  const key = res.locals.aloApiKey as ApiKeyRecord | undefined;
  if (!key) return false;
  // Express routing is case-insensitive and accepts trailing slashes by
  // default. Authorize the normalized route path, not a raw-url lookalike.
  const rawPath = req.originalUrl.split('?', 1)[0];
  const requestPath = (rawPath.length > 1 ? rawPath.replace(/\/+$/, '') : rawPath).toLowerCase();
  const required = requiredApiKeyScope(requestPath);
  if (!required || apiKeyHasScope(key, required)) return true;
  res.status(403).json({
    type: 'error',
    error: {
      type: 'permission_error',
      code: 'alo_key_scope_required',
      message: `This ALO API key does not include the required '${required}' scope.`,
    },
  });
  return false;
}

function authenticateApiKey(req: Request, res: Response): ApiKeyRecord | null {
  // The /v1 middleware authenticates once per request. Route handlers still
  // use this function because they need the key record, but must not consume
  // a second RPM slot or repeat quota/audit work for the same request.
  const cachedKey = res.locals.aloApiKey as ApiKeyRecord | undefined;
  if (cachedKey) return cachedKey;

  const state = loadState();
  const { rawKey } = extractAuthKeyFromHeaders(req.headers);
  if (!rawKey) {
    res.status(401).json({
      type: 'error',
      error: {
        type: 'authentication_error',
        message: 'Missing ALO API key. Supply Authorization: Bearer sk-alo-ai-... or x-api-key header.',
      },
    });
    return null;
  }

  const candidateHash = hashApiKey(rawKey);
  const keyRecord = state.apiKeys.find((k) => timingSafeEqualHex(k.keyHash, candidateHash));
  if (!keyRecord) {
    res.status(401).json({
      type: 'error',
      error: { type: 'authentication_error', message: 'Invalid ALO API key.' },
    });
    return null;
  }

  if (keyRecord.status === 'revoked') {
    res.status(403).json({
      type: 'error',
      error: { type: 'permission_error', message: 'This ALO API key has been revoked.' },
    });
    return null;
  }
  if (keyRecord.status === 'expired') {
    res.status(403).json({
      type: 'error',
      error: { type: 'permission_error', message: 'This ALO API key has expired.' },
    });
    return null;
  }

  const expiresAtMs = keyRecord.expiresAt ? Date.parse(keyRecord.expiresAt) : Number.NaN;
  if (keyRecord.expiresAt && (!Number.isFinite(expiresAtMs) || expiresAtMs < Date.now())) {
    keyRecord.status = 'expired';
    saveState(state);
    res.status(403).json({
      type: 'error',
      error: { type: 'permission_error', message: 'This ALO API key has expired.' },
    });
    return null;
  }

  const rl = checkRateLimit(keyRecord.id, keyRecord.rateLimitRpm);
  res.setHeader('X-RateLimit-Limit', String(keyRecord.rateLimitRpm));
  res.setHeader('X-RateLimit-Remaining', String(rl.remaining));
  if (!rl.allowed) {
    recordSignal('rate_limited', keyRecord.id);
    res.setHeader('Retry-After', String(rl.resetSeconds));
    res.status(429).json({
      type: 'error',
      error: {
        type: 'rate_limit_error',
        message: `Rate limit exceeded (${keyRecord.rateLimitRpm} RPM). Retry in ${rl.resetSeconds}s.`,
      },
    });
    return null;
  }

  // Daily token check
  const startOfDay = new Date();
  startOfDay.setUTCHours(0, 0, 0, 0);
  const usedToday = state.requestLogs
    .filter((l) => l.keyId === keyRecord.id && new Date(l.timestamp).getTime() >= startOfDay.getTime())
    .reduce((sum, l) => sum + l.inputTokens + l.outputTokens, 0);
  if (usedToday >= keyRecord.dailyTokenLimit) {
    recordSignal('daily_quota_exhausted', keyRecord.id);
    res.status(429).json({
      type: 'error',
      error: {
        type: 'rate_limit_error',
        message: `Daily token limit reached (${keyRecord.dailyTokenLimit.toLocaleString()} tokens).`,
      },
    });
    return null;
  }

  res.locals.aloApiKey = keyRecord;
  return keyRecord;
}

// Every active /v1 route is private to an ALO Labs API key. Keep health and
// public catalog routes outside /v1 instead of creating authentication
// exceptions for individual handlers. The cached key above prevents the route
// handlers' existing authentication calls from consuming RPM twice.
app.use('/v1', (req: Request, res: Response, next: NextFunction) => {
  if (!authenticateApiKey(req, res) || !authorizeApiKeyRequest(req, res)) return;
  next();
});

function sanitizeProviderForPublic(p: ProviderRecord) {
  // Public catalog shape only. Secret-config status (hasEnvKey /
  // hasStoredCredential), health messages (which can hint at account/env
  // state) and quota internals are admin-only — see /admin/providers.
  return {
    id: p.id,
    name: p.name,
    type: p.type,
    enabled: p.enabled,
    priority: p.priority,
    isLocal: p.isLocal,
    requiresApiKey: p.requiresApiKey,
    accessClass: p.accessClass ?? null,
    healthStatus: p.healthStatus,
    lastHealthCheckAt: p.lastHealthCheckAt,
    // Expose baseUrl only in admin endpoint or non-secret host summary
  };
}

function sanitizeApiKeyForView(k: ApiKeyRecord) {
  return {
    id: k.id,
    name: k.name,
    ownerLabel: k.ownerLabel,
    ownerEmail: k.ownerEmail,
    prefix: k.prefix,
    status: k.status,
    scopes: scopesForApiKey(k),
    tenantId: k.tenantId || 'default',
    allowedModels: k.allowedModels,
    allowPaidModels: k.allowPaidModels,
    rateLimitRpm: k.rateLimitRpm,
    dailyTokenLimit: k.dailyTokenLimit,
    expiresAt: k.expiresAt,
    lastUsedAt: k.lastUsedAt,
    totalRequests: k.totalRequests,
    totalTokens: k.totalTokens,
    createdAt: k.createdAt,
  };
}

let metricsCache: { at: number; key: string; value: ReturnType<typeof computeAggregateMetricsUncached> } | null = null;

function computeAggregateMetrics() {
  const state = loadState();
  // Short-lived cache: public overview is unauthenticated, so repeated hits
  // must not re-scan/sort the full log set on every request.
  const key = `${state.requestLogs.length}|${state.providers.length}|${state.models.length}|${state.apiKeys.length}`;
  const now = Date.now();
  if (metricsCache && metricsCache.key === key && now - metricsCache.at < 2000) {
    return metricsCache.value;
  }
  const value = computeAggregateMetricsUncached();
  metricsCache = { at: now, key, value };
  return value;
}

function computeAggregateMetricsUncached() {
  const state = loadState();
  const logs = state.requestLogs;
  const totalRequests = logs.length;
  const successfulRequests = logs.filter((l) => l.httpStatus >= 200 && l.httpStatus < 400).length;
  const failedRequests = totalRequests - successfulRequests;
  const freeTierRequests = logs.filter(
    (l) => l.classification === 'free_hosted' || l.classification === 'free_restricted'
  ).length;
  const localRequests = logs.filter((l) => l.isLocal).length;
  const paidRequests = logs.filter((l) => l.classification === 'paid_hosted').length;
  const fallbackEvents = logs.filter((l) => l.fallbackAttempts.length > 0).length;
  const rateLimitEvents = logs.filter((l) => l.httpStatus === 429).length;
  const inputTokens = logs.reduce((s, l) => s + l.inputTokens, 0);
  const outputTokens = logs.reduce((s, l) => s + l.outputTokens, 0);
  const estimatedCostUsd = logs.reduce((s, l) => s + l.estimatedCostUsd, 0);

  const latencies = logs.map((l) => l.latencyMs).filter((n) => n >= 0).sort((a, b) => a - b);
  const percentile = (p: number) => {
    if (latencies.length === 0) return null;
    const idx = Math.min(latencies.length - 1, Math.floor((p / 100) * latencies.length));
    return latencies[idx];
  };

  const errorBreakdown: Record<string, number> = {};
  for (const l of logs) {
    if (l.diagnosticCategory !== 'none') {
      errorBreakdown[l.diagnosticCategory] = (errorBreakdown[l.diagnosticCategory] || 0) + 1;
    }
  }

  return {
    totalRequests,
    successfulRequests,
    failedRequests,
    freeTierRequests,
    localRequests,
    paidRequests,
    fallbackEvents,
    rateLimitEvents,
    inputTokens,
    outputTokens,
    totalTokens: inputTokens + outputTokens,
    estimatedCostUsd,
    activeProviders: state.providers.filter((p) => p.enabled && (p.hasEnvKey || p.hasStoredCredential || !p.requiresApiKey)).length,
    totalProviders: state.providers.length,
    availableModels: state.models.filter((m) => m.enabled && m.classification !== 'disabled').length,
    validatedModels: state.models.filter((m) => m.validationStatus === 'validated').length,
    totalModels: state.models.length,
    p50LatencyMs: percentile(50),
    p95LatencyMs: percentile(95),
    p99LatencyMs: percentile(99),
    errorBreakdown,
    activeApiKeys: state.apiKeys.filter((k) => k.status === 'active').length,
  };
}

// --- Core Health & Discovery Endpoints ---

const healthHandler = (_req: Request, res: Response) => {
  res.json({
    status: 'ok',
    service: 'alo-ai-gateway',
    timestamp: new Date().toISOString(),
    environment: process.env.NODE_ENV || 'development',
  });
};
app.get('/health', healthHandler);
app.get('/healthz', healthHandler);

app.get('/ready', asyncHandler(async (_req, res) => {
  const state = loadState();
  const hasAnyUsableProvider = state.providers.some(
    (p) => p.enabled && (p.hasEnvKey || p.hasStoredCredential || p.healthStatus === 'healthy')
  );
  const redisPing = await sharedRedisStore.ping();
  res.status(hasAnyUsableProvider ? 200 : 503).json({
    ready: hasAnyUsableProvider,
    providersConfigured: state.providers.filter((p) => p.hasEnvKey || p.hasStoredCredential).length,
    modelsRegistered: state.models.length,
    routingMode: state.routingPolicy.mode,
    allowPaidFallback: state.routingPolicy.allowPaidFallback,
    redis: {
      prefix: REDIS_PREFIX,
      backend: redisPing.backend,
      ok: redisPing.ok,
      latencyMs: redisPing.latencyMs,
    },
  });
}));

// Strict internal mode: when ALO_REQUIRE_KEY_FOR_MODELS=true, enforce API key
// authentication across EVERY /v1/* endpoint (including /v1/models, /v1/models/:id,
// /v1/providers, /v1/sectors, /v1/resources, /v1/agents, and /v1/models/availability).
app.use('/v1', (req, res, next) => {
  if (process.env.ALO_REQUIRE_KEY_FOR_MODELS === 'true') {
    const keyRecord = authenticateApiKey(req, res);
    if (!keyRecord) return;
  }
  next();
});

app.get('/v1/models', (req, res) => {
  if (!authenticateApiKey(req, res)) return;
  const state = loadState();
  const shielded = isBrandShieldEnabled();
  const visibleModels = state.models
    .filter((m) => m.enabled && m.classification !== 'disabled')
    .map((m) => ({
      id: m.id,
      object: 'model',
      owned_by: shielded ? 'alolabs' : m.providerId,
      display_name: m.displayName,
      ...(shielded ? {} : { provider_model_id: m.providerModelId }),
      classification: m.classification,
      validation_status: m.validationStatus,
      context_window: m.contextWindow,
      capabilities: m.capabilities,
      aliases: m.aliases,
      availability: m.availability,
      pricing_note: m.pricing.note,
      pricing_source: m.pricing.source,
    }));
  const aliases = (Object.keys(state.routingPolicy.aliasBindings) as RouteAlias[]).map((alias) => ({
    id: alias,
    object: 'model_alias',
    targets: shielded ? ['alolabs-auto-loop'] : state.routingPolicy.aliasBindings[alias],
  }));
  res.json({
    object: 'list',
    gateway: 'https://api.alolabs.net/v1',
    brand_shield: shielded,
    data: visibleModels,
    aliases,
  });
});

app.get('/v1/sectors', (_req, res) => {
  res.json({
    gateway: 'https://api.alolabs.net/v1',
    brand: 'alolabs',
    sectors: buildPublicBrandedSectors(),
  });
});

function isEcosystemV2Enabled(): boolean {
  return process.env.ALO_FEATURE_ECOSYSTEM_V2 !== 'false';
}

function isMessagingAdapterEnabled(): boolean {
  return process.env.ALO_FEATURE_MESSAGING_ADAPTERS === 'true';
}

function computeSmsSegments(message: string): { encoding: 'GSM-7' | 'UCS-2'; chars: number; septets: number; segments: number } {
  const gsmBasic = /^[\n\r @£$¥èéùìòÇØøÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ!"#¤%&'()*+,\-./0-9:;<=>?¡A-ZÄÖÑÜ§¿a-zäöñüà^{}\\[~\]|€]*$/;
  const gsmExtended = /[\^{}\\[~\]|€]/g;
  const chars = message.length;
  if (gsmBasic.test(message)) {
    const extCount = message.match(gsmExtended)?.length ?? 0;
    const septets = chars + extCount;
    const segments = septets === 0 ? 0 : septets <= 160 ? 1 : Math.ceil(septets / 153);
    return { encoding: 'GSM-7', chars, septets, segments };
  }
  const segments = chars === 0 ? 0 : chars <= 70 ? 1 : Math.ceil(chars / 67);
  return { encoding: 'UCS-2', chars, septets: chars, segments };
}

app.get('/v1/resources', (_req, res) => {
  if (!isEcosystemV2Enabled()) {
    res.status(404).json({ error: { type: 'feature_disabled', message: 'Ecosystem V2 endpoints are disabled.' } });
    return;
  }
  const state = loadState();
  const sectors = buildResourceSectorsAZ(state).map((s) => ({
    code: s.code,
    name: s.name,
    resourceCount: s.resourceCount,
    approvedCount: s.approvedCount,
    needsReviewCount: s.needsReviewCount,
    defaultQuotaPolicy: s.defaultQuotaPolicy,
  }));
  res.json({
    gateway: 'https://api.alolabs.net/v1',
    brand: 'alolabs',
    totalResources: state.ecosystemResources.length,
    sectorCount: sectors.length,
    sectors,
  });
});

app.get('/v1/agents', (_req, res) => {
  if (!isEcosystemV2Enabled()) {
    res.status(404).json({ error: { type: 'feature_disabled', message: 'Ecosystem V2 endpoints are disabled.' } });
    return;
  }
  const departments = buildDepartmentsSummary().map((d) => ({
    id: d.id,
    name: d.name,
    headcount: d.headcount,
    employeeRange: d.employeeRange,
    modelAlias: d.modelPreference,
    scope: d.scope,
    activeTasks: d.activeTasks,
    queuedTasks: d.queuedTasks,
  }));
  res.json({
    gateway: 'https://api.alolabs.net/v1',
    brand: 'alolabs',
    totalEmployees: TOTAL_AI_EMPLOYEES,
    departmentCount: departments.length,
    departments,
  });
});

const smsRequestSchema = z.object({
  to: z.string().trim().regex(/^\+?[1-9]\d{6,14}$/, 'Recipient must be a valid E.164-like phone number.'),
  message: z.string().min(1).max(1600),
  optOutChecked: z.boolean().optional(),
  consentConfirmed: z.boolean().optional(),
  idempotencyKey: z.string().trim().min(8).max(200).optional(),
});

app.post('/v1/sms', asyncHandler(async (req, res) => {
  const keyRecord = authenticateApiKey(req, res);
  if (!keyRecord) return;
  const parsed = smsRequestSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({
      type: 'error',
      error: { type: 'invalid_request_error', message: 'Invalid SMS payload.' },
      issues: parsed.error.issues,
    });
    return;
  }
  if (parsed.data.optOutChecked === false || (isMessagingAdapterEnabled() && parsed.data.consentConfirmed !== true && parsed.data.optOutChecked !== true)) {
    res.status(403).json({
      type: 'error',
      error: {
        type: 'consent_required',
        message: 'SMS blocked because recipient consent/opt-out verification was not confirmed.',
      },
    });
    return;
  }
  if (!isMessagingAdapterEnabled()) {
    const stats = computeSmsSegments(parsed.data.message);
    res.status(503).json({
      type: 'error',
      error: {
        type: 'provider_not_configured',
        message: 'No SMS gateway credential is configured. Connect a provider in Virtual Office > SMS Sector.',
      },
      segments: stats.segments,
      encoding: stats.encoding,
      chars: stats.chars,
    });
    return;
  }
  const idempotencyKey = parsed.data.idempotencyKey || req.headers['idempotency-key'];
  if (typeof idempotencyKey !== 'string' || idempotencyKey.trim().length < 8) {
    res.status(400).json({ type: 'error', error: { type: 'idempotency_key_required', message: 'Supply an Idempotency-Key header or idempotencyKey field.' } });
    return;
  }
  const result = await sendSms({
    to: parsed.data.to,
    message: parsed.data.message,
    consentConfirmed: parsed.data.consentConfirmed === true || parsed.data.optOutChecked === true,
    idempotencyKey: idempotencyKey.trim(),
  });
  if (!result.ok) {
    res.status(result.statusCode).json({
      type: 'error',
      error: { type: result.error?.code || 'sms_failed', message: result.error?.message || 'SMS delivery failed.' },
      idempotencyKey: result.idempotencyKey,
    });
    return;
  }
  res.status(200).json({ type: 'success', data: { ...result, message: undefined } });
}));

const emailRequestSchema = z.object({
  to: z.string().trim().email().max(254),
  subject: z.string().trim().min(1).max(200),
  text: z.string().max(100_000).optional(),
  html: z.string().max(200_000).optional(),
  consentConfirmed: z.boolean().optional(),
  idempotencyKey: z.string().trim().min(8).max(200).optional(),
}).refine((v) => Boolean(v.text?.trim() || v.html?.trim()), {
  message: 'Either text or html content is required.',
});

app.post('/v1/email', asyncHandler(async (req, res) => {
  const keyRecord = authenticateApiKey(req, res);
  if (!keyRecord) return;
  const parsed = emailRequestSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({
      type: 'error',
      error: { type: 'invalid_request_error', message: 'Invalid email payload.' },
      issues: parsed.error.issues,
    });
    return;
  }
  if (!isMessagingAdapterEnabled()) {
    res.status(503).json({
      type: 'error',
      error: {
        type: 'provider_not_configured',
        message: 'No transactional email/SMTP credential is configured. Connect a provider in Virtual Office > Email Sector.',
      },
    });
    return;
  }
  if (parsed.data.consentConfirmed !== true) {
    res.status(403).json({ type: 'error', error: { type: 'consent_required', message: 'Email blocked because recipient consent was not confirmed.' } });
    return;
  }
  const idempotencyKey = parsed.data.idempotencyKey || req.headers['idempotency-key'];
  if (typeof idempotencyKey !== 'string' || idempotencyKey.trim().length < 8) {
    res.status(400).json({ type: 'error', error: { type: 'idempotency_key_required', message: 'Supply an Idempotency-Key header or idempotencyKey field.' } });
    return;
  }
  const result = await sendEmail({
    to: parsed.data.to,
    subject: parsed.data.subject,
    text: parsed.data.text,
    html: parsed.data.html,
    consentConfirmed: true,
    idempotencyKey: idempotencyKey.trim(),
  });
  if (!result.ok) {
    res.status(result.statusCode).json({
      type: 'error',
      error: { type: result.error?.code || 'email_failed', message: result.error?.message || 'Email delivery failed.' },
      idempotencyKey: result.idempotencyKey,
    });
    return;
  }
  res.status(200).json({ type: 'success', data: result });
}));


app.get('/v1/providers', (req, res) => {
  if (!authenticateApiKey(req, res)) return;
  const state = loadState();
  res.json({
    data: state.providers.map((p) => ({
      ...sanitizeProviderForPublic(p),
      circuitState: getCircuitBreakerState(state, p.id),
    })),
  });
});

app.get('/v1/models/availability', (req, res) => {
  if (!authenticateApiKey(req, res)) return;
  const state = loadState();
  res.json({
    timestamp: new Date().toISOString(),
    models: state.models.map((m) => {
      const cbState = getCircuitBreakerState(state, m.providerId);
      const prov = state.providers.find((p) => p.id === m.providerId);
      return {
        id: m.id,
        displayName: m.displayName,
        classification: m.classification,
        validationStatus: m.validationStatus,
        availability: m.availability,
        providerHealth: prov?.healthStatus || 'unknown',
        circuitState: cbState,
        lastHealthCheckAt: m.lastHealthCheckAt,
        lastSuccessfulInferenceAt: m.lastSuccessfulInferenceAt,
      };
    }),
  });
});

// Single-model / alias lookup (OpenAI GET /v1/models/{id}). Registered after
// /v1/models/availability so the static segment keeps winning. Same public,
// brand-shielded shape as the list endpoint; unknown ids are an honest 404.
app.get('/v1/models/:id', (req, res) => {
  if (!authenticateApiKey(req, res)) return;
  const state = loadState();
  const shielded = isBrandShieldEnabled();
  const id = req.params.id;
  const bindings = state.routingPolicy.aliasBindings as Record<string, string[]>;
  if (Object.prototype.hasOwnProperty.call(bindings, id)) {
    res.json({
      id,
      object: 'model_alias',
      targets: shielded ? ['alolabs-auto-loop'] : bindings[id],
    });
    return;
  }
  const m = state.models.find((model) => model.id === id || model.providerModelId === id);
  if (!m || !m.enabled || m.classification === 'disabled') {
    res.status(404).json({
      error: {
        type: 'model_not_found',
        message: `Model "${id}" was not found in the ALO model registry.`,
      },
    });
    return;
  }
  res.json({
    id: m.id,
    object: 'model',
    owned_by: shielded ? 'alolabs' : m.providerId,
    display_name: m.displayName,
    ...(shielded ? {} : { provider_model_id: m.providerModelId }),
    classification: m.classification,
    validation_status: m.validationStatus,
    context_window: m.contextWindow,
    capabilities: m.capabilities,
    aliases: m.aliases,
    availability: m.availability,
    pricing_note: m.pricing.note,
    pricing_source: m.pricing.source,
  });
});

app.get('/v1/usage', (req, res) => {
  const keyRecord = authenticateApiKey(req, res);
  if (!keyRecord) return;
  const state = loadState();
  const logs = state.requestLogs.filter((l) => l.keyId === keyRecord.id);
  res.json({
    keyPrefix: keyRecord.prefix,
    totalRequests: keyRecord.totalRequests,
    totalTokens: keyRecord.totalTokens,
    rateLimitRpm: keyRecord.rateLimitRpm,
    dailyTokenLimit: keyRecord.dailyTokenLimit,
    recent: logs.slice(0, 25),
  });
});

// Key self-inspection: returns the caller's own sanitized key metadata.
// The key hash is never exposed; sanitizeApiKeyForView has no secret fields.
app.get('/v1/key', (req, res) => {
  const keyRecord = authenticateApiKey(req, res);
  if (!keyRecord) return;
  res.json({ object: 'api_key', ...sanitizeApiKeyForView(keyRecord) });
});

// --- Unified Inference Execution Pipeline ---

/**
 * Single builder for inference request-log records. Previously the same
 * ~25-field literal was copy-pasted at every exit path of the pipeline and
 * had already started to drift (credential attribution missing on some
 * paths). Common fields are derived here; callers pass only what varies.
 */
function buildRequestLogRecord(args: {
  unified: UnifiedInferenceRequest;
  keyRecord: ApiKeyRecord | null;
  requestId: string;
  started: number;
  resolvedAlias: RouteAlias | null;
  fields: {
    selectedProviderId: string | null;
    selectedModelId: string | null;
    selectedCredentialId?: string | null;
    selectedCredentialLabel?: string | null;
    routingDecision: string;
    fallbackAttempts: RequestLogRecord['fallbackAttempts'];
    fallbackReason?: string | null;
    classification: RequestLogRecord['classification'];
    isLocal: boolean;
    streamed: boolean;
    httpStatus: number;
    inputTokens: number;
    outputTokens: number;
    tokenAccounting: RequestLogRecord['tokenAccounting'];
    estimatedCostUsd?: number;
    stopReason: string;
    diagnosticCategory: RequestLogRecord['diagnosticCategory'];
    errorMessage: string | null;
  };
}): RequestLogRecord {
  const f = args.fields;
  return {
    id: `log_${crypto.randomUUID().slice(0, 8)}`,
    requestId: args.requestId,
    timestamp: new Date().toISOString(),
    protocol: args.unified.protocol,
    keyId: args.keyRecord?.id || null,
    keyPrefix: args.keyRecord?.prefix || null,
    requestedModel: args.unified.requestedModel,
    resolvedAlias: args.resolvedAlias,
    selectedProviderId: f.selectedProviderId,
    selectedModelId: f.selectedModelId,
    selectedCredentialId: f.selectedCredentialId || null,
    selectedCredentialLabel: f.selectedCredentialLabel || null,
    routingDecision: f.routingDecision,
    fallbackAttempts: f.fallbackAttempts,
    fallbackReason:
      f.fallbackReason !== undefined
        ? f.fallbackReason
        : f.fallbackAttempts.length > 0
          ? f.fallbackAttempts[f.fallbackAttempts.length - 1].reason
          : null,
    classification: f.classification,
    isLocal: f.isLocal,
    streamed: f.streamed,
    httpStatus: f.httpStatus,
    latencyMs: Date.now() - args.started,
    inputTokens: f.inputTokens,
    outputTokens: f.outputTokens,
    tokenAccounting: f.tokenAccounting,
    estimatedCostUsd: f.estimatedCostUsd ?? 0,
    stopReason: f.stopReason,
    diagnosticCategory: f.diagnosticCategory,
    errorMessage: f.errorMessage,
  };
}

async function executeUnifiedInference(
  req: Request,
  res: Response,
  unified: UnifiedInferenceRequest,
  keyRecord: ApiKeyRecord | null
) {
  const state = loadState();
  const started = Date.now();
  const requestId = String(res.locals.requestId || `req_${crypto.randomUUID().slice(0, 12)}`);

  // Client-disconnect propagation: if the downstream client goes away,
  // abort the upstream provider call instead of burning tokens to completion
  // while holding a concurrency slot. Swallow EPIPE-style write errors here;
  // the abort path below handles logging/response decisions.
  const abortController = new AbortController();
  let responseFinished = false;
  const onClientClose = () => {
    if (!responseFinished && !res.writableEnded) {
      abortController.abort(new Error('Client disconnected.'));
    }
  };
  // NOTE: listen on res, not req — IncomingMessage emits 'close' as soon as
  // the request body stream ends (Readable emitClose), which would abort
  // every fully-read POST before the upstream call even starts. A res
  // 'close' with the response not yet ended means the client is gone.
  res.on('close', onClientClose);
  res.on('error', () => undefined);
  res.once('finish', () => {
    responseFinished = true;
    res.removeListener('close', onClientClose);
  });
  const clientDisconnected = () => abortController.signal.aborted;

  const selection = selectRoutingCandidates(state, unified, keyRecord);

  if (selection.candidates.length === 0) {
    const logEntry = buildRequestLogRecord({
  unified, keyRecord, requestId, started, resolvedAlias: selection.resolvedAlias,
  fields: {
      selectedProviderId: null,
      selectedModelId: null,
      routingDecision: 'no_eligible_target',
      fallbackAttempts: [],
      fallbackReason: selection.rejectedReasons[0]?.reason || 'No compatible available target.',
      classification: 'system',
      isLocal: false,
      streamed: unified.stream,
      httpStatus: 503,
      inputTokens: 0,
      outputTokens: 0,
      tokenAccounting: 'unavailable',
      estimatedCostUsd: 0,
      stopReason: 'error',
      diagnosticCategory: selection.diagnosticCategory,
      errorMessage: selection.rejectedReasons
        .slice(0, 3)
        .map((r) => `${r.modelId}: ${r.reason}`)
        .join(' | '),
    
  },
});
    appendRequestLog(state, logEntry);
    saveState(state);

    res.status(503).json({
      type: 'error',
      error: {
        type: 'overloaded_error',
        category: selection.diagnosticCategory,
        message: `No compatible available model found for "${unified.requestedModel}".`,
        details: selection.rejectedReasons.slice(0, 5),
      },
      request_id: requestId,
    });
    return;
  }

  const fallbackAttempts: RequestLogRecord['fallbackAttempts'] = [];
  const maxRetries = Math.max(0, Math.min(3, state.routingPolicy.maxRetries));

  for (let idx = 0; idx < selection.candidates.length; idx++) {
    const candidate = selection.candidates[idx];
    const { model, provider } = candidate;

    if (!acquireConcurrency(provider)) {
      fallbackAttempts.push({
        providerId: provider.id,
        modelId: model.id,
        reason: 'Provider concurrency limit reached.',
        status: 429,
      });
      continue;
    }

    // Consult Universal Credential Pool if credentials exist for this provider and rotation is enabled
    const hasPoolEntries = state.credentialPool.some((c) => c.providerId === provider.id);
    let activePoolCred =
      hasPoolEntries && state.rotationSettings.enabled
        ? selectCredentialFromPool({
            state,
            providerId: provider.id,
            requestingOwnerId: keyRecord?.ownerEmail || null,
            requestedModel: model.id,
            requestId,
          }).selected
        : null;
    if (activePoolCred && !reserveCredentialQuota(activePoolCred, unified.estimatedInputTokens)) {
      releaseConcurrency(provider.id);
      fallbackAttempts.push({
        providerId: provider.id,
        modelId: model.id,
        reason: `Credential "${activePoolCred.label}" reserved quota exceeded.`,
        status: 429,
      });
      continue;
    }
    let poolQuotaReleased = false;
    const releasePool = (actualTokens?: number) => {
      if (activePoolCred && !poolQuotaReleased) {
        poolQuotaReleased = true;
        releaseCredentialQuota(activePoolCred, unified.estimatedInputTokens, actualTokens);
      }
    };

    // Resolve the pool-selected credential into the exact secret sent
    // upstream (refreshing first when it is about to expire). Without this,
    // rotation would only affect quota bookkeeping, not the actual token.
    let activePoolToken: string | undefined;
    if (activePoolCred) {
      if (isTokenExpiringSoon(activePoolCred) && activePoolCred.hasRefreshToken) {
        await refreshCredentialWithLock(state, activePoolCred, saveState).catch(() => undefined);
      }
      const decryptedToken = decryptFromBlob(activePoolCred.encryptedAccessToken);
      if (!decryptedToken) {
        markCredentialOutcome(activePoolCred, 401, 'Stored credential could not be decrypted (encryption key changed?). Reauthorization required.', state.rotationSettings.defaultCooldownSeconds);
        releasePool();
        releaseConcurrency(provider.id);
        fallbackAttempts.push({
          providerId: provider.id,
          modelId: model.id,
          reason: `Credential "${activePoolCred.label}" could not be decrypted; reauthorization required.`,
          status: 401,
        });
        continue;
      }
      activePoolToken = decryptedToken;
    }

    let streamedBytesStarted = false;
    try {
      if (unified.stream) {
        const streamGen = executeProviderModelStream(
          state,
          provider,
          model,
          unified,
          state.routingPolicy.requestTimeoutMs,
          abortController.signal,
          activePoolToken
        );
        const msgId = `msg_${crypto.randomUUID().slice(0, 12)}`;
        const respId = `resp_${crypto.randomUUID().slice(0, 12)}`;
        let streamedText = '';
        let totalOutputTokens = 0;
        let stopReason: string = 'end_turn';
        let finalUsage = { inputTokens: unified.estimatedInputTokens, outputTokens: 0, source: 'estimated' as 'provider_reported' | 'estimated' | 'unavailable' };

        for await (const chunk of streamGen) {
          if (!streamedBytesStarted) {
            streamedBytesStarted = true;
            if (unified.protocol === 'anthropic') {
              writeAnthropicSseStart(res, msgId, unified.requestedModel);
            } else if (unified.protocol === 'responses') {
              writeResponsesSseStart(res, respId, unified.requestedModel);
            } else {
              writeOpenAISseStart(res);
            }
          }
          if (chunk.type === 'text') {
            streamedText += chunk.text;
            if (unified.protocol === 'anthropic') {
              writeAnthropicSseDelta(res, chunk.text);
            } else if (unified.protocol === 'responses') {
              writeResponsesSseDelta(res, respId, chunk.text);
            } else {
              writeOpenAISseDelta(res, msgId, unified.requestedModel, chunk.text);
            }
          } else if (chunk.type === 'done') {
            totalOutputTokens = chunk.usage.outputTokens;
            stopReason = chunk.stopReason;
            finalUsage = {
              inputTokens: chunk.usage.inputTokens,
              outputTokens: chunk.usage.outputTokens,
              source: chunk.usage.source,
            };
          }
        }

        if (clientDisconnected()) {
          throw new Error('Client disconnected.');
        }

        if (!streamedBytesStarted) {
          streamedBytesStarted = true;
          if (unified.protocol === 'anthropic') {
            writeAnthropicSseStart(res, msgId, unified.requestedModel);
          } else if (unified.protocol === 'responses') {
            writeResponsesSseStart(res, respId, unified.requestedModel);
          } else {
            writeOpenAISseStart(res);
          }
        }

        if (unified.protocol === 'anthropic') {
          writeAnthropicSseEnd(res, stopReason, totalOutputTokens);
        } else if (unified.protocol === 'responses') {
          writeResponsesSseEnd(res, respId, unified.requestedModel, streamedText, finalUsage);
        } else {
          writeOpenAISseEnd(res, msgId, unified.requestedModel, stopReason === 'tool_use' ? 'tool_calls' : 'stop');
        }

        recordProviderSuccess(state, provider.id, model.id);
        if (activePoolCred) {
          releasePool(finalUsage.inputTokens + finalUsage.outputTokens);
          markCredentialOutcome(activePoolCred, 200, null, state.rotationSettings.defaultCooldownSeconds);
        }
        if (keyRecord) {
          keyRecord.totalRequests += 1;
          keyRecord.totalTokens += finalUsage.inputTokens + finalUsage.outputTokens;
          keyRecord.lastUsedAt = new Date().toISOString();
        }
        appendRequestLog(state, buildRequestLogRecord({
          unified, keyRecord, requestId, started, resolvedAlias: selection.resolvedAlias,
          fields: {
          selectedProviderId: provider.id,
          selectedModelId: model.id,
          selectedCredentialId: activePoolCred?.id || null,
          selectedCredentialLabel: activePoolCred?.label || null,
          routingDecision: candidate.reason,
          fallbackAttempts,
          fallbackReason: fallbackAttempts.length > 0 ? fallbackAttempts[fallbackAttempts.length - 1].reason : null,
          classification: model.classification,
          isLocal: provider.isLocal,
          streamed: true,
          httpStatus: 200,
          inputTokens: finalUsage.inputTokens,
          outputTokens: finalUsage.outputTokens,
          tokenAccounting: finalUsage.source,
          estimatedCostUsd: 0,
          stopReason,
          diagnosticCategory: 'none',
          errorMessage: null,
        
          },
        }));
        saveState(state);
        return;
      }

      // Non-streaming execution with bounded retry on retryable upstream errors
      let lastErr: unknown = null;
      for (let attempt = 0; attempt <= maxRetries; attempt++) {
        try {
          const output = await executeProviderModelRequest(
            state,
            provider,
            model,
            unified,
            state.routingPolicy.requestTimeoutMs,
            abortController.signal,
            activePoolToken
          );
          recordProviderSuccess(state, provider.id, model.id);
          if (activePoolCred) {
            releasePool(output.usage.totalTokens);
            markCredentialOutcome(activePoolCred, 200, null, state.rotationSettings.defaultCooldownSeconds);
          }
          if (keyRecord) {
            keyRecord.totalRequests += 1;
            keyRecord.totalTokens += output.usage.totalTokens;
            keyRecord.lastUsedAt = new Date().toISOString();
          }
          appendRequestLog(state, buildRequestLogRecord({
            unified, keyRecord, requestId, started, resolvedAlias: selection.resolvedAlias,
            fields: {
            selectedProviderId: provider.id,
            selectedModelId: model.id,
            selectedCredentialId: activePoolCred?.id || null,
            selectedCredentialLabel: activePoolCred?.label || null,
            routingDecision: candidate.reason,
            fallbackAttempts,
            fallbackReason: fallbackAttempts.length > 0 ? fallbackAttempts[fallbackAttempts.length - 1].reason : null,
            classification: model.classification,
            isLocal: provider.isLocal,
            streamed: false,
            httpStatus: 200,
            inputTokens: output.usage.inputTokens,
            outputTokens: output.usage.outputTokens,
            tokenAccounting: output.usage.source,
            estimatedCostUsd: output.estimatedCostUsd,
            stopReason: output.stopReason,
            diagnosticCategory: 'none',
            errorMessage: null,
          
            },
          }));
          saveState(state);

          if (unified.protocol === 'anthropic') {
            res.json(formatAnthropicResponse(output, unified.requestedModel));
          } else if (unified.protocol === 'responses') {
            res.json(formatResponsesOutput(output, unified.requestedModel));
          } else {
            res.json(formatOpenAIResponse(output, unified.requestedModel));
          }
          return;
        } catch (err) {
          lastErr = err;
          if (clientDisconnected()) throw err;
          const normalized = normalizeProviderError(err, provider);
          let rotated = false;
          if (activePoolCred && attempt < maxRetries) {
            // Rotate on credential-attributable failures (401/403/429/quota)
            // even when same-credential retry is not retryable: marking the
            // outcome first cools down / revokes the failed credential so
            // re-selection picks the next eligible one for this provider.
            const credAttributable =
              normalized.status === 401 || normalized.status === 403 || normalized.status === 429 ||
              /quota|rate.?limit|exhaust|invalid api key|unauthori[sz]ed|authentication/i.test(normalized.message);
            if (credAttributable || normalized.retryable) {
              const previousCred = activePoolCred;
              markCredentialOutcome(previousCred, normalized.status, normalized.message, state.rotationSettings.defaultCooldownSeconds);
              releasePool();
              const nextCred = selectCredentialFromPool({
                state,
                providerId: provider.id,
                requestingOwnerId: keyRecord?.ownerEmail || null,
                requestedModel: model.id,
                requestId,
              }).selected;
              if (nextCred && nextCred.id !== previousCred.id) {
                const nextToken = decryptFromBlob(nextCred.encryptedAccessToken);
                if (nextToken && reserveCredentialQuota(nextCred, unified.estimatedInputTokens)) {
                  activePoolCred = nextCred;
                  activePoolToken = nextToken;
                  poolQuotaReleased = false;
                  rotated = true;
                }
              }
              if (!rotated) {
                // No alternate credential: restore this one's quota reservation
                // so bookkeeping stays consistent for a same-credential retry.
                if (reserveCredentialQuota(previousCred, unified.estimatedInputTokens)) {
                  poolQuotaReleased = false;
                }
              }
            }
          }
          if (!rotated && (!normalized.retryable || attempt === maxRetries)) {
            throw err;
          }
          await sleepMs(computeBackoffMs(attempt));
          if (clientDisconnected()) throw lastErr;
        }
      }
      throw lastErr;
    } catch (err) {
      if (clientDisconnected()) {
        // Downstream client went away: the provider did not fail, so do not
        // record a circuit-breaker failure or a credential error outcome.
        releasePool();
        appendRequestLog(state, buildRequestLogRecord({
          unified, keyRecord, requestId, started, resolvedAlias: selection.resolvedAlias,
          fields: {
          selectedProviderId: provider.id,
          selectedModelId: model.id,
          selectedCredentialId: activePoolCred?.id || null,
          selectedCredentialLabel: activePoolCred?.label || null,
          routingDecision: 'client_disconnected',
          fallbackAttempts,
          fallbackReason: 'Client disconnected.',
          classification: model.classification,
          isLocal: provider.isLocal,
          streamed: unified.stream,
          httpStatus: 499,
          inputTokens: unified.estimatedInputTokens,
          outputTokens: 0,
          tokenAccounting: 'estimated',
          estimatedCostUsd: 0,
          stopReason: 'error',
          diagnosticCategory: 'streaming',
          errorMessage: 'Client disconnected.',
        
          },
        }));
        saveState(state);
        return;
      }
      const normalized = normalizeProviderError(err, provider);
      recordProviderFailure(state, provider.id, normalized.message);
      if (activePoolCred) {
        releasePool();
        markCredentialOutcome(
          activePoolCred,
          normalized.status,
          normalized.message,
          state.rotationSettings.defaultCooldownSeconds
        );
      }
      fallbackAttempts.push({
        providerId: provider.id,
        modelId: model.id,
        reason: normalized.message,
        status: normalized.status,
      });

      // Streaming safety rule: NEVER restart onto a different model after chunks already started
      if (unified.stream && streamedBytesStarted) {
        appendRequestLog(state, buildRequestLogRecord({
          unified, keyRecord, requestId, started, resolvedAlias: selection.resolvedAlias,
          fields: {
          selectedProviderId: provider.id,
          selectedModelId: model.id,
          selectedCredentialId: activePoolCred?.id || null,
          selectedCredentialLabel: activePoolCred?.label || null,
          routingDecision: 'stream_interrupted_no_midstream_fallback',
          fallbackAttempts,
          fallbackReason: normalized.message,
          classification: model.classification,
          isLocal: provider.isLocal,
          streamed: true,
          httpStatus: normalized.status,
          inputTokens: unified.estimatedInputTokens,
          outputTokens: 0,
          tokenAccounting: 'estimated',
          estimatedCostUsd: 0,
          stopReason: 'error',
          diagnosticCategory: 'streaming',
          errorMessage: normalized.message,
        
          },
        }));
        saveState(state);
        if (unified.protocol === 'anthropic') {
          writeAnthropicSseError(res, `Stream interrupted: ${normalized.message}`);
        } else {
          res.write(`data: ${JSON.stringify({ error: { message: normalized.message } })}\n\n`);
          res.end();
        }
        return;
      }

      // Otherwise try next compatible candidate before sending response
      if (idx === selection.candidates.length - 1) {
        appendRequestLog(state, buildRequestLogRecord({
          unified, keyRecord, requestId, started, resolvedAlias: selection.resolvedAlias,
          fields: {
          selectedProviderId: provider.id,
          selectedModelId: model.id,
          selectedCredentialId: activePoolCred?.id || null,
          selectedCredentialLabel: activePoolCred?.label || null,
          routingDecision: 'all_candidates_failed',
          fallbackAttempts,
          fallbackReason: normalized.message,
          classification: model.classification,
          isLocal: provider.isLocal,
          streamed: unified.stream,
          httpStatus: normalized.status,
          inputTokens: 0,
          outputTokens: 0,
          tokenAccounting: 'unavailable',
          estimatedCostUsd: 0,
          stopReason: 'error',
          diagnosticCategory: normalized.category,
          errorMessage: normalized.message,
        
          },
        }));
        saveState(state);
        res.status(normalized.status).json({
          type: 'error',
          error: {
            type: normalized.status === 429 ? 'rate_limit_error' : 'api_error',
            category: normalized.category,
            message: normalized.message,
            fallback_attempts: fallbackAttempts,
          },
          request_id: requestId,
        });
        return;
      }
    } finally {
      releasePool();
      releaseConcurrency(provider.id);
    }
  }
}

app.post('/v1/messages', asyncHandler(async (req, res) => {
  const keyRecord = authenticateApiKey(req, res);
  if (!keyRecord) return;
  const unified = parseAnthropicRequest(req.body || {});
  await executeUnifiedInference(req, res, unified, keyRecord);
}));

app.post('/v1/messages/count_tokens', (req, res) => {
  const keyRecord = authenticateApiKey(req, res);
  if (!keyRecord) return;
  const unified = parseAnthropicRequest(req.body || {});
  res.json({
    input_tokens: unified.estimatedInputTokens,
    accounting: 'estimated',
    note: 'Heuristic ~4 chars/token estimate; provider-specific tokenizers may differ.',
  });
});

app.post('/v1/chat/completions', asyncHandler(async (req, res) => {
  const keyRecord = authenticateApiKey(req, res);
  if (!keyRecord) return;
  const unified = parseOpenAIRequest(req.body || {});
  await executeUnifiedInference(req, res, unified, keyRecord);
}));

// OpenAI Responses API: same unified pipeline, Responses-shaped in/out.
// parseResponsesRequest tags protocol 'responses', and executeUnifiedInference
// formats non-streaming results with formatResponsesOutput and streaming
// results with the writeResponsesSse* helpers.
app.post('/v1/responses', asyncHandler(async (req, res) => {
  const keyRecord = authenticateApiKey(req, res);
  if (!keyRecord) return;
  const unified = parseResponsesRequest(req.body || {});
  await executeUnifiedInference(req, res, unified, keyRecord);
}));

// Dedicated capability-routed coding endpoint: authenticated, defaults to free
// coding alias (`alo-free-coding`), and reuses the unified inference pipeline
// for quota reservation, circuit breakers, streaming, and request logging.
app.post('/v1/coding', asyncHandler(async (req, res) => {
  const keyRecord = authenticateApiKey(req, res);
  if (!keyRecord) return;
  const body = req.body && typeof req.body === 'object' ? { ...req.body } : {};
  if (typeof body.model !== 'string' || !body.model.trim()) {
    body.model = 'alo-free-coding';
  }
  const unified = parseOpenAIRequest(body);
  await executeUnifiedInference(req, res, unified, keyRecord);
}));

// Zero-token local hybrid RAG endpoints (strictly authenticated via ALO API key).
const ragIngestSchema = z.object({
  room: z.string().min(2).max(64).default('room:alolabs-code'),
  title: z.string().min(1).max(200),
  content: z.string().min(1).max(200_000),
  tags: z.array(z.string().min(1).max(48)).max(12).optional(),
});

const ragQuerySchema = z.object({
  query: z.string().min(1).max(2000),
  room: z.string().min(2).max(64).optional(),
  topK: z.number().int().min(1).max(20).optional(),
});

app.post('/v1/rag/ingest', asyncHandler(async (req, res) => {
  const keyRecord = authenticateApiKey(req, res);
  if (!keyRecord) return;
  const parsed = ragIngestSchema.safeParse(req.body || {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid RAG ingest payload.', details: parsed.error.flatten().fieldErrors });
    return;
  }
  try {
    const result = await ingestRagDocument(parsed.data);
    res.status(201).json(result);
  } catch (err) {
    const msg = sanitizeLogMessage((err as Error).message);
    res.status(/Invalid RAG room|cannot be empty/i.test(msg) ? 400 : 500).json({ error: msg });
  }
}));

app.post('/v1/rag/query', asyncHandler(async (req, res) => {
  const keyRecord = authenticateApiKey(req, res);
  if (!keyRecord) return;
  const parsed = ragQuerySchema.safeParse(req.body || {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid RAG query payload.', details: parsed.error.flatten().fieldErrors });
    return;
  }
  try {
    const result = await queryRagStore(parsed.data);
    res.json(result);
  } catch (err) {
    const msg = sanitizeLogMessage((err as Error).message);
    res.status(/Invalid RAG room|cannot be empty/i.test(msg) ? 400 : 500).json({ error: msg });
  }
}));

// --- Dashboard Interactive Preview Endpoints (uses server GEMINI_API_KEY; never leaks secret) ---

const decisionsSchema = z.object({
  prompt: z.string().min(1).max(16000),
  hasTools: z.boolean().optional(),
  allowPaidFallback: z.boolean().optional(),
});

app.post('/api/decisions/classify', requireAdmin, asyncHandler(async (req, res) => {
  if (!checkRateLimit(`admin_console:${String(res.locals.adminActor || 'admin')}:${clientIp(req)}`, 30).allowed) {
    res.status(429).json({ error: 'Console rate limit exceeded. Please wait a minute.' });
    return;
  }
  const parsed = decisionsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid input. Supply a non-empty prompt string.' });
    return;
  }
  const requestId = String(res.locals.requestId);
  const started = Date.now();
  try {
    const decision = await classifyRequestWithDecisions(parsed.data.prompt, {
      hasTools: parsed.data.hasTools,
      allowPaidFallback: parsed.data.allowPaidFallback,
    });
    const state = loadState();
    appendRequestLog(state, {
      id: `log_${crypto.randomUUID().slice(0, 8)}`,
      requestId,
      timestamp: new Date().toISOString(),
      protocol: 'decisions',
      keyId: null,
      keyPrefix: 'console-ui',
      requestedModel: 'gemini-decision-2',
      resolvedAlias: decision.recommendedAlias,
      selectedProviderId: 'prov_gemini',
      selectedModelId: 'gemini:gemini-decision-2',
      routingDecision: `decisions_routed:${decision.recommendedAlias}`,
      fallbackAttempts: [],
      fallbackReason: null,
      classification: 'free_restricted',
      isLocal: false,
      streamed: false,
      httpStatus: 200,
      latencyMs: decision.latencyMs,
      inputTokens: decision.totalInputTokens,
      outputTokens: decision.totalOutputTokens,
      tokenAccounting: 'provider_reported',
      estimatedCostUsd: 0,
      stopReason: 'end_turn',
      diagnosticCategory: 'none',
      errorMessage: null,
    });
    const m = state.models.find((x) => x.id === 'gemini:gemini-decision-2');
    if (m) {
      m.validationStatus = 'validated';
      m.availability = 'available';
      m.lastSuccessfulInferenceAt = new Date().toISOString();
    }
    saveState(state);
    res.json({ requestId, ...decision });
  } catch (err) {
    const e = err as Error & { status?: number; statusCode?: number };
    const status = e.status || e.statusCode || 503;
    const message = sanitizeLogMessage(e.message || 'Decisions API request failed.');
    const state = loadState();
    appendRequestLog(state, {
      id: `log_${crypto.randomUUID().slice(0, 8)}`,
      requestId,
      timestamp: new Date().toISOString(),
      protocol: 'decisions',
      keyId: null,
      keyPrefix: 'console-ui',
      requestedModel: 'gemini-decision-2',
      resolvedAlias: null,
      selectedProviderId: 'prov_gemini',
      selectedModelId: 'gemini:gemini-decision-2',
      routingDecision: 'decisions_failed',
      fallbackAttempts: [],
      fallbackReason: null,
      classification: 'free_restricted',
      isLocal: false,
      streamed: false,
      httpStatus: status,
      latencyMs: Date.now() - started,
      inputTokens: 0,
      outputTokens: 0,
      tokenAccounting: 'unavailable',
      estimatedCostUsd: 0,
      stopReason: 'error',
      diagnosticCategory: status === 401 || status === 403 ? 'provider_credentials' : status === 429 ? 'provider_quota' : 'provider_availability',
      errorMessage: message,
    });
    saveState(state);
    res.status(status).json({ error: message, status, requestId });
  }
}));

const thinkingSchema = z.object({
  prompt: z.string().min(1).max(20000),
  systemInstruction: z.string().max(4000).optional(),
  includeGatewaySnapshot: z.boolean().optional(),
});

app.post('/api/thinking/analyze', requireAdmin, asyncHandler(async (req, res) => {
  if (!checkRateLimit(`admin_console:${String(res.locals.adminActor || 'admin')}:${clientIp(req)}`, 30).allowed) {
    res.status(429).json({ error: 'Console rate limit exceeded. Please wait a minute.' });
    return;
  }
  const parsed = thinkingSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid input. Supply a non-empty prompt.' });
    return;
  }
  const requestId = String(res.locals.requestId);
  const started = Date.now();
  const state = loadState();
  let enrichedPrompt = parsed.data.prompt;
  if (parsed.data.includeGatewaySnapshot) {
    const snapshot = {
      metrics: computeAggregateMetrics(),
      providers: state.providers.map((p) => ({
        id: p.id,
        name: p.name,
        enabled: p.enabled,
        healthStatus: p.healthStatus,
        isLocal: p.isLocal,
      })),
      routingPolicy: {
        mode: state.routingPolicy.mode,
        allowPaidFallback: state.routingPolicy.allowPaidFallback,
        priorityOrder: state.routingPolicy.priorityOrder,
      },
      recentErrors: state.requestLogs
        .filter((l) => l.httpStatus >= 400)
        .slice(0, 8)
        .map((l) => ({
          status: l.httpStatus,
          category: l.diagnosticCategory,
          model: l.requestedModel,
          error: l.errorMessage,
        })),
    };
    enrichedPrompt = `${parsed.data.prompt}\n\nCurrent ALO AI Gateway non-sensitive runtime snapshot:\n${JSON.stringify(snapshot, null, 2)}`;
  }

  try {
    const output = await runHighThinkingAnalysis(enrichedPrompt, parsed.data.systemInstruction);
    appendRequestLog(state, {
      id: `log_${crypto.randomUUID().slice(0, 8)}`,
      requestId,
      timestamp: new Date().toISOString(),
      protocol: 'thinking',
      keyId: null,
      keyPrefix: 'console-ui',
      requestedModel: 'gemini-4-carbon',
      resolvedAlias: 'alo-reasoning',
      selectedProviderId: 'prov_gemini',
      selectedModelId: 'gemini:gemini-4-carbon',
      routingDecision: 'high_thinking_explicit',
      fallbackAttempts: [],
      fallbackReason: null,
      classification: 'paid_hosted',
      isLocal: false,
      streamed: false,
      httpStatus: 200,
      latencyMs: output.latencyMs,
      inputTokens: output.usage.inputTokens,
      outputTokens: output.usage.outputTokens,
      tokenAccounting: output.usage.source,
      estimatedCostUsd: 0,
      stopReason: 'end_turn',
      diagnosticCategory: 'none',
      errorMessage: null,
    });
    saveState(state);
    res.json({ requestId, ...output });
  } catch (err) {
    const e = err as Error & { status?: number; statusCode?: number };
    const status = e.status || e.statusCode || 503;
    const message = sanitizeLogMessage(e.message || 'Gemini 4 Carbon thinking analysis failed.');
    appendRequestLog(state, {
      id: `log_${crypto.randomUUID().slice(0, 8)}`,
      requestId,
      timestamp: new Date().toISOString(),
      protocol: 'thinking',
      keyId: null,
      keyPrefix: 'console-ui',
      requestedModel: 'gemini-4-carbon',
      resolvedAlias: 'alo-reasoning',
      selectedProviderId: 'prov_gemini',
      selectedModelId: 'gemini:gemini-4-carbon',
      routingDecision: 'thinking_failed',
      fallbackAttempts: [],
      fallbackReason: null,
      classification: 'paid_hosted',
      isLocal: false,
      streamed: false,
      httpStatus: status,
      latencyMs: Date.now() - started,
      inputTokens: 0,
      outputTokens: 0,
      tokenAccounting: 'unavailable',
      estimatedCostUsd: 0,
      stopReason: 'error',
      diagnosticCategory: status === 401 || status === 403 ? 'provider_credentials' : status === 429 ? 'provider_quota' : 'provider_availability',
      errorMessage: message,
    });
    saveState(state);
    res.status(status).json({ error: message, status, requestId });
  }
}));

// Console Playground route testing real protocol translation without exposing secrets
app.post('/api/playground/run', requireAdmin, asyncHandler(async (req, res) => {
  if (!checkRateLimit(`admin_console:${String(res.locals.adminActor || 'admin')}:${clientIp(req)}`, 30).allowed) {
    res.status(429).json({ error: 'Console rate limit exceeded. Please wait a minute.' });
    return;
  }
  const protocol = req.body?.protocol === 'openai' ? 'openai' : 'anthropic';
  const body = req.body?.payload || {};
  const unified = protocol === 'openai' ? parseOpenAIRequest(body) : parseAnthropicRequest(body);
  // Allow explicit console test only against configured gateway policy (keyRecord = null)
  await executeUnifiedInference(req, res, unified, null);
}));

// --- Admin Authentication Endpoints ---

app.get('/api/auth/status', (_req, res) => {
  const state = loadState();
  const hasEnvPasscode = Boolean(process.env.ALO_ADMIN_PASSCODE?.trim());
  const needsClaim = !hasEnvPasscode && !state.adminAuth;
  res.json({
    hasEnvPasscode,
    needsClaim,
    isClaimed: Boolean(state.adminAuth),
  });
});

app.get('/api/auth/me', (req, res) => {
  const session = verifyAdminSession(getAdminBearerToken(req));
  if (!session) {
    res.json({ authenticated: false, actor: null });
    return;
  }
  res.json({ authenticated: true, actor: session.actor });
});

app.post('/api/auth/claim-admin', (req, res) => {
  if (!checkRateLimit(`admin_claim:${clientIp(req)}`, 5).allowed) {
    res.status(429).json({ error: 'Too many claim attempts. Please wait a minute.' });
    return;
  }
  const state = loadState();
  const hasEnvPasscode = Boolean(process.env.ALO_ADMIN_PASSCODE?.trim());
  if (hasEnvPasscode || state.adminAuth) {
    res.status(409).json({ error: 'Admin password is already configured.' });
    return;
  }
  // Production first-claim race hardening: in production the first person to
  // reach a fresh instance would otherwise become super-admin. Require the
  // operator to bootstrap via ALO_ADMIN_PASSCODE (set it, log in once, then
  // optionally claim a durable password).
  if (process.env.NODE_ENV === 'production') {
    res.status(403).json({
      error:
        'Admin claim is disabled in production. Set ALO_ADMIN_PASSCODE in the server environment, restart, then sign in with it.',
    });
    return;
  }
  const password = String(req.body?.password || '');
  if (password.length < 8) {
    res.status(400).json({ error: 'Admin password must be at least 8 characters.' });
    return;
  }
  const { hash, salt } = hashPassword(password);
  state.adminAuth = { passwordHash: hash, salt, claimedAt: new Date().toISOString() };
  appendAudit(state, 'super-admin', 'admin_claimed', 'auth', 'First-run admin password hashed via scrypt and claimed.');
  saveState(state);
  const session = createAdminSession('super-admin');
  res.json({ token: session.token, expiresAt: session.expiresAt, actor: 'super-admin' });
});

app.post('/api/auth/login', (req, res) => {
  if (!checkRateLimit(`admin_login:${clientIp(req)}`, 10).allowed) {
    recordSignal('login_rate_limited', clientIp(req));
    res.status(429).json({ error: 'Too many sign-in attempts. Please wait a minute.' });
    return;
  }
  const state = loadState();
  const password = String(req.body?.password || '');
  const envPasscode = process.env.ALO_ADMIN_PASSCODE?.trim();

  let valid = false;
  if (envPasscode) {
    const a = crypto.createHash('sha256').update(password).digest('hex');
    const b = crypto.createHash('sha256').update(envPasscode).digest('hex');
    valid = timingSafeEqualHex(a, b);
  } else if (state.adminAuth) {
    valid = verifyPassword(password, state.adminAuth.passwordHash, state.adminAuth.salt);
  } else {
    // Burn equivalent scrypt time so this branch is not a fast-path oracle.
    performDummyPasswordVerify(password);
    res.status(400).json({ error: 'Admin password has not been claimed yet.' });
    return;
  }

  if (!valid) {
    // Failed sign-ins were previously unrecorded. Record the source address only
    // (never the submitted password) for alerting and audit.
    const ip = clientIp(req);
    recordSignal('login_failed', ip);
    appendAudit(state, 'anonymous', 'admin_login_failed', 'auth', `Invalid admin sign-in from ${ip}.`);
    saveState(state);
    res.status(401).json({ error: 'Invalid admin credentials.' });
    return;
  }

  const session = createAdminSession('super-admin');
  res.json({ token: session.token, expiresAt: session.expiresAt, actor: 'super-admin' });
});

app.post('/api/auth/logout', (req, res) => {
  revokeAdminSession(getAdminBearerToken(req));
  res.json({ ok: true });
});

// --- Overview payloads: public-safe vs admin-full ---
// The shapes intentionally match (same field names) so the dashboard can use
// either payload. The public payload NEVER contains API-key metadata,
// credential-pool entries, request logs, audit events, routing bindings, or
// detailed environment/secret-presence flags. Sensitive collections are
// returned as empty arrays and populated only by the admin payload.

function buildDetailedEnvStatus() {
  return {
    geminiConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
    openrouterConfigured: Boolean(process.env.OPENROUTER_API_KEY?.trim()),
    ollamaConfigured: Boolean(process.env.OLLAMA_BASE_URL?.trim()),
    vllmConfigured: Boolean(process.env.VLLM_BASE_URL?.trim()),
    encryptionKeyConfigured: hasConfiguredEncryptionKey(),
    canonicalRepoMounted: fs.existsSync('/home/user/alolabs'),
    githubOAuthConfigured: Boolean(process.env.GITHUB_CLIENT_ID?.trim() && process.env.GITHUB_CLIENT_SECRET?.trim()),
    googleOAuthConfigured: Boolean(
      process.env.GOOGLE_OAUTH_CLIENT_ID?.trim() && process.env.GOOGLE_OAUTH_CLIENT_SECRET?.trim()
    ),
    detailedEnvStatusAvailable: true,
  };
}

function buildPublicEnvStatus() {
  // OAuth availability is already advertised in the public provider catalog.
  // Secret-presence flags are an operational fingerprint: admin-only.
  return {
    geminiConfigured: false,
    openrouterConfigured: false,
    ollamaConfigured: false,
    vllmConfigured: false,
    encryptionKeyConfigured: false,
    canonicalRepoMounted: false,
    githubOAuthConfigured: Boolean(process.env.GITHUB_CLIENT_ID?.trim() && process.env.GITHUB_CLIENT_SECRET?.trim()),
    googleOAuthConfigured: Boolean(
      process.env.GOOGLE_OAUTH_CLIENT_ID?.trim() && process.env.GOOGLE_OAUTH_CLIENT_SECRET?.trim()
    ),
    detailedEnvStatusAvailable: false,
  };
}

function buildAdminFullOverview() {
  const state = loadState();
  return {
    access: 'admin' as const,
    isAdmin: true,
    gatewayUrl: process.env.ALO_AI_GATEWAY_URL || process.env.APP_URL || 'https://ai.alolabs.net',
    metrics: computeAggregateMetrics(),
    // Admin payload includes baseUrl (needed to populate edit forms); the
    // public /v1/providers and public overview use the sanitized form.
    providers: state.providers.map((p) => ({ ...p, circuitState: getCircuitBreakerState(state, p.id) })),
    models: state.models,
    routingPolicy: state.routingPolicy,
    circuitBreakers: state.circuitBreakers,
    releaseGates: state.releaseGates,
    apiKeys: state.apiKeys.map(sanitizeApiKeyForView),
    recentLogs: state.requestLogs.slice(0, 60),
    validationRuns: state.validationRuns.slice(0, 30),
    auditEvents: state.auditEvents.slice(0, 30),
    providerCatalog: getProviderCatalog(),
    oauthRedirectUri: getOAuthRedirectUri('/auth/callback'),
    credentialPool: state.credentialPool.map(sanitizeCredentialForView),
    rotationEvents: state.rotationEvents.slice(0, 60),
    rotationSettings: state.rotationSettings,
    ecosystemResources: state.ecosystemResources,
    envStatus: buildDetailedEnvStatus(),
  };
}

function buildPublicOverview() {
  const state = loadState();
  const publicRoutingPolicy = {
    ...state.routingPolicy,
    aliasBindings: Object.fromEntries(
      (Object.keys(state.routingPolicy.aliasBindings) as RouteAlias[]).map((alias) => [alias, []])
    ) as unknown as Record<RouteAlias, string[]>,
  };
  return {
    access: 'public' as const,
    isAdmin: false,
    gatewayUrl: process.env.ALO_AI_GATEWAY_URL || process.env.APP_URL || 'https://ai.alolabs.net',
    metrics: computeAggregateMetrics(),
    providers: state.providers.map((p) => ({
      ...sanitizeProviderForPublic(p),
      circuitState: getCircuitBreakerState(state, p.id),
    })),
    models: state.models,
    routingPolicy: publicRoutingPolicy,
    circuitBreakers: state.circuitBreakers,
    releaseGates: state.releaseGates,
    apiKeys: [],
    recentLogs: [],
    validationRuns: [],
    auditEvents: [],
    providerCatalog: getProviderCatalog(),
    oauthRedirectUri: getOAuthRedirectUri('/auth/callback'),
    credentialPool: [],
    rotationEvents: [],
    rotationSettings: state.rotationSettings,
    ecosystemResources: state.ecosystemResources,
    envStatus: buildPublicEnvStatus(),
  };
}

app.get('/api/public/overview', (_req, res) => {
  res.json(buildPublicOverview());
});

// --- Admin Endpoints (Protected by requireAdmin Bearer session) ---

app.get('/admin/overview', requireAdmin, (_req, res) => {
  res.json(buildAdminFullOverview());
});

app.get('/admin/health', requireAdmin, (_req, res) => {
  const state = loadState();
  res.json({
    providers: state.providers.map((p) => ({
      id: p.id,
      name: p.name,
      healthStatus: p.healthStatus,
      healthMessage: p.healthMessage,
      lastHealthCheckAt: p.lastHealthCheckAt,
      circuitBreaker: getOrCreateCircuitBreaker(state, p.id),
    })),
    metrics: computeAggregateMetrics(),
  });
});

app.get('/admin/usage', requireAdmin, (_req, res) => {
  const state = loadState();
  const byProvider: Record<string, { requests: number; tokens: number; errors: number }> = {};
  const byModel: Record<string, { requests: number; tokens: number; errors: number }> = {};
  for (const log of state.requestLogs) {
    const pKey = log.selectedProviderId || 'unrouted';
    if (!byProvider[pKey]) byProvider[pKey] = { requests: 0, tokens: 0, errors: 0 };
    byProvider[pKey].requests += 1;
    byProvider[pKey].tokens += log.inputTokens + log.outputTokens;
    if (log.httpStatus >= 400) byProvider[pKey].errors += 1;

    const mKey = log.selectedModelId || log.requestedModel;
    if (!byModel[mKey]) byModel[mKey] = { requests: 0, tokens: 0, errors: 0 };
    byModel[mKey].requests += 1;
    byModel[mKey].tokens += log.inputTokens + log.outputTokens;
    if (log.httpStatus >= 400) byModel[mKey].errors += 1;
  }
  res.json({ metrics: computeAggregateMetrics(), byProvider, byModel });
});

app.get('/admin/errors', requireAdmin, (_req, res) => {
  const state = loadState();
  res.json({
    errors: state.requestLogs.filter((l) => l.httpStatus >= 400).slice(0, 100),
    breakdown: computeAggregateMetrics().errorBreakdown,
  });
});

app.get('/admin/logs', requireAdmin, (_req, res) => {
  const state = loadState();
  res.json({ logs: state.requestLogs.slice(0, 200) });
});

app.get('/admin/audit', requireAdmin, (_req, res) => {
  const state = loadState();
  res.json({ auditEvents: state.auditEvents.slice(0, 100) });
});

app.get('/api/providers/presets', (_req, res) => {
  const state = loadState();
  const presets = PROVIDER_PRESETS.map((preset) => {
    const normalizedPresetUrl = preset.baseUrl.trim().replace(/\/+$/, '').toLowerCase();
    const matched = state.providers.find((p) => {
      const pUrl = p.baseUrl.trim().replace(/\/+$/, '').toLowerCase();
      if (pUrl === normalizedPresetUrl) return true;
      if (preset.presetId === 'gemini' && p.type === 'gemini') return true;
      if (preset.presetId === 'openrouter' && p.type === 'openrouter') return true;
      if (preset.presetId === 'ollama' && p.type === 'ollama') return true;
      if (preset.presetId === 'vllm' && p.type === 'vllm') return true;
      if (preset.presetId === 'litellm_proxy' && p.type === 'litellm') return true;
      return false;
    });
    return {
      ...preset,
      alreadyAdded: Boolean(matched),
      providerId: matched ? matched.id : null,
      configured: matched
        ? !matched.requiresApiKey || matched.hasStoredCredential || matched.hasEnvKey
        : false,
    };
  });
  res.json({ count: presets.length, presets });
});

app.post('/admin/providers/seed-free', requireAdmin, (_req, res) => {
  const state = loadState();
  const now = new Date().toISOString();
  const added: ProviderRecord[] = [];
  let skipped = 0;

  for (const preset of PROVIDER_PRESETS) {
    if (preset.tier === 'paid' || preset.presetId === 'custom_openai') {
      skipped += 1;
      continue;
    }
    const normalizedPresetUrl = preset.baseUrl.trim().replace(/\/+$/, '').toLowerCase();
    const exists = state.providers.some((p) => {
      const pUrl = p.baseUrl.trim().replace(/\/+$/, '').toLowerCase();
      if (pUrl === normalizedPresetUrl) return true;
      if (preset.presetId === 'gemini' && p.type === 'gemini') return true;
      if (preset.presetId === 'openrouter' && p.type === 'openrouter') return true;
      if (preset.presetId === 'ollama' && p.type === 'ollama') return true;
      if (preset.presetId === 'vllm' && p.type === 'vllm') return true;
      if (preset.presetId === 'litellm_proxy' && p.type === 'litellm') return true;
      return false;
    });
    if (exists) {
      skipped += 1;
      continue;
    }

    const urlCheck = validateProviderBaseUrl(preset.baseUrl, preset.adapterType, {
      isLocal: preset.isLocal,
      allowCustomHost: preset.adapterType === 'openai' || preset.adapterType === 'litellm',
    });
    if (!urlCheck.valid || !urlCheck.normalizedUrl) {
      skipped += 1;
      continue;
    }

    const id = `prov_${preset.presetId.replace(/[^a-z0-9_]/gi, '').slice(0, 18)}_${crypto.randomUUID().slice(0, 6)}`;
    const record: ProviderRecord = {
      id,
      name: preset.name,
      type: preset.adapterType,
      baseUrl: urlCheck.normalizedUrl,
      enabled: true,
      priority: preset.defaultPriority,
      isLocal: preset.isLocal,
      requiresApiKey: preset.requiresApiKey,
      hasEnvKey: false,
      hasStoredCredential: false,
      healthStatus: preset.requiresApiKey ? 'unconfigured' : 'unknown',
      healthMessage: preset.requiresApiKey
        ? 'Add an API key to enable live health checks and model discovery.'
        : 'Ready to probe (no API key required).',
      lastHealthCheckAt: null,
      quotaStatus: {
        tier: preset.isLocal
          ? 'Local hardware'
          : preset.tier === 'free_tier'
            ? 'Free tier'
            : 'Free & paid tiers',
        note: preset.freeTierSummary,
        remainingRequests: null,
        resetAt: null,
        source: 'policy_note',
      },
      maxConcurrentRequests: 4,
      cooldownSeconds: 30,
      createdAt: now,
      updatedAt: now,
    };

    state.providers.push(record);
    getOrCreateCircuitBreaker(state, id);
    added.push(record);
  }

  if (added.length > 0) {
    appendAudit(
      state,
      String(res.locals.adminActor),
      'providers_seeded_free',
      'catalog',
      `Added ${added.length} free/local provider presets (${skipped} already connected or paid-only skipped).`
    );
    saveState(state);
  }

  res.status(200).json({
    addedCount: added.length,
    skippedCount: skipped,
    addedIds: added.map((p) => p.id),
  });
});

app.get('/admin/providers', requireAdmin, (_req, res) => {
  const state = loadState();
  res.json({
    providers: state.providers.map((p) => ({
      ...p,
      circuitBreaker: getOrCreateCircuitBreaker(state, p.id),
      credentialFingerprint:
        state.providerCredentials.find((c) => c.providerId === p.id)?.keyFingerprint || null,
    })),
  });
});

const createProviderSchema = z.object({
  name: z.string().min(2).max(80),
  type: z.enum(['gemini', 'openrouter', 'ollama', 'vllm', 'anthropic', 'openai', 'litellm']),
  baseUrl: z.string().min(5).max(300),
  priority: z.number().int().min(1).max(100).default(10),
  enabled: z.boolean().default(true),
  maxConcurrentRequests: z.number().int().min(1).max(100).default(4),
  cooldownSeconds: z.number().int().min(5).max(600).default(30),
  apiKey: z.string().optional(),
  presetId: z.string().max(60).optional(),
  isLocal: z.boolean().optional(),
  requiresApiKey: z.boolean().optional(),
  autoProbe: z.boolean().optional(),
});

app.post('/admin/providers', requireAdmin, asyncHandler(async (req, res) => {
  const parsed = createProviderSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid provider configuration.', issues: parsed.error.issues });
    return;
  }
  const preset = parsed.data.presetId
    ? PROVIDER_PRESETS.find((pr) => pr.presetId === parsed.data.presetId)
    : undefined;
  const isLocal =
    parsed.data.isLocal ??
    preset?.isLocal ??
    (parsed.data.type === 'ollama' || parsed.data.type === 'vllm');
  const requiresApiKey = parsed.data.requiresApiKey ?? preset?.requiresApiKey ?? !isLocal;

  const urlCheck = await validateProviderBaseUrlResolved(parsed.data.baseUrl, parsed.data.type, {
    isLocal,
    allowCustomHost: parsed.data.type === 'openai' || parsed.data.type === 'litellm',
  });
  if (!urlCheck.valid || !urlCheck.normalizedUrl) {
    res.status(400).json({ error: urlCheck.reason || 'Invalid provider URL.' });
    return;
  }

  const state = loadState();
  const now = new Date().toISOString();
  const slug = (preset?.presetId || parsed.data.type).replace(/[^a-z0-9_]/gi, '').slice(0, 18);
  const id = `prov_${slug}_${crypto.randomUUID().slice(0, 6)}`;
  const hasKeyInput = Boolean(parsed.data.apiKey && parsed.data.apiKey.trim());
  const provider: ProviderRecord = {
    id,
    name: parsed.data.name,
    type: parsed.data.type,
    baseUrl: urlCheck.normalizedUrl,
    enabled: parsed.data.enabled,
    priority: parsed.data.priority,
    isLocal,
    requiresApiKey,
    accessClass: preset ? presetAccessClass(preset) : undefined,
    hasEnvKey: false,
    hasStoredCredential: false,
    healthStatus: !requiresApiKey || hasKeyInput ? 'unknown' : 'unconfigured',
    healthMessage:
      !requiresApiKey || hasKeyInput
        ? 'Newly registered provider. Run health check to verify.'
        : 'Add an API key to enable live health checks and model discovery.',
    lastHealthCheckAt: null,
    quotaStatus: {
      tier: isLocal
        ? 'Local hardware'
        : preset?.tier === 'free_tier'
          ? 'Free tier'
          : preset?.tier === 'free_and_paid'
            ? 'Free & paid tiers'
            : 'Account-dependent',
      note: preset?.freeTierSummary || 'Configure and run live connection check.',
      remainingRequests: null,
      resetAt: null,
      source: 'policy_note',
    },
    maxConcurrentRequests: parsed.data.maxConcurrentRequests,
    cooldownSeconds: parsed.data.cooldownSeconds,
    createdAt: now,
    updatedAt: now,
  };

  if (hasKeyInput && parsed.data.apiKey) {
    const enc = encryptCredential(parsed.data.apiKey.trim());
    state.providerCredentials.push({ providerId: id, ...enc, updatedAt: now });
    provider.hasStoredCredential = true;
  }

  state.providers.push(provider);
  getOrCreateCircuitBreaker(state, id);

  let health: Awaited<ReturnType<typeof checkProviderHealth>> | null = null;
  let discoveredCount = 0;
  let discoveryMessage: string | null = null;

  if (parsed.data.autoProbe && (!requiresApiKey || provider.hasStoredCredential || provider.hasEnvKey)) {
    try {
      health = await checkProviderHealth(state, provider);
      provider.healthStatus = health.status;
      provider.healthMessage = health.message;
      provider.lastHealthCheckAt = new Date().toISOString();

      if (health.status === 'healthy') {
        const cb = getOrCreateCircuitBreaker(state, provider.id);
        cb.state = 'CLOSED';
        cb.failureCount = 0;
        cb.openedAt = null;
        cb.nextAttemptAt = null;

        try {
          const disc = await discoverModelsFromProvider(state, provider);
          const dNow = new Date().toISOString();
          for (const cand of disc.discovered) {
            const existing = state.models.find((m) => m.id === cand.id);
            if (!existing) {
              state.models.push({ ...cand, createdAt: dNow, updatedAt: dNow });
              discoveredCount += 1;
            }
          }
          discoveryMessage = disc.message;
        } catch (err) {
          discoveryMessage = sanitizeLogMessage((err as Error).message);
        }
      }
    } catch (err) {
      provider.healthStatus = 'offline';
      provider.healthMessage = sanitizeLogMessage((err as Error).message);
      provider.lastHealthCheckAt = new Date().toISOString();
    }
  }

  appendAudit(state, String(res.locals.adminActor), 'provider_created', id, `Added provider ${provider.name}`);
  saveState(state);
  res.status(201).json({ provider, health, discoveredCount, discoveryMessage });
}));

app.patch('/admin/providers/:id', requireAdmin, asyncHandler(async (req, res) => {
  const state = loadState();
  const provider = state.providers.find((p) => p.id === req.params.id);
  if (!provider) {
    res.status(404).json({ error: 'Provider not found.' });
    return;
  }
  const { enabled, priority, baseUrl, apiKey, maxConcurrentRequests, cooldownSeconds, name } = req.body || {};
  if (typeof enabled === 'boolean') provider.enabled = enabled;
  if (typeof name === 'string' && name.trim().length >= 2) provider.name = name.trim();
  if (typeof priority === 'number' && priority >= 1 && priority <= 100) provider.priority = Math.round(priority);
  if (typeof maxConcurrentRequests === 'number' && maxConcurrentRequests >= 1 && maxConcurrentRequests <= 100) {
    provider.maxConcurrentRequests = Math.round(maxConcurrentRequests);
  }
  if (typeof cooldownSeconds === 'number' && cooldownSeconds >= 5 && cooldownSeconds <= 600) {
    provider.cooldownSeconds = Math.round(cooldownSeconds);
  }
  if (typeof baseUrl === 'string' && baseUrl.trim()) {
    const check = await validateProviderBaseUrlResolved(baseUrl, provider.type, {
      isLocal: provider.isLocal,
      allowCustomHost: provider.type === 'openai' || provider.type === 'litellm',
    });
    if (!check.valid || !check.normalizedUrl) {
      res.status(400).json({ error: check.reason || 'Invalid URL.' });
      return;
    }
    provider.baseUrl = check.normalizedUrl;
  }
  if (typeof apiKey === 'string' && apiKey.trim()) {
    const enc = encryptCredential(apiKey.trim());
    state.providerCredentials = state.providerCredentials.filter((c) => c.providerId !== provider.id);
    state.providerCredentials.push({ providerId: provider.id, ...enc, updatedAt: new Date().toISOString() });
    provider.hasStoredCredential = true;
    provider.healthStatus = 'unknown';
  }
  provider.updatedAt = new Date().toISOString();
  appendAudit(state, String(res.locals.adminActor), 'provider_updated', provider.id, `Updated ${provider.name}`);
  saveState(state);
  res.json({ provider });
}));

app.delete('/admin/providers/:id', requireAdmin, (req, res) => {
  const state = loadState();
  const idx = state.providers.findIndex((p) => p.id === req.params.id);
  if (idx === -1) {
    res.status(404).json({ error: 'Provider not found.' });
    return;
  }
  const removed = state.providers[idx];
  state.providers.splice(idx, 1);
  state.providerCredentials = state.providerCredentials.filter((c) => c.providerId !== removed.id);
  state.models = state.models.filter((m) => m.providerId !== removed.id);
  state.circuitBreakers = state.circuitBreakers.filter((c) => c.providerId !== removed.id);
  appendAudit(state, String(res.locals.adminActor), 'provider_deleted', removed.id, `Deleted ${removed.name}`);
  saveState(state);
  res.json({ deleted: removed.id });
});

app.post('/admin/providers/:id/test', requireAdmin, asyncHandler(async (req, res) => {
  const state = loadState();
  const provider = state.providers.find((p) => p.id === req.params.id);
  if (!provider) {
    res.status(404).json({ error: 'Provider not found.' });
    return;
  }
  const health = await checkProviderHealth(state, provider);
  provider.healthStatus = health.status;
  provider.healthMessage = health.message;
  provider.lastHealthCheckAt = new Date().toISOString();

  if (health.status === 'healthy') {
    const cb = getOrCreateCircuitBreaker(state, provider.id);
    cb.state = 'CLOSED';
    cb.failureCount = 0;
    cb.openedAt = null;
    cb.nextAttemptAt = null;
  }

  appendRequestLog(state, {
    id: `log_${crypto.randomUUID().slice(0, 8)}`,
    requestId: String(res.locals.requestId),
    timestamp: new Date().toISOString(),
    protocol: 'probe',
    keyId: null,
    keyPrefix: 'admin-probe',
    requestedModel: `${provider.type}:health`,
    resolvedAlias: null,
    selectedProviderId: provider.id,
    selectedModelId: null,
    routingDecision: 'manual_health_check',
    fallbackAttempts: [],
    fallbackReason: null,
    classification: provider.isLocal ? 'local' : 'system',
    isLocal: provider.isLocal,
    streamed: false,
    httpStatus: health.httpStatus,
    latencyMs: health.latencyMs,
    inputTokens: 0,
    outputTokens: 0,
    tokenAccounting: 'unavailable',
    estimatedCostUsd: 0,
    stopReason: health.status === 'healthy' ? 'end_turn' : 'error',
    diagnosticCategory: health.status === 'healthy' ? 'none' : provider.isLocal ? 'local_inference' : 'provider_availability',
    errorMessage: health.status === 'healthy' ? null : health.message,
  });
  appendAudit(state, String(res.locals.adminActor), 'provider_health_check', provider.id, health.message);
  saveState(state);
  res.json({ provider, health });
}));

app.get('/admin/models', requireAdmin, (_req, res) => {
  const state = loadState();
  res.json({ models: state.models, validationRuns: state.validationRuns.slice(0, 50) });
});

app.post('/admin/models/discover', requireAdmin, asyncHandler(async (req, res) => {
  const state = loadState();
  const targetProviderId = typeof req.body?.providerId === 'string' ? req.body.providerId : null;
  const targets = targetProviderId
    ? state.providers.filter((p) => p.id === targetProviderId)
    : state.providers.filter((p) => p.enabled);

  const summary: { providerId: string; count: number; message: string; error?: string }[] = [];
  const now = new Date().toISOString();

  for (const prov of targets) {
    try {
      const result = await discoverModelsFromProvider(state, prov);
      let added = 0;
      for (const cand of result.discovered) {
        const existing = state.models.find((m) => m.id === cand.id);
        if (!existing) {
          state.models.push({ ...cand, createdAt: now, updatedAt: now });
          added += 1;
        } else {
          existing.contextWindow = cand.contextWindow;
          existing.pricing = cand.pricing;
          existing.capabilities = cand.capabilities;
          if (cand.kind) existing.kind = cand.kind;
          existing.lastHealthCheckAt = now;
          existing.updatedAt = now;
        }
      }
      summary.push({ providerId: prov.id, count: added, message: result.message });
    } catch (err) {
      summary.push({
        providerId: prov.id,
        count: 0,
        message: 'Discovery failed.',
        error: sanitizeLogMessage((err as Error).message),
      });
    }
  }

  appendAudit(
    state,
    String(res.locals.adminActor),
    'models_discovered',
    targetProviderId || 'all_providers',
    summary.map((s) => `${s.providerId}: ${s.error ? `error (${s.error})` : `+${s.count}`}`).join('; ')
  );
  saveState(state);
  res.json({ summary, models: state.models });
}));

app.patch('/admin/models/:id', requireAdmin, (req, res) => {
  const state = loadState();
  const model = state.models.find((m) => m.id === req.params.id);
  if (!model) {
    res.status(404).json({ error: 'Model not found.' });
    return;
  }
  const { enabled, classification, validationStatus, priority, aliases, notes } = req.body || {};
  if (typeof enabled === 'boolean') model.enabled = enabled;
  if (
    typeof classification === 'string' &&
    ['free_hosted', 'free_restricted', 'local', 'paid_hosted', 'disabled', 'unverified'].includes(classification)
  ) {
    model.classification = classification as ModelRecord['classification'];
  }
  if (
    typeof validationStatus === 'string' &&
    ['validated', 'pending', 'failed', 'untested'].includes(validationStatus)
  ) {
    model.validationStatus = validationStatus as ModelRecord['validationStatus'];
    if (validationStatus === 'validated' && model.enabled) model.availability = 'available';
    if (validationStatus === 'failed') model.availability = 'offline';
  }
  if (typeof priority === 'number' && priority >= 1 && priority <= 200) model.priority = Math.round(priority);
  if (Array.isArray(aliases)) {
    const validAliases: RouteAlias[] = ['alo-auto', 'alo-free', 'alo-free-coding', 'alo-coding', 'alo-local', 'alo-fast', 'alo-reasoning'];
    model.aliases = aliases.filter((a): a is RouteAlias => validAliases.includes(a));
  }
  if (typeof notes === 'string') model.notes = notes.slice(0, 400);
  model.updatedAt = new Date().toISOString();
  appendAudit(state, String(res.locals.adminActor), 'model_updated', model.id, `Status=${model.validationStatus}, enabled=${model.enabled}`);
  saveState(state);
  res.json({ model });
});

app.post('/admin/models/:id/validate', requireAdmin, asyncHandler(async (req, res) => {
  const state = loadState();
  const model = state.models.find((m) => m.id === req.params.id);
  if (!model) {
    res.status(404).json({ error: 'Model not found.' });
    return;
  }
  const provider = state.providers.find((p) => p.id === model.providerId);
  if (!provider) {
    res.status(404).json({ error: 'Provider not found.' });
    return;
  }

  const started = Date.now();
  if (model.providerModelId === 'gemini-decision-2') {
    try {
      const dec = await classifyRequestWithDecisions('Ping check: respond quickly with routing category.');
      const run = {
        id: `val_${crypto.randomUUID().slice(0, 8)}`,
        modelId: model.id,
        providerId: provider.id,
        status: 'passed' as const,
        checks: { metadata: true, pricingCheck: true, inferenceProbe: true, streamingCheck: null, toolCheck: null },
        latencyMs: Date.now() - started,
        message: `Decisions API probe passed (0 output tokens, recommended ${dec.recommendedAlias}).`,
        executedAt: new Date().toISOString(),
      };
      model.validationStatus = 'validated';
      model.availability = 'available';
      model.lastHealthCheckAt = run.executedAt;
      model.lastSuccessfulInferenceAt = run.executedAt;
      appendValidationRun(state, run);
      saveState(state);
      res.json({ model, run });
      return;
    } catch (err) {
      const msg = sanitizeLogMessage((err as Error).message);
      const run = {
        id: `val_${crypto.randomUUID().slice(0, 8)}`,
        modelId: model.id,
        providerId: provider.id,
        status: 'failed' as const,
        checks: { metadata: true, pricingCheck: true, inferenceProbe: false, streamingCheck: null, toolCheck: null },
        latencyMs: Date.now() - started,
        message: msg,
        executedAt: new Date().toISOString(),
      };
      model.validationStatus = 'failed';
      model.availability = 'offline';
      appendValidationRun(state, run);
      saveState(state);
      res.json({ model, run });
      return;
    }
  }

  const probeReq: UnifiedInferenceRequest = {
    protocol: 'openai',
    requestedModel: model.id,
    messages: [{ role: 'user', parts: [{ type: 'text', text: 'Reply with the single word OK.' }] }],
    stream: false,
    estimatedInputTokens: 8,
    requiredCapabilities: {
      toolCalling: false,
      vision: false,
      streaming: false,
      reasoning: false,
      structuredOutput: false,
    },
  };

  try {
    const out = await executeProviderModelRequest(state, provider, model, probeReq, 25000);
    const run = {
      id: `val_${crypto.randomUUID().slice(0, 8)}`,
      modelId: model.id,
      providerId: provider.id,
      status: 'passed' as const,
      checks: { metadata: true, pricingCheck: true, inferenceProbe: true, streamingCheck: model.capabilities.streaming, toolCheck: model.capabilities.toolCalling },
      latencyMs: Date.now() - started,
      message: `Live safe probe succeeded: "${out.text.trim().slice(0, 32)}" (${out.usage.source}).`,
      executedAt: new Date().toISOString(),
    };
    model.validationStatus = 'validated';
    model.availability = 'available';
    model.lastHealthCheckAt = run.executedAt;
    model.lastSuccessfulInferenceAt = run.executedAt;
    recordProviderSuccess(state, provider.id, model.id);
    appendValidationRun(state, run);
    saveState(state);
    res.json({ model, run });
  } catch (err) {
    const norm = normalizeProviderError(err, provider);
    const run = {
      id: `val_${crypto.randomUUID().slice(0, 8)}`,
      modelId: model.id,
      providerId: provider.id,
      status: 'failed' as const,
      checks: { metadata: true, pricingCheck: true, inferenceProbe: false, streamingCheck: null, toolCheck: null },
      latencyMs: Date.now() - started,
      message: norm.message,
      executedAt: new Date().toISOString(),
    };
    model.validationStatus = 'failed';
    model.availability = 'offline';
    model.lastHealthCheckAt = run.executedAt;
    appendValidationRun(state, run);
    saveState(state);
    res.json({ model, run });
  }
}));

app.get('/admin/routing', requireAdmin, (_req, res) => {
  const state = loadState();
  res.json({ routingPolicy: state.routingPolicy, models: state.models });
});

app.patch('/admin/routing', requireAdmin, (req, res) => {
  const state = loadState();
  const p = state.routingPolicy;
  const body = req.body || {};
  if (['free_first', 'local_first', 'lowest_latency', 'manual'].includes(body.mode)) p.mode = body.mode;
  if (['alo-auto', 'alo-free', 'alo-free-coding', 'alo-coding', 'alo-local', 'alo-fast', 'alo-reasoning'].includes(body.defaultAlias)) {
    p.defaultAlias = body.defaultAlias;
  }
  if (typeof body.allowPaidFallback === 'boolean') p.allowPaidFallback = body.allowPaidFallback;
  if (typeof body.enableLocalModels === 'boolean') p.enableLocalModels = body.enableLocalModels;
  if (typeof body.enableFreeModels === 'boolean') p.enableFreeModels = body.enableFreeModels;
  if (typeof body.enablePaidModels === 'boolean') p.enablePaidModels = body.enablePaidModels;
  if (typeof body.maxRetries === 'number') p.maxRetries = Math.max(0, Math.min(5, Math.round(body.maxRetries)));
  if (typeof body.requestTimeoutMs === 'number') {
    p.requestTimeoutMs = Math.max(5000, Math.min(300000, Math.round(body.requestTimeoutMs)));
  }
  if (typeof body.defaultCooldownSeconds === 'number') {
    p.defaultCooldownSeconds = Math.max(5, Math.min(600, Math.round(body.defaultCooldownSeconds)));
  }
  if (Array.isArray(body.priorityOrder)) {
    const valid = ['local', 'free_hosted', 'free_restricted', 'paid_hosted'];
    p.priorityOrder = body.priorityOrder.filter((x: string) => valid.includes(x));
  }
  if (body.aliasBindings && typeof body.aliasBindings === 'object') {
    for (const alias of ['alo-auto', 'alo-free', 'alo-free-coding', 'alo-coding', 'alo-local', 'alo-fast', 'alo-reasoning'] as RouteAlias[]) {
      if (Array.isArray(body.aliasBindings[alias])) {
        p.aliasBindings[alias] = body.aliasBindings[alias].filter((id: unknown) => typeof id === 'string');
      }
    }
  }
  p.updatedAt = new Date().toISOString();
  appendAudit(
    state,
    String(res.locals.adminActor),
    'routing_updated',
    'routing_policy',
    `mode=${p.mode}, allowPaidFallback=${p.allowPaidFallback}, enablePaidModels=${p.enablePaidModels}`
  );
  saveState(state);
  res.json({ routingPolicy: p });
});

app.get('/admin/keys', requireAdmin, (_req, res) => {
  const state = loadState();
  res.json({ apiKeys: state.apiKeys.map(sanitizeApiKeyForView) });
});

const createKeySchema = z.object({
  name: z.string().min(2).max(80),
  ownerLabel: z.string().min(1).max(80).default('Owner'),
  ownerEmail: z.string().email().optional().or(z.literal('')),
  allowPaidModels: z.boolean().default(false),
  rateLimitRpm: z.number().int().min(1).max(1000).default(30),
  dailyTokenLimit: z.number().int().min(1000).max(50_000_000).default(250_000),
  allowedModels: z.array(z.string()).default([]),
  scopes: z.array(API_KEY_SCOPE_SCHEMA).max(20).optional(),
  tenantId: z.string().trim().regex(/^[A-Za-z0-9_.:-]{1,200}$/).optional(),
  expiresInDays: z.number().int().min(1).max(365).nullable().optional(),
});

app.post('/admin/keys', requireAdmin, (req, res) => {
  const parsed = createKeySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid API key settings.', issues: parsed.error.issues });
    return;
  }
  const state = loadState();
  const { rawKey, prefix, keyHash } = generateAloApiKey();
  const now = new Date();
  const expiresAt = parsed.data.expiresInDays
    ? new Date(now.getTime() + parsed.data.expiresInDays * 86_400_000).toISOString()
    : null;

  const record: ApiKeyRecord = {
    id: `key_${crypto.randomUUID().slice(0, 8)}`,
    name: parsed.data.name,
    ownerLabel: parsed.data.ownerLabel,
    ownerEmail: parsed.data.ownerEmail || 'alolabs.net@gmail.com',
    prefix,
    keyHash,
    status: 'active',
    scopes: parsed.data.scopes ?? DEFAULT_API_KEY_SCOPES,
    tenantId: parsed.data.tenantId || 'default',
    allowedModels: parsed.data.allowedModels,
    allowPaidModels: parsed.data.allowPaidModels,
    rateLimitRpm: parsed.data.rateLimitRpm,
    dailyTokenLimit: parsed.data.dailyTokenLimit,
    expiresAt,
    lastUsedAt: null,
    totalRequests: 0,
    totalTokens: 0,
    createdAt: now.toISOString(),
  };

  state.apiKeys.unshift(record);
  appendAudit(state, String(res.locals.adminActor), 'api_key_created', record.id, `Created ${record.name} (${record.prefix})`);
  saveState(state);

  // Raw secret returned EXACTLY ONCE at creation time
  res.status(201).json({
    apiKey: sanitizeApiKeyForView(record),
    secret: rawKey,
    warning: 'Store this key securely now. It will not be displayed again.',
  });
});

app.patch('/admin/keys/:id', requireAdmin, (req, res) => {
  const state = loadState();
  const record = state.apiKeys.find((k) => k.id === req.params.id);
  if (!record) {
    res.status(404).json({ error: 'API key not found.' });
    return;
  }
  const { status, allowPaidModels, rateLimitRpm, dailyTokenLimit, scopes, tenantId } = req.body || {};
  let nextTenantId: string | undefined;
  let nextScopes: string[] | undefined;
  if (tenantId !== undefined) {
    const parsedTenant = z.string().trim().regex(/^[A-Za-z0-9_.:-]{1,200}$/).safeParse(tenantId);
    if (!parsedTenant.success) {
      res.status(400).json({ error: 'Invalid API key tenant.' });
      return;
    }
    nextTenantId = parsedTenant.data;
  }
  if (scopes !== undefined) {
    const parsedScopes = z.array(API_KEY_SCOPE_SCHEMA).max(20).safeParse(scopes);
    if (!parsedScopes.success) {
      res.status(400).json({ error: 'Invalid API key scopes.', issues: parsedScopes.error.issues });
      return;
    }
    nextScopes = parsedScopes.data;
  }
  // Do not mutate the cached record until every supplied field validates.
  if (nextTenantId !== undefined) record.tenantId = nextTenantId;
  if (nextScopes !== undefined) record.scopes = nextScopes;
  if (status === 'active' || status === 'revoked') record.status = status;
  if (typeof allowPaidModels === 'boolean') record.allowPaidModels = allowPaidModels;
  if (typeof rateLimitRpm === 'number') record.rateLimitRpm = Math.max(1, Math.min(1000, Math.round(rateLimitRpm)));
  if (typeof dailyTokenLimit === 'number') {
    record.dailyTokenLimit = Math.max(1000, Math.min(50_000_000, Math.round(dailyTokenLimit)));
  }
  appendAudit(state, String(res.locals.adminActor), 'api_key_updated', record.id, `status=${record.status}`);
  saveState(state);
  res.json({ apiKey: sanitizeApiKeyForView(record) });
});

app.delete('/admin/keys/:id', requireAdmin, (req, res) => {
  const state = loadState();
  const idx = state.apiKeys.findIndex((k) => k.id === req.params.id);
  if (idx === -1) {
    res.status(404).json({ error: 'API key not found.' });
    return;
  }
  const removed = state.apiKeys[idx];
  state.apiKeys.splice(idx, 1);
  appendAudit(state, String(res.locals.adminActor), 'api_key_deleted', removed.id, `Deleted ${removed.prefix}`);
  saveState(state);
  res.json({ deleted: removed.id });
});

// --- Universal Provider Auth Center: OAuth 2.0 + PKCE, Device Flow, Credential Pool, Rotation ---

app.get('/api/oauth/catalog', (_req, res) => {
  res.json({
    catalog: getProviderCatalog(),
    redirectUri: getOAuthRedirectUri('/auth/callback'),
  });
});

app.get('/api/oauth/url', requireAdmin, (req, res) => {
  const providerKey = req.query.providerKey === 'google' ? 'google' : req.query.providerKey === 'github' ? 'github' : null;
  if (!providerKey) {
    res.status(400).json({ error: 'Unsupported OAuth providerKey. Expected "github" or "google".' });
    return;
  }
  const label = typeof req.query.label === 'string' && req.query.label.trim() ? req.query.label.trim().slice(0, 80) : `${providerKey}-oauth-account`;
  const rawOwnership = String(req.query.ownership || 'platform');
  const ownership: CredentialOwnership =
    rawOwnership === 'user' || rawOwnership === 'organization' ? rawOwnership : 'platform';
  const shared = req.query.shared === 'true' || req.query.shared === '1';

  try {
    const authReq = createOAuthAuthorizationRequest({
      providerKey,
      label,
      ownership,
      shared,
      ownerId: String(res.locals.adminActor || 'admin'),
    });
    res.cookie(OAUTH_STATE_COOKIE_NAME, authReq.nonce, {
      httpOnly: true,
      secure: true,
      sameSite: 'none',
      path: '/auth/callback',
      maxAge: 600_000,
    });
    res.json({ url: authReq.url, redirectUri: authReq.redirectUri });
  } catch (err) {
    res.status(400).json({ error: sanitizeLogMessage((err as Error).message) });
  }
});

app.get(['/auth/callback', '/auth/callback/'], asyncHandler(async (req, res) => {
  res.clearCookie(OAUTH_STATE_COOKIE_NAME, {
    httpOnly: true,
    secure: true,
    sameSite: 'none',
    path: '/auth/callback',
  });

  const providerError = typeof req.query.error === 'string' ? req.query.error : null;
  if (providerError) {
    const desc = typeof req.query.error_description === 'string' ? req.query.error_description : providerError;
    res.status(400).type('html').send(renderOAuthCallbackHtml(false, sanitizeLogMessage(desc)));
    return;
  }

  const code = typeof req.query.code === 'string' ? req.query.code : '';
  const incomingState = typeof req.query.state === 'string' ? req.query.state : undefined;
  const cookieNonce = typeof req.cookies?.[OAUTH_STATE_COOKIE_NAME] === 'string' ? req.cookies[OAUTH_STATE_COOKIE_NAME] : undefined;

  const entry = consumeOAuthAuthorizationState(incomingState, cookieNonce);
  if (!entry || !code) {
    res
      .status(400)
      .type('html')
      .send(renderOAuthCallbackHtml(false, 'Invalid, expired, or mismatched OAuth state or missing authorization code.'));
    return;
  }

  try {
    const token = await exchangeOAuthCode(entry, code);
    const state = loadState();
    const now = new Date();
    const targetProvider =
      entry.providerKey === 'google'
        ? state.providers.find((p) => p.type === 'gemini') || state.providers[0]
        : state.providers.find((p) => p.type === 'openai') || state.providers[0];

    const cred: CredentialPoolEntry = {
      id: `cred_${crypto.randomUUID().slice(0, 8)}`,
      providerId: targetProvider ? targetProvider.id : entry.providerKey === 'google' ? 'prov_gemini' : 'prov_github',
      providerType: entry.providerKey === 'google' ? 'gemini' : 'openai',
      label: entry.label,
      accountHint: token.accountHint,
      ownerId: entry.ownerId,
      ownership: entry.ownership,
      sharedAcrossAuthorizedUsers: entry.shared,
      authMethod: 'oauth',
      encryptedAccessToken: encryptToBlob(token.accessToken),
      encryptedRefreshToken: token.refreshToken ? encryptToBlob(token.refreshToken) : null,
      hasRefreshToken: Boolean(token.refreshToken),
      scopes: token.scopes,
      tokenEndpoint: token.tokenEndpoint,
      accessTokenExpiresAt: token.expiresInSec
        ? new Date(now.getTime() + token.expiresInSec * 1000).toISOString()
        : null,
      enabled: true,
      priority: 10,
      weight: 1,
      quota: {
        state: 'AVAILABLE',
        remainingRequests: null,
        remainingTokens: null,
        dailyLimit: null,
        monthlyLimit: null,
        rateLimitWindowSec: null,
        reservedTokens: 0,
        resetAt: null,
        source: 'unavailable',
        lastVerifiedAt: now.toISOString(),
      },
      cooldownUntil: null,
      lastUsedAt: null,
      lastSuccessAt: now.toISOString(),
      lastFailureAt: null,
      lastError: null,
      totalRequests: 0,
      totalErrors: 0,
      consecutiveFailures: 0,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    };

    state.credentialPool.unshift(cred);
    appendAudit(
      state,
      entry.ownerId,
      'oauth_credential_connected',
      cred.id,
      `Connected ${entry.providerKey} OAuth account (${token.accountHint}) ownership=${entry.ownership}`
    );
    saveState(state);
    res.status(200).type('html').send(renderOAuthCallbackHtml(true));
  } catch (err) {
    res
      .status(500)
      .type('html')
      .send(renderOAuthCallbackHtml(false, sanitizeLogMessage((err as Error).message)));
  }
}));

const deviceStartSchema = z.object({
  label: z.string().min(2).max(80).default('GitHub Device Account'),
  ownership: z.enum(['platform', 'user', 'organization']).default('platform'),
  shared: z.boolean().default(false),
});

app.post('/api/oauth/device/start', requireAdmin, asyncHandler(async (req, res) => {
  const parsed = deviceStartSchema.safeParse(req.body || {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid device auth parameters.' });
    return;
  }
  try {
    const started = await startGithubDeviceAuthorization({
      label: parsed.data.label,
      ownership: parsed.data.ownership,
      shared: parsed.data.shared,
      ownerId: String(res.locals.adminActor || 'admin'),
    });
    res.json(started);
  } catch (err) {
    res.status(400).json({ error: sanitizeLogMessage((err as Error).message) });
  }
}));

app.post('/api/oauth/device/poll', requireAdmin, asyncHandler(async (req, res) => {
  const sessionId = typeof req.body?.sessionId === 'string' ? req.body.sessionId : '';
  if (!sessionId) {
    res.status(400).json({ error: 'Missing sessionId.' });
    return;
  }
  try {
    const result = await pollDeviceAuthorization(sessionId);
    if (result.status === 'authorized' && result.tokenResult) {
      const { accessToken, refreshToken, expiresInSec, scopes, accountHint, session } = result.tokenResult;
      const state = loadState();
      const now = new Date();
      const targetProvider = state.providers.find((p) => p.type === 'openai') || state.providers[0];
      const cred: CredentialPoolEntry = {
        id: `cred_${crypto.randomUUID().slice(0, 8)}`,
        providerId: targetProvider ? targetProvider.id : 'prov_github',
        providerType: 'openai',
        label: session.label,
        accountHint,
        ownerId: session.ownerId,
        ownership: session.ownership,
        sharedAcrossAuthorizedUsers: session.shared,
        authMethod: 'device_code',
        encryptedAccessToken: encryptToBlob(accessToken),
        encryptedRefreshToken: refreshToken ? encryptToBlob(refreshToken) : null,
        hasRefreshToken: Boolean(refreshToken),
        scopes,
        tokenEndpoint: 'https://github.com/login/oauth/access_token',
        accessTokenExpiresAt: expiresInSec ? new Date(now.getTime() + expiresInSec * 1000).toISOString() : null,
        enabled: true,
        priority: 10,
        weight: 1,
        quota: {
          state: 'AVAILABLE',
          remainingRequests: null,
          remainingTokens: null,
          dailyLimit: null,
          monthlyLimit: null,
          rateLimitWindowSec: null,
          reservedTokens: 0,
          resetAt: null,
          source: 'unavailable',
          lastVerifiedAt: now.toISOString(),
        },
        cooldownUntil: null,
        lastUsedAt: null,
        lastSuccessAt: now.toISOString(),
        lastFailureAt: null,
        lastError: null,
        totalRequests: 0,
        totalErrors: 0,
        consecutiveFailures: 0,
        createdAt: now.toISOString(),
        updatedAt: now.toISOString(),
      };
      state.credentialPool.unshift(cred);
      appendAudit(state, session.ownerId, 'device_credential_connected', cred.id, `Connected GitHub device flow (${accountHint})`);
      saveState(state);
      res.json({
        status: 'authorized',
        intervalSec: result.intervalSec,
        error: null,
        credential: sanitizeCredentialForView(cred),
      });
      return;
    }
    res.json({ status: result.status, intervalSec: result.intervalSec, error: result.error });
  } catch (err) {
    res.status(500).json({ error: sanitizeLogMessage((err as Error).message) });
  }
}));

app.post('/api/oauth/device/cancel', requireAdmin, (req, res) => {
  const sessionId = typeof req.body?.sessionId === 'string' ? req.body.sessionId : '';
  const cancelled = cancelDeviceAuthorization(sessionId);
  res.json({ cancelled });
});

app.get('/admin/credentials', requireAdmin, (_req, res) => {
  const state = loadState();
  res.json({
    credentials: state.credentialPool.map(sanitizeCredentialForView),
    rotationSettings: state.rotationSettings,
    rotationEvents: state.rotationEvents.slice(0, 60),
  });
});

const credApiKeySchema = z.object({
  providerId: z.string().min(2).max(80),
  label: z.string().min(2).max(80),
  apiKey: z.string().min(6).max(500),
  ownership: z.enum(['platform', 'user', 'organization']).default('platform'),
  shared: z.boolean().default(false),
  priority: z.number().int().min(1).max(100).default(10),
  weight: z.number().int().min(1).max(10).default(1),
  accountHint: z.string().max(120).optional(),
});

app.post('/admin/credentials/api-key', requireAdmin, (req, res) => {
  const parsed = credApiKeySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid API key credential payload.', issues: parsed.error.issues });
    return;
  }
  const state = loadState();
  const provider = state.providers.find((p) => p.id === parsed.data.providerId);
  if (!provider) {
    res.status(404).json({ error: 'Target provider not found.' });
    return;
  }
  const now = new Date().toISOString();
  const enc = encryptToBlob(parsed.data.apiKey.trim());
  const cred: CredentialPoolEntry = {
    id: `cred_${crypto.randomUUID().slice(0, 8)}`,
    providerId: provider.id,
    providerType: provider.type,
    label: parsed.data.label.trim(),
    accountHint: parsed.data.accountHint?.trim() || `api-key-${enc.fingerprint}`,
    ownerId: String(res.locals.adminActor || 'admin'),
    ownership: parsed.data.ownership,
    sharedAcrossAuthorizedUsers: parsed.data.shared,
    authMethod: 'api_key',
    encryptedAccessToken: enc,
    encryptedRefreshToken: null,
    hasRefreshToken: false,
    scopes: ['inference'],
    tokenEndpoint: null,
    accessTokenExpiresAt: null,
    enabled: true,
    priority: parsed.data.priority,
    weight: parsed.data.weight,
    quota: {
      state: 'UNKNOWN',
      remainingRequests: null,
      remainingTokens: null,
      dailyLimit: null,
      monthlyLimit: null,
      rateLimitWindowSec: null,
      reservedTokens: 0,
      resetAt: null,
      source: 'unavailable',
      lastVerifiedAt: null,
    },
    cooldownUntil: null,
    lastUsedAt: null,
    lastSuccessAt: null,
    lastFailureAt: null,
    lastError: null,
    totalRequests: 0,
    totalErrors: 0,
    consecutiveFailures: 0,
    createdAt: now,
    updatedAt: now,
  };
  state.credentialPool.unshift(cred);
  appendAudit(state, String(res.locals.adminActor), 'pool_api_key_added', cred.id, `Added API key credential for ${provider.name}`);
  saveState(state);
  res.status(201).json({ credential: sanitizeCredentialForView(cred) });
});

const cliImportSchema = z.object({
  format: z.enum(['gemini_cli', 'opencode']),
  providerId: z.string().min(2).max(80),
  label: z.string().min(2).max(80),
  rawJson: z.string().min(5).max(16_000),
  ownership: z.enum(['platform', 'user', 'organization']).default('user'),
  shared: z.boolean().default(false),
  priority: z.number().int().min(1).max(100).default(15),
});

app.post('/admin/credentials/cli-import', requireAdmin, (req, res) => {
  const parsed = cliImportSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid CLI import payload.', issues: parsed.error.issues });
    return;
  }
  const state = loadState();
  const provider = state.providers.find((p) => p.id === parsed.data.providerId);
  if (!provider) {
    res.status(404).json({ error: 'Target provider not found.' });
    return;
  }
  try {
    const imported = parseOfficialCliCredentialImport(parsed.data.format, parsed.data.rawJson);
    const now = new Date().toISOString();
    const cred: CredentialPoolEntry = {
      id: `cred_${crypto.randomUUID().slice(0, 8)}`,
      providerId: provider.id,
      providerType: provider.type,
      label: parsed.data.label.trim(),
      accountHint: imported.accountHint,
      ownerId: String(res.locals.adminActor || 'admin'),
      ownership: parsed.data.ownership,
      sharedAcrossAuthorizedUsers: parsed.data.shared,
      authMethod: 'cli_import',
      encryptedAccessToken: encryptToBlob(imported.accessToken),
      encryptedRefreshToken: imported.refreshToken ? encryptToBlob(imported.refreshToken) : null,
      hasRefreshToken: Boolean(imported.refreshToken),
      scopes: imported.scopes,
      tokenEndpoint: imported.tokenEndpoint,
      accessTokenExpiresAt: imported.expiresAt,
      enabled: true,
      priority: parsed.data.priority,
      weight: 1,
      quota: {
        state: 'UNKNOWN',
        remainingRequests: null,
        remainingTokens: null,
        dailyLimit: null,
        monthlyLimit: null,
        rateLimitWindowSec: null,
        reservedTokens: 0,
        resetAt: null,
        source: 'unavailable',
        lastVerifiedAt: null,
      },
      cooldownUntil: null,
      lastUsedAt: null,
      lastSuccessAt: null,
      lastFailureAt: null,
      lastError: null,
      totalRequests: 0,
      totalErrors: 0,
      consecutiveFailures: 0,
      createdAt: now,
      updatedAt: now,
    };
    state.credentialPool.unshift(cred);
    appendAudit(state, String(res.locals.adminActor), 'cli_credential_imported', cred.id, `Explicit ${parsed.data.format} import for ${provider.name}`);
    saveState(state);
    res.status(201).json({ credential: sanitizeCredentialForView(cred) });
  } catch (err) {
    res.status(400).json({ error: sanitizeLogMessage((err as Error).message) });
  }
});

const localCredSchema = z.object({
  label: z.string().min(2).max(80),
  engine: z.enum(['ollama', 'vllm', 'lmstudio']),
  baseUrl: z.string().min(5).max(300),
  priority: z.number().int().min(1).max(100).default(5),
});

app.post('/admin/credentials/local', requireAdmin, (req, res) => {
  const parsed = localCredSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid local server configuration.', issues: parsed.error.issues });
    return;
  }
  const providerType = parsed.data.engine === 'ollama' ? 'ollama' : 'vllm';
  const urlCheck = validateProviderBaseUrl(parsed.data.baseUrl, providerType);
  if (!urlCheck.valid || !urlCheck.normalizedUrl) {
    res.status(400).json({ error: urlCheck.reason || 'Invalid local endpoint URL.' });
    return;
  }
  const state = loadState();
  const now = new Date().toISOString();
  let provider = state.providers.find((p) => p.type === providerType && p.baseUrl === urlCheck.normalizedUrl);
  if (!provider) {
    provider = {
      id: `prov_${parsed.data.engine}_${crypto.randomUUID().slice(0, 6)}`,
      name: parsed.data.label.trim(),
      type: providerType,
      baseUrl: urlCheck.normalizedUrl,
      enabled: true,
      priority: parsed.data.priority,
      isLocal: true,
      requiresApiKey: false,
      hasEnvKey: false,
      hasStoredCredential: false,
      healthStatus: 'unknown',
      healthMessage: 'Registered via Universal Auth Center. Run health check to verify local host.',
      lastHealthCheckAt: null,
      quotaStatus: {
        tier: 'Local hardware',
        note: 'No external token billing; limited by local host hardware.',
        remainingRequests: null,
        resetAt: null,
        source: 'policy_note',
      },
      maxConcurrentRequests: 4,
      cooldownSeconds: 20,
      createdAt: now,
      updatedAt: now,
    };
    state.providers.push(provider);
    getOrCreateCircuitBreaker(state, provider.id);
  }
  const cred: CredentialPoolEntry = {
    id: `cred_${crypto.randomUUID().slice(0, 8)}`,
    providerId: provider.id,
    providerType,
    label: parsed.data.label.trim(),
    accountHint: urlCheck.normalizedUrl,
    ownerId: String(res.locals.adminActor || 'admin'),
    ownership: 'platform',
    sharedAcrossAuthorizedUsers: true,
    authMethod: 'no_auth_local',
    encryptedAccessToken: null,
    encryptedRefreshToken: null,
    hasRefreshToken: false,
    scopes: ['local:inference'],
    tokenEndpoint: null,
    accessTokenExpiresAt: null,
    enabled: true,
    priority: parsed.data.priority,
    weight: 1,
    quota: {
      state: 'UNKNOWN',
      remainingRequests: null,
      remainingTokens: null,
      dailyLimit: null,
      monthlyLimit: null,
      rateLimitWindowSec: null,
      reservedTokens: 0,
      resetAt: null,
      source: 'unavailable',
      lastVerifiedAt: null,
    },
    cooldownUntil: null,
    lastUsedAt: null,
    lastSuccessAt: null,
    lastFailureAt: null,
    lastError: null,
    totalRequests: 0,
    totalErrors: 0,
    consecutiveFailures: 0,
    createdAt: now,
    updatedAt: now,
  };
  state.credentialPool.unshift(cred);
  appendAudit(state, String(res.locals.adminActor), 'local_provider_connected', cred.id, `Registered local ${parsed.data.engine} at ${urlCheck.normalizedUrl}`);
  saveState(state);
  res.status(201).json({ credential: sanitizeCredentialForView(cred), provider });
});

app.patch('/admin/credentials/:id', requireAdmin, (req, res) => {
  const state = loadState();
  const cred = state.credentialPool.find((c) => c.id === req.params.id);
  if (!cred) {
    res.status(404).json({ error: 'Credential not found.' });
    return;
  }
  const { enabled, priority, weight, sharedAcrossAuthorizedUsers, ownership, label } = req.body || {};
  if (typeof enabled === 'boolean') cred.enabled = enabled;
  if (typeof priority === 'number' && priority >= 1 && priority <= 100) cred.priority = Math.round(priority);
  if (typeof weight === 'number' && weight >= 1 && weight <= 10) cred.weight = Math.round(weight);
  if (typeof sharedAcrossAuthorizedUsers === 'boolean') cred.sharedAcrossAuthorizedUsers = sharedAcrossAuthorizedUsers;
  if (ownership === 'platform' || ownership === 'user' || ownership === 'organization') cred.ownership = ownership;
  if (typeof label === 'string' && label.trim().length >= 2) cred.label = label.trim().slice(0, 80);
  cred.updatedAt = new Date().toISOString();
  appendAudit(state, String(res.locals.adminActor), 'credential_updated', cred.id, `enabled=${cred.enabled}, P${cred.priority}, ownership=${cred.ownership}`);
  saveState(state);
  res.json({ credential: sanitizeCredentialForView(cred) });
});

app.delete('/admin/credentials/:id', requireAdmin, (req, res) => {
  const state = loadState();
  const idx = state.credentialPool.findIndex((c) => c.id === req.params.id);
  if (idx === -1) {
    res.status(404).json({ error: 'Credential not found.' });
    return;
  }
  const removed = state.credentialPool[idx];
  state.credentialPool.splice(idx, 1);
  appendAudit(state, String(res.locals.adminActor), 'credential_disconnected', removed.id, `Disconnected ${removed.label}`);
  saveState(state);
  res.json({ deleted: removed.id });
});

app.post('/admin/credentials/:id/refresh', requireAdmin, asyncHandler(async (req, res) => {
  const state = loadState();
  const cred = state.credentialPool.find((c) => c.id === req.params.id);
  if (!cred) {
    res.status(404).json({ error: 'Credential not found.' });
    return;
  }
  const outcome = await refreshCredentialWithLock(state, cred, saveState);
  appendAudit(state, String(res.locals.adminActor), 'credential_refresh_attempted', cred.id, `${outcome.state}: ${outcome.message}`);
  saveState(state);
  res.json({ outcome, credential: sanitizeCredentialForView(cred) });
}));

// Post-connect credential validation pipeline (Section 31)
app.post('/admin/credentials/:id/validate', requireAdmin, asyncHandler(async (req, res) => {
  const state = loadState();
  const cred = state.credentialPool.find((c) => c.id === req.params.id);
  if (!cred) {
    res.status(404).json({ error: 'Credential not found.' });
    return;
  }

  const now = new Date().toISOString();
  const steps: { step: string; status: 'passed' | 'warning' | 'failed' | 'skipped'; detail: string }[] = [];

  // Step 1: Credential integrity & expiry check
  const expiringSoon = isTokenExpiringSoon(cred, 120);
  if (cred.quota.state === 'AUTH_REVOKED') {
    steps.push({ step: 'token_check', status: 'failed', detail: 'Credential is marked AUTH_REVOKED. Reauthorize account.' });
  } else if (expiringSoon && !cred.hasRefreshToken) {
    cred.quota.state = 'TOKEN_EXPIRED';
    steps.push({ step: 'token_check', status: 'failed', detail: 'Access token is expired/expiring soon and no refresh token is stored.' });
  } else if (expiringSoon && cred.hasRefreshToken) {
    steps.push({ step: 'token_check', status: 'warning', detail: 'Access token expiring soon; refresh token is available.' });
  } else {
    steps.push({
      step: 'token_check',
      status: 'passed',
      detail: cred.authMethod === 'no_auth_local' ? 'No-auth local endpoint requires no bearer token.' : 'Encrypted credential present and not expired.',
    });
  }

  // Step 2: Parent provider connectivity & health probe
  const provider = state.providers.find((p) => p.id === cred.providerId);
  let providerHealth: Awaited<ReturnType<typeof checkProviderHealth>> | null = null;
  let discoveredCount = 0;

  if (!provider) {
    steps.push({ step: 'health_probe', status: 'failed', detail: `Parent provider "${cred.providerId}" not found in registry.` });
    cred.quota.state = 'PROVIDER_OFFLINE';
  } else {
    providerHealth = await checkProviderHealth(state, provider);
    provider.healthStatus = providerHealth.status;
    provider.lastHealthCheckAt = now;
    if (providerHealth.status === 'healthy') {
      steps.push({
        step: 'health_probe',
        status: 'passed',
        detail: `Healthy (HTTP ${providerHealth.httpStatus}, ${providerHealth.latencyMs} ms): ${providerHealth.message}`,
      });
      if (cred.quota.state === 'UNKNOWN' || cred.quota.state === 'PROVIDER_OFFLINE') {
        cred.quota.state = 'AVAILABLE';
      }
      cred.lastError = null;
    } else {
      steps.push({
        step: 'health_probe',
        status: 'failed',
        detail: `${providerHealth.status} (HTTP ${providerHealth.httpStatus}): ${providerHealth.message}`,
      });
      if (providerHealth.httpStatus === 401 || providerHealth.httpStatus === 403) {
        cred.quota.state = 'AUTH_REVOKED';
      } else if (cred.quota.state !== 'AUTH_REVOKED' && cred.quota.state !== 'TOKEN_EXPIRED') {
        cred.quota.state = 'PROVIDER_OFFLINE';
      }
      cred.lastError = sanitizeLogMessage(providerHealth.message);
    }

    // Step 3: Safe model discovery (adds newly discovered models as untested/disabled; never auto-activates)
    if (providerHealth.status === 'healthy') {
      try {
        const discovery = await discoverModelsFromProvider(state, provider);
        for (const cand of discovery.discovered) {
          const existing = state.models.find((m) => m.id === cand.id);
          if (!existing) {
            state.models.push({
              ...cand,
              enabled: false,
              validationStatus: 'untested',
              createdAt: now,
              updatedAt: now,
            });
            discoveredCount += 1;
          }
        }
        steps.push({
          step: 'model_discovery',
          status: 'passed',
          detail: discoveredCount > 0
            ? `Discovered ${discoveredCount} new model(s) registered as untested/disabled for admin review.`
            : `Discovery complete: ${discovery.discovered.length} model(s) checked, no new additions.`,
        });
      } catch (err) {
        steps.push({
          step: 'model_discovery',
          status: 'warning',
          detail: sanitizeLogMessage((err as Error).message || 'Model discovery skipped due to upstream error.'),
        });
      }
    } else {
      steps.push({
        step: 'model_discovery',
        status: 'skipped',
        detail: 'Skipped because provider health probe did not pass.',
      });
    }
  }

  cred.quota.lastVerifiedAt = now;
  cred.updatedAt = now;
  appendAudit(
    state,
    String(res.locals.adminActor),
    'credential_validated',
    cred.id,
    `state=${cred.quota.state}, steps=${steps.map((s) => `${s.step}:${s.status}`).join(',')}`
  );
  saveState(state);

  res.json({
    steps,
    credential: sanitizeCredentialForView(cred),
    providerHealth,
    discoveredCount,
  });
}));

app.get('/admin/rotation', requireAdmin, (_req, res) => {
  const state = loadState();
  res.json({
    rotationSettings: state.rotationSettings,
    rotationEvents: state.rotationEvents.slice(0, 100),
  });
});

app.patch('/admin/rotation', requireAdmin, (req, res) => {
  const state = loadState();
  const s = state.rotationSettings;
  const body = req.body || {};
  const validStrategies: RotationStrategy[] = [
    'quota_aware_priority',
    'least_recently_used',
    'lowest_utilization',
    'weighted_round_robin',
    'health_based',
    'provider_affinity',
    'cost_aware',
  ];
  if (typeof body.strategy === 'string' && validStrategies.includes(body.strategy as RotationStrategy)) {
    s.strategy = body.strategy as RotationStrategy;
  }
  if (typeof body.enabled === 'boolean') s.enabled = body.enabled;
  if (typeof body.sameProviderRotation === 'boolean') s.sameProviderRotation = body.sameProviderRotation;
  if (typeof body.crossProviderFallback === 'boolean') s.crossProviderFallback = body.crossProviderFallback;
  if (typeof body.localFallback === 'boolean') s.localFallback = body.localFallback;
  if (typeof body.lowQuotaThresholdPct === 'number') {
    s.lowQuotaThresholdPct = Math.max(1, Math.min(50, Math.round(body.lowQuotaThresholdPct)));
  }
  if (typeof body.defaultCooldownSeconds === 'number') {
    s.defaultCooldownSeconds = Math.max(5, Math.min(600, Math.round(body.defaultCooldownSeconds)));
  }
  s.updatedAt = new Date().toISOString();
  appendAudit(state, String(res.locals.adminActor), 'rotation_policy_updated', 'rotation_settings', `strategy=${s.strategy}`);
  saveState(state);
  res.json({ rotationSettings: s });
});

app.post('/admin/rotation/simulate', requireAdmin, (req, res) => {
  const state = loadState();
  const providerId = typeof req.body?.providerId === 'string' && req.body.providerId ? req.body.providerId : state.providers[0]?.id || 'prov_gemini';
  const requestedModel = typeof req.body?.requestedModel === 'string' ? req.body.requestedModel : 'alo-auto';
  const requestingOwnerId = typeof req.body?.requestingOwnerId === 'string' ? req.body.requestingOwnerId : String(res.locals.adminActor || 'admin');
  const strategy = typeof req.body?.strategy === 'string' ? (req.body.strategy as RotationStrategy) : undefined;
  const result = selectCredentialFromPool({
    state,
    providerId,
    requestingOwnerId,
    requestedModel,
    strategy,
    requestId: `sim_${crypto.randomUUID().slice(0, 8)}`,
  });
  saveState(state);
  res.json({
    selected: result.selected ? sanitizeCredentialForView(result.selected) : null,
    trace: result.trace,
    rotationEvents: state.rotationEvents.slice(0, 60),
  });
});

// --- Curated Ecosystem Resource Hub ---

const ecosystemCreateSchema = z.object({
  name: z.string().min(2).max(120),
  url: z
    .string()
    .url()
    .max(500)
    .refine((u) => /^https?:\/\//i.test(u), { message: 'Only http:// and https:// URLs are allowed.' }),
  category: z.enum([
    'free_apis',
    'ai_agents',
    'voice_audio',
    'video_music',
    'marketing_seo',
    'email_messaging',
    'mobile_ui_dev',
    'dev_infra',
    'security_oss',
  ]),
  kind: z.enum(['repo', 'site', 'docs', 'tool']).default('repo'),
  status: z.enum(['approved', 'reference', 'needs_review']).default('reference'),
  notes: z.string().max(400).default(''),
  pinned: z.boolean().default(false),
  tags: z.array(z.string().max(40)).max(12).optional(),
});

app.get('/api/ecosystem', (req, res) => {
  const state = loadState();
  const category = typeof req.query.category === 'string' ? req.query.category : '';
  const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
  const items = state.ecosystemResources
    .filter((r) => (!category || category === 'all' ? true : r.category === category))
    .filter(
      (r) =>
        !q ||
        r.name.toLowerCase().includes(q) ||
        r.url.toLowerCase().includes(q) ||
        r.notes.toLowerCase().includes(q)
    );
  res.json({ resources: items, total: state.ecosystemResources.length });
});

app.post('/admin/ecosystem', requireAdmin, (req, res) => {
  const parsed = ecosystemCreateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid resource payload.', issues: parsed.error.issues });
    return;
  }
  const state = loadState();
  const normalizedUrl = parsed.data.url.trim().replace(/\/+$/, '').toLowerCase();
  if (state.ecosystemResources.some((r) => r.url.trim().replace(/\/+$/, '').toLowerCase() === normalizedUrl)) {
    res.status(409).json({ error: 'A resource with that URL is already in the Ecosystem Hub.' });
    return;
  }
  const record: EcosystemResource = {
    id: `eco_${crypto.randomUUID().slice(0, 8)}`,
    name: parsed.data.name.trim(),
    url: parsed.data.url.trim(),
    category: parsed.data.category as EcosystemCategory,
    kind: parsed.data.kind,
    status: parsed.data.status,
    notes: parsed.data.notes.trim(),
    pinned: parsed.data.pinned,
    addedAt: new Date().toISOString(),
  };
  state.ecosystemResources.unshift(record);
  appendAudit(state, String(res.locals.adminActor), 'ecosystem_resource_added', record.id, `Added ${record.name}`);
  saveState(state);
  res.status(201).json({ resource: record });
});

app.patch('/admin/ecosystem/:id', requireAdmin, (req, res) => {
  const state = loadState();
  const item = state.ecosystemResources.find((r) => r.id === req.params.id);
  if (!item) {
    res.status(404).json({ error: 'Resource not found.' });
    return;
  }
  const body = req.body || {};
  if (typeof body.pinned === 'boolean') item.pinned = body.pinned;
  if (body.status === 'approved' || body.status === 'reference' || body.status === 'needs_review') {
    item.status = body.status;
  }
  if (
    typeof body.category === 'string' &&
    [
      'free_apis',
      'ai_agents',
      'voice_audio',
      'video_music',
      'marketing_seo',
      'email_messaging',
      'mobile_ui_dev',
      'dev_infra',
      'security_oss',
    ].includes(body.category)
  ) {
    item.category = body.category as EcosystemCategory;
  }
  if (typeof body.notes === 'string') item.notes = body.notes.slice(0, 400);
  appendAudit(state, String(res.locals.adminActor), 'ecosystem_resource_updated', item.id, `status=${item.status}, pinned=${item.pinned}`);
  saveState(state);
  res.json({ resource: item });
});

app.delete('/admin/ecosystem/:id', requireAdmin, (req, res) => {
  const state = loadState();
  const idx = state.ecosystemResources.findIndex((r) => r.id === req.params.id);
  if (idx === -1) {
    res.status(404).json({ error: 'Resource not found.' });
    return;
  }
  const removed = state.ecosystemResources[idx];
  state.ecosystemResources.splice(idx, 1);
  appendAudit(state, String(res.locals.adminActor), 'ecosystem_resource_deleted', removed.id, `Removed ${removed.name}`);
  saveState(state);
  res.json({ deleted: removed.id });
});

app.get('/admin/routing/litellm-config', requireAdmin, (_req, res) => {
  const state = loadState();
  res.json(buildLiteLLMFailoverConfig(state));
});

const patchLiteLLMRoutingSchema = z.object({
  routingStrategy: z.enum(['least-busy', 'latency-based-routing', 'simple-shuffle', 'usage-based-routing-v2']).optional(),
  numRetries: z.number().int().min(1).max(10).optional(),
  cooldownTimeSeconds: z.number().int().min(5).max(600).optional(),
  timeoutSeconds: z.number().int().min(5).max(120).optional(),
  allowedFails: z.number().int().min(1).max(20).optional(),
  upstreamProviderId: z.string().min(1).max(120).optional(),
  upstreamPriority: z.number().int().min(1).max(100).optional(),
  upstreamMaxConcurrentRequests: z.number().int().min(1).max(100).optional(),
  upstreamCooldownSeconds: z.number().int().min(5).max(600).optional(),
  upstreamEnabled: z.boolean().optional(),
  upstreamBaseUrl: z.string().min(5).max(300).optional(),
});

app.patch('/admin/routing/litellm-config', requireAdmin, asyncHandler(async (req, res) => {
  const parsed = patchLiteLLMRoutingSchema.safeParse(req.body || {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid LiteLLM routing configuration.', issues: parsed.error.issues });
    return;
  }
  const state = loadState();
  const current = state.routingPolicy.litellmRouter || {
    routingStrategy: 'latency-based-routing' as const,
    numRetries: 3,
    cooldownTimeSeconds: Math.max(15, state.routingPolicy.defaultCooldownSeconds || 30),
    timeoutSeconds: 45,
    allowedFails: 2,
  };
  state.routingPolicy.litellmRouter = {
    routingStrategy: parsed.data.routingStrategy ?? current.routingStrategy,
    numRetries: parsed.data.numRetries ?? current.numRetries,
    cooldownTimeSeconds: parsed.data.cooldownTimeSeconds ?? current.cooldownTimeSeconds,
    timeoutSeconds: parsed.data.timeoutSeconds ?? current.timeoutSeconds,
    allowedFails: parsed.data.allowedFails ?? current.allowedFails,
  };
  state.routingPolicy.updatedAt = new Date().toISOString();

  if (parsed.data.upstreamProviderId) {
    const provider = state.providers.find((p) => p.id === parsed.data.upstreamProviderId && p.type === 'litellm');
    if (!provider) {
      res.status(404).json({ error: 'LiteLLM upstream provider not found.' });
      return;
    }
    if (parsed.data.upstreamBaseUrl) {
      const check = await validateProviderBaseUrlResolved(parsed.data.upstreamBaseUrl, 'litellm', {
        isLocal: provider.isLocal,
        allowCustomHost: true,
      });
      if (!check.valid || !check.normalizedUrl) {
        res.status(400).json({ error: check.reason || 'Invalid LiteLLM upstream URL.' });
        return;
      }
      provider.baseUrl = check.normalizedUrl;
    }
    if (parsed.data.upstreamPriority !== undefined) provider.priority = parsed.data.upstreamPriority;
    if (parsed.data.upstreamMaxConcurrentRequests !== undefined) provider.maxConcurrentRequests = parsed.data.upstreamMaxConcurrentRequests;
    if (parsed.data.upstreamCooldownSeconds !== undefined) provider.cooldownSeconds = parsed.data.upstreamCooldownSeconds;
    if (parsed.data.upstreamEnabled !== undefined) provider.enabled = parsed.data.upstreamEnabled;
    provider.updatedAt = new Date().toISOString();
  }

  appendAudit(
    state,
    String(res.locals.adminActor),
    'litellm_router_configured',
    parsed.data.upstreamProviderId || 'routingPolicy',
    `strategy=${state.routingPolicy.litellmRouter.routingStrategy}, retries=${state.routingPolicy.litellmRouter.numRetries}, timeout=${state.routingPolicy.litellmRouter.timeoutSeconds}s`
  );
  saveState(state);
  res.json(buildLiteLLMFailoverConfig(state));
}));

app.post('/admin/ecosystem/verify-health', requireAdmin, asyncHandler(async (req, res) => {
  const bodySchema = z.object({
    ids: z.array(z.string().min(1).max(120)).max(25).optional(),
  });
  const parsed = bodySchema.safeParse(req.body || {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid verify-health request.', issues: parsed.error.issues });
    return;
  }

  const state = loadState();
  const report = await verifyEcosystemCatalogHealth(state, { ids: parsed.data.ids });
  appendAudit(
    state,
    String(res.locals.adminActor),
    'ecosystem_health_verified',
    'catalog',
    `Verified ${report.totalChecked} resources (${report.healthyCount} healthy)`
  );
  saveState(state);
  res.json(report);
}));

// --- Free Ecosystem Member Accounts, Saved Library, Submissions & Stack Picks ---

const ALLOWED_STACK_TAGS = new Set([
  'free-apis',
  'ai-agents',
  'coding-agents',
  'local-llm',
  'typescript-react',
  'python-ml',
  'databases',
  'devops-infra',
  'self-hosting',
  'security-auth',
  'voice-audio',
  'video-music',
  'marketing',
  'messaging',
]);

function sanitizeAccountProfile(acc: EcosystemAccount) {
  return {
    id: acc.id,
    email: acc.email,
    displayName: acc.displayName,
    stack: acc.stack,
    savedResourceIds: acc.savedResourceIds,
    createdAt: acc.createdAt,
  };
}

function rankRecommendations(resources: EcosystemResource[], stack: string[], savedIds: string[]) {
  const stackSet = new Set(stack);
  const savedSet = new Set(savedIds);
  if (stackSet.size === 0) {
    return resources
      .filter((r) => r.status === 'approved' && !savedSet.has(r.id))
      .sort((a, b) => Number(b.pinned) - Number(a.pinned) || a.name.localeCompare(b.name))
      .slice(0, 12);
  }
  return resources
    .filter((r) => !savedSet.has(r.id))
    .map((r) => {
      const tags = r.tags || [];
      const overlap = tags.filter((t) => stackSet.has(t)).length;
      const score = overlap * 10 + (r.status === 'approved' ? 3 : 0) + (r.pinned ? 2 : 0);
      return { resource: r, score, overlap };
    })
    .filter((x) => x.overlap > 0)
    .sort((a, b) => b.score - a.score || a.resource.name.localeCompare(b.resource.name))
    .slice(0, 18)
    .map((x) => x.resource);
}

function requireUser(req: Request, res: Response, next: NextFunction): void {
  const auth = req.header('authorization') || '';
  const token = auth.toLowerCase().startsWith('bearer ') ? auth.slice(7).trim() : '';
  const session = verifyUserSession(token);
  if (!session) {
    res.status(401).json({ error: 'Please sign in to your free account to continue.' });
    return;
  }
  res.locals.userAccountId = session.accountId;
  res.locals.userEmail = session.email;
  next();
}

/** Memory accepts either a member session or an administrator credential. */
function requireMemoryAuth(req: Request, res: Response, next: NextFunction): void {
  const adminHeader = req.headers['x-alo-admin-token'];
  const bearerToken = getAdminBearerToken(req);
  const hasAdminCredential = Boolean(adminHeader) || Boolean(
    bearerToken && (verifyAdminToken(bearerToken) || verifyAdminSession(bearerToken))
  );
  if (hasAdminCredential) {
    requireAdmin(req, res, () => {
      res.locals.memoryActor = 'admin';
      res.locals.memoryAccountId = null;
      next();
    });
    return;
  }
  requireUser(req, res, () => {
    res.locals.memoryActor = `user:${res.locals.userAccountId}`;
    res.locals.memoryAccountId = res.locals.userAccountId;
    next();
  });
}

/** MCP/A2A accepts an admin session or a tools-scoped active ALO key. */
function requireProtocolAuth(req: Request, res: Response, next: NextFunction): void {
  const { rawKey, scheme } = extractAuthKeyFromHeaders(req.headers);
  const isAloKey = scheme === 'x-api-key' || Boolean(rawKey?.startsWith('sk-alo-ai-'));
  if (isAloKey) {
    const key = authenticateApiKey(req, res);
    if (!key) return;
    if (!apiKeyHasScope(key, 'tools')) {
      res.status(403).json({
        type: 'error',
        error: { type: 'permission_error', code: 'alo_key_scope_required', message: 'MCP/A2A requires the tools scope.' },
      });
      return;
    }
    res.locals.protocolIsAdmin = false;
    res.locals.protocolActor = `api-key:${key.id}`;
    res.locals.protocolTenantId = key.tenantId || 'default';
    next();
    return;
  }
  requireAdmin(req, res, () => {
    res.locals.protocolIsAdmin = true;
    res.locals.protocolActor = String(res.locals.adminActor || 'admin');
    res.locals.protocolTenantId = 'default';
    next();
  });
}

const registerSchema = z.object({
  email: z.string().trim().email().max(160),
  displayName: z.string().trim().min(2).max(60),
  password: z.string().min(8).max(128),
  stack: z.array(z.string().max(40)).max(14).optional(),
});

const loginSchema = z.object({
  email: z.string().trim().email().max(160),
  password: z.string().min(1).max(128),
});

const submissionSchema = z.object({
  name: z.string().trim().min(2).max(120),
  url: z
    .string()
    .trim()
    .url()
    .max(500)
    .refine((u) => /^https?:\/\//i.test(u), { message: 'Only http:// and https:// URLs are allowed.' }),
  category: z.enum([
    'free_apis',
    'ai_agents',
    'voice_audio',
    'video_music',
    'marketing_seo',
    'email_messaging',
    'mobile_ui_dev',
    'dev_infra',
    'security_oss',
  ]),
  kind: z.enum(['repo', 'site', 'docs', 'tool']).default('repo'),
  tags: z.array(z.string().max(40)).max(10).optional(),
  notes: z.string().trim().max(400).default(''),
});

app.post('/api/account/register', (req, res) => {
  if (!checkRateLimit(`acct_reg:${clientIp(req)}`, 20).allowed) {
    res.status(429).json({ error: 'Too many signup attempts. Please wait a minute.' });
    return;
  }
  const parsed = registerSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Provide a valid email, name (2+ chars), and password (8+ chars).' });
    return;
  }
  const state = loadState();
  const normalizedEmail = parsed.data.email.toLowerCase();
  if (state.ecosystemAccounts.some((a) => a.email === normalizedEmail)) {
    res.status(409).json({ error: 'An account with this email already exists. Try signing in.' });
    return;
  }
  const { hash, salt } = hashPassword(parsed.data.password);
  const now = new Date().toISOString();
  const stack = (parsed.data.stack || []).filter((t) => ALLOWED_STACK_TAGS.has(t));
  const account: EcosystemAccount = {
    id: `usr_${crypto.randomUUID().slice(0, 10)}`,
    email: normalizedEmail,
    displayName: parsed.data.displayName,
    passwordHash: `${salt}:${hash}`,
    stack,
    savedResourceIds: [],
    createdAt: now,
    updatedAt: now,
  };
  state.ecosystemAccounts.push(account);
  saveState(state);
  const session = createUserSession(account.id, account.email);
  res.status(201).json({
    token: session.token,
    expiresAt: session.expiresAt,
    account: sanitizeAccountProfile(account),
    submissions: [],
    recommendations: rankRecommendations(state.ecosystemResources, account.stack, account.savedResourceIds),
  });
});

app.post('/api/account/login', (req, res) => {
  if (!checkRateLimit(`acct_login:${clientIp(req)}`, 30).allowed) {
    res.status(429).json({ error: 'Too many sign-in attempts. Please wait a minute.' });
    return;
  }
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Enter a valid email and password.' });
    return;
  }
  const state = loadState();
  const normalizedEmail = parsed.data.email.toLowerCase();
  const account = state.ecosystemAccounts.find((a) => a.email === normalizedEmail);
  if (!account) {
    // Timing parity with the wrong-password path (no enumeration oracle).
    performDummyPasswordVerify(parsed.data.password);
    res.status(401).json({ error: 'Invalid email or password.' });
    return;
  }
  const [salt, storedHash] = account.passwordHash.split(':');
  if (!salt || !storedHash || !verifyPassword(parsed.data.password, storedHash, salt)) {
    if (!salt || !storedHash) performDummyPasswordVerify(parsed.data.password);
    res.status(401).json({ error: 'Invalid email or password.' });
    return;
  }
  const session = createUserSession(account.id, account.email);
  const submissions = state.ecosystemSubmissions.filter((s) => s.accountId === account.id);
  res.json({
    token: session.token,
    expiresAt: session.expiresAt,
    account: sanitizeAccountProfile(account),
    submissions,
    recommendations: rankRecommendations(state.ecosystemResources, account.stack, account.savedResourceIds),
  });
});

app.post('/api/account/logout', (req, res) => {
  const auth = req.header('authorization') || '';
  const token = auth.toLowerCase().startsWith('bearer ') ? auth.slice(7).trim() : '';
  revokeUserSession(token);
  res.json({ ok: true });
});

app.get('/api/account/me', requireUser, (_req, res) => {
  const state = loadState();
  const account = state.ecosystemAccounts.find((a) => a.id === res.locals.userAccountId);
  if (!account) {
    res.status(404).json({ error: 'Account not found.' });
    return;
  }
  const submissions = state.ecosystemSubmissions.filter((s) => s.accountId === account.id);
  res.json({
    account: sanitizeAccountProfile(account),
    submissions,
    recommendations: rankRecommendations(state.ecosystemResources, account.stack, account.savedResourceIds),
  });
});

app.patch('/api/account/stack', requireUser, (req, res) => {
  const state = loadState();
  const account = state.ecosystemAccounts.find((a) => a.id === res.locals.userAccountId);
  if (!account) {
    res.status(404).json({ error: 'Account not found.' });
    return;
  }
  const incoming = Array.isArray(req.body?.stack) ? req.body.stack : [];
  account.stack = Array.from(
    new Set(incoming.filter((t: unknown): t is string => typeof t === 'string' && ALLOWED_STACK_TAGS.has(t)))
  );
  account.updatedAt = new Date().toISOString();
  saveState(state);
  res.json({
    account: sanitizeAccountProfile(account),
    recommendations: rankRecommendations(state.ecosystemResources, account.stack, account.savedResourceIds),
  });
});

app.post('/api/account/saved/:resourceId', requireUser, (req, res) => {
  const state = loadState();
  const account = state.ecosystemAccounts.find((a) => a.id === res.locals.userAccountId);
  if (!account) {
    res.status(404).json({ error: 'Account not found.' });
    return;
  }
  const resourceId = req.params.resourceId;
  if (!state.ecosystemResources.some((r) => r.id === resourceId)) {
    res.status(404).json({ error: 'Resource not found.' });
    return;
  }
  const idx = account.savedResourceIds.indexOf(resourceId);
  let saved = false;
  if (idx === -1) {
    account.savedResourceIds.push(resourceId);
    saved = true;
  } else {
    account.savedResourceIds.splice(idx, 1);
  }
  account.updatedAt = new Date().toISOString();
  saveState(state);
  res.json({
    saved,
    account: sanitizeAccountProfile(account),
    recommendations: rankRecommendations(state.ecosystemResources, account.stack, account.savedResourceIds),
  });
});

app.post('/api/account/submissions', requireUser, (req, res) => {
  const parsed = submissionSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid submission fields. Use a valid http:// or https:// URL.' });
    return;
  }
  const state = loadState();
  const account = state.ecosystemAccounts.find((a) => a.id === res.locals.userAccountId);
  if (!account) {
    res.status(404).json({ error: 'Account not found.' });
    return;
  }
  const norm = parsed.data.url.trim().replace(/\/+$/, '').toLowerCase();
  if (state.ecosystemResources.some((r) => r.url.trim().replace(/\/+$/, '').toLowerCase() === norm)) {
    res.status(409).json({ error: 'That URL is already in the Ecosystem Hub library.' });
    return;
  }
  if (
    state.ecosystemSubmissions.some(
      (s) => s.status === 'pending' && s.url.trim().replace(/\/+$/, '').toLowerCase() === norm
    )
  ) {
    res.status(409).json({ error: 'That URL already has a pending submission awaiting review.' });
    return;
  }
  const sub: EcosystemSubmission = {
    id: `sub_${crypto.randomUUID().slice(0, 8)}`,
    accountId: account.id,
    accountEmail: account.email,
    name: parsed.data.name,
    url: parsed.data.url,
    category: parsed.data.category as EcosystemCategory,
    kind: parsed.data.kind,
    tags: (parsed.data.tags || []).filter((t) => ALLOWED_STACK_TAGS.has(t)),
    notes: parsed.data.notes,
    status: 'pending',
    reviewNote: null,
    createdAt: new Date().toISOString(),
    reviewedAt: null,
  };
  state.ecosystemSubmissions.unshift(sub);
  saveState(state);
  res.status(201).json({
    submission: sub,
    submissions: state.ecosystemSubmissions.filter((s) => s.accountId === account.id),
  });
});

app.get('/admin/ecosystem/submissions', requireAdmin, (_req, res) => {
  const state = loadState();
  const sorted = [...state.ecosystemSubmissions].sort((a, b) => {
    if (a.status === 'pending' && b.status !== 'pending') return -1;
    if (a.status !== 'pending' && b.status === 'pending') return 1;
    return b.createdAt.localeCompare(a.createdAt);
  });
  res.json({ submissions: sorted });
});

app.patch('/admin/ecosystem/submissions/:id', requireAdmin, (req, res) => {
  const state = loadState();
  const sub = state.ecosystemSubmissions.find((s) => s.id === req.params.id);
  if (!sub) {
    res.status(404).json({ error: 'Submission not found.' });
    return;
  }
  const status = req.body?.status;
  if (status !== 'approved' && status !== 'rejected') {
    res.status(400).json({ error: 'Status must be "approved" or "rejected".' });
    return;
  }
  sub.status = status;
  sub.reviewNote = typeof req.body?.reviewNote === 'string' ? req.body.reviewNote.trim().slice(0, 300) : null;
  sub.reviewedAt = new Date().toISOString();

  let addedResource: EcosystemResource | null = null;
  if (status === 'approved') {
    const norm = sub.url.trim().replace(/\/+$/, '').toLowerCase();
    if (!state.ecosystemResources.some((r) => r.url.trim().replace(/\/+$/, '').toLowerCase() === norm)) {
      addedResource = {
        id: `eco_${crypto.randomUUID().slice(0, 8)}`,
        name: sub.name,
        url: sub.url,
        category: sub.category,
        kind: sub.kind,
        status: 'approved',
        notes: sub.notes,
        pinned: false,
        tags: sub.tags,
        addedAt: sub.reviewedAt,
      };
      state.ecosystemResources.unshift(addedResource);
    }
  }
  appendAudit(
    state,
    String(res.locals.adminActor),
    'ecosystem_submission_reviewed',
    sub.id,
    `${sub.name} -> ${status}`
  );
  saveState(state);
  res.json({ submission: sub, resource: addedResource });
});

// --- Operational Backup, Checksum Verification & Rollback Readiness ---

const BACKUP_DIR = path.resolve(process.cwd(), 'data', 'backups');

function buildRedactedBackupSnapshot(state: ReturnType<typeof loadState>) {
  const payload = {
    schemaVersion: state.version,
    exportedAt: new Date().toISOString(),
    redactedSecrets: true,
    data: {
      providers: state.providers,
      models: state.models,
      routingPolicy: state.routingPolicy,
      rotationSettings: state.rotationSettings,
      ecosystemResources: state.ecosystemResources,
      apiKeysMeta: state.apiKeys.map(sanitizeApiKeyForView),
      credentialPoolMeta: state.credentialPool.map(sanitizeCredentialForView),
      releaseGates: state.releaseGates,
      auditEventsCount: state.auditEvents.length,
      requestLogsCount: state.requestLogs.length,
    },
  };
  const canonicalJson = JSON.stringify(payload.data);
  const checksumSha256 = crypto.createHash('sha256').update(canonicalJson, 'utf8').digest('hex');
  return { ...payload, checksumSha256 };
}

function verifyBackupSnapshotObject(raw: unknown): { valid: boolean; reason?: string; checksumMatch?: boolean } {
  if (!raw || typeof raw !== 'object') return { valid: false, reason: 'Snapshot must be a JSON object.' };
  const obj = raw as Record<string, unknown>;
  if (!obj.data || typeof obj.data !== 'object') return { valid: false, reason: 'Missing snapshot "data" object.' };
  if (typeof obj.checksumSha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(obj.checksumSha256)) {
    return { valid: false, reason: 'Missing or invalid SHA-256 checksum.' };
  }
  const computed = crypto.createHash('sha256').update(JSON.stringify(obj.data), 'utf8').digest('hex');
  const match = timingSafeEqualHex(computed, obj.checksumSha256.toLowerCase());
  if (!match) return { valid: false, checksumMatch: false, reason: 'SHA-256 checksum mismatch (snapshot modified or corrupted).' };
  const data = obj.data as Record<string, unknown>;
  if (!Array.isArray(data.providers) || !Array.isArray(data.models) || !data.routingPolicy) {
    return { valid: false, checksumMatch: true, reason: 'Missing required collections (providers, models, routingPolicy).' };
  }
  return { valid: true, checksumMatch: true };
}

function writeRollbackSnapshotFile(prefix: string, content: unknown): { fileName: string; bytes: number } {
  if (!fs.existsSync(BACKUP_DIR)) fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const safeTs = new Date().toISOString().replace(/[:.]/g, '-');
  const fileName = `${prefix}-${safeTs}.json`;
  const target = path.resolve(BACKUP_DIR, fileName);
  if (!target.startsWith(BACKUP_DIR + path.sep)) {
    throw new Error('Unsafe backup file path.');
  }
  const serialized = JSON.stringify(content, null, 2);
  fs.writeFileSync(target, serialized, { encoding: 'utf8', mode: 0o600 });
  return { fileName, bytes: Buffer.byteLength(serialized, 'utf8') };
}

app.get('/admin/backup/list', requireAdmin, (_req, res) => {
  if (!fs.existsSync(BACKUP_DIR)) {
    res.json({ snapshots: [] });
    return;
  }
  const files = fs
    .readdirSync(BACKUP_DIR)
    .filter((f) => f.endsWith('.json') && !f.includes('..'))
    .map((f) => {
      const full = path.join(BACKUP_DIR, f);
      const st = fs.statSync(full);
      return { fileName: f, bytes: st.size, createdAt: st.mtime.toISOString() };
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  res.json({ snapshots: files });
});

app.get('/admin/backup/export', requireAdmin, (_req, res) => {
  const state = loadState();
  const snapshot = buildRedactedBackupSnapshot(state);
  appendAudit(state, String(res.locals.adminActor), 'backup_exported', 'control_plane', `checksum=${snapshot.checksumSha256.slice(0, 12)}`);
  saveState(state);
  res.json(snapshot);
});

app.post('/admin/backup/snapshot', requireAdmin, (_req, res) => {
  const state = loadState();
  const snapshot = buildRedactedBackupSnapshot(state);
  const written = writeRollbackSnapshotFile('snapshot', snapshot);
  appendAudit(state, String(res.locals.adminActor), 'backup_snapshot_created', written.fileName, `${written.bytes} bytes`);
  saveState(state);
  res.status(201).json({ snapshot: { ...written, checksumSha256: snapshot.checksumSha256, exportedAt: snapshot.exportedAt } });
});

app.post('/admin/backup/verify', requireAdmin, (req, res) => {
  const check = verifyBackupSnapshotObject(req.body);
  res.status(check.valid ? 200 : 400).json(check);
});

const restoreRoutingPolicySchema = z.object({
  mode: z.enum(['free_first', 'local_first', 'lowest_latency', 'manual']),
  defaultAlias: z.enum(['alo-auto', 'alo-free', 'alo-coding', 'alo-free-coding', 'alo-local', 'alo-fast', 'alo-reasoning']),
  allowPaidFallback: z.boolean(),
  enableLocalModels: z.boolean(),
  enableFreeModels: z.boolean(),
  enablePaidModels: z.boolean(),
  maxRetries: z.number().int().min(0).max(10),
  requestTimeoutMs: z.number().int().min(1000).max(600_000),
  defaultCooldownSeconds: z.number().int().min(0).max(3600),
  priorityOrder: z.array(z.enum(['local', 'free_hosted', 'free_restricted', 'paid_hosted'])).min(1),
  aliasBindings: z.record(
    z.string(),
    z.array(z.string().max(200)).max(100)
  ),
  updatedAt: z.string(),
});

const restoreRotationSettingsSchema = z.object({
  enabled: z.boolean(),
  strategy: z.enum([
    'quota_aware_priority',
    'least_recently_used',
    'lowest_utilization',
    'weighted_round_robin',
    'health_based',
    'provider_affinity',
    'cost_aware',
  ]),
  sameProviderRotation: z.boolean(),
  crossProviderFallback: z.boolean(),
  localFallback: z.boolean(),
  lowQuotaThresholdPct: z.number().min(0).max(100),
  defaultCooldownSeconds: z.number().min(0).max(3600),
  updatedAt: z.string(),
});

const restoreEcosystemResourceSchema = z.object({
  id: z.string().min(1).max(120),
  name: z.string().min(1).max(200),
  url: z.string().url().max(1000),
  category: z.string().min(1).max(60),
  kind: z.enum(['repo', 'site', 'docs', 'tool']),
  status: z.enum(['approved', 'reference', 'needs_review']),
  notes: z.string().max(2000).default(''),
  pinned: z.boolean().default(false),
  tags: z.array(z.string().max(60)).max(30).optional(),
  addedAt: z.string(),
});

const restoreEcosystemResourcesSchema = z.array(restoreEcosystemResourceSchema).max(5000);

app.post('/admin/backup/restore', requireAdmin, (req, res) => {
  const check = verifyBackupSnapshotObject(req.body);
  if (!check.valid) {
    res.status(400).json({ error: check.reason || 'Invalid backup snapshot.', ...check });
    return;
  }
  const data = (req.body as { data: Record<string, unknown> }).data;

  // Checksum proves integrity, not validity. Validate every restored field
  // with Zod before touching live state so a malformed (but checksummed)
  // snapshot cannot poison routing/ecosystem state.
  const parsedRouting = restoreRoutingPolicySchema.safeParse(data.routingPolicy);
  const parsedRotation = restoreRotationSettingsSchema.safeParse(data.rotationSettings);
  const parsedEcosystem = restoreEcosystemResourcesSchema.safeParse(data.ecosystemResources);
  if (data.routingPolicy !== undefined && !parsedRouting.success) {
    res.status(400).json({ error: 'Snapshot routingPolicy failed validation.', issues: parsedRouting.error.issues });
    return;
  }
  if (data.rotationSettings !== undefined && !parsedRotation.success) {
    res.status(400).json({ error: 'Snapshot rotationSettings failed validation.', issues: parsedRotation.error.issues });
    return;
  }
  if (data.ecosystemResources !== undefined && !parsedEcosystem.success) {
    res.status(400).json({ error: 'Snapshot ecosystemResources failed validation.', issues: parsedEcosystem.error.issues });
    return;
  }

  const state = loadState();
  const rollback = writeRollbackSnapshotFile('pre-restore', buildRedactedBackupSnapshot(state));

  // Safe non-destructive restore: preserves encrypted secrets & adminAuth
  if (parsedEcosystem.success) {
    state.ecosystemResources = parsedEcosystem.data as unknown as typeof state.ecosystemResources;
  }
  if (parsedRouting.success) {
    state.routingPolicy = parsedRouting.data as unknown as typeof state.routingPolicy;
  }
  if (parsedRotation.success) {
    state.rotationSettings = parsedRotation.data;
  }
  appendAudit(
    state,
    String(res.locals.adminActor),
    'backup_restored',
    rollback.fileName,
    'Restored routingPolicy, rotationSettings, and ecosystemResources while preserving encrypted secrets and admin auth.'
  );
  saveState(state);
  res.json({ restored: true, rollbackSnapshot: rollback.fileName });
});

// Safe allowlisted documentation reader
const ALLOWED_DOCS: Record<string, string> = {
  audit: 'ALO_AI_GATEWAY_AUDIT.md',
  architecture: 'ALO_AI_GATEWAY_ARCHITECTURE.md',
  api: 'ALO_AI_GATEWAY_API_DOCUMENTATION.md',
  security: 'ALO_AI_GATEWAY_SECURITY.md',
  deployment: 'ALO_AI_GATEWAY_DEPLOYMENT.md',
  tests: 'ALO_AI_GATEWAY_TEST_REPORT.md',
  readiness: 'ALO_AI_GATEWAY_PRODUCTION_READINESS.md',
  readme: 'README.md',
  refaudit: 'ALO_AI_GATEWAY_OPEN_SOURCE_REFERENCE_AUDIT.md',
  provrefaudit: 'ALO_AI_GATEWAY_PROVIDER_REFERENCE_AUDIT.md',
  oauth: 'ALO_AI_GATEWAY_OAUTH_ARCHITECTURE.md',
  pool: 'ALO_AI_GATEWAY_CREDENTIAL_POOL.md',
  quota: 'ALO_AI_GATEWAY_QUOTA_ENGINE.md',
  rotation: 'ALO_AI_GATEWAY_AUTOMATIC_ROTATION.md',
  compliance: 'ALO_AI_GATEWAY_PROVIDER_COMPLIANCE.md',
  authtests: 'ALO_AI_GATEWAY_AUTH_ACCEPTANCE_TESTS.md',
  runbook: 'ALO_AI_GATEWAY_OPERATIONS_RUNBOOK.md',
  handover: 'ALO_AI_GATEWAY_FINAL_HANDOVER.md',
};

const docContentCache = new Map<string, { mtimeMs: number; content: string }>();

app.get('/api/docs/:docId', (req, res) => {
  const fileName = ALLOWED_DOCS[req.params.docId];
  if (!fileName) {
    res.status(404).json({ error: 'Document not found.' });
    return;
  }
  const rootDir = path.resolve(process.cwd());
  const targetPath = path.resolve(rootDir, fileName);
  if (!targetPath.startsWith(rootDir + path.sep)) {
    res.status(404).json({ error: 'Document file not yet generated.' });
    return;
  }
  let stat: fs.Stats;
  try {
    stat = fs.statSync(targetPath);
  } catch {
    res.status(404).json({ error: 'Document file not yet generated.' });
    return;
  }
  const cached = docContentCache.get(targetPath);
  if (cached && cached.mtimeMs === stat.mtimeMs) {
    res.json({ id: req.params.docId, fileName, content: cached.content });
    return;
  }
  const content = fs.readFileSync(targetPath, 'utf8');
  docContentCache.set(targetPath, { mtimeMs: stat.mtimeMs, content });
  res.json({ id: req.params.docId, fileName, content });
});

// --- JSON 404 for unmatched API routes (must precede SPA static fallback) ---
// ---------------------------------------------------------------- Alerting
// Admin-only. Rules and history are persisted; notifications go through the
// channel abstraction in src/server/alerts.ts (webhook via ALO_ALERT_WEBHOOK_URL).
app.get('/admin/alerts', requireAdmin, (_req, res) => {
  const state = loadState();
  const conditions = evaluateAlertConditions(state, state.alertRules);
  res.json({
    rules: state.alertRules,
    categories: ALERT_CATEGORIES,
    events: state.alertEvents.slice(0, 100),
    firing: state.alertEvents.filter((e) => e.status === 'firing').length,
    currentConditions: conditions.map((c) => ({ category: c.category, severity: c.severity, title: c.title, detail: c.detail })),
    lastEvaluatedAt: state.alertLastEvaluatedAt,
    channels: channelsFromEnv().map((c) => ({ name: c.name, configured: true })),
    evaluationIntervalSeconds: alertIntervalSeconds(),
    note: 'Gateway downtime is detected by an external probe against GET /health, not in-process.',
  });
});

app.put('/admin/alerts/rules', requireAdmin, (req, res) => {
  const checked = validateAlertRulesPatch(req.body ?? {});
  if (checked.ok === false) {
    res.status(400).json({ error: checked.message });
    return;
  }
  const state = loadState();
  const changed: string[] = [];
  for (const category of ALERT_CATEGORIES) {
    const patch = checked.patch[category];
    if (!patch) continue;
    state.alertRules[category] = { ...state.alertRules[category], ...patch };
    changed.push(category);
  }
  appendAudit(state, 'super-admin', 'alert_rules_updated', 'alerts', `Updated rules: ${changed.join(', ') || 'none'}.`);
  saveState(state);
  res.json({ rules: state.alertRules, changed });
});

app.post('/admin/alerts/evaluate', requireAdmin, asyncHandler(async (_req, res) => {
  const state = loadState();
  const { summary, conditions } = await runAlertEvaluation(state, { channels: channelsFromEnv() });
  res.json({ summary, conditions: conditions.map((c) => ({ category: c.category, severity: c.severity, title: c.title })) });
}));

function alertIntervalSeconds(): number {
  const raw = Number(process.env.ALO_ALERT_EVAL_INTERVAL_SECONDS ?? 60);
  if (!Number.isFinite(raw) || raw < 0) return 60;
  return raw === 0 ? 0 : Math.max(10, Math.floor(raw));
}


// Protocol, memory, and the unified gateway control plane must precede the
// legacy /api 404 catch-all. Existing /v1 handlers keep their legacy routing;
// the unified router handles the additional gateway operations below it.
registerLegacyCompatibilityRoutes(app, requireAdmin);
registerMemoryRoutes(app, requireMemoryAuth, requireAdmin);
registerProtocolRoutes(app, requireProtocolAuth);
app.use('/api/gateway', createGatewayControlRouter());

app.use('/api', (req: Request, res: Response) => {
  res.status(404).json({
    type: 'error',
    error: { type: 'not_found_error', message: `No such API route: ${req.method} ${req.originalUrl}` },
    request_id: String(res.locals.requestId || ''),
  });
});
function apiPrefixNotFound(req: Request, res: Response) {
  res.status(404).json({
    type: 'error',
    error: { type: 'not_found_error', message: `No such API route: ${req.method} ${req.originalUrl}` },
    request_id: String(res.locals.requestId || ''),
  });
}
// NOTE: Express 4 app.use() with an array of paths does not prefix-match,
// so /v1 and /admin are mounted separately. SPA deep-links such as
// /admin/ai/* must still fall through to index.html.
// Platform foundation routes (organizations, quota ledger, jobs, approvals,
// tools/agents, integrations, AgentOS runs, Code Agent workspaces).
registerPlatformRoutes(app, requireAdmin);
registerIntelligenceRoutes(app, requireAdmin);
registerMediaRoutes(app, authenticateApiKey);

// Periodic control-plane scheduler + Autonomous Free-API Discovery Loop Agent
const jobScheduler = new BackgroundJobScheduler(loadState, saveState);

jobScheduler.register({
  id: 'free_api_discovery_loop',
  name: 'Autonomous Free-API Discovery & Loop Manager',
  description:
    'Auto-seeds free/local presets, syncs OpenRouter public $0 catalog, probes reachable no-auth/keyed providers, and routes healthy free models into the unified alo-free failover loop.',
  intervalMs: getFreeApiAgentConfig().intervalMinutes * 60_000,
  enabled: getFreeApiAgentConfig().enabled,
  handler: async (state) => {
    const run = await runFreeApiDiscoveryLoop(state, { trigger: 'scheduled', skipPersist: true });
    return {
      status: run.status,
      summary: run.summary,
      metrics: {
        presetsSeeded: run.metrics.presetsSeeded,
        providersProbed: run.metrics.providersProbed,
        providersHealthy: run.metrics.providersHealthy,
        providersNeedsKey: run.metrics.providersNeedsKey,
        openRouterZeroModels: run.metrics.openRouterZeroModels,
        loopEligibleModels: run.metrics.loopEligibleModels,
      },
    };
  },
});

jobScheduler.register({
  id: 'provider_health_sweep',
  name: 'Provider Health Sweep',
  description: 'Checks reachability of enabled no-auth, local, and key-configured providers without sending traffic to unconfigured keys.',
  intervalMs: 15 * 60_000,
  enabled: true,
  handler: async (state) => {
    let healthy = 0;
    let degraded = 0;
    let offline = 0;
    let needsKey = 0;
    const now = new Date().toISOString();
    for (const provider of state.providers) {
      if (!provider.enabled) continue;
      if (provider.requiresApiKey && !resolveProviderApiKey(state, provider) && !state.credentialPool.some((c) => c.providerId === provider.id && c.enabled)) {
        needsKey += 1;
        continue;
      }
      const res = await checkProviderHealth(state, provider);
      provider.healthStatus = res.status;
      provider.healthMessage = sanitizeLogMessage(res.message);
      provider.lastHealthCheckAt = now;
      if (res.status === 'healthy') healthy += 1;
      else if (res.status === 'degraded') degraded += 1;
      else if (res.status === 'unconfigured') needsKey += 1;
      else offline += 1;
    }
    return {
      status: offline > 0 || degraded > 0 ? 'warning' : 'success',
      summary: `Checked providers: ${healthy} healthy, ${degraded} degraded, ${offline} offline, ${needsKey} need key.`,
      metrics: { healthy, degraded, offline, needsKey },
    };
  },
});

jobScheduler.register({
  id: 'credential_audit',
  name: 'Credential Pool Audit',
  description: 'Inspects stored credential pool entries for expired tokens or cooldown locks.',
  intervalMs: 60 * 60_000,
  enabled: true,
  handler: async (state) => {
    const nowMs = Date.now();
    const total = state.credentialPool.length;
    const active = state.credentialPool.filter((c) => c.enabled).length;
    const expiring = state.credentialPool.filter(
      (c) => c.accessTokenExpiresAt && Date.parse(c.accessTokenExpiresAt) <= nowMs + 3600_000
    ).length;
    const cooling = state.credentialPool.filter(
      (c) => c.cooldownUntil && Date.parse(c.cooldownUntil) > nowMs
    ).length;
    return {
      status: expiring > 0 ? 'warning' : 'success',
      summary: `Credential pool: ${active}/${total} enabled, ${expiring} expiring within 1h, ${cooling} in cooldown.`,
      metrics: { total, active, expiring, cooling },
    };
  },
});

app.get('/admin/jobs', requireAdmin, (_req, res) => {
  res.json({
    jobs: jobScheduler.listJobs(),
    history: jobScheduler.listHistory(50),
    idempotencyCacheSize: 0,
  });
});

const patchJobSchema = z.object({
  enabled: z.boolean().optional(),
  intervalMinutes: z.number().int().min(5).max(1440).optional(),
});

app.patch('/admin/jobs/:id', requireAdmin, (req, res) => {
  const parsed = patchJobSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid job update payload.', issues: parsed.error.issues });
    return;
  }
  const jobId = req.params.id;
  let updated = null;
  if (typeof parsed.data.enabled === 'boolean') {
    updated = jobScheduler.setEnabled(jobId, parsed.data.enabled);
    if (jobId === 'free_api_discovery_loop') updateFreeApiAgentConfig({ enabled: parsed.data.enabled });
  }
  if (typeof parsed.data.intervalMinutes === 'number') {
    updated = jobScheduler.setIntervalMs(jobId, parsed.data.intervalMinutes * 60_000) ?? updated;
    if (jobId === 'free_api_discovery_loop') updateFreeApiAgentConfig({ intervalMinutes: parsed.data.intervalMinutes });
  }
  if (!updated) {
    res.status(404).json({ error: `Unknown job: ${jobId}` });
    return;
  }
  res.json({ job: updated });
});

app.post('/admin/jobs/:id/run', requireAdmin, asyncHandler(async (req, res) => {
  try {
    const run = await jobScheduler.runJob(req.params.id, 'manual');
    res.json({ run });
  } catch (err) {
    const msg = sanitizeLogMessage((err as Error)?.message || 'Unable to run job.');
    res.status(msg.includes('Unknown') ? 404 : 409).json({ error: msg });
  }
}));

// Autonomous Free-API Discovery & Unified alo-free Loop Agent
app.get('/admin/free-agent/status', requireAdmin, (_req, res) => {
  const state = loadState();
  res.json(buildFreeApiAgentStatus(state));
});

const patchFreeAgentConfigSchema = z.object({
  enabled: z.boolean().optional(),
  intervalMinutes: z.number().int().min(5).max(1440).optional(),
  autoSeedPresets: z.boolean().optional(),
  autoEnableHealthyFreeModels: z.boolean().optional(),
  autoDisableOfflineModels: z.boolean().optional(),
  probeOpenRouterFreeCatalog: z.boolean().optional(),
  probeNoAuthProviders: z.boolean().optional(),
});

app.patch('/admin/free-agent/config', requireAdmin, (req, res) => {
  const parsed = patchFreeAgentConfigSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid loop agent config.', issues: parsed.error.issues });
    return;
  }
  const updated = updateFreeApiAgentConfig(parsed.data);
  if (typeof parsed.data.enabled === 'boolean') {
    jobScheduler.setEnabled('free_api_discovery_loop', updated.enabled);
  }
  if (typeof parsed.data.intervalMinutes === 'number') {
    jobScheduler.setIntervalMs('free_api_discovery_loop', updated.intervalMinutes * 60_000);
  }
  const state = loadState();
  appendAudit(
    state,
    String(res.locals.adminActor),
    'free_api_loop_config_updated',
    'free_api_discovery_loop',
    `Updated loop agent config (enabled=${updated.enabled}, interval=${updated.intervalMinutes}m).`
  );
  saveState(state);
  res.json({ config: updated, status: buildFreeApiAgentStatus(state) });
});

app.post('/admin/free-agent/run', requireAdmin, asyncHandler(async (_req, res) => {
  const state = loadState();
  try {
    const run = await runFreeApiDiscoveryLoop(state, {
      trigger: 'manual',
      actor: String(res.locals.adminActor),
    });
    res.json({ run, status: buildFreeApiAgentStatus(state) });
  } catch (err) {
    res.status(409).json({ error: sanitizeLogMessage((err as Error)?.message || 'Loop agent is already running.') });
  }
}));

// Virtual Office Sector Loops (daily/weekly/monthly quota rotation + single-brand shield + OSS radar)
jobScheduler.register({
  id: 'virtual_office_quota_loop',
  name: 'Virtual Office Quota Accountant',
  description:
    'Resets expired daily, weekly, and monthly sector quotas automatically and rotates traffic to the next active slot across AI, Coding, Email, SMS, Media, and Local sectors.',
  intervalMs: 5 * 60_000,
  enabled: true,
  handler: async (state) => {
    const res = runQuotaAccountantTick(state);
    return {
      status: res.activeCount > 0 ? 'success' : 'warning',
      summary: `Quota check: ${res.activeCount} active slot(s), ${res.exhaustedCount} exhausted, ${res.resetCount} reset automatically.`,
      metrics: res,
    };
  },
});

app.get('/admin/virtual-office/status', requireAdmin, (_req, res) => {
  const state = loadState();
  res.json(buildVirtualOfficeStatus(state));
});

app.post('/admin/virtual-office/tick', requireAdmin, (_req, res) => {
  const state = loadState();
  const tick = runQuotaAccountantTick(state);
  res.json({ tick, status: buildVirtualOfficeStatus(state) });
});

const createSectorSlotSchema = z.object({
  sector: z.enum(['free_ai', 'free_coding', 'free_email', 'free_sms', 'voice_media', 'local_selfhosted']),
  label: z.string().min(2).max(120),
  cycle: z.enum(['daily', 'weekly', 'monthly', 'unlimited_local']),
  unit: z.enum(['tokens', 'requests', 'emails', 'sms', 'minutes']),
  allowanceLimit: z.number().min(0).max(1_000_000_000),
  priority: z.number().int().min(1).max(100),
  requiresKey: z.boolean(),
  hasKey: z.boolean().optional(),
  notes: z.string().max(300).optional(),
});

app.post('/admin/virtual-office/slots', requireAdmin, (req, res) => {
  const parsed = createSectorSlotSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid sector slot payload.', issues: parsed.error.issues });
    return;
  }
  const slot = addSectorSlot({
    sector: parsed.data.sector,
    label: parsed.data.label,
    cycle: parsed.data.cycle,
    unit: parsed.data.unit,
    allowanceLimit: parsed.data.allowanceLimit,
    priority: parsed.data.priority,
    requiresKey: parsed.data.requiresKey,
    hasKey: parsed.data.hasKey,
    notes: parsed.data.notes,
  });
  const state = loadState();
  appendAudit(state, String(res.locals.adminActor), 'sector_slot_added', slot.sector, `Added slot ${slot.label} (${slot.cycle}).`);
  saveState(state);
  res.status(201).json({ slot, status: buildVirtualOfficeStatus(state) });
});

const recordSlotUsageSchema = z.object({
  amount: z.number().min(0).max(1_000_000_000),
});

app.post('/admin/virtual-office/slots/:slotId/usage', requireAdmin, (req, res) => {
  const parsed = recordSlotUsageSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid usage payload.', issues: parsed.error.issues });
    return;
  }
  try {
    const result = recordSlotUsage(req.params.slotId, parsed.data.amount);
    res.json({ ...result, status: buildVirtualOfficeStatus(loadState()) });
  } catch (err) {
    res.status(404).json({ error: sanitizeLogMessage((err as Error)?.message || 'Slot not found.') });
  }
});

const patchBrandShieldSchema = z.object({
  enabled: z.boolean(),
});

app.patch('/admin/virtual-office/shield', requireAdmin, (req, res) => {
  const parsed = patchBrandShieldSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid shield toggle.', issues: parsed.error.issues });
    return;
  }
  const enabled = setBrandShieldEnabled(parsed.data.enabled);
  const state = loadState();
  appendAudit(state, String(res.locals.adminActor), 'brand_shield_toggled', 'api.alolabs.net', `Brand shield set to ${enabled}.`);
  saveState(state);
  res.json({ brandShieldEnabled: enabled, status: buildVirtualOfficeStatus(state) });
});

app.post('/admin/virtual-office/oss-radar/scan', requireAdmin, asyncHandler(async (_req, res) => {
  const scan = await scanRecentOpenSourceRepos({ days: 90 });
  res.json({ ...scan, status: buildVirtualOfficeStatus(loadState()) });
}));

// Autonomous Resource & Intelligence Ecosystem V2 (token rotation loop + quota ledger + 2,000 AI Employees)
jobScheduler.register({
  id: 'ecosystem_token_rotation_loop',
  name: 'Automated Token Rotation & Health-Check Loop',
  description:
    'Probes enabled free/no-auth/keyed endpoints honestly, classifies 401/403 vs 429 vs outages, resets expired quota windows, and records live activity.',
  intervalMs: 5 * 60_000,
  enabled: isEcosystemV2Enabled(),
  handler: async (state) => {
    const result = await runAutomatedHarvestAndHealthLoop(state);
    saveState(state);
    return {
      status: result.authErrors > 0 || result.offline > 0 ? 'warning' : 'success',
      summary: `Harvest cycle #${result.tick}: probed ${result.probed} (${result.healthy} healthy, ${result.rateLimited} rate-limited, ${result.authErrors} auth error, ${result.offline} offline, ${result.needsKey} need key).`,
      metrics: result,
    };
  },
});

jobScheduler.register({
  id: 'ecosystem_catalog_health_loop',
  name: 'Ecosystem Catalog Health Verification Loop',
  description:
    'Periodically verifies HTTP/GitHub health for Dokploy, LiteLLM, and GoogleChrome modern-web-guidance repositories in the catalog.',
  intervalMs: 15 * 60_000,
  enabled: isEcosystemV2Enabled(),
  handler: async (state) => {
    const report = await verifyEcosystemCatalogHealth(state);
    saveState(state);
    return {
      status: report.unhealthyCount > 0 ? 'warning' : 'success',
      summary: `Catalog health check: ${report.healthyCount}/${report.totalChecked} verified healthy (${report.unhealthyCount} unhealthy).`,
      metrics: {
        totalChecked: report.totalChecked,
        healthyCount: report.healthyCount,
        unhealthyCount: report.unhealthyCount,
        checkedAt: report.checkedAt,
      },
    };
  },
});

app.get('/admin/ecosystem-os/status', requireAdmin, (_req, res) => {
  res.json(buildEcosystemOsStatus(loadState()));
});

app.get('/admin/evolution/status', requireAdmin, (_req, res) => {
  res.json(buildSelfEvolutionStatus(loadState()));
});

const evolutionProposalSchema = z.object({
  title: z.string().trim().min(3).max(120),
  patternId: z.string().trim().min(2).max(60),
  workspaceId: z.string().trim().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/),
  targetRelPath: z.string().trim().min(1).max(180),
  proposedCode: z.string().min(1).max(65_536),
  rationale: z.string().trim().max(1200).default(''),
  riskLevel: z.enum(['low', 'medium', 'high', 'critical']).default('low'),
  requestedAdminAction: z
    .enum(['none', 'verify_catalog', 'probe_free_endpoints', 'audit_security_posture'])
    .default('none'),
  modelUsed: z.string().trim().max(120).optional(),
});

app.post('/admin/evolution/proposals', requireAdmin, (req, res) => {
  const parsed = evolutionProposalSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid evolution proposal.', issues: parsed.error.issues });
    return;
  }
  const state = loadState();
  try {
    const proposal = createEvolutionProposal(state, {
      ...parsed.data,
      createdBy: String(res.locals.adminActor),
    });
    saveState(state);
    res.status(201).json({ proposal, status: buildSelfEvolutionStatus(state) });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

app.post('/admin/evolution/proposals/:id/verify', requireAdmin, asyncHandler(async (req, res) => {
  const state = loadState();
  try {
    const proposal = await verifyEvolutionProposal(
      state,
      String(req.params.id),
      String(res.locals.adminActor)
    );
    saveState(state);
    res.json({ proposal, status: buildSelfEvolutionStatus(state) });
  } catch (err) {
    const msg = (err as Error).message;
    res.status(msg.includes('not found') ? 404 : 400).json({ error: msg });
  }
}));

const evolutionDecisionSchema = z.object({
  action: z.enum(['approve', 'reject', 'rollback']),
  note: z.string().trim().max(500).optional(),
});

app.post('/admin/evolution/proposals/:id/decide', requireAdmin, asyncHandler(async (req, res) => {
  const parsed = evolutionDecisionSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid decision payload.', issues: parsed.error.issues });
    return;
  }
  const state = loadState();
  try {
    const proposal = await decideEvolutionProposal(state, String(req.params.id), {
      action: parsed.data.action,
      note: parsed.data.note,
      actor: String(res.locals.adminActor),
    });
    saveState(state);
    res.json({ proposal, status: buildSelfEvolutionStatus(state) });
  } catch (err) {
    const msg = (err as Error).message;
    res.status(msg.includes('not found') ? 404 : 400).json({ error: msg });
  }
}));

const harvestTickSchema = z.object({
  strategy: z
    .enum(['priority', 'weighted', 'round_robin', 'least_used', 'lowest_cost', 'quality', 'latency', 'health', 'free_first', 'local_first'])
    .optional(),
  async: z.boolean().optional(),
});

app.post('/admin/ecosystem-os/harvest-tick', requireAdmin, asyncHandler(async (req, res) => {
  const parsed = harvestTickSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid harvest-tick payload.', issues: parsed.error.issues });
    return;
  }
  const state = loadState();
  const actor = String(res.locals.adminActor);

  if (parsed.data.async) {
    const statusBefore = buildEcosystemOsStatus(state);
    if (statusBefore.harvestLoop.running) {
      res.status(409).json({ error: 'Harvest loop already running.', status: statusBefore });
      return;
    }
    res.status(202).json({ started: true, status: statusBefore });
    void runAutomatedHarvestAndHealthLoop(state, { strategy: parsed.data.strategy })
      .then((result) => {
        appendAudit(
          state,
          actor,
          'ecosystem_harvest_tick',
          'ecosystem_os',
          `Harvest cycle #${result.tick}: probed ${result.probed}, healthy ${result.healthy}, authErrors ${result.authErrors}, rateLimited ${result.rateLimited}, failovers ${result.failoversTriggered}.`
        );
        saveState(state);
      })
      .catch(() => {
        // Error recorded in loop status/activity feed
      });
    return;
  }

  try {
    const result = await runAutomatedHarvestAndHealthLoop(state, { strategy: parsed.data.strategy });
    appendAudit(
      state,
      actor,
      'ecosystem_harvest_tick',
      'ecosystem_os',
      `Harvest cycle #${result.tick}: probed ${result.probed}, healthy ${result.healthy}, authErrors ${result.authErrors}, rateLimited ${result.rateLimited}, failovers ${result.failoversTriggered}.`
    );
    saveState(state);
    res.json({ result, status: buildEcosystemOsStatus(state) });
  } catch (err) {
    res.status(409).json({ error: sanitizeLogMessage((err as Error)?.message || 'Harvest loop already running.') });
  }
}));

const failoverSelectSchema = z.object({
  strategy: z
    .enum(['priority', 'weighted', 'round_robin', 'least_used', 'lowest_cost', 'quality', 'latency', 'health', 'free_first', 'local_first'])
    .default('free_first'),
  resourceType: z
    .enum(['tokens', 'requests', 'emails', 'sms', 'characters', 'compute_hours', 'storage_mb'])
    .default('requests'),
});

app.post('/admin/ecosystem-os/failover-select', requireAdmin, (req, res) => {
  const parsed = failoverSelectSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid failover-select payload.', issues: parsed.error.issues });
    return;
  }
  const state = loadState();
  const selection = evaluateFailoverSelection(state, parsed.data.strategy, parsed.data.resourceType);
  res.json({ selection, status: buildEcosystemOsStatus(state) });
});

const createOfficeTaskSchema = z.object({
  departmentId: z.string().min(3).max(48),
  title: z.string().trim().min(3).max(200),
  priority: z.enum(['low', 'normal', 'high', 'critical']).default('normal'),
  requiresApproval: z.boolean().default(false),
});

app.post('/admin/ecosystem-os/tasks', requireAdmin, (req, res) => {
  const parsed = createOfficeTaskSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid task payload.', issues: parsed.error.issues });
    return;
  }
  try {
    const task = enqueueDepartmentTask({
      departmentId: parsed.data.departmentId,
      title: parsed.data.title,
      priority: parsed.data.priority,
      requiresApproval: parsed.data.requiresApproval,
    });
    const state = loadState();
    appendAudit(state, String(res.locals.adminActor), 'office_task_dispatched', task.departmentId, `Dispatched ${task.id} (${task.status}) to ${task.assignedEmployeeId}.`);
    saveState(state);
    res.status(201).json({ task, status: buildEcosystemOsStatus(state) });
  } catch (err) {
    res.status(404).json({ error: sanitizeLogMessage((err as Error)?.message || 'Department not found.') });
  }
});

const patchOfficeTaskSchema = z.object({
  action: z.enum(['approve', 'reject', 'complete']),
});

app.patch('/admin/ecosystem-os/tasks/:taskId', requireAdmin, (req, res) => {
  const parsed = patchOfficeTaskSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid task action payload.', issues: parsed.error.issues });
    return;
  }
  try {
    const result = updateDepartmentTaskStatus(req.params.taskId, parsed.data.action);
    const state = loadState();
    appendAudit(
      state,
      String(res.locals.adminActor),
      `office_task_${parsed.data.action}`,
      result.task.departmentId,
      `Task ${result.task.id} -> ${result.task.status}${result.promotedTask ? ` (promoted ${result.promotedTask.id})` : ''}.`
    );
    saveState(state);
    res.json({ ...result, status: buildEcosystemOsStatus(state) });
  } catch (err) {
    const msg = sanitizeLogMessage((err as Error)?.message || 'Task update failed.');
    res.status(msg.includes('not found') ? 404 : 409).json({ error: msg });
  }
});

app.post('/admin/ecosystem-os/endpoints/:providerId/probe', requireAdmin, asyncHandler(async (req, res) => {
  const state = loadState();
  try {
    const endpoint = await probeSingleEndpoint(state, req.params.providerId);
    appendAudit(
      state,
      String(res.locals.adminActor),
      'ecosystem_endpoint_probe',
      endpoint.providerId,
      `Single probe ${endpoint.providerName}: ${endpoint.status} (HTTP ${endpoint.httpStatus ?? 'N/A'}, ${endpoint.latencyMs ?? 0}ms).`
    );
    saveState(state);
    res.json({ endpoint, status: buildEcosystemOsStatus(state) });
  } catch (err) {
    res.status(404).json({ error: sanitizeLogMessage((err as Error)?.message || 'Provider not found.') });
  }
}));

app.get('/admin/quota-ledger', requireAdmin, (_req, res) => {
  res.json(getQuotaLedgerSnapshot());
});

const reserveTestSchema = z.object({
  accountId: z.string().min(2).max(80),
  resourceType: z.enum(['tokens', 'requests', 'emails', 'sms', 'characters', 'compute_hours', 'storage_mb']),
  units: z.number().min(1).max(1_000_000).default(1),
});

app.post('/admin/quota-ledger/reserve-test', requireAdmin, (req, res) => {
  const parsed = reserveTestSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid reserve-test payload.', issues: parsed.error.issues });
    return;
  }
  const attempt = reserveQuota(parsed.data.accountId, parsed.data.resourceType, parsed.data.units, 'dry_run_test');
  if (attempt.ok === false) {
    res.json({ ok: false, dryRun: true, reason: attempt.reason, snapshot: getQuotaLedgerSnapshot() });
    return;
  }
  releaseQuotaReservation(attempt.reservationId, 'Dry-run reservation test released immediately.');
  res.json({
    ok: true,
    dryRun: true,
    reservationId: attempt.reservationId,
    bucketId: attempt.bucketId,
    released: true,
    snapshot: getQuotaLedgerSnapshot(),
  });
});

// Drain any jobs queued before a restart.
kickJobProcessing();

app.use('/v1', apiPrefixNotFound);
app.use('/admin', (req: Request, res: Response, next: NextFunction) => {
  if (req.path.startsWith('/ai') || req.path.startsWith('/dashboard')) {
    next();
    return;
  }
  apiPrefixNotFound(req, res);
});

// --- Central error handler (registered last among API middleware) ---
// Handles body-parser failures, asyncHandler-forwarded errors, and throws
// from sync handlers with one consistent JSON shape.
app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
  const e = err as Error & { status?: number; statusCode?: number; type?: string; code?: string; name?: string };
  const requestId = String(res.locals.requestId || `req_${crypto.randomUUID().slice(0, 12)}`);

  // Multer reports transport/parser failures through the same central handler.
  // Keep the HTTP contract explicit rather than turning a client error into a
  // generic 500 (or exposing the parser's stack trace).
  if (e?.code === 'LIMIT_FILE_SIZE' || e?.code === 'LIMIT_FILE_COUNT' || e?.code === 'LIMIT_UNEXPECTED_FILE') {
    res.status(413).json({
      type: 'error',
      error: { type: 'invalid_request_error', message: 'Upload exceeds the allowed file or request limit.' },
      request_id: requestId,
    });
    return;
  }
  if (e?.name === 'MulterError' || String(e?.message || '').startsWith('Unsupported file type:')) {
    res.status(400).json({
      type: 'error',
      error: { type: 'invalid_request_error', message: sanitizeLogMessage(e.message) },
      request_id: requestId,
    });
    return;
  }

  // Malformed JSON body (express.json / body-parser)
  if (e?.type === 'entity.parse.failed' || (err instanceof SyntaxError && 'body' in (err as object))) {
    res.status(400).json({
      type: 'error',
      error: { type: 'invalid_request_error', message: 'Request body is not valid JSON.' },
      request_id: requestId,
    });
    return;
  }
  if (e?.type === 'entity.too.large') {
    res.status(413).json({
      type: 'error',
      error: { type: 'invalid_request_error', message: 'Request body exceeds the 4 MB limit.' },
      request_id: requestId,
    });
    return;
  }

  const statusCandidate = e?.status || e?.statusCode || 500;
  const status = Number.isFinite(statusCandidate) && statusCandidate >= 400 && statusCandidate < 600 ? statusCandidate : 500;
  const message = sanitizeLogMessage(e?.message || 'Internal server error.');
  console.error(`[ALO Gateway] Request ${requestId} failed (${req.method} ${req.originalUrl}):`, err);

  if (res.headersSent) {
    // Streaming response already started; nothing safe to send except closing.
    try {
      res.end();
    } catch {
      // ignore
    }
    return;
  }
  res.status(status).json({
    type: 'error',
    error: {
      type: status >= 500 ? 'api_error' : 'invalid_request_error',
      message: status >= 500 && process.env.NODE_ENV === 'production' ? 'Internal server error.' : message,
    },
    request_id: requestId,
  });
});

// --- Vite Dev Middleware / Production Static Server ---

export async function startServer() {
  assertEncryptionKeyConfiguredForProduction();
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir, { index: false }));
    app.get('*', (req: Request, res: Response, next: NextFunction) => {
      // SPA deep-links operate under /, /admin/ai/* and /dashboard/ai/*;
      // everything under the API prefixes was already handled (or 404'd) above.
      const isApiPath =
        req.path.startsWith('/api/') ||
        req.path.startsWith('/v1/') ||
        (req.path.startsWith('/admin/') && !req.path.startsWith('/admin/ai'));
      if (isApiPath) {
        next();
        return;
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }


  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`[ALO AI Gateway] Server running on http://0.0.0.0:${PORT} (${isProd ? 'production' : 'development'})`);
    const bootState = loadState();
    if (process.env.ALO_FEATURE_INTELLIGENCE === 'true') {
      const merged = ingestDiscoveryCatalog(bootState);
      if (merged.added > 0 || merged.updated > 0) {
        appendAudit(bootState, 'system', 'discovery_catalog_ingested', 'ecosystem', `added=${merged.added} updated=${merged.updated}`);
        saveState(bootState);
      }
    }
    jobScheduler.startScheduler(30_000);
    const rotationLoop = startRotationLoop();
    if (!rotationLoop.started) {
      console.log(JSON.stringify({
        ts: new Date().toISOString(),
        evt: 'rotation.loop_skipped',
        reason: rotationLoop.reason || 'unknown',
      }));
    }
    if (isEcosystemV2Enabled()) {
      const bootSyncTimer = setTimeout(() => {
        const bootState = loadState();
        verifyEcosystemCatalogHealth(bootState)
          .then((report) => {
            appendAudit(
              bootState,
              'system-boot-sync',
              'ecosystem_health_synced',
              'catalog',
              `Synced ${report.totalChecked} catalog entries (${report.healthyCount} healthy, ${report.unhealthyCount} unhealthy).`
            );
            saveState(bootState);
          })
          .catch((err) => {
            console.error('[ALO AI Gateway] Initial catalog health sync failed:', (err as Error).message);
          });
      }, 1_500);
      bootSyncTimer.unref();
    }
  });

  // Periodic alert evaluation (default every 60 s; 0 disables). Unref'd so it never
  // holds the process open; cleared on shutdown.
  const alertIntervalMs = alertIntervalSeconds() * 1000;
  const alertTimer = alertIntervalMs > 0
    ? setInterval(() => {
        runAlertEvaluation(loadState(), { channels: channelsFromEnv() }).catch((err) => {
          console.error('[ALO AI Gateway] Alert evaluation failed:', (err as Error).message);
        });
      }, alertIntervalMs)
    : null;
  alertTimer?.unref();

  // Graceful shutdown: stop accepting connections, drain in-flight requests,
  // then exit. Force-exit after 10s so orchestrators are not held hostage.
  let shuttingDown = false;
  const shutdown = (signal: NodeJS.Signals) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[ALO AI Gateway] Received ${signal}; shutting down gracefully...`);
    jobScheduler.stopScheduler();
    stopRotationLoop();
    if (alertTimer) clearInterval(alertTimer);
    const force = setTimeout(() => {
      console.error('[ALO AI Gateway] Graceful shutdown timed out; forcing exit.');
      process.exit(1);
    }, 10_000);
    force.unref();
    server.close((err) => {
      if (err) {
        console.error('[ALO AI Gateway] Error while closing server:', err);
        process.exit(1);
      }
      process.exit(0);
    });
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);

  return server;
}

export { app };

// Auto-start only when executed as the entrypoint (not when imported by tests).
const isMainModule = (() => {
  try {
    if (!process.argv[1]) return false;
    const entryHref = pathToFileURL(path.resolve(process.argv[1])).href;
    const currentUrl =
      typeof __filename !== 'undefined'
        ? pathToFileURL(path.resolve(__filename)).href
        : import.meta.url;
    return currentUrl === entryHref;
  } catch {
    return false;
  }
})();

if (isMainModule) {
  startServer().catch((err) => {
    console.error('[ALO AI Gateway] Fatal startup error:', err);
    process.exit(1);
  });
}
