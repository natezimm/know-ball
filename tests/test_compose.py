"""Checks the production compose file; no Docker needed."""
from pathlib import Path
import re
import unittest

COMPOSE = Path(__file__).parents[1] / "deploy/docker-compose.yml"


def services(text):
    """Each service's own lines, keyed by name."""
    body = re.search(r"^services:\n(.*?)(?=^\S|\Z)", text, re.M | re.S).group(1)
    parts = re.split(r"^  ([\w-]+):\n", body, flags=re.M)
    return dict(zip(parts[1::2], parts[2::2]))


class ComposeTests(unittest.TestCase):
    def test_every_know_ball_container_has_a_memory_limit(self):
        # The VM is shared: .NET sizes its heap to the container's limit, or to the whole machine without one.
        ours = {name: lines for name, lines in services(COMPOSE.read_text()).items() if "know-ball:" in lines}
        self.assertEqual({"site", "importer"}, set(ours))
        for name, lines in ours.items():
            with self.subTest(service=name):
                self.assertRegex(lines, r"(?m)^    mem_limit: \d+m$")


if __name__ == "__main__":
    unittest.main()
