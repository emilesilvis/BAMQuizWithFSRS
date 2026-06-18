// Client-only spaced-repetition layer built on ts-fsrs.
//
// Each signed-in profile gets its own "deck" persisted in localStorage: a map
// of question id -> serialized FSRS card. Cards that have never been reviewed
// are simply absent from the deck (FSRS "new" state); everything else carries a
// due date that the Review mode uses to decide what to surface.

import {
  fsrs,
  createEmptyCard,
  generatorParameters,
  Rating,
  type Card,
  type Grade,
  type RecordLog,
} from "ts-fsrs";

// Single shared scheduler. Fuzz spreads due dates a little so large batches of
// cards introduced together don't all come due on the exact same day.
export const scheduler = fsrs(generatorParameters({ enable_fuzz: true }));

export { Rating };
export type { Card, Grade };

// Dates can't survive JSON.stringify as Date objects, so we store them as ISO
// strings and revive on read.
export type SerializedCard = Omit<Card, "due" | "last_review"> & {
  due: string;
  last_review?: string;
};

export type Deck = Record<string, SerializedCard>;

const KEY_PREFIX = "bamquiz_fsrs_";

function deckKey(user: string): string {
  return `${KEY_PREFIX}${user}`;
}

export function loadDeck(user: string): Deck {
  if (typeof window === "undefined") return {};
  try {
    return JSON.parse(localStorage.getItem(deckKey(user)) ?? "{}") as Deck;
  } catch {
    return {};
  }
}

export function saveDeck(user: string, deck: Deck): void {
  if (typeof window === "undefined") return;
  localStorage.setItem(deckKey(user), JSON.stringify(deck));
}

export function clearDeck(user: string): void {
  if (typeof window === "undefined") return;
  localStorage.removeItem(deckKey(user));
}

function serializeCard(card: Card): SerializedCard {
  return {
    ...card,
    due: card.due.toISOString(),
    last_review: card.last_review ? card.last_review.toISOString() : undefined,
  };
}

function reviveCard(s: SerializedCard): Card {
  return {
    ...s,
    due: new Date(s.due),
    last_review: s.last_review ? new Date(s.last_review) : undefined,
  } as Card;
}

/** The card for a question — a fresh empty card if it's never been reviewed. */
export function getCard(deck: Deck, id: string): Card {
  const s = deck[id];
  return s ? reviveCard(s) : createEmptyCard();
}

export function isNew(deck: Deck, id: string): boolean {
  return !deck[id];
}

/**
 * Apply a grade to a question's card and return a NEW deck (immutable update)
 * plus the rescheduled card.
 */
export function applyRating(
  deck: Deck,
  id: string,
  rating: Grade,
  now: Date = new Date(),
): { deck: Deck; card: Card } {
  const card = getCard(deck, id);
  const next = scheduler.repeat(card, now)[rating].card;
  return { deck: { ...deck, [id]: serializeCard(next) }, card: next };
}

/** Predict the next due date for each grade without mutating anything. */
export function previewSchedule(card: Card, now: Date = new Date()): RecordLog {
  return scheduler.repeat(card, now);
}

export interface DueCounts {
  due: number; // previously-seen cards that are ready to review now
  fresh: number; // never-seen cards still available to introduce
}

export function countDue(
  deck: Deck,
  candidateIds: string[],
  now: Date = new Date(),
): DueCounts {
  let due = 0;
  let fresh = 0;
  const t = now.getTime();
  for (const id of candidateIds) {
    const s = deck[id];
    if (!s) fresh++;
    else if (new Date(s.due).getTime() <= t) due++;
  }
  return { due, fresh };
}

function shuffle<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/**
 * Build an ordered review queue from a set of candidate question ids:
 * all due cards first (soonest due first), then up to `newLimit` brand-new
 * cards (shuffled for variety).
 */
export function buildReviewQueue(
  deck: Deck,
  candidateIds: string[],
  opts: { now?: Date; newLimit: number },
): string[] {
  const now = opts.now ?? new Date();
  const t = now.getTime();
  const due: { id: string; due: number }[] = [];
  const fresh: string[] = [];

  for (const id of candidateIds) {
    const s = deck[id];
    if (!s) fresh.push(id);
    else if (new Date(s.due).getTime() <= t) due.push({ id, due: new Date(s.due).getTime() });
  }

  due.sort((a, b) => a.due - b.due);
  const newCards = shuffle(fresh).slice(0, Math.max(0, opts.newLimit));
  return [...due.map((d) => d.id), ...newCards];
}

/** Human-friendly "time until due" label, e.g. "10m", "2d", "3mo". */
export function formatInterval(due: Date, now: Date = new Date()): string {
  const mins = Math.round((due.getTime() - now.getTime()) / 60000);
  if (mins < 1) return "<1m";
  if (mins < 60) return `${mins}m`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days}d`;
  const months = Math.round(days / 30);
  if (months < 12) return `${months}mo`;
  return `${Math.round(months / 12)}y`;
}

/** Label for each grade button, including the predicted next interval. */
export function gradeOptions(card: Card, now: Date = new Date()) {
  const rec = scheduler.repeat(card, now);
  return [
    { rating: Rating.Again as Grade, label: "Again", interval: formatInterval(rec[Rating.Again].card.due, now) },
    { rating: Rating.Hard as Grade, label: "Hard", interval: formatInterval(rec[Rating.Hard].card.due, now) },
    { rating: Rating.Good as Grade, label: "Good", interval: formatInterval(rec[Rating.Good].card.due, now) },
    { rating: Rating.Easy as Grade, label: "Easy", interval: formatInterval(rec[Rating.Easy].card.due, now) },
  ];
}
