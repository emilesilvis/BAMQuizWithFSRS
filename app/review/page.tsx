import type { Metadata } from "next";
import { Suspense } from "react";
import ReviewClient from "./ReviewClient";

export const metadata: Metadata = {
  title: "Review — BAM! Quiz",
  description:
    "Spaced-repetition review of statistics and machine learning questions, scheduled with FSRS so you revisit each concept right before you'd forget it.",
};

export default function ReviewPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-paper flex items-center justify-center font-hand text-muted text-xl">
          Loading…
        </div>
      }
    >
      <ReviewClient />
    </Suspense>
  );
}
