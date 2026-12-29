import type { Express, NextFunction, Request, RequestHandler, Response } from "express";
import fs from "node:fs";
import path from "node:path";
import multer from "multer";
import ExcelJS from "exceljs";
import { ZipArchive } from "archiver";
import { asyncRoute } from "../core/utils/asyncRoute";
import { resolveContainedPath, safeFileName } from "../core/security/paths";
import { extractPdfText } from "../core/pdf/pdfText";
import {
  describeVaultError,
  isValidProviderId,
  listVaultCredentials,
  readVaultKey,
  removeVaultKey,
  resolveVaultKey,
  saveVaultKey,
} from "../core/security/credentialVault";
import { checkUpstreamUrl } from "../core/security/ssrf";
import { outboundFetch } from "../core/security/outboundTransport";
import { runSandboxedCode } from "../core/security/sandboxRunner";
import { runTool } from "../core/tools/runTool";
import { redactSecretsInText } from "../core/security/redact";
import { verifyAdminToken } from "../core/security/auth";
import { verifyAdminSession } from "./security";
import { runSwarmAgent } from "../core/swarm/swarmRunner";

const UPLOAD_DIR = path.join(process.cwd(), "tmp", "uploads");
const MAX_UPLOAD_BYTES = Number(process.env.MAX_UPLOAD_BYTES || 25 * 1024 * 1024);
const ALLOWED_UPLOAD_EXTENSIONS = new Set([
  "pdf", "docx", "doc", "txt", "md", "csv", "json", "xlsx", "xls", "png", "jpg", "jpeg",
  "gif", "webp", "svg", "zip", "ts", "tsx", "js", "jsx", "py", "go", "rs", "java", "html",
  "css", "xml", "yaml", "yml", "sql", "sh",
]);

fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const upload = multer({
  dest: path.join(UPLOAD_DIR, ".incoming"),
  limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 },
  fileFilter: (_req, file, cb) => {
    const ext = (file.originalname.split(".").pop() || "").toLowerCase();
    if (!ALLOWED_UPLOAD_EXTENSIONS.has(ext)) {
      cb(new Error(`Unsupported file type: .${ext || "(none)"}`));
      return;
    }
    cb(null, true);
  },
});

fs.mkdirSync(path.join(UPLOAD_DIR, ".incoming"), { recursive: true });

type Guard = RequestHandler;
type AsyncHandler = (req: Request, res: Response, next: NextFunction) => unknown;
const handle = (handler: AsyncHandler) => asyncRoute(handler);

function errorMessage(err: unknown): string {
  return redactSecretsInText(String((err as { message?: string })?.message || err || "Request failed"));
}

function uploadExtension(name: string): string {
  return (name.split(".").pop() || "").toLowerCase();
}

function isSensitiveToolPath(value: unknown, depth = 0): boolean {
  if (depth > 4 || value === null || value === undefined) return false;
  if (typeof value === "string") {
    const segments = value.split(/[\\/]+/);
    return segments.some((segment) => segment.startsWith(".env") || segment === ".git");
  }
  if (Array.isArray(value)) return value.some((entry) => isSensitiveToolPath(entry, depth + 1));
  if (typeof value === "object") {
    return Object.entries(value as Record<string, unknown>).some(([key, entry]) =>
      (key === "path" || key === "filePath" || key === "folderPath") && isSensitiveToolPath(entry, depth + 1)
    );
  }
  return false;
}

