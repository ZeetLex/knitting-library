"""Turning DROPS HTML and PDF text into clean lines."""
from __future__ import annotations

import re

from bs4 import BeautifulSoup, NavigableString, Tag

_BLOCK = {"p", "div", "tr", "li", "h1", "h2", "h3", "h4", "h5", "h6", "table", "ul", "ol", "section"}
_SKIP = {"script", "style", "noscript", "head"}


def html_to_lines(node: Tag | BeautifulSoup) -> list[str]:
    """Flatten markup to text lines. <br> and block elements break lines; inline tags do not."""
    parts: list[str] = []

    def walk(el):
        for child in el.children:
            if isinstance(child, NavigableString):
                if child.__class__.__name__ in {"Comment", "Doctype", "Declaration", "CData", "ProcessingInstruction"}:
                    continue
                parts.append(str(child))
            elif isinstance(child, Tag):
                if child.name in _SKIP:
                    continue
                if child.name == "br":
                    parts.append("\n")
                    continue
                is_block = child.name in _BLOCK
                if is_block:
                    parts.append("\n")
                walk(child)
                if is_block:
                    parts.append("\n")

    walk(node)
    text = "".join(parts).replace("\xa0", " ")
    lines = [re.sub(r"[ \t\r\f\v]+", " ", line).strip() for line in text.split("\n")]
    return lines


def collapse_blank_lines(lines: list[str]) -> list[str]:
    out: list[str] = []
    for line in lines:
        if not line and (not out or not out[-1]):
            continue
        out.append(line)
    while out and not out[-1]:
        out.pop()
    while out and not out[0]:
        out.pop(0)
    return out


