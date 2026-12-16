
import React, { useState, useEffect } from 'react';
import PhotoBooth from './components/PhotoBooth';
import AdminDashboard from './components/AdminDashboard';
import PhotoViewer from './components/PhotoViewer';
import MobileCaptureClient from './components/MobileCaptureClient';
import RestoreFlow from './components/RestoreFlow';
import { AppConfig, PhotoSize } from './types';
import { getConfig, applyTheme, applyThemeMode, updateFavicon, saveConfig } from './services/configService';
import { getAppConfigFromCloud } from './services/databaseService';
import { t } from './services/i18n';

const App: React.FC = () => {
  const [isStarted, setIsStarted] = useState(false);
  const [isAdminMode, setIsAdminMode] = useState(false);
  const [config, setConfig] = useState<AppConfig>(getConfig());
  const [showAdminLogin, setShowAdminLogin] = useState(false);
  const [adminPass, setAdminPass] = useState('');
  
  const [viewerPhotoId, setViewerPhotoId] = useState<string | null>(null);
  const [mobileSessionId, setMobileSessionId] = useState<string | null>(null);
  const [mobileInitialSize, setMobileInitialSize] = useState<PhotoSize>(PhotoSize.SIZE_20X30);
  
  const [boothKey, setBoothKey] = useState(0);
  // AI restore module (restore + subject edit + transparent cut-out → editor → Memorial).
  // Also reachable directly with ?mode=restore.
  const [isRestoreMode, setIsRestoreMode] = useState(false);
  const [restoreKey, setRestoreKey] = useState(0);

  useEffect(() => {
    const loadedConfig = getConfig();
    let finalConfig = { ...loadedConfig };
    
    const params = new URLSearchParams(window.location.search);

    const querySurl = params.get('surl');
    if (querySurl) {
        finalConfig.googleScriptUrl = decodeURIComponent(querySurl);
        saveConfig(finalConfig);
    }

    setConfig(finalConfig);
    applyTheme(finalConfig.themeColorHex);
    applyThemeMode(finalConfig.themeMode);
    updateFavicon(finalConfig.logoUrl);

    const syncCloudConfig = async () => {
        if (finalConfig.googleScriptUrl) {
            const cloudConfig = await getAppConfigFromCloud();
            if (cloudConfig) {
                const mergedConfig = { ...cloudConfig, googleScriptUrl: finalConfig.googleScriptUrl };
                setConfig(mergedConfig);
                saveConfig(mergedConfig);
                applyTheme(mergedConfig.themeColorHex);
                applyThemeMode(mergedConfig.themeMode);
                updateFavicon(mergedConfig.logoUrl);
            }
        }
    };
    syncCloudConfig();
    
    if (params.get('mode') === 'restore') setIsRestoreMode(true);

    const photoId = params.get('photoId');
    if (photoId) setViewerPhotoId(photoId);

    const mobileSession = params.get('mobileSession');
    if (mobileSession) {
        setMobileSessionId(mobileSession);
        const sizeParam = params.get('size') as PhotoSize;
        if (sizeParam && Object.values(PhotoSize).includes(sizeParam)) {
            setMobileInitialSize(sizeParam);
        } else {
            setMobileInitialSize(PhotoSize.SIZE_20X30);
        }
    }
  }, []);

  const handleStart = () => {
    setBoothKey(prev => prev + 1);
    setIsStarted(true);
  };

  const handleStartRestore = () => {
    setRestoreKey(prev => prev + 1);
    setIsRestoreMode(true);
  };

  const handleHome = () => {
    setIsStarted(false);
    setIsRestoreMode(false);
  };

  const handleAdminLogin = (e: React.FormEvent) => {
    e.preventDefault();
    const targetPass = config.adminPassword || 'admin';
    if (adminPass === targetPass) {
      setIsAdminMode(true);
      setShowAdminLogin(false);
      setAdminPass('');
    } else {
      alert('Sai mật khẩu!');
    }
  };

  if (mobileSessionId) {
      return <MobileCaptureClient sessionId={mobileSessionId} config={config} initialSize={mobileInitialSize} />;
  }

  if (viewerPhotoId) {
    return <PhotoViewer photoId={viewerPhotoId} config={config} />;
  }

  if (isAdminMode) {
    return (
      <AdminDashboard 
        currentConfig={config}
        onUpdateConfig={(newConfig) => {
          setConfig(newConfig);
          applyTheme(newConfig.themeColorHex);
          applyThemeMode(newConfig.themeMode);
          updateFavicon(newConfig.logoUrl);
        }}
        onExit={() => setIsAdminMode(false)}
      />
    );
  }

  if (isRestoreMode) {
    return (
      <div className="min-h-[100dvh] w-full font-sans flex flex-col overflow-y-auto overflow-x-hidden bg-white dark:bg-gray-900">
        <RestoreFlow key={restoreKey} config={config} onHome={handleHome} />
      </div>
    );
  }

  if (!isStarted) {
    return (
      <div className="min-h-[100dvh] w-full bg-gradient-to-br from-slate-900 via-slate-800 to-black flex items-center justify-center p-4 md:p-6 relative overflow-y-auto font-sans">
        <div className="absolute top-0 left-0 w-64 h-64 md:w-96 md:h-96 bg-brand-600/20 rounded-full blur-[80px] md:blur-[100px] -translate-x-1/2 -translate-y-1/2 pointer-events-none"></div>
        <div className="absolute bottom-0 right-0 w-80 h-80 md:w-[500px] md:h-[500px] bg-brand-600/10 rounded-full blur-[100px] md:blur-[120px] translate-x-1/3 translate-y-1/3 pointer-events-none"></div>

        <div className="text-center space-y-6 md:space-y-10 animate-fadeIn z-10 max-w-2xl w-full relative py-8 md:py-12">
          <div className="relative w-28 h-28 md:w-40 md:h-40 mx-auto group">
             <div className="absolute inset-0 bg-brand-500 rounded-3xl blur-2xl opacity-20 group-hover:opacity-40 transition-opacity duration-500"></div>
             <div className="relative w-full h-full bg-white rounded-3xl shadow-2xl flex items-center justify-center transform rotate-6 group-hover:rotate-0 transition-all duration-500 ease-out border-4 border-slate-50 overflow-hidden">
                <img 
                  src={config.logoUrl || "https://img.icons8.com/fluency/240/camera.png"} 
                  alt="Logo" 
                  className="w-2/3 h-2/3 object-contain"
                  referrerPolicy="no-referrer"
                />
             </div>
          </div>
          
          <div className="space-y-4 md:space-y-6 px-4">
            <h1 className="text-4xl md:text-7xl font-black text-white tracking-tighter drop-shadow-2xl leading-[0.9] uppercase italic">
              {config.welcomeTitle} <span className="text-brand-500 not-italic">AI</span>
            </h1>
            <p className="text-slate-200 text-sm md:text-2xl max-w-xl mx-auto leading-relaxed font-medium opacity-90">
              {config.welcomeSubtitle}
            </p>
          </div>

          <div className="pt-4 flex flex-col items-center gap-4">
            <button onClick={handleStart} className="group relative px-8 py-4 md:px-10 md:py-5 bg-gradient-to-r from-brand-600 to-brand-500 hover:from-brand-500 hover:to-brand-400 text-white rounded-2xl font-bold text-lg md:text-2xl shadow-xl transition-all duration-300 flex items-center gap-3 md:gap-4 mx-auto overflow-hidden ring-4 ring-white/10 active:scale-95">
              <span>{t('btn.start', config)}</span>
              <svg className="w-5 h-5 md:w-8 md:h-8 group-hover:translate-x-2 transition-transform" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="3" d="M14 5l7 7m0 0l-7 7m7-7H3"></path></svg>
            </button>
            <button onClick={handleStartRestore} className="px-6 py-3 md:px-8 md:py-4 bg-white/10 hover:bg-white/20 text-white rounded-2xl font-bold text-sm md:text-lg border border-white/20 hover:border-white/40 backdrop-blur-sm transition-all duration-300 flex items-center gap-3 active:scale-95">
              <span className="text-xl md:text-2xl">🕰️</span>
              <span>{t('btn.restore', config)}</span>
            </button>
          </div>
        </div>
        
        <button onClick={() => setShowAdminLogin(true)} className="absolute bottom-6 left-6 flex items-center gap-2 px-3 py-2 bg-white/10 hover:bg-white/20 text-slate-400 hover:text-white rounded-full transition-all backdrop-blur-sm border border-white/5 hover:border-white/20 group z-50">
          <span className="text-[10px] font-black uppercase tracking-wider">Admin</span>
        </button>

        {showAdminLogin && (
          <div className="fixed inset-0 bg-black/80 flex items-center justify-center z-[100] backdrop-blur-sm animate-fadeIn">
            <div className="bg-white p-6 rounded-2xl w-80 shadow-2xl dark:bg-gray-800 border dark:border-gray-700">
              <div className="flex justify-between items-center mb-4">
                <h3 className="font-bold text-lg text-gray-800 dark:text-white">{t('btn.login', config)}</h3>
                <button onClick={() => setShowAdminLogin(false)} className="text-gray-400 hover:text-gray-600"><svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12"></path></svg></button>
              </div>
              <form onSubmit={handleAdminLogin}>
                <input type="password" autoFocus placeholder="Mật khẩu..." value={adminPass} onChange={(e) => setAdminPass(e.target.value)} className="w-full border border-gray-300 rounded-xl py-2.5 px-4 mb-4 focus:ring-2 focus:ring-brand-500 outline-none dark:bg-gray-700 dark:border-gray-600 dark:text-white" />
                <button type="submit" className="w-full py-2.5 bg-brand-600 text-white rounded-xl font-bold shadow-lg transform active:scale-95">{t('btn.login', config)}</button>
              </form>
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="min-h-[100dvh] w-full font-sans flex flex-col overflow-y-auto overflow-x-hidden bg-white dark:bg-gray-900">
      <PhotoBooth key={boothKey} config={config} onHome={handleHome} />
    </div>
  );
};

export default App;
