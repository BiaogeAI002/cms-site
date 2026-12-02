#!/usr/bin/env bash
# Nginx 部署模板校验：CSP 片段一致性、关键响应头静态断言，以及可选的本地容器语法/行为验证。
#
# 默认只做静态检查，无需 Docker，适合修改 deploy/nginx/*.conf 后立即执行：
#   scripts/check_nginx_templates.sh --static
# 传入 --docker 后，用 nginx:1.28-alpine 加载按 site.conf.example 改造的回环配置，
# 执行 nginx -t 并启动容器用 curl 校验响应头；镜像可通过 NGINX_IMAGE 覆盖：
#   NGINX_IMAGE=docker.m.daocloud.io/library/nginx:1.28-alpine \
#     scripts/check_nginx_templates.sh --docker
#
# 该脚本不在 .github/workflows/ci.yml 中执行，属于本地或发布前手工校验。
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

NGINX_DIR="deploy/nginx"
SECURITY="$NGINX_DIR/security-headers.conf"
PUBLIC_API="$NGINX_DIR/public-api-headers.conf"
PREVIEW="$NGINX_DIR/preview-headers.conf"
SITE="$NGINX_DIR/site.conf.example"
NGINX_IMAGE="${NGINX_IMAGE:-nginx:1.28-alpine}"
RUN_DOCKER=false

usage() {
  cat <<'USAGE'
用法: scripts/check_nginx_templates.sh [--static|--docker]

  --static  只执行静态断言（默认）：CSP 片段逐字一致、关键头存在、预览片段不叠加 CSP。
  --docker  追加本地容器校验：nginx -t + 回环 curl 响应头断言（需要 Docker）。
USAGE
}

for arg in "$@"; do
  case "$arg" in
    --static) RUN_DOCKER=false ;;
    --docker) RUN_DOCKER=true ;;
    -h|--help) usage; exit 0 ;;
    *) echo "未知参数: $arg" >&2; usage >&2; exit 2 ;;
  esac
done

fail() {
  printf 'ERROR: %s\n' "$*" >&2
  exit 1
}

ok() {
  printf 'ok: %s\n' "$*"
}

for file in "$SECURITY" "$PUBLIC_API" "$PREVIEW" "$SITE"; do
  [[ -f "$file" ]] || fail "缺少模板文件 $file"
done

# 1. security-headers.conf 与 public-api-headers.conf 各自维护一份 CSP，
#    强制行和 Report-Only 行都必须逐字一致；任何一处改动后另一处未同步都会在此失败。
csp_security="$(grep -m1 '^add_header Content-Security-Policy "' "$SECURITY" || true)"
csp_public="$(grep -m1 '^add_header Content-Security-Policy "' "$PUBLIC_API" || true)"
[[ -n "$csp_security" && -n "$csp_public" ]] || fail "两个片段都必须包含强制 CSP 行"
if ! csp_diff="$(diff -u <(printf '%s\n' "$csp_security") <(printf '%s\n' "$csp_public"))"; then
  printf '%s\n' "$csp_diff" >&2
  fail "security-headers.conf 与 public-api-headers.conf 的强制 CSP 不一致"
fi
ok "强制 CSP 片段逐字一致"

# docs/deployment.md 6.2 内嵌了一份同样的 CSP 示例；模板调整后文档未同步会让部署人员
# 照抄过期策略，因此这里把文档示例也纳入逐字比对。
docs_csp="$(grep -m1 '^add_header Content-Security-Policy "' docs/deployment.md || true)"
[[ -n "$docs_csp" ]] || fail "docs/deployment.md 缺少 CSP 示例"
if ! docs_csp_diff="$(diff -u <(printf '%s\n' "$csp_security") <(printf '%s\n' "$docs_csp"))"; then
  printf '%s\n' "$docs_csp_diff" >&2
  fail "docs/deployment.md 的 CSP 示例与 security-headers.conf 不一致"
fi
ok "docs/deployment.md 的 CSP 示例与模板一致"

report_security="$(grep -m1 '^# add_header Content-Security-Policy-Report-Only "' "$SECURITY" || true)"
report_public="$(grep -m1 '^# add_header Content-Security-Policy-Report-Only "' "$PUBLIC_API" || true)"
[[ -n "$report_security" && -n "$report_public" ]] || fail "两个片段都必须包含 Report-Only CSP 行"
if ! report_diff="$(diff -u <(printf '%s\n' "$report_security") <(printf '%s\n' "$report_public"))"; then
  printf '%s\n' "$report_diff" >&2
  fail "security-headers.conf 与 public-api-headers.conf 的 Report-Only CSP 不一致"
