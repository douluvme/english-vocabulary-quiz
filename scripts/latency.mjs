// Postgres 연결 지연 시간 비교(읽기 전용). 사용법:
//   node --env-file=.env.local scripts/latency.mjs NEON=DATABASE_URL SUPABASE=SUPABASE_DATABASE_URL
// 인자는 `표시이름=환경변수이름` 형태이며, 연결 문자열은 출력하지 않는다. 데이터는 읽기만 하고 쓰지 않는다.
import pg from "pg";

const targets = process.argv.slice(2).map((a) => {
  const [label, envName] = a.split("=");
  const url = process.env[envName];
  if (!label || !url) {
    console.error(`환경 변수 ${envName}가 비어 있습니다.`);
    process.exit(1);
  }
  const host = new URL(url).hostname;
  const region = host.match(/(?:[a-z]{2}-[a-z]+-\d)/)?.[0] ?? "unknown";
  const port = new URL(url).port || "5432";
  return { label, url, region, port };
});

const ROUNDS = 5; // 대상 간 번갈아 측정해서 시간대 편향을 줄인다
const WARM_QUERIES = 20;

const ms = (t0) => Number(process.hrtime.bigint() - t0) / 1e6;
const pct = (arr, p) => {
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)];
};

async function measure(t) {
  // 1) 콜드 연결: TCP+TLS+인증+첫 쿼리 (서버리스 콜드 스타트에서 사용자가 겪는 비용)
  let t0 = process.hrtime.bigint();
  const client = new pg.Client({ connectionString: t.url });
  await client.connect();
  await client.query("SELECT 1");
  const cold = ms(t0);

  // 2) 웜 왕복: 이미 연결된 상태에서 쿼리 한 번
  const warm = [];
  for (let i = 0; i < WARM_QUERIES; i++) {
    t0 = process.hrtime.bigint();
    await client.query("SELECT 1");
    warm.push(ms(t0));
  }

  // 3) 앱의 답 제출과 비슷한 읽기 전용 트랜잭션(왕복 4회: BEGIN, SELECT, SELECT, COMMIT)
  const txn = [];
  for (let i = 0; i < 10; i++) {
    t0 = process.hrtime.bigint();
    await client.query("BEGIN READ ONLY");
    await client.query("SELECT 1");
    await client.query("SELECT now()");
    await client.query("COMMIT");
    txn.push(ms(t0));
  }
  await client.end();
  return { cold, warm, txn };
}

const results = Object.fromEntries(targets.map((t) => [t.label, { cold: [], warm: [], txn: [] }]));
for (let r = 0; r < ROUNDS; r++) {
  for (const t of targets) {
    const m = await measure(t);
    results[t.label].cold.push(m.cold);
    results[t.label].warm.push(...m.warm);
    results[t.label].txn.push(...m.txn);
  }
}

const f = (n) => n.toFixed(0).padStart(5);
console.log(`\n${ROUNDS}회 번갈아 측정 (ms)\n`);
console.log("대상        리전              포트  | 콜드연결 중앙/최대 | 웜 왕복 중앙/p95 | 트랜잭션(4왕복) 중앙/p95");
for (const t of targets) {
  const r = results[t.label];
  console.log(
    `${t.label.padEnd(10)}  ${t.region.padEnd(16)}  ${t.port.padEnd(5)}|  ${f(pct(r.cold, 50))} /${f(Math.max(...r.cold))}    |  ${f(pct(r.warm, 50))} /${f(pct(r.warm, 95))}   |  ${f(pct(r.txn, 50))} /${f(pct(r.txn, 95))}`,
  );
}
