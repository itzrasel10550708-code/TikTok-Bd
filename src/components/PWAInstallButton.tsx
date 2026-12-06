import React, {useState} from 'react';
import {Check, Copy, Download, Share2, Smartphone, X} from 'lucide-react';
import {usePWAInstall} from '../hooks/usePWAInstall';

interface PWAInstallModalProps {
  isOpen: boolean;
  onClose: () => void;
  isInstallable: boolean;
  isInstalled: boolean;
  isIOS: boolean;
  isInIframe: boolean;
  shareableUrl: string;
  onInstall: () => Promise<boolean>;
  onToast?: (msg: string) => void;
}

export const AppDownloadModal: React.FC<PWAInstallModalProps> = ({
  isOpen,
  onClose,
  isInstallable,
  isInstalled,
  isIOS,
  isInIframe,
  shareableUrl,
  onInstall,
  onToast,
}) => {
  const [copied, setCopied] = useState(false);

  if (!isOpen) return null;

  async function handleCopyLink() {
    try {
      await navigator.clipboard.writeText(shareableUrl);
      setCopied(true);
      onToast?.('App download link copied!');
      setTimeout(() => setCopied(false), 2200);
    } catch {
      onToast?.('Copy failed — long press the link to copy.');
    }
  }

  async function handleNativeShare() {
    if (navigator.share) {
      try {
        await navigator.share({
          title: 'TikTok BD App',
          text: 'Install TikTok BD App directly on your phone:',
          url: shareableUrl,
        });
        return;
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') return;
      }
    }
    await handleCopyLink();
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131722] p-5 shadow-2xl text-slate-900 dark:text-slate-100"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <img
              src="/pwa-192x192.png"
              alt="TikTok BD App Icon"
              className="w-12 h-12 rounded-xl border border-slate-200 dark:border-slate-700 shrink-0"
            />
            <div>
              <h3 className="font-display font-bold text-base leading-tight">
                TikTok BD Mobile App
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Install on Android / iPhone or share download link
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close app download dialog"
            className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="mt-4 space-y-3">
          {isInstallable && !isInstalled && (
            <button
              type="button"
              onClick={async () => {
                const ok = await onInstall();
                if (ok) {
                  onToast?.('TikTok BD installed to your home screen!');
                  onClose();
                }
              }}
              className="w-full h-11 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-sm font-bold flex items-center justify-center gap-2 shadow-md transition-colors"
            >
              <Download className="w-4 h-4" />
              Install App Now (1-Tap)
            </button>
          )}

          {!isInstallable && !isInstalled && isIOS && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0D12] p-3.5 text-xs space-y-1.5">
              <p className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                <Smartphone className="w-4 h-4 text-rose-500" />
                Install on iPhone / iPad (Safari)
              </p>
              <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                1. Open the app link below in <strong>Safari</strong>.<br />
                2. Tap the <strong>Share</strong> icon in Safari&apos;s toolbar.<br />
                3. Tap <strong>Add to Home Screen</strong> &rarr; <strong>Add</strong>.
              </p>
            </div>
          )}

          {!isInstallable && !isInstalled && !isIOS && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0D12] p-3.5 text-xs space-y-1.5">
              <p className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                <Smartphone className="w-4 h-4 text-emerald-500" />
                Install on Android Phone (Chrome)
              </p>
              <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                {isInIframe
                  ? 'Preview iframe blocks direct install. Open the link below directly in Chrome:'
                  : 'Open in Chrome on your phone to install as a standalone app:'}
                <br />
                1. Copy or open the app link below in <strong>Google Chrome</strong>.<br />
                2. Tap <strong>Install App</strong> (or Chrome menu <strong>⋮ &rarr; Install app / Add to Home screen</strong>).
              </p>
            </div>
          )}

          {isInstalled && (
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs font-semibold text-emerald-600 dark:text-emerald-400">
              TikTok BD is installed! Share the link below so friends can install it on their phones too.
            </div>
          )}

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0D12] p-3 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Shareable App Download Link
              </span>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="text"
                readOnly
                value={shareableUrl}
                onFocus={(e) => e.currentTarget.select()}
                className="flex-1 min-w-0 h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#131722] text-xs font-mono text-slate-700 dark:text-slate-200 focus:outline-none"
              />
              <button
                type="button"
                onClick={handleCopyLink}
                className="h-9 px-3 rounded-lg bg-slate-900 dark:bg-slate-700 hover:bg-slate-800 text-white text-xs font-semibold flex items-center gap-1.5 shrink-0 transition-colors"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                {copied ? 'Copied' : 'Copy'}
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2 pt-0.5">
              <button
                type="button"
                onClick={handleNativeShare}
                className="h-9 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors"
              >
                <Share2 className="w-3.5 h-3.5" />
                Share App Link
              </button>
              <a
                href={shareableUrl}
                target="_top"
                rel="noopener noreferrer"
                className="h-9 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors"
              >
                <Download className="w-3.5 h-3.5" />
                Open App Link
              </a>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

interface PWAInstallButtonProps {
  variant?: 'sidebar' | 'topbar';
  onToast?: (msg: string) => void;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  variant = 'sidebar',
  onToast,
}) => {
  const {isInstallable, isInstalled, isIOS, isInIframe, shareableUrl, install} = usePWAInstall();
  const [modalOpen, setModalOpen] = useState(false);

  // Suppress install CTA when already running in standalone installed mode
  if (isInstalled) {
    return null;
  }

  async function handlePrimaryClick() {
    if (isInstallable) {
      const ok = await install();
      if (ok) {
        onToast?.('TikTok BD installed!');
      }
      return;
    }
    setModalOpen(true);
  }

  return (
    <>
      {variant === 'sidebar' ? (
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={handlePrimaryClick}
            className="flex-1 h-10 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center justify-center gap-2 shadow-sm transition-colors whitespace-nowrap"
          >
            <Download className="w-4 h-4 shrink-0" />
            {isInstallable ? 'Install App' : isIOS ? 'Install on iOS' : 'Get Phone App'}
          </button>
          <button
            type="button"
            onClick={() => setModalOpen(true)}
            aria-label="Share app download link"
            title="Share App Download Link"
            className="w-10 h-10 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 flex items-center justify-center shrink-0 transition-colors"
          >
            <Share2 className="w-4 h-4" />
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setModalOpen(true)}
          aria-label="Download or share app"
          className="px-2.5 py-1.5 min-h-[34px] rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors"
        >
          <Download className="w-3.5 h-3.5" />
          {isInstallable ? 'Install' : 'Get App'}
        </button>
      )}

      <AppDownloadModal
        isOpen={modalOpen}
        onClose={() => setModalOpen(false)}
        isInstallable={isInstallable}
        isInstalled={isInstalled}
        isIOS={isIOS}
        isInIframe={isInIframe}
        shareableUrl={shareableUrl}
        onInstall={install}
        onToast={onToast}
      />
    </>
  );
};
