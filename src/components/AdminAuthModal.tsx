import React, { useState, useEffect } from 'react';
import { Lock, X } from 'lucide-react';
import { apiFetch, setAdminToken } from '../api';

interface AdminAuthModalProps {
  open: boolean;
  onClose: () => void;
  onAuthenticated: (actor: string) => void;
}

export function AdminAuthModal({ open, onClose, onAuthenticated }: AdminAuthModalProps) {
  const [needsClaim, setNeedsClaim] = useState(false);
  const [hasEnvPasscode, setHasEnvPasscode] = useState(false);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setPassword('');
    setConfirm('');
    apiFetch<{ needsClaim: boolean; hasEnvPasscode: boolean }>('/api/auth/status')
      .then((res) => {
        setNeedsClaim(res.needsClaim);
        setHasEnvPasscode(res.hasEnvPasscode);
      })
      .catch((err) => setError((err as Error).message));
  }, [open]);

  if (!open) return null;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (needsClaim) {
      if (password.length < 8) {
        setError('Use at least 8 characters for the admin password.');
        return;
      }
      if (password !== confirm) {
        setError('Passwords do not match.');
        return;
      }
    }
    setLoading(true);
    try {
      const endpoint = needsClaim ? '/api/auth/claim-admin' : '/api/auth/login';
      const data = await apiFetch<{ token: string; actor: string }>(endpoint, {
        method: 'POST',
        body: JSON.stringify({ password }),
      });
      setAdminToken(data.token);
      onAuthenticated(data.actor);
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 backdrop-blur-xs p-4">
      <div className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-xl">
        <div className="flex items-start justify-between gap-4 mb-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200">
              <Lock className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                {needsClaim ? 'Set Up Admin Access' : 'Admin Sign In'}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {needsClaim
                  ? 'First-run password setup (hashed with scrypt on the server)'
                  : hasEnvPasscode
                    ? 'Enter your configured ALO_ADMIN_PASSCODE'
                    : 'Enter your ALO Super Admin password'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200 transition-colors"
            aria-label="Close"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              {needsClaim ? 'New Admin Password' : 'Password'}
            </label>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={needsClaim ? 'Minimum 8 characters' : 'Enter admin password'}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600/30 focus:border-teal-600"
              autoFocus
              required
            />
          </div>

          {needsClaim && (
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Confirm Password
              </label>
              <input
                type="password"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                placeholder="Re-enter password"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600/30 focus:border-teal-600"
                required
              />
            </div>
          )}

          {error && (
            <p className="rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-3 py-2 text-xs text-red-700 dark:text-red-300">
              {error}
            </p>
          )}

          <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
            Your session token is held strictly in browser memory and never stored in localStorage. Protected admin mutations require this session on the server.
          </p>

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={loading}
              className="px-4 py-2 text-xs font-medium text-white bg-slate-900 dark:bg-teal-600 hover:bg-slate-800 dark:hover:bg-teal-500 rounded-lg transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {loading ? 'Verifying...' : needsClaim ? 'Claim Admin Access' : 'Sign In'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
