import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AlertCircle, ArrowLeft, Eye, EyeOff, Loader2 } from 'lucide-react';
import { signupRequestSchema } from '@krikbuzz/shared';
import { BrandLogo } from '../components/common/BrandLogo';
import { extractApiErrorMessage, signup } from '../services/authService';
import { useAuthStore } from '../store/useAuthStore';

interface SignupFieldErrors {
  name?: string;
  email?: string;
  password?: string;
  confirmPassword?: string;
}

export function SignupPage() {
  const navigate = useNavigate();
  const setSession = useAuthStore((s) => s.setSession);

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<SignupFieldErrors>({});

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);
    setFieldErrors({});

    const parsed = signupRequestSchema.safeParse({ name, email, password });
    const nextErrors: SignupFieldErrors = {};

    if (!parsed.success) {
      const flattened = parsed.error.flatten().fieldErrors;
      nextErrors.name = flattened.name?.[0];
      nextErrors.email = flattened.email?.[0];
      nextErrors.password = flattened.password?.[0];
    }

    if (password !== confirmPassword) {
      nextErrors.confirmPassword = 'Passwords do not match';
    }

    if (Object.values(nextErrors).some(Boolean) || !parsed.success) {
      setFieldErrors(nextErrors);
      return;
    }

    setIsSubmitting(true);
    try {
      const result = await signup(parsed.data);
      setSession(result);
      setPassword('');
      setConfirmPassword('');
      navigate('/match/demo');
    } catch (err) {
      setErrorMessage(
        extractApiErrorMessage(err, 'Unable to create your account. Please try again.'),
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div className="mx-auto max-w-md py-4 sm:py-8">
      <div className="rounded-2xl border border-[#26364D] bg-[#152238] p-6 shadow-2xl shadow-black/30 sm:p-8">
        <div className="flex flex-col items-center text-center">
          <BrandLogo className="h-11 w-11" />
          <h1 className="mt-4 text-2xl font-bold tracking-tight text-[#F8FAFC]">
            Create account
          </h1>
          <p className="mt-1 text-sm text-[#94A3B8]">
            Join Krikbuzz Live as a fan to compete on the leaderboard
          </p>
        </div>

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
            <label htmlFor="signup-name" className="block text-sm font-medium text-[#F8FAFC]">
              Full name
            </label>
            <input
              id="signup-name"
              name="name"
              type="text"
              autoComplete="name"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              aria-invalid={Boolean(fieldErrors.name)}
              aria-describedby={fieldErrors.name ? 'signup-name-error' : undefined}
              placeholder="Cricket Fan"
              className="mt-1.5 w-full rounded-xl border border-[#26364D] bg-[#0F192B] px-3.5 py-2.5 text-sm text-[#F8FAFC] placeholder-[#64748B] transition focus:border-[#20D995]"
            />
            {fieldErrors.name && (
              <p id="signup-name-error" className="mt-1 text-xs text-[#EF4444]">
                {fieldErrors.name}
              </p>
            )}
          </div>

          <div>
            <label htmlFor="signup-email" className="block text-sm font-medium text-[#F8FAFC]">
              Email
            </label>
            <input
              id="signup-email"
              name="email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              aria-invalid={Boolean(fieldErrors.email)}
              aria-describedby={fieldErrors.email ? 'signup-email-error' : undefined}
              placeholder="fan@example.com"
              className="mt-1.5 w-full rounded-xl border border-[#26364D] bg-[#0F192B] px-3.5 py-2.5 text-sm text-[#F8FAFC] placeholder-[#64748B] transition focus:border-[#20D995]"
            />
            {fieldErrors.email && (
              <p id="signup-email-error" className="mt-1 text-xs text-[#EF4444]">
                {fieldErrors.email}
              </p>
            )}
          </div>

          <div>
            <label htmlFor="signup-password" className="block text-sm font-medium text-[#F8FAFC]">
              Password
            </label>
            <div className="relative mt-1.5">
              <input
                id="signup-password"
                name="password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="new-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                aria-invalid={Boolean(fieldErrors.password)}
                aria-describedby={fieldErrors.password ? 'signup-password-error' : undefined}
                placeholder="At least 8 characters"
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
              <p id="signup-password-error" className="mt-1 text-xs text-[#EF4444]">
                {fieldErrors.password}
              </p>
            )}
          </div>

          <div>
            <label
              htmlFor="signup-confirm-password"
              className="block text-sm font-medium text-[#F8FAFC]"
            >
              Confirm password
            </label>
            <div className="relative mt-1.5">
              <input
                id="signup-confirm-password"
                name="confirmPassword"
                type={showConfirmPassword ? 'text' : 'password'}
                autoComplete="new-password"
                required
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                aria-invalid={Boolean(fieldErrors.confirmPassword)}
                aria-describedby={
                  fieldErrors.confirmPassword ? 'signup-confirm-password-error' : undefined
                }
                placeholder="Re-enter your password"
                className="w-full rounded-xl border border-[#26364D] bg-[#0F192B] px-3.5 py-2.5 pr-11 text-sm text-[#F8FAFC] placeholder-[#64748B] transition focus:border-[#20D995]"
              />
              <button
                type="button"
                onClick={() => setShowConfirmPassword((prev) => !prev)}
                aria-label={showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'}
                className="absolute inset-y-0 right-0 flex w-10 items-center justify-center text-[#94A3B8] transition hover:text-[#F8FAFC]"
              >
                {showConfirmPassword ? (
                  <EyeOff className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Eye className="h-4 w-4" aria-hidden="true" />
                )}
              </button>
            </div>
            {fieldErrors.confirmPassword && (
              <p id="signup-confirm-password-error" className="mt-1 text-xs text-[#EF4444]">
                {fieldErrors.confirmPassword}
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
                Creating account…
              </>
            ) : (
              'Register'
            )}
          </button>
        </form>

        <div className="mt-6 space-y-3 border-t border-[#26364D] pt-5 text-center text-sm">
          <p className="text-[#94A3B8]">
            Already have an account?{' '}
            <Link to="/login" className="font-semibold text-[#20D995] hover:underline">
              Log in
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
