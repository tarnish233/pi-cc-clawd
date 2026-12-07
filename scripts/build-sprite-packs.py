#!/usr/bin/env python3
"""Maintainer tool (Python + Pillow), not used by Pi at runtime.

Fetches only pinned upstream data, not their code. Emits indexed base/delta
packs for the existing renderer. Pass --cache DIR to reuse the input files.
"""

from argparse import ArgumentParser
from concurrent.futures import ThreadPoolExecutor
from io import BytesIO
import json
from pathlib import Path
from urllib.request import urlopen

from PIL import Image, ImageChops, ImageDraw

ROOT = Path(__file__).resolve().parents[1]
CLAWD_400 = "khiqwq/clawd-400"
CLAWD_400_REV = "a06aef40b8e15a1049c6c94052c51922a5bdefa4"
TESPERA = "Tespera/clawd-crab"
TESPERA_REV = "3423161f4f9673bd89b68ef19be7fbcb59f395b0"

# Reviewed at terminal scale. The numbers are Clawd 400's stable gallery IDs.
GALLERY = {
    1: "CookVeggies", 6: "Headphones", 9: "SpaceFloat", 16: "Guitar",
    20: "DeskCoffee", 22: "ReadingGlasses", 24: "ReadStack", 32: "BubbleWand", 35: "TeaSip", 38: "FidgetSpinner",
    61: "Sunglasses", 62: "ThumbsUp", 63: "WinkSpark", 65: "Giggle", 68: "BlowKiss",
    78: "Comfort", 85: "RainCloud", 92: "Sigh", 95: "Relief", 97: "Nervous",
    101: "Confused", 105: "Sneeze", 106: "Hiccup", 108: "EyeRoll", 109: "Yawn",
    140: "WaterPlant", 147: "TuckedInBed", 148: "AlarmSnooze", 151: "PaintEasel",
    154: "Fishing", 165: "YoYo", 167: "Goldfish", 169: "Origami",
    173: "LaptopFront", 175: "LogScroll", 176: "BugSquash", 177: "BugHunt", 178: "CompileProgress",
    179: "TestSuite", 180: "DeployRocket", 181: "GitMerge", 182: "GitGraph", 183: "Refactor",
    184: "RubberDuck", 189: "Hourglass", 190: "DevThinking", 191: "WrenchGear", 192: "DocsScroll", 193: "Stamp",
    194: "PairProgram", 195: "CodeReview", 196: "ShipIt", 197: "CloudUpload",
    198: "Overheated", 199: "InfiniteLoop", 200: "TodoChecklist", 206: "Recharge",
    207: "WifiSearch", 209: "RobotArm", 211: "GitBlame", 214: "Kanban",
    215: "Undo", 217: "CursorChase", 218: "ChatWindow", 220: "CablePlug",
    223: "DebugStep", 225: "PatchCrack", 226: "HeavyDependencies", 227: "FileSaved", 229: "Reboot", 232: "ZipFiles",
    238: "BallSpin", 271: "Juggling", 281: "BananaSlip", 293: "WizardSpell",
    305: "Detective", 312: "LabPotion", 315: "BoxRobot", 318: "CatPurr",
    321: "HatTrick", 329: "MailDelivery", 350: "GhostSheet", 358: "Snowman",
    363: "UnwrapGift", 366: "Fireworks", 376: "HeartBalloon", 379: "Umbrella", 389: "Stargaze",
}

DIGITS = "0123456789abcdefghijklmnopqrstuvwxyz"
BODY, SHADE, INK = "#d97757", "#be684d", "#141413"
QUESTION = ("###", "..#", ".##", "...", ".#.")
CHECK = ("....##", "...##.", "#.##..", "###...", ".#....")
CROSS = ("##..##", ".####.", "..##..", ".####.", "##..##")
ZED = ("###", ".#.", "###")


def fetch(repo, revision, file, cache):
    path = cache / repo / file if cache else None
    if path and path.is_file():
        return path.read_bytes()
    with urlopen(f"https://raw.githubusercontent.com/{repo}/{revision}/{file}", timeout=20) as response:
        data = response.read()
    if path:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
    return data


