// API for the Photoshop extension (photoshop-extension/).
//
//   GET  /api/ps/options                 Memorial option lists (clothing, lipstick, blush, hair…)
//   POST /api/ps/sessions                "Tạo phiên": open a session for one Photoshop document
//   GET  /api/ps/sessions/:id            session status
//   POST /api/ps/sessions/:id/process    AI on the selected layer's pixels → image for a new layer
//                                        (transparent cut-out, or a Memorial-style background), using
//                                        exactly the Memorial editor's prompt (server/memorialPrompt.ts)
//   POST /api/ps/sessions/:id/complete   "Hoàn thành": save the finished document to Memorial
//                                        (Apps Script/Drive + local store, MPddmmyyNNN ID)
//
// If PS_EXTENSION_TOKEN is set, every /api/ps request must send it in `x-memorial-token`.

import type express from "express";
import type { GoogleGenAI } from "@google/genai";
import crypto from "crypto";
import { DEFAULT_CONFIG, normalizeScriptUrl } from "../services/configService";
import { AppConfig, BeautySettings, PsAiOptions, PsBackgroundMode, PhotoSize } from "../types";
import { buildMemorialPrompt } from "./memorialPrompt";
import {
  KeyColorId, KEY_COLORS, decodeImage, encodePngDataUrl, keyOut, suggestKeyColor, normalizeMatte, MatteOptions, RgbaImage
} from "../services/chromaKey";

export interface PhotoshopRouteDeps {
  getAI: () => GoogleGenAI;
  generateImage: (ai: GoogleGenAI, model: string, parts: any[], imageConfig?: { aspectRatio?: string; imageSize?: string }) => Promise<string>;
  sendAiError: (res: express.Response, error: any) => void;
  /** Stores a photo in the server's local store; issues a new MPddmmyyNNN ID when `id` is empty. */
  savePhotoLocally: (photo: { id?: string; dataUrl: string; timestamp: number; settings: any }) => string;
}

interface PsSession {
  id: string;
  createdAt: number;
  updatedAt: number;
  status: "active" | "completed";
  documentName: string;
  width: number;
  height: number;
  runs: number;
  photoId?: string;
}

const PS_MODEL = process.env.PS_AI_MODEL || "gemini-3-pro-image";
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const SAVE_TIMEOUT_MS = 90000;
const PHOTO_SIZES = Object.values(PhotoSize) as string[];
const BACKGROUND_MODES: PsBackgroundMode[] = ["transparent", "original", "white", "blue", "gray", "custom"];

const clampPct = (v: unknown, max = 100) => (typeof v === "number" && isFinite(v) ? Math.min(Math.max(v, 0), max) : 0);
const isHex = (v: unknown): v is string => typeof v === "string" && /^#[0-9a-fA-F]{6}$/.test(v);
// The extension zip (and old admin settings) still carry the LEGACY deployment URL, which runs the
// old script and no longer works; map it to the current default so nobody has to repackage/re-enter it.
const scriptUrlFrom = (override?: unknown) =>
  normalizeScriptUrl(
    (typeof override === "string" && /^https:\/\//.test(override.trim()) ? override.trim() : "") ||
    process.env.MEMORIAL_SCRIPT_URL ||
    DEFAULT_CONFIG.googleScriptUrl ||
    ""
  );

async function callAppsScript(url: string, action: string, payload: Record<string, any>, timeoutMs: number): Promise<any> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ action, ...payload, _t: Date.now() }),
      redirect: "follow",
      signal: controller.signal,
    });
    const text = (await response.text()).trim();
    if (!text || text.startsWith("<")) return { success: false, error: "Apps Script returned HTML instead of JSON" };
    return JSON.parse(text);
  } catch (err: any) {
    return { success: false, error: err?.message || String(err) };
  } finally {
    clearTimeout(timer);
  }
}

