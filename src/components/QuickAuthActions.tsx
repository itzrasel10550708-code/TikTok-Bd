import {Loader2, Sparkles} from 'lucide-react';
import {useState} from 'react';
import {
  formatFriendlyAuthError,
  loginWithGoogle,
  quickStartLogin,
} from '../lib/firebaseService';
import type {UserProfile} from '../types';

interface QuickAuthActionsProps {
  onAuthSuccess?: (user: UserProfile) => void;
  onOpenEmailModal: () => void;
  googleOnly?: boolean;
  googleLabel?: string;
  secondaryLabel?: string;
}

function GoogleGlyph() {
  return (
    <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.745 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-8.97Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
      />
    </svg>
  );
}

export function QuickAuthActions({
  onAuthSuccess,
  onOpenEmailModal,
  googleOnly = false,
  googleLabel = 'Continue with Gmail / Google',
  secondaryLabel = 'Use Email or Username',
}: QuickAuthActionsProps) {
  const [loadingMode, setLoadingMode] = useState<'google' | 'quick' | null>(null);
  const [error, setError] = useState('');

  async function handleGoogle() {
    setError('');
    setLoadingMode('google');
    try {
      const profile = await loginWithGoogle();
      onAuthSuccess?.(profile);
    } catch (err) {
      setError(formatFriendlyAuthError(err));
    } finally {
      setLoadingMode(null);
    }
  }

  async function handleQuickGuest() {
    setError('');
    setLoadingMode('quick');
    try {
      const profile = await quickStartLogin();
      onAuthSuccess?.(profile);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Quick sign-in failed. Please try again.');
    } finally {
      setLoadingMode(null);
    }
  }

  const busy = loadingMode !== null;

  return (
    <div className="space-y-2.5 text-left">
      {error && (
        <div className="px-3.5 py-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs leading-relaxed">
          {error}
        </div>
      )}

      <button
        type="button"
        onClick={handleGoogle}
        disabled={busy}
        className="w-full h-11 rounded-xl bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-900 dark:text-white border border-slate-300 dark:border-slate-700 font-semibold text-sm flex items-center justify-center gap-2.5 transition-colors disabled:opacity-60"
      >
        {loadingMode === 'google' ? <Loader2 className="w-4 h-4 animate-spin" /> : <GoogleGlyph />}
        {googleLabel}
      </button>

      {!googleOnly && (
        <button
          type="button"
          onClick={handleQuickGuest}
          disabled={busy}
          className="w-full h-11 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-semibold text-sm flex items-center justify-center gap-2 transition-colors disabled:opacity-60"
        >
          {loadingMode === 'quick' ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : (
            <Sparkles className="w-4 h-4" />
          )}
          Quick Guest Sign-In (1-Tap)
        </button>
      )}

      <button
        type="button"
        onClick={onOpenEmailModal}
        disabled={busy}
        className="w-full h-10 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 font-semibold text-xs transition-colors disabled:opacity-60"
      >
        {secondaryLabel}
      </button>
    </div>
  );
}
