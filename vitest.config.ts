import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Agent worktrees live under .claude/worktrees; never run their tests from here.
    setupFiles: ["./test/setup/block-network.ts"],
    exclude: [...configDefaults.exclude, ".claude/**"],
  },
});
