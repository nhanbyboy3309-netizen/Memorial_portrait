import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppConfig, RestoreSubjectOptions, SubjectTweak } from '../types';
import { restoreSubject, describeAiError } from '../services/geminiService';
import {
  KeyColorId, MatteOptions, KEY_COLORS, DEFAULT_MATTE, Keyer,
  createKeyer, suggestKeyColor, loadImage, backdropStyle
} from '../services/subjectMatte';
import EditHistorySidebar, { HistoryItem } from './EditHistorySidebar';

export interface RestoreResult {
  cutoutUrl: string; // restored subject, transparent background (PNG data URL)
  keyColor: KeyColorId;
  matte: MatteOptions;
}

interface RestoreStudioProps {
  originalImage: string;
  config: AppConfig;
  onContinue: (result: RestoreResult) => void;
  onRetake: () => void;
}

interface Version extends HistoryItem {
  keyColor: KeyColorId; // the key colour this AI output was generated on
}

type StudioTab = 'restore' | 'subject' | 'matte';
type PreviewBg = 'checker' | 'white' | 'black' | 'blue';

const DEFAULT_OPTIONS: RestoreSubjectOptions = {
  restorationIntensity: 60,
  colorizeIntensity: 0,
  sharpenIntensity: 30,
  faceDetailIntensity: 50,
  repairDamage: true,
  isolateMainSubject: true,
  subjectTweaks: ['hair_tidy', 'clothes_neat'],
  clothingPrompt: undefined,
  subjectPrompt: ''
};

const TWEAKS: { id: SubjectTweak; label: string; icon: string }[] = [
  { id: 'hair_tidy', label: 'Tóc gọn gàng', icon: '💇' },
  { id: 'clothes_neat', label: 'Áo phẳng, sạch', icon: '👔' },
  { id: 'even_light', label: 'Ánh sáng đều', icon: '💡' },
  { id: 'posture_upright', label: 'Vai cân, cổ áo ngay', icon: '🧍' },
];

const PREVIEW_BGS: { id: PreviewBg; label: string; style: React.CSSProperties }[] = [
  { id: 'checker', label: 'Ô caro', style: backdropStyle(null) },
  { id: 'white', label: 'Trắng', style: backdropStyle('#ffffff') },
  { id: 'black', label: 'Đen', style: backdropStyle('#111827') },
  { id: 'blue', label: 'Xanh', style: backdropStyle('#2792ff') },
];

const Slider: React.FC<{ label: string; icon: string; value: number; min?: number; max?: number; step?: number; unit?: string; onChange: (v: number) => void; hint?: string }> =
  ({ label, icon, value, min = 0, max = 100, step = 10, unit = '%', onChange, hint }) => (
  <div className="bg-gray-50 dark:bg-slate-800/40 p-3 rounded-xl border border-slate-100 dark:border-slate-800 transition-all hover:border-brand-300">
    <div className="flex justify-between items-center mb-1">
      <span className="text-[10px] font-black text-gray-500 dark:text-gray-400 uppercase tracking-wider flex items-center gap-1">{icon} {label}</span>
      <span className="text-[10px] font-black px-1.5 py-0.5 rounded bg-brand-600 text-white">{value}{unit}</span>
    </div>
    <input type="range" min={min} max={max} step={step} value={value} onChange={e => onChange(Number(e.target.value))} className="w-full" />
    {hint && <p className="text-[9px] text-slate-400 mt-0.5">{hint}</p>}
  </div>
);

const Toggle: React.FC<{ label: string; desc?: string; checked: boolean; onChange: (v: boolean) => void }> = ({ label, desc, checked, onChange }) => (
  <button
    onClick={() => onChange(!checked)}
    className={`w-full flex items-center justify-between gap-3 p-3 rounded-xl border-2 text-left transition-all ${checked ? 'border-brand-500 bg-brand-50 dark:bg-brand-900/20' : 'border-slate-100 dark:border-slate-800 bg-white dark:bg-slate-900'}`}
  >
    <span>
      <span className="block text-[11px] font-black text-slate-700 dark:text-slate-200">{label}</span>
      {desc && <span className="block text-[9px] text-slate-400 mt-0.5">{desc}</span>}
    </span>
    <span className={`w-9 h-5 rounded-full relative shrink-0 transition-colors ${checked ? 'bg-brand-600' : 'bg-slate-300 dark:bg-slate-700'}`}>
      <span className={`absolute top-0.5 w-4 h-4 rounded-full bg-white shadow transition-all ${checked ? 'left-[18px]' : 'left-0.5'}`} />
    </span>
  </button>
);

