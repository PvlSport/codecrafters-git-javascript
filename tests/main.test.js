import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const program = fileURLToPath(new URL("../app/main.js", import.meta.url));

const setup = (context) => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "git-tree-test-"));
  context.after(() => fs.rmSync(cwd, { recursive: true, force: true }));

  const run = (...args) =>
    execFileSync(process.execPath, [program, ...args], { cwd });

  const git = (...args) =>
    execFileSync("git", args, { cwd, encoding: "utf-8" }).trim();

  run("init");

  return { cwd, run, git };
};

test("write-tree matches Git for nested files, binary blobs, modes and sorting", (context) => {
  const { cwd, run, git } = setup(context);
  fs.mkdirSync(path.join(cwd, "foo"));
  fs.mkdirSync(path.join(cwd, "empty", "nested"), { recursive: true });
  fs.writeFileSync(
    path.join(cwd, "foo", "binary"),
    Buffer.from([0, 255, 128, 10])
  );

  for (const name of ["foo.bar", "foo0", ".gitkeep", "with spaces", "Z", "a"]) {
    fs.writeFileSync(path.join(cwd, name), name);
  }

  fs.writeFileSync(path.join(cwd, "executable"), "#!/bin/sh\n", {
    mode: 0o755,
  });
  fs.symlinkSync("foo/binary", path.join(cwd, "link"));
  const actual = run("write-tree").toString();
  git("add", "--all");
  const expected = git("write-tree");
  assert.equal(run("write-tree").toString(), expected);
  assert.equal(actual, expected);
  assert.equal(
    run("ls-tree", "--name-only", actual).toString().trim(),
    git("ls-tree", "--name-only", actual)
  );
  assert.equal(git("cat-file", "-t", expected), "tree");
});

test("write-tree writes an empty root tree", (context) => {
  const { run, git } = setup(context);
  const expected = git("write-tree");
  assert.equal(run("write-tree").toString(), expected);
});

test("hash-object preserves binary contents", (context) => {
  const { cwd, run, git } = setup(context);
  const content = Buffer.from([0, 255, 128, 192, 10]);
  fs.writeFileSync(path.join(cwd, "binary"), content);
  const expected = git("hash-object", "binary");
  assert.equal(run("hash-object", "-w", "binary").toString(), expected);
  assert.deepEqual(run("cat-file", "-p", expected), content);
});
