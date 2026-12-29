import fs from "fs";
import path from "path";
import crypto from "crypto";
import { AsyncLocalStorage } from "async_hooks";
import {
  AccountAuthType,
  AccountHealthStatus,
  AccountRotationStrategy,
  AdminAuditLogEntry,
  AloApiKey,
  AloKeyScope,
  ConfirmedProviderQuota,
  FreeEndpointHealth,
  GatewayStateSnapshot,
  HealthAction,
  ProviderAccount,
  ProxyPoolNode,
  QuotaLedgerEntry,
  QuotaSummary,
  RotationEventRecord,
  RotationReasonCode,
  RotationStateView,
  RotationSweepSummary,
  SmartCombo,
  TunnelBridgeConfig,
  VideoJobRecord
} from "../../types";
import { findProviderSpec, getProviderRegistry } from "./providerRegistry";
import { classifyUpstreamOutcome, computeTrustScore, evaluateAccountHealth } from "./rotationPolicy";
import { accountGuardFlags } from "./accountGuard";
import { peekAccountRateLimitShared, peekReservedTokensShared } from "./accountGuardShared";
import { acquireFileLock } from "../storage/fileLock";

export const CANONICAL_ALO_BASE_URL = "https://api.alolabs.net/v1";

interface StoredKeyRecord extends AloApiKey {
  keyHash: string;
}

interface StoredAccountRecord extends ProviderAccount {
  encryptedSecret?: string;
}

interface RotationStoreSection {
  events: RotationEventRecord[];
  endpointHealth: Record<string, FreeEndpointHealth>;
  lastSweepAt?: string;
  lastSweepSummary?: RotationSweepSummary;
}

interface GatewayStoreFile {
  version: number;
  keys: StoredKeyRecord[];
  accounts: StoredAccountRecord[];
  combos: SmartCombo[];
  proxies: ProxyPoolNode[];
  tunnel: TunnelBridgeConfig;
  ledger: QuotaLedgerEntry[];
  auditLogs: AdminAuditLogEntry[];
  videoJobs: VideoJobRecord[];
  rotation: RotationStoreSection;
}

const MAX_ROTATION_EVENTS = 200;
const MAX_ENDPOINT_HEALTH = 100;

function defaultRotationSection(): RotationStoreSection {
  return { events: [], endpointHealth: {} };
}

const STORE_PATH = (): string => path.join(getGatewayDataDir(), "alo_gateway_store.json");
const MASTER_KEY_PATH = (): string => path.join(getGatewayDataDir(), ".alo_gateway_master.key");

const roundRobinCursor = new Map<string, number>();
const weightedRotationCursor = new Map<string, number>();

/** Memoized master key: decided once per process so it cannot change mid-run. */
let encryptionKeyCache: Buffer | null = null;

/**
 * Resolves the gateway data directory.
 * `ALO_GATEWAY_DATA_DIR` lets deployments place the encrypted store and master
 * key outside the repo (recommended), and lets tests run fully isolated.
 */
export function getGatewayDataDir(): string {
  const configured = process.env.ALO_GATEWAY_DATA_DIR?.trim();
  return configured ? path.resolve(configured) : path.join(process.cwd(), "tmp");
}

function ensureTmpDir() {
  const dir = getGatewayDataDir();
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
}

export { redactSecretsInText } from "../security/redact";
import { redactSecretsInText } from "../security/redact";

function getMasterKeyBuffer(): Buffer {
  ensureTmpDir();
  const envSecret = process.env.ALO_GATEWAY_SECRET;
  const keyFileExists = fs.existsSync(MASTER_KEY_PATH());
  if (envSecret && envSecret.trim().length >= 16) {
    const derived = crypto.createHash("sha256").update(envSecret.trim()).digest();
    if (keyFileExists && !encryptionKeyCache) {
      // Migration safety: the store previously used the key FILE. If
      // ALO_GATEWAY_SECRET is introduced later, switching keys would make every
      // stored provider credential undecryptable. Prefer the existing key file
      // so the running deployment keeps working, and warn loudly so an operator
      // performs a deliberate re-encryption instead of a silent outage.
      console.warn(
        "[gatewayStore] ALO_GATEWAY_SECRET is set but a master key file already exists. " +
          "Continuing to use the file key to keep stored credentials readable. " +
          "To migrate, rotate credentials explicitly (see docs/OPERATIONS.md)."
      );
    } else {
      return (encryptionKeyCache = derived);
    }
  }
  if (keyFileExists) {
    try {
      const hex = fs.readFileSync(MASTER_KEY_PATH(), "utf-8").trim();
      if (hex.length === 64) {
        return (encryptionKeyCache = Buffer.from(hex, "hex"));
      }
    } catch {}
  }
  const fresh = crypto.randomBytes(32);
  try {
    fs.writeFileSync(MASTER_KEY_PATH(), fresh.toString("hex"), { mode: 0o600 });
  } catch (err) {
    console.warn("[gatewayStore] Could not write master key file:", err);
  }
  return (encryptionKeyCache = fresh);
}

