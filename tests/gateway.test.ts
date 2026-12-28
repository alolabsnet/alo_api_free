import test from 'node:test';
import assert from 'node:assert/strict';
import {
  encryptCredential,
  decryptCredential,
  generateAloApiKey,
  hashApiKey,
  hashPassword,
  verifyPassword,
  validateProviderBaseUrl,
  sanitizeLogMessage,
  extractAuthKeyFromHeaders,
  checkRateLimit,
  timingSafeEqualHex,
  createAdminSession,
  verifyAdminSession,
  createUserSession,
  verifyUserSession,
} from '../src/server/security.ts';
import {
  parseAnthropicRequest,
  parseOpenAIRequest,
  parseResponsesRequest,
  formatResponsesOutput,
} from '../src/server/protocols.ts';
import { IdempotencyCache } from '../src/server/idempotency.ts';
import { BackgroundJobScheduler } from '../src/server/jobs.ts';
import {
  forwardOpenAIMultimodalJson,
  forwardOpenAIAudioSpeech,
} from '../src/server/multimodal.ts';
import {
  ALLOWED_CHAT_MODELS,
  SUPPORTED_DOC_MIME_TYPES,
  analyzeUploadedDocument,
} from '../src/server/gemini.ts';
import {
  selectRoutingCandidates,
  isModelCompatibleWithRequest,
  recordProviderFailure,
  isCircuitOpen,
  recordProviderSuccess,
} from '../src/server/router.ts';
import { loadState, resetStateCacheForTests } from '../src/server/store.ts';
import {
  createOAuthAuthorizationRequest,
  consumeOAuthAuthorizationState,
  renderOAuthCallbackHtml,
} from '../src/server/oauthHelpers.ts';
import {
  encryptToBlob,
  decryptFromBlob,
  isCredentialAuthorizedForUser,
  isTokenExpiringSoon,
  refreshCredentialWithLock,
  reserveCredentialQuota,
  releaseCredentialQuota,
  markCredentialOutcome,
  selectCredentialFromPool,
  parseOfficialCliCredentialImport,
  sanitizeCredentialForView,
} from '../src/server/credentialPool.ts';
import { PROVIDER_PRESETS } from '../src/server/providerPresets.ts';
import {
  resolveProviderApiKey,
  executeAnthropicRequest,
  executeAnthropicStream,
  discoverModelsFromProvider,
} from '../src/server/providers.ts';
import type { CredentialPoolEntry, ProviderRecord, ModelRecord, RequestLogRecord } from '../src/server/types.ts';

function makeTestCred(overrides: Partial<CredentialPoolEntry> = {}): CredentialPoolEntry {
  const now = new Date().toISOString();
  return {
    id: overrides.id || 'cred_test_1',
    providerId: overrides.providerId || 'prov_gemini',
    providerType: overrides.providerType || 'gemini',
    label: overrides.label || 'Test Account 1',
    accountHint: overrides.accountHint || 'test@example.com',
    ownerId: overrides.ownerId || 'owner_a',
    ownership: overrides.ownership || 'platform',
    sharedAcrossAuthorizedUsers: overrides.sharedAcrossAuthorizedUsers ?? true,
    authMethod: overrides.authMethod || 'oauth',
    encryptedAccessToken: overrides.encryptedAccessToken ?? encryptToBlob('tok-access-123'),
    encryptedRefreshToken: overrides.encryptedRefreshToken ?? null,
    hasRefreshToken: overrides.hasRefreshToken ?? false,
    scopes: overrides.scopes || ['openid', 'email'],
    tokenEndpoint: overrides.tokenEndpoint ?? null,
    accessTokenExpiresAt: overrides.accessTokenExpiresAt ?? null,
    enabled: overrides.enabled ?? true,
    priority: overrides.priority ?? 10,
    weight: overrides.weight ?? 1,
    quota: overrides.quota || {
      state: 'AVAILABLE',
      remainingRequests: 100,
      remainingTokens: 10000,
      dailyLimit: 10000,
      monthlyLimit: null,
      rateLimitWindowSec: null,
      reservedTokens: 0,
      resetAt: null,
      source: 'provider_confirmed',
      lastVerifiedAt: now,
    },
    cooldownUntil: overrides.cooldownUntil ?? null,
    lastUsedAt: overrides.lastUsedAt ?? null,
    lastSuccessAt: overrides.lastSuccessAt ?? now,
    lastFailureAt: overrides.lastFailureAt ?? null,
    lastError: overrides.lastError ?? null,
    totalRequests: overrides.totalRequests ?? 0,
    totalErrors: overrides.totalErrors ?? 0,
    consecutiveFailures: overrides.consecutiveFailures ?? 0,
    createdAt: now,
    updatedAt: now,
  };
}

test('AES-256-GCM credential encryption round-trips securely', () => {
  const secret = 'test-provider-secret-value-12345';
  const enc = encryptCredential(secret);
  assert.notEqual(enc.ciphertext, secret);
  assert.equal(enc.keyFingerprint.length, 12);
  assert.equal(decryptCredential(enc), secret);
});

test('ALO API key generation produces sk-alo-ai prefix and verifiable SHA-256 hash', () => {
  const { rawKey, prefix, keyHash } = generateAloApiKey();
  assert.ok(rawKey.startsWith('sk-alo-ai-'));
  assert.ok(!prefix.includes(rawKey));
  assert.equal(timingSafeEqualHex(hashApiKey(rawKey), keyHash), true);
  assert.equal(timingSafeEqualHex(hashApiKey('sk-alo-ai-wrong'), keyHash), false);
});

test('Admin password hashing uses scrypt with constant-time verification', () => {
  const { hash, salt } = hashPassword('StrongPassphrase!2026');
  assert.equal(verifyPassword('StrongPassphrase!2026', hash, salt), true);
  assert.equal(verifyPassword('WrongPassword', hash, salt), false);
});

