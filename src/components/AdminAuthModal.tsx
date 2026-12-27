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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-4">
      <div className="w-full max-w-md rounded-xl border border-line bg-surface p-6 shadow-xl">
        <div className="flex items-start justify-between gap-4 mb-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-line bg-surface-subtle text-foreground ">
              <Lock className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-foreground ">
                {needsClaim ? 'Set Up Admin Access' : 'Admin Sign In'}
              </h2>
              <p className="text-xs text-muted ">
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
            className="rounded-md p-1.5 text-muted hover:bg-surface-subtle hover:text-foreground transition-colors"
            aria-label="Close"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-foreground mb-1.5">
              {needsClaim ? 'New Admin Password' : 'Password'}
            </label>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={needsClaim ? 'Minimum 8 characters' : 'Enter admin password'}
              className="w-full rounded-lg border border-line-strong bg-surface px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-focus/30 focus:border-brand/30"
              autoFocus
              required
            />
          </div>

          {needsClaim && (
            <div>
              <label className="block text-xs font-medium text-foreground mb-1.5">
                Confirm Password
              </label>
              <input
                type="password"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                placeholder="Re-enter password"
                className="w-full rounded-lg border border-line-strong bg-surface px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-focus/30 focus:border-brand/30"
                required
              />
            </div>
          )}

          {error && (
            <p className="rounded-lg border border-error/40 bg-error-soft px-3 py-2 text-xs text-error ">
              {error}
            </p>
          )}

          <p className="text-[11px] text-muted leading-relaxed">
            Your session token is held strictly in browser memory and never stored in localStorage. Protected admin mutations require this session on the server.
          </p>

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium text-foreground hover:bg-surface-subtle rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={loading}
              className="px-4 py-2 text-xs font-medium text-on-primary bg-primary hover:bg-secondary rounded-lg transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {loading ? 'Verifying...' : needsClaim ? 'Claim Admin Access' : 'Sign In'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
