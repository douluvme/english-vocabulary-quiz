#!/usr/bin/env bash
# 커밋 전 비밀 값·개인정보 검사. 하나라도 나오면 종료 코드 1로 끝난다.
#
# 사용법:
#   scripts/check-secrets.sh            # 스테이징된 파일 + 변경/새 파일(.gitignore 대상 제외)
#   scripts/check-secrets.sh --history  # 위에 더해 저장소의 모든 커밋 히스토리도 커밋마다 따로 검사
#   scripts/check-secrets.sh a.ts b.ts  # 지정한 파일만
#
# 검색 결과의 값은 출력하지 않고 "어느 파일의 어떤 패턴"인지만 알려 준다(검사 자체로 비밀이 로그에 남지 않게).
set -u
cd "$(git rev-parse --show-toplevel)"

# 패턴 이름|정규식  (grep -E)
PATTERNS=(
  "Neon 키|nak_live|nsk_live"
  "DB 연결 문자열(비밀번호 포함)|postgres(ql)?://[^ \"'<>]+:[^ \"'<>]+@"
  "AWS 액세스 키|AKIA[0-9A-Z]{16}"
  "개인 이메일|gmail\\.com"
  "로컬 사용자 경로|/Users/jwoo"
  "비공개 키 블록|-----BEGIN [A-Z ]*PRIVATE KEY-----"
)

# 검사 패턴이 들어 있는 이 스크립트 자신은 검사 대상에서 뺀다(자기 자신을 비밀로 오인하지 않도록).
SELF="scripts/check-secrets.sh"

fail=0
report() { echo "✗ $1 — $2 ($3)"; fail=1; }

scan_file() {
  local f="$1"
  [ -f "$f" ] || return 0
  [ "$f" = "$SELF" ] && return 0
  for entry in "${PATTERNS[@]}"; do
    local name="${entry%%|*}" re="${entry#*|}"
    if grep -I -q -E -e "$re" "$f" 2>/dev/null; then report "$f" "$name" "작업 트리"; fi
  done
}

# 1) 대상 파일 결정
if [ "$#" -gt 0 ] && [ "$1" != "--history" ]; then
  files=("$@")
else
  files=()
  while IFS= read -r f; do files+=("$f"); done < <( (git diff --cached --name-only; git ls-files -m -o --exclude-standard) | sort -u )
fi

# .env 류는 절대 커밋하면 안 된다
for f in ${files[@]+"${files[@]}"}; do  # bash 3.2(macOS)는 set -u에서 빈 배열 확장을 오류로 본다
  case "$(basename "$f")" in .env|.env.*) [ "$(basename "$f")" = ".env.example" ] || report "$f" ".env 파일" "커밋 금지";; esac
  scan_file "$f"
done

# 2) 히스토리: 커밋마다 따로 검사한다(여러 커밋을 한 인자로 합치면 git grep이 실패해 "0건"으로 오인된다)
if [ "${1:-}" = "--history" ]; then
  while IFS= read -r rev; do
    for entry in "${PATTERNS[@]}"; do
      name="${entry%%|*}"; re="${entry#*|}"
      # -e로 패턴을 명시해야 "-----BEGIN"처럼 -로 시작하는 패턴이 옵션으로 해석되지 않는다. 이 스크립트는 검사에서 제외한다.
      out=$(git grep -I -l -E -e "$re" "$rev" -- . ":!$SELF" 2>&1); rc=$?
      if [ "$rc" -gt 1 ]; then echo "! git grep 오류($rev): $(echo "$out" | head -1)"; fail=1
      elif [ "$rc" -eq 0 ]; then report "$(echo "$out" | head -1)" "$name" "히스토리 ${rev:0:7}"; fi
    done
  done < <(git rev-list --all)
  # 자기 검증: 히스토리 검색이 실제로 동작하는지 항상 있는 문자열로 확인한다
  git grep -q -E "." "$(git rev-list --all | head -1)" 2>/dev/null || { echo "! 히스토리 검색 자기 검증 실패"; fail=1; }
fi

if [ "$fail" -eq 0 ]; then echo "✓ 비밀·개인정보 검사 통과 (${#files[@]}개 파일)"; fi
exit "$fail"