export function encryptSecret(plaintext: string): string {
  if (!plaintext) return "";
  const key = getMasterKeyBuffer();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString("hex")}:${tag.toString("hex")}:${encrypted.toString("hex")}`;
}

export function decryptSecret(payload?: string): string {
  if (!payload || !payload.includes(":")) return "";
  const parts = payload.split(":");
  if (parts.length !== 3) return "";
  try {
    const key = getMasterKeyBuffer();
    const iv = Buffer.from(parts[0], "hex");
    const tag = Buffer.from(parts[1], "hex");
    const ciphertext = Buffer.from(parts[2], "hex");
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
  } catch {
    return "";
  }
}

export function hashAloKey(rawKey: string): string {
  return crypto.createHash("sha256").update(rawKey.trim()).digest("hex");
}

function maskKey(raw: string): string {
  const clean = raw.trim();
  if (!clean) return "keyless";
  if (clean.length <= 8) return "••••" + clean.slice(-2);
  return `${clean.slice(0, 7)}...${clean.slice(-4)}`;
}

function getDefaultCombos(): SmartCombo[] {
  const now = new Date().toISOString();
  return [
    // 9 Stable ALO Aliases (Central Model Routing)
    {
      id: "alo-auto",
      name: "ALO Auto Intelligent Router",
      description:
        "Primary stable alias routing general workloads across authorized free & commercial providers with automatic health-aware failover.",
      serviceKind: "chat",
      strategy: "priority_failover",
      compression: "rtk",
      loopGuard: true,
      allowPaidFallback: true,
      isBuiltIn: true,
      isStableAlias: true,
      isActive: true,
      requestsCount: 0,
      createdAt: now,
      targets: [
        { provider: "google", model: "gemini-2.0-flash-lite", tier: "free" },
        { provider: "google", model: "gemini-2.0-flash", tier: "free" },
        { provider: "groq", model: "llama-3.3-70b-versatile", tier: "free" },
        { provider: "openrouter", model: "openrouter/free", tier: "free" },
        { provider: "openai", model: "gpt-4o-mini", tier: "paid" }
      ]
    },
    {
      id: "alo-free",
      name: "ALO Free-Only Cascade",
      description:
        "Strict $0-cost alias that never triggers paid providers; cascades across authorized free tiers.",
      serviceKind: "chat",
      strategy: "priority_failover",
      compression: "stacked",
      loopGuard: true,
      allowPaidFallback: false,
      isBuiltIn: true,
      isStableAlias: true,
      isActive: true,
      requestsCount: 0,
      createdAt: now,
      targets: [
        { provider: "groq", model: "llama-3.3-70b-versatile", tier: "free" },
        { provider: "openrouter", model: "openrouter/free", tier: "free" },
        { provider: "google", model: "gemini-2.0-flash-lite", tier: "free" },
        { provider: "nvidia", model: "meta/llama-3.1-405b-instruct", tier: "free" }
      ]
    },
    {
      id: "alo-coding",
      name: "ALO Coding & IDE Agent Alias",
      description: "Optimized for Claude Code, Cursor, Codex, and OpenCode with RTK token compaction.",
      serviceKind: "chat",
      strategy: "priority_failover",
      compression: "rtk",
      loopGuard: true,
      allowPaidFallback: true,
      isBuiltIn: true,
      isStableAlias: true,
      isActive: true,
      requestsCount: 0,
      createdAt: now,
      targets: [
        { provider: "openrouter", model: "qwen/qwen-2.5-coder-32b-instruct:free", tier: "free" },
        { provider: "groq", model: "llama-3.3-70b-versatile", tier: "free" },
        { provider: "google", model: "gemini-2.0-flash", tier: "free" },
        { provider: "anthropic", model: "claude-3-7-sonnet-20250219", tier: "paid" }
      ]
    },
    {
      id: "alo-reasoning",
      name: "ALO Deep Reasoning Alias",
      description:
        "Routes analytical, math, and architecture workloads to DeepSeek R1, Gemini Neon, or Claude Sonnet.",
      serviceKind: "chat",
      strategy: "priority_failover",
      compression: "off",
      loopGuard: true,
      allowPaidFallback: true,
      isBuiltIn: true,
      isStableAlias: true,
      isActive: true,
      requestsCount: 0,
      createdAt: now,
      targets: [
        { provider: "openrouter", model: "deepseek/deepseek-r1:free", tier: "free" },
        { provider: "nvidia", model: "deepseek-ai/deepseek-r1", tier: "free" },
        { provider: "google", model: "gemini-2.5-pro", tier: "paid" },
        { provider: "deepseek", model: "deepseek-reasoner", tier: "paid" }
      ]
    },
    {
      id: "alo-fast",
      name: "ALO Ultra-Fast Low Latency Alias",
      description: "Low-latency routing via Groq LPU, Gemini Flash Lite, and Caveman compression.",
      serviceKind: "chat",
      strategy: "round_robin",
      compression: "caveman_lite",
      loopGuard: true,
      allowPaidFallback: false,
      isBuiltIn: true,
      isStableAlias: true,
      isActive: true,
      requestsCount: 0,
      createdAt: now,
      targets: [
        { provider: "groq", model: "llama-3.1-8b-instant", tier: "free" },
        { provider: "google", model: "gemini-2.0-flash-lite", tier: "free" },
        { provider: "cerebras", model: "llama-3.3-70b", tier: "free" }
      ]
    },
    {
      id: "alo-image",
      name: "ALO Image Generation Alias",
      description: "Routes /v1/images/generations through Gemini Image Synthesis or OpenAI Images.",
      serviceKind: "image",
      strategy: "priority_failover",
      compression: "off",
      loopGuard: false,
      allowPaidFallback: true,
      isBuiltIn: true,
      isStableAlias: true,
      isActive: true,
      requestsCount: 0,
      createdAt: now,
      targets: [
        { provider: "google", model: "imagen-3.0-generate-002", tier: "free" },
        { provider: "openai", model: "gpt-image-1", tier: "paid" }
      ]
    },
    {
      id: "alo-video",
      name: "ALO Video Generation Alias",
      description:
        "Routes /v1/videos/generations async jobs to authorized Gemini Veo or compatible video provider.",
      serviceKind: "video",
      strategy: "priority_failover",
      compression: "off",
      loopGuard: false,
      allowPaidFallback: true,
      isBuiltIn: true,
      isStableAlias: true,
      isActive: true,
      requestsCount: 0,
      createdAt: now,
      targets: [{ provider: "google", model: "veo-2.0-generate-001", tier: "paid" }]
    },
    {
      id: "alo-audio",
      name: "ALO Audio TTS / STT Alias",
      description:
        "Routes /v1/audio/speech and /v1/audio/transcriptions across OpenAI, Groq Whisper, and ElevenLabs.",
      serviceKind: "tts",
      strategy: "priority_failover",
      compression: "off",
      loopGuard: false,
      allowPaidFallback: true,
      isBuiltIn: true,
      isStableAlias: true,
      isActive: true,
      requestsCount: 0,
      createdAt: now,
      targets: [
        { provider: "groq", model: "whisper-large-v3-turbo", tier: "free" },
        { provider: "openai", model: "tts-1", tier: "paid" },
        { provider: "elevenlabs", model: "eleven_multilingual_v2", tier: "free" }
      ]
    },
    {
      id: "alo-local",
      name: "ALO Local GPU / Self-Hosted Alias",
      description:
        "Routes strictly to self-hosted Ollama, vLLM, or LM Studio endpoints with zero external cloud calls.",
      serviceKind: "chat",
      strategy: "priority_failover",
      compression: "off",
      loopGuard: true,
      allowPaidFallback: false,
      isBuiltIn: true,
      isStableAlias: true,
      isActive: true,
      requestsCount: 0,
      createdAt: now,
      targets: [
        { provider: "ollama", model: "qwen2.5-coder:14b", tier: "free" },
        { provider: "vllm", model: "Qwen/Qwen2.5-Coder-32B-Instruct", tier: "free" },
        { provider: "lmstudio", model: "local-model", tier: "free" }
      ]
    },

    // Backward-compatible legacy alo/* Smart Combos
    {
      id: "alo/coding-free-cascade",
      name: "Coding Free Cascade",
      description:
        "4-tier free coding pipeline across OpenRouter Free, Groq Llama 3.3, Qwen Coder & optional DeepSeek/Claude fallback.",
      serviceKind: "chat",
      strategy: "priority_failover",
      compression: "rtk",
      loopGuard: true,
      allowPaidFallback: true,
      isBuiltIn: true,
      isActive: true,
      requestsCount: 0,
      createdAt: now,
      targets: [
        { provider: "groq", model: "llama-3.3-70b-versatile", tier: "free" },
        { provider: "openrouter", model: "qwen/qwen-2.5-coder-32b-instruct:free", tier: "free" },
        { provider: "openrouter", model: "openrouter/free", tier: "free" },
        { provider: "google", model: "gemini-2.0-flash", tier: "free" },
        { provider: "deepseek", model: "deepseek-chat", tier: "paid" }
      ]
    },
    {
      id: "alo/reasoning-pro",
      name: "Deep Reasoning & Math",
      description:
        "Routes reasoning prompts through DeepSeek R1 Free, NVIDIA NIM, Gemini Neon & Claude Sonnet.",
      serviceKind: "chat",
      strategy: "priority_failover",
      compression: "off",
      loopGuard: true,
      allowPaidFallback: true,
      isBuiltIn: true,
      isActive: true,
      requestsCount: 0,
      createdAt: now,
      targets: [
        { provider: "openrouter", model: "deepseek/deepseek-r1:free", tier: "free" },
        { provider: "nvidia", model: "deepseek-ai/deepseek-r1", tier: "free" },
        { provider: "google", model: "gemini-2.5-pro", tier: "paid" },
        { provider: "anthropic", model: "claude-3-7-sonnet-20250219", tier: "paid" }
      ]
    },
    {
      id: "alo/ultra-fast",
      name: "Ultra-Fast Caveman Router",
      description:
        "Low-latency Caveman-compressed routing for CLI agents, summaries, and high-frequency automations.",
      serviceKind: "chat",
      strategy: "round_robin",
      compression: "stacked",
      loopGuard: true,
      allowPaidFallback: false,
      isBuiltIn: true,
      isActive: true,
      requestsCount: 0,
      createdAt: now,
      targets: [
        { provider: "groq", model: "llama-3.1-8b-instant", tier: "free" },
        { provider: "google", model: "gemini-2.0-flash-lite", tier: "free" },
        { provider: "openrouter", model: "meta-llama/llama-3.3-70b-instruct:free", tier: "free" }
      ]
    },
    {
      id: "alo/vision-omni",
      name: "Omni Vision & Multimodal",
      description: "Multimodal image + document understanding cascade via Gemini, OpenAI GPT-4o & Claude.",
      serviceKind: "vision",
      strategy: "priority_failover",
      compression: "rtk",
      loopGuard: false,
      allowPaidFallback: true,
      isBuiltIn: true,
      isActive: true,
      requestsCount: 0,
      createdAt: now,
      targets: [
        { provider: "google", model: "gemini-2.0-flash", tier: "free" },
        { provider: "openai", model: "gpt-4o-mini", tier: "paid" },
        { provider: "anthropic", model: "claude-3-5-sonnet-20241022", tier: "paid" }
      ]
    }
  ];
}

function getDefaultState(): GatewayStoreFile {
  return {
    version: 2,
    keys: [],
    accounts: [],
    combos: getDefaultCombos(),
    proxies: [
      {
        id: "proxy-omniroute-local",
        name: "Local 9Router / OmniRoute Port 20128",
        url: "http://127.0.0.1:20128/v1",
        protocol: "gateway_sidecar",
        region: "localhost",
        healthy: false,
        isActive: true
      },
      {
        id: "proxy-cliproxy-local",
        name: "CLIProxyAPI OAuth Pool (Port 8317)",
        url: "http://127.0.0.1:8317/v1",
        protocol: "gateway_sidecar",
        region: "localhost",
        healthy: false,
        isActive: true
      }
    ],
    tunnel: {
      publicBaseUrl: process.env.APP_URL || CANONICAL_ALO_BASE_URL.replace(/\/v1$/, ""),
      tunnelProvider: "local",
      mitmBridgeEnabled: false,
      mitmInterceptDomains: ["api.openai.com", "api.anthropic.com", "generativelanguage.googleapis.com"],
      cloudSyncEnabled: false,
      defaultRotationStrategy: "round_robin",
      defaultCompression: "rtk",
      loopGuardEnabled: true
    },
    ledger: [],
    auditLogs: [],
    videoJobs: [],
    rotation: defaultRotationSection()
  };
}

/**
 * Thrown when the persisted store exists but cannot be parsed or fails the
 * structural check, and no usable backup exists. The gateway fails closed:
 * nothing is ever written over a corrupt file (that previously wiped every
 * provider account and encrypted credential on the next admin change).
 */
export class GatewayStoreCorruptError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GatewayStoreCorruptError";
  }
}

/** Structural validation of a parsed store. Returns null when valid. */
export function validateStoreShape(value: unknown): string | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return "store root is not an object";
  const v = value as Record<string, unknown>;
  for (const field of ["keys", "accounts", "combos", "ledger", "auditLogs", "videoJobs"]) {
    if (v[field] !== undefined && !Array.isArray(v[field])) return `"${field}" must be an array`;
  }
  if (v.tunnel !== undefined && (typeof v.tunnel !== "object" || v.tunnel === null))
    return '"tunnel" must be an object';
  if (v.rotation !== undefined) {
    if (typeof v.rotation !== "object" || v.rotation === null || Array.isArray(v.rotation)) {
      return '"rotation" must be an object';
    }
    const rotation = v.rotation as Record<string, unknown>;
    if (rotation.events !== undefined && !Array.isArray(rotation.events)) {
      return '"rotation.events" must be an array';
    }
    if (
      rotation.endpointHealth !== undefined &&
      (typeof rotation.endpointHealth !== "object" ||
        rotation.endpointHealth === null ||
        Array.isArray(rotation.endpointHealth))
    ) {
      return '"rotation.endpointHealth" must be an object';
    }
  }
  return null;
}

function quarantineStoreFile(storePath: string, reason: string): string {
  const quarantined = `${storePath}.corrupt-${Date.now()}`;
  fs.copyFileSync(storePath, quarantined);
  fs.chmodSync(quarantined, 0o600);
  console.error(`[gatewayStore] quarantined unreadable store (${reason}) -> ${path.basename(quarantined)}`);
  return quarantined;
}

/** Parses a store file; throws on read errors (not corruption) and returns null when unparseable/invalid. */
function readStoreFile(file: string): GatewayStoreFile | null {
  const raw = fs.readFileSync(file, "utf-8");
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  return validateStoreShape(parsed) === null ? (parsed as GatewayStoreFile) : null;
}

export function loadGatewayStore(): GatewayStoreFile {
  const active = txStorage.getStore();
  if (active) return active.store;
  ensureTmpDir();
  const storePath = STORE_PATH();
  if (!fs.existsSync(storePath)) {
    const initial = getDefaultState();
    saveGatewayStore(initial);
    return initial;
  }
  // Read errors (EACCES, EISDIR, ...) propagate to the caller as storage failures.
  const parsed = readStoreFile(storePath) ?? recoverFromBackup(storePath);
  const defaults = getDefaultState();
  const existingCombos: SmartCombo[] =
    Array.isArray(parsed.combos) && parsed.combos.length > 0 ? parsed.combos : [];

  // Backward-compatible upgrade: merge any missing built-in stable aliases / default combos
  const existingIds = new Set(existingCombos.map((c) => c.id));
  const mergedCombos = [...existingCombos];
  for (const defCombo of defaults.combos) {
    if (!existingIds.has(defCombo.id)) {
      mergedCombos.push(defCombo);
    }
  }

  const rotation = parsed.rotation || defaults.rotation;
  return {
    version: 2,
    keys: Array.isArray(parsed.keys) ? parsed.keys : [],
    accounts: Array.isArray(parsed.accounts) ? parsed.accounts : [],
    combos: mergedCombos.length > 0 ? mergedCombos : defaults.combos,
    proxies: Array.isArray(parsed.proxies) ? parsed.proxies : defaults.proxies,
    tunnel: { ...defaults.tunnel, ...(parsed.tunnel || {}) },
    ledger: Array.isArray(parsed.ledger) ? parsed.ledger : [],
    auditLogs: Array.isArray(parsed.auditLogs) ? parsed.auditLogs : [],
    videoJobs: Array.isArray(parsed.videoJobs) ? parsed.videoJobs : [],
    rotation: {
      events: Array.isArray(rotation.events) ? rotation.events : [],
      endpointHealth:
        rotation.endpointHealth &&
        typeof rotation.endpointHealth === "object" &&
        !Array.isArray(rotation.endpointHealth)
          ? rotation.endpointHealth
          : {},
      lastSweepAt: rotation.lastSweepAt,
      lastSweepSummary: rotation.lastSweepSummary
    }
  };
}

/**
 * Corrupt primary store: quarantine a copy, then restore from the last good
 * backup (<store>.bak, written before every save). If there is no valid backup
 * the gateway refuses to start with a store it cannot trust.
 */
function recoverFromBackup(storePath: string): GatewayStoreFile {
  const reason = "unparseable or invalid structure";
  quarantineStoreFile(storePath, reason);
  const backupPath = `${storePath}.bak`;
  if (fs.existsSync(backupPath)) {
    const restored = readStoreFile(backupPath);
    if (restored) {
      console.error("[gatewayStore] restored store from last good backup");
      return restored;
    }
  }
  throw new GatewayStoreCorruptError(
    "Gateway store is corrupt and no valid backup exists. A copy was quarantined; restore from a backup before continuing."
  );
}

interface ActiveTransaction {
  store: GatewayStoreFile;
  dirty: boolean;
}

/**
 * The active transaction is tracked per async context, not in one global slot.
 * A global "is a transaction running?" flag mis-classifies a *concurrent*
 * top-level mutation as nested: it would write into a store that the running
 * transaction owns and then crash (or, worse, silently lose a commit) when that
 * transaction finished. Nested mutators (appendAuditLog inside a mutator) share
 * their caller's context and still join the outer transaction.
 */
const txStorage = new AsyncLocalStorage<ActiveTransaction>();
let writeChain: Promise<unknown> = Promise.resolve();

/**
 * Crash-safe single write (tmp file + rename, 0600).
 * Inside a transaction this merely flags the transaction dirty; the single real
 * write happens when the outermost transaction commits.
 */
export function saveGatewayStore(data: GatewayStoreFile) {
  const tx = txStorage.getStore();
  if (tx) {
    tx.store = data;
    tx.dirty = true;
    return;
  }
  ensureTmpDir();
  const target = STORE_PATH();
  const tmpFile = `${target}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(data, null, 2), { encoding: "utf-8", mode: 0o600 });
  fs.renameSync(tmpFile, target);
  refreshBackupAfterCommit(target);
}

