"""Testes unitários e de integração headless (QT_QPA_PLATFORM=offscreen) para a GUI."""

from __future__ import annotations

import json
import os
import sys
import tempfile
import unittest
from pathlib import Path, PurePosixPath, PureWindowsPath

os.environ.setdefault("QT_QPA_PLATFORM", "offscreen")

GUI_DIR = Path(__file__).resolve().parents[1]
REPO_ROOT = GUI_DIR.parent
if str(GUI_DIR) not in sys.path:
    sys.path.insert(0, str(GUI_DIR))

from PySide6.QtCore import QEventLoop, QTimer  # noqa: E402
from PySide6.QtWidgets import QApplication  # noqa: E402

from app.config import AppConfigStore  # noqa: E402
from app.engine import (  # noqa: E402
    build_cli_args,
    compute_output_path,
    locate_engine,
    next_available_output_path,
    parse_exporter_output,
    validate_and_normalize_output_name,
)
from app.icons import ensure_raster_icons  # noqa: E402
from app.main_window import (  # noqa: E402
    ROLE_CUSTOM_NAME,
    MainWindow,
    _collect_bbmodels_from_paths,
)
from app.runner import ExportJob, ExportQueueManager, WatchDebouncer, plan_batch_jobs  # noqa: E402

_APP = QApplication.instance() or QApplication(sys.argv)


