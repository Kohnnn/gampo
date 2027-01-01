#!/usr/bin/env python3
"""
Deterministic AAA Royal Symbol Re-Forge for GamPo v2.9.1 Slots.

Re-forges every referenced individual royal rank symbol
(`slot-rank-<prefix>-{10,J,Q,K,A}.webp`) across all 19 slot asset directories
(serving all 21 templates in `src/engines/slot/slotTemplates.ts`) into crisp,
320x320, 1:1 beveled theme-matched medallion plaques filling 86-90% of the
canvas, while leaving composite atlas strip files (`slot-rank-<prefix>.webp`)
untouched.

Verifies before/after canvas size, alpha bounding-box aspect ratio (0.85..1.15),
bbox fill (>= 0.78), and opaque pixel fill (>= 0.78) for every single file.
"""

from __future__ import annotations

import math
import os
import re
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import Dict, List, Sequence, Tuple

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

REPO_ROOT = Path(__file__).resolve().parent.parent
SLOTS_DIR = REPO_ROOT / "public" / "assets" / "games" / "slots"
TEMPLATES_TS = REPO_ROOT / "src" / "engines" / "slot" / "slotTemplates.ts"

OUT_SIZE = 320
SS_SIZE = 640  # 2x supersampling for crisp anti-aliased bevels and typography
RANKS = ("10", "J", "Q", "K", "A")

RGB = Tuple[int, int, int]


@dataclass(frozen=True)
class ThemeSpec:
    folder: str
    prefix: str
    shape: str  # chamfer | shield | synth | shrine | cartouche
    texture: str  # wood | synth | marble | sandstone | basalt | metal | lacquer | candy
    font_style: str  # serif | display | sans | slab
    # Interior plaque radial shading (center -> edge)
    bg_center: RGB
    bg_edge: RGB
    # Outer metallic bevel frame (highlight -> mid -> shadow)
    frame_hi: RGB
    frame_mid: RGB
    frame_lo: RGB
    # Inner filigree / neon trim accent
    trim_color: RGB
    # Corner rivet / ornament color
    rivet_hi: RGB
    rivet_lo: RGB
    # Glyph vertical gradient (top -> mid -> bottom) and outline/glow
    glyph_top: RGB
    glyph_mid: RGB
    glyph_bot: RGB
    glyph_outline: RGB
    glyph_glow: RGB


