#!/usr/bin/env bash
# Nginx 部署模板校验：CSP 片段一致性、管理端/公开端关键响应头静态断言，以及可选的本地容器语法/行为验证。
#
# 默认只做静态检查，无需 Docker，适合修改 deploy/nginx/*.conf 后立即执行：
#   scripts/check_nginx_templates.sh --static
# 传入 --docker 后，用 nginx:1.28-alpine 加载按 site.conf.example 改造的回环配置，
# 执行 nginx -t 并启动容器用 curl 校验响应头；镜像可通过 NGINX_IMAGE 覆盖：
#   NGINX_IMAGE=docker.m.daocloud.io/library/nginx:1.28-alpine \
#     scripts/check_nginx_templates.sh --docker
#
# 该脚本不在 .github/workflows/ci.yml 中执行，属于本地或发布前手工校验。
# 管理端 CSP 契约用 python3 解析 web/admin/src/security-headers.ts 的常量/函数；
# 解析失败会显式报错，不会在 set -euo pipefail 下静默退出。
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

NGINX_DIR="deploy/nginx"
SECURITY="$NGINX_DIR/security-headers.conf"
PUBLIC_API="$NGINX_DIR/public-api-headers.conf"
PREVIEW="$NGINX_DIR/preview-headers.conf"
SITE="$NGINX_DIR/site.conf.example"
ADMIN_SECURITY="$NGINX_DIR/admin-security-headers.conf"
ADMIN="$NGINX_DIR/admin.conf.example"
# 管理端已发布缩略图/封面来自 CMS_MEDIA_BASE_URL 的 origin；校验默认值可按部署覆盖。
ADMIN_MEDIA_ORIGIN="${CMS_ADMIN_MEDIA_ORIGIN:-https://media.example.com}"
NGINX_IMAGE="${NGINX_IMAGE:-nginx:1.28-alpine}"
RUN_DOCKER=false

