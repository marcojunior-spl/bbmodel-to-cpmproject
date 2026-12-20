"""Janela principal (Qt 6 / PySide6) para o exportador .bbmodel -> .cpmproject."""

from __future__ import annotations

from datetime import datetime
from pathlib import Path

from PySide6.QtCore import Qt, QUrl
from PySide6.QtGui import QAction, QColor, QDesktopServices, QDragEnterEvent, QDropEvent, QGuiApplication, QPalette
from PySide6.QtWidgets import (
    QAbstractItemView,
    QCheckBox,
    QComboBox,
    QDialog,
    QDialogButtonBox,
    QFileDialog,
    QFrame,
    QGridLayout,
    QGroupBox,
    QHBoxLayout,
    QLabel,
    QLineEdit,
    QListWidget,
    QListWidgetItem,
    QMainWindow,
    QMenu,
    QMessageBox,
    QPlainTextEdit,
    QProgressBar,
    QPushButton,
    QRadioButton,
    QSplitter,
    QTabWidget,
    QToolButton,
    QVBoxLayout,
    QWidget,
)

from . import APP_NAME, __version__
from .config import AppConfigStore, AppSettings
from .engine import (
    ExportResult,
    locate_engine,
    validate_and_normalize_output_name,
)
from .icons import load_app_icon
from .runner import ExportJob, ExportQueueManager, WatchDebouncer, plan_batch_jobs

ROLE_INPUT_PATH = Qt.ItemDataRole.UserRole
ROLE_CUSTOM_NAME = Qt.ItemDataRole.UserRole + 1


def _format_bytes_mb(num_bytes: int) -> str:
    if num_bytes <= 0:
        return "0.00 MB"
    return f"{num_bytes / (1024 * 1024):.2f} MB"


def _collect_bbmodels_from_paths(raw_paths: list[str]) -> list[Path]:
    """Extrai arquivos .bbmodel válidos de uma lista de arquivos ou diretórios."""
    found: list[Path] = []
    seen: set[Path] = set()
    for raw in raw_paths:
        p = Path(raw)
        if p.is_file() and p.suffix.lower() == ".bbmodel":
            rp = p.resolve()
            if rp not in seen:
                seen.add(rp)
                found.append(rp)
        elif p.is_dir():
            for child in sorted(p.rglob("*.bbmodel")):
                if child.is_file():
                    rp = child.resolve()
                    if rp not in seen:
                        seen.add(rp)
                        found.append(rp)
    return found


class DropQueueWidget(QListWidget):
    """Lista de fila com suporte nativo a Drag-and-Drop de arquivos .bbmodel e pastas."""

    files_dropped = None  # definido via atributo/sinal abaixo

    def __init__(self, on_drop_callback, parent: QWidget | None = None) -> None:
        super().__init__(parent)
        self._on_drop_callback = on_drop_callback
        self.setAcceptDrops(True)
        self.setDragDropMode(QAbstractItemView.DragDropMode.DropOnly)
        self.setSelectionMode(QAbstractItemView.SelectionMode.ExtendedSelection)
        self.setAlternatingRowColors(True)
        self.setMinimumHeight(140)

    def dragEnterEvent(self, event: QDragEnterEvent) -> None:
        if event.mimeData().hasUrls():
            event.acceptProposedAction()
        else:
            event.ignore()

    def dragMoveEvent(self, event) -> None:
        if event.mimeData().hasUrls():
            event.acceptProposedAction()
        else:
            event.ignore()

    def dropEvent(self, event: QDropEvent) -> None:
        if not event.mimeData().hasUrls():
            event.ignore()
            return
        local_paths = [u.toLocalFile() for u in event.mimeData().urls() if u.isLocalFile()]
        if local_paths:
            self._on_drop_callback(local_paths)
            event.acceptProposedAction()
        else:
            event.ignore()


class OutputRenameDialog(QDialog):
    """Diálogo para renomear o arquivo .cpmproject de saída de um item da fila."""

    def __init__(self, input_file: Path, current_custom_name: str, parent: QWidget | None = None) -> None:
        super().__init__(parent)
        self.setWindowTitle("Renomear Saída")
        self.setMinimumWidth(440)
        self._result_name: str | None = None

        layout = QVBoxLayout(self)
        layout.setSpacing(10)

        lbl = QLabel(
            f'Arquivo de entrada: <b>{input_file.name}</b><br>'
            f'Digite o novo nome para o arquivo <code>.cpmproject</code> (deixe vazio para usar o padrão):'
        )
        lbl.setWordWrap(True)
        layout.addWidget(lbl)

        self.name_edit = QLineEdit(current_custom_name or f"{input_file.stem}.cpmproject")
        self.name_edit.selectAll()
        layout.addWidget(self.name_edit)

        self.error_lbl = QLabel("")
        self.error_lbl.setStyleSheet("color: #EF4444;")
        self.error_lbl.setVisible(False)
        layout.addWidget(self.error_lbl)

        btn_row = QHBoxLayout()
        reset_btn = QPushButton("Usar padrão")
        reset_btn.clicked.connect(self._use_default)
        buttons = QDialogButtonBox(
            QDialogButtonBox.StandardButton.Ok | QDialogButtonBox.StandardButton.Cancel
        )
        buttons.accepted.connect(self._on_accept)
        buttons.rejected.connect(self.reject)
        btn_row.addWidget(reset_btn)
        btn_row.addStretch(1)
        btn_row.addWidget(buttons)
        layout.addLayout(btn_row)

    def _use_default(self) -> None:
        self._result_name = ""
        self.accept()

    def _on_accept(self) -> None:
        raw = self.name_edit.text().strip()
        if not raw:
            self._result_name = ""
            self.accept()
            return
        try:
            self._result_name = validate_and_normalize_output_name(raw)
        except ValueError as exc:
            self.error_lbl.setText(str(exc))
            self.error_lbl.setVisible(True)
            return
        self.accept()

    def normalized_name(self) -> str:
        return self._result_name or ""


