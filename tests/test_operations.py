"""Failure-path and safety checks for production backup tooling; no external services."""
import importlib.util
import io
import json
from pathlib import Path
import subprocess
import tarfile
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("operations", Path(__file__).parents[1] / "deploy/operations.py")
ops = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ops)


class OperationsTests(unittest.TestCase):
    def test_health_wait_retries_startup_connection_resets_and_has_a_limit(self):
        with patch.object(ops, "request", side_effect=[ConnectionResetError(), b"Healthy"]), patch.object(ops.time, "sleep"):
            ops.wait_for_health("http://127.0.0.1:1234", attempts=2)
        with patch.object(ops, "request", side_effect=ConnectionResetError()), patch.object(ops.time, "sleep"):
            with self.assertRaisesRegex(RuntimeError, "did not become healthy"):
                ops.wait_for_health("http://127.0.0.1:1234", attempts=2)

    def test_memory_reports_host_megabytes_and_only_know_balls_containers(self):
        meminfo = "MemTotal:        2014000 kB\nMemFree:  100000 kB\nMemAvailable:     512000 kB\nSwapTotal:  1048576 kB\nSwapFree:  524288 kB\n"
        stats = b'{"Name":"knowball-site-1","MemUsage":"150MiB / 320MiB","MemPerc":"46.88%","CPUPerc":"0.10%"}\n'
        with patch.object(Path, "read_text", return_value=meminfo), \
                patch.object(ops, "compose", return_value=subprocess.CompletedProcess([], 0, b"abc123\n", b"")), \
                patch.object(ops, "run", return_value=subprocess.CompletedProcess([], 0, stats, b"")) as run:
            memory = ops.memory(Path("/srv/know-ball"))
        self.assertEqual({"totalMb": 1966, "availableMb": 500, "swapTotalMb": 1024, "swapUsedMb": 512}, memory["host"])
        self.assertEqual([{"name": "knowball-site-1", "memUsage": "150MiB / 320MiB", "memPercent": "46.88%", "cpuPercent": "0.10%"}],
                         memory["containers"])
        # docker stats is asked about Know Ball's own containers only, never the other apps on the VM.
        self.assertEqual(["docker", "stats", "--no-stream", "--format", "{{json .}}", "abc123"], run.call_args.args[0])

    def test_missing_crontab_is_reportable_and_installed_for_backup_action(self):
        with patch.object(ops.shutil, "which", return_value=None):
            with self.assertRaisesRegex(RuntimeError, "crontab is not installed"):
                ops.cron_text()
        with patch.object(ops.shutil, "which", side_effect=[None, "/usr/bin/apt-get", "/usr/bin/sudo", "/usr/bin/crontab"]), patch.object(ops, "run") as run:
            ops.ensure_cron()
            self.assertEqual(run.call_count, 3)

    def test_cron_install_is_idempotent_and_preserves_other_jobs(self):
        other = "0 2 * * * /usr/local/bin/other-backup\n"
        root = Path("/home/deploy/know-ball")
        first = ops.managed_cron(other, root, root / "operations.py")
        self.assertEqual(first, ops.managed_cron(first, root, root / "operations.py"))
        self.assertIn(other.strip(), first)
        self.assertEqual(first.count(ops.BEGIN), 1)

    def test_cron_refuses_malformed_blocks_and_percent_paths(self):
        for existing, root in [(ops.BEGIN, Path("/tmp/a")), ("", Path("/tmp/a%b"))]:
            with self.assertRaises(RuntimeError):
                ops.managed_cron(existing, root, root / "operations.py")

    def test_failed_dump_never_publishes_or_prunes_a_backup(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            def compose(*args, **kwargs):
                if "pg_dump" in args:
                    kwargs["stdout"].write(b"partial")
                    raise RuntimeError("dump failed")
                return subprocess.CompletedProcess([], 0, b"site-id", b"")
            inspected = [{"Config": {"Image": "ghcr.io/natezimm/know-ball:" + "a" * 40}}]
            with patch.object(ops, "compose", side_effect=compose), patch.object(ops, "run", return_value=subprocess.CompletedProcess([], 0, json.dumps(inspected).encode(), b"")), patch.object(ops, "prune") as prune:
                with self.assertRaisesRegex(RuntimeError, "dump failed"):
                    ops.backup(root)
                prune.assert_not_called()
            self.assertEqual(list((root / "backups").iterdir()), [])

    def test_restore_rejects_tampering_before_starting_docker(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            for name in ("database.dump", "photos.tar.gz"):
                (root / name).write_bytes(b"backup")
            manifest = {"version": 1, "image": "ghcr.io/natezimm/know-ball:" + "a" * 40,
                        "sha256": {n: ops.digest(root / n) for n in ("database.dump", "photos.tar.gz")}}
            (root / "manifest.json").write_text(json.dumps(manifest))
            (root / "database.dump").write_bytes(b"tampered")
            with patch.object(ops, "run") as run:
                with self.assertRaisesRegex(RuntimeError, "checksum"):
                    ops.restore(root)
                run.assert_not_called()

    def test_media_extract_rejects_traversal_and_links(self):
        for name, kind in [("photos/../../escape", tarfile.REGTYPE), ("photos/link", tarfile.SYMTYPE)]:
            with tempfile.TemporaryDirectory() as temp:
                root = Path(temp)
                archive = root / "photos.tar.gz"
                with tarfile.open(archive, "w:gz") as out:
                    item = tarfile.TarInfo(name)
                    item.type = kind
                    item.linkname = "/etc/passwd" if kind == tarfile.SYMTYPE else ""
                    out.addfile(item, io.BytesIO(b""))
                with self.assertRaises(RuntimeError):
                    ops.extract_photos(archive, root / "restore")

    def test_retention_leaves_unrelated_and_incomplete_directories(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            for name in ("unrelated", "knowball-20200101T000000Z-12345678"):
                (root / name).mkdir()
            ops.prune(root, ops.dt.datetime(2030, 1, 1, tzinfo=ops.UTC))
            self.assertEqual(len(list(root.iterdir())), 2)

    def test_retention_keeps_complete_bundles_for_seven_days(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            now = ops.dt.datetime(2030, 1, 30, tzinfo=ops.UTC)
            for name, age in (("knowball-20300122T000000Z-00000008", 8), ("knowball-20300124T000000Z-00000006", 6)):
                bundle = root / name
                bundle.mkdir()
                for part in ("manifest.json", "database.dump", "photos.tar.gz"):
                    (bundle / part).write_text("x")
                stamp = now.timestamp() - age * 86400
                ops.os.utime(bundle, (stamp, stamp))
            ops.prune(root, now)
            self.assertEqual([path.name for path in root.iterdir()], ["knowball-20300124T000000Z-00000006"])
            self.assertEqual(ops.RETENTION_DAYS, 7)


if __name__ == "__main__":
    unittest.main()
