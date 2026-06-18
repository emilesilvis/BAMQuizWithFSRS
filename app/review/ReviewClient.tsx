"use client";

import { useEffect, useState, useCallback, useMemo, useRef } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { STATS_TOPICS, ML_TOPICS, getTopicLabel } from "@/lib/topics";
import { loadTopicQuestions, loadPlaylistQuestions, shuffleOptions } from "@/lib/questions";
import type { Question } from "@/lib/types";
import { useAuth } from "@/lib/auth";
import {
  loadDeck,
  saveDeck,
  applyRating,
  buildReviewQueue,
  countDue,
  getCard,
  gradeOptions,
  isNew,
  type Deck,
  type Grade,
} from "@/lib/fsrs";
import HamburgerNav from "@/components/HamburgerNav";
import AuthForm from "@/components/AuthForm";

type Difficulty = "all" | "beginner" | "intermediate" | "advanced";
type Playlist = "statistics" | "machine-learning";

const NEW_PER_SESSION = 20;

const diffBadge: Record<string, string> = {
  beginner: "text-[#3a8a00] border-[#5CBF2A] bg-[#EBF7E3]",
  intermediate: "text-[#8a6000] border-[#d4a800] bg-[#FFFBEA]",
  advanced: "text-[#E8272A] border-[#E8272A] bg-[#FDECEC]",
};

// Suggested grade after answering: a miss is "Again", a hit defaults to "Good".
const gradeAccent: Record<string, string> = {
  Again: "border-[#E8272A] text-[#E8272A] bg-[#FDECEC]",
  Hard: "border-[#8a6000] text-[#8a6000] bg-[#FFFBEA]",
  Good: "border-[#3a8a00] text-[#3a8a00] bg-[#EBF7E3]",
  Easy: "border-ink text-ink bg-white",
};

export default function ReviewClient() {
  const { user, ready } = useAuth();

  if (!ready) {
    return (
      <div className="min-h-screen bg-paper flex items-center justify-center font-hand text-muted text-xl">
        Loading…
      </div>
    );
  }

  if (!user) {
    return (
      <div className="min-h-screen bg-paper notebook-lines flex flex-col">
        <HamburgerNav />
        <div className="flex-1 flex flex-col items-center justify-center px-4 py-10 gap-6">
          <div className="text-center max-w-md">
            <h1 className="font-hand text-4xl text-ink mb-2">Review</h1>
            <p className="font-body text-muted leading-relaxed">
              Review mode uses spaced repetition (FSRS) to bring back each question right
              before you&apos;d forget it. Sign in to a local profile to start building your
              schedule.
            </p>
          </div>
          <AuthForm />
        </div>
      </div>
    );
  }

  return <ReviewSession user={user} />;
}

