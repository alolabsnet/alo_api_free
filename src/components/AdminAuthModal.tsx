import React, { useState, useEffect } from 'react';
import { apiFetch, setAdminToken } from '../api';
import {
  AloAlert,
  AloButton,
  AloFormField,
  AloInput,
  AloMark,
  AloModal,
} from '@alolabs/design-system';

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
    <AloModal
      open={open}
      onClose={onClose}
      title={needsClaim ? 'Set Up Admin Access' : 'Admin Sign In'}
      description={
        needsClaim
          ? 'First-run password setup (hashed with scrypt on the server)'
          : hasEnvPasscode
            ? 'Enter your configured ALO_ADMIN_PASSCODE'
            : 'Enter your ALO Super Admin password'
      }
    >
      <div className="flex items-center gap-2.5 pb-1">
        <AloMark size={24} />
        <span className="text-xs font-medium text-[#526074] dark:text-slate-400">
          ALO Labs · api.alolabs.net
        </span>
      </div>

      <form onSubmit={handleSubmit} className="space-y-4">
        <AloFormField
          label={needsClaim ? 'New Admin Password' : 'Password'}
          htmlFor="alo-admin-password"
        >
          <AloInput
            id="alo-admin-password"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder={needsClaim ? 'Minimum 8 characters' : 'Enter admin password'}
            autoFocus
            required
          />
        </AloFormField>

        {needsClaim && (
          <AloFormField label="Confirm Password" htmlFor="alo-admin-confirm">
            <AloInput
              id="alo-admin-confirm"
              type="password"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              placeholder="Re-enter password"
              required
            />
          </AloFormField>
        )}

        {error && <AloAlert tone="error">{error}</AloAlert>}

        <p className="text-[11px] text-[#526074] dark:text-slate-400 leading-relaxed">
          Your session token is held strictly in browser memory and never stored in localStorage. Protected admin mutations require this session on the server.
        </p>

        <div className="flex items-center justify-end gap-2 pt-2">
          <AloButton variant="ghost" onClick={onClose}>
            Cancel
          </AloButton>
          <AloButton type="submit" variant="primary" loading={loading}>
            {loading ? 'Verifying...' : needsClaim ? 'Claim Admin Access' : 'Sign In'}
          </AloButton>
        </div>
      </form>
    </AloModal>
  );
}