THEME_SPECS: Dict[str, ThemeSpec] = {
    # --- 10 primary skinny-royal themes (exact palette match) ---
    "blue-samurai": ThemeSpec(
        folder="cyber",
        prefix="blue-samurai",
        shape="chamfer",
        texture="lacquer",
        font_style="serif",
        bg_center=(22, 46, 92),
        bg_edge=(9, 17, 38),
        frame_hi=(148, 236, 255),
        frame_mid=(68, 172, 214),
        frame_lo=(16, 48, 86),
        trim_color=(244, 204, 108),
        rivet_hi=(255, 232, 156),
        rivet_lo=(166, 114, 34),
        glyph_top=(250, 253, 255),
        glyph_mid=(162, 234, 255),
        glyph_bot=(74, 176, 240),
        glyph_outline=(6, 18, 42),
        glyph_glow=(76, 201, 240),
    ),
    "bassline-bonus": ThemeSpec(
        folder="rock",
        prefix="bassline-bonus",
        shape="synth",
        texture="synth",
        font_style="sans",
        bg_center=(42, 20, 62),
        bg_edge=(12, 8, 24),
        frame_hi=(255, 138, 218),
        frame_mid=(224, 54, 158),
        frame_lo=(62, 14, 78),
        trim_color=(76, 226, 255),
        rivet_hi=(148, 244, 255),
        rivet_lo=(32, 114, 168),
        glyph_top=(255, 255, 255),
        glyph_mid=(224, 238, 255),
        glyph_bot=(132, 156, 204),
        glyph_outline=(18, 6, 32),
        glyph_glow=(255, 95, 183),
    ),
    "river-catcher": ThemeSpec(
        folder="catcher",
        prefix="river-catcher",
        shape="shield",
        texture="wood",
        font_style="serif",
        bg_center=(24, 74, 72),
        bg_edge=(9, 32, 34),
        frame_hi=(246, 214, 128),
        frame_mid=(186, 138, 56),
        frame_lo=(74, 48, 18),
        trim_color=(104, 226, 180),
        rivet_hi=(255, 226, 144),
        rivet_lo=(128, 86, 26),
        glyph_top=(255, 246, 188),
        glyph_mid=(255, 208, 76),
        glyph_bot=(206, 134, 28),
        glyph_outline=(16, 30, 26),
        glyph_glow=(101, 224, 176),
    ),
    "bass-bayou": ThemeSpec(
        folder="bayou",
        prefix="bass-bayou",
        shape="shield",
        texture="wood",
        font_style="serif",
        bg_center=(32, 68, 50),
        bg_edge=(11, 28, 20),
        frame_hi=(238, 198, 108),
        frame_mid=(166, 122, 48),
        frame_lo=(62, 42, 16),
        trim_color=(158, 220, 108),
        rivet_hi=(252, 218, 132),
        rivet_lo=(116, 78, 24),
        glyph_top=(255, 236, 166),
        glyph_mid=(248, 182, 68),
        glyph_bot=(186, 106, 24),
        glyph_outline=(16, 28, 18),
        glyph_glow=(155, 216, 107),
    ),
    "miko-spirit": ThemeSpec(
        folder="spirit",
        prefix="miko-spirit",
        shape="shrine",
        texture="lacquer",
        font_style="display",
        bg_center=(132, 28, 48),
        bg_edge=(56, 12, 26),
        frame_hi=(255, 232, 162),
        frame_mid=(214, 158, 62),
        frame_lo=(96, 52, 20),
        trim_color=(255, 176, 208),
        rivet_hi=(255, 242, 198),
        rivet_lo=(174, 114, 34),
        glyph_top=(255, 250, 242),
        glyph_mid=(255, 226, 236),
        glyph_bot=(242, 168, 198),
        glyph_outline=(48, 10, 24),
        glyph_glow=(255, 141, 180),
    ),
    "mansion-megaways": ThemeSpec(
        folder="mansion",
        prefix="mansion-megaways",
        shape="cartouche",
        texture="marble",
        font_style="display",
        bg_center=(36, 32, 78),
        bg_edge=(12, 12, 34),
        frame_hi=(252, 234, 186),
        frame_mid=(198, 164, 96),
        frame_lo=(84, 62, 32),
        trim_color=(188, 148, 255),
        rivet_hi=(255, 244, 212),
        rivet_lo=(136, 104, 52),
        glyph_top=(255, 250, 232),
        glyph_mid=(238, 206, 142),
        glyph_bot=(172, 126, 62),
        glyph_outline=(14, 10, 32),
        glyph_glow=(164, 124, 255),
    ),
    "coop-cluck": ThemeSpec(
        folder="coop",
        prefix="coop-cluck",
        shape="shield",
        texture="wood",
        font_style="slab",
        bg_center=(108, 66, 34),
        bg_edge=(46, 24, 12),
        frame_hi=(255, 226, 134),
        frame_mid=(214, 152, 52),
        frame_lo=(98, 56, 18),
        trim_color=(255, 182, 78),
        rivet_hi=(255, 242, 178),
        rivet_lo=(174, 114, 28),
        glyph_top=(255, 250, 194),
        glyph_mid=(255, 210, 72),
        glyph_bot=(222, 134, 24),
        glyph_outline=(44, 20, 8),
        glyph_glow=(255, 209, 102),
    ),
    "mummy-cascade": ThemeSpec(
        folder="mummy",
        prefix="mummy-cascade",
        shape="cartouche",
        texture="sandstone",
        font_style="display",
        bg_center=(78, 52, 32),
        bg_edge=(24, 16, 14),
        frame_hi=(252, 216, 124),
        frame_mid=(196, 136, 52),
        frame_lo=(76, 44, 18),
        trim_color=(72, 232, 168),
        rivet_hi=(128, 255, 198),
        rivet_lo=(26, 122, 84),
        glyph_top=(255, 244, 184),
        glyph_mid=(248, 182, 74),
        glyph_bot=(196, 106, 36),
        glyph_outline=(24, 14, 10),
        glyph_glow=(72, 232, 168),
    ),
    "wanted-revelation": ThemeSpec(
        folder="wanted",
        prefix="wanted-revelation",
        shape="shield",
        texture="wood",
        font_style="slab",
        bg_center=(84, 38, 24),
        bg_edge=(30, 12, 10),
        frame_hi=(252, 210, 122),
        frame_mid=(196, 128, 48),
        frame_lo=(84, 40, 16),
        trim_color=(226, 74, 58),
        rivet_hi=(255, 224, 144),
        rivet_lo=(134, 78, 24),
        glyph_top=(255, 242, 184),
        glyph_mid=(246, 168, 66),
        glyph_bot=(194, 88, 32),
        glyph_outline=(28, 10, 8),
        glyph_glow=(246, 161, 65),
    ),
    "phoenix-megaways": ThemeSpec(
        folder="phoenix",
        prefix="phoenix-megaways",
        shape="cartouche",
        texture="basalt",
        font_style="display",
        bg_center=(76, 26, 18),
        bg_edge=(22, 8, 8),
        frame_hi=(255, 206, 112),
        frame_mid=(232, 98, 42),
        frame_lo=(92, 24, 14),
        trim_color=(255, 134, 54),
        rivet_hi=(255, 230, 144),
        rivet_lo=(176, 54, 22),
        glyph_top=(255, 248, 198),
        glyph_mid=(255, 168, 62),
        glyph_bot=(222, 72, 28),
        glyph_outline=(26, 6, 4),
        glyph_glow=(255, 107, 58),
    ),
    # --- Remaining 10 slot themes (upgraded to matching 320x320 AAA medallion standard) ---
    "vault-rush": ThemeSpec(
        folder="vault",
        prefix="vault-rush",
        shape="chamfer",
        texture="metal",
        font_style="slab",
        bg_center=(32, 50, 74),
        bg_edge=(12, 20, 34),
        frame_hi=(255, 230, 138),
        frame_mid=(214, 162, 54),
        frame_lo=(86, 60, 18),
        trim_color=(168, 198, 228),
        rivet_hi=(232, 244, 255),
        rivet_lo=(92, 112, 136),
        glyph_top=(255, 248, 198),
        glyph_mid=(246, 200, 74),
        glyph_bot=(186, 126, 26),
        glyph_outline=(12, 18, 30),
        glyph_glow=(245, 200, 75),
    ),
    "dust-rail": ThemeSpec(
        folder="western",
        prefix="dust-rail",
        shape="shield",
        texture="metal",
        font_style="slab",
        bg_center=(74, 46, 30),
        bg_edge=(26, 16, 12),
        frame_hi=(248, 206, 126),
        frame_mid=(198, 122, 58),
        frame_lo=(86, 44, 20),
        trim_color=(244, 198, 76),
        rivet_hi=(255, 218, 148),
        rivet_lo=(132, 74, 30),
        glyph_top=(255, 244, 190),
        glyph_mid=(244, 192, 68),
        glyph_bot=(196, 112, 34),
        glyph_outline=(26, 14, 10),
        glyph_glow=(241, 204, 72),
    ),
    "storm-banner": ThemeSpec(
        folder="mythic",
        prefix="storm-banner",
        shape="shrine",
        texture="marble",
        font_style="display",
        bg_center=(28, 60, 98),
        bg_edge=(10, 22, 44),
        frame_hi=(212, 242, 255),
        frame_mid=(118, 182, 228),
        frame_lo=(32, 64, 108),
        trim_color=(158, 218, 255),
        rivet_hi=(238, 250, 255),
        rivet_lo=(74, 122, 168),
        glyph_top=(255, 255, 255),
        glyph_mid=(194, 232, 255),
        glyph_bot=(106, 174, 236),
        glyph_outline=(8, 20, 42),
        glyph_glow=(157, 215, 255),
    ),
    "scarab-spin": ThemeSpec(
        folder="mythic",
        prefix="scarab-spin",
        shape="cartouche",
        texture="sandstone",
        font_style="display",
        bg_center=(28, 68, 58),
        bg_edge=(10, 26, 22),
        frame_hi=(255, 232, 142),
        frame_mid=(214, 160, 52),
        frame_lo=(84, 58, 18),
        trim_color=(88, 226, 162),
        rivet_hi=(148, 255, 206),
        rivet_lo=(34, 132, 88),
        glyph_top=(255, 248, 198),
        glyph_mid=(255, 206, 86),
        glyph_bot=(196, 134, 30),
        glyph_outline=(10, 24, 20),
        glyph_glow=(255, 207, 90),
    ),
    "bars": ThemeSpec(
        folder="classic",
        prefix="bars",
        shape="synth",
        texture="candy",
        font_style="sans",
        bg_center=(86, 26, 48),
        bg_edge=(30, 10, 20),
        frame_hi=(255, 234, 152),
        frame_mid=(232, 172, 68),
        frame_lo=(104, 56, 22),
        trim_color=(255, 114, 114),
        rivet_hi=(255, 244, 196),
        rivet_lo=(168, 92, 42),
        glyph_top=(255, 252, 212),
        glyph_mid=(255, 212, 104),
        glyph_bot=(232, 118, 68),
        glyph_outline=(32, 8, 18),
        glyph_glow=(255, 209, 102),
    ),
    "gates-ascent": ThemeSpec(
        folder="olympus",
        prefix="gates-ascent",
        shape="shrine",
        texture="marble",
        font_style="display",
        bg_center=(68, 60, 44),
        bg_edge=(24, 22, 18),
        frame_hi=(255, 242, 176),
        frame_mid=(232, 184, 72),
        frame_lo=(104, 72, 22),
        trim_color=(214, 240, 255),
        rivet_hi=(255, 248, 204),
        rivet_lo=(158, 116, 36),
        glyph_top=(255, 252, 224),
        glyph_mid=(252, 206, 92),
        glyph_bot=(196, 134, 34),
        glyph_outline=(24, 18, 10),
        glyph_glow=(251, 205, 91),
    ),
    "ghostblade-strike": ThemeSpec(
        folder="ronin",
        prefix="ghostblade-strike",
        shape="synth",
        texture="metal",
        font_style="sans",
        bg_center=(24, 56, 74),
        bg_edge=(10, 22, 32),
        frame_hi=(196, 246, 255),
        frame_mid=(96, 198, 236),
        frame_lo=(26, 68, 96),
        trim_color=(156, 236, 255),
        rivet_hi=(234, 252, 255),
        rivet_lo=(58, 132, 168),
        glyph_top=(255, 255, 255),
        glyph_mid=(198, 242, 255),
        glyph_bot=(98, 192, 236),
        glyph_outline=(8, 20, 30),
        glyph_glow=(95, 209, 255),
    ),
    "iron-fist": ThemeSpec(
        folder="iron",
        prefix="iron-fist",
        shape="chamfer",
        texture="metal",
        font_style="sans",
        bg_center=(68, 56, 50),
        bg_edge=(24, 18, 16),
        frame_hi=(238, 244, 248),
        frame_mid=(148, 160, 172),
        frame_lo=(48, 54, 62),
        trim_color=(255, 132, 62),
        rivet_hi=(255, 224, 176),
        rivet_lo=(168, 84, 34),
        glyph_top=(255, 236, 178),
        glyph_mid=(255, 142, 62),
        glyph_bot=(206, 76, 26),
        glyph_outline=(22, 14, 10),
        glyph_glow=(255, 123, 58),
    ),
    "forge-anvil": ThemeSpec(
        folder="forge",
        prefix="forge-anvil",
        shape="chamfer",
        texture="basalt",
        font_style="slab",
        bg_center=(66, 38, 28),
        bg_edge=(24, 14, 12),
        frame_hi=(255, 212, 126),
        frame_mid=(214, 122, 48),
        frame_lo=(84, 36, 18),
        trim_color=(255, 106, 58),
        rivet_hi=(255, 226, 152),
        rivet_lo=(158, 74, 26),
        glyph_top=(255, 246, 194),
        glyph_mid=(255, 174, 68),
        glyph_bot=(218, 88, 34),
        glyph_outline=(26, 10, 8),
        glyph_glow=(255, 174, 68),
    ),
    "gummy-drops": ThemeSpec(
        folder="gummy",
        prefix="gummy-drops",
        shape="cartouche",
        texture="candy",
        font_style="sans",
        bg_center=(94, 42, 114),
        bg_edge=(38, 16, 52),
        frame_hi=(255, 196, 238),
        frame_mid=(242, 102, 194),
        frame_lo=(114, 28, 92),
        trim_color=(104, 234, 255),
        rivet_hi=(204, 252, 255),
        rivet_lo=(56, 168, 206),
        glyph_top=(255, 255, 255),
        glyph_mid=(255, 214, 242),
        glyph_bot=(255, 134, 208),
        glyph_outline=(48, 12, 54),
        glyph_glow=(255, 102, 196),
    ),
}

