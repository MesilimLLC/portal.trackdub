import { createFileRoute, redirect, useNavigate, useRouter } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";
import { z } from "zod";
import { authService, useAuth } from "../lib/auth";
import { invalidateSession, setSession } from "../lib/auth/ensure-session";
import { OrDivider, SocialButtons } from "../features/auth/SocialButtons";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import { Card, CardContent, CardDescription, CardHeader } from "../components/ui/card";

const searchSchema = z.object({ email: z.string().optional() });

export const Route = createFileRoute("/sign-up")({
  ssr: false,
  validateSearch: searchSchema,
  head: () => ({
    meta: [
      { title: "Create account — Trackdub Portal" },
      { name: "description", content: "Create your Trackdub portal account." },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  beforeLoad: async ({ context }) => {
    let session = null;
    try {
      session = await context.auth.ensureSession();
    } catch {
      /* Render the form. */
    }
    if (session?.user) throw redirect({ to: "/dashboard" });
  },
  component: SignUpPage,
});

export const MIN_PASSWORD_LENGTH = 12;

function SignUpPage() {
  const search = Route.useSearch();
  const navigate = useNavigate();
  const router = useRouter();
  const { setLocalSession } = useAuth();
  const [step, setStep] = useState<"form" | "confirm">("form");
  const [email, setEmail] = useState(search.email ?? "");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function onSignUp(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    if (password.length < MIN_PASSWORD_LENGTH) {
      setError(`Password must be at least ${MIN_PASSWORD_LENGTH} characters.`);
      return;
    }
    if (password !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }
    setSubmitting(true);
    const res = await authService.signUp({ email, password });
    setSubmitting(false);
    if (!res.ok) return setError(res.message);
    setStep("confirm");
    setNotice("We sent a confirmation code to your email address.");
  }

  async function onConfirm(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    const confirmed = await authService.confirmSignUp({ email, code });
    if (!confirmed.ok) {
      setSubmitting(false);
      return setError(confirmed.message);
    }
    const signedIn = await authService.signIn({ email, password });
    if (!signedIn.ok || !signedIn.data.done) {
      setSubmitting(false);
      navigate({ to: "/login", replace: true });
      return;
    }
    invalidateSession();
    const session = await authService.getSession();
    setSession(session);
    setLocalSession(session);
    await router.invalidate();
    navigate({ to: "/dashboard", replace: true });
  }

  async function resend() {
    setError(null);
    const res = await authService.resendSignUpCode(email);
    if (res.ok) setNotice("A new code is on its way.");
    else setError(res.message);
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4 py-12">
      <Card className="w-full max-w-sm">
        <CardHeader className="space-y-1">
          <h1 className="text-2xl font-semibold leading-none tracking-tight">Create account</h1>
          <CardDescription>
            {step === "form" ? "Sign-up is by invitation." : "Enter the code we emailed you."}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {step === "form" ? (
            <>
              <form onSubmit={onSignUp} className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="email">Email</Label>
                  <Input
                    id="email"
                    type="email"
                    autoComplete="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    disabled={submitting}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="password">Password</Label>
                  <Input
                    id="password"
                    type="password"
                    autoComplete="new-password"
                    required
                    minLength={MIN_PASSWORD_LENGTH}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    disabled={submitting}
                    aria-describedby="password-help"
                  />
                  <p id="password-help" className="text-xs text-muted-foreground">
                    At least {MIN_PASSWORD_LENGTH} characters, with upper-case, lower-case and a
                    number.
                  </p>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="confirm">Confirm password</Label>
                  <Input
                    id="confirm"
                    type="password"
                    autoComplete="new-password"
                    required
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    disabled={submitting}
                  />
                </div>
                {error && (
                  <p role="alert" className="text-sm text-destructive">
                    {error}
                  </p>
                )}
                <Button type="submit" className="w-full" disabled={submitting}>
                  {submitting ? "Creating account…" : "Create account"}
                </Button>
              </form>
              <OrDivider />
              <SocialButtons verb="Sign up" onError={setError} />
            </>
          ) : (
            <form onSubmit={onConfirm} className="space-y-4">
              {notice && <p className="text-sm text-muted-foreground">{notice}</p>}
              <div className="space-y-2">
                <Label htmlFor="code">Confirmation code</Label>
                <Input
                  id="code"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  required
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  disabled={submitting}
                />
              </div>
              {error && (
                <p role="alert" className="text-sm text-destructive">
                  {error}
                </p>
              )}
              <Button type="submit" className="w-full" disabled={submitting}>
                {submitting ? "Confirming…" : "Confirm email"}
              </Button>
              <button
                type="button"
                className="block w-full text-center text-sm text-muted-foreground underline"
                onClick={() => void resend()}
              >
                Send a new code
              </button>
            </form>
          )}
          <p className="text-center text-sm text-muted-foreground">
            Already have an account?{" "}
            <a href="/login" className="underline hover:text-foreground">
              Sign in
            </a>
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
