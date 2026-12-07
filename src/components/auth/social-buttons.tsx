import { useState } from "react";

import { authService, authFailureMessage, type SocialProvider } from "../../lib/auth";
import { Button } from "../ui/button";

const PROVIDERS: SocialProvider[] = ["Google", "Microsoft", "Apple"];

type Props = {
  disabled?: boolean;
  /** Verb shown on each button, e.g. "Sign in" or "Sign up". */
  verb: string;
  onError: (message: string | null) => void;
};

export function SocialButtons({ disabled, verb, onError }: Props) {
  const [pending, setPending] = useState<SocialProvider | null>(null);

  async function start(provider: SocialProvider) {
    onError(null);
    setPending(provider);
    // On success the browser leaves for the provider, so only failures return here.
    const res = await authService.signInWithProvider(provider);
    if (!res.ok) {
      setPending(null);
      onError(authFailureMessage(res, "social"));
    }
  }

  return (
    <div className="space-y-2">
      {PROVIDERS.map((provider) => (
        <Button
          key={provider}
          type="button"
          variant="outline"
          className="w-full"
          disabled={disabled || pending !== null}
          onClick={() => void start(provider)}
        >
          {pending === provider ? "Redirecting…" : `${verb} with ${provider}`}
        </Button>
      ))}
    </div>
  );
}
