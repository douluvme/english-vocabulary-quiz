---
name: ship-quiz
description: 이 저장소의 변경을 검증하고 비밀·개인정보를 검사한 뒤 커밋(요청 시 푸시)한다. 사용자가 "커밋", "푸시", "배포", "올려줘"를 요청할 때 사용.
---

# 커밋·푸시 절차

아래 순서를 건너뛰지 않는다. 한 단계라도 실패하면 **중단하고 이유를 보고**한다.

## 1. 무엇을 담을지 정한다
- `git status --short`로 변경을 본다.
- **내가 이번 작업에서 만들거나 고친 파일만** 담는다. 다른 세션이나 사용자가 작업 중인 파일(내가 모르는 `package.json` 변경, `CLAUDE.md`, `.claude/settings.json` 등)은 담지 않고 사용자에게 알린다.
- `git add -A`, `git add .`는 쓰지 않는다. 파일 이름을 하나씩 지정한다.
- `.env*`(`.env.example` 제외)는 절대 담지 않는다.

## 2. 검증한다 (전부 통과해야 한다)
```bash
npx tsc --noEmit
npx eslint .
npx vitest run
```
- 실패하면 커밋하지 않는다. 실패 내용과 원인 추정을 보고한다.
- 화면·빌드에 영향이 있는 변경이면 `npm run build`도 돌린다.

## 3. 비밀·개인정보 검사
```bash
scripts/check-secrets.sh            # 변경 파일 검사
scripts/check-secrets.sh --history  # 푸시 전에는 전체 히스토리도
```
- 종료 코드가 0이 아니면 커밋하지 않는다. 출력에는 값이 나오지 않고 "어느 파일의 어떤 패턴"만 나온다. 값을 찾아서 말하지 않는다.
- 이 스크립트를 임시 `grep`으로 대체하지 않는다(과거에 쉘 차이로 검사가 헛돈 적이 있다).

## 4. 커밋한다
- 작성자는 GitHub noreply 주소여야 한다: `git config user.email`이 `…@users.noreply.github.com`인지 확인한다. 개인 이메일이면 커밋하지 말고 알린다.
- 메시지는 영어. 첫 줄은 요약(명령형), 본문에는 **무엇을·왜** 바꿨는지, 동작 영향, 테스트를 적는다. 끝에 시스템이 알려준 `Co-Authored-By:` 줄을 붙인다.
- 방금 만든 커밋을 `git log --format='%h %an %s' -1`로 확인한다(이메일 전체는 출력하지 않는다).

## 5. 푸시한다 (사용자가 요청했을 때만)
- 사용자가 "푸시"를 말했거나 `/ship-quiz`를 직접 입력했을 때만 실행한다. 아니면 "푸시는 하지 않았다"고 알리고 끝낸다.
```bash
git -c credential.helper= -c credential.helper='!gh auth git-credential' push origin main
```
- 푸시하면 Vercel이 자동 배포한다는 점과, 앱이 처음 접속할 때 `lib/db.ts`의 `SCHEMA_SQL`이 운영 DB(Supabase)에 적용된다는 점을 결과에 한 줄로 알린다.
- 강제 푸시(`--force`)는 하지 않는다.

## 보고 형식
짧게: 커밋 해시, 담은 파일, 검증 3종 결과, 검사 결과, 푸시 여부(`aaa111..bbb222 main -> main`).