fi
ok "Report-Only CSP 片段逐字一致"

# 2. 预览响应由 API 自带严格 CSP 与 no-referrer/nosniff，预览片段只补入口层头；
#    一旦这里重新添加同名头，浏览器会看到重复或更宽松的策略。
if grep -Eq '^[[:space:]]*add_header[[:space:]]+(Content-Security-Policy|Referrer-Policy|X-Content-Type-Options)' "$PREVIEW"; then
  fail "preview-headers.conf 不得添加 CSP/Referrer-Policy/X-Content-Type-Options"
fi
grep -q '^add_header X-Robots-Tag "noindex, nofollow" always;' "$PREVIEW" || fail "预览片段缺少 X-Robots-Tag"
ok "预览片段未叠加 API 自带的 CSP/Referrer-Policy/nosniff"

# 3. /public/v1/ 必须使用专用片段固定 no-referrer，不能回退到标准片段把策略放宽。
grep -q '^add_header Referrer-Policy "no-referrer" always;' "$PUBLIC_API" || fail "public-api 片段缺少 no-referrer"
if grep -Eq '^[[:space:]]*add_header[[:space:]]+Referrer-Policy[[:space:]]+"strict-origin' "$PUBLIC_API"; then
  fail "public-api 片段不得使用 strict-origin-when-cross-origin"
fi
public_block="$(awk '/location \/public\/v1\/ \{/{flag=1} flag{print} flag && /^    \}/{exit}' "$SITE")"
[[ -n "$public_block" ]] || fail "site.conf.example 缺少 location /public/v1/ 块"
grep -q 'cms-public-api-headers\.conf' <<<"$public_block" || fail "/public/v1/ 未 include public-api 片段"
if grep -q 'cms-security-headers\.conf' <<<"$public_block"; then
  fail "/public/v1/ 不得 include 标准安全头片段"
fi
grep -q 'proxy_hide_header Referrer-Policy' <<<"$public_block" || fail "/public/v1/ 未隐藏上游 Referrer-Policy"
ok "/public/v1/ 使用专用片段并隐藏上游同名头"

# 4. 预览 location 只 include 预览片段，避免落入静态根或叠加 CSP。
preview_block="$(awk '/location \/preview\/ \{/{flag=1} flag{print} flag && /^    \}/{exit}' "$SITE")"
[[ -n "$preview_block" ]] || fail "site.conf.example 缺少 location /preview/ 块"
grep -q 'cms-preview-headers\.conf' <<<"$preview_block" || fail "/preview/ 未 include 预览片段"
if grep -q 'cms-security-headers\.conf' <<<"$preview_block"; then
  fail "/preview/ 不得 include 标准安全头片段"
fi
ok "/preview/ 使用独立预览片段"

# 5. 标准片段必须覆盖 AC-SEC-19 要求的安全头，且 img-src 不使用 https: 通配。
for header in Strict-Transport-Security X-Content-Type-Options Referrer-Policy Permissions-Policy Content-Security-Policy; do
  grep -qE "^add_header ${header} \"" "$SECURITY" || fail "security-headers.conf 缺少 $header"
done
grep -q "img-src 'self' https://media.example.com" "$SECURITY" || fail "CSP img-src 未限定媒体域"
if grep -q "img-src[^;]*https:[^/]" "$SECURITY"; then
  fail "CSP img-src 不得使用 https: 通配"
fi
ok "标准片段包含全部必需安全头，img-src 未使用通配"

# 6. 媒体域模板必须保留 PDF 下载与二进制兜底，防止浏览器按内容嗅探执行。
grep -q 'server_name media\.example\.com;' "$SITE" || fail "site.conf.example 缺少独立媒体域"
grep -q 'Content-Disposition "attachment"' "$SITE" || fail "媒体 PDF location 缺少下载头"
grep -q 'default_type application/octet-stream' "$SITE" || fail "媒体域缺少二进制默认类型"
ok "媒体域模板包含 PDF 下载头与二进制默认类型"

if [[ "$RUN_DOCKER" != true ]]; then
  printf '\n静态检查通过。执行 %s --docker 可追加 nginx -t 与回环 curl 校验。\n' "$0"
  exit 0
fi

command -v docker >/dev/null 2>&1 || fail "--docker 需要 Docker"
docker info >/dev/null 2>&1 || fail "Docker daemon 不可用"
command -v openssl >/dev/null 2>&1 || fail "--docker 需要 openssl 生成自签证书"

