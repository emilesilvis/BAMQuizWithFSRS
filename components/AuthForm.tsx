"use client";

import { useState } from "react";
import { useAuth } from "@/lib/auth";

const btn =
  "font-hand text-base px-5 py-2.5 border-2 border-ink rounded-sm shadow-sketch-sm hover:-translate-x-px hover:-translate-y-px hover:shadow-sketch active:translate-x-px active:translate-y-px transition-all";
const input =
  "w-full px-3 py-2.5 border-2 border-ink rounded-sm font-body text-sm bg-white focus:outline-none focus:shadow-sketch-sm";

export default function AuthForm({ heading }: { heading?: string }) {
  const { signIn, signUp } = useAuth();
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    const fn = mode === "signin" ? signIn : signUp;
    const result = await fn(username, password);
    setBusy(false);
    if (!result.ok) setError(result.error ?? "Something went wrong.");
  }

  return (
    <div className="border-2 border-ink bg-white rounded-sm p-5 sm:p-7 shadow-sketch max-w-md w-full mx-auto">
      <h2 className="font-hand text-3xl text-ink mb-1">
        {heading ?? (mode === "signin" ? "Welcome back" : "Create a profile")}
      </h2>
      <p className="font-body text-muted text-sm mb-5 leading-relaxed">
        {mode === "signin"
          ? "Sign in to pick up your spaced-repetition review where you left off."
          : "A profile keeps your review schedule separate from anyone else using this browser."}
      </p>

      <form onSubmit={handleSubmit} className="flex flex-col gap-3">
        <label className="flex flex-col gap-1">
          <span className="font-body text-xs text-muted uppercase tracking-wide">Username</span>
          <input
            className={input}
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="e.g. tulika"
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            required
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="font-body text-xs text-muted uppercase tracking-wide">
            Password <span className="normal-case">(optional)</span>
          </span>
          <input
            className={input}
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Leave blank for no password"
            autoComplete={mode === "signin" ? "current-password" : "new-password"}
          />
        </label>

        {error && (
          <p className="font-body text-sm text-sq-red border-2 border-sq-red/30 bg-[#FDECEC] rounded-sm px-3 py-2">
            {error}
          </p>
        )}

        <button type="submit" disabled={busy} className={`${btn} bg-sq-red text-white disabled:opacity-60`}>
          {busy ? "…" : mode === "signin" ? "Sign in" : "Create profile"}
        </button>
      </form>

      <button
        onClick={() => {
          setMode((m) => (m === "signin" ? "signup" : "signin"));
          setError(null);
        }}
        className="mt-4 font-body text-sm text-muted hover:text-sq-red transition-colors"
      >
        {mode === "signin" ? "No profile yet? Create one →" : "Already have a profile? Sign in →"}
      </button>

      <p className="font-body text-xs text-muted/70 mt-5 leading-relaxed border-t-2 border-ink/10 pt-3">
        Profiles are stored only in this browser — there is no server. This keeps progress
        private to your device, but it isn&apos;t real account security, and clearing browser
        data will remove it.
      </p>
    </div>
  );
}