/**
 * Refreshes <store>.bak from the just-committed store so the backup always
 * holds the latest good state (recovery point = last successful write). The
 * copy goes through a temp file and rename so a crash never leaves a partial
 * backup. Failure is logged, not thrown: the primary write already succeeded.
 */
function refreshBackupAfterCommit(target: string) {
  try {
    const backup = `${target}.bak`;
    const tmp = `${backup}.${process.pid}.tmp`;
    fs.copyFileSync(target, tmp, fs.constants.COPYFILE_EXCL);
    fs.chmodSync(tmp, 0o600);
    fs.renameSync(tmp, backup);
  } catch (err: any) {
    console.error(`[gatewayStore] could not refresh backup: ${String(err?.code || err?.message || err)}`);
  }
}

/**
 * Serialized read-modify-write transaction.
 *
 * Direct `load() -> mutate -> save()` sequencing loses updates when two requests
 * interleave (request B re-reads the pre-A snapshot and overwrites A's ledger
 * row / counter increment). All mutators run through here, which:
 *   1. queues transactions so only one runs at a time,
 *   2. makes loadGatewayStore() inside the transaction return the live object,
 *   3. persists exactly once at commit, and
 *   4. discards in-memory changes if the mutator throws.
 * Nested calls join the outer transaction instead of queuing behind it.
 */