WORK="$(mktemp -d "${TMPDIR:-/tmp}/cms-nginx-check.XXXXXX")"
CONTAINER_ID=""
cleanup() {
  if [[ -n "$CONTAINER_ID" ]]; then
    docker rm -f "$CONTAINER_ID" >/dev/null 2>&1 || true
  fi
  rm -rf "$WORK"
}
trap cleanup EXIT

# 构造与 site.conf.example 等价的回环站点：只替换监听端口、证书、静态根与上游地址，
# 片段文件按模板注释中的文件名放置，确保 include 行为与生产一致。
mkdir -p "$WORK/site/assets" "$WORK/media" "$WORK/snippets"
cp "$SECURITY" "$WORK/snippets/cms-security-headers.conf"
cp "$PUBLIC_API" "$WORK/snippets/cms-public-api-headers.conf"
cp "$PREVIEW" "$WORK/snippets/cms-preview-headers.conf"
printf '<!doctype html><title>cms</title>\n' > "$WORK/site/index.html"
printf '<?xml version="1.0"?><urlset/>\n' > "$WORK/site/sitemap.xml"
printf 'User-agent: *\nDisallow:\n' > "$WORK/site/robots.txt"
printf '<!doctype html><title>404</title>\n' > "$WORK/site/404.html"
printf 'console.log("asset");\n' > "$WORK/site/assets/app.js"
printf '%%PDF-1.4\n%% test fixture\n' > "$WORK/media/doc.pdf"

openssl req -x509 -nodes -newkey rsa:2048 -days 1 \
  -subj '/CN=localhost' \
  -keyout "$WORK/tls.key" -out "$WORK/tls.crt" >/dev/null 2>&1
chmod -R a+rX "$WORK"

sed \
  -e 's#listen 80;#listen 18080;#' \
  -e 's#listen 443 ssl;#listen 18443 ssl;#' \
  -e 's#/etc/letsencrypt/live/www.example.com/fullchain.pem#/work/tls.crt#' \
  -e 's#/etc/letsencrypt/live/www.example.com/privkey.pem#/work/tls.key#' \
  -e 's#/etc/letsencrypt/live/media.example.com/fullchain.pem#/work/tls.crt#' \
  -e 's#/etc/letsencrypt/live/media.example.com/privkey.pem#/work/tls.key#' \
  -e 's#/srv/cms/current#/work/site#' \
  -e 's#/srv/cms/media#/work/media#' \
  -e 's#/etc/nginx/snippets/#/work/snippets/#g' \
  -e 's#server 127.0.0.1:8000;#server 127.0.0.1:18000;#' \
  "$SITE" > "$WORK/site.conf"

{
  printf 'worker_processes 1;\n'
  printf 'error_log /dev/stderr warn;\n'
  printf 'pid /tmp/nginx.pid;\n'
  printf 'events { worker_connections 128; }\n'
  printf 'http {\n'
  printf '    include /etc/nginx/mime.types;\n'
  printf '    default_type application/octet-stream;\n'
  printf '    access_log off;\n'
  sed 's/^/    /' "$WORK/site.conf"
  cat <<'MOCK_EOF'
    # 模拟公开 API：返回与 FastAPI 相同的 no-referrer/nosniff 头，
    # 用于验证 proxy_hide_header 去重与 public-api 片段覆盖。
    server {
        listen 127.0.0.1:18000;
        # 预览 HTML 由 API 自带严格 CSP，/public/v1/* 只带 no-store/no-referrer/nosniff。
        location /preview/ {
            default_type text/html;
            add_header Referrer-Policy "no-referrer" always;
            add_header X-Content-Type-Options "nosniff" always;
            add_header Cache-Control "no-store" always;
            add_header Content-Security-Policy "default-src 'none'; img-src https: data:; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'" always;
            return 200 '<!doctype html>preview';
        }
        location / {
            default_type application/json;
            add_header Referrer-Policy "no-referrer" always;
            add_header X-Content-Type-Options "nosniff" always;
            add_header Cache-Control "no-store" always;
            return 200 '{"ok":true}';
        }
    }
MOCK_EOF
  printf '}\n'
} > "$WORK/nginx.conf"

docker run --rm -v "$WORK:/work:ro" "$NGINX_IMAGE" nginx -t -c /work/nginx.conf
ok "nginx -t 通过（镜像 $NGINX_IMAGE）"

# 启动容器后用回环 curl 校验实际响应头；端口映射交给 Docker 随机分配，避免与本机服务冲突。
CONTAINER_ID="$(docker run -d --rm --name "cms-nginx-check-$$" \
  -v "$WORK:/work:ro" \
  -p 127.0.0.1::18080 -p 127.0.0.1::18443 \
  "$NGINX_IMAGE" nginx -c /work/nginx.conf -g 'daemon off;')"