# Subtle rank hierarchy modulation so 10/J/Q/K/A feel distinct inside the same slot
RANK_ACCENT_MIX: Dict[str, Tuple[RGB, float]] = {
    "A": ((255, 242, 186), 0.16),
    "K": ((255, 222, 148), 0.10),
    "Q": ((196, 234, 255), 0.10),
    "J": ((222, 208, 255), 0.08),
    "10": ((255, 208, 218), 0.06),
}

FONT_CANDIDATES: Dict[str, Sequence[str]] = {
    "display": (
        "/usr/share/fonts/opentype/urw-base35/P052-Bold.otf",
        "/usr/share/fonts/opentype/urw-base35/C059-Bold.otf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSerif-Bold.ttf",
        "/usr/share/fonts/truetype/liberation/LiberationSerif-Bold.ttf",
    ),
    "serif": (
        "/usr/share/fonts/opentype/urw-base35/C059-Bold.otf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSerif-Bold.ttf",
        "/usr/share/fonts/truetype/liberation/LiberationSerif-Bold.ttf",
    ),
    "slab": (
        "/usr/share/fonts/truetype/dejavu/DejaVuSerif-Bold.ttf",
        "/usr/share/fonts/opentype/urw-base35/C059-Bold.otf",
        "/usr/share/fonts/truetype/liberation/LiberationSerif-Bold.ttf",
    ),
    "sans": (
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
        "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
        "/usr/share/fonts/opentype/urw-base35/NimbusSans-Bold.otf",
    ),
}


def resolve_font(style: str, size: int) -> ImageFont.FreeTypeFont:
    for path in FONT_CANDIDATES.get(style, FONT_CANDIDATES["serif"]):
        if os.path.exists(path):
            return ImageFont.truetype(path, size=size)
    raise RuntimeError(f"No bold TrueType/OpenType font found for style={style}")


