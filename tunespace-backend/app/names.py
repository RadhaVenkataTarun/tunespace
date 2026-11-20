"""Removes download-site names from song details, e.g.
"Merise Merise :: SenSongsMp3.Co"  ->  "Merise Merise"
"Sai Abhyankkar, Harini - MassTamilan"  ->  "Sai Abhyankkar, Harini"
"(SenSongsMp3.Com)" as a genre  ->  "Unknown"
Only website names and leftover track numbers are removed; the rest of the text is kept as it is.
"""
import re

# Download sites seen in Indian song files (case does not matter). Any "name.com"-style web address is caught too.
SITES = [
    "sensongsmp3", "sensongspk", "sensongs", "masstamilan", "koshalworld", "telugumusic", "my3songs", "naasongs",
    "isongs", "atozmp3", "starmusiq", "tamilwire", "tamiltunes", "pagalworld", "pagalfree", "djmaza", "mr-jatt",
    "mrjatt", "songspk", "songs.pk", "mp3mad", "wapking", "djpunjab", "raagfm", "teluguwap", "tollywoodmp3",
    "doregama", "musiq", "ringtonesmp3", "mp3tamil", "kuttyweb", "isaimini", "masstamizha",
]
_DOMAIN = r"(?:www\.)?[A-Za-z0-9]+\.(?:com|co|in|fm|net|org|info|me|cc|io|to|pk|ws|mobi|link|xyz|site|online|club|biz|us)\b"
_SITE = r"(?:www\.)?(?:" + "|".join(re.escape(s) for s in sorted(SITES, key=len, reverse=True)) + r")(?:\.[a-z]{2,6})*"
_ANY = rf"(?:{_DOMAIN}|{_SITE})"
_SEP = r"(?:::|[-–—|:~_]|\bby\b|\bfrom\b|\bat\b)"

_RULES = [
    re.compile(rf"\s*[\(\[\{{][^()\[\]{{}}]*{_ANY}[^()\[\]{{}}]*[\)\]\}}]", re.I),  # "(SenSongsMp3.Com)", "[www.x.in]"
    re.compile(rf"\s*{_SEP}*\s*\(?\s*{_ANY}\S*\s*$", re.I),                          # "... :: SenSongsMp3.Co", "... - MassTamilan"
    re.compile(rf"^\s*{_ANY}\S*\s*{_SEP}+\s*", re.I),                                # "SenSongsMp3.Co - ..."
    re.compile(rf"\s*{_ANY}\s*", re.I),                                              # a site name left in the middle
]
_TRACK_NO = re.compile(r"^\s*\d{1,3}\s*[-.)]\s+(?=\S)")                            # "03 - Andala ..." -> "Andala ..."
_EDGES = re.compile(r"^[\s\-–—|:~_.,(]+|[\s\-–—|:~_,(]+$")

DEFAULTS = {"title": None, "artist": "Unknown artist", "album": "Unknown album", "genre": "Unknown"}


def clean(text: str | None, field: str = "title") -> str | None:
    """The text without download-site names. Returns the original if cleaning would leave nothing useful."""
    if not text:
        return text
    out = text
    for rule in _RULES:
        prev = None
        while prev != out:  # some names appear twice
            prev, out = out, rule.sub(" ", out)
    if field == "title":
        out = _TRACK_NO.sub("", out)
    out = _EDGES.sub("", re.sub(r"\s{2,}", " ", out)).strip()
    if out.count("(") > out.count(")"):  # a bracket whose other half was a site name
        out = out.replace("(", "", out.count("(") - out.count(")")).strip()
    if not out:
        return DEFAULTS.get(field) or text
    return out


def cleaned_fields(row: dict) -> dict:
    """{field: new value} for the fields of a song that would change."""
    out = {}
    for field in ("title", "artist", "album", "genre"):
        new = clean(row.get(field), field)
        if new and new != row.get(field):
            out[field] = new
    return out


def split_artists(text: str | None) -> list[str]:
    """"Sid Sriram, Shreya Ghoshal & X feat. Y" -> ["Sid Sriram", "Shreya Ghoshal", "X", "Y"] (same rule as the app)."""
    out, seen = [], set()
    for part in re.split(r"\s*(?:,|&|/|;|\bfeat\.?(?=\s)|\bft\.?(?=\s)|\bfeaturing\b)\s*", text or "", flags=re.I):
        name = part.strip()
        if name and name.lower() not in seen:
            seen.add(name.lower())
            out.append(name)
    return out


def comparable_title(text: str | None) -> str:
    """A title reduced for comparing: no site names, no brackets like "(From X)" or "(Telugu)", no punctuation."""
    t = (clean(text, "title") or "").lower()
    t = re.sub(r"[\(\[][^)\]]*[\)\]]", " ", t)
    t = re.sub(r"[^\w\s]", " ", t)
    return re.sub(r"\s+", " ", t).strip()