def base36(number):
    if number < 36:
        return DIGITS[number]
    return base36(number // 36) + DIGITS[number % 36]


def encode(frames, category, *, fps=None, durations=None, loop=None, url=None):
    w, h = frames[0].size
    if not (1 <= w <= 41 and 1 <= h <= 40) or any(frame.size != (w, h) for frame in frames):
        raise ValueError(f"Sprite {url or category} exceeds the stage budget: {w}×{h}")
    palette = {}
    def pixels(frame):
        buf = iter(frame.tobytes())
        for r, g, b, a in zip(buf, buf, buf, buf):
            if a == 0:
                yield "."
            elif a == 255:
                color = f"#{r:02x}{g:02x}{b:02x}"
                if color not in palette:
                    if len(palette) == 36:
                        raise ValueError(f"Too many colors: {url or category}")
                    palette[color] = DIGITS[len(palette)]
                yield palette[color]
            else:
                raise ValueError("Unexpected partial alpha on the hard pixel grid")
    base, *tail = ["".join(pixels(frame)) for frame in frames]
    if not tail:
        raise ValueError(f"Invalid frame count: {url or category}")
    deltas = []
    prior = base
    for frame in tail:
        deltas.append(",".join(base36(i) + b for i, (a, b) in enumerate(zip(prior, frame)) if a != b))
        prior = frame
    sprite = {"w": w, "h": h, "cat": category}
    if fps is not None:
        sprite["fps"] = fps
    if durations is not None:
        if len(durations) != len(frames) or any(ms <= 0 for ms in durations):
            raise ValueError(f"Invalid timing: {url or category}")
        sprite["durationsMs"] = durations
    if loop is not None:
        sprite["loop"] = loop
    if url is not None:
        sprite["url"] = url
    return {**sprite, "palette": list(palette), "base": base, "deltas": deltas}


def gallery_clip(entry, cache):
    frames, durations = [], []
    data = fetch(CLAWD_400, CLAWD_400_REV, entry["file"], cache)
    with Image.open(BytesIO(data)) as gif:
        for i in range(gif.n_frames):
            gif.seek(i)
            full = gif.convert("RGBA")
            native = full.resize((40, 40), Image.Resampling.NEAREST)
            restored = native.resize((480, 480), Image.Resampling.NEAREST)
            if full.size != restored.size or ImageChops.difference(full, restored).getbbox(alpha_only=False):
                raise ValueError(f"Not a 12× nearest-neighbour pixel grid: {entry['file']}")
            frames.append(native)
            durations.append(gif.info["duration"])
    # Use one crop for the clip, never each frame's bbox: moving particles, feet
    # and props must stay on the same axes through the entire animation.
    boxes = [box for frame in frames if (box := frame.getbbox())]
    box = (min(b[0] for b in boxes), min(b[1] for b in boxes), max(b[2] for b in boxes), max(b[3] for b in boxes))
    n = entry["n"]
    return GALLERY[n], encode([frame.crop(box) for frame in frames], entry["theme"], durations=durations,
                             url=f"https://khiqwq.github.io/clawd-400/g/{n:03}-{entry['slug']}.html")


def bitmap(draw, x, y, pattern, fill):
    for dy, row in enumerate(pattern):
        for dx, char in enumerate(row):
            if char == "#":
                draw.point((x + dx, y + dy), fill=fill)


def tespera_clips(cache):
    text = fetch(TESPERA, TESPERA_REV, "src/data/sprites.ts", cache).decode()
    # The generated TS module contains one JSON object literal. Never evaluate it.
    data = json.loads(text.partition("=")[2].strip().removesuffix(";"))
    for name, action in (("Reading", "read"), ("Sign", "sign")):
        sprite = data["sprites"][name]
        anim = data["anims"][action]
        tail = data["anims"][action + "Out"]
        w, h = sprite["w"], sprite["h"]
        dark, wood, paper = INK, "#be8433", "#faf7e5"
        palette = [(0, 0, 0, 0)] + [tuple(bytes.fromhex(p[1:])) + (255,) for p in sprite["p"]]
        state = list(sprite["b"])
        frames = []
        for i, delta in enumerate([""] + sprite["d"].split("(")):
            for change in filter(None, delta.split(",")):
                state[int(change[:-1], 36)] = change[-1]
            frame = Image.new("RGBA", (w, h))
            frame.putdata([palette[0 if p == "." else int(p, 36) + 1] for p in state])
            if name == "Sign":
                # Board is a separate half-pixel layer upstream. Compose a
                # compact fixed '?' board on the logical grid for the TUI.
                center, bottom = (v // 2 for v in sprite["sign"][i])
                draw = ImageDraw.Draw(frame)
                draw.rectangle((center - 6, bottom - 7, center + 5, bottom - 1), fill=paper, outline=wood)
                bitmap(draw, center - 2, bottom - 6, QUESTION, dark)
            frames.append(frame)
        duration = [int(1000 / (anim["fps"] if i < tail["start"] else tail["fps"]) + 0.5) for i in range(len(frames))]
        # Reading has the same rate in both sections; Sign's tail is faster.
        timing = {"fps": anim["fps"]} if anim["fps"] == tail["fps"] else {"durations": duration}
        yield name, encode(frames, "tools", loop=anim["loop"], **timing,
                           url=f"https://github.com/{TESPERA}/blob/{TESPERA_REV}/tools/build-sprites.mjs")


def clawd(w=24, *, low=0, eyes="open", look=0, arms=0):
    """Project's 24×16 neutral silhouette, bottom anchored in an 18-pixel canvas."""
    frame = Image.new("RGBA", (w, 18))
    draw = ImageDraw.Draw(frame)
    y = 2 + low
    draw.rectangle((4, y, 19, 13), BODY)
    for x in (0, 20):
        draw.rectangle((x, y + 4 - arms, x + 3, y + 7 - arms), BODY)
    for x in (4, 8, 14, 18):
        draw.rectangle((x, 14, x + 1, 17), BODY)
    for x in (6 + look, 16 + look):
        draw.rectangle((x, y + 2, x + 1, y + (3 if eyes == "open" else 2)), INK)
    return frame, draw


def original_clips():
    frames = []
    for mouth, eyes, arms in ((0, "open", 0), (1, "open", 0), (2, "open", 1), (1, "open", 1),
                              (0, "blink", 0), (1, "open", 0), (3, "open", 1), (2, "open", 0), (0, "open", 0)):
        frame, draw = clawd(arms=arms, eyes=eyes)
        if mouth:
            draw.rectangle((10, 9, 13, 8 + mouth), INK)
        frames.append(frame)
    yield "Talking", encode(frames, "tools", durations=[130, 80, 110, 90, 125, 80, 110, 90, 135])

    frames = []
    for i in range(12):
        frame, draw = clawd(29, low=1 + (i // 3) % 2, eyes="closed")
        if 1 <= i <= 10:
            bitmap(draw, 24 + i // 5, 11 - i, ZED, "#92b8e4" if i < 8 else "#6689ab")
        frames.append(frame)
    yield "Sleeping", encode(frames, "idle", fps=4)

    frames = []
    for i in (0, 0, 1, 2, 3, 4, 4, 3, 2, 1):
        frame, draw = clawd(28, eyes="blink" if i == 0 else "open", look=1)
        draw.rectangle((17, 12, 27, 17), "#a2693d", outline="#73462c")
        draw.line((19, 14, 25, 14), fill="#d89860")
        draw.rectangle((18, 11 - min(i, 2), 26, 12 - min(i, 2)), "#e2a368", outline="#8e5732")
        if i >= 2:
            draw.rectangle((20, 12 - i, 24, 15 - i), "#7bbfa2", outline="#4b866c")
            draw.point((22, 13 - i), "#e1f3d9")
        frames.append(frame)
    yield "Unpacking", encode(frames, "tools", fps=10)

    frames = []
    for i in range(10):
        frame, draw = clawd(31, look=1)
        draw.rounded_rectangle((25, 5, 30, 17), radius=2, outline="#adbede")
        draw.line((25, 5, 30, 5), fill="#f0f1ed")
        draw.rectangle((26, 11, 29, 15), "#56a694")
        draw.point((27 + i % 2, 14 - i % 8), "#ade6c5")
        frames.append(frame)
    yield "TestTubes", encode(frames, "tools", fps=10)

    for name, symbol, color in (("TestPassed", CHECK, "#7ddb96"), ("TestFailed", CROSS, "#ec7774")):
        frames = []
        for i in range(6):
            frame, draw = clawd(32, low=1 if i == 0 else 0, eyes="blink" if i == 5 else "open", look=1)
            if 1 <= i <= 4:
                bitmap(draw, 26, (9, 9, 3, 5, 5, 9)[i], symbol, color)
            frames.append(frame)
        yield name, encode(frames, "status", durations=[90, 90, 90, 290, 190, 90])

    frames = []
    for i in range(10):
        frame, draw = clawd(30, low=3 if 3 <= i <= 5 else 0, eyes="blink" if 3 <= i <= 5 else "open", look=1)
        for j in range(3 if i < 4 else (1 if i < 7 else 0)):
            x, y = 22 + j, 4 + j + min(i, 5)
            draw.rectangle((x, y, x + 5, y + 5), "#d7e1f1", outline="#7889ab")
        draw.rectangle((21, 13, 29, 17), "#c09456", outline="#805b32")
        draw.line((23, 14, 27, 14), fill="#f3ce8d")
        frames.append(frame)
    yield "PackingContext", encode(frames, "tools", fps=8)


def write_pack(file, clips):
    entries = [f"  {json.dumps(name)}: {json.dumps(clip, separators=(',', ':'))}" for name, clip in sorted(clips.items())]
    file.write_text("{\n" + ",\n".join(entries) + "\n}\n", encoding="utf-8")
    print(f"{file.relative_to(ROOT)}: {len(entries)} clips, {file.stat().st_size:,} bytes")


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("--cache", type=Path, help="Source cache directory (optional)")
    args = parser.parse_args()
    manifest = {entry["n"]: entry for entry in json.loads(fetch(CLAWD_400, CLAWD_400_REV, "manifest.json", args.cache))}
    with ThreadPoolExecutor(max_workers=8) as pool:
        community = dict(pool.map(lambda n: gallery_clip(manifest[n], args.cache), GALLERY))
    community.update(tespera_clips(args.cache))
    write_pack(ROOT / "assets/community-sprites.json", community)
    write_pack(ROOT / "assets/original-sprites.json", dict(original_clips()))


if __name__ == "__main__":
    main()
