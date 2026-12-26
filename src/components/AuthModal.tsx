import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { X, Mail, Phone, Users, CheckCircle2, Search } from 'lucide-react';
import { apiFetch, setAuthToken } from '../lib/api';
import { COUNTRY_CODES } from '../lib/countryCodes';
import { getDeviceId } from '../lib/device';
import { signInWithGooglePopup } from '../lib/firebase';
import { syncUserProfileToFirestore } from '../lib/firestoreSync';
import { isSeededTestUsername } from '../lib/platform';
import type { Gender, Profile, SavedAccountHint } from '../types/hash3';
import { Avatar } from './Avatar';

interface AuthModalProps {
  open: boolean;
  initialMode: 'login' | 'register' | 'switch';
  savedAccounts: SavedAccountHint[];
  initialReferralCode?: string;
  onClose: () => void;
  onAuthenticated: (user: Profile, token: string) => void;
}

export function AuthModal({
  open,
  initialMode,
  savedAccounts,
  initialReferralCode = '',
  onClose,
  onAuthenticated,
}: AuthModalProps) {
  const [mode, setMode] = useState<'login' | 'register' | 'switch'>(initialMode);

  useEffect(() => {
    if (open) {
      setMode(
        initialMode === 'switch' && savedAccounts.length > 0 ? 'switch' : initialMode === 'switch' ? 'login' : initialMode
      );
      setError('');
    }
  }, [open, initialMode, savedAccounts.length]);
  const [regMethod, setRegMethod] = useState<'email' | 'phone'>('email');
  const [identifier, setIdentifier] = useState('');
  const [email, setEmail] = useState('');

  // Brevo 6-digit OTP states
  const [otpCode, setOtpCode] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [otpVerified, setOtpVerified] = useState(false);
  const [otpInfo, setOtpInfo] = useState('');
  const [otpBusy, setOtpBusy] = useState(false);

  // 232-country code picker states
  const [dialCode, setDialCode] = useState('+234');
  const [countrySearch, setCountrySearch] = useState('');
  const [showCountryPicker, setShowCountryPicker] = useState(false);
  const [phoneLocal, setPhoneLocal] = useState('');

  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [gender, setGender] = useState<Gender>('male');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [referralCode, setReferralCode] = useState(initialReferralCode);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);

  const filteredCountries = useMemo(() => {
    const q = countrySearch.trim().toLowerCase();
    if (!q) return COUNTRY_CODES;
    return COUNTRY_CODES.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.dial.includes(q) ||
        c.code.toLowerCase().includes(q)
    );
  }, [countrySearch]);

  const selectedCountry = useMemo(
    () => COUNTRY_CODES.find((c) => c.dial === dialCode) || COUNTRY_CODES[0],
    [dialCode]
  );

  if (!open) return null;

  async function handleGoogleSignIn() {
    setError('');
    setGoogleBusy(true);
    try {
      const { idToken } = await signInWithGooglePopup();
      const res = await apiFetch<{ token: string; user: Profile }>('/api/auth/google', {
        method: 'POST',
        body: JSON.stringify({
          id_token: idToken,
          referral_code: referralCode.trim() || undefined,
          device_id: getDeviceId(),
        }),
      });
      setAuthToken(res.token);
      syncUserProfileToFirestore(res.user).catch(() => {});
      onAuthenticated(res.user, res.token);
      onClose();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google Sign-In failed.';
      if (!msg.includes('popup-closed-by-user')) {
        if (msg.includes('NoCredentialException')) {
          setError(
            'No Google account was found on this phone. Add a Google account in Android Settings or sign in below with your email/password.'
          );
        } else if (msg.includes('28444') || msg.includes('Developer console')) {
          setError(
            'Android Google Sign-In needs the APK SHA-1 fingerprint added in Firebase Console for com.hash3media.app, or sign in below with your email/password.'
          );
        } else if (msg.includes('DB_TIMEOUT') || msg.includes('auth/internal-error')) {
          setError(
            'Google Sign-In timed out on this browser. Please close extra tabs or refresh and tap Sign in with Google again, or sign in below with your email/password.'
          );
        } else if (msg.includes('auth/popup-blocked')) {
          setError('Pop-up was blocked by your browser. Please allow pop-ups and try again.');
        } else if (msg.includes('auth/unauthorized-domain')) {
          setError(
            'This domain is not yet authorized in Firebase Authentication. Add hash3media.ai.studio under Authorized domains in Firebase Console.'
          );
        } else {
          setError(msg);
        }
      }
    } finally {
      setGoogleBusy(false);
    }
  }

  async function handleSendOtp() {
    setError('');
    setOtpInfo('');
    if (!email.includes('@')) {
      setError('Enter a valid email address before requesting a verification code.');
      return;
    }
    setOtpBusy(true);
    try {
      const res = await apiFetch<{
        sent: boolean;
        delivered: boolean;
        provider: 'brevo' | 'fallback_noreply';
        brevo_sent_today: number;
        daily_cap: number;
        preview_hint?: string;
      }>('/api/auth/send-otp', {
        method: 'POST',
        body: JSON.stringify({ email }),
      });
      if (res.delivered) {
        setOtpSent(true);
        setOtpVerified(false);
        setOtpInfo(
          `6-digit code sent via ${res.provider === 'brevo' ? 'Brevo' : 'Hash3 Media noreply'} (${res.brevo_sent_today}/${res.daily_cap} today).`
        );
      } else {
        setOtpSent(false);
        setOtpVerified(false);
        setError(
          res.preview_hint ||
            `Could not deliver OTP email (${res.brevo_sent_today}/${res.daily_cap} Brevo daily cap).`
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send OTP code.');
    } finally {
      setOtpBusy(false);
    }
  }

  async function handleVerifyOtp() {
    setError('');
    if (otpCode.trim().length !== 6) {
      setError('Enter the 6-digit OTP code from your email.');
      return;
    }
    setOtpBusy(true);
    try {
      await apiFetch<{ verified: boolean }>('/api/auth/verify-otp', {
        method: 'POST',
        body: JSON.stringify({ email, code: otpCode.trim() }),
      });
      setOtpVerified(true);
      setOtpInfo('Email verified with 6-digit OTP.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid or expired OTP code.');
    } finally {
      setOtpBusy(false);
    }
  }

  async function handleLogin(e: FormEvent) {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const data = await apiFetch<{ token: string; user: Profile }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ identifier, password }),
      });
      setAuthToken(data.token);
      onAuthenticated(data.user, data.token);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to log in.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleRegister(e: FormEvent) {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const fullPhone =
        regMethod === 'phone'
          ? `${dialCode}${phoneLocal.replace(/[^0-9]/g, '').replace(/^0+/, '')}`
          : undefined;
      const data = await apiFetch<{ token: string; user: Profile }>('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify({
          method: regMethod,
          email: regMethod === 'email' ? email : undefined,
          phone: fullPhone,
          first_name: firstName,
          last_name: lastName,
          gender,
          username,
          password,
          referral_code: referralCode || undefined,
          device_id: getDeviceId(),
        }),
      });
      setAuthToken(data.token);
      onAuthenticated(data.user, data.token);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create account.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Hash3 Media Account"
    >
      <div className="w-full max-w-md bg-white rounded-xl border border-[#E4E6EB] shadow-xl overflow-hidden max-h-[92vh] flex flex-col">
        <div className="px-5 py-4 border-b border-[#E4E6EB] flex items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-[#050505]">
              {mode === 'login'
                ? 'Sign in to Hash3 Media'
                : mode === 'register'
                ? 'Create your Hash3 Media account'
                : 'Choose Account'}
            </h2>
            <p className="text-xs text-[#65676B]">
              One shared account for Web &amp; Android APK · Up to 5 regular + 10 test accounts
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="w-10 h-10 rounded-full hover:bg-[#F0F2F5] flex items-center justify-center text-[#65676B]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Mode Tabs */}
        <div className="px-5 pt-4 flex items-center gap-1 bg-white">
          <div className="w-full flex items-center gap-1 p-1 bg-[#F0F2F5] rounded-lg">
            <button
              type="button"
              onClick={() => { setMode('login'); setError(''); }}
              className={`flex-1 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                mode === 'login' ? 'bg-white text-[#1877F2] shadow-sm' : 'text-[#65676B]'
              }`}
            >
              Login
            </button>
            <button
              type="button"
              onClick={() => { setMode('register'); setError(''); }}
              className={`flex-1 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                mode === 'register' ? 'bg-white text-[#1877F2] shadow-sm' : 'text-[#65676B]'
              }`}
            >
              Sign Up
            </button>
            {savedAccounts.length > 0 && (
              <button
                type="button"
                onClick={() => { setMode('switch'); setError(''); }}
                className={`flex-1 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap flex items-center justify-center gap-1 ${
                  mode === 'switch' ? 'bg-white text-[#1877F2] shadow-sm' : 'text-[#65676B]'
                }`}
              >
                <Users className="w-3.5 h-3.5" />
                Saved ({savedAccounts.length})
              </button>
            )}
          </div>
        </div>

        <div className="p-4 sm:p-5 overflow-y-auto overflow-x-hidden">
          {error && (
            <div className="mb-4 px-3 py-2.5 rounded-lg bg-[#FEE2E2] text-[#B91C1C] text-xs font-medium break-words">
              {error}
            </div>
          )}

          {(mode === 'login' || mode === 'register') && (
            <div className="mb-4 space-y-3">
              <button
                type="button"
                disabled={googleBusy || submitting}
                onClick={handleGoogleSignIn}
                className="w-full min-h-[44px] px-4 rounded-xl border border-[#CED0D4] bg-white hover:bg-[#F8FAFC] disabled:opacity-60 text-[#0B1B3F] text-sm font-semibold flex items-center justify-center gap-2.5 transition-colors shadow-[0_1px_2px_rgba(15,23,42,0.04)]"
              >
                <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    fill="#4285F4"
                    d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.27 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.98-3.09z"
                  />
                  <path
                    fill="#EA4335"
                    d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"
                  />
                </svg>
                <span>{googleBusy ? 'Signing in with Google...' : 'Sign in with Google'}</span>
              </button>
              <div className="flex items-center gap-3 text-[11px] font-medium text-[#65676B]">
                <span className="h-px flex-1 bg-[#E4E6EB]" />
                <span>or continue with Hash3 Media</span>
                <span className="h-px flex-1 bg-[#E4E6EB]" />
              </div>
            </div>
          )}

          {mode === 'switch' && (
            <div className="space-y-2.5">
              {savedAccounts.map((acc) => (
                <button
                  key={acc.id}
                  type="button"
                  onClick={() => {
                    setIdentifier(acc.identifier);
                    setPassword('');
                    setMode('login');
                  }}
                  className="w-full p-3 rounded-lg border border-[#E4E6EB] hover:bg-[#F0F2F5] flex items-center gap-3 text-left transition-colors"
                >
                  <Avatar name={acc.full_name} src={acc.avatar_url} size="md" />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-[#050505] truncate">{acc.full_name}</p>
                    <p className="text-xs text-[#65676B] truncate">
                      @{acc.username} · {acc.identifier}
                    </p>
                  </div>
                </button>
              ))}
              {(() => {
                const regularCount = savedAccounts.filter((a) => !isSeededTestUsername(a.username)).length;
                return regularCount < 5 ? (
                  <button
                    type="button"
                    onClick={() => setMode('register')}
                    className="w-full min-h-[44px] mt-2 rounded-lg bg-[#E7F3FF] text-[#1877F2] font-semibold text-sm hover:bg-[#DBEAFE] transition-colors"
                  >
                    Add another account ({regularCount}/5 regular · {savedAccounts.length} saved)
                  </button>
                ) : (
                  <p className="text-center text-xs text-[#65676B] pt-2">
                    5/5 regular accounts saved. You can still log into any of the 10 test accounts.
                  </p>
                );
              })()}
            </div>
          )}

          {mode === 'login' && (
            <form onSubmit={handleLogin} className="space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-[#050505] mb-1">
                  Email, Phone Number, or Username
                </label>
                <input
                  type="text"
                  required
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  placeholder="name@example.com or +23480..."
                  className="w-full min-h-[44px] px-3 rounded-lg border border-[#CED0D4] focus:border-[#1877F2] focus:outline-none text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#050505] mb-1">Password</label>
                <input
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter your password"
                  className="w-full min-h-[44px] px-3 rounded-lg border border-[#CED0D4] focus:border-[#1877F2] focus:outline-none text-sm"
                />
              </div>
              <button
                type="submit"
                disabled={submitting}
                className="w-full min-h-[44px] rounded-lg bg-[#1877F2] hover:bg-[#166FE5] disabled:opacity-60 text-white font-semibold text-sm transition-colors"
              >
                {submitting ? 'Logging in...' : 'Log In'}
              </button>
            </form>
          )}

          {mode === 'register' && (
            <form onSubmit={handleRegister} className="space-y-3">
              {/* Email vs Phone Selector */}
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setRegMethod('email')}
                  className={`min-h-[40px] rounded-lg border text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors ${
                    regMethod === 'email'
                      ? 'border-[#1877F2] bg-[#E7F3FF] text-[#1877F2]'
                      : 'border-[#CED0D4] text-[#65676B]'
                  }`}
                >
                  <Mail className="w-3.5 h-3.5" />
                  Register with Email
                </button>
                <button
                  type="button"
                  onClick={() => setRegMethod('phone')}
                  className={`min-h-[40px] rounded-lg border text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors ${
                    regMethod === 'phone'
                      ? 'border-[#1877F2] bg-[#E7F3FF] text-[#1877F2]'
                      : 'border-[#CED0D4] text-[#65676B]'
                  }`}
                >
                  <Phone className="w-3.5 h-3.5" />
                  Register with Phone
                </button>
              </div>

              {regMethod === 'email' ? (
                <div className="space-y-2">
                  <label className="block text-xs font-semibold text-[#050505]">
                    Email &amp; 6-Digit OTP Verification
                  </label>
                  <div className="flex items-stretch gap-2 w-full min-w-0">
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => {
                        setEmail(e.target.value);
                        setOtpSent(false);
                        setOtpVerified(false);
                      }}
                      placeholder="you@example.com"
                      className="flex-1 min-w-0 min-h-[42px] px-3 rounded-lg border border-[#CED0D4] focus:border-[#1877F2] focus:outline-none text-sm"
                    />
                    <button
                      type="button"
                      disabled={otpBusy}
                      onClick={handleSendOtp}
                      className="min-h-[42px] px-3 rounded-lg bg-[#E7F3FF] text-[#1877F2] hover:bg-[#DBEAFE] disabled:opacity-60 text-xs font-semibold whitespace-nowrap shrink-0"
                    >
                      {otpBusy ? 'Sending...' : otpSent ? 'Resend OTP' : 'Send OTP'}
                    </button>
                  </div>

                  {otpSent && !otpVerified && (
                    <div className="flex items-stretch gap-2 w-full min-w-0">
                      <input
                        type="text"
                        inputMode="numeric"
                        maxLength={6}
                        value={otpCode}
                        onChange={(e) => setOtpCode(e.target.value.replace(/[^0-9]/g, '').slice(0, 6))}
                        placeholder="6-digit OTP"
                        className="flex-1 min-w-0 min-h-[40px] px-3 rounded-lg border border-[#CED0D4] text-sm font-mono tracking-wider focus:border-[#1877F2] focus:outline-none"
                      />
                      <button
                        type="button"
                        disabled={otpBusy || otpCode.length !== 6}
                        onClick={handleVerifyOtp}
                        className="min-h-[40px] px-3 rounded-lg bg-[#1877F2] text-white disabled:opacity-60 text-xs font-semibold whitespace-nowrap shrink-0"
                      >
                        Verify Code
                      </button>
                    </div>
                  )}

                  {otpInfo && (
                    <p
                      className={`text-[11px] flex items-center gap-1 ${
                        otpVerified ? 'text-[#166534] font-semibold' : 'text-[#65676B]'
                      }`}
                    >
                      {otpVerified && <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />}
                      {otpInfo}
                    </p>
                  )}
                </div>
              ) : (
                <div className="space-y-1.5 relative">
                  <label className="block text-xs font-semibold text-[#050505]">
                    Phone Number (232 Countries)
                  </label>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => setShowCountryPicker((v) => !v)}
                      className="min-h-[42px] px-3 rounded-lg border border-[#CED0D4] bg-[#F8F9FA] text-xs font-semibold text-[#050505] whitespace-nowrap shrink-0"
                    >
                      {selectedCountry.code} {selectedCountry.dial}
                    </button>
                    <input
                      type="tel"
                      required
                      value={phoneLocal}
                      onChange={(e) => setPhoneLocal(e.target.value)}
                      placeholder="801 234 5678"
                      className="flex-1 min-h-[42px] px-3 rounded-lg border border-[#CED0D4] focus:border-[#1877F2] focus:outline-none text-sm"
                    />
                  </div>
                  {showCountryPicker && (
                    <div className="absolute left-0 right-0 top-full mt-1 z-20 bg-white border border-[#CED0D4] rounded-xl shadow-lg p-2 max-h-56 flex flex-col">
                      <div className="relative mb-2">
                        <Search className="w-3.5 h-3.5 text-[#65676B] absolute left-2.5 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          value={countrySearch}
                          onChange={(e) => setCountrySearch(e.target.value)}
                          placeholder="Search country or code (232)..."
                          className="w-full min-h-[34px] pl-8 pr-3 rounded-lg border border-[#E4E6EB] text-xs focus:border-[#1877F2] focus:outline-none"
                        />
                      </div>
                      <div className="overflow-y-auto divide-y divide-[#F0F2F5]">
                        {filteredCountries.map((c) => (
                          <button
                            key={`${c.code}-${c.dial}`}
                            type="button"
                            onClick={() => {
                              setDialCode(c.dial);
                              setShowCountryPicker(false);
                              setCountrySearch('');
                            }}
                            className="w-full px-2.5 py-2 text-left text-xs hover:bg-[#E7F3FF] flex items-center justify-between gap-2"
                          >
                            <span className="truncate text-[#050505]">
                              {c.name} ({c.code})
                            </span>
                            <span className="font-mono font-semibold text-[#1877F2] shrink-0">
                              {c.dial}
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-semibold text-[#050505] mb-1">First Name</label>
                  <input
                    type="text"
                    required
                    value={firstName}
                    onChange={(e) => setFirstName(e.target.value)}
                    className="w-full min-h-[42px] px-3 rounded-lg border border-[#CED0D4] focus:border-[#1877F2] focus:outline-none text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#050505] mb-1">Last Name</label>
                  <input
                    type="text"
                    required
                    value={lastName}
                    onChange={(e) => setLastName(e.target.value)}
                    className="w-full min-h-[42px] px-3 rounded-lg border border-[#CED0D4] focus:border-[#1877F2] focus:outline-none text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-semibold text-[#050505] mb-1">Gender</label>
                  <select
                    value={gender}
                    onChange={(e) => setGender(e.target.value as Gender)}
                    className="w-full min-h-[42px] px-3 rounded-lg border border-[#CED0D4] bg-white focus:border-[#1877F2] focus:outline-none text-sm"
                  >
                    <option value="male">Male</option>
                    <option value="female">Female</option>
                    <option value="other">Other</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#050505] mb-1">Username</label>
                  <input
                    type="text"
                    required
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="alex_h3"
                    className="w-full min-h-[42px] px-3 rounded-lg border border-[#CED0D4] focus:border-[#1877F2] focus:outline-none text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#050505] mb-1">Password</label>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="At least 6 characters"
                  className="w-full min-h-[42px] px-3 rounded-lg border border-[#CED0D4] focus:border-[#1877F2] focus:outline-none text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#050505] mb-1">
                  Referral Code (Optional)
                </label>
                <input
                  type="text"
                  value={referralCode}
                  onChange={(e) => setReferralCode(e.target.value)}
                  placeholder="Enter invite code"
                  className="w-full min-h-[42px] px-3 rounded-lg border border-[#CED0D4] focus:border-[#1877F2] focus:outline-none text-sm"
                />
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full min-h-[44px] mt-1 rounded-lg bg-[#1877F2] hover:bg-[#166FE5] disabled:opacity-60 text-white font-semibold text-sm transition-colors"
              >
                {submitting ? 'Creating account...' : 'Create Account'}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
