# Play Console 내부 테스트 업로드 체크리스트 (사용자가 직접 할 일)

사전 준비 (한 번)
1. GitHub 저장소 Settings > Secrets and variables > Actions 에 시크릿 4개 추가
   - `ANDROID_KEYSTORE_BASE64`: `base64 -w0 /home/claude/secure/nipick-upload.jks` 결과 (macOS는 `base64 -i 파일`)
   - `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_PASSWORD`: `/home/claude/secure/nipick-upload.txt` 의 비밀번호
   - `ANDROID_KEY_ALIAS`: `upload`
   - 키스토어 파일은 안전한 곳(비밀번호 관리자 등)에 백업. 잃어버리면 업로드 키 재설정을 Play에 요청해야 함.
2. `web/public/privacy.html` 과 `docs/play-store/*.md` 의 `zihocoffice@gmail.com` 을 실제 이메일로 바꾸고 push → GitHub Pages 배포 후 https://jiho755.github.io/nipickneapick_01/privacy.html 이 열리는지 확인.
3. GitHub Actions > "Build Android release AAB" > Run workflow → 끝나면 Artifacts 의 `nipicknaepick-release-aab` 에서 `.aab` 다운로드. (태그 `v1.0.0` 을 push해도 실행되고 Release 에 첨부됨)

Play Console
4. 앱 만들기: 이름 "니픽내픽 - 너 마음 맞히기 밸런스게임", 기본 언어 한국어, 앱(게임 아님 선택 불가 시 게임), 무료, 선언 체크.
   - 패키지명은 첫 AAB 업로드 때 `com.zihozium.nipicknaepick` 로 확정됨.
5. 설정 > 앱 무결성(Play 앱 서명): "Google에서 앱 서명 관리"(기본값) 유지 → 우리 키는 "업로드 키"가 됨.
6. 대시보드의 "앱 설정" 항목을 채움
   - 개인정보처리방침: https://jiho755.github.io/nipickneapick_01/privacy.html
   - 앱 액세스: 로그인 필요 없음(모든 기능 이용 가능). 단 게임은 2명 이상 필요하다고 설명란에 "링크로 두 기기에서 참여" 정도 적어도 좋음.
   - 광고: 아니요
   - 콘텐츠 등급: `content-rating.md` 대로
   - 타겟층: `content-rating.md` 대로 (18+ 권장)
   - 데이터 보안: `data-safety.md` 대로
   - 정부 앱: 아니요 / 금융 기능: 없음 / 건강 앱: 아니요 / 뉴스 앱: 아니요 / 코로나19: 해당 없음
7. 스토어 등록정보 (성장 > 스토어 등록정보 > 기본 스토어 등록정보)
   - 앱 이름·간단한 설명·자세한 설명: `listing.md`
   - 앱 아이콘 `design/icon/play-store-512.png`, 그래픽 이미지 `feature-graphic-1024x500.png`, 휴대전화 스크린샷 `screenshots/phone-01~05.png`
   - 카테고리: 게임 > 캐주얼, 연락처 이메일, 웹사이트(선택)
8. 테스트 및 출시 > 테스트 > 내부 테스트 > "테스터" 탭: 이메일 목록 만들기(Google 계정) 후 저장
9. "새 버전 만들기": AAB 업로드 → 출시 이름(예: 1.0.0 (run번호)) · 출시 노트 입력 → 저장 → 검토 → 내부 테스트로 출시 시작
   - 새 개인 계정 기준 12명 이상 14일 비공개 테스트 요건은 개인 계정 대상이라 **조직 계정은 보통 해당 없음** (Play Console 안내를 확인하세요).
10. 내부 테스트 "테스터" 탭의 "참여 링크 복사" → 테스터에게 전달
11. 테스터가 링크에서 "테스터 되기" 수락 → Play 스토어에서 설치. (처음엔 반영에 몇 분~몇 시간)

참고
- 앱은 GitHub Pages 웹을 불러오는 방식이라 웹 배포만으로 화면 업데이트됨. 네이티브 변경(권한, 플러그인 등)이 있을 때만 새 AAB 필요 (versionCode 는 실행 번호로 자동 증가).
- 시스템 바·권한 변경 등 앱 껍데기 외 정책 영향이 큰 변경은 심사를 다시 받을 수 있음.
- 웹을 감싼 앱(WebView)은 Play "최소 기능" 정책에 걸릴 수 있으니, 앱 고유 기능(진동, 화면 켜짐 유지, 갤러리 저장, 공유)이 있음을 심사 메모에 적어 두면 좋음.
