import { createFileRoute, redirect, useNavigate, useRouter } from "@tanstack/react-router";
import { Hub } from "aws-amplify/utils";
import { useEffect, useState, type FormEvent } from "react";
import { z } from "zod";

import { authService, authFailureMessage, socialDenialMessage, useAuth } from "../lib/auth";
import { SocialButtons } from "../components/auth/social-buttons";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../components/ui/card";

const searchSchema = z.object({
  redirect: z.string().optional(),
  error: z.string().optional(),
  error_description: z.string().optional(),
});

const PROVIDER_FAILED = "Sign-in with that provider failed. Try again or use another method.";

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
    if (session?.user) {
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
    socialDenialMessage(search.error_description) ?? (search.error ? PROVIDER_FAILED : null),
  );
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    return Hub.listen("auth", ({ payload }) => {
      if (payload.event !== "signInWithRedirect_failure") return;
      const text = (payload.data as { error?: { message?: string } } | undefined)?.error?.message;
      setError(socialDenialMessage(text) ?? PROVIDER_FAILED);
    });
  }, []);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);

    const res = await authService.signIn({ email: email.trim(), password });
    if (!res.ok) {
      setSubmitting(false);
      setError(authFailureMessage(res));
      return;
    }

    // Force a session re-read so the context reflects the new session.
    const { authService: svc } = await import("../lib/auth/auth-service");
    const { invalidateSession, setSession } = await import("../lib/auth/ensure-session");
    invalidateSession();
    const session = await svc.getSession();
    setSession(session);
    setLocalSession(session);

    await router.invalidate();
    const target = (search.redirect as string | undefined) ?? "/dashboard";
    navigate({ to: target as never, replace: true });
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-background px-4 py-12">
      <Card className="w-full max-w-sm">
        <CardHeader className="space-y-1">
          <CardTitle className="text-2xl">Sign in</CardTitle>
          <CardDescription>Sign in to your Trackdub account.</CardDescription>
        </CardHeader>
        <CardContent>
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
                  className="text-xs text-muted-foreground underline underline-offset-4 hover:text-foreground"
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
            <div role="alert" aria-live="polite" className="text-sm text-destructive">
              {error}
            </div>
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
          <div className="my-4 text-center text-xs text-muted-foreground">or</div>
          <SocialButtons verb="Sign in" disabled={submitting} onError={setError} />
          <p className="mt-4 text-center text-sm text-muted-foreground">
            Have an invitation?{" "}
            <a href="/signup" className="underline underline-offset-4">
              Sign up
            </a>
          </p>
        </CardContent>
      </Card>
    </main>
  );
}
