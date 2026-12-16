import React, { useState } from 'react';
import CameraCapture from './CameraCapture';
import RestoreStudio, { RestoreResult } from './RestoreStudio';
import ImageEditor from './ImageEditor';
import PrintPreview from './PrintPreview';
import { AppConfig, PhotoSettings } from '../types';
import { createDefaultPhotoSettings } from '../services/defaultSettings';

// AI restore "extension" of the photo booth:
//   1. upload an old photo,
//   2. RestoreStudio — AI restores it, edits the subject and cuts it out (transparent background),
//   3. ImageEditor — the user continues as usual (background, crop, makeup, info…), with the
//      background composited in the browser behind the transparent subject,
//   4. PrintPreview — "Hoàn tất" saves the photo to Memorial (cloud + MPddmmyyNNN ID + QR).
type RestoreStep = 'capture' | 'restore' | 'edit' | 'print';

interface RestoreFlowProps {
  config: AppConfig;
  onHome: () => void;
}

const RestoreFlow: React.FC<RestoreFlowProps> = ({ config, onHome }) => {
  const [step, setStep] = useState<RestoreStep>('capture');
  const [sourceImage, setSourceImage] = useState('');
  const [studioKey, setStudioKey] = useState(0);
  const [cutout, setCutout] = useState<RestoreResult | null>(null);
  const [editorKey, setEditorKey] = useState(0);
  const [processedImage, setProcessedImage] = useState('');
  const [settings, setSettings] = useState<PhotoSettings>(() => createDefaultPhotoSettings(config, { origin: 'restore' }));

  const handleUpload = (img: string) => {
    setSourceImage(img);
    setCutout(null);
    setProcessedImage('');
    setStudioKey(k => k + 1);
    setStep('restore');
  };

  const handleCutout = (result: RestoreResult) => {
    if (!cutout || cutout.cutoutUrl !== result.cutoutUrl) {
      // A new cut-out starts a fresh edit session (the old AI edits/brush mask no longer
      // match it); keep the layout choices the user already made.
      setSettings(s => ({
        ...createDefaultPhotoSettings(config, { origin: 'restore' }),
        size: s.size,
        background: s.background,
        customBackgroundColor: s.customBackgroundColor,
        info: s.info,
        printQuantity: s.printQuantity,
        phoneNumber: s.phoneNumber
      }));
      setCutout(result);
      setProcessedImage('');
      setEditorKey(k => k + 1);
    }
    setStep('edit');
  };

  const resetFlow = () => {
    setSourceImage('');
    setCutout(null);
    setProcessedImage('');
    setStep('capture');
  };

  return (
    <div className="h-full w-full">
      {step === 'capture' && (
        <CameraCapture
          onCapture={handleUpload}
          selectedSize={settings.size}
          onSizeChange={(size) => setSettings({ ...settings, size })}
          onHome={onHome}
          config={config}
        />
      )}

      {sourceImage && (
        <div className={step === 'restore' ? 'h-full w-full' : 'hidden'}>
          <RestoreStudio
            key={studioKey}
            originalImage={sourceImage}
            config={config}
            onContinue={handleCutout}
            onRetake={resetFlow}
          />
        </div>
      )}

      {cutout && (
        <div className={step === 'edit' ? 'h-full w-full' : 'hidden'}>
          <ImageEditor
            key={editorKey}
            originalImage={cutout.cutoutUrl}
            settings={settings}
            onUpdateSettings={setSettings}
            onProcessedImage={setProcessedImage}
            onNext={() => setStep('print')}
            onRetake={() => setStep('restore')}
            retakeLabel="← Tách nền lại"
            transparentSubject={{ keyColor: cutout.keyColor, matte: cutout.matte }}
            config={config}
          />
        </div>
      )}

      {processedImage && (
        <div className={step === 'print' ? 'h-full w-full' : 'hidden'}>
          <PrintPreview
            processedImage={processedImage}
            size={settings.size}
            settings={settings}
            onBack={() => setStep('edit')}
            onNew={resetFlow}
            onHome={onHome}
            config={config}
            isActive={step === 'print'}
          />
        </div>
      )}
    </div>
  );
};

export default RestoreFlow;