export function registerPhotoshopRoutes(app: express.Express, deps: PhotoshopRouteDeps) {
  const sessions = new Map<string, PsSession>();

  // --- auth (optional shared token) ---
  app.use("/api/ps", (req, res, next) => {
    const token = process.env.PS_EXTENSION_TOKEN;
    if (token && req.get("x-memorial-token") !== token) {
      return res.status(401).json({ error: "Sai mã truy cập (x-memorial-token)." });
    }
    next();
  });

  // --- Memorial option lists, from the cloud config when reachable (cached 5 min) ---
  const optionsCache = new Map<string, { at: number; config: AppConfig; source: "cloud" | "default" }>();
  const loadConfig = async (surl?: unknown) => {
    const url = scriptUrlFrom(surl);
    const cached = optionsCache.get(url);
    if (cached && Date.now() - cached.at < 5 * 60 * 1000) return cached;
    let entry: { at: number; config: AppConfig; source: "cloud" | "default" } = { at: Date.now(), config: DEFAULT_CONFIG, source: "default" };
    if (url) {
      const result = await callAppsScript(url, "getConfig", {}, 10000);
      if (result?.success && result.config) entry = { at: Date.now(), config: { ...DEFAULT_CONFIG, ...result.config }, source: "cloud" };
    }
    optionsCache.set(url, entry);
    return entry;
  };

  app.get("/api/ps/options", async (req, res) => {
    const { config, source } = await loadConfig(req.query.surl);
    res.json({
      source,
      shopName: config.shopName,
      clothingOptions: (config.clothingOptions || []).map(({ id, label, gender, icon, prompt }) => ({ id, label, gender, icon, prompt })),
      lipstickOptions: config.lipstickOptions || [],
      blushOptions: config.blushOptions || [],
      hairColorOptions: config.hairColorOptions || [],
      backgroundConfig: (config.backgroundConfig || []).filter(b => !b.isGradient),
      sizes: PHOTO_SIZES,
    });
  });

  // --- sessions ---
  const getSession = (req: express.Request, res: express.Response): PsSession | null => {
    const session = sessions.get(String(req.params.id));
    if (!session) {
      res.status(404).json({ error: "Phiên không tồn tại hoặc đã hết hạn. Hãy tạo phiên mới." });
      return null;
    }
    return session;
  };

  app.post("/api/ps/sessions", (req, res) => {
    const now = Date.now();
    for (const [id, s] of sessions) if (now - s.updatedAt > SESSION_TTL_MS) sessions.delete(id);
    const { documentName, width, height } = req.body || {};
    const session: PsSession = {
      id: crypto.randomBytes(4).toString("hex").toUpperCase(),
      createdAt: now,
      updatedAt: now,
      status: "active",
      documentName: String(documentName || "Untitled").slice(0, 200),
      width: Number(width) || 0,
      height: Number(height) || 0,
      runs: 0,
    };
    sessions.set(session.id, session);
    console.log(`[PS] Session ${session.id} created for "${session.documentName}"`);
    res.json({ session });
  });

  app.get("/api/ps/sessions/:id", (req, res) => {
    const session = getSession(req, res);
    if (session) res.json({ session });
  });

  // --- AI on the selected layer ---
  app.post("/api/ps/sessions/:id/process", async (req, res) => {
    const session = getSession(req, res);
    if (!session) return;
    if (session.status !== "active") return res.status(409).json({ error: "Phiên đã hoàn thành. Hãy tạo phiên mới." });
    try {
      const { imageBase64, options, keyColor, matte } = req.body || {};
      if (typeof imageBase64 !== "string" || !imageBase64) return res.status(400).json({ error: "Thiếu ảnh của layer." });

      let input;
      try {
        input = decodeImage(imageBase64);
      } catch {
        return res.status(400).json({ error: "Ảnh layer phải là PNG hoặc JPEG." });
      }

      const o = normalizeOptions(options);
      const transparent = o.background === "transparent";
      const key: KeyColorId | null = transparent
        ? (keyColor === "green" || keyColor === "magenta" || keyColor === "blue" ? keyColor : suggestKeyColor(input))
        : null;
      const prompt = buildPrompt(o, key ? KEY_COLORS[key].hex : null);
      const mime = /^data:(image\/[\w.+-]+);base64,/.exec(imageBase64)?.[1] || "image/png";
      const data = imageBase64.replace(/^data:image\/[\w.+-]+;base64,/, "");

      console.log(`[PS] Session ${session.id} run ${session.runs + 1}: ${input.width}x${input.height}, bg=${o.background}${key ? `, key=${key}` : ""}, model=${PS_MODEL}`);
      // Ask for the supported aspect ratio closest to the layer's so the result lines up with it.
      const raw = await deps.generateImage(deps.getAI(), PS_MODEL, [
        { inlineData: { mimeType: mime, data } },
        { text: prompt },
      ], {
        aspectRatio: nearestAspectRatio(input.width, input.height),
        ...(PS_MODEL.includes("pro") ? { imageSize: "2K" } : {}),
      });

      let image = raw;
      let width = 0, height = 0;
      if (key) {
        const keyed = keyOut(decodeImage(raw), key, normalizeMatte(matte as Partial<MatteOptions>));
        markCorners(keyed);
        image = encodePngDataUrl(keyed);
        width = keyed.width; height = keyed.height;
      } else {
        try { const d = decodeImage(raw); width = d.width; height = d.height; } catch { /* size is informative only */ }
      }

      session.runs += 1;
      session.updatedAt = Date.now();
      res.json({ image, transparent, keyColor: key, width, height, run: session.runs });
    } catch (error: any) {
      deps.sendAiError(res, error);
    }
  });

  // --- finish: push the finished document to Memorial ---
  app.post("/api/ps/sessions/:id/complete", async (req, res) => {
    const session = getSession(req, res);
    if (!session) return;
    const { dataUrl, size, googleScriptUrl } = req.body || {};
    if (typeof dataUrl !== "string" || !/^data:image\/(png|jpeg);base64,/.test(dataUrl)) {
      return res.status(400).json({ error: "Thiếu ảnh hoàn chỉnh (PNG/JPEG)." });
    }

    const timestamp = Date.now();
    const settings = buildPhotoSettings(PHOTO_SIZES.includes(size) ? size : PhotoSize.SIZE_20X30, session.id);
    // Re-finishing the same session overwrites its photo instead of issuing a new ID.
    let photoId: string | undefined = session.photoId;
    let savedToCloud = false;
    let cloudError: string | undefined;

    const url = scriptUrlFrom(googleScriptUrl);
    if (url) {
      const result = await callAppsScript(url, "savePhoto", {
        id: photoId, autoId: !photoId, dataUrl, settings, timestamp,
      }, SAVE_TIMEOUT_MS);
      if (result?.success && result.id) {
        photoId = String(result.id);
        savedToCloud = true;
      } else {
        cloudError = result?.error || "Apps Script không lưu được ảnh";
        console.warn(`[PS] Session ${session.id}: cloud save failed: ${cloudError}`);
      }
    }

    try {
      photoId = deps.savePhotoLocally({ id: photoId, dataUrl, timestamp, settings });
    } catch (err: any) {
      if (!savedToCloud) return res.status(500).json({ error: `Không lưu được ảnh: ${err?.message || err}` });
    }

    session.status = "completed";
    session.photoId = photoId;
    session.updatedAt = Date.now();
    console.log(`[PS] Session ${session.id} completed → ${photoId} (cloud: ${savedToCloud})`);
    res.json({ success: true, id: photoId, savedToCloud, cloudError, viewerPath: `/?photoId=${encodeURIComponent(photoId!)}` });
  });
}

