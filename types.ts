
// Fix: Added missing photo size definitions to support various ID photo formats used in the app
export enum PhotoSize {
  SIZE_20X30 = '20x30', // 20cm x 30cm (Approx A4)
  SIZE_3X4 = '3x4',
  SIZE_4X6 = '4x6',
  SIZE_5X5 = '5x5'
}

export enum BackgroundType {
  WHITE = 'white',
  BLUE = 'blue',
  GRAY = 'gray', 
  CUSTOM = 'custom',
  ORIGINAL = 'original'
}

export enum AppStep {
  CAPTURE = 'capture',
  EDIT = 'edit',
  PRINT = 'print'
}

export enum SkinToneType {
  NATURAL = 'natural', 
  FAIR = 'fair',       
  ROSY = 'rosy',       
  TAN = 'tan'          
}

export interface BeautySettings {
  smoothSkin: number;        
  blemishIntensity: number;  
  restorationIntensity: number; 
  colorizeIntensity: number;    
  sharpenIntensity: number;     
  skinToneType: SkinToneType;
  skinToneIntensity: number; 
  lighting: number;          
  contrast: number;          
  lipstickColor: string;     
  lipstickIntensity: number; 
  blushColor: string;        
  blushIntensity: number;    
  eyebrowIntensity: number;  
  eyelashIntensity: number;  
  contourIntensity: number;  
  hairVolume: number;
  hairStyle?: 'original' | 'short' | 'long';
  hairColor?: string;
  makeupStyle: 'natural' | 'grooming';

  // New Restoration Demographics
  restorationGender?: 'male' | 'female';
  restorationAge?: 'baby' | 'child' | 'young' | 'middle' | 'old';

  // Tone editing (client-side, luminance-zone tone curve): -100..100, 0 = no change
  highlightIntensity: number;
  shadowIntensity: number;
  midtoneIntensity: number;

  // CMYK color adjustment (client-side, channel-complement shift): 0..100, 0 = no tint
  cyanIntensity: number;
  magentaIntensity: number;
  yellowIntensity: number;
  keyIntensity: number;

  // Blemish/imperfection removal brush: base64 PNG mask (transparent bg, painted marks),
  // same pixel dimensions as the source photo. Sent to the AI alongside the photo so it
  // only retouches the marked spots instead of the whole face.
  blemishMaskUrl?: string;
}

export interface InfoSettings {
  enabled: boolean;
  text: string;
  alignment: 'left' | 'center' | 'right';
  fontSize: number;
  color: string;
}

export interface PhotoSettings {
  size: PhotoSize;
  background: BackgroundType;
  customBackgroundColor?: string; // Hex color if background is CUSTOM
  clothingPrompt?: string;
  customAiPrompt?: string; // New field for user custom instructions
  beauty: BeautySettings;
  info: InfoSettings; 
  printQuantity: number;
  phoneNumber?: string; 
  // Where the photo came from: the regular photo booth, or the AI restore studio
  // (restored subject cut out onto a transparent background, then edited as usual).
  origin?: 'booth' | 'restore';
}

// Options for the AI restore studio (RestoreStudio.tsx → /api/gemini/restore-subject).
// The AI restores the photo, applies the subject edits, and puts the subject on a flat
// chroma-key colour that the browser then turns into transparency (services/subjectMatte.ts).
export type SubjectTweak = 'hair_tidy' | 'clothes_neat' | 'even_light' | 'posture_upright';

export interface RestoreSubjectOptions {
  restorationIntensity: number; // 0..100
  colorizeIntensity: number;    // 0..100, only applied to monochrome sources
  sharpenIntensity: number;     // 0..100
  faceDetailIntensity: number;  // 0..100, recover facial detail from blur (no reshaping)
  repairDamage: boolean;        // scratches, tears, stains, folds, missing corners
  isolateMainSubject: boolean;  // keep only the main person; other people/objects become background
  gender?: 'male' | 'female';
  age?: 'baby' | 'child' | 'young' | 'middle' | 'old';
  clothingPrompt?: string;
  subjectTweaks: SubjectTweak[];
  subjectPrompt?: string;       // free-text subject instructions
}

export interface SavedPhoto {
  id: string;
  dataUrl: string;
  timestamp: number;
  settings: PhotoSettings;
}

export interface ClothingItem {
  id: string;
  label: string;
  gender: 'male' | 'female';
  icon: string; 
  prompt: string;
  color: string; 
}

export interface LipstickOption {
  id: string;
  label: string;
  hex: string;
}

export interface BlushOption {
  id: string;
  label: string;
  hex: string;
}

export interface HairColorOption {
  id: string;
  label: string; 
  hex: string;   
}

export interface BackgroundConfigItem {
  type: BackgroundType;
  id: string; 
  label: string;
  hexColor: string; 
  isGradient?: boolean;
  gradientValue?: string; // CSS gradient string
}

export interface AppConfig {
  shopName: string;
  welcomeTitle: string;
  welcomeSubtitle: string;
  contactPhone: string;
  contactZalo: string;
  printFooterText: string;
  themeColorHex: string; 
  themeMode: 'light' | 'dark' | 'system'; 
  language: 'vi' | 'en'; 
  clothingOptions: ClothingItem[];
  
  lipstickOptions: LipstickOption[];
  blushOptions: BlushOption[];
  hairColorOptions: HairColorOption[]; 
  backgroundConfig: BackgroundConfigItem[];
  photoRules: Record<string, string[]>; 

  adminPassword?: string; 
  logoUrl?: string; 
  
  googleScriptUrl?: string;

  customContentHtml?: string;
  customContentBgColor?: string;
  customContentTextColor?: string;
  customContentSize?: 'sm' | 'md' | 'lg';
  customContentImageUrl?: string;
  customContentLinkUrl?: string;

  showPrintQrFooter?: boolean; // Bật/tắt phần logo + mã ảnh + QR in trên ảnh 20x30
  printQrFooterTransparent?: boolean; // Hiển thị logo + mã ảnh + QR đè trực tiếp lên ảnh, không cần dải nền trắng
  infoBandHeightCm?: number; // Chiều cao (cm) của dải nền trắng chứa nội dung thông tin tùy chỉnh trên ảnh 20x30
}
