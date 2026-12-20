"""Localização do motor Node.js/SEA, cálculo de caminhos e parsing de saída."""

from __future__ import annotations

import json
import os
import re
import shutil
import sys
from dataclasses import dataclass, field
from pathlib import Path, PurePath
from typing import Callable, Iterable

# Caracteres proibidos em nomes de arquivo no Windows/Linux e nomes reservados do Windows
_INVALID_FILENAME_CHARS_RE = re.compile(r'[<>:"/\\|?*\x00-\x1f]')
_WINDOWS_RESERVED_NAMES = {
    "CON", "PRN", "AUX", "NUL",
    *(f"COM{i}" for i in range(1, 10)),
    *(f"LPT{i}" for i in range(1, 10)),
}


@dataclass(frozen=True)
class EngineCommand:
    """Comando resolvido para executar o exportador CPM."""

    executable: Path
    base_args: list[str]
    mode: str  # 'bundled' | 'node_path' | 'custom'
    description: str

    def build_argv(self, cli_args: Iterable[str]) -> list[str]:
        return [*self.base_args, *cli_args]


@dataclass
class ExportStats:
    groups_total: int = 0
    cubes_total: int = 0
    textures_exported: int = 0
    animations_total: int = 0


@dataclass
class ExportResult:
    status: str  # 'ok' | 'error' | 'cancelled'
    input_path: str | None = None
    output_path: str | None = None
    validated_only: bool = False
    output_size_bytes: int = 0
    stats: ExportStats = field(default_factory=ExportStats)
    elapsed_ms: float = 0.0
    peak_rss_bytes: int = 0
    warnings: list[str] = field(default_factory=list)
    error: str | None = None


def find_app_root() -> Path:
    """Retorna a raiz dos recursos do aplicativo (compatível com PyInstaller e código-fonte)."""
    meipass = getattr(sys, "_MEIPASS", None)
    if meipass:
        return Path(meipass)
    if getattr(sys, "frozen", False):
        return Path(sys.executable).resolve().parent
    return Path(__file__).resolve().parents[2]


def _bundled_binary_candidates(app_root: Path, is_windows: bool) -> list[Path]:
    exe_name = "cpm-exporter.exe" if is_windows else "cpm-exporter"
    exe_dir = Path(sys.executable).resolve().parent if getattr(sys, "frozen", False) else app_root
    candidates = [
        app_root / exe_name,
        app_root / "bin" / exe_name,
        app_root / "engine" / exe_name,
        exe_dir / exe_name,
        exe_dir / "bin" / exe_name,
        exe_dir / "engine" / exe_name,
    ]
    # Remove duplicatas preservando a ordem
    seen: set[Path] = set()
    unique: list[Path] = []
    for c in candidates:
        if c not in seen:
            seen.add(c)
            unique.append(c)
    return unique


def _exportar_js_candidates(app_root: Path) -> list[Path]:
    exe_dir = Path(sys.executable).resolve().parent if getattr(sys, "frozen", False) else app_root
    return [
        app_root / "exportar.js",
        app_root / "engine" / "exportar.js",
        exe_dir / "exportar.js",
        exe_dir / "engine" / "exportar.js",
    ]


def _is_usable_executable(path: Path, is_windows: bool) -> bool:
    if not path.is_file():
        return False
    if is_windows:
        return True
    return os.access(path, os.X_OK)


