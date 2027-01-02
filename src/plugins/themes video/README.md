--only ai--


# Themes Video for Vencord (Windows)

제작자 표기는 hodogcat입니다. 소스 파일 6개에 같은 이름을 주석으로 넣었습니다. 기존 AokumoVideo 설정은 ThemesVideo로 이전하도록 구성했습니다.

Discord 뒤에서 로컬 MP4를 반복 재생하는 개인용 Vencord 플러그인입니다. 영상은 음소거됩니다. 받은 편지함 옆 그림 버튼에서 영상 파일·직접 영상 링크, 영역별 색상·불투명도, Glass 블러와 사용자 CSS를 조절할 수 있습니다. 기본 스타일 소스는 `src/userplugins/themesVideo.desktop/style.css`에 있습니다.

포럼 배경·게시글 카드·상단 바를 따로 조절하고 메시지, 제목, 보조 글자, 시간, 채널, 사용자 이름, 링크, 멘션, 입력창, 코드 색상도 각각 설정할 수 있습니다. 저부하 모드는 기본 영상의 1080p 30fps 버전을 사용하고 Glass 블러를 끕니다. 저부하 모드를 끄면 4K 원본을 사용합니다. 직접 선택한 영상과 링크는 자동 변환하지 않습니다.

친구 화면과 친구 목록 항목, DM 목록, 오른쪽 프로필, 프로필 메모는 각각 색상과 불투명도를 조절할 수 있습니다. 친구 이름, DM 목록 이름, 프로필 이름도 따로 설정할 수 있습니다. 메시지 입력창은 영역별 Glass의 메시지 입력창에서 조절합니다.

## 준비

Windows용 Discord와 Vencord, Git, Node.js, pnpm이 필요합니다. 소스 빌드가 필요하므로 일반 테마처럼 ZIP을 테마 폴더에 넣는 방식으로는 설치되지 않습니다.

이 패키지는 Vencord 커밋 `39263b01c71bc93d0c31dab5df4d28dfc99f29aa`와 pnpm 12.29.0을 기준으로 작성했습니다.

## 설치

1. ZIP을 압축 해제합니다.
2. PowerShell에서 공식 Vencord 소스를 준비합니다.

   ```powershell
   git clone https://github.com/Vendicated/Vencord.git VencordSrc
   git -C VencordSrc checkout 39263b01c71bc93d0c31dab5df4d28dfc99f29aa
   ```

3. 압축을 푼 폴더에서 준비 스크립트를 실행합니다. 아래 경로는 실제 VencordSrc 위치로 바꿉니다.

   ```powershell
   .\Prepare-ThemesVideo.ps1 -VencordSource "C:\path\to\VencordSrc"
   ```

   스크립트는 플러그인 소스와 4K 원본 및 1080p 영상을 준비합니다. 다른 파일이 이미 있으면 덮어쓰지 않습니다.

4. VencordSrc 폴더에서 빌드하고 설치합니다.

   ```powershell
   cd C:\path\to\VencordSrc
   pnpm install --frozen-lockfile
   pnpm build
   pnpm inject
   ```

   설치 도구에서 Discord Desktop의 기존 Vencord 설치를 선택합니다. Discord를 완전히 종료한 뒤 다시 실행합니다.

5. Discord 설정 → Vencord → Plugins에서 ThemesVideo를 확인합니다. 이전 Aokumo Glass 테마는 꺼주세요.

공식 설치 안내는 https://docs.vencord.dev/installing/ 및 https://docs.vencord.dev/installing/custom-plugins/ 에 있습니다. Vencord 업데이트로 사용자 빌드가 교체되면 같은 소스에서 다시 빌드해야 할 수 있습니다.

## 참고

- 영상은 로컬에서만 읽습니다. 이 패키지는 영상을 외부 서비스에 업로드하지 않습니다.
- 4K 영상의 재생 부하는 PC에 따라 다릅니다.
- 영상 공유 권한을 확인한 뒤 전달하세요. 플러그인 코드는 GPL-3.0-or-later입니다.
- Codex를 사용해 플러그인과 배포 자료를 작성했습니다.