class ConflictResolutionDialog(QDialog):
    """Diálogo de resolução de conflito com opções de Sobrescrever, Renomear, Pular e Cancelar."""

    def __init__(self, desired_out: Path, suggested_out: Path, parent: QWidget | None = None) -> None:
        super().__init__(parent)
        self.setWindowTitle("Arquivo de saída já existe")
        self.setMinimumWidth(520)
        self.chosen_action: str = "cancel"
        self.chosen_name: str | None = None

        layout = QVBoxLayout(self)
        layout.setSpacing(10)

        msg = QLabel(
            f'O arquivo de destino já existe:<br><code>{desired_out}</code><br><br>'
            f'Escolha como deseja prosseguir ou edite o nome sugerido para renomear:'
        )
        msg.setWordWrap(True)
        layout.addWidget(msg)

        rename_row = QHBoxLayout()
        rename_row.addWidget(QLabel("Novo nome:"))
        self.rename_edit = QLineEdit(suggested_out.name)
        rename_row.addWidget(self.rename_edit, 1)
        layout.addLayout(rename_row)

        self.error_lbl = QLabel("")
        self.error_lbl.setStyleSheet("color: #EF4444;")
        self.error_lbl.setVisible(False)
        layout.addWidget(self.error_lbl)

        grid = QGridLayout()
        btn_overwrite = QPushButton("Sobrescrever")
        btn_overwrite_all = QPushButton("Sobrescrever todos")
        btn_rename = QPushButton("Renomear")
        btn_rename_all = QPushButton("Renomear todos")
        btn_skip = QPushButton("Pular")
        btn_cancel = QPushButton("Cancelar fila")

        btn_overwrite.clicked.connect(lambda: self._finish("overwrite"))
        btn_overwrite_all.clicked.connect(lambda: self._finish("overwrite_all"))
        btn_rename.clicked.connect(self._accept_rename)
        btn_rename_all.clicked.connect(lambda: self._finish("rename_all"))
        btn_skip.clicked.connect(lambda: self._finish("skip"))
        btn_cancel.clicked.connect(lambda: self._finish("cancel"))

        grid.addWidget(btn_overwrite, 0, 0)
        grid.addWidget(btn_overwrite_all, 0, 1)
        grid.addWidget(btn_rename, 0, 2)
        grid.addWidget(btn_rename_all, 1, 0)
        grid.addWidget(btn_skip, 1, 1)
        grid.addWidget(btn_cancel, 1, 2)
        layout.addLayout(grid)

    def _finish(self, action: str) -> None:
        self.chosen_action = action
        self.accept()

    def _accept_rename(self) -> None:
        raw = self.rename_edit.text().strip()
        try:
            self.chosen_name = validate_and_normalize_output_name(raw)
        except ValueError as exc:
            self.error_lbl.setText(str(exc))
            self.error_lbl.setVisible(True)
            return
        self.chosen_action = "rename"
        self.accept()


class EnginePrefsDialog(QDialog):
    """Diálogo simples para inspecionar o motor detectado e configurar caminho customizado."""

    def __init__(self, current_custom_path: str, parent: QWidget | None = None) -> None:
        super().__init__(parent)
        self.setWindowTitle("Preferências do Motor")
        self.setMinimumWidth(520)

        layout = QVBoxLayout(self)
        layout.setSpacing(12)

        info_label = QLabel(
            "Ordem automática de localização do motor:\n"
            "1. Binário embarcado (cpm-exporter / cpm-exporter.exe)\n"
            "2. Node.js no PATH executando exportar.js\n"
            "3. Caminho customizado abaixo (executável Node ou binário cpm-exporter)"
        )
        info_label.setWordWrap(True)
        layout.addWidget(info_label)

        try:
            detected = locate_engine(custom_path=current_custom_path)
            status_text = f"Motor ativo detectado: {detected.description}\nExecutável: {detected.executable}"
        except Exception as exc:
            status_text = f"Nenhum motor utilizável detectado no momento:\n{exc}"

        self.status_box = QLabel(status_text)
        self.status_box.setWordWrap(True)
        self.status_box.setFrameShape(QFrame.Shape.StyledPanel)
        self.status_box.setContentsMargins(10, 8, 10, 8)
        layout.addWidget(self.status_box)

        row = QHBoxLayout()
        self.custom_edit = QLineEdit(current_custom_path)
        self.custom_edit.setPlaceholderText("Opcional: caminho para node / node.exe / cpm-exporter")
        browse_btn = QPushButton("Procurar...")
        browse_btn.clicked.connect(self._browse)
        clear_btn = QPushButton("Limpar")
        clear_btn.clicked.connect(lambda: self.custom_edit.setText(""))
        row.addWidget(self.custom_edit, 1)
        row.addWidget(browse_btn)
        row.addWidget(clear_btn)
        layout.addLayout(row)

        buttons = QDialogButtonBox(
            QDialogButtonBox.StandardButton.Ok | QDialogButtonBox.StandardButton.Cancel
        )
        buttons.accepted.connect(self.accept)
        buttons.rejected.connect(self.reject)
        layout.addWidget(buttons)

    def _browse(self) -> None:
        chosen, _ = QFileDialog.getOpenFileName(
            self,
            "Selecionar executável do Node.js ou cpm-exporter",
            str(Path.home()),
        )
        if chosen:
            self.custom_edit.setText(chosen)

    def custom_path(self) -> str:
        return self.custom_edit.text().strip()


class SummaryCard(QFrame):
    """Card compacto para exibir métrica da última exportação."""

    def __init__(self, title: str, initial_value: str = "—", parent: QWidget | None = None) -> None:
        super().__init__(parent)
        self.setObjectName("summaryCard")
        self.setFrameShape(QFrame.Shape.StyledPanel)
        layout = QVBoxLayout(self)
        layout.setContentsMargins(10, 8, 10, 8)
        layout.setSpacing(2)

        self.title_lbl = QLabel(title)
        self.title_lbl.setObjectName("cardTitle")
        self.value_lbl = QLabel(initial_value)
        self.value_lbl.setObjectName("cardValue")
        font = self.value_lbl.font()
        font.setPointSize(max(font.pointSize() + 2, 11))
        font.setBold(True)
        self.value_lbl.setFont(font)

        layout.addWidget(self.title_lbl)
        layout.addWidget(self.value_lbl)

    def set_value(self, value: str) -> None:
        self.value_lbl.setText(value)