function ReviewSession({ user }: { user: string }) {
  const { signOut } = useAuth();
  const searchParams = useSearchParams();

  const [playlist, setPlaylist] = useState<Playlist>(
    (searchParams.get("playlist") as Playlist) ?? "statistics",
  );
  const [activeTopic, setActiveTopic] = useState<string>(searchParams.get("topic") ?? "all");
  const [difficulty, setDifficulty] = useState<Difficulty>("all");

  const [questions, setQuestions] = useState<Question[]>([]);
  const [loading, setLoading] = useState(true);
  const [deck, setDeck] = useState<Deck>({});

  // Active review queue (question ids) and where we are in it.
  const [queue, setQueue] = useState<string[]>([]);
  const [queueIndex, setQueueIndex] = useState(0);
  // Option order is shuffled per card, so we cache the rendered card.
  const [view, setView] = useState<{ q: Question; correctIndex: number } | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [answered, setAnswered] = useState(false);
  const [reviewedCount, setReviewedCount] = useState(0);

  const containerRef = useRef<HTMLDivElement>(null);
  const topicList = playlist === "statistics" ? STATS_TOPICS : ML_TOPICS;

  // Load the deck for this profile once (and whenever the profile changes).
  useEffect(() => {
    setDeck(loadDeck(user));
  }, [user]);

  // Load the candidate question pool for the current scope.
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    (async () => {
      const qs =
        activeTopic === "all"
          ? await loadPlaylistQuestions(playlist)
          : await loadTopicQuestions(activeTopic, playlist);
      if (cancelled) return;
      setQuestions(qs);
      setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [activeTopic, playlist]);

  const questionMap = useMemo(() => {
    const m = new Map<string, Question>();
    for (const q of questions) m.set(q.id, q);
    return m;
  }, [questions]);

  const candidateIds = useMemo(() => {
    let pool = questions;
    if (difficulty !== "all") pool = pool.filter((q) => q.difficulty === difficulty);
    return pool.map((q) => q.id);
  }, [questions, difficulty]);

  const counts = useMemo(
    () => countDue(deck, candidateIds),
    [deck, candidateIds],
  );

  const renderCardAt = useCallback(
    (ids: string[], index: number) => {
      const id = ids[index];
      const q = id ? questionMap.get(id) : undefined;
      if (!q) {
        setView(null);
        return;
      }
      const { question, correctIndex } = shuffleOptions(q);
      setView({ q: question, correctIndex });
      setSelected(null);
      setAnswered(false);
    },
    [questionMap],
  );

  const startSession = useCallback(() => {
    const ids = buildReviewQueue(deck, candidateIds, { newLimit: NEW_PER_SESSION });
    setQueue(ids);
    setQueueIndex(0);
    setReviewedCount(0);
    renderCardAt(ids, 0);
    requestAnimationFrame(() => containerRef.current?.focus());
  }, [deck, candidateIds, renderCardAt]);

  function handleSelect(idx: number) {
    if (answered || !view) return;
    setSelected(idx);
    setAnswered(true);
  }

  const handleGrade = useCallback(
    (rating: Grade) => {
      if (!answered || !view) return;
      const updated = applyRating(deck, view.q.id, rating);
      saveDeck(user, updated.deck);
      setDeck(updated.deck);
      setReviewedCount((c) => c + 1);

      const nextIndex = queueIndex + 1;
      if (nextIndex >= queue.length) {
        setQueue([]);
        setView(null);
      } else {
        setQueueIndex(nextIndex);
        renderCardAt(queue, nextIndex);
      }
      containerRef.current?.focus();
    },
    [answered, view, deck, user, queueIndex, queue, renderCardAt],
  );

  // The current card's FSRS grade buttons (with predicted intervals).
  const grades = useMemo(() => {
    if (!view) return [];
    return gradeOptions(getCard(deck, view.q.id));
  }, [view, deck]);

  const inSession = queue.length > 0 && queueIndex < queue.length;

  // Keyboard: 1–4 select options before answering; 1–4 grade after; Enter = suggested grade.
  useEffect(() => {
    const handle = (e: KeyboardEvent) => {
      if (!inSession || !view) return;
      if (!answered) {
        const num = parseInt(e.key);
        if (num >= 1 && num <= 4) handleSelect(num - 1);
        return;
      }
      const num = parseInt(e.key);
      if (num >= 1 && num <= 4) {
        e.preventDefault();
        handleGrade(grades[num - 1].rating);
        return;
      }
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        // Suggested grade: Good when correct, Again when wrong.
        const correct = selected === view.correctIndex;
        handleGrade(grades[correct ? 2 : 0].rating);
      }
    };
    window.addEventListener("keydown", handle);
    return () => window.removeEventListener("keydown", handle);
  });

  function resetScope(updater: () => void) {
    updater();
    setQueue([]);
    setView(null);
  }

  return (
    <div className="min-h-screen bg-paper notebook-lines flex flex-col">
      <HamburgerNav />

      <div className="max-w-4xl mx-auto px-4 sm:px-6 py-4 sm:py-6 w-full flex-1 flex flex-col gap-3 sm:gap-5">
        {/* Profile + heading */}
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <h1 className="font-hand text-3xl sm:text-4xl text-ink">Review</h1>
          <div className="flex items-center gap-3 text-sm">
            <span className="font-body text-muted">
              Signed in as <span className="font-hand text-ink">{user}</span>
            </span>
            <button
              onClick={signOut}
              className="font-hand text-sq-red hover:opacity-75 transition-opacity"
            >
              Sign out
            </button>
          </div>
        </div>

        {/* Scope filters */}
        <div className="flex gap-2">
          {(["statistics", "machine-learning"] as Playlist[]).map((p) => (
            <button
              key={p}
              onClick={() => resetScope(() => { setPlaylist(p); setActiveTopic("all"); })}
              className={`flex-1 sm:flex-none px-4 py-2.5 sm:py-2 font-hand text-sm border-2 border-ink rounded-sm shadow-sketch-sm hover:-translate-x-px hover:-translate-y-px hover:shadow-sketch transition-all ${
                playlist === p ? "bg-sq-red text-white" : "bg-white text-ink"
              }`}
            >
              {p === "statistics" ? "Statistics" : "Machine Learning"}
            </button>
          ))}
        </div>

        <div className="overflow-x-auto scrollbar-hide -mx-4 px-4 sm:mx-0 sm:px-0">
          <div className="flex gap-2 pb-1 sm:pb-0 sm:flex-wrap w-max sm:w-auto">
            <button
              onClick={() => resetScope(() => setActiveTopic("all"))}
              className={`px-3 py-2.5 sm:py-1.5 font-hand text-sm border-2 border-ink rounded-sm shadow-sketch-sm hover:-translate-x-px hover:-translate-y-px hover:shadow-sketch transition-all whitespace-nowrap ${
                activeTopic === "all" ? "bg-sq-red text-white" : "bg-white text-ink"
              }`}
            >
              All Topics
            </button>
            {topicList.map((t) => (
              <button
                key={t.slug}
                onClick={() => resetScope(() => setActiveTopic(t.slug))}
                className={`px-3 py-2.5 sm:py-1.5 font-hand text-sm border-2 border-ink rounded-sm shadow-sketch-sm hover:-translate-x-px hover:-translate-y-px hover:shadow-sketch transition-all whitespace-nowrap ${
                  activeTopic === t.slug ? "bg-sq-red text-white" : "bg-white text-ink"
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto scrollbar-hide -mx-4 px-4 sm:mx-0 sm:px-0">
          <div className="flex items-center gap-2 pb-1 sm:pb-0 sm:flex-wrap w-max sm:w-auto">
            <span className="text-xs font-body text-muted shrink-0">Difficulty:</span>
            {(["all", "beginner", "intermediate", "advanced"] as Difficulty[]).map((d) => (
              <button
                key={d}
                onClick={() => resetScope(() => setDifficulty(d))}
                className={`px-3 py-2.5 sm:py-1.5 font-hand text-sm border-2 border-ink rounded-sm shadow-sketch-sm hover:-translate-x-px hover:-translate-y-px hover:shadow-sketch transition-all capitalize whitespace-nowrap ${
                  difficulty === d ? "bg-sq-red text-white" : "bg-white text-ink"
                }`}
              >
                {d === "all" ? "All Levels" : d}
              </button>
            ))}
          </div>
        </div>

        {/* Body */}
        <div ref={containerRef} tabIndex={-1} className="outline-none flex-1">
          {loading ? (
            <Panel>Loading questions…</Panel>
          ) : inSession && view ? (
            <ReviewCard
              view={view}
              selected={selected}
              answered={answered}
              grades={grades}
              isNew={isNew(deck, view.q.id)}
              reviewedCount={reviewedCount}
              total={queue.length}
              onSelect={handleSelect}
              onGrade={handleGrade}
            />
          ) : (
            <StartPanel
              counts={counts}
              candidateCount={candidateIds.length}
              reviewedCount={reviewedCount}
              onStart={startSession}
            />
          )}
        </div>
      </div>
    </div>
  );
}

function Panel({ children }: { children: React.ReactNode }) {
  return (
    <div className="border-2 border-ink bg-white rounded-sm p-8 text-center font-body text-muted shadow-sketch">
      {children}
    </div>
  );
}

function StartPanel({
  counts,
  candidateCount,
  reviewedCount,
  onStart,
}: {
  counts: { due: number; fresh: number };
  candidateCount: number;
  reviewedCount: number;
  onStart: () => void;
}) {
  const dueNow = counts.due;
  const newAvailable = Math.min(counts.fresh, NEW_PER_SESSION);
  const sessionSize = dueNow + newAvailable;

  if (candidateCount === 0) {
    return <Panel>No questions found for this filter.</Panel>;
  }

  return (
    <div className="border-2 border-ink bg-white rounded-sm p-6 sm:p-8 shadow-sketch flex flex-col items-center text-center gap-5">
      {reviewedCount > 0 && (
        <div className="font-hand text-2xl text-[#3a8a00]">
          BAM! {reviewedCount} reviewed 🎉
        </div>
      )}

      <div className="flex gap-4 sm:gap-8">
        <Stat value={dueNow} label="due now" accent="text-sq-red" />
        <Stat value={newAvailable} label="new to learn" accent="text-ink" />
      </div>

      {sessionSize > 0 ? (
        <>
          <p className="font-body text-muted text-sm max-w-sm leading-relaxed">
            Start a session of <span className="font-hand text-ink">{sessionSize}</span>{" "}
            {sessionSize === 1 ? "card" : "cards"} — due reviews first, then up to{" "}
            {NEW_PER_SESSION} new questions. Each answer is scheduled with FSRS.
          </p>
          <button
            onClick={onStart}
            className="inline-flex items-center gap-2 bg-sq-red text-white font-hand text-lg px-7 py-3 border-2 border-ink rounded-sm shadow-sketch hover:-translate-x-px hover:-translate-y-px hover:shadow-sketch-hover active:translate-x-px active:translate-y-px transition-all"
          >
            {reviewedCount > 0 ? "Keep going" : "Start review"}
            <svg width="15" height="15" viewBox="0 0 16 16" fill="none">
              <path d="M3 8h10M9 4l4 4-4 4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
        </>
      ) : (
        <>
          <p className="font-hand text-2xl text-[#3a8a00]">All caught up! 🎉</p>
          <p className="font-body text-muted text-sm max-w-sm leading-relaxed">
            Nothing is due in this scope right now. Come back later, switch topics, or head to{" "}
            <Link href="/quiz" className="text-sq-red hover:underline">
              free practice
            </Link>
            .
          </p>
        </>
      )}
    </div>
  );
}

function Stat({ value, label, accent }: { value: number; label: string; accent: string }) {
  return (
    <div className="flex flex-col items-center">
      <span className={`font-hand text-4xl ${accent}`}>{value}</span>
      <span className="font-body text-xs text-muted">{label}</span>
    </div>
  );
}

function ReviewCard({
  view,
  selected,
  answered,
  grades,
  isNew,
  reviewedCount,
  total,
  onSelect,
  onGrade,
}: {
  view: { q: Question; correctIndex: number };
  selected: number | null;
  answered: boolean;
  grades: ReturnType<typeof gradeOptions>;
  isNew: boolean;
  reviewedCount: number;
  total: number;
  onSelect: (idx: number) => void;
  onGrade: (rating: Grade) => void;
}) {
  const { q, correctIndex } = view;
  const correct = selected === correctIndex;

  return (
    <div className="flex flex-col gap-3">
      {/* Progress */}
      <div>
        <div className="flex items-center justify-between text-xs font-body text-muted mb-1.5">
          <span>
            {reviewedCount} / {total} this session
          </span>
          <span className="font-mono">{total - reviewedCount} left</span>
        </div>
        <div className="h-3 bg-white border-2 border-ink overflow-hidden">
          <div
            className="h-full bg-sq-red transition-all duration-500"
            style={{ width: `${total > 0 ? (reviewedCount / total) * 100 : 0}%` }}
          />
        </div>
      </div>

      <div className="border-2 border-ink bg-white rounded-sm overflow-hidden shadow-sketch">
        <div className="px-4 sm:px-6 pt-4 sm:pt-6 pb-4 border-b-2 border-ink/10">
          <div className="flex flex-wrap items-center gap-2 mb-3">
            <span className="font-hand text-xs bg-sq-red text-white border border-sq-red/80 rounded-sm px-2.5 py-0.5 leading-snug">
              {getTopicLabel(q.topic)}
            </span>
            <span className={`font-hand text-xs border rounded-sm px-2.5 py-0.5 leading-snug capitalize ${diffBadge[q.difficulty] ?? "text-muted border-surface bg-surface"}`}>
              {q.difficulty}
            </span>
            <span
              className={`font-hand text-xs border rounded-sm px-2.5 py-0.5 leading-snug ${
                isNew ? "border-ink text-ink bg-[#FFFBEA]" : "border-[#5CBF2A] text-[#3a8a00] bg-[#EBF7E3]"
              }`}
            >
              {isNew ? "new" : "review"}
            </span>
            <span className="font-body text-xs text-muted ml-auto capitalize hidden sm:block truncate max-w-[180px]">
              {q.style} · {q.subtopic}
            </span>
          </div>
          <p className="font-hand text-ink leading-relaxed text-lg sm:text-xl">{q.question}</p>
        </div>

        <div className="p-3 sm:p-4 grid gap-2 sm:gap-2.5">
          {q.options.map((opt, idx) => {
            let cls =
              "w-full text-left px-3 sm:px-4 py-3.5 border-2 rounded-sm text-sm font-body leading-relaxed transition-all duration-150 flex items-start gap-3 min-h-[48px] ";
            if (!answered) {
              cls +=
                "border-ink bg-white text-ink cursor-pointer shadow-[2px_2px_0px_#1A1A2E] hover:-translate-x-px hover:-translate-y-px hover:shadow-[4px_4px_0px_#1A1A2E] active:translate-x-px active:translate-y-px";
            } else if (idx === correctIndex) {
              cls += "border-[#5CBF2A] bg-[#EBF7E3] text-[#1a3d00] cursor-default shadow-[3px_3px_0px_#5CBF2A]";
            } else if (idx === selected) {
              cls += "border-[#E8272A] bg-[#FDECEC] text-[#5a0000] cursor-default shadow-[3px_3px_0px_#E8272A]";
            } else {
              cls += "border-ink/20 bg-paper text-muted cursor-default";
            }
            return (
              <button key={idx} onClick={() => onSelect(idx)} disabled={answered} className={cls}>
                <span className="shrink-0 w-7 h-7 border-2 border-current rounded-sm flex items-center justify-center font-mono text-xs opacity-70 mt-px">
                  {idx + 1}
                </span>
                <span className="flex-1 pt-0.5">{opt}</span>
              </button>
            );
          })}
        </div>

        {answered && (
          <div className="mx-3 sm:mx-4 mb-3 sm:mb-4 p-3 sm:p-4 border-2 border-ink/15 rounded-sm" style={{ background: "#FFFBEA" }}>
            <p className="font-hand text-sq-red text-xs mb-1.5 uppercase tracking-wide">Explanation</p>
            <p className="font-body text-muted text-sm leading-relaxed" style={{ lineHeight: 1.7 }}>
              {q.explanation}
            </p>
          </div>
        )}

        {/* Grade buttons */}
        {answered && (
          <div className="px-3 sm:px-4 pb-4">
            <p className="font-body text-xs text-muted mb-2">
              {correct ? "Nice — how well did you know it?" : "Missed — grade your recall:"}
            </p>
            <div className="grid grid-cols-4 gap-2">
              {grades.map((g, i) => {
                const suggested = correct ? g.label === "Good" : g.label === "Again";
                return (
                  <button
                    key={g.label}
                    onClick={() => onGrade(g.rating)}
                    className={`flex flex-col items-center gap-0.5 px-1 py-2.5 border-2 rounded-sm font-hand text-sm shadow-sketch-sm hover:-translate-x-px hover:-translate-y-px hover:shadow-sketch active:translate-x-px active:translate-y-px transition-all ${gradeAccent[g.label]} ${suggested ? "ring-2 ring-offset-1 ring-ink/30" : ""}`}
                  >
                    <span className="flex items-center gap-1">
                      <span className="font-mono text-[10px] opacity-50">{i + 1}</span>
                      {g.label}
                    </span>
                    <span className="font-mono text-[10px] opacity-70">{g.interval}</span>
                  </button>
                );
              })}
            </div>
            <p className="font-body text-xs text-muted hidden sm:block mt-2">
              Press{" "}
              <kbd className="font-mono border border-ink/20 rounded px-1 py-0.5 bg-surface text-xs">1</kbd>–
              <kbd className="font-mono border border-ink/20 rounded px-1 py-0.5 bg-surface text-xs">4</kbd> to grade ·{" "}
              <kbd className="font-mono border border-ink/20 rounded px-1 py-0.5 bg-surface text-xs">Enter</kbd> for suggested
            </p>
          </div>
        )}

        {!answered && (
          <div className="px-3 sm:px-4 pb-4">
            <p className="font-body text-xs text-muted hidden sm:block">
              Press{" "}
              <kbd className="font-mono border border-ink/20 rounded px-1 py-0.5 bg-surface text-xs">1</kbd>–
              <kbd className="font-mono border border-ink/20 rounded px-1 py-0.5 bg-surface text-xs">4</kbd> to answer
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