def blend_rgb(a: RGB, b: RGB, t: float) -> RGB:
    return (
        int(round(a[0] * (1.0 - t) + b[0] * t)),
        int(round(a[1] * (1.0 - t) + b[1] * t)),
        int(round(a[2] * (1.0 - t) + b[2] * t)),
    )


def parse_referenced_royals() -> List[Tuple[str, str, Path]]:
    """Extract every unique (directory, prefix, path) referenced in slotTemplates.ts."""
    src = TEMPLATES_TS.read_text(encoding="utf-8")
    # Match directory: '...' and prefix: '...' pairs in TemplateConfig entries
    pairs = re.findall(
        r"directory:\s*'([^']+)'\s*,\s*\n\s*prefix:\s*'([^']+)'",
        src,
        flags=re.MULTILINE,
    )
    if not pairs:
        raise RuntimeError(f"Could not parse slot directories/prefixes from {TEMPLATES_TS}")

    seen = set()
    result: List[Tuple[str, str, Path]] = []
    for folder, prefix in pairs:
        if (folder, prefix) in seen:
            continue
        seen.add((folder, prefix))
        for rank in RANKS:
            p = SLOTS_DIR / folder / f"slot-rank-{prefix}-{rank}.webp"
            result.append((folder, prefix, p))
    return result


def measure_sprite(path: Path) -> Tuple[int, int, int, int, float, float, float]:
    """Return (w, h, bbox_w, bbox_h, ar, bbox_fill, px_fill)."""
    im = Image.open(path).convert("RGBA")
    w, h = im.size
    alpha = np.array(im.getchannel("A"), dtype=np.uint8)
    mask = alpha > 12
    ys, xs = np.nonzero(mask)
    if len(xs) == 0:
        return w, h, 0, 0, 0.0, 0.0, 0.0
    bw = int(xs.max() - xs.min() + 1)
    bh = int(ys.max() - ys.min() + 1)
    ar = bw / bh if bh > 0 else 0.0
    bbox_fill = (bw * bh) / float(w * h)
    px_fill = float(mask.sum()) / float(w * h)
    return w, h, bw, bh, ar, bbox_fill, px_fill


def compute_plaque_sdf(shape: str, size: int) -> np.ndarray:
    """
    Signed distance field (negative inside, positive outside) centered on size x size.
    Calibrated so plaque spans ~[18, size-18] (i.e. ~604x604 on 640 -> ~302x302 on 320),
    guaranteeing ar ~ 1.00, bbox_fill ~ 0.87-0.89, and opaque px_fill >= 0.81.
    """
    coords = np.linspace(-1.0, 1.0, size, dtype=np.float32)
    xx, yy = np.meshgrid(coords, coords)
    ax = np.abs(xx)
    ay = np.abs(yy)

    # Half-extent in normalized [-1, 1] space: 0.935 -> 93.5% width/height (~299px of 320px)
    h = 0.932

    if shape == "chamfer":
        # Octagonal chamfered medallion (box intersected with 45-deg diamond)
        r_round = 0.06
        d_box = np.hypot(np.maximum(ax - (h - r_round), 0.0), np.maximum(ay - (h - r_round), 0.0)) + np.minimum(
            np.maximum(ax - (h - r_round), ay - (h - r_round)), 0.0
        ) - r_round
        # Chamfer cuts corners cleanly
        d_oct = (ax + ay - (h * 1.72)) * 0.70710678
        sdf = np.maximum(d_box, d_oct)
    elif shape == "synth":
        # Tech-beveled hexagon/octagon synth plaque
        d_box = np.maximum(ax - h, ay - h)
        d_oct = (ax * 0.84 + ay * 0.84 - (h * 1.44)) * 0.70710678
        # Slight horizontal pinch at top/bottom for dynamic synth crest
        sdf = np.maximum(d_box, d_oct)
    elif shape == "shrine":
        # Gently arched top/bottom shrine plaque with soft corners
        curve = 0.022 * np.cos(xx * math.pi * 0.5)
        r_round = 0.14
        qx = ax - (h - r_round)
        qy = (ay - curve) - (h - 0.015 - r_round)
        sdf = np.hypot(np.maximum(qx, 0.0), np.maximum(qy, 0.0)) + np.minimum(np.maximum(qx, qy), 0.0) - r_round
    elif shape == "cartouche":
        # Ornate superellipse / rounded cartouche crest (p = 5.5 gives chunky royal corners)
        p = 5.2
        norm_p = (np.power(ax / h, p) + np.power(ay / h, p)) ** (1.0 / p)
        sdf = (norm_p - 1.0) * h
    else:
        # "shield": Chunky rounded crest with subtle notched waist and proud shoulders
        r_round = 0.16
        # Slight lower taper for subtle shield feel while preserving ar ~ 1.0
        taper = np.where(yy > 0.25, 0.035 * ((yy - 0.25) / 0.75) ** 2, 0.0)
        qx = (ax + taper) - (h - r_round)
        qy = ay - (h - r_round)
        sdf = np.hypot(np.maximum(qx, 0.0), np.maximum(qy, 0.0)) + np.minimum(np.maximum(qx, qy), 0.0) - r_round

    return sdf * (size * 0.5)  # convert to pixel distance


