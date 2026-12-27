import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AlertCircle, ArrowLeft, Eye, EyeOff, Loader2 } from 'lucide-react';
import { loginRequestSchema } from '@krikbuzz/shared';
import { BrandLogo } from '../components/common/BrandLogo';
import { extractApiErrorMessage, login } from '../services/authService';
import { useAuthStore } from '../store/useAuthStore';

export function LoginPage() {
  const navigate = useNavigate();
  const setSession = useAuthStore((s) => s.setSession);
  const authNotice = useAuthStore((s) => s.authNotice);
  const clearNotice = useAuthStore((s) => s.clearNotice);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<{ email?: string; password?: string }>({});

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);
    setFieldErrors({});
    clearNotice();

    const parsed = loginRequestSchema.safeParse({ email, password });
    if (!parsed.success) {
      const flattened = parsed.error.flatten().fieldErrors;
      setFieldErrors({
        email: flattened.email?.[0],
        password: flattened.password?.[0],
      });
      return;
    }

    setIsSubmitting(true);
    try {
      const result = await login(parsed.data);
      setSession(result);
      setPassword('');
      navigate('/match/demo');
    } catch (err) {
      setErrorMessage(extractApiErrorMessage(err, 'Unable to log in. Please try again.'));
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div className="mx-auto max-w-md py-4 sm:py-10">
      <div className="rounded-2xl border border-[#26364D] bg-[#152238] p-6 shadow-2xl shadow-black/30 sm:p-8">
        <div className="flex flex-col items-center text-center">
          <BrandLogo className="h-11 w-11" />
          <h1 className="mt-4 text-2xl font-bold tracking-tight text-[#F8FAFC]">Welcome back</h1>
          <p className="mt-1 text-sm text-[#94A3B8]">
            Sign in to predict overs, chat live, and ask the match
          </p>
        </div>

        {authNotice && (
          <div
            role="status"
            className="mt-5 flex items-start gap-2.5 rounded-xl border border-[#FBBF24]/35 bg-[#FBBF24]/10 px-3.5 py-2.5 text-sm text-[#FBBF24]"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{authNotice}</span>
          </div>
        )}

        {errorMessage && (
          <div
            role="alert"
            className="mt-5 flex items-start gap-2.5 rounded-xl border border-[#EF4444]/35 bg-[#EF4444]/10 px-3.5 py-2.5 text-sm text-[#EF4444]"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{errorMessage}</span>
          </div>
        )}

        <form onSubmit={(e) => void handleSubmit(e)} noValidate className="mt-6 space-y-4">
          <div>
            <label htmlFor="login-email" className="block text-sm font-medium text-[#F8FAFC]">
              Email
            </label>
            <input
              id="login-email"
              name="email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              aria-invalid={Boolean(fieldErrors.email)}
              aria-describedby={fieldErrors.email ? 'login-email-error' : undefined}
              placeholder="fan@example.com"
              className="mt-1.5 w-full rounded-xl border border-[#26364D] bg-[#0F192B] px-3.5 py-2.5 text-sm text-[#F8FAFC] placeholder-[#64748B] transition focus:border-[#20D995]"
            />
            {fieldErrors.email && (
              <p id="login-email-error" className="mt-1 text-xs text-[#EF4444]">
                {fieldErrors.email}
              </p>
            )}
          </div>

          <div>
            <label htmlFor="login-password" className="block text-sm font-medium text-[#F8FAFC]">
              Password
            </label>
            <div className="relative mt-1.5">
              <input
                id="login-password"
                name="password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                aria-invalid={Boolean(fieldErrors.password)}
                aria-describedby={fieldErrors.password ? 'login-password-error' : undefined}
                placeholder="Enter your password"
                className="w-full rounded-xl border border-[#26364D] bg-[#0F192B] px-3.5 py-2.5 pr-11 text-sm text-[#F8FAFC] placeholder-[#64748B] transition focus:border-[#20D995]"
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="absolute inset-y-0 right-0 flex w-10 items-center justify-center text-[#94A3B8] transition hover:text-[#F8FAFC]"
              >
                {showPassword ? (
                  <EyeOff className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Eye className="h-4 w-4" aria-hidden="true" />
                )}
              </button>
            </div>
            {fieldErrors.password && (
              <p id="login-password-error" className="mt-1 text-xs text-[#EF4444]">
                {fieldErrors.password}
              </p>
            )}
          </div>

          <button
            type="submit"
            disabled={isSubmitting}
            className="mt-2 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#20D995] px-4 py-2.5 text-sm font-bold text-[#080F1E] transition hover:bg-[#20D995]/90 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {isSubmitting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                Logging in…
              </>
            ) : (
              'Login'
            )}
          </button>
        </form>

        <div className="mt-6 space-y-3 border-t border-[#26364D] pt-5 text-center text-sm">
          <p className="text-[#94A3B8]">
            New to Krikbuzz Live?{' '}
            <Link to="/signup" className="font-semibold text-[#20D995] hover:underline">
              Create an account
            </Link>
          </p>
          <Link
            to="/match/demo"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#94A3B8] transition hover:text-[#F8FAFC]"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Return to live match
          </Link>
        </div>
      </div>
    </div>
  );
}
