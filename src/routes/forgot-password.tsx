import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";
import { authService } from "../lib/auth";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import { Card, CardContent, CardDescription, CardHeader } from "../components/ui/card";

export const Route = createFileRoute("/forgot-password")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "Forgot password — Trackdub Portal" },
      {
        name: "description",
        content: "Request a password reset code for your Trackdub portal account.",
      },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: ForgotPasswordPage,
});

function ForgotPasswordPage() {
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    const res = await authService.forgotPassword({ email });
    // The next step looks the same whether or not the account exists. Only
    // rate limits and outages are reported.
    if (!res.ok && ["rate_limited", "network", "not_configured"].includes(res.code)) {
      setSubmitting(false);
      setError(res.message);
      return;
    }
    navigate({ to: "/reset-password", search: { email: email.trim() } });
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4 py-12">
      <Card className="w-full max-w-sm">
        <CardHeader className="space-y-1">
          <h1 className="text-2xl font-semibold leading-none tracking-tight">Forgot password</h1>
          <CardDescription>We'll email you a reset code if the account exists.</CardDescription>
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
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
            <Button type="submit" className="w-full" disabled={submitting}>
              {submitting ? "Sending…" : "Send reset code"}
            </Button>
            <a
              href="/login"
              className="block text-center text-sm text-muted-foreground hover:text-foreground"
            >
              Back to sign in
            </a>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
