# k8s / ArgoCD / SOPS コマンドリファレンス

> Phase 2 で使用したコマンドの整理。RPi 上で実行する前提。

---

## kubectl: クラスタとリソースの管理

### クラスタの状態確認

```bash
# ノードの状態確認（k3s が正常に動いているか）
kubectl get nodes

# 特定 namespace の Pod 一覧（アプリが動いているか）
kubectl -n majel get pods

# 全 namespace の Pod 一覧
kubectl get pods -A
```

### リソースの詳細確認・デバッグ

```bash
# Pod の詳細（イベント、エラー原因の特定に使う）
kubectl -n majel describe pod <pod-name>

# Pod のログ確認（アプリのエラー調査）
kubectl -n majel logs <pod-name>
kubectl -n majel logs <pod-name> -c app        # sidecar 構成で特定コンテナを指定
kubectl -n majel logs <pod-name> -c sensors

# ログをリアルタイムで追跡
kubectl -n majel logs -f deployment/majel -c app

# コンテナ内でコマンド実行（デバッグ用）
kubectl -n argocd exec deployment/argocd-repo-server -- ls -la /usr/local/bin/ksops
```

### リソースの作成・変更

```bash
# namespace 作成
kubectl create namespace argocd

# マニフェストの適用（通常）
kubectl apply -f <file-or-url>

# マニフェストの適用（CRD が大きくて失敗する場合）
kubectl apply -f <file-or-url> --server-side=true --force-conflicts

# ConfigMap の部分更新
kubectl -n argocd patch configmap argocd-cm --type merge -p '{"data":{"key":"value"}}'

# Deployment の部分更新（YAML ファイルから）
kubectl -n argocd patch deployment argocd-repo-server --type strategic --patch-file /tmp/patch.yaml

# Service の type 変更（ClusterIP → NodePort）
kubectl -n argocd patch svc argocd-server -p '{"spec": {"type": "NodePort"}}'

# Secret の作成（ファイルから）
kubectl -n argocd create secret generic age-key --from-file=keys.txt=$HOME/.config/sops/age/keys.txt

# Secret の作成（Docker レジストリ認証）
kubectl -n majel create secret docker-registry ghcr-secret \
  --docker-server=ghcr.io \
  --docker-username=<user> \
  --docker-password=<token>
```

### Service の確認

```bash
# Service 一覧（NodePort のポート番号確認など）
kubectl -n argocd get svc argocd-server

# 出力例:
# NAME            TYPE       CLUSTER-IP     EXTERNAL-IP   PORT(S)                      AGE
# argocd-server   NodePort   10.43.84.170   <none>        80:31065/TCP,443:32280/TCP   22m
#                                                              ↑ HTTP     ↑ HTTPS（こちらを使う）
```

### Deployment のロールアウト

```bash
# Deployment の更新状態を監視（新しい Pod が起動するまで待つ）
kubectl -n argocd rollout status deployment argocd-repo-server
```

---

## argocd: GitOps デプロイの管理

### ログイン

```bash
# ArgoCD CLI でログイン（自己署名証明書のため --insecure）
argocd login localhost:32280 --insecure
```

### Application 管理

```bash
# Application の作成（Git リポジトリと k8s クラスタを紐付ける）
argocd app create majel \
  --repo https://github.com/fourside/majel.git \
  --path k8s/overlays/prod \
  --dest-server https://kubernetes.default.svc \
  --dest-namespace majel \
  --sync-policy automated \   # Git の変更を自動で sync
  --auto-prune \               # Git から削除されたリソースを k8s からも削除
  --self-heal                   # 手動変更を Git の状態に戻す

# Application の状態確認（sync 状態、各リソースの health）
argocd app get majel

# 手動で sync を実行（自動 sync を待たずに即座に反映したい場合）
argocd app sync majel
```

### アカウント管理

```bash
# パスワード変更
argocd account update-password
```

---

## sops: Secret の暗号化・復号

### 暗号化（開発 PC / WSL 側で実行）

```bash
# Secret マニフェストを Age 公開鍵で暗号化
# .sops.yaml の creation_rules に基づいてどの鍵で暗号化するか決定される
sops --encrypt k8s/base/secret.yaml > k8s/base/secret.enc.yaml
```

### 復号（RPi 側で実行、Age 秘密鍵が必要）

```bash
# 暗号化済みファイルの中身を確認（秘密鍵が ~/.config/sops/age/keys.txt にある前提）
sops --decrypt k8s/base/secret.enc.yaml
```

### 編集（暗号化ファイルを直接編集）

```bash
# エディタで復号 → 編集 → 保存時に再暗号化（値を変更したい場合に便利）
sops k8s/base/secret.enc.yaml
```

---

## age: 暗号化鍵の管理

```bash
# 鍵ペア生成（秘密鍵 + 公開鍵がファイルに保存される）
age-keygen -o ~/.config/sops/age/keys.txt

# 公開鍵の確認（.sops.yaml に記載する値）
grep 'public key' ~/.config/sops/age/keys.txt
```

---

## よく使うデバッグパターン

### Pod が起動しない場合

```bash
# 1. Pod の状態確認
kubectl -n majel get pods

# 2. Events でエラー原因を特定
kubectl -n majel describe pod <pod-name>

# 3. コンテナのログ確認（起動に成功している場合）
kubectl -n majel logs <pod-name> -c <container-name>
```

### ArgoCD の sync が失敗する場合

```bash
# 1. Application の状態確認
argocd app get majel

# 2. sync の詳細エラーを確認
argocd app sync majel

# 3. repo-server のログ確認（KSOPS エラーなど）
kubectl -n argocd logs deployment/argocd-repo-server
```

### 停電・電源断のあと ArgoCD が sync しない場合

`ComparisonError: ... dial tcp <ip>:8081: connect: connection refused` が出ていたら、repo-server の Pod が `Unknown` のまま残っている可能性がある。

```bash
# repo-server の状態確認
kubectl -n argocd get pods | grep repo-server

# Unknown なら Pod を削除して Deployment に再作成させる
kubectl -n argocd delete pod <argocd-repo-server-pod>

# 復旧後、すぐ反映したい場合は refresh
kubectl -n argocd annotate application majel argocd.argoproj.io/refresh=normal --overwrite
```