def build_surface_texture(texture: str, size: int) -> np.ndarray:
    """Return a deterministic [-1, 1] float32 texture relief map."""
    coords = np.linspace(-1.0, 1.0, size, dtype=np.float32)
    xx, yy = np.meshgrid(coords, coords)

    if texture == "wood":
        # Subtle horizontal/curved wood grain planks
        grain = np.sin(yy * 52.0 + np.sin(xx * 6.5) * 1.4) * 0.55
        grain += np.sin(yy * 130.0 + xx * 4.0) * 0.25
        grain += np.cos(xx * 18.0 + yy * 3.0) * 0.15
        return np.clip(grain, -1.0, 1.0)
    if texture == "lacquer":
        # Fine diagonal brushed silk/lacquer sheen + faint diamond weave
        sheen = np.sin((xx + yy) * 44.0) * 0.22 + np.sin((xx - yy) * 44.0) * 0.18
        sheen += np.cos(yy * 16.0) * 0.20
        return np.clip(sheen, -1.0, 1.0)
    if texture == "synth":
        # High-tech subtle diagonal equalizer / carbon grid
        gx = np.sin(xx * 64.0)
        gy = np.sin(yy * 64.0)
        grid = (gx * gy) * 0.35 + np.sin((xx - yy) * 28.0) * 0.25
        return np.clip(grid, -1.0, 1.0)
    if texture == "marble":
        # Flowing diagonal stone veins
        vein = np.sin(xx * 11.0 + yy * 14.0 + np.sin(xx * 5.0 - yy * 7.0) * 2.2)
        vein2 = np.sin(xx * 23.0 - yy * 19.0 + np.cos(yy * 9.0) * 1.6) * 0.45
        return np.clip(vein * 0.55 + vein2 * 0.35, -1.0, 1.0)
    if texture == "sandstone":
        # Layered horizontal carved sandstone bands + micro-grain
        strata = np.sin(yy * 38.0 + np.sin(xx * 8.0) * 0.8) * 0.45
        speck = np.sin(xx * 97.0) * np.cos(yy * 89.0) * 0.30
        return np.clip(strata + speck, -1.0, 1.0)
    if texture == "basalt":
        # Forged volcanic stone / ember crack texture
        c1 = np.abs(np.sin(xx * 12.0 + yy * 9.0 + np.sin(yy * 11.0) * 1.5))
        c2 = np.abs(np.cos(xx * 17.0 - yy * 15.0 + np.cos(xx * 9.0) * 1.2))
        cracks = 1.0 - np.minimum(c1, c2) * 2.0
        return np.clip(cracks * 0.6, -1.0, 1.0)
    if texture == "candy":
        # Glossy confectionery swirl & specular pillow highlight
        r = np.hypot(xx, yy)
        ang = np.arctan2(yy, xx)
        swirl = np.sin(r * 16.0 + ang * 4.0) * 0.25 + np.cos((xx + yy) * 8.0) * 0.25
        return np.clip(swirl, -1.0, 1.0)
    # "metal": brushed metallic horizontal sheen
    brushed = np.sin(yy * 160.0) * 0.28 + np.sin((xx * 0.6 + yy * 0.8) * 10.0) * 0.42
    return np.clip(brushed, -1.0, 1.0)


def render_medallion(spec: ThemeSpec, rank: str) -> Image.Image:
    size = SS_SIZE
    sdf = compute_plaque_sdf(spec.shape, size)

    # Surface normals from SDF gradient for realistic 3D bevel shading
    gy, gx = np.gradient(sdf)
    gnorm = np.hypot(gx, gy) + 1e-6
    nx = gx / gnorm
    ny = gy / gnorm

    coords = np.linspace(-1.0, 1.0, size, dtype=np.float32)
    xx, yy = np.meshgrid(coords, coords)
    rad = np.clip(np.hypot(xx, yy * 0.96), 0.0, 1.4)

    # Key light from top-left (-0.65, -0.76), rim fill from bottom-right
    light_dot = (-0.65 * nx - 0.76 * ny)
    rim_dot = (0.55 * nx + 0.83 * ny)

    # Frame & bevel bands in pixel SDF space (negative = inside)
    #   sdf <= 0: inside outer contour
    #   -4..0: crisp dark outer outline
    #   -34..-4: thick 3D metallic outer bevel frame
    #   -40..-34: recessed inner shadow groove
    #   -48..-40: inner filigree / neon trim rail
    #   < -48: recessed themed interior face
    outer_alpha = np.clip((-sdf + 1.5) / 3.0, 0.0, 1.0)

    rgb = np.zeros((size, size, 3), dtype=np.float32)

    # 1. Interior face with rich radial shading + procedural texture + top specular arc
    tex = build_surface_texture(spec.texture, size)
    bg_c = np.array(spec.bg_center, dtype=np.float32)
    bg_e = np.array(spec.bg_edge, dtype=np.float32)
    t_rad = np.clip(rad * 0.92, 0.0, 1.0)[..., None]
    face_rgb = bg_c * (1.0 - t_rad) + bg_e * t_rad

    # Modulate interior subtly by rank prestige accent
    rank_tint, rank_mix = RANK_ACCENT_MIX[rank]
    face_rgb = face_rgb * (1.0 - rank_mix * 0.35) + np.array(rank_tint, dtype=np.float32) * (rank_mix * 0.35)

    # Apply procedural texture relief
    tex_amp = 14.0 if spec.texture in ("wood", "marble", "sandstone", "basalt") else 10.0
    face_rgb = np.clip(face_rgb + tex[..., None] * tex_amp, 0.0, 255.0)

    # Subtle glossy upper hemisphere sheen inside the plaque
    upper_sheen = np.exp(-(((xx + 0.12) ** 2) / 0.55 + ((yy + 0.52) ** 2) / 0.16)) * 0.24
    face_rgb = np.clip(face_rgb + upper_sheen[..., None] * 255.0, 0.0, 255.0)

    # Inner vignette darkening right near the recessed groove (-74..-46)
    inner_ao = np.clip((-sdf - 46.0) / 32.0, 0.0, 1.0)
    face_rgb *= (0.62 + 0.38 * inner_ao)[..., None]

    # 2. Inner filigree / neon accent rail (-47..-40)
    trim = np.array(spec.trim_color, dtype=np.float32)
    trim_mask = np.clip(1.0 - np.abs(sdf + 43.5) / 3.8, 0.0, 1.0)
    trim_sheen = (0.78 + 0.32 * np.clip(light_dot, -0.5, 1.0))[..., None]
    trim_rgb = np.clip(trim * trim_sheen, 0.0, 255.0)

    # 3. Recessed groove (-40..-33)
    groove_mask = np.clip(1.0 - np.abs(sdf + 36.5) / 3.8, 0.0, 1.0)
    groove_rgb = np.array(spec.frame_lo, dtype=np.float32) * 0.32

    # 4. Thick 3D beveled metallic outer frame (-34..-3)
    f_hi = np.array(spec.frame_hi, dtype=np.float32)
    f_mid = np.array(spec.frame_mid, dtype=np.float32)
    f_lo = np.array(spec.frame_lo, dtype=np.float32)

    # Cross-section profile across frame width (-34..-3): ridge at -16
    frame_pos = np.clip((-sdf - 3.0) / 31.0, 0.0, 1.0)
    ridge = 1.0 - np.abs(frame_pos - 0.44) * 2.1
    ridge = np.clip(ridge, 0.0, 1.0)

    # Directional metallic shading + diagonal brushed highlight bands
    diag_band = 0.5 + 0.5 * np.sin((xx * 1.15 - yy * 1.05) * 3.8)
    metal_luma = np.clip(0.50 + 0.42 * light_dot + 0.16 * rim_dot + 0.22 * ridge + 0.14 * diag_band, 0.0, 1.0)

    frame_rgb = np.where(
        metal_luma[..., None] >= 0.5,
        f_mid * (2.0 - 2.0 * metal_luma[..., None]) + f_hi * (2.0 * metal_luma[..., None] - 1.0),
        f_lo * (1.0 - 2.0 * metal_luma[..., None]) + f_mid * (2.0 * metal_luma[..., None]),
    )
    # Sharp specular highlight right along the outer bevel crest (-18..-12)
    crest_spec = np.exp(-((sdf + 15.0) ** 2) / 14.0) * np.clip(light_dot + 0.25, 0.0, 1.0)
    frame_rgb = np.clip(frame_rgb + crest_spec[..., None] * 110.0, 0.0, 255.0)

    # 5. Crisp dark outer border (-4..0)
    outer_rim_mask = np.clip((sdf + 4.5) / 3.5, 0.0, 1.0)
    outer_rim_rgb = f_lo * 0.24

    # Composite plaque layers cleanly from inside out
    in_frame = np.clip((sdf + 34.5) / 2.0, 0.0, 1.0)[..., None]
    rgb = face_rgb * (1.0 - trim_mask[..., None]) + trim_rgb * trim_mask[..., None]
    rgb = rgb * (1.0 - groove_mask[..., None]) + groove_rgb * groove_mask[..., None]
    rgb = rgb * (1.0 - in_frame) + frame_rgb * in_frame
    rgb = rgb * (1.0 - outer_rim_mask[..., None]) + outer_rim_rgb * outer_rim_mask[..., None]

    # Subtle colored aura bleed along the trim inside the plaque
    inner_glow = np.exp(-((sdf + 48.0) ** 2) / 260.0) * (sdf < -44.0) * 0.24
    rgb = np.clip(rgb + inner_glow[..., None] * trim, 0.0, 255.0)

    rgba = np.zeros((size, size, 4), dtype=np.uint8)
    rgba[..., :3] = np.clip(rgb, 0.0, 255.0).astype(np.uint8)
    rgba[..., 3] = np.clip(outer_alpha * 255.0, 0.0, 255.0).astype(np.uint8)
    base = Image.fromarray(rgba, mode="RGBA")

    # 6. Draw ornate corner rivets / filigree finials & top/bottom crown accents
    draw = ImageDraw.Draw(base, "RGBA")
    _draw_ornaments(draw, spec, rank, size)

    # 7. Render bold 3D metallic beveled rank glyph ("10", "J", "Q", "K", "A")
    glyph_layer = _render_beveled_glyph(spec, rank, size)
    base.alpha_composite(glyph_layer)

    # Downsample cleanly 2x -> 320x320 via Lanczos
    out = base.resize((OUT_SIZE, OUT_SIZE), Image.Resampling.LANCZOS)
    return out


