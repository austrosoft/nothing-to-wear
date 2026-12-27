/**
 * Runs once when the server starts — not in `next build`, not in scripts.
 *
 * One job: audit every closet for garments still waiting on a label, and drain
 * them without waiting for anybody to photograph something. See
 * `startDrain` in `lib/ai/retry-labels.ts` for why that is safe on every
 * boot.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  // After the server is listening and healthy, never in front of it.
  const timer = setTimeout(() => {
    void import("@/lib/ai/retry-labels").then((m) => m.startDrain("boot"));
    void import("@/lib/ai/gemini-keys").then((m) => m.logGeminiKeys());
  }, 15_000);
  timer.unref?.();

  // Off unless CLOTHER_LABEL_EVAL names a run, and once per name. It spends money.
  if (process.env.CLOTHER_LABEL_EVAL?.trim()) {
    const evalTimer = setTimeout(() => {
      void import("@/lib/ai/label-eval").then((m) => m.runLabelEval(process.env.CLOTHER_LABEL_EVAL!.trim()));
    }, 20_000);
    evalTimer.unref?.();
  }
}
