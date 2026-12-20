"""Persistência de preferências e histórico via QStandardPaths (~/.config / %APPDATA%)."""

from __future__ import annotations

import json
import os
import sys
from dataclasses import asdict, dataclass, field
from datetime import datetime
from pathlib import Path

from . import APP_ID

MAX_RECENT_PROJECTS = 20
VALID_CONFLICT_POLICIES = ("ask", "overwrite", "rename")


@dataclass
class RecentProject:
    path: str
    last_exported_at: str = ""
    last_output_path: str = ""
    last_status: str = ""
    last_summary: str = ""


@dataclass
class AppSettings:
    projects_dir: str = ""
    same_folder_as_input: bool = True
    fixed_output_dir: str = ""
    conflict_policy: str = "ask"  # 'ask' | 'overwrite' | 'rename'
    validate_mode: bool = False
    verbose_mode: bool = False
    watch_enabled: bool = False
    custom_engine_path: str = ""
    recent_projects: list[RecentProject] = field(default_factory=list)


def resolve_config_dir(app_name: str = APP_ID) -> Path:
    """
    Resolve o diretório padrão de configuração do sistema usando QStandardPaths.
    - Linux: ~/.config/<app_name> (ou $XDG_CONFIG_HOME/<app_name>)
    - Windows: %APPDATA%/<app_name>
    """
    try:
        from PySide6.QtCore import QStandardPaths

        base = QStandardPaths.writableLocation(QStandardPaths.StandardLocation.AppConfigLocation)
        if base:
            base_path = Path(base)
            # Quando QCoreApplication ainda não tem applicationName definido, usa app_name explicitamente
            if base_path.name != app_name and base_path.name != "CPM Exporter":
                return base_path / app_name
            return base_path
    except Exception:
        pass

    if sys.platform == "win32":
        appdata = os.environ.get("APPDATA")
        if appdata:
            return Path(appdata) / app_name
        return Path.home() / "AppData" / "Roaming" / app_name

    xdg = os.environ.get("XDG_CONFIG_HOME")
    base_linux = Path(xdg) if xdg else (Path.home() / ".config")
    return base_linux / app_name


class AppConfigStore:
    """Gerencia leitura e gravação atômica de config.json no diretório padrão do SO."""

    def __init__(self, config_dir: Path | None = None) -> None:
        self.config_dir = config_dir or resolve_config_dir()
        self.config_file = self.config_dir / "config.json"

    def load(self) -> AppSettings:
        if not self.config_file.is_file():
            return AppSettings()
        try:
            raw = json.loads(self.config_file.read_text(encoding="utf-8"))
            if not isinstance(raw, dict):
                return AppSettings()
        except Exception:
            return AppSettings()

        recents: list[RecentProject] = []
        for item in raw.get("recent_projects") or []:
            if isinstance(item, dict) and item.get("path"):
                recents.append(
                    RecentProject(
                        path=str(item["path"]),
                        last_exported_at=str(item.get("last_exported_at") or ""),
                        last_output_path=str(item.get("last_output_path") or ""),
                        last_status=str(item.get("last_status") or ""),
                        last_summary=str(item.get("last_summary") or ""),
                    )
                )

        policy = raw.get("conflict_policy")
        if policy not in VALID_CONFLICT_POLICIES:
            if "auto_overwrite" in raw:
                policy = "overwrite" if bool(raw.get("auto_overwrite")) else "ask"
            else:
                policy = "ask"

        return AppSettings(
            projects_dir=str(raw.get("projects_dir") or ""),
            same_folder_as_input=bool(raw.get("same_folder_as_input", True)),
            fixed_output_dir=str(raw.get("fixed_output_dir") or ""),
            conflict_policy=policy,
            validate_mode=bool(raw.get("validate_mode", False)),
            verbose_mode=bool(raw.get("verbose_mode", False)),
            watch_enabled=bool(raw.get("watch_enabled", False)),
            custom_engine_path=str(raw.get("custom_engine_path") or ""),
            recent_projects=recents[:MAX_RECENT_PROJECTS],
        )

    def save(self, settings: AppSettings) -> None:
        self.config_dir.mkdir(parents=True, exist_ok=True)
        payload = asdict(settings)
        tmp_path = self.config_file.with_suffix(".json.tmp")
        tmp_path.write_text(json.dumps(payload, indent=2, ensure_ascii=False), encoding="utf-8")
        tmp_path.replace(self.config_file)

    def record_recent(
        self,
        settings: AppSettings,
        input_path: str | Path,
        output_path: str = "",
        status: str = "ok",
        summary: str = "",
    ) -> AppSettings:
        norm = str(Path(input_path))
        timestamp = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        filtered = [r for r in settings.recent_projects if r.path != norm]
        entry = RecentProject(
            path=norm,
            last_exported_at=timestamp,
            last_output_path=output_path,
            last_status=status,
            last_summary=summary,
        )
        settings.recent_projects = [entry, *filtered][:MAX_RECENT_PROJECTS]
        self.save(settings)
        return settings