async function extractUploadText(buffer: Buffer, ext: string): Promise<string> {
  if (ext === "pdf") return (await extractPdfText(buffer)) || "[Empty PDF or no extractable text]";
  if (ext === "docx") {
    const mammoth = await import("mammoth");
    return (await mammoth.extractRawText({ buffer })).value || "[Empty Word Document]";
  }
  if (ext === "xlsx" || ext === "xls") {
    const workbook = new ExcelJS.Workbook();
    // ExcelJS accepts an ArrayBuffer; Buffer's underlying slab can contain
    // unrelated bytes, so copy the exact byte range first.
    const bytes = Uint8Array.from(buffer);
    await workbook.xlsx.load(bytes.buffer as ArrayBuffer);
    let text = "";
    workbook.eachSheet((worksheet) => {
      text += `\n[Sheet: ${worksheet.name}]\n`;
      worksheet.eachRow((row, rowNumber) => {
        const values = Array.isArray(row.values) ? row.values.slice(1) : [];
        text += `Row ${rowNumber}: ${values.map((value) => {
          if (value && typeof value === "object" && "result" in value) return String(value.result || "");
          if (value && typeof value === "object") return JSON.stringify(value);
          return String(value || "");
        }).join(" | ")}\n`;
      });
    });
    return text || "[Empty Excel Document]";
  }
  if (["png", "jpg", "jpeg", "gif", "webp", "svg", "zip", "doc", "xls"].includes(ext)) {
    return `[Binary file: ${ext}; text extraction is not available]`;
  }
  return buffer.toString("utf8");
}