def _draw_rivet(draw: ImageDraw.ImageDraw, cx: float, cy: float, r: float, hi: RGB, lo: RGB, outline: RGB) -> None:
    # Dark socket shadow
    draw.ellipse((cx - r - 3, cy - r - 2, cx + r + 3, cy + r + 4), fill=(*outline, 195))
    # Metallic dome base
    draw.ellipse((cx - r, cy - r, cx + r, cy + r), fill=(*lo, 255))
    # Mid highlight ring
    draw.ellipse((cx - r * 0.84, cy - r * 0.84, cx + r * 0.72, cy + r * 0.72), fill=(*hi, 255))
    # Specular glint dot
    draw.ellipse(
        (cx - r * 0.46, cy - r * 0.48, cx - r * 0.04, cy - r * 0.06),
        fill=(255, 255, 255, 235),
    )


def _draw_diamond(draw: ImageDraw.ImageDraw, cx: float, cy: float, rx: float, ry: float, hi: RGB, lo: RGB, outline: RGB) -> None:
    pts_outer = [(cx, cy - ry - 3), (cx + rx + 3, cy), (cx, cy + ry + 3), (cx - rx - 3, cy)]
    draw.polygon(pts_outer, fill=(*outline, 200))
    pts = [(cx, cy - ry), (cx + rx, cy), (cx, cy + ry), (cx - rx, cy)]
    draw.polygon(pts, fill=(*lo, 255))
    # Upper-left facet highlight
    pts_hi = [(cx, cy - ry), (cx + rx * 0.15, cy - ry * 0.1), (cx - rx, cy)]
    draw.polygon(pts_hi, fill=(*hi, 255))
    # Upper-right facet mid
    mid = blend_rgb(hi, lo, 0.35)
    pts_mid = [(cx, cy - ry), (cx + rx, cy), (cx, cy)]
    draw.polygon(pts_mid, fill=(*mid, 255))


def _draw_ornaments(draw: ImageDraw.ImageDraw, spec: ThemeSpec, rank: str, size: int) -> None:
    # Corner rivets / ornaments positioned cleanly on the metallic frame corners
    if spec.shape in ("chamfer", "synth"):
        inset = 94
    elif spec.shape == "cartouche":
        inset = 96
    else:
        inset = 84

    corners = [
        (inset, inset),
        (size - inset, inset),
        (inset, size - inset),
        (size - inset, size - inset),
    ]

    for cx, cy in corners:
        if spec.shape in ("cartouche", "shrine"):
            _draw_diamond(draw, cx, cy, 15, 15, spec.rivet_hi, spec.rivet_lo, spec.glyph_outline)
        else:
            _draw_rivet(draw, cx, cy, 14, spec.rivet_hi, spec.rivet_lo, spec.glyph_outline)

    # Top and bottom center crest finials (scaled subtly by rank prestige)
    cx = size * 0.5
    top_y = 44
    bot_y = size - 44

    if rank == "A":
        # Royal crown diamond + flanking studs
        _draw_diamond(draw, cx, top_y, 24, 15, spec.frame_hi, spec.trim_color, spec.glyph_outline)
        _draw_rivet(draw, cx - 38, top_y + 2, 7.5, spec.rivet_hi, spec.rivet_lo, spec.glyph_outline)
        _draw_rivet(draw, cx + 38, top_y + 2, 7.5, spec.rivet_hi, spec.rivet_lo, spec.glyph_outline)
        _draw_diamond(draw, cx, bot_y, 18, 11, spec.frame_hi, spec.trim_color, spec.glyph_outline)
    elif rank in ("K", "Q"):
        _draw_diamond(draw, cx, top_y, 20, 13, spec.rivet_hi, spec.rivet_lo, spec.glyph_outline)
        _draw_diamond(draw, cx, bot_y, 16, 10, spec.rivet_hi, spec.rivet_lo, spec.glyph_outline)
    else:
        _draw_rivet(draw, cx, top_y, 11, spec.rivet_hi, spec.rivet_lo, spec.glyph_outline)
        _draw_rivet(draw, cx, bot_y, 10, spec.rivet_hi, spec.rivet_lo, spec.glyph_outline)

    # Subtle mid-side metallic clasps on left/right frame edges
    _draw_diamond(draw, 44, size * 0.5, 11, 18, spec.frame_hi, spec.frame_lo, spec.glyph_outline)
    _draw_diamond(draw, size - 44, size * 0.5, 11, 18, spec.frame_hi, spec.frame_lo, spec.glyph_outline)


