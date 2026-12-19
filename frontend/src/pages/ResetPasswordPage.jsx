import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import api from '../api/axios';
import PasswordField from '../components/PasswordField';
import logo from '../assets/worknest-logo.png';

const ResetPasswordPage = () => {
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token') || '';
  const isInvite = searchParams.get('invite') === '1'; // the link came from an invitation email

  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState(''); // frontend only, never sent
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');

    if (newPassword.length < 8) return setError('New password must be at least 8 characters.');
    if (newPassword !== confirmPassword) return setError('The two passwords do not match.');

    setSaving(true);
    try {
      await api.post('/auth/reset-password', { token, newPassword });
      setDone(true);
    } catch (err) {
      setError(err.response?.data?.message || 'Could not set the password. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-background p-6">
      <div className="w-full max-w-md">
        <img src={logo} alt="WorkNest" className="h-14 mb-8 mix-blend-multiply" />

        {done ? (
          <div className="bg-surface border border-line rounded-2xl p-6 space-y-4">
            <h1 className="text-xl font-semibold text-dark">{isInvite ? 'Your account is ready' : 'Password updated'}</h1>
            <p className="text-sm text-muted">
              {isInvite
                ? 'You can log in now with your email or username and your new password.'
                : 'Your new password is ready. You can log in now.'}
            </p>
            <Link
              to="/login"
              className="inline-block rounded-lg bg-primary hover:bg-primary-hover text-white text-sm font-medium px-5 py-2.5 transition-colors"
            >
              Go to login
            </Link>
          </div>
        ) : !token ? (
          <div className="bg-surface border border-line rounded-2xl p-6 space-y-4">
            <h1 className="text-xl font-semibold text-dark">This link isn't valid</h1>
            <p className="text-sm text-muted">Open the link from your email again, or request a new one.</p>
            <Link to="/forgot-password" className="inline-block text-sm font-medium text-primary hover:text-primary-hover">
              Request a new link
            </Link>
          </div>
        ) : (
          <>
            <h1 className="text-2xl font-semibold text-dark mb-1">
              {isInvite ? 'Welcome to WorkNest' : 'Set a new password'}
            </h1>
            <p className="text-muted mb-6">
              {isInvite
                ? 'Choose a password to finish setting up your account.'
                : "Choose a password you haven't used here before."}
            </p>
            <form onSubmit={handleSubmit} className="bg-surface border border-line rounded-2xl p-6 space-y-5">
              {error && (
                <div
                  role="alert"
                  className="rounded-lg border border-status-inactive/30 bg-status-inactive-soft px-4 py-3 text-sm text-status-inactive-text"
                >
                  {error}{' '}
                  {error.includes('expired') && (
                    <Link to="/forgot-password" className="font-medium underline">
                      Request a new link
                    </Link>
                  )}
                </div>
              )}

              <PasswordField
                label="New password"
                id="newPassword"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                autoComplete="new-password"
                placeholder="At least 8 characters"
                required
              />
              <PasswordField
                label="Confirm new password"
                id="confirmPassword"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                autoComplete="new-password"
                required
              />

              <button
                type="submit"
                disabled={saving || !newPassword || !confirmPassword}
                className="w-full rounded-lg bg-primary hover:bg-primary-hover disabled:opacity-60 disabled:cursor-not-allowed text-white font-medium py-2.5 transition-colors"
              >
                {saving ? 'Saving...' : 'Save new password'}
              </button>
            </form>
          </>
        )}
      </div>
    </div>
  );
};

export default ResetPasswordPage;