// ---------- helpers ----------

// Gives the four corner pixels at least alpha 1/255 (invisible): Photoshop measures a placed
// layer's bounds from its non-transparent pixels, and the extension needs those bounds to be
// the whole image to line the cut-out up with the source layer.
function markCorners(img: RgbaImage) {
  const { width: w, height: h, data } = img;
  for (const [x, y] of [[0, 0], [w - 1, 0], [0, h - 1], [w - 1, h - 1]]) {
    const i = (y * w + x) * 4 + 3;
    if (data[i] === 0) data[i] = 1;
  }
}

const ASPECT_RATIOS = ["1:1", "2:3", "3:2", "3:4", "4:3", "4:5", "5:4", "9:16", "16:9", "21:9"];
function nearestAspectRatio(w: number, h: number): string {
  const target = Math.log(w / h);
  let best = "1:1", bestDiff = Infinity;
  for (const r of ASPECT_RATIOS) {
    const [a, b] = r.split(":").map(Number);
    const diff = Math.abs(Math.log(a / b) - target);
    if (diff < bestDiff) { best = r; bestDiff = diff; }
  }
  return best;
}

function normalizeOptions(raw: any): PsAiOptions {
  const o = raw || {};
  const tweaks = ["hair_tidy", "clothes_neat", "even_light", "posture_upright"];
  return {
    restorationIntensity: clampPct(o.restorationIntensity),
    colorizeIntensity: clampPct(o.colorizeIntensity),
    sharpenIntensity: clampPct(o.sharpenIntensity),
    faceDetailIntensity: clampPct(o.faceDetailIntensity),
    repairDamage: o.repairDamage !== false,
    gender: o.gender === "male" || o.gender === "female" ? o.gender : undefined,
    age: ["baby", "child", "young", "middle", "old"].includes(o.age) ? o.age : undefined,
    isolateMainSubject: o.isolateMainSubject !== false,
    subjectTweaks: Array.isArray(o.subjectTweaks) ? o.subjectTweaks.filter((t: string) => tweaks.includes(t)) : [],
    clothingPrompt: typeof o.clothingPrompt === "string" ? o.clothingPrompt.slice(0, 300) : undefined,
    subjectPrompt: typeof o.subjectPrompt === "string" ? o.subjectPrompt.slice(0, 1000) : undefined,
    smoothSkin: clampPct(o.smoothSkin),
    blemishIntensity: clampPct(o.blemishIntensity),
    lipstickColor: typeof o.lipstickColor === "string" ? o.lipstickColor : "none",
    lipstickIntensity: clampPct(o.lipstickIntensity),
    blushColor: typeof o.blushColor === "string" ? o.blushColor : "none",
    blushIntensity: clampPct(o.blushIntensity),
    eyebrowIntensity: clampPct(o.eyebrowIntensity),
    eyelashIntensity: clampPct(o.eyelashIntensity),
    contourIntensity: clampPct(o.contourIntensity),
    hairColor: typeof o.hairColor === "string" ? o.hairColor : "original",
    background: BACKGROUND_MODES.includes(o.background) ? o.background : "transparent",
    customBackgroundColor: isHex(o.customBackgroundColor) ? o.customBackgroundColor : undefined,
  };
}