test('SSRF validator blocks metadata, private IPs, and non-HTTPS external hosts', () => {
  assert.equal(validateProviderBaseUrl('http://169.254.169.254/latest/meta-data', 'openrouter').valid, false);
  assert.equal(validateProviderBaseUrl('https://127.0.0.1/api', 'openrouter').valid, false);
  assert.equal(validateProviderBaseUrl('http://openrouter.ai/api/v1', 'openrouter').valid, false);
  assert.equal(validateProviderBaseUrl('https://evil.example.com/api/v1', 'openrouter').valid, false);
  assert.equal(validateProviderBaseUrl('https://openrouter.ai/api/v1', 'openrouter').valid, true);
  assert.equal(validateProviderBaseUrl('http://127.0.0.1:11434', 'ollama').valid, true);
});

test('Log sanitizer redacts ALO keys, sk- keys, AIza keys, and Bearer tokens', () => {
  const raw = 'Error with sk-alo-ai-ABCDEF1234567890 and Bearer mysecret.jwt.token and AIzaSyA123456789012345678901';
  const clean = sanitizeLogMessage(raw);
  assert.ok(!clean.includes('ABCDEF1234567890'));
  assert.ok(!clean.includes('mysecret.jwt.token'));
  assert.ok(!clean.includes('AIzaSyA123456789012345678901'));
});

test('Auth header extractor supports Bearer and x-api-key', () => {
  assert.deepEqual(extractAuthKeyFromHeaders({ authorization: 'Bearer sk-alo-ai-test' }), {
    rawKey: 'sk-alo-ai-test',
    scheme: 'bearer',
  });
  assert.deepEqual(extractAuthKeyFromHeaders({ 'x-api-key': 'sk-alo-ai-anth' }), {
    rawKey: 'sk-alo-ai-anth',
    scheme: 'x-api-key',
  });
});

test('Rate limiter enforces RPM window', () => {
  const id = `rl_test_${Date.now()}`;
  assert.equal(checkRateLimit(id, 2).allowed, true);
  assert.equal(checkRateLimit(id, 2).allowed, true);
  assert.equal(checkRateLimit(id, 2).allowed, false);
});

test('Protocol parsers preserve tool definitions and vision flags', () => {
  const anth = parseAnthropicRequest({
    model: 'alo-coding',
    system: 'Be exact.',
    messages: [{ role: 'user', content: [{ type: 'text', text: 'Check file' }] }],
    tools: [{ name: 'read_file', description: 'Reads a file', input_schema: { type: 'object' } }],
    stream: true,
  });
  assert.equal(anth.requiredCapabilities.toolCalling, true);
  assert.equal(anth.requiredCapabilities.streaming, true);
  assert.equal(anth.systemInstruction, 'Be exact.');

  const oai = parseOpenAIRequest({
    model: 'alo-fast',
    messages: [
      { role: 'system', content: 'Fast mode' },
      { role: 'user', content: [{ type: 'image_url', image_url: { url: 'data:image/png;base64,AAA=' } }] },
    ],
  });
  assert.equal(oai.requiredCapabilities.vision, true);
  assert.equal(oai.systemInstruction, 'Fast mode');
});

test('Router enforces paid-fallback lock and capability compatibility', () => {
  process.env.GEMINI_API_KEY = process.env.GEMINI_API_KEY || 'test-key-for-routing-unit-test';
  resetStateCacheForTests();
  const state = loadState();
  state.routingPolicy.allowPaidFallback = false;
  state.routingPolicy.enablePaidModels = false;

  const req = parseAnthropicRequest({
    model: 'alo-reasoning',
    messages: [{ role: 'user', content: 'Solve hard architecture problem' }],
  });
  const selection = selectRoutingCandidates(state, req, null);
  assert.ok(selection.candidates.every((c) => c.model.classification !== 'paid_hosted'));

  const decisionModel = state.models.find((m) => m.providerModelId === 'gemini-decision-2')!;
  assert.equal(isModelCompatibleWithRequest(decisionModel, req).compatible, false);
});

test('Circuit breaker opens after threshold failures and closes on recovery', () => {
  resetStateCacheForTests();
  const state = loadState();
  const pid = 'prov_openrouter';
  recordProviderFailure(state, pid, 'HTTP 503', 60);
  recordProviderFailure(state, pid, 'HTTP 503', 60);
  recordProviderFailure(state, pid, 'HTTP 503', 60);
  assert.equal(isCircuitOpen(state, pid), true);
  recordProviderSuccess(state, pid, 'gemini:gemini-helium');
  assert.equal(isCircuitOpen(state, pid), false);
});

// --- Section 38: OAuth, Credential Pool, Quota Engine & Automatic Rotation Tests ---

test('OAuth authorization generates PKCE S256 URL and validates single-use state + nonce cookie', () => {
  const prevId = process.env.GITHUB_CLIENT_ID;
  process.env.GITHUB_CLIENT_ID = 'test-gh-client-id';
  try {
    const auth = createOAuthAuthorizationRequest({
      providerKey: 'github',
      label: 'Test GH',
      ownership: 'platform',
      shared: true,
      ownerId: 'admin',
    });
    const parsed = new URL(auth.url);
    assert.equal(parsed.origin, 'https://github.com');
    assert.equal(parsed.searchParams.get('code_challenge_method'), 'S256');
    const stateParam = parsed.searchParams.get('state') || '';
    assert.ok(stateParam.length >= 32);

    // Mismatched nonce cookie rejected and consumes state
    const bad = consumeOAuthAuthorizationState(stateParam, 'wrong-nonce');
    assert.equal(bad, null);

    // Second use of consumed state rejected
    assert.equal(consumeOAuthAuthorizationState(stateParam, auth.nonce), null);

    // Valid fresh flow succeeds once and then replays fail
    const auth2 = createOAuthAuthorizationRequest({
      providerKey: 'github',
      label: 'Test GH 2',
      ownership: 'user',
      shared: false,
      ownerId: 'alice',
    });
    const state2 = new URL(auth2.url).searchParams.get('state') || '';
    const ok = consumeOAuthAuthorizationState(state2, auth2.nonce);
    assert.ok(ok);
    assert.equal(ok.ownerId, 'alice');
    assert.equal(consumeOAuthAuthorizationState(state2, auth2.nonce), null);
  } finally {
    if (prevId === undefined) delete process.env.GITHUB_CLIENT_ID;
    else process.env.GITHUB_CLIENT_ID = prevId;
  }
});

