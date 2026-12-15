# セキュリティの設定と理由

マニフェストや CI の設定が「なぜそうなっているか」。

## NetworkPolicy（`k8s/base/network-policy.yaml`）

- 名前空間の既定は全拒否（`default-deny`）。以下で各 Pod に必要なものだけを開ける
- **app Pod**（app・llm・sensors・voice）
  - 受信: ダッシュボードと API の 3000 は Pi 本体（キオスク）からだけ。LAN には開かない（2026-12-15）
    - NetworkPolicy は 3000 番を `ipBlock 10.42.0.1/32`（Pi 本体の `cni0`）からだけ受ける。k3s の kube-router は SNAT より前（filter の FORWARD / OUTPUT）の送り元で判定するので、LAN の機械は 192.168.10.x として拒否される
    - キオスク（`localhost:30000`）が通るのは、kube-router が「送り元がノード自身（`addrtype LOCAL`）なら Pod への通信を常に許可する」ルールを先頭に置くから。ipBlock は意図を明示する宣言。CNI や NetworkPolicy の実装を替えるときは、ノード発の通信の扱いを確かめ直す
    - Service に `externalTrafficPolicy: Local` を付け、LAN からの接続は Pod と app のログに実 IP のまま見える（`Cluster` だとキオスクも LAN も `10.42.0.1` に見える。2026-12-15 に Pi で確認）
    - Pi にログインできる人（ssh のポート転送、`kubectl port-forward` を含む）は見られる
    - `ALLOWED_HOSTS` は既定（localhost、127.0.0.1、[::1]）だけ。LAN の名前（IP、`majel.local`）では Host の検査でも 403
    - `/api/voice` と `/api/voice/phase` は loopback（同じ Pod の voice）からだけ
  - 送信: DNS と、インターネットへの HTTPS（443）だけ（Gemini、Open-Meteo）。プライベートアドレスの範囲を除いているので、app が乗っ取られても LAN の他の機械には届かない
- **OpenTelemetry collector**
  - 受信: なし
  - 送信: DNS、ノードの kubelet の統計（10250）、Grafana Cloud への HTTPS
- llm コンテナは Pod の loopback だけで待ち受ける（[docs/ops/pi-host.md](ops/pi-host.md)）

## CI のトークン（`.github/workflows/`）

- `ci.yaml`・`ci-python.yaml` は読み取りだけのトークン（`contents: read`）。CI はコードを確かめるだけ
- `pull-requests: read` は dorny/paths-filter が API で PR のファイル一覧を取るため
- ジョブ名はブランチのルールセットの必須ステータスチェックなので変えない

## ArgoCD

- ArgoCD 自身を管理する Application（`k8s/apps/argocd.yaml`）は `prune: false`。ArgoCD が自分のリソースを誤って消さないため
- ArgoCD の上流のマニフェストはバージョンを固定する（`k8s/argocd/base/kustomization.yaml`）
- argocd-server は ClusterIP（`patches/argocd-server-service.yaml`）。画面と CLI には ssh トンネルと `kubectl port-forward` で入る（[k8s-commands.md](k8s-commands.md)）。以前は手で NodePort にしていて、TLS なしの画面とログインのパスワードが LAN に出ていた。ServerSideApply では、マニフェストに書いていないフィールドを別の手が変えても ArgoCD は戻さないので、type を明示している
- `server.insecure: "true"`（TLS なし）は残す。Service のポートは LAN に出ておらず、手元からは port-forward で入る。port-forward は kubeconfig の TLS と ssh の上を通る。ただし ClusterIP だけでは境界にならない: 上流の `argocd-server-network-policy` はどこからの受信も許すので、LAN の機械が Pod の範囲（10.42.0.0/16）への経路を Pi 向きに足せば届きうる。これを閉じるのは NetworkPolicy かホストのファイアウォール（未対応）
- repo-server は SOPS の age の鍵を持つので、そこで動く ksops はイメージをダイジェストで固定し、アーカイブを sha256 で確かめてから展開する（`patches/repo-server-ksops.yaml`）。合わなければ init コンテナが失敗して repo-server は起動しない

## k3s の kubeconfig

