import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Agent worktrees live under .claude/worktrees; never run their tests from here.
    exclude: [...configDefaults.exclude, ".claude/**"],
  },
});