usage() {
  cat <<'USAGE'
用法: scripts/check_nginx_templates.sh [--static|--docker]

  --static  只执行静态断言（默认）：CSP 片段逐字一致、关键头存在、预览片段不叠加 CSP、管理端模板完整。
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

for file in "$SECURITY" "$PUBLIC_API" "$PREVIEW" "$SITE" "$ADMIN_SECURITY" "$ADMIN"; do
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

# 7. 管理端模板：共享 CSP 契约 = web/admin 构建期 meta + img-src 显式媒体域。
#    管理端媒体库需要 data:/blob: 本地预览、已发布缩略图/封面来自媒体域，且不发起
#    支付，不能复用公开站点片段。浏览器取 meta 与响应头两份 CSP 的交集，两份必须逐字
#    一致；脚本直接解析 web/admin 的 DEFAULT_ADMIN_MEDIA_ORIGIN 与
#    buildAdminContentSecurityPolicy 返回数组（兼容旧版 ADMIN_CONTENT_SECURITY_POLICY
#    数组），不再用 sed 拼旧数组。合并顺序必须 #47 → #44：meta 缺少媒体域时显式失败，
#    不能再用“自动补媒体域”掩盖两侧策略漂移。
ADMIN_APP_HEADERS="web/admin/src/security-headers.ts"
[[ -f "$ADMIN_APP_HEADERS" ]] || fail "缺少 $ADMIN_APP_HEADERS"
# 解析构建期 CSP 来源。旧实现用 sed 匹配数组字面量，PR #47 改成函数后管道无匹配，
# set -euo pipefail 会让脚本无提示退出；这里用明确的 Python 解析器读取常量/函数，
# 任何无法识别的结构都输出可读错误并以非 0 退出。
if ! admin_meta="$(python3 - "$ADMIN_APP_HEADERS" "$ADMIN_MEDIA_ORIGIN" <<'ADMIN_CSP_PY'
import os
import re
import sys
from urllib.parse import urlsplit

path = sys.argv[1]
fallback_origin = sys.argv[2] if len(sys.argv) > 2 else "https://media.example.com"
source = open(path, encoding="utf-8").read()


def fail(message: str) -> None:
    print(f"ERROR: {message}", file=sys.stderr)
    sys.exit(1)


default_match = re.search(
    r"export const DEFAULT_ADMIN_MEDIA_ORIGIN\s*=\s*'([^']+)'", source
)
default_origin = default_match.group(1) if default_match else fallback_origin

configured = os.environ.get("CMS_ADMIN_MEDIA_ORIGIN", "").strip()
if configured:
    parts = urlsplit(configured)
    if parts.scheme != "https" or not parts.netloc:
        fail("CMS_ADMIN_MEDIA_ORIGIN 必须是 https origin")
    origin = f"https://{parts.netloc}"
else:
    origin = default_origin

func = re.search(
    r"export function buildAdminContentSecurityPolicy\s*\(\s*mediaOrigin\s*:\s*string\s*\)\s*:\s*string\s*\{",
    source,
)
if func:
    return_match = re.search(
        r"return\s*\[(.*?)\]\s*\.join\(\s*'; '\s*\)", source[func.end() :], re.S
    )
    if not return_match:
        fail("未找到 buildAdminContentSecurityPolicy 的 return [...] .join('; ')")
    block = return_match.group(1)
    form = "buildAdminContentSecurityPolicy"
else:
    array_match = re.search(
        r"export const ADMIN_CONTENT_SECURITY_POLICY\s*=\s*\[(.*?)\]\s*\.join\(\s*'; '\s*\)",
        source,
        re.S,
    )
    if not array_match:
        fail("无法识别管理端 CSP 定义：既没有 buildAdminContentSecurityPolicy，也不是旧版数组")
    block = array_match.group(1)
    form = "ADMIN_CONTENT_SECURITY_POLICY[]"

values = []
index = 0
length = len(block)
while index < length:
    char = block[index]
    if char in " \t\r\n,":
        index += 1
        continue
    if block.startswith("//", index):
        end = block.find("\n", index)
        index = length if end == -1 else end + 1
        continue
    if block.startswith("/*", index):
        end = block.find("*/", index + 2)
        if end == -1:
            fail("CSP 数组块注释未闭合")
        index = end + 2
        continue
    if char in "'\"":
        quote = char
        cursor = index + 1
        buffer = []
        while cursor < length:
            current = block[cursor]
            if current == "\\":
                if cursor + 1 >= length:
                    fail("CSP 字符串转义不完整")
                escaped = block[cursor + 1]
                buffer.append({"n": "\n", "t": "\t", "r": "\r"}.get(escaped, escaped))
                cursor += 2
                continue
            if current == quote:
                break
            buffer.append(current)
            cursor += 1
        if cursor >= length:
            fail("CSP 字符串未闭合")
        values.append("".join(buffer))
        index = cursor + 1
        continue
    if char == "`":
        cursor = index + 1
        buffer = []
        while cursor < length:
            current = block[cursor]
            if current == "\\":
                if cursor + 1 >= length:
                    fail("CSP 模板字符串转义不完整")
                escaped = block[cursor + 1]
                buffer.append({"n": "\n", "t": "\t", "r": "\r"}.get(escaped, escaped))
                cursor += 2
                continue
            if current == "`":
                break
            if current == "$" and cursor + 1 < length and block[cursor + 1] == "{":
                end = block.find("}", cursor + 2)
                if end == -1:
                    fail("CSP 模板插值未闭合")
                expression = block[cursor + 2 : end].strip()
                if expression != "mediaOrigin":
                    fail(f"CSP 模板出现未预期插值 ${{{expression}}}；只允许 ${{mediaOrigin}}")
                buffer.append(origin)
                cursor = end + 1
                continue
            buffer.append(current)
            cursor += 1
        if cursor >= length:
            fail("CSP 模板字符串未闭合")
        values.append("".join(buffer))
        index = cursor + 1
        continue
    fail(f"CSP 数组出现未预期字符 {char!r}（位置 {index}）")

if len(values) < 10:
    fail(f"CSP 只解析到 {len(values)} 条指令，疑似解析不完整")

csp = "; ".join(values)
required = [
    "default-src",
    "script-src",
    "style-src",
    "img-src",
    "font-src",
    "connect-src",
    "object-src",
    "base-uri",
    "form-action",
    "frame-ancestors",
]
directives = {part.split(" ", 1)[0] for part in csp.split("; ")}
missing = [name for name in required if name not in directives]
if missing:
    fail(f"CSP 缺少指令：{', '.join(missing)}")

print(f"{origin}\t{csp}\t{form}")
ADMIN_CSP_PY
)"; then
  fail "无法解析 $ADMIN_APP_HEADERS 的管理端 CSP（需要 buildAdminContentSecurityPolicy 或旧版数组）"
fi
IFS=$'\t' read -r admin_media_origin admin_app_csp admin_app_form <<<"$admin_meta" \
  || fail "管理端 CSP 解析输出格式异常"
