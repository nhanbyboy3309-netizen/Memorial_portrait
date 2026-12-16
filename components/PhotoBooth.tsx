
import React, { useState } from 'react';
import CameraCapture from './CameraCapture';
import ImageEditor from './ImageEditor';
import PrintPreview from './PrintPreview';
import { AppStep, PhotoSettings, SavedPhoto, AppConfig } from '../types';
import { createDefaultPhotoSettings } from '../services/defaultSettings';

interface PhotoBoothProps {
  onSaveToGallery?: () => void;
  initialPhoto?: SavedPhoto | null;
  onHome: () => void;
  config: AppConfig;
}

const PhotoBooth: React.FC<PhotoBoothProps> = ({ onSaveToGallery, initialPhoto, onHome, config }) => {
  const [step, setStep] = useState<AppStep>(initialPhoto ? AppStep.PRINT : AppStep.CAPTURE);
  
  const [capturedImage, setCapturedImage] = useState<string>(initialPhoto ? initialPhoto.dataUrl : '');
  const [processedImage, setProcessedImage] = useState<string>(initialPhoto ? initialPhoto.dataUrl : '');
  
  const [settings, setSettings] = useState<PhotoSettings>(initialPhoto ? initialPhoto.settings : createDefaultPhotoSettings(config, { origin: 'booth' }));

  const handleCapture = (imageSrc: string) => {
    setCapturedImage(imageSrc);
    setProcessedImage('');
    setStep(AppStep.EDIT);
  };

  const handleProcessedImage = (img: string) => {
    setProcessedImage(img);
  };

  const resetFlow = () => {
    setCapturedImage('');
    setProcessedImage('');
    setStep(AppStep.CAPTURE);
  };

  const handleRetake = () => {
    setCapturedImage('');
    setProcessedImage('');
    setStep(AppStep.CAPTURE);
  };

  return (
    <div className="h-full w-full">
      {step === AppStep.CAPTURE && (
        <CameraCapture
          onCapture={handleCapture}
          selectedSize={settings.size}
          onSizeChange={(s) => setSettings({...settings, size: s})}
          onHome={onHome}
          config={config}
        />
      )}
      
      {capturedImage && (
        <div className={step === AppStep.EDIT ? "h-full w-full" : "hidden"}>
          <ImageEditor 
            originalImage={capturedImage}
            settings={settings}
            onUpdateSettings={setSettings}
            onProcessedImage={handleProcessedImage}
            onNext={() => setStep(AppStep.PRINT)}
            onRetake={handleRetake}
            config={config}
          />
        </div>
      )}
      
      {processedImage && (
        <div className={step === AppStep.PRINT ? "h-full w-full" : "hidden"}>
          <PrintPreview 
            processedImage={processedImage}
            size={settings.size}
            settings={settings}
            onBack={() => setStep(AppStep.EDIT)}
            onNew={resetFlow}
            onSaved={onSaveToGallery}
            onHome={onHome}
            config={config}
            isActive={step === AppStep.PRINT}
          />
        </div>
      )}
    </div>
  );
};

export default PhotoBooth;