def _render_beveled_glyph(spec: ThemeSpec, rank: str, size: int) -> Image.Image:
    """Render bold, 3D metallic/neon beveled rank typography centered optically inside the plaque."""
    # Choose font size tuned per rank ("10" is 2 characters so scale cleanly to fit with generous margin)
    if rank == "10":
        font_size = 278 if spec.font_style == "sans" else 286
    elif rank == "Q":
        font_size = 330 if spec.font_style == "sans" else 340
    else:
        font_size = 352 if spec.font_style == "sans" else 366

    font = resolve_font(spec.font_style, font_size)

    # Render clean binary/AA mask of the glyph (for "10", tighten kerning slightly for punchy casino feel)
    mask_img = Image.new("L", (size, size), 0)
    mdraw = ImageDraw.Draw(mask_img)

    if rank == "10":
        b1 = font.getbbox("1")
        b0 = font.getbbox("0")
        w1 = b1[2] - b1[0]
        w0 = b0[2] - b0[0]
        h_max = max(b1[3] - b1[1], b0[3] - b0[1])
        kern = -14 if spec.font_style != "sans" else -8
        total_w = w1 + kern + w0
        start_x = (size - total_w) * 0.5
        base_y = (size - h_max) * 0.5
        mdraw.text((start_x - b1[0], base_y - b1[1] - 4), "1", font=font, fill=255)
        mdraw.text((start_x + w1 + kern - b0[0], base_y - b0[1] - 4), "0", font=font, fill=255)
    else:
        bb = font.getbbox(rank)
        tw = bb[2] - bb[0]
        th = bb[3] - bb[1]
        # Slight upward optical lift (-6px) keeps Q tail & serif bases centered visually
        ox = (size - tw) * 0.5 - bb[0]
        oy = (size - th) * 0.5 - bb[1] - 5
        mdraw.text((ox, oy), rank, font=font, fill=255)

    # Safety fit: if glyph ever exceeds inner safe box (416x396), scale down cleanly
    g_bbox = mask_img.getbbox()
    if g_bbox:
        gw = g_bbox[2] - g_bbox[0]
        gh = g_bbox[3] - g_bbox[1]
        max_w, max_h = 412, 388
        if gw > max_w or gh > max_h:
            scale = min(max_w / gw, max_h / gh)
            cropped = mask_img.crop(g_bbox)
            nw = max(1, int(round(gw * scale)))
            nh = max(1, int(round(gh * scale)))
            cropped = cropped.resize((nw, nh), Image.Resampling.LANCZOS)
            mask_img = Image.new("L", (size, size), 0)
            mask_img.paste(cropped, ((size - nw) // 2, (size - nh) // 2 - 4))
            g_bbox = mask_img.getbbox()

    # Build layered glyph composition:
    # A. Soft themed outer glow behind glyph
    layer = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    glow_mask = mask_img.filter(ImageFilter.GaussianBlur(radius=16))
    glow_arr = np.array(glow_mask, dtype=np.float32) / 255.0
    glow_rgba = np.zeros((size, size, 4), dtype=np.uint8)
    glow_rgba[..., 0] = spec.glyph_glow[0]
    glow_rgba[..., 1] = spec.glyph_glow[1]
    glow_rgba[..., 2] = spec.glyph_glow[2]
    glow_rgba[..., 3] = np.clip(glow_arr * 145.0, 0, 255).astype(np.uint8)
    layer.alpha_composite(Image.fromarray(glow_rgba, mode="RGBA"))

    # B. Grounded 3D extrusion & drop shadow (offset +5, +11)
    shadow_src = mask_img.filter(ImageFilter.MaxFilter(size=13))
    shadow_blur = shadow_src.filter(ImageFilter.GaussianBlur(radius=7))
    shadow_shifted = Image.new("L", (size, size), 0)
    shadow_shifted.paste(shadow_blur, (5, 11))
    s_arr = np.array(shadow_shifted, dtype=np.float32) / 255.0
    s_rgba = np.zeros((size, size, 4), dtype=np.uint8)
    s_rgba[..., 0] = spec.glyph_outline[0]
    s_rgba[..., 1] = spec.glyph_outline[1]
    s_rgba[..., 2] = spec.glyph_outline[2]
    s_rgba[..., 3] = np.clip(s_arr * 225.0, 0, 255).astype(np.uint8)
    layer.alpha_composite(Image.fromarray(s_rgba, mode="RGBA"))

    # C. Thick crisp dark outline stroke around glyph
    stroke_mask = mask_img.filter(ImageFilter.MaxFilter(size=17)).filter(ImageFilter.GaussianBlur(radius=1.0))
    st_arr = np.array(stroke_mask, dtype=np.float32) / 255.0
    st_rgba = np.zeros((size, size, 4), dtype=np.uint8)
    st_rgba[..., 0] = spec.glyph_outline[0]
    st_rgba[..., 1] = spec.glyph_outline[1]
    st_rgba[..., 2] = spec.glyph_outline[2]
    st_rgba[..., 3] = np.clip(st_arr * 255.0, 0, 255).astype(np.uint8)
    layer.alpha_composite(Image.fromarray(st_rgba, mode="RGBA"))

    # D. Metallic 3D beveled glyph fill with vertical gradient + inner bevel rim + specular gleam
    m_arr = np.array(mask_img, dtype=np.float32) / 255.0
    y0, y1 = (g_bbox[1], g_bbox[3]) if g_bbox else (120, 520)
    yy_idx = np.arange(size, dtype=np.float32)[:, None]
    t_v = np.clip((yy_idx - y0) / max(1.0, float(y1 - y0)), 0.0, 1.0)
    t_v = np.broadcast_to(t_v, (size, size))

    # Subtle rank accent tint on top of glyph
    rank_tint, rank_mix = RANK_ACCENT_MIX[rank]
    g_top = np.array(blend_rgb(spec.glyph_top, rank_tint, rank_mix * 0.5), dtype=np.float32)
    g_mid = np.array(blend_rgb(spec.glyph_mid, rank_tint, rank_mix * 0.35), dtype=np.float32)
    g_bot = np.array(spec.glyph_bot, dtype=np.float32)

    # 3-stop rich metallic vertical gradient (top -> mid at 0.48 -> bot)
    glyph_rgb = np.where(
        t_v[..., None] < 0.48,
        g_top * (1.0 - t_v[..., None] / 0.48) + g_mid * (t_v[..., None] / 0.48),
        g_mid * (1.0 - (t_v[..., None] - 0.48) / 0.52) + g_bot * ((t_v[..., None] - 0.48) / 0.52),
    )

    # Crisp metallic horizon reflection band around 36% height
    gleam = np.exp(-((t_v - 0.34) ** 2) / 0.008) * 0.32
    glyph_rgb = np.clip(glyph_rgb + gleam[..., None] * 255.0, 0.0, 255.0)

    # Inner bevel via shifted blurred mask difference (top-left bright rim, bottom-right dark rim)
    blurred_m = np.array(mask_img.filter(ImageFilter.GaussianBlur(radius=5)), dtype=np.float32) / 255.0
    m_tl = np.roll(np.roll(blurred_m, 4, axis=0), 4, axis=1)
    m_br = np.roll(np.roll(blurred_m, -4, axis=0), -4, axis=1)
    bevel_hi = np.clip(m_arr - m_tl, 0.0, 1.0)
    bevel_lo = np.clip(m_arr - m_br, 0.0, 1.0)

    glyph_rgb = np.clip(glyph_rgb + bevel_hi[..., None] * 140.0 - bevel_lo[..., None] * 85.0, 0.0, 255.0)

    g_rgba = np.zeros((size, size, 4), dtype=np.uint8)
    g_rgba[..., :3] = glyph_rgb.astype(np.uint8)
    g_rgba[..., 3] = np.clip(m_arr * 255.0, 0, 255).astype(np.uint8)
    layer.alpha_composite(Image.fromarray(g_rgba, mode="RGBA"))

    return layer


def main() -> int:
    referenced = parse_referenced_royals()
    print(f"Discovered {len(referenced)} referenced individual royal sprites across {len({f for f, _, _ in referenced})} folders.")

    missing_specs = sorted({prefix for _, prefix, _ in referenced if prefix not in THEME_SPECS})
    if missing_specs:
        print(f"ERROR: Missing ThemeSpec entries for prefixes: {missing_specs}", file=sys.stderr)
        return 1

    before_stats = []
    after_stats = []
    failures = []

    for folder, prefix, path in referenced:
        rank = path.stem.rsplit("-", 1)[-1]
        if rank not in RANKS:
            print(f"Skipping non-rank file: {path}")
            continue

        b_stat = measure_sprite(path) if path.exists() else (0, 0, 0, 0, 0.0, 0.0, 0.0)
        before_stats.append((folder, prefix, rank, b_stat))

        spec = THEME_SPECS[prefix]
        img = render_medallion(spec, rank)
        path.parent.mkdir(parents=True, exist_ok=True)
        img.save(path, format="WEBP", quality=92, method=6)

        a_stat = measure_sprite(path)
        after_stats.append((folder, prefix, rank, a_stat))

        w, h, bw, bh, ar, bfill, pfill = a_stat
        if w != OUT_SIZE or h != OUT_SIZE or not (0.85 <= ar <= 1.15) or bfill < 0.78 or pfill < 0.78:
            failures.append((str(path.relative_to(REPO_ROOT)), a_stat))

    # Print per-slot before -> after summary table
    print("\n=== Re-Forge Summary (Before -> After per Slot Prefix) ===")
    print(f"{'Folder/Prefix':34s} | {'Before AR':11s} | {'Before Fill':11s} | {'After Size':10s} | {'After AR':9s} | {'BBox Fill':9s} | {'Px Fill':8s}")
    print("-" * 108)

    by_prefix_before: Dict[str, List[Tuple[int, int, int, int, float, float, float]]] = {}
    by_prefix_after: Dict[str, List[Tuple[int, int, int, int, float, float, float]]] = {}
    for folder, prefix, _, st in before_stats:
        by_prefix_before.setdefault(f"{folder}/{prefix}", []).append(st)
    for folder, prefix, _, st in after_stats:
        by_prefix_after.setdefault(f"{folder}/{prefix}", []).append(st)

    for key in sorted(by_prefix_after.keys()):
        bs = by_prefix_before[key]
        as_ = by_prefix_after[key]
        b_ar_min, b_ar_max = min(s[4] for s in bs), max(s[4] for s in bs)
        b_bf_min, b_bf_max = min(s[5] for s in bs), max(s[5] for s in bs)
        a_ar_min, a_ar_max = min(s[4] for s in as_), max(s[4] for s in as_)
        a_bf_min = min(s[5] for s in as_)
        a_pf_min = min(s[6] for s in as_)
        a_w, a_h = as_[0][0], as_[0][1]
        print(
            f"{key:34s} | {b_ar_min:.2f}..{b_ar_max:.2f}  | {b_bf_min:.2f}..{b_bf_max:.2f}  | "
            f"{a_w}x{a_h:3d}   | {a_ar_min:.2f}..{a_ar_max:.2f} | {a_bf_min:.3f}     | {a_pf_min:.3f}"
        )

    print(f"\nRe-forged total: {len(after_stats)} individual royal sprites (0 composite strips modified).")

    if failures:
        print("\nFAILED VERIFICATION:", file=sys.stderr)
        for rel, st in failures:
            print(f"  {rel}: {st}", file=sys.stderr)
        return 1

    print("ALL VERIFICATION CHECKS PASSED: every sprite is 320x320, AR in [0.85, 1.15], bbox_fill >= 0.78, px_fill >= 0.78.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
