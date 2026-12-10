import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const [command, flag, param] = process.argv.slice(2);

const createGitDirectory = () => {
  fs.mkdirSync(path.join(process.cwd(), ".git"), { recursive: true });
  fs.mkdirSync(path.join(process.cwd(), ".git", "objects"), {
    recursive: true,
  });
  fs.mkdirSync(path.join(process.cwd(), ".git", "refs"), { recursive: true });

  fs.writeFileSync(
    path.join(process.cwd(), ".git", "HEAD"),
    "ref: refs/heads/main\n"
  );
  process.stdout.write("Initialized git directory\n");
};

const readBlobFile = () => {
  const hash = param;

  const blob = fs.readFileSync(
    path.join(process.cwd(), ".git", "objects", hash.slice(0, 2), hash.slice(2))
  );

  const content = zlib.unzipSync(blob);
  process.stdout.write(content.subarray(content.indexOf(0) + 1));
};

const hashObject = () => {
  const name = param;
  const file = fs.readFileSync(path.join(process.cwd(), name));

  const header = `blob ${file.length}\0`;

  const sha1 = crypto
    .createHash("sha1")
    .update(header + file)
    .digest("hex");

  fs.mkdirSync(path.join(process.cwd(), ".git", "objects", sha1.slice(0, 2)), {
    recursive: true,
  });

  fs.writeFileSync(
    path.join(
      process.cwd(),
      ".git",
      "objects",
      sha1.slice(0, 2),
      sha1.slice(2)
    ),
    zlib.deflateSync(header + file)
  );
  process.stdout.write(sha1);
};

const showTree = () => {
  const sha = param;
  const directory = sha.slice(0, 2);
  const fileName = sha.slice(2);

  const filePath = path.join(
    process.cwd(),
    ".git",
    "objects",
    directory,
    fileName
  );

  const inflatedContent = zlib
    .inflateSync(fs.readFileSync(filePath))
    .toString()
    .split("\0");

  const content = inflatedContent
    .slice(1)
    .filter((value) => value.includes(" "));

  const names = content.map((value) => value.split(" ")[1]);

  for (const name of names) {
    process.stdout.write(`${name}\n`);
  }
};

const writeTree = (basePath) => {
  const allFiles = fs.readdirSync(basePath, { encoding: "utf-8" });
  const result = [];

  for (const file of allFiles) {
    if (file.includes(".git")) {
      continue;
    }

    const filePath = path.join(basePath, file);
    const stat = fs.statSync(filePath);

    if (stat.isFile()) {
      const blob = new Blob();
      const mode = "100644";
      const sha = blob.create("-w", filePath);

      result.push({ mode, sha, blob });
    } else if (stat.isDirectory()) {
      const sha = writeTree(filePath);

      result.push({ mode: "40000", sha, file });
    }
  }

  if (result.length === 0) {
    return null;
  }

  result.sort((a, b) => a.file.localeCompare(b.file));

  const entries = result.map((entry) => {
    const shaBuffer = Buffer.from(entry.sha, "hex");

    return Buffer.concat([
      Buffer.from(`${entry.mode} ${entry.file}\0`),
      shaBuffer,
    ]);
  });

  const treeContent = Buffer.concat(entries);
  const header = `tree ${treeContent.length}\0`;
  const buffer = Buffer.concat([Buffer.from(header), treeContent]);

  const hash = crypto.createHash("sha1").update(buffer).digest("hex");

  const compressed = zlib.deflateSync(buffer);
  const objDir = path.join(process.cwd(), ".git", "objects", hash.slice(0, 2));
  const objFile = path.join(objDir, hash.slice(2));

  fs.mkdirSync(objDir, { recursive: true });
  fs.writeFileSync(objFile, compressed);

  return hash;
};

switch (command) {
  case "init": {
    createGitDirectory();
    break;
  }

  case "cat-file": {
    readBlobFile();
    break;
  }

  case "hash-object": {
    if (flag === "-w") {
      hashObject();
    }

    break;
  }

  case "ls-tree": {
    if (flag === "--name-only") {
      showTree();
    }

    break;
  }

  case "write-tree": {
    process.stdout.write(writeTree(process.cwd()));
    break;
  }

  default: {
    throw new Error(`Unknown command ${command}`);
  }
}
