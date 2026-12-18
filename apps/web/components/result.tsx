// A result, always in words; the accent is used only for "still there".
const WORDS: Record<string, string> = {
  still_there: "Still there", cant_tell: "Can't tell", waiting_on_someone_else: "Waiting on someone else",
  hidden_not_erased: "Hidden, not erased", not_returned: "No agent search returned it", gone: "Gone", came_back: "It came back",
  removed: "Removed", cleaned: "Cleaned", failed: "Failed",
};
export const resultWords = (r: string) => WORDS[r] ?? r;

export function ResultBadge({ result, big = false }: { result: string; big?: boolean }) {
  const bad = result === "still_there" || result === "came_back";
  return (
    <span className={`${big ? "font-display text-5xl sm:text-6xl" : "text-sm font-semibold"} ${bad ? "text-there" : "text-ink"}`}>
      {bad && !big ? "● " : ""}{resultWords(result)}
    </span>
  );
}
