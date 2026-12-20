"""Executor assíncrono em lote (QProcess) e monitor Watch com debounce multiplataforma."""

from __future__ import annotations

import os
import sys
from collections import deque
from dataclasses import dataclass
from pathlib import Path
from typing import Callable

from PySide6.QtCore import (
    QFileSystemWatcher,
    QObject,
    QProcess,
    QProcessEnvironment,
    QTimer,
    Signal,
)

from .engine import (
    EngineCommand,
    ExportResult,
    build_cli_args,
    compute_output_path,
    locate_engine,
    next_available_output_path,
    parse_exporter_output,
    validate_and_normalize_output_name,
)

# Flag oficial da Win32 API para impedir janela preta de console ao invocar node.exe/CLI no Windows
CREATE_NO_WINDOW = 0x08000000


def configure_windows_no_console(process: QProcess) -> None:
    """Configura CREATE_NO_WINDOW quando executando no Windows (não-op em Linux/macOS)."""
    if sys.platform != "win32":
        return
    modifier = getattr(process, "setCreateProcessArgumentsModifier", None)
    if modifier is None:
        return

    def _apply_flags(args) -> None:
        args.flags |= CREATE_NO_WINDOW

    modifier(_apply_flags)


def build_utf8_process_environment() -> QProcessEnvironment:
    """Retorna QProcessEnvironment garantindo I/O UTF-8 no processo filho."""
    env = QProcessEnvironment.systemEnvironment()
    env.insert("PYTHONIOENCODING", "utf-8")
    env.insert("FORCE_COLOR", "0")
    if sys.platform != "win32" and not env.contains("LANG"):
        env.insert("LANG", "C.UTF-8")
    return env


@dataclass
class ExportJob:
    input_path: Path
    output_path: Path | None
    validate: bool = False
    verbose: bool = False
    source: str = "queue"  # 'queue' | 'watch' | 'recent'