[[ -n "$admin_media_origin" && -n "$admin_app_csp" ]] || fail "管理端 CSP 解析结果为空"
ADMIN_MEDIA_ORIGIN="$admin_media_origin"
printf 'info: 管理端 CSP 来源 %s，媒体域 %s\n' "$admin_app_form" "$ADMIN_MEDIA_ORIGIN"

admin_csp="$(sed -nE 's/^add_header Content-Security-Policy "(.*)" always;$/\1/p' "$ADMIN_SECURITY" | head -1)"
[[ -n "$admin_csp" ]] || fail "无法提取 $ADMIN_SECURITY 的 CSP 响应头"
if [[ "$admin_app_csp" != *"img-src 'self' ${ADMIN_MEDIA_ORIGIN} data: blob:"* ]]; then
  fail "web/admin 构建期 meta 的 img-src 未使用契约 'self' $ADMIN_MEDIA_ORIGIN data: blob:；合并顺序必须先 #47 后 #44"
fi
if ! admin_csp_diff="$(diff -u <(printf '%s\n' "$admin_app_csp") <(printf '%s\n' "$admin_csp"))"; then
  printf '%s\n' "$admin_csp_diff" >&2
  fail "Nginx 响应头 CSP 与 web/admin 构建期 meta/ADMIN_CONTENT_SECURITY_POLICY 逐字不一致"
fi
ok "管理端 CSP 契约比对实际执行：响应头与构建期 meta 逐字一致（媒体域 $ADMIN_MEDIA_ORIGIN）"

for header in Strict-Transport-Security X-Content-Type-Options Referrer-Policy X-Frame-Options Permissions-Policy Content-Security-Policy; do
  grep -qE "^add_header ${header} \"" "$ADMIN_SECURITY" || fail "admin-security-headers.conf 缺少 $header"
done
grep -q '^add_header Permissions-Policy "camera=(), microphone=(), geolocation=(), payment=()" always;' "$ADMIN_SECURITY" \
  || fail "管理端 Permissions-Policy 必须显式关闭 payment"
grep -Fq "img-src 'self' ${ADMIN_MEDIA_ORIGIN} data: blob:" "$ADMIN_SECURITY" \
  || fail "管理端 CSP img-src 必须显式包含 $ADMIN_MEDIA_ORIGIN（data:/blob: 仅用于本地预览）"
if grep -q "img-src[^;]*https:[^/]" "$ADMIN_SECURITY"; then
  fail "管理端 CSP img-src 不得使用 https: 通配；显式媒体域允许"
fi
grep -q '^add_header X-Frame-Options "DENY" always;' "$ADMIN_SECURITY" || fail "管理端缺少 X-Frame-Options: DENY"
ok "管理端片段包含 data:/blob:、payment=() 与 X-Frame-Options"

grep -q 'root /srv/cms/admin/current;' "$ADMIN" || fail "admin.conf.example 未指向 admin/current"
grep -q 'try_files $uri /index.html;' "$ADMIN" || fail "admin.conf.example 缺少 SPA 回退"
grep -q 'Cache-Control "no-store" always;' "$ADMIN" || fail "admin.conf.example 缺少 HTML no-store"
grep -q 'Cache-Control "public, max-age=31536000, immutable" always;' "$ADMIN" || fail "admin.conf.example 缺少哈希资源长缓存"
grep -q 'client_max_body_size 12m;' "$ADMIN" || fail "admin.conf.example 缺少 12m 上传上限"
grep -q 'location = /openapi.json { return 404; }' "$ADMIN" || fail "admin.conf.example 未拒绝 /openapi.json"
grep -q 'location = /docs { return 404; }' "$ADMIN" || fail "admin.conf.example 未拒绝 /docs"
grep -q 'location = /redoc { return 404; }' "$ADMIN" || fail "admin.conf.example 未拒绝 /redoc"
grep -q 'location /preview/ {' "$ADMIN" || fail "admin.conf.example 缺少 /preview/ 显式处理"
if awk '/location \/preview\/ \{/{flag=1} flag{print} flag && /^    \}/{exit}' "$ADMIN" | grep -q 'index.html'; then
  fail "管理端 /preview/ 不得回退到 SPA index.html"
fi
for pattern in 'location /api/v1/ \{' 'location = /healthz \{' 'location / \{' 'location /assets/ \{'; do
  block="$(awk -v pat="$pattern" '$0 ~ pat {flag=1} flag{print} flag && /^    \}/{exit}' "$ADMIN")"
  [[ -n "$block" ]] || fail "admin.conf.example 缺少 $pattern"
  grep -q 'cms-admin-security-headers\.conf' <<<"$block" || fail "$pattern 未 include 管理端安全头片段"
  if grep -q 'cms-security-headers\.conf' <<<"$block"; then
    fail "$pattern 不得 include 公开站点安全头片段"
  fi
