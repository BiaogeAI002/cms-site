#!/usr/bin/env python3
"""生成公开站点使用的 Noto Sans SC 子集（OFL 1.1）。

字形集合来自仓库内真实内容与页面文案：
- `site/fixtures/demo-release.json`（演示发布快照，结构同 M3 content.json）；
- 已构建站点 `site/dist` 的可见文本（HTML 文本节点与 page-data.json 字符串）；
- `site/src` 与区块/共享组件 `View.vue` 的模板文本与字符串字面量，覆盖空列表、
  空页面等 demo 数据未触发的文案；不扫描注释与测试文件；
- 额外的基础字符集合（ASCII、常用中英文标点与全角字符），保证空白、数字、
  标点、版权符号等不会因内容未出现而缺字。

源码字体默认使用系统安装的 Noto Sans CJK SC（TTC 第 3 个 face，索引 2）。
生成结果写入 `site/public/fonts/noto-sans-sc-{regular,bold}.woff2`，供构建期
`scripts/font-coverage.mjs` 校验；缺字会让构建失败。内容新增字符后重新执行：

    cd web/site
    python3 scripts/build-fonts.py

依赖：fonttools[woff]（pyftsubset 同源）与 brotli。
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTCollection, TTFont

SCRIPT_DIR = Path(__file__).resolve().parent
SITE_DIR = SCRIPT_DIR.parent
WEB_DIR = SITE_DIR.parent

DEFAULT_REGULAR = Path("/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc")
DEFAULT_BOLD = Path("/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc")
OUTPUT_DIR = SITE_DIR / "public" / "fonts"
REGULAR_OUTPUT = OUTPUT_DIR / "noto-sans-sc-regular.woff2"
BOLD_OUTPUT = OUTPUT_DIR / "noto-sans-sc-bold.woff2"
FACE_NAME_MARKER = "SC"

TEXT_SUFFIXES = {".ts", ".vue", ".json", ".html"}
# 公开站点可见文案来自 site 自身与区块/共享组件的 View；Edit.vue 只在管理端出现，不纳入。
PUBLIC_SOURCE_DIRS = [SITE_DIR / "src"]
BLOCK_VIEW_FILES = sorted((WEB_DIR / "packages" / "blocks" / "src" / "blocks").glob("*/View.vue"))
BLOCK_COMPONENT_FILES = sorted(
    (WEB_DIR / "packages" / "blocks" / "src" / "components").glob("*.vue")
)
CONTENT_FILES = [SITE_DIR / "fixtures" / "demo-release.json", SITE_DIR / "index.html"]
DIST_DIR = SITE_DIR / "dist"

VISIBLE_HTML_PATTERN = re.compile(
    r"<script[\s\S]*?</script>|<style[\s\S]*?</style>|<!--[\s\S]*?-->|<[^>]+>",
    re.IGNORECASE,
)
STRING_LITERAL_PATTERN = re.compile(r"'([^'\\]*(?:\\.[^'\\]*)*)'|\"([^\"\\]*(?:\\.[^\"\\]*)*)\"|`([^`]*)`")
VUE_TEMPLATE_PATTERN = re.compile(r"<template>([\s\S]*?)</template>", re.IGNORECASE)


def safety_codepoints() -> set[int]:
    """基础字符集合：ASCII、拉丁补充、常用符号、CJK 标点与全角字符。"""
    ranges = [
        (0x0020, 0x007E),  # 可打印 ASCII
        (0x00A0, 0x00FF),  # Latin-1 补充（©、·、× 等）
        (0x2000, 0x206F),  # 通用标点（—、–、引号、省略号）
        (0x3000, 0x303F),  # CJK 标点
        (0xFF01, 0xFF5E),  # 全角 ASCII
        (0xFFE0, 0xFFE5),  # 全角货币符号
    ]
    codepoints: set[int] = set()
    for start, end in ranges:
        codepoints.update(range(start, end + 1))
    return codepoints


def strip_markup(html: str) -> str:
    return VISIBLE_HTML_PATTERN.sub(" ", html)


def collect_json_strings(value: object, target: set[str]) -> None:
    if isinstance(value, str):
        target.add(strip_markup(value))
    elif isinstance(value, list):
        for item in value:
            collect_json_strings(item, target)
    elif isinstance(value, dict):
        for item in value.values():
            collect_json_strings(item, target)


def collect_built_text() -> set[str]:
    """从已构建产物提取真实可见文本；dist 不存在时返回空集合。"""
    texts: set[str] = set()
    if not DIST_DIR.is_dir():
        return texts
    for path in sorted(DIST_DIR.rglob("*")):
        if path.suffix == ".html":
            texts.add(strip_markup(path.read_text(encoding="utf-8")))
        elif path.name == "page-data.json":
            try:
                collect_json_strings(json.loads(path.read_text(encoding="utf-8")), texts)
            except json.JSONDecodeError:
                continue
    return texts


def collect_source_text() -> set[str]:
    """未构建时的兜底：只取模板文本与字符串字面量，跳过注释。"""
    texts: set[str] = set()
    for path in CONTENT_FILES:
        if not path.is_file():
            continue
        raw = path.read_text(encoding="utf-8")
        if path.suffix == ".json":
            collect_json_strings(json.loads(raw), texts)
        elif path.suffix == ".html":
            texts.add(strip_markup(raw))
        else:
            texts.add(raw)

    source_files: list[Path] = list(BLOCK_VIEW_FILES) + list(BLOCK_COMPONENT_FILES)
    for directory in PUBLIC_SOURCE_DIRS:
        if not directory.is_dir():
            raise SystemExit(f"内容目录不存在：{directory}")
        for path in sorted(directory.rglob("*")):
            if not path.is_file() or path.suffix not in TEXT_SUFFIXES:
                continue
            # 测试文件与夹具不是页面文案，避免把断言文本打进字体。
            if "__tests__" in path.parts or path.name.endswith(".test.ts"):
                continue
            source_files.append(path)

    for path in source_files:
            raw = path.read_text(encoding="utf-8")
            if path.suffix == ".json":
                collect_json_strings(json.loads(raw), texts)
            elif path.suffix == ".vue":
                for match in VUE_TEMPLATE_PATTERN.finditer(raw):
                    texts.add(strip_markup(match.group(1)))
                for match in STRING_LITERAL_PATTERN.finditer(raw):
                    texts.add("".join(group for group in match.groups() if group))
            else:
                for match in STRING_LITERAL_PATTERN.finditer(raw):
                    texts.add("".join(group for group in match.groups() if group))
    return texts


def collect_content_codepoints() -> set[int]:
    # 已构建产物覆盖真实渲染内容；源码模板/字符串字面量补齐 demo 数据未触发的页面文案
    # （例如空列表提示、空页面提示），避免发布时才因缺字失败。
    built = collect_built_text()
    source = collect_source_text()
    print(
        f"字形来源：site/dist {len(built)} 段可见文本 + 源码模板/字符串 {len(source)} 段"
    )
    texts = built | source
    # fixture 始终扫描，覆盖尚未渲染但属于发布内容的数据（例如 SEO 描述）。
    fixture_texts: set[str] = set()
    collect_json_strings(
        json.loads((SITE_DIR / "fixtures" / "demo-release.json").read_text(encoding="utf-8")),
        fixture_texts,
    )
    texts |= fixture_texts
    return {
        ord(char)
        for text in texts
        for char in text
        if not char.isspace()
    }


def load_sc_face(path: Path) -> TTFont:
    """从 TTC 中取出简体中文 face；单字体文件直接校验名称。"""
    if path.suffix.lower() == ".ttc":
        collection = TTCollection(str(path))
        for font in collection.fonts:
            name = font["name"].getDebugName(4) or ""
            if FACE_NAME_MARKER in name and "Mono" not in name:
                return font
        raise SystemExit(f"TTC 中未找到 Noto Sans CJK SC face：{path}")

    font = TTFont(str(path))
    name = font["name"].getDebugName(4) or ""
    if FACE_NAME_MARKER not in name:
        raise SystemExit(f"字体不是 Noto Sans CJK SC：{path}（{name}）")
    return font


def font_codepoints(font: TTFont) -> set[int]:
    cmap = font.getBestCmap()
    if cmap is None:
        raise SystemExit("字体缺少 cmap 表")
    return set(cmap.keys())


def subset_face(
    source: Path, output: Path, content: set[int], safety: set[int]
) -> None:
    font = load_sc_face(source)
    available = font_codepoints(font)
    # 内容字符缺字说明源字体不完整，必须失败；基础标点集合只保留源字体实际提供的码位。
    missing_content = sorted(content - available)
    if missing_content:
        formatted = " ".join(f"U+{code:04X}" for code in missing_content[:40])
        raise SystemExit(f"源字体 {source} 缺少 {len(missing_content)} 个内容字形：{formatted}")
    codepoints = (content | safety) & available

    options = subset.Options()
    options.flavor = "woff2"
    options.name_IDs = ["*"]
    options.name_languages = ["*"]
    options.layout_features = ["*"]
    options.notdef_outline = True

    # TTC 的来源是内存中的 face；先写临时 TTF 再交给 subset loader，
    # 避免 pyftsubset 直接读取 TTC 时只能拿到第一个（日文）face。
    import tempfile

    with tempfile.NamedTemporaryFile(suffix=".ttf", delete=True) as temp:
        font.save(temp.name)
        temp.flush()
        loaded = subset.load_font(temp.name, options)
        subsetter = subset.Subsetter(options=options)
        subsetter.populate(unicodes=codepoints)
        subsetter.subset(loaded)
        output.parent.mkdir(parents=True, exist_ok=True)
        subset.save_font(loaded, str(output), options)


def describe(path: Path) -> str:
    size_kb = path.stat().st_size / 1024
    font = TTFont(str(path))
    glyphs = font["maxp"].numGlyphs
    cmap_count = len(font.getBestCmap() or {})
    return f"{path.name}: {size_kb:.1f} KiB, {glyphs} glyphs, {cmap_count} cmap"


def main() -> int:
    parser = argparse.ArgumentParser(description="生成 Noto Sans SC 子集字体")
    parser.add_argument("--regular-source", type=Path, default=DEFAULT_REGULAR)
    parser.add_argument("--bold-source", type=Path, default=DEFAULT_BOLD)
    parser.add_argument("--output-dir", type=Path, default=OUTPUT_DIR)
    args = parser.parse_args()

    content = collect_content_codepoints()
    codepoints = content | safety_codepoints()
    # 去除控制字符与代理区，避免把换行/制表符等写进字体。
    codepoints = {
        code
        for code in codepoints
        if code >= 0x20 and not 0xD800 <= code <= 0xDFFF and code != 0x7F
    }

    regular_output = args.output_dir / REGULAR_OUTPUT.name
    bold_output = args.output_dir / BOLD_OUTPUT.name
    safety = safety_codepoints()
    subset_face(args.regular_source, regular_output, content, safety)
    subset_face(args.bold_source, bold_output, content, safety)

    regular_cmap = font_codepoints(load_sc_face(args.regular_source))
    glyph_count = len((content | safety) & regular_cmap)
    print(f"字形集合：{glyph_count} 个码位（内容 {len(content)} 个）")
    print(describe(regular_output))
    print(describe(bold_output))
    return 0


if __name__ == "__main__":
    sys.exit(main())
