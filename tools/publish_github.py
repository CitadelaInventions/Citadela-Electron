"""Publish Citadela's source and verified Windows build to GitHub."""

import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile

from publish_desktop import verify_windows_x64


ROOT = Path(__file__).resolve().parents[1]
DEFAULT_REPOSITORY = "CitadelaInventions/Citadela-Electron"
REPOSITORY_CONFIG = "citadela.publishRepository"
SOURCE_PATHS = (
    ".gitignore", ".nvmrc", "LOCAL_AI.md", "README.md", "README.bg.md", "assets", "contra", "electron",
    "licenses", "package.json", "package-lock.json", "src", "tools", "vite.config.js",
)


def command(args, return_errors=False):
    env = {**os.environ, "GH_PROMPT_DISABLED": "1", "GIT_TERMINAL_PROMPT": "0"}
    result = subprocess.run(args, cwd=ROOT, env=env, text=True, encoding="utf-8",
                            errors="replace", capture_output=True)
    if result.returncode and not return_errors:
        detail = (result.stderr or result.stdout).strip()
        raise RuntimeError(detail or f"{Path(args[0]).name} exited with code {result.returncode}.")
    return result


def github_cli():
    if executable := shutil.which("gh"):
        return Path(executable)
    local = Path(os.environ.get("LOCALAPPDATA", "")) / "CitadelaBuild/github-cli/bin/gh.exe"
    if local.is_file():
        return local
    raise RuntimeError("Install GitHub CLI and sign in with gh auth login before publishing.")


def git(*args, gh=None, return_errors=False):
    options = [
        "-c", "credential.helper=",
        "-c", f'credential.https://github.com.helper=!"{gh.as_posix()}" auth git-credential',
    ] if gh else []
    return command(["git", *options, *args], return_errors)


def github_json(gh, *args, missing=()):
    result = command([str(gh), *args], return_errors=True)
    if result.returncode:
        if any(message in result.stderr.lower() for message in missing):
            return None
        raise RuntimeError(result.stderr.strip() or "GitHub CLI could not complete the request.")
    return json.loads(result.stdout)


def windows_assets():
    package = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))
    version = package["version"]
    product = package["build"]["productName"]
    assets = [ROOT / "release" / f"{product} {version}.exe",
              ROOT / "release" / f"{product} Setup {version}.exe",
              ROOT / "release" / f"Citadela Contra {version}.exe",
              ROOT / "release" / f"Citadela Contra Remote Setup {version}.exe"]
    verify_windows_x64(ROOT / "release" / "win-unpacked" / f"{product}.exe")
    for path in assets:
        if not path.is_file():
            raise RuntimeError(f"Missing {path.name}. Run tools/workflow.py to build it first.")
        # NSIS launchers are 32-bit executables that contain the x64 Electron app.
        with path.open("rb") as file:
            if file.read(2) != b"MZ":
                raise RuntimeError(f"{path.name} has an invalid Windows executable header.")
    return version, assets


def ensure_repository(gh, repository, identity, setup):
    fields = "nameWithOwner,isEmpty,defaultBranchRef,viewerPermission"
    repo = github_json(gh, "repo", "view", repository, "--json", fields,
                       missing=("could not resolve to a repository", "not_found", "http 404"))
    if repo is None:
        if not setup or repository.split("/")[0].casefold() != identity["login"].casefold():
            raise RuntimeError(f"Cannot access {repository}. Check the signed-in GitHub account.")
        print(f"Creating private repository {repository}...", flush=True)
        command([str(gh), "repo", "create", repository, "--private",
                 "--description", "Citadela Electron circuit editor and simulator"])
        repo = github_json(gh, "repo", "view", repository, "--json", fields)
    if repo["viewerPermission"] not in {"ADMIN", "MAINTAIN", "WRITE"}:
        raise RuntimeError(f"The signed-in account does not have write access to {repository}.")
    return repo


def sync_source(gh, repository, repo, identity, version):
    branch = (repo["defaultBranchRef"] or {}).get("name") or "main"
    url = f"https://github.com/{repository}.git"
    if not (ROOT / ".git").exists():
        if not repo["isEmpty"]:
            raise RuntimeError(f"{repository} already contains commits. Use its Git checkout for publishing.")
        git("init", "--initial-branch", branch)
    top = Path(git("rev-parse", "--show-toplevel").stdout.strip())
    if top.resolve() != ROOT.resolve() or git("branch", "--show-current").stdout.strip() != branch:
        raise RuntimeError(f"Publish from the project's {branch} branch.")
    remote = git("remote", "get-url", "origin", return_errors=True)
    if remote.returncode:
        git("remote", "add", "origin", url)
    elif remote.stdout.strip().removesuffix(".git").casefold() != url.removesuffix(".git").casefold():
        raise RuntimeError("The origin remote points to a different repository.")
    if not repo["isEmpty"]:
        git("fetch", "--no-tags", url, f"refs/heads/{branch}", gh=gh)
        ahead = git("merge-base", "--is-ancestor", "FETCH_HEAD", "HEAD", return_errors=True)
        if ahead.returncode:
            raise RuntimeError("GitHub has commits missing locally. Sync those changes before publishing.")
    if git("diff", "--cached", "--name-only").stdout.strip():
        raise RuntimeError("The Git index already has staged changes. Commit or unstage them before publishing.")
    git("add", "-A", "--", *SOURCE_PATHS)
    if git("diff", "--cached", "--name-only").stdout.strip():
        login = identity["login"]
        email = f'{identity["id"]}+{login}@users.noreply.github.com'
        git("-c", f"user.name={login}", "-c", f"user.email={email}",
            "commit", "-m", f"Update Citadela Electron {version}")
    commit = git("rev-parse", "HEAD").stdout.strip()
    git("push", "origin", f"HEAD:refs/heads/{branch}", gh=gh)
    print(f"Source pushed to {repository} at {commit[:12]}.", flush=True)
    return commit