const RestoreStudio: React.FC<RestoreStudioProps> = ({ originalImage, config, onContinue, onRetake }) => {
  const [options, setOptions] = useState<RestoreSubjectOptions>(DEFAULT_OPTIONS);
  const [keyChoice, setKeyChoice] = useState<'auto' | KeyColorId>('auto');
  const [suggestedKey, setSuggestedKey] = useState<KeyColorId>('green');
  const [matte, setMatte] = useState<MatteOptions>(DEFAULT_MATTE);
  const [versions, setVersions] = useState<Version[]>([]);
  const [currentIndex, setCurrentIndex] = useState(-1);
  const [isProcessing, setIsProcessing] = useState(false);
  const [activeTab, setActiveTab] = useState<StudioTab>('restore');
  const [previewBg, setPreviewBg] = useState<PreviewBg>('checker');
  const [sliderPosition, setSliderPosition] = useState(50);
  const [aspect, setAspect] = useState(2 / 3);
  const [keyerReady, setKeyerReady] = useState(false);

  const keyerRef = useRef<Keyer | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const draggingRef = useRef(false);

  const current = currentIndex >= 0 ? versions[currentIndex] : null;
  const effectiveKey: KeyColorId = keyChoice === 'auto' ? suggestedKey : keyChoice;

  // New source photo: measure it and pick a key colour that does not occur in it.
  useEffect(() => {
    let alive = true;
    loadImage(originalImage).then(img => { if (alive && img.naturalHeight) setAspect(img.naturalWidth / img.naturalHeight); }).catch(() => {});
    suggestKeyColor(originalImage).then(k => { if (alive) setSuggestedKey(k); });
    return () => { alive = false; };
  }, [originalImage]);

  // Selected AI version changed: load it into a keyer (cached pixels) for live refinement.
  useEffect(() => {
    let alive = true;
    keyerRef.current = null;
    setKeyerReady(false);
    if (!current) return;
    createKeyer(current.url).then(k => {
      if (!alive) return;
      keyerRef.current = k;
      setKeyerReady(true);
    }).catch(err => console.error('[RestoreStudio] keyer failed', err));
    return () => { alive = false; };
  }, [current?.url]);

  // Re-key whenever the refine sliders move (debounced so dragging stays smooth).
  useEffect(() => {
    if (!keyerReady || !current || !keyerRef.current || !canvasRef.current) return;
    const id = window.setTimeout(() => {
      if (keyerRef.current && canvasRef.current) keyerRef.current.renderTo(canvasRef.current, current.keyColor, matte);
    }, 40);
    return () => window.clearTimeout(id);
  }, [keyerReady, current, matte]);

  const setOpt = <K extends keyof RestoreSubjectOptions>(key: K, value: RestoreSubjectOptions[K]) =>
    setOptions(prev => ({ ...prev, [key]: value }));

  const toggleTweak = (id: SubjectTweak) =>
    setOptions(prev => ({
      ...prev,
      subjectTweaks: prev.subjectTweaks.includes(id) ? prev.subjectTweaks.filter(t => t !== id) : [...prev.subjectTweaks, id]
    }));

  const handleRunAi = useCallback(async () => {
    setIsProcessing(true);
    try {
      const keyColor = effectiveKey;
      const raw = await restoreSubject(originalImage, options, KEY_COLORS[keyColor].hex);
      setVersions(prev => [...prev, { url: raw, timestamp: Date.now(), label: `AI lần ${prev.length + 1}`, keyColor }]);
      setCurrentIndex(versions.length);
      setSliderPosition(100);
      setActiveTab('matte');
    } catch (err) {
      console.error(err);
      alert(describeAiError(err));
    } finally {
      setIsProcessing(false);
    }
  }, [effectiveKey, originalImage, options, versions.length]);

  const exportCutout = (): string | null => {
    if (!keyerRef.current || !current) return null;
    return keyerRef.current.toDataUrl(current.keyColor, matte);
  };

  const handleContinue = () => {
    const cutoutUrl = exportCutout();
    if (!cutoutUrl || !current) return;
    onContinue({ cutoutUrl, keyColor: current.keyColor, matte });
  };

  const handleDownload = () => {
    const url = exportCutout();
    if (!url) return;
    const a = document.createElement('a');
    a.href = url;
    a.download = `Chu-the-tach-nen-${Date.now()}.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const handleRetake = () => {
    if (versions.length === 0 || confirm('Chọn ảnh khác? Các kết quả AI của ảnh này sẽ bị hủy.')) onRetake();
  };

  const moveSlider = (clientX: number) => {
    if (!draggingRef.current || !containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    setSliderPosition((Math.max(0, Math.min(clientX - rect.left, rect.width)) / rect.width) * 100);
  };

  const hasResult = !!current && keyerReady;
  const clothingByGender = (g: 'male' | 'female') => (config.clothingOptions || []).filter(c => c.gender === g);

  return (
    <div className="flex flex-col md:flex-row h-[100dvh] w-full bg-slate-50 dark:bg-slate-950 overflow-hidden font-sans"
      onMouseUp={() => { draggingRef.current = false; }}
      onTouchEnd={() => { draggingRef.current = false; }}
    >
      {/* Sidebar */}
      <div className="w-full md:w-[400px] bg-white dark:bg-slate-900 shadow-[20px_0_50px_rgba(0,0,0,0.05)] z-20 flex flex-col h-[55dvh] md:h-full border-t md:border-t-0 md:border-r border-slate-200 dark:border-slate-800 shrink-0 order-2 md:order-1">
        <div className="hidden md:flex px-6 py-5 border-b border-slate-100 dark:border-slate-800 justify-between items-center shrink-0">
          <div className="flex flex-col">
            <h2 className="text-lg font-black text-slate-900 dark:text-white uppercase tracking-tight">Phục hồi ảnh AI</h2>
            <span className="text-[9px] font-black text-brand-600 uppercase tracking-widest">Restore · Chỉnh chủ thể · Tách nền</span>
          </div>
          <button onClick={handleRetake} className="px-4 py-2 bg-slate-100 dark:bg-slate-800 text-slate-500 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-900/20 rounded-xl text-[10px] font-black uppercase tracking-[0.1em] transition-all duration-300 border border-slate-200 dark:border-slate-700">
            Chọn ảnh khác
          </button>
        </div>

        {/* Steps */}
        <div className="px-2 md:px-4 py-2 md:py-3 shrink-0 border-b border-slate-50 dark:border-slate-800">
          <div className="flex bg-slate-100 dark:bg-slate-800/50 p-1 rounded-xl gap-1">
            {([
              { id: 'restore', label: '1. Phục hồi', icon: '🕰️' },
              { id: 'subject', label: '2. Chủ thể', icon: '🧑' },
              { id: 'matte', label: '3. Tách nền', icon: '🪄' },
            ] as { id: StudioTab; label: string; icon: string }[]).map(tab => (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`flex-1 flex flex-col items-center py-1.5 md:py-2 rounded-xl transition-all ${activeTab === tab.id ? 'bg-white dark:bg-slate-700 text-brand-600 dark:text-brand-400 shadow' : 'text-slate-400 hover:text-slate-600 dark:hover:text-slate-300'}`}
              >
                <span className="text-base md:text-lg">{tab.icon}</span>
                <span className="text-[8px] font-black uppercase tracking-tight">{tab.label}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-3 scrollbar-hide">
          {activeTab === 'restore' && (
            <>
              <div className="grid grid-cols-2 gap-2 bg-orange-50/50 dark:bg-orange-900/10 p-3 rounded-2xl border border-orange-100 dark:border-orange-800/20">
                <div>
                  <label className="block text-[8px] font-black text-orange-800 dark:text-orange-400 uppercase mb-1.5 ml-1">Giới tính</label>
                  <div className="flex bg-white dark:bg-slate-900 p-0.5 rounded-lg border border-orange-100 dark:border-slate-800">
                    {(['male', 'female'] as const).map(g => (
                      <button key={g} onClick={() => setOpt('gender', options.gender === g ? undefined : g)}
                        className={`flex-1 py-1 rounded-md font-bold text-[9px] uppercase transition-all ${options.gender === g ? 'bg-brand-600 text-white shadow-sm' : 'text-gray-400'}`}>
                        {g === 'male' ? 'Nam' : 'Nữ'}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <label className="block text-[8px] font-black text-orange-800 dark:text-orange-400 uppercase mb-1.5 ml-1">Độ tuổi</label>
                  <select value={options.age || ''} onChange={e => setOpt('age', (e.target.value || undefined) as RestoreSubjectOptions['age'])}
                    className="w-full bg-white dark:bg-slate-900 border border-orange-100 dark:border-slate-800 text-[9px] font-bold rounded-lg py-1 px-1 outline-none text-center">
                    <option value="">Chọn...</option>
                    <option value="baby">Trẻ nhỏ</option>
                    <option value="child">Thiếu nhi</option>
                    <option value="young">Thanh niên</option>
                    <option value="middle">Trung niên</option>
                    <option value="old">Người già</option>
                  </select>
                </div>
              </div>
              <Slider icon="✨" label="Phục hồi (phai màu, nhiễu)" value={options.restorationIntensity} onChange={v => setOpt('restorationIntensity', v)} />
              <Slider icon="🙂" label="Chi tiết khuôn mặt" value={options.faceDetailIntensity} onChange={v => setOpt('faceDetailIntensity', v)} hint="Làm rõ mắt, môi, chân tóc từ ảnh mờ — giữ nguyên nét mặt." />
              <div className="grid grid-cols-2 gap-2">
                <Slider icon="🎨" label="Tô màu" value={options.colorizeIntensity} onChange={v => setOpt('colorizeIntensity', v)} />
                <Slider icon="🔪" label="Làm nét" value={options.sharpenIntensity} onChange={v => setOpt('sharpenIntensity', v)} />
              </div>
              <Toggle label="Sửa vết rách, xước, ố, gấp" desc="Tái tạo phần bị hư hỏng / mất góc" checked={options.repairDamage} onChange={v => setOpt('repairDamage', v)} />
            </>
          )}

          {activeTab === 'subject' && (
            <>
              <Toggle label="Chỉ giữ người chính" desc="Người / vật khác trong ảnh sẽ bị xóa cùng nền" checked={options.isolateMainSubject} onChange={v => setOpt('isolateMainSubject', v)} />
              <div>
                <label className="block text-[9px] font-black text-slate-500 uppercase tracking-widest mb-2">Chỉnh chủ thể bằng AI</label>
                <div className="grid grid-cols-2 gap-2">
                  {TWEAKS.map(tw => {
                    const on = options.subjectTweaks.includes(tw.id);
                    return (
                      <button key={tw.id} onClick={() => toggleTweak(tw.id)}
                        className={`p-2.5 border-2 rounded-xl text-left transition-all ${on ? 'border-brand-500 bg-brand-50 dark:bg-brand-900/20' : 'border-gray-100 dark:border-gray-700 bg-white dark:bg-gray-800 hover:border-brand-100'}`}>
                        <div className="text-lg">{tw.icon}</div>
                        <div className="text-[10px] font-bold text-slate-700 dark:text-gray-300">{tw.label}</div>
                      </button>
                    );
                  })}
                </div>
              </div>
              <div>
                <label className="block text-[9px] font-black text-slate-500 uppercase tracking-widest mb-2">Trang phục</label>
                <select value={options.clothingPrompt || ''} onChange={e => setOpt('clothingPrompt', e.target.value || undefined)}
                  className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl p-2.5 text-xs font-bold text-slate-700 dark:text-slate-200 outline-none focus:ring-2 focus:ring-brand-500">
                  <option value="">👕 Giữ nguyên trang phục</option>
                  {(['male', 'female'] as const).map(g => clothingByGender(g).length > 0 && (
                    <optgroup key={g} label={g === 'male' ? 'Nam' : 'Nữ'}>
                      {clothingByGender(g).map(c => <option key={c.id} value={c.prompt}>{c.icon} {c.label}</option>)}
                    </optgroup>
                  ))}
                </select>
              </div>
              <div className="bg-slate-50 dark:bg-slate-800/40 p-3 rounded-xl border border-slate-100 dark:border-slate-800">
                <label className="block text-[9px] font-black text-slate-500 dark:text-slate-400 uppercase tracking-widest mb-2">🤖 Yêu cầu thêm cho AI</label>
                <textarea
                  className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg p-2 text-xs font-medium text-slate-700 dark:text-slate-300 focus:ring-2 focus:ring-brand-500 outline-none h-16 resize-none"
                  placeholder="VD: Bỏ chiếc mũ, giữ nguyên áo dài, xóa con dấu góc ảnh..."
                  value={options.subjectPrompt || ''}
                  onChange={e => setOpt('subjectPrompt', e.target.value)}
                />
              </div>
            </>
          )}

          {activeTab === 'matte' && (
            <>
              <div>
                <label className="block text-[9px] font-black text-slate-500 uppercase tracking-widest mb-2">Màu phông tạm để AI tách nền</label>
                <div className="grid grid-cols-4 gap-2">
                  {(['auto', 'green', 'magenta', 'blue'] as const).map(k => (
                    <button key={k} onClick={() => setKeyChoice(k)}
                      className={`p-2 rounded-xl border-2 flex flex-col items-center gap-1 transition-all ${keyChoice === k ? 'border-brand-500 bg-brand-50 dark:bg-brand-900/20' : 'border-slate-100 dark:border-slate-800'}`}>
                      <span className="w-6 h-6 rounded-md border border-white shadow" style={{ background: k === 'auto' ? KEY_COLORS[suggestedKey].hex : KEY_COLORS[k].hex }} />
                      <span className="text-[8px] font-black uppercase text-slate-600 dark:text-slate-300">{k === 'auto' ? 'Tự động' : KEY_COLORS[k].label}</span>
                    </button>
                  ))}
                </div>
                <p className="text-[9px] text-slate-400 mt-1.5">Nếu áo/đồ vật trùng màu phông (VD áo xanh lá), hãy chọn màu khác rồi chạy AI lại.</p>
              </div>

              {hasResult ? (
                <>
                  <label className="block text-[9px] font-black text-slate-500 uppercase tracking-widest pt-1">Tinh chỉnh viền (không tốn lượt AI)</label>
                  <Slider icon="🎯" label="Độ nhạy tách nền" value={matte.tolerance} step={5} onChange={v => setMatte(m => ({ ...m, tolerance: v }))} />
                  <Slider icon="🌫️" label="Độ mềm viền" value={matte.softness} step={5} onChange={v => setMatte(m => ({ ...m, softness: v }))} />
                  <Slider icon="🧽" label="Khử ám màu ở tóc/viền" value={matte.despill} step={5} onChange={v => setMatte(m => ({ ...m, despill: v }))} />
                  <div className="grid grid-cols-2 gap-2">
                    <Slider icon="✂️" label="Thu viền" value={matte.choke} min={0} max={5} step={1} unit="px" onChange={v => setMatte(m => ({ ...m, choke: v }))} />
                    <Slider icon="🪶" label="Làm mờ viền" value={matte.feather} min={0} max={5} step={1} unit="px" onChange={v => setMatte(m => ({ ...m, feather: v }))} />
                  </div>
                  <button onClick={() => setMatte(DEFAULT_MATTE)} className="w-full py-2 rounded-xl text-[9px] font-black uppercase tracking-widest bg-slate-100 dark:bg-slate-800 text-slate-500">Đặt lại mặc định</button>
                </>
              ) : (
                <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-dashed border-slate-200 dark:border-slate-700 text-[11px] text-slate-500 text-center">
                  Chạy AI để có chủ thể đã tách nền, sau đó tinh chỉnh viền tại đây.
                </div>
              )}
            </>
          )}
        </div>

        {/* Actions */}
        <div className="p-4 border-t border-slate-100 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/50 backdrop-blur-xl space-y-2 shrink-0 pb-safe">
          {hasResult && (
            <button onClick={handleDownload} className="w-full py-2 rounded-xl text-[9px] font-black uppercase tracking-widest bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:text-brand-600">
              ⬇ Tải PNG nền trong suốt
            </button>
          )}
          <div className="flex gap-2">
            <button
              onClick={handleRunAi}
              disabled={isProcessing}
              className={`flex-1 py-4 rounded-2xl font-black text-[10px] uppercase tracking-[0.15em] active:scale-95 disabled:opacity-50 flex items-center justify-center gap-2 transition-all ${hasResult ? 'bg-slate-100 dark:bg-slate-800 text-brand-600 border border-brand-200 dark:border-slate-700' : 'bg-gradient-to-r from-brand-600 to-brand-500 text-white shadow-[0_15px_30px_-10px_rgba(37,99,235,0.4)]'}`}
            >
              {isProcessing ? <div className="w-3 h-3 border-2 border-slate-300 border-t-brand-600 rounded-full animate-spin" /> : (hasResult ? 'Chạy AI lại' : 'Phục hồi & tách nền')}
            </button>
            <button
              onClick={handleContinue}
              disabled={!hasResult || isProcessing}
              className="flex-1 py-4 bg-slate-900 dark:bg-brand-500 text-white rounded-2xl font-black text-[10px] uppercase tracking-[0.15em] shadow-xl active:scale-95 disabled:opacity-40 transition-all flex items-center justify-center gap-1"
            >
              Chỉnh tiếp
              <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="3" d="M9 5l7 7-7 7" /></svg>
            </button>
          </div>
        </div>
      </div>

      {/* Preview */}
      <div className="flex-1 bg-slate-200 dark:bg-slate-950 relative flex flex-col items-center justify-center p-4 md:p-8 gap-3 h-[45dvh] md:h-full shrink-0 order-1 md:order-2 min-w-0">
        <button onClick={handleRetake} className="md:hidden absolute top-4 left-4 z-30 px-3 py-1.5 bg-white/80 dark:bg-slate-800/80 backdrop-blur-md text-slate-600 dark:text-slate-300 rounded-lg text-[9px] font-black uppercase tracking-widest shadow-sm">
          Chọn ảnh khác
        </button>

        {isProcessing && (
          <div className="absolute inset-0 z-40 bg-slate-900/60 backdrop-blur-md flex flex-col items-center justify-center">
            <div className="bg-white dark:bg-slate-900 p-6 rounded-3xl shadow-2xl flex flex-col items-center border border-white/10 max-w-[260px] text-center">
              <div className="w-10 h-10 border-4 border-brand-200 dark:border-brand-900 border-t-brand-600 dark:border-t-brand-400 rounded-full animate-spin mb-4" />
              <p className="text-slate-900 dark:text-white font-black text-[10px] uppercase tracking-widest">AI đang phục hồi & tách nền...</p>
              <p className="text-slate-400 text-[10px] mt-2">Có thể mất 20–60 giây</p>
            </div>
          </div>
        )}

        <div className="flex-1 min-h-0 w-full flex items-center justify-center">
          <div
            ref={containerRef}
            className={`relative shadow-2xl rounded-2xl md:rounded-[2rem] border-[4px] md:border-[10px] border-white dark:border-slate-800 overflow-hidden touch-none group ${hasResult ? 'cursor-col-resize' : ''}`}
            style={{
              aspectRatio: String(aspect),
              ...(aspect >= 1 ? { width: '100%', maxHeight: '100%' } : { height: '100%', maxWidth: '100%' }),
              ...(hasResult ? PREVIEW_BGS.find(b => b.id === previewBg)!.style : backdropStyle('#ffffff'))
            }}
            onMouseDown={() => { if (hasResult) draggingRef.current = true; }}
            onTouchStart={() => { if (hasResult) draggingRef.current = true; }}
            onMouseMove={e => moveSlider(e.clientX)}
            onTouchMove={e => moveSlider(e.touches[0].clientX)}
          >
            <img
              src={originalImage}
              alt="Ảnh gốc"
              className="absolute inset-0 w-full h-full object-contain pointer-events-none"
              style={hasResult ? { clipPath: `inset(0 0 0 ${sliderPosition}%)` } : undefined}
            />
            <canvas
              ref={canvasRef}
              className={`absolute inset-0 w-full h-full object-contain pointer-events-none ${hasResult ? '' : 'invisible'}`}
              style={{ clipPath: `inset(0 ${100 - sliderPosition}% 0 0)` }}
            />
            {hasResult && (
              <>
                <span className="absolute top-3 left-3 z-20 px-2 py-1 rounded-md bg-black/60 text-white text-[9px] font-black uppercase">Đã tách nền</span>
                <span className="absolute top-3 right-3 z-20 px-2 py-1 rounded-md bg-black/60 text-white text-[9px] font-black uppercase">Gốc</span>
                <div className="absolute top-0 bottom-0 w-0.5 bg-white z-30 shadow-[0_0_10px_rgba(0,0,0,0.3)]" style={{ left: `${sliderPosition}%` }}>
                  <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-8 h-8 bg-white rounded-full shadow-xl flex items-center justify-center border-2 border-brand-600 transition-transform group-hover:scale-110">
                    <svg className="w-4 h-4 text-brand-600" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="4" d="M8 9l4-4 4 4m0 6l-4 4-4-4" /></svg>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>

        {hasResult && (
          <div className="flex items-center gap-1 bg-white/90 dark:bg-slate-800/90 backdrop-blur p-1 rounded-xl shadow shrink-0">
            <span className="text-[9px] font-black uppercase text-slate-400 px-2">Nền xem thử</span>
            {PREVIEW_BGS.map(b => (
              <button key={b.id} onClick={() => setPreviewBg(b.id)} title={b.label}
                className={`w-7 h-7 rounded-lg border-2 ${previewBg === b.id ? 'border-brand-500 scale-110' : 'border-white dark:border-slate-700'}`}
                style={b.style} />
            ))}
          </div>
        )}
      </div>

      <EditHistorySidebar history={versions} currentIndex={currentIndex} onSelect={(_, i) => setCurrentIndex(i)} />
    </div>
  );
};

export default RestoreStudio;