done
ok "管理端模板覆盖 /api/v1/ 反代、SPA no-store、哈希资源缓存与受控入口"

# 8. current 指针规范路径与 Worker 一致：/srv/cms/releases/current。模板或部署
#    workflow 仍指向 /srv/cms/current 时，切换 Worker 的 current 不会改变线上静态内容。
DEPLOY_WORKFLOW=".github/workflows/deploy.yml"
[[ -f "$DEPLOY_WORKFLOW" ]] || fail "缺少 $DEPLOY_WORKFLOW"
if grep -Rn --include='*.conf' --include='*.example' '/srv/cms/current' "$NGINX_DIR" >/dev/null; then
  grep -Rn --include='*.conf' --include='*.example' '/srv/cms/current' "$NGINX_DIR" >&2 || true
  fail "deploy/nginx 仍引用 /srv/cms/current，规范路径为 /srv/cms/releases/current"
fi
if grep -q '/srv/cms/current' "$DEPLOY_WORKFLOW"; then
  grep -n '/srv/cms/current' "$DEPLOY_WORKFLOW" >&2 || true
  fail "$DEPLOY_WORKFLOW 的 dry-run 文案仍引用 /srv/cms/current"
fi
grep -q 'root /srv/cms/releases/current;' "$SITE" || fail "site.conf.example 未使用规范 current 路径"
ok "current 指针使用规范路径 /srv/cms/releases/current"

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

# 构造与 site.conf.example、admin.conf.example 等价的回环站点：只替换监听端口、
# 证书、静态根与上游地址，片段文件按模板注释中的文件名放置，确保 include 行为与
# 生产一致。
mkdir -p "$WORK/site/assets" "$WORK/admin/assets" "$WORK/media" "$WORK/snippets"
cp "$SECURITY" "$WORK/snippets/cms-security-headers.conf"
cp "$PUBLIC_API" "$WORK/snippets/cms-public-api-headers.conf"
cp "$PREVIEW" "$WORK/snippets/cms-preview-headers.conf"
cp "$ADMIN_SECURITY" "$WORK/snippets/cms-admin-security-headers.conf"
printf '<!doctype html><title>cms</title>\n' > "$WORK/site/index.html"
printf '<!doctype html><title>cms admin</title>\n' > "$WORK/admin/index.html"
printf 'console.log("admin asset");\n' > "$WORK/admin/assets/app.js"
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
  -e 's#/srv/cms/releases/current#/work/site#' \
  -e 's#/srv/cms/media#/work/media#' \
  -e 's#/etc/nginx/snippets/#/work/snippets/#g' \
  -e 's#server 127.0.0.1:8000;#server 127.0.0.1:18000;#' \
  "$SITE" > "$WORK/site.conf"

