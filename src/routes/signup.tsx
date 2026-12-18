import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";
import { z } from "zod";

import {
  authService,
  authFailureMessage,
  MIN_PASSWORD_LENGTH,
  PASSWORD_TOO_SHORT_MESSAGE,
} from "../lib/auth";
import { SocialButtons } from "../components/auth/social-buttons";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../components/ui/card";

const searchSchema = z.object({
  email: z.string().optional(),
});

export const Route = createFileRoute("/signup")({
  ssr: false,
  validateSearch: searchSchema,
  head: () => ({
    meta: [
      { title: "Sign up — Trackdub Portal" },
      { name: "description", content: "Create a Trackdub account with an invitation." },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: SignupPage,
});

function SignupPage() {
  const navigate = useNavigate();
  const search = Route.useSearch();
  const [step, setStep] = useState<"details" | "confirm">("details");
  const [email, setEmail] = useState(search.email ?? "");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function onSignUp(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    if (password.length < MIN_PASSWORD_LENGTH) {
      setError(PASSWORD_TOO_SHORT_MESSAGE);
      return;
    }
    setSubmitting(true);
    const res = await authService.signUp({ email: email.trim(), password });
    setSubmitting(false);
    if (!res.ok) {
      setError(authFailureMessage(res));
      return;
    }
    setStep("confirm");
  }

  async function onConfirm(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setSubmitting(true);
    const res = await authService.confirmSignUp({ email: email.trim(), code: code.trim() });
    setSubmitting(false);
    if (!res.ok) {
      setError(authFailureMessage(res));
      return;
    }
    navigate({ to: "/login", replace: true });
  }

  async function onResend() {
    setError(null);
    setNotice(null);
    const res = await authService.resendSignUpCode({ email: email.trim() });
    if (!res.ok) {
      setError(authFailureMessage(res));
      return;
    }
    setNotice("A new code has been sent to your email.");
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-background px-4 py-12">
      <Card className="w-full max-w-sm">
        <CardHeader className="space-y-1">
          <CardTitle className="text-2xl">
            {step === "details" ? "Sign up" : "Confirm your email"}
          </CardTitle>
          <CardDescription>
            {step === "details"
              ? "Sign-up is by invitation. Use the email address your invitation was sent to."
              : `Enter the code we sent to ${email.trim()}.`}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {step === "details" ? (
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
                    aria-describedby="password-hint"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    disabled={submitting}
                  />
                  <p id="password-hint" className="text-xs text-muted-foreground">
                    At least {MIN_PASSWORD_LENGTH} characters.
                  </p>
                </div>
                <div role="alert" aria-live="polite" className="text-sm text-destructive">
                  {error}
                </div>
                <Button type="submit" className="w-full" disabled={submitting}>
                  {submitting ? "Creating account…" : "Create account"}
                </Button>
              </form>
              <div className="my-4 text-center text-xs text-muted-foreground">or</div>
              <SocialButtons verb="Sign up" disabled={submitting} onError={setError} />
            </>
          ) : (
            <form onSubmit={onConfirm} className="space-y-4">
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
              <div role="alert" aria-live="polite" className="text-sm text-destructive">
                {error}
              </div>
              <div role="status" aria-live="polite" className="text-sm text-muted-foreground">
                {notice}
              </div>
              <Button type="submit" className="w-full" disabled={submitting}>
                {submitting ? "Confirming…" : "Confirm email"}
              </Button>
              <Button
                type="button"
                variant="outline"
                className="w-full"
                onClick={() => void onResend()}
              >
                Send a new code
              </Button>
            </form>
          )}
          <p className="mt-4 text-center text-sm text-muted-foreground">
            Already have an account?{" "}
            <a href="/login" className="underline underline-offset-4">
              Sign in
            </a>
          </p>
        </CardContent>
      </Card>
    </main>
  );
}
