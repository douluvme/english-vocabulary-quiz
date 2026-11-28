import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  // 개발 중 DATABASE_URL이 없을 때 쓰는 임베디드 Postgres. 번들링하지 않고 Node가 직접 로드한다.
  serverExternalPackages: ["@electric-sql/pglite", "pg"],
  // 업로드 화면이 관리자 메뉴 아래로 옮겨졌다. 예전 주소(북마크)는 새 주소로 보낸다.
  async redirects() {
    return [{ source: "/upload", destination: "/admin/upload", permanent: false }];
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