def file_digest(path):
    with path.open("rb") as file:
        return f"sha256:{hashlib.file_digest(file, 'sha256').hexdigest()}"


def download_name(path):
    return path.name.replace(" ", "-")


def release_view(gh, repository, tag):
    return github_json(gh, "release", "view", tag, "--repo", repository,
                       "--json", "assets,isDraft,url", missing=("release not found", "http 404"))


def pending_assets(release, assets):
    uploaded = {asset["name"]: asset for asset in (release or {}).get("assets", [])}
    pending = []
    for path in assets:
        remote = uploaded.get(download_name(path))
        if remote is None:
            pending.append(path)
        elif remote.get("digest") != file_digest(path):
            raise RuntimeError(f"{path.name} differs from the GitHub asset. Increment the app version for a new build.")
    return pending


def publish_release(gh, repository, tag, commit, version, assets, release):
    if release is None:
        tag_commit = github_json(gh, "api", f"repos/{repository}/commits/{tag}",
                                 missing=("http 404", "http 422"))
        if tag_commit and tag_commit.get("sha") != commit:
            raise RuntimeError(f"{tag} already points to another commit on GitHub.")
        package = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))
        changes = package.get("citadelaReleaseNotes", [])
        with tempfile.TemporaryDirectory(prefix="citadela-release-notes-") as staging:
            notes = Path(staging) / "notes.md"
            body = "\n".join(f"- {line}" for line in changes) if changes else "Windows 11 x64 portable app and installer."
            notes.write_text(body + "\n", encoding="utf-8")
            command([str(gh), "release", "create", tag, "--repo", repository, "--draft",
                     "--target", commit, "--title", f"Citadela Electron {version}",
                     "--notes-file", str(notes)])
        release = release_view(gh, repository, tag)
    remaining = pending_assets(release, assets)
    if remaining:
        with tempfile.TemporaryDirectory(prefix="github-assets-", dir=ROOT / "release") as staging:
            for path in remaining:
                download = Path(staging) / download_name(path)
                try:
                    os.link(path, download)
                except OSError:
                    shutil.copyfile(path, download)
                print(f"Uploading {download.name}...", flush=True)
                command([str(gh), "release", "upload", tag, str(download), "--repo", repository])
    release = release_view(gh, repository, tag)
    if pending_assets(release, assets):
        raise RuntimeError("GitHub did not report all Windows assets after upload.")
    if release["isDraft"]:
        command([str(gh), "release", "edit", tag, "--repo", repository, "--draft=false"])
    release = release_view(gh, repository, tag)
    if release is None or release["isDraft"]:
        raise RuntimeError("GitHub did not confirm the published release.")
    print(f"GitHub release published: {release['url']}", flush=True)


def configured_repository():
    if not (ROOT / ".git").exists():
        return None
    result = git("config", "--local", "--get", REPOSITORY_CONFIG, return_errors=True)
    return result.stdout.strip() if result.returncode == 0 else None


def publish(repository, setup=False):
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9-]*/[A-Za-z0-9_.-]+", repository):
        raise RuntimeError("Use a GitHub repository name in the form owner/repository.")
    version, assets = windows_assets()
    gh = github_cli()
    if setup and sys.stdin.isatty():
        auth = command([str(gh), "auth", "status", "--hostname", "github.com"], return_errors=True)
        if auth.returncode:
            login = subprocess.run([str(gh), "auth", "login", "--hostname", "github.com",
                                    "--git-protocol", "https", "--web"], cwd=ROOT)
            if login.returncode:
                raise RuntimeError("GitHub sign-in did not finish. Run setup again to retry.")
    identity = github_json(gh, "api", "user")
    repo = ensure_repository(gh, repository, identity, setup)
    repository = repo["nameWithOwner"]
    tag = f"v{version}"
    release = release_view(gh, repository, tag)
    pending_assets(release, assets)
    commit = sync_source(gh, repository, repo, identity, version)
    publish_release(gh, repository, tag, commit, version, assets, release)
    if setup:
        git("config", "--local", REPOSITORY_CONFIG, repository)
        print(f"Automatic publishing enabled after successful Windows builds to {repository}.", flush=True)


def publish_if_enabled():
    if repository := configured_repository():
        publish(repository)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--setup", action="store_true", help="Create a private repo if needed and enable future uploads")
    parser.add_argument("--repo", help=f"GitHub owner/repository (default {DEFAULT_REPOSITORY})")
    parser.add_argument("--check", action="store_true", help="Validate the Windows assets without uploading")
    args = parser.parse_args()
    if args.check:
        version, assets = windows_assets()
        print(f"Verified Windows x64 build {version}.")
        for path in assets:
            print(f"{file_digest(path)}  {path.name}")
    else:
        publish(args.repo or configured_repository() or DEFAULT_REPOSITORY, args.setup)


if __name__ == "__main__":
    try:
        main()
    except (OSError, RuntimeError) as error:
        sys.exit(str(error))