class ExportQueueManager(QObject):
    """Gerencia uma fila assíncrona de exportações sem bloquear a interface Qt."""

    job_started = Signal(int, int, str)  # indice_1based, total, caminho_entrada
    job_log = Signal(str)
    job_finished = Signal(object, object)  # ExportJob, ExportResult
    queue_progress = Signal(int, int)  # concluidos, total
    queue_finished = Signal(bool, int, int)  # cancelado, sucessos, falhas

    def __init__(self, parent: QObject | None = None) -> None:
        super().__init__(parent)
        self._queue: deque[ExportJob] = deque()
        self._active_process: QProcess | None = None
        self._active_job: ExportJob | None = None
        self._stdout_chunks: list[str] = []
        self._stderr_chunks: list[str] = []
        self._cancelled = False
        self._total_jobs = 0
        self._completed_jobs = 0
        self._ok_count = 0
        self._err_count = 0
        self._custom_engine_path: str | None = None

    @property
    def is_running(self) -> bool:
        return self._active_process is not None or len(self._queue) > 0

    def set_custom_engine_path(self, custom_path: str | None) -> None:
        self._custom_engine_path = custom_path

    def enqueue(self, jobs: list[ExportJob]) -> int:
        """Adiciona trabalhos à fila e inicia imediatamente caso esteja ocioso."""
        if not jobs:
            return 0
        was_idle = not self.is_running
        if was_idle:
            self._cancelled = False
            self._total_jobs = 0
            self._completed_jobs = 0
            self._ok_count = 0
            self._err_count = 0

        for j in jobs:
            self._queue.append(j)
            self._total_jobs += 1

        self.queue_progress.emit(self._completed_jobs, self._total_jobs)
        if was_idle:
            self._start_next()
        return len(jobs)

    def cancel(self) -> None:
        """Cancela a fila e encerra o processo em execução."""
        if not self.is_running:
            return
        self._cancelled = True
        self._queue.clear()
        proc = self._active_process
        if proc is not None and proc.state() != QProcess.ProcessState.NotRunning:
            self.job_log.emit("[CANCELADO] Encerrando processo de exportação...")
            proc.terminate()
            QTimer.singleShot(1500, lambda p=proc: self._force_kill_if_running(p))

    @staticmethod
    def _force_kill_if_running(proc: QProcess) -> None:
        try:
            if proc.state() != QProcess.ProcessState.NotRunning:
                proc.kill()
        except RuntimeError:
            pass

    def _start_next(self) -> None:
        if self._cancelled or not self._queue:
            was_cancelled = self._cancelled
            ok_c = self._ok_count
            err_c = self._err_count
            self._active_job = None
            self._active_process = None
            self._cancelled = False
            self.queue_finished.emit(was_cancelled, ok_c, err_c)
            return

        job = self._queue.popleft()
        self._active_job = job
        self._stdout_chunks = []
        self._stderr_chunks = []
        idx = self._completed_jobs + 1
        self.job_started.emit(idx, self._total_jobs, str(job.input_path))

        try:
            engine: EngineCommand = locate_engine(custom_path=self._custom_engine_path)
        except Exception as exc:
            self._completed_jobs += 1
            self._err_count += 1
            res = ExportResult(
                status="error",
                input_path=str(job.input_path),
                output_path=str(job.output_path) if job.output_path else None,
                error=str(exc),
            )
            self.job_log.emit(f"[ERRO] {exc}")
            self.job_finished.emit(job, res)
            self.queue_progress.emit(self._completed_jobs, self._total_jobs)
            QTimer.singleShot(0, self._start_next)
            return

        cli_args = build_cli_args(
            input_file=job.input_path,
            output_path=job.output_path,
            validate=job.validate,
            verbose=job.verbose,
            use_json=True,
        )
        full_args = engine.build_argv(cli_args)
        self.job_log.emit(f"[EXEC] ({engine.description}) {engine.executable.name} {' '.join(cli_args)}")

        proc = QProcess(self)
        self._active_process = proc
        proc.setProcessEnvironment(build_utf8_process_environment())
        configure_windows_no_console(proc)

        # Trabalha na pasta do arquivo de entrada ou do motor para manter logs previsíveis
        proc.setWorkingDirectory(str(job.input_path.parent))
        proc.readyReadStandardOutput.connect(self._on_stdout)
        proc.readyReadStandardError.connect(self._on_stderr)
        proc.errorOccurred.connect(self._on_process_error)
        proc.finished.connect(self._on_process_finished)
        proc.start(str(engine.executable), full_args)

    def _on_stdout(self) -> None:
        if self._active_process is None:
            return
        raw = bytes(self._active_process.readAllStandardOutput()).decode("utf-8", errors="replace")
        if raw:
            self._stdout_chunks.append(raw)

    def _on_stderr(self) -> None:
        if self._active_process is None:
            return
        raw = bytes(self._active_process.readAllStandardError()).decode("utf-8", errors="replace")
        if raw:
            self._stderr_chunks.append(raw)
            for line in raw.splitlines():
                if line.strip():
                    self.job_log.emit(line)

    def _on_process_error(self, err: QProcess.ProcessError) -> None:
        if self._active_process is None:
            return
        if err == QProcess.ProcessError.FailedToStart:
            job = self._active_job
            self._active_process.deleteLater()
            self._active_process = None
            self._completed_jobs += 1
            self._err_count += 1
            res = ExportResult(
                status="error",
                input_path=str(job.input_path) if job else None,
                output_path=str(job.output_path) if (job and job.output_path) else None,
                error="Falha ao iniciar o executável do exportador. Verifique a instalação do Node.js ou caminho customizado.",
            )
            self.job_log.emit(f"[ERRO] {res.error}")
            if job:
                self.job_finished.emit(job, res)
            self.queue_progress.emit(self._completed_jobs, self._total_jobs)
            self._start_next()

    def _on_process_finished(self, exit_code: int, _exit_status: QProcess.ExitStatus) -> None:
        proc = self._active_process
        job = self._active_job
        if proc is None or job is None:
            return

        # Garante leitura de qualquer resto nos buffers
        self._on_stdout()
        self._on_stderr()
        proc.deleteLater()
        self._active_process = None

        stdout_text = "".join(self._stdout_chunks)
        stderr_text = "".join(self._stderr_chunks)

        if self._cancelled:
            result = ExportResult(
                status="cancelled",
                input_path=str(job.input_path),
                output_path=str(job.output_path) if job.output_path else None,
                error="Exportação cancelada pelo usuário.",
            )
        else:
            result = parse_exporter_output(stdout_text, stderr_text, exit_code)
            if not result.input_path:
                result.input_path = str(job.input_path)
            if not result.output_path and job.output_path and not job.validate:
                result.output_path = str(job.output_path)

        self._completed_jobs += 1
        if result.status == "ok":
            self._ok_count += 1
        elif result.status == "error":
            self._err_count += 1

        self.job_finished.emit(job, result)
        self.queue_progress.emit(self._completed_jobs, self._total_jobs)
        self._start_next()


