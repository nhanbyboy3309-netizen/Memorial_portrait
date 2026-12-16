import { AppConfig, BackgroundType, PhotoSettings, PhotoSize, SkinToneType } from '../types';

// Starting settings for a new photo, shared by the photo booth and the AI restore studio.
export const createDefaultPhotoSettings = (config: AppConfig, overrides: Partial<PhotoSettings> = {}): PhotoSettings => ({
  size: PhotoSize.SIZE_20X30,
  background: BackgroundType.BLUE,
  clothingPrompt: undefined,
  info: {
    enabled: false,
    text: '',
    alignment: 'center',
    fontSize: 20,
    color: '#000000'
  },
  beauty: {
    smoothSkin: 0,
    blemishIntensity: 0,
    restorationIntensity: 0,
    colorizeIntensity: 0,
    sharpenIntensity: 0,
    hairVolume: 0,
    hairStyle: 'original',
    makeupStyle: 'natural',
    skinToneType: SkinToneType.NATURAL,
    skinToneIntensity: 0,
    lighting: 0,
    contrast: 0,
    lipstickColor: 'pink',
    lipstickIntensity: 0,
    blushColor: 'pink_soft',
    eyebrowIntensity: 0,
    eyelashIntensity: 0,
    contourIntensity: 0,
    blushIntensity: 0,
    highlightIntensity: 0,
    shadowIntensity: 0,
    midtoneIntensity: 0,
    cyanIntensity: 0,
    magentaIntensity: 0,
    yellowIntensity: 0,
    keyIntensity: 0
  },
  printQuantity: 1,
  phoneNumber: config.contactZalo,
  ...overrides
});
