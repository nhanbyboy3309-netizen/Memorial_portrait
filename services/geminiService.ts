
import { BackgroundType, BeautySettings, PhotoSize, RestoreSubjectOptions } from "../types";

/* ======================================================
   DETERMINE APPROPRIATE AI MODEL
   Simple edits (background only) use the fast flash model;
   heavier generative work (restoration/colorize/sharpen,
   makeup, hair, clothing, custom prompts) uses the
   professional-grade pro model for better quality.
====================================================== */
export interface AIModelSelectionResult {
  model: string;
  isComplex: boolean;
  reason: string;
}

const SIMPLE_MODEL = 'gemini-3.1-flash-image';
const COMPLEX_MODEL = 'gemini-3-pro-image';

export const determineAIModel = (
  clothingPrompt: string | undefined,
  beauty: BeautySettings,
  customAiPrompt: string | undefined
): AIModelSelectionResult => {
  const safeBeauty = beauty || ({} as BeautySettings);
  const hasClothing = Boolean(clothingPrompt && clothingPrompt.trim().length > 0);
  const hasRestoration =
    (safeBeauty.restorationIntensity || 0) > 0 ||
    (safeBeauty.colorizeIntensity || 0) > 0 ||
    (safeBeauty.sharpenIntensity || 0) > 0;
  const hasMakeup =
    (safeBeauty.smoothSkin || 0) > 0 ||
    (safeBeauty.blemishIntensity || 0) > 0 ||
    (safeBeauty.lipstickIntensity || 0) > 0 ||
    (safeBeauty.blushIntensity || 0) > 0 ||
    (safeBeauty.eyebrowIntensity || 0) > 0 ||
    (safeBeauty.eyelashIntensity || 0) > 0 ||
    (safeBeauty.contourIntensity || 0) > 0;
  const hasHairEdit =
    (safeBeauty.hairVolume || 0) > 0 ||
    (safeBeauty.hairColor && safeBeauty.hairColor !== 'original');
  const hasCustomPrompt = Boolean(customAiPrompt && customAiPrompt.trim().length > 0);
  const hasBlemishMask = Boolean(safeBeauty.blemishMaskUrl);

  const isComplex = hasClothing || hasRestoration || hasMakeup || hasHairEdit || hasCustomPrompt || hasBlemishMask;

  if (!isComplex) {
    return {
      model: SIMPLE_MODEL,
      isComplex: false,
      reason: `Dùng model ${SIMPLE_MODEL} xử lý nhanh phông nền`
    };
  }

  const reasons: string[] = [];
  if (hasRestoration) reasons.push("phục hồi/tô màu/làm nét ảnh cũ");
  if (hasClothing) reasons.push("thay trang phục");
  if (hasMakeup) reasons.push("trang điểm AI");
  if (hasHairEdit) reasons.push("chỉnh sửa tóc");
  if (hasCustomPrompt) reasons.push("yêu cầu tùy chỉnh");
  if (hasBlemishMask) reasons.push("cọ tẩy mụn theo vùng đánh dấu");

  return {
    model: COMPLEX_MODEL,
    isComplex: true,
    reason: `Dùng model chuyên nghiệp ${COMPLEX_MODEL} do tác vụ phức tạp (${reasons.join(", ")})`
  };
};

/* ======================================================
   PROCESS ID PHOTO (IMAGE OUTPUT)
====================================================== */
export const processIDPhoto = async (
  imageBase64: string,
  bgType: BackgroundType,
  clothingPrompt: string | undefined,
  beauty: BeautySettings,
  size: PhotoSize,
  customColor?: string,
  customAiPrompt?: string,
  // Restore flow only: the image is a cut-out subject flattened onto this chroma-key
  // colour; the AI must keep the background exactly that colour so it can be keyed out.
  keyBackground?: string
): Promise<string> => {
  const { model: targetModel } = determineAIModel(clothingPrompt, beauty, customAiPrompt);

  try {
    const response = await fetch("/api/gemini/process", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        imageBase64,
        bgType,
        clothingPrompt,
        beauty,
        size,
        customColor,
        customAiPrompt,
        model: targetModel,
        keyBackground
      })
    });

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      if (response.status === 429) throw new Error("AI_QUOTA_EXCEEDED");
      if (response.status === 404) throw new Error("MODEL_NOT_FOUND");
      if (response.status === 403) throw new Error("PERMISSION_DENIED");
      throw new Error(errorData.error || "SERVER_ERROR");
    }

    const data = await response.json();
    return data.image;
  } catch (err: any) {
    console.error("Gemini processing error:", err);
    throw err;
  }
};


/* ======================================================
   RESTORE STUDIO: RESTORE + EDIT + ISOLATE SUBJECT
   Returns the restored subject on a flat chroma-key colour
   (keyColorHex); services/subjectMatte.ts keys it out.
====================================================== */
export const RESTORE_MODEL = COMPLEX_MODEL;

export const restoreSubject = async (
  imageBase64: string,
  options: RestoreSubjectOptions,
  keyColorHex: string
): Promise<string> => {
  const response = await fetch("/api/gemini/restore-subject", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ imageBase64, options, keyColorHex, model: RESTORE_MODEL })
  });

  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    if (response.status === 429) throw new Error("AI_QUOTA_EXCEEDED");
    if (response.status === 404) throw new Error("MODEL_NOT_FOUND");
    if (response.status === 403) throw new Error("PERMISSION_DENIED");
    throw new Error(errorData.error || "SERVER_ERROR");
  }

  const data = await response.json();
  return data.image;
};

/** User-facing (Vietnamese) message for an AI call failure. */
export const describeAiError = (err: any): string => {
  const m = String(err?.message || err || "");
  if (m === "AI_QUOTA_EXCEEDED" || m.includes("429")) return "AI đang quá tải hoặc đã hết hạn mức (429). Vui lòng thử lại sau ít phút.";
  if (m === "PERMISSION_DENIED" || m.includes("403")) return "Lỗi quyền truy cập AI (403). API Key không hợp lệ, chưa bật thanh toán hoặc không có quyền dùng model này.";
  if (m === "MODEL_NOT_FOUND" || m.includes("404")) return "Không tìm thấy model AI (404). Vui lòng kiểm tra lại API Key.";
  if (m.includes("GEMINI_API_KEY_MISSING")) return "Máy chủ chưa cấu hình GEMINI_API_KEY.";
  return "Lỗi xử lý ảnh: " + (m || "Không xác định");
};
