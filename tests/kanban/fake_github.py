"""A GitHub for the tests: what gh answers, from data in this process. Nothing reaches the network."""
import json
import re
import subprocess
import urllib.parse


class FakeGitHub:
    """Two accounts are logged in, `me` (active) and `work`. `run` has the signature of run_gh()."""

    def __init__(self):
        self.accounts = {"me": "token-me", "work": "token-work"}
        self.repos, self.asked, self.down, self.clock = {}, [], None, 0
        self.refuse = {}  # method -> the status it is refused with
        self.lose = False  # the next comment is posted, but its answer gets lost

    def repo(self, name, private=False, readers=("me", "work"), push=("me",)):
        self.repos[name] = {"id": len(self.repos) + 1, "private": private, "readers": readers, "push": push, "issues": {}, "comments": {}}
        return name

    def at(self):
        """Later than the link was made, and later each time."""
        self.clock += 1
        return f"2099-01-01T00:{self.clock // 60:02}:{self.clock % 60:02}Z"

    def issue(self, repo, title="A bug", body="It fails.", by="bob", opened=None, assignees=(), labels=(), **more):
        issues, at = self.repos[repo]["issues"], opened or self.at()
        number = len(issues) + 1
        issues[number] = {"number": number, "title": title, "body": body, "user": {"login": by, "type": "User"}, "state": "open", "created_at": at,
                          "updated_at": at, "assignees": [{"login": a} for a in assignees], "labels": [{"name": x} for x in labels], **more}
        return number

    def change(self, repo, number, **more):
        self.repos[repo]["issues"][number].update({"updated_at": self.at(), **more})

    def comment(self, repo, number, by, body, kind="User"):
        self.clock += 1
        comments = self.repos[repo]["comments"].setdefault(number, [])
        at = self.at()
        comments.append({"id": 1000 + self.clock, "user": {"login": by, "type": kind}, "body": body, "created_at": at, "updated_at": at})
        return comments[-1]

    def edit(self, comment, body):
        comment.update({"body": body, "updated_at": self.at()})

    def comments(self, repo, number=1):
        return self.repos[repo]["comments"].get(number, [])

    # ------------------------------------------------------------------ gh

    def run(self, *args, token=None, data=None):
        def answer(value=None, code=0, says=""):
            return subprocess.CompletedProcess(args, code, "" if value is None else value if isinstance(value, str) else json.dumps(value), says)

        if args[:2] == ("auth", "status"):
            return answer("".join(f"  ✓ Logged in to github.com account {a} (hosts.yml)\n" for a in self.accounts), 0 if self.accounts else 1)
        if args[:2] == ("auth", "token"):
            return answer(self.accounts.get(args[-1], "") + "\n")
        path, method = args[1], args[args.index("-X") + 1]
        self.asked.append((method, path, token))
        if self.down or method in self.refuse:
            status = self.down or self.refuse[method]
            return answer({"message": f"No, {status}"}, 1, f"gh: No, {status} (HTTP {status})")
        account = next((a for a, t in self.accounts.items() if t == token), None)
        url = urllib.parse.urlsplit(path)
        query = {k: v[0] for k, v in urllib.parse.parse_qs(url.query).items()}
        name, rest = re.fullmatch(r"repos/([^/]+/[^/]+)/?(.*)", url.path).groups()
        repo = next((r for n, r in self.repos.items() if n.lower() == name.lower()), None)
        name = next((n for n in self.repos if n.lower() == name.lower()), name)
        if not repo or (repo["private"] and account not in repo["readers"]):
            return answer({"message": "Not Found"}, 1, "gh: Not Found (HTTP 404)")
        if not rest:
            return answer({"id": repo["id"], "full_name": name, "private": repo["private"], "owner": {"login": name.split("/")[0]}, "has_issues": True,
                           "permissions": {"push": account in repo["push"]}})
        if rest == "issues":
            found = [i for i in repo["issues"].values() if (query["state"] == "all" or i["state"] == "open") and i["updated_at"] >= query.get("since", "")]
            return answer(json.dumps(found[:1]) + json.dumps(found[1:]))  # as pages of an older gh
        number = int(rest.split("/")[1])
        if number not in repo["issues"]:
            return answer({"message": "Not Found"}, 1, "gh: Not Found (HTTP 404)")
        if rest.endswith("/comments"):
            if method == "POST":
                made = self.comment(name, number, account, json.loads(data)["body"])
                lost, self.lose = self.lose, False
                return answer({"message": "Bad gateway"}, 1, "gh: Bad gateway (HTTP 502)") if lost else answer(made)
            return answer(self.comments(name, number))
        if method == "PATCH":
            self.change(name, number, **json.loads(data), closed_at=self.at())
        return answer(repo["issues"][number])