class TestEngineAndPaths(unittest.TestCase):
    def test_parse_json_success_and_stderr_logs(self) -> None:
        payload = {
            "status": "ok",
            "validatedOnly": False,
            "inputPath": "/tmp/a.bbmodel",
            "outputPath": "/tmp/a.cpmproject",
            "outputSizeBytes": 12345,
            "stats": {
                "groupsTotal": 4,
                "cubesTotal": 8,
                "texturesExported": 2,
                "animationsTotal": 1,
            },
            "elapsedMs": 42.5,
            "peakRssBytes": 67108864,
            "warnings": ["aviso 1"],
        }
        res = parse_exporter_output(json.dumps(payload), "[INFO] etapa 1\n", 0)
        self.assertEqual(res.status, "ok")
        self.assertEqual(res.output_path, "/tmp/a.cpmproject")
        self.assertEqual(res.output_size_bytes, 12345)
        self.assertEqual(res.stats.groups_total, 4)
        self.assertEqual(res.stats.cubes_total, 8)
        self.assertEqual(res.stats.textures_exported, 2)
        self.assertEqual(res.stats.animations_total, 1)
        self.assertAlmostEqual(res.elapsed_ms, 42.5)
        self.assertEqual(res.peak_rss_bytes, 67108864)
        self.assertEqual(res.warnings, ["aviso 1"])
        self.assertIsNone(res.error)

    def test_parse_json_error_and_crash_fallback(self) -> None:
        err_payload = {
            "status": "error",
            "inputPath": "/tmp/bad.bbmodel",
            "error": "JSON malformado",
            "warnings": ["w1"],
        }
        res = parse_exporter_output(json.dumps(err_payload), "", 1)
        self.assertEqual(res.status, "error")
        self.assertEqual(res.error, "JSON malformado")
        self.assertEqual(res.warnings, ["w1"])

        fallback = parse_exporter_output("", "node: command not found", 127)
        self.assertEqual(fallback.status, "error")
        self.assertIn("node: command not found", fallback.error or "")

    def test_compute_output_path_linux_and_windows(self) -> None:
        # Linux / POSIX
        p_same = compute_output_path(
            "/home/user/projetos/meu_modelo.bbmodel",
            same_folder=True,
            path_cls=PurePosixPath,
        )
        self.assertEqual(p_same, PurePosixPath("/home/user/projetos/meu_modelo.cpmproject"))

        p_fixed = compute_output_path(
            "/home/user/projetos/meu_modelo.bbmodel",
            same_folder=False,
            fixed_out_dir="/home/user/cpm_exports",
            custom_name="skin_custom",
            path_cls=PurePosixPath,
        )
        self.assertEqual(p_fixed, PurePosixPath("/home/user/cpm_exports/skin_custom.cpmproject"))

        # Windows 10/11
        w_same = compute_output_path(
            r"C:\Users\Marco\Modelos\dragao.bbmodel",
            same_folder=True,
            path_cls=PureWindowsPath,
        )
        self.assertEqual(w_same, PureWindowsPath(r"C:\Users\Marco\Modelos\dragao.cpmproject"))

        w_fixed = compute_output_path(
            r"C:\Users\Marco\Modelos\dragao.bbmodel",
            same_folder=False,
            fixed_out_dir=r"D:\CPM\Saida",
            path_cls=PureWindowsPath,
        )
        self.assertEqual(w_fixed, PureWindowsPath(r"D:\CPM\Saida\dragao.cpmproject"))

    def test_locate_engine_priority_order(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "exportar.js").write_text("// stub", encoding="utf-8")
            fake_node = root / "node_custom"
            fake_node.write_text("#!/bin/sh\n", encoding="utf-8")
            fake_node.chmod(0o755)

            # (c) sem binário embarcado e sem PATH -> cai no custom_path
            eng_c = locate_engine(
                custom_path=str(fake_node),
                app_root=root,
                is_windows=False,
                which_fn=lambda _: None,
            )
            self.assertEqual(eng_c.mode, "custom")
            self.assertEqual(eng_c.executable, fake_node)

            # (b) com node no PATH -> tem prioridade sobre custom_path
            eng_b = locate_engine(
                custom_path=str(fake_node),
                app_root=root,
                is_windows=False,
                which_fn=lambda name: str(fake_node) if "node" in name else None,
            )
            self.assertEqual(eng_b.mode, "node_path")

            # (a) binário embarcado -> tem prioridade sobre tudo
            bundled = root / "cpm-exporter"
            bundled.write_text("#!/bin/sh\n", encoding="utf-8")
            bundled.chmod(0o755)
            eng_a = locate_engine(
                custom_path=str(fake_node),
                app_root=root,
                is_windows=False,
                which_fn=lambda name: str(fake_node) if "node" in name else None,
            )
            self.assertEqual(eng_a.mode, "bundled")
            self.assertEqual(eng_a.executable, bundled)

            # Windows .exe detection
            win_root = root / "win"
            win_root.mkdir()
            (win_root / "bin").mkdir()
            win_exe = win_root / "bin" / "cpm-exporter.exe"
            win_exe.write_bytes(b"MZ")
            eng_win = locate_engine(app_root=win_root, is_windows=True, which_fn=lambda _: None)
            self.assertEqual(eng_win.mode, "bundled")
            self.assertEqual(eng_win.executable, win_exe)

    def test_build_cli_args(self) -> None:
        args = build_cli_args(Path("/a/b.bbmodel"), Path("/c/d.cpmproject"), validate=False, verbose=True, use_json=True)
        self.assertEqual(args, ["/a/b.bbmodel", "/c/d.cpmproject", "--verbose", "--json"])
        val_args = build_cli_args(Path("/a/b.bbmodel"), Path("/c/d.cpmproject"), validate=True, verbose=False, use_json=True)
        self.assertEqual(val_args, ["/a/b.bbmodel", "--validate", "--json"])

    def test_output_name_sanitization_and_incremental_suffix(self) -> None:
        self.assertEqual(validate_and_normalize_output_name("meu_skin"), "meu_skin.cpmproject")
        self.assertEqual(validate_and_normalize_output_name("meu_skin.CPMPROJECT"), "meu_skin.cpmproject")

        for bad in ("", "   ", "skin:1", "a/b", "a\\b", "nome*invalido", "CON", "nul.cpmproject", "nome.", "a\x00b"):
            with self.assertRaises(ValueError):
                validate_and_normalize_output_name(bad)

        with tempfile.TemporaryDirectory() as tmp:
            d = Path(tmp)
            (d / "modelo.cpmproject").write_text("0", encoding="utf-8")
            (d / "modelo_1.cpmproject").write_text("1", encoding="utf-8")
            nxt = next_available_output_path(d / "modelo.cpmproject")
            self.assertEqual(nxt, d / "modelo_2.cpmproject")
            reserved = {str(d / "modelo_2.cpmproject")}
            nxt2 = next_available_output_path(d / "modelo.cpmproject", reserved=reserved)
            self.assertEqual(nxt2, d / "modelo_3.cpmproject")


