# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

@AGENTS.md

## 작업 규칙

- 응답은 한국어. 커밋·푸시는 요청받았을 때만 한다.
- git 작성자는 GitHub noreply 주소를 쓴다(개인 이메일 금지). 이 저장소의 로컬 `git config user.*`가 이미 그렇게 설정돼 있다.
- `.env.local` 값은 절대 출력하지 않는다. 확인은 `node --env-file=.env.local`로, 값 없이 이름·존재 여부·형태만. 오류 메시지가 입력값을 그대로 찍는 경우가 있다(URL 파싱 오류가 비밀번호 일부를 출력한 적이 있음).
- 실제 Supabase(운영 데이터)에 쓰는 테스트 금지. 테스트와 로컬 검증은 PGlite(`DATABASE_URL`을 비움) 또는 격리 스키마로 한다.
- Next.js 16(Cache Components): DB를 읽는 서버 컴포넌트는 `await connection()` + `<Suspense>`. 코드를 쓰기 전에 `node_modules/next/dist/docs`를 먼저 확인한다.
- 스키마 변경은 `lib/db.ts`의 `SCHEMA_SQL`에 멱등 구문(`IF NOT EXISTS`)으로 추가한다. 컬럼 삭제 금지(롤링 배포 중 예전 코드가 깨진다).
- 검증은 `npm run check`.
- 보고는 간결하게: 결과, 바뀐 것, 확인한 것, 남은 위험 순으로 짧게. 기계적인 작업(커밋·푸시, 문서 한 줄 수정)은 점검과 보고도 가볍게 한다.
- 반복하거나 여러 줄인 셸 작업은 일회용 `node -e`/`python -`가 아니라 `scripts/`의 `bash` 스크립트 파일로 만든다. 사용자 셸이 zsh라서 변수 단어 분리·와일드카드가 bash와 다르고(커밋 목록을 한 인자로 넘겨 검사가 헛돈 적이 있음), 파일로 두면 값이 출력에 섞이는 것도 막기 쉽다.

## 요청 틀

요청은 아래 틀을 따르면 가장 빠르다. 다 채울 필요는 없고, 목표와 예시만 있어도 된다.

```
[목표] 무엇을 만들거나 바꾸나
[예시] 입력 → 기대 결과 1~2개
[제약] 건드리면 안 되는 것, 환경(사용자 위치·규모·비용)
[완료 기준] 이게 되면 끝
[마무리] 커밋까지 / 푸시까지 / 둘 다 안 함
```

- **Claude의 처리:** 규칙이 모호하면(예: "괄호 뒤를 제외") 구현 전에 예시로 확인한다. 한 번에 바꾸기 비싼 결정(DB 구조, 풀·사이클 규칙, 인프라)이 걸려 있으면 먼저 선택지로 묻는다. `[완료 기준]`이 있으면 그것을 통과하는 테스트나 확인으로 끝났음을 보인다.
- **`[마무리]`가 없으면** 커밋·푸시는 하지 않는다. 커밋·푸시 요청은 `/ship-quiz` 절차를 따른다.
- 입력 데이터가 걸린 요청이면 실제 샘플을 먼저 확인한다(사진으로 시작했다가 엑셀로 바뀐 전례가 있다).

## 명령

```bash
npm run dev            # 개발 서버. .env.local의 DATABASE_URL이 운영 Supabase라서 그대로 두면 운영 DB를 쓴다
npm run check          # tsc --noEmit && eslint . && vitest run && next build
npm test               # vitest run (전체)
npx vitest run lib/quiz.test.ts                  # 파일 하나
npx vitest run lib/service.test.ts -t "복습"      # 테스트 이름으로
```

- **로컬 DB:** `DATABASE_URL`이 있으면 `pg`로 Postgres, 비어 있으면 PGlite(임베디드 Postgres, `.data/pglite`, `PGLITE_DIR`로 변경, `memory://`는 메모리). 빈 값을 셸에서 주면 `.env.local`보다 우선한다.
- **운영 DB를 건드리지 않고 화면 검증:** `next dev`는 한 폴더에 하나만 뜬다. 격리 서버는 `npm run build` 후 `DATABASE_URL= PGLITE_DIR=/tmp/x npx next start -p 3200`.
- **원격 DB 통합 테스트:** `TEST_DATABASE_URL`을 주면 `lib/service.test.ts`가 그 DB로 돈다. 스키마가 `quiz_test`이거나 앱 테이블이 없는 새 DB일 때만 실행되고 아니면 즉시 중단한다. 이 경우 타임아웃이 10분으로 늘어난다(`vitest.config.mts`).
- `scripts/latency.mjs`: DB 연결 지연 비교(읽기 전용). `node --env-file=.env.local scripts/latency.mjs 이름=환경변수 ...`

## 아키텍처

개인용 영어 단어 퀴즈. 주차(시작 월요일 기준)별 단어장을 엑셀로 올리고, 40문제씩 객관식·주관식으로 푼다. **로그인이 없다**(의도된 설계): 관리자 메뉴(`/admin`)의 업로드·리셋·삭제도 누구나 쓸 수 있다.