class MainWindow(QMainWindow):
    """Janela principal do Exportador .bbmodel -> .cpmproject."""

    def __init__(self, config_store: AppConfigStore | None = None, parent: QWidget | None = None) -> None:
        super().__init__(parent)
        self.setWindowTitle(f"{APP_NAME} — .bbmodel → .cpmproject")
        self.setMinimumSize(940, 680)
        self.resize(1080, 760)
        icon = load_app_icon()
        if not icon.isNull():
            self.setWindowIcon(icon)

        self.config_store = config_store or AppConfigStore()
        self.settings: AppSettings = self.config_store.load()
        self.last_output_dir: Path | None = None
        self._last_browse_dir: Path | None = None
        self.last_warnings: list[str] = []
        self.last_errors: list[str] = []

        self.queue_manager = ExportQueueManager(self)
        self.queue_manager.set_custom_engine_path(self.settings.custom_engine_path)
        self.queue_manager.job_started.connect(self._on_job_started)
        self.queue_manager.job_log.connect(self._append_log)
        self.queue_manager.job_finished.connect(self._on_job_finished)
        self.queue_manager.queue_progress.connect(self._on_queue_progress)
        self.queue_manager.queue_finished.connect(self._on_queue_finished)

        self.watcher = WatchDebouncer(debounce_ms=500, parent=self)
        self.watcher.triggered.connect(self._on_watch_triggered)

        self._build_ui()
        self._apply_adaptive_style()
        self._restore_settings_to_ui()
        self._refresh_engine_indicator()
        self._refresh_recent_list()

    def _build_ui(self) -> None:
        central = QWidget(self)
        self.setCentralWidget(central)
        root_layout = QVBoxLayout(central)
        root_layout.setContentsMargins(14, 14, 14, 12)
        root_layout.setSpacing(10)

        # --- Cabeçalho ---
        header = QHBoxLayout()
        header_text = QVBoxLayout()
        header_text.setSpacing(2)
        title_lbl = QLabel("Exportador .bbmodel → .cpmproject")
        tfont = title_lbl.font()
        tfont.setPointSize(max(tfont.pointSize() + 4, 14))
        tfont.setBold(True)
        title_lbl.setFont(tfont)

        subtitle_lbl = QLabel(
            f"Motor standalone Node.js sem Electron/GPU • v{__version__}"
        )
        subtitle_lbl.setObjectName("mutedLabel")
        header_text.addWidget(title_lbl)
        header_text.addWidget(subtitle_lbl)
        header.addLayout(header_text, 1)

        self.engine_status_lbl = QLabel("Motor: verificando...")
        self.engine_status_lbl.setObjectName("engineBadge")
        prefs_btn = QPushButton("Preferências do Motor...")
        prefs_btn.clicked.connect(self._open_engine_prefs)
        header.addWidget(self.engine_status_lbl)
        header.addWidget(prefs_btn)
        root_layout.addLayout(header)

        # --- Splitter principal (Esquerda: Fila + Opções + Recentes | Direita: Resumo + Watch + Diagnóstico) ---
        splitter = QSplitter(Qt.Orientation.Horizontal, self)
        splitter.setChildrenCollapsible(False)
        root_layout.addWidget(splitter, 1)

        # === COLUNA ESQUERDA ===
        left_widget = QWidget()
        left_layout = QVBoxLayout(left_widget)
        left_layout.setContentsMargins(0, 0, 6, 0)
        left_layout.setSpacing(10)

        # 1. Fila / Drag-and-Drop
        queue_box = QGroupBox("1. Arquivos .bbmodel (Arraste e solte aqui)")
        queue_layout = QVBoxLayout(queue_box)
        queue_layout.setSpacing(8)

        self.drop_hint_lbl = QLabel(
            "Solte um ou mais arquivos .bbmodel (ou pastas inteiras) na lista abaixo."
        )
        self.drop_hint_lbl.setObjectName("mutedLabel")
        queue_layout.addWidget(self.drop_hint_lbl)

        self.queue_list = DropQueueWidget(self._handle_dropped_paths, self)
        self.queue_list.itemSelectionChanged.connect(self._on_queue_selection_changed)
        self.queue_list.itemDoubleClicked.connect(self._on_queue_item_double_clicked)
        self.queue_list.setContextMenuPolicy(Qt.ContextMenuPolicy.CustomContextMenu)
        self.queue_list.customContextMenuRequested.connect(self._open_queue_context_menu)
        queue_layout.addWidget(self.queue_list, 1)

        qbtn_row = QHBoxLayout()
        add_files_btn = QPushButton("Adicionar arquivo(s)...")
        add_files_btn.clicked.connect(self._browse_add_files)
        add_dir_btn = QPushButton("Adicionar pasta...")
        add_dir_btn.clicked.connect(self._browse_add_folder)
        rename_sel_btn = QPushButton("Renomear saída...")
        rename_sel_btn.clicked.connect(self._rename_selected_queue_item)
        remove_sel_btn = QPushButton("Remover")
        remove_sel_btn.clicked.connect(self._remove_selected_from_queue)
        clear_q_btn = QPushButton("Limpar fila")
        clear_q_btn.clicked.connect(self._clear_queue)
        qbtn_row.addWidget(add_files_btn)
        qbtn_row.addWidget(add_dir_btn)
        qbtn_row.addStretch(1)
        qbtn_row.addWidget(rename_sel_btn)
        qbtn_row.addWidget(remove_sel_btn)
        qbtn_row.addWidget(clear_q_btn)
        queue_layout.addLayout(qbtn_row)
        left_layout.addWidget(queue_box, 2)

        # 2. Configuração de Entrada, Saída & Opções
        opts_box = QGroupBox("2. Pasta dos Projetos, Destino e Opções")
        opts_layout = QVBoxLayout(opts_box)
        opts_layout.setSpacing(8)

        proj_row = QHBoxLayout()
        proj_row.addWidget(QLabel("Pasta dos projetos:"))
        self.projects_dir_edit = QLineEdit()
        self.projects_dir_edit.setPlaceholderText("Diretório padrão ao adicionar .bbmodel (opcional)...")
        self.projects_dir_edit.textChanged.connect(self._on_projects_dir_changed)
        proj_browse_btn = QPushButton("Selecionar...")
        proj_browse_btn.clicked.connect(self._browse_projects_dir)
        self.open_projects_dir_btn = QPushButton("Abrir")
        self.open_projects_dir_btn.clicked.connect(self._open_projects_folder)
        proj_row.addWidget(self.projects_dir_edit, 1)
        proj_row.addWidget(proj_browse_btn)
        proj_row.addWidget(self.open_projects_dir_btn)

        self.same_dir_radio = QRadioButton("Salvar na mesma pasta do .bbmodel (padrão)")
        self.fixed_dir_radio = QRadioButton("Pasta de saída fixa:")
        self.same_dir_radio.toggled.connect(self._on_output_mode_changed)

        fixed_row = QHBoxLayout()
        self.fixed_dir_edit = QLineEdit()
        self.fixed_dir_edit.setPlaceholderText("Escolha uma pasta fixa de saída (ex.: pasta do CPM)...")
        self.fixed_dir_edit.textChanged.connect(self._save_settings_from_ui)
        self.fixed_dir_browse_btn = QPushButton("Procurar...")
        self.fixed_dir_browse_btn.clicked.connect(self._browse_fixed_output_dir)
        fixed_row.addSpacing(22)
        fixed_row.addWidget(self.fixed_dir_edit, 1)
        fixed_row.addWidget(self.fixed_dir_browse_btn)

        name_row = QHBoxLayout()
        name_row.addWidget(QLabel("Nome de saída (1 arquivo):"))
        self.custom_name_edit = QLineEdit()
        self.custom_name_edit.setPlaceholderText("Padrão: <nome_do_arquivo>.cpmproject")
        self.custom_name_edit.editingFinished.connect(self._sync_custom_name_to_single_selection)
        name_row.addWidget(self.custom_name_edit, 1)

        conflict_row = QHBoxLayout()
        conflict_row.addWidget(QLabel("Se o arquivo já existir:"))
        self.conflict_policy_combo = QComboBox()
        self.conflict_policy_combo.addItem("Perguntar", "ask")
        self.conflict_policy_combo.addItem("Sobrescrever automaticamente", "overwrite")
        self.conflict_policy_combo.addItem("Renomear automaticamente", "rename")
        self.conflict_policy_combo.currentIndexChanged.connect(self._save_settings_from_ui)
        conflict_row.addWidget(self.conflict_policy_combo, 1)

        flags_row = QHBoxLayout()
        self.validate_chk = QCheckBox("Modo estrito (--validate)")
        self.verbose_chk = QCheckBox("Modo detalhado (--verbose)")
        self.validate_chk.toggled.connect(self._save_settings_from_ui)
        self.verbose_chk.toggled.connect(self._save_settings_from_ui)
        flags_row.addWidget(self.validate_chk)
        flags_row.addWidget(self.verbose_chk)
        flags_row.addStretch(1)

        opts_layout.addLayout(proj_row)
        opts_layout.addWidget(self.same_dir_radio)
        opts_layout.addWidget(self.fixed_dir_radio)
        opts_layout.addLayout(fixed_row)
        opts_layout.addLayout(name_row)
        opts_layout.addLayout(conflict_row)
        opts_layout.addLayout(flags_row)
        left_layout.addWidget(opts_box)

        # 3. Projetos Recentes
        recent_box = QGroupBox("3. Projetos Recentes (Reexportar em 1 clique)")
        recent_layout = QVBoxLayout(recent_box)
        recent_layout.setSpacing(6)
        self.recent_list = QListWidget()
        self.recent_list.setAlternatingRowColors(True)
        self.recent_list.itemDoubleClicked.connect(self._on_recent_double_clicked)
        recent_layout.addWidget(self.recent_list, 1)

        rbtn_row = QHBoxLayout()
        self.reexport_btn = QPushButton("Reexportar Selecionado (1 clique)")
        self.reexport_btn.clicked.connect(self._reexport_selected_recent)
        add_rec_btn = QPushButton("Adicionar à Fila")
        add_rec_btn.clicked.connect(self._add_selected_recent_to_queue)
        rem_rec_btn = QPushButton("Remover")
        rem_rec_btn.clicked.connect(self._remove_selected_recent)
        clr_rec_btn = QPushButton("Limpar")
        clr_rec_btn.clicked.connect(self._clear_recents)
        rbtn_row.addWidget(self.reexport_btn)
        rbtn_row.addWidget(add_rec_btn)
        rbtn_row.addStretch(1)
        rbtn_row.addWidget(rem_rec_btn)
        rbtn_row.addWidget(clr_rec_btn)
        recent_layout.addLayout(rbtn_row)
        left_layout.addWidget(recent_box, 2)

        splitter.addWidget(left_widget)

        # === COLUNA DIREITA ===
        right_widget = QWidget()
        right_layout = QVBoxLayout(right_widget)
        right_layout.setContentsMargins(6, 0, 0, 0)
        right_layout.setSpacing(10)

        # 4. Controles de Execução + Watch Mode
        exec_box = QGroupBox("Execução & Modo Watch")
        exec_layout = QVBoxLayout(exec_box)
        exec_layout.setSpacing(8)

        action_row = QHBoxLayout()
        self.export_btn = QPushButton("Exportar Fila")
        self.export_btn.setObjectName("primaryButton")
        self.export_btn.setMinimumHeight(34)
        self.export_btn.clicked.connect(self._start_batch_export)

        self.cancel_btn = QPushButton("Cancelar")
        self.cancel_btn.setMinimumHeight(34)
        self.cancel_btn.setEnabled(False)
        self.cancel_btn.clicked.connect(self.queue_manager.cancel)

        self.open_dir_btn = QPushButton("Abrir pasta de saída")
        self.open_dir_btn.setMinimumHeight(34)
        self.open_dir_btn.setEnabled(False)
        self.open_dir_btn.clicked.connect(self._open_last_output_folder)

        action_row.addWidget(self.export_btn, 2)
        action_row.addWidget(self.cancel_btn, 1)
        action_row.addWidget(self.open_dir_btn, 1)
        exec_layout.addLayout(action_row)

        self.progress_bar = QProgressBar()
        self.progress_bar.setRange(0, 100)
        self.progress_bar.setValue(0)
        self.progress_bar.setTextVisible(True)
        self.progress_bar.setFormat("Pronto")
        exec_layout.addWidget(self.progress_bar)

        watch_row = QHBoxLayout()
        self.watch_chk = QCheckBox("Modo Watch (auto-exportar ao salvar, debounce 500ms)")
        self.watch_chk.toggled.connect(self._on_watch_toggled)
        self.watch_status_lbl = QLabel("Watch inativo")
        self.watch_status_lbl.setObjectName("mutedLabel")
        watch_row.addWidget(self.watch_chk)
        watch_row.addStretch(1)
        watch_row.addWidget(self.watch_status_lbl)
        exec_layout.addLayout(watch_row)
        right_layout.addWidget(exec_box)

        # 5. Cards de Resumo
        summary_box = QGroupBox("Resumo da Última Exportação")
        summary_grid = QGridLayout(summary_box)
        summary_grid.setSpacing(8)
        self.card_groups = SummaryCard("Grupos")
        self.card_cubes = SummaryCard("Cubos")
        self.card_textures = SummaryCard("Texturas")
        self.card_anims = SummaryCard("Animações")
        self.card_size = SummaryCard("Tamanho")
        self.card_time = SummaryCard("Tempo")
        self.card_ram = SummaryCard("Pico RAM")

        summary_grid.addWidget(self.card_groups, 0, 0)
        summary_grid.addWidget(self.card_cubes, 0, 1)
        summary_grid.addWidget(self.card_textures, 0, 2)
        summary_grid.addWidget(self.card_anims, 0, 3)
        summary_grid.addWidget(self.card_size, 1, 0, 1, 1)
        summary_grid.addWidget(self.card_time, 1, 1, 1, 1)
        summary_grid.addWidget(self.card_ram, 1, 2, 1, 2)
        right_layout.addWidget(summary_box)

        # 6. Painel de Avisos e Erros
        self.diag_tabs = QTabWidget()
        self.warnings_list = QListWidget()
        self.warnings_list.setObjectName("warningsList")
        self.warnings_list.setWordWrap(True)

        self.errors_list = QListWidget()
        self.errors_list.setObjectName("errorsList")
        self.errors_list.setWordWrap(True)

        self.diag_tabs.addTab(self.warnings_list, "Avisos (0)")
        self.diag_tabs.addTab(self.errors_list, "Erros (0)")
        right_layout.addWidget(self.diag_tabs, 2)

        # 7. Log Completo (recolhível + botão copiar)
        log_frame = QFrame()
        log_frame.setFrameShape(QFrame.Shape.StyledPanel)
        log_layout = QVBoxLayout(log_frame)
        log_layout.setContentsMargins(8, 6, 8, 8)
        log_layout.setSpacing(6)

        log_header = QHBoxLayout()
        self.log_toggle_btn = QToolButton()
        self.log_toggle_btn.setText("Log completo")
        self.log_toggle_btn.setCheckable(True)
        self.log_toggle_btn.setChecked(False)
        self.log_toggle_btn.setToolButtonStyle(Qt.ToolButtonStyle.ToolButtonTextBesideIcon)
        self.log_toggle_btn.setArrowType(Qt.ArrowType.RightArrow)
        self.log_toggle_btn.toggled.connect(self._on_log_toggled)

        copy_log_btn = QPushButton("Copiar log")
        copy_log_btn.clicked.connect(self._copy_log_to_clipboard)
        clear_log_btn = QPushButton("Limpar")
        clear_log_btn.clicked.connect(lambda: self.log_view.clear())

        log_header.addWidget(self.log_toggle_btn)
        log_header.addStretch(1)
        log_header.addWidget(copy_log_btn)
        log_header.addWidget(clear_log_btn)
        log_layout.addLayout(log_header)

        self.log_view = QPlainTextEdit()
        self.log_view.setReadOnly(True)
        self.log_view.setVisible(False)
        self.log_view.setMinimumHeight(140)
        log_layout.addWidget(self.log_view)
        right_layout.addWidget(log_frame, 1)

        splitter.addWidget(right_widget)
        splitter.setSizes([460, 560])

    def _apply_adaptive_style(self) -> None:
        """Aplica estilo limpo que respeita o tema claro ou escuro do sistema operacional."""
        pal = self.palette()
        is_dark = pal.color(QPalette.ColorRole.Window).lightness() < 128

        border_col = "rgba(148, 163, 184, 0.28)" if is_dark else "rgba(15, 23, 42, 0.14)"
        card_bg = "rgba(255, 255, 255, 0.04)" if is_dark else "rgba(15, 23, 42, 0.03)"
        muted_col = "#94A3B8" if is_dark else "#475569"
        warn_bg = "rgba(245, 158, 11, 0.10)"
        err_bg = "rgba(239, 68, 68, 0.10)"
        primary_bg = "#2563EB"
        primary_hover = "#1D4ED8"

        self.setStyleSheet(
            f"""
            QGroupBox {{
                font-weight: 600;
                border: 1px solid {border_col};
                border-radius: 8px;
                margin-top: 10px;
                padding: 10px;
            }}
            QGroupBox::title {{
                subcontrol-origin: margin;
                left: 10px;
                padding: 0 4px;
            }}
            QFrame#summaryCard {{
                background: {card_bg};
                border: 1px solid {border_col};
                border-radius: 8px;
            }}
            QLabel#cardTitle {{
                color: {muted_col};
                font-size: 11px;
            }}
            QLabel#mutedLabel {{
                color: {muted_col};
            }}
            QLabel#engineBadge {{
                background: {card_bg};
                border: 1px solid {border_col};
                border-radius: 6px;
                padding: 4px 10px;
            }}
            QPushButton#primaryButton {{
                background-color: {primary_bg};
                color: #FFFFFF;
                border: none;
                border-radius: 6px;
                font-weight: 600;
                padding: 6px 14px;
            }}
            QPushButton#primaryButton:hover {{
                background-color: {primary_hover};
            }}
            QPushButton#primaryButton:disabled {{
                background-color: {border_col};
                color: {muted_col};
            }}
            QListWidget#warningsList {{
                background: {warn_bg};
                border-radius: 6px;
            }}
            QListWidget#errorsList {{
                background: {err_bg};
                border-radius: 6px;
            }}
            """
        )

    def _restore_settings_to_ui(self) -> None:
        self.projects_dir_edit.blockSignals(True)
        self.same_dir_radio.blockSignals(True)
        self.fixed_dir_radio.blockSignals(True)
        self.fixed_dir_edit.blockSignals(True)
        self.conflict_policy_combo.blockSignals(True)
        self.validate_chk.blockSignals(True)
        self.verbose_chk.blockSignals(True)

        self.projects_dir_edit.setText(self.settings.projects_dir)
        self.same_dir_radio.setChecked(self.settings.same_folder_as_input)
        self.fixed_dir_radio.setChecked(not self.settings.same_folder_as_input)
        self.fixed_dir_edit.setText(self.settings.fixed_output_dir)
        idx = self.conflict_policy_combo.findData(self.settings.conflict_policy)
        self.conflict_policy_combo.setCurrentIndex(idx if idx >= 0 else 0)
        self.validate_chk.setChecked(self.settings.validate_mode)
        self.verbose_chk.setChecked(self.settings.verbose_mode)

        self.projects_dir_edit.blockSignals(False)
        self.same_dir_radio.blockSignals(False)
        self.fixed_dir_radio.blockSignals(False)
        self.fixed_dir_edit.blockSignals(False)
        self.conflict_policy_combo.blockSignals(False)
        self.validate_chk.blockSignals(False)
        self.verbose_chk.blockSignals(False)

        self._update_projects_dir_button()
        self._on_output_mode_changed()

    def _save_settings_from_ui(self) -> None:
        self.settings.projects_dir = self.projects_dir_edit.text().strip()
        self.settings.same_folder_as_input = self.same_dir_radio.isChecked()
        self.settings.fixed_output_dir = self.fixed_dir_edit.text().strip()
        self.settings.conflict_policy = str(self.conflict_policy_combo.currentData() or "ask")
        self.settings.validate_mode = self.validate_chk.isChecked()
        self.settings.verbose_mode = self.verbose_chk.isChecked()
        self.config_store.save(self.settings)

    def _update_projects_dir_button(self) -> None:
        raw = self.projects_dir_edit.text().strip()
        self.open_projects_dir_btn.setEnabled(bool(raw and Path(raw).expanduser().is_dir()))

    def _on_projects_dir_changed(self) -> None:
        self._update_projects_dir_button()
        self._save_settings_from_ui()

    def _browse_projects_dir(self) -> None:
        start_dir = self._resolve_browse_start_dir()
        chosen = QFileDialog.getExistingDirectory(self, "Selecionar Pasta dos Projetos (.bbmodel)", start_dir)
        if chosen:
            self.projects_dir_edit.setText(chosen)

    def _open_projects_folder(self) -> None:
        raw = self.projects_dir_edit.text().strip()
        if raw:
            p = Path(raw).expanduser()
            if p.is_dir():
                QDesktopServices.openUrl(QUrl.fromLocalFile(str(p)))

    def _resolve_browse_start_dir(self) -> str:
        raw_proj = self.projects_dir_edit.text().strip()
        if raw_proj:
            proj_path = Path(raw_proj).expanduser()
            if proj_path.is_dir():
                return str(proj_path)
        if self._last_browse_dir is not None and self._last_browse_dir.is_dir():
            return str(self._last_browse_dir)
        cur = self._selected_or_first_queue_file()
        if cur is not None and cur.parent.is_dir():
            return str(cur.parent)
        return str(Path.home())

    def _refresh_engine_indicator(self) -> None:
        try:
            eng = locate_engine(custom_path=self.settings.custom_engine_path)
            self.engine_status_lbl.setText(f"Motor: {eng.description}")
            self.engine_status_lbl.setToolTip(str(eng.executable))
        except Exception as exc:
            self.engine_status_lbl.setText("Motor não encontrado")
            self.engine_status_lbl.setToolTip(str(exc))

    def _open_engine_prefs(self) -> None:
        dlg = EnginePrefsDialog(self.settings.custom_engine_path, self)
        if dlg.exec() == QDialog.DialogCode.Accepted:
            self.settings.custom_engine_path = dlg.custom_path()
            self.queue_manager.set_custom_engine_path(self.settings.custom_engine_path)
            self.config_store.save(self.settings)
            self._refresh_engine_indicator()

    # --- Fila de Arquivos & Drag-and-Drop ---
    def _handle_dropped_paths(self, raw_paths: list[str]) -> None:
        added = self.add_files_to_queue(_collect_bbmodels_from_paths(raw_paths))
        if added == 0:
            QMessageBox.information(
                self,
                APP_NAME,
                "Nenhum arquivo .bbmodel encontrado nos itens soltos.",
            )

    @staticmethod
    def _format_queue_item_text(input_path: Path, custom_name: str = "") -> str:
        if custom_name:
            return f"{input_path.name}  →  {custom_name}   —   {input_path.parent}"
        return f"{input_path.name}   —   {input_path.parent}"

    def set_queue_item_custom_name(self, item: QListWidgetItem, raw_name: str | None) -> str:
        """Define (ou limpa) o nome de saída customizado de um item específico na fila."""
        input_path = Path(item.data(ROLE_INPUT_PATH))
        cleaned = (raw_name or "").strip()
        normalized = validate_and_normalize_output_name(cleaned) if cleaned else ""
        item.setData(ROLE_CUSTOM_NAME, normalized)
        item.setText(self._format_queue_item_text(input_path, normalized))
        tip = f"{input_path}\nSaída customizada: {normalized}" if normalized else str(input_path)
        item.setToolTip(tip)
        return normalized

    def add_files_to_queue(self, files: list[Path]) -> int:
        existing = {self.queue_list.item(i).data(ROLE_INPUT_PATH) for i in range(self.queue_list.count())}
        added = 0
        for f in files:
            key = str(f)
            if key in existing:
                continue
            item = QListWidgetItem(self._format_queue_item_text(f))
            item.setData(ROLE_INPUT_PATH, key)
            item.setData(ROLE_CUSTOM_NAME, "")
            item.setToolTip(key)
            self.queue_list.addItem(item)
            existing.add(key)
            added += 1
        if added > 0 and self.queue_list.currentRow() < 0:
            self.queue_list.setCurrentRow(0)
        return added

    def _queued_items(self) -> list[tuple[Path, str | None]]:
        items: list[tuple[Path, str | None]] = []
        for i in range(self.queue_list.count()):
            it = self.queue_list.item(i)
            inp = Path(it.data(ROLE_INPUT_PATH))
            cname = str(it.data(ROLE_CUSTOM_NAME) or "").strip() or None
            items.append((inp, cname))
        return items

    def _queued_files(self) -> list[Path]:
        return [inp for inp, _ in self._queued_items()]

    def _selected_or_first_queue_file(self) -> Path | None:
        selected = self.queue_list.selectedItems()
        if selected:
            return Path(selected[0].data(ROLE_INPUT_PATH))
        if self.queue_list.count() > 0:
            return Path(self.queue_list.item(0).data(ROLE_INPUT_PATH))
        return None

    def _browse_add_files(self) -> None:
        start_dir = self._resolve_browse_start_dir()
        files, _ = QFileDialog.getOpenFileNames(
            self,
            "Selecionar arquivos .bbmodel",
            start_dir,
            "Modelos Blockbench (*.bbmodel);;Todos os arquivos (*)",
        )
        if files:
            resolved = [Path(f).resolve() for f in files]
            self._last_browse_dir = resolved[0].parent
            self.add_files_to_queue(resolved)

    def _browse_add_folder(self) -> None:
        start_dir = self._resolve_browse_start_dir()
        folder = QFileDialog.getExistingDirectory(self, "Adicionar pasta com arquivos .bbmodel", start_dir)
        if folder:
            self._last_browse_dir = Path(folder).resolve()
            found = _collect_bbmodels_from_paths([folder])
            added = self.add_files_to_queue(found)
            if added == 0:
                QMessageBox.information(self, APP_NAME, "Nenhum arquivo .bbmodel encontrado na pasta selecionada.")

    def _rename_queue_item_dialog(self, item: QListWidgetItem) -> None:
        inp = Path(item.data(ROLE_INPUT_PATH))
        cur_custom = str(item.data(ROLE_CUSTOM_NAME) or "")
        dlg = OutputRenameDialog(inp, cur_custom, self)
        if dlg.exec() == QDialog.DialogCode.Accepted:
            norm = self.set_queue_item_custom_name(item, dlg.normalized_name())
            selected = self.queue_list.selectedItems()
            if len(selected) == 1 and selected[0] is item:
                self.custom_name_edit.setText(norm)

    def _rename_selected_queue_item(self) -> None:
        selected = self.queue_list.selectedItems()
        if not selected:
            QMessageBox.information(self, APP_NAME, "Selecione um item da fila para renomear a saída.")
            return
        self._rename_queue_item_dialog(selected[0])

    def _on_queue_item_double_clicked(self, item: QListWidgetItem) -> None:
        self._rename_queue_item_dialog(item)

    def _open_queue_context_menu(self, pos) -> None:
        item = self.queue_list.itemAt(pos)
        if item is None:
            return
        menu = QMenu(self)
        act_rename = QAction("Renomear saída...", self)
        act_rename.triggered.connect(lambda: self._rename_queue_item_dialog(item))
        act_reset = QAction("Restaurar nome padrão", self)
        act_reset.setEnabled(bool(item.data(ROLE_CUSTOM_NAME)))
        act_reset.triggered.connect(lambda: self.set_queue_item_custom_name(item, ""))
        act_remove = QAction("Remover da fila", self)
        act_remove.triggered.connect(self._remove_selected_from_queue)
        menu.addAction(act_rename)
        menu.addAction(act_reset)
        menu.addSeparator()
        menu.addAction(act_remove)
        menu.exec(self.queue_list.viewport().mapToGlobal(pos))

    def _sync_custom_name_to_single_selection(self) -> None:
        selected = self.queue_list.selectedItems()
        if len(selected) != 1 and self.queue_list.count() != 1:
            return
        target_item = selected[0] if len(selected) == 1 else self.queue_list.item(0)
        raw = self.custom_name_edit.text().strip()
        try:
            norm = self.set_queue_item_custom_name(target_item, raw)
            if norm != raw:
                self.custom_name_edit.setText(norm)
        except ValueError as exc:
            QMessageBox.warning(self, "Nome de saída inválido", str(exc))
            self.custom_name_edit.setText(str(target_item.data(ROLE_CUSTOM_NAME) or ""))

    def _remove_selected_from_queue(self) -> None:
        for item in self.queue_list.selectedItems():
            row = self.queue_list.row(item)
            self.queue_list.takeItem(row)
        self._sync_watch_target_after_queue_change()

    def _clear_queue(self) -> None:
        self.queue_list.clear()
        self._sync_watch_target_after_queue_change()

    # --- Configuração de Saída ---
    def _on_output_mode_changed(self) -> None:
        fixed = self.fixed_dir_radio.isChecked()
        self.fixed_dir_edit.setEnabled(fixed)
        self.fixed_dir_browse_btn.setEnabled(fixed)
        self._save_settings_from_ui()

    def _browse_fixed_output_dir(self) -> None:
        start_dir = self.fixed_dir_edit.text().strip() or str(Path.home())
        chosen = QFileDialog.getExistingDirectory(self, "Escolher pasta de saída fixa", start_dir)
        if chosen:
            self.fixed_dir_edit.setText(chosen)

    # --- Recentes & 1-clique ---
    def _refresh_recent_list(self) -> None:
        self.recent_list.clear()
        for rec in self.settings.recent_projects:
            p = Path(rec.path)
            status_tag = "OK" if rec.last_status == "ok" else ("ERRO" if rec.last_status == "error" else "—")
            ts = f" • {rec.last_exported_at}" if rec.last_exported_at else ""
            text = f"[{status_tag}] {p.name}{ts}\n    {p}"
            item = QListWidgetItem(text)
            item.setData(Qt.ItemDataRole.UserRole, rec.path)
            item.setToolTip(f"{rec.path}\n{rec.last_summary}".strip())
            self.recent_list.addItem(item)

    def _selected_recent_path(self) -> Path | None:
        items = self.recent_list.selectedItems()
        if not items:
            return None
        return Path(items[0].data(Qt.ItemDataRole.UserRole))

    def _reexport_selected_recent(self) -> None:
        target = self._selected_recent_path()
        if target is None:
            if self.recent_list.count() == 0:
                return
            target = Path(self.recent_list.item(0).data(Qt.ItemDataRole.UserRole))
        if not target.is_file():
            QMessageBox.warning(self, APP_NAME, f'Arquivo não encontrado no disco:\n"{target}"')
            return
        self.add_files_to_queue([target])
        self._run_jobs([target], source="recent")

    def _on_recent_double_clicked(self, item: QListWidgetItem) -> None:
        p = Path(item.data(Qt.ItemDataRole.UserRole))
        if p.is_file():
            self.add_files_to_queue([p])

    def _add_selected_recent_to_queue(self) -> None:
        target = self._selected_recent_path()
        if target is not None and target.is_file():
            self.add_files_to_queue([target])

    def _remove_selected_recent(self) -> None:
        target = self._selected_recent_path()
        if target is None:
            return
        self.settings.recent_projects = [
            r for r in self.settings.recent_projects if Path(r.path) != target
        ]
        self.config_store.save(self.settings)
        self._refresh_recent_list()

    def _clear_recents(self) -> None:
        self.settings.recent_projects = []
        self.config_store.save(self.settings)
        self._refresh_recent_list()

    # --- Execução / Lote / Cancelamento ---
    def _start_batch_export(self) -> None:
        items = self._queued_items()
        if not items:
            QMessageBox.information(
                self,
                APP_NAME,
                "Adicione ou arraste pelo menos um arquivo .bbmodel antes de exportar.",
            )
            return
        self._run_jobs(items, source="queue")

    def _resolve_conflict_dialog(self, desired_out: Path, suggested_out: Path) -> tuple[str, str | None]:
        dlg = ConflictResolutionDialog(desired_out, suggested_out, self)
        if dlg.exec() != QDialog.DialogCode.Accepted:
            return ("cancel", None)
        return (dlg.chosen_action, dlg.chosen_name)

    def _run_jobs(self, items: list[Path | tuple[Path, str | None]], source: str = "queue") -> None:
        if self.queue_manager.is_running and source != "watch":
            QMessageBox.information(self, APP_NAME, "Já existe uma exportação em andamento.")
            return

        same_folder = self.same_dir_radio.isChecked()
        fixed_dir = self.fixed_dir_edit.text().strip()
        if not same_folder and not fixed_dir and not self.validate_chk.isChecked():
            QMessageBox.warning(self, APP_NAME, "Informe uma pasta de saída fixa ou selecione 'Salvar na mesma pasta'.")
            return

        validate = self.validate_chk.isChecked()
        verbose = self.verbose_chk.isChecked()
        configured_policy = str(self.conflict_policy_combo.currentData() or "ask")
        # Em Modo Watch, evita bloquear com modais a cada salvamento automático no Blockbench
        effective_policy = (
            ("rename" if configured_policy == "rename" else "overwrite")
            if source == "watch"
            else configured_policy
        )
        custom_name = self.custom_name_edit.text().strip() if len(items) == 1 else ""

        try:
            jobs = plan_batch_jobs(
                input_items=items,
                same_folder=same_folder,
                fixed_out_dir=fixed_dir,
                validate=validate,
                verbose=verbose,
                custom_name=custom_name or None,
                conflict_policy=effective_policy,
                source=source,
                resolve_conflict_cb=self._resolve_conflict_dialog,
            )
        except ValueError as exc:
            QMessageBox.warning(self, "Nome de saída inválido", str(exc))
            return

        if jobs is None or not jobs:
            return

        for j in jobs:
            if j.output_path is not None:
                j.output_path.parent.mkdir(parents=True, exist_ok=True)

        if source != "watch":
            self.warnings_list.clear()
            self.errors_list.clear()
            self.last_warnings = []
            self.last_errors = []
            self._update_diag_tab_titles()

        self.export_btn.setEnabled(False)
        self.cancel_btn.setEnabled(True)
        self.progress_bar.setRange(0, len(jobs))
        self.progress_bar.setValue(0)
        self.progress_bar.setFormat(f"Iniciando 0/{len(jobs)}...")
        self.queue_manager.set_custom_engine_path(self.settings.custom_engine_path)
        self.queue_manager.enqueue(jobs)

    def _on_job_started(self, idx: int, total: int, input_path: str) -> None:
        name = Path(input_path).name
        if total == 1:
            self.progress_bar.setRange(0, 0)  # barra indeterminada enquanto exporta arquivo único
        self.progress_bar.setFormat(f"Exportando ({idx}/{total}): {name}")

    def _on_queue_progress(self, done: int, total: int) -> None:
        if total > 1:
            self.progress_bar.setRange(0, total)
            self.progress_bar.setValue(done)

    def _on_job_finished(self, job: ExportJob, result: ExportResult) -> None:
        if result.status == "ok":
            self.card_groups.set_value(str(result.stats.groups_total))
            self.card_cubes.set_value(str(result.stats.cubes_total))
            self.card_textures.set_value(str(result.stats.textures_exported))
            self.card_anims.set_value(str(result.stats.animations_total))
            self.card_size.set_value(
                "— (validação)" if result.validated_only else _format_bytes_mb(result.output_size_bytes)
            )
            self.card_time.set_value(f"{result.elapsed_ms / 1000:.3f}s")
            self.card_ram.set_value(_format_bytes_mb(result.peak_rss_bytes))

            if result.output_path:
                self.last_output_dir = Path(result.output_path).parent
                self.open_dir_btn.setEnabled(self.last_output_dir.is_dir())
                self._append_log(f"[OK] {job.input_path.name} -> {result.output_path}")
            else:
                self._append_log(f"[OK] Validação sem avisos: {job.input_path.name}")

            summary = (
                f"{result.stats.groups_total} grupos, {result.stats.cubes_total} cubos, "
                f"{result.elapsed_ms / 1000:.3f}s, {_format_bytes_mb(result.peak_rss_bytes)}"
            )
            self.config_store.record_recent(
                self.settings,
                job.input_path,
                output_path=result.output_path or "",
                status="ok",
                summary=summary,
            )
        elif result.status == "error":
            err_msg = f"[{job.input_path.name}] {result.error or 'Erro desconhecido'}"
            self.last_errors.append(err_msg)
            item = QListWidgetItem(f"ERRO • {err_msg}")
            item.setForeground(QColor("#EF4444"))
            self.errors_list.addItem(item)
            self._append_log(f"[ERRO] {err_msg}")
            self.config_store.record_recent(
                self.settings,
                job.input_path,
                output_path=result.output_path or "",
                status="error",
                summary=result.error or "",
            )
        else:
            self._append_log(f"[CANCELADO] {job.input_path.name}")

        for w in result.warnings:
            msg = f"[{job.input_path.name}] {w}"
            self.last_warnings.append(msg)
            w_item = QListWidgetItem(f"AVISO • {msg}")
            w_item.setForeground(QColor("#D97706"))
            self.warnings_list.addItem(w_item)
            self._append_log(f"[AVISO] {msg}")

        if job.source == "watch":
            now_str = datetime.now().strftime("%H:%M:%S")
            self.watch_status_lbl.setText(
                f"Watch ({job.input_path.name}): {result.status.upper()} às {now_str}"
            )

        self._update_diag_tab_titles()
        self._refresh_recent_list()

    def _on_queue_finished(self, cancelled: bool, ok_count: int, err_count: int) -> None:
        self.export_btn.setEnabled(True)
        self.cancel_btn.setEnabled(False)
        self.progress_bar.setRange(0, 100)
        self.progress_bar.setValue(0 if cancelled else 100)

        if cancelled:
            self.progress_bar.setFormat("Exportação cancelada")
        elif err_count > 0:
            self.progress_bar.setFormat(f"Concluído com erros: {ok_count} OK, {err_count} falha(s)")
            self.diag_tabs.setCurrentIndex(1)
        elif len(self.last_warnings) > 0:
            self.progress_bar.setFormat(f"Concluído com {len(self.last_warnings)} aviso(s)")
        else:
            self.progress_bar.setFormat(f"Concluído: {ok_count} exportado(s)")

    def _update_diag_tab_titles(self) -> None:
        self.diag_tabs.setTabText(0, f"Avisos ({len(self.last_warnings)})")
        self.diag_tabs.setTabText(1, f"Erros ({len(self.last_errors)})")

    # --- Watch Mode ---
    def _on_queue_selection_changed(self) -> None:
        selected = self.queue_list.selectedItems()
        if len(selected) == 1:
            self.custom_name_edit.setText(str(selected[0].data(ROLE_CUSTOM_NAME) or ""))
        if self.watch_chk.isChecked():
            self._sync_watch_target_after_queue_change()

    def _sync_watch_target_after_queue_change(self) -> None:
        if not self.watch_chk.isChecked():
            return
        target = self._selected_or_first_queue_file()
        if target is None or not target.is_file():
            self.watcher.stop()
            self.watch_status_lbl.setText("Watch aguardando arquivo válido na fila")
            return
        if self.watcher.watched_path != target.resolve():
            self.watcher.start(target)
            self.watch_status_lbl.setText(f"Monitorando: {target.name}")

    def _on_watch_toggled(self, checked: bool) -> None:
        if not checked:
            self.watcher.stop()
            self.watch_status_lbl.setText("Watch inativo")
            return
        target = self._selected_or_first_queue_file()
        if target is None:
            QMessageBox.information(
                self,
                APP_NAME,
                "Adicione ou selecione um arquivo .bbmodel na fila para ativar o Modo Watch.",
            )
            self.watch_chk.setChecked(False)
            return
        self.watcher.start(target)
        self.watch_status_lbl.setText(f"Monitorando: {target.name}")
        self._append_log(f"[WATCH] Monitoramento iniciado (debounce 500ms): {target}")

    def _on_watch_triggered(self, path_str: str) -> None:
        target = Path(path_str)
        if not target.is_file():
            return
        if self.queue_manager.is_running:
            self._append_log(f"[WATCH] Alteração detectada em {target.name}, aguardando exportação atual...")
            return
        self._append_log(f"[WATCH] Alteração detectada em {target.name}, reexportando...")
        self.warnings_list.clear()
        self.errors_list.clear()
        self.last_warnings = []
        self.last_errors = []
        self._update_diag_tab_titles()
        self._run_jobs([target], source="watch")

    # --- Abrir pasta & Log ---
    def _open_last_output_folder(self) -> None:
        folder = self.last_output_dir
        if folder is None or not folder.is_dir():
            if not self.same_dir_radio.isChecked() and self.fixed_dir_edit.text().strip():
                cand = Path(self.fixed_dir_edit.text().strip())
                if cand.is_dir():
                    folder = cand
        if folder is not None and folder.is_dir():
            QDesktopServices.openUrl(QUrl.fromLocalFile(str(folder)))

    def _on_log_toggled(self, expanded: bool) -> None:
        self.log_view.setVisible(expanded)
        self.log_toggle_btn.setArrowType(
            Qt.ArrowType.DownArrow if expanded else Qt.ArrowType.RightArrow
        )

    def _append_log(self, line: str) -> None:
        ts = datetime.now().strftime("%H:%M:%S")
        self.log_view.appendPlainText(f"[{ts}] {line}")

    def _copy_log_to_clipboard(self) -> None:
        QGuiApplication.clipboard().setText(self.log_view.toPlainText())