def locate_engine(
    custom_path: str | None = None,
    app_root: Path | None = None,
    is_windows: bool | None = None,
    which_fn: Callable[[str], str | None] = shutil.which,
) -> EngineCommand:
    """
    Localiza o motor na ordem exigida:
      (a) Binário embarcado do exportador (cpm-exporter / cpm-exporter.exe)
      (b) `node` no PATH rodando `exportar.js`
      (c) Caminho customizado configurado nas preferências (executável do exportador ou binário `node`)
    """
    root = app_root or find_app_root()
    win = (sys.platform == "win32") if is_windows is None else is_windows

    # (a) Binário embarcado (ex.: gerado via Node SEA / empacotado no AppImage ou .exe)
    for cand in _bundled_binary_candidates(root, win):
        if _is_usable_executable(cand, win):
            return EngineCommand(
                executable=cand,
                base_args=[],
                mode="bundled",
                description=f"Motor embarcado ({cand.name})",
            )

    # Localiza exportar.js caso use Node.js externo
    exportar_js = next((p for p in _exportar_js_candidates(root) if p.is_file()), None)

    # (b) `node` no PATH rodando `exportar.js`
    node_name = "node.exe" if win else "node"
    node_in_path = which_fn(node_name) or which_fn("node")
    if node_in_path and exportar_js is not None:
        node_path = Path(node_in_path)
        return EngineCommand(
            executable=node_path,
            base_args=[str(exportar_js)],
            mode="node_path",
            description=f"Node.js no PATH ({node_path})",
        )

    # (c) Caminho customizado nas preferências
    if custom_path and str(custom_path).strip():
        custom = Path(str(custom_path).strip()).expanduser()
        if custom.is_file():
            lower_name = custom.name.lower()
            # Se apontou diretamente para um binário cpm-exporter*
            if "cpm-exporter" in lower_name or lower_name.startswith("bb2cpm"):
                return EngineCommand(
                    executable=custom,
                    base_args=[],
                    mode="custom",
                    description=f"Motor customizado ({custom})",
                )
            # Se apontou para um executável node customizado
            if exportar_js is None:
                raise FileNotFoundError(
                    f'Node.js configurado em "{custom}", mas "exportar.js" não foi encontrado em "{root}".'
                )
            return EngineCommand(
                executable=custom,
                base_args=[str(exportar_js)],
                mode="custom",
                description=f"Node.js customizado ({custom})",
            )
        raise FileNotFoundError(f'Caminho customizado do motor não encontrado: "{custom}".')

    if exportar_js is None:
        raise FileNotFoundError(
            f'Motor do exportador não encontrado: nem binário embarcado nem "exportar.js" em "{root}".'
        )
    raise FileNotFoundError(
        "Node.js não encontrado no PATH e nenhum binário embarcado/customizado foi localizado. "
        "Instale o Node.js 18+ ou configure o caminho nas preferências."
    )


def validate_and_normalize_output_name(raw_name: str) -> str:
    """
    Valida um nome de arquivo de saída para Linux e Windows e garante a extensão `.cpmproject`.
    Lança `ValueError` com mensagem clara caso contenha caracteres inválidos ou nome reservado.
    """
    cleaned = (raw_name or "").strip()
    if not cleaned:
        raise ValueError("O nome do arquivo de saída não pode estar vazio.")
    if cleaned in {".", ".."}:
        raise ValueError("Nome de arquivo inválido.")

    match = _INVALID_FILENAME_CHARS_RE.search(cleaned)
    if match:
        ch = match.group(0)
        printable = repr(ch) if ord(ch) < 32 else f'"{ch}"'
        raise ValueError(
            f"O nome contém caractere inválido para Linux/Windows: {printable}."
        )

    if cleaned.endswith(" ") or cleaned.endswith("."):
        raise ValueError("O nome do arquivo não pode terminar com espaço ou ponto final.")

    if cleaned.lower().endswith(".cpmproject"):
        stem = cleaned[:-len(".cpmproject")]
        normalized = f"{stem}.cpmproject"
    else:
        stem = cleaned
        normalized = f"{cleaned}.cpmproject"

    if not stem or stem.endswith(" ") or stem.endswith("."):
        raise ValueError("Nome base do arquivo inválido antes de '.cpmproject'.")

    if stem.upper() in _WINDOWS_RESERVED_NAMES:
        raise ValueError(f'"{stem}" é um nome reservado do Windows e não pode ser usado.')

    return normalized


def next_available_output_path(
    desired_path: Path | PurePath,
    exists_fn: Callable[[Path | PurePath], bool] | None = None,
    reserved: set[str] | None = None,
) -> Path | PurePath:
    """
    Retorna `desired_path` se estiver livre; caso contrário gera sufixo incremental
    (`modelo_1.cpmproject`, `modelo_2.cpmproject`...) sem sobrescrever existentes nem reservados.
    """
    check_exists = exists_fn or (lambda p: Path(p).exists())
    res_set = reserved or set()

    def is_taken(cand: Path | PurePath) -> bool:
        return str(cand) in res_set or check_exists(cand)

    if not is_taken(desired_path):
        return desired_path

    name = desired_path.name
    if name.lower().endswith(".cpmproject"):
        base_stem = name[:-len(".cpmproject")]
        ext = name[-len(".cpmproject"):]
    else:
        base_stem = desired_path.stem
        ext = desired_path.suffix or ".cpmproject"

    idx = 1
    while True:
        candidate = desired_path.parent / f"{base_stem}_{idx}{ext}"
        if not is_taken(candidate):
            return candidate
        idx += 1