class WatchDebouncer(QObject):
    """
    Monitora um arquivo .bbmodel no disco com debounce (~500ms) para evitar
    disparos múltiplos quando o Blockbench grava atômica ou incrementalmente.
    """

    triggered = Signal(str)

    def __init__(self, debounce_ms: int = 500, parent: QObject | None = None) -> None:
        super().__init__(parent)
        self._debounce_ms = debounce_ms
        self._target: Path | None = None
        self._watcher = QFileSystemWatcher(self)
        self._watcher.fileChanged.connect(self._on_file_changed)
        self._watcher.directoryChanged.connect(self._on_dir_changed)

        self._timer = QTimer(self)
        self._timer.setSingleShot(True)
        self._timer.setInterval(self._debounce_ms)
        self._timer.timeout.connect(self._emit_triggered)
        self._last_mtime_ns: int | None = None

    @property
    def watched_path(self) -> Path | None:
        return self._target

    @property
    def debounce_ms(self) -> int:
        return self._debounce_ms

    def start(self, file_path: Path) -> None:
        self.stop()
        resolved = Path(file_path).resolve()
        self._target = resolved
        self._last_mtime_ns = self._read_mtime_ns(resolved)
        if resolved.parent.is_dir():
            self._watcher.addPath(str(resolved.parent))
        if resolved.is_file():
            self._watcher.addPath(str(resolved))

    def stop(self) -> None:
        self._timer.stop()
        files = self._watcher.files()
        dirs = self._watcher.directories()
        if files:
            self._watcher.removePaths(files)
        if dirs:
            self._watcher.removePaths(dirs)
        self._target = None
        self._last_mtime_ns = None

    @staticmethod
    def _read_mtime_ns(p: Path) -> int | None:
        try:
            return p.stat().st_mtime_ns
        except OSError:
            return None

    def _on_file_changed(self, path_str: str) -> None:
        if self._target is None:
            return
        if Path(path_str).resolve() == self._target:
            self._schedule_if_changed()

    def _on_dir_changed(self, _dir_str: str) -> None:
        if self._target is None:
            return
        # Re-anexa caso o editor tenha substituído o arquivo via rename atômico
        if self._target.is_file() and str(self._target) not in self._watcher.files():
            self._watcher.addPath(str(self._target))
        self._schedule_if_changed()

    def notify_external_change(self, path_str: str | Path) -> None:
        """Método auxiliar determinístico para testes unitários do debounce."""
        if self._target is None:
            return
        if Path(path_str).resolve() == self._target:
            self._timer.start(self._debounce_ms)

    def _schedule_if_changed(self) -> None:
        if self._target is None or not self._target.is_file():
            return
        cur_mtime = self._read_mtime_ns(self._target)
        if cur_mtime is not None and cur_mtime != self._last_mtime_ns:
            self._last_mtime_ns = cur_mtime
            self._timer.start(self._debounce_ms)

    def _emit_triggered(self) -> None:
        if self._target is None or not self._target.is_file():
            return
        if str(self._target) not in self._watcher.files():
            self._watcher.addPath(str(self._target))
        self.triggered.emit(str(self._target))


def plan_batch_jobs(
    input_items: list[Path | tuple[Path, str | None]],
    same_folder: bool,
    fixed_out_dir: str | None,
    validate: bool,
    verbose: bool,
    custom_name: str | None = None,
    conflict_policy: str = "ask",
    source: str = "queue",
    resolve_conflict_cb: Callable[[Path, Path], tuple[str, str | None]] | None = None,
) -> list[ExportJob] | None:
    """
    Cria a lista de ExportJob aplicando política de saída, nomes customizados por item e resolução de conflito.
    `conflict_policy`: 'ask' | 'overwrite' | 'rename'.
    `resolve_conflict_cb(desired_out, suggested_out)` deve retornar:
      - ('overwrite', None) / ('overwrite_all', None)
      - ('rename', novo_nome_ou_none) / ('rename_all', None)
      - ('skip', None) / ('cancel', None)
    Retorna `None` caso o usuário cancele toda a fila.
    """
    jobs: list[ExportJob] = []
    reserved_outputs: set[str] = set()
    active_policy = conflict_policy if conflict_policy in ("ask", "overwrite", "rename") else "ask"
    single_fallback_name = custom_name if len(input_items) == 1 else None

    for raw_item in input_items:
        if isinstance(raw_item, tuple):
            inp, item_custom_name = raw_item
        else:
            inp, item_custom_name = raw_item, None

        effective_name = item_custom_name or single_fallback_name
        if validate:
            out_p = None
        else:
            out_p = Path(
                compute_output_path(
                    inp,
                    same_folder=same_folder,
                    fixed_out_dir=fixed_out_dir,
                    custom_name=effective_name,
                )
            )
            has_conflict = out_p.exists() or str(out_p) in reserved_outputs
            if has_conflict and active_policy != "overwrite":
                if active_policy == "rename":
                    out_p = Path(next_available_output_path(out_p, reserved=reserved_outputs))
                elif active_policy == "ask" and resolve_conflict_cb is not None:
                    while out_p.exists() or str(out_p) in reserved_outputs:
                        suggested = Path(next_available_output_path(out_p, reserved=reserved_outputs))
                        action, new_name = resolve_conflict_cb(out_p, suggested)
                        if action == "cancel":
                            return None
                        if action == "skip":
                            out_p = None
                            break
                        if action == "overwrite":
                            break
                        if action == "overwrite_all":
                            active_policy = "overwrite"
                            break
                        if action == "rename_all":
                            active_policy = "rename"
                            out_p = suggested
                            break
                        if action == "rename":
                            if new_name and new_name.strip():
                                norm = validate_and_normalize_output_name(new_name)
                                out_p = out_p.parent / norm
                            else:
                                out_p = suggested
                            # Se o nome digitado ainda existir, volta no loop perguntando ou resolvendo
                            continue
                        break

            if out_p is None:
                continue
            reserved_outputs.add(str(out_p))

        jobs.append(
            ExportJob(
                input_path=inp,
                output_path=out_p,
                validate=validate,
                verbose=verbose,
                source=source,
            )
        )
    return jobs
