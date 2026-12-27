"""Images of a card: storing, listing, removing and who may do it. Of secure cards: test_secure.py."""
import json
import os
import subprocess
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from test_kanban import SCRIPT, Case  # noqa: E402

PNG = b"\x89PNG\r\n\x1a\n" + b"p" * 20
PICTURES = {"a b.png": PNG, "photo.JPEG": b"\xff\xd8\xff\xe0jpeg", "x.gif": b"GIF89a.", "y.webp": b"RIFF\n\0\0\0WEBPVP8 "}


class Images(Case):
    def setUp(self):
        super().setUp()
        self.board("add", "First", "--column", "tasks")
        self.board("link", 1, "--terminal", "t1", "--session", "11111111-1111-4111-8111-111111111111")

    def file(self, name="a b.png", data=PNG):
        path = os.path.join(self.home, name)
        with open(path, "wb") as f:
            f.write(data)
        return path

    def folder(self, card_id=1):
        return os.path.join(self.home, "app", "data", "kanban", "images", "sp1", str(card_id))

    def stored(self, card_id=1):
        return sorted(os.listdir(self.folder(card_id))) if os.path.isdir(self.folder(card_id)) else None

    def files(self, card_id=1):
        return [x["file"] for x in self.card(card_id)["images"]]

    def test_copies_are_stored_and_the_agent_reads_where_they_are(self):
        originals = [self.file(name, data) for name, data in PICTURES.items()]
        self.board("image", 1, "add", *originals)
        files = self.files()
        self.assertEqual([f.rsplit(".", 1)[1] for f in files], ["png", "jpg", "gif", "webp"])
        self.assertTrue(files[0].startswith("a-b-"))
        self.assertEqual(sorted(files), self.stored())
        for path in originals:
            os.unlink(path)
        text = self.agent()
        self.assertIn("Images (4)", text)
        self.assertIn(os.path.join(self.folder(), files[0]), text)
        with open(os.path.join(self.folder(), files[0]), "rb") as f:
            self.assertEqual(f.read(), PNG)

    def test_what_isnt_an_image_is_refused_and_changes_nothing(self):
        good = self.file()
        for bad, code in ((self.file("text.png", b"hello"), "not-an-image"), (os.path.join(self.home, "none.png"), "no-file"), (self.home, "no-file"),
                          (self.file("big.png", PNG + bytes(20 << 20)), "too-large")):
            self.assertEqual(self.board("image", 1, "add", good, bad, ok=False)["error"]["code"], code)
        self.assertEqual((self.files(), self.stored()), ([], None))
        self.assertEqual(self.board("add", "New", "--image", self.file("text.png", b"x"), ok=False)["error"]["code"], "not-an-image")
        self.assertEqual(len(self.board("ls")["cards"]), 1)

    def test_a_removed_image_and_a_deleted_card_leave_no_file(self):
        self.board("image", 1, "add", self.file(), self.file(), self.file())
        first, second, third = self.files()
        self.board("image", 1, "rm", "1", third)
        self.assertEqual((self.files(), self.stored()), ([second], [second]))
        self.assertEqual(self.board("image", 1, "rm", "2", ok=False)["error"]["code"], "no-image")
        self.board("image", 1, "rm", "1")
        self.assertEqual(self.stored(), [])  # the folder stays: a container can have it
        new = self.board("add", "Second", "--image", self.file())["id"]
        self.assertEqual(self.stored(new), self.files(new))
        self.board("rm", new)
        self.assertIsNone(self.stored(new))

    def test_an_agent_attaches_images_and_removes_only_those(self):
        self.board("image", 1, "add", self.file())
        self.assertIn("Images (2)", self.agent("image", "add", self.file("shot.png")))
        self.assertIn("the user's", self.agent("image", "rm", "1", ok=False))
        self.agent("image", "rm", "2")
        self.assertEqual([x["by"] for x in self.card()["images"]], ["you"])
        idea = json.loads(self.agent("--json", "idea", "Other", "--project", self.home, "--image", self.file()))
        self.assertEqual(self.stored(idea["id"]), self.files(idea["id"]))

    def test_a_card_from_before_images_has_none(self):
        path = os.path.join(self.boards, "sp1.json")
        with open(path) as f:
            board = json.load(f)
        del board["cards"][0]["images"]
        with open(path, "w") as f:
            json.dump(board, f)
        self.assertNotIn("Images", self.agent())
        self.board("image", 1, "add", self.file())
        self.assertEqual(len(self.files()), 1)

    def test_the_bytes_come_in_and_go_out_as_they_are_for_a_board_on_another_machine(self):
        def run(*args, data=None):
            return subprocess.run([sys.executable, "-I", SCRIPT, "board", "--space", "sp1", "image", "1", *args], input=data, capture_output=True, env=self.env())
        data = PNG + bytes(range(256))
        self.assertEqual(run("add", "--stdin", "from here.png", data=data).returncode, 0)
        [file] = self.files()
        self.assertTrue(file.startswith("from-here-"))
        self.assertEqual(run("cat", file).stdout, data)
        self.assertEqual(run("cat", "../../../boards/sp1.json").returncode, 1)


if __name__ == "__main__":
    unittest.main()
