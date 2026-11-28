import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["lib/**/*.test.ts"],
    // 원격 DB(TEST_DATABASE_URL)로 돌릴 때는 네트워크 왕복이 쌓이므로 제한을 늘린다.
    testTimeout: process.env.TEST_DATABASE_URL ? 600_000 : 5_000,
  },
});
