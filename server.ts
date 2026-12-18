import express from "express";
import path from "path";
import cors from "cors";
import fs from "fs";
import { createServer as createViteServer } from "vite";
import { GoogleGenAI } from "@google/genai";
import { BackgroundType, BeautySettings } from "./types";
import { registerPhotoshopRoutes } from "./server/photoshopRoutes";
import { buildMemorialPrompt } from "./server/memorialPrompt";

// === LOCAL PERSISTENT PHOTO STORAGE FALLBACK ===
const DATA_DIR = path.join(process.cwd(), ".data");
const PHOTOS_FILE = path.join(DATA_DIR, "photos.json");

interface ServerSavedPhoto {
  id: string;
  dataUrl: string;
  timestamp: number;
  settings?: any;
}

const photoStore = new Map<string, ServerSavedPhoto>();

function initPhotoStorage() {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    if (fs.existsSync(PHOTOS_FILE)) {
      const content = fs.readFileSync(PHOTOS_FILE, "utf-8");
      const list: ServerSavedPhoto[] = JSON.parse(content);
      if (Array.isArray(list)) {
        for (const item of list) {
          if (item && item.id) {
            photoStore.set(item.id, item);
          }
        }
      }
    }
  } catch (err) {
    console.warn("[PhotoStorage] Warning reading photos.json:", err);
  }
}

function persistPhotoStorage() {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    const all = Array.from(photoStore.values())
      .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0))
      .slice(0, 100); // Keep 100 most recent
    fs.writeFileSync(PHOTOS_FILE, JSON.stringify(all), "utf-8");
  } catch (err) {
    console.warn("[PhotoStorage] Warning saving photos.json:", err);
  }
}

initPhotoStorage();

// === PHOTO ID: MP + ddmmyy + NNN (e.g. MP251025001) ===
// "MP" is fixed, ddmmyy is today's date in Vietnam time, NNN is that day's running number
// (001, 002, ...; grows to 4+ digits only if a day exceeds 999 photos).
const lastSeqByDay = new Map<string, number>(); // never hand out a number twice in one process, even after deletes

function todayDdmmyy(): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Ho_Chi_Minh", day: "2-digit", month: "2-digit", year: "2-digit"
  }).formatToParts(new Date());
  const get = (t: string) => parts.find(p => p.type === t)?.value || "";
  return `${get("day")}${get("month")}${get("year")}`;
}

// Synchronous on purpose: Node runs it to completion, so two requests can never get the same number.
function generatePhotoId(): string {
  const day = todayDdmmyy();
  const prefix = `MP${day}`;
  const re = new RegExp(`^${prefix}(\\d{3,})$`);
  let max = lastSeqByDay.get(day) || 0;
  for (const id of photoStore.keys()) {
    const m = re.exec(id);
    if (m) max = Math.max(max, parseInt(m[1], 10));
  }
  const next = max + 1;
  lastSeqByDay.set(day, next);
  return `${prefix}${String(next).padStart(3, "0")}`;
}

