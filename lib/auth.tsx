"use client";

// Lightweight, client-only "auth" — no backend, no real security.
//
// It exists to namespace each person's spaced-repetition progress on a shared
// browser and to give the Review mode a stable profile id. Profiles live in
// localStorage; the optional password is SHA-256 hashed (Web Crypto) before
// storage so it isn't kept in plain text, but this is NOT a substitute for
// server-side authentication. Anyone with access to the browser can read the
// data. The UI is explicit about this.

import {
  createContext,
  useContext,
  useEffect,
  useState,
  useCallback,
  type ReactNode,
} from "react";

interface StoredUser {
  passwordHash: string | null; // null = no password set
  createdAt: string;
}

type UserStore = Record<string, StoredUser>;

const USERS_KEY = "bamquiz_users";
const CURRENT_KEY = "bamquiz_current_user";

export interface AuthResult {
  ok: boolean;
  error?: string;
}

interface AuthContextValue {
  user: string | null;
  ready: boolean; // false until we've read localStorage (avoids hydration fl/flicker)
  signUp: (username: string, password: string) => Promise<AuthResult>;
  signIn: (username: string, password: string) => Promise<AuthResult>;
  signOut: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

async function hashPassword(password: string): Promise<string> {
  const data = new TextEncoder().encode(password);
  const buf = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function normalize(username: string): string {
  return username.trim().toLowerCase();
}

function loadUsers(): UserStore {
  try {
    return JSON.parse(localStorage.getItem(USERS_KEY) ?? "{}") as UserStore;
  } catch {
    return {};
  }
}

function saveUsers(users: UserStore): void {
  localStorage.setItem(USERS_KEY, JSON.stringify(users));
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<string | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    try {
      const current = localStorage.getItem(CURRENT_KEY);
      // Only restore the session if the profile still exists.
      if (current && loadUsers()[current]) setUser(current);
    } catch {
      /* ignore */
    }
    setReady(true);
  }, []);

  const signUp = useCallback(async (username: string, password: string): Promise<AuthResult> => {
    const id = normalize(username);
    if (id.length < 2) return { ok: false, error: "Username must be at least 2 characters." };
    if (id.length > 32) return { ok: false, error: "Username must be 32 characters or fewer." };
    const users = loadUsers();
    if (users[id]) return { ok: false, error: "That profile already exists. Try signing in." };
    users[id] = {
      passwordHash: password ? await hashPassword(password) : null,
      createdAt: new Date().toISOString(),
    };
    saveUsers(users);
    localStorage.setItem(CURRENT_KEY, id);
    setUser(id);
    return { ok: true };
  }, []);

  const signIn = useCallback(async (username: string, password: string): Promise<AuthResult> => {
    const id = normalize(username);
    const users = loadUsers();
    const record = users[id];
    if (!record) return { ok: false, error: "No profile with that name. Create one instead?" };
    if (record.passwordHash) {
      if (!password) return { ok: false, error: "This profile has a password." };
      if ((await hashPassword(password)) !== record.passwordHash) {
        return { ok: false, error: "Incorrect password." };
      }
    }
    localStorage.setItem(CURRENT_KEY, id);
    setUser(id);
    return { ok: true };
  }, []);

  const signOut = useCallback(() => {
    localStorage.removeItem(CURRENT_KEY);
    setUser(null);
  }, []);

  return (
    <AuthContext.Provider value={{ user, ready, signUp, signIn, signOut }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within an AuthProvider");
  return ctx;
}
