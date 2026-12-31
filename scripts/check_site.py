"""Check the blog's rendered pages and feeds without contacting the live site."""

import argparse
import sys
import xml.etree.ElementTree as ET
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import unquote, urlsplit

ATOM = "{http://www.w3.org/2005/Atom}"
SITEMAP = "{http://www.sitemaps.org/schemas/sitemap/0.9}"
CREATOR = "{http://purl.org/dc/elements/1.1/}creator"


class Page(HTMLParser):
    def __init__(self, path):
        super().__init__()
        self.metadata = {}
        self.redirect = False
        self.feed(path.read_text(encoding="utf-8"))
        self.close()

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == "link" and attrs.get("rel") == "canonical":
            self.metadata["canonical"] = attrs.get("href")
        elif tag == "input" and attrs.get("id") == "search":
            for name in ("data-index", "data-library"):
                self.metadata[name] = attrs.get(name)
        elif tag == "meta":
            if attrs.get("http-equiv") == "refresh":
                self.redirect = True
            name = attrs.get("name") or attrs.get("property")
            self.metadata[name] = attrs.get("content")


def check_pages(root):
    sitemap = ET.parse(root / "sitemap.xml")
    urls = [loc.text for loc in sitemap.findall(f"{SITEMAP}url/{SITEMAP}loc")]
    if not urls or len(set(urls)) != len(urls):
        raise ValueError("sitemap.xml is empty or has duplicate URLs")

    paths = set(root.rglob("index.html"))
    if root / "index.html" not in paths:
        raise ValueError("missing homepage")
    indexed = set()
    for url in urls:
        parts = urlsplit(url)
        if parts.scheme != "https" or not parts.netloc:
            raise ValueError(f"sitemap.xml has an invalid URL: {url}")
        path = root / unquote(parts.path).lstrip("/") / "index.html"
        if path not in paths:
            raise ValueError(f"sitemap.xml points to a missing page: {url}")
        paths.remove(path)
        page = Page(path)
        if page.redirect:  # Zola includes page/1/ redirects for paginated lists.
            continue
        meta = page.metadata
        if meta.get("canonical") != url or meta.get("og:url") != url:
            raise ValueError(f"{path} needs canonical and og:url matching {url}")
        for key in ("description", "og:title", "og:description", "twitter:card"):
            if not (meta.get(key) or "").strip():
                raise ValueError(f"{path} has no {key}")
        for key in ("og:image", "data-index", "data-library"):
            asset = urlsplit(meta.get(key) or "")
            local = root / unquote(asset.path).lstrip("/")
            if asset.netloc != parts.netloc or not local.is_file():
                raise ValueError(f"{path} has a missing {key} asset: {asset.geturl()}")
        indexed.add(url)
    if paths:
        raise ValueError(f"sitemap.xml is missing: {sorted(paths)}")
    return indexed


def check_feed(path, indexed):
    feed = ET.parse(path)
    rss = path.name == "rss.xml"
    entries = feed.findall("channel/item" if rss else f"{ATOM}entry")
    if not entries:
        raise ValueError(f"{path} contains no entries")
    for entry in entries:
        url = entry.findtext("link" if rss else f"{ATOM}id")
        if url not in indexed:
            raise ValueError(f"{path} references an unknown page: {url}")
        if rss:
            author = entry.findtext("author") or entry.findtext(CREATOR)
        else:
            author = entry.findtext(f"{ATOM}author/{ATOM}name")
        if not author or author.strip().lower() in ("", "unknown"):
            raise ValueError(f"{path} is missing an author for {url}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", type=Path, help="Zola output directory")
    root = parser.parse_args().root
    try:
        indexed = check_pages(root)
        feeds = [root, *(p.parent for p in root.glob("tags/*/index.html"))]
        for directory in feeds:
            for name in ("rss.xml", "atom.xml"):
                check_feed(directory / name, indexed)
    except (OSError, ValueError, ET.ParseError) as error:
        sys.exit(f"Site check failed: {error}")
    print(f"Checked {len(indexed)} pages, {len(feeds) * 2} feeds and sitemap.xml.")


if __name__ == "__main__":
    main()
