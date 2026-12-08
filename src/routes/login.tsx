import { createFileRoute, redirect, useNavigate, useRouter } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";
import { z } from "zod";
import { authService, denialFromSearch, useAuth } from "../lib/auth";
import { invalidateSession, setSession } from "../lib/auth/ensure-session";
import { OrDivider, SocialButtons } from "../features/auth/SocialButtons";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../components/ui/card";

const searchSchema = z.object({
  redirect: z.string().optional(),
  // Cognito appends these to the redirect URL when a hosted sign-in is refused.
  error: z.string().optional(),
  error_description: z.string().optional(),
});

export const Route = createFileRoute("/login")({
  ssr: false,
  validateSearch: searchSchema,
  head: () => ({
    meta: [
      { title: "Sign in — Trackdub Portal" },
      { name: "description", content: "Sign in to the Trackdub portal." },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  beforeLoad: async ({ context, search }) => {
    let session = null;
    try {
      session = await context.auth.ensureSession();
    } catch {
      /* Let login render; transient errors appear inline. */
    }
    if (session?.user && !search.error) {
      throw redirect({ to: (search.redirect as never) ?? "/dashboard" });
    }
  },
  component: LoginPage,
});

function LoginPage() {
  const navigate = useNavigate();
  const router = useRouter();
  const search = Route.useSearch();
  const { setLocalSession, status: authStatus, error: sessionError, refresh } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(
    search.error || search.error_description
      ? (denialFromSearch(
          `?error=${search.error ?? ""}&error_description=${encodeURIComponent(search.error_description ?? "")}`,
        ) ?? null)
      : null,
  );
  const [submitting, setSubmitting] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    const res = await authService.signIn({ email, password });
    if (!res.ok) {
      setSubmitting(false);
      setError(res.message);
      return;
    }
    if (!res.data.done) {
      setSubmitting(false);
      setError(
        res.data.nextStep === "CONFIRM_SIGN_UP"
          ? "Confirm your email address first. Check your inbox for the code."
          : "Additional sign-in steps are not supported yet.",
      );
      return;
    }
    invalidateSession();
    const session = await authService.getSession();
    setSession(session);
    setLocalSession(session);
    await router.invalidate();
    navigate({ to: (search.redirect as never) ?? "/dashboard", replace: true });
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4 py-12">
      <Card className="w-full max-w-sm">
        <CardHeader className="space-y-1">
          <h1 className="text-2xl font-semibold leading-none tracking-tight">Sign in</h1>
          <CardDescription>Trackdub portal</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <form onSubmit={onSubmit} className="space-y-4">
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
              <div className="flex items-center justify-between">
                <Label htmlFor="password">Password</Label>
                <a
                  href="/forgot-password"
                  className="text-xs text-muted-foreground underline hover:text-foreground"
                >
                  Forgot password?
                </a>
              </div>
              <Input
                id="password"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                disabled={submitting}
              />
            </div>
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
            {authStatus === "unavailable" && (
              <p role="alert" className="text-sm text-destructive">
                {sessionError?.message ?? "Session service unavailable."}{" "}
                <button type="button" className="underline" onClick={() => void refresh()}>
                  Retry
                </button>
              </p>
            )}
            <Button type="submit" className="w-full" disabled={submitting}>
              {submitting ? "Signing in…" : "Sign in"}
            </Button>
          </form>
          <OrDivider />
          <SocialButtons onError={setError} />
          <p className="text-center text-sm text-muted-foreground">
            Have an invitation?{" "}
            <a href="/sign-up" className="underline hover:text-foreground">
              Create your account
            </a>
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
