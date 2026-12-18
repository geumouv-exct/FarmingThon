# 컴퓨터·어르신 시연 화면 배포

Docker Compose는 컴퓨터용 Node.js 웹과 어르신용 Node.js 웹을 별도 서비스로 실행합니다. 두 웹 서비스는 각자 `/api` 요청을 내부 FastAPI로 전달합니다. FastAPI 한 인스턴스가 SQLite를 `/data/care-demo.sqlite`에 쓰고, Docker 볼륨 `sqlite-data`가 컨테이너를 교체해도 파일을 보관합니다. [Docker 볼륨 사용법](https://docs.docker.com/compose/gettingstarted/)

## 두 주소로 시작하기

1. 두 도메인의 DNS 레코드를 배포 서버로 연결하고 외부에서 TCP 80·443번 포트에 접근할 수 있게 합니다. Caddy가 두 도메인의 HTTPS 인증서를 발급하고 갱신합니다. [Caddy 자동 HTTPS](https://caddyserver.com/docs/automatic-https)
2. `frontbackend` 폴더에서 `cp care/deploy/.env.example care/deploy/.env`를 실행하고, 두 값을 실제 HTTPS 오리진으로 바꿉니다. 주소에 경로는 붙이지 않습니다.

   ```dotenv
   CARE_DESKTOP_ORIGIN=https://desktop.example.com
   CARE_SENIOR_ORIGIN=https://senior.example.com
   ```

3. 설정을 확인하고 서비스를 시작합니다.

   ```sh
   docker compose --env-file care/deploy/.env -f care/deploy/compose.yaml config --quiet
   docker compose --env-file care/deploy/.env -f care/deploy/compose.yaml up -d --build
   ```

4. 컴퓨터 주소를 열고 **스마트폰 연결**을 누르면 김영순·이정자·박영수 어르신의 링크가 표시됩니다. 각 링크는 `CARE_SENIOR_ORIGIN`에서 열리며, 해당 어르신의 연결 토큰을 포함합니다. 케어매니저 목록에 있는 어르신 이름을 누르면 개인 상세 페이지를 확인할 수 있습니다.

## 배포 후 연동 검사

Node.js 22 이상에서 두 실제 주소를 넘깁니다.

```sh
npm run verify:deploy -- https://desktop.example.com https://senior.example.com
```

검사기는 두 주소의 화면 모드와 API 설정을 확인하고 별도의 시연 세션을 만듭니다. 어르신 세 분의 링크를 차례로 사용해 통화와 SOS를 보내고, 컴퓨터 API로 접수와 조치를 저장합니다. 이후 어르신별 조회 결과에서 조치 반영과 기록 분리를 확인합니다. 검사에 성공하면 컴퓨터 링크와 어르신 링크 세 개를 출력합니다.

출력된 컴퓨터 링크에서 어르신을 선택하면 보호자 화면에 저장된 조치가 표시됩니다. 같은 세션에서 직접 시연하려면 컴퓨터 화면의 초기화 버튼을 누른 뒤 스마트폰 링크를 엽니다. 새 기록을 저장한 다음 `docker compose --env-file care/deploy/.env -f care/deploy/compose.yaml restart api`를 실행해 같은 링크에서 기록이 다시 조회되는지도 확인할 수 있습니다. 시연 링크는 생성 후 2시간 동안 유효합니다.

## 서비스를 따로 올릴 때

호스팅 서비스가 이미 HTTPS를 제공하는 경우 `care/deploy/Dockerfile`의 `web` 타깃으로 웹 서비스 두 개를, `api` 타깃으로 FastAPI 서비스 하나를 배포합니다. 두 웹 서비스에 동일한 내부 FastAPI 주소를 `CARE_API_ORIGIN`으로 설정하고, 각각 `CARE_VIEW=desktop`, `CARE_VIEW=senior`를 지정합니다. FastAPI 서비스의 `CARE_PUBLIC_URL`에는 어르신의 공개 HTTPS 주소를 설정하고 `/data`에 영구 볼륨을 마운트합니다.
