"""Reads a script written in plain words and turns it into keyframes.

    0s  neutral, looks left
    1s  surprised
    2.5s  big smile, turns right a little, winks
"""
from __future__ import annotations

import json
import re

from .controls import EXPRESSIONS, PRESETS
from .motion import clean_key

# words -> what happens. Longer phrases are tried first. L / R = left / right side of the picture.
LOOKS = {
    "happy": "happy happily joyful cheerful delighted pleased glad", "laugh": "laugh laughs laughing giggle giggles giggling",
    "surprised": "surprise surprised surprises shock shocked amazed astonished gasp gasps", "sad": "sad sadly sadness unhappy crying cries cry upset",
    "angry": "angry angrily anger mad furious rage growl growls", "scared": "scared afraid fear fearful frightened terrified scares",
    "disgusted": "disgust disgusted eww gross yuck", "doubt": "doubt doubtful doubts skeptical sceptical unsure suspicious hmm",
    "sleepy": "sleepy tired bored exhausted", "neutral": "neutral calm relaxed relaxes nothing rest",
}
FACE = {
    "smile": ["big smile", "wide smile", "smile", "smiles", "smiling", "grin", "grins", "grinning"],
    "smile_closed": ["soft smile", "small smile", "gentle smile", "closed smile", "closed mouth smile", "smirk", "smirks"],
    "open": ["open mouth", "opens mouth", "opens her mouth", "opens his mouth", "mouth open", "jaw drops", "jaw drop"],
    "shout": ["shout", "shouts", "shouting", "scream", "screams", "screaming", "yell", "yells", "yelling", "roar", "roars", "yawn", "yawns"],
    "oh": ["oh", "ooh", "says oh", "whistle", "whistles"],
    "kiss": ["kiss", "kisses", "kissing", "blows a kiss", "pout", "pouts", "pucker"],
    "sad_mouth": ["frown", "frowns", "mouth down", "corners down"], "teeth": ["show teeth", "shows teeth", "snarl", "snarls", "grimace", "grimaces"],
    "blow": ["blow", "blows", "puffs cheeks", "puff cheeks", "exhales", "sigh", "sighs", "phew"], "cheeks_in": ["cheeks in", "sucks cheeks", "fish face"],
    "mouth_left": ["mouth left"], "mouth_right": ["mouth right"], "tongue": ["tongue out", "sticks out tongue", "shows tongue", "tongue"],
    "wide_eyes": ["wide eyes", "eyes wide", "opens eyes wide", "stares", "stare"], "squint": ["squint", "squints", "squinting", "narrows eyes", "narrow eyes"],
    "brows_up": ["brows up", "eyebrows up", "raises brows", "raises eyebrows", "raised brows", "raised eyebrows", "raise eyebrows", "raises her eyebrows", "raises his eyebrows"],
    "brows_down": ["brows down", "eyebrows down", "lowers brows", "furrows brows", "furrowed brows", "furrowed brow", "frowning brows"],
    "brows_sad": ["worried", "worry", "worries", "worried brows", "concerned", "pleading"], "nose": ["wrinkles nose", "wrinkle nose", "wrinkled nose", "sniffs"],
}
HOLD_EYES = ["eyes closed", "closes eyes", "close eyes", "closed eyes", "closes her eyes", "closes his eyes", "shuts eyes"]
MOVES = {
    r"look(?:s|ing)? (?:to the |to |far )*left|eyes left|glances? left": ("eyes", "side", -22), r"look(?:s|ing)? (?:to the |to |far )*right|eyes right|glances? right": ("eyes", "side", 22),
    r"look(?:s|ing)? up|eyes up|glances? up": ("eyes", "up", 14), r"look(?:s|ing)? down|eyes down|glances? down": ("eyes", "up", -16),
    r"(?:tilt|lean)(?:s|ing)? (?:the |her |his |their )?(?:head )?(?:to the |to )?left|head tilt left": ("head", "tilt", -14),
    r"(?:tilt|lean)(?:s|ing)? (?:the |her |his |their )?(?:head )?(?:to the |to )?right|head tilt right": ("head", "tilt", 14),
    r"(?:turn(?:s|ing)?|rotat(?:es?|ing)|head) (?:the |her |his |their )?(?:head )?(?:to the |to )?left": ("head", "turn", -28),
    r"(?:turn(?:s|ing)?|rotat(?:es?|ing)|head) (?:the |her |his |their )?(?:head )?(?:to the |to )?right": ("head", "turn", 28),
    r"(?:chin|head|tilts? (?:the |her |his )?head|raises? (?:the |her |his )?(?:head|chin)|lifts? (?:the |her |his )?(?:head|chin)) ?(?:up)": ("head", "nod", 14),
    r"(?:chin|head|tilts? (?:the |her |his )?head|lowers? (?:the |her |his )?(?:head|chin)|bows? (?:the |her |his )?head) ?(?:down)": ("head", "nod", -14),
}
AMOUNT = [(r"\b(?:a little|a bit|slight(?:ly)?|small|soft(?:ly)?|subtle|gentl[ey]|half|barely)\b", .5), (r"\b(?:very|big|huge|strong(?:ly)?|extreme(?:ly)?|really|wide|full|far|hard)\b", 1.3)]
TIME = r"(?:(\d+):(\d{1,2}(?:\.\d+)?)|(\d+(?:\.\d+)?))"
UNIT = r"(?:\s*(?:s|sec|secs|seconds?)\b)"
STEP = re.compile(rf"(?:^|(?<=[\n.;,!]))\s*(?:[-*•]\s*)?(?:(?:at|from|after|by)\s+)?{TIME}(?![\d.]\d){UNIT}?\s*(?:(?:-|–|—|to)\s*{TIME}{UNIT}?)?\s*[:,)\-–—]?\s*(?=[A-Za-z])", re.I)


