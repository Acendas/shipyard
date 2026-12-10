"""Every Python file of the plugin compiles without a SyntaxWarning.

Run: python -m pytest tests/test_python_sources.py
"""
import unittest
import warnings
from pathlib import Path

PLUGIN = Path(__file__).resolve().parent.parent


class TestPythonSources(unittest.TestCase):
    def test_every_python_file_compiles_without_a_syntax_warning(self):
        problems = []
        for path in sorted(PLUGIN.rglob('*.py')):
            if '__pycache__' in path.parts:
                continue
            with warnings.catch_warnings():
                warnings.simplefilter('error', SyntaxWarning)
                try:
                    compile(path.read_text(encoding='utf-8'), str(path), 'exec')
                except SyntaxError as e:
                    problems.append(f'{path.relative_to(PLUGIN)}:{e.lineno}: {e.msg}')
        self.assertEqual(problems, [])


if __name__ == '__main__':
    unittest.main()