class TestBatchWatchAndConfig(unittest.TestCase):
    def test_config_store_persistence_and_recents(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            store = AppConfigStore(config_dir=Path(tmp))
            s = store.load()
            self.assertTrue(s.same_folder_as_input)
            self.assertEqual(s.conflict_policy, "ask")
            s.projects_dir = str(Path(tmp) / "meus_bbmodels")
            s.same_folder_as_input = False
            s.fixed_output_dir = str(Path(tmp) / "exports")
            s.conflict_policy = "rename"
            s.validate_mode = True
            store.save(s)

            store.record_recent(s, Path(tmp) / "a.bbmodel", output_path="a.cpmproject", status="ok", summary="1 cubo")
            store.record_recent(s, Path(tmp) / "b.bbmodel", output_path="b.cpmproject", status="ok", summary="2 cubos")
            store.record_recent(s, Path(tmp) / "a.bbmodel", output_path="a.cpmproject", status="ok", summary="3 cubos")

            reloaded = store.load()
            self.assertEqual(reloaded.projects_dir, str(Path(tmp) / "meus_bbmodels"))
            self.assertFalse(reloaded.same_folder_as_input)
            self.assertEqual(reloaded.conflict_policy, "rename")
            self.assertTrue(reloaded.validate_mode)
            self.assertEqual(len(reloaded.recent_projects), 2)
            self.assertEqual(Path(reloaded.recent_projects[0].path).name, "a.bbmodel")
            self.assertEqual(reloaded.recent_projects[0].last_summary, "3 cubos")

            # Verifica migração de config antiga com auto_overwrite=True
            (Path(tmp) / "config.json").write_text('{"auto_overwrite": true}', encoding="utf-8")
            migrated = store.load()
            self.assertEqual(migrated.conflict_policy, "overwrite")

    def test_batch_queue_conflict_policies_overwrite_rename_and_skip(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            d = Path(tmp)
            f1 = d / "um.bbmodel"
            f2 = d / "dois.bbmodel"
            f3 = d / "tres.bbmodel"
            for f in (f1, f2, f3):
                f.write_text("{}", encoding="utf-8")
            (d / "um.cpmproject").write_text("old", encoding="utf-8")
            (d / "dois.cpmproject").write_text("old", encoding="utf-8")
            (d / "dois_1.cpmproject").write_text("old1", encoding="utf-8")

            # 1) Política 'overwrite': mantém exatamente os destinos originais
            jobs_ov = plan_batch_jobs(
                [f1, f2],
                same_folder=True,
                fixed_out_dir=None,
                validate=False,
                verbose=False,
                conflict_policy="overwrite",
            )
            self.assertEqual([j.output_path.name for j in jobs_ov], ["um.cpmproject", "dois.cpmproject"])

            # 2) Política 'rename': gera sufixo incremental sem colisão
            jobs_ren = plan_batch_jobs(
                [f1, f2, (f3, "dois")],  # f3 renomeado para colidir com dois.cpmproject
                same_folder=True,
                fixed_out_dir=None,
                validate=False,
                verbose=False,
                conflict_policy="rename",
            )
            self.assertEqual(
                [j.output_path.name for j in jobs_ren],
                ["um_1.cpmproject", "dois_2.cpmproject", "dois_3.cpmproject"],
            )

            # 3) Política 'ask': testa custom rename, skip e overwrite via callback
            decisions = iter([("rename", "um_custom"), ("skip", None)])
            jobs_ask = plan_batch_jobs(
                [f1, f2, f3],
                same_folder=True,
                fixed_out_dir=None,
                validate=False,
                verbose=False,
                conflict_policy="ask",
                resolve_conflict_cb=lambda _d, _s: next(decisions),
            )
            self.assertEqual(
                [(j.input_path.name, j.output_path.name) for j in jobs_ask],
                [("um.bbmodel", "um_custom.cpmproject"), ("tres.bbmodel", "tres.cpmproject")],
            )

            # 4) Política 'ask': cancel retorna None
            jobs_cancel = plan_batch_jobs(
                [f1, f2],
                same_folder=True,
                fixed_out_dir=None,
                validate=False,
                verbose=False,
                conflict_policy="ask",
                resolve_conflict_cb=lambda _d, _s: ("cancel", None),
            )
            self.assertIsNone(jobs_cancel)

    def test_watch_debouncer_coalesces_events(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            target = Path(tmp) / "watch_me.bbmodel"
            target.write_text("v1", encoding="utf-8")

            debouncer = WatchDebouncer(debounce_ms=120)
            triggers: list[str] = []
            debouncer.triggered.connect(triggers.append)
            debouncer.start(target)

            # Dispara 4 alterações rápidas dentro da janela de debounce
            debouncer.notify_external_change(target)
            debouncer.notify_external_change(target)
            debouncer.notify_external_change(target)
            debouncer.notify_external_change(target)

            loop = QEventLoop()
            QTimer.singleShot(300, loop.quit)
            loop.exec()
            debouncer.stop()

            self.assertEqual(len(triggers), 1)
            self.assertEqual(Path(triggers[0]), target.resolve())

    def test_collect_bbmodels_and_icons(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            sub = Path(tmp) / "sub"
            sub.mkdir()
            valid = sub / "modelo.bbmodel"
            other = sub / "ignorar.txt"
            valid.write_text("{}", encoding="utf-8")
            other.write_text("x", encoding="utf-8")
            found = _collect_bbmodels_from_paths([str(tmp)])
            self.assertEqual(found, [valid.resolve()])

        png_out, ico_out = ensure_raster_icons()
        self.assertTrue(png_out.is_file() and png_out.stat().st_size > 100)
        self.assertTrue(ico_out.is_file() and ico_out.stat().st_size > 100)

    def test_qprocess_real_export_and_mainwindow_headless(self) -> None:
        fixture = REPO_ROOT / "test" / "fixtures" / "modelo_pequeno.bbmodel"
        if not fixture.is_file():
            self.skipTest("Fixture modelo_pequeno.bbmodel ausente.")

        with tempfile.TemporaryDirectory() as tmp:
            out_file = Path(tmp) / "gui_out.cpmproject"
            mgr = ExportQueueManager()
            finished_results = []
            mgr.job_finished.connect(lambda _j, r: finished_results.append(r))

            loop = QEventLoop()
            mgr.queue_finished.connect(lambda *_args: loop.quit())
            QTimer.singleShot(8000, loop.quit)

            mgr.enqueue([ExportJob(input_path=fixture, output_path=out_file, verbose=True)])
            loop.exec()

            self.assertEqual(len(finished_results), 1)
            res = finished_results[0]
            self.assertEqual(res.status, "ok", f"Erro no QProcess: {res.error}")
            self.assertTrue(out_file.is_file() and out_file.stat().st_size > 0)

            # Testa construção headless da MainWindow, Pasta dos projetos e renomeação por item na fila
            proj_dir = Path(tmp) / "projetos"
            proj_dir.mkdir()
            win = MainWindow(config_store=AppConfigStore(config_dir=Path(tmp) / "cfg"))
            win.projects_dir_edit.setText(str(proj_dir))
            self.assertEqual(win._resolve_browse_start_dir(), str(proj_dir))

            win.add_files_to_queue([fixture])
            self.assertEqual(win.queue_list.count(), 1)
            item = win.queue_list.item(0)
            norm = win.set_queue_item_custom_name(item, "personagem_v2")
            self.assertEqual(norm, "personagem_v2.cpmproject")
            self.assertEqual(item.data(ROLE_CUSTOM_NAME), "personagem_v2.cpmproject")
            self.assertIn("personagem_v2.cpmproject", item.text())
            self.assertEqual(win._queued_items(), [(fixture, "personagem_v2.cpmproject")])

            win._on_job_finished(ExportJob(input_path=fixture, output_path=out_file), res)
            self.assertEqual(win.card_cubes.value_lbl.text(), str(res.stats.cubes_total))
            win.close()


if __name__ == "__main__":
    unittest.main()