def _seconds(m, i):
    if m.group(i + 2) is not None:
        return float(m.group(i + 2))
    return None if m.group(i) is None else int(m.group(i)) * 60 + float(m.group(i + 1))


def _steps(text, seconds):
    """-> [(start, end or None, words)]"""
    hits = list(STEP.finditer(text))
    if hits:
        out = []
        lead = text[:hits[0].start()].strip(" \n.,;-")
        if lead and _seconds(hits[0], 1) > .3:
            out.append((0.0, None, lead))
        for m, n in zip(hits, hits[1:] + [None]):
            out.append((_seconds(m, 1), _seconds(m, 4), text[m.end():n.start() if n else len(text)]))
        out.sort(key=lambda s: s[0])
        split = []
        for (start, end, words), n in zip(out, out[1:] + [None]):
            ps = _sentences(words)
            stop = end if end is not None else n[0] if n else max(seconds, start + .8 * len(ps))
            split += [(start + (stop - start) * i / len(ps), end if len(ps) == 1 else None, p) for i, p in enumerate(ps)]
        return split
    parts = _sentences(text)
    return [(i * seconds / len(parts), None, p) for i, p in enumerate(parts)]


def _sentences(text):
    parts = [p.strip(" ,-*•\t") for p in re.split(r"[\n;]+|\.(?!\d)|\bthen\b|\bfinally\b|\bafter that\b", text, flags=re.I)]
    return [p for p in parts if re.search(r"[A-Za-z]", p)]


def _read(words):
    """One step -> pose, quick actions, and the words that were not understood."""
    s = " " + re.sub(r"[^a-z0-9' ]+", " , ", words.lower()) + " "
    s = re.sub(r"\s+", " ", s)
    pose = {"face": {}, "head": {}, "eyes": {}}
    quick, known = [], False

    def strength(a, b):
        """'slightly' / 'very' next to the word, inside the same comma part."""
        left = s[:a].rsplit(",", 1)[-1]
        left = re.split(r"\b(?:and|with|while)\b", left)[-1]
        right = re.split(r",|\b(?:and|with|while)\b", s[b:])[0]
        for rx, v in AMOUNT:
            if re.search(rx, left + " " + right):
                return v
        return 1.0

    def take(rx):
        nonlocal s, known
        m = re.search(rx, s)
        if not m:
            return None
        k = strength(*m.span())
        s = s[:m.start()] + " " * (m.end() - m.start()) + s[m.end():]
        known = True
        return k

    side = r"(?: (?:with )?(?:the |her |his |their )?(left|right)(?: eye)?)?"
    m = re.search(rf"\bwink(?:s|ing)?\b{side}", s)
    if m:
        quick.append(("wink_left" if m.group(1) == "left" else "wink_right", 1.0))
        s, known = s[:m.start()] + " " * (m.end() - m.start()) + s[m.end():], True
    if take(r"\bblink(?:s|ing)?(?: twice)?\b"):
        quick.append(("blink", 1.0))
    k = take(r"\b(?:shak(?:es?|ing) (?:the |her |his |their )?head|head shake|says no)\b")
    if k:
        quick.append(("shake", k))
    k = take(r"\b(?:nod(?:s|ding)?(?: (?:the |her |his |their )?head| yes)?|says yes)\b")
    if k:
        quick.append(("nod", k))
    for rx, (group, name, v) in MOVES.items():
        k = take(rf"\b(?:{rx})\b")
        if k:
            pose[group][name] = v * k
    if take(r"\b(?:" + "|".join(HOLD_EYES) + r")\b"):
        pose["face"]["blink"] = 1.0
    for phrase, name in sorted(((p, n) for n, ps in FACE.items() for p in ps), key=lambda x: -len(x[0])):
        big = phrase.startswith(("big ", "wide smile"))
        k = take(rf"\b{re.escape(phrase)}\b")
        if k:
            pose["face"][name] = max(pose["face"].get(name, 0), 1.2 if big else k)
    for look, ws in LOOKS.items():
        k = take(r"\b(?:" + "|".join(ws.split()) + r")\b")
        if k:
            for n, v in PRESETS[look][1].items():
                pose["face"][n] = max(pose["face"].get(n, 0), v * k)
    if take(r"\b(?:look(?:s|ing)? (?:straight|forward|ahead|at the camera|at camera|at us)|faces? (?:the )?(?:camera|forward|front)|front|cent(?:er|re))\b"):
        pass
    keep = bool(take(r"\b(?:holds?|keeps?|stays?|still)\b"))
    return pose, quick, known, keep