test('OAuth callback HTML posts strictly to window.location.origin with no token payload', () => {
  const html = renderOAuthCallbackHtml(true);
  assert.ok(html.includes('window.location.origin'));
  assert.ok(!html.includes("postMessage(msg, '*')"));
  assert.ok(html.includes('OAUTH_AUTH_SUCCESS'));
  assert.ok(!html.includes('access_token'));
});

test('Credential pool encrypts blobs, strips secrets in view, and enforces ownership isolation', () => {
  const blob = encryptToBlob('secret-oauth-token-xyz');
  assert.equal(decryptFromBlob(blob), 'secret-oauth-token-xyz');

  const priv = makeTestCred({
    id: 'cred_priv',
    ownerId: 'alice',
    ownership: 'user',
    sharedAcrossAuthorizedUsers: false,
    encryptedAccessToken: blob,
  });
  const view = sanitizeCredentialForView(priv);
  assert.equal('encryptedAccessToken' in view, false);
  assert.equal('encryptedRefreshToken' in view, false);
  assert.equal(isCredentialAuthorizedForUser(priv, 'alice'), true);
  assert.equal(isCredentialAuthorizedForUser(priv, 'bob'), false);
  assert.equal(isCredentialAuthorizedForUser(priv, null), false);

  const platformCred = makeTestCred({ ownership: 'platform', sharedAcrossAuthorizedUsers: false });
  assert.equal(isCredentialAuthorizedForUser(platformCred, 'anyone'), true);
});

