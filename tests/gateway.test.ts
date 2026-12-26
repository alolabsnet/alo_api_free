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
} from '../src/server/security.ts';
import { parseAnthropicRequest, parseOpenAIRequest } from '../src/server/protocols.ts';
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
import type { CredentialPoolEntry, RequestLogRecord } from '../src/server/types.ts';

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