// Subject tweaks are sent to Memorial's prompt as part of its SPECIAL INSTRUCTIONS block,
// the same text the extension's compatibility mode sends.
const SUBJECT_TWEAKS: Record<string, string> = {
  hair_tidy: "Tidy stray and flyaway hairs while keeping exactly the same hairstyle, parting, length and hairline.",
  clothes_neat: "Make the existing clothing look clean and neatly pressed without changing its design, colour or cut.",
  even_light: "Even out harsh or one-sided lighting on the face and body into soft, frontal studio light, without changing any feature.",
  posture_upright: "Level tilted shoulders and straighten the collar slightly so the portrait looks upright and formal; keep head pose, gaze and expression unchanged.",
};

/**
 * Maps the extension's options onto the Memorial editor's request (/api/gemini/process) and returns
 * Memorial's own prompt (server/memorialPrompt.ts) — the Photoshop extension uses exactly the same
 * prompt as the Memorial app, in both of its modes. A transparent cut-out puts the subject on a
 * chroma-key colour via Memorial's custom background plus a CUT-OUT MODE note.
 */
export function buildPrompt(o: PsAiOptions, keyHex: string | null): string {
  const beauty: BeautySettings = {
    smoothSkin: o.smoothSkin, blemishIntensity: o.blemishIntensity,
    restorationIntensity: o.restorationIntensity, colorizeIntensity: o.colorizeIntensity,
    sharpenIntensity: o.sharpenIntensity,
    skinToneType: "natural", skinToneIntensity: 0, lighting: 0, contrast: 0,
    lipstickColor: o.lipstickColor || "none", lipstickIntensity: o.lipstickIntensity,
    blushColor: o.blushColor || "none", blushIntensity: o.blushIntensity,
    eyebrowIntensity: o.eyebrowIntensity, eyelashIntensity: o.eyelashIntensity,
    contourIntensity: o.contourIntensity,
    hairVolume: 50, hairColor: o.hairColor || "original", makeupStyle: "natural",
    restorationGender: o.gender, restorationAge: o.age,
    highlightIntensity: 0, shadowIntensity: 0, midtoneIntensity: 0,
  } as BeautySettings;

  const notes: string[] = o.subjectTweaks.map(t => SUBJECT_TWEAKS[t]).filter(Boolean);
  if (keyHex) {
    notes.push(`CUT-OUT MODE: ${o.isolateMainSubject
      ? "the subject is the ONE main person (largest / most central face); every other person, object, text, stamp, frame or paper border is background."
      : "the subject is every person together with what they hold or wear; everything else is background."} Replace the ENTIRE background with one perfectly flat pure ${keyHex} colour: no gradient, shadow, vignette, texture or border. Keep hair edges crisp and do not use ${keyHex}-like colours anywhere on the subject.`);
  }
  if (o.subjectPrompt?.trim()) notes.push(o.subjectPrompt.trim());

  return buildMemorialPrompt({
    bgType: keyHex ? "custom" : o.background,
    customColor: keyHex || (o.background === "custom" ? o.customBackgroundColor : undefined),
    clothingPrompt: o.clothingPrompt?.trim() || undefined,
    beauty,
    customAiPrompt: notes.join(" ").trim() || undefined,
  });
}

function buildPhotoSettings(size: string, sessionId: string) {
  return {
    size,
    background: "original",
    info: { enabled: false, text: "", alignment: "center", fontSize: 20, color: "#000000" },
    beauty: {
      smoothSkin: 0, blemishIntensity: 0, restorationIntensity: 0, colorizeIntensity: 0, sharpenIntensity: 0,
      skinToneType: "natural", skinToneIntensity: 0, lighting: 0, contrast: 0,
      lipstickColor: "none", lipstickIntensity: 0, blushColor: "none", blushIntensity: 0,
      eyebrowIntensity: 0, eyelashIntensity: 0, contourIntensity: 0, hairVolume: 0, makeupStyle: "natural",
      highlightIntensity: 0, shadowIntensity: 0, midtoneIntensity: 0,
      cyanIntensity: 0, magentaIntensity: 0, yellowIntensity: 0, keyIntensity: 0,
    },
    printQuantity: 1,
    origin: "photoshop",
    psSessionId: sessionId,
  };
}