async function startServer() {
  const app = express();
  const PORT = process.env.PORT ? Number(process.env.PORT) : 3000;

  app.use(cors());
  app.use(express.json({ limit: "50mb" }));

  // API Routes
  app.get("/api/health", (req, res) => {
    res.json({ status: "ok", totalPhotos: photoStore.size });
  });

  // Local Photo Storage Endpoints (Server Fallback for Cloud Sync)
  app.post("/api/photos", (req, res) => {
    try {
      const { id, dataUrl, settings, timestamp } = req.body;
      if (!dataUrl) {
        return res.status(400).json({ success: false, error: "Missing dataUrl" });
      }
      // No ID sent => this is a new photo: issue the next MPddmmyyNNN ID.
      const photo: ServerSavedPhoto = {
        id: id ? String(id) : generatePhotoId(),
        dataUrl,
        timestamp: Number(timestamp) || Date.now(),
        settings: settings || {}
      };
      photoStore.set(photo.id, photo);
      persistPhotoStorage();
      console.log(`[PhotoStorage] Saved photo ${photo.id} (total: ${photoStore.size})`);
      res.json({ success: true, id: photo.id });
    } catch (err: any) {
      console.error("[PhotoStorage] Save error:", err);
      res.status(500).json({ success: false, error: err.message || "Failed to save photo" });
    }
  });

  app.get("/api/photos/:id", (req, res) => {
    const photo = photoStore.get(req.params.id);
    if (!photo) {
      return res.status(404).json({ success: false, error: "Photo not found" });
    }
    res.json({ success: true, photo });
  });

  app.get("/api/photos", (req, res) => {
    const photos = Array.from(photoStore.values())
      .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0))
      .slice(0, 50);
    res.json({ success: true, photos });
  });

  app.delete("/api/photos/:id", (req, res) => {
    const id = req.params.id;
    const exists = photoStore.has(id);
    if (exists) {
      photoStore.delete(id);
      persistPhotoStorage();
      return res.json({ success: true });
    }
    res.json({ success: false, error: "Not found" });
  });

  // Diagnostic Endpoint for Testing Google Apps Script URL
  app.post("/api/cloud/test", async (req, res) => {
    const { url } = req.body;
    if (!url || typeof url !== "string" || !url.startsWith("http")) {
      return res.status(400).json({
        success: false,
        error: "URL không hợp lệ. Vui lòng nhập link Google Apps Script bắt đầu bằng https://"
      });
    }

    try {
      const testPayload = JSON.stringify({ action: "getConfig", _t: Date.now() });
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 10000);

      const response = await fetch(url.trim(), {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: testPayload,
        redirect: "follow",
        signal: controller.signal
      });
      clearTimeout(timeout);

      const status = response.status;
      const text = await response.text();
      const trimmed = text.trim();
      const isHtml = trimmed.startsWith("<") || trimmed.includes("<!DOCTYPE") || trimmed.includes("<html");

      if (isHtml) {
        if (
          trimmed.includes("找不到網頁") ||
          trimmed.includes("Không tìm thấy") ||
          trimmed.includes("404") ||
          status === 404
        ) {
          return res.json({
            success: false,
            statusCode: status,
            isHtml: true,
            error: "Google trả về 404: Không tìm thấy triển khai Apps Script này. URL có thể đã bị xóa hoặc chưa được tạo bản triển khai mới."
          });
        }
        if (
          trimmed.includes("Sign in") ||
          trimmed.includes("Đăng nhập") ||
          trimmed.includes("accounts.google.com")
        ) {
          return res.json({
            success: false,
            statusCode: status,
            isHtml: true,
            error: "Google yêu cầu đăng nhập: Quyền truy cập Web App chưa được chọn 'Anyone' (Bất kỳ ai)."
          });
        }
        return res.json({
          success: false,
          statusCode: status,
          isHtml: true,
          error: "Google trả về trang HTML thay vì JSON. Vui lòng kiểm tra lại cấu hình Web App trong Google Apps Script."
        });
      }

      try {
        const json = JSON.parse(trimmed);
        return res.json({
          success: true,
          statusCode: status,
          isHtml: false,
          message: "Kết nối Google Apps Script thành công!",
          data: json
        });
      } catch {
        return res.json({
          success: false,
          statusCode: status,
          isHtml: false,
          error: `Dữ liệu trả về không phải JSON hợp lệ: ${trimmed.substring(0, 100)}`
        });
      }
    } catch (err: any) {
      return res.json({
        success: false,
        error: `Không thể kết nối đến Google Apps Script: ${err.message || String(err)}`
      });
    }
  });

  const getAI = () => {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      throw new Error("GEMINI_API_KEY_MISSING");
    }
    return new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        }
      }
    });
  };

  // Runs one image-generation call, falling back to gemini-2.5-flash-image when the
  // requested model is unavailable to this key (403/404), and returns the first image.
  // `imageConfig` (aspect ratio / size) is optional; the fallback model only gets the aspect ratio.
  const generateImage = async (
    ai: GoogleGenAI,
    model: string,
    parts: any[],
    imageConfig?: { aspectRatio?: string; imageSize?: string }
  ): Promise<string> => {
    const run = (m: string, ic?: typeof imageConfig) => ai.models.generateContent({
      model: m,
      contents: [{ role: "user", parts }],
      ...(ic ? { config: { imageConfig: ic } } : {})
    });
    let response;
    try {
      response = await run(model, imageConfig);
    } catch (firstErr: any) {
      const msg = JSON.stringify(firstErr);
      if ((msg.includes("403") || msg.includes("404")) && model !== "gemini-2.5-flash-image") {
        console.warn(`Model ${model} unavailable, falling back to gemini-2.5-flash-image`);
        response = await run("gemini-2.5-flash-image", imageConfig?.aspectRatio ? { aspectRatio: imageConfig.aspectRatio } : undefined);
      } else {
        throw firstErr;
      }
    }
    for (const part of response.candidates?.[0]?.content?.parts || []) {
      if (part.inlineData?.data) {
        return `data:${part.inlineData.mimeType || "image/png"};base64,${part.inlineData.data}`;
      }
    }
    throw new Error("AI không trả về ảnh");
  };

  const sendAiError = (res: express.Response, error: any) => {
    console.error("Processing Error:", error);
    const msg = JSON.stringify(error);
    let status = 500;
    if (msg.includes("429")) status = 429;
    else if (msg.includes("404")) status = 404;
    else if (msg.includes("403")) status = 403;
    res.status(status).json({ error: error.message || "PROCESSING_ERROR" });
  };

  app.post("/api/gemini/process", async (req, res) => {
    try {
      const {
        imageBase64,
        bgType,
        clothingPrompt,
        beauty,
        customColor,
        customAiPrompt,
        model
      }: {
        imageBase64: string;
        bgType: BackgroundType;
        clothingPrompt?: string;
        beauty: BeautySettings;
        customColor?: string;
        customAiPrompt?: string;
        model?: string;
      } = req.body;

      if (!imageBase64) return res.status(400).json({ error: "Missing image" });

      const ai = getAI();
      const cleanBase64 = imageBase64.replace(/^data:image\/\w+;base64,/, "");
      const maskBase64 = beauty.blemishMaskUrl ? beauty.blemishMaskUrl.replace(/^data:image\/\w+;base64,/, "") : null;

      const systemPrompt = buildMemorialPrompt({ bgType, clothingPrompt, beauty, customColor, customAiPrompt, hasMask: !!maskBase64 });

      const targetModel = model || "gemini-3.1-flash-image";
      console.log(`[Gemini Process] Running image generation with model: ${targetModel}`);

      const imageParts = [
        { inlineData: { mimeType: "image/png", data: cleanBase64 } },
        ...(maskBase64 ? [{ inlineData: { mimeType: "image/png", data: maskBase64 } }] : [])
      ];

      const image = await generateImage(ai, targetModel, [...imageParts, { text: systemPrompt }]);
      return res.json({ image });
    } catch (error: any) {
      sendAiError(res, error);
    }
  });

  // Photoshop extension (photoshop-extension/): sessions, AI on the selected layer,
  // and pushing the finished document to Memorial.
  registerPhotoshopRoutes(app, {
    getAI,
    generateImage,
    sendAiError,
    savePhotoLocally: (photo) => {
      const id = photo.id || generatePhotoId();
      photoStore.set(id, { ...photo, id });
      persistPhotoStorage();
      return id;
    },
  });

  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*all", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
