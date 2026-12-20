"""Prepara o diretório limpo de staging do Qt IFW sincronizando versão e TargetDir."""

from __future__ import annotations

import argparse
import json
import shutil
import sys
import xml.etree.ElementTree as ET
from pathlib import Path


def stage_installer_tree(
    root_dir: Path,
    payload_dir: Path | None,
    target_os: str,
    staging_dir: Path | None = None,
) -> Path:
    pkg_json = json.loads((root_dir / "package.json").read_text(encoding="utf-8"))
    version = str(pkg_json["version"])

    stage = staging_dir or (root_dir / "build" / "installer-staging")
    if stage.exists():
        shutil.rmtree(stage)
    (stage / "config").mkdir(parents=True, exist_ok=True)

    # 1. Copia config/ e ícones, sincronizando versão e TargetDir por sistema operacional
    src_cfg_dir = root_dir / "installer" / "config"
    for item in src_cfg_dir.iterdir():
        if item.is_file():
            shutil.copy2(item, stage / "config" / item.name)

    for icon_name in ("cpm_exporter.png", "cpm_exporter.ico"):
        icon_src = root_dir / "gui" / "assets" / icon_name
        if icon_src.is_file():
            shutil.copy2(icon_src, stage / "config" / icon_name)

    cfg_xml_path = stage / "config" / "config.xml"
    cfg_tree = ET.parse(cfg_xml_path)
    cfg_root = cfg_tree.getroot()
    ver_el = cfg_root.find("Version")
    if ver_el is not None:
        ver_el.text = version
    target_el = cfg_root.find("TargetDir")
    if target_el is not None:
        target_el.text = (
            "@HomeDir@/AppData/Local/CPMExporter"
            if target_os == "windows"
            else "@HomeDir@/Applications/CPMExporter"
        )
    cfg_tree.write(cfg_xml_path, encoding="utf-8", xml_declaration=True)

    # 2. Copia meta/ do pacote com.cpmexporter.app e sincroniza versão
    pkg_stage = stage / "packages" / "com.cpmexporter.app"
    meta_dst = pkg_stage / "meta"
    data_dst = pkg_stage / "data"
    shutil.copytree(root_dir / "installer" / "packages" / "com.cpmexporter.app" / "meta", meta_dst)
    data_dst.mkdir(parents=True, exist_ok=True)

    pkg_xml_path = meta_dst / "package.xml"
    pkg_tree = ET.parse(pkg_xml_path)
    pkg_root = pkg_tree.getroot()
    p_ver_el = pkg_root.find("Version")
    if p_ver_el is not None:
        p_ver_el.text = version
    pkg_tree.write(pkg_xml_path, encoding="utf-8", xml_declaration=True)

    # 3. Copia payload limpo (bundle PyInstaller + motor Node SEA) para data/
    if payload_dir is not None and payload_dir.is_dir():
        shutil.copytree(payload_dir, data_dst, dirs_exist_ok=True)
    png_icon = root_dir / "gui" / "assets" / "cpm_exporter.png"
    if png_icon.is_file():
        shutil.copy2(png_icon, data_dst / "cpm-exporter.png")

    return stage


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Prepara staging do Qt IFW.")
    parser.add_argument("--os", choices=("linux", "windows"), required=True)
    parser.add_argument("--payload", type=Path, default=None)
    parser.add_argument("--staging", type=Path, default=None)
    args = parser.parse_args(argv)

    root = Path(__file__).resolve().parents[1]
    stage = stage_installer_tree(root, args.payload, args.os, args.staging)
    print(f"Staging Qt IFW preparado em: {stage}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