def compute_output_path(
    input_file: str | Path,
    same_folder: bool = True,
    fixed_out_dir: str | Path | None = None,
    custom_name: str | None = None,
    path_cls: type[PurePath] | None = None,
) -> Path | PurePath:
    """
    Calcula o caminho de saída esperado espelhando exatamente `resolveOutputPath` de `exportar.js`.
    Aceita `path_cls` (ex.: `PurePosixPath` / `PureWindowsPath`) para testes multiplataforma.
    """
    cls = path_cls or Path
    in_p = input_file if isinstance(input_file, PurePath) else cls(str(input_file))
    base_name = in_p.stem

    if custom_name and str(custom_name).strip():
        out_name = validate_and_normalize_output_name(str(custom_name))
    else:
        out_name = f"{base_name}.cpmproject"

    if same_folder:
        target_dir = in_p.parent
    else:
        if not fixed_out_dir or not str(fixed_out_dir).strip():
            raise ValueError("Pasta de saída fixa não informada.")
        target_dir = cls(str(fixed_out_dir).strip())

    # Usa apenas o nome do arquivo dentro da pasta de destino (equivalente ao `-o <dir>` do CLI)
    final_name = cls(out_name).name
    return target_dir / final_name


def build_cli_args(
    input_file: str | Path,
    output_path: str | Path | None = None,
    validate: bool = False,
    verbose: bool = False,
    use_json: bool = True,
) -> list[str]:
    """Monta a lista de argumentos para o `exportar.js` / binário embarcado."""
    args = [str(input_file)]
    if output_path is not None and not validate:
        args.append(str(output_path))
    if validate:
        args.append("--validate")
    if verbose:
        args.append("--verbose")
    if use_json:
        args.append("--json")
    return args


def _extract_json_object(text: str) -> dict | None:
    """Extrai o objeto JSON emitido pelo CLI com `--json`, tolerando linhas extras."""
    stripped = (text or "").strip()
    if not stripped:
        return None
    try:
        obj = json.loads(stripped)
        if isinstance(obj, dict):
            return obj
    except json.JSONDecodeError:
        pass

    for line in reversed(stripped.splitlines()):
        candidate = line.strip()
        if candidate.startswith("{") and candidate.endswith("}"):
            try:
                obj = json.loads(candidate)
                if isinstance(obj, dict):
                    return obj
            except json.JSONDecodeError:
                continue
    return None


def parse_exporter_output(stdout_text: str, stderr_text: str, exit_code: int) -> ExportResult:
    """Converte a saída do processo filho (`--json` ou fallback texto) em `ExportResult`."""
    data = _extract_json_object(stdout_text)
    if data is not None:
        raw_stats = data.get("stats") or {}
        stats = ExportStats(
            groups_total=int(raw_stats.get("groupsTotal") or 0),
            cubes_total=int(raw_stats.get("cubesTotal") or 0),
            textures_exported=int(raw_stats.get("texturesExported") or 0),
            animations_total=int(raw_stats.get("animationsTotal") or 0),
        )
        warnings = [str(w) for w in (data.get("warnings") or [])]
        status = str(data.get("status") or ("ok" if exit_code == 0 else "error"))
        return ExportResult(
            status=status,
            input_path=data.get("inputPath"),
            output_path=data.get("outputPath"),
            validated_only=bool(data.get("validatedOnly", False)),
            output_size_bytes=int(data.get("outputSizeBytes") or 0),
            stats=stats,
            elapsed_ms=float(data.get("elapsedMs") or 0.0),
            peak_rss_bytes=int(data.get("peakRssBytes") or 0),
            warnings=warnings,
            error=data.get("error"),
        )

    # Fallback se o processo falhou antes de imprimir JSON (ex.: erro de Node/spawn)
    combined_err = (stderr_text or stdout_text or "").strip()
    if exit_code == 0:
        return ExportResult(status="ok", warnings=[], error=None)
    return ExportResult(
        status="error",
        warnings=[],
        error=combined_err or f"O processo terminou com código de saída {exit_code}.",
    )