function newUploadId(): string {
  return `file_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function providerModelsUrl(providerId: string): string {
  const urls: Record<string, string> = {
    openai: "https://api.openai.com/v1/models",
    openrouter: "https://openrouter.ai/api/v1/models",
    anthropic: "https://api.anthropic.com/v1/models",
    deepseek: "https://api.deepseek.com/models",
    groq: "https://api.groq.com/openai/v1/models",
    mistral: "https://api.mistral.ai/v1/models",
    together: "https://api.together.xyz/v1/models",
    nvidia: "https://integrate.api.nvidia.com/v1/models",
  };
  return urls[providerId] || "";
}

function customChatTarget(baseUrl: string, format: string): string {
  const clean = String(baseUrl).trim().replace(/\/+$/, "");
  if (format === "ollama-native") return `${clean.replace(/\/(v1|api)(\/.*)?$/, "")}/api/chat`;
  if (format === "anthropic-compatible") {
    return clean.includes("/messages") ? clean : clean.endsWith("/v1") ? `${clean}/messages` : `${clean}/v1/messages`;
  }
  if (!clean.includes("/chat/completions") && !clean.includes("/completions") && !clean.includes("/generateContent")) {
    return clean.endsWith("/v1") ? `${clean}/chat/completions` : `${clean}/v1/chat/completions`;
  }
  return clean;
}

function providerChatTarget(providerId: string, modelId: string): { url: string; body: Record<string, unknown>; headers: Record<string, string> } {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (providerId === "anthropic") {
    return {
      url: "https://api.anthropic.com/v1/messages",
      headers: { ...headers, "anthropic-version": "2023-06-01" },
      body: { model: modelId, max_tokens: 4096, messages: [] },
    };
  }
  if (providerId === "google" || providerId === "gemini") {
    return {
      url: `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelId)}:generateContent`,
      headers,
      body: { contents: [] },
    };
  }
  const base = providerId === "openrouter"
    ? "https://openrouter.ai/api/v1"
    : providerId === "groq" ? "https://api.groq.com/openai/v1" : "https://api.openai.com/v1";
  return { url: `${base}/chat/completions`, body: { model: modelId, messages: [] }, headers };
}

/** Register the legacy browser-control routes without changing their auth contract. */
export function registerLegacyCompatibilityRoutes(app: Express, requireAdmin: Guard): void {
  // Prefix guards are deliberate: these namespaces can mutate the checkout or
  // execute automations, and newly added routes must not accidentally become
  // public merely because their handler has not been registered yet.
  app.use([
    "/api/git",
    "/api/automations",
    "/api/codebase",
    "/api/rules",
    "/api/prompts",
    "/api/sessions",
    "/api/fim",
    "/api/inline-edit",
    "/api/review",
  ], requireAdmin);

  app.get("/api/files/list", requireAdmin, (_req, res) => {
    try {
      const files = fs.existsSync(UPLOAD_DIR)
        ? fs.readdirSync(UPLOAD_DIR, { withFileTypes: true })
          .filter((entry) => entry.isFile() && !entry.name.startsWith("."))
          .map((entry) => {
            const filePath = path.join(UPLOAD_DIR, entry.name);
            const stats = fs.statSync(filePath);
            return {
              id: entry.name,
              name: entry.name.replace(/^\d+-/, ""),
              size: stats.size,
              createdAt: stats.birthtime,
              url: `/api/files/download/${entry.name}`,
            };
          })
        : [];
      files.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
      res.json({ success: true, files });
    } catch (err) {
      res.status(500).json({ success: false, error: errorMessage(err) });
    }
  });

  // This legacy arbitrary-path download was intentionally removed. Keep an
  // explicit response so old clients do not silently fall back to a weaker route.
  app.get("/api/files/download_raw/:b64Path", requireAdmin, (_req, res) => {
    res.status(410).json({ success: false, error: "This endpoint was removed for security reasons. Use /api/files/download/:fileId." });
  });

  app.get("/api/files/download/:fileId", requireAdmin, (req, res) => {
    const resolved = resolveContainedPath(UPLOAD_DIR, req.params.fileId, { mustExist: true });
    if (!resolved || !fs.statSync(resolved).isFile()) return res.status(404).json({ success: false, error: "File not found." });
    res.setHeader("Content-Type", "application/octet-stream");
    res.setHeader("Content-Disposition", `attachment; filename="${safeFileName(req.params.fileId)}"`);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.end(fs.readFileSync(resolved));
  });

  app.get("/api/files/content/:fileId", requireAdmin, (req, res) => {
    const resolved = resolveContainedPath(UPLOAD_DIR, req.params.fileId, { mustExist: true });
    if (!resolved) return res.status(404).json({ success: false, error: "File not found." });
    try {
      return res.json({ content: fs.readFileSync(resolved, "utf8") });
    } catch {
      return res.status(415).json({ success: false, error: "File is not valid UTF-8 text." });
    }
  });

  app.delete("/api/files/:fileId", requireAdmin, (req, res) => {
    const resolved = resolveContainedPath(UPLOAD_DIR, req.params.fileId, { mustExist: true });
    if (!resolved) return res.status(404).json({ success: false, error: "File not found." });
    try {
      fs.unlinkSync(resolved);
      return res.json({ success: true, message: "File deleted successfully." });
    } catch {
      return res.status(500).json({ success: false, error: "Error deleting file." });
    }
  });

  app.post("/api/files/upload", requireAdmin, upload.single("file"), handle(async (req, res) => {
    if (!req.file) return res.status(400).json({ success: false, error: "File upload failed." });
    const ext = uploadExtension(req.file.originalname);
    const id = newUploadId();
    const destination = path.join(UPLOAD_DIR, `${id}.${ext}`);
    try {
      fs.renameSync(req.file.path, destination);
      const buffer = fs.readFileSync(destination);
      let content = "";
      try {
        content = await extractUploadText(buffer, ext);
      } catch (err) {
        content = `[${req.file.originalname}: text extraction failed: ${errorMessage(err)}]`;
      }
      return res.json({
        success: true,
        id,
        fileId: `${id}.${ext}`,
        name: req.file.originalname,
        size: buffer.length,
        type: ext,
        fileUrl: `/api/files/download/${id}.${ext}`,
        content,
      });
    } catch (err) {
      try { fs.unlinkSync(req.file.path); } catch { /* already moved */ }
      return res.status(500).json({ success: false, error: errorMessage(err) });
    }
  }));

  app.post("/api/files/parse", requireAdmin, handle(async (req, res) => {
    const fileName = String(req.body?.fileName || "");
    const fileContent = req.body?.fileContent;
    if (!fileName || fileContent === undefined) return res.status(400).json({ success: false, error: "fileName and fileContent are required." });
    const ext = uploadExtension(fileName);
    if (!ALLOWED_UPLOAD_EXTENSIONS.has(ext)) return res.status(400).json({ success: false, error: "Unsupported file type." });
    let buffer: Buffer;
    if (typeof fileContent === "string" && fileContent.startsWith("data:")) {
      const match = fileContent.match(/^data:[^;]+;base64,(.+)$/s);
      if (!match) return res.status(400).json({ success: false, error: "Invalid data URL." });
      buffer = Buffer.from(match[1], "base64");
    } else if (typeof fileContent === "string") {
      buffer = Buffer.from(fileContent, "utf8");
    } else {
      return res.status(400).json({ success: false, error: "fileContent must be text or a data URL." });
    }
    if (buffer.length > MAX_UPLOAD_BYTES) return res.status(413).json({ success: false, error: "File exceeds the upload limit." });
    const id = newUploadId();
    const destination = path.join(UPLOAD_DIR, `${id}.${ext}`);
    fs.writeFileSync(destination, buffer, { mode: 0o600 });
    let content = "";
    try { content = await extractUploadText(buffer, ext); } catch (err) { content = `[Text extraction failed: ${errorMessage(err)}]`; }
    res.json({ id, name: safeFileName(fileName), size: buffer.length, type: ext, fileUrl: `/api/files/download/${id}.${ext}`, content });
  }));

  app.post("/api/files/generate", requireAdmin, handle(async (req, res) => {
    const type = String(req.body?.type || "").toLowerCase();
    const content = req.body?.content;
    const files = Array.isArray(req.body?.files) ? req.body.files : [];
    const safeName = safeFileName(String(req.body?.name || req.body?.fileName || `export.${type === "zip" ? "zip" : "txt"}`));
    if (type === "zip") {
      const id = newUploadId();
      const destination = path.join(UPLOAD_DIR, `${id}.zip`);
      const output = fs.createWriteStream(destination, { mode: 0o600 });
      const archive = new ZipArchive({ zlib: { level: 9 } });
      archive.pipe(output);
      for (const file of files) {
        if (file && typeof file.name === "string" && typeof file.content === "string") {
          archive.append(Buffer.from(file.content, "utf8"), { name: path.basename(file.name) });
        }
      }
      if (!files.length && typeof content === "string") archive.append(Buffer.from(content), { name: `${safeName.replace(/\.zip$/, "")}.txt` });
      archive.finalize();
      await new Promise<void>((resolve, reject) => {
        output.on("close", () => resolve());
        output.on("error", reject);
        archive.on("error", reject);
      });
      return res.json({ success: true, fileId: `${id}.zip`, fileName: `${id}.zip`, fileUrl: `/api/files/download/${id}.zip` });
    }
    const allowedText = new Set(["txt", "md", "json", "csv", "html", "js", "ts", "tsx", "jsx", "py", "go", "rs", "java", "css", "xml", "yaml", "yml", "sql", "sh"]);
    if (!allowedText.has(type) || typeof content !== "string") return res.status(400).json({ success: false, error: "Unsupported file type or missing content." });
    const id = newUploadId();
    const filename = `${id}.${type}`;
    fs.writeFileSync(path.join(UPLOAD_DIR, filename), content, { mode: 0o600 });
    return res.json({ success: true, fileId: filename, fileName: filename, fileUrl: `/api/files/download/${filename}` });
  }));

  app.get("/api/credentials", requireAdmin, (_req, res) => {
    try {
      const credentials = listVaultCredentials();
      return res.json({ success: true, providers: credentials.map((c) => c.providerId), credentials });
    } catch (err) {
      console.error("[credentials] read failed:", redactSecretsInText(errorMessage(err)));
      return res.status(500).json({ success: false, error: "Could not read the credential vault." });
    }
  });

  app.post("/api/credentials", requireAdmin, handle(async (req, res) => {
    const providerId = String(req.body?.providerId || "").trim().toLowerCase();
    const rawKey = String(req.body?.key || "").trim();
    if (!isValidProviderId(providerId)) return res.status(400).json({ success: false, error: "Invalid provider id." });
    if (!rawKey) return res.status(400).json({ success: false, error: "API key cannot be empty." });
    if (rawKey.length > 4096) return res.status(413).json({ success: false, error: "API key is too long." });
    try {
      await saveVaultKey(providerId, rawKey);
      const credentials = listVaultCredentials();
      return res.json({ success: true, providers: credentials.map((c) => c.providerId), credentials });
    } catch (err) {
      console.error("[credentials] write failed:", describeVaultError(err));
      return res.status(500).json({ success: false, error: "Could not store the credential." });
    }
  }));

  app.delete("/api/credentials/:providerId", requireAdmin, handle(async (req, res) => {
    try {
      const providerId = String(req.params.providerId || "").trim().toLowerCase();
      const removed = await removeVaultKey(providerId);
      const credentials = listVaultCredentials();
      return res.json({ success: true, removed, providers: credentials.map((c) => c.providerId), credentials });
    } catch (err) {
      console.error("[credentials] delete failed:", describeVaultError(err));
      return res.status(500).json({ success: false, error: "Could not remove the credential." });
    }
  }));

  app.post("/api/validate-key", requireAdmin, handle(async (req, res) => {
    const providerId = String(req.body?.providerId || "").trim().toLowerCase();
    let customApiKey = typeof req.body?.customApiKey === "string" ? req.body.customApiKey.trim() : "";
    const authorization = req.headers.authorization;
    if (!customApiKey && typeof authorization === "string") {
      const bearer = authorization.replace(/^Bearer\s+/i, "").trim();
      // The transport credential is not a provider credential. Exclude both
      // generations of ALO keys as well as static and legacy admin sessions.
      if (
        !verifyAdminToken(bearer) &&
        !verifyAdminSession(bearer) &&
        !bearer.startsWith("alo-live-") &&
        !bearer.startsWith("sk-alo-ai-")
      ) customApiKey = bearer;
    }
    if (!customApiKey) customApiKey = readVaultKey(providerId) || "";
    if (!customApiKey) return res.status(400).json({ success: false, error: "API key cannot be empty." });
    if (providerId === "google" || providerId === "gemini") {
      try {
        const response = await outboundFetch("https://generativelanguage.googleapis.com/v1beta/models", {
          headers: { "x-goog-api-key": customApiKey }, timeoutMs: 15000,
        });
        const data = await response.json() as { data?: Array<{ model?: string; name?: string }> };
        return res.json({ success: response.ok, models: (data.data || []).map((m) => ({ id: m.model || m.name, name: m.name || m.model, provider: providerId })) });
      } catch (err) {
        return res.json({ success: false, error: errorMessage(err) });
      }
    }
    const url = providerModelsUrl(providerId);
    if (!url) return res.status(400).json({ success: false, error: "Unsupported provider id." });
    try {
      const headers: Record<string, string> = providerId === "anthropic"
        ? { "x-api-key": customApiKey, "anthropic-version": "2023-01-01" }
        : { authorization: `Bearer ${customApiKey}` };
      const response = await outboundFetch(url, { headers, timeoutMs: 15000 });
      const data = await response.json() as { data?: Array<{ id?: string; name?: string; display_name?: string }> };
      return res.json({ success: response.ok, models: (data.data || []).map((m) => ({ id: m.id, name: m.display_name || m.name || m.id, provider: providerId })) });
    } catch (err) {
      return res.json({ success: false, error: errorMessage(err) });
    }
  }));

  app.post("/api/code/sandbox", requireAdmin, handle(async (req, res) => {
    const code = req.body?.code;
    const language = req.body?.language || "javascript";
    if (!code || typeof code !== "string") return res.status(400).json({ success: false, error: "'code' is required." });
    if (code.length > 64 * 1024) return res.status(413).json({ success: false, error: "Code exceeds the 64KB sandbox limit." });
    if (language !== "javascript" && language !== "typescript") return res.status(400).json({ success: false, error: "Only javascript and typescript are supported." });
    const result = await runSandboxedCode({ code, language });
    if (result.denied) return res.status(403).json({ success: false, error: result.errors });
    if (!result.success) return res.json({ success: false, error: result.errors || "Sandbox execution failed.", logs: result.logs, isolation: result.isolation });
    return res.json({ success: true, logs: result.logs, isolation: result.isolation });
  }));

  app.post("/api/proxy-test", requireAdmin, handle(async (req, res) => {
    const url = req.body?.url;
    const apiKey = typeof req.body?.apiKey === "string" ? req.body.apiKey : "";
    const apiFormat = req.body?.apiFormat || "openai-compatible";
    if (!url || typeof url !== "string") return res.json({ success: false, error: "Server URL is required.", models: [] });
    const cleanUrl = url.trim().replace(/\/+$/, "");
    let targetUrl = cleanUrl;
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (apiFormat === "ollama-native") {
      targetUrl = `${cleanUrl.replace(/\/(v1|api)(\/.*)?$/, "")}/api/tags`;
      if (apiKey) headers.authorization = `Bearer ${apiKey}`;
    } else if (apiFormat === "anthropic-compatible") {
      targetUrl = cleanUrl.endsWith("/models") ? cleanUrl : cleanUrl.endsWith("/v1") ? `${cleanUrl}/models` : `${cleanUrl}/v1/models`;
      if (apiKey) headers["x-api-key"] = apiKey;
      headers["anthropic-version"] = "2023-01-01";
    } else {
      const base = cleanUrl.replace(/\/chat\/completions$/, "").replace(/\/completions$/, "");
      targetUrl = base.endsWith("/models") ? base : base.endsWith("/v1") ? `${base}/models` : `${base}/v1/models`;
      if (apiKey) headers.authorization = `Bearer ${apiKey}`;
    }
    const probe = await checkUpstreamUrl(targetUrl, { allowPrivate: process.env.ALO_ALLOW_PRIVATE_UPSTREAM === "true", allowHttp: true });
    if (!probe.ok) return res.json({ success: false, error: `Refused URL: ${probe.reason}`, models: [] });
    try {
      const response = await outboundFetch(targetUrl, { headers, allowPrivate: process.env.ALO_ALLOW_PRIVATE_UPSTREAM === "true", allowHttp: true, timeoutMs: 15000 });
      const text = await response.text();
      if (!response.ok) return res.json({ success: false, error: `HTTP ${response.status} from ${targetUrl}: ${text.slice(0, 150)}`, models: [] });
      const data = JSON.parse(text) as any;
      const models = Array.isArray(data) ? data : Array.isArray(data?.data) ? data.data : Array.isArray(data?.models) ? data.models : [];
      return res.json({ success: true, resolvedUrl: targetUrl, models: models.map((m: any) => typeof m === "string" ? m : m.id || m.name).filter((m: unknown): m is string => typeof m === "string") });
    } catch (err) {
      return res.json({ success: false, error: errorMessage(err), models: [] });
    }
  }));

  app.post("/api/chat/custom", requireAdmin, handle(async (req, res) => {
    const { baseUrl, customProviderId, modelId, messages, apiFormat = "openai-compatible" } = req.body || {};
    if (!baseUrl || !modelId || !Array.isArray(messages)) return res.status(400).json({ success: false, error: "Missing required fields: baseUrl, modelId, or messages" });
    const apiKey = resolveVaultKey(req.body?.apiKey, String(customProviderId || "").trim());
    const targetUrl = customChatTarget(String(baseUrl), String(apiFormat));
    const allowPrivate = process.env.ALO_ALLOW_PRIVATE_UPSTREAM === "true";
    const probe = await checkUpstreamUrl(targetUrl, { allowPrivate, allowHttp: true });
    if (!probe.ok) return res.status(400).json({ success: false, error: `Refused upstream URL: ${probe.reason}` });
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (apiKey) {
      if (apiFormat === "anthropic-compatible") {
        headers["x-api-key"] = apiKey;
        headers["anthropic-version"] = "2023-01-01";
      } else if (apiFormat === "ollama-native") {
        headers.authorization = `Bearer ${apiKey}`;
      } else headers.authorization = `Bearer ${apiKey}`;
    }
    let body: Record<string, unknown>;
    if (apiFormat === "anthropic-compatible") body = { model: modelId, max_tokens: 4096, messages };
    else if (apiFormat === "ollama-native") body = { model: modelId, messages, stream: false };
    else body = { model: modelId, messages, stream: false };
    try {
      const response = await outboundFetch(targetUrl, {
        method: "POST", headers, body: JSON.stringify(body), allowPrivate, allowHttp: true,
        timeoutMs: Math.min(45000, Math.max(1, Number(req.body?.timeoutMs) || 45000)),
      });
      const text = await response.text();
      if (!response.ok) return res.status(response.status).json({ success: false, error: text.slice(0, 2000) || "Upstream request failed" });
      let data: any;
      try {
        data = JSON.parse(text) as any;
      } catch {
        const html = /^\s*</.test(text);
        return res.status(500).json({ success: false, error: html ? "HTML instead of JSON from upstream." : "Invalid JSON from upstream." });
      }
      if (apiFormat === "ollama-native") {
        const content = data?.message?.content || data?.response || "";
        return res.json({ success: true, content, choices: [{ message: { role: "assistant", content } }], usage: data?.usage });
      }
      if (apiFormat === "anthropic-compatible") {
        const content = Array.isArray(data?.content) ? data.content.filter((block: any) => block.type === "text").map((block: any) => block.text).join("") : "";
        return res.json({ success: true, content, choices: [{ message: { role: "assistant", content } }] });
      }
      return res.json({ success: true, ...data, choices: data?.choices || [{ message: { role: "assistant", content: data?.message?.content || data?.response || "" } }] });
    } catch (err) {
      const message = errorMessage(err);
      const timedOut = /timed?\s*out|timeout/i.test(message);
      return res.status(500).json({ success: false, error: timedOut ? `Upstream request timed out: ${message}` : message });
    }
  }));

  app.post("/api/chat", requireAdmin, handle(async (req, res) => {
    const providerId = String(req.body?.providerId || "openai").toLowerCase();
    const modelId = String(req.body?.modelId || req.body?.model || "gpt-4o-mini");
    const messages = req.body?.messages;
    if (!Array.isArray(messages)) return res.status(400).json({ success: false, error: "messages must be an array." });
    const target = providerChatTarget(providerId, modelId);
    const apiKey = resolveVaultKey(req.body?.apiKey, providerId);
    if (apiKey) {
      if (providerId === "anthropic") target.headers["x-api-key"] = apiKey;
      else if (providerId === "google" || providerId === "gemini") target.headers["x-goog-api-key"] = apiKey;
      else target.headers.authorization = `Bearer ${apiKey}`;
    }
    if (providerId === "google" || providerId === "gemini") target.body = { contents: messages.map((m: any) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: String(m.content || "") }] })) };
    else target.body = { ...target.body, messages };
    try {
      const response = await outboundFetch(target.url, {
        method: "POST", headers: target.headers, body: JSON.stringify(target.body),
        allowPrivate: process.env.ALO_ALLOW_PRIVATE_UPSTREAM === "true", allowHttp: true, timeoutMs: 45000,
      });
      const text = await response.text();
      if (!response.ok) return res.status(response.status).json({ success: false, error: text.slice(0, 2000) || "Upstream request failed" });
      const data = JSON.parse(text) as any;
      const content = data?.choices?.[0]?.message?.content || data?.content?.[0]?.text || data?.candidates?.[0]?.content?.parts?.[0]?.text || "";
      return res.json({ success: true, ...data, content, choices: data?.choices || [{ message: { role: "assistant", content } }] });
    } catch (err) {
      return res.status(502).json({ success: false, error: errorMessage(err) });
    }
  }));

  app.post("/api/tool/run", requireAdmin, handle(async (req, res) => {
    const toolId = req.body?.toolId;
    if (!toolId || typeof toolId !== "string") return res.status(400).json({ success: false, error: "Invalid or missing toolId." });
    if (isSensitiveToolPath(req.body?.input)) return res.status(403).json({ success: false, error: "Access denied to sensitive files." });
    const apiKey = resolveVaultKey(req.body?.apiKey, "openai", "openrouter", "anthropic", "google");
    try {
      const response = await runTool(toolId, req.body?.input || {}, { apiKey });
      if (!response.success) return res.status(500).json({ success: false, error: `Tool response error. ${String(response.error || "").slice(0, 300)}` });
      return res.json({ success: true, result: response.result });
    } catch (err) {
      return res.status(500).json({ success: false, error: `Error executing tool. ${errorMessage(err).slice(0, 300)}` });
    }
  }));

  app.post("/api/swarm/run", requireAdmin, handle(async (req, res) => {
    const taskDescription = req.body?.taskDescription;
    if (!taskDescription || typeof taskDescription !== "string") {
      return res.status(400).json({ success: false, error: "taskDescription is required." });
    }
    const apiKey = resolveVaultKey(req.body?.apiKey, "openai", "openrouter", "anthropic", "google");
    try {
      const result = await runSwarmAgent(taskDescription, apiKey);
      return res.json({ success: true, result });
    } catch (err) {
      return res.status(500).json({ success: false, error: errorMessage(err) });
    }
  }));
}