- 管理者の kubeconfig は cluster-admin なので、root と fourside ユーザーだけが読める `0640`（`scripts/host/k3s-config.yaml`）。`0644` だと、ローカルのすべてのアカウントと、ホストをマウントしたすべてのプロセスがクラスター管理者として振る舞えた

## 高速パス（`fastpath/parse.py`）

- 出力は Intent と slot だけで、実行の許可ではない。app 側（`app/src/services/fast-path.ts`）が型付きのコマンドに直し、共通の Gate（`app/src/services/gate.ts`）を通してから実行する
- このプロセスは機器も認証情報も扱わない。`python -I` で起動する

## Shadow Mode とサンドボックス

- 詳しくは [docs/local-llm/shadow-mode.md](local-llm/shadow-mode.md) の「隔離」
- llama-server と Node は `unshare -rn`（自分専用のネットワーク名前空間。loopback だけ。k8s の API にもインターネットにも届かない）の中で、`nice 19`
- Node は権限モデルで、読めるのはコードと記録、書けるのは記録だけ。`env -i` でホストの環境変数を渡さない（PATH と HOME だけ）。`--allow-net` は loopback の llama-server のため
- 本物の実行部や機器のモジュールは読み込まず、ツール呼び出しはすべて評価用の偽の家へ行く（`scripts/shadow/shadow_test.ts` が確かめる）

## 外部の評価サービス（ホストされた Jev）

- ホストされた Jev（TypeSafe AI）は評価専用で（[docs/local-llm/eval-notes.md](local-llm/eval-notes.md)）、合成データと公開データのケースにだけ使う。家庭の発話は外部のサービスに送らないので、app/ からは決して import しない
- API キーは呼ぶときに `~/.config/majel/jev.env`（`JEV_API_KEY=...`）から読み、ログには出さない

## 依存とイメージの脆弱性

- `scripts/audit-dependencies.sh`: app の npm と、sensors・voice・fastpath の固定した Python の依存を npm audit と pip-audit で調べる。依存のロックファイルを変える PR と、毎週（月曜 6 時 JST）の `.github/workflows/security-audit.yaml` で走る
- `scripts/audit-images.sh`: `k8s/overlays/prod` が実際にデプロイしている arm64 のイメージを trivy で調べ、修正版のある HIGH と CRITICAL で失敗する。毎週と、イメージのタグが main で変わったときに走る。新しい脆弱性はコードを変えなくても出てくるので、PR だけでなく定期で見る
- 実行に使わないパッケージマネージャーを消す: app のイメージからはベースイメージの npm と corepack（脆弱な tar を同梱していた）、sensors と voice からはベースイメージの pip（vendoring した記載が古い setuptools を示していた）。app の高速パスの venv の pip と Debian の python-wheels は残る
- app は Debian の修正をベースイメージの更新を待たずに `apt-get upgrade` で入れる。ただし Build and Push はレイヤーをキャッシュするので、コードの変更だけではこの層が作り直されない。イメージの監査が落ちたら、Actions から Build and Push を手で実行する（既定で no-cache。タグの PR ができる）
- イメージの監査はデプロイ後に走るので、入る前には止めない（見つけるための仕組み）。Dockerfile の変更を PR の時点では調べていない

## コンテナの権限（`k8s/base/app-deployment.yaml`）

- app・sensors・voice・llm のどれも privileged ではない。uid 1000（llm は 65534）、ケーパビリティはすべて落とし、特権の昇格なし、seccomp は RuntimeDefault、ルートファイルシステムは読み取り専用。以前は 3 つが privileged で、中で動くコードがホストのすべてのデバイスに触れ、ホストを乗っ取れた
- デバイスは generic-device-plugin（`k8s/base/device-plugin.yaml`）が、要るものだけを資源として渡す（音は `/dev/snd`、センサーは `/dev/i2c-1`）。プラグイン自身も privileged ではなく、ケーパビリティを落とした root で、`/dev` を読み取り専用で見る。書けるのは kubelet の `/var/lib/kubelet/device-plugins`（プラグインの登録のため）だけ
- Pod の `supplementalGroups`（audio と i2c）は llm にも付く
- 詳しい事情（グループの GID、バックライトのパス、挿し直し）は [docs/ops/pi-host.md](ops/pi-host.md)
