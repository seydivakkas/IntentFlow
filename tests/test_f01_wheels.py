"""Synthetic wheel archives exercise only local evidence, never real inference."""
import importlib.util
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from zipfile import ZipFile

spec = importlib.util.spec_from_file_location("f01_wheels", Path(__file__).resolve().parents[1] / "scripts/f01_wheels.py")
wheels = importlib.util.module_from_spec(spec)
spec.loader.exec_module(wheels)


class WheelEvidenceTests(unittest.TestCase):
    def setUp(self):
        self.temp = TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.directory = self.root / "wheelhouse"
        self.directory.mkdir()
        self.requirements = self.root / "requirements.txt"
        self.requirements.write_text("Demo_Package==1.0\n", encoding="utf-8")
        self.manifest = self.root / "wheels.json"
        self.lock = self.root / "install.lock.txt"
        self.args = (self.directory, self.requirements, self.manifest, self.lock)

    def wheel(self, filename="demo_package-1.0-py3-none-any.whl", version="1.0", extra=""):
        path = self.directory / filename
        with ZipFile(path, "w") as archive:
            archive.writestr("demo_package-1.0.dist-info/METADATA", f"Name: Demo-Package\nVersion: {version}\n\n{extra}")
        return path

    def test_record_and_verify(self):
        self.wheel()
        rows = wheels.record(*self.args)
        self.assertEqual(wheels.verify(*self.args), rows)
        self.assertIn("demo-package==1.0 --hash=sha256:", self.lock.read_text())

    def test_changed_wheel(self):
        self.wheel()
        wheels.record(*self.args)
        self.wheel(extra="changed")
        with self.assertRaisesRegex(ValueError, "WHEEL_MANIFEST_MISMATCH"):
            wheels.verify(*self.args)

    def test_changed_lock(self):
        self.wheel()
        wheels.record(*self.args)
        self.lock.write_text("tampered")
        with self.assertRaisesRegex(ValueError, "WHEEL_LOCK_MISMATCH"):
            wheels.verify(*self.args)

    def test_missing_wheel(self):
        with self.assertRaisesRegex(ValueError, "WHEEL_MISSING"):
            wheels.record(*self.args)

    def test_wrong_version(self):
        self.wheel(version="2.0")
        with self.assertRaisesRegex(ValueError, "UNEXPECTED_OR_DUPLICATE_WHEEL"):
            wheels.record(*self.args)

    def test_duplicate_wheel(self):
        self.wheel()
        self.wheel(filename="other.whl")
        with self.assertRaisesRegex(ValueError, "UNEXPECTED_OR_DUPLICATE_WHEEL"):
            wheels.record(*self.args)

    def test_unpinned_requirement(self):
        self.requirements.write_text("demo-package>=1.0")
        with self.assertRaisesRegex(ValueError, "UNPINNED_REQUIREMENT"):
            wheels.record(*self.args)


if __name__ == "__main__":
    unittest.main()
