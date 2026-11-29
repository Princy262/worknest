import { useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../api/axios';
import FormField from '../components/FormField';
import logo from '../assets/worknest-logo.png';

const ForgotPasswordPage = () => {
  const [identifier, setIdentifier] = useState('');
  const [sending, setSending] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setSending(true);

    try {
      const { data } = await api.post('/auth/forgot-password', { identifier: identifier.trim() });
      setMessage(data.message);
    } catch (err) {
      setError(err.response?.data?.message || 'Could not send the request. Please try again.');
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-background p-6">
      <div className="w-full max-w-md">
        <img src={logo} alt="WorkNest" className="h-14 mb-8 mix-blend-multiply" />

        <h1 className="text-2xl font-semibold text-dark mb-1">Forgot your password?</h1>
        <p className="text-muted mb-6">
          Enter your email or username and we'll email you a link to set a new one.
        </p>

        {message ? (
          <div className="bg-surface border border-line rounded-2xl p-6 space-y-4">
            <div className="rounded-lg border border-status-active/30 bg-status-active-soft px-4 py-3 text-sm text-status-active-text">
              {message}
            </div>
            <Link to="/login" className="inline-block text-sm font-medium text-primary hover:text-primary-hover">
              Back to login
            </Link>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="bg-surface border border-line rounded-2xl p-6 space-y-5">
            {error && (
              <div
                role="alert"
                className="rounded-lg border border-status-inactive/30 bg-status-inactive-soft px-4 py-3 text-sm text-status-inactive-text"
              >
                {error}
              </div>
            )}

            <FormField
              label="Email or username"
              id="identifier"
              type="text"
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
              autoComplete="username"
              placeholder="you@company.com"
              required
            />

            <button
              type="submit"
              disabled={sending || !identifier.trim()}
              className="w-full rounded-lg bg-primary hover:bg-primary-hover disabled:opacity-60 disabled:cursor-not-allowed text-white font-medium py-2.5 transition-colors"
            >
              {sending ? 'Sending...' : 'Send reset link'}
            </button>
            {sending && (
              <p className="text-xs text-muted text-center">
                This can take up to a minute if the server was asleep.
              </p>
            )}

            <div className="text-center">
              <Link to="/login" className="text-sm text-muted hover:text-ink">
                Back to login
              </Link>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};

export default ForgotPasswordPage;