export function mutateGatewayStore<T>(mutator: (store: GatewayStoreFile) => T | Promise<T>): Promise<T> {
  const outer = txStorage.getStore();
  if (outer) {
    // Nested mutator: share the caller's transaction object.
    return Promise.resolve(mutator(outer.store)).then((result) => {
      outer.dirty = true;
      return result;
    });
  }

  const run = writeChain.then(async () => {
    // Cross-process serialization: another gateway process sharing this data
    // directory must not read the pre-commit store and overwrite this commit.
    // The in-process chain is still what orders concurrent requests here; the
    // file lock extends the same guarantee across processes.
    const crossProcess = await acquireFileLock("gateway-store", {
      ttlMs: 30_000,
      timeoutMs: 20_000,
      purpose: "gateway store transaction"
    });
    try {
      return await txStorage.run({ store: loadGatewayStore(), dirty: false }, async () => {
      const tx = txStorage.getStore()!;
      const result = await mutator(tx.store);
      // Mutators mutate the store object in place; the call itself is the intent
      // to persist, whether or not they also called saveGatewayStore().
      tx.dirty = true;
      if (tx.dirty) {
        ensureTmpDir();
        const target = STORE_PATH();
        const tmpFile = `${target}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
        fs.writeFileSync(tmpFile, JSON.stringify(tx.store, null, 2), {
          encoding: "utf-8",
          mode: 0o600
        });
        fs.renameSync(tmpFile, target);
        refreshBackupAfterCommit(target);
      }
      return result;
      });
    } finally {
      await crossProcess.release();
    }
  });
  writeChain = run.catch(() => undefined);
  return run;
}

export async function appendAuditLog(
  entry: Omit<AdminAuditLogEntry, "id" | "timestamp">
): Promise<AdminAuditLogEntry> {
  return mutateGatewayStore(async (store) => {
    const fullEntry: AdminAuditLogEntry = {
      id: `aud-${crypto.randomBytes(5).toString("hex")}`,
      timestamp: new Date().toISOString(),
      ...entry,
      summary: redactSecretsInText(entry.summary)
    };
    store.auditLogs.unshift(fullEntry);
    if (store.auditLogs.length > 500) {
      store.auditLogs = store.auditLogs.slice(0, 500);
    }
    return fullEntry;
  });
}

export function computeQuotaSummary(ledger: QuotaLedgerEntry[]): QuotaSummary {
  let successfulRequests = 0;
  let failoverRequests = 0;
  let failedRequests = 0;
  let totalInputTokens = 0;
  let totalOutputTokens = 0;
  let providerReportedTokens = 0;
  let estimatedTokens = 0;
  let totalTokensSaved = 0;
  let totalEstimatedCostUsd = 0;
  let totalSavedCostUsd = 0;
  let latencySum = 0;

  for (const row of ledger) {
    if (row.status === "success") successfulRequests++;
    else if (row.status === "failover") failoverRequests++;
    else failedRequests++;

    const inTok = row.inputTokens || 0;
    const outTok = row.outputTokens || 0;
    totalInputTokens += inTok;
    totalOutputTokens += outTok;
    if (row.tokenSource === "provider_reported") {
      providerReportedTokens += inTok + outTok;
    } else {
      estimatedTokens += inTok + outTok;
    }
    totalTokensSaved += row.tokensSaved || 0;
    totalEstimatedCostUsd += row.estimatedCostUsd || 0;
    totalSavedCostUsd += row.savedCostUsd || 0;
    latencySum += row.latencyMs || 0;
  }

  return {
    totalRequests: ledger.length,
    successfulRequests,
    failoverRequests,
    failedRequests,
    totalInputTokens,
    totalOutputTokens,
    providerReportedTokens,
    estimatedTokens,
    totalTokensSaved,
    totalEstimatedCostUsd: Number(totalEstimatedCostUsd.toFixed(6)),
    totalSavedCostUsd: Number(totalSavedCostUsd.toFixed(6)),
    avgLatencyMs: ledger.length > 0 ? Math.round(latencySum / ledger.length) : 0
  };
}

export function getPublicGatewaySnapshot(): GatewayStateSnapshot {
  const store = loadGatewayStore();
  const now = Date.now();

  const keys: AloApiKey[] = store.keys.map(({ keyHash: _hash, ...rest }) => rest);
  const accounts: ProviderAccount[] = store.accounts.map(({ encryptedSecret: _sec, ...rest }) => {
    const expired = rest.expiresAt ? new Date(rest.expiresAt).getTime() <= now : false;
    const healthStatus = expired ? "needs_reauth" : rest.healthStatus || "unverified";
    const guards = accountGuardFlags();
    return {
      ...rest,
      needsReauth: Boolean(rest.needsReauth || expired),
      healthStatus,
      cooldownUntil: (() => {
        const cooldown = cooldownTimestamp(rest.cooldownUntil);
        return cooldown !== undefined && cooldown > now ? cooldown : undefined;
      })(),
      // Derived, read-only guard telemetry for the Control Center. Both are
      // process-local observations, never persisted or exposed to /v1 callers.
      rpmUsedLastMinute: guards.rpmGuard ? peekAccountRateLimitShared(rest.id, rest.rpmLimit, now).used : undefined,
      reservedTokensToday: guards.quotaReservation ? peekReservedTokensShared(rest.id, now) : undefined,
      trustScore: computeTrustScore(
        { ...rest, healthStatus, needsReauth: Boolean(rest.needsReauth || expired) },
        now
      )
    };
  });

  const serviceKinds: GatewayStateSnapshot["serviceKinds"] = [
    { kind: "chat", endpoint: "/v1/chat/completions", label: "Unified Chat & Reasoning", status: "online" },
    { kind: "vision", endpoint: "/v1/messages", label: "Anthropic Claude Translator", status: "translator" },
    {
      kind: "video",
      endpoint: "/v1/videos/generations",
      label: "Async Video Generation Jobs",
      status: "online"
    },
    { kind: "image", endpoint: "/v1/images/generations", label: "Image Synthesis Gateway", status: "online" },
    { kind: "tts", endpoint: "/v1/audio/speech", label: "Neural Speech TTS", status: "online" },
    {
      kind: "stt",
      endpoint: "/v1/audio/transcriptions",
      label: "Speech-to-Text STT Bridge",
      status: "online"
    },
    { kind: "embeddings", endpoint: "/v1/embeddings", label: "Vector Embeddings API", status: "online" },
    { kind: "web_search", endpoint: "/v1/tools/web-search", label: "RAG Web Search Tool", status: "online" },
    { kind: "web_fetch", endpoint: "/v1/tools/web-fetch", label: "Clean Page Scraper Tool", status: "online" }
  ];

  return {
    canonicalBaseUrl: CANONICAL_ALO_BASE_URL,
    providers: getProviderRegistry(),
    keys,
    accounts,
    combos: store.combos,
    proxies: store.proxies,
    tunnel: store.tunnel,
    ledger: store.ledger.slice(0, 200),
    auditLogs: store.auditLogs.slice(0, 200),
    videoJobs: store.videoJobs.slice(0, 50),
    summary: computeQuotaSummary(store.ledger),
    rotation: {
      lastSweepAt: store.rotation.lastSweepAt,
      lastSweepSummary: store.rotation.lastSweepSummary,
      events: store.rotation.events.slice(0, 100),
      endpointHealth: Object.values(store.rotation.endpointHealth).sort((a, b) =>
        a.providerId.localeCompare(b.providerId)
      )
    },
    serviceKinds
  };
}

/** Full (bounded) view of persisted rotation state for the control plane. */
export function getRotationStateView(): RotationStateView {
  const store = loadGatewayStore();
  return {
    lastSweepAt: store.rotation.lastSweepAt,
    lastSweepSummary: store.rotation.lastSweepSummary,
    events: store.rotation.events.slice(0, 100),
    endpointHealth: Object.values(store.rotation.endpointHealth).sort((a, b) =>
      a.providerId.localeCompare(b.providerId)
    )
  };
}

export function listRotationEvents(limit = 50): RotationEventRecord[] {
  const capped = Math.max(1, Math.min(200, Math.floor(limit) || 50));
  return loadGatewayStore().rotation.events.slice(0, capped);
}

export async function appendRotationEvent(
  entry: Omit<RotationEventRecord, "id" | "timestamp">
): Promise<RotationEventRecord> {
  return mutateGatewayStore(async (store) => {
    const full: RotationEventRecord = {
      id: `rot-${crypto.randomBytes(5).toString("hex")}`,
      timestamp: new Date().toISOString(),
      ...entry,
      rationale: redactSecretsInText(entry.rationale).slice(0, 400),
      detail: entry.detail ? redactSecretsInText(entry.detail).slice(0, 300) : undefined
    };
    store.rotation.events.unshift(full);
    if (store.rotation.events.length > MAX_ROTATION_EVENTS) {
      store.rotation.events = store.rotation.events.slice(0, MAX_ROTATION_EVENTS);
    }
    return full;
  });
}

export async function recordFreeEndpointHealth(health: FreeEndpointHealth): Promise<void> {
  return mutateGatewayStore(async (store) => {
    const clean: FreeEndpointHealth = {
      ...health,
      detail: health.detail ? redactSecretsInText(health.detail).slice(0, 300) : undefined
    };
    store.rotation.endpointHealth[clean.providerId] = clean;
    const ids = Object.keys(store.rotation.endpointHealth);
    if (ids.length > MAX_ENDPOINT_HEALTH) {
      // Keep the most recently checked endpoints.
      ids
        .sort(
          (a, b) =>
            Date.parse(store.rotation.endpointHealth[a].lastCheckedAt) -
            Date.parse(store.rotation.endpointHealth[b].lastCheckedAt)
        )
        .slice(0, ids.length - MAX_ENDPOINT_HEALTH)
        .forEach((id) => delete store.rotation.endpointHealth[id]);
    }
  });
}

export async function recordRotationSweep(summary: RotationSweepSummary): Promise<void> {
  return mutateGatewayStore(async (store) => {
    store.rotation.lastSweepAt = summary.finishedAt;
    store.rotation.lastSweepSummary = summary;
  });
}

/**
 * Applies a health-agent cooldown/reauth decision to one account. Kept separate
 * from recordAccountOutcome so scheduled sweeps never fabricate a request.
 */
export async function applyAccountHealthDecision(params: {
  accountId: string;
  healthStatus: AccountHealthStatus;
  cooldownUntil?: number;
  needsReauth?: boolean;
  lastError?: string;
  lastProbeLatencyMs?: number;
  source?: RotationEventRecord["source"];
  action: HealthAction;
  reasonCode: RotationReasonCode;
  confidence: number;
  rationale: string;
  detail?: string;
  clearCooldown?: boolean;
  resetConsecutiveErrors?: boolean;
  /** false suppresses the rotation event (used when restoring state). */
  emitEvent?: boolean;
}): Promise<{ account: ProviderAccount; previousHealthStatus?: AccountHealthStatus } | null> {
  return mutateGatewayStore(async (store) => {
    const acct = store.accounts.find((a) => a.id === params.accountId);
    if (!acct) return null;

    const previousHealthStatus = acct.healthStatus;
    acct.healthStatus = params.healthStatus;
    acct.lastVerifiedAt = new Date().toISOString();
    if (params.needsReauth !== undefined) acct.needsReauth = params.needsReauth;
    if (params.clearCooldown) acct.cooldownUntil = undefined;
    else if (params.cooldownUntil !== undefined) acct.cooldownUntil = params.cooldownUntil;
    if (params.resetConsecutiveErrors) acct.consecutiveErrors = 0;
    if (params.lastProbeLatencyMs !== undefined) acct.lastProbeLatencyMs = params.lastProbeLatencyMs;
    if (params.lastError !== undefined) {
      acct.lastError = params.lastError ? redactSecretsInText(params.lastError).slice(0, 220) : undefined;
    }

    if (params.emitEvent !== false) {
      store.rotation.events.unshift({
        id: `rot-${crypto.randomBytes(5).toString("hex")}`,
        timestamp: new Date().toISOString(),
        provider: acct.provider,
        accountId: acct.id,
        accountLabel: acct.label,
        action: params.action,
        reasonCode: params.reasonCode,
        healthStatus: params.healthStatus,
        previousHealthStatus,
        cooldownUntil: acct.cooldownUntil,
        confidence: params.confidence,
        rationale: redactSecretsInText(params.rationale).slice(0, 400),
        detail: params.detail ? redactSecretsInText(params.detail).slice(0, 300) : undefined,
        source: params.source || "scheduled_sweep"
      });
      if (store.rotation.events.length > MAX_ROTATION_EVENTS) {
        store.rotation.events = store.rotation.events.slice(0, MAX_ROTATION_EVENTS);
      }
    }

    const { encryptedSecret: _s, ...pub } = acct;
    return { account: pub, previousHealthStatus };
  });
}

/** True when the provider has any configured account row (even an ineligible one). */
export function hasProviderAccounts(provider: string): boolean {
  const normalized = provider.toLowerCase();
  return loadGatewayStore().accounts.some((a) => a.provider.toLowerCase() === normalized);
}

/**
 * Explains WHY no account is eligible, so the gateway can report an accurate
 * reason (auth vs quota vs rate limit vs cooldown) instead of a generic 502.
 */
export function diagnoseAccountShortfall(provider: string): {
  reasonCode: RotationReasonCode;
  detail: string;
} {
  const store = loadGatewayStore();
  const now = Date.now();
  const normalized = provider.toLowerCase();
  const accounts = store.accounts.filter((a) => a.provider.toLowerCase() === normalized);

  if (accounts.length === 0) {
    return { reasonCode: "cooldown_active", detail: "No account is configured for this provider." };
  }
  const expired = (a: ProviderAccount) => Boolean(a.expiresAt && new Date(a.expiresAt).getTime() <= now);
  if (accounts.some((a) => a.needsReauth || a.healthStatus === "needs_reauth" || expired(a))) {
    return {
      reasonCode: "auth_revoked",
      detail:
        "Every configured account requires reauthorization (expired or rejected credential); revoked credentials are not retried automatically."
    };
  }
  if (accounts.some((a) => a.cooldownUntil && a.cooldownUntil > now)) {
    return {
      reasonCode: "cooldown_active",
      detail: "Every configured account is inside a cooldown window after an upstream failure."
    };
  }
  if (
    accounts.some(
      (a) =>
        a.dailyTokenQuota > 0 && a.usedTokensToday + peekReservedTokensShared(a.id, now) >= a.dailyTokenQuota
    )
  ) {
    return {
      reasonCode: "quota_exhausted",
      detail:
        "The known daily token quota is exhausted for every configured account (including in-flight reservations)."
    };
  }
  if (
    accountGuardFlags().rpmGuard &&
    accounts.some((a) => !peekAccountRateLimitShared(a.id, a.rpmLimit, now).allowed)
  ) {
    return {
      reasonCode: "rate_limited",
      detail: "Every configured account has reached its per-minute request limit."
    };
  }
  if (accounts.some((a) => !a.isActive)) {
    return { reasonCode: "cooldown_active", detail: "Every configured account is disabled." };
  }
  return { reasonCode: "cooldown_active", detail: "No configured account is currently eligible." };
}

/** "admin" is a superset of every capability scope. */
export function hasAloScope(key: { scopes?: string[] }, required: string): boolean {
  const scopes = Array.isArray(key.scopes) ? key.scopes : [];
  if (required === "admin") return scopes.includes("admin");
  return scopes.includes("admin") || scopes.includes(required);
}

/** UTC calendar day key, e.g. "2026-12-09". */
export function currentUtcDayKey(now = new Date()): string {
  return now.toISOString().slice(0, 10);
}

/**
 * Lazily rolls a "used tokens today" counter over at the UTC day boundary.
 * Without this, a key or account that exhausts its daily quota is bricked
 * permanently instead of for one day. Applied on read (verify/candidate
 * selection) and before incrementing, so counters are always current even for
 * a process that sits idle across midnight.
 */
export function rollDailyUsageWindow<T extends { usedTokensToday: number; usageDayKey?: string }>(
  record: T,
  now = new Date()
): T {
  const today = currentUtcDayKey(now);
  if (record.usageDayKey === today) return record;
  // Graceful upgrade path: an existing store written before day-tracking exists
  // has no usageDayKey. Treating that as "stale" would zero live counters or, if
  // it had been recorded as today, wrongly exhaust quotas on first read. Adopt the
  // current day without discarding the counter, so behaviour is unchanged for the
  // day the migration lands.
  if (!record.usageDayKey) {
    record.usageDayKey = today;
    return record;
  }
  record.usedTokensToday = 0;
  record.usageDayKey = today;
  return record;
}

/**
 * Read-only usage view for the account guards and the rotation UI.
 *
 * Returns completed usage rolled to the current UTC day (without persisting the
 * roll — a read must not write) plus the configured limits, so a caller can
 * decide on the *current* numbers rather than a snapshot taken before a long
 * upstream call. `found:false` means the account id is unknown (env/keyless
 * credentials, or a record deleted mid-request).
 */
export function getAccountUsageSnapshot(accountId: string): {
  found: boolean;
  usedTokensToday: number;
  dailyTokenQuota: number;
  rpmLimit: number;
} {
  const store = loadGatewayStore();
  const acct = store.accounts.find((a) => a.id === accountId);
  if (!acct) return { found: false, usedTokensToday: 0, dailyTokenQuota: 0, rpmLimit: 0 };
  const today = currentUtcDayKey();
  const usedTokensToday = acct.usageDayKey && acct.usageDayKey !== today ? 0 : acct.usedTokensToday || 0;
  return {
    found: true,
    usedTokensToday,
    dailyTokenQuota: acct.dailyTokenQuota || 0,
    rpmLimit: acct.rpmLimit || 0
  };
}

/**
 * In-flight capacity reservations per ALO key.
 *
 * verifyAloApiKey() checks quota against USAGE THAT HAS ALREADY COMPLETED, so a
 * burst of concurrent requests could all pass the check and overspend the
 * daily token quota or USD budget. A reservation adds the estimated cost of
 * each in-flight request to the check and is released when the request ends.
 *
 * The check and the reservation happen in one synchronous block (no await
 * between them), so within this process they cannot interleave. Reservations
 * are intentionally NOT persisted: after a restart no request is in flight.
 * Limitation: single-process only (see docs/operations/SCALABILITY.md).
 */
const keyReservations = new Map<string, { tokens: number; usd: number }>();

export interface CapacityEstimate {
  tokens: number;
  usd: number;
}

export interface CapacityReservation {
  ok: boolean;
  statusCode?: number;
  error?: string;
  release?: () => void;
}

export function reserveAloKeyCapacity(keyId: string, estimate: CapacityEstimate): CapacityReservation {
  const store = loadGatewayStore();
  const key = store.keys.find((k) => k.id === keyId);
  if (!key) return { ok: false, statusCode: 401, error: "Invalid ALO API Key." };
  const today = currentUtcDayKey();
  const usedToday = key.usageDayKey && key.usageDayKey !== today ? 0 : key.usedTokensToday || 0;
  const reserved = keyReservations.get(keyId) || { tokens: 0, usd: 0 };

  if (key.dailyTokenQuota && usedToday + reserved.tokens + estimate.tokens > key.dailyTokenQuota) {
    return {
      ok: false,
      statusCode: 429,
      error: `Daily token quota would be exceeded by in-flight and requested tokens for ALO key "${key.name}".`
    };
  }
  if (
    key.budgetLimitUsd !== undefined &&
    key.budgetLimitUsd > 0 &&
    (key.spentUsd || 0) + reserved.usd + estimate.usd > key.budgetLimitUsd
  ) {
    return {
      ok: false,
      statusCode: 403,
      error: `USD budget would be exceeded by in-flight and requested spend for ALO key "${key.name}".`
    };
  }

  const next = { tokens: reserved.tokens + estimate.tokens, usd: reserved.usd + estimate.usd };
  keyReservations.set(keyId, next);
  let released = false;
  return {
    ok: true,
    release: () => {
      if (released) return;
      released = true;
      const current = keyReservations.get(keyId);
      if (!current) return;
      const remaining = {
        tokens: Math.max(0, current.tokens - estimate.tokens),
        usd: Math.max(0, current.usd - estimate.usd)
      };
      if (remaining.tokens === 0 && remaining.usd === 0) keyReservations.delete(keyId);
      else keyReservations.set(keyId, remaining);
    }
  };
}

/** Test/diagnostic view of outstanding reservations (no secrets). */
export function getOutstandingReservations(): Record<string, { tokens: number; usd: number }> {
  return Object.fromEntries(keyReservations.entries());
}

export function createAloApiKey(input: {
  name: string;
  appLabel?: string;
  projectScope?: string;
  scopes?: AloKeyScope[];
  allowedModels?: string[];
  rpmLimit?: number;
  dailyTokenQuota?: number;
  budgetLimitUsd?: number;
}): Promise<{ key: AloApiKey; plaintextKey: string }> {
  return mutateGatewayStore(async (store) => {
    const randomPart = crypto.randomBytes(20).toString("hex");
    const plaintextKey = `alo-live-${randomPart}`;
    const cleanAllowed = Array.isArray(input.allowedModels)
      ? input.allowedModels.map((m) => String(m).trim()).filter(Boolean)
      : undefined;

    const record: StoredKeyRecord = {
      id: `key-${crypto.randomBytes(6).toString("hex")}`,
      name: input.name.trim() || "ALO App Key",
      appLabel: input.appLabel?.trim() || "General App",
      projectScope: input.projectScope?.trim() || "default",
      keyPreview: `alo-live-...${plaintextKey.slice(-4)}`,
      keyHash: hashAloKey(plaintextKey),
      scopes: input.scopes?.length
        ? input.scopes
        : ["chat", "combos", "image", "video", "audio", "embeddings", "tools"],
      allowedModels: cleanAllowed && cleanAllowed.length > 0 ? cleanAllowed : undefined,
      rpmLimit: Math.max(1, Number(input.rpmLimit) || 120),
      // Operator-set quotas are honoured exactly; only an absent/invalid value
      // falls back to the default. The previous Math.max(1000, ...) silently
      // raised any smaller quota the operator configured.
      dailyTokenQuota:
        Number.isFinite(Number(input.dailyTokenQuota)) && Number(input.dailyTokenQuota) > 0
          ? Math.floor(Number(input.dailyTokenQuota))
          : 2000000,
      usedTokensToday: 0,
      usageDayKey: currentUtcDayKey(),
      budgetLimitUsd:
        input.budgetLimitUsd !== undefined && Number(input.budgetLimitUsd) > 0
          ? Number(input.budgetLimitUsd)
          : undefined,
      spentUsd: 0,
      requestsCount: 0,
      isActive: true,
      createdAt: new Date().toISOString()
    };
    store.keys.unshift(record);

    await appendAuditLog({
      action: "key.create",
      actor: "admin",
      targetType: "key",
      targetId: record.id,
      summary: `Issued ALO key "${record.name}" (${record.keyPreview}) for project "${record.projectScope}" with scopes [${record.scopes.join(", ")}]`,
      status: "ok"
    });

    const { keyHash: _h, ...publicKey } = record;
    return { key: publicKey, plaintextKey };
  });
}

/**
 * Synchronous persist for read-side daily rollovers. verify/candidate
 * selection are synchronous APIs, so their load -> roll -> persist sequence
 * runs with no awaits in between: no other in-process code can interleave,
 * and saveGatewayStore either writes atomically (tmp+rename, 0600) or, when
 * an async mutation transaction is active, marks that transaction dirty so
 * its single commit includes the roll. Failures are logged (never swallowed)
 * and reported to the caller via the boolean.
 */
function persistGatewayStoreSync(store: GatewayStoreFile, context: string): boolean {
  try {
    saveGatewayStore(store);
    return true;
  } catch (err: any) {
    console.error(
      `[gatewayStore] failed to persist ${context}: ${redactSecretsInText(String(err?.message || err)).slice(0, 200)}`
    );
    return false;
  }
}

export function verifyAloApiKey(
  rawKey?: string,
  requiredScope?: AloKeyScope,
  requestedModel?: string
): { valid: boolean; statusCode?: number; key?: AloApiKey; error?: string } {
  if (!rawKey || !rawKey.trim()) {
    return {
      valid: false,
      statusCode: 401,
      error: "Missing ALO API Key. Send Authorization: Bearer alo-live-... or x-api-key header."
    };
  }
  const hashed = hashAloKey(rawKey);
  const store = loadGatewayStore();
  const found = store.keys.find((k) => k.keyHash === hashed);
  if (!found) {
    return { valid: false, statusCode: 401, error: "Invalid ALO API Key." };
  }
  if (found.revokedAt) {
    return {
      valid: false,
      statusCode: 401,
      error: `ALO API Key "${found.name}" was revoked at ${found.revokedAt}.`
    };
  }
  if (!found.isActive) {
    return { valid: false, statusCode: 403, error: `ALO API Key "${found.name}" is disabled.` };
  }
  // Transactional daily rollover: roll and persist are one synchronous unit
  // (no fire-and-forget mutation, no swallowed errors). If the roll cannot
  // be persisted we fail closed with 503 rather than serving a quota
  // decision from state that was never durably recorded. Only the daily
  // window rolls — lifetime/monthly counters (requestsCount, spentUsd) are
  // untouched.
  const beforeDayKey = found.usageDayKey;
  rollDailyUsageWindow(found);
  if (beforeDayKey && found.usageDayKey !== beforeDayKey) {
    if (!persistGatewayStoreSync(store, `daily rollover for key ${found.id}`)) {
      return {
        valid: false,
        statusCode: 503,
        error: "Gateway key store is temporarily unavailable; daily quota state could not be persisted."
      };
    }
  }
  if (found.usedTokensToday >= found.dailyTokenQuota) {
    return { valid: false, statusCode: 429, error: `Daily token quota reached for ALO key "${found.name}".` };
  }
  if (
    found.budgetLimitUsd !== undefined &&
    found.budgetLimitUsd > 0 &&
    (found.spentUsd || 0) >= found.budgetLimitUsd
  ) {
    return {
      valid: false,
      statusCode: 403,
      error: `USD budget limit ($${found.budgetLimitUsd}) exceeded for ALO key "${found.name}".`
    };
  }
  if (requiredScope && !hasAloScope(found, requiredScope)) {
    return {
      valid: false,
      statusCode: 403,
      error: `ALO API Key "${found.name}" lacks required scope "${requiredScope}".`
    };
  }
  if (
    requestedModel &&
    found.allowedModels &&
    found.allowedModels.length > 0 &&
    !hasAloScope(found, "admin") &&
    !found.allowedModels.includes(requestedModel)
  ) {
    return {
      valid: false,
      statusCode: 403,
      error: `ALO API Key "${found.name}" is restricted from accessing model "${requestedModel}".`
    };
  }
  const { keyHash: _h, ...pub } = found;
  return { valid: true, key: pub };
}

export async function toggleAloApiKey(id: string): Promise<boolean> {
  return mutateGatewayStore(async (store) => {
    const idx = store.keys.findIndex((k) => k.id === id);
    if (idx < 0) return false;
    if (store.keys[idx].revokedAt) return false;
    store.keys[idx].isActive = !store.keys[idx].isActive;
    const stateLabel = store.keys[idx].isActive ? "enabled" : "disabled";
    const keyPreview = store.keys[idx].keyPreview;

    await appendAuditLog({
      action: `key.${stateLabel}`,
      actor: "admin",
      targetType: "key",
      targetId: id,
      summary: `ALO key ${keyPreview} ${stateLabel}.`,
      status: "ok"
    });
    return true;
  });
}

export async function revokeAloApiKey(id: string): Promise<boolean> {
  return mutateGatewayStore(async (store) => {
    const idx = store.keys.findIndex((k) => k.id === id);
    if (idx < 0) return false;
    store.keys[idx].isActive = false;
    store.keys[idx].revokedAt = new Date().toISOString();
    const preview = store.keys[idx].keyPreview;

    await appendAuditLog({
      action: "key.revoke",
      actor: "admin",
      targetType: "key",
      targetId: id,
      summary: `Revoked ALO key ${preview}. All further API requests using this key will fail with 401.`,
      status: "ok"
    });
    return true;
  });
}

export async function deleteAloApiKey(id: string): Promise<boolean> {
  return mutateGatewayStore(async (store) => {
    const target = store.keys.find((k) => k.id === id);
    if (!target) return false;
    store.keys = store.keys.filter((k) => k.id !== id);

    await appendAuditLog({
      action: "key.delete",
      actor: "admin",
      targetType: "key",
      targetId: id,
      summary: `Deleted ALO key "${target.name}" (${target.keyPreview}).`,
      status: "ok"
    });
    return true;
  });
}

export async function upsertProviderAccount(input: {
  id?: string;
  provider: string;
  label: string;
  authType?: AccountAuthType;
  secretKey?: string;
  baseUrl?: string;
  priority?: number;
  weight?: number;
  proxyPoolId?: string;
  rpmLimit?: number;
  dailyTokenQuota?: number;
  expiresAt?: string;
  disabledReason?: string;
  isActive?: boolean;
}): Promise<ProviderAccount> {
  return mutateGatewayStore(async (store) => {
    const now = new Date().toISOString();
    const existingIdx = input.id ? store.accounts.findIndex((a) => a.id === input.id) : -1;

    if (existingIdx >= 0) {
      const existing = store.accounts[existingIdx];
      const hasNewSecret = Boolean(input.secretKey && input.secretKey.trim());
      const nextSecret = hasNewSecret ? encryptSecret(input.secretKey!.trim()) : existing.encryptedSecret;
      const nextPreview = hasNewSecret ? maskKey(input.secretKey!.trim()) : existing.keyPreview;

      const updated: StoredAccountRecord = {
        ...existing,
        provider: input.provider ? input.provider.trim().toLowerCase() : existing.provider,
        label: input.label?.trim() || existing.label,
        authType: input.authType || existing.authType,
        baseUrl: input.baseUrl !== undefined ? input.baseUrl.trim() || undefined : existing.baseUrl,
        priority: input.priority ?? existing.priority,
        weight: input.weight ?? existing.weight,
        proxyPoolId: input.proxyPoolId !== undefined ? input.proxyPoolId : existing.proxyPoolId,
        rpmLimit: input.rpmLimit ?? existing.rpmLimit,
        dailyTokenQuota: input.dailyTokenQuota ?? existing.dailyTokenQuota,
        expiresAt: input.expiresAt !== undefined ? input.expiresAt || undefined : existing.expiresAt,
        disabledReason: input.disabledReason !== undefined ? input.disabledReason : existing.disabledReason,
        isActive: input.isActive !== undefined ? input.isActive : existing.isActive,
        needsReauth: hasNewSecret ? false : existing.needsReauth,
        healthStatus: hasNewSecret ? "unverified" : existing.healthStatus,
        encryptedSecret: nextSecret,
        keyPreview: nextPreview,
        updatedAt: now
      };
      store.accounts[existingIdx] = updated;

      await appendAuditLog({
        action: hasNewSecret ? "account.replace_credential" : "account.update",
        actor: "admin",
        targetType: "account",
        targetId: updated.id,
        summary: `Updated account "${updated.label}" (${updated.provider})${hasNewSecret ? " with rotated credential" : ""}.`,
        status: "ok"
      });

      const { encryptedSecret: _s, ...pub } = updated;
      return pub;
    }

    const secret = input.secretKey?.trim() || "";
    const created: StoredAccountRecord = {
      id: `acct-${crypto.randomBytes(5).toString("hex")}`,
      provider: input.provider.trim().toLowerCase(),
      label: input.label.trim() || `${input.provider} Account`,
      authType: input.authType || (secret ? "api_key" : "keyless"),
      keyPreview: maskKey(secret),
      encryptedSecret: secret ? encryptSecret(secret) : "",
      baseUrl: input.baseUrl?.trim() || undefined,
      priority: Math.max(1, Number(input.priority) || 1),
      weight: Math.max(1, Number(input.weight) || 100),
      proxyPoolId: input.proxyPoolId || undefined,
      rpmLimit: Math.max(1, Number(input.rpmLimit) || 60),
      dailyTokenQuota:
        Number.isFinite(Number(input.dailyTokenQuota)) && Number(input.dailyTokenQuota) > 0
          ? Math.floor(Number(input.dailyTokenQuota))
          : 1500000,
      usedTokensToday: 0,
      usageDayKey: currentUtcDayKey(),
      requestsToday: 0,
      successCount: 0,
      errorCount: 0,
      consecutiveErrors: 0,
      healthStatus: "unverified",
      expiresAt: input.expiresAt?.trim() || undefined,
      needsReauth: false,
      disabledReason: input.disabledReason,
      isActive: input.isActive !== false,
      createdAt: now,
      updatedAt: now
    };

    store.accounts.push(created);

    await appendAuditLog({
      action: "account.create",
      actor: "admin",
      targetType: "account",
      targetId: created.id,
      summary: `Connected ${created.provider} account "${created.label}" (${created.keyPreview}).`,
      status: "ok"
    });

    const { encryptedSecret: _s, ...pub } = created;
    return pub;
  });
}

export function getStoredAccountSecret(id: string): { account?: ProviderAccount; apiKey: string } {
  const store = loadGatewayStore();
  const found = store.accounts.find((a) => a.id === id);
  if (!found) return { apiKey: "" };
  const { encryptedSecret, ...pub } = found;
  return { account: pub, apiKey: decryptSecret(encryptedSecret) };
}

export async function updateAccountVerification(
  id: string,
  patch: {
    healthStatus: AccountHealthStatus;
    lastVerifiedAt: string;
    discoveredModels?: string[];
    providerQuota?: ConfirmedProviderQuota;
    needsReauth?: boolean;
    lastError?: string;
    lastProbeLatencyMs?: number;
  }
): Promise<ProviderAccount | null> {
  return mutateGatewayStore(async (store) => {
    const idx = store.accounts.findIndex((a) => a.id === id);
    if (idx < 0) return null;
    const acct = store.accounts[idx];
    acct.healthStatus = patch.healthStatus;
    acct.lastVerifiedAt = patch.lastVerifiedAt;
    acct.needsReauth = Boolean(patch.needsReauth);
    if (patch.lastProbeLatencyMs !== undefined) acct.lastProbeLatencyMs = patch.lastProbeLatencyMs;
    if (patch.discoveredModels) {
      acct.discoveredModels = patch.discoveredModels.slice(0, 100);
    }
    if (patch.providerQuota) {
      acct.providerQuota = patch.providerQuota;
    }
    acct.lastError = patch.lastError ? redactSecretsInText(patch.lastError).slice(0, 220) : undefined;
    if (patch.healthStatus === "healthy") {
      acct.cooldownUntil = undefined;
      acct.consecutiveErrors = 0;
    }
    const { encryptedSecret: _s, ...pub } = acct;
    return pub;
  });
}

export async function deleteProviderAccount(id: string): Promise<boolean> {
  return mutateGatewayStore(async (store) => {
    const target = store.accounts.find((a) => a.id === id);
    if (!target) return false;
    store.accounts = store.accounts.filter((a) => a.id !== id);

    await appendAuditLog({
      action: "account.delete",
      actor: "admin",
      targetType: "account",
      targetId: id,
      summary: `Removed ${target.provider} account "${target.label}".`,
      status: "ok"
    });
    return true;
  });
}

export async function resetAccountCooldown(id: string): Promise<boolean> {
  return mutateGatewayStore(async (store) => {
    const idx = store.accounts.findIndex((a) => a.id === id);
    if (idx < 0) return false;
    store.accounts[idx].cooldownUntil = undefined;
    store.accounts[idx].consecutiveErrors = 0;
    store.accounts[idx].lastError = undefined;
    store.accounts[idx].isActive = true;
    store.accounts[idx].needsReauth = false;
    // Cooldown reset returns the account to "unverified", not "healthy": a
    // cleared cooldown is an operator assertion, not a successful probe.
    store.accounts[idx].healthStatus = "unverified";

    await appendAuditLog({
      action: "account.reset_cooldown",
      actor: "admin",
      targetType: "account",
      targetId: id,
      summary: `Cleared cooldown & re-enabled account "${store.accounts[idx].label}".`,
      status: "ok"
    });
    return true;
  });
}

export function getCandidateAccountsForProvider(
  provider: string,
  strategy: AccountRotationStrategy,
  pinnedAccountId?: string
): Array<{ account?: ProviderAccount; apiKey: string; baseUrl?: string }> {
  const store = loadGatewayStore();
  const now = Date.now();
  const normalizedProvider = provider.toLowerCase();

  // Roll the UTC daily window before eligibility so an account exhausted
  // yesterday is usable again today (previously only key verification
  // rolled, never account selection). Persisted synchronously when a roll
  // happened; a failed persist is logged and selection proceeds on the
  // rolled in-memory counters for this request.
  {
    const beforeDays = new Map(store.accounts.map((a) => [a.id, a.usageDayKey]));
    for (const acct of store.accounts) rollDailyUsageWindow(acct);
    if (store.accounts.some((a) => beforeDays.get(a.id) && a.usageDayKey !== beforeDays.get(a.id))) {
      persistGatewayStoreSync(store, `daily rollover for provider accounts (${normalizedProvider})`);
    }
  }

  // Check if provider is disabled in the Central Provider Registry
  const spec = findProviderSpec(normalizedProvider);
  if (spec && !spec.isEnabled) {
    return [];
  }

  const guards = accountGuardFlags();
  let eligible = store.accounts.filter((a) => {
    if (a.provider.toLowerCase() !== normalizedProvider) return false;
    if (!a.isActive) return false;
    if (a.needsReauth) return false;
    if (a.healthStatus === "needs_reauth") return false;
    if (a.expiresAt && new Date(a.expiresAt).getTime() <= now) return false;
    const cooldownUntil = cooldownTimestamp(a.cooldownUntil);
    if (cooldownUntil !== undefined && cooldownUntil > now) return false;
    // Known daily quota, INCLUDING in-flight reservations, is the eligibility
    // boundary. Without the reservation term, a concurrent burst could admit
    // every request against the same remaining quota.
    if (guards.quotaReservation && a.dailyTokenQuota > 0) {
      const reserved = peekReservedTokensShared(a.id, now);
      if (a.usedTokensToday + reserved >= a.dailyTokenQuota) return false;
    }
    // An account whose per-minute window is full is skipped before attempting
    // it, so a free-tier credential is never hammered into an upstream 429.
    if (guards.rpmGuard && !peekAccountRateLimitShared(a.id, a.rpmLimit, now).allowed) return false;
    return true;
  });

  if (pinnedAccountId) {
    const pinned = eligible.filter((a) => a.id === pinnedAccountId);
    const others = eligible.filter((a) => a.id !== pinnedAccountId);
    eligible = [...pinned, ...others];
  } else if (strategy === "least_used") {
    eligible.sort((a, b) => a.usedTokensToday - b.usedTokensToday || a.priority - b.priority);
  } else if (strategy === "priority_failover") {
    eligible.sort((a, b) => a.priority - b.priority || a.consecutiveErrors - b.consecutiveErrors);
  } else if (strategy === "health_based") {
    eligible.sort((a, b) => {
      const trustA = computeTrustScore(a, now);
      const trustB = computeTrustScore(b, now);
      return trustB - trustA || a.consecutiveErrors - b.consecutiveErrors || a.priority - b.priority;
    });
  } else if (strategy === "free_first") {
    const spec = findProviderSpec(normalizedProvider);
    const providerIsFree = spec?.category === "free_tier" || spec?.category === "local_gpu";
    eligible.sort((a, b) => {
      // The provider is fixed for this call, so provider tier is identical
      // across candidates; keyless/local accounts are preferred within it.
      const freeA = providerIsFree || a.authType === "keyless" || a.authType === "custom_gpu" ? 0 : 1;
      const freeB = providerIsFree || b.authType === "keyless" || b.authType === "custom_gpu" ? 0 : 1;
      return (
        freeA - freeB || computeTrustScore(b, now) - computeTrustScore(a, now) || a.priority - b.priority
      );
    });
  } else if (strategy === "quota_aware_priority") {
    const rank = (a: ProviderAccount) => {
      if (a.dailyTokenQuota <= 0) return { bucket: 1, ratio: 0 };
      const remaining = Math.max(
        0,
        a.dailyTokenQuota - a.usedTokensToday - peekReservedTokensShared(a.id, now)
      );
      const ratio = remaining / a.dailyTokenQuota;
      return { bucket: ratio > 0.15 ? 0 : 2, ratio };
    };
    eligible.sort((a, b) => {
      const ra = rank(a);
      const rb = rank(b);
      return ra.bucket - rb.bucket || rb.ratio - ra.ratio || a.priority - b.priority;
    });
  } else if (strategy === "weighted") {
    // Select one weighted primary instead of merely sorting by a score and
    // always choosing the same account. The remaining eligible accounts stay
    // in the attempt list so a real upstream failure can still fail over.
    const weightOf = (account: ProviderAccount) => Math.max(1, Math.floor(Number(account.weight) || 100));
    const totalWeight = eligible.reduce((sum, account) => sum + weightOf(account), 0);
    if (totalWeight > 0) {
      const cursor = weightedRotationCursor.get(normalizedProvider) || 0;
      const tick = cursor % totalWeight;
      let cumulative = 0;
      let selected = eligible[0];
      for (const account of eligible) {
        cumulative += weightOf(account);
        if (tick < cumulative) {
          selected = account;
          break;
        }
      }
      weightedRotationCursor.set(normalizedProvider, (tick + 1) % totalWeight);
      eligible = [selected, ...eligible.filter((account) => account.id !== selected.id)];
    }
  } else {
    eligible.sort((a, b) => a.priority - b.priority || a.id.localeCompare(b.id));
    if (eligible.length > 1) {
      const idx = (roundRobinCursor.get(normalizedProvider) || 0) % eligible.length;
      roundRobinCursor.set(normalizedProvider, idx + 1);
      eligible = [...eligible.slice(idx), ...eligible.slice(0, idx)];
    }
  }

  const results: Array<{ account?: ProviderAccount; apiKey: string; baseUrl?: string }> = eligible.map(
    (rec) => {
      const { encryptedSecret, ...pub } = rec;
      const secret = decryptSecret(encryptedSecret);
      return {
        account: pub,
        apiKey: secret,
        baseUrl: rec.baseUrl || spec?.defaultBaseUrl
      };
    }
  );

  // Fallback to server environment variable only when the operator explicitly
  // opts in. Without this gate, anyone holding a low-privilege ALO key could
  // relay requests onto the server's own provider credentials (audit finding #6):
  // they would spend the operator's quota and bill, with no account of their own.
  const envFallbackAllowed = process.env.ALO_ALLOW_ENV_CREDENTIALS === "true";

  // Fallback to server environment variable only if NO explicit pool accounts exist for this provider
  // (or if they don't already cover that env key) AND the provider is enabled.
  const envMap: Record<string, string | undefined> = {
    openai: process.env.OPENAI_API_KEY,
    anthropic: process.env.ANTHROPIC_API_KEY,
    openrouter: process.env.OPENROUTER_API_KEY,
    google: process.env.GEMINI_API_KEY,
    "gemini-openai": process.env.GEMINI_API_KEY,
    groq: process.env.GROQ_API_KEY,
    deepseek: process.env.DEEPSEEK_API_KEY,
    nvidia: process.env.NVIDIA_API_KEY,
    mistral: process.env.MISTRAL_API_KEY,
    together: process.env.TOGETHER_API_KEY,
    xai: process.env.XAI_API_KEY,
    huggingface: process.env.HF_TOKEN || process.env.HUGGINGFACE_API_KEY,
    cerebras: process.env.CEREBRAS_API_KEY
  };

  const envKey = envMap[normalizedProvider];
  // The env key is the LAST resort: it must never enter the candidate list while
  // an explicit pool account (Browser Vault or dashboard) can serve the request.
  const hasExplicitAccount = results.some((r) => r.account?.id && !String(r.account.id).startsWith("env-"));
  if (
    envFallbackAllowed &&
    !hasExplicitAccount &&
    envKey &&
    envKey.trim() &&
    !results.some((r) => r.apiKey === envKey.trim())
  ) {
    results.push({
      account: {
        id: `env-${normalizedProvider}`,
        provider: normalizedProvider,
        label: `Server ENV (${normalizedProvider.toUpperCase()})`,
        authType: "api_key",
        keyPreview: maskKey(envKey),
        baseUrl: normalizedProvider === "google" ? undefined : spec?.defaultBaseUrl,
        priority: 99,
        weight: 50,
        rpmLimit: 60,
        dailyTokenQuota: 2000000,
        usedTokensToday: 0,
        requestsToday: 0,
        successCount: 0,
        errorCount: 0,
        consecutiveErrors: 0,
        healthStatus: "healthy",
        isActive: true,
        createdAt: new Date().toISOString()
      },
      apiKey: envKey.trim(),
      baseUrl: normalizedProvider === "google" ? undefined : spec?.defaultBaseUrl
    });
  }

  return results;
}

function normalizeEpochTimestamp(value: unknown): number | undefined {
  let timestamp: number;
  if (typeof value === "number" && Number.isFinite(value)) {
    timestamp = value;
  } else if (typeof value === "string" && value.trim()) {
    const raw = value.trim();
    if (/^\d+(\.\d+)?$/.test(raw)) timestamp = Number(raw);
    else timestamp = Date.parse(raw);
  } else {
    return undefined;
  }
  if (!Number.isFinite(timestamp)) return undefined;
  // Provider headers commonly use epoch seconds; internal cooldowns use ms.
  if (timestamp > 0 && timestamp < 100_000_000_000) timestamp *= 1000;
  return timestamp;
}

function providerResetTimestamp(value: unknown, now = Date.now()): number | undefined {
  const timestamp = normalizeEpochTimestamp(value);
  if (timestamp === undefined || timestamp <= now) return undefined;
  // Keep a provider from pinning an account forever while still honoring the
  // reported reset whenever it is within the normal rotation safety bound.
  return Math.min(timestamp, now + 6 * 60 * 60 * 1000);
}

function cooldownTimestamp(value: unknown): number | undefined {
  return normalizeEpochTimestamp(value);
}

export async function recordAccountOutcome(params: {
  accountId?: string;
  success: boolean;
  tokensUsed: number;
  statusCode?: number;
  errorMsg?: string;
  rateLimitQuota?: Partial<ConfirmedProviderQuota>;
  /** Normalized failure code; derived from statusCode/errorMsg when omitted. */
  reasonCode?: RotationReasonCode;
  /** Provider-stated Retry-After deadline, honored for cooldowns. */
  retryAfterMs?: number;
  /** false for request-scoped failures (model/parameter mismatch). */
  accountFault?: boolean;
}): Promise<void> {
  if (!params.accountId || params.accountId.startsWith("env-") || params.accountId.startsWith("keyless-")) {
    return;
  }
  return mutateGatewayStore(async (store) => {
    const idx = store.accounts.findIndex((a) => a.id === params.accountId);
    if (idx < 0) return;

    const acct = store.accounts[idx];
    const previousHealth = acct.healthStatus || "unverified";
    rollDailyUsageWindow(acct);
    acct.requestsToday += 1;
    acct.lastUsedAt = new Date().toISOString();

    if (params.rateLimitQuota) {
      acct.providerQuota = {
        ...(acct.providerQuota || { exposure: "rate_limit_headers" }),
        ...params.rateLimitQuota
      };
    }

    if (params.success) {
      acct.successCount += 1;
      acct.consecutiveErrors = 0;
      acct.cooldownUntil = undefined;
      acct.lastError = undefined;
      acct.healthStatus = "healthy";
      // A successful authenticated call proves the credential is valid again,
      // so a stale re-auth flag must not keep the account out of rotation
      // forever after the operator replaced the key.
      acct.needsReauth = false;
      acct.usedTokensToday += Math.max(0, params.tokensUsed);
      if (previousHealth !== "healthy") {
        store.rotation.events.unshift({
          id: `rot-${crypto.randomBytes(5).toString("hex")}`,
          timestamp: new Date().toISOString(),
          provider: acct.provider,
          accountId: acct.id,
          accountLabel: acct.label,
          action: "recover",
          reasonCode: "success",
          healthStatus: "healthy",
          previousHealthStatus: previousHealth,
          confidence: 0.9,
          rationale: `Recovered from "${previousHealth}" after a successful request.`,
          source: "request_outcome"
        });
        trimRotationEvents(store);
      }
      return;
    }

    const classified = classifyUpstreamOutcome({
      statusCode: params.statusCode,
      errorMessage: params.errorMsg,
      retryAfterHeader: undefined
    });
    const reasonCode = params.reasonCode || classified.reasonCode;
    const accountFault = params.accountFault ?? classified.accountFault;
    const providerResetAt = providerResetTimestamp(params.rateLimitQuota?.resetAt);
    const retryAfterMs =
      params.retryAfterMs ??
      (providerResetAt !== undefined ? Math.max(0, providerResetAt - Date.now()) : classified.retryAfterMs);
    const decision = evaluateAccountHealth({
      account: acct,
      outcome: {
        ...classified,
        reasonCode,
        accountFault,
        requiresReauth: classified.requiresReauth,
        quotaExhausted: classified.quotaExhausted,
        retryable: classified.retryable,
        retryAfterMs
      },
      failureStreak: accountFault ? (acct.consecutiveErrors || 0) + 1 : undefined,
      failureThreshold: 2,
      now: Date.now()
    });

    acct.errorCount += 1;
    acct.lastError = redactSecretsInText(params.errorMsg || "Request failed").slice(0, 180);

    // A request-scoped failure (unknown model, invalid payload) says nothing
    // about the credential: never cool the account down for it.
    if (!accountFault) {
      acct.healthStatus = previousHealth;
      return;
    }

    acct.consecutiveErrors = (acct.consecutiveErrors || 0) + 1;
    const nextHealth = decision.healthStatus;
    if (decision.cooldownUntil !== undefined) {
      acct.cooldownUntil = providerResetAt ?? decision.cooldownUntil;
    }
    if (nextHealth === "needs_reauth") {
      acct.needsReauth = true;
      // A revoked credential cannot recover by waiting: clear any cooldown so
      // the account reports exactly one actionable state (re-auth required).
      acct.cooldownUntil = undefined;
    }
    if (nextHealth === "healthy") acct.cooldownUntil = undefined;
    acct.healthStatus = nextHealth;

    const changed = previousHealth !== nextHealth || decision.cooldownUntil !== undefined;
    if (changed) {
      store.rotation.events.unshift({
        id: `rot-${crypto.randomBytes(5).toString("hex")}`,
        timestamp: new Date().toISOString(),
        provider: acct.provider,
        accountId: acct.id,
        accountLabel: acct.label,
        action: decision.action,
        reasonCode: decision.reasonCode,
        healthStatus: nextHealth,
        previousHealthStatus: previousHealth,
        cooldownUntil: acct.cooldownUntil,
        retryAfterMs: params.retryAfterMs,
        confidence: decision.confidence,
        rationale: decision.rationale,
        detail: acct.lastError,
        source: "request_outcome"
      });
      trimRotationEvents(store);
    }
  });
}

function trimRotationEvents(store: GatewayStoreFile): void {
  if (store.rotation.events.length > MAX_ROTATION_EVENTS) {
    store.rotation.events = store.rotation.events.slice(0, MAX_ROTATION_EVENTS);
  }
}

export async function recordQuotaLedgerEntry(entry: QuotaLedgerEntry): Promise<void> {
  return mutateGatewayStore(async (store) => {
    const cleanEntry: QuotaLedgerEntry = {
      ...entry,
      errorMessage: entry.errorMessage ? redactSecretsInText(entry.errorMessage) : undefined
    };
    store.ledger.unshift(cleanEntry);
    if (store.ledger.length > 500) {
      store.ledger = store.ledger.slice(0, 500);
    }

    const keyIdx = store.keys.findIndex((k) => k.id === entry.aloKeyId);
    if (keyIdx >= 0) {
      rollDailyUsageWindow(store.keys[keyIdx]);
      store.keys[keyIdx].requestsCount += 1;
      store.keys[keyIdx].usedTokensToday += (entry.inputTokens || 0) + (entry.outputTokens || 0);
      store.keys[keyIdx].spentUsd = Number(
        ((store.keys[keyIdx].spentUsd || 0) + (entry.estimatedCostUsd || 0)).toFixed(6)
      );
      store.keys[keyIdx].lastUsedAt = entry.timestamp;
      cleanEntry.projectScope = cleanEntry.projectScope || store.keys[keyIdx].projectScope;
    }

    if (entry.comboId) {
      const comboIdx = store.combos.findIndex((c) => c.id === entry.comboId);
      if (comboIdx >= 0) {
        store.combos[comboIdx].requestsCount += 1;
      }
    }
  });
}

export async function upsertSmartCombo(
  combo: Omit<SmartCombo, "createdAt" | "requestsCount"> & { createdAt?: string; requestsCount?: number }
): Promise<SmartCombo> {
  return mutateGatewayStore(async (store) => {
    const cleanId = combo.id.trim();
    const idx = store.combos.findIndex((c) => c.id === cleanId);
    const next: SmartCombo = {
      ...combo,
      id: cleanId,
      isStableAlias: idx >= 0 ? store.combos[idx].isStableAlias : combo.isStableAlias,
      isBuiltIn: idx >= 0 ? store.combos[idx].isBuiltIn : combo.isBuiltIn,
      requestsCount: idx >= 0 ? store.combos[idx].requestsCount : combo.requestsCount || 0,
      createdAt: idx >= 0 ? store.combos[idx].createdAt : combo.createdAt || new Date().toISOString()
    };
    if (idx >= 0) {
      store.combos[idx] = next;
    } else {
      store.combos.unshift(next);
    }

    await appendAuditLog({
      action: "route.update",
      actor: "admin",
      targetType: "route",
      targetId: cleanId,
      summary: `Updated route "${cleanId}" -> targets: ${next.targets.map((t) => `${t.provider}:${t.model}`).join(" -> ")}`,
      status: "ok"
    });

    return next;
  });
}

export async function deleteSmartCombo(id: string): Promise<boolean> {
  return mutateGatewayStore(async (store) => {
    const target = store.combos.find((c) => c.id === id);
    if (!target) return false;
    store.combos = store.combos.filter((c) => c.id !== id);

    await appendAuditLog({
      action: "route.delete",
      actor: "admin",
      targetType: "route",
      targetId: id,
      summary: `Deleted custom route "${id}".`,
      status: "ok"
    });
    return true;
  });
}

export async function upsertVideoJob(job: VideoJobRecord): Promise<VideoJobRecord> {
  return mutateGatewayStore(async (store) => {
    const idx = store.videoJobs.findIndex((j) => j.id === job.id);
    if (idx >= 0) {
      store.videoJobs[idx] = job;
    } else {
      store.videoJobs.unshift(job);
      if (store.videoJobs.length > 100) store.videoJobs = store.videoJobs.slice(0, 100);
    }
    return job;
  });
}

export function getVideoJob(id: string): VideoJobRecord | undefined {
  const store = loadGatewayStore();
  return store.videoJobs.find((j) => j.id === id);
}

export async function upsertProxyNode(proxy: ProxyPoolNode): Promise<ProxyPoolNode> {
  return mutateGatewayStore(async (store) => {
    const idx = store.proxies.findIndex((p) => p.id === proxy.id);
    if (idx >= 0) {
      store.proxies[idx] = proxy;
    } else {
      store.proxies.push(proxy);
    }
    return proxy;
  });
}

export async function deleteProxyNode(id: string): Promise<boolean> {
  return mutateGatewayStore(async (store) => {
    const before = store.proxies.length;
    store.proxies = store.proxies.filter((p) => p.id !== id);
    if (store.proxies.length === before) return false;
    return true;
  });
}

export async function updateTunnelConfig(patch: Partial<TunnelBridgeConfig>): Promise<TunnelBridgeConfig> {
  return mutateGatewayStore(async (store) => {
    store.tunnel = {
      ...store.tunnel,
      ...patch
    };

    await appendAuditLog({
      action: "security.tunnel_update",
      actor: "admin",
      targetType: "security",
      targetId: "tunnel",
      summary: `Updated gateway tunnel/defaults (provider=${store.tunnel.tunnelProvider}, compression=${store.tunnel.defaultCompression}).`,
      status: "ok"
    });
    return store.tunnel;
  });
}

export async function clearQuotaLedger(): Promise<void> {
  return mutateGatewayStore(async (store) => {
    store.ledger = [];

    await appendAuditLog({
      action: "gateway.clear_ledger",
      actor: "admin",
      targetType: "gateway",
      targetId: "ledger",
      summary: "Cleared gateway request quota ledger.",
      status: "ok"
    });
  });
}