https_port="$(docker port "$CONTAINER_ID" 18443/tcp | head -1 | awk -F: '{print $NF}')"
[[ -n "$https_port" ]] || fail "无法获取容器 HTTPS 映射端口"

for _ in $(seq 1 40); do
  if curl -sk -o /dev/null --max-time 1 "https://127.0.0.1:${https_port}/"; then
    break
  fi
  sleep 0.25
done
curl -sk -o /dev/null --max-time 2 "https://127.0.0.1:${https_port}/" || fail "Nginx 容器未就绪"

fetch_headers() {
  local host="$1"
  local path="$2"
  curl -sk -D - -o /dev/null --max-time 5 \
    --resolve "${host}:${https_port}:127.0.0.1" \
    "https://${host}:${https_port}${path}"
}

count_header() {
  local headers="$1"
  local name="$2"
  grep -ci "^${name}:" <<<"$headers" || true
}

csp_value="$(sed -E 's/^add_header Content-Security-Policy "(.*)" always;$/\1/' <<<"$csp_security")"

root_headers="$(fetch_headers www.example.com /)"
grep -q '^HTTP/.* 200' <<<"$root_headers" || fail "首页未返回 200"
grep -Fqi "content-security-policy: ${csp_value}" <<<"$root_headers" || fail "首页 CSP 与模板不一致"
grep -qi '^referrer-policy: strict-origin-when-cross-origin' <<<"$root_headers" || fail "首页 Referrer-Policy 不符合预期"
grep -qi '^strict-transport-security: max-age=31536000; includeSubDomains' <<<"$root_headers" || fail "首页缺少 HSTS"
ok "首页 CSP/Referrer-Policy/HSTS 符合模板"

public_headers="$(fetch_headers www.example.com /public/v1/site)"
[[ "$(count_header "$public_headers" referrer-policy)" == 1 ]] || fail "/public/v1/ 的 Referrer-Policy 必须只有一份"
grep -qi '^referrer-policy: no-referrer' <<<"$public_headers" || fail "/public/v1/ 的 Referrer-Policy 必须是 no-referrer"
[[ "$(count_header "$public_headers" x-content-type-options)" == 1 ]] || fail "/public/v1/ 的 X-Content-Type-Options 必须只有一份"
[[ "$(count_header "$public_headers" content-security-policy)" == 1 ]] || fail "/public/v1/ 的 CSP 必须只有一份"
ok "/public/v1/ 保持 no-referrer 且同名头未叠加"

preview_headers="$(fetch_headers www.example.com /preview/page/abc)"
[[ "$(count_header "$preview_headers" content-security-policy)" == 1 ]] || fail "/preview/ 的 CSP 必须只有一份"
grep -qi "^content-security-policy: default-src 'none'" <<<"$preview_headers" || fail "/preview/ 未保留 API 的严格 CSP"
[[ "$(count_header "$preview_headers" referrer-policy)" == 1 ]] || fail "/preview/ 的 Referrer-Policy 必须只有一份"
grep -qi '^referrer-policy: no-referrer' <<<"$preview_headers" || fail "/preview/ 的 Referrer-Policy 必须是 no-referrer"
grep -qi '^x-robots-tag: noindex, nofollow' <<<"$preview_headers" || fail "/preview/ 缺少 X-Robots-Tag"
ok "/preview/ 只有一份 API 严格 CSP，并补齐 noindex"

asset_headers="$(fetch_headers www.example.com /assets/app.js)"
grep -qi '^cache-control: public, max-age=31536000, immutable' <<<"$asset_headers" || fail "/assets/ 缓存策略不符合预期"
grep -Fqi "content-security-policy: ${csp_value}" <<<"$asset_headers" || fail "/assets/ 丢失 CSP（add_header 继承陷阱）"
ok "/assets/ 保留安全头与长缓存"

media_headers="$(fetch_headers media.example.com /doc.pdf)"
grep -qi '^content-type: application/pdf' <<<"$media_headers" || fail "媒体 PDF Content-Type 不符合预期"
grep -qi '^content-disposition: attachment' <<<"$media_headers" || fail "媒体 PDF 缺少 Content-Disposition: attachment"
grep -qi '^x-content-type-options: nosniff' <<<"$media_headers" || fail "媒体 PDF 缺少 nosniff"
ok "媒体域 PDF 下载头与 nosniff 符合模板"

printf '\nDocker 校验通过：nginx -t 与回环响应头断言均通过（镜像 %s）。\n' "$NGINX_IMAGE"
