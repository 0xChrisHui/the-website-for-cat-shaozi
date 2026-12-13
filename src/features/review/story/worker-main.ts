import { runStoryWorker } from "./worker";

runStoryWorker().catch((error: unknown) => {
  // Only the kind of failure is logged. Settings and photo content never are.
  console.error("Story worker stopped:", error instanceof Error ? error.name : "error");
  process.exitCode = 1;
});
