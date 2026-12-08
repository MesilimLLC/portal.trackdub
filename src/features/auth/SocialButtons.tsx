import { useState } from "react";
import { authService, type SocialProvider } from "@/lib/auth";
import { Button } from "@/components/ui/button";

const PROVIDERS: Array<{ id: SocialProvider; label: string }> = [
  { id: "google", label: "Google" },
  { id: "microsoft", label: "Microsoft" },
  { id: "apple", label: "Apple" },
];

/** Starts the hosted redirect flow. Errors come back on the redirect URL, not here. */
export function SocialButtons({
  verb = "Continue",
  onError,
}: {
  verb?: string;
  onError: (message: string) => void;
}) {
  const [busy, setBusy] = useState<SocialProvider | null>(null);

  async function start(provider: SocialProvider) {
    setBusy(provider);
    const res = await authService.signInWithProvider(provider);
    if (!res.ok) {
      setBusy(null);
      onError(res.message);
    }
  }

  return (
    <div className="space-y-2" role="group" aria-label="Sign in with another provider">
      {PROVIDERS.map((p) => (
        <Button
          key={p.id}
          type="button"
          variant="outline"
          className="w-full"
          disabled={busy !== null}
          onClick={() => void start(p.id)}
        >
          {busy === p.id ? "Redirecting…" : `${verb} with ${p.label}`}
        </Button>
      ))}
    </div>
  );
}

export function OrDivider() {
  return (
    <div
      className="flex items-center gap-3 text-xs text-muted-foreground"
      role="separator"
      aria-label="or"
    >
      <span className="h-px flex-1 bg-border" />
      or
      <span className="h-px flex-1 bg-border" />
    </div>
  );
}