**계층**
- `lib/quiz.ts`: DB 없는 순수 로직(섞기, 뜻 분리, 주관식 채점, 객관식 보기 생성). `lib/week.ts`는 주차 라벨, `lib/excel.ts`는 엑셀 행 검증으로, **브라우저(업로드 미리보기)와 서버(`/api/import`)가 같은 파서를 공유**한다.
- `lib/db.ts`: `getDb()`가 `query`/`tx`/`exec`를 가진 싱글턴을 돌려준다(HMR 대비 `globalThis`). ORM 없이 원시 SQL. 최초 접속 때 `SCHEMA_SQL`을 한 번 실행하는 것이 곧 마이그레이션이다.
- `lib/service.ts`: **모든 SQL이 여기에 있다.** 페이지·액션은 이것만 부른다.
- `app/actions.ts`(서버 액션)와 `app/api/import/route.ts`(유일한 라우트 핸들러)가 쓰기 경로. 페이지는 `Suspense` + `connection()`로 요청 시점에 DB를 읽고, 상호작용은 `components/`의 클라이언트 컴포넌트가 서버 액션을 호출한다.

**퀴즈 도메인 규칙** (여러 파일을 읽어야 보이는 것)
- 퀴즈 시작 시 서버가 40문항과 객관식 보기를 `quiz_run_items`에 고정 저장하고, 답은 문항별로 제출한다. 그래서 새로고침·기기 변경에도 이어 풀 수 있다. `submitAnswer`는 멱등(재제출은 첫 결과 유지).
- **객관식과 주관식은 별개의 풀과 사이클**을 쓴다. `weeks.cycle_mcq`/`cycle_short`가 모드별 사이클이고, "이미 출제된 단어"는 그 모드·현재 사이클의 **일반(`kind='normal'`) 회차 문항**이다(아직 안 푼 문항 포함). 후보가 0이면 그 모드의 사이클만 올라가 처음부터 다시 시작한다.
- **복습 회차(`kind='review'`)는 풀 계산에서 완전히 제외**된다. 출제 진행(`used`), 이어서 풀기, 후보 선택, 리셋이 모두 `kind='normal'`로 한정한다(쿼리를 고칠 때 이 조건을 빠뜨리지 말 것). 오답 목록은 테이블이 없고 기록에서 계산한다: (주차, 모드, 단어)별 **가장 최근 답이 오답**이면 복습 대상(`DISTINCT ON`, `answered_at DESC`).
- 관리자 리셋은 모드의 사이클을 올리고 풀던 일반 퀴즈를 지운다. 끝난 결과와 오답 목록은 남긴다. 주차 삭제는 FK `ON DELETE CASCADE`로 단어·퀴즈 기록·복습까지 지운다.
- 뜻 처리: `splitMeanings`가 쉼표·세미콜론으로 나누되 괄호 안은 나누지 않는다. 주관식은 여러 뜻 중 하나만 맞으면 정답이고, `answerVariants`가 괄호와 그 안을 뺀 형태도 허용한다(채점 시점에 계산, 저장 데이터 불변). 객관식 보기는 책의 뜻 전체(`meaning_raw`).

**마이그레이션 원칙:** `SCHEMA_SQL`은 새 DB용 `CREATE TABLE`과 기존 DB용 `ALTER ... IF NOT EXISTS`를 함께 가진다. 예전 `weeks.cycle` 컬럼처럼 대체된 컬럼도 지우지 않고 남긴다. `lib/db.migration.test.ts`가 예전 스키마 DB를 만들어 열어 보는 방식으로 검증한다.

**배포:** Vercel(`vercel.json`이 함수 리전을 서울 `icn1`로 고정) + Supabase 서울. `DATABASE_URL`은 **Transaction pooler(6543)** 문자열이어야 한다. 직접 연결(`db.<ref>.supabase.co`)은 IPv6 전용이라 IPv4 환경에서 접속되지 않는다. 비밀번호에 `#`, `@`가 있으면 URL 인코딩이 필요하고 `.env` 파일에서는 `#` 뒤가 잘린다. Neon·S3는 더 이상 쓰지 않는다(`neon.ts`, `@neon/*`, `.neon`은 잔재).

## 함정

- Next 16 Cache Components는 이동한 이전 화면의 DOM을 숨긴 채 보존한다. 브라우저를 `document.querySelector`로 조작·검증할 때 숨은 요소가 잡히므로 보이는지(`getBoundingClientRect` 등)를 확인한다.
- 클라이언트 컴포넌트가 렌더 중에 `new Date()`를 쓰면 prerender에서 빌드가 실패한다(`UploadForm`은 `useEffect`로 기본 날짜를 계산). 개발 서버에서는 드러나지 않고 `next build`에서만 나온다.
- 라우트를 지운 뒤 `tsc --noEmit`이 `.next/types`의 옛 경로 오류를 낼 수 있다. `next build`가 다시 생성한다.