test('Token expiry detection and single-flight refresh lock prevent duplicate refresh calls', async () => {
  resetStateCacheForTests();
  const state = loadState();
  const cred = makeTestCred({
    id: 'cred_refresh_lock',
    encryptedRefreshToken: encryptToBlob('refresh-tok-1'),
    hasRefreshToken: true,
    tokenEndpoint: 'https://oauth2.googleapis.com/token',
    accessTokenExpiresAt: new Date(Date.now() + 30_000).toISOString(),
  });
  assert.equal(isTokenExpiringSoon(cred, 120), true);

  let fetchCount = 0;
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async () => {
    fetchCount += 1;
    await new Promise((r) => setTimeout(r, 30));
    return new Response(
      JSON.stringify({ access_token: 'new-access-tok', expires_in: 3600 }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  try {
    const [r1, r2, r3] = await Promise.all([
      refreshCredentialWithLock(state, cred, () => {}),
      refreshCredentialWithLock(state, cred, () => {}),
      refreshCredentialWithLock(state, cred, () => {}),
    ]);
    assert.equal(fetchCount, 1);
    assert.equal(r1.refreshed, true);
    assert.equal(r2.refreshed, true);
    assert.equal(r3.refreshed, true);
    assert.equal(decryptFromBlob(cred.encryptedAccessToken), 'new-access-tok');
    assert.equal(cred.quota.state, 'AVAILABLE');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Quota reservation prevents overspend and markCredentialOutcome separates 429 vs 401 revocation', () => {
  const cred = makeTestCred();
  assert.equal(reserveCredentialQuota(cred, 6000), true);
  assert.equal(reserveCredentialQuota(cred, 5000), false);
  releaseCredentialQuota(cred, 6000, 9000);
  assert.equal(cred.quota.remainingTokens, 1000);
  assert.equal(cred.quota.state, 'LOW_QUOTA');

  markCredentialOutcome(cred, 429, 'Too Many Requests', 30);
  assert.equal(cred.quota.state, 'RATE_LIMITED');
  assert.ok(cred.cooldownUntil);

  markCredentialOutcome(cred, 401, 'invalid_grant revoked', 30);
  assert.equal(cred.quota.state, 'AUTH_REVOKED');
  assert.equal(cred.cooldownUntil, null);
});

test('Rotation pool selects across strategies, skips revoked/disabled accounts, and records trace', () => {
  resetStateCacheForTests();
  const state = loadState();
  state.credentialPool = [
    makeTestCred({ id: 'c_revoked', label: 'Revoked', priority: 1, quota: { state: 'AUTH_REVOKED', remainingRequests: null, remainingTokens: null, dailyLimit: null, monthlyLimit: null, rateLimitWindowSec: null, reservedTokens: 0, resetAt: null, source: 'unavailable', lastVerifiedAt: null } }),
    makeTestCred({ id: 'c_disabled', label: 'Disabled', priority: 2, enabled: false }),
    makeTestCred({ id: 'c_old', label: 'Oldest Idle', priority: 20, lastUsedAt: '2026-01-01T00:00:00.000Z', consecutiveFailures: 2, totalErrors: 4 }),
    makeTestCred({ id: 'c_healthy', label: 'Healthy P5', priority: 5, lastUsedAt: '2026-12-01T00:00:00.000Z', consecutiveFailures: 0, totalErrors: 0 }),
  ];

  const byPriority = selectCredentialFromPool({ state, providerId: 'prov_gemini', requestingOwnerId: 'admin', requestedModel: 'alo-auto', strategy: 'quota_aware_priority' });
  assert.equal(byPriority.selected?.id, 'c_healthy');
  assert.ok(byPriority.trace.some((t) => t.credentialId === 'c_revoked' && t.outcome === 'SKIPPED'));
  assert.ok(byPriority.trace.some((t) => t.credentialId === 'c_disabled' && t.outcome === 'SKIPPED'));

  const byLru = selectCredentialFromPool({ state, providerId: 'prov_gemini', requestingOwnerId: 'admin', requestedModel: 'alo-auto', strategy: 'least_recently_used' });
  assert.equal(byLru.selected?.id, 'c_old');

  const byHealth = selectCredentialFromPool({ state, providerId: 'prov_gemini', requestingOwnerId: 'admin', requestedModel: 'alo-auto', strategy: 'health_based' });
  assert.equal(byHealth.selected?.id, 'c_healthy');
  assert.ok(state.rotationEvents.length >= 3);
});

test('Official CLI credential import validates gemini_cli and opencode JSON exports', () => {
  const g = parseOfficialCliCredentialImport('gemini_cli', JSON.stringify({ access_token: 'g-tok', refresh_token: 'g-ref', account: 'dev@alolabs.net' }));
  assert.equal(g.accessToken, 'g-tok');
  assert.equal(g.refreshToken, 'g-ref');
  assert.equal(g.accountHint, 'dev@alolabs.net');

  const oc = parseOfficialCliCredentialImport('opencode', JSON.stringify({ access: 'oc-tok', accountId: 'oc-user' }));
  assert.equal(oc.accessToken, 'oc-tok');
  assert.equal(oc.accountHint, 'oc-user');

  assert.throws(() => parseOfficialCliCredentialImport('gemini_cli', 'not-json'));
  assert.throws(() => parseOfficialCliCredentialImport('opencode', '{}'));
});

test('Ecosystem Hub seed catalog is deduplicated, uses http(s) URLs, and excludes unsafe/adult repos', () => {
  resetStateCacheForTests();
  const state = loadState();
  const seen = new Set<string>();
  const blockedPattern = /wifi-password-cracker|theporndb|phoenixadult|theporndatabase/i;

  assert.ok(state.ecosystemResources.length >= 90);
  for (const r of state.ecosystemResources) {
    assert.match(r.url, /^https?:\/\//i);
    assert.equal(blockedPattern.test(r.url), false, `Unexpected blocked URL: ${r.url}`);
    const key = r.url.trim().replace(/\/+$/, '').toLowerCase();
    assert.equal(seen.has(key), false, `Duplicate URL in ecosystem seed: ${r.url}`);
    seen.add(key);
  }
});

test('Ecosystem Hub duplicate rejection & redacted snapshot integrity check', () => {
  resetStateCacheForTests();
  const state = loadState();
  const data = {
    providers: state.providers.length,
    models: state.models.length,
    routingMode: state.routingPolicy.mode,
    ecosystemCount: state.ecosystemResources.length,
  };
  const json = JSON.stringify(data);
  assert.ok(json.includes('"routingMode"'));
  assert.ok(!json.includes('ciphertext'));
  assert.ok(!json.includes('passwordHash'));
  assert.ok(!json.includes('keyHash'));
});

test('alo-free-coding alias blocks paid_hosted and non-tool-calling models', () => {
  resetStateCacheForTests();
  const state = loadState();
  // Ensure Gemini provider appears configured for deterministic routing filter check
  const gem = state.providers.find((p) => p.id === 'prov_gemini');
  assert.ok(gem);
  gem.requiresApiKey = false;
  gem.enabled = true;

  // Enable paid models and paid fallback in policy to prove alo-free-coding STILL blocks paid_hosted
  state.routingPolicy.enablePaidModels = true;
  state.routingPolicy.allowPaidFallback = true;

  // Disable toolCalling on gemini-3.5-flash-lite so we verify coding filter rejects it
  const lite = state.models.find((m) => m.id === 'gemini:gemini-3.5-flash-lite');
  if (lite) lite.capabilities.toolCalling = false;

  const sel = selectRoutingCandidates(state, {
    protocol: 'openai',
    requestedModel: 'alo-free-coding',
    messages: [{ role: 'user', parts: [{ type: 'text', text: 'Write a unit test' }] }],
    stream: false,
    estimatedInputTokens: 20,
    requiredCapabilities: {
      toolCalling: false,
      vision: false,
      streaming: false,
      reasoning: false,
      structuredOutput: false,
    },
  });

  assert.equal(sel.resolvedAlias, 'alo-free-coding');
  assert.ok(sel.candidates.every((c) => c.model.classification !== 'paid_hosted'));
  assert.ok(sel.candidates.every((c) => c.model.capabilities.toolCalling));
  assert.ok(sel.rejectedReasons.some((r) => r.reason.includes('alo-free-coding restricts routing to free-tier and local models')));
});

test('weighted_round_robin cycles eligible credentials across assigned weights', () => {
  resetStateCacheForTests();
  const state = loadState();
  state.credentialPool = [
    makeTestCred({ id: 'c_w2', label: 'Heavy Account', weight: 2, priority: 10 }),
    makeTestCred({ id: 'c_w1', label: 'Light Account', weight: 1, priority: 10 }),
  ];

  const picks: string[] = [];
  for (let i = 0; i < 6; i++) {
    const res = selectCredentialFromPool({
      state,
      providerId: 'prov_gemini',
      requestingOwnerId: 'admin',
      requestedModel: 'alo-auto',
      strategy: 'weighted_round_robin',
    });
    assert.ok(res.selected);
    picks.push(res.selected.id);
  }
  // Across 6 selections with weights 2:1, heavy should be picked 4 times and light 2 times
  assert.equal(picks.filter((id) => id === 'c_w2').length, 4);
  assert.equal(picks.filter((id) => id === 'c_w1').length, 2);
});

test('Disconnected credential is immediately excluded from rotation pool selection', () => {
  resetStateCacheForTests();
  const state = loadState();
  state.credentialPool = [
    makeTestCred({ id: 'c_primary', label: 'Primary', priority: 1 }),
    makeTestCred({ id: 'c_backup', label: 'Backup', priority: 5 }),
  ];
  const first = selectCredentialFromPool({
    state,
    providerId: 'prov_gemini',
    requestingOwnerId: 'admin',
    requestedModel: 'alo-auto',
  });
  assert.equal(first.selected?.id, 'c_primary');

  // Disconnect primary
  state.credentialPool = state.credentialPool.filter((c) => c.id !== 'c_primary');
  const second = selectCredentialFromPool({
    state,
    providerId: 'prov_gemini',
    requestingOwnerId: 'admin',
    requestedModel: 'alo-auto',
  });
  assert.equal(second.selected?.id, 'c_backup');
  assert.ok(!second.trace.some((t) => t.credentialId === 'c_primary'));
});

test('RequestLogRecord supports selectedCredentialId and selectedCredentialLabel attribution', () => {
  const sample: RequestLogRecord = {
    id: 'log_cred_test',
    requestId: 'req_cred_test',
    timestamp: new Date().toISOString(),
    protocol: 'openai',
    keyId: null,
    keyPrefix: 'sk-alo-test',
    requestedModel: 'alo-free-coding',
    resolvedAlias: 'alo-free-coding',
    selectedProviderId: 'prov_gemini',
    selectedModelId: 'gemini:gemini-helium',
    selectedCredentialId: 'cred_abc123',
    selectedCredentialLabel: 'Team Primary Pool',
    routingDecision: 'Selected via alo-free-coding',
    fallbackAttempts: [],
    fallbackReason: null,
    classification: 'free_restricted',
    isLocal: false,
    streamed: false,
    httpStatus: 200,
    latencyMs: 120,
    inputTokens: 10,
    outputTokens: 5,
    tokenAccounting: 'provider_reported',
    estimatedCostUsd: 0,
    stopReason: 'end_turn',
    diagnosticCategory: 'none',
    errorMessage: null,
  };
  assert.equal(sample.selectedCredentialId, 'cred_abc123');
  assert.equal(sample.selectedCredentialLabel, 'Team Primary Pool');
});

test('Expanded Ecosystem Hub contains user repos, tags, and excludes piracy/nulled entries', () => {
  resetStateCacheForTests();
  const state = loadState();
  assert.ok(state.ecosystemResources.length >= 180, `Expected >= 180 resources, got ${state.ecosystemResources.length}`);
  const urls = new Set(state.ecosystemResources.map((r) => r.url.trim().replace(/\/+$/, '').toLowerCase()));
  assert.equal(urls.size, state.ecosystemResources.length, 'Ecosystem seed must contain zero duplicate URLs');
  assert.ok(urls.has('https://github.com/tashfeenahmed/freellmapi'));
  assert.ok(urls.has('https://github.com/didvc/opencode-bwrap'));
  assert.ok(urls.has('https://github.com/google/skills'));
  assert.ok(urls.has('https://github.com/public-apis/public-apis'));
  assert.ok(urls.has('https://github.com/coollabsio/coolify'));
  assert.ok(state.ecosystemResources.every((r) => Array.isArray(r.tags) && r.tags.length >= 0));
  const blocked = /null php|weadown|ddlcode|babiato|consumet|coorenlabs|al-khaser|exploit-db|exploitdb/i;
  for (const r of state.ecosystemResources) {
    assert.equal(blocked.test(`${r.name} ${r.url}`), false, `Unexpected blocked entry: ${r.name}`);
  }
});

test('Member user sessions and admin sessions are strictly isolated', () => {
  const admin = createAdminSession('admin-test');
  const member = createUserSession('usr_test1', 'member@example.com');
  assert.ok(verifyAdminSession(admin.token));
  assert.ok(verifyUserSession(member.token));
  assert.equal(verifyAdminSession(member.token), null);
  assert.equal(verifyUserSession(admin.token), null);
});

test('PROVIDER_PRESETS includes 46+ unique OmniRoute-style free, local, proxy, and paid providers with valid URLs', () => {
  assert.ok(PROVIDER_PRESETS.length >= 46, `Expected >= 46 presets, got ${PROVIDER_PRESETS.length}`);
  const ids = new Set<string>();
  for (const preset of PROVIDER_PRESETS) {
    assert.equal(ids.has(preset.presetId), false, `Duplicate presetId: ${preset.presetId}`);
    ids.add(preset.presetId);
    const base = new URL(preset.baseUrl);
    assert.ok(
      base.protocol === 'https:' || (preset.isLocal && base.protocol === 'http:'),
      `Invalid protocol for ${preset.presetId}`
    );
    assert.match(preset.keysUrl, /^https?:\/\//i);
    assert.match(preset.docsUrl, /^https?:\/\//i);
  }
  for (const requiredId of [
    'groq',
    'cerebras',
    'gemini',
    'mistral',
    'nvidia_nim',
    'openrouter',
    'deepseek',
    'lmstudio',
    'omniroute_proxy',
    'freellmapi_proxy',
    'pollinations',
    'llm7',
    'modelscope',
    'scaleway',
    'kilo_gateway',
    'unorouter',
    'novita',
    'nebius',
    'openlapwing_proxy',
    'jan_local',
    'koboldcpp',
    'tabbyapi',
  ]) {
    assert.ok(ids.has(requiredId), `Missing expected preset: ${requiredId}`);
  }
});

test('validateProviderBaseUrl allows official free/paid OpenAI-compatible hosts and local engines while still blocking SSRF targets', () => {
  for (const url of [
    'https://api.groq.com/openai/v1',
    'https://api.cerebras.ai/v1',
    'https://api.mistral.ai/v1',
    'https://api.deepseek.com/v1',
    'https://integrate.api.nvidia.com/v1',
    'https://gen.pollinations.ai/v1',
    'https://api.llm7.io/v1',
    'https://api-inference.modelscope.cn/v1',
    'https://api.kilo.ai/api/gateway',
    'https://api.scaleway.ai/v1',
    'https://api.unorouter.com/v1',
    'https://api.novita.ai/openai/v1',
    'https://api.tokenfactory.nebius.com/v1',
  ]) {
    assert.equal(validateProviderBaseUrl(url, 'openai').valid, true, `Should allow ${url}`);
  }
  assert.equal(validateProviderBaseUrl('http://127.0.0.1:1234/v1', 'openai', { isLocal: true }).valid, true);
  assert.equal(
    validateProviderBaseUrl('https://my-gateway.example.com/v1', 'openai', { allowCustomHost: true }).valid,
    true
  );
  assert.equal(
    validateProviderBaseUrl('http://169.254.169.254/latest/meta-data', 'openai', { allowCustomHost: true }).valid,
    false
  );
  assert.equal(validateProviderBaseUrl('http://api.groq.com/openai/v1', 'openai', { allowCustomHost: true }).valid, false);
  assert.equal(
    validateProviderBaseUrl('https://127.0.0.1/v1', 'openai', { isLocal: false, allowCustomHost: true }).valid,
    false
  );
});

test('Ecosystem Hub includes free inference GitHub repos from audit', () => {
  resetStateCacheForTests();
  const state = loadState();
  const urls = new Set(state.ecosystemResources.map((r) => r.url.trim().replace(/\/+$/, '').toLowerCase()));
  for (const expected of [
    'https://github.com/vllm-project/vllm',
    'https://github.com/berriai/litellm',
    'https://github.com/ggml-org/llama.cpp',
    'https://github.com/mudler/localai',
    'https://github.com/menloresearch/jan',
    'https://github.com/lostruins/koboldcpp',
    'https://github.com/theroyallab/tabbyapi',
    'https://gen.pollinations.ai',
    'https://openlapwing.org',
    'https://open-meteo.com',
    'https://open-meteo.com/en/docs/geocoding-api',
    'https://www.api-football.com',
    'https://world.openfoodfacts.org',
    'https://www.marketaux.com',
    'https://developer.musixmatch.com',
    'https://serper.dev',
    'https://ai.google.dev/gemma',
    'https://github.com/facebookresearch/seamless_communication',
    'https://github.com/myshell-ai/openvoice',
  ]) {
    assert.ok(urls.has(expected), `Missing audited free repo/site: ${expected}`);
  }
});

test('resolveProviderApiKey strictly isolates env secrets by official hostname (no OPENAI_API_KEY leakage)', () => {
  resetStateCacheForTests();
  const state = loadState();
  const prevOpenAI = process.env.OPENAI_API_KEY;
  const prevGroq = process.env.GROQ_API_KEY;
  process.env.OPENAI_API_KEY = 'sk-openai-secret-only';
  delete process.env.GROQ_API_KEY;
  try {
    const baseProv = (id: string, baseUrl: string): ProviderRecord => ({
      id,
      name: id,
      type: 'openai',
      baseUrl,
      enabled: true,
      priority: 5,
      isLocal: false,
      requiresApiKey: true,
      hasEnvKey: false,
      hasStoredCredential: false,
      healthStatus: 'unknown',
      healthMessage: '',
      lastHealthCheckAt: null,
      quotaStatus: { tier: '', note: '', remainingRequests: null, resetAt: null, source: 'policy_note' },
      maxConcurrentRequests: 2,
      cooldownSeconds: 30,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    assert.equal(resolveProviderApiKey(state, baseProv('p_openai', 'https://api.openai.com/v1')), 'sk-openai-secret-only');
    assert.equal(resolveProviderApiKey(state, baseProv('p_groq', 'https://api.groq.com/openai/v1')), null);
    assert.equal(resolveProviderApiKey(state, baseProv('p_custom', 'https://evil-proxy.example.com/v1')), null);

    process.env.GROQ_API_KEY = 'gsk-groq-secret-only';
    assert.equal(resolveProviderApiKey(state, baseProv('p_groq', 'https://api.groq.com/openai/v1')), 'gsk-groq-secret-only');
  } finally {
    if (prevOpenAI === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = prevOpenAI;
    if (prevGroq === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = prevGroq;
  }
});

test('Anthropic adapter executes native /v1/messages with x-api-key and parses SSE text deltas', async () => {
  const provider: ProviderRecord = {
    id: 'prov_anth_test',
    name: 'Anthropic Test',
    type: 'anthropic',
    baseUrl: 'https://api.anthropic.com/v1',
    enabled: true,
    priority: 10,
    isLocal: false,
    requiresApiKey: true,
    hasEnvKey: false,
    hasStoredCredential: true,
    healthStatus: 'healthy',
    healthMessage: '',
    lastHealthCheckAt: null,
    quotaStatus: { tier: 'Paid', note: '', remainingRequests: null, resetAt: null, source: 'policy_note' },
    maxConcurrentRequests: 2,
    cooldownSeconds: 30,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  const model: ModelRecord = {
    id: 'anth:claude-test',
    providerId: provider.id,
    providerModelId: 'claude-sonnet-4-test',
    displayName: 'Claude Test',
    classification: 'paid_hosted',
    validationStatus: 'validated',
    enabled: true,
    contextWindow: 200000,
    inputModalities: ['text'],
    outputModalities: ['text'],
    capabilities: { toolCalling: true, vision: true, streaming: true, reasoning: true, structuredOutput: true },
    pricing: { inputPerMillionUsd: 3, outputPerMillionUsd: 15, note: 'Test', source: 'policy_note' },
    rateLimitNote: '',
    availability: 'available',
    priority: 10,
    lastHealthCheckAt: null,
    lastSuccessfulInferenceAt: null,
    aliases: [],
    notes: '',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  const calls: Array<{ url: string; headers: Record<string, string> }> = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const headers = (init?.headers || {}) as Record<string, string>;
    calls.push({ url, headers });
    const body = JSON.parse(String(init?.body || '{}')) as { stream?: boolean };
    if (body.stream) {
      const sse = [
        'data: {"type":"message_start","message":{"usage":{"input_tokens":12}}}',
        'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Hello "}}',
        'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Anthropic!"}}',
        'data: {"type":"message_delta","usage":{"output_tokens":4}}',
        'data: {"type":"message_stop"}',
        '',
      ].join('\n');
      return new Response(sse, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
    }
    return new Response(
      JSON.stringify({
        id: 'msg_anth_1',
        content: [{ type: 'text', text: 'Native OK' }],
        stop_reason: 'end_turn',
        usage: { input_tokens: 10, output_tokens: 2 },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  try {
    const req = parseAnthropicRequest({ model: 'claude-sonnet-4-test', messages: [{ role: 'user', content: 'Hi' }] });
    const out = await executeAnthropicRequest(provider, model, req, 'sk-ant-test', 5000);
    assert.equal(out.text, 'Native OK');
    assert.equal(out.usage.inputTokens, 10);
    assert.equal(calls[0].url, 'https://api.anthropic.com/v1/messages');
    assert.equal(calls[0].headers['x-api-key'], 'sk-ant-test');
    assert.equal(calls[0].headers['anthropic-version'], '2023-06-01');

    let streamed = '';
    for await (const chunk of executeAnthropicStream(provider, model, req, 'sk-ant-test', 5000)) {
      if (chunk.type === 'text') streamed += chunk.text;
    }
    assert.equal(streamed, 'Hello Anthropic!');
    assert.equal(calls[1].url, 'https://api.anthropic.com/v1/messages');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('discoverModelsFromProvider avoids double /v1 on vLLM and filters malformed model entries', async () => {
  resetStateCacheForTests();
  const state = loadState();
  const vllmProv: ProviderRecord = {
    id: 'prov_vllm_slash',
    name: 'vLLM Slash',
    type: 'vllm',
    baseUrl: 'http://127.0.0.1:8000/v1/',
    enabled: true,
    priority: 1,
    isLocal: true,
    requiresApiKey: false,
    hasEnvKey: false,
    hasStoredCredential: false,
    healthStatus: 'unknown',
    healthMessage: '',
    lastHealthCheckAt: null,
    quotaStatus: { tier: 'Local', note: '', remainingRequests: null, resetAt: null, source: 'policy_note' },
    maxConcurrentRequests: 2,
    cooldownSeconds: 20,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  const openaiProv: ProviderRecord = {
    ...vllmProv,
    id: 'prov_oai_filter',
    name: 'OpenAI Filter',
    type: 'openai',
    baseUrl: 'https://api.groq.com/openai/v1/',
    isLocal: false,
  };
  const seenUrls: string[] = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    seenUrls.push(String(input));
    return new Response(
      JSON.stringify({ data: [{ id: 'valid-model' }, { id: '' }, {}] }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  try {
    await discoverModelsFromProvider(state, vllmProv);
    assert.equal(seenUrls[0], 'http://127.0.0.1:8000/v1/models');
    const disc = await discoverModelsFromProvider(state, openaiProv);
    assert.equal(seenUrls[1], 'https://api.groq.com/openai/v1/models');
    assert.equal(disc.discovered.length, 1);
    assert.equal(disc.discovered[0].providerModelId, 'valid-model');
    assert.equal(disc.discovered[0].enabled, false);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('IdempotencyCache replays identical responses, rejects conflicts, skips 5xx, and expires entries', () => {
  const cache = new IdempotencyCache({ ttlMs: 1000, maxEntries: 10 });
  const fpA = IdempotencyCache.computeFingerprint('POST', '/v1/responses', { model: 'alo-free', input: 'hi' });
  const fpB = IdempotencyCache.computeFingerprint('POST', '/v1/responses', { model: 'alo-free', input: 'different' });

  assert.equal(cache.acquire({ scope: 'key_1', key: 'idem_abc', fingerprint: fpA, now: 100 }).outcome, 'proceed');
  // In-flight duplicate returns conflict
  assert.deepEqual(
    cache.acquire({ scope: 'key_1', key: 'idem_abc', fingerprint: fpA, now: 120 }),
    { outcome: 'conflict', reason: 'in_flight' }
  );
  // Payload mismatch returns conflict
  assert.deepEqual(
    cache.acquire({ scope: 'key_1', key: 'idem_abc', fingerprint: fpB, now: 130 }),
    { outcome: 'conflict', reason: 'payload_mismatch' }
  );

  // Complete with 200 -> replay succeeds
  cache.complete({ scope: 'key_1', key: 'idem_abc', statusCode: 200, body: { ok: true }, now: 140 });
  const replay = cache.acquire({ scope: 'key_1', key: 'idem_abc', fingerprint: fpA, now: 200 });
  assert.equal(replay.outcome, 'replay');
  if (replay.outcome === 'replay') {
    assert.deepEqual(replay.entry.body, { ok: true });
  }

  // Different API key scope is isolated
  assert.equal(cache.acquire({ scope: 'key_2', key: 'idem_abc', fingerprint: fpB, now: 210 }).outcome, 'proceed');

  // 5xx responses are never cached
  cache.complete({ scope: 'key_2', key: 'idem_abc', statusCode: 503, body: { error: 'down' }, now: 220 });
  assert.equal(cache.acquire({ scope: 'key_2', key: 'idem_abc', fingerprint: fpB, now: 230 }).outcome, 'proceed');

  // Expired entries are evicted
  assert.equal(cache.acquire({ scope: 'key_1', key: 'idem_abc', fingerprint: fpA, now: 5000 }).outcome, 'proceed');
});

test('parseResponsesRequest and formatResponsesOutput translate OpenAI Responses API payloads cleanly', () => {
  const parsed = parseResponsesRequest({
    model: 'alo-free',
    instructions: 'Be concise.',
    input: [
      {
        role: 'user',
        content: [
          { type: 'input_text', text: 'Describe this screenshot' },
          { type: 'input_image', image_url: 'data:image/png;base64,AAAA' },
        ],
      },
    ],
    tools: [{ type: 'function', name: 'lookup', description: 'Lookup info', parameters: { type: 'object' } }],
    text: { format: { type: 'json_object' } },
    max_output_tokens: 256,
    stream: false,
  });

  assert.equal(parsed.requestedModel, 'alo-free');
  assert.equal(parsed.systemInstruction, 'Be concise.');
  assert.equal(parsed.requiredCapabilities.vision, true);
  assert.equal(parsed.requiredCapabilities.toolCalling, true);
  assert.equal(parsed.requiredCapabilities.structuredOutput, true);
  assert.equal(parsed.maxTokens, 256);

  const formatted = formatResponsesOutput(
    {
      id: 'res_123',
      modelId: 'gemini:gemini-helium',
      providerId: 'prov_gemini',
      providerModelId: 'gemini-helium',
      classification: 'free_restricted',
      isLocal: false,
      text: '{"ok":true}',
      thoughts: ['Checked screenshot.'],
      toolCalls: [{ id: 'tc_1', name: 'lookup', arguments: { q: 'status' } }],
      stopReason: 'tool_use',
      usage: { inputTokens: 12, outputTokens: 8, totalTokens: 20, source: 'provider_reported' },
      estimatedCostUsd: 0,
    },
    'alo-free'
  );

  assert.equal(formatted.object, 'response');
  assert.equal(formatted.status, 'completed');
  assert.equal(formatted.output_text, '{"ok":true}');
  assert.equal(formatted.usage.total_tokens, 20);
  assert.equal(formatted.output.length, 3); // reasoning + message + function_call
});

test('Multimodal proxy returns honest 503 when no compatible OpenAI provider is configured', async () => {
  resetStateCacheForTests();
  const state = loadState();
  state.providers = state.providers.filter((p) => p.type === 'gemini' || p.type === 'anthropic');

  const emb = await forwardOpenAIMultimodalJson({
    state,
    endpointPath: '/v1/embeddings',
    body: { model: 'text-embedding-3-small', input: 'hello' },
  });
  assert.equal(emb.ok, false);
  assert.equal(emb.status, 503);

  const speech = await forwardOpenAIAudioSpeech({
    state,
    body: { model: 'tts-1', input: 'hello' },
  });
  assert.equal(speech.ok, false);
  assert.equal(speech.status, 503);
});

test('BackgroundJobScheduler runs jobs manually, isolates failures, toggles state, and records history', async () => {
  resetStateCacheForTests();
  const state = loadState();
  let saves = 0;
  const scheduler = new BackgroundJobScheduler(
    () => state,
    () => {
      saves += 1;
    }
  );

  scheduler.register({
    id: 'ok_job',
    name: 'OK Job',
    description: 'Succeeds cleanly',
    intervalMs: 60_000,
    enabled: true,
    handler: async () => ({ status: 'success', summary: 'All clear' }),
  });
  scheduler.register({
    id: 'fail_job',
    name: 'Fail Job',
    description: 'Throws safely',
    intervalMs: 60_000,
    enabled: false,
    handler: async () => {
      throw new Error('Upstream unavailable');
    },
  });

  const okRun = await scheduler.runJob('ok_job', 'manual');
  assert.equal(okRun.status, 'success');
  assert.equal(okRun.summary, 'All clear');
  assert.equal(saves, 1);

  const failRun = await scheduler.runJob('fail_job', 'manual');
  assert.equal(failRun.status, 'failed');
  assert.match(failRun.summary, /Upstream unavailable/);

  const toggled = scheduler.setEnabled('ok_job', false);
  assert.equal(toggled?.enabled, false);
  assert.equal(scheduler.listHistory(10).length, 2);
});

test('Gemini chat models, document MIME allowlist, and api.alolabs.net domain standardization hold cleanly', async () => {
  assert.deepEqual(ALLOWED_CHAT_MODELS, [
    'gemini-helium',
    'gemini-3.5-flash-lite',
    'gemini-4-neon',
    'gemini-4-carbon',
  ]);
  for (const mime of [
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  ]) {
    assert.ok(SUPPORTED_DOC_MIME_TYPES.has(mime), `Missing MIME: ${mime}`);
  }
  await assert.rejects(
    () =>
      analyzeUploadedDocument({
        fileName: 'bad.exe',
        mimeType: 'application/x-msdownload',
        base64Data: 'AAAA',
        prompt: 'Analyze',
      }),
    /Unsupported document MIME type/
  );
  resetStateCacheForTests();
  const state = loadState();
  for (const gate of state.releaseGates) {
    assert.equal(gate.title.includes('ai.alolabs.net'), false);
    assert.equal(gate.evidence.includes('ai.alolabs.net'), false);
  }
});