def _json_keys(text):
    m = re.search(r"[\[{].*[\]}]", text, re.S)
    if not m:
        return None
    try:
        d = json.loads(m.group(0))
    except ValueError:
        return None
    rows = d if isinstance(d, list) else next((d[k] for k in ("keys", "moves", "steps") if isinstance(d.get(k), list)), None)
    if not rows or not all(isinstance(r, dict) for r in rows):
        return None
    return sorted((clean_key({**r, "t": r.get("t", r.get("at", 0))}) for r in rows), key=lambda k: k["t"])


def parse(text, seconds):
    """-> (keyframes, list of lines that were not understood)"""
    text = (text or "").strip()
    if not text:
        return [], []
    ready = _json_keys(text)
    if ready is not None:
        return ready, []
    steps = _steps(text, seconds)
    keys, missed, last = [], [], {"face": {}, "head": {}, "eyes": {}}
    ease = .35
    for i, (start, end, words) in enumerate(steps):
        nxt = steps[i + 1][0] if i + 1 < len(steps) else None
        pose, quick, known, keep = _read(words)
        if not known:
            missed.append(re.sub(r"\s+", " ", words).strip(" .,;"))
            continue
        if keep and not any(pose.values()):
            pose = last
        room = (nxt if nxt is not None else max(seconds, start + 1.2)) - start
        arrive = start if start <= .01 and i == 0 else start + min(ease, room * .5)
        if arrive > start:
            keys.append(clean_key({"t": start, **last}))
        keys.append(clean_key({"t": arrive, **pose}))
        t, leave = arrive, start + room
        for name, k in quick:
            if name in ("nod", "shake"):
                part, amp, count = ("nod", -11 * k, 4) if name == "nod" else ("turn", 15 * k, 5)
                step = min(.22, max(.08, (leave - t - .1) / (count + 1)))
                for n in range(count):
                    t += step
                    v = (amp if n % 2 == 0 else (0 if name == "nod" else -amp)) if n < count - 1 or name == "nod" else 0
                    keys.append(clean_key({"t": t, **pose, "head": {**pose["head"], part: pose["head"].get(part, 0) + v}}))
            else:
                a = min(.1, max(.05, (leave - t) / 5))
                hold = .10 if name == "blink" else .22
                shut = {**pose["face"], name: k}
                keys += [clean_key({"t": t + .02, **pose}), clean_key({"t": t + .02 + a, **pose, "face": shut}), clean_key({"t": t + .02 + a + min(hold, a * 3), **pose, "face": shut}),
                         clean_key({"t": t + .02 + 2 * a + min(hold, a * 3) + .04, **pose})]
                t = keys[-1]["t"]
        last = pose
        if end is not None and end > arrive and (nxt is None or nxt > end + .3) and end < seconds - .3:
            keys += [clean_key({"t": end, **pose}), clean_key({"t": end + ease})]
            last = {"face": {}, "head": {}, "eyes": {}}
    keys.sort(key=lambda k: k["t"])
    return keys, missed


def labels(text, seconds):
    """[(start, words)] to show on the timeline."""
    if not (text or "").strip() or _json_keys(text) is not None:
        return []
    return [(round(a, 3), re.sub(r"\s+", " ", w).strip(" .,;:-")) for a, _, w in _steps(text.strip(), seconds)]


def llm_prompt(idea, seconds):
    looks = ", ".join(k for k in LOOKS)
    faces = ", ".join(v[0] for v in FACE.values())
    return f"""Write the acting for a 3D head in a {seconds:g} second video.

Idea: {idea.strip()}

Rules:
- One line for each pose: the time in seconds, then the pose in plain words. Example: "1.5s surprised, looks up"
- Start at 0s. Leave at least 0.6 seconds between two lines. The last line starts before {max(0.0, seconds - .6):g}s.
- Use only these words. Looks: {looks}. Face: {faces}, eyes closed, blinks, winks left, winks right. Head: turns left, turns right, tilts left, tilts right, head up, head down, nods, shakes head. Eyes: looks left, looks right, looks up, looks down.
- You can add "slightly" or "very" before a word. Left and right are the left and right side of the picture.
- Every line is a complete pose: what you don't repeat goes back to neutral.
- Answer with the lines only. No title, no explanation."""
