import { useEffect, useState, type FormEvent } from 'react';
import { Eye, EyeOff, Moon, Sun } from 'lucide-react';
import { useAuth, type DemoStore } from '../context/AuthContext.tsx';
import { DEFAULT_COUNTRY_CODE } from '../../shared/countries.ts';
import { validateGstin } from '../../shared/localization.ts';
import { CountrySelect, PhoneInput, type PhoneValue } from './LocalizationControls.tsx';
import { AppLogo, btnPrimary, inputClass, labelClass } from './ui.tsx';

export function AuthScreen({
  initialMode = 'login',
  onModeChange,
  notice,
}: {
  initialMode?: 'login' | 'register';
  onModeChange?: (mode: 'login' | 'register') => void;
  notice?: string;
}) {
  const { login, register, demoLoginEnabled, fetchDemoAccounts, theme, toggleTheme, toast } = useAuth();
  const [mode, setMode] = useState<'login' | 'register'>(initialMode);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);

  const [shopName, setShopName] = useState('');
  const [ownerName, setOwnerName] = useState('');
  const [countryCode, setCountryCode] = useState(DEFAULT_COUNTRY_CODE);
  const [phoneState, setPhoneState] = useState<PhoneValue>({
    countryCode: DEFAULT_COUNTRY_CODE,
    callingCode: '+91',
    nationalNumber: '',
    formatted: '',
    valid: true,
  });
  const [gstRegistered, setGstRegistered] = useState(false);
  const [gstin, setGstin] = useState('');
  const [submitted, setSubmitted] = useState(false);

  const [demoStores, setDemoStores] = useState<DemoStore[]>([]);
  const [demoLoading, setDemoLoading] = useState(false);
  const [selectedStoreId, setSelectedStoreId] = useState('');
  const [selectedDemoRole, setSelectedDemoRole] = useState('');

  useEffect(() => {
    setMode(initialMode);
  }, [initialMode]);

  useEffect(() => {
    if (!demoLoginEnabled) return;
    let active = true;
    setDemoLoading(true);
    fetchDemoAccounts()
      .then((res) => {
        if (!active || !res.enabled) return;
        const stores = res.stores || [];
        setDemoStores(stores);
        if (stores.length > 0) {
          setSelectedStoreId((prev) => prev || stores[0].id);
        }
      })
      .catch(() => {
        if (active) setDemoStores([]);
      })
      .finally(() => {
        if (active) setDemoLoading(false);
      });
    return () => {
      active = false;
    };
  }, [demoLoginEnabled, fetchDemoAccounts]);

  const activeDemoStore = demoStores.find((s) => s.id === selectedStoreId) || demoStores[0];

  const switchMode = (next: 'login' | 'register') => {
    setMode(next);
    setError('');
    setShowPassword(false);
    onModeChange?.(next);
  };

  const handleSelectDemoStore = (storeId: string) => {
    setSelectedStoreId(storeId);
    setError('');
    const store = demoStores.find((s) => s.id === storeId);
    if (!store) return;
    if (selectedDemoRole) {
      const match = store.accounts.find((a) => a.role === selectedDemoRole) || store.accounts[0];
      if (match) {
        setSelectedDemoRole(match.role);
        setEmail(match.email);
        setPassword(match.password);
      }
    }
  };

  const handleSelectDemoAccount = (roleValue: string) => {
    setSelectedDemoRole(roleValue);
    setError('');
    if (!roleValue || !activeDemoStore) return;
    const match = activeDemoStore.accounts.find((a) => a.role === roleValue);
    if (!match) return;
    setEmail(match.email);
    setPassword(match.password);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    const trimmedEmail = email.trim();
    if (!trimmedEmail || !password) {
      setError('Please enter your work email and password.');
      return;
    }
    if (mode === 'register' && password.length < 8) {
      setError('Password must be at least 8 characters.');
      return;
    }
    if (mode === 'register') {
      setSubmitted(true);
      if (!shopName.trim() || !ownerName.trim()) {
        setError('Please enter your store name and your name.');
        return;
      }
      if (phoneState.nationalNumber && !phoneState.valid) {
        setError(phoneState.error || 'Enter a valid phone number.');
        return;
      }
      if (countryCode === 'IN' && gstRegistered && gstin.trim() && !validateGstin(gstin)) {
        setError('Enter a valid 15-character GSTIN or leave it blank for now.');
        return;
      }
    }
    setBusy(true);
    try {
      if (mode === 'login') {
        await login(trimmedEmail, password, rememberMe);
        toast('success', 'Signed in', 'Welcome back to VyaparMitra.');
      } else {
        await register({
          shopName: shopName.trim(),
          ownerName: ownerName.trim(),
          email: trimmedEmail,
          password,
          countryCode,
          phone: phoneState.nationalNumber ? phoneState.formatted : undefined,
          phoneCountryCode: phoneState.countryCode,
          phoneNationalNumber: phoneState.nationalNumber || undefined,
          gstRegistered: countryCode === 'IN' ? gstRegistered : false,
          gstin: countryCode === 'IN' && gstin.trim() ? gstin.trim().toUpperCase() : undefined,
        });
        toast('success', 'Account created', 'Your store workspace is ready.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in. Please check your credentials.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-canvas text-ink flex flex-col">
      <header className="flex items-center justify-between gap-4 px-4 sm:px-8 h-16 border-b border-line bg-surface shrink-0">
        <button
          type="button"
          onClick={() => switchMode('login')}
          className="inline-flex items-center gap-2.5 text-ink whitespace-nowrap shrink-0 cursor-pointer"
        >
          <AppLogo className="h-7 w-auto" />
          <span className="font-display text-[16px] font-semibold tracking-tight">VyaparMitra</span>
        </button>
        <div className="flex items-center gap-2 sm:gap-3 shrink-0">
          <button
            type="button"
            onClick={toggleTheme}
            className="p-2 text-ink-secondary hover:text-ink rounded-md hover:bg-surface-muted transition-colors cursor-pointer min-h-[40px] min-w-[40px] flex items-center justify-center"
            aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
          >
            {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
          <button
            type="button"
            onClick={() => switchMode(mode === 'login' ? 'register' : 'login')}
            className="text-[13.5px] font-medium text-ink-secondary hover:text-ink transition-colors whitespace-nowrap shrink-0 cursor-pointer px-2 py-1.5"
          >
            {mode === 'login' ? 'Create account' : 'Sign in'}
          </button>
        </div>
      </header>

      <main className="flex-1 flex flex-col items-center justify-center px-4 py-10 sm:py-16">
        <div className="w-full max-w-[420px] space-y-6">
          <div className="text-center space-y-2">
            <h1 className="font-display text-[26px] sm:text-[28px] font-semibold tracking-tight text-ink leading-tight [text-wrap:balance]">
              {mode === 'login' ? 'Welcome back' : 'Create your store'}
            </h1>
            <p className="text-[14px] text-ink-secondary leading-relaxed">
              {mode === 'login'
                ? 'Sign in to manage your store and orders.'
                : 'Manage products, track inventory, process customer orders, and coordinate deliveries from one connected workspace.'}
            </p>
          </div>

          <div className="bg-surface border border-line rounded-lg p-5 sm:p-7 space-y-5">
            {notice && !error && (
              <div className="px-3.5 py-2.5 text-[13px] text-ink-secondary bg-surface-muted border border-line rounded-md">
                {notice}
              </div>
            )}

            {error && (
              <div
                role="alert"
                className="px-3.5 py-2.5 text-[13px] text-red-800 dark:text-red-300 bg-red-50/70 dark:bg-red-950/30 border border-red-200 dark:border-red-900/60 rounded-md"
              >
                {error}
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4" noValidate>
              {mode === 'register' && (
                <>
                  <div>
                    <label className={labelClass} htmlFor="auth-shop">
                      Store name
                    </label>
                    <input
                      id="auth-shop"
                      type="text"
                      required
                      value={shopName}
                      onChange={(e) => setShopName(e.target.value)}
                      placeholder="Indus Retail House"
                      className={inputClass}
                    />
                  </div>
                  <div>
                    <label className={labelClass} htmlFor="auth-owner">
                      Your name
                    </label>
                    <input
                      id="auth-owner"
                      type="text"
                      required
                      value={ownerName}
                      onChange={(e) => setOwnerName(e.target.value)}
                      placeholder="Ananya Deshmukh"
                      className={inputClass}
                    />
                  </div>
                  <CountrySelect
                    label="Country"
                    value={countryCode}
                    onChange={(nextCountry) => {
                      setCountryCode(nextCountry.iso2);
                      setPhoneState((prev) => ({
                        ...prev,
                        countryCode: nextCountry.iso2,
                        callingCode: nextCountry.callingCode,
                      }));
                    }}
                  />
                  <PhoneInput
                    label="Phone"
                    countryCode={phoneState.countryCode}
                    nationalNumber={phoneState.nationalNumber}
                    onChange={setPhoneState}
                    showValidationError={submitted}
                  />
                  {countryCode === 'IN' && (
                    <div className="space-y-3 pt-1">
                      <label className="inline-flex items-center gap-2 text-[13px] text-ink-secondary cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={gstRegistered}
                          onChange={(e) => setGstRegistered(e.target.checked)}
                          className="w-4 h-4 rounded accent-indigo-700"
                        />
                        <span>Registered for Indian GST</span>
                      </label>
                      {gstRegistered && (
                        <div>
                          <label className={labelClass} htmlFor="auth-gstin">
                            GSTIN (optional)
                          </label>
                          <input
                            id="auth-gstin"
                            value={gstin}
                            maxLength={15}
                            onChange={(e) => setGstin(e.target.value.toUpperCase())}
                            placeholder="27AABCI1234F1Z5"
                            className={`${inputClass} font-mono uppercase`}
                          />
                        </div>
                      )}
                    </div>
                  )}
                </>
              )}

              <div>
                <label className={labelClass} htmlFor="auth-email">
                  Work email
                </label>
                <input
                  id="auth-email"
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@company.com"
                  className={inputClass}
                />
              </div>

              <div>
                <label className={labelClass} htmlFor="auth-password">
                  Password
                </label>
                <div className="relative">
                  <input
                    id="auth-password"
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={mode === 'register' ? 8 : 1}
                    autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={mode === 'register' ? 'At least 8 characters' : 'Enter your password'}
                    className={`${inputClass} pr-10`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1.5 text-ink-secondary hover:text-ink rounded cursor-pointer"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {mode === 'login' && (
                <label className="inline-flex items-center gap-2 text-[13px] text-ink-secondary cursor-pointer select-none pt-0.5">
                  <input
                    type="checkbox"
                    checked={rememberMe}
                    onChange={(e) => setRememberMe(e.target.checked)}
                    className="w-4 h-4 rounded accent-indigo-700"
                  />
                  <span>Remember me on this device</span>
                </label>
              )}

              <button type="submit" disabled={busy} className={`${btnPrimary} w-full min-h-[42px] mt-1`}>
                {busy
                  ? mode === 'login'
                    ? 'Signing in...'
                    : 'Creating store...'
                  : mode === 'login'
                    ? 'Sign in'
                    : 'Create account'}
              </button>
            </form>

            {mode === 'login' && demoLoginEnabled && (demoLoading || demoStores.length > 0) && (
              <div className="pt-5 border-t border-line space-y-3">
                <div>
                  <p className="text-[12.5px] font-semibold text-ink">Development Workspaces</p>
                  <p className="text-[12px] text-ink-secondary mt-0.5">
                    Pick a seeded store and role to populate real sign-in credentials. Hidden in production.
                  </p>
                </div>
                {demoStores.length === 0 ? (
                  <div className="space-y-3 animate-pulse" aria-hidden="true" data-testid="demo-workspaces-skeleton">
                    <div className="space-y-1.5">
                      <div className="h-3 w-16 rounded bg-surface-muted" />
                      <div className="h-[38px] rounded-md bg-surface-muted" />
                    </div>
                    <div className="space-y-1.5">
                      <div className="h-3 w-20 rounded bg-surface-muted" />
                      <div className="h-[38px] rounded-md bg-surface-muted" />
                    </div>
                  </div>
                ) : (
                  <>
                    <div>
                      <label className={labelClass} htmlFor="dev-store-select">
                        Store
                      </label>
                      <select
                        id="dev-store-select"
                        value={selectedStoreId}
                        onChange={(e) => handleSelectDemoStore(e.target.value)}
                        className={inputClass}
                      >
                        {demoStores.map((st) => (
                          <option key={st.id} value={st.id}>
                            {st.name} - {st.scenario} ({st.city})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className={labelClass} htmlFor="dev-account-select">
                        Role account
                      </label>
                      <select
                        id="dev-account-select"
                        value={selectedDemoRole}
                        onChange={(e) => handleSelectDemoAccount(e.target.value)}
                        className={inputClass}
                      >
                        <option value="">Select a role...</option>
                        {(activeDemoStore?.accounts || []).map((acc) => (
                          <option key={acc.role} value={acc.role}>
                            {acc.label} - {acc.name} ({acc.email})
                          </option>
                        ))}
                      </select>
                    </div>
                  </>
                )}
              </div>
            )}
          </div>

          <p className="text-center text-[13px] text-ink-secondary">
            {mode === 'login' ? (
              <>
                New to VyaparMitra?{' '}
                <button
                  type="button"
                  onClick={() => switchMode('register')}
                  className="font-medium text-accent hover:text-accent-hover cursor-pointer"
                >
                  Create a store account
                </button>
              </>
            ) : (
              <>
                Already have an account?{' '}
                <button
                  type="button"
                  onClick={() => switchMode('login')}
                  className="font-medium text-accent hover:text-accent-hover cursor-pointer"
                >
                  Sign in
                </button>
              </>
            )}
          </p>
        </div>
      </main>
    </div>
  );
}