sed \
  -e 's#listen 80;#listen 18081;#' \
  -e 's#listen 443 ssl;#listen 18444 ssl;#' \
  -e 's#/etc/letsencrypt/live/admin.example.com/fullchain.pem#/work/tls.crt#' \
  -e 's#/etc/letsencrypt/live/admin.example.com/privkey.pem#/work/tls.key#' \
  -e 's#/srv/cms/admin/current#/work/admin#' \
  -e 's#/etc/nginx/snippets/#/work/snippets/#g' \
  -e 's#server 127.0.0.1:8000;#server 127.0.0.1:18000;#' \
  "$ADMIN" > "$WORK/admin.conf"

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
  sed 's/^/    /' "$WORK/admin.conf"
  cat <<'MOCK_EOF'
    # 模拟 FastAPI：预览 HTML 自带严格 CSP；公开 API 自带 no-referrer/nosniff；
    # 管理 API 按 main.py 只设置 Cache-Control: no-store，其余入口头由 Nginx 补齐。
    server {
        listen 127.0.0.1:18000;
        location /preview/ {
            default_type text/html;
            add_header Referrer-Policy "no-referrer" always;
            add_header X-Content-Type-Options "nosniff" always;
            add_header Cache-Control "no-store" always;
            add_header Content-Security-Policy "default-src 'none'; img-src https: data:; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'" always;
            return 200 '<!doctype html>preview';
        }
        location /public/v1/ {
            default_type application/json;
            add_header Referrer-Policy "no-referrer" always;
            add_header X-Content-Type-Options "nosniff" always;
            add_header Cache-Control "no-store" always;
            return 200 '{"ok":true}';
        }
        location /api/v1/ {
            default_type application/json;
            add_header Cache-Control "no-store" always;
            return 200 '{"ok":true}';
        }
        location / {
            return 404;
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
  -p 127.0.0.1::18081 -p 127.0.0.1::18444 \
  "$NGINX_IMAGE" nginx -c /work/nginx.conf -g 'daemon off;')"
https_port="$(docker port "$CONTAINER_ID" 18443/tcp | head -1 | awk -F: '{print $NF}')"
admin_https_port="$(docker port "$CONTAINER_ID" 18444/tcp | head -1 | awk -F: '{print $NF}')"
[[ -n "$https_port" && -n "$admin_https_port" ]] || fail "无法获取容器 HTTPS 映射端口"

for _ in $(seq 1 40); do
  if curl -sk -o /dev/null --max-time 1 "https://127.0.0.1:${https_port}/"; then
    break
  fi
  sleep 0.25
done
curl -sk -o /dev/null --max-time 2 "https://127.0.0.1:${https_port}/" || fail "Nginx 容器未就绪"
for _ in $(seq 1 40); do
  if curl -sk -o /dev/null --max-time 1 "https://127.0.0.1:${admin_https_port}/"; then
    break
  fi
  sleep 0.25
done
curl -sk -o /dev/null --max-time 2 "https://127.0.0.1:${admin_https_port}/" || fail "管理端 Nginx 容器未就绪"

fetch_headers() {
  local host="$1"
  local path="$2"
  local port="${3:-$https_port}"
  curl -sk -D - -o /dev/null --max-time 5 \
    --resolve "${host}:${port}:127.0.0.1" \
    "https://${host}:${port}${path}"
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

admin_root_headers="$(fetch_headers admin.example.com / "$admin_https_port")"
grep -q '^HTTP/.* 200' <<<"$admin_root_headers" || fail "管理端首页未返回 200"
grep -Fqi "content-security-policy: ${admin_csp}" <<<"$admin_root_headers" || fail "管理端首页 CSP 与模板不一致"
grep -qi '^permissions-policy: camera=(), microphone=(), geolocation=(), payment=()' <<<"$admin_root_headers" || fail "管理端 Permissions-Policy 未关闭 payment"
grep -qi '^x-frame-options: DENY' <<<"$admin_root_headers" || fail "管理端缺少 X-Frame-Options: DENY"
grep -qi '^cache-control: no-store' <<<"$admin_root_headers" || fail "管理端 HTML 未使用 no-store"
grep -qi '^strict-transport-security: max-age=31536000; includeSubDomains' <<<"$admin_root_headers" || fail "管理端缺少 HSTS"
ok "管理端首页 CSP/Permissions-Policy/no-store 符合模板"

admin_asset_headers="$(fetch_headers admin.example.com /assets/app.js "$admin_https_port")"
grep -qi '^cache-control: public, max-age=31536000, immutable' <<<"$admin_asset_headers" || fail "管理端 /assets/ 缓存策略不符合预期"
grep -Fqi "content-security-policy: ${admin_csp}" <<<"$admin_asset_headers" || fail "管理端 /assets/ 丢失 CSP（add_header 继承陷阱）"
ok "管理端 /assets/ 保留安全头与长缓存"

admin_api_headers="$(fetch_headers admin.example.com /api/v1/site "$admin_https_port")"
grep -qi '^cache-control: no-store' <<<"$admin_api_headers" || fail "管理端 API 未保留 no-store"
grep -Fqi "content-security-policy: ${admin_csp}" <<<"$admin_api_headers" || fail "管理端 API 缺少 CSP"
[[ "$(count_header "$admin_api_headers" referrer-policy)" == 1 ]] || fail "管理端 API 的 Referrer-Policy 必须只有一份"
ok "管理端 API 反代保留 no-store 且安全头单份"

for path in /docs /redoc /openapi.json /preview/page/abc; do
  admin_status="$(curl -sk -o /dev/null -w '%{http_code}' --max-time 5 \
    --resolve "admin.example.com:${admin_https_port}:127.0.0.1" \
    "https://admin.example.com:${admin_https_port}${path}")"
  [[ "$admin_status" == 404 ]] || fail "管理端 ${path} 必须返回 404（实际 ${admin_status}）"
done
ok "管理端 /docs、/redoc、/openapi.json 与 /preview/ 返回 404"

printf '\nDocker 校验通过：nginx -t 与回环响应头断言均通过（镜像 %s）。\n' "$NGINX_IMAGE"
