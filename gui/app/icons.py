"""Gerenciamento e geração de ícones vetoriais e raster (.svg -> .png / .ico) via Qt."""

from __future__ import annotations

import struct
from pathlib import Path

from PySide6.QtCore import QBuffer, QIODevice, QSize, Qt
from PySide6.QtGui import QIcon, QImage, QPainter
from PySide6.QtSvg import QSvgRenderer

from .engine import find_app_root


def get_assets_dir() -> Path:
    root = find_app_root()
    for cand in (root / "gui" / "assets", root / "assets"):
        if cand.is_dir():
            return cand
    return root / "gui" / "assets"


def load_app_icon() -> QIcon:
    """Carrega o ícone vetorial SVG ou fallback PNG com múltiplos tamanhos."""
    assets = get_assets_dir()
    svg_path = assets / "cpm_exporter.svg"
    if svg_path.is_file():
        icon = QIcon(str(svg_path))
        if not icon.isNull():
            return icon
    png_path = assets / "cpm_exporter.png"
    if png_path.is_file():
        return QIcon(str(png_path))
    return QIcon()


def render_svg_to_png_bytes(svg_path: Path, size: int) -> bytes:
    """Renderiza o SVG em PNG RGBA em memória sem dependências externas."""
    renderer = QSvgRenderer(str(svg_path))
    if not renderer.isValid():
        raise ValueError(f"SVG inválido: {svg_path}")
    img = QImage(QSize(size, size), QImage.Format.Format_RGBA8888)
    img.fill(Qt.GlobalColor.transparent)
    painter = QPainter(img)
    painter.setRenderHint(QPainter.RenderHint.Antialiasing, True)
    painter.setRenderHint(QPainter.RenderHint.SmoothPixmapTransform, True)
    renderer.render(painter)
    painter.end()

    buf = QBuffer()
    buf.open(QIODevice.OpenModeFlag.WriteOnly)
    img.save(buf, "PNG")
    return bytes(buf.data())


def build_ico_bytes(png_frames: list[tuple[int, bytes]]) -> bytes:
    """Empacota múltiplos frames PNG em um arquivo .ico padrão do Windows."""
    header = struct.pack("<HHH", 0, 1, len(png_frames))
    entries = bytearray()
    payload = bytearray()
    offset = 6 + 16 * len(png_frames)
    for size, png_data in png_frames:
        dim = 0 if size >= 256 else size
        entries.extend(
            struct.pack(
                "<BBBBHHII",
                dim,
                dim,
                0,
                0,
                1,
                32,
                len(png_data),
                offset,
            )
        )
        payload.extend(png_data)
        offset += len(png_data)
    return header + bytes(entries) + bytes(payload)


def ensure_raster_icons(assets_dir: Path | None = None) -> tuple[Path, Path]:
    """Gera `cpm_exporter.png` (256x256) e `cpm_exporter.ico` multi-resolução a partir do SVG."""
    assets = assets_dir or get_assets_dir()
    svg_path = assets / "cpm_exporter.svg"
    png_out = assets / "cpm_exporter.png"
    ico_out = assets / "cpm_exporter.ico"

    sizes = [16, 24, 32, 48, 64, 128, 256]
    frames = [(s, render_svg_to_png_bytes(svg_path, s)) for s in sizes]
    png_256 = frames[-1][1]
    png_out.write_bytes(png_256)
    ico_out.write_bytes(build_ico_bytes(frames))
    return png_out, ico_out
